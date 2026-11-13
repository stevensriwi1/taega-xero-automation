'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const axios = require('axios');
const { getAccessToken, xeroRequest } = require('../src/xero-client');
const { EXPECTED, isExpectedTenant } = require('../src/tenant-rules');

async function checkAccount(account, label) {
  console.log(`\n── Xero ${account} (${label}) ──`);

  try {
    // Verify token + connections
    const token = await getAccessToken(account);
    const resp = await axios.get('https://api.xero.com/connections', {
      headers: { Authorization: `Bearer ${token}` },
    });

    const orgs = resp.data;
    const matched = orgs.find(o => o.tenantId === process.env[`XERO_${account}_TENANT_ID`]);

    if (!matched) {
      const found = orgs.map(o => `${o.tenantName} (${o.tenantId})`).join(', ') || 'none';
      console.error(`  ✗ Tenant ID mismatch. .env has: ${process.env[`XERO_${account}_TENANT_ID`]}, connected: ${found}`);
      return false;
    }
    if (!isExpectedTenant(account, matched.tenantName)) {
      console.error(`  ✗ Wrong org: Xero ${account} is "${matched.tenantName}" but must be ${EXPECTED[account].label}. Tenant IDs are swapped — re-run npm run setup.`);
      return false;
    }
    console.log(`  ✓ Connected to: ${matched.tenantName}`);

    // Verify invoices scope
    const inv = await xeroRequest(account, 'GET', 'Invoices?page=1&pageSize=1');
    console.log(`  ✓ Invoices scope OK (${inv.Invoices?.length ?? 0} returned)`);

    // Verify contacts scope
    const con = await xeroRequest(account, 'GET', 'Contacts?pageSize=1');
    console.log(`  ✓ Contacts scope OK (${con.Contacts?.length ?? 0} returned)`);

    return true;
  } catch (err) {
    console.error(`  ✗ ${err.message}`);
    return false;
  }
}

async function main() {
  console.log('Testing Xero connections...');
  const [a, b] = await Promise.all([
    checkAccount('A', 'CBD'),
    checkAccount('B', 'Richmond'),
  ]);

  console.log('');
  if (a && b) {
    console.log('✓ Both accounts ready');
  } else {
    console.log('✗ One or more accounts failed — check errors above');
    process.exit(1);
  }
}

main();
