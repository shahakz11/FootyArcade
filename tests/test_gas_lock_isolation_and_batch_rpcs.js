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

function createMockSheet(initialRows = [], { onAppendRow = null } = {}) {
  const rows = initialRows.map((r) => [...r]);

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
        return this;
      },
    };
  }

  return {
    _rows: rows,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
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
      getActiveSpreadsheet: () => mockSpreadsheet,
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

  console.log('\n✅ All GAS lock isolation & batched rate-limit RPC tests passed!');
}

runTests();
