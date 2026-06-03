'use strict';

const http = require('http');
const url = require('url');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const axios = require('axios');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const REDIRECT_URI = 'http://localhost:4000/callback';
const SCOPES = 'openid profile email accounting.transactions accounting.contacts accounting.settings.read offline_access';
const ENV_PATH = path.join(__dirname, '..', '.env');

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, answer => { rl.close(); resolve(answer.trim()); });
  });
}

function openBrowser(targetUrl) {
  const cmd = process.platform === 'darwin' ? `open "${targetUrl}"` :
               process.platform === 'win32' ? `start "" "${targetUrl}"` : `xdg-open "${targetUrl}"`;
  exec(cmd, err => { if (err) console.log('  (Could not open browser automatically)'); });
}

function waitForCallback() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsed = url.parse(req.url, true);
      if (parsed.pathname !== '/callback') { res.writeHead(404); res.end(); return; }

      const { code, error } = parsed.query;
      if (code) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h2 style="font-family:sans-serif;padding:40px">Authorised! You can close this tab.</h2>');
        server.close(() => resolve(code));
      } else {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(`<h2 style="font-family:sans-serif;padding:40px">Error: ${error || 'unknown'}</h2>`);
        server.close(() => reject(new Error(error || 'OAuth callback error')));
      }
    });
    server.listen(4000, () => console.log('  Waiting for OAuth callback on port 4000...'));
    server.on('error', reject);
  });
}

async function exchangeCode(code, clientId, clientSecret) {
  const params = new URLSearchParams();
  params.append('grant_type', 'authorization_code');
  params.append('code', code);
  params.append('redirect_uri', REDIRECT_URI);

  const resp = await axios.post('https://identity.xero.com/connect/token', params.toString(), {
    auth: { username: clientId, password: clientSecret },
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  return resp.data;
}

async function getTenantId(accessToken) {
  const resp = await axios.get('https://api.xero.com/connections', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const orgs = resp.data;
  if (!orgs.length) throw new Error('No Xero organisations connected to this app');
  if (orgs.length === 1) return orgs[0].tenantId;

  console.log('\n  Multiple organisations found:');
  orgs.forEach((o, i) => console.log(`    ${i + 1}. ${o.tenantName}`));
  const idx = parseInt(await ask('  Enter number: '), 10) - 1;
  if (idx < 0 || idx >= orgs.length) throw new Error('Invalid selection');
  return orgs[idx].tenantId;
}

function updateEnvFile(updates) {
  let content = '';
  try { content = fs.readFileSync(ENV_PATH, 'utf8'); } catch {}

  for (const [key, value] of Object.entries(updates)) {
    const re = new RegExp(`^${key}=.*$`, 'm');
    const line = `${key}=${value}`;
    if (re.test(content)) {
      content = content.replace(re, line);
    } else {
      if (content && !content.endsWith('\n')) content += '\n';
      content += line + '\n';
    }
  }
  fs.writeFileSync(ENV_PATH, content);
}

async function setupAccount(account, label) {
  console.log(`\n${'─'.repeat(52)}`);
  console.log(` Xero ${account}  —  ${label}`);
  console.log('─'.repeat(52));
  console.log(' Register your app at: https://developer.xero.com/app/manage\n');

  let clientId = process.env[`XERO_${account}_CLIENT_ID`] || '';
  let clientSecret = process.env[`XERO_${account}_CLIENT_SECRET`] || '';

  if (!clientId) clientId = await ask(` Client ID: `);
  if (!clientSecret) clientSecret = await ask(` Client Secret: `);

  updateEnvFile({
    [`XERO_${account}_CLIENT_ID`]: clientId,
    [`XERO_${account}_CLIENT_SECRET`]: clientSecret,
  });

  const state = Math.random().toString(36).slice(2);
  const authUrl =
    `https://login.xero.com/identity/connect/authorize` +
    `?response_type=code` +
    `&client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&scope=${encodeURIComponent(SCOPES)}` +
    `&state=${state}`;

  console.log('\n Opening browser for Xero login...');
  console.log(` If it doesn't open, paste this URL into your browser:\n\n  ${authUrl}\n`);
  openBrowser(authUrl);

  const code = await waitForCallback();
  console.log('\n ✓ Authorisation code received');

  const tokens = await exchangeCode(code, clientId, clientSecret);
  console.log(' ✓ Tokens obtained');

  const tenantId = await getTenantId(tokens.access_token);
  console.log(` ✓ Tenant ID: ${tenantId}`);

  updateEnvFile({
    [`XERO_${account}_CLIENT_ID`]: clientId,
    [`XERO_${account}_CLIENT_SECRET`]: clientSecret,
    [`XERO_${account}_TENANT_ID`]: tenantId,
    [`XERO_${account}_REFRESH_TOKEN`]: tokens.refresh_token,
  });

  console.log(` ✓ Saved to .env — Xero ${account} (${label}) done\n`);
}

async function main() {
  console.log('\nTAEGA Xero Sync — OAuth Setup');
  console.log('Sets up credentials for both Xero accounts and saves them to .env\n');

  try {
    await setupAccount('A', 'CBD');
    await setupAccount('B', 'Richmond');
    console.log('✓ Both accounts configured.');
    console.log('  Run `npm run test-connection` to verify.\n');
  } catch (err) {
    console.error('\n✗ Setup failed:', err.message);
    process.exit(1);
  }
}

main();
