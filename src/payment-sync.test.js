'use strict';

jest.mock('./xero-client');

const { xeroRequest } = require('./xero-client');
const { copyPayments, deletePayments, mapPaymentAccount } = require('./payment-sync');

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

describe('mapPaymentAccount', () => {
  test('maps Xero A Timely Clearing (100.2) to Richmond TimelyPay Clearing (100.8)', () => {
    expect(mapPaymentAccount('100.2', 'Timely Clearing Account')).toBe('100.8');
  });

  test('maps Xero A CommBank Terminal (100.8) to Richmond CommBank Terminal (100.2)', () => {
    expect(mapPaymentAccount('100.8', 'CommBank Terminal Clearing Account')).toBe('100.2');
  });

  test('passes through codes that are identical in both orgs', () => {
    expect(mapPaymentAccount('100.1', 'TAEGA Pty Ltd')).toBe('100.1');
    expect(mapPaymentAccount('610', 'Accounts Receivable')).toBe('610');
  });
});

describe('copyPayments', () => {
  beforeEach(() => {
    xeroRequest.mockReset();
  });

  function mockPayment(code, name) {
    xeroRequest.mockImplementation((org, method) => {
      if (org === 'A' && method === 'GET') {
        return Promise.resolve({
          Payments: [{
            PaymentID: 'pay-1',
            Amount: 199,
            Date: '/Date(1780963200000+0000)/',
            Account: { Code: code, Name: name },
          }],
        });
      }
      return Promise.resolve({});
    });
  }

  const mockTimelyPayment = () => mockPayment('100.2', 'Timely Clearing Account');
  const mockCommBankPayment = () => mockPayment('100.8', 'CommBank Terminal Clearing Account');

  test('copies a TimelyPay payment to Richmond account 100.8', async () => {
    mockTimelyPayment();
    const invoice = { InvoiceNumber: 'INV-1001', Payments: [{ PaymentID: 'pay-1', Amount: 199 }] };

    await copyPayments(invoice, 'xero-b-inv-1', { log: () => {} });

    expect(xeroRequest).toHaveBeenCalledWith('B', 'PUT', 'Payments', {
      Payments: [{
        Invoice: { InvoiceID: 'xero-b-inv-1' },
        Account: { Code: '100.8' },
        Date: '2026-06-09',
        Amount: 199,
      }],
    });
  });

  test('dry run logs the TimelyPay destination without writing to Xero B', async () => {
    mockTimelyPayment();
    const invoice = { InvoiceNumber: 'INV-1001', Payments: [{ PaymentID: 'pay-1', Amount: 199 }] };
    const logs = [];

    await copyPayments(invoice, 'xero-b-inv-1', { dryRun: true, log: (msg) => logs.push(msg) });

    expect(xeroRequest).not.toHaveBeenCalledWith('B', 'PUT', 'Payments', expect.anything());
    expect(logs.some(l => l.includes('100.8'))).toBe(true);
  });

  test('marks the TimelyPay copy distinctly in the log', async () => {
    mockTimelyPayment();
    const invoice = { InvoiceNumber: 'INV-1001', Payments: [{ PaymentID: 'pay-1', Amount: 199 }] };
    const logs = [];

    await copyPayments(invoice, 'xero-b-inv-1', { log: (msg) => logs.push(msg) });

    expect(logs.some(l => l.includes('TimelyPay') && l.includes('intercompany clearing'))).toBe(true);
  });

  test('logs an ordinary bank payment without the intercompany note', async () => {
    mockCommBankPayment();
    const invoice = { InvoiceNumber: 'INV-1002', Payments: [{ PaymentID: 'pay-1', Amount: 199 }] };
    const logs = [];

    await copyPayments(invoice, 'xero-b-inv-2', { log: (msg) => logs.push(msg) });

    expect(logs.some(l => l.includes('intercompany clearing'))).toBe(false);
    expect(logs.some(l => l.includes('100.2'))).toBe(true);
  });
});
