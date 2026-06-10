'use strict';

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { runSync } = require('./src/sync');

const app = express();
const PORT = process.env.PORT || 4000;

let syncInProgress = false;
let cancelRequested = false;

app.use(express.static(path.join(__dirname, 'public')));

app.get('/last-run', (req, res) => {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'last-run.json'), 'utf8'));
    res.json(data);
  } catch {
    res.json(null);
  }
});

app.get('/run-sync', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (event, data) => {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
  };

  if (syncInProgress) {
    send('error', { message: 'Sync already in progress' });
    res.end();
    return;
  }

  syncInProgress = true;
  cancelRequested = false;
  const dryRun = req.query.dryRun === 'true';

  try {
    const result = await runSync({
      dryRun,
      log: msg => send('log', { message: msg }),
      shouldCancel: () => cancelRequested,
    });
    send('done', result);
  } catch (err) {
    send('error', { message: err.message });
  } finally {
    syncInProgress = false;
    cancelRequested = false;
    res.end();
  }
});

app.post('/cancel-sync', (req, res) => {
  if (!syncInProgress) {
    res.status(400).json({ message: 'No sync in progress' });
    return;
  }
  cancelRequested = true;
  res.json({ message: 'Cancellation requested' });
});

app.listen(PORT, () => {
  console.log(`TAEGA Xero Sync running at http://localhost:${PORT}`);
});
