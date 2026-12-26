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
      lang: pathname.startsWith('/es/') ? 'es' : 'en',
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

    FootyLobby.loadGames({ lang: 'en' });
    const ttCard = grid.children.find((c) => c.getAttribute('data-game-id') === 'top_transfers');
    assert.ok(ttCard, 'top_transfers lobby card must render');
    assert.ok(
      ttCard.innerHTML.includes('>3/7<'),
      `Expected 3/7 archive pill for 3 valid live completions (and 2 rejected stale/legacy), got: ${ttCard.innerHTML}`
    );
    assert.ok(
      ttCard.innerHTML.includes('href="games/top_transfers_d3.html"'),
      'Archive pill must link to first unplayed day offset (d3)'
    );

    // Adding a bit_ record on d=1 (already completed live) must NOT double count (still 3/7)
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
      ttCardDeduped.innerHTML.includes('>3/7<'),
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
      ttCardFallback.innerHTML.includes('>3/7<') &&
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

  console.log('\n✅ All unified archive progress & session latch tests passed!');
}

run();
