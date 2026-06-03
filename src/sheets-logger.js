'use strict';

const { google } = require('googleapis');
const fs = require('fs');

let sheetsClient = null;

async function getSheetsClient() {
  if (sheetsClient) return sheetsClient;

  const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
  if (!keyFile || !fs.existsSync(keyFile)) {
    throw new Error(`Google service account key not found at ${keyFile}. Set GOOGLE_SERVICE_ACCOUNT_KEY_FILE in .env`);
  }

  const auth = new google.auth.GoogleAuth({
    keyFile,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  sheetsClient = google.sheets({ version: 'v4', auth });
  return sheetsClient;
}

async function logRow({
  timestamp,
  xeroAInvoiceId,
  xeroAInvoiceNumber,
  xeroBInvoiceId = '',
  customer,
  amount,
  status,
  errorMessage = '',
  voidedAt = '',
}) {
  const sheetId = process.env.GOOGLE_SHEET_ID;
  if (!sheetId) {
    console.warn('GOOGLE_SHEET_ID not set — skipping Sheets log');
    return;
  }

  try {
    const sheets = await getSheetsClient();
    await sheets.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: 'Xero Sync Log!A:I',
      valueInputOption: 'USER_ENTERED',
      requestBody: {
        values: [[
          timestamp,
          xeroAInvoiceId,
          xeroAInvoiceNumber,
          xeroBInvoiceId,
          customer,
          amount,
          status,
          errorMessage,
          voidedAt,
        ]],
      },
    });
  } catch (err) {
    // Don't let Sheets failures abort the sync
    console.error('Sheets log failed:', err.message);
  }
}

module.exports = { logRow };
