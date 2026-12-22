'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeMockEl(id = '', tagName = 'div') {
  const classes = new Set();
  const listeners = {};
  const attrs = {};
  return {
    id,
    tagName: String(tagName).toUpperCase(),
    textContent: '',
    innerHTML: '',
    value: '',
    disabled: false,
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c) => classes.has(c),
    },
    addEventListener: (ev, fn) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (!listeners[ev]) return;
      listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatch: async (ev, eventObj = {}) => {
      for (const fn of listeners[ev] || []) {
        await fn(Object.assign({ preventDefault: () => {}, target: null }, eventObj));
      }
    },
    appendChild: function (child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    remove: function () {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
    },
    querySelector: () => makeMockEl(),
    querySelectorAll: () => [],
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    removeAttribute: (k) => {
      delete attrs[k];
    },
    contains: () => false,
    focus: () => {},
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({
      top: 0,
      bottom: 40,
      left: 0,
      right: 300,
      width: 300,
      height: 40,
    }),
  };
}

function loadFootyUI() {
  const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, makeMockEl(id));
    return elements.get(id);
  };
  const win = {
    location: {
      pathname: '/games/this_and_that.html',
      search: '',
      href: 'https://playmaker.best/games/this_and_that.html',
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
    },
    innerHeight: 800,
    innerWidth: 1280,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const sandbox = {
    window: win,
    location: win.location,
    document: {
      readyState: 'complete',
      referrer: '',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      head: makeMockEl('head', 'head'),
      body: makeMockEl('body', 'body'),
      createElement: (tag) => makeMockEl('', tag),
      getElementById,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    performance: { now: () => Date.now() },
    URL,
    URLSearchParams,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(footyUiCode, sandbox);
  return { FootyUI: win.FootyUI, getElementById };
}

function createEngineSandbox(engineRelPath, opts = {}) {
  const { FootyUI: realFootyUI } = loadFootyUI();
  const code = fs.readFileSync(path.join(REPO_ROOT, engineRelPath), 'utf8');
  const footyEngineKitCode = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'),
    'utf8'
  );
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, makeMockEl(id));
    return elements.get(id);
  };

  let capturedBootCallback = null;
  let capturedSyncCall = null;
  let selectedItem = null;
  const feedbackCalls = [];
  const wrongDeleted = [];
  const wrongAdded = [];

  const playedResult = opts.alreadyPlayed
    ? { won: false, score: 0, total: 2, outcome: 'loss', guessed: [] }
    : null;
  const storageStub = new Proxy(
    {
      isPlayedToday: () => Boolean(opts.alreadyPlayed),
      isPuzzlePlayed: () => Boolean(opts.alreadyPlayed),
      getTodayResult: () => playedResult,
      getPuzzleResult: () => playedResult,
      saveTodayResult: () => {},
      savePuzzleResult: () => {},
      getProgress: () => null,
      getStats: () => ({ played: 1, won: 0, streak: 0, bestStreak: 0 }),
      saveProgress: () => {},
      clearProgress: () => {},
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => null;
      },
    }
  );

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
    location: {
      pathname: '/games/test.html',
      search: '',
      href: 'https://playmaker.best/games/test.html',
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: makeMockEl('body', 'body'),
      getElementById,
      querySelector: () => makeMockEl(),
      querySelectorAll: () => [],
      createElement: (tag) => makeMockEl('', tag),
      addEventListener: () => {},
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    ALL_PLAYERS: (opts.allPlayers || []).slice(),
    PUZZLE_NUMBER: opts.globalPuzzleNum !== undefined ? opts.globalPuzzleNum : 1,
    FootyI18n: new Proxy(
      {
        t: (_k, fb) => (typeof fb === 'string' ? fb : ''),
        isSpanish: () => false,
        getLang: () => 'en',
        translateCountry: (c) => c || '',
        translatePosition: (p) => p || '',
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return (x) => (x !== undefined ? x : '');
        },
      }
    ),
    FootyUI: new Proxy(
      {
        normalizeStr: realFootyUI.normalizeStr,
        isPlayerMatch: realFootyUI.isPlayerMatch,
        resolveOverridePlayerId: realFootyUI.resolveOverridePlayerId,
        upsertOverridePlayer: realFootyUI.upsertOverridePlayer,
        dedupePlayers: (arr) => (Array.isArray(arr) ? arr.slice() : []),
        isSpanishLocale: () => false,
        FootyLives: function () {
          let lives = 5;
          return {
            get: () => lives,
            add: (n = 1) => {
              lives += n;
            },
            lose: () => {
              lives = Math.max(0, lives - 1);
              return lives;
            },
            isDead: () => lives <= 0,
            reset: () => {
              lives = 5;
            },
            render: () => {},
          };
        },
        FootyWrongGuesses: function () {
          const items = [];
          return {
            add: (p) => {
              items.push(p);
              wrongAdded.push(p);
            },
            delete: (p) => {
              wrongDeleted.push(p);
              const idx = items.indexOf(p);
              if (idx >= 0) items.splice(idx, 1);
            },
            has: (p) =>
              items.some((x) => {
                if (
                  x &&
                  typeof x === 'object' &&
                  x.player_id != null &&
                  p &&
                  typeof p === 'object' &&
                  p.player_id != null
                ) {
                  return String(x.player_id) === String(p.player_id);
                }
                return realFootyUI.isPlayerMatch(x, p);
              }),
            getAll: () => items.slice(),
            getGuesses: () => items.slice(),
            list: () => items.slice(),
            render: () => {},
          };
        },
        FootyDropdown: function () {
          return {
            setData: () => {},
            selectHighlightedOrTop: () => {},
            getSelected: () => selectedItem,
            getTopMatch: () => selectedItem,
            clearSelection: () => {
              selectedItem = null;
            },
            reset: () => {},
            resolveMatch: async () => selectedItem,
          };
        },
        FootyModal: function () {
          return { show: () => {}, hide: () => {} };
        },
        FootyStorage: function () {
          return storageStub;
        },
        FootyCatalog: {
          loadSeed: () => Promise.resolve([]),
          findCached: () => null,
          getLoadedItems: () => [],
        },
        todayStr: () => '2026-12-22',
        bootGamePermalink: (_bootOpts, fn) => {
          capturedBootCallback = fn;
        },
        syncPuzzleOverrides: (gameId, pid, cb) => {
          capturedSyncCall = { gameId, puzzleId: pid, cb };
        },
        showFeedback: (fbOpts) => {
          feedbackCalls.push(fbOpts);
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

  if (Object.prototype.hasOwnProperty.call(opts, 'globalPuzzleId')) {
    sandbox.PUZZLE_ID = opts.globalPuzzleId;
  }

  const ctx = vm.createContext(sandbox);
  sandbox.window = sandbox;
  vm.runInContext(footyEngineKitCode, ctx);
  ctx.FootyEngineKit = ctx.window.FootyEngineKit;
  vm.runInContext(code, ctx);
  assert.strictEqual(typeof capturedBootCallback, 'function', 'Engine must register boot callback');

  capturedBootCallback({
    gameData: opts.gameData,
    puzzleNum: opts.bootPuzzleNum !== undefined ? opts.bootPuzzleNum : 1,
    puzzleId: opts.bootPuzzleId,
    isBackInTime: Boolean(opts.isBackInTime),
    dayOffset: opts.dayOffset || 0,
  });

  return {
    getElementById,
    getSyncCall: () => capturedSyncCall,
    feedbackCalls,
    wrongDeleted,
    wrongAdded,
    async submitPlayer(playerObj) {
      selectedItem = playerObj;
      getElementById('guess-input').value = playerObj.Name;
      await getElementById('submit-btn').dispatch('click');
    },
  };
}

async function runTests() {
  console.log('=== Testing FootyDropdown Index Auto-Refresh & VAR Sync Regressions ===');

  // 1. FootyDropdown detects in-place FootyUI.upsertOverridePlayer growth without setData
  {
    const { FootyUI } = loadFootyUI();
    const pool = [
      { Name: 'Marcus Rashford', Nationality: 'England', MarketValue: 60000000, player_id: 258923 },
      { Name: 'Marco Verratti', Nationality: 'Italy', MarketValue: 50000000, player_id: 102558 },
      { Name: 'Marcos Llorente', Nationality: 'Spain', MarketValue: 40000000, player_id: 282411 },
      { Name: 'Marcelo Vieira', Nationality: 'Brazil', MarketValue: 35000000, player_id: 44501 },
      { Name: 'Marquinhos', Nationality: 'Brazil', MarketValue: 30000000, player_id: 181767 },
      { Name: 'Martin Odegaard', Nationality: 'Norway', MarketValue: 25000000, player_id: 316264 },
    ];

    const dropdown = new FootyUI.FootyDropdown({
      inputId: 'guess-input',
      listId: 'autocomplete-list',
      data: pool,
      labelFn: (p) => p.Name,
    });

    const before = dropdown.getTopMatch('Marc');
    assert.strictEqual(
      before && before.Name,
      'Marcus Rashford',
      'Before override upsert, top match for "Marc" should be Marcus Rashford'
    );

    // Mutate pool in place via FootyUI.upsertOverridePlayer WITHOUT calling dropdown.setData
    FootyUI.upsertOverridePlayer(
      pool,
      { player_name: 'Marc', player_id: 999991 },
      { Nationality: 'Spain', player_id: 999991 }
    );

    const after = dropdown.getTopMatch('Marc');
    assert.strictEqual(
      after && after.Name,
      'Marc',
      'After in-place upsertOverridePlayer without setData, dropdown.getTopMatch("Marc") must return "Marc"'
    );
    console.log(
      '  ✓ FootyDropdown auto-refreshes prefix index on in-place FootyUI.upsertOverridePlayer without setData'
    );
  }

  // 2. anyone_but.js prefers bootGamePermalink puzzleId over global PUZZLE_ID
  {
    const gameData = {
      puzzle_num: 12,
      puzzle_id: 'data-puzzle-12',
      excluded_player: 'Lionel Messi',
      tables: [{ title: 'Played for Barcelona', answers: ['Xavi'], answer_player_ids: [7607] }],
    };

    const leagueRun = createEngineSandbox('src/engines/anyone_but.js', {
      gameData,
      globalPuzzleId: 'daily-2026-12-22',
      bootPuzzleId: 'league-pack-42',
      bootPuzzleNum: 42,
      allPlayers: [{ Name: 'Xavi', Nationality: 'Spain', player_id: 7607 }],
    });
    const syncCall = leagueRun.getSyncCall();
    assert.ok(syncCall, 'anyone_but.js must call FootyUI.syncPuzzleOverrides');
    assert.strictEqual(
      syncCall.puzzleId,
      'league-pack-42',
      'anyone_but.js must pass bootGamePermalink puzzleId even when global PUZZLE_ID is defined'
    );

    // Fallback check when boot puzzleId is undefined: prefers activeGameData.puzzle_id over PUZZLE_ID
    const fallbackDataRun = createEngineSandbox('src/engines/anyone_but.js', {
      gameData,
      globalPuzzleId: 'daily-2026-12-22',
      bootPuzzleId: undefined,
      bootPuzzleNum: 12,
      allPlayers: [{ Name: 'Xavi', Nationality: 'Spain', player_id: 7607 }],
    });
    assert.strictEqual(
      fallbackDataRun.getSyncCall().puzzleId,
      'data-puzzle-12',
      'anyone_but.js should fall back to activeGameData.puzzle_id before lexical PUZZLE_ID'
    );

    // Fallback check when neither boot puzzleId nor activeGameData.puzzle_id is set: uses lexical PUZZLE_ID
    const fallbackGlobalRun = createEngineSandbox('src/engines/anyone_but.js', {
      gameData: {
        excluded_player: 'Lionel Messi',
        tables: [{ title: 'Played for Barcelona', answers: ['Xavi'], answer_player_ids: [7607] }],
      },
      globalPuzzleId: 'daily-2026-12-22',
      bootPuzzleId: undefined,
      bootPuzzleNum: 9,
      allPlayers: [{ Name: 'Xavi', Nationality: 'Spain', player_id: 7607 }],
    });
    assert.strictEqual(
      fallbackGlobalRun.getSyncCall().puzzleId,
      'daily-2026-12-22',
      'anyone_but.js should fall back to lexical PUZZLE_ID when active puzzleId and gameData ids are absent'
    );
    console.log('  ✓ anyone_but.js prefers bootGamePermalink puzzleId over global PUZZLE_ID');
  }

  // 3. this_and_that.js skips appending cards to #answers-grid and mutating #total-count when gameOver is true
  {
    const gameData = {
      puzzle_num: 51,
      statement_a: 'Played for Real Madrid',
      statement_b: 'Played for Ajax',
      answer_names: ['Clarence Seedorf', 'Wesley Sneijder'],
      valid_player_ids: [4168, 4673],
      total_answers: 2,
    };

    const run = createEngineSandbox('src/engines/this_and_that.js', {
      gameData,
      bootPuzzleId: '51',
      bootPuzzleNum: 51,
      alreadyPlayed: true, // checkAlreadyPlayed() sets gameOver = true
      allPlayers: [
        { Name: 'Clarence Seedorf', Nationality: 'Netherlands', player_id: 4168 },
        { Name: 'Wesley Sneijder', Nationality: 'Netherlands', player_id: 4673 },
      ],
    });

    const grid = run.getElementById('answers-grid');
    const totalEl = run.getElementById('total-count');
    const initialCards = grid.children.length;
    const initialTotal = String(totalEl.textContent);

    const syncCall = run.getSyncCall();
    assert.ok(syncCall, 'this_and_that.js must register FootyUI.syncPuzzleOverrides');
    syncCall.cb([{ puzzleId: '51', player_name: 'Late Ghost Player', player_id: '888881' }]);

    assert.strictEqual(
      grid.children.length,
      initialCards,
      'Completed this_and_that board must not append locked cards during syncPuzzleOverrides'
    );
    assert.strictEqual(
      String(totalEl.textContent),
      initialTotal,
      'Completed this_and_that board must not mutate #total-count during syncPuzzleOverrides'
    );
    console.log(
      '  ✓ this_and_that.js skips #answers-grid card append and #total-count mutation when gameOver is true'
    );
  }

  // 4. this_and_that.js preserves the original player_id when appealing an earlier wrong guess
  {
    const wrongHomonym = { Name: 'Gabriel', Nationality: 'Portugal', player_id: 99999 };
    const appealedGabriel = { Name: 'Gabriel', Nationality: 'Brazil', player_id: 11111 };
    const newerWrongGuess = { Name: 'Pedri', Nationality: 'Spain', player_id: 22222 };
    const gameData = {
      puzzle_num: 52,
      statement_a: 'Played for Arsenal',
      statement_b: 'Played for Brazil',
      answer_names: ['Gilberto Silva'],
      valid_player_ids: [3198],
      total_answers: 1,
    };

    const run = createEngineSandbox('src/engines/this_and_that.js', {
      gameData,
      bootPuzzleId: '52',
      bootPuzzleNum: 52,
      alreadyPlayed: false,
      // Put wrongHomonym first so naive name lookup would return 99999 instead of 11111
      allPlayers: [wrongHomonym, appealedGabriel, newerWrongGuess],
    });

    // Submit earlier wrong guess (Gabriel, player_id 11111)
    await run.submitPlayer(appealedGabriel);
    assert.strictEqual(run.feedbackCalls.length, 1);
    const earlierFeedback = run.feedbackCalls[0];
    assert.strictEqual(earlierFeedback.player_id, 11111);

    // Submit a second wrong guess (Pedri, player_id 22222) which previously overwrote lastVarMatchedPlayer
    await run.submitPlayer(newerWrongGuess);
    assert.strictEqual(run.feedbackCalls.length, 2);
    assert.strictEqual(run.feedbackCalls[1].player_id, 22222);

    // Appeal the earlier wrong guess (Gabriel 11111) with no player_id in VAR response
    const approved = earlierFeedback.onVarAccepted({
      accepted: true,
      reason: 'Gabriel Magalhaes played for Arsenal and Brazil senior national team.',
      statement_a_evidence: 'Signed for Arsenal in September 2020.',
      statement_b_evidence: 'Capped by Brazil senior team since 2023.',
    });
    assert.notStrictEqual(approved, false, 'Earlier wrong-guess VAR appeal should succeed');

    // Verify wrongGuessesCtrl.delete received the exact earlier player object with player_id 11111
    assert.strictEqual(run.wrongDeleted.length, 1);
    assert.strictEqual(
      run.wrongDeleted[0].player_id,
      11111,
      'Earlier wrong-guess VAR appeal must preserve and pass its exact player_id (11111)'
    );
    console.log(
      '  ✓ this_and_that.js preserves exact player_id when appealing an earlier wrong guess'
    );
  }

  console.log('\n✅ All FootyDropdown index & VAR sync regression tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
