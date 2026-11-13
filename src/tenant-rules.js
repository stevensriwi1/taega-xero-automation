'use strict';

// Which Xero org each slot must be. Both Xero apps are authorised for both orgs,
// so nothing in Xero stops a swapped config — this rule is the only safeguard.
// Shared by `npm run setup` (choosing the org) and every sync (verifying it).
// A swapped .env synced Richmond back into CBD on 2026-11-14 and voided 40 invoices.
const EXPECTED = {
  A: { label: 'CBD (TAEGA Pty Ltd)', isRichmond: false },
  B: { label: 'Richmond (TAEGA Richmond Pty Ltd)', isRichmond: true },
};

function isExpectedTenant(account, tenantName) {
  return /richmond/i.test(tenantName || '') === EXPECTED[account].isRichmond;
}

// Pick the one org that fits the slot, or throw. Never guesses.
function pickTenant(account, orgs) {
  const matches = orgs.filter(o => isExpectedTenant(account, o.tenantName));
  if (matches.length === 1) return matches[0];
  const names = orgs.map(o => `"${o.tenantName}"`).join(', ') || 'none';
  throw new Error(
    `Xero ${account} must be ${EXPECTED[account].label}, but ${matches.length} of the ` +
    `connected orgs fit (${names}). Fix the app's connections at https://developer.xero.com/app/manage`
  );
}

module.exports = { EXPECTED, isExpectedTenant, pickTenant };
