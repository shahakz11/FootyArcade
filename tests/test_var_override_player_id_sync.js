'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadFootyUI() {
  const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const makeEl = () => ({
    textContent: '',
    innerHTML: '',
    style: { setProperty: () => {} },
    dataset: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    addEventListener: () => {},
    appendChild: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  const win = {
    location: {
      pathname: '/games/passport_fc.html',
      search: '',
      href: 'https://playmaker.best/games/passport_fc.html',
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
    },
    addEventListener: () => {},
  };
  const sandbox = {
    window: win,
    location: win.location,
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
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
    URLSearchParams,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(footyUiCode, sandbox);
  return win.FootyUI;
}

function createEngineHarness(
  engineRelPath,
  { gameData, puzzleId = '1', allPlayers = [], cachedCatalog = null }
) {
  const realFootyUI = loadFootyUI();
  const code = fs.readFileSync(path.join(REPO_ROOT, engineRelPath), 'utf8');
  const elements = new Map();
  const guessEvents = [];
  let selectedItem = null;
  let capturedSyncCallback = null;
  let capturedBootCallback = null;

  const makeEl = (id = '') => {
    const listeners = {};
    return {
      id,
      textContent: '',
      innerHTML: '',
      value: '',
      disabled: false,
      style: { setProperty: () => {} },
      dataset: {},
      children: [],
      classList: {
        add: () => {},
        remove: () => {},
        toggle: () => {},
        contains: () => false,
      },
      addEventListener: (ev, fn) => {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      dispatch: async (ev) => {
        for (const fn of listeners[ev] || []) {
          await fn({ preventDefault: () => {}, target: null });
        }
      },
      appendChild: function (child) {
        this.children.push(child);
        return child;
      },
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      setAttribute: () => {},
      getAttribute: () => null,
      focus: () => {},
      scrollIntoView: () => {},
    };
  };

  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };

  const catalogStub = cachedCatalog || {
    loadSeed: () => Promise.resolve([]),
    findCached: () => null,
    getLoadedItems: () => [],
  };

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
    location: {
      pathname: '/games/test.html',
      search: '',
      href: 'https://playmaker.best/games/test.html',
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: makeEl('body'),
      getElementById,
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
    ALL_PLAYERS: allPlayers.slice(),
    PUZZLE_ID: puzzleId,
    PUZZLE_NUMBER: 1,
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
    FootyGameBoot: {
      boot: (_opts, fn) => {
        capturedBootCallback = fn;
      },
    },
    FootyUI: new Proxy(
      {
        normalizeStr: realFootyUI.normalizeStr,
        isPlayerMatch: realFootyUI.isPlayerMatch,
        resolveOverrideSteps: realFootyUI.resolveOverrideSteps,
        resolveOverridePlayerId: (ov, list, opts) =>
          realFootyUI.resolveOverridePlayerId(
            ov,
            list,
            Object.assign({ catalog: catalogStub }, opts)
          ),
        upsertOverridePlayer: realFootyUI.upsertOverridePlayer,
        dedupePlayers: (arr) => (Array.isArray(arr) ? arr.slice() : []),
        isSpanishLocale: () => false,
        trackGuess: (params) => {
          guessEvents.push(Object.assign({}, params));
        },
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
            reset: () => {
              lives = 5;
            },
            render: () => {},
          };
        },
        FootyWrongGuesses: function () {
          const items = [];
          return {
            add: (p) => items.push(p),
            delete: () => {},
            has: (p) =>
              items.some((x) => {
                if (
                  typeof x === 'object' &&
                  x &&
                  x.player_id != null &&
                  typeof p === 'object' &&
                  p &&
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
            clearSelection: () => {
              selectedItem = null;
            },
            reset: () => {},
            resolveMatch: async () => null,
          };
        },
        FootyModal: function () {
          return { show: () => {}, hide: () => {} };
        },
        FootyStorage: function () {
          return new Proxy(
            { isPlayedToday: () => false },
            {
              get(target, prop) {
                if (prop in target) return target[prop];
                return () => null;
              },
            }
          );
        },
        FootyCatalog: catalogStub,
        todayStr: () => '2026-12-21',
        bootGamePermalink: (_opts, fn) => {
          capturedBootCallback = fn;
        },
        syncPuzzleOverrides: (_gid, _pid, cb) => {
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
    `${engineRelPath} must register boot callback`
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
    `${engineRelPath} must register FootyUI.syncPuzzleOverrides`
  );

  async function submitPlayer(playerObj) {
    selectedItem = playerObj;
    getElementById('guess-input').value = playerObj.Name;
    const before = guessEvents.length;
    await getElementById('submit-btn').dispatch('click');
    return guessEvents.slice(before);
  }

  return {
    applyOverrides: (overrides) => capturedSyncCallback(overrides),
    submitPlayer,
    guessEvents,
    getElementById,
  };
}

async function runTests() {
  console.log('=== Testing ID-Aware VAR Override Sync Across FootyUI & Engines ===');

  // 1. Unit tests for FootyUI.resolveOverridePlayerId
  {
    const FootyUI = loadFootyUI();
    assert.strictEqual(
      typeof FootyUI.resolveOverridePlayerId,
      'function',
      'FootyUI.resolveOverridePlayerId must be exported'
    );

    // Explicit ov.player_id wins over local list
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId({ player_name: 'Casemiro', player_id: '16306' }, [
        { Name: 'Casemiro', Nationality: 'Brazil', player_id: 99999 },
      ]),
      '16306'
    );

    // Zero / empty ov.player_id falls back to local allPlayersList with nationality matching
    const localPlayers = [
      { Name: 'Gabriel', Nationality: 'Portugal', player_id: 11111 },
      { Name: 'Gabriel', Nationality: 'Brazil', player_id: 22222 },
      { Name: 'Casemiro', Nationality: 'Brazil', player_id: 16306 },
    ];
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId(
        { player_name: 'Gabriel', player_id: '0', nationality: 'Brazil' },
        localPlayers
      ),
      22222
    );
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId({ player_name: 'Gabriel' }, localPlayers, {
        nationality: 'Brazil',
      }),
      22222
    );

    // Cached FootyCatalog fallback (getLoadedItems with nationality & findCached)
    const mockCatalog = {
      getLoadedItems: () => [
        { Name: 'Rodrigo', Nationality: 'Spain', player_id: 30001 },
        { Name: 'Rodrigo', Nationality: 'Brazil', player_id: 30002 },
      ],
      findCached: (_type, name) =>
        name === 'Neymar' ? { Name: 'Neymar', Nationality: 'Brazil', player_id: 68290 } : null,
    };
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId({ player_name: 'Rodrigo' }, [], {
        nationality: 'Brazil',
        catalog: mockCatalog,
      }),
      30002
    );
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId({ player_name: 'Neymar' }, [], { catalog: mockCatalog }),
      68290
    );

    // Unknown player resolves to null
    assert.strictEqual(
      FootyUI.resolveOverridePlayerId({ player_name: 'Unknown Ghost Player' }, localPlayers, {
        catalog: mockCatalog,
      }),
      null
    );
    console.log(
      '  ✓ FootyUI.resolveOverridePlayerId resolves explicit, local, nationality, and cached catalog IDs'
    );
  }

  // 2. Passport FC: VAR override appends valid_player_ids and submitGuess accepts Casemiro (16306)
  {
    const casemiro = {
      Name: 'Casemiro',
      Nationality: 'Brazil',
      Position: 'Midfield',
      player_id: 16306,
    };
    const homonymCasemiro = {
      Name: 'Casemiro',
      Nationality: 'Portugal',
      Position: 'Forward',
      player_id: 999999,
    };
    const pfGameData = {
      puzzle_num: 1,
      club: 'Real Madrid',
      total_steps: 2,
      steps: [
        {
          step_number: 1,
          nationality: 'Brazil',
          difficulty: 'Easy',
          valid_players: ['Vinicius Junior'],
          valid_player_ids: [371998],
        },
        {
          step_number: 2,
          nationality: 'France',
          difficulty: 'Medium',
          valid_players: ['Karim Benzema'],
          valid_player_ids: [18922],
        },
      ],
    };

    const harness = createEngineHarness('src/engines/passport_fc.js', {
      gameData: pfGameData,
      puzzleId: '1',
      allPlayers: [casemiro, homonymCasemiro],
    });

    // Inject override WITHOUT explicit player_id -> resolves 16306 via Brazil nationality match
    harness.applyOverrides([
      { puzzleId: '1', player_name: 'Casemiro', step_number: 1, nationality: 'Brazil' },
      // Duplicate with explicit ID should not duplicate entry
      { puzzleId: '1', player_name: 'Casemiro', step_number: 1, player_id: '16306' },
    ]);

    assert.deepStrictEqual(
      pfGameData.steps[0].valid_players,
      ['Vinicius Junior', 'Casemiro'],
      'passport_fc must append Casemiro once'
    );
    assert.deepStrictEqual(
      pfGameData.steps[0].valid_player_ids,
      [371998, 16306],
      'passport_fc must keep step.valid_player_ids 1:1 aligned with resolved player_id'
    );

    // Homonym with different player_id must be rejected
    const wrongEvents = await harness.submitPlayer(homonymCasemiro);
    assert.strictEqual(wrongEvents.length, 1);
    assert.strictEqual(
      wrongEvents[0].isCorrect,
      false,
      'passport_fc must reject homonym with different player_id'
    );

    // Catalog Casemiro (16306) must be accepted by submitGuess
    const rightEvents = await harness.submitPlayer(casemiro);
    assert.strictEqual(rightEvents.length, 1);
    assert.strictEqual(
      rightEvents[0].isCorrect,
      true,
      'passport_fc submitGuess must accept VAR-overridden Casemiro (player_id 16306)'
    );
    console.log(
      '  ✓ passport_fc.js syncs step.valid_player_ids, accepts Casemiro (16306), and rejects homonyms'
    );
  }

  // 3. Anyone But: live VAR overrides keep answer_player_ids 1:1 aligned and reject homonyms
  {
    const casemiro = { Name: 'Casemiro', Nationality: 'Brazil', player_id: 16306 };
    const homonymCasemiro = { Name: 'Casemiro', Nationality: 'Portugal', player_id: 999999 };
    const abGameData = {
      puzzle_num: 1,
      excluded_player: 'Cristiano Ronaldo',
      excluded_player_id: 8198,
      tables: [
        {
          table_number: 1,
          label: 'Played for Real Madrid',
          answers: ['Luka Modric'],
          answer_player_ids: [27992],
          answer_count: 1,
        },
      ],
    };

    const harness = createEngineHarness('src/engines/anyone_but.js', {
      gameData: abGameData,
      puzzleId: '1',
      allPlayers: [casemiro, homonymCasemiro],
    });

    harness.applyOverrides([
      {
        puzzleId: '1',
        player_name: 'Casemiro',
        table_number: 1,
        nationality: 'Brazil',
      },
      {
        puzzleId: '1',
        player_name: 'Unknown Non-Catalog Player',
        table_number: 1,
      },
    ]);

    assert.deepStrictEqual(
      abGameData.tables[0].answers,
      ['Luka Modric', 'Casemiro', 'Unknown Non-Catalog Player'],
      'anyone_but must append overridden answers'
    );
    assert.deepStrictEqual(
      abGameData.tables[0].answer_player_ids,
      [27992, 16306, null],
      'anyone_but must align answer_player_ids 1:1 and push null only when unresolved'
    );

    const wrongEvents = await harness.submitPlayer(homonymCasemiro);
    assert.strictEqual(wrongEvents.length, 1);
    assert.strictEqual(
      wrongEvents[0].isCorrect,
      false,
      'anyone_but must reject homonym with different player_id'
    );

    const rightEvents = await harness.submitPlayer(casemiro);
    assert.strictEqual(rightEvents.length, 1);
    assert.strictEqual(
      rightEvents[0].isCorrect,
      true,
      'anyone_but must accept overridden catalog player by player_id'
    );
    console.log(
      '  ✓ anyone_but.js aligns answer_player_ids 1:1, pushes null when unresolved, and rejects homonyms'
    );
  }

  // 4. This & That: live VAR overrides sync validPlayerIds and validIdMap and reject homonyms
  {
    const casemiro = { Name: 'Casemiro', Nationality: 'Brazil', player_id: 16306 };
    const homonymCasemiro = { Name: 'Casemiro', Nationality: 'Portugal', player_id: 999999 };
    const ttGameData = {
      category: 'club_club',
      statement_a: 'Played for Real Madrid',
      statement_b: 'Played for Manchester United',
      total_answers: 1,
      answer_names: ['Raphael Varane'],
      valid_player_ids: [164770],
      answer_details: [],
    };

    const harness = createEngineHarness('src/engines/this_and_that.js', {
      gameData: ttGameData,
      puzzleId: '1',
      allPlayers: [casemiro, homonymCasemiro],
    });

    harness.applyOverrides([
      { puzzleId: '1', player_name: 'Casemiro', player_id: '16306' },
      // Duplicate by ID must not increment total_answers
      { puzzleId: '1', player_name: 'Casemiro', player_id: 16306 },
    ]);

    assert.strictEqual(
      harness.getElementById('total-count').textContent,
      2,
      'this_and_that must add overridden player once'
    );

    const wrongEvents = await harness.submitPlayer(homonymCasemiro);
    assert.strictEqual(wrongEvents.length, 1);
    assert.strictEqual(
      wrongEvents[0].isCorrect,
      false,
      'this_and_that must reject homonym with different player_id'
    );

    const rightEvents = await harness.submitPlayer(casemiro);
    assert.strictEqual(rightEvents.length, 1);
    assert.strictEqual(
      rightEvents[0].isCorrect,
      true,
      'this_and_that must accept overridden catalog player via validIdMap'
    );
    console.log('  ✓ this_and_that.js syncs validPlayerIds & validIdMap and rejects homonyms');
  }

  console.log('\n✅ All ID-aware VAR override sync tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
