# Requirements

## Problem

TAEGA has two clinic locations:
- **CBD clinic** — connected to Timely (booking software) → invoices auto-sync to Xero A
- **Richmond clinic** — same Timely account, but separate legal entity → invoices MUST go to Xero B

Timely only connects to one Xero account, so all invoices land in Xero A first.
This app detects Richmond invoices and transfers them to Xero B.

---

## User Story

> As the TAEGA bookkeeper, I want to click one button to move all new Richmond invoices
> from Xero CBD to Xero Richmond, so I can reconcile both accounts accurately.

---

## Functional Requirements

### F1 — Invoice Detection
- Fetch all invoices from Xero A created since the last successful sync
- Identify Richmond invoices: any invoice where AT LEAST ONE line item description contains "Richmond" (case-insensitive)
- CBD invoices (no "Richmond" in any line item) are ignored

### F2 — Contact Sync
- For each Richmond invoice, check if the customer contact exists in Xero B
- Search by email address first, then by name
- If contact does not exist → create it in Xero B with all available details
- If contact exists → use existing contact (do not duplicate)

### F3 — Invoice Creation in Xero B
- Create invoice in Xero B with:
  - Same invoice number as Xero A (for cross-reference)
  - Same date and due date
  - ALL line items (with remapped account codes — see data-mapping.md)
  - Status: AUTHORISED
  - TAEGA Richmond branding theme
- If invoice number already exists in Xero B → skip and log warning (idempotency)

### F4 — Payment Copying
- If the original invoice in Xero A is PAID:
  - Copy all payment records to Xero B
  - Map payment accounts correctly (see data-mapping.md)
  - Copy TimelyPay payments to Xero B account 100.8 "TimelyPay Clearing Account
    (TAEGA Pty Ltd)" — an intercompany clearing account, since TimelyPay is not
    connected to Richmond and pays the CBD entity
  - Mark TimelyPay copies in the log so they are distinguishable from ordinary
    bank payments at reconciliation time (they are still deleted from Xero A per F5)

### F5 — Void Original in Xero A
- After successful creation in Xero B:
  - Add reference note to Xero A invoice: "Moved to Richmond Xero on [date]"
  - If the invoice is PAID, delete every payment on it in Xero A first
    (including TimelyPay payments) — Xero rejects voiding an invoice with
    payments allocated
  - Void the invoice in Xero A
  - Never DELETE the invoice itself — always VOID (preserves audit trail)

### F6 — Logging
- Log each synced invoice to Google Sheets with:
  - Timestamp (ISO, when the sync attempt ran)
  - XeroA_InvoiceID (Xero A internal ID)
  - XeroA_InvoiceNumber (human-readable, used as dedup key)
  - XeroB_InvoiceID (Xero B internal ID of created invoice)
  - Customer (contact name)
  - Amount (invoice total)
  - Status (`success` / `duplicate` / `error`)
  - ErrorMessage (detail if error; blank otherwise)
  - VoidedAt (timestamp if original voided in Xero A; blank otherwise)
- Sheet URL: https://docs.google.com/spreadsheets/d/13QxUqS2LdWOcHwhCwrsS3WOXhv6onBNLvgsZytq5i7w

### F7 — State Persistence
- Store timestamp of last successful sync in `data/last-run.json`
- On next run, only fetch invoices created after that timestamp
- First run (no timestamp) → fetch last 7 days

---

## Non-Functional Requirements

### NF1 — Manual Trigger
- Sync is triggered manually by the bookkeeper clicking a button
- No automatic scheduling required
- Should run in under 2 minutes for typical daily volume (5–20 Richmond invoices)

### NF2 — Safety
- Dry run mode: log what would happen without making any writes
- Confirmation step before voiding originals
- All errors logged clearly with invoice number and reason

### NF3 — Observability
- Live progress shown in UI during sync
- Success/failure count shown on completion
- Error details shown inline (not just "something went wrong")

### NF4 — Idempotency
- Safe to run multiple times — duplicate invoices must not be created
- Check by invoice number before creating in Xero B

### NF5 — Local Operation
- Runs on bookkeeper's laptop or a small server
- No cloud infrastructure required beyond optional hosting
- All credentials stored locally in `.env`

---

## Out of Scope

- Automatic scheduling (manual trigger only)
- Multi-user access
- Handling refunds/credit notes (not yet — future enhancement)
- Syncing historical invoices (only from last run onwards)
- Mobile UI
