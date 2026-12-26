'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(initialRows = []) {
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
    appendRow: (row) => rows.push([...row]),
    getDataRange: () => ({ getValues: () => rows.map((r) => [...r]) }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function createMockCache() {
  const store = new Map();
  return {
    store,
    get: (k) => (store.has(k) ? store.get(k) : null),
    put: (k, v) => store.set(k, String(v)),
    remove: (k) => store.delete(k),
    removeAll: (keys) => keys.forEach((k) => store.delete(k)),
  };
}

function loadGasSandbox({
  sheets = {},
  geminiVerdict = null,
  adminToken = 'secret-admin-token',
} = {}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const mockCache = createMockCache();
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

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => mockCache },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : ''),
        setProperty: (k, v) => props.set(k, String(v)),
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
        build: () => ({}),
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
      fetchAll: (reqs) =>
        reqs.map(() =>
          makeGeminiResp(
            typeof geminiVerdict === 'function'
              ? geminiVerdict()
              : geminiVerdict || { accepted: true, reason: 'Verified' }
          )
        ),
      fetch: () =>
        makeGeminiResp(
          typeof geminiVerdict === 'function'
            ? geminiVerdict()
            : geminiVerdict || { accepted: true, reason: 'Verified' }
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
  return { sandbox, sheets, mockCache };
}

function invokeEngineSyncCallback(engineRelPath, { gameData, puzzleId, overrides }) {
  const code = fs.readFileSync(path.join(REPO_ROOT, engineRelPath), 'utf8');
  let capturedSyncCallback = null;
  let capturedSyncGameId = null;
  let capturedSyncPuzzleId = null;
  let capturedBootCallback = null;

  const normalizeStr = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const resolveOverrideSteps = (steps, ov, opts) => {
    if (!Array.isArray(steps) || !ov || typeof ov !== 'object') return [];
    let num = parseInt(ov.step_number, 10) || 0;
    if (num <= 0) {
      const m = `${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i);
      if (m) num = parseInt(m[1], 10) || 0;
    }
    if (num > 0) {
      const step = steps.find((s) => Number(s.step_number) === num) || steps[num - 1];
      return step ? [step] : [];
    }
    if (opts && opts.matchNationality && ov.nationality) {
      const nat = String(ov.nationality).trim().toLowerCase();
      if (nat) {
        return steps.filter(
          (s) => s.nationality && String(s.nationality).trim().toLowerCase() === nat
        );
      }
    }
    return [];
  };

  const upsertOverridePlayer = (pool, ov, defaults) => {
    if (!Array.isArray(pool) || !ov || !ov.player_name) return false;
    const name = ov.player_name;
    const normName = normalizeStr(name);
    if (pool.some((p) => normalizeStr(p && p.Name) === normName)) return false;
    pool.push(
      Object.assign(
        {
          player_id: ov.player_id != null && ov.player_id !== '' ? ov.player_id : null,
          Name: name,
          Nationality: ov.nationality || '',
          Position: 'Player',
        },
        defaults
      )
    );
    return true;
  };

  const makeEl = () => ({
    textContent: '',
    innerHTML: '',
    value: '',
    disabled: false,
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => true },
    addEventListener: () => {},
    appendChild: () => {},
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    setAttribute: () => {},
    getAttribute: () => null,
    focus: () => {},
  });

  const domListeners = [];
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    window: {
      location: {
        pathname: '/games/test.html',
        search: '',
        href: 'https://playmaker.best/games/test.html',
      },
      addEventListener: () => {},
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: makeEl(),
      getElementById: () => makeEl(),
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      addEventListener: (ev, fn) => {
        if (ev === 'DOMContentLoaded' && typeof fn === 'function') {
          domListeners.push(fn);
        }
      },
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    ALL_PLAYERS: [],
    PUZZLE_ID: puzzleId,
    PUZZLE_NUMBER: 1,
    FootyI18n: new Proxy(
      {
        t: (_k, fb) => (typeof fb === 'string' ? fb : ''),
        isSpanish: () => false,
        getLang: () => 'en',
        translateCountry: (c) => c || '',
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return (x) => (x !== undefined ? x : '');
        },
      }
    ),
    FootyGameBoot: {
      boot: (_opts, fn) => {
        capturedBootCallback = fn;
      },
    },
    FootyUI: new Proxy(
      {
        normalizeStr,
        resolveOverrideSteps,
        upsertOverridePlayer,
        dedupePlayers: (arr) => (Array.isArray(arr) ? arr.slice() : []),
        isPlayerMatch: (a, b) => {
          const na = typeof a === 'object' && a ? a.Name || a.name : a;
          const nb = typeof b === 'object' && b ? b.Name || b.name : b;
          return normalizeStr(na) === normalizeStr(nb);
        },
        FootyLives: function () {
          return { get: () => 5, add: () => {}, lose: () => {}, reset: () => {}, render: () => {} };
        },
        FootyWrongGuesses: function () {
          return {
            add: () => {},
            delete: () => {},
            has: () => false,
            list: () => [],
            render: () => {},
          };
        },
        FootyDropdown: function () {
          return { setData: () => {}, selectHighlightedOrTop: () => {} };
        },
        FootyModal: function () {
          return { show: () => {}, hide: () => {} };
        },
        FootyStorage: function () {
          return new Proxy(
            {
              isPlayedToday: () => false,
            },
            {
              get(target, prop) {
                if (prop in target) return target[prop];
                return () => null;
              },
            }
          );
        },
        FootyCatalog: {
          loadSeed: () => Promise.resolve([]),
          findCached: () => null,
        },
        todayStr: () => '2026-12-19',
        bootGamePermalink: (_opts, fn) => {
          capturedBootCallback = fn;
        },
        syncPuzzleOverrides: (gid, pid, cb) => {
          capturedSyncGameId = gid;
          capturedSyncPuzzleId = pid;
          capturedSyncCallback = cb;
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => {};
        },
      }
    ),
  };

  const ctx = vm.createContext(sandbox);
  sandbox.window = sandbox;
  const footyEngineKitCode = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'),
    'utf8'
  );
  vm.runInContext(footyEngineKitCode, ctx);
  ctx.FootyEngineKit = ctx.window.FootyEngineKit;
  vm.runInContext(code, ctx);
  assert(
    typeof capturedBootCallback === 'function',
    `${engineRelPath} must register FootyGameBoot`
  );

  capturedBootCallback({
    gameData,
    puzzleNum: 1,
    puzzleId,
    isBackInTime: false,
    dayOffset: 0,
  });
  for (const fn of domListeners) fn();

  assert(
    typeof capturedSyncCallback === 'function',
    `${engineRelPath} must register FootyUI.syncPuzzleOverrides callback`
  );
  const expectedKey = String(capturedSyncPuzzleId || '').trim();
  const scopedOverrides = (overrides || []).filter(
    (ov) => !ov || !ov.puzzleId || !expectedKey || String(ov.puzzleId).trim() === expectedKey
  );
  capturedSyncCallback(scopedOverrides);
  return { capturedSyncGameId, capturedSyncPuzzleId };
}

async function runTests() {
  console.log('=== Testing Override Schema (21 cols), Scoping, Dedup, Admin Sync & Engines ===');

  // 1. handleVarCheck writes all 21 columns & get_overrides returns all 8 structured fields + puzzleId
  {
    const { sandbox, sheets } = loadGasSandbox({
      geminiVerdict: {
        accepted: true,
        reason: 'Confirmed for Table 1 and Table 3',
        stat: '18 goals (31 apps)',
        fee_amount: 42000000,
        year: '2022',
        from_club: 'Benfica',
        to_club: 'Liverpool',
        goals: 18,
        club: 'Liverpool',
        appearances: '31',
        nationality: 'Uruguay',
        table_number: 1,
        table_numbers: [3, 1],
        step_number: 2,
        player_id: '546543',
      },
    });

    const postOut = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'var_check',
          gameId: 'anyone_but',
          puzzleNum: 7,
          puzzleId: 'premier-league-2025-26',
          theme: 'Mohamed Salah',
          guess: 'Darwin Nunez',
          context: 'Anyone But Table check',
          visitorId: 'v-1',
        }),
      },
    });
    const postRes = JSON.parse(postOut.getContent());
    assert.strictEqual(postRes.accepted, true);

    const ovSheet = sheets['Puzzle Overrides'];
    assert(ovSheet, 'Puzzle Overrides sheet must be created');
    assert.strictEqual(ovSheet._rows[0].length, 21, 'Header row must have 21 columns');
    assert.deepStrictEqual(ovSheet._rows[0].slice(0, 12), [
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
    ]);
    assert.deepStrictEqual(ovSheet._rows[0].slice(12), [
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

    const row = ovSheet._rows[1];
    assert.strictEqual(row.length, 21, 'Staged override row must have 21 columns');
    assert.strictEqual(row[11], 'Pending');
    assert.strictEqual(row[12], 'premier-league-2025-26');
    assert.strictEqual(row[13], 1);
    assert.strictEqual(row[14], '[1,3]');
    assert.strictEqual(row[15], 'Uruguay');
    assert.strictEqual(row[16], 'Liverpool');
    assert.strictEqual(row[17], '31');
    assert.strictEqual(row[18], 2);
    assert.strictEqual(row[19], '546543');
    assert.strictEqual(row[20], '', 'Applied Date must be empty on staging');

    // Approve row and verify doGet?action=get_overrides returns all 8 structured fields + puzzleId
    row[11] = 'Approved';
    sandbox.invalidateOverridesCache_('anyone_but');

    const getRes = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'anyone_but',
            puzzleNum: 'premier-league-2025-26',
          },
        })
        .getContent()
    );
    assert.strictEqual(getRes.status, 'success');
    assert.strictEqual(getRes.overrides.length, 1);
    const ov = getRes.overrides[0];
    assert.strictEqual(ov.puzzleId, 'premier-league-2025-26');
    assert.strictEqual(ov.table_number, 1);
    assert.deepStrictEqual(ov.table_numbers, [1, 3]);
    assert.strictEqual(ov.nationality, 'Uruguay');
    assert.strictEqual(ov.club, 'Liverpool');
    assert.strictEqual(ov.appearances, '31');
    assert.strictEqual(ov.step_number, 2);
    assert.strictEqual(ov.player_id, '546543');
    console.log(
      '  ✓ handleVarCheck writes 21 columns and get_overrides returns all 8 structured fields + puzzleId'
    );
  }

  // 2. ensurePuzzleOverridesHeaders migrates legacy 12-col sheet to 21 cols & returns statusColIdx = 11
  {
    const legacySheet = createMockSheet([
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
    ]);
    const { sandbox } = loadGasSandbox({ sheets: { 'Puzzle Overrides': legacySheet } });
    const statusIdx = sandbox.ensurePuzzleOverridesHeaders(legacySheet);
    assert.strictEqual(statusIdx, 11);
    assert.strictEqual(legacySheet._rows[0].length, 21);
    assert.strictEqual(legacySheet._rows[0][12], 'Puzzle ID');
    assert.strictEqual(legacySheet._rows[0][20], 'Applied Date');
    console.log('  ✓ ensurePuzzleOverridesHeaders migrates legacy 12-col sheet to 21 columns');
  }

  // 3. Non-numeric League Mode puzzleNum does NOT trigger NaN wildcard leak; empty filters return []
  {
    const ovSheet = createMockSheet([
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
        '2026-12-19T00:00:00Z',
        'top_scorers',
        1,
        'Daily Player',
        '20 goals',
        0,
        '2025',
        '',
        'Arsenal',
        20,
        'Daily puzzle 1',
        'Approved',
        '1',
        0,
        '',
        'England',
        'Arsenal',
        '30',
        0,
        '101',
        '',
      ],
      [
        '2026-12-19T00:00:00Z',
        'top_scorers',
        1,
        'Lazio Pack Player',
        '22 goals',
        0,
        '2025',
        '',
        'Lazio',
        22,
        'Lazio pack',
        'Approved',
        'lazio-1',
        0,
        '',
        'Italy',
        'Lazio',
        '32',
        0,
        '202',
        '',
      ],
      [
        '2026-12-19T00:00:00Z',
        'top_scorers',
        1,
        'PL Pack Player',
        '25 goals',
        0,
        '2025',
        '',
        'Chelsea',
        25,
        'PL pack',
        'Approved',
        'premier-league-2025-26',
        0,
        '',
        'England',
        'Chelsea',
        '35',
        0,
        '303',
        '',
      ],
    ]);
    const { sandbox } = loadGasSandbox({ sheets: { 'Puzzle Overrides': ovSheet } });

    const plRes = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'top_scorers',
            puzzleNum: 'premier-league-2025-26',
          },
        })
        .getContent()
    );
    assert.strictEqual(plRes.overrides.length, 1);
    assert.strictEqual(plRes.overrides[0].player_name, 'PL Pack Player');

    const unmatchedLeague = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'top_scorers',
            puzzleNum: 'serie-a-2025-26',
          },
        })
        .getContent()
    );
    assert.strictEqual(
      unmatchedLeague.overrides.length,
      0,
      'Non-numeric unmatched League Mode puzzleId must return 0 rows (no NaN wildcard leak)'
    );

    const emptyFilter = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '' },
        })
        .getContent()
    );
    assert.strictEqual(emptyFilter.overrides.length, 0, 'Empty puzzle filter must return 0 rows');
    console.log(
      '  ✓ Non-numeric League Mode puzzleIds match strictly with zero NaN wildcard leaks'
    );
  }

  // 4. buildOverrideDedupKey_ separates steps, tables, and League Mode lazio-1 vs daily puzzle 1
  {
    const { sandbox } = loadGasSandbox();
    const step1Key = sandbox.buildOverrideDedupKey_('passport_fc', '1', 'Kylian Mbappe', {
      step_number: 1,
    });
    const step2Key = sandbox.buildOverrideDedupKey_('passport_fc', '1', 'Kylian Mbappe', {
      step_number: 2,
    });
    assert.notStrictEqual(
      step1Key,
      step2Key,
      'Same player in different steps must have distinct keys'
    );

    const tbl1Key = sandbox.buildOverrideDedupKey_('anyone_but', '5', 'Rodri', {
      table_numbers: [1],
    });
    const tbl2Key = sandbox.buildOverrideDedupKey_('anyone_but', '5', 'Rodri', {
      table_numbers: [2],
    });
    assert.notStrictEqual(
      tbl1Key,
      tbl2Key,
      'Same player in different tables must have distinct keys'
    );

    const tbl12A = sandbox.buildOverrideDedupKey_('anyone_but', '5', 'Rodri', {
      table_numbers: [2, 1],
    });
    const tbl12B = sandbox.buildOverrideDedupKey_('anyone_but', '5', 'Rodri', {
      table_numbers: [1, 2],
    });
    assert.strictEqual(tbl12A, tbl12B, 'Sorted table_numbers must normalize identically');

    const daily1Key = sandbox.buildOverrideDedupKey_('top_scorers', '1', 'Ciro Immobile', '');
    const leagueLazioKey = sandbox.buildOverrideDedupKey_(
      'top_scorers',
      'lazio-1',
      'Ciro Immobile',
      ''
    );
    assert.notStrictEqual(
      daily1Key,
      leagueLazioKey,
      'League Mode lazio-1 must be separated from daily puzzle 1'
    );
    console.log('  ✓ buildOverrideDedupKey_ separates steps, tables, and lazio-1 vs daily 1');
  }

  // 5. Admin-authenticated get_approved_overrides and mark_override_applied
  {
    const ovSheet = createMockSheet([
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
        '2026-12-19T00:00:00Z',
        'passport_fc',
        3,
        'Thierry Henry',
        '',
        0,
        '',
        '',
        'Barcelona',
        0,
        'Confirmed',
        'Approved',
        '3',
        0,
        '',
        'France',
        'Barcelona',
        '',
        1,
        '3207',
        '',
      ],
      [
        '2026-12-19T00:00:00Z',
        'passport_fc',
        3,
        'Already Synced',
        '',
        0,
        '',
        '',
        'Barcelona',
        0,
        'Confirmed',
        'Approved',
        '3',
        0,
        '',
        'France',
        'Barcelona',
        '',
        1,
        '9999',
        '2026-12-18T00:00:00Z',
      ],
    ]);
    const { sandbox } = loadGasSandbox({
      sheets: { 'Puzzle Overrides': ovSheet },
      adminToken: 'top-secret-admin',
    });

    // Unauthorized request rejected
    const unauth = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'get_approved_overrides', adminToken: 'wrong' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(unauth.status, 'error');

    // Authorized get_approved_overrides returns only unapplied Approved row
    const approvedRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'get_approved_overrides',
              adminToken: 'top-secret-admin',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(approvedRes.status, 'success');
    assert.strictEqual(approvedRes.approved.length, 1);
    assert.strictEqual(approvedRes.approved[0].rowIndex, 2);
    assert.strictEqual(approvedRes.approved[0].player_name, 'Thierry Henry');
    assert.strictEqual(approvedRes.approved[0].step_number, 1);
    assert.strictEqual(approvedRes.approved[0].player_id, '3207');

    // mark_override_applied stamps Applied Date and removes row from next get_approved_overrides
    const markRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_override_applied',
              adminToken: 'top-secret-admin',
              rowIndex: 2,
              gameId: 'passport_fc',
              puzzleId: '3',
              player_name: 'Thierry Henry',
              appliedDate: '2026-12-19T12:00:00Z',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(markRes.status, 'success');
    assert.strictEqual(ovSheet._rows[1][20], '2026-12-19T12:00:00Z');

    const afterMark = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'get_approved_overrides',
              adminToken: 'top-secret-admin',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(afterMark.approved.length, 0, 'Applied override must not be returned again');
    console.log(
      '  ✓ get_approved_overrides and mark_override_applied enforce admin auth and Applied Date gating'
    );
  }

  // 6. Client FootyUI.syncPuzzleOverrides sends exact string puzzleId and sanitizes structured fields
  {
    const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
    const fetchedUrls = [];
    const localStorageMap = new Map();
    const makeEl = () => ({
      style: { setProperty: () => {} },
      classList: { add: () => {}, remove: () => {}, contains: () => false },
      addEventListener: () => {},
      appendChild: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      setAttribute: () => {},
    });
    const win = {
      location: {
        href: 'https://playmaker.best/games/passport_fc.html?league=premier-league-2025-26',
        pathname: '/games/passport_fc.html',
        search: '?league=premier-league-2025-26',
      },
      addEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    };
    const sandbox = {
      window: win,
      document: {
        readyState: 'loading',
        referrer: '',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        head: makeEl(),
        body: makeEl(),
        createElement: () => makeEl(),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
      },
      localStorage: {
        getItem: (k) => (localStorageMap.has(k) ? localStorageMap.get(k) : null),
        setItem: (k, v) => localStorageMap.set(k, String(v)),
        removeItem: (k) => localStorageMap.delete(k),
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { userAgent: 'node-test' },
      fetch: async (url) => {
        fetchedUrls.push(String(url));
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            overrides: [
              {
                gameId: 'passport_fc',
                puzzleNum: 1,
                puzzleId: 'premier-league-2025-26',
                player_name: '<b>Thierry Henry</b>',
                step_number: '2',
                player_id: '3207',
                table_number: '1',
                table_numbers: [1, 3],
                nationality: 'France',
                club: 'Arsenal',
                appearances: '37',
                reason: 'Confirmed',
              },
              {
                gameId: 'passport_fc',
                puzzleNum: 99,
                puzzleId: 'la-liga-2025-26',
                player_name: 'Mismatched League Player',
                step_number: '1',
              },
              {
                gameId: 'passport_fc',
                player_name: 'Legacy Unscoped Puzzle Player',
                step_number: '1',
              },
            ],
          }),
        };
      },
      console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      setTimeout: () => 0,
      clearTimeout: () => {},
      URL,
      URLSearchParams,
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(footyUiCode, sandbox);

    let appliedList = null;
    await win.FootyUI.syncPuzzleOverrides('passport_fc', 'premier-league-2025-26', (list) => {
      appliedList = list;
    });
    assert.strictEqual(fetchedUrls.length, 1);
    assert(
      fetchedUrls[0].includes('puzzleId=premier-league-2025-26'),
      `Expected exact puzzleId in URL, got: ${fetchedUrls[0]}`
    );
    assert(
      Array.isArray(appliedList) && appliedList.length === 2,
      'Expected matching puzzleId + legacy empty-puzzleId record (and mismatched puzzleId filtered out)'
    );
    assert.strictEqual(appliedList[0].puzzleId, 'premier-league-2025-26');
    assert.strictEqual(appliedList[0].player_name, 'Thierry Henry');
    assert.strictEqual(appliedList[0].step_number, 2);
    assert.strictEqual(appliedList[0].player_id, '3207');
    assert.deepStrictEqual(appliedList[0].table_numbers, [1, 3]);
    assert.strictEqual(appliedList[0].nationality, 'France');
    assert.strictEqual(appliedList[0].club, 'Arsenal');
    assert.strictEqual(appliedList[0].appearances, '37');
    assert.strictEqual(appliedList[1].puzzleId, '');
    assert.strictEqual(appliedList[1].player_name, 'Legacy Unscoped Puzzle Player');

    // Verify cached override list is also filtered by exact puzzleKey
    localStorageMap.set(
      'fa_overrides_passport_fc_premier-league-2025-26',
      JSON.stringify([
        { puzzleId: 'premier-league-2025-26', player_name: 'Cached Match', step_number: 1 },
        { puzzleId: 'other-puzzle', player_name: 'Cached Leak', step_number: 1 },
        { player_name: 'Cached Legacy', step_number: 2 },
      ])
    );
    localStorageMap.set('fa_overrides_time_passport_fc_premier-league-2025-26', String(Date.now()));
    let cachedAppliedList = null;
    await win.FootyUI.syncPuzzleOverrides('passport_fc', 'premier-league-2025-26', (list) => {
      cachedAppliedList = list;
    });
    assert.strictEqual(fetchedUrls.length, 1, 'Cached sync must not re-fetch');
    assert.deepStrictEqual(
      Array.from(cachedAppliedList, (ov) => ov.player_name),
      ['Cached Match', 'Cached Legacy'],
      'Cached overrides must filter mismatched puzzleId while preserving empty puzzleId'
    );
    console.log(
      '  ✓ FootyUI.syncPuzzleOverrides sends exact string puzzleId, filters mismatched puzzleId (fresh & cached), and sanitizes structured fields'
    );
  }

  // 7. Client engines passport_fc.js & player_chain.js inject ONLY into specified step_number and never fall back to all steps
  {
    const pfGameData = {
      puzzle_num: 1,
      club: 'Barcelona',
      total_steps: 3,
      steps: [
        {
          step_number: 1,
          nationality: 'France',
          difficulty: 'Easy',
          valid_players: ['Thierry Henry'],
        },
        {
          step_number: 2,
          nationality: 'Argentina',
          difficulty: 'Medium',
          valid_players: ['Lionel Messi'],
        },
        { step_number: 3, nationality: 'Brazil', difficulty: 'Hard', valid_players: ['Neymar'] },
      ],
    };
    invokeEngineSyncCallback('src/engines/passport_fc.js', {
      gameData: pfGameData,
      puzzleId: '1',
      overrides: [
        { puzzleId: '1', player_name: 'Javier Saviola', step_number: 2, player_id: '7611' },
        { puzzleId: '1', player_name: 'Unscoped Mystery Player', reason: 'Verified by VAR' },
        { puzzleId: '999', player_name: 'Wrong Puzzle Player', step_number: 1 },
      ],
    });
    assert(!pfGameData.steps[0].valid_players.includes('Javier Saviola'));
    assert(pfGameData.steps[1].valid_players.includes('Javier Saviola'));
    assert(!pfGameData.steps[2].valid_players.includes('Javier Saviola'));
    for (const s of pfGameData.steps) {
      assert(
        !s.valid_players.includes('Unscoped Mystery Player'),
        'passport_fc must NOT inject unscoped override into all steps'
      );
      assert(
        !s.valid_players.includes('Wrong Puzzle Player'),
        'passport_fc must skip overrides with mismatched puzzleId'
      );
    }

    const pcGameData = {
      puzzle_num: 1,
      target_player: 'Ronaldo',
      total_steps: 3,
      steps: [
        {
          step_number: 1,
          club: 'Real Madrid',
          active_clubs: ['Real Madrid'],
          valid_players: ['Raul'],
        },
        {
          step_number: 2,
          club: 'Inter',
          active_clubs: ['Real Madrid', 'Inter'],
          valid_players: ['Wesley Sneijder'],
        },
        {
          step_number: 3,
          club: 'AC Milan',
          active_clubs: ['Real Madrid', 'Inter', 'AC Milan'],
          valid_players: ['Clarence Seedorf'],
        },
      ],
    };
    invokeEngineSyncCallback('src/engines/player_chain.js', {
      gameData: pcGameData,
      puzzleId: 'lazio-1',
      overrides: [
        {
          puzzleId: 'lazio-1',
          player_name: 'Esteban Cambiasso',
          step_number: 2,
          player_id: '7520',
        },
        { puzzleId: 'lazio-1', player_name: 'Unscoped Chain Player', reason: 'Confirmed' },
        { puzzleId: '1', player_name: 'Daily Leak Player', step_number: 1 },
      ],
    });
    assert(!pcGameData.steps[0].valid_players.includes('Esteban Cambiasso'));
    assert(pcGameData.steps[1].valid_players.includes('Esteban Cambiasso'));
    assert(!pcGameData.steps[2].valid_players.includes('Esteban Cambiasso'));
    for (const s of pcGameData.steps) {
      assert(
        !s.valid_players.includes('Unscoped Chain Player'),
        'player_chain must NOT inject unscoped override into all steps'
      );
      assert(
        !s.valid_players.includes('Daily Leak Player'),
        'player_chain must skip overrides with mismatched puzzleId'
      );
    }
    console.log(
      '  ✓ passport_fc.js & player_chain.js inject ONLY into specified step_number with zero all-step fallbacks'
    );
  }

  // 8. Real FootyUI.resolveOverrideSteps nationality guard + namespaced syncPuzzleOverrides / startVarReview / GAS matching
  {
    const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
    const storageMap = new Map();
    const fetchCalls = [];
    const nsId = 'league:bundesliga:63';

    const makeDomNode = () => ({
      className: '',
      style: {},
      dataset: {},
      textContent: '',
      innerHTML: '',
      children: [],
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      remove() {},
      querySelector: () => makeDomNode(),
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      focus() {},
    });

    const uiSandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      Date,
      JSON,
      encodeURIComponent,
      URLSearchParams,
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { userAgent: 'node-test' },
      location: {
        hostname: 'playmaker.best',
        pathname: '/games/anyone_but.html',
        href: 'https://playmaker.best/games/anyone_but.html?league=bundesliga',
        search: '?league=bundesliga',
      },
      document: {
        readyState: 'loading',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        body: makeDomNode(),
        head: makeDomNode(),
        addEventListener() {},
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => makeDomNode(),
      },
      fetch: async (url, init) => {
        fetchCalls.push({ url: String(url), init: init || null });
        if (String(url).includes('action=get_overrides')) {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              overrides: [
                {
                  gameId: 'anyone_but',
                  puzzleId: nsId,
                  puzzleNum: 63,
                  player_name: 'Lothar Matthäus',
                  table_number: 1,
                },
                {
                  gameId: 'anyone_but',
                  puzzleId: '63',
                  puzzleNum: 63,
                  player_name: 'Daily Leak Player',
                  table_number: 1,
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ status: 'success', accepted: false, reason: 'Checked' }),
        };
      },
    };
    uiSandbox.window = uiSandbox;
    uiSandbox.globalThis = uiSandbox;
    vm.runInNewContext(footyUiCode, uiSandbox, { filename: 'games/footy-ui.js' });

    const { resolveOverrideSteps, syncPuzzleOverrides, startVarReview } = uiSandbox.FootyUI;
    const steps = [
      { step_number: 1, nationality: 'Brazil', valid_players: [] },
      { step_number: 2, nationality: 'Spain', valid_players: [] },
      { step_number: 3, nationality: '', valid_players: [] },
    ];

    // 8a. matchNationality: true rejects mismatched step nationality even when step_number matches
    assert.deepStrictEqual(
      Array.from(
        resolveOverrideSteps(
          steps,
          { step_number: 1, nationality: 'France' },
          { matchNationality: true }
        )
      ),
      [],
      'resolveOverrideSteps must reject step_number match when ov.nationality conflicts with step.nationality'
    );

    // 8b. matchNationality: true accepts matching nationality (case/whitespace insensitive)
    const matchedSameNat = Array.from(
      resolveOverrideSteps(
        steps,
        { step_number: 1, nationality: '  bRaZiL ' },
        { matchNationality: true }
      )
    );
    assert.strictEqual(matchedSameNat.length, 1);
    assert.strictEqual(matchedSameNat[0].step_number, 1);

    // 8c. matchNationality: true accepts blank ov.nationality or blank step.nationality
    const matchedBlankOvNat = Array.from(
      resolveOverrideSteps(steps, { step_number: 2, nationality: '' }, { matchNationality: true })
    );
    assert.strictEqual(matchedBlankOvNat.length, 1);
    assert.strictEqual(matchedBlankOvNat[0].step_number, 2);

    const matchedBlankStepNat = Array.from(
      resolveOverrideSteps(
        steps,
        { step_number: 3, nationality: 'France' },
        { matchNationality: true }
      )
    );
    assert.strictEqual(matchedBlankStepNat.length, 1);
    assert.strictEqual(matchedBlankStepNat[0].step_number, 3);

    // 8d. Without matchNationality, step_number match still returns the step regardless of nationality
    const matchedNoFlag = Array.from(
      resolveOverrideSteps(steps, { step_number: 1, nationality: 'France' })
    );
    assert.strictEqual(matchedNoFlag.length, 1);
    assert.strictEqual(matchedNoFlag[0].step_number, 1);

    // 8e. syncPuzzleOverrides preserves colons in localStorage keys & URL-encodes namespaced puzzleId
    let appliedFresh = null;
    await syncPuzzleOverrides('anyone_but', nsId, (list) => {
      appliedFresh = list;
    });
    assert.strictEqual(fetchCalls.length, 1);
    assert(
      fetchCalls[0].url.includes('action=get_overrides') &&
        fetchCalls[0].url.includes(`puzzleId=${encodeURIComponent(nsId)}`),
      `Expected URL-encoded namespaced puzzleId in get_overrides URL, got: ${fetchCalls[0].url}`
    );
    assert(
      storageMap.has(`fa_overrides_anyone_but_${nsId}`),
      'localStorage cache key must preserve colons in namespaced puzzleId'
    );
    assert(
      storageMap.has(`fa_overrides_time_anyone_but_${nsId}`),
      'localStorage timestamp key must preserve colons in namespaced puzzleId'
    );
    assert.strictEqual(appliedFresh.length, 1);
    assert.strictEqual(appliedFresh[0].player_name, 'Lothar Matthäus');

    // Second call hits localStorage cache without issuing another network request
    let appliedCached = null;
    await syncPuzzleOverrides('anyone_but', nsId, (list) => {
      appliedCached = list;
    });
    assert.strictEqual(fetchCalls.length, 1, 'Cached namespaced overrides must not re-fetch');
    assert.strictEqual(appliedCached.length, 1);
    assert.strictEqual(appliedCached[0].player_name, 'Lothar Matthäus');

    // 8f. startVarReview preserves colons in namespaced puzzleId POST payload
    startVarReview({
      gameId: 'anyone_but',
      puzzleNum: 63,
      puzzleId: nsId,
      guess: 'Lothar Matthäus',
      theme: 'Bundesliga',
    });
    const varPost = fetchCalls.find((c) => c.init && c.init.method === 'POST');
    assert(varPost, 'startVarReview must issue a POST request');
    const varBody = JSON.parse(varPost.init.body);
    assert.strictEqual(varBody.type, 'var_check');
    assert.strictEqual(varBody.puzzleId, nsId);

    // 8g. GAS normalizeOverridePuzzleId_ & get_overrides match namespaced league IDs verbatim
    const { sandbox: gasSandbox, sheets: gasSheets } = loadGasSandbox();
    assert.strictEqual(
      gasSandbox.normalizeOverridePuzzleId_('league:bundesliga:63', 63),
      'league:bundesliga:63'
    );
    assert.strictEqual(
      gasSandbox.normalizeOverridePuzzleId_('league:champions-league:real-madrid-17', 17),
      'league:champions-league:real-madrid-17'
    );
    const headers = [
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
    const makeRow = (gid, pnum, pid, pname) => {
      const r = new Array(headers.length).fill('');
      r[0] = '2026-12-24T00:00:00Z';
      r[1] = gid;
      r[2] = pnum;
      r[3] = pname;
      r[11] = 'Approved';
      r[12] = pid;
      return r;
    };
    gasSheets['Puzzle Overrides'] = createMockSheet([
      headers,
      makeRow('anyone_but', 63, '63', 'Daily Player 63'),
      makeRow('anyone_but', 63, 'league:bundesliga:63', 'Bundesliga Player 63'),
      makeRow('passport_fc', 17, 'league:champions-league:real-madrid-17', 'CL Player 17'),
      makeRow('passport_fc', 17, 'league:la-liga:real-madrid-17', 'La Liga Player 17'),
    ]);

    const bundesligaResp = JSON.parse(
      gasSandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'anyone_but',
            puzzleId: 'league:bundesliga:63',
            puzzleNum: 'league:bundesliga:63',
          },
        })
        .getContent()
    );
    assert.strictEqual(bundesligaResp.overrides.length, 1);
    assert.strictEqual(bundesligaResp.overrides[0].player_name, 'Bundesliga Player 63');
    assert.strictEqual(bundesligaResp.overrides[0].puzzleId, 'league:bundesliga:63');

    const dailyResp = JSON.parse(
      gasSandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'anyone_but',
            puzzleId: '63',
            puzzleNum: '63',
          },
        })
        .getContent()
    );
    assert.strictEqual(dailyResp.overrides.length, 1);
    assert.strictEqual(dailyResp.overrides[0].player_name, 'Daily Player 63');

    const clResp = JSON.parse(
      gasSandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'passport_fc',
            puzzleId: 'league:champions-league:real-madrid-17',
          },
        })
        .getContent()
    );
    assert.strictEqual(clResp.overrides.length, 1);
    assert.strictEqual(clResp.overrides[0].player_name, 'CL Player 17');

    console.log(
      '  ✓ resolveOverrideSteps nationality guard, namespaced sync/VAR colon preservation, and GAS verbatim matching verified'
    );
  }

  // 9. GAS doGet(get_overrides) omits rows whose Applied Date is older than 48 hours so baked overrides drain out of OVERRIDES_CACHE_KEY_ALL
  {
    const { sandbox: gasSandbox, sheets: gasSheets, mockCache } = loadGasSandbox();
    const headers = [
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
    const nowMs = Date.now();
    const withinGraceIso = new Date(nowMs - 12 * 60 * 60 * 1000).toISOString(); // 12h ago (<48h)
    const expiredIso = new Date(nowMs - 49 * 60 * 60 * 1000).toISOString(); // 49h ago (>48h)
    const expiredDateObj = new Date(nowMs - 72 * 60 * 60 * 1000); // 72h ago Date instance (>48h)

    const makeRow = (gid, pnum, pid, pname, appliedDate) => {
      const r = new Array(headers.length).fill('');
      r[1] = gid;
      r[2] = pnum;
      r[3] = pname;
      r[11] = 'Approved';
      r[12] = pid;
      r[20] = appliedDate;
      return r;
    };

    gasSheets['Puzzle Overrides'] = createMockSheet([
      headers,
      makeRow('passport_fc', 1, 'league:premier-league:arsenal-1', 'Unapplied Player', ''),
      makeRow(
        'passport_fc',
        1,
        'league:premier-league:arsenal-1',
        'Recent Baked Player',
        withinGraceIso
      ),
      makeRow(
        'passport_fc',
        1,
        'league:premier-league:arsenal-1',
        'Expired ISO Player',
        expiredIso
      ),
      makeRow(
        'passport_fc',
        1,
        'league:premier-league:arsenal-1',
        'Expired DateObj Player',
        expiredDateObj
      ),
      makeRow(
        'passport_fc',
        1,
        'league:premier-league:arsenal-1',
        'Malformed Date Player',
        'not-a-valid-date'
      ),
    ]);

    const resp = JSON.parse(
      gasSandbox
        .doGet({
          parameter: {
            action: 'get_overrides',
            gameId: 'passport_fc',
            puzzleId: 'league:premier-league:arsenal-1',
          },
        })
        .getContent()
    );
    assert.strictEqual(resp.status, 'success');
    const returnedNames = resp.overrides.map((o) => o.player_name).sort();
    assert.deepStrictEqual(returnedNames, [
      'Malformed Date Player',
      'Recent Baked Player',
      'Unapplied Player',
    ]);

    // Verify OVERRIDES_CACHE_KEY_ALL excludes the >48h expired rows
    const cachedAll = JSON.parse(mockCache.get('overrides_v1_all') || '[]');
    assert.strictEqual(cachedAll.length, 3);
    assert.ok(
      !cachedAll.some((o) => o.player_name.startsWith('Expired')),
      'Expired (>48h) applied rows must be omitted from OVERRIDES_CACHE_KEY_ALL'
    );

    console.log(
      '  ✓ GAS get_overrides omits Applied Date > 48h rows from response and OVERRIDES_CACHE_KEY_ALL while keeping unapplied, <48h, and malformed-date rows'
    );
  }

  console.log('\n✅ All override schema, scoping, dedup, admin sync, and engine tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
