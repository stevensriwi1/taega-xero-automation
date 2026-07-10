'use strict';

function isRichmondInvoice(invoice) {
  return invoice.LineItems.some(line =>
    (line.Description || '').toLowerCase().includes('richmond')
  );
}

// Liability accounts use BAS Excluded tax, not GST on Income
const BASEXCLUDED_CODES = new Set(['910', '911', '912']);

function getAccountCode(description, unitAmount) {
  const desc = (description || '').toLowerCase();
  const amount = parseFloat(unitAmount) || 0;

  if (desc.includes('deposit redemption')) return '912';
  if (amount < 0 || desc.includes(' off')) return '200.2';
  if (desc.includes('fee charged for processing') || desc.includes('card payment')) return '260';
  if (desc.includes('refund')) return '200.1';
  return '200';
}

function mapLineItems(lineItems) {
  return lineItems.map(item => {
    const accountCode = getAccountCode(item.Description, item.UnitAmount);
    return {
      Description: item.Description,
      Quantity: item.Quantity,
      UnitAmount: item.UnitAmount,
      AccountCode: accountCode,
      TaxType: BASEXCLUDED_CODES.has(accountCode) ? 'BASEXCLUDED' : 'OUTPUT',
    };
  });
}

module.exports = { isRichmondInvoice, getAccountCode, mapLineItems };
