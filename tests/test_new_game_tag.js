/**
 * tests/test_new_game_tag.js
 * Verification Suite for New Game Tag & Boosting
 * ===============================================
 * Validates:
 * 1. FootyUI.isNewGame and FootyUI.getGamePuzzleNum logic and boundaries (#1 to #30).
 * 2. New game tag appears on new released game cards in homepage (index.html, es/index.html).
 * 3. Tag coexists alongside all use cases:
 *    - Unplayed today
 *    - Started / in_progress
 *    - Successful (won and partial)
 *    - Failed (loss / missed)
 * 4. New game tag appears in suggested games at bottom of game pages.
 * 5. New games are boosted and appear first during the new game period.
 * 6. Non-new games (puzzle > 30) and coming_soon games do not show the tag.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
let failed = 0;

function it(title, fn) {
  try {
    fn();
    console.log(`  ✓ ${title}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${title}`);
    console.error(e);
    failed++;
  }
}

// ─────────────────────────────────────────────────────────────
// Setup Browser Environment Mocks
// ─────────────────────────────────────────────────────────────
function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  const attributes = {};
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
    insertBefore: (child) => children.unshift(child),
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
    addEventListener: () => {},
    removeEventListener: () => {},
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
  readyState: 'complete',
};

global.window = {
  location: {
    href: 'https://playmaker.best/games/top_transfers.html',
    pathname: '/games/top_transfers.html',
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
  get length() {
    return Object.keys(global.localStorage._data).length;
  },
  key: (i) => Object.keys(global.localStorage._data)[i] || null,
};

// Load footy-i18n.js & footy-ui.js
const i18nCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-i18n.js'), 'utf8');
eval(i18nCode);

const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log('=== Testing New Game Tag & Boosting Functionality ===\n');

// ─────────────────────────────────────────────────────────────
// Test Suite
// ─────────────────────────────────────────────────────────────

const vm = require('vm');
const gamesCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'games.json'), 'utf8'));
const liveGamesCatalog = gamesCatalog.filter((g) => g.status !== 'coming_soon');
const expectedOtherCount = liveGamesCatalog.length - 1;

it('1. Puzzle number calculation matches launch date offset and per-game cycleDays accurately', () => {
  // Launch on 2026-10-31
  const gameAB = { id: 'anyone_but', launchDate: '2026-10-31', cycleDays: 360 };
  assert.strictEqual(
    FootyUI.getGamePuzzleNum(gameAB, '2026-10-31'),
    1,
    'Launch day must be Puzzle #1'
  );
  assert.strictEqual(FootyUI.getGamePuzzleNum(gameAB, '2026-11-01'), 2, 'Day 2 must be Puzzle #2');
  assert.strictEqual(
    FootyUI.getGamePuzzleNum(gameAB, '2026-11-29'),
    30,
    'Day 30 must be Puzzle #30'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum(gameAB, '2026-11-30'),
    31,
    'Day 31 must be Puzzle #31'
  );

  // Default launch date 2026-07-27 (top_transfers, cycleDays=360)
  const gameTT = { id: 'top_transfers', launchDate: '2026-07-27' };
  assert.strictEqual(
    FootyUI.getGamePuzzleNum(gameTT, '2026-10-31'),
    97,
    '2026-10-31 should be Puzzle #97'
  );

  // Teammates launch date 2026-12-16 (cycleDays=365)
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('teammates', '2026-12-16'),
    1,
    'teammates launch day 2026-12-16 must be Puzzle #1'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('teammates', '2026-12-15'),
    0,
    'teammates before launch must return 0'
  );

  // Day-180 boundary must NOT wrap for 360-day modes
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('top_transfers', '2027-01-23'),
    181,
    'top_transfers on 2027-01-23 (day 180) must be Puzzle #181'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('transfer_destination', '2027-01-23'),
    181,
    'transfer_destination on 2027-01-23 must be Puzzle #181'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('top_scorers', '2027-01-23'),
    181,
    'top_scorers on 2027-01-23 must be Puzzle #181'
  );

  // Monotonic progression past day-360 boundary for 360-day modes (no wraparound)
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('top_transfers', '2027-07-21'),
    360,
    'top_transfers day 359 must be Puzzle #360'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('top_transfers', '2027-07-22'),
    361,
    'top_transfers day 360 must stay monotonic at Puzzle #361'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('top_transfers', '2027-07-23'),
    362,
    'top_transfers day 361 must stay monotonic at Puzzle #362'
  );

  // Monotonic progression past day-365 boundary for 365-day modes (no wraparound)
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('played_with', '2027-09-26'),
    365,
    'played_with day 364 must be Puzzle #365'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('played_with', '2027-09-27'),
    366,
    'played_with day 365 must stay monotonic at Puzzle #366'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('teammates', '2027-12-15'),
    365,
    'teammates day 364 must be Puzzle #365'
  );
  assert.strictEqual(
    FootyUI.getGamePuzzleNum('teammates', '2027-12-16'),
    366,
    'teammates day 365 must stay monotonic at Puzzle #366'
  );

  // Backward compatibility: explicit puzzleNum override
  assert.strictEqual(FootyUI.getGamePuzzleNum({ id: 'custom', puzzleNum: 42 }, '2026-12-16'), 42);
});

it('2. isNewGame is strictly active for first 30 elapsed days and never re-badges on cycle wraps', () => {
  const game = { id: 'new_game', launchDate: '2026-10-31', cycleDays: 360 };
  // Inside window
  assert.strictEqual(FootyUI.isNewGame(game, '2026-10-31'), true, 'Day 1 must be new');
  assert.strictEqual(FootyUI.isNewGame(game, '2026-11-14'), true, 'Day 15 must be new');
  assert.strictEqual(
    FootyUI.isNewGame(game, '2026-11-29'),
    true,
    'Day 30 must be new (exact boundary)'
  );

  // Outside window
  assert.strictEqual(
    FootyUI.isNewGame(game, '2026-11-30'),
    false,
    'Day 31 must NOT be new (boundary + 1)'
  );
  assert.strictEqual(FootyUI.isNewGame(game, '2026-12-15'), false, 'Day 46 must NOT be new');

  // Before launch
  assert.strictEqual(
    FootyUI.isNewGame(game, '2026-10-30'),
    false,
    'Before launch date must NOT be new'
  );

  // Teammates launch window (2026-12-16 through 2027-01-14)
  assert.strictEqual(
    FootyUI.isNewGame('teammates', '2026-12-16'),
    true,
    'teammates launch day must be new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('teammates', '2027-01-14'),
    true,
    'teammates day 30 must still be new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('teammates', '2027-01-15'),
    false,
    'teammates day 31 must NOT be new'
  );

  // Day-180, day-360, and day-365 wrap boundaries must NEVER re-badge as New
  assert.strictEqual(
    FootyUI.isNewGame('top_transfers', '2027-01-23'),
    false,
    'top_transfers on day 180 must NOT re-badge as new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('transfer_destination', '2027-01-23'),
    false,
    'transfer_destination on day 180 must NOT re-badge as new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('top_scorers', '2027-01-23'),
    false,
    'top_scorers on day 180 must NOT re-badge as new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('top_transfers', '2027-07-22'),
    false,
    'top_transfers on day 360 wrap must NOT re-badge as new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('played_with', '2027-09-27'),
    false,
    'played_with on day 365 wrap must NOT re-badge as new'
  );
  assert.strictEqual(
    FootyUI.isNewGame('teammates', '2027-12-16'),
    false,
    'teammates on day 365 wrap must NOT re-badge as new'
  );

  // Backward compatibility: coming_soon, isNew boolean override, explicit puzzleNum without launchDate
  assert.strictEqual(
    FootyUI.isNewGame({ id: 'future', status: 'coming_soon', puzzleNum: 1 }),
    false
  );
  assert.strictEqual(
    FootyUI.isNewGame({ id: 'override_t', launchDate: '2026-07-27', isNew: true }, '2027-07-22'),
    true
  );
  assert.strictEqual(
    FootyUI.isNewGame({ id: 'override_f', launchDate: '2026-12-16', isNew: false }, '2026-12-16'),
    false
  );
  assert.strictEqual(FootyUI.isNewGame({ id: 'legacy_pnum', puzzleNum: 15 }), true);
  assert.strictEqual(FootyUI.isNewGame({ id: 'legacy_pnum_old', puzzleNum: 31 }), false);
});

it('2b. footy-lobby.js fallback helpers match FootyUI when FootyUI is absent', () => {
  const lobbyCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-lobby.js'), 'utf8');
  const sandbox = {
    window: {},
    document: { readyState: 'complete', addEventListener: () => {} },
    console,
    Date,
    Math,
    Number,
    parseInt,
    isNaN,
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(lobbyCode, sandbox);
  const FootyLobby = sandbox.window.FootyLobby;
  assert.ok(
    FootyLobby &&
      typeof FootyLobby.getPuzzleNum === 'function' &&
      typeof FootyLobby.isNewGame === 'function'
  );

  const cases = [
    ['teammates', '2026-12-16'],
    ['teammates', '2027-01-14'],
    ['teammates', '2027-01-15'],
    ['teammates', '2027-12-16'],
    ['top_transfers', '2027-01-23'],
    ['top_transfers', '2027-07-21'],
    ['top_transfers', '2027-07-22'],
    ['played_with', '2027-09-26'],
    ['played_with', '2027-09-27'],
  ];

  for (const [gameId, dateStr] of cases) {
    const gameObj = FootyLobby.FALLBACK_GAMES.find((g) => g.id === gameId);
    assert.ok(gameObj, `FALLBACK_GAMES must include ${gameId}`);
    assert.strictEqual(
      FootyLobby.getPuzzleNum(gameObj, dateStr),
      FootyUI.getGamePuzzleNum(gameId, dateStr),
      `Fallback getPuzzleNum mismatch for ${gameId} on ${dateStr}`
    );
    assert.strictEqual(
      FootyLobby.isNewGame(gameObj, dateStr),
      FootyUI.isNewGame(gameId, dateStr),
      `Fallback isNewGame mismatch for ${gameId} on ${dateStr}`
    );
  }
});

it('3. In-game suggestions boost new game to position 0 and render tag', () => {
  global.localStorage.clear();
  for (let k in mockElements) delete mockElements[k];

  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  const container = getMockElement('fa-game-suggestions');
  const cards = container.querySelectorAll('.fa-suggestion-card');

  assert.strictEqual(
    cards.length,
    expectedOtherCount,
    `Should display all other ${expectedOtherCount} live games`
  );
  // First card must be the newest active game (more_or_less)
  assert.strictEqual(
    cards[0].getAttribute('data-game-id'),
    'more_or_less',
    'New game more_or_less must be boosted to first position'
  );
  assert.strictEqual(
    cards[0].getAttribute('data-is-new'),
    'true',
    'Card 0 must have data-is-new="true"'
  );
  assert.ok(
    cards[0].innerHTML.includes('fa-suggestion-badge-new'),
    'Card 0 must render fa-suggestion-badge-new'
  );
  assert.ok(
    cards[0].innerHTML.includes('fa-new-game-tag'),
    'Card 0 must have fa-new-game-tag class'
  );
});

it('4. Tag coexists alongside all gameplay states in suggestions (unplayed, started, won, partial, loss)', () => {
  const today = FootyUI.todayStr();
  const activeNewGameId = 'teammates';

  // 4a. Unplayed state
  global.localStorage.clear();
  for (let k in mockElements) delete mockElements[k];
  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  let cont = getMockElement('fa-game-suggestions');
  let card = cont
    .querySelectorAll('.fa-suggestion-card')
    .find((c) => c.getAttribute('data-game-id') === activeNewGameId);
  assert.ok(card.innerHTML.includes('fa-suggestion-badge-new'), 'Unplayed: NEW badge present');
  assert.ok(!card.innerHTML.includes('fa-suggestion-badge-solved'), 'Unplayed: no solved badge');
  assert.ok(!card.innerHTML.includes('fa-suggestion-badge-failed'), 'Unplayed: no failed badge');

  // 4b. Started (in_progress) state
  global.localStorage.setItem(
    `footy_v2_${activeNewGameId}_inprogress`,
    JSON.stringify({
      date: today,
      puzzleNum: 1,
      state: { step: 1 },
    })
  );
  for (let k in mockElements) delete mockElements[k];
  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  cont = getMockElement('fa-game-suggestions');
  card = cont
    .querySelectorAll('.fa-suggestion-card')
    .find((c) => c.getAttribute('data-game-id') === activeNewGameId);
  assert.ok(card.innerHTML.includes('fa-suggestion-badge-new'), 'Started: NEW badge present');
  assert.ok(
    card.innerHTML.includes('fa-suggestion-badge-inprogress'),
    'Started: IN PROGRESS badge also present'
  );

  // 4c. Successful (won) state
  global.localStorage.clear();
  const storage = new FootyUI.FootyStorage(activeNewGameId);
  storage.recordResult(1, true, 5, 5, false, 'win');
  for (let k in mockElements) delete mockElements[k];
  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  cont = getMockElement('fa-game-suggestions');
  card = cont
    .querySelectorAll('.fa-suggestion-card')
    .find((c) => c.getAttribute('data-game-id') === activeNewGameId);
  assert.ok(card.innerHTML.includes('fa-suggestion-badge-new'), 'Won: NEW badge present');
  assert.ok(
    card.innerHTML.includes('fa-suggestion-badge-solved'),
    'Won: SOLVED badge also present'
  );

  // 4d. Partial state
  global.localStorage.clear();
  storage.recordResult(1, false, 3, 5, false, 'partial');
  for (let k in mockElements) delete mockElements[k];
  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  cont = getMockElement('fa-game-suggestions');
  card = cont
    .querySelectorAll('.fa-suggestion-card')
    .find((c) => c.getAttribute('data-game-id') === activeNewGameId);
  assert.ok(card.innerHTML.includes('fa-suggestion-badge-new'), 'Partial: NEW badge present');
  assert.ok(
    card.innerHTML.includes('fa-suggestion-badge-partial'),
    'Partial: PARTIAL badge also present'
  );

  // 4e. Failed (loss) state
  global.localStorage.clear();
  storage.recordResult(1, false, 0, 5, false, 'loss');
  for (let k in mockElements) delete mockElements[k];
  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'top_transfers' });
  cont = getMockElement('fa-game-suggestions');
  card = cont
    .querySelectorAll('.fa-suggestion-card')
    .find((c) => c.getAttribute('data-game-id') === activeNewGameId);
  assert.ok(card.innerHTML.includes('fa-suggestion-badge-new'), 'Failed: NEW badge present');
  assert.ok(
    card.innerHTML.includes('fa-suggestion-badge-failed'),
    'Failed: MISSED badge also present'
  );
});

it('5. Suggesting from new game itself excludes new game and maintains standard order', () => {
  global.localStorage.clear();
  for (let k in mockElements) delete mockElements[k];

  FootyUI.initGameSuggestions({ containerId: 'fa-game-suggestions', currentGame: 'teammates' });
  const container = getMockElement('fa-game-suggestions');
  const cards = container.querySelectorAll('.fa-suggestion-card');

  assert.strictEqual(cards.length, expectedOtherCount);
  const ids = cards.map((c) => c.getAttribute('data-game-id'));
  assert.ok(
    !ids.includes('teammates'),
    'Current game teammates must be excluded from its own suggestions'
  );
});

it('6. Homepage markup and shared lobby module support new game badge and priority boost in EN & ES', () => {
  const enHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const esHtml = fs.readFileSync(path.join(__dirname, '..', 'es', 'index.html'), 'utf8');
  const lobbyJs = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-lobby.js'), 'utf8');

  // Both lobby pages must load games/footy-lobby.min.js and call FootyLobby.init
  assert.ok(
    enHtml.includes('games/footy-lobby.min.js'),
    'EN homepage loads games/footy-lobby.min.js'
  );
  assert.ok(enHtml.includes('FootyLobby.init('), 'EN homepage calls FootyLobby.init');
  assert.ok(
    esHtml.includes('../games/footy-lobby.min.js'),
    'ES homepage loads ../games/footy-lobby.min.js'
  );
  assert.ok(esHtml.includes('FootyLobby.init('), 'ES homepage calls FootyLobby.init');

  // Shared lobby module must query FootyUI.isNewGame
  assert.ok(lobbyJs.includes('FootyUI.isNewGame(game)'), 'Shared lobby module queries isNewGame');

  // Must have fa-new-game-tag
  assert.ok(lobbyJs.includes('fa-new-game-tag'), 'Shared lobby module has fa-new-game-tag');

  // Must boost new games in sort: newA !== newB
  assert.ok(
    lobbyJs.includes('const newA = a.isNew ? 0 : 1'),
    'Shared lobby module sorts new games first'
  );

  // Badges container wraps both new tag and status badge
  assert.ok(
    lobbyJs.includes('${newBadgeHtml}') && lobbyJs.includes('${badgeHtml}'),
    'Shared lobby module renders both new badge and status badge'
  );
});

function withMockDate(isoStr, fn) {
  const RealDate = global.Date;
  const fixedTime = new RealDate(isoStr).getTime();
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(fixedTime);
      } else {
        super(...args);
      }
    }
    static now() {
      return fixedTime;
    }
  }
  global.Date = MockDate;
  try {
    return fn();
  } finally {
    global.Date = RealDate;
  }
}

it('7. Completed new games (won, partial, loss) sort below unplayed older games in FootyUI.initGameSuggestions', () => {
  withMockDate('2026-12-17T12:00:00Z', () => {
    const cases = [
      { outcome: 'win', won: true, score: 5, status: 'won', badge: 'fa-suggestion-badge-solved' },
      {
        outcome: 'partial',
        won: false,
        score: 3,
        status: 'partial',
        badge: 'fa-suggestion-badge-partial',
      },
      {
        outcome: 'loss',
        won: false,
        score: 0,
        status: 'loss',
        badge: 'fa-suggestion-badge-failed',
      },
    ];

    for (const c of cases) {
      global.localStorage.clear();
      for (let k in mockElements) delete mockElements[k];

      new FootyUI.FootyStorage('teammates').recordResult(2, c.won, c.score, 5, false, c.outcome);
      new FootyUI.FootyStorage('linem_up').recordResult(25, c.won, c.score, 5, false, c.outcome);

      FootyUI.initGameSuggestions({
        containerId: 'fa-game-suggestions',
        currentGame: 'club_connect',
      });
      const cards = getMockElement('fa-game-suggestions').querySelectorAll('.fa-suggestion-card');
      const ids = cards.map((card) => card.getAttribute('data-game-id'));
      const teammatesIdx = ids.indexOf('teammates');
      const linemUpIdx = ids.indexOf('linem_up');

      assert.strictEqual(
        cards[0].getAttribute('data-status'),
        'unplayed',
        `Card 0 must be unplayed when new games are ${c.status}`
      );
      assert.strictEqual(
        teammatesIdx,
        cards.length - 2,
        `teammates (${c.status}) must sort after all unplayed older games`
      );
      assert.strictEqual(
        linemUpIdx,
        cards.length - 1,
        `linem_up (${c.status}) must sort last after teammates`
      );
      assert.ok(
        cards[teammatesIdx].innerHTML.includes('fa-suggestion-badge-new') &&
          cards[teammatesIdx].innerHTML.includes(c.badge),
        `teammates (${c.status}) must keep NEW badge alongside ${c.badge}`
      );
      assert.ok(
        cards[linemUpIdx].innerHTML.includes('fa-suggestion-badge-new') &&
          cards[linemUpIdx].innerHTML.includes(c.badge),
        `linem_up (${c.status}) must keep NEW badge alongside ${c.badge}`
      );
    }
  });
});

it('8. FootyLobby sorts completed new games below unplayed older games and matches PLAY NEXT priority', () => {
  const lobbyCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-lobby.js'), 'utf8');

  withMockDate('2026-12-19T12:00:00Z', () => {
    const renderLobbyCards = (lang) => {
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
        window: { FootyUI, FootyI18n: global.FootyI18n, location: global.window.location },
        document: {
          readyState: 'complete',
          documentElement: { lang, style: { setProperty: () => {} } },
          getElementById: (id) => els[id] || null,
          createElement: (tag) => createMockElement(`card_${Math.random()}`, tag),
          addEventListener: () => {},
        },
        localStorage: global.localStorage,
        FootyUI,
        FootyI18n: global.FootyI18n,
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

    // When all games are unplayed, more_or_less, teammates & linem_up stay at positions 0, 1, 2
    global.localStorage.clear();
    const unplayedCards = renderLobbyCards('en');
    assert.strictEqual(unplayedCards[0].getAttribute('data-game-id'), 'more_or_less');
    assert.strictEqual(unplayedCards[1].getAttribute('data-game-id'), 'teammates');
    assert.strictEqual(unplayedCards[2].getAttribute('data-game-id'), 'linem_up');

    // When more_or_less, teammates & linem_up are won, partial, or loss, unplayed older games render first
    const cases = [
      { outcome: 'win', won: true, score: 5, status: 'won', badge: 'fa-status-badge-won' },
      {
        outcome: 'partial',
        won: false,
        score: 3,
        status: 'partial',
        badge: 'fa-status-badge-partial',
      },
      { outcome: 'loss', won: false, score: 0, status: 'loss', badge: 'fa-status-badge-loss' },
    ];

    for (const c of cases) {
      global.localStorage.clear();
      new FootyUI.FootyStorage('more_or_less').recordResult(1, c.won, c.score, 5, false, c.outcome);
      new FootyUI.FootyStorage('teammates').recordResult(4, c.won, c.score, 5, false, c.outcome);
      new FootyUI.FootyStorage('linem_up').recordResult(27, c.won, c.score, 5, false, c.outcome);

      const snapshot = FootyUI.FootyDailyProgress.getSnapshot();
      for (const lang of ['en', 'es']) {
        const cards = renderLobbyCards(lang);
        const ids = cards.map((card) => card.getAttribute('data-game-id'));
        assert.strictEqual(
          ids[0],
          'top_transfers',
          `${lang} lobby (${c.status}): first card must be top_transfers after completed new games move down`
        );
        assert.ok(
          snapshot.nextGame &&
            !['more_or_less', 'teammates', 'linem_up'].includes(snapshot.nextGame.id),
          `${lang} lobby (${c.status}): PLAY NEXT (${snapshot.nextGame?.id}) must pick an unplayed game`
        );
        assert.strictEqual(
          ids[ids.length - 3],
          'more_or_less',
          `${lang} lobby (${c.status}): more_or_less must move after unplayed games`
        );
        assert.strictEqual(
          ids[ids.length - 2],
          'teammates',
          `${lang} lobby (${c.status}): teammates must move after more_or_less`
        );
        assert.strictEqual(
          ids[ids.length - 1],
          'linem_up',
          `${lang} lobby (${c.status}): linem_up must move after teammates`
        );
        assert.ok(
          cards[ids.length - 3].innerHTML.includes('fa-new-game-tag') &&
            cards[ids.length - 3].innerHTML.includes(c.badge),
          `${lang} lobby (${c.status}): more_or_less keeps NEW and status badges`
        );
        assert.ok(
          cards[ids.length - 2].innerHTML.includes('fa-new-game-tag') &&
            cards[ids.length - 2].innerHTML.includes(c.badge),
          `${lang} lobby (${c.status}): teammates keeps NEW and status badges`
        );
        assert.ok(
          cards[ids.length - 1].innerHTML.includes('fa-new-game-tag') &&
            cards[ids.length - 1].innerHTML.includes(c.badge),
          `${lang} lobby (${c.status}): linem_up keeps NEW and status badges`
        );
      }
    }
  });
});

if (failed > 0) {
  console.error(`\nFAILED: ${failed} tests failed.`);
  process.exit(1);
} else {
  console.log(`\nALL ${passed} TESTS PASSED SUCCESSFULLY!`);
  process.exit(0);
}
