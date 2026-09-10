# Data Mapping

## Account Codes

Account codes are passed through directly from each Xero A line item's `AccountCode` field.
Since all relevant accounts have matching codes in both Xero A and Xero B, no remapping is needed.

```javascript
const accountCode = item.AccountCode || '200';
```

Tax type is set based on the account code: liability accounts (910, 911, 912) use `BASEXCLUDED`;
all other accounts use `OUTPUT` (GST on Income).

### Account Codes (same in both Xero A and Xero B)

| Account Name | Code | Used For | Tax Type |
|---|---|---|---|
| Sales | 200 | Services, products, appointments | GST on Income |
| Discounts | 200.2 | Negative line items, "OFF" discounts | GST on Income |
| Refunds | 200.1 | Refund/credit note line items | GST on Income |
| Other Revenue | 260 | Terminal card processing fees, surcharges | GST on Income |
| Gift Cards | 910 | Gift voucher liability | BAS Excluded |
| Packages Purchase | 911 | Package liability | BAS Excluded |
| Client Credits | 912 | Deposit redemption, customer credits | BAS Excluded |

### Real Examples from TAEGA Invoices

| Description | Amount | → Code | Reason |
|---|---|---|---|
| "A/W: Jawline with Dr Jonathan Loo at TAEGA Richmond..." | 199 | **200** | Service |
| "VIP25" | -4.43 | **200.2** | Negative amount |
| "(Complimentary) HEALITE II with Dr Jonathan Loo..." | 0 | **200** | Service (zero amount) |
| "BASIC \|\| Masseter A/W + Jawline A/W..." | 698 | **200** | Service |
| "VIP25" | -15.53 | **200.2** | Negative amount |
| "Rejuran Healer + ASCE Biological Skinbooster..." | 1350 | **200** | Service |
| "VIP25" | -30.04 | **200.2** | Negative amount |
| "Restylane Defyne (1ml) (#TCDF-RES)" | 429 | **200** | Product |
| "The fee charged for processing the card payment(s)" | 2.76 | **260** | Processing fee |
| "Dr. Yasmin 20% OFF" | -97.80 | **200.2** | Discount |
| "Deposit redemption" | -100 | **912** | Client credit redemption (BAS Excluded) |

---

## Liability Accounts (same in both)

| Account Name | Code | Used For | Tax Type |
|---|---|---|---|
| Gift Cards | 910 | Gift voucher liability | BAS Excluded |
| Client Credits | 912 | Customer credit / deposit redemption | BAS Excluded |
| Packages Purchase | 911 | Package liability | BAS Excluded |

**Important:** Line items mapped to accounts 910, 911, or 912 use `TaxType: BASEXCLUDED` — not GST on Income.

---

## Bank Accounts — CBD Clinic (Xero A)

| Payment Method (Timely) | Xero Account Code | Account Name |
|---|---|---|
| TimelyPay | 100.2 | Timely Clearing Account |
| TimelyPay - Terminal | 100.2 | Timely Clearing Account |
| TimelyPay - Tap to Pay | 100.2 | Timely Clearing Account |
| CommBank Terminal | 100.8 | CommBank Terminal Clearing Account |
| Credit card | 100.1 | TAEGA Pty Ltd (main bank) |
| Cash | 100.4 | Cash Clearing |
| Bank Transfer | 100.3 | Bank Transfer Clearing |
| WeChat Pay | 100.6 | WeChat Pay Clearing Account |
| Credit Giveaway | 100.5 | Credit Giveaway Clearing |
| VIP Day vouchers ($20/$50/$100) | 100.7 | VIP Day Voucher Clearing |
| On account | 610 | Accounts Receivable |

---

## Bank Accounts — Richmond Clinic (Xero B)

| Payment Method (Timely) | Xero Account Code | Account Name | Notes |
|---|---|---|---|
| **CommBank Terminal** | **100.2** | **CommBank Terminal Clearing** | Primary payment method |
| Credit card | 100.1 | TAEGA Richmond Pty Ltd | Main bank |
| Cash | 100.4 | Cash Clearing | |
| Bank Transfer | 100.3 | Bank Transfer Clearing | |
| WeChat Pay | 100.6 | WeChat Pay Clearing Account | |
| Credit Giveaway | 100.5 | Credit Giveaway Clearing | |
| VIP Day vouchers | 100.7 | VIP Day Voucher Clearing | |
| On account | 610 | Accounts Receivable | |
| **TimelyPay** (all variants) | **100.8** | **TimelyPay Clearing Account (TAEGA Pty Ltd)** | Intercompany clearing — TimelyPay is not connected to Richmond, so funds are received by the CBD entity |

---

## Payment Account Mapping (Xero A → Xero B)

When copying payments from Xero A to Xero B, use this mapping:

**Codes 100.2 and 100.8 are deliberately swapped between the two orgs.** This is
the single easiest thing to get wrong here:

| | Xero A (CBD) | Xero B (Richmond) |
|---|---|---|
| `100.2` | Timely Clearing Account | CommBank Terminal Clearing |
| `100.8` | CommBank Terminal Clearing | TimelyPay Clearing Account (TAEGA Pty Ltd) |

```javascript
const PAYMENT_ACCOUNT_MAP = {
  '100.1':  '100.1',   // main bank
  '100.2':  '100.8',   // Timely Clearing (Xero A) → TimelyPay Clearing, TAEGA Pty Ltd (Xero B)
  '100.3':  '100.3',   // bank transfer clearing
  '100.4':  '100.4',   // cash clearing
  '100.5':  '100.5',   // credit giveaway clearing
  '100.6':  '100.6',   // wechat clearing
  '100.7':  '100.7',   // vip voucher clearing
  '100.8':  '100.2',   // CommBank Terminal Clearing (Xero A) → CommBank Terminal Clearing (Xero B)
  '610':    '610',     // accounts receivable
};

function mapPaymentAccount(xeroACode) {
  return PAYMENT_ACCOUNT_MAP[xeroACode] || xeroACode;
}
```

Payments landing on Richmond's `100.8` are marked in the sync log as
`— TimelyPay, intercompany clearing` so they can be told apart from ordinary
bank payments during reconciliation.

---

## Accounts Receivable

| Account | Code | Notes |
|---|---|---|
| Accounts Receivable | 610 | On-account invoices (unpaid) |

On-account invoices sync to Xero B as `AUTHORISED` (not PAID).
No payment record is created — the invoice becomes an open receivable in Xero B.

---

## Tax

All line items use:
- **Tax Type**: `OUTPUT` (GST on Income)
- **Rate**: 10%
- **Line Amount Types**: `INCLUSIVE` (amounts are tax-inclusive)

Do NOT set tax amounts manually — Xero calculates automatically.

---

## Google Sheets Log Structure

**Sheet URL:** https://docs.google.com/spreadsheets/d/13QxUqS2LdWOcHwhCwrsS3WOXhv6onBNLvgsZytq5i7w
**Sheet name:** "Xero Sync Log"

| Column | Header | Value |
|---|---|---|
| A | Timestamp | ISO datetime of sync attempt |
| B | XeroA_InvoiceID | Xero A internal Invoice ID (source) |
| C | XeroA_InvoiceNumber | Human-readable invoice number — used as dedup key |
| D | XeroB_InvoiceID | Xero B internal Invoice ID (created in destination) |
| E | Customer | Contact/customer name |
| F | Amount | Invoice total |
| G | Status | `success` / `duplicate` / `error` |
| H | ErrorMessage | Error detail if Status = error; blank otherwise |
| I | VoidedAt | ISO datetime if original was voided in Xero A; blank otherwise |
