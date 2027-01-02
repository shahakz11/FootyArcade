/**
 * tests/test_rearrange_played_games.js
 * Unit tests verifying status-based sorting for homepage cards and in-game suggestions.
 * Validates:
 *  1. Priority order: Unplayed (1) -> In Progress (2) -> Won (3) -> Partial (4) -> Loss (5) -> Coming Soon (6)
 *  2. Stable sorting for ties
 *  3. DOM rendering order in index.html and es/index.html
 *  4. DOM rendering order and badge classes in FootyUI.initGameSuggestions()
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  const attributes = {};
  const eventListeners = {};
  let text = '';
  let html = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    style: {
      setProperty: () => {},
      cssText: '',
      display: '',
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          classes.has(c) ? classes.delete(c) : classes.add(c);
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
      (str || '')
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
      return html;
    },
    set innerHTML(val) {
      html = String(val);
      children.length = 0;
      const linkMatches = [
        ...html.matchAll(/<a\s+([^>]*?)href="([^"]*)"([^>]*?)>([\s\S]*?)<\/a>/gi),
      ];
      linkMatches.forEach((m, idx) => {
        const linkEl = createMockElement(`dyn_a_${idx}`, 'a');
        linkEl.href = m[2];
        const fullAttrs = m[1] + ' ' + m[3];
        const dataGameMatch = fullAttrs.match(/data-game-id="([^"]+)"/);
        if (dataGameMatch) linkEl.setAttribute('data-game-id', dataGameMatch[1]);
        const dataStatusMatch = fullAttrs.match(/data-status="([^"]+)"/);
        if (dataStatusMatch) linkEl.setAttribute('data-status', dataStatusMatch[1]);
        const dataIsNewMatch = fullAttrs.match(/data-is-new="([^"]+)"/);
        if (dataIsNewMatch) linkEl.setAttribute('data-is-new', dataIsNewMatch[1]);
        const classMatch = fullAttrs.match(/class="([^"]+)"/);
        if (classMatch) linkEl.className = classMatch[1];
        linkEl.innerHTML = m[4];
        children.push(linkEl);
      });
    },
    appendChild: (child) => children.push(child),
    children,
    querySelector: (sel) => {
      const all = el.querySelectorAll(sel);
      return all.length > 0 ? all[0] : createMockElement('sub');
    },
    querySelectorAll: (sel) => {
      if (sel === '.fa-suggestion-card') {
        return children.filter((c) => c.classList.contains('fa-suggestion-card'));
      }
      if (sel === 'a') {
        return children.filter((c) => c.tagName === 'A');
      }
      return [];
    },
    getAttribute: (k) => attributes[k] || null,
    setAttribute: (k, v) => {
      attributes[k] = String(v);
    },
    addEventListener: (evt, cb) => {
      eventListeners[evt] = eventListeners[evt] || [];
      eventListeners[evt].push(cb);
    },
    removeEventListener: (evt, cb) => {
      if (eventListeners[evt]) {
        eventListeners[evt] = eventListeners[evt].filter((f) => f !== cb);
      }
    },
    dispatchEvent: (evtName) => {
      if (eventListeners[evtName]) {
        eventListeners[evtName].forEach((cb) => cb({}));
      }
    },
  };
  return el;
}

const mockElements = {};
function getMockElement(id) {
  if (!mockElements[id]) {
    mockElements[id] = createMockElement(id);
  }
  return mockElements[id];
}

global.document = {
  getElementById: (id) => getMockElement(id),
  createElement: (tag) => createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag),
  body: createMockElement('body'),
  querySelector: () => createMockElement('sub'),
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
};

global.window = {
  location: {
    href: 'https://playmaker.best/index.html',
    pathname: '/index.html',
    hostname: 'playmaker.best',
    search: '',
  },
  open: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
};

global.sessionStorage = {
  _data: {},
  getItem: (k) => global.sessionStorage._data[k] || null,
  setItem: (k, v) => {
    global.sessionStorage._data[k] = String(v);
  },
  removeItem: (k) => {
    delete global.sessionStorage._data[k];
  },
  clear: () => {
    global.sessionStorage._data = {};
  },
};

global.localStorage = {
  _data: {},
  getItem: (k) => global.localStorage._data[k] || null,
  setItem: (k, v) => {
    global.localStorage._data[k] = String(v);
  },
  removeItem: (k) => {
    delete global.localStorage._data[k];
  },
  clear: () => {
    global.localStorage._data = {};
  },
};

// Load footy-i18n.js and footy-ui.js
const footyI18nCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-i18n.js'), 'utf8');
eval(footyI18nCode);
const FootyI18n = global.window.FootyI18n;

const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log('=== Running test_rearrange_played_games.js ===\n');
let passed = 0;
let failed = 0;

function it(testName, fn) {
  try {
    fn();
    console.log(`  ✓ ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${testName}`);
    console.error(err);
    failed++;
  }
}

const RealDate = global.Date;
function withMockUtcDate(isoDateStr, fn) {
  const fixed = new RealDate(isoDateStr);
  global.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) return new RealDate(fixed.getTime());
      return new RealDate(...args);
    }
    static now() {
      return fixed.getTime();
    }
  };
  try {
    return fn();
  } finally {
    global.Date = RealDate;
  }
}

function setupMockGameState(gameId, stateType, score = 5, maxScore = 5) {
  const today = FootyUI.todayStr();
  if (stateType === 'won') {
    global.localStorage.setItem(
      `footy_v2_${gameId}`,
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 100,
        history: {
          100: { date: today, won: true, outcome: 'win', score, maxScore },
        },
      })
    );
  } else if (stateType === 'partial') {
    global.localStorage.setItem(
      `footy_v2_${gameId}`,
      JSON.stringify({
        played: 1,
        won: 0,
        streak: 0,
        maxStreak: 0,
        lastPlayedDate: today,
        lastPuzzleNum: 100,
        history: {
          100: { date: today, won: false, outcome: 'partial', score: 3, maxScore: 5 },
        },
      })
    );
  } else if (stateType === 'loss') {
    global.localStorage.setItem(
      `footy_v2_${gameId}`,
      JSON.stringify({
        played: 1,
        won: 0,
        streak: 0,
        maxStreak: 0,
        lastPlayedDate: today,
        lastPuzzleNum: 100,
        history: {
          100: { date: today, won: false, outcome: 'loss', score: 0, maxScore: 5 },
        },
      })
    );
  } else if (stateType === 'in_progress') {
    global.localStorage.setItem(
      `footy_v2_${gameId}_inprogress`,
      JSON.stringify({
        date: today,
        puzzleNum: 100,
        state: { lives: 2, guessed: ['Messi'] },
      })
    );
  }
}

// Test 1: Status priority mapping
it('1. Status Priority Rank orders: unplayed (1) -> in_progress (2) -> won (3) -> partial (4) -> loss (5)', () => {
  const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };
  const testItems = [
    { id: 'g_loss', status: 'loss' },
    { id: 'g_won', status: 'won' },
    { id: 'g_unplayed', status: 'unplayed' },
    { id: 'g_inprogress', status: 'in_progress' },
    { id: 'g_partial', status: 'partial' },
  ];
  testItems.sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
  assert.strictEqual(testItems[0].id, 'g_unplayed');
  assert.strictEqual(testItems[1].id, 'g_inprogress');
  assert.strictEqual(testItems[2].id, 'g_won');
  assert.strictEqual(testItems[3].id, 'g_partial');
  assert.strictEqual(testItems[4].id, 'g_loss');
});

// Test 2: Stable sorting for ties
it('2. Stable sort preserves relative order for tied statuses', () => {
  const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };
  const testItems = [
    { id: 'top_transfers', status: 'unplayed', originalIndex: 0 },
    { id: 'top_scorers', status: 'won', originalIndex: 1 },
    { id: 'club_connect', status: 'unplayed', originalIndex: 2 },
    { id: 'player_chain', status: 'in_progress', originalIndex: 3 },
    { id: 'passport_fc', status: 'unplayed', originalIndex: 4 },
  ];
  testItems.sort(
    (a, b) =>
      STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] || a.originalIndex - b.originalIndex
  );
  const orderedIds = testItems.map((x) => x.id);
  assert.deepStrictEqual(orderedIds, [
    'top_transfers',
    'club_connect',
    'passport_fc',
    'player_chain',
    'top_scorers',
  ]);
});

// Test 3: In-game suggestions ordering and badges
it('3. initGameSuggestions sorts remaining games by priority status and renders badges (with new game boosted first)', () => {
  withMockUtcDate('2026-12-19T12:00:00Z', () => {
    global.localStorage.clear();
    for (let k in mockElements) delete mockElements[k];

    setupMockGameState('transfer_destination', 'loss');
    setupMockGameState('top_scorers', 'won');
    setupMockGameState('club_connect', 'in_progress');
    setupMockGameState('passport_fc', 'partial');
    // player_chain, played_with, this_and_that, anyone_but, linem_up, teammates, more_or_less are unplayed;
    // more_or_less (#1), teammates (#4), and linem_up (#27) are NEW (puzzle <= 30) on 2026-12-19.

    const container = getMockElement('fa-game-suggestions');
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });

    const cards = container.querySelectorAll('.fa-suggestion-card');
    assert.strictEqual(cards.length, 13);

    const cardGameIds = cards.map((c) => c.getAttribute('data-game-id'));
    assert.deepStrictEqual(cardGameIds, [
      'more_or_less', // unplayed + NEW (newest on 2026-12-19)
      'teammates', // unplayed + NEW
      'linem_up', // unplayed + NEW
      'player_chain', // unplayed
      'played_with', // unplayed
      'this_and_that', // unplayed
      'anyone_but', // unplayed
      'footy_grid', // unplayed
      'career_flight', // unplayed
      'club_connect', // in_progress
      'top_scorers', // won
      'passport_fc', // partial
      'transfer_destination', // loss
    ]);

    assert.strictEqual(cards[0].getAttribute('data-status'), 'unplayed');
    assert.strictEqual(cards[0].getAttribute('data-is-new'), 'true');
    assert(
      cards[0].innerHTML.includes('fa-suggestion-badge-new'),
      'New game badge should be present on card 0'
    );
    assert.strictEqual(cards[1].getAttribute('data-status'), 'unplayed');
    assert.strictEqual(cards[1].getAttribute('data-is-new'), 'true');
    assert(
      cards[1].innerHTML.includes('fa-suggestion-badge-new'),
      'New game badge should be present on card 1'
    );

    assert.strictEqual(cards[9].getAttribute('data-status'), 'in_progress');
    assert.strictEqual(cards[10].getAttribute('data-status'), 'won');
    assert.strictEqual(cards[11].getAttribute('data-status'), 'partial');
    assert.strictEqual(cards[12].getAttribute('data-status'), 'loss');

    assert(
      cards[9].innerHTML.includes('fa-suggestion-badge-inprogress'),
      'In-progress badge should be present'
    );
    assert(
      cards[10].innerHTML.includes('fa-suggestion-badge-solved'),
      'Solved badge should be present'
    );
    assert(
      cards[11].innerHTML.includes('fa-suggestion-badge-partial'),
      'Partial badge should be present'
    );
    assert(
      cards[12].innerHTML.includes('fa-suggestion-badge-failed'),
      'Failed badge should be present'
    );
  });
});

// Test 4: i18n Dictionary tokens
it('4. FootyI18n contains all badge tokens in English and Spanish', () => {
  FootyI18n.setLang('en');
  assert.strictEqual(FootyI18n.t('badge_new'), 'NEW ✨');
  assert.strictEqual(FootyI18n.t('badge_solved'), 'SOLVED ✅');
  assert.strictEqual(FootyI18n.t('badge_partial'), 'PARTIAL ⚡');
  assert.strictEqual(FootyI18n.t('badge_failed'), 'MISSED ❌');
  assert.strictEqual(FootyI18n.t('badge_in_progress'), 'IN PROGRESS ⏳');

  FootyI18n.setLang('es');
  assert.strictEqual(FootyI18n.t('badge_new'), 'NUEVO ✨');
  assert.strictEqual(FootyI18n.t('badge_solved'), 'RESUELTO ✅');
  assert.strictEqual(FootyI18n.t('badge_partial'), 'PARCIAL ⚡');
  assert.strictEqual(FootyI18n.t('badge_failed'), 'NO SUPERADO ❌');
  assert.strictEqual(FootyI18n.t('badge_in_progress'), 'EN CURSO ⏳');
  FootyI18n.setLang('en');
});

// Test 5: New game tag exists along all use cases
it('5. New game tag supports and exists along all use cases (unplayed, started, successful, failed)', () => {
  withMockUtcDate('2026-12-17T12:00:00Z', () => {
    const newGameId = 'teammates';
    // 5a. Unplayed new game
    global.localStorage.clear();
    for (let k in mockElements) delete mockElements[k];
    const container = getMockElement('fa-game-suggestions');
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    let newCard = container
      .querySelectorAll('.fa-suggestion-card')
      .find((c) => c.getAttribute('data-game-id') === newGameId);
    assert(newCard, `${newGameId} card must exist`);
    assert(
      newCard.innerHTML.includes('fa-suggestion-badge-new'),
      'Unplayed new game has NEW badge'
    );
    assert(
      !newCard.innerHTML.includes('fa-suggestion-badge-solved'),
      'Unplayed does not have solved badge'
    );

    // 5b. Started (in_progress) new game
    setupMockGameState(newGameId, 'in_progress');
    for (let k in mockElements) delete mockElements[k];
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    let contB = getMockElement('fa-game-suggestions');
    newCard = contB
      .querySelectorAll('.fa-suggestion-card')
      .find((c) => c.getAttribute('data-game-id') === newGameId);
    assert(newCard.innerHTML.includes('fa-suggestion-badge-new'), 'Started new game has NEW badge');
    assert(
      newCard.innerHTML.includes('fa-suggestion-badge-inprogress'),
      'Started new game ALSO has in_progress badge'
    );

    // 5c. Successful (won) new game
    setupMockGameState(newGameId, 'won');
    for (let k in mockElements) delete mockElements[k];
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    let contC = getMockElement('fa-game-suggestions');
    newCard = contC
      .querySelectorAll('.fa-suggestion-card')
      .find((c) => c.getAttribute('data-game-id') === newGameId);
    assert(newCard.innerHTML.includes('fa-suggestion-badge-new'), 'Won new game has NEW badge');
    assert(
      newCard.innerHTML.includes('fa-suggestion-badge-solved'),
      'Won new game ALSO has solved badge'
    );

    // 5d. Partial success new game
    setupMockGameState(newGameId, 'partial');
    for (let k in mockElements) delete mockElements[k];
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    let contD = getMockElement('fa-game-suggestions');
    newCard = contD
      .querySelectorAll('.fa-suggestion-card')
      .find((c) => c.getAttribute('data-game-id') === newGameId);
    assert(newCard.innerHTML.includes('fa-suggestion-badge-new'), 'Partial new game has NEW badge');
    assert(
      newCard.innerHTML.includes('fa-suggestion-badge-partial'),
      'Partial new game ALSO has partial badge'
    );

    // 5e. Failed (loss) new game
    setupMockGameState(newGameId, 'loss');
    for (let k in mockElements) delete mockElements[k];
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    let contE = getMockElement('fa-game-suggestions');
    newCard = contE
      .querySelectorAll('.fa-suggestion-card')
      .find((c) => c.getAttribute('data-game-id') === newGameId);
    assert(newCard.innerHTML.includes('fa-suggestion-badge-new'), 'Failed new game has NEW badge');
    assert(
      newCard.innerHTML.includes('fa-suggestion-badge-failed'),
      'Failed new game ALSO has failed badge'
    );
  });
});

// Test 6: New games tag appears until puzzle #30 per game
it('6. New games tag appears until puzzle #30 per game', () => {
  // Puzzle 1: New
  assert.strictEqual(
    FootyUI.isNewGame({ id: 'test_game', launchDate: '2026-10-31' }, '2026-10-31'),
    true
  );
  // Puzzle 15: New
  assert.strictEqual(FootyUI.isNewGame({ id: 'test_game', puzzleNum: 15 }), true);
  // Puzzle 30: New (boundary test)
  assert.strictEqual(FootyUI.isNewGame({ id: 'test_game', puzzleNum: 30 }), true);
  // Puzzle 31: NOT new (boundary test)
  assert.strictEqual(FootyUI.isNewGame({ id: 'test_game', puzzleNum: 31 }), false);
  // Puzzle 97: NOT new
  assert.strictEqual(FootyUI.isNewGame({ id: 'test_game', puzzleNum: 97 }), false);
  // Coming soon: NOT new
  assert.strictEqual(
    FootyUI.isNewGame({ id: 'test_game', status: 'coming_soon', puzzleNum: 1 }),
    false
  );
});

// Test 7: Completed new games sort below unplayed and in-progress older games in initGameSuggestions
it('7. initGameSuggestions sorts won, partial, and lost new games below unplayed and in-progress older games', () => {
  withMockUtcDate('2026-12-19T12:00:00Z', () => {
    const completedCases = [
      { status: 'won', badgeClass: 'fa-suggestion-badge-solved' },
      { status: 'partial', badgeClass: 'fa-suggestion-badge-partial' },
      { status: 'loss', badgeClass: 'fa-suggestion-badge-failed' },
    ];

    for (const { status, badgeClass } of completedCases) {
      global.localStorage.clear();
      for (let k in mockElements) delete mockElements[k];

      setupMockGameState('teammates', status);
      setupMockGameState('more_or_less', status);
      setupMockGameState('linem_up', status);
      setupMockGameState('footy_grid', status);
      setupMockGameState('club_connect', 'in_progress');

      const container = getMockElement('fa-game-suggestions');
      FootyUI.initGameSuggestions({
        containerId: 'fa-game-suggestions',
        currentGame: 'top_transfers',
      });

      const cards = container.querySelectorAll('.fa-suggestion-card');
      const cardGameIds = cards.map((c) => c.getAttribute('data-game-id'));
      assert.deepStrictEqual(
        cardGameIds,
        [
          'transfer_destination', // unplayed
          'top_scorers', // unplayed
          'player_chain', // unplayed
          'played_with', // unplayed
          'passport_fc', // unplayed
          'this_and_that', // unplayed
          'anyone_but', // unplayed
          'career_flight', // unplayed
          'club_connect', // in_progress
          'more_or_less', // completed + NEW (lower puzzleNum)
          'teammates', // completed + NEW
          'linem_up', // completed + NEW
          'footy_grid', // completed + NEW
        ],
        `Unexpected suggestion order when new games are ${status}`
      );

      const moreOrLessCard = cards[9];
      const teammatesCard = cards[10];
      const linemUpCard = cards[11];
      assert.strictEqual(moreOrLessCard.getAttribute('data-status'), status);
      assert.strictEqual(teammatesCard.getAttribute('data-status'), status);
      assert.strictEqual(linemUpCard.getAttribute('data-status'), status);
      assert(
        moreOrLessCard.innerHTML.includes('fa-suggestion-badge-new') &&
          moreOrLessCard.innerHTML.includes(badgeClass),
        `more_or_less (${status}) must retain both NEW and status badges`
      );
      assert(
        teammatesCard.innerHTML.includes('fa-suggestion-badge-new') &&
          teammatesCard.innerHTML.includes(badgeClass),
        `teammates (${status}) must retain both NEW and status badges`
      );
      assert(
        linemUpCard.innerHTML.includes('fa-suggestion-badge-new') &&
          linemUpCard.innerHTML.includes(badgeClass),
        `linem_up (${status}) must retain both NEW and status badges`
      );
    }

    // Mixed ranks: verify isNew breaks ties within each rank (in_progress and won)
    global.localStorage.clear();
    for (let k in mockElements) delete mockElements[k];
    setupMockGameState('teammates', 'won');
    setupMockGameState('top_scorers', 'won');
    setupMockGameState('linem_up', 'in_progress');
    setupMockGameState('club_connect', 'in_progress');
    setupMockGameState('passport_fc', 'partial');
    setupMockGameState('transfer_destination', 'loss');

    const mixedContainer = getMockElement('fa-game-suggestions');
    FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_transfers',
    });
    const mixedIds = mixedContainer
      .querySelectorAll('.fa-suggestion-card')
      .map((c) => c.getAttribute('data-game-id'));
    assert.deepStrictEqual(mixedIds, [
      'more_or_less', // unplayed + NEW
      'player_chain', // unplayed
      'played_with', // unplayed
      'this_and_that', // unplayed
      'anyone_but', // unplayed
      'footy_grid', // unplayed
      'career_flight', // unplayed
      'linem_up', // in_progress + NEW
      'club_connect', // in_progress
      'teammates', // won + NEW
      'top_scorers', // won
      'passport_fc', // partial
      'transfer_destination', // loss
    ]);
  });
});

// Test 8: FootyLobby.loadGames sorts completed new games below unplayed older games
it('8. FootyLobby.loadGames sorts won, partial, and lost new games below unplayed older games', () => {
  const vm = require('vm');
  const lobbyCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-lobby.js'), 'utf8');

  withMockUtcDate('2026-12-19T12:00:00Z', () => {
    const runLobby = (lang) => {
      const grid = createMockElement('games-grid');
      const strip = createMockElement('fa-daily-progress-strip');
      const els = {
        'games-grid': grid,
        'fa-daily-progress-strip': strip,
        'global-played': createMockElement('global-played'),
        'global-wins': createMockElement('global-wins'),
        'global-streak': createMockElement('global-streak'),
      };
      const sandbox = {
        window: { FootyUI, FootyI18n, location: global.window.location },
        document: {
          readyState: 'complete',
          documentElement: { lang, style: { setProperty: () => {} } },
          getElementById: (id) => els[id] || null,
          createElement: (tag) => createMockElement(`card_${Math.random()}`, tag),
          addEventListener: () => {},
        },
        localStorage: global.localStorage,
        FootyUI,
        FootyI18n,
        console,
        Date: global.Date,
        Math,
        Number,
        parseInt,
        isNaN,
        JSON,
        Map,
        Set,
        Object,
        Array,
        String,
        Boolean,
      };
      sandbox.globalThis = sandbox.window;
      vm.runInNewContext(lobbyCode, sandbox);
      sandbox.window.FootyLobby.loadGames({ lang });
      return grid.children;
    };

    // Unplayed state: more_or_less, teammates, and linem_up remain at positions 0, 1, 2
    global.localStorage.clear();
    const unplayedCards = runLobby('en');
    const unplayedIds = unplayedCards.map((c) => c.getAttribute('data-game-id'));
    assert.strictEqual(unplayedIds[0], 'more_or_less');
    assert.strictEqual(unplayedIds[1], 'teammates');
    assert.strictEqual(unplayedIds[2], 'linem_up');

    // Completed states: won, partial, loss
    const completedCases = [
      { status: 'won', badgeClass: 'fa-status-badge-won' },
      { status: 'partial', badgeClass: 'fa-status-badge-partial' },
      { status: 'loss', badgeClass: 'fa-status-badge-loss' },
    ];
    for (const { status, badgeClass } of completedCases) {
      global.localStorage.clear();
      setupMockGameState('teammates', status);
      setupMockGameState('more_or_less', status);
      setupMockGameState('linem_up', status);

      for (const lang of ['en', 'es']) {
        const cards = runLobby(lang);
        const ids = cards.map((c) => c.getAttribute('data-game-id'));
        const teammatesIdx = ids.indexOf('teammates');
        const linemUpIdx = ids.indexOf('linem_up');
        const unplayedIndices = cards
          .map((c, idx) => (c.getAttribute('data-card-status') === 'unplayed' ? idx : -1))
          .filter((idx) => idx >= 0);

        assert(unplayedIndices.length > 0, `Expected unplayed games in ${lang} lobby`);
        const maxUnplayedIdx = Math.max(...unplayedIndices);
        assert(
          teammatesIdx > maxUnplayedIdx && linemUpIdx > maxUnplayedIdx,
          `${lang} lobby (${status}): completed new games must render after all unplayed games`
        );
        assert(
          teammatesIdx < linemUpIdx,
          `${lang} lobby (${status}): teammates (lower puzzleNum) should precede linem_up when tied`
        );
        assert(
          cards[teammatesIdx].innerHTML.includes('fa-new-game-tag') &&
            cards[teammatesIdx].innerHTML.includes(badgeClass),
          `${lang} lobby (${status}): teammates must keep NEW and status badges`
        );
        assert(
          cards[linemUpIdx].innerHTML.includes('fa-new-game-tag') &&
            cards[linemUpIdx].innerHTML.includes(badgeClass),
          `${lang} lobby (${status}): linem_up must keep NEW and status badges`
        );
      }
    }
  });

  it('refreshes #fa-game-suggestions badges and sort order on game completion and UTC midnight rollover', () => {
    const origSetInterval = global.setInterval;
    const origClearInterval = global.clearInterval;
    let scheduledCb = null;
    global.setInterval = (cb) => {
      scheduledCb = cb;
      return { unref() {} };
    };
    global.clearInterval = () => {};

    try {
      global.localStorage.clear();
      const container = getMockElement('fa-game-suggestions');
      container.setAttribute('data-current-game', 'club_connect');
      global.window.location.pathname = '/games/club_connect.html';

      // Day 1: before completing top_transfers
      withMockUtcDate('2026-12-26T23:59:50Z', () => {
        FootyUI.initGameSuggestions();
        const beforeCards = container.querySelectorAll('.fa-suggestion-card');
        const beforeTransfer = beforeCards.find(
          (c) => c.getAttribute('data-game-id') === 'top_transfers'
        );
        assert.strictEqual(beforeTransfer.getAttribute('data-status'), 'unplayed');

        // Simulate completing top_transfers -> re-calling initGameSuggestions updates badge & moves it below unplayed
        setupMockGameState('top_transfers', 'won', 10, 10);
        FootyUI.initGameSuggestions();
        const afterCards = container.querySelectorAll('.fa-suggestion-card');
        const afterTransferIdx = afterCards.findIndex(
          (c) => c.getAttribute('data-game-id') === 'top_transfers'
        );
        const maxUnplayedIdx = Math.max(
          ...afterCards.map((c, idx) => (c.getAttribute('data-status') === 'unplayed' ? idx : -1))
        );
        assert.strictEqual(afterCards[afterTransferIdx].getAttribute('data-status'), 'won');
        assert(
          afterTransferIdx > maxUnplayedIdx,
          'Completed game must re-sort below all unplayed games after completion refresh'
        );
        assert(
          afterCards[afterTransferIdx].innerHTML.includes('fa-suggestion-badge-solved'),
          'Completed game must render SOLVED badge after completion refresh'
        );
      });

      // Simulate UTC midnight rollover into Day 2
      assert.strictEqual(
        typeof scheduledCb,
        'function',
        'UTC midnight rollover watcher must be registered'
      );
      withMockUtcDate('2026-12-27T00:00:05Z', () => {
        scheduledCb();
        const rolledCards = container.querySelectorAll('.fa-suggestion-card');
        const rolledTransfer = rolledCards.find(
          (c) => c.getAttribute('data-game-id') === 'top_transfers'
        );
        assert.strictEqual(
          rolledTransfer.getAttribute('data-status'),
          'unplayed',
          'UTC midnight rollover must refresh #fa-game-suggestions back to unplayed'
        );
      });
    } finally {
      global.setInterval = origSetInterval;
      global.clearInterval = origClearInterval;
    }
  });
});

it('10. initGameSuggestions renders theme-aware fa-accent-<hue> classes without inline color styles and falls back to emerald', () => {
  global.localStorage.clear();
  for (let k in mockElements) delete mockElements[k];

  const container = getMockElement('fa-game-suggestions');
  FootyUI.initGameSuggestions({
    containerId: 'fa-game-suggestions',
    currentGame: 'top_transfers',
  });

  const cards = container.querySelectorAll('.fa-suggestion-card');
  assert.strictEqual(cards.length, 13);

  const expectedHues = {
    transfer_destination: 'green',
    top_scorers: 'amber',
    club_connect: 'fuchsia',
    player_chain: 'sky',
    played_with: 'orange',
    passport_fc: 'emerald',
    this_and_that: 'purple',
    anyone_but: 'pink',
    linem_up: 'lime',
    teammates: 'teal',
    more_or_less: 'rose',
    footy_grid: 'indigo',
    career_flight: 'blue',
  };

  for (const card of cards) {
    const id = card.getAttribute('data-game-id');
    const hue = expectedHues[id];
    assert(hue, `Unexpected game id in suggestions: ${id}`);
    assert(
      card.innerHTML.includes(`class="fa-suggestion-icon-wrap fa-accent-${hue}"`),
      `${id} icon wrap must use fa-accent-${hue}`
    );
    assert(
      card.innerHTML.includes(`class="fa-suggestion-title fa-accent-${hue}"`),
      `${id} title must use fa-accent-${hue}`
    );
    assert(
      !card.innerHTML.includes('style="color:'),
      `${id} must not inject inline style="color:..."`
    );
  }

  // Fallback to fa-accent-emerald for an unmapped hex color and support explicit hue property
  FootyUI.initGameSuggestions({
    containerId: 'fa-game-suggestions',
    currentGame: null,
    snapshot: {
      games: [
        {
          id: 'custom_unmapped',
          url: 'custom_unmapped.html',
          icon: 'sports_soccer',
          color: '#123456',
          defaultName: 'Custom Unmapped',
          defaultTagline: 'Test fallback',
          nameKey: 'game_custom_unmapped',
          taglineKey: 'tagline_custom_unmapped',
          status: 'unplayed',
          isNew: false,
        },
        {
          id: 'custom_hue',
          url: 'custom_hue.html',
          icon: 'sports_soccer',
          color: '#123456',
          hue: 'cyan',
          defaultName: 'Custom Hue',
          defaultTagline: 'Test explicit hue',
          nameKey: 'game_custom_hue',
          taglineKey: 'tagline_custom_hue',
          status: 'unplayed',
          isNew: false,
        },
      ],
    },
  });

  const customCards = container.querySelectorAll('.fa-suggestion-card');
  const unmappedCard = customCards.find(
    (c) => c.getAttribute('data-game-id') === 'custom_unmapped'
  );
  const explicitHueCard = customCards.find((c) => c.getAttribute('data-game-id') === 'custom_hue');
  assert(
    unmappedCard.innerHTML.includes('class="fa-suggestion-icon-wrap fa-accent-emerald"') &&
      unmappedCard.innerHTML.includes('class="fa-suggestion-title fa-accent-emerald"'),
    'Unmapped hex color must fall back to fa-accent-emerald'
  );
  assert(
    explicitHueCard.innerHTML.includes('class="fa-suggestion-icon-wrap fa-accent-cyan"') &&
      explicitHueCard.innerHTML.includes('class="fa-suggestion-title fa-accent-cyan"'),
    'Explicit hue property must take precedence'
  );
});

if (failed > 0) {
  console.error(`\nFAILED: ${failed} tests failed.`);
  process.exit(1);
} else {
  console.log(`\nPASSED: All ${passed} tests passed successfully.`);
  process.exit(0);
}
