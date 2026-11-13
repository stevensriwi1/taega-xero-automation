'use strict';

jest.mock('axios');

process.env.XERO_A_CLIENT_ID = 'id';
process.env.XERO_A_CLIENT_SECRET = 'secret';
process.env.XERO_A_REFRESH_TOKEN = 'refresh';
process.env.XERO_A_TENANT_ID = 'tenant';
process.env.XERO_RETRY_DELAY_MS = '0'; // keep retry backoff instant under test
process.env.XERO_RATE_LIMIT_WAIT_MS = '0'; // don't actually sleep 60s in tests
// keep diagnostics out of the project's data/ directory during tests
process.env.XERO_RATE_LIMIT_LOG = require('path').join(require('os').tmpdir(), 'xero-rate-limit.test.log');

const axios = require('axios');
const { xeroRequest, setLogger } = require('./xero-client');

function netError(code) {
  return Object.assign(new Error(`socket ${code}`), { code, response: undefined });
}

beforeEach(() => {
  axios.mockReset();
  axios.post.mockReset();
  // token refresh — no refresh_token in the response, so nothing touches .env
  axios.post.mockResolvedValue({ data: { access_token: 'tok', expires_in: 1800 } });
  setLogger(null);
});

describe('xeroRequest network resilience', () => {
  test('sets a request timeout so a dead socket cannot hang forever', async () => {
    axios.mockResolvedValue({ data: { Invoices: [] } });

    await xeroRequest('A', 'GET', 'Invoices');

    expect(axios).toHaveBeenCalledWith(expect.objectContaining({ timeout: 30000 }));
  });

  test.each(['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND'])(
    'retries after a %s network failure and returns the eventual success',
    async (code) => {
      axios
        .mockRejectedValueOnce(netError(code))
        .mockResolvedValueOnce({ data: { ok: true } });

      const result = await xeroRequest('A', 'GET', 'Invoices');

      expect(result).toEqual({ ok: true });
      expect(axios).toHaveBeenCalledTimes(2);
    }
  );

  test('gives up after exhausting retries and reports the failure', async () => {
    axios.mockRejectedValue(netError('ECONNABORTED'));

    await expect(xeroRequest('A', 'GET', 'Invoices')).rejects.toThrow(/ECONNABORTED|timed out|network/i);
    expect(axios).toHaveBeenCalledTimes(3);
  });

  test('reports each network retry through the logger', async () => {
    const logs = [];
    setLogger((msg) => logs.push(msg));
    axios
      .mockRejectedValueOnce(netError('ECONNRESET'))
      .mockResolvedValueOnce({ data: { ok: true } });

    await xeroRequest('A', 'GET', 'Invoices');

    expect(logs.some(l => /retry/i.test(l))).toBe(true);
  });

  test('announces the rate-limit wait instead of going silent', async () => {
    const logs = [];
    setLogger((msg) => logs.push(msg));
    const rateLimited = Object.assign(new Error('too many'), { response: { status: 429 } });
    axios
      .mockRejectedValueOnce(rateLimited)
      .mockResolvedValueOnce({ data: { ok: true } });

    await xeroRequest('A', 'GET', 'Invoices');

    expect(logs.some(l => /rate limit/i.test(l))).toBe(true);
  });

  test('a 4xx business error is not retried', async () => {
    const badRequest = Object.assign(new Error('bad'), {
      response: { status: 400, data: { Message: 'Invalid account code' } },
    });
    axios.mockRejectedValue(badRequest);

    await expect(xeroRequest('A', 'GET', 'Invoices')).rejects.toThrow(/Invalid account code/);
    expect(axios).toHaveBeenCalledTimes(1);
  });
});

describe('rate limit handling', () => {
  const { rateLimitWaitMs } = require('./xero-client');

  test('honours the Retry-After header rather than always waiting 60s', () => {
    expect(rateLimitWaitMs({ 'retry-after': '900' })).toBe(900000);
  });

  test('falls back to 60s when Retry-After is absent or junk', () => {
    expect(rateLimitWaitMs({})).toBe(60000);
    expect(rateLimitWaitMs({ 'retry-after': 'soon' })).toBe(60000);
    expect(rateLimitWaitMs({ 'retry-after': '0' })).toBe(60000);
  });

  function rateLimited(problem) {
    return Object.assign(new Error('too many'), {
      response: { status: 429, headers: { 'x-rate-limit-problem': problem, 'retry-after': '1' } },
    });
  }

  test('names which Xero limit was hit so Minute and Daily are distinguishable', async () => {
    const logs = [];
    setLogger((m) => logs.push(m));
    axios.mockRejectedValueOnce(rateLimited('Daily')).mockResolvedValueOnce({ data: { ok: true } });

    await xeroRequest('A', 'GET', 'Invoices');

    expect(logs.some(l => l.includes('Daily'))).toBe(true);
  });

  test('stops retrying a persistent rate limit instead of spinning forever', async () => {
    axios.mockRejectedValue(rateLimited('Daily'));

    await expect(xeroRequest('A', 'GET', 'Invoices')).rejects.toThrow(/rate limited \(Daily limit\).*gave up/);
  });
});

describe('rate limit diagnostics', () => {
  const fs = require('fs');
  const p = process.env.XERO_RATE_LIMIT_LOG;

  test('records the raw Xero rate-limit headers for diagnosis', async () => {
    const before = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    axios.mockRejectedValueOnce(Object.assign(new Error('too many'), {
      response: { status: 429, headers: {
        'x-rate-limit-problem': 'Daily',
        'x-daylimit-remaining': '0',
        'retry-after': '1',
        'content-type': 'application/json',
      } },
    })).mockResolvedValueOnce({ data: { ok: true } });

    await xeroRequest('A', 'GET', 'Invoices');

    const added = fs.readFileSync(p, 'utf8').slice(before.length);
    expect(added).toMatch(/x-rate-limit-problem.*Daily/);
    expect(added).toMatch(/x-daylimit-remaining/);
    expect(added).not.toMatch(/content-type/); // only rate-limit headers, not the whole response
  });
});

describe('5xx gateway errors', () => {
  function serverError(status) {
    return Object.assign(new Error('gateway'), {
      response: { status, headers: {}, data: '<html><title>504 Gateway Time-out</title></html>' },
    });
  }

  test.each([502, 503, 504])('retries a %d on a GET, which is safe to repeat', async (status) => {
    axios.mockRejectedValueOnce(serverError(status)).mockResolvedValueOnce({ data: { ok: true } });

    await expect(xeroRequest('A', 'GET', 'Contacts')).resolves.toEqual({ ok: true });
    expect(axios).toHaveBeenCalledTimes(2);
  });

  // A 504 on a write is ambiguous: Xero may have applied it and lost the response.
  // Retrying would create a duplicate invoice, so these must fail loudly instead.
  test.each(['PUT', 'POST'])('does NOT retry a 504 on a %s, to avoid double-writing', async (method) => {
    axios.mockRejectedValue(serverError(504));

    await expect(xeroRequest('B', method, 'Invoices', {})).rejects.toThrow(/may or may not have been applied/i);
    expect(axios).toHaveBeenCalledTimes(1);
  });

  test('does not retry a network fault on a write either', async () => {
    axios.mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));

    await expect(xeroRequest('B', 'PUT', 'Invoices', {})).rejects.toThrow(/may or may not have been applied/i);
    expect(axios).toHaveBeenCalledTimes(1);
  });
});

describe('verifyTenants', () => {
  const CBD = { tenantId: 'cbd-id', tenantName: 'TAEGA Pty Ltd' };
  const RICH = { tenantId: 'rich-id', tenantName: 'TAEGA Richmond Pty Ltd' };

  async function load(aTenant, bTenant) {
    process.env.XERO_A_TENANT_ID = aTenant;
    process.env.XERO_B_TENANT_ID = bTenant;
    axios.post.mockResolvedValue({ data: { access_token: 'tok', expires_in: 1800 } });
    process.env.XERO_B_CLIENT_ID = 'id';
    process.env.XERO_B_CLIENT_SECRET = 'secret';
    process.env.XERO_B_REFRESH_TOKEN = 'refresh';
    axios.get.mockResolvedValue({ data: [CBD, RICH] });
    return require('./xero-client');
  }

  test('passes when A is CBD and B is Richmond', async () => {
    const client = await load('cbd-id', 'rich-id');
    await expect(client.verifyTenants()).resolves.toBeUndefined();
  });

  test('aborts when the tenant IDs are swapped', async () => {
    const client = await load('rich-id', 'cbd-id');
    await expect(client.verifyTenants()).rejects.toThrow(/probably swapped/);
  });

  test('aborts when a tenant ID is not connected', async () => {
    const client = await load('cbd-id', 'unknown-id');
    await expect(client.verifyTenants()).rejects.toThrow(/not connected/);
  });
});
