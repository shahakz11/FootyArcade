'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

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
    const base = attrMatch[1];
    const attrName = attrMatch[2];
    const attrVal = attrMatch[3];
    if (!matchesSingleSel(node, base)) return false;
    const actual = node.getAttribute?.(attrName);
    return attrVal === undefined ? actual !== null : actual === attrVal;
  }
  if (sel.includes(':not(')) {
    const base = sel.split(':not(')[0];
    if (base && !matchesSingleSel(node, base)) return false;
    if (sel.includes(':not([disabled])') && node.disabled) return false;
    if (sel.includes(':not([tabindex="-1"])') && node.getAttribute?.('tabindex') === '-1')
      return false;
    return true;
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

function loadFootyUIHarness(fetchHandler) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
  const timers = createFakeTimers();
  const doc = {};
  const body = createFakeElement('body', doc);
  const head = createFakeElement('head', doc);

  const docListeners = {};
  Object.assign(doc, {
    readyState: 'loading',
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
    URLSearchParams,
    AbortController: typeof AbortController !== 'undefined' ? AbortController : undefined,
    fetch: (url, opts) => {
      if (typeof fetchHandler === 'function') return fetchHandler(url, opts);
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ accepted: false })),
      });
    },
    location: {
      hostname: 'localhost',
      pathname: '/games/top_transfers.html',
      href: 'http://localhost/games/top_transfers.html',
      search: '',
    },
    navigator: { userAgent: 'node-test' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: doc,
    window: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'games/footy-ui.js' });

  return { FootyUI: sandbox.window.FootyUI, timers, document: doc };
}

function testFootyLivesPendingDeadLifecycle() {
  const { FootyUI } = loadFootyUIHarness();

  // 1. Default synchronous onDead() preserved for non-VAR / non-deferred callers
  let syncDeadCalls = 0;
  const syncLives = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => syncDeadCalls++,
  });
  syncLives.lose(1);
  assert.strictEqual(syncLives.get(), 0);
  assert.strictEqual(syncDeadCalls, 1, 'Default lose() must invoke onDead synchronously');
  assert.strictEqual(syncLives.hasPendingDead(), false);

  // 2. Deferred final-life loss holds onDead until confirmDead()
  let deferredDeadCalls = 0;
  const deferredLives = new FootyUI.FootyLives({
    initial: 2,
    onDead: () => deferredDeadCalls++,
  });
  deferredLives.lose(1, { deferDead: true });
  assert.strictEqual(deferredLives.get(), 1);
  assert.strictEqual(
    deferredLives.hasPendingDead(),
    false,
    'Non-final life must not set pendingDead'
  );
  assert.strictEqual(deferredDeadCalls, 0);

  deferredLives.lose(1, { deferDead: true });
  assert.strictEqual(deferredLives.get(), 0);
  assert.strictEqual(deferredLives.isDead(), true);
  assert.strictEqual(deferredLives.hasPendingDead(), true);
  assert.strictEqual(
    deferredDeadCalls,
    0,
    'Deferred final-life loss must not fire onDead synchronously'
  );

  assert.strictEqual(deferredLives.confirmDead(), true);
  assert.strictEqual(deferredDeadCalls, 1, 'confirmDead() must fire onDead once');
  assert.strictEqual(deferredLives.hasPendingDead(), false);
  assert.strictEqual(deferredLives.confirmDead(), false, 'Repeated confirmDead() must be a no-op');
  assert.strictEqual(deferredDeadCalls, 1);

  // 3. add() raising lives above 0 automatically cancels pendingDead
  let savedDeadCalls = 0;
  const savedLives = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => savedDeadCalls++,
  });
  savedLives.lose(1, { deferDead: true });
  assert.strictEqual(savedLives.hasPendingDead(), true);
  savedLives.add(1, 'var');
  assert.strictEqual(savedLives.get(), 1);
  assert.strictEqual(savedLives.hasPendingDead(), false, 'add() must cancel pendingDead');
  assert.strictEqual(savedLives.confirmDead(), false);
  assert.strictEqual(savedDeadCalls, 0);

  // 4. cancelPendingDead() clears pending state without firing onDead
  let cancelDeadCalls = 0;
  const cancelLives = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => cancelDeadCalls++,
  });
  cancelLives.lose(1, { deferDead: true });
  assert.strictEqual(cancelLives.hasPendingDead(), true);
  cancelLives.cancelPendingDead();
  assert.strictEqual(cancelLives.hasPendingDead(), false);
  assert.strictEqual(cancelLives.confirmDead(), false);
  assert.strictEqual(cancelDeadCalls, 0);

  console.log('  ✓ FootyLives pending-loss lifecycle transitions verified');
}

function testShowFeedbackDeferralAndExpiration() {
  const { FootyUI, timers, document } = loadFootyUIHarness();
  const varState = FootyUI.getVarState();

  const mainEl = document.createElement('main');
  document.body.appendChild(mainEl);

  // 1. Final-life wrong guess with VAR token opens an untimed FootyDialog focused on Check VAR
  varState.tokens = 1;
  varState.successfulUses = 0;
  varState.checkedPlayers.clear();

  let deadCalls = 0;
  const livesCtrl = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => deadCalls++,
  });
  const varLifecycle = FootyUI.createVarLifecycleController({
    getLivesCtrl: () => livesCtrl,
    defaultDelayMs: 5800,
  });
  varLifecycle.handleLifeLoss({ livesCtrl, guessName: 'Player X' });

  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Wrong guess',
    guess: 'Player X',
    gameId: 'top_transfers',
    livesCtrl,
  });

  const backdrop = document.querySelector('.fa-feedback-backdrop');
  assert.ok(backdrop, 'Final-life feedback backdrop must be mounted');
  assert.strictEqual(backdrop.getAttribute('role'), 'dialog', 'Final-life prompt must be a dialog');
  assert.strictEqual(
    backdrop.getAttribute('aria-modal'),
    'true',
    'Final-life prompt must be modal'
  );
  assert.strictEqual(
    backdrop.getAttribute('data-var-defer'),
    'true',
    'Final-life prompt must set data-var-defer="true"'
  );
  assert.strictEqual(
    document.activeElement?.id,
    'fa-feedback-var-btn',
    'Focus must move immediately to #fa-feedback-var-btn'
  );
  assert.ok(document.querySelector('#fa-feedback-end-btn'), 'End Match button must be rendered');
  assert.strictEqual(
    mainEl.getAttribute('aria-hidden'),
    'true',
    'Background siblings must be marked inert/aria-hidden while final-life dialog is open'
  );

  // Flushing timers (including the 5800ms schedulePendingLoss fallback) must NOT dismiss or end match
  timers.flushAll();
  assert.strictEqual(deadCalls, 0, 'Final-life VAR prompt must not auto-expire or fire onDead');
  assert.ok(
    document.querySelector('.fa-feedback-backdrop[data-var-defer="true"]'),
    'Final-life VAR prompt must remain mounted until user acts'
  );

  // Activating End Match closes the dialog, restores background state, and triggers onDead immediately
  document.querySelector('#fa-feedback-end-btn').click();
  assert.strictEqual(deadCalls, 1, 'Activating End Match must confirmDead immediately');
  assert.strictEqual(
    document.querySelector('.fa-feedback-backdrop'),
    null,
    'End Match must remove .fa-feedback-backdrop'
  );
  assert.strictEqual(
    mainEl.getAttribute('aria-hidden'),
    null,
    'Closing final-life dialog must restore background aria-hidden/inert state'
  );

  // 2. Pressing Escape on final-life VAR prompt also closes dialog and triggers onDead immediately
  let escDeadCalls = 0;
  const escLives = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => escDeadCalls++,
  });
  escLives.lose(1, { deferDead: true });
  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Wrong guess',
    guess: 'Player Esc',
    gameId: 'top_transfers',
    livesCtrl: escLives,
  });
  assert.strictEqual(document.activeElement?.id, 'fa-feedback-var-btn');
  document.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(escDeadCalls, 1, 'Pressing Escape must confirmDead immediately');
  assert.strictEqual(
    document.querySelector('.fa-feedback-backdrop'),
    null,
    'Pressing Escape must remove .fa-feedback-backdrop'
  );
  assert.strictEqual(
    mainEl.getAttribute('aria-hidden'),
    null,
    'Pressing Escape must restore background aria-hidden/inert state'
  );

  // 3. Mid-match (non-final-life) wrong guess stays non-modal and auto-dismisses
  const midLives = new FootyUI.FootyLives({ initial: 3 });
  midLives.lose(1, { deferDead: false });
  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Wrong guess',
    guess: 'Player Mid',
    gameId: 'top_transfers',
    livesCtrl: midLives,
  });
  const midBackdrop = document.querySelector('.fa-feedback-backdrop');
  assert.ok(midBackdrop, 'Mid-match feedback banner must be rendered');
  assert.strictEqual(midBackdrop.getAttribute('role'), null, 'Mid-match card must stay non-modal');
  assert.strictEqual(
    document.querySelector('#fa-feedback-end-btn'),
    null,
    'Mid-match card must not render End Match button'
  );
  timers.flushAll();
  assert.strictEqual(
    document.querySelector('.fa-feedback-backdrop'),
    null,
    'Mid-match feedback card must auto-dismiss'
  );

  // 4. With 0 VAR tokens left, showFeedback confirms pending defeat immediately
  varState.tokens = 0;
  let noTokenDeadCalls = 0;
  const noTokenLives = new FootyUI.FootyLives({
    initial: 1,
    onDead: () => noTokenDeadCalls++,
  });
  noTokenLives.lose(1, { deferDead: true });
  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Wrong guess',
    guess: 'Player Y',
    gameId: 'top_transfers',
    livesCtrl: noTokenLives,
  });
  assert.strictEqual(
    noTokenDeadCalls,
    1,
    'showFeedback with 0 VAR tokens must confirm pending defeat immediately'
  );

  console.log(
    '  ✓ showFeedback final-life FootyDialog, Escape/End Match, mid-match auto-dismiss, and no-token confirmation verified'
  );
}

async function testStartVarReviewOutcomesWithFootyLives() {
  // 1. Upheld appeal restores life and does NOT trigger onDead on modal close
  {
    const { FootyUI, timers, document } = loadFootyUIHarness(() =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ accepted: true, reason: 'Verified' })),
      })
    );
    const varState = FootyUI.getVarState();
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();

    const mainEl = document.createElement('main');
    document.body.appendChild(mainEl);

    let deadCalls = 0;
    const livesCtrl = new FootyUI.FootyLives({ initial: 1, onDead: () => deadCalls++ });
    livesCtrl.lose(1, { deferDead: true });

    FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT!',
      message: 'Wrong guess',
      guess: 'Upheld Player',
      gameId: 'top_transfers',
      livesCtrl,
      onVarAccepted: () => {
        livesCtrl.add(1, 'var');
        return true;
      },
    });

    assert.strictEqual(document.activeElement?.id, 'fa-feedback-var-btn');
    document.querySelector('#fa-feedback-var-btn').click();
    assert.strictEqual(
      document.querySelector('.fa-feedback-backdrop'),
      null,
      'Activating Check VAR must close and remove the final-life prompt before VAR review'
    );
    assert.ok(
      document.querySelector('.fa-var-modal-backdrop'),
      'Activating Check VAR must open .fa-var-modal-backdrop'
    );
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(livesCtrl.get(), 1, 'Upheld appeal must restore 1 life');
    assert.strictEqual(livesCtrl.hasPendingDead(), false);

    document.querySelector('#var-dismiss-btn').click();
    timers.flushAll();
    assert.strictEqual(deadCalls, 0, 'Upheld appeal must NOT trigger onDead after modal close');
    assert.strictEqual(
      mainEl.getAttribute('aria-hidden'),
      null,
      'No stale inert/aria-hidden attribute may remain on body siblings after VAR modal closes'
    );
  }

  // 2. Client-side rejection (onVarAccepted returns false) confirms dead on modal close
  {
    const { FootyUI, timers, document } = loadFootyUIHarness(() =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ accepted: true, fee: '10M' })),
      })
    );
    const varState = FootyUI.getVarState();
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();

    let deadCalls = 0;
    const livesCtrl = new FootyUI.FootyLives({ initial: 1, onDead: () => deadCalls++ });
    livesCtrl.lose(1, { deferDead: true });

    FootyUI.startVarReview({
      guess: 'Below Cutoff Player',
      gameId: 'top_transfers',
      livesCtrl,
      onVarAccepted: () => false,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(deadCalls, 0, 'Client-side rejection must wait for VAR modal dismissal');

    document.querySelector('#var-dismiss-btn').click();
    timers.flushAll();
    assert.strictEqual(
      deadCalls,
      1,
      'Client-side rejection must confirmDead after VAR modal closes'
    );
  }

  // 3. Technical error keeps defeat paused for Retry VAR, and confirms dead if closed without retry
  {
    let attempt = 0;
    const { FootyUI, timers, document } = loadFootyUIHarness((_url, fetchOpts) => {
      if (fetchOpts && fetchOpts.method === 'POST') {
        attempt++;
      }
      return Promise.reject(new Error('Network down'));
    });
    const varState = FootyUI.getVarState();
    varState.tokens = 1;
    varState.successfulUses = 0;
    varState.checkedPlayers.clear();

    let deadCalls = 0;
    const livesCtrl = new FootyUI.FootyLives({ initial: 1, onDead: () => deadCalls++ });
    livesCtrl.lose(1, { deferDead: true });

    FootyUI.startVarReview({
      guess: 'Retry Player',
      gameId: 'player_chain',
      livesCtrl,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(deadCalls, 0, 'Error modal must keep pending defeat paused');

    const retryBtn = document.querySelector('#var-retry-btn');
    assert.ok(retryBtn, 'Technical error modal must render #var-retry-btn');
    retryBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(attempt, 2, 'Clicking Retry VAR must re-run the VAR request');
    assert.strictEqual(deadCalls, 0, 'Clicking Retry VAR must NOT trigger onDead');

    document.querySelector('#var-dismiss-btn').click();
    timers.flushAll();
    assert.strictEqual(deadCalls, 1, 'Closing error modal without retrying must confirmDead');
  }

  console.log('  ✓ startVarReview upheld, client-rejected, and error/retry flows verified');
}

function testAllEightModesPassLivesCtrlAndBlockPendingGuesses() {
  const engineFiles = [
    'games/footy-top10-engine.js',
    'src/engines/player_chain.js',
    'src/engines/passport_fc.js',
    'src/engines/this_and_that.js',
    'src/engines/anyone_but.js',
    'src/engines/transfer_destination.js',
    'src/engines/club_connect.js',
  ];

  for (const relPath of engineFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert(
      /FootyUI\.showFeedback\(\{[\s\S]*?\blivesCtrl\b[\s\S]*?\}\);/.test(src),
      `${relPath} must pass livesCtrl into FootyUI.showFeedback()`
    );
    assert(
      /async function submitGuess\(\)\s*\{[\s\S]{0,220}livesCtrl\.isDead\(\)/.test(src),
      `${relPath} submitGuess() must block extra guesses when livesCtrl.isDead()`
    );
  }

  console.log('  ✓ All 8 VAR modes pass livesCtrl to showFeedback and block guesses at 0 lives');
}

(async function main() {
  console.log('=== Testing FootyLives Pending-Loss Deferral & VAR Coordination ===');
  testFootyLivesPendingDeadLifecycle();
  testShowFeedbackDeferralAndExpiration();
  await testStartVarReviewOutcomesWithFootyLives();
  testAllEightModesPassLivesCtrlAndBlockPendingGuesses();
  console.log('\n✅ All FootyLives & VAR deferral tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
