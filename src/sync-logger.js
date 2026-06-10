'use strict';

const csvLogger = require('./csv-logger');
const sheetsLogger = require('./sheets-logger');

function sheetsConfigured() {
  return !!(
    process.env.GOOGLE_SHEETS_ID &&
    (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE)
  );
}

// Always logs to data/sync-log.csv. Also logs to Google Sheets once credentials are configured.
async function logRow(row) {
  csvLogger.logRow(row);
  if (sheetsConfigured()) {
    await sheetsLogger.logRow(row);
  }
}

module.exports = { logRow };
