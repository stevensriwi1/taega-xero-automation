# Sync Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the TAEGA invoice sync engine — transfers Richmond Clinic invoices from Xero A (CBD) to Xero B (Richmond), with full test coverage.

**Architecture:** Five focused modules wired by an orchestrator. Pure logic (Richmond detection, account code mapping) is tested without mocks. API-touching modules are tested with nock intercepting real HTTP calls against fixture JSON. The orchestrator is tested end-to-end through nock.

**Tech Stack:** Node.js 20+, Express (later), axios, Jest, nock, dotenv

---

## File Map

| File | Status | Responsibility |
|------|--------|---------------|
| `src/invoice-processor.js` | Create | Pure logic: Richmond filter, account codes, line item mapping |
| `src/xero-client.js` | Create | Xero REST API wrapper + OAuth token refresh |
| `src/contact-sync.js` | Create | Find or create contact in Xero B |
| `src/payment-sync.js` | Create | Copy payments Xero A → Xero B, skip TimelyPay |
| `src/sheets-logger.js` | Create | Console stub (real Sheets in later phase) |
| `src/sync.js` | Create | Orchestrator: runs full sequence per invoice |
| `tests/fixtures/xero-invoices-list.json` | Create | List of invoices from Xero A (mix of Richmond + CBD) |
| `tests/fixtures/xero-invoice-paid.json` | Create | Single paid Richmond invoice with payments |
| `tests/fixtures/xero-invoice-timely.json` | Create | Richmond invoice with TimelyPay payment |
| `tests/fixtures/xero-contacts-found.json` | Create | Contact search result (contact exists) |
| `tests/fixtures/xero-contacts-empty.json` | Create | Contact search result (no match) |
| `tests/fixtures/xero-contact-created.json` | Create | Response from creating a new contact |
| `tests/invoice-processor.test.js` | Create | Unit tests — pure logic, no mocks |
| `tests/xero-client.test.js` | Create | HTTP-intercepted tests with nock |
| `tests/contact-sync.test.js` | Create | HTTP-intercepted tests with nock |
| `tests/payment-sync.test.js` | Create | HTTP-intercepted tests with nock |
| `tests/sync.test.js` | Create | End-to-end orchestration tests with nock |
| `data/last-run.json` | Create (gitignored) | Persists last successful sync timestamp |
| `.env.example` | Create | Template for developer setup |
| `.gitignore` | Create | Ignores .env, data/, tokens |
| `package.json` | Modify | Add jest config, test scripts, install deps |

---

## Task 1: Project Setup

**Files:**
- Modify: `package.json`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `data/.gitkeep`
- Create: `src/.gitkeep`

- [ ] **Step 1: Install dev dependencies**

```bash
cd "/Users/steven/Library/CloudStorage/OneDrive-Personal/Indevo/TAEGA bookkeeping/taega-xero-automation"
npm install --save-dev jest nock
```

Expected: `jest` and `nock` appear in `devDependencies` in `package.json`.

- [ ] **Step 2: Update package.json with jest config and scripts**

Replace the entire `package.json` with:

```json
{
  "name": "taega-xero-sync",
  "version": "1.0.0",
  "description": "Syncs Richmond clinic invoices from Xero CBD to Xero Richmond",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "sync": "node src/sync.js",
    "setup": "node scripts/oauth-setup.js",
    "test-connection": "node scripts/test-connection.js",
    "test-dry": "DRY_RUN=true node src/sync.js",
    "test": "jest",
    "test:watch": "jest --watch",
    "test:coverage": "jest --coverage"
  },
  "jest": {
    "testEnvironment": "node",
    "testMatch": ["**/tests/**/*.test.js"],
    "setupFiles": ["./jest.setup.js"]
  },
  "dependencies": {
    "axios": "^1.7.0",
    "dotenv": "^16.4.0",
    "express": "^4.19.0",
    "googleapis": "^144.0.0"
  },
  "devDependencies": {
    "jest": "^29.0.0",
    "nock": "^13.0.0"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

- [ ] **Step 3: Create .gitignore**

```
.env
data/last-run.json
data/tokens.json
node_modules/
google-credentials.json
```

- [ ] **Step 4: Create .env.example**

```env
# Xero A (CBD)
XERO_A_CLIENT_ID=
XERO_A_CLIENT_SECRET=
XERO_A_TENANT_ID=
XERO_A_REFRESH_TOKEN=

# Xero B (Richmond)
XERO_B_CLIENT_ID=
XERO_B_CLIENT_SECRET=
XERO_B_TENANT_ID=
XERO_B_REFRESH_TOKEN=

# Google Sheets (Phase 2)
GOOGLE_SHEETS_ID=13QxUqS2LdWOcHwhCwrsS3WOXhv6onBNLvgsZytq5i7w
GOOGLE_SERVICE_ACCOUNT_JSON=

# App
PORT=4000
DRY_RUN=false
VOID_ORIGINAL=true

# Test overrides (do not set in production)
# TOKEN_FILE=/tmp/test-tokens.json
# RATE_LIMIT_WAIT_MS=10
```

- [ ] **Step 5: Create placeholder directories**

```bash
mkdir -p "/Users/steven/Library/CloudStorage/OneDrive-Personal/Indevo/TAEGA bookkeeping/taega-xero-automation/src"
mkdir -p "/Users/steven/Library/CloudStorage/OneDrive-Personal/Indevo/TAEGA bookkeeping/taega-xero-automation/tests/fixtures"
mkdir -p "/Users/steven/Library/CloudStorage/OneDrive-Personal/Indevo/TAEGA bookkeeping/taega-xero-automation/data"
touch "/Users/steven/Library/CloudStorage/OneDrive-Personal/Indevo/TAEGA bookkeeping/taega-xero-automation/data/.gitkeep"
```

- [ ] **Step 6: Create jest.setup.js**

This disables real HTTP calls globally across all tests. Any test that makes an unintercepted HTTP call will fail loudly rather than silently leaking.

Create `jest.setup.js`:

```javascript
const nock = require('nock');
nock.disableNetConnect();
```

- [ ] **Step 8: Verify jest runs (no tests yet)**

```bash
npm test
```

Expected output: `No tests found` or `Test Suites: 0` — not an error, just no tests yet.

---

## Task 2: Test Fixtures

**Files:**
- Create: `tests/fixtures/xero-invoices-list.json`
- Create: `tests/fixtures/xero-invoice-paid.json`
- Create: `tests/fixtures/xero-invoice-timely.json`
- Create: `tests/fixtures/xero-contacts-found.json`
- Create: `tests/fixtures/xero-contacts-empty.json`
- Create: `tests/fixtures/xero-contact-created.json`

These are realistic Xero API response payloads based on actual TAEGA invoice shapes.

- [ ] **Step 1: Create xero-invoices-list.json**

This is the response from `GET /Invoices` — contains one Richmond invoice and one CBD-only invoice.

```json
{
  "Invoices": [
    {
      "InvoiceID": "inv-richmond-001",
      "InvoiceNumber": "INV-12649",
      "Type": "ACCREC",
      "Status": "AUTHORISED",
      "Total": 2036.23,
      "AmountPaid": 0,
      "DateString": "2026-05-01",
      "DueDateString": "2026-05-01",
      "Contact": {
        "ContactID": "contact-a-001",
        "Name": "Rachel Su",
        "EmailAddress": "rachel.su@example.com",
        "FirstName": "Rachel",
        "LastName": "Su",
        "Phones": []
      },
      "LineItems": [
        {
          "Description": "A/W: Jawline with Dr Jonathan Loo at TAEGA Richmond Clinic on 01 May 2026",
          "Quantity": 1,
          "UnitAmount": 699.00,
          "AccountCode": "200"
        },
        {
          "Description": "VIP25",
          "Quantity": 1,
          "UnitAmount": -15.53,
          "AccountCode": "200.2"
        },
        {
          "Description": "Rejuran Healer + ASCE Biological Skinbooster",
          "Quantity": 1,
          "UnitAmount": 1350.00,
          "AccountCode": "200"
        },
        {
          "Description": "The fee charged for processing the card payment(s)",
          "Quantity": 1,
          "UnitAmount": 2.76,
          "AccountCode": "260"
        }
      ],
      "Payments": []
    },
    {
      "InvoiceID": "inv-cbd-001",
      "InvoiceNumber": "INV-12650",
      "Type": "ACCREC",
      "Status": "AUTHORISED",
      "Total": 890.00,
      "AmountPaid": 0,
      "DateString": "2026-05-01",
      "DueDateString": "2026-05-01",
      "Contact": {
        "ContactID": "contact-a-002",
        "Name": "John Smith",
        "EmailAddress": "john.smith@example.com",
        "FirstName": "John",
        "LastName": "Smith",
        "Phones": []
      },
      "LineItems": [
        {
          "Description": "Hyalase (Filler Dissolving) with Yasmin at The Aesthetic Group Australia (TAEGA) Clinics",
          "Quantity": 1,
          "UnitAmount": 890.00,
          "AccountCode": "200"
        }
      ],
      "Payments": []
    }
  ]
}
```

- [ ] **Step 2: Create xero-invoice-paid.json**

Richmond invoice that is fully PAID via CommBank Terminal (the normal Richmond payment method).

```json
{
  "InvoiceID": "inv-richmond-paid-001",
  "InvoiceNumber": "INV-12648",
  "Type": "ACCREC",
  "Status": "PAID",
  "Total": 698.00,
  "AmountPaid": 698.00,
  "DateString": "2026-04-30",
  "DueDateString": "2026-04-30",
  "Contact": {
    "ContactID": "contact-a-003",
    "Name": "Emma Johnson",
    "EmailAddress": "emma.j@example.com",
    "FirstName": "Emma",
    "LastName": "Johnson",
    "Phones": []
  },
  "LineItems": [
    {
      "Description": "BASIC || Masseter A/W at TAEGA Richmond Clinic",
      "Quantity": 1,
      "UnitAmount": 698.00,
      "AccountCode": "200"
    }
  ],
  "Payments": [
    {
      "PaymentID": "pay-001",
      "Amount": 698.00,
      "DateString": "2026-04-30",
      "Account": {
        "Code": "100.2",
        "Name": "CommBank Terminal Clearing"
      }
    }
  ]
}
```

- [ ] **Step 3: Create xero-invoice-timely.json**

Richmond invoice paid via TimelyPay — must never be copied to Xero B.

```json
{
  "InvoiceID": "inv-richmond-timely-001",
  "InvoiceNumber": "INV-12647",
  "Type": "ACCREC",
  "Status": "PAID",
  "Total": 429.00,
  "AmountPaid": 429.00,
  "DateString": "2026-04-29",
  "DueDateString": "2026-04-29",
  "Contact": {
    "ContactID": "contact-a-004",
    "Name": "Lucy Wang",
    "EmailAddress": "lucy.wang@example.com",
    "FirstName": "Lucy",
    "LastName": "Wang",
    "Phones": []
  },
  "LineItems": [
    {
      "Description": "Restylane Defyne at TAEGA Richmond Clinic",
      "Quantity": 1,
      "UnitAmount": 429.00,
      "AccountCode": "200"
    }
  ],
  "Payments": [
    {
      "PaymentID": "pay-timely-001",
      "Amount": 429.00,
      "DateString": "2026-04-29",
      "Account": {
        "Code": "100.2_timely",
        "Name": "Timely Clearing Account"
      }
    }
  ]
}
```

- [ ] **Step 4: Create xero-contacts-found.json**

```json
{
  "Contacts": [
    {
      "ContactID": "contact-b-existing-001",
      "Name": "Rachel Su",
      "EmailAddress": "rachel.su@example.com",
      "FirstName": "Rachel",
      "LastName": "Su"
    }
  ]
}
```

- [ ] **Step 5: Create xero-contacts-empty.json**

```json
{
  "Contacts": []
}
```

- [ ] **Step 6: Create xero-contact-created.json**

```json
{
  "Contacts": [
    {
      "ContactID": "contact-b-new-001",
      "Name": "Emma Johnson",
      "EmailAddress": "emma.j@example.com",
      "FirstName": "Emma",
      "LastName": "Johnson"
    }
  ]
}
```

---

## Task 3: invoice-processor.js (Pure Logic)

**Files:**
- Create: `src/invoice-processor.js`
- Create: `tests/invoice-processor.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/invoice-processor.test.js`:

```javascript
const {
  isRichmondInvoice,
  getAccountCode,
  mapPaymentAccount,
  buildXeroBInvoice,
} = require('../src/invoice-processor');

describe('isRichmondInvoice', () => {
  test('returns true when a line item contains "Richmond"', () => {
    const invoice = {
      LineItems: [
        { Description: 'A/W: Jawline with Dr Jonathan Loo at TAEGA Richmond Clinic on 01 May 2026' },
      ],
    };
    expect(isRichmondInvoice(invoice)).toBe(true);
  });

  test('returns true when "richmond" is lowercase', () => {
    const invoice = { LineItems: [{ Description: 'treatment at taega richmond clinic' }] };
    expect(isRichmondInvoice(invoice)).toBe(true);
  });

  test('returns false when no line item contains "Richmond"', () => {
    const invoice = {
      LineItems: [
        { Description: 'Hyalase (Filler Dissolving) with Yasmin at TAEGA Clinics' },
        { Description: 'VIP25' },
      ],
    };
    expect(isRichmondInvoice(invoice)).toBe(false);
  });

  test('returns false for empty LineItems', () => {
    expect(isRichmondInvoice({ LineItems: [] })).toBe(false);
  });

  test('handles missing Description gracefully', () => {
    const invoice = { LineItems: [{ Description: null }, { Description: undefined }] };
    expect(isRichmondInvoice(invoice)).toBe(false);
  });
});

describe('getAccountCode', () => {
  test('returns 200 for a standard service line item', () => {
    expect(getAccountCode('A/W: Jawline at TAEGA Richmond Clinic', 699)).toBe('200');
  });

  test('returns 200.2 for negative amount (discount)', () => {
    expect(getAccountCode('VIP25', -15.53)).toBe('200.2');
  });

  test('returns 200.2 when description contains " off"', () => {
    expect(getAccountCode('Dr. Yasmin 20% OFF', -97.80)).toBe('200.2');
    expect(getAccountCode('Dr. Yasmin 20% off', 0)).toBe('200.2');
  });

  test('returns 260 for card processing fee', () => {
    expect(getAccountCode('The fee charged for processing the card payment(s)', 2.76)).toBe('260');
  });

  test('returns 200.1 for refund', () => {
    expect(getAccountCode('Refund for cancelled appointment', -100)).toBe('200.1');
  });

  test('returns 200 for zero-amount complimentary service', () => {
    expect(getAccountCode('(Complimentary) HEALITE II with Dr Jonathan Loo', 0)).toBe('200');
  });

  test('handles null/undefined description', () => {
    expect(getAccountCode(null, 100)).toBe('200');
    expect(getAccountCode(undefined, 100)).toBe('200');
  });
});

describe('mapPaymentAccount', () => {
  test('maps standard account codes 1:1', () => {
    expect(mapPaymentAccount('100.1', 'Main Bank')).toBe('100.1');
    expect(mapPaymentAccount('100.3', 'Bank Transfer Clearing')).toBe('100.3');
    expect(mapPaymentAccount('100.4', 'Cash Clearing')).toBe('100.4');
    expect(mapPaymentAccount('100.6', 'WeChat Pay')).toBe('100.6');
    expect(mapPaymentAccount('610', 'Accounts Receivable')).toBe('610');
  });

  test('returns null for account with "timely" in name', () => {
    expect(mapPaymentAccount('100.2', 'Timely Clearing Account')).toBeNull();
  });

  test('returns null for account with "timely" in code', () => {
    expect(mapPaymentAccount('100.2_timely', 'Some Account')).toBeNull();
  });

  test('returns null when account name contains Timely (case-insensitive)', () => {
    expect(mapPaymentAccount('100.2', 'TIMELY CLEARING')).toBeNull();
  });
});

describe('buildXeroBInvoice', () => {
  const invoice = require('./fixtures/xero-invoices-list.json').Invoices[0];

  test('creates correct invoice structure for Xero B', () => {
    const result = buildXeroBInvoice(invoice, 'contact-b-001');
    expect(result.Type).toBe('ACCREC');
    expect(result.Contact.ContactID).toBe('contact-b-001');
    expect(result.InvoiceNumber).toBe('INV-12649');
    expect(result.Status).toBe('AUTHORISED');
    expect(result.LineAmountTypes).toBe('INCLUSIVE');
    expect(result.CurrencyCode).toBe('AUD');
  });

  test('remaps account codes correctly on line items', () => {
    const result = buildXeroBInvoice(invoice, 'contact-b-001');
    expect(result.LineItems[0].AccountCode).toBe('200');   // service
    expect(result.LineItems[1].AccountCode).toBe('200.2'); // VIP25 discount (negative)
    expect(result.LineItems[2].AccountCode).toBe('200');   // service
    expect(result.LineItems[3].AccountCode).toBe('260');   // card fee
  });

  test('sets TaxType to OUTPUT on all line items', () => {
    const result = buildXeroBInvoice(invoice, 'contact-b-001');
    result.LineItems.forEach(item => {
      expect(item.TaxType).toBe('OUTPUT');
    });
  });

  test('preserves quantity, unit amount, and description', () => {
    const result = buildXeroBInvoice(invoice, 'contact-b-001');
    expect(result.LineItems[0].Description).toBe(invoice.LineItems[0].Description);
    expect(result.LineItems[0].Quantity).toBe(1);
    expect(result.LineItems[0].UnitAmount).toBe(699.00);
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test tests/invoice-processor.test.js
```

Expected: `Cannot find module '../src/invoice-processor'`

- [ ] **Step 3: Implement invoice-processor.js**

Create `src/invoice-processor.js`:

```javascript
const PAYMENT_ACCOUNT_MAP = {
  '100.1': '100.1',
  '100.3': '100.3',
  '100.4': '100.4',
  '100.5': '100.5',
  '100.6': '100.6',
  '100.7': '100.7',
  '610':   '610',
};

function isRichmondInvoice(invoice) {
  return (invoice.LineItems || []).some(line =>
    (line.Description || '').toLowerCase().includes('richmond')
  );
}

function getAccountCode(description, unitAmount) {
  const desc = (description || '').toLowerCase();
  const amount = parseFloat(unitAmount) || 0;
  if (amount < 0 || desc.includes(' off')) return '200.2';
  if (desc.includes('fee charged for processing') || desc.includes('card payment')) return '260';
  if (desc.includes('refund')) return '200.1';
  return '200';
}

function mapPaymentAccount(code, accountName) {
  if ((accountName || '').toLowerCase().includes('timely')) return null;
  if ((code || '').toLowerCase().includes('timely')) return null;
  return PAYMENT_ACCOUNT_MAP[code] || code;
}

function buildXeroBInvoice(invoice, contactId) {
  return {
    Type: 'ACCREC',
    Contact: { ContactID: contactId },
    InvoiceNumber: invoice.InvoiceNumber,
    Date: invoice.DateString,
    DueDate: invoice.DueDateString,
    Status: 'AUTHORISED',
    LineAmountTypes: 'INCLUSIVE',
    CurrencyCode: 'AUD',
    LineItems: (invoice.LineItems || []).map(item => ({
      Description: item.Description,
      Quantity: item.Quantity,
      UnitAmount: item.UnitAmount,
      AccountCode: getAccountCode(item.Description, item.UnitAmount),
      TaxType: 'OUTPUT',
    })),
    Reference: invoice.InvoiceNumber,
  };
}

module.exports = { isRichmondInvoice, getAccountCode, mapPaymentAccount, buildXeroBInvoice };
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
npm test tests/invoice-processor.test.js
```

Expected: `Tests: 16 passed`

- [ ] **Step 5: Commit**

```bash
git add src/invoice-processor.js tests/invoice-processor.test.js tests/fixtures/
git commit -m "feat: add invoice-processor pure logic with full test coverage"
```

---

## Task 4: xero-client.js (API Wrapper + Token Refresh)

**Files:**
- Create: `src/xero-client.js`
- Create: `tests/xero-client.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/xero-client.test.js`:

```javascript
const nock = require('nock');
const fs = require('fs');
const os = require('os');
const path = require('path');

const XERO_API = 'https://api.xero.com';
const XERO_ID = 'https://identity.xero.com';
const tmpTokenFile = path.join(os.tmpdir(), `taega-test-tokens-${Date.now()}.json`);

function writeValidTokens() {
  fs.writeFileSync(tmpTokenFile, JSON.stringify({
    A: { accessToken: 'valid-token-a', expiresAt: Date.now() + 3600000 },
    B: { accessToken: 'valid-token-b', expiresAt: Date.now() + 3600000 },
  }));
}

function writeExpiredTokens() {
  fs.writeFileSync(tmpTokenFile, JSON.stringify({
    A: { accessToken: 'expired-token-a', expiresAt: 0 },
    B: { accessToken: 'expired-token-b', expiresAt: 0 },
  }));
}

beforeAll(() => {
  process.env.XERO_A_CLIENT_ID = 'test-client-id-a';
  process.env.XERO_A_CLIENT_SECRET = 'test-secret-a';
  process.env.XERO_A_REFRESH_TOKEN = 'test-refresh-a';
  process.env.XERO_A_TENANT_ID = 'tenant-a-uuid';
  process.env.XERO_B_CLIENT_ID = 'test-client-id-b';
  process.env.XERO_B_CLIENT_SECRET = 'test-secret-b';
  process.env.XERO_B_REFRESH_TOKEN = 'test-refresh-b';
  process.env.XERO_B_TENANT_ID = 'tenant-b-uuid';
  process.env.TOKEN_FILE = tmpTokenFile;
  process.env.RATE_LIMIT_WAIT_MS = '10';
});

beforeEach(() => {
  writeValidTokens();
  nock.cleanAll();
  jest.resetModules();
});

afterAll(() => {
  if (fs.existsSync(tmpTokenFile)) fs.unlinkSync(tmpTokenFile);
  nock.restore();
});

function getClient() {
  return require('../src/xero-client');
}

describe('getInvoices', () => {
  test('fetches invoices from Xero A and returns array', async () => {
    const fixture = require('./fixtures/xero-invoices-list.json');
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(200, fixture);

    const client = getClient();
    const result = await client.getInvoices('A', new Date('2026-05-01'));
    expect(result).toHaveLength(2);
    expect(result[0].InvoiceNumber).toBe('INV-12649');
  });

  test('refreshes expired token before making request', async () => {
    writeExpiredTokens();
    const fixture = require('./fixtures/xero-invoices-list.json');

    nock(XERO_ID)
      .post('/connect/token')
      .reply(200, {
        access_token: 'new-access-token',
        expires_in: 1800,
        refresh_token: 'new-refresh-token',
      });

    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(200, fixture);

    const client = getClient();
    const result = await client.getInvoices('A', new Date('2026-05-01'));
    expect(result).toHaveLength(2);
  });

  test('retries once on 429 rate limit', async () => {
    const fixture = require('./fixtures/xero-invoices-list.json');
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(429)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(200, fixture);

    const client = getClient();
    const result = await client.getInvoices('A', new Date('2026-05-01'));
    expect(result).toHaveLength(2);
  });
});

describe('invoiceExistsInOrg', () => {
  test('returns true when invoice found', async () => {
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(200, { Invoices: [{ InvoiceID: 'some-id', InvoiceNumber: 'INV-12649' }] });

    const client = getClient();
    expect(await client.invoiceExistsInOrg('B', 'INV-12649')).toBe(true);
  });

  test('returns false when invoice not found', async () => {
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Invoices/)
      .reply(200, { Invoices: [] });

    const client = getClient();
    expect(await client.invoiceExistsInOrg('B', 'INV-99999')).toBe(false);
  });
});

describe('createInvoice', () => {
  test('sends PUT and returns created invoice', async () => {
    const payload = { InvoiceNumber: 'INV-12649', Type: 'ACCREC' };
    const created = { InvoiceID: 'new-b-id', InvoiceNumber: 'INV-12649' };

    nock(XERO_API)
      .put('/api.xro/2.0/Invoices')
      .reply(200, { Invoices: [created] });

    const client = getClient();
    const result = await client.createInvoice('B', payload);
    expect(result.InvoiceID).toBe('new-b-id');
  });
});

describe('updateInvoice', () => {
  test('sends POST to void an invoice', async () => {
    nock(XERO_API)
      .post('/api.xro/2.0/Invoices/inv-a-001')
      .reply(200, { Invoices: [{ InvoiceID: 'inv-a-001', Status: 'VOIDED' }] });

    const client = getClient();
    const result = await client.updateInvoice('A', 'inv-a-001', { Status: 'VOIDED' });
    expect(result.Status).toBe('VOIDED');
  });
});

describe('findContactByEmail', () => {
  test('returns contact when found by email', async () => {
    const fixture = require('./fixtures/xero-contacts-found.json');
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Contacts/)
      .reply(200, fixture);

    const client = getClient();
    const result = await client.findContactByEmail('B', 'rachel.su@example.com');
    expect(result.ContactID).toBe('contact-b-existing-001');
  });

  test('returns null when not found', async () => {
    nock(XERO_API)
      .get(/\/api\.xro\/2\.0\/Contacts/)
      .reply(200, { Contacts: [] });

    const client = getClient();
    const result = await client.findContactByEmail('B', 'nobody@example.com');
    expect(result).toBeNull();
  });

  test('returns null without making API call when email is empty', async () => {
    const client = getClient();
    const result = await client.findContactByEmail('B', '');
    expect(result).toBeNull();
    expect(nock.pendingMocks()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test tests/xero-client.test.js
```

Expected: `Cannot find module '../src/xero-client'`

- [ ] **Step 3: Implement xero-client.js**

Create `src/xero-client.js`:

```javascript
require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const TOKEN_FILE = process.env.TOKEN_FILE || path.join(__dirname, '../data/tokens.json');
const RATE_LIMIT_WAIT_MS = parseInt(process.env.RATE_LIMIT_WAIT_MS || '60000');

function loadTokens() {
  if (fs.existsSync(TOKEN_FILE)) {
    return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
  }
  return {};
}

function saveTokens(tokens) {
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
}

async function refreshToken(org) {
  const res = await axios.post(
    'https://identity.xero.com/connect/token',
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: process.env[`XERO_${org}_REFRESH_TOKEN`],
      client_id: process.env[`XERO_${org}_CLIENT_ID`],
      client_secret: process.env[`XERO_${org}_CLIENT_SECRET`],
    }),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );
  return {
    accessToken: res.data.access_token,
    expiresAt: Date.now() + (res.data.expires_in - 60) * 1000,
  };
}

async function getAccessToken(org) {
  const tokens = loadTokens();
  if (!tokens[org] || Date.now() >= tokens[org].expiresAt) {
    const fresh = await refreshToken(org);
    tokens[org] = fresh;
    saveTokens(tokens);
    return fresh.accessToken;
  }
  return tokens[org].accessToken;
}

async function xeroRequest(org, method, urlPath, body, attempt = 0) {
  try {
    const token = await getAccessToken(org);
    const res = await axios({
      method,
      url: `https://api.xero.com/api.xro/2.0${urlPath}`,
      headers: {
        Authorization: `Bearer ${token}`,
        'Xero-tenant-id': process.env[`XERO_${org}_TENANT_ID`],
        'Content-Type': 'application/json',
      },
      data: body,
    });
    return res.data;
  } catch (err) {
    const status = err.response?.status;
    if (status === 401 && attempt === 0) {
      const tokens = loadTokens();
      if (tokens[org]) { tokens[org].expiresAt = 0; saveTokens(tokens); }
      return xeroRequest(org, method, urlPath, body, 1);
    }
    if (status === 429 && attempt === 0) {
      await new Promise(r => setTimeout(r, RATE_LIMIT_WAIT_MS));
      return xeroRequest(org, method, urlPath, body, 1);
    }
    throw err;
  }
}

async function getInvoices(org, since) {
  const d = since.toISOString().split('T')[0].split('-');
  const where = encodeURIComponent(`Date>=DateTime(${d[0]},${d[1]},${d[2]})&&Status!="VOIDED"`);
  const data = await xeroRequest(org, 'GET', `/Invoices?page=1&where=${where}`);
  return data.Invoices || [];
}

async function invoiceExistsInOrg(org, invoiceNumber) {
  const where = encodeURIComponent(`InvoiceNumber="${invoiceNumber}"`);
  const data = await xeroRequest(org, 'GET', `/Invoices?where=${where}`);
  return (data.Invoices || []).length > 0;
}

async function createInvoice(org, payload) {
  const data = await xeroRequest(org, 'PUT', '/Invoices', { Invoices: [payload] });
  return data.Invoices[0];
}

async function createPayment(org, payment) {
  const data = await xeroRequest(org, 'PUT', '/Payments', { Payments: [payment] });
  return data.Payments[0];
}

async function updateInvoice(org, invoiceId, updates) {
  const data = await xeroRequest(org, 'POST', `/Invoices/${invoiceId}`, {
    Invoices: [{ InvoiceID: invoiceId, ...updates }],
  });
  return data.Invoices[0];
}

async function findContactByEmail(org, email) {
  if (!email) return null;
  const where = encodeURIComponent(`EmailAddress="${email}"`);
  const data = await xeroRequest(org, 'GET', `/Contacts?where=${where}`);
  return (data.Contacts || [])[0] || null;
}

async function findContactByName(org, name) {
  if (!name) return null;
  const where = encodeURIComponent(`Name="${name}"`);
  const data = await xeroRequest(org, 'GET', `/Contacts?where=${where}`);
  return (data.Contacts || [])[0] || null;
}

async function createContact(org, contact) {
  const data = await xeroRequest(org, 'PUT', '/Contacts', { Contacts: [contact] });
  return data.Contacts[0];
}

module.exports = {
  getInvoices,
  invoiceExistsInOrg,
  createInvoice,
  createPayment,
  updateInvoice,
  findContactByEmail,
  findContactByName,
  createContact,
};
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
npm test tests/xero-client.test.js
```

Expected: `Tests: 10 passed`

- [ ] **Step 5: Commit**

```bash
git add src/xero-client.js tests/xero-client.test.js
git commit -m "feat: add xero-client API wrapper with token refresh and retry logic"
```

---

## Task 5: contact-sync.js

**Files:**
- Create: `src/contact-sync.js`
- Create: `tests/contact-sync.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/contact-sync.test.js`:

```javascript
const nock = require('nock');
const fs = require('fs');
const os = require('os');
const path = require('path');

const XERO_API = 'https://api.xero.com';
const tmpTokenFile = path.join(os.tmpdir(), `taega-test-tokens-contact-${Date.now()}.json`);

beforeAll(() => {
  process.env.XERO_B_CLIENT_ID = 'test-client-id-b';
  process.env.XERO_B_CLIENT_SECRET = 'test-secret-b';
  process.env.XERO_B_REFRESH_TOKEN = 'test-refresh-b';
  process.env.XERO_B_TENANT_ID = 'tenant-b-uuid';
  process.env.TOKEN_FILE = tmpTokenFile;
  process.env.RATE_LIMIT_WAIT_MS = '10';
});

beforeEach(() => {
  fs.writeFileSync(tmpTokenFile, JSON.stringify({
    B: { accessToken: 'valid-token-b', expiresAt: Date.now() + 3600000 },
  }));
  nock.cleanAll();
  jest.resetModules();
});

afterAll(() => {
  if (fs.existsSync(tmpTokenFile)) fs.unlinkSync(tmpTokenFile);
});

const invoice = require('./fixtures/xero-invoices-list.json').Invoices[0];

describe('findOrCreateContact', () => {
  test('returns ContactID when contact found by email', async () => {
    const found = require('./fixtures/xero-contacts-found.json');
    nock(XERO_API).get(/\/Contacts/).reply(200, found);

    const { findOrCreateContact } = require('../src/contact-sync');
    const contactId = await findOrCreateContact(invoice);
    expect(contactId).toBe('contact-b-existing-001');
  });

  test('searches by name when email search returns empty, returns ContactID', async () => {
    const empty = require('./fixtures/xero-contacts-empty.json');
    const found = require('./fixtures/xero-contacts-found.json');

    nock(XERO_API)
      .get(/\/Contacts/).reply(200, empty)  // email search: no result
      .get(/\/Contacts/).reply(200, found); // name search: found

    const { findOrCreateContact } = require('../src/contact-sync');
    const contactId = await findOrCreateContact(invoice);
    expect(contactId).toBe('contact-b-existing-001');
  });

  test('creates contact when not found by email or name', async () => {
    const empty = require('./fixtures/xero-contacts-empty.json');
    const created = require('./fixtures/xero-contact-created.json');

    nock(XERO_API)
      .get(/\/Contacts/).reply(200, empty)   // email search: no result
      .get(/\/Contacts/).reply(200, empty)   // name search: no result
      .put('/api.xro/2.0/Contacts').reply(200, created); // create

    const { findOrCreateContact } = require('../src/contact-sync');
    const paidInvoice = require('./fixtures/xero-invoice-paid.json');
    const contactId = await findOrCreateContact(paidInvoice);
    expect(contactId).toBe('contact-b-new-001');
  });

  test('skips email search and goes to name search when invoice has no email', async () => {
    const invoiceNoEmail = { ...invoice, Contact: { ...invoice.Contact, EmailAddress: '' } };
    const found = require('./fixtures/xero-contacts-found.json');

    nock(XERO_API)
      .get(/\/Contacts/).reply(200, found); // name search only

    const { findOrCreateContact } = require('../src/contact-sync');
    const contactId = await findOrCreateContact(invoiceNoEmail);
    expect(contactId).toBe('contact-b-existing-001');
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test tests/contact-sync.test.js
```

Expected: `Cannot find module '../src/contact-sync'`

- [ ] **Step 3: Implement contact-sync.js**

Create `src/contact-sync.js`:

```javascript
const xeroClient = require('./xero-client');

async function findOrCreateContact(invoice) {
  const { Name, EmailAddress, FirstName, LastName, Phones } = invoice.Contact || {};

  let contact = await xeroClient.findContactByEmail('B', EmailAddress);
  if (!contact) contact = await xeroClient.findContactByName('B', Name);
  if (!contact) {
    contact = await xeroClient.createContact('B', { Name, EmailAddress, FirstName, LastName, Phones });
  }

  return contact.ContactID;
}

module.exports = { findOrCreateContact };
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
npm test tests/contact-sync.test.js
```

Expected: `Tests: 4 passed`

- [ ] **Step 5: Commit**

```bash
git add src/contact-sync.js tests/contact-sync.test.js
git commit -m "feat: add contact-sync with find-or-create logic"
```

---

## Task 6: payment-sync.js

**Files:**
- Create: `src/payment-sync.js`
- Create: `tests/payment-sync.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/payment-sync.test.js`:

```javascript
const nock = require('nock');
const fs = require('fs');
const os = require('os');
const path = require('path');

const XERO_API = 'https://api.xero.com';
const tmpTokenFile = path.join(os.tmpdir(), `taega-test-tokens-payment-${Date.now()}.json`);

beforeAll(() => {
  process.env.XERO_B_CLIENT_ID = 'test-client-id-b';
  process.env.XERO_B_CLIENT_SECRET = 'test-secret-b';
  process.env.XERO_B_REFRESH_TOKEN = 'test-refresh-b';
  process.env.XERO_B_TENANT_ID = 'tenant-b-uuid';
  process.env.TOKEN_FILE = tmpTokenFile;
  process.env.RATE_LIMIT_WAIT_MS = '10';
});

beforeEach(() => {
  fs.writeFileSync(tmpTokenFile, JSON.stringify({
    B: { accessToken: 'valid-token-b', expiresAt: Date.now() + 3600000 },
  }));
  nock.cleanAll();
  jest.resetModules();
});

afterAll(() => {
  if (fs.existsSync(tmpTokenFile)) fs.unlinkSync(tmpTokenFile);
});

describe('copyPayments', () => {
  test('copies a CommBank payment to Xero B', async () => {
    const paidInvoice = require('./fixtures/xero-invoice-paid.json');

    nock(XERO_API)
      .put('/api.xro/2.0/Payments')
      .reply(200, { Payments: [{ PaymentID: 'new-pay-001', Amount: 698.00 }] });

    const { copyPayments } = require('../src/payment-sync');
    const results = await copyPayments(paidInvoice, 'xero-b-invoice-id');
    expect(results).toHaveLength(1);
    expect(results[0].created.PaymentID).toBe('new-pay-001');
    expect(results[0].skipped).toBeUndefined();
  });

  test('skips TimelyPay payment and marks it as skipped', async () => {
    const timelyInvoice = require('./fixtures/xero-invoice-timely.json');

    const { copyPayments } = require('../src/payment-sync');
    const results = await copyPayments(timelyInvoice, 'xero-b-invoice-id');
    expect(results).toHaveLength(1);
    expect(results[0].skipped).toBe(true);
    expect(results[0].reason).toBe('TimelyPay');
    expect(nock.pendingMocks()).toHaveLength(0); // no API call made
  });

  test('returns empty array when invoice has no payments', async () => {
    const unpaidInvoice = require('./fixtures/xero-invoices-list.json').Invoices[0];

    const { copyPayments } = require('../src/payment-sync');
    const results = await copyPayments(unpaidInvoice, 'xero-b-invoice-id');
    expect(results).toHaveLength(0);
  });

  test('handles mix of valid and TimelyPay payments', async () => {
    const mixedInvoice = {
      Payments: [
        { PaymentID: 'p1', Amount: 300, DateString: '2026-05-01', Account: { Code: '100.4', Name: 'Cash Clearing' } },
        { PaymentID: 'p2', Amount: 100, DateString: '2026-05-01', Account: { Code: '100.2_timely', Name: 'Timely Clearing Account' } },
      ],
    };

    nock(XERO_API)
      .put('/api.xro/2.0/Payments')
      .reply(200, { Payments: [{ PaymentID: 'new-p1', Amount: 300 }] });

    const { copyPayments } = require('../src/payment-sync');
    const results = await copyPayments(mixedInvoice, 'xero-b-invoice-id');
    expect(results).toHaveLength(2);
    expect(results[0].created).toBeDefined();
    expect(results[1].skipped).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test tests/payment-sync.test.js
```

Expected: `Cannot find module '../src/payment-sync'`

- [ ] **Step 3: Implement payment-sync.js**

Create `src/payment-sync.js`:

```javascript
const xeroClient = require('./xero-client');
const { mapPaymentAccount } = require('./invoice-processor');

async function copyPayments(invoice, xeroBInvoiceId) {
  const payments = invoice.Payments || [];
  const results = [];

  for (const payment of payments) {
    const mappedCode = mapPaymentAccount(payment.Account?.Code, payment.Account?.Name);

    if (mappedCode === null) {
      results.push({ skipped: true, reason: 'TimelyPay', payment });
      continue;
    }

    const created = await xeroClient.createPayment('B', {
      Invoice: { InvoiceID: xeroBInvoiceId },
      Account: { Code: mappedCode },
      Date: payment.DateString,
      Amount: payment.Amount,
    });

    results.push({ created, payment });
  }

  return results;
}

module.exports = { copyPayments };
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
npm test tests/payment-sync.test.js
```

Expected: `Tests: 4 passed`

- [ ] **Step 5: Commit**

```bash
git add src/payment-sync.js tests/payment-sync.test.js
git commit -m "feat: add payment-sync with TimelyPay guard"
```

---

## Task 7: sheets-logger.js Stub

**Files:**
- Create: `src/sheets-logger.js`

No test needed — this is a pure console stub; real implementation comes in Phase 2.

- [ ] **Step 1: Create the stub**

Create `src/sheets-logger.js`:

```javascript
async function log(result) {
  console.log('[Sheets]', JSON.stringify(result));
}

module.exports = { log };
```

- [ ] **Step 2: Commit**

```bash
git add src/sheets-logger.js
git commit -m "feat: add sheets-logger stub (console only, Sheets API in Phase 2)"
```

---

## Task 8: sync.js Orchestrator (End-to-End)

**Files:**
- Create: `src/sync.js`
- Create: `tests/sync.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/sync.test.js`:

```javascript
const nock = require('nock');
const fs = require('fs');
const os = require('os');
const path = require('path');

const XERO_API = 'https://api.xero.com';
const tmpTokenFile = path.join(os.tmpdir(), `taega-test-tokens-sync-${Date.now()}.json`);
const tmpLastRunFile = path.join(os.tmpdir(), `taega-test-lastrun-${Date.now()}.json`);

beforeAll(() => {
  process.env.XERO_A_CLIENT_ID = 'test-client-id-a';
  process.env.XERO_A_CLIENT_SECRET = 'test-secret-a';
  process.env.XERO_A_REFRESH_TOKEN = 'test-refresh-a';
  process.env.XERO_A_TENANT_ID = 'tenant-a-uuid';
  process.env.XERO_B_CLIENT_ID = 'test-client-id-b';
  process.env.XERO_B_CLIENT_SECRET = 'test-secret-b';
  process.env.XERO_B_REFRESH_TOKEN = 'test-refresh-b';
  process.env.XERO_B_TENANT_ID = 'tenant-b-uuid';
  process.env.TOKEN_FILE = tmpTokenFile;
  process.env.LAST_RUN_FILE = tmpLastRunFile;
  process.env.RATE_LIMIT_WAIT_MS = '10';
  process.env.VOID_ORIGINAL = 'true';
});

beforeEach(() => {
  fs.writeFileSync(tmpTokenFile, JSON.stringify({
    A: { accessToken: 'valid-token-a', expiresAt: Date.now() + 3600000 },
    B: { accessToken: 'valid-token-b', expiresAt: Date.now() + 3600000 },
  }));
  if (fs.existsSync(tmpLastRunFile)) fs.unlinkSync(tmpLastRunFile);
  nock.cleanAll();
  jest.resetModules();
});

afterAll(() => {
  [tmpTokenFile, tmpLastRunFile].forEach(f => { if (fs.existsSync(f)) fs.unlinkSync(f); });
});

describe('run()', () => {
  test('processes one Richmond invoice and skips one CBD invoice', async () => {
    const invoicesList = require('./fixtures/xero-invoices-list.json');
    const contactFound = require('./fixtures/xero-contacts-found.json');

    // Fetch all invoices from A
    nock(XERO_API).get(/\/Invoices\?page=1/).reply(200, invoicesList);
    // Idempotency check for INV-12649 in B: not found
    nock(XERO_API).get(/\/Invoices\?where/).reply(200, { Invoices: [] });
    // Contact search by email: found
    nock(XERO_API).get(/\/Contacts/).reply(200, contactFound);
    // Create invoice in B
    nock(XERO_API).put('/api.xro/2.0/Invoices')
      .reply(200, { Invoices: [{ InvoiceID: 'new-b-id', InvoiceNumber: 'INV-12649' }] });
    // Add reference note to A
    nock(XERO_API).post(/\/Invoices\/inv-richmond-001/).reply(200, { Invoices: [{}] });
    // Void in A
    nock(XERO_API).post(/\/Invoices\/inv-richmond-001/).reply(200, { Invoices: [{ Status: 'VOIDED' }] });

    const { run } = require('../src/sync');
    const stats = await run();

    expect(stats.succeeded).toBe(1);
    expect(stats.duplicates).toBe(0);
    expect(stats.failed).toBe(0);
  });

  test('marks invoice as duplicate when it already exists in Xero B', async () => {
    const invoicesList = require('./fixtures/xero-invoices-list.json');

    nock(XERO_API).get(/\/Invoices\?page=1/).reply(200, invoicesList);
    // Idempotency check: already exists
    nock(XERO_API).get(/\/Invoices\?where/).reply(200, {
      Invoices: [{ InvoiceID: 'existing-b-id', InvoiceNumber: 'INV-12649' }],
    });

    const { run } = require('../src/sync');
    const stats = await run();

    expect(stats.duplicates).toBe(1);
    expect(stats.succeeded).toBe(0);
  });

  test('does not void original when invoice creation in B fails', async () => {
    const invoicesList = require('./fixtures/xero-invoices-list.json');
    const contactFound = require('./fixtures/xero-contacts-found.json');

    nock(XERO_API).get(/\/Invoices\?page=1/).reply(200, invoicesList);
    nock(XERO_API).get(/\/Invoices\?where/).reply(200, { Invoices: [] });
    nock(XERO_API).get(/\/Contacts/).reply(200, contactFound);
    // Invoice creation fails
    nock(XERO_API).put('/api.xro/2.0/Invoices').reply(500, { message: 'Internal error' });

    const { run } = require('../src/sync');
    const stats = await run();

    expect(stats.failed).toBe(1);
    // No POST to void — assert no unexpected nock calls were made
    expect(nock.pendingMocks()).toHaveLength(0);
  });

  test('saves last-run.json after successful run', async () => {
    const invoicesList = { Invoices: [] }; // no invoices — trivially successful

    nock(XERO_API).get(/\/Invoices\?page=1/).reply(200, invoicesList);

    const { run } = require('../src/sync');
    await run();

    expect(fs.existsSync(tmpLastRunFile)).toBe(true);
    const data = JSON.parse(fs.readFileSync(tmpLastRunFile, 'utf8'));
    expect(data.lastRun).toBeDefined();
  });

  test('uses 7-day lookback when no last-run.json exists', async () => {
    nock(XERO_API).get(/\/Invoices\?page=1/).reply(200, { Invoices: [] });

    const { run, getLastRun } = require('../src/sync');
    const since = getLastRun();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    expect(since.getTime()).toBeCloseTo(sevenDaysAgo.getTime(), -4);
    await run();
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test tests/sync.test.js
```

Expected: `Cannot find module '../src/sync'`

- [ ] **Step 3: Implement sync.js**

Create `src/sync.js`:

```javascript
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const xeroClient = require('./xero-client');
const { isRichmondInvoice, buildXeroBInvoice } = require('./invoice-processor');
const { findOrCreateContact } = require('./contact-sync');
const { copyPayments } = require('./payment-sync');
const logger = require('./sheets-logger');

const LAST_RUN_FILE = process.env.LAST_RUN_FILE || path.join(__dirname, '../data/last-run.json');

function getLastRun() {
  if (fs.existsSync(LAST_RUN_FILE)) {
    return new Date(JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8')).lastRun);
  }
  const since = new Date();
  since.setDate(since.getDate() - 7);
  return since;
}

function saveLastRun(stats) {
  fs.mkdirSync(path.dirname(LAST_RUN_FILE), { recursive: true });
  fs.writeFileSync(LAST_RUN_FILE, JSON.stringify({ lastRun: new Date().toISOString(), ...stats }, null, 2));
}

async function processInvoice(invoice) {
  const alreadyExists = await xeroClient.invoiceExistsInOrg('B', invoice.InvoiceNumber);
  if (alreadyExists) {
    console.log(`  → DUPLICATE: ${invoice.InvoiceNumber}`);
    await logger.log({ status: 'duplicate', xeroA_InvoiceNumber: invoice.InvoiceNumber });
    return { status: 'duplicate' };
  }

  const contactId = await findOrCreateContact(invoice);
  const payload = buildXeroBInvoice(invoice, contactId);
  const created = await xeroClient.createInvoice('B', payload);
  console.log(`  → Created in Xero B: ${created.InvoiceID}`);

  if (invoice.AmountPaid > 0) {
    const paymentResults = await copyPayments(invoice, created.InvoiceID);
    const skipped = paymentResults.filter(r => r.skipped);
    if (skipped.length > 0) {
      console.log(`  → WARNING: ${skipped.length} TimelyPay payment(s) skipped — manual review needed`);
    }
  }

  const today = new Date().toISOString().split('T')[0];
  await xeroClient.updateInvoice('A', invoice.InvoiceID, {
    Reference: `Moved to Richmond Xero on ${today}`,
  });

  if (process.env.VOID_ORIGINAL !== 'false') {
    await xeroClient.updateInvoice('A', invoice.InvoiceID, { Status: 'VOIDED' });
    console.log(`  → Voided in Xero A`);
  }

  await logger.log({
    status: 'success',
    xeroA_InvoiceID: invoice.InvoiceID,
    xeroA_InvoiceNumber: invoice.InvoiceNumber,
    xeroB_InvoiceID: created.InvoiceID,
    customer: invoice.Contact?.Name,
    amount: invoice.Total,
  });

  return { status: 'success', xeroB_InvoiceID: created.InvoiceID };
}

async function run() {
  const since = getLastRun();
  console.log(`Fetching invoices since ${since.toISOString()}`);

  const invoices = await xeroClient.getInvoices('A', since);
  const richmond = invoices.filter(isRichmondInvoice);
  console.log(`Found ${invoices.length} total, ${richmond.length} Richmond`);

  const stats = { processed: 0, succeeded: 0, duplicates: 0, failed: 0 };

  for (const invoice of richmond) {
    console.log(`Processing ${invoice.InvoiceNumber} — ${invoice.Contact?.Name}`);
    try {
      stats.processed++;
      const result = await processInvoice(invoice);
      if (result.status === 'success') stats.succeeded++;
      else if (result.status === 'duplicate') stats.duplicates++;
    } catch (err) {
      stats.failed++;
      console.error(`  → ERROR on ${invoice.InvoiceNumber}: ${err.message}`);
      await logger.log({
        status: 'error',
        xeroA_InvoiceNumber: invoice.InvoiceNumber,
        errorMessage: err.message,
      });
    }
  }

  if (stats.failed === 0) saveLastRun(stats);

  console.log(`\nDone: ${stats.succeeded} succeeded, ${stats.duplicates} duplicates, ${stats.failed} failed`);
  return stats;
}

module.exports = { run, processInvoice, getLastRun };

if (require.main === module) {
  run().catch(err => { console.error('Fatal:', err); process.exit(1); });
}
```

- [ ] **Step 4: Run all tests**

```bash
npm test
```

Expected: All test suites pass. Example output:
```
PASS tests/invoice-processor.test.js
PASS tests/xero-client.test.js
PASS tests/contact-sync.test.js
PASS tests/payment-sync.test.js
PASS tests/sync.test.js

Test Suites: 5 passed, 5 total
Tests:       27 passed, 27 total
```

- [ ] **Step 5: Commit**

```bash
git add src/sync.js tests/sync.test.js
git commit -m "feat: add sync orchestrator with end-to-end test coverage"
```

---

## Done

At this point the full sync engine is built and tested:

- `src/invoice-processor.js` — pure logic, 16 unit tests
- `src/xero-client.js` — API wrapper with token refresh + retry, 10 tests
- `src/contact-sync.js` — find-or-create contact, 4 tests
- `src/payment-sync.js` — payment copy with TimelyPay guard, 4 tests
- `src/sync.js` — full orchestrator, 5 end-to-end tests

**Phase 2** (next plan): OAuth setup script, Google Sheets logging, web UI with SSE progress.
