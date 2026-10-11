'use strict';

// Liability accounts use BAS Excluded tax, not GST on Income
const BASEXCLUDED_CODES = new Set(['910', '911', '912']);

function isRichmondInvoice(invoice) {
  return invoice.LineItems.some(line =>
    (line.Description || '').toLowerCase().includes('richmond')
  );
}

// Expense lines (e.g. TimelyPay merchant fees on 407) are GST on Expenses (INPUT) in Xero A;
// Xero rejects OUTPUT on expense accounts, so keep INPUT from the source line.
function taxTypeFor(accountCode, sourceTaxType) {
  if (BASEXCLUDED_CODES.has(accountCode)) return 'BASEXCLUDED';
  return sourceTaxType === 'INPUT' ? 'INPUT' : 'OUTPUT';
}

function mapLineItems(lineItems) {
  return lineItems.map(item => {
    const accountCode = item.AccountCode || '200';
    return {
      Description: item.Description,
      Quantity: item.Quantity,
      UnitAmount: item.UnitAmount,
      AccountCode: accountCode,
      TaxType: taxTypeFor(accountCode, item.TaxType),
    };
  });
}

module.exports = { isRichmondInvoice, mapLineItems };
