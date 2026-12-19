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
  const store = { playmaker_cookie_consent: 'granted' };
  const fetchCalls = [];
  const gtagCalls = [];
  const activeIntervals = new Map();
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

  const doc = {
    readyState: 'loading',
    referrer: '',
    documentElement: {
      lang: isEs ? 'es' : 'en',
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
    fetchCalls.push({
      url: fetchUrl,
      body: opts && opts.body ? JSON.parse(opts.body) : null,
    });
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
      language: isEs ? 'es-ES' : 'en-US',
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
    setTimeout: () => 0,
    clearTimeout: () => {},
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
  assert.strictEqual(snap0.nextGame.url, `games/${snap0.nextGame.file}`);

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
  FootyUI.GAMES_REGISTRY.forEach((g) => {
    new FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win');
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
    'games/top_scorers.html'
  );
  assert.strictEqual(
    dp.resolveGameUrl('top_scorers.html', { context: 'hub', lang: 'es' }),
    'games/top_scorers.html'
  );
  assert.strictEqual(dp.resolveHubUrl({ context: 'game', lang: 'en' }), '/');
  assert.strictEqual(dp.resolveHubUrl({ context: 'game', lang: 'es' }), '../../es/');
  console.log('✓ 3. EN and ES URL resolution across game and hub contexts');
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
  FootyUI.GAMES_REGISTRY.forEach((g) => {
    new FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win');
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

// 6. League Mode result modal renders league progress, omits UTC timer, and isolates Daily Progress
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

  // Completing a League Mode puzzle must NOT leak into FootyDailyProgress (dailyOnly: true)
  new FootyUI.FootyStorage('top_scorers').recordResult(1, true, 10, 10, false, 'win');
  const dailySnap = FootyUI.FootyDailyProgress.getSnapshot({ lang: 'en', context: 'game' });
  assert.strictEqual(
    dailySnap.completed,
    0,
    'League Mode completion must not leak into Daily Mode progress snapshot'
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
  assert.ok(progressEl.innerHTML.includes('3 / 14 SOLVED'), 'Must render league pack progress');
  assert.ok(progressEl.innerHTML.includes('Premier League'), 'Must display active league name');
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
      ctaWrap.innerHTML.includes('NEXT LEAGUE PUZZLE'),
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
    ctaWrap.innerHTML.includes('id="fa-modal-league-hub-cta"') &&
      ctaWrap.innerHTML.includes('BACK TO LEAGUE HUB') &&
      !ctaWrap.innerHTML.includes('id="fa-modal-next-league-cta"'),
    'Completed pack must render Back to League Hub as primary CTA'
  );
  console.log('✓ 6. League Mode result modal progress, CTAs, and dailyOnly isolation');
}

console.log('\n✅ All Daily Progress & Next-Game CTA tests passed!');
