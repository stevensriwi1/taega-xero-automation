'use strict';

function isRichmondInvoice(invoice) {
  return invoice.LineItems.some(line =>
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

function mapLineItems(lineItems) {
  return lineItems.map(item => ({
    Description: item.Description,
    Quantity: item.Quantity,
    UnitAmount: item.UnitAmount,
    AccountCode: getAccountCode(item.Description, item.UnitAmount),
    TaxType: 'OUTPUT',
  }));
}

module.exports = { isRichmondInvoice, getAccountCode, mapLineItems };
