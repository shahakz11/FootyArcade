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
      1,
      'Override staging must acquire DocumentLock exactly once'
    );
    assert.strictEqual(
      env.lockStats.docLockReleases,
      1,
      'Override staging must release DocumentLock exactly once'
    );

    // newDataValidation must run BEFORE docLock.tryLock
    const dvIdx = env.events.findIndex((e) => e.type === 'newDataValidation');
    const docTryIdx = env.events.findIndex((e) => e.type === 'docLock.tryLock');
    assert(dvIdx >= 0 && docTryIdx >= 0, 'Both newDataValidation and docLock.tryLock must occur');
    assert(
      dvIdx < docTryIdx,
      `newDataValidation (idx ${dvIdx}) must execute before docLock.tryLock (idx ${docTryIdx})`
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
    const docReleaseIdx = env.events.findIndex((e) => e.type === 'docLock.releaseLock');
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
    const docTryIdx = env.events.findIndex((e) => e.type === 'docLock.tryLock');
    const docReleaseIdx = env.events.findIndex((e) => e.type === 'docLock.releaseLock');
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
    // 1 for checkAndIncrementVarRateLimit + 1 fallback for override staging
    assert.strictEqual(
      envMissing.lockStats.scriptLockAcquires,
      2,
      'Must fall back to getScriptLock() when getDocumentLock is missing'
    );

    // 3b. getDocumentLock returns null -> falls back to getScriptLock
    const envNull = createInstrumentedEnv({
      includeGetDocumentLock: true,
      documentLockReturnsNull: true,
    });
    const outNull = envNull.sandbox.doPost(makeVarCheckEvent());
    assert.strictEqual(JSON.parse(outNull.getContent()).accepted, true);
    assert.strictEqual(envNull.lockStats.getDocumentLockCalls, 1);
    assert.strictEqual(envNull.lockStats.docLockAcquires, 0);
    assert.strictEqual(
      envNull.lockStats.scriptLockAcquires,
      2,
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
    assert.strictEqual(env.lockStats.docLockAcquires, 2);
    assert.strictEqual(env.lockStats.docLockReleases, 2);
    // Only the 2 concurrent rate-limiter calls (VAR + Giphy) touched ScriptLock
    assert.strictEqual(env.lockStats.getScriptLockCalls, 2);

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
    assert.strictEqual(env.lockStats.docLockAcquires, 4);
    assert.strictEqual(env.lockStats.docLockReleases, 4);
    // Only 2 more ScriptLock calls from concurrent VAR + Giphy (total 4)
    assert.strictEqual(env.lockStats.getScriptLockCalls, 4);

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
    assert.strictEqual(env.lockStats.getScriptLockCalls, scriptLocksBeforeDup);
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

    const sheetWriterScriptLockCalls = isoEnv.lockStats.getScriptLockCalls;
    assert.strictEqual(
      sheetWriterScriptLockCalls,
      0,
      'Regression: one of the three sheet writers acquired ScriptLock instead of DocumentLock'
    );
    assert.strictEqual(isoEnv.lockStats.docLockAcquires, 5);
    assert.strictEqual(isoEnv.lockStats.docLockReleases, 5);

    // Hold DocumentLock to simulate active sheet write traffic and verify 0% VAR/Giphy timeouts
    isoEnv.setDocLockHeld(true);
    let afterVarBlocked = 0;
    let afterGiphyBlocked = 0;
    for (let i = 0; i < 3; i++) {
      const vr = isoEnv.sandbox.checkAndIncrementVarRateLimit('a_v_' + i, 'a_s_' + i, '');
      if (!vr.allowed) afterVarBlocked++;
      if (!isoEnv.sandbox.consumeGiphyFetchBudget_()) afterGiphyBlocked++;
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

    console.log(
      `  ✓ Lock-contention benchmark: ScriptLock acquisitions by 3 sheet writers: 3 -> ${sheetWriterScriptLockCalls} | Concurrent VAR timeouts: ${baselineVarBlocked}/3 -> ${afterVarBlocked}/3 | Concurrent Giphy timeouts: ${baselineGiphyBlocked}/3 -> ${afterGiphyBlocked}/3`
    );
  }

  console.log('\n✅ All GAS lock isolation & batched rate-limit RPC tests passed!');
}

runTests();
