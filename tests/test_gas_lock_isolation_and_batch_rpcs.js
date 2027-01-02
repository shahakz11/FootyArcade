'use strict';

/**
 * tests/test_gas_lock_isolation_and_batch_rpcs.js
 *
 * Regression tests for:
 * 1. Puzzle Overrides staging acquires LockService.getDocumentLock() (never getScriptLock()
 *    when getDocumentLock() is available), so checkAndIncrementVarRateLimit and
 *    consumeGiphyFetchBudget_ are never blocked by override staging.
 * 2. Fallback to getScriptLock() only when getDocumentLock is missing or returns null.
 * 3. Concurrent accepted VAR appeals serialize on getDocumentLock() and append only 1 row.
 * 4. Hoisted preparation (newDataValidation before tryLock), single OVERRIDE_KEYS_CACHE_KEY
 *    write under lock, zero duplicate key deletions, and single post-unlock read-cache
 *    invalidation via safeCacheRemoveKeys_.
 * 5. checkAndIncrementVarRateLimit executes at most 1 getAll, 1 getProperties, 1 putAll,
 *    1 daily put, and 1 setProperty under getScriptLock() (<= 5 RPCs), with single-key
 *    fallbacks and fail-closed error handling.
 * 6. consumeGiphyFetchBudget_ executes 1 getAll and 2 put calls under getScriptLock()
 *    (3 RPCs), with single-key fallback and fail-closed error handling.
 * 7. checkOpenChallengeRateLimit_ isolates onto getScriptLock() (0 getDocumentLock() calls),
 *    so held DocumentLock sheet writes and rollups never block rate-limited cached doGet
 *    endpoints (get_daily_benchmarks, get_open_challenge, get_daily_leaderboard) and
 *    rate-limited doPost handlers acquire ScriptLock once + DocumentLock once.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

function createMockSheet(
  initialRows = [],
  { onAppendRow = null, onSetValue = null, onSetValues = null, onGetValues = null } = {}
) {
  const rows = initialRows.map((r) => [...r]);
  const writeStats = { setValueCalls: 0, setValuesCalls: 0, appendRowCalls: 0 };
  const readStats = { getValuesCalls: 0, getValuesRanges: [] };

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValues() {
        readStats.getValuesCalls++;
        readStats.getValuesRanges.push({ startRow, startCol, numRows, numCols });
        if (onGetValues) onGetValues({ startRow, startCol, numRows, numCols });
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
        writeStats.setValueCalls++;
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        if (onSetValue) onSetValue({ startRow, startCol, val });
        return this;
      },
      setValues(vals) {
        writeStats.setValuesCalls++;
        for (let r = 0; r < vals.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            while (rows[startRow + r - 1].length < startCol + c) {
              rows[startRow + r - 1].push('');
            }
            rows[startRow + r - 1][startCol + c - 1] = vals[r][c];
          }
        }
        if (onSetValues) onSetValues({ startRow, startCol, numRows, numCols, vals });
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
      setHorizontalAlignment() {
        return this;
      },
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _rows: rows,
    _writeStats: writeStats,
    _readStats: readStats,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      writeStats.appendRowCalls++;
      rows.push([...row]);
      if (onAppendRow) onAppendRow(row);
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function createInstrumentedEnv({
  sheets = {},
  sheetsApi = null,
  includeGetAll = true,
  includePutAll = true,
  includeGetProperties = true,
  includeGetDocumentLock = true,
  documentLockReturnsNull = false,
  onGetAll = null,
  onPutAll = null,
  onGetProperties = null,
  geminiVerdict = null,
  extraProps = {},
} = {}) {
  const events = [];
  const cacheStore = new Map();
  const cacheTtls = new Map();
  const cacheStats = {
    getCalls: 0,
    getAllCalls: 0,
    putCalls: 0,
    putAllCalls: 0,
    removeCalls: 0,
    removeAllCalls: 0,
    removedKeyBatches: [],
    overrideKeysPutCount: 0,
    overrideKeysPutWhileDocLockHeld: 0,
  };

  let scriptLockHeld = false;
  let docLockHeld = false;
  const lockStats = {
    scriptLockAcquires: 0,
    scriptLockReleases: 0,
    docLockAcquires: 0,
    docLockReleases: 0,
    getScriptLockCalls: 0,
    getDocumentLockCalls: 0,
  };

  const propStore = new Map([
    ['GEMINI_API_KEY', 'test-gemini-key'],
    ['ADMIN_API_TOKEN', 'test-admin-token'],
    ['GIPHY_API_KEY', 'test-giphy-key'],
    ...Object.entries(extraProps),
  ]);
  const propStats = {
    getPropertyCalls: 0,
    getPropertiesCalls: 0,
    setPropertyCalls: 0,
  };

  const mockCache = {
    get(key) {
      cacheStats.getCalls++;
      events.push({ type: 'cache.get', key, scriptLockHeld, docLockHeld });
      return cacheStore.has(key) ? cacheStore.get(key) : null;
    },
    put(key, val, ttl) {
      cacheStats.putCalls++;
      if (key === 'override_keys_v1') {
        cacheStats.overrideKeysPutCount++;
        if (docLockHeld) cacheStats.overrideKeysPutWhileDocLockHeld++;
      }
      events.push({ type: 'cache.put', key, ttl, scriptLockHeld, docLockHeld });
      cacheStore.set(key, String(val));
      cacheTtls.set(key, ttl);
    },
    remove(key) {
      cacheStats.removeCalls++;
      cacheStats.removedKeyBatches.push([key]);
      events.push({ type: 'cache.remove', key, scriptLockHeld, docLockHeld });
      cacheStore.delete(key);
    },
    removeAll(keys) {
      cacheStats.removeAllCalls++;
      cacheStats.removedKeyBatches.push([...keys]);
      events.push({ type: 'cache.removeAll', keys: [...keys], scriptLockHeld, docLockHeld });
      for (const k of keys) cacheStore.delete(k);
    },
  };
  if (includeGetAll) {
    mockCache.getAll = (keys) => {
      cacheStats.getAllCalls++;
      events.push({ type: 'cache.getAll', keys: [...keys], scriptLockHeld, docLockHeld });
      if (onGetAll) return onGetAll(keys);
      const out = {};
      for (const k of keys) {
        if (cacheStore.has(k)) out[k] = cacheStore.get(k);
      }
      return out;
    };
  }
  if (includePutAll) {
    mockCache.putAll = (entries, ttl) => {
      cacheStats.putAllCalls++;
      events.push({
        type: 'cache.putAll',
        keys: Object.keys(entries),
        ttl,
        scriptLockHeld,
        docLockHeld,
      });
      if (onPutAll) return onPutAll(entries, ttl);
      for (const [k, v] of Object.entries(entries)) {
        cacheStore.set(k, String(v));
        cacheTtls.set(k, ttl);
      }
    };
  }

  const mockScriptProps = {
    getProperty(key) {
      propStats.getPropertyCalls++;
      events.push({ type: 'props.getProperty', key, scriptLockHeld, docLockHeld });
      return propStore.has(key) ? propStore.get(key) : '';
    },
    setProperty(key, val) {
      propStats.setPropertyCalls++;
      events.push({ type: 'props.setProperty', key, scriptLockHeld, docLockHeld });
      propStore.set(key, String(val));
    },
  };
  if (includeGetProperties) {
    mockScriptProps.getProperties = () => {
      propStats.getPropertiesCalls++;
      events.push({ type: 'props.getProperties', scriptLockHeld, docLockHeld });
      if (onGetProperties) return onGetProperties();
      return Object.fromEntries(propStore.entries());
    };
  }

  const lockService = {
    getScriptLock() {
      lockStats.getScriptLockCalls++;
      return {
        tryLock(timeoutMs) {
          events.push({ type: 'scriptLock.tryLock', timeoutMs, scriptLockHeld, docLockHeld });
          if (scriptLockHeld) return false;
          scriptLockHeld = true;
          lockStats.scriptLockAcquires++;
          return true;
        },
        releaseLock() {
          events.push({ type: 'scriptLock.releaseLock', scriptLockHeld, docLockHeld });
          scriptLockHeld = false;
          lockStats.scriptLockReleases++;
        },
      };
    },
  };
  if (includeGetDocumentLock) {
    lockService.getDocumentLock = () => {
      lockStats.getDocumentLockCalls++;
      if (documentLockReturnsNull) return null;
      return {
        tryLock(timeoutMs) {
          events.push({ type: 'docLock.tryLock', timeoutMs, scriptLockHeld, docLockHeld });
          if (docLockHeld) return false;
          docLockHeld = true;
          lockStats.docLockAcquires++;
          return true;
        },
        releaseLock() {
          events.push({ type: 'docLock.releaseLock', scriptLockHeld, docLockHeld });
          docLockHeld = false;
          lockStats.docLockReleases++;
        },
      };
    };
  }

  const mockSpreadsheet = {
    getId: () => 'sheet-id-123',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => mockCache },
    LockService: lockService,
    PropertiesService: { getScriptProperties: () => mockScriptProps },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        events.push({ type: 'spreadsheet.open', scriptLockHeld, docLockHeld });
        return mockSpreadsheet;
      },
      newDataValidation: () => {
        events.push({ type: 'newDataValidation', scriptLockHeld, docLockHeld });
        return {
          requireValueInList(list) {
            this._list = list;
            return this;
          },
          setAllowInvalid(flag) {
            this._allowInvalid = flag;
            return this;
          },
          build() {
            return { list: this._list, allowInvalid: this._allowInvalid };
          },
        };
      },
    },
    UrlFetchApp: {
      fetch: (url) => {
        if (String(url).includes('api.giphy.com')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                data: [{ images: { fixed_height: { url: 'https://media.giphy.com/test.gif' } } }],
              }),
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify(
                          geminiVerdict || {
                            accepted: true,
                            reason: 'Verified transfer record.',
                            stat: '€100.0M Transfer',
                            fee_amount: 100000000,
                            year: '2019',
                            from_club: 'Chelsea',
                            to_club: 'Real Madrid',
                          }
                        ),
                      },
                    ],
                  },
                },
              ],
            }),
        };
      },
    },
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
    HtmlService: { createHtmlOutput: (html) => ({ html }) },
  };
  if (sheetsApi) {
    sandbox.Sheets = sheetsApi;
  }

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });

  return {
    sandbox,
    sheets,
    events,
    cacheStore,
    cacheTtls,
    cacheStats,
    lockStats,
    propStore,
    propStats,
    isDocLockHeld: () => docLockHeld,
    isScriptLockHeld: () => scriptLockHeld,
    setDocLockHeld: (v) => {
      docLockHeld = v;
    },
  };
}

function makeVarCheckEvent(overrides = {}) {
  return {
    postData: {
      contents: JSON.stringify({
        type: 'var_check',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        gameId: 'top_transfers',
        puzzleNum: 10,
        puzzleId: '10',
        theme: 'Real Madrid',
        guess: 'Eden Hazard',
        context: 'Club mode. Cutoff: €30M',
        ...overrides,
      }),
    },
  };
}

function runTests() {
  console.log('=== Testing GAS Override Lock Isolation & Batched Rate-Limit RPCs ===');

  // 1. Override staging uses getDocumentLock(), never blocks checkAndIncrementVarRateLimit or consumeGiphyFetchBudget_,
  //    hoists newDataValidation before tryLock, writes override_keys_v1 once under lock, and invalidates read caches
  //    in one batch AFTER releaseLock() with zero duplicate key deletions.
  {
    let concurrentRateLimitResult = null;
    let concurrentGiphyBudgetResult = null;
    let docLockWasHeldDuringAppend = false;

    const overridesSheet = createMockSheet([], {
      onAppendRow: () => {
        if (overridesSheet._rows.length === 2) {
          docLockWasHeldDuringAppend = env.isDocLockHeld();
          assert.strictEqual(
            env.isScriptLockHeld(),
            false,
            'ScriptLock must NOT be held during Puzzle Overrides staging'
          );
          // Simulate concurrent VAR appeal rate-limit check and Giphy budget check while doc lock is held
          concurrentRateLimitResult = env.sandbox.checkAndIncrementVarRateLimit(
            'other-visitor',
            'other-session',
            ''
          );
          concurrentGiphyBudgetResult = env.sandbox.consumeGiphyFetchBudget_();
        }
      },
    });
    // Pre-seed header row so onAppendRow fires on the staged override row (row 2)
    overridesSheet._rows.push([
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
    ]);

    const env = createInstrumentedEnv({
      sheets: { 'Puzzle Overrides': overridesSheet },
    });

    const out = env.sandbox.doPost(makeVarCheckEvent());
    const parsed = JSON.parse(out.getContent());
    assert.strictEqual(parsed.accepted, true);
    assert.strictEqual(docLockWasHeldDuringAppend, true, 'DocumentLock must be held during append');
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(concurrentRateLimitResult)),
      { allowed: true },
      'checkAndIncrementVarRateLimit must succeed while override DocumentLock is held'
    );
    assert.strictEqual(
      concurrentGiphyBudgetResult,
      true,
      'consumeGiphyFetchBudget_ must succeed while override DocumentLock is held'
    );
    assert.strictEqual(
      env.lockStats.docLockAcquires,
      2,
      'VAR Reviews fallback + Override staging must acquire DocumentLock twice total'
    );
    assert.strictEqual(
      env.lockStats.docLockReleases,
      2,
      'VAR Reviews fallback + Override staging must release DocumentLock twice total'
    );

    // newDataValidation must run BEFORE override staging docLock.tryLock
    const dvIdx = env.events.findIndex((e) => e.type === 'newDataValidation');
    const overrideDocTryIdx = env.events.findLastIndex((e) => e.type === 'docLock.tryLock');
    assert(
      dvIdx >= 0 && overrideDocTryIdx >= 0,
      'Both newDataValidation and override docLock.tryLock must occur'
    );
    assert(
      dvIdx < overrideDocTryIdx,
      `newDataValidation (idx ${dvIdx}) must execute before override docLock.tryLock (idx ${overrideDocTryIdx})`
    );

    // OVERRIDE_KEYS_CACHE_KEY must be written ONCE while holding docLock
    assert.strictEqual(
      env.cacheStats.overrideKeysPutCount,
      1,
      'override_keys_v1 must be written exactly once during cold-cache staging'
    );
    assert.strictEqual(
      env.cacheStats.overrideKeysPutWhileDocLockHeld,
      1,
      'override_keys_v1 must be written while holding DocumentLock'
    );

    // Read-cache invalidation must happen in ONE removeAll call strictly AFTER docLock.releaseLock,
    // without deleting OVERRIDE_KEYS_CACHE_KEY or deleting any key twice.
    const docReleaseIdx = env.events.findLastIndex((e) => e.type === 'docLock.releaseLock');
    const removeEvents = env.events
      .map((e, idx) => ({ e, idx }))
      .filter(
        ({ e, idx }) => idx > dvIdx && (e.type === 'cache.remove' || e.type === 'cache.removeAll')
      );
    assert.strictEqual(
      removeEvents.length,
      1,
      'Expected exactly 1 batched cache invalidation call during override staging'
    );
    assert.strictEqual(
      removeEvents[0].e.type,
      'cache.removeAll',
      'Read-cache invalidation must use batched removeAll'
    );
    assert(
      removeEvents[0].idx > docReleaseIdx,
      'Read-cache invalidation must happen AFTER docLock.releaseLock()'
    );
    const removedKeys = removeEvents[0].e.keys;
    assert(
      removedKeys.includes('overrides_v1_all'),
      'Read-cache invalidation must include OVERRIDES_CACHE_KEY_ALL'
    );
    assert(
      removedKeys.includes('overrides_v1_game_top_transfers'),
      'Read-cache invalidation must include per-game override key'
    );
    assert(
      removedKeys.includes('approved_overrides_v1'),
      'Read-cache invalidation must include APPROVED_OVERRIDES_CACHE_KEY'
    );
    assert(
      !removedKeys.includes('override_keys_v1'),
      'Override staging must NOT delete OVERRIDE_KEYS_CACHE_KEY'
    );
    assert.strictEqual(
      new Set(removedKeys).size,
      removedKeys.length,
      'No cache key may be deleted twice'
    );

    // Admin mutation handleMarkOverrideApplied MUST still clear override_keys_v1
    const adminOut = env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'mark_override_applied',
          adminToken: 'test-admin-token',
          rowIndex: 2,
          gameId: 'top_transfers',
          puzzleId: '10',
          player_name: 'Eden Hazard',
        }),
      },
    });
    assert.strictEqual(JSON.parse(adminOut.getContent()).status, 'success');
    assert.strictEqual(
      env.cacheStore.has('override_keys_v1'),
      false,
      'handleMarkOverrideApplied must still invalidate override_keys_v1'
    );

    console.log(
      '  ✓ Override staging isolates onto getDocumentLock(), hoists prep, writes override_keys_v1 once, and invalidates read caches once after unlock'
    );
  }

  // 2. Sheets v4 fast path also uses getDocumentLock(), writes override_keys_v1 once, and invalidates after unlock
  {
    const appendedValues = [];
    const headerRow = [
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
    let docLockHeldDuringFastAppend = false;
    const sheetsApi = {
      Spreadsheets: {
        Values: {
          get: (_id, range) => {
            if (range === "'Puzzle Overrides'") {
              return { values: [headerRow] };
            }
            return { values: [] };
          },
          append: (body, _id, range) => {
            if (range === "'Puzzle Overrides'!A1") {
              docLockHeldDuringFastAppend = env.isDocLockHeld();
              assert.strictEqual(env.isScriptLockHeld(), false);
              appendedValues.push(body.values[0]);
            }
            return {};
          },
        },
      },
    };
    const env = createInstrumentedEnv({
      sheetsApi,
      extraProps: { SHEET_SPREADSHEET_ID: 'sheet-id-123' },
    });
    const out = env.sandbox.doPost(makeVarCheckEvent());
    assert.strictEqual(JSON.parse(out.getContent()).accepted, true);
    assert.strictEqual(appendedValues.length, 1);
    assert.strictEqual(docLockHeldDuringFastAppend, true);
    assert.strictEqual(env.cacheStats.overrideKeysPutCount, 1);
    assert.strictEqual(env.cacheStats.overrideKeysPutWhileDocLockHeld, 1);
    const docTryIdx = env.events.findLastIndex((e) => e.type === 'docLock.tryLock');
    const docReleaseIdx = env.events.findLastIndex((e) => e.type === 'docLock.releaseLock');
    const overrideRemoveEvents = env.events
      .map((e, idx) => ({ e, idx }))
      .filter(
        ({ e, idx }) =>
          idx > docTryIdx && (e.type === 'cache.remove' || e.type === 'cache.removeAll')
      );
    assert.strictEqual(overrideRemoveEvents.length, 1);
    assert(
      overrideRemoveEvents[0].idx > docReleaseIdx,
      'Sheets v4 staging must invalidate read caches after unlock'
    );
    assert(
      !overrideRemoveEvents[0].e.keys.includes('override_keys_v1'),
      'Sheets v4 staging must not delete override_keys_v1'
    );
    console.log(
      '  ✓ Sheets v4 override staging fast path isolates onto getDocumentLock() and invalidates after unlock'
    );
  }

  // 3. Fallback to getScriptLock() ONLY when getDocumentLock is missing or returns null
  {
    // 3a. Missing getDocumentLock -> falls back to getScriptLock
    const envMissing = createInstrumentedEnv({ includeGetDocumentLock: false });
    const outMissing = envMissing.sandbox.doPost(makeVarCheckEvent());
    assert.strictEqual(JSON.parse(outMissing.getContent()).accepted, true);
    assert.strictEqual(envMissing.lockStats.docLockAcquires, 0);
    // 1 for checkAndIncrementVarRateLimit + 1 fallback for VAR Reviews + 1 fallback for override staging
    assert.strictEqual(
      envMissing.lockStats.scriptLockAcquires,
      3,
      'Must fall back to getScriptLock() when getDocumentLock is missing'
    );

    // 3b. getDocumentLock returns null -> falls back to getScriptLock
    const envNull = createInstrumentedEnv({
      includeGetDocumentLock: true,
      documentLockReturnsNull: true,
    });
    const outNull = envNull.sandbox.doPost(makeVarCheckEvent());
    assert.strictEqual(JSON.parse(outNull.getContent()).accepted, true);
    assert.strictEqual(envNull.lockStats.getDocumentLockCalls, 2);
    assert.strictEqual(envNull.lockStats.docLockAcquires, 0);
    assert.strictEqual(
      envNull.lockStats.scriptLockAcquires,
      3,
      'Must fall back to getScriptLock() when getDocumentLock returns null'
    );

    // 3c. Concurrent accepted VAR appeals serialize on getDocumentLock and append only 1 row
    const envConcurrent = createInstrumentedEnv({});
    const out1 = envConcurrent.sandbox.doPost(makeVarCheckEvent({ visitorId: 'v-a' }));
    assert.strictEqual(JSON.parse(out1.getContent()).accepted, true);
    assert.strictEqual(envConcurrent.sheets['Puzzle Overrides']._rows.length, 2);

    // Second concurrent appeal while docLock is held skips safely without duplicating
    envConcurrent.setDocLockHeld(true);
    const out2 = envConcurrent.sandbox.doPost(
      makeVarCheckEvent({ visitorId: 'v-b', context: 'Club mode. Cutoff: €30M (2)' })
    );
    assert.strictEqual(JSON.parse(out2.getContent()).accepted, true);
    assert.strictEqual(envConcurrent.sheets['Puzzle Overrides']._rows.length, 2);

    // Third appeal after docLock release deduplicates via override_keys_v1 -> still 1 row
    envConcurrent.setDocLockHeld(false);
    const out3 = envConcurrent.sandbox.doPost(
      makeVarCheckEvent({ visitorId: 'v-c', context: 'Club mode. Cutoff: €30M (3)' })
    );
    assert.strictEqual(JSON.parse(out3.getContent()).accepted, true);
    assert.strictEqual(envConcurrent.sheets['Puzzle Overrides']._rows.length, 2);
    console.log(
      '  ✓ getDocumentLock fallback (missing/null) and concurrent override deduplication verified'
    );
  }

  // 4. checkAndIncrementVarRateLimit RPC counts (<= 5 locked RPCs: 1 getAll, 1 getProperties, 1 putAll, 1 put, 1 setProperty)
  {
    // 4a. Consenting visitor
    const env = createInstrumentedEnv({});
    const res = env.sandbox.checkAndIncrementVarRateLimit('visitor-42', 'session-42', '');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(res)), { allowed: true });
    assert.strictEqual(env.cacheStats.getAllCalls, 1, 'Expected exactly 1 cache.getAll call');
    assert.strictEqual(env.cacheStats.getCalls, 0, 'Expected 0 cache.get calls when getAll exists');
    assert.strictEqual(env.propStats.getPropertiesCalls, 1, 'Expected 1 getProperties call');
    assert.strictEqual(
      env.propStats.getPropertyCalls,
      0,
      'Expected 0 getProperty calls when getProperties exists'
    );
    assert.strictEqual(env.cacheStats.putAllCalls, 1, 'Expected exactly 1 cache.putAll call');
    assert.strictEqual(env.cacheStats.putCalls, 1, 'Expected exactly 1 daily cache.put call');
    assert.strictEqual(env.propStats.setPropertyCalls, 1, 'Expected 1 setProperty call');
    const totalLockedRpcs =
      env.cacheStats.getAllCalls +
      env.cacheStats.getCalls +
      env.propStats.getPropertiesCalls +
      env.propStats.getPropertyCalls +
      env.cacheStats.putAllCalls +
      env.cacheStats.putCalls +
      env.propStats.setPropertyCalls;
    assert(totalLockedRpcs <= 5, `Expected <= 5 locked RPCs, got ${totalLockedRpcs}`);

    // 4b. Anonymous visitor (4 counter keys read, 3 minute counters putAll + 1 daily put + 1 setProperty = 5 RPCs)
    const envAnon = createInstrumentedEnv({});
    const resAnon = envAnon.sandbox.checkAndIncrementVarRateLimit('', '', 'tok-abc');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(resAnon)), { allowed: true });
    assert.strictEqual(envAnon.cacheStats.getAllCalls, 1);
    assert.strictEqual(envAnon.cacheStats.getCalls, 0);
    assert.strictEqual(envAnon.propStats.getPropertiesCalls, 1);
    assert.strictEqual(envAnon.propStats.getPropertyCalls, 0);
    assert.strictEqual(envAnon.cacheStats.putAllCalls, 1);
    assert.strictEqual(envAnon.cacheStats.putCalls, 1);
    assert.strictEqual(envAnon.propStats.setPropertyCalls, 1);

    // Verify single-key fallback when getAll / putAll / getProperties are unavailable
    const envFallback = createInstrumentedEnv({
      includeGetAll: false,
      includePutAll: false,
      includeGetProperties: false,
    });
    const resFallback = envFallback.sandbox.checkAndIncrementVarRateLimit('v-fb', 's-fb', '');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(resFallback)), { allowed: true });
    assert.strictEqual(envFallback.cacheStats.getCalls, 3);
    assert.strictEqual(envFallback.propStats.getPropertyCalls, 2);
    assert.strictEqual(envFallback.cacheStats.putCalls, 3);

    // Verify fail-closed when getAll / getProperties / putAll fail or return null
    const envNullGetAll = createInstrumentedEnv({ onGetAll: () => null });
    assert.strictEqual(
      envNullGetAll.sandbox.checkAndIncrementVarRateLimit('v1', 's1', '').scope,
      'error'
    );
    const envThrowGetAll = createInstrumentedEnv({
      onGetAll: () => {
        throw new Error('getAll failed');
      },
    });
    assert.strictEqual(
      envThrowGetAll.sandbox.checkAndIncrementVarRateLimit('v1', 's1', '').scope,
      'error'
    );
    const envNullProps = createInstrumentedEnv({ onGetProperties: () => null });
    assert.strictEqual(
      envNullProps.sandbox.checkAndIncrementVarRateLimit('v1', 's1', '').scope,
      'error'
    );
    const envThrowPutAll = createInstrumentedEnv({
      onPutAll: () => {
        throw new Error('putAll failed');
      },
    });
    assert.strictEqual(
      envThrowPutAll.sandbox.checkAndIncrementVarRateLimit('v1', 's1', '').scope,
      'error'
    );

    console.log(
      '  ✓ checkAndIncrementVarRateLimit uses 5 batched RPCs under getScriptLock() with safe fallbacks and fail-closed guards'
    );
  }

  // 5. consumeGiphyFetchBudget_ executes 1 getAll and 2 put calls under getScriptLock() (3 RPCs)
  {
    const env = createInstrumentedEnv({});
    const allowed = env.sandbox.consumeGiphyFetchBudget_();
    assert.strictEqual(allowed, true);
    assert.strictEqual(env.cacheStats.getAllCalls, 1, 'Expected exactly 1 activeCache.getAll call');
    assert.strictEqual(env.cacheStats.getCalls, 0, 'Expected 0 activeCache.get calls');
    assert.strictEqual(env.cacheStats.putCalls, 2, 'Expected 2 activeCache.put calls');
    assert.strictEqual(env.lockStats.scriptLockAcquires, 1);
    assert.strictEqual(env.lockStats.scriptLockReleases, 1);

    // Single-key fallback when getAll is missing
    const envFallback = createInstrumentedEnv({ includeGetAll: false });
    assert.strictEqual(envFallback.sandbox.consumeGiphyFetchBudget_(), true);
    assert.strictEqual(envFallback.cacheStats.getCalls, 2);
    assert.strictEqual(envFallback.cacheStats.putCalls, 2);

    // Fail-closed when getAll returns null or throws
    const envNull = createInstrumentedEnv({ onGetAll: () => null });
    assert.strictEqual(envNull.sandbox.consumeGiphyFetchBudget_(), false);
    const envThrow = createInstrumentedEnv({
      onGetAll: () => {
        throw new Error('cache getAll failed');
      },
    });
    assert.strictEqual(envThrow.sandbox.consumeGiphyFetchBudget_(), false);

    console.log(
      '  ✓ consumeGiphyFetchBudget_ uses 1 getAll + 2 put RPCs under getScriptLock() with fallback and fail-closed guards'
    );
  }

  // 6. handleOutreachReferral uses lock-free Sheets v4 append on the warm path (0 DocumentLock,
  //    0 SpreadsheetApp opens, 0 getValues scans), and on SpreadsheetApp fallback isolates onto
  //    DocumentLock, hoists workbook open before tryLock, caches headers, appends directly with
  //    0 historical row scans, and never blocks VAR or Giphy rate limiters.
  {
    let docLockHeldDuringAppend = false;
    let concurrentVarDuringOutreach = null;
    let concurrentGiphyDuringOutreach = null;

    const outreachSheet = createMockSheet(
      [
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
          'First Seen',
        ],
      ],
      {
        onAppendRow: () => {
          docLockHeldDuringAppend = env.isDocLockHeld();
          assert.strictEqual(
            env.isScriptLockHeld(),
            false,
            'ScriptLock must NOT be held during handleOutreachReferral appendRow'
          );
          concurrentVarDuringOutreach = env.sandbox.checkAndIncrementVarRateLimit(
            'outreach-var-v1',
            'outreach-var-s1',
            ''
          );
          concurrentGiphyDuringOutreach = env.sandbox.consumeGiphyFetchBudget_();
        },
        onGetValues: ({ startRow }) => {
          assert.strictEqual(
            startRow,
            1,
            'handleOutreachReferral must NEVER call getRange(2, ...).getValues() to scan historical rows'
          );
        },
      }
    );

    const env = createInstrumentedEnv({
      sheets: { Outreach_Referrals: outreachSheet },
    });

    const outreachPayload = {
      type: 'outreach_referral',
      date: '2026-12-23',
      utm_source: 'the_athletic',
      utm_medium: 'outreach_email',
      utm_campaign: 'partner_outreach_en',
      utm_content: 'hero_cta',
      locale: 'en',
      path: '/',
      host: 'playmaker.best',
    };

    // First ping (fallback without Sheets v4): appends row under DocumentLock with zero ScriptLock acquisitions by the handler
    const res1 = JSON.parse(
      env.sandbox.doPost({ postData: { contents: JSON.stringify(outreachPayload) } }).getContent()
    );
    assert.strictEqual(res1.status, 'success');
    assert.strictEqual(res1.landings, 1);
    assert.strictEqual(docLockHeldDuringAppend, true);
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(concurrentVarDuringOutreach)),
      { allowed: true },
      'VAR rate limit must succeed while handleOutreachReferral holds DocumentLock'
    );
    assert.strictEqual(
      concurrentGiphyDuringOutreach,
      true,
      'Giphy budget check must succeed while handleOutreachReferral holds DocumentLock'
    );
    assert.strictEqual(env.lockStats.docLockAcquires, 1);
    assert.strictEqual(env.lockStats.docLockReleases, 1);
    // Only the 2 concurrent rate-limiter calls (VAR + Giphy) acquired ScriptLock
    assert.strictEqual(env.lockStats.getScriptLockCalls, 2);
    assert.strictEqual(
      outreachSheet._readStats.getValuesCalls,
      1,
      'First fallback call reads row 1 headers once to populate ScriptCache'
    );

    // Workbook open must occur strictly BEFORE docLock.tryLock
    const openIdx = env.events.findIndex((e) => e.type === 'spreadsheet.open');
    const docTryIdx = env.events.findIndex((e) => e.type === 'docLock.tryLock');
    assert(openIdx >= 0 && docTryIdx >= 0);
    assert(
      openIdx < docTryIdx,
      `handleOutreachReferral must open workbook (${openIdx}) before docLock.tryLock (${docTryIdx})`
    );

    // Second ping (fallback): appends a new row directly using cached headers (0 getValues, 0 setValues, 0 setValue)
    docLockHeldDuringAppend = false;
    const scriptLocksBeforeSecond = env.lockStats.getScriptLockCalls;
    const res2 = JSON.parse(
      env.sandbox.doPost({ postData: { contents: JSON.stringify(outreachPayload) } }).getContent()
    );
    assert.strictEqual(res2.status, 'success');
    assert.strictEqual(res2.landings, 1);
    assert.strictEqual(docLockHeldDuringAppend, true);
    assert.strictEqual(
      env.lockStats.getScriptLockCalls,
      scriptLocksBeforeSecond + 2,
      'Only the 2 concurrent VAR/Giphy callbacks inside onAppendRow should touch ScriptLock'
    );
    assert.strictEqual(
      outreachSheet._writeStats.setValueCalls,
      0,
      'handleOutreachReferral must use zero setValue() calls'
    );
    assert.strictEqual(
      outreachSheet._writeStats.setValuesCalls,
      0,
      'handleOutreachReferral must use zero setValues() calls (append-only)'
    );
    assert.strictEqual(
      outreachSheet._writeStats.appendRowCalls,
      2,
      'handleOutreachReferral fallback must append 1 row per ping'
    );
    assert.strictEqual(
      outreachSheet._readStats.getValuesCalls,
      1,
      'Second fallback call must use cached row 1 headers with 0 additional getValues() calls'
    );
    assert.strictEqual(outreachSheet._rows.length, 3);
    assert.strictEqual(outreachSheet._rows[1][7], 1);
    assert.strictEqual(outreachSheet._rows[2][7], 1);
    assert.match(String(outreachSheet._rows[2][8]), /^\d{4}-\d{2}-\d{2}T/);

    // Warm Sheets v4 fast-path regression guard: 0 DocumentLock, 0 workbook opens, 0 getValues(), 1 Values.append
    const v4Headers = [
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
    ];
    let v4GetCount = 0;
    let v4AppendCount = 0;
    const v4SeededRows = [v4Headers];
    for (let i = 0; i < 50; i++) {
      v4SeededRows.push([
        '2026-12-20',
        'seeded_' + i,
        'outreach_email',
        'camp',
        'cta',
        'en',
        '/',
        1,
        '2026-12-20T00:00:00.000Z',
        '2026-12-20T00:00:00.000Z',
      ]);
    }
    const v4Sheet = createMockSheet(v4SeededRows, {
      onGetValues: (info) => {
        throw new Error(
          `Regression: handleOutreachReferral called sheet.getRange(${info.startRow}, ...).getValues() on Sheets v4 path`
        );
      },
    });
    const envV4 = createInstrumentedEnv({
      sheets: { Outreach_Referrals: v4Sheet },
      extraProps: { SHEET_SPREADSHEET_ID: 'sheet-id-123' },
      sheetsApi: {
        Spreadsheets: {
          Values: {
            get: () => {
              v4GetCount++;
              return { values: [v4Headers] };
            },
            append: (body) => {
              v4AppendCount++;
              for (const row of body.values) v4Sheet._rows.push([...row]);
              return { updates: { updatedRows: body.values.length } };
            },
          },
        },
      },
    });
    // First call warms header cache via Sheets v4
    const v4Cold = JSON.parse(
      envV4.sandbox.doPost({ postData: { contents: JSON.stringify(outreachPayload) } }).getContent()
    );
    assert.strictEqual(v4Cold.status, 'success');
    assert.strictEqual(v4Cold.landings, 1);
    assert.strictEqual(v4GetCount, 1);
    assert.strictEqual(v4AppendCount, 1);
    assert.strictEqual(envV4.lockStats.docLockAcquires, 0);
    assert.strictEqual(
      envV4.events.filter((e) => e.type === 'spreadsheet.open').length,
      0,
      'Sheets v4 path must never call SpreadsheetApp.getActiveSpreadsheet()'
    );

    // Second (warm) call: 0 Values.get, 0 DocumentLock, 0 SpreadsheetApp opens, 0 getValues(), 1 Values.append
    const v4Warm = JSON.parse(
      envV4.sandbox.doPost({ postData: { contents: JSON.stringify(outreachPayload) } }).getContent()
    );
    assert.strictEqual(v4Warm.status, 'success');
    assert.strictEqual(v4Warm.landings, 1);
    assert.strictEqual(v4GetCount, 1, 'Warm Sheets v4 path must execute 0 Values.get calls');
    assert.strictEqual(v4AppendCount, 2, 'Warm Sheets v4 path must execute 1 Values.append call');
    assert.strictEqual(
      envV4.lockStats.docLockAcquires,
      0,
      'Regression: handleOutreachReferral acquired DocumentLock on warm Sheets v4 path'
    );
    assert.strictEqual(
      envV4.lockStats.getDocumentLockCalls,
      0,
      'Regression: handleOutreachReferral called getDocumentLock() on warm Sheets v4 path'
    );
    assert.strictEqual(
      envV4.events.filter((e) => e.type === 'spreadsheet.open').length,
      0,
      'Regression: handleOutreachReferral opened SpreadsheetApp on warm Sheets v4 path'
    );
    assert.strictEqual(v4Sheet._readStats.getValuesCalls, 0);

    // Fallback when getDocumentLock is missing or returns null
    const envMissing = createInstrumentedEnv({ includeGetDocumentLock: false });
    const fbMissing = JSON.parse(
      envMissing.sandbox
        .doPost({ postData: { contents: JSON.stringify(outreachPayload) } })
        .getContent()
    );
    assert.strictEqual(fbMissing.status, 'success');
    assert.strictEqual(envMissing.lockStats.docLockAcquires, 0);
    assert.strictEqual(envMissing.lockStats.scriptLockAcquires, 1);
    assert.strictEqual(envMissing.lockStats.scriptLockReleases, 1);

    const envNull = createInstrumentedEnv({
      includeGetDocumentLock: true,
      documentLockReturnsNull: true,
    });
    const fbNull = JSON.parse(
      envNull.sandbox
        .doPost({ postData: { contents: JSON.stringify(outreachPayload) } })
        .getContent()
    );
    assert.strictEqual(fbNull.status, 'success');
    assert.strictEqual(envNull.lockStats.getDocumentLockCalls, 1);
    assert.strictEqual(envNull.lockStats.docLockAcquires, 0);
    assert.strictEqual(envNull.lockStats.scriptLockAcquires, 1);
    assert.strictEqual(envNull.lockStats.scriptLockReleases, 1);

    console.log(
      '  ✓ handleOutreachReferral appends lock-free via Sheets v4 on warm path, caches headers, performs 0 historical scans, and falls back cleanly'
    );
  }

  // 7. handleCreateOpenChallenge_ & handleSubmitOpenChallengeEntry_ isolate onto DocumentLock,
  //    hoist workbook opens before tryLock, move safeCachePutJson_ outside lock, and fall back cleanly.
  {
    let docLockHeldOnCreate = false;
    let docLockHeldOnSubmit = false;
    let varDuringCreate = null;
    let giphyDuringCreate = null;
    let varDuringSubmit = null;
    let giphyDuringSubmit = null;

    const challengesSheet = createMockSheet(
      [
        [
          'Challenge ID',
          'Created At',
          'Game ID',
          'Puzzle Num',
          'League Slug',
          'Creator Name',
          'Creator Participant ID',
          'Puzzle URL',
          'Lang',
        ],
      ],
      {
        onAppendRow: () => {
          docLockHeldOnCreate = env.isDocLockHeld();
          assert.strictEqual(
            env.isScriptLockHeld(),
            false,
            'ScriptLock must NOT be held during handleCreateOpenChallenge_'
          );
          varDuringCreate = env.sandbox.checkAndIncrementVarRateLimit(
            'oc-create-var',
            'oc-create-s',
            ''
          );
          giphyDuringCreate = env.sandbox.consumeGiphyFetchBudget_();
        },
      }
    );

    const entriesSheet = createMockSheet(
      [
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
      ],
      {
        onAppendRow: () => {
          if (entriesSheet._rows.length >= 3) {
            docLockHeldOnSubmit = env.isDocLockHeld();
            assert.strictEqual(
              env.isScriptLockHeld(),
              false,
              'ScriptLock must NOT be held during handleSubmitOpenChallengeEntry_'
            );
            varDuringSubmit = env.sandbox.checkAndIncrementVarRateLimit(
              'oc-submit-var',
              'oc-submit-s',
              ''
            );
            giphyDuringSubmit = env.sandbox.consumeGiphyFetchBudget_();
          }
        },
      }
    );

    const env = createInstrumentedEnv({
      sheets: {
        Open_Challenges: challengesSheet,
        Open_Challenge_Entries: entriesSheet,
      },
    });

    // 7a. Create Open Challenge
    const createRes = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'create_open_challenge',
              creatorName: 'Alex',
              participantId: 'p_creator_lock',
              gameId: 'top_transfers',
              puzzleNum: 97,
              lang: 'en',
              initialEntry: {
                score: 9,
                maxScore: 10,
                lives: 4,
                outcome: 'partial',
                solveTimeSec: 60,
              },
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(createRes.status, 'success');
    const createdId = createRes.challenge.id;
    assert.strictEqual(docLockHeldOnCreate, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(varDuringCreate)), { allowed: true });
    assert.strictEqual(giphyDuringCreate, true);
    assert.strictEqual(env.lockStats.docLockAcquires, 1);
    assert.strictEqual(env.lockStats.docLockReleases, 1);
    // 1 ScriptLock call for checkOpenChallengeRateLimit_ + 2 concurrent rate-limiter calls (VAR + Giphy)
    assert.strictEqual(env.lockStats.getScriptLockCalls, 3);

    // Verify workbook open occurred before sheet-write docLock.tryLock and challenge cache.put occurred INSIDE docLock (before releaseLock)
    const createOpenIdx = env.events.findIndex((e) => e.type === 'spreadsheet.open');
    const createChallengeCachePutIdx = env.events.findIndex(
      (e) => e.type === 'cache.put' && e.key === 'open_challenge_v1_' + createdId
    );
    const createTryIdx = env.events
      .slice(0, createChallengeCachePutIdx)
      .map((e) => e.type)
      .lastIndexOf('docLock.tryLock');
    const createReleaseIdx = env.events.findIndex(
      (e, idx) => idx > createChallengeCachePutIdx && e.type === 'docLock.releaseLock'
    );
    assert(
      createOpenIdx >= 0 && createOpenIdx < createTryIdx,
      'Create must open workbook before sheet-write lock'
    );
    assert(
      createChallengeCachePutIdx > createTryIdx && createChallengeCachePutIdx < createReleaseIdx,
      `Create safeCachePutJson_ (${createChallengeCachePutIdx}) must run inside DocumentLock (${createTryIdx}..${createReleaseIdx})`
    );
    assert.strictEqual(
      env.events[createChallengeCachePutIdx].docLockHeld,
      true,
      'Create challenge cache.put must execute with docLockHeld === true'
    );

    // 7b. Submit Open Challenge Entry (new entry)
    const submitEventOffset = env.events.length;
    const submitRes = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_open_challenge_entry',
              challengeId: createdId,
              gameId: 'top_transfers',
              participantId: 'p_friend_lock',
              playerName: 'Sam',
              score: 10,
              maxScore: 10,
              lives: 5,
              outcome: 'win',
              solveTimeSec: 45,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(submitRes.status, 'success');
    assert.strictEqual(submitRes.duplicate, false);
    assert.strictEqual(docLockHeldOnSubmit, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(varDuringSubmit)), { allowed: true });
    assert.strictEqual(giphyDuringSubmit, true);
    assert.strictEqual(env.lockStats.docLockAcquires, 2);
    assert.strictEqual(env.lockStats.docLockReleases, 2);
    // +1 ScriptLock call for checkOpenChallengeRateLimit_ + 2 from concurrent VAR + Giphy (total 6)
    assert.strictEqual(env.lockStats.getScriptLockCalls, 6);

    const submitEvents = env.events.slice(submitEventOffset);
    const submitOpenIdx = submitEvents.findIndex((e) => e.type === 'spreadsheet.open');
    const submitCachePutIdx = submitEvents.findIndex(
      (e) => e.type === 'cache.put' && e.key === 'open_challenge_v1_' + createdId
    );
    const submitTryIdx = submitEvents
      .slice(0, submitCachePutIdx)
      .map((e) => e.type)
      .lastIndexOf('docLock.tryLock');
    const submitReleaseIdx = submitEvents.findIndex(
      (e, idx) => idx > submitCachePutIdx && e.type === 'docLock.releaseLock'
    );
    assert(
      submitOpenIdx >= 0 && submitOpenIdx < submitTryIdx,
      'Submit must open workbook before sheet-write lock'
    );
    assert(
      submitCachePutIdx > submitTryIdx && submitCachePutIdx < submitReleaseIdx,
      `Submit safeCachePutJson_ (${submitCachePutIdx}) must run inside DocumentLock (${submitTryIdx}..${submitReleaseIdx})`
    );
    assert.strictEqual(submitEvents[submitCachePutIdx].docLockHeld, true);

    // 7c. Submit Open Challenge Entry (duplicate branch) also runs safeCachePutJson_ strictly inside DocumentLock
    const dupEventOffset = env.events.length;
    const scriptLocksBeforeDup = env.lockStats.getScriptLockCalls;
    const dupRes = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_open_challenge_entry',
              challengeId: createdId,
              gameId: 'top_transfers',
              participantId: 'p_friend_lock',
              playerName: 'Sam',
              score: 1,
              maxScore: 10,
              lives: 0,
              outcome: 'loss',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(dupRes.status, 'success');
    assert.strictEqual(dupRes.duplicate, true);
    // 1 ScriptLock call for checkOpenChallengeRateLimit_; 0 for sheet write
    assert.strictEqual(env.lockStats.getScriptLockCalls, scriptLocksBeforeDup + 1);
    const dupEvents = env.events.slice(dupEventOffset);
    const dupCachePutIdx = dupEvents.findIndex(
      (e) => e.type === 'cache.put' && e.key === 'open_challenge_v1_' + createdId
    );
    const dupTryIdx = dupEvents
      .slice(0, dupCachePutIdx)
      .map((e) => e.type)
      .lastIndexOf('docLock.tryLock');
    const dupReleaseIdx = dupEvents.findIndex(
      (e, idx) => idx > dupCachePutIdx && e.type === 'docLock.releaseLock'
    );
    assert(
      dupCachePutIdx > dupTryIdx && dupCachePutIdx < dupReleaseIdx,
      `Duplicate submit safeCachePutJson_ (${dupCachePutIdx}) must run inside DocumentLock (${dupTryIdx}..${dupReleaseIdx})`
    );
    assert.strictEqual(dupEvents[dupCachePutIdx].docLockHeld, true);

    // 7d. Fallback to ScriptLock when getDocumentLock is missing or returns null
    for (const cfg of [
      { label: 'missing', includeGetDocumentLock: false, documentLockReturnsNull: false },
      { label: 'null', includeGetDocumentLock: true, documentLockReturnsNull: true },
    ]) {
      const fbEnv = createInstrumentedEnv(cfg);
      const fbCreate = JSON.parse(
        fbEnv.sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'create_open_challenge',
                creatorName: 'FallbackUser',
                participantId: 'p_fb_creator',
                gameId: 'top_transfers',
                puzzleNum: 97,
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(fbCreate.status, 'success');
      assert.strictEqual(fbEnv.lockStats.docLockAcquires, 0);
      assert.strictEqual(
        fbEnv.lockStats.scriptLockAcquires,
        2,
        `handleCreateOpenChallenge_ must fall back to ScriptLock when getDocumentLock is ${cfg.label}`
      );
      assert.strictEqual(fbEnv.lockStats.scriptLockReleases, 2);

      const fbSubmit = JSON.parse(
        fbEnv.sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'submit_open_challenge_entry',
                challengeId: fbCreate.challenge.id,
                participantId: 'p_fb_friend',
                playerName: 'FallbackFriend',
                score: 8,
                maxScore: 10,
                lives: 3,
                outcome: 'partial',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(fbSubmit.status, 'success');
      assert.strictEqual(fbEnv.lockStats.docLockAcquires, 0);
      assert.strictEqual(
        fbEnv.lockStats.scriptLockAcquires,
        4,
        `handleSubmitOpenChallengeEntry_ must fall back to ScriptLock when getDocumentLock is ${cfg.label}`
      );
      assert.strictEqual(fbEnv.lockStats.scriptLockReleases, 4);
    }

    console.log(
      '  ✓ handleCreateOpenChallenge_ & handleSubmitOpenChallengeEntry_ isolate onto DocumentLock, hoist prep, move cache puts after unlock, and fall back cleanly'
    );
  }

  // 8. Instrumented lock-contention benchmark & regression guard across all 3 sheet writers
  {
    // Baseline simulation: before isolation, sheet writers held ScriptLock -> 100% of concurrent
    // VAR and Giphy rate-limit checks timed out (fail-closed).
    const baselineEnv = createInstrumentedEnv({});
    const baselineScriptLock = baselineEnv.sandbox.LockService.getScriptLock();
    assert.strictEqual(baselineScriptLock.tryLock(5000), true);
    let baselineVarBlocked = 0;
    let baselineGiphyBlocked = 0;
    for (let i = 0; i < 3; i++) {
      const vr = baselineEnv.sandbox.checkAndIncrementVarRateLimit('b_v_' + i, 'b_s_' + i, '');
      if (!vr.allowed && vr.scope === 'error') baselineVarBlocked++;
      if (!baselineEnv.sandbox.consumeGiphyFetchBudget_()) baselineGiphyBlocked++;
    }
    baselineScriptLock.releaseLock();
    assert.strictEqual(baselineVarBlocked, 3, 'Baseline ScriptLock contention must block VAR');
    assert.strictEqual(baselineGiphyBlocked, 3, 'Baseline ScriptLock contention must block Giphy');

    // After isolation: run all 3 sheet writers back-to-back with DocumentLock available
    // and assert 0 ScriptLock acquisitions by the sheet writers and 0 VAR/Giphy blocks.
    const isoEnv = createInstrumentedEnv({});
    const isoOutreach = JSON.parse(
      isoEnv.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'outreach_referral',
              date: '2026-12-23',
              utm_source: 'panenka',
              utm_medium: 'outreach_email',
              locale: 'es',
              path: '/es/',
              host: 'playmaker.best',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(isoOutreach.status, 'success');

    const isoCreate = JSON.parse(
      isoEnv.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'create_open_challenge',
              creatorName: 'BenchCreator',
              participantId: 'p_bench_c',
              gameId: 'top_transfers',
              puzzleNum: 99,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(isoCreate.status, 'success');

    const isoSubmit = JSON.parse(
      isoEnv.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_open_challenge_entry',
              challengeId: isoCreate.challenge.id,
              participantId: 'p_bench_f',
              playerName: 'BenchFriend',
              score: 10,
              maxScore: 10,
              lives: 5,
              outcome: 'win',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(isoSubmit.status, 'success');

    // Each rate-limited writer acquires ScriptLock once for checkOpenChallengeRateLimit_ (2 total),
    // and all 3 sheet writers acquire DocumentLock once for sheet writes (3 total, 0 ScriptLock for writes).
    const rateLimitScriptLockCalls = isoEnv.lockStats.getScriptLockCalls;
    assert.strictEqual(
      rateLimitScriptLockCalls,
      2,
      'Expected exactly 2 ScriptLock calls (create + submit rate limits) and 0 for sheet writes'
    );
    assert.strictEqual(isoEnv.lockStats.scriptLockAcquires, 2);
    assert.strictEqual(isoEnv.lockStats.scriptLockReleases, 2);
    assert.strictEqual(isoEnv.lockStats.docLockAcquires, 3);
    assert.strictEqual(isoEnv.lockStats.docLockReleases, 3);

    // Hold DocumentLock to simulate active sheet write traffic and verify 0% VAR/Giphy/OpenChallenge timeouts
    isoEnv.setDocLockHeld(true);
    let afterVarBlocked = 0;
    let afterGiphyBlocked = 0;
    let afterOcRlBlocked = 0;
    for (let i = 0; i < 3; i++) {
      const vr = isoEnv.sandbox.checkAndIncrementVarRateLimit('a_v_' + i, 'a_s_' + i, '');
      if (!vr.allowed) afterVarBlocked++;
      if (!isoEnv.sandbox.consumeGiphyFetchBudget_()) afterGiphyBlocked++;
      const ocRl = isoEnv.sandbox.checkOpenChallengeRateLimit_('get_daily_benchmarks', 'a_oc_' + i);
      if (!ocRl.allowed) afterOcRlBlocked++;
    }
    isoEnv.setDocLockHeld(false);
    assert.strictEqual(
      afterVarBlocked,
      0,
      'VAR rate limit must suffer 0 timeouts under DocumentLock'
    );
    assert.strictEqual(
      afterGiphyBlocked,
      0,
      'Giphy budget check must suffer 0 timeouts under DocumentLock'
    );
    assert.strictEqual(
      afterOcRlBlocked,
      0,
      'checkOpenChallengeRateLimit_ must suffer 0 timeouts under DocumentLock'
    );

    console.log(
      `  ✓ Lock-contention benchmark: Sheet-write DocumentLock acquisitions: 5 -> ${isoEnv.lockStats.docLockAcquires} | Concurrent VAR timeouts: ${baselineVarBlocked}/3 -> ${afterVarBlocked}/3 | Concurrent Giphy timeouts: ${baselineGiphyBlocked}/3 -> ${afterGiphyBlocked}/3 | Concurrent OpenChallenge RL timeouts under DocumentLock: 3/3 -> ${afterOcRlBlocked}/3`
    );
  }

  // 9. Daily Leaderboard Sheets v4 batched writes (batchUpdate + append + get) & SpreadsheetApp fallback
  //    under DocumentLock with 14-day (168-row) history and instrumented before/after RPC benchmark.
  {
    const games12 = [
      'top_transfers',
      'transfer_destination',
      'top_scorers',
      'club_connect',
      'player_chain',
      'played_with',
      'passport_fc',
      'this_and_that',
      'anyone_but',
      'linem_up',
      'teammates',
      'more_or_less',
    ];
    const nowMs = Date.now();
    const fmtUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
    const todayUtc = fmtUtc(nowMs);

    // Helper to build a 14-day history: 13 prior days * 12 games = 156 historical rows + 6 non-contiguous today rows = 162 rows
    // (plus interleaved other-player rows between today's rows so today's updates span multiple non-contiguous ranges).
    function buildHistoryRows(participantId, nickname) {
      const rows = [];
      for (let d = 13; d >= 1; d--) {
        const dayStr = fmtUtc(nowMs - d * 86400000);
        for (let g = 0; g < games12.length; g++) {
          const ts = new Date(nowMs - (d * 24 + (12 - g)) * 3600 * 1000).toISOString();
          rows.push(["'" + dayStr, participantId, nickname, games12[g], 5, 10, 50, ts]);
        }
      }
      for (let g = 0; g < 6; g++) {
        const ts = new Date(nowMs - (6 - g) * 600 * 1000).toISOString();
        rows.push(["'" + todayUtc, participantId, nickname, games12[g], 4, 10, 40, ts]);
        // Interleave another player's row to force non-contiguous ranges for today's updates
        rows.push(["'" + todayUtc, `p_other_${g}_000`, `Rival${g}`, games12[g], 5, 10, 50, ts]);
      }
      return rows;
    }

    const batch12Entries = [
      { gameId: 'top_transfers', score: 9 },
      { gameId: 'transfer_destination', score: 9 },
      { gameId: 'top_scorers', score: 9 },
      { gameId: 'club_connect', score: 1, maxScore: 5, won: true },
      { gameId: 'player_chain', score: 7 },
      { gameId: 'played_with', score: 5 },
      { gameId: 'passport_fc', score: 6 },
      { gameId: 'this_and_that', score: 11 },
      { gameId: 'anyone_but', score: 55 },
      { gameId: 'linem_up', score: 10 },
      { gameId: 'teammates', score: 9 },
      { gameId: 'more_or_less', score: 9 },
    ];

    // 9a. Sheets v4 warm path: 1 get, 1 batchUpdate (all 6 non-contiguous today rows), 1 append (6 new rows), 0 SpreadsheetApp calls
    const v4DataRows = buildHistoryRows('p_v4_bench_01', 'OldV4Nick');
    const v4Stats = {
      getCalls: 0,
      getCallsUnderLock: 0,
      batchUpdateCalls: 0,
      batchUpdateCallsUnderLock: 0,
      batchUpdateRangesCount: 0,
      appendCalls: 0,
      appendCallsUnderLock: 0,
    };

    const sheetsApi = {
      Spreadsheets: {
        Values: {
          get: (_id, range) => {
            assert.strictEqual(range, "'Daily_Leaderboard_Entries'!A2:H");
            v4Stats.getCalls++;
            if (v4Env.isDocLockHeld()) v4Stats.getCallsUnderLock++;
            return { values: v4DataRows.map((r) => [...r]) };
          },
          batchUpdate: (body, _id) => {
            assert.strictEqual(body.valueInputOption, 'RAW');
            assert.strictEqual(
              v4Env.isDocLockHeld(),
              true,
              'batchUpdate must execute while holding DocumentLock'
            );
            v4Stats.batchUpdateCalls++;
            v4Stats.batchUpdateCallsUnderLock++;
            v4Stats.batchUpdateRangesCount += body.data.length;
            for (const item of body.data) {
              const m = /^'Daily_Leaderboard_Entries'!A(\d+):H(\d+)$/.exec(item.range);
              assert.ok(m, `Unexpected A1 range in batchUpdate: ${item.range}`);
              const startRow = parseInt(m[1], 10);
              for (let i = 0; i < item.values.length; i++) {
                v4DataRows[startRow - 2 + i] = [...item.values[i]];
              }
            }
            return { totalUpdatedRows: body.data.reduce((acc, d) => acc + d.values.length, 0) };
          },
          append: (body, _id, range, opts) => {
            assert.strictEqual(range, "'Daily_Leaderboard_Entries'!A1");
            assert.strictEqual(opts.valueInputOption, 'RAW');
            assert.strictEqual(opts.insertDataOption, 'INSERT_ROWS');
            assert.strictEqual(
              v4Env.isDocLockHeld(),
              true,
              'append must execute while holding DocumentLock'
            );
            v4Stats.appendCalls++;
            v4Stats.appendCallsUnderLock++;
            for (const row of body.values) {
              v4DataRows.push([...row]);
            }
            return {};
          },
        },
      },
    };

    const v4Env = createInstrumentedEnv({
      sheetsApi,
      extraProps: { SHEET_SPREADSHEET_ID: 'sheet-id-123' },
    });
    // Warm the sheet-init and sheet-headers cache keys as after first initialization
    v4Env.cacheStore.set('sheet_init_v1_daily_leaderboard', 'true');
    v4Env.cacheStore.set(
      'sheet_headers_v1_daily_leaderboard',
      JSON.stringify([
        'UTC Date',
        'Participant ID',
        'Player Name',
        'Game ID',
        'Raw Score',
        'Max Score',
        'Normalized Points',
        'Updated At',
      ])
    );

    const v4Submit = JSON.parse(
      v4Env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_daily_leaderboard_score',
              url: 'https://playmaker.best/',
              participantId: 'p_v4_bench_01',
              nickname: 'NewV4Nick',
              entries: batch12Entries,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(v4Submit.status, 'success');
    assert.strictEqual(v4Submit.upserted, 12);
    assert.strictEqual(v4Stats.getCallsUnderLock, 1, 'Expected 1 Sheets v4 get under lock');
    assert.strictEqual(
      v4Stats.batchUpdateCallsUnderLock,
      1,
      'Expected exactly 1 Sheets v4 batchUpdate RPC under lock for all non-contiguous today rows'
    );
    assert.strictEqual(
      v4Stats.batchUpdateRangesCount,
      6,
      'Expected 6 contiguous ranges packed into 1 batchUpdate call'
    );
    assert.strictEqual(
      v4Stats.appendCallsUnderLock,
      1,
      'Expected exactly 1 Sheets v4 append RPC under lock for all 6 new rows'
    );
    const v4LockedWriteRpcs = v4Stats.batchUpdateCallsUnderLock + v4Stats.appendCallsUnderLock;
    assert.ok(
      v4LockedWriteRpcs <= 2,
      `Expected <= 2 lock-held write RPCs, got ${v4LockedWriteRpcs}`
    );
    assert.strictEqual(
      v4Env.events.filter((e) => e.type === 'spreadsheet.open').length,
      0,
      'Warm Sheets v4 leaderboard write must not open SpreadsheetApp'
    );
    // 1 ScriptLock acquire/release for checkOpenChallengeRateLimit_ + 1 DocumentLock for sheet write
    assert.strictEqual(v4Env.lockStats.docLockAcquires, 1);
    assert.strictEqual(v4Env.lockStats.docLockReleases, 1);
    assert.strictEqual(v4Env.lockStats.getScriptLockCalls, 1);
    assert.strictEqual(v4Env.lockStats.scriptLockAcquires, 1);
    assert.strictEqual(v4Env.lockStats.scriptLockReleases, 1);

    // Verify cache invalidation occurred strictly AFTER the sheet-write DocumentLock release
    const v4ReleaseIdx = v4Env.events.findLastIndex((e) => e.type === 'docLock.releaseLock');
    const v4RemoveIdx = v4Env.events.findIndex((e) => e.type === 'cache.removeAll');
    assert.ok(
      v4RemoveIdx > v4ReleaseIdx,
      'Leaderboard cache invalidation must execute after DocumentLock release'
    );

    // Verify historical rows (156 prior-day rows) were NOT rewritten
    let v4HistUntouched = 0;
    for (const r of v4DataRows) {
      if (r[1] === 'p_v4_bench_01' && r[0] !== "'" + todayUtc) {
        assert.strictEqual(r[2], 'OldV4Nick');
        v4HistUntouched++;
      }
    }
    assert.strictEqual(v4HistUntouched, 156);

    // Verify buildDailyLeaderboardSnapshot_ also reads via Sheets v4 Values.get and resolves NewV4Nick
    const v4Daily = JSON.parse(
      v4Env.sandbox
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'daily',
            participantId: 'p_v4_bench_01',
          },
        })
        .getContent()
    );
    assert.strictEqual(v4Daily.status, 'success');
    assert.strictEqual(v4Daily.me.nickname, 'NewV4Nick');
    assert.strictEqual(v4Daily.me.gamesCompleted, 12);

    const v4Weekly = JSON.parse(
      v4Env.sandbox
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'weekly',
            participantId: 'p_v4_bench_01',
          },
        })
        .getContent()
    );
    assert.strictEqual(v4Weekly.status, 'success');
    assert.strictEqual(v4Weekly.me.nickname, 'NewV4Nick');
    assert.strictEqual(
      v4Env.events.filter((e) => e.type === 'spreadsheet.open').length,
      0,
      'Warm Sheets v4 leaderboard reads must not open SpreadsheetApp'
    );

    // 9b. updateNicknameOnly on warm Sheets v4 path with 168 rows -> exactly 1 batchUpdate (1 row), 0 appends
    const prevBatchCalls = v4Stats.batchUpdateCalls;
    const prevAppendCalls = v4Stats.appendCalls;
    const v4NickOnly = JSON.parse(
      v4Env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_daily_leaderboard_score',
              url: 'https://playmaker.best/',
              participantId: 'p_v4_bench_01',
              nickname: 'NickOnlyV4',
              updateNicknameOnly: true,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(v4NickOnly.status, 'success');
    assert.strictEqual(v4Stats.batchUpdateCalls - prevBatchCalls, 1);
    assert.strictEqual(v4Stats.appendCalls - prevAppendCalls, 0);

    // 9b-inline. Warm Sheets v4 1-RTT submit with includeSnapshotPeriod ('daily' & 'weekly') ->
    // exactly 1 Values.get per submit (under lock), 0 SpreadsheetApp opens, lock released before cache invalidation/warm
    for (const snapPeriod of ['daily', 'weekly']) {
      const getBefore = v4Stats.getCalls;
      const getUnderLockBefore = v4Stats.getCallsUnderLock;
      const eventsBefore = v4Env.events.length;
      const v4InlineSubmit = JSON.parse(
        v4Env.sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'submit_daily_leaderboard_score',
                url: 'https://playmaker.best/',
                participantId: 'p_v4_bench_01',
                nickname: snapPeriod === 'daily' ? 'InlineV4Daily' : 'InlineV4Weekly',
                gameId: 'top_transfers',
                score: 10,
                includeSnapshotPeriod: snapPeriod,
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(v4InlineSubmit.status, 'success');
      assert.ok(
        v4InlineSubmit.snapshot,
        `Expected inline ${snapPeriod} snapshot on Sheets v4 path`
      );
      assert.strictEqual(v4InlineSubmit.snapshot.period, snapPeriod);
      assert.strictEqual(
        v4Stats.getCalls - getBefore,
        1,
        `Warm Sheets v4 1-RTT ${snapPeriod} submit must perform exactly 1 Values.get (reusing in-memory rows)`
      );
      assert.strictEqual(
        v4Stats.getCallsUnderLock - getUnderLockBefore,
        1,
        `Warm Sheets v4 1-RTT ${snapPeriod} submit must perform its single Values.get under DocumentLock`
      );
      assert.strictEqual(
        v4Env.events.filter((e) => e.type === 'spreadsheet.open').length,
        0,
        `Warm Sheets v4 1-RTT ${snapPeriod} submit must not open SpreadsheetApp`
      );
      const stepEvents = v4Env.events.slice(eventsBefore);
      const releaseIdx = stepEvents.findLastIndex((e) => e.type === 'docLock.releaseLock');
      const removeIdx = stepEvents.findIndex((e) => e.type === 'cache.removeAll');
      assert.ok(
        releaseIdx >= 0 && removeIdx > releaseIdx,
        `1-RTT ${snapPeriod} submit must release DocumentLock before cache invalidation and snapshot build`
      );
      // Clear snapshot cache and verify cold GET matches inline snapshot exactly
      v4Env.cacheStore.delete(`daily_lb_v1_${snapPeriod}_${todayUtc}`);
      const coldGet = JSON.parse(
        v4Env.sandbox
          .doGet({
            parameter: {
              action: 'get_daily_leaderboard',
              period: snapPeriod,
              participantId: 'p_v4_bench_01',
            },
          })
          .getContent()
      );
      assert.strictEqual(coldGet.status, 'success');
      assert.deepStrictEqual(v4InlineSubmit.snapshot.entries, coldGet.entries);
      assert.deepStrictEqual(v4InlineSubmit.snapshot.me, coldGet.me);
      assert.strictEqual(v4InlineSubmit.snapshot.totalPlayers, coldGet.totalPlayers);
    }

    // 9c. Sheets v4 batchUpdate failure falls back cleanly to SpreadsheetApp contiguous setValues
    const fbSheet = createMockSheet([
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
      ...buildHistoryRows('p_fb_bench_01', 'OldFbNick'),
    ]);
    let batchUpdateAttempted = 0;
    const failingV4Api = {
      Spreadsheets: {
        Values: {
          batchUpdate: () => {
            batchUpdateAttempted++;
            throw new Error('Transient Sheets v4 503');
          },
        },
      },
    };
    const fbEnv = createInstrumentedEnv({
      sheets: { Daily_Leaderboard_Entries: fbSheet },
      sheetsApi: failingV4Api,
      extraProps: { SHEET_SPREADSHEET_ID: 'sheet-id-123' },
    });
    const fbSubmit = JSON.parse(
      fbEnv.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'submit_daily_leaderboard_score',
              url: 'https://playmaker.best/',
              participantId: 'p_fb_bench_01',
              nickname: 'NewFbNick',
              entries: batch12Entries,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(fbSubmit.status, 'success');
    assert.strictEqual(fbSubmit.upserted, 12);
    assert.strictEqual(
      batchUpdateAttempted,
      1,
      'Expected 1 attempted Sheets v4 batchUpdate before fallback'
    );
    // 6 non-contiguous today rows -> 6 contiguous setValues + 1 append setValues = 7 (never 168!)
    assert.strictEqual(
      fbSheet._writeStats.setValuesCalls,
      7,
      `Expected 7 fallback setValues calls (6 contiguous today ranges + 1 append), got ${fbSheet._writeStats.setValuesCalls}`
    );

    // Baseline comparison: before optimization, 14 days * 12 games = 168 row-by-row setValues RPCs under DocumentLock
    const baselineLockedWriteRpcs = 14 * 12;
    console.log(
      `  ✓ Daily Leaderboard RPC benchmark: lock-held write RPCs ${baselineLockedWriteRpcs} -> ${v4LockedWriteRpcs} (Sheets v4) / ${fbSheet._writeStats.setValuesCalls} (SpreadsheetApp fallback with 6 non-contiguous today ranges + 1 append); updateNicknameOnly -> 1 RPC`
    );
  }

  // 10. Before-and-after benchmark & regression guard: checkOpenChallengeRateLimit_ on ScriptLock
  //     keeps warm-cached doGet handlers unblocked while DocumentLock is held, and fails closed
  //     on ScriptLock contention without falling back to DocumentLock.
  {
    const env = createInstrumentedEnv({});
    const todayUtc = env.sandbox.formatDailyLeaderboardUtcDate_(new Date());

    // Warm caches for all 3 read-only doGet endpoints
    const benchCacheKey = env.sandbox.getDailyBenchmarkCacheKey_('top_transfers', 97);
    env.cacheStore.set(
      benchCacheKey,
      JSON.stringify({
        status: 'success',
        gameId: 'top_transfers',
        puzzleNum: 97,
        sampleCount: 100,
        winRatePct: 72,
      })
    );
    env.cacheStore.set(
      'open_challenge_v1_oc_iso9876',
      JSON.stringify({
        id: 'oc_iso9876',
        gameId: 'top_transfers',
        puzzleNum: 97,
        lang: 'en',
        creatorName: 'Host',
        creatorParticipantId: 'p_host_iso',
        createdAt: new Date().toISOString(),
        entries: [],
      })
    );
    const lbCacheKey = env.sandbox.getDailyLeaderboardCacheKey_('daily', todayUtc);
    env.cacheStore.set(
      lbCacheKey,
      JSON.stringify({
        date: todayUtc,
        period: 'daily',
        totalPlayers: 1,
        topEntries: [
          {
            participantId: 'p_lb_iso',
            nickname: 'WarmCachePlayer',
            totalPoints: 100,
            gamesCompleted: 1,
            rank: 1,
          },
        ],
      })
    );

    // Hold DocumentLock (simulating an active rollup or sheet write)
    env.setDocLockHeld(true);

    const rlDirect = env.sandbox.checkOpenChallengeRateLimit_(
      'create_open_challenge',
      'p_iso_direct'
    );
    assert.strictEqual(rlDirect.allowed, true);
    assert.strictEqual(env.cacheStats.getAllCalls, 1);
    assert.strictEqual(env.cacheStats.putAllCalls, 1);

    const benchRes = JSON.parse(
      env.sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'top_transfers',
            puzzleNum: '97',
            participantId: 'p_iso_get',
          },
        })
        .getContent()
    );
    assert.strictEqual(benchRes.status, 'success');
    assert.strictEqual(benchRes.sampleCount, 100);

    const ocRes = JSON.parse(
      env.sandbox
        .doGet({
          parameter: {
            action: 'get_open_challenge',
            id: 'oc_iso9876',
            participantId: 'p_iso_get',
          },
        })
        .getContent()
    );
    assert.strictEqual(ocRes.status, 'success');
    assert.strictEqual(ocRes.challenge.id, 'oc_iso9876');

    const lbRes = JSON.parse(
      env.sandbox
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'daily',
            participantId: 'p_iso_get',
          },
        })
        .getContent()
    );
    assert.strictEqual(lbRes.status, 'success');
    assert.strictEqual(lbRes.cached, true);
    assert.strictEqual(lbRes.entries.length, 1);

    env.setDocLockHeld(false);

    // Must have made 0 DocumentLock calls (fails immediately if DocumentLock is restored)
    assert.strictEqual(
      env.lockStats.getDocumentLockCalls,
      0,
      'Regression: checkOpenChallengeRateLimit_ called LockService.getDocumentLock()'
    );
    assert.strictEqual(env.lockStats.docLockAcquires, 0);
    // Warm get_daily_benchmarks, get_open_challenge, and get_daily_leaderboard all return
    // lock-free from CacheService before rate limiting (only the 1 direct checkOpenChallengeRateLimit_ acquires ScriptLock)
    assert.strictEqual(env.lockStats.scriptLockAcquires, 1);
    assert.strictEqual(env.lockStats.scriptLockReleases, 1);

    // When ScriptLock is busy, checkOpenChallengeRateLimit_ fails closed and never falls back to DocumentLock
    const heldScriptLock = env.sandbox.LockService.getScriptLock();
    assert.strictEqual(heldScriptLock.tryLock(5000), true);
    const docCallsBefore = env.lockStats.getDocumentLockCalls;
    const rlBusyScript = env.sandbox.checkOpenChallengeRateLimit_(
      'get_daily_benchmarks',
      'p_iso_busy'
    );
    heldScriptLock.releaseLock();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rlBusyScript)), {
      allowed: false,
      scope: 'error',
      retryAfterSec: 60,
    });
    assert.strictEqual(
      env.lockStats.getDocumentLockCalls,
      docCallsBefore,
      'checkOpenChallengeRateLimit_ must never fall back to DocumentLock when ScriptLock is busy'
    );

    console.log(
      '  ✓ Shared rate-limiter ScriptLock isolation benchmark: DocumentLock acquisitions during checkOpenChallengeRateLimit_ & 3 warm doGet handlers: 4 -> 0'
    );
  }

  // 11. markSheetRowApplied_ (handleMarkOverrideApplied & handleMarkReviewApplied) isolates onto DocumentLock,
  //     never touches ScriptLock when getDocumentLock is available, does not stall rate limiters, and handles timeouts.
  {
    let docLockHeldDuringWrite = false;
    let scriptLockHeldDuringWrite = true;
    let concurrentVarResult = null;
    let concurrentGiphyResult = null;

    const overridesSheet = createMockSheet(
      [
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
          'Puzzle ID',
          'Table Number',
          'Table Numbers',
          'Nationality',
          'Club',
          'Appearances',
          'Step Number',
          'Player ID',
          'Applied Date',
        ],
        [
          '2026-12-25T00:00:00Z',
          'top_transfers',
          10,
          'Eden Hazard',
          '€100.0M Transfer',
          100000000,
          '2019',
          'Chelsea',
          'Real Madrid',
          0,
          'Verified',
          'Approved',
          '10',
          0,
          '',
          '',
          '',
          '',
          0,
          '',
          '',
        ],
      ],
      {
        onSetValue: () => {
          docLockHeldDuringWrite = env.isDocLockHeld();
          scriptLockHeldDuringWrite = env.isScriptLockHeld();
          concurrentVarResult = env.sandbox.checkAndIncrementVarRateLimit('v-conc', 's-conc', '');
          concurrentGiphyResult = env.sandbox.consumeGiphyFetchBudget_();
        },
      }
    );

    const reviewSheet = createMockSheet([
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
        '2026-12-25T00:00:00Z',
        '2026-12-25',
        'top_scorers',
        12,
        'Player X',
        '10',
        '11',
        'Fix',
        'Approved',
        '',
      ],
    ]);

    const env = createInstrumentedEnv({
      sheets: { 'Puzzle Overrides': overridesSheet, 'Puzzle Review': reviewSheet },
    });

    const overrideOut = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_override_applied',
              adminToken: 'test-admin-token',
              rowIndex: 2,
              gameId: 'top_transfers',
              puzzleId: '10',
              player_name: 'Eden Hazard',
              appliedDate: '2026-12-26T00:00:00Z',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(overrideOut.status, 'success');
    assert.strictEqual(docLockHeldDuringWrite, true, 'markSheetRowApplied_ must hold DocumentLock');
    assert.strictEqual(
      scriptLockHeldDuringWrite,
      false,
      'markSheetRowApplied_ must NOT hold ScriptLock'
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(concurrentVarResult)), { allowed: true });
    assert.strictEqual(concurrentGiphyResult, true);
    assert.strictEqual(env.lockStats.docLockAcquires, 1);
    assert.strictEqual(env.lockStats.docLockReleases, 1);
    // Only the 2 concurrent rate-limiter checks used ScriptLock; markSheetRowApplied_ used 0
    assert.strictEqual(env.lockStats.getScriptLockCalls, 2);

    // handleMarkReviewApplied also uses DocumentLock and 0 ScriptLock calls
    const scriptBefore = env.lockStats.getScriptLockCalls;
    const reviewOut = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_review_applied',
              adminToken: 'test-admin-token',
              rowIndex: 2,
              gameId: 'top_scorers',
              puzzleNum: 12,
              appliedDate: '2026-12-26T01:00:00Z',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(reviewOut.status, 'success');
    assert.strictEqual(env.lockStats.docLockAcquires, 2);
    assert.strictEqual(env.lockStats.docLockReleases, 2);
    assert.strictEqual(
      env.lockStats.getScriptLockCalls,
      scriptBefore,
      'handleMarkReviewApplied must make 0 ScriptLock calls when getDocumentLock is available'
    );

    // DocumentLock timeout returns clear retryable error without mutating sheet
    env.setDocLockHeld(true);
    const timeoutOut = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_review_applied',
              adminToken: 'test-admin-token',
              rowIndex: 2,
              gameId: 'top_scorers',
              puzzleNum: 12,
              appliedDate: '2026-12-26T02:00:00Z',
            }),
          },
        })
        .getContent()
    );
    env.setDocLockHeld(false);
    assert.strictEqual(timeoutOut.status, 'error');
    assert.match(timeoutOut.message, /retry/i);
    assert.strictEqual(
      reviewSheet._rows[1][9],
      '2026-12-26T01:00:00Z',
      'Timed-out markSheetRowApplied_ must not overwrite cell'
    );

    console.log(
      '  ✓ markSheetRowApplied_ isolates onto DocumentLock, keeps ScriptLock rate limiters unblocked, and fails cleanly on timeout'
    );
  }

  // 12. handleVarCheck VAR Reviews SpreadsheetApp fallback acquires DocumentLock atomically and skips safely on timeout
  {
    let docLockHeldDuringVarReviewAppend = false;
    let scriptLockHeldDuringVarReviewAppend = true;
    const varReviewsSheet = createMockSheet([], {
      onAppendRow: () => {
        docLockHeldDuringVarReviewAppend = env.isDocLockHeld();
        scriptLockHeldDuringVarReviewAppend = env.isScriptLockHeld();
      },
    });
    const env = createInstrumentedEnv({
      sheets: { 'VAR Reviews': varReviewsSheet },
      geminiVerdict: {
        accepted: false,
        reason: 'Did not play for club.',
      },
    });
    const out = JSON.parse(env.sandbox.doPost(makeVarCheckEvent()).getContent());
    assert.strictEqual(out.accepted, false);
    assert.strictEqual(
      docLockHeldDuringVarReviewAppend,
      true,
      'VAR Reviews fallback appendRow must execute under DocumentLock'
    );
    assert.strictEqual(
      scriptLockHeldDuringVarReviewAppend,
      false,
      'VAR Reviews fallback must not hold ScriptLock'
    );
    assert.strictEqual(env.lockStats.docLockAcquires, 1);
    assert.strictEqual(env.lockStats.docLockReleases, 1);

    // Timeout on VAR Reviews fallback skips sheet write without failing user verdict
    const rowsBefore = varReviewsSheet._rows.length;
    env.setDocLockHeld(true);
    const outBusy = JSON.parse(
      env.sandbox
        .doPost(makeVarCheckEvent({ visitorId: 'v-busy', context: 'Different context' }))
        .getContent()
    );
    env.setDocLockHeld(false);
    assert.strictEqual(outBusy.accepted, false);
    assert.strictEqual(
      varReviewsSheet._rows.length,
      rowsBefore,
      'VAR Reviews fallback must skip appendRow when DocumentLock times out'
    );
    console.log(
      '  ✓ handleVarCheck VAR Reviews fallback executes atomically under DocumentLock and skips cleanly on timeout'
    );
  }

  // 13. handlePuzzleAudit acquires DocumentLock across Puzzle Audits + Puzzle Review writes and returns retryable error on timeout
  {
    let docLockHeldDuringAuditAppend = false;
    let docLockHeldDuringReviewWrite = false;
    let concurrentVarResult = null;
    const auditSheet = createMockSheet([], {
      onAppendRow: () => {
        if (auditSheet._rows.length === 2) {
          docLockHeldDuringAuditAppend = env.isDocLockHeld();
          assert.strictEqual(env.isScriptLockHeld(), false);
          concurrentVarResult = env.sandbox.checkAndIncrementVarRateLimit(
            'v-audit-conc',
            's-audit-conc',
            ''
          );
        }
      },
    });
    auditSheet._rows.push([
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ]);
    const reviewSheet = createMockSheet(
      [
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
      ],
      {
        onSetValues: () => {
          docLockHeldDuringReviewWrite = env.isDocLockHeld();
          assert.strictEqual(env.isScriptLockHeld(), false);
        },
      }
    );

    const env = createInstrumentedEnv({
      sheets: { 'Puzzle Audits': auditSheet, 'Puzzle Review': reviewSheet },
    });
    env.cacheStore.set('approved_reviews_v1', '[]');

    const auditOut = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'test-admin-token',
              targetDate: '2026-12-26',
              puzzleNum: 99,
              status: 'ISSUES_FOUND',
              gamesAudited: 'top_transfers',
              issuesCount: 1,
              fixesCount: 0,
              execTimeSec: 0.8,
              summary: 'Lock test',
              flaggedReviews: [
                {
                  game_id: 'top_transfers',
                  puzzle_num: 99,
                  field: 'Fee',
                  current: '€50M',
                  correct: '€60M',
                  reason: 'Verified fee',
                },
              ],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(auditOut.status, 'success');
    assert.strictEqual(docLockHeldDuringAuditAppend, true);
    assert.strictEqual(docLockHeldDuringReviewWrite, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(concurrentVarResult)), { allowed: true });
    assert.strictEqual(env.lockStats.docLockAcquires, 1);
    assert.strictEqual(env.lockStats.docLockReleases, 1);
    // Only the concurrent VAR rate limit check called getScriptLock
    assert.strictEqual(env.lockStats.getScriptLockCalls, 1);
    assert.strictEqual(env.cacheStore.has('approved_reviews_v1'), false);

    // Cache invalidation must happen strictly AFTER DocumentLock release
    const releaseIdx = env.events.findLastIndex((e) => e.type === 'docLock.releaseLock');
    const removeIdx = env.events.findLastIndex(
      (e) => e.type === 'cache.remove' || e.type === 'cache.removeAll'
    );
    assert(
      releaseIdx >= 0 && removeIdx > releaseIdx,
      'handlePuzzleAudit must invalidate approved_reviews_v1 after DocumentLock release'
    );

    // Timeout returns retryable JSON error without writing to either sheet
    const auditRowsBefore = auditSheet._rows.length;
    const reviewRowsBefore = reviewSheet._rows.length;
    env.setDocLockHeld(true);
    const busyAuditOut = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'test-admin-token',
              targetDate: '2026-12-26',
              puzzleNum: 100,
              status: 'OK',
              flaggedReviews: [
                {
                  game_id: 'top_scorers',
                  puzzle_num: 100,
                  field: 'Goals',
                  current: '10',
                  correct: '12',
                  reason: 'Should not write on timeout',
                },
              ],
            }),
          },
        })
        .getContent()
    );
    env.setDocLockHeld(false);
    assert.strictEqual(busyAuditOut.status, 'error');
    assert.match(busyAuditOut.message, /retry/i);
    assert.strictEqual(auditSheet._rows.length, auditRowsBefore);
    assert.strictEqual(reviewSheet._rows.length, reviewRowsBefore);

    console.log(
      '  ✓ handlePuzzleAudit serializes Puzzle Audits & Puzzle Review writes on DocumentLock and returns retryable error on timeout'
    );
  }

  // 14. touchPrivateLeaguesLastActiveForParticipant_ skips locking on daily touch cache hit,
  //     acquires DocumentLock BEFORE reading Private_Leagues when writes are needed, and skips safely on timeout.
  {
    const todayUtc = '2026-12-26';
    const oldIso = '2026-12-01T00:00:00.000Z';
    const nowIso = '2026-12-26T12:00:00.000Z';

    // 14a. All active leagues already cached as touched today -> 0 lock calls, 0 sheet reads/writes
    const envCached = createInstrumentedEnv({});
    envCached.cacheStore.set(
      envCached.sandbox.getPrivateLeagueMemberCacheKey_('p_touch_1'),
      JSON.stringify(['LGA111'])
    );
    envCached.cacheStore.set(
      envCached.sandbox.getPrivateLeagueTouchedCacheKey_('LGA111', todayUtc),
      'true'
    );
    envCached.sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      null,
      null,
      'p_touch_1',
      todayUtc,
      nowIso
    );
    assert.strictEqual(
      envCached.lockStats.getDocumentLockCalls,
      0,
      'Cached daily touch must not call getDocumentLock'
    );
    assert.strictEqual(
      envCached.lockStats.getScriptLockCalls,
      0,
      'Cached daily touch must not call getScriptLock'
    );
    assert.strictEqual(envCached.lockStats.docLockAcquires, 0);

    // 14b. Untouched league -> acquires DocumentLock BEFORE reading Private_Leagues and updates under lock
    let readUnderDocLock = false;
    let writeUnderDocLock = false;
    const leaguesSheet = createMockSheet(
      [
        ['League Code', 'League Name', 'Creator ID', 'Created At', 'Last Active At'],
        ['LGA111', 'Alpha FC', 'p_touch_2', oldIso, oldIso],
        ['LGB222', 'Beta FC', 'p_other', oldIso, oldIso],
      ],
      {
        onGetValues: () => {
          readUnderDocLock = envWrite.isDocLockHeld();
          assert.strictEqual(envWrite.isScriptLockHeld(), false);
        },
        onSetValues: () => {
          writeUnderDocLock = envWrite.isDocLockHeld();
          assert.strictEqual(envWrite.isScriptLockHeld(), false);
        },
      }
    );
    const envWrite = createInstrumentedEnv({
      sheets: { Private_Leagues: leaguesSheet },
    });
    const touchedKeyA = envWrite.sandbox.getPrivateLeagueTouchedCacheKey_('LGA111', todayUtc);
    envWrite.cacheStore.set(
      envWrite.sandbox.getPrivateLeagueMemberCacheKey_('p_touch_2'),
      JSON.stringify(['LGA111'])
    );
    envWrite.sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      null,
      null,
      'p_touch_2',
      todayUtc,
      nowIso
    );
    assert.strictEqual(
      readUnderDocLock,
      true,
      'Private_Leagues rows must be read AFTER acquiring DocumentLock'
    );
    assert.strictEqual(
      writeUnderDocLock,
      true,
      'Private_Leagues Last Active At write must execute under DocumentLock'
    );
    assert.strictEqual(envWrite.lockStats.docLockAcquires, 1);
    assert.strictEqual(envWrite.lockStats.docLockReleases, 1);
    assert.strictEqual(envWrite.lockStats.getScriptLockCalls, 0);
    assert.strictEqual(leaguesSheet._rows[1][4], nowIso);
    assert.strictEqual(leaguesSheet._rows[2][4], oldIso);
    assert.strictEqual(envWrite.cacheStore.get(touchedKeyA), 'true');

    // Touched cache put must happen strictly AFTER DocumentLock release
    const touchReleaseIdx = envWrite.events.findLastIndex((e) => e.type === 'docLock.releaseLock');
    const touchPutIdx = envWrite.events.findLastIndex(
      (e) =>
        (e.type === 'cache.putAll' && e.keys.includes(touchedKeyA)) ||
        (e.type === 'cache.put' && e.key === touchedKeyA)
    );
    assert(
      touchReleaseIdx >= 0 && touchPutIdx > touchReleaseIdx,
      'Touched cache write must execute after DocumentLock release'
    );

    // 14c. Lock timeout skips read/write and does not poison touched cache
    const leaguesSheetBusy = createMockSheet([
      ['League Code', 'League Name', 'Creator ID', 'Created At', 'Last Active At'],
      ['LGC333', 'Gamma FC', 'p_touch_3', oldIso, oldIso],
    ]);
    const envBusy = createInstrumentedEnv({
      sheets: { Private_Leagues: leaguesSheetBusy },
    });
    const touchedKeyC = envBusy.sandbox.getPrivateLeagueTouchedCacheKey_('LGC333', todayUtc);
    envBusy.cacheStore.set(
      envBusy.sandbox.getPrivateLeagueMemberCacheKey_('p_touch_3'),
      JSON.stringify(['LGC333'])
    );
    envBusy.setDocLockHeld(true);
    envBusy.sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      null,
      null,
      'p_touch_3',
      todayUtc,
      nowIso
    );
    envBusy.setDocLockHeld(false);
    assert.strictEqual(leaguesSheetBusy._readStats.getValuesCalls, 0);
    assert.strictEqual(leaguesSheetBusy._writeStats.setValuesCalls, 0);
    assert.strictEqual(leaguesSheetBusy._rows[1][4], oldIso);
    assert.strictEqual(envBusy.cacheStore.has(touchedKeyC), false);

    console.log(
      '  ✓ touchPrivateLeaguesLastActiveForParticipant_ skips locking on cache hit, locks before reading Private_Leagues, and skips cleanly on timeout'
    );
  }

  // 15. pruneInactivePrivateLeaguesInDoc_ batches rescued league column-E updates into 1 O(1) setValues RPC when prunedLeagues === 0
  {
    const nowMs = Date.parse('2026-12-26T12:00:00.000Z');
    const staleIso = new Date(nowMs - 100 * 86400 * 1000).toISOString();
    const freshIso = new Date(nowMs - 5 * 86400 * 1000).toISOString();
    const recentScoreIso = new Date(nowMs - 2 * 86400 * 1000).toISOString();
    const recentDate = recentScoreIso.slice(0, 10);

    const setValuesRanges = [];
    const leaguesSheet = createMockSheet(
      [
        ['League Code', 'League Name', 'Creator ID', 'Created At', 'Last Active At'],
        ['FRSH01', 'Fresh One', 'p_f1', freshIso, freshIso],
        ['RESC01', 'Rescued One', 'p_r1', staleIso, staleIso],
        ['RESC02', 'Rescued Two', 'p_r2', staleIso, staleIso],
        ['FRSH02', 'Fresh Two', 'p_f2', freshIso, freshIso],
        ['RESC03', 'Rescued Three', 'p_r3', staleIso, staleIso],
        ['RESC04', 'Rescued Four', 'p_r4', staleIso, staleIso],
        ['RESC05', 'Rescued Five', 'p_r5', staleIso, staleIso],
      ],
      {
        onSetValues: (info) => {
          setValuesRanges.push(info);
        },
      }
    );
    const membersSheet = createMockSheet([
      ['League Code', 'Participant ID', 'Nickname', 'Joined At', 'Status'],
      ['RESC01', 'p_r1', 'R1', staleIso, 'active'],
      ['RESC02', 'p_r2', 'R2', staleIso, 'active'],
      ['RESC03', 'p_r3', 'R3', staleIso, 'active'],
      ['RESC04', 'p_r4', 'R4', staleIso, 'active'],
      ['RESC05', 'p_r5', 'R5', staleIso, 'active'],
    ]);
    const lbSheet = createMockSheet([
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
      ["'" + recentDate, 'p_r1', 'R1', 'top_transfers', 10, 10, 100, recentScoreIso],
      ["'" + recentDate, 'p_r2', 'R2', 'top_transfers', 10, 10, 100, recentScoreIso],
      ["'" + recentDate, 'p_r3', 'R3', 'top_transfers', 10, 10, 100, recentScoreIso],
      ["'" + recentDate, 'p_r4', 'R4', 'top_transfers', 10, 10, 100, recentScoreIso],
      ["'" + recentDate, 'p_r5', 'R5', 'top_transfers', 10, 10, 100, recentScoreIso],
    ]);

    const env = createInstrumentedEnv({
      sheets: {
        Private_Leagues: leaguesSheet,
        Private_League_Members: membersSheet,
        Daily_Leaderboard_Entries: lbSheet,
      },
    });
    const doc = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const pruneRes = env.sandbox.pruneInactivePrivateLeaguesInDoc_(doc, nowMs);

    assert.strictEqual(pruneRes.prunedLeagues, 0);
    assert.strictEqual(pruneRes.prunedLeagueMembers, 0);
    assert.strictEqual(
      leaguesSheet._writeStats.setValuesCalls,
      1,
      `Expected O(1) single setValues RPC for 5 rescued leagues, got ${leaguesSheet._writeStats.setValuesCalls}`
    );
    assert.strictEqual(setValuesRanges.length, 1);
    assert.strictEqual(setValuesRanges[0].startRow, 2);
    assert.strictEqual(setValuesRanges[0].startCol, 5);
    assert.strictEqual(setValuesRanges[0].numRows, 7);
    assert.strictEqual(setValuesRanges[0].numCols, 1);

    // Non-rescued rows preserved; all 5 rescued rows refreshed to recentScoreIso
    assert.strictEqual(leaguesSheet._rows[1][4], freshIso);
    assert.strictEqual(leaguesSheet._rows[2][4], recentScoreIso);
    assert.strictEqual(leaguesSheet._rows[3][4], recentScoreIso);
    assert.strictEqual(leaguesSheet._rows[4][4], freshIso);
    assert.strictEqual(leaguesSheet._rows[5][4], recentScoreIso);
    assert.strictEqual(leaguesSheet._rows[6][4], recentScoreIso);
    assert.strictEqual(leaguesSheet._rows[7][4], recentScoreIso);

    console.log(
      '  ✓ pruneInactivePrivateLeaguesInDoc_ batches 5 rescued leagues into 1 O(1) column-E setValues RPC (5 -> 1)'
    );
  }

  // 16. handleCreatePrivateLeague_ & handleJoinPrivateLeague_ reuse post-write rows and mark touched cache:
  //     - With entries + includeSnapshotPeriod: 0 post-lock batchGet, 0 post-lock Private_Leagues reads, 1 DocumentLock total
  //     - With empty entries + includeSnapshotPeriod: 0 post-lock batchGet, 1 post-lock Daily_Leaderboard_Entries Values.get
  {
    const today = new Date().toISOString().slice(0, 10);
    const leagueHeaders = [
      'League Code',
      'League Name',
      'Created By',
      'Created At',
      'Last Active At',
    ];
    const memberHeaders = ['League Code', 'Participant ID', 'Player Name', 'Joined At', 'Status'];
    const lbHeaders = [
      'UTC Date',
      'Participant ID',
      'Player Name',
      'Game ID',
      'Raw Score',
      'Max Score',
      'Normalized Points',
      'Updated At',
    ];

    const leaguesSheet = createMockSheet([leagueHeaders]);
    const membersSheet = createMockSheet([memberHeaders]);
    const lbSheet = createMockSheet([lbHeaders]);

    const sheetsMap = {
      Private_Leagues: leaguesSheet,
      Private_League_Members: membersSheet,
      Daily_Leaderboard_Entries: lbSheet,
    };

    const parseRange = (a1) => {
      const bang = String(a1).indexOf('!');
      const sheetName = String(a1)
        .slice(0, bang)
        .replace(/^'+|'+$/g, '');
      const cellPart = String(a1).slice(bang + 1);
      const [startRef, endRef] = cellPart.split(':');
      const colToIdx = (letters) => {
        let n = 0;
        for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
        return n - 1;
      };
      const parseRef = (ref) => {
        const m = /^([A-Z]+)(\d+)?$/i.exec(ref);
        return { col: colToIdx(m[1].toUpperCase()), row: m[2] ? parseInt(m[2], 10) : null };
      };
      const s = parseRef(startRef);
      const e = endRef ? parseRef(endRef) : s;
      return { sheetName, startRow: s.row || 1, endRow: e.row, startCol: s.col, endCol: e.col };
    };
    const readRange = (a1) => {
      const p = parseRange(a1);
      const sheet = sheetsMap[p.sheetName];
      const maxRow = p.endRow ? Math.min(p.endRow, sheet._rows.length) : sheet._rows.length;
      const out = [];
      for (let r = p.startRow - 1; r < maxRow; r++) {
        const row = sheet._rows[r] || [];
        const slice = [];
        for (let c = p.startCol; c <= p.endCol; c++) {
          slice.push(row[c] !== undefined ? row[c] : '');
        }
        out.push(slice);
      }
      return out;
    };
    const writeRange = (a1, values) => {
      const p = parseRange(a1);
      const sheet = sheetsMap[p.sheetName];
      for (let r = 0; r < values.length; r++) {
        const rowIdx = p.startRow - 1 + r;
        while (sheet._rows.length <= rowIdx) sheet._rows.push([]);
        for (let c = 0; c < values[r].length; c++) {
          sheet._rows[rowIdx][p.startCol + c] = values[r][c];
        }
      }
    };

    const v4ReadEvents = [];
    const sheetsApi = {
      Spreadsheets: {
        Values: {
          get(spreadsheetId, range) {
            v4ReadEvents.push({
              method: 'get',
              range,
              docLockHeld: env.isDocLockHeld(),
            });
            const values = readRange(range);
            return values.length > 0 ? { range, values } : { range };
          },
          batchGet(spreadsheetId, params) {
            const ranges = Array.from((params && params.ranges) || []);
            v4ReadEvents.push({
              method: 'batchGet',
              ranges,
              docLockHeld: env.isDocLockHeld(),
            });
            return {
              spreadsheetId,
              valueRanges: ranges.map((range) => {
                const values = readRange(range);
                return values.length > 0 ? { range, values } : { range };
              }),
            };
          },
          append(resource, spreadsheetId, range) {
            const p = parseRange(range);
            const sheet = sheetsMap[p.sheetName];
            for (const row of resource.values || []) sheet._rows.push([...row]);
            return { spreadsheetId };
          },
          batchUpdate(resource, spreadsheetId) {
            for (const item of resource.data || []) writeRange(item.range, item.values || []);
            return { spreadsheetId };
          },
        },
      },
    };

    const env = createInstrumentedEnv({
      sheets: sheetsMap,
      sheetsApi,
      extraProps: { SPREADSHEET_ID: 'sheet-id-123' },
    });

    // Warm init & header caches so handlers execute on Sheets v4 fast path
    env.cacheStore.set(env.sandbox.SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUES, 'true');
    env.cacheStore.set(env.sandbox.SHEET_INIT_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS, 'true');
    env.cacheStore.set(env.sandbox.SHEET_INIT_CACHE_KEY_DAILY_LEADERBOARD, 'true');
    env.cacheStore.set(
      env.sandbox.SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUES,
      JSON.stringify(leagueHeaders)
    );
    env.cacheStore.set(
      env.sandbox.SHEET_HEADERS_CACHE_KEY_PRIVATE_LEAGUE_MEMBERS,
      JSON.stringify(memberHeaders)
    );
    env.cacheStore.set(
      env.sandbox.SHEET_HEADERS_CACHE_KEY_DAILY_LEADERBOARD,
      JSON.stringify(lbHeaders)
    );

    const callPost = (payload) =>
      JSON.parse(
        env.sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()
      );

    // 16a. Create with entries + includeSnapshotPeriod -> 0 post-lock batchGet, 0 post-lock get, 1 docLock
    v4ReadEvents.length = 0;
    const docLocksBeforeCreate = env.lockStats.docLockAcquires;
    const created = callPost({
      type: 'create_private_league',
      participantId: 'p_v4_creator_1',
      nickname: 'CreatorV4',
      leagueName: 'V4 FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10 }],
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.snapshot.me.totalPoints, 90);
    assert.strictEqual(env.lockStats.docLockAcquires - docLocksBeforeCreate, 1);
    const createPostLock = v4ReadEvents.filter((e) => !e.docLockHeld);
    assert.strictEqual(
      createPostLock.filter((e) => e.method === 'batchGet').length,
      0,
      'Create with entries must perform 0 post-lock batchGet calls'
    );
    assert.strictEqual(
      createPostLock.filter((e) => e.method === 'get').length,
      0,
      'Create with entries must perform 0 post-lock Values.get calls'
    );

    // 16b. Join with entries + includeSnapshotPeriod -> 0 post-lock batchGet, 0 post-lock get, 1 docLock
    v4ReadEvents.length = 0;
    const docLocksBeforeJoin = env.lockStats.docLockAcquires;
    const joined = callPost({
      type: 'join_private_league',
      participantId: 'p_v4_joiner_1',
      nickname: 'JoinerV4',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_scorers', score: 8, maxScore: 10 }],
    });
    assert.strictEqual(joined.status, 'success');
    assert.strictEqual(joined.snapshot.league.memberCount, 2);
    assert.strictEqual(joined.snapshot.me.totalPoints, 80);
    assert.strictEqual(env.lockStats.docLockAcquires - docLocksBeforeJoin, 1);
    const joinPostLock = v4ReadEvents.filter((e) => !e.docLockHeld);
    assert.strictEqual(
      joinPostLock.filter((e) => e.method === 'batchGet').length,
      0,
      'Join with entries must perform 0 post-lock batchGet calls'
    );
    assert.strictEqual(
      joinPostLock.filter((e) => e.method === 'get').length,
      0,
      'Join with entries must perform 0 post-lock Values.get calls'
    );

    // 16c. Create with empty entries + includeSnapshotPeriod -> 0 post-lock batchGet, 1 post-lock Daily_Leaderboard_Entries get
    v4ReadEvents.length = 0;
    const createdEmpty = callPost({
      type: 'create_private_league',
      participantId: 'p_v4_creator_2',
      nickname: 'EmptyCreateV4',
      leagueName: 'Empty V4 FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [],
    });
    assert.strictEqual(createdEmpty.status, 'success');
    const createEmptyPostLock = v4ReadEvents.filter((e) => !e.docLockHeld);
    assert.strictEqual(createEmptyPostLock.filter((e) => e.method === 'batchGet').length, 0);
    assert.strictEqual(createEmptyPostLock.filter((e) => e.method === 'get').length, 1);
    assert.ok(
      createEmptyPostLock[0].range.startsWith("'Daily_Leaderboard_Entries'!A2:"),
      `Expected Daily_Leaderboard_Entries read, got ${createEmptyPostLock[0].range}`
    );

    // 16d. Join with empty entries + includeSnapshotPeriod -> 0 post-lock batchGet, 1 post-lock Daily_Leaderboard_Entries get
    v4ReadEvents.length = 0;
    const joinedEmpty = callPost({
      type: 'join_private_league',
      participantId: 'p_v4_joiner_2',
      nickname: 'EmptyJoinV4',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'weekly',
      entries: [],
    });
    assert.strictEqual(joinedEmpty.status, 'success');
    assert.strictEqual(joinedEmpty.snapshot.league.memberCount, 3);
    const joinEmptyPostLock = v4ReadEvents.filter((e) => !e.docLockHeld);
    assert.strictEqual(joinEmptyPostLock.filter((e) => e.method === 'batchGet').length, 0);
    assert.strictEqual(joinEmptyPostLock.filter((e) => e.method === 'get').length, 1);
    assert.ok(
      joinEmptyPostLock[0].range.startsWith("'Daily_Leaderboard_Entries'!A2:"),
      `Expected Daily_Leaderboard_Entries read, got ${joinEmptyPostLock[0].range}`
    );

    console.log(
      '  ✓ Private league create/join reuse post-write rows & touched cache (0 post-lock v4 reads with entries; 1 Daily_Leaderboard_Entries read without entries)'
    );
  }

  // ── Test 17: releaseSheetWriteLock_ flushes on outermost lock release and survives flush errors ──
  {
    const env = createInstrumentedEnv();
    const callOrder = [];
    const warnings = [];
    let shouldThrowOnFlush = false;

    env.sandbox.console.warn = (...args) => {
      warnings.push(args.join(' '));
    };
    env.sandbox.SpreadsheetApp.flush = () => {
      callOrder.push('flush');
      if (shouldThrowOnFlush) {
        throw new Error('Simulated SpreadsheetApp.flush outage');
      }
    };

    const origGetDocLock = env.sandbox.LockService.getDocumentLock;
    env.sandbox.LockService.getDocumentLock = () => {
      const inner = origGetDocLock();
      return {
        tryLock(ms) {
          callOrder.push('tryLock');
          return inner.tryLock(ms);
        },
        releaseLock() {
          callOrder.push('releaseLock');
          return inner.releaseLock();
        },
      };
    };

    // 17a. Single outermost lock flushes BEFORE releaseLock()
    const handle1 = env.sandbox.acquireSheetWriteLock_(5000);
    assert.strictEqual(handle1.acquired, true);
    env.sandbox.releaseSheetWriteLock_(handle1, 'Test single write');
    assert.deepStrictEqual(
      callOrder,
      ['tryLock', 'flush', 'releaseLock'],
      'Outermost releaseSheetWriteLock_ must flush before calling releaseLock()'
    );

    // 17b. Nested locks only flush when outermost lock (depth === 1) releases
    callOrder.length = 0;
    const outerHandle = env.sandbox.acquireSheetWriteLock_(5000);
    // Simulate re-entrant inner lock handle (LockService in GAS is re-entrant per execution)
    const innerLock = {
      tryLock() {
        callOrder.push('inner.tryLock');
        return true;
      },
      releaseLock() {
        callOrder.push('inner.releaseLock');
      },
    };
    const origGetDocLock2 = env.sandbox.LockService.getDocumentLock;
    env.sandbox.LockService.getDocumentLock = () => innerLock;
    const innerHandle = env.sandbox.acquireSheetWriteLock_(5000);
    env.sandbox.LockService.getDocumentLock = origGetDocLock2;

    assert.strictEqual(outerHandle.acquired, true);
    assert.strictEqual(innerHandle.acquired, true);

    env.sandbox.releaseSheetWriteLock_(innerHandle, 'Inner write');
    assert.deepStrictEqual(
      callOrder,
      ['tryLock', 'inner.tryLock', 'inner.releaseLock'],
      'Nested inner lock release (depth > 1) must not flush prematurely'
    );

    env.sandbox.releaseSheetWriteLock_(outerHandle, 'Outer write');
    assert.deepStrictEqual(
      callOrder,
      ['tryLock', 'inner.tryLock', 'inner.releaseLock', 'flush', 'releaseLock'],
      'Outermost lock release (depth === 1) must flush before releaseLock()'
    );

    // 17c. Throwing SpreadsheetApp.flush() still calls releaseLock() and resets activeSheetWriteLockDepth_ to 0
    callOrder.length = 0;
    warnings.length = 0;
    shouldThrowOnFlush = true;
    const handleThrow = env.sandbox.acquireSheetWriteLock_(5000);
    assert.strictEqual(handleThrow.acquired, true);
    env.sandbox.releaseSheetWriteLock_(handleThrow, 'Throwing flush write');
    assert.deepStrictEqual(
      callOrder,
      ['tryLock', 'flush', 'releaseLock'],
      'releaseLock() must still execute even when SpreadsheetApp.flush() throws'
    );
    assert.ok(
      warnings.some((w) => w.includes('Simulated SpreadsheetApp.flush outage')),
      'Flush error must be logged via console.warn'
    );

    // Verify depth was decremented back to 0 so the next outermost lock still flushes
    callOrder.length = 0;
    shouldThrowOnFlush = false;
    const handleAfter = env.sandbox.acquireSheetWriteLock_(5000);
    assert.strictEqual(handleAfter.acquired, true);
    env.sandbox.releaseSheetWriteLock_(handleAfter, 'Post-error write');
    assert.deepStrictEqual(
      callOrder,
      ['tryLock', 'flush', 'releaseLock'],
      'activeSheetWriteLockDepth_ must not leak after a flush error'
    );

    console.log(
      '  ✓ releaseSheetWriteLock_ flushes before releaseLock() on outermost lock, skips inner nested flush, and always releases lock if flush() throws'
    );
  }

  console.log('\n✅ All GAS lock isolation & batched rate-limit RPC tests passed!');
}

runTests();
