'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const crypto = require('crypto');

const REPO_ROOT = path.resolve(__dirname, '..');

function buildFrontendSandbox(footyUiSource, { fetchImpl, initialStorage = {} } = {}) {
  const store = new Map(Object.entries(initialStorage));
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    fetch:
      fetchImpl ||
      (async () => ({ ok: true, json: async () => ({ status: 'success', overrides: [] }) })),
    document: {
      readyState: 'loading',
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        classList: { add() {}, remove() {} },
        setAttribute() {},
        appendChild() {},
        querySelector: () => null,
        addEventListener() {},
        style: {},
      }),
      documentElement: { lang: 'en' },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    sessionStorage: {
      _data: {},
      getItem(k) {
        return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null;
      },
      setItem(k, v) {
        this._data[k] = String(v);
      },
      removeItem(k) {
        delete this._data[k];
      },
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
    navigator: {
      userAgent: 'Mozilla/5.0 (Linux; Test)',
      clipboard: { writeText: () => Promise.resolve() },
    },
    window: {
      location: {
        href: 'https://playmaker.best/games/top_transfers.html',
        pathname: '/games/top_transfers.html',
        hostname: 'playmaker.best',
        search: '',
        hash: '',
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      open: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };
  sandbox.location = sandbox.window.location;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(footyUiSource, sandbox, { filename: 'games/footy-ui.js' });
  sandbox.FootyUI = sandbox.window.FootyUI;
  return { sandbox, store };
}

function createTrackedSheet(initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const stats = {
    getDataRangeCalls: 0,
    row1HeaderReads: 0,
    rangeReads: 0,
    appendCalls: 0,
    setValueCalls: 0,
    setValuesCalls: 0,
    getLastColumnCalls: 0,
    getLastRowCalls: 0,
    setDataValidationCalls: 0,
    setFontWeightCalls: 0,
    setFontColorCalls: 0,
    setValuesRanges: [],
    validationRanges: [],
    fontWeightRanges: [],
    fontColorRanges: [],
  };

  function makeRange(startRow, startCol, numRows, numCols) {
    const rangeMeta = { startRow, startCol, numRows, numCols };
    return {
      getValues() {
        stats.rangeReads++;
        if (startRow === 1 && numRows === 1) {
          stats.row1HeaderReads++;
        }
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
        stats.setValueCalls++;
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(values) {
        stats.setValuesCalls++;
        stats.setValuesRanges.push(rangeMeta);
        assert.strictEqual(
          values.length,
          numRows,
          `setValues row count (${values.length}) must match range numRows (${numRows})`
        );
        for (let r = 0; r < numRows; r++) {
          assert.strictEqual(
            values[r].length,
            numCols,
            `setValues col count (${values[r].length}) must match range numCols (${numCols})`
          );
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
        stats.setFontWeightCalls++;
        stats.fontWeightRanges.push(rangeMeta);
        return this;
      },
      setBackground() {
        return this;
      },
      setFontColor() {
        stats.setFontColorCalls++;
        stats.fontColorRanges.push(rangeMeta);
        return this;
      },
      setDataValidation() {
        stats.setDataValidationCalls++;
        stats.validationRanges.push(rangeMeta);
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
    getLastColumn: () => {
      stats.getLastColumnCalls++;
      return rows.reduce((m, r) => Math.max(m, r.length), 0);
    },
    appendRow: (row) => {
      stats.appendCalls++;
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => {
        stats.getDataRangeCalls++;
        return rows.map((r) => [...r]);
      },
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    deleteRows: (startRow, numRows = 1) => {
      rows.splice(startRow - 1, numRows);
    },
    setFrozenRows: () => {},
  };
}

function createMockCache({ throwOnGet = false, throwOnPut = false, throwOnRemove = false } = {}) {
  const store = new Map();
  const ttls = new Map();
  const ops = { gets: 0, getAlls: 0, puts: 0, putAlls: 0, removes: 0 };
  return {
    store,
    ttls,
    ops,
    get(key) {
      ops.gets++;
      if (throwOnGet) throw new Error('Cache get failed');
      return store.has(key) ? store.get(key) : null;
    },
    getAll(keys) {
      ops.getAlls++;
      if (throwOnGet) throw new Error('Cache getAll failed');
      const out = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    put(key, value, ttl) {
      ops.puts++;
      if (throwOnPut) throw new Error('Cache put failed');
      store.set(key, String(value));
      ttls.set(key, ttl);
    },
    putAll(entries, ttl) {
      ops.putAlls++;
      if (throwOnPut) throw new Error('Cache putAll failed');
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, String(v));
        ttls.set(k, ttl);
      }
    },
    remove(key) {
      ops.removes++;
      if (throwOnRemove) throw new Error('Cache remove failed');
      store.delete(key);
      ttls.delete(key);
    },
    removeAll(keys) {
      ops.removes++;
      if (throwOnRemove) throw new Error('Cache removeAll failed');
      for (const k of keys) {
        store.delete(k);
        ttls.delete(k);
      }
    },
  };
}

function loadGasSandbox({
  sourceFile = 'google-apps-script.js',
  geminiKey = 'test-gemini-key',
  adminToken = 'test-admin-token',
  sheets = {},
  cache = null,
  cacheService = null,
  lockService = null,
  urlFetchHandler = null,
  urlFetchAllHandler = null,
  utilities = null,
  sheetsApi = null,
  spreadsheetId = '',
  warnLog = null,
} = {}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, sourceFile), 'utf8');
  const mockCache = cache || createMockCache();
  let spreadsheetOpenCount = 0;

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createTrackedSheet([]);
      return sheets[name];
    },
  };
  if (spreadsheetId) {
    mockSpreadsheet.getId = () => spreadsheetId;
  }

  const sandbox = {
    console: {
      log: () => {},
      warn: warnLog ? (...args) => warnLog.push(args.map(String).join(' ')) : () => {},
      error: () => {},
    },
    Logger: { log: () => {} },
    CacheService: cacheService || {
      getScriptCache: () => mockCache,
    },
    LockService: lockService || {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
      getDocumentLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => {
          if (key === 'GEMINI_API_KEY') return geminiKey;
          if (key === 'ADMIN_API_TOKEN') return adminToken;
          if (key === 'SHEET_SPREADSHEET_ID') return spreadsheetId;
          return '';
        },
        getProperties: () => {
          const out = {};
          if (geminiKey) out.GEMINI_API_KEY = geminiKey;
          if (adminToken) out.ADMIN_API_TOKEN = adminToken;
          if (spreadsheetId) out.SHEET_SPREADSHEET_ID = spreadsheetId;
          return out;
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        spreadsheetOpenCount++;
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
          return {};
        },
      }),
    },
    UrlFetchApp: Object.assign(
      {
        fetch: (url, opts) => {
          if (urlFetchHandler) return urlFetchHandler(url, opts);
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      parts: [
                        {
                          text: JSON.stringify({
                            accepted: true,
                            reason: 'Verified transfer record.',
                            stat: '€100.0M Transfer',
                            fee_amount: 100000000,
                            year: '2019',
                            from_club: 'Chelsea',
                            to_club: 'Real Madrid',
                          }),
                        },
                      ],
                    },
                  },
                ],
              }),
          };
        },
      },
      urlFetchAllHandler ? { fetchAll: urlFetchAllHandler } : {}
    ),
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({ html }),
    },
  };
  if (utilities) {
    sandbox.Utilities = utilities;
  }
  if (sheetsApi) {
    sandbox.Sheets = sheetsApi;
  }

  vm.createContext(sandbox);
  vm.runInContext(gasCode, sandbox, { filename: sourceFile });
  return {
    sandbox,
    sheets,
    mockCache,
    getSpreadsheetOpenCount: () => spreadsheetOpenCount,
  };
}

async function runTests() {
  console.log('=== Testing Local Cache Early Return & Apps Script Read/Header Caching ===');

  const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');

  // ------------------------------------------------------------------
  // 1. Client: syncPuzzleOverrides fresh non-empty localStorage hit
  // ------------------------------------------------------------------
  const warmGames = [
    'top_transfers',
    'top_scorers',
    'anyone_but',
    'passport_fc',
    'player_chain',
    'this_and_that',
  ];
  let warmFetchTotal = 0;
  let warmApplyTotal = 0;

  for (const gameId of warmGames) {
    let fetchCount = 0;
    let applyCount = 0;
    let appliedPayload = null;
    const { sandbox } = buildFrontendSandbox(footyUiCode, {
      initialStorage: {
        [`fa_overrides_${gameId}_42`]: JSON.stringify([
          {
            gameId,
            puzzleNum: 42,
            player_name: 'Kylian Mbappé',
            stat: '€180M',
            fee_amount: 180000000,
          },
        ]),
        [`fa_overrides_time_${gameId}_42`]: String(Date.now()),
      },
      fetchImpl: async () => {
        fetchCount++;
        return { ok: true, json: async () => ({ status: 'success', overrides: [] }) };
      },
    });

    await sandbox.FootyUI.syncPuzzleOverrides(gameId, 42, (ovs) => {
      applyCount++;
      appliedPayload = ovs;
    });

    assert.strictEqual(
      fetchCount,
      0,
      `${gameId}: fresh non-empty cache must trigger 0 fetch calls`
    );
    assert.strictEqual(
      applyCount,
      1,
      `${gameId}: fresh non-empty cache must call onApply exactly once`
    );
    assert.strictEqual(appliedPayload[0].player_name, 'Kylian Mbappé');
    warmFetchTotal += fetchCount;
    warmApplyTotal += applyCount;
  }
  console.log(
    '  ✓ Fresh non-empty localStorage hit across all 6 VAR games: 0 fetch calls, 1 onApply call each'
  );

  // ------------------------------------------------------------------
  // 2. Client: syncPuzzleOverrides fresh empty [] localStorage hit
  // ------------------------------------------------------------------
  {
    let fetchCount = 0;
    let applyCount = 0;
    const { sandbox } = buildFrontendSandbox(footyUiCode, {
      initialStorage: {
        fa_overrides_top_transfers_12: JSON.stringify([]),
        fa_overrides_time_top_transfers_12: String(Date.now()),
      },
      fetchImpl: async () => {
        fetchCount++;
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            overrides: [{ player_name: 'Should Not Fetch' }],
          }),
        };
      },
    });

    await sandbox.FootyUI.syncPuzzleOverrides('top_transfers', 12, () => {
      applyCount++;
    });

    assert.strictEqual(fetchCount, 0, 'Fresh empty [] cache must trigger 0 fetch calls');
    assert.strictEqual(applyCount, 0, 'Fresh empty [] cache must not invoke onApply');
    console.log('  ✓ Fresh empty [] localStorage hit triggers 0 fetch calls and 0 onApply calls');
  }

  // ------------------------------------------------------------------
  // 3. Client: expired / missing / corrupted cache triggers 1 fetch & caches response
  // ------------------------------------------------------------------
  {
    // 3a. Missing cache with empty response -> fetches once, caches [], next load makes 0 fetches
    let fetchCount = 0;
    let applyCount = 0;
    const { sandbox, store } = buildFrontendSandbox(footyUiCode, {
      fetchImpl: async () => {
        fetchCount++;
        return { ok: true, json: async () => ({ status: 'success', overrides: [] }) };
      },
    });

    await sandbox.FootyUI.syncPuzzleOverrides('passport_fc', 7, () => {
      applyCount++;
    });
    assert.strictEqual(fetchCount, 1, 'Missing cache must trigger 1 fetch call');
    assert.strictEqual(applyCount, 0, 'Empty fetched overrides must not call onApply');
    assert.strictEqual(
      store.get('fa_overrides_passport_fc_7'),
      '[]',
      'Empty overrides array must be cached'
    );

    await sandbox.FootyUI.syncPuzzleOverrides('passport_fc', 7, () => {
      applyCount++;
    });
    assert.strictEqual(
      fetchCount,
      1,
      'Second load after caching [] must trigger 0 additional fetches'
    );

    // 3b. Expired cache (> 15 min) -> fetches once, updates cache, calls onApply once
    let expiredFetchCount = 0;
    let expiredApplyCount = 0;
    const expiredEnv = buildFrontendSandbox(footyUiCode, {
      initialStorage: {
        fa_overrides_top_scorers_5: JSON.stringify([{ player_name: 'Old Player' }]),
        fa_overrides_time_top_scorers_5: String(Date.now() - 16 * 60 * 1000),
      },
      fetchImpl: async () => {
        expiredFetchCount++;
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            overrides: [
              { gameId: 'top_scorers', puzzleNum: 5, player_name: 'Harry Kane', goals: 30 },
            ],
          }),
        };
      },
    });
    await expiredEnv.sandbox.FootyUI.syncPuzzleOverrides('top_scorers', 5, () => {
      expiredApplyCount++;
    });
    assert.strictEqual(expiredFetchCount, 1, 'Expired cache must trigger 1 fetch call');
    assert.strictEqual(
      expiredApplyCount,
      1,
      'Expired cache must call onApply once with fetched overrides'
    );
    assert(expiredEnv.store.get('fa_overrides_top_scorers_5').includes('Harry Kane'));

    // 3c. Corrupted JSON in localStorage -> degrades gracefully and fetches once
    let corruptFetchCount = 0;
    const corruptEnv = buildFrontendSandbox(footyUiCode, {
      initialStorage: {
        fa_overrides_anyone_but_3: '{not valid json',
        fa_overrides_time_anyone_but_3: String(Date.now()),
      },
      fetchImpl: async () => {
        corruptFetchCount++;
        return { ok: true, json: async () => ({ status: 'success', overrides: [] }) };
      },
    });
    await corruptEnv.sandbox.FootyUI.syncPuzzleOverrides('anyone_but', 3, () => {});
    assert.strictEqual(corruptFetchCount, 1, 'Corrupted cache JSON must fall back to 1 fetch call');
    console.log(
      '  ✓ Missing, expired, and corrupted localStorage entries trigger 1 fetch and cache results'
    );
  }

  // ------------------------------------------------------------------
  // 4. GAS: doGet get_overrides read-through cache + handleVarCheck invalidation
  // ------------------------------------------------------------------
  let warmOverridesSheetReads;
  {
    const overridesSheet = createTrackedSheet([
      [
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
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        10,
        'Zinedine Zidane',
        '€77.5M',
        77500000,
        '2001',
        'Juventus',
        'Real Madrid',
        0,
        'Verified',
        'Approved',
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_scorers',
        5,
        'Thierry Henry',
        '30 Goals',
        0,
        '2004',
        '',
        'Arsenal',
        30,
        'Verified',
        'Approved',
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        10,
        'Pending Guess',
        '€50M',
        50000000,
        '2020',
        'Club A',
        'Club B',
        0,
        'Pending',
        'Pending',
      ],
    ]);
    const { sandbox, mockCache, getSpreadsheetOpenCount } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': overridesSheet },
    });

    // Cold call 1: scans sheet once and populates overrides_v1_all
    const res1 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '10' },
        })
        .getContent()
    );
    assert.strictEqual(res1.status, 'success');
    assert.strictEqual(res1.overrides.length, 1);
    assert.strictEqual(res1.overrides[0].player_name, 'Zinedine Zidane');
    assert.strictEqual(overridesSheet.stats.getDataRangeCalls, 1);
    assert.strictEqual(mockCache.ttls.get('overrides_v1_all'), 600);

    const opensAfterWarmup = getSpreadsheetOpenCount();

    // Warm calls 2..6 (same and different games/puzzles): 0 sheet reads and 0 spreadsheet opens!
    const readsBeforeWarm = overridesSheet.stats.getDataRangeCalls;
    for (let i = 0; i < 5; i++) {
      const rA = JSON.parse(
        sandbox
          .doGet({
            parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '10' },
          })
          .getContent()
      );
      assert.strictEqual(rA.overrides.length, 1);

      const rB = JSON.parse(
        sandbox
          .doGet({
            parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '5' },
          })
          .getContent()
      );
      assert.strictEqual(rB.overrides.length, 1);
      assert.strictEqual(rB.overrides[0].player_name, 'Thierry Henry');
    }
    warmOverridesSheetReads = overridesSheet.stats.getDataRangeCalls - readsBeforeWarm;
    assert.strictEqual(
      warmOverridesSheetReads,
      0,
      'Warm get_overrides calls must perform 0 getDataRange().getValues() calls'
    );
    assert.strictEqual(
      getSpreadsheetOpenCount(),
      opensAfterWarmup,
      'Warm get_overrides calls must not open SpreadsheetApp'
    );

    // Accepted VAR check appends to Puzzle Overrides and invalidates cache immediately
    assert(mockCache.store.has('overrides_v1_all'), 'Cache should be warm before handleVarCheck');
    const varRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleNum: 10,
              theme: 'Real Madrid',
              guess: 'Eden Hazard',
              context: 'Club mode. Cutoff: €30M',
              visitorId: 'vis-1',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(varRes.accepted, true);
    assert(
      !mockCache.store.has('overrides_v1_all'),
      'handleVarCheck must invalidate overrides_v1_all after appending override'
    );

    // Next get_overrides call after invalidation must re-read sheet
    const readsBeforePostInvalidation = overridesSheet.stats.getDataRangeCalls;
    sandbox.doGet({
      parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '10' },
    });
    assert.strictEqual(
      overridesSheet.stats.getDataRangeCalls,
      readsBeforePostInvalidation + 1,
      'get_overrides must refresh from sheet after invalidation'
    );
    console.log(
      '  ✓ GAS get_overrides caches warm reads (0 getDataRange calls) and invalidates on handleVarCheck write'
    );
  }

  // ------------------------------------------------------------------
  // 5. GAS: get_overrides >95 KB payload falls back to per-game key overrides_v1_game_<gameId>
  // ------------------------------------------------------------------
  {
    const rows = [
      [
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
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        1,
        'Small Game Player',
        '€50M',
        50000000,
        '2022',
        'A',
        'B',
        0,
        'Verified',
        'Approved',
      ],
    ];
    // Add ~300 large rows for another game so global payload exceeds 95 KB while top_transfers stays small
    const bigReason = 'R'.repeat(380);
    for (let i = 0; i < 300; i++) {
      rows.push([
        '2026-12-15T00:00:00Z',
        'top_scorers',
        i + 1,
        `Scorer ${i}`,
        '25 Goals',
        0,
        '2020',
        '',
        'Club',
        25,
        bigReason,
        'Approved',
      ]);
    }
    const bigSheet = createTrackedSheet(rows);
    const { sandbox, mockCache } = loadGasSandbox({ sheets: { 'Puzzle Overrides': bigSheet } });

    const r1 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(r1.overrides.length, 1);
    assert(
      !mockCache.store.has('overrides_v1_all'),
      'Payload >95 KB must not be stored under overrides_v1_all'
    );
    assert(
      mockCache.store.has('overrides_v1_game_top_transfers'),
      'Oversized global payload must fall back to per-game key overrides_v1_game_<gameId>'
    );
    assert.strictEqual(bigSheet.stats.getDataRangeCalls, 1);

    // Second call for top_transfers hits per-game cache with 0 sheet reads
    const r2 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(r2.overrides.length, 1);
    assert.strictEqual(
      bigSheet.stats.getDataRangeCalls,
      1,
      'Per-game cache hit must perform 0 getDataRange calls'
    );

    // Calling for top_scorers (whose per-game payload ALSO exceeds 95 KB) degrades cleanly to uncached reads
    const r3 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(r3.overrides.length, 1);
    assert(
      !mockCache.store.has('overrides_v1_game_top_scorers'),
      'Per-game payload >95 KB must skip cache.put safely'
    );

    // Invalidation clears the namespaced per-game cache key as well
    sandbox.invalidateOverridesCache_('top_transfers');
    assert(
      !mockCache.store.has('overrides_v1_game_top_transfers'),
      'invalidateOverridesCache_ must clear overrides_v1_game_top_transfers'
    );
    console.log(
      '  ✓ GAS get_overrides respects 95 KB limit, falling back to overrides_v1_game_<gameId> or uncached reads'
    );
  }

  // ------------------------------------------------------------------
  // 5b. GAS: gameId=all or unknown gameId cannot poison overrides_v1_all when >95 KB
  // ------------------------------------------------------------------
  {
    const rows = [
      [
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
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        1,
        'Small Game Player',
        '€50M',
        50000000,
        '2022',
        'A',
        'B',
        0,
        'Verified',
        'Approved',
      ],
    ];
    const bigReason = 'R'.repeat(380);
    for (let i = 0; i < 300; i++) {
      rows.push([
        '2026-12-15T00:00:00Z',
        'top_scorers',
        i + 1,
        `Scorer ${i}`,
        '25 Goals',
        0,
        '2020',
        '',
        'Club',
        25,
        bigReason,
        'Approved',
      ]);
    }
    const bigSheet = createTrackedSheet(rows);
    const { sandbox, mockCache } = loadGasSandbox({ sheets: { 'Puzzle Overrides': bigSheet } });

    // Attacker / unauthenticated calls with reserved or unknown gameId values must never write to cache
    for (const badGameId of ['all', '', 'unknown_game', '__proto__', 'toString']) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: { action: 'get_overrides', gameId: badGameId },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(
        sandbox.getOverridesPerGameCacheKey_(badGameId),
        '',
        `Disallowed gameId "${badGameId}" must return empty cache key`
      );
    }
    assert(
      !mockCache.store.has('overrides_v1_all'),
      'gameId=all must never poison overrides_v1_all'
    );
    assert.strictEqual(
      mockCache.store.size,
      0,
      'Disallowed or empty gameIds must not populate any cache keys when global payload >95 KB'
    );

    // Whitespace-padded allowlisted gameId must normalize consistently and not poison per-game cache with []
    const paddedTransfers = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: ' top_transfers ', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(
      paddedTransfers.overrides.length,
      1,
      'Trimmed allowlisted gameId must still return its approved override'
    );

    // Subsequent lookups for valid games must return their approved overrides intact
    const victimTransfers = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    const victimScorers = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(
      victimTransfers.overrides.length,
      1,
      'top_transfers must return its approved override after gameId=all'
    );
    assert.strictEqual(victimTransfers.overrides[0].player_name, 'Small Game Player');
    assert.strictEqual(
      victimScorers.overrides.length,
      1,
      'top_scorers must return its approved override after gameId=all'
    );
    assert.strictEqual(victimScorers.overrides[0].player_name, 'Scorer 0');
    assert(
      !mockCache.store.has('overrides_v1_all'),
      'overrides_v1_all must remain unwritten for >95 KB payloads'
    );
    console.log(
      '  ✓ GAS get_overrides blocks cache poisoning via gameId=all and non-allowlisted game IDs'
    );
  }

  // ------------------------------------------------------------------
  // 6. GAS: get_approved_reviews read-through cache + invalidation in handlePuzzleAudit & handleMarkReviewApplied
  // ------------------------------------------------------------------
  let warmReviewsSheetReads;
  {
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
        '2026-12-15T00:00:00Z',
        '2026-12-16',
        'this_and_that',
        1,
        'answer_names',
        '',
        'Ronaldinho',
        'Verified',
        'Approved',
        '',
      ],
    ]);
    const { sandbox, mockCache } = loadGasSandbox({
      adminToken: 'secret-admin',
      sheets: { 'Puzzle Review': reviewSheet },
    });

    // Query-string adminToken on doGet must fail closed with 0 sheet reads
    const revGetRejected = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_approved_reviews', adminToken: 'secret-admin' },
        })
        .getContent()
    );
    assert.notStrictEqual(
      revGetRejected.status,
      'success',
      'doGet must reject query-string get_approved_reviews'
    );
    assert.strictEqual(revGetRejected.approved, undefined);
    assert.strictEqual(reviewSheet.stats.getDataRangeCalls, 0);

    // Warmup call via POST body
    const rev1 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'get_approved_reviews', adminToken: 'secret-admin' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(rev1.status, 'success');
    assert.strictEqual(rev1.approved.length, 1);
    assert.strictEqual(reviewSheet.stats.getDataRangeCalls, 1);
    assert.strictEqual(mockCache.ttls.get('approved_reviews_v1'), 300);

    // Warm calls via POST -> 0 getDataRange calls
    const readsBeforeWarm = reviewSheet.stats.getDataRangeCalls;
    for (let i = 0; i < 6; i++) {
      const rPost = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'get_approved_reviews',
                adminToken: 'secret-admin',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(rPost.approved.length, 1);
    }
    warmReviewsSheetReads = reviewSheet.stats.getDataRangeCalls - readsBeforeWarm;
    assert.strictEqual(
      warmReviewsSheetReads,
      0,
      'Warm get_approved_reviews calls must perform 0 getDataRange().getValues() calls'
    );

    // handlePuzzleAudit writing to Puzzle Review invalidates approved_reviews_v1
    assert(mockCache.store.has('approved_reviews_v1'));
    const auditRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'secret-admin',
              targetDate: '2026-12-17',
              puzzleNum: 11,
              status: 'WARN',
              flaggedReviews: [
                {
                  game_id: 'top_scorers',
                  puzzle_num: 11,
                  field: 'goals',
                  current: '10',
                  correct: '11',
                  reason: 'Updated tally',
                },
              ],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(auditRes.status, 'success');
    assert(
      !mockCache.store.has('approved_reviews_v1'),
      'handlePuzzleAudit must invalidate approved_reviews_v1 when writing to Puzzle Review'
    );

    // Re-warm cache, then verify handleMarkReviewApplied invalidates it too
    sandbox.doPost({
      postData: {
        contents: JSON.stringify({ type: 'get_approved_reviews', adminToken: 'secret-admin' }),
      },
    });
    assert(mockCache.store.has('approved_reviews_v1'));
    const markRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_review_applied',
              adminToken: 'secret-admin',
              rowIndex: 2,
              gameId: 'this_and_that',
              puzzleNum: 1,
              appliedDate: '2026-12-17T00:00:00Z',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(markRes.status, 'success');
    assert(
      !mockCache.store.has('approved_reviews_v1'),
      'handleMarkReviewApplied must invalidate approved_reviews_v1'
    );

    const afterMark = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'get_approved_reviews', adminToken: 'secret-admin' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(
      afterMark.approved.length,
      0,
      'Applied review must not be served from stale cache'
    );
    console.log(
      '  ✓ GAS get_approved_reviews caches warm reads (0 getDataRange calls) and invalidates on writes'
    );
  }

  // ------------------------------------------------------------------
  // 7. GAS: Row 1 header caching in ensureFeedbackHeaders, ensureEventsHeaders, ensureVarReviewsHeaders
  // ------------------------------------------------------------------
  let warmFeedbackHeaderReads;
  let warmEventsHeaderReads;
  let warmVarHeaderReads;
  {
    const feedbackSheet = createTrackedSheet([
      ['Timestamp', 'Category', 'Message', 'Email', 'URL'], // legacy 5-col sheet to also verify migration + cache refresh
    ]);
    const eventsSheet = createTrackedSheet([
      [
        'Timestamp',
        'Event Name',
        'Game ID',
        'Puzzle Number',
        'Puzzle ID',
        'Score',
        'Max Score',
        'Lives Left',
        'Won',
        'Outcome',
        'Locale',
        'Is Back In Time',
        'Is Correct',
        'Guess',
        'Step',
        'Target',
        'Extra Details',
        'URL',
        'Visitor ID',
        'Session ID',
        'URL Source',
      ],
    ]);
    const varSheet = createTrackedSheet([
      [
        'Timestamp',
        'Visitor ID',
        'Session ID',
        'Game ID',
        'Puzzle Number',
        'Puzzle ID',
        'Theme',
        'Guessed Player',
        'Decision',
        'Reason',
        'Stat',
        'Fee Amount',
        'Year',
        'From Club',
        'To Club',
        'Goals',
        'Appearances',
        'Nationality',
        'Model Used',
        'Prompt Sent to AI',
        'Full AI Response (Raw JSON)',
        'Full Request Payload',
        'Error / Exception Details',
        'URL',
      ],
    ]);
    const { sandbox, mockCache } = loadGasSandbox({
      sheets: {
        Feedback: feedbackSheet,
        Events: eventsSheet,
        'VAR Reviews': varSheet,
      },
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ accepted: false, reason: 'Rejected' }) }],
                },
              },
            ],
          }),
      }),
    });

    // 7a. Feedback writes: 1st call migrates missing columns & caches all 12 headers; calls 2..5 perform 0 Row 1 reads
    const sendFeedback = (msg) =>
      JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'feedback',
                category: 'bug',
                message: msg,
                url: 'https://playmaker.best/games/top_transfers.html',
              }),
            },
          })
          .getContent()
      );

    assert.strictEqual(sendFeedback('First feedback').status, 'success');
    assert.strictEqual(
      feedbackSheet.stats.row1HeaderReads,
      1,
      'Warmup feedback write should read Row 1 once'
    );
    assert.strictEqual(
      feedbackSheet._rows[0].length,
      12,
      'Legacy feedback sheet should have migrated to 12 columns'
    );
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v1_feedback'), 21600);
    assert.strictEqual(
      JSON.parse(mockCache.store.get('sheet_headers_v1_feedback')).length,
      12,
      'Cache must hold refreshed migrated headers'
    );

    const fbReadsBeforeWarm = feedbackSheet.stats.row1HeaderReads;
    const fbLastColBeforeWarm = feedbackSheet.stats.getLastColumnCalls;
    for (let i = 0; i < 4; i++) {
      assert.strictEqual(sendFeedback(`Warm feedback ${i}`).status, 'success');
    }
    warmFeedbackHeaderReads = feedbackSheet.stats.row1HeaderReads - fbReadsBeforeWarm;
    assert.strictEqual(
      warmFeedbackHeaderReads,
      0,
      'Warm feedback doPost writes must perform 0 Row 1 header reads'
    );
    assert.strictEqual(
      feedbackSheet.stats.getLastColumnCalls - fbLastColBeforeWarm,
      0,
      'Warm feedback doPost writes must perform 0 getLastColumn() calls'
    );

    // 7b. Events writes: 1st call warms cache; calls 2..5 perform 0 Row 1 reads and 0 getLastColumn() calls
    const sendEvent = (name, extra = {}) =>
      JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify(
                Object.assign(
                  {
                    type: 'event',
                    eventName: name,
                    gameId: 'top_transfers',
                    url: 'https://playmaker.best/games/top_transfers.html',
                  },
                  extra
                )
              ),
            },
          })
          .getContent()
      );

    assert.strictEqual(
      sendEvent('game_start', {
        rarity_score: 64,
        rarity_tier: 'rarity_tier_unicorn',
        rarest_pick: 'Stole Dimitrievski',
        display_mode: 'standalone',
      }).status,
      'success'
    );
    assert.strictEqual(eventsSheet.stats.row1HeaderReads, 1);
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v17_events'), 21600);
    const cachedEventHeaders = JSON.parse(mockCache.store.get('sheet_headers_v17_events'));
    const writtenEventRow = eventsSheet._rows[eventsSheet._rows.length - 1];
    assert.strictEqual(writtenEventRow[cachedEventHeaders.indexOf('Rarity Score')], 64);
    assert.strictEqual(
      writtenEventRow[cachedEventHeaders.indexOf('Rarity Tier')],
      'rarity_tier_unicorn'
    );
    assert.strictEqual(
      writtenEventRow[cachedEventHeaders.indexOf('Rarest Pick')],
      'Stole Dimitrievski'
    );
    assert.strictEqual(writtenEventRow[cachedEventHeaders.indexOf('Display Mode')], 'standalone');

    const evReadsBeforeWarm = eventsSheet.stats.row1HeaderReads;
    const evLastColBeforeWarm = eventsSheet.stats.getLastColumnCalls;
    for (let i = 0; i < 4; i++) {
      assert.strictEqual(sendEvent(`guess_${i}`).status, 'success');
    }
    warmEventsHeaderReads = eventsSheet.stats.row1HeaderReads - evReadsBeforeWarm;
    assert.strictEqual(
      warmEventsHeaderReads,
      0,
      'Warm event doPost writes must perform 0 Row 1 header reads'
    );
    assert.strictEqual(
      eventsSheet.stats.getLastColumnCalls - evLastColBeforeWarm,
      0,
      'Warm event doPost writes must perform 0 getLastColumn() calls'
    );

    // 7c. VAR check writes: 1st call warms cache; calls 2..4 perform 0 Row 1 reads
    const sendVar = (idx) =>
      JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                puzzleNum: 1,
                theme: 'Real Madrid',
                guess: `Player ${idx}`,
                visitorId: `var-vis-${idx}`,
              }),
            },
          })
          .getContent()
      );

    assert.strictEqual(sendVar(1).status, 'success');
    assert.strictEqual(varSheet.stats.row1HeaderReads, 1);
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v1_var_reviews'), 21600);

    const varReadsBeforeWarm = varSheet.stats.row1HeaderReads;
    for (let i = 2; i <= 4; i++) {
      assert.strictEqual(sendVar(i).status, 'success');
    }
    warmVarHeaderReads = varSheet.stats.row1HeaderReads - varReadsBeforeWarm;
    assert.strictEqual(
      warmVarHeaderReads,
      0,
      'Warm VAR doPost writes must perform 0 Row 1 header reads'
    );
    console.log(
      '  ✓ GAS doPost feedback, event, and VAR writes hit cached Row 1 headers (0 Row 1 reads after warmup)'
    );
  }

  // ------------------------------------------------------------------
  // 8. GAS: CacheService failure degrades safely to direct spreadsheet access
  // ------------------------------------------------------------------
  {
    const overridesSheet = createTrackedSheet([
      [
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
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        1,
        'Safe Fallback Player',
        '€50M',
        50000000,
        '2022',
        'A',
        'B',
        0,
        'Verified',
        'Approved',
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
        '2026-12-15T00:00:00Z',
        '2026-12-16',
        'this_and_that',
        1,
        'answer_names',
        '',
        'Ronaldinho',
        'Verified',
        'Approved',
        '',
      ],
    ]);
    const failingCache = createMockCache({
      throwOnGet: true,
      throwOnPut: true,
      throwOnRemove: true,
    });
    const { sandbox } = loadGasSandbox({
      adminToken: 'secret-admin',
      sheets: {
        'Puzzle Overrides': overridesSheet,
        'Puzzle Review': reviewSheet,
      },
      cache: failingCache,
    });

    const ovRes = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(ovRes.status, 'success');
    assert.strictEqual(ovRes.overrides.length, 1);

    const revRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'get_approved_reviews', adminToken: 'secret-admin' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(revRes.status, 'success');
    assert.strictEqual(revRes.approved.length, 1);

    const fbRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'feedback',
              category: 'bug',
              message: 'Still works when cache throws',
              url: 'https://playmaker.best/games/top_transfers.html',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(fbRes.status, 'success');
    console.log(
      '  ✓ CacheService errors degrade safely to direct spreadsheet access across doGet and doPost'
    );
  }

  // ------------------------------------------------------------------
  // 8b. GAS: VAR ruling cache key binds hashed theme and context (prevents cache poisoning)
  // ------------------------------------------------------------------
  {
    let fetchCalls = 0;
    const { sandbox, mockCache } = loadGasSandbox({
      urlFetchHandler: (_url, opts) => {
        fetchCalls++;
        const payloadStr = String((opts && opts.payload) || '');
        const isRealMadrid = payloadStr.includes('- Puzzle Theme / Target: Real Madrid');
        const verdict = isRealMadrid
          ? {
              accepted: true,
              reason: 'Verified transfer record for Real Madrid.',
              stat: '€80.0M Transfer',
              fee_amount: 80000000,
              year: '2020',
              from_club: 'Club X',
              to_club: 'Real Madrid',
            }
          : {
              accepted: false,
              reason: 'No transfer found for Marker Club Alpha.',
            };
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify(verdict) }],
                  },
                },
              ],
            }),
        };
      },
    });

    // Verify pure-JS SHA-256 fallback matches Node crypto.createHash('sha256') across ASCII, UTF-8, and long strings
    for (const sample of [
      '',
      'abc',
      '["real madrid","cutoff fee: 50000000"]',
      '["kylian mbappé ⚽","€180m transfer"]',
      'x'.repeat(200),
    ]) {
      const expectedHex = crypto.createHash('sha256').update(sample, 'utf8').digest('hex');
      assert.strictEqual(
        sandbox.computeSha256Hex_(sample),
        expectedHex,
        `computeSha256Hex_ fallback must match SHA-256 for sample "${sample.slice(0, 32)}"`
      );
    }

    // Verify Utilities.computeDigest path produces identical hex digest
    let utilitiesDigestCalls = 0;
    const gasWithUtilities = loadGasSandbox({
      utilities: {
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        Charset: { UTF_8: 'UTF_8' },
        computeDigest: (_algo, str) => {
          utilitiesDigestCalls++;
          return Array.from(crypto.createHash('sha256').update(str, 'utf8').digest()).map((b) =>
            b > 127 ? b - 256 : b
          );
        },
      },
    });
    const utilDigest = gasWithUtilities.sandbox.computeSha256Hex_(
      '["real madrid","cutoff fee: 50000000"]'
    );
    assert.strictEqual(
      utilitiesDigestCalls,
      1,
      'Utilities.computeDigest should be used when present'
    );
    assert.strictEqual(
      utilDigest,
      sandbox.computeSha256Hex_('["real madrid","cutoff fee: 50000000"]'),
      'Utilities.computeDigest path must match pure-JS fallback digest'
    );

    // Verify key versioning, length ceiling (<250 chars), boundary collision resistance, and missing theme/context handling
    const keyEmptyA = sandbox.buildVarRulingCacheKey_('top_transfers', 12, 'Test Player');
    const keyEmptyB = sandbox.buildVarRulingCacheKey_('top_transfers', 12, 'Test Player', '', null);
    assert(
      keyEmptyA && keyEmptyA.startsWith('var_ruling_v3_'),
      'Key must use var_ruling_v3_ prefix'
    );
    assert.strictEqual(
      keyEmptyA,
      keyEmptyB,
      'Missing/null/empty theme and context must normalize identically without throwing'
    );
    const keyBoundary1 = sandbox.buildVarRulingCacheKey_(
      'top_transfers',
      12,
      'Test Player',
      'a',
      'bc'
    );
    const keyBoundary2 = sandbox.buildVarRulingCacheKey_(
      'top_transfers',
      12,
      'Test Player',
      'ab',
      'c'
    );
    assert.notStrictEqual(
      keyBoundary1,
      keyBoundary2,
      'Different (theme, context) splits must not collide'
    );
    const keyMaxLen = sandbox.buildVarRulingCacheKey_(
      'a'.repeat(80),
      'p'.repeat(80),
      'g'.repeat(200),
      't'.repeat(300),
      'c'.repeat(800)
    );
    assert(
      keyMaxLen && keyMaxLen.length < 250,
      `Cache key length (${keyMaxLen ? keyMaxLen.length : 0}) must stay under 250 chars`
    );

    const invokeDoPost = (payload) =>
      JSON.parse(
        sandbox
          .doPost({
            postData: { contents: JSON.stringify(payload) },
          })
          .getContent()
      );

    // Request 1: attacker sends forged theme & context for (top_transfers, 12, Test Player)
    const poisonPayload = {
      type: 'var_check',
      gameId: 'top_transfers',
      puzzleNum: 12,
      puzzleId: 12,
      guess: 'Test Player',
      theme: 'Marker Club Alpha',
      context: 'Club mode. Cutoff fee: 999999999',
      visitorId: 'visitor-alpha',
      sessionId: 'session-alpha',
    };
    const resp1 = invokeDoPost(poisonPayload);
    assert.strictEqual(resp1.status, 'success');
    assert.strictEqual(resp1.accepted, false);
    assert.strictEqual(fetchCalls, 1);

    // Request 2: legitimate player with same (gameId, puzzleId, guess) but real theme & context
    const legitPayload = {
      type: 'var_check',
      gameId: 'top_transfers',
      puzzleNum: 12,
      puzzleId: 12,
      guess: 'Test Player',
      theme: 'Real Madrid',
      context: 'Club mode. Cutoff fee: 50000000',
      visitorId: 'visitor-beta',
      sessionId: 'session-beta',
    };
    const resp2 = invokeDoPost(legitPayload);
    assert.strictEqual(resp2.status, 'success');
    assert.strictEqual(
      resp2.accepted,
      true,
      'Legitimate request with different theme/context must not receive poisoned cached rejection'
    );
    assert(
      resp2.reason.includes('Real Madrid'),
      `Expected reason to include "Real Madrid", got "${resp2.reason}"`
    );
    assert.strictEqual(
      fetchCalls,
      2,
      'Different theme/context must miss cache and invoke Gemini independently'
    );

    // Request 3: different context with same theme also misses cache
    const diffContextPayload = {
      ...legitPayload,
      context: 'Club mode. Cutoff fee: 90000000',
      visitorId: 'visitor-gamma',
      sessionId: 'session-gamma',
    };
    invokeDoPost(diffContextPayload);
    assert.strictEqual(
      fetchCalls,
      3,
      'Different context with same theme must produce a distinct cache key'
    );

    // Request 4: identical (gameId, puzzleId, guess, theme, context) with whitespace/case variation hits cache
    const repeatLegitPayload = {
      ...legitPayload,
      theme: '  REAL   madrid ',
      context: '  club   MODE.  cutoff   FEE: 50000000 ',
      visitorId: 'visitor-delta',
      sessionId: 'session-delta',
    };
    const resp4 = invokeDoPost(repeatLegitPayload);
    assert.strictEqual(resp4.status, 'success');
    assert.strictEqual(resp4.accepted, true);
    assert(resp4.reason.includes('Real Madrid'));
    assert.strictEqual(
      fetchCalls,
      3,
      'Identical normalized (gameId, puzzleId, guess, theme, context) must hit ScriptCache'
    );

    const varCacheKeys = Array.from(mockCache.store.keys()).filter((k) =>
      k.startsWith('var_ruling_v3_')
    );
    assert.strictEqual(
      varCacheKeys.length,
      3,
      'Three distinct (theme, context) appeals should occupy 3 distinct var_ruling_v3_ keys'
    );
    console.log(
      '  ✓ GAS VAR ruling cache keys include hashed theme & context (prevents cross-prompt cache poisoning)'
    );
  }

  // ------------------------------------------------------------------
  // 8c. GAS: handlePuzzleAudit batches flaggedReviews writes and styling in O(1) Sheets calls
  // ------------------------------------------------------------------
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
        '2026-12-18T00:00:00Z',
        '2026-12-18',
        'top_transfers',
        10,
        'Existing Player',
        '€50M',
        '€55M',
        'Prior review row',
        'Approved',
        '',
      ],
    ]);
    const mockCache = createMockCache();
    mockCache.put('approved_reviews_v1', JSON.stringify([{ rowIndex: 2 }]), 300);

    const { sandbox } = loadGasSandbox({
      sheets: {
        'Puzzle Audits': auditSheet,
        'Puzzle Review': reviewSheet,
      },
      cache: mockCache,
    });

    const flaggedReviews = Array.from({ length: 25 }, (_, i) => ({
      game_id: i % 2 === 0 ? 'top_transfers' : 'career_flight',
      puzzle_num: 100 + i,
      field: i === 0 ? '=SUM(A1:A2)' : `Player ${i}`,
      current: `old_${i}`,
      correct: `new_${i}`,
      reason: `Discrepancy #${i}`,
    }));

    const resp = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'test-admin-token',
              targetDate: '2026-12-19',
              puzzleNum: 100,
              status: 'ISSUES_FOUND',
              gamesAudited: 'top_transfers,career_flight',
              issuesCount: 25,
              fixesCount: 0,
              execTimeSec: 1.4,
              summary: '25 discrepancies flagged',
              flaggedReviews,
            }),
          },
        })
        .getContent()
    );

    assert.strictEqual(resp.status, 'success');
    assert.strictEqual(resp.message, 'Puzzle audit logged successfully');
    assert.strictEqual(auditSheet._rows.length, 2, 'Audit summary row should be appended');
    assert.strictEqual(
      reviewSheet._rows.length,
      27,
      'Puzzle Review should contain header + 1 existing row + 25 batched flagged rows'
    );
    assert.strictEqual(
      reviewSheet.stats.getLastRowCalls,
      1,
      'handlePuzzleAudit must call reviewSheet.getLastRow() exactly once for 25 flagged reviews'
    );
    assert.strictEqual(
      reviewSheet.stats.setValuesCalls,
      1,
      'handlePuzzleAudit must write all 25 flagged reviews in 1 setValues() call'
    );
    assert.strictEqual(
      reviewSheet.stats.appendCalls,
      0,
      'handlePuzzleAudit must not call appendRow() per flagged review'
    );
    assert.strictEqual(
      reviewSheet.stats.setDataValidationCalls,
      1,
      'handlePuzzleAudit must apply data validation in 1 contiguous range call'
    );
    assert.strictEqual(
      reviewSheet.stats.setFontWeightCalls,
      1,
      'handlePuzzleAudit must apply font weight in 1 contiguous range call'
    );
    assert.strictEqual(
      reviewSheet.stats.setFontColorCalls,
      1,
      'handlePuzzleAudit must apply font color in 1 contiguous range call'
    );
    assert.deepStrictEqual(
      reviewSheet.stats.setValuesRanges[0],
      { startRow: 3, startCol: 1, numRows: 25, numCols: 10 },
      'setValues must target the exact contiguous 25x10 range starting at row 3'
    );
    assert.deepStrictEqual(
      reviewSheet.stats.validationRanges[0],
      { startRow: 3, startCol: 9, numRows: 25, numCols: 1 },
      'setDataValidation must target the contiguous Column 9 range (startRow=3, numRows=25, numCols=1)'
    );
    assert.deepStrictEqual(
      reviewSheet.stats.fontWeightRanges[0],
      { startRow: 3, startCol: 9, numRows: 25, numCols: 1 },
      'setFontWeight must target the contiguous Column 9 range'
    );
    assert.deepStrictEqual(
      reviewSheet.stats.fontColorRanges[0],
      { startRow: 3, startCol: 9, numRows: 25, numCols: 1 },
      'setFontColor must target the contiguous Column 9 range'
    );
    // Verify column order, Pending status, and formula-injection sanitization
    const firstWritten = reviewSheet._rows[2];
    assert.strictEqual(firstWritten.length, 10);
    assert.strictEqual(firstWritten[1], '2026-12-19');
    assert.strictEqual(firstWritten[2], 'top_transfers');
    assert.strictEqual(firstWritten[3], 100);
    assert.strictEqual(
      firstWritten[4],
      "'=SUM(A1:A2)",
      'sanitizeRow must neutralize leading = formula injection in batched rows'
    );
    assert.strictEqual(firstWritten[8], 'Pending');
    assert.strictEqual(firstWritten[9], '');

    const lastWritten = reviewSheet._rows[26];
    assert.strictEqual(lastWritten[2], 'top_transfers');
    assert.strictEqual(lastWritten[3], 124);
    assert.strictEqual(lastWritten[4], 'Player 24');
    assert.strictEqual(lastWritten[8], 'Pending');
    assert.strictEqual(lastWritten[9], '');

    assert.strictEqual(
      mockCache.store.has('approved_reviews_v1'),
      false,
      'handlePuzzleAudit must still invalidate approved_reviews_v1 cache after batch write'
    );
    console.log(
      '  ✓ GAS handlePuzzleAudit batches 25 flagged reviews into 1 getLastRow + 1 setValues + 1 contiguous validation/style call'
    );
  }

  // ------------------------------------------------------------------
  // 8d-8i. GAS: doGet get_overrides Sheets API v4 projected reads & SpreadsheetApp fallback
  // ------------------------------------------------------------------
  const FULL_OVERRIDE_HEADERS = [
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

  function a1ColToIndex(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function createMockOverridesSheetsV4(rows, { throwOnBatchGet = false } = {}) {
    const batchGetCalls = [];
    const sheetsApi = {
      Spreadsheets: {
        Values: {
          batchGet: (spreadsheetId, opts) => {
            const ranges = Array.isArray(opts && opts.ranges) ? Array.from(opts.ranges) : [];
            batchGetCalls.push({ spreadsheetId, ranges });
            if (throwOnBatchGet) {
              throw new Error('Simulated Sheets v4 batchGet failure');
            }
            const valueRanges = ranges.map((range) => {
              const bangIdx = range.indexOf('!');
              const a1 = bangIdx >= 0 ? range.slice(bangIdx + 1) : range;
              if (a1 === '1:1') {
                return { range, values: rows.length > 0 ? [rows[0].slice()] : [] };
              }
              const colOpenMatch = a1.match(/^([A-Z]+)(\d+):([A-Z]+)$/);
              if (colOpenMatch) {
                const startCol = a1ColToIndex(colOpenMatch[1]);
                const startRow = parseInt(colOpenMatch[2], 10);
                const endCol = a1ColToIndex(colOpenMatch[3]);
                const values = [];
                for (let r = startRow - 1; r < rows.length; r++) {
                  const row = rows[r] || [];
                  const slice = [];
                  for (let c = startCol; c <= endCol; c++) {
                    slice.push(c < row.length ? row[c] : '');
                  }
                  values.push(slice);
                }
                while (
                  values.length > 0 &&
                  values[values.length - 1].every((cell) => cell === '' || cell === undefined)
                ) {
                  values.pop();
                }
                return { range, values };
              }
              const rectMatch = a1.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
              if (rectMatch) {
                const startCol = a1ColToIndex(rectMatch[1]);
                const startRow = parseInt(rectMatch[2], 10);
                const endCol = a1ColToIndex(rectMatch[3]);
                const endRow = parseInt(rectMatch[4], 10);
                const values = [];
                for (let r = startRow - 1; r < Math.min(endRow, rows.length); r++) {
                  const row = rows[r] || [];
                  const slice = [];
                  for (let c = startCol; c <= endCol; c++) {
                    slice.push(c < row.length ? row[c] : '');
                  }
                  while (
                    slice.length > 0 &&
                    (slice[slice.length - 1] === '' || slice[slice.length - 1] === undefined)
                  ) {
                    slice.pop();
                  }
                  values.push(slice);
                }
                return { range, values };
              }
              assert.fail(`Unexpected A1 range in mock Sheets v4 batchGet: ${range}`);
            });
            return { spreadsheetId, valueRanges };
          },
        },
      },
    };
    return { sheetsApi, batchGetCalls };
  }

  // 8d. Cold cache miss with persisted spreadsheet ID uses Sheets v4 projected reads (0 SpreadsheetApp calls)
  {
    const recentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const expiredIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    const sheetRows = [
      FULL_OVERRIDE_HEADERS,
      // Row 2: Approved, unapplied -> MATCH
      [
        '2026-12-20T00:00:00Z',
        'top_transfers',
        42,
        '<b>Zinedine Zidane</b>',
        '€77.5M',
        77500000,
        '2001',
        'Juventus',
        'Real Madrid',
        0,
        'Verified <script>alert(1)</script>',
        'Approved',
        '42',
        '',
        '',
        'France',
        'Real Madrid',
        '',
        '',
        'zidane_1',
        '',
      ],
      // Row 3: Pending -> SKIP
      [
        '2026-12-20T00:00:00Z',
        'top_transfers',
        42,
        'Pending Player',
        '€50M',
        50000000,
        '2020',
        'A',
        'B',
        0,
        'Pending',
        'Pending',
        '42',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 4: Approved, expired (>48h) -> SKIP
      [
        '2026-12-10T00:00:00Z',
        'top_transfers',
        42,
        'Expired Baked Player',
        '€40M',
        40000000,
        '2018',
        'A',
        'B',
        0,
        'Old baked',
        'Approved',
        '42',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        expiredIso,
      ],
      // Row 5: Approved, within 48h grace window -> MATCH
      [
        '2026-12-20T00:00:00Z',
        'top_transfers',
        42,
        'Kaka',
        '€67M',
        67000000,
        '2009',
        'AC Milan',
        'Real Madrid',
        0,
        'Recent bake grace',
        'Approved',
        '42',
        '',
        '',
        'Brazil',
        'Real Madrid',
        '',
        '',
        'kaka_1',
        recentIso,
      ],
      // Row 6: Approved, unparseable Applied Date (fail-safe) -> MATCH
      [
        '2026-12-20T00:00:00Z',
        'top_scorers',
        7,
        'Thierry Henry',
        '30 Goals',
        0,
        '2004',
        '',
        'Arsenal',
        30,
        'Verified',
        'Approved',
        '7',
        '',
        '',
        'France',
        'Arsenal',
        '',
        '',
        'henry_1',
        'not-a-date',
      ],
    ];
    const trackedSheet = createTrackedSheet(sheetRows);
    const { sheetsApi, batchGetCalls } = createMockOverridesSheetsV4(sheetRows);
    const { sandbox, mockCache, getSpreadsheetOpenCount } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': trackedSheet },
      sheetsApi,
      spreadsheetId: 'sheet-overrides-v4-1',
    });

    const res1 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.strictEqual(res1.status, 'success');
    assert.strictEqual(res1.overrides.length, 2, 'Must return the 2 active approved overrides');
    assert.strictEqual(res1.overrides[0].player_name, 'Zinedine Zidane');
    assert(!res1.overrides[0].reason.includes('<script>'), 'Must preserve HTML sanitization');
    assert.strictEqual(res1.overrides[1].player_name, 'Kaka');
    assert.strictEqual(
      getSpreadsheetOpenCount(),
      0,
      'Cold get_overrides with persisted spreadsheet ID must make 0 SpreadsheetApp.getActiveSpreadsheet() calls'
    );
    assert.strictEqual(
      trackedSheet.stats.getDataRangeCalls,
      0,
      'Cold get_overrides via Sheets v4 must make 0 getDataRange() calls'
    );
    assert.strictEqual(
      batchGetCalls.length,
      2,
      'Cold get_overrides with matching rows must perform 2 batchGet calls (headers+filters, then matched rows)'
    );
    assert.deepStrictEqual(batchGetCalls[0].ranges, [
      "'Puzzle Overrides'!1:1",
      "'Puzzle Overrides'!L2:L",
      "'Puzzle Overrides'!U2:U",
    ]);
    assert.deepStrictEqual(batchGetCalls[1].ranges, [
      "'Puzzle Overrides'!A2:U2",
      "'Puzzle Overrides'!A5:U6",
    ]);
    assert(
      mockCache.store.has('sheet_headers_v2_puzzle_overrides'),
      'Header map must be cached in SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES'
    );
    assert(
      mockCache.store.has('overrides_v1_all'),
      'Approved overrides must be cached in OVERRIDES_CACHE_KEY_ALL'
    );

    // Warm request: 0 batchGet calls and 0 SpreadsheetApp calls
    const resWarm = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '7' },
        })
        .getContent()
    );
    assert.strictEqual(resWarm.overrides.length, 1);
    assert.strictEqual(resWarm.overrides[0].player_name, 'Thierry Henry');
    assert.strictEqual(batchGetCalls.length, 2, 'Warm request must perform 0 new batchGet calls');
    assert.strictEqual(getSpreadsheetOpenCount(), 0);

    // Simulate 10-minute override cache expiry while 6-hour header cache remains warm
    mockCache.remove('overrides_v1_all');
    const resColdWithWarmHeaders = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.strictEqual(resColdWithWarmHeaders.overrides.length, 2);
    assert.strictEqual(batchGetCalls.length, 4);
    assert.deepStrictEqual(
      batchGetCalls[2].ranges,
      ["'Puzzle Overrides'!L2:L", "'Puzzle Overrides'!U2:U"],
      'When header map is cached, initial batchGet must skip 1:1 and read only Status and Applied Date'
    );
    assert.strictEqual(getSpreadsheetOpenCount(), 0);
    console.log(
      '  ✓ GAS get_overrides uses Sheets v4 projected reads (0 SpreadsheetApp/getDataRange calls) with header caching'
    );
  }

  // 8e. Empty-match fast return completes in 1 batchGet call and skips full row fetch
  {
    const expiredIso = new Date(Date.now() - 96 * 60 * 60 * 1000).toISOString();
    const emptyMatchRows = [
      FULL_OVERRIDE_HEADERS,
      [
        '2026-12-20T00:00:00Z',
        'top_transfers',
        1,
        'Pending Only',
        '€50M',
        50000000,
        '2020',
        'A',
        'B',
        0,
        'Pending',
        'Pending',
        '1',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        '2026-12-10T00:00:00Z',
        'top_transfers',
        1,
        'Expired Approved',
        '€40M',
        40000000,
        '2019',
        'A',
        'B',
        0,
        'Baked',
        'Approved',
        '1',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        expiredIso,
      ],
    ];
    const { sheetsApi, batchGetCalls } = createMockOverridesSheetsV4(emptyMatchRows);
    const { sandbox, mockCache, getSpreadsheetOpenCount } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': createTrackedSheet(emptyMatchRows) },
      sheetsApi,
      spreadsheetId: 'sheet-overrides-empty',
    });

    const resEmpty = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(resEmpty.status, 'success');
    assert.deepStrictEqual(resEmpty.overrides, []);
    assert.strictEqual(
      batchGetCalls.length,
      1,
      'Zero matching rows must complete in exactly 1 batchGet call without fetching full row data'
    );
    assert.strictEqual(getSpreadsheetOpenCount(), 0);

    // Repeat after clearing overrides_v1_all (with cached headers) -> still 1 batchGet call
    mockCache.remove('overrides_v1_all');
    const resEmptyWarmHeaders = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.deepStrictEqual(resEmptyWarmHeaders.overrides, []);
    assert.strictEqual(batchGetCalls.length, 2);
    assert.deepStrictEqual(batchGetCalls[1].ranges, [
      "'Puzzle Overrides'!L2:L",
      "'Puzzle Overrides'!U2:U",
    ]);
    console.log(
      '  ✓ GAS get_overrides returns immediately in 1 batchGet call when zero active Approved rows match'
    );
  }

  // 8f. Column-order resilience (reordered columns + extra columns)
  {
    const reorderedHeaders = [
      'Internal Note',
      'Applied Date',
      'Player Name',
      'Game ID',
      'Puzzle Number',
      'Puzzle ID',
      'Timestamp',
      'Stat',
      'Fee Amount',
      'Year',
      'From Club',
      'To Club',
      'Goals',
      'Reason',
      'Table Number',
      'Table Numbers',
      'Nationality',
      'Club',
      'Appearances',
      'Step Number',
      'Player ID',
      'Extra Trailing Col',
      'Status',
    ];
    const reorderedRows = [
      reorderedHeaders,
      [
        'note-1',
        '',
        'Luka Modric',
        'top_transfers',
        99,
        '99',
        '2026-12-20T00:00:00Z',
        '€35M',
        35000000,
        '2012',
        'Tottenham',
        'Real Madrid',
        0,
        'Verified',
        '',
        '',
        'Croatia',
        'Real Madrid',
        '',
        '',
        'modric_1',
        'extra',
        'Approved',
      ],
      [
        'note-2',
        '',
        'Pending Reordered',
        'top_transfers',
        99,
        '99',
        '2026-12-20T00:00:00Z',
        '€20M',
        20000000,
        '2015',
        'A',
        'B',
        0,
        'Pending',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'extra',
        'Pending',
      ],
    ];
    const { sheetsApi, batchGetCalls } = createMockOverridesSheetsV4(reorderedRows);
    const { sandbox, mockCache, getSpreadsheetOpenCount } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': createTrackedSheet(reorderedRows) },
      sheetsApi,
      spreadsheetId: 'sheet-overrides-reordered',
    });

    const resReordered = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '99' },
        })
        .getContent()
    );
    assert.strictEqual(resReordered.status, 'success');
    assert.strictEqual(resReordered.overrides.length, 1);
    assert.strictEqual(resReordered.overrides[0].player_name, 'Luka Modric');
    assert.strictEqual(resReordered.overrides[0].from_club, 'Tottenham');
    assert.strictEqual(resReordered.overrides[0].to_club, 'Real Madrid');
    assert.strictEqual(resReordered.overrides[0].player_id, 'modric_1');
    assert.strictEqual(getSpreadsheetOpenCount(), 0);
    // Row fetch range must cover all 23 columns (A2:W2)
    assert.deepStrictEqual(batchGetCalls[batchGetCalls.length - 1].ranges, [
      "'Puzzle Overrides'!A2:W2",
    ]);

    // Subsequent cold override miss uses cached headerMap to query W2:W (Status) and B2:B (Applied Date) directly
    mockCache.remove('overrides_v1_all');
    const callsBefore = batchGetCalls.length;
    const resReordered2 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '99' },
        })
        .getContent()
    );
    assert.strictEqual(resReordered2.overrides.length, 1);
    assert.deepStrictEqual(batchGetCalls[callsBefore].ranges, [
      "'Puzzle Overrides'!W2:W",
      "'Puzzle Overrides'!B2:B",
    ]);
    console.log(
      '  ✓ GAS get_overrides Sheets v4 path handles reordered and extra columns via buildHeaderIndexMap_'
    );
  }

  // 8g. Bounded batchGet range chunking when >50 non-contiguous rows match
  {
    const manyRows = [FULL_OVERRIDE_HEADERS];
    for (let i = 0; i < 65; i++) {
      // Interleave Approved and Pending so every Approved row is a distinct range
      manyRows.push([
        '2026-12-20T00:00:00Z',
        'top_scorers',
        50,
        `Approved Player ${i}`,
        '20 Goals',
        0,
        '2022',
        '',
        'Club',
        20,
        'Verified',
        'Approved',
        '50',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
      manyRows.push([
        '2026-12-20T00:00:00Z',
        'top_scorers',
        50,
        `Pending Player ${i}`,
        '10 Goals',
        0,
        '2022',
        '',
        'Club',
        10,
        'Pending',
        'Pending',
        '50',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
    }
    const { sheetsApi, batchGetCalls } = createMockOverridesSheetsV4(manyRows);
    const { sandbox, getSpreadsheetOpenCount } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': createTrackedSheet(manyRows) },
      sheetsApi,
      spreadsheetId: 'sheet-overrides-chunked',
    });

    const resChunked = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '50' },
        })
        .getContent()
    );
    assert.strictEqual(resChunked.status, 'success');
    assert.strictEqual(resChunked.overrides.length, 65);
    assert.strictEqual(getSpreadsheetOpenCount(), 0);
    // 1 initial filter batchGet + 2 chunked row batchGets (50 + 15)
    assert.strictEqual(batchGetCalls.length, 3);
    assert.strictEqual(batchGetCalls[1].ranges.length, 50);
    assert.strictEqual(batchGetCalls[2].ranges.length, 15);
    console.log(
      '  ✓ GAS get_overrides bounds Sheets v4 batchGet row ranges into chunks of <= 50 ranges'
    );
  }

  // 8h. SpreadsheetApp fallback on batchGet throw, missing spreadsheetId, and incomplete headers (with warning + identical output)
  {
    const fallbackRows = [
      FULL_OVERRIDE_HEADERS,
      [
        '2026-12-20T00:00:00Z',
        'top_transfers',
        12,
        'Cristiano Ronaldo',
        '€94M',
        94000000,
        '2009',
        'Manchester United',
        'Real Madrid',
        0,
        'Verified',
        'Approved',
        '12',
        '',
        '',
        'Portugal',
        'Real Madrid',
        '',
        '',
        'ronaldo_1',
        '',
      ],
    ];

    // Baseline v4 result for parity comparison
    const baselineV4 = createMockOverridesSheetsV4(fallbackRows);
    const baselineEnv = loadGasSandbox({
      sheets: { 'Puzzle Overrides': createTrackedSheet(fallbackRows) },
      sheetsApi: baselineV4.sheetsApi,
      spreadsheetId: 'sheet-parity-1',
    });
    const expectedRes = JSON.parse(
      baselineEnv.sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '12' },
        })
        .getContent()
    );

    // Case 1: batchGet throws -> logs warning and falls back to SpreadsheetApp with identical output
    const throwWarnings = [];
    const throwingV4 = createMockOverridesSheetsV4(fallbackRows, { throwOnBatchGet: true });
    const throwSheet = createTrackedSheet(fallbackRows);
    const throwEnv = loadGasSandbox({
      sheets: { 'Puzzle Overrides': throwSheet },
      sheetsApi: throwingV4.sheetsApi,
      spreadsheetId: 'sheet-throw-1',
      warnLog: throwWarnings,
    });
    const throwRes = JSON.parse(
      throwEnv.sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.deepStrictEqual(throwRes, expectedRes);
    assert.strictEqual(throwEnv.getSpreadsheetOpenCount(), 1);
    assert.strictEqual(throwSheet.stats.getDataRangeCalls, 1);
    assert(
      throwWarnings.some((w) => w.includes('Puzzle Overrides') && w.includes('SpreadsheetApp')),
      'Throwing batchGet must log a warning before falling back to SpreadsheetApp'
    );

    // Case 2: getPersistedSpreadsheetId_() returns '' -> logs warning and falls back to SpreadsheetApp
    const missingIdWarnings = [];
    const unusedV4 = createMockOverridesSheetsV4(fallbackRows);
    const missingIdSheet = createTrackedSheet(fallbackRows);
    const missingIdEnv = loadGasSandbox({
      sheets: { 'Puzzle Overrides': missingIdSheet },
      sheetsApi: unusedV4.sheetsApi,
      spreadsheetId: '',
      warnLog: missingIdWarnings,
    });
    const missingIdRes = JSON.parse(
      missingIdEnv.sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.deepStrictEqual(missingIdRes, expectedRes);
    assert.strictEqual(unusedV4.batchGetCalls.length, 0);
    assert.strictEqual(missingIdEnv.getSpreadsheetOpenCount(), 1);
    assert.strictEqual(missingIdSheet.stats.getDataRangeCalls, 1);
    assert(
      missingIdWarnings.some((w) => w.includes('Puzzle Overrides') && w.includes('SpreadsheetApp')),
      'Missing persisted spreadsheet ID must log a warning before falling back to SpreadsheetApp'
    );

    // Case 3: Header row lacks required columns (legacy 12-col sheet) -> logs warning and falls back
    const legacyHeaders = FULL_OVERRIDE_HEADERS.slice(0, 12);
    const legacyRows = [legacyHeaders, fallbackRows[1].slice(0, 12)];
    const legacyWarnings = [];
    const legacyV4 = createMockOverridesSheetsV4(legacyRows);
    const legacySheet = createTrackedSheet(legacyRows);
    const legacyEnv = loadGasSandbox({
      sheets: { 'Puzzle Overrides': legacySheet },
      sheetsApi: legacyV4.sheetsApi,
      spreadsheetId: 'sheet-legacy-12col',
      warnLog: legacyWarnings,
    });
    const legacyRes = JSON.parse(
      legacyEnv.sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.strictEqual(legacyRes.status, 'success');
    assert.strictEqual(legacyRes.overrides.length, 1);
    assert.strictEqual(legacyRes.overrides[0].player_name, 'Cristiano Ronaldo');
    assert.strictEqual(legacyEnv.getSpreadsheetOpenCount(), 1);
    assert.strictEqual(legacySheet.stats.getDataRangeCalls, 1);
    assert(
      legacyWarnings.some((w) => w.includes('lacks required columns')),
      'Incomplete header row must log a warning and fall back to SpreadsheetApp'
    );
    console.log(
      '  ✓ GAS get_overrides logs a warning and falls back cleanly to SpreadsheetApp on v4 error, missing ID, or incomplete headers'
    );
  }

  // 8i. Regression guard: get_overrides must attempt Sheets v4 projected read before SpreadsheetApp fallback
  {
    const gasSource = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
    const getOverridesStart = gasSource.indexOf("if (params && params.action === 'get_overrides')");
    assert(getOverridesStart !== -1, 'Expected get_overrides handler in google-apps-script.js');
    const getOverridesBlock = gasSource.slice(getOverridesStart, getOverridesStart + 4000);
    const v4HelperIdx = getOverridesBlock.indexOf('readApprovedOverridesViaSheetsV4_(');
    const persistedIdIdx = getOverridesBlock.indexOf('getPersistedSpreadsheetId_()');
    const hasBatchGetIdx = getOverridesBlock.indexOf("hasSheetsValuesMethod_('batchGet')");
    const fallbackOpenIdx = getOverridesBlock.indexOf('getActiveSpreadsheetAndPersistId_()');
    assert(
      v4HelperIdx !== -1 && persistedIdIdx !== -1 && hasBatchGetIdx !== -1,
      'get_overrides must invoke readApprovedOverridesViaSheetsV4_ with getPersistedSpreadsheetId_() and hasSheetsValuesMethod_("batchGet")'
    );
    assert(
      fallbackOpenIdx !== -1 && v4HelperIdx < fallbackOpenIdx,
      'get_overrides must attempt Sheets v4 projected read before falling back to getActiveSpreadsheetAndPersistId_()'
    );
    console.log(
      '  ✓ Regression guard: get_overrides prioritizes Sheets v4 projected reads ahead of SpreadsheetApp fallback'
    );
  }

  // ------------------------------------------------------------------
  // 8j. Sharded cache indexes & oversized OVERRIDE_KEYS_CACHE_KEY (> 95 KiB)
  // ------------------------------------------------------------------
  {
    const warnLog = [];
    const { sandbox, mockCache } = loadGasSandbox({ warnLog });

    // 1. safeCachePutJson_ warns when skipping payloads > CACHE_MAX_BYTES
    const hugePayload = { blob: 'x'.repeat(100 * 1024) };
    const hugeOk = sandbox.safeCachePutJson_('oversized_test_key', hugePayload, 300);
    assert.strictEqual(hugeOk, false, 'Oversized payload must return false');
    assert(
      warnLog.some((w) => w.includes('oversized_test_key') && w.includes('CACHE_MAX_BYTES')),
      'safeCachePutJson_ must log a warning when payload exceeds CACHE_MAX_BYTES'
    );

    // 2. Small map stays inline under baseKey (single-read fast path)
    const toHostLookup = (r) => ({ hit: r.hit, found: r.found, value: r.value });
    const smallMap = { 'top_transfers|1|eden hazard|': 1, 'top_transfers|2|kaka|': 1 };
    assert.strictEqual(sandbox.putShardedCacheIndex_('small_idx_test', smallMap, 300), true);
    const storedSmall = JSON.parse(mockCache.store.get('small_idx_test'));
    assert.strictEqual(storedSmall.__sharded, undefined, 'Small maps must remain inline');
    assert.deepStrictEqual(
      toHostLookup(
        sandbox.getShardedCacheIndexEntry_('small_idx_test', 'top_transfers|1|eden hazard|')
      ),
      { hit: true, found: true, value: 1 }
    );
    assert.deepStrictEqual(
      toHostLookup(
        sandbox.getShardedCacheIndexEntry_('small_idx_test', 'top_transfers|99|missing|')
      ),
      { hit: true, found: false, value: undefined }
    );

    // 3. Oversized map (> 95 KiB) shards cleanly into versioned FNV-1a buckets
    const bigMap = {};
    for (let i = 0; i < 2200; i++) {
      bigMap[`top_transfers|${1000 + i}|synthetic player number ${String(i).padStart(4, '0')}|`] =
        1;
    }
    const rawBigBytes = Buffer.byteLength(JSON.stringify(bigMap), 'utf8');
    assert(rawBigBytes > 95 * 1024, `Test map must exceed 95 KiB (got ${rawBigBytes} bytes)`);
    assert.strictEqual(sandbox.putShardedCacheIndex_('big_idx_test', bigMap, 300), true);

    const manifest = JSON.parse(mockCache.store.get('big_idx_test'));
    assert.strictEqual(manifest.__sharded, true, 'Oversized map must store a sharded manifest');
    assert(typeof manifest.v === 'string' && manifest.v.length > 0, 'Manifest must have version');
    assert(manifest.b >= 2 && manifest.b <= 32, `Expected 2..32 shards, got ${manifest.b}`);
    for (let b = 0; b < manifest.b; b++) {
      const shardRaw = mockCache.store.get(`big_idx_test_s_${manifest.v}_${b}`);
      assert(typeof shardRaw === 'string', `Shard ${b} must exist`);
      assert(
        Buffer.byteLength(shardRaw, 'utf8') <= 95 * 1024,
        `Shard ${b} must fit within CACHE_MAX_BYTES`
      );
    }

    // Lookups hit existing and absent keys accurately
    assert.deepStrictEqual(
      toHostLookup(
        sandbox.getShardedCacheIndexEntry_(
          'big_idx_test',
          'top_transfers|1042|synthetic player number 0042|'
        )
      ),
      { hit: true, found: true, value: 1 }
    );
    assert.deepStrictEqual(
      toHostLookup(
        sandbox.getShardedCacheIndexEntry_('big_idx_test', 'top_transfers|9999|brand new player|')
      ),
      { hit: true, found: false, value: undefined }
    );

    // Single-shard incremental update only writes 1 shard (no putAll rewrite)
    const putsBefore = mockCache.ops.puts;
    const putAllsBefore = mockCache.ops.putAlls;
    assert.strictEqual(
      sandbox.updateShardedCacheIndexEntry_(
        'big_idx_test',
        'top_transfers|9999|brand new player|',
        1,
        300
      ),
      true
    );
    assert.strictEqual(mockCache.ops.puts - putsBefore, 1, 'Incremental update writes 1 shard');
    assert.strictEqual(mockCache.ops.putAlls - putAllsBefore, 0, 'Incremental update skips putAll');
    assert.deepStrictEqual(
      toHostLookup(
        sandbox.getShardedCacheIndexEntry_('big_idx_test', 'top_transfers|9999|brand new player|')
      ),
      { hit: true, found: true, value: 1 }
    );

    // Single-shard LRU eviction returns cache miss (hit: false), NOT a false negative
    const evictedKey = 'top_transfers|1042|synthetic player number 0042|';
    const evictedBucket = sandbox.hashFnv1aBucket_(evictedKey, manifest.b);
    const evictedShardKey = `big_idx_test_s_${manifest.v}_${evictedBucket}`;
    mockCache.store.delete(evictedShardKey);
    assert.deepStrictEqual(
      toHostLookup(sandbox.getShardedCacheIndexEntry_('big_idx_test', evictedKey)),
      { hit: false, found: false, value: undefined },
      'Evicted shard must return cache miss rather than false negative'
    );

    // Incremental update hitting an evicted shard clears the manifest so next call rebuilds
    assert.strictEqual(
      sandbox.updateShardedCacheIndexEntry_('big_idx_test', evictedKey, 1, 300),
      false
    );
    assert.strictEqual(
      mockCache.store.has('big_idx_test'),
      false,
      'Missing shard during incremental update must remove manifest key'
    );

    // Incremental update that overflows CACHE_MAX_BYTES removes the manifest key
    assert.strictEqual(sandbox.putShardedCacheIndex_('overflow_idx_test', bigMap, 300), true);
    assert.strictEqual(
      sandbox.updateShardedCacheIndexEntry_(
        'overflow_idx_test',
        'top_transfers|9999|huge entry|',
        'z'.repeat(96 * 1024),
        300
      ),
      false
    );
    assert.strictEqual(
      mockCache.store.has('overflow_idx_test'),
      false,
      'Shard overflow during incremental update must remove manifest key'
    );

    // End-to-end handleVarCheck with >95 KiB Puzzle Overrides (both SpreadsheetApp and Sheets v4)
    const ovHeaders = [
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
    const buildLargeOverrideRows = () => {
      const rows = [ovHeaders];
      for (let i = 0; i < 2200; i++) {
        rows.push([
          '2026-01-01T00:00:00.000Z',
          'top_transfers',
          1000 + i,
          `Existing Player ${String(i).padStart(4, '0')}`,
          '€50M',
          50000000,
          '2020',
          'Club A',
          'Club B',
          0,
          'Verified',
          'Approved',
          String(1000 + i),
          0,
          '',
          '',
          '',
          '',
          0,
          '',
          '',
        ]);
      }
      return rows;
    };

    // 3a. SpreadsheetApp fallback path
    const largeRows = buildLargeOverrideRows();
    const ovSheet = createTrackedSheet(largeRows);
    const varReviewsSheet = createTrackedSheet([
      [
        'Timestamp',
        'Game ID',
        'Puzzle Number',
        'Theme',
        'Guess',
        'Context',
        'Accepted',
        'Reason',
        'Model',
        'Tier',
      ],
    ]);
    const varEnv = loadGasSandbox({
      sheets: {
        'Puzzle Overrides': ovSheet,
        'VAR Reviews': varReviewsSheet,
      },
    });
    const postVar = (env, guess, puzzleNum) =>
      JSON.parse(
        env.sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                puzzleNum,
                puzzle_id: String(puzzleNum),
                guess,
                theme: 'Real Madrid',
                context: 'Club mode. Cutoff: €30M',
                visitorId: `vis-${puzzleNum}`,
              }),
            },
          })
          .getContent()
      );

    // Cold call scans sheet once, appends new row, and shards override_keys_v1
    const res1 = postVar(varEnv, 'Jude Bellingham', 9001);
    assert.strictEqual(res1.accepted, true);
    assert.strictEqual(ovSheet.stats.getDataRangeCalls, 1, 'Cold VAR check scans sheet once');
    assert.strictEqual(ovSheet.stats.appendCalls, 1, 'New override appended once');
    const ovManifest = JSON.parse(varEnv.mockCache.store.get('override_keys_v1'));
    assert.strictEqual(ovManifest.__sharded, true, 'override_keys_v1 must be sharded above 95 KiB');

    // Warm call for another NEW player -> 0 full-sheet reads, 1 append, single-shard update
    const res2 = postVar(varEnv, 'Kylian Mbappe', 9002);
    assert.strictEqual(res2.accepted, true);
    assert.strictEqual(
      ovSheet.stats.getDataRangeCalls,
      1,
      'Warm VAR check on sharded index must perform 0 additional full-sheet reads'
    );
    assert.strictEqual(ovSheet.stats.appendCalls, 2);
    const ovManifestAfterWarm = JSON.parse(varEnv.mockCache.store.get('override_keys_v1'));
    assert.strictEqual(
      ovManifestAfterWarm.v,
      ovManifest.v,
      'Warm incremental override staging must update only 1 shard without re-sharding manifest version'
    );
    assert.deepStrictEqual(
      toHostLookup(
        varEnv.sandbox.getShardedCacheIndexEntry_(
          'override_keys_v1',
          'top_transfers|9002|kylian mbappe|'
        )
      ),
      { hit: true, found: true, value: 1 }
    );

    // Warm call for an ALREADY-STAGED player -> 0 full-sheet reads and 0 appends
    const res3 = postVar(varEnv, 'Existing Player 0042', 1042);
    assert.strictEqual(res3.accepted, true);
    assert.strictEqual(ovSheet.stats.getDataRangeCalls, 1, 'Duplicate hit performs 0 sheet reads');
    assert.strictEqual(ovSheet.stats.appendCalls, 2, 'Duplicate hit performs 0 appends');

    // Manifest deletion via invalidateOverridesCache_ invalidates all shards in O(1)
    varEnv.sandbox.invalidateOverridesCache_('top_transfers');
    assert.strictEqual(varEnv.mockCache.store.has('override_keys_v1'), false);
    assert.deepStrictEqual(
      toHostLookup(
        varEnv.sandbox.getShardedCacheIndexEntry_(
          'override_keys_v1',
          'top_transfers|9002|kylian mbappe|'
        )
      ),
      { hit: false, found: false, value: undefined }
    );

    // 3b. Sheets v4 fast path with >95 KiB Puzzle Overrides
    const v4LargeRows = buildLargeOverrideRows();
    let v4FullOverrideReads = 0;
    let v4OverrideAppends = 0;
    const v4SheetsApi = {
      Spreadsheets: {
        Values: {
          get: (_sid, range) => {
            if (range === "'Puzzle Overrides'") {
              v4FullOverrideReads += 1;
              return { values: v4LargeRows.map((r) => [...r]) };
            }
            if (range === "'Puzzle Overrides'!1:1") {
              return { values: [[...ovHeaders]] };
            }
            if (range === "'VAR Reviews'!1:1") {
              return {
                values: [
                  [
                    'Timestamp',
                    'Game ID',
                    'Puzzle Number',
                    'Theme',
                    'Guess',
                    'Context',
                    'Accepted',
                    'Reason',
                    'Model',
                    'Tier',
                  ],
                ],
              };
            }
            return { values: [] };
          },
          append: (body, _sid, range) => {
            if (range.startsWith("'Puzzle Overrides'")) {
              v4OverrideAppends += 1;
              v4LargeRows.push([...body.values[0]]);
            }
            return {};
          },
        },
      },
    };
    const v4Env = loadGasSandbox({
      sheetsApi: v4SheetsApi,
      spreadsheetId: 'sheet-v4-sharded-ov',
    });
    postVar(v4Env, 'Vinicius Junior', 9010);
    assert.strictEqual(v4FullOverrideReads, 1, 'Cold v4 VAR check reads Puzzle Overrides once');
    assert.strictEqual(v4OverrideAppends, 1);
    const v4Manifest = JSON.parse(v4Env.mockCache.store.get('override_keys_v1'));
    assert.strictEqual(v4Manifest.__sharded, true, 'v4 path must shard oversized override_keys_v1');

    // Warm v4 calls: 0 full-sheet reads for both new and duplicate overrides
    postVar(v4Env, 'Rodrygo Goes', 9011);
    assert.strictEqual(v4FullOverrideReads, 1, 'Warm v4 new override performs 0 full-sheet reads');
    assert.strictEqual(v4OverrideAppends, 2);

    postVar(v4Env, 'Existing Player 0100', 1100);
    assert.strictEqual(v4FullOverrideReads, 1, 'Warm v4 duplicate performs 0 full-sheet reads');
    assert.strictEqual(v4OverrideAppends, 2, 'Warm v4 duplicate performs 0 appends');

    console.log(
      '  ✓ Sharded cache indexes keep >95 KiB OVERRIDE_KEYS_CACHE_KEY warm across Sheets v4 & SpreadsheetApp with 0 full-sheet reads'
    );
  }

  // ------------------------------------------------------------------
  // 8b. Sharded cache concurrency, locking, and membership read fencing
  // ------------------------------------------------------------------
  {
    const toHostLookup = (r) => ({
      hit: r.hit,
      found: r.found,
      value: Array.isArray(r.value) ? Array.from(r.value) : r.value,
    });

    // 1. Same-millisecond multi-sandbox version uniqueness (both Math.random & Utilities.getUuid)
    const sharedCache = createMockCache();
    const bigMap = {};
    for (let i = 0; i < 2200; i++) {
      bigMap[`member_${String(i).padStart(4, '0')}_abcdefghijk1234567890`] = ['LGA111'];
    }
    const fixedNow = 1700000000000;
    const sbA = loadGasSandbox({ cache: sharedCache });
    const sbB = loadGasSandbox({ cache: sharedCache });
    vm.runInContext(`Date.now = () => ${fixedNow};`, sbA.sandbox);
    vm.runInContext(`Date.now = () => ${fixedNow};`, sbB.sandbox);

    assert.strictEqual(sbA.sandbox.putShardedCacheIndex_('concurrent_idx_rand', bigMap, 300), true);
    const manifestA = JSON.parse(sharedCache.store.get('concurrent_idx_rand'));
    assert.strictEqual(sbB.sandbox.putShardedCacheIndex_('concurrent_idx_rand', bigMap, 300), true);
    const manifestB = JSON.parse(sharedCache.store.get('concurrent_idx_rand'));
    assert.notStrictEqual(
      manifestA.v,
      manifestB.v,
      'Independent executions in the same millisecond must generate distinct shard versions'
    );
    for (let b = 0; b < manifestA.b; b++) {
      const keyA = `concurrent_idx_rand_s_${manifestA.v}_${b}`;
      const keyB = `concurrent_idx_rand_s_${manifestB.v}_${b}`;
      assert.notStrictEqual(keyA, keyB, 'Shard keys must not collide across sandboxes');
      assert(keyA.length < 100 && keyB.length < 100, 'Shard keys must remain compact');
      assert(sharedCache.store.has(keyA), `Sandbox A shard ${b} must remain intact`);
      assert(sharedCache.store.has(keyB), `Sandbox B shard ${b} must exist`);
    }

    // Also verify Utilities.getUuid() entropy path
    let uuidSeq = 0;
    const sbUuidA = loadGasSandbox({
      cache: sharedCache,
      utilities: {
        getUuid: () => `1111111${++uuidSeq}-aaaa-4bbb-8ccc-000000000001`,
      },
    });
    const sbUuidB = loadGasSandbox({
      cache: sharedCache,
      utilities: {
        getUuid: () => `2222222${++uuidSeq}-dddd-4eee-8fff-000000000002`,
      },
    });
    vm.runInContext(`Date.now = () => ${fixedNow};`, sbUuidA.sandbox);
    vm.runInContext(`Date.now = () => ${fixedNow};`, sbUuidB.sandbox);
    const vUuidA = sbUuidA.sandbox.nextShardedCacheIndexVersion_();
    const vUuidB = sbUuidB.sandbox.nextShardedCacheIndexVersion_();
    assert.notStrictEqual(vUuidA, vUuidB, 'Utilities.getUuid() must produce unique versions');
    assert(vUuidA.length <= 24 && vUuidB.length <= 24, 'UUID-backed version must stay compact');

    // 2. Unlocked updateShardedCacheIndexEntry_ acquires DocumentLock, avoids nesting, and invalidates on busy lock
    let docTryLockCalls = 0;
    let docReleaseLockCalls = 0;
    let docLockBusy = false;
    const trackedLockService = {
      getDocumentLock: () => ({
        tryLock: () => {
          docTryLockCalls += 1;
          return !docLockBusy;
        },
        releaseLock: () => {
          docReleaseLockCalls += 1;
        },
      }),
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    };
    const lockEnv = loadGasSandbox({ lockService: trackedLockService });
    assert.strictEqual(lockEnv.sandbox.putShardedCacheIndex_('locked_idx_test', bigMap, 300), true);

    // 2a. Unlocked call acquires and releases DocumentLock
    assert.strictEqual(
      lockEnv.sandbox.updateShardedCacheIndexEntry_(
        'locked_idx_test',
        'member_new_1',
        ['LGA111'],
        300
      ),
      true
    );
    assert.strictEqual(docTryLockCalls, 1, 'Unlocked shard update must acquire DocumentLock');
    assert.strictEqual(docReleaseLockCalls, 1, 'Unlocked shard update must release DocumentLock');
    assert.deepStrictEqual(
      toHostLookup(lockEnv.sandbox.getShardedCacheIndexEntry_('locked_idx_test', 'member_new_1')),
      { hit: true, found: true, value: ['LGA111'] }
    );

    // 2b. Caller already holding DocumentLock avoids nested tryLock/releaseLock
    const outerLock = lockEnv.sandbox.acquireSheetWriteLock_(5000);
    assert.strictEqual(outerLock.acquired, true);
    const tryBeforeNested = docTryLockCalls;
    const releaseBeforeNested = docReleaseLockCalls;
    assert.strictEqual(
      lockEnv.sandbox.updateShardedCacheIndexEntry_(
        'locked_idx_test',
        'member_new_2',
        ['LGB222'],
        300
      ),
      true
    );
    assert.strictEqual(
      docTryLockCalls,
      tryBeforeNested,
      'Nested shard update inside DocumentLock must not call tryLock again'
    );
    assert.strictEqual(
      docReleaseLockCalls,
      releaseBeforeNested,
      'Nested shard update inside DocumentLock must not call releaseLock'
    );
    lockEnv.sandbox.releaseSheetWriteLock_(outerLock, 'Outer Test Lock');
    assert.strictEqual(docReleaseLockCalls, releaseBeforeNested + 1);

    // 2c. Busy DocumentLock invalidates baseKey and returns false
    docLockBusy = true;
    assert.strictEqual(
      lockEnv.sandbox.updateShardedCacheIndexEntry_(
        'locked_idx_test',
        'member_new_3',
        ['LGC333'],
        300
      ),
      false,
      'Busy DocumentLock must fail closed on unlocked shard update'
    );
    assert.strictEqual(
      lockEnv.mockCache.store.has('locked_idx_test'),
      false,
      'Busy DocumentLock fallback must remove baseKey manifest from cache'
    );

    // 3. Private league mutations update membership cache & bump generation inside DocumentLock,
    //    and preloaded snapshot builds skip redundant post-lock membership rewrites
    const todayUtc = new Date().toISOString().slice(0, 10);
    const pidA = 'participant_alpha_0001';
    const pidB = 'participant_bravo_0002';
    const leaguesHeader = [
      'League Code',
      'League Name',
      'Created By',
      'Created At',
      'Last Active At',
    ];
    const membersHeader = ['League Code', 'Participant ID', 'Player Name', 'Joined At', 'Status'];
    const lbHeader = [
      'UTC Date',
      'Participant ID',
      'Player Name',
      'Game ID',
      'Raw Score',
      'Max Score',
      'Normalized Points',
      'Updated At',
    ];
    const sharedSheets = {
      Private_Leagues: createTrackedSheet([leaguesHeader]),
      Private_League_Members: createTrackedSheet([membersHeader]),
      Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
    };
    const plCache = createMockCache();
    let genAtRelease = null;
    let membersCacheAtRelease = null;
    let onNextRelease = null;
    const plLockService = {
      getDocumentLock: () => ({
        tryLock: () => true,
        releaseLock: () => {
          genAtRelease = plCache.store.get('priv_league_v1_active_members_gen') || null;
          membersCacheAtRelease = plCache.store.get('priv_league_v1_active_members') || null;
          if (typeof onNextRelease === 'function') {
            const cb = onNextRelease;
            onNextRelease = null;
            cb();
          }
        },
      }),
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    };
    const plEnv = loadGasSandbox({
      sheets: sharedSheets,
      cache: plCache,
      lockService: plLockService,
    });

    // 3a. Create league with includeSnapshotPeriod='daily': cache updated before releaseLock,
    //     and post-lock preloaded snapshot does not overwrite a newer cache state
    const createRes = JSON.parse(
      plEnv.sandbox
        .handleCreatePrivateLeague_({
          participantId: pidA,
          nickname: 'Alpha',
          leagueName: 'Concurrency FC',
          utcDate: todayUtc,
          includeSnapshotPeriod: 'daily',
        })
        .getContent()
    );
    assert.strictEqual(createRes.status, 'success');
    const createdCode = createRes.league.code;
    assert(genAtRelease !== null, 'Create must bump generation token inside DocumentLock');
    assert(
      membersCacheAtRelease !== null &&
        JSON.parse(membersCacheAtRelease)[pidA].includes(createdCode),
      'Create must update active members cache inside DocumentLock before releaseLock'
    );
    const genAfterCreate = plCache.store.get('priv_league_v1_active_members_gen');

    // 3b. Join league with includeSnapshotPeriod='daily': verify locked update + preloaded snapshot skips rewrite
    const sentinelGen = JSON.stringify('sentinel_gen_after_release');
    const sentinelMap = JSON.stringify({ sentinel_user: ['ZZZ999'] });
    onNextRelease = () => {
      // Simulate another locked mutation completing immediately after join releases DocumentLock
      plCache.store.set('priv_league_v1_active_members_gen', sentinelGen);
      plCache.store.set('priv_league_v1_active_members', sentinelMap);
    };
    const joinRes = JSON.parse(
      plEnv.sandbox
        .handleJoinPrivateLeague_({
          participantId: pidB,
          nickname: 'Bravo',
          leagueCode: createdCode,
          utcDate: todayUtc,
          includeSnapshotPeriod: 'daily',
        })
        .getContent()
    );
    assert.strictEqual(joinRes.status, 'success');
    assert.notStrictEqual(
      genAtRelease,
      genAfterCreate,
      'Join must bump generation token inside DocumentLock'
    );
    assert(
      JSON.parse(membersCacheAtRelease)[pidB].includes(createdCode),
      'Join must update active members cache inside DocumentLock before releaseLock'
    );
    assert.strictEqual(
      plCache.store.get('priv_league_v1_active_members'),
      sentinelMap,
      'buildAndCachePrivateLeagueSnapshot_ with preloaded rows must not overwrite active members cache after lock release'
    );

    // 3c. Leave league updates membership cache & bumps generation inside DocumentLock
    const leaveRes = JSON.parse(
      plEnv.sandbox
        .handleLeavePrivateLeague_({
          participantId: pidB,
          leagueCode: createdCode,
        })
        .getContent()
    );
    assert.strictEqual(leaveRes.status, 'success');
    assert.notStrictEqual(
      genAtRelease,
      sentinelGen,
      'Leave must bump generation token inside DocumentLock'
    );
    assert.strictEqual(
      JSON.parse(membersCacheAtRelease)[pidB],
      undefined,
      'Leave must remove participant from active members cache inside DocumentLock'
    );

    // 4. Stale lock-free leaderboard read is fenced against concurrent join and leave mutations
    const writerEnv = loadGasSandbox({
      sheets: sharedSheets,
      cache: plCache,
    });
    const origMembersGetRange = sharedSheets.Private_League_Members.getRange;
    let onMembersReadOnce = null;
    sharedSheets.Private_League_Members.getRange = (r, c, nr, nc) => {
      const range = origMembersGetRange(r, c, nr, nc);
      const origGetValues = range.getValues;
      return {
        ...range,
        getValues: () => {
          const snapshotBeforeMutation = origGetValues();
          if (typeof onMembersReadOnce === 'function') {
            const cb = onMembersReadOnce;
            onMembersReadOnce = null;
            cb();
          }
          return snapshotBeforeMutation;
        },
      };
    };

    // 4a. Leaderboard cache miss overlaps concurrent join of pidB -> stale read must NOT clobber pidB
    plCache.store.delete(plEnv.sandbox.getPrivateLeagueCacheKey_(createdCode, 'daily', todayUtc));
    onMembersReadOnce = () => {
      const concurrentJoin = JSON.parse(
        writerEnv.sandbox
          .handleJoinPrivateLeague_({
            participantId: pidB,
            nickname: 'Bravo',
            leagueCode: createdCode,
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(concurrentJoin.status, 'success');
    };
    const staleJoinLbRes = JSON.parse(
      plEnv.sandbox
        .handleGetPrivateLeagueLeaderboard_(createdCode, 'daily', pidA, todayUtc)
        .getContent()
    );
    assert.strictEqual(staleJoinLbRes.status, 'success');
    assert.deepStrictEqual(
      toHostLookup(plEnv.sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', pidB)),
      { hit: true, found: true, value: [createdCode] },
      'Stale leaderboard read must not overwrite concurrent join in active members cache'
    );
    assert.deepStrictEqual(
      JSON.parse(plCache.store.get(`priv_league_v1_member_${pidB}`)),
      [createdCode],
      'Stale leaderboard read must not overwrite concurrent join in per-participant cache'
    );

    // 4b. Leaderboard cache miss overlaps concurrent leave of pidB -> stale read must NOT resurrect pidB
    plCache.store.delete(plEnv.sandbox.getPrivateLeagueCacheKey_(createdCode, 'daily', todayUtc));
    onMembersReadOnce = () => {
      const concurrentLeave = JSON.parse(
        writerEnv.sandbox
          .handleLeavePrivateLeague_({
            participantId: pidB,
            leagueCode: createdCode,
          })
          .getContent()
      );
      assert.strictEqual(concurrentLeave.status, 'success');
    };
    const staleLeaveLbRes = JSON.parse(
      plEnv.sandbox
        .handleGetPrivateLeagueLeaderboard_(createdCode, 'daily', pidA, todayUtc)
        .getContent()
    );
    assert.strictEqual(staleLeaveLbRes.status, 'success');
    assert.deepStrictEqual(
      toHostLookup(plEnv.sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', pidB)),
      { hit: true, found: false, value: undefined },
      'Stale leaderboard read must not resurrect concurrent leave in active members cache'
    );
    assert.deepStrictEqual(
      JSON.parse(plCache.store.get(`priv_league_v1_member_${pidB}`)),
      [],
      'Stale leaderboard read must not overwrite concurrent leave in per-participant cache'
    );

    // 4c. touchPrivateLeaguesLastActiveForParticipant_ cold rebuild overlaps concurrent join -> fenced
    plCache.store.delete('priv_league_v1_active_members');
    plCache.store.delete(`priv_league_v1_member_${pidB}`);
    onMembersReadOnce = () => {
      const concurrentRejoin = JSON.parse(
        writerEnv.sandbox
          .handleJoinPrivateLeague_({
            participantId: pidB,
            nickname: 'Bravo',
            leagueCode: createdCode,
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(concurrentRejoin.status, 'success');
    };
    plEnv.sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      null,
      '',
      pidB,
      todayUtc,
      new Date().toISOString()
    );
    assert.deepStrictEqual(
      toHostLookup(plEnv.sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', pidB)),
      { hit: true, found: true, value: [createdCode] },
      'Stale Last Active At touch must not overwrite concurrent join in active members cache'
    );
    assert.deepStrictEqual(
      JSON.parse(plCache.store.get(`priv_league_v1_member_${pidB}`)),
      [createdCode],
      'Stale Last Active At touch must not overwrite concurrent join in per-participant cache'
    );

    // 4d. pruneInactivePrivateLeaguesInDoc_ bumps generation token and clears active members cache
    const genBeforePrune = plCache.store.get('priv_league_v1_active_members_gen');
    const oldIso = '2020-01-01T00:00:00.000Z';
    sharedSheets.Private_Leagues.appendRow(["'OLD999", 'Ancient League', pidA, oldIso, oldIso]);
    sharedSheets.Private_League_Members.appendRow(["'OLD999", pidA, 'Alpha', oldIso, 'active']);
    const pruneResult = plEnv.sandbox.pruneInactivePrivateLeaguesInDoc_(
      plEnv.sandbox.SpreadsheetApp.getActiveSpreadsheet(),
      Date.now(),
      null
    );
    assert.strictEqual(pruneResult.prunedLeagues, 1);
    assert.strictEqual(
      plCache.store.has('priv_league_v1_active_members'),
      false,
      'Prune must clear active members cache'
    );
    assert.notStrictEqual(
      plCache.store.get('priv_league_v1_active_members_gen'),
      genBeforePrune,
      'Prune must bump generation token to fence in-flight lock-free reads'
    );

    console.log(
      '  ✓ Sharded cache versions are unique same-ms, incremental updates guard DocumentLock, and stale reads are fenced'
    );
  }

  // ------------------------------------------------------------------
  // 8b. Private League Prune: members-first timeout safety, orphan sweep,
  //     joined quota checks, targeted cache eviction, and chunked removeAll
  // ------------------------------------------------------------------
  {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const todayUtc = '2026-12-30';
    const freshIso = '2026-12-28T12:00:00.000Z';
    const staleIso = '2020-01-01T00:00:00.000Z';
    const leaguesHeader = [
      'League Code',
      'League Name',
      'Created By',
      'Created At',
      'Last Active At',
    ];
    const membersHeader = ['League Code', 'Participant ID', 'Player Name', 'Joined At', 'Status'];
    const lbHeader = [
      'UTC Date',
      'Participant ID',
      'Player Name',
      'Game ID',
      'Raw Score',
      'Max Score',
      'Normalized Points',
      'Updated At',
    ];

    // 8b.1 Timeout safety: timer expires after member compaction and before Private_Leagues deletion
    {
      const sheets = {
        Private_Leagues: createTrackedSheet([
          leaguesHeader,
          ["'LIVE01", 'Live League', 'p_live_001', freshIso, freshIso],
          ["'OLD001", 'Expired League', 'p_old_001', staleIso, staleIso],
        ]),
        Private_League_Members: createTrackedSheet([
          membersHeader,
          ["'LIVE01", 'p_live_001', 'Live', freshIso, 'active'],
          ["'OLD001", 'p_old_001', 'OldOne', staleIso, 'active'],
        ]),
        Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
      };
      const cache = createMockCache();
      const env = loadGasSandbox({ sheets, cache });
      const doc = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

      // Trigger timer expiration right after Private_League_Members.deleteRows completes
      let expired = false;
      const origDeleteRows = sheets.Private_League_Members.deleteRows;
      sheets.Private_League_Members.deleteRows = (startRow, numRows) => {
        origDeleteRows(startRow, numRows);
        expired = true;
      };
      const timer = { isExpired: () => expired };

      cache.store.set('priv_league_v1_active_members', JSON.stringify({ p_old_001: ['OLD001'] }));
      cache.store.set(
        `priv_league_v1_OLD001_daily_${todayUtc}`,
        JSON.stringify({ ranked: [], league: { code: 'OLD001' } })
      );
      cache.store.set(
        `priv_league_v1_OLD001_weekly_${todayUtc}`,
        JSON.stringify({ ranked: [], league: { code: 'OLD001' } })
      );
      cache.store.set('priv_league_v1_notfound_OLD001', JSON.stringify({ notFound: true }));
      cache.store.set('priv_league_v1_member_p_old_001', JSON.stringify(['OLD001']));

      const firstRun = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs, timer);
      assert.strictEqual(
        firstRun.partial,
        true,
        'Timeout before Private_Leagues deletion must return partial=true'
      );
      assert.strictEqual(
        firstRun.prunedLeagues,
        0,
        'Private_Leagues must not be mutated after timer expires'
      );
      assert.strictEqual(
        firstRun.prunedLeagueMembers,
        1,
        'Member row must be pruned before Private_Leagues'
      );

      // Zero orphaned rows in Private_League_Members; OLD001 still in Private_Leagues for safe retry
      const membersAfterFirst = sheets.Private_League_Members.getDataRange().getValues();
      const leaguesAfterFirst = sheets.Private_Leagues.getDataRange().getValues();
      assert.strictEqual(membersAfterFirst.length, 2, 'Only header + LIVE01 member remain');
      assert.strictEqual(membersAfterFirst[1][0], "'LIVE01");
      assert.strictEqual(
        leaguesAfterFirst.length,
        3,
        'OLD001 remains in Private_Leagues until retry'
      );
      assert.strictEqual(
        cache.store.has('priv_league_v1_member_p_old_001'),
        false,
        'Affected participant cache evicted'
      );
      assert.strictEqual(
        cache.store.has(`priv_league_v1_OLD001_daily_${todayUtc}`),
        false,
        'Daily cache evicted'
      );

      // Retry with fresh timer completes Private_Leagues deletion cleanly
      const secondRun = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs, {
        isExpired: () => false,
      });
      assert.strictEqual(secondRun.partial, false);
      assert.strictEqual(secondRun.prunedLeagues, 1);
      assert.strictEqual(secondRun.prunedLeagueMembers, 0);
      const leaguesAfterSecond = sheets.Private_Leagues.getDataRange().getValues();
      assert.strictEqual(leaguesAfterSecond.length, 2);
      assert.strictEqual(leaguesAfterSecond[1][0], "'LIVE01");
    }

    // 8b.2 Timeout during member scan before compaction: neither sheet mutated, zero orphans
    {
      const sheets = {
        Private_Leagues: createTrackedSheet([
          leaguesHeader,
          ["'OLD010", 'Expired Ten', 'p_old_010', staleIso, staleIso],
        ]),
        Private_League_Members: createTrackedSheet([
          membersHeader,
          ["'OLD010", 'p_old_010', 'OldTen', staleIso, 'active'],
        ]),
        Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
      };
      const cache = createMockCache();
      const env = loadGasSandbox({ sheets, cache });
      const doc = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

      // Expire right before member compaction loop checks timer
      let expired = false;
      const origGetDataRange = sheets.Private_League_Members.getDataRange;
      sheets.Private_League_Members.getDataRange = () => {
        const res = origGetDataRange();
        expired = true;
        return res;
      };
      const res = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs, {
        isExpired: () => expired,
      });
      assert.strictEqual(res.partial, true);
      assert.strictEqual(res.prunedLeagues, 0);
      assert.strictEqual(res.prunedLeagueMembers, 0);
      assert.strictEqual(
        sheets.Private_Leagues.getDataRange().getValues().length,
        2,
        'Private_Leagues untouched on member scan timeout'
      );
      assert.strictEqual(
        origGetDataRange().getValues().length,
        2,
        'Private_League_Members untouched on member scan timeout'
      );
    }

    // 8b.3 Orphan sweep when zero leagues are newly pruned
    {
      const sheets = {
        Private_Leagues: createTrackedSheet([
          leaguesHeader,
          ["'LIVE02", 'Live Two', 'p_live_002', freshIso, freshIso],
        ]),
        Private_League_Members: createTrackedSheet([
          membersHeader,
          ["'LIVE02", 'p_live_002', 'LiveTwo', freshIso, 'active'],
          ["'ORPH01", 'p_orphan_001', 'OrphanPlayer', staleIso, 'active'],
        ]),
        Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
      };
      const cache = createMockCache();
      const env = loadGasSandbox({ sheets, cache });
      const doc = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

      cache.store.set('priv_league_v1_active_members_gen', 'gen_before_orphan');
      cache.store.set(
        'priv_league_v1_active_members',
        JSON.stringify({ p_orphan_001: ['ORPH01'] })
      );
      cache.store.set(
        `priv_league_v1_ORPH01_daily_${todayUtc}`,
        JSON.stringify({ ranked: [], league: { code: 'ORPH01' } })
      );
      cache.store.set(
        `priv_league_v1_ORPH01_weekly_${todayUtc}`,
        JSON.stringify({ ranked: [], league: { code: 'ORPH01' } })
      );
      cache.store.set('priv_league_v1_notfound_ORPH01', JSON.stringify({ notFound: true }));
      cache.store.set('priv_league_v1_member_p_orphan_001', JSON.stringify(['ORPH01']));

      const orphanRes = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs, null);
      assert.strictEqual(orphanRes.partial, false);
      assert.strictEqual(orphanRes.prunedLeagues, 0, 'Zero leagues newly pruned');
      assert.strictEqual(orphanRes.prunedLeagueMembers, 1, 'Orphaned member row must be swept');
      const membersAfterOrphan = sheets.Private_League_Members.getDataRange().getValues();
      assert.strictEqual(membersAfterOrphan.length, 2);
      assert.strictEqual(membersAfterOrphan[1][0], "'LIVE02");
      assert.notStrictEqual(
        cache.store.get('priv_league_v1_active_members_gen'),
        'gen_before_orphan'
      );
      assert.strictEqual(cache.store.has('priv_league_v1_active_members'), false);
      assert.strictEqual(cache.store.has(`priv_league_v1_ORPH01_daily_${todayUtc}`), false);
      assert.strictEqual(cache.store.has(`priv_league_v1_ORPH01_weekly_${todayUtc}`), false);
      assert.strictEqual(cache.store.has('priv_league_v1_notfound_ORPH01'), false);
      assert.strictEqual(cache.store.has('priv_league_v1_member_p_orphan_001'), false);
    }

    // 8b.4 Joined quota checks in handleCreatePrivateLeague_ and handleJoinPrivateLeague_
    {
      const pidCreate = 'p_quota_create_001';
      const pidJoin = 'p_quota_join_002';
      const leagueRows = [leaguesHeader];
      const memberRows = [membersHeader];
      for (let i = 1; i <= 9; i++) {
        const code = `LIVE0${i}`;
        leagueRows.push([`'${code}`, `League ${i}`, pidCreate, freshIso, freshIso]);
        memberRows.push([`'${code}`, pidCreate, 'Creator', freshIso, 'active']);
        memberRows.push([`'${code}`, pidJoin, 'Joiner', freshIso, 'active']);
      }
      // 10th live league (pidJoin is NOT a member yet, will join it)
      leagueRows.push(["'JOIN10", 'Target League 10', 'p_other_owner', freshIso, freshIso]);
      memberRows.push(["'JOIN10", 'p_other_owner', 'Owner', freshIso, 'active']);
      // Orphaned active rows for both players (league code absent from Private_Leagues)
      memberRows.push(["'GONE99", pidCreate, 'Creator', staleIso, 'active']);
      memberRows.push(["'GONE99", pidJoin, 'Joiner', staleIso, 'active']);

      const sheets = {
        Private_Leagues: createTrackedSheet(leagueRows),
        Private_League_Members: createTrackedSheet(memberRows),
        Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
      };
      const cache = createMockCache();
      const env = loadGasSandbox({ sheets, cache });

      // Player with 9 live leagues + 1 orphan can create a 10th live league
      const createRes = JSON.parse(
        env.sandbox
          .handleCreatePrivateLeague_({
            participantId: pidCreate,
            nickname: 'Creator',
            leagueName: 'Tenth Live League',
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(
        createRes.status,
        'success',
        `Expected create to succeed with 9 live + 1 orphan, got ${JSON.stringify(createRes)}`
      );

      // Now pidCreate has 10 live leagues -> 11th create must return max_leagues_reached
      const create11Res = JSON.parse(
        env.sandbox
          .handleCreatePrivateLeague_({
            participantId: pidCreate,
            nickname: 'Creator',
            leagueName: 'Eleventh League',
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(create11Res.status, 'error');
      assert.strictEqual(create11Res.code, 'max_leagues_reached');

      // Player with 9 live leagues + 1 orphan can join a 10th live league
      const joinRes = JSON.parse(
        env.sandbox
          .handleJoinPrivateLeague_({
            participantId: pidJoin,
            nickname: 'Joiner',
            leagueCode: 'JOIN10',
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(
        joinRes.status,
        'success',
        `Expected join to succeed with 9 live + 1 orphan, got ${JSON.stringify(joinRes)}`
      );

      // Now pidJoin has 10 live leagues -> joining created league must return max_leagues_reached
      const join11Res = JSON.parse(
        env.sandbox
          .handleJoinPrivateLeague_({
            participantId: pidJoin,
            nickname: 'Joiner',
            leagueCode: createRes.league.code,
            utcDate: todayUtc,
          })
          .getContent()
      );
      assert.strictEqual(join11Res.status, 'error');
      assert.strictEqual(join11Res.code, 'max_leagues_reached');
    }

    // 8b.5 Normal prune evicts per-league & per-participant caches and leaderboard returns league_not_found
    {
      const pidUser = 'p_repro_user_001';
      const sheets = {
        Private_Leagues: createTrackedSheet([
          leaguesHeader,
          ["'OLD002", 'Stale Two', pidUser, staleIso, staleIso],
        ]),
        Private_League_Members: createTrackedSheet([
          membersHeader,
          ["'OLD002", pidUser, 'Repro', staleIso, 'active'],
        ]),
        Daily_Leaderboard_Entries: createTrackedSheet([lbHeader]),
      };
      const cache = createMockCache();
      const env = loadGasSandbox({ sheets, cache });
      const doc = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();

      // Warm daily & weekly caches via handleGetPrivateLeagueLeaderboard_
      const beforeDaily = JSON.parse(
        env.sandbox
          .handleGetPrivateLeagueLeaderboard_('OLD002', 'daily', pidUser, todayUtc)
          .getContent()
      );
      assert.strictEqual(beforeDaily.status, 'success');
      const beforeDailyCached = JSON.parse(
        env.sandbox
          .handleGetPrivateLeagueLeaderboard_('OLD002', 'daily', pidUser, todayUtc)
          .getContent()
      );
      assert.strictEqual(beforeDailyCached.cached, true);
      const beforeWeekly = JSON.parse(
        env.sandbox
          .handleGetPrivateLeagueLeaderboard_('OLD002', 'weekly', pidUser, todayUtc)
          .getContent()
      );
      assert.strictEqual(beforeWeekly.status, 'success');
      cache.store.set('priv_league_v1_notfound_OLD002', JSON.stringify({ notFound: true }));

      assert.strictEqual(cache.store.has(`priv_league_v1_OLD002_daily_${todayUtc}`), true);
      assert.strictEqual(cache.store.has(`priv_league_v1_OLD002_weekly_${todayUtc}`), true);
      assert.strictEqual(cache.store.has(`priv_league_v1_member_${pidUser}`), true);

      const pruneRes = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs, null);
      assert.strictEqual(pruneRes.prunedLeagues, 1);
      assert.strictEqual(pruneRes.prunedLeagueMembers, 1);
      assert.strictEqual(pruneRes.partial, false);

      assert.strictEqual(cache.store.has(`priv_league_v1_OLD002_daily_${todayUtc}`), false);
      assert.strictEqual(cache.store.has(`priv_league_v1_OLD002_weekly_${todayUtc}`), false);
      assert.strictEqual(cache.store.has('priv_league_v1_notfound_OLD002'), false);
      assert.strictEqual(cache.store.has(`priv_league_v1_member_${pidUser}`), false);
      assert.strictEqual(cache.store.has('priv_league_v1_active_members'), false);

      const afterDaily = JSON.parse(
        env.sandbox
          .handleGetPrivateLeagueLeaderboard_('OLD002', 'daily', pidUser, todayUtc)
          .getContent()
      );
      assert.strictEqual(afterDaily.status, 'error');
      assert.strictEqual(afterDaily.code, 'league_not_found');
    }

    // 8b.6 safeCacheRemoveKeys_ deduplicates and chunks large key lists (<= 100 per removeAll)
    {
      const removeAllBatchSizes = [];
      const cache = createMockCache();
      const origRemoveAll = cache.removeAll;
      cache.removeAll = (keys) => {
        removeAllBatchSizes.push(keys.length);
        return origRemoveAll(keys);
      };
      const env = loadGasSandbox({ sheets: {}, cache });
      const keys = [];
      for (let i = 0; i < 235; i++) {
        const k = `priv_league_v1_member_p_${i}`;
        cache.store.set(k, '[]');
        keys.push(k);
      }
      // Add duplicates to verify deduplication
      keys.push('priv_league_v1_member_p_0', 'priv_league_v1_member_p_1');
      env.sandbox.safeCacheRemoveKeys_(keys);
      assert.deepStrictEqual(
        removeAllBatchSizes,
        [100, 100, 35],
        `Expected 3 chunked removeAll batches [100, 100, 35], got ${JSON.stringify(removeAllBatchSizes)}`
      );
      assert.strictEqual(cache.store.size, 0, 'All 235 keys must be evicted');
    }

    console.log(
      '  ✓ Private league prune is timeout-safe, sweeps orphans, joins quotas against live leagues, and evicts affected caches in chunks'
    );
  }

  // ------------------------------------------------------------------
  // 9. Benchmark summary log (Before vs After)
  // ------------------------------------------------------------------
  console.log('\n--- Benchmark Summary (Warm Path, Before vs After) ---');
  console.log(
    `  Client warm loads (6 VAR games)   | fetch calls:          6 -> ${warmFetchTotal} (-100%)`
  );
  console.log(
    `  Client warm loads (6 VAR games)   | onApply invocations: 12 -> ${warmApplyTotal} (-50%)`
  );
  console.log(
    `  GAS warm get_overrides (10 calls) | getDataRange reads:  10 -> ${warmOverridesSheetReads} (-100%)`
  );
  console.log(
    `  GAS warm get_approved_reviews (6) | getDataRange reads:   6 -> ${warmReviewsSheetReads} (-100%)`
  );
  console.log(
    `  GAS warm doPost feedback (4)      | Row 1 header reads:   4 -> ${warmFeedbackHeaderReads} (-100%)`
  );
  console.log(
    `  GAS warm doPost events (4)        | Row 1 header reads:   4 -> ${warmEventsHeaderReads} (-100%)`
  );
  console.log(
    `  GAS warm doPost var_check (3)     | Row 1 header reads:   3 -> ${warmVarHeaderReads} (-100%)`
  );
  console.log('\n✅ All local cache early-return & Apps Script caching tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
