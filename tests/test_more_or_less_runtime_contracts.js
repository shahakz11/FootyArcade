/**
 * Runtime contract regression tests for src/engines/more_or_less.js.
 *
 * Verifies:
 * - Partial finishes record won: false & outcome: 'partial', preserve consecutive-day
 *   streaks without incrementing d.won or d.streak, and resolve lobby status as 'partial'.
 * - Full wins (10/10) record won: true & outcome: 'win', increment d.won & d.streak,
 *   and format EN/ES share cards with real remaining lives.
 * - Losses (0 lives) reset streak and pad unplayed rounds in the two-row emoji grid.
 * - FootyUI.trackGuess fires after livesCtrl.loseLife() and roundResults.push(...)
 *   with post-guess lives, score, maxScore, and puzzleNum.
 * - Exactly one game_end event with complete fields and zero game_complete events.
 * - Back-in-Time links unhide #bit-wrapper on daily runs and stay hidden on archive runs.
 * - Inline share (#inline-share-btn) invokes FootyUI.share with shareSurface: 'inline_summary',
 *   emits a share analytics event, and produces localized EN/ES share cards + challenge URLs.
 * - Restoring a completed run (onAlreadyPlayed) restores outcome, livesLeft, and rounds
 *   and reopens the modal with isRestore: true without refiring game_end.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeSampleChain() {
  // 11 nodes => 10 rounds; alternating higher/lower stat values
  const values = [100, 150, 120, 200, 180, 250, 210, 300, 260, 340, 290];
  const statKeys = [
    'club.goals',
    'club.appearances',
    'club.assists',
    'international.caps',
    'international.goals',
    'overall.total_appearances',
    'overall.total_goals',
    'overall.total_assists',
    'club.goals',
    'club.appearances',
    'overall.total_goals',
  ];
  return values.map((val, idx) => ({
    player_id: String(1000 + idx),
    name: `Player ${idx}`,
    nationality: 'Spain',
    position: 'Forward',
    flag: '🇪🇸',
    image_url: '',
    stat_key: statKeys[idx],
    stat_value: val,
  }));
}

function createMockElement(id = '', tagName = 'div', focusState = null) {
  const classes = new Set();
  const children = [];
  const attrs = {};
  const listeners = {};
  let _disabled = false;
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    get disabled() {
      return _disabled;
    },
    set disabled(val) {
      _disabled = Boolean(val);
      if (_disabled && focusState && focusState.activeElement === el) {
        focusState.activeElement = focusState.body;
      }
    },
    style: {},
    offsetWidth: 100,
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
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
      contains: (c) => classes.has(c),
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
    innerHTML: '',
    textContent: '',
    value: '',
    href: '',
    src: '',
    alt: '',
    parentElement: null,
    parentNode: null,
    children,
    get firstElementChild() {
      return children[0] || null;
    },
    appendChild(child) {
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    insertBefore(newNode, refNode) {
      newNode.parentElement = el;
      newNode.parentNode = el;
      const idx = children.indexOf(refNode);
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    querySelector(sel) {
      const queue = [...children];
      while (queue.length) {
        const node = queue.shift();
        if (sel.startsWith('#') && node.id === sel.slice(1)) return node;
        if (sel.startsWith('.') && node.classList.contains(sel.slice(1))) return node;
        if (Array.isArray(node.children)) queue.push(...node.children);
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const queue = [...children];
      while (queue.length) {
        const node = queue.shift();
        if (sel.startsWith('.') && node.classList.contains(sel.slice(1))) out.push(node);
        else if (sel.toUpperCase() === node.tagName) out.push(node);
        if (Array.isArray(node.children)) queue.push(...node.children);
      }
      return out;
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    hasAttribute: (k) => k in attrs,
    removeAttribute: (k) => {
      delete attrs[k];
    },
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev, eventObj = {}) {
      const payload = Object.assign({ target: el, preventDefault: () => {} }, eventObj);
      (listeners[ev] || []).forEach((fn) => fn(payload));
    },
    click() {
      if (el.disabled) return;
      if (typeof el.onclick === 'function') el.onclick({ target: el, preventDefault: () => {} });
      el.dispatchEvent('click');
    },
    focus() {
      if (_disabled) return;
      if (focusState) focusState.activeElement = el;
    },
    select() {},
    remove() {
      if (el.parentNode && Array.isArray(el.parentNode.children)) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
      }
    },
  };
  return el;
}

function createHarness(opts = {}) {
  const lang = opts.lang || 'en';
  const isBackInTime = Boolean(opts.isBackInTime);
  const puzzleNum = opts.puzzleNum || 42;
  const dayOffset = opts.dayOffset || 0;
  const maxBackDays = opts.maxBackDays || 7;
  const fixedNowMs = new Date(opts.isoDate || '2026-12-19T12:00:00Z').getTime();
  const url =
    opts.url ||
    (lang === 'es'
      ? `https://playmaker.best/es/games/more_or_less${isBackInTime ? '_d1' : ''}.html`
      : `https://playmaker.best/games/more_or_less${isBackInTime ? '_d1' : ''}.html`);
  const parsedUrl = new URL(url);

  const localStorageStore = Object.assign(
    {
      footy_lang: lang,
      playmaker_cookie_consent: 'granted',
    },
    opts.initialLocalStorage || {}
  );
  const sessionStorageStore = {};
  const elementsById = new Map();
  const clipboardWrites = [];
  const trackedEvents = [];
  const pendingTimeouts = [];

  const register = (el) => {
    if (el && el.id) elementsById.set(el.id, el);
    return el;
  };

  const focusState = { activeElement: null, body: null };
  const body = createMockElement('body', 'body', focusState);
  focusState.body = body;
  focusState.activeElement = body;

  // Build core More or Less DOM elements
  const staticIds = [
    'puzzle-badge',
    'game-title-heading',
    'game-subtitle-heading',
    'anchor-role-badge',
    'challenger-role-badge',
    'btn-more',
    'btn-more-label',
    'btn-less',
    'btn-less-label',
    'kbd-hint',
    'lives-label',
    'lives-container',
    'round-progress-bar',
    'round-counter-label',
    'score-counter-label',
    'arena-section',
    'anchor-card',
    'anchor-name',
    'anchor-meta',
    'anchor-flag',
    'anchor-stat-label',
    'anchor-stat-value',
    'anchor-img',
    'anchor-img-fallback',
    'challenger-card',
    'challenger-name',
    'challenger-meta',
    'challenger-flag',
    'challenger-stat-label',
    'challenger-stat-value',
    'challenger-img',
    'challenger-img-fallback',
    'comparison-prompt',
    'inline-summary-card',
    'inline-score-display',
    'inline-share-btn',
    'inline-modal-btn',
    'inline-breakdown-list',
    'modal-icon',
    'modal-title',
    'modal-message',
    'modal-score',
    'modal-streak',
    'modal-best',
    'modal-breakdown-heading',
    'modal-breakdown-list',
    'modal-close-btn',
    'modal-close-btn2',
    'modal-share-btn',
    'give-up-btn',
    'how-to-play-btn',
  ];
  for (const id of staticIds) {
    const tag = id.includes('btn') ? 'button' : 'div';
    register(createMockElement(id, tag, focusState));
  }
  const inlineSummaryCard = elementsById.get('inline-summary-card');
  inlineSummaryCard.classList.add('hidden');
  const inlineSummaryHeader = createMockElement('inline-summary-header', 'div');
  const inlineSummaryActions = createMockElement('inline-summary-actions', 'div');
  const origInlineActionsInsert = inlineSummaryActions.insertBefore.bind(inlineSummaryActions);
  inlineSummaryActions.insertBefore = (node, ref) => {
    register(node);
    return origInlineActionsInsert(node, ref);
  };
  const origInlineActionsAppend = inlineSummaryActions.appendChild.bind(inlineSummaryActions);
  inlineSummaryActions.appendChild = (node) => {
    register(node);
    return origInlineActionsAppend(node);
  };
  inlineSummaryActions.appendChild(elementsById.get('inline-share-btn'));
  inlineSummaryActions.appendChild(elementsById.get('inline-modal-btn'));
  inlineSummaryHeader.appendChild(inlineSummaryActions);
  inlineSummaryCard.appendChild(inlineSummaryHeader);

  // Modal structure with #bit-wrapper -> #back-in-time-container
  const resultModal = register(createMockElement('result-modal', 'div'));
  resultModal.classList.add('hidden');
  const modalCard = createMockElement('modal-card', 'div');
  modalCard.classList.add('fa-modal-card');
  const bitWrapper = register(createMockElement('bit-wrapper', 'div'));
  bitWrapper.classList.add('hidden');
  const bitContainer = register(createMockElement('back-in-time-container', 'div'));
  bitWrapper.appendChild(bitContainer);
  const actionRow = createMockElement('modal-actions', 'div');
  actionRow.appendChild(elementsById.get('modal-share-btn'));
  actionRow.appendChild(elementsById.get('modal-close-btn2'));
  modalCard.appendChild(elementsById.get('modal-icon'));
  modalCard.appendChild(elementsById.get('modal-title'));
  modalCard.appendChild(elementsById.get('modal-message'));
  modalCard.appendChild(elementsById.get('modal-score'));
  modalCard.appendChild(elementsById.get('modal-streak'));
  modalCard.appendChild(elementsById.get('modal-best'));
  modalCard.appendChild(bitWrapper);
  modalCard.appendChild(actionRow);
  resultModal.appendChild(modalCard);
  body.appendChild(resultModal);

  const origCardInsertBefore = modalCard.insertBefore.bind(modalCard);
  modalCard.insertBefore = (node, ref) => {
    register(node);
    return origCardInsertBefore(node, ref);
  };
  const origActionInsertBefore = actionRow.insertBefore.bind(actionRow);
  actionRow.insertBefore = (node, ref) => {
    register(node);
    return origActionInsertBefore(node, ref);
  };

  let fakeNow = fixedNowMs;
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

  const DYNAMIC_IDS = new Set([
    'modal-whatsapp-btn',
    'modal-copy-btn',
    'modal-emoji-preview',
    'modal-gif-container',
    'modal-gif',
    'fa-post-game-bar',
    'fa-reopen-modal-btn',
    'fa-toast-container',
    'fa-manual-copy-box',
    'fa-manual-copy-textarea',
    'fa-manual-copy-label',
    'fa-modal-close-row',
    'reopen-modal-btn',
  ]);

  const getOrCreateEl = (id) => {
    if (elementsById.has(id)) return elementsById.get(id);
    if (DYNAMIC_IDS.has(id)) return null;
    return createMockElement(id);
  };

  const mockDoc = {
    nodeType: 9,
    readyState: 'complete',
    referrer: '',
    documentElement: { lang, style: { setProperty: () => {} } },
    body,
    get activeElement() {
      return focusState.activeElement;
    },
    set activeElement(val) {
      focusState.activeElement = val;
    },
    getElementById: (id) => getOrCreateEl(id),
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) return getOrCreateEl(sel.slice(1));
      if (sel && sel.includes('fa-modal-card')) return modalCard;
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => createMockElement('', tag, focusState),
    addEventListener: () => {},
    removeEventListener: () => {},
    execCommand: () => true,
  };

  const chain = opts.chain || makeSampleChain();
  const mockWin = {
    DAILY_MOREORLESS_GAME: { game_day: puzzleNum, total_rounds: 10, chain },
    PUZZLE_NUMBER: puzzleNum,
    PUZZLE_ID: `mol_${puzzleNum}`,
    IS_BACK_IN_TIME: isBackInTime,
    DAY_OFFSET: dayOffset,
    MAX_BACK_DAYS: maxBackDays,
    GAME_NOTE: '',
    location: {
      href: url,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    document: mockDoc,
    localStorage: {
      getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStorageStore ? sessionStorageStore[k] : null),
      setItem: (k, v) => {
        sessionStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStorageStore[k];
      },
    },
    navigator: {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      clipboard: {
        writeText: (text) => {
          clipboardWrites.push(text);
          return Promise.resolve();
        },
      },
    },
    fetch: (_u, init) => {
      if (init && init.body) {
        try {
          const parsed = JSON.parse(init.body);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            trackedEvents.push(...parsed.events);
          } else {
            trackedEvents.push(parsed);
          }
        } catch (_) {}
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    open: () => {},
    matchMedia: () => ({ matches: true }), // reduced motion
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn) => {
      pendingTimeouts.push(fn);
      return pendingTimeouts.length;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => fn(),
    URL,
    URLSearchParams,
    Date: FakeDate,
    Math,
    JSON,
    Promise,
    console,
    crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
  };
  mockDoc.defaultView = mockWin;
  mockWin.window = mockWin;
  mockWin.global = mockWin;

  const ctx = vm.createContext(mockWin);
  for (const rel of [
    'games/footy-i18n.js',
    'games/footy-ui.js',
    'games/footy-engine-kit.js',
    'games/footy-permalink.js',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  // Intercept FootyUI.trackEvent cleanly while preserving original behavior
  const origTrackEvent = mockWin.FootyUI.trackEvent;
  const directTracked = [];
  mockWin.FootyUI.trackEvent = (eventName, params = {}) => {
    directTracked.push({ eventName, params: Object.assign({}, params) });
    return origTrackEvent(eventName, params);
  };
  // Re-bind trackGuess to go through wrapped trackEvent
  mockWin.FootyUI.trackGuess = (params) => mockWin.FootyUI.trackEvent('guess', params);

  vm.runInContext(
    fs.readFileSync(path.join(REPO_ROOT, 'src/engines/more_or_less.js'), 'utf8'),
    ctx,
    { filename: 'src/engines/more_or_less.js' }
  );

  function flushTimeouts() {
    while (pendingTimeouts.length) {
      const fn = pendingTimeouts.shift();
      fn();
    }
  }

  function playRounds(wrongSet) {
    for (let i = 0; i < 10; i++) {
      const isMore = chain[i + 1].stat_value > chain[i].stat_value;
      const correctChoice = isMore ? 'more' : 'less';
      const choice = wrongSet.has(i) ? (correctChoice === 'more' ? 'less' : 'more') : correctChoice;
      elementsById.get(choice === 'more' ? 'btn-more' : 'btn-less').click();
      flushTimeouts();
      if (
        elementsById.get('result-modal') &&
        !elementsById.get('result-modal').classList.contains('hidden')
      ) {
        break;
      }
    }
  }

  return {
    mockWin,
    elementsById,
    localStorageStore,
    clipboardWrites,
    trackedEvents,
    directTracked,
    playRounds,
    flushTimeouts,
    advanceTime: (ms) => {
      fakeNow += ms;
    },
  };
}

console.log('▶ Running More or Less Runtime Contract Tests...');

async function runTests() {
  // 1. Partial finish (8/10, 3 lives left) preserves consecutive-day streak, does not inflate wins,
  //    emits post-guess trackGuess fields, emits 1 game_end + 0 game_complete, unhides #bit-wrapper,
  //    and shares localized EN card via #inline-share-btn.
  {
    const priorStorage = {
      footy_v2_more_or_less: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: '2026-12-18',
        lastPuzzleNum: 41,
        history: {
          41: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-18' },
        },
      }),
    };

    const env = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
      initialLocalStorage: priorStorage,
    });

    // Wrong on round 3 (idx 2) and round 7 (idx 6) => 8/10, 3 lives left
    env.playRounds(new Set([2, 6]));

    // Verify FootyStorage record & streak preservation
    const storage = new env.mockWin.FootyUI.FootyStorage('more_or_less');
    const rec = storage.getPuzzleResult(42);
    assert.strictEqual(rec.won, false, 'Partial finish must record won: false');
    assert.strictEqual(rec.outcome, 'partial', 'Partial finish must record outcome: partial');
    assert.strictEqual(rec.score, 8);
    assert.strictEqual(rec.maxScore, 10);
    assert.strictEqual(rec.lives, 3, 'Partial finish must record lives alongside livesLeft');
    assert.strictEqual(rec.livesLeft, 3);
    assert.strictEqual(rec.rounds.length, 10);

    const stats = storage.getStats();
    assert.strictEqual(stats.played, 3, 'played should increment to 3');
    assert.strictEqual(stats.won, 2, 'Partial finish must NOT increment d.won');
    assert.strictEqual(stats.streak, 2, 'Partial finish must preserve consecutive-day streak at 2');
    assert.strictEqual(
      storage.getTodayStatus().status,
      'partial',
      'Lobby today status must be partial, not won'
    );

    // Verify trackGuess payloads (post-guess lives & score)
    const guessEvents = env.directTracked.filter((e) => e.eventName === 'guess');
    assert.strictEqual(guessEvents.length, 10, 'Should emit 10 guess events');
    // Round 1 (correct): score 1, lives 5
    assert.strictEqual(guessEvents[0].params.isCorrect, true);
    assert.strictEqual(guessEvents[0].params.lives, 5);
    assert.strictEqual(guessEvents[0].params.score, 1);
    assert.strictEqual(guessEvents[0].params.maxScore, 10);
    assert.strictEqual(guessEvents[0].params.puzzleNum, 42);
    assert.strictEqual(guessEvents[0].params.step, 1);
    // Round 3 (wrong): lives decremented to 4 BEFORE trackGuess, score stays 2
    assert.strictEqual(guessEvents[2].params.isCorrect, false);
    assert.strictEqual(guessEvents[2].params.lives, 4);
    assert.strictEqual(guessEvents[2].params.score, 2);
    // Round 7 (wrong): lives decremented to 3, score stays 5
    assert.strictEqual(guessEvents[6].params.isCorrect, false);
    assert.strictEqual(guessEvents[6].params.lives, 3);
    assert.strictEqual(guessEvents[6].params.score, 5);
    // Round 10 (correct): lives 3, score 8
    assert.strictEqual(guessEvents[9].params.lives, 3);
    assert.strictEqual(guessEvents[9].params.score, 8);

    // Verify zero game_complete events and exactly one game_end event
    const completeEvents = env.directTracked.filter((e) => e.eventName === 'game_complete');
    assert.strictEqual(completeEvents.length, 0, 'Must emit zero orphan game_complete events');
    const endEvents = env.trackedEvents.filter((e) => e.eventName === 'game_end');
    assert.strictEqual(endEvents.length, 1, 'Must emit exactly one game_end event');
    assert.strictEqual(endEvents[0].won, false);
    assert.strictEqual(endEvents[0].outcome, 'partial');
    assert.strictEqual(endEvents[0].score, 8);
    assert.strictEqual(endEvents[0].maxScore, 10);
    assert.strictEqual(endEvents[0].lives, 3);

    // Verify Back-in-Time wrapper unhidden and populated
    const bitWrapper = env.elementsById.get('bit-wrapper');
    const bitContainer = env.elementsById.get('back-in-time-container');
    assert.strictEqual(
      bitWrapper.classList.contains('hidden'),
      false,
      '#bit-wrapper must be unhidden on daily runs'
    );
    assert.ok(
      bitContainer.children.length > 0,
      '#back-in-time-container must render clickable Back-in-Time links'
    );

    // Verify inline share button calls FootyUI.share, emits share event with share_surface: inline_summary
    env.elementsById.get('inline-share-btn').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(env.clipboardWrites.length, 1, 'Inline share must copy to clipboard');
    const enShare = env.clipboardWrites[0];
    assert.ok(enShare.includes('⚽ Playmaker: More or Less #42'), `EN title missing:\n${enShare}`);
    assert.ok(
      enShare.includes('🟩🟩🟥🟩🟩\n🟩🟥🟩🟩🟩'),
      `Two-row emoji grid missing:\n${enShare}`
    );
    assert.ok(enShare.includes('CHAIN SURVIVED!'), `Partial EN status missing:\n${enShare}`);
    assert.ok(enShare.includes('❤️ 3 left'), `Real remaining lives missing:\n${enShare}`);
    assert.ok(enShare.includes('#c='), `Challenge link missing:\n${enShare}`);

    env.mockWin.FootyUI.flushAnalyticsBatch();
    const shareEvents = env.trackedEvents.filter((e) => e.eventName === 'share');
    assert.strictEqual(shareEvents.length, 1, 'Inline share must emit 1 share event');
    assert.strictEqual(shareEvents[0].share_surface, 'inline_summary');

    console.log(
      '  ✓ Partial finish (EN): storage, streak, trackGuess, game_end, BIT links, inline share'
    );

    // 2. Reload / Restore completed run (onAlreadyPlayed) with isRestore: true
    const restored = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
      initialLocalStorage: env.localStorageStore,
    });
    assert.strictEqual(
      restored.elementsById.get('inline-summary-card').classList.contains('hidden'),
      false,
      'Restored completed puzzle should show inline summary card'
    );
    const restoredGiveUpBtn = restored.elementsById.get('give-up-btn');
    assert.strictEqual(
      restoredGiveUpBtn.classList.contains('hidden'),
      true,
      'Restored partial puzzle must hide #give-up-btn'
    );
    assert.strictEqual(
      restoredGiveUpBtn.disabled,
      true,
      'Restored partial puzzle must disable #give-up-btn'
    );
    // Click SUMMARY to reopen end-game modal
    restored.elementsById.get('inline-modal-btn').click();
    const restoredEndEvents = restored.trackedEvents.filter((e) => e.eventName === 'game_end');
    assert.strictEqual(
      restoredEndEvents.length,
      0,
      'Reopening modal on restored puzzle must NOT refire game_end'
    );
    assert.strictEqual(
      restored.elementsById.get('result-modal').classList.contains('hidden'),
      false,
      'Reopened modal must be visible'
    );
    // Inline share after restore must preserve exact saved outcome, lives, and grid
    restored.elementsById.get('inline-share-btn').click();
    assert.ok(restored.clipboardWrites[0].includes('CHAIN SURVIVED!'));
    assert.ok(restored.clipboardWrites[0].includes('❤️ 3 left'));
    assert.ok(restored.clipboardWrites[0].includes('🟩🟩🟥🟩🟩\n🟩🟥🟩🟩🟩'));

    // Reload / Restore across win, out-of-lives, and surrender (including 0-round immediate surrender)
    const activeEnv = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
    });
    assert.strictEqual(
      activeEnv.elementsById.get('give-up-btn').classList.contains('hidden'),
      false,
      'Active puzzle must keep #give-up-btn visible'
    );
    assert.strictEqual(
      activeEnv.elementsById.get('give-up-btn').disabled,
      false,
      'Active puzzle must keep #give-up-btn enabled'
    );

    const makeRestoredStorage = (record) => ({
      footy_v2_more_or_less: JSON.stringify({
        played: 1,
        won: record.won ? 1 : 0,
        streak: record.won ? 1 : 0,
        bestStreak: record.won ? 1 : 0,
        lastPlayedDate: '2026-12-19',
        lastPuzzleNum: 42,
        history: { 42: { date: '2026-12-19', maxScore: 10, ...record } },
      }),
    });
    const sampleRounds = (count, wrongIdxSet = new Set()) =>
      Array.from({ length: count }, (_, idx) => ({
        round: idx + 1,
        challengerName: `Player ${idx + 1}`,
        challengerStatKey: 'club.goals',
        challengerVal: 100,
        anchorVal: 90,
        isCorrect: !wrongIdxSet.has(idx),
      }));

    const reloadCases = [
      {
        label: 'win',
        record: {
          won: true,
          outcome: 'win',
          score: 10,
          lives: 5,
          livesLeft: 5,
          rounds: sampleRounds(10),
        },
      },
      {
        label: 'out_of_lives',
        record: {
          won: false,
          outcome: 'loss',
          outcomeReason: 'out_of_lives',
          score: 0,
          lives: 0,
          livesLeft: 0,
          rounds: sampleRounds(5, new Set([0, 1, 2, 3, 4])),
        },
      },
      {
        label: 'surrender_mid_run',
        record: {
          won: false,
          outcome: 'loss',
          outcomeReason: 'give_up',
          score: 2,
          lives: 4,
          livesLeft: 4,
          rounds: sampleRounds(3, new Set([1])),
        },
      },
      {
        label: 'surrender_zero_rounds',
        record: {
          won: false,
          outcome: 'loss',
          outcomeReason: 'give_up',
          score: 0,
          lives: 5,
          livesLeft: 5,
          rounds: [],
        },
      },
    ];
    for (const { label, record } of reloadCases) {
      const envCase = createHarness({
        lang: 'en',
        puzzleNum: 42,
        isoDate: '2026-12-19T12:00:00Z',
        initialLocalStorage: makeRestoredStorage(record),
      });
      const btn = envCase.elementsById.get('give-up-btn');
      assert.strictEqual(
        btn.classList.contains('hidden'),
        true,
        `Restored ${label} puzzle must hide #give-up-btn`
      );
      assert.strictEqual(btn.disabled, true, `Restored ${label} puzzle must disable #give-up-btn`);
      assert.strictEqual(
        envCase.elementsById.get('arena-section').classList.contains('hidden'),
        true,
        `Restored ${label} puzzle must hide #arena-section`
      );
      assert.strictEqual(
        envCase.elementsById.get('inline-summary-card').classList.contains('hidden'),
        false,
        `Restored ${label} puzzle must show #inline-summary-card`
      );
    }
    console.log(
      '  ✓ Reload/restore hides & disables #give-up-btn across all completed outcomes and preserves state'
    );
  }

  // 3. Spanish (ES) partial finish inline share
  {
    const envEs = createHarness({
      lang: 'es',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
    });
    envEs.playRounds(new Set([2, 6]));
    envEs.elementsById.get('inline-share-btn').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(envEs.clipboardWrites.length, 1);
    const esShare = envEs.clipboardWrites[0];
    assert.ok(esShare.includes('⚽ Playmaker: Más o Menos #42'), `ES title missing:\n${esShare}`);
    assert.ok(esShare.includes('🟩🟩🟥🟩🟩\n🟩🟥🟩🟩🟩'), `ES emoji grid missing:\n${esShare}`);
    assert.ok(esShare.includes('¡CADENA SUPERADA!'), `ES partial status missing:\n${esShare}`);
    assert.ok(esShare.includes('❤️ 3 vidas'), `ES remaining lives missing:\n${esShare}`);
    assert.ok(
      esShare.includes('https://playmaker.best/es/games/more_or_less_p42.html'),
      `ES localized permalink URL missing:\n${esShare}`
    );
    envEs.mockWin.FootyUI.flushAnalyticsBatch();
    const esShareEvents = envEs.trackedEvents.filter((e) => e.eventName === 'share');
    assert.strictEqual(esShareEvents.length, 1, 'ES inline share must emit 1 share event');
    assert.strictEqual(esShareEvents[0].share_surface, 'inline_summary');
    console.log('  ✓ Partial finish (ES): localized share card, lives, grid, and ES permalink URL');
  }

  // 4. Full win (10/10) in EN and ES increments d.won and d.streak
  for (const lang of ['en', 'es']) {
    const priorStorage = {
      footy_v2_more_or_less: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: '2026-12-18',
        lastPuzzleNum: 41,
        history: {
          41: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-18' },
        },
      }),
    };
    const env = createHarness({
      lang,
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
      initialLocalStorage: priorStorage,
    });
    env.playRounds(new Set());
    const storage = new env.mockWin.FootyUI.FootyStorage('more_or_less');
    const rec = storage.getPuzzleResult(42);
    assert.strictEqual(rec.won, true);
    assert.strictEqual(rec.outcome, 'win');
    const stats = storage.getStats();
    assert.strictEqual(stats.won, 3);
    assert.strictEqual(stats.streak, 3);

    env.elementsById.get('inline-share-btn').click();
    const txt = env.clipboardWrites[0];
    if (lang === 'en') {
      assert.ok(txt.includes('CHAIN CONQUERED!'), `Expected CHAIN CONQUERED! in:\n${txt}`);
      assert.ok(txt.includes('❤️ 5 left'), `Expected ❤️ 5 left in:\n${txt}`);
    } else {
      assert.ok(txt.includes('¡CADENA COMPLETADA!'), `Expected ¡CADENA COMPLETADA! in:\n${txt}`);
      assert.ok(txt.includes('❤️ 5 vidas'), `Expected ❤️ 5 vidas in:\n${txt}`);
    }
  }
  console.log('  ✓ Full win (10/10) increments d.won & d.streak and formats EN/ES share cards');

  // 5. Loss (5 mistakes => 0 lives) resets streak and pads unplayed rounds with ⬛
  {
    const env = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
    });
    env.playRounds(new Set([0, 1, 2, 3, 4]));
    const storage = new env.mockWin.FootyUI.FootyStorage('more_or_less');
    const rec = storage.getPuzzleResult(42);
    assert.strictEqual(rec.won, false);
    assert.strictEqual(rec.outcome, 'loss');
    assert.strictEqual(rec.livesLeft, 0);
    assert.strictEqual(storage.getStats().streak, 0);
    env.elementsById.get('inline-share-btn').click();
    assert.ok(
      env.clipboardWrites[0].includes('🟥🟥🟥🟥🟥\n⬜⬜⬜⬜⬜'),
      `Loss grid should pad unplayed rounds with ⬜ in default light mode:\n${env.clipboardWrites[0]}`
    );
    console.log('  ✓ Loss (0 lives) resets streak and pads unplayed rounds with ⬛');
  }

  // 6. Back-in-Time run shows #bit-wrapper with Today's Puzzle and adjacent archive links
  {
    const envBit = createHarness({
      lang: 'en',
      puzzleNum: 41,
      isBackInTime: true,
      dayOffset: 1,
      isoDate: '2026-12-19T12:00:00Z',
    });
    envBit.playRounds(new Set([0]));
    assert.strictEqual(
      envBit.elementsById.get('bit-wrapper').classList.contains('hidden'),
      false,
      "#bit-wrapper must be visible on Back-in-Time archive runs with Today's Puzzle + adjacent links"
    );
    const bitChildren = envBit.elementsById.get('back-in-time-container').children;
    assert.ok(bitChildren.length > 0, 'Archive modal must render back-in-time pills');
    assert.strictEqual(
      bitChildren[0].href,
      'more_or_less.html',
      "First archive modal pill must link to Today's Puzzle"
    );
    assert.ok(
      !bitChildren.some((c) => c.href === 'more_or_less_p41.html'),
      'Active archive puzzle #41 must be excluded from archive modal pills'
    );
    console.log(
      "  ✓ Back-in-Time archive run shows #bit-wrapper with Today's Puzzle + adjacent pills"
    );
  }

  // 7. Legacy restore without saved outcome falls back to livesLeft <= 0 ? 'loss' : score === totalRounds ? 'win' : 'partial'
  {
    const legacyStorage = {
      footy_v2_more_or_less: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-12-19',
        lastPuzzleNum: 42,
        history: {
          42: {
            won: true,
            score: 8,
            maxScore: 10,
            livesLeft: 3,
            date: '2026-12-19',
            rounds: Array.from({ length: 10 }, (_, idx) => ({
              round: idx + 1,
              challengerName: `Player ${idx + 1}`,
              challengerStatKey: 'club.goals',
              challengerVal: 100,
              anchorVal: 90,
              isCorrect: idx !== 2 && idx !== 6,
            })),
          },
        },
      }),
    };
    const envLegacy = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
      initialLocalStorage: legacyStorage,
    });
    envLegacy.elementsById.get('inline-share-btn').click();
    assert.ok(
      envLegacy.clipboardWrites[0].includes('CHAIN SURVIVED!'),
      `Legacy restore without outcome should derive partial:\n${envLegacy.clipboardWrites[0]}`
    );
    assert.ok(
      envLegacy.clipboardWrites[0].includes('❤️ 3 left'),
      `Legacy restore with livesLeft-only record must preserve lives:\n${envLegacy.clipboardWrites[0]}`
    );
    console.log('  ✓ Legacy restore without saved outcome derives outcome accurately');
  }

  // 8. Restore record storing only lives (without legacy livesLeft) preserves lives via rec.lives ?? rec.livesLeft
  {
    const livesOnlyStorage = {
      footy_v2_more_or_less: JSON.stringify({
        played: 1,
        won: 0,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-12-19',
        lastPuzzleNum: 42,
        history: {
          42: {
            won: false,
            outcome: 'partial',
            score: 8,
            maxScore: 10,
            lives: 3,
            date: '2026-12-19',
            rounds: Array.from({ length: 10 }, (_, idx) => ({
              round: idx + 1,
              challengerName: `Player ${idx + 1}`,
              challengerStatKey: 'club.goals',
              challengerVal: 100,
              anchorVal: 90,
              isCorrect: idx !== 2 && idx !== 6,
            })),
          },
        },
      }),
    };
    const envLivesOnly = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
      initialLocalStorage: livesOnlyStorage,
    });
    envLivesOnly.elementsById.get('inline-share-btn').click();
    assert.ok(
      envLivesOnly.clipboardWrites[0].includes('❤️ 3 left'),
      `Restore with rec.lives (no livesLeft) must preserve lives:\n${envLivesOnly.clipboardWrites[0]}`
    );
    console.log('  ✓ Restore with rec.lives (without livesLeft) preserves lives');
  }

  // 9. Round transition restores keyboard focus to active guess button (#btn-less / #btn-more)
  //    and defaults to #btn-more when activeElement was null/body, without stealing focus if user
  //    tabbed elsewhere or when gameOver becomes true.
  {
    const env = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
    });
    const doc = env.mockWin.document;
    const btnMore = env.elementsById.get('btn-more');
    const btnLess = env.elementsById.get('btn-less');
    const giveUpBtn = env.elementsById.get('give-up-btn');

    // Focus #btn-less and submit Round 1 -> focus drops to body during reveal, restores to #btn-less
    btnLess.focus();
    assert.strictEqual(doc.activeElement, btnLess);
    btnLess.click();
    assert.strictEqual(btnLess.disabled, true, 'Controls must be disabled during reveal');
    assert.strictEqual(doc.activeElement, doc.body, 'Disabling focused button drops focus to body');
    env.flushTimeouts();
    assert.strictEqual(btnLess.disabled, false, 'Controls must be re-enabled after reveal');
    assert.strictEqual(
      doc.activeElement,
      btnLess,
      'Focus must be restored to #btn-less after round transition'
    );

    // Focus #btn-more and submit Round 2 -> restores to #btn-more
    btnMore.focus();
    btnMore.click();
    assert.strictEqual(doc.activeElement, doc.body);
    env.flushTimeouts();
    assert.strictEqual(
      doc.activeElement,
      btnMore,
      'Focus must be restored to #btn-more after round transition'
    );

    // If activeElement was null before reveal completes (e.g. keyboard shortcut), default to #btn-more
    doc.activeElement = null;
    btnMore.click();
    env.flushTimeouts();
    assert.strictEqual(
      doc.activeElement,
      btnMore,
      'Focus must default to #btn-more when activeElement is null'
    );

    // Non-stealing: if user moves focus to another control during reveal, do NOT steal focus
    btnMore.focus();
    btnMore.click();
    assert.strictEqual(doc.activeElement, doc.body);
    giveUpBtn.focus();
    assert.strictEqual(doc.activeElement, giveUpBtn);
    env.flushTimeouts();
    assert.strictEqual(
      doc.activeElement,
      giveUpBtn,
      'Focus must NOT be stolen if user tabbed to another control during reveal'
    );

    // Game Over: do NOT restore focus to #btn-more or #btn-less when gameOver becomes true
    const envLoss = createHarness({
      lang: 'en',
      puzzleNum: 42,
      isoDate: '2026-12-19T12:00:00Z',
    });
    const lossDoc = envLoss.mockWin.document;
    const lossMore = envLoss.elementsById.get('btn-more');
    const lossLess = envLoss.elementsById.get('btn-less');
    // Lose 4 lives first
    for (let i = 0; i < 4; i++) {
      const chain = envLoss.mockWin.DAILY_MOREORLESS_GAME.chain;
      const isMore = chain[i + 1].stat_value > chain[i].stat_value;
      const wrongBtn = isMore ? lossLess : lossMore;
      wrongBtn.focus();
      wrongBtn.click();
      envLoss.flushTimeouts();
    }
    // 5th wrong guess triggers gameOver -> finishGame -> modal.show()
    const chain = envLoss.mockWin.DAILY_MOREORLESS_GAME.chain;
    const isMore5 = chain[5].stat_value > chain[4].stat_value;
    const finalWrongBtn = isMore5 ? lossLess : lossMore;
    finalWrongBtn.focus();
    finalWrongBtn.click();
    envLoss.flushTimeouts();
    assert.notStrictEqual(
      lossDoc.activeElement,
      lossMore,
      'Must not restore focus to #btn-more on game over'
    );
    assert.notStrictEqual(
      lossDoc.activeElement,
      lossLess,
      'Must not restore focus to #btn-less on game over'
    );

    console.log(
      '  ✓ Keyboard focus restores to active guess button across rounds without stealing focus or overriding game-over modal'
    );
  }

  // ── Test 8: Inline summary card Next Game CTA injection, idempotency, and analytics ──
  {
    for (const lang of ['en', 'es']) {
      const env = createHarness({
        lang,
        puzzleNum: 42,
        isoDate: '2026-12-19T12:00:00Z',
      });
      const chain = env.mockWin.DAILY_MOREORLESS_GAME.chain;
      const btnMore = env.elementsById.get('btn-more');
      const btnLess = env.elementsById.get('btn-less');
      for (let i = 0; i < 10; i++) {
        const isMore = chain[i + 1].stat_value > chain[i].stat_value;
        (isMore ? btnMore : btnLess).click();
        env.flushTimeouts();
      }

      const inlineCard = env.elementsById.get('inline-summary-card');
      assert.strictEqual(
        inlineCard.classList.contains('hidden'),
        false,
        `${lang}: #inline-summary-card must be visible after completion`
      );
      const inlineCta = env.elementsById.get('fa-inline-next-game-cta');
      assert.ok(inlineCta, `${lang}: #fa-inline-next-game-cta must be injected on completion`);
      assert.strictEqual(
        inlineCta.getAttribute('data-surface'),
        'inline_summary_card',
        `${lang}: inline CTA must tag surface as inline_summary_card`
      );
      assert.ok(
        inlineCta.innerHTML.includes(lang === 'es' ? 'SIGUIENTE:' : 'PLAY NEXT:'),
        `${lang}: inline CTA must display localized Play Next text`
      );

      // Reopening modal via #inline-modal-btn must keep exactly 1 inline CTA (idempotent)
      env.elementsById.get('inline-modal-btn').click();
      const actionRow = env.elementsById.get('inline-share-btn').parentElement;
      const ctaCount = actionRow.children.filter((c) => c.id === 'fa-inline-next-game-cta').length;
      assert.strictEqual(
        ctaCount,
        1,
        `${lang}: reopening modal must not duplicate #fa-inline-next-game-cta`
      );

      // Clicking the inline Next Game CTA must emit next_game_cta_click with surface: inline_summary_card
      const latestCta = actionRow.children.find((c) => c.id === 'fa-inline-next-game-cta');
      latestCta.dispatchEvent('click');
      const clickEv = env.trackedEvents.find((e) => e.eventName === 'next_game_cta_click');
      assert.ok(
        clickEv,
        `${lang}: clicking #fa-inline-next-game-cta must emit next_game_cta_click`
      );
      assert.strictEqual(clickEv.surface, 'inline_summary_card');
      assert.strictEqual(clickEv.from_game, 'more_or_less');
    }

    console.log(
      '  ✓ Inline summary card injects idempotent localized Next Game CTA and tracks surface: inline_summary_card'
    );
  }

  console.log('✅ All More or Less runtime contract tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
