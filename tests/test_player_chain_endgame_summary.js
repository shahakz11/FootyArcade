'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');
const { performance } = require('node:perf_hooks');

console.log('=== Testing Player Chain End-Game Summary Lazy Rendering & Pagination ===');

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
  const attrs = {};
  let text = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    children,
    parentNode: null,
    open: false,
    type: '',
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
      if (text === '') {
        children.forEach((c) => {
          if (c && typeof c === 'object') c.parentNode = null;
        });
        children.length = 0;
      }
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(val) {
      if (val === '') {
        children.forEach((c) => {
          if (c && typeof c === 'object') c.parentNode = null;
        });
        children.length = 0;
      }
    },
    focus: () => {},
    scrollIntoView: () => {},
    appendChild: (child) => {
      if (child && child.nodeType === 11) {
        const fragChildren = child.children.splice(0, child.children.length);
        for (const fc of fragChildren) {
          if (fc && typeof fc === 'object') fc.parentNode = el;
          children.push(fc);
        }
        return child;
      }
      if (child && typeof child === 'object') child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore: (child) => {
      if (child && typeof child === 'object') child.parentNode = el;
      children.unshift(child);
      return child;
    },
    remove: () => {
      if (!el.parentNode) return;
      const idx = el.parentNode.children.indexOf(el);
      if (idx !== -1) el.parentNode.children.splice(idx, 1);
      el.parentNode = null;
    },
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    setAttribute: (name, value) => {
      attrs[name] = String(value);
    },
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
      const fns = (listeners[evt] || []).slice();
      for (const fn of fns) {
        await fn({ preventDefault: () => {}, stopPropagation: () => {} });
      }
    },
  };
  return el;
}

function bootPlayerChain({
  gameData,
  lang = 'en',
  allPlayers = [],
  alreadyPlayed = null,
  savedSession = null,
  fetchImpl = null,
  varOverrides = null,
  useRealStorage = false,
  initialStorage = null,
  fixedNow = null,
}) {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement(id);
    return elements[id];
  };

  let fragmentCount = 0;
  const storageMap = new Map();
  if (initialStorage && typeof initialStorage === 'object') {
    for (const [k, v] of Object.entries(initialStorage)) {
      storageMap.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
  }
  if (savedSession) {
    const pNum = gameData.puzzle_num || 1;
    if (savedSession.stepRecords) {
      storageMap.set(`player_chain_steps_${pNum}`, JSON.stringify(savedSession.stepRecords));
    }
    if (savedSession.guessedPlayers) {
      storageMap.set(`player_chain_guessed_${pNum}`, JSON.stringify(savedSession.guessedPlayers));
    }
  }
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
        pathname: lang === 'es' ? '/es/games/player_chain.html' : '/games/player_chain.html',
        href:
          lang === 'es'
            ? 'http://localhost:3000/es/games/player_chain.html'
            : 'http://localhost:3000/games/player_chain.html',
      },
    },
    document: {
      readyState: 'complete',
      documentElement: { lang, style: { setProperty: () => {} } },
      body: createMockElement('body'),
      getElementById: getEl,
      createElement: (tag) => createMockElement(`dyn_${Math.random()}`, tag),
      createDocumentFragment: () => {
        fragmentCount++;
        const fragChildren = [];
        return {
          nodeType: 11,
          children: fragChildren,
          appendChild: (c) => {
            fragChildren.push(c);
            return c;
          },
        };
      },
      createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
      querySelector: () => createMockElement('sub'),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    ALL_PLAYERS: allPlayers,
    DAILY_CHAIN_GAME: gameData,
    fetch: fetchImpl || undefined,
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
        tr: (k, fb, vars) => {
          const catPath = path.join(__dirname, '..', 'data', 'i18n', `${lang}.json`);
          const dict = fs.existsSync(catPath)
            ? JSON.parse(fs.readFileSync(catPath, 'utf8')).runtime || {}
            : {};
          const tmpl = dict[k] !== undefined ? dict[k] : fb;
          if (!vars || typeof tmpl !== 'string') return tmpl;
          return tmpl.replace(/\{(\w+)\}/g, (m, key) =>
            vars[key] !== undefined ? String(vars[key]) : m
          );
        },
        getLang: () => lang,
        isSpanish: () => lang === 'es',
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
  if (fixedNow) {
    const fixedMs = Date.parse(fixedNow);
    const RealDate = Date;
    class MockDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(fixedMs);
        else super(...args);
      }
      static now() {
        return fixedMs;
      }
    }
    sandbox.Date = MockDate;
  }

  vm.createContext(sandbox);
  vm.runInContext(footyUiCode, sandbox);
  vm.runInContext(engineKitCode, sandbox);

  const FootyUI = sandbox.window.FootyUI;
  sandbox.FootyUI = FootyUI;
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;

  let giveUpConfirm = null;
  let currentSelected = null;
  let lives = 5;

  sandbox.FootyEngineKit.bindGiveUpButton = (cfg) => {
    giveUpConfirm = cfg.onConfirm;
  };
  FootyUI.bootGamePermalink = (_opts, cb) => {
    cb({
      gameData,
      puzzleNum: gameData.puzzle_num || 1,
      puzzleId: gameData.puzzle_id || gameData.puzzle_num || 1,
      isBackInTime: false,
      dayOffset: 0,
    });
  };
  FootyUI.FootyDropdown = function () {
    this.getSelected = () => currentSelected;
    this.clearSelection = () => {
      currentSelected = null;
    };
    this.resolveMatch = async () => null;
    this.getTopMatch = () => null;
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
    const items = [];
    this.add = (x) => items.push(x);
    this.has = () => false;
    this.delete = () => {};
    this.getAll = () => items.slice();
    this.restore = () => {};
  };
  const modalCalls = [];
  FootyUI.FootyModal = function () {
    this.show = (payload) => {
      modalCalls.push(payload);
    };
    this.hide = () => {};
  };
  if (!useRealStorage) {
    FootyUI.FootyStorage = function () {
      return new Proxy(
        {
          isPlayedToday: () => Boolean(alreadyPlayed),
          getResult: () => alreadyPlayed,
          getPuzzleResult: () => alreadyPlayed,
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
  }
  FootyUI.showFeedback = () => {};
  FootyUI.toast = () => {};
  FootyUI.reportCatalogError = () => {};
  FootyUI.trackGuess = () => {};
  FootyUI.trackHint = () => {};
  FootyUI.trackSkip = () => {};
  FootyUI.trackGiveUp = () => {};
  FootyUI.initGameNote = () => {};
  FootyUI.buildBackInTimeLinks = () => [];
  FootyUI.syncPuzzleOverrides = (_gid, _pid, cb) => {
    if (Array.isArray(varOverrides) && varOverrides.length > 0 && typeof cb === 'function') {
      cb(varOverrides);
    }
  };

  vm.runInContext(playerChainCode, sandbox);

  async function submit(rawGuess, selectedObj = null) {
    currentSelected = selectedObj;
    getEl('guess-input').value = rawGuess;
    await getEl('submit-btn')._dispatch('click');
  }

  function getStepPanels() {
    const container = getEl('summary-steps-container');
    return container.children.map((card) => {
      const details = card.children.find((c) => c.tagName === 'DETAILS');
      const summary = details.children.find((c) => c.tagName === 'SUMMARY');
      const content = details.children.find((c) => c.classList.contains('details-content'));
      return { card, details, summary, content };
    });
  }

  return {
    FootyUI,
    FootyEngineKit: sandbox.FootyEngineKit,
    getEl,
    submit,
    giveUp: () => giveUpConfirm(),
    getStepPanels,
    getFragmentCount: () => fragmentCount,
    getModalCalls: () => modalCalls.slice(),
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
  // ── Test 1: Large daily puzzle (day 83, Italy) — 0 upfront badges & fast upfront JS time ──
  console.log('Test 1: Day 83 Italy puzzle — zero upfront badges and fast upfront summary');
  const puzzle42 = loadLargePlayerChainFixture(83);
  const totalValidPlayers = puzzle42.steps.reduce(
    (sum, s) => sum + (s.valid_players || []).length,
    0
  );
  assert(totalValidPlayers >= 10000, `Expected >= 10,000 total players, got ${totalValidPlayers}`);

  const wcSession = bootPlayerChain({ gameData: puzzle42 });
  const t0 = performance.now();
  wcSession.giveUp();
  const elapsedMs = performance.now() - t0;

  const wcPanels = wcSession.getStepPanels();
  assert.strictEqual(wcPanels.length, puzzle42.steps.length);
  const upfrontBadges = wcPanels.reduce(
    (sum, p) => sum + p.content.children.filter((c) => c.tagName === 'SPAN').length,
    0
  );
  assert.strictEqual(upfrontBadges, 0, 'Closed <details> panels must render 0 upfront badge spans');
  // Single-shot wall-clock budget: 50 ms catches O(N) upfront DOM rendering of
  // 10,000+ badges without flaking under parallel 4-worker CI contention.
  const UPFRONT_SUMMARY_BUDGET_MS = 50;
  assert(
    elapsedMs < UPFRONT_SUMMARY_BUDGET_MS,
    `Expected fast upfront showEndGameSummary on puzzle 42 (< ${UPFRONT_SUMMARY_BUDGET_MS} ms), got ${elapsedMs.toFixed(2)} ms`
  );
  console.log(
    `✓ Puzzle 42 (${totalValidPlayers} valid players): upfrontBadges=${upfrontBadges}, elapsedMs=${elapsedMs.toFixed(3)} ms`
  );

  // ── Test 2 & 3: Lazy toggle hydration (100 badges via DocumentFragment) & pagination ──
  console.log('Test 2 & 3: Lazy rendering of 100 badges on toggle + Show more pagination');
  const players250 = Array.from({ length: 250 }, (_, i) => `Player ${i + 1}`);
  const paginatedGame = {
    puzzle_num: 201,
    target_player: 'Player 1',
    target_nationality: 'Spain',
    target_position: 'Midfielder',
    total_steps: 3,
    steps: [
      {
        step_number: 1,
        club: 'Club A',
        active_clubs: ['Club A'],
        valid_players: players250,
      },
      {
        step_number: 2,
        club: 'Club B',
        active_clubs: ['Club A', 'Club B'],
        valid_players: Array.from({ length: 100 }, (_, i) => `Exact ${i + 1}`),
      },
      {
        step_number: 3,
        club: 'Club C',
        active_clubs: ['Club A', 'Club B', 'Club C'],
        valid_players: [],
      },
    ],
  };

  const pagSession = bootPlayerChain({ gameData: paginatedGame });
  pagSession.giveUp();
  const panels = pagSession.getStepPanels();

  // All 3 panels start empty
  for (const p of panels) {
    assert.strictEqual(p.content.children.length, 0);
  }

  // Open Step 1 (250 players) -> 100 badges + 1 "Show more (150 remaining)" button
  const fragsBefore = pagSession.getFragmentCount();
  panels[0].details.open = true;
  await panels[0].details._dispatch('toggle');
  assert(
    pagSession.getFragmentCount() > fragsBefore,
    'First page must be appended via DocumentFragment'
  );

  const spansPage1 = panels[0].content.children.filter((c) => c.tagName === 'SPAN');
  const btnsPage1 = panels[0].content.children.filter((c) => c.tagName === 'BUTTON');
  assert.strictEqual(spansPage1.length, 100, 'First toggle must render exactly 100 badges');
  assert.strictEqual(btnsPage1.length, 1, 'Must render one Show more button');
  assert.strictEqual(btnsPage1[0].textContent, 'Show more (150 remaining)');

  // Close and reopen Step 1 -> must NOT duplicate badges
  panels[0].details.open = false;
  await panels[0].details._dispatch('toggle');
  panels[0].details.open = true;
  await panels[0].details._dispatch('toggle');
  assert.strictEqual(
    panels[0].content.children.filter((c) => c.tagName === 'SPAN').length,
    100,
    'Closing and reopening must not duplicate badges'
  );

  // Click Show more -> 200 badges + "Show more (50 remaining)"
  await btnsPage1[0]._dispatch('click');
  const spansPage2 = panels[0].content.children.filter((c) => c.tagName === 'SPAN');
  const btnsPage2 = panels[0].content.children.filter((c) => c.tagName === 'BUTTON');
  assert.strictEqual(spansPage2.length, 200, 'Second page must bring total badges to 200');
  assert.strictEqual(btnsPage2.length, 1);
  assert.strictEqual(btnsPage2[0].textContent, 'Show more (50 remaining)');

  // Click Show more again -> 250 badges + button removed
  await btnsPage2[0]._dispatch('click');
  const spansPage3 = panels[0].content.children.filter((c) => c.tagName === 'SPAN');
  const btnsPage3 = panels[0].content.children.filter((c) => c.tagName === 'BUTTON');
  assert.strictEqual(spansPage3.length, 250, 'Final page must render all 250 badges');
  assert.strictEqual(btnsPage3.length, 0, 'Show more button must be removed once all are shown');

  // Step 2: exact multiple of 100 -> 100 badges, 0 Show more buttons
  panels[1].details.open = true;
  await panels[1].details._dispatch('toggle');
  assert.strictEqual(panels[1].content.children.filter((c) => c.tagName === 'SPAN').length, 100);
  assert.strictEqual(panels[1].content.children.filter((c) => c.tagName === 'BUTTON').length, 0);

  // Step 3: empty valid_players -> 0 badges, 0 Show more buttons
  panels[2].details.open = true;
  await panels[2].details._dispatch('toggle');
  assert.strictEqual(panels[2].content.children.length, 0);
  console.log('✓ Lazy toggle, pagination, close-reopen dedupe, exact-100, and empty list passed');

  // ── Test 4: Highlighting for target & mixed guessedPlayers (string + { Name, player_id, Aliases }) ──
  console.log('Test 4: Target and guessed-player highlighting across endGame & restore flows');
  const highlightGame = {
    puzzle_num: 202,
    target_player: 'Dani Alves',
    target_nationality: 'Brazil',
    target_position: 'Defender',
    total_steps: 2,
    steps: [
      {
        step_number: 1,
        club: 'PSG',
        active_clubs: ['PSG'],
        valid_players: ['Dani Alves', 'Ronaldinho', 'Alisson', 'Ricardo Kaka', 'Other Player'],
      },
      {
        step_number: 2,
        club: 'Brazil',
        active_clubs: ['PSG', 'Brazil'],
        valid_players: ['Dani Alves'],
      },
    ],
  };

  // 4a. Restored via checkAlreadyPlayed with mixed legacy strings + object entries
  const restoredSession = bootPlayerChain({
    gameData: highlightGame,
    alreadyPlayed: { won: false, score: 1, maxScore: 2 },
    savedSession: {
      stepRecords: [
        { step_number: 1, status: 'correct', guessed: 'Ronaldinho' },
        { step_number: 2, status: 'unreached', guessed: null },
      ],
      guessedPlayers: [
        'ronaldinho',
        { Name: 'Alisson (All)', player_id: 105470, Aliases: ['Alisson', 'Alisson Becker'] },
        { name: 'Kaká', aliases: ['Ricardo Kaka'] },
      ],
      didInstantWin: false,
    },
  });

  const restoredPanels = restoredSession.getStepPanels();
  assert.strictEqual(
    restoredPanels[0].content.children.length,
    0,
    'checkAlreadyPlayed restore must also keep badges lazy until opened'
  );
  restoredPanels[0].details.open = true;
  await restoredPanels[0].details._dispatch('toggle');

  const badges = restoredPanels[0].content.children.filter((c) => c.tagName === 'SPAN');
  const byText = new Map(badges.map((b) => [b.textContent, b]));

  const targetBadge = byText.get('Dani Alves ⭐');
  assert(targetBadge, 'Target player badge must include ⭐ suffix');
  assert(
    targetBadge.classList.contains('text-amber-800') &&
      targetBadge.classList.contains('dark:text-amber-300'),
    'Target badge must have theme-aware amber styling'
  );

  for (const guessedName of ['Ronaldinho', 'Alisson', 'Ricardo Kaka']) {
    const b = byText.get(guessedName);
    assert(b, `Expected badge for ${guessedName}`);
    assert(
      b.classList.contains('text-accent'),
      `Guessed player ${guessedName} must have accent highlight`
    );
  }

  const otherBadge = byText.get('Other Player');
  assert(otherBadge, 'Expected badge for Other Player');
  assert(
    otherBadge.classList.contains('text-on-surface-variant'),
    'Unguessed player must have default surface-variant styling'
  );
  console.log('✓ Target and mixed guessedPlayers highlighting verified');

  // ── Test 5: Spanish localization of Show more button ──
  console.log('Test 5: Spanish localization for Show more button');
  const esSession = bootPlayerChain({
    gameData: paginatedGame,
    lang: 'es',
  });
  esSession.giveUp();
  const esPanels = esSession.getStepPanels();
  esPanels[0].details.open = true;
  await esPanels[0].details._dispatch('toggle');
  const esBtn = esPanels[0].content.children.find((c) => c.tagName === 'BUTTON');
  assert(esBtn, 'Spanish panel must render Show more button');
  assert.strictEqual(esBtn.textContent, 'Mostrar más (150 restantes)');
  console.log('✓ Spanish localization verified');

  // ── Test 6: Regression guard — renderNextPage uses O(1) getRarityWeightAtIndex, not lookupPlayerRarityWeight ──
  console.log('Test 6: renderNextPage O(1) indexed rarity lookup regression guard');
  const poolSize = 250;
  const playersWithWeights = Array.from({ length: poolSize }, (_, i) => `Weighted Player ${i}`);
  const rarityWeights = Array.from({ length: poolSize }, (_, i) => String(i % 10)).join('');
  const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
  const weightedGame = {
    puzzle_num: 203,
    target_player: 'Weighted Player 0',
    target_nationality: 'Spain',
    target_position: 'Midfielder',
    total_steps: 1,
    rarity_buckets: buckets,
    steps: [
      {
        step_number: 1,
        club: 'Club W',
        active_clubs: ['Club W'],
        valid_players: playersWithWeights,
        rarity_weights: rarityWeights,
      },
    ],
  };

  const wSession = bootPlayerChain({ gameData: weightedGame });
  wSession.giveUp();

  let linearCalls = 0;
  let indexedCalls = 0;
  const origLookup = wSession.FootyEngineKit.lookupPlayerRarityWeight;
  const origIndexed = wSession.FootyEngineKit.getRarityWeightAtIndex;
  wSession.FootyEngineKit.lookupPlayerRarityWeight = (...args) => {
    linearCalls++;
    return origLookup(...args);
  };
  wSession.FootyEngineKit.getRarityWeightAtIndex = (...args) => {
    indexedCalls++;
    return origIndexed(...args);
  };

  const wPanels = wSession.getStepPanels();
  wPanels[0].details.open = true;
  await wPanels[0].details._dispatch('toggle');

  assert.strictEqual(
    linearCalls,
    0,
    `renderNextPage must not call O(N) lookupPlayerRarityWeight (called ${linearCalls} times)`
  );
  assert.strictEqual(
    indexedCalls,
    100,
    `renderNextPage must call O(1) getRarityWeightAtIndex once per rendered pill (got ${indexedCalls})`
  );
  const wSpans = wPanels[0].content.children.filter((c) => c.tagName === 'SPAN');
  assert.strictEqual(wSpans.length, 100);
  assert.strictEqual(wSpans[0].children[0].textContent, '5');
  assert.strictEqual(wSpans[1].children[0].textContent, '10');
  assert.strictEqual(wSpans[9].children[0].textContent, '95');
  console.log('✓ renderNextPage O(1) indexed rarity lookup verified');

  // ── Test 7: Compact delta-ID step — 0 upfront name fetches, precomputed benchmarks, lazy fetch + cache + offline retry + VAR override ──
  console.log(
    'Test 7: Compact delta-ID step lazy name pool fetch, caching, rarity, offline fallback, and VAR override'
  );
  const lazyPoolNames = Array.from({ length: 120 }, (_, i) => `Lazy Player ${i + 1}`);
  const lazyPoolWeights = Array.from({ length: 120 }, (_, i) => String(i % 10)).join('');
  let fetchCount = 0;
  let shouldFailFetch = true;
  const compactGame = {
    puzzle_num: 204,
    target_player: 'Lazy Player 1',
    target_player_id: 100,
    target_nationality: 'Spain',
    target_position: 'Midfielder',
    total_steps: 2,
    rarity_buckets: buckets,
    steps: [
      {
        step_number: 1,
        club: 'Spain',
        active_clubs: ['Spain'],
        valid_id_deltas: [100, 50, 50], // IDs: 100, 150, 200
        valid_players_count: 120,
        valid_names_pool: { id: 'pc_names_feedface1234', v: 'feedface1234' },
        rarity_weights: '195', // ID 100 -> bucket 1 (10), ID 150 -> bucket 9 (95), ID 200 -> bucket 5 (50)
        rarity_benchmarks: {
          mostPopular: { name: 'Lazy Player 2', weight: 95 },
          rarestPossible: { name: 'Lazy Player 1', weight: 10 },
        },
      },
      {
        step_number: 2,
        club: 'Real Madrid',
        active_clubs: ['Spain', 'Real Madrid'],
        valid_players: ['Lazy Player 1'],
        valid_player_ids: ['100'],
        rarity_weights: '1',
      },
    ],
  };

  const compactSession = bootPlayerChain({
    gameData: compactGame,
    allPlayers: [
      { Name: 'Lazy Player 2', player_id: 150 },
      { Name: 'VAR Hero', player_id: 9999 },
    ],
    varOverrides: [{ step_number: 1, player_name: 'VAR Hero', player_id: 9999 }],
    fetchImpl: async (url) => {
      fetchCount++;
      assert(
        String(url).includes('games/pools/pc_names_feedface1234.json?v=feedface1234'),
        `Unexpected lazy pool URL: ${url}`
      );
      if (shouldFailFetch) {
        return { ok: false, status: 503 };
      }
      return {
        ok: true,
        json: async () => ({ names: lazyPoolNames, rarity_weights: lazyPoolWeights }),
      };
    },
  });

  // Zero fetches during boot & gameplay (including VAR-overridden ID on compacted step)
  assert.strictEqual(fetchCount, 0, 'Must not fetch lazy name pool during initial boot');
  await compactSession.submit('VAR Hero', { Name: 'VAR Hero', player_id: 9999 });
  assert.strictEqual(fetchCount, 0, 'Must not fetch lazy name pool during active gameplay');

  compactSession.giveUp();
  assert.strictEqual(fetchCount, 0, 'Must not fetch lazy name pool while <details> is closed');

  const cPanels = compactSession.getStepPanels();
  assert.strictEqual(
    cPanels[0].summary.children[0].textContent,
    'Show all 121 valid footballers',
    'Summary count must reflect valid_players_count + VAR override without fetching names'
  );

  // First toggle fails offline -> graceful fallback message, retries on reopen
  cPanels[0].details.open = true;
  await cPanels[0].details._dispatch('toggle');
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(fetchCount, 1);
  assert(
    cPanels[0].content.children.some(
      (c) => c.tagName === 'P' && c.textContent.includes('Could not load')
    ),
    'Offline failure must display graceful fallback message'
  );

  // Close and reopen when online -> fetches once, renders 100 badges + Show more (21 remaining)
  shouldFailFetch = false;
  cPanels[0].details.open = false;
  await cPanels[0].details._dispatch('toggle');
  cPanels[0].details.open = true;
  await cPanels[0].details._dispatch('toggle');
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(fetchCount, 2, 'Reopening after error should retry fetch once');

  const cSpans = cPanels[0].content.children.filter((c) => c.tagName === 'SPAN');
  const cBtn = cPanels[0].content.children.find((c) => c.tagName === 'BUTTON');
  assert.strictEqual(cSpans.length, 100, 'First page of lazy pool must render 100 badges');
  assert.strictEqual(
    cSpans[0].children[0].textContent,
    '5',
    'Lazy pool pill must show rarity weight'
  );
  assert(cBtn && cBtn.textContent === 'Show more (21 remaining)', 'Must paginate 121 total names');

  // Close and reopen again -> cached, 0 extra fetches
  cPanels[0].details.open = false;
  await cPanels[0].details._dispatch('toggle');
  cPanels[0].details.open = true;
  await cPanels[0].details._dispatch('toggle');
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(fetchCount, 2, 'Cached lazy pool must not re-fetch on reopen');
  console.log(
    '✓ Compact delta-ID lazy name pool fetch, caching, offline fallback, and VAR override verified'
  );

  // ── Test 8: Reload persistence when canonical puzzle date lags live UTC by 1–3 days ──
  console.log('Test 8: Reload persistence restores completed board when canonical date lags UTC');
  const persistenceGame = {
    puzzle_num: 106, // Canonical UTC release date: 2026-09-11 + 105 days = 2026-12-25
    target_player: 'Michael Owen',
    target_nationality: 'England',
    target_position: 'Attack',
    total_steps: 2,
    steps: [
      {
        step_number: 1,
        club: 'Newcastle United',
        active_clubs: ['Newcastle United'],
        valid_players: ['Michael Owen', 'Alan Shearer'],
      },
      {
        step_number: 2,
        club: 'Real Madrid',
        active_clubs: ['Newcastle United', 'Real Madrid'],
        valid_players: ['Michael Owen'],
      },
    ],
  };

  // 8a. Canonical puzzle date (2026-12-25) lags live UTC (2026-12-27) by 2 days -> must restore
  const laggingSession = bootPlayerChain({
    gameData: persistenceGame,
    useRealStorage: true,
    fixedNow: '2026-12-27T12:00:00Z',
    initialStorage: {
      footy_v2_player_chain: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-12-25',
        lastPuzzleNum: 106,
        history: {
          106: {
            won: true,
            outcome: 'win',
            score: 2,
            maxScore: 2,
            date: '2026-12-25',
          },
        },
      },
    },
  });

  assert.strictEqual(
    laggingSession.getEl('fa-guess-panel').style.display,
    'none',
    'onAlreadyPlayed must hide #fa-guess-panel when stored canonical date lags live UTC'
  );
  const laggingModalCalls = laggingSession.getModalCalls();
  assert.strictEqual(
    laggingModalCalls.length,
    1,
    'onAlreadyPlayed must open the result modal when stored canonical date lags live UTC'
  );
  assert.strictEqual(laggingModalCalls[0].won, true);

  // 8b. Companion case: FootyStorage.getPuzzleResult still rejects stale unrelated puzzle dates
  const staleSession = bootPlayerChain({
    gameData: persistenceGame,
    useRealStorage: true,
    fixedNow: '2026-12-27T12:00:00Z',
    initialStorage: {
      footy_v2_player_chain: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-11-01',
        lastPuzzleNum: 106,
        history: {
          106: {
            won: true,
            outcome: 'win',
            score: 2,
            maxScore: 2,
            date: '2026-11-01',
          },
        },
      },
    },
  });

  const staleStore = new staleSession.FootyUI.FootyStorage('player_chain');
  assert.strictEqual(
    staleStore.getPuzzleResult(106, false),
    null,
    'FootyStorage.getPuzzleResult must reject stale results from unrelated puzzle dates'
  );
  assert.notStrictEqual(
    staleSession.getEl('fa-guess-panel').style.display,
    'none',
    'Stale unrelated puzzle date must not hide #fa-guess-panel'
  );
  assert.strictEqual(
    staleSession.getModalCalls().length,
    0,
    'Stale unrelated puzzle date must not open the result modal'
  );
  console.log('✓ Reload persistence with lagging canonical date and stale-date rejection verified');

  console.log('\n✅ ALL PLAYER CHAIN END-GAME SUMMARY TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
