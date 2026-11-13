'use strict';

jest.mock('fs');
jest.mock('./xero-client');
jest.mock('./contact-sync');
jest.mock('./payment-sync');
jest.mock('./sync-logger');

const { xeroRequest } = require('./xero-client');
const { findOrCreateContact } = require('./contact-sync');
const { copyPayments, deletePayments } = require('./payment-sync');
const { logRow } = require('./sync-logger');
const { runSync } = require('./sync');

const paidInvoice = {
  InvoiceID: 'inv-paid-1',
  InvoiceNumber: 'INV-1001',
  Status: 'PAID',
  AmountPaid: 199,
  Total: 199,
  DateString: '2026-06-01T00:00:00',
  DueDateString: '2026-06-15T00:00:00',
  Contact: { Name: 'Jane Doe', EmailAddress: 'jane@example.com' },
  LineItems: [{
    Description: 'A/W: Jawline with Dr Jonathan Loo at TAEGA Richmond Clinic',
    Quantity: 1,
    UnitAmount: 199,
  }],
};

const fullPaidInvoiceWithPayments = {
  ...paidInvoice,
  Payments: [{ PaymentID: 'pay-1', Amount: 199, Date: '/Date(1780963200000+0000)/' }],
};

const authorisedInvoice = {
  InvoiceID: 'inv-auth-1',
  InvoiceNumber: 'INV-1002',
  Status: 'AUTHORISED',
  AmountPaid: 0,
  Total: 350,
  DateString: '2026-06-02T00:00:00',
  DueDateString: '2026-06-16T00:00:00',
  Contact: { Name: 'John Smith', EmailAddress: 'john@example.com' },
  LineItems: [{
    Description: 'Consult and Treatment at TAEGA Richmond Clinic',
    Quantity: 1,
    UnitAmount: 350,
  }],
};

function voidCalls(invoiceId) {
  return xeroRequest.mock.calls.filter(([acct, method, path, body]) =>
    acct === 'A' && method === 'POST' && path === `Invoices/${invoiceId}` &&
    body?.Invoices?.[0]?.Status === 'VOIDED'
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.VOID_ORIGINAL;
});

test('deletes Xero A payments and voids a PAID Richmond invoice', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-1', Name: 'Jane Doe' });
  copyPayments.mockResolvedValue();
  deletePayments.mockResolvedValue();

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [paidInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'B' && method === 'PUT' && path === 'Invoices') {
      return { Invoices: [{ InvoiceID: 'xero-b-1' }] };
    }
    if (account === 'A' && method === 'GET' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [fullPaidInvoiceWithPayments] };
    }
    if (account === 'A' && method === 'POST' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [{ InvoiceID: paidInvoice.InvoiceID }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const result = await runSync({ log: () => {} });

  expect(result).toEqual({ processed: 1, skipped: 0, errors: 0, cancelled: false });
  expect(copyPayments).toHaveBeenCalledWith(
    fullPaidInvoiceWithPayments, 'xero-b-1', expect.objectContaining({ dryRun: false })
  );
  expect(deletePayments).toHaveBeenCalledWith(
    fullPaidInvoiceWithPayments, expect.objectContaining({ dryRun: false })
  );
  expect(voidCalls(paidInvoice.InvoiceID)).toHaveLength(1);
  expect(logRow).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
  expect(logRow.mock.calls[0][0].voidedAt).not.toBe('');
});

test('voids an AUTHORISED Richmond invoice without attempting payment deletion', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-2', Name: 'John Smith' });

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [authorisedInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'B' && method === 'PUT' && path === 'Invoices') {
      return { Invoices: [{ InvoiceID: 'xero-b-2' }] };
    }
    if (account === 'A' && method === 'POST' && path === `Invoices/${authorisedInvoice.InvoiceID}`) {
      return { Invoices: [{ InvoiceID: authorisedInvoice.InvoiceID }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const result = await runSync({ log: () => {} });

  expect(result).toEqual({ processed: 1, skipped: 0, errors: 0, cancelled: false });
  expect(copyPayments).not.toHaveBeenCalled();
  expect(deletePayments).not.toHaveBeenCalled();
  expect(voidCalls(authorisedInvoice.InvoiceID)).toHaveLength(1);
});

test('dry run logs payment deletion and void for a PAID invoice without writing', async () => {
  findOrCreateContact.mockResolvedValue({ ContactID: 'contact-1', Name: 'Jane Doe' });
  copyPayments.mockResolvedValue();

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [paidInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [] };
    }
    if (account === 'A' && method === 'GET' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [fullPaidInvoiceWithPayments] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  const logs = [];
  const result = await runSync({ dryRun: true, log: (msg) => logs.push(msg) });

  expect(result.processed).toBe(1);
  expect(deletePayments).not.toHaveBeenCalled();
  expect(logs.some(l => l.includes('Would delete 1 payment(s) from Xero A invoice #INV-1001'))).toBe(true);
  expect(logs.some(l => l.includes('Would void invoice #INV-1001 in Xero A'))).toBe(true);

  const writeCalls = xeroRequest.mock.calls.filter(([, method]) => method !== 'GET');
  expect(writeCalls).toHaveLength(0);
});

test('voids the Xero A original when the invoice already exists in Xero B', async () => {
  // Reproduces the 504 case: a PUT Invoices timed out but Xero had in fact created
  // the invoice, so the next run finds it and must still void the Xero A original
  // rather than leaving it live in both orgs.
  deletePayments.mockResolvedValue();

  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [paidInvoice] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [{ InvoiceID: 'xero-b-already-there' }] };
    }
    if (account === 'A' && method === 'GET' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [fullPaidInvoiceWithPayments] };
    }
    if (account === 'A' && method === 'POST' && path === `Invoices/${paidInvoice.InvoiceID}`) {
      return { Invoices: [{ InvoiceID: paidInvoice.InvoiceID }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  await runSync({ log: () => {} });

  expect(deletePayments).toHaveBeenCalled();          // PAID: payments cleared first
  expect(voidCalls(paidInvoice.InvoiceID)).toHaveLength(1);
  expect(logRow).toHaveBeenCalledWith(expect.objectContaining({ status: 'duplicate' }));
  expect(logRow.mock.calls[0][0].voidedAt).not.toBe('');
  // and it must NOT create a second invoice in Xero B
  expect(xeroRequest.mock.calls.some(([a, m, p]) => a === 'B' && m === 'PUT' && p === 'Invoices')).toBe(false);
});

test('does not re-void an original that is already VOIDED in Xero A', async () => {
  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [{ ...authorisedInvoice, Status: 'VOIDED' }] };
    }
    if (account === 'B' && method === 'GET' && path.startsWith('Invoices?where=')) {
      return { Invoices: [{ InvoiceID: 'xero-b-already-there' }] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  await runSync({ log: () => {} });

  expect(voidCalls(authorisedInvoice.InvoiceID)).toHaveLength(0);
});

test('fetches only sales invoices (ACCREC) from Xero A, never bills', async () => {
  xeroRequest.mockImplementation(async (account, method, path) => {
    if (account === 'A' && method === 'GET' && path.startsWith('Invoices?')) {
      return { Invoices: [] };
    }
    throw new Error(`Unexpected xeroRequest call: ${account} ${method} ${path}`);
  });

  await runSync({ log: () => {} });

  const [, , fetchPath] = xeroRequest.mock.calls.find(([a, m]) => a === 'A' && m === 'GET');
  const where = decodeURIComponent(new URLSearchParams(fetchPath.split('?')[1]).get('where'));
  expect(where).toMatch(/^Type=="ACCREC" AND Date>=DateTime\(/);
});
