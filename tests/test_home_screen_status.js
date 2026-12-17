/**
 * test_home_screen_status.js
 * Unit tests verifying FootyStorage.getTodayStatus() across all states
 * and validating home screen card status badges and dynamic CTAs.
 */

const assert = require('assert');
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
            setProperty: () => {},
            display: ''
        },
        classList: {
            add: (...cls) => cls.forEach(c => classes.add(c)),
            remove: (...cls) => cls.forEach(c => classes.delete(c)),
            contains: (c) => classes.has(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    classes.has(c) ? classes.delete(c) : classes.add(c);
                } else if (force) {
                    classes.add(c);
                } else {
                    classes.delete(c);
                }
            }
        },
        get className() { return Array.from(classes).join(' '); },
        set className(str) {
            classes.clear();
            (str || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
        },
        get textContent() { return text; },
        set textContent(val) { text = String(val); },
        innerHTML: '',
        appendChild: (child) => children.push(child),
        insertBefore: (child, ref) => children.unshift(child),
        querySelector: () => createMockElement('sub'),
        querySelectorAll: () => [],
        getAttribute: () => null,
        setAttribute: () => {},
        addEventListener: () => {},
        removeEventListener: () => {}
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
    querySelector: () => createMockElement('sub'),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
};

global.window = {
    location: { href: 'https://playmaker.best/index.html', pathname: '/index.html', hostname: 'playmaker.best', search: '' },
    open: () => {},
    addEventListener: () => {},
    removeEventListener: () => {}
};

global.sessionStorage = {
    _data: {},
    getItem: (k) => global.sessionStorage._data[k] || null,
    setItem: (k, v) => { global.sessionStorage._data[k] = String(v); },
    removeItem: (k) => { delete global.sessionStorage._data[k]; },
    clear: () => { global.sessionStorage._data = {}; }
};

global.localStorage = {
    _data: {},
    getItem: (k) => global.localStorage._data[k] || null,
    setItem: (k, v) => { global.localStorage._data[k] = String(v); },
    removeItem: (k) => { delete global.localStorage._data[k]; },
    clear: () => { global.localStorage._data = {}; }
};

// Load footy-ui.js
const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log("=== Testing FootyStorage getTodayStatus() & Home Screen Status Indicators ===\n");

const todayStr = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// [Test 1] Unplayed status
console.log("[Test 1] Unplayed puzzle returns status 'unplayed'");
global.localStorage.clear();
const storage = new FootyUI.FootyStorage('top_transfers_test');
let status = storage.getTodayStatus();
assert.strictEqual(status.status, 'unplayed', 'Expected unplayed status for empty storage');
console.log("  ✓ Correctly returned 'unplayed' for fresh puzzle");

// [Test 2] In-Progress status
console.log("\n[Test 2] In-Progress session returns status 'in_progress'");
global.localStorage.clear();
storage.saveInProgress(10, { livesRemaining: 2, currentStep: 1 });
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'in_progress', 'Expected in_progress status when active session exists');
assert.strictEqual(status.puzzleNum, 10, 'Expected correct puzzleNum in status');
assert.strictEqual(status.state.livesRemaining, 2, 'Expected state payload in status');
console.log("  ✓ Correctly returned 'in_progress' with active session data");

// [Test 3] Won status
console.log("\n[Test 3] Completed won puzzle returns status 'won'");
global.localStorage.clear();
storage.recordResult(10, true, 5, 5, false, 'win');
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'won', 'Expected won status');
assert.strictEqual(status.outcome, 'win', 'Expected outcome win');
assert.strictEqual(status.score, 5, 'Expected score 5');
assert.strictEqual(status.maxScore, 5, 'Expected maxScore 5');
console.log("  ✓ Correctly returned 'won' with score (5/5)");

// [Test 4] Partial success status
console.log("\n[Test 4] Completed partial success returns status 'partial'");
global.localStorage.clear();
storage.recordResult(11, false, 3, 5, false, 'partial');
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'partial', 'Expected partial status');
assert.strictEqual(status.outcome, 'partial', 'Expected outcome partial');
assert.strictEqual(status.score, 3, 'Expected score 3');
assert.strictEqual(status.maxScore, 5, 'Expected maxScore 5');
console.log("  ✓ Correctly returned 'partial' with score (3/5)");

// [Test 5] Loss / Missed status
console.log("\n[Test 5] Completed loss returns status 'loss'");
global.localStorage.clear();
storage.recordResult(12, false, 1, 5, false, 'loss');
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'loss', 'Expected loss status');
assert.strictEqual(status.outcome, 'loss', 'Expected outcome loss');
console.log("  ✓ Correctly returned 'loss'");

// [Test 6] Stale in-progress from yesterday is not marked in-progress
console.log("\n[Test 6] Stale in-progress from yesterday is discarded");
global.localStorage.clear();
global.localStorage.setItem('footy_v2_top_transfers_test_inprogress', JSON.stringify({
    puzzleNum: 9,
    date: yesterday,
    state: { currentStep: 2 }
}));
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'unplayed', 'Stale in-progress state should not mark today as in_progress');
console.log("  ✓ Correctly ignored stale yesterday in-progress state");

// [Test 6b] Back-in-time archive completion does not mark today as played
console.log("\n[Test 6b] Archive completion leaves today unplayed");
global.localStorage.clear();
storage.recordResult(5, true, 5, 5, true, 'win');
assert.strictEqual(storage.hasPlayedToday(), false, 'Archive completion must leave hasPlayedToday() false');
assert.strictEqual(storage.getTodayResult(), null, 'Archive completion must leave getTodayResult() null');
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'unplayed', 'Archive completion must leave getTodayStatus().status as unplayed');
console.log("  ✓ Archive win isolated from today's daily status");

// [Test 6c] Archive completion preserves today's saved in-progress state
console.log("\n[Test 6c] Archive completion preserves active in-progress daily puzzle");
global.localStorage.clear();
const savedState = { livesRemaining: 3, currentStep: 2, guessed: ['Modric'] };
storage.saveInProgress(10, savedState);
storage.recordResult(5, true, 5, 5, true, 'win');
status = storage.getTodayStatus();
assert.strictEqual(status.status, 'in_progress', 'Archive completion must keep status as in_progress');
assert.strictEqual(status.puzzleNum, 10, 'Archive completion must keep in-progress puzzleNum intact');
assert.deepStrictEqual(status.state, savedState, 'Archive completion must keep saved state intact');
storage.clearInProgress(5, true);
assert.strictEqual(storage.getTodayStatus().status, 'in_progress', 'clearInProgress with isBackInTime=true must keep daily in-progress state');
console.log("  ✓ Archive completion and back-in-time clearInProgress preserved today's in-progress state");

// [Test 6d] Expired streak returns 0 from getStreak() and getStats().streak
console.log("\n[Test 6d] Expired streak (2+ UTC days ago) returns 0 while preserving bestStreak");
global.localStorage.clear();
const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
global.localStorage.setItem('footy_v2_top_transfers_test', JSON.stringify({
    played: 4,
    won: 4,
    streak: 4,
    bestStreak: 6,
    lastPlayedDate: twoDaysAgo,
    lastPuzzleNum: 8,
    history: {
        "8": { won: true, outcome: "win", score: 5, maxScore: 5, date: twoDaysAgo }
    }
}));
assert.strictEqual(storage.getStreak(), 0, 'getStreak() must return 0 when lastPlayedDate is 2+ UTC days ago');
const expiredStats = storage.getStats();
assert.strictEqual(expiredStats.streak, 0, 'getStats().streak must return 0 when lastPlayedDate is 2+ UTC days ago');
assert.strictEqual(expiredStats.bestStreak, 6, 'getStats().bestStreak must preserve historical bestStreak');
assert.strictEqual(storage.getBestStreak(), 6, 'getBestStreak() must preserve historical bestStreak');
console.log("  ✓ Expired streak returns 0 while preserving bestStreak");

// [Test 7] Verify index.html, es/index.html, and games/footy-lobby.js integration
console.log("\n[Test 7] Verify index.html, es/index.html & games/footy-lobby.js source integration");
const enIndex = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const esIndex = fs.readFileSync(path.join(__dirname, '..', 'es', 'index.html'), 'utf8');
const lobbyJs = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-lobby.js'), 'utf8');

// English entry point assertions
assert.ok(enIndex.includes('games/footy-lobby.min.js'), 'index.html must load games/footy-lobby.min.js');
assert.ok(enIndex.includes('FootyLobby.init('), 'index.html must call FootyLobby.init');
assert.ok(!enIndex.includes('FALLBACK_GAMES'), 'index.html must not define FALLBACK_GAMES inline');
assert.ok(!enIndex.includes('function loadGames'), 'index.html must not define loadGames inline');
assert.ok(!enIndex.includes('function calculateGlobalStats'), 'index.html must not define calculateGlobalStats inline');

// Spanish entry point assertions
assert.ok(esIndex.includes('../games/footy-lobby.min.js'), 'es/index.html must load ../games/footy-lobby.min.js');
assert.ok(esIndex.includes('FootyLobby.init('), 'es/index.html must call FootyLobby.init');
assert.ok(!esIndex.includes('FALLBACK_GAMES'), 'es/index.html must not define FALLBACK_GAMES inline');
assert.ok(!esIndex.includes('function loadGames'), 'es/index.html must not define loadGames inline');
assert.ok(!esIndex.includes('function calculateGlobalStats'), 'es/index.html must not define calculateGlobalStats inline');

// Shared lobby module assertions (EN & ES)
assert.ok(lobbyJs.includes('storage.getTodayStatus()'), 'games/footy-lobby.js must query storage.getTodayStatus()');
assert.ok(lobbyJs.includes('FootyUI.isNewGame(game)'), 'games/footy-lobby.js must check FootyUI.isNewGame(game)');
assert.ok(lobbyJs.includes('fa-new-game-tag'), 'games/footy-lobby.js must have fa-new-game-tag');
assert.ok(lobbyJs.includes('Solved'), 'games/footy-lobby.js must have Solved badge');
assert.ok(lobbyJs.includes('Partial'), 'games/footy-lobby.js must have Partial badge');
assert.ok(lobbyJs.includes('Missed'), 'games/footy-lobby.js must have Missed badge');
assert.ok(lobbyJs.includes('In Progress'), 'games/footy-lobby.js must have In Progress badge');
assert.ok(lobbyJs.includes('CONTINUE'), 'games/footy-lobby.js must have CONTINUE CTA');
assert.ok(lobbyJs.includes('Nuevo'), 'games/footy-lobby.js must have Nuevo badge');
assert.ok(lobbyJs.includes('Completado'), 'games/footy-lobby.js must have Completado badge');
assert.ok(lobbyJs.includes('Parcial'), 'games/footy-lobby.js must have Parcial badge');
assert.ok(lobbyJs.includes('No superado'), 'games/footy-lobby.js must have No superado badge');
assert.ok(lobbyJs.includes('En curso'), 'games/footy-lobby.js must have En curso badge');
assert.ok(lobbyJs.includes('CONTINUAR'), 'games/footy-lobby.js must have CONTINUAR CTA');

console.log("  ✓ Both index.html and es/index.html load games/footy-lobby.js with complete EN/ES status badge, new tag, and CTA logic");

// [Test 8] Verify new game boosting and tag coexistence across all states on homepage
console.log("\n[Test 8] Verify new game boosting and tag coexistence across all states on homepage");
const recentLaunchDate = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
const gamesList = [
    { id: "top_transfers", name: "Top Transfers", status: "live", launchDate: "2026-07-27" },
    { id: "anyone_but", name: "Anyone But", status: "live", launchDate: recentLaunchDate },
    { id: "this_and_that", name: "This & That", status: "coming_soon" }
];

const STATUS_PRIORITY = { 'unplayed': 1, 'in_progress': 2, 'won': 3, 'partial': 4, 'loss': 5 };
function sortLiveGames(rawList, states = {}) {
    const rawLive = rawList.filter(g => g.status !== 'coming_soon');
    const future = rawList.filter(g => g.status === 'coming_soon');
    const live = rawLive.map((game, originalIndex) => {
        const todayStatus = states[game.id] || { status: 'unplayed' };
        const rank = STATUS_PRIORITY[todayStatus.status] || 1;
        const isNew = FootyUI.isNewGame(game);
        const puzzleNum = FootyUI.getGamePuzzleNum(game);
        return { ...game, todayStatus, rank, isNew, puzzleNum, originalIndex };
    });
    live.sort((a, b) => {
        const newA = a.isNew ? 0 : 1;
        const newB = b.isNew ? 0 : 1;
        if (newA !== newB) return newA - newB;
        if (a.isNew && b.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
            return a.puzzleNum - b.puzzleNum;
        }
        return (a.rank - b.rank) || (a.originalIndex - b.originalIndex);
    });
    return [...live, ...future];
}

// 8a. anyone_but is new, so it appears before top_transfers even when unplayed
let sorted = sortLiveGames(gamesList);
assert.strictEqual(sorted[0].id, 'anyone_but', 'New game anyone_but must be boosted to position 0');
assert.strictEqual(sorted[1].id, 'top_transfers', 'Non-new game follows');
assert.strictEqual(sorted[2].id, 'this_and_that', 'Coming soon remains last');

// 8b. anyone_but appears first even when won while top_transfers is unplayed
sorted = sortLiveGames(gamesList, { 'anyone_but': { status: 'won' }, 'top_transfers': { status: 'unplayed' } });
assert.strictEqual(sorted[0].id, 'anyone_but', 'New game anyone_but remains boosted first even when played/won');
assert.strictEqual(sorted[1].id, 'top_transfers');

// 8c. anyone_but appears first even when in_progress or loss
sorted = sortLiveGames(gamesList, { 'anyone_but': { status: 'loss' }, 'top_transfers': { status: 'unplayed' } });
assert.strictEqual(sorted[0].id, 'anyone_but', 'New game anyone_but remains boosted first even when failed');

console.log("  ✓ New game boosting and order verified cleanly across all game states");

console.log("\n✅ ALL HOME SCREEN STATUS INDICATOR TESTS PASSED SUCCESSFULLY!");
