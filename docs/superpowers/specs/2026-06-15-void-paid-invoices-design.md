# Design: Void PAID Richmond Invoices in Xero A

## Problem

When a Richmond invoice is migrated from Xero A to Xero B, the original in Xero A
should always end up VOIDED (with a reference note). Today this only happens for
AUTHORISED (unpaid) invoices — Xero rejects voiding an invoice that still has
payments allocated, so PAID invoices currently just get a reference note and are
left PAID in Xero A. This leaves the invoice live in both systems.

## Goal

Close this gap: for PAID Richmond invoices, delete the payment(s) recorded
against the invoice in Xero A, then void the invoice — same end state as
AUTHORISED invoices (VOIDED + reference note).

## Decisions

- **Scope**: applies to any Richmond invoice with `AmountPaid > 0`. AUTHORISED
  invoices with no payments are unaffected (existing behavior).
- **TimelyPay payments**: deleted from Xero A along with everything else, even
  though they are never copied to Xero B (Richmond has no TimelyPay account).
  Confirmed acceptable — the money is considered to belong to Xero B's books
  going forward, and the bookkeeper does not need the Xero A payment record
  preserved. This also means the existing "manual review needed" log line for
  TimelyPay payments stays (it documents that the payment wasn't copied to B),
  but it no longer blocks voiding.
- **Ordering**: payments must be copied to Xero B *before* being deleted from
  Xero A (deletion happens after `copyPayments`).
- **Gating**: payment deletion is gated by the same `VOID_ORIGINAL !== 'false'`
  env check as voiding — if voiding is disabled, payments are left alone too.

## Implementation

### New function — `src/payment-sync.js`

```javascript
async function deletePayments(invoice, { dryRun = false, log = console.log } = {}) {
  if (!invoice.Payments?.length) return;

  for (const payment of invoice.Payments) {
    if (dryRun) {
      log(`  [DRY RUN] Would delete payment $${payment.Amount} from Xero A invoice ${invoice.InvoiceNumber}`);
      continue;
    }

    await xeroRequest('A', 'POST', `Payments/${payment.PaymentID}`, {
      Payments: [{ PaymentID: payment.PaymentID, Status: 'DELETED' }],
    });
    log(`  → Deleted payment $${payment.Amount} from Xero A`);
  }
}

module.exports = { copyPayments, mapPaymentAccount, deletePayments };
```

`invoice.Payments` (from the full invoice fetch `Invoices/${invoice.InvoiceID}`)
already includes `PaymentID` and `Amount` — no per-payment detail fetch needed
(unlike `copyPayments`, which needs `Account.Code`).

### `src/sync.js` changes

Current flow (simplified):

```javascript
if (invoice.AmountPaid > 0) {
  const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
  const fullInvoice = full.Invoices?.[0] || invoice;
  await copyPayments(fullInvoice, xeroBInvoiceId, { dryRun, log });
}

// ... add reference note ...

if (invoice.Status === 'AUTHORISED') {
  // void
} else {
  log(`  → Status is ${invoice.Status} — reference note added, not voided`);
}
```

New flow:

```javascript
let fullInvoice = invoice;

if (invoice.AmountPaid > 0) {
  const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
  fullInvoice = full.Invoices?.[0] || invoice;
  await copyPayments(fullInvoice, xeroBInvoiceId, { dryRun, log });
}

// ... add reference note (unchanged) ...

if (invoice.AmountPaid > 0) {
  await deletePayments(fullInvoice, { dryRun, log });
}

// void unconditionally (drop the AUTHORISED-only check)
```

The dry-run branch gets the equivalent log lines:

```
[DRY RUN] Would delete N payment(s) from Xero A invoice #X
[DRY RUN] Would void invoice #X in Xero A
```

(the second line already exists but becomes unconditional — printed for PAID
invoices too).

### Error handling

No new error category. If `deletePayments` throws (e.g. Xero rejects deletion
because a payment is bank-reconciled), it propagates to the existing
per-invoice `catch` block:

- Invoice is logged as `error`, `voidedAt` stays blank.
- Xero B already has the invoice (and any copied payments) at this point — this
  falls into the existing "exists in both systems, manual cleanup needed"
  category, same as a void failure today.

### Logging

No schema change to the Google Sheets log. `voidedAt` will now also be
populated for invoices that were originally PAID (previously always blank for
those).

## Docs to update

- `docs/sync-logic.md`:
  - Step 3e (copy payments) — note that payments are deleted from Xero A later
    in the sequence.
  - New step between 3f and 3g (or merge into 3g): delete all Xero A payments
    on the invoice.
  - Step 3g (void): remove the "only if AUTHORISED" framing — void happens for
    both AUTHORISED and PAID invoices now.
  - Error handling table: no new rows, but "Void failed" row's description
    should also cover "payment deletion failed".
  - Dry run example: add the "Would delete N payment(s)" line.
- `docs/requirements.md`:
  - F4 (Payment Copying) — clarify TimelyPay payments are still not copied to
    Xero B, but are deleted from Xero A.
  - F5 (Void Original) — remove the implicit AUTHORISED-only assumption; state
    that payments are deleted first when the invoice is PAID.
- `CLAUDE.md` — "Important Business Rules" section: add a rule that PAID
  invoices have their Xero A payments deleted before voiding (TimelyPay
  included).

## Out of scope

- Bank reconciliation cleanup in Xero A resulting from deleted payments — not
  handled by this app.
- Refunds / credit notes — still out of scope per `docs/requirements.md`.
