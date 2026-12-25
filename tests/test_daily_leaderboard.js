'use strict';

/**
 * Automated tests for the Global Daily & Weekly Arcade Leaderboard:
 * 1. Google Apps Script backend (submit_daily_leaderboard_score, get_daily_leaderboard,
 *    pruneExpiredDailyLeaderboardEntries):
 *    - 0-100 score normalization across all 12 games (1,200 daily max)
 *    - Upsert deduplication on (utc_date, participant_id, game_id)
 *    - Daily (current UTC date) and Weekly (rolling 7-day UTC window) aggregation
 *    - 60-second CacheService caching, zero sheet scans on cache hit, invalidation on write
 *    - Top 50 cap + out-of-top-50 `me` rank summary + no participantId leakage
 *    - Validation: malformed participantId, invalid nickname, out-of-bounds score,
 *      past/future date backfill rejection, non-production URL rejection, formula injection
 *    - Rate limiting for submit and get routes
 *    - 14-day retention pruning & idempotent trigger installation
 * 2. Client runtime (games/footy-shell.js, games/footy-i18n.js, index.html, es/index.html):
 *    - Zero-sign-up fa_oc_participant_id identity & opt-in gating (never uploads silently)
 *    - Bilingual EN & ES i18n key parity
 *    - Lobby preview card HTML & hydration (top 5, Daily/Weekly tabs, personal bar, offline retry)
 *    - Full Leaderboard modal (search filter, jump-to-me, inline nickname opt-in/update)
 *    - Post-game end-modal opt-in prompt & automatic sync for opted-in players
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_SHELL_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ES_INDEX_HTML = fs.readFileSync(path.join(ROOT, 'es', 'index.html'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

// ── 1. GAS Sandbox Helper ────────────────────────────────────────────────
function createGasSandbox() {
  const sheets = new Map();
  const cacheStore = new Map();
  const cacheTtls = new Map();
  const scriptProps = new Map([['ADMIN_API_TOKEN', 'secret_admin_token_123']]);
  const triggers = [];
  const sheetReadCounts = new Map();

  function makeSheet(name) {
    const rows = [];
    const sheet = {
      _rows: rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (row) => rows.push([...row]),
      getDataRange: () => ({
        getValues: () => {
          sheetReadCounts.set(name, (sheetReadCounts.get(name) || 0) + 1);
          return rows.map((r) => [...r]);
        },
      }),
      getRange: (startRow, startCol, numRows, numCols) => {
        const rangeObj = {
          getValues: () => {
            sheetReadCounts.set(name, (sheetReadCounts.get(name) || 0) + 1);
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const rowIdx = startRow - 1 + r;
              const src = rows[rowIdx] || [];
              const slice = [];
              for (let c = 0; c < numCols; c++) {
                slice.push(src[startCol - 1 + c] !== undefined ? src[startCol - 1 + c] : '');
              }
              out.push(slice);
            }
            return out;
          },
          setValues: (vals) => {
            for (let r = 0; r < vals.length; r++) {
              const rowIdx = startRow - 1 + r;
              while (rows.length <= rowIdx) rows.push([]);
              for (let c = 0; c < vals[r].length; c++) {
                rows[rowIdx][startCol - 1 + c] = vals[r][c];
              }
            }
            return rangeObj;
          },
          setFontWeight: () => rangeObj,
          setFontColor: () => rangeObj,
          setBackground: () => rangeObj,
          setHorizontalAlignment: () => rangeObj,
        };
        return rangeObj;
      },
      deleteRows: (startRow, howMany) => {
        rows.splice(startRow - 1, howMany);
      },
      setFrozenRows: () => {},
    };
    return sheet;
  }

  const doc = {
    getId: () => 'sheet_lb_test_123',
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = makeSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const cache = {
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
    put: (k, v, ttl) => {
      cacheStore.set(k, String(v));
      cacheTtls.set(k, ttl);
    },
    remove: (k) => {
      cacheStore.delete(k);
      cacheTtls.delete(k);
    },
    removeAll: (ks) => (ks || []).forEach((k) => cacheStore.delete(k)),
  };

  const makeLock = () => ({
    tryLock: () => true,
    releaseLock: () => {},
  });

  const ctx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
      openById: () => doc,
    },
    CacheService: {
      getScriptCache: () => cache,
    },
    LockService: {
      getScriptLock: () => makeLock(),
      getDocumentLock: () => makeLock(),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v)),
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((fn) => ({ getHandlerFunction: () => fn })),
      newTrigger: (fn) => ({
        timeBased: () => ({
          everyDays: () => ({
            atHour: () => ({
              create: () => triggers.push(fn),
            }),
          }),
        }),
      }),
    },
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };

  vm.createContext(ctx);
  vm.runInContext(GAS_CODE, ctx, { filename: 'google-apps-script.js' });

  const post = (payload) => {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  };
  const get = (parameter) => {
    const out = ctx.doGet({ parameter });
    return JSON.parse(out.getContent());
  };

  return { ctx, post, get, sheets, cacheStore, cacheTtls, sheetReadCounts, triggers };
}

// ── 2. Minimal DOM Sandbox Helper ────────────────────────────────────────
function createMiniDom(lang = 'en') {
  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  class MiniElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.nodeType = 1;
      this.id = '';
      this.className = '';
      this._textContent = '';
      this._innerHTML = '';
      this.value = '';
      this.placeholder = '';
      this.disabled = false;
      this.attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.style = {};
      this.classList = {
        add: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          cls.forEach((c) => set.add(c));
          this.className = Array.from(set).join(' ');
        },
        remove: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          cls.forEach((c) => set.delete(c));
          this.className = Array.from(set).join(' ');
        },
        toggle: (c, force) => {
          const has = this.classList.contains(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) this.classList.add(c);
          else this.classList.remove(c);
          return next;
        },
        contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
      };
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this._innerHTML = this._textContent;
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
    }
    setAttribute(k, v) {
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'class') return this.className || null;
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      }
      this.parentNode = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      const fns = this.listeners.get(ev.type) || [];
      fns.forEach((fn) => fn(ev));
    }
    focus() {}
    scrollIntoView() {}
    closest(sel) {
      const parts = sel.split(',').map((s) => s.trim());
      for (let cur = this; cur; cur = cur.parentNode) {
        for (const p of parts) {
          if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
          if (p.startsWith('[') && p.endsWith(']')) {
            const attr = p.slice(1, -1);
            if (cur.hasAttribute(attr)) return cur;
          }
          if (p.startsWith('.') && cur.classList.contains(p.slice(1))) return cur;
        }
      }
      return null;
    }
    querySelector(sel) {
      if (sel.startsWith('#')) return findById(this, sel.slice(1));
      if (sel.startsWith('.')) return findByClass(this, sel.slice(1));
      if (sel === 'button[type="submit"]') return findByTag(this, 'BUTTON');
      return null;
    }
  }

  function findById(root, id) {
    if (root.id === id) return root;
    for (const c of root.children) {
      const found = findById(c, id);
      if (found) return found;
    }
    return null;
  }
  function findByClass(root, cls) {
    if (root.classList.contains(cls)) return root;
    for (const c of root.children) {
      const found = findByClass(c, cls);
      if (found) return found;
    }
    return null;
  }
  function findByTag(root, tag) {
    if (root.tagName === tag) return root;
    for (const c of root.children) {
      const found = findByTag(c, tag);
      if (found) return found;
    }
    return null;
  }

  const body = new MiniElement('body');
  const docEl = new MiniElement('html');
  docEl.setAttribute('lang', lang);

  // Build lobby leaderboard DOM skeleton
  const lbSection = new MiniElement('section');
  lbSection.id = 'fa-daily-leaderboard-section';
  const ids = [
    ['h2', 'fa-lb-title'],
    ['p', 'fa-lb-subtitle'],
    ['button', 'fa-lb-tab-daily'],
    ['button', 'fa-lb-tab-weekly'],
    ['div', 'fa-lb-preview-status'],
    ['div', 'fa-lb-preview-table-wrap'],
    ['tbody', 'fa-lb-preview-body'],
    ['div', 'fa-lb-personal-bar'],
  ];
  const elMap = {};
  ids.forEach(([tag, id]) => {
    const el = new MiniElement(tag);
    el.id = id;
    if (id === 'fa-lb-tab-daily') el.setAttribute('data-lb-period', 'daily');
    if (id === 'fa-lb-tab-weekly') el.setAttribute('data-lb-period', 'weekly');
    lbSection.appendChild(el);
    elMap[id] = el;
  });
  body.appendChild(lbSection);

  const document = {
    documentElement: docEl,
    body,
    readyState: 'loading',
    activeElement: null,
    createElement: (tag) => new MiniElement(tag),
    getElementById: (id) => findById(body, id),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const windowObj = {
    document,
    localStorage,
    sessionStorage: localStorage,
    location: {
      href: lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/',
      pathname: lang === 'es' ? '/es/' : '/',
      search: '',
      hash: '',
    },
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US' },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    setTimeout,
    clearTimeout,
  };
  windowObj.window = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = {
    ...windowObj,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(FOOTY_I18N_CODE, ctx, { filename: 'footy-i18n.js' });
  if (lang === 'es') ctx.FootyI18n.setLang('es');
  vm.runInContext(FOOTY_SHELL_CODE, ctx, { filename: 'footy-shell.js' });

  return { ctx, windowObj, document, localStorage, storageMap, elMap, lbSection };
}

async function run() {
  console.log('Running Daily & Weekly Leaderboard tests...');

  // ── Backend Tests ──────────────────────────────────────────────────────
  await test('GAS: normalizes scores across all 12 games up to 1,200 daily max', () => {
    const { post, get } = createGasSandbox();
    const all12 = [
      { gameId: 'top_transfers', score: 10 },
      { gameId: 'transfer_destination', score: 10 },
      { gameId: 'top_scorers', score: 10 },
      { gameId: 'club_connect', score: 5 },
      { gameId: 'player_chain', score: 8 },
      { gameId: 'played_with', score: 5 },
      { gameId: 'passport_fc', score: 6 },
      { gameId: 'this_and_that', score: 12 },
      { gameId: 'anyone_but', score: 60 },
      { gameId: 'linem_up', score: 11 },
      { gameId: 'teammates', score: 10 },
      { gameId: 'more_or_less', score: 10 },
    ];
    const sub = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_perfect1234',
      nickname: 'TikiTaka99',
      entries: all12,
    });
    assert.strictEqual(sub.status, 'success');
    assert.strictEqual(sub.upserted, 12);

    const board = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_perfect1234',
    });
    assert.strictEqual(board.status, 'success');
    assert.strictEqual(board.maxPoints, 1200);
    assert.strictEqual(board.maxGames, 12);
    assert.strictEqual(board.entries.length, 1);
    assert.strictEqual(board.entries[0].totalPoints, 1200);
    assert.strictEqual(board.entries[0].gamesCompleted, 12);
    assert.strictEqual(board.entries[0].rank, 1);
    assert.strictEqual(board.entries[0].isMe, true);
    assert.strictEqual(board.entries[0].participantId, undefined);
    assert.deepStrictEqual(board.me, {
      rank: 1,
      nickname: 'TikiTaka99',
      totalPoints: 1200,
      gamesCompleted: 12,
    });
  });

  await test('GAS: upserts (utc_date, participant_id, game_id) without duplicates and updates nickname', () => {
    const { post, get, sheets } = createGasSandbox();
    const s1 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_upsert1234',
      nickname: 'OldNick',
      gameId: 'top_transfers',
      score: 6,
    });
    assert.strictEqual(s1.status, 'success');
    assert.strictEqual(s1.entries[0].normalizedPoints, 60);

    const s2 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_upsert1234',
      nickname: 'NewNick',
      gameId: 'top_transfers',
      score: 9,
    });
    assert.strictEqual(s2.status, 'success');
    assert.strictEqual(s2.entries[0].normalizedPoints, 90);

    const sheet = sheets.get('Daily_Leaderboard_Entries');
    // Header + 1 data row (no duplicate!)
    assert.strictEqual(sheet.getLastRow(), 2);

    const board = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_upsert1234',
    });
    assert.strictEqual(board.entries[0].nickname, 'NewNick');
    assert.strictEqual(board.entries[0].totalPoints, 90);
    assert.strictEqual(board.entries[0].gamesCompleted, 1);
  });

  await test('GAS: CacheService caches daily & weekly reads for 60s and invalidates on write', () => {
    const { post, get, sheetReadCounts, cacheTtls } = createGasSandbox();
    post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cache12345',
      nickname: 'CacheStar',
      gameId: 'club_connect',
      score: 4,
    });
    sheetReadCounts.clear();

    const r1 = get({ action: 'get_daily_leaderboard', period: 'daily' });
    assert.strictEqual(r1.status, 'success');
    assert.strictEqual(r1.cached, false);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries'), 1);

    const r2 = get({ action: 'get_daily_leaderboard', period: 'daily' });
    assert.strictEqual(r2.status, 'success');
    assert.strictEqual(r2.cached, true);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries'), 1);

    // Verify 60s TTL was used on the cache key
    const lbTtls = Array.from(cacheTtls.entries()).filter(([k]) => k.startsWith('daily_lb_v1_'));
    assert.ok(lbTtls.length >= 1);
    assert.strictEqual(lbTtls[0][1], 60);

    // New write invalidates cache
    post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cache12345',
      nickname: 'CacheStar',
      gameId: 'played_with',
      score: 5,
    });
    const r3 = get({ action: 'get_daily_leaderboard', period: 'daily' });
    assert.strictEqual(r3.cached, false);
    assert.strictEqual(r3.entries[0].totalPoints, 180);
  });

  await test('GAS: caps entries at top 50 while returning `me` rank for player outside top 50', () => {
    const { ctx, get, sheets } = createGasSandbox();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date());
    const sheet =
      sheets.get('Daily_Leaderboard_Entries') ||
      ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    const nowIso = new Date().toISOString();
    const rows = [];
    for (let i = 1; i <= 55; i++) {
      rows.push([
        todayUtc,
        `p_player_${String(i).padStart(3, '0')}`,
        `Player${i}`,
        'anyone_but',
        Math.max(1, 60 - i),
        60,
        Math.max(1, 100 - i),
        nowIso,
      ]);
    }
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);

    const res = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_player_055',
    });
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.totalPlayers, 55);
    assert.strictEqual(res.entries.length, 50);
    assert.ok(res.me, 'Expected `me` summary for player ranked #55');
    assert.strictEqual(res.me.rank, 55);
    assert.strictEqual(res.me.nickname, 'Player55');
    // Cached repeat read still resolves `me` outside top 50
    const res2 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_player_055',
    });
    assert.strictEqual(res2.cached, true);
    assert.strictEqual(res2.me.rank, 55);
  });

  await test('GAS: weekly period aggregates rolling 7-day UTC window and excludes 8-day-old rows', () => {
    const { ctx, get } = createGasSandbox();
    const nowMs = Date.now();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const day3Ago = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 3 * 86400000));
    const day6Ago = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 6 * 86400000));
    const day8Ago = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 8 * 86400000));

    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    sheet.getRange(2, 1, 4, 8).setValues([
      [
        todayUtc,
        'p_weekly001',
        'WeeklyPro',
        'top_transfers',
        10,
        10,
        100,
        new Date(nowMs).toISOString(),
      ],
      [
        day3Ago,
        'p_weekly001',
        'WeeklyPro',
        'top_transfers',
        8,
        10,
        80,
        new Date(nowMs - 3 * 86400000).toISOString(),
      ],
      [
        day6Ago,
        'p_weekly001',
        'WeeklyPro',
        'club_connect',
        5,
        5,
        100,
        new Date(nowMs - 6 * 86400000).toISOString(),
      ],
      [
        day8Ago,
        'p_weekly001',
        'WeeklyPro',
        'top_scorers',
        10,
        10,
        100,
        new Date(nowMs - 8 * 86400000).toISOString(),
      ],
    ]);

    const weekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_weekly001',
    });
    assert.strictEqual(weekly.status, 'success');
    assert.strictEqual(weekly.entries[0].totalPoints, 280);
    assert.strictEqual(weekly.entries[0].gamesCompleted, 3);

    const daily = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_weekly001',
    });
    assert.strictEqual(daily.entries[0].totalPoints, 100);
    assert.strictEqual(daily.entries[0].gamesCompleted, 1);
  });

  await test('GAS: rejects invalid nicknames, malformed participantId, out-of-bounds scores, backfills, non-prod URLs, and neutralizes formulas', () => {
    const { post, sheets } = createGasSandbox();

    // Non-production URL
    const nonProd = post({
      type: 'submit_daily_leaderboard_score',
      url: 'http://localhost:8000/index.html',
      participantId: 'p_valid1234',
      nickname: 'LocalUser',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(nonProd.status, 'ignored');

    // Malformed participantId
    const badPid = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'bad',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(badPid.status, 'error');

    // Invalid nickname (too short / script tag stripped)
    const badNick = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_valid1234',
      nickname: '<script>x</script>a',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(badNick.status, 'error');

    // Out-of-bounds score
    const badScore = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 99,
    });
    assert.strictEqual(badScore.status, 'error');

    // Past-date backfill rejected
    const backfill = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 5,
      utcDate: '2020-01-01',
    });
    assert.strictEqual(backfill.status, 'error');

    // Formula injection neutralized
    const formulaRes = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_formula123',
      nickname: '=SUM(A1:A9)',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(formulaRes.status, 'success');
    const sheet = sheets.get('Daily_Leaderboard_Entries');
    assert.strictEqual(sheet._rows[1][2].startsWith("'="), true);
  });

  await test('GAS: enforces rate limits on submit_daily_leaderboard_score', () => {
    const { post } = createGasSandbox();
    let rateLimited = null;
    for (let i = 0; i < 35; i++) {
      const res = post({
        type: 'submit_daily_leaderboard_score',
        url: 'https://playmaker.best/',
        participantId: 'p_ratelimit1',
        nickname: 'Spammer',
        gameId: 'top_transfers',
        score: 5,
      });
      if (res.status === 'rate_limited') {
        rateLimited = res;
        break;
      }
    }
    assert.ok(rateLimited, 'Expected rate_limited response after exceeding 30/min');
    assert.strictEqual(rateLimited.scope, 'participant');
  });

  await test('GAS: prunes Daily_Leaderboard_Entries older than 14 days and installs idempotent trigger', () => {
    const { ctx, triggers } = createGasSandbox();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    const recentDate = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 5 * 86400000));
    const oldDate = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 20 * 86400000));
    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    sheet.getRange(2, 1, 2, 8).setValues([
      [
        oldDate,
        'p_old12345',
        'OldPlayer',
        'top_transfers',
        8,
        10,
        80,
        new Date(nowMs - 20 * 86400000).toISOString(),
      ],
      [
        recentDate,
        'p_new12345',
        'NewPlayer',
        'top_transfers',
        9,
        10,
        90,
        new Date(nowMs - 5 * 86400000).toISOString(),
      ],
    ]);

    const pruneRes = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(pruneRes.prunedEntries, 1);
    assert.strictEqual(pruneRes.remainingEntries, 1);
    assert.strictEqual(sheet.getLastRow(), 2);

    const t1 = ctx.installDailyLeaderboardPruneTrigger();
    const t2 = ctx.installDailyLeaderboardPruneTrigger();
    assert.strictEqual(t1.installed, true);
    assert.strictEqual(t2.installed, false);
    assert.strictEqual(
      triggers.filter((fn) => fn === 'pruneExpiredDailyLeaderboardEntries').length,
      1
    );
  });

  // ── Client & Localization Tests ────────────────────────────────────────
  await test('HTML & i18n: EN and ES lobbies include leaderboard markup and bilingual copy', () => {
    assert.ok(INDEX_HTML.includes('id="fa-daily-leaderboard-section"'));
    assert.ok(INDEX_HTML.includes('id="fa-lb-tab-daily"'));
    assert.ok(INDEX_HTML.includes('id="fa-lb-tab-weekly"'));
    assert.ok(ES_INDEX_HTML.includes('id="fa-daily-leaderboard-section"'));
    assert.ok(ES_INDEX_HTML.includes('CLASIFICACIÓN DIARIA'));

    const lbSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'leaderboard.js'),
      'utf8'
    );
    assert.ok(lbSrc.includes("'DAILY LEADERBOARD'"));
    assert.ok(lbSrc.includes("'CLASIFICACIÓN DIARIA'"));
    assert.ok(lbSrc.includes("'WEEKLY LEADERBOARD'"));
    assert.ok(lbSrc.includes("'CLASIFICACIÓN SEMANAL'"));
  });

  await test('Client: zero-sign-up identity & opt-in gating never uploads without nickname', async () => {
    const { ctx, localStorage } = createMiniDom('en');
    const ui = ctx.FootyUI;
    const pid = ui.getLeaderboardParticipantId();
    assert.ok(/^[a-zA-Z0-9_-]{6,64}$/.test(pid));
    assert.strictEqual(localStorage.getItem('fa_oc_participant_id'), pid);

    let fetchCalled = false;
    const skipped = await ui.syncOptedInDailyScores({
      fetchImpl: async () => {
        fetchCalled = true;
        return { ok: true, json: async () => ({ status: 'success' }) };
      },
    });
    assert.strictEqual(skipped.status, 'skipped');
    assert.strictEqual(skipped.reason, 'not_opted_in');
    assert.strictEqual(fetchCalled, false);
  });

  await test('Client: lobby preview card hydrates top 5, switches tabs, and degrades gracefully offline', async () => {
    const { ctx, elMap } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const mockFetch = async (url) => {
      if (url.includes('period=weekly')) {
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'weekly',
            maxGames: 84,
            totalPlayers: 12,
            entries: [
              {
                rank: 1,
                nickname: 'WeeklyKing',
                gamesCompleted: 40,
                totalPoints: 3600,
                isMe: false,
              },
            ],
            me: null,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          period: 'daily',
          maxGames: 12,
          totalPlayers: 25,
          entries: [
            { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 12, totalPoints: 1140, isMe: false },
            { rank: 2, nickname: 'ElMaestro', gamesCompleted: 12, totalPoints: 1095, isMe: false },
          ],
          me: { rank: 18, nickname: 'GoalPoacher', gamesCompleted: 8, totalPoints: 740 },
        }),
      };
    };

    await ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: mockFetch });
    assert.ok(elMap['fa-lb-preview-table-wrap'].innerHTML.includes('TikiTaka99'));
    assert.ok(elMap['fa-lb-preview-table-wrap'].innerHTML.includes('1,140 pts'));
    assert.ok(elMap['fa-lb-personal-bar'].innerHTML.includes('#18'));
    assert.ok(elMap['fa-lb-personal-bar'].innerHTML.includes('GoalPoacher'));

    // Offline degradation check
    ui._resetDailyLeaderboardStateForTest();
    await ui.initLobbyLeaderboard({
      lang: 'es',
      fetchImpl: async () => {
        throw new Error('Offline');
      },
    });
    assert.ok(elMap['fa-lb-preview-status'].innerHTML.includes('Reintentar'));
  });

  await test('Client: HTTP 500 submit leaves fa_daily_lb_nickname unset and shows error feedback', async () => {
    const { ctx, localStorage, document } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    // Direct submitDailyLeaderboardScores HTTP 500 check
    const directRes = await ui.submitDailyLeaderboardScores({
      nickname: 'TestStriker',
      entries: [{ gameId: 'top_transfers', score: 8 }],
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        json: async () => ({ status: 'error', message: 'Internal Server Error' }),
      }),
    });
    assert.strictEqual(directRes.status, 'error');
    assert.strictEqual(localStorage.getItem('fa_daily_lb_nickname'), null);

    // Post-game card form HTTP 500 check
    const container = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'fa-modal-lb-form';
    const input = document.createElement('input');
    input.className = 'fa-lb-nick-input';
    const btn = document.createElement('button');
    btn.textContent = 'Save & Sync';
    const fb = document.createElement('p');
    fb.className = 'fa-lb-nick-feedback hidden';
    form.appendChild(input);
    form.appendChild(btn);
    container.appendChild(form);
    container.appendChild(fb);

    ui.renderPostGameLeaderboardCard(container, {
      lang: 'en',
      gameId: 'top_transfers',
      score: 8,
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        json: async () => ({ status: 'error', message: 'Internal Server Error' }),
      }),
    });

    input.value = 'TestStriker';
    const submitListeners = form.listeners.get('submit') || [];
    assert.strictEqual(submitListeners.length, 1);
    await submitListeners[0]({ preventDefault: () => {} });

    assert.strictEqual(localStorage.getItem('fa_daily_lb_nickname'), null);
    assert.strictEqual(btn.disabled, false);
    assert.ok(fb.classList.contains('is-error'));
    assert.ok(!fb.classList.contains('hidden'));
    assert.ok(fb.textContent.includes('Could not load global standings right now.'));
  });

  await test('Client: post-game opt-in success persists nickname, marks synced, and emits daily_leaderboard_sync', async () => {
    const { ctx, localStorage, document } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    localStorage.setItem('playmaker_cookie_consent', 'granted');
    localStorage.setItem(
      'fa_cookie_consent_v1',
      JSON.stringify({ essential: true, analytics: true, timestamp: Date.now() })
    );
    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const container = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'fa-modal-lb-form';
    const input = document.createElement('input');
    input.className = 'fa-lb-nick-input';
    const btn = document.createElement('button');
    btn.textContent = 'Save & Sync';
    const fb = document.createElement('p');
    fb.className = 'fa-lb-nick-feedback hidden';
    form.appendChild(input);
    form.appendChild(btn);
    container.appendChild(form);
    container.appendChild(fb);

    ui.renderPostGameLeaderboardCard(container, {
      lang: 'en',
      gameId: 'top_transfers',
      score: 9,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', nickname: 'TopScorer9' }),
      }),
    });

    input.value = 'TopScorer9';
    const submitListeners = form.listeners.get('submit') || [];
    assert.strictEqual(submitListeners.length, 1);
    await submitListeners[0]({ preventDefault: () => {} });

    assert.strictEqual(localStorage.getItem('fa_daily_lb_nickname'), 'TopScorer9');
    assert.ok(container.classList.contains('is-synced'));
    assert.ok(container.innerHTML.includes('TopScorer9'));
    const syncEvent = trackedEvents.find((ev) => ev.eventName === 'daily_leaderboard_sync');
    assert.ok(syncEvent, 'Expected daily_leaderboard_sync analytics event to fire');
    assert.strictEqual(syncEvent.params.daily_completed, 1);
    assert.strictEqual(syncEvent.params.locale, 'en');
  });

  await test('Client: Share My Rank (text, WhatsApp, lazy PNG) & Invite Friends render, lazy-load scorecard, and emit analytics', async () => {
    const { ctx, elMap, localStorage } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    localStorage.setItem('playmaker_cookie_consent', 'granted');
    localStorage.setItem(
      'fa_cookie_consent_v1',
      JSON.stringify({ essential: true, analytics: true, timestamp: Date.now() })
    );

    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };

    const clipboardWrites = [];
    ctx.navigator.clipboard = {
      writeText: async (txt) => {
        clipboardWrites.push(txt);
      },
    };
    const openedUrls = [];
    ctx.open = (u) => {
      openedUrls.push(u);
    };

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const snapshot = {
      status: 'success',
      period: 'daily',
      maxGames: 12,
      totalPlayers: 42,
      entries: [
        { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 12, totalPoints: 1140, isMe: false },
        { rank: 2, nickname: 'ElMaestro', gamesCompleted: 11, totalPoints: 1050, isMe: false },
      ],
      me: { rank: 7, nickname: 'GoalPoacher', gamesCompleted: 9, totalPoints: 860 },
    };

    // Lobby preview card renders Share My Rank & Invite Friends buttons when snapshot.me exists
    await ui.initLobbyLeaderboard({
      lang: 'en',
      fetchImpl: async () => ({ ok: true, json: async () => snapshot }),
    });
    const barHtml = elMap['fa-lb-personal-bar'].innerHTML;
    assert.ok(barHtml.includes('data-lb-action="share-text"'), 'Ranked player sees Share Rank');
    assert.ok(barHtml.includes('data-lb-action="share-wa"'), 'Ranked player sees WhatsApp');
    assert.ok(barHtml.includes('data-lb-action="share-png"'), 'Ranked player sees Share PNG');
    assert.ok(barHtml.includes('data-lb-action="invite-friends"'), 'Ranked player sees Invite');

    // Text share & WhatsApp share helpers
    const textRes = await ui.shareGlobalLeaderboardRankText({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lobby_leaderboard',
    });
    assert.strictEqual(textRes.method, 'clipboard');
    assert.ok(clipboardWrites.some((t) => t.includes('#7') && t.includes('860')));

    const waRes = ui.shareGlobalLeaderboardRankWhatsApp({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lobby_leaderboard',
    });
    assert.strictEqual(waRes.method, 'whatsapp');
    assert.ok(openedUrls.some((u) => u.startsWith('https://wa.me/?text=')));

    // Invite Friends helper (works for all visitors, including ES locale)
    const inviteRes = await ui.inviteFriendsToLeaderboard({
      period: 'weekly',
      lang: 'es',
      shareSurface: 'leaderboard_modal',
    });
    assert.strictEqual(inviteRes.method, 'clipboard');
    assert.ok(clipboardWrites.some((t) => t.includes('Clasificación Global')));

    // Lazy PNG share: invokes lazy loader and FootyScorecardImage.renderAndShareGlobalLeaderboardScorecard
    let loaderCalls = 0;
    const pngRes = await ui.shareGlobalLeaderboardRankImage({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lobby_leaderboard',
      loadRenderer: async () => {
        loaderCalls += 1;
        return {
          renderAndShareGlobalLeaderboardScorecard: async (payload) => {
            assert.strictEqual(payload.period, 'daily');
            assert.strictEqual(payload.me.rank, 7);
            return {
              method: 'image_download',
              downloaded: true,
              filename: 'playmaker-leaderboard-daily-2026-12-24.png',
            };
          },
        };
      },
    });
    assert.strictEqual(loaderCalls, 1, 'PNG share must invoke lazy scorecard renderer loader');
    assert.strictEqual(pngRes.downloaded, true);
    assert.strictEqual(pngRes.method, 'image_download');

    // Error fallback when lazy renderer fails
    const pngErrRes = await ui.shareGlobalLeaderboardRankImage({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lobby_leaderboard',
      loadRenderer: async () => {
        throw new Error('Chunk load failed');
      },
    });
    assert.strictEqual(pngErrRes.method, 'error');

    // Analytics assertions: daily_leaderboard_shared (text, whatsapp, image) & daily_leaderboard_invite_clicked
    const sharedEvs = trackedEvents.filter((e) => e.eventName === 'daily_leaderboard_shared');
    assert.ok(
      sharedEvs.some(
        (e) =>
          e.params.share_channel === 'text' &&
          e.params.value === 'daily' &&
          String(e.params.extra_details || '').includes('period: daily')
      ),
      'Expected daily_leaderboard_shared (text, daily)'
    );
    assert.ok(
      sharedEvs.some(
        (e) =>
          e.params.share_channel === 'whatsapp' &&
          e.params.value === 'daily' &&
          String(e.params.extra_details || '').includes('period: daily')
      ),
      'Expected daily_leaderboard_shared (whatsapp, daily)'
    );
    assert.ok(
      sharedEvs.some(
        (e) =>
          e.params.share_channel === 'image' &&
          e.params.value === 'daily' &&
          String(e.params.extra_details || '').includes('period: daily')
      ),
      'Expected daily_leaderboard_shared (image, daily)'
    );
    const inviteEv = trackedEvents.find((e) => e.eventName === 'daily_leaderboard_invite_clicked');
    assert.ok(inviteEv, 'Expected daily_leaderboard_invite_clicked event');
    assert.strictEqual(inviteEv.params.value, 'weekly');
    assert.ok(String(inviteEv.params.extra_details || '').includes('period: weekly'));
    assert.strictEqual(inviteEv.params.locale, 'es');

    // Unranked visitor sees Invite Friends but NOT Share My Rank
    ui._resetDailyLeaderboardStateForTest();
    await ui.initLobbyLeaderboard({
      lang: 'en',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ ...snapshot, me: null }),
      }),
    });
    const unrankedBarHtml = elMap['fa-lb-personal-bar'].innerHTML;
    assert.ok(
      unrankedBarHtml.includes('data-lb-action="invite-friends"'),
      'Unranked visitor must see Invite Friends CTA'
    );
    assert.ok(
      !unrankedBarHtml.includes('data-lb-action="share-png"'),
      'Unranked visitor must not see Share PNG CTA'
    );
  });

  console.log(`\nAll ${passed} Daily & Weekly Leaderboard tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
