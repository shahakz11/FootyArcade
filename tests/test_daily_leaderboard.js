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
function createGasSandbox(opts = {}) {
  const sheets = new Map();
  const cacheStore = new Map();
  const cacheTtls = new Map();
  const scriptProps = new Map([['ADMIN_API_TOKEN', 'secret_admin_token_123']]);
  const triggers = [];
  const sheetReadCounts = new Map();
  const sheetWriteCounts = new Map();
  const timeZone = opts.timeZone || 'UTC';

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
            sheetWriteCounts.set(name, (sheetWriteCounts.get(name) || 0) + 1);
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
    getSpreadsheetTimeZone: () => timeZone,
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = makeSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const formatDateInTz = (date, tz, pattern) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });
    if (pattern === 'yyyy-MM-dd') {
      return `${map.year}-${map.month}-${map.day}`;
    }
    return `${map.year}-${map.month}-${map.day}`;
  };

  const cacheGetKeys = [];
  const cacheGetAllCalls = [];
  const cache = {
    get: (k) => {
      rpcCounts.cacheGet += 1;
      cacheGetKeys.push(k);
      return cacheStore.has(k) ? cacheStore.get(k) : null;
    },
    ...(!opts.disableCacheGetAll
      ? {
          getAll: (ks) => {
            rpcCounts.cacheGetAll += 1;
            const keyList = Array.from(ks || []);
            cacheGetAllCalls.push(keyList);
            const out = {};
            keyList.forEach((k) => {
              if (cacheStore.has(k)) {
                out[k] = cacheStore.get(k);
              }
            });
            return out;
          },
        }
      : {}),
    put: (k, v, ttl) => {
      cacheStore.set(k, String(v));
      cacheTtls.set(k, ttl);
    },
    putAll: (map, ttl) => {
      rpcCounts.cachePutAll += 1;
      Object.keys(map || {}).forEach((k) => {
        cacheStore.set(k, String(map[k]));
        cacheTtls.set(k, ttl);
      });
    },
    remove: (k) => {
      removedCacheKeys.push(k);
      cacheStore.delete(k);
      cacheTtls.delete(k);
    },
    removeAll: (ks) =>
      (ks || []).forEach((k) => {
        removedCacheKeys.push(k);
        cacheStore.delete(k);
      }),
  };

  const removedCacheKeys = [];

  const rpcCounts = {
    getActiveSpreadsheet: 0,
    v4Get: 0,
    v4BatchGet: 0,
    v4Append: 0,
    v4BatchUpdate: 0,
    cacheGet: 0,
    cacheGetAll: 0,
    cachePutAll: 0,
  };
  const v4Calls = [];
  const v4Faults = {
    get: null,
    batchGet: null,
    append: null,
    batchUpdate: null,
  };

  function colLettersToIndex(letters) {
    let idx = 0;
    const up = String(letters || '').toUpperCase();
    for (let i = 0; i < up.length; i++) {
      idx = idx * 26 + (up.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function parseA1Range(a1) {
    const str = String(a1 || '');
    const bangIdx = str.indexOf('!');
    const rawSheet = bangIdx !== -1 ? str.slice(0, bangIdx) : str;
    const sheetName = rawSheet.replace(/^'+|'+$/g, '');
    const cellPart = bangIdx !== -1 ? str.slice(bangIdx + 1) : 'A1:Z';
    const parts = cellPart.split(':');
    const parseRef = (ref) => {
      const m = /^([A-Z]+)(\d+)?$/i.exec(String(ref || '').trim());
      if (!m) return { col: 0, row: null };
      return {
        col: colLettersToIndex(m[1]),
        row: m[2] ? parseInt(m[2], 10) : null,
      };
    };
    const start = parseRef(parts[0]);
    const end = parts[1] ? parseRef(parts[1]) : start;
    return {
      sheetName,
      startRow: start.row || 1,
      endRow: end.row,
      startCol: start.col,
      endCol: end.col,
    };
  }

  function readA1Range(a1) {
    const parsed = parseA1Range(a1);
    const sheet = sheets.get(parsed.sheetName);
    if (!sheet) {
      throw new Error(`Unable to parse range: ${a1}`);
    }
    const maxRow = parsed.endRow ? Math.min(parsed.endRow, sheet._rows.length) : sheet._rows.length;
    const out = [];
    for (let r = parsed.startRow - 1; r < maxRow; r++) {
      const src = sheet._rows[r] || [];
      const slice = [];
      for (let c = parsed.startCol; c <= parsed.endCol; c++) {
        slice.push(src[c] !== undefined ? src[c] : '');
      }
      out.push(slice);
    }
    return out;
  }

  function writeA1Range(a1, values) {
    const parsed = parseA1Range(a1);
    const sheet = sheets.get(parsed.sheetName);
    if (!sheet) {
      throw new Error(`Unable to parse range: ${a1}`);
    }
    const gridLimit =
      typeof sheet._maxGridRows === 'number'
        ? sheet._maxGridRows
        : typeof opts.maxGridRows === 'number'
          ? opts.maxGridRows
          : null;
    for (let r = 0; r < values.length; r++) {
      const rowIdx = parsed.startRow - 1 + r;
      if (gridLimit !== null && rowIdx + 1 > gridLimit) {
        throw new Error(
          `Range (${a1}) exceeds grid limits. Max rows: ${gridLimit}, max columns: 26`
        );
      }
      while (sheet._rows.length <= rowIdx) sheet._rows.push([]);
      for (let c = 0; c < values[r].length; c++) {
        sheet._rows[rowIdx][parsed.startCol + c] = values[r][c];
      }
    }
  }

  const disabledV4 = new Set(opts.disableV4Methods || []);
  const sheetsV4Values = {};
  if (opts.enableSheetsV4) {
    if (!disabledV4.has('get')) {
      sheetsV4Values.get = (spreadsheetId, range) => {
        rpcCounts.v4Get += 1;
        v4Calls.push({ method: 'get', spreadsheetId, range });
        if (v4Faults.get) throw v4Faults.get;
        const values = readA1Range(range);
        return values.length > 0 ? { range, values } : { range };
      };
    }
    if (!disabledV4.has('batchGet')) {
      sheetsV4Values.batchGet = (spreadsheetId, params) => {
        rpcCounts.v4BatchGet += 1;
        const ranges = Array.from((params && params.ranges) || []);
        v4Calls.push({ method: 'batchGet', spreadsheetId, ranges });
        if (v4Faults.batchGet) throw v4Faults.batchGet;
        return {
          spreadsheetId,
          valueRanges: ranges.map((range) => {
            const values = readA1Range(range);
            return values.length > 0 ? { range, values } : { range };
          }),
        };
      };
    }
    if (!disabledV4.has('append')) {
      sheetsV4Values.append = (resource, spreadsheetId, range, optionalArgs) => {
        rpcCounts.v4Append += 1;
        v4Calls.push({
          method: 'append',
          spreadsheetId,
          range,
          values: resource.values,
          optionalArgs: optionalArgs ? { ...optionalArgs } : optionalArgs,
        });
        const appendFault =
          typeof v4Faults.append === 'function'
            ? v4Faults.append(range, resource, optionalArgs)
            : v4Faults.append;
        if (appendFault) throw appendFault;
        const parsed = parseA1Range(range);
        const sheet = sheets.get(parsed.sheetName);
        if (!sheet) {
          throw new Error(`Unable to parse range: ${range}`);
        }
        (resource.values || []).forEach((row) => sheet._rows.push([...row]));
        if (
          optionalArgs &&
          optionalArgs.insertDataOption === 'INSERT_ROWS' &&
          typeof opts.maxGridRows === 'number'
        ) {
          sheet._maxGridRows = Math.max(
            typeof sheet._maxGridRows === 'number' ? sheet._maxGridRows : opts.maxGridRows,
            sheet._rows.length
          );
        }
        return { spreadsheetId };
      };
    }
    if (!disabledV4.has('batchUpdate')) {
      sheetsV4Values.batchUpdate = (resource, spreadsheetId) => {
        rpcCounts.v4BatchUpdate += 1;
        v4Calls.push({ method: 'batchUpdate', spreadsheetId, data: resource.data });
        const batchUpdateFault =
          typeof v4Faults.batchUpdate === 'function'
            ? v4Faults.batchUpdate(resource)
            : v4Faults.batchUpdate;
        if (batchUpdateFault) throw batchUpdateFault;
        (resource.data || []).forEach((item) => {
          writeA1Range(item.range, item.values || []);
        });
        return { spreadsheetId };
      };
    }
  }

  const makeLock = () => ({
    tryLock: () => true,
    releaseLock: () => {},
  });

  const ctx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        rpcCounts.getActiveSpreadsheet += 1;
        return doc;
      },
      openById: () => doc,
    },
    ...(opts.enableSheetsV4 ? { Sheets: { Spreadsheets: { Values: sheetsV4Values } } } : {}),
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
    Utilities: {
      formatDate: formatDateInTz,
      newBlob: (str) => ({
        getBytes: () => Array.from(Buffer.from(String(str || ''), 'utf8')),
      }),
    },
    Session: {
      getScriptTimeZone: () => timeZone,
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

  return {
    ctx,
    post,
    get,
    sheets,
    cacheStore,
    cacheTtls,
    cacheGetKeys,
    cacheGetAllCalls,
    removedCacheKeys,
    sheetReadCounts,
    sheetWriteCounts,
    triggers,
    rpcCounts,
    v4Calls,
    v4Faults,
  };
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
    insertBefore(child, ref) {
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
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
    focus() {
      this._focused = true;
      if (this._onFocus) this._onFocus(this);
    }
    scrollIntoView() {}
    closest(sel) {
      const parts = sel.split(',').map((s) => s.trim());
      for (let cur = this; cur; cur = cur.parentNode) {
        for (const p of parts) {
          if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
          if (p.startsWith('[') && p.endsWith(']')) {
            const inner = p.slice(1, -1);
            const eqIdx = inner.indexOf('=');
            if (eqIdx === -1) {
              if (cur.hasAttribute(inner)) return cur;
            } else {
              const attr = inner.slice(0, eqIdx).trim();
              const val = inner
                .slice(eqIdx + 1)
                .trim()
                .replace(/^["']|["']$/g, '');
              if (cur.getAttribute(attr) === val) return cur;
            }
          }
          if (p.startsWith('.') && cur.classList.contains(p.slice(1))) return cur;
        }
      }
      return null;
    }
    contains(node) {
      for (let cur = node; cur; cur = cur.parentNode) {
        if (cur === this) return true;
      }
      return false;
    }
    querySelector(sel) {
      if (sel.startsWith('#')) return findById(this, sel.slice(1));
      if (sel.startsWith('.')) return findByClass(this, sel.slice(1));
      if (sel === 'button[type="submit"]') return findByTag(this, 'BUTTON');
      if (sel.startsWith('[') && sel.endsWith(']')) {
        const inner = sel.slice(1, -1);
        const eqIdx = inner.indexOf('=');
        if (eqIdx > 0) {
          const attr = inner.slice(0, eqIdx).trim();
          const val = inner
            .slice(eqIdx + 1)
            .trim()
            .replace(/^["']|["']$/g, '');
          return findByAttr(this, attr, val);
        }
      }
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
  function findByAttr(root, attr, val) {
    if (root.getAttribute(attr) === val) return root;
    for (const c of root.children) {
      const found = findByAttr(c, attr, val);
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
    ['div', 'fa-lb-preview-panel'],
    ['div', 'fa-lb-preview-status'],
    ['div', 'fa-lb-preview-table-wrap'],
    ['tbody', 'fa-lb-preview-body'],
    ['div', 'fa-lb-personal-bar'],
  ];
  const elMap = {};
  ids.forEach(([tag, id]) => {
    const el = new MiniElement(tag);
    el.id = id;
    if (id === 'fa-lb-tab-daily') {
      el.setAttribute('role', 'tab');
      el.setAttribute('data-lb-period', 'daily');
      el.setAttribute('tabindex', '0');
    }
    if (id === 'fa-lb-tab-weekly') {
      el.setAttribute('role', 'tab');
      el.setAttribute('data-lb-period', 'weekly');
      el.setAttribute('tabindex', '-1');
    }
    if (id === 'fa-lb-preview-panel') {
      el.setAttribute('role', 'tabpanel');
      el.setAttribute('aria-labelledby', 'fa-lb-tab-daily');
    }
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
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/'
          : lang === 'pt'
            ? 'https://playmaker.best/pt/'
            : 'https://playmaker.best/',
      pathname: lang === 'es' ? '/es/' : lang === 'pt' ? '/pt/' : '/',
      search: '',
      hash: '',
    },
    navigator: { language: lang === 'es' ? 'es-ES' : lang === 'pt' ? 'pt-BR' : 'en-US' },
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
  if (lang === 'es' || lang === 'pt') ctx.FootyI18n.setLang(lang);
  vm.runInContext(FOOTY_SHELL_CODE, ctx, { filename: 'footy-shell.js' });

  return { ctx, windowObj, document, localStorage, storageMap, elMap, lbSection };
}

async function run() {
  console.log('Running Daily & Weekly Leaderboard tests...');

  // ── Backend Tests ──────────────────────────────────────────────────────
  await test('GAS: normalizes scores across all 14 games up to 1,400 daily max', () => {
    const { post, get } = createGasSandbox();
    const all14 = [
      { gameId: 'top_transfers', score: 10 },
      { gameId: 'transfer_destination', score: 10 },
      { gameId: 'top_scorers', score: 10 },
      { gameId: 'club_connect', score: 1, maxScore: 5, won: true },
      { gameId: 'player_chain', score: 8 },
      { gameId: 'played_with', score: 5 },
      { gameId: 'passport_fc', score: 6 },
      { gameId: 'this_and_that', score: 12 },
      { gameId: 'anyone_but', score: 60 },
      { gameId: 'linem_up', score: 11 },
      { gameId: 'teammates', score: 10 },
      { gameId: 'more_or_less', score: 10 },
      { gameId: 'footy_grid', score: 9 },
      { gameId: 'career_flight', score: 5 },
    ];
    const sub = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_perfect1234',
      nickname: 'TikiTaka99',
      entries: all14,
    });
    assert.strictEqual(sub.status, 'success');
    assert.strictEqual(sub.upserted, 14);

    const board = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_perfect1234',
    });
    assert.strictEqual(board.status, 'success');
    assert.strictEqual(board.maxPoints, 1400);
    assert.strictEqual(board.maxGames, 14);
    assert.strictEqual(board.entries.length, 1);
    assert.strictEqual(board.entries[0].totalPoints, 1400);
    assert.strictEqual(board.entries[0].gamesCompleted, 14);
    assert.strictEqual(board.entries[0].rank, 1);
    assert.strictEqual(board.entries[0].isMe, true);
    assert.strictEqual(board.entries[0].participantId, undefined);
    assert.deepStrictEqual(board.me, {
      rank: 1,
      nickname: 'TikiTaka99',
      totalPoints: 1400,
      gamesCompleted: 14,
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
      score: 2,
      maxScore: 5,
      won: true,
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
    assert.ok(
      fb.textContent.includes(
        'Could not save your score right now. Check your connection and try again.'
      )
    );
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
    assert.strictEqual(syncEvent.params.entry_source, 'post_game_modal');
    assert.strictEqual(syncEvent.params.method, 'manual_submit');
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
    const openedPopups = [];
    const vmWindow = vm.runInContext('window', ctx);
    ctx.open = function (u, target, features) {
      assert.strictEqual(this, vmWindow, 'window.open must be called with window as receiver');
      assert.strictEqual(target, '_blank');
      assert.strictEqual(features, undefined, 'window.open must omit noopener,noreferrer');
      openedUrls.push(u);
      const popup = { closed: false, opener: vmWindow };
      openedPopups.push(popup);
      return popup;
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
    assert.strictEqual(
      openedPopups[openedPopups.length - 1].opener,
      null,
      'WhatsApp popup must clear popup.opener = null'
    );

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

  await test('Scoring: club_connect lowerIsBetter (1-clue win=100, 5-clue win=20, 5-clue loss=0) on client & server', async () => {
    const { ctx: gasCtx, post } = createGasSandbox();
    const { ctx: domCtx, localStorage } = createMiniDom('en');
    const ui = domCtx.FootyUI;

    // Direct normalization parity on client & server
    assert.strictEqual(
      ui.normalizeDailyGameScore('club_connect', 1, { maxScore: 5, won: true }),
      100
    );
    assert.strictEqual(
      ui.normalizeDailyGameScore('club_connect', 5, { maxScore: 5, won: true }),
      20
    );
    assert.strictEqual(
      ui.normalizeDailyGameScore('club_connect', 5, { maxScore: 5, won: false }),
      0
    );

    assert.strictEqual(
      gasCtx.normalizeDailyLeaderboardPoints_('club_connect', 1, 5, true).normalizedPoints,
      100
    );
    assert.strictEqual(
      gasCtx.normalizeDailyLeaderboardPoints_('club_connect', 5, 5, true).normalizedPoints,
      20
    );
    assert.strictEqual(
      gasCtx.normalizeDailyLeaderboardPoints_('club_connect', 5, 5, false).normalizedPoints,
      0
    );

    // Server submit verifies 1-clue win=100, 5-clue win=20, 5-clue loss=0
    const rWin1 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cc_win1_001',
      nickname: 'ClueOne',
      gameId: 'club_connect',
      score: 1,
      maxScore: 5,
      won: true,
    });
    assert.strictEqual(rWin1.status, 'success');
    assert.strictEqual(rWin1.entries[0].normalizedPoints, 100);

    const rWin5 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cc_win5_001',
      nickname: 'ClueFive',
      gameId: 'club_connect',
      score: 5,
      maxScore: 5,
      won: true,
    });
    assert.strictEqual(rWin5.status, 'success');
    assert.strictEqual(rWin5.entries[0].normalizedPoints, 20);

    const rLoss5 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cc_loss_001',
      nickname: 'ClueLoss',
      gameId: 'club_connect',
      score: 5,
      maxScore: 5,
      won: false,
    });
    assert.strictEqual(rLoss5.status, 'success');
    assert.strictEqual(rLoss5.entries[0].normalizedPoints, 0);

    // Client collectTodayDailyLeaderboardEntries + submitDailyLeaderboardScores sends { gameId, score, maxScore, won }
    const today = new Date().toISOString().slice(0, 10);
    localStorage.setItem(
      'footy_v2_club_connect',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 42,
        history: { 42: { date: today, won: true, outcome: 'win', score: 1, maxScore: 5 } },
      })
    );
    const collected = ui.collectTodayDailyLeaderboardEntries();
    const ccEntry = collected.find((e) => e.gameId === 'club_connect');
    assert.ok(ccEntry);
    assert.strictEqual(ccEntry.score, 1);
    assert.strictEqual(ccEntry.maxScore, 5);
    assert.strictEqual(ccEntry.won, true);
    assert.strictEqual(ccEntry.normalizedPoints, 100);

    let capturedBody = null;
    await ui.submitDailyLeaderboardScores({
      nickname: 'ClueSender',
      entries: collected,
      fetchImpl: async (_url, init) => {
        capturedBody = JSON.parse(init.body);
        return { ok: true, json: async () => ({ status: 'success', nickname: 'ClueSender' }) };
      },
    });
    assert.ok(capturedBody);
    assert.deepStrictEqual(capturedBody.entries[0], {
      gameId: 'club_connect',
      score: 1,
      maxScore: 5,
      won: true,
    });
  });

  await test('Scoring: variable-length daily games score 100 on perfect wins and server rejects invalid maxScore/score', () => {
    const { ctx: gasCtx, post } = createGasSandbox();
    const { ctx: domCtx } = createMiniDom('en');
    const ui = domCtx.FootyUI;

    const variablePerfects = [
      { gameId: 'linem_up', score: 6, maxScore: 6, won: true },
      { gameId: 'passport_fc', score: 4, maxScore: 4, won: true },
      { gameId: 'player_chain', score: 4, maxScore: 4, won: true },
      { gameId: 'transfer_destination', score: 3, maxScore: 3, won: true },
      { gameId: 'this_and_that', score: 4, maxScore: 4, won: true },
      { gameId: 'anyone_but', score: 20, maxScore: 20, won: true },
    ];
    for (const item of variablePerfects) {
      assert.strictEqual(
        ui.normalizeDailyGameScore(item.gameId, item.score, {
          maxScore: item.maxScore,
          won: item.won,
        }),
        100,
        `Client expected 100 for ${item.gameId}`
      );
      const serverCheck = gasCtx.normalizeDailyLeaderboardPoints_(
        item.gameId,
        item.score,
        item.maxScore,
        item.won
      );
      assert.strictEqual(serverCheck.valid, true, `Server valid for ${item.gameId}`);
      assert.strictEqual(
        serverCheck.normalizedPoints,
        100,
        `Server expected 100 for ${item.gameId}`
      );
    }

    // Strict server bounds validation: maxScore <= 0, maxScore > ceiling, score > maxScore
    const zeroMax = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_bounds_001',
      nickname: 'BoundsCheck',
      gameId: 'linem_up',
      score: 0,
      maxScore: 0,
    });
    assert.strictEqual(zeroMax.status, 'error');

    const overMax = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_bounds_001',
      nickname: 'BoundsCheck',
      gameId: 'linem_up',
      score: 12,
      maxScore: 12,
    });
    assert.strictEqual(overMax.status, 'error');

    const scoreAboveMax = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_bounds_001',
      nickname: 'BoundsCheck',
      gameId: 'linem_up',
      score: 7,
      maxScore: 6,
    });
    assert.strictEqual(scoreAboveMax.status, 'error');
  });

  await test('GAS: normalizeSheetDateString_ preserves 2026-12-24 in UTC+2, UTC, and UTC-5 and writes plain text dates', () => {
    // Midnight 2026-12-24 in UTC+2 (Asia/Jerusalem) is 2026-12-23T22:00:00Z
    const utcPlus2 = createGasSandbox({ timeZone: 'Asia/Jerusalem' });
    const midnightUtcPlus2 = new Date('2026-12-23T22:00:00.000Z');
    assert.strictEqual(utcPlus2.ctx.normalizeSheetDateString_(midnightUtcPlus2), '2026-12-24');

    // Midnight 2026-12-24 in UTC is 2026-12-24T00:00:00Z
    const utcZero = createGasSandbox({ timeZone: 'UTC' });
    const midnightUtc = new Date('2026-12-24T00:00:00.000Z');
    assert.strictEqual(utcZero.ctx.normalizeSheetDateString_(midnightUtc), '2026-12-24');

    // Midnight 2026-12-24 in UTC-5 (America/New_York) is 2026-12-24T05:00:00Z
    const utcMinus5 = createGasSandbox({ timeZone: 'America/New_York' });
    const midnightUtcMinus5 = new Date('2026-12-24T05:00:00.000Z');
    assert.strictEqual(utcMinus5.ctx.normalizeSheetDateString_(midnightUtcMinus5), '2026-12-24');

    // End-to-end: submitted row stores explicit plain text ('YYYY-MM-DD) in column A
    const sub = utcPlus2.post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_tz_test_01',
      nickname: 'TzPlayer',
      gameId: 'top_transfers',
      score: 10,
      maxScore: 10,
      won: true,
    });
    assert.strictEqual(sub.status, 'success');
    const sheet = utcPlus2.sheets.get('Daily_Leaderboard_Entries');
    assert.strictEqual(sheet._rows[1][0].startsWith("'"), true);
    assert.strictEqual(sheet._rows[1][0].slice(1), sub.utcDate);

    // Legacy Date cell in UTC+2 spreadsheet still matches today in buildDailyLeaderboardSnapshot_
    const todayParts = sub.utcDate.split('-').map(Number);
    const legacyUtcPlus2Midnight = new Date(
      Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2], 0, 0, 0) - 2 * 3600 * 1000
    );
    sheet._rows[1][0] = legacyUtcPlus2Midnight;
    const snap = utcPlus2.ctx.buildDailyLeaderboardSnapshot_('daily', sub.utcDate);
    assert.strictEqual(snap.totalPlayers, 1);
    assert.strictEqual(snap.ranked[0].nickname, 'TzPlayer');
  });

  await test('GAS: skips historical row rewrites on nickname change, preserves updatedAt on unchanged scores, and resolves new nickname on daily & weekly reads', () => {
    const { ctx, post, get, sheetWriteCounts } = createGasSandbox();
    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    const nowMs = Date.now();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const earlierTs = new Date(nowMs - 3600 * 1000).toISOString();

    // Seed 20 historical rows for p_batch_nick interleaved with other players' rows
    const seedRows = [];
    for (let i = 0; i < 20; i++) {
      const dayStr = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - ((i % 6) + 1) * 86400000));
      const histTs = new Date(nowMs - (i + 2) * 3600 * 1000).toISOString();
      seedRows.push([
        "'" + dayStr,
        'p_batch_nick',
        'OldNick',
        i % 2 === 0 ? 'top_transfers' : 'top_scorers',
        8,
        10,
        80,
        histTs,
      ]);
      seedRows.push([
        "'" + dayStr,
        `p_other_${String(i).padStart(3, '0')}`,
        `Other${i}`,
        'top_transfers',
        7,
        10,
        70,
        histTs,
      ]);
    }
    // Add one today row for p_batch_nick with earlierTs
    seedRows.push([
      "'" + todayUtc,
      'p_batch_nick',
      'OldNick',
      'top_transfers',
      8,
      10,
      80,
      earlierTs,
    ]);
    sheet.getRange(2, 1, seedRows.length, 8).setValues(seedRows);

    // 1. Re-sync unchanged score with same nickname -> preserves updatedAt and performs 0 sheet writes
    sheetWriteCounts.clear();
    const resUnchanged = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch_nick',
      nickname: 'OldNick',
      gameId: 'top_transfers',
      score: 8,
      maxScore: 10,
      won: true,
    });
    assert.strictEqual(resUnchanged.status, 'success');
    assert.strictEqual(sheet._rows[sheet._rows.length - 1][7], earlierTs);
    assert.strictEqual(sheetWriteCounts.get('Daily_Leaderboard_Entries') || 0, 0);

    // 2. Re-sync lower score -> preserves updatedAt and best score
    sheetWriteCounts.clear();
    const resLower = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch_nick',
      nickname: 'OldNick',
      gameId: 'top_transfers',
      score: 5,
      maxScore: 10,
      won: true,
    });
    assert.strictEqual(resLower.status, 'success');
    assert.strictEqual(sheet._rows[sheet._rows.length - 1][6], 80);
    assert.strictEqual(sheet._rows[sheet._rows.length - 1][7], earlierTs);

    // 3. Update nickname with today's score -> updates ONLY today's row (1 write, 0 historical rewrites)
    sheetWriteCounts.clear();
    const resNick = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch_nick',
      nickname: 'NewBatchedNick',
      gameId: 'top_transfers',
      score: 8,
      maxScore: 10,
      won: true,
    });
    assert.strictEqual(resNick.status, 'success');
    const writeCalls = sheetWriteCounts.get('Daily_Leaderboard_Entries') || 0;
    assert.strictEqual(
      writeCalls,
      1,
      `Expected 1 write call for today row only, got ${writeCalls}`
    );
    // Historical rows remain untouched; today's row gets NewBatchedNick and refreshed updatedAt
    let historicalOldNickCount = 0;
    let updatedTodayNickCount = 0;
    for (let r = 1; r < sheet._rows.length; r++) {
      if (sheet._rows[r][1] === 'p_batch_nick') {
        if (sheet._rows[r][0] === "'" + todayUtc) {
          assert.strictEqual(sheet._rows[r][2], 'NewBatchedNick');
          assert.notStrictEqual(sheet._rows[r][7], earlierTs);
          updatedTodayNickCount += 1;
        } else {
          assert.strictEqual(sheet._rows[r][2], 'OldNick');
          historicalOldNickCount += 1;
        }
      }
    }
    assert.strictEqual(historicalOldNickCount, 20);
    assert.strictEqual(updatedTodayNickCount, 1);

    // Both daily and weekly leaderboard reads display NewBatchedNick via latest Updated At resolution
    const dailyBoard = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_batch_nick',
    });
    assert.strictEqual(dailyBoard.status, 'success');
    assert.strictEqual(dailyBoard.me.nickname, 'NewBatchedNick');

    const weeklyBoard = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_batch_nick',
    });
    assert.strictEqual(weeklyBoard.status, 'success');
    assert.strictEqual(weeklyBoard.me.nickname, 'NewBatchedNick');
  });

  await test('GAS: updateNicknameOnly with 168 historical rows updates at most 1 row and displays new nickname on daily & weekly reads', () => {
    const { ctx, post, get, sheetWriteCounts } = createGasSandbox();
    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    const nowMs = Date.now();
    const games = [
      'top_transfers',
      'transfer_destination',
      'top_scorers',
      'club_connect',
      'player_chain',
      'played_with',
      'passport_fc',
      'this_and_that',
      'anyone_but',
      'linem_up',
      'teammates',
      'more_or_less',
    ];
    assert.strictEqual(games.length, 12);

    // Seed 14 days * 12 games = 168 rows for p_nickonly_168
    const seedRows = [];
    for (let d = 13; d >= 0; d--) {
      const dayStr = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - d * 86400000));
      for (let g = 0; g < games.length; g++) {
        const ts = new Date(nowMs - (d * 24 + (12 - g)) * 3600 * 1000).toISOString();
        seedRows.push(["'" + dayStr, 'p_nickonly_168', 'LegacyNick', games[g], 5, 10, 50, ts]);
      }
    }
    assert.strictEqual(seedRows.length, 168);
    sheet.getRange(2, 1, seedRows.length, 8).setValues(seedRows);

    sheetWriteCounts.clear();
    const res = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_nickonly_168',
      nickname: 'FreshNick168',
      updateNicknameOnly: true,
    });
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.upserted, 0);
    assert.strictEqual(
      sheetWriteCounts.get('Daily_Leaderboard_Entries') || 0,
      1,
      'updateNicknameOnly must issue at most 1 write RPC'
    );

    let updatedRows = 0;
    let untouchedRows = 0;
    for (let r = 1; r < sheet._rows.length; r++) {
      if (sheet._rows[r][2] === 'FreshNick168') updatedRows += 1;
      else if (sheet._rows[r][2] === 'LegacyNick') untouchedRows += 1;
    }
    assert.strictEqual(updatedRows, 1, 'updateNicknameOnly must update exactly 1 row');
    assert.strictEqual(untouchedRows, 167, 'Remaining 167 historical rows must stay untouched');

    const dailyBoard = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_nickonly_168',
    });
    assert.strictEqual(dailyBoard.status, 'success');
    assert.strictEqual(dailyBoard.me.nickname, 'FreshNick168');

    const weeklyBoard = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_nickonly_168',
    });
    assert.strictEqual(weeklyBoard.status, 'success');
    assert.strictEqual(weeklyBoard.me.nickname, 'FreshNick168');
  });

  await test('GAS: caches 1,000-player leaderboard under CACHE_MAX_BYTES and resolves player #850 on cache hit', () => {
    const { ctx, get, cacheStore, sheetReadCounts } = createGasSandbox();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date());
    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    const baseMs = Date.now() - 1000000;
    const rows = [];
    for (let i = 1; i <= 1000; i++) {
      // Strictly unique ordering: descending points, then ascending timestamp
      const pts = Math.max(1, 100 - Math.floor((i - 1) / 10));
      rows.push([
        "'" + todayUtc,
        `p_player_${String(i).padStart(4, '0')}`,
        `Player${i}`,
        'anyone_but',
        pts,
        100,
        pts,
        new Date(baseMs + i * 100).toISOString(),
      ]);
    }
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);
    sheetReadCounts.clear();

    const r1 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_player_0850',
    });
    assert.strictEqual(r1.status, 'success');
    assert.strictEqual(r1.cached, false);
    assert.strictEqual(r1.totalPlayers, 1000);
    assert.strictEqual(r1.entries.length, 50);
    assert.ok(r1.me, 'Expected `me` for player #850');
    assert.strictEqual(r1.me.nickname, 'Player850');
    assert.strictEqual(r1.me.rank, 841); // tied group 841..850 all have 16 pts

    // Verify every cache entry stays strictly under CACHE_MAX_BYTES (95 KB)
    const lbKeys = Array.from(cacheStore.keys()).filter((k) => k.startsWith('daily_lb_v1_'));
    assert.ok(lbKeys.length >= 2, 'Expected primary cache key + secondary index key');
    for (const k of lbKeys) {
      const byteLen = Buffer.byteLength(cacheStore.get(k), 'utf8');
      assert.ok(byteLen <= 95 * 1024, `Cache key ${k} exceeded CACHE_MAX_BYTES: ${byteLen} bytes`);
    }

    // Second request hits cache with 0 additional sheet reads and resolves `me`
    const readsAfterFirst = sheetReadCounts.get('Daily_Leaderboard_Entries') || 0;
    const r2 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_player_0850',
    });
    assert.strictEqual(r2.status, 'success');
    assert.strictEqual(r2.cached, true);
    assert.strictEqual(r2.entries.length, 50);
    assert.strictEqual(r2.totalPlayers, 1000);
    assert.deepStrictEqual(r2.me, r1.me);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries') || 0, readsAfterFirst);
  });

  await test('GAS: submit_daily_leaderboard_score returns refreshed snapshot when includeSnapshotPeriod is set and warms 60s cache', () => {
    const { ctx, post, get, sheetReadCounts } = createGasSandbox();
    const subDaily = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_onertt_001',
      nickname: 'OneRttPro',
      gameId: 'top_transfers',
      score: 9,
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(subDaily.status, 'success');
    assert.ok(subDaily.snapshot, 'Expected snapshot in submit response');
    assert.strictEqual(subDaily.snapshot.status, 'success');
    assert.strictEqual(subDaily.snapshot.period, 'daily');
    assert.strictEqual(subDaily.snapshot.cached, false);
    assert.strictEqual(subDaily.snapshot.entries.length, 1);
    assert.strictEqual(subDaily.snapshot.entries[0].nickname, 'OneRttPro');
    assert.strictEqual(subDaily.snapshot.entries[0].isMe, true);
    assert.strictEqual(subDaily.snapshot.entries[0].participantId, undefined);
    assert.deepStrictEqual(subDaily.snapshot.me, {
      rank: 1,
      nickname: 'OneRttPro',
      totalPoints: 90,
      gamesCompleted: 1,
    });

    // Cache should now be warm so subsequent GET hits cache with 0 sheet reads
    sheetReadCounts.clear();
    const cachedGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_onertt_001',
    });
    assert.strictEqual(cachedGet.status, 'success');
    assert.strictEqual(cachedGet.cached, true);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries') || 0, 0);

    // Weekly snapshot period also works and performs only 1 sheet read (reusing in-memory rows)
    const subWeekly = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_onertt_001',
      nickname: 'OneRttPro',
      gameId: 'top_scorers',
      score: 10,
      includeSnapshotPeriod: 'weekly',
    });
    assert.strictEqual(subWeekly.status, 'success');
    assert.strictEqual(subWeekly.snapshot.period, 'weekly');
    assert.strictEqual(subWeekly.snapshot.me.totalPoints, 190);
    assert.strictEqual(
      sheetReadCounts.get('Daily_Leaderboard_Entries') || 0,
      1,
      '1-RTT weekly submit must reuse in-memory rows and perform exactly 1 sheet read'
    );

    // If snapshot construction throws after sheet write, submit still succeeds without snapshot
    ctx.buildDailyLeaderboardSnapshot_ = () => {
      throw new Error('Simulated snapshot failure');
    };
    const subFallback = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_onertt_001',
      nickname: 'OneRttPro',
      gameId: 'played_with',
      score: 5,
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(subFallback.status, 'success');
    assert.strictEqual(subFallback.upserted, 1);
    assert.strictEqual(subFallback.snapshot, undefined);
  });

  await test('GAS: 1-RTT submit reuses in-memory rows (1 read) and matches cold snapshot across upserts, appends, ties, nickname edits, and UTC+2 legacy Date cells', () => {
    const { ctx, post, get, sheetReadCounts } = createGasSandbox({ timeZone: 'Etc/GMT-2' });
    const sheet = ctx.ensureDailyLeaderboardSheet_(ctx.SpreadsheetApp.getActiveSpreadsheet());
    const nowMs = Date.now();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const yesterdayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs - 86400000));
    const todayParts = todayUtc.split('-').map(Number);
    // Legacy Date cell representing local midnight in UTC+2 (22:00 UTC the previous day)
    const legacyUtcPlus2Midnight = new Date(
      Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2], 0, 0, 0) - 2 * 3600 * 1000
    );
    const earlierTs = new Date(nowMs - 3600 * 1000).toISOString();
    const midTs = new Date(nowMs - 1800 * 1000).toISOString();

    sheet.getRange(2, 1, 5, 8).setValues([
      // Legacy Date cell in UTC+2 for a rival tied on points
      [legacyUtcPlus2Midnight, 'p_tie_alpha', 'AlphaTie', 'top_transfers', 9, 10, 90, earlierTs],
      // Second rival tied on points and timestamp -> nickname.localeCompare tie-break
      ["'" + todayUtc, 'p_tie_beta', 'BetaTie', 'top_transfers', 9, 10, 90, earlierTs],
      // Target player's existing today row (to be upserted) + historical row (for weekly window)
      ["'" + todayUtc, 'p_reuse_001', 'BeforeNick', 'top_transfers', 5, 10, 50, midTs],
      ["'" + yesterdayUtc, 'p_reuse_001', 'BeforeNick', 'top_scorers', 8, 10, 80, earlierTs],
      // Rival with yesterday score for weekly ranking
      ["'" + yesterdayUtc, 'p_tie_alpha', 'AlphaTie', 'top_scorers', 7, 10, 70, earlierTs],
    ]);

    function assertMatchesColdSnapshot(inlineSnap, period, participantId) {
      const coldFull = ctx.buildDailyLeaderboardSnapshot_(period, todayUtc);
      const coldFormatted = JSON.parse(
        JSON.stringify(
          ctx.formatDailyLeaderboardResponse_(
            {
              period: coldFull.period,
              utcDate: coldFull.utcDate,
              maxPoints: coldFull.maxPoints,
              maxGames: coldFull.maxGames,
              totalPlayers: coldFull.totalPlayers,
              updatedAt: coldFull.updatedAt,
              topEntries: coldFull.ranked.slice(0, 50),
              indexVersion: '',
              indexBuckets: 0,
            },
            participantId,
            period,
            todayUtc,
            false,
            coldFull
          )
        )
      );
      assert.strictEqual(inlineSnap.period, coldFormatted.period);
      assert.strictEqual(inlineSnap.utcDate, coldFormatted.utcDate);
      assert.strictEqual(inlineSnap.totalPlayers, coldFormatted.totalPlayers);
      assert.deepStrictEqual(inlineSnap.entries, coldFormatted.entries);
      assert.deepStrictEqual(inlineSnap.me, coldFormatted.me);
    }

    // 1. Daily 1-RTT submit: upsert existing game + append new game + nickname update
    sheetReadCounts.clear();
    const dailySub = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_reuse_001',
      nickname: 'AfterNick',
      entries: [
        { gameId: 'top_transfers', score: 9 }, // upserts 50 -> 90 (ties AlphaTie & BetaTie on 1st game)
        { gameId: 'played_with', score: 5 }, // appends new row (+100 -> 190 total)
      ],
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(dailySub.status, 'success');
    assert.ok(dailySub.snapshot, 'Expected inline daily snapshot');
    assert.strictEqual(
      sheetReadCounts.get('Daily_Leaderboard_Entries') || 0,
      1,
      'Daily 1-RTT submit must perform exactly 1 sheet read'
    );
    assert.strictEqual(dailySub.snapshot.totalPlayers, 3);
    assert.strictEqual(dailySub.snapshot.me.rank, 1);
    assert.strictEqual(dailySub.snapshot.me.nickname, 'AfterNick');
    assert.strictEqual(dailySub.snapshot.me.totalPoints, 190);
    // Warmed cache hit performs 0 reads and matches inline snapshot
    sheetReadCounts.clear();
    const dailyCached = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_reuse_001',
    });
    assert.strictEqual(dailyCached.cached, true);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries') || 0, 0);
    assert.deepStrictEqual(dailyCached.entries, dailySub.snapshot.entries);
    assert.deepStrictEqual(dailyCached.me, dailySub.snapshot.me);
    // Cold buildDailyLeaderboardSnapshot_ without preloaded still reads from sheet and matches exactly
    assertMatchesColdSnapshot(dailySub.snapshot, 'daily', 'p_reuse_001');
    assert.strictEqual(
      sheetReadCounts.get('Daily_Leaderboard_Entries') || 0,
      1,
      'Cold buildDailyLeaderboardSnapshot_ without preloaded must still read from the sheet'
    );

    // 2. Weekly 1-RTT submit with updateNicknameOnly: 1 sheet read and exact parity with cold weekly read
    sheetReadCounts.clear();
    const weeklyNickSub = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_reuse_001',
      nickname: 'FinalNick',
      updateNicknameOnly: true,
      includeSnapshotPeriod: 'weekly',
    });
    assert.strictEqual(weeklyNickSub.status, 'success');
    assert.ok(weeklyNickSub.snapshot, 'Expected inline weekly snapshot');
    assert.strictEqual(
      sheetReadCounts.get('Daily_Leaderboard_Entries') || 0,
      1,
      'Weekly 1-RTT updateNicknameOnly must perform exactly 1 sheet read'
    );
    assert.strictEqual(weeklyNickSub.snapshot.me.nickname, 'FinalNick');
    assert.strictEqual(weeklyNickSub.snapshot.me.totalPoints, 270); // 190 today + 80 yesterday
    assertMatchesColdSnapshot(weeklyNickSub.snapshot, 'weekly', 'p_reuse_001');
  });

  await test('Client: footy-lobby.js defers leaderboard hydration behind IntersectionObserver, hash, ?league=, intent, and idle fallback', () => {
    const lobbyCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');

    function runLobbyBoot({
      hash = '',
      search = '',
      hasIO = true,
      hasIdle = true,
      hasSection = true,
    } = {}) {
      let initCalls = 0;
      let ioCallback = null;
      let ioOptions = null;
      let ioObserved = null;
      let ioDisconnected = false;
      let idleCallback = null;
      let timeoutCallback = null;
      const sectionListeners = new Map();
      const windowListeners = new Map();

      const sectionEl = {
        id: 'fa-daily-leaderboard-section',
        addEventListener: (type, fn) => {
          if (!sectionListeners.has(type)) sectionListeners.set(type, []);
          sectionListeners.get(type).push(fn);
        },
        removeEventListener: (type, fn) => {
          const arr = sectionListeners.get(type) || [];
          sectionListeners.set(
            type,
            arr.filter((f) => f !== fn)
          );
        },
      };

      const doc = {
        readyState: 'complete',
        documentElement: { lang: 'en', setAttribute: () => {} },
        body: { classList: { add: () => {}, remove: () => {} } },
        getElementById: (id) =>
          id === 'fa-daily-leaderboard-section' && hasSection ? sectionEl : null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
      };

      const ctx = {
        document: doc,
        location: { href: 'https://playmaker.best/' + search + hash, pathname: '/', search, hash },
        navigator: { language: 'en-US' },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        FootyUI: {
          initAccentColor: () => {},
          initLobbyLeaderboard: () => {
            initCalls += 1;
          },
        },
        addEventListener: (type, fn) => {
          if (!windowListeners.has(type)) windowListeners.set(type, []);
          windowListeners.get(type).push(fn);
        },
        removeEventListener: (type, fn) => {
          const arr = windowListeners.get(type) || [];
          windowListeners.set(
            type,
            arr.filter((f) => f !== fn)
          );
        },
        setTimeout: (fn) => {
          timeoutCallback = fn;
          return 1;
        },
        clearTimeout: () => {},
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
      };
      if (hasIO) {
        ctx.IntersectionObserver = function (cb, opts) {
          ioCallback = cb;
          ioOptions = opts;
          return {
            observe: (el) => {
              ioObserved = el;
            },
            disconnect: () => {
              ioDisconnected = true;
            },
          };
        };
      }
      if (hasIdle) {
        ctx.requestIdleCallback = (cb) => {
          idleCallback = cb;
          return 1;
        };
      }
      ctx.window = ctx;
      ctx.globalThis = ctx;
      vm.createContext(ctx);
      vm.runInContext(lobbyCode, ctx, { filename: 'footy-lobby.js' });
      ctx.FootyLobby.init({ lang: 'en' });

      return {
        getInitCalls: () => initCalls,
        getIoCallback: () => ioCallback,
        getIoOptions: () => ioOptions,
        getIoObserved: () => ioObserved,
        isIoDisconnected: () => ioDisconnected,
        getIdleCallback: () => idleCallback,
        getTimeoutCallback: () => timeoutCallback,
        sectionListeners,
        sectionEl,
      };
    }

    // 1. Default boot above the fold: 0 calls until intersection, then 1 call + disconnect
    const s1 = runLobbyBoot();
    assert.strictEqual(s1.getInitCalls(), 0);
    assert.strictEqual(s1.getIoObserved(), s1.sectionEl);
    assert.strictEqual(s1.getIoOptions().rootMargin, '250px 0px');
    s1.getIoCallback()([{ isIntersecting: false }]);
    assert.strictEqual(s1.getInitCalls(), 0);
    s1.getIoCallback()([{ isIntersecting: true }]);
    assert.strictEqual(s1.getInitCalls(), 1);
    assert.strictEqual(s1.isIoDisconnected(), true);

    // 2. Direct hash boot hydrates immediately without observer
    const s2 = runLobbyBoot({ hash: '#fa-daily-leaderboard-section' });
    assert.strictEqual(s2.getInitCalls(), 1);
    assert.strictEqual(s2.getIoObserved(), null);

    // 2b. Private league deep link (?league=K7P9M2) hydrates immediately without observer
    const s2b = runLobbyBoot({ search: '?league=K7P9M2' });
    assert.strictEqual(s2b.getInitCalls(), 1);
    assert.strictEqual(s2b.getIoObserved(), null);

    // 3. Focusin intent hydrates once and cleans up
    const s3 = runLobbyBoot();
    assert.strictEqual(s3.getInitCalls(), 0);
    (s3.sectionListeners.get('focusin') || []).forEach((fn) => fn());
    assert.strictEqual(s3.getInitCalls(), 1);
    assert.strictEqual(s3.isIoDisconnected(), true);

    // 4. Fallback without IntersectionObserver uses requestIdleCallback, else setTimeout
    const s4 = runLobbyBoot({ hasIO: false, hasIdle: true });
    assert.strictEqual(s4.getInitCalls(), 0);
    assert.strictEqual(typeof s4.getIdleCallback(), 'function');
    s4.getIdleCallback()();
    assert.strictEqual(s4.getInitCalls(), 1);

    const s5 = runLobbyBoot({ hasIO: false, hasIdle: false });
    assert.strictEqual(s5.getInitCalls(), 0);
    assert.strictEqual(typeof s5.getTimeoutCallback(), 'function');
    s5.getTimeoutCallback()();
    assert.strictEqual(s5.getInitCalls(), 1);
  });

  await test('Client: deduplicates concurrent in-flight requests, reuses 60s TTL cache, and bypasses TTL on Retry', async () => {
    const { ctx, lbSection } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    let nowMs = 1_700_000_000_000;
    const origDateNow = ctx.Date.now;
    ctx.Date.now = () => nowMs;

    try {
      let fetchCount = 0;
      let resolvePending = null;
      const deferredFetch = () => {
        fetchCount += 1;
        return new Promise((resolve) => {
          resolvePending = () =>
            resolve({
              ok: true,
              json: async () => ({
                status: 'success',
                period: 'daily',
                maxGames: 12,
                totalPlayers: 5,
                entries: [
                  {
                    rank: 1,
                    nickname: `Hero${fetchCount}`,
                    gamesCompleted: 12,
                    totalPoints: 1100,
                    isMe: false,
                  },
                ],
                me: null,
              }),
            });
        });
      };

      // Two concurrent callers share exactly 1 in-flight fetch
      const p1 = ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: deferredFetch });
      const p2 = ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: deferredFetch });
      assert.strictEqual(fetchCount, 1);
      resolvePending();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.strictEqual(r1, r2);
      assert.strictEqual(r1.entries[0].nickname, 'Hero1');

      // Within 60s TTL, re-calling initLobbyLeaderboard or opening modal makes 0 extra GETs
      nowMs += 30_000;
      const r3 = await ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: deferredFetch });
      assert.strictEqual(fetchCount, 1);
      assert.strictEqual(r3.entries[0].nickname, 'Hero1');

      ui.openDailyLeaderboardModal({ lang: 'en', fetchImpl: deferredFetch });
      assert.strictEqual(fetchCount, 1);

      // Clicking Retry passes force: true and bypasses the 60s TTL cache
      const retryBtn = ctx.document.createElement('button');
      retryBtn.setAttribute('data-lb-action', 'retry');
      lbSection.appendChild(retryBtn);
      lbSection.dispatchEvent({ type: 'click', target: retryBtn });
      assert.strictEqual(fetchCount, 2);
      resolvePending();
      await new Promise((r) => setTimeout(r, 0));

      // After 60s TTL expires, next load issues a fresh GET
      nowMs += 61_000;
      const p4 = ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: deferredFetch });
      assert.strictEqual(fetchCount, 3);
      resolvePending();
      const r4 = await p4;
      assert.strictEqual(r4.entries[0].nickname, 'Hero3');
    } finally {
      ctx.Date.now = origDateNow;
    }
  });

  await test('Client: modal nickname submit updates in 1 RTT with snapshot and falls back to GET if omitted', async () => {
    const { ctx, document, elMap } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    // Pre-mount modal form elements in MiniDOM so _ensureFullModalEl binds submit listener
    const form = document.createElement('form');
    form.id = 'fa-lb-nickname-form';
    const input = document.createElement('input');
    input.id = 'fa-lb-nickname-input';
    const submitBtn = document.createElement('button');
    submitBtn.id = 'fa-lb-nickname-submit';
    const fb = document.createElement('p');
    fb.id = 'fa-lb-nickname-feedback';
    document.body.appendChild(form);
    document.body.appendChild(input);
    document.body.appendChild(submitBtn);
    document.body.appendChild(fb);

    let getCount = 0;
    let postBodies = [];
    let includeSnapshotInResponse = true;

    ctx.fetch = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      if (method === 'GET') {
        getCount += 1;
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'daily',
            maxGames: 12,
            totalPlayers: 2,
            entries: [
              {
                rank: 1,
                nickname: 'FallbackHero',
                gamesCompleted: 10,
                totalPoints: 950,
                isMe: true,
              },
            ],
            me: { rank: 1, nickname: 'FallbackHero', gamesCompleted: 10, totalPoints: 950 },
          }),
        };
      }
      const body = JSON.parse(init.body);
      postBodies.push(body);
      const resBody = { status: 'success', nickname: body.nickname };
      if (includeSnapshotInResponse) {
        resBody.snapshot = {
          status: 'success',
          period: body.includeSnapshotPeriod || 'daily',
          maxGames: 12,
          totalPlayers: 2,
          entries: [
            {
              rank: 1,
              nickname: body.nickname,
              gamesCompleted: 10,
              totalPoints: 990,
              isMe: true,
            },
          ],
          me: { rank: 1, nickname: body.nickname, gamesCompleted: 10, totalPoints: 990 },
        };
      }
      return { ok: true, json: async () => resBody };
    };

    // Hydrate initial state (1 GET), then open modal (0 extra GETs via TTL cache)
    await ui.initLobbyLeaderboard({ lang: 'en' });
    assert.strictEqual(getCount, 1);
    ui.openDailyLeaderboardModal({ lang: 'en' });
    assert.strictEqual(getCount, 1);

    // 1-RTT submit: 1 POST with includeSnapshotPeriod='daily', 0 follow-up GETs
    input.value = 'OneRttHero';
    const submitListeners = form.listeners.get('submit') || [];
    assert.strictEqual(submitListeners.length, 1);
    await submitListeners[0]({ preventDefault: () => {} });

    assert.strictEqual(postBodies.length, 1);
    assert.strictEqual(postBodies[0].includeSnapshotPeriod, 'daily');
    assert.strictEqual(getCount, 1);
    assert.ok(elMap['fa-lb-preview-table-wrap'].innerHTML.includes('OneRttHero'));
    assert.ok(elMap['fa-lb-personal-bar'].innerHTML.includes('OneRttHero'));

    // Backwards-compatible fallback when backend omits snapshot: 1 POST + 1 fallback GET
    includeSnapshotInResponse = false;
    input.value = 'FallbackHero';
    await submitListeners[0]({ preventDefault: () => {} });
    assert.strictEqual(postBodies.length, 2);
    assert.strictEqual(getCount, 2);
    assert.ok(elMap['fa-lb-preview-table-wrap'].innerHTML.includes('FallbackHero'));
  });

  await test('Accessibility: lobby & modal ARIA contracts, keyboard tablist switching, light contrast, and setFieldInvalid', async () => {
    // 1. Lobby HTML contracts (EN & ES structural parity)
    for (const [label, html] of [
      ['EN index.html', INDEX_HTML],
      ['ES es/index.html', ES_INDEX_HTML],
    ]) {
      assert.ok(
        html.includes('aria-controls="fa-lb-preview-panel"'),
        `${label}: expected aria-controls="fa-lb-preview-panel"`
      );
      assert.ok(
        html.includes('id="fa-lb-preview-panel" role="tabpanel" aria-labelledby="fa-lb-tab-daily"'),
        `${label}: expected role="tabpanel" wrapper`
      );
      assert.ok(html.includes('tabindex="0" data-lb-period="daily"'), `${label}: daily tabindex=0`);
      assert.ok(
        html.includes('tabindex="-1" data-lb-period="weekly"'),
        `${label}: weekly tabindex=-1`
      );
    }

    // 2. Editorial Light contrast override for .fa-lb-jump-btn
    const lbCss = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'css', 'leaderboard.css'),
      'utf8'
    );
    assert.ok(
      /\.fa-lb-jump-btn\s*\{[^}]*color:\s*#166534;/s.test(lbCss),
      'Expected light-default .fa-lb-jump-btn color to be #166534'
    );

    // 3. Modal source contracts: focusable scroll region, tablist/tabpanel wiring, table scope & aria-labelledby
    const lbSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'leaderboard.js'),
      'utf8'
    );
    assert.ok(
      lbSrc.includes("import { FootyDialog, moveFocusSafely, setFieldInvalid } from './dialog.js';")
    );
    assert.ok(
      lbSrc.includes(
        'id="fa-lb-modal-body" class="fa-lb-modal-body fa-scroll-region" tabindex="0" role="region"'
      )
    );
    assert.ok(lbSrc.includes("'Leaderboard standings'"));
    assert.ok(lbSrc.includes("'Tabla de clasificación'"));
    assert.ok(
      lbSrc.includes('id="fa-lb-modal-tabpanel" class="fa-lb-modal-tabpanel" role="tabpanel"')
    );
    assert.ok(lbSrc.includes('aria-controls="fa-lb-modal-tabpanel"'));
    assert.ok(
      lbSrc.includes(
        '<table class="fa-lb-table" aria-labelledby="${escapeStatsHtml(labelledBy)}">'
      ) && lbSrc.includes("labelledBy: 'fa-lb-modal-heading'")
    );
    assert.ok(
      lbSrc.includes('<th scope="col" class="fa-lb-th fa-lb-th--rank">') &&
        lbSrc.includes('<th scope="col" class="fa-lb-th">') &&
        lbSrc.includes('<th scope="col" class="fa-lb-th fa-lb-th--right">')
    );

    // 4. Lobby keyboard tablist navigation (ArrowRight, ArrowLeft, End, Home)
    const { ctx, elMap, lbSection, document } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();
    let focusedId = null;
    elMap['fa-lb-tab-daily']._onFocus = (el) => {
      focusedId = el.id;
    };
    elMap['fa-lb-tab-weekly']._onFocus = (el) => {
      focusedId = el.id;
    };

    const mockFetch = async (url) => ({
      ok: true,
      json: async () => ({
        status: 'success',
        period: url.includes('period=weekly') ? 'weekly' : 'daily',
        maxGames: url.includes('period=weekly') ? 84 : 12,
        totalPlayers: 1,
        entries: [
          { rank: 1, nickname: 'KeyNavPro', gamesCompleted: 5, totalPoints: 500, isMe: false },
        ],
        me: null,
      }),
    });

    await ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: mockFetch });
    assert.strictEqual(elMap['fa-lb-tab-daily'].getAttribute('tabindex'), '0');
    assert.strictEqual(elMap['fa-lb-tab-weekly'].getAttribute('tabindex'), '-1');
    assert.strictEqual(
      elMap['fa-lb-preview-panel'].getAttribute('aria-labelledby'),
      'fa-lb-tab-daily'
    );

    const dispatchKey = (key, target) => {
      let prevented = false;
      lbSection.dispatchEvent({
        type: 'keydown',
        key,
        target,
        preventDefault: () => {
          prevented = true;
        },
      });
      return prevented;
    };

    assert.strictEqual(dispatchKey('ArrowRight', elMap['fa-lb-tab-daily']), true);
    assert.strictEqual(focusedId, 'fa-lb-tab-weekly');
    assert.strictEqual(elMap['fa-lb-tab-weekly'].getAttribute('aria-selected'), 'true');
    assert.strictEqual(elMap['fa-lb-tab-weekly'].getAttribute('tabindex'), '0');
    assert.strictEqual(elMap['fa-lb-tab-daily'].getAttribute('tabindex'), '-1');
    assert.strictEqual(
      elMap['fa-lb-preview-panel'].getAttribute('aria-labelledby'),
      'fa-lb-tab-weekly'
    );

    assert.strictEqual(dispatchKey('Home', elMap['fa-lb-tab-weekly']), true);
    assert.strictEqual(focusedId, 'fa-lb-tab-daily');
    assert.strictEqual(elMap['fa-lb-tab-daily'].getAttribute('aria-selected'), 'true');
    assert.strictEqual(
      elMap['fa-lb-preview-panel'].getAttribute('aria-labelledby'),
      'fa-lb-tab-daily'
    );

    assert.strictEqual(dispatchKey('End', elMap['fa-lb-tab-daily']), true);
    assert.strictEqual(focusedId, 'fa-lb-tab-weekly');
    assert.strictEqual(elMap['fa-lb-tab-weekly'].getAttribute('aria-selected'), 'true');

    assert.strictEqual(dispatchKey('ArrowLeft', elMap['fa-lb-tab-weekly']), true);
    assert.strictEqual(focusedId, 'fa-lb-tab-daily');
    assert.strictEqual(elMap['fa-lb-tab-daily'].getAttribute('aria-selected'), 'true');

    // 5. Post-game card invalid nickname sets aria-invalid & aria-describedby and clears on input
    const container = document.createElement('div');
    container.id = 'fa-modal-daily-lb';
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
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', nickname: 'ValidNick' }),
      }),
    });

    assert.strictEqual(fb.id, 'fa-modal-daily-lb-feedback');
    input.value = 'a';
    await (form.listeners.get('submit') || [])[0]({ preventDefault: () => {} });
    assert.strictEqual(input.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(input.getAttribute('aria-describedby'), 'fa-modal-daily-lb-feedback');
    assert.ok(!fb.classList.contains('hidden'));

    // Typing clears invalid state
    input.value = 'ValidNick';
    input.dispatchEvent({ type: 'input', target: input });
    assert.strictEqual(input.getAttribute('aria-invalid'), null);
    assert.strictEqual(input.getAttribute('aria-describedby'), null);
  });

  await test('Accessibility: H2H table uses native toggle buttons, unique aria-controls, focus restore, and localized scroll region', async () => {
    const lbCss = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'css', 'leaderboard.css'),
      'utf8'
    );
    assert.ok(
      !lbCss.includes('.fa-lb-h2h-row:focus-visible'),
      'leaderboard.css must not keep .fa-lb-h2h-row:focus-visible'
    );
    assert.ok(
      !/\.fa-lb-h2h-row\s*\{[^}]*cursor:\s*pointer/s.test(lbCss),
      'leaderboard.css must not set cursor: pointer on .fa-lb-h2h-row'
    );
    assert.ok(
      /\.fa-lb-h2h-toggle-btn\s*\{[^}]*min-height:\s*44px;/s.test(lbCss),
      'leaderboard.css must set 44px minimum touch target on .fa-lb-h2h-toggle-btn'
    );
    assert.ok(
      lbCss.includes('.fa-lb-h2h-toggle-btn:focus-visible'),
      'leaderboard.css must style .fa-lb-h2h-toggle-btn:focus-visible'
    );
    assert.ok(
      lbCss.includes(":root[data-theme='dark'] .fa-lb-h2h-toggle-btn"),
      'leaderboard.css must include dark theme styles for .fa-lb-h2h-toggle-btn'
    );

    const rivals = [
      {
        nickname: 'ElMaestro',
        wins: 3,
        draws: 1,
        losses: 1,
        sharedGames: 5,
        netPoints: 120,
        games: [
          {
            gameId: 'top_transfers',
            utcDate: '2026-12-31',
            myPoints: 100,
            rivalPoints: 60,
            outcome: 'win',
          },
        ],
      },
      {
        nickname: 'FalseNine "9" [VIP]',
        wins: 1,
        draws: 0,
        losses: 2,
        sharedGames: 3,
        netPoints: -45,
        games: [
          {
            gameId: 'passport_fc',
            utcDate: '2026-12-30',
            myPoints: 50,
            rivalPoints: 95,
            outcome: 'loss',
          },
        ],
      },
    ];

    const decodeHtmlAttr = (val) =>
      String(val || '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

    const attachToggleQuery = (container, htmlGetter, focusLog, surface) => {
      container.querySelectorAll = (sel) => {
        if (sel !== 'button[data-lb-h2h-toggle]') return [];
        const html = htmlGetter();
        const matches = [];
        const re = /<button\b([^>]*)\bdata-lb-h2h-toggle="([^"]*)"([^>]*)>/g;
        let m;
        while ((m = re.exec(html)) !== null) {
          const toggleVal = decodeHtmlAttr(m[2]);
          matches.push({
            tagName: 'BUTTON',
            getAttribute: (attr) => (attr === 'data-lb-h2h-toggle' ? toggleVal : null),
            focus: () => {
              focusLog.push({ surface, rival: toggleVal });
            },
          });
        }
        return matches;
      };
    };

    const makeMockFetch = () => async (url) => ({
      ok: true,
      json: async () => ({
        status: 'success',
        period: url.includes('period=h2h')
          ? 'h2h'
          : url.includes('period=weekly')
            ? 'weekly'
            : 'daily',
        maxGames: 84,
        totalPlayers: 3,
        league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 3 },
        entries: [
          { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 5, totalPoints: 500, isMe: true },
        ],
        me: { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 5, totalPoints: 500, isMe: true },
        headToHead: rivals,
      }),
    });

    // 1. EN lobby + modal semantics, unique aria-controls, focus restoration, and special-char nicknames
    const { ctx, elMap, lbSection, localStorage, document } = createMiniDom('en');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-26' }])
    );
    localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');
    localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
    const h2hTab = document.createElement('button');
    h2hTab.id = 'fa-lb-tab-h2h';
    h2hTab.setAttribute('role', 'tab');
    h2hTab.setAttribute('data-lb-period', 'h2h');
    h2hTab.setAttribute('tabindex', '-1');
    lbSection.appendChild(h2hTab);
    elMap['fa-lb-tab-h2h'] = h2hTab;

    const focusLog = [];
    attachToggleQuery(
      lbSection,
      () => elMap['fa-lb-preview-table-wrap'].innerHTML,
      focusLog,
      'lobby'
    );

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();
    const mockFetch = makeMockFetch();
    await ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: mockFetch });

    // Switch lobby card to H2H tab
    lbSection.dispatchEvent({ type: 'click', target: h2hTab });
    await new Promise((r) => setImmediate(r));

    const lobbyHtmlCollapsed = elMap['fa-lb-preview-table-wrap'].innerHTML;
    assert.ok(
      !/<tr\b[^>]*role="button"/.test(lobbyHtmlCollapsed),
      'Lobby H2H <tr> must never carry role="button"'
    );
    assert.ok(
      !/<tr\b[^>]*tabindex=/.test(lobbyHtmlCollapsed),
      'Lobby H2H <tr> must never carry tabindex'
    );
    assert.ok(
      !/<tr\b[^>]*aria-expanded=/.test(lobbyHtmlCollapsed),
      'Lobby H2H <tr> must never carry aria-expanded'
    );
    assert.ok(
      !/<tr\b[^>]*data-lb-h2h-toggle=/.test(lobbyHtmlCollapsed),
      'Lobby H2H <tr> must never carry data-lb-h2h-toggle'
    );
    assert.ok(
      lobbyHtmlCollapsed.includes(
        '<div class="fa-lb-h2h-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="Head-to-head rivalries">'
      ),
      `Lobby H2H wrapper must expose scroll region attributes in EN: ${lobbyHtmlCollapsed}`
    );
    assert.ok(
      lobbyHtmlCollapsed.includes(
        '<button type="button" class="fa-lb-h2h-toggle-btn" data-lb-h2h-toggle="ElMaestro" aria-expanded="false">'
      ),
      'Collapsed lobby H2H row must render native toggle button without aria-controls'
    );

    // Custom keydown on section must not toggle H2H rows (native button handles via click)
    const fakeLobbyBtn = document.createElement('button');
    fakeLobbyBtn.setAttribute('data-lb-h2h-toggle', 'ElMaestro');
    lbSection.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      target: fakeLobbyBtn,
      preventDefault: () => {},
    });
    assert.ok(
      elMap['fa-lb-preview-table-wrap'].innerHTML.includes('aria-expanded="false"'),
      'Raw keydown on section must not toggle H2H row without click'
    );

    // Activate lobby toggle button via click (native button Enter/Space activation path)
    lbSection.dispatchEvent({ type: 'click', target: fakeLobbyBtn });
    const lobbyHtmlExpanded = elMap['fa-lb-preview-table-wrap'].innerHTML;
    assert.ok(
      lobbyHtmlExpanded.includes(
        'data-lb-h2h-toggle="ElMaestro" aria-expanded="true" aria-controls="fa-lb-title-h2h-detail-0"'
      ),
      'Expanded lobby button must reference container-scoped detail row ID'
    );
    assert.ok(
      lobbyHtmlExpanded.includes('<tr id="fa-lb-title-h2h-detail-0" class="fa-lb-h2h-detail-row">'),
      'Expanded lobby detail row must carry matching container-scoped ID'
    );
    assert.ok(
      lobbyHtmlExpanded.includes('data-lb-action="h2h-rematch"'),
      'Expanded H2H detail box must retain rematch button'
    );
    assert.deepStrictEqual(
      focusLog[focusLog.length - 1],
      { surface: 'lobby', rival: 'ElMaestro' },
      'Lobby toggle must restore focus to the same rival button'
    );

    // Collapse lobby toggle button and verify focus stays on same button
    lbSection.dispatchEvent({ type: 'click', target: fakeLobbyBtn });
    assert.ok(
      !elMap['fa-lb-preview-table-wrap'].innerHTML.includes('fa-lb-title-h2h-detail-0'),
      'Collapsing lobby toggle must remove detail row and aria-controls'
    );
    assert.deepStrictEqual(
      focusLog[focusLog.length - 1],
      { surface: 'lobby', rival: 'ElMaestro' },
      'Collapsing lobby toggle must restore focus to the same rival button'
    );

    // 2. Open full modal simultaneously and verify distinct aria-controls IDs + special-char nickname focus restore
    ui.openDailyLeaderboardModal({ lang: 'en', fetchImpl: mockFetch });
    await new Promise((r) => setImmediate(r));
    const modal = document.getElementById('fa-daily-leaderboard-modal');
    let modalBody = document.getElementById('fa-lb-modal-body');
    if (!modalBody) {
      modalBody = document.createElement('div');
      modalBody.id = 'fa-lb-modal-body';
      modal.appendChild(modalBody);
    }
    attachToggleQuery(modal, () => modalBody.innerHTML, focusLog, 'modal');

    const fakeSpecialBtn = document.createElement('button');
    fakeSpecialBtn.setAttribute('data-lb-h2h-toggle', 'FalseNine "9" [VIP]');
    modal.dispatchEvent({ type: 'click', target: fakeSpecialBtn });

    const modalHtmlExpanded = modalBody.innerHTML;
    const lobbyHtmlSimultaneous = elMap['fa-lb-preview-table-wrap'].innerHTML;
    assert.ok(
      !/<tr\b[^>]*role="button"/.test(modalHtmlExpanded),
      'Modal H2H <tr> must never carry role="button"'
    );
    assert.ok(
      modalHtmlExpanded.includes(
        'data-lb-h2h-toggle="FalseNine &quot;9&quot; [VIP]" aria-expanded="true" aria-controls="fa-lb-modal-heading-h2h-detail-1"'
      ),
      'Modal toggle button must escape special characters and use modal-scoped aria-controls ID'
    );
    assert.ok(
      modalHtmlExpanded.includes(
        '<tr id="fa-lb-modal-heading-h2h-detail-1" class="fa-lb-h2h-detail-row">'
      ),
      'Modal detail row must use modal-scoped ID'
    );
    assert.ok(
      lobbyHtmlSimultaneous.includes('aria-controls="fa-lb-title-h2h-detail-1"') &&
        lobbyHtmlSimultaneous.includes('id="fa-lb-title-h2h-detail-1"'),
      'Lobby detail row must use distinct lobby-scoped ID when both lobby and modal render simultaneously'
    );
    assert.deepStrictEqual(
      focusLog[focusLog.length - 1],
      { surface: 'modal', rival: 'FalseNine "9" [VIP]' },
      'Modal toggle must restore focus inside modal even with quotes/brackets in nickname'
    );

    // 3. Localized scroll region aria-label in ES and PT
    for (const [locale, expectedAria] of [
      ['es', 'Duelos cara a cara'],
      ['pt', 'Confrontos diretos'],
    ]) {
      const dom = createMiniDom(locale);
      dom.localStorage.setItem(
        'fa_private_leagues_v1',
        JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-26' }])
      );
      dom.localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');
      dom.localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
      const tab = dom.document.createElement('button');
      tab.id = 'fa-lb-tab-h2h';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('data-lb-period', 'h2h');
      dom.lbSection.appendChild(tab);
      dom.elMap['fa-lb-tab-h2h'] = tab;

      const localeUi = dom.ctx.FootyUI;
      localeUi._resetDailyLeaderboardStateForTest();
      await localeUi.initLobbyLeaderboard({ lang: locale, fetchImpl: makeMockFetch() });
      dom.lbSection.dispatchEvent({ type: 'click', target: tab });
      await new Promise((r) => setImmediate(r));
      const html = dom.elMap['fa-lb-preview-table-wrap'].innerHTML;
      assert.ok(
        html.includes(
          `<div class="fa-lb-h2h-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="${expectedAria}">`
        ),
        `Expected ${locale.toUpperCase()} scroll region aria-label "${expectedAria}" in: ${html}`
      );
    }
  });

  // ── Private Friend Leagues Tests ───────────────────────────────────────
  await test('GAS Private Leagues: create persists rows, sanitizes names, enforces 10-league cap and rate limit', () => {
    const { post, sheets } = createGasSandbox();

    // Validation & sanitization
    const badName = post({
      type: 'create_private_league',
      participantId: 'p_creator_01',
      nickname: 'Alex',
      leagueName: 'A',
    });
    assert.strictEqual(badName.status, 'error');
    assert.strictEqual(badName.code, 'invalid_league_name');

    // Formula neutralization & HTML stripping
    const created = post({
      type: 'create_private_league',
      participantId: 'p_creator_01',
      nickname: 'Alex',
      leagueName: '=<b>Sunday 5-a-Side</b>',
      url: 'https://playmaker.best/',
    });
    assert.strictEqual(created.status, 'success');
    assert.ok(/^[A-Z0-9]{6}$/.test(created.league.code));
    assert.strictEqual(created.league.name, '=Sunday 5-a-Side');
    assert.strictEqual(created.league.memberCount, 1);

    const leaguesSheet = sheets.get('Private_Leagues');
    const membersSheet = sheets.get('Private_League_Members');
    assert.ok(leaguesSheet, 'Expected Private_Leagues sheet');
    assert.ok(membersSheet, 'Expected Private_League_Members sheet');
    // Formula cell must be neutralized with leading single quote
    assert.strictEqual(leaguesSheet._rows[1][1], "'=Sunday 5-a-Side");
    assert.strictEqual(membersSheet._rows[1][0], created.league.code);
    assert.strictEqual(membersSheet._rows[1][1], 'p_creator_01');
    assert.strictEqual(membersSheet._rows[1][4], 'active');

    // Create 9 more leagues (total 10 = cap) -> hits rate limit at 11th or cap at 11th
    const sb2 = createGasSandbox();
    const mSheet = sb2.ctx.ensurePrivateLeagueMembersSheet_(
      sb2.ctx.getActiveSpreadsheetAndPersistId_()
    );
    const lSheet = sb2.ctx.ensurePrivateLeaguesSheet_(sb2.ctx.getActiveSpreadsheetAndPersistId_());
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 10; i++) {
      const code = `CAP00${i}`;
      lSheet.appendRow([code, `League ${i}`, 'p_cap_user', nowIso, nowIso]);
      mSheet.appendRow([code, 'p_cap_user', 'CapUser', nowIso, 'active']);
    }
    const overCap = sb2.post({
      type: 'create_private_league',
      participantId: 'p_cap_user',
      nickname: 'CapUser',
      leagueName: 'Eleventh League',
    });
    assert.strictEqual(overCap.status, 'error');
    assert.strictEqual(overCap.code, 'max_leagues_reached');

    // Rate limit enforcement (10/min per participant)
    const sbRl = createGasSandbox();
    let rateLimited = null;
    for (let i = 0; i < 12; i++) {
      const res = sbRl.post({
        type: 'create_private_league',
        participantId: 'p_rl_creator',
        nickname: 'Spammer',
        leagueName: `Group ${i}`,
      });
      if (res.status === 'rate_limited') {
        rateLimited = res;
        break;
      }
    }
    assert.ok(rateLimited, 'Expected rate_limited on create_private_league');
    assert.strictEqual(rateLimited.scope, 'participant');
  });

  await test('GAS Private Leagues: join is idempotent, enforces 50-member cap, and leave/rejoin works', () => {
    const { post, get } = createGasSandbox();

    const created = post({
      type: 'create_private_league',
      participantId: 'p_owner_01',
      nickname: 'Mateo',
      leagueName: 'Sunday 5-a-Side',
    });
    assert.strictEqual(created.status, 'success');
    const code = created.league.code;

    // Unknown code rejected
    const missing = post({
      type: 'join_private_league',
      participantId: 'p_friend_01',
      nickname: 'Alex',
      leagueCode: 'ZZZZZZ',
    });
    assert.strictEqual(missing.status, 'error');
    assert.strictEqual(missing.code, 'league_not_found');

    // Join friend
    const joined1 = post({
      type: 'join_private_league',
      participantId: 'p_friend_01',
      nickname: 'Alex',
      leagueCode: code.toLowerCase(),
    });
    assert.strictEqual(joined1.status, 'success');
    assert.strictEqual(joined1.alreadyMember, false);
    assert.strictEqual(joined1.league.memberCount, 2);

    // Idempotent second join
    const joined2 = post({
      type: 'join_private_league',
      participantId: 'p_friend_01',
      nickname: 'Alex',
      leagueCode: code,
    });
    assert.strictEqual(joined2.status, 'success');
    assert.strictEqual(joined2.alreadyMember, true);
    assert.strictEqual(joined2.league.memberCount, 2);

    // Leave league removes friend from standings
    const left = post({
      type: 'leave_private_league',
      participantId: 'p_friend_01',
      leagueCode: code,
    });
    assert.strictEqual(left.status, 'success');
    assert.strictEqual(left.left, true);
    assert.strictEqual(left.wasMember, true);

    const afterLeave = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_owner_01',
    });
    assert.strictEqual(afterLeave.status, 'success');
    assert.strictEqual(afterLeave.entries.length, 1);
    assert.strictEqual(afterLeave.entries[0].nickname, 'Mateo');

    // Rejoin reactivates row
    const rejoined = post({
      type: 'join_private_league',
      participantId: 'p_friend_01',
      nickname: 'Alex',
      leagueCode: code,
    });
    assert.strictEqual(rejoined.status, 'success');
    assert.strictEqual(rejoined.alreadyMember, false);
    assert.strictEqual(rejoined.league.memberCount, 2);

    // 50-member cap
    const sbCap = createGasSandbox();
    const doc = sbCap.ctx.getActiveSpreadsheetAndPersistId_();
    const lSheet = sbCap.ctx.ensurePrivateLeaguesSheet_(doc);
    const mSheet = sbCap.ctx.ensurePrivateLeagueMembersSheet_(doc);
    const nowIso = new Date().toISOString();
    lSheet.appendRow(['FULL50', 'Full Squad', 'p_m_00', nowIso, nowIso]);
    for (let i = 0; i < 50; i++) {
      mSheet.appendRow(['FULL50', `p_m_${String(i).padStart(2, '0')}`, `M${i}`, nowIso, 'active']);
    }
    const fullRes = sbCap.post({
      type: 'join_private_league',
      participantId: 'p_extra_51',
      nickname: 'LateComer',
      leagueCode: 'FULL50',
    });
    assert.strictEqual(fullRes.status, 'error');
    assert.strictEqual(fullRes.code, 'league_full');
  });

  await test('GAS Private Leagues: filters Daily/Weekly standings including out-of-top-50 and 0-pt members, caches 60s, and syncs nickname changes while skipping unchanged member writes', () => {
    const { ctx, post, get, sheets, sheetReadCounts, sheetWriteCounts, cacheTtls } =
      createGasSandbox();
    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    const todayUtc = new Date().toISOString().slice(0, 10);
    const threeDaysAgoUtc = new Date(Date.now() - 3 * 86400 * 1000).toISOString().slice(0, 10);

    // Seed 55 global players so our league members rank outside global top 50
    const lbSheet = ctx.ensureDailyLeaderboardSheet_(doc);
    const rows = [];
    for (let i = 1; i <= 55; i++) {
      rows.push([
        "'" + todayUtc,
        `p_global_${String(i).padStart(3, '0')}`,
        `Global${i}`,
        'top_transfers',
        10,
        10,
        100,
        new Date(Date.now() - 5000).toISOString(),
      ]);
    }
    // Add historical score (3 days ago) for Samira so she appears in Weekly but has 0 today
    rows.push([
      "'" + threeDaysAgoUtc,
      'p_samira_01',
      'Samira',
      'top_scorers',
      8,
      10,
      80,
      new Date(Date.now() - 3 * 86400 * 1000).toISOString(),
    ]);
    lbSheet.getRange(2, 1, rows.length, 8).setValues(rows);

    // Create league with Mateo, join Alex, Samira, and Tom (Tom has 0 scores ever)
    const created = post({
      type: 'create_private_league',
      participantId: 'p_mateo_01',
      nickname: 'Mateo',
      leagueName: 'Sunday 5-a-Side',
    });
    const code = created.league.code;
    post({
      type: 'join_private_league',
      participantId: 'p_alex_01',
      nickname: 'Alex',
      leagueCode: code,
    });
    post({
      type: 'join_private_league',
      participantId: 'p_samira_01',
      nickname: 'Samira',
      leagueCode: code,
    });
    post({
      type: 'join_private_league',
      participantId: 'p_tom_01',
      nickname: 'Tom',
      leagueCode: code,
    });

    // Mateo & Alex submit low scores (ranked outside global top 50)
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_mateo_01',
      nickname: 'Mateo',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 7, maxScore: 10 }],
    });
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_alex_01',
      nickname: 'Alex',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 5, maxScore: 10 }],
    });

    // Fetch Daily private league
    const daily1 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_alex_01',
    });
    assert.strictEqual(daily1.status, 'success');
    assert.strictEqual(daily1.cached, false);
    assert.strictEqual(daily1.league.code, code);
    assert.strictEqual(daily1.league.name, 'Sunday 5-a-Side');
    assert.strictEqual(daily1.league.memberCount, 4);
    assert.strictEqual(daily1.entries.length, 4);
    assert.strictEqual(daily1.entries[0].nickname, 'Mateo');
    assert.strictEqual(daily1.entries[0].rank, 1);
    assert.strictEqual(daily1.entries[0].totalPoints, 70);
    assert.strictEqual(daily1.entries[1].nickname, 'Alex');
    assert.strictEqual(daily1.entries[1].rank, 2);
    assert.strictEqual(daily1.entries[1].isMe, true);
    assert.strictEqual(daily1.me.rank, 2);
    // Samira and Tom have 0 points today and are both included
    assert.strictEqual(daily1.entries[2].totalPoints, 0);
    assert.strictEqual(daily1.entries[2].gamesCompleted, 0);
    assert.strictEqual(daily1.entries[3].totalPoints, 0);
    assert.strictEqual(daily1.entries[3].gamesCompleted, 0);
    // Never leak participantId
    assert.strictEqual(daily1.entries[0].participantId, undefined);

    // Verify 60s cache TTL and zero sheet reads on second fetch
    const cacheKey = `priv_league_v1_${code}_daily_${todayUtc}`;
    assert.strictEqual(cacheTtls.get(cacheKey), 60);
    const readsBefore = sheetReadCounts.get('Daily_Leaderboard_Entries') || 0;
    const daily2 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_alex_01',
    });
    assert.strictEqual(daily2.cached, true);
    assert.strictEqual(sheetReadCounts.get('Daily_Leaderboard_Entries') || 0, readsBefore);

    // Weekly includes Samira's 3-day-old 80 pts (she leads Weekly!)
    const weekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: code,
      participantId: 'p_alex_01',
    });
    assert.strictEqual(weekly.status, 'success');
    assert.strictEqual(weekly.entries[0].nickname, 'Samira');
    assert.strictEqual(weekly.entries[0].totalPoints, 80);

    // Updating Alex's nickname + score via submit_daily_leaderboard_score syncs Private_League_Members
    // once so the new nickname persists past 14-day Daily_Leaderboard_Entries pruning
    const memberWritesBefore = sheetWriteCounts.get('Private_League_Members') || 0;
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_alex_01',
      nickname: 'AlexTheGreat',
      utcDate: todayUtc,
      entries: [
        { gameId: 'top_transfers', score: 9, maxScore: 10 },
        { gameId: 'top_scorers', score: 10, maxScore: 10 },
      ],
    });
    assert.strictEqual(
      sheetWriteCounts.get('Private_League_Members') || 0,
      memberWritesBefore + 1,
      'Nickname change during score submit must persist to Private_League_Members'
    );
    const alexMemberRow = sheets
      .get('Private_League_Members')
      ._rows.find((r) => String(r[1]) === 'p_alex_01');
    assert.strictEqual(alexMemberRow[2], 'AlexTheGreat');

    const dailyAfterSync = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_alex_01',
    });
    assert.strictEqual(
      dailyAfterSync.cached,
      false,
      'Expected league cache invalidated on score sync'
    );
    assert.strictEqual(dailyAfterSync.entries[0].nickname, 'AlexTheGreat');
    assert.strictEqual(dailyAfterSync.entries[0].totalPoints, 190);
    assert.strictEqual(dailyAfterSync.entries[0].gamesCompleted, 2);

    // Subsequent score submission with the SAME nickname performs ZERO extra Private_League_Members writes
    const memberWritesAfterRename = sheetWriteCounts.get('Private_League_Members') || 0;
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_alex_01',
      nickname: 'AlexTheGreat',
      utcDate: todayUtc,
      entries: [{ gameId: 'club_connect', score: 2, maxScore: 5, won: true }],
    });
    assert.strictEqual(
      sheetWriteCounts.get('Private_League_Members') || 0,
      memberWritesAfterRename,
      'Unchanged nickname score submit must incur zero extra Private_League_Members writes'
    );
  });

  await test('GAS Private Leagues: prunes inactive leagues older than 90 days and keeps active ones', () => {
    const { ctx, sheets } = createGasSandbox();
    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    const lSheet = ctx.ensurePrivateLeaguesSheet_(doc);
    const mSheet = ctx.ensurePrivateLeagueMembersSheet_(doc);
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const oldIso = new Date(nowMs - 95 * 86400 * 1000).toISOString();
    const freshIso = new Date(nowMs - 10 * 86400 * 1000).toISOString();

    lSheet.appendRow(['OLD999', 'Stale League', 'p_old_1', oldIso, oldIso]);
    lSheet.appendRow(['NEW111', 'Active League', 'p_new_1', freshIso, freshIso]);
    mSheet.appendRow(['OLD999', 'p_old_1', 'OldUser', oldIso, 'active']);
    mSheet.appendRow(['OLD999', 'p_old_2', 'OldUser2', oldIso, 'active']);
    mSheet.appendRow(['NEW111', 'p_new_1', 'NewUser', freshIso, 'active']);

    const res = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res.prunedLeagues, 1);
    assert.strictEqual(res.prunedLeagueMembers, 2);
    assert.strictEqual(sheets.get('Private_Leagues')._rows.length, 2); // header + NEW111
    assert.strictEqual(sheets.get('Private_Leagues')._rows[1][0], 'NEW111');
    assert.strictEqual(sheets.get('Private_League_Members')._rows.length, 2); // header + p_new_1
  });

  await test('GAS Private Leagues: score submission refreshes Last Active At (bounded to 1 write/day) and Day 91 prune preserves active & pre-deploy stale leagues', () => {
    const { ctx, post, sheets, sheetWriteCounts } = createGasSandbox();
    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    const lSheet = ctx.ensurePrivateLeaguesSheet_(doc);
    const mSheet = ctx.ensurePrivateLeagueMembersSheet_(doc);
    const lbSheet = ctx.ensureDailyLeaderboardSheet_(doc);

    const day89Ms = Date.now();
    const day0Iso = new Date(day89Ms - 89 * 86400 * 1000).toISOString();
    const day89Date = ctx.formatDailyLeaderboardUtcDate_(new Date(day89Ms));
    const day89Iso = new Date(day89Ms).toISOString();
    const day91Ms = day89Ms + 2 * 86400 * 1000;

    // 1. ACTV01: Created on Day 0, active member submits a score on Day 89 via handleSubmitDailyLeaderboardScore_
    lSheet.appendRow(['ACTV01', 'Daily Grinders', 'p_active_1', day0Iso, day0Iso]);
    mSheet.appendRow(['ACTV01', 'p_active_1', 'Grinder', day0Iso, 'active']);

    // 2. STAL02: Pre-deploy stale league (Last Active At stuck at Day 0) with a Day 89 row already in Daily_Leaderboard_Entries
    lSheet.appendRow(['STAL02', 'Legacy Crew', 'p_legacy_1', day0Iso, day0Iso]);
    mSheet.appendRow(['STAL02', 'p_legacy_1', 'Legacy', day0Iso, 'active']);
    lbSheet.appendRow([
      "'" + day89Date,
      'p_legacy_1',
      'Legacy',
      'top_transfers',
      8,
      10,
      80,
      day89Iso,
    ]);

    // 3. DEAD03: Created on Day 0, no member activity in 90 days
    lSheet.appendRow(['DEAD03', 'Ghost Town', 'p_ghost_1', day0Iso, day0Iso]);
    mSheet.appendRow(['DEAD03', 'p_ghost_1', 'Ghost', day0Iso, 'active']);

    // 4. LEFT04: Created on Day 0, only member with a Day 89 score has status='left'
    lSheet.appendRow(['LEFT04', 'Former Squad', 'p_legacy_1', day0Iso, day0Iso]);
    mSheet.appendRow(['LEFT04', 'p_legacy_1', 'Legacy', day0Iso, 'left']);

    // Submit score on Day 89 for p_active_1 -> must touch ACTV01 Last Active At once
    sheetWriteCounts.clear();
    const sub1 = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_active_1',
      nickname: 'Grinder',
      utcDate: day89Date,
      entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10 }],
    });
    assert.strictEqual(sub1.status, 'success');
    assert.strictEqual(
      sheetWriteCounts.get('Private_Leagues') || 0,
      1,
      'First score submission of UTC day should update Private_Leagues Last Active At once'
    );
    assert.strictEqual(
      String(lSheet._rows[1][4]).slice(0, 10),
      day89Date,
      'ACTV01 Last Active At must refresh to Day 89'
    );

    // Second score submission on the same UTC day -> skips redundant Private_Leagues write
    sheetWriteCounts.clear();
    const sub2 = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_active_1',
      nickname: 'Grinder',
      utcDate: day89Date,
      entries: [{ gameId: 'top_scorers', score: 10, maxScore: 10 }],
    });
    assert.strictEqual(sub2.status, 'success');
    assert.strictEqual(
      sheetWriteCounts.get('Private_Leagues') || 0,
      0,
      'Same-day score submission must skip redundant Private_Leagues Last Active At writes'
    );

    // Run prune on Day 91: ACTV01 and STAL02 must survive; DEAD03 and LEFT04 must be pruned
    const pruneRes = ctx.pruneExpiredDailyLeaderboardEntries(day91Ms);
    assert.strictEqual(pruneRes.prunedLeagues, 2);
    assert.strictEqual(pruneRes.prunedLeagueMembers, 2);

    const remainingCodes = sheets
      .get('Private_Leagues')
      ._rows.slice(1)
      .map((r) => r[0]);
    assert.deepStrictEqual(remainingCodes, ['ACTV01', 'STAL02']);

    // STAL02's Last Active At must have been backfilled to Day 89 by the pre-prune backstop
    const stal02Row = sheets.get('Private_Leagues')._rows.find((r) => r[0] === 'STAL02');
    assert.ok(stal02Row, 'Expected STAL02 to survive pruning');
    assert.strictEqual(
      String(stal02Row[4]).slice(0, 10),
      day89Date,
      'Pre-prune backstop must update Last Active At on rescued league'
    );
  });

  await test('GAS Private Leagues: Joined At takes nickname precedence over older daily entries, and newer scores override later', () => {
    const { ctx, post, get, sheets } = createGasSandbox();
    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    const lbSheet = ctx.ensureDailyLeaderboardSheet_(doc);
    const nowMs = Date.now();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const t0Iso = new Date(nowMs - 2 * 3600 * 1000).toISOString();
    const t1Iso = new Date(nowMs - 1 * 3600 * 1000).toISOString();
    const t2Iso = new Date(nowMs + 1 * 3600 * 1000).toISOString();

    // Seed earlier T0 score under OldNick for both creator and joiner
    lbSheet.appendRow([
      "'" + todayUtc,
      'p_nick_create',
      'OldNick',
      'top_transfers',
      8,
      10,
      80,
      t0Iso,
    ]);
    lbSheet.appendRow([
      "'" + todayUtc,
      'p_nick_rejoin',
      'OldNick',
      'top_scorers',
      7,
      10,
      70,
      t0Iso,
    ]);

    // 1. Creator creates league at T0 + 1h (now) as NewNick -> NewNick must win over T0 OldNick
    const created = post({
      type: 'create_private_league',
      participantId: 'p_nick_create',
      nickname: 'NewNick',
      leagueName: 'Nick Precedence FC',
    });
    assert.strictEqual(created.status, 'success');
    const code = created.league.code;

    const snapCreate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_nick_create',
    });
    assert.strictEqual(snapCreate.status, 'success');
    assert.strictEqual(snapCreate.entries[0].nickname, 'NewNick');
    assert.strictEqual(snapCreate.entries[0].totalPoints, 80);
    assert.strictEqual(snapCreate.me.nickname, 'NewNick');

    // 2. Active member joins as OldNick earlier, then rejoins as NewNick -> Joined At updates & NewNick wins
    const mSheet = sheets.get('Private_League_Members');
    mSheet.appendRow([code, 'p_nick_rejoin', 'OldNick', t1Iso, 'active']);
    const rejoinRes = post({
      type: 'join_private_league',
      participantId: 'p_nick_rejoin',
      nickname: 'NewNick',
      leagueCode: code,
    });
    assert.strictEqual(rejoinRes.status, 'success');
    assert.strictEqual(rejoinRes.alreadyMember, true);

    const rejoinMemberRow = mSheet._rows.find((r) => r[1] === 'p_nick_rejoin');
    assert.strictEqual(rejoinMemberRow[2], 'NewNick');
    assert.ok(
      Date.parse(String(rejoinMemberRow[3])) > Date.parse(t1Iso),
      'Rejoining with a new nickname must update Joined At (column 4)'
    );

    const snapRejoin = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_nick_rejoin',
    });
    assert.strictEqual(snapRejoin.status, 'success');
    const rejoinEntry = snapRejoin.entries.find((e) => e.isMe);
    assert.ok(rejoinEntry, 'Expected rejoining member entry');
    assert.strictEqual(rejoinEntry.nickname, 'NewNick');
    assert.strictEqual(rejoinEntry.totalPoints, 70);
    assert.strictEqual(snapRejoin.me.nickname, 'NewNick');

    // 3. Submitting a newer score at T0 + 2h as LaterNick overrides NewNick
    lbSheet.appendRow([
      "'" + todayUtc,
      'p_nick_create',
      'LaterNick',
      'top_scorers',
      9,
      10,
      90,
      t2Iso,
    ]);
    ctx.invalidatePrivateLeagueCache_(code, todayUtc);

    const snapLater = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_nick_create',
    });
    assert.strictEqual(snapLater.status, 'success');
    assert.strictEqual(snapLater.entries[0].nickname, 'LaterNick');
    assert.strictEqual(snapLater.entries[0].totalPoints, 170);
    assert.strictEqual(snapLater.me.nickname, 'LaterNick');

    // 4. Same-millisecond tie: Joined At === Daily_Leaderboard_Entries Updated At preserves member nickname
    const tieIso = new Date(nowMs + 2 * 3600 * 1000).toISOString();
    lbSheet.appendRow([
      "'" + todayUtc,
      'p_nick_tie',
      'StaleSameMs',
      'top_transfers',
      6,
      10,
      60,
      tieIso,
    ]);
    mSheet.appendRow([code, 'p_nick_tie', 'RejoinedSameMs', tieIso, 'active']);
    ctx.invalidatePrivateLeagueCache_(code, todayUtc);

    const snapTie = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_nick_tie',
    });
    assert.strictEqual(snapTie.status, 'success');
    assert.strictEqual(snapTie.me.nickname, 'RejoinedSameMs');
    assert.strictEqual(snapTie.me.totalPoints, 60);
  });

  await test('GAS Private Leagues: create & join reuse post-write rows, mark touched cache, eliminate post-lock Sheets v4 reads, and match cold-cache rebuilds across all paths', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { ctx, post, get, sheets, cacheStore, v4Calls } = sb;
    const today = new Date().toISOString().slice(0, 10);

    // Seed sheets + warm V4 init/header caches via a cold warmup
    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    ctx.ensurePrivateLeaguesSheet_(doc);
    ctx.ensurePrivateLeagueMembersSheet_(doc);
    ctx.ensureDailyLeaderboardSheet_(doc);

    // Track lock state on every v4 call by wrapping acquire/release
    let lockHeld = false;
    const origAcquire = ctx.acquireSheetWriteLock_;
    const origRelease = ctx.releaseSheetWriteLock_;
    const taggedV4Calls = [];
    const origBatchGet = ctx.Sheets.Spreadsheets.Values.batchGet;
    const origGet = ctx.Sheets.Spreadsheets.Values.get;
    ctx.acquireSheetWriteLock_ = (...args) => {
      const res = origAcquire(...args);
      if (res && res.acquired) lockHeld = true;
      return res;
    };
    ctx.releaseSheetWriteLock_ = (...args) => {
      lockHeld = false;
      return origRelease(...args);
    };
    ctx.Sheets.Spreadsheets.Values.batchGet = (id, params) => {
      taggedV4Calls.push({
        method: 'batchGet',
        lockHeld,
        ranges: Array.from((params && params.ranges) || []),
      });
      return origBatchGet(id, params);
    };
    ctx.Sheets.Spreadsheets.Values.get = (id, range) => {
      taggedV4Calls.push({ method: 'get', lockHeld, range });
      return origGet(id, range);
    };

    const postLockReads = () => taggedV4Calls.filter((c) => !c.lockHeld);
    const resetCalls = () => {
      taggedV4Calls.length = 0;
      v4Calls.length = 0;
    };

    // 1. Create with entries + includeSnapshotPeriod='daily': 0 post-lock batchGet, 0 post-lock get
    resetCalls();
    const created = post({
      type: 'create_private_league',
      participantId: 'p_reuse_creator',
      nickname: 'ReuseCreator',
      leagueName: 'Reuse FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [
        { gameId: 'top_transfers', score: 9, maxScore: 10 },
        { gameId: 'top_scorers', score: 8, maxScore: 10 },
      ],
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.upserted, 2);
    assert.ok(created.snapshot);
    assert.strictEqual(created.snapshot.me.totalPoints, 170);
    assert.strictEqual(created.snapshot.me.gamesCompleted, 2);
    assert.strictEqual(
      cacheStore.get(ctx.getPrivateLeagueTouchedCacheKey_(created.league.code, today)),
      'true',
      'create_private_league must mark touched cache key true'
    );
    assert.strictEqual(
      postLockReads().filter((c) => c.method === 'batchGet').length,
      0,
      'create_private_league with entries must execute 0 post-lock batchGet calls'
    );
    assert.strictEqual(
      postLockReads().filter((c) => c.method === 'get').length,
      0,
      'create_private_league with entries must execute 0 post-lock Values.get calls for single-league player'
    );

    // Matches cache hit AND fresh cold-cache rebuild (which runs 3-sheet batchGet)
    const cachedCreateGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: created.league.code,
      participantId: 'p_reuse_creator',
    });
    assert.strictEqual(cachedCreateGet.cached, true);
    assert.deepStrictEqual(cachedCreateGet.entries, created.snapshot.entries);
    assert.deepStrictEqual(cachedCreateGet.me, created.snapshot.me);
    assert.deepStrictEqual(cachedCreateGet.league, created.snapshot.league);

    cacheStore.delete(ctx.getPrivateLeagueCacheKey_(created.league.code, 'daily', today));
    resetCalls();
    const coldCreateGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: created.league.code,
      participantId: 'p_reuse_creator',
    });
    assert.strictEqual(coldCreateGet.cached, false);
    assert.deepStrictEqual(coldCreateGet.entries, created.snapshot.entries);
    assert.deepStrictEqual(coldCreateGet.me, created.snapshot.me);
    assert.deepStrictEqual(coldCreateGet.league, created.snapshot.league);
    assert.strictEqual(
      taggedV4Calls.filter((c) => c.method === 'batchGet' && c.ranges.length === 3).length,
      1,
      'Cold handleGetPrivateLeagueLeaderboard_ must retain 3-sheet batchGet fallback'
    );

    // 2. Join (new member append) with entries + includeSnapshotPeriod='weekly': 0 post-lock reads
    resetCalls();
    const joinedNew = post({
      type: 'join_private_league',
      participantId: 'p_reuse_joiner',
      nickname: 'ReuseJoiner',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'weekly',
      entries: [{ gameId: 'top_transfers', score: 10, maxScore: 10 }],
    });
    assert.strictEqual(joinedNew.status, 'success');
    assert.strictEqual(joinedNew.alreadyMember, false);
    assert.strictEqual(joinedNew.snapshot.league.memberCount, 2);
    assert.strictEqual(joinedNew.snapshot.me.totalPoints, 100);
    assert.strictEqual(
      postLockReads().length,
      0,
      'join_private_league (new member) with entries must execute 0 post-lock Sheets v4 reads'
    );

    cacheStore.delete(ctx.getPrivateLeagueCacheKey_(created.league.code, 'weekly', today));
    const coldJoinNewGet = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: created.league.code,
      participantId: 'p_reuse_joiner',
    });
    assert.deepStrictEqual(coldJoinNewGet.entries, joinedNew.snapshot.entries);
    assert.deepStrictEqual(coldJoinNewGet.me, joinedNew.snapshot.me);

    // 3. Join (active member nickname update) with entries + includeSnapshotPeriod='daily': 0 post-lock reads
    // Clear touched cache key first to prove alreadyMember path marks it touched!
    cacheStore.delete(ctx.getPrivateLeagueTouchedCacheKey_(created.league.code, today));
    resetCalls();
    const joinedNickUpdate = post({
      type: 'join_private_league',
      participantId: 'p_reuse_joiner',
      nickname: 'RenamedJoiner',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_scorers', score: 9, maxScore: 10 }],
    });
    assert.strictEqual(joinedNickUpdate.status, 'success');
    assert.strictEqual(joinedNickUpdate.alreadyMember, true);
    assert.strictEqual(joinedNickUpdate.snapshot.me.nickname, 'RenamedJoiner');
    assert.strictEqual(joinedNickUpdate.snapshot.me.totalPoints, 190);
    assert.strictEqual(
      cacheStore.get(ctx.getPrivateLeagueTouchedCacheKey_(created.league.code, today)),
      'true',
      'join_private_league (alreadyMember) must mark touched cache key true'
    );
    assert.strictEqual(
      postLockReads().length,
      0,
      'join_private_league (active nickname update) with entries must execute 0 post-lock Sheets v4 reads'
    );

    cacheStore.delete(ctx.getPrivateLeagueCacheKey_(created.league.code, 'daily', today));
    const coldNickGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: created.league.code,
      participantId: 'p_reuse_joiner',
    });
    assert.deepStrictEqual(coldNickGet.entries, joinedNickUpdate.snapshot.entries);
    assert.deepStrictEqual(coldNickGet.me, joinedNickUpdate.snapshot.me);

    // 4. Join (inactive rejoin overwrite) with empty entries + includeSnapshotPeriod='daily':
    //    0 post-lock batchGet, exactly 1 post-lock Values.get on Daily_Leaderboard_Entries only
    const left = post({
      type: 'leave_private_league',
      participantId: 'p_reuse_joiner',
      leagueCode: created.league.code,
    });
    assert.strictEqual(left.status, 'success');

    resetCalls();
    const rejoinedEmpty = post({
      type: 'join_private_league',
      participantId: 'p_reuse_joiner',
      nickname: 'RejoinedHero',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [],
    });
    assert.strictEqual(rejoinedEmpty.status, 'success');
    assert.strictEqual(rejoinedEmpty.alreadyMember, false);
    assert.strictEqual(rejoinedEmpty.snapshot.league.memberCount, 2);
    assert.strictEqual(rejoinedEmpty.snapshot.me.nickname, 'RejoinedHero');
    assert.strictEqual(rejoinedEmpty.snapshot.me.totalPoints, 190);
    assert.strictEqual(
      postLockReads().filter((c) => c.method === 'batchGet').length,
      0,
      'join_private_league with empty entries must execute 0 post-lock batchGet calls'
    );
    const joinEmptyGets = postLockReads().filter((c) => c.method === 'get');
    assert.strictEqual(
      joinEmptyGets.length,
      1,
      'join_private_league with empty entries must execute exactly 1 post-lock Values.get call'
    );
    assert.ok(
      joinEmptyGets[0].range.startsWith("'Daily_Leaderboard_Entries'!A2:"),
      `Expected Daily_Leaderboard_Entries read, got ${joinEmptyGets[0].range}`
    );

    cacheStore.delete(ctx.getPrivateLeagueCacheKey_(created.league.code, 'daily', today));
    const coldRejoinGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: created.league.code,
      participantId: 'p_reuse_joiner',
    });
    assert.deepStrictEqual(coldRejoinGet.entries, rejoinedEmpty.snapshot.entries);
    assert.deepStrictEqual(coldRejoinGet.me, rejoinedEmpty.snapshot.me);

    // 5. Create with empty entries + includeSnapshotPeriod='weekly':
    //    0 post-lock batchGet, exactly 1 post-lock Values.get on Daily_Leaderboard_Entries only
    resetCalls();
    const createdEmpty = post({
      type: 'create_private_league',
      participantId: 'p_reuse_creator',
      nickname: 'ReuseCreator',
      leagueName: 'Empty Entries FC',
      utcDate: today,
      includeSnapshotPeriod: 'weekly',
      entries: [],
    });
    assert.strictEqual(createdEmpty.status, 'success');
    assert.strictEqual(createdEmpty.snapshot.me.totalPoints, 170);
    assert.strictEqual(
      postLockReads().filter((c) => c.method === 'batchGet').length,
      0,
      'create_private_league with empty entries must execute 0 post-lock batchGet calls'
    );
    const createEmptyGets = postLockReads().filter((c) => c.method === 'get');
    assert.strictEqual(
      createEmptyGets.length,
      1,
      'create_private_league with empty entries must execute exactly 1 post-lock Values.get call'
    );
    assert.ok(
      createEmptyGets[0].range.startsWith("'Daily_Leaderboard_Entries'!A2:"),
      `Expected Daily_Leaderboard_Entries read, got ${createEmptyGets[0].range}`
    );

    // 6. Multi-league participant with an untouched other league still updates the untouched league's Last Active At
    const leaguesSheet = sheets.get('Private_Leagues');
    const oldIso = '2026-01-01T00:00:00.000Z';
    const firstLeagueRow = leaguesSheet._rows.find((r) => r[0] === created.league.code);
    firstLeagueRow[4] = oldIso;
    cacheStore.delete(ctx.getPrivateLeagueTouchedCacheKey_(created.league.code, today));

    const createdThird = post({
      type: 'create_private_league',
      participantId: 'p_reuse_creator',
      nickname: 'ReuseCreator',
      leagueName: 'Third FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'club_connect', score: 1, maxScore: 5, won: true }],
    });
    assert.strictEqual(createdThird.status, 'success');
    assert.notStrictEqual(
      firstLeagueRow[4],
      oldIso,
      'touchPrivateLeaguesLastActiveForParticipant_ must still refresh other untouched leagues'
    );
  });

  await test('GAS Private Leagues: negative caches missing league codes for 60s across daily/weekly, clears on create, and short-circuits SpreadsheetApp fallback', () => {
    const todayUtc = new Date().toISOString().slice(0, 10);

    // 1. Warm Sheets v4 path: first miss hits Sheets once and caches { notFound: true } for 60s;
    //    subsequent daily & weekly lookups hit CacheService with zero Sheets reads.
    const sbV4 = createGasSandbox({ enableSheetsV4: true });
    const seedV4 = sbV4.post({
      type: 'create_private_league',
      participantId: 'p_neg_owner',
      nickname: 'Owner',
      leagueName: 'Existing FC',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10 }],
    });
    assert.strictEqual(seedV4.status, 'success');

    sbV4.rpcCounts.v4BatchGet = 0;
    sbV4.rpcCounts.v4Get = 0;
    sbV4.rpcCounts.getActiveSpreadsheet = 0;
    sbV4.sheetReadCounts.clear();

    const firstMiss = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'MISS99',
      participantId: 'p_neg_owner',
    });
    assert.strictEqual(firstMiss.status, 'error');
    assert.strictEqual(firstMiss.code, 'league_not_found');
    assert.strictEqual(
      sbV4.rpcCounts.v4BatchGet,
      1,
      'First missing-league lookup should check Sheets once'
    );
    assert.deepStrictEqual(JSON.parse(sbV4.cacheStore.get('priv_league_v1_notfound_MISS99')), {
      notFound: true,
    });
    assert.strictEqual(
      sbV4.cacheTtls.get('priv_league_v1_notfound_MISS99'),
      60,
      'Negative cache TTL must be 60 seconds'
    );

    sbV4.rpcCounts.v4BatchGet = 0;
    sbV4.rpcCounts.v4Get = 0;
    sbV4.rpcCounts.getActiveSpreadsheet = 0;
    sbV4.sheetReadCounts.clear();

    const secondMissDaily = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'MISS99',
      participantId: 'p_neg_owner',
    });
    const secondMissWeekly = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: 'MISS99',
      participantId: 'p_neg_owner',
    });
    assert.strictEqual(secondMissDaily.status, 'error');
    assert.strictEqual(secondMissDaily.code, 'league_not_found');
    assert.strictEqual(secondMissWeekly.status, 'error');
    assert.strictEqual(secondMissWeekly.code, 'league_not_found');
    assert.strictEqual(
      sbV4.rpcCounts.v4BatchGet,
      0,
      'Cached negative daily/weekly lookups must execute 0 v4 batchGet calls'
    );
    assert.strictEqual(
      sbV4.rpcCounts.v4Get,
      0,
      'Cached negative daily/weekly lookups must execute 0 v4 get calls'
    );
    assert.strictEqual(
      sbV4.rpcCounts.getActiveSpreadsheet,
      0,
      'Cached negative daily/weekly lookups must execute 0 SpreadsheetApp calls'
    );
    assert.strictEqual(
      sbV4.sheetReadCounts.size,
      0,
      'Cached negative daily/weekly lookups must execute 0 sheet reads'
    );

    // 2. handleCreatePrivateLeague_ clears any prior negative cache entry for the created code.
    sbV4.ctx.generatePrivateLeagueCode_ = () => 'NEW123';
    const preCreateProbe = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'NEW123',
      participantId: 'p_neg_creator',
    });
    assert.strictEqual(preCreateProbe.code, 'league_not_found');
    assert.strictEqual(
      sbV4.cacheStore.has('priv_league_v1_notfound_NEW123'),
      true,
      'Probing nonexistent code should populate negative cache'
    );

    const created = sbV4.post({
      type: 'create_private_league',
      participantId: 'p_neg_creator',
      nickname: 'Creator',
      leagueName: 'Fresh FC',
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.league.code, 'NEW123');
    assert.strictEqual(
      sbV4.cacheStore.has('priv_league_v1_notfound_NEW123'),
      false,
      'handleCreatePrivateLeague_ must clear negative cache key for newly created code'
    );

    const postCreateRes = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'NEW123',
      participantId: 'p_neg_creator',
    });
    assert.strictEqual(postCreateRes.status, 'success');
    assert.strictEqual(postCreateRes.league.code, 'NEW123');
    assert.strictEqual(postCreateRes.league.name, 'Fresh FC');

    // 3. SpreadsheetApp fallback short-circuits after reading Private_Leagues on a miss,
    //    skipping Private_League_Members and Daily_Leaderboard_Entries completely.
    const sbFallback = createGasSandbox();
    const seedFb = sbFallback.post({
      type: 'create_private_league',
      participantId: 'p_fb_owner',
      nickname: 'FallbackOwner',
      leagueName: 'Fallback FC',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10 }],
    });
    assert.strictEqual(seedFb.status, 'success');
    const existingCode = seedFb.league.code;

    sbFallback.sheetReadCounts.clear();
    const fbMiss = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'NOPE42',
      participantId: 'p_fb_owner',
    });
    assert.strictEqual(fbMiss.status, 'error');
    assert.strictEqual(fbMiss.code, 'league_not_found');
    assert.strictEqual(
      sbFallback.sheetReadCounts.get('Private_Leagues'),
      1,
      'SpreadsheetApp fallback should read Private_Leagues once on miss'
    );
    assert.strictEqual(
      sbFallback.sheetReadCounts.get('Private_League_Members') || 0,
      0,
      'SpreadsheetApp fallback must skip Private_League_Members on missing league code'
    );
    assert.strictEqual(
      sbFallback.sheetReadCounts.get('Daily_Leaderboard_Entries') || 0,
      0,
      'SpreadsheetApp fallback must skip Daily_Leaderboard_Entries on missing league code'
    );
    assert.strictEqual(
      sbFallback.cacheTtls.get('priv_league_v1_notfound_NOPE42'),
      60,
      'SpreadsheetApp fallback miss must still write 60s negative cache entry'
    );

    // Subsequent daily & weekly misses in fallback mode perform zero sheet reads
    const fbMissRepeatDaily = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'NOPE42',
      participantId: 'p_fb_owner',
    });
    const fbMissRepeatWeekly = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: 'NOPE42',
      participantId: 'p_fb_owner',
    });
    assert.strictEqual(fbMissRepeatDaily.code, 'league_not_found');
    assert.strictEqual(fbMissRepeatWeekly.code, 'league_not_found');
    assert.strictEqual(
      sbFallback.sheetReadCounts.get('Private_Leagues'),
      1,
      'Repeated misses must hit negative cache with zero additional Private_Leagues reads'
    );

    // Valid league lookup in SpreadsheetApp fallback still resolves normally
    sbFallback.cacheStore.delete(`priv_league_v1_${existingCode}_daily_${todayUtc}`);
    const fbValid = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: existingCode,
      participantId: 'p_fb_owner',
    });
    assert.strictEqual(fbValid.status, 'success');
    assert.strictEqual(fbValid.league.code, existingCode);
    assert.strictEqual(fbValid.entries.length, 1);
    assert.strictEqual(fbValid.entries[0].totalPoints, 90);
  });

  await test('Client Private Leagues: create & join await syncOptedInDailyScores before loading standings and tolerate sync failures', async () => {
    const today = new Date().toISOString().slice(0, 10);

    async function runOnboardingFlow(mode, { failSync = false } = {}) {
      const { ctx, document, localStorage } = createMiniDom('en');
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();

      localStorage.setItem(
        'footy_v2_top_transfers',
        JSON.stringify({
          played: 1,
          won: 1,
          streak: 1,
          maxStreak: 1,
          lastPlayedDate: today,
          lastPuzzleNum: 100,
          history: { 100: { date: today, won: true, outcome: 'win', score: 9, maxScore: 10 } },
        })
      );

      let syncedPoints = 0;
      const callOrder = [];
      let resolveStandingsFetch = null;
      const standingsFetched = new Promise((resolve) => {
        resolveStandingsFetch = resolve;
      });

      const fetchImpl = async (url, init) => {
        if (init && init.method === 'POST') {
          const body = JSON.parse(init.body);
          if (body.type === 'create_private_league') {
            callOrder.push('create_private_league');
            return {
              ok: true,
              json: async () => ({
                status: 'success',
                nickname: body.nickname,
                league: { code: 'SYNC01', name: body.leagueName, memberCount: 1 },
              }),
            };
          }
          if (body.type === 'join_private_league') {
            callOrder.push('join_private_league');
            return {
              ok: true,
              json: async () => ({
                status: 'success',
                alreadyMember: false,
                nickname: body.nickname,
                league: { code: 'SYNC02', name: 'Joined Crew', memberCount: 2 },
              }),
            };
          }
          if (body.type === 'submit_daily_leaderboard_score') {
            callOrder.push('submit_start');
            await new Promise((r) => setTimeout(r, 25));
            if (failSync) {
              callOrder.push('submit_error');
              throw new Error('Simulated offline failure');
            }
            syncedPoints = 90;
            callOrder.push('submit_done');
            return {
              ok: true,
              json: async () => ({ status: 'success', nickname: body.nickname, upserted: 1 }),
            };
          }
        }
        if (String(url).includes('leagueCode=SYNC0')) {
          callOrder.push(`get_standings:pts=${syncedPoints}`);
          const resp = {
            status: 'success',
            period: 'daily',
            maxGames: 12,
            totalPlayers: 1,
            league: {
              code: mode === 'create' ? 'SYNC01' : 'SYNC02',
              name: mode === 'create' ? 'Sunday 5-a-Side' : 'Joined Crew',
              memberCount: 1,
            },
            entries: [
              {
                rank: 1,
                nickname: 'Alex',
                gamesCompleted: syncedPoints > 0 ? 1 : 0,
                totalPoints: syncedPoints,
                isMe: true,
              },
            ],
            me: {
              rank: 1,
              nickname: 'Alex',
              gamesCompleted: syncedPoints > 0 ? 1 : 0,
              totalPoints: syncedPoints,
            },
          };
          resolveStandingsFetch(resp);
          return { ok: true, json: async () => resp };
        }
        return {
          ok: true,
          json: async () => ({ status: 'success', period: 'daily', entries: [], totalPlayers: 0 }),
        };
      };

      const modal = ui.openDailyLeaderboardModal({ lang: 'en', fetchImpl });
      const form = document.createElement('form');
      form.id = mode === 'create' ? 'fa-lb-create-league-form' : 'fa-lb-join-league-form';
      if (mode === 'create') {
        const nameInput = document.createElement('input');
        nameInput.id = 'fa-lb-create-name';
        nameInput.value = 'Sunday 5-a-Side';
        const nickInput = document.createElement('input');
        nickInput.id = 'fa-lb-create-nick';
        nickInput.value = 'Alex';
        form.appendChild(nameInput);
        form.appendChild(nickInput);
      } else {
        const codeInput = document.createElement('input');
        codeInput.id = 'fa-lb-join-code';
        codeInput.value = 'SYNC02';
        const nickInput = document.createElement('input');
        nickInput.id = 'fa-lb-join-nick';
        nickInput.value = 'Alex';
        form.appendChild(codeInput);
        form.appendChild(nickInput);
      }
      modal.appendChild(form);
      modal.dispatchEvent({ type: 'submit', target: form, preventDefault: () => {} });

      const firstStandings = await standingsFetched;
      return { callOrder, firstStandings };
    }

    // 1. Create League awaits sync before fetching standings -> first render gets 90 pts
    const createOk = await runOnboardingFlow('create');
    assert.deepStrictEqual(createOk.callOrder, [
      'create_private_league',
      'submit_start',
      'submit_done',
      'get_standings:pts=90',
    ]);
    assert.strictEqual(createOk.firstStandings.me.totalPoints, 90);

    // 2. Join League awaits sync before fetching standings -> first render gets 90 pts
    const joinOk = await runOnboardingFlow('join');
    assert.deepStrictEqual(joinOk.callOrder, [
      'join_private_league',
      'submit_start',
      'submit_done',
      'get_standings:pts=90',
    ]);
    assert.strictEqual(joinOk.firstStandings.me.totalPoints, 90);

    // 3. Offline sync failure must not block transitioning to standings
    const createOffline = await runOnboardingFlow('create', { failSync: true });
    assert.deepStrictEqual(createOffline.callOrder, [
      'create_private_league',
      'submit_start',
      'submit_error',
      'get_standings:pts=0',
    ]);
    assert.strictEqual(createOffline.firstStandings.status, 'success');
  });

  await test('Client Private Leagues: create, join, leave, scope persistence, ?league=CODE deep link, and EN/ES markup', async () => {
    assert.ok(INDEX_HTML.includes('id="fa-lb-scope-bar"'));
    assert.ok(INDEX_HTML.includes('+ League'));
    assert.ok(ES_INDEX_HTML.includes('id="fa-lb-scope-bar"'));
    assert.ok(ES_INDEX_HTML.includes('+ Liga'));

    const { ctx, localStorage } = createMiniDom('en');
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    assert.strictEqual(ui.normalizePrivateLeagueCode(' k7p9m2 '), 'K7P9M2');
    assert.strictEqual(ui.normalizePrivateLeagueCode('bad!'), '');
    assert.strictEqual(ui.sanitizePrivateLeagueName('<b>Sunday 5-a-Side</b>'), 'Sunday 5-a-Side');
    assert.ok(
      ui
        .buildPrivateLeagueInviteUrl('K7P9M2', 'en')
        .endsWith(
          '/?league=K7P9M2&utm_source=invite&utm_medium=social_share&utm_campaign=private_league_invite'
        )
    );
    assert.ok(
      ui
        .buildPrivateLeagueInviteUrl('K7P9M2', 'es')
        .endsWith(
          '/es/?league=K7P9M2&utm_source=invite&utm_medium=social_share&utm_campaign=private_league_invite'
        )
    );
    assert.ok(
      ui
        .buildPrivateLeagueInviteUrl('K7P9M2', 'en', 'whatsapp', 'daily')
        .endsWith(
          '/?league=K7P9M2&utm_source=whatsapp&utm_medium=social_share&utm_campaign=private_league_daily'
        )
    );
    assert.ok(
      ui
        .buildPrivateLeagueInviteUrl('K7P9M2', 'es', 'image', 'weekly')
        .endsWith(
          '/es/?league=K7P9M2&utm_source=image&utm_medium=social_share&utm_campaign=private_league_weekly'
        )
    );

    // Create private league stores locally & persists nickname
    const createRes = await ui.createPrivateLeague({
      leagueName: 'Sunday 5-a-Side',
      nickname: 'Alex',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.strictEqual(body.type, 'create_private_league');
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            nickname: 'Alex',
            league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 1 },
          }),
        };
      },
    });
    assert.strictEqual(createRes.status, 'success');
    assert.strictEqual(ui.getJoinedPrivateLeagues().length, 1);
    assert.strictEqual(ui.getJoinedPrivateLeagues()[0].code, 'K7P9M2');
    assert.strictEqual(localStorage.getItem('fa_daily_lb_nickname'), 'Alex');

    // Scope persistence remembers last selected league
    ui.setSelectedLeaderboardScope('K7P9M2');
    assert.strictEqual(ui.getSelectedLeaderboardScope(), 'K7P9M2');

    // fetchDailyLeaderboard passes leagueCode query parameter
    let fetchedUrl = '';
    const lbRes = await ui.fetchDailyLeaderboard({
      period: 'weekly',
      leagueCode: 'K7P9M2',
      fetchImpl: async (url) => {
        fetchedUrl = url;
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'weekly',
            maxGames: 84,
            totalPlayers: 2,
            league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 2 },
            entries: [
              { rank: 1, nickname: 'Alex', gamesCompleted: 9, totalPoints: 845, isMe: true },
              { rank: 2, nickname: 'Tom', gamesCompleted: 0, totalPoints: 0, isMe: false },
            ],
            me: { rank: 1, nickname: 'Alex', gamesCompleted: 9, totalPoints: 845 },
          }),
        };
      },
    });
    assert.strictEqual(lbRes.status, 'success');
    assert.ok(fetchedUrl.includes('leagueCode=K7P9M2'));
    assert.ok(fetchedUrl.includes('period=weekly'));

    // Leave private league removes from localStorage and resets scope to global
    const leaveRes = await ui.leavePrivateLeague({
      leagueCode: 'K7P9M2',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.strictEqual(body.type, 'leave_private_league');
        return {
          ok: true,
          json: async () => ({ status: 'success', leagueCode: 'K7P9M2', left: true }),
        };
      },
    });
    assert.strictEqual(leaveRes.status, 'success');
    assert.strictEqual(ui.getJoinedPrivateLeagues().length, 0);
    assert.strictEqual(ui.getSelectedLeaderboardScope(), 'global');

    // Deep-link ?league=K7P9M2 opens modal directly to join confirmation prompt
    ui._resetDailyLeaderboardStateForTest();
    const preModal = ctx.document.createElement('div');
    preModal.id = 'fa-daily-leaderboard-modal';
    preModal.className = 'fa-lb-modal-backdrop hidden';
    const preBody = ctx.document.createElement('div');
    preBody.id = 'fa-lb-modal-body';
    const preHeading = ctx.document.createElement('h2');
    preHeading.id = 'fa-lb-modal-heading';
    const preScopeBar = ctx.document.createElement('nav');
    preScopeBar.id = 'fa-lb-modal-scope-bar';
    preModal.appendChild(preHeading);
    preModal.appendChild(preScopeBar);
    preModal.appendChild(preBody);
    ctx.document.body.appendChild(preModal);

    await ui.initLobbyLeaderboard({
      lang: 'es',
      search: '?league=K7P9M2',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          status: 'success',
          period: 'daily',
          league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 6 },
          entries: [],
          me: null,
        }),
      }),
    });
    const modalEl = ctx.document.getElementById('fa-daily-leaderboard-modal');
    assert.ok(modalEl, 'Expected leaderboard modal to open on ?league=K7P9M2');
    assert.strictEqual(modalEl.classList.contains('hidden'), false);
    assert.ok(preBody.innerHTML.includes('fa-lb-deeplink-join-form'));
    assert.ok(preBody.innerHTML.includes('K7P9M2'));
    assert.ok(preBody.innerHTML.includes('Unirse a la Liga'));
    assert.ok(preScopeBar.innerHTML.includes('+ Crear / Unirse'));
  });

  await test('Client Private Leagues: transient deep-link preview errors preserve join form, URL, nickname, Retry recovery, direct join, terminal league_not_found, and Cancel cleanup', async () => {
    const setupDeepLinkEnv = (code, lang = 'en') => {
      const env = createMiniDom(lang);
      const { ctx, document } = env;
      const replaceCalls = [];
      ctx.URL = URL;
      ctx.location.href = `https://playmaker.best/?league=${code}`;
      ctx.location.search = `?league=${code}`;
      ctx.history = {
        replaceState: (_stateObj, _title, nextUrl) => {
          replaceCalls.push(String(nextUrl));
          const resolved = new URL(nextUrl, 'https://playmaker.best');
          ctx.location.href = resolved.href;
          ctx.location.search = resolved.search;
        },
      };
      ctx.FootyUI._resetDailyLeaderboardStateForTest();
      const attachModalBody = () => {
        const modal = document.getElementById('fa-daily-leaderboard-modal');
        assert.ok(modal, 'Expected modal to be created by initLobbyLeaderboard');
        let body = document.getElementById('fa-lb-modal-body');
        if (!body) {
          body = document.createElement('div');
          body.id = 'fa-lb-modal-body';
          modal.appendChild(body);
        }
        return { modal, body };
      };
      return {
        ...env,
        replaceCalls,
        attachModalBody,
      };
    };

    const dispatchModalAction = async (modal, document, action) => {
      const btn = document.createElement('button');
      btn.setAttribute('data-lb-action', action);
      btn.closest = () => btn;
      const clickListeners = modal.listeners.get('click') || [];
      assert.ok(clickListeners.length > 0, 'Expected modal click listener to be bound');
      for (const fn of clickListeners) {
        await fn({ target: btn, preventDefault: () => {} });
      }
    };

    // 1. Transient errors (network_error, rate_limited, HTTP 500) keep join form mounted, show badge + inline error + Retry, and keep ?league=CODE
    const transientCases = [
      {
        name: 'network_error',
        fetchImpl: async () => {
          throw new Error('offline');
        },
      },
      {
        name: 'rate_limited',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ status: 'rate_limited', retryAfterSec: 45 }),
        }),
      },
      {
        name: 'http_500',
        fetchImpl: async () => ({
          ok: false,
          status: 500,
          json: async () => ({ status: 'error', message: 'HTTP 500' }),
        }),
      },
    ];

    for (const tc of transientCases) {
      const { ctx, attachModalBody, replaceCalls } = setupDeepLinkEnv('K7P9M2', 'en');
      const initPromise = ctx.FootyUI.initLobbyLeaderboard({
        lang: 'en',
        search: '?league=K7P9M2',
        fetchImpl: tc.fetchImpl,
      });
      const { body } = attachModalBody();
      await initPromise;
      assert.ok(
        body.innerHTML.includes('id="fa-lb-deeplink-join-form"'),
        `${tc.name}: join form must stay mounted`
      );
      assert.ok(
        body.innerHTML.includes('fa-lb-deeplink-badge') && body.innerHTML.includes('K7P9M2'),
        `${tc.name}: invite badge must show code`
      );
      assert.ok(
        body.innerHTML.includes('fa-lb-status-text--error'),
        `${tc.name}: inline error must render`
      );
      assert.ok(
        body.innerHTML.includes('data-lb-action="retry-deeplink-preview"'),
        `${tc.name}: Retry button must render`
      );
      assert.strictEqual(
        replaceCalls.length,
        0,
        `${tc.name}: ?league=CODE must not be stripped on transient error`
      );
      assert.ok(
        ctx.location.search.includes('league=K7P9M2'),
        `${tc.name}: location.search must preserve league param`
      );
    }

    // 2. Retry recovery + concurrent retry guard + nickname preservation via in-place patching
    {
      const { ctx, document, attachModalBody, replaceCalls } = setupDeepLinkEnv('RTRY01', 'en');
      let previewCalls = 0;
      let resolveRetryFetch;
      const fetchImpl = async () => {
        previewCalls += 1;
        if (previewCalls === 1) {
          return {
            ok: true,
            json: async () => ({ status: 'rate_limited', retryAfterSec: 30 }),
          };
        }
        return new Promise((resolve) => {
          resolveRetryFetch = () =>
            resolve({
              ok: true,
              json: async () => ({
                status: 'success',
                period: 'daily',
                league: { code: 'RTRY01', name: 'Retry United', memberCount: 9 },
                entries: [],
                me: null,
              }),
            });
        });
      };

      // Mount real form nodes inside body before preview resolves to verify in-place patching preserves nickname
      const initPromise = ctx.FootyUI.initLobbyLeaderboard({
        lang: 'en',
        search: '?league=RTRY01',
        fetchImpl,
      });
      const { modal, body } = attachModalBody();
      const formEl = document.createElement('form');
      formEl.id = 'fa-lb-deeplink-join-form';
      const codeInput = document.createElement('input');
      codeInput.id = 'fa-lb-deeplink-code';
      codeInput.value = 'RTRY01';
      const titleEl = document.createElement('h3');
      titleEl.className = 'fa-lb-manage-title';
      const descEl = document.createElement('p');
      descEl.className = 'fa-lb-manage-desc';
      const errSlot = document.createElement('div');
      errSlot.id = 'fa-lb-deeplink-preview-error';
      errSlot.className = 'hidden';
      const nickInput = document.createElement('input');
      nickInput.id = 'fa-lb-deeplink-nick';
      nickInput.value = 'MyTypedNick';
      nickInput._onFocus = (el) => {
        document.activeElement = el;
      };
      formEl.appendChild(codeInput);
      formEl.appendChild(titleEl);
      formEl.appendChild(descEl);
      formEl.appendChild(errSlot);
      formEl.appendChild(nickInput);
      body.appendChild(formEl);

      await initPromise;
      assert.strictEqual(previewCalls, 1);
      assert.strictEqual(
        nickInput.value,
        'MyTypedNick',
        'Nickname must be preserved on transient error'
      );
      assert.strictEqual(errSlot.classList.contains('hidden'), false);
      assert.ok(errSlot.innerHTML.includes('data-lb-action="retry-deeplink-preview"'));
      assert.strictEqual(replaceCalls.length, 0);

      // Mount real error text & retry button nodes inside errSlot to verify in-place patching and focus preservation
      const errTextEl = document.createElement('p');
      errTextEl.className = 'fa-lb-status-text fa-lb-status-text--error';
      const retryBtnEl = document.createElement('button');
      retryBtnEl.setAttribute('data-lb-action', 'retry-deeplink-preview');
      retryBtnEl.closest = () => retryBtnEl;
      errSlot.appendChild(errTextEl);
      errSlot.appendChild(retryBtnEl);
      document.activeElement = retryBtnEl;

      // Click Retry twice concurrently — second click must be ignored while in-flight
      const clickListeners = modal.listeners.get('click') || [];
      assert.ok(clickListeners.length > 0, 'Expected modal click listener to be bound');
      for (const fn of clickListeners) {
        await fn({ target: retryBtnEl, preventDefault: () => {} });
      }
      for (const fn of clickListeners) {
        await fn({ target: retryBtnEl, preventDefault: () => {} });
      }
      assert.strictEqual(previewCalls, 2, 'Concurrent retry clicks must not duplicate fetch');
      assert.strictEqual(
        errSlot.classList.contains('hidden'),
        false,
        'Error slot must remain visible while retry is loading'
      );
      assert.strictEqual(
        retryBtnEl.getAttribute('aria-disabled'),
        'true',
        'Retry button must set aria-disabled="true" while retry is in-flight'
      );
      assert.strictEqual(
        retryBtnEl.getAttribute('aria-busy'),
        'true',
        'Retry button must set aria-busy="true" while retry is in-flight'
      );
      assert.strictEqual(
        retryBtnEl.disabled,
        false,
        'Retry button must not use native disabled attribute that drops focus'
      );
      assert.strictEqual(
        document.activeElement,
        retryBtnEl,
        'Focus must remain on Retry button while retry is in-flight'
      );

      resolveRetryFetch();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(titleEl.textContent.includes('Retry United'));
      assert.ok(descEl.textContent.includes('9'));
      assert.strictEqual(nickInput.value, 'MyTypedNick', 'Nickname must stay intact after retry');
      assert.strictEqual(errSlot.classList.contains('hidden'), true);
      assert.strictEqual(
        document.activeElement,
        nickInput,
        'Focus must move to #fa-lb-deeplink-nick when Retry error slot hides on success'
      );
      assert.strictEqual(replaceCalls.length, 1, 'Retry success must strip ?league=CODE');
      assert.strictEqual(ctx.location.search, '');
    }

    // 3. Direct form join succeeds during transient preview failure and strips ?league=CODE
    {
      const { ctx, document, attachModalBody, replaceCalls } = setupDeepLinkEnv('JOIN99', 'en');
      const fetchImpl = async (_url, init) => {
        if (init?.method === 'POST') {
          const payload = JSON.parse(init.body);
          assert.strictEqual(payload.type, 'join_private_league');
          assert.strictEqual(payload.leagueCode, 'JOIN99');
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              nickname: payload.nickname,
              league: { code: 'JOIN99', name: 'Direct Join FC', memberCount: 3 },
              snapshot: {
                status: 'success',
                period: 'daily',
                league: { code: 'JOIN99', name: 'Direct Join FC', memberCount: 3 },
                entries: [],
                me: null,
              },
            }),
          };
        }
        throw new Error('network down');
      };

      const initPromise = ctx.FootyUI.initLobbyLeaderboard({
        lang: 'en',
        search: '?league=JOIN99',
        fetchImpl,
      });
      const { modal } = attachModalBody();
      await initPromise;
      assert.strictEqual(replaceCalls.length, 0);

      const form = document.createElement('form');
      form.id = 'fa-lb-deeplink-join-form';
      const nick = document.createElement('input');
      nick.id = 'fa-lb-deeplink-nick';
      nick.value = 'DirectJoiner';
      form.appendChild(nick);
      modal.appendChild(form);
      const submitListeners = modal.listeners.get('submit') || [];
      await submitListeners[submitListeners.length - 1]({
        type: 'submit',
        target: form,
        preventDefault: () => {},
      });
      assert.strictEqual(ctx.FootyUI.getSelectedLeaderboardScope(), 'JOIN99');
      assert.strictEqual(replaceCalls.length, 1, 'Successful join must strip ?league=CODE');
      assert.strictEqual(ctx.location.search, '');
    }

    // 4. Terminal league_not_found hides join form, keeps invite badge, and strips ?league=CODE
    {
      const { ctx, attachModalBody, replaceCalls } = setupDeepLinkEnv('NOPE42', 'en');
      const initPromise = ctx.FootyUI.initLobbyLeaderboard({
        lang: 'en',
        search: '?league=NOPE42',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ status: 'error', code: 'league_not_found' }),
        }),
      });
      const { body } = attachModalBody();
      await initPromise;
      assert.strictEqual(
        body.innerHTML.includes('id="fa-lb-deeplink-join-form"'),
        false,
        'Terminal league_not_found must hide join form'
      );
      assert.ok(
        body.innerHTML.includes('fa-lb-deeplink-badge') && body.innerHTML.includes('NOPE42'),
        'Terminal league_not_found must still display invite badge'
      );
      assert.ok(body.innerHTML.includes('data-lb-action="back-to-standings"'));
      assert.strictEqual(
        body.innerHTML.includes('retry-deeplink-preview'),
        false,
        'Terminal league_not_found must not render Retry button'
      );
      assert.strictEqual(replaceCalls.length, 1, 'Terminal error must strip ?league=CODE');
      assert.strictEqual(ctx.location.search, '');
    }

    // 5. Explicit Cancel (back-to-standings) strips ?league=CODE and guards against stale preview resolution
    {
      const { ctx, document, attachModalBody, replaceCalls } = setupDeepLinkEnv('CNCL77', 'en');
      let resolveSlowFail;
      const slowInit = ctx.FootyUI.initLobbyLeaderboard({
        lang: 'en',
        search: '?league=CNCL77',
        fetchImpl: async () =>
          new Promise((resolve) => {
            resolveSlowFail = () =>
              resolve({
                ok: false,
                status: 500,
                json: async () => ({ status: 'error', message: 'HTTP 500' }),
              });
          }),
      });
      const { modal, body } = attachModalBody();
      assert.strictEqual(replaceCalls.length, 0);
      await dispatchModalAction(modal, document, 'back-to-standings');
      assert.strictEqual(replaceCalls.length, 1, 'back-to-standings must strip ?league=CODE');
      assert.strictEqual(ctx.location.search, '');

      // Resolve stale preview after cancel — must not re-render deep-link error
      resolveSlowFail();
      await slowInit;
      assert.strictEqual(body.innerHTML.includes('fa-lb-deeplink-join-form'), false);
    }
  });

  await test('Client: offline leaderboard sync queue, pending UI (EN/ES), failed POST retry, online/boot replay, in-flight lock, and 7-day TTL', async () => {
    const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const today = new Date().toISOString().slice(0, 10);
    const oldDate = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

    const setupModalEnv = (lang, opts = {}) => {
      const env = createMiniDom(lang);
      const windowListeners = new Map();
      env.ctx.addEventListener = (ev, fn) => {
        if (!windowListeners.has(ev)) windowListeners.set(ev, []);
        windowListeners.get(ev).push(fn);
      };
      if (opts.runBoot) {
        env.document.readyState = 'complete';
        const fbStub = env.document.createElement('div');
        fbStub.id = 'fa-feedback-modal';
        env.document.body.appendChild(fbStub);
      }
      env.ctx.location.hostname = 'playmaker.best';
      env.ctx.location.pathname =
        lang === 'es' ? '/es/games/passport_fc.html' : '/games/passport_fc.html';
      env.ctx.location.href = `https://playmaker.best${env.ctx.location.pathname}`;
      env.ctx.PUZZLE_NUMBER = 100;
      if (opts.offline) {
        env.ctx.navigator = { onLine: false };
      } else {
        env.ctx.navigator = { onLine: true };
      }
      if (opts.preSeedQueue) {
        env.localStorage.setItem('fa_daily_lb_sync_queue_v1', JSON.stringify(opts.preSeedQueue));
      }
      if (opts.nickname) {
        env.localStorage.setItem('fa_daily_lb_nickname', opts.nickname);
      }
      env.ctx.fetch =
        opts.fetchImpl ||
        (() => Promise.resolve({ ok: true, json: async () => ({ status: 'success' }) }));
      const modalEl = env.document.createElement('div');
      modalEl.id = 'result-modal';
      modalEl.classList.add('hidden');
      env.elMap['result-modal'] = modalEl;
      const panel = env.document.createElement('div');
      panel.className = 'fa-modal-card';
      ['modal-icon', 'modal-title', 'modal-message', 'modal-score', 'modal-streak'].forEach(
        (id) => {
          const child = env.document.createElement('div');
          child.id = id;
          env.elMap[id] = child;
          panel.appendChild(child);
        }
      );
      modalEl.appendChild(panel);
      env.document.body.appendChild(modalEl);

      vm.runInContext(FOOTY_UI_CODE, env.ctx, { filename: 'games/footy-ui.js' });
      const modal = new env.ctx.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      return { ...env, modalEl, modal, windowListeners };
    };

    // 1. Offline opted-in completion (EN & ES) keeps #fa-modal-daily-lb visible, enqueues deduplicated scores, and renders pending banner
    for (const lang of ['en', 'es']) {
      const env = setupModalEnv(lang, { offline: true, nickname: 'PitchGeneral' });
      let syncCalls = 0;
      env.ctx.FootyUI.syncOptedInDailyScores = () => {
        syncCalls += 1;
        return Promise.resolve({ status: 'success' });
      };
      env.modal.show({
        gameId: 'passport_fc',
        puzzleNum: 100,
        won: true,
        score: 4,
        maxScore: 6,
        streak: 3,
        isRestore: false,
      });
      env.modal.show({
        gameId: 'passport_fc',
        puzzleNum: 100,
        won: true,
        score: 5,
        maxScore: 6,
        streak: 4,
        isRestore: false,
      });
      const lbEl = env.modalEl.querySelector('#fa-modal-daily-lb');
      assert.ok(
        lbEl && !lbEl.classList.contains('hidden'),
        `${lang}: #fa-modal-daily-lb must stay visible offline`
      );
      assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-pending');
      assert.strictEqual(lbEl.getAttribute('data-lb-sync-state'), 'offline');
      assert.strictEqual(
        syncCalls,
        0,
        `${lang}: offline completion must not invoke syncOptedInDailyScores`
      );
      if (lang === 'en') {
        assert.ok(lbEl.innerHTML.includes('Saved offline as PitchGeneral'));
        assert.ok(lbEl.innerHTML.includes('Will sync to Daily Leaderboard when online.'));
        assert.ok(lbEl.innerHTML.includes('Retry'));
      } else {
        assert.ok(lbEl.innerHTML.includes('Guardado sin conexión como PitchGeneral'));
        assert.ok(lbEl.innerHTML.includes('Reintentar'));
      }
      const queued = JSON.parse(env.localStorage.getItem('fa_daily_lb_sync_queue_v1') || '{}');
      assert.ok(queued[today], `${lang}: expected queue entry for ${today}`);
      assert.strictEqual(queued[today].entries.length, 1, 'Expected deduplication by gameId');
      assert.strictEqual(queued[today].entries[0].gameId, 'passport_fc');
      assert.strictEqual(queued[today].entries[0].score, 5);

      // Restored modal synchronously detects pending queue entry without calling sync
      env.modal.show({
        gameId: 'passport_fc',
        puzzleNum: 100,
        won: true,
        score: 5,
        maxScore: 6,
        streak: 4,
        isRestore: true,
      });
      assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-pending');
      assert.strictEqual(syncCalls, 0);
    }

    // 2. Online fresh completion shows syncing first, falls back to failed pending banner on error, and recovers on Retry
    {
      const env = setupModalEnv('en', { offline: false, nickname: 'PitchGeneral' });
      let resolveFirst;
      let attempt = 0;
      env.ctx.FootyUI.syncOptedInDailyScores = () => {
        attempt += 1;
        if (attempt === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({ status: 'success', nickname: 'PitchGeneral' });
      };
      env.modal.show({
        gameId: 'passport_fc',
        puzzleNum: 100,
        won: true,
        score: 5,
        maxScore: 6,
        streak: 4,
        isRestore: false,
      });
      const lbEl = env.modalEl.querySelector('#fa-modal-daily-lb');
      assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-pending is-syncing');
      assert.ok(lbEl.innerHTML.includes('Syncing to Daily Leaderboard as PitchGeneral...'));

      resolveFirst({ status: 'error', code: 'http_error', retryable: true });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-pending');
      assert.strictEqual(lbEl.getAttribute('data-lb-sync-state'), 'failed');
      assert.ok(lbEl.innerHTML.includes('Saved locally as PitchGeneral'));
      assert.ok(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'));

      // Wire a clickable retry button child for MiniElement and invoke click via renderPostGameLeaderboardCard
      const retryContainer = env.document.createElement('div');
      const retryBtn = env.document.createElement('button');
      retryBtn.className = 'fa-modal-lb-retry-btn';
      retryContainer.appendChild(retryBtn);
      let shouldFailCard = true;
      await env.ctx.FootyUI.renderPostGameLeaderboardCard(retryContainer, {
        lang: 'en',
        gameId: 'passport_fc',
        score: 5,
        maxScore: 6,
        won: true,
        fetchImpl: async () => {
          if (shouldFailCard) {
            return { ok: false, status: 500, json: async () => ({}) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'success', nickname: 'PitchGeneral' }),
          };
        },
      });
      assert.strictEqual(retryContainer.className, 'fa-modal-lb-card is-pending');
      assert.ok(
        retryBtn.listeners.get('click')?.length >= 1,
        'Expected Retry button click listener'
      );
      shouldFailCard = false;
      retryBtn.dispatchEvent({ type: 'click' });
      await new Promise((r) => setTimeout(r, 20));
      assert.strictEqual(retryContainer.className, 'fa-modal-lb-card is-synced');
      assert.strictEqual(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'), null);
    }

    // 3. replayPendingDailyLeaderboardSync replays sequentially, deduplicates concurrent calls, drops >7-day entries, refreshes mounted modal, and emits offline_replay telemetry
    {
      const env = createMiniDom('en');
      env.ctx.location.hostname = 'playmaker.best';
      const trackedEvents = [];
      env.ctx.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') trackedEvents.push({ eventName, params });
      };
      env.localStorage.setItem('playmaker_cookie_consent', 'granted');
      env.localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');
      env.localStorage.setItem(
        'fa_daily_lb_sync_queue_v1',
        JSON.stringify({
          [oldDate]: {
            utcDate: oldDate,
            nickname: 'PitchGeneral',
            entries: [{ gameId: 'passport_fc', score: 3, maxScore: 6, won: false }],
            queuedAt: Date.now() - 8 * 86400000,
          },
          [yesterday]: {
            utcDate: yesterday,
            nickname: 'PitchGeneral',
            entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10, won: true }],
            queuedAt: Date.now() - 86400000,
          },
          [today]: {
            utcDate: today,
            nickname: 'PitchGeneral',
            entries: [{ gameId: 'passport_fc', score: 5, maxScore: 6, won: true }],
            queuedAt: Date.now(),
          },
        })
      );

      const mountedLb = env.document.createElement('div');
      mountedLb.id = 'fa-modal-daily-lb';
      mountedLb.className = 'fa-modal-lb-card is-pending';
      env.elMap['fa-modal-daily-lb'] = mountedLb;
      env.document.body.appendChild(mountedLb);

      const postedDates = [];
      const fetchImpl = async (_url, init) => {
        const body = JSON.parse(init.body);
        postedDates.push(body.utcDate);
        await new Promise((r) => setTimeout(r, 10));
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', nickname: 'PitchGeneral' }),
        };
      };

      // Concurrent triggers must share the same in-flight promise lock
      const p1 = env.ctx.FootyUI.replayPendingDailyLeaderboardSync({ fetchImpl, lang: 'en' });
      const p2 = env.ctx.FootyUI.replayPendingDailyLeaderboardSync({ fetchImpl, lang: 'en' });
      assert.strictEqual(p1, p2, 'Concurrent replay calls must share in-flight promise lock');
      const replayRes = await p1;
      assert.strictEqual(replayRes.status, 'success');
      assert.strictEqual(replayRes.replayed, 2);
      assert.strictEqual(replayRes.remaining, 0);
      assert.deepStrictEqual(
        postedDates,
        [yesterday, today],
        'Must drop >7-day entry and replay remaining dates chronologically'
      );
      assert.strictEqual(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'), null);
      assert.strictEqual(mountedLb.className, 'fa-modal-lb-card is-synced');
      assert.ok(
        trackedEvents.some(
          (e) => e.eventName === 'daily_leaderboard_sync' && e.params.method === 'offline_replay'
        ),
        'Expected daily_leaderboard_sync with method=offline_replay'
      );
    }

    // 4. runtime-bootstrap replays on boot and online event ONLY when queue is non-empty
    {
      let emptyBootFetches = 0;
      const emptyEnv = setupModalEnv('en', {
        offline: false,
        runBoot: true,
        nickname: 'PitchGeneral',
        fetchImpl: async () => {
          emptyBootFetches += 1;
          return { ok: true, status: 200, json: async () => ({ status: 'success' }) };
        },
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        emptyBootFetches,
        0,
        'Boot with empty queue must not trigger leaderboard replay POST'
      );

      let queuedBootPosts = 0;
      const queuedEnv = setupModalEnv('en', {
        offline: false,
        runBoot: true,
        nickname: 'PitchGeneral',
        preSeedQueue: {
          [today]: {
            utcDate: today,
            nickname: 'PitchGeneral',
            entries: [{ gameId: 'passport_fc', score: 6, maxScore: 6, won: true }],
            queuedAt: Date.now(),
          },
        },
        fetchImpl: async (_url, init) => {
          if (
            init?.method === 'POST' &&
            String(init.body || '').includes('submit_daily_leaderboard_score')
          ) {
            queuedBootPosts += 1;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'success', nickname: 'PitchGeneral' }),
          };
        },
      });
      await new Promise((r) => setTimeout(r, 25));
      assert.strictEqual(queuedBootPosts, 1, 'Boot with queued entry must replay once');
      assert.strictEqual(queuedEnv.localStorage.getItem('fa_daily_lb_sync_queue_v1'), null);
      const onlineHandlers = emptyEnv.windowListeners.get('online') || [];
      assert.ok(
        onlineHandlers.length >= 1,
        'Expected window online listener to be registered on boot'
      );

      // Firing online with empty queue must still issue 0 fetches
      for (const fn of onlineHandlers) fn();
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        emptyBootFetches,
        0,
        'online event with empty queue must not trigger leaderboard replay POST'
      );
    }
  });

  await test('GAS: emits terminal error codes (invalid_date, invalid_entries, invalid_nickname, invalid_participant) across daily & private league handlers', () => {
    const { post } = createGasSandbox();
    const baseUrl = 'https://playmaker.best/';

    // 1. submit_daily_leaderboard_score
    const submitBadPid = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'bad',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(submitBadPid.status, 'error');
    assert.strictEqual(submitBadPid.code, 'invalid_participant');

    const submitBadNick = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'a',
      gameId: 'top_transfers',
      score: 5,
    });
    assert.strictEqual(submitBadNick.status, 'error');
    assert.strictEqual(submitBadNick.code, 'invalid_nickname');

    const submitMalformedDate = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 5,
      utcDate: '2026/01/01',
    });
    assert.strictEqual(submitMalformedDate.status, 'error');
    assert.strictEqual(submitMalformedDate.code, 'invalid_date');

    const submitPastDate = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 5,
      utcDate: '2020-01-01',
    });
    assert.strictEqual(submitPastDate.status, 'error');
    assert.strictEqual(submitPastDate.code, 'invalid_date');

    const submitTooManyEntries = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      entries: Array.from({ length: 15 }, () => ({ gameId: 'top_transfers', score: 5 })),
    });
    assert.strictEqual(submitTooManyEntries.status, 'error');
    assert.strictEqual(submitTooManyEntries.code, 'invalid_entries');

    const submitBadBatchEntry = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      entries: [{ gameId: 'top_transfers', score: 99 }],
    });
    assert.strictEqual(submitBadBatchEntry.status, 'error');
    assert.strictEqual(submitBadBatchEntry.code, 'invalid_entries');

    const submitBadSingleGame = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      gameId: 'top_transfers',
      score: 99,
    });
    assert.strictEqual(submitBadSingleGame.status, 'error');
    assert.strictEqual(submitBadSingleGame.code, 'invalid_entries');

    const submitEmptyEntries = post({
      type: 'submit_daily_leaderboard_score',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      entries: [],
    });
    assert.strictEqual(submitEmptyEntries.status, 'error');
    assert.strictEqual(submitEmptyEntries.code, 'invalid_entries');

    // 2. create_private_league
    const createBadPid = post({
      type: 'create_private_league',
      url: baseUrl,
      participantId: 'bad',
      nickname: 'ValidNick',
      leagueName: 'Sunday XI',
    });
    assert.strictEqual(createBadPid.status, 'error');
    assert.strictEqual(createBadPid.code, 'invalid_participant');

    const createBadNick = post({
      type: 'create_private_league',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'x',
      leagueName: 'Sunday XI',
    });
    assert.strictEqual(createBadNick.status, 'error');
    assert.strictEqual(createBadNick.code, 'invalid_nickname');

    const createBadEntries = post({
      type: 'create_private_league',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      leagueName: 'Sunday XI',
      entries: [{ gameId: 'top_transfers', score: 999 }],
    });
    assert.strictEqual(createBadEntries.status, 'error');
    assert.strictEqual(createBadEntries.code, 'invalid_entries');

    const createMalformedDate = post({
      type: 'create_private_league',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      leagueName: 'Sunday XI',
      utcDate: 'bad-date',
      entries: [{ gameId: 'top_transfers', score: 5 }],
    });
    assert.strictEqual(createMalformedDate.status, 'error');
    assert.strictEqual(createMalformedDate.code, 'invalid_date');

    // 3. join_private_league
    const joinBadPid = post({
      type: 'join_private_league',
      url: baseUrl,
      participantId: 'bad',
      nickname: 'ValidNick',
      leagueCode: 'ABC234',
    });
    assert.strictEqual(joinBadPid.status, 'error');
    assert.strictEqual(joinBadPid.code, 'invalid_participant');

    const joinBadEntries = post({
      type: 'join_private_league',
      url: baseUrl,
      participantId: 'p_valid1234',
      nickname: 'ValidNick',
      leagueCode: 'ABC234',
      entries: [{ gameId: 'unknown_game', score: 5 }],
    });
    assert.strictEqual(joinBadEntries.status, 'error');
    assert.strictEqual(joinBadEntries.code, 'invalid_entries');

    // 4. leave_private_league
    const leaveBadPid = post({
      type: 'leave_private_league',
      url: baseUrl,
      participantId: 'bad',
      leagueCode: 'ABC234',
    });
    assert.strictEqual(leaveBadPid.status, 'error');
    assert.strictEqual(leaveBadPid.code, 'invalid_participant');
  });

  await test('Client + GAS contract: replayPendingDailyLeaderboardSync drops rejected stale dates (typed & untyped fallback), classifies terminal errors, and preserves retries for rate_limited/lock_timeout', async () => {
    const todayDate = new Date();
    const today = todayDate.toISOString().slice(0, 10);
    const yesterday = new Date(todayDate.getTime() - 86400000).toISOString().slice(0, 10);

    function seedQueueEnv(queueObj) {
      const env = createMiniDom('en');
      env.ctx.location.hostname = 'playmaker.best';
      const trackedEvents = [];
      env.ctx.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') trackedEvents.push({ eventName, params });
      };
      env.localStorage.setItem('playmaker_cookie_consent', 'granted');
      env.localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');
      env.localStorage.setItem('fa_daily_lb_sync_queue_v1', JSON.stringify(queueObj));
      return { ...env, trackedEvents };
    }

    const baseTwoDayQueue = () => ({
      [yesterday]: {
        utcDate: yesterday,
        nickname: 'PitchGeneral',
        entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10, won: true }],
        queuedAt: Date.now() - 86400000,
      },
      [today]: {
        utcDate: today,
        nickname: 'PitchGeneral',
        entries: [{ gameId: 'passport_fc', score: 5, maxScore: 6, won: true }],
        queuedAt: Date.now(),
      },
    });

    // 1. End-to-end against real GAS handler: yesterday gets invalid_date, is cleared, and today syncs
    {
      const gas = createGasSandbox();
      const env = seedQueueEnv(baseTwoDayQueue());
      const postedDates = [];
      const fetchImpl = async (_url, init) => {
        const body = JSON.parse(init.body);
        postedDates.push(body.utcDate);
        const gasRes = gas.post({ ...body, url: 'https://playmaker.best/' });
        return { ok: true, status: 200, json: async () => gasRes };
      };

      const res = await env.ctx.FootyUI.replayPendingDailyLeaderboardSync({
        fetchImpl,
        lang: 'en',
      });
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.replayed, 1);
      assert.strictEqual(res.remaining, 0);
      assert.deepStrictEqual(postedDates, [yesterday, today]);
      assert.strictEqual(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'), null);
      assert.ok(
        env.trackedEvents.some(
          (e) =>
            e.eventName === 'daily_leaderboard_error' &&
            e.params.method === 'offline_replay' &&
            e.params.reason === 'invalid_date'
        ),
        'Expected telemetry reason invalid_date for rejected stale date'
      );
      assert.ok(
        env.trackedEvents.some(
          (e) => e.eventName === 'daily_leaderboard_sync' && e.params.method === 'offline_replay'
        ),
        'Expected today to sync after stale date is cleared'
      );
    }

    // 2. Rollout-skew fallback: untyped Apps Script stale-date rejection still clears queue and syncs today
    {
      const env = seedQueueEnv(baseTwoDayQueue());
      const postedDates = [];
      const fetchImpl = async (_url, init) => {
        const body = JSON.parse(init.body);
        postedDates.push(body.utcDate);
        if (body.utcDate === yesterday) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'error',
              message: 'Backfilling past or future dates is not allowed',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', nickname: 'PitchGeneral' }),
        };
      };

      const res = await env.ctx.FootyUI.replayPendingDailyLeaderboardSync({
        fetchImpl,
        lang: 'en',
      });
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.replayed, 1);
      assert.strictEqual(res.remaining, 0);
      assert.deepStrictEqual(postedDates, [yesterday, today]);
      assert.strictEqual(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'), null);
      assert.ok(
        env.trackedEvents.some(
          (e) => e.eventName === 'daily_leaderboard_error' && e.params.reason === 'invalid_date'
        ),
        'Expected untyped stale-date message to classify as invalid_date'
      );
    }

    // 3. Terminal codes invalid_entries, invalid_nickname, invalid_participant clear rejected date and report exact telemetry reason
    for (const code of ['invalid_entries', 'invalid_nickname', 'invalid_participant']) {
      const env = seedQueueEnv(baseTwoDayQueue());
      const postedDates = [];
      const fetchImpl = async (_url, init) => {
        const body = JSON.parse(init.body);
        postedDates.push(body.utcDate);
        if (body.utcDate === yesterday) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'error', code, message: 'Rejected' }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'success', nickname: 'PitchGeneral' }),
        };
      };

      const res = await env.ctx.FootyUI.replayPendingDailyLeaderboardSync({
        fetchImpl,
        lang: 'en',
      });
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.replayed, 1);
      assert.strictEqual(res.remaining, 0);
      assert.deepStrictEqual(postedDates, [yesterday, today]);
      assert.ok(
        env.trackedEvents.some(
          (e) => e.eventName === 'daily_leaderboard_error' && e.params.reason === code
        ),
        `Expected telemetry reason ${code} instead of server_error`
      );
    }

    // 4. Retryable failures (rate_limited and lock_timeout) abort replay and retain both queued dates
    for (const retryRes of [
      { status: 'rate_limited', retryAfterSec: 30, message: 'Rate limited' },
      { status: 'error', code: 'lock_timeout', retryable: true, message: 'Server busy' },
    ]) {
      const env = seedQueueEnv(baseTwoDayQueue());
      const postedDates = [];
      const fetchImpl = async (_url, init) => {
        const body = JSON.parse(init.body);
        postedDates.push(body.utcDate);
        return { ok: true, status: 200, json: async () => retryRes };
      };

      const res = await env.ctx.FootyUI.replayPendingDailyLeaderboardSync({
        fetchImpl,
        lang: 'en',
      });
      assert.strictEqual(res.status, 'error');
      assert.strictEqual(res.replayed, 0);
      assert.strictEqual(res.remaining, 2);
      assert.ok(
        postedDates.length >= 1 && postedDates.every((d) => d === yesterday),
        'Retryable failure must stop replay before posting newer dates'
      );
      const remainingQueue = JSON.parse(env.localStorage.getItem('fa_daily_lb_sync_queue_v1'));
      assert.ok(remainingQueue[yesterday] && remainingQueue[today]);
    }
  });

  // ── All-Time Leaderboard Rollup, API, Sharded Cache & Client Tests ─────
  await test('GAS All-Time: prune rolls up expired rows into AllTime_Leaderboard_Totals with dedupe, watermark idempotency, and v4/SpreadsheetApp parity', () => {
    const { ctx, rpcCounts } = createGasSandbox({ enableSheetsV4: true });
    const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
    const scriptProps = ctx.PropertiesService.getScriptProperties();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0); // 2026-12-24
    const dayOld1 = '2026-12-01'; // expired (>14d)
    const dayOld2 = '2026-12-02'; // expired (>14d)
    const dayRecent = '2026-12-23'; // active (within 14d)

    const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet.getRange(2, 1, 6, 8).setValues([
      [dayOld1, 'p_alpha123', 'AlphaOld', 'top_transfers', 6, 10, 60, '2026-12-01T08:00:00.000Z'],
      [dayOld1, 'p_alpha123', 'AlphaNew', 'top_transfers', 9, 10, 90, '2026-12-01T10:00:00.000Z'],
      [dayOld1, 'p_alpha123', 'AlphaNew', 'passport_fc', 6, 6, 100, '2026-12-01T10:05:00.000Z'],
      [dayOld2, 'p_alpha123', 'AlphaLatest', 'club_connect', 1, 5, 100, '2026-12-02T11:00:00.000Z'],
      [dayOld1, 'p_beta1234', 'BetaStar', 'top_transfers', 8, 10, 80, '2026-12-01T09:00:00.000Z'],
      [
        dayRecent,
        'p_alpha123',
        'AlphaToday',
        'top_transfers',
        10,
        10,
        100,
        '2026-12-23T12:00:00.000Z',
      ],
    ]);

    const res1 = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res1.prunedEntries, 5);
    assert.strictEqual(res1.remainingEntries, 1);
    assert.strictEqual(res1.rolledUpParticipants, 2);
    assert.strictEqual(res1.rollupWatermarkDate, '2026-12-02');
    assert.strictEqual(
      scriptProps.getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'),
      '2026-12-02'
    );

    const allTimeSheet = doc.getSheetByName('AllTime_Leaderboard_Totals');
    assert.ok(allTimeSheet, 'Expected AllTime_Leaderboard_Totals sheet to be created');
    const headers = allTimeSheet._rows[0];
    assert.deepStrictEqual(headers, [
      'Participant ID',
      'Player Name',
      'Total Points',
      'Games Completed',
      'Days Played',
      'Last Played UTC Date',
      'Updated At',
      'Last Rolled UTC Date',
    ]);
    assert.ok(
      !headers.some((h) => /\b(email|phone|ip|address)\b/i.test(String(h))),
      'AllTime_Leaderboard_Totals must not store PII columns'
    );

    const rowsByPid = new Map(allTimeSheet._rows.slice(1).map((r) => [r[0], r]));
    const alpha = rowsByPid.get('p_alpha123');
    const beta = rowsByPid.get('p_beta1234');
    assert.ok(alpha && beta, 'Both participants should be rolled up');
    assert.strictEqual(alpha[1], 'AlphaLatest');
    assert.strictEqual(Number(alpha[2]), 290);
    assert.strictEqual(Number(alpha[3]), 3);
    assert.strictEqual(Number(alpha[4]), 2);
    assert.strictEqual(ctx.normalizeSheetDateString_(alpha[5]), dayOld2);
    assert.strictEqual(ctx.normalizeSheetDateString_(alpha[7]), dayOld2);
    assert.strictEqual(beta[1], 'BetaStar');
    assert.strictEqual(Number(beta[2]), 80);
    assert.strictEqual(Number(beta[3]), 1);
    assert.strictEqual(Number(beta[4]), 1);
    assert.strictEqual(ctx.normalizeSheetDateString_(beta[5]), dayOld1);
    assert.strictEqual(ctx.normalizeSheetDateString_(beta[7]), dayOld1);

    // Re-insert an already-rolled-up date (<= watermark) and re-run prune: must delete without double-counting
    dailySheet.appendRow([
      dayOld1,
      'p_alpha123',
      'AlphaOld',
      'top_transfers',
      9,
      10,
      90,
      '2026-12-01T10:00:00.000Z',
    ]);
    const res2 = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res2.prunedEntries, 1);
    assert.strictEqual(res2.rolledUpParticipants, 0);
    const alphaAfterRepeat = new Map(allTimeSheet._rows.slice(1).map((r) => [r[0], r])).get(
      'p_alpha123'
    );
    assert.strictEqual(
      Number(alphaAfterRepeat[2]),
      290,
      'Must never double-count rolled-up points'
    );
    assert.strictEqual(Number(alphaAfterRepeat[3]), 3, 'Must never double-count rolled-up games');

    // Advance 1 day so a brand new expired date (2026-12-03 > watermark 2026-12-02) is rolled up
    dailySheet.appendRow([
      '2026-12-03',
      'p_alpha123',
      'AlphaDay3',
      'teammates',
      5,
      5,
      100,
      '2026-12-03T14:00:00.000Z',
    ]);
    const res3 = ctx.pruneExpiredDailyLeaderboardEntries(nowMs + 86400000);
    assert.strictEqual(res3.rolledUpParticipants, 1);
    assert.strictEqual(res3.rollupWatermarkDate, '2026-12-03');
    const alphaAfterDay3 = new Map(allTimeSheet._rows.slice(1).map((r) => [r[0], r])).get(
      'p_alpha123'
    );
    assert.strictEqual(alphaAfterDay3[1], 'AlphaDay3');
    assert.strictEqual(Number(alphaAfterDay3[2]), 390);
    assert.strictEqual(Number(alphaAfterDay3[3]), 4);
    assert.strictEqual(Number(alphaAfterDay3[4]), 3);
    assert.strictEqual(ctx.normalizeSheetDateString_(alphaAfterDay3[5]), '2026-12-03');
    assert.strictEqual(ctx.normalizeSheetDateString_(alphaAfterDay3[7]), '2026-12-03');
    assert.ok(rpcCounts.v4Get >= 1, 'Expected Sheets v4 Values.get usage during rollup');

    // Verify SpreadsheetApp fallback when Sheets v4 is unavailable
    const sbFallback = createGasSandbox();
    sbFallback.ctx.Sheets = null;
    const fbDoc = sbFallback.ctx.SpreadsheetApp.getActiveSpreadsheet();
    const fbDaily = sbFallback.ctx.ensureDailyLeaderboardSheet_(fbDoc);
    fbDaily
      .getRange(2, 1, 1, 8)
      .setValues([
        [
          '2026-11-20',
          'p_fb123456',
          'FallbackHero',
          'top_transfers',
          10,
          10,
          100,
          '2026-11-20T12:00:00.000Z',
        ],
      ]);
    const fbRes = sbFallback.ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(fbRes.prunedEntries, 1);
    assert.strictEqual(fbRes.rolledUpParticipants, 1);
    const fbAllTime = fbDoc.getSheetByName('AllTime_Leaderboard_Totals');
    assert.ok(fbAllTime && fbAllTime._rows.length === 2);
    assert.deepStrictEqual(fbAllTime._rows[0], headers);
    assert.strictEqual(Number(fbAllTime._rows[1][2]), 100);
    assert.strictEqual(
      sbFallback.ctx.normalizeSheetDateString_(fbAllTime._rows[1][7]),
      '2026-11-20'
    );
  });

  await test('GAS All-Time Fault Injection: mid-rollup append failure guards existing rows via Last Rolled UTC Date and retry yields exact totals', () => {
    const { ctx, v4Faults } = createGasSandbox({ enableSheetsV4: true });
    const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
    const scriptProps = ctx.PropertiesService.getScriptProperties();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    const dayExpired = '2026-12-01';
    const dayRecent = '2026-12-23';

    // Pre-seed AllTime_Leaderboard_Totals with a legacy 7-column row (empty Last Rolled UTC Date)
    const allTimeSheet = ctx.ensureAllTimeLeaderboardSheet_(doc);
    allTimeSheet
      .getRange(2, 1, 1, 7)
      .setValues([
        ['p_alpha123', 'AlphaBase', 100, 1, 1, '2026-11-15', '2026-11-15T12:00:00.000Z'],
      ]);
    scriptProps.setProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1', '2026-11-15');

    const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet.getRange(2, 1, 3, 8).setValues([
      [
        dayExpired,
        'p_alpha123',
        'AlphaDay1',
        'top_transfers',
        9,
        10,
        90,
        '2026-12-01T10:00:00.000Z',
      ],
      [dayExpired, 'p_new12345', 'NewPlayer', 'passport_fc', 6, 6, 100, '2026-12-01T11:00:00.000Z'],
      [
        dayRecent,
        'p_alpha123',
        'AlphaToday',
        'top_transfers',
        10,
        10,
        100,
        '2026-12-23T12:00:00.000Z',
      ],
    ]);

    // Simulate append failure across both v4 append and SpreadsheetApp fallback after batchUpdate succeeds
    let failFallbackAppend = true;
    v4Faults.append = new Error('Simulated Sheets v4 append 503');
    const origGetRange = allTimeSheet.getRange.bind(allTimeSheet);
    allTimeSheet.getRange = (startRow, startCol, numRows, numCols) => {
      const rangeObj = origGetRange(startRow, startCol, numRows, numCols);
      const origSetValues = rangeObj.setValues.bind(rangeObj);
      rangeObj.setValues = (vals) => {
        if (failFallbackAppend && startRow >= 3) {
          throw new Error('Simulated SpreadsheetApp append failure');
        }
        return origSetValues(vals);
      };
      return rangeObj;
    };

    assert.throws(() => {
      ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    }, /Simulated SpreadsheetApp append failure/);

    // Existing row was updated and guarded with Last Rolled UTC Date, watermark stayed stale, source rows intact
    assert.strictEqual(Number(allTimeSheet._rows[1][2]), 190);
    assert.strictEqual(Number(allTimeSheet._rows[1][3]), 2);
    assert.strictEqual(Number(allTimeSheet._rows[1][4]), 2);
    assert.strictEqual(ctx.normalizeSheetDateString_(allTimeSheet._rows[1][7]), dayExpired);
    assert.strictEqual(allTimeSheet._rows.length, 2, 'New player append should have failed');
    assert.strictEqual(
      scriptProps.getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'),
      '2026-11-15'
    );
    assert.strictEqual(dailySheet._rows.length, 4, 'Source rows must remain intact after failure');

    // Clear fault and retry: p_alpha123 must NOT double-count (stays 190, not 280), p_new12345 appends cleanly
    v4Faults.append = null;
    failFallbackAppend = false;
    const retryRes = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(retryRes.partial, false);
    assert.strictEqual(retryRes.prunedEntries, 2);
    assert.strictEqual(retryRes.remainingEntries, 1);
    assert.strictEqual(retryRes.rollupWatermarkDate, dayExpired);
    assert.strictEqual(
      scriptProps.getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'),
      dayExpired
    );

    const rowsByPid = new Map(allTimeSheet._rows.slice(1).map((r) => [r[0], r]));
    const alpha = rowsByPid.get('p_alpha123');
    const newbie = rowsByPid.get('p_new12345');
    assert.strictEqual(Number(alpha[2]), 190, 'Retry must not double-count existing participant');
    assert.strictEqual(Number(alpha[3]), 2);
    assert.strictEqual(Number(alpha[4]), 2);
    assert.strictEqual(ctx.normalizeSheetDateString_(alpha[7]), dayExpired);
    assert.ok(newbie, 'New participant must be appended on retry');
    assert.strictEqual(Number(newbie[2]), 100);
    assert.strictEqual(Number(newbie[3]), 1);
    assert.strictEqual(Number(newbie[4]), 1);
    assert.strictEqual(ctx.normalizeSheetDateString_(newbie[7]), dayExpired);
    assert.strictEqual(dailySheet._rows.length, 2, 'Only active row should remain after retry');
  });

  await test('GAS All-Time Fault Injection: PropertiesService watermark write failure aborts pruning, returns partial: true, and reconciles cleanly on retry', () => {
    const { ctx } = createGasSandbox({ enableSheetsV4: true });
    const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    const day1 = '2026-12-01';
    const day2 = '2026-12-02';
    const dayRecent = '2026-12-23';

    const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet.getRange(2, 1, 3, 8).setValues([
      [day1, 'p_alpha123', 'AlphaDay1', 'top_transfers', 8, 10, 80, '2026-12-01T10:00:00.000Z'],
      [day2, 'p_alpha123', 'AlphaDay2', 'passport_fc', 6, 6, 100, '2026-12-02T10:00:00.000Z'],
      [
        dayRecent,
        'p_alpha123',
        'AlphaToday',
        'top_transfers',
        10,
        10,
        100,
        '2026-12-23T12:00:00.000Z',
      ],
    ]);

    const origPropsProvider = ctx.PropertiesService.getScriptProperties;
    let failWatermarkWrite = true;
    ctx.PropertiesService.getScriptProperties = () => {
      const inner = origPropsProvider();
      return {
        getProperty: (k) => inner.getProperty(k),
        setProperty: (k, v) => {
          if (failWatermarkWrite && k === 'ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1') {
            throw new Error('PropertiesService quota exceeded');
          }
          return inner.setProperty(k, v);
        },
      };
    };

    const res1 = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res1.partial, true);
    assert.strictEqual(res1.reason, 'watermark_write_failed');
    assert.strictEqual(res1.prunedEntries, 0, 'Must not delete unwatermarked expired rows');
    assert.strictEqual(res1.remainingEntries, 3);
    assert.strictEqual(res1.rollupWatermarkDate, '');
    assert.strictEqual(dailySheet._rows.length, 4, 'All Daily_Leaderboard_Entries rows must stay');

    const allTimeSheet = doc.getSheetByName('AllTime_Leaderboard_Totals');
    assert.strictEqual(Number(allTimeSheet._rows[1][2]), 80, 'Only day1 should have been written');
    assert.strictEqual(ctx.normalizeSheetDateString_(allTimeSheet._rows[1][7]), day1);

    // Clear PropertiesService fault and retry: day1 must not double-count, day2 rolls up, all expired rows prune
    failWatermarkWrite = false;
    const res2 = ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(res2.partial, false);
    assert.strictEqual(res2.prunedEntries, 2);
    assert.strictEqual(res2.remainingEntries, 1);
    assert.strictEqual(res2.rollupWatermarkDate, day2);
    assert.strictEqual(
      origPropsProvider().getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'),
      day2
    );
    assert.strictEqual(
      Number(allTimeSheet._rows[1][2]),
      180,
      'Exact total without double-counting'
    );
    assert.strictEqual(Number(allTimeSheet._rows[1][3]), 2);
    assert.strictEqual(Number(allTimeSheet._rows[1][4]), 2);
    assert.strictEqual(ctx.normalizeSheetDateString_(allTimeSheet._rows[1][7]), day2);
    assert.strictEqual(dailySheet._rows.length, 2);
  });

  await test('GAS All-Time Fault Injection: mid-rollup timer expiry commits completed UTC dates, preserves remaining expired dates, and guards partial SpreadsheetApp range writes', () => {
    // Part A: timer expires between UTC date batches (day1 completes, day2 stays intact)
    const sbDates = createGasSandbox({ enableSheetsV4: true });
    const docDates = sbDates.ctx.SpreadsheetApp.getActiveSpreadsheet();
    const propsDates = sbDates.ctx.PropertiesService.getScriptProperties();
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    const day1 = '2026-12-01';
    const day2 = '2026-12-02';
    const dayRecent = '2026-12-23';

    const dailyDates = sbDates.ctx.ensureDailyLeaderboardSheet_(docDates);
    dailyDates.getRange(2, 1, 3, 8).setValues([
      [day1, 'p_alpha123', 'AlphaDay1', 'top_transfers', 8, 10, 80, '2026-12-01T10:00:00.000Z'],
      [day2, 'p_alpha123', 'AlphaDay2', 'passport_fc', 6, 6, 100, '2026-12-02T10:00:00.000Z'],
      [
        dayRecent,
        'p_alpha123',
        'AlphaToday',
        'top_transfers',
        10,
        10,
        100,
        '2026-12-23T12:00:00.000Z',
      ],
    ]);

    const origCreateTimer = sbDates.ctx.createExecutionTimer_;
    let expireAfterDay1 = false;
    const origWriteWm = sbDates.ctx.writeAllTimeLeaderboardRollupWatermark_;
    sbDates.ctx.writeAllTimeLeaderboardRollupWatermark_ = (utcDate) => {
      const ok = origWriteWm(utcDate);
      if (utcDate === day1) {
        expireAfterDay1 = true;
      }
      return ok;
    };
    sbDates.ctx.createExecutionTimer_ = () => ({
      startedAt: nowMs,
      maxMs: 270000,
      elapsedMs: () => (expireAfterDay1 ? 270500 : 100),
      remainingMs: () => (expireAfterDay1 ? 0 : 269900),
      isExpired: () => expireAfterDay1,
    });

    const partialRes = sbDates.ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(partialRes.partial, true);
    assert.strictEqual(partialRes.reason, 'time_budget_exceeded');
    assert.strictEqual(partialRes.rollupWatermarkDate, day1);
    assert.strictEqual(propsDates.getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'), day1);
    assert.strictEqual(partialRes.prunedEntries, 1, 'Only completed day1 should be pruned');
    assert.strictEqual(partialRes.remainingEntries, 2, 'day2 and dayRecent must remain');
    assert.strictEqual(dailyDates._rows.length, 3);
    const remainingDates = dailyDates._rows
      .slice(1)
      .map((r) => sbDates.ctx.normalizeSheetDateString_(r[0]))
      .sort();
    assert.deepStrictEqual(remainingDates, [day2, dayRecent]);

    // Next trigger run with fresh timer completes day2 cleanly
    sbDates.ctx.createExecutionTimer_ = origCreateTimer;
    sbDates.ctx.writeAllTimeLeaderboardRollupWatermark_ = origWriteWm;
    const resumeRes = sbDates.ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(resumeRes.partial, false);
    assert.strictEqual(resumeRes.prunedEntries, 1);
    assert.strictEqual(resumeRes.remainingEntries, 1);
    assert.strictEqual(resumeRes.rollupWatermarkDate, day2);
    const atDates = docDates.getSheetByName('AllTime_Leaderboard_Totals');
    assert.strictEqual(Number(atDates._rows[1][2]), 180);
    assert.strictEqual(Number(atDates._rows[1][3]), 2);
    assert.strictEqual(Number(atDates._rows[1][4]), 2);
    assert.strictEqual(sbDates.ctx.normalizeSheetDateString_(atDates._rows[1][7]), day2);

    // Part B: timer expires mid-way through SpreadsheetApp fallback contiguous range writes
    const sbFb = createGasSandbox();
    sbFb.ctx.Sheets = null;
    const docFb = sbFb.ctx.SpreadsheetApp.getActiveSpreadsheet();
    const propsFb = sbFb.ctx.PropertiesService.getScriptProperties();
    const atFb = sbFb.ctx.ensureAllTimeLeaderboardSheet_(docFb);
    // 3 existing rows: update row 2 (p_one) and row 4 (p_three) so they form 2 non-contiguous ranges
    atFb.getRange(2, 1, 3, 8).setValues([
      ['p_one12345', 'One', 100, 1, 1, '2026-11-10', '2026-11-10T10:00:00.000Z', '2026-11-10'],
      ['p_two12345', 'Two', 100, 1, 1, '2026-11-10', '2026-11-10T10:00:00.000Z', '2026-11-10'],
      ['p_three123', 'Three', 100, 1, 1, '2026-11-10', '2026-11-10T10:00:00.000Z', '2026-11-10'],
    ]);
    propsFb.setProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1', '2026-11-10');

    const dailyFb = sbFb.ctx.ensureDailyLeaderboardSheet_(docFb);
    dailyFb.getRange(2, 1, 3, 8).setValues([
      [day1, 'p_one12345', 'One', 'top_transfers', 9, 10, 90, '2026-12-01T10:00:00.000Z'],
      [day1, 'p_three123', 'Three', 'top_transfers', 8, 10, 80, '2026-12-01T10:00:00.000Z'],
      [day1, 'p_four1234', 'Four', 'passport_fc', 6, 6, 100, '2026-12-01T10:00:00.000Z'],
    ]);

    let fbExpired = false;
    const origFbGetRange = atFb.getRange.bind(atFb);
    atFb.getRange = (startRow, startCol, numRows, numCols) => {
      const rangeObj = origFbGetRange(startRow, startCol, numRows, numCols);
      const origSetValues = rangeObj.setValues.bind(rangeObj);
      rangeObj.setValues = (vals) => {
        const res = origSetValues(vals);
        if (startRow === 2 && numRows === 1) {
          // Expire immediately after first contiguous range write (p_one12345)
          fbExpired = true;
        }
        return res;
      };
      return rangeObj;
    };

    const origFbTimer = sbFb.ctx.createExecutionTimer_;
    sbFb.ctx.createExecutionTimer_ = () => ({
      startedAt: nowMs,
      maxMs: 270000,
      elapsedMs: () => (fbExpired ? 270500 : 100),
      remainingMs: () => (fbExpired ? 0 : 269900),
      isExpired: () => fbExpired,
    });

    const fbPartial = sbFb.ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(fbPartial.partial, true);
    assert.strictEqual(fbPartial.reason, 'time_budget_exceeded');
    assert.strictEqual(fbPartial.prunedEntries, 0);
    assert.strictEqual(
      propsFb.getProperty('ALLTIME_LEADERBOARD_ROLLUP_WATERMARK_V1'),
      '2026-11-10'
    );
    assert.strictEqual(Number(atFb._rows[1][2]), 190, 'p_one12345 updated in first range');
    assert.strictEqual(sbFb.ctx.normalizeSheetDateString_(atFb._rows[1][7]), day1);
    assert.strictEqual(Number(atFb._rows[3][2]), 100, 'p_three123 not yet updated due to timer');
    assert.strictEqual(atFb._rows.length, 4, 'p_four1234 not yet appended due to timer');
    assert.strictEqual(dailyFb._rows.length, 4, 'Expired rows must stay until watermark advances');

    // Retry with fresh timer: p_one12345 skipped via Last Rolled UTC Date, p_three123 updated, p_four1234 appended
    fbExpired = false;
    sbFb.ctx.createExecutionTimer_ = origFbTimer;
    const fbResume = sbFb.ctx.pruneExpiredDailyLeaderboardEntries(nowMs);
    assert.strictEqual(fbResume.partial, false);
    assert.strictEqual(fbResume.prunedEntries, 3);
    assert.strictEqual(fbResume.remainingEntries, 0);
    assert.strictEqual(fbResume.rollupWatermarkDate, day1);
    const fbByPid = new Map(atFb._rows.slice(1).map((r) => [r[0], r]));
    assert.strictEqual(Number(fbByPid.get('p_one12345')[2]), 190, 'Zero double-counting on p_one');
    assert.strictEqual(Number(fbByPid.get('p_three123')[2]), 180);
    assert.strictEqual(Number(fbByPid.get('p_four1234')[2]), 100);
    assert.strictEqual(sbFb.ctx.normalizeSheetDateString_(fbByPid.get('p_three123')[7]), day1);
    assert.strictEqual(sbFb.ctx.normalizeSheetDateString_(fbByPid.get('p_four1234')[7]), day1);
    assert.strictEqual(dailyFb._rows.length, 1);
  });

  await test('GAS All-Time: global period=all_time merges rolled-up + active rows, stays under CACHE_MAX_BYTES for 1,000 players, and resolves #850 via tail shards', () => {
    const { ctx, cacheStore } = createGasSandbox();
    const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
    const today = new Date().toISOString().slice(0, 10);

    const allTimeSheet = ctx.ensureAllTimeLeaderboardSheet_(doc);
    const allTimeRows = [];
    for (let i = 1; i <= 1000; i += 1) {
      allTimeRows.push([
        `p_all_${String(i).padStart(4, '0')}`,
        `Legend${i}`,
        5001 - i,
        60 + (i % 50),
        10 + (i % 20),
        '2026-11-01',
        '2026-11-01T12:00:00.000Z',
      ]);
    }
    allTimeSheet.getRange(2, 1, allTimeRows.length, 7).setValues(allTimeRows);

    const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet.getRange(2, 1, 2, 8).setValues([
      [today, 'p_all_0001', 'Legend1Live', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
      [today, 'p_all_0850', 'MidTableHero', 'passport_fc', 6, 6, 100, `${today}T11:00:00.000Z`],
    ]);

    const coldRes = JSON.parse(
      ctx
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'all_time',
            participantId: 'p_all_0001',
          },
        })
        .getContent()
    );
    assert.strictEqual(coldRes.status, 'success');
    assert.strictEqual(coldRes.period, 'all_time');
    assert.strictEqual(coldRes.maxPoints, null);
    assert.strictEqual(coldRes.maxGames, null);
    assert.strictEqual(coldRes.totalPlayers, 1000);
    assert.strictEqual(coldRes.entries.length, 50);
    assert.strictEqual(coldRes.entries[0].nickname, 'Legend1Live');
    assert.strictEqual(coldRes.entries[0].totalPoints, 5100);
    assert.strictEqual(coldRes.entries[0].gamesCompleted, 62);

    for (const [k, v] of cacheStore.entries()) {
      const byteLen = Buffer.byteLength(v, 'utf8');
      assert.ok(byteLen <= 95 * 1024, `Cache key ${k} exceeded CACHE_MAX_BYTES: ${byteLen} bytes`);
    }

    const cachedRes = JSON.parse(
      ctx
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'all_time',
            participantId: 'p_all_0850',
          },
        })
        .getContent()
    );
    assert.strictEqual(cachedRes.status, 'success');
    assert.strictEqual(cachedRes.cached, true);
    assert.ok(cachedRes.me, 'Expected out-of-top-50 player to resolve from all_time tail shard');
    assert.strictEqual(cachedRes.me.nickname, 'MidTableHero');
    assert.strictEqual(cachedRes.me.totalPoints, 4251);
    assert.strictEqual(cachedRes.me.rank, 750);
  });

  await test('GAS Private Leagues All-Time: merges rolled-up totals + active rows for league members and stays under CACHE_MAX_BYTES', () => {
    const { ctx, cacheStore } = createGasSandbox();
    const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
    const today = new Date().toISOString().slice(0, 10);

    const createRes = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'create_private_league',
              participantId: 'p_owner123',
              nickname: 'Captain',
              leagueName: 'Legends Cup',
              origin: 'https://playmaker.best',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(createRes.status, 'success');
    const code = createRes.league.code;

    const joinRes = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'join_private_league',
              participantId: 'p_mate1234',
              nickname: 'ViceCaptain',
              leagueCode: code,
              origin: 'https://playmaker.best',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(joinRes.status, 'success');

    const allTimeSheet = ctx.ensureAllTimeLeaderboardSheet_(doc);
    allTimeSheet.getRange(2, 1, 2, 7).setValues([
      ['p_owner123', 'Captain', 1800, 20, 4, '2026-11-10', '2026-11-10T12:00:00.000Z'],
      ['p_outsider', 'Outsider', 9999, 100, 30, '2026-11-10', '2026-11-10T12:00:00.000Z'],
    ]);
    const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet
      .getRange(2, 1, 1, 8)
      .setValues([
        [today, 'p_owner123', 'Captain', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
      ]);

    const leagueRes = JSON.parse(
      ctx
        .doGet({
          parameter: {
            action: 'get_daily_leaderboard',
            period: 'all_time',
            leagueCode: code,
            participantId: 'p_mate1234',
          },
        })
        .getContent()
    );
    assert.strictEqual(leagueRes.status, 'success');
    assert.strictEqual(leagueRes.period, 'all_time');
    assert.strictEqual(leagueRes.maxPoints, null);
    assert.strictEqual(leagueRes.maxGames, null);
    assert.strictEqual(leagueRes.totalPlayers, 2);
    assert.strictEqual(leagueRes.entries.length, 2);
    assert.strictEqual(leagueRes.entries[0].nickname, 'Captain');
    assert.strictEqual(leagueRes.entries[0].totalPoints, 1900);
    assert.strictEqual(leagueRes.entries[0].gamesCompleted, 21);
    assert.strictEqual(leagueRes.entries[1].nickname, 'ViceCaptain');
    assert.strictEqual(leagueRes.entries[1].totalPoints, 0);
    assert.strictEqual(
      leagueRes.memberGames,
      undefined,
      'all_time league snapshot must omit heavy memberGames'
    );

    for (const [k, v] of cacheStore.entries()) {
      assert.ok(
        Buffer.byteLength(v, 'utf8') <= 95 * 1024,
        `Private league cache key ${k} exceeded 95 KB`
      );
    }
  });

  await test('GAS All-Time Batching: global period=all_time warm cache miss uses 1 Values.batchGet, 0 Values.get, 0 metadata cache.get, and matches SpreadsheetApp parity', () => {
    const today = new Date().toISOString().slice(0, 10);
    const seedSheets = (ctx) => {
      const doc = ctx.SpreadsheetApp.getActiveSpreadsheet();
      ctx.getActiveSpreadsheetAndPersistId_();
      const allTimeSheet = ctx.ensureAllTimeLeaderboardSheet_(doc);
      allTimeSheet.getRange(2, 1, 3, 7).setValues([
        ['p_alpha123', 'AlphaOld', 1200, 14, 5, '2026-11-10', '2026-11-10T12:00:00.000Z'],
        ['p_beta1234', 'BetaHero', 1500, 16, 6, '2026-11-10', '2026-11-10T12:00:00.000Z'],
        ['p_gamma123', 'GammaStar', 900, 10, 4, '2026-11-10', '2026-11-10T12:00:00.000Z'],
      ]);
      const dailySheet = ctx.ensureDailyLeaderboardSheet_(doc);
      dailySheet.getRange(2, 1, 2, 8).setValues([
        [today, 'p_alpha123', 'AlphaLive', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
        [today, 'p_alpha123', 'AlphaLive', 'passport_fc', 6, 6, 100, `${today}T10:05:00.000Z`],
      ]);
    };

    const sbV4 = createGasSandbox({ enableSheetsV4: true });
    seedSheets(sbV4.ctx);
    sbV4.rpcCounts.v4BatchGet = 0;
    sbV4.rpcCounts.v4Get = 0;
    sbV4.rpcCounts.getActiveSpreadsheet = 0;
    sbV4.rpcCounts.cacheGet = 0;
    sbV4.rpcCounts.cacheGetAll = 0;
    sbV4.cacheGetKeys.length = 0;
    sbV4.cacheGetAllCalls.length = 0;
    sbV4.v4Calls.length = 0;

    const v4Res = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_alpha123',
    });

    assert.strictEqual(v4Res.status, 'success');
    assert.strictEqual(v4Res.period, 'all_time');
    assert.strictEqual(sbV4.rpcCounts.v4BatchGet, 1, 'Expected 1 Values.batchGet on global miss');
    assert.strictEqual(sbV4.rpcCounts.v4Get, 0, 'Expected 0 Values.get on global all_time miss');
    assert.strictEqual(
      sbV4.rpcCounts.getActiveSpreadsheet,
      0,
      'Warm v4 batchGet should not open SpreadsheetApp'
    );
    const metaCacheGetKeys = sbV4.cacheGetKeys.filter((k) => /^sheet_(init|headers)_/.test(k));
    assert.strictEqual(
      metaCacheGetKeys.length,
      0,
      `Expected 0 metadata CacheService.get calls, got: ${metaCacheGetKeys.join(', ')}`
    );
    const metaGetAllCalls = sbV4.cacheGetAllCalls.filter((ks) =>
      ks.some((k) => /^sheet_(init|headers)_/.test(k))
    );
    assert.strictEqual(
      metaGetAllCalls.length,
      1,
      'Expected exactly 1 metadata CacheService.getAll call on global all_time miss'
    );
    assert.strictEqual(sbV4.v4Calls.length, 1);
    assert.strictEqual(sbV4.v4Calls[0].method, 'batchGet');
    assert.strictEqual(sbV4.v4Calls[0].ranges.length, 2);
    assert.ok(sbV4.v4Calls[0].ranges[0].includes('Daily_Leaderboard_Entries'));
    assert.ok(sbV4.v4Calls[0].ranges[1].includes('AllTime_Leaderboard_Totals'));

    // Compare against SpreadsheetApp baseline (Sheets v4 disabled)
    const sbFallback = createGasSandbox({ enableSheetsV4: false });
    seedSheets(sbFallback.ctx);
    const fbRes = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_alpha123',
    });
    assert.deepStrictEqual(v4Res.entries, fbRes.entries);
    assert.deepStrictEqual(v4Res.me, fbRes.me);
    assert.strictEqual(v4Res.totalPlayers, fbRes.totalPlayers);
  });

  await test('GAS All-Time Batching: private-league period=all_time warm cache miss uses 1 Values.batchGet (4 ranges), 0 Values.get, 0 metadata cache.get, and matches SpreadsheetApp parity', () => {
    const today = new Date().toISOString().slice(0, 10);
    const setupLeague = (sb) => {
      const doc = sb.ctx.SpreadsheetApp.getActiveSpreadsheet();
      sb.ctx.getActiveSpreadsheetAndPersistId_();
      const createRes = sb.post({
        type: 'create_private_league',
        participantId: 'p_owner123',
        nickname: 'Captain',
        leagueName: 'Batched Cup',
        origin: 'https://playmaker.best',
      });
      assert.strictEqual(createRes.status, 'success');
      const code = createRes.league.code;
      const joinRes = sb.post({
        type: 'join_private_league',
        participantId: 'p_mate1234',
        nickname: 'ViceCaptain',
        leagueCode: code,
        origin: 'https://playmaker.best',
      });
      assert.strictEqual(joinRes.status, 'success');
      const allTimeSheet = sb.ctx.ensureAllTimeLeaderboardSheet_(doc);
      allTimeSheet.getRange(2, 1, 3, 7).setValues([
        ['p_owner123', 'Captain', 1800, 20, 4, '2026-11-10', '2026-11-10T12:00:00.000Z'],
        ['p_mate1234', 'ViceCaptain', 2100, 22, 5, '2026-11-10', '2026-11-10T12:00:00.000Z'],
        ['p_outsider', 'Outsider', 9999, 99, 30, '2026-11-10', '2026-11-10T12:00:00.000Z'],
      ]);
      const dailySheet = sb.ctx.ensureDailyLeaderboardSheet_(doc);
      dailySheet.getRange(2, 1, 2, 8).setValues([
        [today, 'p_owner123', 'Captain', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
        [today, 'p_owner123', 'Captain', 'passport_fc', 6, 6, 100, `${today}T10:05:00.000Z`],
      ]);
      sb.ctx.invalidatePrivateLeagueCache_(code);
      return code;
    };

    const sbV4 = createGasSandbox({ enableSheetsV4: true });
    const codeV4 = setupLeague(sbV4);
    sbV4.rpcCounts.v4BatchGet = 0;
    sbV4.rpcCounts.v4Get = 0;
    sbV4.rpcCounts.getActiveSpreadsheet = 0;
    sbV4.cacheGetKeys.length = 0;
    sbV4.cacheGetAllCalls.length = 0;
    sbV4.v4Calls.length = 0;

    const v4Res = sbV4.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      leagueCode: codeV4,
      participantId: 'p_owner123',
    });

    assert.strictEqual(v4Res.status, 'success');
    assert.strictEqual(v4Res.period, 'all_time');
    assert.strictEqual(
      sbV4.rpcCounts.v4BatchGet,
      1,
      'Expected 1 Values.batchGet for private league'
    );
    assert.strictEqual(
      sbV4.rpcCounts.v4Get,
      0,
      'Expected 0 Values.get for private league all_time'
    );
    assert.strictEqual(
      sbV4.rpcCounts.getActiveSpreadsheet,
      0,
      'Warm private league batchGet should not open SpreadsheetApp'
    );
    const metaCacheGetKeys = sbV4.cacheGetKeys.filter((k) => /^sheet_(init|headers)_/.test(k));
    assert.strictEqual(
      metaCacheGetKeys.length,
      0,
      `Expected 0 metadata CacheService.get calls, got: ${metaCacheGetKeys.join(', ')}`
    );
    const metaGetAllCalls = sbV4.cacheGetAllCalls.filter((ks) =>
      ks.some((k) => /^sheet_(init|headers)_/.test(k))
    );
    assert.strictEqual(
      metaGetAllCalls.length,
      1,
      'Expected exactly 1 metadata CacheService.getAll call for private league all_time'
    );
    assert.strictEqual(sbV4.v4Calls.length, 1);
    assert.strictEqual(sbV4.v4Calls[0].method, 'batchGet');
    assert.strictEqual(sbV4.v4Calls[0].ranges.length, 4);
    assert.ok(sbV4.v4Calls[0].ranges[3].includes('AllTime_Leaderboard_Totals'));

    // Also verify preloaded league+members without lbRows uses 1 batched 2-range call
    const doc = sbV4.ctx.SpreadsheetApp.getActiveSpreadsheet();
    const leagueRows = doc.getSheetByName('Private_Leagues')._rows.slice(1);
    const memberRows = doc.getSheetByName('Private_League_Members')._rows.slice(1);
    sbV4.rpcCounts.v4BatchGet = 0;
    sbV4.rpcCounts.v4Get = 0;
    sbV4.rpcCounts.getActiveSpreadsheet = 0;
    sbV4.v4Calls.length = 0;
    const preloadedSnap = sbV4.ctx.buildPrivateLeagueLeaderboardSnapshot_(
      codeV4,
      'all_time',
      today,
      null,
      { leagueRows, memberRows }
    );
    assert.ok(preloadedSnap);
    assert.strictEqual(sbV4.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(sbV4.rpcCounts.v4Get, 0);
    assert.strictEqual(sbV4.rpcCounts.getActiveSpreadsheet, 0);
    assert.strictEqual(sbV4.v4Calls[0].ranges.length, 2);

    // Compare against SpreadsheetApp baseline
    const sbFallback = createGasSandbox({ enableSheetsV4: false });
    const codeFb = setupLeague(sbFallback);
    const fbRes = sbFallback.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      leagueCode: codeFb,
      participantId: 'p_owner123',
    });
    assert.deepStrictEqual(v4Res.entries, fbRes.entries);
    assert.deepStrictEqual(v4Res.me, fbRes.me);
    assert.strictEqual(v4Res.totalPlayers, fbRes.totalPlayers);
  });

  await test('GAS All-Time Batching: batchGet failure invalidates sheet metadata caches and falls back cleanly to SpreadsheetApp', () => {
    const today = new Date().toISOString().slice(0, 10);
    const sb = createGasSandbox({ enableSheetsV4: true });
    const doc = sb.ctx.SpreadsheetApp.getActiveSpreadsheet();
    sb.ctx.getActiveSpreadsheetAndPersistId_();

    const allTimeSheet = sb.ctx.ensureAllTimeLeaderboardSheet_(doc);
    allTimeSheet
      .getRange(2, 1, 1, 7)
      .setValues([['p_alpha123', 'Alpha', 700, 7, 3, '2026-11-10', '2026-11-10T12:00:00.000Z']]);
    const dailySheet = sb.ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet
      .getRange(2, 1, 1, 8)
      .setValues([
        [today, 'p_alpha123', 'Alpha', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
      ]);

    sb.v4Faults.batchGet = new Error('Injected batchGet 503');
    sb.removedCacheKeys.length = 0;
    sb.rpcCounts.v4BatchGet = 0;
    sb.rpcCounts.v4Get = 0;
    sb.rpcCounts.getActiveSpreadsheet = 0;

    const res = sb.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_alpha123',
    });

    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.entries[0].totalPoints, 800);
    assert.strictEqual(sb.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(
      sb.rpcCounts.v4Get,
      0,
      'After batchGet failure clears metadata keys, fallback must go directly to SpreadsheetApp'
    );
    assert.ok(sb.rpcCounts.getActiveSpreadsheet >= 1);
    assert.ok(sb.removedCacheKeys.includes('sheet_init_v1_daily_leaderboard'));
    assert.ok(sb.removedCacheKeys.includes('sheet_headers_v1_daily_leaderboard'));
    assert.ok(sb.removedCacheKeys.includes('sheet_init_v1_alltime_leaderboard'));
    assert.ok(sb.removedCacheKeys.includes('sheet_headers_v1_alltime_leaderboard'));
  });

  await test('GAS All-Time Batching: cold AllTime_Leaderboard_Totals metadata preserves warm v4 path for base sheets and falls back only for AllTime', () => {
    const today = new Date().toISOString().slice(0, 10);
    const sb = createGasSandbox({ enableSheetsV4: true });
    const doc = sb.ctx.SpreadsheetApp.getActiveSpreadsheet();
    sb.ctx.getActiveSpreadsheetAndPersistId_();

    const createRes = sb.post({
      type: 'create_private_league',
      participantId: 'p_owner123',
      nickname: 'Captain',
      leagueName: 'Cold AllTime League',
      origin: 'https://playmaker.best',
    });
    const code = createRes.league.code;

    const allTimeSheet = sb.ctx.ensureAllTimeLeaderboardSheet_(doc);
    allTimeSheet
      .getRange(2, 1, 1, 7)
      .setValues([['p_owner123', 'Captain', 500, 5, 2, '2026-11-10', '2026-11-10T12:00:00.000Z']]);
    const dailySheet = sb.ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet
      .getRange(2, 1, 1, 8)
      .setValues([
        [today, 'p_owner123', 'Captain', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
      ]);

    // Evict ONLY AllTime_Leaderboard_Totals metadata
    sb.cacheStore.delete('sheet_init_v1_alltime_leaderboard');
    sb.cacheStore.delete('sheet_headers_v1_alltime_leaderboard');
    sb.ctx.invalidatePrivateLeagueCache_(code);

    // 1. Global all_time: Daily_Leaderboard_Entries still uses Values.get, AllTime uses SpreadsheetApp
    sb.rpcCounts.v4BatchGet = 0;
    sb.rpcCounts.v4Get = 0;
    sb.v4Calls.length = 0;
    const globalRes = sb.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_owner123',
    });
    assert.strictEqual(globalRes.status, 'success');
    assert.strictEqual(globalRes.entries[0].totalPoints, 600);
    assert.strictEqual(sb.rpcCounts.v4BatchGet, 0);
    assert.strictEqual(sb.rpcCounts.v4Get, 1);
    assert.ok(sb.v4Calls[0].range.includes('Daily_Leaderboard_Entries'));

    // 2. Private-league all_time with cold AllTime metadata: 3-sheet batchGet stays active
    sb.cacheStore.delete('sheet_init_v1_alltime_leaderboard');
    sb.cacheStore.delete('sheet_headers_v1_alltime_leaderboard');
    sb.ctx.invalidatePrivateLeagueCache_(code);
    sb.rpcCounts.v4BatchGet = 0;
    sb.rpcCounts.v4Get = 0;
    sb.v4Calls.length = 0;
    const leagueRes = sb.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      leagueCode: code,
      participantId: 'p_owner123',
    });
    assert.strictEqual(leagueRes.status, 'success');
    assert.strictEqual(leagueRes.entries[0].totalPoints, 600);
    assert.strictEqual(sb.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(sb.rpcCounts.v4Get, 0);
    assert.strictEqual(sb.v4Calls[0].ranges.length, 3);
    assert.ok(!sb.v4Calls[0].ranges.some((r) => r.includes('AllTime_Leaderboard_Totals')));
  });

  await test('GAS All-Time Batching: missing CacheService.getAll falls back to cache.get and non-all_time periods skip AllTime_Leaderboard_Totals', () => {
    const today = new Date().toISOString().slice(0, 10);
    const sb = createGasSandbox({ enableSheetsV4: true, disableCacheGetAll: true });
    const doc = sb.ctx.SpreadsheetApp.getActiveSpreadsheet();
    sb.ctx.getActiveSpreadsheetAndPersistId_();

    const createRes = sb.post({
      type: 'create_private_league',
      participantId: 'p_owner123',
      nickname: 'Captain',
      leagueName: 'No GetAll League',
      origin: 'https://playmaker.best',
    });
    const code = createRes.league.code;

    const allTimeSheet = sb.ctx.ensureAllTimeLeaderboardSheet_(doc);
    allTimeSheet
      .getRange(2, 1, 1, 7)
      .setValues([['p_owner123', 'Captain', 400, 4, 2, '2026-11-10', '2026-11-10T12:00:00.000Z']]);
    const dailySheet = sb.ctx.ensureDailyLeaderboardSheet_(doc);
    dailySheet
      .getRange(2, 1, 1, 8)
      .setValues([
        [today, 'p_owner123', 'Captain', 'top_transfers', 10, 10, 100, `${today}T10:00:00.000Z`],
      ]);

    // Global all_time without CacheService.getAll still batches Sheets v4 via batchGet
    sb.rpcCounts.v4BatchGet = 0;
    sb.rpcCounts.v4Get = 0;
    sb.rpcCounts.cacheGet = 0;
    const allTimeRes = sb.get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_owner123',
    });
    assert.strictEqual(allTimeRes.status, 'success');
    assert.strictEqual(allTimeRes.entries[0].totalPoints, 500);
    assert.strictEqual(sb.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(sb.rpcCounts.v4Get, 0);
    assert.ok(sb.rpcCounts.cacheGet > 0, 'Expected cache.get fallback when getAll is absent');

    // Non-all_time global (daily & weekly) must skip AllTime_Leaderboard_Totals
    for (const period of ['daily', 'weekly']) {
      sb.rpcCounts.v4BatchGet = 0;
      sb.rpcCounts.v4Get = 0;
      sb.v4Calls.length = 0;
      const res = sb.get({
        action: 'get_daily_leaderboard',
        period,
        participantId: 'p_owner123',
      });
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.entries[0].totalPoints, 100);
      assert.strictEqual(sb.rpcCounts.v4BatchGet, 0);
      assert.strictEqual(sb.rpcCounts.v4Get, 1);
      assert.ok(!sb.v4Calls[0].range.includes('AllTime_Leaderboard_Totals'));
    }

    // Non-all_time private league (daily & weekly) must batch only 3 ranges (no AllTime)
    for (const period of ['daily', 'weekly']) {
      sb.ctx.invalidatePrivateLeagueCache_(code);
      sb.rpcCounts.v4BatchGet = 0;
      sb.rpcCounts.v4Get = 0;
      sb.v4Calls.length = 0;
      const res = sb.get({
        action: 'get_daily_leaderboard',
        period,
        leagueCode: code,
        participantId: 'p_owner123',
      });
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.entries[0].totalPoints, 100);
      assert.strictEqual(sb.rpcCounts.v4BatchGet, 1);
      assert.strictEqual(sb.rpcCounts.v4Get, 0);
      assert.strictEqual(sb.v4Calls[0].ranges.length, 3);
      assert.ok(!sb.v4Calls[0].ranges.some((r) => r.includes('AllTime_Leaderboard_Totals')));
    }
  });

  await test('Client All-Time: EN/ES/PT markup, keyboard tablist across 3 tabs, uncapped games UI, and share text', async () => {
    const PT_INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'pt', 'index.html'), 'utf8');
    const FETCH_DAILY_PY = fs.readFileSync(path.join(__dirname, '..', 'fetch_daily.py'), 'utf8');
    assert.ok(INDEX_HTML.includes('id="fa-lb-tab-all-time"'));
    assert.ok(INDEX_HTML.includes('>All-Time</button>'));
    assert.ok(ES_INDEX_HTML.includes('id="fa-lb-tab-all-time"'));
    assert.ok(ES_INDEX_HTML.includes('>Histórica</button>'));
    assert.ok(PT_INDEX_HTML.includes('id="fa-lb-tab-all-time"'));
    assert.ok(PT_INDEX_HTML.includes('>Geral</button>'));
    assert.ok(FETCH_DAILY_PY.includes('id="fa-lb-tab-all-time"'));

    const env = createMiniDom('en');
    const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    vm.runInContext(FOOTY_UI_CODE, env.ctx, { filename: 'games/footy-ui.js' });
    const ui = env.ctx.FootyUI;

    const allTimeSnap = {
      status: 'success',
      period: 'all_time',
      maxPoints: null,
      maxGames: null,
      totalPlayers: 320,
      entries: [
        {
          rank: 1,
          nickname: 'Gaffer',
          totalPoints: 12450,
          gamesCompleted: 142,
          daysPlayed: 28,
          isMe: true,
        },
        {
          rank: 2,
          nickname: 'Tactician',
          totalPoints: 11200,
          gamesCompleted: 128,
          daysPlayed: 25,
          isMe: false,
        },
      ],
      me: {
        rank: 1,
        nickname: 'Gaffer',
        totalPoints: 12450,
        gamesCompleted: 142,
        daysPlayed: 28,
        isMe: true,
      },
    };

    const shareEn = ui.buildGlobalLeaderboardShareText(allTimeSnap, {
      period: 'all_time',
      lang: 'en',
    });
    assert.ok(shareEn.includes('All-Time Leaderboard'), `Unexpected EN share text: ${shareEn}`);
    assert.ok(
      shareEn.includes('142 games'),
      `Expected uncapped games in EN share text: ${shareEn}`
    );
    assert.ok(
      !shareEn.includes('/12') && !shareEn.includes('/84'),
      'All-Time share text must not show /12 or /84'
    );

    const shareEs = ui.buildGlobalLeaderboardShareText(allTimeSnap, {
      period: 'all_time',
      lang: 'es',
    });
    assert.ok(shareEs.includes('Clasificación Histórica'), `Unexpected ES share text: ${shareEs}`);
    assert.ok(
      shareEs.includes('142 juegos'),
      `Expected uncapped games in ES share text: ${shareEs}`
    );
    assert.ok(!shareEs.includes('/12') && !shareEs.includes('/84'));

    const sharePt = ui.buildGlobalLeaderboardShareText(allTimeSnap, {
      period: 'all_time',
      lang: 'pt',
    });
    assert.ok(sharePt.includes('Classificação Geral'), `Unexpected PT share text: ${sharePt}`);
    assert.ok(
      sharePt.includes('142 jogos'),
      `Expected uncapped games in PT share text: ${sharePt}`
    );
    assert.ok(!sharePt.includes('/12') && !sharePt.includes('/84'));

    const section = env.document.getElementById('fa-daily-leaderboard-section');
    const titleEl = env.document.getElementById('fa-lb-title');
    const tabDaily = env.document.getElementById('fa-lb-tab-daily');
    const tabWeekly = env.document.getElementById('fa-lb-tab-weekly');
    let tabAllTime = env.document.getElementById('fa-lb-tab-all-time');
    if (!tabAllTime) {
      tabAllTime = env.document.createElement('button');
      tabAllTime.id = 'fa-lb-tab-all-time';
      tabAllTime.className = 'fa-lb-tab';
      tabAllTime.setAttribute('role', 'tab');
      tabAllTime.setAttribute('aria-selected', 'false');
      tabAllTime.setAttribute('tabindex', '-1');
      tabAllTime.setAttribute('data-lb-period', 'all_time');
      env.elMap['fa-lb-tab-all-time'] = tabAllTime;
      if (tabWeekly && tabWeekly.parentNode) {
        tabWeekly.parentNode.appendChild(tabAllTime);
      } else if (section) {
        section.appendChild(tabAllTime);
      }
    }
    const tableWrap = env.document.getElementById('fa-lb-preview-table-wrap');
    const personalBar = env.document.getElementById('fa-lb-personal-bar');

    const requestedUrls = [];
    const mockFetch = async (url) => {
      requestedUrls.push(String(url));
      if (String(url).includes('period=all_time')) {
        return { ok: true, status: 200, json: async () => allTimeSnap };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          period: String(url).includes('period=weekly') ? 'weekly' : 'daily',
          maxPoints: String(url).includes('period=weekly') ? 8400 : 1200,
          maxGames: String(url).includes('period=weekly') ? 84 : 12,
          totalPlayers: 2,
          entries: [
            { rank: 1, nickname: 'Gaffer', totalPoints: 900, gamesCompleted: 9, isMe: true },
          ],
          me: { rank: 1, nickname: 'Gaffer', totalPoints: 900, gamesCompleted: 9, isMe: true },
        }),
      };
    };

    await ui.initLobbyLeaderboard({ lang: 'en', fetchImpl: mockFetch });
    let prevented = false;
    section.dispatchEvent({
      type: 'keydown',
      target: tabDaily,
      key: 'ArrowRight',
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.strictEqual(prevented, true);
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(tabWeekly.getAttribute('aria-selected'), 'true');

    section.dispatchEvent({
      type: 'keydown',
      target: tabWeekly,
      key: 'ArrowRight',
      preventDefault: () => {},
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(tabAllTime.getAttribute('aria-selected'), 'true');
    assert.ok(
      requestedUrls.some((u) => u.includes('period=all_time')),
      'Expected fetchDailyLeaderboard request for period=all_time'
    );
    assert.strictEqual(titleEl.textContent, 'ALL-TIME LEADERBOARD');
    assert.ok(
      tableWrap.innerHTML.includes('142 games'),
      `Expected uncapped games in All-Time table, got: ${tableWrap.innerHTML}`
    );
    assert.ok(
      !tableWrap.innerHTML.includes('/12') && !tableWrap.innerHTML.includes('/84'),
      'All-Time table must not show /12 or /84'
    );
    assert.ok(
      personalBar.innerHTML.includes('142 games'),
      `Expected uncapped games in personal summary bar, got: ${personalBar.innerHTML}`
    );

    section.dispatchEvent({
      type: 'keydown',
      target: tabAllTime,
      key: 'Home',
      preventDefault: () => {},
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(tabDaily.getAttribute('aria-selected'), 'true');

    section.dispatchEvent({
      type: 'keydown',
      target: tabDaily,
      key: 'End',
      preventDefault: () => {},
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(tabAllTime.getAttribute('aria-selected'), 'true');
  });

  await test('Client: full leaderboard lifecycle telemetry (auto_sync, modal, tabs, retry, jump-to-me, debounced search, CTA, errors, zero PII)', async () => {
    const { ctx, document, localStorage, elMap } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    const trackedEvents = [];
    let nextTimerId = 1;
    const pendingTimers = new Map();
    ctx.setTimeout = (fn, ms) => {
      const id = nextTimerId++;
      pendingTimers.set(id, { fn, ms });
      return id;
    };
    ctx.clearTimeout = (id) => {
      pendingTimers.delete(id);
    };
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({ status: 'success' }) });
    localStorage.setItem('playmaker_cookie_consent', 'granted');

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const today = new Date().toISOString().slice(0, 10);
    localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: { 10: { date: today, won: true, outcome: 'win', score: 9, maxScore: 10 } },
      })
    );
    localStorage.setItem('fa_daily_lb_nickname', 'SecretNick99');
    localStorage.setItem('fa_oc_participant_id', 'p_secret_participant_xyz');

    // 1. syncOptedInDailyScores success & failure
    const okSync = await ui.syncOptedInDailyScores({
      entrySource: 'post_game_modal',
      lang: 'en',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', nickname: 'SecretNick99' }),
      }),
    });
    assert.strictEqual(okSync.status, 'success');
    const autoSyncEv = trackedEvents.find(
      (e) => e.eventName === 'daily_leaderboard_sync' && e.params.method === 'auto_sync'
    );
    assert.ok(autoSyncEv, 'Expected daily_leaderboard_sync with method=auto_sync');
    assert.strictEqual(autoSyncEv.params.entry_source, 'post_game_modal');
    assert.strictEqual(autoSyncEv.params.daily_completed, 1);

    const failSync = await ui.syncOptedInDailyScores({
      entrySource: 'post_game_modal',
      lang: 'en',
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    assert.strictEqual(failSync.status, 'error');
    const autoErrEv = trackedEvents.find(
      (e) => e.eventName === 'daily_leaderboard_error' && e.params.method === 'auto_sync'
    );
    assert.ok(autoErrEv, 'Expected daily_leaderboard_error on auto_sync failure');
    assert.strictEqual(autoErrEv.params.reason, 'http_error');

    // 2. Post-game synced card View Standings CTA click
    const pgContainer = document.createElement('div');
    const linkEl = document.createElement('a');
    linkEl.className = 'fa-modal-lb-link';
    pgContainer.appendChild(linkEl);
    ui.renderPostGameLeaderboardCard(pgContainer, {
      lang: 'en',
      isRestore: true,
    });
    linkEl.dispatchEvent({ type: 'click' });
    const ctaEv = trackedEvents.find((e) => e.eventName === 'daily_leaderboard_cta_click');
    assert.ok(ctaEv, 'Expected daily_leaderboard_cta_click on View Standings click');
    assert.strictEqual(ctaEv.params.entry_source, 'post_game_modal');
    assert.strictEqual(ctaEv.params.surface, 'post_game_modal');

    // 3. Post-game opt-in validation error & submit error
    localStorage.removeItem('fa_daily_lb_nickname');
    const pgFormContainer = document.createElement('div');
    const pgForm = document.createElement('form');
    pgForm.className = 'fa-modal-lb-form';
    const pgInput = document.createElement('input');
    pgInput.className = 'fa-lb-nick-input';
    const pgBtn = document.createElement('button');
    const pgFb = document.createElement('p');
    pgFb.className = 'fa-lb-nick-feedback hidden';
    pgForm.appendChild(pgInput);
    pgForm.appendChild(pgBtn);
    pgFormContainer.appendChild(pgForm);
    pgFormContainer.appendChild(pgFb);
    ui.renderPostGameLeaderboardCard(pgFormContainer, {
      lang: 'en',
      gameId: 'top_transfers',
      score: 9,
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    pgInput.value = 'a';
    await pgForm.listeners.get('submit')[0]({ preventDefault: () => {} });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_error' &&
          e.params.entry_source === 'post_game_modal' &&
          e.params.reason === 'invalid_nickname'
      ),
      'Expected invalid_nickname error on post-game validation failure'
    );
    pgInput.value = 'ValidPlayer';
    await pgForm.listeners.get('submit')[0]({ preventDefault: () => {} });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_error' &&
          e.params.entry_source === 'post_game_modal' &&
          e.params.method === 'manual_submit' &&
          e.params.reason === 'http_error'
      ),
      'Expected http_error on post-game submit failure'
    );

    // 4. Lobby fetch error, tab switch, and retry
    await ui.initLobbyLeaderboard({
      lang: 'en',
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_error' &&
          e.params.surface === 'lobby_card' &&
          e.params.method === 'fetch' &&
          e.params.reason === 'network_error'
      ),
      'Expected lobby fetch network_error telemetry'
    );
    const lbSection = document.getElementById('fa-daily-leaderboard-section');
    const weeklyTab = elMap['fa-lb-tab-weekly'];
    lbSection.dispatchEvent({ type: 'click', target: weeklyTab });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_tab_switch' &&
          e.params.surface === 'lobby_card' &&
          e.params.value === 'weekly'
      ),
      'Expected lobby tab switch telemetry'
    );
    const lobbyRetryBtn = document.createElement('button');
    lobbyRetryBtn.setAttribute('data-lb-action', 'retry');
    lbSection.appendChild(lobbyRetryBtn);
    lbSection.dispatchEvent({ type: 'click', target: lobbyRetryBtn });
    assert.ok(
      trackedEvents.some(
        (e) => e.eventName === 'daily_leaderboard_retry' && e.params.surface === 'lobby_card'
      ),
      'Expected lobby retry telemetry'
    );

    // 5. Full modal open, tab switch, jump-to-me, debounced search, retry, close
    // Pre-build modal elements in mini DOM since innerHTML doesn't parse children in MiniElement
    const modal = ui.openDailyLeaderboardModal({
      lang: 'en',
      entrySource: 'lobby_card',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', entries: [], totalPlayers: 0 }),
      }),
    });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_modal_open' &&
          e.params.entry_source === 'lobby_card' &&
          e.params.surface === 'full_modal'
      ),
      'Expected daily_leaderboard_modal_open telemetry'
    );

    const modalDailyTab = document.createElement('button');
    modalDailyTab.setAttribute('data-lb-period', 'daily');
    modal.appendChild(modalDailyTab);
    modal.dispatchEvent({ type: 'click', target: modalDailyTab });
    assert.ok(
      trackedEvents.some(
        (e) =>
          e.eventName === 'daily_leaderboard_tab_switch' &&
          e.params.surface === 'full_modal' &&
          e.params.value === 'daily'
      ),
      'Expected full modal tab switch telemetry'
    );

    const jumpBtn = document.createElement('button');
    jumpBtn.id = 'fa-lb-jump-me-btn';
    modal.appendChild(jumpBtn);
    modal.dispatchEvent({ type: 'click', target: jumpBtn });
    assert.ok(
      trackedEvents.some(
        (e) => e.eventName === 'daily_leaderboard_jump_me' && e.params.surface === 'full_modal'
      ),
      'Expected daily_leaderboard_jump_me telemetry'
    );

    const modalRetryBtn = document.createElement('button');
    modalRetryBtn.setAttribute('data-lb-action', 'retry');
    modal.appendChild(modalRetryBtn);
    modal.dispatchEvent({ type: 'click', target: modalRetryBtn });
    assert.ok(
      trackedEvents.some(
        (e) => e.eventName === 'daily_leaderboard_retry' && e.params.surface === 'full_modal'
      ),
      'Expected full modal retry telemetry'
    );

    // Test debounced search via fresh modal with real search input child attached before listener bind
    ui.closeDailyLeaderboardModal();
    ui.closeDailyLeaderboardModal(); // second call must not double-emit
    const closeEvents = trackedEvents.filter(
      (e) => e.eventName === 'daily_leaderboard_modal_close'
    );
    assert.strictEqual(closeEvents.length, 1, 'Expected modal close to emit exactly once');

    // Verify search debounce (400ms, at most once per non-empty interaction, no raw query text)
    const searchDom = createMiniDom('en');
    searchDom.ctx.location.hostname = 'playmaker.best';
    const searchEvents = [];
    const searchTimers = new Map();
    let sTid = 1;
    searchDom.ctx.setTimeout = (fn, ms) => {
      const id = sTid++;
      searchTimers.set(id, { fn, ms });
      return id;
    };
    searchDom.ctx.clearTimeout = (id) => searchTimers.delete(id);
    searchDom.ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') searchEvents.push({ eventName, params });
    };
    searchDom.ctx.fetch = () =>
      Promise.resolve({ ok: true, json: async () => ({ status: 'success' }) });
    searchDom.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const origCreateEl = searchDom.document.createElement;
    let capturedSearchInput = null;
    searchDom.document.createElement = (tag) => {
      const el = origCreateEl(tag);
      const origSetHtml = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(el),
        'innerHTML'
      ).set;
      Object.defineProperty(el, 'innerHTML', {
        get() {
          return this._innerHTML;
        },
        set(v) {
          origSetHtml.call(this, v);
          if (String(v).includes('fa-lb-search-input') && !capturedSearchInput) {
            capturedSearchInput = origCreateEl('input');
            capturedSearchInput.id = 'fa-lb-search-input';
            this.appendChild(capturedSearchInput);
          }
        },
      });
      return el;
    };
    searchDom.ctx.FootyUI._resetDailyLeaderboardStateForTest();
    searchDom.ctx.FootyUI.openDailyLeaderboardModal({
      lang: 'en',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', entries: [], totalPlayers: 0 }),
      }),
    });
    assert.ok(capturedSearchInput, 'Expected search input to be mounted');
    capturedSearchInput.dispatchEvent({ type: 'input', target: { value: 'M' } });
    capturedSearchInput.dispatchEvent({ type: 'input', target: { value: 'Mes' } });
    capturedSearchInput.dispatchEvent({ type: 'input', target: { value: 'Messi' } });
    assert.strictEqual(
      searchEvents.filter((e) => e.eventName === 'daily_leaderboard_search').length,
      0,
      'Search must be debounced before 400ms'
    );
    for (const [id, t] of Array.from(searchTimers.entries())) {
      if (t.ms === 400) {
        searchTimers.delete(id);
        t.fn();
      }
    }
    capturedSearchInput.dispatchEvent({ type: 'input', target: { value: 'Messi10' } });
    for (const [id, t] of Array.from(searchTimers.entries())) {
      if (t.ms === 400) {
        searchTimers.delete(id);
        t.fn();
      }
    }
    const searchTelemetry = searchEvents.filter((e) => e.eventName === 'daily_leaderboard_search');
    assert.strictEqual(
      searchTelemetry.length,
      1,
      'Debounced search must emit at most once per non-empty search interaction'
    );
    assert.strictEqual(searchTelemetry[0].params.surface, 'full_modal');

    // Zero PII check across all emitted leaderboard events
    const allSerialized = JSON.stringify([...trackedEvents, ...searchEvents]);
    assert.ok(!allSerialized.includes('SecretNick99'), 'Must not leak nickname in telemetry');
    assert.ok(
      !allSerialized.includes('p_secret_participant_xyz'),
      'Must not leak participantId in telemetry'
    );
    assert.ok(!allSerialized.includes('Messi'), 'Must not leak raw search query in telemetry');
  });

  await test('Client: active FootyPassAndPlay.isActive() suppresses post-game leaderboard card even when opts.isPassAndPlay is unset', () => {
    const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const { ctx, document } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    ctx.location.pathname = '/games/top_transfers.html';
    ctx.location.href = 'https://playmaker.best/games/top_transfers.html';
    ctx.PUZZLE_NUMBER = 50;
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({}) });
    const modalEl = document.createElement('div');
    modalEl.id = 'result-modal';
    modalEl.classList.add('hidden');
    const panel = document.createElement('div');
    panel.className = 'fa-modal-card';
    ['modal-icon', 'modal-title', 'modal-message', 'modal-score', 'modal-streak'].forEach((id) => {
      const child = document.createElement('div');
      child.id = id;
      panel.appendChild(child);
    });
    modalEl.appendChild(panel);
    document.body.appendChild(modalEl);

    vm.runInContext(FOOTY_UI_CODE, ctx, { filename: 'games/footy-ui.js' });

    // Simulate active Pass-and-Play where isActive() returns true but .active is undefined
    ctx.FootyPassAndPlay = { isActive: () => true };
    let renderCalls = 0;
    ctx.FootyUI.renderPostGameLeaderboardCard = () => {
      renderCalls += 1;
    };

    const modal = new ctx.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 50,
      won: true,
      score: 8,
      maxScore: 10,
      streak: 2,
    });

    assert.strictEqual(
      renderCalls,
      0,
      'Active FootyPassAndPlay.isActive() must suppress post-game leaderboard card even when opts.isPassAndPlay is unset'
    );
  });

  await test('Client: showResultModal renders post-game leaderboard card inline without calling renderPostGameLeaderboardCard on open or sync on restore', async () => {
    const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const { ctx, document, localStorage, elMap } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    ctx.location.pathname = '/games/passport_fc.html';
    ctx.location.href = 'https://playmaker.best/games/passport_fc.html';
    ctx.PUZZLE_NUMBER = 100;
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({}) });
    const modalEl = document.createElement('div');
    modalEl.id = 'result-modal';
    modalEl.classList.add('hidden');
    elMap['result-modal'] = modalEl;
    const panel = document.createElement('div');
    panel.className = 'fa-modal-card';
    ['modal-icon', 'modal-title', 'modal-message', 'modal-score', 'modal-streak'].forEach((id) => {
      const child = document.createElement('div');
      child.id = id;
      elMap[id] = child;
      panel.appendChild(child);
    });
    modalEl.appendChild(panel);
    document.body.appendChild(modalEl);

    vm.runInContext(FOOTY_UI_CODE, ctx, { filename: 'games/footy-ui.js' });

    let renderCalls = 0;
    let syncCalls = 0;
    ctx.FootyUI.renderPostGameLeaderboardCard = () => {
      renderCalls += 1;
      return Promise.resolve({ status: 'success' });
    };
    ctx.FootyUI.syncOptedInDailyScores = () => {
      syncCalls += 1;
      return Promise.resolve({ status: 'success' });
    };

    const modal = new ctx.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    // 1. Non-opted-in open renders inline form synchronously without calling renderPostGameLeaderboardCard
    modal.show({
      gameId: 'passport_fc',
      puzzleNum: 100,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 2,
      isRestore: false,
    });
    const lbEl = modalEl.querySelector('#fa-modal-daily-lb');
    assert.ok(lbEl, 'Expected #fa-modal-daily-lb to be rendered synchronously');
    assert.strictEqual(lbEl.className, 'fa-modal-lb-card');
    assert.ok(lbEl.innerHTML.includes('JOIN DAILY LEADERBOARD'));
    assert.strictEqual(
      renderCalls,
      0,
      'Non-opted-in open must not invoke renderPostGameLeaderboardCard'
    );
    assert.strictEqual(syncCalls, 0, 'Non-opted-in open must not invoke syncOptedInDailyScores');

    // 2. Opted-in restore renders .is-synced banner synchronously with zero leaderboard proxy calls
    localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');
    modal.show({
      gameId: 'passport_fc',
      puzzleNum: 100,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 2,
      isRestore: true,
    });
    assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-synced');
    assert.ok(lbEl.innerHTML.includes('Synced to Daily Leaderboard as PitchGeneral'));
    assert.strictEqual(
      renderCalls,
      0,
      'Restored opted-in open must not invoke renderPostGameLeaderboardCard'
    );
    assert.strictEqual(
      syncCalls,
      0,
      'Restored opted-in open must not invoke syncOptedInDailyScores'
    );

    // 3. Opted-in fresh completion renders .is-pending.is-syncing synchronously, triggers syncOptedInDailyScores, and transitions to .is-synced on success
    modal.show({
      gameId: 'passport_fc',
      puzzleNum: 100,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 2,
      isRestore: false,
    });
    assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-pending is-syncing');
    assert.strictEqual(
      renderCalls,
      0,
      'Fresh opted-in open must not invoke renderPostGameLeaderboardCard'
    );
    assert.strictEqual(syncCalls, 1, 'Fresh opted-in open must invoke syncOptedInDailyScores once');
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(lbEl.className, 'fa-modal-lb-card is-synced');
  });

  await test('Client Private Leagues: scope-aware sharing, UTM invites, modal invite bar & footer, clipboard failure, and Global revert (EN & ES)', async () => {
    const { ctx, localStorage, elMap } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    ctx.location.origin = 'https://playmaker.best';
    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({ status: 'success' }) });
    localStorage.setItem('playmaker_cookie_consent', 'granted');
    localStorage.setItem('fa_daily_lb_nickname', 'Alice');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([
        { code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-20T00:00:00Z' },
      ])
    );
    localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');

    const clipboardWrites = [];
    let failClipboard = false;
    ctx.navigator = {
      clipboard: {
        writeText: async (txt) => {
          if (failClipboard) throw new Error('NotAllowedError');
          clipboardWrites.push(txt);
        },
      },
    };
    const openedUrls = [];
    const openedPopups = [];
    const vmWindow = vm.runInContext('window', ctx);
    ctx.open = function (u, target, features) {
      assert.strictEqual(this, vmWindow, 'window.open must be called with window as receiver');
      assert.strictEqual(target, '_blank');
      assert.strictEqual(features, undefined, 'window.open must omit noopener,noreferrer');
      openedUrls.push(u);
      const popup = { closed: false, opener: vmWindow };
      openedPopups.push(popup);
      return popup;
    };

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const privateSnapshot = {
      status: 'success',
      period: 'daily',
      utcDate: '2026-12-26',
      maxGames: 12,
      totalPlayers: 6,
      league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 6 },
      entries: [
        { rank: 1, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360, isMe: true },
        { rank: 2, nickname: 'Mateo', gamesCompleted: 3, totalPoints: 290, isMe: false },
      ],
      me: { rank: 1, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360 },
    };
    const globalSnapshot = {
      status: 'success',
      period: 'daily',
      utcDate: '2026-12-26',
      maxGames: 12,
      totalPlayers: 120,
      entries: [
        { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 12, totalPoints: 1140, isMe: false },
      ],
      me: { rank: 18, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360 },
    };

    await ui.initLobbyLeaderboard({
      lang: 'en',
      fetchImpl: async (url) => ({
        ok: true,
        json: async () => (url.includes('leagueCode=K7P9M2') ? privateSnapshot : globalSnapshot),
      }),
    });

    // 1. Bilingual private league text & invite builders
    const enShareText = ui.buildPrivateLeagueShareText(privateSnapshot, privateSnapshot.league, {
      lang: 'en',
      period: 'daily',
      utmSource: 'copy',
    });
    assert.ok(enShareText.includes('Sunday 5-a-Side'));
    assert.ok(enShareText.includes('#1'));
    assert.ok(enShareText.includes('360 pts'));
    assert.ok(enShareText.includes('4/12 games'));
    assert.ok(enShareText.includes('K7P9M2'));
    assert.ok(
      enShareText.includes(
        '?league=K7P9M2&utm_source=copy&utm_medium=social_share&utm_campaign=private_league_daily'
      )
    );

    const esShareText = ui.buildPrivateLeagueShareText(privateSnapshot, privateSnapshot.league, {
      lang: 'es',
      period: 'weekly',
      utmSource: 'whatsapp',
    });
    assert.ok(esShareText.includes('Sunday 5-a-Side'));
    assert.ok(esShareText.includes('Semanal'));
    assert.ok(esShareText.includes('Puesto #1'));
    assert.ok(esShareText.includes('K7P9M2'));
    assert.ok(
      esShareText.includes(
        '/es/?league=K7P9M2&utm_source=whatsapp&utm_medium=social_share&utm_campaign=private_league_weekly'
      )
    );

    // 2. Scope-aware share handlers when active scope is K7P9M2 (no explicit snapshot passed)
    const textRes = await ui.shareGlobalLeaderboardRankText({
      lang: 'en',
      shareSurface: 'lb_card',
    });
    assert.strictEqual(textRes.method, 'clipboard');
    assert.ok(textRes.url.includes('?league=K7P9M2'));
    assert.ok(textRes.url.includes('utm_campaign=private_league_daily'));
    assert.ok(textRes.text.includes('Sunday 5-a-Side'));
    assert.ok(!textRes.url.includes('global_leaderboard'));

    const waRes = ui.shareGlobalLeaderboardRankWhatsApp({ lang: 'es', shareSurface: 'lb_card' });
    assert.strictEqual(waRes.method, 'whatsapp');
    assert.ok(waRes.url.includes('/es/?league=K7P9M2'));
    assert.ok(waRes.waUrl.startsWith('https://wa.me/?text='));
    assert.ok(decodeURIComponent(waRes.waUrl).includes('Sunday 5-a-Side'));
    assert.strictEqual(
      openedPopups[openedPopups.length - 1].opener,
      null,
      'Private league WhatsApp popup must clear popup.opener = null'
    );

    const inviteRes = await ui.inviteFriendsToLeaderboard({ lang: 'en', shareSurface: 'lb_card' });
    assert.strictEqual(inviteRes.method, 'clipboard');
    assert.ok(
      inviteRes.url.includes(
        '?league=K7P9M2&utm_source=invite&utm_medium=social_share&utm_campaign=private_league_invite'
      )
    );
    assert.ok(inviteRes.text.includes('Sunday 5-a-Side'));
    assert.ok(inviteRes.text.includes('K7P9M2'));

    let capturedPngPayload = null;
    let capturedFilename = '';
    const pngRes = await ui.shareGlobalLeaderboardRankImage({
      lang: 'en',
      shareSurface: 'lb_modal',
      loadRenderer: async () => ({
        renderAndShareGlobalLeaderboardScorecard: async (payload, shareOpts) => {
          capturedPngPayload = payload;
          capturedFilename = shareOpts.filename;
          return { method: 'image_download', downloaded: true, filename: shareOpts.filename };
        },
      }),
    });
    assert.strictEqual(pngRes.downloaded, true);
    assert.ok(capturedPngPayload, 'Expected private league PNG payload');
    assert.strictEqual(
      capturedPngPayload.entries.length,
      2,
      'PNG payload must not fall back to 0-player snapshot'
    );
    assert.strictEqual(capturedPngPayload.league.code, 'K7P9M2');
    assert.strictEqual(capturedPngPayload.league.name, 'Sunday 5-a-Side');
    assert.strictEqual(capturedPngPayload.league.memberCount, 6);
    assert.ok(capturedFilename.includes('playmaker-league-k7p9m2-daily-'));

    // 3. Scope-tagged analytics events across all 5 share/invite handlers with zero private invite code leaks
    let invitePopup = null;
    const inviteWaRes = ui.sharePrivateLeagueInviteWhatsApp({
      lang: 'en',
      shareSurface: 'lb_modal_invite_bar',
      openImpl: (u, target, features) => {
        assert.ok(String(u).startsWith('https://wa.me/?text='));
        assert.strictEqual(target, '_blank');
        assert.strictEqual(features, undefined, 'openImpl must omit noopener,noreferrer');
        invitePopup = { closed: false, opener: ctx };
        return invitePopup;
      },
    });
    assert.strictEqual(inviteWaRes.method, 'whatsapp');
    assert.strictEqual(invitePopup.opener, null, 'Invite WhatsApp popup must clear opener');
    assert.ok(inviteWaRes.url.includes('?league=K7P9M2'));

    const privateSharedEvs = trackedEvents.filter(
      (e) =>
        e.eventName === 'daily_leaderboard_shared' &&
        String(e.params.extra_details || '').includes('scope: private')
    );
    assert.ok(privateSharedEvs.length >= 3, 'Expected private scope-tagged shared events');
    const privateInviteEvs = trackedEvents.filter(
      (e) =>
        e.eventName === 'daily_leaderboard_invite_clicked' &&
        String(e.params.extra_details || '').includes('scope: private')
    );
    assert.ok(
      privateInviteEvs.length >= 2,
      'Expected private scope-tagged invite events (WhatsApp + invite share)'
    );
    for (const ev of [...privateSharedEvs, ...privateInviteEvs]) {
      const serialized = JSON.stringify(ev.params);
      assert.strictEqual(
        ev.params.league_id,
        undefined,
        `${ev.eventName} (${ev.params.share_channel}) must never set league_id to private code`
      );
      assert.strictEqual(
        ev.params.share_url,
        undefined,
        `${ev.eventName} (${ev.params.share_channel}) must omit share_url for private leagues`
      );
      assert.ok(
        !String(ev.params.extra_details || '').includes('league_code'),
        `${ev.eventName} (${ev.params.share_channel}) must never include league_code in extra_details`
      );
      assert.ok(
        !serialized.includes('K7P9M2'),
        `${ev.eventName} (${ev.params.share_channel}) must never leak private invite code K7P9M2`
      );
      assert.ok(
        String(ev.params.extra_details || '').includes('scope: private'),
        `${ev.eventName} (${ev.params.share_channel}) must preserve scope: private`
      );
    }

    // 4. Full modal renders expanded invite bar + private footer share buttons
    const inviteBarEl = ctx.document.createElement('div');
    inviteBarEl.id = 'fa-lb-invite-bar';
    const footerEl = ctx.document.createElement('div');
    footerEl.id = 'fa-lb-modal-footer';
    ctx.document.body.appendChild(inviteBarEl);
    ctx.document.body.appendChild(footerEl);

    const modalEl = ui.openDailyLeaderboardModal({ lang: 'en', scope: 'K7P9M2' });
    assert.ok(inviteBarEl.innerHTML.includes('data-lb-action="copy-code"'));
    assert.ok(inviteBarEl.innerHTML.includes('data-lb-action="invite-wa"'));
    assert.ok(inviteBarEl.innerHTML.includes('data-lb-action="invite-share"'));
    assert.ok(inviteBarEl.innerHTML.includes('data-lb-action="copy-invite-link"'));
    assert.ok(inviteBarEl.innerHTML.includes('data-lb-action="prompt-leave-league"'));
    assert.ok(footerEl.innerHTML.includes('data-lb-action="share-text"'));
    assert.ok(footerEl.innerHTML.includes('data-lb-action="share-wa"'));
    assert.ok(footerEl.innerHTML.includes('data-lb-action="share-png"'));

    // 5. Clipboard failure shows localized error feedback instead of copied confirmation
    failClipboard = true;
    const fakeCopyBtn = {
      getAttribute: (k) =>
        k === 'data-lb-action' ? 'copy-code' : k === 'data-lb-code' ? 'K7P9M2' : null,
      closest: () => fakeCopyBtn,
    };
    const clickListeners = modalEl.listeners.get('click') || [];
    const clickHandler = clickListeners[clickListeners.length - 1];
    await clickHandler({ target: fakeCopyBtn });
    assert.ok(
      inviteBarEl.innerHTML.includes('Could not copy right now'),
      'Expected error feedback on failed copy-code'
    );
    assert.ok(
      inviteBarEl.innerHTML.includes('fa-lb-invite-feedback--error'),
      'Expected error CSS class on failed copy'
    );
    assert.ok(
      !inviteBarEl.innerHTML.includes('Invite code copied!'),
      'Must not show false copied confirmation on failure'
    );

    const fakeLinkBtn = {
      getAttribute: (k) =>
        k === 'data-lb-action' ? 'copy-invite-link' : k === 'data-lb-code' ? 'K7P9M2' : null,
      closest: () => fakeLinkBtn,
    };
    await clickHandler({ target: fakeLinkBtn });
    assert.ok(
      inviteBarEl.innerHTML.includes('Could not copy right now'),
      'Expected error feedback on failed copy-invite-link'
    );
    assert.ok(
      !inviteBarEl.innerHTML.includes('Invite link copied!'),
      'Must not show false copied link confirmation on failure'
    );

    // 6. Switching back to Global reverts share & invite URLs/copy immediately with no stale league state
    failClipboard = false;
    ui.setSelectedLeaderboardScope('global');
    const revertedTextRes = await ui.shareGlobalLeaderboardRankText({
      snapshot: globalSnapshot,
      lang: 'en',
      shareSurface: 'lb_card',
    });
    assert.ok(!revertedTextRes.url.includes('league=K7P9M2'));
    assert.ok(revertedTextRes.url.includes('utm_campaign=global_leaderboard_daily'));
    assert.ok(!revertedTextRes.text.includes('Sunday 5-a-Side'));

    const revertedInviteRes = await ui.inviteFriendsToLeaderboard({
      lang: 'en',
      shareSurface: 'lb_card',
    });
    assert.ok(!revertedInviteRes.url.includes('league=K7P9M2'));
    assert.ok(revertedInviteRes.url.includes('utm_campaign=global_leaderboard_invite'));
    assert.ok(elMap['fa-lb-personal-bar'].innerHTML.includes('data-lb-action="share-png"'));
  });

  await test('Client Private Leagues: invite copy, scope switch, deep-link/sync entrySource, scope extraDetails, and error telemetry (zero code/name PII)', async () => {
    const { ctx, localStorage, elMap } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    ctx.location.pathname = '/';
    ctx.location.href = 'https://playmaker.best/';

    let failClipboard = false;
    ctx.navigator = {
      clipboard: {
        writeText: async () => {
          if (failClipboard) throw new Error('clipboard denied');
        },
      },
    };

    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({ status: 'success' }) });
    localStorage.setItem('playmaker_cookie_consent', 'granted');
    vm.runInContext(FOOTY_I18N_CODE, ctx, { filename: 'games/footy-i18n.js' });
    vm.runInContext(FOOTY_SHELL_CODE, ctx, { filename: 'games/footy-shell.js' });

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();
    const today = ui.todayStr();
    localStorage.setItem('fa_daily_lb_nickname', 'Striker9');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([{ code: 'AB12CD', name: 'Secret Club FC' }])
    );
    // Completed game so syncOptedInDailyScores fires after create/join
    localStorage.setItem(
      'footy_v2_club_connect',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        maxStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 42,
        history: { 42: { date: today, won: true, outcome: 'win', score: 1, maxScore: 5 } },
      })
    );

    const section = ctx.document.createElement('section');
    section.id = 'fa-daily-leaderboard-section';
    elMap['fa-daily-leaderboard-section'] = section;
    ctx.document.body.appendChild(section);

    // 1. Deep-link modal open for already-joined league logs entry_source: 'private_league_deep_link' and scope: private_league
    await ui.initLobbyLeaderboard({
      lang: 'en',
      search: '?league=AB12CD',
      apiUrl: 'https://script.google.com/macros/s/test/exec',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          status: 'success',
          period: 'daily',
          entries: [],
          league: { code: 'AB12CD', name: 'Secret Club FC', memberCount: 3 },
        }),
      }),
    });
    const deepLinkOpen = trackedEvents.find((e) => e.eventName === 'daily_leaderboard_modal_open');
    assert.ok(deepLinkOpen, 'Expected daily_leaderboard_modal_open on deep link');
    assert.strictEqual(deepLinkOpen.params.entry_source, 'private_league_deep_link');
    assert.ok(
      String(deepLinkOpen.params.extra_details || '').includes('scope: private_league'),
      'Expected scope: private_league in daily_leaderboard_modal_open extra_details'
    );

    const modalEl = ctx.document.getElementById('fa-daily-leaderboard-modal');
    const clickListeners = modalEl.listeners.get('click') || [];
    const modalClick = clickListeners[clickListeners.length - 1];

    // 2. copy-code & copy-invite-link emit private_league_invite_shared (success & failed) with zero invite codes, names, or shareUrl
    const makeActionTarget = (action, extra = {}) => ({
      disabled: false,
      getAttribute: (k) => (k === 'data-lb-action' ? action : (extra[k] ?? null)),
      closest: () => makeActionTarget(action, extra),
    });

    const copyCodeTarget = makeActionTarget('copy-code', { 'data-lb-code': 'AB12CD' });
    await modalClick({ target: copyCodeTarget });
    const copyLinkTarget = makeActionTarget('copy-invite-link', { 'data-lb-code': 'AB12CD' });
    await modalClick({ target: copyLinkTarget });

    failClipboard = true;
    await modalClick({ target: copyCodeTarget });
    await modalClick({ target: copyLinkTarget });
    failClipboard = false;

    const inviteSharedEvs = trackedEvents.filter(
      (e) => e.eventName === 'private_league_invite_shared'
    );
    assert.strictEqual(inviteSharedEvs.length, 4);
    assert.deepStrictEqual(
      inviteSharedEvs.map((e) => [e.params.method, e.params.outcome, e.params.surface]),
      [
        ['copy_code', 'success', 'full_modal'],
        ['copy_invite_link', 'success', 'full_modal'],
        ['copy_code', 'failed', 'full_modal'],
        ['copy_invite_link', 'failed', 'full_modal'],
      ]
    );
    for (const ev of inviteSharedEvs) {
      const serialized = JSON.stringify(ev.params);
      assert.ok(!serialized.includes('AB12CD'), 'Must never log invite code');
      assert.ok(!serialized.includes('Secret Club FC'), 'Must never log league name');
      assert.strictEqual(ev.params.share_url, undefined, 'Must never log share_url');
    }

    // 3. Scope switch emits private_league_scope_switch only on change with non-identifying values
    const beforeScopeCount = trackedEvents.filter(
      (e) => e.eventName === 'private_league_scope_switch'
    ).length;
    const sameScopeTarget = {
      getAttribute: (k) => (k === 'data-lb-scope' ? 'AB12CD' : null),
      closest: () => sameScopeTarget,
    };
    await modalClick({ target: sameScopeTarget });
    assert.strictEqual(
      trackedEvents.filter((e) => e.eventName === 'private_league_scope_switch').length,
      beforeScopeCount,
      'Clicking already-active scope must not emit private_league_scope_switch'
    );

    const globalScopeTarget = {
      getAttribute: (k) => (k === 'data-lb-scope' ? 'global' : null),
      closest: () => globalScopeTarget,
    };
    await modalClick({ target: globalScopeTarget });
    const switchToGlobal = trackedEvents
      .filter((e) => e.eventName === 'private_league_scope_switch')
      .pop();
    assert.ok(switchToGlobal, 'Expected private_league_scope_switch when switching to global');
    assert.strictEqual(switchToGlobal.params.value, 'global');
    assert.strictEqual(switchToGlobal.params.surface, 'full_modal');
    assert.ok(
      String(switchToGlobal.params.extra_details || '').includes(
        'from_scope: private_league | scope: global'
      )
    );
    assert.ok(!JSON.stringify(switchToGlobal.params).includes('AB12CD'));

    // 4. Tab switch & retry include scope: global in extra_details
    const weeklyTabTarget = {
      getAttribute: (k) => (k === 'data-lb-period' ? 'weekly' : null),
      closest: () => weeklyTabTarget,
    };
    await modalClick({ target: weeklyTabTarget });
    const tabEv = trackedEvents.filter((e) => e.eventName === 'daily_leaderboard_tab_switch').pop();
    assert.ok(tabEv);
    assert.ok(String(tabEv.params.extra_details || '').includes('scope: global'));

    const retryTarget = makeActionTarget('retry');
    await modalClick({ target: retryTarget });
    const retryEv = trackedEvents.filter((e) => e.eventName === 'daily_leaderboard_retry').pop();
    assert.ok(retryEv);
    assert.ok(String(retryEv.params.extra_details || '').includes('scope: global'));

    // 5. Create & Join validation + API error branches emit private_league_error with normalized reasons
    const submitListeners = modalEl.listeners.get('submit') || [];
    const modalSubmit = submitListeners[submitListeners.length - 1];

    const makeMockForm = (id, values) => {
      const fb = ctx.document.createElement('p');
      const btn = ctx.document.createElement('button');
      btn.textContent = 'Submit';
      return {
        id,
        querySelector: (sel) => {
          if (sel === 'button[type="submit"]') return btn;
          if (sel.includes('feedback')) return fb;
          if (sel in values) return { value: values[sel], focus: () => {} };
          return null;
        },
      };
    };

    // Validation: invalid_league_name
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-create-league-form', {
        '#fa-lb-create-name': 'A',
        '#fa-lb-create-nick': 'Striker9',
      }),
    });
    // Validation: invalid_nickname on create
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-create-league-form', {
        '#fa-lb-create-name': 'Sunday XI',
        '#fa-lb-create-nick': 'X',
      }),
    });
    // Validation: invalid_league_code on join
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-join-league-form', {
        '#fa-lb-join-code': 'BAD',
        '#fa-lb-join-nick': 'Striker9',
      }),
    });
    // Validation: invalid_nickname on join
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-join-league-form', {
        '#fa-lb-join-code': 'ZX98CV',
        '#fa-lb-join-nick': 'X',
      }),
    });

    // API errors: max_leagues_reached, league_full, league_not_found on leave
    let nextApiResponse = { status: 'error', code: 'max_leagues_reached' };
    ui.openDailyLeaderboardModal({
      lang: 'en',
      apiUrl: 'https://script.google.com/macros/s/test/exec',
      fetchImpl: async () => ({ ok: true, json: async () => nextApiResponse }),
    });
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-create-league-form', {
        '#fa-lb-create-name': 'Sunday XI',
        '#fa-lb-create-nick': 'Striker9',
      }),
    });

    nextApiResponse = { status: 'error', code: 'league_full' };
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-join-league-form', {
        '#fa-lb-join-code': 'ZX98CV',
        '#fa-lb-join-nick': 'Striker9',
      }),
    });

    nextApiResponse = { status: 'error', code: 'league_not_found' };
    const leaveTarget = makeActionTarget('confirm-leave-league', { 'data-lb-code': 'AB12CD' });
    await modalClick({ target: leaveTarget });

    const errorEvs = trackedEvents.filter((e) => e.eventName === 'private_league_error');
    assert.deepStrictEqual(
      errorEvs.map((e) => [e.params.method, e.params.reason]),
      [
        ['create', 'invalid_league_name'],
        ['create', 'invalid_nickname'],
        ['join', 'invalid_league_code'],
        ['join', 'invalid_nickname'],
        ['create', 'max_leagues_reached'],
        ['join', 'league_full'],
        ['leave', 'league_not_found'],
      ]
    );

    // 6. Successful create & join pass entrySource: 'private_league_create' / 'private_league_join' to syncOptedInDailyScores
    ui.openDailyLeaderboardModal({
      lang: 'en',
      apiUrl: 'https://script.google.com/macros/s/test/exec',
      fetchImpl: async (_url, init) => {
        const body = init?.body ? JSON.parse(init.body) : {};
        if (body.type === 'create_private_league') {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              league: { code: 'CR1234', name: 'Created FC', memberCount: 1 },
            }),
          };
        }
        if (body.type === 'join_private_league') {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              league: { code: 'JN5678', name: 'Joined FC', memberCount: 2 },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ status: 'success', period: 'daily', entries: [] }),
        };
      },
    });
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-create-league-form', {
        '#fa-lb-create-name': 'Created FC',
        '#fa-lb-create-nick': 'Striker9',
      }),
    });
    await modalSubmit({
      preventDefault: () => {},
      target: makeMockForm('fa-lb-join-league-form', {
        '#fa-lb-join-code': 'JN5678',
        '#fa-lb-join-nick': 'Striker9',
      }),
    });
    const syncSources = trackedEvents
      .filter((e) => e.eventName === 'daily_leaderboard_sync')
      .map((e) => e.params.entry_source);
    assert.ok(
      syncSources.includes('private_league_create'),
      'Expected private_league_create entry_source on post-create sync'
    );
    assert.ok(
      syncSources.includes('private_league_join'),
      'Expected private_league_join entry_source on post-join sync'
    );

    // 7. Deep-link preview failure emits private_league_error with reason: 'league_not_found'
    const trackedBeforePreview = trackedEvents.length;
    await ui.initLobbyLeaderboard({
      lang: 'en',
      search: '?league=ZZ99XX',
      force: true,
      apiUrl: 'https://script.google.com/macros/s/test/exec',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ status: 'error', code: 'league_not_found' }),
      }),
    });
    await new Promise((r) => setTimeout(r, 10));
    const previewEvents = trackedEvents.slice(trackedBeforePreview);
    const previewModalOpen = previewEvents.find(
      (e) => e.eventName === 'daily_leaderboard_modal_open'
    );
    assert.strictEqual(previewModalOpen?.params.entry_source, 'private_league_deep_link');
    const previewErr = previewEvents.find(
      (e) => e.eventName === 'private_league_error' && e.params.method === 'deep_link_preview'
    );
    assert.ok(previewErr, 'Expected private_league_error on deep-link preview failure');
    assert.strictEqual(previewErr.params.reason, 'league_not_found');
    assert.strictEqual(
      previewEvents.filter((e) => e.eventName === 'daily_leaderboard_error').length,
      0,
      'Lobby _loadPeriod must stay deferred while unjoined deep-link modal is open'
    );
    ui.closeDailyLeaderboardModal();
    await new Promise((r) => setTimeout(r, 10));
    const postCloseEvents = trackedEvents.slice(trackedBeforePreview);
    const fetchErr = postCloseEvents.find((e) => e.eventName === 'daily_leaderboard_error');
    assert.ok(String(fetchErr?.params.extra_details || '').includes('scope:'));
  });

  await test('Client: modal.js showLoadFailure emits daily_leaderboard_error on undefined and rejected chunk load', async () => {
    const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const { ctx, document, elMap } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    ctx.location.pathname = '/games/passport_fc.html';
    ctx.location.href = 'https://playmaker.best/games/passport_fc.html';
    ctx.PUZZLE_NUMBER = 100;
    ctx.fetch = () => Promise.resolve({ ok: true, json: async () => ({}) });

    const modalEl = document.createElement('div');
    modalEl.id = 'result-modal';
    modalEl.classList.add('hidden');
    elMap['result-modal'] = modalEl;
    const panel = document.createElement('div');
    panel.className = 'fa-modal-card';
    ['modal-icon', 'modal-title', 'modal-message', 'modal-score', 'modal-streak'].forEach((id) => {
      const child = document.createElement('div');
      child.id = id;
      elMap[id] = child;
      panel.appendChild(child);
    });
    modalEl.appendChild(panel);
    document.body.appendChild(modalEl);

    const lbContainer = document.createElement('div');
    lbContainer.id = 'fa-modal-daily-lb';
    const formEl = document.createElement('form');
    formEl.className = 'fa-modal-lb-form';
    const inputEl = document.createElement('input');
    inputEl.className = 'fa-lb-nick-input';
    inputEl.value = 'ChunkTester';
    const btnEl = document.createElement('button');
    btnEl.textContent = 'Save & Sync';
    const fbEl = document.createElement('p');
    fbEl.id = 'fa-modal-daily-lb-feedback';
    fbEl.className = 'fa-lb-nick-feedback hidden';
    lbContainer.querySelector = (sel) => {
      if (sel === '.fa-modal-lb-form') return formEl;
      if (sel === '.fa-lb-nick-input') return inputEl;
      if (sel === 'button[type="submit"]') return btnEl;
      if (sel === '.fa-lb-nick-feedback') return fbEl;
      return null;
    };
    elMap['fa-modal-daily-lb'] = lbContainer;
    panel.appendChild(lbContainer);

    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };
    vm.runInContext(FOOTY_UI_CODE, ctx, { filename: 'games/footy-ui.js' });
    ctx.FootyConsent.setConsent('granted');

    const modal = new ctx.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    modal.show({
      gameId: 'passport_fc',
      puzzleNum: 100,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 2,
      isRestore: false,
    });

    // Case 1: renderPostGameLeaderboardCard resolves to undefined
    ctx.FootyUI.renderPostGameLeaderboardCard = () => Promise.resolve(undefined);
    const submitListeners = formEl.listeners.get('submit') || [];
    const submitHandler = submitListeners[submitListeners.length - 1];
    assert.ok(submitHandler, 'Expected submit handler attached to post-game leaderboard form');
    submitHandler({ preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 15));

    // Case 2: renderPostGameLeaderboardCard rejects
    ctx.FootyUI.renderPostGameLeaderboardCard = () => Promise.reject(new Error('ChunkLoadError'));
    submitHandler({ preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 15));

    const chunkErrors = trackedEvents.filter(
      (e) => e.eventName === 'daily_leaderboard_error' && e.params.method === 'chunk_load'
    );
    assert.strictEqual(
      chunkErrors.length,
      2,
      'Expected daily_leaderboard_error on both undefined and rejected chunk loads'
    );
    for (const ev of chunkErrors) {
      assert.strictEqual(ev.params.entry_source, 'post_game_modal');
      assert.strictEqual(ev.params.surface, 'post_game_modal');
      assert.strictEqual(ev.params.method, 'chunk_load');
      assert.strictEqual(ev.params.reason, 'chunk_load_failed');
      assert.strictEqual(ev.params.locale, 'en');
    }
  });

  await test('GAS Private Leagues: atomic create & join upsert daily scores under 1 write lock, warm 60s cache, match get snapshot, and handle midnight rollover & snapshot errors safely', () => {
    const sb = createGasSandbox();
    const { ctx, post, get, sheets } = sb;
    const today = new Date().toISOString().slice(0, 10);

    let lockCalls = 0;
    const origAcquire = ctx.acquireSheetWriteLock_;
    ctx.acquireSheetWriteLock_ = (...args) => {
      lockCalls += 1;
      return origAcquire(...args);
    };

    // 1. Atomic create with entries + includeSnapshotPeriod='daily' uses 1 write lock
    const created = post({
      type: 'create_private_league',
      participantId: 'p_atomic_creator',
      nickname: 'AtomicOne',
      leagueName: 'Atomic FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [
        { gameId: 'top_transfers', score: 9, maxScore: 10 },
        { gameId: 'club_connect', score: 1, maxScore: 5, won: true },
      ],
      url: 'https://playmaker.best/',
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(lockCalls, 1, 'create_private_league must acquire write lock exactly once');
    assert.strictEqual(created.upserted, 2);
    assert.ok(created.snapshot, 'Expected inline snapshot on create_private_league');
    assert.strictEqual(created.snapshot.status, 'success');
    assert.strictEqual(created.snapshot.period, 'daily');
    assert.strictEqual(created.snapshot.cached, false);
    assert.strictEqual(created.snapshot.league.code, created.league.code);
    assert.strictEqual(created.snapshot.league.memberCount, 1);
    assert.strictEqual(created.snapshot.entries.length, 1);
    assert.strictEqual(created.snapshot.me.nickname, 'AtomicOne');
    assert.strictEqual(created.snapshot.me.gamesCompleted, 2);
    assert.strictEqual(created.snapshot.me.totalPoints, 190);

    // Subsequent GET hits warmed 60s cache and matches snapshot shape
    const cachedGet = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: created.league.code,
      participantId: 'p_atomic_creator',
    });
    assert.strictEqual(cachedGet.status, 'success');
    assert.strictEqual(cachedGet.cached, true);
    assert.deepStrictEqual(cachedGet.entries, created.snapshot.entries);
    assert.deepStrictEqual(cachedGet.me, created.snapshot.me);
    assert.deepStrictEqual(cachedGet.league, created.snapshot.league);

    // 2. Atomic join with entries + includeSnapshotPeriod='weekly' uses 1 write lock
    lockCalls = 0;
    const joined = post({
      type: 'join_private_league',
      participantId: 'p_atomic_joiner',
      nickname: 'AtomicTwo',
      leagueCode: created.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'weekly',
      entries: [{ gameId: 'top_scorers', score: 8, maxScore: 10 }],
      url: 'https://playmaker.best/',
    });
    assert.strictEqual(joined.status, 'success');
    assert.strictEqual(lockCalls, 1, 'join_private_league must acquire write lock exactly once');
    assert.strictEqual(joined.upserted, 1);
    assert.ok(joined.snapshot, 'Expected inline snapshot on join_private_league');
    assert.strictEqual(joined.snapshot.period, 'weekly');
    assert.strictEqual(joined.snapshot.league.memberCount, 2);
    assert.strictEqual(joined.snapshot.entries.length, 2);
    assert.strictEqual(joined.snapshot.me.nickname, 'AtomicTwo');
    assert.strictEqual(joined.snapshot.me.totalPoints, 80);
    assert.strictEqual(joined.snapshot.me.rank, 2);

    const cachedWeeklyGet = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: created.league.code,
      participantId: 'p_atomic_joiner',
    });
    assert.strictEqual(cachedWeeklyGet.cached, true);
    assert.deepStrictEqual(cachedWeeklyGet.me, joined.snapshot.me);

    // 3. Invalid score entry is rejected BEFORE acquiring write lock
    lockCalls = 0;
    const badScore = post({
      type: 'create_private_league',
      participantId: 'p_atomic_bad',
      nickname: 'BadScore',
      leagueName: 'Reject FC',
      utcDate: today,
      entries: [{ gameId: 'top_transfers', score: 999, maxScore: 10 }],
    });
    assert.strictEqual(badScore.status, 'error');
    assert.strictEqual(lockCalls, 0, 'Invalid entries must be rejected before write lock');

    // 4. Stale utcDate (midnight rollover) does not block league creation and writes 0 stale rows
    lockCalls = 0;
    const rowsBefore = sheets.get('Daily_Leaderboard_Entries')._rows.length;
    const rollover = post({
      type: 'create_private_league',
      participantId: 'p_atomic_rollover',
      nickname: 'Midnight',
      leagueName: 'Midnight FC',
      utcDate: '2020-01-01',
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_transfers', score: 10, maxScore: 10 }],
    });
    assert.strictEqual(rollover.status, 'success');
    assert.strictEqual(lockCalls, 1);
    assert.strictEqual(rollover.upserted, 0);
    assert.strictEqual(sheets.get('Daily_Leaderboard_Entries')._rows.length, rowsBefore);
    assert.ok(rollover.snapshot && rollover.snapshot.me.totalPoints === 0);

    // 5. Snapshot build exception after write lock succeeds does not fail create or join
    const origBuild = ctx.buildPrivateLeagueLeaderboardSnapshot_;
    ctx.buildPrivateLeagueLeaderboardSnapshot_ = () => {
      throw new Error('Simulated snapshot failure');
    };
    const createResilient = post({
      type: 'create_private_league',
      participantId: 'p_atomic_resilient',
      nickname: 'Resilient1',
      leagueName: 'Resilient FC',
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_transfers', score: 7, maxScore: 10 }],
    });
    assert.strictEqual(createResilient.status, 'success');
    assert.strictEqual(createResilient.upserted, 1);
    assert.strictEqual(createResilient.snapshot, undefined);

    const joinResilient = post({
      type: 'join_private_league',
      participantId: 'p_atomic_resilient2',
      nickname: 'Resilient2',
      leagueCode: createResilient.league.code,
      utcDate: today,
      includeSnapshotPeriod: 'daily',
      entries: [{ gameId: 'top_scorers', score: 6, maxScore: 10 }],
    });
    assert.strictEqual(joinResilient.status, 'success');
    assert.strictEqual(joinResilient.upserted, 1);
    assert.strictEqual(joinResilient.snapshot, undefined);
    ctx.buildPrivateLeagueLeaderboardSnapshot_ = origBuild;

    // 6. Older client omitting entries & includeSnapshotPeriod preserves metadata-only response
    const legacy = post({
      type: 'create_private_league',
      participantId: 'p_atomic_legacy',
      nickname: 'LegacyOne',
      leagueName: 'Legacy FC',
    });
    assert.strictEqual(legacy.status, 'success');
    assert.strictEqual(legacy.snapshot, undefined);
    assert.strictEqual(legacy.upserted, undefined);
  });

  await test('Client Private Leagues: create & join complete in 1 POST with 0 follow-up requests when snapshot is returned, and fall back cleanly when omitted', async () => {
    const today = new Date().toISOString().slice(0, 10);

    async function runAtomicClientFlow(mode, { omitSnapshot = false } = {}) {
      const { ctx, document, localStorage } = createMiniDom('en');
      const tracked = [];
      ctx.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') tracked.push({ eventName, params });
      };
      localStorage.setItem('playmaker_cookie_consent', 'granted');
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();

      localStorage.setItem(
        'footy_v2_top_transfers',
        JSON.stringify({
          played: 1,
          won: 1,
          streak: 1,
          maxStreak: 1,
          lastPlayedDate: today,
          lastPuzzleNum: 100,
          history: { 100: { date: today, won: true, outcome: 'win', score: 9, maxScore: 10 } },
        })
      );

      const requests = [];
      const leagueCode = mode === 'create' ? 'ATM001' : 'ATM002';
      const leagueName = mode === 'create' ? 'Atomic Squad' : 'Joined Atomic';

      const fetchImpl = async (url, init) => {
        const method = init && init.method === 'POST' ? 'POST' : 'GET';
        const body = method === 'POST' && init.body ? JSON.parse(init.body) : null;
        requests.push({ method, url: String(url), type: body?.type || null, body });

        if (
          method === 'POST' &&
          (body.type === 'create_private_league' || body.type === 'join_private_league')
        ) {
          const snapshot = {
            status: 'success',
            period: body.includeSnapshotPeriod || 'daily',
            utcDate: today,
            maxPoints: 1200,
            maxGames: 12,
            totalPlayers: 1,
            league: { code: leagueCode, name: leagueName, memberCount: 1 },
            entries: [
              { rank: 1, nickname: body.nickname, gamesCompleted: 1, totalPoints: 90, isMe: true },
            ],
            me: { rank: 1, nickname: body.nickname, gamesCompleted: 1, totalPoints: 90 },
          };
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              nickname: body.nickname,
              league: { code: leagueCode, name: leagueName, memberCount: 1 },
              upserted: Array.isArray(body.entries) ? body.entries.length : 0,
              ...(omitSnapshot ? {} : { snapshot }),
            }),
          };
        }

        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'daily',
            maxGames: 12,
            totalPlayers: 1,
            league: { code: leagueCode, name: leagueName, memberCount: 1 },
            entries: [
              { rank: 1, nickname: 'Alex', gamesCompleted: 1, totalPoints: 90, isMe: true },
            ],
            me: { rank: 1, nickname: 'Alex', gamesCompleted: 1, totalPoints: 90 },
          }),
        };
      };

      const modal = ui.openDailyLeaderboardModal({ lang: 'en', view: 'manage', fetchImpl });
      const preBody = document.createElement('div');
      preBody.id = 'fa-lb-modal-body';
      modal.appendChild(preBody);
      requests.length = 0; // Reset after modal open (manage view makes 0 requests)

      const form = document.createElement('form');
      form.id = mode === 'create' ? 'fa-lb-create-league-form' : 'fa-lb-join-league-form';
      if (mode === 'create') {
        const nameInput = document.createElement('input');
        nameInput.id = 'fa-lb-create-name';
        nameInput.value = leagueName;
        const nickInput = document.createElement('input');
        nickInput.id = 'fa-lb-create-nick';
        nickInput.value = 'Alex';
        form.appendChild(nameInput);
        form.appendChild(nickInput);
      } else {
        const codeInput = document.createElement('input');
        codeInput.id = 'fa-lb-join-code';
        codeInput.value = leagueCode;
        const nickInput = document.createElement('input');
        nickInput.id = 'fa-lb-join-nick';
        nickInput.value = 'Alex';
        form.appendChild(codeInput);
        form.appendChild(nickInput);
      }
      modal.appendChild(form);
      const submitListeners = modal.listeners.get('submit') || [];
      await submitListeners[submitListeners.length - 1]({
        type: 'submit',
        target: form,
        preventDefault: () => {},
      });

      const bodyHtml = document.getElementById('fa-lb-modal-body')?.innerHTML || '';
      return { requests, bodyHtml, tracked };
    }

    // 1. Atomic create: 1 POST, 0 follow-up GETs, 0 submit_daily_leaderboard_score POSTs
    const createRes = await runAtomicClientFlow('create');
    assert.strictEqual(
      createRes.requests.length,
      1,
      'Create with snapshot must issue exactly 1 request'
    );
    assert.strictEqual(createRes.requests[0].method, 'POST');
    assert.strictEqual(createRes.requests[0].type, 'create_private_league');
    assert.strictEqual(createRes.requests[0].body.includeSnapshotPeriod, 'daily');
    assert.strictEqual(createRes.requests[0].body.entries.length, 1);
    assert.ok(createRes.bodyHtml.includes('Alex'));
    assert.ok(createRes.bodyHtml.includes('90'));

    // 2. Atomic join: 1 POST, 0 follow-up GETs, 0 submit_daily_leaderboard_score POSTs
    const joinRes = await runAtomicClientFlow('join');
    assert.strictEqual(
      joinRes.requests.length,
      1,
      'Join with snapshot must issue exactly 1 request'
    );
    assert.strictEqual(joinRes.requests[0].method, 'POST');
    assert.strictEqual(joinRes.requests[0].type, 'join_private_league');
    assert.strictEqual(joinRes.requests[0].body.includeSnapshotPeriod, 'daily');
    assert.strictEqual(joinRes.requests[0].body.entries.length, 1);
    assert.ok(joinRes.bodyHtml.includes('Alex'));
    assert.ok(joinRes.bodyHtml.includes('90'));

    // 3. Fallback when snapshot is omitted after server upserted scores: 1 POST + 1 GET, 0 extra score POSTs
    const createFallback = await runAtomicClientFlow('create', { omitSnapshot: true });
    assert.strictEqual(createFallback.requests.length, 2);
    assert.strictEqual(createFallback.requests[0].type, 'create_private_league');
    assert.strictEqual(createFallback.requests[1].method, 'GET');
    assert.ok(createFallback.bodyHtml.includes('90'));

    const joinFallback = await runAtomicClientFlow('join', { omitSnapshot: true });
    assert.strictEqual(joinFallback.requests.length, 2);
    assert.strictEqual(joinFallback.requests[0].type, 'join_private_league');
    assert.strictEqual(joinFallback.requests[1].method, 'GET');
    assert.ok(joinFallback.bodyHtml.includes('90'));
  });

  await test('Client Private Leagues: unjoined ?league=CODE deep link issues 1 initial GET and defers lobby fetch until dismissal', async () => {
    const today = new Date().toISOString().slice(0, 10);

    // Case A: Dismiss without joining -> 1 GET on open, deferred global GET on close
    {
      const { ctx } = createMiniDom('en');
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(String(url));
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'daily',
            league: String(url).includes('leagueCode=INV001')
              ? { code: 'INV001', name: 'Invite Crew', memberCount: 4 }
              : undefined,
            entries: [],
            totalPlayers: 0,
            me: null,
          }),
        };
      };

      await ui.initLobbyLeaderboard({ lang: 'en', search: '?league=INV001', fetchImpl });
      assert.strictEqual(urls.length, 1, 'Expected only 1 preview GET while invite modal is open');
      assert.ok(urls[0].includes('leagueCode=INV001'));

      ui.closeDailyLeaderboardModal();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(urls.length, 2, 'Expected deferred lobby GET after modal dismissal');
      assert.ok(!urls[1].includes('leagueCode='));
    }

    // Case B: Join from deep link with atomic snapshot -> 1 preview GET + 1 join POST, 0 global GETs even after close
    {
      const { ctx, document } = createMiniDom('en');
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();
      const calls = [];
      const fetchImpl = async (url, init) => {
        const method = init && init.method === 'POST' ? 'POST' : 'GET';
        const body = method === 'POST' && init.body ? JSON.parse(init.body) : null;
        calls.push({ method, url: String(url), type: body?.type || null });
        if (method === 'POST' && body.type === 'join_private_league') {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              nickname: body.nickname,
              league: { code: 'INV002', name: 'Invite Crew 2', memberCount: 5 },
              upserted: 0,
              snapshot: {
                status: 'success',
                period: 'daily',
                utcDate: today,
                maxPoints: 1200,
                maxGames: 12,
                totalPlayers: 5,
                league: { code: 'INV002', name: 'Invite Crew 2', memberCount: 5 },
                entries: [
                  {
                    rank: 1,
                    nickname: body.nickname,
                    gamesCompleted: 0,
                    totalPoints: 0,
                    isMe: true,
                  },
                ],
                me: { rank: 1, nickname: body.nickname, gamesCompleted: 0, totalPoints: 0 },
              },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'daily',
            league: { code: 'INV002', name: 'Invite Crew 2', memberCount: 4 },
            entries: [],
            me: null,
          }),
        };
      };

      await ui.initLobbyLeaderboard({ lang: 'en', search: '?league=INV002', fetchImpl });
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].method, 'GET');

      const modal = document.getElementById('fa-daily-leaderboard-modal');
      const form = document.createElement('form');
      form.id = 'fa-lb-deeplink-join-form';
      const nickInput = document.createElement('input');
      nickInput.id = 'fa-lb-deeplink-nick';
      nickInput.value = 'DeepJoiner';
      form.appendChild(nickInput);
      modal.appendChild(form);
      const submitListeners = modal.listeners.get('submit') || [];
      await submitListeners[submitListeners.length - 1]({
        type: 'submit',
        target: form,
        preventDefault: () => {},
      });

      ui.closeDailyLeaderboardModal();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(calls.length, 2, 'Expected 1 preview GET + 1 atomic join POST total');
      assert.strictEqual(calls[1].type, 'join_private_league');
    }
  });

  await test('Benchmark: private league create & join round-trip count drops from 3 requests (2 sequential + 1 score POST) to 1 request', async () => {
    const today = new Date().toISOString().slice(0, 10);

    async function measureRoundTrips(mode, atomicBackend) {
      const { ctx, document, localStorage } = createMiniDom('en');
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();
      localStorage.setItem(
        'footy_v2_top_transfers',
        JSON.stringify({
          played: 1,
          won: 1,
          streak: 1,
          maxStreak: 1,
          lastPlayedDate: today,
          lastPuzzleNum: 100,
          history: { 100: { date: today, won: true, outcome: 'win', score: 10, maxScore: 10 } },
        })
      );

      let requestCount = 0;
      const code = mode === 'create' ? 'BNCH01' : 'BNCH02';
      const fetchImpl = async (_url, init) => {
        requestCount += 1;
        const body = init?.method === 'POST' && init.body ? JSON.parse(init.body) : null;
        if (
          body &&
          (body.type === 'create_private_league' || body.type === 'join_private_league')
        ) {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              nickname: body.nickname,
              league: { code, name: 'Bench FC', memberCount: 1 },
              ...(atomicBackend
                ? {
                    upserted: body.entries.length,
                    snapshot: {
                      status: 'success',
                      period: 'daily',
                      utcDate: today,
                      maxPoints: 1200,
                      maxGames: 12,
                      totalPlayers: 1,
                      league: { code, name: 'Bench FC', memberCount: 1 },
                      entries: [
                        {
                          rank: 1,
                          nickname: body.nickname,
                          gamesCompleted: 1,
                          totalPoints: 100,
                          isMe: true,
                        },
                      ],
                      me: { rank: 1, nickname: body.nickname, gamesCompleted: 1, totalPoints: 100 },
                    },
                  }
                : {}),
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            status: 'success',
            period: 'daily',
            league: { code, name: 'Bench FC', memberCount: 1 },
            entries: [
              { rank: 1, nickname: 'BenchUser', gamesCompleted: 1, totalPoints: 100, isMe: true },
            ],
            me: { rank: 1, nickname: 'BenchUser', gamesCompleted: 1, totalPoints: 100 },
          }),
        };
      };

      const modal = ui.openDailyLeaderboardModal({ lang: 'en', view: 'manage', fetchImpl });
      requestCount = 0;

      const form = document.createElement('form');
      form.id = mode === 'create' ? 'fa-lb-create-league-form' : 'fa-lb-join-league-form';
      const firstInput = document.createElement('input');
      firstInput.id = mode === 'create' ? 'fa-lb-create-name' : 'fa-lb-join-code';
      firstInput.value = mode === 'create' ? 'Bench FC' : code;
      const nickInput = document.createElement('input');
      nickInput.id = mode === 'create' ? 'fa-lb-create-nick' : 'fa-lb-join-nick';
      nickInput.value = 'BenchUser';
      form.appendChild(firstInput);
      form.appendChild(nickInput);
      modal.appendChild(form);

      const submitListeners = modal.listeners.get('submit') || [];
      await submitListeners[submitListeners.length - 1]({
        type: 'submit',
        target: form,
        preventDefault: () => {},
      });
      return requestCount;
    }

    const legacyCreateRtts = await measureRoundTrips('create', false);
    const atomicCreateRtts = await measureRoundTrips('create', true);
    const legacyJoinRtts = await measureRoundTrips('join', false);
    const atomicJoinRtts = await measureRoundTrips('join', true);

    assert.strictEqual(legacyCreateRtts, 3, 'Legacy create waterfall baseline is 3 requests');
    assert.strictEqual(atomicCreateRtts, 1, 'Atomic create must complete in 1 request');
    assert.strictEqual(legacyJoinRtts, 3, 'Legacy join waterfall baseline is 3 requests');
    assert.strictEqual(atomicJoinRtts, 1, 'Atomic join must complete in 1 request');
  });

  await test('GAS Private Leagues Sheets v4: warm cache miss uses 1 batchGet and 0 SpreadsheetApp calls, with clean fallback on cold start or v4 error', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { ctx, post, get, cacheStore, rpcCounts, v4Calls, v4Faults } = sb;
    const todayUtc = new Date().toISOString().slice(0, 10);

    // Seed spreadsheet ID & sheets via initial cold create + score submit
    const created = post({
      type: 'create_private_league',
      participantId: 'p_v4_owner',
      nickname: 'Owner',
      leagueName: 'BatchGet FC',
    });
    assert.strictEqual(created.status, 'success');
    const code = created.league.code;

    post({
      type: 'join_private_league',
      participantId: 'p_v4_mate',
      nickname: 'Mate',
      leagueCode: code,
    });
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_v4_owner',
      nickname: 'Owner',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 9, maxScore: 10 }],
    });

    // Verify all 3 sheet-init cache keys are warm
    assert.strictEqual(cacheStore.get('sheet_init_v1_private_leagues'), 'true');
    assert.strictEqual(cacheStore.get('sheet_init_v1_private_league_members'), 'true');
    assert.strictEqual(cacheStore.get('sheet_init_v1_daily_leaderboard'), 'true');

    // Clear only the league snapshot cache to force a warm cache miss
    cacheStore.delete(`priv_league_v1_${code}_daily_${todayUtc}`);
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4Get = 0;
    rpcCounts.cachePutAll = 0;
    v4Calls.length = 0;

    const res = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_v4_owner',
    });
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.cached, false);
    assert.strictEqual(res.league.code, code);
    assert.strictEqual(res.entries.length, 2);
    assert.strictEqual(res.entries[0].nickname, 'Owner');
    assert.strictEqual(res.entries[0].totalPoints, 90);
    assert.strictEqual(
      rpcCounts.v4BatchGet,
      1,
      'Warm private league cache miss must execute exactly 1 Sheets.Spreadsheets.Values.batchGet call'
    );
    assert.strictEqual(
      rpcCounts.getActiveSpreadsheet,
      0,
      'Warm private league cache miss must execute 0 SpreadsheetApp.getActiveSpreadsheet calls'
    );
    assert.strictEqual(rpcCounts.v4Get, 0, 'Warm cache miss must not issue sequential Values.get');
    assert.deepStrictEqual(v4Calls[0].ranges, [
      "'Private_Leagues'!A2:E",
      "'Private_League_Members'!A2:E",
      "'Daily_Leaderboard_Entries'!A2:H",
    ]);
    assert.ok(
      rpcCounts.cachePutAll >= 1,
      'Caching private league snapshot must populate per-participant membership keys via putAll'
    );
    assert.deepStrictEqual(JSON.parse(cacheStore.get('priv_league_v1_member_p_v4_owner')), [code]);
    assert.deepStrictEqual(JSON.parse(cacheStore.get('priv_league_v1_member_p_v4_mate')), [code]);

    // Fault injection: batchGet throws -> falls back cleanly to SpreadsheetApp and clears init keys
    cacheStore.delete(`priv_league_v1_${code}_daily_${todayUtc}`);
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    v4Faults.batchGet = new Error('Simulated v4 outage');

    const fallbackRes = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_v4_owner',
    });
    assert.strictEqual(fallbackRes.status, 'success');
    assert.strictEqual(fallbackRes.entries[0].totalPoints, 90);
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(
      rpcCounts.getActiveSpreadsheet,
      1,
      'Sheets v4 error must fall back to SpreadsheetApp'
    );
    v4Faults.batchGet = null;

    // Cold init cache -> falls back cleanly to SpreadsheetApp without calling batchGet
    cacheStore.delete(`priv_league_v1_${code}_daily_${todayUtc}`);
    cacheStore.delete('sheet_init_v1_private_leagues');
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    const coldRes = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_v4_owner',
    });
    assert.strictEqual(coldRes.status, 'success');
    assert.strictEqual(rpcCounts.v4BatchGet, 0);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 1);
    assert.strictEqual(
      ctx.safeCacheGetJson_('sheet_init_v1_private_leagues'),
      true,
      'Fallback read must re-warm sheet init cache key'
    );
  });

  await test('GAS Private Leagues: global score submit runs 0 Private_League_Members reads for zero-league and cached active-league players while invalidating active league caches', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { post, get, cacheStore, sheetReadCounts, v4Calls } = sb;
    const todayUtc = new Date().toISOString().slice(0, 10);

    // Create 2 leagues for p_active_member so multi-league membership is verified too
    const l1 = post({
      type: 'create_private_league',
      participantId: 'p_active_member',
      nickname: 'ActiveOne',
      leagueName: 'League Alpha',
    });
    const l2 = post({
      type: 'create_private_league',
      participantId: 'p_active_member',
      nickname: 'ActiveOne',
      leagueName: 'League Beta',
    });
    const code1 = l1.league.code;
    const code2 = l2.league.code;

    // Warm Daily_Leaderboard_Entries sheet
    post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_active_member',
      nickname: 'ActiveOne',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 6, maxScore: 10 }],
    });

    // View both private leagues to cache snapshots & populate per-participant membership cache
    const view1 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_active_member',
    });
    const view2 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code2,
      participantId: 'p_active_member',
    });
    assert.strictEqual(view1.status, 'success');
    assert.strictEqual(view2.status, 'success');
    assert.ok(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`));
    assert.ok(cacheStore.has(`priv_league_v1_${code2}_daily_${todayUtc}`));

    // 1. Player in ZERO leagues submits a global score -> 0 Private_League_Members reads
    sheetReadCounts.clear();
    v4Calls.length = 0;
    const zeroSub = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_zero_leagues',
      nickname: 'SoloPlayer',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10 }],
    });
    assert.strictEqual(zeroSub.status, 'success');
    const zeroMemberV4Reads = v4Calls.filter(
      (c) =>
        (c.method === 'get' && String(c.range).includes('Private_League_Members')) ||
        (c.method === 'batchGet' &&
          (c.ranges || []).some((r) => String(r).includes('Private_League_Members')))
    );
    assert.strictEqual(
      zeroMemberV4Reads.length,
      0,
      'Zero-league submit must run 0 Sheets v4 reads on Private_League_Members'
    );
    assert.strictEqual(
      sheetReadCounts.get('Private_League_Members') || 0,
      0,
      'Zero-league submit must run 0 SpreadsheetApp reads on Private_League_Members'
    );
    // Unrelated league caches must remain untouched
    assert.ok(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`));
    assert.ok(cacheStore.has(`priv_league_v1_${code2}_daily_${todayUtc}`));

    // 2. Player in CACHED ACTIVE leagues submits a global score -> 0 Private_League_Members reads,
    //    AND both active league caches are invalidated!
    sheetReadCounts.clear();
    v4Calls.length = 0;
    const activeSub = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_active_member',
      nickname: 'ActiveOne',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_scorers', score: 10, maxScore: 10 }],
    });
    assert.strictEqual(activeSub.status, 'success');
    const activeMemberV4Reads = v4Calls.filter(
      (c) =>
        (c.method === 'get' && String(c.range).includes('Private_League_Members')) ||
        (c.method === 'batchGet' &&
          (c.ranges || []).some((r) => String(r).includes('Private_League_Members')))
    );
    assert.strictEqual(
      activeMemberV4Reads.length,
      0,
      'Active-member submit must run 0 Sheets v4 reads on Private_League_Members'
    );
    assert.strictEqual(
      sheetReadCounts.get('Private_League_Members') || 0,
      0,
      'Active-member submit must run 0 SpreadsheetApp reads on Private_League_Members'
    );
    assert.strictEqual(
      cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`),
      false,
      'Expected League Alpha daily cache to be invalidated'
    );
    assert.strictEqual(
      cacheStore.has(`priv_league_v1_${code2}_daily_${todayUtc}`),
      false,
      'Expected League Beta daily cache to be invalidated'
    );
  });

  await test('GAS Private Leagues Sheets v4: create, join, and leave use 1 batchGet + 1 batched write on warm paths and fall back cleanly on v4 error or cold start', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { post, cacheStore, sheets, rpcCounts, v4Faults } = sb;

    // Cold create warms spreadsheet ID and sheet-init cache keys
    const coldCreate = post({
      type: 'create_private_league',
      participantId: 'p_warm_owner',
      nickname: 'WarmOwner',
      leagueName: 'Cold Seed FC',
    });
    assert.strictEqual(coldCreate.status, 'success');

    // Warm create -> 1 batchGet + 2 append + 0 batchUpdate + 0 SpreadsheetApp
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4BatchUpdate = 0;
    rpcCounts.v4Append = 0;
    const warmCreate = post({
      type: 'create_private_league',
      participantId: 'p_warm_owner',
      nickname: 'WarmOwner',
      leagueName: 'Warm V4 FC',
    });
    assert.strictEqual(warmCreate.status, 'success');
    const code = warmCreate.league.code;
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(rpcCounts.v4Append, 2);
    assert.strictEqual(rpcCounts.v4BatchUpdate, 0);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 0);
    assert.ok(
      JSON.parse(cacheStore.get('priv_league_v1_member_p_warm_owner')).includes(code),
      'Create must update participant membership cache'
    );

    // Warm new-member join -> 1 batchGet + 1 append + 1 batchUpdate (last_active_at) + 0 SpreadsheetApp
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4BatchUpdate = 0;
    rpcCounts.v4Append = 0;
    const warmJoin = post({
      type: 'join_private_league',
      participantId: 'p_warm_joiner',
      nickname: 'Joiner',
      leagueCode: code,
    });
    assert.strictEqual(warmJoin.status, 'success');
    assert.strictEqual(warmJoin.alreadyMember, false);
    assert.strictEqual(warmJoin.league.memberCount, 2);
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(rpcCounts.v4Append, 1);
    assert.strictEqual(rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 0);
    assert.deepStrictEqual(JSON.parse(cacheStore.get('priv_league_v1_member_p_warm_joiner')), [
      code,
    ]);

    // Warm leave -> 1 batchGet + 1 batchUpdate + 0 append + 0 SpreadsheetApp
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4BatchUpdate = 0;
    rpcCounts.v4Append = 0;
    const warmLeave = post({
      type: 'leave_private_league',
      participantId: 'p_warm_joiner',
      leagueCode: code,
    });
    assert.strictEqual(warmLeave.status, 'success');
    assert.strictEqual(warmLeave.wasMember, true);
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(rpcCounts.v4Append, 0);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 0);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('priv_league_v1_member_p_warm_joiner')),
      [],
      'Leave must remove league from participant membership cache'
    );

    // Warm rejoin (reactivating left member) -> 1 batchGet + 1 in-place batchUpdate + 0 append + 0 SpreadsheetApp
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4BatchUpdate = 0;
    rpcCounts.v4Append = 0;
    const warmRejoin = post({
      type: 'join_private_league',
      participantId: 'p_warm_joiner',
      nickname: 'JoinerRejoined',
      leagueCode: code,
    });
    assert.strictEqual(warmRejoin.status, 'success');
    assert.strictEqual(warmRejoin.alreadyMember, false);
    assert.strictEqual(warmRejoin.league.memberCount, 2);
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(rpcCounts.v4Append, 0);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 0);

    // Leave again so we can test fallback on v4 batchUpdate error during rejoin
    const leaveBeforeFallback = post({
      type: 'leave_private_league',
      participantId: 'p_warm_joiner',
      leagueCode: code,
    });
    assert.strictEqual(leaveBeforeFallback.status, 'success');

    // Fallback on v4 batchUpdate error during rejoin
    rpcCounts.getActiveSpreadsheet = 0;
    rpcCounts.v4BatchGet = 0;
    rpcCounts.v4BatchUpdate = 0;
    rpcCounts.v4Append = 0;
    v4Faults.batchUpdate = new Error('Simulated v4 write failure');
    const fallbackRejoin = post({
      type: 'join_private_league',
      participantId: 'p_warm_joiner',
      nickname: 'JoinerBack',
      leagueCode: code,
    });
    assert.strictEqual(fallbackRejoin.status, 'success');
    assert.strictEqual(fallbackRejoin.league.memberCount, 2);
    assert.strictEqual(rpcCounts.v4BatchGet, 1);
    assert.strictEqual(rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(rpcCounts.v4Append, 0);
    assert.strictEqual(
      rpcCounts.getActiveSpreadsheet,
      1,
      'v4 batchUpdate failure must fall back cleanly to SpreadsheetApp'
    );
    const memberRow = sheets
      .get('Private_League_Members')
      ._rows.find((r) => r[0] === code && r[1] === 'p_warm_joiner');
    assert.strictEqual(memberRow[4], 'active');
    v4Faults.batchUpdate = null;

    // Fallback on v4 batchGet error during leave
    rpcCounts.getActiveSpreadsheet = 0;
    v4Faults.batchGet = new Error('Simulated v4 read failure');
    const fallbackLeave = post({
      type: 'leave_private_league',
      participantId: 'p_warm_joiner',
      leagueCode: code,
    });
    assert.strictEqual(fallbackLeave.status, 'success');
    assert.strictEqual(fallbackLeave.wasMember, true);
    assert.strictEqual(rpcCounts.getActiveSpreadsheet, 1);
    v4Faults.batchGet = null;

    // Warm create with append-only (batchUpdate disabled) uses Sheets v4 append
    const sbAppend = createGasSandbox({
      enableSheetsV4: true,
      disableV4Methods: ['batchUpdate'],
    });
    sbAppend.post({
      type: 'create_private_league',
      participantId: 'p_append_owner',
      nickname: 'Appender',
      leagueName: 'Seed League',
    });
    sbAppend.rpcCounts.getActiveSpreadsheet = 0;
    sbAppend.rpcCounts.v4BatchGet = 0;
    sbAppend.rpcCounts.v4Append = 0;
    const appendCreate = sbAppend.post({
      type: 'create_private_league',
      participantId: 'p_append_owner',
      nickname: 'Appender',
      leagueName: 'Append League',
    });
    assert.strictEqual(appendCreate.status, 'success');
    assert.strictEqual(sbAppend.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(sbAppend.rpcCounts.v4Append, 2);
    assert.strictEqual(sbAppend.rpcCounts.getActiveSpreadsheet, 0);
  });

  await test('GAS Private Leagues Sheets v4 append: stays on v4 past 1,000-row grid limit and avoids duplicate rows on partial failures', () => {
    // 1. 999 existing Private_League_Members rows with a 1,000-row sheet grid limit
    const gridSb = createGasSandbox({ enableSheetsV4: true, maxGridRows: 1000 });
    const seedCreate = gridSb.post({
      type: 'create_private_league',
      participantId: 'p_grid_seed',
      nickname: 'GridSeed',
      leagueName: 'Grid Seed FC',
    });
    assert.strictEqual(seedCreate.status, 'success');

    const membersSheet = gridSb.sheets.get('Private_League_Members');
    // Header row (1) + 1 seeded member row = 2 rows; pad with 998 'left' rows to hit 1,000 total rows (999 data rows)
    const fillerJoinedAt = '2026-01-01T00:00:00.000Z';
    for (let i = 0; i < 998; i++) {
      membersSheet._rows.push(['OLD999', `p_left_${i}`, `LeftPlayer${i}`, fillerJoinedAt, 'left']);
    }
    assert.strictEqual(membersSheet._rows.length, 1000);

    // Warm create past row 1,000 stays on Sheets v4 append (0 SpreadsheetApp, caches intact)
    gridSb.rpcCounts.getActiveSpreadsheet = 0;
    gridSb.rpcCounts.v4BatchGet = 0;
    gridSb.rpcCounts.v4Append = 0;
    gridSb.rpcCounts.v4BatchUpdate = 0;
    gridSb.v4Calls.length = 0;
    const gridCreate = gridSb.post({
      type: 'create_private_league',
      participantId: 'p_grid_creator',
      nickname: 'GridCreator',
      leagueName: 'Row 1001 FC',
    });
    assert.strictEqual(gridCreate.status, 'success');
    const gridCode = gridCreate.league.code;
    assert.strictEqual(gridSb.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(gridSb.rpcCounts.v4Append, 2);
    assert.strictEqual(gridSb.rpcCounts.v4BatchUpdate, 0);
    assert.strictEqual(gridSb.rpcCounts.getActiveSpreadsheet, 0);
    assert.strictEqual(membersSheet._rows.length, 1001);
    const createAppends = gridSb.v4Calls.filter((c) => c.method === 'append');
    assert.strictEqual(createAppends.length, 2);
    assert.strictEqual(createAppends[0].range, "'Private_Leagues'!A1");
    assert.deepStrictEqual(createAppends[0].optionalArgs, {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });
    assert.strictEqual(createAppends[1].range, "'Private_League_Members'!A1");
    assert.deepStrictEqual(createAppends[1].optionalArgs, {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });
    assert.ok(gridSb.cacheStore.has('sheet_init_v1_private_leagues'));
    assert.ok(gridSb.cacheStore.has('sheet_headers_v1_private_leagues'));
    assert.ok(gridSb.cacheStore.has('sheet_init_v1_private_league_members'));
    assert.ok(gridSb.cacheStore.has('sheet_headers_v1_private_league_members'));

    // Warm new-member join past row 1,000 stays on Sheets v4 append + last_active_at batchUpdate
    gridSb.rpcCounts.getActiveSpreadsheet = 0;
    gridSb.rpcCounts.v4BatchGet = 0;
    gridSb.rpcCounts.v4Append = 0;
    gridSb.rpcCounts.v4BatchUpdate = 0;
    gridSb.v4Calls.length = 0;
    const gridJoin = gridSb.post({
      type: 'join_private_league',
      participantId: 'p_grid_joiner',
      nickname: 'GridJoiner',
      leagueCode: gridCode,
    });
    assert.strictEqual(gridJoin.status, 'success');
    assert.strictEqual(gridJoin.league.memberCount, 2);
    assert.strictEqual(gridSb.rpcCounts.v4BatchGet, 1);
    assert.strictEqual(gridSb.rpcCounts.v4Append, 1);
    assert.strictEqual(gridSb.rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(gridSb.rpcCounts.getActiveSpreadsheet, 0);
    assert.strictEqual(membersSheet._rows.length, 1002);
    const joinAppends = gridSb.v4Calls.filter((c) => c.method === 'append');
    assert.strictEqual(joinAppends.length, 1);
    assert.strictEqual(joinAppends[0].range, "'Private_League_Members'!A1");
    assert.deepStrictEqual(joinAppends[0].optionalArgs, {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });
    assert.ok(gridSb.cacheStore.has('sheet_init_v1_private_leagues'));
    assert.ok(gridSb.cacheStore.has('sheet_headers_v1_private_leagues'));
    assert.ok(gridSb.cacheStore.has('sheet_init_v1_private_league_members'));
    assert.ok(gridSb.cacheStore.has('sheet_headers_v1_private_league_members'));

    // 2. Partial failure after the first append in handleCreatePrivateLeague_
    const partialCreateSb = createGasSandbox({ enableSheetsV4: true });
    assert.strictEqual(
      partialCreateSb.post({
        type: 'create_private_league',
        participantId: 'p_partial_seed',
        nickname: 'PartialSeed',
        leagueName: 'Seed Partial FC',
      }).status,
      'success'
    );
    partialCreateSb.rpcCounts.getActiveSpreadsheet = 0;
    partialCreateSb.rpcCounts.v4Append = 0;
    partialCreateSb.removedCacheKeys.length = 0;
    partialCreateSb.v4Faults.append = (range) =>
      String(range).includes('Private_League_Members')
        ? new Error('Simulated member append failure')
        : null;
    const partialCreate = partialCreateSb.post({
      type: 'create_private_league',
      participantId: 'p_partial_owner',
      nickname: 'PartialOwner',
      leagueName: 'No Dup League FC',
    });
    partialCreateSb.v4Faults.append = null;
    assert.strictEqual(partialCreate.status, 'success');
    const partialCode = partialCreate.league.code;
    assert.strictEqual(partialCreateSb.rpcCounts.v4Append, 2);
    assert.strictEqual(partialCreateSb.rpcCounts.getActiveSpreadsheet, 1);
    const matchingLeagueRows = partialCreateSb.sheets
      .get('Private_Leagues')
      ._rows.slice(1)
      .filter((r) => r[0] === partialCode);
    const matchingMemberRows = partialCreateSb.sheets
      .get('Private_League_Members')
      ._rows.slice(1)
      .filter((r) => r[0] === partialCode);
    assert.strictEqual(
      matchingLeagueRows.length,
      1,
      'Partial failure on second append must not write a duplicate Private_Leagues row'
    );
    assert.strictEqual(
      matchingMemberRows.length,
      1,
      'Fallback must write the missing Private_League_Members row'
    );
    assert.ok(
      !partialCreateSb.removedCacheKeys.includes('sheet_init_v1_private_leagues'),
      'Private_Leagues init cache must not be invalidated when only member append fails'
    );
    assert.ok(
      !partialCreateSb.removedCacheKeys.includes('sheet_headers_v1_private_leagues'),
      'Private_Leagues headers cache must not be invalidated when only member append fails'
    );
    assert.ok(
      partialCreateSb.removedCacheKeys.includes('sheet_init_v1_private_league_members'),
      'Private_League_Members init cache must be invalidated on member append error'
    );
    assert.ok(
      partialCreateSb.removedCacheKeys.includes('sheet_headers_v1_private_league_members'),
      'Private_League_Members headers cache must be invalidated on member append error'
    );

    // 3. Partial failure after the member append in handleJoinPrivateLeague_
    const partialJoinSb = createGasSandbox({ enableSheetsV4: true });
    const joinTarget = partialJoinSb.post({
      type: 'create_private_league',
      participantId: 'p_join_owner',
      nickname: 'JoinOwner',
      leagueName: 'Partial Join FC',
    });
    assert.strictEqual(joinTarget.status, 'success');
    const joinTargetCode = joinTarget.league.code;
    const leaguesSheet = partialJoinSb.sheets.get('Private_Leagues');
    const targetLeagueRow = leaguesSheet._rows.find((r) => r[0] === joinTargetCode);
    targetLeagueRow[4] = '2026-01-01T00:00:00.000Z';

    partialJoinSb.rpcCounts.getActiveSpreadsheet = 0;
    partialJoinSb.rpcCounts.v4Append = 0;
    partialJoinSb.rpcCounts.v4BatchUpdate = 0;
    partialJoinSb.removedCacheKeys.length = 0;
    partialJoinSb.v4Faults.batchUpdate = new Error('Simulated last_active_at batchUpdate failure');
    const partialJoin = partialJoinSb.post({
      type: 'join_private_league',
      participantId: 'p_partial_joiner',
      nickname: 'PartialJoiner',
      leagueCode: joinTargetCode,
    });
    partialJoinSb.v4Faults.batchUpdate = null;
    assert.strictEqual(partialJoin.status, 'success');
    assert.strictEqual(partialJoin.league.memberCount, 2);
    assert.strictEqual(partialJoinSb.rpcCounts.v4Append, 1);
    assert.strictEqual(partialJoinSb.rpcCounts.v4BatchUpdate, 1);
    assert.strictEqual(partialJoinSb.rpcCounts.getActiveSpreadsheet, 1);
    const joinerRows = partialJoinSb.sheets
      .get('Private_League_Members')
      ._rows.slice(1)
      .filter((r) => r[0] === joinTargetCode && r[1] === 'p_partial_joiner');
    assert.strictEqual(
      joinerRows.length,
      1,
      'Partial failure on last_active_at batchUpdate must not insert a duplicate member row'
    );
    assert.notStrictEqual(
      targetLeagueRow[4],
      '2026-01-01T00:00:00.000Z',
      'Fallback must still update Private_Leagues.last_active_at'
    );
    assert.ok(
      !partialJoinSb.removedCacheKeys.includes('sheet_init_v1_private_league_members'),
      'Private_League_Members init cache must not be invalidated when only league activity update fails'
    );
    assert.ok(
      !partialJoinSb.removedCacheKeys.includes('sheet_headers_v1_private_league_members'),
      'Private_League_Members headers cache must not be invalidated when only league activity update fails'
    );
    assert.ok(
      partialJoinSb.removedCacheKeys.includes('sheet_init_v1_private_leagues'),
      'Private_Leagues init cache must be invalidated on league activity batchUpdate error'
    );
    assert.ok(
      partialJoinSb.removedCacheKeys.includes('sheet_headers_v1_private_leagues'),
      'Private_Leagues headers cache must be invalidated on league activity batchUpdate error'
    );
  });

  await test('GAS Private Leagues RPC-count regression: batched v4 RPC counts stay strictly below sequential SpreadsheetApp baseline', () => {
    const todayUtc = new Date().toISOString().slice(0, 10);

    // 1. Baseline (SpreadsheetApp only, Sheets v4 disabled): count sequential RPCs on cache miss
    const baselineSb = createGasSandbox({ enableSheetsV4: false });
    const baseCreated = baselineSb.post({
      type: 'create_private_league',
      participantId: 'p_bench_01',
      nickname: 'BenchOne',
      leagueName: 'Baseline FC',
    });
    baselineSb.post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_bench_01',
      nickname: 'BenchOne',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10 }],
    });
    baselineSb.rpcCounts.getActiveSpreadsheet = 0;
    baselineSb.sheetReadCounts.clear();
    baselineSb.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: baseCreated.league.code,
      participantId: 'p_bench_01',
    });
    const baselineMissRpcs =
      baselineSb.rpcCounts.getActiveSpreadsheet +
      (baselineSb.sheetReadCounts.get('Private_Leagues') || 0) +
      (baselineSb.sheetReadCounts.get('Private_League_Members') || 0) +
      (baselineSb.sheetReadCounts.get('Daily_Leaderboard_Entries') || 0);
    assert.ok(
      baselineMissRpcs >= 4,
      `Expected baseline sequential cache miss to require >= 4 RPCs, got ${baselineMissRpcs}`
    );

    // 2. Post-fix warm Sheets v4 path: strictly 1 batchGet RPC and 0 SpreadsheetApp calls
    const v4Sb = createGasSandbox({ enableSheetsV4: true });
    const v4Created = v4Sb.post({
      type: 'create_private_league',
      participantId: 'p_bench_01',
      nickname: 'BenchOne',
      leagueName: 'Batched FC',
    });
    v4Sb.post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_bench_01',
      nickname: 'BenchOne',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10 }],
    });
    v4Sb.cacheStore.delete(`priv_league_v1_${v4Created.league.code}_daily_${todayUtc}`);
    v4Sb.rpcCounts.getActiveSpreadsheet = 0;
    v4Sb.rpcCounts.v4BatchGet = 0;
    v4Sb.rpcCounts.v4Get = 0;
    v4Sb.sheetReadCounts.clear();

    const v4MissRes = v4Sb.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: v4Created.league.code,
      participantId: 'p_bench_01',
    });
    assert.strictEqual(v4MissRes.status, 'success');
    const postFixMissRpcs =
      v4Sb.rpcCounts.getActiveSpreadsheet +
      v4Sb.rpcCounts.v4BatchGet +
      v4Sb.rpcCounts.v4Get +
      (v4Sb.sheetReadCounts.get('Private_Leagues') || 0) +
      (v4Sb.sheetReadCounts.get('Private_League_Members') || 0) +
      (v4Sb.sheetReadCounts.get('Daily_Leaderboard_Entries') || 0);
    assert.strictEqual(postFixMissRpcs, 1, 'Warm cache miss must execute exactly 1 total RPC');
    assert.ok(
      postFixMissRpcs < baselineMissRpcs,
      `Post-fix RPC count (${postFixMissRpcs}) must be strictly lower than baseline (${baselineMissRpcs})`
    );

    // 3. Static regression guard: invalidatePrivateLeagueCachesForParticipant_ must not scan Sheets
    assert.ok(
      !GAS_CODE.includes('PRIVATE_LEAGUE_CACHE_ACTIVE_KEY'),
      'Global PRIVATE_LEAGUE_CACHE_ACTIVE_KEY flag must remain removed'
    );
    const invalidateFnMatch = GAS_CODE.match(
      /function invalidatePrivateLeagueCachesForParticipant_\([\s\S]*?\n\}/
    );
    assert.ok(invalidateFnMatch, 'Expected invalidatePrivateLeagueCachesForParticipant_ in GAS');
    assert.ok(
      !invalidateFnMatch[0].includes('Sheets.Spreadsheets.Values.get') &&
        !invalidateFnMatch[0].includes('getActiveSpreadsheet'),
      'invalidatePrivateLeagueCachesForParticipant_ must not revert to full-sheet Scans'
    );
  });

  await test('Client: modal chrome synchronizes .hidden class, native hidden attribute, and lazy CSS rules', async () => {
    const lbCss = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'css', 'leaderboard.css'),
      'utf8'
    );
    assert.ok(
      /\.fa-lb-modal-panel\s+\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/.test(lbCss),
      'leaderboard.css must declare .fa-lb-modal-panel [hidden] { display: none !important; }'
    );
    assert.ok(
      /\.fa-lb-modal-toolbar\.hidden\s*\{\s*display:\s*none;\s*\}/.test(lbCss),
      'leaderboard.css must declare .fa-lb-modal-toolbar.hidden { display: none; }'
    );
    assert.ok(
      /\.fa-lb-nick-form\.hidden\s*\{\s*display:\s*none;\s*\}/.test(lbCss),
      'leaderboard.css must declare .fa-lb-nick-form.hidden { display: none; }'
    );

    const { ctx, localStorage } = createMiniDom('en');
    localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([
        { code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-01-01T00:00:00Z' },
      ])
    );
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const doc = ctx.document;
    const toolbarEl = doc.createElement('div');
    toolbarEl.id = 'fa-lb-modal-toolbar';
    const inviteBarEl = doc.createElement('div');
    inviteBarEl.id = 'fa-lb-invite-bar';
    const nickFormEl = doc.createElement('form');
    nickFormEl.id = 'fa-lb-nickname-form';
    const footerEl = doc.createElement('div');
    footerEl.id = 'fa-lb-modal-footer';
    const bodyEl = doc.createElement('div');
    bodyEl.id = 'fa-lb-modal-body';
    for (const child of [toolbarEl, inviteBarEl, nickFormEl, bodyEl, footerEl]) {
      doc.body.appendChild(child);
    }

    const mockFetch = async (url) => {
      const isPrivate = String(url).includes('leagueCode=K7P9M2');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          period: 'daily',
          maxGames: 12,
          totalPlayers: 2,
          league: isPrivate ? { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 2 } : null,
          entries: [
            { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 10, totalPoints: 900, isMe: true },
          ],
          me: { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 10, totalPoints: 900 },
        }),
      };
    };

    const assertSyncedHidden = (el, expected, label) => {
      assert.strictEqual(el.classList.contains('hidden'), expected, `${label}: .hidden mismatch`);
      assert.strictEqual(Boolean(el.hidden), expected, `${label}: .hidden prop mismatch`);
      assert.strictEqual(el.hasAttribute('hidden'), expected, `${label}: hidden attr mismatch`);
    };

    // 1. Global standings
    const createdModal = ui.openDailyLeaderboardModal({
      scope: 'global',
      lang: 'en',
      fetchImpl: mockFetch,
    });
    assert.ok(
      createdModal.innerHTML.includes(
        'id="fa-lb-invite-bar" class="fa-lb-invite-bar hidden" hidden'
      ),
      '_ensureFullModalEl must set native hidden attribute on #fa-lb-invite-bar'
    );
    assert.ok(
      createdModal.innerHTML.includes(
        'id="fa-lb-modal-footer" class="fa-lb-modal-footer hidden" hidden'
      ),
      '_ensureFullModalEl must set native hidden attribute on #fa-lb-modal-footer'
    );
    await new Promise((r) => setTimeout(r, 15));
    assertSyncedHidden(toolbarEl, false, 'global toolbar');
    assertSyncedHidden(inviteBarEl, true, 'global inviteBar');
    assertSyncedHidden(nickFormEl, false, 'global nickForm');
    assertSyncedHidden(footerEl, false, 'global footer');

    // 2. Manage view
    ui.openDailyLeaderboardModal({ view: 'manage', lang: 'en', fetchImpl: mockFetch });
    assertSyncedHidden(toolbarEl, true, 'manage toolbar');
    assertSyncedHidden(inviteBarEl, true, 'manage inviteBar');
    assertSyncedHidden(nickFormEl, true, 'manage nickForm');
    assertSyncedHidden(footerEl, true, 'manage footer');

    // 3. Private standings view
    ui.openDailyLeaderboardModal({ scope: 'K7P9M2', lang: 'en', fetchImpl: mockFetch });
    await new Promise((r) => setTimeout(r, 15));
    assertSyncedHidden(toolbarEl, false, 'private toolbar');
    assertSyncedHidden(inviteBarEl, false, 'private inviteBar');
    assertSyncedHidden(nickFormEl, true, 'private nickForm');
    assertSyncedHidden(footerEl, false, 'private footer');

    // 4. Deep-link join view
    ui.openDailyLeaderboardModal({ view: 'deep-link-join', lang: 'en', fetchImpl: mockFetch });
    assertSyncedHidden(toolbarEl, true, 'deep-link toolbar');
    assertSyncedHidden(inviteBarEl, true, 'deep-link inviteBar');
    assertSyncedHidden(nickFormEl, true, 'deep-link nickForm');
    assertSyncedHidden(footerEl, true, 'deep-link footer');
  });

  await test('WCAG 2.2 SC 2.5.3: .fa-lb-share-bar buttons do not set mismatched aria-label attributes (EN/ES)', () => {
    const lbSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'leaderboard.js'),
      'utf8'
    );
    const fnMatch = lbSrc.match(/function _renderShareControlsHtml\([\s\S]*?\n\}/);
    assert.ok(fnMatch, 'Expected _renderShareControlsHtml in src/footy-ui/js/leaderboard.js');
    const fnBody = fnMatch[0];

    const shareTextBtn = fnBody.match(/<button[^>]*data-lb-action="share-text"[^>]*>/);
    const shareWaBtn = fnBody.match(/<button[^>]*data-lb-action="share-wa"[^>]*>/);
    const sharePngBtn = fnBody.match(/<button[^>]*data-lb-action="share-png"[^>]*>/);
    const inviteBtn = fnBody.match(/<button[^>]*data-lb-action="invite-friends"[^>]*>/);

    assert.ok(shareTextBtn, 'Expected share-text button in _renderShareControlsHtml');
    assert.ok(shareWaBtn, 'Expected share-wa button in _renderShareControlsHtml');
    assert.ok(sharePngBtn, 'Expected share-png button in _renderShareControlsHtml');
    assert.ok(inviteBtn, 'Expected invite-friends button in _renderShareControlsHtml');

    assert.ok(
      !/\baria-label\s*=/.test(shareTextBtn[0]),
      'share-text button (.fa-lb-share-btn--accent) must derive accessible name from visible text without mismatched aria-label'
    );
    assert.ok(
      !/\baria-label\s*=/.test(inviteBtn[0]),
      'invite-friends button (.fa-lb-share-btn--invite) must derive accessible name from visible text without mismatched aria-label'
    );
    assert.ok(
      !/\baria-label\s*=/.test(sharePngBtn[0]),
      'share-png button must not set static aria-label so idle and Creating.../Creando... states always match visible text'
    );
    assert.ok(
      /\baria-describedby\s*=/.test(sharePngBtn[0]) && fnBody.includes('class="fa-sr-only"'),
      'share-png button must attach supplementary context via aria-describedby to a surface-scoped .fa-sr-only element'
    );
    assert.ok(
      fnBody.includes("'WhatsApp: Share your rank'") &&
        fnBody.includes("'WhatsApp: Compartir tu puesto'"),
      'WhatsApp share button aria-label must start with exact visible label "WhatsApp" in EN and ES'
    );
  });

  await test('Client: /es/ and /es/games/ resolve scorecard image module to absolute /games/footy-scorecard-image.min.js URL', async () => {
    const lbSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'leaderboard.js'),
      'utf8'
    );
    assert.ok(
      lbSrc.includes("import { loadScorecardImageModule } from './daily-scorecard-share.js';"),
      'leaderboard.js must import loadScorecardImageModule from ./daily-scorecard-share.js'
    );
    assert.ok(
      !lbSrc.includes('_resolveLbScorecardImageUrl') && !lbSrc.includes('_loadLbScorecardImage'),
      'leaderboard.js must remove redundant _resolveLbScorecardImageUrl and _loadLbScorecardImage helpers'
    );

    const shareMod = await import(
      require('url').pathToFileURL(
        path.join(ROOT, 'src', 'footy-ui', 'js', 'daily-scorecard-share.js')
      ).href
    );
    const origWindow = global.window;
    const origDocument = global.document;
    try {
      // 1. /es/ with <script src="../games/footy-ui.min.js?v=110">
      global.window = { location: { href: 'https://playmaker.best/es/', pathname: '/es/' } };
      global.document = {
        querySelectorAll: () => [
          {
            getAttribute: () => '../games/footy-ui.min.js?v=110',
            src: '../games/footy-ui.min.js?v=110',
          },
        ],
      };
      assert.strictEqual(
        shareMod.resolveScorecardImageUrl(),
        'https://playmaker.best/games/footy-scorecard-image.min.js?v=110'
      );

      // 2. /es/ without <script[src]> fallback
      global.document = { querySelectorAll: () => [] };
      assert.strictEqual(
        shareMod.resolveScorecardImageUrl(),
        'https://playmaker.best/games/footy-scorecard-image.min.js'
      );

      // 3. /es/games/top_transfers.html without <script[src]> fallback
      global.window = {
        location: {
          href: 'https://playmaker.best/es/games/top_transfers.html',
          pathname: '/es/games/top_transfers.html',
        },
      };
      assert.strictEqual(
        shareMod.resolveScorecardImageUrl(),
        'https://playmaker.best/games/footy-scorecard-image.min.js'
      );
    } finally {
      global.window = origWindow;
      global.document = origDocument;
    }
  });

  await test('Client: lobby edit-nickname preserves Private League scope, focuses #fa-lb-nickname-input, and clears editingNickname on save, close, and scope switch', async () => {
    const { ctx, localStorage } = createMiniDom('en');
    localStorage.setItem('fa_daily_lb_nickname', 'OldNick');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([
        { code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-01-01T00:00:00Z' },
      ])
    );
    localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();
    const doc = ctx.document;

    // Lobby section + modal elements
    const lobbySection = doc.createElement('section');
    lobbySection.id = 'fa-daily-leaderboard-section';
    const nickFormEl = doc.createElement('form');
    nickFormEl.id = 'fa-lb-nickname-form';
    const nickInputEl = doc.createElement('input');
    nickInputEl.id = 'fa-lb-nickname-input';
    let focusCalls = 0;
    nickInputEl.focus = () => {
      focusCalls += 1;
      doc.activeElement = nickInputEl;
    };
    const nickSubmitEl = doc.createElement('button');
    nickSubmitEl.id = 'fa-lb-nickname-submit';
    const nickFbEl = doc.createElement('div');
    nickFbEl.id = 'fa-lb-nickname-feedback';
    const inviteBarEl = doc.createElement('div');
    inviteBarEl.id = 'fa-lb-invite-bar';
    const headingEl = doc.createElement('h2');
    headingEl.id = 'fa-lb-modal-heading';
    const bodyEl = doc.createElement('div');
    bodyEl.id = 'fa-lb-modal-body';
    const footerEl = doc.createElement('div');
    footerEl.id = 'fa-lb-modal-footer';
    const toolbarEl = doc.createElement('div');
    toolbarEl.id = 'fa-lb-modal-toolbar';
    for (const el of [
      lobbySection,
      nickFormEl,
      nickInputEl,
      nickSubmitEl,
      nickFbEl,
      inviteBarEl,
      headingEl,
      bodyEl,
      footerEl,
      toolbarEl,
    ]) {
      doc.body.appendChild(el);
    }

    const mockFetch = async (url, fetchOpts) => {
      if (fetchOpts && fetchOpts.method === 'POST') {
        const body = JSON.parse(fetchOpts.body || '{}');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'success',
            utcDate: '2026-12-26',
            nickname: body.nickname || 'NewNick',
            upserted: 0,
            entries: [],
          }),
        };
      }
      const isPrivate = String(url).includes('leagueCode=K7P9M2');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          period: 'daily',
          maxGames: 12,
          totalPlayers: 2,
          league: isPrivate ? { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 2 } : null,
          entries: [
            { rank: 1, nickname: 'OldNick', gamesCompleted: 0, totalPoints: 0, isMe: true },
          ],
          me: { rank: 1, nickname: 'OldNick', gamesCompleted: 0, totalPoints: 0 },
        }),
      };
    };

    await ui.initDailyLeaderboardLobby({ lang: 'en', fetchImpl: mockFetch });
    assert.strictEqual(ui.getSelectedLeaderboardScope(), 'K7P9M2');

    // Click lobby edit-nickname button
    const editBtn = {
      getAttribute: (attr) => (attr === 'data-lb-action' ? 'edit-nickname' : null),
      closest: () => editBtn,
    };
    const lobbyClickHandlers = lobbySection._listeners?.click || [];
    assert.ok(lobbyClickHandlers.length > 0, 'Expected lobby click listener');
    lobbyClickHandlers[0]({ target: editBtn });
    await new Promise((r) => setTimeout(r, 15));

    assert.strictEqual(
      ui.getSelectedLeaderboardScope(),
      'K7P9M2',
      'Lobby edit-nickname must preserve active Private League scope'
    );
    assert.strictEqual(
      nickFormEl.classList.contains('hidden'),
      false,
      'Nickname form must be visible in Private League when opened via edit-nickname'
    );
    assert.ok(focusCalls >= 1, 'Expected #fa-lb-nickname-input to be focused');

    // 1. Closing modal clears editingNickname so reopening normally hides nickForm in Private League
    ui.closeDailyLeaderboardModal();
    ui.openDailyLeaderboardModal({ scope: 'K7P9M2', lang: 'en', fetchImpl: mockFetch });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      nickFormEl.classList.contains('hidden'),
      true,
      'Nickname form must hide again in Private League after modal close'
    );

    // 2. Successful save clears editingNickname in Private League
    lobbyClickHandlers[0]({ target: editBtn });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(nickFormEl.classList.contains('hidden'), false);
    nickInputEl.value = 'NewNick';
    const submitHandlers = nickFormEl._listeners?.submit || [];
    assert.ok(submitHandlers.length > 0, 'Expected nickname form submit listener');
    await submitHandlers[0]({ preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      nickFormEl.classList.contains('hidden'),
      true,
      'Nickname form must hide again in Private League after successful save'
    );
    assert.strictEqual(ui.getSelectedLeaderboardScope(), 'K7P9M2');

    // 3. Scope switch clears editingNickname
    lobbyClickHandlers[0]({ target: editBtn });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(nickFormEl.classList.contains('hidden'), false);
    const modalEl = doc.getElementById('fa-daily-leaderboard-modal');
    const modalClickHandlers = modalEl._listeners?.click || [];
    const globalPill = {
      getAttribute: (attr) => (attr === 'data-lb-scope' ? 'global' : null),
      closest: () => globalPill,
    };
    modalClickHandlers[0]({ target: globalPill });
    await new Promise((r) => setTimeout(r, 15));
    const privatePill = {
      getAttribute: (attr) => (attr === 'data-lb-scope' ? 'K7P9M2' : null),
      closest: () => privatePill,
    };
    modalClickHandlers[0]({ target: privatePill });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(
      nickFormEl.classList.contains('hidden'),
      true,
      'Switching scope must clear editingNickname so returning to Private League keeps nickForm hidden'
    );
  });

  await test('Client: leave-league failure sets fa-lb-invite-feedback--error styling', async () => {
    const { ctx, localStorage } = createMiniDom('en');
    localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([
        { code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-01-01T00:00:00Z' },
      ])
    );
    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();
    const doc = ctx.document;
    const inviteBarEl = doc.createElement('div');
    inviteBarEl.id = 'fa-lb-invite-bar';
    doc.body.appendChild(inviteBarEl);

    const failLeaveFetch = async (url, fetchOpts) => {
      if (fetchOpts && fetchOpts.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'error',
            code: 'lock_timeout',
            retryable: true,
            message: 'Server busy, please retry',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          period: 'daily',
          maxGames: 12,
          totalPlayers: 2,
          league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 2 },
          entries: [
            { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 5, totalPoints: 400, isMe: true },
          ],
          me: { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 5, totalPoints: 400 },
        }),
      };
    };

    ui.openDailyLeaderboardModal({ scope: 'K7P9M2', lang: 'en', fetchImpl: failLeaveFetch });
    await new Promise((r) => setTimeout(r, 15));

    const modalEl = doc.getElementById('fa-daily-leaderboard-modal');
    const modalClickHandlers = modalEl._listeners?.click || [];
    const confirmLeaveTarget = {
      disabled: false,
      getAttribute: (attr) =>
        attr === 'data-lb-action'
          ? 'confirm-leave-league'
          : attr === 'data-lb-code'
            ? 'K7P9M2'
            : null,
      closest: () => confirmLeaveTarget,
    };
    await modalClickHandlers[0]({ target: confirmLeaveTarget });
    await new Promise((r) => setTimeout(r, 15));

    assert.ok(
      inviteBarEl.innerHTML.includes('fa-lb-invite-feedback--error'),
      `Expected fa-lb-invite-feedback--error class on leave-league error, got: ${inviteBarEl.innerHTML}`
    );
    assert.strictEqual(confirmLeaveTarget.disabled, false);
  });

  await test('GAS Private Leagues: updateNicknameOnly with 0 Daily_Leaderboard_Entries updates Private_League_Members Column C (v4 & fallback) and invalidates cold caches', () => {
    const todayUtc = new Date().toISOString().slice(0, 10);

    // 1. Sheets v4 path + cold CacheService
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { post, get, cacheStore, sheets, v4Calls } = sb;

    const l1 = post({
      type: 'create_private_league',
      participantId: 'p_host_01',
      nickname: 'HostOne',
      leagueName: 'Alpha League',
    });
    const l2 = post({
      type: 'create_private_league',
      participantId: 'p_host_01',
      nickname: 'HostOne',
      leagueName: 'Beta League',
    });
    const code1 = l1.league.code;
    const code2 = l2.league.code;

    // Zero-entry member joins both leagues
    post({
      type: 'join_private_league',
      participantId: 'p_zero_nick',
      nickname: 'OldZeroNick',
      leagueCode: code1,
    });
    post({
      type: 'join_private_league',
      participantId: 'p_zero_nick',
      nickname: 'OldZeroNick',
      leagueCode: code2,
    });

    // Populate daily & weekly caches for both leagues
    get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_zero_nick',
    });
    get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: code1,
      participantId: 'p_zero_nick',
    });
    get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code2,
      participantId: 'p_zero_nick',
    });
    get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: code2,
      participantId: 'p_zero_nick',
    });

    const key1D = `priv_league_v1_${code1}_daily_${todayUtc}`;
    const key1W = `priv_league_v1_${code1}_weekly_${todayUtc}`;
    const key2D = `priv_league_v1_${code2}_daily_${todayUtc}`;
    const key2W = `priv_league_v1_${code2}_weekly_${todayUtc}`;
    assert.ok(cacheStore.has(key1D) && cacheStore.has(key1W));
    assert.ok(cacheStore.has(key2D) && cacheStore.has(key2W));

    // Simulate cold member caches while league snapshot caches are still present
    cacheStore.delete('priv_league_v1_member_p_zero_nick');
    cacheStore.delete('priv_league_v1_active_members');
    v4Calls.length = 0;

    // Rename zero-entry member via updateNicknameOnly: true (0 rows in Daily_Leaderboard_Entries)
    const renameRes = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_zero_nick',
      nickname: 'FreshZeroNick',
      utcDate: todayUtc,
      entries: [],
      updateNicknameOnly: true,
    });
    assert.strictEqual(renameRes.status, 'success');
    assert.strictEqual(renameRes.upserted, 0);

    // Must use Sheets v4 batchUpdate on Private_League_Members Column C
    const v4BatchUpdates = v4Calls.filter(
      (c) =>
        c.method === 'batchUpdate' &&
        (c.data || []).some((d) => String(d.range).includes('Private_League_Members'))
    );
    assert.ok(
      v4BatchUpdates.length >= 1,
      'Expected Sheets v4 batchUpdate on Private_League_Members Column C'
    );

    // Both leagues' daily & weekly caches must be invalidated despite cold member caches
    assert.strictEqual(
      cacheStore.has(key1D),
      false,
      'Expected League Alpha daily cache invalidated'
    );
    assert.strictEqual(
      cacheStore.has(key1W),
      false,
      'Expected League Alpha weekly cache invalidated'
    );
    assert.strictEqual(
      cacheStore.has(key2D),
      false,
      'Expected League Beta daily cache invalidated'
    );
    assert.strictEqual(
      cacheStore.has(key2W),
      false,
      'Expected League Beta weekly cache invalidated'
    );

    // Verify Column C in Private_League_Members was updated for both active rows
    const membersRows = sheets.get('Private_League_Members')._rows.slice(1);
    const updatedRows = membersRows.filter((r) => String(r[1]) === 'p_zero_nick');
    assert.strictEqual(updatedRows.length, 2);
    for (const r of updatedRows) {
      assert.strictEqual(r[2], 'FreshZeroNick');
    }

    // Next refresh shows updated nickname in both leagues
    const refreshed1 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_zero_nick',
    });
    const refreshed2 = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code2,
      participantId: 'p_zero_nick',
    });
    assert.strictEqual(refreshed1.me.nickname, 'FreshZeroNick');
    assert.strictEqual(refreshed2.me.nickname, 'FreshZeroNick');

    // 2. SpreadsheetApp fallback when v4 batchUpdate throws
    sb.v4Faults.batchUpdate = new Error('Simulated v4 batchUpdate outage');
    const fallbackRes = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_zero_nick',
      nickname: 'FallbackNick',
      utcDate: todayUtc,
      entries: [],
      updateNicknameOnly: true,
    });
    assert.strictEqual(fallbackRes.status, 'success');
    const membersRowsAfterFallback = sheets.get('Private_League_Members')._rows.slice(1);
    for (const r of membersRowsAfterFallback.filter((row) => String(row[1]) === 'p_zero_nick')) {
      assert.strictEqual(r[2], 'FallbackNick');
    }
  });

  await test('Client: shareGlobalLeaderboardRankText & inviteFriendsToLeaderboard gate Web Share on mobile/touch, strip trailing URL, emit utm_source=web_share, and fall back to clipboard on desktop', async () => {
    const snapshot = {
      status: 'success',
      period: 'daily',
      date: '2026-12-26',
      maxGames: 12,
      totalPlayers: 50,
      entries: [
        { rank: 1, nickname: 'ElMaestro', gamesCompleted: 12, totalPoints: 1180, isMe: false },
      ],
      me: { rank: 4, nickname: 'Striker99', gamesCompleted: 10, totalPoints: 940 },
    };

    for (const lang of ['en', 'es']) {
      const { ctx, localStorage } = createMiniDom(lang);
      ctx.location.hostname = 'playmaker.best';
      localStorage.setItem('playmaker_cookie_consent', 'granted');
      localStorage.setItem(
        'fa_cookie_consent_v1',
        JSON.stringify({ essential: true, analytics: true, timestamp: Date.now() })
      );
      const events = [];
      ctx.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') events.push({ name: eventName, params });
      };
      const clipboardWrites = [];
      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();

      // 1. Desktop (maxTouchPoints=0, desktop UA) with navigator.share present -> falls back to clipboard
      let desktopShareCalled = false;
      const desktopNav = {
        maxTouchPoints: 0,
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        share: async () => {
          desktopShareCalled = true;
        },
        clipboard: {
          writeText: async (t) => {
            clipboardWrites.push(t);
          },
        },
      };

      const deskRank = await ui.shareGlobalLeaderboardRankText({
        snapshot,
        period: 'daily',
        lang,
        shareSurface: 'lobby_leaderboard',
        navigatorObj: desktopNav,
      });
      assert.strictEqual(
        desktopShareCalled,
        false,
        `${lang}: desktop rank share must not call navigator.share`
      );
      assert.strictEqual(deskRank.method, 'clipboard');
      assert.ok(
        deskRank.url.includes('utm_source=copy'),
        `${lang}: desktop rank share must use utm_source=copy`
      );
      assert.ok(
        deskRank.text.includes(deskRank.url),
        `${lang}: clipboard text must embed share URL`
      );

      const deskInvite = await ui.inviteFriendsToLeaderboard({
        period: 'weekly',
        lang,
        shareSurface: 'leaderboard_modal',
        navigatorObj: desktopNav,
      });
      assert.strictEqual(
        desktopShareCalled,
        false,
        `${lang}: desktop invite must not call navigator.share`
      );
      assert.strictEqual(deskInvite.method, 'clipboard');
      assert.ok(
        deskInvite.url.includes('utm_source=invite'),
        `${lang}: desktop invite must use utm_source=invite`
      );

      // 2. Mobile/touch device -> invokes navigator.share with URL-stripped text and utm_source=web_share
      const sharedPayloads = [];
      const mobileNav = {
        maxTouchPoints: 5,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
        share: async (payload) => {
          sharedPayloads.push(payload);
        },
        clipboard: {
          writeText: async (t) => {
            clipboardWrites.push(t);
          },
        },
      };

      const mobRank = await ui.shareGlobalLeaderboardRankText({
        snapshot,
        period: 'daily',
        lang,
        shareSurface: 'lobby_leaderboard',
        navigatorObj: mobileNav,
      });
      assert.strictEqual(mobRank.method, 'web_share');
      assert.strictEqual(sharedPayloads.length, 1);
      assert.ok(
        sharedPayloads[0].url.includes('utm_source=web_share'),
        `${lang}: mobile rank Web Share must emit utm_source=web_share, got ${sharedPayloads[0].url}`
      );
      assert.ok(
        !sharedPayloads[0].text.includes(sharedPayloads[0].url),
        `${lang}: mobile rank Web Share text must strip trailing URL to avoid duplication`
      );
      assert.ok(
        !sharedPayloads[0].text.includes('🔗'),
        `${lang}: mobile rank Web Share text must not leave dangling link icon`
      );

      const mobInvite = await ui.inviteFriendsToLeaderboard({
        period: 'weekly',
        lang,
        shareSurface: 'leaderboard_modal',
        navigatorObj: mobileNav,
      });
      assert.strictEqual(mobInvite.method, 'web_share');
      assert.strictEqual(sharedPayloads.length, 2);
      assert.ok(
        sharedPayloads[1].url.includes('utm_source=web_share') &&
          sharedPayloads[1].url.includes('utm_campaign=global_leaderboard_invite'),
        `${lang}: mobile invite Web Share must emit utm_source=web_share & global_leaderboard_invite, got ${sharedPayloads[1].url}`
      );
      assert.ok(
        !sharedPayloads[1].text.includes(sharedPayloads[1].url),
        `${lang}: mobile invite Web Share text must strip trailing URL`
      );

      // 3. AbortError cancellation -> returns cancelled without clipboard fallback
      const beforeClipLen = clipboardWrites.length;
      const cancelNav = {
        maxTouchPoints: 5,
        userAgent: 'iPhone',
        share: async () => {
          const e = new Error('Cancelled');
          e.name = 'AbortError';
          throw e;
        },
        clipboard: {
          writeText: async (t) => {
            clipboardWrites.push(t);
          },
        },
      };
      const cancelRes = await ui.shareGlobalLeaderboardRankText({
        snapshot,
        period: 'daily',
        lang,
        navigatorObj: cancelNav,
      });
      assert.strictEqual(cancelRes.method, 'cancelled');
      assert.strictEqual(clipboardWrites.length, beforeClipLen);
      assert.ok(
        events.some(
          (e) =>
            e.name === 'daily_leaderboard_shared' && e.params.method === 'native_share_cancelled'
        )
      );

      // 4. Non-abort error on mobile -> falls back to clipboard with utm_source=copy
      const errNav = {
        maxTouchPoints: 5,
        userAgent: 'iPhone',
        share: async () => {
          throw new Error('Share failed');
        },
        clipboard: {
          writeText: async (t) => {
            clipboardWrites.push(t);
          },
        },
      };
      const fallbackRes = await ui.shareGlobalLeaderboardRankText({
        snapshot,
        period: 'daily',
        lang,
        navigatorObj: errNav,
      });
      assert.strictEqual(fallbackRes.method, 'clipboard');
      assert.ok(fallbackRes.url.includes('utm_source=copy'));
    }
  });

  await test('GAS: cached global & private get_daily_leaderboard reads bypass ScriptLock while cache misses enforce rate limits and fail closed', () => {
    const { ctx, get, post, cacheStore, sheetReadCounts } = createGasSandbox();

    // Seed a daily score and a private league
    const submitRes = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_cachelock_owner',
      nickname: 'LockFreePro',
      gameId: 'top_transfers',
      score: 9,
      maxScore: 10,
    });
    assert.strictEqual(submitRes.status, 'success');

    const createRes = post({
      type: 'create_private_league',
      url: 'https://playmaker.best/',
      participantId: 'p_cachelock_owner',
      nickname: 'LockFreePro',
      leagueName: 'Cache First FC',
    });
    assert.strictEqual(createRes.status, 'success');
    const leagueCode = createRes.league.code;

    // Warm global daily, global weekly, and private daily caches
    const warmDaily = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_cachelock_owner',
    });
    assert.strictEqual(warmDaily.status, 'success');
    assert.strictEqual(warmDaily.cached, false);

    const warmWeekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_cachelock_owner',
    });
    assert.strictEqual(warmWeekly.status, 'success');
    assert.strictEqual(warmWeekly.cached, false);

    const warmPrivate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode,
      participantId: 'p_cachelock_owner',
    });
    assert.strictEqual(warmPrivate.status, 'success');
    assert.strictEqual(warmPrivate.cached, false);

    // Replace ScriptLock with a failing spy: cached reads and invalid leagueCode must never touch it
    let scriptLockCalls = 0;
    let allowScriptLock = false;
    ctx.LockService.getScriptLock = () => {
      scriptLockCalls += 1;
      return {
        tryLock: () => allowScriptLock,
        releaseLock: () => {},
      };
    };
    sheetReadCounts.clear();

    const hitDaily = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_cachelock_viewer',
    });
    assert.strictEqual(hitDaily.status, 'success');
    assert.strictEqual(hitDaily.cached, true);
    assert.strictEqual(scriptLockCalls, 0, 'Cached global daily read must bypass ScriptLock');

    const hitWeekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_cachelock_viewer',
    });
    assert.strictEqual(hitWeekly.status, 'success');
    assert.strictEqual(hitWeekly.cached, true);
    assert.strictEqual(scriptLockCalls, 0, 'Cached global weekly read must bypass ScriptLock');

    const hitPrivate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode,
      participantId: 'p_cachelock_owner',
    });
    assert.strictEqual(hitPrivate.status, 'success');
    assert.strictEqual(hitPrivate.cached, true);
    assert.strictEqual(scriptLockCalls, 0, 'Cached private league read must bypass ScriptLock');

    const badLeague = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: 'BAD!',
      participantId: 'p_cachelock_viewer',
    });
    assert.strictEqual(badLeague.status, 'error');
    assert.strictEqual(badLeague.code, 'invalid_league_code');
    assert.strictEqual(scriptLockCalls, 0, 'Invalid leagueCode must fail before ScriptLock');
    assert.strictEqual(
      sheetReadCounts.size,
      0,
      'Cached reads and invalid leagueCode must perform zero sheet reads'
    );

    // Cache misses under lock contention must fail closed with zero sheet reads
    for (const key of Array.from(cacheStore.keys())) {
      if (key.startsWith('daily_lb_v1_') || key.startsWith('priv_lg_v1_')) {
        cacheStore.delete(key);
      }
    }
    const contendedGlobal = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_cachelock_miss_1',
    });
    assert.strictEqual(contendedGlobal.status, 'rate_limited');
    assert.strictEqual(contendedGlobal.scope, 'error');
    assert.strictEqual(contendedGlobal.retryAfterSec, 60);
    assert.strictEqual(scriptLockCalls, 1);

    const contendedPrivate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode,
      participantId: 'p_cachelock_miss_1',
    });
    assert.strictEqual(contendedPrivate.status, 'rate_limited');
    assert.strictEqual(contendedPrivate.scope, 'error');
    assert.strictEqual(contendedPrivate.retryAfterSec, 60);
    assert.strictEqual(scriptLockCalls, 2);
    assert.strictEqual(
      sheetReadCounts.size,
      0,
      'Failed-closed global and private misses must perform zero sheet reads'
    );

    // Restore lock acquisition and verify participant cap (60/min) and global cap (600/min) on cache misses
    allowScriptLock = true;
    const fixedNowMs = Math.floor(Date.now() / 60000) * 60000 + 15000;
    const origDateNow = Date.now;
    Date.now = () => fixedNowMs;
    try {
      const minuteBucket = Math.floor(fixedNowMs / 60000);
      cacheStore.set(`oc_rl_v1_p_get_daily_leaderboard_${minuteBucket}_p_rl_cap_user`, '60');
      const participantLimitedGlobal = get({
        action: 'get_daily_leaderboard',
        period: 'daily',
        participantId: 'p_rl_cap_user',
      });
      assert.strictEqual(participantLimitedGlobal.status, 'rate_limited');
      assert.strictEqual(participantLimitedGlobal.scope, 'participant');

      const participantLimitedPrivate = get({
        action: 'get_daily_leaderboard',
        period: 'weekly',
        leagueCode,
        participantId: 'p_rl_cap_user',
      });
      assert.strictEqual(participantLimitedPrivate.status, 'rate_limited');
      assert.strictEqual(participantLimitedPrivate.scope, 'participant');

      cacheStore.set(`oc_rl_v1_g_get_daily_leaderboard_${minuteBucket}`, '600');
      const globalLimitedPrivate = get({
        action: 'get_daily_leaderboard',
        period: 'weekly',
        leagueCode,
        participantId: 'p_fresh_rl_user',
      });
      assert.strictEqual(globalLimitedPrivate.status, 'rate_limited');
      assert.strictEqual(globalLimitedPrivate.scope, 'global');
      assert.strictEqual(
        sheetReadCounts.size,
        0,
        'Rate-limited cache misses must perform zero sheet reads'
      );
    } finally {
      Date.now = origDateNow;
    }

    // CacheService outage fails closed on both global and private leaderboard reads with zero sheet reads
    ctx.CacheService.getScriptCache = () => {
      throw new Error('CacheService outage');
    };
    const outageGlobal = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_outage_user',
    });
    assert.strictEqual(outageGlobal.status, 'rate_limited');
    assert.strictEqual(outageGlobal.scope, 'error');
    assert.strictEqual(outageGlobal.retryAfterSec, 60);

    const outagePrivate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode,
      participantId: 'p_outage_user',
    });
    assert.strictEqual(outagePrivate.status, 'rate_limited');
    assert.strictEqual(outagePrivate.scope, 'error');
    assert.strictEqual(outagePrivate.retryAfterSec, 60);
    assert.strictEqual(
      sheetReadCounts.size,
      0,
      'CacheService outage must fail closed with zero sheet reads'
    );
  });

  await test('GAS Private Leagues: >95 KiB active members index shards cleanly, caches per-participant hits (including []), and avoids full-sheet scans', () => {
    const env = createGasSandbox({ enableSheetsV4: true });
    const { sandbox, doc, cacheStore, sheetReadCounts, rpcCounts, v4Calls } = env;

    const leaguesSheet = doc.insertSheet('Private_Leagues');
    leaguesSheet.appendRow([
      'League Code',
      'League Name',
      'Created By',
      'Created At',
      'Last Active At',
    ]);
    leaguesSheet.appendRow([
      "'ABC123",
      'Mega League',
      'member_0001_abcdefgh',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);

    const membersSheet = doc.insertSheet('Private_League_Members');
    membersSheet.appendRow(['League Code', 'Participant ID', 'Player Name', 'Joined At', 'Status']);

    // Populate >2,200 active members so the serialized activeMap exceeds 95 KiB
    const activeMap = {};
    for (let i = 0; i < 2200; i++) {
      const pid = `member_${String(i).padStart(4, '0')}_abcdefghijk1234567890`;
      const code = i % 2 === 0 ? 'ABC123' : 'DEF456';
      membersSheet.appendRow([`'${code}`, pid, `Player${i}`, '2026-01-01T00:00:00.000Z', 'active']);
      activeMap[pid] = [code];
    }
    const rawBytes = Buffer.byteLength(JSON.stringify(activeMap), 'utf8');
    assert.ok(rawBytes > 95 * 1024, `Expected activeMap > 95 KiB, got ${rawBytes} bytes`);

    // Persist via cachePrivateLeagueParticipantMemberships_ -> must shard under manifest
    sandbox.cachePrivateLeagueParticipantMemberships_([], activeMap);
    const manifestRaw = cacheStore.get('priv_league_v1_active_members');
    assert.ok(manifestRaw, 'Manifest must be stored under priv_league_v1_active_members');
    const manifest = JSON.parse(manifestRaw);
    assert.strictEqual(manifest.__sharded, true, 'Oversized active members map must be sharded');
    assert.ok(manifest.b >= 2 && manifest.b <= 32, `Expected 2..32 shards, got ${manifest.b}`);
    for (let b = 0; b < manifest.b; b++) {
      const shardRaw = cacheStore.get(`priv_league_v1_active_members_s_${manifest.v}_${b}`);
      assert.ok(typeof shardRaw === 'string', `Shard ${b} must exist`);
      assert.ok(
        Buffer.byteLength(shardRaw, 'utf8') <= 95 * 1024,
        `Shard ${b} must stay <= CACHE_MAX_BYTES`
      );
    }

    const todayUtc = sandbox.formatDailyLeaderboardUtcDate_(new Date());
    const nowIso = new Date().toISOString();
    const memberReadsBefore = sheetReadCounts.get('Private_League_Members') || 0;
    const v4MemberReadsBefore = v4Calls.filter((c) =>
      String(c.range || '').includes('Private_League_Members')
    ).length;

    // 1. Zero-league player hits sharded index -> 0 sheet reads, caches [] under member key
    const zeroLeaguePid = 'zero_league_player_0001_abcdefgh';
    sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      doc,
      'sheet_lb_test_123',
      zeroLeaguePid,
      todayUtc,
      nowIso
    );
    assert.strictEqual(
      sheetReadCounts.get('Private_League_Members') || 0,
      memberReadsBefore,
      'Zero-league player on warm sharded index must perform 0 SpreadsheetApp member scans'
    );
    assert.strictEqual(
      v4Calls.filter((c) => String(c.range || '').includes('Private_League_Members')).length,
      v4MemberReadsBefore,
      'Zero-league player on warm sharded index must perform 0 Sheets v4 member scans'
    );
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get(`priv_league_v1_member_${zeroLeaguePid}`)),
      [],
      'Zero-league player sharded hit must cache [] under per-participant key for 1-read fast path'
    );

    // 2. Active league member hits sharded index -> 0 member sheet reads, caches ['ABC123']
    const memberPid = 'member_0000_abcdefghijk1234567890';
    sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      doc,
      'sheet_lb_test_123',
      memberPid,
      todayUtc,
      nowIso
    );
    assert.strictEqual(
      sheetReadCounts.get('Private_League_Members') || 0,
      memberReadsBefore,
      'Active league member on warm sharded index must perform 0 member sheet scans'
    );
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get(`priv_league_v1_member_${memberPid}`)),
      ['ABC123'],
      'Active member sharded hit must cache league codes under per-participant key'
    );

    // 3. invalidatePrivateLeagueCachesForParticipant_ reads from sharded index & warms member key
    const member2Pid = 'member_0002_abcdefghijk1234567890';
    const dailyLeagueKey = sandbox.getPrivateLeagueCacheKey_('ABC123', 'daily', todayUtc);
    cacheStore.set(dailyLeagueKey, JSON.stringify({ ranked: [] }));
    sandbox.invalidatePrivateLeagueCachesForParticipant_(member2Pid, todayUtc);
    assert.strictEqual(
      cacheStore.has(dailyLeagueKey),
      false,
      'invalidatePrivateLeagueCachesForParticipant_ must invalidate league cache via sharded lookup'
    );
    assert.deepStrictEqual(JSON.parse(cacheStore.get(`priv_league_v1_member_${member2Pid}`)), [
      'ABC123',
    ]);

    // 4. Single-participant incremental update updates only the target shard (no putAll rewrite)
    const toHostLookup = (r) => ({
      hit: r.hit,
      found: r.found,
      value: Array.isArray(r.value) ? Array.from(r.value) : r.value,
    });
    const putAllBeforeInc = rpcCounts.cachePutAll;
    sandbox.updatePrivateLeagueParticipantMembershipCache_(member2Pid, ['ABC123', 'XYZ789']);
    assert.strictEqual(
      rpcCounts.cachePutAll,
      putAllBeforeInc,
      'Single-participant update without allActiveMembers must update 1 shard without putAll'
    );
    assert.deepStrictEqual(
      toHostLookup(sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', member2Pid)),
      { hit: true, found: true, value: ['ABC123', 'XYZ789'] }
    );

    // Removing last league deletes entry from target shard
    sandbox.updatePrivateLeagueParticipantMembershipCache_(member2Pid, []);
    assert.deepStrictEqual(
      toHostLookup(sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', member2Pid)),
      { hit: true, found: false, value: undefined }
    );

    // 5. Single-shard LRU eviction triggers a safe sheet rebuild instead of a false negative
    const member4Pid = 'member_0004_abcdefghijk1234567890';
    cacheStore.delete(`priv_league_v1_member_${member4Pid}`);
    const bucket4 = sandbox.hashFnv1aBucket_(member4Pid, manifest.b);
    cacheStore.delete(`priv_league_v1_active_members_s_${manifest.v}_${bucket4}`);
    sandbox.touchPrivateLeaguesLastActiveForParticipant_(
      doc,
      'sheet_lb_test_123',
      member4Pid,
      todayUtc,
      nowIso
    );
    assert.ok(
      (sheetReadCounts.get('Private_League_Members') || 0) > memberReadsBefore,
      'Evicted shard must trigger a safe rebuild from Private_League_Members'
    );
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get(`priv_league_v1_member_${member4Pid}`)),
      ['ABC123'],
      'Rebuilt index after shard eviction must resolve member4Pid accurately'
    );

    // 6. Deleting manifest key invalidates all versioned shards in O(1)
    cacheStore.delete('priv_league_v1_active_members');
    assert.deepStrictEqual(
      toHostLookup(sandbox.getShardedCacheIndexEntry_('priv_league_v1_active_members', memberPid)),
      { hit: false, found: false, value: undefined }
    );
  });

  await test('GAS Private Leagues: nickname edit with updateNicknameOnly: false persists in Private_League_Members after 14-day pruning and preserves unchanged submit v4 read budgets', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { ctx, post, get, sheets, cacheStore, v4Calls, sheetReadCounts } = sb;
    const todayUtc = new Date().toISOString().slice(0, 10);

    // Create League A as p_edit_user, and League B as another host that p_edit_user joins
    const leagueA = post({
      type: 'create_private_league',
      participantId: 'p_edit_user',
      nickname: 'OrigNick',
      leagueName: 'Edit Sync A',
      utcDate: todayUtc,
      entries: [{ gameId: 'top_transfers', score: 7, maxScore: 10 }],
    });
    assert.strictEqual(leagueA.status, 'success');
    const codeA = leagueA.league.code;

    const leagueB = post({
      type: 'create_private_league',
      participantId: 'p_other_host',
      nickname: 'OtherHost',
      leagueName: 'Edit Sync B',
    });
    assert.strictEqual(leagueB.status, 'success');
    const codeB = leagueB.league.code;

    const joinedB = post({
      type: 'join_private_league',
      participantId: 'p_edit_user',
      nickname: 'OrigNick',
      leagueCode: codeB,
    });
    assert.strictEqual(joinedB.status, 'success');

    // Warm daily & weekly caches for both leagues
    for (const code of [codeA, codeB]) {
      for (const period of ['daily', 'weekly']) {
        const res = get({
          action: 'get_daily_leaderboard',
          period,
          leagueCode: code,
          participantId: 'p_edit_user',
        });
        assert.strictEqual(res.status, 'success');
        assert.strictEqual(res.me.nickname, 'OrigNick');
      }
    }

    // Player has played today, so client sends updateNicknameOnly: false with today's entries
    const renameRes = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_edit_user',
      nickname: 'EditedNick',
      utcDate: todayUtc,
      updateNicknameOnly: false,
      entries: [{ gameId: 'top_transfers', score: 7, maxScore: 10 }],
    });
    assert.strictEqual(renameRes.status, 'success');

    // Both active Private_League_Members rows must be updated to EditedNick
    const memberRowsAfter = sheets
      .get('Private_League_Members')
      ._rows.slice(1)
      .filter((r) => String(r[1]) === 'p_edit_user' && String(r[4]) === 'active');
    assert.strictEqual(memberRowsAfter.length, 2);
    for (const row of memberRowsAfter) {
      assert.strictEqual(row[2], 'EditedNick');
    }

    // Both leagues' daily & weekly caches must be invalidated
    for (const code of [codeA, codeB]) {
      assert.strictEqual(cacheStore.has(`priv_league_v1_${code}_daily_${todayUtc}`), false);
      assert.strictEqual(cacheStore.has(`priv_league_v1_${code}_weekly_${todayUtc}`), false);
    }

    // Unchanged score submission must run 0 Private_League_Members reads & 0 writes
    v4Calls.length = 0;
    sheetReadCounts.clear();
    const unchangedRes = post({
      type: 'submit_daily_leaderboard_score',
      participantId: 'p_edit_user',
      nickname: 'EditedNick',
      utcDate: todayUtc,
      updateNicknameOnly: false,
      entries: [{ gameId: 'top_scorers', score: 9, maxScore: 10 }],
    });
    assert.strictEqual(unchangedRes.status, 'success');
    const memberV4Calls = v4Calls.filter(
      (c) =>
        String(c.range || '').includes('Private_League_Members') ||
        (c.ranges || []).some((r) => String(r).includes('Private_League_Members')) ||
        (c.data || []).some((d) => String(d.range || '').includes('Private_League_Members'))
    );
    assert.strictEqual(
      memberV4Calls.length,
      0,
      'Unchanged score submit must execute 0 Sheets v4 calls on Private_League_Members'
    );
    assert.strictEqual(
      sheetReadCounts.get('Private_League_Members') || 0,
      0,
      'Unchanged score submit must execute 0 SpreadsheetApp reads on Private_League_Members'
    );

    // Prune Daily_Leaderboard_Entries > 14 days later; EditedNick must still persist in both leagues
    const twentyDaysLaterMs = Date.now() + 20 * 86400 * 1000;
    const pruneRes = ctx.pruneExpiredDailyLeaderboardEntries(twentyDaysLaterMs);
    assert.ok(pruneRes.pruned >= 2, 'Expected Daily_Leaderboard_Entries rows to be pruned');
    assert.strictEqual(
      sheets.get('Daily_Leaderboard_Entries')._rows.length,
      1,
      'Only header row should remain in Daily_Leaderboard_Entries after pruning'
    );

    for (const code of [codeA, codeB]) {
      cacheStore.delete(`priv_league_v1_${code}_daily_${todayUtc}`);
      const postPrune = get({
        action: 'get_daily_leaderboard',
        period: 'daily',
        leagueCode: code,
        participantId: 'p_edit_user',
      });
      assert.strictEqual(postPrune.status, 'success');
      assert.strictEqual(
        postPrune.me.nickname,
        'EditedNick',
        `Expected EditedNick to survive 14-day pruning in league ${code}`
      );
    }
  });

  await test('GAS Private Leagues: create & join sync nicknames across all active leagues (with & without entries), update Joined At, invalidate caches, and preserve v4 read budgets', () => {
    const sb = createGasSandbox({ enableSheetsV4: true });
    const { ctx, post, get, sheets, cacheStore, v4Calls } = sb;
    const nowMs = Date.now();
    const todayUtc = ctx.formatDailyLeaderboardUtcDate_(new Date(nowMs));
    const olderIso = new Date(nowMs - 2 * 3600 * 1000).toISOString();

    const doc = ctx.getActiveSpreadsheetAndPersistId_();
    const lbSheet = ctx.ensureDailyLeaderboardSheet_(doc);
    ctx.ensurePrivateLeaguesSheet_(doc);
    ctx.ensurePrivateLeagueMembersSheet_(doc);

    // Seed an older Daily_Leaderboard_Entries row under NickV1
    lbSheet.appendRow([
      "'" + todayUtc,
      'p_multi_sync',
      'NickV1',
      'top_transfers',
      6,
      10,
      60,
      olderIso,
    ]);

    // Track lock state on Sheets v4 reads
    let lockHeld = false;
    const origAcquire = ctx.acquireSheetWriteLock_;
    const origRelease = ctx.releaseSheetWriteLock_;
    const taggedV4Reads = [];
    const origBatchGet = ctx.Sheets.Spreadsheets.Values.batchGet;
    const origGet = ctx.Sheets.Spreadsheets.Values.get;
    ctx.acquireSheetWriteLock_ = (...args) => {
      const res = origAcquire(...args);
      if (res && res.acquired) lockHeld = true;
      return res;
    };
    ctx.releaseSheetWriteLock_ = (...args) => {
      lockHeld = false;
      return origRelease(...args);
    };
    ctx.Sheets.Spreadsheets.Values.batchGet = (id, params) => {
      taggedV4Reads.push({
        method: 'batchGet',
        lockHeld,
        ranges: Array.from((params && params.ranges) || []),
      });
      return origBatchGet(id, params);
    };
    ctx.Sheets.Spreadsheets.Values.get = (id, range) => {
      taggedV4Reads.push({ method: 'get', lockHeld, range: String(range || '') });
      return origGet(id, range);
    };

    // 1. Create League 1 as NickV1, plus create & leave League Left (inactive row must stay untouched)
    const l1 = post({
      type: 'create_private_league',
      participantId: 'p_multi_sync',
      nickname: 'NickV1',
      leagueName: 'Sync League 1',
    });
    const code1 = l1.league.code;

    const lLeft = post({
      type: 'create_private_league',
      participantId: 'p_multi_sync',
      nickname: 'NickV1',
      leagueName: 'Left League',
    });
    const codeLeft = lLeft.league.code;
    post({
      type: 'leave_private_league',
      participantId: 'p_multi_sync',
      leagueCode: codeLeft,
    });

    // Warm League 1 daily & weekly caches, then inject a stale empty per-participant cache
    get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_multi_sync',
    });
    get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: code1,
      participantId: 'p_multi_sync',
    });
    assert.ok(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`));
    assert.ok(cacheStore.has(`priv_league_v1_${code1}_weekly_${todayUtc}`));
    cacheStore.set('priv_league_v1_member_p_multi_sync', '[]');

    // 2. Create League 2 as NickV2 with EMPTY entries: must sync League 1, update Joined At,
    //    invalidate League 1 caches, bypass stale empty member cache, and run 0 extra member reads
    taggedV4Reads.length = 0;
    v4Calls.length = 0;
    const l2 = post({
      type: 'create_private_league',
      participantId: 'p_multi_sync',
      nickname: 'NickV2',
      leagueName: 'Sync League 2',
      utcDate: todayUtc,
      entries: [],
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(l2.status, 'success');
    const code2 = l2.league.code;

    // Only 1 in-lock batchGet (Leagues + Members) and 0 post-lock batchGet; 1 post-lock get (Daily_Leaderboard_Entries)
    const createPostLockReads = taggedV4Reads.filter((r) => !r.lockHeld);
    assert.strictEqual(
      createPostLockReads.filter((r) => r.method === 'batchGet').length,
      0,
      'create_private_league with empty entries must execute 0 post-lock batchGet calls'
    );
    assert.strictEqual(
      createPostLockReads.filter((r) => r.method === 'get').length,
      1,
      'create_private_league with empty entries must execute 1 post-lock Values.get (Daily_Leaderboard_Entries)'
    );
    assert.strictEqual(
      taggedV4Reads.filter((r) => r.lockHeld).length,
      1,
      'create_private_league must incur 0 extra in-lock reads for nickname sync'
    );

    // League 1 daily & weekly caches must be invalidated immediately even with empty entries
    assert.strictEqual(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`), false);
    assert.strictEqual(cacheStore.has(`priv_league_v1_${code1}_weekly_${todayUtc}`), false);

    // League 1 member row must have NickV2 and Joined At > olderIso, so older NickV1 daily row doesn't override it
    const l1RowAfterCreate = sheets
      .get('Private_League_Members')
      ._rows.find((r) => r[0] === code1 && r[1] === 'p_multi_sync');
    assert.strictEqual(l1RowAfterCreate[2], 'NickV2');
    assert.ok(Date.parse(String(l1RowAfterCreate[3])) > Date.parse(olderIso));

    const l1SnapAfterCreate = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_multi_sync',
    });
    assert.strictEqual(l1SnapAfterCreate.me.nickname, 'NickV2');
    assert.strictEqual(l1SnapAfterCreate.me.totalPoints, 60);

    // 3. Join League 3 (created by another host) as NickV3 with EMPTY entries
    const l3 = post({
      type: 'create_private_league',
      participantId: 'p_host_3',
      nickname: 'HostThree',
      leagueName: 'Sync League 3',
    });
    const code3 = l3.league.code;

    // Warm League 1 & League 2 caches
    get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code1,
      participantId: 'p_multi_sync',
    });
    get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code2,
      participantId: 'p_multi_sync',
    });
    assert.ok(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`));
    assert.ok(cacheStore.has(`priv_league_v1_${code2}_daily_${todayUtc}`));

    taggedV4Reads.length = 0;
    const j3 = post({
      type: 'join_private_league',
      participantId: 'p_multi_sync',
      nickname: 'NickV3',
      leagueCode: code3,
      utcDate: todayUtc,
      entries: [],
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(j3.status, 'success');
    assert.strictEqual(
      taggedV4Reads.filter((r) => r.lockHeld).length,
      1,
      'join_private_league must incur 0 extra in-lock reads for nickname sync'
    );
    assert.strictEqual(cacheStore.has(`priv_league_v1_${code1}_daily_${todayUtc}`), false);
    assert.strictEqual(cacheStore.has(`priv_league_v1_${code2}_daily_${todayUtc}`), false);

    for (const code of [code1, code2, code3]) {
      const mRow = sheets
        .get('Private_League_Members')
        ._rows.find((r) => r[0] === code && r[1] === 'p_multi_sync');
      assert.strictEqual(
        mRow[2],
        'NickV3',
        `Expected NickV3 in Private_League_Members for ${code}`
      );
      const snap = get({
        action: 'get_daily_leaderboard',
        period: 'daily',
        leagueCode: code,
        participantId: 'p_multi_sync',
      });
      assert.strictEqual(snap.me.nickname, 'NickV3', `Expected NickV3 in snapshot for ${code}`);
    }

    // 4. Rejoin League 3 (alreadyMember: true) as NickV4 WITH entries -> 0 post-lock reads and all 3 leagues synced
    taggedV4Reads.length = 0;
    const j3WithEntries = post({
      type: 'join_private_league',
      participantId: 'p_multi_sync',
      nickname: 'NickV4',
      leagueCode: code3,
      utcDate: todayUtc,
      entries: [{ gameId: 'top_scorers', score: 9, maxScore: 10 }],
      includeSnapshotPeriod: 'daily',
    });
    assert.strictEqual(j3WithEntries.status, 'success');
    assert.strictEqual(j3WithEntries.alreadyMember, true);
    assert.strictEqual(j3WithEntries.snapshot.me.nickname, 'NickV4');
    assert.strictEqual(
      taggedV4Reads.filter((r) => !r.lockHeld).length,
      0,
      'join_private_league with entries must execute 0 post-lock Sheets v4 reads'
    );

    for (const code of [code1, code2, code3]) {
      const mRow = sheets
        .get('Private_League_Members')
        ._rows.find((r) => r[0] === code && r[1] === 'p_multi_sync');
      assert.strictEqual(mRow[2], 'NickV4');
      const snap = get({
        action: 'get_daily_leaderboard',
        period: 'daily',
        leagueCode: code,
        participantId: 'p_multi_sync',
      });
      assert.strictEqual(snap.me.nickname, 'NickV4');
    }

    // Inactive ('left') row must remain untouched
    const leftRow = sheets
      .get('Private_League_Members')
      ._rows.find((r) => r[0] === codeLeft && r[1] === 'p_multi_sync');
    assert.strictEqual(leftRow[4], 'left');
    assert.strictEqual(leftRow[2], 'NickV1', 'Inactive left member row must not be modified');
  });

  await test('Private League Head-to-Head: server computes caller-scoped W-D-L, netPoints, per-game breakdown, and hides participantId', () => {
    const { get, post } = createGasSandbox();
    const todayUtc = new Date().toISOString().slice(0, 10);

    // Create private league with Alice, Bob, and Carol
    const created = post({
      type: 'create_private_league',
      participantId: 'p_h2h_alice',
      nickname: 'Alice',
      leagueName: 'H2H Rivals',
      utcDate: todayUtc,
      entries: [
        { gameId: 'top_transfers', score: 10, maxScore: 10 },
        { gameId: 'club_connect', score: 8, maxScore: 10 },
        { gameId: 'passport_fc', score: 6, maxScore: 10 },
      ],
    });
    assert.strictEqual(created.status, 'success');
    const code = created.league.code;

    post({
      type: 'join_private_league',
      participantId: 'p_h2h_bob',
      nickname: 'Bob',
      leagueCode: code,
      utcDate: todayUtc,
      entries: [
        { gameId: 'top_transfers', score: 8, maxScore: 10 }, // Alice wins (100 vs 80)
        { gameId: 'club_connect', score: 8, maxScore: 10 }, // Draw (80 vs 80)
        { gameId: 'passport_fc', score: 9, maxScore: 10 }, // Bob wins (60 vs 90)
      ],
    });

    post({
      type: 'join_private_league',
      participantId: 'p_h2h_carol',
      nickname: 'Carol',
      leagueCode: code,
      utcDate: todayUtc,
      entries: [
        { gameId: 'top_transfers', score: 7, maxScore: 10 }, // Alice wins (100 vs 70)
      ],
    });

    // Global leaderboard must NOT include headToHead
    const globalSnap = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_h2h_alice',
    });
    assert.strictEqual(globalSnap.status, 'success');
    assert.strictEqual(globalSnap.headToHead, undefined);

    // Private league weekly snapshot for Alice includes caller-scoped headToHead
    const aliceWeekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: code,
      participantId: 'p_h2h_alice',
    });
    assert.strictEqual(aliceWeekly.status, 'success');
    assert.ok(
      Array.isArray(aliceWeekly.headToHead),
      'Private league response must include headToHead array'
    );
    assert.strictEqual(aliceWeekly.headToHead.length, 2, 'Alice has 2 rivals (Bob and Carol)');

    const vsBob = aliceWeekly.headToHead.find((r) => r.nickname === 'Bob');
    assert.ok(vsBob, 'Must include Bob rival record');
    assert.strictEqual(vsBob.wins, 1);
    assert.strictEqual(vsBob.draws, 1);
    assert.strictEqual(vsBob.losses, 1);
    assert.strictEqual(vsBob.sharedGames, 3);
    assert.strictEqual(vsBob.netPoints, -10);
    assert.strictEqual(vsBob.games.length, 3);

    const vsCarol = aliceWeekly.headToHead.find((r) => r.nickname === 'Carol');
    assert.ok(vsCarol, 'Must include Carol rival record');
    assert.strictEqual(vsCarol.wins, 1);
    assert.strictEqual(vsCarol.draws, 0);
    assert.strictEqual(vsCarol.losses, 0);
    assert.strictEqual(vsCarol.sharedGames, 1);
    assert.strictEqual(vsCarol.netPoints, 30);

    // Privacy: no raw participantId anywhere in headToHead
    const serialized = JSON.stringify(aliceWeekly.headToHead);
    assert.strictEqual(
      serialized.includes('p_h2h_'),
      false,
      'headToHead must never expose raw participantId'
    );

    // Bob's perspective mirrors Alice's record (+10 netPoints vs Alice)
    const bobDaily = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      leagueCode: code,
      participantId: 'p_h2h_bob',
    });
    assert.strictEqual(bobDaily.status, 'success');
    const bobVsAlice = bobDaily.headToHead.find((r) => r.nickname === 'Alice');
    assert.strictEqual(bobVsAlice.wins, 1);
    assert.strictEqual(bobVsAlice.draws, 1);
    assert.strictEqual(bobVsAlice.losses, 1);
    assert.strictEqual(bobVsAlice.netPoints, 10);
  });

  await test('Client: Leaderboard & Private League WhatsApp share preserves window receiver, clears opener, and falls back to clipboard/manual toast when blocked', async () => {
    const { ctx, localStorage } = createMiniDom('en');
    ctx.location.hostname = 'playmaker.best';
    localStorage.setItem('playmaker_cookie_consent', 'granted');
    localStorage.setItem(
      'fa_cookie_consent_v1',
      JSON.stringify({ essential: true, analytics: true, timestamp: Date.now() })
    );
    localStorage.setItem(
      'fa_private_leagues_v1',
      JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-26' }])
    );

    const trackedEvents = [];
    ctx.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') trackedEvents.push({ eventName, params });
    };

    const toasts = [];
    const toastContainer = ctx.document.createElement('div');
    toastContainer.id = 'fa-toast-container';
    const origAppendToast = toastContainer.appendChild.bind(toastContainer);
    toastContainer.appendChild = (item) => {
      toasts.push({ msg: item.textContent, className: item.className });
      return origAppendToast(item);
    };
    ctx.document.body.appendChild(toastContainer);

    const clipboardWrites = [];
    let failClipboard = false;
    ctx.navigator.clipboard = {
      writeText: async (txt) => {
        if (failClipboard) throw new Error('NotAllowedError');
        clipboardWrites.push(txt);
      },
    };
    ctx.document.execCommand = () => false;

    const ui = ctx.FootyUI;
    ui._resetDailyLeaderboardStateForTest();

    const snapshot = {
      status: 'success',
      period: 'daily',
      maxGames: 12,
      totalPlayers: 42,
      entries: [{ rank: 1, nickname: 'GoalPoacher', gamesCompleted: 9, totalPoints: 860 }],
      me: { rank: 1, nickname: 'GoalPoacher', gamesCompleted: 9, totalPoints: 860 },
    };

    // 1. Happy path without opts.openImpl: strict Window receiver + no features + opener cleared
    const popups = [];
    const vmWindow = vm.runInContext('window', ctx);
    ctx.open = function (u, target, features) {
      assert.strictEqual(this, vmWindow, 'window.open must be called on window receiver');
      assert.strictEqual(target, '_blank');
      assert.strictEqual(features, undefined, 'Must not pass noopener,noreferrer');
      assert.ok(String(u).startsWith('https://wa.me/?text='));
      const popup = { closed: false, opener: vmWindow };
      popups.push(popup);
      return popup;
    };

    const okGlobal = ui.shareGlobalLeaderboardRankWhatsApp({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lb_card',
    });
    assert.strictEqual(okGlobal.method, 'whatsapp');
    assert.strictEqual(okGlobal.opened, true);
    assert.strictEqual(popups[0].opener, null);
    assert.ok(
      trackedEvents.some(
        (e) => e.eventName === 'daily_leaderboard_shared' && e.params.method === 'whatsapp'
      )
    );

    const okInvite = ui.sharePrivateLeagueInviteWhatsApp({
      scope: 'K7P9M2',
      lang: 'en',
      shareSurface: 'lb_modal_invite_bar',
    });
    assert.strictEqual(okInvite.method, 'whatsapp');
    assert.strictEqual(okInvite.opened, true);
    assert.strictEqual(popups[1].opener, null);
    assert.ok(
      trackedEvents.some(
        (e) => e.eventName === 'daily_leaderboard_invite_clicked' && e.params.method === 'whatsapp'
      )
    );

    // 2. Blocked popup (returns null) -> clipboard copy succeeds, info toast, popup_blocked_clipboard
    trackedEvents.length = 0;
    toasts.length = 0;
    clipboardWrites.length = 0;
    ctx.open = function () {
      assert.strictEqual(this, vmWindow, 'window.open must still use window receiver when blocked');
      return null;
    };

    const blockedGlobal = ui.shareGlobalLeaderboardRankWhatsApp({
      snapshot,
      period: 'daily',
      lang: 'en',
      shareSurface: 'lb_card',
    });
    assert.strictEqual(blockedGlobal.method, 'popup_blocked');
    assert.strictEqual(blockedGlobal.opened, false);
    assert.strictEqual(
      trackedEvents.length,
      0,
      'Must not log whatsapp event synchronously when popup is blocked'
    );
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(clipboardWrites.length, 1);
    assert.strictEqual(clipboardWrites[0], blockedGlobal.text);
    assert.strictEqual(toasts.length, 1);
    assert.ok(
      toasts[0].className.includes('fa-toast-info'),
      'Blocked clipboard fallback uses info toast'
    );
    assert.ok(toasts[0].msg.includes('Pop-up blocked'), `Unexpected toast: ${toasts[0].msg}`);
    assert.strictEqual(trackedEvents.length, 1);
    assert.strictEqual(trackedEvents[0].eventName, 'daily_leaderboard_shared');
    assert.strictEqual(trackedEvents[0].params.method, 'popup_blocked_clipboard');
    assert.strictEqual(trackedEvents[0].params.outcome_reason, 'popup_blocked');

    // 3. Throwing window.open + clipboard failure -> error toast, popup_blocked_manual_copy, no private code leak
    trackedEvents.length = 0;
    toasts.length = 0;
    failClipboard = true;
    ctx.open = function () {
      throw new Error('Blocked by browser');
    };

    const blockedInvite = ui.sharePrivateLeagueInviteWhatsApp({
      scope: 'K7P9M2',
      lang: 'es',
      shareSurface: 'lb_modal_invite_bar',
    });
    assert.strictEqual(blockedInvite.method, 'popup_blocked');
    assert.strictEqual(blockedInvite.opened, false);
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(toasts.length, 1);
    assert.ok(
      toasts[0].className.includes('fa-toast-error'),
      'Manual copy fallback uses error toast'
    );
    assert.ok(
      toasts[0].msg.includes('Ventana bloqueada'),
      `Expected ES toast, got: ${toasts[0].msg}`
    );
    assert.strictEqual(trackedEvents.length, 1);
    assert.strictEqual(trackedEvents[0].eventName, 'daily_leaderboard_invite_clicked');
    assert.strictEqual(trackedEvents[0].params.method, 'popup_blocked_manual_copy');
    assert.strictEqual(trackedEvents[0].params.outcome_reason, 'popup_blocked');
    assert.ok(
      !JSON.stringify(trackedEvents[0].params).includes('K7P9M2'),
      'Blocked private league invite analytics must never leak invite code'
    );
  });

  await test('Client: _formatErrorMessage returns action-specific EN/ES/PT copy and preserves rate_limited + validation codes', async () => {
    const expectedByContext = {
      default: {
        en: 'Could not load global standings right now.',
        es: 'No se pudo cargar la clasificación global ahora mismo.',
        pt: 'Não foi possível carregar a classificação global agora.',
      },
      load_global_standings: {
        en: 'Could not load global standings right now.',
        es: 'No se pudo cargar la clasificación global ahora mismo.',
        pt: 'Não foi possível carregar a classificação global agora.',
      },
      load_private_standings: {
        en: 'Could not load league standings right now.',
        es: 'No se pudo cargar la clasificación de esta liga ahora mismo.',
        pt: 'Não foi possível carregar a classificação desta liga agora.',
      },
      create_league: {
        en: 'Could not create your private league right now. Check your connection and try again.',
        es: 'No se pudo crear tu liga privada ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        pt: 'Não foi possível criar sua liga privada agora. Verifique sua conexão e tente novamente.',
      },
      join_league: {
        en: 'Could not join this league right now. Check your connection and try again.',
        es: 'No se pudo unir a esta liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        pt: 'Não foi possível entrar nesta liga agora. Verifique sua conexão e tente novamente.',
      },
      leave_league: {
        en: 'Could not leave this league right now. Please try again.',
        es: 'No se pudo salir de esta liga ahora mismo. Inténtalo de nuevo.',
        pt: 'Não foi possível sair desta liga agora. Tente novamente.',
      },
      preview_league: {
        en: 'Could not load this league invite right now. Check your connection and try again.',
        es: 'No se pudo cargar esta invitación de liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        pt: 'Não foi possível carregar este convite de liga agora. Verifique sua conexão e tente novamente.',
      },
      submit_score: {
        en: 'Could not save your score right now. Check your connection and try again.',
        es: 'No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        pt: 'Não foi possível salvar sua pontuação agora. Verifique sua conexão e tente novamente.',
      },
    };

    const failurePayloads = [
      { status: 'error', code: 'network_error' },
      { status: 'error', httpStatus: 500, message: 'Internal Server Error' },
    ];

    for (const lang of ['en', 'es', 'pt']) {
      const { ctx } = createMiniDom(lang);
      const ui = ctx.FootyUI;
      assert.strictEqual(typeof ui._formatErrorMessage, 'function');

      for (const [ctxName, expectedMap] of Object.entries(expectedByContext)) {
        const actionContext = ctxName === 'default' ? undefined : ctxName;
        for (const errPayload of failurePayloads) {
          assert.strictEqual(
            ui._formatErrorMessage(errPayload, lang, actionContext),
            expectedMap[lang],
            `Mismatch for lang=${lang}, context=${ctxName}, err=${JSON.stringify(errPayload)}`
          );
        }
      }

      // Rate-limit and all six validation error codes must take precedence over actionContext
      const rateMsg = ui._formatErrorMessage(
        { status: 'rate_limited', retryAfterSec: 45 },
        lang,
        'create_league'
      );
      assert.ok(rateMsg.includes('45'), `Expected retry seconds in rate_limited msg: ${rateMsg}`);

      const validationCodes = [
        'league_not_found',
        'league_full',
        'max_leagues_reached',
        'invalid_league_code',
        'invalid_league_name',
        'invalid_nickname',
      ];
      for (const code of validationCodes) {
        const msg = ui._formatErrorMessage({ status: 'error', code }, lang, 'join_league');
        assert.notStrictEqual(
          msg,
          expectedByContext.join_league[lang],
          `Validation code ${code} must not fall back to join_league generic error`
        );
        assert.notStrictEqual(
          msg,
          expectedByContext.load_global_standings[lang],
          `Validation code ${code} must not fall back to global standings error`
        );
        assert.ok(msg.length > 0, `Validation code ${code} must return non-empty copy`);
      }
    }
  });

  await test('Client: H2H lobby card, modal, expanded rival row, and share output interpolate cleanly across EN, ES, and PT with zero raw placeholders or duplicated prefixes', async () => {
    const h2hSnapshot = {
      status: 'success',
      period: 'weekly',
      utcDate: '2026-12-31',
      maxGames: 84,
      totalPlayers: 6,
      league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 6 },
      me: { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 14, totalPoints: 1180, isMe: true },
      entries: [
        { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 14, totalPoints: 1180, isMe: true },
        { rank: 2, nickname: 'FalseNine', gamesCompleted: 12, totalPoints: 1020, isMe: false },
      ],
      headToHead: [
        {
          nickname: 'FalseNine',
          wins: 3,
          draws: 1,
          losses: 1,
          sharedGames: 5,
          netPoints: 45,
          games: [
            {
              gameId: 'top_transfers',
              utcDate: '2026-12-31',
              myPoints: 90,
              rivalPoints: 70,
              outcome: 'win',
            },
          ],
        },
        {
          nickname: 'Libero08',
          wins: 2,
          draws: 0,
          losses: 1,
          sharedGames: 3,
          netPoints: 30,
          games: [
            {
              gameId: 'player_chain',
              utcDate: '2026-12-31',
              myPoints: 100,
              rivalPoints: 70,
              outcome: 'win',
            },
          ],
        },
      ],
    };

    const expectedByLang = {
      en: {
        subtitle: 'Private League · 6 members · Rolling 7-day rivalries',
        prefixRe: /private league/gi,
        summary: 'Your 7-Day Rivalry Record: 5W - 1D - 2L across 8 shared puzzles',
        youVs: 'You 90 vs 70',
        shareHeadline: 'Head-to-Head',
        shareRecord: '5W - 1D - 2L',
        shareBtn: 'Share H2H Record',
        pngBtn: 'Weekly PNG',
      },
      es: {
        subtitle: 'Liga privada · 6 miembros · Rivalidades de 7 días',
        prefixRe: /liga privada/gi,
        summary: 'Tu historial en 7 días: 5V - 1E - 2D en 8 retos compartidos',
        youVs: 'Tú 90 vs 70',
        shareHeadline: 'Cara a cara',
        shareRecord: '5V - 1E - 2D',
        shareBtn: 'Compartir Cara a Cara',
        pngBtn: 'PNG Semanal',
      },
      pt: {
        subtitle: 'Liga privada · 6 membros · Rivalidades de 7 dias',
        prefixRe: /liga privada/gi,
        summary: 'Seu histórico de 7 dias: 5V - 1E - 2D em 8 jogos em comum',
        youVs: 'Você 90 x 70',
        shareHeadline: 'Confronto direto',
        shareRecord: '5V - 1E - 2D',
        shareBtn: 'Compartilhar Confronto',
        pngBtn: 'PNG Semanal',
      },
    };

    for (const lang of ['en', 'es', 'pt']) {
      const { ctx, localStorage, elMap, lbSection } = createMiniDom(lang);
      const tabH2H = ctx.document.createElement('button');
      tabH2H.id = 'fa-lb-tab-h2h';
      tabH2H.setAttribute('role', 'tab');
      tabH2H.setAttribute('data-lb-period', 'h2h');
      lbSection.appendChild(tabH2H);
      elMap['fa-lb-tab-h2h'] = tabH2H;

      localStorage.setItem('fa_daily_lb_nickname', 'TikiTaka99');
      localStorage.setItem(
        'fa_private_leagues_v1',
        JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-26' }])
      );
      localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');

      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();

      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => h2hSnapshot,
      });

      await ui.initDailyLeaderboardLobby({
        lang,
        fetchImpl: mockFetch,
        apiUrl: 'https://mock.test/api',
      });

      // Switch to Head-to-Head tab on the lobby card
      await tabH2H.click();

      const exp = expectedByLang[lang];
      const lobbySubtitle = elMap['fa-lb-subtitle'].textContent;
      assert.strictEqual(
        lobbySubtitle,
        exp.subtitle,
        `[${lang}] Lobby H2H subtitle mismatch: ${lobbySubtitle}`
      );
      assert.strictEqual(
        (lobbySubtitle.match(exp.prefixRe) || []).length,
        1,
        `[${lang}] Lobby H2H subtitle must not duplicate Private League prefix: ${lobbySubtitle}`
      );
      assert.strictEqual(
        /\{[^}]+\}/.test(lobbySubtitle),
        false,
        `[${lang}] Lobby H2H subtitle must contain zero raw placeholders: ${lobbySubtitle}`
      );

      // Expand FalseNine rival row via delegated click on lobby card
      const toggleTarget = ctx.document.createElement('tr');
      toggleTarget.setAttribute('data-lb-h2h-toggle', 'FalseNine');
      lbSection.dispatchEvent({ type: 'click', target: toggleTarget });

      const lobbyTableHtml = elMap['fa-lb-preview-table-wrap'].innerHTML;
      assert.ok(
        lobbyTableHtml.includes(exp.summary),
        `[${lang}] Lobby H2H summary missing expected copy: ${lobbyTableHtml}`
      );
      assert.ok(
        lobbyTableHtml.includes(exp.youVs),
        `[${lang}] Lobby H2H expanded row missing expected vs copy: ${lobbyTableHtml}`
      );
      assert.strictEqual(
        /\{[^}]+\}/.test(lobbyTableHtml),
        false,
        `[${lang}] Lobby H2H table HTML must contain zero raw placeholders: ${lobbyTableHtml}`
      );

      const personalBarHtml = elMap['fa-lb-personal-bar'].innerHTML;
      assert.ok(
        personalBarHtml.includes(exp.shareBtn),
        `[${lang}] Lobby H2H share button should clearly label H2H share: ${personalBarHtml}`
      );
      assert.ok(
        personalBarHtml.includes(exp.pngBtn),
        `[${lang}] Lobby H2H PNG button should clearly label Weekly PNG: ${personalBarHtml}`
      );

      // Open full modal while on H2H tab with rival expanded
      ui.openDailyLeaderboardModal({ lang, fetchImpl: mockFetch, apiUrl: 'https://mock.test/api' });
      const modalSubtitle = ctx.document.getElementById('fa-lb-modal-subtitle').textContent;
      assert.strictEqual(
        modalSubtitle,
        exp.subtitle,
        `[${lang}] Modal H2H subtitle mismatch: ${modalSubtitle}`
      );
      assert.strictEqual(
        (modalSubtitle.match(exp.prefixRe) || []).length,
        1,
        `[${lang}] Modal H2H subtitle must not duplicate Private League prefix: ${modalSubtitle}`
      );
      assert.strictEqual(
        /\{[^}]+\}/.test(modalSubtitle),
        false,
        `[${lang}] Modal H2H subtitle must contain zero raw placeholders: ${modalSubtitle}`
      );

      const modalBodyHtml = ctx.document.getElementById('fa-lb-modal-body').innerHTML;
      assert.ok(
        modalBodyHtml.includes(exp.summary),
        `[${lang}] Modal H2H summary missing expected copy: ${modalBodyHtml}`
      );
      assert.ok(
        modalBodyHtml.includes(exp.youVs),
        `[${lang}] Modal H2H expanded row missing expected vs copy: ${modalBodyHtml}`
      );
      assert.strictEqual(
        /\{[^}]+\}/.test(modalBodyHtml),
        false,
        `[${lang}] Modal H2H body HTML must contain zero raw placeholders: ${modalBodyHtml}`
      );

      // Verify H2H share text and WhatsApp share output when on H2H tab
      const clipboardWrites = [];
      ctx.navigator.clipboard = {
        writeText: async (txt) => {
          clipboardWrites.push(txt);
        },
      };
      const shareRes = await ui.shareGlobalLeaderboardRankText({ lang, forceClipboard: true });
      assert.ok(
        shareRes.text.includes(exp.shareHeadline),
        `[${lang}] H2H share text should include H2H label: ${shareRes.text}`
      );
      assert.ok(
        shareRes.text.includes(exp.shareRecord),
        `[${lang}] H2H share text should include W-D-L record: ${shareRes.text}`
      );
      assert.ok(
        shareRes.text.includes('utm_campaign=private_league_h2h'),
        `[${lang}] H2H share URL should tag private_league_h2h campaign: ${shareRes.text}`
      );
      assert.strictEqual(
        /\{[^}]+\}/.test(shareRes.text),
        false,
        `[${lang}] H2H share text must contain zero raw placeholders: ${shareRes.text}`
      );

      const waRes = ui.shareGlobalLeaderboardRankWhatsApp({
        lang,
        openImpl: () => ({ closed: false, opener: null }),
      });
      assert.ok(
        waRes.text.includes(exp.shareRecord),
        `[${lang}] H2H WhatsApp share text should include W-D-L record: ${waRes.text}`
      );

      // Edge case: empty headToHead array falls back cleanly to Weekly standings copy with Weekly label
      const emptyH2HSnapshot = { ...h2hSnapshot, headToHead: [] };
      const fallbackShare = ui.buildPrivateLeagueShareText(emptyH2HSnapshot, h2hSnapshot.league, {
        lang,
        period: 'h2h',
      });
      assert.ok(
        !fallbackShare.includes(exp.shareHeadline),
        `[${lang}] Empty H2H fallback should not claim Head-to-Head record: ${fallbackShare}`
      );
      assert.ok(
        fallbackShare.includes('1,180') || fallbackShare.includes('1.180'),
        `[${lang}] Empty H2H fallback should include weekly standings points: ${fallbackShare}`
      );
    }

    // Edge case: memberCount undefined on H2H tab omits {count} cleanly (and works without FootyI18n too)
    for (const lang of ['en', 'es', 'pt']) {
      const { ctx, localStorage, elMap, lbSection } = createMiniDom(lang);
      const tabH2H = ctx.document.createElement('button');
      tabH2H.id = 'fa-lb-tab-h2h';
      tabH2H.setAttribute('role', 'tab');
      tabH2H.setAttribute('data-lb-period', 'h2h');
      lbSection.appendChild(tabH2H);
      elMap['fa-lb-tab-h2h'] = tabH2H;

      localStorage.setItem('fa_daily_lb_nickname', 'TikiTaka99');
      localStorage.setItem(
        'fa_private_leagues_v1',
        JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-26' }])
      );
      localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');

      const ui = ctx.FootyUI;
      ui._resetDailyLeaderboardStateForTest();

      const noCountSnapshot = {
        status: 'success',
        period: 'weekly',
        utcDate: '2026-12-31',
        maxGames: 84,
        league: { code: 'K7P9M2', name: 'Sunday 5-a-Side' },
        me: h2hSnapshot.me,
        entries: h2hSnapshot.entries,
        headToHead: h2hSnapshot.headToHead,
      };
      await ui.initDailyLeaderboardLobby({
        lang,
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => noCountSnapshot }),
        apiUrl: 'https://mock.test/api',
      });
      await tabH2H.click();

      const sub = elMap['fa-lb-subtitle'].textContent;
      assert.strictEqual(
        /\{[^}]+\}/.test(sub),
        false,
        `[${lang}] H2H subtitle with undefined memberCount must not emit raw placeholder: ${sub}`
      );
      assert.strictEqual(
        (sub.match(/private league|liga privada/gi) || []).length,
        1,
        `[${lang}] H2H subtitle with undefined memberCount must not duplicate prefix: ${sub}`
      );

      // Also verify fallback when FootyI18n is unavailable
      ctx.FootyI18n = undefined;
      ui.openDailyLeaderboardModal({ lang });
      const fallbackBody = ctx.document.getElementById('fa-lb-modal-body').innerHTML;
      assert.strictEqual(
        /\{[^}]+\}/.test(fallbackBody),
        false,
        `[${lang}] H2H modal body without FootyI18n must not emit raw placeholders: ${fallbackBody}`
      );
    }
  });

  await test('GAS: accepts 13-game and 14-game daily batches, rejects >14 entries, and derives daily/weekly/all-time snapshot caps', () => {
    const { post, get, ctx } = createGasSandbox();
    const expectedMaxGames = Object.keys(ctx.OPEN_CHALLENGE_GAME_RULES).length;
    assert.strictEqual(expectedMaxGames, 14);
    assert.strictEqual(ctx.DAILY_LEADERBOARD_MAX_GAMES, expectedMaxGames);
    assert.strictEqual(ctx.DAILY_LEADERBOARD_MAX_POINTS, expectedMaxGames * 100);

    const all14 = [
      { gameId: 'top_transfers', score: 10 },
      { gameId: 'transfer_destination', score: 10 },
      { gameId: 'top_scorers', score: 10 },
      { gameId: 'club_connect', score: 1, maxScore: 5, won: true },
      { gameId: 'player_chain', score: 8 },
      { gameId: 'played_with', score: 5 },
      { gameId: 'passport_fc', score: 6 },
      { gameId: 'this_and_that', score: 12 },
      { gameId: 'anyone_but', score: 60 },
      { gameId: 'linem_up', score: 11 },
      { gameId: 'teammates', score: 10 },
      { gameId: 'more_or_less', score: 10 },
      { gameId: 'footy_grid', score: 9 },
      { gameId: 'career_flight', score: 5 },
    ];

    // 13-game batch succeeds
    const sub13 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch13_user',
      nickname: 'ThirteenWin',
      entries: all14.slice(0, 13),
    });
    assert.strictEqual(sub13.status, 'success');
    assert.strictEqual(sub13.upserted, 13);

    // 14-game batch succeeds
    const sub14 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch14_user',
      nickname: 'FullSweep14',
      entries: all14,
    });
    assert.strictEqual(sub14.status, 'success');
    assert.strictEqual(sub14.upserted, 14);

    // 15-game batch (> Object.keys(OPEN_CHALLENGE_GAME_RULES).length) rejected with invalid_entries
    const sub15 = post({
      type: 'submit_daily_leaderboard_score',
      url: 'https://playmaker.best/',
      participantId: 'p_batch15_user',
      nickname: 'TooMany15',
      entries: [...all14, { gameId: 'top_transfers', score: 10 }],
    });
    assert.strictEqual(sub15.status, 'error');
    assert.strictEqual(sub15.code, 'invalid_entries');
    assert.ok(/too many entries/i.test(sub15.message));

    const daily = get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'p_batch14_user',
    });
    assert.strictEqual(daily.maxGames, 14);
    assert.strictEqual(daily.maxPoints, 1400);
    assert.strictEqual(daily.me.gamesCompleted, 14);
    assert.strictEqual(daily.me.totalPoints, 1400);

    const weekly = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      participantId: 'p_batch14_user',
    });
    assert.strictEqual(weekly.maxGames, 98);
    assert.strictEqual(weekly.maxPoints, 9800);

    const allTime = get({
      action: 'get_daily_leaderboard',
      period: 'all_time',
      participantId: 'p_batch14_user',
    });
    assert.strictEqual(allTime.maxGames, null);
    assert.strictEqual(allTime.maxPoints, null);
  });

  await test('GAS Private Leagues: create and join accept 13-game and 14-game daily batches and reject >14 entries', () => {
    const { post, get } = createGasSandbox();
    const all14 = [
      { gameId: 'top_transfers', score: 10 },
      { gameId: 'transfer_destination', score: 10 },
      { gameId: 'top_scorers', score: 10 },
      { gameId: 'club_connect', score: 1, maxScore: 5, won: true },
      { gameId: 'player_chain', score: 8 },
      { gameId: 'played_with', score: 5 },
      { gameId: 'passport_fc', score: 6 },
      { gameId: 'this_and_that', score: 12 },
      { gameId: 'anyone_but', score: 60 },
      { gameId: 'linem_up', score: 11 },
      { gameId: 'teammates', score: 10 },
      { gameId: 'more_or_less', score: 10 },
      { gameId: 'footy_grid', score: 9 },
      { gameId: 'career_flight', score: 5 },
    ];

    const created = post({
      type: 'create_private_league',
      url: 'https://playmaker.best/',
      participantId: 'p_pl_creator14',
      nickname: 'Creator14',
      leagueName: 'Full Sweep League',
      entries: all14,
    });
    assert.strictEqual(created.status, 'success', JSON.stringify(created));
    assert.ok(created.league && created.league.code);
    assert.strictEqual(created.snapshot.maxGames, 14);
    assert.strictEqual(created.snapshot.maxPoints, 1400);
    assert.strictEqual(created.snapshot.me.gamesCompleted, 14);
    assert.strictEqual(created.snapshot.me.totalPoints, 1400);

    const joined = post({
      type: 'join_private_league',
      url: 'https://playmaker.best/',
      participantId: 'p_pl_joiner13',
      nickname: 'Joiner13',
      leagueCode: created.league.code,
      entries: all14.slice(0, 13),
    });
    assert.strictEqual(joined.status, 'success', JSON.stringify(joined));
    assert.strictEqual(joined.snapshot.maxGames, 14);
    assert.strictEqual(joined.snapshot.maxPoints, 1400);
    assert.strictEqual(joined.snapshot.me.gamesCompleted, 13);
    assert.strictEqual(joined.snapshot.me.totalPoints, 1300);

    const weeklyLeague = get({
      action: 'get_daily_leaderboard',
      period: 'weekly',
      leagueCode: created.league.code,
      participantId: 'p_pl_creator14',
    });
    assert.strictEqual(weeklyLeague.maxGames, 98);
    assert.strictEqual(weeklyLeague.maxPoints, 9800);

    const tooManyCreate = post({
      type: 'create_private_league',
      url: 'https://playmaker.best/',
      participantId: 'p_pl_toomany15',
      nickname: 'TooMany15',
      leagueName: 'Invalid Batch League',
      entries: [...all14, { gameId: 'top_transfers', score: 10 }],
    });
    assert.strictEqual(tooManyCreate.status, 'error');
    assert.strictEqual(tooManyCreate.code, 'invalid_entries');
  });

  await test('Client: derived 14/98 fallbacks, EN/ES/PT share & invite copy, and registry key parity across GAS and client', () => {
    // 1. Key parity across GAMES_REGISTRY, DAILY_LEADERBOARD_GAME_RULES, and OPEN_CHALLENGE_GAME_RULES
    const { ctx: gasCtx } = createGasSandbox();
    const gasRuleKeys = Object.keys(gasCtx.OPEN_CHALLENGE_GAME_RULES).sort();

    const { ctx: clientCtx } = createMiniDom('en');
    const registryKeys = clientCtx.FootyUI.GAMES_REGISTRY.map((g) => g.id).sort();
    assert.deepStrictEqual(
      registryKeys,
      gasRuleKeys,
      'GAMES_REGISTRY and OPEN_CHALLENGE_GAME_RULES must have identical game keys'
    );

    const lbSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'leaderboard.js'),
      'utf8'
    );
    const rulesBlock = lbSrc.match(/const DAILY_LEADERBOARD_GAME_RULES = \{([\s\S]*?)\};/);
    assert.ok(rulesBlock, 'DAILY_LEADERBOARD_GAME_RULES must exist in leaderboard.js');
    const clientRuleKeys = [...rulesBlock[1].matchAll(/^\s*([a-z0-9_]+)\s*:/gm)]
      .map((m) => m[1])
      .sort();
    assert.deepStrictEqual(
      clientRuleKeys,
      gasRuleKeys,
      'DAILY_LEADERBOARD_GAME_RULES and OPEN_CHALLENGE_GAME_RULES must have identical game keys'
    );

    // 2. EN/ES/PT Global & Private League share + invite copy and scorecard payload fallbacks (no maxGames in snapshot)
    for (const lang of ['en', 'es', 'pt']) {
      const { ctx } = createMiniDom(lang);
      const ui = ctx.FootyUI;

      const globalInvite = ui.buildGlobalLeaderboardInviteText({ lang });
      assert.ok(
        globalInvite.includes('14'),
        `[${lang}] Global invite text should mention 14 daily games: ${globalInvite}`
      );
      assert.ok(
        !/\b12\b/.test(globalInvite),
        `[${lang}] Global invite text must not contain stale 12: ${globalInvite}`
      );

      const privateInvite = ui.buildPrivateLeagueInviteText(
        { code: 'K7P9M2', name: 'Sunday 5-a-Side' },
        { lang }
      );
      assert.ok(
        privateInvite.includes('14'),
        `[${lang}] Private league invite text should mention 14 daily games: ${privateInvite}`
      );
      assert.ok(
        !/\b12\b/.test(privateInvite),
        `[${lang}] Private league invite text must not contain stale 12: ${privateInvite}`
      );

      const dailyShare = ui.buildGlobalLeaderboardShareText(
        {
          period: 'daily',
          me: { rank: 1, nickname: 'FullSweep14', gamesCompleted: 14, totalPoints: 1400 },
        },
        { lang }
      );
      assert.ok(
        dailyShare.includes('14/14'),
        `[${lang}] Daily global share fallback should show 14/14: ${dailyShare}`
      );

      const weeklyShare = ui.buildGlobalLeaderboardShareText(
        {
          period: 'weekly',
          me: { rank: 2, nickname: 'FullSweep14', gamesCompleted: 80, totalPoints: 7600 },
        },
        { lang }
      );
      assert.ok(
        weeklyShare.includes('80/98'),
        `[${lang}] Weekly global share fallback should show 80/98: ${weeklyShare}`
      );

      const allTimeShare = ui.buildGlobalLeaderboardShareText(
        {
          period: 'all_time',
          me: { rank: 3, nickname: 'FullSweep14', gamesCompleted: 210, totalPoints: 18900 },
        },
        { lang }
      );
      assert.ok(
        !allTimeShare.includes('/14') && !allTimeShare.includes('/98'),
        `[${lang}] All-Time global share must remain uncapped: ${allTimeShare}`
      );

      const privateDailyShare = ui.buildPrivateLeagueShareText(
        {
          period: 'daily',
          me: { rank: 1, nickname: 'FullSweep14', gamesCompleted: 14, totalPoints: 1400 },
        },
        { code: 'K7P9M2', name: 'Sunday 5-a-Side' },
        { lang }
      );
      assert.ok(
        privateDailyShare.includes('14/14'),
        `[${lang}] Private daily share fallback should show 14/14: ${privateDailyShare}`
      );

      const dailyPayload = ui.buildGlobalLeaderboardScorecardPayload({ period: 'daily' }, { lang });
      assert.strictEqual(dailyPayload.maxGames, 14);
      const weeklyPayload = ui.buildGlobalLeaderboardScorecardPayload(
        { period: 'weekly' },
        { lang }
      );
      assert.strictEqual(weeklyPayload.maxGames, 98);
      const allTimePayload = ui.buildGlobalLeaderboardScorecardPayload(
        { period: 'all_time' },
        { lang }
      );
      assert.strictEqual(allTimePayload.maxGames, null);
    }
  });

  console.log(`\nAll ${passed} Daily & Weekly Leaderboard tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
