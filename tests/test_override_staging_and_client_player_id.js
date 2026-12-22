'use strict';

/**
 * tests/test_override_staging_and_client_player_id.js
 *
 * Verifies:
 * 1. GAS ensurePuzzleOverridesHeaders bumps to v2, detects missing columns 13-21 even when a
 *    stale v1 cache entry exists, and caches the full 21-column normalized header map.
 * 2. GAS handleVarCheck writes header-mapped rows and applies Status dropdown validation to
 *    the dynamic Status column even when sheet columns are reordered.
 * 3. Concurrent handleVarCheck calls for the same player write exactly one row under LockService,
 *    and cache invalidation clears OVERRIDE_KEYS_CACHE_KEY.
 * 4. Client engines (top_transfers, top_scorers, anyone_but, this_and_that) send canonical
 *    player_id (and puzzleId for anyone_but) in FootyUI.showFeedback.
 * 5. top_transfers preserves player_id in parseVarApproval and parseCloudOverride.
 * 6. this_and_that requests accepted: true (not verified=true), updates validPlayerIds on VAR
 *    approvals and cloud overrides, and checks guessedPlayers by canonical ID in endGame & rarity.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const validations = [];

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
      setDataValidation(rule) {
        validations.push({ row: startRow, col: startCol, rule });
        return this;
      },
    };
  }

  return {
    _rows: rows,
    _validations: validations,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => rows.push([...row]),
    getDataRange: () => ({ getValues: () => rows.map((r) => [...r]) }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function createMockCache(initialEntries = {}) {
  const store = new Map(Object.entries(initialEntries));
  const ttls = new Map();
  return {
    store,
    ttls,
    get: (k) => (store.has(k) ? store.get(k) : null),
    getAll: (keys) => {
      const out = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    put: (k, v, ttl) => {
      store.set(k, String(v));
      ttls.set(k, ttl);
    },
    putAll: (entries, ttl) => {
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, String(v));
        ttls.set(k, ttl);
      }
    },
    remove: (k) => store.delete(k),
    removeAll: (keys) => keys.forEach((k) => store.delete(k)),
  };
}

function loadGasSandbox({
  sheets = {},
  cache = createMockCache(),
  lockFactory = null,
  geminiVerdict = null,
  adminToken = 'secret-admin-token',
} = {}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const props = new Map([
    ['GEMINI_API_KEY', 'test-gemini-key'],
    ['ADMIN_API_TOKEN', adminToken],
  ]);

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const makeGeminiResp = (obj) => ({
    getResponseCode: () => 200,
    getContentText: () =>
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }],
      }),
  });

  const defaultLock = {
    tryLock: () => true,
    releaseLock: () => {},
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => cache },
    LockService: {
      getScriptLock: () => defaultLock,
      getDocumentLock: () => (lockFactory ? lockFactory() : defaultLock),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : ''),
        getProperties: () => Object.fromEntries(props.entries()),
        setProperty: (k, v) => props.set(k, String(v)),
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      newDataValidation: () => ({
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
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        getContent: () => txt,
        setMimeType() {
          return this;
        },
      }),
    },
    HtmlService: { createHtmlOutput: (h) => ({ getContent: () => h }) },
    UrlFetchApp: {
      fetch: () =>
        makeGeminiResp(
          typeof geminiVerdict === 'function'
            ? geminiVerdict()
            : geminiVerdict || {
                accepted: true,
                reason: 'Confirmed career record.',
                stat: '20 goals',
                goals: 20,
                club: 'Arsenal',
                nationality: 'France',
              }
        ),
    },
    Date,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
  };

  vm.runInNewContext(gasCode, sandbox);
  return { sandbox, sheets, cache };
}

function makeDomEl(id = '') {
  const classes = new Set();
  const children = [];
  const el = {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    dataset: {},
    children,
    style: { display: '', setProperty: () => {} },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: () => {},
    },
    appendChild: (child) => {
      children.push(child);
      return child;
    },
    insertBefore: (child) => {
      children.unshift(child);
      return child;
    },
    querySelector: () => makeDomEl(),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    removeAttribute: () => {},
    focus: () => {},
  };
  return el;
}

function createClientSandbox({ globals = {}, extraFootyUI = {} } = {}) {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = makeDomEl(id);
    return elements[id];
  };
  const domListeners = [];
  const feedbackCalls = [];
  const localStore = {};
  const sessionStore = {};

  const footyI18nCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const footyPermalinkCode = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-permalink.js'),
    'utf8'
  );
  const footyEngineKitCode = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'),
    'utf8'
  );
  const footyTop10Code = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'),
    'utf8'
  );

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: makeDomEl('body'),
      scripts: [],
      getElementById: getEl,
      createElement: (tag) => makeDomEl(`dyn_${tag}_${Math.random().toString(36).slice(2)}`),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      createDocumentFragment: () => makeDomEl('frag'),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (ev, fn) => {
        if (ev === 'DOMContentLoaded' && typeof fn === 'function') domListeners.push(fn);
      },
      removeEventListener: () => {},
    },
    window: {
      location: {
        href: 'https://playmaker.best/games/test.html',
        pathname: '/games/test.html',
        hostname: 'playmaker.best',
        search: '',
      },
      open: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    },
    location: {
      href: 'https://playmaker.best/games/test.html',
      pathname: '/games/test.html',
      hostname: 'playmaker.best',
      search: '',
    },
    localStorage: {
      getItem: (k) => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
    },
    navigator: { userAgent: 'node-test' },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    ...globals,
  };
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.sessionStorage = sandbox.sessionStorage;
  sandbox.window.document = sandbox.document;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(footyI18nCode, sandbox);
  sandbox.FootyI18n = sandbox.window.FootyI18n;
  vm.runInContext(footyUiCode, sandbox);
  vm.runInContext(footyPermalinkCode, sandbox);
  vm.runInContext(footyEngineKitCode, sandbox);
  vm.runInContext(footyTop10Code, sandbox);
  sandbox.FootyUI = sandbox.window.FootyUI;
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;
  sandbox.FootyTop10 = sandbox.window.FootyTop10;

  sandbox.FootyUI.showFeedback = (opts) => {
    feedbackCalls.push(opts);
  };
  sandbox.FootyUI.trackGuess = () => {};
  sandbox.FootyUI.trackHint = () => {};
  sandbox.FootyUI.toast = () => {};
  Object.assign(sandbox.FootyUI, extraFootyUI);

  return { sandbox, feedbackCalls, domListeners, getEl, localStore };
}

async function runTests() {
  console.log('=== Testing Hardened Override Staging & Client Canonical player_id ===');

  // 1. Stale v1 cache does not mask missing columns 13-21; v2 caches full header map
  {
    const legacy12Headers = [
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
    const sheet = createMockSheet([legacy12Headers]);
    const cache = createMockCache({
      sheet_headers_v1_puzzle_overrides: '11',
    });
    const { sandbox } = loadGasSandbox({ sheets: { 'Puzzle Overrides': sheet }, cache });

    const statusIdx = sandbox.ensurePuzzleOverridesHeaders(sheet);
    assert.strictEqual(statusIdx, 11);
    assert.strictEqual(sheet._rows[0].length, 21, 'Must append missing columns 13-21');
    assert.strictEqual(sheet._rows[0][12], 'Puzzle ID');
    assert.strictEqual(sheet._rows[0][19], 'Player ID');
    assert.strictEqual(sheet._rows[0][20], 'Applied Date');

    const cachedV2 = JSON.parse(cache.get('sheet_headers_v2_puzzle_overrides'));
    assert.strictEqual(typeof cachedV2, 'object');
    assert.strictEqual(cachedV2['status'], 11);
    assert.strictEqual(cachedV2['player id'], 19);
    assert.strictEqual(cachedV2['applied date'], 20);
    assert.strictEqual(Object.keys(cachedV2).length, 21);
    console.log(
      '  ✓ ensurePuzzleOverridesHeaders detects missing columns 13-21 despite stale v1 cache and caches full v2 header map'
    );
  }

  // 2. Reordered columns write header-mapped rows & validate dynamic Status column
  {
    const reorderedHeaders = [
      'Player ID',
      'Status',
      'Applied Date',
      'Game ID',
      'Puzzle ID',
      'Player Name',
      'Timestamp',
      'Puzzle Number',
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
    ];
    const sheet = createMockSheet([reorderedHeaders]);
    const { sandbox } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': sheet },
      geminiVerdict: {
        accepted: true,
        reason: 'Confirmed transfer for Real Madrid.',
        stat: '€100M',
        fee_amount: 100000000,
        year: '2019',
        from_club: 'Chelsea',
        to_club: 'Real Madrid',
        nationality: 'Belgium',
      },
    });

    const res = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleNum: 10,
              puzzleId: '10',
              theme: 'Real Madrid',
              guess: 'Eden Hazard',
              player_id: '50202',
              context: 'Club mode. Cutoff €30M',
              visitorId: 'v-reorder',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res.accepted, true);
    assert.strictEqual(sheet._rows.length, 2);
    const written = sheet._rows[1];
    assert.strictEqual(written[0], '50202', 'Player ID must map to column 1 (idx 0)');
    assert.strictEqual(written[1], 'Pending', 'Status must map to column 2 (idx 1)');
    assert.strictEqual(written[2], '', 'Applied Date must map to column 3 (idx 2)');
    assert.strictEqual(written[3], 'top_transfers', 'Game ID must map to column 4 (idx 3)');
    assert.strictEqual(written[4], '10', 'Puzzle ID must map to column 5 (idx 4)');
    assert.strictEqual(written[5], 'Eden Hazard', 'Player Name must map to column 6 (idx 5)');

    assert.strictEqual(sheet._validations.length, 1);
    assert.strictEqual(
      sheet._validations[0].col,
      2,
      'Status dropdown validation must target dynamic Status column (2), not hardcoded 12'
    );
    console.log(
      '  ✓ handleVarCheck writes header-mapped rows and applies Status validation dynamically on reordered sheets'
    );
  }

  // 3. Concurrent handleVarCheck calls under LockService write exactly one row + cache invalidation
  {
    const sheet = createMockSheet([]);
    const cache = createMockCache();
    let lockHeld = false;
    let tryLockCalls = 0;
    let releaseLockCalls = 0;
    const lockFactory = () => ({
      tryLock: () => {
        tryLockCalls++;
        if (lockHeld) return false;
        lockHeld = true;
        return true;
      },
      releaseLock: () => {
        releaseLockCalls++;
        lockHeld = false;
      },
    });

    const { sandbox } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': sheet },
      cache,
      lockFactory,
      geminiVerdict: {
        accepted: true,
        reason: 'Verified goal tally.',
        goals: 22,
        club: 'Arsenal',
        nationality: 'France',
      },
    });

    // Simulate call 1 acquiring lock and writing row
    const payload1 = {
      type: 'var_check',
      gameId: 'top_scorers',
      puzzleNum: 4,
      puzzleId: '4',
      theme: 'Arsenal',
      guess: 'Thierry Henry',
      player_id: '3207',
      context: 'Cutoff 10 goals (call 1)',
      visitorId: 'v-c1',
    };
    sandbox.doPost({ postData: { contents: JSON.stringify(payload1) } });
    assert.strictEqual(sheet._rows.length, 2, 'First call writes header + 1 override row');
    assert(tryLockCalls >= 1 && releaseLockCalls >= 1, 'LockService must be acquired and released');
    assert.strictEqual(cache.ttls.get('override_keys_v1'), 300, 'Dedup cache TTL must be short');

    // Simulate concurrent call 2 while lock is held (tryLock returns false)
    lockHeld = true;
    const payload2 = {
      ...payload1,
      context: 'Cutoff 10 goals (call 2 while locked)',
      visitorId: 'v-c2',
    };
    sandbox.doPost({ postData: { contents: JSON.stringify(payload2) } });
    assert.strictEqual(
      sheet._rows.length,
      2,
      'Contended call that fails tryLock must NOT append a duplicate row'
    );

    // Release lock and simulate call 3 after lock release -> dedup prevents duplicate row
    lockHeld = false;
    const payload3 = {
      ...payload1,
      context: 'Cutoff 10 goals (call 3 after release)',
      visitorId: 'v-c3',
    };
    sandbox.doPost({ postData: { contents: JSON.stringify(payload3) } });
    assert.strictEqual(
      sheet._rows.length,
      2,
      'Post-lock call for same player must deduplicate and write exactly 1 row total'
    );

    // Row mutation via handleMarkOverrideApplied must invalidate OVERRIDE_KEYS_CACHE_KEY
    assert(cache.get('override_keys_v1') !== null, 'override_keys_v1 should be populated');
    sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'mark_override_applied',
          adminToken: 'secret-admin-token',
          rowIndex: 2,
          gameId: 'top_scorers',
          puzzleId: '4',
          player_name: 'Thierry Henry',
        }),
      },
    });
    assert.strictEqual(
      cache.get('override_keys_v1'),
      null,
      'handleMarkOverrideApplied must invalidate override_keys_v1'
    );
    console.log(
      '  ✓ Concurrent handleVarCheck calls write exactly one row under LockService and row changes invalidate dedup cache'
    );
  }

  // 4. top_transfers sends player_id in FootyUI.showFeedback & preserves player_id in parseVarApproval / parseCloudOverride
  {
    const transferGame = {
      mode: 'club',
      name: 'Real Madrid',
      transfers: [
        {
          player_id: 100,
          player_name: 'Gareth Bale',
          from_club_name: 'Tottenham',
          to_club_name: 'Real Madrid',
          transfer_fee: '101000000',
          transfer_date: '2013-09-01',
        },
        {
          player_id: 101,
          player_name: 'Jude Bellingham',
          from_club_name: 'Borussia Dortmund',
          to_club_name: 'Real Madrid',
          transfer_fee: '103000000',
          transfer_date: '2023-07-01',
        },
      ],
    };
    const hazardPlayer = {
      player_id: 50202,
      Name: 'Eden Hazard',
      Nationality: 'Belgium',
      Position: 'Attack',
    };
    let capturedCloudCb = null;
    const { sandbox, feedbackCalls, domListeners } = createClientSandbox({
      globals: {
        DAILY_TRANSFER_GAME: transferGame,
        ALL_PLAYERS: [hazardPlayer],
        PUZZLE_NUMBER: 10,
        PUZZLE_ID: '10',
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
      },
      extraFootyUI: {
        syncPuzzleOverrides: (_gid, _pid, cb) => {
          capturedCloudCb = cb;
        },
      },
    });
    const ttCode = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'engines', 'top_transfers.js'),
      'utf8'
    );
    vm.runInContext(ttCode, sandbox);
    domListeners.forEach((fn) => fn());

    const input = sandbox.document.getElementById('guess-input');
    input.value = 'Eden Hazard';
    const { dropdown } = sandbox.window.__footyTop10Instance.getControls();
    dropdown.getSelected = () => hazardPlayer;
    await sandbox.window.__footyTop10Instance.submitGuess();

    assert.strictEqual(feedbackCalls.length, 1);
    assert.strictEqual(
      feedbackCalls[0].player_id,
      50202,
      'top_transfers must pass canonical player_id to FootyUI.showFeedback'
    );

    // Trigger VAR approval callback -> record must preserve player_id
    const accepted = feedbackCalls[0].onVarAccepted({
      accepted: true,
      fee_amount: 115000000,
      year: '2019',
      from_club: 'Chelsea',
      to_club: 'Real Madrid',
      reason: 'Signed by Real Madrid from Chelsea in 2019 for €115M.',
    });
    assert.strictEqual(accepted, true);
    const itemsAfterVar = transferGame.transfers;
    const hazardRow = itemsAfterVar.find((r) => r.player_name === 'Eden Hazard');
    assert(hazardRow, 'Approved VAR transfer must be inserted');
    assert.strictEqual(
      hazardRow.player_id,
      50202,
      'top_transfers parseVarApproval must preserve player_id'
    );

    // Trigger cloud override -> record must preserve ov.player_id
    assert(typeof capturedCloudCb === 'function');
    capturedCloudCb([
      {
        player_name: 'Cristiano Ronaldo',
        player_id: '8198',
        fee_amount: 120000000,
        year: '2009',
        from_club: 'Manchester United',
        to_club: 'Real Madrid',
        reason: 'Cloud override test',
      },
    ]);
    const itemsAfterCloud = transferGame.transfers;
    const ronaldoRow = itemsAfterCloud.find((r) => r.player_name === 'Cristiano Ronaldo');
    assert(ronaldoRow, 'Cloud override transfer must be inserted');
    assert.strictEqual(
      ronaldoRow.player_id,
      '8198',
      'top_transfers parseCloudOverride must preserve player_id'
    );
    console.log(
      '  ✓ top_transfers passes player_id to FootyUI.showFeedback and preserves it in parseVarApproval & parseCloudOverride'
    );
  }

  // 5. top_scorers passes canonical player_id in FootyUI.showFeedback
  {
    const scorersGame = {
      name: 'Premier League 2024/25',
      scorers: [
        {
          player_id: 148455,
          player_name: 'Mohamed Salah',
          club_name: 'Liverpool',
          goals: 29,
          appearances: 38,
          nationality: 'Egypt',
        },
      ],
    };
    const henryPlayer = {
      player_id: 3207,
      Name: 'Thierry Henry',
      Nationality: 'France',
      Position: 'Attack',
    };
    const { sandbox, feedbackCalls, domListeners } = createClientSandbox({
      globals: {
        DAILY_SCORERS_GAME: scorersGame,
        ALL_PLAYERS: [henryPlayer],
        PUZZLE_NUMBER: 12,
        PUZZLE_ID: '12',
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
      },
      extraFootyUI: { syncPuzzleOverrides: null },
    });
    const tsCode = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'engines', 'top_scorers.js'),
      'utf8'
    );
    vm.runInContext(tsCode, sandbox);
    domListeners.forEach((fn) => fn());

    const input = sandbox.document.getElementById('guess-input');
    input.value = 'Thierry Henry';
    const { dropdown } = sandbox.window.__footyTop10Instance.getControls();
    dropdown.getSelected = () => henryPlayer;
    await sandbox.window.__footyTop10Instance.submitGuess();

    assert.strictEqual(feedbackCalls.length, 1);
    assert.strictEqual(
      feedbackCalls[0].player_id,
      3207,
      'top_scorers must pass canonical player_id to FootyUI.showFeedback'
    );
    console.log('  ✓ top_scorers passes canonical player_id to FootyUI.showFeedback');
  }

  // 6. anyone_but passes canonical player_id and puzzleId in FootyUI.showFeedback
  {
    const abGame = {
      excluded_player: 'Lionel Messi',
      excluded_player_id: 28003,
      tables: [
        { label: 'Played for Barcelona', answers: ['Xavi'], answer_player_ids: [7607] },
        { label: 'Played for PSG', answers: ['Neymar'], answer_player_ids: [68290] },
        { label: 'World Cup Winner', answers: ['Angel Di Maria'], answer_player_ids: [45320] },
      ],
    };
    const wrongPlayer = {
      player_id: 50202,
      Name: 'Eden Hazard',
      Nationality: 'Belgium',
      Position: 'Attack',
    };
    const { sandbox, feedbackCalls, domListeners } = createClientSandbox({
      globals: {
        DAILY_ANYONEBUT_GAME: abGame,
        ALL_PLAYERS: [wrongPlayer],
        PUZZLE_NUMBER: 7,
        PUZZLE_ID: 107,
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
      },
      extraFootyUI: { syncPuzzleOverrides: null },
    });
    const abCode = fs.readFileSync(path.join(REPO_ROOT, 'src', 'engines', 'anyone_but.js'), 'utf8');
    const instrumentedAb = abCode.replace(
      "document.getElementById('submit-btn').addEventListener('click', submitGuess);",
      "document.getElementById('submit-btn').addEventListener('click', submitGuess); window.__abSubmitGuess = submitGuess; window.__abDropdown = dropdown;"
    );
    vm.runInContext(instrumentedAb, sandbox);
    domListeners.forEach((fn) => fn());

    const input = sandbox.document.getElementById('guess-input');
    input.value = 'Eden Hazard';
    sandbox.window.__abDropdown.getSelected = () => wrongPlayer;
    await sandbox.window.__abSubmitGuess();

    assert.strictEqual(feedbackCalls.length, 1);
    assert.strictEqual(
      feedbackCalls[0].player_id,
      50202,
      'anyone_but must pass canonical player_id to FootyUI.showFeedback'
    );
    assert.strictEqual(
      feedbackCalls[0].puzzleId,
      107,
      'anyone_but must pass puzzleId to FootyUI.showFeedback'
    );
    console.log('  ✓ anyone_but passes canonical player_id and puzzleId to FootyUI.showFeedback');
  }

  // 7. this_and_that passes player_id, asks accepted: true, updates validPlayerIds, and checks guessedPlayers by canonical ID
  {
    const tatGame = {
      category: 'club_club',
      statement_a: 'Played for Barcelona',
      statement_b: 'Played for Real Madrid',
      total_answers: 2,
      answer_names: ['Luis Figo', 'Ronaldo'],
      valid_player_ids: [3446, 3140],
      answer_details: [
        { name: 'Luis Figo', player_id: 3446, nationality: 'Portugal', position: 'Attack' },
        { name: 'Ronaldo', player_id: 3140, nationality: 'Brazil', position: 'Attack' },
      ],
    };
    const figoPlayer = {
      player_id: 3446,
      Name: 'Luis Figo',
      Nationality: 'Portugal',
      Position: 'Attack',
    };
    const etooPlayer = {
      player_id: 4257,
      Name: "Samuel Eto'o",
      Nationality: 'Cameroon',
      Position: 'Attack',
    };
    let capturedCloudCb = null;
    const { sandbox, feedbackCalls, domListeners } = createClientSandbox({
      globals: {
        DAILY_THISANDTHAT_GAME: tatGame,
        ALL_PLAYERS: [figoPlayer, etooPlayer],
        PUZZLE_NUMBER: 3,
        PUZZLE_ID: '3',
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
      },
      extraFootyUI: {
        syncPuzzleOverrides: (_gid, _pid, cb) => {
          capturedCloudCb = cb;
        },
      },
    });
    const tatCode = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'engines', 'this_and_that.js'),
      'utf8'
    );
    const instrumentedTat = tatCode.replace(
      'initUI();',
      'initUI(); window.__tatHooks = { submitGuess, endGame, getDropdown: () => dropdown, getState: () => ({ validPlayerIds: validPlayerIds.slice(), validAnswerNames: validAnswerNames.slice(), guessedPlayers: Array.from(guessedPlayers), score }) };'
    );
    vm.runInContext(instrumentedTat, sandbox);
    domListeners.forEach((fn) => fn());

    // Cloud override updates validPlayerIds
    assert(typeof capturedCloudCb === 'function');
    capturedCloudCb([
      {
        player_name: 'Luis Enrique',
        player_id: '7601',
        nationality: 'Spain',
      },
    ]);
    assert.deepStrictEqual(
      sandbox.window.__tatHooks.getState().validPlayerIds,
      [3446, 3140, '7601'],
      'this_and_that cloud override must append player_id to validPlayerIds'
    );

    // Guess a valid player by canonical ID (Luis Figo = 3446)
    const input = sandbox.document.getElementById('guess-input');
    input.value = 'Luis Figo';
    sandbox.window.__tatHooks.getDropdown().getSelected = () => figoPlayer;
    await sandbox.window.__tatHooks.submitGuess();
    assert(
      sandbox.window.__tatHooks.getState().guessedPlayers.includes('3446'),
      'guessedPlayers must store canonical ID 3446'
    );

    // Wrong guess triggers FootyUI.showFeedback with player_id & accepted: true prompt
    input.value = "Samuel Eto'o";
    sandbox.window.__tatHooks.getDropdown().getSelected = () => etooPlayer;
    await sandbox.window.__tatHooks.submitGuess();
    assert.strictEqual(feedbackCalls.length, 1);
    assert.strictEqual(
      feedbackCalls[0].player_id,
      4257,
      'this_and_that must pass canonical player_id to FootyUI.showFeedback'
    );
    assert(
      feedbackCalls[0].context.includes('accepted: true'),
      'this_and_that VAR prompt must request accepted: true'
    );
    assert(
      !feedbackCalls[0].context.includes('verified=true'),
      'this_and_that VAR prompt must not request verified=true'
    );

    // Approve VAR -> validPlayerIds updated and canonical ID added to guessedPlayers
    const approved = feedbackCalls[0].onVarAccepted({
      accepted: true,
      reason: "Samuel Eto'o played for Real Madrid (1998-2000) and Barcelona (2004-2009).",
      statement_a_evidence: 'Played for Real Madrid from 1998 to 2000.',
      statement_b_evidence: 'Played for Barcelona from 2004 to 2009.',
    });
    assert.strictEqual(approved, true);
    const stateAfterVar = sandbox.window.__tatHooks.getState();
    assert.deepStrictEqual(
      stateAfterVar.validPlayerIds,
      [3446, 3140, '7601', 4257],
      'this_and_that VAR approval must append player_id to validPlayerIds'
    );
    assert(
      stateAfterVar.guessedPlayers.includes('4257'),
      'this_and_that VAR approval must add canonical player_id 4257 to guessedPlayers'
    );

    // End game: Luis Figo (idx 0, guessed by ID '3446') must NOT be overwritten with MISSED card styling
    const card0 = sandbox.document.getElementById('answer-card-0');
    assert(card0.classList.contains('correct-card-glow'), 'Figo card should have correct glow');
    sandbox.window.__tatHooks.endGame(false, true);
    assert(
      !card0.classList.contains('missed-card-glow'),
      'endGame must check guessedPlayers by canonical ID so already-guessed players are not marked MISSED'
    );
    console.log(
      '  ✓ this_and_that passes player_id, requests accepted: true, updates validPlayerIds, and checks guessedPlayers by canonical ID'
    );
  }

  // 8. GAS staging prefers frontend payload.step_number/stepNumber & payload.player_id/playerId over conflicting LLM varResult
  {
    const sheet = createMockSheet([]);
    const { sandbox } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': sheet },
      geminiVerdict: {
        accepted: true,
        reason: 'Confirmed career record for Barcelona (France).',
        step_number: 5,
        player_id: '999999',
        club: 'Barcelona',
        nationality: 'France',
      },
    });

    // 8a. Conflicting payload.step_number and payload.player_id must override varResult
    const res1 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'passport_fc',
              puzzleNum: 1,
              puzzleId: '1',
              theme: 'Barcelona',
              guess: 'Kylian Mbappé',
              step_number: 2,
              player_id: '342229',
              context: 'Step 2 (France)',
              visitorId: 'v-precedence-1',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res1.accepted, true);
    const headers = sheet._rows[0];
    const stepCol = headers.indexOf('Step Number');
    const pidCol = headers.indexOf('Player ID');
    assert(
      stepCol >= 0 && pidCol >= 0,
      'Puzzle Overrides headers must include Step Number & Player ID'
    );
    assert.strictEqual(
      sheet._rows[1][stepCol],
      2,
      'payload.step_number must override conflicting varResult.step_number'
    );
    assert.strictEqual(
      sheet._rows[1][pidCol],
      '342229',
      'payload.player_id must override conflicting varResult.player_id'
    );

    // 8b. camelCase payload.stepNumber and payload.playerId must override varResult
    const res2 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'passport_fc',
              puzzleNum: 2,
              puzzleId: '2',
              theme: 'Barcelona',
              guess: 'Thierry Henry',
              stepNumber: 3,
              playerId: 3207,
              context: 'Step 3 (France)',
              visitorId: 'v-precedence-2',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res2.accepted, true);
    assert.strictEqual(
      sheet._rows[2][stepCol],
      3,
      'payload.stepNumber must override conflicting varResult.step_number'
    );
    assert.strictEqual(
      sheet._rows[2][pidCol],
      '3207',
      'payload.playerId must override conflicting varResult.player_id'
    );

    // 8c. Empty / zero payload fields fall back cleanly to varResult.step_number and varResult.player_id
    const res3 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'passport_fc',
              puzzleNum: 3,
              puzzleId: '3',
              theme: 'Barcelona',
              guess: 'Antoine Griezmann',
              step_number: '',
              player_id: '',
              context: 'represented Barcelona and France.',
              visitorId: 'v-precedence-3',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res3.accepted, true);
    assert.strictEqual(
      sheet._rows[3][stepCol],
      5,
      'Empty payload.step_number must fall back cleanly to varResult.step_number'
    );
    assert.strictEqual(
      sheet._rows[3][pidCol],
      '999999',
      'Empty payload.player_id must fall back cleanly to varResult.player_id'
    );
    console.log(
      '  ✓ google-apps-script.js prefers payload.step_number/stepNumber and payload.player_id/playerId over conflicting varResult and falls back cleanly'
    );
  }

  console.log('\n✅ ALL OVERRIDE STAGING & CLIENT PLAYER_ID TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
