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
GET /Invoices?page=1&where=Date>=DateTime(YYYY,MM,DD)&Status="AUTHORISED OR PAID"
```

**Important:** `&page=1` is required — without it, Xero omits line item details.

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
```javascript
// Check if invoice already exists in Xero B
const existing = await xeroB.get(`/Invoices?where=InvoiceNumber="${inv.InvoiceNumber}"`);
if (existing.Invoices.length > 0) {
  log.warn(`Invoice ${inv.InvoiceNumber} already exists in Xero B — skipping`);
  return;
}
```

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
    const mapped = mapPaymentAccount(code, name);

    // NEVER copy TimelyPay payments to Richmond (mapPaymentAccount returns null for them)
    if (mapped === null) {
      log(`  ⚠ TimelyPay payment on ${invoice.InvoiceNumber} — MANUAL REVIEW NEEDED (not copied to Richmond)`);
      continue;
    }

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

Note: TimelyPay payments are still never copied to Xero B (Richmond has no
TimelyPay account) — but they ARE deleted from Xero A in step 3g below, along
with every other payment on the invoice.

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
| TimelyPay payment on Richmond invoice | Log warning "MANUAL REVIEW NEEDED" (not copied to Xero B; deleted from Xero A as part of the void step) |
| Xero API rate limit (429) | Wait 60 seconds, retry |
| Xero API auth failure (401) | Refresh token and retry once |

---

## Dry Run Mode

When `DRY_RUN=true` in environment:
- All READ operations execute normally
- All WRITE operations are logged but not executed
- Output clearly marked "[DRY RUN]"

```
[DRY RUN] Would create invoice #12649 for Rachel Su in Xero B ($2,626)
[DRY RUN] Would copy 1 payment to Xero B
[DRY RUN] Would delete 1 payment(s) from Xero A invoice #12649
[DRY RUN] Would void invoice #12649 in Xero A
```
