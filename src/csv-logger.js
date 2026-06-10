'use strict';

const fs = require('fs');
const path = require('path');

const CSV_PATH = path.join(__dirname, '..', 'data', 'sync-log.csv');

const HEADERS = [
  'Timestamp',
  'XeroA_InvoiceID',
  'XeroA_InvoiceNumber',
  'XeroB_InvoiceID',
  'Customer',
  'Amount',
  'Status',
  'ErrorMessage',
  'VoidedAt',
];

// Maps CSV column headers to the row object's field names
const FIELDS = [
  'timestamp',
  'xeroAInvoiceId',
  'xeroAInvoiceNumber',
  'xeroBInvoiceId',
  'customer',
  'amount',
  'status',
  'errorMessage',
  'voidedAt',
];

function escapeCsv(value) {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function logRow(row) {
  const dir = path.dirname(CSV_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const line = FIELDS.map(f => escapeCsv(row[f])).join(',') + '\n';

  if (!fs.existsSync(CSV_PATH)) {
    fs.writeFileSync(CSV_PATH, HEADERS.join(',') + '\n' + line);
  } else {
    fs.appendFileSync(CSV_PATH, line);
  }
}

module.exports = { logRow, CSV_PATH };
