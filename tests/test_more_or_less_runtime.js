'use strict';

/**
 * Zero-dependency runtime tests for src/engines/more_or_less.js:
 * - Inline share button delegates to FootyUI.share with canonical #c= challenge link & _pN permalink (EN & ES)
 * - showEndModal passes non-zero lives, customEmojiGrid, and backInTimeLinks (empty when isBackInTime=true)
 * - #give-up-btn opens FootyUI.confirm, tracks FootyUI.trackGiveUp, ends the run as a loss,
 *   and is ignored when gameOver or isRevealing is true
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_PERMALINK_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-permalink.js'),
  'utf8'
);
const ENGINE_KIT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const MORE_OR_LESS_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'more_or_less.js'),
  'utf8'
);

function makeElement(id = '', tagName = 'div', onFocus = null) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = {};
  const children = [];
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    style: {},
    disabled: false,
    textContent: '',
    innerHTML: '',
    alt: '',
    src: '',
    offsetWidth: 100,
    parentNode: null,
    get parentElement() {
      return el.parentNode;
    },
    children,
    get firstElementChild() {
      return children[0] || null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(s) {
      classes.clear();
      String(s || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {},
    querySelector: (sel) =>
      sel && sel.startsWith('#fa-feedback-') ? makeElement(sel.slice(1)) : null,
    querySelectorAll: () => [],
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    focus() {
      if (typeof onFocus === 'function') onFocus(el);
    },
    dispatchEvent(ev) {
      const event = { target: el, preventDefault() {}, ...ev };
      let cur = el;
      while (cur) {
        const list = cur._listeners && cur._listeners[event.type];
        if (list) list.forEach((fn) => fn(event));
        cur = cur.parentNode;
      }
      return event;
    },
    _listeners: listeners,
    click() {
      if (el.disabled) return;
      (listeners.click || []).forEach((fn) => fn({ target: el, preventDefault() {} }));
    },
  };
  return el;
}

function runMoreOrLessEnv({
  lang = 'en',
  puzzleNum = 5,
  isBackInTime = false,
  dayOffset = 0,
  maxBackDays = 7,
} = {}) {
  const url =
    lang === 'es'
      ? 'https://playmaker.best/es/games/more_or_less.html'
      : lang === 'pt'
        ? 'https://playmaker.best/pt/games/more_or_less.html'
        : 'https://playmaker.best/games/more_or_less.html';
  const parsed = new URL(url);

  const ids = [
    'lives-container',
    'lives-counter',
    'fa-heart-icon',
    'fa-guess-panel',
    'btn-more',
    'btn-less',
    'inline-share-btn',
    'inline-modal-btn',
    'give-up-btn',
    'give-up-btn-label',
    'how-to-play-modal',
    'result-modal',
    'puzzle-badge',
    'game-title-heading',
    'game-subtitle-heading',
    'anchor-role-badge',
    'challenger-role-badge',
    'btn-more-label',
    'btn-less-label',
    'kbd-hint',
    'lives-label',
    'modal-breakdown-heading',
    'round-progress-bar',
    'round-counter-label',
    'score-counter-label',
    'arena-section',
    'inline-summary-card',
    'inline-score-display',
    'inline-breakdown-list',
    'anchor-card',
    'challenger-card',
    'anchor-name',
    'anchor-meta',
    'anchor-flag',
    'anchor-stat-label',
    'anchor-stat-value',
    'anchor-img',
    'anchor-img-fallback',
    'challenger-name',
    'challenger-meta',
    'challenger-flag',
    'challenger-stat-label',
    'challenger-stat-value',
    'challenger-img',
    'challenger-img-fallback',
    'comparison-prompt',
    'modal-best',
    'modal-breakdown-list',
    'bit-wrapper',
    'back-in-time-container',
  ];

  const dialogs = [];
  const docListeners = {};
  const document = {
    readyState: 'complete',
    referrer: '',
    activeElement: null,
    documentElement: { lang, style: { setProperty() {} } },
    head: makeElement('head', 'head'),
    body: makeElement('body', 'body'),
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => makeElement('', tag, setActiveEl),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel && sel.includes('dialog') ? dialogs.slice() : []),
    addEventListener(ev, fn) {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    removeEventListener() {},
  };
  document.activeElement = document.body;
  function setActiveEl(el) {
    document.activeElement = el;
  }

  const byId = {};
  ids.forEach((id) => {
    byId[id] = makeElement(id, id.includes('btn') ? 'button' : 'div', setActiveEl);
  });
  byId['fa-guess-panel'].appendChild(byId['btn-more']);
  byId['fa-guess-panel'].appendChild(byId['btn-less']);
  byId['how-to-play-modal'].classList.add('hidden');
  byId['result-modal'].classList.add('hidden');
  const modalCard = makeElement('modal-card', 'div', setActiveEl);
  modalCard.classList.add('fa-modal-card');
  byId['result-modal'].appendChild(modalCard);
  byId['bit-wrapper'].classList.add('hidden');
  byId['bit-wrapper'].appendChild(byId['back-in-time-container']);
  modalCard.appendChild(byId['bit-wrapper']);

  const localStore = { footy_lang: lang };
  const sessionStore = {};
  const clipboardWrites = [];
  const timers = [];

  const sampleChain = [
    {
      player_id: 1,
      name: 'Player A',
      nationality: 'Spain',
      flag: '🇪🇸',
      position: 'Midfield',
      image_url: '',
      stat_key: 'club.goals',
      stat_value: 50,
    },
    {
      player_id: 2,
      name: 'Player B',
      nationality: 'France',
      flag: '🇫🇷',
      position: 'Attack',
      image_url: '',
      stat_key: 'international.caps',
      stat_value: 80,
    },
    {
      player_id: 3,
      name: 'Player C',
      nationality: 'Brazil',
      flag: '🇧🇷',
      position: 'Attack',
      image_url: '',
      stat_key: 'overall.total_goals',
      stat_value: 30,
    },
  ];

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date,
    Math,
    JSON,
    Promise,
    setTimeout: (fn) => {
      const entry = { fn, cleared: false };
      timers.push(entry);
      return timers.length;
    },
    clearTimeout: (id) => {
      if (id >= 1 && id <= timers.length) {
        timers[id - 1].cleared = true;
      }
    },
    setInterval: () => 1,
    clearInterval: () => {},
    document,
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    localStorage: {
      getItem: (k) => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
    },
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(txt);
          return Promise.resolve();
        },
      },
    },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    removeEventListener: () => {},
    history: { replaceState: () => {} },
    fetch: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    DAILY_MOREORLESS_GAME: { game_day: puzzleNum, total_rounds: 2, chain: sampleChain },
    PUZZLE_NUMBER: puzzleNum,
    PUZZLE_ID: puzzleNum,
    IS_BACK_IN_TIME: isBackInTime,
    MAX_BACK_DAYS: maxBackDays,
    DAY_OFFSET: dayOffset,
    GAME_NOTE: '',
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'footy-ui.js' });
  vm.runInContext(FOOTY_PERMALINK_CODE, sandbox, { filename: 'footy-permalink.js' });
  vm.runInContext(ENGINE_KIT_CODE, sandbox, { filename: 'footy-engine-kit.js' });

  // Spy on modal.show, FootyUI.share, FootyUI.confirm, FootyUI.trackGiveUp
  const modalShowCalls = [];
  const shareCalls = [];
  const confirmCalls = [];
  const giveUpTracks = [];

  const origShare = sandbox.FootyUI.share;
  sandbox.FootyUI.share = (opts) => {
    shareCalls.push(opts);
    return origShare(opts);
  };
  sandbox.FootyUI.confirm = (opts) => {
    confirmCalls.push(opts);
  };
  sandbox.FootyUI.trackGiveUp = (opts) => {
    giveUpTracks.push(opts);
  };
  sandbox.FootyUI.initDayNavigation = () => {};
  sandbox.FootyUI.initGameNote = () => {};

  const OrigModal = sandbox.FootyUI.FootyModal;
  sandbox.FootyUI.FootyModal = function SpyModal(cfg) {
    const inst = new OrigModal(cfg);
    const origShow = inst.show.bind(inst);
    inst.show = (opts) => {
      modalShowCalls.push(opts);
      return origShow(opts);
    };
    return inst;
  };

  const docKeydownCountBeforeEngine = (docListeners.keydown || []).length;
  vm.runInContext(MORE_OR_LESS_CODE, sandbox, { filename: 'more_or_less.js' });
  const docKeydownAddedByEngine = (docListeners.keydown || []).length - docKeydownCountBeforeEngine;

  const flushTimers = () => {
    let idx = 0;
    while (idx < timers.length) {
      const entry = timers[idx++];
      if (entry && !entry.cleared) {
        entry.cleared = true;
        entry.fn();
      }
    }
  };

  return {
    sandbox,
    byId,
    document,
    docListeners,
    docKeydownAddedByEngine,
    dialogs,
    makeElement,
    clipboardWrites,
    modalShowCalls,
    shareCalls,
    confirmCalls,
    giveUpTracks,
    flushTimers,
  };
}

// ---------------------------------------------------------------------------
// 1. Complete game -> showEndModal includes lives, customEmojiGrid, backInTimeLinks
//    and inline share calls FootyUI.share with #c= challenge link and _pN permalink
// ---------------------------------------------------------------------------
{
  const env = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5, isBackInTime: false });
  assert.strictEqual(env.byId['give-up-btn-label'].textContent, 'Give Up');
  assert.strictEqual(
    env.byId['puzzle-badge'].textContent,
    'PUZZLE #5',
    'Daily EN puzzle must render PUZZLE #N without past suffix'
  );
  assert.strictEqual(
    env.byId['give-up-btn'].classList.contains('hidden'),
    false,
    '#give-up-btn must be visible during active play'
  );
  assert.strictEqual(
    env.byId['give-up-btn'].disabled,
    false,
    '#give-up-btn must be enabled during active play'
  );

  // Round 1: 80 > 50 (correct: more)
  env.byId['btn-more'].click();
  // Clicking #give-up-btn while isRevealing is true must be ignored
  env.byId['give-up-btn'].click();
  assert.strictEqual(
    env.confirmCalls.length,
    0,
    '#give-up-btn must be ignored while isRevealing is true'
  );
  env.flushTimers();

  // Round 2: 30 < 80 (wrong: more -> loses 1 life, ends with 4 lives left)
  env.byId['btn-more'].click();
  env.flushTimers();

  assert.strictEqual(env.modalShowCalls.length, 1, 'showEndModal must invoke modal.show');
  const modalOpts = env.modalShowCalls[0];
  assert.strictEqual(modalOpts.lives, 4, 'showEndModal must pass remaining non-zero lives');
  assert.strictEqual(
    modalOpts.customEmojiGrid,
    '🟩\n🟥',
    'showEndModal must pass customEmojiGrid built from roundResults'
  );
  assert.ok(
    Array.isArray(modalOpts.backInTimeLinks) && modalOpts.backInTimeLinks.length === 4,
    'showEndModal must pass non-empty backInTimeLinks for puzzle #5'
  );
  assert.strictEqual(
    modalOpts.backInTimeLinks[0].href,
    'more_or_less_p4.html',
    'First back-in-time link must point to puzzle #4'
  );
  const canonicalShareText = env.sandbox.FootyUI.buildShareText(modalOpts);
  assert.ok(
    canonicalShareText.includes('more_or_less_p5.html'),
    'Canonical shareText must include _p5 archive permalink'
  );
  assert.ok(
    canonicalShareText.includes('#c='),
    'Canonical shareText must include encoded challenge link (#c=)'
  );
  assert.ok(
    canonicalShareText.includes('❤️ 4'),
    'Canonical shareText must include remaining lives'
  );

  // Inline share button calls FootyUI.share (not nonexistent FootyUI.FootyShare)
  env.byId['inline-share-btn'].click();
  assert.strictEqual(env.shareCalls.length, 1, 'inline-share-btn must call FootyUI.share');
  assert.strictEqual(env.shareCalls[0].lives, 4);
  assert.strictEqual(env.shareCalls[0].customEmojiGrid, '🟩\n🟥');
  assert.strictEqual(env.clipboardWrites.length, 1);
  assert.ok(
    env.clipboardWrites[0].includes('more_or_less_p5.html') &&
      env.clipboardWrites[0].includes('#c='),
    'Inline share clipboard text must contain canonical permalink and challenge payload'
  );

  // Clicking #give-up-btn after gameOver must be ignored, and button must be hidden & disabled
  assert.strictEqual(
    env.byId['give-up-btn'].classList.contains('hidden'),
    true,
    '#give-up-btn must be hidden after gameOver'
  );
  assert.strictEqual(
    env.byId['give-up-btn'].disabled,
    true,
    '#give-up-btn must be disabled after gameOver'
  );
  env.byId['give-up-btn'].click();
  assert.strictEqual(env.confirmCalls.length, 0, '#give-up-btn must be ignored after gameOver');

  assert.strictEqual(
    env.byId['modal-breakdown-heading'].classList.contains('hidden'),
    false,
    'Non-empty round results must keep #modal-breakdown-heading visible'
  );
  assert.strictEqual(
    env.byId['modal-breakdown-list'].classList.contains('hidden'),
    false,
    'Non-empty round results must keep #modal-breakdown-list visible'
  );
  assert.strictEqual(
    env.byId['modal-breakdown-list'].children.length,
    2,
    'Non-empty round results must render 2 breakdown rows'
  );

  console.log('✓ 1. More or Less modal options, canonical share, and revealing/gameOver guards');
}

// ---------------------------------------------------------------------------
// 2. Back-in-time mode builds Today's Puzzle + adjacent archive links and Spanish uses /es/ + Rendirse
// ---------------------------------------------------------------------------
{
  const envEs = runMoreOrLessEnv({ lang: 'es', puzzleNum: 5, isBackInTime: true, dayOffset: 2 });
  assert.strictEqual(envEs.byId['give-up-btn-label'].textContent, 'Rendirse');
  assert.strictEqual(
    envEs.byId['puzzle-badge'].textContent,
    'PUZZLE #5 — ANTERIOR',
    'Back-in-time ES puzzle must render localized ANTERIOR badge'
  );

  // Wrap modal breakdown heading + list in a shared container like the template
  const breakdownWrapper = makeElement('modal-breakdown-wrapper', 'div');
  breakdownWrapper.appendChild(envEs.byId['modal-breakdown-heading']);
  breakdownWrapper.appendChild(envEs.byId['modal-breakdown-list']);

  // Click #give-up-btn during active play
  envEs.byId['give-up-btn'].click();
  assert.strictEqual(envEs.confirmCalls.length, 1, '#give-up-btn must open FootyUI.confirm');
  envEs.confirmCalls[0].onConfirm();

  assert.strictEqual(
    envEs.byId['modal-breakdown-heading'].classList.contains('hidden'),
    true,
    'Zero-guess surrender must hide #modal-breakdown-heading'
  );
  assert.strictEqual(
    envEs.byId['modal-breakdown-list'].classList.contains('hidden'),
    true,
    'Zero-guess surrender must hide #modal-breakdown-list'
  );
  assert.strictEqual(
    breakdownWrapper.classList.contains('hidden'),
    true,
    'Zero-guess surrender must hide shared modal breakdown wrapper'
  );

  assert.strictEqual(
    envEs.giveUpTracks.length,
    1,
    'Confirming give-up must track FootyUI.trackGiveUp'
  );
  assert.strictEqual(
    envEs.modalShowCalls.length,
    1,
    'Confirming give-up must finish game and open modal'
  );
  const modalOpts = envEs.modalShowCalls[0];
  assert.strictEqual(modalOpts.won, false, 'Give-up must record loss');
  assert.strictEqual(modalOpts.outcome, 'loss');
  assert.strictEqual(modalOpts.lives, 5, 'Give-up preserves current remaining lives in modal opts');
  assert.ok(
    Array.isArray(modalOpts.backInTimeLinks) && modalOpts.backInTimeLinks.length > 0,
    'backInTimeLinks must be populated when isBackInTime is true'
  );
  assert.strictEqual(
    modalOpts.backInTimeLinks[0].href,
    'more_or_less.html',
    "First archive modal link must be Today's Puzzle"
  );
  assert.strictEqual(
    modalOpts.backInTimeLinks[0].label,
    'Puzzle de Hoy',
    "Spanish archive modal must localize Today's Puzzle label"
  );
  assert.strictEqual(
    modalOpts.backInTimeLinks[0].isToday,
    true,
    'First archive modal link must mark isToday: true'
  );
  assert.ok(
    !modalOpts.backInTimeLinks.some((l) => l.href === 'more_or_less_p5.html'),
    'Active archive puzzle #5 must be excluded from adjacent archive links'
  );
  const esShareText = envEs.sandbox.FootyUI.buildShareText(modalOpts);
  assert.ok(
    esShareText.includes('/es/games/more_or_less_p5.html'),
    'Spanish shareText must use /es/games/more_or_less_p5.html permalink'
  );
  assert.ok(esShareText.includes('#c='), 'Spanish shareText must include encoded challenge link');

  console.log(
    "✓ 2. More or Less give-up flow, back-in-time Today's Puzzle + adjacent links, and Spanish /es/ share URL"
  );
}

// ---------------------------------------------------------------------------
// 3. Localized #puzzle-badge for EN past archive and ES daily puzzles
// ---------------------------------------------------------------------------
{
  const envEnPast = runMoreOrLessEnv({
    lang: 'en',
    puzzleNum: 5,
    isBackInTime: true,
    dayOffset: 1,
  });
  assert.strictEqual(
    envEnPast.byId['puzzle-badge'].textContent,
    'PUZZLE #5 — PAST',
    'Back-in-time EN puzzle must render PUZZLE #N — PAST'
  );

  const envEsDaily = runMoreOrLessEnv({
    lang: 'es',
    puzzleNum: 5,
    isBackInTime: false,
    dayOffset: 0,
  });
  assert.strictEqual(
    envEsDaily.byId['puzzle-badge'].textContent,
    'PUZZLE #5',
    'Daily ES puzzle must render PUZZLE #N without past suffix'
  );

  console.log(
    '✓ 3. Localized #puzzle-badge renders PAST / ANTERIOR only when isBackInTime is true'
  );
}

// ---------------------------------------------------------------------------
// 4. Pass & Play defers shot clock start until 950ms reveal lock ends and cancels on rematch/exit
// ---------------------------------------------------------------------------
{
  const envPnp = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });
  const guessCalls = [];
  let startTurnTimerCalls = 0;
  let pnpActive = true;

  envPnp.sandbox.FootyPassAndPlay = {
    isActive: () => pnpActive,
    getActivePlayer: () => ({ index: 0, name: 'Player 1', accent: '#059669' }),
    onGuessResult: (payload) => {
      guessCalls.push(payload);
      return { ended: false, owner: { index: 0, name: 'Player 1', accent: '#059669' } };
    },
    startTurnTimer: () => {
      startTurnTimerCalls += 1;
    },
    onMatchEnd: () => {},
  };

  // Trigger a guess during Pass & Play
  envPnp.flushTimers();
  envPnp.byId['btn-more'].click();
  assert.strictEqual(guessCalls.length, 1, 'Pass & Play guess must call onGuessResult');
  assert.strictEqual(
    guessCalls[0].deferTurnTimer,
    true,
    'more_or_less.js must pass deferTurnTimer: true to FootyEngineKit.onGuessResult'
  );
  assert.strictEqual(
    startTurnTimerCalls,
    0,
    'startTurnTimer must NOT fire before the 950ms reveal timeout completes'
  );
  assert.strictEqual(
    envPnp.byId['btn-more'].disabled,
    true,
    'buttons must remain disabled during the reveal delay'
  );

  // Flush reveal timeout -> buttons unlock and startTurnTimer fires
  envPnp.flushTimers();
  assert.strictEqual(
    envPnp.byId['btn-more'].disabled,
    false,
    'buttons must re-enable once reveal timeout finishes'
  );
  assert.strictEqual(
    startTurnTimerCalls,
    1,
    'startTurnTimer must fire immediately after reveal timeout unlocks buttons'
  );

  // Trigger another guess, then simulate exiting Pass & Play before the reveal timeout fires
  envPnp.byId['btn-more'].click();
  assert.strictEqual(startTurnTimerCalls, 1);
  pnpActive = false;
  envPnp.flushTimers();
  assert.strictEqual(
    startTurnTimerCalls,
    1,
    'startTurnTimer must NOT fire if Pass & Play is no longer active when reveal callback runs'
  );

  console.log(
    '✓ 4. Pass & Play defers shot clock until reveal finishes and suppresses startTurnTimer after exit'
  );
}

// ---------------------------------------------------------------------------
// 5. Keyboard shortcuts are scoped to #fa-guess-panel and blocked behind modal dialogs
// ---------------------------------------------------------------------------
{
  const envKbd = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });

  // Desktop load adds tabindex="-1" and focuses #fa-guess-panel silently so M/L work immediately
  assert.strictEqual(
    envKbd.byId['fa-guess-panel'].getAttribute('tabindex'),
    '-1',
    '#fa-guess-panel must have tabindex="-1" for programmatic focus'
  );
  assert.strictEqual(
    envKbd.document.activeElement,
    envKbd.byId['fa-guess-panel'],
    'Desktop load must place initial focus on #fa-guess-panel when no modal is open'
  );

  // Pressing 'm' immediately after load on #fa-guess-panel advances Round 1
  const envInitialGuess = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });
  assert.strictEqual(
    envInitialGuess.document.activeElement,
    envInitialGuess.byId['fa-guess-panel']
  );
  let initialPrevented = false;
  envInitialGuess.byId['fa-guess-panel'].dispatchEvent({
    type: 'keydown',
    key: 'm',
    preventDefault() {
      initialPrevented = true;
    },
  });
  assert.strictEqual(initialPrevented, true, 'Pressing m on initial load must be handled');
  assert.strictEqual(
    envInitialGuess.byId['challenger-stat-value'].textContent,
    '80',
    'Pressing m immediately after load must submit Round 1'
  );

  // Moving focus to document.body or a header link disables M/L/Arrow keys (WCAG 2.2 SC 2.1.4)
  const headerLink = envKbd.document.createElement('a');
  headerLink.id = 'header-home-link';
  headerLink.focus();
  assert.strictEqual(envKbd.document.activeElement, headerLink);
  let headerPrevented = false;
  envKbd.byId['fa-guess-panel'].dispatchEvent({
    type: 'keydown',
    key: 'l',
    target: headerLink,
    preventDefault() {
      headerPrevented = true;
    },
  });
  assert.strictEqual(
    headerPrevented,
    false,
    'Pressing l while focused on header link must be blocked'
  );
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '?',
    'Pressing l on header link must not submit a guess'
  );
  envKbd.document.activeElement = envKbd.document.body;

  // Shortcuts must be attached to #fa-guess-panel, and document keydown must ignore shortcut keys
  assert.strictEqual(
    (envKbd.byId['fa-guess-panel']._listeners.keydown || []).length,
    1,
    'more_or_less.js must attach its keydown listener to #fa-guess-panel'
  );
  for (const key of ['m', 'M', 'l', 'L', 'ArrowUp', 'ArrowDown']) {
    let docPrevented = false;
    (envKbd.docListeners.keydown || []).forEach((fn) =>
      fn({
        type: 'keydown',
        key,
        target: envKbd.document.body,
        preventDefault() {
          docPrevented = true;
        },
      })
    );
    assert.strictEqual(
      docPrevented,
      false,
      `Global document keydown for ${key} must not call preventDefault`
    );
  }
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '?',
    'Global document keydown for shortcut keys must not submit a guess'
  );

  // Verify updated focus-scoped #kbd-hint copy across EN, ES, PT
  assert.strictEqual(
    envKbd.byId['kbd-hint'].textContent,
    'When focused on More/Less: ↑ / M for More · ↓ / L for Less'
  );
  const envEsKbd = runMoreOrLessEnv({ lang: 'es', puzzleNum: 5 });
  assert.strictEqual(
    envEsKbd.byId['kbd-hint'].textContent,
    'Con foco en Más/Menos: ↑ / M para Más · ↓ / L para Menos'
  );
  const envPtKbd = runMoreOrLessEnv({ lang: 'pt', puzzleNum: 5 });
  assert.strictEqual(
    envPtKbd.byId['kbd-hint'].textContent,
    'Com foco em Mais/Menos: ↑ / M para Mais · ↓ / L para Menos'
  );

  // Modifier keys and unrelated keys inside #fa-guess-panel are ignored without preventDefault
  let prevented = false;
  envKbd.byId['btn-more'].focus();
  envKbd.byId['btn-more'].dispatchEvent({
    type: 'keydown',
    key: 'm',
    ctrlKey: true,
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, false, 'Ctrl+M must not call preventDefault');
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '?',
    'Ctrl+M must not submit a guess'
  );

  envKbd.byId['btn-more'].dispatchEvent({
    type: 'keydown',
    key: 'Tab',
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, false, 'Unrelated keys must not call preventDefault');

  // Open [role="dialog"][aria-modal="true"] blocks shortcuts even when #btn-more is focused
  const settingsModal = envKbd.makeElement('fa-settings-modal', 'div');
  settingsModal.setAttribute('role', 'dialog');
  settingsModal.setAttribute('aria-modal', 'true');
  envKbd.dialogs.push(settingsModal);

  envKbd.byId['btn-more'].dispatchEvent({
    type: 'keydown',
    key: 'm',
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, false, 'Open aria-modal dialog must block shortcut preventDefault');
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '?',
    'Open aria-modal dialog must block guess submission'
  );

  // Hiding the dialog re-enables shortcuts inside #fa-guess-panel
  settingsModal.classList.add('hidden');

  // FootyUI.FootyDialog.isOpen() returning true also blocks shortcuts
  const prevDialog = envKbd.sandbox.FootyUI.FootyDialog;
  envKbd.sandbox.FootyUI.FootyDialog = { isOpen: () => true };
  envKbd.byId['btn-less'].focus();
  envKbd.byId['btn-less'].dispatchEvent({
    type: 'keydown',
    key: 'l',
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, false, 'FootyDialog.isOpen() must block shortcut preventDefault');
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '?',
    'FootyDialog.isOpen() must block guess submission'
  );
  envKbd.sandbox.FootyUI.FootyDialog = prevDialog;

  // Dispatching 'm' on focused #btn-more submits More and preserves focus on #btn-more after transition
  envKbd.byId['btn-more'].focus();
  envKbd.byId['btn-more'].dispatchEvent({
    type: 'keydown',
    key: 'm',
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(
    prevented,
    true,
    'Handled shortcut inside #fa-guess-panel must call preventDefault'
  );
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '80',
    'Pressing m on #btn-more must reveal Player B stat (80)'
  );
  // Simulate browser dropping focus to body while button is disabled during reveal
  envKbd.document.activeElement = envKbd.document.body;
  envKbd.flushTimers();
  assert.strictEqual(
    envKbd.document.activeElement,
    envKbd.byId['btn-more'],
    'Focus must return to #btn-more after round transition for consecutive keyboard play'
  );

  // Dispatching 'ArrowDown' on #btn-less submits Less for round 2
  prevented = false;
  envKbd.byId['btn-less'].focus();
  envKbd.byId['btn-less'].dispatchEvent({
    type: 'keydown',
    key: 'ArrowDown',
    preventDefault() {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, true, 'ArrowDown on #btn-less must call preventDefault');
  assert.strictEqual(
    envKbd.byId['challenger-stat-value'].textContent,
    '30',
    'Pressing ArrowDown on #btn-less must reveal Player C stat (30)'
  );

  console.log(
    '✓ 5. Keyboard shortcuts are scoped to #fa-guess-panel, blocked behind modals, and preserve focus across rounds'
  );
}

// ---------------------------------------------------------------------------
// 6. Live 1v1 opponent turn blocks keyboard shortcuts, keeps buttons disabled,
//    and suppresses startTurnTimer after reveal timeout
// ---------------------------------------------------------------------------
{
  const envLive = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });
  let localTurn = false;
  let startTurnTimerCalls = 0;
  const guessCalls = [];

  envLive.sandbox.FootyPassAndPlay = {
    isActive: () => true,
    isLiveRoomActive: () => true,
    isLocalPlayersTurn: () => localTurn,
    isReplayingRemoteMove: () => false,
    getActivePlayer: () => ({
      index: localTurn ? 0 : 1,
      name: localTurn ? 'P1' : 'P2',
      accent: '#059669',
    }),
    onGuessResult: (payload) => {
      guessCalls.push(payload);
      return { ended: false, owner: { index: 0, name: 'P1', accent: '#059669' } };
    },
    startTurnTimer: () => {
      startTurnTimerCalls += 1;
    },
    onMatchEnd: () => {},
  };

  // Opponent's turn: keyboard shortcuts inside #fa-guess-panel must be blocked
  for (const [btnId, key] of [
    ['btn-more', 'm'],
    ['btn-more', 'ArrowUp'],
    ['btn-less', 'l'],
    ['btn-less', 'ArrowDown'],
  ]) {
    let prevented = false;
    envLive.byId[btnId].focus();
    envLive.byId[btnId].dispatchEvent({
      type: 'keydown',
      key,
      preventDefault() {
        prevented = true;
      },
    });
    assert.strictEqual(
      prevented,
      false,
      `Key ${key} must not call preventDefault during opponent turn`
    );
  }
  assert.strictEqual(
    guessCalls.length,
    0,
    'Keyboard shortcuts must not submit guesses during opponent turn'
  );

  // Local turn with disabled button: keyboard shortcut for that button must be blocked
  localTurn = true;
  envLive.byId['btn-more'].disabled = true;
  let disabledPrevented = false;
  envLive.byId['btn-more'].focus();
  envLive.byId['btn-more'].dispatchEvent({
    type: 'keydown',
    key: 'm',
    preventDefault() {
      disabledPrevented = true;
    },
  });
  assert.strictEqual(disabledPrevented, false, 'Disabled #btn-more must block m shortcut');
  assert.strictEqual(guessCalls.length, 0, 'Disabled #btn-more must not submit a guess');

  // Enable button, submit local guess, then flip to opponent turn before 950ms reveal finishes
  envLive.byId['btn-more'].disabled = false;
  envLive.byId['btn-more'].click();
  assert.strictEqual(guessCalls.length, 1);
  localTurn = false;
  envLive.flushTimers();

  assert.strictEqual(
    envLive.byId['btn-more'].disabled,
    true,
    'renderState must keep #btn-more disabled when reveal finishes during opponent turn'
  );
  assert.strictEqual(
    envLive.byId['btn-less'].disabled,
    true,
    'renderState must keep #btn-less disabled when reveal finishes during opponent turn'
  );
  assert.strictEqual(
    startTurnTimerCalls,
    0,
    'startTurnTimer must NOT fire when reveal finishes during opponent turn'
  );

  console.log(
    '✓ 6. Live 1v1 opponent turn blocks keyboard shortcuts, keeps controls disabled, and skips startTurnTimer'
  );
}

// ---------------------------------------------------------------------------
// 7. Live 1v1 remote replay clears pending timers, advances rounds synchronously
//    without dropping queued moves, and skips finishGame()/onMatchEnd() on final round
// ---------------------------------------------------------------------------
{
  const envReplay = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });
  let replaying = false;
  let localTurn = true;
  let onMatchEndCalls = 0;
  const guessCalls = [];

  envReplay.sandbox.FootyPassAndPlay = {
    isActive: () => true,
    isLiveRoomActive: () => true,
    isLocalPlayersTurn: () => localTurn,
    isReplayingRemoteMove: () => replaying,
    getActivePlayer: () => ({ index: 1, name: 'Opponent', accent: '#0284c7' }),
    onGuessResult: (payload) => {
      guessCalls.push(payload);
      return { ended: false, owner: { index: 1, name: 'Opponent', accent: '#0284c7' } };
    },
    startTurnTimer: () => {},
    onMatchEnd: () => {
      onMatchEndCalls += 1;
    },
  };

  // Local player submits Round 1 -> isRevealing is true and revealTimerId is pending
  envReplay.byId['btn-more'].click();
  assert.strictEqual(guessCalls.length, 1);

  // Before the 950ms reveal timer fires, remote replay delivers Round 2 (final round)
  localTurn = false;
  replaying = true;
  envReplay.byId['btn-less'].disabled = false;
  envReplay.byId['btn-less'].click();
  replaying = false;

  assert.strictEqual(
    guessCalls.length,
    2,
    'Queued remote replay move must not be dropped while a prior local reveal timer is pending'
  );
  assert.strictEqual(
    onMatchEndCalls,
    0,
    'Final replayed round must skip finishGame() and FootyEngineKit.onMatchEnd()'
  );
  assert.strictEqual(
    envReplay.modalShowCalls.length,
    0,
    'Final replayed round must not open solo end modal'
  );
  assert.strictEqual(
    envReplay.byId['arena-section'].classList.contains('hidden'),
    true,
    'Final replayed round should advance board synchronously past last round'
  );

  // Flushing any remaining timers must not trigger stale finishGame/onMatchEnd
  envReplay.flushTimers();
  assert.strictEqual(
    onMatchEndCalls,
    0,
    'Cleared prior reveal timer must not fire stale callbacks after synchronous replay'
  );

  // Multi-move synchronous replay from round 0 through final round without flushing timers
  const envMulti = runMoreOrLessEnv({ lang: 'en', puzzleNum: 5 });
  let multiEndCalls = 0;
  const multiGuessCalls = [];
  envMulti.sandbox.FootyPassAndPlay = {
    isActive: () => true,
    isLiveRoomActive: () => true,
    isLocalPlayersTurn: () => false,
    isReplayingRemoteMove: () => true,
    getActivePlayer: () => ({ index: 1, name: 'Opponent', accent: '#0284c7' }),
    onGuessResult: (payload) => {
      multiGuessCalls.push(payload);
      return { ended: false, owner: { index: 1, name: 'Opponent', accent: '#0284c7' } };
    },
    startTurnTimer: () => {},
    onMatchEnd: () => {
      multiEndCalls += 1;
    },
  };

  envMulti.byId['btn-more'].disabled = false;
  envMulti.byId['btn-more'].click();
  assert.strictEqual(multiGuessCalls.length, 1);
  assert.strictEqual(
    envMulti.byId['round-counter-label'].textContent,
    'Round 2/2',
    'First replayed move must synchronously advance to Round 2/2'
  );
  assert.strictEqual(
    envMulti.byId['btn-less'].disabled,
    true,
    'Buttons must stay disabled after synchronous replay renderState during opponent turn'
  );

  envMulti.byId['btn-less'].disabled = false;
  envMulti.byId['btn-less'].click();
  assert.strictEqual(multiGuessCalls.length, 2, 'Second consecutive replayed move must not drop');
  assert.strictEqual(multiEndCalls, 0, 'Multi-move replay must not invoke onMatchEnd prematurely');

  console.log(
    '✓ 7. Live 1v1 synchronous remote replay clears pending timers, handles multi-move replay, and skips finishGame()'
  );
}

console.log('ALL MORE OR LESS RUNTIME TESTS PASSED!');
