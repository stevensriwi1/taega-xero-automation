'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { xeroRequest } = require('../src/xero-client');

async function test(account, label) {
  try {
    const data = await xeroRequest(account, 'GET', 'Organisation');
    const name = data.Organisations?.[0]?.Name || '(unknown)';
    console.log(`✓ Xero ${account} (${label}): Connected — ${name}`);
    return true;
  } catch (err) {
    console.error(`✗ Xero ${account} (${label}): FAILED — ${err.message}`);
    return false;
  }
}

async function main() {
  console.log('Testing Xero connections...\n');
  const [a, b] = await Promise.all([test('A', 'CBD'), test('B', 'Richmond')]);
  if (!a || !b) process.exit(1);
}

main();
