'use strict';

const { mapLineItems } = require('./invoice-processor');

test('keeps INPUT tax on expense lines such as TimelyPay merchant fees (407)', () => {
  const [income, fees] = mapLineItems([
    { Description: 'Richmond Invoices via TimelyPay', Quantity: 1, UnitAmount: 100, AccountCode: '200', TaxType: 'OUTPUT' },
    { Description: 'TimelyPay Merchant Fees', Quantity: 1, UnitAmount: -2, AccountCode: '407', TaxType: 'INPUT' },
  ]);
  expect(income.TaxType).toBe('OUTPUT');
  expect(fees.TaxType).toBe('INPUT');
});

test('liability accounts stay BASEXCLUDED and other lines default to OUTPUT', () => {
  const [liability, plain] = mapLineItems([
    { Description: 'Deposit', Quantity: 1, UnitAmount: 50, AccountCode: '912', TaxType: 'OUTPUT' },
    { Description: 'Treatment', Quantity: 1, UnitAmount: 50 },
  ]);
  expect(liability.TaxType).toBe('BASEXCLUDED');
  expect(plain.AccountCode).toBe('200');
  expect(plain.TaxType).toBe('OUTPUT');
});
