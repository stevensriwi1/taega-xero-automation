'use strict';

// Liability accounts use BAS Excluded tax, not GST on Income
const BASEXCLUDED_CODES = new Set(['910', '911', '912']);

function isRichmondInvoice(invoice) {
  return invoice.LineItems.some(line =>
    (line.Description || '').toLowerCase().includes('richmond')
  );
}

function mapLineItems(lineItems) {
  return lineItems.map(item => {
    const accountCode = item.AccountCode || '200';
    return {
      Description: item.Description,
      Quantity: item.Quantity,
      UnitAmount: item.UnitAmount,
      AccountCode: accountCode,
      TaxType: BASEXCLUDED_CODES.has(accountCode) ? 'BASEXCLUDED' : 'OUTPUT',
    };
  });
}

module.exports = { isRichmondInvoice, mapLineItems };
