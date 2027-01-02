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

function loadGasSandbox(llmPayload) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const sheets = {};
  const cacheStore = new Map();

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const makeResponse = () => ({
    getResponseCode: () => 200,
    getContentText: () =>
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(llmPayload) }],
            },
          },
        ],
      }),
  });

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        getAll: (keys) => {
          const out = {};
          for (const k of keys) {
            if (cacheStore.has(k)) out[k] = cacheStore.get(k);
          }
          return out;
        },
        put: (k, v) => {
          cacheStore.set(k, String(v));
        },
        putAll: (entries) => {
          for (const [k, v] of Object.entries(entries)) {
            cacheStore.set(k, String(v));
          }
        },
        remove: (k) => {
          cacheStore.delete(k);
        },
        removeAll: (keys) => {
          for (const k of keys) cacheStore.delete(k);
        },
      }),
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
        getProperty: (key) => (key === 'GEMINI_API_KEY' ? 'test-gemini-key' : ''),
        getProperties: () => ({ GEMINI_API_KEY: 'test-gemini-key' }),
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
      fetch: () => makeResponse(),
      fetchAll: (reqs) => reqs.map(() => makeResponse()),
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
  vm.runInContext(gasCode, sandbox, { filename: 'google-apps-script.js' });
  sandbox.VAR_MAX_CONTEXT_LENGTH = vm.runInContext('VAR_MAX_CONTEXT_LENGTH', sandbox);
  return { sandbox, sheets, cacheStore };
}

function invokeVarCheck(requestPayload, llmPayload) {
  const { sandbox, sheets, cacheStore } = loadGasSandbox(llmPayload);
  const out = sandbox.doPost({
    postData: {
      contents: JSON.stringify({
        type: 'var_check',
        visitorId: 'test-visitor',
        sessionId: 'test-session',
        ...requestPayload,
      }),
    },
  });
  const response = JSON.parse(out.getContent());
  return { response, sheets, cacheStore };
}

function invokeVarCheckUngrounded(requestPayload, llmPayload) {
  const { sandbox, sheets, cacheStore } = loadGasSandbox(llmPayload);
  const groundedUnavailableResponse = () => ({
    getResponseCode: () => 403,
    getContentText: () => JSON.stringify({ error: { message: 'Search grounding unavailable' } }),
  });
  const ungroundedOkResponse = () => ({
    getResponseCode: () => 200,
    getContentText: () =>
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(llmPayload) }],
            },
          },
        ],
      }),
  });
  sandbox.UrlFetchApp.fetch = (_url, opts) => {
    const body = opts && opts.payload ? JSON.parse(opts.payload) : {};
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      return groundedUnavailableResponse();
    }
    return ungroundedOkResponse();
  };
  const out = sandbox.doPost({
    postData: {
      contents: JSON.stringify({
        type: 'var_check',
        visitorId: 'test-visitor',
        sessionId: 'test-session',
        ...requestPayload,
      }),
    },
  });
  const response = JSON.parse(out.getContent());
  return { response, sheets, cacheStore };
}

function assertRejectedCleanly(label, result) {
  const { response, sheets, cacheStore } = result;
  assert.strictEqual(response.accepted, false, `${label}: expected accepted=false`);
  assert.strictEqual(response.isError, false, `${label}: expected isError=false`);

  // Verify VAR Reviews logged REJECTED (STANDS)
  const reviewsSheet = sheets['VAR Reviews'];
  assert(reviewsSheet && reviewsSheet._rows.length >= 2, `${label}: VAR Reviews row must exist`);
  const headers = reviewsSheet._rows[0];
  const decisionIdx = headers.indexOf('Decision');
  assert(decisionIdx >= 0, `${label}: Decision column must exist`);
  assert.strictEqual(
    reviewsSheet._rows[1][decisionIdx],
    'REJECTED (STANDS)',
    `${label}: VAR Reviews must log REJECTED (STANDS)`
  );

  // Verify Puzzle Overrides has 0 staged rows
  const ovSheet = sheets['Puzzle Overrides'];
  const stagedRows = ovSheet ? Math.max(0, ovSheet._rows.length - 1) : 0;
  assert.strictEqual(stagedRows, 0, `${label}: rejected ruling must not stage in Puzzle Overrides`);

  // Verify ScriptCache never stores accepted: true
  for (const [k, v] of cacheStore.entries()) {
    if (k.startsWith('var_ruling_')) {
      const cached = JSON.parse(v);
      assert.strictEqual(
        cached.accepted,
        false,
        `${label}: ScriptCache must not cache accepted=true`
      );
    }
  }
}

function loadClientNormalization() {
  const normSrc = fs
    .readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'normalization.js'), 'utf8')
    .replace(/^export\s+/gm, '');
  const clientSandbox = {};
  vm.createContext(clientSandbox);
  vm.runInContext(
    `${normSrc}
this.normalizeStr = normalizeStr;
this.canonicalizeCountry = canonicalizeCountry;
this.NATIONALITY_MAP = NATIONALITY_MAP;
this.CLUB_ALIASES = CLUB_ALIASES;
this.stripClubAffixes = stripClubAffixes;
this.canonicalClub = canonicalClub;
this.isClubMatch = isClubMatch;
this.isNationalityMatch = isNationalityMatch;
this.evidenceMentionsClub = evidenceMentionsClub;`,
    clientSandbox,
    { filename: 'src/footy-ui/js/normalization.js' }
  );
  return clientSandbox;
}

const CLIENT_NORM = loadClientNormalization();
const normalizeStr = CLIENT_NORM.normalizeStr;
const canonicalizeCountry = CLIENT_NORM.canonicalizeCountry;
const CLUB_ALIASES = CLIENT_NORM.CLUB_ALIASES;
const stripClubAffixes = CLIENT_NORM.stripClubAffixes;
const isClubMatch = CLIENT_NORM.isClubMatch;
const isNationalityMatch = CLIENT_NORM.isNationalityMatch;
const evidenceMentionsClub = CLIENT_NORM.evidenceMentionsClub;

function extractFunctionFromSource(filePath, fnName) {
  const code = fs.readFileSync(path.join(REPO_ROOT, filePath), 'utf8');
  const startIdx = code.indexOf(`function ${fnName}(`);
  assert(startIdx !== -1, `Could not find function ${fnName} in ${filePath}`);
  let braceStart = code.indexOf('{', startIdx);
  let depth = 0;
  let endIdx = -1;
  for (let i = braceStart; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  assert(endIdx !== -1, `Unbalanced braces for ${fnName} in ${filePath}`);
  return code.slice(startIdx, endIdx);
}

function extractTop10Config(engineRelPath) {
  const code = fs.readFileSync(path.join(REPO_ROOT, engineRelPath), 'utf8');
  let capturedConfig = null;
  const sandbox = {
    window: {},
    document: { getElementById: () => null },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    FootyUI: {
      normalizeStr,
      stripClubAffixes,
      isClubMatch,
      isNationalityMatch,
      evidenceMentionsClub,
      formatFee: (v) => `€${(Number(v) / 1e6).toFixed(1)}M`,
      FootyCatalog: { findCached: () => null },
      bootGamePermalink: (_opts, bootFn) => {
        if (typeof bootFn === 'function') {
          bootFn({
            gameData: {},
            allPlayers: [],
            puzzleNum: 1,
            puzzleId: 1,
            totalPuzzles: 1,
            isArchive: false,
            initialLives: 5,
          });
        }
      },
    },
    FootyI18n: { t: (_k, _p, fb) => fb || '' },
    FootyTop10: {
      init: (cfg) => {
        capturedConfig = cfg;
      },
    },
    FootyEngine: {
      register: (_id, bootFn) => {
        bootFn({
          gameData: {},
          allPlayers: [],
          puzzleNum: 1,
          puzzleId: 1,
          totalPuzzles: 1,
          isArchive: false,
          initialLives: 5,
        });
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: engineRelPath });
  assert(capturedConfig, `Failed to capture FootyTop10 config from ${engineRelPath}`);
  return capturedConfig;
}

function testFeeParsers() {
  const { sandbox } = loadGasSandbox({});
  assert.strictEqual(sandbox.parseNumericFee('500k', ''), 500000);
  assert.strictEqual(sandbox.parseNumericFee('€500k', ''), 500000);
  assert.strictEqual(sandbox.parseNumericFee(0, 'Signed for €500k from Ajax'), 500000);
  assert.strictEqual(sandbox.parseNumericFee('€17.5M', ''), 17500000);
  assert.strictEqual(sandbox.parseNumericFee('€1.2B', ''), 1200000000);
  assert.strictEqual(sandbox.parseNumericFee(0, ''), 0);

  assert.strictEqual(sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €500k'), 500000);
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('Cutoff: €500k'), 500000);
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('Cutoff: €30M'), 30000000);
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €23.0M'),
    23000000
  );
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('No cutoff here'), 0);

  assert.strictEqual(sandbox.parseCutoffGoalsFromContext('10th-place cutoff is 5 goals'), 5);
  assert.strictEqual(sandbox.parseCutoffGoalsFromContext('Cutoff: 8 goals'), 8);
  assert.strictEqual(sandbox.parseCutoffGoalsFromContext('No goals here'), 0);
  console.log('  ✓ k-unit fee parsing & cutoff parsers evaluate accurately');
}

function testServerFailClosedGuards() {
  // 1. top_transfers: missing/zero fee_amount fails closed
  assertRejectedCleanly(
    'server top_transfers zero fee',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 1,
        theme: 'Arsenal',
        guess: 'Player Zero',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Verified transfer.',
        stat: '',
        fee_amount: 0,
        from_club: 'Chelsea',
        to_club: 'Arsenal',
      }
    )
  );

  // 2. top_transfers: 500k fee parsed as 500000 (< 25M cutoff) fails closed
  assertRejectedCleanly(
    'server top_transfers 500k fee below cutoff',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 2,
        theme: 'Arsenal',
        guess: 'Budget Signing',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Signed for €500k.',
        stat: '€500k Transfer',
        fee_amount: '€500k',
        from_club: 'Lens',
        to_club: 'Arsenal',
      }
    )
  );

  // 3. top_transfers: club mode outgoing sale fails closed
  assertRejectedCleanly(
    'server top_transfers club mode outgoing sale',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 3,
        theme: 'Arsenal',
        guess: 'Cesc Fabregas',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Transferred from Arsenal to Barcelona for €34M.',
        stat: '€34.0M Transfer',
        fee_amount: 34000000,
        from_club: 'Arsenal',
        to_club: 'Barcelona',
      }
    )
  );

  // 4. top_scorers: zero/missing goals AND single-season UCL > 17 goals fail closed
  assertRejectedCleanly(
    'server top_scorers zero goals',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 4,
        theme: 'UEFA Champions League 2020/21',
        guess: 'Zero Goals Player',
        context: 'Top goalscorers for UEFA Champions League 2020/21. 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason: 'Played in the tournament.',
        stat: '',
        goals: 0,
      }
    )
  );
  assertRejectedCleanly(
    'server top_scorers UCL > 17 goals',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 5,
        theme: 'UEFA Champions League 2020/21',
        guess: 'Domestic Tally Mixup',
        context: 'Top goalscorers for UEFA Champions League 2020/21. 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason: 'Scored 30 goals in 2020/21.',
        stat: '30 Goals',
        goals: 30,
      }
    )
  );

  // 5. anyone_but: excluded player OR invalid table_numbers fails closed
  assertRejectedCleanly(
    'server anyone_but excluded player',
    invokeVarCheck(
      {
        gameId: 'anyone_but',
        puzzleNum: 6,
        theme: 'Excluded: Lionel Messi',
        guess: 'Lionel Messi',
        context: 'Anyone But puzzle with 3 distinct criteria tables. Excluded star: Lionel Messi.',
      },
      {
        accepted: true,
        reason: 'Qualifies for Table 1.',
        table_number: 1,
        table_numbers: [1],
      }
    )
  );
  assertRejectedCleanly(
    'server anyone_but invalid table_numbers',
    invokeVarCheck(
      {
        gameId: 'anyone_but',
        puzzleNum: 7,
        theme: 'Excluded: Lionel Messi',
        guess: 'Angel Di Maria',
        context: 'Anyone But puzzle with 3 distinct criteria tables. Excluded star: Lionel Messi.',
      },
      {
        accepted: true,
        reason: 'Qualifies.',
        table_number: 99,
        table_numbers: [99],
      }
    )
  );

  // 6. passport_fc: missing matching club or nationality fails closed
  assertRejectedCleanly(
    'server passport_fc missing club/nationality',
    invokeVarCheck(
      {
        gameId: 'passport_fc',
        puzzleNum: 8,
        theme: 'Anchor Club: Arsenal',
        guess: 'Random Player',
        context: 'Passport FC Step 2 (Brazil). Constraint: Represented Arsenal and Brazil.',
      },
      {
        accepted: true,
        reason: 'Verified player.',
        club: 'Chelsea',
        nationality: 'Spain',
      }
    )
  );

  // 7. player_chain missing required clubs & this_and_that empty factual evidence fail closed
  assertRejectedCleanly(
    'server player_chain missing required clubs',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 9,
        theme: 'Target Player: Thierry Henry',
        guess: 'Partial Match',
        context: 'Player Chain Step 2. Constraint: Must have played for Arsenal & Barcelona.',
      },
      {
        accepted: true,
        reason: 'Played for Arsenal from 2012 to 2016.',
        club: 'Arsenal',
      }
    )
  );
  assertRejectedCleanly(
    'server this_and_that empty factual evidence',
    invokeVarCheck(
      {
        gameId: 'this_and_that',
        puzzleNum: 10,
        theme: 'Played for Real Madrid & Won World Cup',
        guess: 'Empty Evidence Player',
        context:
          'This & That intersection challenge. Statement A: "Played for Real Madrid", Statement B: "Won World Cup".',
      },
      {
        accepted: true,
        reason: '',
        stat: '',
      }
    )
  );

  // Positive control: valid top_transfers incoming signing still passes and stages as Pending
  {
    const { response, sheets } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 11,
        theme: 'Arsenal',
        guess: 'Declan Rice',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Declan Rice joined Arsenal from West Ham United for €116.6M in 2023.',
        stat: '€116.6M Transfer',
        fee_amount: 116600000,
        year: '2023',
        from_club: 'West Ham United',
        to_club: 'Arsenal',
      }
    );
    assert.strictEqual(response.accepted, true, 'Valid top_transfers appeal should pass');
    assert.strictEqual(sheets['Puzzle Overrides']._rows.length, 2);
    assert.strictEqual(sheets['Puzzle Overrides']._rows[1][11], 'Pending');
  }

  console.log(
    '  ✓ All 7 server fail-closed cases reject cleanly without staging or caching accepted=true'
  );
}

function testClientTop10Engines() {
  // 1. top_transfers parseVarApproval
  const ttConfig = extractTop10Config('src/engines/top_transfers.js');
  const ttGame = {
    name: 'Arsenal',
    mode: 'club',
    transfers: [{ player_name: 'Cut', transfer_fee: '25000000' }],
  };
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Zero Fee',
      { fee_amount: 0, to_club: 'Arsenal', from_club: 'Lyon' },
      ttGame
    ),
    null,
    'top_transfers must reject fee_amount=0 instead of fabricating minCutoff'
  );
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Small Fee',
      { fee_amount: '€500k', to_club: 'Arsenal', from_club: 'Lyon' },
      ttGame
    ),
    null,
    'top_transfers must reject €500k fee below €25M cutoff'
  );
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Outgoing Sale',
      { fee_amount: 40000000, from_club: 'Arsenal', to_club: 'Barcelona' },
      ttGame
    ),
    null,
    'top_transfers must reject outgoing club sale instead of rewriting clubs'
  );
  const ttValid = ttConfig.parseVarApproval(
    'Declan Rice',
    { fee_amount: 116600000, year: '2023', from_club: 'West Ham United', to_club: 'Arsenal' },
    ttGame
  );
  assert(ttValid && ttValid.record && ttValid.sortValue === 116600000);

  // 2. top_scorers parseVarApproval
  const tsConfig = extractTop10Config('src/engines/top_scorers.js');
  const tsGame = {
    name: 'UEFA Champions League 2020/21',
    scorers: [
      { player_name: 'Top', goals: 10 },
      { player_name: 'Cut', goals: 5 },
    ],
  };
  assert.strictEqual(
    tsConfig.parseVarApproval('Zero Goals', { goals: 0, reason: 'Played.' }, tsGame, []),
    null,
    'top_scorers must reject goals=0 instead of fabricating minGoals'
  );
  assert.strictEqual(
    tsConfig.parseVarApproval('Below Cutoff', { goals: 4, reason: 'Scored 4 goals.' }, tsGame, []),
    null,
    'top_scorers must reject goals below cutoff'
  );
  assert.strictEqual(
    tsConfig.parseVarApproval(
      'UCL Hallucination',
      { goals: 25, reason: 'Scored 25 goals.' },
      tsGame,
      []
    ),
    null,
    'top_scorers must reject single-season UCL > 17 goals'
  );
  const tsValid = tsConfig.parseVarApproval(
    'Valid Scorer',
    { goals: 6, club: 'PSG', nationality: 'France' },
    tsGame,
    []
  );
  assert(tsValid && tsValid.record && tsValid.sortValue === 6);

  // 3. footy-top10-engine.js handleVarApproved defers life refund & wrong-guess cleanup
  const engineCode = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'),
    'utf8'
  );
  let lives = 4;
  let addCalls = 0;
  const wrongSet = new Set(['Zero Fee']);
  const noopEl = () => ({
    textContent: '',
    innerHTML: '',
    style: { setProperty: () => {} },
    classList: { add: () => {}, remove: () => {}, contains: () => true },
    addEventListener: () => {},
    setAttribute: () => {},
    getAttribute: () => '',
    removeAttribute: () => {},
    querySelector: () => null,
    appendChild: () => {},
  });
  const top10Sandbox = {
    window: {},
    document: {
      readyState: 'complete',
      getElementById: noopEl,
      querySelector: () => null,
      createElement: noopEl,
      addEventListener: () => {},
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 0,
    FootyUI: new Proxy(
      {
        normalizeStr,
        isPlayerMatch: () => false,
        scrollToElement: () => {},
        toast: () => {},
        FootyStorage: function () {
          this.getInProgress = () => null;
          this.saveInProgress = () => {};
          this.clearInProgress = () => {};
          this.getInProgressState = () => null;
          this.saveInProgressState = () => {};
          this.clearInProgressState = () => {};
          this.getTodayResult = () => null;
          this.getResultForPuzzle = () => null;
          this.getPuzzleResult = () => null;
          this.isArchiveCompleted = () => false;
        },
        FootyLives: function () {
          this.get = () => lives;
          this.add = (n) => {
            addCalls++;
            lives += n || 1;
          };
          this.lose = () => {
            lives--;
          };
          this.isDead = () => lives <= 0;
        },
        FootyDropdown: function () {
          this.setData = () => {};
        },
        FootyModal: function () {
          this.show = () => {};
        },
        FootyWrongGuesses: function () {
          this.add = (x) => wrongSet.add(x);
          this.delete = (x) => wrongSet.delete(x);
          this.has = (x) => wrongSet.has(x);
          this.getAll = () => Array.from(wrongSet);
          this.restore = () => {};
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => {};
        },
      }
    ),
    FootyI18n: {
      t: (_k, _p, fb) => fb || '',
      tr: (_k, fb) => fb || '',
      isSpanish: () => false,
    },
  };
  top10Sandbox.window = top10Sandbox;
  vm.createContext(top10Sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
    top10Sandbox,
    { filename: 'games/footy-engine-kit.js' }
  );
  vm.runInContext(engineCode, top10Sandbox, { filename: 'games/footy-top10-engine.js' });

  const inst = top10Sandbox.FootyTop10.init({
    gameId: 'top_transfers',
    dataKey: 'transfers',
    varStoragePrefix: 'var_transfers_',
    getGameData: () => ttGame,
    allPlayers: [],
    puzzleNum: 1,
    puzzleId: 1,
    isBackInTime: false,
    initialLives: 5,
    getSortValue: ttConfig.getSortValue,
    parseVarApproval: ttConfig.parseVarApproval,
    renderRowCells: () => {},
    hintElementIds: () => [],
    getEndModalCopy: () => ({ title: '', message: '' }),
  });

  const rejectedOutcome = inst.handleVarApproved('Zero Fee', {
    fee_amount: 0,
    from_club: 'Chelsea',
    to_club: 'Arsenal',
  });
  assert.strictEqual(
    rejectedOutcome,
    false,
    'FootyTop10 handleVarApproved must return false on rejection'
  );
  assert.strictEqual(addCalls, 0, 'FootyTop10 must NOT refund a life on rejected VAR');
  assert.strictEqual(lives, 4, 'Life count must remain unchanged');
  assert.strictEqual(wrongSet.has('Zero Fee'), true, 'Wrong guess must remain in wrongGuesses');
  assert.strictEqual(ttGame.transfers.length, 1, 'Puzzle board must remain unchanged');

  console.log(
    '  ✓ top_transfers, top_scorers, and footy-top10-engine fail closed without refunding lives'
  );
}

function testClientFourNonTop10Engines() {
  // 1. anyone_but: getMatchingTableIndices & handleVarApproved
  {
    const getIdxSrc = extractFunctionFromSource(
      'src/engines/anyone_but.js',
      'getMatchingTableIndices'
    );
    const handleSrc = extractFunctionFromSource('src/engines/anyone_but.js', 'handleVarApproved');
    let addCalls = 0;
    const wrongDeleted = [];
    const ctx = {
      activeGameData: {
        excluded_player: 'Lionel Messi',
        tables: [
          { label: 'Played for BOTH Arsenal & Chelsea', answers: ['Ashley Cole'] },
          { label: 'Spanish with 50+ career goals', answers: ['David Villa'] },
          { label: 'French who played for Real Madrid', answers: ['Karim Benzema'] },
        ],
      },
      solvedAnswers: [new Set(), new Set(), new Set()],
      guessedPlayers: new Set(),
      allPlayersList: [],
      normalizePlayerName: normalizeStr,
      isSamePlayer: (a, b) => normalizeStr(a) === normalizeStr(b),
      isSpanish: () => false,
      livesCtrl: { add: () => addCalls++ },
      wrongGuessesCtrl: { delete: (x) => wrongDeleted.push(x) },
      FootyUI: {
        isSpanishLocale: () => false,
        toast: () => {},
        FootyCatalog: { findCached: () => null },
      },
      renderTables: () => {},
      updateScoreBar: () => {},
      persistence: { save: () => {} },
      checkWinCondition: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(`${getIdxSrc}\n${handleSrc}`, ctx);

    assert.deepStrictEqual(
      Array.from(
        ctx.getMatchingTableIndices('Unknown Player', { table_numbers: [99], reason: 'No match.' })
      ),
      [],
      'anyone_but must return [] on invalid table_numbers instead of falling back to unsolved table'
    );
    assert.deepStrictEqual(
      Array.from(
        ctx.getMatchingTableIndices('Lionel Messi', { table_numbers: [1], reason: 'Table 1' })
      ),
      [],
      'anyone_but must return [] for excluded player'
    );
    const rej = ctx.handleVarApproved('Unknown Player', {
      table_numbers: [99],
      reason: 'No match.',
    });
    assert.strictEqual(rej, false);
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(wrongDeleted.length, 0);
    assert.strictEqual(ctx.activeGameData.tables[0].answers.length, 1);

    const ok = ctx.handleVarApproved('Olivier Giroud', { table_numbers: [1], reason: 'Table 1' });
    assert.strictEqual(ok, true);
    assert.strictEqual(addCalls, 1);
  }

  // 2. passport_fc: handleVarApproved
  {
    const handleSrc = extractFunctionFromSource('src/engines/passport_fc.js', 'handleVarApproved');
    let addCalls = 0;
    const ctx = {
      activeGameData: {
        club: 'Arsenal',
        total_steps: 3,
        steps: [{ step_number: 1, nationality: 'Brazil' }],
      },
      activeStepIndex: 0,
      guessedPlayers: [],
      stepRecords: [],
      livesCtrl: { add: () => addCalls++ },
      wrongGuesses: { delete: () => {} },
      FootyUI: {
        normalizeStr,
        stripClubAffixes,
        isClubMatch,
        isNationalityMatch,
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      renderLadderUI: () => {},
      updateActiveStepPanel: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    assert.strictEqual(
      ctx.handleVarApproved('Wrong Player', { club: 'Chelsea', nationality: 'Spain' }),
      false,
      'passport_fc must reject mismatched club/nationality'
    );
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(ctx.activeStepIndex, 0);

    assert.strictEqual(
      ctx.handleVarApproved('Gilberto Silva', { club: 'Arsenal FC', nationality: 'Brazilian' }),
      true,
      'passport_fc must accept matching club and nationality'
    );
    assert.strictEqual(addCalls, 1);
    assert.strictEqual(ctx.activeStepIndex, 1);
  }

  // 3. player_chain: handleVarApproved
  {
    const handleSrc = extractFunctionFromSource('src/engines/player_chain.js', 'handleVarApproved');
    let addCalls = 0;
    const ctx = {
      activeGameData: {
        steps: [{ step_number: 1, active_clubs: ['Arsenal', 'Barcelona'] }],
      },
      activeStepIndex: 0,
      guessedPlayers: [],
      stepRecords: [],
      livesCtrl: { add: () => addCalls++ },
      wrongGuesses: { delete: () => {} },
      document: { getElementById: () => null, querySelectorAll: () => [] },
      FootyUI: {
        normalizeStr,
        stripClubAffixes,
        evidenceMentionsClub,
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      saveSessionProgress: () => {},
      renderChainUI: () => {},
      updateActiveStepPanel: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    assert.strictEqual(
      ctx.handleVarApproved('Partial Player', { club: 'Arsenal', reason: 'Played for Arsenal.' }),
      false,
      'player_chain must reject when a required club is missing'
    );
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(ctx.activeStepIndex, 0);

    assert.strictEqual(
      ctx.handleVarApproved('Thierry Henry', {
        club: 'Arsenal, Barcelona',
        reason: 'Played for Arsenal and Barcelona.',
      }),
      true,
      'player_chain must accept when all required clubs are evidenced'
    );
    assert.strictEqual(addCalls, 1);
    assert.strictEqual(ctx.activeStepIndex, 1);
  }

  // 4. this_and_that: handleVarApproved
  {
    const handleSrc = extractFunctionFromSource(
      'src/engines/this_and_that.js',
      'handleVarApproved'
    );
    let addCalls = 0;
    const ctx = {
      livesCtrl: { add: () => addCalls++ },
      wrongGuessesCtrl: { delete: () => {} },
      norm: normalizeStr,
      guessedPlayers: new Set(),
      validNormMap: {},
      validAnswerNames: ['Existing Player'],
      totalAnswers: 1,
      score: 0,
      document: {
        getElementById: () => ({ textContent: '', appendChild: () => {} }),
      },
      createAnswerCard: () => ({}),
      revealPlayerCard: () => {},
      isSpanish: () => false,
      FootyUI: { isSpanishLocale: () => false, toast: () => {} },
      persistence: { save: () => {} },
      endGame: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    assert.strictEqual(
      ctx.handleVarApproved('Empty Reason', { reason: '' }),
      false,
      'this_and_that must reject empty factual evidence'
    );
    assert.strictEqual(
      ctx.handleVarApproved('Default Reason', { reason: 'Appeal accepted after VAR review!' }),
      false,
      'this_and_that must reject generic default reason'
    );
    assert.strictEqual(
      ctx.handleVarApproved('Missing Statement B', {
        reason: 'Played for Real Madrid from 2001 to 2006.',
        statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
        statement_b_evidence: '',
      }),
      false,
      'this_and_that must reject missing statement_b_evidence'
    );
    assert.strictEqual(
      ctx.handleVarApproved('Short Statement A', {
        reason: 'Played for Real Madrid and won the World Cup.',
        statement_a_evidence: 'Madrid',
        statement_b_evidence: 'Won 1998 World Cup with France.',
      }),
      false,
      'this_and_that must reject short (< 8 chars) statement_a_evidence'
    );
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(ctx.score, 0);

    assert.strictEqual(
      ctx.handleVarApproved('Zinedine Zidane', {
        reason: 'Played for Real Madrid (2001-2006) and won the 1998 World Cup with France.',
        statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
        statement_b_evidence: 'Won the 1998 FIFA World Cup with France.',
      }),
      true,
      'this_and_that must accept concrete factual evidence for both statements'
    );
    assert.strictEqual(addCalls, 1);
    assert.strictEqual(ctx.score, 1);
  }

  console.log(
    '  ✓ anyone_but, passport_fc, player_chain, and this_and_that validate payloads before mutating state'
  );
}

function testVarUiClientRejection() {
  const varSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'var.js'), 'utf8');
  assert(
    varSrc.includes('const callbackOutcome = opts.onVarAccepted(result)') &&
      varSrc.includes('if (callbackOutcome === false)'),
    'src/footy-ui/js/var.js must inspect opts.onVarAccepted(result) return value'
  );
  // Ensure varState.successfulUses++ only runs inside `if (clientAccepted)`
  const checkIdx = varSrc.indexOf('const callbackOutcome = opts.onVarAccepted(result)');
  const incIdx = varSrc.indexOf('varState.successfulUses++');
  assert(
    checkIdx > 0 && incIdx > checkIdx,
    'opts.onVarAccepted(result) must be checked before incrementing varState.successfulUses'
  );
  console.log(
    '  ✓ src/footy-ui/js/var.js gates upheld UI and successfulUses on onVarAccepted return value'
  );
}

function testClubModesVarAndPolicyAlignment() {
  const { sandbox } = loadGasSandbox({
    accepted: true,
    reason: 'Verified club transfer',
    club: 'Ajax Amsterdam',
  });

  const allowedModes = [
    'top_transfers',
    'transfer_destination',
    'top_scorers',
    'club_connect',
    'player_chain',
    'passport_fc',
    'this_and_that',
    'anyone_but',
  ];
  const blockedModes = ['played_with', 'linem_up', 'teammates'];

  for (const mode of allowedModes) {
    assert.strictEqual(
      sandbox.validateVarPayload({ gameId: mode, guess: 'Test Guess' }),
      null,
      `GAS validateVarPayload must allow live-VAR mode '${mode}'`
    );
  }
  for (const mode of blockedModes) {
    const err = sandbox.validateVarPayload({ gameId: mode, guess: 'Test Guess' });
    assert.strictEqual(
      err,
      'Invalid or unsupported gameId',
      `GAS validateVarPayload must reject non-VAR mode '${mode}'`
    );
    const out = JSON.parse(
      sandbox
        .handleVarCheck({
          gameId: mode,
          puzzleNum: 1,
          theme: 'Test',
          guess: 'Test Guess',
          context: 'Test context',
        })
        .getContent()
    );
    assert.strictEqual(out.accepted, false, `${mode} handleVarCheck must not accept`);
    assert.strictEqual(out.isError, true, `${mode} handleVarCheck must return error`);
    assert.strictEqual(out.reason, 'Invalid or unsupported gameId');
  }

  const tdCriteria = sandbox.getVarGameCriteria_(
    'transfer_destination',
    'Cristiano Ronaldo',
    'Sporting CP'
  );
  assert(
    tdCriteria.includes('FROM club') &&
      tdCriteria.includes('FROM guessed club -> TO destination club'),
    'transfer_destination criteria must verify exact FROM -> TO step direction'
  );

  const ccCriteria = sandbox.getVarGameCriteria_('club_connect', 'Club Connect', 'Ajax Amsterdam');
  assert(
    ccCriteria.includes('ALL 5 required puzzle players') &&
      ccCriteria.includes('ANTI-SPOILER RULE'),
    'club_connect criteria must verify ALL 5 puzzle players and forbid spoiling hidden players'
  );

  const varSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'var.js'), 'utf8');
  assert(
    varSrc.includes("import { isVarSupportedGame } from './registry.js';") &&
      varSrc.includes('isVarSupportedGame(gameId)'),
    'src/footy-ui/js/var.js must delegate VAR eligibility to isVarSupportedGame(gameId) from ./registry.js'
  );
  const footyUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const regMatch = footyUiSrc.match(/const GAMES_REGISTRY = (\[[\s\S]*?\n\s*\]);/);
  assert(regMatch, 'games/footy-ui.js must define GAMES_REGISTRY');
  const registryEntries = vm.runInNewContext(`(${regMatch[1]})`);
  const supportsVarById = new Map(registryEntries.map((g) => [g.id, g.supportsVar]));
  for (const mode of allowedModes) {
    assert.strictEqual(
      supportsVarById.get(mode),
      true,
      `GAMES_REGISTRY must mark VAR-enabled mode '${mode}' with supportsVar: true`
    );
  }
  for (const mode of [...blockedModes, 'more_or_less']) {
    assert.strictEqual(
      supportsVarById.get(mode),
      false,
      `GAMES_REGISTRY must mark non-VAR mode '${mode}' with supportsVar: false`
    );
  }
  assert(
    varSrc.includes('payload.players') &&
      varSrc.includes('payload.revealedCount') &&
      varSrc.includes('payload.clubs') &&
      varSrc.includes('payload.destination_club') &&
      varSrc.includes('payload.transfer_year'),
    'src/footy-ui/js/var.js startVarReview must forward structured VAR payload fields'
  );

  const ccSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'engines', 'club_connect.js'), 'utf8');
  assert(
    ccSrc.includes('canVar: true') &&
      ccSrc.includes('onVarAccepted:') &&
      ccSrc.includes('syncPuzzleOverrides') &&
      ccSrc.includes('players: allPuzzlePlayers') &&
      ccSrc.includes('revealedCount: cardsAtGuess'),
    'src/engines/club_connect.js must wire live VAR, syncPuzzleOverrides, and structured players/revealedCount'
  );

  const tdSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'engines', 'transfer_destination.js'),
    'utf8'
  );
  assert(
    tdSrc.includes('canVar: true') &&
      tdSrc.includes('onVarAccepted:') &&
      tdSrc.includes('syncPuzzleOverrides') &&
      tdSrc.includes('destination_club: destClub') &&
      tdSrc.includes('transfer_year: transferYear'),
    'src/engines/transfer_destination.js must wire live VAR, syncPuzzleOverrides, and destination_club/transfer_year'
  );

  const pcSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'engines', 'player_chain.js'), 'utf8');
  assert(
    pcSrc.includes('clubs: Array.isArray(currStep.active_clubs)'),
    'src/engines/player_chain.js must forward structured clubs array'
  );

  const tmSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'engines', 'teammates.js'), 'utf8');
  assert(
    tmSrc.includes('FootyUI.showFeedback(') && tmSrc.includes('canVar: false'),
    'src/engines/teammates.js must call FootyUI.showFeedback with canVar: false'
  );

  console.log(
    '  ✓ 8-mode VAR allowlist, refined club-mode criteria, and engine VAR/Report-Issue wiring verified'
  );
}

function testClubConnectAndTransferDestinationGuards() {
  const fivePlayers = [
    'Andrea Pinamonti',
    'Stefano Sturaro',
    'Mateo Retegui',
    'Manolo Portanova',
    'Mattia Destro',
  ];

  // 1. club_connect: Turn-1 appeal with < 5 players fails closed
  assertRejectedCleanly(
    'club_connect fewer than 5 players',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 21,
        theme: 'Club Connect',
        guess: 'Inter',
        players: ['Andrea Pinamonti'],
        revealedCount: 1,
        context:
          'Revealed hint players (1): Andrea Pinamonti. Verify whether ALL listed hint players signed for "Inter".',
      },
      {
        accepted: true,
        club: 'Inter',
        reason: 'Andrea Pinamonti played for Inter.',
      }
    )
  );

  // 2. club_connect: empty club field fails closed
  assertRejectedCleanly(
    'club_connect empty club',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 22,
        theme: 'Club Connect',
        guess: 'Genoa',
        players: fivePlayers,
        revealedCount: 1,
        context: 'Revealed hint players (1/5): Andrea Pinamonti.',
      },
      {
        accepted: true,
        club: '',
        reason: 'All 5 players played for Genoa.',
      }
    )
  );

  // 3. club_connect: mismatched club fails closed
  assertRejectedCleanly(
    'club_connect mismatched club',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 23,
        theme: 'Club Connect',
        guess: 'Juventus',
        players: fivePlayers,
        revealedCount: 1,
        context: 'Revealed hint players (1/5): Andrea Pinamonti.',
      },
      {
        accepted: true,
        club: 'Genoa',
        reason: 'All 5 players played for Genoa.',
      }
    )
  );

  // 4. club_connect: rejection reason mentioning an unrevealed player gets scrubbed
  {
    const res = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 24,
        theme: 'Club Connect',
        guess: 'Inter',
        players: fivePlayers,
        revealedCount: 1,
        context: 'Revealed hint players (1/5): Andrea Pinamonti.',
      },
      {
        accepted: false,
        club: '',
        reason: 'Mateo Retegui never played for Inter.',
      }
    );
    assertRejectedCleanly('club_connect unrevealed spoiler scrub', res);
    assert(
      !res.response.reason.includes('Mateo Retegui'),
      `Expected unrevealed player name to be scrubbed from rejection reason, got: ${res.response.reason}`
    );
  }

  // 5. club_connect: missing or incomplete verified_players fails closed; valid all-5-player match passes and stages Pending
  assertRejectedCleanly(
    'club_connect missing verified_players fails closed',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 250,
        theme: 'Club Connect',
        guess: 'Genoa',
        players: fivePlayers,
        revealedCount: 2,
        context: 'Revealed hint players (2/5): Andrea Pinamonti, Stefano Sturaro.',
      },
      {
        accepted: true,
        club: 'Genoa CFC',
        reason: 'All 5 players signed for Genoa.',
      }
    )
  );
  assertRejectedCleanly(
    'club_connect incomplete verified_players (< 5) fails closed',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 251,
        theme: 'Club Connect',
        guess: 'Genoa',
        players: fivePlayers,
        revealedCount: 2,
        context: 'Revealed hint players (2/5): Andrea Pinamonti, Stefano Sturaro.',
      },
      {
        accepted: true,
        club: 'Genoa CFC',
        verified_players: fivePlayers.slice(0, 4),
        reason: 'All 5 players signed for Genoa.',
      }
    )
  );
  assertRejectedCleanly(
    'club_connect verified_players missing a required player fails closed',
    invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 252,
        theme: 'Club Connect',
        guess: 'Genoa',
        players: fivePlayers,
        revealedCount: 2,
        context: 'Revealed hint players (2/5): Andrea Pinamonti, Stefano Sturaro.',
      },
      {
        accepted: true,
        club: 'Genoa CFC',
        verified_players: [...fivePlayers.slice(0, 4), 'Wrong Player'],
        reason: 'All 5 players signed for Genoa.',
      }
    )
  );
  {
    const { response, sheets } = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 25,
        theme: 'Club Connect',
        guess: 'Genoa',
        players: fivePlayers,
        revealedCount: 2,
        context: 'Revealed hint players (2/5): Andrea Pinamonti, Stefano Sturaro.',
      },
      {
        accepted: true,
        club: 'Genoa CFC',
        verified_players: fivePlayers,
        reason: 'All 5 players signed for Genoa.',
      }
    );
    assert.strictEqual(response.accepted, true, 'Valid club_connect appeal should pass');
    assert.strictEqual(sheets['Puzzle Overrides']._rows.length, 2);
    assert.strictEqual(sheets['Puzzle Overrides']._rows[1][11], 'Pending');
  }

  // 6. transfer_destination: mismatched from_club, mismatched to_club, and reversed direction fail closed
  assertRejectedCleanly(
    'transfer_destination mismatched from_club',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 31,
        step_number: 1,
        destination_club: 'Napoli',
        transfer_year: '2025',
        theme: 'Sam Beukema',
        guess: 'AZ Alkmaar',
        context:
          'Transfer Destination Step 1 (2025): Sam Beukema transferred TO Napoli. Player guessed "AZ Alkmaar" as the previous club (FROM club) immediately before joining Napoli.',
      },
      {
        accepted: true,
        from_club: 'Bologna',
        to_club: 'Napoli',
        year: '2025',
        reason: 'Sam Beukema joined Napoli from Bologna in 2025.',
      }
    )
  );

  assertRejectedCleanly(
    'transfer_destination reversed direction',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 32,
        step_number: 1,
        destination_club: 'Napoli',
        transfer_year: '2025',
        theme: 'Sam Beukema',
        guess: 'Bologna',
        context:
          'Transfer Destination Step 1 (2025): Sam Beukema transferred TO Napoli. Player guessed "Bologna" as the previous club (FROM club) immediately before joining Napoli.',
      },
      {
        accepted: true,
        from_club: 'Napoli',
        to_club: 'Bologna',
        year: '2025',
        reason: 'Reversed transfer.',
      }
    )
  );

  // 7. transfer_destination: valid appeal passes and extracts step_number from context fallback
  {
    const { response, sheets } = invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 33,
        destination_club: 'Napoli',
        transfer_year: '2025',
        theme: 'Sam Beukema',
        guess: 'Bologna',
        context:
          'Transfer Destination Step 2 (2025): Sam Beukema transferred TO Napoli. Player guessed "Bologna" as the previous club (FROM club) immediately before joining Napoli.',
      },
      {
        accepted: true,
        from_club: 'Bologna FC',
        to_club: 'SSC Napoli',
        year: '2025',
        reason: 'Sam Beukema transferred from Bologna to Napoli in 2025.',
      }
    );
    assert.strictEqual(response.accepted, true, 'Valid transfer_destination appeal should pass');
    const ovHeaders = sheets['Puzzle Overrides']._rows[0];
    const stepIdx = ovHeaders.indexOf('Step Number');
    assert(stepIdx >= 0, 'Step Number column must exist in Puzzle Overrides');
    assert.strictEqual(
      sheets['Puzzle Overrides']._rows[1][stepIdx],
      2,
      'transfer_destination step_number fallback must extract Step 2 from context'
    );
  }

  console.log(
    '  ✓ club_connect and transfer_destination fail-closed guards, anti-spoiler scrub, and step fallback verified'
  );
}

function testPlayerChainStructuredAndFallbackParsing() {
  // 1. Brighton & Hove Albion via structured clubs array passes when valid
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 41,
        step_number: 2,
        clubs: ['Brighton & Hove Albion', 'Chelsea'],
        theme: 'Target Player: Moises Caicedo',
        guess: 'Marc Cucurella',
        context:
          'Player Chain Step 2. Constraint: Must have played for Brighton & Hove Albion & Chelsea.',
      },
      {
        accepted: true,
        club: 'Brighton & Hove Albion',
        reason: 'Marc Cucurella played for Brighton & Hove Albion and Chelsea.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Brighton & Hove Albion structured appeal should pass'
    );
  }

  // 2. Brighton & Hove Albion via legacy context fallback (omitting payload.clubs) passes when valid
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 42,
        step_number: 2,
        theme: 'Target Player: Moises Caicedo',
        guess: 'Marc Cucurella',
        context:
          'Player Chain Step 2. Constraint: Must have played for Brighton & Hove Albion & Chelsea.',
      },
      {
        accepted: true,
        club: 'Brighton & Hove Albion',
        reason: 'Marc Cucurella played for Brighton & Hove Albion and Chelsea.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Brighton & Hove Albion fallback context appeal should pass'
    );
  }

  // 3. Dotted club E. Frankfurt passes when valid (matching Eintracht Frankfurt) and fails when hallucinated
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 43,
        step_number: 2,
        clubs: ['E. Frankfurt', 'Real Madrid'],
        theme: 'Target Player: Luka Jovic',
        guess: 'Luka Jovic',
        context:
          'Player Chain Step 2. Constraint: Must have played for E. Frankfurt & Real Madrid.',
      },
      {
        accepted: true,
        club: 'Eintracht Frankfurt',
        reason: 'Luka Jovic played for Eintracht Frankfurt and Real Madrid.',
      }
    );
    assert.strictEqual(response.accepted, true, 'E. Frankfurt valid appeal should pass');
  }

  assertRejectedCleanly(
    'player_chain E. Frankfurt hallucinated reason',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 44,
        step_number: 2,
        theme: 'Target Player: Luka Jovic',
        guess: 'Fake Player',
        context:
          'Player Chain Step 2. Constraint: Must have played for E. Frankfurt & Real Madrid.',
      },
      {
        accepted: true,
        club: 'Real Madrid',
        reason: 'Played for Real Madrid and Espanyol in Spain.',
      }
    )
  );

  console.log(
    '  ✓ player_chain structured clubs & fallback parser handle Brighton & Hove Albion and E. Frankfurt accurately'
  );
}

function testNationalityModeAndThisAndThatStructuredGuards() {
  // 1. Server top_transfers Nationality Mode: missing or mismatched nationality fails closed
  assertRejectedCleanly(
    'server top_transfers nationality mode missing nationality',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 61,
        theme: 'Brazil',
        guess: 'Neymar',
        context:
          'Top transfers for Brazil players (nationality mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Neymar transferred from Barcelona to PSG for €222M.',
        stat: '€222.0M Transfer',
        fee_amount: 222000000,
        year: '2017',
        from_club: 'Barcelona',
        to_club: 'PSG',
        nationality: '',
      }
    )
  );
  assertRejectedCleanly(
    'server top_transfers nationality mode mismatched nationality',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 62,
        theme: 'Brazil',
        guess: 'Kylian Mbappe',
        context:
          'Top transfers for Brazil players (nationality mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Kylian Mbappe transferred from Monaco to PSG for €180M.',
        stat: '€180.0M Transfer',
        fee_amount: 180000000,
        year: '2018',
        from_club: 'AS Monaco',
        to_club: 'PSG',
        nationality: 'France',
      }
    )
  );
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 63,
        theme: 'Brazil',
        guess: 'Neymar',
        context:
          'Top transfers for Brazil players (nationality mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Neymar transferred from Barcelona to PSG for €222M.',
        stat: '€222.0M Transfer',
        fee_amount: 222000000,
        year: '2017',
        from_club: 'Barcelona',
        to_club: 'PSG',
        nationality: 'Brazilian',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid top_transfers nationality mode appeal should pass'
    );
  }

  // 2. Client top_transfers Nationality Mode: missing or mismatched nationality fails closed
  const ttConfig = extractTop10Config('src/engines/top_transfers.js');
  const natGame = {
    name: 'Brazil',
    mode: 'nationality',
    transfers: [{ player_name: 'Cut', transfer_fee: '40000000' }],
  };
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Neymar',
      { fee_amount: 222000000, from_club: 'Barcelona', to_club: 'PSG', nationality: '' },
      natGame
    ),
    null,
    'client top_transfers nationality mode must reject missing nationality'
  );
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Kylian Mbappe',
      { fee_amount: 180000000, from_club: 'Monaco', to_club: 'PSG', nationality: 'France' },
      natGame
    ),
    null,
    'client top_transfers nationality mode must reject mismatched nationality'
  );
  const natOk = ttConfig.parseVarApproval(
    'Neymar',
    {
      fee_amount: 222000000,
      year: '2017',
      from_club: 'Barcelona',
      to_club: 'PSG',
      nationality: 'Brazilian',
    },
    natGame
  );
  assert(
    natOk && natOk.sortValue === 222000000,
    'client top_transfers nationality mode should pass'
  );

  // 3. Server this_and_that: missing or short statement_a_evidence / statement_b_evidence fails closed
  assertRejectedCleanly(
    'server this_and_that missing statement_a_evidence',
    invokeVarCheck(
      {
        gameId: 'this_and_that',
        puzzleNum: 64,
        theme: 'Played for Real Madrid & Won World Cup',
        guess: 'Zinedine Zidane',
        context:
          'This & That intersection challenge. Statement A: "Played for Real Madrid", Statement B: "Won World Cup".',
      },
      {
        accepted: true,
        reason: 'Played for Real Madrid (2001-2006) and won the 1998 World Cup with France.',
        statement_a_evidence: '',
        statement_b_evidence: 'Won the 1998 FIFA World Cup with France.',
      }
    )
  );
  assertRejectedCleanly(
    'server this_and_that missing statement_b_evidence',
    invokeVarCheck(
      {
        gameId: 'this_and_that',
        puzzleNum: 65,
        theme: 'Played for Real Madrid & Won World Cup',
        guess: 'Zinedine Zidane',
        context:
          'This & That intersection challenge. Statement A: "Played for Real Madrid", Statement B: "Won World Cup".',
      },
      {
        accepted: true,
        reason: 'Played for Real Madrid (2001-2006) and won the 1998 World Cup with France.',
        statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
        statement_b_evidence: '1998',
      }
    )
  );
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'this_and_that',
        puzzleNum: 66,
        theme: 'Played for Real Madrid & Won World Cup',
        guess: 'Zinedine Zidane',
        context:
          'This & That intersection challenge. Statement A: "Played for Real Madrid", Statement B: "Won World Cup".',
      },
      {
        accepted: true,
        reason: 'Played for Real Madrid (2001-2006) and won the 1998 World Cup with France.',
        statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
        statement_b_evidence: 'Won the 1998 FIFA World Cup with France.',
      }
    );
    assert.strictEqual(response.accepted, true, 'Valid this_and_that appeal should pass');
    assert.strictEqual(response.statement_a_evidence, 'Played for Real Madrid from 2001 to 2006.');
    assert.strictEqual(response.statement_b_evidence, 'Won the 1998 FIFA World Cup with France.');
  }

  // Verify this_and_that.js no longer instructs Gemini to set verified=true
  const tatSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'engines', 'this_and_that.js'),
    'utf8'
  );
  assert(
    !tatSrc.includes('verified=true'),
    'src/engines/this_and_that.js must not contain conflicting verified=true prompt instruction'
  );

  console.log(
    '  ✓ top_transfers Nationality Mode and this_and_that structured evidence guards fail closed on server and client'
  );
}

function testRivalClubRejectionAndAliasMatching() {
  const { sandbox } = loadGasSandbox({});

  const rivalPairs = [
    ['AC Milan', 'Inter Milan'],
    ['Inter Miami', 'Inter'],
    ['Club Brugge', 'Cercle Brugge'],
    ['FC Barcelona', 'Barcelona SC'],
    ['Arsenal', 'Arsenal de Sarandi'],
    ['Liverpool', 'Liverpool Montevideo'],
  ];

  for (const [clubA, clubB] of rivalPairs) {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(clubA, clubB),
      false,
      `GAS clubMatchesTheme_ must reject rival/homonym pair: "${clubA}" vs "${clubB}"`
    );
    assert.strictEqual(
      sandbox.clubMatchesTheme_(clubB, clubA),
      false,
      `GAS clubMatchesTheme_ must reject rival/homonym pair: "${clubB}" vs "${clubA}"`
    );
    assert.strictEqual(
      isClubMatch(clubA, clubB),
      false,
      `FootyUI.isClubMatch must reject rival/homonym pair: "${clubA}" vs "${clubB}"`
    );
    assert.strictEqual(
      isClubMatch(clubB, clubA),
      false,
      `FootyUI.isClubMatch must reject rival/homonym pair: "${clubB}" vs "${clubA}"`
    );
  }

  const officialAliasPairs = [
    ['Inter', 'Inter Milan'],
    ['Internazionale', 'Inter Milan'],
    ['FC Internazionale Milano', 'Inter'],
    ['Man Utd', 'Manchester United'],
    ['PSG', 'Paris Saint-Germain'],
    ['Spurs', 'Tottenham Hotspur'],
    ['Arsenal', 'Arsenal FC'],
    ['FC Barcelona', 'Barca'],
    ['Club Brugge', 'Bruges'],
  ];

  for (const [aliasA, aliasB] of officialAliasPairs) {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(aliasA, aliasB),
      true,
      `GAS clubMatchesTheme_ must accept official alias pair: "${aliasA}" <-> "${aliasB}"`
    );
    assert.strictEqual(
      sandbox.clubMatchesTheme_(aliasB, aliasA),
      true,
      `GAS clubMatchesTheme_ must accept official alias pair: "${aliasB}" <-> "${aliasA}"`
    );
    assert.strictEqual(
      isClubMatch(aliasA, aliasB),
      true,
      `FootyUI.isClubMatch must accept official alias pair: "${aliasA}" <-> "${aliasB}"`
    );
    assert.strictEqual(
      isClubMatch(aliasB, aliasA),
      true,
      `FootyUI.isClubMatch must accept official alias pair: "${aliasB}" <-> "${aliasA}"`
    );
  }
  assert.strictEqual(
    sandbox.clubMatchesTheme_('Genoa CFC', 'Genoa'),
    true,
    'GAS clubMatchesTheme_ must accept Genoa CFC <-> Genoa'
  );

  // Verify client top_transfers rejects rival club substitution (AC Milan vs Inter Milan)
  const ttConfig = extractTop10Config('src/engines/top_transfers.js');
  const acMilanGame = {
    name: 'AC Milan',
    mode: 'club',
    transfers: [{ player_name: 'Cut', transfer_fee: '20000000' }],
  };
  assert.strictEqual(
    ttConfig.parseVarApproval(
      'Romelu Lukaku',
      { fee_amount: 74000000, from_club: 'Manchester United', to_club: 'Inter Milan' },
      acMilanGame
    ),
    null,
    'client top_transfers must reject Inter Milan for AC Milan club mode'
  );

  console.log(
    '  ✓ clubMatchesTheme_ and FootyUI.isClubMatch reject all 6 rival/homonym pairs and accept official aliases'
  );
}

function testClubConnectAntiSpoilerSurnameRedaction() {
  const playersWithMbappe = [
    'Achraf Hakimi',
    'Kylian Mbappé',
    'Marco Verratti',
    'Frenkie de Jong',
    'Virgil van Dijk',
  ];

  // Surname-only leak ("Mbappe") for hidden "Kylian Mbappé" must be redacted
  {
    const res = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 71,
        theme: 'Club Connect',
        guess: 'Arsenal',
        players: playersWithMbappe,
        revealedCount: 1,
        context: 'Revealed hint players (1/5): Achraf Hakimi.',
      },
      {
        accepted: false,
        club: '',
        reason: 'Mbappe never played for Arsenal.',
      }
    );
    assertRejectedCleanly('club_connect surname-only leak redaction', res);
    assert(
      !res.response.reason.toLowerCase().includes('mbappe'),
      `Expected surname-only leak "Mbappe" to be redacted, got: ${res.response.reason}`
    );
  }

  // Common particles ("de", "van") should not falsely trigger redaction
  {
    const res = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 72,
        theme: 'Club Connect',
        guess: 'Real Madrid',
        players: playersWithMbappe,
        revealedCount: 1,
        context: 'Revealed hint players (1/5): Achraf Hakimi.',
      },
      {
        accepted: false,
        club: '',
        reason: 'Not all players represented Real Madrid de Espana in senior football.',
      }
    );
    assertRejectedCleanly('club_connect particle non-spoiler preserved', res);
    assert.strictEqual(
      res.response.reason,
      'Not all players represented Real Madrid de Espana in senior football.'
    );
  }

  console.log(
    '  ✓ Club Connect anti-spoiler redaction catches surname-only leaks while ignoring common particles'
  );
}

function testAbbreviatedClubsServerClientParity() {
  const { sandbox } = loadGasSandbox({});

  const abbreviatedClubs = [
    ['Atl. Madrileño', 'Played for Atlético Madrileño in 2021.'],
    ['Atl. Nacional', 'Won Copa Libertadores with Atlético Nacional.'],
    ['C. Rizespor', 'Transferred to Çaykur Rizespor in 2022.'],
    ['E. Frankfurt', 'Scored 20 goals for Eintracht Frankfurt.'],
    ['F. Düsseldorf', 'Loaned to Fortuna Düsseldorf in 2019.'],
    ['G. Bordeaux', 'Started career at Girondins de Bordeaux.'],
    ['Indep. Santa Fe', 'Played for Independiente Santa Fe in Colombia.'],
    ['Ph. Union Acad', 'Graduated from Philadelphia Union Academy.'],
    ['Vit. Guimarães', 'Signed for Vitória Guimarães in 2020.'],
  ];

  for (const [abbrevClub, fullEvidence] of abbreviatedClubs) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(fullEvidence, abbrevClub),
      true,
      `GAS evidenceMentionsClub_ must match "${abbrevClub}" against "${fullEvidence}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(fullEvidence, abbrevClub),
      true,
      `FootyUI.evidenceMentionsClub must match "${abbrevClub}" against "${fullEvidence}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_('Played only for Real Madrid and Chelsea.', abbrevClub),
      false,
      `GAS evidenceMentionsClub_ must reject unrelated evidence for "${abbrevClub}"`
    );
    assert.strictEqual(
      evidenceMentionsClub('Played only for Real Madrid and Chelsea.', abbrevClub),
      false,
      `FootyUI.evidenceMentionsClub must reject unrelated evidence for "${abbrevClub}"`
    );
  }

  // Verify player_chain.js handleVarApproved accepts abbreviated clubs with full-name evidence
  const handleSrc = extractFunctionFromSource('src/engines/player_chain.js', 'handleVarApproved');
  let addCalls = 0;
  const ctx = {
    activeGameData: {
      steps: [{ step_number: 1, active_clubs: ['E. Frankfurt', 'Vit. Guimarães', 'G. Bordeaux'] }],
    },
    activeStepIndex: 0,
    guessedPlayers: [],
    stepRecords: [],
    livesCtrl: { add: () => addCalls++ },
    wrongGuesses: { delete: () => {} },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    FootyUI: { normalizeStr, stripClubAffixes, evidenceMentionsClub, toast: () => {} },
    FootyI18n: { t: () => '' },
    saveSessionProgress: () => {},
    renderChainUI: () => {},
    updateActiveStepPanel: () => {},
    persistence: { save: () => {} },
    endGame: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(handleSrc, ctx);

  assert.strictEqual(
    ctx.handleVarApproved('Abbrev Test Player', {
      club: 'Eintracht Frankfurt',
      reason: 'Played for Eintracht Frankfurt, Vitória Guimarães, and Girondins de Bordeaux.',
    }),
    true,
    'player_chain.js must accept server-approved abbreviated clubs'
  );
  assert.strictEqual(addCalls, 1);

  console.log(
    '  ✓ FootyUI.evidenceMentionsClub and GAS evidenceMentionsClub_ agree on all 9 abbreviated clubs from daily_player_chain_games.csv'
  );
}

function testNormalizeVarTextLatinFoldingParity() {
  const { sandbox } = loadGasSandbox({});
  const clientNormalize = normalizeStr;

  const samples = [
    'Martin Ødegaard',
    'SønderjyskE',
    'Łukasz Piszczek',
    'Michał Probierz',
    'Pascal Groß',
    'Luka Đorđević',
    'İlkay Gündoğan',
    'Çaykur Rizespor',
    'Kılıç',
    'Ævar',
    'Cœur',
    'Þórður',
    'Brighton & Hove Albion',
    'Vit. Guimarães',
  ];

  for (const s of samples) {
    assert.strictEqual(
      sandbox.normalizeVarText_(s),
      clientNormalize(s),
      `normalizeVarText_ mismatch for "${s}"`
    );
  }
  console.log(
    '  ✓ normalizeVarText_ folds ø, ł, ß, đ, ı, æ, œ, þ identically to src/footy-ui/js/normalization.js'
  );
}

function testCanonicalNationalityTaxonomyExhaustive() {
  const { sandbox } = loadGasSandbox({});
  const tax = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data', 'nationality_taxonomy.json'), 'utf8')
  );
  const nations = tax.nations;
  assert.strictEqual(nations.length, 230, 'Expected 230 nations in nationality_taxonomy.json');

  // 1. 0 false positives across all 230 x 229 distinct canonical nation pairs
  let falsePositives = 0;
  for (let i = 0; i < nations.length; i++) {
    for (let j = i + 1; j < nations.length; j++) {
      const a = nations[i].canonical_name;
      const b = nations[j].canonical_name;
      if (sandbox.nationalityMatches_(a, b) || sandbox.nationalityMatches_(b, a)) {
        falsePositives++;
        assert.fail(`False positive nationality collision: "${a}" <-> "${b}"`);
      }
    }
  }
  assert.strictEqual(falsePositives, 0);

  // Explicitly verify the 11 previously colliding nation pairs
  const collisionPairs = [
    ['Oman', 'Romania'],
    ['Mali', 'Somalia'],
    ['Niger', 'Nigeria'],
    ['Ireland', 'Northern Ireland'],
    ['Congo', 'DR Congo'],
    ['Dominica', 'Dominican Republic'],
    ['Guinea', 'Guinea-Bissau'],
    ['Guinea', 'Equatorial Guinea'],
    ['Guinea', 'Papua New Guinea'],
    ['Sudan', 'South Sudan'],
    ['Samoa', 'American Samoa'],
  ];
  for (const [a, b] of collisionPairs) {
    assert.strictEqual(sandbox.nationalityMatches_(a, b), false, `${a} must not match ${b}`);
    assert.strictEqual(sandbox.nationalityMatches_(b, a), false, `${b} must not match ${a}`);
  }

  // 2. 100% match rate on all 96 aliases and 230 demonyms
  let aliasCount = 0;
  let demonymCount = 0;
  for (const n of nations) {
    assert.strictEqual(
      sandbox.nationalityMatches_(n.canonical_name, n.canonical_name),
      true,
      `Self-match failed for "${n.canonical_name}"`
    );
    if (n.demonym) {
      demonymCount++;
      assert.strictEqual(
        sandbox.nationalityMatches_(n.demonym, n.canonical_name),
        true,
        `Demonym "${n.demonym}" must match "${n.canonical_name}"`
      );
      assert.strictEqual(
        sandbox.nationalityMatches_(n.canonical_name, n.demonym),
        true,
        `"${n.canonical_name}" must match demonym "${n.demonym}"`
      );
    }
    for (const alias of n.aliases || []) {
      aliasCount++;
      assert.strictEqual(
        sandbox.nationalityMatches_(alias, n.canonical_name),
        true,
        `Alias "${alias}" must match "${n.canonical_name}"`
      );
      assert.strictEqual(
        sandbox.nationalityMatches_(n.canonical_name, alias),
        true,
        `"${n.canonical_name}" must match alias "${alias}"`
      );
    }
  }
  assert.strictEqual(aliasCount, 96, 'Expected 96 aliases in nationality_taxonomy.json');
  assert.strictEqual(demonymCount, 230, 'Expected 230 demonyms in nationality_taxonomy.json');
  assert.strictEqual(sandbox.nationalityMatches_('Bosnian', 'Bosnia and Herzegovina'), true);
  assert.strictEqual(sandbox.nationalityMatches_('Cabo Verde', 'Cape Verde'), true);

  console.log(
    `  ✓ nationalityMatches_ achieves 0 false positives across all ${nations.length} nations and 100% on ${aliasCount} aliases & ${demonymCount} demonyms`
  );
}

function testCanonicalClubAliasesExhaustive() {
  const { sandbox } = loadGasSandbox({});
  const cfg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data', 'aliases_config.json'), 'utf8')
  );
  const groups = cfg.clubs.groups;
  assert.strictEqual(groups.length, 345, 'Expected 345 club groups in aliases_config.json');

  let aliasCount = 0;
  for (const g of groups) {
    for (const alias of g.aliases || []) {
      aliasCount++;
      assert.strictEqual(
        sandbox.clubMatchesTheme_(alias, g.display_name),
        true,
        `GAS clubMatchesTheme_ failed for "${alias}" -> "${g.display_name}"`
      );
      assert.strictEqual(
        sandbox.clubMatchesTheme_(g.display_name, alias),
        true,
        `GAS clubMatchesTheme_ failed for "${g.display_name}" -> "${alias}"`
      );
      assert.strictEqual(
        CLIENT_NORM.canonicalClub(alias),
        CLIENT_NORM.canonicalClub(g.display_name),
        `Client canonicalClub mismatch for "${alias}" vs "${g.display_name}"`
      );
      assert.strictEqual(
        isClubMatch(alias, g.display_name),
        true,
        `Client isClubMatch failed for "${alias}" -> "${g.display_name}"`
      );
    }
  }
  assert.strictEqual(aliasCount, 432, 'Expected 432 club aliases in aliases_config.json');

  // Homonyms remain strictly distinct
  assert.notStrictEqual(
    CLIENT_NORM.canonicalClub('AC Milan'),
    CLIENT_NORM.canonicalClub('Inter Milan')
  );
  assert.notStrictEqual(
    CLIENT_NORM.canonicalClub('FC Barcelona'),
    CLIENT_NORM.canonicalClub('Barcelona SC')
  );
  assert.notStrictEqual(
    CLIENT_NORM.canonicalClub('New York'),
    CLIENT_NORM.canonicalClub('New York City')
  );
  assert.notStrictEqual(
    CLIENT_NORM.canonicalClub('New York Red Bulls'),
    CLIENT_NORM.canonicalClub('New York City')
  );
  assert.notStrictEqual(
    CLIENT_NORM.canonicalClub('Real Racing Club de Santander'),
    CLIENT_NORM.canonicalClub('Racing Club')
  );
  assert.strictEqual(sandbox.clubMatchesTheme_('AC Milan', 'Inter Milan'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('FC Barcelona', 'Barcelona SC'), false);

  // Ambiguous short-affix stems must not collapse distinct clubs into major European clubs
  const isolatedClubPairs = [
    ['Atlético CP', 'Atletico Madrid'],
    ['Atletico CP', 'Atletico Madrid'],
    ['FC Inter', 'Inter Milan'],
    ['Sporting FC', 'Sporting CP'],
    ['Vitória FC', 'EC Vitória'],
    ['Athletic FC', 'Athletic Bilbao'],
  ];
  for (const [distinctClub, majorClub] of isolatedClubPairs) {
    assert.notStrictEqual(
      CLIENT_NORM.canonicalClub(distinctClub),
      CLIENT_NORM.canonicalClub(majorClub),
      `Client canonicalClub must keep "${distinctClub}" distinct from "${majorClub}"`
    );
    assert.strictEqual(
      isClubMatch(distinctClub, majorClub),
      false,
      `Client isClubMatch must reject "${distinctClub}" vs "${majorClub}"`
    );
    assert.notStrictEqual(
      sandbox.canonicalVarClub_(distinctClub),
      sandbox.canonicalVarClub_(majorClub),
      `GAS canonicalVarClub_ must keep "${distinctClub}" distinct from "${majorClub}"`
    );
    assert.strictEqual(
      sandbox.clubMatchesTheme_(distinctClub, majorClub),
      false,
      `GAS clubMatchesTheme_ must reject "${distinctClub}" vs "${majorClub}"`
    );
  }
  // Valid club aliases and Brazilian state suffixes must still resolve as expected
  assert.strictEqual(CLIENT_NORM.canonicalClub('Arsenal FC'), 'arsenal');
  assert.strictEqual(CLIENT_NORM.canonicalClub('Real Madrid CF'), 'real madrid');
  assert.strictEqual(CLIENT_NORM.canonicalClub('FC Porto'), 'fc porto');
  assert.strictEqual(CLIENT_NORM.canonicalClub('Sporting CP'), 'sporting cp');
  assert.strictEqual(CLIENT_NORM.canonicalClub('Atletico de Madrid'), 'atletico madrid');
  assert.strictEqual(CLIENT_NORM.canonicalClub('Porto-SC'), 'porto sc');
  assert.strictEqual(sandbox.canonicalVarClub_('Real Madrid CF'), 'real madrid');
  assert.strictEqual(sandbox.canonicalVarClub_('Porto-SC'), 'porto sc');

  console.log(
    `  ✓ clubMatchesTheme_ and canonicalClub match 100% of ${aliasCount} club aliases across ${groups.length} groups while preserving homonyms and affix guards`
  );
}

function testEvidenceMentionsClubWordBoundaryAndAliases() {
  const { sandbox } = loadGasSandbox({});

  const falsePositiveCases = [
    ['Romelu Lukaku starred for Inter Milan in Serie A.', 'AC Milan'],
    ['Inter Milan', 'AC Milan'],
    ['Played in the French second division.', 'FC Sion'],
    ['Romario scored over 700 career goals.', 'AS Roma'],
    ['Played for Barcelona SC in Ecuador.', 'FC Barcelona'],
    ['Joined Inter Miami in MLS.', 'Inter Milan'],
    ['Played for Espanyol Barcelona in La Liga.', 'FC Barcelona'],
    ['Started at Liverpool Montevideo in Uruguay.', 'Liverpool'],
    ['Played for Cercle Brugge in Belgium.', 'Club Brugge'],
  ];

  for (const [evidence, club] of falsePositiveCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      false,
      `GAS evidenceMentionsClub_ must reject "${club}" in "${evidence}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(evidence, club),
      false,
      `Client evidenceMentionsClub must reject "${club}" in "${evidence}"`
    );
  }

  const aliasAcceptCases = [
    ['Scored 15 goals for Wolves in the Premier League.', 'Wolverhampton Wanderers'],
    ['Won Ligue 1 titles with PSG.', 'Paris Saint-Germain'],
    ['Captained Spurs in the Champions League.', 'Tottenham Hotspur'],
    ['Won La Liga with Barça in 2015.', 'FC Barcelona'],
    ['Played for Hull in the Championship.', 'Hull City'],
    ['Joined E. Frankfurt in 2021.', 'Eintracht Frankfurt'],
  ];

  for (const [evidence, club] of aliasAcceptCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      true,
      `GAS evidenceMentionsClub_ must accept "${club}" in "${evidence}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(evidence, club),
      true,
      `Client evidenceMentionsClub must accept "${club}" in "${evidence}"`
    );
  }

  // End-to-end player_chain VAR check rejects Inter Milan when AC Milan is required
  assertRejectedCleanly(
    'player_chain Inter Milan must not satisfy AC Milan',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 91,
        theme: 'Target Player: Paolo Maldini',
        guess: 'Romelu Lukaku',
        clubs: ['AC Milan', 'Chelsea'],
        context: 'Player Chain Step 1. Constraint: Must have played for AC Milan & Chelsea.',
      },
      {
        accepted: true,
        club: 'Inter Milan',
        reason: 'Romelu Lukaku played for Inter Milan and Chelsea.',
      }
    )
  );

  // End-to-end player_chain VAR check accepts canonical club aliases (Wolves & Spurs)
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 92,
        theme: 'Target Player: Robbie Keane',
        guess: 'Matt Doherty',
        clubs: ['Wolverhampton Wanderers', 'Tottenham Hotspur'],
        context:
          'Player Chain Step 1. Constraint: Must have played for Wolverhampton Wanderers & Tottenham Hotspur.',
      },
      {
        accepted: true,
        club: 'Wolves',
        reason: 'Matt Doherty played for Wolves and Spurs in the Premier League.',
      }
    );
    assert.strictEqual(response.accepted, true, 'player_chain must accept Wolves & Spurs aliases');
  }

  console.log(
    '  ✓ evidenceMentionsClub_ and evidenceMentionsClub enforce word boundaries, mask competing clubs, and support canonical aliases'
  );
}

function testCommaFeeParsingReasonIsolationAndFailClosedMode() {
  const { sandbox } = loadGasSandbox({});

  assert.strictEqual(sandbox.parseNumericFee('850,000', ''), 850000);
  assert.strictEqual(sandbox.parseNumericFee('17,500,000', ''), 17500000);
  assert.strictEqual(sandbox.parseNumericFee('€850,000', ''), 850000);
  assert.strictEqual(sandbox.parseNumericFee('€17,500,000', ''), 17500000);
  assert.strictEqual(sandbox.parseNumericFee(0, '€850,000 Transfer'), 850000);
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('Cutoff: €850,000'), 850000);

  // 1. Comma-separated low fee must NOT be scaled to €850M
  assertRejectedCleanly(
    'top_transfers 850,000 fee below 50M cutoff',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 93,
        theme: 'Arsenal',
        guess: 'Low Fee Player',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €50.0M.',
      },
      {
        accepted: true,
        reason: 'Signed for €850,000 which is below the €50M cutoff.',
        stat: '€850,000 Transfer',
        fee_amount: '850,000',
        from_club: 'Lens',
        to_club: 'Arsenal',
      }
    )
  );

  // 2. Cutoff fee mentioned in varResult.reason must NEVER be used as actualFee
  assertRejectedCleanly(
    'top_transfers ignores cutoff fee in varResult.reason',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 94,
        theme: 'Arsenal',
        guess: 'Cutoff Leak Player',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €50.0M.',
      },
      {
        accepted: true,
        reason: 'The 10th-place cutoff fee is €50M and the transfer fee was undisclosed.',
        stat: '',
        fee_amount: 0,
        from_club: 'Lyon',
        to_club: 'Arsenal',
      }
    )
  );

  // 3. Fail-closed mode detection: context omitting both club and nationality mode indicators must reject
  assertRejectedCleanly(
    'top_transfers missing both club and nationality mode indicators',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 95,
        theme: 'Arsenal',
        guess: 'Ambiguous Mode Player',
        context: 'Top transfers puzzle for Arsenal. 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Transferred for €80M.',
        stat: '€80.0M Transfer',
        fee_amount: 80000000,
        from_club: 'Chelsea',
        to_club: 'Real Madrid',
        nationality: 'France',
      }
    )
  );

  console.log(
    '  ✓ parseNumericFee handles thousands commas, top_transfers isolates varResult.reason, and unknown mode fails closed'
  );
}

function testTransferDestinationDottedClubNames() {
  const { sandbox } = loadGasSandbox({});

  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1 (2024): Morgan Guilavogui transferred TO FC St. Pauli. Player guessed "Lens" as the previous club (FROM club) immediately before joining FC St. Pauli.'
    ),
    'FC St. Pauli'
  );
  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1 (2023): Luca Waldschmidt transferred TO 1. FC Köln. Player guessed "VfL Wolfsburg" as the previous club (FROM club) immediately before joining 1. FC Köln.'
    ),
    '1. FC Köln'
  );
  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1: Player transferred TO FC St. Pauli.'
    ),
    'FC St. Pauli'
  );
  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1: Player transferred TO 1. FC Köln.'
    ),
    '1. FC Köln'
  );
  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1: Player transferred TO FC St. Pauli. Verify previous club.'
    ),
    'FC St. Pauli'
  );
  assert.strictEqual(
    sandbox.parseTransferDestinationClubFromContext_(
      'Transfer Destination Step 1: Player transferred TO 1. FC Köln. Verify previous club.'
    ),
    '1. FC Köln'
  );

  // End-to-end transfer_destination VAR check with dotted club names when destination_club is omitted
  for (const [idx, club] of [
    [96, 'FC St. Pauli'],
    [97, '1. FC Köln'],
  ]) {
    const { response } = invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: idx,
        theme: 'Dotted Club Player',
        guess: 'Hamburger SV',
        context: `Transfer Destination Step 1 (2024): Dotted Club Player transferred TO ${club}. Player guessed "Hamburger SV" as the previous club (FROM club) immediately before joining ${club}.`,
      },
      {
        accepted: true,
        from_club: 'Hamburger SV',
        to_club: club,
        reason: `Transferred from Hamburger SV to ${club} in 2024.`,
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      `transfer_destination must accept dotted destination club "${club}"`
    );
  }

  console.log(
    '  ✓ parseTransferDestinationClubFromContext_ preserves FC St. Pauli and 1. FC Köln without truncation'
  );
}

function testHardenedFeeParsersGoalIsolationCriteriaAndAliases() {
  const { sandbox } = loadGasSandbox({});

  // 1. Bare dots & non-finite inputs return 0 instead of NaN; approx. & European decimal commas parse cleanly
  assert.strictEqual(sandbox.parseNumericFee('€.', ''), 0);
  assert.strictEqual(sandbox.parseNumericFee('..', ''), 0);
  assert.strictEqual(sandbox.parseNumericFee(NaN, ''), 0);
  assert.strictEqual(sandbox.parseNumericFee(Infinity, ''), 0);
  assert.strictEqual(sandbox.parseNumericFee('approx. €60,5M', ''), 60500000);
  assert.strictEqual(sandbox.parseNumericFee('approx. €60M', ''), 60000000);
  assert.strictEqual(sandbox.parseNumericFee(0, 'Signed for approx. €42,5M'), 42500000);
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('cutoff: €.'), 0);
  assert.strictEqual(sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €.'), 0);
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is approx. €23,5M'),
    23500000
  );

  // End-to-end top_transfers rejects bare dot fee and bare dot cutoff fail-closed
  assertRejectedCleanly(
    'top_transfers bare dot fee_amount',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 98,
        theme: 'Arsenal',
        guess: 'Dot Fee Player',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Verified transfer.',
        stat: '€.',
        fee_amount: '€.',
        from_club: 'Chelsea',
        to_club: 'Arsenal',
      }
    )
  );
  assertRejectedCleanly(
    'top_transfers bare dot cutoff',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 99,
        theme: 'Arsenal',
        guess: 'Dot Cutoff Player',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €.',
      },
      {
        accepted: true,
        reason: 'Verified transfer.',
        stat: '€50.0M Transfer',
        fee_amount: 50000000,
        from_club: 'Chelsea',
        to_club: 'Arsenal',
      }
    )
  );

  // 2. top_scorers excludes varResult.reason so quoted cutoff numbers cannot satisfy threshold
  assertRejectedCleanly(
    'top_scorers goals=0 with quoted cutoff in reason',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 100,
        theme: 'Premier League 2023/24',
        guess: 'Quoted Cutoff Player',
        context: 'Top goalscorers for Premier League 2023/24. 10th-place cutoff is 15 goals.',
      },
      {
        accepted: true,
        reason: 'The puzzle cutoff is 15 goals, but this player scored fewer.',
        stat: '',
        goals: 0,
      }
    )
  );

  // 3. getVarGameCriteria_('transfer_destination') enforces paid permanent senior transfers
  const tdCriteria = sandbox.getVarGameCriteria_(
    'transfer_destination',
    'Kylian Mbappe',
    'AS Monaco'
  );
  assert(
    /paid permanent senior transfer/i.test(tdCriteria),
    'transfer_destination criteria must require paid permanent senior transfers'
  );
  assert(
    /loans,\s*loan returns,\s*and free transfers are STRICTLY EXCLUDED/i.test(tdCriteria),
    'transfer_destination criteria must explicitly reject loans, loan returns, and free transfers'
  );
  assert(
    !/including[^.\n]*free transfers/i.test(tdCriteria),
    'transfer_destination criteria must no longer allow free transfers/loans'
  );

  // 4. All 6 Transfermarkt abbreviations match canonical clubs without cross-club collisions
  const aliasPairs = [
    ['Dep. La Coruña', 'Deportivo La Coruña', 'Played for Deportivo de La Coruña in 2001.'],
    ['R. Strasbourg', 'RC Strasbourg', 'Transferred from Racing Club de Strasbourg in 2024.'],
    ['G. Bordeaux', 'Girondins de Bordeaux', 'Joined FC Girondins de Bordeaux in 2019.'],
    ['Shakhtar D.', 'Shakhtar Donetsk', 'Signed from FC Shakhtar Donetsk for €70M.'],
    ['Vit. Guimarães', 'Vitória Guimarães', 'Moved from Vitória de Guimarães in 2023.'],
    ['Atl. Madrid', 'Atletico Madrid', 'Played for Atlético de Madrid from 2014 to 2019.'],
  ];
  for (const [abbrev, fullName, evidence] of aliasPairs) {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(abbrev, fullName),
      true,
      `clubMatchesTheme_ must match "${abbrev}" against "${fullName}"`
    );
    assert.strictEqual(
      sandbox.clubMatchesTheme_(fullName, abbrev),
      true,
      `clubMatchesTheme_ must match "${fullName}" against "${abbrev}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, abbrev),
      true,
      `evidenceMentionsClub_ must match "${abbrev}" in "${evidence}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(evidence, abbrev),
      true,
      `Client evidenceMentionsClub must match "${abbrev}" in "${evidence}"`
    );
  }

  // Cross-club isolation checks
  assert.strictEqual(sandbox.clubMatchesTheme_('Atl. Madrid', 'Real Madrid'), false);
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Real Madrid from 2014 to 2019.', 'Atl. Madrid'),
    false
  );
  assert.strictEqual(sandbox.clubMatchesTheme_('Dep. La Coruña', 'Deportivo Alavés'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Vit. Guimarães', 'EC Vitória'), false);

  // Unmapped abbreviated club self-masking regression (e.g. "R. Madrid" not in VAR_CLUB_ALIASES_)
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Real Madrid in 2022.', 'R. Madrid'),
    true,
    'Unmapped abbreviation "R. Madrid" must not self-mask "Real Madrid"'
  );
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Atletico Madrid in 2022.', 'R. Madrid'),
    false,
    'Unmapped abbreviation "R. Madrid" must still reject "Atletico Madrid"'
  );

  console.log(
    '  ✓ Hardened fee parsers, top_scorers reason exclusion, transfer_destination criteria, and Transfermarkt club aliases pass'
  );
}

function testPlayerChainNationalityAndDottedTransferAliases() {
  const { sandbox } = loadGasSandbox({});

  // 1. Prompt & criteria mention national teams for player_chain
  const pcCriteria = sandbox.getVarGameCriteria_(
    'player_chain',
    'Target Player: Thierry Henry',
    'Olivier Giroud'
  );
  assert(
    /national team/i.test(pcCriteria),
    'player_chain criteria must mention national teams alongside clubs'
  );
  const pcPrompt = sandbox.buildVarPrompt(
    'player_chain',
    'Target Player: Thierry Henry',
    'Olivier Giroud',
    'Player Chain Step 2. Constraint: Must have played for Arsenal & France.',
    { clubs: ['Arsenal', 'France'] }
  );
  assert(
    /Required Clubs \/ National Teams/i.test(pcPrompt),
    'buildVarPrompt must label player_chain requirements as clubs / national teams'
  );

  // 2. Server handleVarCheck accepts player_chain nationality constraints (France, Ivory Coast, Netherlands, United States)
  const natCases = [
    {
      puzzleNum: 101,
      guess: 'Olivier Giroud',
      clubs: ['Arsenal', 'France'],
      llm: {
        accepted: true,
        club: 'Arsenal',
        nationality: 'French',
        reason: 'Olivier Giroud played for Arsenal from 2012 to 2018.',
      },
      expectedNat: 'France',
    },
    {
      puzzleNum: 102,
      guess: 'Laurent Koscielny',
      clubs: ['Arsenal', 'France'],
      llm: {
        accepted: true,
        club: 'Arsenal',
        nationality: '',
        reason: 'French international defender who played for Arsenal.',
      },
      expectedNat: 'France',
    },
    {
      puzzleNum: 103,
      guess: 'Didier Drogba',
      clubs: ['Chelsea', 'Ivory Coast'],
      llm: {
        accepted: true,
        club: 'Chelsea',
        nationality: "Côte d'Ivoire",
        reason: 'Didier Drogba played for Chelsea and won the Champions League.',
      },
      expectedNat: 'Ivory Coast',
    },
    {
      puzzleNum: 104,
      guess: 'Frenkie de Jong',
      clubs: ['Barcelona', 'Netherlands'],
      llm: {
        accepted: true,
        club: 'Barcelona',
        nationality: 'Dutch',
        reason: 'Dutch midfielder who plays for FC Barcelona.',
      },
      expectedNat: 'Netherlands',
    },
    {
      puzzleNum: 105,
      guess: 'Christian Pulisic',
      clubs: ['Chelsea', 'United States'],
      llm: {
        accepted: true,
        club: 'Chelsea',
        nationality: 'USA',
        reason: 'Christian Pulisic played for Chelsea in the Premier League.',
      },
      expectedNat: 'United States',
    },
  ];
  for (const tc of natCases) {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: tc.puzzleNum,
        theme: 'Target Player: Legend',
        guess: tc.guess,
        clubs: tc.clubs,
        context: `Player Chain Step 2. Constraint: Must have played for ${tc.clubs.join(' & ')}.`,
      },
      tc.llm
    );
    assert.strictEqual(
      response.accepted,
      true,
      `server player_chain must accept ${tc.guess} for ${tc.clubs.join(' & ')}`
    );
    assert.strictEqual(
      response.nationality,
      tc.expectedNat,
      `server player_chain must populate canonical nationality "${tc.expectedNat}" for ${tc.guess}`
    );
  }

  // 3. Server fail-closed rejections: wrong nationality, competing multi-word country, substring traps, AS Monaco vs Monaco
  assertRejectedCleanly(
    'server player_chain wrong nationality (Spain for France)',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 106,
        theme: 'Target Player: Thierry Henry',
        guess: 'Cesc Fabregas',
        clubs: ['Arsenal', 'France'],
        context: 'Player Chain Step 2. Constraint: Must have played for Arsenal & France.',
      },
      {
        accepted: true,
        club: 'Arsenal',
        nationality: 'Spain',
        reason: 'Spanish midfielder who played for Arsenal.',
      }
    )
  );
  assertRejectedCleanly(
    'server player_chain Northern Ireland must not satisfy Ireland',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 107,
        theme: 'Target Player: Roy Keane',
        guess: 'Jonny Evans',
        clubs: ['Manchester United', 'Ireland'],
        context:
          'Player Chain Step 2. Constraint: Must have played for Manchester United & Ireland.',
      },
      {
        accepted: true,
        club: 'Manchester United',
        nationality: 'Northern Ireland',
        reason: 'Northern Ireland defender who played for Manchester United.',
      }
    )
  );
  assertRejectedCleanly(
    'server player_chain AS Monaco must not be satisfied by country Monaco',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 108,
        theme: 'Target Player: Thierry Henry',
        guess: 'Monegasque Player',
        clubs: ['AS Monaco', 'Arsenal'],
        context: 'Player Chain Step 2. Constraint: Must have played for AS Monaco & Arsenal.',
      },
      {
        accepted: true,
        club: 'Arsenal',
        nationality: 'Monaco',
        reason: 'Monegasque player who played for Arsenal.',
      }
    )
  );
  assertRejectedCleanly(
    'server player_chain Monaco club must not be satisfied by Monegasque nationality alone',
    invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 109,
        theme: 'Target Player: Pierre-Emerick Aubameyang',
        guess: 'Monegasque Player',
        clubs: ['Chelsea', 'Monaco'],
        context: 'Player Chain Step 2. Constraint: Must have played for Chelsea & Monaco.',
      },
      {
        accepted: true,
        club: 'Chelsea',
        nationality: 'Monegasque',
        reason: 'Monegasque player who played for Chelsea.',
      }
    )
  );

  // Word-boundary unit checks on evidenceMentionsNationality_
  assert.strictEqual(
    sandbox.evidenceMentionsNationality_('Malik scored 10 goals for Arsenal.', 'Mali'),
    false,
    'Short country name Mali must not match substring inside Malik'
  );
  assert.strictEqual(
    sandbox.evidenceMentionsNationality_('Northern Ireland international.', 'Ireland'),
    false,
    'Competing multi-word nationality Northern Ireland must not match Ireland'
  );
  assert.strictEqual(
    sandbox.evidenceMentionsNationality_(
      'Ivorian striker who won the Premier League.',
      'Ivory Coast'
    ),
    true,
    'Demonym Ivorian must match Ivory Coast on word boundary'
  );

  // 4. Client player_chain handleVarApproved accepts nationality via res.nationality & FootyUI.canonicalizeCountry
  {
    const handleSrc = extractFunctionFromSource('src/engines/player_chain.js', 'handleVarApproved');
    let addCalls = 0;
    const ctx = {
      activeGameData: {
        steps: [
          { step_number: 1, active_clubs: ['Arsenal', 'France'] },
          { step_number: 2, active_clubs: ['Chelsea', 'Ivory Coast'] },
          { step_number: 3, active_clubs: ['Barcelona', 'Netherlands'] },
          { step_number: 4, active_clubs: ['Chelsea', 'United States'] },
          { step_number: 5, active_clubs: ['AS Monaco', 'Arsenal'] },
        ],
      },
      activeStepIndex: 0,
      guessedPlayers: [],
      stepRecords: [],
      livesCtrl: { add: () => addCalls++ },
      wrongGuesses: { delete: () => {}, clear: () => {} },
      document: { getElementById: () => null, querySelectorAll: () => [] },
      FootyUI: {
        normalizeStr,
        canonicalizeCountry,
        CLUB_ALIASES,
        stripClubAffixes,
        evidenceMentionsClub,
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      saveSessionProgress: () => {},
      renderChainUI: () => {},
      updateActiveStepPanel: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    // Wrong nationality fails closed
    assert.strictEqual(
      ctx.handleVarApproved('Cesc Fabregas', {
        club: 'Arsenal',
        nationality: 'Spain',
        reason: 'Played for Arsenal.',
      }),
      false,
      'client player_chain must reject wrong nationality'
    );
    assert.strictEqual(addCalls, 0);

    // France via res.nationality
    assert.strictEqual(
      ctx.handleVarApproved('Olivier Giroud', {
        club: 'Arsenal',
        nationality: 'France',
        reason: 'Played for Arsenal.',
      }),
      true,
      'client player_chain must accept France via res.nationality'
    );
    assert.strictEqual(addCalls, 1);

    // Ivory Coast via FootyUI.canonicalizeCountry("Côte d'Ivoire")
    assert.strictEqual(
      ctx.handleVarApproved('Didier Drogba', {
        club: 'Chelsea',
        nationality: "Côte d'Ivoire",
        reason: 'Played for Chelsea.',
      }),
      true,
      'client player_chain must accept Ivory Coast via canonicalizeCountry'
    );
    assert.strictEqual(addCalls, 2);

    // Netherlands via server-populated canonical nationality
    assert.strictEqual(
      ctx.handleVarApproved('Frenkie de Jong', {
        club: 'Barcelona',
        nationality: 'Netherlands',
        reason: 'Played for Barcelona.',
      }),
      true,
      'client player_chain must accept Netherlands via res.nationality'
    );
    assert.strictEqual(addCalls, 3);

    // United States via FootyUI.canonicalizeCountry("USA")
    assert.strictEqual(
      ctx.handleVarApproved('Christian Pulisic', {
        club: 'Chelsea',
        nationality: 'USA',
        reason: 'Played for Chelsea.',
      }),
      true,
      'client player_chain must accept United States via canonicalizeCountry'
    );
    assert.strictEqual(addCalls, 4);

    // AS Monaco must NOT be satisfied by nationality: 'Monaco'
    assert.strictEqual(
      ctx.handleVarApproved('Monegasque Player', {
        club: 'Arsenal',
        nationality: 'Monaco',
        reason: 'Played for Arsenal.',
      }),
      false,
      'client player_chain must reject AS Monaco when only nationality Monaco is provided'
    );
    assert.strictEqual(addCalls, 4);
  }

  // 5. All 6 dotted transfer_destination clubs pass server & client checks and context parsing
  const dottedTransferCases = [
    ['Apol. Limassol', 'Apollon Limassol', 'AEK Larnaca'],
    ['Argentinos Jrs.', 'Argentinos Juniors', 'Boca Juniors'],
    ['Indep. Santa Fe', 'Independiente Santa Fe', 'Millonarios'],
    ['Atl. Nacional', 'Atlético Nacional', 'River Plate'],
    ['Recr. Huelva', 'Recreativo de Huelva', 'Sevilla'],
    ['C. Rizespor', 'Çaykur Rizespor', 'Fenerbahçe'],
  ];

  dottedTransferCases.forEach(([abbrev, fullName, fromClub], idx) => {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(fullName, abbrev),
      true,
      `GAS clubMatchesTheme_ must match "${fullName}" against "${abbrev}"`
    );
    assert.strictEqual(
      isClubMatch(fullName, abbrev),
      true,
      `Client isClubMatch must match "${fullName}" against "${abbrev}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(`Joined ${fullName} in 2021.`, abbrev),
      true,
      `GAS evidenceMentionsClub_ must match "${abbrev}" in "${fullName}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(`Joined ${fullName} in 2021.`, abbrev),
      true,
      `Client evidenceMentionsClub must match "${abbrev}" in "${fullName}"`
    );
    assert.strictEqual(
      sandbox.parseTransferDestinationClubFromContext_(
        `Transfer Destination Step 1: Player transferred TO ${abbrev}. Verify previous club.`
      ),
      abbrev,
      `parseTransferDestinationClubFromContext_ must preserve "${abbrev}"`
    );

    const { response } = invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 110 + idx,
        theme: 'Transfer Player',
        guess: fromClub,
        context: `Transfer Destination Step 1 (2022): Transfer Player transferred TO ${abbrev}. Verify previous club.`,
      },
      {
        accepted: true,
        from_club: fromClub,
        to_club: fullName,
        year: '2022',
        reason: `Completed paid permanent transfer from ${fromClub} to ${fullName} in 2022.`,
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      `transfer_destination must accept "${fullName}" for dotted destination "${abbrev}"`
    );
  });

  // Negative homonym & reversed-direction checks for the new alias groups
  assert.strictEqual(sandbox.clubMatchesTheme_('Atl. Nacional', 'Nacional'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Indep. Santa Fe', 'Unión Santa Fe'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Apol. Limassol', 'Aris Limassol'), false);
  assertRejectedCleanly(
    'transfer_destination reversed direction for Recr. Huelva',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 120,
        theme: 'Transfer Player',
        guess: 'Sevilla',
        destination_club: 'Recr. Huelva',
        context: 'Transfer Destination Step 1 (2022): Transfer Player transferred TO Recr. Huelva.',
      },
      {
        accepted: true,
        from_club: 'Recreativo de Huelva',
        to_club: 'Sevilla',
        year: '2022',
        reason: 'Transferred from Recreativo de Huelva to Sevilla.',
      }
    )
  );

  console.log(
    '  ✓ player_chain nationality guards (server + client) and all 6 dotted transfer_destination clubs pass'
  );
}

function testTopScorersModeAwareCriteriaAndClubGuard() {
  const { sandbox } = loadGasSandbox({});

  // 1. parseTopScorersTheme_ handles ASCII hyphen, en-dash, em-dash, domestic leagues, and UEFA cups
  const enDashParsed = sandbox.parseTopScorersTheme_('West Ham United (2012–2026)');
  assert.strictEqual(enDashParsed.mode, 'club_span');
  assert.strictEqual(enDashParsed.club, 'West Ham United');
  assert.strictEqual(enDashParsed.startYear, '2012');
  assert.strictEqual(enDashParsed.endYear, '2026');

  const asciiHyphenParsed = sandbox.parseTopScorersTheme_('Saint-Étienne (2012-2026)');
  assert.strictEqual(asciiHyphenParsed.mode, 'club_span');
  assert.strictEqual(asciiHyphenParsed.club, 'Saint-Étienne');
  assert.strictEqual(asciiHyphenParsed.startYear, '2012');
  assert.strictEqual(asciiHyphenParsed.endYear, '2026');

  const emDashParsed = sandbox.parseTopScorersTheme_('Real Madrid (2012—2026)');
  assert.strictEqual(emDashParsed.mode, 'club_span');
  assert.strictEqual(emDashParsed.club, 'Real Madrid');

  assert.strictEqual(
    sandbox.parseTopScorersTheme_('Premier League 2023/24').mode,
    'domestic_league'
  );
  assert.strictEqual(sandbox.parseTopScorersTheme_('La Liga 2022/23').mode, 'domestic_league');
  assert.strictEqual(
    sandbox.parseTopScorersTheme_('UEFA Champions League 2020/21').mode,
    'european_competition'
  );
  assert.strictEqual(
    sandbox.parseTopScorersTheme_('UEFA Europa League 2022/23').mode,
    'european_competition'
  );

  // 2. getVarGameCriteria_('top_scorers', ...) emits mode-specific criteria
  const clubCriteria = sandbox.getVarGameCriteria_(
    'top_scorers',
    'West Ham United (2012–2026)',
    'Jarrod Bowen'
  );
  assert(
    clubCriteria.includes('Club Multi-Season Mode') &&
      clubCriteria.includes("exact target club 'West Ham United'") &&
      clubCriteria.includes('2012–2026') &&
      clubCriteria.includes("return 'club' matching 'West Ham United'"),
    'club multi-season criteria must scope goals to target club & year span and require matching club'
  );
  assert(
    !/NEVER domestic league or all-competition totals/i.test(clubCriteria),
    'club multi-season criteria must not forbid domestic league or all-competition totals'
  );

  const leagueCriteria = sandbox.getVarGameCriteria_(
    'top_scorers',
    'Premier League 2023/24',
    'Cole Palmer'
  );
  assert(
    leagueCriteria.includes('Domestic League Single-Season Mode') &&
      leagueCriteria.includes('EXACT domestic league and season') &&
      leagueCriteria.includes(
        'NEVER domestic cup, European competition, or all-competition totals'
      ),
    'domestic league criteria must count only domestic league goals and exclude cup/European/all-comp totals'
  );
  assert(
    !/NEVER domestic league or all-competition totals/i.test(leagueCriteria),
    'domestic league criteria must not forbid domestic league totals'
  );

  const uclCriteria = sandbox.getVarGameCriteria_(
    'top_scorers',
    'UEFA Champions League 2020/21',
    'Erling Haaland'
  );
  assert(
    uclCriteria.includes('EXACT competition and season') &&
      uclCriteria.includes('NEVER domestic league or all-competition totals'),
    'European competition criteria must continue forbidding domestic league and all-competition totals'
  );

  // 3. buildVarPrompt shared top_scorers threshold rule references active club span or competition season
  const clubPrompt = sandbox.buildVarPrompt(
    'top_scorers',
    'West Ham United (2012–2026)',
    'Jarrod Bowen',
    'Top goalscorers for West Ham United (2012–2026). 10th-place cutoff is 35 goals.'
  );
  assert(
    clubPrompt.includes('active club span or competition season'),
    'buildVarPrompt top_scorers threshold rule must reference active club span or competition season'
  );

  // 4. handleVarCheck fail-closed club guard for club multi-season puzzles
  assertRejectedCleanly(
    'top_scorers club mode missing varResult.club',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 201,
        theme: 'West Ham United (2012–2026)',
        guess: 'Jarrod Bowen',
        context: 'Top goalscorers for West Ham United (2012–2026). 10th-place cutoff is 35 goals.',
      },
      {
        accepted: true,
        reason: 'Scored 60 goals from 2020 to 2025.',
        stat: '60 Goals',
        goals: 60,
        club: '',
      }
    )
  );

  assertRejectedCleanly(
    'top_scorers club mode mismatched varResult.club',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 202,
        theme: 'West Ham United (2012–2026)',
        guess: 'Bukayo Saka',
        context: 'Top goalscorers for West Ham United (2012–2026). 10th-place cutoff is 35 goals.',
      },
      {
        accepted: true,
        reason: 'Scored 55 goals for Arsenal.',
        stat: '55 Goals',
        goals: 55,
        club: 'Arsenal',
      }
    )
  );

  assertRejectedCleanly(
    'top_scorers club mode below cutoff even with matching club',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 203,
        theme: 'West Ham United (2012–2026)',
        guess: 'Low Tally Hammer',
        context: 'Top goalscorers for West Ham United (2012–2026). 10th-place cutoff is 35 goals.',
      },
      {
        accepted: true,
        reason: 'Scored 20 goals for West Ham United.',
        stat: '20 Goals',
        goals: 20,
        club: 'West Ham United',
      }
    )
  );

  // Canonical alias match (West Ham -> West Ham United) accepted
  const aliasAccepted = invokeVarCheck(
    {
      gameId: 'top_scorers',
      puzzleNum: 204,
      theme: 'West Ham United (2012–2026)',
      guess: 'Jarrod Bowen',
      context: 'Top goalscorers for West Ham United (2012–2026). 10th-place cutoff is 35 goals.',
    },
    {
      accepted: true,
      reason: 'Scored 60 senior goals for West Ham between 2020 and 2026.',
      stat: '60 Goals',
      goals: 60,
      year: '2020-2026',
      club: 'West Ham',
    }
  );
  assert.strictEqual(
    aliasAccepted.response.accepted,
    true,
    'club-mode top_scorers must accept canonical club alias West Ham for West Ham United'
  );

  // Accented club name + ASCII hyphen separator + AS prefix accepted
  const accentedAccepted = invokeVarCheck(
    {
      gameId: 'top_scorers',
      puzzleNum: 205,
      theme: 'Saint-Étienne (2012-2026)',
      guess: 'Romain Hamouma',
      context: 'Top goalscorers for Saint-Étienne (2012–2026). 10th-place cutoff is 25 goals.',
    },
    {
      accepted: true,
      reason: 'Scored 62 senior goals for AS Saint-Etienne between 2012 and 2022.',
      stat: '62 Goals',
      goals: 62,
      year: '2012-2022',
      club: 'AS Saint-Etienne',
    }
  );
  assert.strictEqual(
    accentedAccepted.response.accepted,
    true,
    'club-mode top_scorers must normalize accented club names and prefixes via clubMatchesTheme_'
  );

  // Domestic league single-season puzzle still accepts valid player without requiring club === league
  const leagueAccepted = invokeVarCheck(
    {
      gameId: 'top_scorers',
      puzzleNum: 206,
      theme: 'Premier League 2023/24',
      guess: 'Cole Palmer',
      context: 'Top goalscorers for Premier League 2023/24. 10th-place cutoff is 15 goals.',
    },
    {
      accepted: true,
      reason: 'Scored 22 Premier League goals for Chelsea in 2023/24.',
      stat: '22 Goals',
      goals: 22,
      club: 'Chelsea',
    }
  );
  assert.strictEqual(
    leagueAccepted.response.accepted,
    true,
    'domestic league single-season top_scorers must remain accepted with player club'
  );

  // Existing Champions League > 17 cap remains intact
  assertRejectedCleanly(
    'top_scorers UCL > 17 cap remains intact',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 207,
        theme: 'UEFA Champions League 2023/24',
        guess: 'Over Cap Player',
        context: 'Top goalscorers for UEFA Champions League 2023/24. 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason: 'Scored 24 goals.',
        stat: '24 Goals',
        goals: 24,
        club: 'Bayern Munich',
      }
    )
  );

  // 5. Client buildVarContext in src/engines/top_scorers.js aligns with mode and stays within VAR_MAX_CONTEXT_LENGTH
  const tsConfig = extractTop10Config('src/engines/top_scorers.js');
  const clubCtx = tsConfig.buildVarContext('Jarrod Bowen', {
    name: 'West Ham United (2012–2026)',
    scorers: [{ player_name: 'Cut', goals: 35 }],
  });
  assert(
    clubCtx.includes('Top goalscorers for West Ham United (2012–2026)') &&
      clubCtx.includes('10th-place cutoff is 35 goals') &&
      clubCtx.includes('Jarrod Bowen') &&
      clubCtx.includes('domestic top-flight leagues and UEFA main tournaments') &&
      clubCtx.includes('exclude second-tier leagues, domestic cups, and pre-2012 totals') &&
      clubCtx.length < 350 &&
      !/never domestic league or all-competition totals/i.test(clubCtx),
    'client buildVarContext must emit concise club multi-season wording under 350 chars for en-dash club themes'
  );
  assert.strictEqual(
    sandbox.validateVarPayload({
      gameId: 'top_scorers',
      theme: 'West Ham United (2012–2026)',
      guess: 'Jarrod Bowen',
      context: clubCtx,
    }),
    null,
    'client buildVarContext for en-dash club theme must pass validateVarPayload'
  );

  const asciiClubCtx = tsConfig.buildVarContext('Romain Hamouma', {
    name: 'Saint-Étienne (2012-2026)',
    scorers: [{ player_name: 'Cut', goals: 25 }],
  });
  assert(
    asciiClubCtx.includes('Top goalscorers for Saint-Étienne (2012–2026)') &&
      asciiClubCtx.includes('Romain Hamouma') &&
      asciiClubCtx.includes('pre-2012 totals') &&
      asciiClubCtx.length < 350,
    'client buildVarContext must also detect ASCII hyphen club multi-season themes under 350 chars'
  );
  assert.strictEqual(
    sandbox.validateVarPayload({
      gameId: 'top_scorers',
      theme: 'Saint-Étienne (2012-2026)',
      guess: 'Romain Hamouma',
      context: asciiClubCtx,
    }),
    null,
    'client buildVarContext for ASCII hyphen club theme must pass validateVarPayload'
  );

  const leagueCtx = tsConfig.buildVarContext('Cole Palmer', {
    name: 'Premier League 2023/24',
    scorers: [{ player_name: 'Cut', goals: 15 }],
  });
  assert(
    leagueCtx.includes('10th-place cutoff is 15 goals') &&
      leagueCtx.includes('never domestic cup, European competition, or all-competition totals') &&
      leagueCtx.includes('this exact league and season'),
    'client buildVarContext must emit domestic-league wording for league single-season themes'
  );

  const uclCtx = tsConfig.buildVarContext('Erling Haaland', {
    name: 'UEFA Champions League 2020/21',
    scorers: [{ player_name: 'Cut', goals: 5 }],
  });
  assert(
    uclCtx.includes('10th-place cutoff is 5 goals') &&
      uclCtx.includes('never domestic league or all-competition totals') &&
      uclCtx.includes('this exact competition and season'),
    'client buildVarContext must keep European competition wording for Champions League themes'
  );

  console.log('  ✓ Mode-aware Top Scorers VAR prompt, club guard, and client buildVarContext pass');
}

function testFootyUIIsNationalityMatch() {
  const tax = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data', 'nationality_taxonomy.json'), 'utf8')
  );
  const nations = tax.nations;
  assert.strictEqual(nations.length, 230, 'Expected 230 nations in nationality_taxonomy.json');

  // 1. Exact matches (including case and diacritic normalization)
  assert.strictEqual(isNationalityMatch('Brazil', 'Brazil'), true);
  assert.strictEqual(isNationalityMatch('  brazil ', 'BRAZIL'), true);
  assert.strictEqual(isNationalityMatch('Côte d’Ivoire', 'cote d ivoire'), true);
  assert.strictEqual(isNationalityMatch('Türkiye', 'turkiye'), true);

  // 2. Youth-team suffixes (trailing Uxx only) and official aliases
  assert.strictEqual(isNationalityMatch('Republic of Ireland', 'Ireland'), true);
  assert.strictEqual(isNationalityMatch('Ireland', 'Republic of Ireland'), true);
  assert.strictEqual(isNationalityMatch('Brazil U21', 'Brazil'), true);
  assert.strictEqual(isNationalityMatch('Brazil', 'Brazil U21'), true);
  assert.strictEqual(isNationalityMatch('Brazil U21', 'Brazilian'), true);
  assert.strictEqual(isNationalityMatch('England U19', 'English'), true);

  // 3. Zero false positives across all 230 x 229 distinct canonical nation pairs
  let falsePositives = 0;
  for (let i = 0; i < nations.length; i++) {
    for (let j = i + 1; j < nations.length; j++) {
      const a = nations[i].canonical_name;
      const b = nations[j].canonical_name;
      if (isNationalityMatch(a, b) || isNationalityMatch(b, a)) {
        falsePositives++;
        assert.fail(`Client false positive nationality collision: "${a}" <-> "${b}"`);
      }
    }
  }
  assert.strictEqual(falsePositives, 0);

  // Explicitly verify all 11 previously colliding nation pairs fail closed
  const collisionPairs = [
    ['Oman', 'Romania'],
    ['Mali', 'Somalia'],
    ['Niger', 'Nigeria'],
    ['Ireland', 'Northern Ireland'],
    ['Congo', 'DR Congo'],
    ['Dominica', 'Dominican Republic'],
    ['Guinea', 'Guinea-Bissau'],
    ['Guinea', 'Equatorial Guinea'],
    ['Guinea', 'Papua New Guinea'],
    ['Sudan', 'South Sudan'],
    ['Samoa', 'American Samoa'],
  ];
  for (const [a, b] of collisionPairs) {
    assert.strictEqual(isNationalityMatch(a, b), false, `${a} must not match ${b}`);
    assert.strictEqual(isNationalityMatch(b, a), false, `${b} must not match ${a}`);
  }

  // 4. 100% match rate across all 96 aliases and 230 demonyms in nationality_taxonomy.json
  let aliasCount = 0;
  let demonymCount = 0;
  for (const n of nations) {
    assert.strictEqual(
      isNationalityMatch(n.canonical_name, n.canonical_name),
      true,
      `Self-match failed for "${n.canonical_name}"`
    );
    if (n.demonym) {
      demonymCount++;
      assert.strictEqual(
        isNationalityMatch(n.demonym, n.canonical_name),
        true,
        `Demonym "${n.demonym}" must match "${n.canonical_name}"`
      );
      assert.strictEqual(
        isNationalityMatch(n.canonical_name, n.demonym),
        true,
        `"${n.canonical_name}" must match demonym "${n.demonym}"`
      );
    }
    for (const alias of n.aliases || []) {
      aliasCount++;
      assert.strictEqual(
        isNationalityMatch(alias, n.canonical_name),
        true,
        `Alias "${alias}" must match "${n.canonical_name}"`
      );
      assert.strictEqual(
        isNationalityMatch(n.canonical_name, alias),
        true,
        `"${n.canonical_name}" must match alias "${alias}"`
      );
    }
  }
  assert.strictEqual(aliasCount, 96, 'Expected 96 aliases in nationality_taxonomy.json');
  assert.strictEqual(demonymCount, 230, 'Expected 230 demonyms in nationality_taxonomy.json');

  // Shared multi-valued demonym ("Dominican") matches both Dominica and Dominican Republic
  assert.deepStrictEqual(Array.from(CLIENT_NORM.NATIONALITY_MAP.dominican).sort(), [
    'dominica',
    'dominican republic',
  ]);
  assert.strictEqual(isNationalityMatch('Dominican', 'Dominica'), true);
  assert.strictEqual(isNationalityMatch('Dominican', 'Dominican Republic'), true);
  assert.strictEqual(isNationalityMatch('Dominica', 'Dominican Republic'), false);

  // Spot-check previously rejected aliases and demonyms
  assert.strictEqual(isNationalityMatch('Cabo Verde', 'Cape Verde'), true);
  assert.strictEqual(isNationalityMatch('Bosnian', 'Bosnia and Herzegovina'), true);
  assert.strictEqual(isNationalityMatch('Finnish', 'Finland'), true);
  assert.strictEqual(isNationalityMatch('Dutch', 'Netherlands'), true);
  assert.strictEqual(isNationalityMatch('Holland', 'Dutch'), true);
  assert.strictEqual(isNationalityMatch('USA', 'United States'), true);
  assert.strictEqual(isNationalityMatch('American', 'USA'), true);
  assert.strictEqual(isNationalityMatch('Ivorian', 'Ivory Coast'), true);
  assert.strictEqual(isNationalityMatch('Czechia', 'Czech Republic'), true);
  assert.strictEqual(isNationalityMatch('Turkish', 'Turkiye'), true);
  assert.strictEqual(isNationalityMatch('Argentinian', 'Argentina'), true);
  assert.strictEqual(isNationalityMatch('South Korean', 'Korea Republic'), true);

  // canonicalizeCountry alignment with 230-nation taxonomy
  assert.strictEqual(canonicalizeCountry('Cabo Verde'), 'cape verde');
  assert.strictEqual(canonicalizeCountry("Côte d'Ivoire"), 'ivory coast');
  assert.strictEqual(canonicalizeCountry('USA'), 'united states');
  assert.strictEqual(canonicalizeCountry('Bosnian'), 'bosnia and herzegovina');
  assert.strictEqual(canonicalizeCountry('Dominican'), 'Dominican');

  // 5. Empty, whitespace, punctuation-only, and null/undefined inputs fail closed
  assert.strictEqual(isNationalityMatch('', 'Brazil'), false);
  assert.strictEqual(isNationalityMatch('Brazil', ''), false);
  assert.strictEqual(isNationalityMatch('', ''), false);
  assert.strictEqual(isNationalityMatch('   ', 'Brazil'), false);
  assert.strictEqual(isNationalityMatch(null, 'Brazil'), false);
  assert.strictEqual(isNationalityMatch('Brazil', undefined), false);
  assert.strictEqual(isNationalityMatch('---', 'Brazil'), false);

  // 6. Mismatches
  assert.strictEqual(isNationalityMatch('Brazil', 'Argentina'), false);
  assert.strictEqual(isNationalityMatch('French', 'England'), false);
  assert.strictEqual(isNationalityMatch('Dutch', 'Germany'), false);
  assert.strictEqual(isNationalityMatch('Spanish', 'Portugal'), false);

  console.log(
    `  ✓ FootyUI.isNationalityMatch achieves 0 false positives across all ${nations.length} nations and 100% on ${aliasCount} aliases & ${demonymCount} demonyms`
  );
}

function testLiveClubAliasesAndDisbandmentStripping() {
  const { sandbox } = loadGasSandbox();

  const liveClubPairs = [
    ['Dnipro Dnipropetrovsk', 'Dnipro Dnipropetrovsk (-2020)'],
    ['Spartak Moscow', 'Spartak Moskva'],
    ['Dynamo Moscow', 'Dinamo Moskva'],
    ['Stade Brestois 29', 'Stade Brestois'],
    ['Como 1907', 'Como'],
    ['Salernitana 1919', 'Salernitana'],
    ['Clermont Foot 63', 'Clermont'],
    ['Delfino Pescara 1936', 'Pescara'],
    ['Livorno 1915', 'Livorno'],
    ['Hannover 96', 'Hannover'],
    ['Darmstadt 98', 'Darmstadt'],
    ['Paderborn 07', 'Paderborn'],
    ['Ingolstadt 04', 'Ingolstadt'],
    ['Stade de Reims', 'Stade Reims'],
    ['Atlético Mineiro', 'Atlético-MG'],
    ['Athletico Paranaense', 'Athletico-PR'],
    ['Atlético Madrid B', 'Atl. Madrileño'],
    ['Union Saint-Gilloise', 'Union SG'],
    ['Deportivo Alavés', 'Alavés'],
    ['Royal Charleroi Sporting', 'Charleroi'],
    ['Pisa Sporting', 'Pisa'],
    ['Guangzhou R&F', 'GZ R&F'],
  ];

  liveClubPairs.forEach(([canonicalName, aliasName]) => {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(canonicalName, aliasName),
      true,
      `GAS clubMatchesTheme_ must match "${canonicalName}" against "${aliasName}"`
    );
    assert.strictEqual(
      sandbox.clubMatchesTheme_(aliasName, canonicalName),
      true,
      `GAS clubMatchesTheme_ must match "${aliasName}" against "${canonicalName}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(`Played for ${canonicalName} in 2020.`, aliasName),
      true,
      `GAS evidenceMentionsClub_ must match "${aliasName}" in "${canonicalName}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(`Played for ${aliasName} in 2020.`, canonicalName),
      true,
      `GAS evidenceMentionsClub_ must match "${canonicalName}" in "${aliasName}"`
    );
    assert.strictEqual(
      isClubMatch(canonicalName, aliasName),
      true,
      `Client isClubMatch must match "${canonicalName}" against "${aliasName}"`
    );
    assert.strictEqual(
      isClubMatch(aliasName, canonicalName),
      true,
      `Client isClubMatch must match "${aliasName}" against "${canonicalName}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(`Played for ${canonicalName} in 2020.`, aliasName),
      true,
      `Client evidenceMentionsClub must match "${aliasName}" in "${canonicalName}"`
    );
    assert.strictEqual(
      evidenceMentionsClub(`Played for ${aliasName} in 2020.`, canonicalName),
      true,
      `Client evidenceMentionsClub must match "${canonicalName}" in "${aliasName}"`
    );
  });

  // Synthetic disbanded club (-2021) not listed in VAR_CLUB_ALIASES_
  assert.strictEqual(sandbox.stripClubAffixes_('fc tosno (-2021)'), 'tosno');
  assert.strictEqual(sandbox.canonicalVarClub_('Chievo Verona (-2021)'), 'chievo verona');
  assert.strictEqual(sandbox.clubMatchesTheme_('Chievo Verona (-2021)', 'Chievo Verona'), true);
  assert.strictEqual(sandbox.clubMatchesTheme_('Chievo Verona', 'Chievo Verona (-2021)'), true);
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Chievo Verona in Serie A.', 'Chievo Verona (-2021)'),
    true
  );
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Chievo Verona (-2021) in Serie A.', 'Chievo Verona'),
    true
  );

  // Bare founding years on unmapped clubs must stay intact (never stripped)
  assert.strictEqual(sandbox.canonicalVarClub_('Synthetic Club 1907'), 'synthetic club 1907');
  assert.strictEqual(sandbox.clubMatchesTheme_('Synthetic Club 1907', 'Synthetic Club'), false);

  // Homonym isolation & Brazilian state-suffix preservation
  assert.strictEqual(sandbox.clubMatchesTheme_('Atl. Madrileño', 'Atlético Madrid'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Atlético Madrid B', 'Atlético Madrid'), false);
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Atlético Madrid in La Liga.', 'Atl. Madrileño'),
    false
  );
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Atlético Madrid B in Segunda.', 'Atlético Madrid'),
    false
  );
  assert.strictEqual(sandbox.clubMatchesTheme_('Dinamo Moskva', 'Dinamo Zagreb'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Dynamo Moscow', 'Dinamo Zagreb'), false);
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Dinamo Moskva in Russia.', 'Dinamo Zagreb'),
    false
  );
  assert.strictEqual(
    sandbox.evidenceMentionsClub_('Played for Atlético Mineiro in Brazil.', 'Atlético Madrid'),
    false
  );
  assert.strictEqual(sandbox.clubMatchesTheme_('FC Barcelona', 'Barcelona SC'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('AC Milan', 'Inter Milan'), false);
  assert.strictEqual(sandbox.clubMatchesTheme_('Criciúma-SC', 'Criciúma'), false);

  console.log(
    '  ✓ All 22 live club aliases, synthetic (-2021) disbandment stripping, and homonym guards pass'
  );
}

function testVarPromptParityQualifiersTransferGuardsCacheAndLock() {
  const { sandbox } = loadGasSandbox({});

  // 1. Passport FC prompt explicitly instructs returning 'club' and 'nationality', and valid ruling passes
  const passportCriteria = sandbox.getVarGameCriteria_(
    'passport_fc',
    'Anchor Club: Arsenal',
    'Gabriel Jesus',
    'Passport FC Step 2 (Brazil). Constraint: Represented Arsenal and Brazil.'
  );
  assert(
    passportCriteria.includes("'club'") && passportCriteria.includes("'nationality'"),
    'getVarGameCriteria_ for passport_fc must instruct Gemini to return club and nationality'
  );
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'passport_fc',
        puzzleNum: 201,
        theme: 'Anchor Club: Arsenal',
        guess: 'Gabriel Jesus',
        context: 'Passport FC Step 2 (Brazil). Constraint: Represented Arsenal and Brazil.',
      },
      {
        accepted: true,
        club: 'Arsenal',
        nationality: 'Brazil',
        reason: 'Gabriel Jesus played for Arsenal and represented Brazil.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid passport_fc ruling with club and nationality must pass handleVarCheck'
    );
  }

  // 2. Club alias and prefix parity (RSC Anderlecht + 5 drifted live clubs)
  const parityClubPairs = [
    ['Anderlecht', 'RSC Anderlecht'],
    ['UC AlbinoLeffe', 'AlbinoLeffe'],
    ['HNK Rijeka', 'Rijeka'],
    ['KV Oostende', 'Oostende'],
    ['KV Mechelen', 'Mechelen'],
    ['KV Kortrijk', 'Kortrijk'],
  ];
  for (const [a, b] of parityClubPairs) {
    assert.strictEqual(
      sandbox.clubMatchesTheme_(a, b),
      true,
      `GAS clubMatchesTheme_ must match "${a}" <-> "${b}"`
    );
    assert.strictEqual(
      sandbox.canonicalVarClub_(a),
      sandbox.canonicalVarClub_(b),
      `GAS canonicalVarClub_ must match "${a}" <-> "${b}"`
    );
    assert.strictEqual(
      sandbox.canonicalVarClub_(a),
      CLIENT_NORM.canonicalClub(a),
      `GAS canonicalVarClub_ and JS canonicalClub must agree on "${a}"`
    );
    assert.strictEqual(
      sandbox.canonicalVarClub_(b),
      CLIENT_NORM.canonicalClub(b),
      `GAS canonicalVarClub_ and JS canonicalClub must agree on "${b}"`
    );
  }
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 268,
        theme: 'RSC Anderlecht (2012-2026)',
        guess: 'Aleksandar Mitrovic',
        context: 'Top goalscorers for RSC Anderlecht (2012-2026). 10th-place cutoff is 18 goals.',
      },
      {
        accepted: true,
        club: 'Anderlecht',
        goals: 30,
        year: '2013-2015',
        stat: '30 Goals',
        reason: 'Aleksandar Mitrovic scored 30 league goals for Anderlecht.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Top Scorers VAR appeal for RSC Anderlecht must accept Anderlecht'
    );
  }

  // 3. Evidence qualifier & namesake hardening (clubs + youth national teams)
  const rejectedClubEvidenceCases = [
    ['Played for Real Madrid Castilla in 2019.', 'Real Madrid'],
    ['Played for Barcelona B in Segunda División.', 'Barcelona'],
    ['Played for Sporting Gijón in La Liga.', 'Sporting CP'],
    ['Played for Chelsea Women in the WSL.', 'Chelsea'],
    ['Played for Arsenal de Sarandí in Argentina.', 'Arsenal'],
    ['Played for Queens Park Rangers in the Championship.', 'Rangers'],
    ['Played for Bayern II and Chelsea U21.', 'Chelsea'],
    ['Played for Juventus Femminile.', 'Juventus'],
  ];
  for (const [evidence, club] of rejectedClubEvidenceCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      false,
      `evidenceMentionsClub_ must reject "${club}" in "${evidence}"`
    );
  }

  const acceptedClubEvidenceCases = [
    ['Played for Real Madrid in La Liga.', 'Real Madrid'],
    ['Started at Barcelona B before starring for Barcelona in La Liga.', 'Barcelona'],
    ['Played for Real Madrid Castilla in 2019.', 'Real Madrid Castilla'],
    ['Played for Chelsea Women in the WSL.', 'Chelsea Women'],
    ['Joined E. Frankfurt in 2021.', 'E. Frankfurt'],
    ['Played for Vit. Guimarães in Portugal.', 'Vit. Guimarães'],
  ];
  for (const [evidence, club] of acceptedClubEvidenceCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      true,
      `evidenceMentionsClub_ must accept "${club}" in "${evidence}"`
    );
  }

  const rejectedNatEvidenceCases = [
    ['Represented Spain U21 at the 2019 European Championship.', 'Spain'],
    ['Capped by Spain U-21 and Spain under-19.', 'Spain'],
    ['Played for the Spain youth team.', 'Spain'],
  ];
  for (const [evidence, nat] of rejectedNatEvidenceCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsNationality_(evidence, nat),
      false,
      `evidenceMentionsNationality_ must reject "${nat}" in "${evidence}"`
    );
  }
  assert.strictEqual(
    sandbox.evidenceMentionsNationality_('Represented Spain at Euro 2024.', 'Spain'),
    true
  );
  assert.strictEqual(
    sandbox.evidenceMentionsNationality_(
      'Played for Spain U21 before winning Euro 2024 with Spain.',
      'Spain'
    ),
    true
  );

  // 4. Transfer Destination guards: mismatched year, self-transfer, and loan/free transfer
  assertRejectedCleanly(
    'transfer_destination mismatched transfer_year',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 202,
        destination_club: 'Napoli',
        transfer_year: '2025',
        theme: 'Sam Beukema',
        guess: 'Bologna',
        context:
          'Transfer Destination Step 2 (2025): Sam Beukema transferred TO Napoli. Player guessed "Bologna" as the previous club.',
      },
      {
        accepted: true,
        from_club: 'Bologna',
        to_club: 'Napoli',
        year: '2023',
        reason: 'Transferred from Bologna to Napoli in 2023.',
      }
    )
  );
  assertRejectedCleanly(
    'transfer_destination self-transfer',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 203,
        destination_club: 'Arsenal FC',
        transfer_year: '2024',
        theme: 'Self Transfer Player',
        guess: 'Arsenal',
        context:
          'Transfer Destination Step 1 (2024): Self Transfer Player transferred TO Arsenal FC.',
      },
      {
        accepted: true,
        from_club: 'Arsenal',
        to_club: 'Arsenal FC',
        year: '2024',
        reason: 'Moved from Arsenal to Arsenal FC in 2024.',
      }
    )
  );
  assertRejectedCleanly(
    'transfer_destination loan move',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 204,
        destination_club: 'AC Milan',
        transfer_year: '2024',
        theme: 'Loan Player',
        guess: 'Chelsea',
        context: 'Transfer Destination Step 1 (2024): Loan Player transferred TO AC Milan.',
      },
      {
        accepted: true,
        from_club: 'Chelsea',
        to_club: 'AC Milan',
        year: '2024',
        stat: 'Loan move',
        reason: 'Joined AC Milan on loan from Chelsea in 2024.',
      }
    )
  );
  assertRejectedCleanly(
    'transfer_destination free transfer',
    invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: 205,
        destination_club: 'Real Madrid',
        transfer_year: '2024',
        theme: 'Kylian Mbappe',
        guess: 'PSG',
        context: 'Transfer Destination Step 1 (2024): Kylian Mbappe transferred TO Real Madrid.',
      },
      {
        accepted: true,
        from_club: 'PSG',
        to_club: 'Real Madrid',
        year: '2024',
        stat: 'Free transfer',
        reason: 'Joined Real Madrid on a free transfer from PSG in 2024.',
      }
    )
  );

  // 4b. Context-aware Transfer Destination loan/free guard: paid permanent moves with negated or
  // prior loan wording pass, while paid loans, free transfers, and loan returns still fail closed
  const tdLoanGuardExpectedReason =
    'Only paid permanent senior transfers qualify in Transfer Destination (loans and free transfers are excluded).';
  const tdAcceptedCases = [
    {
      label: 'paid permanent transfer with negated loan wording',
      puzzleNum: 206,
      fee_amount: 25000000,
      stat: '€25M',
      reason: 'Permanent €25M transfer, not a loan.',
    },
    {
      label: 'paid permanent transfer after initial loan spell',
      puzzleNum: 207,
      fee_amount: 40000000,
      stat: '€40M',
      reason: 'Made permanent for €40M after an initial loan spell.',
    },
    {
      label: 'paid permanent transfer with negated free transfer wording',
      puzzleNum: 208,
      fee_amount: 25000000,
      stat: '€25M',
      reason: 'Signed for a €25M fee, not a free transfer.',
    },
  ];
  for (const tc of tdAcceptedCases) {
    const { response } = invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: tc.puzzleNum,
        destination_club: 'Arsenal',
        transfer_year: '2024',
        theme: `Test Player ${tc.puzzleNum}`,
        guess: 'Brentford',
        context: `Transfer Destination Step 1 (2024): Test Player ${tc.puzzleNum} transferred TO Arsenal.`,
      },
      {
        accepted: true,
        from_club: 'Brentford',
        to_club: 'Arsenal',
        year: '2024',
        fee_amount: tc.fee_amount,
        stat: tc.stat,
        reason: tc.reason,
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      `transfer_destination must accept ${tc.label} (got reason: ${response.reason})`
    );
  }

  const tdRejectedCases = [
    {
      label: 'paid loan with loan fee',
      puzzleNum: 209,
      fee_amount: 5000000,
      stat: '€5M',
      reason: 'Joined on loan for a €5M loan fee in 2024.',
    },
    {
      label: 'free transfer without loan stat label',
      puzzleNum: 210,
      fee_amount: 0,
      stat: '',
      reason: 'Joined on a free transfer in 2024.',
    },
    {
      label: 'loan return',
      puzzleNum: 211,
      fee_amount: 0,
      stat: '',
      reason: 'Returned from loan in 2024.',
    },
  ];
  for (const tc of tdRejectedCases) {
    const result = invokeVarCheck(
      {
        gameId: 'transfer_destination',
        puzzleNum: tc.puzzleNum,
        destination_club: 'Arsenal',
        transfer_year: '2024',
        theme: `Test Player ${tc.puzzleNum}`,
        guess: 'Brentford',
        context: `Transfer Destination Step 1 (2024): Test Player ${tc.puzzleNum} transferred TO Arsenal.`,
      },
      {
        accepted: true,
        from_club: 'Brentford',
        to_club: 'Arsenal',
        year: '2024',
        fee_amount: tc.fee_amount,
        stat: tc.stat,
        reason: tc.reason,
      }
    );
    assertRejectedCleanly(`transfer_destination ${tc.label}`, result);
    assert.strictEqual(
      result.response.reason,
      tdLoanGuardExpectedReason,
      `transfer_destination ${tc.label} must return td_loan_or_free reason`
    );
  }

  // 5. Cache key transliteration for non-decomposing Latin characters
  const cacheTranslitPairs = [
    ['Martin Ødegaard', 'Martin Odegaard', 'martin_odegaard'],
    ['Łukasz Fabiański', 'Lukasz Fabianski', 'lukasz_fabianski'],
    ['Pascal Groß', 'Pascal Gross', 'pascal_gross'],
  ];
  for (const [accented, ascii, expected] of cacheTranslitPairs) {
    assert.strictEqual(
      sandbox.normalizeVarGuessForCache_(accented),
      expected,
      `normalizeVarGuessForCache_ must fold "${accented}" to "${expected}"`
    );
    assert.strictEqual(
      sandbox.normalizeVarGuessForCache_(accented),
      sandbox.normalizeVarGuessForCache_(ascii),
      `Cache normalization must match for "${accented}" vs "${ascii}"`
    );
    const k1 = sandbox.buildVarRulingCacheKey_('top_scorers', '1', accented, 'Arsenal', 'ctx', {});
    const k2 = sandbox.buildVarRulingCacheKey_('top_scorers', '1', ascii, 'Arsenal', 'ctx', {});
    assert.strictEqual(k1, k2, `Cache keys must match for "${accented}" vs "${ascii}"`);
    assert(k1.length < 250, 'Cache key must remain under 250 characters');
  }

  // 6. Club Connect 3-letter hidden surname anti-spoiler redaction
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 206,
        theme: 'Club Connect',
        guess: 'Chelsea',
        players: ['Harry Kane', 'Christian Eriksen', 'Dele Alli', 'Heung-Min Son', 'Bryan Gil'],
        revealedCount: 3,
        context:
          'Club Connect puzzle. Hint players (3 revealed): Harry Kane, Christian Eriksen, Dele Alli.',
      },
      {
        accepted: false,
        club: 'Chelsea',
        reason: 'Son never played for Chelsea.',
      }
    );
    assert.strictEqual(response.accepted, false);
    assert.strictEqual(
      response.reason,
      'Not all 5 puzzle players could be verified for Chelsea.',
      'club_connect must redact leaked 3-letter hidden surname "Son"'
    );
  }
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'club_connect',
        puzzleNum: 207,
        theme: 'Club Connect',
        guess: 'Chelsea',
        players: ['Harry Kane', 'Christian Eriksen', 'Dele Alli', 'Heung-Min Son', 'Bryan Gil'],
        revealedCount: 3,
        context:
          'Club Connect puzzle. Hint players (3 revealed): Harry Kane, Christian Eriksen, Dele Alli.',
      },
      {
        accepted: false,
        club: 'Chelsea',
        reason: 'Gil never played for Chelsea.',
      }
    );
    assert.strictEqual(response.accepted, false);
    assert.strictEqual(
      response.reason,
      'Not all 5 puzzle players could be verified for Chelsea.',
      'club_connect must redact leaked 3-letter hidden surname "Gil"'
    );
  }

  // 7. markSheetRowApplied_ acquires and releases ScriptLock in finally
  {
    const { sandbox: lockSandbox, sheets } = loadGasSandbox({});
    const lockEvents = [];
    lockSandbox.LockService = {
      getScriptLock: () => ({
        tryLock: (ms) => {
          lockEvents.push(`tryLock:${ms}`);
          return true;
        },
        releaseLock: () => {
          lockEvents.push('releaseLock');
        },
      }),
    };
    const testSheet = createMockSheet([
      ['ID', 'Applied Date'],
      ['row-1', ''],
    ]);
    sheets['Test Sheet'] = testSheet;
    const out = lockSandbox.markSheetRowApplied_(
      { rowIndex: 2, appliedDate: '2026-12-26T00:00:00Z' },
      {
        sheetName: 'Test Sheet',
        resolveColumns: () => ({ readColCount: 2, appliedColNumber: 2 }),
        validateRow: () => ({ ok: true }),
        invalidateCaches: () => {},
      }
    );
    assert.strictEqual(JSON.parse(out.getContent()).status, 'success');
    assert.deepStrictEqual(lockEvents, ['tryLock:10000', 'releaseLock']);

    // Release must still run on validation error
    lockEvents.length = 0;
    const errOut = lockSandbox.markSheetRowApplied_(
      { rowIndex: 2 },
      {
        sheetName: 'Test Sheet',
        resolveColumns: () => ({ readColCount: 2, appliedColNumber: 2 }),
        validateRow: () => ({ error: 'Already applied' }),
        invalidateCaches: () => {},
      }
    );
    assert.strictEqual(JSON.parse(errOut.getContent()).status, 'error');
    assert.deepStrictEqual(lockEvents, ['tryLock:10000', 'releaseLock']);

    // Lock timeout returns clean error without writing
    lockSandbox.LockService = {
      getScriptLock: () => ({
        tryLock: () => false,
        releaseLock: () => {
          throw new Error('releaseLock must not be called when tryLock returns false');
        },
      }),
    };
    const busyOut = lockSandbox.markSheetRowApplied_(
      { rowIndex: 2, appliedDate: '2026-12-27T00:00:00Z' },
      {
        sheetName: 'Test Sheet',
        resolveColumns: () => ({ readColCount: 2, appliedColNumber: 2 }),
        validateRow: () => ({ ok: true }),
        invalidateCaches: () => {},
      }
    );
    assert.strictEqual(JSON.parse(busyOut.getContent()).status, 'error');
    assert.strictEqual(testSheet._rows[1][1], '2026-12-26T00:00:00Z');
  }

  console.log(
    '  ✓ Passport FC prompt, club prefix parity, evidence qualifiers, Transfer Destination guards, cache transliteration, 3-letter anti-spoiler, and markSheetRowApplied_ ScriptLock pass'
  );
}

function testExactCutoffFeeAndRoundedScaling() {
  const { sandbox } = loadGasSandbox({});

  // 1. IEEE-754 float scaling & rounding in GAS helpers
  assert.strictEqual(
    sandbox.parseNumericFee('€16.4M', ''),
    16400000,
    'parseNumericFee("€16.4M") must round to exact integer 16400000'
  );
  assert.strictEqual(
    sandbox.parseNumericFee(16.4, ''),
    16400000,
    'parseNumericFee(16.4) must round to exact integer 16400000'
  );
  assert.strictEqual(
    sandbox.scaleMatchedFee_(['€16.4M', '16.4', 'M']),
    16400000,
    'scaleMatchedFee_ must round 16.4M to exact integer 16400000'
  );
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €16.4M.'),
    16400000,
    'parseCutoffFeeFromContext must round 16.4M to exact integer 16400000'
  );
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €41.25M.'),
    41250000
  );
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €7.29M.'),
    7290000
  );
  assert.strictEqual(
    sandbox.parseCutoffFeeFromContext('10th-place cutoff fee is €9.34M.'),
    9340000
  );

  // 2. handleVarCheck exact tie with €16.4M against 16400000 passes
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 901,
        theme: 'Arsenal',
        guess: 'Exact Float Tie',
        cutoff_fee: 16400000,
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €16.4M.',
      },
      {
        accepted: true,
        reason: 'Signed for €16.4M.',
        stat: '€16.4M Transfer',
        fee_amount: '€16.4M',
        year: '2024',
        from_club: 'Bologna',
        to_club: 'Arsenal',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      '€16.4M transfer against 16400000 cutoff_fee must pass server check'
    );
  }

  // 3. handleVarCheck prefers payload.cutoff_fee over 1-decimal rounded context (UP_FALSE_REJECT fix)
  {
    const { response, sheets } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 902,
        theme: 'Juventus',
        guess: 'Exact Upward Tie',
        cutoff_fee: 41250000,
        context:
          'Top record signings / incoming transfers TO Juventus (club mode). 10th-place cutoff fee is €41.3M.',
      },
      {
        accepted: true,
        reason: 'Signed for €41.25M.',
        stat: '€41.25M Transfer',
        fee_amount: '€41.25M',
        year: '2024',
        from_club: 'Atalanta',
        to_club: 'Juventus',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Exact tie 41250000 must pass when payload.cutoff_fee=41250000 even if context says €41.3M'
    );
    assert.strictEqual(sheets['Puzzle Overrides']._rows.length, 2);
  }

  // 4. handleVarCheck rejects below-cutoff on downward-rounded puzzle with distinct formatted fees
  {
    const res = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 903,
        theme: 'Genoa',
        guess: 'Below Downward Cutoff',
        cutoff_fee: 9340000,
        context:
          'Top record signings / incoming transfers TO Genoa (club mode). 10th-place cutoff fee is €9.3M.',
      },
      {
        accepted: true,
        reason: 'Signed for €9.3M.',
        stat: '€9.3M Transfer',
        fee_amount: 9300000,
        year: '2023',
        from_club: 'Empoli',
        to_club: 'Genoa',
      }
    );
    assertRejectedCleanly('server downward-rounded cutoff_fee 9300000 < 9340000', res);
    assert(
      res.response.reason.includes('€9.3M') && res.response.reason.includes('€9.34M'),
      `Rejection reason must show distinct precision (€9.3M vs €9.34M), got: ${res.response.reason}`
    );
  }

  // 5. Backward compatibility: omitting cutoff_fee falls back to parseCutoffFeeFromContext
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 904,
        theme: 'Arsenal',
        guess: 'Legacy Client Player',
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Signed for €25.0M.',
        stat: '€25.0M Transfer',
        fee_amount: 25000000,
        year: '2023',
        from_club: 'Ajax',
        to_club: 'Arsenal',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Legacy client omitting cutoff_fee must still succeed via parseCutoffFeeFromContext fallback'
    );
  }

  // 6. Fail-closed security: invalid/zero/negative/non-integer/non-finite cutoff_fee must fail closed
  for (const badCutoff of [0, -100, 'abc', 16.4, true]) {
    const res = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 905,
        theme: 'Arsenal',
        guess: 'Bad Cutoff Player',
        cutoff_fee: badCutoff,
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Signed for €50M.',
        stat: '€50M Transfer',
        fee_amount: 50000000,
        year: '2024',
        from_club: 'Ajax',
        to_club: 'Arsenal',
      }
    );
    assertRejectedCleanly(`invalid payload.cutoff_fee=${JSON.stringify(badCutoff)}`, res);
  }

  // 7. buildVarRulingCacheKey_ produces distinct keys when cutoff_fee differs
  const baseKeyNoCutoff = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Declan Rice',
    'Arsenal',
    'context',
    {}
  );
  const baseKeyZeroCutoff = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Declan Rice',
    'Arsenal',
    'context',
    { cutoff_fee: 0 }
  );
  const keyA = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Declan Rice',
    'Arsenal',
    'context',
    { cutoff_fee: 41250000 }
  );
  const keyB = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Declan Rice',
    'Arsenal',
    'context',
    { cutoff_fee: 41300000 }
  );
  assert.strictEqual(
    baseKeyNoCutoff,
    baseKeyZeroCutoff,
    'Cache key without cutoff_fee must match cutoff_fee=0 for backward compatibility'
  );
  assert.notStrictEqual(
    keyA,
    keyB,
    'buildVarRulingCacheKey_ must produce distinct cache keys when cutoff_fee differs'
  );
  assert.notStrictEqual(
    keyA,
    baseKeyNoCutoff,
    'buildVarRulingCacheKey_ must distinguish requests with cutoff_fee from requests without it'
  );

  // 8. Client top_transfers.js: buildVarPayload, buildVarContext, parseVarApproval, parseCloudOverride
  const ttConfig = extractTop10Config('src/engines/top_transfers.js');
  const floatGame = {
    name: 'Arsenal',
    mode: 'club',
    transfers: [{ player_name: 'Cutoff', transfer_fee: '16400000.0' }],
  };
  assert.deepStrictEqual(
    { ...ttConfig.buildVarPayload('Test Player', floatGame) },
    { cutoff_fee: 16400000 },
    'buildVarPayload must return exact integer cutoff_fee'
  );
  assert(
    ttConfig.buildVarContext('Test Player', floatGame).includes('cutoff fee is €16.4M.'),
    'buildVarContext must emit exact cutoff fee €16.4M'
  );

  const clientVar164 = ttConfig.parseVarApproval(
    'Float Tie Player',
    { fee_amount: '€16.4M', year: '2024', from_club: 'Bologna', to_club: 'Arsenal' },
    floatGame
  );
  assert(
    clientVar164 && clientVar164.sortValue === 16400000,
    'parseVarApproval must round €16.4M to 16400000'
  );

  const clientOv164 = ttConfig.parseCloudOverride(
    {
      player_name: 'Float Tie Player',
      fee_amount: '€16.4M',
      year: '2024',
      from_club: 'Bologna',
      to_club: 'Arsenal',
    },
    floatGame,
    []
  );
  assert(
    clientOv164 && clientOv164.sortValue === 16400000,
    'parseCloudOverride must round €16.4M to 16400000'
  );

  // 9. Zero client-server cutoff disagreements across all puzzles in both live CSVs (including all 85 drifting puzzles)
  const csvSpecs = [
    { file: 'daily_transfer_games.csv', mode: 'club', targetCol: 'selected_club' },
    {
      file: 'daily_nationality_transfer_games.csv',
      mode: 'nationality',
      targetCol: 'selected_nationality',
    },
  ];
  let totalPuzzlesChecked = 0;
  let driftingPuzzlesChecked = 0;
  for (const spec of csvSpecs) {
    const lines = fs.readFileSync(path.join(REPO_ROOT, spec.file), 'utf8').trim().split(/\r?\n/);
    const headers = lines[0].split(',');
    const dayIdx = headers.indexOf('game_day');
    const feeIdx = headers.indexOf('transfer_fee');
    const targetIdx = headers.indexOf(spec.targetCol);
    const byDay = new Map();
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      const day = cols[dayIdx];
      const fee = parseFloat(cols[feeIdx]);
      const target = cols[targetIdx];
      if (!byDay.has(day)) byDay.set(day, { target, fees: [] });
      byDay.get(day).fees.push(fee);
    }
    for (const [day, entry] of byDay.entries()) {
      totalPuzzlesChecked++;
      const minFee = Math.round(Math.min(...entry.fees));
      const oneDecimalRounded =
        minFee >= 1e6
          ? Math.round(parseFloat((minFee / 1e6).toFixed(1)) * 1e6)
          : Math.round(parseFloat((minFee / 1e3).toFixed(0)) * 1e3);
      if (oneDecimalRounded !== minFee) driftingPuzzlesChecked++;

      const gameData = {
        name: entry.target,
        mode: spec.mode,
        transfers: [{ player_name: 'Cutoff', transfer_fee: String(minFee) }],
      };
      const payloadHook = ttConfig.buildVarPayload('Test Player', gameData);
      assert.strictEqual(
        payloadHook.cutoff_fee,
        minFee,
        `${spec.file} day ${day}: buildVarPayload cutoff_fee mismatch`
      );
      const ctx = ttConfig.buildVarContext('Test Player', gameData);
      const parsedCtxCutoff = sandbox.parseCutoffFeeFromContext(ctx);
      assert.strictEqual(
        parsedCtxCutoff,
        minFee,
        `${spec.file} day ${day}: context cutoff "${ctx}" must parse to exact ${minFee}`
      );

      // Exact tie passes both server (parseNumericFee >= cutoff) and client (parseVarApproval & parseCloudOverride)
      const exactFeeStr = `€${(minFee / 1e6).toFixed(6).replace(/\.?0+$/, '')}M`;
      const serverExact = sandbox.parseNumericFee(exactFeeStr, '');
      assert.strictEqual(serverExact, minFee);
      assert.strictEqual(serverExact < minFee, false);

      const approvalPayload =
        spec.mode === 'club'
          ? { fee_amount: exactFeeStr, year: '2024', from_club: 'Other FC', to_club: entry.target }
          : {
              fee_amount: exactFeeStr,
              year: '2024',
              from_club: 'Club A',
              to_club: 'Club B',
              nationality: entry.target,
            };
      const clientApproved = ttConfig.parseVarApproval('Test Player', approvalPayload, gameData);
      assert(
        clientApproved && clientApproved.sortValue === minFee,
        `${spec.file} day ${day}: client parseVarApproval must accept exact tie ${exactFeeStr}`
      );
      const clientOverride = ttConfig.parseCloudOverride(
        { player_name: 'Test Player', ...approvalPayload },
        gameData,
        []
      );
      assert(
        clientOverride && clientOverride.sortValue === minFee,
        `${spec.file} day ${day}: client parseCloudOverride must accept exact tie ${exactFeeStr}`
      );

      // Strictly below cutoff fails both server and client
      const belowFee = minFee - 10000;
      assert.strictEqual(belowFee < minFee, true);
      const belowPayload = { ...approvalPayload, fee_amount: belowFee };
      assert.strictEqual(
        ttConfig.parseVarApproval('Test Player', belowPayload, gameData),
        null,
        `${spec.file} day ${day}: client parseVarApproval must reject below-cutoff fee ${belowFee}`
      );
      assert.strictEqual(
        ttConfig.parseCloudOverride({ player_name: 'Test Player', ...belowPayload }, gameData, []),
        null,
        `${spec.file} day ${day}: client parseCloudOverride must reject below-cutoff fee ${belowFee}`
      );
    }
  }
  assert(totalPuzzlesChecked >= 720, `Expected >= 720 puzzles checked, got ${totalPuzzlesChecked}`);
  assert(
    driftingPuzzlesChecked >= 80,
    `Expected >= 80 drifting puzzles checked, got ${driftingPuzzlesChecked}`
  );

  // 10. Verify footy-top10-engine.js & src/footy-ui/js/var.js forward cutoff_fee
  const top10Src = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
  assert(
    top10Src.includes('config.buildVarPayload?.('),
    'footy-top10-engine.js must invoke config.buildVarPayload'
  );
  const varJsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'var.js'), 'utf8');
  assert(
    varJsSrc.includes('payload.cutoff_fee = Math.round(cf)'),
    'src/footy-ui/js/var.js must forward positive integer payload.cutoff_fee'
  );

  console.log(
    `  ✓ Exact integer cutoff_fee, Math.round fee scaling, cache keys, and all ${totalPuzzlesChecked} puzzles (${driftingPuzzlesChecked} previously drifting) pass`
  );
}

function testHardenedTransferAndClubSpanVarGuards() {
  const { sandbox } = loadGasSandbox({});

  // 1. Live false positive regression (VAR Reviews row 425 / Puzzle Overrides row 52):
  // Merih Demiral with from_club: "Atalanta BC" while reason cites Juventus -> Al-Ahli
  assertRejectedCleanly(
    'top_transfers Nationality Mode Merih Demiral club contradiction in reason',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 46,
        puzzleId: 'league:world-cup:turkey',
        theme: 'Turkey',
        guess: 'Merih Demiral',
        cutoff_fee: 21100000,
        context:
          'Top transfers for Turkey players (nationality mode). 10th-place cutoff fee is €21.1M.',
      },
      {
        accepted: true,
        reason:
          'Merih Demiral represents Turkey internationally and transferred from Sassuolo to Juventus in 2019 for a verified fee of €19.5M, but his transfer from Juventus to Al-Ahli in 2023 for €23.0M exceeds the €21.1M cutoff.',
        stat: '€23.0M Transfer',
        fee_amount: 23000000,
        year: '2023',
        from_club: 'Atalanta BC',
        to_club: 'Al-Ahli SFC',
        nationality: 'Turkey',
      }
    )
  );

  // 2. Empty from_club or to_club fails closed in both Club Mode and Nationality Mode
  assertRejectedCleanly(
    'top_transfers Nationality Mode empty from_club',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 46,
        theme: 'Turkey',
        guess: 'Empty From Player',
        cutoff_fee: 21100000,
        context:
          'Top transfers for Turkey players (nationality mode). 10th-place cutoff fee is €21.1M.',
      },
      {
        accepted: true,
        reason: 'Transferred to Benfica for €25.0M in 2023.',
        stat: '€25.0M Transfer',
        fee_amount: 25000000,
        year: '2023',
        from_club: '',
        to_club: 'Benfica',
        nationality: 'Turkey',
      }
    )
  );
  assertRejectedCleanly(
    'top_transfers Nationality Mode empty to_club',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 46,
        theme: 'Turkey',
        guess: 'Empty To Player',
        cutoff_fee: 21100000,
        context:
          'Top transfers for Turkey players (nationality mode). 10th-place cutoff fee is €21.1M.',
      },
      {
        accepted: true,
        reason: 'Transferred from Feyenoord for €25.0M in 2023.',
        stat: '€25.0M Transfer',
        fee_amount: 25000000,
        year: '2023',
        from_club: 'Feyenoord',
        to_club: '',
        nationality: 'Turkey',
      }
    )
  );
  assertRejectedCleanly(
    'top_transfers Club Mode empty from_club',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 12,
        theme: 'Arsenal',
        guess: 'Club Mode Empty From',
        cutoff_fee: 25000000,
        context:
          'Top record signings / incoming transfers TO Arsenal (club mode). 10th-place cutoff fee is €25.0M.',
      },
      {
        accepted: true,
        reason: 'Joined Arsenal for €50.0M in 2023.',
        stat: '€50.0M Transfer',
        fee_amount: 50000000,
        year: '2023',
        from_club: '',
        to_club: 'Arsenal',
      }
    )
  );

  // 3. Self-transfers fail closed (exact and canonical alias)
  assertRejectedCleanly(
    'top_transfers Nationality Mode self-transfer via alias (Man City -> Manchester City)',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 47,
        theme: 'England',
        guess: 'Self Transfer Player',
        cutoff_fee: 30000000,
        context:
          'Top transfers for England players (nationality mode). 10th-place cutoff fee is €30.0M.',
      },
      {
        accepted: true,
        reason: 'Moved from Man City to Manchester City for €60.0M.',
        stat: '€60.0M Transfer',
        fee_amount: 60000000,
        year: '2023',
        from_club: 'Man City',
        to_club: 'Manchester City',
        nationality: 'England',
      }
    )
  );

  // 4. Fee sanity ceiling: > €250M fails closed; <= €250M passes
  assertRejectedCleanly(
    'top_transfers fee above €250M sanity ceiling',
    invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 48,
        theme: 'Brazil',
        guess: 'Inflated Fee Player',
        cutoff_fee: 40000000,
        context:
          'Top transfers for Brazil players (nationality mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Transferred from Barcelona to PSG in 2023 for €260.0M.',
        stat: '€260.0M Transfer',
        fee_amount: 260000000,
        year: '2023',
        from_club: 'Barcelona',
        to_club: 'PSG',
        nationality: 'Brazil',
      }
    )
  );
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 49,
        theme: 'Turkey',
        guess: 'Orkun Kökçü',
        cutoff_fee: 21000000,
        context:
          'Top transfers for Turkey players (nationality mode). 10th-place cutoff fee is €21.0M.',
      },
      {
        accepted: true,
        reason:
          'Orkun Kökçü is a Turkish international whose transfer from Feyenoord to Benfica in 2023 for €25.0M exceeds the €21M cutoff.',
        stat: '€25.0M Transfer',
        fee_amount: 25000000,
        year: '2023',
        from_club: 'Feyenoord',
        to_club: 'SL Benfica',
        nationality: 'Turkey',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid Nationality Mode transfer with canonical club alias in reason (Benfica vs SL Benfica) must pass'
    );
  }
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 50,
        theme: 'Juventus',
        guess: 'Teun Koopmeiners',
        cutoff_fee: 40000000,
        context:
          'Top record signings / incoming transfers TO Juventus (club mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Transferred from Atalanta to Juventus in 2024 for €54.7M.',
        stat: '€54.7M Transfer',
        fee_amount: 54700000,
        year: '2024',
        from_club: 'Atalanta BC',
        to_club: 'Juventus',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid Club Mode transfer with club alias Atalanta vs Atalanta BC in reason must pass'
    );
  }
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_transfers',
        puzzleNum: 51,
        theme: 'Brazil',
        guess: 'Ceiling Boundary Player',
        cutoff_fee: 40000000,
        context:
          'Top transfers for Brazil players (nationality mode). 10th-place cutoff fee is €40.0M.',
      },
      {
        accepted: true,
        reason: 'Transferred from Barcelona to PSG in 2023 for €250.0M.',
        stat: '€250.0M Transfer',
        fee_amount: 250000000,
        year: '2023',
        from_club: 'Barcelona',
        to_club: 'PSG',
        nationality: 'Brazil',
      }
    );
    assert.strictEqual(response.accepted, true, 'Transfer fee at exact €250M ceiling must pass');
  }

  // 5. Live false positive regression (VAR Reviews row 430 / Puzzle Overrides row 55):
  // Edin Dzeko for Manchester City (2012–2026) with missing year, out-of-range year, or 2011-2015 span
  assertRejectedCleanly(
    'top_scorers club_span Edin Dzeko missing year',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Edin Dzeko',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason: 'Edin Dzeko scored 72 goals for Manchester City, exceeding the 57-goal cutoff.',
        stat: '72 Goals',
        goals: 72,
        year: '',
        club: 'Manchester City',
      }
    )
  );
  assertRejectedCleanly(
    'top_scorers club_span Edin Dzeko out-of-range year (2011)',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Edin Dzeko',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason: 'Edin Dzeko scored 72 goals for Manchester City.',
        stat: '72 Goals',
        goals: 72,
        year: '2011',
        club: 'Manchester City',
      }
    )
  );
  assertRejectedCleanly(
    'top_scorers club_span Edin Dzeko 2011-2015 career span in reason',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Edin Dzeko',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Edin Dzeko scored 72 goals for Manchester City from 2011-2015, exceeding the 57-goal cutoff.',
        stat: '72 Goals',
        goals: 72,
        year: '2015',
        club: 'Manchester City',
      }
    )
  );
  assertRejectedCleanly(
    'top_scorers club_span Edin Dzeko between 2011 and 2015 in reason',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Edin Dzeko',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Edin Dzeko scored 72 goals for Manchester City between 2011 and 2015, exceeding the 57-goal cutoff.',
        stat: '72 Goals',
        goals: 72,
        year: '2015',
        club: 'Manchester City',
      }
    )
  );

  // 6. Valid club_span approvals (in-window and straddling with explicit subtraction subtotal) pass
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Riyad Mahrez',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Riyad Mahrez scored 78 goals for Man City from 2018-2023, exceeding the 57-goal cutoff.',
        stat: '78 Goals',
        goals: 78,
        year: '2018-2023',
        club: 'Man City',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid in-window club_span appeal with club alias Man City must pass'
    );
  }
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Sergio Aguero',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Sergio Aguero played for Manchester City from 2011-2021; subtracting pre-2012 seasons leaves 230 goals in 2012-2021.',
        stat: '230 Goals',
        goals: 230,
        year: '2012-2021',
        club: 'Manchester City',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Straddling-era club_span appeal with explicit pre-startYear subtraction subtotal must pass'
    );
  }

  // 7. Prompt parity: both getVarGameCriteria_ and src/engines/top_scorers.js include pre-startYear subtraction & fail-closed split rules
  const gasCriteria = sandbox.getVarGameCriteria_(
    'top_scorers',
    'Manchester City (2012–2026)',
    'Edin Dzeko'
  );
  assert(
    gasCriteria.includes('subtract all pre-2012 seasons') &&
      gasCriteria.includes('NEVER use their full club career total') &&
      gasCriteria.includes(
        'exact per-season splits cannot be verified, you MUST return accepted=false'
      ),
    'getVarGameCriteria_ must include pre-startYear subtraction and fail-closed split rules'
  );

  const tsConfig = extractTop10Config('src/engines/top_scorers.js');
  const clientCtx = tsConfig.buildVarContext('Edin Dzeko', {
    name: 'Manchester City (2012–2026)',
    scorers: [{ player_name: 'Cut', goals: 57 }],
  });
  assert(
    clientCtx.includes('Manchester City (2012–2026)') &&
      clientCtx.includes('10th-place cutoff is 57 goals') &&
      clientCtx.includes('pre-2012 totals') &&
      clientCtx.length < 350,
    'src/engines/top_scorers.js buildVarContext must concisely exclude pre-startYear totals under 350 chars'
  );

  console.log(
    '  ✓ Hardened top_transfers (clubs, self-transfer, €250M cap, reason cross-check) & top_scorers club_span year-window/prompt guards pass'
  );
}

function testEvidenceMentionsClubExhaustive345GroupParity() {
  const { sandbox } = loadGasSandbox({});
  const cfg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data', 'aliases_config.json'), 'utf8')
  );
  const groups = cfg.clubs.groups;
  assert.strictEqual(groups.length, 345, 'Expected 345 club groups in aliases_config.json');

  const jsFailures = [];
  const gasFailures = [];
  let pairCount = 0;

  for (const g of groups) {
    const terms = [g.display_name, ...(Array.isArray(g.aliases) ? g.aliases : [])];
    for (const requiredClub of terms) {
      for (const citedTerm of terms) {
        if (requiredClub === citedTerm) continue;
        pairCount++;
        const evidence = `Played for ${citedTerm} in 2020.`;
        if (!evidenceMentionsClub(evidence, requiredClub)) {
          jsFailures.push(`${requiredClub} <- ${citedTerm}`);
        }
        if (!sandbox.evidenceMentionsClub_(evidence, requiredClub)) {
          gasFailures.push(`${requiredClub} <- ${citedTerm}`);
        }
      }
    }
  }

  assert.strictEqual(
    jsFailures.length,
    0,
    `FootyUI.evidenceMentionsClub failed on ${jsFailures.length} club alias pairs: ${jsFailures.slice(0, 10).join(', ')}`
  );
  assert.strictEqual(
    gasFailures.length,
    0,
    `GAS evidenceMentionsClub_ failed on ${gasFailures.length} club alias pairs: ${gasFailures.slice(0, 10).join(', ')}`
  );

  // Disbanded clubs with (-YYYY) suffix must match bare cited stems after affix stripping in both JS and GAS
  const disbandedCases = [
    ['Played for Stal Kamyanske in 2017.', 'PFK Stal Kamyanske (-2018)'],
    ['Played for Tambov in 2020.', 'PFK Tambov (-2021)'],
    ['Played for Häcken in Allsvenskan.', 'BK Häcken'],
    ['Played for Genoa in Serie A.', 'Genoa CFC'],
    ['Played for Bizertin in Tunisia.', 'CA Bizertin'],
    ['Played for Boulogne in France.', 'US Boulogne'],
  ];
  for (const [evidence, requiredClub] of disbandedCases) {
    assert.strictEqual(
      evidenceMentionsClub(evidence, requiredClub),
      true,
      `FootyUI.evidenceMentionsClub must accept "${requiredClub}" in "${evidence}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, requiredClub),
      true,
      `GAS evidenceMentionsClub_ must accept "${requiredClub}" in "${evidence}"`
    );
  }

  // Homonym isolation and Brazilian state-suffix protection must remain intact in both JS and GAS
  const isolatedCases = [
    ['Played for Barcelona SC in Ecuador.', 'FC Barcelona'],
    ['Played for FC Barcelona in Spain.', 'Barcelona SC'],
    ['Played for Inter Milan in Serie A.', 'AC Milan'],
    ['Played for Liverpool Montevideo in Uruguay.', 'Liverpool'],
    ['Played for Atletico Madrid in La Liga.', 'Atlético CP'],
    ['Played for Inter Milan in Serie A.', 'FC Inter'],
    ['Played for Sporting CP in Portugal.', 'Sporting FC'],
    ['Played for Criciúma in Brazil.', 'Criciúma-SC'],
    ['Played for Porto in Portugal.', 'Porto-SC'],
  ];
  for (const [evidence, requiredClub] of isolatedCases) {
    assert.strictEqual(
      evidenceMentionsClub(evidence, requiredClub),
      false,
      `FootyUI.evidenceMentionsClub must reject isolated "${requiredClub}" in "${evidence}"`
    );
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, requiredClub),
      false,
      `GAS evidenceMentionsClub_ must reject isolated "${requiredClub}" in "${evidence}"`
    );
  }

  // End-to-end player_chain VAR appeal accepts prefixed/suffixed/disbanded clubs when Gemini cites the short stem
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 269,
        theme: 'Target Player: Alexander Isak',
        guess: 'Samuel Gustafson',
        clubs: ['BK Häcken', 'Genoa CFC'],
        context: 'Player Chain Step 1. Constraint: Must have played for BK Häcken & Genoa CFC.',
      },
      {
        accepted: true,
        club: 'Häcken',
        reason: 'Samuel Gustafson played for Häcken and Genoa.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'player_chain VAR must accept BK Häcken and Genoa CFC when evidence cites Häcken and Genoa'
    );
  }

  console.log(
    `  ✓ Exhaustive 345-club evidenceMentionsClub parity passed across ${pairCount} directed pairs (0 JS / 0 GAS failures)`
  );
}

function testClubSpanBig5UefaScopeAndUngroundedGuards() {
  const { sandbox } = loadGasSandbox({});

  // 1. Live false positives (VAR Reviews R437 & R439): Leeds United Championship scorers rejected
  {
    const woodRes = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 33,
        theme: 'Leeds United (2012–2026)',
        guess: 'Chris Wood',
        context: 'Top goalscorers for Leeds United (2012–2026). 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason:
          'Chris Wood scored 44 goals for Leeds United in the EFL Championship from 2015-2017.',
        stat: '44 Goals',
        goals: 44,
        year: '2015-2017',
        club: 'Leeds United',
      }
    );
    assertRejectedCleanly('club_span Chris Wood Championship', woodRes);
    assert(
      /championship/i.test(woodRes.response.reason) &&
        /do not count/i.test(woodRes.response.reason),
      'Chris Wood rejection reason must explain that Championship goals do not count'
    );
  }

  assertRejectedCleanly(
    'club_span Ross McCormack Championship and FA Cup',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 33,
        theme: 'Leeds United (2012–2026)',
        guess: 'Ross McCormack',
        context: 'Top goalscorers for Leeds United (2012–2026). 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason:
          'Ross McCormack scored 36 goals for Leeds United in the Championship and FA Cup between 2012 and 2014.',
        stat: '36 Championship Goals',
        goals: 36,
        year: '2012-2014',
        club: 'Leeds United',
      }
    )
  );

  // 2. Excluded second-tier leagues, domestic cups, and all-competition totals rejected fail-closed
  const excludedCases = [
    [
      '2. Bundesliga',
      '1. FC Köln (2012–2026)',
      'Simon Terodde',
      'Simon Terodde scored 29 goals in the 2. Bundesliga for 1. FC Köln in 2018-2019.',
      '29 Goals',
    ],
    [
      'DFB-Pokal',
      '1. FC Köln (2012–2026)',
      'Anthony Modeste',
      'Anthony Modeste scored 10 goals in the DFB-Pokal for 1. FC Köln from 2015-2022.',
      '10 Goals',
    ],
    [
      'FA Cup',
      'Leeds United (2012–2026)',
      'Cup Scorer',
      'Scored 8 goals in the FA Cup for Leeds United from 2018-2021.',
      '8 Goals',
    ],
    [
      'EFL Cup',
      'Leeds United (2012–2026)',
      'League Cup Scorer',
      'Scored 7 goals in the EFL Cup for Leeds United from 2019-2022.',
      '7 Goals',
    ],
    [
      'Segunda División',
      'Espanyol (2012–2026)',
      'Raul de Tomas',
      'Scored 23 goals in Segunda División for Espanyol in 2020-2021.',
      '23 Goals',
    ],
    [
      'Serie B',
      'Parma (2012–2026)',
      'Dennis Man',
      'Scored 11 goals in Serie B for Parma in 2023-2024.',
      '11 Goals',
    ],
    [
      'Ligue 2',
      'Saint-Étienne (2012–2026)',
      'Jean-Philippe Krasso',
      'Scored 17 goals in Ligue 2 for Saint-Étienne in 2022-2023.',
      '17 Goals',
    ],
    [
      'Copa del Rey',
      'Espanyol (2012–2026)',
      'Copa Scorer',
      'Scored 9 goals in the Copa del Rey for Espanyol from 2015-2019.',
      '9 Goals',
    ],
    [
      'Coppa Italia',
      'Parma (2012–2026)',
      'Coppa Scorer',
      'Scored 8 goals in the Coppa Italia for Parma from 2018-2021.',
      '8 Goals',
    ],
    [
      'Coupe de France',
      'Saint-Étienne (2012–2026)',
      'Coupe Scorer',
      'Scored 9 goals in the Coupe de France for Saint-Étienne from 2016-2020.',
      '9 Goals',
    ],
    [
      'all competitions',
      'Leeds United (2012–2026)',
      'All Comp Scorer',
      'Scored 25 goals across all competitions for Leeds United from 2018-2022.',
      '25 Goals',
    ],
  ];

  for (let i = 0; i < excludedCases.length; i++) {
    const [label, theme, guess, reason, stat] = excludedCases[i];
    const club = theme.replace(/\s*\(.*\)$/, '');
    assertRejectedCleanly(
      `club_span excluded competition (${label})`,
      invokeVarCheck(
        {
          gameId: 'top_scorers',
          puzzleNum: 300 + i,
          theme,
          guess,
          context: `Top goalscorers for ${theme}. 10th-place cutoff is 5 goals.`,
        },
        {
          accepted: true,
          reason,
          stat,
          goals: 15,
          year: '2018-2022',
          club,
        }
      )
    );
  }

  // 3. Live false positive (VAR Reviews R441): Yaya Toure-style ungrounded & career-total payloads rejected
  assertRejectedCleanly(
    'club_span Yaya Toure ungrounded vague total without competition/span',
    invokeVarCheckUngrounded(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Yaya Toure',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason: 'Yaya Toure scored 79 goals for Manchester City, exceeding the 57-goal cutoff.',
        stat: '79 Goals',
        goals: 79,
        year: '2012-2018',
        club: 'Manchester City',
      }
    )
  );

  assertRejectedCleanly(
    'club_span Yaya Toure ungrounded full career total',
    invokeVarCheckUngrounded(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Yaya Toure',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Yaya Toure scored 79 career goals for Manchester City in the Premier League and Champions League.',
        stat: '79 Goals',
        goals: 79,
        year: '2012-2018',
        club: 'Manchester City',
      }
    )
  );

  assertRejectedCleanly(
    'club_span Yaya Toure standalone pre-startYear tenure (joined in 2010) without subtraction',
    invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Yaya Toure',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Yaya Toure joined Manchester City in 2010 and scored 62 Premier League goals for the club.',
        stat: '62 Goals',
        goals: 62,
        year: '2012-2018',
        club: 'Manchester City',
      }
    )
  );

  // 4. Positive controls: valid Big-5 & UEFA scorers and straddling-era scorers with explicit subtraction pass
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 33,
        theme: 'Leeds United (2012–2026)',
        guess: 'Raphinha',
        context: 'Top goalscorers for Leeds United (2012–2026). 10th-place cutoff is 5 goals.',
      },
      {
        accepted: true,
        reason:
          'Raphinha scored 17 Premier League goals for Leeds United from 2020-2022, excluding FA Cup and EFL Cup appearances.',
        stat: '17 Premier League Goals',
        goals: 17,
        year: '2020-2022',
        club: 'Leeds United',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Valid Premier League club_span scorer echoing excluded cups must pass'
    );
  }

  {
    const { response } = invokeVarCheckUngrounded(
      {
        gameId: 'top_scorers',
        puzzleNum: 153,
        theme: 'Manchester City (2012–2026)',
        guess: 'Sergio Aguero',
        context: 'Top goalscorers for Manchester City (2012–2026). 10th-place cutoff is 57 goals.',
      },
      {
        accepted: true,
        reason:
          'Sergio Aguero played for Manchester City from 2011-2021; subtracting pre-2012 seasons leaves 197 Premier League and UEFA Champions League goals in 2012-2021.',
        stat: '197 Goals',
        goals: 197,
        year: '2012-2021',
        club: 'Manchester City',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Ungrounded straddling-era club_span scorer with explicit subtraction and qualifying competitions must pass'
    );
  }

  {
    const { response } = invokeVarCheckUngrounded(
      {
        gameId: 'top_scorers',
        puzzleNum: 145,
        theme: '1. FC Köln (2012–2026)',
        guess: 'Anthony Modeste',
        context: 'Top goalscorers for 1. FC Köln (2012–2026). 10th-place cutoff is 15 goals.',
      },
      {
        accepted: true,
        reason:
          'Anthony Modeste scored 64 Bundesliga goals for 1. FC Köln across 2015/16, 2016/17, and 2021/22.',
        stat: '64 Bundesliga Goals',
        goals: 64,
        year: '2015-2022',
        club: '1. FC Köln',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'Ungrounded in-window Big-5 top-flight scorer with explicit season split must pass'
    );
  }

  // 5. Prompt parity: both buildVarContext and getVarGameCriteria_ specify domestic top-flight + UEFA scope
  const gasClubCriteria = sandbox.getVarGameCriteria_(
    'top_scorers',
    'Leeds United (2012–2026)',
    'Chris Wood'
  );
  assert(
    gasClubCriteria.includes('domestic top-flight league') &&
      gasClubCriteria.includes('Big-5 top-flight leagues') &&
      gasClubCriteria.includes('Belgian Pro League') &&
      gasClubCriteria.includes('UEFA Champions League') &&
      gasClubCriteria.includes('UEFA Europa League') &&
      gasClubCriteria.includes('UEFA Conference League') &&
      gasClubCriteria.includes('Championship') &&
      gasClubCriteria.includes('2. Bundesliga') &&
      gasClubCriteria.includes('domestic cups') &&
      gasClubCriteria.includes('list the qualifying competitions counted'),
    'getVarGameCriteria_ must specify domestic top-flight + UEFA (UCL/UEL/UECL) scope and exclude second-tier/domestic cups'
  );

  const tsConfig = extractTop10Config('src/engines/top_scorers.js');
  const clientClubCtx = tsConfig.buildVarContext('Chris Wood', {
    name: 'Leeds United (2012–2026)',
    scorers: [{ player_name: 'Cut', goals: 5 }],
  });
  assert(
    clientClubCtx.includes('domestic top-flight leagues and UEFA main tournaments') &&
      clientClubCtx.includes('second-tier leagues') &&
      clientClubCtx.includes('domestic cups') &&
      clientClubCtx.includes('pre-2012 totals') &&
      clientClubCtx.length < 350,
    'src/engines/top_scorers.js buildVarContext must concisely specify domestic top-flight + UEFA scope and exclude second-tier/domestic cups/pre-start-year totals'
  );

  // 6. Non-Big-5 domestic top-flight (KAA Gent / Belgian Pro League, Conference League, etc.) pass
  //    while second-tier and pre-2012 career-total appeals still fail closed
  {
    const groundedGent = sandbox.validateClubSpanYearWindow_(
      '2018-2023',
      'Laurent Depoitre scored 46 Belgian Pro League goals for KAA Gent from 2018-2023.',
      '2012',
      '2026',
      { isUngrounded: false, stat: '46 Belgian Pro League Goals' }
    );
    assert.strictEqual(
      groundedGent.valid,
      true,
      'Grounded KAA Gent Belgian Pro League appeal must pass validateClubSpanYearWindow_'
    );

    const ungroundedGent = sandbox.validateClubSpanYearWindow_(
      '2018-2023',
      'Laurent Depoitre scored 46 Belgian Pro League goals for KAA Gent in 2019/20, 2020/21, and 2021/22.',
      '2012',
      '2026',
      { isUngrounded: true, stat: '46 Belgian Pro League Goals' }
    );
    assert.strictEqual(
      ungroundedGent.valid,
      true,
      'Ungrounded KAA Gent Belgian Pro League appeal must pass validateClubSpanYearWindow_'
    );

    const { response: groundedGentResp } = invokeVarCheck(
      {
        gameId: 'top_scorers',
        puzzleNum: 150,
        theme: 'KAA Gent (2012-2026)',
        guess: 'Jonathan David',
        context: tsConfig.buildVarContext('Jonathan David', {
          name: 'KAA Gent (2012-2026)',
          scorers: [{ player_name: 'Cut', goals: 25 }],
        }),
      },
      {
        accepted: true,
        reason:
          'Jonathan David scored 30 Jupiler Pro League and UEFA Europa League goals for KAA Gent across 2018/19 and 2019/20.',
        stat: '30 Goals',
        goals: 30,
        year: '2018-2020',
        club: 'KAA Gent',
      }
    );
    assert.strictEqual(
      groundedGentResp.accepted,
      true,
      'Grounded KAA Gent Jupiler Pro League appeal must pass full VAR validation'
    );

    const { response: ungroundedGentResp } = invokeVarCheckUngrounded(
      {
        gameId: 'top_scorers',
        puzzleNum: 151,
        theme: 'KAA Gent (2012-2026)',
        guess: 'Gift Orban',
        context: tsConfig.buildVarContext('Gift Orban', {
          name: 'KAA Gent (2012-2026)',
          scorers: [{ player_name: 'Cut', goals: 25 }],
        }),
      },
      {
        accepted: true,
        reason:
          'Gift Orban scored 27 Belgian Pro League and UEFA Conference League goals for KAA Gent in 2022/23 and 2023/24.',
        stat: '27 Goals',
        goals: 27,
        year: '2022-2024',
        club: 'KAA Gent',
      }
    );
    assert.strictEqual(
      ungroundedGentResp.accepted,
      true,
      'Ungrounded KAA Gent Belgian Pro League + UEFA Conference League appeal must pass full VAR validation'
    );

    const otherTopFlights = [
      ['Eredivisie', 'Scored 55 Eredivisie goals in 2018-2022.'],
      ['Primeira Liga', 'Scored 40 Primeira Liga goals in 2019-2023.'],
      ['Liga Portugal', 'Scored 38 Liga Portugal goals in 2020-2023.'],
      ['Scottish Premiership', 'Scored 60 Scottish Premiership goals in 2017-2021.'],
      ['Süper Lig', 'Scored 45 Süper Lig goals in 2018-2022.'],
      ['First Division', 'Scored 34 First Division goals in 2019-2022.'],
      ['UECL', 'Scored 18 UECL and Belgian Pro League goals in 2021-2023.'],
    ];
    for (const [label, reason] of otherTopFlights) {
      const check = sandbox.validateClubSpanYearWindow_('2018-2023', reason, '2012', '2026', {
        isUngrounded: true,
        stat: '30 Goals',
      });
      assert.strictEqual(
        check.valid,
        true,
        `Ungrounded ${label} top-flight appeal must pass validateClubSpanYearWindow_`
      );
    }

    const gentPre2012 = sandbox.validateClubSpanYearWindow_(
      '2012-2015',
      'Scored 60 career goals for KAA Gent in the Belgian Pro League.',
      '2012',
      '2026',
      { isUngrounded: true, stat: '60 Belgian Pro League Goals' }
    );
    assert.strictEqual(
      gentPre2012.valid,
      false,
      'KAA Gent full-career total without post-2012 subtraction must still fail closed'
    );
  }

  // 7. Cross-boundary contract test: every live games/top_scorers*.html puzzle and worst-case
  //    60-char club + 60-char player names must pass validateVarPayload (<= VAR_MAX_CONTEXT_LENGTH)
  {
    const gamesDir = path.join(REPO_ROOT, 'games');
    const liveFiles = fs
      .readdirSync(gamesDir)
      .filter((f) => /^top_scorers(?:_d\d+)?\.html$/.test(f))
      .sort();
    assert(
      liveFiles.length >= 1,
      `Expected at least 1 live games/top_scorers.html file, found ${liveFiles.length}`
    );

    for (const file of liveFiles) {
      const html = fs.readFileSync(path.join(gamesDir, file), 'utf8');
      const match = html.match(/const\s+DAILY_SCORERS_GAME\s*=\s*(\{[\s\S]*?\});/);
      assert(match, `Could not extract DAILY_SCORERS_GAME from games/${file}`);
      const gameData = JSON.parse(match[1]);
      const samplePlayer =
        (gameData.scorers && gameData.scorers[0] && gameData.scorers[0].player_name) ||
        'Test Player';
      const ctx = tsConfig.buildVarContext(samplePlayer, gameData);
      const err = sandbox.validateVarPayload({
        gameId: 'top_scorers',
        theme: gameData.name,
        guess: samplePlayer,
        context: ctx,
      });
      assert.strictEqual(
        err,
        null,
        `Live puzzle games/${file} (${gameData.name}) failed validateVarPayload (${ctx.length} chars): ${err}`
      );
      assert(
        ctx.length <= sandbox.VAR_MAX_CONTEXT_LENGTH,
        `Live puzzle games/${file} (${gameData.name}) exceeded VAR_MAX_CONTEXT_LENGTH (${ctx.length} > ${sandbox.VAR_MAX_CONTEXT_LENGTH})`
      );
      if (/\(\s*\d{4}\s*[-–—]\s*\d{4}\s*\)$/.test(gameData.name.trim())) {
        assert(
          ctx.length < 350,
          `Live club_span puzzle games/${file} (${gameData.name}) expected <350 chars, got ${ctx.length}`
        );
      }
    }

    const longClub = 'A'.repeat(60);
    const longPlayer = 'B'.repeat(60);
    const worstCaseTheme = `${longClub} (2012-2026)`;
    const worstCaseCtx = tsConfig.buildVarContext(longPlayer, {
      name: worstCaseTheme,
      scorers: [{ player_name: 'Cut', goals: 123 }],
    });
    assert(
      worstCaseCtx.length <= sandbox.VAR_MAX_CONTEXT_LENGTH,
      `Worst-case 60-char club + 60-char player context must stay <= ${sandbox.VAR_MAX_CONTEXT_LENGTH} chars, got ${worstCaseCtx.length}`
    );
    assert.strictEqual(
      sandbox.validateVarPayload({
        gameId: 'top_scorers',
        theme: worstCaseTheme,
        guess: longPlayer,
        context: worstCaseCtx,
      }),
      null,
      'Worst-case 60-char club + 60-char player club_span payload must pass validateVarPayload'
    );
  }

  console.log(
    '  ✓ Club-span domestic top-flight/UEFA scope, KAA Gent/non-Big-5 guards, and live buildVarContext->validateVarPayload contracts pass'
  );
}

function testPlayerChainYouthAndReserveHardening() {
  const { sandbox } = loadGasSandbox({});

  // 1. getVarGameCriteria_('player_chain') explicitly excludes youth academy, reserve, Castilla, and B-team appearances
  const pcCriteria = sandbox.getVarGameCriteria_(
    'player_chain',
    'Target Player: Xabi Alonso',
    'Carlos Dotor'
  );
  assert(
    /youth academy/i.test(pcCriteria) &&
      /reserve/i.test(pcCriteria) &&
      /castilla/i.test(pcCriteria) &&
      /b-team/i.test(pcCriteria) &&
      /do not qualify/i.test(pcCriteria),
    'getVarGameCriteria_ for player_chain must state that youth academy, reserve, Castilla, and B-team appearances do not qualify'
  );

  // 2. evidenceMentionsClub_ skips possessive 's' tokens before disallowed youth/reserve/B-team qualifiers
  const possessiveRejectedCases = [
    [
      "Carlos Dotor is a product of Real Madrid's youth academy (Real Madrid Castilla).",
      'Real Madrid',
    ],
    ["Graduated from Real Madrid's academy before joining Celta Vigo.", 'Real Madrid'],
    ["Played for Liverpool's reserves in 2018.", 'Liverpool'],
    ["Appeared for Barcelona's B team in Segunda.", 'Barcelona'],
    ["Featured for Chelsea's U-21 side in the EFL Trophy.", 'Chelsea'],
    ["Developed in Bayern Munich's U19 squad.", 'Bayern Munich'],
    ["Played for Real Madrid's Juvenil A team.", 'Real Madrid'],
    ["Played for Real Madrid's Castilla squad.", 'Real Madrid'],
  ];
  for (const [evidence, club] of possessiveRejectedCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      false,
      `evidenceMentionsClub_ must reject possessive non-senior mention of "${club}" in "${evidence}"`
    );
  }

  const possessiveAcceptedCases = [
    ["Made 364 appearances for Real Madrid's first team.", 'Real Madrid'],
    ["Featured regularly for Arsenal's senior squad in the Premier League.", 'Arsenal'],
    ['Played for Real Madrid Castilla in 2022.', 'Real Madrid Castilla'],
  ];
  for (const [evidence, club] of possessiveAcceptedCases) {
    assert.strictEqual(
      sandbox.evidenceMentionsClub_(evidence, club),
      true,
      `evidenceMentionsClub_ must accept valid mention of "${club}" in "${evidence}"`
    );
  }

  // 3. Exact Carlos Dotor production payload (VAR Reviews row 427 / Puzzle Overrides row 54) rejects cleanly
  const carlosDotorRequest = {
    gameId: 'player_chain',
    puzzleId: 'league:champions-league:xabi-alonso-4',
    step_number: 1,
    theme: 'Target Player: Xabi Alonso',
    guess: 'Carlos Dotor',
    clubs: ['Real Madrid', 'Celta Vigo'],
    context: 'Player Chain Step 1. Constraint: Must have played for Real Madrid & Celta Vigo.',
  };
  const carlosDotorLlmPayload = {
    accepted: true,
    club: 'Real Madrid',
    from_club: 'Real Madrid Youth',
    to_club: 'Real Madrid Castilla',
    stat: 'Real Madrid Youth Graduate',
    reason:
      "Carlos Dotor is a product of Real Madrid's youth academy (Real Madrid Castilla) and played for Celta Vigo.",
  };
  assertRejectedCleanly(
    'Carlos Dotor production payload (grounded)',
    invokeVarCheck(carlosDotorRequest, carlosDotorLlmPayload)
  );
  assertRejectedCleanly(
    'Carlos Dotor production payload (ungrounded)',
    invokeVarCheckUngrounded(carlosDotorRequest, carlosDotorLlmPayload)
  );

  // 4. Bare varResult.club must not satisfy required club when substantive evidence is youth-only or missing
  assertRejectedCleanly(
    'player_chain bare varResult.club cannot mask youth-only substantive fields',
    invokeVarCheck(carlosDotorRequest, {
      accepted: true,
      club: 'Real Madrid',
      from_club: 'Real Madrid Youth',
      to_club: 'Real Madrid Castilla',
      stat: 'Real Madrid Youth Graduate',
      reason: 'Carlos Dotor played for Celta Vigo in La Liga.',
    })
  );

  // 5. Explicit non-senior disqualifier rejects youth/reserve/B-team/II/U18-U23/Juvenil/Youth Graduate
  //    even when reason contains an unflagged club mention without senior first-team substantiation
  const nonSeniorRejectCases = [
    {
      label: 'unflagged club mention alongside Castilla/Youth Graduate structured fields',
      clubs: ['Real Madrid', 'Celta Vigo'],
      guess: 'Carlos Dotor',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Castilla',
        to_club: 'Celta Vigo',
        stat: 'Real Madrid Youth Graduate',
        reason: 'Carlos Dotor came through at Real Madrid before joining Celta Vigo in 2023.',
      },
    },
    {
      label: 'negated senior first-team appearance for required club',
      clubs: ['Real Madrid', 'Celta Vigo'],
      guess: 'Carlos Dotor',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Castilla',
        to_club: 'Celta Vigo',
        reason:
          'Carlos Dotor played for Real Madrid Castilla and never made a senior first-team appearance for Real Madrid before joining Celta Vigo.',
      },
    },
    {
      label: 'senior appearances belong to a different club in the same sentence',
      clubs: ['Real Madrid', 'Celta Vigo'],
      guess: 'Carlos Dotor',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Youth',
        to_club: 'Celta Vigo',
        reason:
          'Carlos Dotor trained at Real Madrid and made 17 senior first-team appearances for Celta Vigo.',
      },
    },
    {
      label: 'Barcelona B reserve qualifier without senior first-team substantiation',
      clubs: ['Barcelona', 'Villarreal'],
      guess: 'Reserve Midfielder',
      llm: {
        accepted: true,
        club: 'Barcelona',
        from_club: 'Barcelona B',
        to_club: 'Villarreal',
        reason: 'Developed at Barcelona before signing for Villarreal.',
      },
    },
    {
      label: 'Bayern II qualifier without senior first-team substantiation',
      clubs: ['Bayern Munich', 'Augsburg'],
      guess: 'Reserve Defender',
      llm: {
        accepted: true,
        club: 'Bayern Munich',
        from_club: 'Bayern Munich II',
        to_club: 'Augsburg',
        reason: 'Spent three seasons at Bayern Munich before moving to Augsburg.',
      },
    },
    {
      label: 'Chelsea U21 / U18 / U19 / U23 qualifiers without senior substantiation',
      clubs: ['Chelsea', 'Southampton'],
      guess: 'Academy Wingback',
      llm: {
        accepted: true,
        club: 'Chelsea',
        from_club: 'Chelsea U21',
        to_club: 'Southampton',
        stat: 'Chelsea U18 & U19 & U23',
        reason: 'Came through at Chelsea and later played for Southampton.',
      },
    },
    {
      label: 'Liverpool Reserves qualifier without senior substantiation',
      clubs: ['Liverpool', 'Everton'],
      guess: 'Reserve Striker',
      llm: {
        accepted: true,
        club: 'Liverpool',
        from_club: 'Liverpool Reserves',
        to_club: 'Everton',
        reason: 'Was on the books at Liverpool before joining Everton.',
      },
    },
    {
      label: 'Juvenil prepositional youth graduate phrasing without senior substantiation',
      clubs: ['Real Madrid', 'Getafe'],
      guess: 'Youth Forward',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Juvenil',
        to_club: 'Getafe',
        reason: 'Youth graduate of Real Madrid who went on to play for Getafe.',
      },
    },
  ];
  for (let i = 0; i < nonSeniorRejectCases.length; i++) {
    const tc = nonSeniorRejectCases[i];
    assertRejectedCleanly(
      `player_chain non-senior disqualifier: ${tc.label}`,
      invokeVarCheck(
        {
          gameId: 'player_chain',
          puzzleNum: 400 + i,
          step_number: 1,
          theme: 'Target Player: Xabi Alonso',
          guess: tc.guess,
          clubs: tc.clubs,
          context: `Player Chain Step 1. Constraint: Must have played for ${tc.clubs.join(' & ')}.`,
        },
        tc.llm
      )
    );
  }

  // 6. Legitimate senior academy graduates with substantiated senior first-team appearances pass
  const validAcademyGradCases = [
    {
      label: 'Dani Carvajal (Castilla + youth academy + senior first-team appearances)',
      clubs: ['Real Madrid', 'Bayer Leverkusen'],
      guess: 'Dani Carvajal',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Castilla',
        to_club: 'Bayer Leverkusen',
        stat: 'Real Madrid Youth Graduate',
        reason:
          "Dani Carvajal graduated from Real Madrid's youth academy (Real Madrid Castilla), played for Bayer Leverkusen in 2012-13, and returned to make over 400 senior first-team appearances for Real Madrid.",
      },
    },
    {
      label: "Nacho (Real Madrid's academy + Real Madrid's first team)",
      clubs: ['Real Madrid', 'Al-Qadsiah'],
      guess: 'Nacho',
      llm: {
        accepted: true,
        club: 'Real Madrid',
        from_club: 'Real Madrid Castilla',
        to_club: 'Al-Qadsiah',
        reason:
          "Nacho graduated from Real Madrid's academy and played for Real Madrid's first team from 2012 to 2024 before joining Al-Qadsiah.",
      },
    },
    {
      label: 'Barcelona B graduate with senior appearances for Barcelona',
      clubs: ['Barcelona', 'Chelsea'],
      guess: 'Pedro',
      llm: {
        accepted: true,
        club: 'Barcelona',
        from_club: 'Barcelona B',
        to_club: 'Chelsea',
        reason:
          'Pedro rose through Barcelona B to make over 300 senior appearances for Barcelona before signing for Chelsea.',
      },
    },
  ];
  for (let i = 0; i < validAcademyGradCases.length; i++) {
    const tc = validAcademyGradCases[i];
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 450 + i,
        step_number: 1,
        theme: 'Target Player: Xabi Alonso',
        guess: tc.guess,
        clubs: tc.clubs,
        context: `Player Chain Step 1. Constraint: Must have played for ${tc.clubs.join(' & ')}.`,
      },
      tc.llm
    );
    assert.strictEqual(
      response.accepted,
      true,
      `player_chain must accept legitimate senior academy graduate: ${tc.label}`
    );
  }

  // 7. Legitimate club whose canonical name contains a qualifier token is still accepted
  {
    const { response } = invokeVarCheck(
      {
        gameId: 'player_chain',
        puzzleNum: 460,
        step_number: 1,
        theme: 'Target Player: Xabi Alonso',
        guess: 'Carlos Dotor',
        clubs: ['Real Madrid Castilla', 'Celta Vigo'],
        context:
          'Player Chain Step 1. Constraint: Must have played for Real Madrid Castilla & Celta Vigo.',
      },
      {
        accepted: true,
        club: 'Real Madrid Castilla',
        from_club: 'Real Madrid Castilla',
        to_club: 'Celta Vigo',
        reason: 'Carlos Dotor captained Real Madrid Castilla before transferring to Celta Vigo.',
      }
    );
    assert.strictEqual(
      response.accepted,
      true,
      'player_chain must still accept a club when the qualifier token is part of the required club name itself'
    );
  }

  console.log(
    '  ✓ player_chain youth/reserve/Castilla/B-team disqualifier, possessive guard, and senior academy graduate allowances pass'
  );
}

function runAll() {
  console.log('=== Testing Fail-Closed Server VAR Guards & Strict Client VAR Parsers ===');
  testFeeParsers();
  testServerFailClosedGuards();
  testClientTop10Engines();
  testClientFourNonTop10Engines();
  testVarUiClientRejection();
  testClubModesVarAndPolicyAlignment();
  testClubConnectAndTransferDestinationGuards();
  testPlayerChainStructuredAndFallbackParsing();
  testNationalityModeAndThisAndThatStructuredGuards();
  testRivalClubRejectionAndAliasMatching();
  testClubConnectAntiSpoilerSurnameRedaction();
  testAbbreviatedClubsServerClientParity();
  testNormalizeVarTextLatinFoldingParity();
  testCanonicalNationalityTaxonomyExhaustive();
  testCanonicalClubAliasesExhaustive();
  testEvidenceMentionsClubWordBoundaryAndAliases();
  testEvidenceMentionsClubExhaustive345GroupParity();
  testCommaFeeParsingReasonIsolationAndFailClosedMode();
  testTransferDestinationDottedClubNames();
  testHardenedFeeParsersGoalIsolationCriteriaAndAliases();
  testPlayerChainNationalityAndDottedTransferAliases();
  testTopScorersModeAwareCriteriaAndClubGuard();
  testFootyUIIsNationalityMatch();
  testLiveClubAliasesAndDisbandmentStripping();
  testVarPromptParityQualifiersTransferGuardsCacheAndLock();
  testExactCutoffFeeAndRoundedScaling();
  testHardenedTransferAndClubSpanVarGuards();
  testClubSpanBig5UefaScopeAndUngroundedGuards();
  testPlayerChainYouthAndReserveHardening();
  console.log('\n✅ All VAR fail-closed guard & parser regression tests passed!');
}

runAll();
