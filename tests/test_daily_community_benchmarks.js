'use strict';

/**
 * Unit tests for Daily Community Benchmarks across all 12 modes:
 * 1. GAS backend (google-apps-script.js): runDailyBenchmarkRollup, installDailyBenchmarkRollupTrigger,
 *    and doGet(action=get_daily_benchmarks) with CacheService, sampleCount >= 20 vs < 20,
 *    exclusion of isBackInTime / is_replay / league_id / malformed rows, and zero-PII enforcement.
 * 2. Client benchmark math, 5-minute sessionStorage cache, offline/error silence,
 *    and EN/ES rendering in FootyModal and FootyStats.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games/footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games/footy-ui.js'), 'utf8');

const ALL_12_MODES = [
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

// ── 1. GAS Backend Harness ───────────────────────────────────────────────────

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => r.slice());
  let readCount = 0;
  return {
    name,
    getReadCount: () => readCount,
    getRows: () => rows.map((r) => r.slice()),
    clearContents() {
      rows.length = 0;
    },
    getDataRange() {
      return {
        getValues() {
          readCount += 1;
          return rows.map((r) => r.slice());
        },
      };
    },
    getLastRow() {
      return rows.length;
    },
    getRange(startRow, startCol, numRows, numCols) {
      return {
        setValues(vals) {
          for (let r = 0; r < numRows; r++) {
            const idx = startRow - 1 + r;
            if (!rows[idx]) rows[idx] = [];
            for (let c = 0; c < numCols; c++) {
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
  };
}

function createGasHarness(eventsRows = []) {
  const sheets = new Map();
  if (eventsRows.length > 0) {
    sheets.set('Events', createMockSheet('Events', eventsRows));
  }
  const cacheStore = new Map();
  const triggers = [];

  const doc = {
    getId: () => 'sheet-123',
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, []);
      sheets.set(name, sh);
      return sh;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: { log() {} },
    Utilities: {
      newBlob: (str) => ({ getBytes: () => Buffer.from(String(str), 'utf8') }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return text;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({ getContent: () => html }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
      openById: () => doc,
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k).val : null),
        put: (k, v, ttl) => {
          cacheStore.set(k, { val: String(v), ttl });
        },
        remove: (k) => cacheStore.delete(k),
        removeAll: (ks) => ks.forEach((k) => cacheStore.delete(k)),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => null,
        setProperty: () => {},
      }),
    },
    LockService: {
      getDocumentLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (fnName) => ({
        timeBased: () => ({
          everyMinutes: (mins) => ({
            create: () => {
              triggers.push({
                getHandlerFunction: () => fnName,
                everyMinutes: mins,
              });
            },
          }),
          everyDays: (days) => ({
            atHour: (h) => ({
              create: () => {
                triggers.push({
                  getHandlerFunction: () => fnName,
                  everyDays: days,
                  atHour: h,
                });
              },
            }),
          }),
        }),
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return { sandbox, sheets, cacheStore, triggers };
}

// ── 2. Browser Harness for FootyModal & FootyStats ───────────────────────────

function createBrowserHarness({
  pathname = '/games/passport_fc.html',
  lang = 'en',
  online = true,
  fetchImpl = null,
} = {}) {
  const elementsById = new Map();
  const localStore = new Map();
  const sessionStore = new Map();
  const consoleErrors = [];

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: { setProperty() {} },
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      _innerHTML: '',
      _textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
      classList: {
        add: (...cls) => cls.forEach((c) => c && classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, f) => {
          if (f === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (f) classes.add(c);
          else classes.delete(c);
        },
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        // Materialize stats-community-benchmark, stats-community-avg-legend, stats-bars-wrap on stats-modal
        if (el.id === 'stats-modal') {
          for (const subId of [
            'stats-community-benchmark',
            'stats-community-avg-legend',
            'stats-bars-wrap',
            'stats-close-btn',
            'stats-share-btn',
          ]) {
            if (el._innerHTML.includes(`id="${subId}"`)) {
              const sub = createEl('div', subId);
              if (subId === 'stats-community-benchmark' || subId === 'stats-community-avg-legend') {
                sub.classList.add('hidden');
              }
              sub.parentNode = el;
              sub.parentElement = el;
              elementsById.set(subId, sub);
            }
          }
        }
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = el;
        newNode.parentElement = el;
        const idx = children.indexOf(refNode);
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener() {},
      focus() {},
      querySelector(sel) {
        if (sel === '.fa-modal-card') return el.children[0] || el;
        if (sel && sel.startsWith('#')) {
          const targetId = sel.slice(1);
          return elementsById.get(targetId) || null;
        }
        return null;
      },
      querySelectorAll: () => [],
      get firstElementChild() {
        return children[0] || null;
      },
      get nextSibling() {
        if (!el.parentNode) return null;
        const idx = el.parentNode.children.indexOf(el);
        return idx >= 0 ? el.parentNode.children[idx + 1] || null : null;
      },
    };
    if (id) el.id = id;
    return el;
  }

  const body = createEl('body', 'body');
  const resultModal = createEl('div', 'result-modal');
  resultModal.classList.add('hidden');
  const modalCard = createEl('div', 'modal-card');
  modalCard.className = 'fa-modal-card';
  const statsBox = createEl('div', 'modal-stats-box');
  const scoreWrap = createEl('div');
  const scoreEl = createEl('span', 'modal-score');
  scoreWrap.appendChild(scoreEl);
  statsBox.appendChild(scoreWrap);
  modalCard.appendChild(createEl('span', 'modal-icon'));
  modalCard.appendChild(createEl('h3', 'modal-title'));
  modalCard.appendChild(createEl('p', 'modal-message'));
  modalCard.appendChild(statsBox);
  modalCard.appendChild(createEl('span', 'modal-streak'));
  resultModal.appendChild(modalCard);
  body.appendChild(resultModal);

  const doc = {
    readyState: 'loading',
    documentElement: {
      lang,
      style: { setProperty() {} },
      setAttribute() {},
      getAttribute: () => null,
    },
    head: createEl('head'),
    body,
    activeElement: null,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (tag) => createEl(tag),
    querySelector: (sel) => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const nav = {
    language: lang === 'es' ? 'es-ES' : 'en-US',
    userAgent: 'node-test',
    onLine: online,
  };

  const mockConsole = {
    log: () => {},
    info: () => {},
    warn: () => {},
    error: (...args) => consoleErrors.push(args.join(' ')),
  };

  const sandbox = {
    console: mockConsole,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    AbortController,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date,
    Math,
    JSON,
    Promise,
    document: doc,
    navigator: nav,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
      get length() {
        return sessionStore.size;
      },
      key: (i) => Array.from(sessionStore.keys())[i] || null,
    },
    location: {
      hostname: 'playmaker.best',
      pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    fetch: fetchImpl || (() => Promise.reject(new Error('network_disabled'))),
    PUZZLE_NUMBER: 101,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  doc.defaultView = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
  vm.runInContext(UI_CODE, sandbox, { filename: 'games/footy-ui.js' });

  return { sandbox, elementsById, localStore, sessionStore, consoleErrors, nav };
}

async function runTests() {
  console.log('▶ Running Daily Community Benchmarks Tests...');

  // ── Test 1: GAS rollup across all 12 modes, filtering archive/replay/league/malformed rows ──
  {
    const headers = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
      'Visitor ID',
    ];
    const rows = [headers];

    // Add 25 valid passport_fc plays for puzzle #101 (17 wins, 3 partials, 5 losses)
    for (let i = 0; i < 17; i++) {
      rows.push([
        '2026-12-24T10:00:00Z',
        'game_end',
        'passport_fc',
        101,
        6,
        6,
        true,
        'win',
        50,
        false,
        false,
        '',
        `vis-${i}`,
      ]);
    }
    for (let i = 0; i < 3; i++) {
      rows.push([
        '2026-12-24T10:05:00Z',
        'game_end',
        'passport_fc',
        101,
        4,
        6,
        false,
        'partial',
        90,
        false,
        false,
        '',
        `vis-p-${i}`,
      ]);
    }
    for (let i = 0; i < 5; i++) {
      rows.push([
        '2026-12-24T10:10:00Z',
        'game_end',
        'passport_fc',
        101,
        0,
        6,
        false,
        'loss',
        '',
        false,
        false,
        '',
        `vis-l-${i}`,
      ]);
    }

    // Add excluded rows for passport_fc #101: archive, replay, league, non-game_end, malformed
    rows.push([
      '2026-12-24T10:11:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      true,
      false,
      '',
      'v-bit',
    ]);
    rows.push([
      '2026-12-24T10:12:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      'true',
      false,
      '',
      'v-bit2',
    ]);
    rows.push([
      '2026-12-24T10:13:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      true,
      '',
      'v-rep',
    ]);
    rows.push([
      '2026-12-24T10:14:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      'true',
      '',
      'v-rep2',
    ]);
    rows.push([
      '2026-12-24T10:15:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      false,
      'premier_league',
      'v-lg',
    ]);
    rows.push([
      '2026-12-24T10:16:00Z',
      'guess',
      'passport_fc',
      101,
      1,
      6,
      false,
      '',
      10,
      false,
      false,
      '',
      'v-g',
    ]);
    rows.push([
      '2026-12-24T10:17:00Z',
      'game_end',
      'unknown_mode',
      101,
      5,
      5,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad1',
    ]);
    rows.push([
      '2026-12-24T10:18:00Z',
      'game_end',
      'passport_fc',
      'not-a-num',
      6,
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad2',
    ]);
    rows.push([
      '2026-12-24T10:19:00Z',
      'game_end',
      'passport_fc',
      101,
      'bad',
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad3',
    ]);
    rows.push([
      '2026-12-24T10:20:00Z',
      'game_end',
      'passport_fc',
      101,
      99,
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad4',
    ]);

    // Add 1 valid row for each of the other 11 modes (testing all 12 modes, low-sample < 20)
    for (const mode of ALL_12_MODES) {
      if (mode === 'passport_fc') continue;
      rows.push([
        '2026-12-24T10:30:00Z',
        'game_end',
        mode,
        12,
        3,
        '',
        true,
        'win',
        45,
        false,
        false,
        '',
        `v-${mode}`,
      ]);
    }

    const { sandbox, sheets, cacheStore } = createGasHarness(rows);
    const rollupRes = sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(rollupRes.puzzleCount, 12, 'Should aggregate all 12 daily modes');
    assert.strictEqual(rollupRes.skippedRows, 4, 'Should skip the 4 malformed rows cleanly');

    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');
    assert.ok(benchSheet, 'Daily_Puzzle_Benchmarks sheet should be created');
    assert.strictEqual(benchSheet.getRows().length, 13, 'Header + 12 mode rows');

    // Verify passport_fc #101 via doGet (warm cache hit)
    const readsBefore = benchSheet.getReadCount();
    const res1 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(res1.status, 'success');
    assert.strictEqual(res1.ready, true);
    assert.strictEqual(res1.sampleCount, 25);
    assert.strictEqual(res1.winCount, 17);
    assert.strictEqual(res1.partialCount, 3);
    assert.strictEqual(res1.lossCount, 5);
    assert.strictEqual(res1.winRate, 68);
    assert.strictEqual(res1.avgScore, 4.6); // (17*6 + 3*4 + 5*0)/25 = 114/25 = 4.56 -> 4.6
    assert.strictEqual(res1.maxScore, 6);
    assert.strictEqual(res1.avgSolveTimeSec, 56); // (17*50 + 3*90)/20 = 1120/20 = 56
    assert.deepStrictEqual(JSON.parse(JSON.stringify(res1.scoreHistogram)), {
      0: 5,
      4: 3,
      6: 17,
    });
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBefore,
      'Warm CacheService hit must not read Daily_Puzzle_Benchmarks sheet'
    );

    // Zero PII check
    for (const forbidden of ['visitorId', 'sessionId', 'email', 'ip', 'vis-0']) {
      assert.ok(
        !JSON.stringify(res1).includes(forbidden),
        `Benchmark response must not expose PII (${forbidden})`
      );
    }

    // Verify CACHE_MAX_BYTES compliance
    for (const [k, entry] of cacheStore.entries()) {
      if (k.startsWith('daily_benchmark_v1_')) {
        assert.ok(
          Buffer.byteLength(entry.val, 'utf8') < 95 * 1024,
          `Cache entry ${k} must stay below CACHE_MAX_BYTES`
        );
      }
    }

    // Verify cache miss falls back to Daily_Puzzle_Benchmarks sheet
    cacheStore.clear();
    const resMiss = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(resMiss.ready, true);
    assert.strictEqual(resMiss.sampleCount, 25);
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBefore + 1,
      'Cache miss should read sheet once'
    );

    // Verify low-sample mode (< 20 plays) returns ready: false
    const resLow = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'club_connect', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.strictEqual(resLow.status, 'success');
    assert.strictEqual(resLow.ready, false);
    assert.strictEqual(resLow.sampleCount, 1);
    assert.strictEqual(resLow.minSample, 20);

    // Verify invalid params return error
    const resBadGame = JSON.parse(
      sandbox
        .doGet({ parameter: { action: 'get_daily_benchmarks', gameId: 'nope', puzzleNum: '1' } })
        .getContent()
    );
    assert.strictEqual(resBadGame.status, 'error');
    const resBadPuzzle = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '0' },
        })
        .getContent()
    );
    assert.strictEqual(resBadPuzzle.status, 'error');

    // Verify 15-minute trigger installation is idempotent
    const trig1 = sandbox.installDailyBenchmarkRollupTrigger();
    const trig2 = sandbox.installDailyBenchmarkRollupTrigger();
    assert.strictEqual(trig1.installed, true);
    assert.strictEqual(trig2.installed, false);
    assert.strictEqual(trig2.reason, 'already_exists');
  }
  console.log(
    '✓ 1. GAS rollup, 15-min trigger, CacheService, low-sample, validation, and zero-PII passed'
  );

  // ── Test 1b: GAS puzzleNum upper bound, rate limiting, and fail-closed hardening ──
  {
    const { sandbox, sheets, cacheStore } = createGasHarness([
      [
        'Timestamp',
        'Event',
        'Game ID',
        'Puzzle Number',
        'Score',
        'Max Score',
        'Won',
        'Outcome',
        'Solve Time Sec',
        'Back In Time',
        'Is Replay',
        'League ID',
        'Visitor ID',
      ],
      [
        '2026-12-24T10:00:00Z',
        'game_end',
        'teammates',
        42,
        8,
        10,
        true,
        'win',
        55,
        false,
        false,
        '',
        'vis-1',
      ],
    ]);
    sandbox.runDailyBenchmarkRollup();
    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');
    assert.ok(benchSheet);

    // 1. Out-of-range puzzleNum (> 100000) and malformed strings rejected with 0 sheet reads & 0 cache writes
    cacheStore.clear();
    const readsBeforeBad = benchSheet.getReadCount();
    const invalidNums = ['100001', '999900', '-5', '101abc', '1.5', ''];
    for (const badNum of invalidNums) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: badNum,
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error', `Expected error for puzzleNum=${badNum}`);
      assert.strictEqual(res.message, 'Invalid puzzleNum');
    }
    for (let i = 0; i < 70; i++) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: String(999900 + i),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error');
      assert.strictEqual(res.message, 'Invalid puzzleNum');
    }
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeBad,
      'Out-of-range puzzleNum requests must perform zero sheet reads'
    );
    assert.strictEqual(
      cacheStore.size,
      0,
      'Out-of-range puzzleNum requests must perform zero cache writes'
    );

    // 2. Boundary puzzleNum === 100000 is accepted
    const resBoundary = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'teammates',
            puzzleNum: '100000',
            participantId: 'p_boundary',
          },
        })
        .getContent()
    );
    assert.strictEqual(resBoundary.status, 'success');
    assert.strictEqual(resBoundary.puzzleNum, 100000);

    // 3. Burst of valid cache-miss requests exceeding per-minute cap (60/min) is rate-limited
    const readsBeforeBurst = benchSheet.getReadCount();
    let rateLimitedCount = 0;
    for (let i = 1; i <= 70; i++) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: String(1000 + i),
              participantId: 'p_burst_bench',
            },
          })
          .getContent()
      );
      if (i <= 60) {
        assert.strictEqual(res.status, 'success', `Request ${i} should succeed within cap`);
      } else {
        assert.strictEqual(res.status, 'rate_limited', `Request ${i} should be rate_limited`);
        assert.strictEqual(res.scope, 'participant');
        assert.ok(res.retryAfterSec >= 1);
        rateLimitedCount += 1;
      }
    }
    assert.strictEqual(rateLimitedCount, 10);
    assert.strictEqual(
      benchSheet.getReadCount() - readsBeforeBurst,
      60,
      'Rate limiter must stop Daily_Puzzle_Benchmarks sheet reads after per-minute cap'
    );

    // 4. Global minute cap (600/min) blocks fresh participant without reading sheet
    const readsBeforeGlobal = benchSheet.getReadCount();
    const minuteBucket = Math.floor(Date.now() / 60000);
    cacheStore.set(`oc_rl_v1_g_get_daily_benchmarks_${minuteBucket}`, { val: '600', ttl: 120 });
    const resGlobal = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'teammates',
            puzzleNum: '500',
            participantId: 'p_fresh_global',
          },
        })
        .getContent()
    );
    assert.strictEqual(resGlobal.status, 'rate_limited');
    assert.strictEqual(resGlobal.scope, 'global');
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeGlobal,
      'Global rate limit must block before reading Daily_Puzzle_Benchmarks sheet'
    );

    // 5. CacheService outage fails closed on get_daily_benchmarks with zero sheet reads
    const readsBeforeErr = benchSheet.getReadCount();
    sandbox.CacheService.getScriptCache = () => {
      throw new Error('CacheService outage');
    };
    const resCacheErr = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'teammates',
            puzzleNum: '42',
            participantId: 'p_cache_err',
          },
        })
        .getContent()
    );
    assert.strictEqual(resCacheErr.status, 'rate_limited');
    assert.strictEqual(resCacheErr.scope, 'error');
    assert.strictEqual(resCacheErr.retryAfterSec, 60);
    assert.strictEqual(benchSheet.getReadCount(), readsBeforeErr);
  }
  console.log(
    '✓ 1b. GAS puzzleNum upper bound, get_daily_benchmarks rate limiting, and fail-closed guards passed'
  );

  // ── Test 2: Client percentile math (standard + club_connect + edge cases) ──
  {
    const { pathToFileURL } = require('url');
    const lazyUtils = await import(
      pathToFileURL(path.join(ROOT, 'src/footy-ui/js/lazy-utils.js')).href
    );
    const fn = lazyUtils.computeScorePercentile;
    assert.strictEqual(typeof fn, 'function');

    const hist = { 6: 36, 5: 30, 4: 20, 3: 10, 0: 4 };
    assert.strictEqual(fn(6, hist, { gameId: 'passport_fc', maxScore: 6 }), 18);
    assert.strictEqual(fn(5, hist, { gameId: 'passport_fc', maxScore: 6 }), 51);
    assert.strictEqual(fn(0, hist, { gameId: 'passport_fc', maxScore: 6 }), 98);

    // club_connect: lower non-zero clue count is better; 0 is loss
    const ccHist = { 1: 10, 2: 20, 3: 30, 4: 20, 5: 10, 0: 10 };
    assert.strictEqual(fn(1, ccHist, { gameId: 'club_connect', maxScore: 5 }), 5);
    assert.strictEqual(fn(5, ccHist, { gameId: 'club_connect', maxScore: 5 }), 85);
    assert.strictEqual(fn(0, ccHist, { gameId: 'club_connect', maxScore: 5 }), 95);

    // Edge cases
    assert.strictEqual(fn(NaN, hist), null);
    assert.strictEqual(fn(5, {}), null);
  }
  console.log('✓ 2. Client percentile math passed (standard modes, club_connect, and edge cases)');

  // ── Test 3: Client sessionStorage 5-min TTL cache, offline & network failure silence ──
  {
    let fetchCount = 0;
    const mockBench = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 412,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 148, 5: 132, 4: 68, 3: 32, 0: 32 },
    };
    const { sandbox, sessionStore, consoleErrors, nav, elementsById } = createBrowserHarness({
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          fetchCount += 1;
          return Promise.resolve({ ok: true, json: () => Promise.resolve(mockBench) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    const modal = new sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1);
    assert.ok(sessionStore.has('footy_daily_bench_v1_passport_fc|101'));

    // Second modal open hits sessionStorage cache -> 0 additional benchmark network calls
    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1, 'Second open within 5 min must reuse sessionStorage cache');

    // Offline on uncached puzzle skips fetch silently with 0 console errors
    nav.onLine = false;
    modal.show({
      isRestore: true,
      gameId: 'top_transfers',
      puzzleNum: 50,
      won: true,
      score: 8,
      maxScore: 10,
      streak: 2,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1);
    assert.ok(elementsById.get('modal-community-benchmark').classList.contains('hidden'));
    assert.strictEqual(consoleErrors.length, 0);
  }
  console.log('✓ 3. Client sessionStorage 5-minute cache and offline silence passed');

  // ── Test 4: FootyModal & FootyStats EN + ES rendering (ready, low-sample, network error) ──
  {
    const readyPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 412,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 148, 5: 132, 4: 68, 3: 32, 0: 32 },
    };
    const lowPayload = {
      status: 'success',
      ready: false,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 7,
      minSample: 20,
    };

    // 4a. English ready state in FootyModal & FootyStats
    const enH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: () => Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) }),
    });
    const today = new Date().toISOString().slice(0, 10);
    enH.localStore.set(
      'footy_v2_passport_fc',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 101,
        history: { 101: { won: true, outcome: 'win', score: 6, maxScore: 6, date: today } },
      })
    );
    const modal = new enH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const modalBenchEl = enH.elementsById.get('modal-community-benchmark');
    assert.ok(modalBenchEl && !modalBenchEl.classList.contains('hidden'));
    assert.ok(modalBenchEl.innerHTML.includes("Today's Community"));
    assert.ok(modalBenchEl.innerHTML.includes('68%'));
    assert.ok(modalBenchEl.innerHTML.includes('4.6/6'));
    assert.ok(modalBenchEl.innerHTML.includes('Top 18%'));

    enH.sandbox.FootyUI.openStatsModal('passport_fc');
    await new Promise((r) => setTimeout(r, 20));
    const statsBenchEl = enH.elementsById.get('stats-community-benchmark');
    assert.ok(statsBenchEl && !statsBenchEl.classList.contains('hidden'));
    assert.ok(statsBenchEl.innerHTML.includes('68%'));
    assert.ok(statsBenchEl.innerHTML.includes('4.6/6'));
    assert.ok(statsBenchEl.innerHTML.includes('Top 18%'));
    const legendEl = enH.elementsById.get('stats-community-avg-legend');
    assert.ok(legendEl && !legendEl.classList.contains('hidden'));
    assert.strictEqual(enH.consoleErrors.length, 0);

    // 4b. Spanish low-sample fallback in FootyModal
    const esH = createBrowserHarness({
      pathname: '/es/games/passport_fc.html',
      lang: 'es',
      fetchImpl: () => Promise.resolve({ ok: true, json: () => Promise.resolve(lowPayload) }),
    });
    const esModal = new esH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    esModal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const esBenchEl = esH.elementsById.get('modal-community-benchmark');
    assert.ok(esBenchEl && !esBenchEl.classList.contains('hidden'));
    assert.ok(esBenchEl.innerHTML.includes('Comunidad de Hoy'));
    assert.ok(esBenchEl.innerHTML.includes('20 partidas'));

    // 4c. Network failure hides cleanly with zero console errors
    const errH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: () => Promise.reject(new Error('timeout')),
    });
    const errModal = new errH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    errModal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const errBenchEl = errH.elementsById.get('modal-community-benchmark');
    assert.ok(errBenchEl && errBenchEl.classList.contains('hidden'));
    assert.strictEqual(errH.consoleErrors.length, 0);

    // 4d. Archive routes (_dN.html / _pN.html) gate fetchDailyBenchmark in FootyStats
    let archiveFetchCount = 0;
    const archH = createBrowserHarness({
      pathname: '/games/top_transfers_d1.html',
      lang: 'en',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) archiveFetchCount += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
      },
    });
    archH.sandbox.FootyUI.openStatsModal('top_transfers');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(
      archiveFetchCount,
      0,
      'openStatsModal on archive route must fire zero get_daily_benchmarks requests'
    );
    const archBenchEl = archH.elementsById.get('stats-community-benchmark');
    assert.ok(archBenchEl && archBenchEl.classList.contains('hidden'));
    assert.strictEqual(archH.consoleErrors.length, 0);
  }
  console.log(
    '✓ 4. FootyModal & FootyStats EN/ES rendering, low-sample fallback, and silent network failure passed'
  );

  // ── Test 5: Benchmark render/fetch-error telemetry & Back-in-Time suppression ──
  {
    const readyPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      sampleCount: 120,
      winRate: 72,
      avgScore: 4.8,
      maxScore: 6,
      scoreHistogram: { 6: 40, 5: 40, 4: 20, 3: 20 },
    };
    const lowPayload = {
      status: 'success',
      ready: false,
      gameId: 'passport_fc',
      puzzleNum: 106,
      sampleCount: 5,
      minSample: 20,
    };

    const makeTelemetryHarness = ({
      pathname = '/games/passport_fc.html',
      lang = 'en',
      fetchImpl,
    }) => {
      const events = [];
      const h = createBrowserHarness({ pathname, lang, fetchImpl });
      h.localStore.set('playmaker_cookie_consent', 'granted');
      h.sandbox.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') events.push({ eventName, params });
      };
      return { ...h, events };
    };

    // 5a. Post-game render (network) -> Stats modal render (cache_hit)
    const hReady = makeTelemetryHarness({
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
      },
    });
    const today = new Date().toISOString().slice(0, 10);
    hReady.localStore.set(
      'footy_v2_passport_fc',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 105,
        history: { 105: { won: true, outcome: 'win', score: 6, maxScore: 6, date: today } },
      })
    );
    const mReady = new hReady.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mReady.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    const pgRender = hReady.events.find(
      (e) => e.eventName === 'community_benchmark_render' && e.params.surface === 'post_game_modal'
    );
    assert.ok(pgRender, 'Expected community_benchmark_render for post_game_modal');
    assert.strictEqual(pgRender.params.reason, 'ready');
    assert.strictEqual(pgRender.params.method, 'network');
    assert.strictEqual(pgRender.params.locale, 'en');

    hReady.sandbox.FootyUI.openStatsModal('passport_fc');
    await new Promise((r) => setTimeout(r, 25));
    const statsRender = hReady.events.find(
      (e) => e.eventName === 'community_benchmark_render' && e.params.surface === 'stats_modal'
    );
    assert.ok(statsRender, 'Expected community_benchmark_render for stats_modal');
    assert.strictEqual(statsRender.params.reason, 'ready');
    assert.strictEqual(statsRender.params.method, 'cache_hit');
    assert.strictEqual(statsRender.params.locale, 'en');

    // 5b. Low-sample render in ES
    const hLow = makeTelemetryHarness({
      pathname: '/es/games/passport_fc.html',
      lang: 'es',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(lowPayload) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
      },
    });
    const mLow = new hLow.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mLow.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 106,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    const lowRender = hLow.events.find((e) => e.eventName === 'community_benchmark_render');
    assert.ok(lowRender, 'Expected low_sample community_benchmark_render');
    assert.strictEqual(lowRender.params.surface, 'post_game_modal');
    assert.strictEqual(lowRender.params.reason, 'low_sample');
    assert.strictEqual(lowRender.params.locale, 'es');

    // 5c. Fetch errors: http_error, invalid_payload, network_error, timeout
    const errCases = [
      {
        expected: 'http_error',
        fetchImpl: () => Promise.resolve({ ok: false, status: 500 }),
      },
      {
        expected: 'invalid_payload',
        fetchImpl: () =>
          Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'error' }) }),
      },
      {
        expected: 'network_error',
        fetchImpl: () => Promise.reject(new Error('network down')),
      },
      {
        expected: 'timeout',
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener?.('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          }),
        timeoutMs: 15,
      },
    ];
    for (let i = 0; i < errCases.length; i++) {
      const tc = errCases[i];
      const hErr = makeTelemetryHarness({
        fetchImpl: (url, init) => {
          if (String(url).includes('action=get_daily_benchmarks')) {
            return tc.fetchImpl(url, init);
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
        },
      });
      if (tc.timeoutMs) {
        hErr.sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms === 4500 ? tc.timeoutMs : ms);
      }
      const mErr = new hErr.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      mErr.show({
        isRestore: true,
        gameId: 'passport_fc',
        puzzleNum: 200 + i,
        won: true,
        score: 6,
        maxScore: 6,
        streak: 1,
      });
      await new Promise((r) => setTimeout(r, 40));
      const errEv = hErr.events.find((e) => e.eventName === 'community_benchmark_fetch_error');
      assert.ok(errEv, `Expected community_benchmark_fetch_error for ${tc.expected}`);
      assert.strictEqual(errEv.params.reason, tc.expected);
      assert.strictEqual(errEv.params.surface, 'post_game_modal');
      assert.ok(
        hErr.elementsById.get('modal-community-benchmark').classList.contains('hidden'),
        `${tc.expected} must keep benchmark card hidden`
      );
      assert.strictEqual(hErr.consoleErrors.length, 0);
    }

    // 5d. opts.isBackInTime suppresses post-game community benchmarks on daily route
    let bitBenchFetches = 0;
    const hBit = makeTelemetryHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) bitBenchFetches += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
      },
    });
    const mBit = new hBit.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mBit.show({
      isRestore: true,
      isBackInTime: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      bitBenchFetches,
      0,
      'opts.isBackInTime must suppress post-game community benchmark fetch'
    );
    assert.ok(
      hBit.elementsById.get('modal-community-benchmark').classList.contains('hidden'),
      'opts.isBackInTime must keep #modal-community-benchmark hidden'
    );
  }
  console.log(
    '✓ 5. Community benchmark render/fetch-error telemetry & Back-in-Time suppression passed'
  );
  console.log('✅ All Daily Community Benchmarks tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
