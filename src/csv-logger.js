'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CSV_PATH = path.join(DATA_DIR, 'sync-log.csv');
const ERROR_CSV_PATH = path.join(DATA_DIR, 'sync-error-log.csv');
const REVIEW_CSV_PATH = path.join(DATA_DIR, 'sync-review-log.csv');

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

function writeRow(csvPath, row) {
  const dir = path.dirname(csvPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const line = FIELDS.map(f => escapeCsv(row[f])).join(',') + '\n';

  if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, HEADERS.join(',') + '\n' + line);
  } else {
    fs.appendFileSync(csvPath, line);
  }
}

function logRow(row) {
  writeRow(CSV_PATH, row);
}

function logErrorRow(row) {
  writeRow(ERROR_CSV_PATH, row);
}

function logReviewRow(row) {
  writeRow(REVIEW_CSV_PATH, row);
}

module.exports = { logRow, logErrorRow, logReviewRow, CSV_PATH, ERROR_CSV_PATH, REVIEW_CSV_PATH };
