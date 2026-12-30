'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createTrackedSheet(initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const stats = {
    getLastRowCalls: 0,
    setValuesCalls: 0,
    appendCalls: 0,
    setDataValidationCalls: 0,
  };

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValues() {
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
      setValue(val) {
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(values) {
        stats.setValuesCalls++;
        for (let r = 0; r < values.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          while (rows[startRow - 1 + r].length < startCol - 1 + numCols) {
            rows[startRow - 1 + r].push('');
          }
          for (let c = 0; c < numCols; c++) {
            rows[startRow - 1 + r][startCol - 1 + c] = values[r][c];
          }
        }
        return this;
      },
      setFontWeight() {
        return this;
      },
      setBackground() {
        return this;
      },
      setFontColor() {
        return this;
      },
      setDataValidation() {
        stats.setDataValidationCalls++;
        return this;
      },
    };
  }

  return {
    _rows: rows,
    stats,
    getLastRow: () => {
      stats.getLastRowCalls++;
      return rows.length;
    },
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      stats.appendCalls++;
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function loadGasSandbox({ sheets = {}, cacheStore = new Map() } = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createTrackedSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
        removeAll: (keys) => keys.forEach((k) => cacheStore.delete(k)),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k === 'ADMIN_API_TOKEN' ? 'test-admin-token' : null),
        setProperty: () => {},
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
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
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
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
  vm.runInContext(code, sandbox, { filename: 'google-apps-script.js' });
  return { sandbox, sheets, cacheStore };
}

function postPuzzleAudit(sandbox, flaggedReviews, overrides = {}) {
  return JSON.parse(
    sandbox
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'puzzle_audit',
            adminToken: 'test-admin-token',
            targetDate: '2026-12-25',
            puzzleNum: 42,
            status: 'ISSUES_FOUND',
            gamesAudited: 'top_transfers,top_scorers',
            issuesCount: flaggedReviews.length,
            fixesCount: 0,
            execTimeSec: 1.2,
            summary: 'Daily audit run',
            flaggedReviews,
            ...overrides,
          }),
        },
      })
      .getContent()
  );
}

console.log('Running GAS handlePuzzleAudit deduplication tests...');

// 1. Repeated calls with identical flaggedReviews insert each unique key once and skip cache invalidation on no-op rerun
{
  const auditSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ],
  ]);
  const reviewSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Game ID',
      'Puzzle #',
      'Field / Player',
      'Current Value',
      'Suggested / Correct',
      'Reason / Note',
      'Status (Action)',
      'Applied Date',
    ],
  ]);
  const cacheStore = new Map([['approved_reviews_v1', '[]']]);
  const { sandbox } = loadGasSandbox({
    sheets: {
      'Puzzle Audits': auditSheet,
      'Puzzle Review': reviewSheet,
    },
    cacheStore,
  });

  const payloadReviews = [
    {
      game_id: 'top_transfers',
      puzzle_num: 42,
      field: 'Neymar Fee',
      current: '€200M',
      correct: '€222M',
      reason: 'Official PSG fee',
    },
    // Duplicate within the same incoming payload (case + whitespace variation)
    {
      game_id: '  TOP_TRANSFERS ',
      puzzle_num: '42',
      field: 'neymar   fee',
      current: '€200M',
      correct: ' €222m ',
      reason: 'Duplicate in same batch',
    },
    {
      game_id: 'top_scorers',
      puzzle_num: 42,
      field: '=SUM(A1:A2)',
      current: '10',
      correct: '11',
      reason: 'Formula-prefixed field',
    },
  ];

  const firstRes = postPuzzleAudit(sandbox, payloadReviews);
  assert.strictEqual(firstRes.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    3,
    'First call must append only the 2 unique items (header + 2 rows)'
  );
  assert.strictEqual(reviewSheet.stats.setValuesCalls, 1);
  assert.strictEqual(
    cacheStore.has('approved_reviews_v1'),
    false,
    'Cache must be invalidated when new rows are appended'
  );

  // Re-warm cache and rerun with the exact same payload
  cacheStore.set('approved_reviews_v1', '[{"rowIndex":2}]');
  const secondRes = postPuzzleAudit(sandbox, payloadReviews);
  assert.strictEqual(secondRes.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    3,
    'Second call with identical payload must append 0 duplicate rows'
  );
  assert.strictEqual(
    reviewSheet.stats.setValuesCalls,
    1,
    'Second call must not call setValues when all items are duplicates'
  );
  assert.strictEqual(
    cacheStore.has('approved_reviews_v1'),
    true,
    'Cache must NOT be invalidated when 0 new rows are appended'
  );
  console.log('  ✓ Deduplicates within-payload repeats and across reruns without cache churn');
}

// 2. Skips duplicates matching existing Pending, Approved, and Rejected rows without overwriting reviewer decisions
{
  const auditSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ],
  ]);
  const reviewSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Game ID',
      'Puzzle #',
      'Field / Player',
      'Current Value',
      'Suggested / Correct',
      'Reason / Note',
      'Status (Action)',
      'Applied Date',
    ],
    [
      '2026-12-23T00:00:00Z',
      '2026-12-24',
      'top_transfers',
      10,
      'Pending Player',
      '€50M',
      '€55M',
      'Already pending',
      'Pending',
      '',
    ],
    [
      '2026-12-23T00:00:00Z',
      '2026-12-24',
      'top_scorers',
      11,
      'Approved Player',
      '20',
      '21',
      'Already approved',
      'Approved',
      '2026-12-23T12:00:00Z',
    ],
    [
      '2026-12-23T00:00:00Z',
      '2026-12-24',
      'club_connect',
      12,
      'Rejected Player',
      'Arsenal',
      'Chelsea',
      'Already rejected',
      'Rejected',
      '',
    ],
  ]);
  const cacheStore = new Map([['approved_reviews_v1', '[]']]);
  const { sandbox } = loadGasSandbox({
    sheets: {
      'Puzzle Audits': auditSheet,
      'Puzzle Review': reviewSheet,
    },
    cacheStore,
  });

  const res = postPuzzleAudit(sandbox, [
    {
      game_id: 'top_transfers',
      puzzle_num: 10,
      field: 'pending player',
      current: '€50M',
      correct: '€55m',
      reason: 'Overlap with pending',
    },
    {
      game_id: 'top_scorers',
      puzzle_num: 11,
      field: 'Approved  Player',
      current: '20',
      correct: '21',
      reason: 'Overlap with approved',
    },
    {
      game_id: 'club_connect',
      puzzle_num: 12,
      field: 'Rejected Player',
      current: 'Arsenal',
      correct: 'Chelsea',
      reason: 'Overlap with rejected',
    },
    {
      game_id: 'passport_fc',
      puzzle_num: 13,
      field: 'New Player',
      current: 'Missing',
      correct: 'Add to pool',
      reason: 'Brand new finding',
    },
  ]);

  assert.strictEqual(res.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    5,
    'Must append only the 1 genuinely new finding (header + 3 existing + 1 new)'
  );
  // Existing Approved & Rejected rows must remain untouched
  assert.strictEqual(reviewSheet._rows[2][8], 'Approved');
  assert.strictEqual(reviewSheet._rows[2][9], '2026-12-23T12:00:00Z');
  assert.strictEqual(reviewSheet._rows[3][8], 'Rejected');
  // New row appended as Pending
  assert.strictEqual(reviewSheet._rows[4][2], 'passport_fc');
  assert.strictEqual(reviewSheet._rows[4][3], 13);
  assert.strictEqual(reviewSheet._rows[4][4], 'New Player');
  assert.strictEqual(reviewSheet._rows[4][8], 'Pending');
  assert.strictEqual(
    cacheStore.has('approved_reviews_v1'),
    false,
    'Cache must be invalidated when 1 new row is appended'
  );
  console.log('  ✓ Skips existing Pending/Approved/Rejected rows without reopening decisions');
}

// 3. Target-key dedupe on (game_id, puzzle_num, field) ignores volatile correct wording
{
  const auditSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ],
  ]);
  const reviewSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Game ID',
      'Puzzle #',
      'Field / Player',
      'Current Value',
      'Suggested / Correct',
      'Reason / Note',
      'Status (Action)',
      'Applied Date',
    ],
    [
      '2026-12-23T00:00:00Z',
      '2026-12-24',
      'club_connect',
      55,
      'from_club_name (Player: Jude Bellingham)',
      'Birmingham',
      'Birmingham City',
      'Approved previously',
      'Approved',
      '2026-12-23T12:00:00Z',
    ],
    [
      '2026-12-23T00:00:00Z',
      '2026-12-24',
      'top_transfers',
      56,
      'transfer_fee (Player: Declan Rice)',
      '105000000',
      '116600000',
      'Rejected previously',
      'Rejected',
      '',
    ],
  ]);
  const cacheStore = new Map([['approved_reviews_v1', '[]']]);
  const { sandbox } = loadGasSandbox({
    sheets: {
      'Puzzle Audits': auditSheet,
      'Puzzle Review': reviewSheet,
    },
    cacheStore,
  });

  // First run queues a player-scoped Pending row
  const run1 = postPuzzleAudit(sandbox, [
    {
      game_id: 'top_scorers',
      puzzle_num: 144,
      field: 'goals (Player: Duván Zapata)',
      current: '60',
      correct: '82',
      reason: 'Run 1 wording',
    },
  ]);
  assert.strictEqual(run1.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    4,
    'Run 1 must append 1 new Pending row (header + 2 existing + 1 new)'
  );

  // Second run reports same (game_id, puzzle_num, field) with different correct wording for Pending, Approved, and Rejected rows,
  // plus a distinct player target on the same puzzle
  const run2 = postPuzzleAudit(sandbox, [
    {
      game_id: 'top_scorers',
      puzzle_num: 144,
      field: 'goals  (player: duván zapata)',
      current: '60',
      correct: '82 goals in Serie A and UCL',
      reason: 'Run 2 reworded suggestion for same Pending target',
    },
    {
      game_id: 'club_connect',
      puzzle_num: 55,
      field: 'from_club_name (Player: Jude Bellingham)',
      current: 'Birmingham',
      correct: 'Birmingham City FC',
      reason: 'Reworded suggestion for already-Approved target',
    },
    {
      game_id: 'top_transfers',
      puzzle_num: 56,
      field: 'transfer_fee (Player: Declan Rice)',
      current: '105000000',
      correct: '€116.6m',
      reason: 'Reworded suggestion for already-Rejected target',
    },
    {
      game_id: 'top_scorers',
      puzzle_num: 144,
      field: 'goals (Player: Josip Iličić)',
      current: '60',
      correct: '61',
      reason: 'Different player target on same puzzle must be appended',
    },
  ]);
  assert.strictEqual(run2.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    5,
    'Run 2 must skip reworded Pending/Approved/Rejected targets and append only the distinct player target'
  );
  assert.strictEqual(reviewSheet._rows[3][4], 'goals (Player: Duván Zapata)');
  assert.strictEqual(reviewSheet._rows[3][6], '82');
  assert.strictEqual(reviewSheet._rows[4][4], 'goals (Player: Josip Iličić)');
  assert.strictEqual(reviewSheet._rows[4][6], '61');
  console.log(
    '  ✓ Deduplicates by (game_id, puzzle_num, field) regardless of volatile correct text'
  );
}

// 4. Pool review fields include suggested/correct player in dedupe key so multiple missing players survive
{
  const auditSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ],
  ]);
  const reviewSheet = createTrackedSheet([
    [
      'Timestamp',
      'Target Date',
      'Game ID',
      'Puzzle #',
      'Field / Player',
      'Current Value',
      'Suggested / Correct',
      'Reason / Note',
      'Status (Action)',
      'Applied Date',
    ],
  ]);
  const cacheStore = new Map([['approved_reviews_v1', '[]']]);
  const { sandbox } = loadGasSandbox({
    sheets: {
      'Puzzle Audits': auditSheet,
      'Puzzle Review': reviewSheet,
    },
    cacheStore,
  });

  const poolRes = postPuzzleAudit(sandbox, [
    {
      game_id: 'anyone_but',
      puzzle_num: 12,
      field: 'answers (Table 1)',
      current: 'Missing from Table 1',
      correct: 'Joe Cole',
      reason: 'Candidate 1',
    },
    {
      game_id: 'anyone_but',
      puzzle_num: 12,
      field: 'answers (Table 1)',
      current: 'Missing from Table 1',
      correct: 'Michael Ballack',
      reason: 'Candidate 2',
    },
    {
      game_id: 'anyone_but',
      puzzle_num: 12,
      field: 'answers (Table 1)',
      current: 'Missing from Table 1',
      correct: '  joe  cole ',
      reason: 'Duplicate of Candidate 1',
    },
    {
      game_id: 'player_chain',
      puzzle_num: 20,
      field: 'valid_players (Step 2)',
      current: 'Missing from Step 2',
      correct: 'Player A',
      reason: 'Step 2 A',
    },
    {
      game_id: 'player_chain',
      puzzle_num: 20,
      field: 'valid_players (Step 2)',
      current: 'Missing from Step 2',
      correct: 'Player B',
      reason: 'Step 2 B',
    },
    {
      game_id: 'this_and_that',
      puzzle_num: 7,
      field: 'answer_names',
      current: 'Missing from This & That pool',
      correct: 'Ronaldinho',
      reason: 'Pool A',
    },
    {
      game_id: 'this_and_that',
      puzzle_num: 7,
      field: 'answer_names',
      current: 'Missing from This & That pool',
      correct: 'Deco',
      reason: 'Pool B',
    },
  ]);

  assert.strictEqual(poolRes.status, 'success');
  assert.strictEqual(
    reviewSheet._rows.length,
    7,
    'Expected header + 6 distinct pool player rows (no collision, duplicate Joe Cole dropped)'
  );
  console.log(
    '  ✓ Pool review fields (answers/valid_players/answer_names) deduplicate per suggested player'
  );
}

console.log('✅ All GAS handlePuzzleAudit deduplication tests passed!');
