# Sync Engine Design Spec
**Date:** 2026-06-03
**Scope:** Core sync engine — Phase 1 (no web UI, no Google Sheets yet)

---

## What We're Building

The sync engine transfers TAEGA Richmond Clinic invoices from Xero A (CBD) → Xero B (Richmond). It runs as a Node.js script, triggered manually. The web UI and Google Sheets logging come in a later phase.

---

## Module Breakdown

| File | Responsibility |
|------|---------------|
| `src/xero-client.js` | Raw Xero API calls (GET/PUT/POST) + OAuth token refresh |
| `src/invoice-processor.js` | Pure logic: Richmond filter, account code mapping, line item transformation |
| `src/contact-sync.js` | Find contact in Xero B by email/name; create if missing |
| `src/payment-sync.js` | Copy payments from Xero A → Xero B; skip TimelyPay |
| `src/sync.js` | Orchestrator: fetches invoices, calls modules in sequence, handles per-invoice errors |
| `src/sheets-logger.js` | Stub only in Phase 1 — logs to console; real Sheets implementation later |

---

## Data Flow

For each invoice processed:

```
sync.js
  │
  ├─ xero-client.getInvoices(since)           → array of raw Xero invoice objects
  ├─ invoice-processor.isRichmondInvoice()    → true/false filter
  ├─ xero-client.invoiceExistsInB()           → true/false idempotency check
  ├─ contact-sync.findOrCreate(invoice)       → { ContactID } for Xero B
  ├─ invoice-processor.buildXeroBInvoice()    → mapped invoice payload (line items remapped)
  ├─ xero-client.createInvoice(payload)       → { InvoiceID } in Xero B
  ├─ payment-sync.copyPayments()              → copies each payment, skips TimelyPay
  ├─ xero-client.voidInvoice()               → voids original in Xero A
  └─ sheets-logger.log(result)               → console in Phase 1
```

Each step only runs if the previous succeeded. If invoice creation in Xero B fails, voiding is skipped entirely.

---

## Key Business Rules

1. **Richmond detection:** any line item description containing "richmond" (case-insensitive)
2. **Idempotency:** check Xero B for existing invoice by `InvoiceNumber` before creating
3. **Never delete:** originals in Xero A are VOIDed (not deleted) with reference note "Moved to Richmond Xero on [date]"
4. **TimelyPay rule:** never copy TimelyPay payments to Xero B — log alert, skip that payment
5. **Account codes:** remapped on line items via `getAccountCode(description, amount)`

### Account Code Logic

```javascript
function getAccountCode(description, unitAmount) {
  const desc = (description || '').toLowerCase();
  const amount = parseFloat(unitAmount) || 0;
  if (amount < 0 || desc.includes(' off')) return '200.2';  // discount
  if (desc.includes('fee charged for processing') || desc.includes('card payment')) return '260'; // processing fee
  if (desc.includes('refund')) return '200.1';  // refund
  return '200';  // default: sales
}
```

### Payment Account Mapping

```javascript
const PAYMENT_ACCOUNT_MAP = {
  '100.1': '100.1',   // main bank
  '100.3': '100.3',   // bank transfer clearing
  '100.4': '100.4',   // cash clearing
  '100.5': '100.5',   // credit giveaway clearing
  '100.6': '100.6',   // wechat clearing
  '100.7': '100.7',   // vip voucher clearing
  '610':   '610',     // accounts receivable
};
// Any account with "timely" in name or code → null (skip, log error)
```

---

## Error Handling

| Scenario | Behaviour |
|----------|-----------|
| Invoice already in Xero B | Skip, log `duplicate`, continue |
| Contact create fails | Skip invoice, log `error`, continue |
| Invoice create fails | Skip — do NOT void original; log `error`, continue |
| Payment copy fails | Log warning; still void (invoice exists in B) |
| Void fails | Log `error` — invoice in both systems, manual cleanup needed |
| TimelyPay payment detected | Skip that payment, log alert, continue |
| Xero 401 (token expired) | Auto-refresh token, retry once |
| Xero 429 (rate limit) | Wait 60s, retry once |

---

## Testing Strategy

**Test runner:** Jest
**HTTP mocking:** nock (intercepts HTTP calls to Xero API URLs)

### Layer 1 — Pure unit tests (no mocks)
Pure logic functions tested directly:
- `isRichmondInvoice(invoice)`
- `getAccountCode(description, amount)`
- `mapPaymentAccount(code, accountName)`

### Layer 2 — HTTP-intercepted tests (nock + fixtures)
API-touching modules tested with nock returning fixture JSON:
- `xero-client.js` — token refresh, GET/PUT/POST calls
- `contact-sync.js` — find by email, find by name, create contact
- `payment-sync.js` — copy payment, skip TimelyPay, handle 429

### Layer 3 — Orchestration tests
`sync.js` tested end-to-end through full sequence against fixture data, verifying correct wiring between modules.

### Test File Structure

```
tests/
├── fixtures/
│   ├── xero-invoice-richmond.json    # invoice with Richmond line items
│   ├── xero-invoice-cbd.json         # invoice without Richmond (should be ignored)
│   ├── xero-invoice-paid.json        # paid Richmond invoice with payments
│   └── xero-contacts.json            # contact search results
├── invoice-processor.test.js
├── contact-sync.test.js
├── payment-sync.test.js
├── xero-client.test.js
└── sync.test.js
```

---

## State Persistence

- Last successful run timestamp stored in `data/last-run.json`
- On next run: fetch invoices updated since that timestamp
- First run (no file): fetch last 7 days
- Updated only after a run completes without fatal errors

---

## Out of Scope (Phase 1)

- Web UI (`server.js`, `public/index.html`)
- Real Google Sheets logging (`sheets-logger.js` is a console stub)
- OAuth setup script (`scripts/oauth-setup.js`)
- Scheduling / cron

---

## Environment Variables Used

```env
XERO_A_CLIENT_ID
XERO_A_CLIENT_SECRET
XERO_A_TENANT_ID
XERO_A_REFRESH_TOKEN

XERO_B_CLIENT_ID
XERO_B_CLIENT_SECRET
XERO_B_TENANT_ID
XERO_B_REFRESH_TOKEN

DRY_RUN=false
VOID_ORIGINAL=true
PORT=4000
```
