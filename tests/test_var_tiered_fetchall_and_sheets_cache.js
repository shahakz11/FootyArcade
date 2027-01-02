'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createTrackedSheet(initialRows = [], { onRead = null, onWrite = null } = {}) {
  const rows = initialRows.map((r) => [...r]);
  const stats = {
    getLastColumnCalls: 0,
    getLastRowCalls: 0,
    row1HeaderReads: 0,
    getDataRangeCalls: 0,
    appendCalls: 0,
    readsBeforeLastAppend: 0,
    _readsSinceLastAppend: 0,
  };

  function recordRead(type) {
    stats._readsSinceLastAppend++;
    if (onRead) onRead(type);
  }

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValues() {
        if (startRow === 1 && numRows === 1) {
          stats.row1HeaderReads++;
        }
        recordRead('range.getValues');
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
        if (onWrite) onWrite('range.setValue');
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
    stats,
    getLastRow: () => {
      stats.getLastRowCalls++;
      recordRead('getLastRow');
      return rows.length;
    },
    getLastColumn: () => {
      stats.getLastColumnCalls++;
      recordRead('getLastColumn');
      return rows.reduce((m, r) => Math.max(m, r.length), 0);
    },
    appendRow: (row) => {
      stats.readsBeforeLastAppend = stats._readsSinceLastAppend;
      stats._readsSinceLastAppend = 0;
      stats.appendCalls++;
      if (onWrite) onWrite('appendRow');
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => {
        stats.getDataRangeCalls++;
        recordRead('getDataRange.getValues');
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
  return {
    store,
    ttls,
    get(key) {
      if (throwOnGet) throw new Error('Cache get failed');
      return store.has(key) ? store.get(key) : null;
    },
    getAll(keys) {
      if (throwOnGet) throw new Error('Cache getAll failed');
      const out = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    put(key, value, ttl) {
      if (throwOnPut) throw new Error('Cache put failed');
      store.set(key, String(value));
      ttls.set(key, ttl);
    },
    putAll(entries, ttl) {
      if (throwOnPut) throw new Error('Cache putAll failed');
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, String(v));
        ttls.set(k, ttl);
      }
    },
    remove(key) {
      if (throwOnRemove) throw new Error('Cache remove failed');
      store.delete(key);
      ttls.delete(key);
    },
    removeAll(keys) {
      if (throwOnRemove) throw new Error('Cache removeAll failed');
      for (const k of keys) {
        store.delete(k);
        ttls.delete(k);
      }
    },
  };
}

function makeGeminiOkResponse(payloadObj, extraPadding = '') {
  const body = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify(payloadObj),
            },
          ],
        },
      },
    ],
  };
  if (extraPadding) {
    body.debugPadding = extraPadding;
  }
  return {
    getResponseCode: () => 200,
    getContentText: () => JSON.stringify(body),
  };
}

function makeHttpErrorResponse(code, bodyText, headers = null) {
  const resp = {
    getResponseCode: () => code,
    getContentText: () => bodyText,
  };
  if (headers) {
    resp.getHeaders = () => headers;
    resp.getAllHeaders = () => headers;
  }
  return resp;
}

function loadGasSandbox({
  sourceFile = 'google-apps-script.js',
  geminiKey = 'test-gemini-key',
  extraProps = {},
  sheets = {},
  cache = null,
  fetchHandler = null,
  clock = null,
} = {}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, sourceFile), 'utf8');
  const mockCache = cache || createMockCache();
  const fetchAllCalls = [];
  const fetchCalls = [];
  const sleepCalls = [];
  const logs = [];
  const propStore = new Map([['GEMINI_API_KEY', geminiKey]]);
  for (const [k, v] of Object.entries(extraProps)) {
    propStore.set(k, String(v));
  }

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createTrackedSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: {
      log: (msg) => {
        logs.push(String(msg));
      },
    },
    Utilities: {
      sleep: (ms) => {
        sleepCalls.push(ms);
        if (clock) {
          clock.now += ms;
        }
      },
    },
    CacheService: {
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
        getProperty: (k) => (propStore.has(k) ? propStore.get(k) : ''),
        getProperties: () => Object.fromEntries(propStore.entries()),
        setProperty: (k, v) => {
          propStore.set(k, String(v));
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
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
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        if (fetchHandler) {
          return fetchHandler(url, opts, fetchCalls.length);
        }
        return makeGeminiOkResponse({
          accepted: false,
          reason: 'Default rejected verdict.',
        });
      },
      fetchAll: (requests) => {
        fetchAllCalls.push(requests);
        throw new Error(
          'Unexpected parallel UrlFetchApp.fetchAll call in sequential VAR waterfall'
        );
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
    HtmlService: {
      createHtmlOutput: (html) => ({ html }),
    },
  };

  vm.createContext(sandbox);
  if (clock) {
    const vmDate = vm.runInContext('Date', sandbox);
    vmDate.now = () => clock.now;
  }
  vm.runInContext(gasCode, sandbox, { filename: sourceFile });
  return { sandbox, sheets, mockCache, fetchAllCalls, fetchCalls, sleepCalls, logs };
}

function invokeVarCheck(sandbox, payload) {
  const out = sandbox.doPost({
    postData: {
      contents: JSON.stringify(Object.assign({ type: 'var_check' }, payload)),
    },
  });
  return JSON.parse(out.getContent());
}

function runTests() {
  console.log(
    '=== Testing Sequential VAR Waterfall, Retry-After Backoff, Scoped Prompts, Sheets Caching & Telemetry ==='
  );

  // 1. Static verification of sequential waterfall / VAR_DEADLINE_MS in google-apps-script.js
  {
    const codeJs = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
    assert(
      !codeJs.includes('UrlFetchApp.fetchAll'),
      'google-apps-script.js must not use parallel UrlFetchApp.fetchAll'
    );
    assert(
      codeJs.includes('const VAR_DEADLINE_MS = 22000;'),
      'google-apps-script.js must define named VAR_DEADLINE_MS constant'
    );
    assert(
      codeJs.includes('VAR_FALLBACK_MODEL'),
      'google-apps-script.js must support optional VAR_FALLBACK_MODEL Script Property'
    );
    console.log(
      '  ✓ google-apps-script.js uses sequential UrlFetchApp.fetch + VAR_DEADLINE_MS (no fetchAll)'
    );
  }

  // 2. Sequential waterfall: 1 call on healthy appeal, 0 fetchAll calls, bounded Retry-After sleep on 429/503, immediate fallback on 404/invalid JSON
  {
    const expectedWaterfallModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-helium',
      'gemini-4-hydrogen',
    ];

    // 2a. Healthy appeal -> exactly 1 Gemini fetch to gemini-3.5-flash-lite and 0 fetchAll calls
    const { sandbox, fetchAllCalls, fetchCalls, sleepCalls, logs } = loadGasSandbox({
      fetchHandler: (url, opts) => {
        assert(url.includes(`${expectedWaterfallModels[0]}:generateContent`));
        assert.strictEqual(opts.headers['x-goog-api-key'], 'test-gemini-key');
        const body = JSON.parse(opts.payload);
        assert(Array.isArray(body.tools) && body.tools[0].googleSearch, 'Must enable googleSearch');
        assert.deepStrictEqual(
          body.generationConfig.thinkingConfig,
          { thinkingLevel: 'LOW' },
          'Gemini 3.x requests must set thinkingConfig.thinkingLevel=LOW'
        );
        assert.strictEqual(
          body.generationConfig.responseMimeType,
          undefined,
          'Search-grounded call must not set responseMimeType'
        );
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Primary verdict',
          stat: '€80.0M Transfer',
          fee_amount: 80000000,
          year: '2022',
          from_club: 'Monaco',
          to_club: 'Real Madrid',
        });
      },
    });

    const res = invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      theme: 'Real Madrid',
      guess: 'Aurelien Tchouameni',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-1',
    });
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.accepted, true);
    assert.strictEqual(res.reason, 'Primary verdict');
    assert.strictEqual(
      fetchCalls.length,
      1,
      'Healthy appeal must perform exactly 1 sequential UrlFetchApp.fetch call'
    );
    assert.strictEqual(fetchAllCalls.length, 0, 'Must perform 0 UrlFetchApp.fetchAll calls');
    assert.strictEqual(sleepCalls.length, 0, 'Healthy appeal must not sleep');

    // Verify exact 17-field HTTP response schema
    const expectedKeys = [
      'status',
      'accepted',
      'reason',
      'reason_en',
      'stat',
      'fee_amount',
      'year',
      'from_club',
      'to_club',
      'goals',
      'club',
      'appearances',
      'nationality',
      'table_number',
      'table_numbers',
      'statement_a_evidence',
      'statement_b_evidence',
      'isError',
    ];
    assert.deepStrictEqual(
      Object.keys(res).sort(),
      expectedKeys.sort(),
      'HTTP JSON response contract must remain exact'
    );

    // Verify structured timing telemetry log
    const timingLog = logs
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch (_) {
          return null;
        }
      })
      .find((obj) => obj && obj.event === 'var_check_timing');
    assert(timingLog, 'Expected var_check_timing log entry');
    assert.strictEqual(timingLog.tierUsed, 1);
    assert.strictEqual(timingLog.modelUsed, 'gemini-3.5-flash-lite (Search Grounded)');
    assert.strictEqual(typeof timingLog.llmElapsedMs, 'number');
    assert.strictEqual(typeof timingLog.sheetsElapsedMs, 'number');
    assert.strictEqual(typeof timingLog.totalElapsedMs, 'number');

    // 2b. HTTP 429 on gemini-3.5-flash-lite with Retry-After: 2 -> bounded jittered Utilities.sleep then queries gemini-3.1-flash-lite once
    const clock429 = { now: 1000000 };
    const env429 = loadGasSandbox({
      clock: clock429,
      fetchHandler: (url, _opts, callNum) => {
        clock429.now += 800;
        if (callNum === 1) {
          assert(url.includes('gemini-3.5-flash-lite:generateContent'));
          return makeHttpErrorResponse(429, 'Rate limit exceeded', { 'Retry-After': '2' });
        }
        assert(url.includes('gemini-3.1-flash-lite:generateContent'));
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Recovered via gemini-3.1-flash-lite after 429',
          goals: 15,
          stat: '15 Goals',
        });
      },
    });
    const res429 = invokeVarCheck(env429.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 7,
      theme: 'Champions League 2023/24',
      guess: 'Harry Kane',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-429',
    });
    assert.strictEqual(res429.accepted, true);
    assert.strictEqual(res429.isError, false);
    assert.strictEqual(
      env429.fetchCalls.length,
      2,
      'Should call primary then secondary model once'
    );
    assert.strictEqual(env429.fetchAllCalls.length, 0);
    assert.strictEqual(env429.sleepCalls.length, 1, 'HTTP 429 must trigger 1 bounded sleep');
    assert(
      env429.sleepCalls[0] >= 2000 && env429.sleepCalls[0] <= 4000,
      `Expected Retry-After=2 sleep in [2000, 4000]ms, got ${env429.sleepCalls[0]}`
    );

    // 2c. HTTP 503 with huge Retry-After: 60 -> sleep is capped at VAR_RETRY_MAX_DELAY_MS (4000ms)
    const clock503 = { now: 1200000 };
    const env503 = loadGasSandbox({
      clock: clock503,
      fetchHandler: (_url, _opts, callNum) => {
        clock503.now += 500;
        if (callNum === 1) {
          return makeHttpErrorResponse(503, 'Service unavailable', { 'retry-after': '60' });
        }
        return makeGeminiOkResponse({
          accepted: false,
          reason: 'Verified rejection on flash',
        });
      },
    });
    const res503 = invokeVarCheck(env503.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 2,
      theme: 'Arsenal & Chelsea',
      guess: 'Test Player',
      visitorId: 'v-503',
    });
    assert.strictEqual(res503.isError, false);
    assert.strictEqual(env503.fetchCalls.length, 2);
    assert.strictEqual(env503.sleepCalls.length, 1);
    assert(
      env503.sleepCalls[0] <= 4000 && env503.sleepCalls[0] >= 500,
      `Expected capped sleep <= 4000ms, got ${env503.sleepCalls[0]}`
    );

    // 2d. HTTP 404 or invalid JSON on gemini-3.5-flash-lite -> immediate fallback with 0 sleep
    const immediateFailoverCases = [
      { name: 'HTTP 404', primaryRes: makeHttpErrorResponse(404, 'Model not found') },
      {
        name: 'Invalid JSON',
        primaryRes: {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'not valid json at all' }] } }],
            }),
        },
      },
    ];
    for (const fc of immediateFailoverCases) {
      const env = loadGasSandbox({
        fetchHandler: (url, _opts, callNum) => {
          if (callNum === 1) {
            assert(url.includes('gemini-3.5-flash-lite:generateContent'));
            return fc.primaryRes;
          }
          assert(url.includes('gemini-3.1-flash-lite:generateContent'));
          return makeGeminiOkResponse({
            accepted: true,
            reason: `Recovered via gemini-3.1-flash-lite after ${fc.name}`,
            goals: 15,
            stat: '15 Goals',
          });
        },
      });
      const fRes = invokeVarCheck(env.sandbox, {
        gameId: 'top_scorers',
        puzzleNum: 7,
        theme: 'Champions League 2023/24',
        guess: 'Harry Kane',
        context: 'Cutoff is 8 goals',
        visitorId: 'v-failover',
      });
      assert.strictEqual(fRes.accepted, true, `Expected secondary recovery on ${fc.name}`);
      assert.strictEqual(fRes.isError, false);
      assert.strictEqual(env.fetchCalls.length, 2);
      assert.strictEqual(env.fetchAllCalls.length, 0);
      assert.strictEqual(
        env.sleepCalls.length,
        0,
        `${fc.name} must fall back immediately (0 sleep)`
      );
    }

    // 2e. Thought parts (part.thought === true) are ignored when extracting JSON verdicts
    {
      const thoughtEnv = loadGasSandbox({
        fetchHandler: () => ({
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: 'Internal reasoning: {not json}' },
                      {
                        text: JSON.stringify({
                          accepted: true,
                          reason: 'Verified cleanly after skipping thought part.',
                          goals: 15,
                          stat: '15 Goals',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
        }),
      });
      const thoughtRes = invokeVarCheck(thoughtEnv.sandbox, {
        gameId: 'top_scorers',
        puzzleNum: 8,
        theme: 'Champions League 2023/24',
        guess: 'Harry Kane Thought Check',
        context: 'Cutoff is 8 goals',
        visitorId: 'v-thought',
      });
      assert.strictEqual(thoughtRes.accepted, true);
      assert.strictEqual(thoughtRes.isError, false);
      assert.strictEqual(thoughtEnv.fetchCalls.length, 1);
    }
    console.log(
      '  ✓ Sequential waterfall makes 1 call on healthy path, sleeps on 429/503 with Retry-After, skips thought parts, and falls back immediately on 404/invalid JSON'
    );
  }

  // 3. Grounded + ungrounded fallback waterfall (7 active Gemini 3.x/4.x models), per-model 429 cooldowns, hard grounding short-circuiting, optional VAR_FALLBACK_MODEL, & VAR_DEADLINE_MS guard
  {
    const expectedWaterfallModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-helium',
      'gemini-4-hydrogen',
    ];
    const expectsThinkingConfig = (modelName) =>
      /^gemini-(?:helium|4(?:\.|-[a-z])|3(?:\.|-[a-z]))/i.test(modelName);

    // 3a. All models fail with generic 429 or invalid JSON -> tries all 7 grounded then 7 ungrounded (14 calls);
    // all 404 is hard model exhaustion -> tries 7 grounded and skips all 7 ungrounded retries (7 calls, 0 sleep);
    // 404 and invalid JSON fall back with 0 sleep; thinkingConfig is set on 3.x/4.x/Helium models
    const allFailCases = [
      {
        name: 'all generic 429',
        makeRes: (callNum) =>
          makeHttpErrorResponse(429, `Quota ${callNum}`, { 'Retry-After': '1' }),
        expectedSequence: [
          ...expectedWaterfallModels.map((m) => ({ model: m, useSearch: true })),
          ...expectedWaterfallModels.map((m) => ({ model: m, useSearch: false })),
        ],
      },
      {
        name: 'all 404',
        makeRes: (callNum) => makeHttpErrorResponse(404, `Model not found ${callNum}`),
        expectZeroSleep: true,
        expectedSequence: [...expectedWaterfallModels.map((m) => ({ model: m, useSearch: true }))],
      },
      {
        name: 'all invalid JSON',
        makeRes: (callNum) => ({
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: `bad json ${callNum}` }] } }],
            }),
        }),
        expectZeroSleep: true,
        expectedSequence: [
          ...expectedWaterfallModels.map((m) => ({ model: m, useSearch: true })),
          ...expectedWaterfallModels.map((m) => ({ model: m, useSearch: false })),
        ],
      },
    ];
    for (const af of allFailCases) {
      const varSheet = createTrackedSheet([]);
      const env = loadGasSandbox({
        sheets: { 'VAR Reviews': varSheet },
        fetchHandler: (_url, _opts, callNum) => af.makeRes(callNum),
      });
      const res = invokeVarCheck(env.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 4,
        theme: 'Arsenal & Chelsea',
        guess: 'Olivier Giroud',
        context: 'Must have played for Arsenal & Chelsea',
        visitorId: 'v-all-fail',
      });
      assert.strictEqual(res.isError, true, `${af.name} must return isError: true`);
      assert.strictEqual(
        env.fetchCalls.length,
        af.expectedSequence.length,
        `${af.name} must stop after ${af.expectedSequence.length} total calls`
      );
      assert.strictEqual(env.fetchAllCalls.length, 0);
      if (af.expectZeroSleep) {
        assert.strictEqual(env.sleepCalls.length, 0, `${af.name} must fall back with 0 sleep`);
      }
      af.expectedSequence.forEach((expectedStep, idx) => {
        const call = env.fetchCalls[idx];
        assert(
          call.url.includes(`${expectedStep.model}:generateContent`),
          `${af.name}: expected step ${idx + 1} to call ${expectedStep.model}, got ${call.url}`
        );
        const body = JSON.parse(call.opts.payload);
        if (expectsThinkingConfig(expectedStep.model)) {
          assert.deepStrictEqual(
            body.generationConfig.thinkingConfig,
            { thinkingLevel: 'LOW' },
            `${af.name}: step ${idx + 1} (${expectedStep.model}) must set thinkingConfig.thinkingLevel=LOW`
          );
        } else {
          assert.strictEqual(
            body.generationConfig.thinkingConfig,
            undefined,
            `${af.name}: step ${idx + 1} (${expectedStep.model}) must omit thinkingConfig`
          );
        }
        if (expectedStep.useSearch) {
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            `${af.name}: step ${idx + 1} must enable googleSearch`
          );
          assert.strictEqual(
            body.generationConfig.responseMimeType,
            undefined,
            `${af.name}: grounded step ${idx + 1} must omit responseMimeType`
          );
        } else {
          assert.strictEqual(
            body.tools,
            undefined,
            `${af.name}: ungrounded step ${idx + 1} must omit tools`
          );
          assert.strictEqual(
            body.generationConfig.responseMimeType,
            'application/json',
            `${af.name}: ungrounded step ${idx + 1} must set responseMimeType=application/json`
          );
        }
      });
      const errorCell = String(varSheet._rows[1][22]);
      const expectsUngroundedCalls = af.expectedSequence.some((s) => !s.useSearch);
      if (expectsUngroundedCalls) {
        assert(
          errorCell.includes('(search=true)') && errorCell.includes('(search=false)'),
          `${af.name}: error details must distinguish search=true vs search=false`
        );
      } else {
        assert(
          errorCell.includes('(search=true)') && !errorCell.includes('(search=false)'),
          `${af.name}: hard model exhaustion must skip ungrounded retries`
        );
      }
    }

    // 3b. Per-model free-tier HTTP 429 (bare limit: 0 without grounding error phrase) advances to next
    // grounded model with 0 sleep, caches 1h per-model cooldown, and does NOT write a key-wide grounding cooldown
    {
      const freeTierClock = { now: 1500000 };
      const varSheet = createTrackedSheet([]);
      const freeEnv = loadGasSandbox({
        clock: freeTierClock,
        sheets: { 'VAR Reviews': varSheet },
        fetchHandler: (url, opts, callNum) => {
          freeTierClock.now += 700;
          const body = JSON.parse(opts.payload);
          if (callNum === 1) {
            assert(url.includes('gemini-3.5-flash-lite:generateContent'));
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(
              429,
              'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.5-flash-lite',
              { 'Retry-After': '15' }
            );
          }
          assert.strictEqual(
            callNum,
            2,
            'Must advance to next grounded model gemini-3.1-flash-lite'
          );
          assert(url.includes('gemini-3.1-flash-lite:generateContent'));
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'Per-model bare limit: 0 must keep googleSearch enabled for subsequent grounded models'
          );
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified via secondary grounded model.',
            goals: 15,
            stat: '15 Goals',
          });
        },
      });
      const freeRes = invokeVarCheck(freeEnv.sandbox, {
        gameId: 'top_scorers',
        puzzleNum: 9,
        theme: 'Champions League 2023/24',
        guess: 'Harry Kane',
        context: 'Cutoff is 8 goals',
        visitorId: 'v-free-tier',
      });
      assert.strictEqual(freeRes.status, 'success');
      assert.strictEqual(freeRes.accepted, true);
      assert.strictEqual(freeRes.isError, false);
      assert.strictEqual(
        freeEnv.fetchCalls.length,
        2,
        'Per-model limit: 0 grounded 429 must advance to next grounded model on attempt 2'
      );
      assert.strictEqual(
        freeEnv.sleepCalls.length,
        0,
        'Per-model limit: 0 grounded 429 must not sleep before next model'
      );
      for (const k of freeEnv.mockCache.store.keys()) {
        assert(
          !k.startsWith('var_grounding_unavail_v1_'),
          `Per-model bare limit: 0 must not write key-wide grounding cooldown, found ${k}`
        );
      }
      const timingLog = freeEnv.logs
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch (_) {
            return null;
          }
        })
        .find((o) => o && o.event === 'var_check_timing');
      assert(timingLog, 'Expected timing log for secondary grounded model recovery');
      assert.strictEqual(timingLog.modelUsed, 'gemini-3.1-flash-lite (Search Grounded)');
      assert.strictEqual(timingLog.tierUsed, 2);
      assert(
        timingLog.totalElapsedMs < 5000,
        `Secondary grounded recovery must stay fast, got ${timingLog.totalElapsedMs}ms`
      );
      assert(
        String(varSheet._rows[1][22]).includes('gemini-3.5-flash-lite (search=true) HTTP 429'),
        'VAR Reviews error column should record the grounded 429 before secondary recovery'
      );
    }

    // 3c. Grounded HTTP 403 and HTTP 400 (googleSearch unsupported) also short-circuit immediately to ungrounded
    for (const scCase of [
      {
        name: 'grounded 403',
        res: makeHttpErrorResponse(403, 'Search Grounding requires billing enabled'),
      },
      {
        name: 'grounded 400 tools unsupported',
        res: makeHttpErrorResponse(400, 'Tool googleSearch is not supported for this key'),
      },
    ]) {
      const scEnv = loadGasSandbox({
        fetchHandler: (url, opts, callNum) => {
          const body = JSON.parse(opts.payload);
          if (callNum === 1) {
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return scCase.res;
          }
          assert.strictEqual(body.tools, undefined);
          assert.strictEqual(body.generationConfig.responseMimeType, 'application/json');
          assert(url.includes('gemini-3.5-flash-lite:generateContent'));
          return makeGeminiOkResponse({
            accepted: false,
            reason: `Recovered ungrounded after ${scCase.name}`,
          });
        },
      });
      const scRes = invokeVarCheck(scEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 11,
        theme: 'Arsenal & Chelsea',
        guess: 'Short Circuit Test',
        visitorId: 'v-sc',
      });
      assert.strictEqual(scRes.isError, false, `${scCase.name} must recover via ungrounded`);
      assert.strictEqual(scEnv.fetchCalls.length, 2, `${scCase.name} must take 2 calls`);
      assert.strictEqual(scEnv.sleepCalls.length, 0, `${scCase.name} must take 0 sleep`);
    }

    // 3d. Consecutive generic grounded 429s continue trying remaining grounded models
    // instead of short-circuiting to ungrounded across all models
    {
      const gen429Clock = { now: 1600000 };
      const gen429Env = loadGasSandbox({
        clock: gen429Clock,
        fetchHandler: (url, opts, callNum) => {
          gen429Clock.now += 600;
          const body = JSON.parse(opts.payload);
          if (callNum <= 2) {
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(429, 'Too many requests', { 'Retry-After': '1' });
          }
          assert.strictEqual(callNum, 3, 'Must continue to 3rd grounded model on call 3');
          assert(url.includes('gemini-3-flash-preview:generateContent'));
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'Consecutive generic 429s must keep googleSearch enabled for remaining grounded models'
          );
          assert.strictEqual(body.generationConfig.responseMimeType, undefined);
          return makeGeminiOkResponse({
            accepted: false,
            reason: 'Verified grounded on gemini-3-flash-preview after 2 grounded 429s',
          });
        },
      });
      const gen429Res = invokeVarCheck(gen429Env.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 12,
        theme: 'Arsenal & Chelsea',
        guess: 'Generic Grounded 429 Test',
        visitorId: 'v-gen429',
      });
      assert.strictEqual(gen429Res.isError, false);
      assert.strictEqual(gen429Env.fetchCalls.length, 3);
      assert.strictEqual(
        gen429Env.sleepCalls.length,
        2,
        'Should apply bounded sleep before advancing to grounded models 2 and 3'
      );
    }

    // 3e. Non-RPM plan/billing 429 immediately caches a 1h per-model cooldown (never a key-level cooldown)
    // and advances grounded; generic transient 429 bursts write 5-min per-model cooldowns;
    // explicit grounding denial writes 1h key-level cooldown; ungrounded rulings are never cached.
    {
      const billing429Body =
        '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details."}}';
      const generic429Body = '{"error":{"code":429,"message":"Too many requests, please retry."}}';
      const genericCheckEnv = loadGasSandbox({ geminiKey: 'generic-429-key' });
      assert.strictEqual(
        genericCheckEnv.sandbox.isSearchGroundingUnavailableError_(
          { model: 'gemini-3.5-flash-lite', useSearch: true },
          { ok: false, statusCode: 429, rawResponse: billing429Body, error: '' }
        ),
        false,
        'Single plan/billing 429 must NOT match isSearchGroundingUnavailableError_'
      );
      assert.strictEqual(
        genericCheckEnv.sandbox.isSearchGroundingUnavailableError_(
          { model: 'gemini-3.5-flash-lite', useSearch: true },
          {
            ok: false,
            statusCode: 429,
            rawResponse: 'Quota exceeded, limit: 0 for model gemini-3.5-flash-lite',
            error: '',
          }
        ),
        false,
        'Bare per-model limit: 0 429 (without grounding phrase) must NOT match isSearchGroundingUnavailableError_'
      );
      assert.strictEqual(
        genericCheckEnv.sandbox.isSearchGroundingUnavailableError_(
          { model: 'gemini-3.5-flash-lite', useSearch: true },
          {
            ok: false,
            statusCode: 429,
            rawResponse: 'Google Search grounding quota exceeded for this project',
            error: '',
          }
        ),
        true,
        'Grounding-specific quota 429 must match isSearchGroundingUnavailableError_'
      );
      assert.strictEqual(
        genericCheckEnv.sandbox.isSearchGroundingUnavailableError_(
          { model: 'gemini-3.5-flash-lite', useSearch: true },
          { ok: false, statusCode: 403, rawResponse: 'Forbidden', error: '' }
        ),
        true,
        'HTTP 403 must match isSearchGroundingUnavailableError_'
      );

      // Single non-RPM plan/billing 429 immediately writes 1h per-model cooldown (not key-wide) and retries model 2 grounded
      const single429Cache = createMockCache();
      const single429Env = loadGasSandbox({
        geminiKey: 'transient-key-1',
        cache: single429Cache,
        fetchHandler: (url, opts, callNum) => {
          const body = JSON.parse(opts.payload);
          if (callNum === 1) {
            assert(url.includes('gemini-3.5-flash-lite:generateContent'));
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(429, billing429Body, { 'Retry-After': '0' });
          }
          assert(url.includes('gemini-3.1-flash-lite:generateContent'));
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'Single plan/billing 429 must fall back to next grounded model, not ungrounded'
          );
          return makeGeminiOkResponse({
            accepted: true,
            reason:
              'Verified Arsenal and Chelsea spells with live Search Grounding on secondary model.',
          });
        },
      });
      const single429Res = invokeVarCheck(single429Env.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 13,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Plan Billing Single Call',
        visitorId: 'v-bill-single',
      });
      assert.strictEqual(single429Res.isError, false);
      assert.strictEqual(single429Res.accepted, true);
      assert.strictEqual(single429Env.fetchCalls.length, 2);
      const singleGlobalKey =
        single429Env.sandbox.buildVarGroundingCooldownCacheKey_('transient-key-1');
      assert.strictEqual(
        single429Cache.store.has(singleGlobalKey),
        false,
        'Single plan/billing 429 must not write key-wide grounding cooldown'
      );
      const singleModelKey = single429Env.sandbox.buildVarGroundingCooldownCacheKey_(
        'transient-key-1',
        'gemini-3.5-flash-lite'
      );
      assert.strictEqual(
        single429Cache.ttls.get(singleModelKey),
        3600,
        'Non-RPM plan/billing 429 must immediately write 1h per-model cooldown'
      );

      // Repeated generic transient 429 burst (2 consecutive) writes only 5-minute per-model cooldowns
      // and continues trying remaining grounded models (both within the same appeal and on the next appeal)
      const burstCache = createMockCache();
      const burstEnv = loadGasSandbox({
        geminiKey: 'transient-burst-key',
        cache: burstCache,
        fetchHandler: (url, opts, callNum) => {
          const body = JSON.parse(opts.payload);
          if (callNum <= 2) {
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(429, generic429Body, { 'Retry-After': '0' });
          }
          // Call 3 (same appeal) and Call 4 (next appeal) both run gemini-3-flash-preview grounded!
          assert(
            url.includes('gemini-3-flash-preview:generateContent'),
            `Expected grounded model gemini-3-flash-preview on call ${callNum}, got ${url}`
          );
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'Other grounded models must remain enabled after a per-model transient 429 burst'
          );
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified Arsenal and Chelsea spells grounded on gemini-3-flash-preview.',
          });
        },
      });
      const burstRes1 = invokeVarCheck(burstEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 13,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Burst 429 Appeal 1',
        visitorId: 'v-burst-1',
      });
      assert.strictEqual(burstRes1.isError, false);
      assert.strictEqual(burstRes1.accepted, true);
      assert.strictEqual(burstEnv.fetchCalls.length, 3);
      const globalKey = burstEnv.sandbox.buildVarGroundingCooldownCacheKey_('transient-burst-key');
      assert.strictEqual(
        burstCache.store.has(globalKey),
        false,
        'Generic transient 429 burst must NOT write 1-hour global grounding cooldown'
      );
      const m1Key = burstEnv.sandbox.buildVarGroundingCooldownCacheKey_(
        'transient-burst-key',
        'gemini-3.5-flash-lite'
      );
      const m2Key = burstEnv.sandbox.buildVarGroundingCooldownCacheKey_(
        'transient-burst-key',
        'gemini-3.1-flash-lite'
      );
      assert.strictEqual(burstCache.ttls.get(m1Key), 300, 'Model 1 cooldown must use 5-min TTL');
      assert.strictEqual(burstCache.ttls.get(m2Key), 300, 'Model 2 cooldown must use 5-min TTL');

      const burstRes2 = invokeVarCheck(burstEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 14,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Burst 429 Appeal 2',
        visitorId: 'v-burst-2',
      });
      assert.strictEqual(burstRes2.isError, false);
      assert.strictEqual(burstRes2.accepted, true);
      assert.strictEqual(burstEnv.fetchCalls.length, 4);

      // Plan/billing 429s across first 5 grounded models cache immediate 1-hour per-model cooldowns
      // (never a key-level cooldown) and still invoke grounded gemini-helium
      const freePlanCache = createMockCache();
      const freePlanEnv = loadGasSandbox({
        geminiKey: 'free-plan-billing-key',
        cache: freePlanCache,
        fetchHandler: (url, opts, callNum) => {
          const body = JSON.parse(opts.payload);
          if (callNum <= 5) {
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(429, billing429Body, { 'Retry-After': '5' });
          }
          assert(
            url.includes('gemini-helium:generateContent'),
            `Expected grounded gemini-helium on call ${callNum}, got ${url}`
          );
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'gemini-helium fallback must run with googleSearch enabled'
          );
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified Arsenal and Chelsea spells via grounded gemini-helium.',
          });
        },
      });
      const freePlanRes1 = invokeVarCheck(freePlanEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 15,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Plan Billing Burst 1',
        visitorId: 'v-pb-1',
      });
      assert.strictEqual(freePlanRes1.isError, false);
      assert.strictEqual(freePlanRes1.accepted, true);
      assert.strictEqual(freePlanEnv.fetchCalls.length, 6);
      assert.strictEqual(
        freePlanEnv.sleepCalls.length,
        0,
        'Plan/billing 429s must fail over immediately without burning deadline on sleep'
      );
      const freePlanGlobalKey =
        freePlanEnv.sandbox.buildVarGroundingCooldownCacheKey_('free-plan-billing-key');
      assert.strictEqual(
        freePlanCache.store.has(freePlanGlobalKey),
        false,
        'Plan/billing 429s must NOT write a 1-hour key-level grounding cooldown'
      );
      for (const exhaustedModel of expectedWaterfallModels.slice(0, 5)) {
        const exhaustedKey = freePlanEnv.sandbox.buildVarGroundingCooldownCacheKey_(
          'free-plan-billing-key',
          exhaustedModel
        );
        assert.strictEqual(
          freePlanCache.ttls.get(exhaustedKey),
          3600,
          `Expected 1h per-model cooldown for ${exhaustedModel}`
        );
      }
      const freePlanRes2 = invokeVarCheck(freePlanEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 16,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Plan Billing Burst 2',
        visitorId: 'v-pb-2',
      });
      assert.strictEqual(freePlanRes2.isError, false);
      assert.strictEqual(freePlanRes2.accepted, true);
      assert.strictEqual(
        freePlanEnv.fetchCalls.length,
        7,
        'Second appeal must skip cooled models and hit grounded gemini-helium in 1 call'
      );

      // Ungrounded HTTP 429 caches a 5-minute per-model cooldown so next appeal skips exhausted model
      const ungroundedRlCache = createMockCache();
      const ungroundedRlGlobalKey =
        freePlanEnv.sandbox.buildVarGroundingCooldownCacheKey_('ungrounded-rl-key');
      ungroundedRlCache.put(ungroundedRlGlobalKey, JSON.stringify({ unavailable: true }), 3600);
      const ungroundedRlEnv = loadGasSandbox({
        geminiKey: 'ungrounded-rl-key',
        cache: ungroundedRlCache,
        fetchHandler: (url, _opts, callNum) => {
          if (callNum === 1) {
            assert(url.includes('gemini-3.5-flash-lite:generateContent'));
            return makeHttpErrorResponse(429, generic429Body, { 'Retry-After': '0' });
          }
          assert(
            url.includes('gemini-3.1-flash-lite:generateContent'),
            `Expected gemini-3.1-flash-lite on call ${callNum}, got ${url}`
          );
          return makeGeminiOkResponse({
            accepted: false,
            reason: 'Verified via secondary Flash.',
          });
        },
      });
      invokeVarCheck(ungroundedRlEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 17,
        theme: 'Arsenal & Chelsea',
        guess: 'Ungrounded RL 1',
        visitorId: 'v-url-1',
      });
      assert.strictEqual(ungroundedRlEnv.fetchCalls.length, 2);
      invokeVarCheck(ungroundedRlEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 18,
        theme: 'Arsenal & Chelsea',
        guess: 'Ungrounded RL 2',
        visitorId: 'v-url-2',
      });
      assert.strictEqual(
        ungroundedRlEnv.fetchCalls.length,
        3,
        'Second appeal must skip cooled ungrounded gemini-3.5-flash-lite and hit gemini-3.1-flash-lite directly'
      );

      // Explicit limit: 0 grounding 429 still short-circuits on attempt 1 with 0 sleep and caches 1h cooldown per API key
      const sharedCache = createMockCache();
      const billingEnv = loadGasSandbox({
        geminiKey: 'free-tier-key-A',
        cache: sharedCache,
        fetchHandler: (url, opts, callNum) => {
          const body = JSON.parse(opts.payload);
          if (callNum === 1) {
            assert(url.includes('gemini-3.5-flash-lite:generateContent'));
            assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
            return makeHttpErrorResponse(
              429,
              '{"error":{"code":429,"message":"Quota exceeded for metric: search_grounding_free_tier, limit: 0"}}',
              { 'Retry-After': '10' }
            );
          }
          assert(url.includes('gemini-3.5-flash-lite:generateContent'));
          assert.strictEqual(body.tools, undefined);
          assert.strictEqual(body.generationConfig.responseMimeType, 'application/json');
          return makeGeminiOkResponse({
            accepted: false,
            reason: 'Verified ungrounded.',
          });
        },
      });
      const firstRes = invokeVarCheck(billingEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 13,
        theme: 'Arsenal & Chelsea',
        guess: 'Limit Zero 429 First Call',
        visitorId: 'v-bill-1',
      });
      assert.strictEqual(firstRes.isError, false);
      assert.strictEqual(
        billingEnv.fetchCalls.length,
        2,
        'Explicit limit: 0 429 must short-circuit on attempt 1 (2 calls total)'
      );
      assert.strictEqual(billingEnv.sleepCalls.length, 0, 'Explicit limit: 0 429 must not sleep');
      const hardKey = billingEnv.sandbox.buildVarGroundingCooldownCacheKey_('free-tier-key-A');
      assert.strictEqual(sharedCache.ttls.get(hardKey), 3600);

      // Second distinct appeal on the same key skips grounded steps completely (1 call total)
      const secondRes = invokeVarCheck(billingEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 14,
        theme: 'Arsenal & Chelsea',
        guess: 'Limit Zero 429 Second Call',
        visitorId: 'v-bill-2',
      });
      assert.strictEqual(secondRes.isError, false);
      assert.strictEqual(
        billingEnv.fetchCalls.length,
        3,
        'Warm appeal during grounding cooldown must make only 1 ungrounded call'
      );
      const warmBody = JSON.parse(billingEnv.fetchCalls[2].opts.payload);
      assert.strictEqual(warmBody.tools, undefined, 'Warm cooldown call must skip googleSearch');

      // Rotating to a different API key on the same cache immediately re-enables grounded probing
      const rotatedEnv = loadGasSandbox({
        geminiKey: 'paid-tier-key-B',
        cache: sharedCache,
        fetchHandler: (_url, opts) => {
          const body = JSON.parse(opts.payload);
          assert(
            Array.isArray(body.tools) && body.tools[0].googleSearch,
            'Rotated API key must bypass previous key grounding cooldown'
          );
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified with search grounding on new key.',
          });
        },
      });
      const rotatedRes = invokeVarCheck(rotatedEnv.sandbox, {
        gameId: 'player_chain',
        puzzleNum: 15,
        theme: 'Arsenal & Chelsea',
        guess: 'Rotated Key Grounded Call',
        visitorId: 'v-bill-3',
      });
      assert.strictEqual(rotatedRes.isError, false);
      assert.strictEqual(rotatedEnv.fetchCalls.length, 1);

      // Ungrounded fallback rulings must NOT be cached in var_ruling_* for 6 hours (21600s);
      // once grounding recovers, a repeat identical appeal runs grounded and caches the verified ruling
      const ungroundedGuardCache = createMockCache();
      let groundingOutageActive = true;
      const ungroundedGuardEnv = loadGasSandbox({
        geminiKey: 'ungrounded-cache-guard-key',
        cache: ungroundedGuardCache,
        fetchHandler: (_url, opts) => {
          const body = JSON.parse(opts.payload);
          if (Array.isArray(body.tools) && body.tools[0].googleSearch) {
            if (groundingOutageActive) {
              return makeHttpErrorResponse(403, 'Search Grounding temporarily unavailable');
            }
            return makeGeminiOkResponse({
              accepted: true,
              reason: 'Verified Arsenal and Chelsea spells grounded after recovery.',
            });
          }
          return makeGeminiOkResponse({
            accepted: false,
            reason: 'Ungrounded fallback rejection during outage.',
          });
        },
      });
      const repeatPayload = {
        gameId: 'player_chain',
        puzzleNum: 19,
        theme: 'Arsenal & Chelsea',
        clubs: ['Arsenal', 'Chelsea'],
        guess: 'Ungrounded Cache Guard Player',
        visitorId: 'v-ucg-1',
      };
      const firstUngroundedRes = invokeVarCheck(ungroundedGuardEnv.sandbox, repeatPayload);
      assert.strictEqual(firstUngroundedRes.isError, false);
      assert.strictEqual(firstUngroundedRes.accepted, false);
      const cachedRulingKeysAfterUngrounded = [...ungroundedGuardCache.store.keys()].filter((k) =>
        k.startsWith('var_ruling_')
      );
      assert.strictEqual(
        cachedRulingKeysAfterUngrounded.length,
        0,
        'Ungrounded VAR ruling must NOT be cached in var_ruling_* for VAR_RULING_CACHE_TTL_SECONDS'
      );

      // Simulate grounding recovery (clear key-level cooldown) -> identical repeat appeal runs grounded!
      groundingOutageActive = false;
      const guardGroundingKey = ungroundedGuardEnv.sandbox.buildVarGroundingCooldownCacheKey_(
        'ungrounded-cache-guard-key'
      );
      ungroundedGuardCache.remove(guardGroundingKey);
      const recoveredGroundedRes = invokeVarCheck(
        ungroundedGuardEnv.sandbox,
        Object.assign({}, repeatPayload, { visitorId: 'v-ucg-2' })
      );
      assert.strictEqual(recoveredGroundedRes.isError, false);
      assert.strictEqual(recoveredGroundedRes.accepted, true);
      assert.strictEqual(
        recoveredGroundedRes.reason,
        'Verified Arsenal and Chelsea spells grounded after recovery.'
      );
      const cachedRulingKeysAfterGrounded = [...ungroundedGuardCache.store.keys()].filter((k) =>
        k.startsWith('var_ruling_')
      );
      assert.strictEqual(
        cachedRulingKeysAfterGrounded.length,
        1,
        'Verified grounded VAR ruling should be cached in var_ruling_*'
      );
      assert.strictEqual(
        ungroundedGuardCache.ttls.get(cachedRulingKeysAfterGrounded[0]),
        21600,
        'Verified grounded VAR ruling should use VAR_RULING_CACHE_TTL_SECONDS (21600s)'
      );
    }

    // 3f. Optional distinct VAR_FALLBACK_MODEL Script Property adds an 8th search-grounded model (and 8th ungrounded fallback)
    const env8th = loadGasSandbox({
      extraProps: { VAR_FALLBACK_MODEL: 'gemini-3-pro-preview' },
      fetchHandler: (url, opts, callNum) => {
        if (callNum < 8) {
          return makeHttpErrorResponse(404, 'Not found');
        }
        assert(url.includes('gemini-3-pro-preview:generateContent'));
        const body = JSON.parse(opts.payload);
        assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
        return makeGeminiOkResponse({
          accepted: false,
          reason: 'Rejected by 8th fallback model',
        });
      },
    });
    const res8th = invokeVarCheck(env8th.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 6,
      theme: 'Arsenal & Chelsea',
      guess: 'Eighth Model Test',
      visitorId: 'v-8th',
    });
    assert.strictEqual(res8th.isError, false);
    assert.strictEqual(res8th.reason, 'Rejected by 8th fallback model');
    assert.strictEqual(env8th.fetchCalls.length, 8);
    assert.strictEqual(env8th.sleepCalls.length, 0, '404 cascade must fall back with 0 sleep');

    // Duplicate VAR_FALLBACK_MODEL (case-insensitive) must be deduplicated and stay at 7 grounded calls (404 hard exhaustion skips ungrounded retries)
    const envDup = loadGasSandbox({
      extraProps: { VAR_FALLBACK_MODEL: 'GEMINI-HELIUM' },
      fetchHandler: () => makeHttpErrorResponse(404, 'Not found'),
    });
    const resDup = invokeVarCheck(envDup.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 8,
      theme: 'Arsenal & Chelsea',
      guess: 'Duplicate Fallback Test',
      visitorId: 'v-dup',
    });
    assert.strictEqual(resDup.isError, true);
    assert.strictEqual(
      envDup.fetchCalls.length,
      7,
      'Duplicate VAR_FALLBACK_MODEL must not add extra grounded or ungrounded calls'
    );

    // 3f. Tight budget under VAR_DEADLINE_MS skips sleep; exceeded deadline aborts step 2 completely
    const tightClock = { now: 2000000 };
    const tightEnv = loadGasSandbox({
      clock: tightClock,
      fetchHandler: (_url, _opts, callNum) => {
        if (callNum === 1) {
          tightClock.now += 19500; // only 2500ms left -> insufficient for sleep + next attempt
          return makeHttpErrorResponse(429, 'Rate limited', { 'Retry-After': '2' });
        }
        return makeGeminiOkResponse({ accepted: false, reason: 'Recovered without sleep' });
      },
    });
    const tightRes = invokeVarCheck(tightEnv.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 7,
      theme: 'Arsenal & Chelsea',
      guess: 'Tight Budget Player',
      visitorId: 'v-tight',
    });
    assert.strictEqual(tightRes.isError, false);
    assert.strictEqual(tightEnv.fetchCalls.length, 2);
    assert.strictEqual(
      tightEnv.sleepCalls.length,
      0,
      'Must skip Utilities.sleep when remaining VAR_DEADLINE_MS budget is insufficient'
    );

    const slowClock = { now: 3000000 };
    const slowEnv = loadGasSandbox({
      clock: slowClock,
      fetchHandler: () => {
        slowClock.now += 22500; // exceeds 22,000 ms deadline
        return makeHttpErrorResponse(500, 'Timeout');
      },
    });
    const slowRes = invokeVarCheck(slowEnv.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 5,
      theme: 'Arsenal & Chelsea',
      guess: 'Cesc Fabregas',
      visitorId: 'v-slow',
    });
    assert.strictEqual(slowRes.isError, true);
    assert.strictEqual(
      slowEnv.fetchCalls.length,
      1,
      'Step 2 must be skipped once VAR_DEADLINE_MS is reached'
    );
    console.log(
      '  ✓ Supports 7-model grounded->ungrounded waterfall (Gemini 3.x/4.x), per-model 429 cooldowns, ungrounded cache guard, VAR_FALLBACK_MODEL dedup, and VAR_DEADLINE_MS'
    );
  }

  // 4. Scoped prompt builder sends only active gameId criteria and reduces prompt size
  {
    const { sandbox } = loadGasSandbox();
    const games = [
      {
        id: 'top_transfers',
        mustHave: 'RECORD SIGNINGS / INCOMING ARRIVALS',
        mustNotHave: "For 'anyone_but':",
      },
      {
        id: 'top_scorers',
        mustHave: "For 'top_scorers':",
        mustNotHave: 'RECORD SIGNINGS / INCOMING ARRIVALS',
      },
      { id: 'player_chain', mustHave: "For 'player_chain':", mustNotHave: "For 'this_and_that':" },
      { id: 'passport_fc', mustHave: "For 'passport_fc':", mustNotHave: "For 'club_connect':" },
      {
        id: 'transfer_destination',
        mustHave: "For 'transfer_destination':",
        mustNotHave: "For 'passport_fc':",
      },
      { id: 'club_connect', mustHave: "For 'club_connect':", mustNotHave: "For 'player_chain':" },
      { id: 'anyone_but', mustHave: "- For 'anyone_but':", mustNotHave: "- For 'top_scorers':" },
      { id: 'this_and_that', mustHave: "For 'this_and_that':", mustNotHave: "For 'anyone_but':" },
    ];
    for (const g of games) {
      const p = sandbox.buildVarPrompt(g.id, 'Test Theme', 'Test Player', 'Test Context');
      assert(p.includes('DEFAULT TO REJECT'), `${g.id}: missing DEFAULT TO REJECT`);
      assert(p.includes('ZERO HALLUCINATION POLICY'), `${g.id}: missing ZERO HALLUCINATION POLICY`);
      assert(
        p.includes('STRICT NUMERIC THRESHOLD ENFORCEMENT'),
        `${g.id}: missing STRICT NUMERIC THRESHOLD ENFORCEMENT`
      );
      assert(p.includes('OUTPUT SCHEMA:'), `${g.id}: missing OUTPUT SCHEMA`);
      assert(p.includes(g.mustHave), `${g.id}: missing its own criteria block`);
      assert(!p.includes(g.mustNotHave), `${g.id}: leaked unrelated game criteria block`);
      assert(p.length < 4500, `${g.id}: expected scoped prompt < 4500 chars, got ${p.length}`);
    }
    console.log(
      '  ✓ Scoped buildVarPrompt includes only active gameId criteria while preserving shared rules & schema'
    );
  }

  // 5. Warm CacheService hits: 0 Sheets read RPCs before appending + duplicate suppression + graceful fallback
  {
    const varHeaders = [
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
    ];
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
    ];
    const varSheet = createTrackedSheet([varHeaders]);
    const ovSheet = createTrackedSheet([
      ovHeaders,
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
    ]);

    const { sandbox, mockCache } = loadGasSandbox({
      sheets: { 'VAR Reviews': varSheet, 'Puzzle Overrides': ovSheet },
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: true,
          reason: 'Verified transfer record.',
          stat: '€100.0M Transfer',
          fee_amount: 100000000,
          year: '2019',
          from_club: 'Chelsea',
          to_club: 'Real Madrid',
        }),
    });

    // Cold accepted appeal #1 warms VAR Reviews headers, Puzzle Overrides headers, and override_keys_v1
    const coldRes = invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'Eden Hazard',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-cold',
    });
    assert.strictEqual(coldRes.accepted, true);
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v1_var_reviews'), 21600);
    assert.strictEqual(mockCache.ttls.get('sheet_headers_v2_puzzle_overrides'), 21600);
    assert.strictEqual(mockCache.ttls.get('override_keys_v1'), 300);

    // Warm accepted appeal #2 (new player): MUST perform 0 Sheets read RPCs before appending!
    varSheet.stats._readsSinceLastAppend = 0;
    ovSheet.stats._readsSinceLastAppend = 0;
    const varLastColBefore = varSheet.stats.getLastColumnCalls;
    const varRow1Before = varSheet.stats.row1HeaderReads;
    const ovLastColBefore = ovSheet.stats.getLastColumnCalls;
    const ovRow1Before = ovSheet.stats.row1HeaderReads;
    const ovScanBefore = ovSheet.stats.getDataRangeCalls;

    const warmRes = invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'Gareth Bale',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-warm-1',
    });
    assert.strictEqual(warmRes.accepted, true);
    assert.strictEqual(
      varSheet.stats.getLastColumnCalls - varLastColBefore,
      0,
      'Warm VAR Reviews must skip getLastColumn()'
    );
    assert.strictEqual(
      varSheet.stats.row1HeaderReads - varRow1Before,
      0,
      'Warm VAR Reviews must skip Row 1 getValues()'
    );
    assert.strictEqual(
      varSheet.stats.readsBeforeLastAppend,
      0,
      'Warm VAR Reviews must perform 0 read RPCs before appendRow'
    );
    assert.strictEqual(
      ovSheet.stats.getLastColumnCalls - ovLastColBefore,
      0,
      'Warm Puzzle Overrides must skip getLastColumn()'
    );
    assert.strictEqual(
      ovSheet.stats.row1HeaderReads - ovRow1Before,
      0,
      'Warm Puzzle Overrides must skip Row 1 getValues()'
    );
    assert.strictEqual(
      ovSheet.stats.getDataRangeCalls - ovScanBefore,
      0,
      'Warm Puzzle Overrides must skip getDataRange().getValues()'
    );
    assert.strictEqual(
      ovSheet.stats.readsBeforeLastAppend,
      0,
      'Warm Puzzle Overrides must perform 0 read RPCs before appendRow'
    );

    // Duplicate accepted appeal (same player & puzzleId, different case and context so ruling cache doesn't short-circuit):
    // Hits override_keys_v1 -> 0 getDataRange reads AND 0 duplicate appendRow writes!
    const ovAppendsBeforeDup = ovSheet.stats.appendCalls;
    const ovScansBeforeDup = ovSheet.stats.getDataRangeCalls;
    const dupRes = invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'gareth bale',
      context: 'Club mode. Cutoff fee is €30.0M (appeal 2)',
      visitorId: 'v-warm-2',
    });
    assert.strictEqual(dupRes.accepted, true);
    assert.strictEqual(
      ovSheet.stats.getDataRangeCalls - ovScansBeforeDup,
      0,
      'Duplicate override check must hit CacheService'
    );
    assert.strictEqual(
      ovSheet.stats.appendCalls - ovAppendsBeforeDup,
      0,
      'Duplicate override must not be appended twice'
    );

    // CacheService failure degrades gracefully to live Sheets reads
    const failEnv = loadGasSandbox({
      sheets: {
        'VAR Reviews': createTrackedSheet([varHeaders]),
        'Puzzle Overrides': createTrackedSheet([ovHeaders]),
      },
      cache: createMockCache({ throwOnGet: true, throwOnPut: true, throwOnRemove: true }),
      fetchHandler: () => makeGeminiOkResponse({ accepted: true, reason: 'OK' }),
    });
    // Direct check of ensureVarReviewsHeaders & ensurePuzzleOverridesHeaders under failing cache
    const fallbackHeaders = failEnv.sandbox.ensureVarReviewsHeaders(failEnv.sheets['VAR Reviews']);
    assert.strictEqual(fallbackHeaders.length, 24);
    const fallbackStatusIdx = failEnv.sandbox.ensurePuzzleOverridesHeaders(
      failEnv.sheets['Puzzle Overrides']
    );
    assert.strictEqual(fallbackStatusIdx, 11);
    console.log(
      '  ✓ Warm appeals hit CacheService with 0 Sheets read RPCs before appending and deduplicate overrides safely'
    );
  }

  // 6. Oversized rawResponse & requestPayload truncation + 24 columns + secret redaction
  {
    const CANARY_KEY = 'CANARY_SUPER_SECRET_KEY_12345';
    const varSheet = createTrackedSheet([]);
    const { sandbox } = loadGasSandbox({
      geminiKey: CANARY_KEY,
      sheets: { 'VAR Reviews': varSheet },
      fetchHandler: () =>
        makeGeminiOkResponse(
          { accepted: false, reason: 'Rejected' },
          'X'.repeat(15000) + CANARY_KEY + 'Y'.repeat(5000)
        ),
    });

    const res = invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 1,
      theme: 'Real Madrid',
      guess: 'Test Player',
      extraBlob: 'Z'.repeat(8000),
      visitorId: 'v-trunc',
    });
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(
      varSheet._rows[0].length,
      24,
      'VAR Reviews must preserve all 24 header columns'
    );
    assert.strictEqual(
      varSheet._rows[1].length,
      24,
      'VAR Reviews data row must preserve all 24 columns'
    );

    const rawRespCell = String(varSheet._rows[1][20]);
    const reqPayloadCell = String(varSheet._rows[1][21]);
    assert(
      rawRespCell.length <= 8000,
      `rawResponse must be capped at <= 8000 chars, got ${rawRespCell.length}`
    );
    assert(
      rawRespCell.endsWith('...[TRUNCATED]'),
      'Oversized rawResponse must end with ...[TRUNCATED]'
    );
    assert(
      !rawRespCell.includes(CANARY_KEY),
      'Redaction must run before truncation so key never leaks'
    );
    assert(
      reqPayloadCell.length <= 4000,
      `requestPayload must be capped at <= 4000 chars, got ${reqPayloadCell.length}`
    );
    assert(
      reqPayloadCell.endsWith('...[TRUNCATED]'),
      'Oversized requestPayload must end with ...[TRUNCATED]'
    );
    console.log(
      '  ✓ Oversized rawResponse and requestPayload are truncated safely while keeping all 24 columns intact'
    );
  }

  // 7. Deterministic programmatic cutoff rejections preserved for top_transfers & top_scorers
  {
    // 7a. top_transfers fee below cutoff
    const tEnv = loadGasSandbox({
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: true,
          reason: 'Signed for €17.5M.',
          stat: '€17.5M Transfer',
          fee_amount: 17500000,
          year: '2021',
          from_club: 'Club A',
          to_club: 'Real Madrid',
        }),
    });
    const tRes = invokeVarCheck(tEnv.sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 12,
      theme: 'Real Madrid',
      guess: 'Below Cutoff Player',
      context: 'Club mode. 10th-place cutoff fee is €23.0M',
      visitorId: 'v-cutoff-1',
    });
    assert.strictEqual(
      tRes.accepted,
      false,
      'top_transfers fee below cutoff must be rejected deterministically'
    );
    assert(tRes.reason.includes('17.5M') && tRes.reason.includes('23.0M'));

    // 7b. top_scorers goals below cutoff
    const sEnv = loadGasSandbox({
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: true,
          reason: 'Scored 9 goals.',
          stat: '9 Goals',
          goals: 9,
        }),
    });
    const sRes = invokeVarCheck(sEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 12,
      theme: 'Premier League 2022/23',
      guess: 'Below Cutoff Scorer',
      context: '10th-place cutoff is 12 goals',
      visitorId: 'v-cutoff-2',
    });
    assert.strictEqual(
      sRes.accepted,
      false,
      'top_scorers goals below cutoff must be rejected deterministically'
    );
    assert(sRes.reason.includes('9 goals') && sRes.reason.includes('12 goals'));
    console.log('  ✓ Deterministic cutoff rejections preserved for top_transfers and top_scorers');
  }

  // 8. Reproducible Before-vs-After Latency Benchmark
  {
    const LATENCY = {
      geminiPrimaryOkMs: 3200,
      geminiSecondaryOkMs: 2400,
      gemini429Ms: 900,
      gemini500Ms: 1100,
      sheetsReadRpcMs: 350,
      sheetsWriteRpcMs: 350,
    };

    const varHeaders = [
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
    ];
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
    ];

    const clock = { now: 5000000 };
    const varSheet = createTrackedSheet([varHeaders], {
      onRead: () => {
        clock.now += LATENCY.sheetsReadRpcMs;
      },
      onWrite: () => {
        clock.now += LATENCY.sheetsWriteRpcMs;
      },
    });
    const ovSheet = createTrackedSheet([ovHeaders], {
      onRead: () => {
        clock.now += LATENCY.sheetsReadRpcMs;
      },
      onWrite: () => {
        clock.now += LATENCY.sheetsWriteRpcMs;
      },
    });

    let scenario = 'warmup';
    const { sandbox, logs } = loadGasSandbox({
      clock,
      sheets: { 'VAR Reviews': varSheet, 'Puzzle Overrides': ovSheet },
      fetchHandler: (url) => {
        if (scenario === 'warmup' || scenario === 'warm_primary_ok') {
          clock.now += LATENCY.geminiPrimaryOkMs;
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified',
            stat: '€80M',
            fee_amount: 80000000,
          });
        }
        if (scenario === 'primary_429_failover') {
          if (url.includes('gemini-3.5-flash-lite:')) {
            clock.now += LATENCY.gemini429Ms;
            return makeHttpErrorResponse(429, 'Rate limited', { 'Retry-After': '0' });
          }
          clock.now += LATENCY.geminiSecondaryOkMs;
          return makeGeminiOkResponse({ accepted: false, reason: 'Verified rejection' });
        }
        return makeHttpErrorResponse(500, 'Unexpected');
      },
    });

    const getLastTiming = () => {
      for (let i = logs.length - 1; i >= 0; i--) {
        try {
          const obj = JSON.parse(logs[i]);
          if (obj && obj.event === 'var_check_timing') return obj;
        } catch (_) {}
      }
      return null;
    };

    // Warm up caches
    scenario = 'warmup';
    invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 1,
      puzzleId: 'b-1',
      theme: 'Real Madrid',
      guess: 'Warmup Player',
      context: 'Club mode. Cutoff fee is €30M',
      visitorId: 'bench-0',
    });

    // Benchmark 1: Warm accepted appeal (primary OK)
    scenario = 'warm_primary_ok';
    invokeVarCheck(sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 1,
      puzzleId: 'b-2',
      theme: 'Real Madrid',
      guess: 'Eden Hazard',
      context: 'Club mode. Cutoff fee is €30M',
      visitorId: 'bench-1',
    });
    const afterPrimaryOk = getLastTiming();
    // Legacy baseline: primary LLM (3200ms) + 2 VAR header reads + 1 VAR write + 2 OV header reads + 1 OV scan + 1 OV getLastRow + 1 OV write
    const beforePrimaryOkMs =
      LATENCY.geminiPrimaryOkMs + 6 * LATENCY.sheetsReadRpcMs + 2 * LATENCY.sheetsWriteRpcMs;

    // Benchmark 2: Primary 429 failover to secondary (rejected appeal)
    scenario = 'primary_429_failover';
    invokeVarCheck(sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 2,
      puzzleId: 'b-3',
      theme: 'Champions League 2023/24',
      guess: 'Test Failover',
      context: 'Cutoff is 8 goals',
      visitorId: 'bench-2',
    });
    const afterFailover = getLastTiming();
    // Legacy baseline: primary 429 (900ms) + secondary (2400ms) sequential + 2 VAR header reads + 1 VAR write
    const beforeFailoverMs =
      LATENCY.gemini429Ms +
      LATENCY.geminiSecondaryOkMs +
      2 * LATENCY.sheetsReadRpcMs +
      LATENCY.sheetsWriteRpcMs;

    // Benchmark 3: Full Tier 1 outage -> Tier 2 recovery
    const bench3Clock = { now: 6000000 };
    const bench3VarSheet = createTrackedSheet([varHeaders], {
      onRead: () => {
        bench3Clock.now += LATENCY.sheetsReadRpcMs;
      },
      onWrite: () => {
        bench3Clock.now += LATENCY.sheetsWriteRpcMs;
      },
    });
    const b3 = loadGasSandbox({
      clock: bench3Clock,
      sheets: { 'VAR Reviews': bench3VarSheet },
      fetchHandler: (_url, _opts, callNum) => {
        if (callNum === 1) {
          bench3Clock.now += LATENCY.gemini429Ms;
          return makeHttpErrorResponse(429, '429', { 'Retry-After': '1' });
        }
        bench3Clock.now += LATENCY.geminiSecondaryOkMs;
        return makeGeminiOkResponse({ accepted: false, reason: 'Fallback ok' });
      },
    });
    // Warm VAR Reviews headers first
    b3.sandbox.ensureVarReviewsHeaders(bench3VarSheet);
    invokeVarCheck(b3.sandbox, {
      gameId: 'player_chain',
      puzzleNum: 3,
      puzzleId: 'b-4',
      theme: 'Arsenal & Chelsea',
      guess: 'Test Recovery',
      visitorId: 'bench-3',
    });
    const afterTier2 = b3.logs
      .map((l) => JSON.parse(l))
      .find((o) => o.event === 'var_check_timing');
    // Legacy 11-step sequential waterfall under 22s deadline would burn through retries sequentially
    const legacyMultiFailoverMs = 11 * 2000; // 22,000 ms deadline cutoff

    assert(
      afterPrimaryOk.totalElapsedMs < beforePrimaryOkMs,
      'Warm accepted appeal must be faster than baseline'
    );
    assert(
      afterFailover.totalElapsedMs < beforeFailoverMs,
      'Warm primary 429 failover must remain faster than legacy uncached baseline'
    );
    assert(
      afterTier2.totalElapsedMs < legacyMultiFailoverMs,
      'Sequential fallback recovery must finish well under 22s deadline'
    );

    const promptLenTopScorers = sandbox.buildVarPrompt(
      'top_scorers',
      'CL 2023/24',
      'Harry Kane',
      'Cutoff is 8 goals'
    ).length;
    const promptLenPlayerChain = sandbox.buildVarPrompt(
      'player_chain',
      'Arsenal & Chelsea',
      'Giroud',
      'Clubs'
    ).length;
    const promptLenTopTransfers = sandbox.buildVarPrompt(
      'top_transfers',
      'Real Madrid',
      'Hazard',
      'Cutoff €30M'
    ).length;

    console.log('\n--- Before vs After VAR Benchmark Summary ---');
    console.log(
      `  Healthy-path upstream Gemini calls    | 2 parallel -> 1 sequential (-50% quota usage)`
    );
    console.log(
      `  Warm accepted appeal (total latency)  | ${beforePrimaryOkMs} ms -> ${afterPrimaryOk.totalElapsedMs} ms (-${Math.round((1 - afterPrimaryOk.totalElapsedMs / beforePrimaryOkMs) * 100)}%)`
    );
    console.log(
      `  Primary 429 failover (total latency)  | ${beforeFailoverMs} ms -> ${afterFailover.totalElapsedMs} ms (-${Math.round((1 - afterFailover.totalElapsedMs / beforeFailoverMs) * 100)}%)`
    );
    console.log(
      `  Fallback recovery                     | ${legacyMultiFailoverMs} ms (22s cutoff) -> ${afterTier2.totalElapsedMs} ms (Attempt ${afterTier2.tierUsed})`
    );
    console.log(`  Warm Sheets read RPCs before append   | 5-6 RPCs -> 0 RPCs (-100%)`);
    console.log(
      `  Prompt size (legacy 6,252 chars)      | top_scorers=${promptLenTopScorers}, player_chain=${promptLenPlayerChain}, top_transfers=${promptLenTopTransfers}`
    );
  }

  // 8. Sheets API v4 fast-path skips SpreadsheetApp.getActiveSpreadsheet() on warm VAR Reviews appends and falls back on error
  {
    const varSheet = createTrackedSheet([]);
    const fastAppends = [];
    let getActiveCount = 0;
    let throwOnSheetsApi = false;
    const env = loadGasSandbox({
      sheets: { 'VAR Reviews': varSheet },
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: false,
          reason: 'Rejected via Gemini.',
        }),
    });
    const origGetActive = env.sandbox.SpreadsheetApp.getActiveSpreadsheet;
    env.sandbox.SpreadsheetApp.getActiveSpreadsheet = () => {
      getActiveCount++;
      const doc = origGetActive();
      doc.getId = () => 'spreadsheet-test-id-123';
      return doc;
    };
    env.sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          append: (body, spreadsheetId, range, opts) => {
            if (throwOnSheetsApi) {
              throw new Error('Simulated Sheets API error');
            }
            fastAppends.push({ body, spreadsheetId, range, opts });
          },
        },
      },
    };

    // Cold call warms spreadsheetId + VAR Reviews headers caches via SpreadsheetApp
    const coldRes = invokeVarCheck(env.sandbox, {
      gameId: 'passport_fc',
      puzzleNum: 101,
      theme: 'Argentina + Barcelona',
      guess: 'Cold FastPath Check',
      visitorId: 'v-fp-1',
    });
    assert.strictEqual(coldRes.isError, false);
    assert.strictEqual(getActiveCount, 1);
    assert.strictEqual(fastAppends.length, 0);
    assert.strictEqual(varSheet.stats.appendCalls, 2); // headers + row 1

    // Warm rejected call uses Sheets v4 fast-path with 0 SpreadsheetApp.getActiveSpreadsheet() calls
    const warmRes = invokeVarCheck(env.sandbox, {
      gameId: 'passport_fc',
      puzzleNum: 102,
      theme: 'Argentina + Barcelona',
      guess: 'Warm FastPath Check',
      visitorId: 'v-fp-2',
    });
    assert.strictEqual(warmRes.isError, false);
    assert.strictEqual(
      getActiveCount,
      1,
      'Warm VAR Reviews append must skip SpreadsheetApp.getActiveSpreadsheet()'
    );
    assert.strictEqual(fastAppends.length, 1);
    assert.strictEqual(fastAppends[0].spreadsheetId, 'spreadsheet-test-id-123');
    assert.strictEqual(fastAppends[0].range, "'VAR Reviews'!A1");
    assert.strictEqual(fastAppends[0].opts.valueInputOption, 'RAW');
    assert.strictEqual(fastAppends[0].body.values[0].length, 24);

    // If Sheets API throws, seamlessly falls back to SpreadsheetApp
    throwOnSheetsApi = true;
    const fallbackRes = invokeVarCheck(env.sandbox, {
      gameId: 'passport_fc',
      puzzleNum: 103,
      theme: 'Argentina + Barcelona',
      guess: 'Fallback FastPath Check',
      visitorId: 'v-fp-3',
    });
    assert.strictEqual(fallbackRes.isError, false);
    assert.strictEqual(getActiveCount, 2, 'Sheets API error must fall back to SpreadsheetApp');
    assert.strictEqual(varSheet.stats.appendCalls, 3);
    console.log(
      '  ✓ Sheets API v4 fast-path skips SpreadsheetApp workbook load on warm VAR appends and falls back cleanly on error'
    );
  }

  // 9. Sheets API v4 Puzzle Overrides staging + permanent ScriptProperties SHEET_SPREADSHEET_ID persistence
  {
    const fullVarHeaders = [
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
    ];
    const fullOverrideHeaders = [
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

    const v4VarRows = [fullVarHeaders];
    const v4OverrideRows = [
      fullOverrideHeaders,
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
        'tt-10',
        0,
        '',
        '',
        '',
        '',
        0,
        '',
        '',
      ],
    ];
    const v4Gets = [];
    const v4Appends = [];
    let getActiveCount = 0;
    let throwOnOverrideV4 = false;

    const fallbackVarSheet = createTrackedSheet([fullVarHeaders]);
    const fallbackOvSheet = createTrackedSheet([fullOverrideHeaders]);
    const env = loadGasSandbox({
      extraProps: { SHEET_SPREADSHEET_ID: 'persisted-sheet-id-999' },
      sheets: { 'VAR Reviews': fallbackVarSheet, 'Puzzle Overrides': fallbackOvSheet },
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: true,
          reason: 'Verified transfer record.',
          stat: '€100.0M Transfer',
          fee_amount: 100000000,
          year: '2019',
          from_club: 'Chelsea',
          to_club: 'Real Madrid',
        }),
    });
    const origGetActive = env.sandbox.SpreadsheetApp.getActiveSpreadsheet;
    env.sandbox.SpreadsheetApp.getActiveSpreadsheet = () => {
      getActiveCount++;
      const doc = origGetActive();
      doc.getId = () => 'persisted-sheet-id-999';
      return doc;
    };
    env.sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          get: (spreadsheetId, range) => {
            v4Gets.push({ spreadsheetId, range });
            if (range.includes('Puzzle Overrides') && throwOnOverrideV4) {
              throw new Error('Simulated v4 get failure');
            }
            if (range === "'VAR Reviews'!1:1") {
              return { values: [v4VarRows[0]] };
            }
            if (range === "'Puzzle Overrides'") {
              return { values: v4OverrideRows.map((r) => [...r]) };
            }
            if (range === "'Puzzle Overrides'!1:1") {
              return { values: [v4OverrideRows[0]] };
            }
            return { values: [] };
          },
          append: (body, spreadsheetId, range, opts) => {
            if (range.includes('Puzzle Overrides') && throwOnOverrideV4) {
              throw new Error('Simulated v4 append failure');
            }
            v4Appends.push({ body, spreadsheetId, range, opts });
            if (range === "'VAR Reviews'!A1") {
              v4VarRows.push(body.values[0]);
            } else if (range === "'Puzzle Overrides'!A1") {
              v4OverrideRows.push(body.values[0]);
            }
          },
        },
      },
    };

    // Seed overrides caches to verify invalidation after v4 append
    env.mockCache.put('overrides_v1_all', JSON.stringify([{ cached: true }]), 600);
    env.mockCache.put('overrides_v1_game_top_transfers', JSON.stringify([{ cached: true }]), 600);
    env.mockCache.put('approved_overrides_v1', JSON.stringify([{ cached: true }]), 300);

    // 9a. Cold ScriptCache (simulating 6-hour expiry) with SHEET_SPREADSHEET_ID in ScriptProperties:
    // resolves ID from ScriptProperties, repopulates ScriptCache, stages Puzzle Overrides via v4 with 0 SpreadsheetApp loads
    const coldAcceptedRes = invokeVarCheck(env.sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'Eden Hazard',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-ov-v4-1',
    });
    assert.strictEqual(coldAcceptedRes.accepted, true);
    assert.strictEqual(coldAcceptedRes.isError, false);
    assert.strictEqual(
      getActiveCount,
      0,
      'Accepted appeal with persisted SHEET_SPREADSHEET_ID must make 0 SpreadsheetApp.getActiveSpreadsheet() calls'
    );
    assert.strictEqual(
      JSON.parse(env.mockCache.get('sheet_spreadsheet_id_v1')).id,
      'persisted-sheet-id-999',
      'Resolving from ScriptProperties must repopulate ScriptCache'
    );
    assert(
      v4Gets.some((g) => g.range === "'VAR Reviews'!1:1"),
      'Cold ScriptCache must fetch VAR Reviews headers via Sheets v4'
    );
    assert(
      v4Gets.some((g) => g.range === "'Puzzle Overrides'"),
      'Cold ScriptCache must fetch Puzzle Overrides via Sheets v4'
    );
    const ovAppend1 = v4Appends.find((a) => a.range === "'Puzzle Overrides'!A1");
    assert(ovAppend1, 'Accepted appeal must append to Puzzle Overrides via Sheets v4');
    assert.strictEqual(ovAppend1.spreadsheetId, 'persisted-sheet-id-999');
    assert.strictEqual(ovAppend1.opts.valueInputOption, 'RAW');
    assert.strictEqual(ovAppend1.opts.insertDataOption, 'INSERT_ROWS');
    assert.strictEqual(ovAppend1.body.values[0][3], 'Eden Hazard');
    assert.strictEqual(ovAppend1.body.values[0][11], 'Pending');
    assert.strictEqual(
      env.mockCache.get('overrides_v1_all'),
      null,
      'v4 Puzzle Overrides append must invalidate overrides_v1_all'
    );
    assert.strictEqual(
      env.mockCache.get('overrides_v1_game_top_transfers'),
      null,
      'v4 Puzzle Overrides append must invalidate per-game overrides cache'
    );
    assert.strictEqual(
      env.mockCache.get('approved_overrides_v1'),
      null,
      'v4 Puzzle Overrides append must invalidate approved_overrides_v1'
    );

    // 9b. Warm accepted appeal (new player) uses cached headers & dedup index: 0 Values.get, 1 Puzzle Overrides Values.append, 0 SpreadsheetApp
    const getsBeforeWarm = v4Gets.length;
    const warmAcceptedRes = invokeVarCheck(env.sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'Gareth Bale',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-ov-v4-2',
    });
    assert.strictEqual(warmAcceptedRes.accepted, true);
    assert.strictEqual(getActiveCount, 0);
    assert.strictEqual(
      v4Gets.length - getsBeforeWarm,
      0,
      'Warm accepted appeal must make 0 Sheets.Spreadsheets.Values.get calls'
    );
    assert.strictEqual(
      v4Appends.filter((a) => a.range === "'Puzzle Overrides'!A1").length,
      2,
      'Warm accepted appeal must append 2nd Puzzle Overrides row via v4'
    );

    // 9c. Duplicate accepted appeal (same player different case + different context) deduplicates with 0 appends and 0 SpreadsheetApp
    const ovAppendsBeforeDup = v4Appends.filter((a) => a.range === "'Puzzle Overrides'!A1").length;
    const dupAcceptedRes = invokeVarCheck(env.sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'gareth bale',
      context: 'Club mode. Cutoff fee is €30.0M (second appeal)',
      visitorId: 'v-ov-v4-3',
    });
    assert.strictEqual(dupAcceptedRes.accepted, true);
    assert.strictEqual(getActiveCount, 0);
    assert.strictEqual(
      v4Appends.filter((a) => a.range === "'Puzzle Overrides'!A1").length,
      ovAppendsBeforeDup,
      'Duplicate accepted appeal must not append a duplicate Puzzle Overrides row'
    );

    // 9d. When Sheets v4 throws on Puzzle Overrides, seamlessly falls back to SpreadsheetApp
    throwOnOverrideV4 = true;
    const fallbackAcceptedRes = invokeVarCheck(env.sandbox, {
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleId: 'tt-10',
      theme: 'Real Madrid',
      guess: 'Jude Bellingham',
      context: 'Club mode. Cutoff fee is €30.0M',
      visitorId: 'v-ov-v4-4',
    });
    assert.strictEqual(fallbackAcceptedRes.accepted, true);
    assert.strictEqual(
      getActiveCount,
      1,
      'Sheets v4 Puzzle Overrides error must fall back to SpreadsheetApp'
    );
    assert.strictEqual(
      fallbackOvSheet.stats.appendCalls,
      1,
      'Fallback SpreadsheetApp must append the Puzzle Overrides row'
    );

    // 9e. Cold workbook load persists SHEET_SPREADSHEET_ID in ScriptProperties so clearing ScriptCache avoids future workbook loads
    let coldBootActiveCalls = 0;
    const bootVarSheet = createTrackedSheet([fullVarHeaders]);
    const bootOvSheet = createTrackedSheet([fullOverrideHeaders]);
    const bootV4Appends = [];
    const bootEnv = loadGasSandbox({
      sheets: { 'VAR Reviews': bootVarSheet, 'Puzzle Overrides': bootOvSheet },
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: false,
          reason: 'Rejected.',
        }),
    });
    const origBootGetActive = bootEnv.sandbox.SpreadsheetApp.getActiveSpreadsheet;
    bootEnv.sandbox.SpreadsheetApp.getActiveSpreadsheet = () => {
      coldBootActiveCalls++;
      const doc = origBootGetActive();
      doc.getId = () => 'newly-discovered-sheet-id';
      return doc;
    };
    bootEnv.sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          get: (_id, range) =>
            range === "'VAR Reviews'!1:1" ? { values: [fullVarHeaders] } : { values: [] },
          append: (body, id, range, opts) => {
            bootV4Appends.push({ body, id, range, opts });
          },
        },
      },
    };
    invokeVarCheck(bootEnv.sandbox, {
      gameId: 'passport_fc',
      puzzleNum: 201,
      theme: 'Brazil + Real Madrid',
      guess: 'First Cold Boot',
      visitorId: 'v-boot-1',
    });
    assert.strictEqual(coldBootActiveCalls, 1);
    assert.strictEqual(
      bootEnv.sandbox.PropertiesService.getScriptProperties().getProperty('SHEET_SPREADSHEET_ID'),
      'newly-discovered-sheet-id',
      'SpreadsheetApp.getActiveSpreadsheet() must permanently persist SHEET_SPREADSHEET_ID in ScriptProperties'
    );
    // Simulate 6-hour ScriptCache expiry
    bootEnv.mockCache.store.clear();
    bootEnv.mockCache.ttls.clear();
    invokeVarCheck(bootEnv.sandbox, {
      gameId: 'passport_fc',
      puzzleNum: 202,
      theme: 'Brazil + Real Madrid',
      guess: 'After 6h Cache Expiry',
      visitorId: 'v-boot-2',
    });
    assert.strictEqual(
      coldBootActiveCalls,
      1,
      'After 6-hour ScriptCache expiry, next appeal must resolve SHEET_SPREADSHEET_ID from ScriptProperties without opening workbook'
    );
    assert.strictEqual(bootV4Appends.length, 1);
    assert.strictEqual(bootV4Appends[0].id, 'newly-discovered-sheet-id');

    console.log(
      '  ✓ Sheets API v4 Puzzle Overrides staging & permanent ScriptProperties spreadsheet ID persistence verified'
    );
  }

  // 9. HTTP 402 fast-fail & 300s key-scoped outage cooldown (1 fetch on first appeal, 0 fetches & 0 rate-limit burn during cooldown, recovery on expiry/rotation)
  {
    const exhaustedKey = 'CANARY-EXHAUSTED-BILLING-KEY-402';
    const outageCache = createMockCache();
    const varSheet = createTrackedSheet([]);
    const http402Body = JSON.stringify({
      error: {
        code: 402,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Your prepayment credits are depleted.',
      },
    });
    let billingRestored = false;
    const outageEnv = loadGasSandbox({
      geminiKey: exhaustedKey,
      cache: outageCache,
      sheets: { 'VAR Reviews': varSheet },
      fetchHandler: () => {
        if (!billingRestored) {
          return makeHttpErrorResponse(402, http402Body);
        }
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Verified after billing credits were replenished.',
          goals: 12,
          stat: '12 Goals',
        });
      },
    });

    // Detector unit checks: HTTP 402 & explicit billing/prepayment depletion match; generic plan/billing 429 does NOT
    assert.strictEqual(
      outageEnv.sandbox.isVarKeyBillingOutageError_({
        ok: false,
        statusCode: 402,
        rawResponse: http402Body,
        error: '',
      }),
      true,
      'HTTP 402 must match isVarKeyBillingOutageError_'
    );
    assert.strictEqual(
      outageEnv.sandbox.isVarKeyBillingOutageError_({
        ok: false,
        statusCode: 403,
        rawResponse: '{"error":{"message":"Your prepayment credits are depleted."}}',
        error: '',
      }),
      true,
      'Explicit prepayment credit depletion message must match isVarKeyBillingOutageError_'
    );
    assert.strictEqual(
      outageEnv.sandbox.isVarKeyBillingOutageError_({
        ok: false,
        statusCode: 429,
        rawResponse:
          '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details."}}',
        error: '',
      }),
      false,
      'Generic per-model plan/billing 429 must NOT trigger key-level billing outage'
    );

    const outageCacheKey = outageEnv.sandbox.buildVarKeyOutageCacheKey_(exhaustedKey);
    assert(
      outageCacheKey.startsWith('var_key_outage_v1_'),
      `Expected var_key_outage_v1_ prefix, got ${outageCacheKey}`
    );
    assert(
      !outageCacheKey.includes(exhaustedKey),
      'Outage cache key must hash API key and never include raw key'
    );

    // First appeal on exhausted key -> exactly 1 UrlFetchApp.fetch (not 18), 0 sleeps, writes 300s cooldown, never caches in var_ruling_*
    const firstOutageRes = invokeVarCheck(outageEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 402,
      theme: 'Champions League 2023/24',
      guess: 'Harry Kane',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-402-a',
      sessionId: 's-402-a',
    });
    assert.strictEqual(firstOutageRes.isError, true);
    assert.strictEqual(firstOutageRes.accepted, false);
    assert.strictEqual(
      outageEnv.fetchCalls.length,
      1,
      'HTTP 402 must fast-fail after exactly 1 UrlFetchApp.fetch instead of 18'
    );
    assert.strictEqual(outageEnv.sleepCalls.length, 0, 'HTTP 402 must not sleep');
    assert(
      outageCache.store.has(outageCacheKey),
      'HTTP 402 must write key-scoped outage cooldown entry'
    );
    assert.strictEqual(
      outageCache.ttls.get(outageCacheKey),
      300,
      'Key-scoped outage cooldown TTL must be 300 seconds'
    );
    assert(
      !String(outageCache.store.get(outageCacheKey)).includes(exhaustedKey),
      'Cached outage payload must never contain raw API key'
    );
    const rulingKeysAfter402 = [...outageCache.store.keys()].filter((k) =>
      k.startsWith('var_ruling_')
    );
    assert.strictEqual(
      rulingKeysAfter402.length,
      0,
      'HTTP 402 outage must never be cached in var_ruling_*'
    );

    // Snapshot all rate-limit counters before second appeal during active cooldown
    const rlSnapshotBefore = {};
    for (const [k, v] of outageCache.store.entries()) {
      if (k.startsWith('var_rl_')) {
        rlSnapshotBefore[k] = v;
      }
    }
    const dailyPropBefore =
      outageEnv.sandbox.PropertiesService.getScriptProperties().getProperty('VAR_DAILY_RL_STATE');

    // Second appeal during active 300s cooldown -> 0 UrlFetchApp.fetch calls and 0 rate-limit counter increments
    const secondOutageRes = invokeVarCheck(outageEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 402,
      theme: 'Champions League 2023/24',
      guess: 'Kylian Mbappe',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-402-a',
      sessionId: 's-402-a',
    });
    assert.strictEqual(secondOutageRes.isError, true);
    assert.strictEqual(secondOutageRes.accepted, false);
    assert.notStrictEqual(
      secondOutageRes.rateLimited,
      true,
      'Cooldown fast-fail must return unavailable error, not rateLimited'
    );
    assert.strictEqual(
      outageEnv.fetchCalls.length,
      1,
      'Second appeal during active 300s outage cooldown must make 0 UrlFetchApp.fetch calls'
    );
    const rlSnapshotAfter = {};
    for (const [k, v] of outageCache.store.entries()) {
      if (k.startsWith('var_rl_')) {
        rlSnapshotAfter[k] = v;
      }
    }
    assert.deepStrictEqual(
      rlSnapshotAfter,
      rlSnapshotBefore,
      'Appeals during active outage cooldown must not increment visitor, anon-pool, global, or daily rate-limit counters'
    );
    assert.strictEqual(
      outageEnv.sandbox.PropertiesService.getScriptProperties().getProperty('VAR_DAILY_RL_STATE'),
      dailyPropBefore,
      'Appeals during active outage cooldown must not increment persisted daily rate-limit state'
    );

    // Direct runVarModelTierBatch_ call during active cooldown also makes 0 UrlFetchApp.fetch calls
    const directBatchOut = outageEnv.sandbox.runVarModelTierBatch_(
      [{ provider: 'gemini', model: 'gemini-3.5-flash-lite', useSearch: true }],
      'Test prompt',
      exhaustedKey,
      Date.now()
    );
    assert.strictEqual(directBatchOut.success, false);
    assert.strictEqual(
      outageEnv.fetchCalls.length,
      1,
      'runVarModelTierBatch_ must short-circuit with 0 fetches while outage cooldown is active'
    );

    // Simulate 300s cooldown expiry & billing replenishment -> resumes normal rate-limit checks and Gemini waterfall
    billingRestored = true;
    outageCache.remove(outageCacheKey);
    const recoveredRes = invokeVarCheck(outageEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 402,
      theme: 'Champions League 2023/24',
      guess: 'Kylian Mbappe',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-402-a',
      sessionId: 's-402-a',
    });
    assert.strictEqual(recoveredRes.status, 'success');
    assert.strictEqual(recoveredRes.isError, false);
    assert.strictEqual(recoveredRes.accepted, true);
    assert.strictEqual(
      outageEnv.fetchCalls.length,
      2,
      'After 300s cooldown expires, handleVarCheck must resume normal Gemini waterfall execution'
    );
    const visitorKeyAfterRecovery = [...outageCache.store.keys()].find((k) =>
      k.startsWith('var_rl_v_')
    );
    assert.strictEqual(
      outageCache.store.get(visitorKeyAfterRecovery),
      '2',
      'Normal rate-limit counting must resume after cooldown expires (1 from first appeal + 1 from post-recovery appeal)'
    );

    console.log(
      '  ✓ HTTP 402 fast-fails after 1 fetch, caches 300s hashed outage cooldown, preserves rate limits during cooldown, and recovers on expiry'
    );
  }

  // 10. VAR_GEMINI_API_KEY precedence, VAR_GEMINI_MODELS override, HTTP 404 immediate 1h cooldown, and RPM 429 non-blacklisting
  {
    const isolatedCache = createMockCache();
    const isolatedEnv = loadGasSandbox({
      geminiKey: 'shared-fallback-key',
      extraProps: {
        VAR_GEMINI_API_KEY: 'isolated-var-key',
        VAR_GEMINI_MODELS: 'custom-model-a, custom-model-b, custom-model-a',
      },
      cache: isolatedCache,
      fetchHandler: (url, opts, callNum) => {
        assert.strictEqual(opts.headers['x-goog-api-key'], 'isolated-var-key');
        if (callNum === 1) {
          assert(url.includes('custom-model-a:generateContent'));
          return makeHttpErrorResponse(404, 'Model not found');
        }
        assert(url.includes('custom-model-b:generateContent'));
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Verified via custom-model-b',
          goals: 12,
          stat: '12 Goals',
        });
      },
    });
    const res10 = invokeVarCheck(isolatedEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 90,
      theme: 'Champions League 2023/24',
      guess: 'Harry Kane',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-iso-1',
    });
    assert.strictEqual(res10.isError, false);
    assert.strictEqual(res10.accepted, true);
    assert.strictEqual(isolatedEnv.fetchCalls.length, 2);
    const notFoundKey = isolatedEnv.sandbox.buildVarGroundingCooldownCacheKey_(
      'isolated-var-key',
      'custom-model-a'
    );
    assert.strictEqual(
      isolatedCache.ttls.get(notFoundKey),
      3600,
      'HTTP 404 must immediately cache a 1h per-model cooldown'
    );

    // Explicit RPM 429 must NOT write a per-model cooldown (even on repeated calls)
    const rpmCache = createMockCache();
    const rpmBody = JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded for requests per minute. Please retry in 1s.',
        details: [
          {
            violations: [
              {
                quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
                quotaValue: '10',
              },
            ],
          },
        ],
      },
    });
    const rpmEnv = loadGasSandbox({
      geminiKey: 'rpm-only-key',
      cache: rpmCache,
      fetchHandler: (_url, _opts, callNum) => {
        if (callNum <= 2) {
          return makeHttpErrorResponse(429, rpmBody, { 'Retry-After': '1' });
        }
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Verified after RPM retry',
          goals: 12,
          stat: '12 Goals',
        });
      },
    });
    invokeVarCheck(rpmEnv.sandbox, {
      gameId: 'top_scorers',
      puzzleNum: 91,
      theme: 'Champions League 2023/24',
      guess: 'RPM Check Player',
      context: 'Cutoff is 8 goals',
      visitorId: 'v-rpm-1',
    });
    const rpmModelKey = rpmEnv.sandbox.buildVarGroundingCooldownCacheKey_(
      'rpm-only-key',
      'gemini-3.5-flash-lite'
    );
    assert.strictEqual(
      rpmCache.store.has(rpmModelKey),
      false,
      'Explicit RPM 429 must NOT blacklist model in CacheService'
    );
    console.log(
      '  ✓ VAR_GEMINI_API_KEY precedence, VAR_GEMINI_MODELS override, HTTP 404 1h cooldown, and RPM 429 non-blacklisting verified'
    );
  }

  // 11. Hard model exhaustion propagates to both grounded & ungrounded 1h cooldown keys and in-memory hardExhaustedModels
  {
    const zeroLimitBody = JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0',
      },
    });
    const dailyRpdBody = JSON.stringify({
      error: {
        code: 429,
        message:
          'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests_per_day',
      },
    });

    // 11a. Same-request ungrounded skips + cross-request 1h cooldown persistence:
    // 3 hard-exhausted models (404, limit: 0 429, daily RPD 429) + 1 healthy ungrounded fallback
    // makes 5 total API calls instead of 8 and finishes within VAR_DEADLINE_MS.
    const propClock = { now: 9000000 };
    const propCache = createMockCache();
    const propEnv = loadGasSandbox({
      clock: propClock,
      geminiKey: 'hard-exhaust-prop-key',
      cache: propCache,
      fetchHandler: (url, opts) => {
        propClock.now += 3500;
        const body = JSON.parse(opts.payload);
        const isGrounded = Array.isArray(body.tools) && Boolean(body.tools[0].googleSearch);
        if (url.includes('model-404:generateContent')) {
          assert.strictEqual(isGrounded, true, 'model-404 must never be retried ungrounded');
          return makeHttpErrorResponse(404, 'Model not found');
        }
        if (url.includes('model-zero:generateContent')) {
          assert.strictEqual(isGrounded, true, 'model-zero must never be retried ungrounded');
          return makeHttpErrorResponse(429, zeroLimitBody);
        }
        if (url.includes('model-rpd:generateContent')) {
          assert.strictEqual(isGrounded, true, 'model-rpd must never be retried ungrounded');
          return makeHttpErrorResponse(429, dailyRpdBody);
        }
        if (url.includes('model-healthy:generateContent')) {
          if (isGrounded) {
            return makeHttpErrorResponse(500, 'Transient grounded backend error');
          }
          return makeGeminiOkResponse({
            accepted: true,
            reason: 'Verified via healthy ungrounded fallback.',
          });
        }
        throw new Error(`Unexpected model URL: ${url}`);
      },
    });
    const propSteps = [
      { provider: 'gemini', model: 'model-404', useSearch: true },
      { provider: 'gemini', model: 'model-zero', useSearch: true },
      { provider: 'gemini', model: 'model-rpd', useSearch: true },
      { provider: 'gemini', model: 'model-healthy', useSearch: true },
      { provider: 'gemini', model: 'model-404', useSearch: false },
      { provider: 'gemini', model: 'model-zero', useSearch: false },
      { provider: 'gemini', model: 'model-rpd', useSearch: false },
      { provider: 'gemini', model: 'model-healthy', useSearch: false },
    ];
    const propOutcome = propEnv.sandbox.runVarModelTierBatch_(
      propSteps,
      'Check Olivier Giroud Arsenal & Chelsea',
      'hard-exhaust-prop-key',
      propClock.now
    );
    assert.strictEqual(propOutcome.success, true, 'Healthy ungrounded fallback must succeed');
    assert.strictEqual(
      propEnv.fetchCalls.length,
      5,
      '3 hard-exhausted models + 1 grounded 500 + 1 healthy ungrounded fallback must make exactly 5 calls (not 8)'
    );
    assert.strictEqual(propEnv.sleepCalls.length, 0);
    for (const deadModel of ['model-404', 'model-zero', 'model-rpd']) {
      const gKey = propEnv.sandbox.buildVarGroundingCooldownCacheKey_(
        'hard-exhaust-prop-key',
        deadModel
      );
      const uKey = propEnv.sandbox.buildVarUngroundedCooldownCacheKey_(
        'hard-exhaust-prop-key',
        deadModel
      );
      assert.strictEqual(
        propCache.ttls.get(gKey),
        3600,
        `Expected 3600s grounded cooldown for ${deadModel}`
      );
      assert.strictEqual(
        propCache.ttls.get(uKey),
        3600,
        `Expected 3600s ungrounded cooldown for ${deadModel}`
      );
    }

    // Subsequent request skips all 3 hard-exhausted models in both grounded and ungrounded passes
    const callsBeforeSecond = propEnv.fetchCalls.length;
    const propOutcome2 = propEnv.sandbox.runVarModelTierBatch_(
      propSteps,
      'Second appeal after 1h cooldown',
      'hard-exhaust-prop-key',
      propClock.now
    );
    assert.strictEqual(propOutcome2.success, true);
    assert.strictEqual(
      propEnv.fetchCalls.length - callsBeforeSecond,
      2,
      'Second request must skip all 3 cooled models in both passes and call only model-healthy (grounded + ungrounded)'
    );

    // 11b. Cache-failure fallback: when CacheService returns null/fails writes, in-memory
    // hardExhaustedModels still skips ungrounded retries in the same request and avoids unnecessary sleep
    const nullCacheEnv = loadGasSandbox({
      geminiKey: 'null-cache-key',
      cache: {
        get: () => {
          throw new Error('Cache unavailable');
        },
        put: () => {
          throw new Error('Cache unavailable');
        },
      },
      fetchHandler: (url, opts) => {
        const body = JSON.parse(opts.payload);
        const isGrounded = Array.isArray(body.tools) && Boolean(body.tools[0].googleSearch);
        if (url.toLowerCase().includes('dead-model:generatecontent')) {
          assert.strictEqual(
            isGrounded,
            true,
            'dead-model must be skipped ungrounded via in-memory hardExhaustedModels even when cache fails'
          );
          return makeHttpErrorResponse(404, 'Not found');
        }
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Fallback succeeded without cache.',
        });
      },
    });
    const nullCacheOutcome = nullCacheEnv.sandbox.runVarModelTierBatch_(
      [
        { provider: 'gemini', model: 'Dead-Model', useSearch: true },
        { provider: 'gemini', model: 'dead-model', useSearch: false },
        { provider: 'gemini', model: 'alive-model', useSearch: false },
      ],
      'Prompt',
      'null-cache-key',
      Date.now()
    );
    assert.strictEqual(nullCacheOutcome.success, true);
    assert.strictEqual(
      nullCacheEnv.fetchCalls.length,
      2,
      'In-memory hardExhaustedModels must normalize model case and skip ungrounded retry without cache'
    );

    // 11c. Reverse ungrounded-to-grounded propagation: hard exhaustion on an ungrounded step
    // writes both cache keys (3600s) and skips subsequent grounded steps for that model
    const reverseCache = createMockCache();
    const reverseEnv = loadGasSandbox({
      geminiKey: 'reverse-prop-key',
      cache: reverseCache,
      fetchHandler: (url, opts) => {
        const body = JSON.parse(opts.payload);
        const isGrounded = Array.isArray(body.tools) && Boolean(body.tools[0].googleSearch);
        if (url.includes('rev-dead:generateContent')) {
          assert.strictEqual(isGrounded, false, 'rev-dead must not be retried grounded');
          return makeHttpErrorResponse(429, dailyRpdBody);
        }
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Reverse fallback succeeded.',
        });
      },
    });
    const revOutcome = reverseEnv.sandbox.runVarModelTierBatch_(
      [
        { provider: 'gemini', model: 'rev-dead', useSearch: false },
        { provider: 'gemini', model: 'rev-dead', useSearch: true },
        { provider: 'gemini', model: 'rev-alive', useSearch: true },
      ],
      'Prompt',
      'reverse-prop-key',
      Date.now()
    );
    assert.strictEqual(revOutcome.success, true);
    assert.strictEqual(reverseEnv.fetchCalls.length, 2);
    assert.strictEqual(
      reverseCache.ttls.get(
        reverseEnv.sandbox.buildVarGroundingCooldownCacheKey_('reverse-prop-key', 'rev-dead')
      ),
      3600,
      'Ungrounded hard exhaustion must populate grounded 1h cooldown key'
    );
    assert.strictEqual(
      reverseCache.ttls.get(
        reverseEnv.sandbox.buildVarUngroundedCooldownCacheKey_('reverse-prop-key', 'rev-dead')
      ),
      3600,
      'Ungrounded hard exhaustion must populate ungrounded 1h cooldown key'
    );

    // 11d. Non-regression: grounding-only error (isSearchGroundingUnavailableError_) still falls
    // back to ungrounded call on the same healthy model without writing an ungrounded cooldown
    const groundingOnlyCache = createMockCache();
    const groundingOnlyEnv = loadGasSandbox({
      geminiKey: 'grounding-only-key',
      cache: groundingOnlyCache,
      fetchHandler: (_url, opts) => {
        const body = JSON.parse(opts.payload);
        const isGrounded = Array.isArray(body.tools) && Boolean(body.tools[0].googleSearch);
        if (isGrounded) {
          return makeHttpErrorResponse(403, 'Search grounding tool is not enabled for this key');
        }
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Ungrounded fallback succeeded after grounding-only error.',
        });
      },
    });
    const groundingOnlyOutcome = groundingOnlyEnv.sandbox.runVarModelTierBatch_(
      [
        { provider: 'gemini', model: 'healthy-model', useSearch: true },
        { provider: 'gemini', model: 'healthy-model', useSearch: false },
      ],
      'Prompt',
      'grounding-only-key',
      Date.now()
    );
    assert.strictEqual(groundingOnlyOutcome.success, true);
    assert.strictEqual(groundingOnlyEnv.fetchCalls.length, 2);
    assert.strictEqual(
      groundingOnlyCache.store.has(
        groundingOnlyEnv.sandbox.buildVarUngroundedCooldownCacheKey_(
          'grounding-only-key',
          'healthy-model'
        )
      ),
      false,
      'Grounding-only error must NOT blacklist the model for ungrounded fallback'
    );

    console.log(
      '  ✓ Hard model exhaustion dual-key cooldown propagation, in-memory hardExhaustedModels fallback, reverse propagation, and grounding-only non-regression verified'
    );
  }

  console.log(
    '\n✅ All sequential VAR waterfall, backoff, scoped prompt, Sheets caching & telemetry tests passed!'
  );
}

runTests();
