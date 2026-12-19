/**
 * test_mid_game_storage.js
 * Unit tests verifying FootyStorage in-progress mid-game persistence,
 * spoiler/date isolation, back-in-time gating, and automatic cleanup.
 */

const fs = require('fs');
const path = require('path');

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  let text = '';
  return {
    id,
    tagName,
    style: {
      setProperty: (k, v) => {},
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
    innerHTML: '',
    appendChild: (child) => children.push(child),
    insertBefore: (child, ref) => children.unshift(child),
    querySelector: () => createMockElement('sub'),
    querySelectorAll: () => [],
    getAttribute: (attr) => null,
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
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
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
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
};

const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log('=== Testing FootyStorage In-Progress Mid-Game Persistence ===');

const storage = new FootyUI.FootyStorage('top_transfers_test');
const todayStr = new Date().toISOString().slice(0, 10);
const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// Test 1: Save in-progress state for today's puzzle
console.log('\n[Test 1] Save and retrieve in-progress state for today');
const sampleState = {
  score: 3,
  lives: 4,
  guessedPlayers: ['Cristiano Ronaldo', 'Gareth Bale', 'Eden Hazard'],
  manuallyRevealed: [],
  revealedHints: ['Zinedine Zidane'],
  wrongGuesses: ['Lionel Messi'],
};

storage.saveInProgress(42, sampleState, false);
const retrieved = storage.getInProgress(42, false);

if (
  retrieved &&
  retrieved.score === 3 &&
  retrieved.lives === 4 &&
  retrieved.guessedPlayers.length === 3
) {
  console.log("  ✓ Correctly saved and retrieved today's in-progress state");
} else {
  console.error('  ❌ FAILED: retrieved state mismatch:', retrieved);
  process.exit(1);
}

// Test 2: Back-in-time archive progress persists separately from today's key, cleans up on recordResult, and enforces retention bounds
console.log(
  '\n[Test 2] Back-in-time archive progress persistence, isolation, cleanup, and retention'
);
const archiveState40 = { score: 2, lives: 3, guessedPlayers: ['Luka Modric', 'Toni Kroos'] };
const archiveState39 = { score: 1, lives: 4, guessedPlayers: ['Karim Benzema'] };
const bitStorageKey = 'footy_v2_top_transfers_test_inprogress_bit';
const todayStorageKey = 'footy_v2_top_transfers_test_inprogress';

storage.saveInProgress(40, archiveState40, true);
storage.saveInProgress(39, archiveState39, true);

const bitRetrieved40 = storage.getInProgress(40, true);
const bitRetrieved39 = storage.getInProgress(39, true);
const todayStillIntact = storage.getInProgress(42, false);

if (
  bitRetrieved40 &&
  bitRetrieved40.score === 2 &&
  bitRetrieved40.lives === 3 &&
  bitRetrieved39 &&
  bitRetrieved39.score === 1 &&
  todayStillIntact &&
  todayStillIntact.score === 3 &&
  global.localStorage.getItem(bitStorageKey) !== null
) {
  console.log("  ✓ Archive progress saved and restored independently from today's key");
} else {
  console.error('  ❌ FAILED: Archive save/restore or isolation mismatch:', {
    bitRetrieved40,
    bitRetrieved39,
    todayStillIntact,
  });
  process.exit(1);
}

// Verify archive progress does not affect hasInProgressToday / getTodayStatus when today's key is absent
const savedTodayRaw = global.localStorage.getItem(todayStorageKey);
global.localStorage.removeItem(todayStorageKey);
if (storage.hasInProgressToday() !== false || storage.getTodayStatus().status !== 'unplayed') {
  console.error('  ❌ FAILED: Archive progress leaked into hasInProgressToday/getTodayStatus');
  process.exit(1);
}
global.localStorage.setItem(todayStorageKey, savedTodayRaw);

// Completing archive puzzle #40 removes only #40 from bit map and leaves #39 and today's key untouched
storage.recordResult(40, true, 10, 10, true, 'win');
const afterComplete40 = storage.getInProgress(40, true);
const stillPresent39 = storage.getInProgress(39, true);
const todayAfterBitComplete = storage.getInProgress(42, false);
if (
  afterComplete40 === null &&
  stillPresent39 &&
  stillPresent39.score === 1 &&
  todayAfterBitComplete &&
  todayAfterBitComplete.score === 3
) {
  console.log(
    '  ✓ Completing archive puzzle clears only its own entry and preserves other archive + today state'
  );
} else {
  console.error('  ❌ FAILED: Archive recordResult cleanup mismatch:', {
    afterComplete40,
    stillPresent39,
    todayAfterBitComplete,
  });
  process.exit(1);
}

// Completed archive puzzle ignores subsequent saveInProgress writes
storage.saveInProgress(40, { score: 9, lives: 1 }, true);
if (storage.getInProgress(40, true) !== null) {
  console.error('  ❌ FAILED: Completed archive puzzle allowed stale saveInProgress overwrite');
  process.exit(1);
}

// Retention: prune entries older than 14 days and cap at 10 newest entries
const fifteenDaysAgoStr = new Date(Date.now() - 15 * 86400000).toISOString().slice(0, 10);
global.localStorage.setItem(
  bitStorageKey,
  JSON.stringify({
    10: {
      puzzleNum: 10,
      date: fifteenDaysAgoStr,
      updatedAt: Date.now() - 15 * 86400000,
      state: { score: 1 },
    },
  })
);
for (let p = 101; p <= 112; p++) {
  storage.saveInProgress(p, { score: p - 100 }, true);
}
const rawBitMap = JSON.parse(global.localStorage.getItem(bitStorageKey));
const retainedKeys = Object.keys(rawBitMap);
if (
  retainedKeys.length === 10 &&
  !rawBitMap['10'] &&
  !rawBitMap['101'] &&
  !rawBitMap['102'] &&
  rawBitMap['103'] &&
  rawBitMap['112']
) {
  console.log(
    '  ✓ Archive map prunes entries older than 14 days and bounds retention to 10 newest entries'
  );
} else {
  console.error('  ❌ FAILED: Archive retention bounds not enforced:', retainedKeys);
  process.exit(1);
}

// Malformed JSON and quota errors fall back safely without throwing
global.localStorage.setItem(bitStorageKey, '{malformed-json');
if (storage.getInProgress(112, true) !== null) {
  console.error('  ❌ FAILED: Malformed archive JSON should return null');
  process.exit(1);
}
const origSetItem = global.localStorage.setItem;
global.localStorage.setItem = () => {
  throw new Error('QuotaExceededError');
};
try {
  storage.saveInProgress(200, { score: 1 }, true);
  console.log('  ✓ Malformed JSON and localStorage quota errors handled safely');
} catch (err) {
  console.error('  ❌ FAILED: Quota error threw uncaught exception:', err);
  process.exit(1);
} finally {
  global.localStorage.setItem = origSetItem;
  global.localStorage.removeItem(bitStorageKey);
}

// Test 3: Stale date / yesterday's in-progress is purged immediately
console.log('\n[Test 3] Stale in-progress state from yesterday is rejected and cleared');
global.localStorage.setItem(
  'footy_v2_top_transfers_test_inprogress',
  JSON.stringify({
    puzzleNum: 42,
    date: yesterdayStr,
    state: sampleState,
  })
);

const staleState = storage.getInProgress(42, false);
if (
  staleState === null &&
  global.localStorage.getItem('footy_v2_top_transfers_test_inprogress') === null
) {
  console.log('  ✓ Stale date rejected and key purged from localStorage');
} else {
  console.error('  ❌ FAILED: Stale state not purged:', staleState);
  process.exit(1);
}

// Test 4: Different puzzleNum is rejected and purged (tomorrow's puzzle spoiler protection)
console.log('\n[Test 4] Puzzle number mismatch is rejected and cleared');
global.localStorage.setItem(
  'footy_v2_top_transfers_test_inprogress',
  JSON.stringify({
    puzzleNum: 41, // yesterday's puzzleNum
    date: todayStr,
    state: sampleState,
  })
);

const mismatchState = storage.getInProgress(42, false);
if (
  mismatchState === null &&
  global.localStorage.getItem('footy_v2_top_transfers_test_inprogress') === null
) {
  console.log('  ✓ Puzzle mismatch rejected and cleared');
} else {
  console.error('  ❌ FAILED: Mismatched puzzle state not cleared:', mismatchState);
  process.exit(1);
}

// Test 5: Finished game automatically clears in-progress state
console.log('\n[Test 5] Completing a game clears in-progress state');
storage.saveInProgress(42, sampleState, false);
if (global.localStorage.getItem('footy_v2_top_transfers_test_inprogress') === null) {
  console.error('  ❌ FAILED: in-progress was not saved');
  process.exit(1);
}
storage.recordResult(42, true, 10, 10, false, 'win');
if (global.localStorage.getItem('footy_v2_top_transfers_test_inprogress') === null) {
  console.log('  ✓ recordResult cleanly cleared in-progress storage');
} else {
  console.error('  ❌ FAILED: in-progress key still present after recordResult');
  process.exit(1);
}

// Test 6: In-progress cannot overwrite an already completed game
console.log('\n[Test 6] saveInProgress does not write for already completed game');
storage.saveInProgress(42, sampleState, false);
const shouldBeNull = storage.getInProgress(42, false);
if (shouldBeNull === null) {
  console.log('  ✓ saveInProgress safely ignored for completed game');
} else {
  console.error('  ❌ FAILED: In-progress restored for already played puzzle');
  process.exit(1);
}

// Test 7: FootyWrongGuesses getAll and restore
console.log('\n[Test 7] FootyWrongGuesses getAll and restore');
const wg = new FootyUI.FootyWrongGuesses('wrong-section', 'wrong-container');
wg.add('Player A');
wg.add('Player B');
const allBad = wg.getAll();
if (allBad.length === 2 && allBad.includes('player a') && allBad.includes('player b')) {
  console.log('  ✓ FootyWrongGuesses.getAll() returned all bad guesses:', allBad);
} else {
  console.error('  ❌ FAILED: FootyWrongGuesses.getAll() returned:', allBad);
  process.exit(1);
}

const wg2 = new FootyUI.FootyWrongGuesses('wrong-section-2', 'wrong-container-2');
wg2.restore(['Player X', 'Player Y']);
if (wg2.has('Player X') && wg2.has('Player Y')) {
  console.log('  ✓ FootyWrongGuesses.restore() restored all badges');
} else {
  console.error('  ❌ FAILED: FootyWrongGuesses.restore() failed');
  process.exit(1);
}

// Test 8: ID-aware FootyWrongGuesses persistence & legacy string-array compatibility
console.log('\n[Test 8] ID-aware FootyWrongGuesses homonym isolation & restore');
const wgId = new FootyUI.FootyWrongGuesses('wrong-section-id', 'wrong-container-id');
const rodri1 = { Name: 'Rodri', player_id: 357565 };
const rodri2 = { Name: 'Rodri', player_id: 630991 };
wgId.add(rodri1);
const serializedId = wgId.getAll();
if (
  wgId.has(rodri1) &&
  !wgId.has(rodri2) &&
  serializedId.length === 1 &&
  serializedId[0].name === 'Rodri' &&
  serializedId[0].player_id === '357565'
) {
  console.log('  ✓ ID-aware FootyWrongGuesses isolates distinct homonym player_ids');
} else {
  console.error('  ❌ FAILED: ID-aware FootyWrongGuesses mismatch:', serializedId);
  process.exit(1);
}

const wgMixed = new FootyUI.FootyWrongGuesses('wrong-section-mixed', 'wrong-container-mixed');
wgMixed.restore(['Legacy Player', { name: 'Rodri', player_id: '357565' }]);
if (
  wgMixed.has('Legacy Player') &&
  wgMixed.has({ Name: 'Legacy Player', player_id: 999 }) &&
  wgMixed.has(rodri1) &&
  !wgMixed.has(rodri2)
) {
  console.log('  ✓ Mixed legacy string + ID-aware wrong guesses restore cleanly');
} else {
  console.error('  ❌ FAILED: Mixed restore check failed');
  process.exit(1);
}

console.log('\n✅ ALL MID-GAME IN-PROGRESS STORAGE TESTS PASSED SUCCESSFULLY!');
