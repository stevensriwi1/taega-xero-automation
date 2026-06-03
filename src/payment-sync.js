'use strict';

const { xeroRequest } = require('./xero-client');

// Accounts that must never be copied to Richmond
const TIMELY_CODES = new Set(['100.2_timely', 'timely_clearing', 'TIMELY_CLEARING']);

const PAYMENT_ACCOUNT_MAP = {
  '100.1': '100.1',
  '100.3': '100.3',
  '100.4': '100.4',
  '100.5': '100.5',
  '100.6': '100.6',
  '100.7': '100.7',
  '610': '610',
};

function mapPaymentAccount(code, accountName) {
  if ((accountName || '').toLowerCase().includes('timely')) return null;
  if (TIMELY_CODES.has(code)) return null;
  return PAYMENT_ACCOUNT_MAP[code] || code;
}

async function copyPayments(invoice, xeroBInvoiceId, { dryRun = false, log = console.log } = {}) {
  if (!invoice.Payments?.length) return;

  for (const payment of invoice.Payments) {
    const code = payment.Account?.Code;
    const name = payment.Account?.Name;
    const mapped = mapPaymentAccount(code, name);

    if (mapped === null) {
      log(`  ⚠ TimelyPay payment on ${invoice.InvoiceNumber} — MANUAL REVIEW NEEDED (not copied to Richmond)`);
      continue;
    }

    if (dryRun) {
      log(`  [DRY RUN] Would copy payment $${payment.Amount} → account ${mapped}`);
      continue;
    }

    await xeroRequest('B', 'PUT', 'Payments', {
      Payments: [{
        Invoice: { InvoiceID: xeroBInvoiceId },
        Account: { Code: mapped },
        Date: payment.DateString,
        Amount: payment.Amount,
      }],
    });
    log(`  → Payment copied: $${payment.Amount}`);
  }
}

module.exports = { copyPayments, mapPaymentAccount };
