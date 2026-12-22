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
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function loadGasSandbox({ geminiKey = 'test-gemini-key', sheets = {}, urlFetchHandler = null }) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const urlFetchCalls = [];

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const cacheStore = new Map();
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => {
          cacheStore.set(k, String(v));
        },
        remove: (k) => {
          cacheStore.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (key === 'GEMINI_API_KEY' ? geminiKey : ''),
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
        urlFetchCalls.push({ url, opts });
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({}),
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
    HtmlService: {
      createHtmlOutput: (html) => ({ html }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(gasCode + '\nthis.VAR_MAX_CONTEXT_LENGTH = VAR_MAX_CONTEXT_LENGTH;', sandbox, {
    filename: 'google-apps-script.js',
  });
  return { sandbox, sheets, urlFetchCalls };
}

async function runTests() {
  console.log('=== Testing VAR XSS Sanitization & Defense-in-Depth ===');

  // 1. Stage inert HTML markers via doPost, verify prompt/sheet/response sanitization & Pending->Approved gating
  {
    const sheets = {};
    let capturedPrompt = '';
    const markerTransfers = '<span data-xss-marker="1">Marker Player</span>';
    const markerClub = '<span data-xss-club="1">Club X</span>';

    const { sandbox } = loadGasSandbox({
      sheets,
      urlFetchHandler: (_url, opts) => {
        const body = JSON.parse(opts.payload);
        capturedPrompt = body.contents[0].parts[0].text;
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
                          reason: '<b>Verified</b> <script>alert(1)</script> transfer.',
                          stat: '€50.0M <i>Transfer</i>',
                          fee_amount: 50000000,
                          year: '2021<img src=x>',
                          from_club: markerClub,
                          to_club: '<b>Target Club</b>',
                          club: markerClub,
                          nationality: '<em>France</em>',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
        };
      },
    });

    const postRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleNum: 1,
              theme: '<b>Target Club</b>',
              guess: markerTransfers,
              context: 'Club mode. Cutoff: 10M <script>bad()</script>',
            }),
          },
        })
        .getContent()
    );

    assert.strictEqual(postRes.accepted, true);
    assert(!capturedPrompt.includes('<span'), 'Prompt must not contain raw HTML tags');
    assert(!capturedPrompt.includes('<script'), 'Prompt must not contain script tags');
    assert(!postRes.reason.includes('<'), 'Response reason must strip angle brackets');
    assert(!postRes.from_club.includes('<'), 'Response from_club must strip angle brackets');
    assert(!postRes.to_club.includes('<'), 'Response to_club must strip angle brackets');
    assert(!postRes.year.includes('<'), 'Response year must strip angle brackets');

    const ovSheet = sheets['Puzzle Overrides'];
    assert(ovSheet, 'Puzzle Overrides sheet must be created');
    assert.strictEqual(ovSheet._rows[1][11], 'Pending', 'New override row must start as Pending');
    assert(!String(ovSheet._rows[1][3]).includes('<'), 'Stored Player Name must not contain <');

    // Pending row must remain excluded
    const pendingRes = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(
      pendingRes.overrides.length,
      0,
      'Pending rows must be excluded from get_overrides'
    );

    // Flip Status to Approved and verify sanitized output
    ovSheet._rows[1][11] = 'Approved';
    sandbox.invalidateOverridesCache_('top_transfers');
    const approvedRes = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(approvedRes.overrides.length, 1);
    assert.strictEqual(approvedRes.overrides[0].player_name, 'Marker Player');
    assert.strictEqual(approvedRes.overrides[0].from_club, 'Club X');
    assert.strictEqual(approvedRes.overrides[0].to_club, 'Target Club');
    assert(!JSON.stringify(approvedRes.overrides).includes('<span data-xss-marker="1">'));
    console.log(
      '  ✓ doPost(var_check) and doGet(get_overrides) strip markup while preserving Pending->Approved gate'
    );
  }

  // 3. Manually edited / legacy Approved sheet rows with raw HTML are sanitized by doGet(get_overrides)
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
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_scorers',
        2,
        '<span data-xss-marker="1">John O\'Shea</span>',
        '<b>15 Goals</b>',
        0,
        '2023<>',
        '<span data-xss-club="1">Sunderland</span>',
        'Kylian Mbappé<script>alert(1)</script>',
        15,
        'Legacy <img src=x onerror=alert(1)> note',
        'Approved',
      ],
    ]);
    const { sandbox } = loadGasSandbox({ sheets: { 'Puzzle Overrides': ovSheet } });
    const res = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_scorers', puzzleNum: '2' },
        })
        .getContent()
    );

    assert.strictEqual(res.overrides.length, 1);
    const ov = res.overrides[0];
    assert.strictEqual(ov.player_name, "John O'Shea", 'Apostrophes must be preserved');
    assert.strictEqual(ov.from_club, 'Sunderland');
    assert.strictEqual(
      ov.to_club,
      'Kylian Mbappé',
      'Accents must be preserved and script blocks stripped'
    );
    assert.strictEqual(ov.year, '2023');
    assert(!ov.reason.includes('<') && !ov.reason.includes('>'));
    console.log('  ✓ Legacy Approved rows are sanitized while preserving accents and apostrophes');
  }

  // 4. FootyUI.syncPuzzleOverrides sanitizes cached and fetched overrides
  {
    const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
    const store = new Map();
    const cacheKey = 'fa_overrides_top_transfers_99';
    const cacheTimeKey = 'fa_overrides_time_top_transfers_99';
    store.set(
      cacheKey,
      JSON.stringify([
        {
          gameId: 'top_transfers',
          puzzleNum: 99,
          player_name: '<span data-xss-marker="1">Cached O\'Shea</span>',
          from_club: '<span data-xss-club="1">Cached Club</span>',
          to_club: 'Real Madrid',
          year: '2020',
          fee_amount: 40000000,
        },
      ])
    );
    store.set(cacheTimeKey, String(Date.now()));

    let fetchCalls = 0;
    const sandbox = {
      console,
      window: {},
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
          style: {},
        }),
        documentElement: { lang: 'en' },
        addEventListener: () => {},
      },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      navigator: { userAgent: '' },
      location: {
        pathname: '/games/top_transfers.html',
        search: '',
        href: 'https://playmaker.best/games/top_transfers.html',
      },
      fetch: async () => {
        fetchCalls++;
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            overrides: [
              {
                gameId: 'top_transfers',
                puzzleNum: 99,
                player_name: '<span data-xss-marker="1">Fresh Mbappé</span>',
                from_club: '<span data-xss-club="1">Monaco</span>',
                to_club: 'PSG<script>alert(1)</script>',
                year: '2018',
                fee_amount: 180000000,
              },
            ],
          }),
        };
      },
      addEventListener: () => {},
      setTimeout,
      clearTimeout,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(footyUiCode, sandbox);

    // 4a. Fresh localStorage cache hit sanitizes cached overrides and returns early without fetch
    const cachedReceived = [];
    await sandbox.FootyUI.syncPuzzleOverrides('top_transfers', 99, (ovs) =>
      cachedReceived.push(ovs)
    );
    assert.strictEqual(fetchCalls, 0, 'Fresh localStorage hit must not trigger fetch');
    assert.strictEqual(
      cachedReceived.length,
      1,
      'Expected single callback invocation on fresh cache hit'
    );
    assert.strictEqual(cachedReceived[0][0].player_name, "Cached O'Shea");
    assert.strictEqual(cachedReceived[0][0].from_club, 'Cached Club');

    // 4b. Expired cache triggers fetch, sanitizes fetched overrides, and persists sanitized JSON
    store.set(cacheTimeKey, String(Date.now() - 20 * 60 * 1000));
    const fetchedReceived = [];
    await sandbox.FootyUI.syncPuzzleOverrides('top_transfers', 99, (ovs) =>
      fetchedReceived.push(ovs)
    );
    assert.strictEqual(fetchCalls, 1, 'Expired cache must trigger exactly one fetch');
    assert.strictEqual(
      fetchedReceived.length,
      1,
      'Expected single callback invocation on fetched overrides'
    );
    assert.strictEqual(fetchedReceived[0][0].player_name, 'Fresh Mbappé');
    assert.strictEqual(fetchedReceived[0][0].from_club, 'Monaco');
    assert.strictEqual(fetchedReceived[0][0].to_club, 'PSG');

    const persisted = JSON.parse(store.get(cacheKey));
    assert.strictEqual(persisted[0].player_name, 'Fresh Mbappé');
    assert(
      !store.get(cacheKey).includes('<'),
      'Persisted localStorage cache must not contain angle brackets'
    );
    console.log(
      '  ✓ FootyUI.syncPuzzleOverrides sanitizes cached and fetched overrides before localStorage and callbacks'
    );
  }

  // 5. validateVarPayload accepts contexts up to 600 characters and rejects contexts over 600 characters
  {
    const { sandbox } = loadGasSandbox({});
    assert.strictEqual(
      sandbox.VAR_MAX_CONTEXT_LENGTH,
      600,
      'VAR_MAX_CONTEXT_LENGTH must be aligned to 600 characters'
    );
    assert.strictEqual(
      sandbox.validateVarPayload({
        gameId: 'anyone_but',
        guess: 'Neymar',
        context: 'a'.repeat(500),
      }),
      null,
      'validateVarPayload must accept 500-character contexts'
    );
    assert.strictEqual(
      sandbox.validateVarPayload({
        gameId: 'anyone_but',
        guess: 'Neymar',
        context: 'a'.repeat(600),
      }),
      null,
      'validateVarPayload must accept 600-character contexts'
    );
    assert.strictEqual(
      sandbox.validateVarPayload({
        gameId: 'anyone_but',
        guess: 'Neymar',
        context: 'a'.repeat(601),
      }),
      'Context exceeds maximum length of 600 characters',
      'validateVarPayload must reject contexts over 600 characters'
    );
    assert.strictEqual(
      sandbox.sanitizeVarText('a'.repeat(600), sandbox.VAR_MAX_CONTEXT_LENGTH).length,
      600,
      'sanitizeVarText must preserve 600-character contexts when using VAR_MAX_CONTEXT_LENGTH'
    );
    console.log(
      '  ✓ validateVarPayload accepts contexts up to 600 characters and rejects contexts over 600 characters'
    );
  }

  // 6. Tag-only / markup-only guesses fail fast in validateVarPayload with zero Gemini API calls
  {
    const { sandbox, urlFetchCalls } = loadGasSandbox({});
    const tagOnlyGuesses = [
      '<script>alert(1)</script>',
      '<b></b>',
      '   <img src=x onerror=alert(1)>   ',
      '<style>body{display:none}</style>',
      '<>',
    ];
    for (const badGuess of tagOnlyGuesses) {
      assert.strictEqual(
        sandbox.validateVarPayload({
          gameId: 'top_transfers',
          guess: badGuess,
        }),
        'Missing or invalid guess',
        `validateVarPayload must reject tag-only guess: ${badGuess}`
      );
      const res = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                puzzleNum: 10,
                theme: 'Real Madrid',
                guess: badGuess,
                visitorId: 'v-tag-only',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error');
      assert.strictEqual(res.accepted, false);
      assert.strictEqual(res.isError, true);
      assert.strictEqual(res.message, 'Missing or invalid guess');
    }
    assert.strictEqual(
      urlFetchCalls.length,
      0,
      'Tag-only guesses must make zero upstream Gemini API calls'
    );
    assert.strictEqual(
      sandbox.validateVarPayload({
        gameId: 'top_transfers',
        guess: '<b>' + 'a'.repeat(101) + '</b>',
      }),
      'Guess exceeds maximum length of 100 characters',
      'validateVarPayload must enforce VAR_MAX_GUESS_LENGTH on sanitized guess'
    );
    console.log('  ✓ Tag-only guesses fail fast in validateVarPayload with zero Gemini API calls');
  }

  console.log('\n✅ All VAR XSS sanitization tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
