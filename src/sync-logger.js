'use strict';

const csvLogger = require('./csv-logger');
const sheetsLogger = require('./sheets-logger');

function sheetsConfigured() {
  return !!(
    process.env.GOOGLE_SHEETS_ID &&
    (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE)
  );
}

// Routes success/duplicate rows to data/sync-log.csv, errors to data/sync-error-log.csv,
// and manual-review rows to data/sync-review-log.csv. Also logs everything to Google Sheets
// once credentials are configured.
async function logRow(row) {
  if (row.status === 'error') {
    csvLogger.logErrorRow(row);
  } else if (row.status === 'manual_review') {
    csvLogger.logReviewRow(row);
  } else {
    csvLogger.logRow(row);
  }

  if (sheetsConfigured()) {
    await sheetsLogger.logRow(row);
  }
}

module.exports = { logRow };
