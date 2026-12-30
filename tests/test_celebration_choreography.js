/**
 * tests/test_celebration_choreography.js
 * Deterministic Node VM unit tests for the shared editorial celebration choreography:
 *  - .is-win framing, finite emerald-and-gold confetti burst + 1.8s cleanup
 *  - 550ms score & streak requestAnimationFrame count-up + snap on restore/skipConfetti/reduced-motion
 *  - Zero-mistake Clean Sheet pill (EN/ES) across lives-based and wrongGuesses-based modes
 *  - Streak milestone tiers (3, 7, 14, 30 days) in end-game modal and lobby strip
 *  - 12/12 Daily Sweep banner (EN/ES) in end-game modal and lobby strip + single-fire dailySweep SFX
 *  - FootySfx streak/milestone/dailySweep cues & missing wrong cue in non-FootyLives modes
 *  - Critical CSS isolation (all celebration styles live in deferred CSS only)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');
const FOOTY_SFX_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-sfx.js'), 'utf8');

function createDomElement(tagName = 'DIV', id = '', registry = null) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    _className: '',
    get className() {
      return this._className || Array.from(classes).join(' ');
    },
    set className(val) {
      this._className = String(val || '');
      classes.clear();
      this._className
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    href: '',
    innerHTML: '',
    textContent: '',
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    parentElement: null,
    parentNode: null,
    get firstChild() {
      return this.children[0] || null;
    },
    get firstElementChild() {
      return this.children[0] || null;
    },
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    },
    classList: {
      add: (...cls) => {
        cls.forEach((c) => classes.add(c));
        el._className = Array.from(classes).join(' ');
      },
      remove: (...cls) => {
        cls.forEach((c) => classes.delete(c));
        el._className = Array.from(classes).join(' ');
      },
      toggle: (c, force) => {
        const shouldAdd = force !== undefined ? Boolean(force) : !classes.has(c);
        if (shouldAdd) classes.add(c);
        else classes.delete(c);
        el._className = Array.from(classes).join(' ');
        return shouldAdd;
      },
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') {
        this.id = String(v);
        if (registry) registry.set(this.id, this);
      }
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      if (child) {
        if (child.id && registry) registry.set(child.id, child);
        child.parentElement = this;
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      if (newNode.id && registry) registry.set(newNode.id, newNode);
      newNode.parentElement = this;
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      return newNode;
    },
    remove() {
      if (this.id && registry && registry.get(this.id) === this) {
        registry.delete(this.id);
      }
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
        this.parentNode = null;
      }
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((h) => h !== fn);
    },
    querySelector(sel) {
      if (!sel) return null;
      const idMatch = sel.match(/^#([A-Za-z0-9_-]+)$/);
      if (idMatch) {
        const targetId = idMatch[1];
        for (const c of this.children) {
          if (c.id === targetId) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
        return null;
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const c of this.children) {
          if (c.classList.contains(cls)) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  if (id && registry) registry.set(id, el);
  return el;
}

function createEnv({
  url = 'https://playmaker.best/games/top_transfers.html',
  reducedMotion = false,
  includeLobby = false,
  includeSfx = false,
  withRaf = true,
} = {}) {
  const parsed = new URL(url);
  const isEs = parsed.pathname === '/es' || parsed.pathname.startsWith('/es/');
  const store = { playmaker_cookie_consent: 'granted' };
  const elementsById = new Map();
  const sfxCalls = [];
  const timeouts = new Map();
  let nextTimeoutId = 1;
  const rafQueue = new Map();
  let nextRafId = 1;
  let fakeNow = 1000;

  const mk = (tag, id = '') => createDomElement(tag, id, elementsById);

  const modal = mk('DIV', 'result-modal');
  modal.classList.add('hidden');
  const modalCard = mk('DIV', '');
  modalCard.className = 'fa-modal-card';
  modal.appendChild(modalCard);

  const modalIcon = mk('SPAN', 'modal-icon');
  const headerWrap = mk('DIV', '');
  const modalTitle = mk('H2', 'modal-title');
  const modalMsg = mk('P', 'modal-message');
  headerWrap.appendChild(modalTitle);
  headerWrap.appendChild(modalMsg);

  const statsBox = mk('DIV', '');
  const scoreCol = mk('DIV', '');
  const modalScore = mk('SPAN', 'modal-score');
  scoreCol.appendChild(modalScore);
  const streakCol = mk('DIV', '');
  const modalStreak = mk('SPAN', 'modal-streak');
  streakCol.appendChild(modalStreak);
  statsBox.appendChild(scoreCol);
  statsBox.appendChild(streakCol);

  const actionGroup = mk('DIV', '');
  actionGroup.className = 'flex gap-3 pt-1';
  const shareBtn = mk('BUTTON', 'modal-share-btn');
  const closeBtn2 = mk('BUTTON', 'modal-close-btn2');
  actionGroup.appendChild(shareBtn);
  actionGroup.appendChild(closeBtn2);

  modalCard.appendChild(modalIcon);
  modalCard.appendChild(headerWrap);
  modalCard.appendChild(statsBox);
  modalCard.appendChild(actionGroup);

  const hubStrip = includeLobby ? mk('DIV', 'fa-daily-progress-strip') : null;
  if (hubStrip) hubStrip.classList.add('hidden');

  const body = mk('BODY', '');
  body.appendChild(modal);
  if (hubStrip) body.appendChild(hubStrip);

  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    fetch: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    performance: { now: () => fakeNow },
    localStorage,
    sessionStorage: localStorage,
    setTimeout: (fn, ms) => {
      const id = nextTimeoutId++;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      timeouts.delete(id);
    },
    setInterval: () => 1,
    clearInterval: () => {},
    navigator: { userAgent: 'node', vibrate: () => true },
    document: {
      readyState: 'loading',
      documentElement: {
        lang: isEs ? 'es' : 'en',
        style: { setProperty: () => {} },
        setAttribute: () => {},
        classList: { add: () => {}, remove: () => {} },
      },
      head: mk('HEAD', ''),
      body,
      createElement: (tag) => mk(tag, ''),
      getElementById: (id) => elementsById.get(id) || null,
      querySelector: (sel) => {
        if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        return body.querySelector(sel);
      },
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    window: {
      location: {
        href: parsed.href,
        origin: parsed.origin,
        hostname: parsed.hostname,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
      },
      matchMedia: (q) => ({
        matches: reducedMotion && String(q).includes('prefers-reduced-motion: reduce'),
      }),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
      localStorage,
      sessionStorage: localStorage,
      navigator: { userAgent: 'node', vibrate: () => true },
    },
  };

  if (withRaf) {
    sandbox.requestAnimationFrame = (fn) => {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    };
    sandbox.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };
    sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
    sandbox.window.cancelAnimationFrame = sandbox.cancelAnimationFrame;
  }

  sandbox.globalThis = sandbox.window;
  sandbox.self = sandbox.window;
  sandbox.window.document = sandbox.document;
  sandbox.window.performance = sandbox.performance;

  vm.runInNewContext(FOOTY_I18N_CODE, sandbox);
  sandbox.FootyI18n = sandbox.window.FootyI18n;
  vm.runInNewContext(FOOTY_UI_CODE, sandbox);
  sandbox.FootyUI = sandbox.window.FootyUI;
  if (includeLobby) {
    vm.runInNewContext(FOOTY_LOBBY_CODE, sandbox);
    sandbox.FootyLobby = sandbox.window.FootyLobby;
  }
  if (includeSfx) {
    vm.runInNewContext(FOOTY_SFX_CODE, sandbox);
  } else {
    sandbox.window.FootySfx = {
      play: (cue) => {
        sfxCalls.push(cue);
        return true;
      },
    };
  }

  return {
    sandbox,
    window: sandbox.window,
    document: sandbox.document,
    FootyUI: sandbox.window.FootyUI,
    FootyLobby: sandbox.window.FootyLobby,
    FootySfx: sandbox.window.FootySfx,
    elements: {
      modal,
      modalCard,
      modalIcon,
      modalTitle,
      modalScore,
      modalStreak,
      shareBtn,
      hubStrip,
    },
    sfxCalls,
    timeouts,
    rafQueue,
    flushRaf(stepMs) {
      fakeNow += stepMs;
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      pending.forEach(([, fn]) => fn(fakeNow));
    },
    flushTimeouts() {
      const pending = Array.from(timeouts.entries());
      timeouts.clear();
      pending.forEach(([, item]) => item.fn());
    },
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running shared celebration choreography unit tests...');

test('adds .is-win, spawns finite confetti + cleans up at 1.8s, animates count-up, and renders Clean Sheet', () => {
  const env = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
  const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });

  modal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    lives: 5,
    initialLives: 5,
    streak: 7,
    gameId: 'top_transfers',
  });

  assert.strictEqual(env.elements.modalCard.classList.contains('is-win'), true);
  assert.strictEqual(env.elements.modalCard.classList.contains('is-win-static'), false);

  const confetti = env.document.getElementById('fa-win-confetti');
  assert.ok(confetti, 'Should render #fa-win-confetti layer on live win');
  assert.strictEqual(confetti.getAttribute('aria-hidden'), 'true');
  assert.ok(confetti.innerHTML.includes('#059669') && confetti.innerHTML.includes('#F59E0B'));

  const cleanSheet = env.document.getElementById('fa-modal-clean-sheet');
  assert.ok(cleanSheet && !cleanSheet.classList.contains('hidden'));
  assert.ok(cleanSheet.textContent.includes('CLEAN SHEET'));

  // Count-up starts at 0 and finishes cleanly within 550ms
  assert.strictEqual(env.elements.modalScore.textContent, '0/10');
  assert.strictEqual(env.elements.modalStreak.textContent, '0');
  env.flushRaf(275);
  const midScore = parseInt(env.elements.modalScore.textContent.split('/')[0], 10);
  assert.ok(
    midScore > 0 && midScore <= 10,
    `Expected intermediate count-up score, got ${midScore}`
  );
  env.flushRaf(325);
  assert.strictEqual(env.elements.modalScore.textContent, '10/10');
  assert.strictEqual(env.elements.modalStreak.textContent, '7');

  const delta = env.document.getElementById('fa-modal-streak-delta');
  assert.ok(delta && !delta.classList.contains('hidden') && delta.textContent === '+1');

  // 7-day milestone strip and milestone SFX
  const milestone = env.document.getElementById('fa-modal-milestone-banner');
  assert.ok(milestone && milestone.getAttribute('data-milestone-tier') === '7');
  assert.ok(milestone.innerHTML.includes('7-Day Streak'));
  assert.strictEqual(env.document.getElementById('fa-modal-streak-milestone'), null);
  assert.deepStrictEqual(env.sfxCalls, ['milestone']);

  // Confetti cleans up after timeout
  env.flushTimeouts();
  assert.strictEqual(env.document.getElementById('fa-win-confetti'), null);
});

test('suppresses confetti, count-up, and duplicate audio on skipConfetti or isRestore while keeping badges', () => {
  for (const flag of [{ skipConfetti: true }, { isRestore: true }]) {
    const env = createEnv({ url: 'https://playmaker.best/es/games/more_or_less.html' });
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      wrongGuesses: 0,
      streak: 14,
      gameId: 'more_or_less',
      ...flag,
    });

    assert.strictEqual(env.elements.modalCard.classList.contains('is-win'), true);
    assert.strictEqual(env.elements.modalCard.classList.contains('is-win-static'), true);
    assert.strictEqual(env.document.getElementById('fa-win-confetti'), null);
    assert.strictEqual(env.elements.modalScore.textContent, '10/10');
    assert.strictEqual(String(env.elements.modalStreak.textContent), '14');
    assert.deepStrictEqual(env.sfxCalls, []);

    const cleanSheet = env.document.getElementById('fa-modal-clean-sheet');
    assert.ok(cleanSheet && cleanSheet.textContent.includes('PORTERÍA A CERO'));

    const milestone = env.document.getElementById('fa-modal-milestone-banner');
    assert.ok(milestone && milestone.getAttribute('data-milestone-tier') === '14');
    assert.ok(milestone.classList.contains('is-static'));
  }
});

test('respects prefers-reduced-motion: disables confetti and count-up while preserving static badges', () => {
  const env = createEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    reducedMotion: true,
  });
  assert.strictEqual(env.FootyUI.prefersReducedMotion(), true);

  const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
  modal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    lives: 5,
    initialLives: 5,
    streak: 30,
    gameId: 'top_transfers',
  });

  assert.strictEqual(env.elements.modalCard.classList.contains('is-win'), true);
  assert.strictEqual(env.elements.modalCard.classList.contains('is-win-static'), true);
  assert.strictEqual(env.document.getElementById('fa-win-confetti'), null);
  assert.strictEqual(env.elements.modalScore.textContent, '10/10');
  assert.strictEqual(String(env.elements.modalStreak.textContent), '30');

  const cleanSheet = env.document.getElementById('fa-modal-clean-sheet');
  assert.ok(cleanSheet && !cleanSheet.classList.contains('hidden'));
  const milestone = env.document.getElementById('fa-modal-milestone-banner');
  assert.ok(milestone && milestone.getAttribute('data-milestone-tier') === '30');
  assert.ok(milestone.classList.contains('is-static'));
});

test('renders distinct milestone tiers (3, 7, 14, 30) in both end-game modal and lobby strip', () => {
  for (const tier of [3, 7, 14, 30]) {
    const env = createEnv({ url: 'https://playmaker.best/', includeLobby: true });
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
      streak: tier,
      isRestore: true,
    });
    const mEl = env.document.getElementById('fa-modal-milestone-banner');
    assert.strictEqual(mEl.getAttribute('data-milestone-tier'), String(tier));
    assert.strictEqual(mEl.getAttribute('data-badge-id'), `streak_${tier}`);
    assert.ok(mEl.classList.contains('fa-modal-milestone-banner'));

    env.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: tier });
    assert.ok(
      env.elements.hubStrip.innerHTML.includes(`data-milestone-tier="${tier}"`),
      `Lobby streak pill must include data-milestone-tier="${tier}"`
    );
    assert.ok(
      env.elements.hubStrip.innerHTML.includes(`fa-streak-tier-${tier}`),
      `Lobby streak pill must include fa-streak-tier-${tier}`
    );
  }
});

test('renders 12/12 Daily Sweep banner in modal and lobby (EN/ES) and plays dailySweep cue once', () => {
  const enEnv = createEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    includeLobby: true,
  });
  const todayIso = new Date().toISOString().slice(0, 10);
  enEnv.FootyUI.GAMES_REGISTRY.forEach((g) => {
    new enEnv.FootyUI.FootyStorage(g.id).recordResult(10, true, 10, 10, false, 'win', {
      puzzleDate: todayIso,
    });
  });

  const modal1 = new enEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  modal1.show({ won: true, score: 10, maxScore: 10, streak: 7, gameId: 'top_transfers' });

  const dailyBox = enEnv.document.getElementById('fa-modal-daily-progress');
  const ctaWrap = enEnv.document.getElementById('fa-modal-next-game-wrap');
  assert.ok(dailyBox.classList.contains('is-daily-sweep'));
  assert.ok(dailyBox.innerHTML.includes('DAILY SWEEP 12/12'));
  assert.ok(
    ctaWrap.innerHTML.includes('id="fa-modal-share-scorecard-btn"') &&
      ctaWrap.innerHTML.includes('is-daily-sweep-primary'),
    '12/12 modal must style #fa-modal-share-scorecard-btn with is-daily-sweep-primary'
  );
  assert.strictEqual(
    enEnv.elements.shareBtn.classList.contains('is-daily-sweep-primary'),
    false,
    'Single-game #modal-share-btn must not receive is-daily-sweep-primary'
  );
  assert.deepStrictEqual(enEnv.sfxCalls, ['dailySweep']);

  // Second live modal open on the same day must NOT replay dailySweep
  const modal2 = new enEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  modal2.show({ won: true, score: 10, maxScore: 10, streak: 7, gameId: 'top_scorers' });
  assert.deepStrictEqual(enEnv.sfxCalls, ['dailySweep', 'milestone']);

  // Lobby EN & ES Daily Sweep banners + once-per-day confetti burst
  enEnv.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 7 });
  assert.ok(enEnv.elements.hubStrip.classList.contains('is-daily-sweep'));
  assert.ok(enEnv.elements.hubStrip.innerHTML.includes('DAILY SWEEP 12/12'));
  assert.ok(
    enEnv.elements.hubStrip.innerHTML.indexOf('id="fa-hub-all-done-badge"') <
      enEnv.elements.hubStrip.innerHTML.indexOf('class="fa-daily-strip-share-row"'),
    '12/12 Daily Sweep must render #fa-hub-all-done-badge above .fa-daily-strip-share-row'
  );
  const sweepConfetti = enEnv.document.getElementById('fa-lobby-sweep-confetti');
  assert.ok(sweepConfetti, '12/12 Daily Sweep must spawn #fa-lobby-sweep-confetti');
  assert.ok(
    sweepConfetti.innerHTML.includes('fa-lobby-confetti-piece'),
    'Lobby sweep confetti must contain particle elements'
  );
  const cleanupTimers = Array.from(enEnv.timeouts.values()).filter((t) => t.ms === 1800);
  assert.ok(cleanupTimers.length >= 1, 'Lobby sweep confetti must schedule 1800ms auto-cleanup');
  cleanupTimers.forEach((t) => t.fn());
  assert.strictEqual(
    enEnv.elements.hubStrip.children.some((c) => c.id === 'fa-lobby-sweep-confetti'),
    false,
    'Lobby sweep confetti must be removed after 1800ms cleanup'
  );

  // Second render on the same UTC day must NOT replay confetti
  enEnv.FootyLobby.renderDailyProgressStrip({ lang: 'es', arcadeStreak: 7 });
  assert.ok(enEnv.elements.hubStrip.innerHTML.includes('PLENO DIARIO 12/12'));
  assert.strictEqual(
    enEnv.elements.hubStrip.children.some((c) => c.id === 'fa-lobby-sweep-confetti'),
    false,
    'Same-day re-render must not replay #fa-lobby-sweep-confetti'
  );

  // Reduced motion must spawn zero lobby confetti nodes
  const rmEnv = createEnv({
    url: 'https://playmaker.best/',
    includeLobby: true,
    reducedMotion: true,
  });
  rmEnv.FootyUI.GAMES_REGISTRY.forEach((g) => {
    new rmEnv.FootyUI.FootyStorage(g.id).recordResult(10, true, 10, 10, false, 'win', {
      puzzleDate: todayIso,
    });
  });
  rmEnv.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 7 });
  assert.strictEqual(
    rmEnv.elements.hubStrip.children.some((c) => c.id === 'fa-lobby-sweep-confetti'),
    false,
    'prefersReducedMotion() must prevent spawning #fa-lobby-sweep-confetti'
  );
});

test('exposes streak, milestone, and dailySweep in FootySfx and fires wrong cue in non-FootyLives modes', () => {
  const env = createEnv({
    url: 'https://playmaker.best/games/teammates.html',
    includeSfx: true,
  });
  for (const cue of ['streak', 'milestone', 'dailySweep']) {
    assert.ok(env.FootySfx.CUES.includes(cue), `FootySfx.CUES must include ${cue}`);
    assert.strictEqual(env.FootySfx.play(cue), true, `Expected FootySfx.play('${cue}') to succeed`);
  }

  // Non-FootyLives mode (no activeLivesController) triggers wrong cue on miss
  const noLivesEnv = createEnv({ url: 'https://playmaker.best/games/teammates.html' });
  noLivesEnv.FootyUI.trackGuess({ isCorrect: false, guess: 'Wrong Player' });
  noLivesEnv.FootyUI.trackGuess({ isCorrect: false, isDuplicate: true, guess: 'Wrong Player' });
  assert.deepStrictEqual(noLivesEnv.sfxCalls, ['wrong']);

  // FootyLives-managed mode does NOT double-play wrong cue via trackGuess
  const livesEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
  const lives = new livesEnv.FootyUI.FootyLives({ initial: 5 });
  assert.strictEqual(lives.getInitial(), 5);
  lives.lose();
  livesEnv.FootyUI.trackGuess({ isCorrect: false, guess: 'Wrong Player' });
  assert.deepStrictEqual(livesEnv.sfxCalls, ['wrong']);
});

test('keeps all new celebration CSS out of critical stylesheet (0 bytes added to critical CSS)', () => {
  const criticalCss = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.min.css'), 'utf8');
  const lobbyCriticalCss = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-lobby-critical.min.css'),
    'utf8'
  );
  const deferredCss = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-ui-deferred.min.css'),
    'utf8'
  );
  const lobbyDeferredCss = fs.readFileSync(
    path.join(REPO_ROOT, 'games', 'footy-lobby-deferred.min.css'),
    'utf8'
  );
  const chunksDir = path.join(REPO_ROOT, 'games', 'chunks');
  const lazyChunksCss = fs
    .readdirSync(chunksDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => fs.readFileSync(path.join(chunksDir, name), 'utf8'))
    .join('\n');
  const nonCriticalCss = `${deferredCss}\n${lobbyDeferredCss}\n${lazyChunksCss}`;
  for (const token of [
    '.fa-modal-card.is-win',
    '.fa-win-confetti',
    '.fa-clean-sheet-pill',
    '.fa-streak-milestone',
    '.fa-daily-sweep-banner',
    '.fa-lobby-sweep-confetti',
  ]) {
    assert.ok(!criticalCss.includes(token), `Critical CSS must not contain ${token}`);
    assert.ok(!lobbyCriticalCss.includes(token), `Lobby critical CSS must not contain ${token}`);
    assert.ok(nonCriticalCss.includes(token), `Deferred CSS or lazy chunks must contain ${token}`);
  }
});

test('plays milestone SFX once for Trophy Shelf unlocks (wins_10, explorer_12, precision_5, streak_100) without win/streak double-fire', () => {
  const explicitBadgeCases = [
    {
      badge: { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy' },
      streak: 2,
    },
    {
      badge: {
        id: 'explorer_12',
        category: 'explorer',
        target: 12,
        accent: 'green',
        icon: 'compass',
      },
      streak: 1,
    },
    {
      badge: {
        id: 'precision_5',
        category: 'precision',
        target: 5,
        accent: 'green',
        icon: 'target',
      },
      streak: 4,
    },
  ];
  for (const { badge, streak } of explicitBadgeCases) {
    const env = createEnv({ url: 'https://playmaker.best/games/played_with.html' });
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      streak,
      gameId: 'played_with',
      newlyUnlockedMilestones: [badge],
    });
    assert.deepStrictEqual(
      env.sfxCalls,
      ['milestone'],
      `Expected single milestone SFX for ${badge.id}, got ${JSON.stringify(env.sfxCalls)}`
    );
    const banner = env.document.getElementById('fa-modal-milestone-banner');
    assert.ok(banner, `Expected #fa-modal-milestone-banner for ${badge.id}`);
    assert.strictEqual(banner.getAttribute('data-badge-id'), badge.id);
  }

  // 50-day and 100-day streaks (beyond legacy [30, 14, 7, 3] tiers) play milestone once
  for (const streakTier of [50, 100]) {
    const env = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      streak: streakTier,
      gameId: 'top_transfers',
    });
    assert.deepStrictEqual(
      env.sfxCalls,
      ['milestone'],
      `Expected single milestone SFX for streak_${streakTier}, got ${JSON.stringify(env.sfxCalls)}`
    );
    const banner = env.document.getElementById('fa-modal-milestone-banner');
    assert.ok(banner, `Expected #fa-modal-milestone-banner for streak_${streakTier}`);
    assert.strictEqual(banner.getAttribute('data-badge-id'), `streak_${streakTier}`);
  }

  // Live storage-driven wins_10 unlock: non-destructive SFX check preserves consumeLastMilestoneUnlocks for banner
  const liveEnv = createEnv({ url: 'https://playmaker.best/games/played_with.html' });
  const todayIso = new Date().toISOString().slice(0, 10);
  const pastDay = '2026-03-01';
  const priorGames = liveEnv.FootyUI.GAMES_REGISTRY.slice(0, 9);
  for (const g of priorGames) {
    liveEnv.window.localStorage.setItem(
      `footy_v2_${g.id}`,
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: pastDay,
        history: { [pastDay]: { won: true, outcome: 'win', score: 10, maxScore: 10 } },
      })
    );
  }
  new liveEnv.FootyUI.FootyStorage('played_with').recordResult(10, true, 10, 10, false, 'win', {
    puzzleDate: todayIso,
  });
  const liveModal = new liveEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  liveModal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 1,
    gameId: 'played_with',
  });
  assert.deepStrictEqual(
    liveEnv.sfxCalls,
    ['milestone'],
    `Live wins_10 unlock must play milestone once, got ${JSON.stringify(liveEnv.sfxCalls)}`
  );
  const liveBanner = liveEnv.document.getElementById('fa-modal-milestone-banner');
  assert.ok(liveBanner, 'Non-destructive early unlock check must still populate milestone banner');
  assert.strictEqual(liveBanner.getAttribute('data-badge-id'), 'wins_10');
});

test('guards milestone SFX against dailySweep precedence, excluded modes, and explicit empty unlocks', () => {
  // 1. Simultaneous 12/12 daily sweep + sweep_1/explorer_12 plays only dailySweep once
  const sweepEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
  const todayIso = new Date().toISOString().slice(0, 10);
  sweepEnv.FootyUI.GAMES_REGISTRY.forEach((g) => {
    new sweepEnv.FootyUI.FootyStorage(g.id).recordResult(10, true, 10, 10, false, 'win', {
      puzzleDate: todayIso,
    });
  });
  const sweepModal = new sweepEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  sweepModal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 1,
    gameId: 'top_transfers',
    newlyUnlockedMilestones: [
      { id: 'sweep_1', category: 'sweep', target: 1, accent: 'amber', icon: 'crown' },
      { id: 'explorer_12', category: 'explorer', target: 12, accent: 'green', icon: 'compass' },
    ],
  });
  assert.deepStrictEqual(sweepEnv.sfxCalls, ['dailySweep']);

  // 2. Excluded modes (league pack, Pass & Play, non-repair archive) must not play milestone SFX
  const leagueEnv = createEnv({
    url: 'https://playmaker.best/games/top_transfers.html?league=premier-league',
  });
  leagueEnv.window.FootyLeagueMode = {
    active: { slug: 'premier-league', gameId: 'top_transfers', leagueName: 'Premier League' },
  };
  new leagueEnv.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 1,
    gameId: 'top_transfers',
    newlyUnlockedMilestones: [
      { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy' },
    ],
  });
  assert.deepStrictEqual(leagueEnv.sfxCalls, ['win']);
  assert.strictEqual(leagueEnv.document.getElementById('fa-modal-milestone-banner'), null);

  const pnpEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
  new pnpEnv.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 1,
    gameId: 'top_transfers',
    isPassAndPlay: true,
    newlyUnlockedMilestones: [
      { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy' },
    ],
  });
  assert.deepStrictEqual(pnpEnv.sfxCalls, ['win']);
  assert.strictEqual(pnpEnv.document.getElementById('fa-modal-milestone-banner'), null);

  const archiveEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers_d1.html' });
  new archiveEnv.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 7,
    gameId: 'top_transfers',
    isBackInTime: true,
    newlyUnlockedMilestones: [
      { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy' },
    ],
  });
  assert.deepStrictEqual(archiveEnv.sfxCalls, ['streak']);
  assert.strictEqual(archiveEnv.document.getElementById('fa-modal-milestone-banner'), null);

  // 3. Explicit newlyUnlockedMilestones: [] suppresses fallback getLastMilestoneUnlocks() & per-game streak
  const emptyEnv = createEnv({ url: 'https://playmaker.best/games/played_with.html' });
  const pastDay = '2026-03-01';
  for (const g of emptyEnv.FootyUI.GAMES_REGISTRY.slice(0, 9)) {
    emptyEnv.window.localStorage.setItem(
      `footy_v2_${g.id}`,
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: pastDay,
        history: { [pastDay]: { won: true, outcome: 'win', score: 10, maxScore: 10 } },
      })
    );
  }
  new emptyEnv.FootyUI.FootyStorage('played_with').recordResult(10, true, 10, 10, false, 'win', {
    puzzleDate: todayIso,
  });
  new emptyEnv.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 7,
    gameId: 'played_with',
    newlyUnlockedMilestones: [],
  });
  assert.deepStrictEqual(emptyEnv.sfxCalls, ['streak']);
  assert.strictEqual(emptyEnv.document.getElementById('fa-modal-milestone-banner'), null);
});

console.log(`\nAll ${passed} celebration choreography tests passed!`);
