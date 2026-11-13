# Xero Authentication

## Overview

Xero uses OAuth 2.0. This app needs tokens for **two separate Xero organisations**
(Xero A = CBD, Xero B = Richmond). Each needs its own Xero app registration.

---

## One-Time Setup Per Xero Account

### Step 1: Create a Xero App

1. Go to https://developer.xero.com/app/manage
2. Click "New app"
3. Fill in:
   - App name: "TAEGA Sync - CBD" (or "TAEGA Sync - Richmond")
   - Company URL: https://taega.com.au (or any valid URL)
   - OAuth 2.0 redirect URI: `http://localhost:4000/callback`
4. Save → note down `Client ID` and `Client Secret`
5. Repeat for the second Xero account

### Step 2: Initial OAuth Flow

Run the setup script which opens a browser for OAuth consent:

```bash
npm run setup
```

This will:
1. Open browser → Xero login
2. You log in with TAEGA CBD credentials → authorise
3. Callback captures the auth code
4. Script exchanges code for `access_token` + `refresh_token`
5. Saves `refresh_token` and `tenant_id` to `.env`
6. Repeat for Xero B (Richmond)

### Step 3: Verify

```bash
npm run test-connection
```

Should output:
```
✓ Xero A (CBD): Connected — TAEGA The Aesthetic Group Australia
✓ Xero B (Richmond): Connected — TAEGA Richmond Pty Ltd
```

---

## Token Lifecycle

| Token | Expires | Action |
|---|---|---|
| `access_token` | 30 minutes | Auto-refreshed by `xero-client.js` |
| `refresh_token` | 60 days | Requires re-running `npm run setup` |

The app automatically refreshes the access token before each API call.
Refresh tokens last 60 days — if the app hasn't run in 60 days, re-run setup.

---

## How `xero-client.js` Works

```javascript
// Pseudo-code of the token refresh pattern
async function getAccessToken(account) {
  if (tokenIsExpired(account)) {
    const newTokens = await refreshToken(account.refreshToken);
    saveTokens(account, newTokens);
  }
  return account.accessToken;
}

async function xeroRequest(account, method, path, body) {
  const token = await getAccessToken(account);
  const tenantId = process.env[`XERO_${account}_TENANT_ID`];
  
  return axios({
    method,
    url: `https://api.xero.com/api.xro/2.0/${path}`,
    headers: {
      Authorization: `Bearer ${token}`,
      'Xero-tenant-id': tenantId,
      'Content-Type': 'application/json'
    },
    data: body
  });
}
```

---

## Key API Endpoints Used

| Operation | Method | Endpoint |
|---|---|---|
| Get invoices (with line items) | GET | `/Invoices?page=1&where=...` |
| Get single invoice | GET | `/Invoices/{InvoiceID}` |
| Create invoice | PUT | `/Invoices` |
| Update invoice (void/note) | POST | `/Invoices/{InvoiceID}` |
| Find contact by email | GET | `/Contacts?where=EmailAddress="x"` |
| Create contact | PUT | `/Contacts` |
| Create payment | PUT | `/Payments` |
| Get accounts | GET | `/Accounts` |

---

## Rate Limits

**Both Xero apps are on the Starter tier: 1,000 API calls per day, per org.**
This is the binding constraint on this project and the single most important
operational fact in these docs. The 5,000/day figure previously recorded here was
wrong — that is the Core tier.

| Limit | Value | Notes |
|---|---|---|
| Per day, per org | **1,000** | Starter tier. Xero A and Xero B each get their own 1,000. |
| Per minute, per org | 60 | Clears by itself; the client waits and retries. |
| Concurrent requests | unverified | The previous "10" here was never confirmed. Don't rely on it. |

Daily counters reset at **midnight UTC** — 10:00 AM Melbourne during AEST
(UTC+10), 11:00 AM during AEDT. Not local midnight.

### Telling the two limits apart

Xero returns `X-Rate-Limit-Problem` on a 429, and this is the only reliable way
to know which limit you hit:

- `Minute` — transient. `xero-client.js` waits (honouring `Retry-After`) and
  continues. A run that pauses ~60s and resumes hit this.
- `Daily` — terminal for the day. No amount of retrying helps; the run must be
  abandoned until the UTC reset.

Every 429 is appended to `data/rate-limit.log` with the raw headers, so the limit
type is recoverable after the fact instead of having to be read off the browser
log as it happens.

### Call cost per Richmond invoice

Measured by counting the call sites in `sync.js`, `contact-sync.js` and
`payment-sync.js`:

| Xero B | Calls | When |
|---|---|---|
| `GET Invoices?where=InvoiceNumber` (idempotency) | 1 | always |
| `GET Contacts?where=EmailAddress` | 1 | if the contact has an email |
| `GET Contacts?where=Name` | 1 | only if the email lookup missed |
| `PUT Contacts` | 1 | only if both lookups missed |
| `PUT Invoices` | 1 | live runs only |
| `PUT Payments` | 1 per payment | live runs only, if PAID |

| Xero A | Calls | When |
|---|---|---|
| `GET Invoices?page=N` | 1 per 100 invoices | once per run (pagination) |
| `GET Invoices/{id}` | 1 | only if `AmountPaid > 0` |
| `GET Payments/{id}` | 1 per payment | only if PAID |
| `POST Invoices/{id}` (reference note) | 1 | live runs only |
| `POST Payments/{id}` (delete) | 1 per payment | live runs only, if PAID |
| `POST Invoices/{id}` (void) | 1 | live runs only |

**Roughly 4 Xero B calls per invoice.** So ~227 invoices ≈ 900 Xero B calls —
essentially the entire daily budget, with no headroom for retries.

### Budget before running

Always estimate before a large run: `invoices x 4` against Xero B's remaining
1,000. If the backlog exceeds ~200 invoices, either split it across days or
reduce the per-invoice cost. Do NOT assume a run "fits".

### Incident, 2026-09-09

Two dry runs (204 invoices each) followed by one live run exhausted Xero B's
daily 1,000 and stopped the live run after 22 invoices. Reconstructed from
`data/sync-log.csv`:

| | Invoices | Approx Xero B calls |
|---|---|---|
| Dry run 1 | 204 | 400–600 |
| Dry run 2 | 204 | 400–600 |
| Live run | 22 completed | ~103 |
| | | **~900–1,300 against a 1,000 cap** |

The lesson: **a dry run is not free.** Under Starter, two previews of a
200-invoice backlog cost the whole day's quota and left nothing for the real
sync. Budget previews as carefully as live runs — see the Dry Run Mode section
in `sync-logic.md`.

---

## Scopes Required

When setting up the Xero app, request these OAuth scopes:

```
openid profile email
accounting.invoices
accounting.payments
accounting.contacts
offline_access
```

`offline_access` is required for refresh tokens.

---

## Tenant ID

After OAuth, each Xero org has a `tenantId` (UUID). This must be included in every
API request as the `Xero-tenant-id` header. It is fetched after initial auth via:

```
GET https://api.xero.com/connections
```

Returns an array of every org the app can reach. **Both TAEGA apps are authorised
for both orgs**, so a wrong pick still "works" and nothing in Xero catches it.

The org is therefore chosen and checked by name, never by hand
([src/tenant-rules.js](../src/tenant-rules.js)):

- **Xero A** must be the org whose name does *not* contain "Richmond" (TAEGA Pty Ltd)
- **Xero B** must be the org whose name contains "Richmond" (TAEGA Richmond Pty Ltd)

`npm run setup` picks the org with this rule and aborts if it isn't clear-cut.
`npm run test-connection` and every sync check it again before doing anything.

### Incident, 2026-11-14

`XERO_A_TENANT_ID` and `XERO_B_TENANT_ID` had been swapped on one machine, most
likely by typing the wrong number at the old "Multiple organisations found" prompt
in setup. The sync then ran Richmond → CBD: it voided 40 Richmond sales invoices
(#16246–16388, already moved there correctly on 19 Oct) and 2 Richmond supplier
bills, and created a bogus sales invoice in CBD. The guard above was added afterwards.

Repaired the same day: the 40 sales invoices were re-created in Richmond as
`<number>-R` (Xero won't reuse a voided number), with their payments; the 2 bills
were re-created with their payments; the bogus CBD invoice was voided. All carry
the Reference "Restored 2026-11-14 (voided in error by swapped sync)".
