'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');
const { performance } = require('node:perf_hooks');

console.log('=== Testing Player Chain Lazy Valid-Player Indexing & O(1) Lookup ===');

const ROOT = path.resolve(__dirname, '..');
const footyUiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const engineKitCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const playerChainCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'player_chain.js'),
  'utf8'
);

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  const listeners = {};
  let text = '';
  return {
    id,
    tagName,
    children,
    style: { setProperty: () => {} },
    dataset: {},
    value: '',
    disabled: false,
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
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
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(val) {
      text = String(val);
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(val) {
      if (val === '') children.length = 0;
    },
    focus: () => {},
    scrollIntoView: () => {},
    appendChild: (child) => {
      children.push(child);
      return child;
    },
    insertBefore: (child) => {
      children.unshift(child);
      return child;
    },
    remove: () => {},
    getAttribute: () => null,
    setAttribute: () => {},
    querySelector: () => createMockElement('sub'),
    querySelectorAll: () => [],
    addEventListener: (evt, handler) => {
      if (!listeners[evt]) listeners[evt] = [];
      listeners[evt].push(handler);
    },
    removeEventListener: (evt, handler) => {
      if (!listeners[evt]) return;
      listeners[evt] = listeners[evt].filter((h) => h !== handler);
    },
    async _dispatch(evt) {
      const fns = listeners[evt] || [];
      for (const fn of fns) {
        await fn({ preventDefault: () => {}, stopPropagation: () => {} });
      }
    },
  };
}

function bootPlayerChain({
  gameData,
  allPlayers = [],
  resolveMatchFn = null,
  getTopMatchFn = null,
  selectedGetter = null,
}) {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement(id);
    return elements[id];
  };

  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage,
    sessionStorage: localStorage,
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage,
      location: {
        search: '',
        pathname: '/games/player_chain.html',
        href: 'http://localhost:3000/games/player_chain.html',
      },
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: createMockElement('body'),
      getElementById: getEl,
      createElement: (tag) => createMockElement(`dyn_${Math.random()}`, tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
      querySelector: () => createMockElement('sub'),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    ALL_PLAYERS: allPlayers,
    DAILY_CHAIN_GAME: gameData,
    PUZZLE_NUMBER: gameData.puzzle_num || 1,
    PUZZLE_ID: gameData.puzzle_id || gameData.puzzle_num || 1,
    IS_BACK_IN_TIME: false,
    DAY_OFFSET: 0,
    MAX_BACK_DAYS: 7,
    FootyI18n: new Proxy(
      {
        t: (k, varsOrFb, fb) => {
          if (typeof varsOrFb === 'string') return varsOrFb;
          if (typeof fb === 'string') return fb;
          return k;
        },
        getLang: () => 'en',
        translateNationality: (x) => x || '',
        translatePosition: (x) => x || '',
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return (x) => (x !== undefined ? x : '');
        },
      }
    ),
  };
  sandbox.globalThis = sandbox;
  sandbox.location = sandbox.window.location;
  sandbox.window.document = sandbox.document;
  sandbox.window.FootyI18n = sandbox.FootyI18n;

  vm.createContext(sandbox);
  vm.runInContext(footyUiCode, sandbox);
  vm.runInContext(engineKitCode, sandbox);

  const FootyUI = sandbox.window.FootyUI;
  sandbox.FootyUI = FootyUI;
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;

  const events = {
    feedback: [],
    toasts: [],
    catalogErrors: 0,
    modalShows: [],
    dropdownConfig: null,
    syncCallback: null,
  };

  let lives = 5;
  const wrongSet = new Map();
  let currentSelected = null;

  FootyUI.bootGamePermalink = (_opts, cb) => {
    cb({
      gameData,
      puzzleNum: gameData.puzzle_num || 1,
      puzzleId: gameData.puzzle_id || gameData.puzzle_num || 1,
      isBackInTime: false,
      dayOffset: 0,
    });
  };
  FootyUI.FootyDropdown = function (cfg) {
    events.dropdownConfig = cfg;
    this.getSelected = () => (selectedGetter ? selectedGetter() : currentSelected);
    this.clearSelection = () => {
      currentSelected = null;
    };
    this.resolveMatch = async (q) => (resolveMatchFn ? resolveMatchFn(q) : null);
    this.getTopMatch = (q) => (getTopMatchFn ? getTopMatchFn(q) : null);
    this.hasFetchError = () => false;
  };
  FootyUI.FootyLives = function (_id, opts) {
    this.get = () => lives;
    this.set = (n) => {
      lives = n;
    };
    this.add = (n) => {
      lives += n;
    };
    this.lose = (n) => {
      lives -= n;
      if (lives <= 0 && opts && typeof opts.onDead === 'function') opts.onDead();
    };
  };
  FootyUI.FootyWrongGuesses = function () {
    const keyOf = (item) => {
      if (item && typeof item === 'object' && item.player_id != null) {
        return `id:${item.player_id}`;
      }
      const name = typeof item === 'object' && item ? item.Name || item.name : String(item);
      return FootyUI.normalizeStr(name);
    };
    this.add = (item) => {
      wrongSet.set(keyOf(item), item);
    };
    this.has = (item) => wrongSet.has(keyOf(item));
    this.delete = (item) => {
      wrongSet.delete(keyOf(item));
    };
    this.getAll = () => Array.from(wrongSet.values());
    this.restore = () => {};
  };
  FootyUI.FootyModal = function () {
    this.show = (payload) => events.modalShows.push(payload);
    this.hide = () => {};
  };
  FootyUI.FootyStorage = function () {
    return new Proxy(
      {
        isPlayedToday: () => false,
        getResult: () => null,
        getPuzzleResult: () => null,
        recordResult: () => {},
        getStats: () => ({ streak: 1, bestStreak: 1 }),
        loadInProgress: () => null,
        saveInProgress: () => {},
        clearInProgress: () => {},
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => null;
        },
      }
    );
  };
  FootyUI.showFeedback = (opts) => events.feedback.push(opts);
  FootyUI.toast = (msg, type) => events.toasts.push({ msg, type });
  FootyUI.reportCatalogError = () => {
    events.catalogErrors++;
  };
  FootyUI.trackGuess = () => {};
  FootyUI.trackHint = () => {};
  FootyUI.trackSkip = () => {};
  FootyUI.trackGiveUp = () => {};
  FootyUI.initGameNote = () => {};
  FootyUI.buildBackInTimeLinks = () => [];
  FootyUI.syncPuzzleOverrides = (_gid, _pid, cb) => {
    events.syncCallback = cb;
  };

  vm.runInContext(playerChainCode, sandbox);

  async function submit(rawGuess, selectedObj = null) {
    currentSelected = selectedObj;
    getEl('guess-input').value = rawGuess;
    await getEl('submit-btn')._dispatch('click');
  }

  return {
    FootyUI,
    events,
    submit,
    getLives: () => lives,
    getEl,
  };
}

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function loadLargePlayerChainFixture(targetDay = 83) {
  const csvPath = path.join(ROOT, 'daily_player_chain_games.csv');
  const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/);
  const headers = parseCsvLine(lines[0]);
  const dayPrefix = `${targetDay},`;
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.startsWith(dayPrefix)) continue;
    const cols = parseCsvLine(line);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });
    rows.push(row);
  }
  rows.sort((a, b) => Number(a.step_number || 1) - Number(b.step_number || 1));
  assert(rows.length > 0, `Expected daily_player_chain_games.csv rows for game_day=${targetDay}`);
  const first = rows[0];
  return {
    puzzle_num: targetDay,
    target_player: first.target_player.trim(),
    target_player_id: Number(first.target_player_id) || first.target_player_id,
    target_nationality: first.target_nationality.trim(),
    target_position: first.target_position.trim(),
    total_steps: Number(first.total_steps || rows.length),
    steps: rows.map((r) => ({
      step_number: Number(r.step_number || 1),
      new_constraint: (r.new_constraint || '').trim(),
      club: (r.club || '').trim(),
      active_constraints: JSON.parse(r.active_constraints || '[]'),
      active_clubs: JSON.parse(r.active_clubs || '[]'),
      valid_players: JSON.parse(r.valid_players || '[]'),
      valid_player_ids: JSON.parse(r.valid_player_ids || '[]'),
    })),
  };
}

async function runTests() {
  // ── Test 1: Boot does NOT eagerly ingest valid_players into FootyDropdown ──
  console.log('Test 1: Boot keeps allPlayersList minimal on Day 83 Italy puzzle (12,601 players)');
  const puzzle42 = loadLargePlayerChainFixture(83);
  assert(
    puzzle42.steps[0].valid_players.length >= 12000,
    'Day 83 Step 1 must have >= 12,000 valid players'
  );

  const bootStart = performance.now();
  const wcSession = bootPlayerChain({
    gameData: puzzle42,
    allPlayers: [],
  });
  const bootMs = performance.now() - bootStart;

  assert.strictEqual(
    wcSession.events.dropdownConfig.data.length,
    1,
    'FootyDropdown data must only contain target_player (not 12,601 valid_players stubs)'
  );
  assert.strictEqual(
    wcSession.events.dropdownConfig.data[0].Name,
    puzzle42.target_player,
    'Only entry in minimal allPlayersList must be target_player'
  );
  console.log(
    `✓ Booted puzzle 42 in ${bootMs.toFixed(2)} ms with dropdown data.length = ${wcSession.events.dropdownConfig.data.length}`
  );

  // ── Test 2: Exact normalized matches, (All) suffixes, and Aliases/aliases ──
  console.log('Test 2: Normalized matches, (All) suffixes, and Aliases/aliases matching');
  const alissonObj = {
    Name: 'Alisson (All)',
    Aliases: ['Alisson', 'Alisson Becker', 'Alisson Ramses Becker'],
    Nationality: 'Brazil',
  };
  const kakaObj = {
    Name: 'Kaká (All)',
    aliases: ['Ricardo Kaka', 'Kaka'],
    Nationality: 'Brazil',
  };
  const aliasGame = {
    puzzle_num: 101,
    target_player: 'Thiago Silva',
    target_nationality: 'Brazil',
    target_position: 'Defender',
    total_steps: 3,
    steps: [
      {
        step_number: 1,
        club: 'AS Roma',
        active_clubs: ['AS Roma'],
        valid_players: ['Alisson', 'Mohamed Salah'],
      },
      {
        step_number: 2,
        club: 'AC Milan',
        active_clubs: ['AS Roma', 'AC Milan'],
        valid_players: ['Ricardo Kaka', 'Cafu'],
      },
      {
        step_number: 3,
        club: 'Chelsea',
        active_clubs: ['AS Roma', 'AC Milan', 'Chelsea'],
        valid_players: ['Thiago Silva'],
      },
    ],
  };

  const aliasSession = bootPlayerChain({
    gameData: aliasGame,
    allPlayers: [alissonObj, kakaObj],
  });

  // Type an Alias ('Alisson Becker') -> resolves via allPlayersMap to alissonObj -> matches 'Alisson' in Step 1
  await aliasSession.submit('Alisson Becker');
  assert.strictEqual(aliasSession.events.feedback.length, 1);
  assert.strictEqual(
    aliasSession.events.feedback[0].isCorrect,
    true,
    'Typing alias "Alisson Becker" must resolve to Alisson (All) and match "Alisson" in Step 1'
  );

  // Type lowercase 'kaka' -> resolves to kakaObj -> matches 'Ricardo Kaka' in Step 2 via lowercase `aliases`
  await aliasSession.submit('kaka');
  assert.strictEqual(aliasSession.events.feedback.length, 2);
  assert.strictEqual(
    aliasSession.events.feedback[1].isCorrect,
    true,
    'Typing "kaka" must resolve to Kaká (All) and match "Ricardo Kaka" via lowercase aliases'
  );

  // Duplicate guess check still works
  await aliasSession.submit('Alisson (All)');
  assert.strictEqual(aliasSession.getLives(), 5, 'Duplicate guess must not cost a life');
  assert(
    aliasSession.events.toasts.some((t) => t.type === 'error'),
    'Duplicate guess must trigger error toast'
  );

  // Instant win check still works
  await aliasSession.submit('thiago silva');
  assert.strictEqual(aliasSession.events.modalShows.length, 1, 'Instant win must finish the game');
  assert.strictEqual(aliasSession.events.modalShows[0].didInstantWin, true);
  console.log(
    '✓ Exact normalized, (All), Aliases/aliases, duplicate, and instant-win checks passed'
  );

  // ── Test 3: Sharded catalog object with Aliases (not in ALL_PLAYERS) ──
  console.log('Test 3: Remote sharded catalog object with Aliases');
  const remoteSession = bootPlayerChain({
    gameData: {
      puzzle_num: 102,
      target_player: 'Target Player',
      total_steps: 1,
      steps: [
        {
          step_number: 1,
          club: 'Liverpool',
          active_clubs: ['Liverpool'],
          valid_players: ['Alisson'],
        },
      ],
    },
    allPlayers: [],
    resolveMatchFn: async (q) =>
      q.toLowerCase().includes('becker')
        ? { Name: 'Alisson Becker', Aliases: ['Alisson', 'Alisson (All)'], player_id: 105470 }
        : null,
  });
  await remoteSession.submit('Alisson Becker');
  assert.strictEqual(
    remoteSession.events.feedback[0].isCorrect,
    true,
    'Remote catalog object with Aliases must match string entry in valid_players'
  );
  console.log('✓ Remote catalog Aliases matching passed');

  // ── Test 4: Non-string object entries in valid_players (player_id disambiguation) ──
  console.log('Test 4: Non-string object entries in valid_players preserve player_id checks');
  const objStepSession = bootPlayerChain({
    gameData: {
      puzzle_num: 103,
      target_player: 'Target Player',
      total_steps: 1,
      steps: [
        {
          step_number: 1,
          club: 'Brighton',
          active_clubs: ['Brighton'],
          valid_players: [{ Name: 'João Pedro', player_id: 626724 }],
        },
      ],
    },
    allPlayers: [],
  });
  // Wrong homonym (different numeric player_id) must be rejected
  await objStepSession.submit('João Pedro', { Name: 'João Pedro', player_id: 999999 });
  assert.strictEqual(
    objStepSession.events.feedback[0].isCorrect,
    false,
    'Different numeric player_id must NOT match non-string object entry in valid_players'
  );
  assert.strictEqual(objStepSession.getLives(), 4);

  // Correct homonym (matching numeric player_id) must be accepted
  await objStepSession.submit('João Pedro', { Name: 'João Pedro', player_id: 626724 });
  assert.strictEqual(
    objStepSession.events.feedback[1].isCorrect,
    true,
    'Matching numeric player_id must match non-string object entry in valid_players'
  );
  console.log('✓ Non-string object entry player_id disambiguation passed');

  // ── Test 5: Community VAR overrides sync with cached & uncached step indices ──
  console.log(
    'Test 5: Community VAR overrides update allPlayersMap and cached/uncached step indices'
  );
  const varSession = bootPlayerChain({
    gameData: {
      puzzle_num: 104,
      target_player: 'Mystery Star',
      total_steps: 2,
      steps: [
        {
          step_number: 1,
          club: 'Club A',
          active_clubs: ['Club A'],
          valid_players: ['Existing Player'],
        },
        {
          step_number: 2,
          club: 'Club B',
          active_clubs: ['Club A', 'Club B'],
          valid_players: ['Another Existing'],
        },
      ],
    },
    allPlayers: [{ Name: 'Wrong Guy', Nationality: 'Spain' }],
  });

  // Trigger lazy index creation for Step 1 by submitting a wrong guess
  await varSession.submit('Wrong Guy');
  assert.strictEqual(varSession.events.feedback[0].isCorrect, false);

  // Apply VAR overrides: Step 1 (already cached!) and Step 2 (not yet cached)
  assert(typeof varSession.events.syncCallback === 'function', 'syncPuzzleOverrides must register');
  varSession.events.syncCallback([
    { step_number: 1, player_name: 'VAR Override One', player_id: 5001 },
    { step_number: 2, player_name: 'VAR Override Two', player_id: 5002 },
  ]);

  // Step 1 override must resolve via allPlayersMap and validate via updated cached step index
  await varSession.submit('var override one');
  assert.strictEqual(
    varSession.events.feedback[1].isCorrect,
    true,
    'VAR override added after step index was cached must be recognized'
  );

  // Step 2 override must validate when Step 2 is lazily indexed
  await varSession.submit('var override two');
  assert.strictEqual(
    varSession.events.feedback[2].isCorrect,
    true,
    'VAR override added before step index was cached must be recognized'
  );
  console.log('✓ Community VAR override synchronization passed');

  // ── Test 6: Offline valid-player fallback ──
  console.log('Test 6: Offline valid-player fallback when catalog lookup returns null');
  const offlineSession = bootPlayerChain({
    gameData: {
      puzzle_num: 105,
      target_player: 'Target Offline',
      total_steps: 2,
      steps: [
        {
          step_number: 1,
          club: 'Club X',
          active_clubs: ['Club X'],
          valid_players: ['Pelé', 'Offline Legend'],
        },
        {
          step_number: 2,
          club: 'Club Y',
          active_clubs: ['Club X', 'Club Y'],
          valid_players: ['Target Offline'],
        },
      ],
    },
    allPlayers: [],
    resolveMatchFn: async () => null,
    getTopMatchFn: () => null,
  });

  // Unrecognized player offline -> reportCatalogError, no life lost
  await offlineSession.submit('Completely Unknown Name');
  assert.strictEqual(offlineSession.events.catalogErrors, 1);
  assert.strictEqual(offlineSession.getLives(), 5);

  // Valid player typed offline (with missing diacritics) -> resolves via step index fallback and solves step!
  await offlineSession.submit('pele');
  assert.strictEqual(offlineSession.events.feedback.length, 1);
  assert.strictEqual(
    offlineSession.events.feedback[0].isCorrect,
    true,
    'Typed valid player missing from remote catalog / offline must resolve via step index fallback'
  );
  console.log('✓ Offline valid-player fallback passed');

  // ── Test 7: Before-and-after benchmark on World Cup puzzle 42 ──
  console.log('Test 7: Benchmark on World Cup puzzle 42 (12,601 Step 1 valid players)');
  const FootyUI = wcSession.FootyUI;
  const step1 = puzzle42.steps[0];
  const sampleGuesses = [
    'Nonexistent Player Miss',
    step1.valid_players[step1.valid_players.length - 1],
    step1.valid_players[Math.floor(step1.valid_players.length / 2)],
    'Another Miss Player',
    step1.valid_players[0],
  ];

  // Baseline linear scan (previous implementation)
  const linearStart = performance.now();
  for (const g of sampleGuesses) {
    step1.valid_players.some((p) => FootyUI.isPlayerMatch(g, p));
  }
  const linearAvgMs = (performance.now() - linearStart) / sampleGuesses.length;

  // Warm up lazy step index once via a real submitGuess on wcSession
  const firstGuess = step1.valid_players[step1.valid_players.length - 1];
  const warmStart = performance.now();
  await wcSession.submit(firstGuess, { Name: firstGuess });
  const firstGuessMs = performance.now() - warmStart;
  assert.strictEqual(wcSession.events.feedback[0].isCorrect, true);

  // Now measure indexed lookups directly on a fresh session after 1st-guess index warm-up
  const wcBenchSession = bootPlayerChain({
    gameData: JSON.parse(JSON.stringify(puzzle42)),
    allPlayers: [],
    resolveMatchFn: async (q) => ({ Name: q }),
  });
  // Warm up Step 1 index with one wrong guess (leaves 4 lives)
  await wcBenchSession.submit('Warmup Miss Player');
  const indexedGuesses = [
    'Nonexistent Player One',
    'Nonexistent Player Two',
    'Nonexistent Player Three',
  ];
  const indexedStart = performance.now();
  for (const g of indexedGuesses) {
    await wcBenchSession.submit(g);
  }
  const indexedAvgMs = (performance.now() - indexedStart) / indexedGuesses.length;

  console.log(
    `  Linear scan avg:  ${linearAvgMs.toFixed(3)} ms / guess\n` +
      `  First guess (build index + validate): ${firstGuessMs.toFixed(3)} ms\n` +
      `  Lazy indexed avg: ${indexedAvgMs.toFixed(4)} ms / guess`
  );
  assert(
    indexedAvgMs < 1.0,
    `Expected sub-millisecond indexed per-guess validation, got ${indexedAvgMs.toFixed(4)} ms`
  );
  console.log('✓ Sub-millisecond per-guess validation verified on World Cup puzzle 42');
  console.log('\n✅ ALL PLAYER CHAIN LAZY INDEX TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
