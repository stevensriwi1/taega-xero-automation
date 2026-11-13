'use strict';

const axios = require('axios');
const { EXPECTED, isExpectedTenant } = require('./tenant-rules');
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

const TIMEOUT_MS = 30000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = Number(process.env.XERO_RETRY_DELAY_MS ?? 2000);
const DEFAULT_RATE_LIMIT_WAIT_MS = 60000;
const MAX_RATE_LIMIT_RETRIES = Number(process.env.XERO_MAX_RATE_LIMIT_RETRIES ?? 5);
// Ops/test override: forces every 429 wait to this many ms. Unset in production.
const RATE_LIMIT_WAIT_OVERRIDE = process.env.XERO_RATE_LIMIT_WAIT_MS;

// Xero sends Retry-After (seconds) on a 429. A daily-limit 429 can ask for hours,
// so honour it instead of blindly retrying every 60s.
function rateLimitWaitMs(headers = {}) {
  const retryAfter = Number(headers['retry-after']);
  return Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter * 1000
    : DEFAULT_RATE_LIMIT_WAIT_MS;
}

// Network faults worth retrying — a dropped socket must not lose an invoice.
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRYABLE_CODES = new Set([
  'ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ERR_NETWORK',
]);

// The sync passes its UI logger in so waits and retries are visible instead of
// looking like a frozen run.
let logger = null;
function setLogger(fn) { logger = fn; }
function note(msg) { if (logger) logger(msg); else console.warn(msg); }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Rate limits are hard to diagnose from the browser log alone, so record the raw
// Xero headers. X-Rate-Limit-Problem tells us Minute vs Daily vs App.
const RATE_LIMIT_LOG = process.env.XERO_RATE_LIMIT_LOG || path.join(__dirname, '..', 'data', 'rate-limit.log');
function recordRateLimit(account, method, apiPath, headers) {
  const relevant = Object.fromEntries(
    Object.entries(headers).filter(([k]) => /^(x-|retry-after)/i.test(k))
  );
  const line = `${new Date().toISOString()} ${account} ${method} ${apiPath} ${JSON.stringify(relevant)}\n`;
  try { fs.appendFileSync(RATE_LIMIT_LOG, line); } catch { /* diagnostics must never break the sync */ }
}

const tokenCache = {
  A: { accessToken: null, expiresAt: 0 },
  B: { accessToken: null, expiresAt: 0 },
};

// Xero rotates refresh tokens on every use — the old one stops working immediately.
// Persist the new one to .env so the next process start doesn't get "invalid_grant".
function persistRefreshToken(account, refreshToken) {
  let content;
  try {
    content = fs.readFileSync(ENV_PATH, 'utf8');
  } catch {
    return;
  }

  const key = `XERO_${account}_REFRESH_TOKEN`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${refreshToken}`;
  if (re.test(content)) {
    content = content.replace(re, line);
  } else {
    if (content && !content.endsWith('\n')) content += '\n';
    content += line + '\n';
  }
  fs.writeFileSync(ENV_PATH, content);
}

async function refreshAccessToken(account) {
  const clientId = process.env[`XERO_${account}_CLIENT_ID`];
  const clientSecret = process.env[`XERO_${account}_CLIENT_SECRET`];
  const refreshToken = process.env[`XERO_${account}_REFRESH_TOKEN`];

  const params = new URLSearchParams();
  params.append('grant_type', 'refresh_token');
  params.append('refresh_token', refreshToken);

  try {
    const resp = await axios.post(
      'https://identity.xero.com/connect/token',
      params.toString(),
      {
        auth: { username: clientId, password: clientSecret },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }
    );

    tokenCache[account].accessToken = resp.data.access_token;
    tokenCache[account].expiresAt = Date.now() + (resp.data.expires_in - 60) * 1000;

    if (resp.data.refresh_token) {
      process.env[`XERO_${account}_REFRESH_TOKEN`] = resp.data.refresh_token;
      persistRefreshToken(account, resp.data.refresh_token);
    }

    return tokenCache[account].accessToken;
  } catch (err) {
    const body = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    throw new Error(`Xero ${account} token refresh failed (HTTP ${err.response?.status}): ${body}`);
  }
}

async function getAccessToken(account) {
  if (tokenCache[account].accessToken && Date.now() < tokenCache[account].expiresAt) {
    return tokenCache[account].accessToken;
  }
  return refreshAccessToken(account);
}

async function xeroRequest(account, method, path, body = null) {
  const tenantId = process.env[`XERO_${account}_TENANT_ID`];

  const makeRequest = async (token) =>
    axios({
      method,
      url: `https://api.xero.com/api.xro/2.0/${path}`,
      headers: {
        Authorization: `Bearer ${token}`,
        'Xero-tenant-id': tenantId,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      data: body,
      timeout: TIMEOUT_MS,
    });

  // Only GET is safe to repeat. A write that fails after the request left us may
  // already have been applied by Xero, and retrying it would duplicate an invoice
  // or a payment — so writes fail loudly and are healed by the idempotency check
  // (and the void-on-duplicate path) on the next run.
  const isIdempotent = method === 'GET';
  let rateLimitRetries = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const token = await getAccessToken(account);
      const resp = await makeRequest(token);
      return resp.data;
    } catch (err) {
      const status = err.response?.status;

      if (status === 401) {
        // API returned 401 — force token refresh and retry once
        tokenCache[account].expiresAt = 0;
        try {
          const token = await getAccessToken(account);
          const resp = await makeRequest(token);
          return resp.data;
        } catch (retryErr) {
          const detail = retryErr.response?.data ? JSON.stringify(retryErr.response.data) : retryErr.message;
          throw new Error(`Xero ${account} ${method} ${path} (after token refresh): ${detail}`);
        }
      }

      if (status === 429) {
        const headers = err.response.headers || {};
        // 'Minute' clears on its own; 'Daily' will not, and must not be retried forever.
        const problem = headers['x-rate-limit-problem'] || 'unknown';
        recordRateLimit(account, method, path, headers);
        rateLimitRetries++;
        if (rateLimitRetries > MAX_RATE_LIMIT_RETRIES) {
          throw new Error(
            `Xero ${account} ${method} ${path}: rate limited (${problem} limit) — ` +
            `gave up after ${MAX_RATE_LIMIT_RETRIES} retries`
          );
        }
        const waitMs = RATE_LIMIT_WAIT_OVERRIDE != null
          ? Number(RATE_LIMIT_WAIT_OVERRIDE)
          : rateLimitWaitMs(headers);
        note(
          `  ⏳ Rate limited by Xero ${account} (${problem} limit) — waiting ` +
          `${Math.round(waitMs / 1000)}s, retry ${rateLimitRetries} of ${MAX_RATE_LIMIT_RETRIES}`
        );
        await sleep(waitMs);
        continue;
      }

      // A dead socket used to hang forever here: no timeout meant the promise
      // never settled. Retry a bounded number of times, then surface the error.
      const retryableFault =
        (!err.response && RETRYABLE_CODES.has(err.code)) ||
        (err.response && RETRYABLE_STATUSES.has(status));

      if (retryableFault && isIdempotent && attempt < MAX_ATTEMPTS) {
        note(`  ⚠ ${status ? `HTTP ${status}` : `Network error (${err.code})`} on Xero ${account} ${method} ${path} — retry ${attempt} of ${MAX_ATTEMPTS - 1}`);
        await sleep(RETRY_DELAY_MS * attempt);
        continue;
      }

      const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
      let suffix = '';
      if (!err.response && err.code) {
        suffix = ` (${err.code}, gave up after ${attempt} attempt${attempt > 1 ? 's' : ''})`;
      }
      // Flag the ambiguity so an operator knows to check Xero before re-running.
      if (retryableFault && !isIdempotent) {
        suffix += ' — this write may or may not have been applied in Xero; verify before retrying';
      }
      throw new Error(`Xero ${account} ${method} ${path}: ${detail}${suffix}`);
    }
  }
}

// Refuse to run if the tenant IDs are swapped. Both Xero apps are authorised for
// both orgs, so a swapped .env "works" — and syncs Richmond back into CBD,
// voiding Richmond's invoices. This happened on 2026-11-14. Uses the
// /connections endpoint, which does not count against the per-org daily limit.
async function verifyTenants() {
  for (const account of ['A', 'B']) {
    const tenantId = process.env[`XERO_${account}_TENANT_ID`];
    const token = await getAccessToken(account);
    const resp = await axios.get('https://api.xero.com/connections', {
      headers: { Authorization: `Bearer ${token}` },
      timeout: TIMEOUT_MS,
    });
    const conn = (resp.data || []).find(c => c.tenantId === tenantId);
    if (!conn) {
      throw new Error(`XERO_${account}_TENANT_ID (${tenantId}) is not connected to the Xero ${account} app`);
    }
    if (!isExpectedTenant(account, conn.tenantName)) {
      throw new Error(
        `XERO_${account}_TENANT_ID points at "${conn.tenantName}" — Xero ${account} must be ` +
        `${EXPECTED[account].label}. ` +
        'The tenant IDs in .env are probably swapped. Sync aborted before any changes.'
      );
    }
  }
}

module.exports = { xeroRequest, getAccessToken, setLogger, rateLimitWaitMs, verifyTenants };
