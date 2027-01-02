'use strict';

/**
 * Unit tests for GAS rolling TTL compaction, 270-second execution time guards,
 * incremental watermark rollups, workbook cell-budget audit, and onOpen/trigger wiring.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');

const DAY_MS = 86400 * 1000;

function createMockSheet(name, initialRows = [], opts = {}) {
  const rows = initialRows.map((r) => r.slice());
  let maxRowsOverride = opts.maxRows || null;
  let maxColsOverride = opts.maxCols || null;
  const getRangeReadCalls = [];
  const deleteRowsCalls = [];
  const setValuesCalls = [];

  return {
    name,
    getName: () => name,
    getRows: () => rows.map((r) => r.slice()),
    getRangeReadCalls: () => getRangeReadCalls.slice(),
    getDeleteRowsCalls: () => deleteRowsCalls.slice(),
    getSetValuesCalls: () => setValuesCalls.slice(),
    resetMetrics: () => {
      getRangeReadCalls.length = 0;
      deleteRowsCalls.length = 0;
      setValuesCalls.length = 0;
    },
    appendRawRow(row) {
      rows.push(row.slice());
    },
    appendRow(row) {
      rows.push(row.slice());
    },
    clearContents() {
      rows.length = 0;
    },
    getLastRow() {
      return rows.length;
    },
    getLastColumn() {
      let maxCol = 0;
      for (let r = 0; r < rows.length; r++) {
        if (rows[r] && rows[r].length > maxCol) {
          maxCol = rows[r].length;
        }
      }
      return maxCol;
    },
    getMaxRows() {
      return maxRowsOverride !== null ? maxRowsOverride : Math.max(rows.length, 1);
    },
    getMaxColumns() {
      return maxColsOverride !== null ? maxColsOverride : Math.max(this.getLastColumn(), 1);
    },
    setMaxDimensions(r, c) {
      maxRowsOverride = r;
      maxColsOverride = c;
    },
    getDataRange() {
      return {
        getValues() {
          return rows.map((r) => r.slice());
        },
      };
    },
    getRange(startRow, startCol, numRows, numCols) {
      const effectiveRows = numRows === undefined ? 1 : numRows;
      const effectiveCols = numCols === undefined ? 1 : numCols;
      return {
        getValues() {
          getRangeReadCalls.push({
            row: startRow,
            col: startCol,
            numRows: effectiveRows,
            numCols: effectiveCols,
          });
          const out = [];
          for (let r = 0; r < effectiveRows; r++) {
            const srcRow = rows[startRow - 1 + r] || [];
            const rowOut = [];
            for (let c = 0; c < effectiveCols; c++) {
              const val = srcRow[startCol - 1 + c];
              rowOut.push(val !== undefined ? val : '');
            }
            out.push(rowOut);
          }
          return out;
        },
        setValues(vals) {
          setValuesCalls.push({
            row: startRow,
            col: startCol,
            numRows: effectiveRows,
            numCols: effectiveCols,
          });
          for (let r = 0; r < effectiveRows; r++) {
            const idx = startRow - 1 + r;
            if (!rows[idx]) rows[idx] = [];
            for (let c = 0; c < effectiveCols; c++) {
              rows[idx][startCol - 1 + c] = vals[r][c];
            }
          }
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
      };
    },
    deleteRows(rowPosition, howMany) {
      deleteRowsCalls.push({ rowPosition, howMany });
      rows.splice(rowPosition - 1, howMany);
    },
  };
}

function a1LettersToColIndex(letters) {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function createGasEnv({
  initialSheets = {},
  initialProperties = {},
  enableSheetsV4 = false,
  clockFn = null,
  onWarn = null,
} = {}) {
  const sheetsMap = new Map();
  for (const [name, spec] of Object.entries(initialSheets)) {
    if (Array.isArray(spec)) {
      sheetsMap.set(name, createMockSheet(name, spec));
    } else {
      sheetsMap.set(name, createMockSheet(name, spec.rows || [], spec));
    }
  }

  const propsStore = Object.assign({}, initialProperties);
  const cacheStore = {};
  const cacheRemovedKeys = [];
  const triggers = [];
  const menuItems = [];
  const batchGetCalls = [];
  const warnings = [];

  const mockDoc = {
    getId: () => 'spreadsheet-retention-test',
    getSpreadsheetTimeZone: () => 'UTC',
    getSheetByName: (name) => sheetsMap.get(name) || null,
    getSheets: () => Array.from(sheetsMap.values()),
    insertSheet: (name) => {
      const sheet = createMockSheet(name, []);
      sheetsMap.set(name, sheet);
      return sheet;
    },
  };

  const mockLock = {
    tryLock: () => true,
    releaseLock: () => {},
  };

  const mockCache = {
    get: (k) => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
    put: (k, v) => {
      cacheStore[k] = String(v);
    },
    putAll: (entries) => {
      for (const [k, v] of Object.entries(entries || {})) {
        cacheStore[k] = String(v);
      }
    },
    remove: (k) => {
      cacheRemovedKeys.push(k);
      delete cacheStore[k];
    },
    removeAll: (keys) => {
      for (const k of keys || []) {
        cacheRemovedKeys.push(k);
        delete cacheStore[k];
      }
    },
  };

  const mockSheetsV4 = enableSheetsV4
    ? {
        Spreadsheets: {
          Values: {
            get: (spreadsheetId, range) => {
              const ev = sheetsMap.get('Events');
              const rows = ev ? ev.getRows() : [];
              if (range === "'Events'!1:1") {
                return { range, values: [rows[0] ? rows[0].slice() : []] };
              }
              const cellMatch = range.match(/^'Events'!([A-Z]+)(\d+):[A-Z]+(\d+)$/);
              if (cellMatch) {
                const colIdx = a1LettersToColIndex(cellMatch[1]);
                const rowNum = parseInt(cellMatch[2], 10);
                const row = rows[rowNum - 1] || [];
                const val = row[colIdx] !== undefined ? row[colIdx] : '';
                return { range, values: [[val]] };
              }
              return { range, values: [] };
            },
            batchGet: (spreadsheetId, opts) => {
              batchGetCalls.push({ spreadsheetId, opts });
              const ev = sheetsMap.get('Events');
              const evRows = ev ? ev.getRows() : [];
              const valueRanges = (opts.ranges || []).map((range) => {
                const match = range.match(/!([A-Z]+)(\d+):[A-Z]+(\d*)$/);
                assert.ok(match, `Unexpected A1 range format: ${range}`);
                const colIdx = a1LettersToColIndex(match[1]);
                const startRow1Based = parseInt(match[2], 10);
                const endRow1Based = match[3] ? parseInt(match[3], 10) : evRows.length;
                const col = [];
                for (let r = startRow1Based - 1; r < Math.min(endRow1Based, evRows.length); r++) {
                  col.push(evRows[r][colIdx] !== undefined ? evRows[r][colIdx] : '');
                }
                return { range, majorDimension: 'COLUMNS', values: [col] };
              });
              return { spreadsheetId, valueRanges };
            },
          },
        },
      }
    : undefined;

  const RealDate = Date;
  let CustomDate = RealDate;
  if (typeof clockFn === 'function') {
    CustomDate = class MockDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) {
          super(clockFn());
        } else {
          super(...args);
        }
      }
      static now() {
        return clockFn();
      }
    };
  }

  const sandbox = {
    Date: CustomDate,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    console: {
      log: () => {},
      warn: (...args) => {
        warnings.push(args.join(' '));
        if (typeof onWarn === 'function') onWarn(...args);
      },
      error: () => {},
    },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockDoc,
      openById: () => mockDoc,
      flush: () => {},
      getUi: () => ({
        createMenu: (title) => {
          const builder = {
            title,
            addItem: (label, fnName) => {
              menuItems.push({ label, fnName });
              return builder;
            },
            addToUi: () => {},
          };
          return builder;
        },
      }),
    },
    LockService: {
      getDocumentLock: () => mockLock,
      getScriptLock: () => mockLock,
    },
    CacheService: {
      getScriptCache: () => mockCache,
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null,
        setProperty: (k, v) => {
          propsStore[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsStore[k];
        },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t.handler })),
      newTrigger: (handler) => {
        const triggerSpec = { handler, everyDays: null, atHour: null };
        const builder = {
          timeBased: () => builder,
          everyDays: (d) => {
            triggerSpec.everyDays = d;
            return builder;
          },
          everyMinutes: (m) => {
            triggerSpec.everyMinutes = m;
            return builder;
          },
          atHour: (h) => {
            triggerSpec.atHour = h;
            return builder;
          },
          create: () => {
            triggers.push(triggerSpec);
            return { getHandlerFunction: () => handler };
          },
        };
        return builder;
      },
    },
    Utilities: {
      formatDate: (d) => new RealDate(d).toISOString(),
      sleep: () => {},
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        getContent: () => String(text),
        setMimeType() {
          return this;
        },
      }),
    },
  };
  if (mockSheetsV4) {
    sandbox.Sheets = mockSheetsV4;
  }

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });

  return {
    sandbox,
    sheetsMap,
    propsStore,
    cacheStore,
    cacheRemovedKeys,
    triggers,
    menuItems,
    batchGetCalls,
    warnings,
    doc: mockDoc,
  };
}

function makeEventsHeader() {
  return [
    'Timestamp',
    'Event Name',
    'Game ID',
    'Puzzle Number',
    'Score',
    'Max Score',
    'Won',
    'Outcome',
    'Is Back In Time',
    'Is Replay',
    'League ID',
    'Solve Time Sec',
    'Slot Picks',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];
}

function makeEventRow({
  ts,
  eventName = 'game_end',
  gameId = 'passport_fc',
  puzzleNum = 100,
  score = 6,
  maxScore = 6,
  won = true,
  outcome = 'win',
  backInTime = false,
  isReplay = false,
  leagueId = '',
  solveTimeSec = 42,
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
    backInTime,
    isReplay,
    leagueId,
    solveTimeSec,
    slotPicks,
    urlSource,
    utmMedium,
    utmCampaign,
    utmContent,
  ];
}

console.log('▶ Running GAS Retention Compaction, Time Guards & Incremental Rollup Tests...');

// ── Test 1: readProjectedEventsColumns_ startRow (Sheets v4 batchGet & getRange fallback) ──
{
  const headers = makeEventsHeader();
  const rows = [
    headers,
    makeEventRow({ ts: '2026-11-01T00:00:00.000Z', puzzleNum: 1, score: 4 }),
    makeEventRow({ ts: '2026-11-02T00:00:00.000Z', puzzleNum: 2, score: 5 }),
    makeEventRow({ ts: '2026-11-03T00:00:00.000Z', puzzleNum: 3, score: 6 }),
  ];

  // Sheets v4 path
  const v4Env = createGasEnv({ initialSheets: { Events: rows }, enableSheetsV4: true });
  const evSheetV4 = v4Env.sheetsMap.get('Events');
  const fullRead = v4Env.sandbox.readProjectedEventsColumns_(evSheetV4, 'sheet-1', 4, [0, 3], 2);
  assert.strictEqual(fullRead.rowCount, 3);
  assert.deepStrictEqual(fullRead.columnsByIndex[3], [1, 2, 3]);
  assert.strictEqual(v4Env.batchGetCalls[0].opts.ranges[0], "'Events'!A2:A");

  const deltaRead = v4Env.sandbox.readProjectedEventsColumns_(evSheetV4, 'sheet-1', 4, [0, 3], 4);
  assert.strictEqual(deltaRead.rowCount, 1);
  assert.deepStrictEqual(deltaRead.columnsByIndex[3], [3]);
  assert.strictEqual(v4Env.batchGetCalls[1].opts.ranges[0], "'Events'!A4:A4");

  // Past endRow -> zero RPCs
  const emptyRead = v4Env.sandbox.readProjectedEventsColumns_(evSheetV4, 'sheet-1', 4, [0, 3], 5);
  assert.strictEqual(emptyRead.rowCount, 0);
  assert.strictEqual(v4Env.batchGetCalls.length, 2, 'startRow > lastRow must not issue batchGet');

  // getRange fallback path
  const fbEnv = createGasEnv({ initialSheets: { Events: rows }, enableSheetsV4: false });
  const evSheetFb = fbEnv.sheetsMap.get('Events');
  const fbDelta = fbEnv.sandbox.readProjectedEventsColumns_(evSheetFb, null, 4, [0, 3], 3);
  assert.strictEqual(fbDelta.rowCount, 2);
  assert.deepStrictEqual(fbDelta.columnsByIndex[3], [2, 3]);
  assert.strictEqual(evSheetFb.getRangeReadCalls()[0].row, 3);
  assert.strictEqual(evSheetFb.getRangeReadCalls()[0].numRows, 2);

  console.log(
    '  ✓ readProjectedEventsColumns_ supports startRow in both v4 batchGet and getRange fallback'
  );
}

// ── Test 2: Incremental runDailyBenchmarkRollup matches full-scan totals exactly ──
{
  const headers = makeEventsHeader();
  const initialRows = [
    headers,
    makeEventRow({
      ts: '2026-12-01T10:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 50,
      score: 6,
      solveTimeSec: 30,
      slotPicks: JSON.stringify({ s1: ['Messi'] }),
    }),
    makeEventRow({
      ts: '2026-12-01T11:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 50,
      score: 4,
      outcome: 'partial',
      won: false,
      solveTimeSec: 60,
      slotPicks: JSON.stringify({ s1: ['Ronaldo'] }),
    }),
  ];

  const env = createGasEnv({ initialSheets: { Events: initialRows }, enableSheetsV4: true });
  const run1 = env.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(run1.partial, false);
  assert.strictEqual(run1.watermark, 3);
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '3');

  // Append 2 new rows (1 for existing puzzle #50, 1 for new puzzle #51)
  const evSheet = env.sheetsMap.get('Events');
  evSheet.appendRawRow(
    makeEventRow({
      ts: '2026-12-01T12:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 50,
      score: 6,
      solveTimeSec: 45,
      slotPicks: JSON.stringify({ s1: ['Messi'] }),
    })
  );
  evSheet.appendRawRow(
    makeEventRow({
      ts: '2026-12-02T09:00:00.000Z',
      gameId: 'top_scorers',
      puzzleNum: 51,
      score: 8,
      maxScore: 10,
      outcome: 'partial',
      won: false,
      solveTimeSec: 50,
    })
  );

  const callsBeforeRun2 = env.batchGetCalls.length;
  const run2 = env.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(run2.partial, false);
  assert.strictEqual(run2.watermark, 5);
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '5');
  assert.strictEqual(env.batchGetCalls.length, callsBeforeRun2 + 1);
  assert.ok(
    env.batchGetCalls[callsBeforeRun2].opts.ranges[0].includes('4:'),
    'Run 2 must read only delta rows starting at row 4'
  );

  // Compare against a clean full-scan environment
  const fullEnv = createGasEnv({ initialSheets: { Events: evSheet.getRows() } });
  fullEnv.sandbox.runDailyBenchmarkRollup();

  const incRows = env.sheetsMap.get('Daily_Puzzle_Benchmarks').getRows().slice(1);
  const fullRows = fullEnv.sheetsMap.get('Daily_Puzzle_Benchmarks').getRows().slice(1);
  assert.strictEqual(incRows.length, fullRows.length);
  for (let i = 0; i < incRows.length; i++) {
    // Compare all columns except Updated At (col 12)
    assert.deepStrictEqual(incRows[i].slice(0, 12), fullRows[i].slice(0, 12));
  }

  console.log(
    '  ✓ Incremental runDailyBenchmarkRollup reads only delta rows and matches full-scan totals identically'
  );
}

// ── Test 3: Incremental runOutreachAttributionRollup matches full-scan without double-counting landings ──
{
  const headers = makeEventsHeader();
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
  const initialReferrals = [
    refHeaders,
    [
      '2026-12-01',
      'panenka',
      'outreach_email',
      'winter_launch',
      'cta_a',
      'es',
      '/es/',
      5,
      '2026-12-01T10:00:00.000Z',
    ],
  ];
  const initialEvents = [
    headers,
    makeEventRow({
      ts: '2026-12-01T10:05:00.000Z',
      eventName: 'page_view',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter_launch',
      utmContent: 'cta_a',
    }),
    makeEventRow({
      ts: '2026-12-01T10:06:00.000Z',
      eventName: 'game_start',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter_launch',
      utmContent: 'cta_a',
    }),
  ];

  const env = createGasEnv({
    initialSheets: { Events: initialEvents, Outreach_Referrals: initialReferrals },
    enableSheetsV4: true,
  });
  const run1 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run1.partial, false);
  assert.strictEqual(run1.watermark, 3);
  assert.strictEqual(run1.totals.cookieless_landings, 5);
  assert.strictEqual(run1.totals.consented_visits, 1);
  assert.strictEqual(run1.totals.game_starts, 1);

  // Append 2 new Events rows and 1 new Outreach_Referrals row
  env.sheetsMap.get('Events').appendRawRow(
    makeEventRow({
      ts: '2026-12-02T12:00:00.000Z',
      eventName: 'press_kit_download',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter_launch',
      utmContent: 'cta_a',
    })
  );
  env.sheetsMap.get('Events').appendRawRow(
    makeEventRow({
      ts: '2026-12-02T13:00:00.000Z',
      eventName: 'page_view',
      urlSource: 'the_athletic',
      utmMedium: 'outreach_email',
      utmCampaign: 'en_push',
      utmContent: 'hero',
    })
  );
  env.sheetsMap
    .get('Outreach_Referrals')
    .appendRawRow([
      '2026-12-02',
      'panenka',
      'outreach_email',
      'winter_launch',
      'cta_a',
      'es',
      '/es/',
      3,
      '2026-12-02T11:00:00.000Z',
    ]);

  const callsBeforeRun2 = env.batchGetCalls.length;
  const run2 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run2.partial, false);
  assert.strictEqual(run2.watermark, 5);
  assert.strictEqual(env.batchGetCalls.length, callsBeforeRun2 + 1);
  assert.ok(
    env.batchGetCalls[callsBeforeRun2].opts.ranges[0].includes('4:'),
    'Outreach run 2 must read only delta Events rows starting at row 4'
  );

  // Full-scan comparison
  const fullEnv = createGasEnv({
    initialSheets: {
      Events: env.sheetsMap.get('Events').getRows(),
      Outreach_Referrals: env.sheetsMap.get('Outreach_Referrals').getRows(),
    },
  });
  const fullRun = fullEnv.sandbox.runOutreachAttributionRollup();
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(run2.totals)),
    JSON.parse(JSON.stringify(fullRun.totals))
  );
  assert.strictEqual(
    run2.totals.cookieless_landings,
    8,
    'Must not double-count cookieless landings'
  );
  assert.strictEqual(run2.totals.consented_visits, 2);
  assert.strictEqual(run2.totals.game_starts, 1);
  assert.strictEqual(run2.totals.press_kit_downloads, 1);

  console.log(
    '  ✓ Incremental runOutreachAttributionRollup reads only delta Events rows and matches full-scan totals'
  );
}

// ── Test 4: Events TTL compaction, watermark shift, historical rollup preservation & all-rows-pruned edge case ──
{
  const nowMs = Date.parse('2026-12-26T00:00:00.000Z');
  const oldTs = new Date(nowMs - 45 * DAY_MS).toISOString();
  const recentTs = new Date(nowMs - 5 * DAY_MS).toISOString();

  const headers = makeEventsHeader();
  const initialEvents = [
    headers,
    makeEventRow({
      ts: oldTs,
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 10,
      score: 6,
      solveTimeSec: 25,
    }),
    makeEventRow({
      ts: oldTs,
      eventName: 'page_view',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'c1',
      utmContent: 'v1',
    }),
    makeEventRow({
      ts: recentTs,
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 40,
      score: 5,
      solveTimeSec: 35,
    }),
  ];

  const env = createGasEnv({ initialSheets: { Events: initialEvents } });

  // 4a. Before rollups run (missing watermarks), Events MUST NOT be pruned
  const beforeRollups = env.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(beforeRollups.tabs.Events.skipped, true);
  assert.strictEqual(beforeRollups.tabs.Events.reason, 'missing_rollup_watermark');
  assert.strictEqual(env.sheetsMap.get('Events').getRows().length, 4);

  // 4b. Run both rollups -> watermarks advance to 4
  env.sandbox.runDailyBenchmarkRollup();
  env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '4');
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '4');

  // 4c. Now pruneExpiredRetentionTabs prunes the 2 old rows and shifts both watermarks from 4 -> 2
  const prune1 = env.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(prune1.tabs.Events.prunedRows, 2);
  assert.strictEqual(prune1.tabs.Events.remainingRows, 1);
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '2');
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '2');
  assert.strictEqual(env.sheetsMap.get('Events').getRows().length, 2, 'Header + 1 recent row');

  // 4d. Append 1 new game_end + 1 new outreach event and re-run both rollups -> historical totals preserved without double-counting
  env.sheetsMap.get('Events').appendRawRow(
    makeEventRow({
      ts: new Date(nowMs - 1 * DAY_MS).toISOString(),
      eventName: 'game_end',
      gameId: 'passport_fc',
      puzzleNum: 40,
      score: 6,
      solveTimeSec: 25,
    })
  );
  env.sheetsMap.get('Events').appendRawRow(
    makeEventRow({
      ts: new Date(nowMs - 1 * DAY_MS).toISOString(),
      eventName: 'game_start',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'c1',
      utmContent: 'v1',
    })
  );

  const benchAfter = env.sandbox.runDailyBenchmarkRollup();
  const outreachAfter = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(
    benchAfter.puzzleCount,
    2,
    'Historical puzzle #10 + recent puzzle #40 both preserved'
  );
  assert.strictEqual(benchAfter.watermark, 4);
  assert.strictEqual(outreachAfter.watermark, 4);
  assert.strictEqual(outreachAfter.totals.consented_visits, 1, 'Historical page_view preserved');
  assert.strictEqual(outreachAfter.totals.game_starts, 1, 'New game_start added');

  const benchRows = env.sheetsMap.get('Daily_Puzzle_Benchmarks').getRows();
  const p10 = benchRows.find((r) => r[0] === 'passport_fc' && Number(r[1]) === 10);
  const p40 = benchRows.find((r) => r[0] === 'passport_fc' && Number(r[1]) === 40);
  assert.strictEqual(Number(p10[2]), 1, 'Historical puzzle #10 sampleCount preserved');
  assert.strictEqual(Number(p40[2]), 2, 'Puzzle #40 sampleCount = 2 without double-counting');

  // 4e. Advance clock 60 days so ALL remaining Events rows expire -> prune down to header-only (watermark=1)
  const futureMs = nowMs + 60 * DAY_MS;
  const pruneAll = env.sandbox.pruneExpiredRetentionTabs(futureMs);
  assert.strictEqual(pruneAll.tabs.Events.prunedRows, 3);
  assert.strictEqual(pruneAll.tabs.Events.remainingRows, 0);
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '1');
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '1');

  // Re-running rollups on header-only Events must still preserve historical summaries
  const benchEmpty = env.sandbox.runDailyBenchmarkRollup();
  const outreachEmpty = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(benchEmpty.puzzleCount, 2);
  assert.strictEqual(outreachEmpty.totals.consented_visits, 1);
  assert.strictEqual(outreachEmpty.totals.game_starts, 1);

  console.log(
    '  ✓ Events TTL compaction respects rollup watermarks, shifts watermarks atomically, and preserves historical summaries'
  );
}

// ── Test 5: Lagging watermark protection & non-contiguous expired Events rows ──
{
  const nowMs = Date.parse('2026-12-26T00:00:00.000Z');
  const oldTs = new Date(nowMs - 40 * DAY_MS).toISOString();
  const recentTs = new Date(nowMs - 2 * DAY_MS).toISOString();
  const headers = makeEventsHeader();
  const rows = [
    headers,
    makeEventRow({ ts: recentTs, puzzleNum: 1 }), // row 2: fresh
    makeEventRow({ ts: oldTs, puzzleNum: 2 }), // row 3: expired (out of order)
    makeEventRow({ ts: oldTs, puzzleNum: 3 }), // row 4: expired, but beyond outreachWatermark=3!
  ];
  const env = createGasEnv({
    initialSheets: { Events: rows },
    initialProperties: {
      BENCHMARK_ROLLUP_EVENTS_WATERMARK: '4',
      OUTREACH_ROLLUP_EVENTS_WATERMARK: '3',
    },
  });

  const res = env.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(
    res.tabs.Events.prunedRows,
    1,
    'Only row 3 (<= min watermark 3) may be pruned'
  );
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '3');
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '2');
  const remainingPuzzles = env.sheetsMap
    .get('Events')
    .getRows()
    .slice(1)
    .map((r) => r[3]);
  assert.deepStrictEqual(
    remainingPuzzles,
    [1, 3],
    'Row 4 past lagging watermark must remain untouched'
  );

  console.log(
    '  ✓ Events compaction never prunes past lagging watermark and handles out-of-order expired rows'
  );
}

// ── Test 6: All 6 unbounded tabs (VAR Reviews, Feedback, Puzzle Audits, Puzzle Overrides, Puzzle Review) + TTL overrides ──
{
  const nowMs = Date.parse('2026-12-26T00:00:00.000Z');
  const isoAgo = (days, extraHours = 0) =>
    new Date(nowMs - days * DAY_MS - extraHours * 3600 * 1000).toISOString();

  const varRows = [
    ['Timestamp', 'Visitor ID', 'Game ID', 'Decision'],
    [isoAgo(95), 'v1', 'passport_fc', 'REJECTED'], // expired (>90d)
    [isoAgo(45), 'v2', 'passport_fc', 'APPROVED'], // kept
  ];
  const feedbackRows = [
    ['Timestamp', 'Category', 'Message'],
    [isoAgo(190), 'bug', 'old bug'], // expired (>180d)
    [isoAgo(100), 'idea', 'recent idea'], // kept
  ];
  const auditRows = [
    ['Timestamp', 'Target Date', 'Puzzle Number', 'Status'],
    [isoAgo(95), '2026-09-20', 10, 'OK'], // expired (>90d)
    [isoAgo(10), '2026-12-16', 99, 'OK'], // kept
  ];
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
  const mkOverride = (ts, status, appliedDate, name) => {
    const r = new Array(21).fill('');
    r[0] = ts;
    r[1] = 'passport_fc';
    r[2] = 50;
    r[3] = name;
    r[11] = status;
    r[20] = appliedDate;
    return r;
  };
  const overrideRows = [
    overrideHeaders,
    mkOverride(isoAgo(200), 'Pending', '', 'keep_pending_old'),
    mkOverride(isoAgo(200), 'Approved', '', 'keep_approved_unapplied'),
    mkOverride(isoAgo(60), 'Approved', isoAgo(31), 'keep_approved_within_grace_plus_30d'),
    mkOverride(isoAgo(60), 'Approved', isoAgo(33), 'prune_approved_past_grace_plus_30d'),
    mkOverride(isoAgo(95), 'Rejected', '', 'prune_rejected_old'),
    mkOverride(isoAgo(30), 'Rejected', '', 'keep_rejected_recent'),
  ];
  const reviewRows = [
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
    [isoAgo(200), '2026-06-01', 'passport_fc', 1, 'keep_pending', 'a', 'b', 'r', 'Pending', ''],
    [
      isoAgo(200),
      '2026-06-01',
      'passport_fc',
      2,
      'keep_approved_unapplied',
      'a',
      'b',
      'r',
      'Approved',
      '',
    ],
    [
      isoAgo(50),
      '2026-11-01',
      'passport_fc',
      3,
      'keep_approved_recent',
      'a',
      'b',
      'r',
      'Approved',
      isoAgo(20),
    ],
    [
      isoAgo(50),
      '2026-11-01',
      'passport_fc',
      4,
      'prune_approved_old',
      'a',
      'b',
      'r',
      'Approved',
      isoAgo(35),
    ],
    [
      isoAgo(95),
      '2026-09-20',
      'passport_fc',
      5,
      'prune_rejected_old',
      'a',
      'b',
      'r',
      'Rejected',
      '',
    ],
    [
      isoAgo(30),
      '2026-11-26',
      'passport_fc',
      6,
      'keep_rejected_recent',
      'a',
      'b',
      'r',
      'Rejected',
      '',
    ],
  ];

  const env = createGasEnv({
    initialSheets: {
      'VAR Reviews': varRows,
      Feedback: feedbackRows,
      'Puzzle Audits': auditRows,
      'Puzzle Overrides': overrideRows,
      'Puzzle Review': reviewRows,
    },
  });

  const res = env.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(res.partial, false);
  assert.strictEqual(res.tabs['VAR Reviews'].prunedRows, 1);
  assert.strictEqual(res.tabs['VAR Reviews'].remainingRows, 1);
  assert.strictEqual(res.tabs.Feedback.prunedRows, 1);
  assert.strictEqual(res.tabs.Feedback.remainingRows, 1);
  assert.strictEqual(res.tabs['Puzzle Audits'].prunedRows, 1);
  assert.strictEqual(res.tabs['Puzzle Audits'].remainingRows, 1);

  assert.strictEqual(res.tabs['Puzzle Overrides'].prunedRows, 2);
  const keptOverrides = env.sheetsMap
    .get('Puzzle Overrides')
    .getRows()
    .slice(1)
    .map((r) => r[3]);
  assert.deepStrictEqual(keptOverrides, [
    'keep_pending_old',
    'keep_approved_unapplied',
    'keep_approved_within_grace_plus_30d',
    'keep_rejected_recent',
  ]);
  assert.ok(env.cacheRemovedKeys.includes('overrides_v1_all'));
  assert.ok(env.cacheRemovedKeys.includes('approved_overrides_v1'));

  assert.strictEqual(res.tabs['Puzzle Review'].prunedRows, 2);
  const keptReviews = env.sheetsMap
    .get('Puzzle Review')
    .getRows()
    .slice(1)
    .map((r) => r[4]);
  assert.deepStrictEqual(keptReviews, [
    'keep_pending',
    'keep_approved_unapplied',
    'keep_approved_recent',
    'keep_rejected_recent',
  ]);
  assert.ok(env.cacheRemovedKeys.includes('approved_reviews_v1'));

  // Script Properties TTL override: tighten Feedback TTL from 180d to 30d -> prunes the 100-day-old row
  env.propsStore.RETENTION_TTL_DAYS_FEEDBACK = '30';
  const resOverride = env.sandbox.pruneExpiredRetentionTabs(nowMs);
  assert.strictEqual(resOverride.tabs.Feedback.ttlDays, 30);
  assert.strictEqual(resOverride.tabs.Feedback.prunedRows, 1);
  assert.strictEqual(resOverride.tabs.Feedback.remainingRows, 0);

  console.log(
    '  ✓ Status-aware retention compaction & Script Properties TTL overrides verified across all tabs'
  );
}

// ── Test 7: Workbook cell-budget audit warns when total cells > 7,000,000 ──
{
  const sheetsUnder = {};
  for (let i = 1; i <= 14; i++) {
    sheetsUnder['Tab_' + i] = { rows: [['H']], maxRows: 1000, maxCols: 20 };
  }
  const underEnv = createGasEnv({ initialSheets: sheetsUnder });
  const underRes = underEnv.sandbox.pruneExpiredRetentionTabs();
  assert.strictEqual(underRes.cellBudget.sheetCount, 14);
  assert.strictEqual(underRes.cellBudget.totalCells, 14 * 1000 * 20);
  assert.strictEqual(underRes.cellBudget.overBudget, false);
  assert.strictEqual(underEnv.warnings.length, 0);

  const sheetsOver = Object.assign({}, sheetsUnder, {
    Events: { rows: [['Timestamp']], maxRows: 85000, maxCols: 86 }, // 7,310,000 cells
  });
  const overEnv = createGasEnv({ initialSheets: sheetsOver });
  const overRes = overEnv.sandbox.pruneExpiredRetentionTabs();
  assert.strictEqual(overRes.cellBudget.overBudget, true);
  assert.ok(overRes.cellBudget.totalCells > 7000000);
  assert.strictEqual(overEnv.warnings.length, 1);
  const parsedWarn = JSON.parse(overEnv.warnings[0]);
  assert.strictEqual(parsedWarn.event, 'workbook_cell_budget_warning');
  assert.strictEqual(parsedWarn.threshold, 7000000);
  assert.strictEqual(parsedWarn.totalCells, overRes.cellBudget.totalCells);

  console.log(
    '  ✓ Workbook cell-budget audit sums getMaxRows()*getMaxColumns() and logs structured warning > 7M'
  );
}

// ── Test 8: 270-second (MAX_EXECUTION_MS) time-budget cutoff across all 5 scheduled triggers ──
{
  // 8a. runDailyBenchmarkRollup mid-loop cutoff commits partial batch & advances watermark safely
  const headers = makeEventsHeader();
  const benchEvents = [
    headers,
    makeEventRow({
      ts: '2026-12-20T00:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 101,
      score: 6,
    }),
    makeEventRow({
      ts: '2026-12-20T01:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 101,
      score: 5,
    }),
    makeEventRow({
      ts: '2026-12-20T02:00:00.000Z',
      gameId: 'passport_fc',
      puzzleNum: 101,
      score: 4,
    }),
  ];
  let benchClockCalls = 0;
  const baseTime = Date.parse('2026-12-26T00:00:00.000Z');
  const benchEnv = createGasEnv({
    initialSheets: { Events: benchEvents },
    clockFn: () => {
      benchClockCalls += 1;
      // Call 1: timer start, Call 2: generatedAt, Call 3: pre-read check, Call 4: i=0 check, Call 5: i=1 check -> exceed 270s
      return benchClockCalls >= 5 ? baseTime + 271000 : baseTime;
    },
  });
  const partialBench = benchEnv.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(partialBench.partial, true);
  assert.strictEqual(partialBench.reason, 'time_budget_exceeded');
  assert.strictEqual(partialBench.watermark, 2, 'Processed row 2 (i=0) before expiring at i=1');
  assert.strictEqual(benchEnv.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '2');

  // Next run with normal clock finishes remaining rows 3..4 and matches full scan (sampleCount=3)
  benchClockCalls = -1000;
  const finishBench = benchEnv.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(finishBench.partial, false);
  assert.strictEqual(finishBench.watermark, 4);
  const p101 = benchEnv.sheetsMap.get('Daily_Puzzle_Benchmarks').getRows()[1];
  assert.strictEqual(Number(p101[2]), 3, 'All 3 rows accounted for across partial + resume runs');

  // 8b. runOutreachAttributionRollup cutoff returns partial: true
  let outreachCalls = 0;
  const outreachEnv = createGasEnv({
    initialSheets: {
      Events: [
        headers,
        makeEventRow({
          ts: '2026-12-20T00:00:00.000Z',
          eventName: 'page_view',
          urlSource: 'panenka',
          utmMedium: 'outreach_email',
        }),
      ],
    },
    clockFn: () => {
      outreachCalls += 1;
      return outreachCalls >= 3 ? baseTime + 271000 : baseTime;
    },
  });
  const partialOutreach = outreachEnv.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(partialOutreach.partial, true);
  assert.strictEqual(partialOutreach.reason, 'time_budget_exceeded');

  // 8c. pruneExpiredOpenChallenges cutoff returns partial: true
  let ocCalls = 0;
  const ocEnv = createGasEnv({
    initialSheets: {
      Open_Challenges: [
        ['Challenge ID', 'Created At'],
        ['oc_old12345', '2026-01-01T00:00:00.000Z'],
      ],
    },
    clockFn: () => {
      ocCalls += 1;
      return ocCalls >= 2 ? baseTime + 271000 : baseTime;
    },
  });
  const partialOc = ocEnv.sandbox.pruneExpiredOpenChallenges(baseTime);
  assert.strictEqual(partialOc.partial, true);
  assert.strictEqual(partialOc.reason, 'time_budget_exceeded');
  assert.strictEqual(partialOc.prunedChallenges, 0);

  // 8d. pruneExpiredDailyLeaderboardEntries cutoff returns partial: true
  let lbCalls = 0;
  const lbEnv = createGasEnv({
    initialSheets: {
      Daily_Leaderboard_Entries: [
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
        ['2026-01-01', 'p1', 'Alice', 'passport_fc', 6, 6, 100, '2026-01-01T00:00:00.000Z'],
      ],
    },
    clockFn: () => {
      lbCalls += 1;
      return lbCalls >= 2 ? baseTime + 271000 : baseTime;
    },
  });
  const partialLb = lbEnv.sandbox.pruneExpiredDailyLeaderboardEntries(baseTime);
  assert.strictEqual(partialLb.partial, true);
  assert.strictEqual(partialLb.reason, 'time_budget_exceeded');
  assert.strictEqual(partialLb.prunedEntries, 0);

  // 8e. pruneExpiredRetentionTabs cutoff commits completed tab and skips remaining tabs
  let retCalls = 0;
  const retEnv = createGasEnv({
    initialSheets: {
      'VAR Reviews': [
        ['Timestamp', 'Visitor ID'],
        ['2026-01-01T00:00:00.000Z', 'v1'],
      ],
      Feedback: [
        ['Timestamp', 'Category'],
        ['2026-01-01T00:00:00.000Z', 'bug'],
      ],
    },
    clockFn: () => {
      retCalls += 1;
      // Allow VAR Reviews to complete, then expire before Feedback
      return retCalls >= 8 ? baseTime + 271000 : baseTime;
    },
  });
  const partialRet = retEnv.sandbox.pruneExpiredRetentionTabs(baseTime);
  assert.strictEqual(partialRet.partial, true);
  assert.strictEqual(partialRet.reason, 'time_budget_exceeded');
  assert.ok(partialRet.completedTabs.includes('VAR Reviews'));
  assert.ok(partialRet.skippedTabs.includes('Feedback'));
  assert.strictEqual(
    retEnv.sheetsMap.get('VAR Reviews').getRows().length,
    1,
    'Completed tab committed'
  );
  assert.strictEqual(retEnv.sheetsMap.get('Feedback').getRows().length, 2, 'Skipped tab untouched');

  console.log(
    '  ✓ 270-second execution time guard returns partial: true safely across all 5 scheduled triggers'
  );
}

// ── Test 9: onOpen menu exposure and idempotent installRetentionPruneTrigger ──
{
  const env = createGasEnv();
  env.sandbox.onOpen();
  const fnNames = env.menuItems.map((m) => m.fnName);
  assert.ok(
    fnNames.includes('pruneExpiredRetentionTabs'),
    'onOpen must expose pruneExpiredRetentionTabs'
  );
  assert.ok(
    fnNames.includes('installRetentionPruneTrigger'),
    'onOpen must expose installRetentionPruneTrigger'
  );

  const install1 = env.sandbox.installRetentionPruneTrigger();
  assert.strictEqual(install1.installed, true);
  assert.strictEqual(env.triggers.length, 1);
  assert.strictEqual(env.triggers[0].handler, 'pruneExpiredRetentionTabs');
  assert.strictEqual(env.triggers[0].everyDays, 1);

  const install2 = env.sandbox.installRetentionPruneTrigger();
  assert.strictEqual(install2.installed, false);
  assert.strictEqual(install2.reason, 'already_exists');
  assert.strictEqual(env.triggers.length, 1, 'installRetentionPruneTrigger must be idempotent');

  console.log(
    '  ✓ onOpen exposes retention actions and installRetentionPruneTrigger is idempotent'
  );
}

// ── Test 10: pruneEventsRetentionTab_ flushes SpreadsheetApp before Sheets.Spreadsheets.Values.get ──
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const oldTs1 = new Date(nowMs - 45 * DAY_MS).toISOString();
  const oldTs2 = new Date(nowMs - 40 * DAY_MS).toISOString();
  const freshTs1 = new Date(nowMs - 3 * DAY_MS).toISOString();
  const freshTs2 = new Date(nowMs - 1 * DAY_MS).toISOString();

  for (const scenario of ['contiguous', 'out_of_order']) {
    const initialEvents =
      scenario === 'contiguous'
        ? [
            makeEventsHeader(),
            makeEventRow({
              ts: oldTs1,
              gameId: 'passport_fc',
              puzzleNum: 10,
              score: 6,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 30,
            }),
            makeEventRow({
              ts: oldTs2,
              gameId: 'passport_fc',
              puzzleNum: 11,
              score: 5,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 35,
            }),
            makeEventRow({
              ts: freshTs1,
              gameId: 'passport_fc',
              puzzleNum: 50,
              score: 6,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 40,
            }),
            makeEventRow({
              ts: freshTs2,
              gameId: 'club_connect',
              puzzleNum: 51,
              score: 4,
              maxScore: 6,
              won: false,
              outcome: 'loss',
              solveTimeSec: 55,
            }),
          ]
        : [
            makeEventsHeader(),
            makeEventRow({
              ts: freshTs1,
              gameId: 'passport_fc',
              puzzleNum: 50,
              score: 6,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 40,
            }),
            makeEventRow({
              ts: oldTs1,
              gameId: 'passport_fc',
              puzzleNum: 10,
              score: 6,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 30,
            }),
            makeEventRow({
              ts: oldTs2,
              gameId: 'passport_fc',
              puzzleNum: 11,
              score: 5,
              maxScore: 6,
              won: true,
              outcome: 'win',
              solveTimeSec: 35,
            }),
            makeEventRow({
              ts: freshTs2,
              gameId: 'club_connect',
              puzzleNum: 51,
              score: 4,
              maxScore: 6,
              won: false,
              outcome: 'loss',
              solveTimeSec: 55,
            }),
          ];

    const env = createGasEnv({
      initialSheets: { Events: initialEvents },
      initialProperties: { OUTREACH_ROLLUP_EVENTS_WATERMARK: '5' },
      enableSheetsV4: true,
    });
    const eventsSheet = env.sheetsMap.get('Events');

    // Simulate Google Sheets REST server state that only reflects SpreadsheetApp mutations after flush()
    let committedServerRows = eventsSheet.getRows();
    const timeline = [];

    const origDeleteRows = eventsSheet.deleteRows.bind(eventsSheet);
    eventsSheet.deleteRows = (rowPos, howMany) => {
      timeline.push({ op: 'deleteRows', rowPos, howMany });
      return origDeleteRows(rowPos, howMany);
    };

    const origGetRange = eventsSheet.getRange.bind(eventsSheet);
    eventsSheet.getRange = (sr, sc, nr, nc) => {
      const range = origGetRange(sr, sc, nr, nc);
      const origSetValues = range.setValues.bind(range);
      range.setValues = (vals) => {
        timeline.push({ op: 'setValues', sr, sc, nr, nc });
        return origSetValues(vals);
      };
      return range;
    };

    env.sandbox.SpreadsheetApp.flush = () => {
      timeline.push({ op: 'flush' });
      committedServerRows = eventsSheet.getRows();
    };

    env.sandbox.Sheets.Spreadsheets.Values.get = (spreadsheetId, range) => {
      timeline.push({ op: 'v4.get', range });
      const headerMatch = range.match(/^'Events'!1:1$/);
      if (headerMatch) {
        return { range, values: [committedServerRows[0] ? committedServerRows[0].slice() : []] };
      }
      const cellMatch = range.match(/^'Events'!([A-Z]+)(\d+):[A-Z]+(\d+)$/);
      if (cellMatch) {
        const colIdx = a1LettersToColIndex(cellMatch[1]);
        const rowNum = parseInt(cellMatch[2], 10);
        const row = committedServerRows[rowNum - 1] || [];
        const val = row[colIdx] !== undefined ? row[colIdx] : '';
        return { range, values: [[val]] };
      }
      return { range, values: [] };
    };

    // Initial benchmark rollup sets watermark to row 5
    env.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '5');

    // Clear timeline and prune expired rows
    timeline.length = 0;
    const pruneRes = env.sandbox.pruneEventsRetentionTab_(env.doc, nowMs, null);
    assert.strictEqual(pruneRes.prunedRows, 2, `${scenario}: must prune 2 expired rows`);
    assert.strictEqual(pruneRes.benchmarkWatermark, 3, `${scenario}: watermark must shift 5 -> 3`);

    const lastDeleteIdx = timeline.map((e) => e.op).lastIndexOf('deleteRows');
    const firstV4GetIdx = timeline.findIndex((e) => e.op === 'v4.get');
    const flushBetweenIdx = timeline.findIndex(
      (e, idx) => e.op === 'flush' && idx > lastDeleteIdx && idx < firstV4GetIdx
    );
    assert.ok(lastDeleteIdx !== -1, `${scenario}: expected deleteRows call`);
    assert.ok(firstV4GetIdx !== -1, `${scenario}: expected Sheets.Spreadsheets.Values.get call`);
    assert.ok(
      flushBetweenIdx !== -1,
      `${scenario}: SpreadsheetApp.flush() must run after deleteRows/setValues and before Sheets.Spreadsheets.Values.get (timeline: ${JSON.stringify(timeline)})`
    );

    // Verify stored boundary fingerprint matches the post-prune row 3 (freshTs2, game_end)
    const wmMeta = JSON.parse(env.propsStore.DAILY_BENCHMARK_ROLLUP_WATERMARK_V1);
    assert.strictEqual(wmMeta.lastProcessedRow, 3);
    assert.strictEqual(wmMeta.boundaryTimestamp, freshTs2);
    assert.strictEqual(wmMeta.boundaryEventName, 'game_end');

    // Next incremental rollup with 1 new event must stay incremental (no false mismatch!)
    const newerTs = new Date(nowMs).toISOString();
    eventsSheet.appendRawRow(
      makeEventRow({
        ts: newerTs,
        gameId: 'club_connect',
        puzzleNum: 51,
        score: 6,
        maxScore: 6,
        won: true,
        outcome: 'win',
        solveTimeSec: 42,
      })
    );
    committedServerRows = eventsSheet.getRows();
    const incRes = env.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(
      incRes.incremental,
      true,
      `${scenario}: post-prune rollup must stay incremental without boundary mismatch`
    );
    assert.strictEqual(incRes.watermark, 4);
  }

  console.log(
    '  ✓ pruneEventsRetentionTab_ flushes SpreadsheetApp after deleteRows/setValues and before Sheets.Spreadsheets.Values.get boundary read'
  );
}

// ── Test 11: Non-incremental runDailyBenchmarkRollup preserves historical benchmarks older than 30 days ──
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const freshTs1 = new Date(nowMs - 5 * DAY_MS).toISOString();
  const freshTs2 = new Date(nowMs - 2 * DAY_MS).toISOString();
  const freshTs3 = new Date(nowMs - 1 * DAY_MS).toISOString();

  const benchmarkHeaders = [
    'Game ID',
    'Puzzle Number',
    'Sample Count',
    'Win Count',
    'Partial Count',
    'Loss Count',
    'Score Sum',
    'Max Score',
    'Solve Time Sum',
    'Solve Time Count',
    'Score Histogram JSON',
    'Slot Picks JSON',
    'Updated At',
  ];

  const historicalRow1 = [
    'passport_fc',
    10,
    42,
    30,
    7,
    5,
    210,
    6,
    1800,
    40,
    '{"6":30,"4":7,"0":5}',
    '{}',
    '2026-04-15T00:00:00.000Z',
  ];
  const historicalRow2 = [
    'top_scorers',
    12,
    19,
    11,
    3,
    5,
    130,
    10,
    950,
    18,
    '{"10":11}',
    '{}',
    '2026-04-20T00:00:00.000Z',
  ];
  const staleRecentRow = [
    'passport_fc',
    50,
    1,
    1,
    0,
    0,
    6,
    6,
    40,
    1,
    '{"6":1}',
    '{}',
    '2026-06-10T00:00:00.000Z',
  ];

  const env = createGasEnv({
    initialSheets: {
      Events: [
        makeEventsHeader(),
        makeEventRow({
          ts: freshTs1,
          gameId: 'passport_fc',
          puzzleNum: 50,
          score: 6,
          maxScore: 6,
          won: true,
          outcome: 'win',
          solveTimeSec: 40,
        }),
        makeEventRow({
          ts: freshTs2,
          gameId: 'passport_fc',
          puzzleNum: 50,
          score: 4,
          maxScore: 6,
          won: false,
          outcome: 'partial',
          solveTimeSec: 60,
        }),
        makeEventRow({
          ts: freshTs3,
          gameId: 'club_connect',
          puzzleNum: 51,
          score: 5,
          maxScore: 6,
          won: true,
          outcome: 'win',
          solveTimeSec: 35,
        }),
      ],
      Daily_Puzzle_Benchmarks: [benchmarkHeaders, historicalRow1, historicalRow2, staleRecentRow],
    },
    // Intentionally omit watermark to force a non-incremental full-scan fallback
  });

  const benchSheet = env.sheetsMap.get('Daily_Puzzle_Benchmarks');
  let getDataRangeCalls = 0;
  benchSheet.getDataRange = () => {
    getDataRangeCalls++;
    throw new Error('getDataRange() must not be called on Daily_Puzzle_Benchmarks');
  };

  const fallbackRes = env.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(
    fallbackRes.incremental,
    false,
    'Missing watermark must trigger full-scan fallback'
  );
  assert.strictEqual(
    getDataRangeCalls,
    0,
    'Full-scan preserve path must never call getDataRange()'
  );
  assert.strictEqual(
    benchSheet.getDeleteRowsCalls().length,
    0,
    'Non-incremental fallback must never delete historical benchmark rows'
  );
  assert.strictEqual(fallbackRes.updatedRows, 1, 'Expected 1 existing recent row updated in place');
  assert.strictEqual(fallbackRes.appendedRows, 1, 'Expected 1 new recent row appended');
  assert.strictEqual(
    fallbackRes.puzzleCount,
    4,
    'Expected 2 historical + 1 updated + 1 appended = 4 rows'
  );

  const rowsAfter = benchSheet.getRows();
  assert.strictEqual(rowsAfter.length, 5, 'Header + 4 puzzle rows expected');
  assert.deepStrictEqual(
    rowsAfter[1],
    historicalRow1,
    'Historical passport_fc #10 row older than 30 days must remain untouched'
  );
  assert.deepStrictEqual(
    rowsAfter[2],
    historicalRow2,
    'Historical top_scorers #12 row older than 30 days must remain untouched'
  );
  // Row 3 (passport_fc #50) must be recomputed from retained Events (2 plays, NOT merged to 3!)
  assert.strictEqual(rowsAfter[3][0], 'passport_fc');
  assert.strictEqual(Number(rowsAfter[3][1]), 50);
  assert.strictEqual(
    Number(rowsAfter[3][2]),
    2,
    'Retained puzzle must be recomputed accurately without double counting'
  );
  assert.strictEqual(
    Number(rowsAfter[3][6]),
    10,
    'Score sum for retained puzzle must be 6 + 4 = 10'
  );
  // Row 4 (club_connect #51) must be appended
  assert.strictEqual(rowsAfter[4][0], 'club_connect');
  assert.strictEqual(Number(rowsAfter[4][1]), 51);
  assert.strictEqual(Number(rowsAfter[4][2]), 1);

  // Explicit opt-in destructiveReplace: true still allows operators to intentionally wipe/replace the table
  const wipeRes = env.sandbox.rebuildDailyBenchmarksFull({ destructiveReplace: true });
  assert.strictEqual(wipeRes.incremental, false);
  assert.strictEqual(
    wipeRes.puzzleCount,
    2,
    'destructiveReplace: true must replace table with only retained Events puzzles'
  );
  assert.strictEqual(
    benchSheet.getRows().length,
    3,
    'Header + 2 retained puzzles after destructiveReplace'
  );

  console.log(
    '  ✓ Non-incremental runDailyBenchmarkRollup preserves historical >30d benchmarks while updating/appending retained puzzles (and supports opt-in destructiveReplace)'
  );
}

// ── Test 12: cleanupSyntheticTestSheetRows sets/clears write freeze and shifts outreach watermark ──
{
  const headers = makeEventsHeader().concat(['URL', 'Visitor ID', 'Extra Details']);
  const makeExtendedRow = (opts, url, visitorId = 'v1', extra = '') =>
    makeEventRow(opts).concat([url, visitorId, extra]);

  const initialEvents = [
    headers,
    makeExtendedRow(
      {
        ts: '2026-12-20T10:00:00.000Z',
        eventName: 'page_view',
        urlSource: 'panenka',
        utmMedium: 'outreach_email',
        utmCampaign: 'winter',
        utmContent: 'cta1',
      },
      'https://playmaker.best/'
    ),
    makeExtendedRow(
      {
        ts: '2026-12-20T10:05:00.000Z',
        eventName: 'open_challenge_sync_failed',
      },
      'https://playmaker.best/?oc=oc_err_ci_123',
      'v_ci'
    ),
    makeExtendedRow(
      {
        ts: '2026-12-20T10:06:00.000Z',
        eventName: 'open_challenge_sync_failed',
      },
      'http://localhost:8000/games/top_transfers.html',
      'v_local'
    ),
  ];

  const env = createGasEnv({
    initialSheets: { Events: initialEvents },
    enableSheetsV4: true,
  });

  // Establish outreach rollup watermark at row 4
  const run1 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run1.watermark, 4);
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '4');
  assert.ok(
    env.propsStore.OUTREACH_ROLLUP_WATERMARK_V1,
    'Outreach watermark metadata must be saved'
  );

  // Observe maintenance write-freeze during cleanupSyntheticTestSheetRowsApply
  let freezeActiveDuringDelete = false;
  const evSheet = env.sheetsMap.get('Events');
  const origDeleteRows = evSheet.deleteRows.bind(evSheet);
  evSheet.deleteRows = (rowPos, howMany) => {
    freezeActiveDuringDelete = env.sandbox.isEventsMaintenanceWriteFreezeActive_();
    return origDeleteRows(rowPos, howMany);
  };

  const cleanupRes = env.sandbox.cleanupSyntheticTestSheetRowsApply();
  assert.strictEqual(cleanupRes.status, 'success');
  assert.strictEqual(cleanupRes.events.deleted, 2);
  assert.strictEqual(cleanupRes.events.outreachWatermark, 2);
  assert.strictEqual(cleanupRes.events.outreachWatermarkShiftedBy, 2);
  assert.strictEqual(
    freezeActiveDuringDelete,
    true,
    'Maintenance write freeze must be active while cleanupSyntheticTestSheetRows deletes rows'
  );
  assert.strictEqual(
    env.sandbox.isEventsMaintenanceWriteFreezeActive_(),
    false,
    'Maintenance write freeze must be cleared in finally after cleanup'
  );
  assert.strictEqual(
    env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK,
    '2',
    'OUTREACH_ROLLUP_EVENTS_WATERMARK must shift from 4 to 2 when 2 rows at/before watermark are deleted'
  );
  const shiftedMeta = JSON.parse(env.propsStore.OUTREACH_ROLLUP_WATERMARK_V1);
  assert.strictEqual(shiftedMeta.lastProcessedRow, 2);
  assert.strictEqual(shiftedMeta.boundaryTimestamp, '2026-12-20T10:00:00.000Z');
  assert.strictEqual(shiftedMeta.boundaryEventName, 'page_view');

  // Append a new real outreach row at row 3 (which is < old watermark 4!)
  evSheet.appendRawRow(
    makeExtendedRow(
      {
        ts: '2026-12-21T12:00:00.000Z',
        eventName: 'game_start',
        urlSource: 'panenka',
        utmMedium: 'outreach_email',
        utmCampaign: 'winter',
        utmContent: 'cta1',
      },
      'https://playmaker.best/games/top_transfers.html'
    )
  );

  // Next rollup must stay incremental (starting at row 3) and pick up the new real row without skipping it
  const rollupCheck = env.sandbox.computeOutreachAttributionRollup(env.doc);
  assert.strictEqual(
    rollupCheck.incremental,
    true,
    'Post-cleanup outreach rollup must stay in incremental mode after watermark shift'
  );
  assert.strictEqual(rollupCheck.eventsStartRow, 3);
  const run2 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run2.watermark, 3);
  assert.strictEqual(run2.totals.consented_visits, 1);
  assert.strictEqual(
    run2.totals.game_starts,
    1,
    'Newly arrived real Events row at row 3 must not be skipped after synthetic cleanup'
  );

  console.log(
    '  ✓ cleanupSyntheticTestSheetRows activates/clears write freeze and shifts outreach watermark so incremental rollups never skip new real rows'
  );
}

// ── Test 13: computeOutreachAttributionRollup falls back to full scan on boundary-row fingerprint mismatch ──
{
  const headers = makeEventsHeader();
  const initialEvents = [
    headers,
    makeEventRow({
      ts: '2026-12-20T10:00:00.000Z',
      eventName: 'page_view',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter',
      utmContent: 'cta1',
    }),
    makeEventRow({
      ts: '2026-12-20T10:05:00.000Z',
      eventName: 'game_start',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter',
      utmContent: 'cta1',
    }),
    makeEventRow({
      ts: '2026-12-20T10:10:00.000Z',
      eventName: 'page_view',
      urlSource: 'the_athletic',
      utmMedium: 'outreach_email',
      utmCampaign: 'en_push',
      utmContent: 'hero',
    }),
  ];

  const env = createGasEnv({
    initialSheets: { Events: initialEvents },
    enableSheetsV4: false,
  });

  const run1 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run1.watermark, 4);
  const meta1 = JSON.parse(env.propsStore.OUTREACH_ROLLUP_WATERMARK_V1);
  assert.strictEqual(meta1.lastProcessedRow, 4);
  assert.strictEqual(meta1.boundaryTimestamp, '2026-12-20T10:10:00.000Z');
  assert.strictEqual(meta1.boundaryEventName, 'page_view');

  // Simulate out-of-band deletion of row 2 followed by arrival of a new real row at row 4
  // WITHOUT resetting OUTREACH_ROLLUP_EVENTS_WATERMARK (watermark still says 4, eventsLastRow is still 4!)
  const evSheet = env.sheetsMap.get('Events');
  evSheet.deleteRows(2, 1); // deletes row 2 (panenka page_view); rows 3 & 4 shift up to 2 & 3
  evSheet.appendRawRow(
    makeEventRow({
      ts: '2026-12-22T09:00:00.000Z',
      eventName: 'press_kit_download',
      urlSource: 'panenka',
      utmMedium: 'outreach_email',
      utmCampaign: 'winter',
      utmContent: 'cta1',
    })
  );

  // Row 4 now has timestamp '2026-12-22T09:00:00.000Z' / 'press_kit_download', mismatching meta1!
  const rollupCheck = env.sandbox.computeOutreachAttributionRollup(env.doc);
  assert.strictEqual(
    rollupCheck.incremental,
    false,
    'Boundary fingerprint mismatch must force full scan (incremental: false)'
  );
  assert.strictEqual(rollupCheck.eventsStartRow, 2);
  assert.strictEqual(
    rollupCheck.totals.press_kit_downloads,
    1,
    'Full scan fallback must capture the new row at row 4 instead of skipping it'
  );
  assert.strictEqual(rollupCheck.totals.consented_visits, 1);
  assert.strictEqual(rollupCheck.totals.game_starts, 1);

  // Persisting via runOutreachAttributionRollup updates the watermark metadata to the new row 4 fingerprint
  const run2 = env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(run2.totals.press_kit_downloads, 1);
  const meta2 = JSON.parse(env.propsStore.OUTREACH_ROLLUP_WATERMARK_V1);
  assert.strictEqual(meta2.lastProcessedRow, 4);
  assert.strictEqual(meta2.boundaryTimestamp, '2026-12-22T09:00:00.000Z');
  assert.strictEqual(meta2.boundaryEventName, 'press_kit_download');

  console.log(
    '  ✓ computeOutreachAttributionRollup falls back to full scan when boundary row fingerprint mismatches'
  );
}

// ── Test 14: Generalized per-sheet write-freeze isolation, TTL cap, aliases & tryAppendRowsViaSheetsV4_ bypass ──
{
  const env = createGasEnv({
    initialSheets: {
      Events: [makeEventsHeader()],
      Feedback: [['Timestamp', 'Category', 'Message', 'URL']],
      Outreach_Referrals: [
        [
          'UTC Date',
          'UTM Source',
          'UTM Medium',
          'UTM Campaign',
          'UTM Content',
          'Locale',
          'Path',
          'Landings',
          'Last Updated',
        ],
      ],
    },
    enableSheetsV4: true,
  });

  // Persist spreadsheet ID and warm header caches so v4 append is eligible
  env.propsStore.SHEET_SPREADSHEET_ID = 'spreadsheet-retention-test';
  const v4AppendCalls = [];
  env.sandbox.Sheets.Spreadsheets.Values.append = (body, spreadsheetId, range) => {
    v4AppendCalls.push({ range, rows: body.values });
    return { updates: { updatedRows: body.values.length } };
  };

  const tabConfigs = [
    {
      name: 'Events',
      headerConfig: {
        cacheKey: 'sheet_headers_v17_events',
        minCachedLength: 2,
      },
      headers: makeEventsHeader(),
      sampleRow: () => makeEventRow({ ts: '2026-12-20T10:00:00.000Z' }),
    },
    {
      name: 'Feedback',
      headerConfig: {
        cacheKey: 'sheet_headers_v1_feedback',
        minCachedLength: 3,
      },
      headers: ['Timestamp', 'Category', 'Message', 'URL'],
      sampleRow: () => ['2026-12-20T10:00:00.000Z', 'bug', 'test msg', 'https://playmaker.best/'],
    },
    {
      name: 'Outreach_Referrals',
      headerConfig: {
        cacheKey: 'sheet_headers_v2_outreach_referrals',
        minCachedLength: 3,
      },
      headers: [
        'UTC Date',
        'UTM Source',
        'UTM Medium',
        'UTM Campaign',
        'UTM Content',
        'Locale',
        'Path',
        'Landings',
        'Last Updated',
        'First Seen',
      ],
      sampleRow: () => [
        '2026-12-20',
        'panenka',
        'outreach_email',
        'winter',
        'cta1',
        'en',
        '/',
        1,
        '2026-12-20T10:00:00.000Z',
        '2026-12-20T10:00:00.000Z',
      ],
    },
  ];

  for (const cfg of tabConfigs) {
    env.cacheStore[cfg.headerConfig.cacheKey] = JSON.stringify(cfg.headers);
  }

  // Verify cache key normalization and legacy Events compatibility
  assert.strictEqual(
    env.sandbox.getSheetMaintenanceWriteFreezeCacheKey_('Events'),
    'events_maintenance_write_freeze_v1'
  );
  assert.strictEqual(
    env.sandbox.getSheetMaintenanceWriteFreezeCacheKey_('Feedback'),
    'feedback_maintenance_write_freeze_v1'
  );
  assert.strictEqual(
    env.sandbox.getSheetMaintenanceWriteFreezeCacheKey_('VAR Reviews'),
    'var_reviews_maintenance_write_freeze_v1'
  );
  assert.strictEqual(
    env.sandbox.getSheetMaintenanceWriteFreezeCacheKey_('Outreach_Referrals'),
    'outreach_referrals_maintenance_write_freeze_v1'
  );

  // Verify 360-second TTL upper bound and Events backwards-compatible alias interoperability
  env.sandbox.setSheetMaintenanceWriteFreeze_('Events', 'ttl_cap_test', 9999);
  assert.strictEqual(env.sandbox.isEventsMaintenanceWriteFreezeActive_(), true);
  assert.strictEqual(env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'), true);
  const evFreezePayload = JSON.parse(env.cacheStore.events_maintenance_write_freeze_v1);
  assert.strictEqual(
    evFreezePayload.expiresAtMs - evFreezePayload.startedAtMs,
    360 * 1000,
    'TTL must be bounded to 360 seconds'
  );
  env.sandbox.clearEventsMaintenanceWriteFreeze_();
  assert.strictEqual(env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'), false);

  // Verify per-sheet isolation and tryAppendRowsViaSheetsV4_ bypass for each tab
  for (const target of tabConfigs) {
    v4AppendCalls.length = 0;
    env.sandbox.setSheetMaintenanceWriteFreeze_(target.name, 'unit_test_freeze', 360);

    for (const candidate of tabConfigs) {
      const res = env.sandbox.tryAppendRowsViaSheetsV4_(
        candidate.name,
        candidate.headerConfig,
        () => [candidate.sampleRow()],
        'unit_test'
      );
      if (candidate.name === target.name) {
        assert.strictEqual(
          res.ok,
          false,
          `${candidate.name} must bypass Sheets v4 while its freeze is active`
        );
        assert.strictEqual(res.written, 0);
      } else {
        assert.strictEqual(
          res.ok,
          true,
          `${candidate.name} must remain unblocked while only ${target.name} is frozen`
        );
        assert.strictEqual(res.written, 1);
      }
    }
    assert.strictEqual(
      v4AppendCalls.some((c) => c.range.includes(`'${target.name}'`)),
      false,
      `Sheets.Spreadsheets.Values.append must not be called for frozen tab ${target.name}`
    );

    env.sandbox.clearSheetMaintenanceWriteFreeze_(target.name);
    const afterClear = env.sandbox.tryAppendRowsViaSheetsV4_(
      target.name,
      target.headerConfig,
      () => [target.sampleRow()],
      'unit_test'
    );
    assert.strictEqual(
      afterClear.ok,
      true,
      `${target.name} must resume Sheets v4 append once freeze is cleared`
    );
  }

  console.log(
    '  ✓ Per-sheet write-freeze isolates Events, Feedback, VAR Reviews, and Outreach_Referrals with 360s TTL cap and v4 bypass'
  );
}

// ── Test 15: handleVarCheck bypasses Sheets v4 append during VAR Reviews write-freeze and uses DocumentLock fallback ──
{
  const varHeaders = [
    'Timestamp',
    'Visitor ID',
    'Session ID',
    'Game ID',
    'Puzzle #',
    'Puzzle ID',
    'Theme',
    'Guess',
    'Context',
    'Verdict',
    'Reason',
    'Confidence',
    'Model Used',
    'Attempt Count',
    'Latency (ms)',
    'Cache Hit',
    'Rate Limited',
    'Fallback Used',
    'Error Details',
    'Prompt Version',
    'Locale',
    'Client Player ID',
    'Canonical Player ID',
    'Step Number',
  ];

  const env = createGasEnv({
    initialSheets: {
      'VAR Reviews': [varHeaders],
    },
    initialProperties: {
      SHEET_SPREADSHEET_ID: 'spreadsheet-retention-test',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    enableSheetsV4: true,
  });

  // Warm VAR Reviews header cache so v4 fast path would otherwise execute
  env.cacheStore.sheet_headers_v1_var_reviews = JSON.stringify(varHeaders);

  let v4GetCalls = 0;
  let v4AppendCalls = 0;
  env.sandbox.Sheets.Spreadsheets.Values.get = () => {
    v4GetCalls += 1;
    return { values: [varHeaders] };
  };
  env.sandbox.Sheets.Spreadsheets.Values.append = () => {
    v4AppendCalls += 1;
    return { updates: { updatedRows: 1 } };
  };

  let docLockAcquires = 0;
  let docLockHeldDuringAppend = false;
  let docLockHeld = false;
  env.sandbox.LockService.getDocumentLock = () => ({
    tryLock: () => {
      docLockAcquires += 1;
      docLockHeld = true;
      return true;
    },
    releaseLock: () => {
      docLockHeld = false;
    },
  });
  const varSheet = env.sheetsMap.get('VAR Reviews');
  const origAppendRow = varSheet.appendRow.bind(varSheet);
  varSheet.appendRow = (row) => {
    docLockHeldDuringAppend = docLockHeld;
    return origAppendRow(row);
  };

  env.sandbox.UrlFetchApp = {
    fetch: () => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      accepted: false,
                      reason: 'Did not meet transfer cutoff.',
                      confidence: 'high',
                    }),
                  },
                ],
              },
            },
          ],
        }),
    }),
  };

  // Activate VAR Reviews write-freeze -> handleVarCheck must skip Sheets v4 and use DocumentLock fallback
  env.sandbox.setSheetMaintenanceWriteFreeze_('VAR Reviews', 'var_prune_test', 360);
  const frozenResp = JSON.parse(
    env.sandbox
      .handleVarCheck({
        type: 'var_check',
        visitorId: 'visitor-freeze-1',
        sessionId: 'session-freeze-1',
        gameId: 'top_transfers',
        puzzleNum: 10,
        puzzleId: '10',
        theme: 'Real Madrid',
        guess: 'Eden Hazard',
        context: 'Club mode. Cutoff: €30M',
      })
      .getContent()
  );
  assert.strictEqual(frozenResp.accepted, false);
  assert.strictEqual(
    v4AppendCalls,
    0,
    'handleVarCheck must skip Sheets.Spreadsheets.Values.append while VAR Reviews freeze is active'
  );
  assert.strictEqual(
    v4GetCalls,
    0,
    'handleVarCheck must skip Sheets.Spreadsheets.Values.get while VAR Reviews freeze is active'
  );
  assert.strictEqual(
    docLockAcquires,
    1,
    'handleVarCheck must fall back to DocumentLock while VAR Reviews freeze is active'
  );
  assert.strictEqual(
    docLockHeldDuringAppend,
    true,
    'VAR Reviews fallback appendRow must execute under DocumentLock'
  );
  assert.strictEqual(
    varSheet.getRows().length,
    2,
    'VAR Reviews row must be persisted via DocumentLock fallback'
  );

  // Clear VAR Reviews write-freeze -> next handleVarCheck resumes lock-free Sheets v4 append
  env.sandbox.clearSheetMaintenanceWriteFreeze_('VAR Reviews');
  const unfrozenResp = JSON.parse(
    env.sandbox
      .handleVarCheck({
        type: 'var_check',
        visitorId: 'visitor-freeze-2',
        sessionId: 'session-freeze-2',
        gameId: 'top_transfers',
        puzzleNum: 11,
        puzzleId: '11',
        theme: 'Barcelona',
        guess: 'Ousmane Dembele',
        context: 'Club mode. Cutoff: €50M',
      })
      .getContent()
  );
  assert.strictEqual(unfrozenResp.accepted, false);
  assert.strictEqual(
    v4AppendCalls,
    1,
    'handleVarCheck must resume lock-free Sheets v4 append once VAR Reviews freeze is cleared'
  );
  assert.strictEqual(
    docLockAcquires,
    1,
    'Unfrozen handleVarCheck must not acquire DocumentLock for VAR Reviews append'
  );

  console.log(
    '  ✓ handleVarCheck skips Sheets v4 append during VAR Reviews write-freeze and falls back to DocumentLock'
  );
}

// ── Test 16: pruneEventsRetentionTab_ holds write-freeze across drain, snapshot, compaction, watermark shift & flush, and clears in finally ──
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const expiredTs1 = new Date(nowMs - 45 * DAY_MS).toISOString();
  const expiredTs2 = new Date(nowMs - 40 * DAY_MS).toISOString();
  const freshTs1 = new Date(nowMs - 5 * DAY_MS).toISOString();
  const freshTs2 = new Date(nowMs - 2 * DAY_MS).toISOString();

  const headers = makeEventsHeader();
  const env = createGasEnv({
    initialSheets: {
      Events: [
        headers,
        makeEventRow({ ts: expiredTs1, gameId: 'passport_fc', puzzleNum: 10 }),
        makeEventRow({ ts: freshTs1, gameId: 'passport_fc', puzzleNum: 50 }),
        makeEventRow({ ts: expiredTs2, gameId: 'passport_fc', puzzleNum: 11 }),
        makeEventRow({ ts: freshTs2, gameId: 'passport_fc', puzzleNum: 50 }),
      ],
    },
    initialProperties: {
      SHEET_SPREADSHEET_ID: 'spreadsheet-retention-test',
    },
    enableSheetsV4: true,
  });

  // Establish both watermarks at row 5
  env.sandbox.runDailyBenchmarkRollup();
  env.sandbox.runOutreachAttributionRollup();
  assert.strictEqual(env.propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '5');
  assert.strictEqual(env.propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '5');

  env.cacheStore.sheet_headers_v17_events = JSON.stringify(headers);
  let v4AppendCalls = 0;
  env.sandbox.Sheets.Spreadsheets.Values.append = () => {
    v4AppendCalls += 1;
    return { updates: { updatedRows: 1 } };
  };

  const timeline = [];
  let concurrentV4ResultDuringDelete = null;
  let sleepCalls = [];
  env.sandbox.Utilities.sleep = (ms) => {
    sleepCalls.push(ms);
    timeline.push({
      op: 'sleep',
      ms,
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
    });
  };
  const origFlush = env.sandbox.SpreadsheetApp.flush;
  env.sandbox.SpreadsheetApp.flush = () => {
    timeline.push({
      op: 'flush',
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
    });
    return origFlush();
  };
  const evSheet = env.sheetsMap.get('Events');
  const origGetRange = evSheet.getRange.bind(evSheet);
  evSheet.getRange = (...args) => {
    const r = origGetRange(...args);
    const origGetVals = r.getValues.bind(r);
    const origSetVals = r.setValues.bind(r);
    r.getValues = () => {
      timeline.push({
        op: 'getValues',
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
      });
      return origGetVals();
    };
    r.setValues = (vals) => {
      timeline.push({
        op: 'setValues',
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
      });
      return origSetVals(vals);
    };
    return r;
  };
  const origDeleteRows = evSheet.deleteRows.bind(evSheet);
  evSheet.deleteRows = (rowPos, howMany) => {
    timeline.push({
      op: 'deleteRows',
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
    });
    // Simulate a concurrent live append attempting Sheets v4 during compaction
    concurrentV4ResultDuringDelete = env.sandbox.tryAppendRowsViaSheetsV4_(
      'Events',
      { cacheKey: 'sheet_headers_v17_events', minCachedLength: 2 },
      () => [makeEventRow({ ts: new Date(nowMs).toISOString(), gameId: 'club_connect' })],
      'concurrent_live_append'
    );
    return origDeleteRows(rowPos, howMany);
  };
  let lockReleasedWhileFrozen = null;
  env.sandbox.LockService.getDocumentLock = () => ({
    tryLock: () => true,
    releaseLock: () => {
      lockReleasedWhileFrozen = env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events');
      timeline.push({ op: 'releaseLock', freezeActive: lockReleasedWhileFrozen });
    },
  });

  const pruneRes = env.sandbox.pruneEventsRetentionTab_(env.doc, nowMs, null);
  assert.strictEqual(pruneRes.prunedRows, 2);
  assert.strictEqual(pruneRes.benchmarkWatermark, 3);
  assert.strictEqual(pruneRes.outreachWatermark, 3);
  assert.strictEqual(
    concurrentV4ResultDuringDelete.ok,
    false,
    'Concurrent Events v4 append during prune must return { ok: false, written: 0 }'
  );
  assert.strictEqual(v4AppendCalls, 0);
  assert.strictEqual(sleepCalls.length, 1, 'Drain pause must execute once before snapshot read');
  assert.ok(
    sleepCalls[0] >= 500 && sleepCalls[0] <= 1500,
    `Drain pause must be within 500-1500ms, got ${sleepCalls[0]}`
  );
  assert.strictEqual(timeline[0].op, 'sleep', 'Drain sleep must run before snapshot reads');
  assert.strictEqual(timeline[0].freezeActive, true, 'Freeze must be active during drain sleep');
  const deleteIdx = timeline.map((e) => e.op).lastIndexOf('deleteRows');
  const releaseIdx = timeline.map((e) => e.op).indexOf('releaseLock');
  const frozenFlushIdx = timeline.findIndex(
    (e, idx) => e.op === 'flush' && idx > deleteIdx && idx < releaseIdx && e.freezeActive === true
  );
  assert.ok(
    frozenFlushIdx !== -1,
    `Expected safeSpreadsheetFlush_ after deleteRows while Events write-freeze is active (timeline: ${JSON.stringify(timeline)})`
  );
  for (let i = 0; i <= frozenFlushIdx; i++) {
    assert.strictEqual(
      timeline[i].freezeActive,
      true,
      `Events write-freeze must remain active during ${timeline[i].op} (index ${i})`
    );
  }
  assert.strictEqual(
    lockReleasedWhileFrozen,
    false,
    'Events write-freeze must be cleared before DocumentLock release'
  );
  assert.strictEqual(env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'), false);

  // Queued live append arrives after maintenance lock release -> watermark alignment stays exact
  evSheet.appendRow(
    makeEventRow({
      ts: new Date(nowMs).toISOString(),
      gameId: 'club_connect',
      puzzleNum: 51,
      score: 6,
      maxScore: 6,
      won: true,
      outcome: 'win',
    })
  );
  assert.strictEqual(evSheet.getRows().length, 4, 'Zero dropped rows: header + 2 fresh + 1 live');
  const nextBench = env.sandbox.runDailyBenchmarkRollup();
  assert.strictEqual(
    nextBench.incremental,
    true,
    'Post-prune incremental benchmark rollup must stay aligned without mismatch'
  );
  assert.strictEqual(nextBench.watermark, 4);

  // Exception path: throwing during deleteRows must still clear write-freeze in finally
  evSheet.appendRow(makeEventRow({ ts: expiredTs1, gameId: 'passport_fc', puzzleNum: 9 }));
  env.sandbox.runDailyBenchmarkRollup();
  env.sandbox.runOutreachAttributionRollup();
  evSheet.deleteRows = () => {
    assert.strictEqual(env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'), true);
    throw new Error('simulated_events_delete_failure');
  };
  assert.throws(
    () => env.sandbox.pruneEventsRetentionTab_(env.doc, nowMs, null),
    /simulated_events_delete_failure/
  );
  assert.strictEqual(
    env.sandbox.isSheetMaintenanceWriteFreezeActive_('Events'),
    false,
    'Events write-freeze must be cleared in finally even when pruning throws'
  );

  console.log(
    '  ✓ pruneEventsRetentionTab_ holds write-freeze across drain/read/compact/shift/flush and clears in finally'
  );
}

// ── Test 17: pruneSimpleTimestampRetentionTab_ holds per-sheet freeze for Feedback & VAR Reviews and clears in finally ──
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const oldTs = new Date(nowMs - 200 * DAY_MS).toISOString();
  const freshTs = new Date(nowMs - 2 * DAY_MS).toISOString();

  for (const tabSpec of [
    {
      tabName: 'Feedback',
      propKey: 'FEEDBACK_RETENTION_TTL_DAYS',
      defaultTtl: 180,
      headers: ['Timestamp', 'Category', 'Message'],
      expiredRow: [oldTs, 'bug', 'old bug'],
      freshRow: [freshTs, 'idea', 'fresh idea'],
      liveRow: [new Date(nowMs).toISOString(), 'bug', 'live during maintenance'],
    },
    {
      tabName: 'VAR Reviews',
      propKey: 'VAR_REVIEWS_RETENTION_TTL_DAYS',
      defaultTtl: 90,
      headers: ['Timestamp', 'Visitor ID', 'Guess'],
      expiredRow: [oldTs, 'v-old', 'Old Guess'],
      freshRow: [freshTs, 'v-fresh', 'Fresh Guess'],
      liveRow: [new Date(nowMs).toISOString(), 'v-live', 'Live Guess'],
    },
  ]) {
    const env = createGasEnv({
      initialSheets: {
        [tabSpec.tabName]: [tabSpec.headers, tabSpec.expiredRow, tabSpec.freshRow],
      },
      initialProperties: {
        SHEET_SPREADSHEET_ID: 'spreadsheet-retention-test',
      },
      enableSheetsV4: true,
    });

    const headerCacheKey =
      tabSpec.tabName === 'Feedback' ? 'sheet_headers_v1_feedback' : 'sheet_headers_v1_var_reviews';
    env.cacheStore[headerCacheKey] = JSON.stringify(tabSpec.headers);
    let v4AppendCalls = 0;
    env.sandbox.Sheets.Spreadsheets.Values.append = () => {
      v4AppendCalls += 1;
      return { updates: { updatedRows: 1 } };
    };

    const timeline = [];
    let concurrentBypassResult = null;
    env.sandbox.Utilities.sleep = (ms) => {
      timeline.push({
        op: 'sleep',
        ms,
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
      });
    };
    const origFlush = env.sandbox.SpreadsheetApp.flush;
    env.sandbox.SpreadsheetApp.flush = () => {
      timeline.push({
        op: 'flush',
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
      });
      return origFlush();
    };
    const sheet = env.sheetsMap.get(tabSpec.tabName);
    const origGetDataRange = sheet.getDataRange.bind(sheet);
    sheet.getDataRange = () => {
      const dr = origGetDataRange();
      return {
        getValues: () => {
          timeline.push({
            op: 'getDataRange',
            freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
          });
          return dr.getValues();
        },
      };
    };
    const origGetRange = sheet.getRange.bind(sheet);
    sheet.getRange = (...args) => {
      const r = origGetRange(...args);
      const origSetValues = r.setValues.bind(r);
      r.setValues = (vals) => {
        timeline.push({
          op: 'setValues',
          freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
        });
        return origSetValues(vals);
      };
      return r;
    };
    const origDeleteRows = sheet.deleteRows.bind(sheet);
    sheet.deleteRows = (rowPos, howMany) => {
      timeline.push({
        op: 'deleteRows',
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
      });
      concurrentBypassResult = env.sandbox.tryAppendRowsViaSheetsV4_(
        tabSpec.tabName,
        { cacheKey: headerCacheKey, minCachedLength: 1 },
        () => [tabSpec.liveRow],
        'concurrent_simple_prune'
      );
      return origDeleteRows(rowPos, howMany);
    };
    let freezeAtRelease = null;
    env.sandbox.LockService.getDocumentLock = () => ({
      tryLock: () => true,
      releaseLock: () => {
        freezeAtRelease = env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName);
        timeline.push({ op: 'releaseLock', freezeActive: freezeAtRelease });
      },
    });

    const res = env.sandbox.pruneSimpleTimestampRetentionTab_(
      env.doc,
      tabSpec.tabName,
      tabSpec.propKey,
      tabSpec.defaultTtl,
      nowMs,
      null
    );
    assert.strictEqual(res.prunedRows, 1);
    assert.strictEqual(res.remainingRows, 1);
    assert.strictEqual(concurrentBypassResult.ok, false);
    assert.strictEqual(v4AppendCalls, 0);
    const ops = timeline.map((e) => e.op);
    assert.deepStrictEqual(
      ops.slice(0, 5),
      ['sleep', 'getDataRange', 'setValues', 'deleteRows', 'flush'],
      `${tabSpec.tabName}: expected sleep -> snapshot -> setValues -> deleteRows -> flush order (got ${JSON.stringify(ops)})`
    );
    assert.strictEqual(ops[ops.length - 1], 'releaseLock');
    for (let i = 0; i < 5; i++) {
      assert.strictEqual(
        timeline[i].freezeActive,
        true,
        `${tabSpec.tabName}: write-freeze must be active during ${timeline[i].op}`
      );
    }
    assert.strictEqual(
      freezeAtRelease,
      false,
      `${tabSpec.tabName}: write-freeze must clear before DocumentLock release`
    );

    // Simulated exception during setValues must still clear per-sheet write-freeze in finally
    sheet.appendRow(tabSpec.expiredRow);
    sheet.getRange = (...args) => {
      const r = origGetRange(...args);
      r.setValues = () => {
        assert.strictEqual(env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName), true);
        throw new Error(`simulated_${tabSpec.tabName}_failure`);
      };
      return r;
    };
    assert.throws(
      () =>
        env.sandbox.pruneSimpleTimestampRetentionTab_(
          env.doc,
          tabSpec.tabName,
          tabSpec.propKey,
          tabSpec.defaultTtl,
          nowMs,
          null
        ),
      new RegExp(`simulated_${tabSpec.tabName}_failure`)
    );
    assert.strictEqual(
      env.sandbox.isSheetMaintenanceWriteFreezeActive_(tabSpec.tabName),
      false,
      `${tabSpec.tabName}: write-freeze must clear in finally on exception`
    );
  }

  console.log(
    '  ✓ pruneSimpleTimestampRetentionTab_ guards Feedback and VAR Reviews with drain/flush/finally cleanup'
  );
}

// ── Test 18: compactOutreachReferralsSheet_ guards Outreach_Referrals, drains in-flight appends, flushes & clears in finally ──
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
  const env = createGasEnv({
    initialSheets: {
      Outreach_Referrals: [
        refHeaders,
        [
          '2026-12-20',
          'panenka',
          'outreach_email',
          'winter',
          'cta1',
          'en',
          '/',
          2,
          '2026-12-20T10:00:00.000Z',
        ],
        [
          '2026-12-20',
          'panenka',
          'outreach_email',
          'winter',
          'cta1',
          'en',
          '/',
          3,
          '2026-12-20T11:00:00.000Z',
        ],
      ],
    },
    initialProperties: {
      SHEET_SPREADSHEET_ID: 'spreadsheet-retention-test',
    },
    enableSheetsV4: true,
  });

  env.cacheStore.sheet_headers_v2_outreach_referrals = JSON.stringify(refHeaders);
  let v4AppendCalls = 0;
  env.sandbox.Sheets.Spreadsheets.Values.append = () => {
    v4AppendCalls += 1;
    return { updates: { updatedRows: 1 } };
  };

  const refSheet = env.sheetsMap.get('Outreach_Referrals');
  const timeline = [];
  let concurrentBypassDuringCompact = null;

  // Simulate an in-flight v4 append landing during the drain pause (before getDataRange)
  env.sandbox.Utilities.sleep = (ms) => {
    timeline.push({
      op: 'sleep',
      ms,
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
    });
    refSheet.appendRawRow([
      '2026-12-20',
      'panenka',
      'outreach_email',
      'winter',
      'cta1',
      'en',
      '/',
      4,
      '2026-12-20T12:00:00.000Z',
    ]);
  };
  const origFlush = env.sandbox.SpreadsheetApp.flush;
  env.sandbox.SpreadsheetApp.flush = () => {
    timeline.push({
      op: 'flush',
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
    });
    return origFlush();
  };
  const origGetDataRange = refSheet.getDataRange.bind(refSheet);
  refSheet.getDataRange = () => {
    const dr = origGetDataRange();
    return {
      getValues: () => {
        timeline.push({
          op: 'getDataRange',
          freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
        });
        return dr.getValues();
      },
    };
  };
  const origGetRange = refSheet.getRange.bind(refSheet);
  refSheet.getRange = (...args) => {
    const r = origGetRange(...args);
    const origSetValues = r.setValues.bind(r);
    r.setValues = (vals) => {
      timeline.push({
        op: 'setValues',
        freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
      });
      return origSetValues(vals);
    };
    return r;
  };
  const origDeleteRows = refSheet.deleteRows.bind(refSheet);
  refSheet.deleteRows = (rowPos, howMany) => {
    timeline.push({
      op: 'deleteRows',
      freezeActive: env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
    });
    concurrentBypassDuringCompact = env.sandbox.tryAppendRowsViaSheetsV4_(
      'Outreach_Referrals',
      {
        cacheKey: 'sheet_headers_v2_outreach_referrals',
        minCachedLength: 3,
      },
      () => [
        [
          '2026-12-20',
          'panenka',
          'outreach_email',
          'winter',
          'cta1',
          'en',
          '/',
          1,
          '2026-12-20T12:05:00.000Z',
        ],
      ],
      'concurrent_outreach_compact'
    );
    return origDeleteRows(rowPos, howMany);
  };

  const compactRes = env.sandbox.compactOutreachReferralsSheet_(env.doc, 'UTC');
  assert.strictEqual(compactRes.compacted, true);
  assert.strictEqual(compactRes.rowsBefore, 3);
  assert.strictEqual(compactRes.rowsAfter, 1);
  assert.strictEqual(compactRes.rowsRemoved, 2);
  assert.strictEqual(concurrentBypassDuringCompact.ok, false);
  assert.strictEqual(v4AppendCalls, 0);
  assert.deepStrictEqual(
    timeline.map((e) => e.op),
    ['sleep', 'getDataRange', 'setValues', 'deleteRows', 'flush']
  );
  for (const entry of timeline) {
    assert.strictEqual(
      entry.freezeActive,
      true,
      `Outreach_Referrals write-freeze must be active during ${entry.op}`
    );
  }
  assert.strictEqual(
    env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
    false,
    'Outreach_Referrals write-freeze must be cleared in finally after flush'
  );
  const rowsAfter = refSheet.getRows();
  assert.strictEqual(rowsAfter.length, 2);
  assert.strictEqual(
    rowsAfter[1][7],
    9,
    'In-flight landing arriving during drain pause must be summed (2 + 3 + 4 = 9) with zero loss'
  );
  assert.strictEqual(rowsAfter[1][8], '2026-12-20T12:00:00.000Z');

  // Exception path: throwing during deleteRows must still clear write-freeze in finally
  refSheet.appendRawRow([
    '2026-12-20',
    'panenka',
    'outreach_email',
    'winter',
    'cta1',
    'en',
    '/',
    1,
    '2026-12-20T12:10:00.000Z',
  ]);
  refSheet.deleteRows = () => {
    assert.strictEqual(
      env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
      true
    );
    throw new Error('simulated_outreach_compact_failure');
  };
  assert.throws(
    () => env.sandbox.compactOutreachReferralsSheet_(env.doc, 'UTC'),
    /simulated_outreach_compact_failure/
  );
  assert.strictEqual(
    env.sandbox.isSheetMaintenanceWriteFreezeActive_('Outreach_Referrals'),
    false,
    'Outreach_Referrals write-freeze must clear in finally on exception'
  );

  console.log(
    '  ✓ compactOutreachReferralsSheet_ guards Outreach_Referrals across drain/compact/flush and clears in finally'
  );
}

// ── Test 19: Retention pruners handle lock_timeout and gate onPruned strictly post-lock on completed non-zero prunes ──
{
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const oldTs = new Date(nowMs - 200 * DAY_MS).toISOString();
  const freshTs = new Date(nowMs - 2 * DAY_MS).toISOString();

  // 19a. lock_timeout across Events, simple timestamp, and status-aware pruners
  const lockTimeoutEnv = createGasEnv({
    initialSheets: {
      Events: [
        makeEventsHeader(),
        makeEventRow({ ts: oldTs, gameId: 'passport_fc', puzzleNum: 1 }),
      ],
      Feedback: [
        ['Timestamp', 'Category', 'Message'],
        [oldTs, 'bug', 'expired feedback'],
      ],
      'Puzzle Review': [
        ['Timestamp', 'Status', 'Applied Date'],
        [oldTs, 'Rejected', ''],
      ],
    },
    initialProperties: {
      BENCHMARK_ROLLUP_EVENTS_WATERMARK: '2',
      OUTREACH_ROLLUP_EVENTS_WATERMARK: '2',
    },
  });
  lockTimeoutEnv.sandbox.LockService.getDocumentLock = () => ({
    tryLock: () => false,
    releaseLock: () => {},
  });

  const eventsLockRes = lockTimeoutEnv.sandbox.pruneEventsRetentionTab_(
    lockTimeoutEnv.doc,
    nowMs,
    null
  );
  assert.strictEqual(eventsLockRes.tab, 'Events');
  assert.strictEqual(eventsLockRes.skipped, true);
  assert.strictEqual(eventsLockRes.partial, false);
  assert.strictEqual(eventsLockRes.reason, 'lock_timeout');
  assert.strictEqual(eventsLockRes.prunedRows, 0);
  assert.strictEqual(eventsLockRes.remainingRows, 1);
  assert.strictEqual(lockTimeoutEnv.sheetsMap.get('Events').getRows().length, 2);

  const feedbackLockRes = lockTimeoutEnv.sandbox.pruneSimpleTimestampRetentionTab_(
    lockTimeoutEnv.doc,
    'Feedback',
    'FEEDBACK_RETENTION_TTL_DAYS',
    180,
    nowMs,
    null
  );
  assert.strictEqual(feedbackLockRes.tab, 'Feedback');
  assert.strictEqual(feedbackLockRes.skipped, true);
  assert.strictEqual(feedbackLockRes.partial, false);
  assert.strictEqual(feedbackLockRes.reason, 'lock_timeout');
  assert.strictEqual(feedbackLockRes.prunedRows, 0);
  assert.strictEqual(feedbackLockRes.remainingRows, 1);
  assert.strictEqual(lockTimeoutEnv.sheetsMap.get('Feedback').getRows().length, 2);

  let onPrunedCallsOnLockTimeout = 0;
  const reviewLockRes = lockTimeoutEnv.sandbox.pruneStatusAwareRetentionTab_(
    lockTimeoutEnv.doc,
    {
      tabName: 'Puzzle Review',
      rejectedPropKey: 'PUZZLE_REVIEW_REJECTED_TTL_DAYS',
      defaultRejectedTtlDays: 90,
      approvedPropKey: 'PUZZLE_REVIEW_APPROVED_TTL_DAYS',
      defaultApprovedTtlDays: 90,
      approvedGraceMs: 0,
      statusHeaderNames: ['status (action)', 'status'],
      fallbackStatusCol: 1,
      fallbackAppliedCol: 2,
      fallbackNumCols: 3,
      onPruned: () => {
        onPrunedCallsOnLockTimeout += 1;
      },
    },
    nowMs,
    null
  );
  assert.strictEqual(reviewLockRes.tab, 'Puzzle Review');
  assert.strictEqual(reviewLockRes.skipped, true);
  assert.strictEqual(reviewLockRes.partial, false);
  assert.strictEqual(reviewLockRes.reason, 'lock_timeout');
  assert.strictEqual(reviewLockRes.prunedRows, 0);
  assert.strictEqual(reviewLockRes.remainingRows, 1);
  assert.strictEqual(onPrunedCallsOnLockTimeout, 0, 'onPruned must not fire on lock_timeout');
  assert.strictEqual(lockTimeoutEnv.sheetsMap.get('Puzzle Review').getRows().length, 2);

  // 19b. onPruned does not fire on zero pruned rows, mid-loop timeout, or pre-write timeout,
  // and fires strictly after lock release on a completed non-zero prune
  const makeStatusConfig = (onPruned) => ({
    tabName: 'Puzzle Review',
    rejectedPropKey: 'PUZZLE_REVIEW_REJECTED_TTL_DAYS',
    defaultRejectedTtlDays: 90,
    approvedPropKey: 'PUZZLE_REVIEW_APPROVED_TTL_DAYS',
    defaultApprovedTtlDays: 90,
    approvedGraceMs: 0,
    statusHeaderNames: ['status (action)', 'status'],
    fallbackStatusCol: 1,
    fallbackAppliedCol: 2,
    fallbackNumCols: 3,
    onPruned,
  });

  // Zero pruned rows -> onPruned not called
  const zeroEnv = createGasEnv({
    initialSheets: {
      'Puzzle Review': [
        ['Timestamp', 'Status', 'Applied Date'],
        [freshTs, 'Rejected', ''],
        [oldTs, 'Pending', ''],
      ],
    },
  });
  let zeroOnPrunedCalls = 0;
  const zeroRes = zeroEnv.sandbox.pruneStatusAwareRetentionTab_(
    zeroEnv.doc,
    makeStatusConfig(() => {
      zeroOnPrunedCalls += 1;
    }),
    nowMs,
    null
  );
  assert.strictEqual(zeroRes.prunedRows, 0);
  assert.strictEqual(zeroRes.remainingRows, 2);
  assert.strictEqual(zeroRes.skipped, false);
  assert.strictEqual(zeroOnPrunedCalls, 0, 'onPruned must not fire when prunedRows === 0');

  // Mid-loop timeout (after counting first expired row, expire before second row) -> onPruned not called
  const midLoopEnv = createGasEnv({
    initialSheets: {
      'Puzzle Review': [
        ['Timestamp', 'Status', 'Applied Date'],
        [oldTs, 'Rejected', ''],
        [freshTs, 'Pending', ''],
      ],
    },
  });
  let midLoopChecks = 0;
  let midLoopOnPrunedCalls = 0;
  const midLoopTimer = {
    isExpired: () => {
      midLoopChecks += 1;
      // 1: pre-lock, 2: row 1 (expired), 3: row 2 -> expire mid-loop
      return midLoopChecks >= 3;
    },
  };
  const midLoopRes = midLoopEnv.sandbox.pruneStatusAwareRetentionTab_(
    midLoopEnv.doc,
    makeStatusConfig(() => {
      midLoopOnPrunedCalls += 1;
    }),
    nowMs,
    midLoopTimer
  );
  assert.strictEqual(midLoopRes.skipped, true);
  assert.strictEqual(midLoopRes.partial, true);
  assert.strictEqual(midLoopRes.reason, 'time_budget_exceeded');
  assert.strictEqual(midLoopRes.prunedRows, 0);
  assert.strictEqual(midLoopRes.remainingRows, 2);
  assert.strictEqual(midLoopOnPrunedCalls, 0, 'onPruned must not fire on mid-loop timeout');
  assert.strictEqual(midLoopEnv.sheetsMap.get('Puzzle Review').getRows().length, 3);

  // Pre-write timeout (all rows scanned, expire right before compaction) -> onPruned not called
  let preWriteChecks = 0;
  let preWriteOnPrunedCalls = 0;
  const preWriteTimer = {
    isExpired: () => {
      preWriteChecks += 1;
      // 1: pre-lock, 2: row 1, 3: row 2, 4: pre-write -> expire before write
      return preWriteChecks >= 4;
    },
  };
  const preWriteRes = midLoopEnv.sandbox.pruneStatusAwareRetentionTab_(
    midLoopEnv.doc,
    makeStatusConfig(() => {
      preWriteOnPrunedCalls += 1;
    }),
    nowMs,
    preWriteTimer
  );
  assert.strictEqual(preWriteRes.skipped, true);
  assert.strictEqual(preWriteRes.partial, true);
  assert.strictEqual(preWriteRes.reason, 'time_budget_exceeded');
  assert.strictEqual(preWriteRes.prunedRows, 0);
  assert.strictEqual(preWriteOnPrunedCalls, 0, 'onPruned must not fire on pre-write timeout');
  assert.strictEqual(midLoopEnv.sheetsMap.get('Puzzle Review').getRows().length, 3);

  // Completed non-zero prune -> onPruned fires strictly after releaseLock
  const order = [];
  midLoopEnv.sandbox.LockService.getDocumentLock = () => ({
    tryLock: () => {
      order.push('tryLock');
      return true;
    },
    releaseLock: () => {
      order.push('releaseLock');
    },
  });
  const okRes = midLoopEnv.sandbox.pruneStatusAwareRetentionTab_(
    midLoopEnv.doc,
    makeStatusConfig(() => {
      order.push('onPruned');
    }),
    nowMs,
    null
  );
  assert.strictEqual(okRes.skipped, false);
  assert.strictEqual(okRes.partial, false);
  assert.strictEqual(okRes.prunedRows, 1);
  assert.strictEqual(okRes.remainingRows, 1);
  assert.deepStrictEqual(
    order,
    ['tryLock', 'releaseLock', 'onPruned'],
    'onPruned must execute strictly after lock release'
  );

  console.log(
    '  ✓ Retention pruners handle lock_timeout and gate onPruned strictly post-lock on completed non-zero prunes'
  );
}

console.log('✅ All GAS Retention Compaction, Time Guards & Incremental Rollup Tests passed!');
