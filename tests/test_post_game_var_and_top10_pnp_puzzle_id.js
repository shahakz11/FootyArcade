'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_SRC = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const TOP10_SRC = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'), 'utf8');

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
    value: '',
    disabled: false,
    textContent: '',
    dataset: {},
    style: {
      display: '',
      setProperty(k, v) {
        this[k] = v;
      },
    },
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
      if (k === 'id') el.id = String(v);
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

function matchesSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel.includes(',')) return sel.split(',').some((p) => matchesSelector(el, p.trim()));
  const attrMatch = sel.match(/^(\.[\w-]+)\[([\w-]+)="([^"]+)"\]$/);
  if (attrMatch) {
    return (
      el.classList.contains(attrMatch[1].slice(1)) && el.getAttribute(attrMatch[2]) === attrMatch[3]
    );
  }
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
  return el.tagName === sel.toUpperCase();
}

function findFirst(root, sel) {
  for (const ch of root.children || []) {
    if (matchesSelector(ch, sel)) return ch;
    const nested = findFirst(ch, sel);
    if (nested) return nested;
  }
  return null;
}

function collectAll(root, sel, out) {
  for (const ch of root.children || []) {
    if (matchesSelector(ch, sel)) out.push(ch);
    collectAll(ch, sel, out);
  }
}

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}

function createFootyUISandbox() {
  const fetchCalls = [];
  const elementsById = {};
  const doc = {
    readyState: 'loading',
    activeElement: null,
    hidden: false,
    documentElement: createFakeElement('html'),
    head: createFakeElement('head'),
    body: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      return elementsById[id] || null;
    },
    querySelector(sel) {
      return findFirst(doc.body, sel);
    },
    querySelectorAll(sel) {
      const out = [];
      collectAll(doc.body, sel, out);
      return out;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.body = createFakeElement('body', doc);

  function registerEl(id, tag = 'div') {
    const el = createFakeElement(tag, doc);
    el.id = id;
    elementsById[id] = el;
    doc.body.appendChild(el);
    return el;
  }

  registerEl('lives-counter', 'span');
  registerEl('fa-heart-icon', 'span');
  registerEl('add-life-btn', 'button');
  const wgSec = registerEl('wrong-guesses-section', 'section');
  wgSec.classList.add('hidden');
  const wgCont = createFakeElement('div', doc);
  wgCont.id = 'wrong-guesses-container';
  elementsById['wrong-guesses-container'] = wgCont;
  wgSec.appendChild(wgCont);

  const localStorage = createFakeStorage();
  const sessionStorage = createFakeStorage();

  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    document: doc,
    localStorage,
    sessionStorage,
    navigator: { onLine: true, userAgent: 'node-test' },
    location: {
      href: 'https://playmaker.test/games/top_transfers.html',
      pathname: '/games/top_transfers.html',
      search: '',
      hash: '',
    },
    fetch(url, init) {
      fetchCalls.push({ url, init });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ data: [] }),
        text: () => Promise.resolve(JSON.stringify({ accepted: false, reason: 'No match' })),
      });
    },
    AbortController: class {
      constructor() {
        this.signal = {};
      }
      abort() {}
    },
    FootyI18n: { tr: (_k, fb) => fb, t: (_k, fb) => fb },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  vm.runInNewContext(FOOTY_UI_SRC, ctx, { filename: 'games/footy-ui.js' });
  return { ctx, doc, fetchCalls, registerEl };
}

// ── 1. FootyWrongGuesses + FootyLives + startVarReview post-game guards ──
(function testPostGameVarGuardsAndFinalLifePreservation() {
  const { ctx, doc, fetchCalls } = createFootyUISandbox();
  const { FootyUI } = ctx;

  let gameOver = false;
  const livesCtrl = new FootyUI.FootyLives({
    counterId: 'lives-counter',
    heartId: 'fa-heart-icon',
    addBtnId: 'add-life-btn',
    initial: 2,
    isGameOver: () => gameOver,
    onDead: () => {
      gameOver = true;
    },
  });
  const wrongGuesses = new FootyUI.FootyWrongGuesses(
    'wrong-guesses-section',
    'wrong-guesses-container'
  );

  // Active match wrong guess -> Check VAR button rendered
  wrongGuesses.add({ Name: 'Lionel Messi', player_id: '10' });
  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Not on list',
    guess: 'Lionel Messi',
    player_id: '10',
    gameId: 'top_transfers',
    puzzleNum: 12,
    puzzleId: 'top_transfers_12',
    livesCtrl,
  });

  const sec = doc.getElementById('wrong-guesses-section');
  assert.strictEqual(
    sec.classList.contains('hidden'),
    false,
    'wrong-guesses section should be visible'
  );
  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-badge').length,
    1,
    '1 wrong-guess badge should render'
  );
  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-var-btn').length,
    1,
    'Check VAR button should render during active game'
  );
  assert.strictEqual(
    sec.querySelectorAll('.has-var-action').length,
    1,
    'Badge should have has-var-action during active game'
  );

  // End match -> refreshVarButtons removes Check VAR button & has-var-action, preserves badge history
  gameOver = true;
  wrongGuesses.refreshVarButtons();

  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-badge').length,
    1,
    'Wrong-guess badge must remain visible after endGame'
  );
  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-var-btn').length,
    0,
    'Zero .fa-wrong-var-btn controls should remain after endGame'
  );
  assert.strictEqual(
    sec.querySelectorAll('.has-var-action').length,
    0,
    'Zero badges should carry has-var-action after endGame'
  );

  // Calling startVarReview after gameOver exits early without consuming tokens, opening modal, or calling fetch
  const tokensBefore = FootyUI.getVarState().tokens;
  const checkedBefore = FootyUI.getVarState().checkedPlayers.size;
  FootyUI.startVarReview({
    guess: 'Lionel Messi',
    player_id: '10',
    gameId: 'top_transfers',
    puzzleNum: 12,
    puzzleId: 'top_transfers_12',
    livesCtrl,
  });
  assert.strictEqual(
    FootyUI.getVarState().tokens,
    tokensBefore,
    'varState.tokens must be preserved when gameOver is true'
  );
  assert.strictEqual(
    FootyUI.getVarState().checkedPlayers.size,
    checkedBefore,
    'checkedPlayers must not mutate when gameOver is true'
  );
  assert.strictEqual(
    doc.querySelectorAll('.fa-var-modal-backdrop').length,
    0,
    'No VAR modal should open when gameOver is true'
  );
  assert.strictEqual(
    fetchCalls.length,
    0,
    'Zero fetch calls should dispatch when gameOver is true'
  );

  // Also test explicit opts.isGameOver guard even when livesCtrl.isGameOver() is false
  gameOver = false;
  FootyUI.startVarReview({
    guess: 'Cristiano Ronaldo',
    player_id: '7',
    gameId: 'top_transfers',
    puzzleNum: 12,
    puzzleId: 'top_transfers_12',
    isGameOver: () => true,
  });
  assert.strictEqual(
    FootyUI.getVarState().tokens,
    1,
    'opts.isGameOver() must guard startVarReview'
  );
  assert.strictEqual(fetchCalls.length, 0, 'opts.isGameOver() must block fetch');

  // Standalone FootyWrongGuesses with opts.isGameOver predicate
  let standaloneOver = false;
  const standaloneWg = new FootyUI.FootyWrongGuesses(
    'wrong-guesses-section',
    'wrong-guesses-container',
    { isGameOver: () => standaloneOver }
  );
  standaloneWg.clear();
  standaloneWg.add(
    { Name: 'Luka Modric', player_id: '19' },
    {
      guess: 'Luka Modric',
      player_id: '19',
      gameId: 'top_transfers',
    }
  );
  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-var-btn').length,
    1,
    'Standalone WG renders VAR btn when active'
  );
  standaloneOver = true;
  standaloneWg.refreshVarButtons();
  assert.strictEqual(
    sec.querySelectorAll('.fa-wrong-var-btn').length,
    0,
    'Standalone WG removes VAR btn when isGameOver is true'
  );

  // Final-life deferred-loss VAR flow must still open normally when lives === 0, hasPendingDead() === true, gameOver === false
  FootyUI.resetVarState({ tokens: 1, successfulUses: 0, maxSuccess: 3, checkedPlayers: [] });
  gameOver = false;
  livesCtrl.set(1, { silent: true });
  livesCtrl.lose(1, { deferDead: true });
  assert.strictEqual(livesCtrl.get(), 0, 'Lives should be 0 on final life');
  assert.strictEqual(
    livesCtrl.hasPendingDead(),
    true,
    'hasPendingDead() must be true on deferred final life'
  );
  assert.strictEqual(gameOver, false, 'gameOver must still be false during deferred final life');

  FootyUI.showFeedback({
    isCorrect: false,
    title: 'INCORRECT!',
    message: 'Final life miss',
    guess: 'Neymar',
    player_id: '11',
    gameId: 'top_transfers',
    puzzleNum: 12,
    puzzleId: 'top_transfers_12',
    livesCtrl,
  });
  const finalLifeBackdrop = doc.querySelector('.fa-feedback-backdrop[data-var-defer="true"]');
  assert.ok(finalLifeBackdrop, 'Final-life deferred-loss VAR prompt must still render');
  const varBtn = finalLifeBackdrop.querySelector('#fa-feedback-var-btn');
  assert.ok(varBtn, 'Final-life VAR button must still render');
  varBtn.click();
  assert.strictEqual(
    doc.querySelectorAll('.fa-var-modal-backdrop').length,
    1,
    'Final-life VAR review modal must open normally'
  );
  const varPosts = fetchCalls.filter((c) => c.init?.method === 'POST');
  assert.strictEqual(varPosts.length, 1, 'Final-life VAR review must dispatch 1 VAR POST request');
  const postBody = JSON.parse(varPosts[0].init.body);
  assert.strictEqual(postBody.type, 'var_check');
  assert.strictEqual(postBody.guess, 'Neymar');
})();

// ── 2. games/footy-top10-engine.js: initialSoloPuzzleId restored on exitToSolo & endGame refreshes badges ──
(function testTop10SoloPuzzleIdRestorationAndEndGameRefresh() {
  const elements = {};
  const getOrCreate = (id) => {
    if (!elements[id]) {
      elements[id] = createFakeElement('div');
      elements[id].id = id;
    }
    return elements[id];
  };
  // Pre-seed required DOM nodes
  [
    'fa-guess-panel',
    'score-counter',
    'target-name',
    'total-rows-counter',
    'table-body',
    'guess-input',
    'autocomplete-list',
    'submit-btn',
    'give-up-btn',
    'modal-best',
    'bit-wrapper',
  ].forEach(getOrCreate);
  getOrCreate('autocomplete-list').classList.add('hidden');

  const feedbackCalls = [];
  let boundPnp = null;
  let refreshCalls = 0;
  let livesGameOverFn = null;
  const sessionStorage = createFakeStorage();

  const soloGameData = {
    name: 'Real Madrid',
    puzzle_num: 42,
    puzzle_id: 'solo_top_transfers_42',
    transfers: [
      {
        player_id: '1',
        player_name: 'Eden Hazard',
        fee: 115000000,
        from_club: 'Chelsea',
        year: 2019,
      },
      {
        player_id: '3',
        player_name: 'Gareth Bale',
        fee: 101000000,
        from_club: 'Tottenham',
        year: 2013,
      },
    ],
  };
  const pnpGameData = {
    name: 'Barcelona',
    puzzle_num: 99,
    puzzle_id: 'pnp_top_transfers_99',
    transfers: [
      {
        player_id: '2',
        player_name: 'Philippe Coutinho',
        fee: 135000000,
        from_club: 'Liverpool',
        year: 2018,
      },
    ],
  };

  let pnpActive = false;

  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    setTimeout: () => 1,
    clearTimeout: () => {},
    sessionStorage,
    localStorage: createFakeStorage(),
    document: {
      readyState: 'complete',
      getElementById: getOrCreate,
      createElement: (tag) => createFakeElement(tag),
      addEventListener() {},
      querySelectorAll: () => [],
    },
    FootyI18n: { tr: (_k, fb) => fb, t: (_k, fb) => fb },
    FootyEngineKit: {
      isPassAndPlayActive: () => pnpActive,
      bindPassAndPlay: (cfg) => {
        boundPnp = cfg;
      },
      onMatchEnd: () => {},
    },
    FootyUI: {
      initAccentColor: () => {},
      initGameNote: () => {},
      initDayNavigation: () => {},
      announceHint: () => {},
      announceReveal: () => {},
      scrollToElement: () => {},
      normalizeStr: (s) =>
        String(s || '')
          .trim()
          .toLowerCase(),
      isPlayerMatch: (a, b) => (a?.Name || a) === (b?.Name || b),
      buildBackInTimeLinks: () => [],
      renderOutcomeBadge: (s) => s,
      trackGuess: () => {},
      trackGiveUp: () => {},
      showGuessError: () => {},
      shakeElement: () => {},
      toast: () => {},
      confirm: (o) => o?.onConfirm?.(),
      showFeedback: (opts) => {
        feedbackCalls.push(opts);
      },
      createSolveTimer: () => ({ restore: () => {}, destroy: () => {} }),
      createVarLifecycleController: () => ({
        clearPendingLoss: () => {},
        isAutoDeadSuppressed: () => false,
        handleLifeLoss: ({ livesCtrl }) => {
          livesCtrl.lose(1);
          return { isFinalLife: false, varAvailable: false, isDead: livesCtrl.isDead() };
        },
        guardApproval: ({ onApprove, res }) => onApprove(res),
        handleRejection: () => {},
      }),
      FootyStorage: function () {
        this.getPuzzleResult = () => null;
        this.getInProgress = () => null;
        this.saveInProgress = () => {};
        this.recordResult = () => ({ streak: 1, bestStreak: 1 });
        this.getStats = () => ({ streak: 1, bestStreak: 1 });
      },
      FootyWrongGuesses: function () {
        const list = [];
        this.add = (p) => list.push(p);
        this.has = () => false;
        this.delete = () => {};
        this.clear = () => {
          list.length = 0;
        };
        this.getAll = () => list.slice();
        this.restore = () => {};
        this.refreshVarButtons = () => {
          refreshCalls += 1;
        };
      },
      FootyLives: function (opts) {
        let val = opts.initial;
        livesGameOverFn = opts.isGameOver;
        this.get = () => val;
        this.set = (n) => {
          val = n;
        };
        this.add = (n = 1) => {
          val += n;
        };
        this.lose = (n = 1) => {
          val = Math.max(0, val - n);
        };
        this.isDead = () => val <= 0;
        this.isGameOver = () => Boolean(opts.isGameOver?.());
      },
      FootyDropdown: function () {
        this.setData = () => {};
        this.getSelected = () => ({ Name: 'Lionel Messi', player_id: '10' });
        this.clearSelection = () => {};
        this.reset = () => {};
      },
      FootyModal: function () {
        this.show = () => {};
        this.hide = () => {};
      },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  const mockKit = ctx.FootyEngineKit;
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-engine-kit.js'), 'utf8'),
    ctx,
    { filename: 'games/footy-engine-kit.js' }
  );
  if (mockKit) Object.assign(ctx.FootyEngineKit, mockKit);
  vm.runInContext(TOP10_SRC, ctx, { filename: 'games/footy-top10-engine.js' });

  ctx.FootyTop10.init({
    gameId: 'top_transfers',
    accentHex: '#059669',
    initialLives: 5,
    dataKey: 'transfers',
    varStoragePrefix: 'fa_var_top10',
    poolMarketValueField: 'fee',
    puzzleNum: 42,
    puzzleId: 'solo_top_transfers_42',
    getGameData: () => soloGameData,
    allPlayers: [{ Name: 'Lionel Messi', player_id: '10' }],
    getSortValue: (item) => Number(item.fee) || 0,
    getEndModalCopy: () => ({ title: 'DONE', message: 'Done' }),
    parseVarApproval: (playerName, res) => ({
      record: { player_id: '10', player_name: playerName, fee: res.fee || 120000000, is_var: true },
      sortValue: res.fee || 120000000,
    }),
  });

  assert.ok(boundPnp, 'FootyTop10Engine must bind Pass & Play callbacks');

  // Enter Pass & Play with a different puzzleId
  pnpActive = true;
  boundPnp.resetBoardForMatch(pnpGameData, {
    puzzleNum: 99,
    puzzleId: 'pnp_top_transfers_99',
    livesPerPlayer: 3,
  });

  // Null rematch with restoreInitial: false must retain active league-pack data, puzzleNum, and puzzleId
  boundPnp.resetBoardForMatch(null, {
    puzzleNum: 1234,
    puzzleId: 'should_not_overwrite',
    livesPerPlayer: 2,
    isRematch: true,
    restoreInitial: false,
  });
  assert.strictEqual(
    elements['target-name'].textContent,
    'Barcelona',
    'Null rematch with restoreInitial: false must retain activeGameData instead of falling back to initialSoloGameData'
  );
  assert.strictEqual(
    boundPnp.getPuzzleNum(),
    99,
    'Null rematch with restoreInitial: false must retain active puzzleNum'
  );
  // Temporarily verify puzzleId is still pnp_top_transfers_99 via a solo-style feedback check
  pnpActive = false;
  elements['guess-input'].value = 'Lionel Messi';
  elements['submit-btn'].click();
  assert.strictEqual(
    feedbackCalls[feedbackCalls.length - 1].puzzleId,
    'pnp_top_transfers_99',
    'Null rematch with restoreInitial: false must retain active puzzleId'
  );
  feedbackCalls.length = 0;
  pnpActive = true;

  // Null rematch with restoreInitial: true must restore initialSoloGameData, initialSoloPuzzleNum, and initialSoloPuzzleId
  boundPnp.resetBoardForMatch(null, {
    puzzleNum: 99,
    puzzleId: 'pnp_top_transfers_99',
    livesPerPlayer: 4,
    isRematch: true,
    restoreInitial: true,
  });
  assert.strictEqual(
    elements['target-name'].textContent,
    'Real Madrid',
    'Null rematch with restoreInitial: true must restore initialSoloGameData'
  );
  assert.strictEqual(
    boundPnp.getPuzzleNum(),
    42,
    'Null rematch with restoreInitial: true must restore initialSoloPuzzleNum'
  );
  pnpActive = false;
  elements['guess-input'].value = 'Lionel Messi';
  elements['submit-btn'].click();
  assert.strictEqual(
    feedbackCalls[feedbackCalls.length - 1].puzzleId,
    'solo_top_transfers_42',
    'Null rematch with restoreInitial: true must restore initialSoloPuzzleId'
  );
  feedbackCalls.length = 0;
  pnpActive = true;

  // Also test resetBoardForMatch fallback when meta.puzzleId is omitted after mutation
  boundPnp.resetBoardForMatch(soloGameData, { puzzleNum: 42 });

  // Mutate again via PnP and then exitToSolo()
  boundPnp.resetBoardForMatch(pnpGameData, {
    puzzleNum: 99,
    puzzleId: 'pnp_top_transfers_99',
    livesPerPlayer: 3,
  });
  pnpActive = false;
  boundPnp.exitToSolo();

  // Submit a wrong guess in Solo mode -> showFeedback must receive initialSoloPuzzleId!
  elements['guess-input'].value = 'Lionel Messi';
  elements['submit-btn'].click();

  assert.strictEqual(feedbackCalls.length, 1, 'Wrong guess in Solo mode must invoke showFeedback');
  assert.strictEqual(
    feedbackCalls[0].puzzleId,
    'solo_top_transfers_42',
    'Solo VAR appeal after exitToSolo() must send initialSoloPuzzleId, not mutated PnP puzzleId'
  );
  assert.strictEqual(
    feedbackCalls[0].puzzleNum,
    42,
    'Solo VAR appeal must send initialSoloPuzzleNum'
  );

  // Approving the VAR appeal must persist under the solo sessionStorage key (not the PnP puzzleId)
  const approved = feedbackCalls[0].onVarAccepted({ accepted: true, fee: 120000000 });
  assert.strictEqual(approved, true, 'VAR approval callback should succeed');
  assert.ok(
    sessionStorage.keys().includes('fa_var_top10_top_transfers_solo_top_transfers_42'),
    `Expected solo VAR session key, got: ${JSON.stringify(sessionStorage.keys())}`
  );
  assert.ok(
    !sessionStorage.keys().some((k) => k.includes('pnp_top_transfers_99')),
    'Must not persist VAR session under mutated PnP puzzleId'
  );

  // Giving up triggers endGame(false) -> gameOver becomes true and wrongGuesses.refreshVarButtons() is called
  const refreshesBeforeEnd = refreshCalls;
  elements['give-up-btn'].click();
  assert.strictEqual(livesGameOverFn(), true, 'gameOver must be true after give-up');
  assert.strictEqual(
    refreshCalls,
    refreshesBeforeEnd + 1,
    'endGame() in footy-top10-engine.js must call wrongGuesses.refreshVarButtons()'
  );
})();

// ── 3. All 8 VAR engines refresh wrong-guess VAR buttons inside endGame() ──
(function testAllVarEnginesRefreshWrongGuessesInEndGame() {
  const engineSpecs = [
    { file: 'games/footy-top10-engine.js', expr: 'wrongGuesses?.refreshVarButtons?.()' },
    { file: 'src/engines/anyone_but.js', expr: 'wrongGuessesCtrl?.refreshVarButtons?.()' },
    { file: 'src/engines/club_connect.js', expr: 'wrongGuesses?.refreshVarButtons?.()' },
    { file: 'src/engines/passport_fc.js', expr: 'wrongGuesses?.refreshVarButtons?.()' },
    { file: 'src/engines/player_chain.js', expr: 'wrongGuesses?.refreshVarButtons?.()' },
    { file: 'src/engines/this_and_that.js', expr: 'wrongGuessesCtrl?.refreshVarButtons?.()' },
    { file: 'src/engines/transfer_destination.js', expr: 'wrongGuesses?.refreshVarButtons?.()' },
  ];

  for (const spec of engineSpecs) {
    const src = fs.readFileSync(path.join(REPO_ROOT, spec.file), 'utf8');
    const endIdx = src.indexOf('function endGame(');
    assert.ok(endIdx !== -1, `${spec.file} must define endGame()`);
    const snippet = src.slice(endIdx, endIdx + 400);
    const goIdx = snippet.indexOf('gameOver = true;');
    const refIdx = snippet.indexOf(spec.expr);
    assert.ok(goIdx !== -1, `${spec.file} endGame() must set gameOver = true`);
    assert.ok(
      refIdx > goIdx,
      `${spec.file} endGame() must call ${spec.expr} after setting gameOver = true`
    );
  }
})();

console.log('PASS: post-game VAR guards and Top 10 solo puzzleId restoration tests passed.');
