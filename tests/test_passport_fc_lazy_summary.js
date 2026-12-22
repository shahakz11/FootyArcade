'use strict';

/**
 * Zero-dependency regression test for Passport FC endgame summary lazy <details>
 * pill rendering, O(1) createRarityLookup weight resolution with deduplication,
 * and single-pass WeakMap benchmark memoization.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const footyUiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const engineKitCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const passportFcCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'passport_fc.js'), 'utf8');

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
        } else if (force) classes.add(c);
        else classes.delete(c);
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

function bootPassportFc(gameData) {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement(id);
    return elements[id];
  };
  let fragmentCount = 0;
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
        pathname: '/games/passport_fc.html',
        href: 'http://localhost:3000/games/passport_fc.html',
      },
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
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
    ALL_PLAYERS: [],
    DAILY_PASSPORT_GAME: gameData,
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
        isSpanish: () => false,
        tr: (k, fb) => (fb !== undefined && fb !== null ? fb : k),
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

  let giveUpConfirm = null;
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
    this.getSelected = () => null;
    this.clearSelection = () => {};
    this.resolveMatch = async () => null;
    this.getTopMatch = () => null;
    this.hasFetchError = () => false;
  };
  FootyUI.FootyLives = function (_opts) {
    this.get = () => lives;
    this.set = (n) => {
      lives = n;
    };
    this.add = (n) => {
      lives += n;
    };
    this.lose = (n) => {
      lives -= n;
    };
  };
  FootyUI.FootyWrongGuesses = function () {
    this.add = () => {};
    this.has = () => false;
    this.getAll = () => [];
    this.restore = () => {};
  };
  FootyUI.FootyModal = function () {
    this.show = () => {};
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
  FootyUI.showFeedback = () => {};
  FootyUI.toast = () => {};
  FootyUI.reportCatalogError = () => {};
  FootyUI.trackGuess = () => {};
  FootyUI.trackHint = () => {};
  FootyUI.trackSkip = () => {};
  FootyUI.trackGiveUp = () => {};
  FootyUI.initGameNote = () => {};
  FootyUI.buildBackInTimeLinks = () => [];
  FootyUI.syncPuzzleOverrides = () => {};

  vm.runInContext(passportFcCode, sandbox);

  function getBreakdownPanels() {
    const container = getEl('summary-breakdown-container');
    return container.children.map((card) => {
      const detailsWrap = card.children.find((c) =>
        c.children.some((ch) => ch.tagName === 'DETAILS')
      );
      const details = detailsWrap.children.find((c) => c.tagName === 'DETAILS');
      const poolList = details.children.find((c) => c.tagName === 'DIV');
      return { card, details, poolList };
    });
  }

  return {
    FootyEngineKit: sandbox.FootyEngineKit,
    giveUp: () => giveUpConfirm(),
    getBreakdownPanels,
    getFragmentCount: () => fragmentCount,
  };
}

async function runTests() {
  // Include accent duplicates so dedupeCanonicalNames drops entries and shifts indices
  const validPlayers0 = [
    'Naldo',
    'naldo', // duplicate dropped by dedupeCanonicalNames
    'Fabinho',
    'bolivar',
    'Bolívar', // accent variant replaces lowercase duplicate, shifting indices after it
    'Matheus Carvalho',
  ];

  const gameData = {
    puzzle_num: 301,
    club: 'AS Monaco',
    rarity_buckets: [5, 10, 15, 25, 35, 50, 65, 75, 85, 95],
    steps: [
      {
        nationality: 'Brazil',
        difficulty: 'Easy',
        pool_size: 4,
        valid_players: validPlayers0,
        rarity_weights: '887592', // Naldo=85, naldo=85, Fabinho=75, Bolivar=50, Bolívar=95, Matheus Carvalho=15
      },
      {
        nationality: 'Croatia',
        difficulty: 'Medium',
        pool_size: 2,
        valid_players: ['Mario Pašalić', 'Nikola Pokrivac'],
        rarity_weights: '75',
      },
    ],
  };

  const session = bootPassportFc(gameData);
  const step0Benchmarks = [];
  const origGetBenchmarks = session.FootyEngineKit.getSlotRarityBenchmarks;
  session.FootyEngineKit.getSlotRarityBenchmarks = (...args) => {
    const res = origGetBenchmarks(...args);
    if (args[0] === validPlayers0) step0Benchmarks.push(res);
    return res;
  };

  session.giveUp();

  const panels = session.getBreakdownPanels();
  assert.strictEqual(panels.length, 2, 'Expected 2 step breakdown cards');

  // 1. Collapsed <details> must create 0 pill DOM nodes during endGame()
  for (const [idx, panel] of panels.entries()) {
    assert.strictEqual(
      panel.poolList.children.length,
      0,
      `Step ${idx} collapsed <details> must have 0 pill nodes until opened`
    );
  }

  // 2. WeakMap memoization: repeat getSlotRarityBenchmarks calls for step 0 return identical cached object
  assert.ok(
    step0Benchmarks.length >= 2,
    `Expected >= 2 getSlotRarityBenchmarks calls during endGame(), got ${step0Benchmarks.length}`
  );
  for (let i = 1; i < step0Benchmarks.length; i++) {
    assert.strictEqual(
      step0Benchmarks[i],
      step0Benchmarks[0],
      'Repeat getSlotRarityBenchmarks calls must return the same memoized object'
    );
  }

  // 3. Spy on lookupPlayerRarityWeight to ensure toggle uses createRarityLookup (0 linear calls)
  let linearLookupCalls = 0;
  const origLookup = session.FootyEngineKit.lookupPlayerRarityWeight;
  session.FootyEngineKit.lookupPlayerRarityWeight = (...args) => {
    linearLookupCalls++;
    return origLookup(...args);
  };

  const fragsBefore = session.getFragmentCount();
  panels[0].details.open = true;
  await panels[0].details._dispatch('toggle');

  assert.ok(
    session.getFragmentCount() > fragsBefore,
    'Opening <details> must batch pill insertion via DocumentFragment'
  );
  assert.strictEqual(
    linearLookupCalls,
    0,
    `Expected 0 lookupPlayerRarityWeight calls on toggle, got ${linearLookupCalls}`
  );

  // Verify deduplicated pills and exact weights even after index shift
  const pills = panels[0].poolList.children;
  assert.strictEqual(pills.length, 4, 'Expected 4 deduplicated pills for step 0');
  const weightsByName = new Map(
    pills.map((pill) => [pill.textContent, pill.children[0] && pill.children[0].textContent])
  );
  assert.strictEqual(weightsByName.get('Naldo'), '85');
  assert.strictEqual(weightsByName.get('Fabinho'), '75');
  assert.strictEqual(weightsByName.get('Bolívar'), '95');
  assert.strictEqual(weightsByName.get('Matheus Carvalho'), '15');

  // 4. Close and reopen must not duplicate pills
  panels[0].details.open = false;
  await panels[0].details._dispatch('toggle');
  panels[0].details.open = true;
  await panels[0].details._dispatch('toggle');
  assert.strictEqual(
    panels[0].poolList.children.length,
    4,
    'Closing and reopening <details> must not duplicate pills'
  );

  console.log('test_passport_fc_lazy_summary.js: all checks passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
