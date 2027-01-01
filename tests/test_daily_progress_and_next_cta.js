/**
 * tests/test_daily_progress_and_next_cta.js
 * Deterministic Node VM unit tests for:
 *  - FootyDailyProgress snapshot calculation, priority sorting, and archive isolation
 *  - UTC midnight countdown formatting and interval cleanup
 *  - EN/ES URL resolution across hub and game contexts
 *  - FootyModal.show() dynamic daily progress bar + next-game CTA injection & hide() timer cleanup
 *  - FootyLobby.renderDailyProgressStrip() EN/ES rendering & next_game_cta_click analytics
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');

function createDomElement(tagName = 'DIV', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    className: '',
    href: '',
    innerHTML: '',
    textContent: '',
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    parentElement: null,
    parentNode: null,
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'href') this.href = String(v);
    },
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'href') return this.href || attrs.href || null;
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
        child.parentElement = this;
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      newNode.parentElement = this;
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) {
        this.children.splice(idx, 0, newNode);
      } else {
        this.children.push(newNode);
      }
      return newNode;
    },
    remove() {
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
    dispatchClick() {
      const ev = { preventDefault: () => {}, target: this };
      if (typeof this.onclick === 'function') this.onclick(ev);
      (listeners.click || []).forEach((fn) => fn(ev));
    },
    querySelector(sel) {
      if (!sel) return null;
      const idMatch = sel.match(/^#([A-Za-z0-9_-]+)$/);
      if (idMatch) {
        const targetId = idMatch[1];
        // Check children first
        for (const c of this.children) {
          if (c.id === targetId) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
        // Also inspect innerHTML for dynamically rendered elements with that id
        if (this.innerHTML && this.innerHTML.includes(`id="${targetId}"`)) {
          const proxy = this._virtualEls && this._virtualEls[targetId];
          if (proxy) return proxy;
          const created = createDomElement('DIV', targetId);
          const hrefMatch = this.innerHTML.match(new RegExp(`id="${targetId}"[^>]*href="([^"]+)"`));
          if (hrefMatch) created.href = hrefMatch[1];
          const btnInnerMatch = this.innerHTML.match(
            new RegExp(`<button[^>]*id="${targetId}"[^>]*>([\\s\\S]*?)<\\/button>`)
          );
          if (btnInnerMatch) created.innerHTML = btnInnerMatch[1];
          if (!this._virtualEls) this._virtualEls = {};
          this._virtualEls[targetId] = created;
          return created;
        }
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const c of this.children) {
          if (c.classList.contains(cls) || String(c.className).includes(cls)) return c;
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
  return el;
}

function createEnv({
  url = 'https://playmaker.best/games/top_transfers.html',
  includeLobby = false,
} = {}) {
  const parsed = new URL(url);
  const isEs = parsed.pathname === '/es' || parsed.pathname.startsWith('/es/');
  const isPt = parsed.pathname === '/pt' || parsed.pathname.startsWith('/pt/');
  const docLang = isEs ? 'es' : isPt ? 'pt' : 'en';
  const store = { playmaker_cookie_consent: 'granted' };
  const fetchCalls = [];
  const gtagCalls = [];
  const activeIntervals = new Map();
  const activeTimeouts = new Map();
  let nextTimerId = 1;

  const elementsById = new Map();
  const registerEl = (el) => {
    if (el && el.id) elementsById.set(el.id, el);
    return el;
  };

  const modal = registerEl(createDomElement('DIV', 'result-modal'));
  modal.classList.add('hidden');
  const modalCard = createDomElement('DIV', '');
  modalCard.classList.add('fa-modal-card');
  modalCard.className = 'fa-modal-card';
  modal.appendChild(modalCard);

  const modalIcon = registerEl(createDomElement('SPAN', 'modal-icon'));
  const modalTitle = registerEl(createDomElement('H3', 'modal-title'));
  const modalMsg = registerEl(createDomElement('P', 'modal-message'));
  const modalScore = registerEl(createDomElement('SPAN', 'modal-score'));
  const modalStreak = registerEl(createDomElement('SPAN', 'modal-streak'));
  const actionGroup = createDomElement('DIV', '');
  actionGroup.className = 'flex gap-3 pt-1';
  const shareBtn = registerEl(createDomElement('BUTTON', 'modal-share-btn'));
  const closeBtn2 = registerEl(createDomElement('BUTTON', 'modal-close-btn2'));
  actionGroup.appendChild(shareBtn);
  actionGroup.appendChild(closeBtn2);

  modalCard.appendChild(modalIcon);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalMsg);
  modalCard.appendChild(modalScore);
  modalCard.appendChild(modalStreak);
  modalCard.appendChild(actionGroup);

  const hubStrip = registerEl(createDomElement('SECTION', 'fa-daily-progress-strip'));
  hubStrip.classList.add('hidden');
  const globalPlayed = registerEl(createDomElement('SPAN', 'global-played'));
  const globalWins = registerEl(createDomElement('SPAN', 'global-wins'));
  const globalStreak = registerEl(createDomElement('SPAN', 'global-streak'));
  const globalArcadeStreak = registerEl(createDomElement('SPAN', 'global-arcade-streak'));

  const doc = {
    readyState: 'loading',
    referrer: '',
    documentElement: {
      lang: docLang,
      style: { setProperty: () => {} },
    },
    head: createDomElement('HEAD', 'head'),
    body: createDomElement('BODY', 'body'),
    createElement: (tag) => createDomElement(tag, ''),
    getElementById: (id) => {
      if (elementsById.has(id)) return elementsById.get(id);
      const fromModal = modalCard.querySelector(`#${id}`);
      if (fromModal) return fromModal;
      const fromStrip = hubStrip.querySelector(`#${id}`);
      if (fromStrip) return fromStrip;
      return null;
    },
    querySelector: (sel) => modalCard.querySelector(sel),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mockFetch = (fetchUrl, opts) => {
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (body && body.type === 'analytics_batch' && Array.isArray(body.events)) {
      for (const ev of body.events) {
        fetchCalls.push({ url: fetchUrl, body: ev });
      }
    } else {
      fetchCalls.push({ url: fetchUrl, body });
    }
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
      json: () => Promise.resolve({ status: 'success' }),
    });
  };

  const mockGtag = (...args) => gtagCalls.push(args);

  const mockWin = {
    location: {
      href: url,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    document: doc,
    gtag: mockGtag,
    dataLayer: [],
    fetch: mockFetch,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
  };

  const sandbox = {
    window: mockWin,
    self: mockWin,
    document: doc,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
      get length() {
        return Object.keys(store).length;
      },
      key: (i) => Object.keys(store)[i] || null,
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    navigator: {
      language: isEs ? 'es-ES' : isPt ? 'pt-BR' : 'en-US',
      userAgent: 'node-vm-test',
      clipboard: { writeText: () => Promise.resolve() },
    },
    location: mockWin.location,
    gtag: mockGtag,
    dataLayer: mockWin.dataLayer,
    fetch: mockFetch,
    URL,
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      activeTimeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      activeTimeouts.delete(id);
    },
    setInterval: (fn, ms) => {
      const id = nextTimerId++;
      activeIntervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id) => {
      activeIntervals.delete(id);
    },
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };
  sandbox.globalThis = sandbox;
  mockWin.window = mockWin;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, ctx);
  sandbox.FootyI18n = mockWin.FootyI18n;
  vm.runInContext(FOOTY_UI_CODE, ctx);
  sandbox.FootyUI = mockWin.FootyUI;
  if (includeLobby) {
    vm.runInContext(FOOTY_LOBBY_CODE, ctx);
    sandbox.FootyLobby = mockWin.FootyLobby;
  }

  return {
    window: mockWin,
    FootyUI: mockWin.FootyUI,
    FootyI18n: mockWin.FootyI18n,
    FootyLobby: mockWin.FootyLobby,
    store,
    modal,
    modalCard,
    hubStrip,
    activeTimeouts,
    flushTimeouts: () => {
      const entries = Array.from(activeTimeouts.entries());
      activeTimeouts.clear();
      for (const [, t] of entries) {
        if (typeof t.fn === 'function') t.fn();
      }
    },
    globalPlayed,
    globalWins,
    globalStreak,
    globalArcadeStreak,
    sandbox,
    doc,
    fetchCalls,
    gtagCalls,
    activeIntervals,
  };
}

console.log('▶ Running Daily Progress & Next-Game CTA Tests...\n');

// 1. UTC Midnight Countdown formatting & cleanup
{
  const { FootyUI, activeIntervals } = createEnv();
  const dp = FootyUI.FootyDailyProgress;
  assert.ok(dp, 'FootyDailyProgress must be exported on FootyUI');

  const sampleMidday = new Date('2026-12-17T12:17:51Z');
  assert.strictEqual(dp.formatUtcCountdown(sampleMidday), '11:42:09');

  const sampleLate = new Date('2026-12-17T23:59:59Z');
  assert.strictEqual(dp.formatUtcCountdown(sampleLate), '00:00:01');

  const ticks = [];
  const stop = dp.startUtcCountdown((val) => ticks.push(val), 1000);
  assert.strictEqual(ticks.length, 1, 'startUtcCountdown should tick immediately');
  assert.strictEqual(activeIntervals.size, 1, 'startUtcCountdown should register 1 interval');
  stop();
  assert.strictEqual(activeIntervals.size, 0, 'stop() must clear the interval');
  console.log('✓ 1. UTC countdown formatting and interval cleanup');
}

// 2. Snapshot counts, archive isolation, in-progress handling, and all-completed state
{
  const { FootyUI } = createEnv({ url: 'https://playmaker.best/index.html' });
  const dp = FootyUI.FootyDailyProgress;
  const totalLive = FootyUI.GAMES_REGISTRY.filter((g) => g.status !== 'coming_soon').length;

  // 0 played today
  const snap0 = dp.getSnapshot({ context: 'hub', lang: 'en' });
  assert.strictEqual(snap0.total, totalLive);
  assert.strictEqual(snap0.completed, 0);
  assert.strictEqual(snap0.remaining, totalLive);
  assert.strictEqual(snap0.allCompleted, false);
  assert.ok(snap0.nextGame, 'nextGame should exist when 0 played');
  assert.strictEqual(snap0.nextGame.url, `/games/${snap0.nextGame.file}`);

  // Record 1 win, 1 partial, 1 loss today, 1 in-progress today, and 1 back-in-time archive play
  new FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
  new FootyUI.FootyStorage('club_connect').recordResult(10, false, 3, 5, false, 'partial');
  new FootyUI.FootyStorage('played_with').recordResult(10, false, 0, 5, false, 'loss');
  new FootyUI.FootyStorage('top_scorers').saveInProgress(10, { guessed: ['Mbappe'] }, false);
  // Archive play on passport_fc MUST NOT increment today's daily count
  new FootyUI.FootyStorage('passport_fc').recordResult(5, true, 4, 4, true, 'win');

  const snap3 = dp.getSnapshot({ context: 'hub', lang: 'en' });
  assert.strictEqual(snap3.completed, 3, 'Only non-archive won/partial/loss today should count');
  assert.strictEqual(snap3.remaining, totalLive - 3);
  assert.strictEqual(snap3.allCompleted, false);
  assert.ok(
    snap3.nextGame && !['top_transfers', 'club_connect', 'played_with'].includes(snap3.nextGame.id)
  );

  // Complete all remaining games for today
  const todayIso = new Date().toISOString().slice(0, 10);
  FootyUI.GAMES_REGISTRY.forEach((g) => {
    new FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: todayIso,
    });
  });
  const snapAll = dp.getSnapshot({ context: 'hub', lang: 'en' });
  assert.strictEqual(snapAll.completed, totalLive);
  assert.strictEqual(snapAll.remaining, 0);
  assert.strictEqual(snapAll.allCompleted, true);
  assert.strictEqual(snapAll.nextGame, null);
  console.log(
    '✓ 2. FootyDailyProgress snapshot counts, archive isolation, and all-completed state'
  );
}

// 3. EN and ES URL resolution
{
  const { FootyUI } = createEnv({ url: 'https://playmaker.best/es/games/top_transfers.html' });
  const dp = FootyUI.FootyDailyProgress;
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'game', lang: 'en' }),
    'top_scorers.html'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'game', lang: 'es' }),
    'top_scorers.html'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'hub', lang: 'en' }),
    '/games/top_scorers.html'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'hub', lang: 'es' }),
    '/es/games/top_scorers.html'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'hub', lang: 'en', league: 'premier-league' }),
    '/games/top_scorers.html?league=premier-league'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'hub', lang: 'es', league: 'la-liga' }),
    '/es/games/top_scorers.html?league=la-liga'
  );
  assert.strictEqual(dp.resolveHubUrl({ context: 'game', lang: 'en' }), '/');
  assert.strictEqual(dp.resolveHubUrl({ context: 'game', lang: 'es' }), '../../es/');

  // Nested EN and ES routes (inferred 'root' context and explicit 'hub' context)
  const nestedEn = createEnv({ url: 'https://playmaker.best/awards/ballon-dor/' }).FootyUI
    .FootyDailyProgress;
  assert.strictEqual(
    nestedEn.resolveGameUrl('top_transfers.html', { lang: 'en' }),
    '/games/top_transfers.html'
  );
  assert.strictEqual(
    nestedEn.resolveGameUrl('top_transfers.html', { context: 'hub', lang: 'en' }),
    '/games/top_transfers.html'
  );
  assert.strictEqual(
    nestedEn.resolveGameUrl('top_transfers.html', { lang: 'en', league: 'champions-league' }),
    '/games/top_transfers.html?league=champions-league'
  );

  const nestedEs = createEnv({ url: 'https://playmaker.best/es/premios/balon-de-oro/' }).FootyUI
    .FootyDailyProgress;
  assert.strictEqual(
    nestedEs.resolveGameUrl('top_transfers.html', { lang: 'es' }),
    '/es/games/top_transfers.html'
  );
  assert.strictEqual(
    nestedEs.resolveGameUrl('top_transfers.html', { context: 'hub', lang: 'es' }),
    '/es/games/top_transfers.html'
  );
  assert.strictEqual(
    nestedEs.resolveGameUrl('top_transfers.html', { lang: 'es', league: 'la-liga' }),
    '/es/games/top_transfers.html?league=la-liga'
  );
  console.log('✓ 3. EN and ES URL resolution across game, hub, and nested routes');
}

// 4. FootyModal dynamic injection, analytics click, all-completed state, and hide() timer cleanup
{
  const { FootyUI, modalCard, fetchCalls, gtagCalls, activeIntervals } = createEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
  });
  new FootyUI.FootyStorage('top_transfers').recordResult(10, false, 0, 10, false, 'loss');

  const modal = new FootyUI.FootyModal({
    modalId: 'result-modal',
    iconId: 'modal-icon',
    titleId: 'modal-title',
    messageId: 'modal-message',
    scoreId: 'modal-score',
    streakId: 'modal-streak',
  });

  modal.show({
    won: false,
    outcome: 'loss',
    score: 0,
    maxScore: 10,
    streak: 0,
    gameId: 'top_transfers',
    isRestore: true,
  });

  const progressEl = modalCard.querySelector('#fa-modal-daily-progress');
  assert.ok(progressEl, 'Modal should inject #fa-modal-daily-progress');
  assert.ok(progressEl.innerHTML.includes('1 / '), 'Modal progress should show 1 completed today');
  assert.strictEqual(activeIntervals.size, 1, 'Modal show() should start 1 countdown interval');

  const ctaWrap = modalCard.querySelector('#fa-modal-next-game-wrap');
  assert.ok(
    ctaWrap && ctaWrap.innerHTML.includes('id="fa-modal-next-game-cta"'),
    'Modal should render next-game CTA'
  );
  assert.ok(ctaWrap.innerHTML.includes('PLAY NEXT:'), 'EN modal CTA should say PLAY NEXT');

  // Trigger click on modal CTA and verify next_game_cta_click analytics event
  const ctaBtn = ctaWrap.querySelector('#fa-modal-next-game-cta');
  ctaBtn.dispatchClick();
  const webhookEvent = fetchCalls.find((c) => c.body && c.body.eventName === 'next_game_cta_click');
  assert.ok(webhookEvent, 'Clicking modal next-game CTA must emit next_game_cta_click to webhook');
  assert.strictEqual(webhookEvent.body.from_game, 'top_transfers');
  assert.ok(webhookEvent.body.to_game && webhookEvent.body.to_game !== 'top_transfers');
  assert.strictEqual(webhookEvent.body.daily_completed, 1);
  assert.strictEqual(webhookEvent.body.locale, 'en');

  const gtagEvent = gtagCalls.find(
    (args) => args[0] === 'event' && args[1] === 'next_game_cta_click'
  );
  assert.ok(gtagEvent, 'Clicking modal next-game CTA must emit next_game_cta_click to gtag');
  assert.strictEqual(gtagEvent[2].daily_completed, 1);

  // Hide modal and confirm countdown interval is cleared
  modal.hide();
  assert.strictEqual(activeIntervals.size, 0, 'Modal hide() must clear the countdown interval');

  // Complete all games and reopen modal -> next-game CTA must be hidden and replaced by all-done hub link
  const todayIso = new Date().toISOString().slice(0, 10);
  FootyUI.GAMES_REGISTRY.forEach((g) => {
    new FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: todayIso,
    });
  });
  modal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 1,
    gameId: 'top_transfers',
    isRestore: true,
  });
  assert.ok(
    !ctaWrap.innerHTML.includes('id="fa-modal-next-game-cta"'),
    'Next-game CTA must be hidden when all games are completed'
  );
  assert.ok(
    ctaWrap.innerHTML.includes('id="fa-modal-all-done-cta"'),
    'All-done hub link should appear when all games are completed'
  );
  modal.hide();
  assert.strictEqual(activeIntervals.size, 0, 'Second modal hide() must also clear interval');
  console.log(
    '✓ 4. FootyModal dynamic injection, analytics event, all-completed state, and timer cleanup'
  );
}

// 5. Spanish Hub Daily Progress Strip rendering & analytics
{
  const { FootyUI, FootyLobby, hubStrip, fetchCalls, activeIntervals } = createEnv({
    url: 'https://playmaker.best/es/index.html',
    includeLobby: true,
  });
  new FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');

  const snap = FootyLobby.renderDailyProgressStrip({ lang: 'es' });
  assert.strictEqual(snap.completed, 1);
  assert.strictEqual(hubStrip.classList.contains('hidden'), false, 'Hub strip should be unhidden');
  assert.ok(hubStrip.innerHTML.includes('JUGADOS HOY'), 'Spanish strip must show JUGADOS HOY');
  assert.ok(hubStrip.innerHTML.includes('REINICIO EN'), 'Spanish strip must show REINICIO EN');
  assert.ok(hubStrip.innerHTML.includes('SIGUIENTE:'), 'Spanish strip CTA must show SIGUIENTE:');
  assert.strictEqual(activeIntervals.size, 1, 'Hub strip should start 1 countdown interval');

  const hubCta = hubStrip.querySelector('#fa-hub-next-game-cta');
  hubCta.dispatchClick();
  const hubEvent = fetchCalls.find((c) => c.body && c.body.eventName === 'next_game_cta_click');
  assert.ok(hubEvent, 'Hub next-game CTA click must emit next_game_cta_click');
  assert.strictEqual(hubEvent.body.from_game, 'lobby');
  assert.strictEqual(hubEvent.body.daily_completed, 1);
  assert.strictEqual(hubEvent.body.locale, 'es');
  console.log('✓ 5. Spanish hub Daily Progress Strip rendering and analytics');
}

// 6. Cross-game UTC Arcade Streak calculation, archive exclusion, and Arcade Standings
{
  const { FootyLobby, store, globalPlayed, globalWins, globalStreak, globalArcadeStreak } =
    createEnv({
      url: 'https://playmaker.best/',
      includeLobby: true,
    });

  // Day 1 on top_transfers, Day 2 on teammates -> 2-day cross-game Arcade Streak
  store.footy_v2_top_transfers = JSON.stringify({
    played: 4,
    won: 3,
    streak: 1,
    bestStreak: 5,
    lastPlayedDate: '2026-12-18',
    history: {
      10: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-18' },
      bit_9: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-17' },
    },
  });
  store.footy_v2_teammates = JSON.stringify({
    played: 2,
    won: 2,
    streak: 1,
    bestStreak: 2,
    lastPlayedDate: '2026-12-19',
    history: {
      5: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-19' },
    },
  });
  // _inprogress and archive-only entries must NOT inflate the Arcade Streak
  store.footy_v2_club_connect_inprogress = JSON.stringify({
    date: '2026-12-17',
    puzzleNum: 10,
    state: { lives: 3 },
  });
  store.footy_v2_passport_fc = JSON.stringify({
    played: 0,
    won: 0,
    streak: 0,
    bestStreak: 0,
    lastPlayedDate: null,
    history: {
      bit_8: { won: true, outcome: 'win', score: 4, maxScore: 4, date: '2026-12-17' },
    },
  });

  // Ending today (2026-12-19): 18 + 19 = 2 (17 was only bit_ / _inprogress)
  assert.strictEqual(
    FootyLobby.calculateArcadeStreak(null, '2026-12-19'),
    2,
    'Cross-game streak across two different modes must be 2 while excluding bit_ and _inprogress'
  );
  // Ending yesterday (on 2026-12-20 before playing today): still active at 2
  assert.strictEqual(
    FootyLobby.calculateArcadeStreak(null, '2026-12-20'),
    2,
    'Active streak ending yesterday must remain 2'
  );
  // Missing a full UTC day (on 2026-12-21): resets to 0
  assert.strictEqual(
    FootyLobby.calculateArcadeStreak(null, '2026-12-21'),
    0,
    'Missing a full UTC day must reset active Arcade Streak to 0'
  );

  // Arcade Standings populates both #global-arcade-streak and #global-streak (best single-mode)
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  store.footy_v2_top_transfers = JSON.stringify({
    played: 4,
    won: 3,
    streak: 1,
    bestStreak: 5,
    lastPlayedDate: yesterday,
    history: { 10: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterday } },
  });
  store.footy_v2_teammates = JSON.stringify({
    played: 2,
    won: 2,
    streak: 1,
    bestStreak: 2,
    lastPlayedDate: today,
    history: { 5: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today } },
  });
  FootyLobby.calculateGlobalStats();
  assert.strictEqual(globalPlayed.textContent, 6);
  assert.strictEqual(globalWins.textContent, 5);
  assert.strictEqual(globalArcadeStreak.textContent, 2, '#global-arcade-streak must show 2');
  assert.strictEqual(
    globalStreak.textContent,
    5,
    '#global-streak must continue showing best single-game streak (5)'
  );
  console.log('✓ 6. Cross-game UTC Arcade Streak, archive exclusion, and Arcade Standings');
}

// 7. Hub strip Share Scorecard button states (0/12 hidden, partial outlined, 12/12 primary) & EN/ES scorecard formatting + remapEmojiGrid
{
  // 0 completed -> Share Scorecard button must NOT render
  const zeroEnv = createEnv({ url: 'https://playmaker.best/', includeLobby: true });
  zeroEnv.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 0 });
  assert.ok(
    !zeroEnv.hubStrip.innerHTML.includes('id="fa-hub-share-scorecard-btn"'),
    'Share Scorecard button must be hidden when 0 games are completed today'
  );
  assert.ok(
    !zeroEnv.hubStrip.innerHTML.includes('id="fa-hub-arcade-streak-pill"'),
    'Streak pill must be hidden when arcadeStreak is 0'
  );

  // Partial completed (3/12: won, partial, loss) -> outlined share button + streak pill + EN/ES scorecard formatting
  const enEnv = createEnv({ url: 'https://playmaker.best/', includeLobby: true });
  new enEnv.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
  new enEnv.FootyUI.FootyStorage('transfer_destination').recordResult(
    10,
    false,
    3,
    5,
    false,
    'partial'
  );
  new enEnv.FootyUI.FootyStorage('top_scorers').recordResult(10, false, 0, 10, false, 'loss');
  // Archive bit_ puzzle must not inflate today's scorecard count
  new enEnv.FootyUI.FootyStorage('club_connect').recordResult(9, true, 5, 5, true, 'win');

  const partialSnap = enEnv.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 5 });
  assert.strictEqual(partialSnap.completed, 3, 'Archive puzzle must not inflate today count');
  assert.ok(
    enEnv.hubStrip.innerHTML.includes('id="fa-hub-share-scorecard-btn"'),
    'Partial state must render #fa-hub-share-scorecard-btn'
  );
  assert.ok(
    enEnv.hubStrip.innerHTML.includes('class="fa-daily-strip-share-row"'),
    'Partial state must wrap share buttons in .fa-daily-strip-share-row'
  );
  const nextCtaIdx = enEnv.hubStrip.innerHTML.indexOf('id="fa-hub-next-game-cta"');
  const shareScorecardIdx = enEnv.hubStrip.innerHTML.indexOf('id="fa-hub-share-scorecard-btn"');
  const shareImageIdx = enEnv.hubStrip.innerHTML.indexOf('id="fa-hub-share-image-btn"');
  assert.ok(
    nextCtaIdx > -1 && nextCtaIdx < shareScorecardIdx && shareScorecardIdx < shareImageIdx,
    'Mid-day DOM order must place #fa-hub-next-game-cta before #fa-hub-share-scorecard-btn and #fa-hub-share-image-btn'
  );
  assert.ok(
    enEnv.hubStrip.innerHTML.includes('class="fa-daily-strip-utils"'),
    'Metadata must group utility pills in .fa-daily-strip-utils'
  );
  assert.ok(
    !enEnv.hubStrip.innerHTML.includes('fa-daily-strip-share-btn--primary'),
    'Partial state share button must be outlined (non-primary)'
  );
  assert.ok(
    enEnv.hubStrip.innerHTML.includes('5-DAY STREAK'),
    'Partial state must render 5-DAY STREAK pill'
  );

  const enText = enEnv.FootyLobby.buildDailyScorecardText({
    snapshot: partialSnap,
    arcadeStreak: 5,
    lang: 'en',
    dateStr: '2026-12-19',
    utmSource: 'clipboard',
  });
  assert.ok(enText.includes('Playmaker Daily Scorecard · 2026-12-19'));
  assert.ok(enText.includes('3/14 Completed'));
  assert.ok(enText.includes('🟩🟨🟥⬜⬜⬜⬜⬜⬜⬜⬜⬜⬜'), `Unexpected EN emoji grid:\n${enText}`);
  assert.ok(enText.includes('🔥 5-day Arcade Streak'));
  assert.ok(
    enText.includes(
      'https://playmaker.best/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    )
  );

  // High-contrast + light theme emoji remapping via FootyUI.remapEmojiGrid
  enEnv.FootyUI.setDisplayPrefs({ theme: 'light', contrast: 'high' });
  const hcLightText = enEnv.FootyLobby.buildDailyScorecardText({
    snapshot: partialSnap,
    arcadeStreak: 5,
    lang: 'en',
    dateStr: '2026-12-19',
  });
  assert.ok(
    hcLightText.includes('🟧🟦🟥⬜⬜⬜⬜⬜⬜⬜⬜⬜⬜'),
    `High-contrast + light theme must remap emojis cleanly, got:\n${hcLightText}`
  );

  // All 12 completed in Spanish -> completion badge + primary share button + ES scorecard text
  const esEnv = createEnv({ url: 'https://playmaker.best/es/', includeLobby: true });
  const todayIso = new Date().toISOString().slice(0, 10);
  esEnv.FootyUI.GAMES_REGISTRY.forEach((g) => {
    new esEnv.FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: todayIso,
    });
  });
  const allDoneSnap = esEnv.FootyLobby.renderDailyProgressStrip({ lang: 'es', arcadeStreak: 4 });
  assert.strictEqual(allDoneSnap.allCompleted, true);
  assert.ok(
    esEnv.hubStrip.innerHTML.includes('id="fa-hub-all-done-badge"'),
    'All-12 state must keep completion badge'
  );
  assert.ok(
    esEnv.hubStrip.innerHTML.includes('fa-daily-strip-share-btn--primary'),
    'All-12 state must pair badge with primary Share Scorecard button'
  );
  assert.ok(
    esEnv.hubStrip.innerHTML.includes('RACHA DE 4 DÍAS'),
    'Spanish strip must display RACHA DE 4 DÍAS pill'
  );

  const esText = esEnv.FootyLobby.buildDailyScorecardText({
    snapshot: allDoneSnap,
    arcadeStreak: 4,
    lang: 'es',
    dateStr: '2026-12-19',
    utmSource: 'web_share',
  });
  assert.ok(esText.includes('Resumen Diario de Playmaker · 2026-12-19'));
  assert.ok(esText.includes('14/14 Completados'));
  assert.ok(esText.includes('🔥 Racha Arcade de 4 días'));
  assert.ok(
    esText.includes(
      'https://playmaker.best/es/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    )
  );
  console.log(
    '✓ 7. Share Scorecard button states (0/partial/all-12), EN/ES formatting, and high-contrast/light emoji remapping'
  );
}

// 8. League Mode result modal renders league progress, omits UTC timer, and isolates Daily Progress
{
  const {
    window: mockWin,
    FootyUI,
    modalCard,
    activeIntervals,
  } = createEnv({
    url: 'https://playmaker.best/games/top_scorers.html?league=premier-league&p=1',
  });

  mockWin.FootyLeagueMode = {
    active: {
      slug: 'premier-league',
      gameId: 'top_scorers',
      leagueName: 'Premier League',
      hubUrl: '/leagues/premier-league/',
      index: 0,
      total: 14,
      storageGameId: 'top_scorers_league_premier-league',
    },
    getPackProgress: () => ({
      solved: 3,
      total: 14,
      remaining: 11,
      percent: 21,
      allCompleted: false,
      nextHref: 'top_scorers.html?league=premier-league&p=4',
    }),
  };

  // Completing a League Mode puzzle must NOT leak into Daily Mode (hub / dailyOnly),
  // while active League Mode game-context snapshot reads league-scoped progress.
  new FootyUI.FootyStorage('top_scorers').recordResult(1, true, 10, 10, false, 'win');
  assert.strictEqual(
    new FootyUI.FootyStorage('top_scorers', { dailyOnly: true }).getTodayStatus().status,
    'unplayed',
    'League Mode completion must not leak into dailyOnly storage'
  );
  const hubDailySnap = FootyUI.FootyDailyProgress.getSnapshot({ lang: 'en', context: 'hub' });
  assert.strictEqual(
    hubDailySnap.completed,
    0,
    'League Mode completion must not leak into Daily Mode hub progress snapshot'
  );
  const leagueGameSnap = FootyUI.FootyDailyProgress.getSnapshot({ lang: 'en', context: 'game' });
  assert.strictEqual(
    leagueGameSnap.completed,
    1,
    'Active League Mode game-context snapshot must reflect league-scoped completion'
  );

  const modal = new FootyUI.FootyModal('result-modal', {});
  modal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 3,
    gameId: 'top_scorers',
    puzzleNum: 1,
    isRestore: true,
  });

  const progressEl = modalCard.querySelector('#fa-modal-daily-progress');
  const ctaWrap = modalCard.querySelector('#fa-modal-next-game-wrap');
  assert.ok(
    progressEl.innerHTML.includes('Premier League · 3 / 14 PLAYED'),
    'Must render league pack progress'
  );
  assert.ok(progressEl.innerHTML.includes('PACK PROGRESS'), 'Must display pack progress label');
  assert.ok(
    !progressEl.innerHTML.includes('fa-modal-reset-timer'),
    'Must omit UTC daily reset timer in League Mode'
  );
  assert.strictEqual(
    activeIntervals.size,
    0,
    'Must not start UTC countdown interval in League Mode'
  );
  assert.ok(
    ctaWrap.innerHTML.includes('id="fa-modal-next-league-cta"') &&
      ctaWrap.innerHTML.includes('top_scorers.html?league=premier-league&amp;p=4') &&
      ctaWrap.innerHTML.includes('PLAY NEXT: Premier League #4'),
    'Must render primary Next League Puzzle CTA pointing to next unsolved puzzle'
  );
  assert.ok(
    ctaWrap.innerHTML.includes('id="fa-modal-league-hub-link"') &&
      ctaWrap.innerHTML.includes('/leagues/premier-league/'),
    'Must render secondary Back to League Hub link'
  );

  // When all pack puzzles are solved, render Back to League Hub as primary CTA
  mockWin.FootyLeagueMode.getPackProgress = () => ({
    solved: 14,
    total: 14,
    remaining: 0,
    percent: 100,
    allCompleted: true,
    nextHref: null,
  });
  modal.show({
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    streak: 14,
    gameId: 'top_scorers',
    puzzleNum: 14,
    isRestore: true,
  });
  assert.ok(
    progressEl.innerHTML.includes('Premier League · PACK COMPLETE'),
    'Completed pack must render pack complete progress copy'
  );
  assert.ok(
    ctaWrap.innerHTML.includes('id="fa-modal-league-hub-cta"') &&
      ctaWrap.innerHTML.includes('BACK TO Premier League HUB') &&
      ctaWrap.innerHTML.includes('id="fa-modal-league-daily-link"') &&
      !ctaWrap.innerHTML.includes('id="fa-modal-next-league-cta"'),
    'Completed pack must render Back to League Hub as primary CTA and secondary Daily Puzzle link'
  );
  console.log('✓ 8. League Mode result modal progress, CTAs, and dailyOnly isolation');
}

// 9. Web Share API, AbortError silent cancel, clipboard fallback + toast, and daily_scorecard_share analytics
(async () => {
  // 9a. Web Share API success
  {
    const env = createEnv({ url: 'https://playmaker.best/', includeLobby: true });
    new env.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
    const sharedPayloads = [];
    const trackedCalls = [];
    const origTrack = env.FootyUI.trackEvent;
    env.FootyUI.trackEvent = (name, params) => {
      trackedCalls.push({ name, params });
      return origTrack(name, params);
    };
    env.sandbox.navigator.maxTouchPoints = 5;
    env.sandbox.navigator.share = async (payload) => {
      sharedPayloads.push(payload);
    };
    const snap = env.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 3 });
    const res = await env.FootyLobby.shareDailyScorecard({
      snapshot: snap,
      arcadeStreak: 3,
      lang: 'en',
      dateStr: '2026-12-19',
    });
    assert.strictEqual(res.method, 'web_share');
    assert.strictEqual(sharedPayloads.length, 1);
    assert.ok(
      sharedPayloads[0].url.includes(
        'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
      )
    );
    const tracked = trackedCalls.find((c) => c.name === 'daily_scorecard_share');
    assert.ok(tracked, 'Web Share must call FootyUI.trackEvent(daily_scorecard_share)');
    assert.strictEqual(tracked.params.method, 'web_share');
    assert.strictEqual(tracked.params.shareChannel, 'web_share');
    assert.strictEqual(tracked.params.share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      tracked.params.shareUrl,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(tracked.params.daily_completed, 1);
    assert.strictEqual(tracked.params.streak, 3);
    assert.strictEqual(tracked.params.arcade_streak, 3);
    assert.strictEqual(tracked.params.locale, 'en');
    env.FootyUI.flushAnalyticsBatch();
    const ev = env.fetchCalls.find((c) => c.body && c.body.eventName === 'daily_scorecard_share');
    assert.ok(ev, 'Web Share must emit daily_scorecard_share event');
    assert.strictEqual(ev.body.method, 'web_share');
    assert.strictEqual(ev.body.shareChannel, 'web_share');
    assert.strictEqual(ev.body.share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      ev.body.shareUrl,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(ev.body.daily_completed, 1);
    assert.strictEqual(ev.body.streak, 3);
    assert.strictEqual(ev.body.arcade_streak, 3);
    assert.strictEqual(ev.body.locale, 'en');
    const gtagEv = env.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'daily_scorecard_share'
    );
    assert.ok(gtagEv, 'Web Share must emit daily_scorecard_share to gtag');
    assert.strictEqual(gtagEv[2].streak, 3);
    assert.strictEqual(gtagEv[2].arcade_streak, 3);
    assert.strictEqual(gtagEv[2].method, 'web_share');
    assert.strictEqual(gtagEv[2].share_channel, 'web_share');
    assert.strictEqual(gtagEv[2].share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      gtagEv[2].share_url,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(gtagEv[2].daily_completed, 1);
    assert.strictEqual(gtagEv[2].locale, 'en');
  }

  // 9b. AbortError cancellation logs native_share_cancelled without clipboard fallback or toast
  {
    const env = createEnv({ url: 'https://playmaker.best/', includeLobby: true });
    new env.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
    let clipboardCalled = false;
    let toastCalled = false;
    env.sandbox.navigator.clipboard.writeText = async () => {
      clipboardCalled = true;
    };
    env.FootyUI.toast = () => {
      toastCalled = true;
    };
    env.sandbox.navigator.maxTouchPoints = 5;
    env.sandbox.navigator.share = async () => {
      const err = new Error('User cancelled');
      err.name = 'AbortError';
      throw err;
    };
    const snap = env.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 1 });
    const res = await env.FootyLobby.shareDailyScorecard({
      snapshot: snap,
      arcadeStreak: 1,
      lang: 'en',
    });
    assert.strictEqual(res.method, 'cancelled');
    assert.strictEqual(clipboardCalled, false, 'AbortError must not trigger clipboard fallback');
    assert.strictEqual(toastCalled, false, 'AbortError must not show a toast');
    env.FootyUI.flushAnalyticsBatch();
    const ev = env.fetchCalls.find((c) => c.body && c.body.eventName === 'daily_scorecard_share');
    assert.ok(ev, 'AbortError must emit daily_scorecard_share event');
    assert.strictEqual(ev.body.method, 'native_share_cancelled');
    assert.strictEqual(ev.body.shareChannel, 'web_share');
    assert.strictEqual(ev.body.share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      ev.body.shareUrl,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(ev.body.streak, 1);
    assert.strictEqual(ev.body.arcade_streak, 1);
  }

  // 9c. Non-abort share error falls back to clipboard + FootyUI.toast + analytics
  {
    const env = createEnv({ url: 'https://playmaker.best/es/', includeLobby: true });
    new env.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
    let copiedText = '';
    const toasts = [];
    const trackedCalls = [];
    const origTrack = env.FootyUI.trackEvent;
    env.FootyUI.trackEvent = (name, params) => {
      trackedCalls.push({ name, params });
      return origTrack(name, params);
    };
    env.sandbox.navigator.clipboard.writeText = async (t) => {
      copiedText = t;
    };
    env.FootyUI.toast = (msg, type) => {
      toasts.push({ msg, type });
    };
    env.sandbox.navigator.maxTouchPoints = 5;
    env.sandbox.navigator.share = async () => {
      throw new Error('Share sheet failed');
    };
    const snap = env.FootyLobby.renderDailyProgressStrip({ lang: 'es', arcadeStreak: 2 });
    const res = await env.FootyLobby.shareDailyScorecard({
      snapshot: snap,
      arcadeStreak: 2,
      lang: 'es',
    });
    assert.strictEqual(res.method, 'clipboard');
    assert.ok(copiedText.includes('Resumen Diario de Playmaker'));
    assert.ok(copiedText.includes('utm_source=clipboard'));
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].type, 'success');
    const tracked = trackedCalls.find((c) => c.name === 'daily_scorecard_share');
    assert.ok(tracked, 'Clipboard fallback must call FootyUI.trackEvent(daily_scorecard_share)');
    assert.strictEqual(tracked.params.method, 'clipboard');
    assert.strictEqual(tracked.params.shareChannel, 'clipboard');
    assert.strictEqual(tracked.params.share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      tracked.params.shareUrl,
      'https://playmaker.best/es/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(tracked.params.daily_completed, 1);
    assert.strictEqual(tracked.params.streak, 2);
    assert.strictEqual(tracked.params.arcade_streak, 2);
    assert.strictEqual(tracked.params.locale, 'es');
    env.FootyUI.flushAnalyticsBatch();
    const ev = env.fetchCalls.find((c) => c.body && c.body.eventName === 'daily_scorecard_share');
    assert.ok(ev, 'Clipboard fallback must emit daily_scorecard_share event');
    assert.strictEqual(ev.body.method, 'clipboard');
    assert.strictEqual(ev.body.shareChannel, 'clipboard');
    assert.strictEqual(ev.body.share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      ev.body.shareUrl,
      'https://playmaker.best/es/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(ev.body.daily_completed, 1);
    assert.strictEqual(ev.body.streak, 2);
    assert.strictEqual(ev.body.arcade_streak, 2);
    assert.strictEqual(ev.body.locale, 'es');
    const gtagEv = env.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'daily_scorecard_share'
    );
    assert.ok(gtagEv, 'Clipboard fallback must emit daily_scorecard_share to gtag');
    assert.strictEqual(gtagEv[2].streak, 2);
    assert.strictEqual(gtagEv[2].arcade_streak, 2);
    assert.strictEqual(gtagEv[2].method, 'clipboard');
    assert.strictEqual(gtagEv[2].share_channel, 'clipboard');
    assert.strictEqual(gtagEv[2].share_surface, 'lobby_daily_scorecard');
    assert.strictEqual(
      gtagEv[2].share_url,
      'https://playmaker.best/es/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    assert.strictEqual(gtagEv[2].daily_completed, 1);
    assert.strictEqual(gtagEv[2].locale, 'es');
  }

  console.log(
    '✓ 9. Web Share API, AbortError silence, clipboard fallback + toast, and daily_scorecard_share analytics'
  );

  // ── 10. Archive modal 11/12 routing (no false ALL DONE) & Lobby 7-day archive shortcut ──
  {
    const archEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers_d1.html' });
    const allIds = archEnv.FootyUI.GAMES_REGISTRY.map((g) => g.id);
    // Complete 11 of 12 daily games, leaving today's top_transfers unplayed
    for (const id of allIds) {
      if (id === 'top_transfers') continue;
      new archEnv.FootyUI.FootyStorage(id).recordResult(1, true, 10, 10, false, 'win');
    }
    const modal = new archEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });
    const ctaWrap = archEnv.modalCard.querySelector('#fa-modal-next-game-wrap');
    assert.ok(ctaWrap, 'Archive modal must render CTA wrapper');
    assert.ok(
      ctaWrap.innerHTML.includes('id="fa-modal-next-game-cta"'),
      'Archive completion at 11/12 must show PLAY NEXT CTA instead of false ALL DONE'
    );
    assert.ok(
      ctaWrap.innerHTML.includes('data-game-id="top_transfers"') &&
        ctaWrap.innerHTML.includes('href="top_transfers.html"'),
      "Archive completion at 11/12 must route directly to today's unplayed top_transfers puzzle"
    );
    assert.ok(
      !ctaWrap.innerHTML.includes('fa-modal-all-done-cta'),
      'ALL DONE CTA must NOT render when remaining daily games > 0'
    );

    // Complete the 12th daily game -> ALL DONE now renders
    new archEnv.FootyUI.FootyStorage('top_transfers').recordResult(1, true, 10, 10, false, 'win');
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });
    assert.ok(
      ctaWrap.innerHTML.includes('id="fa-modal-all-done-cta"'),
      'ALL DONE CTA must render once all 12 daily games are completed'
    );
    modal.hide();

    // Lobby 7-day archive shortcut, X/7 badge, Puzzle #1 omission, and archive_replay_click
    for (const lang of ['en', 'es']) {
      const lobbyEnv = createEnv({
        url: lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/',
        includeLobby: true,
      });
      let activeGrid = createDomElement('DIV', 'games-grid');
      const origGetById = lobbyEnv.doc.getElementById;
      lobbyEnv.doc.getElementById = (id) => (id === 'games-grid' ? activeGrid : origGetById(id));
      const tracked = [];
      lobbyEnv.FootyUI.trackEvent = (name, params) => tracked.push({ name, params });

      // Seed 2 archive results on top_transfers (d1 and d2) so shortcut points to d3 and shows 2/7
      const regTt = lobbyEnv.FootyUI.GAMES_REGISTRY.find((g) => g.id === 'top_transfers');
      const ttPuzzleNum = lobbyEnv.FootyUI.getGamePuzzleNum(regTt);
      const ttStore = new lobbyEnv.FootyUI.FootyStorage('top_transfers');
      ttStore.recordResult(ttPuzzleNum - 1, true, 10, 10, true, 'win');
      ttStore.recordResult(ttPuzzleNum - 2, false, 6, 10, true, 'partial');

      lobbyEnv.FootyLobby.loadGames({ lang });
      const ttCard = activeGrid.children.find(
        (c) => c.getAttribute('data-game-id') === 'top_transfers'
      );
      assert.ok(ttCard, `${lang}: top_transfers card must render`);
      assert.strictEqual(
        ttCard.tagName,
        'DIV',
        `${lang}: Lobby card wrapper must be a non-anchor DIV so primary and archive links are valid siblings`
      );
      assert.ok(
        ttCard.innerHTML.includes('data-card-primary="true"') &&
          ttCard.innerHTML.includes('data-archive-game-id="top_transfers"'),
        `${lang}: Lobby card must render sibling primary and archive links`
      );
      const expectedTtTotal = ttPuzzleNum - lobbyEnv.FootyUI.getMinArchivePuzzleNum(ttPuzzleNum);
      assert.ok(
        ttCard.innerHTML.includes('href="games/top_transfers_d3.html"') &&
          ttCard.innerHTML.includes(`>2/${expectedTtTotal}<`),
        `${lang}: Archive link must point to first unplayed day (d3) with 2/${expectedTtTotal} progress badge`
      );
      assert.ok(
        ttCard.innerHTML.includes(lang === 'es' ? 'Archivo 90 días' : '90-Day Archive') &&
          ttCard.innerHTML.includes('>history<'),
        `${lang}: Archive shortcut must include localized 90-day label and history icon`
      );

      // Standard click on archive link -> intercepts navigation (no premature archive_replay_click);
      // modifier-key click -> emits archive_replay_click with surface: lobby_card
      const gridClickHandlers = [];
      const clickGrid = createDomElement('DIV', 'games-grid');
      clickGrid.addEventListener = (type, fn) => {
        if (type === 'click') gridClickHandlers.push(fn);
      };
      activeGrid = clickGrid;
      lobbyEnv.FootyLobby.loadGames({ lang });
      assert.strictEqual(gridClickHandlers.length, 1, `${lang}: grid click handler must bind`);
      const fakeArchiveTarget = createDomElement('A', '');
      fakeArchiveTarget.setAttribute('data-archive-game-id', 'top_transfers');
      fakeArchiveTarget.setAttribute('data-days-ago', '3');
      fakeArchiveTarget.setAttribute('href', 'games/top_transfers_d3.html');
      fakeArchiveTarget.closest = (sel) =>
        sel === 'a[data-archive-game-id]' ? fakeArchiveTarget : null;
      let stdPrevented = false;
      gridClickHandlers[0]({
        target: fakeArchiveTarget,
        preventDefault: () => {
          stdPrevented = true;
        },
      });
      assert.strictEqual(stdPrevented, true, `${lang}: Standard click must preventDefault`);
      assert.strictEqual(
        tracked.filter((e) => e.name === 'archive_replay_click').length,
        0,
        `${lang}: Standard Lobby archive click must NOT emit archive_replay_click before puzzle selection`
      );
      gridClickHandlers[0]({
        target: fakeArchiveTarget,
        metaKey: true,
        preventDefault: () => {},
      });
      const archClickEv = tracked.find((e) => e.name === 'archive_replay_click');
      assert.ok(
        archClickEv,
        `${lang}: Modifier-clicking Lobby archive link must emit archive_replay_click`
      );
      assert.strictEqual(archClickEv.params.game_id, 'top_transfers');
      assert.strictEqual(archClickEv.params.days_ago, 3);
      assert.strictEqual(archClickEv.params.locale, lang);
      assert.strictEqual(archClickEv.params.extraDetails, 'surface: lobby_card');

      // Puzzle #1 edge case: card omits archive link when puzzleNum === 1
      const p1Grid = createDomElement('DIV', 'games-grid');
      activeGrid = p1Grid;
      const todayIso = new Date().toISOString().slice(0, 10);
      const p1Fetch = () =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              {
                id: 'brand_new_mode',
                name: 'Brand New',
                name_es: 'Nuevo Modo',
                description: 'Day 1 game',
                description_es: 'Juego día 1',
                link: 'games/brand_new_mode.html',
                link_es: 'es/games/brand_new_mode.html',
                icon: 'sports_soccer',
                accentHex: '#39ff14',
                launchDate: todayIso,
                cycleDays: 365,
              },
            ]),
        });
      lobbyEnv.window.fetch = p1Fetch;
      lobbyEnv.sandbox.fetch = p1Fetch;
      const p1Res = lobbyEnv.FootyLobby.loadGames({ lang, revalidateCatalog: true });
      if (p1Res && p1Res.refreshPromise) await p1Res.refreshPromise;
      const p1Card = p1Grid.children.find(
        (c) => c.getAttribute('data-game-id') === 'brand_new_mode'
      );
      assert.ok(p1Card, `${lang}: Puzzle #1 card must render`);
      assert.ok(
        !p1Card.innerHTML.includes('data-archive-game-id'),
        `${lang}: Puzzle #1 Lobby card must omit 7-day archive shortcut`
      );
    }
  }

  console.log(
    '✓ 10. Archive modal 11/12 routing (no false ALL DONE) and Lobby 7-day archive shortcuts verified'
  );

  // 11. Shared daily-scorecard-share module + 12/12 modal inline share CTAs (EN/ES, analytics, BIT/league guards)
  {
    const expectedSharedHelpers = [
      'buildDailyScorecardUrl',
      'buildDailyScorecardText',
      'copyScorecardText',
      'shareDailyScorecard',
      'resolveScorecardImageUrl',
      'loadScorecardImageModule',
      'shareDailyScorecardImage',
    ];

    // Route resolution check across hub & game routes (EN/ES)
    const routeCases = [
      ['https://playmaker.best/', 'https://playmaker.best/games/footy-scorecard-image.min.js'],
      ['https://playmaker.best/es/', 'https://playmaker.best/games/footy-scorecard-image.min.js'],
      [
        'https://playmaker.best/games/top_transfers.html',
        'https://playmaker.best/games/footy-scorecard-image.min.js',
      ],
      [
        'https://playmaker.best/es/games/top_transfers.html',
        'https://playmaker.best/games/footy-scorecard-image.min.js',
      ],
    ];
    for (const [routeUrl, expectedResolved] of routeCases) {
      const rEnv = createEnv({ url: routeUrl });
      for (const fnName of expectedSharedHelpers) {
        assert.strictEqual(
          typeof rEnv.FootyUI[fnName],
          'function',
          `FootyUI.${fnName} must be exported on ${routeUrl}`
        );
      }
      assert.strictEqual(
        rEnv.FootyUI.resolveScorecardImageUrl(),
        expectedResolved,
        `resolveScorecardImageUrl() failed for ${routeUrl}`
      );
    }

    // 12/12 Daily Sweep modal in EN & ES
    for (const cfg of [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers.html',
        shareLabel: 'SHARE DAILY SCORECARD',
        imageLabel: 'IMAGE',
        hubLabel: 'BACK TO HUB',
        savedLabel: 'SAVED!',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers.html',
        shareLabel: 'COMPARTIR RESUMEN DIARIO',
        imageLabel: 'IMAGEN',
        hubLabel: 'IR AL INICIO',
        savedLabel: '¡LISTO!',
      },
    ]) {
      const env = createEnv({ url: cfg.url });
      const todayIso = new Date().toISOString().slice(0, 10);
      env.FootyUI.GAMES_REGISTRY.forEach((g) => {
        new env.FootyUI.FootyStorage(g.id).recordResult(10, true, 10, 10, false, 'win', {
          puzzleDate: todayIso,
        });
      });
      env.store.footy_v2_arcade_streak = JSON.stringify({
        version: 1,
        current: 9,
        best: 12,
        freezes: 0,
        lastPlayedDate: todayIso,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      });

      const tracked = [];
      const toasts = [];
      env.FootyUI.trackEvent = (name, params) => tracked.push({ name, params });
      env.FootyUI.toast = (msg, type) => toasts.push({ msg, type });

      const copiedTexts = [];
      env.sandbox.navigator.clipboard = {
        writeText: (txt) => {
          copiedTexts.push(txt);
          return Promise.resolve();
        },
      };

      let renderArgs = null;
      env.sandbox.FootyScorecardImage = {
        renderAndShareDailyScorecard: async (payload, exportOpts) => {
          renderArgs = { payload, exportOpts };
          return { method: 'image_download', downloaded: true };
        },
      };

      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 10,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        streak: 5,
      });

      const actionZone = env.doc.getElementById('fa-modal-action-zone');
      const progressEl = env.doc.getElementById('fa-modal-daily-progress');
      const ctaWrap = env.doc.getElementById('fa-modal-next-game-wrap');
      const shareBtn = env.doc.getElementById('modal-share-btn');

      const progressIdx = actionZone.children.indexOf(progressEl);
      const ctaIdx = actionZone.children.indexOf(ctaWrap);
      assert.ok(
        progressIdx >= 0 && ctaIdx > progressIdx,
        `${cfg.lang}: 12/12 sweep banner must precede scorecard share CTAs inside #fa-modal-action-zone`
      );
      assert.strictEqual(
        shareBtn.classList.contains('is-daily-sweep-primary'),
        false,
        `${cfg.lang}: Single-game #modal-share-btn must not have is-daily-sweep-primary`
      );
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-share-scorecard-btn"') &&
          ctaWrap.innerHTML.includes(cfg.shareLabel),
        `${cfg.lang}: Must render #fa-modal-share-scorecard-btn with "${cfg.shareLabel}"`
      );
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-share-scorecard-image-btn"') &&
          ctaWrap.innerHTML.includes(cfg.imageLabel),
        `${cfg.lang}: Must render #fa-modal-share-scorecard-image-btn with "${cfg.imageLabel}"`
      );
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-all-done-cta"') &&
          ctaWrap.innerHTML.includes(cfg.hubLabel),
        `${cfg.lang}: Must render secondary #fa-modal-all-done-cta with "${cfg.hubLabel}"`
      );

      // Click text share CTA -> clipboard fallback + modal_daily_sweep_scorecard analytics
      const modalShareBtn = ctaWrap.querySelector('#fa-modal-share-scorecard-btn');
      modalShareBtn.dispatchClick();
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(copiedTexts.length, 1, `${cfg.lang}: Text share CTA must copy scorecard`);
      assert.ok(
        copiedTexts[0].includes('14/14') && copiedTexts[0].includes('9'),
        `${cfg.lang}: Copied scorecard must include 14/14 and arcade streak from getArcadeStreakState()`
      );
      const textEv = tracked.find(
        (e) =>
          e.name === 'daily_scorecard_share' &&
          e.params.share_surface === 'modal_daily_sweep_scorecard'
      );
      assert.ok(textEv, `${cfg.lang}: Must emit modal_daily_sweep_scorecard analytics`);
      assert.strictEqual(textEv.params.streak, 9);

      // Click image share CTA -> lazy-loads FootyScorecardImage + modal_daily_sweep_scorecard_image analytics
      const modalImageBtn = ctaWrap.querySelector('#fa-modal-share-scorecard-image-btn');
      modalImageBtn.dispatchClick();
      await new Promise((r) => setImmediate(r));
      assert.ok(renderArgs, `${cfg.lang}: Image share CTA must invoke scorecard image renderer`);
      assert.strictEqual(renderArgs.payload.completed, 14);
      assert.strictEqual(renderArgs.payload.arcadeStreak, 9);
      assert.strictEqual(renderArgs.exportOpts.filename, `playmaker-daily-${todayIso}.png`);
      assert.ok(
        modalImageBtn.innerHTML.includes(cfg.savedLabel),
        `${cfg.lang}: Image button must flash "${cfg.savedLabel}" after save`
      );
      const imgEv = tracked.find(
        (e) =>
          e.name === 'daily_scorecard_share' &&
          e.params.share_surface === 'modal_daily_sweep_scorecard_image'
      );
      assert.ok(imgEv, `${cfg.lang}: Must emit modal_daily_sweep_scorecard_image analytics`);
      assert.ok(
        toasts.some((t) => t.type === 'success'),
        `${cfg.lang}: Must show success toast`
      );

      // Back-in-Time modal restore must NOT show 12/12 Daily Scorecard share row
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 9,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        streak: 5,
        isBackInTime: true,
      });
      assert.ok(
        !ctaWrap.innerHTML.includes('fa-modal-share-scorecard-btn') &&
          !ctaWrap.innerHTML.includes('fa-modal-share-scorecard-image-btn'),
        `${cfg.lang}: Back-in-Time modal must not render 12/12 Daily Scorecard share buttons`
      );
    }
  }

  console.log(
    '✓ 11. Shared daily-scorecard-share module & 12/12 modal inline share CTAs (EN/ES, analytics, BIT guard) verified'
  );

  // 12. copyScorecardText & shareDailyScorecard clipboard rejection fallback, desktop gating, and EN/ES failure toast
  {
    for (const cfg of [
      {
        lang: 'en',
        url: 'https://playmaker.best/',
        expectedErrSubstr: 'Could not copy right now',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/',
        expectedErrSubstr: 'No se pudo copiar ahora mismo',
      },
    ]) {
      const env = createEnv({ url: cfg.url, includeLobby: true });
      new env.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win');
      const toasts = [];
      const tracked = [];
      env.FootyUI.toast = (msg, type) => toasts.push({ msg, type });
      env.FootyUI.trackEvent = (name, params) => tracked.push({ name, params });

      // Desktop browser with navigator.share present must NOT call navigator.share; must fall back to clipboard
      let shareCalledOnDesktop = false;
      env.sandbox.navigator.maxTouchPoints = 0;
      env.sandbox.navigator.share = async () => {
        shareCalledOnDesktop = true;
      };

      // Simulate Safari / in-app webview where navigator.clipboard.writeText rejects,
      // and verify execCommand('copy') fallback succeeds with zero unhandled rejections.
      let execCopyCount = 0;
      let lastCopiedTextareaValue = '';
      env.sandbox.navigator.clipboard = {
        writeText: () => Promise.reject(new Error('NotAllowedError')),
      };
      const origCreateEl = env.doc.createElement.bind(env.doc);
      env.doc.createElement = (tag) => {
        const el = origCreateEl(tag);
        if (String(tag).toLowerCase() === 'textarea') {
          el.select = () => {
            lastCopiedTextareaValue = el.value;
          };
        }
        return el;
      };
      env.doc.execCommand = (cmd) => {
        if (cmd === 'copy') {
          execCopyCount += 1;
          return true;
        }
        return false;
      };

      const directCopied = await env.FootyUI.copyScorecardText('Scorecard fallback payload');
      assert.strictEqual(
        directCopied,
        true,
        `${cfg.lang}: copyScorecardText must resolve true via execCommand fallback when clipboard rejects`
      );
      assert.strictEqual(execCopyCount, 1);
      assert.strictEqual(lastCopiedTextareaValue, 'Scorecard fallback payload');

      const shareRes = await env.FootyUI.shareDailyScorecard({
        lang: cfg.lang,
        arcadeStreak: 4,
        dateStr: '2026-12-26',
      });
      assert.strictEqual(
        shareCalledOnDesktop,
        false,
        `${cfg.lang}: desktop shareDailyScorecard must gate navigator.share behind isMobileOrTouchDevice`
      );
      assert.strictEqual(shareRes.method, 'clipboard');
      assert.strictEqual(shareRes.copied, true);
      assert.strictEqual(execCopyCount, 2);
      assert.ok(
        toasts.some((t) => t.type === 'success'),
        `${cfg.lang}: shareDailyScorecard fallback must show localized success toast`
      );
      assert.ok(
        tracked.some((e) => e.name === 'daily_scorecard_share' && e.params.method === 'clipboard'),
        `${cfg.lang}: shareDailyScorecard fallback must emit daily_scorecard_share analytics`
      );

      // Both clipboard API and execCommand fail -> localized EN/ES error toast + clipboard_failed telemetry, no unhandled rejection
      toasts.length = 0;
      tracked.length = 0;
      env.doc.execCommand = () => false;
      const failRes = await env.FootyUI.shareDailyScorecard({
        lang: cfg.lang,
        arcadeStreak: 4,
        dateStr: '2026-12-26',
      });
      assert.strictEqual(failRes.copied, false);
      const errToast = toasts.find((t) => t.type === 'error');
      assert.ok(errToast, `${cfg.lang}: must show error toast when both copy paths fail`);
      assert.ok(
        errToast.msg.includes(cfg.expectedErrSubstr),
        `${cfg.lang}: expected localized error toast containing "${cfg.expectedErrSubstr}", got "${errToast.msg}"`
      );
      const failEv = tracked.find(
        (e) => e.name === 'daily_scorecard_share' && e.params.method === 'clipboard_failed'
      );
      assert.ok(failEv, `${cfg.lang}: must emit clipboard_failed telemetry on copy failure`);
      assert.strictEqual(failEv.params.shareChannel, 'clipboard');
      assert.strictEqual(failEv.params.outcome_reason, 'clipboard_write_failed');
      assert.strictEqual(failEv.params.streak, 4);
      assert.strictEqual(failEv.params.arcade_streak, 4);

      // Even if both clipboard.writeText rejects AND document.execCommand throws, copyScorecardText resolves false
      env.doc.execCommand = () => {
        throw new Error('execCommand blocked');
      };
      const thrownCopied = await env.FootyUI.copyScorecardText('Scorecard throw payload');
      assert.strictEqual(
        thrownCopied,
        false,
        `${cfg.lang}: copyScorecardText must resolve false when both clipboard and execCommand throw`
      );
    }
  }

  console.log(
    '✓ 12. copyScorecardText & shareDailyScorecard fallback, desktop gating, and EN/ES failure toast verified'
  );

  // 13. Resume-first priority, 7-day new routing boost vs 30-day NEW badge, daily rotation, mechanic diversity, local affinity & rec_reason telemetry
  {
    const { FootyUI } = createEnv({ url: 'https://playmaker.best/index.html' });
    const dp = FootyUI.FootyDailyProgress;

    // 13a. Registry mechanic and friction metadata present on all 12 games
    for (const g of FootyUI.GAMES_REGISTRY) {
      assert.ok(
        ['quick_tap', 'player_search', 'club_search', 'grid_lineup'].includes(g.mechanic),
        `${g.id}: must declare a valid mechanic category, got ${g.mechanic}`
      );
      assert.ok(
        ['low', 'standard'].includes(g.friction),
        `${g.id}: must declare a valid friction tier, got ${g.friction}`
      );
    }

    // 13b. Within 7 days of launch (2026-12-22: more_or_less day 3, teammates day 6): both receive 7-day routing boost
    const snapBoosted = dp.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-22',
    });
    assert.strictEqual(snapBoosted.nextCandidates.length, 3);
    assert.strictEqual(snapBoosted.nextGame.id, snapBoosted.nextCandidates[0].id);
    assert.deepStrictEqual(
      Array.from(snapBoosted.nextCandidates.slice(0, 2), (g) => g.id),
      ['more_or_less', 'teammates'],
      'Games within 7-day launch window must receive routing boost ahead of older unplayed games'
    );
    assert.strictEqual(snapBoosted.nextCandidates[0].recReason, 'new_launch');
    assert.strictEqual(snapBoosted.nextCandidates[1].recReason, 'new_launch');

    // 13c. 8 to 30 days after launch (2026-12-27 & 2026-12-28):
    // Both retain isNewGame === true for visual NEW badge, but no longer receive 7-day routing boost.
    // Consecutive UTC dates rotate top cold-start recommendation and never produce the static typing trio.
    assert.strictEqual(
      FootyUI.isNewGame('more_or_less', '2026-12-27'),
      true,
      'more_or_less at 8 days must keep 30-day NEW badge'
    );
    assert.strictEqual(
      FootyUI.isNewGame('teammates', '2026-12-27'),
      true,
      'teammates at 11 days must keep 30-day NEW badge'
    );
    const snapDay1 = dp.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-31',
    });
    const snapDay2 = dp.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2027-01-01',
    });
    const snapDay1Repeat = dp.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-31',
    });
    assert.deepStrictEqual(
      Array.from(snapDay1.nextCandidates, (g) => g.id),
      Array.from(snapDay1Repeat.nextCandidates, (g) => g.id),
      'Cold-start daily rotation must be 100% deterministic for a given UTC date'
    );
    assert.notStrictEqual(
      snapDay1.nextGame.id,
      snapDay2.nextGame.id,
      'Consecutive UTC dates must produce different cold-start top recommendations'
    );
    const lowFrictionIds = ['more_or_less', 'teammates', 'this_and_that', 'footy_grid'];
    assert.ok(
      lowFrictionIds.includes(snapDay1.nextGame.id) &&
        lowFrictionIds.includes(snapDay2.nextGame.id),
      'Cold-start daily rotation must prioritize low-friction games ahead of high-bounce top_transfers'
    );
    assert.notDeepStrictEqual(
      Array.from(snapDay1.nextCandidates, (g) => g.id),
      ['top_transfers', 'transfer_destination', 'top_scorers'],
      'Cold-start candidates must never be the static typing trio'
    );
    const molEntry = snapDay1.games.find((g) => g.id === 'more_or_less');
    assert.strictEqual(molEntry.isNew, true, 'isNew badge flag stays true at 8 days');
    assert.strictEqual(molEntry.isNewBoost, false, 'isNewBoost expires after 7 days');

    // 13d. Mechanic diversity: finishing a player_search typing quiz prefers non-typing mechanic first
    // and avoids pitching 3 identical player_search quizzes in a row even when low-friction games are done
    const diverseEnv = createEnv({ url: 'https://playmaker.best/games/top_transfers.html' });
    const diverseSnapCold = diverseEnv.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'game',
      lang: 'en',
      excludeGameId: 'top_transfers',
      targetDate: '2026-12-30',
    });
    assert.notStrictEqual(
      diverseSnapCold.nextCandidates[0].mechanic,
      'player_search',
      'Finishing a player_search quiz must prefer an unplayed non-typing mechanic first'
    );
    assert.strictEqual(diverseSnapCold.nextCandidates[0].recReason, 'diverse_pair');

    // Complete all 3 low-friction games, still verify non-player_search first and diverse trio
    const todayIsoDiverse = new Date().toISOString().slice(0, 10);
    for (const id of ['more_or_less', 'teammates', 'this_and_that']) {
      new diverseEnv.FootyUI.FootyStorage(id).recordResult(10, true, 5, 5, false, 'win', {
        puzzleDate: todayIsoDiverse,
      });
    }
    const diverseSnapStd = diverseEnv.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'game',
      lang: 'en',
      excludeGameId: 'top_transfers',
      targetDate: '2026-12-30',
    });
    assert.notStrictEqual(
      diverseSnapStd.nextCandidates[0].mechanic,
      'player_search',
      'Even after low-friction games finish, player_search completion must prefer non-typing next'
    );
    const stdMechanics = new Set(diverseSnapStd.nextCandidates.map((g) => g.mechanic));
    assert.ok(
      stdMechanics.size >= 2,
      `nextCandidates[0..2] must diversify mechanics rather than repeating 3 identical quizzes, got ${Array.from(stdMechanics)}`
    );

    // 13e. Local FootyStorage affinity boosts returning-player favorites ahead of zero-history games,
    // while in_progress strictly outranks both affinity and 7-day new-launch games
    const affinityEnv = createEnv({ url: 'https://playmaker.best/index.html' });
    affinityEnv.store.footy_v2_linem_up = JSON.stringify({
      played: 12,
      won: 10,
      streak: 4,
      bestStreak: 6,
      lastPlayedDate: '2026-12-28',
      lastPuzzleNum: 35,
      history: {},
    });
    affinityEnv.store.footy_v2_club_connect = JSON.stringify({
      played: 4,
      won: 2,
      streak: 1,
      bestStreak: 2,
      lastPlayedDate: '2026-12-28',
      lastPuzzleNum: 150,
      history: {},
    });
    const affinitySnap = affinityEnv.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-30',
    });
    assert.strictEqual(
      affinitySnap.nextCandidates[0].id,
      'linem_up',
      'Unplayed game with highest local FootyStorage affinity must rank ahead of zero-history games'
    );
    assert.strictEqual(affinitySnap.nextCandidates[0].recReason, 'affinity');
    assert.strictEqual(
      affinitySnap.nextCandidates[1].id,
      'club_connect',
      'Second-highest local affinity game must rank second'
    );
    assert.strictEqual(affinitySnap.nextCandidates[1].recReason, 'affinity');

    // Pause passport_fc -> in_progress must strictly outrank both affinity (linem_up) and 7-day new launch
    new affinityEnv.FootyUI.FootyStorage('passport_fc').saveInProgress(10, { step: 2 }, false);
    const resumeOverAffinity = affinityEnv.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-30',
    });
    assert.strictEqual(
      resumeOverAffinity.nextCandidates[0].id,
      'passport_fc',
      'in_progress game must strictly outrank affinity games'
    );
    assert.strictEqual(resumeOverAffinity.nextCandidates[0].recReason, 'resume');
    assert.deepStrictEqual(
      Array.from(resumeOverAffinity.nextCandidates.slice(1, 3), (g) => g.id),
      ['club_connect', 'linem_up'],
      'Affinity quick picks must follow in_progress while diversifying away from grid_lineup passport_fc'
    );

    const resumeOverNewLaunch = affinityEnv.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'hub',
      lang: 'en',
      targetDate: '2026-12-22',
    });
    assert.strictEqual(
      resumeOverNewLaunch.nextCandidates[0].id,
      'passport_fc',
      'in_progress game must strictly outrank 7-day isNewBoost games'
    );
    assert.strictEqual(resumeOverNewLaunch.nextCandidates[0].recReason, 'resume');
    assert.strictEqual(resumeOverNewLaunch.nextCandidates[1].id, 'more_or_less');
    assert.strictEqual(resumeOverNewLaunch.nextCandidates[1].recReason, 'new_launch');

    // 13f. Resume-first modal & lobby strip in EN, ES, and PT with rec_reason analytics
    for (const cfg of [
      {
        lang: 'en',
        hubUrl: 'https://playmaker.best/index.html',
        gameUrl: 'https://playmaker.best/games/played_with.html',
        expectedResumePrefix: 'RESUME:',
        expectedInProgressBadge: 'IN PROGRESS',
      },
      {
        lang: 'es',
        hubUrl: 'https://playmaker.best/es/index.html',
        gameUrl: 'https://playmaker.best/es/games/played_with.html',
        expectedResumePrefix: 'REANUDAR:',
        expectedInProgressBadge: 'EN CURSO',
      },
      {
        lang: 'pt',
        hubUrl: 'https://playmaker.best/pt/index.html',
        gameUrl: 'https://playmaker.best/pt/games/played_with.html',
        expectedResumePrefix: 'CONTINUAR:',
        expectedInProgressBadge: 'EM ANDAMENTO',
      },
    ]) {
      const env = createEnv({ url: cfg.gameUrl, includeLobby: true });
      const todayIso = new Date().toISOString().slice(0, 10);
      // Leave 2 unplayed (more_or_less, club_connect) and 1 in_progress (top_scorers); complete all others
      env.FootyUI.GAMES_REGISTRY.forEach((g) => {
        if (!['more_or_less', 'club_connect', 'top_scorers'].includes(g.id)) {
          new env.FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win', {
            puzzleDate: todayIso,
          });
        }
      });
      new env.FootyUI.FootyStorage('top_scorers').saveInProgress(10, { probe: true }, false);

      // Lobby progress strip must show RESUME / REANUDAR / CONTINUAR for top_scorers immediately
      env.FootyLobby.renderDailyProgressStrip({ lang: cfg.lang });
      assert.ok(
        env.hubStrip.innerHTML.includes(cfg.expectedResumePrefix) &&
          env.hubStrip.innerHTML.includes('data-cta-mode="resume"') &&
          env.hubStrip.innerHTML.includes('data-game-id="top_scorers"'),
        `${cfg.lang}: hub strip CTA must prioritize in_progress top_scorers with ${cfg.expectedResumePrefix}`
      );
      env.hubStrip.querySelector('#fa-hub-next-game-cta').dispatchClick();
      const hubResumeEv = env.fetchCalls.find(
        (c) =>
          c.body &&
          c.body.eventName === 'next_game_cta_click' &&
          c.body.from_game === 'lobby' &&
          c.body.to_game === 'top_scorers'
      );
      assert.ok(hubResumeEv, `${cfg.lang}: hub resume CTA click must emit next_game_cta_click`);
      assert.strictEqual(hubResumeEv.body.rec_reason, 'resume');

      // Post-game modal must show RESUME / REANUDAR / CONTINUAR as primary CTA + 2 unplayed quick picks
      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      modal.show({
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        streak: 1,
        gameId: 'played_with',
        isRestore: true,
      });

      const ctaWrap = env.modalCard.querySelector('#fa-modal-next-game-wrap');
      assert.ok(
        ctaWrap.innerHTML.includes(cfg.expectedResumePrefix) &&
          ctaWrap.innerHTML.includes('data-cta-mode="resume"') &&
          ctaWrap.innerHTML.includes('data-game-id="top_scorers"'),
        `${cfg.lang}: modal primary CTA must show ${cfg.expectedResumePrefix} for in_progress top_scorers`
      );
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-quick-picks"') &&
          ctaWrap.innerHTML.includes('id="fa-modal-quick-pick-2"') &&
          ctaWrap.innerHTML.includes('id="fa-modal-quick-pick-3"'),
        `${cfg.lang}: modal must render 2 quick-pick chips beneath primary resume CTA`
      );

      // Click primary CTA -> cta_slot: primary, pick_rank: 1, target_status: in_progress, rec_reason: resume
      ctaWrap.querySelector('#fa-modal-next-game-cta').dispatchClick();
      const primaryEv = env.fetchCalls.find(
        (c) => c.body && c.body.eventName === 'next_game_cta_click' && c.body.cta_slot === 'primary'
      );
      assert.ok(primaryEv, `${cfg.lang}: primary CTA must emit next_game_cta_click`);
      assert.strictEqual(primaryEv.body.to_game, 'top_scorers');
      assert.strictEqual(primaryEv.body.pick_rank, 1);
      assert.strictEqual(primaryEv.body.target_status, 'in_progress');
      assert.strictEqual(primaryEv.body.rec_reason, 'resume');
      const gtagPrimary = env.gtagCalls.find(
        (args) =>
          args[0] === 'event' &&
          args[1] === 'next_game_cta_click' &&
          args[2]?.cta_slot === 'primary'
      );
      assert.ok(gtagPrimary, `${cfg.lang}: primary CTA must forward rec_reason to gtag`);
      assert.strictEqual(gtagPrimary[2].rec_reason, 'resume');
      assert.strictEqual(gtagPrimary[2].transport_type, 'beacon');

      // Click quick-pick #2 -> cta_slot: quick_pick, pick_rank: 2, target_status: unplayed, non-empty rec_reason
      ctaWrap.querySelector('#fa-modal-quick-pick-2').dispatchClick();
      const pick2Ev = env.fetchCalls.find(
        (c) =>
          c.body &&
          c.body.eventName === 'next_game_cta_click' &&
          c.body.cta_slot === 'quick_pick' &&
          c.body.pick_rank === 2
      );
      assert.ok(pick2Ev, `${cfg.lang}: quick-pick #2 must emit next_game_cta_click`);
      assert.strictEqual(pick2Ev.body.target_status, 'unplayed');
      assert.ok(
        ['daily_rotation', 'diverse_pair', 'affinity', 'new_launch'].includes(
          pick2Ev.body.rec_reason
        ),
        `${cfg.lang}: quick-pick #2 must emit valid rec_reason, got ${pick2Ev.body.rec_reason}`
      );

      // Complete the 2 unplayed games -> only top_scorers (in_progress) remains -> RESUME with no quick picks
      new env.FootyUI.FootyStorage('more_or_less').recordResult(10, true, 5, 5, false, 'win', {
        puzzleDate: todayIso,
      });
      new env.FootyUI.FootyStorage('club_connect').recordResult(10, true, 5, 5, false, 'win', {
        puzzleDate: todayIso,
      });
      modal.show({
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        streak: 1,
        gameId: 'played_with',
        isRestore: true,
      });
      assert.ok(
        ctaWrap.innerHTML.includes(cfg.expectedResumePrefix) &&
          ctaWrap.innerHTML.includes('data-cta-mode="resume"'),
        `${cfg.lang}: primary CTA must keep ${cfg.expectedResumePrefix} when only in_progress remains`
      );
      assert.ok(
        !ctaWrap.innerHTML.includes('id="fa-modal-quick-picks"'),
        `${cfg.lang}: quick-pick row must be omitted when only 1 candidate remains`
      );
      modal.hide();
    }
    console.log(
      '✓ 13. Resume-first priority, 7-day routing boost, daily rotation, mechanic diversity, affinity & rec_reason verified'
    );
  }

  // 14. Lobby #fa-hub-share-scorecard-btn click handler forwards triggerEl & renders localized inline copied feedback across EN/ES/PT
  {
    const todayIso = new Date().toISOString().slice(0, 10);
    const localeCases = [
      { lang: 'en', url: 'https://playmaker.best/', expectedLabel: 'COPIED ✓' },
      { lang: 'es', url: 'https://playmaker.best/es/', expectedLabel: 'COPIADO ✓' },
      { lang: 'pt', url: 'https://playmaker.best/pt/', expectedLabel: 'COPIADO ✓' },
    ];

    for (const cfg of localeCases) {
      const env = createEnv({ url: cfg.url, includeLobby: true });
      new env.FootyUI.FootyStorage('top_transfers').recordResult(10, true, 10, 10, false, 'win', {
        puzzleDate: todayIso,
      });

      const snap = env.FootyLobby.renderDailyProgressStrip({ lang: cfg.lang, arcadeStreak: 3 });
      assert.strictEqual(snap.completed, 1, `${cfg.lang}: expected 1 completed game`);

      const shareBtnEl = env.hubStrip.querySelector('#fa-hub-share-scorecard-btn');
      assert.ok(shareBtnEl, `${cfg.lang}: #fa-hub-share-scorecard-btn must render`);
      const originalHtml = shareBtnEl.innerHTML;
      assert.ok(
        originalHtml.length > 0,
        `${cfg.lang}: #fa-hub-share-scorecard-btn must have initial button HTML`
      );

      const capturedCalls = [];
      const realShareDailyScorecard = env.FootyUI.shareDailyScorecard;
      let lastSharePromise = null;
      env.FootyUI.shareDailyScorecard = (opts) => {
        capturedCalls.push(opts);
        lastSharePromise = Promise.resolve(realShareDailyScorecard(opts));
        return lastSharePromise;
      };

      // Dispatch first click under desktop clipboard copy
      shareBtnEl.dispatchClick();
      assert.strictEqual(
        capturedCalls.length,
        1,
        `${cfg.lang}: clicking #fa-hub-share-scorecard-btn must invoke FootyUI.shareDailyScorecard`
      );
      assert.strictEqual(
        capturedCalls[0].triggerEl,
        shareBtnEl,
        `${cfg.lang}: click handler must forward triggerEl: shareBtnEl to shareDailyScorecard`
      );
      await lastSharePromise;

      assert.strictEqual(
        shareBtnEl.classList.contains('is-copied'),
        true,
        `${cfg.lang}: #fa-hub-share-scorecard-btn must receive .is-copied after clipboard copy`
      );
      assert.strictEqual(
        shareBtnEl.getAttribute('data-copied'),
        'true',
        `${cfg.lang}: #fa-hub-share-scorecard-btn must set data-copied="true"`
      );
      assert.ok(
        shareBtnEl.innerHTML.includes(cfg.expectedLabel),
        `${cfg.lang}: #fa-hub-share-scorecard-btn must show ${cfg.expectedLabel}, got: ${shareBtnEl.innerHTML}`
      );
      const timerEntry = Array.from(env.activeTimeouts.values()).find((t) => t.ms === 2000);
      assert.ok(timerEntry, `${cfg.lang}: confirmation must schedule a 2000ms restore timer`);

      // Rapid second click must keep .is-copied and still restore original button HTML cleanly
      shareBtnEl.dispatchClick();
      await lastSharePromise;
      assert.strictEqual(shareBtnEl.classList.contains('is-copied'), true);
      assert.strictEqual(shareBtnEl.getAttribute('data-copied'), 'true');

      // Flush 2000ms timer -> restores original state and markup
      env.flushTimeouts();
      assert.strictEqual(
        shareBtnEl.classList.contains('is-copied'),
        false,
        `${cfg.lang}: .is-copied must be removed after 2000ms`
      );
      assert.strictEqual(
        shareBtnEl.getAttribute('data-copied'),
        null,
        `${cfg.lang}: data-copied must be removed after 2000ms`
      );
      assert.strictEqual(
        shareBtnEl.innerHTML,
        originalHtml,
        `${cfg.lang}: original button HTML must be restored after 2000ms`
      );
    }
    console.log(
      '✓ 14. Lobby #fa-hub-share-scorecard-btn forwards triggerEl & restores inline COPIED/COPIADO feedback across EN/ES/PT'
    );
  }
  console.log('\n✅ All Daily Progress & Next-Game CTA tests passed!');
})().catch((err) => {
  console.error('❌ Async daily scorecard test failed:', err);
  process.exit(1);
});
