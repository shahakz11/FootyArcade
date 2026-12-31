'use strict';

/**
 * Unit tests for:
 * 1. Unified archive progress lookups (live + bit_ history keys, canonical UTC date validation,
 *    firstUnplayedDay targeting, and storage fallback without getLobbyState).
 * 2. buildBackInTimeLinks status badges for both live and archive completions.
 * 3. Archive end-game modal Today's Puzzle emitting daily_return_click (via NAVIGATION_EVENTS
 *    beacon flush) instead of archive_replay_click with days_ago: 0.
 * 4. Boot-time latching of isBackInTime across UTC midnight (23:59 -> 00:01 UTC) on same-day
 *    _p{N}.html permalinks and pathname-keyed isolation between routes.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
const PERMALINK_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');

function createDomElement(tagName = 'DIV', id = '') {
  const attrs = {};
  const classes = new Set();
  const listeners = {};
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    style: {},
    dataset: {},
    innerHTML: '',
    textContent: '',
    children: [],
    parentElement: null,
    parentNode: null,
    get href() {
      return attrs.href;
    },
    set href(v) {
      attrs.href = String(v);
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(v) {
      classes.clear();
      String(v || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, f) => {
        if (f === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (f) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      child.parentElement = el;
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentElement = el;
      child.parentNode = el;
      const idx = el.children.indexOf(ref);
      if (idx >= 0) el.children.splice(idx, 0, child);
      else el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      return child;
    },
    remove() {
      const p = el.parentNode || el.parentElement;
      if (p && typeof p.removeChild === 'function') p.removeChild(el);
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(type, ev = {}) {
      (listeners[type] || []).forEach((fn) => fn({ target: el, preventDefault() {}, ...ev }));
    },
    querySelector(sel) {
      if (typeof sel !== 'string') return null;
      const match = (node) =>
        (sel.startsWith('#') && node.id === sel.slice(1)) ||
        (sel.startsWith('.') && node.classList.contains(sel.slice(1)));
      const walk = (nodes) => {
        for (const c of nodes) {
          if (match(c)) return c;
          const found = walk(c.children || []);
          if (found) return found;
        }
        return null;
      };
      return walk(el.children);
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    focus() {},
  };
  return el;
}

function createFakeDateClass(initialMs) {
  let currentMs = initialMs;
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(currentMs);
      else super(...args);
    }
    static now() {
      return currentMs;
    }
    static setNow(isoOrMs) {
      currentMs = typeof isoOrMs === 'string' ? RealDate.parse(isoOrMs) : isoOrMs;
    }
  }
  return FakeDate;
}

function createEnv(opts = {}) {
  const pathname = opts.pathname || '/';
  const FakeDate = opts.nowIso ? createFakeDateClass(Date.parse(opts.nowIso)) : Date;
  const lsMap = {};
  const ssMap = {};
  const mkStorage = (m) => ({
    getItem: (k) => (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null),
    setItem: (k, v) => {
      m[k] = String(v);
    },
    removeItem: (k) => {
      delete m[k];
    },
    clear: () => {
      Object.keys(m).forEach((k) => delete m[k]);
    },
  });

  const elements = opts.elements || {};
  const body = createDomElement('BODY', 'body');
  const head = createDomElement('HEAD', 'head');
  const doc = {
    readyState: 'loading',
    title: 'Playmaker',
    documentElement: {
      lang: pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt' : 'en',
      style: { setProperty() {} },
    },
    head,
    body,
    scripts: [],
    currentScript: null,
    addEventListener() {},
    removeEventListener() {},
    getElementById: (id) => elements[id] || null,
    querySelector: (sel) => {
      if (sel.startsWith('#')) return elements[sel.slice(1)] || null;
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => createDomElement(tag),
  };

  const beaconCalls = [];
  const fetchCalls = [];
  const gtagCalls = [];

  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    document: doc,
    localStorage: mkStorage(lsMap),
    sessionStorage: mkStorage(ssMap),
    navigator: {
      language: pathname.startsWith('/es/') ? 'es-ES' : 'en-US',
      userAgent: 'node-test',
      onLine: true,
      sendBeacon(url, payload) {
        let parsed = null;
        try {
          parsed = JSON.parse(String(payload));
        } catch (_) {}
        beaconCalls.push({ url, payload, parsed });
        return true;
      },
    },
    fetch(url, init) {
      let bodyParsed = null;
      try {
        bodyParsed = init && init.body ? JSON.parse(init.body) : null;
      } catch (_) {}
      fetchCalls.push({ url, init, body: bodyParsed });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    gtag(...args) {
      gtagCalls.push(args);
    },
    location: {
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      pathname,
      search: '',
      hash: '',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  if (opts.consentAccepted) {
    lsMap.footy_consent = 'accepted';
    lsMap.footy_cookie_consent_v1 = 'accepted';
  }
  vm.runInContext(I18N_CODE, sandbox);
  vm.runInContext(UI_CODE, sandbox);
  doc.readyState = 'complete';
  if (opts.includeLobby) vm.runInContext(LOBBY_CODE, sandbox);
  if (opts.includePermalink) vm.runInContext(PERMALINK_CODE, sandbox);

  return { sandbox, doc, elements, lsMap, beaconCalls, fetchCalls, gtagCalls, FakeDate };
}

function run() {
  console.log('Running unified archive progress & session mode latch tests...');

  // 1. Lobby archive pill counts live daily completions (including d=4..7), rejects stale legacy entries, and avoids double counting
  {
    const grid = createDomElement('DIV', 'games-grid');
    const env = createEnv({
      pathname: '/',
      includeLobby: true,
      elements: { 'games-grid': grid },
      nowIso: '2026-12-25T12:00:00.000Z',
    });
    const { FootyUI, FootyLobby } = env.sandbox;
    const regTt = FootyUI.GAMES_REGISTRY.find((g) => g.id === 'top_transfers');
    const todayNum = FootyUI.getGamePuzzleNum(regTt);
    const dDate = (d) => FootyUI.getGamePuzzleDate('top_transfers', todayNum - d);

    // Seed 3 live daily completions (d=1, d=2, d=5), 0 bit_ completions, plus stale/legacy entries on d=3 (missing date) & d=4 (wrong date)
    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 3,
        won: 1,
        streak: 1,
        bestStreak: 2,
        lastPlayedDate: dDate(1),
        lastPuzzleNum: todayNum - 1,
        history: {
          [String(todayNum - 1)]: {
            won: true,
            outcome: 'win',
            score: 10,
            maxScore: 10,
            date: dDate(1),
          },
          [String(todayNum - 2)]: {
            won: false,
            outcome: 'partial',
            score: 6,
            maxScore: 10,
            date: dDate(2),
          },
          [String(todayNum - 3)]: { won: true, outcome: 'win', score: 10, maxScore: 10 }, // legacy missing .date
          [String(todayNum - 4)]: {
            won: true,
            outcome: 'win',
            score: 10,
            maxScore: 10,
            date: '2020-01-01',
          }, // stale date
          [String(todayNum - 5)]: {
            won: false,
            outcome: 'loss',
            score: 2,
            maxScore: 10,
            date: dDate(5),
          },
        },
      })
    );

    const expectedTotal = todayNum - FootyUI.getMinArchivePuzzleNum(todayNum);
    FootyLobby.loadGames({ lang: 'en' });
    const ttCard = grid.children.find((c) => c.getAttribute('data-game-id') === 'top_transfers');
    assert.ok(ttCard, 'top_transfers lobby card must render');
    assert.ok(
      ttCard.innerHTML.includes(`>3/${expectedTotal}<`),
      `Expected 3/${expectedTotal} archive pill for 3 valid live completions (and 2 rejected stale/legacy), got: ${ttCard.innerHTML}`
    );
    assert.ok(
      ttCard.innerHTML.includes('href="games/top_transfers_d3.html"'),
      'Archive pill must link to first unplayed day offset (d3)'
    );

    // Adding a bit_ record on d=1 (already completed live) must NOT double count (still 3/expectedTotal)
    const cur = JSON.parse(env.sandbox.localStorage.getItem('footy_v2_top_transfers'));
    cur.history[`bit_${todayNum - 1}`] = {
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      date: '2026-12-25',
    };
    env.sandbox.localStorage.setItem('footy_v2_top_transfers', JSON.stringify(cur));
    grid.children = [];
    FootyLobby.loadGames({ lang: 'en' });
    const ttCardDeduped = grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'top_transfers'
    );
    assert.ok(
      ttCardDeduped.innerHTML.includes(`>3/${expectedTotal}<`),
      'Live + bit_ completion for the same puzzle must not double-count'
    );

    // Fallback path when storage omits getLobbyState: uses getPuzzleResult(pNum, true) || getPuzzleResult(pNum, false)
    const OrigStorage = FootyUI.FootyStorage;
    FootyUI.FootyStorage = function WrappedStorage(id) {
      const inner = new OrigStorage(id);
      return {
        getTodayStatus: () => inner.getTodayStatus(),
        getStats: () => inner.getStats(),
        getPuzzleResult: (n, bit) => inner.getPuzzleResult(n, bit),
      };
    };
    grid.children = [];
    FootyLobby.loadGames({ lang: 'en' });
    FootyUI.FootyStorage = OrigStorage;
    const ttCardFallback = grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'top_transfers'
    );
    assert.ok(
      ttCardFallback.innerHTML.includes(`>3/${expectedTotal}<`) &&
        ttCardFallback.innerHTML.includes('href="games/top_transfers_d3.html"'),
      'Storage fallback path (without getLobbyState) must also count valid live completions (including d=5) and link to d3'
    );
    console.log(
      '  ✓ 1. Lobby computeArchiveProgress counts live + archive completions, rejects stale legacy entries, and targets firstUnplayedDay'
    );
  }

  // 2. buildBackInTimeLinks & end-game modal status badges for live + archive completions
  {
    const bitWrapper = createDomElement('DIV', 'bit-wrapper');
    const bitContainer = createDomElement('DIV', 'bit-container');
    bitWrapper.appendChild(bitContainer);
    const modalEl = createDomElement('DIV', 'result-modal');
    const modalCard = createDomElement('DIV', 'modal-card');
    modalCard.className = 'fa-modal-card';
    modalEl.appendChild(modalCard);
    const titleEl = createDomElement('H2', 'modal-title');
    modalCard.appendChild(titleEl);
    modalCard.appendChild(bitWrapper);

    const env = createEnv({
      pathname: '/games/top_transfers_d3.html',
      consentAccepted: true,
      nowIso: '2026-12-25T12:00:00.000Z',
      elements: {
        'result-modal': modalEl,
        'modal-title': titleEl,
        'bit-wrapper': bitWrapper,
        'bit-container': bitContainer,
      },
    });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('top_transfers');
    const curArchiveNum = todayNum - 3;
    const dDate = (d) => FootyUI.getGamePuzzleDate('top_transfers', todayNum - d);

    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 3,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: dDate(1),
        lastPuzzleNum: todayNum - 1,
        history: {
          [String(todayNum - 1)]: {
            won: true,
            outcome: 'win',
            score: 10,
            maxScore: 10,
            date: dDate(1),
          },
          [String(todayNum - 2)]: {
            won: false,
            outcome: 'partial',
            score: 6,
            maxScore: 10,
            date: dDate(2),
          },
          [`bit_${todayNum - 4}`]: {
            won: true,
            outcome: 'win',
            score: 10,
            maxScore: 10,
            date: '2026-12-25',
          },
          [String(todayNum - 5)]: {
            won: false,
            outcome: 'loss',
            score: 1,
            maxScore: 10,
            date: dDate(5),
          },
        },
      })
    );
    const storage = new FootyUI.FootyStorage('top_transfers');
    storage.saveInProgress(todayNum - 6, { step: 1 }, true);

    const links = FootyUI.buildBackInTimeLinks('top_transfers', 7, storage, curArchiveNum);
    const byDaysAgo = Object.fromEntries(links.map((l) => [l.daysAgo, l]));
    assert.strictEqual(byDaysAgo[0].isToday, true);
    assert.strictEqual(byDaysAgo[1].status, 'won', 'Live win at d=1 must resolve to won');
    assert.strictEqual(
      byDaysAgo[2].status,
      'partial',
      'Live partial at d=2 must resolve to partial'
    );
    assert.strictEqual(byDaysAgo[4].status, 'won', 'Archive win at d=4 must resolve to won');
    assert.strictEqual(byDaysAgo[5].status, 'loss', 'Live loss at d=5 must resolve to loss');
    assert.strictEqual(
      byDaysAgo[6].status,
      'in_progress',
      'Archive in-progress at d=6 must resolve to in_progress'
    );
    assert.strictEqual(byDaysAgo[7].status, 'unplayed', 'Unplayed at d=7 must resolve to unplayed');

    const modal = new FootyUI.FootyModal({
      modalId: 'result-modal',
      titleId: 'modal-title',
      backInTimeContainerId: 'bit-container',
    });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      score: 10,
      maxScore: 10,
      isBackInTime: true,
      backInTimeLinks: links,
    });

    const renderedLinks = bitContainer.children;
    const todayLinkEl = renderedLinks.find((a) => a.getAttribute('data-bit-today') === 'true');
    const d1El = renderedLinks.find((a) => a.getAttribute('data-days-ago') === '1');
    const d2El = renderedLinks.find((a) => a.getAttribute('data-days-ago') === '2');
    const d5El = renderedLinks.find((a) => a.getAttribute('data-days-ago') === '5');
    assert.ok(todayLinkEl, "Today's Puzzle link must render");
    assert.ok(d1El.innerHTML.includes('Solved'), 'd=1 live win must render Solved badge');
    assert.ok(d2El.innerHTML.includes('Partial'), 'd=2 live partial must render Partial badge');
    assert.ok(d5El.innerHTML.includes('Missed'), 'd=5 live loss must render Missed badge');

    // 3. Clicking Today's Puzzle emits daily_return_click (beacon-flushed) and NOT archive_replay_click
    env.beaconCalls.length = 0;
    env.fetchCalls.length = 0;
    todayLinkEl.dispatchEvent('click');

    const allEvents = env.beaconCalls.flatMap((c) =>
      c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []
    );
    const dailyReturnEvents = allEvents.filter((e) => e.eventName === 'daily_return_click');
    const archiveReplayOnToday = allEvents.filter((e) => e.eventName === 'archive_replay_click');
    assert.strictEqual(
      dailyReturnEvents.length,
      1,
      'Clicking Today link must immediately flush 1 daily_return_click via sendBeacon'
    );
    assert.strictEqual(dailyReturnEvents[0].gameId, 'top_transfers');
    assert.strictEqual(dailyReturnEvents[0].extraDetails, 'surface: end_modal');
    assert.strictEqual(
      archiveReplayOnToday.length,
      0,
      'Clicking Today link must emit 0 archive_replay_click events'
    );

    // Clicking a past puzzle link still emits archive_replay_click with days_ago
    env.beaconCalls.length = 0;
    d2El.dispatchEvent('click');
    const pastEvents = env.beaconCalls.flatMap((c) =>
      c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []
    );
    const replayEvents = pastEvents.filter((e) => e.eventName === 'archive_replay_click');
    assert.strictEqual(
      replayEvents.length,
      1,
      'Clicking past link must emit 1 archive_replay_click'
    );
    assert.strictEqual(replayEvents[0].days_ago, 2);
    assert.strictEqual(replayEvents[0].extraDetails, 'surface: end_modal');

    console.log(
      '  ✓ 2 & 3. End-game modal badges reflect live + archive results, and Today link emits daily_return_click via beacon without archive_replay_click'
    );
  }

  // 4. Same-day _p{N}.html permalink crossing UTC midnight (23:59 -> 00:01 UTC) latches isBackInTime=false
  {
    const preMidnightIso = '2026-12-25T23:59:00.000Z';
    const postMidnightIso = '2026-12-26T00:01:00.000Z';

    // Determine todayNum for club_connect on 2026-12-25
    const probeEnv = createEnv({ pathname: '/', nowIso: preMidnightIso });
    const todayNum = probeEnv.sandbox.FootyUI.getGamePuzzleNum('club_connect');
    assert.ok(todayNum > 1, 'Expected valid todayNum for club_connect');

    const permalinkPath = `/games/club_connect_p${todayNum}.html`;
    const env = createEnv({
      pathname: permalinkPath,
      includePermalink: true,
      consentAccepted: true,
      nowIso: preMidnightIso,
    });
    const { FootyUI } = env.sandbox;

    // Boot same-day permalink at 23:59 UTC
    let launchedCfg = null;
    FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { club: 'Arsenal' },
        embeddedPuzzleNum: todayNum,
        embeddedPuzzleId: todayNum,
        embeddedIsBackInTime: false,
        embeddedDayOffset: 0,
        todayPuzzleNum: todayNum,
      },
      (cfg) => {
        launchedCfg = cfg;
      }
    );
    assert.strictEqual(launchedCfg.isBackInTime, false);

    // Emit game_start at 23:59 UTC
    env.fetchCalls.length = 0;
    env.beaconCalls.length = 0;
    FootyUI.trackEvent('game_start', { game_id: 'club_connect' });
    FootyUI.flushAnalyticsBatch();
    const startMeta = FootyUI.getActiveGameMetadata();
    assert.strictEqual(
      startMeta.isBackInTime,
      false,
      'game_start metadata at 23:59 UTC must report isBackInTime: false'
    );

    // Cross UTC midnight to 00:01 UTC next day!
    env.FakeDate.setNow(postMidnightIso);

    // Storage recordResult with isBackInTime=true must STILL resolve to daily mode (latched false)
    const storage = new FootyUI.FootyStorage('club_connect');
    const stats = storage.recordResult(todayNum, true, 5, 5, true, 'win');
    assert.strictEqual(
      stats.played,
      1,
      'Same-day permalink finishing after UTC midnight must credit daily played'
    );
    assert.strictEqual(
      stats.streak,
      1,
      'Same-day permalink finishing after UTC midnight must credit daily streak'
    );
    const rawSaved = JSON.parse(env.sandbox.localStorage.getItem('footy_v2_club_connect'));
    assert.ok(rawSaved.history[String(todayNum)], 'Result must be saved under live daily key');
    assert.strictEqual(
      rawSaved.history[`bit_${todayNum}`],
      undefined,
      'Result must NOT be saved under bit_ key'
    );

    // Emit game_end at 00:01 UTC -> must STILL report isBackInTime: false
    const endMeta = FootyUI.getActiveGameMetadata();
    assert.strictEqual(
      endMeta.isBackInTime,
      false,
      'game_end metadata at 00:01 UTC must keep latched isBackInTime: false'
    );
    FootyUI.trackEvent('game_end', { game_id: 'club_connect', won: true, score: 5, maxScore: 5 });
    FootyUI.flushAnalyticsBatch();

    const dispatched = [
      ...env.fetchCalls.flatMap((c) => (c.body?.events ? c.body.events : c.body ? [c.body] : [])),
      ...env.beaconCalls.flatMap((c) =>
        c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []
      ),
    ];
    const startEv = dispatched.find((e) => e.eventName === 'game_start');
    const endEv = dispatched.find((e) => e.eventName === 'game_end');
    assert.ok(startEv && endEv, 'Both game_start and game_end must be dispatched');
    assert.strictEqual(
      startEv.isBackInTime,
      false,
      'Dispatched game_start must have isBackInTime: false'
    );
    assert.strictEqual(
      endEv.isBackInTime,
      false,
      'Dispatched game_end must have isBackInTime: false'
    );

    // Pathname change must reset/bypass the previous pathname's latch so tests never leak state
    env.sandbox.location.pathname = '/games/club_connect_d1.html';
    assert.strictEqual(
      FootyUI.getActiveGameMetadata().isBackInTime,
      true,
      'Changing window.location.pathname must not leak prior latched bootIsBackInTime'
    );

    // 4b. First getActiveGameMetadata() call latches isBackInTime across UTC midnight even without bootGamePermalink
    const envMeta = createEnv({
      pathname: permalinkPath,
      consentAccepted: true,
      nowIso: preMidnightIso,
    });
    assert.strictEqual(envMeta.sandbox.FootyUI.getActiveGameMetadata().isBackInTime, false);
    envMeta.FakeDate.setNow(postMidnightIso);
    assert.strictEqual(
      envMeta.sandbox.FootyUI.getActiveGameMetadata().isBackInTime,
      false,
      'Latched bootIsBackInTime from first getActiveGameMetadata call must survive UTC midnight'
    );

    console.log(
      '  ✓ 4. Same-day permalink crossing 00:00 UTC latches isBackInTime: false across game_start, storage, and game_end, and resets on pathname change'
    );
  }

  // 5. Resume-first priority ranks in_progress ahead of unplayed and renders RESUME/REANUDAR
  {
    for (const [lang, pathname, expectedResumePrefix] of [
      ['en', '/', 'RESUME:'],
      ['es', '/es/', 'REANUDAR:'],
    ]) {
      const stripEl = createDomElement('DIV', 'fa-daily-progress-strip');
      const gridEl = createDomElement('DIV', 'games-grid');
      const modalEl = createDomElement('DIV', 'result-modal');
      const modalCard = createDomElement('DIV', 'modal-card');
      modalCard.className = 'fa-modal-card';
      modalEl.appendChild(modalCard);
      const titleEl = createDomElement('H2', 'modal-title');
      modalCard.appendChild(titleEl);

      const env = createEnv({
        pathname,
        includeLobby: true,
        elements: {
          'fa-daily-progress-strip': stripEl,
          'games-grid': gridEl,
          'result-modal': modalEl,
          'modal-card': modalCard,
          'modal-title': titleEl,
        },
      });
      const { FootyUI, FootyLobby } = env.sandbox;

      // Mark club_connect as in_progress while unplayed games remain -> in_progress must outrank unplayed (resume-first)
      const ccNum = FootyUI.getGamePuzzleNum('club_connect');
      new FootyUI.FootyStorage('club_connect').saveInProgress(ccNum, { step: 1 }, false);

      const snapMixed = FootyUI.FootyDailyProgress.getSnapshot({ context: 'hub', lang });
      assert.strictEqual(
        snapMixed.nextGame.status,
        'in_progress',
        `${lang}: in_progress club_connect must rank ahead of unplayed games`
      );
      assert.strictEqual(snapMixed.nextGame.id, 'club_connect');
      assert.strictEqual(snapMixed.nextGame.recReason, 'resume');
      assert.strictEqual(snapMixed.nextCandidates.length, 3);
      assert.strictEqual(snapMixed.nextCandidates[0].id, snapMixed.nextGame.id);

      FootyLobby.loadGames({ lang });
      assert.ok(
        stripEl.innerHTML.includes(expectedResumePrefix) &&
          stripEl.innerHTML.includes('data-cta-mode="resume"'),
        `${lang}: lobby CTA must display ${expectedResumePrefix} with data-cta-mode="resume" when in_progress exists, got ${stripEl.innerHTML}`
      );

      // Now complete all other daily games so only in_progress club_connect remains
      const todayIso = new env.FakeDate().toISOString().slice(0, 10);
      FootyUI.GAMES_REGISTRY.forEach((g) => {
        if (g.id !== 'club_connect') {
          const pNum = FootyUI.getGamePuzzleNum(g.id);
          new FootyUI.FootyStorage(g.id).recordResult(pNum, true, 5, 5, false, 'win', {
            puzzleDate: todayIso,
          });
        }
      });

      const snapResume = FootyUI.FootyDailyProgress.getSnapshot({ context: 'hub', lang });
      assert.strictEqual(
        snapResume.nextGame.id,
        'club_connect',
        `${lang}: in_progress club_connect must become nextGame when zero unplayed remain`
      );
      assert.strictEqual(snapResume.nextGame.status, 'in_progress');

      // Lobby strip CTA uses localized resume_next_game copy + data-cta-mode="resume"
      FootyLobby.loadGames({ lang });
      assert.ok(
        stripEl.innerHTML.includes(expectedResumePrefix) &&
          stripEl.innerHTML.includes('data-cta-mode="resume"'),
        `${lang}: lobby CTA must display ${expectedResumePrefix} with data-cta-mode="resume", got ${stripEl.innerHTML}`
      );

      // End-game modal CTA uses localized resume_next_game copy + data-cta-mode="resume"
      const modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      modal.show({
        gameId: 'player_chain',
        won: true,
        score: 4,
        maxScore: 4,
        isRestore: true,
      });
      const ctaWrap = modalCard.querySelector('#fa-modal-next-game-wrap');
      assert.ok(
        ctaWrap &&
          ctaWrap.innerHTML.includes(expectedResumePrefix) &&
          ctaWrap.innerHTML.includes('data-cta-mode="resume"'),
        `${lang}: modal CTA must display ${expectedResumePrefix} with data-cta-mode="resume"`
      );
    }
    console.log(
      '  ✓ 5. NEXT_PRIORITY prioritizes unplayed ahead of in_progress and falls back to EN & ES RESUME/REANUDAR when zero unplayed remain'
    );
  }

  // 6. computeArchiveProgress routes solved 7-day archive cards to _p{puzzleNum - 8}.html when puzzleNum > 8, else _d1.html
  {
    const grid = createDomElement('DIV', 'games-grid');
    const env = createEnv({
      pathname: '/',
      includeLobby: true,
      elements: { 'games-grid': grid },
    });
    const { FootyUI, FootyLobby } = env.sandbox;

    const ttNum = FootyUI.getGamePuzzleNum('top_transfers');
    assert.ok(ttNum > 8, 'top_transfers puzzleNum should exceed 8');
    const ttStorage = new FootyUI.FootyStorage('top_transfers');
    for (let d = 1; d <= 7; d++) {
      ttStorage.recordResult(ttNum - d, true, 10, 10, true, 'win');
    }

    // Override a low-numbered game (puzzleNum <= 8) with all archive days solved
    const origGetNum = FootyUI.getGamePuzzleNum;
    FootyUI.getGamePuzzleNum = (g) =>
      g === 'more_or_less' || g?.id === 'more_or_less' ? 6 : origGetNum(g);
    const molStorage = new FootyUI.FootyStorage('more_or_less');
    for (let d = 1; d <= 5; d++) {
      molStorage.recordResult(6 - d, true, 5, 5, true, 'win');
    }

    FootyLobby.loadGames({ lang: 'en' });
    FootyUI.getGamePuzzleNum = origGetNum;

    const ttTotal = ttNum - FootyUI.getMinArchivePuzzleNum(ttNum);
    const ttCard = grid.children.find((c) => c.getAttribute('data-game-id') === 'top_transfers');
    assert.ok(
      ttCard &&
        ttCard.innerHTML.includes(`>7/${ttTotal}<`) &&
        ttCard.innerHTML.includes(`href="games/top_transfers_p${ttNum - 8}.html"`),
      `Solved 7/${ttTotal} archive card with puzzleNum=${ttNum} must route to _p${ttNum - 8}.html`
    );

    const molCard = grid.children.find((c) => c.getAttribute('data-game-id') === 'more_or_less');
    assert.ok(
      molCard &&
        molCard.innerHTML.includes('>5/5<') &&
        molCard.innerHTML.includes('href="games/more_or_less_d1.html"') &&
        !molCard.innerHTML.includes('_p0.html') &&
        !molCard.innerHTML.includes('_p-'),
      'Solved archive card with puzzleNum <= 8 must keep _d1.html fallback without _p0 or negative URLs'
    );
    console.log(
      '  ✓ 6. computeArchiveProgress routes solved 7-day cards to _p{N-8}.html when N>8 and keeps _d1.html when N<=8'
    );
  }

  // 7. player_chain #reopen-modal-btn invokes modal.show({ ..., isRestore: true }) via shared payload builder
  {
    const playerChainSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'player_chain.js'),
      'utf8'
    );
    const reopenIdx = playerChainSrc.indexOf("getElementById('reopen-modal-btn')");
    assert.ok(reopenIdx > 0, 'player_chain.js must wire #reopen-modal-btn');
    const reopenBlock = playerChainSrc.slice(reopenIdx, reopenIdx + 1200);
    assert.ok(
      reopenBlock.includes('modal.show(') &&
        reopenBlock.includes('buildResultModalPayload(') &&
        reopenBlock.includes('isRestore: true'),
      '#reopen-modal-btn must call modal.show(buildResultModalPayload({ isRestore: true, ... }))'
    );
    assert.strictEqual(
      reopenBlock.includes('FootyDialog.open'),
      false,
      '#reopen-modal-btn must not bypass modal.show() by directly opening FootyDialog'
    );
    console.log(
      '  ✓ 7. player_chain #reopen-modal-btn refreshes result modal via modal.show({ ..., isRestore: true })'
    );
  }

  // 8. initDayNavigation bridges _d7.html to _p{curNum - 1}.html when curNum > 1 and disables at curNum === 1
  {
    for (const [lang, prefix] of [
      ['en', '/games/'],
      ['es', '/es/games/'],
    ]) {
      const backBtn = createDomElement('A', 'nav-back-btn');
      const frontBtn = createDomElement('A', 'nav-front-btn');
      const env = createEnv({
        pathname: `${prefix}top_transfers_d7.html`,
        includePermalink: true,
        elements: { 'nav-back-btn': backBtn, 'nav-front-btn': frontBtn },
      });
      const { FootyUI } = env.sandbox;
      const storage = new FootyUI.FootyStorage('top_transfers');
      storage.recordResult(19, true, 10, 10, true, 'win');

      const navActive = FootyUI.initDayNavigation({
        gameId: 'top_transfers',
        dayOffset: 7,
        maxBackDays: 7,
        puzzleNum: 20,
        todayPuzzleNum: 27,
        pathname: `${prefix}top_transfers_d7.html`,
        storage,
      });
      assert.strictEqual(navActive.mode, 'offset');
      assert.strictEqual(
        navActive.backHref,
        'top_transfers_p19.html',
        `${lang}: _d7 with puzzleNum=20 must bridge backHref to _p19.html`
      );
      assert.strictEqual(navActive.frontHref, 'top_transfers_d6.html');
      assert.strictEqual(navActive.backStatus, 'won');
      assert.strictEqual(backBtn.getAttribute('href'), 'top_transfers_p19.html');
      assert.strictEqual(backBtn.getAttribute('aria-disabled'), null);
      assert.strictEqual(backBtn.classList.contains('opacity-30'), false);

      // Boundary: puzzleNum === 1 on _d7.html keeps #nav-back-btn disabled
      const navP1 = FootyUI.initDayNavigation({
        gameId: 'more_or_less',
        dayOffset: 7,
        maxBackDays: 7,
        puzzleNum: 1,
        todayPuzzleNum: 8,
        pathname: `${prefix}more_or_less_d7.html`,
      });
      assert.strictEqual(
        navP1.backHref,
        null,
        `${lang}: _d7 with puzzleNum=1 must keep backHref null`
      );
      assert.strictEqual(backBtn.getAttribute('aria-disabled'), 'true');
      assert.strictEqual(backBtn.classList.contains('opacity-30'), true);
    }
    console.log(
      '  ✓ 8. initDayNavigation bridges _d7.html to _p{curNum - 1}.html when curNum > 1 and disables at curNum === 1'
    );
  }

  // 9. buildBackInTimeLinks computes sliding pill window around curNum on deep archive pages (curNum <= todayNum - maxDays)
  {
    const probeEnv = createEnv({ pathname: '/games/top_transfers.html' });
    const todayNum = probeEnv.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
    assert.ok(todayNum > 20, 'Expected top_transfers todayNum > 20');
    const deepNum = todayNum - 8;

    for (const [lang, prefix, expectedToday] of [
      ['en', '/games/', "Today's Puzzle"],
      ['es', '/es/games/', 'Puzzle de Hoy'],
    ]) {
      const env = createEnv({ pathname: `${prefix}top_transfers_p${deepNum}.html` });
      const { FootyUI } = env.sandbox;
      const storage = new FootyUI.FootyStorage('top_transfers');
      storage.recordResult(deepNum + 1, true, 10, 10, true, 'win');
      storage.recordResult(deepNum - 1, false, 6, 10, true, 'partial');
      storage.recordResult(deepNum - 2, false, 1, 10, true, 'loss');
      storage.saveInProgress(deepNum - 3, { step: 1 }, true);

      const links = FootyUI.buildBackInTimeLinks('top_transfers', 7, storage, deepNum);
      assert.strictEqual(links[0].isToday, true, `${lang}: Today pill must be first`);
      assert.strictEqual(links[0].label, expectedToday);
      assert.strictEqual(links[0].href, 'top_transfers.html');

      const archiveNums = Array.from(links.slice(1), (l) => l.puzzleNum);
      assert.deepStrictEqual(
        archiveNums,
        [deepNum + 2, deepNum + 1, deepNum - 1, deepNum - 2, deepNum - 3, deepNum - 4, deepNum - 5],
        `${lang}: sliding window around deepNum=${deepNum} must include 2 newer and 5 older puzzles excluding curNum`
      );
      const byNum = Object.fromEntries(links.slice(1).map((l) => [l.puzzleNum, l]));
      assert.strictEqual(byNum[deepNum + 1].status, 'won');
      assert.strictEqual(byNum[deepNum - 1].status, 'partial');
      assert.strictEqual(byNum[deepNum - 2].status, 'loss');
      assert.strictEqual(byNum[deepNum - 3].status, 'in_progress');
      assert.strictEqual(byNum[deepNum - 4].status, 'unplayed');
      assert.strictEqual(byNum[deepNum - 1].daysAgo, todayNum - (deepNum - 1));

      // Near 90-day archive floor on mature game: curNum = minArchiveNum + 1 -> newer [+3, +2], older [minArchiveNum]
      const minArchiveNum = FootyUI.getMinArchivePuzzleNum(todayNum);
      if (minArchiveNum > 1) {
        const envNearFloor = createEnv({
          pathname: `${prefix}top_transfers_p${minArchiveNum + 1}.html`,
        });
        const nearFloorLinks = envNearFloor.sandbox.FootyUI.buildBackInTimeLinks(
          'top_transfers',
          7,
          null,
          minArchiveNum + 1
        );
        assert.deepStrictEqual(
          Array.from(nearFloorLinks.slice(1), (l) => l.puzzleNum),
          [minArchiveNum + 3, minArchiveNum + 2, minArchiveNum],
          `${lang}: curNum=${minArchiveNum + 1} must stop at minArchiveNum=${minArchiveNum}`
        );

        const envAtFloor = createEnv({
          pathname: `${prefix}top_transfers_p${minArchiveNum}.html`,
        });
        const atFloorLinks = envAtFloor.sandbox.FootyUI.buildBackInTimeLinks(
          'top_transfers',
          7,
          null,
          minArchiveNum
        );
        assert.deepStrictEqual(
          Array.from(atFloorLinks.slice(1), (l) => l.puzzleNum),
          [minArchiveNum + 2, minArchiveNum + 1],
          `${lang}: curNum=${minArchiveNum} must emit newer pills only without pruned puzzles`
        );
      }

      // Near puzzle #1 on a game younger than 90 days (minArchiveNum === 1)
      const youngEnvNear1 = createEnv({ pathname: `${prefix}more_or_less_p2.html` });
      const youngToday = youngEnvNear1.sandbox.FootyUI.getGamePuzzleNum('more_or_less');
      if (youngEnvNear1.sandbox.FootyUI.getMinArchivePuzzleNum(youngToday) === 1) {
        const near1Links = youngEnvNear1.sandbox.FootyUI.buildBackInTimeLinks(
          'more_or_less',
          7,
          null,
          2
        );
        assert.deepStrictEqual(
          Array.from(near1Links.slice(1), (l) => l.puzzleNum),
          [4, 3, 1],
          `${lang}: curNum=2 must emit [4, 3, 1] without puzzle 0`
        );

        const youngEnvP1 = createEnv({ pathname: `${prefix}more_or_less_p1.html` });
        const p1Links = youngEnvP1.sandbox.FootyUI.buildBackInTimeLinks('more_or_less', 7, null, 1);
        assert.deepStrictEqual(
          Array.from(p1Links.slice(1), (l) => l.puzzleNum),
          [3, 2],
          `${lang}: curNum=1 must emit [3, 2] without puzzle 0`
        );
      }
    }
    console.log(
      '  ✓ 9. buildBackInTimeLinks renders sliding window around curNum on deep archive pages with accurate status badges'
    );
  }

  // 10. Post-sweep archive modal CTA promotes next unplayed older puzzle, keeps Back to Hub secondary, emits archive_replay_click, and falls back when exhausted
  {
    const todayStr = new Date().toISOString().slice(0, 10);
    const seedAllDailySweep = (FootyUI) => {
      for (const g of FootyUI.GAMES_REGISTRY) {
        if (g.status === 'coming_soon') continue;
        const n = FootyUI.getGamePuzzleNum(g.id) || 10;
        const st = new FootyUI.FootyStorage(g.id);
        st.recordResult(n, true, 5, 5, false, 'win', { puzzleDate: todayStr });
      }
    };

    for (const [lang, prefix, expectedCtaPrefix, expectedHubLabel] of [
      ['en', '/games/', 'PLAY NEXT ARCHIVE: PUZZLE #', 'BACK TO HUB'],
      ['es', '/es/games/', 'SIGUIENTE ARCHIVO: PUZZLE #', 'IR AL INICIO'],
    ]) {
      const modalEl = createDomElement('DIV', 'result-modal');
      const modalCard = createDomElement('DIV', 'modal-card');
      const titleEl = createDomElement('H3', 'modal-title');
      const ctaWrap = createDomElement('DIV', 'fa-modal-next-game-wrap');
      const archiveCtaEl = createDomElement('A', 'fa-modal-next-archive-cta');
      const hubCtaEl = createDomElement('A', 'fa-modal-all-done-cta');
      ctaWrap.querySelector = (sel) => {
        if (
          sel === '#fa-modal-next-archive-cta' &&
          ctaWrap.innerHTML.includes('fa-modal-next-archive-cta')
        ) {
          return archiveCtaEl;
        }
        if (
          sel === '#fa-modal-all-done-cta' &&
          ctaWrap.innerHTML.includes('fa-modal-all-done-cta')
        ) {
          return hubCtaEl;
        }
        return null;
      };
      modalCard.classList.add('modal-card');
      modalCard.appendChild(titleEl);
      modalCard.appendChild(ctaWrap);
      modalEl.appendChild(modalCard);
      modalEl.firstElementChild = modalCard;

      const env = createEnv({
        pathname: `${prefix}top_transfers_p10.html`,
        consentAccepted: true,
        elements: {
          'result-modal': modalEl,
          'modal-title': titleEl,
          'fa-modal-next-game-wrap': ctaWrap,
        },
      });
      const { FootyUI } = env.sandbox;
      seedAllDailySweep(FootyUI);
      const ttToday = FootyUI.getGamePuzzleNum('top_transfers');
      const ttMinArchive = FootyUI.getMinArchivePuzzleNum(ttToday);
      const startNum = Math.min(ttToday - 3, ttMinArchive + 9);
      env.sandbox.location.pathname = `${prefix}top_transfers_p${startNum}.html`;
      const ttStorage = new FootyUI.FootyStorage('top_transfers');
      // Mark startNum - 1 already played in archive so scanner skips to startNum - 2
      ttStorage.recordResult(startNum - 1, true, 10, 10, true, 'win');

      const modal = new FootyUI.FootyModal({ modalId: 'result-modal', titleId: 'modal-title' });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: startNum,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });

      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-next-archive-cta"') &&
          ctaWrap.innerHTML.includes(`href="top_transfers_p${startNum - 2}.html"`) &&
          ctaWrap.innerHTML.includes(`${expectedCtaPrefix}${startNum - 2}`),
        `${lang}: post-sweep archive modal must promote next unplayed puzzle #${startNum - 2}`
      );
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-all-done-cta"') &&
          ctaWrap.innerHTML.includes('fa-modal-all-done-cta--secondary') &&
          ctaWrap.innerHTML.includes(expectedHubLabel),
        `${lang}: post-sweep archive modal must keep secondary Back to Hub link`
      );

      // Clicking archive primary CTA emits archive_replay_click with surface: end_modal_cta
      env.beaconCalls.length = 0;
      archiveCtaEl.dispatchEvent('click');
      const events = env.beaconCalls.flatMap((c) =>
        c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []
      );
      const replayEv = events.find((e) => e.eventName === 'archive_replay_click');
      assert.ok(replayEv, `${lang}: clicking archive primary CTA must emit archive_replay_click`);
      assert.strictEqual(replayEv.gameId, 'top_transfers');
      assert.strictEqual(replayEv.days_ago, ttToday - (startNum - 2));
      assert.strictEqual(replayEv.extraDetails, 'surface: end_modal_cta');

      // curNum === minArchiveNum wraps bi-directionally to newest unplayed newer archive puzzle (ttToday - 1) and never links below minArchiveNum
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: ttMinArchive,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      const expectedWrapNum = ttToday - 1;
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-next-archive-cta"') &&
          ctaWrap.innerHTML.includes(`href="top_transfers_p${expectedWrapNum}.html"`) &&
          ctaWrap.innerHTML.includes(`${expectedCtaPrefix}${expectedWrapNum}`),
        `${lang}: curNum=${ttMinArchive} must wrap bi-directionally to newest unplayed archive puzzle #${expectedWrapNum}`
      );
      assert.strictEqual(
        ctaWrap.innerHTML.includes('_p0.html'),
        false,
        `${lang}: modal must never link to puzzle 0`
      );
      assert.strictEqual(
        ctaWrap.innerHTML.includes(`_p${ttToday}.html`),
        false,
        `${lang}: modal must never link to today's puzzle #${ttToday}`
      );

      // Older retained puzzles minArchiveNum..startNum-1 played while newer puzzles remain unplayed -> wraps to ttToday - 1
      for (let p = ttMinArchive; p <= startNum - 2; p++) {
        ttStorage.recordResult(p, true, 10, 10, true, 'win');
      }
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: startNum,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      assert.ok(
        ctaWrap.innerHTML.includes('id="fa-modal-next-archive-cta"') &&
          ctaWrap.innerHTML.includes(`href="top_transfers_p${expectedWrapNum}.html"`) &&
          ctaWrap.innerHTML.includes(`${expectedCtaPrefix}${expectedWrapNum}`),
        `${lang}: exhausted older puzzles must wrap to newest unplayed archive puzzle #${expectedWrapNum}`
      );

      // All archive puzzles 1..ttToday-1 played (mix of archive=true and daily=false) -> falls back cleanly to daily_all_done_cta
      for (let p = 10; p < ttToday; p++) {
        ttStorage.recordResult(p, true, 10, 10, p % 2 === 0, 'win');
      }
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 10,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      assert.strictEqual(
        ctaWrap.innerHTML.includes('fa-modal-next-archive-cta'),
        false,
        `${lang}: all archive puzzles 1..today-1 played must fall back to daily_all_done_cta`
      );
      assert.ok(ctaWrap.innerHTML.includes('id="fa-modal-all-done-cta"'));
    }

    // 10b. Post-sweep archive post-game bar (#fa-template-next-game-cta & #fa-inline-next-game-cta) chains archive_next in EN/ES/PT
    for (const [lang, prefix, expectedCtaPrefix] of [
      ['en', '/games/', 'PLAY NEXT ARCHIVE: PUZZLE #'],
      ['es', '/es/games/', 'SIGUIENTE ARCHIVO: PUZZLE #'],
      ['pt', '/pt/games/', 'PRÓXIMO ARQUIVO: DESAFIO #'],
    ]) {
      // Variant A: template reopen button (#fa-template-next-game-cta)
      const modalEl = createDomElement('DIV', 'result-modal');
      const modalCard = createDomElement('DIV', 'modal-card');
      const titleEl = createDomElement('H3', 'modal-title');
      const ctaWrap = createDomElement('DIV', 'fa-modal-next-game-wrap');
      const reopenParent = createDomElement('DIV', 'reopen-parent');
      const reopenBtn = createDomElement('BUTTON', 'reopen-modal-btn');
      reopenParent.appendChild(reopenBtn);
      modalCard.classList.add('modal-card');
      modalCard.appendChild(titleEl);
      modalCard.appendChild(ctaWrap);
      modalEl.appendChild(modalCard);
      modalEl.firstElementChild = modalCard;

      const env = createEnv({
        pathname: `${prefix}top_transfers_p1.html`,
        consentAccepted: true,
        elements: {
          'result-modal': modalEl,
          'modal-title': titleEl,
          'fa-modal-next-game-wrap': ctaWrap,
          'reopen-modal-btn': reopenBtn,
        },
      });
      const { FootyUI } = env.sandbox;
      seedAllDailySweep(FootyUI);
      const ttToday = FootyUI.getGamePuzzleNum('top_transfers');
      const ttStorage = new FootyUI.FootyStorage('top_transfers');
      ttStorage.recordResult(1, true, 10, 10, true, 'win');
      const expectedNext = ttToday - 1;

      const modal = new FootyUI.FootyModal({ modalId: 'result-modal', titleId: 'modal-title' });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 1,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });

      const templateCta = reopenParent.querySelector('#fa-template-next-game-cta');
      assert.ok(templateCta, `${lang}: #fa-template-next-game-cta must render on archive page`);
      assert.strictEqual(
        templateCta.href,
        `top_transfers_p${expectedNext}.html`,
        `${lang}: #fa-template-next-game-cta must wrap to newest unplayed archive puzzle #${expectedNext}`
      );
      assert.ok(
        templateCta.innerHTML.includes(`${expectedCtaPrefix}${expectedNext}`) &&
          templateCta.innerHTML.includes('M5 12h14m-7-7 7 7-7 7'),
        `${lang}: #fa-template-next-game-cta must show localized archive label and forward arrow icon`
      );
      env.beaconCalls.length = 0;
      templateCta.dispatchEvent('click');
      const templateEv = env.beaconCalls
        .flatMap((c) => (c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []))
        .find((e) => e.eventName === 'archive_replay_click');
      assert.ok(
        templateEv,
        `${lang}: clicking #fa-template-next-game-cta must emit archive_replay_click`
      );
      assert.strictEqual(templateEv.gameId, 'top_transfers');
      assert.strictEqual(templateEv.days_ago, ttToday - expectedNext);

      // Variant B: inline summary card (#fa-inline-next-game-cta)
      const inlineSummary = createDomElement('DIV', 'inline-summary-card');
      const inlineShareBtn = createDomElement('BUTTON', 'inline-share-btn');
      inlineSummary.appendChild(inlineShareBtn);
      const inlineModalEl = createDomElement('DIV', 'result-modal');
      const inlineCard = createDomElement('DIV', 'modal-card');
      const inlineTitle = createDomElement('H3', 'modal-title');
      const inlineCtaWrap = createDomElement('DIV', 'fa-modal-next-game-wrap');
      inlineCard.classList.add('modal-card');
      inlineCard.appendChild(inlineTitle);
      inlineCard.appendChild(inlineCtaWrap);
      inlineModalEl.appendChild(inlineCard);
      inlineModalEl.firstElementChild = inlineCard;

      const inlineEnv = createEnv({
        pathname: `${prefix}top_transfers_p1.html`,
        consentAccepted: true,
        elements: {
          'result-modal': inlineModalEl,
          'modal-title': inlineTitle,
          'fa-modal-next-game-wrap': inlineCtaWrap,
          'inline-summary-card': inlineSummary,
          'inline-share-btn': inlineShareBtn,
        },
      });
      seedAllDailySweep(inlineEnv.sandbox.FootyUI);
      const inlineStorage = new inlineEnv.sandbox.FootyUI.FootyStorage('top_transfers');
      inlineStorage.recordResult(1, true, 10, 10, true, 'win');
      const inlineModal = new inlineEnv.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      inlineModal.show({
        gameId: 'top_transfers',
        puzzleNum: 1,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      const inlineCta = inlineSummary.querySelector('#fa-inline-next-game-cta');
      assert.ok(inlineCta, `${lang}: #fa-inline-next-game-cta must render on archive page`);
      assert.strictEqual(inlineCta.href, `top_transfers_p${expectedNext}.html`);
      inlineEnv.beaconCalls.length = 0;
      inlineCta.dispatchEvent('click');
      const inlineEv = inlineEnv.beaconCalls
        .flatMap((c) => (c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []))
        .find((e) => e.eventName === 'archive_replay_click');
      assert.ok(
        inlineEv,
        `${lang}: clicking #fa-inline-next-game-cta must emit archive_replay_click`
      );
      assert.strictEqual(inlineEv.days_ago, ttToday - expectedNext);

      // Exhaust all archive puzzles -> post-game bar falls back cleanly to BACK TO HUB (daily_all_done)
      for (let p = 1; p < ttToday; p++) {
        ttStorage.recordResult(p, true, 10, 10, true, 'win');
      }
      templateCta.remove();
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 1,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      const hubTemplateCta = reopenParent.querySelector('#fa-template-next-game-cta');
      assert.ok(
        hubTemplateCta && hubTemplateCta.getAttribute('data-cta-mode') === 'all_done',
        `${lang}: exhausted archive puzzles must fall back to daily_all_done in post-game bar`
      );
    }

    // 10c. Daily mode (!isBackInTimeModal) sweep renders scorecard share CTAs + secondary Play Archive CTA in EN/ES/PT, and omits Play Archive when all archive puzzles are completed
    for (const [lang, prefix, expectedPlayArchiveLabel] of [
      ['en', '/games/', 'Play Archive'],
      ['es', '/es/games/', 'Jugar Archivo'],
      ['pt', '/pt/games/', 'Jogar Arquivo'],
    ]) {
      const dailyModalEl = createDomElement('DIV', 'result-modal');
      const dailyCard = createDomElement('DIV', 'modal-card');
      const dailyTitle = createDomElement('H3', 'modal-title');
      const dailyCtaWrap = createDomElement('DIV', 'fa-modal-next-game-wrap');
      const sweepArchiveCtaEl = createDomElement('A', 'fa-modal-sweep-archive-cta');
      dailyCtaWrap.querySelector = (sel) => {
        if (
          sel === '#fa-modal-sweep-archive-cta' &&
          dailyCtaWrap.innerHTML.includes('fa-modal-sweep-archive-cta')
        ) {
          return sweepArchiveCtaEl;
        }
        return null;
      };
      dailyCard.classList.add('modal-card');
      dailyCard.appendChild(dailyTitle);
      dailyCard.appendChild(dailyCtaWrap);
      dailyModalEl.appendChild(dailyCard);
      dailyModalEl.firstElementChild = dailyCard;
      const dailyEnv = createEnv({
        pathname: `${prefix}top_transfers.html`,
        consentAccepted: true,
        elements: {
          'result-modal': dailyModalEl,
          'modal-title': dailyTitle,
          'fa-modal-next-game-wrap': dailyCtaWrap,
        },
      });
      seedAllDailySweep(dailyEnv.sandbox.FootyUI);
      const ttToday = dailyEnv.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
      const dailyModal = new dailyEnv.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      dailyModal.show({
        gameId: 'top_transfers',
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: false,
        isRestore: true,
      });
      assert.ok(
        dailyCtaWrap.innerHTML.includes('fa-modal-share-scorecard-btn') &&
          dailyCtaWrap.innerHTML.includes('fa-modal-share-scorecard-image-btn'),
        `${lang}: Daily-mode 12/12 sweep must preserve scorecard share & image primary CTAs`
      );
      assert.strictEqual(
        dailyCtaWrap.innerHTML.includes('fa-modal-next-archive-cta'),
        false,
        `${lang}: Daily-mode sweep must not render archive primary CTA`
      );
      assert.ok(
        dailyCtaWrap.innerHTML.includes('id="fa-modal-sweep-archive-cta"') &&
          dailyCtaWrap.innerHTML.includes(`href="top_transfers_p${ttToday - 1}.html"`) &&
          dailyCtaWrap.innerHTML.includes(expectedPlayArchiveLabel) &&
          dailyCtaWrap.innerHTML.includes('id="fa-modal-all-done-cta"'),
        `${lang}: Daily-mode 12/12 sweep must render secondary Play Archive CTA alongside BACK TO HUB`
      );
      dailyEnv.beaconCalls.length = 0;
      sweepArchiveCtaEl.dispatchEvent('click');
      const sweepArchiveEv = dailyEnv.beaconCalls
        .flatMap((c) => (c.parsed?.events ? c.parsed.events : c.parsed ? [c.parsed] : []))
        .find((e) => e.eventName === 'archive_replay_click');
      assert.ok(
        sweepArchiveEv && sweepArchiveEv.days_ago === 1,
        `${lang}: clicking secondary Play Archive CTA must emit archive_replay_click`
      );

      // Zero unplayed archive puzzles -> omit secondary Play Archive CTA and keep BACK TO HUB
      const dailyStorage = new dailyEnv.sandbox.FootyUI.FootyStorage('top_transfers');
      for (let p = 1; p < ttToday; p++) {
        dailyStorage.recordResult(p, true, 10, 10, true, 'win');
      }
      dailyModal.show({
        gameId: 'top_transfers',
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: false,
        isRestore: true,
      });
      assert.strictEqual(
        dailyCtaWrap.innerHTML.includes('fa-modal-sweep-archive-cta'),
        false,
        `${lang}: Daily-mode sweep with zero unplayed archive puzzles must omit Play Archive CTA`
      );
      assert.ok(
        dailyCtaWrap.innerHTML.includes('id="fa-modal-all-done-cta"'),
        `${lang}: Daily-mode sweep with zero unplayed archive puzzles must keep BACK TO HUB`
      );
    }
    console.log(
      '  ✓ 10. Unified archive chaining: bi-directional wrap-around, archive post-game bar CTA, and daily sweep secondary Play Archive CTA'
    );
  }

  console.log('\n✅ All unified archive progress & session latch tests passed!');
}

run();
