/**
 * test_footy_storage_dates.js
 * Unit tests verifying FootyStorage date-strict puzzle checking and reset functionality.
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
        style: {},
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
        getAttribute: (attr) => null,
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
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
};
global.window = {
    location: { href: 'https://playmaker.best/games/player_chain.html', pathname: '/games/player_chain.html', hostname: 'playmaker.best', search: '' },
    open: () => {},
    addEventListener: () => {},
    removeEventListener: () => {}
};
global.sessionStorage = {
    _data: {},
    getItem: (k) => global.sessionStorage._data[k] || null,
    setItem: (k, v) => { global.sessionStorage._data[k] = String(v); },
    removeItem: (k) => { delete global.sessionStorage._data[k]; }
};
global.localStorage = {
    _data: {},
    getItem: (k) => global.localStorage._data[k] || null,
    setItem: (k, v) => { global.localStorage._data[k] = String(v); },
    removeItem: (k) => { delete global.localStorage._data[k]; }
};
if (typeof global.navigator === 'undefined') {
    global.navigator = {
        userAgent: 'node-test',
        clipboard: {
            writeText: () => Promise.resolve()
        }
    };
}

const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log("=== Testing FootyStorage Date Scoping and Reset ===");

const storage = new FootyUI.FootyStorage('player_chain_test');
const todayStr = new Date().toISOString().slice(0, 10);
const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// 1. Manually inject a stale record from a previous calendar date (e.g. yesterday) for Puzzle #10
const rawData = {
    played: 1,
    won: 1,
    streak: 1,
    bestStreak: 1,
    lastPlayedDate: yesterdayStr,
    lastPuzzleNum: 10,
    history: {
        "10": { won: true, outcome: "win", score: 4, maxScore: 4, date: yesterdayStr },
        "11": { won: true, outcome: "win", score: 4, maxScore: 4 } // Legacy record missing .date field
    }
};
localStorage.setItem('footy_v2_player_chain_test', JSON.stringify(rawData));

// Verify that today's game ignores stale record
console.log("\n[Test 1] Stale previous date record ignored for today's puzzle");
const staleResult = storage.getPuzzleResult(10, false);
if (staleResult === null) {
    console.log("  ✓ getPuzzleResult(10, false) returned null for stale date:", yesterdayStr);
} else {
    console.error("  ❌ FAILED: getPuzzleResult returned stale result:", staleResult);
    process.exit(1);
}

const hasPlayed = storage.hasPlayedPuzzle(10, false);
if (!hasPlayed) {
    console.log("  ✓ hasPlayedPuzzle(10, false) correctly returned false");
} else {
    console.error("  ❌ FAILED: hasPlayedPuzzle returned true for stale date");
    process.exit(1);
}

// Verify legacy record without date is also rejected
console.log("\n[Test 1b] Legacy record without date field is rejected");
const legacyResult = storage.getPuzzleResult(11, false);
if (legacyResult === null && !storage.hasPlayedPuzzle(11, false)) {
    console.log("  ✓ getPuzzleResult(11, false) returned null for legacy missing date");
} else {
    console.error("  ❌ FAILED: getPuzzleResult did not reject legacy record without date");
    process.exit(1);
}

// 2. Record a result for TODAY and verify it is retrieved
console.log("\n[Test 2] Result recorded today is properly retrieved");
storage.recordResult(10, true, 4, 4, false, 'win');

const todayResult = storage.getPuzzleResult(10, false);
if (todayResult && todayResult.date === todayStr && todayResult.won) {
    console.log("  ✓ getPuzzleResult(10, false) returned today's valid result:", todayResult);
} else {
    console.error("  ❌ FAILED: getPuzzleResult failed to return today's result:", todayResult);
    process.exit(1);
}

// 3. Test resetPuzzle
console.log("\n[Test 3] Reset / Replay clears puzzle history and lastPlayedDate");
storage.resetPuzzle(10, false);

const afterReset = storage.getPuzzleResult(10, false);
if (afterReset === null && !storage.hasPlayedPuzzle(10, false)) {
    console.log("  ✓ resetPuzzle(10, false) successfully wiped puzzle #10 state");
} else {
    console.error("  ❌ FAILED: resetPuzzle did not clear puzzle history");
    process.exit(1);
}

// 4. UTC streak consecutive-day increment (yesterday -> today win)
const assert = require('assert');
const twoDaysAgoStr = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
const threeDaysAgoStr = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

console.log("\n[Test 4] Daily win on consecutive UTC day (yesterday -> today) increments streak");
localStorage.setItem('footy_v2_player_chain_test', JSON.stringify({
    played: 3,
    won: 3,
    streak: 3,
    bestStreak: 3,
    lastPlayedDate: yesterdayStr,
    lastPuzzleNum: 19,
    history: {
        "19": { won: true, outcome: "win", score: 4, maxScore: 4, date: yesterdayStr }
    }
}));
assert.strictEqual(storage.getStreak(), 3, 'Active streak from yesterday should be 3');
assert.strictEqual(storage.getStats().streak, 3, 'getStats().streak from yesterday should be 3');
const winConsecutive = storage.recordResult(20, true, 4, 4, false, 'win');
assert.strictEqual(winConsecutive.streak, 4, 'Consecutive UTC daily win should increment streak to 4');
assert.strictEqual(winConsecutive.bestStreak, 4, 'bestStreak should update to 4');
assert.strictEqual(winConsecutive.played, 4, 'played should increment to 4');
assert.strictEqual(storage.getStreak(), 4, 'getStreak() should return 4 after today win');
console.log("  ✓ Consecutive UTC daily win incremented streak from 3 to 4");

// 5. Daily win after missed UTC day(s) resets streak to 1 and preserves higher bestStreak
console.log("\n[Test 5] Daily win after missed UTC days starts fresh streak at 1 and preserves bestStreak");
localStorage.setItem('footy_v2_player_chain_test', JSON.stringify({
    played: 7,
    won: 6,
    streak: 5,
    bestStreak: 6,
    lastPlayedDate: twoDaysAgoStr,
    lastPuzzleNum: 18,
    history: {
        "18": { won: true, outcome: "win", score: 4, maxScore: 4, date: twoDaysAgoStr }
    }
}));
assert.strictEqual(storage.getStreak(), 0, 'Expired streak (2 days ago) must return 0 from getStreak()');
assert.strictEqual(storage.getStats().streak, 0, 'Expired streak (2 days ago) must return 0 from getStats().streak');
assert.strictEqual(storage.getStats().bestStreak, 6, 'Historical bestStreak must remain 6');
const winAfterGap = storage.recordResult(20, true, 4, 4, false, 'win');
assert.strictEqual(winAfterGap.streak, 1, 'Win after missed UTC day must set streak to 1');
assert.strictEqual(winAfterGap.bestStreak, 6, 'Win after missed UTC day must keep higher bestStreak unchanged');
assert.strictEqual(winAfterGap.played, 8, 'played counter must increment to 8');
assert.strictEqual(storage.getStreak(), 1, 'getStreak() must return 1 after fresh win');
console.log("  ✓ Win after 2-day UTC gap set streak to 1 while preserving bestStreak=6 and played=8");

// 6. Partial outcome preserves streak on consecutive UTC day, resets to 0 after missed UTC day
console.log("\n[Test 6] Partial outcome preserves streak only on consecutive UTC day");
localStorage.setItem('footy_v2_player_chain_test', JSON.stringify({
    played: 4,
    won: 4,
    streak: 4,
    bestStreak: 5,
    lastPlayedDate: yesterdayStr,
    lastPuzzleNum: 19,
    history: {
        "19": { won: true, outcome: "win", score: 4, maxScore: 4, date: yesterdayStr }
    }
}));
const partialConsecutive = storage.recordResult(20, false, 3, 4, false, 'partial');
assert.strictEqual(partialConsecutive.streak, 4, 'Partial on consecutive UTC day must preserve streak');
assert.strictEqual(partialConsecutive.bestStreak, 5, 'bestStreak must remain intact');

localStorage.setItem('footy_v2_player_chain_test', JSON.stringify({
    played: 4,
    won: 4,
    streak: 4,
    bestStreak: 5,
    lastPlayedDate: threeDaysAgoStr,
    lastPuzzleNum: 17,
    history: {
        "17": { won: true, outcome: "win", score: 4, maxScore: 4, date: threeDaysAgoStr }
    }
}));
const partialAfterGap = storage.recordResult(20, false, 3, 4, false, 'partial');
assert.strictEqual(partialAfterGap.streak, 0, 'Partial after missed UTC days must reset streak to 0');
assert.strictEqual(partialAfterGap.bestStreak, 5, 'Partial after missed UTC days must preserve bestStreak');
assert.strictEqual(storage.getStreak(), 0, 'getStreak() must be 0 after gap partial');
console.log("  ✓ Partial outcome preserved streak on consecutive UTC day and reset to 0 after gap");

// 7. Archive play isolation with existing expired/active streak and in-progress state
console.log("\n[Test 7] Archive play does not mark today played, clear in-progress, or mutate daily stats");
localStorage.setItem('footy_v2_player_chain_test', JSON.stringify({
    played: 2,
    won: 2,
    streak: 2,
    bestStreak: 4,
    lastPlayedDate: twoDaysAgoStr,
    lastPuzzleNum: 18,
    history: {
        "18": { won: true, outcome: "win", score: 4, maxScore: 4, date: twoDaysAgoStr }
    }
}));
storage.saveInProgress(20, { step: 2, lives: 3 });
const archiveRes = storage.recordResult(5, true, 4, 4, true, 'win');
assert.strictEqual(archiveRes.streak, 0, 'recordResult for archive play should report active streak (0 when expired)');
assert.strictEqual(archiveRes.played, 2, 'Archive play must not increment played');
assert.strictEqual(archiveRes.bestStreak, 4, 'Archive play must preserve bestStreak');
assert.strictEqual(storage.hasPlayedToday(), false, 'Archive play must not mark today as played');
assert.strictEqual(storage.getTodayResult(), null, 'Archive play must not appear in getTodayResult()');
assert.strictEqual(storage.getTodayStatus().status, 'in_progress', 'Archive play must preserve daily in_progress status');
assert.deepStrictEqual(storage.getTodayStatus().state, { step: 2, lives: 3 }, 'Saved in-progress state must remain intact');
console.log("  ✓ Archive play cleanly isolated from daily status, in-progress state, and daily stats");

console.log("\n✅ ALL FOOTYSTORAGE TESTS PASSED SUCCESSFULLY!");
