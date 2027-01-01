'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const KIT_PATH = path.join(ROOT, 'games', 'footy-engine-kit.js');
const I18N_PATH = path.join(ROOT, 'games', 'footy-i18n.js');
const UI_PATH = path.join(ROOT, 'games', 'footy-ui.js');

function loadKit(overrides = {}) {
  const listeners = {};
  const doc = {
    readyState: overrides.readyState || 'loading',
    documentElement: {
      lang: overrides.lang || 'en',
      setAttribute() {},
      classList: { add() {}, remove() {}, toggle() {} },
    },
    body: { appendChild() {}, classList: { add() {}, remove() {}, toggle() {} } },
    head: { appendChild() {} },
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    getElementById(id) {
      return (overrides.elements && overrides.elements[id]) || null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {},
      appendChild() {},
      remove() {},
      querySelector: () => null,
    }),
    ...overrides.document,
  };

  const sandbox = {
    console,
    document: doc,
    navigator: { language: overrides.lang || 'en', userAgent: 'node' },
    localStorage: overrides.localStorage || {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    location: overrides.location || {
      pathname: '/games/anyone_but.html',
      search: '',
      href: 'https://footyarcade.com/games/anyone_but.html',
    },
    URLSearchParams,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    setTimeout,
    clearTimeout,
    ...(overrides.loadRealUI ? null : { FootyUI: overrides.FootyUI }),
    FootyI18n: overrides.FootyI18n,
    ...overrides.globals,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  if (overrides.loadRealI18n) {
    vm.runInContext(fs.readFileSync(I18N_PATH, 'utf8'), sandbox);
  }
  if (overrides.loadRealUI) {
    vm.runInContext(fs.readFileSync(UI_PATH, 'utf8'), sandbox);
    if (overrides.FootyUI) {
      Object.assign(sandbox.FootyUI, overrides.FootyUI);
    }
  }
  vm.runInContext(fs.readFileSync(KIT_PATH, 'utf8'), sandbox);
  return {
    kit: sandbox.window.FootyEngineKit,
    sandbox,
    listeners,
  };
}

function makeButton() {
  const handlers = {};
  return {
    addEventListener(type, fn) {
      (handlers[type] = handlers[type] || []).push(fn);
    },
    click() {
      (handlers.click || []).forEach((fn) => fn({ type: 'click' }));
    },
    dispatchKeydown(key, extra = {}) {
      let prevented = false;
      const ev = {
        key,
        preventDefault() {
          prevented = true;
        },
        ...extra,
      };
      (handlers.keydown || []).forEach((fn) => fn(ev));
      return { prevented, event: ev };
    },
  };
}

// 1. onReady: defers when loading, invokes immediately when already interactive/complete
{
  let called = 0;
  const { kit, listeners } = loadKit({ readyState: 'loading' });
  kit.onReady(() => {
    called += 1;
  });
  assert.strictEqual(called, 0, 'onReady should wait for DOMContentLoaded when loading');
  assert.strictEqual((listeners.DOMContentLoaded || []).length, 1);
  listeners.DOMContentLoaded[0]();
  assert.strictEqual(called, 1);

  let immediateCalls = 0;
  const { kit: kit2 } = loadKit({ readyState: 'interactive' });
  kit2.onReady(() => {
    immediateCalls += 1;
  });
  assert.strictEqual(immediateCalls, 1, 'onReady should run synchronously when interactive');
}

// 2. createStandardUI: wires accentColor, storage, modal, lives, wrongGuesses, dayNavigation
{
  const calls = [];
  const fakeUI = {
    initAccentColor(color) {
      calls.push(['accent', color]);
    },
    FootyStorage: function (gameId) {
      calls.push(['storage', gameId]);
      this.gameId = gameId;
    },
    FootyModal: function (opts) {
      calls.push(['modal', opts]);
      this.opts = opts;
    },
    FootyLives: function (opts) {
      calls.push(['lives', opts]);
      this.opts = opts;
    },
    FootyWrongGuesses: function (sectionId, containerId) {
      calls.push(['wrongGuesses', sectionId, containerId]);
      this.sectionId = sectionId;
      this.containerId = containerId;
    },
    initDayNavigation(opts) {
      calls.push(['dayNav', opts]);
      return { nav: true };
    },
  };
  const { kit } = loadKit({ FootyUI: fakeUI });
  const ui = kit.createStandardUI({
    accentColor: '#3b82f6',
    gameId: 'test_game',
    modal: { modalId: 'result-modal', closeOnBackdrop: true },
    lives: { containerId: 'lives-container', initialLives: 5 },
    wrongGuesses: { containerId: 'wrong-guesses-container' },
    dayNavigation: { gameId: 'test_game', maxBackDays: 7 },
  });
  assert.strictEqual(ui.storage.gameId, 'test_game');
  assert.strictEqual(ui.modal.opts.closeOnBackdrop, true);
  assert.strictEqual(ui.livesCtrl.opts.initialLives, 5);
  assert.strictEqual(ui.wrongGuesses.containerId, 'wrong-guesses-container');
  assert.deepStrictEqual(
    calls.map((c) => c[0]),
    ['accent', 'storage', 'wrongGuesses', 'lives', 'modal', 'dayNav']
  );
}

// 3. bindGiveUpButton: uses FootyI18n.t for EN, ES, and PT with streak context, rescue hint, and mode switch
for (const lang of ['en', 'es', 'pt']) {
  const btn = makeButton();
  let confirmOpts = null;
  let gaveUp = false;
  let isGameOver = false;
  let hintTriggered = 0;
  const trackedEvents = [];
  const { kit, sandbox } = loadKit({
    lang,
    location: {
      pathname:
        lang === 'es'
          ? '/es/games/top_transfers.html'
          : lang === 'pt'
            ? '/pt/games/top_transfers.html'
            : '/games/top_transfers.html',
      search: '',
    },
    loadRealI18n: true,
    loadRealUI: true,
    elements: { 'give-up-btn': btn },
    FootyUI: {
      confirm(opts) {
        confirmOpts = sandbox.FootyUI.FootyModal.resolveGiveUpRescueOptions(opts);
      },
      trackEvent(name, params) {
        trackedEvents.push({ name, params });
      },
      FootyDailyProgress: {
        getSnapshot() {
          return {
            games: [
              { id: 'top_transfers', title: 'Top Transfers', isCompleted: false },
              { id: 'more_or_less', title: 'More or Less', isCompleted: false },
              { id: 'played_with', title: 'Played With', isCompleted: false },
            ],
            nextGame: { id: 'played_with', title: 'Played With', isCompleted: false },
          };
        },
        resolveGameUrl(target, opts) {
          const prefix = opts.lang === 'es' ? '/es' : opts.lang === 'pt' ? '/pt' : '';
          return `${prefix}/games/${target.id}.html`;
        },
      },
    },
  });
  kit.bindGiveUpButton({
    buttonId: 'give-up-btn',
    gameId: 'top_transfers',
    storage: { getStats: () => ({ streak: 4, bestStreak: 6 }) },
    getScore: () => 2,
    getHintAction: () => () => {
      hintTriggered += 1;
    },
    isGameOver: () => isGameOver,
    onConfirm: () => {
      gaveUp = true;
    },
  });
  btn.click();
  assert.ok(confirmOpts && confirmOpts.title && confirmOpts.message);
  assert.ok(confirmOpts.streakNote && confirmOpts.streakNote.tone === 'safe');
  assert.ok(
    confirmOpts.streakNote.text.includes('4'),
    `${lang}: streakNote should include streak count`
  );
  assert.ok(confirmOpts.rescueAction && typeof confirmOpts.rescueAction.onClick === 'function');
  assert.ok(
    confirmOpts.switchModeAction &&
      confirmOpts.switchModeAction.href.endsWith('/games/more_or_less.html')
  );
  if (lang === 'es') {
    assert.strictEqual(confirmOpts.title, '¿RENDIRSE?');
    assert.strictEqual(confirmOpts.confirmText, 'RENDIRSE');
    assert.strictEqual(confirmOpts.rescueAction.label, 'USAR UNA PISTA');
  } else if (lang === 'pt') {
    assert.strictEqual(confirmOpts.title, 'DESISTIR?');
    assert.strictEqual(confirmOpts.confirmText, 'DESISTIR');
    assert.strictEqual(confirmOpts.rescueAction.label, 'USAR UMA DICA');
  } else {
    assert.strictEqual(confirmOpts.title, 'GIVE UP?');
    assert.strictEqual(confirmOpts.confirmText, 'GIVE UP');
    assert.strictEqual(confirmOpts.rescueAction.label, 'USE A HINT INSTEAD');
  }

  // Hint rescue triggers hint without calling onConfirm and emits analytics
  confirmOpts.rescueAction.onClick();
  assert.strictEqual(hintTriggered, 1);
  assert.strictEqual(gaveUp, false);
  assert.strictEqual(trackedEvents[0].name, 'give_up_rescue_hint');
  assert.strictEqual(trackedEvents[0].params.from_game, 'top_transfers');
  assert.strictEqual(trackedEvents[0].params.streak, 4);

  // Mode switch emits beacon analytics without calling onConfirm
  confirmOpts.switchModeAction.onClick();
  assert.strictEqual(gaveUp, false);
  assert.strictEqual(trackedEvents[1].name, 'give_up_rescue_switch');
  assert.strictEqual(trackedEvents[1].params.to_game, 'more_or_less');
  assert.strictEqual(trackedEvents[1].params.useBeacon, true);

  // Confirming Give Up still invokes onConfirm
  confirmOpts.onConfirm();
  assert.strictEqual(gaveUp, true);

  // No-op when game is already over
  gaveUp = false;
  confirmOpts = null;
  isGameOver = true;
  btn.click();
  assert.strictEqual(gaveUp, false);
  assert.strictEqual(confirmOpts, null);
}

// 3b. bindGiveUpButton: zero progress warns about loss; Pass & Play and Archive hide solo streak/switch
{
  const btn = makeButton();
  let confirmOpts = null;
  let pnpActive = false;
  let isBit = false;
  const { kit, sandbox } = loadKit({
    lang: 'en',
    location: { pathname: '/games/top_transfers.html', search: '' },
    loadRealI18n: true,
    loadRealUI: true,
    elements: { 'give-up-btn': btn },
    globals: {
      FootyPassAndPlay: { isActive: () => pnpActive },
    },
    FootyUI: {
      confirm(opts) {
        confirmOpts = sandbox.FootyUI.FootyModal.resolveGiveUpRescueOptions(opts);
      },
      FootyDailyProgress: {
        getSnapshot: () => ({
          games: [{ id: 'more_or_less', title: 'More or Less', isCompleted: false }],
        }),
        resolveGameUrl: (t) => `${t.id}.html`,
      },
    },
  });
  kit.bindGiveUpButton({
    buttonId: 'give-up-btn',
    gameId: 'top_transfers',
    isBackInTime: () => isBit,
    storage: { getStats: () => ({ streak: 3 }) },
    getScore: () => 0,
    onConfirm: () => {},
  });

  // Zero progress with active streak warns about resetting streak
  btn.click();
  assert.strictEqual(confirmOpts.streakNote.tone, 'warn');
  assert.ok(confirmOpts.streakNote.text.includes('3'));
  assert.ok(confirmOpts.switchModeAction);

  // Pass & Play hides solo streak note and mode switch
  pnpActive = true;
  confirmOpts = null;
  btn.click();
  assert.strictEqual(confirmOpts.streakNote, undefined);
  assert.strictEqual(confirmOpts.switchModeAction, undefined);

  // Archive (Back-in-Time) hides solo streak note and mode switch
  pnpActive = false;
  isBit = true;
  confirmOpts = null;
  btn.click();
  assert.strictEqual(confirmOpts.streakNote, undefined);
  assert.strictEqual(confirmOpts.switchModeAction, undefined);
}

// 4. bindGuessEnter: explicit modes preserve exact autocomplete & preventDefault semantics
{
  // 4a. select-or-submit: prevents default, selects highlighted/top when list visible, submits when hidden
  const input1 = makeButton();
  let listHidden1 = false;
  const list1 = { classList: { contains: (c) => c === 'hidden' && listHidden1 } };
  const events1 = [];
  const { kit: kit1 } = loadKit({
    elements: { 'guess-input': input1, 'autocomplete-list': list1 },
  });
  kit1.bindGuessEnter({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    mode: 'select-or-submit',
    dropdown: () => ({ selectHighlightedOrTop: () => events1.push('selectHighlightedOrTop') }),
    onSubmit: () => events1.push('submit'),
  });
  const r1a = input1.dispatchKeydown('Enter');
  assert.strictEqual(r1a.prevented, true);
  assert.deepStrictEqual(events1, ['selectHighlightedOrTop']);

  listHidden1 = true;
  const r1b = input1.dispatchKeydown('Enter');
  assert.strictEqual(r1b.prevented, true);
  assert.deepStrictEqual(events1, ['selectHighlightedOrTop', 'submit']);

  // 4b. select-and-submit: prevents default, selects highlighted/top when list visible AND submits
  const input2 = makeButton();
  let listHidden2 = false;
  const list2 = { classList: { contains: (c) => c === 'hidden' && listHidden2 } };
  const events2 = [];
  const { kit: kit2 } = loadKit({
    elements: { 'guess-input': input2, 'autocomplete-list': list2 },
  });
  kit2.bindGuessEnter({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    mode: 'select-and-submit',
    dropdown: () => ({ selectHighlightedOrTop: () => events2.push('selectHighlightedOrTop') }),
    onSubmit: () => events2.push('submit'),
  });
  const r2a = input2.dispatchKeydown('Enter');
  assert.strictEqual(r2a.prevented, true);
  assert.deepStrictEqual(events2, ['selectHighlightedOrTop', 'submit']);

  events2.length = 0;
  listHidden2 = true;
  input2.dispatchKeydown('Enter');
  assert.deepStrictEqual(events2, ['submit']);

  // 4c. submit-when-hidden: only submits when list has 'hidden', respects preventDefault flag
  const input3 = makeButton();
  let listHidden3 = false;
  const list3 = { classList: { contains: (c) => c === 'hidden' && listHidden3 } };
  const events3 = [];
  const { kit: kit3 } = loadKit({
    elements: { 'guess-input': input3, 'autocomplete-list': list3 },
  });
  kit3.bindGuessEnter({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    mode: 'submit-when-hidden',
    preventDefault: true,
    onSubmit: () => events3.push('submit'),
  });
  const r3a = input3.dispatchKeydown('Enter');
  assert.strictEqual(r3a.prevented, false);
  assert.deepStrictEqual(events3, []);

  listHidden3 = true;
  const r3b = input3.dispatchKeydown('Enter');
  assert.strictEqual(r3b.prevented, true);
  assert.deepStrictEqual(events3, ['submit']);
}

// 5. createPersistenceLifecycle: save/restore/checkPlayed/hydrate + isRestore guard
{
  const savedProgress = new Map();
  const savedResults = new Map();
  const fakeStorage = {
    saveInProgress(num, state) {
      savedProgress.set(num, state);
    },
    getInProgress(num) {
      return savedProgress.get(num) || null;
    },
    getPuzzleResult(num) {
      return savedResults.get(num) || null;
    },
    getStats() {
      return { streak: 3, bestStreak: 5 };
    },
  };
  const { kit } = loadKit({
    FootyUI: {
      buildBackInTimeLinks: () => [],
    },
  });
  let gameOver = false;
  let hydrated = null;
  let restoredResult = null;
  const lc = kit.createPersistenceLifecycle({
    storage: () => fakeStorage,
    gameId: 'test_game',
    puzzleNum: () => 42,
    isBackInTime: () => false,
    maxBackDays: () => 7,
    isGameOver: () => gameOver,
    buildState: () => ({ step: 2, lives: 4 }),
    onRestoreInProgress: (saved) => {
      hydrated = saved;
      return true;
    },
    onAlreadyPlayed: (saved, meta) => {
      restoredResult = { saved, isRestore: meta.isRestore };
      return true;
    },
  });

  lc.save();
  assert.deepStrictEqual(savedProgress.get(42), { step: 2, lives: 4 });

  // No-op when gameOver is true
  savedProgress.clear();
  gameOver = true;
  lc.save();
  assert.strictEqual(savedProgress.size, 0);
  gameOver = false;
  lc.save();

  // Restore in-progress when not yet completed (returns false because puzzle is still playable)
  assert.strictEqual(lc.hydrate(), false);
  assert.deepStrictEqual(hydrated, { step: 2, lives: 4 });
  assert.strictEqual(restoredResult, null);

  // Completed puzzle takes precedence over in-progress and passes isRestore: true
  savedResults.set(42, { won: true, score: '3/3' });
  hydrated = null;
  assert.strictEqual(lc.hydrate(), true);
  assert.strictEqual(hydrated, null);
  assert.deepStrictEqual(restoredResult, {
    saved: { won: true, score: '3/3' },
    isRestore: true,
  });
}

// 6. Static guard: all 10 non-Top10 engines use FootyEngineKit and have zero hardcoded ES give-up ternaries
{
  const nonTop10Engines = [
    'anyone_but.js',
    'club_connect.js',
    'linem_up.js',
    'more_or_less.js',
    'passport_fc.js',
    'played_with.js',
    'player_chain.js',
    'teammates.js',
    'this_and_that.js',
    'transfer_destination.js',
  ];
  for (const file of nonTop10Engines) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'engines', file), 'utf8');
    assert.ok(src.includes('FootyEngineKit.onReady('), `${file} must use FootyEngineKit.onReady`);
    assert.ok(
      src.includes('FootyEngineKit.createStandardUI('),
      `${file} must use FootyEngineKit.createStandardUI`
    );
    assert.ok(
      src.includes('FootyEngineKit.createPersistenceLifecycle('),
      `${file} must use FootyEngineKit.createPersistenceLifecycle`
    );
    assert.ok(
      !src.includes("isEs ? '¿Te rindes?'"),
      `${file} must not hardcode ES give-up dialog ternaries`
    );
    assert.ok(
      !src.includes('window.FootyLeagueMode.getStorageScope'),
      `${file} must use FootyEngineKit.getLeagueScope instead of hand-rolled getStorageScope ternaries`
    );
    assert.ok(
      !src.includes('function isActiveLeagueMode('),
      `${file} must use FootyEngineKit.isActiveLeagueMode instead of duplicating isActiveLeagueMode`
    );
  }

  // Top10 engines must remain untouched / independent of FootyEngineKit
  for (const file of ['top_scorers.js', 'top_transfers.js']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'engines', file), 'utf8');
    assert.ok(!src.includes('FootyEngineKit'), `${file} must not depend on FootyEngineKit`);
  }
}

// 7. Indexed rarity helpers and benchmark cache exports
{
  const { kit } = loadKit();
  assert.strictEqual(typeof kit.getRarityWeightAtIndex, 'function');
  assert.strictEqual(typeof kit.createRarityLookup, 'function');
  assert.strictEqual(kit.getRarityWeightAtIndex(0, '09'), 5);
  assert.strictEqual(kit.getRarityWeightAtIndex(1, '09'), 95);
  assert.strictEqual(kit.getRarityWeightAtIndex(5, '09'), 50);

  const lookup = kit.createRarityLookup(['Alpha', 'Beta'], '28');
  assert.strictEqual(lookup('Alpha'), 15);
  assert.strictEqual(lookup('beta'), 85);
  assert.strictEqual(lookup('Missing'), 50);

  const pool = ['Alpha', 'Beta'];
  const b1 = kit.getSlotRarityBenchmarks(pool, '28');
  const b2 = kit.getSlotRarityBenchmarks(pool, '28');
  assert.strictEqual(b1, b2, 'getSlotRarityBenchmarks must memoize by candidates reference');

  // createRarityLookup & lookupPlayerRarityWeight WeakMap memoization (with fallback normalizer)
  let reads = 0;
  const rawPool = ['Alpha', 'Beta'];
  const proxiedPool = new Proxy(rawPool, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) reads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const lu1 = kit.createRarityLookup(proxiedPool, '28');
  const lu2 = kit.createRarityLookup(proxiedPool, '28');
  assert.strictEqual(lu1, lu2, 'createRarityLookup must memoize using stable fallback normalizer');
  assert.strictEqual(kit.lookupPlayerRarityWeight('Alpha', proxiedPool, '28'), 15);
  assert.strictEqual(kit.lookupPlayerRarityWeight('beta', proxiedPool, '28'), 85);
  assert.strictEqual(reads, 2, 'Repeat lookup calls must scan candidates only once');

  // Invalidation on weightStr, buckets, normFn, and length changes
  assert.strictEqual(kit.lookupPlayerRarityWeight('Alpha', proxiedPool, '82'), 85);
  assert.strictEqual(reads, 4, 'Changed weightStr must invalidate rarity lookup cache');

  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Alpha', proxiedPool, '28', [9, 8, 7, 6, 5, 4, 3, 2, 1, 1]),
    7
  );
  assert.strictEqual(reads, 6, 'Changed buckets must invalidate rarity lookup cache');

  const customNorm = (s) => String(s || '').toUpperCase();
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('ALPHA', proxiedPool, '28', null, customNorm),
    15
  );
  assert.strictEqual(reads, 8, 'Custom normFn must invalidate rarity lookup cache');
  assert.strictEqual(kit.lookupPlayerRarityWeight('BETA', proxiedPool, '28', null, customNorm), 85);
  assert.strictEqual(reads, 8, 'Same custom normFn must hit rarity lookup cache');

  rawPool.push('Gamma');
  assert.strictEqual(kit.lookupPlayerRarityWeight('Gamma', proxiedPool, '289'), 95);
  assert.strictEqual(reads, 11, 'Changed candidates.length must invalidate rarity lookup cache');
}

// 8. isActiveLeagueMode: permalink guard, missing FootyLeagueMode, matching and mismatched gameId
{
  // Missing FootyLeagueMode returns false safely
  const { kit: noLmKit } = loadKit({
    location: { pathname: '/games/club_connect.html', search: '' },
  });
  assert.strictEqual(noLmKit.isActiveLeagueMode('club_connect'), false);

  // Matching gameId returns true on daily page
  const { kit: matchKit } = loadKit({
    location: { pathname: '/games/club_connect.html', search: '' },
    globals: {
      FootyLeagueMode: {
        active: { slug: 'premier-league', gameId: 'club_connect' },
      },
    },
  });
  assert.strictEqual(matchKit.isActiveLeagueMode('club_connect'), true);
  // Mismatched gameId returns false
  assert.strictEqual(matchKit.isActiveLeagueMode('played_with'), false);

  // Omitted active.gameId matches any gameId when slug is present
  const { kit: anyGameKit } = loadKit({
    location: { pathname: '/games/played_with.html', search: '' },
    globals: {
      FootyLeagueMode: {
        active: { slug: 'la-liga' },
      },
    },
  });
  assert.strictEqual(anyGameKit.isActiveLeagueMode('played_with'), true);

  // Missing slug returns false
  const { kit: noSlugKit } = loadKit({
    location: { pathname: '/games/played_with.html', search: '' },
    globals: {
      FootyLeagueMode: {
        active: { gameId: 'played_with' },
      },
    },
  });
  assert.strictEqual(noSlugKit.isActiveLeagueMode('played_with'), false);

  // Permalink URLs (_pN.html and _dN.html, case-insensitive) always return false
  for (const pathname of [
    '/games/club_connect_p42.html',
    '/games/played_with_d7.html',
    '/es/games/player_chain_P100.HTML',
  ]) {
    const { kit: permKit } = loadKit({
      location: { pathname, search: '' },
      globals: {
        FootyLeagueMode: {
          active: { slug: 'premier-league', gameId: 'club_connect' },
        },
      },
    });
    assert.strictEqual(
      permKit.isActiveLeagueMode('club_connect'),
      false,
      `Permalink ${pathname} must disable active league mode`
    );
  }
}

// 9. loadPassAndPlay & bindPassAndPlay: script-src derivation, /es/games/ fallback, deduplication, click & auto-open
(async () => {
  // 9a. Script-src derivation preserves version query & relative prefix + deduplicates in-flight promise
  {
    const appended = [];
    const { kit, sandbox } = loadKit({
      location: { pathname: '/games/anyone_but.html', search: '' },
      document: {
        head: { appendChild: (s) => appended.push(s) },
        createElement: (tag) => ({
          tag,
          removed: false,
          remove() {
            this.removed = true;
          },
        }),
        querySelector: (sel) =>
          sel.includes('footy-engine-kit')
            ? { getAttribute: () => '../games/footy-engine-kit.min.js?v=30' }
            : null,
      },
    });
    const p1 = kit.loadPassAndPlay();
    const p2 = kit.loadPassAndPlay();
    assert.strictEqual(p1, p2, 'Concurrent loadPassAndPlay calls must share in-flight promise');
    assert.strictEqual(appended.length, 1, 'Only one script tag should be appended');
    assert.strictEqual(appended[0].src, '../games/footy-pass-and-play.min.js?v=30');
    const fakeCtrl = { openSetup() {} };
    sandbox.FootyPassAndPlay = fakeCtrl;
    appended[0].onload();
    assert.strictEqual(await p1, fakeCtrl);
    // Subsequent call resolves immediately without appending another script
    assert.strictEqual(await kit.loadPassAndPlay(), fakeCtrl);
    assert.strictEqual(appended.length, 1);
  }

  // 9b. Fallback URL resolution for /es/games/ vs /games/ when script tag is absent
  for (const [pathname, expectedSrc] of [
    ['/es/games/anyone_but.html', '../../games/footy-pass-and-play.min.js'],
    ['/games/anyone_but.html', '../games/footy-pass-and-play.min.js'],
  ]) {
    const appended = [];
    const { kit, sandbox } = loadKit({
      location: { pathname, search: '' },
      document: {
        head: { appendChild: (s) => appended.push(s) },
        createElement: (tag) => ({ tag, remove() {} }),
        querySelector: () => null,
      },
    });
    const p = kit.loadPassAndPlay();
    assert.strictEqual(appended[0].src, expectedSrc, `Unexpected fallback src for ${pathname}`);
    sandbox.FootyPassAndPlay = { ok: true };
    appended[0].onload();
    assert.deepStrictEqual(await p, { ok: true });
  }

  // 9c. Missing mount target rejects cleanly; load error resets promise for retry
  {
    const { kit } = loadKit({
      document: { head: null, body: null, querySelector: () => null },
    });
    await assert.rejects(() => kit.loadPassAndPlay(), /Pass & Play load failed/);

    const appended = [];
    const { kit: retryKit, sandbox } = loadKit({
      document: {
        head: { appendChild: (s) => appended.push(s) },
        createElement: (tag) => ({
          tag,
          removed: false,
          remove() {
            this.removed = true;
          },
        }),
        querySelector: () => null,
      },
    });
    const failed = retryKit.loadPassAndPlay();
    appended[0].onerror(new Error('network'));
    await assert.rejects(() => failed, /network/);
    assert.strictEqual(appended[0].removed, true);

    const retry = retryKit.loadPassAndPlay();
    assert.strictEqual(appended.length, 2, 'Retry after failure should append a new script');
    sandbox.FootyPassAndPlay = { retried: true };
    appended[1].onload();
    assert.deepStrictEqual(await retry, { retried: true });
  }

  // 9d. bindPassAndPlay: button click binding, adapter getter, error suppression, and ?mode=pass-and-play auto-open
  {
    const btn = makeButton();
    const opened = [];
    const timers = [];
    let loadErrors = 0;
    const { kit } = loadKit({
      location: { pathname: '/es/games/top_scorers.html', search: '?mode=pass-and-play' },
      elements: { 'pnp-trigger-btn': btn },
      FootyUI: {
        notifyLoadError: () => {
          loadErrors += 1;
        },
      },
      globals: {
        FootyPassAndPlay: { openSetup: (adapter) => opened.push(adapter) },
        setTimeout: (fn, delay) => timers.push({ fn, delay }),
      },
    });
    kit.bindPassAndPlay(() => ({ gameId: 'top_scorers' }));
    assert.strictEqual(timers.length, 1, '?mode=pass-and-play must schedule auto-open');
    assert.strictEqual(timers[0].delay, 0);

    btn.click();
    await Promise.resolve();
    assert.deepStrictEqual(opened, [{ gameId: 'top_scorers' }]);

    timers[0].fn();
    await Promise.resolve();
    assert.strictEqual(opened.length, 2, 'Auto-open timer must invoke openSetup');
    assert.strictEqual(loadErrors, 0);

    // Custom buttonId and safe error suppression when load fails
    const customBtn = makeButton();
    let customErrors = 0;
    const { kit: failKit } = loadKit({
      location: { pathname: '/games/more_or_less.html', search: '' },
      elements: { 'custom-pnp-btn': customBtn },
      document: { head: null, body: null, querySelector: () => null },
      FootyUI: {
        notifyLoadError: () => {
          customErrors += 1;
        },
      },
      globals: { setTimeout },
    });
    failKit.bindPassAndPlay({ gameId: 'more_or_less' }, { buttonId: 'custom-pnp-btn' });
    customBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.strictEqual(
      customErrors,
      1,
      'Load errors must be caught and forwarded to notifyLoadError'
    );
  }

  // 9e. Static guard: zero duplicated loadPassAndPlay or #pnp-trigger-btn wiring across all engines,
  // and bindPassAndPlay delegation across all 9 Pass & Play engines
  {
    const allEngineFiles = [
      ...fs
        .readdirSync(path.join(ROOT, 'src', 'engines'))
        .filter((f) => f.endsWith('.js'))
        .sort()
        .map((f) => path.join('src', 'engines', f)),
      path.join('games', 'footy-top10-engine.js'),
    ];
    for (const rel of allEngineFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(
        !src.includes('function loadPassAndPlay'),
        `${rel} must not define a local loadPassAndPlay`
      );
      assert.ok(
        !src.includes('pnp-trigger-btn'),
        `${rel} must not duplicate #pnp-trigger-btn trigger wiring`
      );
    }

    const pnpEngines = [
      path.join('src', 'engines', 'anyone_but.js'),
      path.join('src', 'engines', 'linem_up.js'),
      path.join('src', 'engines', 'more_or_less.js'),
      path.join('src', 'engines', 'passport_fc.js'),
      path.join('src', 'engines', 'player_chain.js'),
      path.join('src', 'engines', 'teammates.js'),
      path.join('src', 'engines', 'this_and_that.js'),
      path.join('src', 'engines', 'transfer_destination.js'),
      path.join('games', 'footy-top10-engine.js'),
    ];
    for (const rel of pnpEngines) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(
        src.includes('bindPassAndPlay(') || src.includes('bindPassAndPlay?.('),
        `${rel} must delegate Pass & Play bootstrap to FootyEngineKit.bindPassAndPlay`
      );
    }
  }

  // 10. writeJsonStorage and removeStorageItem: normal persistence, replay isolation, error safety
  {
    const backing = Object.create(null);
    let replayGameId = null;
    const { kit } = loadKit({
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null),
        setItem: (k, v) => {
          backing[k] = String(v);
        },
        removeItem: (k) => {
          delete backing[k];
        },
      },
      globals: {
        FootyLeagueMode: {
          isReplayMode: (gid) => Boolean(replayGameId && (!gid || gid === replayGameId)),
        },
      },
    });

    // Empty key is a safe no-op
    assert.strictEqual(kit.writeJsonStorage('', { a: 1 }, 'anyone_but'), false);
    assert.strictEqual(kit.removeStorageItem('', 'anyone_but'), false);
    assert.deepStrictEqual(Object.keys(backing), []);

    // Non-replay mode writes and removes normally
    assert.strictEqual(kit.writeJsonStorage('snap_key', { score: 5 }, 'anyone_but'), true);
    assert.strictEqual(backing.snap_key, JSON.stringify({ score: 5 }));

    // Replay mode for matching gameId skips write and remove without mutating localStorage
    replayGameId = 'anyone_but';
    assert.strictEqual(kit.writeJsonStorage('snap_key', { score: 0 }, 'anyone_but'), false);
    assert.strictEqual(
      backing.snap_key,
      JSON.stringify({ score: 5 }),
      'writeJsonStorage must preserve existing snapshot during replay'
    );
    assert.strictEqual(kit.removeStorageItem('snap_key', 'anyone_but'), false);
    assert.strictEqual(
      backing.snap_key,
      JSON.stringify({ score: 5 }),
      'removeStorageItem must preserve existing key during replay'
    );

    // Replay mode for a different gameId does not block writes/removals for other games
    assert.strictEqual(kit.writeJsonStorage('other_key', { ok: true }, 'passport_fc'), true);
    assert.strictEqual(backing.other_key, JSON.stringify({ ok: true }));
    assert.strictEqual(kit.removeStorageItem('other_key', 'passport_fc'), true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(backing, 'other_key'), false);

    // Non-replay removal deletes the key
    replayGameId = null;
    assert.strictEqual(kit.removeStorageItem('snap_key', 'anyone_but'), true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(backing, 'snap_key'), false);

    // Quota / privacy errors from localStorage are caught safely
    const { kit: throwingKit } = loadKit({
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });
    assert.strictEqual(throwingKit.writeJsonStorage('k', { a: 1 }, 'anyone_but'), false);
    assert.strictEqual(throwingKit.removeStorageItem('k', 'linem_up'), false);
  }

  // 11. createPersistenceLifecycle.clearPendingLoss: guarded during active Pass & Play, allowed in solo
  {
    let pnpActive = false;
    let clearCalls = 0;
    let pendingFlag = true;
    let pendingLossFinalized = 0;
    const fakeStorage = {
      saveInProgress() {},
      getInProgress() {
        return { step: 1, lives: 0, pendingLoss: pendingFlag };
      },
      clearPendingLoss(num, bit) {
        clearCalls += 1;
        assert.strictEqual(num, 99);
        assert.strictEqual(bit, false);
        if (!pendingFlag) return false;
        pendingFlag = false;
        return true;
      },
      getPuzzleResult() {
        return null;
      },
    };
    const { kit } = loadKit({
      globals: {
        FootyPassAndPlay: {
          isActive: () => pnpActive,
        },
      },
    });
    const lc = kit.createPersistenceLifecycle({
      storage: () => fakeStorage,
      gameId: 'anyone_but',
      puzzleNum: () => 99,
      isBackInTime: () => false,
      isGameOver: () => false,
      buildState: () => ({ step: 1, lives: 0 }),
      onRestoreInProgress: () => true,
      onPendingLoss: () => {
        pendingLossFinalized += 1;
      },
    });

    // While Pass & Play is active, clearPendingLoss must return false and skip storage mutation
    pnpActive = true;
    assert.strictEqual(
      lc.clearPendingLoss(),
      false,
      'clearPendingLoss must return false while Pass & Play is active'
    );
    assert.strictEqual(clearCalls, 0, 'store.clearPendingLoss must not be called during PnP');
    assert.strictEqual(pendingFlag, true, 'solo pendingLoss flag must remain true during PnP');

    // Returning to solo and restoring still enforces pending-loss finalization
    pnpActive = false;
    assert.strictEqual(lc.restore(), true);
    assert.strictEqual(
      pendingLossFinalized,
      1,
      'restore() must still invoke onPendingLoss after exiting Pass & Play'
    );

    // In solo mode, clearPendingLoss clears pendingLoss normally
    assert.strictEqual(
      lc.clearPendingLoss(),
      true,
      'clearPendingLoss must succeed in solo mode when pendingLoss is true'
    );
    assert.strictEqual(clearCalls, 1);
    assert.strictEqual(pendingFlag, false);
  }

  console.log('test_footy_engine_kit.js: all checks passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
