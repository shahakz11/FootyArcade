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
        getProperty: (key) => (key === 'GEMINI_API_KEY' ? 'test-gemini-key' : ''),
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
this.stripClubAffixes = stripClubAffixes;
this.canonicalClub = canonicalClub;
this.isClubMatch = isClubMatch;
this.evidenceMentionsClub = evidenceMentionsClub;`,
    clientSandbox,
    { filename: 'src/footy-ui/js/normalization.js' }
  );
  return clientSandbox;
}

const CLIENT_NORM = loadClientNormalization();
const normalizeStr = CLIENT_NORM.normalizeStr;
const stripClubAffixes = CLIENT_NORM.stripClubAffixes;
const isClubMatch = CLIENT_NORM.isClubMatch;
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
      saveCurrentProgress: () => {},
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
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      renderLadderUI: () => {},
      updateActiveStepPanel: () => {},
      saveCurrentProgress: () => {},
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
      saveCurrentProgress: () => {},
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
      saveCurrentProgress: () => {},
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
    saveCurrentProgress: () => {},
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
  console.log('\n✅ All VAR fail-closed guard & parser regression tests passed!');
}

runAll();
