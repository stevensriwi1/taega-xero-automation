'use strict';

jest.mock('./xero-client');

const { xeroRequest } = require('./xero-client');
const { deletePayments } = require('./payment-sync');

describe('deletePayments', () => {
  beforeEach(() => {
    xeroRequest.mockReset();
  });

  test('deletes each payment on the invoice', async () => {
    xeroRequest.mockResolvedValue({});

    const invoice = {
      InvoiceNumber: 'INV-1001',
      Payments: [
        { PaymentID: 'pay-1', Amount: 100 },
        { PaymentID: 'pay-2', Amount: 50 },
      ],
    };

    await deletePayments(invoice, { log: () => {} });

    expect(xeroRequest).toHaveBeenCalledTimes(2);
    expect(xeroRequest).toHaveBeenNthCalledWith(1, 'A', 'POST', 'Payments/pay-1', {
      Payments: [{ PaymentID: 'pay-1', Status: 'DELETED' }],
    });
    expect(xeroRequest).toHaveBeenNthCalledWith(2, 'A', 'POST', 'Payments/pay-2', {
      Payments: [{ PaymentID: 'pay-2', Status: 'DELETED' }],
    });
  });

  test('does nothing when invoice has no payments', async () => {
    const invoice = { InvoiceNumber: 'INV-1002', Payments: [] };

    await deletePayments(invoice, { log: () => {} });

    expect(xeroRequest).not.toHaveBeenCalled();
  });

  test('dry run logs without calling Xero', async () => {
    const invoice = {
      InvoiceNumber: 'INV-1001',
      Payments: [{ PaymentID: 'pay-1', Amount: 100 }],
    };
    const logs = [];

    await deletePayments(invoice, { dryRun: true, log: (msg) => logs.push(msg) });

    expect(xeroRequest).not.toHaveBeenCalled();
    expect(logs.some(l => l.includes('Would delete payment $100'))).toBe(true);
  });
});
