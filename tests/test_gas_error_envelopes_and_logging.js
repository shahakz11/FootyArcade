'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

function createMockSheet(initialRows = [], { throwOnGetRange = false } = {}) {
  const rows = initialRows.map((r) => [...r]);
  return {
    _rows: rows,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (startRow, startCol, numRows = 1, numCols = 1) => {
      if (throwOnGetRange) {
        throw new Error('Sheets write quota exceeded for token super-secret-admin-token');
      }
      return {
        getValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const row = rows[startRow - 1 + r] || [];
            const slice = [];
            for (let c = 0; c < numCols; c++) {
              slice.push(row[startCol - 1 + c] !== undefined ? row[startCol - 1 + c] : '');
            }
            out.push(slice);
          }
          return out;
        },
        setValue: () => ({}),
        setValues: function (values) {
          for (let r = 0; r < values.length; r++) {
            while (rows.length < startRow + r) rows.push([]);
            for (let c = 0; c < numCols; c++) {
              rows[startRow - 1 + r][startCol - 1 + c] = values[r][c];
            }
          }
          return this;
        },
        setFontWeight: function () {
          return this;
        },
        setBackground: function () {
          return this;
        },
        setFontColor: function () {
          return this;
        },
        setDataValidation: function () {
          return this;
        },
      };
    },
    setFrozenRows: () => {},
  };
}

function loadGasSandbox({
  sheets = {},
  scriptLockAcquired = true,
  documentLockAcquired = true,
  adminToken = 'super-secret-admin-token',
  outreachToken = 'super-secret-outreach-token',
  throwOnSpreadsheet = null,
} = {}) {
  const logs = { log: [], warn: [], error: [] };
  const cacheStore = new Map();
  const propStore = new Map([
    ['ADMIN_API_TOKEN', adminToken],
    ['OUTREACH_API_TOKEN', outreachToken],
  ]);

  const mockSpreadsheet = {
    getId: () => 'sheet-id-123',
    getSpreadsheetTimeZone: () => 'UTC',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: {
      log: (...args) => logs.log.push(args.map(String).join(' ')),
      warn: (...args) => logs.warn.push(args.map(String).join(' ')),
      error: (...args) => logs.error.push(args.map(String).join(' ')),
    },
    Logger: { log: () => {} },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        putAll: (obj) => Object.keys(obj).forEach((k) => cacheStore.set(k, String(obj[k]))),
        remove: (k) => cacheStore.delete(k),
        removeAll: (keys) => keys.forEach((k) => cacheStore.delete(k)),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propStore.has(k) ? propStore.get(k) : null),
        setProperty: (k, v) => propStore.set(k, String(v)),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => scriptLockAcquired,
        releaseLock: () => {},
      }),
      getDocumentLock: () => ({
        tryLock: () => documentLockAcquired,
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _txt: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._txt;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({
        getContent: () => html,
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        if (throwOnSpreadsheet) {
          throw throwOnSpreadsheet;
        }
        return mockSpreadsheet;
      },
      openById: () => {
        if (throwOnSpreadsheet) {
          throw throwOnSpreadsheet;
        }
        return mockSpreadsheet;
      },
      newDataValidation: () => ({
        requireValueInList() {
          return this;
        },
        setAllowInvalid() {
          return this;
        },
        build() {
          return { built: true };
        },
      }),
    },
    Utilities: {
      computeDigest: () => [],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return { sandbox, logs, sheets };
}

console.log('Running GAS error envelopes & Cloud Logging tests...');

// 1. prune_open_challenges returns structured lock_timeout error envelope on lock timeout
{
  const { sandbox, logs } = loadGasSandbox({
    scriptLockAcquired: false,
    documentLockAcquired: false,
  });
  const res = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'prune_open_challenges',
            adminToken: 'super-secret-admin-token',
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'lock_timeout');
  assert.strictEqual(res.retryable, true);
  assert.ok(typeof res.message === 'string' && res.message.length > 0);
  assert.strictEqual(res.prune.skipped, true);
  assert.strictEqual(res.prune.reason, 'lock_timeout');
  assert.ok(
    logs.warn.some((m) => m.includes('pruneExpiredOpenChallenges') && m.includes('lock_timeout')),
    'pruneExpiredOpenChallenges must emit console.warn on lock_timeout'
  );
  console.log(
    '  ✓ prune_open_challenges returns structured lock_timeout envelope and logs warning'
  );
}

// 2. prune_daily_leaderboard returns structured lock_timeout error envelope on lock timeout
{
  const { sandbox, logs } = loadGasSandbox({
    scriptLockAcquired: false,
    documentLockAcquired: false,
  });
  const res = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'prune_daily_leaderboard',
            adminToken: 'super-secret-admin-token',
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'lock_timeout');
  assert.strictEqual(res.retryable, true);
  assert.ok(typeof res.message === 'string' && res.message.length > 0);
  assert.strictEqual(res.prune.skipped, true);
  assert.strictEqual(res.prune.reason, 'lock_timeout');
  assert.ok(
    logs.warn.some(
      (m) => m.includes('pruneExpiredDailyLeaderboardEntries') && m.includes('lock_timeout')
    ),
    'pruneExpiredDailyLeaderboardEntries must emit console.warn on lock_timeout'
  );
  console.log(
    '  ✓ prune_daily_leaderboard returns structured lock_timeout envelope and logs warning'
  );
}

// 3. All 4 scheduled triggers emit console.warn on lock_timeout without leaking tokens
{
  const { sandbox, logs } = loadGasSandbox({
    scriptLockAcquired: false,
    documentLockAcquired: false,
  });

  const r1 = sandbox.runOutreachAttributionRollup();
  const r2 = sandbox.runDailyBenchmarkRollup();
  const r3 = sandbox.pruneExpiredOpenChallenges();
  const r4 = sandbox.pruneExpiredDailyLeaderboardEntries();

  assert.strictEqual(r1.skipped, true);
  assert.strictEqual(r1.reason, 'lock_timeout');
  assert.strictEqual(r2.skipped, true);
  assert.strictEqual(r2.reason, 'lock_timeout');
  assert.strictEqual(r3.skipped, true);
  assert.strictEqual(r3.reason, 'lock_timeout');
  assert.strictEqual(r4.skipped, true);
  assert.strictEqual(r4.reason, 'lock_timeout');

  for (const fnName of [
    'runOutreachAttributionRollup',
    'runDailyBenchmarkRollup',
    'pruneExpiredOpenChallenges',
    'pruneExpiredDailyLeaderboardEntries',
  ]) {
    assert.ok(
      logs.warn.some((m) => m.includes(fnName) && m.includes('lock_timeout')),
      `Expected console.warn for ${fnName} lock_timeout`
    );
  }
  const allWarnText = logs.warn.join('\n');
  assert.ok(!allWarnText.includes('super-secret-admin-token'));
  assert.ok(!allWarnText.includes('super-secret-outreach-token'));
  console.log('  ✓ All 4 scheduled triggers emit console.warn on lock_timeout');
}

// 4. handlePuzzleAudit returns structured error envelope when Puzzle Review write throws
{
  const auditSheet = createMockSheet([['Timestamp', 'Target Date']]);
  const brokenReviewSheet = createMockSheet(
    [
      [
        'Timestamp',
        'Target Date',
        'Game ID',
        'Puzzle #',
        'Field',
        'Current',
        'Correct',
        'Reason',
        'Status',
        'Applied',
      ],
    ],
    { throwOnGetRange: true }
  );
  const { sandbox, logs } = loadGasSandbox({
    sheets: {
      'Puzzle Audits': auditSheet,
      'Puzzle Review': brokenReviewSheet,
    },
  });

  const res = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'puzzle_audit',
            adminToken: 'super-secret-admin-token',
            targetDate: '2026-12-26',
            puzzleNum: 10,
            status: 'FAIL',
            gamesAudited: 'top_transfers',
            issuesCount: 1,
            fixesCount: 0,
            execTimeSec: 1.5,
            summary: '1 issue',
            flaggedReviews: [
              {
                game_id: 'top_transfers',
                puzzle_num: 10,
                field: 'fee',
                current: '10M',
                correct: '20M',
                reason: 'Updated fee',
              },
            ],
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'review_sheet_write_failed');
  assert.strictEqual(res.retryable, true);
  assert.ok(!res.message.includes('super-secret-admin-token'), 'Response must redact token');
  assert.ok(logs.error.length >= 1, 'handlePuzzleAudit must log console.error on write failure');
  assert.ok(
    !logs.error.join('\n').includes('super-secret-admin-token'),
    'console.error must redact admin token'
  );
  console.log(
    '  ✓ handlePuzzleAudit returns review_sheet_write_failed error envelope and redacts logs'
  );
}

// 5. doPost top-level catch emits console.error and redacts tokens
{
  const { sandbox, logs } = loadGasSandbox({
    throwOnSpreadsheet: new Error(
      'Spreadsheet unavailable for adminToken=super-secret-admin-token and token=req-secret-xyz'
    ),
  });
  const res = JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'get_approved_overrides',
            adminToken: 'super-secret-admin-token',
            token: 'req-secret-xyz',
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'internal_error');
  assert.strictEqual(res.retryable, false);
  assert.ok(!res.message.includes('super-secret-admin-token'));
  assert.ok(!res.message.includes('req-secret-xyz'));
  assert.ok(logs.error.some((m) => m.includes('[doPost] Uncaught error:')));
  const errorLogText = logs.error.join('\n');
  assert.ok(!errorLogText.includes('super-secret-admin-token'));
  assert.ok(!errorLogText.includes('req-secret-xyz'));
  console.log('  ✓ doPost top-level catch emits console.error with token redaction');
}

// 6. doGet top-level catch emits console.error and redacts tokens
{
  const { sandbox, logs } = loadGasSandbox({
    throwOnSpreadsheet: new Error(
      'Sheet read crashed with ?adminToken=super-secret-admin-token&token=get-secret-999'
    ),
  });
  const res = JSON.parse(
    sandbox
      .doGet({
        parameter: {
          action: 'get_overrides',
          gameId: 'top_transfers',
          puzzleId: '42',
          adminToken: 'super-secret-admin-token',
          token: 'get-secret-999',
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'internal_error');
  assert.strictEqual(res.retryable, false);
  assert.ok(!res.message.includes('super-secret-admin-token'));
  assert.ok(!res.message.includes('get-secret-999'));
  assert.ok(logs.error.some((m) => m.includes('[doGet] Uncaught error:')));
  const errorLogText = logs.error.join('\n');
  assert.ok(!errorLogText.includes('super-secret-admin-token'));
  assert.ok(!errorLogText.includes('get-secret-999'));
  console.log('  ✓ doGet top-level catch emits console.error with token redaction');
}

console.log('✅ All GAS error envelope & Cloud Logging tests passed!');
