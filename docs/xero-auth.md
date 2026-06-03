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

| Limit | Value |
|---|---|
| Per minute | 60 calls |
| Per day | 5,000 calls |
| Concurrent connections | 10 |

At 20 Richmond invoices/run, expected calls per sync: ~60–80 total. Well within limits.
Add 500ms delay between invoice creation calls to be safe.

---

## Scopes Required

When setting up the Xero app, request these OAuth scopes:

```
openid profile email
accounting.transactions
accounting.contacts
accounting.settings.read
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

Returns an array — pick the one matching the org name.
