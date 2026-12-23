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
  urlFetchHandler = null,
  urlFetchAllHandler = null,
  utilities = null,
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

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: cacheService || {
      getScriptCache: () => mockCache,
    },
    LockService: {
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
          return '';
        },
        getProperties: () => {
          const out = {};
          if (geminiKey) out.GEMINI_API_KEY = geminiKey;
          if (adminToken) out.ADMIN_API_TOKEN = adminToken;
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
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v11_events'), 21600);
    const cachedEventHeaders = JSON.parse(mockCache.store.get('sheet_headers_v11_events'));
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
      keyEmptyA && keyEmptyA.startsWith('var_ruling_v2_'),
      'Key must use var_ruling_v2_ prefix'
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
      k.startsWith('var_ruling_v2_')
    );
    assert.strictEqual(
      varCacheKeys.length,
      3,
      'Three distinct (theme, context) appeals should occupy 3 distinct var_ruling_v2_ keys'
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
