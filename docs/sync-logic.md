# Sync Logic

## Overview

```
Xero A (CBD)
  → fetch invoices since last run
    → filter: any line item contains "Richmond"?
      → YES: copy to Xero B, then void in Xero A
      → NO:  ignore
```

---

## Step 1: Fetch Invoices from Xero A

```
GET /Invoices?page=1&where=Type=="ACCREC" AND Date>=DateTime(YYYY,MM,DD)&Status="AUTHORISED OR PAID"
```

**Important:** `&page=1` is required — without it, Xero omits line item details.

Only sales invoices (`ACCREC`) are fetched. Supplier bills (`ACCPAY`) in Xero A are ignored, even if a line mentions Richmond.

Date filter = timestamp from `data/last-run.json`.
If no last-run file exists → use 7 days ago.

Response includes full invoice data including `LineItems` array.

---

## Step 2: Detect Richmond Invoices

```javascript
function isRichmondInvoice(invoice) {
  return invoice.LineItems.some(line =>
    (line.Description || '').toLowerCase().includes('richmond')
  );
}
```

Examples that match:
- "Consult and Treatment with Dr Jonathan Loo at **TAEGA Richmond** Clinic on..."
- "A/W: Jawline with Dr Jonathan Loo at **TAEGA Richmond** Pty Ltd | ABN: 95 695 733 147..."

Examples that do NOT match:
- "Hyalase (Filler Dissolving) with Yasmin at The Aesthetic Group Australia (TAEGA) Clinics..."
- "Rejuran-i (1ml) (#TCSB-REJ)"
- "VIP25"

---

## Step 3: Process Each Richmond Invoice

For each Richmond invoice found, run this sequence.
If ANY step fails, log the error, skip to next invoice, and continue.
Do NOT void the original if Xero B creation failed.

### 3a. Check Idempotency

If the invoice is already in Xero B, creation is skipped — but the Xero A
original is **still voided**. An invoice that exists in Xero B must never stay
live in Xero A, or it is counted in both orgs.

```javascript
const existing = await xeroB.get(`/Invoices?where=InvoiceNumber="${inv.InvoiceNumber}"`);
if (existing.Invoices.length > 0) {
  log.warn(`Invoice ${inv.InvoiceNumber} already exists in Xero B — skipping creation`);
  // Still void the Xero A original (deleting payments first if PAID).
  await voidOriginalInXeroA(inv, full, { dryRun, log, num });
  return; // logged with status 'duplicate' and a voidedAt timestamp
}
```

This is what makes an ambiguous write safe to recover from: if a `PUT Invoices`
fails with a 504 but Xero actually created the invoice, the next run finds it
here and completes the void that the failed run never reached.

### 3b. Find or Create Contact in Xero B
```javascript
// Search by email first
let contact = await findContactByEmail(xeroB, invoice.Contact.EmailAddress);

// Fall back to name search
if (!contact) {
  contact = await findContactByName(xeroB, invoice.Contact.Name);
}

// Create if not found
if (!contact) {
  contact = await createContact(xeroB, {
    Name: invoice.Contact.Name,
    EmailAddress: invoice.Contact.EmailAddress,
    FirstName: invoice.Contact.FirstName,
    LastName: invoice.Contact.LastName,
    Phones: invoice.Contact.Phones
  });
}
```

### 3c. Map Line Items
```javascript
function mapLineItems(lineItems) {
  return lineItems.map(item => ({
    Description: item.Description,
    Quantity:    item.Quantity,
    UnitAmount:  item.UnitAmount,
    AccountCode: getAccountCode(item.Description, item.UnitAmount),
    TaxType:     'OUTPUT'    // GST on Income, 10%
  }));
}
```

### 3d. Create Invoice in Xero B
```javascript
const newInvoice = {
  Type:            'ACCREC',
  Contact:         { ContactID: contact.ContactID },
  InvoiceNumber:   invoice.InvoiceNumber,   // same number as Xero A
  Date:            invoice.DateString,
  DueDate:         invoice.DueDateString,
  Status:          'AUTHORISED',
  LineAmountTypes: 'Inclusive',             // tax inclusive (Xero rejects all-caps 'INCLUSIVE')
  CurrencyCode:    'AUD',
  LineItems:       mapLineItems(invoice.LineItems)
};

const created = await xeroB.put('/Invoices', { Invoices: [newInvoice] });
```

### 3e. Copy Payments (if invoice is PAID)
```javascript
if (invoice.AmountPaid > 0) {
  for (const payment of invoice.Payments) {
    // The invoice's Payments array doesn't include Account details — fetch the payment directly
    const detail = await xeroA.get(`/Payments/${payment.PaymentID}`);
    const fullPayment = detail.Payments?.[0] || payment;
    const code = fullPayment.Account?.Code;
    const name = fullPayment.Account?.Name;
    // TimelyPay (Xero A 100.2) maps to Richmond's intercompany clearing account (100.8)
    const mapped = mapPaymentAccount(code);

    await xeroB.put('/Payments', {
      Payments: [{
        Invoice:  { InvoiceID: xeroBInvoiceId },
        Account:  { Code: mapped },
        Date:     xeroDateToISO(fullPayment.Date),
        Amount:   fullPayment.Amount
      }]
    });
  }
}
```

Note: TimelyPay payments ARE copied to Xero B, allocated to account 100.8
"TimelyPay Clearing Account (TAEGA Pty Ltd)" — Richmond has no TimelyPay
integration of its own, so the funds are received by the CBD entity and booked
against this intercompany clearing account. They are also deleted from Xero A in
step 3g below, along with every other payment on the invoice.

Watch out: codes 100.2 and 100.8 mean opposite things in the two orgs. Xero A's
100.2 (Timely Clearing) maps to Xero B's 100.8, while Xero A's 100.8 (CommBank
Terminal Clearing) maps to Xero B's 100.2.

### 3f. Update Original in Xero A (add note)
```javascript
await xeroA.post(`/Invoices/${invoice.InvoiceID}`, {
  Invoices: [{
    InvoiceID: invoice.InvoiceID,
    Reference: `Moved to Richmond Xero on ${today}`
  }]
});
```

### 3g. Delete Payments and Void Original in Xero A

Xero will not allow voiding an invoice that has payments allocated. If the
invoice is PAID, delete every payment on it in Xero A first (including
TimelyPay payments — they're not preserved in Xero A once the invoice moves to
Xero B), then void the invoice. AUTHORISED invoices have no payments, so this
deletion step is a no-op for them.

```javascript
if (invoice.AmountPaid > 0) {
  for (const payment of invoice.Payments) {
    await xeroA.post(`/Payments/${payment.PaymentID}`, {
      Payments: [{ PaymentID: payment.PaymentID, Status: 'DELETED' }]
    });
  }
}

await xeroA.post(`/Invoices/${invoice.InvoiceID}`, {
  Invoices: [{
    InvoiceID: invoice.InvoiceID,
    Status:    'VOIDED'
  }]
});
```

Both AUTHORISED and PAID Richmond invoices are now voided in Xero A after a
successful migration to Xero B.

---

## Step 4: Update Last Run Timestamp

Only update if the run completed without fatal errors:

```javascript
fs.writeFileSync('data/last-run.json', JSON.stringify({
  lastRun:  new Date().toISOString(),
  invoicesProcessed: count,
  invoicesFailed:    errors.length
}));
```

---

## Error Handling Strategy

| Error | Action |
|---|---|
| Invoice already in Xero B | Skip, log warning, continue |
| Contact creation failed | Skip invoice, log error, continue |
| Invoice creation failed | Skip (do NOT void original), log error, continue |
| Payment copy failed | Log warning, still attempt payment deletion + void (invoice is created) |
| Payment deletion or void failed | Log error (invoice is in both systems — manual cleanup needed) |
| TimelyPay payment on Richmond invoice | Copied to Xero B account 100.8 (intercompany clearing), noted in the log; also deleted from Xero A as part of the void step |
| Xero API rate limit (429) | Wait (honouring `Retry-After`), retry up to 5 times, then fail. `X-Rate-Limit-Problem` distinguishes `Minute` from `Daily`; logged to `data/rate-limit.log` |
| Gateway error (502/503/504) or dropped socket on a **GET** | Retry up to 3 attempts with backoff |
| Gateway error or dropped socket on a **write** (PUT/POST) | NOT retried — Xero may already have applied it. Fails with "this write may or may not have been applied"; the next run's idempotency check reconciles it |
| Xero API auth failure (401) | Refresh token and retry once |

---

## Payment Timing and the Void Mechanism

### What happens if a payment is allocated after the invoice is synced?

**Short answer:** It can't happen in normal operation, because the void prevents it.

Once a Richmond invoice is synced:
1. The Xero A invoice is **VOIDED**
2. Xero will not allow a payment to be applied to a voided invoice
3. Therefore, all subsequent payments must be applied **directly in Xero B**

The void step is what enforces the correct workflow — once an invoice moves to Xero B, all activity (payments, credits, adjustments) happens in Xero B only.

### What if the invoice was synced while unpaid (AUTHORISED)?

The bookkeeper applies the payment directly in Xero B. No sync action needed or possible.

### What if a payment is applied in Xero A before the first sync?

This is handled correctly. The sync fetches both AUTHORISED and PAID invoices. If the invoice is already PAID when the sync runs:
1. Payments are copied to Xero B
2. Payments are deleted from Xero A
3. Invoice is voided in Xero A

### Invoices synced but not voided (self-healing since 2026-09-10)

If an invoice reached Xero B but was NOT voided in Xero A — a failed run, a 504
whose response was lost, or manual intervention — the next sync repairs it:

- The invoice is fetched again (its date is still inside the `Date >= lastRun` window)
- The idempotency check finds it in Xero B and skips creation
- **The Xero A original is then voided anyway**, deleting its payments first if PAID
- The row is logged as `duplicate` with a `voidedAt` timestamp

An original already `VOIDED` in Xero A is left alone, so re-runs are safe to repeat.

The previous behaviour skipped without voiding, which silently left the invoice
live in both orgs and missed any payment later applied in Xero A. That gap is closed.

---

## Dry Run Mode

When `DRY_RUN=true` (CLI) or the UI checkbox is ticked:
- All READ operations execute normally
- Invoice creation, payment copying, the reference note and the void are logged
  but not executed
- Output clearly marked "[DRY RUN]"

```
[DRY RUN] Would create invoice #12649 for Rachel Su in Xero B ($2,626)
[DRY RUN] Would copy 1 payment to Xero B
[DRY RUN] Would delete 1 payment(s) from Xero A invoice #12649
[DRY RUN] Would void invoice #12649 in Xero A
```

### Known bug: dry run is NOT read-only

The UI labels this "preview, no writes". That is currently false.

`findOrCreateContact` is called at `sync.js:110`, *before* the `if (dryRun)`
guard at `sync.js:126`. So a dry run will **create real contacts in Xero B**
(`contact-sync.js:32`) for any customer not already there. Nothing else is
written, but contacts are.

Two consequences:

1. **Contacts accumulate in Richmond from previews.** After a dry run over a
   large backlog, Xero B holds contacts for invoices that were never synced.
2. **A dry run costs 2–3 Xero B API calls per invoice** — the idempotency check
   plus one or two contact lookups, plus a create on a miss. On the Starter tier
   (1,000 calls/day/org) a 200-invoice preview consumes roughly half the daily
   budget. Two previews consume all of it. This is what happened on 2026-09-09;
   see the Rate Limits section in `xero-auth.md`.

**Until this is fixed: do not dry-run a large backlog before a live run.** There
is not enough daily quota to do both.

The fix is to skip the contact create under `dryRun` and log
`[DRY RUN] Would create contact X` instead. It pairs naturally with prefetching
Xero B contacts once per run, which removes the per-invoice lookups entirely.
