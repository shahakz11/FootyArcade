'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function normalizeStr(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripClubAffixes(s) {
  return normalizeStr(s || '')
    .replace(
      /\b(?:fc|cf|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay: Number(delay) || 0 });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    get pendingCount() {
      return timers.size;
    },
    getPendingDelays() {
      return Array.from(timers.values()).map((t) => t.delay);
    },
    flushNext() {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      timers.delete(id);
      entry.fn();
      return true;
    },
    flushAll() {
      let guard = 0;
      while (timers.size > 0 && guard < 20) {
        guard++;
        this.flushNext();
      }
    },
  };
}

function loadFootyUIWithTimers({ modalOpen = false } = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const timers = createFakeTimers();
  let isModalOpen = modalOpen;

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    URLSearchParams,
    location: {
      hostname: 'localhost',
      pathname: '/games/top_transfers.html',
      href: 'http://localhost/games/top_transfers.html',
      search: '',
    },
    navigator: { userAgent: 'node-test' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      readyState: 'loading',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {} } },
      head: { appendChild: () => {} },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: (sel) => (sel === '.fa-var-modal-backdrop' && isModalOpen ? {} : null),
      querySelectorAll: () => [],
      createElement: () => ({
        style: { setProperty: () => {} },
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: () => {},
        addEventListener: () => {},
        appendChild: () => {},
        querySelector: () => null,
      }),
    },
    window: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'games/footy-ui.js' });

  return {
    FootyUI: sandbox.window.FootyUI,
    timers,
    setModalOpen(val) {
      isModalOpen = Boolean(val);
    },
  };
}

function loadI18n(lang = 'en') {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const sandbox = {
    window: {},
    document: {
      readyState: 'loading',
      documentElement: { lang },
      addEventListener: () => {},
      querySelectorAll: () => [],
    },
    location: {
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    console: { log: () => {}, warn: () => {}, error: () => {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'games/footy-i18n.js' });
  return sandbox.window.FootyI18n;
}

function testCreateVarLifecycleController() {
  const { FootyUI, timers, setModalOpen } = loadFootyUIWithTimers();
  assert.strictEqual(
    typeof FootyUI.createVarLifecycleController,
    'function',
    'FootyUI.createVarLifecycleController must be exported'
  );

  const varState = FootyUI.getVarState();
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  let gameOver = false;
  let endCalls = 0;
  let lives = 2;
  let varLifecycle;
  const livesCtrl = {
    get: () => lives,
    lose: (n = 1) => {
      lives = Math.max(0, lives - n);
      if (lives <= 0 && !varLifecycle.isAutoDeadSuppressed() && !gameOver) {
        endCalls++;
        gameOver = true;
      }
    },
    add: (n = 1) => {
      lives += n;
    },
    isDead: () => lives <= 0,
  };

  varLifecycle = FootyUI.createVarLifecycleController({
    isGameOver: () => gameOver,
    getLivesCtrl: () => livesCtrl,
    onEndGame: () => {
      endCalls++;
      gameOver = true;
    },
  });

  // 1. canOfferVar checks tokens, maxSuccess, and checkedPlayers
  assert.strictEqual(varLifecycle.canOfferVar('Kylian Mbappé'), true);
  varState.checkedPlayers.add(FootyUI.normalizeStr('Kylian Mbappé'));
  assert.strictEqual(varLifecycle.canOfferVar('Kylian Mbappe'), false);
  varState.checkedPlayers.clear();

  // 2. Non-final life miss does not schedule pending loss
  const nonFinal = varLifecycle.handleLifeLoss({ livesCtrl, guessName: 'Player A', delayMs: 5800 });
  assert.strictEqual(nonFinal.isFinalLife, false);
  assert.strictEqual(nonFinal.varAvailable, false);
  assert.strictEqual(lives, 1);
  assert.strictEqual(endCalls, 0);
  assert.strictEqual(timers.pendingCount, 0);

  // 3. Final-life miss defers loss while VAR is available
  const finalMiss = varLifecycle.handleLifeLoss({
    livesCtrl,
    guessName: 'Player B',
    delayMs: 5800,
  });
  assert.strictEqual(finalMiss.isFinalLife, true);
  assert.strictEqual(finalMiss.varAvailable, true);
  assert.strictEqual(lives, 0);
  assert.strictEqual(endCalls, 0, 'Final-life miss with VAR must NOT fire endGame immediately');
  assert.deepStrictEqual(timers.getPendingDelays(), [5800]);

  // 4. Pending loss pauses while .fa-var-modal-backdrop is open
  setModalOpen(true);
  timers.flushNext();
  assert.strictEqual(endCalls, 0, 'Pending loss must pause while VAR modal is open');
  assert.deepStrictEqual(timers.getPendingDelays(), [1000]);

  // 5. Rejection helper keeps unload protection without a 1000ms timer while modal is open,
  //    respects explicit positive delayMs, and finalizes immediately once modal is closed
  varLifecycle.handleRejection();
  assert.strictEqual(
    timers.pendingCount,
    0,
    'handleRejection while VAR modal is open must NOT schedule a 1000ms timer'
  );
  assert.strictEqual(endCalls, 0, 'handleRejection while VAR modal is open must wait for close');

  setModalOpen(false);
  // Explicit positive custom delayMs is still respected if passed
  varLifecycle.handleRejection(2500);
  assert.deepStrictEqual(timers.getPendingDelays(), [2500]);
  assert.strictEqual(endCalls, 0);

  // Default handleRejection() or non-number argument (e.g. VAR result object) finalizes immediately
  varLifecycle.handleRejection({ accepted: false });
  assert.strictEqual(timers.pendingCount, 0, 'handleRejection must clear timers when finalizing');
  assert.strictEqual(endCalls, 1, 'handleRejection must finalize immediately without 1000ms timer');
  assert.strictEqual(gameOver, true);

  // 5b. handleRejection no-ops when gameOver is true or player is not dead
  varLifecycle.handleRejection();
  assert.strictEqual(timers.pendingCount, 0, 'handleRejection must no-op when gameOver is true');
  gameOver = false;
  lives = 1;
  varLifecycle.handleRejection();
  assert.strictEqual(timers.pendingCount, 0, 'handleRejection must no-op when player is alive');
  gameOver = true;
  lives = 0;

  // 6. guardApproval rejects after gameOver
  let approvedCalls = 0;
  const lateOk = varLifecycle.guardApproval({
    isGameOver: () => gameOver,
    res: { accepted: true },
    onApprove: () => {
      approvedCalls++;
      return true;
    },
  });
  assert.strictEqual(lateOk, false, 'guardApproval must reject post-gameOver callbacks');
  assert.strictEqual(approvedCalls, 0);

  // 7. guardApproval rejects res.accepted === false and step mismatch
  gameOver = false;
  lives = 0;
  varLifecycle.schedulePendingLoss(5800);
  assert.strictEqual(
    varLifecycle.guardApproval({
      isGameOver: () => false,
      res: { accepted: false },
      onApprove: () => true,
    }),
    false,
    'guardApproval must reject res.accepted === false'
  );
  assert.strictEqual(
    varLifecycle.guardApproval({
      isGameOver: () => false,
      expectedStep: 0,
      getCurrentStep: () => 1,
      res: { accepted: true },
      onApprove: () => true,
    }),
    false,
    'guardApproval must reject stale-step appeals'
  );
  assert.strictEqual(timers.pendingCount, 1, 'Rejected guardApproval must not clear pending loss');

  // 8. Valid approval cancels pending loss
  assert.strictEqual(
    varLifecycle.guardApproval({
      isGameOver: () => false,
      expectedStep: 1,
      getCurrentStep: () => 1,
      res: { accepted: true },
      onApprove: () => {
        livesCtrl.add(1);
        return true;
      },
    }),
    true
  );
  assert.strictEqual(timers.pendingCount, 0, 'Approved VAR must cancel pending loss');
  assert.strictEqual(lives, 1);

  // 9. Final-life miss when VAR is NOT available fires onDead immediately
  varState.tokens = 0;
  endCalls = 0;
  varLifecycle.handleLifeLoss({ livesCtrl, guessName: 'Player C', delayMs: 5800 });
  assert.strictEqual(endCalls, 1, 'Final-life miss without VAR token must end game immediately');
  assert.strictEqual(timers.pendingCount, 0);

  console.log(
    '  ✓ FootyUI.createVarLifecycleController handles deferral, modal pause, rejection, and guards'
  );
}

function extractTop10Config(engineRelPath) {
  const code = fs.readFileSync(path.join(REPO_ROOT, engineRelPath), 'utf8');
  let capturedConfig = null;
  const sandbox = {
    window: {},
    document: { getElementById: () => null },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    GAME_DATA: { name: 'Test', mode: 'club', transfers: [], scorers: [] },
    ALL_PLAYERS: [],
    PUZZLE_NUM: 1,
    CONTENT_PUZZLE_ID: 1,
    IS_BACK_IN_TIME: false,
    DAY_OFFSET: 0,
    MAX_BACK_DAYS: 7,
    GAME_NOTE: '',
    FootyUI: {
      bootGamePermalink: (opts, fn) =>
        typeof fn === 'function'
          ? fn({
              gameData: opts.defaultGameData || {
                name: 'Test',
                mode: 'club',
                transfers: [],
                scorers: [],
              },
              puzzleNum: opts.defaultPuzzleNum ?? 1,
              puzzleId: opts.defaultPuzzleId ?? 1,
              isBackInTime: false,
              dayOffset: 0,
            })
          : undefined,
      normalizeStr,
      stripClubAffixes,
      isClubMatch: (a, b) => normalizeStr(a) === normalizeStr(b),
      isNationalityMatch: (a, b) => normalizeStr(a) === normalizeStr(b),
      isPlayerMatch: (a, b) => normalizeStr(a) === normalizeStr(b),
      formatFee: (v) => `€${(v / 1e6).toFixed(1)}M`,
      FootyCatalog: { findCached: () => null },
    },
    FootyI18n: { t: (_k, _p, fb) => fb || '' },
    FootyTop10: {
      init(cfg) {
        capturedConfig = cfg;
        return {};
      },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: engineRelPath });
  assert(capturedConfig, `Failed to capture FootyTop10 config from ${engineRelPath}`);
  return capturedConfig;
}

async function testTop10ScoringPersistenceI18nAndOverrides() {
  const ttConfig = extractTop10Config('src/engines/top_transfers.js');
  const tsConfig = extractTop10Config('src/engines/top_scorers.js');

  // 1. Canonical session keys match between save and restore via FootyTop10 defaults even when puzzleId !== puzzleNum
  assert.strictEqual(
    ttConfig.getVarSessionKey,
    undefined,
    'top_transfers should rely on FootyTop10 default getVarSessionKey'
  );
  assert.strictEqual(
    tsConfig.getVarSessionKey,
    undefined,
    'top_scorers should rely on FootyTop10 default getVarSessionKey'
  );
  assert.strictEqual(ttConfig.varStoragePrefix, 'var_transfers');
  assert.strictEqual(tsConfig.varStoragePrefix, 'var_scorers');
  {
    const top10EngineCode = fs.readFileSync(
      path.join(REPO_ROOT, 'games/footy-top10-engine.js'),
      'utf8'
    );
    const checkDefaultVarSessionKeyParity = (cfg, items, approvalPayload, expectedKey) => {
      const makeMockEl = (id = '') => ({
        id,
        value: '',
        textContent: '',
        innerHTML: '',
        style: { setProperty: () => {} },
        classList: {
          add: () => {},
          remove: () => {},
          toggle: () => {},
          contains: () => false,
        },
        setAttribute: () => {},
        addEventListener: () => {},
        appendChild: () => {},
        querySelector: () => null,
      });
      const elements = new Map();
      const getEl = (id) => {
        if (!elements.has(id)) elements.set(id, makeMockEl(id));
        return elements.get(id);
      };
      const restoreKeys = [];
      const saveKeys = [];
      const gameData = { name: 'Arsenal', mode: 'club', [cfg.dataKey]: items };
      const sandbox = {
        console,
        document: {
          readyState: 'complete',
          getElementById: getEl,
          createElement: (tag) => makeMockEl(tag),
          addEventListener: () => {},
        },
        sessionStorage: {
          getItem: (k) => {
            restoreKeys.push(k);
            return null;
          },
          setItem: (k) => {
            saveKeys.push(k);
          },
        },
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: () => 0,
        clearTimeout: () => {},
        FootyUI: {
          initAccentColor: () => {},
          initGameNote: () => {},
          initDayNavigation: () => {},
          normalizeStr,
          isClubMatch: (a, b) => normalizeStr(a) === normalizeStr(b),
          isPlayerMatch: (a, b) => normalizeStr(a) === normalizeStr(b),
          formatFee: (v) => `€${(v / 1e6).toFixed(1)}M`,
          FootyCatalog: { findCached: () => null },
          FootyStorage: class {
            getPuzzleResult() {
              return null;
            }
            getInProgress() {
              return null;
            }
            saveInProgress() {}
          },
          FootyWrongGuesses: class {
            has() {
              return false;
            }
            delete() {}
            getAll() {
              return [];
            }
          },
          FootyLives: class {
            get() {
              return 5;
            }
            add() {}
            isDead() {
              return false;
            }
          },
          FootyDropdown: class {},
          FootyModal: class {},
          toast: () => {},
          scrollToElement: () => {},
        },
        FootyI18n: { t: (_k, _p, fb) => fb || '', tr: (_k, fb) => fb || '' },
      };
      sandbox.window = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(
        fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
        sandbox,
        { filename: 'games/footy-engine-kit.js' }
      );
      vm.runInContext(top10EngineCode, sandbox, { filename: 'games/footy-top10-engine.js' });
      const inst = sandbox.FootyTop10.init({
        gameId: cfg.gameId,
        dataKey: cfg.dataKey,
        varStoragePrefix: cfg.varStoragePrefix,
        getGameData: () => gameData,
        allPlayers: [],
        puzzleNum: 42,
        puzzleId: 'pl_99',
        isBackInTime: false,
        initialLives: 5,
        getSortValue: cfg.getSortValue,
        parseVarApproval: cfg.parseVarApproval,
        renderRowCells: () => {},
        hintElementIds: () => [],
        getEndModalCopy: () => ({ title: '', message: '' }),
      });
      const ok = inst.handleVarApproved('Kai Havertz', approvalPayload);
      assert.strictEqual(ok, true, `${cfg.gameId} VAR approval must succeed to exercise save key`);
      assert.strictEqual(restoreKeys.length, 1, `${cfg.gameId} must read sessionStorage once`);
      assert.strictEqual(saveKeys.length, 1, `${cfg.gameId} must write sessionStorage once`);
      assert.strictEqual(
        saveKeys[0],
        restoreKeys[0],
        `${cfg.gameId} default save and restore sessionStorage keys must match`
      );
      assert.strictEqual(
        saveKeys[0],
        expectedKey,
        `${cfg.gameId} default VAR sessionStorage key must include varStoragePrefix, gameId, and puzzleId`
      );
    };

    checkDefaultVarSessionKeyParity(
      ttConfig,
      [
        {
          player_id: '1',
          player_name: 'Declan Rice',
          transfer_fee: 116600000,
          from_club_name: 'West Ham',
          to_club_name: 'Arsenal',
        },
        {
          player_id: '2',
          player_name: 'Nicolas Pepe',
          transfer_fee: 80000000,
          from_club_name: 'Lille',
          to_club_name: 'Arsenal',
        },
      ],
      {
        accepted: true,
        fee_amount: 85000000,
        from_club: 'Chelsea',
        to_club: 'Arsenal',
        year: '2023',
        reason: 'Verified incoming transfer to Arsenal.',
      },
      'var_transfers_top_transfers_pl_99'
    );
    checkDefaultVarSessionKeyParity(
      tsConfig,
      [
        { player_id: '1', player_name: 'Thierry Henry', goals: 228 },
        { player_id: '2', player_name: 'Ian Wright', goals: 185 },
      ],
      {
        accepted: true,
        goals: 190,
        club: 'Arsenal',
        reason: 'Verified goal tally.',
      },
      'var_scorers_top_scorers_pl_99'
    );
  }

  // 2. top_scorers parseCloudOverride rejects missing goals, below-cutoff goals, and >17 UCL goals
  const scorersGame = {
    name: '2023-24 Champions League Top Scorers',
    mode: 'competition',
    scorers: [
      { player_name: 'Harry Kane', goals: 8 },
      { player_name: 'Phil Foden', goals: 6 },
    ],
  };
  assert.strictEqual(
    tsConfig.parseCloudOverride({ player_name: 'Missing Goals' }, scorersGame, []),
    null,
    'parseCloudOverride must reject missing goals instead of defaulting to 5'
  );
  assert.strictEqual(
    tsConfig.parseCloudOverride({ player_name: 'Below Cutoff', goals: 5 }, scorersGame, []),
    null,
    'parseCloudOverride must reject goals below rank-10 cutoff'
  );
  assert.strictEqual(
    tsConfig.parseCloudOverride({ player_name: 'Hallucinated UCL', goals: 28 }, scorersGame, []),
    null,
    'parseCloudOverride must reject UCL single-season goals > 17'
  );
  const validOv = tsConfig.parseCloudOverride(
    { player_name: 'Kylian Mbappe', goals: 8, club: 'PSG' },
    scorersGame,
    []
  );
  assert(validOv && validOv.record && validOv.sortValue === 8, 'Valid cloud override must pass');

  // 3. Full footy-top10-engine runtime test:
  //    - final-life deferral & rejection timer
  //    - manuallyRevealed excluded from score after VAR approval
  //    - sessionStorage save/restore restores VAR row across reload
  //    - EN and ES localized VAR toast
  //    - post-gameOver VAR approval rejected
  for (const lang of ['en', 'es']) {
    const i18n = loadI18n(lang);
    const { FootyUI: realFootyUI, timers } = loadFootyUIWithTimers();
    const sessionStore = new Map();
    const toasts = [];
    let feedbackOpts = null;
    let modalShows = 0;

    function createTop10Instance(initialItems, initialLives = 1) {
      let currentItems = initialItems.map((x) => ({ ...x }));
      const elements = new Map();
      const getEl = (id) => {
        if (!elements.has(id)) {
          elements.set(id, {
            id,
            value: '',
            textContent: '',
            innerHTML: '',
            style: { setProperty: () => {}, display: '' },
            classList: {
              _set: new Set(['hidden']),
              add(c) {
                this._set.add(c);
              },
              remove(c) {
                this._set.delete(c);
              },
              contains(c) {
                return this._set.has(c);
              },
              toggle(c, f) {
                if (f === undefined) {
                  if (this._set.has(c)) this._set.delete(c);
                  else this._set.add(c);
                } else if (f) this._set.add(c);
                else this._set.delete(c);
              },
            },
            addEventListener: () => {},
            setAttribute: () => {},
            getAttribute: () => '',
            removeAttribute: () => {},
            querySelector: () => getEl(`${id}__child`),
            appendChild: () => {},
          });
        }
        return elements.get(id);
      };

      let livesVal = initialLives;
      let onDeadFn = null;
      const wrongSet = new Set();

      const FootyUIMock = {
        normalizeStr,
        isPlayerMatch: (a, b) => {
          const na = typeof a === 'object' ? a.Name || a.player_name : a;
          const nb = typeof b === 'object' ? b.Name || b.player_name : b;
          return normalizeStr(na) === normalizeStr(nb);
        },
        isSpanishLocale: () => lang === 'es',
        initAccentColor: () => {},
        initGameNote: () => {},
        initDayNavigation: () => {},
        scrollToElement: () => {},
        trackGuess: () => {},
        trackHint: () => {},
        announceHint: () => {},
        announceReveal: () => {},
        buildBackInTimeLinks: () => [],
        renderOutcomeBadge: () => '',
        toast: (msg) => toasts.push(msg),
        confirm: (opts) => opts.onConfirm && opts.onConfirm(),
        showFeedback: (opts) => {
          feedbackOpts = opts;
        },
        createVarLifecycleController: realFootyUI.createVarLifecycleController,
        getVarState: realFootyUI.getVarState,
        FootyStorage: function () {
          this.getInProgress = () => null;
          this.saveInProgress = () => {};
          this.clearInProgress = () => {};
          this.getPuzzleResult = () => null;
          this.recordResult = () => ({ streak: 1, bestStreak: 1 });
        },
        FootyLives: function (cfg) {
          livesVal = cfg.initial;
          onDeadFn = cfg.onDead;
          this.get = () => livesVal;
          this.set = (n) => {
            livesVal = n;
          };
          this.add = (n = 1) => {
            livesVal += n;
          };
          this.lose = (n = 1) => {
            livesVal = Math.max(0, livesVal - n);
            if (livesVal <= 0 && onDeadFn) onDeadFn();
          };
          this.isDead = () => livesVal <= 0;
        },
        FootyDropdown: function () {
          this.getSelected = () => null;
          this.clear = () => {};
          this.clearSelection = () => {};
          this.setData = () => {};
          this.resolveMatch = () => null;
        },
        FootyModal: function () {
          this.show = () => {
            modalShows++;
          };
        },
        FootyWrongGuesses: function () {
          this.add = (x) => wrongSet.add(typeof x === 'object' ? x.Name : x);
          this.delete = (x) => wrongSet.delete(typeof x === 'object' ? x.Name : x);
          this.has = (x) => wrongSet.has(typeof x === 'object' ? x.Name : x);
          this.getAll = () => Array.from(wrongSet);
          this.restore = () => {};
        },
      };

      const engineCode = fs.readFileSync(
        path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'),
        'utf8'
      );
      const sandbox = {
        window: {},
        document: {
          readyState: 'complete',
          getElementById: getEl,
          querySelector: () => null,
          createElement: () => getEl('tmp'),
          addEventListener: () => {},
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
        sessionStorage: {
          getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
          setItem: (k, v) => sessionStore.set(k, String(v)),
        },
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        FootyUI: FootyUIMock,
        FootyI18n: i18n,
      };
      sandbox.window = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(
        fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
        sandbox,
        { filename: 'games/footy-engine-kit.js' }
      );
      vm.runInContext(engineCode, sandbox, { filename: 'games/footy-top10-engine.js' });

      const gameData = { name: 'Arsenal', mode: 'club', transfers: currentItems };
      const inst = sandbox.FootyTop10.init({
        gameId: 'top_transfers',
        dataKey: 'transfers',
        varStoragePrefix: 'var_transfers',
        getGameData: () => gameData,
        allPlayers: [
          { Name: 'Declan Rice', player_id: '1' },
          { Name: 'Nicolas Pepe', player_id: '2' },
          { Name: 'Kai Havertz', player_id: '3' },
        ],
        puzzleNum: 10,
        puzzleId: 'pl_999',
        isBackInTime: false,
        initialLives,
        getSortValue: ttConfig.getSortValue,
        parseVarApproval: ttConfig.parseVarApproval,
        renderRowCells: () => {},
        hintElementIds: () => [],
        getEndModalCopy: () => ({ title: '', message: '' }),
      });
      return { inst, gameData, getEl, getLives: () => livesVal };
    }

    const varState = realFootyUI.getVarState();
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();

    const baseItems = [
      {
        player_id: '1',
        player_name: 'Declan Rice',
        transfer_fee: 116600000,
        from_club_name: 'West Ham',
        to_club_name: 'Arsenal',
      },
      {
        player_id: '2',
        player_name: 'Nicolas Pepe',
        transfer_fee: 80000000,
        from_club_name: 'Lille',
        to_club_name: 'Arsenal',
      },
    ];

    const run1 = createTop10Instance(baseItems, 1);

    // Manually reveal row 0 (Declan Rice) — should NOT count toward score!
    run1.inst.revealPlayerRow(0);
    assert.strictEqual(
      run1.getEl('score-counter').textContent,
      '',
      'Manual reveal must not increment score'
    );

    // Submit wrong guess on final life (Kai Havertz)
    run1.getEl('guess-input').value = 'Kai Havertz';
    await run1.inst.submitGuess();
    assert.strictEqual(run1.getLives(), 0);
    assert.strictEqual(
      modalShows,
      0,
      `[${lang}] Final-life miss must defer endGame while VAR is available`
    );
    assert(feedbackOpts && typeof feedbackOpts.onVarAccepted === 'function');
    assert(typeof feedbackOpts.onVarRejected === 'function');

    // Approve VAR for Kai Havertz (€85M, drops Nicolas Pepe off top 2)
    const approved = feedbackOpts.onVarAccepted({
      accepted: true,
      fee_amount: 85000000,
      from_club: 'Chelsea',
      to_club: 'Arsenal',
      year: '2023',
      reason: 'Verified incoming transfer to Arsenal.',
    });
    assert.strictEqual(approved, true);
    assert.strictEqual(run1.getLives(), 1, 'VAR approval must restore 1 life');
    assert.strictEqual(
      run1.getEl('score-counter').textContent,
      1,
      `[${lang}] Score must exclude manuallyRevealed row (expected 1, not 2)`
    );

    // Verify localized VAR toast
    const lastToast = toasts[toasts.length - 1] || '';
    if (lang === 'en') {
      assert(lastToast.includes('VAR Overruled:'), `Expected EN VAR toast, got: ${lastToast}`);
    } else {
      assert(lastToast.includes('VAR Corrige:'), `Expected ES VAR toast, got: ${lastToast}`);
    }

    // Verify reload restores VAR-inserted row via matching sessionStorage key
    const run2 = createTop10Instance(baseItems, 5);
    assert(
      run2.gameData.transfers.some((t) => t.player_name === 'Kai Havertz'),
      `[${lang}] Reload must restore VAR-inserted row from sessionStorage`
    );

    // Verify rejection on final life triggers loss immediately without a 1000ms timer, and post-gameOver approval returns false
    sessionStore.clear();
    timers.flushAll();
    const run3 = createTop10Instance(baseItems, 1);
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();
    modalShows = 0;
    run3.getEl('guess-input').value = 'Kai Havertz';
    await run3.inst.submitGuess();
    assert.strictEqual(modalShows, 0);
    feedbackOpts.onVarRejected();
    assert.deepStrictEqual(timers.getPendingDelays(), []);
    assert.strictEqual(
      modalShows,
      1,
      `[${lang}] Rejection must immediately trigger endGame(false)`
    );
    const postGameOver = run3.inst.handleVarApproved('Kai Havertz', {
      accepted: true,
      fee_amount: 85000000,
      from_club: 'Chelsea',
      to_club: 'Arsenal',
      year: '2023',
    });
    assert.strictEqual(
      postGameOver,
      false,
      `[${lang}] Post-gameOver VAR approval must return false`
    );
  }

  console.log(
    '  ✓ Top 10 engine fixes verified (deferral, score exclusion, sessionStorage restore, EN/ES toast, cloud override cutoff)'
  );
}

function testAllEightEnginesStaticAndBehavioralContracts() {
  const allEightEngineFiles = [
    'games/footy-top10-engine.js', // covers top_transfers & top_scorers
    'src/engines/player_chain.js',
    'src/engines/passport_fc.js',
    'src/engines/anyone_but.js',
    'src/engines/this_and_that.js',
    'src/engines/club_connect.js',
    'src/engines/transfer_destination.js',
  ];

  for (const relPath of allEightEngineFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert(
      src.includes('FootyUI.createVarLifecycleController'),
      `${relPath} must use FootyUI.createVarLifecycleController`
    );
    assert(
      src.includes('isAutoDeadSuppressed()'),
      `${relPath} onDead must respect isAutoDeadSuppressed()`
    );
    assert(src.includes('handleLifeLoss('), `${relPath} must call varLifecycle.handleLifeLoss`);
    assert(
      src.includes('handleRejection('),
      `${relPath} onVarRejected must delegate to varLifecycle.handleRejection`
    );
    assert(
      !src.includes('schedulePendingLoss(1000)'),
      `${relPath} must not duplicate inline schedulePendingLoss(1000) rejection callbacks`
    );
    assert(src.includes('clearPendingLoss()'), `${relPath} endGame must call clearPendingLoss()`);
    assert(
      src.includes('guardApproval('),
      `${relPath} handleVarApproved must wrap logic with guardApproval`
    );
  }

  // Single-board modes must NOT call wrongGuesses.clear() during normal gameplay
  // (Pass & Play match resets in resetBoardState/resetBoardForMatch are allowed to clear)
  for (const singleBoard of [
    'games/footy-top10-engine.js',
    'src/engines/club_connect.js',
    'src/engines/anyone_but.js',
    'src/engines/this_and_that.js',
  ]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, singleBoard), 'utf8');
    const clearCalls = src.match(/wrongGuesses(?:Ctrl)?\??\.clear\??\(/g) || [];
    assert(
      clearCalls.length <= 1,
      `${singleBoard} must only clear wrongGuesses inside its Pass & Play board reset (found ${clearCalls.length})`
    );
  }

  // Step-based modes (player_chain, passport_fc) must clear wrongGuesses on step advance & pass guessStepIdx
  for (const stepEngine of ['src/engines/player_chain.js', 'src/engines/passport_fc.js']) {
    const src = fs.readFileSync(path.join(REPO_ROOT, stepEngine), 'utf8');
    const clearMatches = src.match(/wrongGuesses\.clear\(\)/g) || [];
    assert(
      clearMatches.length >= 3,
      `${stepEngine} must call wrongGuesses.clear() on normal guess, skip, and VAR approval (found ${clearMatches.length})`
    );
    assert(
      src.includes('const guessStepIdx = activeStepIndex;'),
      `${stepEngine} must capture guessStepIdx before showFeedback`
    );
    assert(
      src.includes('expectedStep'),
      `${stepEngine} handleVarApproved must pass expectedStep into guardApproval`
    );
  }

  // Behavioral test for player_chain & passport_fc: stale-step rejection, post-gameOver rejection, and wrongGuesses.clear()
  const { FootyUI } = loadFootyUIWithTimers();

  function extractFn(filePath, fnName) {
    const code = fs.readFileSync(path.join(REPO_ROOT, filePath), 'utf8');
    const startIdx = code.indexOf(`function ${fnName}(`);
    assert(startIdx !== -1, `Missing ${fnName} in ${filePath}`);
    const braceStart = code.indexOf('{', startIdx);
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
    return code.slice(startIdx, endIdx);
  }

  // Player Chain behavioral check
  {
    const handleSrc = extractFn('src/engines/player_chain.js', 'handleVarApproved');
    let addCalls = 0;
    let clearCalls = 0;
    const wrongCountEl = { textContent: '2' };
    const ctx = {
      gameOver: false,
      activeStepIndex: 1, // Already advanced to Step 2
      activeGameData: {
        steps: [
          { step_number: 1, active_clubs: ['Arsenal'] },
          { step_number: 2, active_clubs: ['Arsenal', 'Barcelona'] },
        ],
      },
      guessedPlayers: [],
      stepRecords: [],
      livesCtrl: { add: () => addCalls++, isDead: () => false },
      wrongGuesses: { delete: () => {}, clear: () => clearCalls++ },
      document: {
        getElementById: (id) => (id === 'wrong-count' ? wrongCountEl : null),
        querySelectorAll: () => [],
      },
      FootyUI: {
        normalizeStr,
        stripClubAffixes,
        evidenceMentionsClub: FootyUI.evidenceMentionsClub,
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      saveSessionProgress: () => {},
      renderChainUI: () => {},
      updateActiveStepPanel: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
    };
    ctx.varLifecycle = FootyUI.createVarLifecycleController({
      isGameOver: () => ctx.gameOver,
      getLivesCtrl: () => ctx.livesCtrl,
    });
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    // Stale Step 0 appeal while on Step 1 must be rejected
    assert.strictEqual(
      ctx.handleVarApproved(
        'Thierry Henry',
        { accepted: true, club: 'Arsenal, Barcelona', reason: 'Played for Arsenal and Barcelona.' },
        0
      ),
      false,
      'player_chain must reject stale-step VAR appeal'
    );
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(ctx.activeStepIndex, 1);

    // Valid Step 1 appeal advances step and clears wrongGuesses + wrong-count
    assert.strictEqual(
      ctx.handleVarApproved(
        'Thierry Henry',
        { accepted: true, club: 'Arsenal, Barcelona', reason: 'Played for Arsenal and Barcelona.' },
        1
      ),
      true
    );
    assert.strictEqual(addCalls, 1);
    assert.strictEqual(clearCalls, 1, 'player_chain VAR approval must clear wrongGuesses');
    assert.strictEqual(wrongCountEl.textContent, '0');
    assert.strictEqual(ctx.activeStepIndex, 2);

    // Post-gameOver appeal must be rejected
    ctx.gameOver = true;
    ctx.activeStepIndex = 1;
    assert.strictEqual(
      ctx.handleVarApproved(
        'Cesc Fabregas',
        { accepted: true, club: 'Arsenal, Barcelona', reason: 'Played for Arsenal and Barcelona.' },
        1
      ),
      false,
      'player_chain must reject post-gameOver VAR appeal'
    );
  }

  // Passport FC behavioral check
  {
    const handleSrc = extractFn('src/engines/passport_fc.js', 'handleVarApproved');
    let addCalls = 0;
    let clearCalls = 0;
    const wrongCountEl = { textContent: '3' };
    const ctx = {
      gameOver: false,
      activeStepIndex: 1, // Already advanced to Step 2
      activeGameData: {
        club: 'Arsenal',
        total_steps: 3,
        steps: [
          { step_number: 1, nationality: 'France' },
          { step_number: 2, nationality: 'Brazil' },
        ],
      },
      guessedPlayers: [],
      stepRecords: [],
      livesCtrl: { add: () => addCalls++, isDead: () => false },
      wrongGuesses: { delete: () => {}, clear: () => clearCalls++ },
      document: {
        getElementById: (id) => (id === 'wrong-count' ? wrongCountEl : null),
      },
      FootyUI: {
        normalizeStr,
        stripClubAffixes,
        isClubMatch: FootyUI.isClubMatch,
        isNationalityMatch: FootyUI.isNationalityMatch,
        toast: () => {},
      },
      FootyI18n: { t: () => '' },
      renderLadderUI: () => {},
      updateActiveStepPanel: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
    };
    ctx.varLifecycle = FootyUI.createVarLifecycleController({
      isGameOver: () => ctx.gameOver,
      getLivesCtrl: () => ctx.livesCtrl,
    });
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    // Stale Step 0 appeal while on Step 1 must be rejected
    assert.strictEqual(
      ctx.handleVarApproved(
        'Gilberto Silva',
        { accepted: true, club: 'Arsenal FC', nationality: 'Brazil' },
        0
      ),
      false,
      'passport_fc must reject stale-step VAR appeal'
    );
    assert.strictEqual(addCalls, 0);
    assert.strictEqual(ctx.activeStepIndex, 1);

    // Valid Step 1 appeal advances step and clears wrongGuesses
    assert.strictEqual(
      ctx.handleVarApproved(
        'Gilberto Silva',
        { accepted: true, club: 'Arsenal FC', nationality: 'Brazil' },
        1
      ),
      true
    );
    assert.strictEqual(addCalls, 1);
    assert.strictEqual(clearCalls, 1, 'passport_fc VAR approval must clear wrongGuesses');
    assert.strictEqual(wrongCountEl.textContent, '0');
    assert.strictEqual(ctx.activeStepIndex, 2);

    // Post-gameOver appeal must be rejected
    ctx.gameOver = true;
    ctx.activeStepIndex = 1;
    assert.strictEqual(
      ctx.handleVarApproved(
        'Edu',
        { accepted: true, club: 'Arsenal FC', nationality: 'Brazil' },
        1
      ),
      false,
      'passport_fc must reject post-gameOver VAR appeal'
    );
  }

  // Anyone But, This & That, Club Connect, Transfer Destination post-gameOver & accepted=false rejection
  const otherEngines = [
    {
      file: 'src/engines/anyone_but.js',
      args: ['Olivier Giroud', { accepted: true, table_numbers: [1], reason: 'Table 1' }],
      rejectedArgs: ['Olivier Giroud', { accepted: false, table_numbers: [1], reason: 'Table 1' }],
      extraCtx: {
        activeGameData: {
          excluded_player: 'Lionel Messi',
          tables: [{ label: 'Test', answers: ['Ashley Cole'] }],
        },
        getMatchingTableIndices: () => [0],
        solvedAnswers: [new Set()],
        guessedPlayers: new Set(),
        normalizePlayerName: normalizeStr,
        isSamePlayer: (a, b) => normalizeStr(a) === normalizeStr(b),
        wrongGuessesCtrl: { delete: () => {} },
        renderTables: () => {},
        updateScoreBar: () => {},
      },
    },
    {
      file: 'src/engines/this_and_that.js',
      args: [
        'Zinedine Zidane',
        {
          accepted: true,
          reason: 'Played for Real Madrid and won the 1998 World Cup with France.',
          statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
          statement_b_evidence: 'Won the 1998 FIFA World Cup with France.',
        },
      ],
      rejectedArgs: [
        'Zinedine Zidane',
        {
          accepted: false,
          reason: 'Played for Real Madrid and won the 1998 World Cup with France.',
          statement_a_evidence: 'Played for Real Madrid from 2001 to 2006.',
          statement_b_evidence: 'Won the 1998 FIFA World Cup with France.',
        },
      ],
      extraCtx: {
        wrongGuessesCtrl: { delete: () => {} },
        norm: normalizeStr,
        guessedPlayers: new Set(),
        validNormMap: {},
        validAnswerNames: ['Existing'],
        totalAnswers: 1,
        score: 0,
        document: { getElementById: () => ({ textContent: '', appendChild: () => {} }) },
        createAnswerCard: () => ({}),
        revealPlayerCard: () => {},
      },
    },
    {
      file: 'src/engines/club_connect.js',
      args: ['Arsenal', 2, { accepted: true }],
      rejectedArgs: ['Arsenal', 2, { accepted: false }],
      extraCtx: {
        acceptedClubOverrides: [],
        revealedCount: 3,
        wrongGuesses: { delete: () => {} },
      },
    },
    {
      file: 'src/engines/transfer_destination.js',
      args: ['Arsenal', 0, { accepted: true }],
      rejectedArgs: ['Arsenal', 0, { accepted: false }],
      extraCtx: {
        activeStep: 0,
        score: 0,
        wrongGuesses: { delete: () => {}, clear: () => {} },
        document: { getElementById: () => null },
        updateStepState: () => {},
        checkWinLoss: () => {},
      },
    },
  ];

  for (const spec of otherEngines) {
    const handleSrc = extractFn(spec.file, 'handleVarApproved');
    let addCalls = 0;
    const ctx = {
      gameOver: true,
      livesCtrl: { add: () => addCalls++, isDead: () => false },
      FootyUI: {
        normalizeStr,
        isClubMatch: () => false,
        isSpanishLocale: () => false,
        toast: () => {},
      },
      persistence: { save: () => {} },
      checkWinCondition: () => {},
      endGame: () => {},
      ...spec.extraCtx,
    };
    ctx.varLifecycle = FootyUI.createVarLifecycleController({
      isGameOver: () => ctx.gameOver,
      getLivesCtrl: () => ctx.livesCtrl,
    });
    vm.createContext(ctx);
    vm.runInContext(handleSrc, ctx);

    assert.strictEqual(
      ctx.handleVarApproved(...spec.args),
      false,
      `${spec.file} must reject post-gameOver VAR approval`
    );
    ctx.gameOver = false;
    assert.strictEqual(
      ctx.handleVarApproved(...spec.rejectedArgs),
      false,
      `${spec.file} must reject res.accepted === false`
    );
    assert.strictEqual(addCalls, 0, `${spec.file} must not refund life on rejected approvals`);
  }

  console.log(
    '  ✓ All 8 VAR-enabled modes enforce deferred loss, rejection timers, step guards, and post-gameOver rejection'
  );
}

function testScopedVarDeduplicationAndFinalLifeDeferral() {
  const { FootyUI, timers } = loadFootyUIWithTimers();
  const varState = FootyUI.getVarState();

  const makeHarness = () => {
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();
    let gameOver = false;
    let endCalls = 0;
    let lives = 1;
    let varLifecycle;
    const livesCtrl = {
      get: () => lives,
      lose: (n = 1) => {
        lives = Math.max(0, lives - n);
        if (lives <= 0 && !varLifecycle.isAutoDeadSuppressed() && !gameOver) {
          endCalls++;
          gameOver = true;
        }
      },
      add: (n = 1) => {
        lives += n;
      },
      isDead: () => lives <= 0,
    };
    varLifecycle = FootyUI.createVarLifecycleController({
      isGameOver: () => gameOver,
      getLivesCtrl: () => livesCtrl,
      onEndGame: () => {
        endCalls++;
        gameOver = true;
      },
    });
    return {
      varLifecycle,
      livesCtrl,
      getEndCalls: () => endCalls,
      resetLife: () => {
        gameOver = false;
        endCalls = 0;
        lives = 1;
        timers.flushAll();
      },
    };
  };

  // 1. Homonym scoping by player_id (101 checked, 202 still appealable & defers final life)
  {
    const h = makeHarness();
    varState.checkedPlayers.add('id:101');
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '101' }), false);
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '202' }), true);
    assert.strictEqual(h.varLifecycle.canOfferVar({ guess: 'Marcelo', player_id: '202' }), true);
    // '0' / empty / null player_id falls back to normalized name
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '0' }), true);
    varState.checkedPlayers.add('marcelo');
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '0' }), false);
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '' }), false);
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: null }), false);
    assert.strictEqual(h.varLifecycle.canOfferVar('Marcelo', { player_id: '202' }), true);

    const homonymFinal = h.varLifecycle.handleLifeLoss({
      livesCtrl: h.livesCtrl,
      guessName: 'Marcelo',
      player_id: '202',
      delayMs: 5800,
    });
    assert.strictEqual(homonymFinal.isFinalLife, true);
    assert.strictEqual(homonymFinal.varAvailable, true);
    assert.strictEqual(h.getEndCalls(), 0, 'Distinct homonym on final life must defer game over');
    assert.deepStrictEqual(timers.getPendingDelays(), [5800]);
    h.varLifecycle.clearPendingLoss();

    // Same already-checked player_id on final life must NOT defer game over
    h.resetLife();
    const sameIdFinal = h.varLifecycle.handleLifeLoss({
      livesCtrl: h.livesCtrl,
      guessName: 'Marcelo',
      player_id: '101',
      delayMs: 5800,
    });
    assert.strictEqual(sameIdFinal.varAvailable, false);
    assert.strictEqual(h.getEndCalls(), 1, 'Already-checked player_id must end game immediately');
  }

  // 2. Multi-step scoping by step_number (step 1 checked, step 2 still appealable & defers final life)
  {
    const h = makeHarness();
    varState.checkedPlayers.add('arsenal|step:1');
    assert.strictEqual(h.varLifecycle.canOfferVar('Arsenal', { step_number: 1 }), false);
    assert.strictEqual(h.varLifecycle.canOfferVar('Arsenal', { step_number: 2 }), true);
    // Combined player_id + step_number scoping
    varState.checkedPlayers.add('id:101|step:1');
    assert.strictEqual(
      h.varLifecycle.canOfferVar('Marcelo', { player_id: '101', step_number: 1 }),
      false
    );
    assert.strictEqual(
      h.varLifecycle.canOfferVar('Marcelo', { player_id: '101', step_number: 2 }),
      true
    );
    assert.strictEqual(
      h.varLifecycle.canOfferVar('Marcelo', { player_id: '202', step_number: 1 }),
      true
    );

    const step2Final = h.varLifecycle.handleLifeLoss({
      livesCtrl: h.livesCtrl,
      guessName: 'Arsenal',
      step_number: 2,
      delayMs: 5800,
    });
    assert.strictEqual(step2Final.isFinalLife, true);
    assert.strictEqual(step2Final.varAvailable, true);
    assert.strictEqual(h.getEndCalls(), 0, 'Repeated guess on later step must defer game over');
    assert.deepStrictEqual(timers.getPendingDelays(), [5800]);
    h.varLifecycle.clearPendingLoss();
  }

  // 3. Verify all 6 engines pass entity / step metadata into varLifecycle.handleLifeLoss
  const engineSpecs = [
    { file: 'games/footy-top10-engine.js', needPid: true, needStep: false },
    { file: 'src/engines/this_and_that.js', needPid: true, needStep: false },
    { file: 'src/engines/anyone_but.js', needPid: true, needStep: false },
    { file: 'src/engines/transfer_destination.js', needPid: false, needStep: true },
    { file: 'src/engines/passport_fc.js', needPid: true, needStep: true },
    { file: 'src/engines/player_chain.js', needPid: true, needStep: true },
  ];
  for (const { file, needPid, needStep } of engineSpecs) {
    const src = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    const m = src.match(/varLifecycle\.handleLifeLoss\(\{[\s\S]*?\}\);/);
    assert(m, `${file} must call varLifecycle.handleLifeLoss({...})`);
    if (needPid) {
      assert(m[0].includes('player_id:'), `${file} handleLifeLoss must pass player_id`);
    }
    if (needStep) {
      assert(m[0].includes('step_number:'), `${file} handleLifeLoss must pass step_number`);
    }
  }

  console.log(
    '  ✓ Scoped VAR deduplication (player_id + step_number) preserves homonym & multi-step final-life deferral'
  );
}

async function testVarAnalyticsStepPropagation() {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');

  async function runVarModalCase({ stepNumber, varResponse, rejectFetch = false }) {
    const trackedEvents = [];
    const gtagEvents = [];
    const makeEl = (tag = 'div') => {
      const el = {
        tagName: String(tag).toUpperCase(),
        id: '',
        className: '',
        innerHTML: '',
        textContent: '',
        dataset: {},
        style: { setProperty: () => {}, display: '' },
        classList: {
          _set: new Set(),
          add(...cls) {
            cls.forEach((c) => this._set.add(c));
          },
          remove(...cls) {
            cls.forEach((c) => this._set.delete(c));
          },
          contains(c) {
            return this._set.has(c);
          },
          toggle(c, f) {
            if (f === undefined) {
              if (this._set.has(c)) this._set.delete(c);
              else this._set.add(c);
            } else if (f) this._set.add(c);
            else this._set.delete(c);
          },
        },
        children: [],
        parentNode: null,
        setAttribute() {},
        getAttribute() {
          return '';
        },
        removeAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        appendChild(child) {
          if (child) {
            child.parentNode = el;
            el.children.push(child);
          }
          return child;
        },
        remove() {
          if (el.parentNode && Array.isArray(el.parentNode.children)) {
            const idx = el.parentNode.children.indexOf(el);
            if (idx >= 0) el.parentNode.children.splice(idx, 1);
          }
        },
        querySelector() {
          return null;
        },
        querySelectorAll() {
          return [];
        },
      };
      return el;
    };

    const body = makeEl('body');
    const head = makeEl('head');
    const timers = createFakeTimers();
    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      URL,
      URLSearchParams,
      AbortController,
      location: {
        hostname: 'playmaker.best',
        origin: 'https://playmaker.best',
        pathname: '/games/passport_fc_p12.html',
        href: 'https://playmaker.best/games/passport_fc_p12.html',
        search: '',
        hash: '',
      },
      navigator: { userAgent: 'node-test' },
      localStorage: {
        getItem: (k) => (k === 'playmaker_cookie_consent' ? 'granted' : null),
        setItem: () => {},
        removeItem: () => {},
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      document: {
        readyState: 'loading',
        referrer: '',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        body,
        head,
        addEventListener: () => {},
        removeEventListener: () => {},
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag) => makeEl(tag),
      },
      gtag: (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      },
      fetch: (_url, opts) => {
        if (!opts || !opts.body) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({}),
            text: () => Promise.resolve('{}'),
          });
        }
        const parsed = JSON.parse(opts.body);
        if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          trackedEvents.push(...parsed.events);
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
          });
        }
        if (parsed.type === 'event') {
          trackedEvents.push(parsed);
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
          });
        }
        if (parsed.type === 'var_check') {
          if (rejectFetch) return Promise.reject(new Error('network_failure'));
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify(varResponse)),
          });
        }
        return Promise.resolve({ ok: true, text: () => Promise.resolve('{}') });
      },
      window: {},
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'games/footy-ui.js' });

    const varOpts = {
      gameId: 'passport_fc',
      puzzleNum: 12,
      puzzleId: 'pf_12',
      guess: 'Arsenal',
      theme: 'Step test',
      context: 'Multi-step check',
    };
    if (stepNumber !== '__OMIT__') {
      varOpts.step_number = stepNumber;
    }
    sandbox.window.FootyUI.startVarReview(varOpts);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    timers.flushAll();
    await new Promise((r) => setImmediate(r));
    return { trackedEvents, gtagEvents };
  }

  // 1. Multi-step game with step_number: 2 -> var_appeal and var_decision inherit step: 2
  {
    const { trackedEvents, gtagEvents } = await runVarModalCase({
      stepNumber: 2,
      varResponse: { accepted: true, reason: 'Verified' },
    });
    const appeal = trackedEvents.find((e) => e.eventName === 'var_appeal');
    const decision = trackedEvents.find((e) => e.eventName === 'var_decision');
    assert.ok(appeal, 'var_appeal must fire');
    assert.ok(decision, 'var_decision must fire');
    assert.strictEqual(appeal.step, 2, 'var_appeal must include step: 2');
    assert.strictEqual(decision.step, 2, 'var_decision must include step: 2');
    assert.ok(
      gtagEvents.some((e) => e.name === 'var_appeal' && e.params.step === 2),
      'GA4 var_appeal must include step: 2'
    );
    assert.ok(
      gtagEvents.some((e) => e.name === 'var_decision' && e.params.step === 2),
      'GA4 var_decision must include step: 2'
    );
  }

  // 2. Multi-step game with step_number: 0 and technical error -> var_appeal and var_error inherit step: 0
  {
    const { trackedEvents, gtagEvents } = await runVarModalCase({
      stepNumber: 0,
      rejectFetch: true,
    });
    const appeal = trackedEvents.find((e) => e.eventName === 'var_appeal');
    const errorEv = trackedEvents.find((e) => e.eventName === 'var_error');
    assert.ok(appeal, 'var_appeal must fire');
    assert.ok(errorEv, 'var_error must fire on fetch error');
    assert.strictEqual(appeal.step, 0, 'var_appeal must preserve step: 0');
    assert.strictEqual(errorEv.step, 0, 'var_error must inherit step: 0');
    assert.ok(
      gtagEvents.some((e) => e.name === 'var_error' && e.params.step === 0),
      'GA4 var_error must include step: 0'
    );
  }

  // 3. Single-step games (null / undefined / empty string) must NOT send step: 0
  for (const emptyVal of ['__OMIT__', undefined, null, '']) {
    const { trackedEvents, gtagEvents } = await runVarModalCase({
      stepNumber: emptyVal,
      varResponse: { accepted: false, reason: 'Not found' },
    });
    const appeal = trackedEvents.find((e) => e.eventName === 'var_appeal');
    const decision = trackedEvents.find((e) => e.eventName === 'var_decision');
    assert.ok(appeal && decision, 'var_appeal and var_decision must fire');
    assert.strictEqual(
      appeal.step,
      undefined,
      `var_appeal must omit step when step_number is ${String(emptyVal)}`
    );
    assert.strictEqual(
      decision.step,
      undefined,
      `var_decision must omit step when step_number is ${String(emptyVal)}`
    );
    const gtagDecision = gtagEvents.find((e) => e.name === 'var_decision');
    assert.ok(gtagDecision, 'GA4 var_decision must fire');
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(gtagDecision.params, 'step'),
      false,
      `GA4 var_decision must omit step when step_number is ${String(emptyVal)}`
    );
  }

  console.log(
    '  ✓ VAR analytics events (var_appeal, var_decision, var_error) propagate step when present and omit it for single-step games'
  );
}

(async () => {
  console.log('=== Testing Centralized VAR Lifecycle & Step Guards ===');
  testCreateVarLifecycleController();
  testScopedVarDeduplicationAndFinalLifeDeferral();
  await testVarAnalyticsStepPropagation();
  await testTop10ScoringPersistenceI18nAndOverrides();
  testAllEightEnginesStaticAndBehavioralContracts();
  console.log('\n✅ All VAR lifecycle & step guard tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
