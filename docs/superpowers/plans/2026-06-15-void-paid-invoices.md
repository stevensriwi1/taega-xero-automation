# Void PAID Richmond Invoices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a PAID Richmond invoice is migrated to Xero B, delete its payment(s) in Xero A and then void it — closing the gap where PAID invoices currently only get a reference note and stay live in Xero A.

**Architecture:** Add a new `deletePayments(invoice, opts)` function to `src/payment-sync.js` that marks each payment on the Xero A invoice as `DELETED`. Wire it into `src/sync.js`'s per-invoice flow, between the existing "copy payments to Xero B" step and the "void in Xero A" step, and make the void step unconditional (it currently only runs for `Status === 'AUTHORISED'`).

**Tech Stack:** Node.js, Jest (test runner, already a devDependency but not yet wired up), `jest.mock()` for isolating `xero-client`/`fs`/etc — no real HTTP calls in tests.

---

## Task 1: Wire up Jest and add `deletePayments` to `payment-sync.js`

**Files:**
- Modify: `package.json`
- Modify: `src/payment-sync.js`
- Test: `src/payment-sync.test.js`

- [ ] **Step 1: Add a `test` script to `package.json`**

In `package.json`, add a `test` script alongside the existing scripts:

```json
  "scripts": {
    "start": "node server.js",
    "sync": "node src/sync.js",
    "setup": "node scripts/oauth-setup.js",
    "test-connection": "node scripts/test-connection.js",
    "test-dry": "DRY_RUN=true node src/sync.js",
    "test": "jest"
  },
```

- [ ] **Step 2: Write the failing tests for `deletePayments`**

Create `src/payment-sync.test.js`:

```javascript
'use strict';

jest.mock('./xero-client');

const { xeroRequest } = require('./xero-client');
const { deletePayments } = require('./payment-sync');

describe('deletePayments', () => {
  beforeEach(() => {
    xeroRequest.mockReset();
  });

  test('deletes each payment on the invoice', async () => {
    xeroRequest.mockResolvedValue({});

    const invoice = {
      InvoiceNumber: 'INV-1001',
      Payments: [
        { PaymentID: 'pay-1', Amount: 100 },
        { PaymentID: 'pay-2', Amount: 50 },
      ],
    };

    await deletePayments(invoice, { log: () => {} });

    expect(xeroRequest).toHaveBeenCalledTimes(2);
    expect(xeroRequest).toHaveBeenNthCalledWith(1, 'A', 'POST', 'Payments/pay-1', {
      Payments: [{ PaymentID: 'pay-1', Status: 'DELETED' }],
    });
    expect(xeroRequest).toHaveBeenNthCalledWith(2, 'A', 'POST', 'Payments/pay-2', {
      Payments: [{ PaymentID: 'pay-2', Status: 'DELETED' }],
    });
  });

  test('does nothing when invoice has no payments', async () => {
    const invoice = { InvoiceNumber: 'INV-1002', Payments: [] };

    await deletePayments(invoice, { log: () => {} });

    expect(xeroRequest).not.toHaveBeenCalled();
  });

  test('dry run logs without calling Xero', async () => {
    const invoice = {
      InvoiceNumber: 'INV-1001',
      Payments: [{ PaymentID: 'pay-1', Amount: 100 }],
    };
    const logs = [];

    await deletePayments(invoice, { dryRun: true, log: (msg) => logs.push(msg) });

    expect(xeroRequest).not.toHaveBeenCalled();
    expect(logs.some(l => l.includes('Would delete payment $100'))).toBe(true);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm test -- payment-sync.test.js`
Expected: FAIL — `deletePayments is not a function` (it's not exported yet).

- [ ] **Step 4: Implement `deletePayments` in `src/payment-sync.js`**

Add the new function above the `module.exports` line in `src/payment-sync.js` (after `copyPayments`):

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
```

Update the export line at the bottom of `src/payment-sync.js`:

```javascript
module.exports = { copyPayments, mapPaymentAccount, deletePayments };
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- payment-sync.test.js`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add package.json src/payment-sync.js src/payment-sync.test.js
git commit -m "feat: add deletePayments to remove Xero A payments before voiding"
```

---

## Task 2: Wire `deletePayments` into the sync flow and void PAID invoices unconditionally

**Files:**
- Modify: `src/sync.js`
- Test: `src/sync.test.js`

- [ ] **Step 1: Write the failing tests for the sync flow**

Create `src/sync.test.js`:

```javascript
'use strict';

jest.mock('fs');
jest.mock('./xero-client');
jest.mock('./contact-sync');
jest.mock('./payment-sync');
jest.mock('./sync-logger');

const { xeroRequest } = require('./xero-client');
const { findOrCreateContact } = require('./contact-sync');
const { copyPayments, deletePayments } = require('./payment-sync');
const { logRow } = require('./sync-logger');
const { runSync } = require('./sync');

const paidInvoice = {
  InvoiceID: 'inv-paid-1',
  InvoiceNumber: 'INV-1001',
  Status: 'PAID',
  AmountPaid: 199,
  Total: 199,
  DateString: '2026-06-01T00:00:00',
  DueDateString: '2026-06-15T00:00:00',
  Contact: { Name: 'Jane Doe', EmailAddress: 'jane@example.com' },
  LineItems: [{
    Description: 'A/W: Jawline with Dr Jonathan Loo at TAEGA Richmond Clinic',
    Quantity: 1,
    UnitAmount: 199,
  }],
};

const fullPaidInvoiceWithPayments = {
  ...paidInvoice,
  Payments: [{ PaymentID: 'pay-1', Amount: 199, Date: '/Date(1780963200000+0000)/' }],
};

const authorisedInvoice = {
  InvoiceID: 'inv-auth-1',
  InvoiceNumber: 'INV-1002',
  Status: 'AUTHORISED',
  AmountPaid: 0,
  Total: 350,
  DateString: '2026-06-02T00:00:00',
  DueDateString: '2026-06-16T00:00:00',
  Contact: { Name: 'John Smith', EmailAddress: 'john@example.com' },
  LineItems: [{
    Description: 'Consult and Treatment at TAEGA Richmond Clinic',
    Quantity: 1,
    UnitAmount: 350,
  }],
};

function voidCalls(invoiceId) {
  return xeroRequest.mock.calls.filter(([acct, method, path, body]) =>
    acct === 'A' && method === 'POST' && path === `Invoices/${invoiceId}` &&
    body?.Invoices?.[0]?.Status === 'VOIDED'
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.VOID_ORIGINAL;
});

test('deletes Xero A payments and voids a PAID Richmond invoice', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-1', Name: 'Jane Doe' });
  copyPayments.mockResolvedValue();
  deletePayments.mockResolvedValue();

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [paidInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'B' && method === 'PUT' && path === 'Invoices') {
      return { Invoices: [{ InvoiceID: 'xero-b-1' }] };
    }
    if (account === 'A' && method === 'GET' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [fullPaidInvoiceWithPayments] };
    }
    if (account === 'A' && method === 'POST' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [{ InvoiceID: paidInvoice.InvoiceID }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const result = await runSync({ log: () => {} });

  expect(result).toEqual({ processed: 1, skipped: 0, errors: 0, cancelled: false });
  expect(copyPayments).toHaveBeenCalledWith(
    fullPaidInvoiceWithPayments, 'xero-b-1', expect.objectContaining({ dryRun: false })
  );
  expect(deletePayments).toHaveBeenCalledWith(
    fullPaidInvoiceWithPayments, expect.objectContaining({ dryRun: false })
  );
  expect(voidCalls(paidInvoice.InvoiceID)).toHaveLength(1);
  expect(logRow).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
  expect(logRow.mock.calls[0][0].voidedAt).not.toBe('');
});

test('voids an AUTHORISED Richmond invoice without attempting payment deletion', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-2', Name: 'John Smith' });

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [authorisedInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'B' && method === 'PUT' && path === 'Invoices') {
      return { Invoices: [{ InvoiceID: 'xero-b-2' }] };
    }
    if (account === 'A' && method === 'POST' && path === `Invoices/${authorisedInvoice.InvoiceID}`) {
      return { Invoices: [{ InvoiceID: authorisedInvoice.InvoiceID }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const result = await runSync({ log: () => {} });

  expect(result).toEqual({ processed: 1, skipped: 0, errors: 0, cancelled: false });
  expect(copyPayments).not.toHaveBeenCalled();
  expect(deletePayments).not.toHaveBeenCalled();
  expect(voidCalls(authorisedInvoice.InvoiceID)).toHaveLength(1);
});

test('dry run logs payment deletion and void for a PAID invoice without writing', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-1', Name: 'Jane Doe' });
  copyPayments.mockResolvedValue();

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [paidInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'A' && method === 'GET' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [fullPaidInvoiceWithPayments] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const logs = [];
  const result = await runSync({ dryRun: true, log: (msg) => logs.push(msg) });

  expect(result.processed).toBe(1);
  expect(deletePayments).not.toHaveBeenCalled();
  expect(logs.some(l => l.includes('Would delete 1 payment(s) from Xero A invoice #INV-1001'))).toBe(true);
  expect(logs.some(l => l.includes('Would void invoice #INV-1001 in Xero A'))).toBe(true);

  const writeCalls = xeroRequest.mock.calls.filter(([, method]) => method !== 'GET');
  expect(writeCalls).toHaveLength(0);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- sync.test.js`
Expected: FAIL — the PAID-invoice test fails because `deletePayments` is never called and `voidedAt` stays `''` (PAID invoices aren't voided yet). The dry-run test fails because the "Would void" log line is only printed for AUTHORISED invoices.

- [ ] **Step 3: Update the sync flow in `src/sync.js`**

First, update the import at the top of `src/sync.js` (around line 8):

```javascript
const { copyPayments, deletePayments } = require('./payment-sync');
```

Then replace the block that copies payments and handles the original-invoice update (currently `src/sync.js:131-162`):

```javascript
      // Copy payments if any
      if (invoice.AmountPaid > 0) {
        // Fetch full invoice to ensure Payments array is populated
        const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
        const fullInvoice = full.Invoices?.[0] || invoice;
        await copyPayments(fullInvoice, xeroBInvoiceId, { dryRun, log });
      }

      // Update original in Xero A
      const today = new Date().toISOString().split('T')[0];
      let voidedAt = '';

      if (dryRun) {
        log(`  [DRY RUN] Would add reference note to Xero A invoice`);
        if (invoice.Status === 'AUTHORISED') {
          log(`  [DRY RUN] Would void invoice #${num} in Xero A`);
        }
      } else if (process.env.VOID_ORIGINAL !== 'false') {
        await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
          Invoices: [{ InvoiceID: invoice.InvoiceID, Reference: `Moved to Richmond Xero on ${today}` }],
        });

        if (invoice.Status === 'AUTHORISED') {
          await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
            Invoices: [{ InvoiceID: invoice.InvoiceID, Status: 'VOIDED' }],
          });
          voidedAt = new Date().toISOString();
          log(`  → Voided in Xero A`);
        } else {
          log(`  → Status is ${invoice.Status} — reference note added, not voided`);
        }
      }
```

with:

```javascript
      // Copy payments if any, and keep the full invoice (with Payments) for later deletion
      let fullInvoice = invoice;
      if (invoice.AmountPaid > 0) {
        // Fetch full invoice to ensure Payments array is populated
        const full = await xeroRequest('A', 'GET', `Invoices/${invoice.InvoiceID}`);
        fullInvoice = full.Invoices?.[0] || invoice;
        await copyPayments(fullInvoice, xeroBInvoiceId, { dryRun, log });
      }

      // Update original in Xero A
      const today = new Date().toISOString().split('T')[0];
      let voidedAt = '';

      if (dryRun) {
        log(`  [DRY RUN] Would add reference note to Xero A invoice`);
        if (invoice.AmountPaid > 0) {
          log(`  [DRY RUN] Would delete ${fullInvoice.Payments?.length || 0} payment(s) from Xero A invoice #${num}`);
        }
        log(`  [DRY RUN] Would void invoice #${num} in Xero A`);
      } else if (process.env.VOID_ORIGINAL !== 'false') {
        await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
          Invoices: [{ InvoiceID: invoice.InvoiceID, Reference: `Moved to Richmond Xero on ${today}` }],
        });

        if (invoice.AmountPaid > 0) {
          await deletePayments(fullInvoice, { dryRun, log });
        }

        await xeroRequest('A', 'POST', `Invoices/${invoice.InvoiceID}`, {
          Invoices: [{ InvoiceID: invoice.InvoiceID, Status: 'VOIDED' }],
        });
        voidedAt = new Date().toISOString();
        log(`  → Voided in Xero A`);
      }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test -- sync.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Run the full test suite**

Run: `npm test`
Expected: PASS (all tests in `payment-sync.test.js` and `sync.test.js`)

- [ ] **Step 6: Commit**

```bash
git add src/sync.js src/sync.test.js
git commit -m "feat: delete Xero A payments and void PAID Richmond invoices after migration"
```

---

## Task 3: Update documentation

**Files:**
- Modify: `docs/sync-logic.md`
- Modify: `docs/requirements.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update `docs/sync-logic.md`**

Replace section 3e–3g (currently `docs/sync-logic.md:119-162`) with:

```markdown
### 3e. Copy Payments (if invoice is PAID)
```javascript
if (invoice.AmountPaid > 0) {
  for (const payment of invoice.Payments) {
    // NEVER copy TimelyPay payments to Richmond
    const accountCode = payment.Account?.Code;
    if (['100.2_timely', 'timely_clearing'].includes(accountCode)) {
      log.error(`TimelyPay payment on Richmond invoice ${invoice.InvoiceNumber} — manual review needed`);
      continue;
    }

    const mappedAccount = mapPaymentAccount(payment.Account.Code);

    await xeroB.put('/Payments', {
      Payments: [{
        Invoice:  { InvoiceID: created.InvoiceID },
        Account:  { Code: mappedAccount },
        Date:     payment.DateString,
        Amount:   payment.Amount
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
```

- [ ] **Step 2: Update the error handling table in `docs/sync-logic.md`**

In the error handling table (`docs/sync-logic.md:182-191`), update the "Payment copy failed" and "Void failed" rows:

```markdown
| Payment copy failed | Log warning, still attempt payment deletion + void (invoice is created) |
| Payment deletion or void failed | Log error (invoice is in both systems — manual cleanup needed) |
```

- [ ] **Step 3: Update the dry run example in `docs/sync-logic.md`**

Update the example block at the end of `docs/sync-logic.md` (currently lines 203-206):

```
[DRY RUN] Would create invoice #12649 for Rachel Su in Xero B ($2,626)
[DRY RUN] Would copy 1 payment to Xero B
[DRY RUN] Would delete 1 payment(s) from Xero A invoice #12649
[DRY RUN] Would void invoice #12649 in Xero A
```

- [ ] **Step 4: Update `docs/requirements.md` F4 and F5**

Replace F4 (`docs/requirements.md:43-48`):

```markdown
### F4 — Payment Copying
- If the original invoice in Xero A is PAID:
  - Copy all payment records to Xero B
  - Map payment accounts correctly (see data-mapping.md)
  - NEVER copy TimelyPay payments (Richmond uses CommBank, not TimelyPay)
  - If a TimelyPay payment is detected on a Richmond invoice → log it (not
    copied to Xero B, but still deleted from Xero A per F5)
```

Replace F5 (`docs/requirements.md:50-54`):

```markdown
### F5 — Void Original in Xero A
- After successful creation in Xero B:
  - Add reference note to Xero A invoice: "Moved to Richmond Xero on [date]"
  - If the invoice is PAID, delete every payment on it in Xero A first
    (including TimelyPay payments) — Xero rejects voiding an invoice with
    payments allocated
  - Void the invoice in Xero A
  - Never DELETE the invoice itself — always VOID (preserves audit trail)
```

- [ ] **Step 5: Update `CLAUDE.md` business rules**

In `CLAUDE.md`, under "Important Business Rules" (the numbered list), add a new
rule after rule 4 ("Never copy TimelyPay payments to Xero B..."):

```markdown
5. **Voiding PAID invoices**: before voiding a PAID invoice in Xero A, delete
   all of its payments in Xero A first (including TimelyPay payments) — Xero
   rejects voiding an invoice with payments allocated
```

Renumber the existing rule 5 ("Idempotency...") to 6.

- [ ] **Step 6: Commit**

```bash
git add docs/sync-logic.md docs/requirements.md CLAUDE.md
git commit -m "docs: document deleting Xero A payments before voiding PAID invoices"
```

---

## Self-Check

- [ ] `npm test` passes with all 6 tests (3 in `payment-sync.test.js`, 3 in `sync.test.js`)
- [ ] `npm run test-dry` against real data shows `Would delete N payment(s)` and `Would void invoice #X in Xero A` for PAID Richmond invoices
- [ ] `docs/sync-logic.md`, `docs/requirements.md`, and `CLAUDE.md` all reflect the new behavior
