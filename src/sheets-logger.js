'use strict';

const { google } = require('googleapis');
const fs = require('fs');

let sheetsClient = null;

async function getSheetsClient() {
  if (sheetsClient) return sheetsClient;

  // Support inline JSON string (GOOGLE_SERVICE_ACCOUNT_JSON) or a file path (GOOGLE_SERVICE_ACCOUNT_KEY_FILE)
  const inlineJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;

  let authConfig;
  if (inlineJson) {
    authConfig = { credentials: JSON.parse(inlineJson), scopes: ['https://www.googleapis.com/auth/spreadsheets'] };
  } else if (keyFile && fs.existsSync(keyFile)) {
    authConfig = { keyFile, scopes: ['https://www.googleapis.com/auth/spreadsheets'] };
  } else {
    throw new Error('Set GOOGLE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_KEY_FILE in .env');
  }

  const auth = new google.auth.GoogleAuth(authConfig);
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
  const sheetId = process.env.GOOGLE_SHEETS_ID || process.env.GOOGLE_SHEET_ID;
  if (!sheetId) {
    console.warn('GOOGLE_SHEETS_ID not set — skipping Sheets log');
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
