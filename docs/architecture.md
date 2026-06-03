# Architecture

## What It Does

Transfers invoices belonging to **TAEGA Richmond Clinic** from **Xero A (CBD)** → **Xero B (Richmond)** after Timely syncs each night at 9 PM.

## Why Node.js (Not Zapier)

Zapier was cost-prohibitive for the volume and complexity required (multi-step loops, custom JS, dynamic line items). A self-hosted Node.js app achieves the same result with no ongoing SaaS cost beyond an optional $5/month VPS, and gives full control over logic.

---

## System Flow

```
9:00 PM  — Timely syncs session data → Xero A (CBD)

10:00 PM — Bookkeeper opens browser → clicks "Run Sync"
               │
               ▼
         Node.js server (Express)
               │
         1. Fetch invoices from Xero A (since last run)
         2. Filter: any line item contains "Richmond"?
         3. For each Richmond invoice:
               a. Check idempotency (skip if already in Xero B)
               b. Find or create contact in Xero B
               c. Map line items (account code remapping)
               d. Create invoice in Xero B
               e. Copy payments (skip TimelyPay)
               f. Add reference note + void in Xero A
               g. Log result to Google Sheets
         4. Update last-run timestamp
               │
         Live progress streamed to browser via SSE
```

---

## Components

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Web server | Express (Node.js) | Serves UI, handles sync trigger |
| Sync engine | `sync.js` | Core transfer logic |
| Xero client | `xero-node` SDK (official) | API calls + auto token refresh |
| Sheets client | `googleapis` npm | Append rows to audit log |
| State store | `data/last-run.json` | Tracks last successful run timestamp |
| UI | Plain HTML/JS + SSE | Button + live progress log |
| Config | `.env` file | Credentials and settings |

---

## File Structure

```
taega-xero-automation/
├── server.js            # Express server + SSE /run-sync endpoint
├── sync.js              # Core sync logic (also runnable as: node sync.js)
├── xero-client.js       # Xero OAuth setup + token refresh (both orgs)
├── sheets-client.js     # Google Sheets read/write helpers
├── config.js            # Loads and validates .env
├── setup-oauth.js       # One-time OAuth flow helper (run once per Xero org)
├── data/
│   └── last-run.json    # Auto-updated after each successful run
├── public/
│   └── index.html       # Browser UI: button + live log
├── docs/                # This folder
├── .env                 # Developer fills in (git-ignored)
├── .env.example         # Template committed to repo
└── package.json
```

---

## Web UI

- Single HTML page, no framework
- "Run Sync Now" button → POST `/run-sync`
- Live scrolling log panel via Server-Sent Events (SSE)
- Shows: each invoice processed, skips, errors, final summary count
- "Last sync" timestamp shown at top of page
- "Dry Run" toggle (logs what would happen without writing anything)

---

## Running It

```bash
# Install dependencies
npm install

# One-time: OAuth setup for both Xero orgs
npm run setup

# Verify connections
npm run test-connection

# Start web server (bookkeeper opens browser)
node server.js
# → http://localhost:3000

# Or run headlessly from terminal (no browser needed)
node sync.js

# Optional: deploy to $5/month VPS so bookkeeper can access from any device
```

---

## Environment Config (`.env`)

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

# Google Sheets
GOOGLE_SHEET_ID=13QxUqS2LdWOcHwhCwrsS3WOXhv6onBNLvgsZytq5i7w
GOOGLE_SERVICE_ACCOUNT_KEY_FILE=./google-credentials.json

# Sync behaviour
DRY_RUN=false
VOID_ORIGINAL=true
PORT=4000
```

---

## Deduplication Strategy

- **Primary check:** Query Xero B for existing invoice with same `InvoiceNumber` before creating
- **Secondary check:** Google Sheets log — skip if a `Success` row exists for that invoice number
- Key used: **Invoice Number** (not Xero's internal Invoice ID — IDs differ between orgs)

---

## Google Account

All integrations use: **sriwis@indevo.com.au**

---

## Jira Tracking

- **Epic:** TAEGA-5 (indevo.atlassian.net)
- **Story:** TAEGA-6 — Build Node.js Transfer App
