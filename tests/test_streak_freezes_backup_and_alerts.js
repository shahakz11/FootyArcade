'use strict';

/**
 * test_streak_freezes_backup_and_alerts.js
 * Unit tests verifying Playmaker's upgraded client-side streak loop:
 * 1. Automatic Streak Freezes (earn every 5 days, max 2, auto-consume on utcDayDiff === 2)
 * 2. Yesterday (_d1) Back-in-Time streak repair before 00:00 UTC (and rejection of _d2+ older dates)
 * 3. bestArcadeStreak persistence & display across storage, stats modal, and lobby
 * 4. Zero-sign-up Backup & Restore (PM1. base64url + JSON, merge & replace modes, strict allowlist/size/schema validation)
 * 5. Timezone-aware .ics / Google Calendar URLs & local reset time formatting
 * 6. Dismissible streak-at-risk alerts in Stats Modal & Lobby when currentArcadeStreak >= 2 and today is unplayed
 * 7. Post-game modal Arcade Streak row, freeze/repair status pills, and milestone celebrations (3, 7, 14, 30, 50, 100)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');
const lobbyCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-lobby.js'), 'utf8');
const stripMod = (rel) =>
  fs
    .readFileSync(path.join(ROOT_DIR, rel), 'utf8')
    .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/^\s*export\s+\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];\s*$/gm, '')
    .replace(/^\s*export\s+(const|function)\s+/gm, '$1 ');
const remindersCode = stripMod('src/footy-ui/js/reminders.js');
const dateUtilsCode = stripMod('src/footy-ui/js/date-utils.js');
const streakCoreCode = stripMod('src/footy-ui/js/streak-core.js');
const arcadeStreakCode = stripMod('src/footy-ui/js/arcade-streak.js');
const backupCode = stripMod('src/footy-ui/js/backup.js');

function createHarness(opts = {}) {
  const pathname = opts.pathname || '/games/top_transfers.html';
  const search = opts.search || '';
  const lang = pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt' : 'en';
  const localStore = new Map(Object.entries(opts.initialStore || {}));
  const sessionStore = new Map();
  const elementsById = new Map();

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: {},
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      value: '',
      _innerHTML: '',
      _textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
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
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        const tagRe = /<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi;
        for (const m of el._innerHTML.matchAll(tagRe)) {
          const sub = createEl(m[1], m[2]);
          sub.parentNode = el;
          sub.parentElement = el;
        }
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = el;
        newNode.parentElement = el;
        const idx = refNode ? children.indexOf(refNode) : -1;
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener() {},
      dispatchEvent(evt) {
        (listeners.get(evt.type) || []).forEach((fn) => fn(evt));
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        if (sel === '.fa-modal-card' || sel === ':scope > div' || sel === 'div') {
          return children[0] || elementsById.get('result-modal-card') || null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c === target || (c.contains && c.contains(target)));
      },
      focus() {
        document.activeElement = el;
      },
      select() {
        el.selected = true;
      },
      scrollIntoView(opts) {
        el.scrolledIntoViewOpts = opts || true;
      },
    };
    if (id) el.id = id;
    return el;
  }

  const head = createEl('head', 'head');
  const body = createEl('body', 'body');
  const header = createEl('header', 'site-header');
  body.appendChild(header);

  // Post-game modal skeleton for modal.js tests
  const modal = createEl('div', 'result-modal');
  modal.className = 'hidden';
  const modalCard = createEl('div', 'result-modal-card');
  modalCard.className = 'fa-modal-card';
  const modalTitle = createEl('h2', 'modal-title');
  const modalSubtitle = createEl('p', 'modal-subtitle');
  const modalEmoji = createEl('div', 'modal-emoji');
  const statsBox = createEl('div', 'modal-stats-box');
  const scoreWrap = createEl('div');
  const modalScore = createEl('span', 'modal-score');
  scoreWrap.appendChild(modalScore);
  const streakWrap = createEl('div');
  const modalStreak = createEl('span', 'modal-streak');
  const streakLbl = createEl('div');
  streakLbl.textContent = 'Streak';
  streakWrap.appendChild(modalStreak);
  streakWrap.appendChild(streakLbl);
  statsBox.appendChild(scoreWrap);
  statsBox.appendChild(streakWrap);
  const modalShare = createEl('button', 'modal-share');
  modalCard.appendChild(modalEmoji);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalSubtitle);
  modalCard.appendChild(statsBox);
  modalCard.appendChild(modalShare);
  modal.appendChild(modalCard);
  body.appendChild(modal);

  // Lobby global stats placeholders
  const globalPlayed = createEl('span', 'global-played');
  const globalWins = createEl('span', 'global-wins');
  const globalArcadeStreak = createEl('span', 'global-arcade-streak');
  const globalBestArcadeStreak = createEl('span', 'global-best-arcade-streak');
  const globalStreak = createEl('span', 'global-streak');
  body.appendChild(globalPlayed);
  body.appendChild(globalWins);
  body.appendChild(globalArcadeStreak);
  body.appendChild(globalBestArcadeStreak);
  body.appendChild(globalStreak);

  const document = {
    readyState: 'complete',
    documentElement: {
      lang,
      style: { setProperty() {} },
      setAttribute() {},
      getAttribute: () => null,
      classList: { add() {}, remove() {}, contains: () => true },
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
    get length() {
      return localStore.size;
    },
    key(i) {
      return Array.from(localStore.keys())[i] || null;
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
  };

  const windowListeners = new Map();
  const dispatchedWindowEvents = [];
  const windowObj = {
    document,
    localStorage,
    sessionStorage,
    location: {
      pathname,
      search,
      href: `https://playmaker.best${pathname}${search}`,
      origin: 'https://playmaker.best',
      hostname: 'playmaker.best',
    },
    navigator: {
      language: lang === 'es' ? 'es-ES' : lang === 'pt' ? 'pt-BR' : 'en-US',
      userAgent: 'node-test',
      clipboard: { writeText: async () => {} },
    },
    matchMedia: () => ({ matches: false }),
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      dispatchedWindowEvents.push(evt);
      (windowListeners.get(evt?.type) || []).forEach((fn) => fn(evt));
      return true;
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (cb) => cb(),
    fetch: () => Promise.resolve({ ok: false, json: async () => ({}) }),
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    URL,
    URLSearchParams,
    Intl,
    Date,
    Math,
    JSON,
    Set,
    Map,
    WeakMap,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
    Uint8Array,
    console,
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext(windowObj);
  vm.runInContext(i18nCode, ctx);
  vm.runInContext(uiCode, ctx);
  if (opts.includeLobby) {
    vm.runInContext(lobbyCode, ctx);
  }
  const helpersApi = vm.runInContext(
    `(function() {
      const _tKey = (k, fb, params, lang) => (typeof FootyI18n !== 'undefined' && FootyI18n && typeof FootyI18n.tr === 'function' ? FootyI18n.tr(k, fb, params, lang) : fb);
      const isSpanishLocale = () => Boolean(typeof FootyI18n !== 'undefined' && FootyI18n && typeof FootyI18n.isSpanish === 'function' && FootyI18n.isSpanish());
      const getLocale = (l) => window.FootyUI.getLocale(l);
      const getLocalePrefix = (l) => window.FootyUI.getLocalePrefix(l);
      const todayStr = () => new Date().toISOString().slice(0, 10);
      const GAMES_REGISTRY = window.FootyUI.GAMES_REGISTRY || [];
      const getGamePuzzleNum = (...a) => window.FootyUI.getGamePuzzleNum(...a);
      const parseUtc = (s) => {
        const m = typeof s === 'string' && /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(s);
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
      };
      const normalizeMain = (p = {}) => ({
        played: p.played || 0,
        won: p.won || 0,
        streak: p.streak || 0,
        bestStreak: p.bestStreak || 0,
        lastPlayedDate: p.lastPlayedDate || null,
        lastPuzzleNum: p.lastPuzzleNum ?? null,
        history: p.history && typeof p.history === 'object' && !Array.isArray(p.history) ? p.history : {},
      });
      const runtimeState = {
        _st: {
          readCached: (key, parse) => {
            const r = localStorage.getItem(key);
            if (!r) return null;
            const d = JSON.parse(r);
            return { r, d: parse ? parse(d) : d };
          },
          writeCached: (key, data) => {
            if (data) localStorage.setItem(key, JSON.stringify(data));
            else localStorage.removeItem(key);
            window.dispatchEvent?.({ type: 'storage', key });
          },
          normalizeMain,
          clearStorageCache: () => window.dispatchEvent?.({ type: 'storage', key: null }),
          utcDayDiff: (a, b) => {
            const am = parseUtc(a);
            const bm = parseUtc(b);
            return am !== null && bm !== null ? Math.round((bm - am) / 86400000) : null;
          },
          shiftUtcDateStr: (d, n) => {
            const m = parseUtc(d);
            return m === null ? null : new Date(m + n * 86400000).toISOString().slice(0, 10);
          },
        },
      };
      const FootyAnnouncer = { announce: () => {} };
      const trackEvent = () => {};
      ${remindersCode}
      ${dateUtilsCode}
      ${streakCoreCode}
      ${arcadeStreakCode}
      ${backupCode}
      return {
        getReminderPrefs,
        buildDailyReminderIcs,
        buildGoogleCalendarUrl,
        formatLocalUtcResetTime,
        resolveLocalTimeZone,
        getArcadeStreakState,
        saveArcadeStreakState,
        computeArcadeStreakMetrics,
        resolveComebackCtaTarget,
        recordArcadeDailyPlay,
        recordYesterdayRepair,
        isStreakRiskDismissedToday,
        dismissStreakRiskBanner,
        exportBackupPayload,
        encodeBackupCode,
        decodeBackupCode,
        parseAndValidateBackup,
        restoreBackup,
        downloadBackupJson,
        isAllowedBackupKey,
      };
    })()`,
    ctx
  );

  return {
    window: windowObj,
    document,
    localStore,
    sessionStore,
    FootyUI: Object.assign({}, windowObj.FootyUI, helpersApi),
    FootyLobby: windowObj.FootyLobby,
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Running streak freezes, yesterday repair, backup/restore, and alerts unit tests...');

// ────────────────────────────────────────────────────────
// 1. Streak Freeze earning (every 5 days, max 2) & auto-consumption (utcDayDiff === 2)
// ────────────────────────────────────────────────────────
test('earns 1 automatic freeze every 5 consecutive Arcade Streak days up to max 2', () => {
  const h = createHarness();
  const { recordArcadeDailyPlay, getArcadeStreakState } = h.FootyUI;

  const dates = [
    '2026-11-01',
    '2026-11-02',
    '2026-11-03',
    '2026-11-04',
    '2026-11-05', // day 5 -> freeze #1
    '2026-11-06',
    '2026-11-07',
    '2026-11-08',
    '2026-11-09',
    '2026-11-10', // day 10 -> freeze #2
    '2026-11-11',
    '2026-11-12',
    '2026-11-13',
    '2026-11-14',
    '2026-11-15', // day 15 -> already at cap 2
  ];

  let day5Res = null;
  let day10Res = null;
  let day15Res = null;

  dates.forEach((d, idx) => {
    const res = recordArcadeDailyPlay(d);
    if (idx === 4) day5Res = res;
    if (idx === 9) day10Res = res;
    if (idx === 14) day15Res = res;
  });

  assert.strictEqual(day5Res.current, 5);
  assert.strictEqual(day5Res.freezeEarned, true, 'Day 5 must earn a freeze');
  assert.strictEqual(day5Res.freezes, 1);

  assert.strictEqual(day10Res.current, 10);
  assert.strictEqual(day10Res.freezeEarned, true, 'Day 10 must earn a 2nd freeze');
  assert.strictEqual(day10Res.freezes, 2);

  assert.strictEqual(day15Res.current, 15);
  assert.strictEqual(day15Res.freezeEarned, false, 'Freeze cap of 2 must prevent earning a 3rd');
  assert.strictEqual(day15Res.freezes, 2);

  const state = getArcadeStreakState();
  assert.strictEqual(state.current, 15);
  assert.strictEqual(state.best, 15);
  assert.strictEqual(state.freezes, 2);
});

test('auto-consumes 1 freeze when utcDayDiff === 2 and resets when utcDayDiff >= 3 while preserving bestArcadeStreak', () => {
  const h = createHarness();
  const { recordArcadeDailyPlay, computeArcadeStreakMetrics } = h.FootyUI;

  // Build 5-day streak to earn 1 freeze
  for (const d of ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']) {
    recordArcadeDailyPlay(d);
  }

  // Skip 2026-11-06, play 2026-11-07 (utcDayDiff === 2)
  const bridged = recordArcadeDailyPlay('2026-11-07');
  assert.strictEqual(
    bridged.freezeUsed,
    true,
    'Missing 1 UTC day with a freeze must auto-consume it'
  );
  assert.strictEqual(bridged.freezes, 0, 'Freeze count must decrement from 1 to 0');
  assert.strictEqual(bridged.current, 6, 'Streak must continue to 6');
  assert.strictEqual(bridged.best, 6);
  assert.ok(bridged.frozenDates.includes('2026-11-06'), 'Gap date must be recorded in frozenDates');

  // Verify computeArcadeStreakMetrics respects frozenDates
  const gameRec = {
    lastPlayedDate: '2026-11-07',
    history: {
      1: { date: '2026-11-01', won: true },
      2: { date: '2026-11-02', won: true },
      3: { date: '2026-11-03', won: true },
      4: { date: '2026-11-04', won: true },
      5: { date: '2026-11-05', won: true },
      7: { date: '2026-11-07', won: true },
    },
  };
  const metrics = computeArcadeStreakMetrics([gameRec], '2026-11-07');
  assert.strictEqual(metrics.currentArcadeStreak, 6);
  assert.strictEqual(metrics.bestArcadeStreak, 6);

  // Skip 2+ days (2026-11-08, 2026-11-09) and play 2026-11-10 -> streak resets to 1, best stays 6
  const reset = recordArcadeDailyPlay('2026-11-10');
  assert.strictEqual(reset.freezeUsed, false);
  assert.strictEqual(reset.current, 1);
  assert.strictEqual(reset.best, 6, 'bestArcadeStreak must persist after a streak break');
});

// ────────────────────────────────────────────────────────
// 2. Yesterday (_d1) Back-in-Time repair vs older (_d2+) archive rejection
// ────────────────────────────────────────────────────────
test('repairs yesterday via _d1 Back-in-Time archive before 00:00 UTC and rejects _d2+ older dates', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const d2 = shift(today, -2);
  const d3 = shift(today, -3);

  const h = createHarness({ pathname: '/archive/top_transfers_d2.html' });
  const { recordArcadeDailyPlay, recordYesterdayRepair, computeArcadeStreakMetrics, FootyStorage } =
    h.FootyUI;

  // Played 2 days ago and 3 days ago, missed yesterday (d1)
  recordArcadeDailyPlay(d3);
  recordArcadeDailyPlay(d2);

  h.localStore.set(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 2,
      won: 2,
      streak: 2,
      bestStreak: 2,
      lastPlayedDate: d2,
      lastPuzzleNum: 8,
      history: {
        7: { won: true, score: 5, maxScore: 5, date: d3 },
        8: { won: true, score: 5, maxScore: 5, date: d2 },
      },
    })
  );

  // Playing _d2 archive must NOT repair yesterday or inflate streak
  const storageD2 = new FootyStorage('top_transfers');
  storageD2.recordResult(6, true, 5, 5, true, 'win', { puzzleDate: d2 });
  assert.strictEqual(
    h.FootyUI.getArcadeStreakState().repairedDates.length,
    0,
    '_d2 archive must NOT add repairedDates'
  );

  // Playing _d1 archive (yesterday) before 00:00 UTC MUST repair yesterday
  h.window.location.pathname = '/archive/top_transfers_d1.html';
  const storageD1 = new FootyStorage('top_transfers');
  storageD1.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
  const afterD1 = h.FootyUI.getArcadeStreakState();
  assert.ok(
    afterD1.repairedDates.includes(d1),
    '_d1 archive must record yesterday in repairedDates'
  );
  assert.strictEqual(afterD1.current, 3, 'd3 + d2 + repaired d1 = 3-day streak');

  // Calling recordYesterdayRepair directly is idempotent
  const repaired = recordYesterdayRepair(today);
  assert.strictEqual(repaired.repaired, true);
  assert.strictEqual(repaired.repairedDate, d1);

  // Completing today continues streak to 4
  const todayRes = recordArcadeDailyPlay(today);
  assert.strictEqual(todayRes.current, 4);
  assert.strictEqual(todayRes.best, 4);

  const metrics = computeArcadeStreakMetrics(
    [JSON.parse(h.localStore.get('footy_v2_top_transfers'))],
    today
  );
  assert.ok(metrics.repairedDates.includes(d1));
});

// ────────────────────────────────────────────────────────
// 3. Lobby bestArcadeStreak display & streak-at-risk banner
// ────────────────────────────────────────────────────────
test('computes and renders bestArcadeStreak in Lobby and Stats Modal, and shows dismissible streak-at-risk banner', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const d2 = shift(today, -2);
  const d3 = shift(today, -3);

  const h = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: d1,
        lastPuzzleNum: 10,
        history: {
          8: { won: true, score: 5, maxScore: 5, date: d3 },
          9: { won: true, score: 5, maxScore: 5, date: d2 },
          10: { won: true, score: 5, maxScore: 5, date: d1 },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 3,
        best: 12,
        freezes: 1,
        lastPlayedDate: d1,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });

  h.FootyLobby.calculateGlobalStats();
  assert.strictEqual(h.document.getElementById('global-arcade-streak').textContent, '3');
  assert.strictEqual(h.document.getElementById('global-best-arcade-streak').textContent, '12');

  const lobbyStats = h.FootyUI.computeLobbyStatsData();
  assert.strictEqual(lobbyStats.arcadeStreak, 3);
  assert.strictEqual(lobbyStats.bestArcadeStreak, 12);
  assert.strictEqual(lobbyStats.streakFreezes, 1);
  assert.strictEqual(
    lobbyStats.isStreakAtRisk,
    true,
    '3-day streak with 0 games today must be at risk'
  );

  // Open Stats Modal -> risk banner appears with Play CTA, Remind Me, and Dismiss
  h.FootyUI.openStatsModal('lobby');
  const statsModal = h.document.getElementById('stats-modal');
  assert.ok(
    statsModal.innerHTML.includes('id="stats-streak-risk-banner"'),
    'Stats modal must render #stats-streak-risk-banner when streak is at risk'
  );
  assert.ok(
    statsModal.innerHTML.includes('id="stats-streak-risk-play-btn"'),
    'Stats modal risk banner must render #stats-streak-risk-play-btn Play CTA'
  );
  assert.ok(
    statsModal.innerHTML.includes('id="stats-streak-risk-remind-btn"'),
    'Stats modal risk banner must render #stats-streak-risk-remind-btn Remind Me CTA'
  );
  assert.ok(
    statsModal.innerHTML.includes('id="stats-val-bestarcadestreak"'),
    'Stats modal must render #stats-val-bestarcadestreak'
  );

  // Clicking #stats-streak-risk-remind-btn closes Stats modal and opens Settings focused on reminders
  const statsRemindBtn = statsModal.querySelector('#stats-streak-risk-remind-btn');
  assert.ok(statsRemindBtn, 'Expected #stats-streak-risk-remind-btn element');
  statsRemindBtn.click();
  assert.strictEqual(
    statsModal.classList.contains('hidden'),
    true,
    'Clicking #stats-streak-risk-remind-btn must close the stats modal'
  );
  const settingsModal = h.document.getElementById('fa-settings-modal');
  assert.ok(
    settingsModal && !settingsModal.classList.contains('hidden'),
    'Clicking #stats-streak-risk-remind-btn must open Settings modal'
  );
  assert.strictEqual(
    h.document.activeElement?.id,
    'fa-reminder-time-input',
    'Settings modal opened from stats risk banner must focus #fa-reminder-time-input'
  );
  h.FootyUI.closeSettingsModal();

  // Lobby daily strip renders streak-at-risk banner with Play CTA linking to next unplayed game
  const lobbyStrip = h.document.createElement('div');
  lobbyStrip.id = 'fa-daily-progress-strip';
  h.document.body.appendChild(lobbyStrip);
  h.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  const lobbyBanner = h.document.getElementById('fa-streak-risk-banner');
  assert.ok(lobbyBanner, 'Lobby must render #fa-streak-risk-banner when streak is at risk');
  assert.ok(
    lobbyBanner.innerHTML.includes('id="fa-streak-risk-play-btn"'),
    'Lobby risk banner must render #fa-streak-risk-play-btn linking to next unplayed game'
  );
  assert.ok(
    /id="fa-streak-risk-play-btn"\s+href="\/games\/[a-z_]+\.html"/.test(lobbyBanner.innerHTML),
    'Lobby #fa-streak-risk-play-btn must have a non-empty game href'
  );
  lobbyBanner.querySelector('#fa-streak-risk-remind-btn').click();
  assert.strictEqual(
    h.document.activeElement?.id,
    'fa-reminder-time-input',
    'Clicking lobby #fa-streak-risk-remind-btn must focus #fa-reminder-time-input in Settings'
  );
  h.FootyUI.closeSettingsModal();

  // Dismiss risk banner -> hidden for today
  h.FootyUI.dismissStreakRiskBanner();
  assert.strictEqual(h.FootyUI.isStreakRiskDismissedToday(), true);
  h.FootyUI.openStatsModal('lobby');
  assert.strictEqual(
    h.document.getElementById('stats-modal').innerHTML.includes('id="stats-streak-risk-banner"'),
    false,
    'Dismissed streak-at-risk banner must stay hidden for the current UTC day'
  );
  h.FootyUI.closeStatsModal();
});

// ────────────────────────────────────────────────────────
// 4. Zero-sign-up Backup & Restore (PM1. base64url + JSON, merge & replace, validation)
// ────────────────────────────────────────────────────────
test('exports and restores PM1. backup code and JSON in merge and replace modes with strict validation', () => {
  const h = createHarness({
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: '2026-11-05',
        lastPuzzleNum: 5,
        history: {
          4: { won: true, score: 4, maxScore: 5, date: '2026-11-04' },
          5: { won: true, score: 5, maxScore: 5, date: '2026-11-05' },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 9,
        freezes: 1,
        lastPlayedDate: '2026-11-05',
        lastEarnedAtStreak: 5,
        frozenDates: ['2026-11-03'],
        repairedDates: [],
      }),
      unrelated_secret: 'must_not_export',
    },
  });

  const payload = h.FootyUI.exportBackupPayload();
  assert.strictEqual(payload.v, 1);
  assert.strictEqual(payload.app, 'playmaker');
  assert.ok(payload.keys.footy_v2_top_transfers, 'Allowed game key must be exported');
  assert.ok(payload.keys.footy_v2_arcade_streak, 'Arcade streak key must be exported');
  assert.strictEqual(
    payload.keys.unrelated_secret,
    undefined,
    'Non-footy_v2_* keys must NOT be exported'
  );

  // Encode -> Decode round-trip
  const code = h.FootyUI.encodeBackupCode(payload);
  assert.ok(code.startsWith('PM1.'), 'Compact backup code must start with PM1.');
  const decoded = JSON.parse(h.FootyUI.decodeBackupCode(code));
  assert.strictEqual(JSON.stringify(decoded.keys), JSON.stringify(payload.keys));

  // Restore into a second browser with different progress using MERGE mode
  const h2 = createHarness({
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-11-06',
        lastPuzzleNum: 6,
        history: {
          6: { won: true, score: 3, maxScore: 5, date: '2026-11-06' },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 1,
        best: 3,
        freezes: 0,
        lastPlayedDate: '2026-11-06',
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: ['2026-11-02'],
      }),
    },
  });

  const mergeRes = h2.FootyUI.restoreBackup(code, { mode: 'merge' });
  assert.strictEqual(mergeRes.ok, true);
  assert.strictEqual(mergeRes.mode, 'merge');
  const mergedTransfers = JSON.parse(h2.localStore.get('footy_v2_top_transfers'));
  assert.strictEqual(
    Object.keys(mergedTransfers.history).length,
    3,
    'Merge must combine days 4, 5, and 6'
  );
  assert.strictEqual(mergedTransfers.lastPlayedDate, '2026-11-06');

  const mergedArcade = JSON.parse(h2.localStore.get('footy_v2_arcade_streak'));
  assert.strictEqual(mergedArcade.best, 9, 'Merge must keep the higher bestArcadeStreak');
  assert.strictEqual(mergedArcade.freezes, 1, 'Merge must keep max freezes');
  assert.ok(mergedArcade.frozenDates.includes('2026-11-03'));
  assert.ok(mergedArcade.repairedDates.includes('2026-11-02'));

  // REPLACE mode clears existing footy_v2_* keys and writes only backup keys
  h2.localStore.set('footy_v2_passport_fc', JSON.stringify({ played: 1, won: 1 }));
  const replaceRes = h2.FootyUI.restoreBackup(JSON.stringify(payload), { mode: 'replace' });
  assert.strictEqual(replaceRes.ok, true);
  assert.strictEqual(replaceRes.mode, 'replace');
  assert.strictEqual(
    h2.localStore.has('footy_v2_passport_fc'),
    false,
    'Replace must remove keys absent from backup'
  );
  const replacedTransfers = JSON.parse(h2.localStore.get('footy_v2_top_transfers'));
  assert.strictEqual(Object.keys(replacedTransfers.history).length, 2);

  // Validation rejects corrupted, wrong schema, oversized, and non-allowlisted payloads
  assert.strictEqual(h2.FootyUI.parseAndValidateBackup('').ok, false);
  assert.strictEqual(h2.FootyUI.parseAndValidateBackup('PM1.!!!invalid!!!').ok, false);
  assert.strictEqual(
    h2.FootyUI.parseAndValidateBackup(JSON.stringify({ v: 99, app: 'playmaker', keys: {} })).ok,
    false
  );
  assert.strictEqual(
    h2.FootyUI.parseAndValidateBackup(
      JSON.stringify({ v: 1, app: 'playmaker', keys: { evil_key: { a: 1 } } })
    ).ok,
    false
  );
  assert.strictEqual(
    h2.FootyUI.parseAndValidateBackup(
      JSON.stringify({ v: 1, app: 'playmaker', keys: { footy_v2_unknown_game: { a: 1 } } })
    ).ok,
    false
  );
  const oversized = 'PM1.' + 'A'.repeat(720 * 1024);
  assert.strictEqual(h2.FootyUI.parseAndValidateBackup(oversized).code, 'too_large');
});

test('exports, round-trips PM1., merges, and replace-clears milestones, private leagues, and leaderboard nickname', () => {
  const h1 = createHarness({
    initialStore: {
      footy_v2_milestones: JSON.stringify({
        version: 1,
        backfilledAt: '2026-10-01',
        unlocked: {
          streak_3: { unlockedAt: '2026-10-05', backfilled: true },
          wins_10: { unlockedAt: '2026-10-12' },
        },
        cleanSweepDates: ['2026-10-10', '2026-10-02'],
      }),
      fa_private_leagues_v1: JSON.stringify([
        { code: 'abc123', name: 'Office XI', joinedAt: '2026-10-01T10:00:00.000Z' },
        { code: 'DEF456', name: 'Sunday League', joinedAt: '2026-10-05T10:00:00.000Z' },
      ]),
      fa_daily_lb_nickname: 'Zizou10',
      unrelated_secret: 'must_not_export',
    },
  });

  // Allowlist accepts the 3 newly added static keys while blocking non-allowlisted keys
  assert.strictEqual(h1.FootyUI.isAllowedBackupKey('footy_v2_milestones'), true);
  assert.strictEqual(h1.FootyUI.isAllowedBackupKey('fa_private_leagues_v1'), true);
  assert.strictEqual(h1.FootyUI.isAllowedBackupKey('fa_daily_lb_nickname'), true);
  assert.strictEqual(h1.FootyUI.isAllowedBackupKey('fa_unknown_key'), false);
  assert.strictEqual(h1.FootyUI.isAllowedBackupKey('__proto__'), false);

  const payload = h1.FootyUI.exportBackupPayload();
  assert.strictEqual(payload.v, 1);
  assert.strictEqual(payload.keys.fa_daily_lb_nickname, 'Zizou10');
  assert.strictEqual(Array.isArray(payload.keys.fa_private_leagues_v1), true);
  assert.strictEqual(payload.keys.fa_private_leagues_v1.length, 2);
  assert.strictEqual(payload.keys.fa_private_leagues_v1[0].code, 'ABC123');
  assert.ok(payload.keys.footy_v2_milestones.unlocked.wins_10);
  assert.strictEqual(payload.keys.unrelated_secret, undefined);

  // PM1. round-trip
  const code = h1.FootyUI.encodeBackupCode(payload);
  assert.ok(code.startsWith('PM1.'));
  const decoded = JSON.parse(h1.FootyUI.decodeBackupCode(code));
  assert.strictEqual(decoded.keys.fa_daily_lb_nickname, 'Zizou10');
  assert.strictEqual(decoded.keys.fa_private_leagues_v1.length, 2);

  // Merge mode into a second browser with overlapping milestones, 9 existing leagues, and an existing nickname
  const existingLeagues = [
    { code: 'ABC123', name: 'Office XI', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00002', name: 'League 2', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00003', name: 'League 3', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00004', name: 'League 4', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00005', name: 'League 5', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00006', name: 'League 6', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00007', name: 'League 7', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00008', name: 'League 8', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00009', name: 'League 9', joinedAt: '2026-10-02T10:00:00.000Z' },
    { code: 'L00010', name: 'League 10', joinedAt: '2026-10-02T10:00:00.000Z' },
  ];
  const h2 = createHarness({
    initialStore: {
      footy_v2_milestones: JSON.stringify({
        version: 1,
        backfilledAt: '2026-10-03',
        unlocked: {
          streak_3: { unlockedAt: '2026-10-08' }, // real unlock vs incoming backfilled
          sweep_1: { unlockedAt: '2026-10-09' },
        },
        cleanSweepDates: ['2026-10-09', '2026-10-02'],
      }),
      fa_private_leagues_v1: JSON.stringify(existingLeagues),
      fa_daily_lb_nickname: 'OldNick',
    },
  });

  const mergeRes = h2.FootyUI.restoreBackup(code, { mode: 'merge' });
  assert.strictEqual(mergeRes.ok, true);

  // Milestones merge: union unlocked, earliest unlockedAt, real unlock beats backfilled, sorted cleanSweepDates
  const mergedMs = JSON.parse(h2.localStore.get('footy_v2_milestones'));
  assert.strictEqual(mergedMs.unlocked.streak_3.unlockedAt, '2026-10-05');
  assert.strictEqual(
    mergedMs.unlocked.streak_3.backfilled,
    undefined,
    'Real unlock must override backfilled flag during merge'
  );
  assert.strictEqual(mergedMs.unlocked.wins_10.unlockedAt, '2026-10-12');
  assert.strictEqual(mergedMs.unlocked.sweep_1.unlockedAt, '2026-10-09');
  assert.deepStrictEqual(mergedMs.cleanSweepDates, ['2026-10-02', '2026-10-09', '2026-10-10']);

  // Private leagues merge: deduplicated by normalized code and capped at 10
  const mergedLeagues = JSON.parse(h2.localStore.get('fa_private_leagues_v1'));
  assert.strictEqual(mergedLeagues.length, 10, 'Merged private leagues must cap at 10');
  assert.strictEqual(
    mergedLeagues.filter((l) => l.code === 'ABC123').length,
    1,
    'Duplicate league code must be deduplicated'
  );

  // Nickname written as raw string without JSON quotes
  assert.strictEqual(
    h2.localStore.get('fa_daily_lb_nickname'),
    'Zizou10',
    'Nickname must be written as raw text without JSON quotes'
  );

  // Merge with older payload omitting nickname retains existing nickname
  const legacyPayload = {
    v: 1,
    app: 'playmaker',
    keys: {
      footy_v2_top_transfers: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-11-01',
        lastPuzzleNum: 1,
        history: { 1: { won: true, score: 5, maxScore: 5, date: '2026-11-01' } },
      },
    },
  };
  assert.strictEqual(
    h2.FootyUI.restoreBackup(JSON.stringify(legacyPayload), { mode: 'merge' }).ok,
    true
  );
  assert.strictEqual(h2.localStore.get('fa_daily_lb_nickname'), 'Zizou10');

  // Replace mode with payload omitting milestones, private leagues, and nickname clears all 3
  const replaceRes = h2.FootyUI.restoreBackup(JSON.stringify(legacyPayload), { mode: 'replace' });
  assert.strictEqual(replaceRes.ok, true);
  assert.strictEqual(h2.localStore.has('footy_v2_milestones'), false);
  assert.strictEqual(h2.localStore.has('fa_private_leagues_v1'), false);
  assert.strictEqual(h2.localStore.has('fa_daily_lb_nickname'), false);
});

test('rejects disallowed keys with disallowed_key and malformed arrays/nicknames with invalid_value', () => {
  const h = createHarness();
  const v = (keys) =>
    h.FootyUI.parseAndValidateBackup(JSON.stringify({ v: 1, app: 'playmaker', keys }));

  assert.strictEqual(v({ evil_key: { a: 1 } }).code, 'disallowed_key');
  assert.strictEqual(v({ fa_unknown_static: { a: 1 } }).code, 'disallowed_key');
  assert.strictEqual(v({ footy_v2_not_a_game: { a: 1 } }).code, 'disallowed_key');

  // Malformed private leagues
  assert.strictEqual(v({ fa_private_leagues_v1: { code: 'ABC123' } }).code, 'invalid_value');
  assert.strictEqual(v({ fa_private_leagues_v1: ['ABC123'] }).code, 'invalid_value');
  assert.strictEqual(v({ fa_private_leagues_v1: [{ code: 'BAD' }] }).code, 'invalid_value');
  assert.strictEqual(
    v({
      fa_private_leagues_v1: Array.from({ length: 11 }, (_, i) => ({
        code: `AAA0${String(i).padStart(2, '0')}`,
        name: `L${i}`,
        joinedAt: '',
      })),
    }).code,
    'invalid_value'
  );

  // Malformed leaderboard nicknames
  assert.strictEqual(v({ fa_daily_lb_nickname: 12345 }).code, 'invalid_value');
  assert.strictEqual(v({ fa_daily_lb_nickname: '' }).code, 'invalid_value');
  assert.strictEqual(v({ fa_daily_lb_nickname: 'A' }).code, 'invalid_value');
  assert.strictEqual(v({ fa_daily_lb_nickname: 'ThisNicknameIsWayTooLong' }).code, 'invalid_value');
  assert.strictEqual(v({ fa_daily_lb_nickname: '<script>x</script>' }).code, 'invalid_value');

  // Malformed milestones
  assert.strictEqual(v({ footy_v2_milestones: ['not', 'an', 'object'] }).code, 'invalid_value');
});

test('localizes all backup error codes in plain-language EN and ES with zero raw jargon leaks', () => {
  const allErrorCodes = [
    'empty',
    'too_large',
    'invalid_code',
    'invalid_json',
    'invalid_type',
    'invalid_schema',
    'unsupported_version',
    'invalid_app',
    'invalid_keys',
    'too_many_keys',
    'disallowed_key',
    'invalid_value',
    'storage_unavailable',
    'storage_write_failed',
  ];

  const hEn = createHarness({ pathname: '/index.html' });
  const hEs = createHarness({ pathname: '/es/index.html' });

  for (const code of allErrorCodes) {
    const key = `backup_error_${code}`;
    const enMsg = hEn.window.FootyI18n.t(key);
    const esMsg = hEs.window.FootyI18n.t(key);
    assert.ok(enMsg && enMsg !== key, `Missing EN translation for ${key}`);
    assert.ok(esMsg && esMsg !== key, `Missing ES translation for ${key}`);
    assert.notStrictEqual(esMsg, enMsg, `ES translation for ${key} must not equal EN`);
    assert.strictEqual(
      /footy_v2_|fa_private_leagues|fa_daily_lb_nickname|JSON object|schema|payload/i.test(enMsg),
      false,
      `EN message for ${key} must avoid internal storage/schema jargon: ${enMsg}`
    );
    assert.strictEqual(
      /footy_v2_|fa_private_leagues|fa_daily_lb_nickname|Backup code|Disallowed|Unsupported|Invalid|JSON object|schema|payload/i.test(
        esMsg
      ),
      false,
      `ES message for ${key} must not leak English or internal jargon: ${esMsg}`
    );
  }

  // Verify live Settings modal UI in ES renders plain-language Spanish for invalid code, disallowed key, and invalid value
  hEs.FootyUI.openSettingsModal();
  const modalEs = hEs.document.getElementById('fa-settings-modal');
  assert.ok(
    modalEs.innerHTML.includes('logros') && modalEs.innerHTML.includes('ligas privadas'),
    'ES Settings backup_desc must mention logros and ligas privadas'
  );
  const inputEs = hEs.document.getElementById('fa-backup-code-input');
  const restoreBtnEs = hEs.document.getElementById('fa-backup-restore-btn');
  const statusEs = hEs.document.getElementById('fa-backup-status');

  const cases = [
    { input: 'PM1.!!!broken!!!', expected: hEs.window.FootyI18n.t('backup_error_invalid_code') },
    {
      input: JSON.stringify({ v: 1, app: 'playmaker', keys: { evil_key: { a: 1 } } }),
      expected: hEs.window.FootyI18n.t('backup_error_disallowed_key'),
    },
    {
      input: JSON.stringify({ v: 1, app: 'playmaker', keys: { fa_daily_lb_nickname: 'A' } }),
      expected: hEs.window.FootyI18n.t('backup_error_invalid_value'),
    },
  ];
  for (const tc of cases) {
    inputEs.value = tc.input;
    restoreBtnEs.click();
    assert.strictEqual(statusEs.textContent, tc.expected);
    assert.strictEqual(statusEs.classList.contains('is-error'), true);
    assert.strictEqual(statusEs.textContent.includes('evil_key'), false);
    assert.strictEqual(statusEs.textContent.includes('fa_daily_lb_nickname'), false);
  }
  hEs.FootyUI.closeSettingsModal();

  // Verify EN Settings modal backup_desc mentions milestones and private leagues
  hEn.FootyUI.openSettingsModal();
  const modalEn = hEn.document.getElementById('fa-settings-modal');
  assert.ok(
    modalEn.innerHTML.includes('milestones') && modalEn.innerHTML.includes('private leagues'),
    'EN Settings backup_desc must mention milestones and private leagues'
  );
  hEn.FootyUI.closeSettingsModal();
});

// ────────────────────────────────────────────────────────
// 5. Timezone-aware reminders & local reset time copy
// ────────────────────────────────────────────────────────
test('emits RFC 5545 floating local timestamps in .ics, ctz in Google Calendar URL, and local reset time next to 00:00 UTC', () => {
  const h = createHarness();
  const now = new Date(2026, 11, 22, 12, 0, 0);

  const ics = h.FootyUI.buildDailyReminderIcs({
    time: '09:00',
    isEs: false,
    now,
    timeZone: 'America/Argentina/Buenos_Aires',
  });
  assert.strictEqual(
    ics.includes('X-WR-TIMEZONE:'),
    false,
    '.ics must not emit X-WR-TIMEZONE when using floating local timestamps'
  );
  assert.strictEqual(
    ics.includes('TZID='),
    false,
    '.ics must not emit bare TZID without VTIMEZONE'
  );
  assert.ok(ics.includes('DTSTART:20261223T090000\r\n'));
  assert.ok(ics.includes('DTEND:20261223T091500\r\n'));

  const gcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({
      time: '09:00',
      isEs: true,
      now,
      timeZone: 'America/Argentina/Buenos_Aires',
    })
  );
  assert.strictEqual(gcal.searchParams.get('ctz'), 'America/Argentina/Buenos_Aires');

  const enReset = h.FootyUI.formatLocalUtcResetTime({ isEs: false, timeZone: 'America/New_York' });
  assert.ok(
    enReset.label.startsWith('00:00 UTC ('),
    `Expected local time beside 00:00 UTC, got: ${enReset.label}`
  );
  const esReset = h.FootyUI.formatLocalUtcResetTime({ isEs: true, timeZone: 'Europe/Madrid' });
  assert.ok(
    esReset.label.includes('hora local'),
    `Expected Spanish local time copy, got: ${esReset.label}`
  );
});

// ────────────────────────────────────────────────────────
// 6. Post-game modal Arcade Streak row, freeze badges, and milestone celebrations
// ────────────────────────────────────────────────────────
test('renders Arcade Streak, freeze badge, and milestone celebrations at 3, 7, 14, 30, 50, 100 days in post-game modal', () => {
  const h = createHarness();
  const milestones = [3, 7, 14, 30, 50, 100];

  const modalInst = new h.FootyUI.FootyModal({ gameId: 'top_transfers' });
  for (const m of milestones) {
    h.localStore.set(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: m,
        best: m,
        freezes: 1,
        lastPlayedDate: '2026-11-10',
        lastEarnedAtStreak: m >= 5 ? 5 : 0,
        frozenDates: [],
        repairedDates: [],
      })
    );
    modalInst.show({
      won: true,
      score: '5/5',
      streak: 2,
      arcadeStreak: m,
      streakFreezes: 1,
      arcadeStreakMilestone: m,
      shareText: 'Playmaker test',
      gameId: 'top_transfers',
    });

    const row = h.document.getElementById('modal-arcade-streak-row');
    assert.ok(row, `Milestone ${m} must render #modal-arcade-streak-row`);
    assert.ok(
      row.innerHTML.includes(`id="modal-arcade-streak-val" class="font-headline">${m}</strong>`),
      `Row must show Played Streak ${m}`
    );
    assert.ok(row.innerHTML.includes('❄️ 1/2'), 'Row must show active freeze count');

    const banner = h.document.getElementById('fa-modal-milestone-banner');
    assert.ok(banner, `Milestone ${m} must render unified #fa-modal-milestone-banner`);
    assert.strictEqual(banner.classList.contains('hidden'), false);
    assert.ok(banner.innerHTML.includes(String(m)), `Milestone banner must reference ${m} days`);
    assert.strictEqual(h.document.getElementById('modal-streak-milestone'), null);
  }

  // Non-milestone day (e.g. 4) must hide milestone banner
  modalInst.show({
    won: true,
    score: '5/5',
    streak: 1,
    arcadeStreak: 4,
    streakFreezes: 0,
    arcadeStreakMilestone: null,
    shareText: 'Playmaker test',
    gameId: 'top_transfers',
  });
  const hiddenBanner = h.document.getElementById('fa-modal-milestone-banner');
  assert.ok(
    !hiddenBanner || hiddenBanner.classList.contains('hidden'),
    'Non-milestone day must hide milestone celebration banner'
  );
});

// ────────────────────────────────────────────────────────
// 7. Hardened repair guards: stale streak, freeze refund, and non-missed day badge suppression
// ────────────────────────────────────────────────────────
test('does not resurrect stale streak, refunds spent freeze on _d1 repair, and suppresses repaired badge on non-missed days', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const d2 = shift(today, -2);
  const d16 = shift(today, -16);

  // Bug 2: 16-day stale streak of 10 must not resurrect to 10 or 11
  const hStale = createHarness({
    pathname: '/archive/top_transfers_d1.html',
    initialStore: {
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 10,
        best: 10,
        freezes: 0,
        lastPlayedDate: d16,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const staleRes = hStale.FootyUI.recordYesterdayRepair(today);
  assert.strictEqual(staleRes.repaired, true);
  assert.strictEqual(staleRes.current, 1, 'Stale 16-day streak must NOT resurrect to 10 or 11');
  assert.strictEqual(staleRes.best, 10, 'Best streak must remain preserved');

  // Bug 3: Playing today (spending a freeze) then completing _d1 refunds the freeze
  const hRefund = createHarness({
    pathname: '/games/top_transfers.html',
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          8: { won: true, score: 5, maxScore: 5, date: d2 },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const todayStorage = new hRefund.FootyUI.FootyStorage('top_transfers');
  const liveRes = todayStorage.recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });
  assert.strictEqual(
    liveRes.streak,
    6,
    'Live play after 1-day gap with freeze must preserve streak'
  );
  assert.strictEqual(liveRes.arcadeStreakUpdate.freezeUsed, true);
  assert.strictEqual(liveRes.arcadeStreakUpdate.freezes, 0);
  assert.ok(liveRes.arcadeStreakUpdate.frozenDates.includes(d1));

  hRefund.window.location.pathname = '/archive/top_transfers_d1.html';
  const d1Storage = new hRefund.FootyUI.FootyStorage('top_transfers');
  const repairRes = d1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
  assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);
  assert.strictEqual(repairRes.arcadeStreakUpdate.freezeRefunded, true);
  assert.strictEqual(repairRes.arcadeStreakUpdate.freezes, 1, 'Spent freeze must be refunded to 1');
  assert.strictEqual(
    repairRes.arcadeStreakUpdate.frozenDates.includes(d1),
    false,
    'Yesterday must be removed from frozenDates'
  );
  assert.ok(
    repairRes.arcadeStreakUpdate.repairedDates.includes(d1),
    'Yesterday must be added to repairedDates'
  );

  // Bug 4: Completing _d1 when yesterday was already played must NOT repair or show badge
  const hPlayed = createHarness({
    pathname: '/archive/club_connect_d1.html',
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: d1,
        lastPuzzleNum: 9,
        history: {
          8: { won: true, score: 5, maxScore: 5, date: d2 },
          9: { won: true, score: 5, maxScore: 5, date: d1 },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 2,
        best: 2,
        freezes: 0,
        lastPlayedDate: d1,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const extraD1Storage = new hPlayed.FootyUI.FootyStorage('club_connect');
  const noRepairRes = extraD1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
  assert.strictEqual(noRepairRes.arcadeStreakUpdate.repaired, false);
  assert.strictEqual(noRepairRes.arcadeStreakUpdate.alreadyCounted, true);
  assert.strictEqual(
    hPlayed.FootyUI.getArcadeStreakState().repairedDates.length,
    0,
    'repairedDates must remain empty when yesterday was already played'
  );

  const modalInst = new hPlayed.FootyUI.FootyModal({ gameId: 'club_connect' });
  modalInst.show({
    won: true,
    score: '5/5',
    streak: 1,
    shareText: 'Playmaker test',
    gameId: 'club_connect',
  });
  const row = hPlayed.document.getElementById('modal-arcade-streak-row');
  assert.ok(
    !row || !row.innerHTML.includes('is-repaired'),
    'Yesterday repaired badge must be hidden when yesterday was already played'
  );
});

// ────────────────────────────────────────────────────────
// 8. Unified Comeback Streak Engine (freeze_ready, frozen_grace, repair_available)
// ────────────────────────────────────────────────────────
test('computeArcadeStreakMetrics returns freeze_ready, frozen_grace, and repair_available without mutating storage', () => {
  const today = '2026-11-10';
  const yesterday = '2026-11-09';
  const streakDays = ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'];
  const gameRec = {
    played: 5,
    won: 5,
    streak: 5,
    bestStreak: 5,
    lastPlayedDate: '2026-11-08',
    history: Object.fromEntries(
      streakDays.map((d, i) => [String(i + 1), { date: d, won: true, score: 5, maxScore: 5 }])
    ),
  };

  // Case A: 1 freeze banked -> freeze_ready, recoverableStreak: 5, read-only (no freeze consumed)
  const hFreeze = createHarness({
    initialStore: {
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 1,
        lastPlayedDate: '2026-11-08',
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const beforeRaw = hFreeze.localStore.get('footy_v2_arcade_streak');
  const mFreeze = hFreeze.FootyUI.computeArcadeStreakMetrics([gameRec], today);
  assert.strictEqual(mFreeze.comebackStatus, 'freeze_ready');
  assert.strictEqual(mFreeze.recoverableStreak, 5);
  assert.strictEqual(mFreeze.missedDate, yesterday);
  assert.strictEqual(mFreeze.isRecoverable, true);
  assert.strictEqual(mFreeze.freezes, 1);
  assert.strictEqual(
    hFreeze.localStore.get('footy_v2_arcade_streak'),
    beforeRaw,
    'computeArcadeStreakMetrics must not consume freezes or mutate localStorage'
  );

  // Case B: yesterday already in frozenDates -> frozen_grace, currentArcadeStreak stays 5
  const hFrozen = createHarness({
    initialStore: {
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 0,
        lastPlayedDate: '2026-11-08',
        lastEarnedAtStreak: 5,
        frozenDates: [yesterday],
        repairedDates: [],
      }),
    },
  });
  const mFrozen = hFrozen.FootyUI.computeArcadeStreakMetrics([gameRec], today);
  assert.strictEqual(mFrozen.comebackStatus, 'frozen_grace');
  assert.strictEqual(mFrozen.currentArcadeStreak, 5);
  assert.strictEqual(mFrozen.recoverableStreak, 5);
  assert.strictEqual(mFrozen.missedDate, yesterday);
  assert.strictEqual(mFrozen.isRecoverable, true);

  // Case C: 0 freezes banked and yesterday unprotected -> repair_available, recoverableStreak: 5
  const hRepair = createHarness({
    initialStore: {
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 0,
        lastPlayedDate: '2026-11-08',
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const mRepair = hRepair.FootyUI.computeArcadeStreakMetrics([gameRec], today);
  assert.strictEqual(mRepair.comebackStatus, 'repair_available');
  assert.strictEqual(mRepair.recoverableStreak, 5);
  assert.strictEqual(mRepair.missedDate, yesterday);
  assert.strictEqual(mRepair.isRecoverable, true);
  assert.strictEqual(mRepair.currentArcadeStreak, 0);

  // Case D: yesterday in repairedDates -> active protected streak, comebackStatus: none
  const hRepaired = createHarness({
    initialStore: {
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 6,
        best: 6,
        freezes: 0,
        lastPlayedDate: yesterday,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [yesterday],
      }),
    },
  });
  const mRepaired = hRepaired.FootyUI.computeArcadeStreakMetrics([gameRec], today);
  assert.strictEqual(mRepaired.comebackStatus, 'none');
  assert.strictEqual(mRepaired.currentArcadeStreak, 6);
  assert.strictEqual(mRepaired.isRecoverable, false);
});

test('FootyStorage.getStreak bridges 2-day gap when a freeze is banked or yesterday is protected', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const d2 = shift(today, -2);

  const baseGameRec = JSON.stringify({
    played: 5,
    won: 5,
    streak: 5,
    bestStreak: 5,
    lastPlayedDate: d2,
    lastPuzzleNum: 10,
    history: {},
  });

  // Banked freeze bridges 2-day diff without mutating storage
  const hBanked = createHarness({
    initialStore: {
      footy_v2_top_transfers: baseGameRec,
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 1,
        lastPlayedDate: d2,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  assert.strictEqual(new hBanked.FootyUI.FootyStorage('top_transfers').getStreak(), 5);
  assert.strictEqual(
    JSON.parse(hBanked.localStore.get('footy_v2_arcade_streak')).freezes,
    1,
    'Reading getStreak must not consume banked freeze'
  );

  // Frozen yesterday bridges 2-day diff
  const hFrozen = createHarness({
    initialStore: {
      footy_v2_top_transfers: baseGameRec,
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 0,
        lastPlayedDate: d2,
        frozenDates: [d1],
        repairedDates: [],
      }),
    },
  });
  assert.strictEqual(new hFrozen.FootyUI.FootyStorage('top_transfers').getStreak(), 5);

  // 0 freezes and unprotected yesterday returns 0
  const hBroken = createHarness({
    initialStore: {
      footy_v2_top_transfers: baseGameRec,
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 5,
        best: 5,
        freezes: 0,
        lastPlayedDate: d2,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  assert.strictEqual(new hBroken.FootyUI.FootyStorage('top_transfers').getStreak(), 0);
});

test('renders EN & ES comeback banners, streak pills, dynamic CTA targets, and synced dismissal across lobby and stats modal', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const days = [-6, -5, -4, -3, -2].map((delta) => shift(today, delta));
  const d2 = days[days.length - 1];

  const makeStore = (freezes, extra = {}) => ({
    footy_v2_top_transfers: JSON.stringify({
      played: 5,
      won: 5,
      streak: 5,
      bestStreak: 5,
      lastPlayedDate: d2,
      lastPuzzleNum: 104,
      history: Object.fromEntries(
        days.map((date, idx) => [String(100 + idx), { won: true, score: 5, maxScore: 5, date }])
      ),
    }),
    footy_v2_arcade_streak: JSON.stringify({
      version: 1,
      current: 5,
      best: 14,
      freezes,
      lastPlayedDate: d2,
      lastEarnedAtStreak: 5,
      frozenDates: [],
      repairedDates: [],
    }),
    ...extra,
  });

  // 1) EN freeze_ready in lobby + stats modal
  const hEnFreeze = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: makeStore(1),
  });
  const stripEn = hEnFreeze.document.createElement('div');
  stripEn.id = 'fa-daily-progress-strip';
  hEnFreeze.document.body.appendChild(stripEn);

  hEnFreeze.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  assert.ok(
    stripEn.innerHTML.includes('5-DAY STREAK · FREEZE READY'),
    'EN lobby streak pill must show 5-DAY STREAK · FREEZE READY'
  );
  const lobbyBannerEn = hEnFreeze.document.getElementById('fa-streak-risk-banner');
  assert.ok(lobbyBannerEn, 'EN lobby comeback banner must render for freeze_ready');
  assert.ok(
    lobbyBannerEn.className.includes('fa-streak-risk-banner--frost'),
    'freeze_ready banner must use frost accent class'
  );
  assert.ok(
    lobbyBannerEn.innerHTML.includes('Play Today to Save'),
    'freeze_ready banner must include Play Today to Save CTA'
  );
  assert.ok(
    /href="\/games\/[a-z_]+\.html"/.test(lobbyBannerEn.innerHTML),
    'freeze_ready CTA must link to an unplayed daily game'
  );

  hEnFreeze.FootyUI.openStatsModal('lobby');
  const statsModalEn = hEnFreeze.document.getElementById('stats-modal');
  assert.ok(
    statsModalEn.innerHTML.includes('id="stats-val-arcadestreak"') &&
      statsModalEn.innerHTML.includes('>5<'),
    'Stats modal must show recoverable 5-day streak'
  );
  assert.ok(
    statsModalEn.innerHTML.includes('Freeze Ready'),
    'Stats modal must show Freeze Ready status tag'
  );
  assert.ok(
    statsModalEn.innerHTML.includes('Play Today to Save'),
    'Stats modal must show Play Today to Save CTA'
  );

  // Dismissing in stats modal removes both banners and persists for today
  statsModalEn.querySelector('#stats-streak-risk-dismiss-btn').click();
  assert.strictEqual(hEnFreeze.FootyUI.isStreakRiskDismissedToday(), true);
  assert.strictEqual(
    hEnFreeze.document.body.children.includes(lobbyBannerEn),
    false,
    'Dismissing stats modal comeback banner must also remove lobby banner'
  );
  hEnFreeze.FootyUI.closeStatsModal();

  // 2) ES repair_available with yesterday's top_transfers archive already played -> skips to next game _d1.html
  const yNumTopTransfers = hEnFreeze.FootyUI.getGamePuzzleNum('top_transfers', d1);
  const hEsRepair = createHarness({
    pathname: '/es/index.html',
    includeLobby: true,
    initialStore: makeStore(0, {
      footy_v2_top_transfers: JSON.stringify({
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d2,
        lastPuzzleNum: 104,
        history: {
          ...Object.fromEntries(
            days.map((date, idx) => [String(100 + idx), { won: true, score: 5, maxScore: 5, date }])
          ),
          [`bit_${yNumTopTransfers}`]: { won: true, score: 5, maxScore: 5, date: today },
        },
      }),
    }),
  });
  const stripEs = hEsRepair.document.createElement('div');
  stripEs.id = 'fa-daily-progress-strip';
  hEsRepair.document.body.appendChild(stripEs);

  hEsRepair.FootyLobby.renderDailyProgressStrip({ lang: 'es' });
  assert.ok(
    stripEs.innerHTML.includes('RACHA DE 5 DÍAS · REPARABLE'),
    'ES lobby streak pill must show RACHA DE 5 DÍAS · REPARABLE'
  );
  const lobbyBannerEs = hEsRepair.document.getElementById('fa-streak-risk-banner');
  assert.ok(lobbyBannerEs, 'ES lobby comeback banner must render for repair_available');
  assert.ok(
    lobbyBannerEs.className.includes('fa-streak-risk-banner--repair'),
    'repair_available banner must use warm-amber repair class'
  );
  assert.ok(
    lobbyBannerEs.innerHTML.includes('Reparar puzzle de ayer'),
    'ES repair_available banner must include Reparar puzzle de ayer CTA'
  );
  assert.ok(
    lobbyBannerEs.innerHTML.includes('href="/es/games/transfer_destination_d1.html"'),
    'ES repair CTA must skip already-played top_transfers _d1 and target /es/games/transfer_destination_d1.html'
  );

  const esStatsData = hEsRepair.FootyUI.computeLobbyStatsData();
  assert.strictEqual(esStatsData.comebackStatus, 'repair_available');
  assert.strictEqual(esStatsData.displayArcadeStreak, 5);
  assert.strictEqual(esStatsData.comebackCta.href, '/es/games/transfer_destination_d1.html');

  hEsRepair.FootyUI.openStatsModal('lobby');
  const statsModalEs = hEsRepair.document.getElementById('stats-modal');
  assert.ok(
    statsModalEs.innerHTML.includes('Reparable'),
    'ES stats modal must display Reparable status tag'
  );
  assert.ok(
    statsModalEs.innerHTML.includes('Reparar puzzle de ayer'),
    'ES stats modal must display Reparar puzzle de ayer CTA'
  );
  assert.ok(
    statsModalEs.innerHTML.includes('href="/es/games/transfer_destination_d1.html"'),
    'ES stats modal CTA must link to unplayed /es/games/transfer_destination_d1.html'
  );
  hEsRepair.FootyUI.closeStatsModal();

  // 3) ES freeze_ready pill check
  const hEsFreeze = createHarness({
    pathname: '/es/index.html',
    includeLobby: true,
    initialStore: makeStore(1),
  });
  const stripEsFreeze = hEsFreeze.document.createElement('div');
  stripEsFreeze.id = 'fa-daily-progress-strip';
  hEsFreeze.document.body.appendChild(stripEsFreeze);
  hEsFreeze.FootyLobby.renderDailyProgressStrip({ lang: 'es' });
  assert.ok(
    stripEsFreeze.innerHTML.includes('RACHA DE 5 DÍAS · ESCUDO LISTO'),
    'ES lobby streak pill must show RACHA DE 5 DÍAS · ESCUDO LISTO'
  );
  const bannerEsFreeze = hEsFreeze.document.getElementById('fa-streak-risk-banner');
  assert.ok(
    bannerEsFreeze.innerHTML.includes('Jugar hoy para salvar'),
    'ES freeze_ready banner must include Jugar hoy para salvar CTA'
  );
});

test('persists repair_available in Lobby/Stats and renders compact post-game modal repair strip (EN & ES) with mode/dismissal guards', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const days = [-6, -5, -4, -3, -2].map((delta) => shift(today, delta));

  const makePostTodayStore = (hRef) => {
    const todayNum = hRef.FootyUI.getGamePuzzleNum('top_transfers', today);
    return {
      footy_v2_top_transfers: JSON.stringify({
        played: 6,
        won: 6,
        streak: 1,
        bestStreak: 5,
        lastPlayedDate: today,
        lastPuzzleNum: todayNum,
        history: {
          ...Object.fromEntries(
            days.map((date, idx) => [String(100 + idx), { won: true, score: 5, maxScore: 5, date }])
          ),
          [String(todayNum)]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 1,
        best: 5,
        freezes: 0,
        lastPlayedDate: today,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      }),
    };
  };

  // 1) EN Lobby + Stats after today's first play
  const hRef = createHarness({ pathname: '/index.html' });
  const postTodayStore = makePostTodayStore(hRef);

  const hLobbyEn = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: postTodayStore,
  });
  const stripEn = hLobbyEn.document.createElement('div');
  stripEn.id = 'fa-daily-progress-strip';
  hLobbyEn.document.body.appendChild(stripEn);
  hLobbyEn.FootyLobby.renderDailyProgressStrip({ lang: 'en' });

  assert.ok(
    stripEn.innerHTML.includes('5-DAY STREAK · REPAIRABLE'),
    'EN lobby progress strip must keep 5-DAY STREAK · REPAIRABLE after today first play'
  );
  const lobbyBannerEn = hLobbyEn.document.getElementById('fa-streak-risk-banner');
  assert.ok(lobbyBannerEn, 'EN lobby comeback banner must stay visible after today first play');
  assert.ok(
    lobbyBannerEn.innerHTML.includes('Your 5-day Played Streak can be repaired!'),
    'EN lobby comeback banner must display recoverableStreak (5)'
  );

  const statsDataEn = hLobbyEn.FootyUI.computeLobbyStatsData();
  assert.strictEqual(statsDataEn.playedTodayCount, 1);
  assert.strictEqual(statsDataEn.comebackStatus, 'repair_available');
  assert.strictEqual(statsDataEn.displayArcadeStreak, 5);
  assert.ok(statsDataEn.comebackCta?.href?.endsWith('_d1.html'));

  hLobbyEn.FootyUI.openStatsModal('lobby');
  const statsModalEn = hLobbyEn.document.getElementById('stats-modal');
  assert.ok(
    statsModalEn.innerHTML.includes('id="stats-streak-comeback-cta"'),
    'Stats modal must keep comeback repair CTA visible after today first play'
  );
  hLobbyEn.FootyUI.closeStatsModal();

  // 2) Direct-to-game post-game modal repair strip in EN & ES + telemetry
  for (const cfg of [
    {
      lang: 'en',
      pathname: '/games/top_transfers.html',
      prompt: 'Restore your 5-day streak',
      cta: 'Repair Yesterday',
      hrefPrefix: '/games/',
    },
    {
      lang: 'es',
      pathname: '/es/games/top_transfers.html',
      prompt: 'Restaura tu racha de 5 días',
      cta: 'Reparar ayer',
      hrefPrefix: '/es/games/',
    },
  ]) {
    const hGame = createHarness({
      pathname: cfg.pathname,
      initialStore: postTodayStore,
    });
    const tracked = [];
    const origTrack = hGame.FootyUI.trackEvent;
    hGame.FootyUI.trackEvent = (name, params) => {
      tracked.push({ name, params });
      return origTrack?.(name, params);
    };

    const modalEl = hGame.document.createElement('div');
    modalEl.id = 'result-modal';
    modalEl.className = 'hidden';
    const cardEl = hGame.document.createElement('div');
    cardEl.className = 'fa-modal-card';
    modalEl.appendChild(cardEl);
    hGame.document.body.appendChild(modalEl);

    const modal = new hGame.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
      bestStreak: 5,
      gameId: 'top_transfers',
      skipConfetti: true,
    });

    const row = hGame.document.getElementById('modal-arcade-streak-row');
    assert.ok(row, `${cfg.lang} post-game modal must render #modal-arcade-streak-row`);
    assert.ok(
      row.innerHTML.includes('id="modal-arcade-repair-strip"'),
      `${cfg.lang} post-game modal must render #modal-arcade-repair-strip`
    );
    assert.ok(
      row.innerHTML.includes(cfg.prompt),
      `${cfg.lang} repair strip must include "${cfg.prompt}"`
    );
    assert.ok(
      row.innerHTML.includes(cfg.cta),
      `${cfg.lang} repair strip must include "${cfg.cta}"`
    );
    assert.ok(
      new RegExp(`href="${cfg.hrefPrefix}[a-z_]+_d1\\.html"`).test(row.innerHTML),
      `${cfg.lang} repair CTA must link to an unplayed yesterday _d1.html puzzle`
    );

    // Hidden in Pass-and-Play mode
    modal.show({
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
      bestStreak: 5,
      gameId: 'top_transfers',
      isPassAndPlay: true,
      skipConfetti: true,
    });
    assert.ok(
      !row.innerHTML.includes('id="modal-arcade-repair-strip"'),
      `${cfg.lang} repair strip must hide during Pass-and-Play mode`
    );

    // Hidden on archive play
    modal.show({
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
      bestStreak: 5,
      gameId: 'top_transfers',
      isBackInTime: true,
      skipConfetti: true,
    });
    assert.ok(
      !row.innerHTML.includes('id="modal-arcade-repair-strip"'),
      `${cfg.lang} repair strip must hide during archive plays`
    );

    // Hidden after daily dismissal
    hGame.FootyUI.dismissStreakRiskBanner(today);
    modal.show({
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
      bestStreak: 5,
      gameId: 'top_transfers',
      skipConfetti: true,
    });
    assert.ok(
      !row.innerHTML.includes('id="modal-arcade-repair-strip"'),
      `${cfg.lang} repair strip must hide after streak alert is dismissed today`
    );
  }
});

// ────────────────────────────────────────────────────────
// 8. Backup restore during freeze_ready gap preserves recoverable streak
// ────────────────────────────────────────────────────────
test('restoreBackup preserves freeze_ready streak in both replace and merge modes across freeze play and next-day play', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const d1 = shift(today, -1);
  const d2 = shift(today, -2);
  const tomorrow = shift(today, 1);

  const buildHistory = (startOffset, length) => {
    const history = {};
    for (let i = 0; i < length; i++) {
      const pNum = 100 - i;
      history[pNum] = {
        won: true,
        score: 5,
        maxScore: 5,
        date: shift(today, -(startOffset + i)),
      };
    }
    return history;
  };

  const makeFreezeReadyPayload = () => ({
    v: 1,
    app: 'playmaker',
    exportedAt: `${today}T12:00:00.000Z`,
    keys: {
      footy_v2_top_transfers: {
        played: 10,
        won: 10,
        streak: 10,
        bestStreak: 10,
        lastPlayedDate: d2,
        lastPuzzleNum: 100,
        history: buildHistory(2, 10),
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 10,
        best: 10,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    },
  });

  for (const mode of ['replace', 'merge']) {
    const initialStore =
      mode === 'merge'
        ? {
            footy_v2_arcade_streak: JSON.stringify({
              version: 1,
              current: 0,
              best: 3,
              freezes: 0,
              lastPlayedDate: shift(today, -20),
              lastEarnedAtStreak: 0,
              frozenDates: [],
              repairedDates: [],
            }),
          }
        : {};
    const h = createHarness({ initialStore });
    const res = h.FootyUI.restoreBackup(makeFreezeReadyPayload(), { mode });
    assert.strictEqual(res.ok, true, `${mode} restore must succeed`);

    const stored = h.FootyUI.getArcadeStreakState();
    assert.strictEqual(
      stored.current,
      10,
      `${mode} restore during freeze_ready gap must persist recoverable streak 10`
    );
    assert.strictEqual(stored.freezes, 1);
    assert.strictEqual(stored.lastPlayedDate, d2);
    assert.strictEqual(stored.lastEarnedAtStreak, 10);

    // UI metrics must still show currentArcadeStreak: 0 with freeze_ready until today is played
    const prePlayMetrics = h.FootyUI.computeArcadeStreakMetrics(
      [JSON.parse(h.localStore.get('footy_v2_top_transfers'))],
      today
    );
    assert.strictEqual(prePlayMetrics.currentArcadeStreak, 0);
    assert.strictEqual(prePlayMetrics.comebackStatus, 'freeze_ready');
    assert.strictEqual(prePlayMetrics.recoverableStreak, 10);

    // Playing today consumes the freeze and continues the streak to 11
    const todayPlay = h.FootyUI.recordArcadeDailyPlay(today);
    assert.strictEqual(todayPlay.freezeUsed, true, `${mode}: today play must consume freeze`);
    assert.strictEqual(todayPlay.freezes, 0);
    assert.strictEqual(todayPlay.current, 11, `${mode}: streak must continue from 10 to 11`);
    assert.strictEqual(todayPlay.best, 11);
    assert.strictEqual(todayPlay.lastEarnedAtStreak, 10);
    assert.ok(todayPlay.frozenDates.includes(d1));

    // Playing tomorrow continues to 12 and keeps lastEarnedAtStreak intact at 10
    const nextDayPlay = h.FootyUI.recordArcadeDailyPlay(tomorrow);
    assert.strictEqual(nextDayPlay.freezeUsed, false);
    assert.strictEqual(nextDayPlay.current, 12);
    assert.strictEqual(nextDayPlay.best, 12);
    assert.strictEqual(
      nextDayPlay.lastEarnedAtStreak,
      10,
      `${mode}: next-day play must preserve lastEarnedAtStreak`
    );
  }

  // Edge case: repair_available (diff === 2, freezes === 0) must still persist current as 0
  const hRepair = createHarness();
  const repairPayload = makeFreezeReadyPayload();
  repairPayload.keys.footy_v2_arcade_streak.freezes = 0;
  assert.strictEqual(hRepair.FootyUI.restoreBackup(repairPayload, { mode: 'replace' }).ok, true);
  assert.strictEqual(
    hRepair.FootyUI.getArcadeStreakState().current,
    0,
    'repair_available restore must save current as 0'
  );

  // Edge case: frozen_grace (yesterday already frozen) persists gapStreak and does not spend a second freeze
  const hGrace = createHarness();
  const gracePayload = makeFreezeReadyPayload();
  gracePayload.keys.footy_v2_arcade_streak.frozenDates = [d1];
  assert.strictEqual(hGrace.FootyUI.restoreBackup(gracePayload, { mode: 'replace' }).ok, true);
  assert.strictEqual(hGrace.FootyUI.getArcadeStreakState().current, 10);
  const gracePlay = hGrace.FootyUI.recordArcadeDailyPlay(today);
  assert.strictEqual(gracePlay.freezeUsed, false, 'frozen_grace must not spend a second freeze');
  assert.strictEqual(gracePlay.freezes, 1);
  assert.strictEqual(gracePlay.current, 11);

  // Edge case: diff > 2 resets streak to 1 and lastEarnedAtStreak to 0 without spending a freeze
  const hBroken = createHarness();
  assert.strictEqual(
    hBroken.FootyUI.restoreBackup(makeFreezeReadyPayload(), { mode: 'replace' }).ok,
    true
  );
  const brokenPlay = hBroken.FootyUI.recordArcadeDailyPlay(tomorrow);
  assert.strictEqual(brokenPlay.freezeUsed, false, 'diff > 2 must not spend a freeze');
  assert.strictEqual(brokenPlay.freezes, 1);
  assert.strictEqual(brokenPlay.current, 1);
  assert.strictEqual(brokenPlay.lastEarnedAtStreak, 0);
});

// ────────────────────────────────────────────────────────
// 11. Unified 1-day streak riskTier ('day1_nudge') across streak-core, stats, and lobby
// ────────────────────────────────────────────────────────
test('exposes unified riskTier (day1_nudge / at_risk / none) and renders Day-2 habit nudge across EN, ES, PT with synced dismissal and comeback precedence', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (n) => {
    const [y, m, d] = today.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  };
  const d1 = shift(-1);
  const d2 = shift(-2);

  const day1Store = {
    footy_v2_top_transfers: JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: d1,
      lastPuzzleNum: 10,
      history: { 10: { won: true, score: 5, maxScore: 5, date: d1 } },
    }),
    footy_v2_arcade_streak: JSON.stringify({
      version: 1,
      current: 1,
      best: 1,
      freezes: 0,
      lastPlayedDate: d1,
      lastEarnedAtStreak: 0,
      frozenDates: [],
      repairedDates: [],
    }),
  };

  // 1. Unified metrics & lobby summary agree on 1-day streak -> isAtRisk: true, riskTier: 'day1_nudge'
  const hEn = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: day1Store,
  });
  const mDay1 = hEn.FootyUI.computeArcadeStreakMetrics(
    [{ played: 1, won: 1, lastPlayedDate: d1, history: { 10: { won: true, date: d1 } } }],
    today
  );
  assert.strictEqual(mDay1.currentArcadeStreak, 1);
  assert.strictEqual(mDay1.playedToday, false);
  assert.strictEqual(
    mDay1.isAtRisk,
    true,
    '1-day streak with 0 games today must have isAtRisk=true'
  );
  assert.strictEqual(mDay1.riskTier, 'day1_nudge');

  const lobbySummary = hEn.FootyLobby.calculateArcadeStreakSummary();
  assert.strictEqual(lobbySummary.currentArcadeStreak, 1);
  assert.strictEqual(lobbySummary.isAtRisk, true);
  assert.strictEqual(lobbySummary.riskTier, 'day1_nudge');

  const statsData = hEn.FootyUI.computeLobbyStatsData();
  assert.strictEqual(statsData.isStreakAtRisk, true);
  assert.strictEqual(statsData.streakRiskTier, 'day1_nudge');

  // 2. Lobby & Stats modal render Day-2 habit banner with modifier class and EN copy
  const strip = hEn.document.createElement('div');
  strip.id = 'fa-daily-progress-strip';
  hEn.document.body.appendChild(strip);
  hEn.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  const lobbyBanner = hEn.document.getElementById('fa-streak-risk-banner');
  assert.ok(lobbyBanner, 'Lobby must render #fa-streak-risk-banner for 1-day streak');
  assert.ok(
    lobbyBanner.className.includes('fa-streak-risk-banner--day1'),
    'Lobby Day-2 banner must include .fa-streak-risk-banner--day1'
  );
  assert.strictEqual(lobbyBanner.getAttribute('data-risk-tier'), 'day1_nudge');
  assert.ok(
    lobbyBanner.innerHTML.includes('Make it a 2-day streak today!'),
    'Lobby Day-2 banner must render EN habit title'
  );
  assert.ok(
    lobbyBanner.innerHTML.includes('1-day streak yesterday') &&
      !lobbyBanner.innerHTML.includes('{resetTime}'),
    'Lobby Day-2 banner must interpolate resetTime without broken placeholders'
  );
  assert.ok(lobbyBanner.innerHTML.includes('id="fa-streak-risk-play-btn"'));
  assert.ok(lobbyBanner.innerHTML.includes('id="fa-streak-risk-remind-btn"'));

  hEn.FootyUI.openStatsModal('lobby');
  const statsModal = hEn.document.getElementById('stats-modal');
  assert.ok(statsModal.innerHTML.includes('id="stats-streak-risk-banner"'));
  assert.ok(statsModal.innerHTML.includes('fa-streak-risk-banner--day1'));
  assert.ok(statsModal.innerHTML.includes('data-risk-tier="day1_nudge"'));
  assert.ok(statsModal.innerHTML.includes('data-banner-variant="day1_nudge"'));
  assert.ok(statsModal.innerHTML.includes('Make it a 2-day streak today!'));
  assert.ok(statsModal.innerHTML.includes('id="stats-streak-risk-remind-btn"'));

  // Dismissing from Stats modal removes both banners for the UTC day
  statsModal.querySelector('#stats-streak-risk-dismiss-btn').click();
  assert.strictEqual(hEn.FootyUI.isStreakRiskDismissedToday(), true);
  assert.strictEqual(
    hEn.document.body.children.includes(lobbyBanner),
    false,
    'Dismissing Stats Day-2 banner must also detach lobby banner'
  );

  // 3. ES & PT copy check (singular "1 día" / "1 dia", no broken placeholders)
  for (const [locale, expectedTitle, expectedDescSub] of [
    ['es', '¡Consigue hoy una racha de 2 días!', 'racha de 1 día'],
    ['pt', 'Chegue a 2 dias seguidos hoje!', 'sequência de 1 dia'],
  ]) {
    const hLoc = createHarness({
      pathname: locale === 'es' ? '/es/index.html' : '/pt/index.html',
      includeLobby: true,
      initialStore: day1Store,
    });
    const locStrip = hLoc.document.createElement('div');
    locStrip.id = 'fa-daily-progress-strip';
    hLoc.document.body.appendChild(locStrip);
    hLoc.FootyLobby.renderDailyProgressStrip({ lang: locale });
    const locBanner = hLoc.document.getElementById('fa-streak-risk-banner');
    assert.ok(locBanner, `${locale}: expected #fa-streak-risk-banner for 1-day streak`);
    assert.ok(
      locBanner.innerHTML.includes(expectedTitle),
      `${locale}: expected Day-2 title "${expectedTitle}"`
    );
    assert.ok(
      locBanner.innerHTML.includes(expectedDescSub) && !locBanner.innerHTML.includes('{resetTime}'),
      `${locale}: expected grammatically singular Day-2 description with interpolated resetTime`
    );
  }

  // 4. Active reminder hides Remind Me button on both Lobby and Stats modal
  const hRem = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: {
      ...day1Store,
      footy_v2_reminder_prefs: JSON.stringify({ addedAt: '2026-12-22T18:00:00Z', time: '18:00' }),
    },
  });
  const remStrip = hRem.document.createElement('div');
  remStrip.id = 'fa-daily-progress-strip';
  hRem.document.body.appendChild(remStrip);
  hRem.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  assert.strictEqual(
    hRem.document
      .getElementById('fa-streak-risk-banner')
      .innerHTML.includes('fa-streak-risk-remind-btn'),
    false,
    'Lobby Day-2 banner must hide Remind Me when reminder is already active'
  );
  hRem.FootyUI.openStatsModal('lobby');
  assert.strictEqual(
    hRem.document.getElementById('stats-modal').innerHTML.includes('stats-streak-risk-remind-btn'),
    false,
    'Stats modal Day-2 banner must hide Remind Me when reminder is already active'
  );

  // 5. Brand-new Day-1 visitor (streak === 0) and played-today player see no banner
  const hNew = createHarness({ pathname: '/index.html', includeLobby: true });
  const mNew = hNew.FootyUI.computeArcadeStreakMetrics([], today);
  assert.strictEqual(mNew.isAtRisk, false);
  assert.strictEqual(mNew.riskTier, 'none');
  const newStrip = hNew.document.createElement('div');
  newStrip.id = 'fa-daily-progress-strip';
  hNew.document.body.appendChild(newStrip);
  hNew.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  assert.strictEqual(hNew.document.getElementById('fa-streak-risk-banner'), null);

  const hPlayedToday = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 11,
        history: { 11: { won: true, score: 5, maxScore: 5, date: today } },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 1,
        best: 1,
        freezes: 0,
        lastPlayedDate: today,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      }),
    },
  });
  const mPlayed = hPlayedToday.FootyUI.computeArcadeStreakMetrics(
    [{ played: 1, won: 1, lastPlayedDate: today, history: { 11: { won: true, date: today } } }],
    today
  );
  assert.strictEqual(mPlayed.isAtRisk, false);
  assert.strictEqual(mPlayed.riskTier, 'none');
  const playedStrip = hPlayedToday.document.createElement('div');
  playedStrip.id = 'fa-daily-progress-strip';
  hPlayedToday.document.body.appendChild(playedStrip);
  hPlayedToday.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  assert.strictEqual(hPlayedToday.document.getElementById('fa-streak-risk-banner'), null);

  // 6. Comeback (frozen_grace / repair_available) takes precedence over day1_nudge for 1-day streak
  const hGrace = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: d2,
        lastPuzzleNum: 9,
        history: { 9: { won: true, score: 5, maxScore: 5, date: d2 } },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 1,
        best: 1,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [d1],
        repairedDates: [],
      }),
    },
  });
  const graceStrip = hGrace.document.createElement('div');
  graceStrip.id = 'fa-daily-progress-strip';
  hGrace.document.body.appendChild(graceStrip);
  hGrace.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  const graceBanner = hGrace.document.getElementById('fa-streak-risk-banner');
  assert.ok(graceBanner.className.includes('fa-streak-risk-banner--frost'));
  assert.strictEqual(graceBanner.getAttribute('data-comeback-status'), 'frozen_grace');
  assert.strictEqual(graceBanner.className.includes('fa-streak-risk-banner--day1'), false);
});

test('exposes sorted playedDates in computeArcadeStreakMetrics and opens Calendar view from lobby streak pill button', () => {
  const today = new Date().toISOString().slice(0, 10);
  const d1 = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const d2 = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);

  const h = createHarness({
    pathname: '/index.html',
    includeLobby: true,
    initialStore: {
      footy_v2_top_transfers: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: today,
        lastPuzzleNum: 12,
        history: {
          11: { won: true, score: 5, maxScore: 5, date: d2 },
          12: { won: true, score: 5, maxScore: 5, date: today },
        },
      }),
      footy_v2_arcade_streak: JSON.stringify({
        version: 1,
        current: 3,
        best: 3,
        freezes: 1,
        lastPlayedDate: today,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [d1],
      }),
    },
  });

  const metrics = h.FootyUI.computeArcadeStreakMetrics(
    [
      {
        played: 2,
        won: 2,
        lastPlayedDate: today,
        history: {
          11: { won: true, date: d2 },
          12: { won: true, date: today },
        },
      },
    ],
    today
  );
  assert.deepStrictEqual(
    Array.from(metrics.playedDates),
    [d2, d1, today],
    'computeArcadeStreakMetrics must return sorted unique playedDates including repaired dates'
  );

  const strip = h.document.createElement('div');
  strip.id = 'fa-daily-progress-strip';
  h.document.body.appendChild(strip);

  h.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
  assert.ok(
    strip.innerHTML.includes('<button id="fa-hub-arcade-streak-pill" type="button"') &&
      strip.innerHTML.includes('data-view="calendar"') &&
      strip.innerHTML.includes('data-entry-source="lobby_streak_pill"'),
    '#fa-hub-arcade-streak-pill must render as a button with data-view="calendar"'
  );

  const pillBtn =
    strip.querySelector('#fa-hub-arcade-streak-pill') ||
    h.document.getElementById('fa-hub-arcade-streak-pill');
  assert.ok(pillBtn, '#fa-hub-arcade-streak-pill button must be queryable');
  pillBtn.click();
  const modal = h.document.getElementById('stats-modal');
  assert.ok(
    modal && !modal.classList.contains('hidden'),
    'Clicking #fa-hub-arcade-streak-pill must open #stats-modal'
  );
  assert.ok(
    modal.innerHTML.includes('data-lobby-view="calendar"') &&
      modal.innerHTML.includes('id="stats-streak-calendar"'),
    'Clicking #fa-hub-arcade-streak-pill must open #stats-modal directly on the Calendar tab'
  );
  h.FootyUI.closeStatsModal();
});

test('syncs open Settings toggles, display-prefs event, and reminder controls after backup restore (including replace omitting prefs)', () => {
  const h = createHarness({ pathname: '/index.html' });
  const receivedPrefsEvents = [];
  h.window.addEventListener('footy:display-prefs-changed', (ev) => {
    receivedPrefsEvents.push(ev?.detail || null);
  });

  h.FootyUI.openSettingsModal();
  const darkToggle = h.document.getElementById('fa-toggle-dark-theme');
  const hcToggle = h.document.getElementById('fa-toggle-high-contrast');
  const sfxToggle = h.document.getElementById('fa-toggle-sound-effects');
  const timeInput = h.document.getElementById('fa-reminder-time-input');
  const gcalBtn = h.document.getElementById('fa-reminder-gcal-btn');
  const reminderBadge = h.document.getElementById('fa-reminder-status-badge');
  const backupInput = h.document.getElementById('fa-backup-code-input');
  const restoreBtn = h.document.getElementById('fa-backup-restore-btn');
  const replaceRadio = h.document.getElementById('fa-backup-mode-replace');

  // 1. Restore a payload that changes display prefs and reminder prefs
  const restorePayload = JSON.stringify({
    v: 1,
    app: 'playmaker',
    exportedAt: '2026-12-31T10:00:00.000Z',
    keys: {
      footy_v2_display_prefs: { theme: 'dark', contrast: 'high', sound: 'off' },
      footy_v2_reminder_prefs: { time: '19:45', addedAt: '2026-12-31T10:00:00.000Z' },
    },
  });
  backupInput.value = restorePayload;
  restoreBtn.click();

  assert.strictEqual(darkToggle.getAttribute('aria-checked'), 'true');
  assert.strictEqual(hcToggle.getAttribute('aria-checked'), 'true');
  assert.strictEqual(sfxToggle.getAttribute('aria-checked'), 'false');
  assert.strictEqual(timeInput.value, '19:45');
  assert.ok(
    String(gcalBtn.getAttribute('href') || '').includes('T194500'),
    'Google Calendar href must update to restored reminder time 19:45'
  );
  assert.strictEqual(
    reminderBadge.classList.contains('hidden'),
    false,
    'Active reminder status badge must become visible after restore'
  );
  assert.strictEqual(receivedPrefsEvents.length, 1);
  assert.deepStrictEqual(
    { ...receivedPrefsEvents[0] },
    {
      theme: 'dark',
      contrast: 'high',
      sound: 'off',
    }
  );

  // 2. Replace-mode restore omitting display and reminder prefs must reset stale in-memory state to defaults
  replaceRadio.checked = true;
  const minimalReplacePayload = JSON.stringify({
    v: 1,
    app: 'playmaker',
    exportedAt: '2026-12-31T11:00:00.000Z',
    keys: {
      footy_v2_top_transfers: { played: 1, won: 1, streak: 1, bestStreak: 1, history: {} },
    },
  });
  backupInput.value = minimalReplacePayload;
  restoreBtn.click(); // first click asks for replace confirmation
  restoreBtn.click(); // second click confirms replace

  assert.strictEqual(h.localStore.has('footy_v2_display_prefs'), false);
  assert.strictEqual(h.localStore.has('footy_v2_reminder_prefs'), false);
  assert.deepStrictEqual(
    { ...h.FootyUI.getDisplayPrefs() },
    { theme: 'light', contrast: 'default', sound: 'on' }
  );
  assert.deepStrictEqual({ ...h.FootyUI.getReminderPrefs() }, { time: '09:00', addedAt: null });
  assert.strictEqual(darkToggle.getAttribute('aria-checked'), 'false');
  assert.strictEqual(hcToggle.getAttribute('aria-checked'), 'false');
  assert.strictEqual(sfxToggle.getAttribute('aria-checked'), 'true');
  assert.strictEqual(timeInput.value, '09:00');
  assert.ok(
    String(gcalBtn.getAttribute('href') || '').includes('T090000'),
    'Google Calendar href must reset to default 09:00 after replace omitting reminder prefs'
  );
  assert.strictEqual(
    reminderBadge.classList.contains('hidden'),
    true,
    'Reminder status badge must hide when replace mode removes reminder prefs'
  );
  assert.strictEqual(receivedPrefsEvents.length, 2);
  assert.deepStrictEqual(
    { ...receivedPrefsEvents[1] },
    {
      theme: 'light',
      contrast: 'default',
      sound: 'on',
    }
  );
  h.FootyUI.closeSettingsModal();
});

test('shows localized EN/ES/PT manual-copy warning on clipboard fallback and tracks clipboard_unavailable', () => {
  const locales = [
    { pathname: '/index.html', lang: 'en', mode: 'reject' },
    { pathname: '/es/index.html', lang: 'es', mode: 'reject' },
    { pathname: '/pt/index.html', lang: 'pt', mode: 'missing' },
  ];

  for (const tc of locales) {
    const h = createHarness({
      pathname: tc.pathname,
      initialStore: {
        footy_v2_top_transfers: JSON.stringify({ played: 1, won: 1, streak: 1, history: {} }),
        playmaker_cookie_consent: 'granted',
      },
    });
    const sentEvents = [];
    h.window.gtag = (_cmd, eventName, params) => {
      if (_cmd === 'event') sentEvents.push({ eventName, ...(params || {}) });
    };
    if (tc.mode === 'reject') {
      h.window.navigator.clipboard = {
        writeText: () => ({
          then(_onFulfilled, onRejected) {
            onRejected(new Error('NotAllowedError'));
          },
        }),
      };
    } else {
      delete h.window.navigator.clipboard;
    }

    h.FootyUI.openSettingsModal();
    const copyBtn = h.document.getElementById('fa-backup-copy-btn');
    const backupInput = h.document.getElementById('fa-backup-code-input');
    const statusEl = h.document.getElementById('fa-backup-status');

    copyBtn.click();

    const expectedFallbackMsg = h.window.FootyI18n.t('backup_copy_fallback');
    assert.ok(
      expectedFallbackMsg && expectedFallbackMsg !== 'backup_copy_fallback',
      `Missing ${tc.lang} translation for backup_copy_fallback`
    );
    assert.ok(
      String(backupInput.value || '').startsWith('PM1.'),
      `Expected backup code in textarea on ${tc.lang} clipboard fallback`
    );
    assert.strictEqual(h.document.activeElement, backupInput);
    assert.strictEqual(backupInput.selected, true);
    assert.strictEqual(statusEl.textContent, expectedFallbackMsg);
    assert.strictEqual(statusEl.classList.contains('is-warn'), true);
    assert.strictEqual(statusEl.classList.contains('is-success'), false);

    // Ensure no false success event is logged; clipboard_unavailable error is logged instead
    assert.strictEqual(
      sentEvents.some((ev) => ev?.eventName === 'backup_export'),
      false,
      'Clipboard fallback must not track backup_export success'
    );
    const errEvent = sentEvents.find(
      (ev) => ev?.eventName === 'backup_export_error' && ev?.method === 'code'
    );
    assert.ok(errEvent, `Expected backup_export_error event on ${tc.lang} clipboard fallback`);
    assert.strictEqual(errEvent.reason, 'clipboard_unavailable');
    h.FootyUI.closeSettingsModal();
  }
});

test('resets #fa-backup-file-input value after onload, onerror, and missing FileReader while preserving replace confirmation input', () => {
  const h = createHarness({ pathname: '/index.html' });
  h.FootyUI.openSettingsModal();

  const fileInput = h.document.getElementById('fa-backup-file-input');
  const backupInput = h.document.getElementById('fa-backup-code-input');
  const restoreBtn = h.document.getElementById('fa-backup-restore-btn');
  const replaceRadio = h.document.getElementById('fa-backup-mode-replace');
  const statusEl = h.document.getElementById('fa-backup-status');

  const validJson = JSON.stringify({
    v: 1,
    app: 'playmaker',
    exportedAt: '2026-12-31T10:00:00.000Z',
    keys: {
      footy_v2_top_transfers: { played: 2, won: 2, streak: 2, bestStreak: 2, history: {} },
    },
  });

  // 1. onload clears fileInput.value so the same file can be re-imported
  h.window.FileReader = function MockFileReader() {
    this.readAsText = () => {
      this.result = validJson;
      this.onload?.();
    };
  };
  fileInput.value = 'C:\\fakepath\\backup.json';
  fileInput.files = [{ name: 'backup.json' }];
  fileInput.dispatchEvent({ type: 'change', target: fileInput });
  assert.strictEqual(fileInput.value, '', 'fileInput.value must reset after reader.onload');
  assert.strictEqual(statusEl.classList.contains('is-success'), true);

  // Re-importing the exact same file works again
  fileInput.value = 'C:\\fakepath\\backup.json';
  fileInput.files = [{ name: 'backup.json' }];
  fileInput.dispatchEvent({ type: 'change', target: fileInput });
  assert.strictEqual(
    fileInput.value,
    '',
    'fileInput.value must reset on repeated same-file import'
  );
  assert.strictEqual(statusEl.classList.contains('is-success'), true);

  // 2. In replace mode, clearing fileInput.value keeps #fa-backup-code-input populated for confirmation click
  replaceRadio.checked = true;
  fileInput.value = 'C:\\fakepath\\backup.json';
  fileInput.files = [{ name: 'backup.json' }];
  fileInput.dispatchEvent({ type: 'change', target: fileInput });
  assert.strictEqual(
    fileInput.value,
    '',
    'fileInput.value must reset even during replace confirmation'
  );
  assert.strictEqual(
    backupInput.value,
    validJson,
    '#fa-backup-code-input must remain populated so confirmation click succeeds'
  );
  assert.strictEqual(statusEl.classList.contains('is-warn'), true);
  restoreBtn.click();
  assert.strictEqual(statusEl.classList.contains('is-success'), true);
  assert.strictEqual(backupInput.value, '');

  // 3. onerror clears fileInput.value
  h.window.FileReader = function MockErrorFileReader() {
    this.readAsText = () => {
      this.onerror?.();
    };
  };
  fileInput.value = 'C:\\fakepath\\broken.json';
  fileInput.files = [{ name: 'broken.json' }];
  fileInput.dispatchEvent({ type: 'change', target: fileInput });
  assert.strictEqual(fileInput.value, '', 'fileInput.value must reset after reader.onerror');
  assert.strictEqual(statusEl.classList.contains('is-error'), true);

  // 4. Missing FileReader branch clears fileInput.value
  h.window.FileReader = undefined;
  fileInput.value = 'C:\\fakepath\\unsupported.json';
  fileInput.files = [{ name: 'unsupported.json' }];
  fileInput.dispatchEvent({ type: 'change', target: fileInput });
  assert.strictEqual(
    fileInput.value,
    '',
    'fileInput.value must reset when FileReader is unavailable'
  );

  h.FootyUI.closeSettingsModal();
});

console.log(`\nAll ${passed} streak freeze, repair, backup, alert, and milestone tests passed!`);
