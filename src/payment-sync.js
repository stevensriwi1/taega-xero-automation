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
  '100.8': '100.2', // CommBank Terminal Clearing (Xero A) → CommBank Terminal Clearing (Xero B)
  '610': '610',
};

function mapPaymentAccount(code, accountName) {
  if ((accountName || '').toLowerCase().includes('timely')) return null;
  if (TIMELY_CODES.has(code)) return null;
  return PAYMENT_ACCOUNT_MAP[code] || code;
}

// Xero returns dates as "/Date(1780963200000+0000)/" — convert to YYYY-MM-DD
function xeroDateToISO(xeroDate) {
  const match = /\/Date\((\d+)/.exec(xeroDate || '');
  if (!match) return xeroDate;
  return new Date(parseInt(match[1], 10)).toISOString().split('T')[0];
}

async function copyPayments(invoice, xeroBInvoiceId, { dryRun = false, log = console.log } = {}) {
  if (!invoice.Payments?.length) return;

  for (const payment of invoice.Payments) {
    // The invoice's Payments array doesn't include Account details — fetch the payment directly
    const detail = await xeroRequest('A', 'GET', `Payments/${payment.PaymentID}`);
    const fullPayment = detail.Payments?.[0] || payment;
    const code = fullPayment.Account?.Code;
    const name = fullPayment.Account?.Name;
    const mapped = mapPaymentAccount(code, name);
    const date = xeroDateToISO(fullPayment.Date);

    if (mapped === null) {
      log(`  ⚠ TimelyPay payment on ${invoice.InvoiceNumber} — MANUAL REVIEW NEEDED (not copied to Richmond)`);
      continue;
    }

    if (dryRun) {
      log(`  [DRY RUN] Would copy payment $${fullPayment.Amount} → account ${mapped} (${name || 'unknown'})`);
      continue;
    }

    await xeroRequest('B', 'PUT', 'Payments', {
      Payments: [{
        Invoice: { InvoiceID: xeroBInvoiceId },
        Account: { Code: mapped },
        Date: date,
        Amount: fullPayment.Amount,
      }],
    });
    log(`  → Payment copied: $${fullPayment.Amount} (${mapped})`);
  }
}

async function deletePayments(invoice, { dryRun = false, log = console.log } = {}) {
  if (!invoice.Payments?.length) return;

  const total = invoice.Payments.length;
  for (let i = 0; i < total; i++) {
    const payment = invoice.Payments[i];
    if (dryRun) {
      log(`  [DRY RUN] Would delete payment $${payment.Amount} (${i + 1} of ${total}) from Xero A invoice ${invoice.InvoiceNumber}`);
      continue;
    }

    log(`  → Deleting payment $${payment.Amount} (${i + 1} of ${total}) from Xero A...`);
    await xeroRequest('A', 'POST', `Payments/${payment.PaymentID}`, {
      Payments: [{ PaymentID: payment.PaymentID, Status: 'DELETED' }],
    });
    log(`  → Deleted payment $${payment.Amount} (${i + 1} of ${total}) from Xero A`);
  }
}

module.exports = { copyPayments, mapPaymentAccount, deletePayments };
