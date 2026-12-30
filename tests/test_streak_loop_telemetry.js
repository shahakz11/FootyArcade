'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_LOBBY_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
const GAS_JS = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');

function shiftUtc(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function createHarness(opts = {}) {
  const {
    pathname = '/games/top_transfers.html',
    lang = 'en',
    consent = 'granted',
    initialLocal = {},
    initialSession = {},
    loadLobby = false,
  } = opts;

  const localStore = new Map(
    Object.entries(initialLocal).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])
  );
  if (consent !== null && !localStore.has('playmaker_cookie_consent')) {
    localStore.set('playmaker_cookie_consent', consent);
  }
  const sessionStore = new Map(
    Object.entries(initialSession).map(([k, v]) => [
      k,
      typeof v === 'string' ? v : JSON.stringify(v),
    ])
  );

  const elementsById = new Map();
  const fetchCalls = [];
  const beaconCalls = [];
  const gtagCalls = [];

  function parseHtmlAttributes(attrText) {
    const attrs = new Map();
    const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let m;
    while ((m = re.exec(attrText))) {
      attrs.set(m[1], m[2] !== undefined ? m[2] : '');
    }
    return attrs;
  }

  function createEl(tag, id) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    let _innerHTML = '';
    let _textContent = '';
    let _id = '';

    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      children: [],
      parentNode: null,
      parentElement: null,
      style: { setProperty() {}, removeProperty() {} },
      value: '',
      checked: false,
      disabled: false,
      files: [],
      get id() {
        return _id;
      },
      set id(val) {
        if (_id && elementsById.get(_id) === el) elementsById.delete(_id);
        _id = String(val || '');
        if (_id) elementsById.set(_id, el);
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
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = v;
        if (k === 'class') el.className = v;
      },
      getAttribute(k) {
        if (k === 'id') return el.id || null;
        if (k === 'class') return el.className || null;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        if (!child) return child;
        child.parentNode = el;
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!child) return child;
        child.parentNode = el;
        child.parentElement = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        if (child) {
          child.parentNode = null;
          child.parentElement = null;
        }
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
        if (_id && elementsById.get(_id) === el) elementsById.delete(_id);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const type = typeof ev === 'string' ? ev : ev?.type;
        const eventObj = typeof ev === 'object' && ev ? ev : { type, target: el };
        if (!eventObj.target) eventObj.target = el;
        if (!eventObj.preventDefault) eventObj.preventDefault = () => {};
        let cur = el;
        while (cur) {
          const curListeners = cur._listeners?.get(type) || [];
          for (const fn of curListeners.slice()) fn(eventObj);
          cur = type === 'click' ? cur.parentNode : null;
        }
        return true;
      },
      _listeners: listeners,
      click() {
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {} });
      },
      focus() {
        document.activeElement = el;
      },
      select() {},
      get textContent() {
        return _textContent;
      },
      set textContent(v) {
        _textContent = String(v ?? '');
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(html) {
        _innerHTML = String(html ?? '');
        el.children = [];
        const tagRe =
          /<(div|span|button|a|input|textarea|form|p|h2|section|footer|strong)\b([^>]*)>/gi;
        let container = el;
        let m;
        while ((m = tagRe.exec(_innerHTML))) {
          const tagName = m[1];
          const parsed = parseHtmlAttributes(m[2] || '');
          const childId = parsed.get('id');
          const cls = parsed.get('class') || '';
          const isLobbyCard =
            tagName.toLowerCase() === 'section' &&
            cls.split(/\s+/).includes('fa-stats-card--lobby');
          if (childId || isLobbyCard) {
            const child = createEl(tagName, childId || '');
            for (const [k, v] of parsed.entries()) {
              if (k !== 'id') child.setAttribute(k, v);
            }
            if (isLobbyCard) {
              el.appendChild(child);
              container = child;
            } else {
              container.appendChild(child);
            }
          }
        }
      },
      querySelector(sel) {
        if (!sel) return null;
        if (sel.startsWith('#')) {
          const targetId = sel.slice(1);
          const found = elementsById.get(targetId);
          if (!found) return null;
          return found;
        }
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          const walk = (node) => {
            for (const c of node.children || []) {
              if (c.classList?.contains(cls)) return c;
              const nested = walk(c);
              if (nested) return nested;
            }
            return null;
          };
          return walk(el);
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (
            sel === 'a[data-lobby-cta-game]' &&
            cur.tagName === 'A' &&
            cur.getAttribute('data-lobby-cta-game') !== null
          ) {
            return cur;
          }
          if (
            sel === 'button[data-lobby-game-id]' &&
            cur.tagName === 'BUTTON' &&
            cur.getAttribute('data-lobby-game-id') !== null
          ) {
            return cur;
          }
          cur = cur.parentNode;
        }
        return null;
      },
    };
    if (id) el.id = id;
    return el;
  }

  const head = createEl('head', 'head');
  const body = createEl('body', 'body');
  const header = createEl('header', 'site-header');
  body.appendChild(header);

  const modal = createEl('div', 'result-modal');
  modal.className = 'hidden';
  const modalCard = createEl('div', 'result-modal-card');
  modalCard.className = 'fa-modal-card';
  const statsBox = createEl('div', 'modal-stats-box');
  modalCard.appendChild(createEl('h2', 'modal-title'));
  modalCard.appendChild(createEl('p', 'modal-message'));
  modalCard.appendChild(createEl('span', 'modal-score'));
  modalCard.appendChild(createEl('span', 'modal-streak'));
  modalCard.appendChild(statsBox);
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const document = {
    readyState: 'complete',
    referrer: '',
    documentElement: {
      lang,
      style: { setProperty() {} },
      setAttribute() {},
      getAttribute: () => null,
      classList: { add() {}, remove() {}, contains: () => false },
    },
    head,
    body,
    activeElement: null,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (tag) => createEl(tag),
    querySelector: (sel) => {
      if (sel === 'header') return header;
      if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const localStorage = {
    getItem(k) {
      return localStore.has(k) ? localStore.get(k) : null;
    },
    setItem(k, v) {
      localStore.set(k, String(v));
    },
    removeItem(k) {
      localStore.delete(k);
    },
    clear() {
      localStore.clear();
    },
    get length() {
      return localStore.size;
    },
    key(i) {
      return Array.from(localStore.keys())[i] ?? null;
    },
  };

  const sessionStorage = {
    getItem(k) {
      return sessionStore.has(k) ? sessionStore.get(k) : null;
    },
    setItem(k, v) {
      sessionStore.set(k, String(v));
    },
    removeItem(k) {
      sessionStore.delete(k);
    },
    clear() {
      sessionStore.clear();
    },
    get length() {
      return sessionStore.size;
    },
    key(i) {
      return Array.from(sessionStore.keys())[i] ?? null;
    },
  };

  const windowObj = {
    location: {
      href: `https://playmaker.best${pathname}`,
      origin: 'https://playmaker.best',
      pathname,
      search: '',
      hash: '',
      hostname: 'playmaker.best',
    },
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      onLine: true,
      clipboard: { writeText: () => Promise.resolve() },
      sendBeacon: (url, data) => {
        const bodyObj = typeof data === 'string' ? JSON.parse(data) : null;
        beaconCalls.push({ url, body: bodyObj });
        return true;
      },
    },
    innerWidth: 1280,
    document,
    localStorage,
    sessionStorage,
    gtag: (...args) => gtagCalls.push(args),
    fetch: (url, init) => {
      const bodyObj = init?.body ? JSON.parse(init.body) : null;
      fetchCalls.push({ url, body: bodyObj });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (cb) => cb(),
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    URL,
    Blob,
    Intl,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    WeakMap,
    RegExp,
    Error,
    Number,
    String,
    Boolean,
    Promise,
    console,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    TextEncoder,
    TextDecoder,
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext(windowObj);
  vm.runInContext(FOOTY_UI_JS, ctx);
  if (loadLobby) {
    vm.runInContext(FOOTY_LOBBY_JS, ctx);
  }

  function flushEvents() {
    windowObj.FootyUI.flushAnalyticsBatch?.();
    const events = [];
    for (const call of [...fetchCalls, ...beaconCalls]) {
      if (!call.body) continue;
      if (call.body.type === 'analytics_batch' && Array.isArray(call.body.events)) {
        events.push(...call.body.events);
      } else if (call.body.type === 'event') {
        events.push(call.body);
      }
    }
    return events;
  }

  function clearEvents() {
    windowObj.FootyUI.flushAnalyticsBatch?.();
    fetchCalls.length = 0;
    beaconCalls.length = 0;
    gtagCalls.length = 0;
  }

  return {
    window: windowObj,
    document,
    ctx,
    localStore,
    sessionStore,
    fetchCalls,
    beaconCalls,
    gtagCalls,
    FootyUI: windowObj.FootyUI,
    FootyLobby: windowObj.FootyLobby,
    createEl,
    flushEvents,
    clearEvents,
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

async function run() {
  console.log('Running streak-loop accuracy & telemetry unit tests...');

  const today = new Date().toISOString().slice(0, 10);
  const d1 = shiftUtc(today, -1);
  const d2 = shiftUtc(today, -2);
  const d3 = shiftUtc(today, -3);
  const d4 = shiftUtc(today, -4);

  // Test 1: computeArcadeStreakFromRecords supports optional frozenDates and repairedDates
  await test('computeArcadeStreakFromRecords respects optional frozenDates and repairedDates', async () => {
    const { computeArcadeStreakFromRecords } = await import(
      pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'lazy-utils.js')).href
    );
    const records = [
      {
        lastPlayedDate: today,
        history: {
          10: { date: d3 },
          11: { date: d2 },
          13: { date: today },
        },
      },
    ];
    assert.strictEqual(computeArcadeStreakFromRecords(records, today), 1);
    assert.strictEqual(computeArcadeStreakFromRecords(records, today, { frozenDates: [d1] }), 3);
    assert.strictEqual(computeArcadeStreakFromRecords(records, today, { repairedDates: [d1] }), 4);
  });

  // Test 2: game_end.arcade_streak matches protected UI streak on auto-frozen gap
  await test('game_end.arcade_streak matches protected UI streak after auto-freeze', () => {
    const h = createHarness({
      pathname: '/games/top_transfers.html',
      initialLocal: {
        footy_v2_top_transfers: {
          played: 4,
          won: 4,
          streak: 4,
          bestStreak: 4,
          lastPlayedDate: d2,
          lastPuzzleNum: 10,
          history: {
            7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          },
        },
        footy_v2_arcade_streak: {
          version: 1,
          current: 4,
          best: 4,
          freezes: 1,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
    });

    const storage = new h.FootyUI.FootyStorage('top_transfers');
    const rec = storage.recordResult(12, true, 5, 5, false, 'win', { puzzleDate: today });
    assert.strictEqual(rec.arcadeStreakUpdate.freezeUsed, true);
    assert.strictEqual(rec.arcadeStreakUpdate.current, 5);
    assert.strictEqual(rec.arcadeStreakUpdate.freezeEarned, true);

    const modal = new h.FootyUI.FootyModal({ gameId: 'top_transfers' });
    modal.show({ won: true, outcome: 'win', score: 5, maxScore: 5, streak: rec.streak });

    const events = h.flushEvents();
    const gameEnd = events.find((e) => e.eventName === 'game_end');
    assert.ok(gameEnd, 'Expected game_end event');
    assert.strictEqual(
      gameEnd.arcade_streak,
      5,
      'game_end.arcade_streak must equal the protected streak (5) after auto-freeze'
    );

    const freezeUsedEvents = events.filter((e) => e.eventName === 'streak_freeze_used');
    assert.strictEqual(freezeUsedEvents.length, 1);
    assert.strictEqual(freezeUsedEvents[0].arcade_streak, 5);
    assert.strictEqual(freezeUsedEvents[0].streak_freezes_remaining, 1);
    assert.strictEqual(freezeUsedEvents[0].date_key, d1);
    assert.strictEqual(freezeUsedEvents[0].trigger_source, 'daily_play');

    const freezeEarnedEvents = events.filter((e) => e.eventName === 'streak_freeze_earned');
    assert.strictEqual(freezeEarnedEvents.length, 1);
    assert.strictEqual(freezeEarnedEvents[0].arcade_streak, 5);
    assert.strictEqual(freezeEarnedEvents[0].streak_freezes_remaining, 1);
    assert.strictEqual(freezeEarnedEvents[0].date_key, today);
    assert.strictEqual(freezeEarnedEvents[0].trigger_source, 'daily_play');

    // Idempotency: second daily play on same UTC day must NOT emit duplicate freeze events
    h.clearEvents();
    const storage2 = new h.FootyUI.FootyStorage('club_connect');
    storage2.recordResult(20, true, 5, 5, false, 'win', { puzzleDate: today });
    const afterSecondPlay = h.flushEvents();
    assert.strictEqual(
      afterSecondPlay.filter((e) => e.eventName === 'streak_freeze_used').length,
      0
    );
    assert.strictEqual(
      afterSecondPlay.filter((e) => e.eventName === 'streak_freeze_earned').length,
      0
    );
  });

  // Test 3: game_end.arcade_streak matches protected UI streak on yesterday _d1.html archive repair & idempotency
  await test('game_end.arcade_streak and streak_repaired fire accurately on _d1.html archive repair', () => {
    const h = createHarness({
      pathname: '/games/top_transfers_d1.html',
      initialLocal: {
        footy_v2_top_transfers: {
          played: 4,
          won: 4,
          streak: 4,
          bestStreak: 4,
          lastPlayedDate: d2,
          lastPuzzleNum: 10,
          history: {
            7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          },
        },
        footy_v2_arcade_streak: {
          version: 1,
          current: 4,
          best: 4,
          freezes: 0,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
    });

    const storage = new h.FootyUI.FootyStorage('top_transfers');
    const rec = storage.recordResult(11, true, 5, 5, true, 'win', { puzzleDate: d1 });
    assert.strictEqual(rec.arcadeStreakUpdate.repaired, true);
    assert.strictEqual(rec.arcadeStreakUpdate.current, 4);

    const modal = new h.FootyUI.FootyModal({ gameId: 'top_transfers' });
    modal.show({ won: true, outcome: 'win', score: 5, maxScore: 5, streak: rec.streak });

    const events = h.flushEvents();
    const gameEnd = events.find((e) => e.eventName === 'game_end');
    assert.ok(gameEnd, 'Expected game_end event');
    assert.strictEqual(
      gameEnd.arcade_streak,
      4,
      'game_end.arcade_streak must match protected repaired streak (4)'
    );

    const repairedEvents = events.filter((e) => e.eventName === 'streak_repaired');
    assert.strictEqual(repairedEvents.length, 1);
    assert.strictEqual(repairedEvents[0].arcade_streak, 4);
    assert.strictEqual(repairedEvents[0].streak_freezes_remaining, 0);
    assert.strictEqual(repairedEvents[0].date_key, d1);
    assert.strictEqual(repairedEvents[0].trigger_source, 'yesterday_archive');

    // Idempotency: completing a second _d1 puzzle today does NOT re-emit streak_repaired
    h.clearEvents();
    const storage2 = new h.FootyUI.FootyStorage('club_connect');
    storage2.recordResult(19, true, 5, 5, true, 'win', { puzzleDate: d1 });
    const afterSecondRepair = h.flushEvents();
    assert.strictEqual(
      afterSecondRepair.filter((e) => e.eventName === 'streak_repaired').length,
      0
    );
  });

  // Test 4: Consent gating blocks streak transition events when analytics consent is denied
  await test('streak transition events respect analytics consent gating', () => {
    const h = createHarness({
      pathname: '/games/top_transfers.html',
      consent: 'denied',
      initialLocal: {
        footy_v2_arcade_streak: {
          version: 1,
          current: 4,
          best: 4,
          freezes: 1,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
    });
    const storage = new h.FootyUI.FootyStorage('top_transfers');
    storage.recordResult(12, true, 5, 5, false, 'win', { puzzleDate: today });
    const events = h.flushEvents();
    assert.strictEqual(events.length, 0, 'No analytics events should fire when consent is denied');
  });

  // Test 5: Lobby streak-risk banner view deduplication, dismiss, and reminder CTA -> settings_modal_open
  await test('lobby streak-risk banner deduplicates views, tracks dismiss, and normalizes reminder CTA entry_source', () => {
    const h = createHarness({
      pathname: '/index.html',
      loadLobby: true,
      initialLocal: {
        footy_v2_top_transfers: {
          played: 3,
          won: 3,
          streak: 3,
          bestStreak: 3,
          lastPlayedDate: d1,
          lastPuzzleNum: 10,
          history: {
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
            10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
          },
        },
        footy_v2_arcade_streak: {
          version: 1,
          current: 3,
          best: 3,
          freezes: 1,
          lastPlayedDate: d1,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
    });

    const container = h.createEl('div', 'lobby-wrap');
    const strip = h.createEl('div', 'fa-daily-progress-strip');
    container.appendChild(strip);
    h.document.body.appendChild(container);

    // Render twice — streak_risk_banner_view must fire only once per UTC day per surface
    h.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
    h.FootyLobby.renderDailyProgressStrip({ lang: 'en' });

    let events = h.flushEvents();
    const viewEvents = events.filter((e) => e.eventName === 'streak_risk_banner_view');
    assert.strictEqual(viewEvents.length, 1, 'Expected exactly 1 lobby banner view per session');
    assert.strictEqual(viewEvents[0].surface, 'lobby');
    assert.strictEqual(viewEvents[0].reason, 'at_risk');
    assert.strictEqual(viewEvents[0].arcade_streak, 3);
    assert.strictEqual(viewEvents[0].streak_freezes_remaining, 1);
    assert.strictEqual(viewEvents[0].date_key, today);

    // Clicking #fa-streak-risk-play-btn emits streak_risk_banner_click via beacon without duplicate listeners after re-render
    h.clearEvents();
    const playBtn = h.document.getElementById('fa-streak-risk-play-btn');
    assert.ok(playBtn, 'Expected #fa-streak-risk-play-btn');
    playBtn.click();
    assert.strictEqual(
      h.beaconCalls.length,
      1,
      'Clicking #fa-streak-risk-play-btn must flush immediately via navigator.sendBeacon'
    );
    events = h.flushEvents();
    const playClicks = events.filter((e) => e.eventName === 'streak_risk_banner_click');
    assert.strictEqual(playClicks.length, 1, 'Expected exactly 1 lobby risk play CTA click');
    assert.strictEqual(playClicks[0].surface, 'lobby');
    assert.strictEqual(playClicks[0].from_game, 'lobby');
    assert.ok(playClicks[0].to_game, 'Expected non-empty to_game on lobby risk play CTA');
    assert.strictEqual(playClicks[0].reason, 'at_risk');
    assert.strictEqual(playClicks[0].arcade_streak, 3);
    assert.strictEqual(playClicks[0].streak_freezes_remaining, 1);
    assert.strictEqual(playClicks[0].date_key, today);

    // Clicking #fa-streak-risk-remind-btn emits reminder_cta_click and settings_modal_open with lobby_streak_risk_banner
    h.clearEvents();
    const remindBtn = h.document.getElementById('fa-streak-risk-remind-btn');
    assert.ok(remindBtn, 'Expected #fa-streak-risk-remind-btn');
    remindBtn.click();
    events = h.flushEvents();

    const reminderClick = events.find((e) => e.eventName === 'reminder_cta_click');
    assert.ok(reminderClick, 'Expected reminder_cta_click event');
    assert.strictEqual(reminderClick.entry_source, 'lobby_streak_risk_banner');

    const settingsOpen = events.find((e) => e.eventName === 'settings_modal_open');
    assert.ok(settingsOpen, 'Expected settings_modal_open event');
    assert.strictEqual(settingsOpen.entry_source, 'lobby_streak_risk_banner');

    // Clicking dismiss emits streak_risk_banner_dismiss with reason: at_risk
    h.clearEvents();
    const dismissBtn = h.document.getElementById('fa-streak-risk-dismiss-btn');
    assert.ok(dismissBtn, 'Expected #fa-streak-risk-dismiss-btn');
    dismissBtn.click();
    events = h.flushEvents();
    const dismissEv = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
    assert.ok(dismissEv, 'Expected streak_risk_banner_dismiss event');
    assert.strictEqual(dismissEv.surface, 'lobby');
    assert.strictEqual(dismissEv.reason, 'at_risk');
    assert.strictEqual(dismissEv.arcade_streak, 3);
    assert.strictEqual(dismissEv.streak_freezes_remaining, 1);
  });

  // Test 6: Stats modal streak-risk banner view deduplication, play CTA, reminder CTA, and dismiss
  await test('stats modal streak-risk banner deduplicates views and tracks play CTA, reminder CTA, and dismiss', () => {
    const h = createHarness({
      pathname: '/index.html',
      initialLocal: {
        footy_v2_top_transfers: {
          played: 3,
          won: 3,
          streak: 3,
          bestStreak: 3,
          lastPlayedDate: d1,
          lastPuzzleNum: 10,
          history: {
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
            10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
          },
        },
        footy_v2_arcade_streak: {
          version: 1,
          current: 3,
          best: 3,
          freezes: 2,
          lastPlayedDate: d1,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
    });

    h.FootyUI.openStatsModal('lobby');
    h.FootyUI.openStatsModal('lobby');

    let events = h.flushEvents();
    const viewEvents = events.filter((e) => e.eventName === 'streak_risk_banner_view');
    assert.strictEqual(viewEvents.length, 1, 'Expected 1 stats_modal banner view per session');
    assert.strictEqual(viewEvents[0].surface, 'stats_modal');
    assert.strictEqual(viewEvents[0].reason, 'at_risk');
    assert.strictEqual(viewEvents[0].arcade_streak, 3);
    assert.strictEqual(viewEvents[0].streak_freezes_remaining, 2);

    // Clicking #stats-streak-risk-play-btn bubbles to .fa-stats-card--lobby and emits stats_modal_game_click via beacon
    h.clearEvents();
    const statsPlayBtn = h.document.getElementById('stats-streak-risk-play-btn');
    assert.ok(statsPlayBtn, 'Expected #stats-streak-risk-play-btn');
    assert.strictEqual(statsPlayBtn.getAttribute('data-banner-variant'), 'at_risk');
    statsPlayBtn.click();
    assert.strictEqual(
      h.beaconCalls.length,
      1,
      'Clicking #stats-streak-risk-play-btn must flush immediately via navigator.sendBeacon'
    );
    events = h.flushEvents();
    const playClicks = events.filter((e) => e.eventName === 'stats_modal_game_click');
    assert.strictEqual(playClicks.length, 1, 'Expected 1 stats_modal_game_click for risk play CTA');
    assert.strictEqual(playClicks[0].from_game, 'lobby');
    assert.strictEqual(playClicks[0].to_game, statsPlayBtn.getAttribute('data-lobby-cta-game'));
    assert.strictEqual(playClicks[0].extraDetails, 'surface: streak_risk_banner');
    assert.strictEqual(playClicks[0].reason, 'at_risk');
    const playGtag = h.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'stats_modal_game_click'
    );
    assert.strictEqual(playGtag?.[2]?.transport_type, 'beacon');

    // Clicking #stats-streak-risk-remind-btn emits reminder_cta_click BEFORE settings_modal_open
    h.clearEvents();
    const statsRemindBtn = h.document.getElementById('stats-streak-risk-remind-btn');
    assert.ok(statsRemindBtn, 'Expected #stats-streak-risk-remind-btn');
    statsRemindBtn.click();
    events = h.flushEvents();
    const remindIdx = events.findIndex((e) => e.eventName === 'reminder_cta_click');
    const settingsIdx = events.findIndex((e) => e.eventName === 'settings_modal_open');
    assert.ok(remindIdx >= 0, 'Expected reminder_cta_click from stats modal reminder button');
    assert.ok(settingsIdx >= 0, 'Expected settings_modal_open after stats modal reminder click');
    assert.ok(remindIdx < settingsIdx, 'reminder_cta_click must fire before settings_modal_open');
    assert.strictEqual(events[remindIdx].from_game, 'lobby');
    assert.strictEqual(events[remindIdx].daily_completed, 0);
    assert.strictEqual(events[remindIdx].entry_source, 'stats_streak_risk_banner');
    assert.strictEqual(events[settingsIdx].entry_source, 'stats_streak_risk_banner');

    // Re-open stats modal and click dismiss -> emits streak_risk_banner_dismiss with reason: at_risk
    h.FootyUI.openStatsModal('lobby');
    h.clearEvents();
    const dismissBtn = h.document.getElementById('stats-streak-risk-dismiss-btn');
    assert.ok(dismissBtn, 'Expected #stats-streak-risk-dismiss-btn');
    dismissBtn.click();
    events = h.flushEvents();
    const dismissEv = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
    assert.ok(dismissEv, 'Expected streak_risk_banner_dismiss from stats_modal');
    assert.strictEqual(dismissEv.surface, 'stats_modal');
    assert.strictEqual(dismissEv.reason, 'at_risk');
    assert.strictEqual(dismissEv.arcade_streak, 3);
    assert.strictEqual(dismissEv.streak_freezes_remaining, 2);
  });

  // Test 6b: All comeback banner variants (repair_available, freeze_ready, frozen_grace) across lobby and stats modal
  await test('lobby and stats modal emit variant-level reason on view, dismiss, and comeback CTA clicks for all comeback states', () => {
    const variantCases = [
      {
        variant: 'repair_available',
        expectedAction: 'repair',
        expectedStreak: 3,
        expectedFreezes: 0,
        arcadeStreak: {
          version: 1,
          current: 3,
          best: 3,
          freezes: 0,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
      {
        variant: 'freeze_ready',
        expectedAction: 'play_today',
        expectedStreak: 3,
        expectedFreezes: 1,
        arcadeStreak: {
          version: 1,
          current: 3,
          best: 3,
          freezes: 1,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [],
          repairedDates: [],
        },
      },
      {
        variant: 'frozen_grace',
        expectedAction: 'play_today',
        expectedStreak: 3,
        expectedFreezes: 1,
        arcadeStreak: {
          version: 1,
          current: 3,
          best: 3,
          freezes: 1,
          lastPlayedDate: d2,
          lastEarnedAtStreak: 0,
          frozenDates: [d1],
          repairedDates: [],
        },
      },
    ];

    for (const tc of variantCases) {
      const initialLocal = {
        footy_v2_top_transfers: {
          played: 3,
          won: 3,
          streak: 3,
          bestStreak: 3,
          lastPlayedDate: d2,
          lastPuzzleNum: 10,
          history: {
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: shiftUtc(today, -4) },
            9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          },
        },
        footy_v2_arcade_streak: tc.arcadeStreak,
      };

      // 1. Lobby comeback banner
      const hLobby = createHarness({ pathname: '/index.html', loadLobby: true, initialLocal });
      const container = hLobby.createEl('div', 'lobby-wrap');
      const strip = hLobby.createEl('div', 'fa-daily-progress-strip');
      container.appendChild(strip);
      hLobby.document.body.appendChild(container);

      hLobby.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
      hLobby.FootyLobby.renderDailyProgressStrip({ lang: 'en' });

      let events = hLobby.flushEvents();
      const lobbyViews = events.filter((e) => e.eventName === 'streak_risk_banner_view');
      assert.strictEqual(lobbyViews.length, 1, `${tc.variant}: expected 1 lobby view event`);
      assert.strictEqual(lobbyViews[0].surface, 'lobby');
      assert.strictEqual(lobbyViews[0].reason, tc.variant);
      assert.strictEqual(lobbyViews[0].arcade_streak, tc.expectedStreak);
      assert.strictEqual(lobbyViews[0].streak_freezes_remaining, tc.expectedFreezes);

      hLobby.clearEvents();
      const lobbyCta = hLobby.document.getElementById('fa-streak-comeback-cta');
      assert.ok(lobbyCta, `${tc.variant}: expected #fa-streak-comeback-cta`);
      assert.strictEqual(lobbyCta.getAttribute('data-comeback-action'), tc.expectedAction);
      lobbyCta.click();
      assert.strictEqual(
        hLobby.beaconCalls.length,
        1,
        `${tc.variant}: lobby comeback CTA must send via navigator.sendBeacon`
      );
      events = hLobby.flushEvents();
      const lobbyClicks = events.filter((e) => e.eventName === 'streak_risk_banner_click');
      assert.strictEqual(lobbyClicks.length, 1, `${tc.variant}: expected 1 lobby comeback click`);
      assert.strictEqual(lobbyClicks[0].surface, 'lobby');
      assert.strictEqual(lobbyClicks[0].from_game, 'lobby');
      assert.ok(lobbyClicks[0].to_game, `${tc.variant}: expected non-empty to_game on lobby CTA`);
      assert.strictEqual(lobbyClicks[0].reason, tc.variant);
      assert.strictEqual(lobbyClicks[0].arcade_streak, tc.expectedStreak);
      assert.strictEqual(lobbyClicks[0].streak_freezes_remaining, tc.expectedFreezes);
      assert.strictEqual(lobbyClicks[0].date_key, today);
      assert.strictEqual(lobbyClicks[0].extraDetails, `comeback_action: ${tc.expectedAction}`);

      hLobby.clearEvents();
      hLobby.document.getElementById('fa-streak-risk-dismiss-btn').click();
      events = hLobby.flushEvents();
      const lobbyDismiss = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
      assert.ok(lobbyDismiss, `${tc.variant}: expected lobby dismiss event`);
      assert.strictEqual(lobbyDismiss.surface, 'lobby');
      assert.strictEqual(lobbyDismiss.reason, tc.variant);

      // 2. Stats modal comeback banner
      const hStats = createHarness({ pathname: '/index.html', initialLocal });
      hStats.FootyUI.openStatsModal('lobby');
      events = hStats.flushEvents();
      const statsViews = events.filter((e) => e.eventName === 'streak_risk_banner_view');
      assert.strictEqual(statsViews.length, 1, `${tc.variant}: expected 1 stats_modal view event`);
      assert.strictEqual(statsViews[0].surface, 'stats_modal');
      assert.strictEqual(statsViews[0].reason, tc.variant);
      assert.strictEqual(statsViews[0].arcade_streak, tc.expectedStreak);
      assert.strictEqual(statsViews[0].streak_freezes_remaining, tc.expectedFreezes);

      hStats.clearEvents();
      const statsCta = hStats.document.getElementById('stats-streak-comeback-cta');
      assert.ok(statsCta, `${tc.variant}: expected #stats-streak-comeback-cta`);
      assert.strictEqual(statsCta.getAttribute('data-lobby-cta-surface'), 'streak_comeback_banner');
      assert.strictEqual(statsCta.getAttribute('data-banner-variant'), tc.variant);
      assert.strictEqual(statsCta.getAttribute('data-comeback-action'), tc.expectedAction);
      statsCta.click();
      assert.strictEqual(
        hStats.beaconCalls.length,
        1,
        `${tc.variant}: stats comeback CTA must send via navigator.sendBeacon`
      );
      events = hStats.flushEvents();
      const statsClicks = events.filter((e) => e.eventName === 'stats_modal_game_click');
      assert.strictEqual(statsClicks.length, 1, `${tc.variant}: expected 1 stats comeback click`);
      assert.strictEqual(statsClicks[0].from_game, 'lobby');
      assert.strictEqual(statsClicks[0].to_game, statsCta.getAttribute('data-lobby-cta-game'));
      assert.strictEqual(statsClicks[0].extraDetails, 'surface: streak_comeback_banner');
      assert.strictEqual(statsClicks[0].reason, tc.variant);

      hStats.clearEvents();
      hStats.document.getElementById('stats-streak-risk-dismiss-btn').click();
      events = hStats.flushEvents();
      const statsDismiss = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
      assert.ok(statsDismiss, `${tc.variant}: expected stats_modal dismiss event`);
      assert.strictEqual(statsDismiss.surface, 'stats_modal');
      assert.strictEqual(statsDismiss.reason, tc.variant);
    }
  });

  // Test 6c: Denied consent suppresses all banner view, click, reminder, and dismiss events
  await test('denied consent suppresses all lobby and stats modal streak banner telemetry', () => {
    const initialLocal = {
      footy_v2_top_transfers: {
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: d1,
        lastPuzzleNum: 10,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 3,
        best: 3,
        freezes: 1,
        lastPlayedDate: d1,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    };

    const h = createHarness({
      pathname: '/index.html',
      loadLobby: true,
      consent: 'denied',
      initialLocal,
    });
    const container = h.createEl('div', 'lobby-wrap');
    const strip = h.createEl('div', 'fa-daily-progress-strip');
    container.appendChild(strip);
    h.document.body.appendChild(container);

    h.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
    h.document.getElementById('fa-streak-risk-play-btn')?.click();
    h.FootyUI.openStatsModal('lobby');
    h.document.getElementById('stats-streak-risk-play-btn')?.click();
    h.document.getElementById('stats-streak-risk-remind-btn')?.click();
    h.FootyUI.openStatsModal('lobby');
    h.document.getElementById('stats-streak-risk-dismiss-btn')?.click();

    const events = h.flushEvents();
    assert.strictEqual(events.length, 0, 'Denied consent must emit zero streak banner events');
    assert.strictEqual(h.beaconCalls.length, 0, 'Denied consent must send zero beacons');
  });

  // Test 7: Backup export errors, empty/invalid restores, FileReader errors, and backup_source attribution
  await test('backup handlers track backup_source and categorized error reasons without leaking payloads', () => {
    const h = createHarness({
      pathname: '/index.html',
      initialLocal: {
        footy_v2_top_transfers: { played: 2, won: 2, streak: 2, bestStreak: 2, history: {} },
      },
    });

    h.FootyUI.openSettingsModal();
    h.clearEvents();

    const inputEl = h.document.getElementById('fa-backup-code-input');
    const restoreBtn = h.document.getElementById('fa-backup-restore-btn');
    const copyBtn = h.document.getElementById('fa-backup-copy-btn');
    const exportBtn = h.document.getElementById('fa-backup-export-btn');
    const fileInput = h.document.getElementById('fa-backup-file-input');

    // 7a. Empty restore from code
    inputEl.value = '   ';
    restoreBtn.click();
    let events = h.flushEvents();
    let errEv = events.find((e) => e.eventName === 'backup_restore_error');
    assert.ok(errEv, 'Expected backup_restore_error for empty input');
    assert.strictEqual(errEv.backup_source, 'code');
    assert.strictEqual(errEv.reason, 'empty_input');
    assert.strictEqual(errEv.method, 'merge');

    // 7b. Invalid payload restore from code (must NOT leak raw payload)
    h.clearEvents();
    const secretInvalid = 'SECRET_RAW_PAYLOAD_DO_NOT_LEAK_12345';
    inputEl.value = secretInvalid;
    restoreBtn.click();
    events = h.flushEvents();
    errEv = events.find((e) => e.eventName === 'backup_restore_error');
    assert.ok(errEv, 'Expected backup_restore_error for invalid payload');
    assert.strictEqual(errEv.backup_source, 'code');
    assert.strictEqual(errEv.reason, 'invalid_payload');
    assert.ok(
      !JSON.stringify(errEv).includes(secretInvalid),
      'Raw backup payload must never be logged'
    );

    // 7c. Valid restore from code
    h.clearEvents();
    const validPayload = JSON.stringify({
      v: 1,
      app: 'playmaker',
      exportedAt: new Date().toISOString(),
      keys: {
        footy_v2_top_transfers: { played: 3, won: 3, streak: 3, bestStreak: 3, history: {} },
      },
    });
    inputEl.value = validPayload;
    restoreBtn.click();
    events = h.flushEvents();
    let okEv = events.find((e) => e.eventName === 'backup_restore');
    assert.ok(okEv, 'Expected backup_restore for valid code');
    assert.strictEqual(okEv.backup_source, 'code');
    assert.strictEqual(okEv.method, 'merge');

    // 7d. Valid restore from file
    h.clearEvents();
    let activeReader = null;
    h.window.FileReader = function MockFileReader() {
      activeReader = this;
      this.readAsText = () => {
        this.result = validPayload;
        this.onload?.();
      };
    };
    fileInput.files = [{ name: 'my-private-backup-file.json' }];
    fileInput.dispatchEvent({ type: 'change', target: fileInput });
    events = h.flushEvents();
    okEv = events.find((e) => e.eventName === 'backup_restore');
    assert.ok(okEv, 'Expected backup_restore for valid file');
    assert.strictEqual(okEv.backup_source, 'file');
    assert.ok(
      !JSON.stringify(okEv).includes('my-private-backup-file.json'),
      'Filename must never be logged'
    );

    // 7e. FileReader error
    h.clearEvents();
    h.window.FileReader = function MockErrorFileReader() {
      activeReader = this;
      this.readAsText = () => {
        this.onerror?.();
      };
    };
    fileInput.files = [{ name: 'corrupt-secret-file.json' }];
    fileInput.dispatchEvent({ type: 'change', target: fileInput });
    assert.ok(activeReader);
    events = h.flushEvents();
    errEv = events.find((e) => e.eventName === 'backup_restore_error');
    assert.ok(errEv, 'Expected backup_restore_error for FileReader error');
    assert.strictEqual(errEv.backup_source, 'file');
    assert.strictEqual(errEv.reason, 'file_read_error');
    assert.ok(!JSON.stringify(errEv).includes('corrupt-secret-file.json'));

    // 7f. Export errors (code & json)
    h.clearEvents();
    const origBtoa = h.window.btoa;
    h.window.btoa = () => {
      throw new Error('forced btoa error');
    };
    copyBtn.click();
    h.window.btoa = origBtoa;
    events = h.flushEvents();
    const codeExportErr = events.find(
      (e) => e.eventName === 'backup_export_error' && e.method === 'code'
    );
    assert.ok(codeExportErr, 'Expected backup_export_error for code');
    assert.strictEqual(codeExportErr.reason, 'export_failed');

    h.clearEvents();
    const origBlob = h.window.Blob;
    h.window.Blob = function BrokenBlob() {
      throw new Error('forced blob error');
    };
    exportBtn.click();
    h.window.Blob = origBlob;
    events = h.flushEvents();
    const jsonExportErr = events.find(
      (e) => e.eventName === 'backup_export_error' && e.method === 'json'
    );
    assert.ok(jsonExportErr, 'Expected backup_export_error for json');
    assert.strictEqual(jsonExportErr.reason, 'export_failed');
  });

  // Test 8: GAS v17 header creation, migration, and Streak Freezes Remaining / Backup Source row mapping
  await test('google-apps-script.js maps Streak Freezes Remaining & Backup Source without colliding with URL Source', () => {
    const cacheMap = new Map();
    const gasCtx = vm.createContext({
      console,
      Date,
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
          put: (k, v) => cacheMap.set(k, String(v)),
        }),
      },
    });
    vm.runInContext(
      `${GAS_JS}\nthis.SHEET_HEADERS_CACHE_KEY_EVENTS = SHEET_HEADERS_CACHE_KEY_EVENTS; this.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow;`,
      gasCtx
    );

    assert.strictEqual(gasCtx.SHEET_HEADERS_CACHE_KEY_EVENTS, 'sheet_headers_v17_events');

    const emptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const headers = Array.from(gasCtx.ensureEventsHeaders(emptySheet));
    assert.ok(headers.includes('Streak Freezes Remaining'));
    assert.ok(headers.includes('Backup Source'));
    assert.ok(cacheMap.has('sheet_headers_v17_events'));

    const row = gasCtx.buildEventsRow(
      headers,
      {
        eventName: 'backup_restore',
        urlSource: 'tiktok',
        streak_freezes_remaining: 2,
        backup_source: 'file',
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(row[headers.indexOf('URL Source')], 'tiktok');
    assert.strictEqual(row[headers.indexOf('Streak Freezes Remaining')], 2);
    assert.strictEqual(row[headers.indexOf('Backup Source')], 'file');

    // Zero freezes must be preserved (not coerced to empty string)
    const zeroRow = gasCtx.buildEventsRow(
      headers,
      {
        eventName: 'streak_freeze_used',
        streak_freezes_remaining: 0,
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(zeroRow[headers.indexOf('Streak Freezes Remaining')], 0);
  });

  // Test 9: Day-2 habit nudge (1-day streak) emits reason: 'day1_nudge' across Lobby and Stats modal
  await test('lobby and stats modal emit reason: day1_nudge on view, play CTA click, and dismiss for 1-day streaks', () => {
    const initialLocal = {
      footy_v2_top_transfers: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: d1,
        lastPuzzleNum: 10,
        history: {
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 1,
        best: 1,
        freezes: 0,
        lastPlayedDate: d1,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    };

    // 1. Lobby surface
    const hLobby = createHarness({ pathname: '/index.html', loadLobby: true, initialLocal });
    const container = hLobby.createEl('div', 'lobby-wrap');
    const strip = hLobby.createEl('div', 'fa-daily-progress-strip');
    container.appendChild(strip);
    hLobby.document.body.appendChild(container);

    hLobby.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
    hLobby.FootyLobby.renderDailyProgressStrip({ lang: 'en' });

    let events = hLobby.flushEvents();
    const lobbyViews = events.filter((e) => e.eventName === 'streak_risk_banner_view');
    assert.strictEqual(lobbyViews.length, 1, 'Expected 1 lobby day1_nudge view per session');
    assert.strictEqual(lobbyViews[0].surface, 'lobby');
    assert.strictEqual(lobbyViews[0].reason, 'day1_nudge');
    assert.strictEqual(lobbyViews[0].arcade_streak, 1);

    hLobby.clearEvents();
    const lobbyPlayBtn = hLobby.document.getElementById('fa-streak-risk-play-btn');
    assert.ok(lobbyPlayBtn, 'Expected #fa-streak-risk-play-btn for 1-day streak');
    lobbyPlayBtn.click();
    events = hLobby.flushEvents();
    const lobbyClicks = events.filter((e) => e.eventName === 'streak_risk_banner_click');
    assert.strictEqual(lobbyClicks.length, 1);
    assert.strictEqual(lobbyClicks[0].surface, 'lobby');
    assert.strictEqual(lobbyClicks[0].reason, 'day1_nudge');
    assert.strictEqual(lobbyClicks[0].arcade_streak, 1);

    hLobby.clearEvents();
    hLobby.document.getElementById('fa-streak-risk-remind-btn').click();
    events = hLobby.flushEvents();
    assert.strictEqual(
      events.find((e) => e.eventName === 'reminder_cta_click')?.entry_source,
      'lobby_streak_risk_banner'
    );

    hLobby.clearEvents();
    hLobby.document.getElementById('fa-streak-risk-dismiss-btn').click();
    events = hLobby.flushEvents();
    const lobbyDismiss = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
    assert.ok(lobbyDismiss);
    assert.strictEqual(lobbyDismiss.surface, 'lobby');
    assert.strictEqual(lobbyDismiss.reason, 'day1_nudge');
    assert.strictEqual(lobbyDismiss.arcade_streak, 1);

    // 2. Stats modal surface
    const hStats = createHarness({ pathname: '/index.html', initialLocal });
    hStats.FootyUI.openStatsModal('lobby');
    events = hStats.flushEvents();
    const statsViews = events.filter((e) => e.eventName === 'streak_risk_banner_view');
    assert.strictEqual(statsViews.length, 1);
    assert.strictEqual(statsViews[0].surface, 'stats_modal');
    assert.strictEqual(statsViews[0].reason, 'day1_nudge');
    assert.strictEqual(statsViews[0].arcade_streak, 1);

    hStats.clearEvents();
    const statsPlayBtn = hStats.document.getElementById('stats-streak-risk-play-btn');
    assert.ok(statsPlayBtn);
    assert.strictEqual(statsPlayBtn.getAttribute('data-banner-variant'), 'day1_nudge');
    statsPlayBtn.click();
    events = hStats.flushEvents();
    const statsClicks = events.filter((e) => e.eventName === 'stats_modal_game_click');
    assert.strictEqual(statsClicks.length, 1);
    assert.strictEqual(statsClicks[0].reason, 'day1_nudge');
    assert.strictEqual(statsClicks[0].extraDetails, 'surface: streak_risk_banner');

    hStats.clearEvents();
    hStats.document.getElementById('stats-streak-risk-remind-btn').click();
    events = hStats.flushEvents();
    assert.strictEqual(
      events.find((e) => e.eventName === 'reminder_cta_click')?.entry_source,
      'stats_streak_risk_banner'
    );

    hStats.FootyUI.openStatsModal('lobby');
    hStats.clearEvents();
    hStats.document.getElementById('stats-streak-risk-dismiss-btn').click();
    events = hStats.flushEvents();
    const statsDismiss = events.find((e) => e.eventName === 'streak_risk_banner_dismiss');
    assert.ok(statsDismiss);
    assert.strictEqual(statsDismiss.surface, 'stats_modal');
    assert.strictEqual(statsDismiss.reason, 'day1_nudge');
    assert.strictEqual(statsDismiss.arcade_streak, 1);
  });

  // Test: end-modal streak repair strip emits structured reason='repair_available' on view & click and flushes click immediately via beacon
  await test('end-modal streak repair strip emits structured reason and flushes streak_repair_cta_click via beacon', () => {
    const initialLocal = {
      footy_v2_top_transfers: {
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: d2,
        lastPuzzleNum: 10,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 3,
        best: 3,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    };

    const h = createHarness({ pathname: '/games/top_transfers.html', initialLocal });
    h.clearEvents();

    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
      bestStreak: 3,
      message: 'Nice work!',
      track: false,
    });

    const events = h.flushEvents();
    const viewEvents = events.filter((e) => e.eventName === 'streak_risk_banner_view');
    assert.strictEqual(viewEvents.length, 1, 'Expected 1 end_modal streak_risk_banner_view');
    assert.strictEqual(viewEvents[0].surface, 'end_modal');
    assert.strictEqual(viewEvents[0].reason, 'repair_available');
    assert.strictEqual(viewEvents[0].extraDetails, 'comeback_status: repair_available');

    const viewGtag = h.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'streak_risk_banner_view'
    );
    assert.ok(viewGtag, 'Expected GA4 streak_risk_banner_view event');
    assert.strictEqual(viewGtag[2].surface, 'end_modal');
    assert.strictEqual(viewGtag[2].reason, 'repair_available');

    const repairCta = h.document.getElementById('modal-arcade-repair-cta');
    assert.ok(repairCta, 'Expected #modal-arcade-repair-cta in end modal');

    h.clearEvents();
    repairCta.click();

    // Must flush immediately via navigator.sendBeacon WITHOUT needing flushAnalyticsBatch()
    assert.strictEqual(
      h.beaconCalls.length,
      1,
      'streak_repair_cta_click must flush immediately via navigator.sendBeacon'
    );
    const beaconEvs =
      h.beaconCalls[0].body?.type === 'analytics_batch' &&
      Array.isArray(h.beaconCalls[0].body.events)
        ? h.beaconCalls[0].body.events
        : [h.beaconCalls[0].body];
    const clickEv = beaconEvs.find((e) => e && e.eventName === 'streak_repair_cta_click');
    assert.ok(clickEv, 'Expected streak_repair_cta_click in immediate beacon payload');
    assert.strictEqual(clickEv.surface, 'end_modal');
    assert.strictEqual(clickEv.reason, 'repair_available');
    assert.strictEqual(clickEv.extraDetails, 'comeback_status: repair_available');

    const clickGtag = h.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'streak_repair_cta_click'
    );
    assert.ok(clickGtag, 'Expected GA4 streak_repair_cta_click event');
    assert.strictEqual(clickGtag[2].surface, 'end_modal');
    assert.strictEqual(clickGtag[2].reason, 'repair_available');
    assert.strictEqual(
      clickGtag[2].transport_type,
      'beacon',
      'streak_repair_cta_click must set GA4 transport_type=beacon'
    );
  });

  console.log(`\nAll ${passed} streak-loop accuracy & telemetry tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
