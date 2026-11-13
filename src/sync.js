'use strict';

const fs = require('fs');
const path = require('path');
const { xeroRequest, setLogger, verifyTenants } = require('./xero-client');
const { isRichmondInvoice, mapLineItems } = require('./invoice-processor');
const { findOrCreateContact } = require('./contact-sync');
const { copyPayments, deletePayments } = require('./payment-sync');
const { logRow } = require('./sync-logger');

const LAST_RUN_FILE = path.join(__dirname, '..', 'data', 'last-run.json');
const DELAY_MS = 500;

function getLastRunDate() {
  try {
    const data = JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8'));
    const lastRun = new Date(data.lastRun);
    if (Number.isNaN(lastRun.getTime())) {
      throw new Error('Invalid lastRun timestamp');
    }
    return lastRun;
  } catch {
    // Default to 7 days ago on first run
    return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  }
}

function saveLastRun(stats) {
  const dir = path.dirname(LAST_RUN_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(LAST_RUN_FILE, JSON.stringify({
    lastRun: new Date().toISOString(),
    ...stats,
  }, null, 2));
}

function xeroDateFilter(d) {
  return `DateTime(${d.getFullYear()},${d.getMonth() + 1},${d.getDate()})`;
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// Add the reference note, clear any payments, and void the original in Xero A.
// Shared by the normal path and the duplicate path: once an invoice exists in
// Xero B it must never stay live in Xero A, or it is counted in both orgs.
async function voidOriginalInXeroA(invoice, fullInvoice, { dryRun, log, num }) {
  if (invoice.Status === 'VOIDED') {
    log(`  → Xero A original already voided`);
    return '';
  }

  // Melbourne date, not UTC — before 10/11am local the UTC date is still yesterday
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });

  if (dryRun) {
    log(`  [DRY RUN] Would add reference note to Xero A invoice`);
    if (invoice.AmountPaid > 0) {
      log(`  [DRY RUN] Would delete ${fullInvoice.Payments?.length || 0} payment(s) from Xero A invoice #${num}`);
    }
    log(`  [DRY RUN] Would void invoice #${num} in Xero A`);
    return '';
  }

  if (process.env.VOID_ORIGINAL === 'false') return '';

  await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
    Invoices: [{ InvoiceID: invoice.InvoiceID, Reference: `Moved to Richmond Xero on ${today}` }],
  });

  if (invoice.AmountPaid > 0) {
    await deletePayments(fullInvoice, { dryRun, log });
  }

  await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
    Invoices: [{ InvoiceID: invoice.InvoiceID, Status: 'VOIDED' }],
  });
  log(`  → Voided in Xero A`);
  return new Date().toISOString();
}

async function runSync({ dryRun = false, log = console.log, shouldCancel = () => false } = {}) {
  const tag = dryRun ? '[DRY RUN] ' : '';
  // Surface rate-limit waits and network retries in the run log rather than
  // letting the UI sit silent and look frozen.
  setLogger(log);
  log(`${tag}Starting sync...`);
  await verifyTenants();

  const since = getLastRunDate();
  log(`Fetching invoices from Xero A since ${since.toISOString().split('T')[0]}...`);

  // Sales invoices only — bills (ACCPAY) are never moved to Xero B
  const where = encodeURIComponent(`Type=="ACCREC" AND Date>=${xeroDateFilter(since)}`);
  const invoices = [];
  let page = 1;
  let cancelled = false;
  while (true) {
    if (shouldCancel()) { cancelled = true; break; }
    const data = await xeroRequest('A', 'GET',
      `Invoices?page=${page}&where=${where}&Statuses=AUTHORISED,PAID`
    );
    const batch = data.Invoices || [];
    invoices.push(...batch);
    if (batch.length < 100) break;
    page++;
  }

  if (cancelled) {
    log(`\n⏹ ${tag}Sync cancelled by user`);
    return { processed: 0, skipped: 0, errors: 0, cancelled: true };
  }

  log(`Found ${invoices.length} invoice(s) in Xero A`);

  const richmond = invoices.filter(isRichmondInvoice);
  log(`${richmond.length} Richmond invoice(s) to process`);

  let processed = 0;
  let skipped = 0;
  let errors = 0;

  for (const invoice of richmond) {
    if (shouldCancel()) { cancelled = true; break; }

    const num = invoice.InvoiceNumber;
    const customer = invoice.Contact?.Name || 'Unknown';
    const total = invoice.Total;
    log(`\nProcessing #${num} — ${customer} ($${total})`);

    const timestamp = new Date().toISOString();

    try {
      // Idempotency check
      const existing = await xeroRequest('B', 'GET',
        `Invoices?where=${encodeURIComponent(`InvoiceNumber="${num}"`)}`
      );
      if (existing.Invoices?.length > 0) {
        log(`  → Already in Xero B — skipping creation`);
        // It is already in Xero B (possibly from a write whose response was lost
        // to a 504), so the Xero A original still has to be voided.
        let dupFull = invoice;
        if (invoice.AmountPaid > 0 && invoice.Status !== 'VOIDED') {
          const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
          dupFull = full.Invoices?.[0] || invoice;
        }
        const dupVoidedAt = await voidOriginalInXeroA(invoice, dupFull, { dryRun, log, num });
        await logRow({
          timestamp, xeroAInvoiceId: invoice.InvoiceID, xeroAInvoiceNumber: num,
          xeroBInvoiceId: existing.Invoices[0].InvoiceID,
          customer, amount: total, status: 'duplicate', voidedAt: dupVoidedAt,
        });
        skipped++;
        continue;
      }

      // Find or create contact in Xero B
      const contact = await findOrCreateContact(invoice);
      log(`  → Contact: ${contact.Name}`);

      // Create invoice in Xero B
      const newInvoice = {
        Type: 'ACCREC',
        Contact: { ContactID: contact.ContactID },
        InvoiceNumber: num,
        Date: invoice.DateString,
        DueDate: invoice.DueDateString,
        Status: 'AUTHORISED',
        LineAmountTypes: 'Inclusive',
        CurrencyCode: 'AUD',
        LineItems: mapLineItems(invoice.LineItems),
      };

      let xeroBInvoiceId = null;

      if (dryRun) {
        log(`  [DRY RUN] Would create invoice #${num} in Xero B ($${total})`);
      } else {
        const created = await xeroRequest('B', 'PUT', 'Invoices', { Invoices: [newInvoice] });
        xeroBInvoiceId = created.Invoices[0].InvoiceID;
        log(`  → Created in Xero B: ${xeroBInvoiceId}`);
        await sleep(DELAY_MS);
      }

      // Copy payments if any, and keep the full invoice (with Payments) for later deletion
      let fullInvoice = invoice;
      if (invoice.AmountPaid > 0) {
        // Fetch full invoice to ensure Payments array is populated
        const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
        fullInvoice = full.Invoices?.[0] || invoice;
        await copyPayments(fullInvoice, xeroBInvoiceId, { dryRun, log });
      }

      const voidedAt = await voidOriginalInXeroA(invoice, fullInvoice, { dryRun, log, num });

      await logRow({
        timestamp, xeroAInvoiceId: invoice.InvoiceID, xeroAInvoiceNumber: num,
        xeroBInvoiceId: xeroBInvoiceId || '', customer, amount: total,
        status: 'success', voidedAt,
      });

      processed++;
    } catch (err) {
      log(`  ✗ ERROR: ${err.message}`);
      errors++;
      await logRow({
        timestamp, xeroAInvoiceId: invoice.InvoiceID, xeroAInvoiceNumber: num,
        customer, amount: invoice.Total, status: 'error', errorMessage: err.message,
      });
    }
  }

  if (cancelled) {
    log(`\n⏹ ${tag}Sync cancelled by user — processed: ${processed}, skipped: ${skipped}, errors: ${errors}`);
  } else {
    log(`\n${tag}Sync complete — processed: ${processed}, skipped: ${skipped}, errors: ${errors}`);
  }

  if (!dryRun) {
    if (errors === 0 && !cancelled) {
      saveLastRun({ invoicesProcessed: processed, invoicesFailed: errors });
    } else if (cancelled) {
      log(`  (last-run timestamp not advanced — sync was cancelled before completing)`);
    } else {
      log(`  (last-run timestamp not advanced — ${errors} invoice(s) need to be retried next run)`);
    }
  }

  return { processed, skipped, errors, cancelled };
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
  runSync({ dryRun: process.env.DRY_RUN === 'true' }).catch(err => {
    console.error('Fatal error:', err.message);
    process.exit(1);
  });
}

module.exports = { runSync };
