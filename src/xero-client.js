'use strict';

const axios = require('axios');
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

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
    });

  try {
    const token = await getAccessToken(account);
    const resp = await makeRequest(token);
    return resp.data;
  } catch (err) {
    if (err.response?.status === 401) {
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

    if (err.response?.status === 429) {
      // Rate limited — wait 60s and retry
      await new Promise(r => setTimeout(r, 60000));
      return xeroRequest(account, method, path, body);
    }

    const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    throw new Error(`Xero ${account} ${method} ${path}: ${detail}`);
  }
}

module.exports = { xeroRequest, getAccessToken };
