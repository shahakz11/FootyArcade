'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _map: map,
  };
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay: Number(delay) || 0 });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    get pendingCount() {
      return timers.size;
    },
    getPendingDelays() {
      return Array.from(timers.values()).map((t) => t.delay);
    },
    flushAll() {
      let guard = 0;
      while (timers.size > 0 && guard < 40) {
        guard++;
        const first = timers.entries().next();
        if (first.done) break;
        const [id, entry] = first.value;
        timers.delete(id);
        entry.fn();
      }
    },
  };
}

function createFakeElement(tag, doc) {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const children = [];
  let _innerHTML = '';

  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    type: '',
    disabled: false,
    textContent: '',
    dataset: {},
    style: { setProperty: () => {} },
    parentNode: null,
    children,
    onclick: null,
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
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
    set className(val) {
      classes.clear();
      String(val || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get innerHTML() {
      return _innerHTML;
    },
    set innerHTML(html) {
      _innerHTML = String(html || '');
      children.length = 0;
      const idMatches = _innerHTML.matchAll(
        /<(button|div|span|h3|h4|p|strong|img)\b[^>]*\bid="([^"]+)"/gi
      );
      for (const m of idMatches) {
        const child = createFakeElement(m[1], doc);
        child.id = m[2];
        child.parentNode = el;
        children.push(child);
      }
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      if (!el.parentNode) return;
      const idx = el.parentNode.children.indexOf(el);
      if (idx !== -1) el.parentNode.children.splice(idx, 1);
      el.parentNode = null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return attrs[k] ?? null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    contains(target) {
      if (target === el) return true;
      return children.some((ch) => ch.contains?.(target));
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    click() {
      const evt = { stopPropagation: () => {}, preventDefault: () => {}, target: el };
      if (typeof el.onclick === 'function') el.onclick(evt);
      (listeners.click || []).slice().forEach((fn) => fn(evt));
    },
    focus() {
      if (doc) doc.activeElement = el;
    },
    closest() {
      return null;
    },
    querySelector(sel) {
      return findFirst(el, sel);
    },
    querySelectorAll(sel) {
      const out = [];
      collectAll(el, sel, out);
      return out;
    },
  };
  return el;
}

function matchesSingleSel(node, rawSel) {
  if (!node || !rawSel) return false;
  const sel = rawSel.trim();
  if (!sel) return false;
  const attrMatch = sel.match(/^([^[]+)\[([^=\]]+)(?:="([^"]*)")?\]$/);
  if (attrMatch) {
    if (!matchesSingleSel(node, attrMatch[1])) return false;
    const actual = node.getAttribute?.(attrMatch[2]);
    return attrMatch[3] === undefined ? actual !== null : actual === attrMatch[3];
  }
  if (sel.startsWith('#')) return node.id === sel.slice(1);
  if (sel.startsWith('.')) return node.classList?.contains(sel.slice(1));
  return node.tagName === sel.toUpperCase();
}

function matchesSel(node, sel) {
  if (!node || !sel) return false;
  return String(sel)
    .split(',')
    .some((part) => matchesSingleSel(node, part));
}

function findFirst(root, sel) {
  for (const ch of root.children || []) {
    if (matchesSel(ch, sel)) return ch;
    const nested = findFirst(ch, sel);
    if (nested) return nested;
  }
  return null;
}

function collectAll(root, sel, out) {
  for (const ch of root.children || []) {
    if (matchesSel(ch, sel)) out.push(ch);
    collectAll(ch, sel, out);
  }
}

function loadRuntimeHarness({ fetchHandler, pathname = '/games/top_transfers.html' } = {}) {
  const uiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const kitCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
  const timers = createFakeTimers();
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  localStorage.setItem('playmaker_cookie_consent', 'granted');

  const winListeners = {};
  const docListeners = {};
  const beaconPayloads = [];
  const gtagEvents = [];
  const doc = {};
  const body = createFakeElement('body', doc);
  const head = createFakeElement('head', doc);

  Object.assign(doc, {
    readyState: 'loading',
    hidden: false,
    visibilityState: 'visible',
    referrer: '',
    documentElement: { lang: 'en', style: { setProperty: () => {} } },
    body,
    head,
    activeElement: null,
    addEventListener: (type, fn) => {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent: (evt) => {
      (docListeners[evt.type] || []).slice().forEach((fn) => fn(evt));
    },
    getElementById: (id) => findFirst(body, `#${id}`),
    querySelector: (sel) => findFirst(body, sel),
    querySelectorAll: (sel) => {
      const out = [];
      collectAll(body, sel, out);
      return out;
    },
    createElement: (tag) => createFakeElement(tag, doc),
  });

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    URL,
    URLSearchParams,
    AbortController,
    location: {
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      pathname,
      href: `https://playmaker.best${pathname}`,
      search: '',
      hash: '',
    },
    navigator: {
      userAgent: 'node-test',
      sendBeacon: (url, data) => {
        beaconPayloads.push({ url, data: JSON.parse(String(data)) });
        return true;
      },
    },
    gtag: (cmd, name, params) => {
      if (cmd === 'event') gtagEvents.push({ name, params });
    },
    fetch: (url, opts) => {
      if (typeof fetchHandler === 'function') return fetchHandler(url, opts);
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ accepted: false, reason: 'Rejected' })),
      });
    },
    addEventListener: (type, fn) => {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent: (evt) => {
      (winListeners[evt.type] || []).slice().forEach((fn) => fn(evt));
    },
    localStorage,
    sessionStorage,
    document: doc,
    window: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(uiCode, sandbox, { filename: 'games/footy-ui.js' });
  vm.runInContext(kitCode, sandbox, { filename: 'games/footy-engine-kit.js' });

  return {
    FootyUI: sandbox.window.FootyUI,
    FootyEngineKit: sandbox.window.FootyEngineKit,
    timers,
    document: doc,
    window: sandbox,
    winListeners,
    localStorage,
    beaconPayloads,
    gtagEvents,
  };
}

function testUnloadFlushSingleRecordAndBeacon() {
  const {
    FootyUI,
    timers,
    window: win,
    winListeners,
    beaconPayloads,
    gtagEvents,
  } = loadRuntimeHarness();
  const varState = FootyUI.getVarState();
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  const storage = new FootyUI.FootyStorage('top_transfers');
  const puzzleNum = 42;
  let gameOver = false;
  let endCalls = 0;
  let livesCtrl;

  const endGame = () => {
    if (gameOver) return;
    endCalls++;
    gameOver = true;
    varLifecycle.clearPendingLoss();
    storage.recordResult(puzzleNum, false, 3, 10, false, 'loss');
  };

  const varLifecycle = FootyUI.createVarLifecycleController({
    isGameOver: () => gameOver,
    getLivesCtrl: () => livesCtrl,
    onEndGame: endGame,
    onPendingLossStart: () => storage.markPendingLoss(puzzleNum, { score: 3, lives: 0 }, false),
    onPendingLossClear: () => storage.clearPendingLoss(puzzleNum, false),
  });

  livesCtrl = new FootyUI.FootyLives({
    initial: 1,
    isGameOver: () => gameOver,
    onDead: () => {
      if (!varLifecycle.isAutoDeadSuppressed() && !gameOver) endGame();
    },
  });

  const beforePagehideCount = (winListeners.pagehide || []).length;
  const beforeUnloadCount = (winListeners.beforeunload || []).length;

  // Final-life miss starts pending loss, marks storage, and registers unload listeners
  const res = varLifecycle.handleLifeLoss({
    livesCtrl,
    guessName: 'Wrong Player',
    onEndGame: endGame,
    delayMs: 5800,
  });
  assert.strictEqual(res.isFinalLife, true);
  assert.strictEqual(res.varAvailable, true);
  assert.strictEqual(endCalls, 0);
  assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), true);
  assert.strictEqual((winListeners.pagehide || []).length, beforePagehideCount + 1);
  assert.strictEqual((winListeners.beforeunload || []).length, beforeUnloadCount + 1);

  // Fire pagehide followed immediately by beforeunload
  win.dispatchEvent({ type: 'pagehide' });
  win.dispatchEvent({ type: 'beforeunload' });

  assert.strictEqual(
    endCalls,
    1,
    'Pending loss must flush exactly once across pagehide + beforeunload'
  );
  assert.strictEqual(gameOver, true);
  assert.strictEqual(
    timers.getPendingDelays().includes(5800),
    false,
    'Flush must clear pending 5800ms VAR deferral timer'
  );
  timers.flushAll();
  assert.strictEqual(endCalls, 1, 'Flushing remaining timers must not double-trigger endGame');
  assert.strictEqual(
    (winListeners.pagehide || []).length,
    beforePagehideCount,
    'Flush must remove pagehide listener'
  );
  assert.strictEqual(
    (winListeners.beforeunload || []).length,
    beforeUnloadCount,
    'Flush must remove beforeunload listener'
  );

  // Storage must have completed loss and cleared in-progress/pendingLoss
  const recorded = storage.getPuzzleResult(puzzleNum, false);
  assert.ok(recorded, 'Completed loss must be recorded in FootyStorage');
  assert.strictEqual(recorded.won, false);
  assert.strictEqual(recorded.outcome, 'loss');
  assert.strictEqual(storage.getInProgress(puzzleNum, false), null);
  assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), false);

  // Analytics must have emitted exactly one game_end via sendBeacon and GA4 beacon transport
  const beaconGameEnds = beaconPayloads.flatMap((p) =>
    (p.data?.events || []).filter((e) => e.eventName === 'game_end')
  );
  assert.strictEqual(beaconGameEnds.length, 1, 'Exactly one game_end beacon must be dispatched');
  const gtagGameEnds = gtagEvents.filter((e) => e.name === 'game_end');
  assert.strictEqual(gtagGameEnds.length, 1, 'Exactly one GA4 game_end must be emitted');
  assert.strictEqual(gtagGameEnds[0].params.transport_type, 'beacon');

  console.log(
    '  ✓ Unload flush (pagehide/beforeunload) confirms once, records loss, and sends 1 game_end beacon'
  );
}

function testSolveTimerDoesNotOverwritePendingLoss() {
  const { FootyUI, document: doc, window: win } = loadRuntimeHarness();
  const varState = FootyUI.getVarState();
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  let pauseSaves = 0;
  const solveTimer = FootyUI.createSolveTimer({
    onPauseSave: () => {
      pauseSaves++;
    },
  });
  solveTimer.start();

  // Normal visibility hide triggers onPauseSave
  doc.hidden = true;
  doc.dispatchEvent({ type: 'visibilitychange' });
  assert.strictEqual(pauseSaves, 1, 'Normal hide must trigger onPauseSave');
  doc.hidden = false;
  doc.dispatchEvent({ type: 'visibilitychange' });

  // While pending VAR loss is active, neither visibilitychange nor pagehide may trigger onPauseSave
  const livesCtrl = new FootyUI.FootyLives({ initial: 1 });
  livesCtrl.lose(1, { deferDead: true });

  doc.hidden = true;
  doc.dispatchEvent({ type: 'visibilitychange' });
  win.dispatchEvent({ type: 'pagehide' });
  assert.strictEqual(
    pauseSaves,
    1,
    'createSolveTimer must NOT call onPauseSave while a pending loss is active'
  );

  // Once VAR restores a life, pause saves work again
  livesCtrl.add(1, 'var');
  doc.dispatchEvent({ type: 'visibilitychange' });
  assert.strictEqual(pauseSaves, 2, 'Pause saves resume after VAR overturn restores a life');

  solveTimer.destroy();
  console.log(
    '  ✓ createSolveTimer skips onPauseSave during pending VAR loss on visibilitychange and pagehide'
  );
}

function testProvisionalPendingLossRecoveryAndVarOverturn() {
  const { FootyUI, FootyEngineKit, winListeners } = loadRuntimeHarness();
  const varState = FootyUI.getVarState();
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  const storage = new FootyUI.FootyStorage('anyone_but');
  const puzzleNum = 77;

  // 1. Simulate force-close after provisional pendingLoss saved (no unload event)
  storage.markPendingLoss(
    puzzleNum,
    { score: 4, lives: 0, guessedPlayers: ['P1', 'P2', 'P3', 'P4'] },
    false
  );
  assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), true);

  // Accidental zero-life save without pendingLoss: false must preserve pendingLoss
  storage.saveInProgress(puzzleNum, { score: 4, lives: 0 }, false);
  assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), true);

  // On reload, createPersistenceLifecycle restores state with auto-dead suppressed, then finalizes once
  let gameOver = false;
  let restoredScore = 0;
  let endCalls = 0;
  let scoreAtEnd = -1;
  let livesCtrl;
  const varLifecycle = FootyUI.createVarLifecycleController({
    isGameOver: () => gameOver,
    getLivesCtrl: () => livesCtrl,
    onEndGame: () => endGame(),
  });
  const endGame = () => {
    if (gameOver) return;
    endCalls++;
    scoreAtEnd = restoredScore;
    gameOver = true;
    storage.recordResult(puzzleNum, false, restoredScore, 10, false, 'loss');
  };
  livesCtrl = new FootyUI.FootyLives({
    initial: 3,
    isGameOver: () => gameOver,
    onDead: () => {
      if (!varLifecycle.isAutoDeadSuppressed() && !gameOver) endGame();
    },
  });

  const persistence = FootyEngineKit.createPersistenceLifecycle({
    storage: () => storage,
    gameId: 'anyone_but',
    puzzleNum: () => puzzleNum,
    isBackInTime: () => false,
    isGameOver: () => gameOver,
    varLifecycle: () => varLifecycle,
    onPendingLoss: () => endGame(),
    buildState: () => ({ score: restoredScore, lives: livesCtrl.get() }),
    onRestoreInProgress: (saved) => {
      // Simulate engines calling livesCtrl.set(0) BEFORE restoring score
      livesCtrl.set(saved.lives);
      restoredScore = saved.score;
    },
  });

  assert.strictEqual(persistence.restore(), true);
  assert.strictEqual(endCalls, 1, 'Pending loss reload recovery must finalize loss once');
  assert.strictEqual(
    scoreAtEnd,
    4,
    'Full board state (score) must be restored BEFORE finalizing pending loss'
  );
  assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), false);
  assert.ok(storage.getPuzzleResult(puzzleNum, false), 'Loss must be persisted in history');

  // 2. VAR approval clears provisional pendingLoss, restores 1 life, and removes unload listeners
  const storage2 = new FootyUI.FootyStorage('club_connect');
  const p2 = 88;
  let over2 = false;
  let end2 = 0;
  const lives2 = new FootyUI.FootyLives({
    initial: 1,
    isGameOver: () => over2,
    onDead: () => {
      if (!vl2.isAutoDeadSuppressed() && !over2) {
        over2 = true;
        end2++;
      }
    },
  });
  const vl2 = FootyUI.createVarLifecycleController({
    isGameOver: () => over2,
    getLivesCtrl: () => lives2,
    onEndGame: () => {
      over2 = true;
      end2++;
    },
    onPendingLossStart: () => storage2.markPendingLoss(p2, { lives: 0 }, false),
    onPendingLossClear: () => storage2.clearPendingLoss(p2, false),
  });
  const basePh = (winListeners.pagehide || []).length;
  vl2.handleLifeLoss({ livesCtrl: lives2, guessName: 'Arsenal', delayMs: 5800 });
  assert.strictEqual(storage2.hasPendingLoss(p2, false), true);
  assert.strictEqual((winListeners.pagehide || []).length, basePh + 1);

  const approved = vl2.guardApproval({
    isGameOver: () => over2,
    res: { accepted: true },
    onApprove: () => {
      lives2.add(1, 'var');
      return true;
    },
  });
  assert.strictEqual(approved, true);
  assert.strictEqual(lives2.get(), 1);
  assert.strictEqual(storage2.hasPendingLoss(p2, false), false);
  assert.strictEqual((winListeners.pagehide || []).length, basePh);
  assert.strictEqual(end2, 0);

  console.log('  ✓ Provisional pendingLoss reload recovery and VAR overturn cleanup verified');
}

async function testImmediateFinalizationOnRejectedVarModalClose() {
  const {
    FootyUI,
    timers,
    document: doc,
  } = loadRuntimeHarness({
    fetchHandler: () =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ accepted: false, reason: 'Not verified' })),
      }),
  });
  const varState = FootyUI.getVarState();
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  let deadCalls = 0;
  let gameOver = false;
  const livesCtrl = new FootyUI.FootyLives({
    initial: 1,
    isGameOver: () => gameOver,
    onDead: () => {
      deadCalls++;
      gameOver = true;
    },
  });
  const varLifecycle = FootyUI.createVarLifecycleController({
    isGameOver: () => gameOver,
    getLivesCtrl: () => livesCtrl,
    onEndGame: () => {
      deadCalls++;
      gameOver = true;
    },
  });

  varLifecycle.handleLifeLoss({ livesCtrl, guessName: 'Bad Guess', delayMs: 5800 });
  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Wrong guess',
    guess: 'Bad Guess',
    gameId: 'top_transfers',
    livesCtrl,
    onVarRejected: () => varLifecycle.handleRejection(),
  });

  // Open VAR review from final-life prompt
  doc.querySelector('#fa-feedback-var-btn').click();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(deadCalls, 0, 'Rejected VAR must wait until player closes VAR modal');

  // Closing the rejected VAR modal must finalize IMMEDIATELY (before any timer flushes!)
  doc.querySelector('#var-dismiss-btn').click();
  assert.strictEqual(
    deadCalls,
    1,
    'Closing rejected VAR modal must finalize defeat synchronously with zero timer wait'
  );
  const pendingDelays = timers.getPendingDelays();
  assert.strictEqual(pendingDelays.includes(5800), false, 'Must not leave 5800ms deferral timer');
  assert.strictEqual(
    pendingDelays.includes(1000),
    false,
    'Must not schedule 1000ms rejection timer'
  );
  assert.strictEqual(pendingDelays.includes(200), false, 'Must not schedule 200ms dismiss timer');
  timers.flushAll();
  assert.strictEqual(deadCalls, 1, 'Flushing remaining timers must not double-trigger endGame');

  console.log('  ✓ Rejected VAR modal close finalizes immediately with zero timer delay');
}

function testAllEightVarModesWired() {
  const engineFiles = [
    'games/footy-top10-engine.js',
    'src/engines/anyone_but.js',
    'src/engines/club_connect.js',
    'src/engines/passport_fc.js',
    'src/engines/player_chain.js',
    'src/engines/this_and_that.js',
    'src/engines/transfer_destination.js',
  ];

  for (const relPath of engineFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert(
      /onPendingLossStart\s*:/.test(src),
      `${relPath} must wire onPendingLossStart on createVarLifecycleController`
    );
    assert(
      /onPendingLossClear\s*:/.test(src),
      `${relPath} must wire onPendingLossClear on createVarLifecycleController`
    );
    assert(
      /onPendingLoss\s*:|saved\.pendingLoss/.test(src),
      `${relPath} must wire pendingLoss reload recovery`
    );
  }

  console.log(
    '  ✓ All 8 VAR-enabled modes wire pendingLoss persistence, clearing, and reload recovery'
  );
}

(async function main() {
  console.log('=== Testing VAR Unload Flush, SolveTimer Guard & Pending-Loss Recovery ===');
  testUnloadFlushSingleRecordAndBeacon();
  testSolveTimerDoesNotOverwritePendingLoss();
  testProvisionalPendingLossRecoveryAndVarOverturn();
  await testImmediateFinalizationOnRejectedVarModalClose();
  testAllEightVarModesWired();
  console.log('\n✅ All VAR unload flush & pending-loss recovery tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
