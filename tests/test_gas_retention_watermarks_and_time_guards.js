'use strict';

/**
 * Unit tests for Google Apps Script (google-apps-script.js):
 * 1. readProjectedEventsColumns_ incremental startRow (Sheets v4 batchGet & getRange fallback)
 * 2. Incremental watermark rollups (runDailyBenchmarkRollup & runOutreachAttributionRollup)
 * 3. Watermark-gated Events TTL compaction + atomic watermark shifting & historical preservation
 * 4. Per-tab rolling TTL compaction for all 6 unbounded tabs (status-aware for Overrides & Review)
 * 5. Configurable TTL overrides via Script Properties
 * 6. Workbook 14-tab cell-budget audit & 7,000,000-cell warning
 * 7. 270-second execution time-budget guard across all 5 scheduled triggers
 * 8. onOpen menu entries & idempotent installRetentionPruneTrigger
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const DAY_MS = 86400 * 1000;

function a1LettersToColIndex(letters) {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function createMockSheet(name, initialRows = [], opts = {}) {
  const rows = initialRows.map((r) => r.slice());
  let maxRowsOverride = opts.maxRows || null;
  let maxColsOverride = opts.maxColumns || null;
  const getRangeCalls = [];
  const setValuesCalls = [];
  const deleteRowsCalls = [];

  return {
    name,
    getName: () => name,
    getRows: () => rows.map((r) => r.slice()),
    appendRow(row) {
      rows.push(row.slice());
    },
    getLastRow: () => rows.length,
    getLastColumn() {
      let max = 0;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i] && rows[i].length > max) max = rows[i].length;
      }
      return max;
    },
    getMaxRows: () => (maxRowsOverride !== null ? maxRowsOverride : Math.max(rows.length, 1)),
    getMaxColumns: () =>
      maxColsOverride !== null
        ? maxColsOverride
        : Math.max(
            rows.reduce((m, r) => Math.max(m, r ? r.length : 0), 0),
            1
          ),
    setGridCapacity(maxRows, maxColumns) {
      maxRowsOverride = maxRows;
      maxColsOverride = maxColumns;
    },
    getRangeCalls: () => getRangeCalls.slice(),
    getSetValuesCalls: () => setValuesCalls.slice(),
    getDeleteRowsCalls: () => deleteRowsCalls.slice(),
    deleteRows(rowPosition, howMany) {
      deleteRowsCalls.push({ rowPosition, howMany });
      rows.splice(rowPosition - 1, howMany);
    },
    getDataRange() {
      return {
        getValues() {
          return rows.map((r) => r.slice());
        },
      };
    },
    getRange(startRow, startCol, numRows = 1, numCols = 1) {
      return {
        getValues() {
          getRangeCalls.push({ startRow, startCol, numRows, numCols });
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const src = rows[startRow - 1 + r] || [];
            const rowOut = [];
            for (let c = 0; c < numCols; c++) {
              const val = src[startCol - 1 + c];
              rowOut.push(val !== undefined ? val : '');
            }
            out.push(rowOut);
          }
          return out;
        },
        setValues(vals) {
          setValuesCalls.push({ startRow, startCol, numRows, numCols });
          for (let r = 0; r < numRows; r++) {
            const idx = startRow - 1 + r;
            if (!rows[idx]) rows[idx] = [];
            for (let c = 0; c < numCols; c++) {
              rows[idx][startCol - 1 + c] = vals[r][c];
            }
          }
        },
        clearContent() {},
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      };
    },
  };
}

function createGasHarness({
  initialSheets = {},
  initialProps = {},
  useSheetsV4 = true,
  clockFn = null,
} = {}) {
  const sheets = new Map();
  for (const [name, sheet] of Object.entries(initialSheets)) {
    sheets.set(name, sheet);
  }
  const scriptProps = Object.assign({ SHEET_SPREADSHEET_ID: 'sheet-test-123' }, initialProps);
  const cacheStore = new Map();
  const batchGetCalls = [];
  const createdTriggers = [];
  const menuItems = [];
  const warnLogs = [];
  const loggerLogs = [];
  let lockCount = 0;
  let releaseCount = 0;

  const doc = {
    getId: () => 'sheet-test-123',
    getSpreadsheetTimeZone: () => 'UTC',
    getSheetByName: (name) => sheets.get(name) || null,
    getSheets: () => Array.from(sheets.values()),
    insertSheet(name) {
      const s = createMockSheet(name, []);
      sheets.set(name, s);
      return s;
    },
  };

  const sheetsApi = useSheetsV4
    ? {
        Spreadsheets: {
          Values: {
            get(spreadsheetId, range) {
              const m = String(range).match(/^'([^']+)'!1:1$/);
              if (m) {
                const s = sheets.get(m[1]);
                const rows = s ? s.getRows() : [];
                return { range, values: rows[0] ? [rows[0].slice()] : [] };
              }
              return { range, values: [] };
            },
            batchGet(spreadsheetId, opts) {
              batchGetCalls.push({ spreadsheetId, ranges: (opts.ranges || []).slice() });
              const valueRanges = (opts.ranges || []).map((range) => {
                const m = String(range).match(/^'([^']+)'!([A-Z]+)(\d+):([A-Z]+)$/);
                assert.ok(m, `Unexpected batchGet A1 range: ${range}`);
                const sheetName = m[1];
                const colIdx = a1LettersToColIndex(m[2]);
                const startRow = parseInt(m[3], 10);
                const s = sheets.get(sheetName);
                const rows = s ? s.getRows() : [];
                const col = [];
                for (let r = startRow - 1; r < rows.length; r++) {
                  const v = rows[r] ? rows[r][colIdx] : '';
                  col.push(v !== undefined ? v : '');
                }
                return { range, majorDimension: 'COLUMNS', values: col.length ? [col] : [] };
              });
              return { spreadsheetId, valueRanges };
            },
          },
        },
      }
    : undefined;

  const RealDate = Date;
  function MockDate(...args) {
    if (!(this instanceof MockDate)) {
      return new RealDate(MockDate.now()).toString();
    }
    if (args.length === 0) {
      return new RealDate(MockDate.now());
    }
    return new RealDate(...args);
  }
  MockDate.prototype = RealDate.prototype;
  MockDate.UTC = RealDate.UTC;
  MockDate.parse = RealDate.parse;
  MockDate.now = () => (typeof clockFn === 'function' ? clockFn() : RealDate.now());

  const sandbox = {
    Date: MockDate,
    console: {
      log: () => {},
      warn: (...args) => warnLogs.push(args.join(' ')),
      error: (...args) => warnLogs.push(args.join(' ')),
    },
    Logger: {
      log: (msg) => loggerLogs.push(String(msg)),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
      openById: () => doc,
      getUi: () => ({
        createMenu(title) {
          const builder = {
            title,
            addItem(label, fnName) {
              menuItems.push({ title, label, fnName });
              return builder;
            },
            addToUi() {},
          };
          return builder;
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null,
        setProperty: (k, v) => {
          scriptProps[k] = String(v);
        },
        deleteProperty: (k) => {
          delete scriptProps[k];
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        putAll: (obj) => {
          for (const [k, v] of Object.entries(obj)) cacheStore.set(k, String(v));
        },
        remove: (k) => cacheStore.delete(k),
        removeAll: (keys) => {
          for (const k of keys) cacheStore.delete(k);
        },
      }),
    },
    LockService: {
      getDocumentLock: () => ({
        tryLock: () => {
          lockCount += 1;
          return true;
        },
        releaseLock: () => {
          releaseCount += 1;
        },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => createdTriggers.slice(),
      newTrigger(fnName) {
        const triggerObj = {
          getHandlerFunction: () => fnName,
          timeBased() {
            return {
              everyDays() {
                return {
                  atHour() {
                    return {
                      create() {
                        createdTriggers.push(triggerObj);
                        return triggerObj;
                      },
                    };
                  },
                };
              },
              everyMinutes() {
                return {
                  create() {
                    createdTriggers.push(triggerObj);
                    return triggerObj;
                  },
                };
              },
            };
          },
        };
        return triggerObj;
      },
    },
    Utilities: {
      sleep: () => {},
      formatDate: (d) => new RealDate(d).toISOString(),
    },
  };

  if (sheetsApi) {
    sandbox.Sheets = sheetsApi;
  }

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });

  return {
    sandbox,
    doc,
    sheets,
    scriptProps,
    cacheStore,
    batchGetCalls,
    createdTriggers,
    menuItems,
    warnLogs,
    loggerLogs,
    getLockCounts: () => ({ lockCount, releaseCount }),
  };
}

const EVENTS_HEADERS = [
  'Timestamp',
  'Event Name',
  'Game ID',
  'Puzzle Number',
  'Score',
  'Max Score',
  'Won',
  'Outcome',
  'Solve Time Sec',
  'Is Back In Time',
  'Is Replay',
  'League ID',
  'Slot Picks',
  'URL Source',
  'UTM Medium',
  'UTM Campaign',
  'UTM Content',
];

function makeEventRow({
  ts,
  eventName = 'game_end',
  gameId = 'passport_fc',
  puzzleNum = 50,
  score = 6,
  maxScore = 6,
  won = true,
  outcome = 'win',
  solveSec = 42,
  backInTime = false,
  isReplay = false,
  leagueId = '',
  slotPicks = '',
  urlSource = '',
  utmMedium = '',
  utmCampaign = '',
  utmContent = '',
}) {
  return [
    ts,
    eventName,
    gameId,
    puzzleNum,
    score,
    maxScore,
    won,
    outcome,
    solveSec,
    backInTime,
    isReplay,
    leagueId,
    slotPicks,
    urlSource,
    utmMedium,
    utmCampaign,
    utmContent,
  ];
}

console.log('▶ Running GAS Retention, Incremental Watermarks & Time-Guard Tests...');

// ── Test 1: readProjectedEventsColumns_ startRow (Sheets v4 & fallback) ─────
{
  const eventsSheet = createMockSheet('Events', [
    EVENTS_HEADERS,
    makeEventRow({ ts: '2026-01-01T00:00:00.000Z', puzzleNum: 1 }),
    makeEventRow({ ts: '2026-01-02T00:00:00.000Z', puzzleNum: 2 }),
    makeEventRow({ ts: '2026-01-03T00:00:00.000Z', puzzleNum: 3 }),
    makeEventRow({ ts: '2026-01-04T00:00:00.000Z', puzzleNum: 4 }),
  ]);

  // 1a. Sheets v4 batchGet with startRow = 4 reads only rows 4..5
  const hV4 = createGasHarness({ initialSheets: { Events: eventsSheet }, useSheetsV4: true });
  const resV4 = hV4.sandbox.readProjectedEventsColumns_(
    eventsSheet,
    'sheet-test-123',
    5,
    [0, 3],
    4
  );
  assert.strictEqual(resV4.startRow, 4);
  assert.strictEqual(resV4.rowCount, 2);
  assert.deepStrictEqual(resV4.columnsByIndex[3], [3, 4]);
  assert.deepStrictEqual(Array.from(hV4.batchGetCalls[0].ranges), [
    "'Events'!A4:A",
    "'Events'!D4:D",
  ]);

  // 1b. No-op when startRow > lastRow makes zero API calls
  const emptyRes = hV4.sandbox.readProjectedEventsColumns_(
    eventsSheet,
    'sheet-test-123',
    5,
    [0, 3],
    6
  );
  assert.strictEqual(emptyRes.rowCount, 0);
  assert.strictEqual(hV4.batchGetCalls.length, 1);

  // 1c. Fallback getRange when Sheets v4 is unavailable
  const hFb = createGasHarness({ initialSheets: { Events: eventsSheet }, useSheetsV4: false });
  const resFb = hFb.sandbox.readProjectedEventsColumns_(eventsSheet, '', 5, [0, 3], 4);
  assert.strictEqual(resFb.startRow, 4);
  assert.strictEqual(resFb.rowCount, 2);
  assert.deepStrictEqual(Array.from(resFb.columnsByIndex[3]), [3, 4]);
  assert.deepStrictEqual(eventsSheet.getRangeCalls().slice(-2), [
    { startRow: 4, startCol: 1, numRows: 2, numCols: 1 },
    { startRow: 4, startCol: 4, numRows: 2, numCols: 1 },
  ]);
  console.log(
    '  ✓ 1. readProjectedEventsColumns_ supports startRow in both v4 batchGet & getRange'
  );
}

// ── Test 2: Incremental runDailyBenchmarkRollup matches full scan exactly ───
{
  const initialRows = [
    EVENTS_HEADERS,
    makeEventRow({
      ts: '2026-01-01T10:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 10,
      score: 6,
      outcome: 'win',
      solveSec: 40,
      slotPicks: JSON.stringify({ s1: 'Messi' }),
    }),
    makeEventRow({
      ts: '2026-01-01T11:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 10,
      score: 4,
      won: false,
      outcome: 'partial',
      solveSec: 80,
      slotPicks: JSON.stringify({ s1: 'Ronaldo' }),
    }),
  ];
  const appendedRows = [
    makeEventRow({
      ts: '2026-01-02T10:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 10,
      score: 6,
      outcome: 'win',
      solveSec: 50,
      slotPicks: JSON.stringify({ s1: 'Messi' }),
    }),
    makeEventRow({
      ts: '2026-01-02T12:00:00.000Z',
      gameId: 'top_scorers',
      puzzleNum: 11,
      score: 8,
      maxScore: 10,
      outcome: 'partial',
      won: false,
      solveSec: 60,
    }),
  ];

  // Incremental harness: run 1 -> append -> run 2 -> no-op run 3
  const incSheet = createMockSheet('Events', initialRows);
  const hInc = createGasHarness({ initialSheets: { Events: incSheet } });
  const run1 = hInc.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(run1.watermarkRow, 3);
  assert.strictEqual(hInc.scriptProps.BENCHMARK_EVENTS_LAST_ROW, '3');
  assert.strictEqual(hInc.batchGetCalls.length, 1);
  assert.ok(hInc.batchGetCalls[0].ranges.every((r) => /2:[A-Z]+$/.test(r)));

  appendedRows.forEach((r) => incSheet.appendRow(r));
  const run2 = hInc.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(run2.watermarkRow, 5);
  assert.strictEqual(hInc.scriptProps.BENCHMARK_EVENTS_LAST_ROW, '5');
  assert.strictEqual(hInc.batchGetCalls.length, 2);
  assert.ok(
    hInc.batchGetCalls[1].ranges.every((r) => /4:[A-Z]+$/.test(r)),
    'Second benchmark run must read only delta rows starting at row 4'
  );

  // Run 3 with no appended rows must make zero Events batchGet calls
  const run3 = hInc.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(run3.watermarkRow, 5);
  assert.strictEqual(hInc.batchGetCalls.length, 2);

  // Full-scan reference harness on all 4 rows at once
  const fullSheet = createMockSheet('Events', initialRows.concat(appendedRows));
  const hFull = createGasHarness({ initialSheets: { Events: fullSheet } });
  hFull.sandbox.runDailyBenchmarkRollup();

  const incBench = hInc.sheets
    .get('Daily_Puzzle_Benchmarks')
    .getRows()
    .slice(1)
    .map((r) => r.slice(0, 12));
  const fullBench = hFull.sheets
    .get('Daily_Puzzle_Benchmarks')
    .getRows()
    .slice(1)
    .map((r) => r.slice(0, 12));
  assert.deepStrictEqual(
    incBench,
    fullBench,
    'Incremental benchmark totals, histograms, and slotPicks must match full scan exactly'
  );
  console.log('  ✓ 2. Incremental runDailyBenchmarkRollup reads only deltas and matches full scan');
}

// ── Test 3: Incremental runOutreachAttributionRollup matches full scan ──────
{
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const refRows = [
    refHeaders,
    [
      '2026-01-01',
      'panenka',
      'outreach_email',
      'launch_es',
      'cta_a',
      'es',
      '/es/',
      7,
      '2026-01-01T09:00:00.000Z',
    ],
  ];
  const initialEvents = [
    EVENTS_HEADERS,
    makeEventRow({
      ts: '2026-01-01T10:00:00.000Z',
      eventName: 'page_view',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'launch_es',
      utmContent: 'cta_a',
    }),
    makeEventRow({
      ts: '2026-01-01T10:05:00.000Z',
      eventName: 'game_start',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'launch_es',
      utmContent: 'cta_a',
    }),
  ];
  const appendedEvents = [
    makeEventRow({
      ts: '2026-01-02T11:00:00.000Z',
      eventName: 'press_kit_download',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'launch_es',
      utmContent: 'cta_a',
    }),
    makeEventRow({
      ts: '2026-01-02T12:00:00.000Z',
      eventName: 'page_view',
      urlSource: 'fourfourtwo',
      utmMedium: 'outreach_social_dm',
      utmCampaign: 'launch_en',
      utmContent: 'dm_1',
    }),
  ];

  const incEvents = createMockSheet('Events', initialEvents);
  const incRefs = createMockSheet('Outreach_Referrals', refRows);
  const hInc = createGasHarness({
    initialSheets: { Events: incEvents, Outreach_Referrals: incRefs },
  });
  const r1 = hInc.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(r1.watermarkRow, 3);
  assert.strictEqual(r1.totals.cookieless_landings, 7);
  assert.strictEqual(r1.totals.consented_visits, 1);
  assert.strictEqual(r1.totals.game_starts, 1);

  appendedEvents.forEach((r) => incEvents.appendRow(r));
  const r2 = hInc.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(r2.watermarkRow, 5);
  assert.ok(
    hInc.batchGetCalls[1].ranges.every((r) => /4:[A-Z]+$/.test(r)),
    'Second outreach rollup must read only delta Events rows starting at row 4'
  );

  // Full scan reference
  const fullEvents = createMockSheet('Events', initialEvents.concat(appendedEvents));
  const fullRefs = createMockSheet('Outreach_Referrals', refRows);
  const hFull = createGasHarness({
    initialSheets: { Events: fullEvents, Outreach_Referrals: fullRefs },
  });
  const rFull = hFull.sandbox.runOutreachAttributionRollup();

  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(r2.totals)),
    JSON.parse(JSON.stringify(rFull.totals)),
    'Incremental outreach totals must match full scan without double-counting cookieless_landings'
  );
  const incRollupRows = hInc.sheets
    .get('Outreach_Attribution_Rollup')
    .getRows()
    .slice(1)
    .map((r) => r.slice(0, 8));
  const fullRollupRows = hFull.sheets
    .get('Outreach_Attribution_Rollup')
    .getRows()
    .slice(1)
    .map((r) => r.slice(0, 8));
  assert.deepStrictEqual(
    incRollupRows,
    fullRollupRows,
    'Incremental Outreach_Attribution_Rollup rows must match full scan exactly'
  );
  console.log(
    '  ✓ 3. Incremental runOutreachAttributionRollup reads only deltas & matches full scan'
  );
}

// ── Test 4: Watermark-gated Events pruning, watermark shift & history preserved
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const oldTs1 = new Date(nowMs - 45 * DAY_MS).toISOString();
  const oldTs2 = new Date(nowMs - 35 * DAY_MS).toISOString();
  const recentTs = new Date(nowMs - 5 * DAY_MS).toISOString();

  const eventsSheet = createMockSheet('Events', [
    EVENTS_HEADERS,
    makeEventRow({
      ts: oldTs1,
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 100,
      score: 6,
      outcome: 'win',
    }),
    makeEventRow({
      ts: oldTs2,
      eventName: 'page_view',
      urlSource: 'kicker',
      utmMedium: 'outreach_email',
      utmCampaign: 'spring',
    }),
    makeEventRow({
      ts: oldTs2,
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 100,
      score: 5,
      outcome: 'partial',
      won: false,
    }),
    makeEventRow({
      ts: recentTs,
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 100,
      score: 6,
      outcome: 'win',
    }),
  ]);

  const h = createGasHarness({ initialSheets: { Events: eventsSheet } });

  // 4a. Uninitialized watermarks: Events MUST NOT be pruned
  const skipRes = h.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(skipRes.tabs.Events.pruned, 0);
  assert.strictEqual(skipRes.tabs.Events.skipped, true);
  assert.strictEqual(skipRes.tabs.Events.reason, 'watermark_not_initialized');
  assert.strictEqual(eventsSheet.getLastRow(), 5);

  // 4b. Only benchmark rollup ran (row 5), outreach at row 3 (only row 2 & 3 consumed)
  h.sandbox.runDailyBenchmarkRollup();
  h.scriptProps.OUTREACH_EVENTS_LAST_ROW = '3';
  const partialPrune = h.sandbox.pruneExpiredRetentionTabs(nowMs);
  // Rows 2 and 3 are <= min(5, 3) and older than 30 days -> 2 rows pruned; row 4 (old) is NOT pruned!
  assert.strictEqual(partialPrune.tabs.Events.pruned, 2);
  assert.strictEqual(partialPrune.tabs.Events.remaining, 2);
  assert.strictEqual(h.scriptProps.BENCHMARK_EVENTS_LAST_ROW, '3'); // 5 - 2
  assert.strictEqual(h.scriptProps.OUTREACH_EVENTS_LAST_ROW, '1'); // 3 - 2
  assert.strictEqual(eventsSheet.getLastRow(), 3);

  // 4c. Now run both rollups so both consume through row 3, then prune remaining expired row (now at row 2)
  h.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(h.scriptProps.OUTREACH_EVENTS_LAST_ROW, '3');
  const secondPrune = h.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(secondPrune.tabs.Events.pruned, 1);
  assert.strictEqual(secondPrune.tabs.Events.remaining, 1);
  assert.strictEqual(h.scriptProps.BENCHMARK_EVENTS_LAST_ROW, '2'); // 3 - 1
  assert.strictEqual(h.scriptProps.OUTREACH_EVENTS_LAST_ROW, '2'); // 3 - 1

  // 4d. Advance time +60d so even the last remaining Events row expires and ALL Events rows are pruned
  const futureMs = nowMs + 60 * DAY_MS;
  const fullPrune = h.sandbox.pruneExpiredRetentionTabs(futureMs);
  assert.strictEqual(fullPrune.tabs.Events.pruned, 1);
  assert.strictEqual(fullPrune.tabs.Events.remaining, 0);
  assert.strictEqual(eventsSheet.getLastRow(), 1, 'Header row must remain intact');
  assert.strictEqual(h.scriptProps.BENCHMARK_EVENTS_LAST_ROW, '1');
  assert.strictEqual(h.scriptProps.OUTREACH_EVENTS_LAST_ROW, '1');

  // 4e. Append 1 new Events row and re-run both rollups: historical totals MUST be preserved + merged
  eventsSheet.appendRow(
    makeEventRow({
      ts: new Date(futureMs).toISOString(),
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 100,
      score: 6,
      outcome: 'win',
    })
  );
  const postPruneBench = h.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(postPruneBench.watermarkRow, 2);
  const benchRows = h.sheets.get('Daily_Puzzle_Benchmarks').getRows();
  assert.strictEqual(benchRows.length, 2);
  // 3 historical game_end rows + 1 newly appended = 4 total samples, scoreSum = 6+5+6+6 = 23
  assert.strictEqual(benchRows[1][2], 4, 'Historical benchmark sampleCount must be preserved');
  assert.strictEqual(benchRows[1][6], 23, 'Historical benchmark scoreSum must be preserved');
  console.log(
    '  ✓ 4. Watermark-gated Events compaction shifts watermarks & preserves historical rollups'
  );
}

// ── Test 5: Status-aware compaction for all 6 tabs + Script Property TTLs ───
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const isoAgo = (days, extraHours = 0) =>
    new Date(nowMs - days * DAY_MS - extraHours * 3600 * 1000).toISOString();

  const varSheet = createMockSheet('VAR Reviews', [
    ['Timestamp', 'Visitor ID', 'Decision'],
    [isoAgo(95), 'v1', 'approved'],
    [isoAgo(80), 'v2', 'rejected'],
  ]);
  const feedbackSheet = createMockSheet('Feedback', [
    ['Timestamp', 'Category', 'Message'],
    [isoAgo(190), 'bug', 'old feedback'],
    [isoAgo(100), 'idea', 'recent feedback'],
  ]);
  const auditsSheet = createMockSheet('Puzzle Audits', [
    ['Timestamp', 'Target Date', 'Puzzle Number', 'Status'],
    [isoAgo(120), '2026-02-01', 10, 'OK'],
    [isoAgo(30), '2026-05-15', 40, 'OK'],
  ]);

  const overrideHeaders = [
    'Timestamp',
    'Game ID',
    'Puzzle Number',
    'Player Name',
    'Stat',
    'Fee Amount',
    'Year',
    'From Club',
    'To Club',
    'Goals',
    'Reason',
    'Status',
    'Puzzle ID',
    'Table Number',
    'Table Numbers',
    'Nationality',
    'Club',
    'Appearances',
    'Step Number',
    'Player ID',
    'Applied Date',
  ];
  const makeOverride = (ts, name, status, appliedDate = '') => {
    const r = new Array(21).fill('');
    r[0] = ts;
    r[1] = 'top_scorers';
    r[2] = 5;
    r[3] = name;
    r[11] = status;
    r[20] = appliedDate;
    return r;
  };
  const overridesSheet = createMockSheet('Puzzle Overrides', [
    overrideHeaders,
    makeOverride(isoAgo(400), 'Pending Old', 'Pending', ''), // KEEP (Pending)
    makeOverride(isoAgo(200), 'Approved Unapplied', 'Approved', ''), // KEEP (active unapplied)
    makeOverride(isoAgo(60), 'Approved Within Grace+30d', 'Approved', isoAgo(31)), // KEEP (31d < 30d+48h)
    makeOverride(isoAgo(60), 'Approved Past Grace+30d', 'Approved', isoAgo(33)), // PRUNE (33d > 30d+48h)
    makeOverride(isoAgo(100), 'Rejected Expired', 'Rejected', ''), // PRUNE (>90d)
    makeOverride(isoAgo(40), 'Rejected Fresh', 'Rejected', ''), // KEEP (<=90d)
  ]);

  const reviewHeaders = [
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
  ];
  const makeReview = (ts, field, status, appliedDate = '') => [
    ts,
    '2026-01-01',
    'top_transfers',
    12,
    field,
    'old',
    'new',
    'note',
    status,
    appliedDate,
  ];
  const reviewSheet = createMockSheet('Puzzle Review', [
    reviewHeaders,
    makeReview(isoAgo(365), 'Pending Old', 'Pending', ''), // KEEP
    makeReview(isoAgo(120), 'Approved Unapplied', 'Approved', ''), // KEEP
    makeReview(isoAgo(60), 'Approved Recent Applied', 'Approved', isoAgo(20)), // KEEP (<=30d)
    makeReview(isoAgo(60), 'Approved Old Applied', 'Approved', isoAgo(35)), // PRUNE (>30d)
    makeReview(isoAgo(95), 'Rejected Old', 'Rejected', ''), // PRUNE (>90d)
    makeReview(isoAgo(50), 'Rejected Fresh', 'Rejected', ''), // KEEP (<=90d)
  ]);

  const h = createGasHarness({
    initialSheets: {
      'VAR Reviews': varSheet,
      Feedback: feedbackSheet,
      'Puzzle Audits': auditsSheet,
      'Puzzle Overrides': overridesSheet,
      'Puzzle Review': reviewSheet,
    },
  });
  h.cacheStore.set('approved_overrides_v1', '[]');
  h.cacheStore.set('approved_reviews_v1', '[]');

  const res = h.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(res.tabs['VAR Reviews'].pruned, 1);
  assert.strictEqual(varSheet.getRows().length, 2);
  assert.strictEqual(res.tabs.Feedback.pruned, 1);
  assert.strictEqual(feedbackSheet.getRows().length, 2);
  assert.strictEqual(res.tabs['Puzzle Audits'].pruned, 1);
  assert.strictEqual(auditsSheet.getRows().length, 2);

  assert.strictEqual(res.tabs['Puzzle Overrides'].pruned, 2);
  const keptOverrideNames = overridesSheet
    .getRows()
    .slice(1)
    .map((r) => r[3]);
  assert.deepStrictEqual(keptOverrideNames, [
    'Pending Old',
    'Approved Unapplied',
    'Approved Within Grace+30d',
    'Rejected Fresh',
  ]);
  assert.strictEqual(h.cacheStore.has('approved_overrides_v1'), false);

  assert.strictEqual(res.tabs['Puzzle Review'].pruned, 2);
  const keptReviewFields = reviewSheet
    .getRows()
    .slice(1)
    .map((r) => r[4]);
  assert.deepStrictEqual(keptReviewFields, [
    'Pending Old',
    'Approved Unapplied',
    'Approved Recent Applied',
    'Rejected Fresh',
  ]);
  assert.strictEqual(h.cacheStore.has('approved_reviews_v1'), false);

  // 5b. Script Property TTL override tightens Feedback TTL from 180d -> 60d
  h.scriptProps.RETENTION_TTL_DAYS_FEEDBACK = '60';
  const resOverride = h.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(resOverride.tabs.Feedback.ttlDays, 60);
  assert.strictEqual(resOverride.tabs.Feedback.pruned, 1);
  assert.strictEqual(feedbackSheet.getRows().length, 1);
  console.log(
    '  ✓ 5. Per-tab TTL compaction preserves Pending/active Approved rows & honors Script Property overrides'
  );
}

// ── Test 6: Workbook 14-tab cell-budget audit & 7,000,000-cell warning ──────
{
  const initialSheets = {};
  for (let i = 1; i <= 14; i++) {
    const s = createMockSheet('Tab_' + i, [['Header']]);
    s.setGridCapacity(1000, 10); // 10,000 cells each -> 140,000 total
    initialSheets['Tab_' + i] = s;
  }
  const h = createGasHarness({ initialSheets });
  const okAudit = h.sandbox.auditWorkbookCellBudget_(h.doc);
  assert.strictEqual(okAudit.sheetCount, 14);
  assert.strictEqual(okAudit.totalCells, 140000);
  assert.strictEqual(okAudit.warning, false);
  assert.strictEqual(h.warnLogs.length, 0);

  // Push Tab_1 over 7,000,000 cells
  initialSheets.Tab_1.setGridCapacity(85000, 86); // 7,310,000 cells
  const warnAudit = h.sandbox.auditWorkbookCellBudget_(h.doc);
  assert.strictEqual(warnAudit.warning, true);
  assert.ok(warnAudit.totalCells > 7000000);
  assert.ok(
    h.warnLogs.some((l) => l.includes('WORKBOOK_CELL_BUDGET_WARNING')),
    'Must emit structured WORKBOOK_CELL_BUDGET_WARNING when workbook exceeds 7,000,000 cells'
  );
  console.log('  ✓ 6. Workbook cell-budget audit sums 14 tabs & warns above 7,000,000 cells');
}

// ── Test 7: 270-second execution time guard across all 5 scheduled triggers ─
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const oldTs = new Date(nowMs - 60 * DAY_MS).toISOString();

  // 7a. runDailyBenchmarkRollup mid-loop cutoff at >270s
  {
    let clock = nowMs;
    let calls = 0;
    const eventsSheet = createMockSheet('Events', [
      EVENTS_HEADERS,
      makeEventRow({ ts: nowMs, gameId: 'passport_fc', puzzleNum: 1, score: 6 }),
      makeEventRow({ ts: nowMs, gameId: 'passport_fc', puzzleNum: 1, score: 5 }),
      makeEventRow({ ts: nowMs, gameId: 'passport_fc', puzzleNum: 1, score: 4 }),
    ]);
    const h = createGasHarness({
      initialSheets: { Events: eventsSheet },
      clockFn: () => {
        calls += 1;
        // Advance past 270s after the first row is processed
        if (calls >= 5) clock = nowMs + 275000;
        return clock;
      },
    });
    const res = h.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.reason, 'execution_time_budget_exceeded');
    assert.ok(res.elapsedMs >= 270000);
    assert.strictEqual(res.maxExecutionMs, 270000);
  }

  // 7b. runOutreachAttributionRollup cutoff at >270s
  {
    let clock = nowMs;
    let calls = 0;
    const eventsSheet = createMockSheet('Events', [
      EVENTS_HEADERS,
      makeEventRow({
        ts: oldTs,
        eventName: 'page_view',
        urlSource: 'panenka',
        utmMedium: 'outreach_email',
      }),
      makeEventRow({
        ts: oldTs,
        eventName: 'game_start',
        urlSource: 'panenka',
        utmMedium: 'outreach_email',
      }),
    ]);
    const h = createGasHarness({
      initialSheets: { Events: eventsSheet },
      clockFn: () => {
        calls += 1;
        if (calls >= 4) clock = nowMs + 275000;
        return clock;
      },
    });
    const res = h.sandbox.runOutreachAttributionRollup();
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.reason, 'execution_time_budget_exceeded');
    assert.ok(res.elapsedMs >= 270000);
  }

  // 7c. pruneExpiredOpenChallenges cutoff at >270s
  {
    let clock = nowMs;
    let calls = 0;
    const challengesSheet = createMockSheet('Open_Challenges', [
      ['Challenge ID', 'Created At', 'Game ID', 'Puzzle Number'],
      ['oc_12345678', oldTs, 'passport_fc', 1],
    ]);
    const entriesSheet = createMockSheet('Open_Challenge_Entries', [
      [
        'Challenge ID',
        'Participant ID',
        'Player Name',
        'Score',
        'Max Score',
        'Lives',
        'Attempts',
        'Outcome',
        'Solve Time Sec',
        'Rarity Score',
        'Submitted At',
      ],
      ['oc_12345678', 'p1', 'Alex', 6, 6, 5, 6, 'win', 30, 10, oldTs],
    ]);
    const h = createGasHarness({
      initialSheets: {
        Open_Challenges: challengesSheet,
        Open_Challenge_Entries: entriesSheet,
      },
      clockFn: () => {
        calls += 1;
        if (calls >= 3) clock = nowMs + 275000;
        return clock;
      },
    });
    const res = h.sandbox.pruneExpiredOpenChallenges(nowMs);
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.reason, 'execution_time_budget_exceeded');
    assert.ok(res.elapsedMs >= 270000);
  }

  // 7d. pruneExpiredDailyLeaderboardEntries cutoff at >270s
  {
    let clock = nowMs;
    let calls = 0;
    const lbSheet = createMockSheet('Daily_Leaderboard_Entries', [
      [
        'UTC Date',
        'Participant ID',
        'Player Name',
        'Game ID',
        'Raw Score',
        'Max Score',
        'Normalized Points',
        'Updated At',
      ],
      ['2026-01-01', 'p1', 'Alex', 'passport_fc', 6, 6, 100, oldTs],
    ]);
    const h = createGasHarness({
      initialSheets: { Daily_Leaderboard_Entries: lbSheet },
      clockFn: () => {
        calls += 1;
        if (calls >= 3) clock = nowMs + 275000;
        return clock;
      },
    });
    const res = h.sandbox.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.reason, 'execution_time_budget_exceeded');
    assert.ok(res.elapsedMs >= 270000);
  }

  // 7e. pruneExpiredRetentionTabs cutoff mid-run commits already completed tab & returns partial: true
  {
    let clock = nowMs;
    const varSheet = createMockSheet('VAR Reviews', [
      ['Timestamp', 'Visitor ID'],
      [new Date(nowMs - 120 * DAY_MS).toISOString(), 'v1'],
    ]);
    const feedbackSheet = createMockSheet('Feedback', [
      ['Timestamp', 'Category', 'Message'],
      [new Date(nowMs - 200 * DAY_MS).toISOString(), 'bug', 'old'],
    ]);
    const origDeleteRows = varSheet.deleteRows.bind(varSheet);
    varSheet.deleteRows = (pos, howMany) => {
      origDeleteRows(pos, howMany);
      // Simulate time exceeding 270s right after VAR Reviews completes
      clock = nowMs + 275000;
    };
    const h = createGasHarness({
      initialSheets: { 'VAR Reviews': varSheet, Feedback: feedbackSheet },
      clockFn: () => clock,
    });
    const res = h.sandbox.pruneExpiredRetentionTabs(nowMs);
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.reason, 'execution_time_budget_exceeded');
    assert.strictEqual(res.tabs['VAR Reviews'].pruned, 1, 'Completed tab must stay committed');
    assert.strictEqual(feedbackSheet.getRows().length, 2, 'Subsequent tab must be skipped safely');
  }
  console.log('  ✓ 7. 270-second time-budget cutoff verified across all 5 scheduled triggers');
}

// ── Test 8: onOpen menu & idempotent installRetentionPruneTrigger ───────────
{
  const h = createGasHarness();
  h.sandbox.onOpen();
  const fnNames = h.menuItems.map((m) => m.fnName);
  assert.ok(
    fnNames.includes('pruneExpiredRetentionTabs'),
    'onOpen menu must expose pruneExpiredRetentionTabs'
  );
  assert.ok(
    fnNames.includes('installRetentionPruneTrigger'),
    'onOpen menu must expose installRetentionPruneTrigger'
  );

  const first = h.sandbox.installRetentionPruneTrigger();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(first)), { installed: true });
  assert.strictEqual(h.createdTriggers.length, 1);

  const second = h.sandbox.installRetentionPruneTrigger();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(second)), {
    installed: false,
    reason: 'already_exists',
  });
  assert.strictEqual(h.createdTriggers.length, 1);
  console.log('  ✓ 8. onOpen menu & idempotent installRetentionPruneTrigger passed');
}

console.log('✅ All GAS Retention, Watermark & Time-Guard tests passed!');
