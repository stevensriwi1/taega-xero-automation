# TAEGA Xero Sync — Claude Code Context

## What This Project Is

A Node.js web app that syncs invoices between two Xero accounts for TAEGA aesthetic clinics.
Replaces a $182 AUD/month Zapier workflow with a manually-triggered script.

A human clicks a button in a browser → the app runs the sync → shows live progress.

---

## Two Xero Accounts

| | Xero A (CBD) | Xero B (Richmond) |
|---|---|---|
| Entity | TAEGA - The Aesthetic Group Australia | TAEGA Richmond Pty Ltd |
| ABN | 90 665 690 219 | 95 695 733 147 |
| Role | Source (all invoices land here first) | Destination (Richmond invoices copied here) |
| Timely integration | ✅ Active | ❌ None |

All invoices from Timely (booking software) sync into Xero A first.
This app detects Richmond invoices and moves them to Xero B.

---

## Tech Stack

- **Runtime**: Node.js 20+
- **Server**: Express.js
- **Xero API**: Direct REST calls using `axios` + OAuth 2.0 tokens
- **Google Sheets**: `googleapis` npm package
- **Frontend**: Plain HTML/CSS/JS (no framework needed — single button UI)
- **Config**: `.env` file (never committed)
- **Storage**: `last-run.json` for timestamp persistence

---

## Project Structure

```
taega-xero-sync/
├── CLAUDE.md                    ← you are here
├── .env                         ← secrets (never commit)
├── .env.example                 ← template for setup
├── .gitignore
├── package.json
├── server.js                    ← Express server + UI
├── src/
│   ├── sync.js                  ← main orchestrator
│   ├── xero-client.js           ← Xero API wrapper (auth + calls)
│   ├── invoice-processor.js     ← Richmond filter + account code logic
│   ├── contact-sync.js          ← find or create contact in Xero B
│   ├── payment-sync.js          ← copy payments from Xero A to Xero B
│   └── sheets-logger.js         ← Google Sheets logging
├── data/
│   └── last-run.json            ← persists last successful sync timestamp
└── docs/
    ├── requirements.md
    ├── xero-auth.md
    ├── sync-logic.md
    └── data-mapping.md
```

---

## Key Commands

```bash
npm install          # install dependencies
npm run setup        # guided OAuth setup for both Xero accounts
npm start            # start the server → open localhost:3000
npm run sync         # run sync from CLI without server
npm run test-dry     # dry run — logs what would happen, no writes
```

---

## Environment Variables

See `.env.example` for full list. Key variables:

```
# Xero A (CBD)
XERO_A_CLIENT_ID=
XERO_A_CLIENT_SECRET=
XERO_A_REFRESH_TOKEN=
XERO_A_TENANT_ID=

# Xero B (Richmond)
XERO_B_CLIENT_ID=
XERO_B_CLIENT_SECRET=
XERO_B_REFRESH_TOKEN=
XERO_B_TENANT_ID=

# Google Sheets
GOOGLE_SHEETS_ID=
GOOGLE_SERVICE_ACCOUNT_JSON=

# App
PORT=4000
```

---

## Important Business Rules

Read `docs/sync-logic.md` and `docs/data-mapping.md` before touching sync logic.

Quick summary:
1. **Richmond detection**: any line item description containing "Richmond" (case-insensitive)
2. **Never delete** original invoices — VOID them with a note
3. **Account codes differ** from Xero A — see `docs/data-mapping.md`
4. **TimelyPay payments** copy to Xero B against account `100.8` "TimelyPay
   Clearing Account (TAEGA Pty Ltd)" — an intercompany clearing account, since
   TimelyPay pays the CBD entity. Note codes `100.2`/`100.8` are **swapped**
   between the orgs: A `100.2` (Timely) → B `100.8`, A `100.8` (CommBank) → B `100.2`
5. **Voiding PAID invoices**: before voiding a PAID invoice in Xero A, delete
   all of its payments in Xero A first (including TimelyPay payments) — Xero
   rejects voiding an invoice with payments allocated
6. **Idempotency**: check if invoice already exists in Xero B before creating
7. **API rate limits**: both Xero apps are on the **Starter tier — 1,000 calls
   per day, per org** (resets midnight UTC = 10am Melbourne AEST). At ~4 Xero B
   calls per invoice, a 227-invoice backlog is ~900 calls: the whole day's
   budget. Estimate `invoices x 4` before any large run — see
   `docs/xero-auth.md`. **A dry run is not free** (~2-3 calls/invoice) and
   currently creates real contacts in Xero B; don't preview a large backlog
   before a live run.

---

## Current Status

- [x] Project scaffolding
- [x] Xero OAuth setup (both accounts) — both apps connected and verified
- [x] Core sync logic — pagination, idempotency, contact sync, payment copy, void
- [x] Web UI — single-button, live SSE log, dry run toggle, last sync info bar
- [x] Error handling — per-invoice error isolation, rate limit retry, token refresh retry
- [x] Dry run mode
- [ ] Google Sheets logging — code done; needs GOOGLE_SERVICE_ACCOUNT_JSON in .env
- [ ] Live sync tested end-to-end against real Richmond invoices

## OAuth scopes in use

`openid profile email accounting.invoices accounting.payments accounting.contacts offline_access`

Xero A app: TAEGA Sync - CBD | Xero B app: TAEGA Sync - Richmond
