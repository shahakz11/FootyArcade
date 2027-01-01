'use strict';

/**
 * Automated tests for the multi-player Open Challenge feature:
 * 1. Google Apps Script backend (create_open_challenge, submit_open_challenge_entry, get_open_challenge):
 *    - Sheet persistence, CacheService caching, idempotent participant submission
 *    - Spreadsheet formula injection neutralization (CWE-1236) & input validation
 *    - Invalid / not_found challenge ID handling
 * 2. Client runtime (games/footy-ui.js):
 *    - ID validation, shareable URL construction (EN/ES/league/localhost)
 *    - Deterministic ranking & tie-breaking (standard & lowerIsBetter modes, competition ranking 1,2,2,4)
 *    - Header button mounting, Create modal name validation, Join via ?oc= link
 *    - Returning player fast-path to Dashboard without losing entry
 *    - End-game modal integration (auto-submit, rank summary, Create CTA, existing share UX preserved)
 *    - Dashboard UI states (empty, single-player waiting, multi-player with current-player highlight & refresh)
 *    - Spanish (ES) localization
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

// ── 1. GAS Sandbox Helper ────────────────────────────────────────────────
function colLetterToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseA1Range(a1) {
  const bang = a1.indexOf('!');
  const rawSheet = bang >= 0 ? a1.slice(0, bang) : a1;
  const sheetName = rawSheet.replace(/^'|'$/g, '');
  const cellPart = bang >= 0 ? a1.slice(bang + 1) : '';
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$/i.exec(cellPart);
  if (!m) {
    return { sheetName, startCol: 0, startRow: 1, endCol: null, endRow: null };
  }
  const startCol = colLetterToIndex(m[1].toUpperCase());
  const startRow = Number(m[2]);
  const endCol = m[3] ? colLetterToIndex(m[3].toUpperCase()) : startCol;
  const endRow = m[4] ? Number(m[4]) : m[3] ? null : startRow;
  return { sheetName, startCol, startRow, endCol, endRow };
}

function createGasSandbox(opts = {}) {
  const {
    enableSheetsV4 = false,
    failSheetsV4 = false,
    enableTextFinder = false,
    spreadsheetId = 'sheet_test_123',
  } = opts;
  const sheets = new Map();
  const cacheStore = new Map();
  const cacheTtls = new Map();
  const scriptProps = new Map(Object.entries(opts.scriptProps || {}));
  const lockCalls = {
    scriptLock: 0,
    scriptRelease: 0,
    documentLock: 0,
    documentRelease: 0,
  };
  const sheetReadCounts = new Map();
  const sheetMutationStats = new Map();
  const triggers = [];
  const menuItems = [];
  const loggerMessages = [];
  const metrics = {
    spreadsheetOpens: 0,
    getDataRangeCalls: 0,
    getRangeCalls: 0,
    textFinderCalls: 0,
    cellsRead: 0,
    sheetsAppendCalls: 0,
    sheetsAppendArgs: [],
    sheetsBatchGetCalls: 0,
    sheetsBatchGetRanges: [],
    sheetAppendRowCalls: 0,
  };
  let sheetsV4ShouldFail = Boolean(failSheetsV4);

  function resetMetrics() {
    metrics.spreadsheetOpens = 0;
    metrics.getDataRangeCalls = 0;
    metrics.getRangeCalls = 0;
    metrics.textFinderCalls = 0;
    metrics.cellsRead = 0;
    metrics.sheetsAppendCalls = 0;
    metrics.sheetsAppendArgs = [];
    metrics.sheetsBatchGetCalls = 0;
    metrics.sheetsBatchGetRanges = [];
    metrics.sheetAppendRowCalls = 0;
  }

  function makeSheet(name) {
    const rows = [];
    const stats = { setValuesCalls: 0, deleteRowsCalls: 0 };
    sheetMutationStats.set(name, stats);
    const sheet = {
      _rows: rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (row) => {
        metrics.sheetAppendRowCalls += 1;
        rows.push([...row]);
      },
      getDataRange: () => ({
        getValues: () => {
          metrics.getDataRangeCalls += 1;
          for (let i = 0; i < rows.length; i++) {
            metrics.cellsRead += rows[i].length;
          }
          sheetReadCounts.set(name, (sheetReadCounts.get(name) || 0) + 1);
          return rows.map((r) => [...r]);
        },
      }),
      getRange: (startRow, startCol, numRows, numCols) => {
        metrics.getRangeCalls += 1;
        const rangeObj = {
          getValues: () => {
            sheetReadCounts.set(name, (sheetReadCounts.get(name) || 0) + 1);
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const src = rows[startRow - 1 + r] || [];
              const slice = [];
              for (let c = startCol - 1; c < startCol - 1 + numCols; c++) {
                slice.push(c < src.length ? src[c] : '');
              }
              metrics.cellsRead += slice.length;
              out.push(slice);
            }
            return out;
          },
          setValues: (values) => {
            stats.setValuesCalls += 1;
            for (let r = 0; r < values.length; r++) {
              const targetIdx = startRow - 1 + r;
              if (!rows[targetIdx]) rows[targetIdx] = [];
              for (let c = 0; c < values[r].length; c++) {
                rows[targetIdx][startCol - 1 + c] = values[r][c];
              }
            }
          },
        };
        if (enableTextFinder) {
          rangeObj.createTextFinder = (query) => {
            let matchEntire = false;
            const finder = {
              matchEntireCell: (flag) => {
                matchEntire = Boolean(flag);
                return finder;
              },
              findAll: () => {
                metrics.textFinderCalls += 1;
                const needle = String(query).toLowerCase();
                const found = [];
                const lastIdx = Math.min(rows.length, startRow - 1 + numRows);
                for (let r = startRow - 1; r < lastIdx; r++) {
                  const row = rows[r] || [];
                  for (let c = startCol - 1; c < startCol - 1 + numCols; c++) {
                    const cell = row[c] === undefined || row[c] === null ? '' : String(row[c]);
                    const lower = cell.toLowerCase();
                    const hit = matchEntire ? lower === needle : lower.includes(needle);
                    if (hit) {
                      const rowNum = r + 1;
                      const colNum = c + 1;
                      found.push({ getRow: () => rowNum, getColumn: () => colNum });
                    }
                  }
                }
                return found;
              },
            };
            return finder;
          };
        }
        return rangeObj;
      },
      deleteRows: (rowPosition, howMany) => {
        stats.deleteRowsCalls += 1;
        rows.splice(rowPosition - 1, howMany);
      },
      deleteColumn: (colPosition) => {
        const idx = colPosition - 1;
        for (let r = 0; r < rows.length; r++) {
          if (idx < rows[r].length) {
            rows[r].splice(idx, 1);
          }
        }
      },
      setFrozenRows: () => {},
    };

    return sheet;
  }

  const doc = {
    getId: () => spreadsheetId,
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = makeSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        metrics.spreadsheetOpens += 1;
        return doc;
      },
      getUi: () => ({
        createMenu: (title) => {
          const menu = {
            _title: title,
            addItem: (caption, fnName) => {
              menuItems.push({ title, caption, fnName });
              return menu;
            },
            addToUi: () => {},
          };
          return menu;
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v, ttl) => {
          cacheStore.set(k, String(v));
          cacheTtls.set(k, ttl);
        },
        remove: (k) => {
          cacheStore.delete(k);
          cacheTtls.delete(k);
        },
        removeAll: (keys) => {
          for (const k of keys || []) {
            cacheStore.delete(k);
            cacheTtls.delete(k);
          }
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v)),
      }),
    },
    LockService: {
      getScriptLock: () => {
        lockCalls.scriptLock += 1;
        return {
          tryLock: () => (opts.scriptLockBusy ? false : true),
          releaseLock: () => {
            lockCalls.scriptRelease += 1;
          },
        };
      },
      getDocumentLock: () => {
        lockCalls.documentLock += 1;
        return {
          tryLock: () => (opts.documentLockBusy ? false : true),
          releaseLock: () => {
            lockCalls.documentRelease += 1;
          },
        };
      },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t.handler })),
      newTrigger: (handler) => {
        const entry = { handler, days: null, hour: null };
        const builder = {
          timeBased: () => builder,
          everyDays: (d) => {
            entry.days = d;
            return builder;
          },
          atHour: (h) => {
            entry.hour = h;
            return builder;
          },
          create: () => {
            triggers.push(entry);
            return entry;
          },
        };
        return builder;
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({ getContent: () => html }),
    },
    Logger: {
      log: (msg) => {
        loggerMessages.push(String(msg));
      },
    },
  };

  if (enableSheetsV4) {
    sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          append: (resource, id, range, opts) => {
            metrics.sheetsAppendCalls += 1;
            metrics.sheetsAppendArgs.push({
              resource,
              id,
              range,
              opts: opts ? { ...opts } : opts,
            });
            if (sheetsV4ShouldFail) {
              throw new Error('Simulated Sheets v4 append failure');
            }
            if (id !== spreadsheetId) {
              throw new Error('Unknown spreadsheetId: ' + id);
            }
            const parsed = parseA1Range(range);
            const sheet = sheets.get(parsed.sheetName);
            if (!sheet) {
              throw new Error('Unable to parse range: ' + range);
            }
            const rowsToAppend = (resource && resource.values) || [];
            for (const row of rowsToAppend) {
              sheet._rows.push([...row]);
            }
            return { updates: { updatedRows: rowsToAppend.length } };
          },
          batchGet: (id, params) => {
            metrics.sheetsBatchGetCalls += 1;
            const ranges = (params && params.ranges) || [];
            metrics.sheetsBatchGetRanges.push([...ranges]);
            if (sheetsV4ShouldFail) {
              throw new Error('Simulated Sheets v4 batchGet failure');
            }
            if (id !== spreadsheetId) {
              throw new Error('Unknown spreadsheetId: ' + id);
            }
            const valueRanges = ranges.map((r) => {
              const parsed = parseA1Range(r);
              const sheet = sheets.get(parsed.sheetName);
              if (!sheet) {
                throw new Error('Unable to parse range: ' + r);
              }
              const lastRow = parsed.endRow !== null ? parsed.endRow : sheet._rows.length;
              const values = [];
              for (let rowIdx = parsed.startRow - 1; rowIdx < lastRow; rowIdx++) {
                if (rowIdx >= sheet._rows.length) break;
                const src = sheet._rows[rowIdx] || [];
                const endCol = parsed.endCol !== null ? parsed.endCol : Math.max(src.length - 1, 0);
                const slice = [];
                for (let c = parsed.startCol; c <= endCol; c++) {
                  if (c < src.length) {
                    slice.push(src[c]);
                  }
                }
                metrics.cellsRead += slice.length;
                values.push(slice);
              }
              return values.length > 0 ? { range: r, values } : { range: r };
            });
            return { spreadsheetId: id, valueRanges };
          },
        },
      },
    };
  }

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return {
    sandbox,
    sheets,
    cacheStore,
    cacheTtls,
    scriptProps,
    metrics,
    resetMetrics,
    setSheetsV4Fail: (flag) => {
      sheetsV4ShouldFail = Boolean(flag);
    },
    lockCalls,
    sheetReadCounts,
    sheetMutationStats,
    triggers,
    menuItems,
    loggerMessages,
    post: (payload) =>
      JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()),
    get: (params) => JSON.parse(sandbox.doGet({ parameter: params }).getContent()),
  };
}

// ── 2. Client DOM Sandbox Helper ─────────────────────────────────────────
function createMockElement(id = '', tagName = 'div', onFocus = null, onDetach = null) {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  let html = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: {},
    dataset: {},
    value: '',
    disabled: false,
    inert: false,
    isConnected: true,
    onclick: null,
    onsubmit: null,
    oninput: null,
    onchange: null,
    parentNode: null,
    get parentElement() {
      return el.parentNode;
    },
    children,
    get firstChild() {
      return children[0] || null;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.children.indexOf(el);
      return idx >= 0 && idx + 1 < el.parentNode.children.length
        ? el.parentNode.children[idx + 1]
        : null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v);
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v);
      const prevChildren = children.slice();
      children.length = 0;
      for (const oldChild of prevChildren) {
        oldChild.isConnected = false;
        oldChild.parentNode = null;
        if (onDetach) onDetach(oldChild);
      }
      const tagRe =
        /<(form|table|thead|tbody|tr|th|td|h[1-6]|p|button|input|label|span|div|a)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(html)) !== null) {
        const child = createMockElement('', m[1], onFocus, onDetach);
        const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(m[2])) !== null) {
          if (am[1] === 'id') child.id = am[2];
          else if (am[1] === 'class') child.className = am[2];
          else if (am[1] === 'value') child.value = am[2];
          else child.setAttribute(am[1], am[2]);
        }
        child.parentNode = el;
        children.push(child);
      }
    },
    appendChild(child) {
      child.parentNode = el;
      child.isConnected = true;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      child.isConnected = true;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    remove() {
      const markDisconnected = (node) => {
        node.isConnected = false;
        for (const c of node.children || []) markDisconnected(c);
      };
      markDisconnected(el);
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
      if (onDetach) onDetach(el);
    },
    contains(target) {
      if (target === el) return true;
      return children.some((c) => c.contains && c.contains(target));
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    click() {
      if (typeof el.onclick === 'function') el.onclick({ target: el, preventDefault() {} });
      for (const fn of (listeners.click || []).slice()) fn({ target: el, preventDefault() {} });
    },
    _dispatch(ev, eventObj = {}) {
      eventObj.target = eventObj.target || el;
      eventObj.preventDefault = eventObj.preventDefault || (() => {});
      for (const fn of (listeners[ev] || []).slice()) fn(eventObj);
    },
    removeEventListener() {},
    querySelector(sel) {
      const all = el.querySelectorAll(sel);
      return all.length > 0 ? all[0] : null;
    },
    querySelectorAll(sel) {
      if (!sel) return [];
      const parts = sel.split(',').map((s) => s.trim());
      const matches = (c) =>
        parts.some((p) => {
          if (p.startsWith('#')) return c.id === p.slice(1);
          if (p.startsWith('.')) return c.classList.contains(p.slice(1));
          if (p.startsWith('button')) return c.tagName === 'BUTTON' && !c.disabled;
          if (p.startsWith('input'))
            return c.tagName === 'INPUT' && !c.disabled && c.getAttribute('type') !== 'hidden';
          if (p.startsWith('select')) return c.tagName === 'SELECT' && !c.disabled;
          if (p.startsWith('textarea')) return c.tagName === 'TEXTAREA' && !c.disabled;
          if (p.startsWith('a[')) return c.tagName === 'A' && c.hasAttribute('href');
          if (p.startsWith('[tabindex]')) {
            const ti = c.getAttribute('tabindex');
            return ti !== null && ti !== '-1';
          }
          return c.tagName.toLowerCase() === p.toLowerCase();
        });
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (matches(c)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    focus() {
      if (onFocus) onFocus(el);
    },
    select() {},
  };
  return el;
}

function createClientEnv({
  url = 'https://playmaker.best/games/top_transfers_p97.html',
  lang = 'en',
  localStore = {},
  sessionStore = {},
  fetchImpl = null,
  lobbyAnchorId = 'pnp-trigger-btn',
  onLocalStorageSet = null,
} = {}) {
  const parsedUrl = new URL(url);
  const clipboardWrites = [];
  const openedUrls = [];
  const openedPopups = [];
  const localStorageStore = Object.assign({ footy_lang: lang }, localStore);
  const sessionStorageStore = Object.assign({}, sessionStore);
  const docListeners = {};
  let activeElement = null;
  let body = null;
  const onFocus = (target) => {
    activeElement = target;
  };
  const onDetach = (removed) => {
    if (activeElement && removed.contains && removed.contains(activeElement)) {
      activeElement = body;
    }
  };
  const mkEl = (id = '', tag = 'div') => createMockElement(id, tag, onFocus, onDetach);

  body = mkEl('body', 'body');
  activeElement = body;
  const header = mkEl('site-header', 'header');
  const headerControls = mkEl('header-controls', 'div');
  const htpBtn = mkEl('how-to-play-btn', 'button');
  headerControls.appendChild(htpBtn);
  header.appendChild(headerControls);
  body.appendChild(header);

  const main = mkEl('main-root', 'main');
  const livesSection = mkEl('lives-sec', 'section');
  const livesBar = mkEl('fa-lives-bar', 'div');
  if (lobbyAnchorId) {
    const anchorBtn = mkEl(lobbyAnchorId, 'button');
    livesBar.appendChild(anchorBtn);
  }
  const guessInput = mkEl('guess-input', 'input');
  livesSection.appendChild(livesBar);
  livesSection.appendChild(guessInput);
  main.appendChild(livesSection);
  body.appendChild(main);

  // Result modal DOM
  const modal = mkEl('result-modal', 'div');
  modal.classList.add('hidden');
  const modalCard = mkEl('modal-card', 'div');
  modalCard.classList.add('fa-modal-card');
  const modalTitle = mkEl('modal-title', 'h3');
  const modalMsg = mkEl('modal-message', 'p');
  const modalIcon = mkEl('modal-icon', 'span');
  const modalScore = mkEl('modal-score', 'span');
  const modalStreak = mkEl('modal-streak', 'span');
  const shareRow = mkEl('share-row', 'div');
  const shareBtn = mkEl('modal-share-btn', 'button');
  const closeBtn2 = mkEl('modal-close-btn2', 'button');
  shareRow.appendChild(shareBtn);
  shareRow.appendChild(closeBtn2);
  modalCard.appendChild(modalIcon);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalMsg);
  modalCard.appendChild(modalScore);
  modalCard.appendChild(modalStreak);
  modalCard.appendChild(shareRow);
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const findById = (root, targetId) => {
    if (root.id === targetId) return root;
    for (const c of root.children) {
      const hit = findById(c, targetId);
      if (hit) return hit;
    }
    return null;
  };

  const mockDoc = {
    nodeType: 9,
    readyState: 'complete',
    referrer: '',
    documentElement: { lang, style: { setProperty() {} } },
    head: mkEl('head', 'head'),
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    createElement: (tag) => mkEl('', tag),
    getElementById: (id) => findById(body, id),
    querySelector: (sel) => {
      if (sel === 'header') return header;
      if (sel === 'main') return main;
      if (sel === '.fa-modal-card') return modalCard;
      if (sel.startsWith('#')) return findById(body, sel.slice(1));
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (ev, fn) => {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    removeEventListener: () => {},
    _dispatch: (ev, eventObj = {}) => {
      eventObj.target = eventObj.target || activeElement || body;
      for (const fn of (docListeners[ev] || []).slice()) fn(eventObj);
    },
    execCommand: () => true,
  };

  const makeStorage = (backing, onSet = null) => ({
    get length() {
      return Object.keys(backing).length;
    },
    key: (i) => Object.keys(backing)[i] ?? null,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null),
    setItem: (k, v) => {
      backing[k] = String(v);
      if (onSet) onSet(k, backing[k]);
    },
    removeItem: (k) => {
      delete backing[k];
    },
  });

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      fn();
      return ms === 5000 ? null : 0;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    document: mockDoc,
    localStorage: makeStorage(localStorageStore, onLocalStorageSet),
    sessionStorage: makeStorage(sessionStorageStore),
    navigator: {
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(String(txt));
          return Promise.resolve();
        },
      },
      userAgent: 'NodeTest',
    },
    fetch:
      fetchImpl ||
      (() => Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'not_found' }) })),
    open(u, target, features) {
      assert.strictEqual(this, vmWindow, 'window.open must be called with window as receiver');
      assert.strictEqual(target, '_blank');
      assert.strictEqual(features, undefined, 'window.open must omit noopener,noreferrer');
      openedUrls.push(u);
      const popup = { closed: false, opener: vmWindow };
      openedPopups.push(popup);
      return popup;
    },
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
      replace: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    crypto: {
      randomUUID: () => '12345678-1234-4123-8123-1234567890ab',
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  const vmWindow = vm.runInContext('window', sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'footy-ui.js' });

  return {
    window: sandbox,
    vmWindow,
    document: mockDoc,
    FootyUI: sandbox.FootyUI,
    clipboardWrites,
    openedUrls,
    openedPopups,
    localStorageStore,
    sessionStorageStore,
    headerControls,
  };
}

// ── Run All Tests ────────────────────────────────────────────────────────
(async function run() {
  console.log('Running Open Challenge tests...');

  // 1. GAS Backend Tests
  await test('GAS: create_open_challenge persists metadata + initial entry and caches result', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: '  Alex <b>Pro</b>  ',
      participantId: 'p_creator_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'en',
      puzzleUrl: 'https://playmaker.best/games/top_transfers_p97.html',
      initialEntry: {
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
        solveTimeSec: 74,
      },
    });
    assert.strictEqual(created.status, 'success');
    assert.match(created.challenge.id, /^oc_[a-z0-9]{8}$/);
    assert.strictEqual(created.challenge.creatorName, 'Alex Pro');
    assert.strictEqual(created.challenge.entries.length, 1);
    assert.strictEqual(created.challenge.entries[0].score, 9);
    assert.strictEqual(created.challenge.entries[0].solveTimeSec, 74);

    // Fetch via doGet
    const fetched = gas.get({ action: 'get_open_challenge', id: created.challenge.id });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(fetched.challenge.id, created.challenge.id);
    assert.strictEqual(fetched.challenge.entries.length, 1);
  });

  await test('GAS: submit_open_challenge_entry appends friends and is idempotent per participantId', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const id = created.challenge.id;

    const s1 = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: id,
      participantId: 'p_sam',
      playerName: 'Sam',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 52,
    });
    assert.strictEqual(s1.status, 'success');
    assert.strictEqual(s1.duplicate, false);
    assert.strictEqual(s1.challenge.entries.length, 1);

    // Duplicate submission by same participantId should not add a second row
    const s2 = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: id,
      participantId: 'p_sam',
      playerName: 'Sam',
      score: 1,
      maxScore: 10,
      lives: 0,
      outcome: 'loss',
    });
    assert.strictEqual(s2.status, 'success');
    assert.strictEqual(s2.duplicate, true);
    assert.strictEqual(s2.challenge.entries.length, 1);
    assert.strictEqual(s2.challenge.entries[0].score, 10);
  });

  await test('GAS: neutralizes spreadsheet formula injection and rejects invalid payloads', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: '=HYPERLINK("evil")',
      participantId: 'p_formula',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    const sheet = gas.sheets.get('Open_Challenges');
    const storedCreatorCell = sheet._rows[1][5];
    assert.ok(
      String(storedCreatorCell).startsWith("'"),
      'Formula-like creatorName must be prefixed with single quote in Sheets'
    );

    // Blank name rejected
    const badName = gas.post({
      type: 'create_open_challenge',
      creatorName: '   ',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(badName.status, 'error');

    // Out-of-range score rejected
    const badScore = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_bad',
      playerName: 'Bad',
      score: 15,
      maxScore: 10,
      lives: 5,
    });
    assert.strictEqual(badScore.status, 'error');

    // Missing challenge returns not_found
    const missing = gas.get({ action: 'get_open_challenge', id: 'oc_missing9' });
    assert.strictEqual(missing.status, 'not_found');
  });

  await test('GAS: Open Challenge rate limits isolate onto ScriptLock while writes and pruning acquire DocumentLock', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_lock_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(
      gas.lockCalls.scriptLock,
      1,
      'create must acquire ScriptLock once for rate limit'
    );
    assert.strictEqual(
      gas.lockCalls.scriptRelease,
      1,
      'create must release ScriptLock after rate limit'
    );
    assert.strictEqual(
      gas.lockCalls.documentLock,
      1,
      'create must acquire DocumentLock once for sheet write'
    );
    assert.strictEqual(
      gas.lockCalls.documentRelease,
      1,
      'create must release DocumentLock after sheet write'
    );

    const submitted = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_lock_2',
      playerName: 'Sam',
      score: 8,
      maxScore: 10,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(submitted.status, 'success');
    assert.strictEqual(
      gas.lockCalls.scriptLock,
      2,
      'submit must acquire ScriptLock once for rate limit'
    );
    assert.strictEqual(
      gas.lockCalls.scriptRelease,
      2,
      'submit must release ScriptLock after rate limit'
    );
    assert.strictEqual(
      gas.lockCalls.documentLock,
      2,
      'submit must acquire DocumentLock once for sheet write'
    );
    assert.strictEqual(
      gas.lockCalls.documentRelease,
      2,
      'submit must release DocumentLock after sheet write'
    );

    const pruned = gas.sandbox.pruneExpiredOpenChallenges();
    assert.strictEqual(pruned.prunedChallenges, 0);
    assert.strictEqual(gas.lockCalls.scriptLock, 2, 'prune must never acquire ScriptLock');
    assert.strictEqual(gas.lockCalls.documentLock, 3, 'prune must acquire DocumentLock');
    assert.strictEqual(gas.lockCalls.documentRelease, 3, 'prune must release DocumentLock');

    // Busy ScriptLock fails closed on rate limit cleanly without touching DocumentLock
    const busyScriptGas = createGasSandbox({ scriptLockBusy: true });
    const busyRes = busyScriptGas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_busy',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(busyRes.status, 'rate_limited');
    assert.strictEqual(busyRes.scope, 'error');
    assert.strictEqual(busyRes.retryAfterSec, 60);
    assert.strictEqual(busyScriptGas.lockCalls.scriptLock, 1);
    assert.strictEqual(busyScriptGas.lockCalls.scriptRelease, 0);
    assert.strictEqual(busyScriptGas.lockCalls.documentLock, 0);

    // Busy DocumentLock passes ScriptLock rate limit and returns error cleanly on sheet write
    const busyWriteGas = createGasSandbox({ documentLockBusy: true });
    const busyWriteRes = busyWriteGas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_busy_write',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(busyWriteRes.status, 'error');
    assert.strictEqual(busyWriteGas.lockCalls.scriptLock, 1);
    assert.strictEqual(busyWriteGas.lockCalls.scriptRelease, 1);
    assert.strictEqual(busyWriteGas.lockCalls.documentLock, 1);
    assert.strictEqual(busyWriteGas.lockCalls.documentRelease, 0);
  });

  await test('GAS: rate limits enforce per-participant and global minute buckets across all 3 endpoints', () => {
    const gas = createGasSandbox();

    // 1. create_open_challenge per-participant cap (10/min)
    for (let i = 0; i < 10; i++) {
      const res = gas.post({
        type: 'create_open_challenge',
        creatorName: 'Creator',
        participantId: 'p_burst_create',
        gameId: 'top_transfers',
        puzzleNum: 10 + i,
      });
      assert.strictEqual(res.status, 'success');
    }
    const createLimited = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Creator',
      participantId: 'p_burst_create',
      gameId: 'top_transfers',
      puzzleNum: 99,
    });
    assert.strictEqual(createLimited.status, 'rate_limited');
    assert.strictEqual(createLimited.scope, 'participant');
    assert.ok(createLimited.retryAfterSec >= 1);

    // 2. submit_open_challenge_entry per-participant cap (15/min)
    const targetChallenge = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_host_rl',
      gameId: 'top_transfers',
      puzzleNum: 42,
    });
    assert.strictEqual(targetChallenge.status, 'success');
    for (let i = 0; i < 15; i++) {
      const res = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: targetChallenge.challenge.id,
        participantId: 'p_burst_submit',
        playerName: 'Burst',
        score: 7,
        maxScore: 10,
        lives: 2,
      });
      assert.strictEqual(res.status, 'success');
    }
    const submitLimited = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: targetChallenge.challenge.id,
      participantId: 'p_burst_submit',
      playerName: 'Burst',
      score: 7,
      maxScore: 10,
      lives: 2,
    });
    assert.strictEqual(submitLimited.status, 'rate_limited');
    assert.strictEqual(submitLimited.scope, 'participant');

    // 3. get_open_challenge per-participant cap (60/min) on cold cache misses
    // (warm cache hits are intentionally lock-free and bypass rate limiting)
    const targetCacheKey = `open_challenge_v1_${targetChallenge.challenge.id}`;
    for (let i = 0; i < 60; i++) {
      gas.cacheStore.delete(targetCacheKey);
      const res = gas.get({
        action: 'get_open_challenge',
        id: targetChallenge.challenge.id,
        participantId: 'p_burst_get',
      });
      assert.strictEqual(res.status, 'success');
    }
    gas.cacheStore.delete(targetCacheKey);
    const getLimited = gas.get({
      action: 'get_open_challenge',
      id: targetChallenge.challenge.id,
      participantId: 'p_burst_get',
    });
    assert.strictEqual(getLimited.status, 'rate_limited');
    assert.strictEqual(getLimited.scope, 'participant');

    // 4. Global minute bucket cap triggers even for a fresh participant
    const minuteBucket = Math.floor(Date.now() / 60000);
    gas.cacheStore.set(`oc_rl_v1_g_create_open_challenge_${minuteBucket}`, '120');
    const globalLimited = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Fresh',
      participantId: 'p_fresh_global',
      gameId: 'top_transfers',
      puzzleNum: 55,
    });
    assert.strictEqual(globalLimited.status, 'rate_limited');
    assert.strictEqual(globalLimited.scope, 'global');
  });

  await test('GAS Hardening: checkOpenChallengeRateLimit_ fails closed on CacheService/LockService errors, acquires ScriptLock, and batches cache.getAll/putAll', () => {
    // 1. Throwing CacheService.getScriptCache fails closed
    const throwingCacheGas = createGasSandbox();
    throwingCacheGas.sandbox.CacheService.getScriptCache = () => {
      throw new Error('CacheService unavailable');
    };
    const rlThrowingCache = throwingCacheGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'test_actor_1'
    );
    assert.strictEqual(rlThrowingCache.allowed, false);
    assert.strictEqual(rlThrowingCache.scope, 'error');
    assert.strictEqual(rlThrowingCache.retryAfterSec, 60);

    // 2. Missing CacheService fails closed
    const missingCacheGas = createGasSandbox();
    missingCacheGas.sandbox.CacheService = undefined;
    const rlMissingCache = missingCacheGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'test_actor_1'
    );
    assert.strictEqual(rlMissingCache.allowed, false);
    assert.strictEqual(rlMissingCache.scope, 'error');
    assert.strictEqual(rlMissingCache.retryAfterSec, 60);

    // 3. Missing LockService fails closed
    const missingLockGas = createGasSandbox();
    missingLockGas.sandbox.LockService = undefined;
    const rlMissingLock = missingLockGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'test_actor_1'
    );
    assert.strictEqual(rlMissingLock.allowed, false);
    assert.strictEqual(rlMissingLock.scope, 'error');
    assert.strictEqual(rlMissingLock.retryAfterSec, 60);

    // 4. Busy / timed-out ScriptLock fails closed without touching DocumentLock
    const busyLockGas = createGasSandbox({ scriptLockBusy: true });
    const rlBusyLock = busyLockGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'test_actor_1'
    );
    assert.strictEqual(rlBusyLock.allowed, false);
    assert.strictEqual(rlBusyLock.scope, 'error');
    assert.strictEqual(rlBusyLock.retryAfterSec, 60);
    assert.strictEqual(busyLockGas.lockCalls.scriptLock, 1);
    assert.strictEqual(busyLockGas.lockCalls.scriptRelease, 0);
    assert.strictEqual(busyLockGas.lockCalls.documentLock, 0);

    // 5. Throwing LockService.getScriptLock().tryLock fails closed without falling back to DocumentLock
    const throwingLockGas = createGasSandbox();
    throwingLockGas.sandbox.LockService.getScriptLock = () => ({
      tryLock: () => {
        throw new Error('LockService timeout');
      },
      releaseLock: () => {},
    });
    const rlThrowLock = throwingLockGas.sandbox.checkOpenChallengeRateLimit_(
      'get_daily_benchmarks',
      'test_actor_1'
    );
    assert.strictEqual(rlThrowLock.allowed, false);
    assert.strictEqual(rlThrowLock.scope, 'error');
    assert.strictEqual(rlThrowLock.retryAfterSec, 60);
    assert.strictEqual(throwingLockGas.lockCalls.documentLock, 0);

    // 6. Corrupted cached counter fails closed and still releases ScriptLock
    const corruptGas = createGasSandbox();
    const minuteBucket = Math.floor(Date.now() / 60000);
    corruptGas.cacheStore.set(
      `oc_rl_v1_p_submit_daily_leaderboard_score_${minuteBucket}_corrupt_actor`,
      'not-a-number'
    );
    const rlCorrupt = corruptGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'corrupt_actor'
    );
    assert.strictEqual(rlCorrupt.allowed, false);
    assert.strictEqual(rlCorrupt.scope, 'error');
    assert.strictEqual(corruptGas.lockCalls.scriptLock, 1);
    assert.strictEqual(corruptGas.lockCalls.scriptRelease, 1);
    assert.strictEqual(corruptGas.lockCalls.documentLock, 0);

    // 7. Normal check acquires/releases ScriptLock around batched cache.getAll / cache.putAll
    const batchGas = createGasSandbox();
    const opTrace = [];
    const origGetCache = batchGas.sandbox.CacheService.getScriptCache;
    batchGas.sandbox.CacheService.getScriptCache = () => {
      const inner = origGetCache();
      return Object.assign({}, inner, {
        getAll: (keys) => {
          opTrace.push('cache.getAll');
          const out = {};
          for (const k of keys) {
            const v = inner.get(k);
            if (v !== null) out[k] = v;
          }
          return out;
        },
        putAll: (map, ttl) => {
          opTrace.push('cache.putAll');
          for (const [k, v] of Object.entries(map)) {
            inner.put(k, v, ttl);
          }
        },
      });
    };
    const origGetScriptLock = batchGas.sandbox.LockService.getScriptLock;
    batchGas.sandbox.LockService.getScriptLock = () => {
      const innerLock = origGetScriptLock();
      return {
        tryLock: (ms) => {
          opTrace.push(`lock.acquire:${ms}`);
          return innerLock.tryLock(ms);
        },
        releaseLock: () => {
          opTrace.push('lock.release');
          return innerLock.releaseLock();
        },
      };
    };

    const rlOk = batchGas.sandbox.checkOpenChallengeRateLimit_(
      'submit_daily_leaderboard_score',
      'batch_actor_1'
    );
    assert.strictEqual(rlOk.allowed, true);
    assert.strictEqual(
      batchGas.lockCalls.documentLock,
      0,
      'rate limit must never touch DocumentLock'
    );
    assert.strictEqual(batchGas.lockCalls.scriptLock, 1);
    assert.strictEqual(batchGas.lockCalls.scriptRelease, 1);
    assert.deepStrictEqual(opTrace, [
      'lock.acquire:3000',
      'cache.getAll',
      'cache.putAll',
      'lock.release',
    ]);

    // 8. Regression: busy DocumentLock never blocks checkOpenChallengeRateLimit_ or warm-cached doGet handlers
    const busyDocGas = createGasSandbox({ documentLockBusy: true });
    const rlWhileDocBusy = busyDocGas.sandbox.checkOpenChallengeRateLimit_(
      'get_daily_benchmarks',
      'busy_doc_actor'
    );
    assert.strictEqual(rlWhileDocBusy.allowed, true);

    const benchCacheKey = busyDocGas.sandbox.getDailyBenchmarkCacheKey_('top_transfers', 97);
    busyDocGas.cacheStore.set(
      benchCacheKey,
      JSON.stringify({
        status: 'success',
        gameId: 'top_transfers',
        puzzleNum: 97,
        sampleCount: 42,
        winRatePct: 68,
      })
    );
    busyDocGas.cacheStore.set(
      'open_challenge_v1_oc_busy1234',
      JSON.stringify({
        id: 'oc_busy1234',
        gameId: 'top_transfers',
        puzzleNum: 97,
        lang: 'en',
        creatorName: 'Host',
        creatorParticipantId: 'p_host_busy',
        createdAt: new Date().toISOString(),
        entries: [],
      })
    );
    const todayUtc = busyDocGas.sandbox.formatDailyLeaderboardUtcDate_(new Date());
    const lbCacheKey = busyDocGas.sandbox.getDailyLeaderboardCacheKey_('daily', todayUtc);
    busyDocGas.cacheStore.set(
      lbCacheKey,
      JSON.stringify({
        date: todayUtc,
        period: 'daily',
        totalPlayers: 1,
        topEntries: [
          {
            participantId: 'p_lb_busy',
            nickname: 'CachedLeader',
            totalPoints: 100,
            gamesCompleted: 1,
            rank: 1,
          },
        ],
      })
    );

    const benchRes = busyDocGas.get({
      action: 'get_daily_benchmarks',
      gameId: 'top_transfers',
      puzzleNum: '97',
      participantId: 'busy_doc_actor',
    });
    assert.strictEqual(benchRes.status, 'success');
    assert.strictEqual(benchRes.sampleCount, 42);

    const challengeRes = busyDocGas.get({
      action: 'get_open_challenge',
      id: 'oc_busy1234',
      participantId: 'busy_doc_actor',
    });
    assert.strictEqual(challengeRes.status, 'success');
    assert.strictEqual(challengeRes.challenge.id, 'oc_busy1234');

    const lbRes = busyDocGas.get({
      action: 'get_daily_leaderboard',
      period: 'daily',
      participantId: 'busy_doc_actor',
    });
    assert.strictEqual(lbRes.status, 'success');
    assert.strictEqual(lbRes.cached, true);
    assert.strictEqual(lbRes.entries.length, 1);

    assert.strictEqual(
      busyDocGas.lockCalls.documentLock,
      0,
      'checkOpenChallengeRateLimit_ and cached doGet handlers must make 0 DocumentLock calls'
    );
    // Warm get_daily_benchmarks, get_open_challenge, and get_daily_leaderboard all return
    // lock-free from CacheService before rate limiting (only the 1 direct checkOpenChallengeRateLimit_ acquires ScriptLock)
    assert.strictEqual(busyDocGas.lockCalls.scriptLock, 1);
    assert.strictEqual(busyDocGas.lockCalls.scriptRelease, 1);
  });

  await test('GAS: domain guard and puzzleUrl validation reject non-production, off-host, and template URLs', () => {
    const gas = createGasSandbox();

    // Non-production url payload rejected before Open Challenge write handler
    const localhostWrite = gas.post({
      type: 'create_open_challenge',
      url: 'http://localhost:8000/games/top_transfers.html',
      creatorName: 'Alex',
      participantId: 'p_dom_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(localhostWrite.status, 'ignored');
    assert.strictEqual(gas.sheets.has('Open_Challenges'), false);

    // Template url payload rejected for submit_open_challenge_entry
    const templateSubmit = gas.post({
      type: 'submit_open_challenge_entry',
      url: 'https://playmaker.best/templates/top_transfers_template.html',
      challengeId: 'oc_12345678',
      participantId: 'p_dom_2',
      playerName: 'Sam',
      score: 5,
      maxScore: 10,
      lives: 2,
    });
    assert.strictEqual(templateSubmit.status, 'ignored');

    // Invalid puzzleUrl hosts & template paths rejected
    const badPuzzleUrls = [
      'http://playmaker.best/games/top_transfers.html',
      'https://evil.com/games/top_transfers.html',
      'https://playmaker.best.evil.com/games/top_transfers.html',
      'https://sub.playmaker.best/games/top_transfers.html',
      'https://playmaker.best@evil.com/games/top_transfers.html',
      'https://playmaker.best:8443/games/top_transfers.html',
      'https://playmaker.best/templates/top_transfers_template.html',
      'https://www.playmaker.best/games/top_transfers_template.html',
      'javascript:alert(1)',
    ];
    for (const badUrl of badPuzzleUrls) {
      const res = gas.post({
        type: 'create_open_challenge',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        creatorName: 'Alex',
        participantId: 'p_url_check',
        gameId: 'top_transfers',
        puzzleNum: 97,
        puzzleUrl: badUrl,
      });
      assert.strictEqual(res.status, 'error', `Expected puzzleUrl to be rejected: ${badUrl}`);
    }

    // Exact https://playmaker.best and https://www.playmaker.best URLs accepted
    const okRoot = gas.post({
      type: 'create_open_challenge',
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      creatorName: 'Alex',
      participantId: 'p_url_ok1',
      gameId: 'top_transfers',
      puzzleNum: 97,
      puzzleUrl: 'https://playmaker.best/games/top_transfers_p97.html',
    });
    assert.strictEqual(okRoot.status, 'success');
    assert.strictEqual(
      okRoot.challenge.puzzleUrl,
      'https://playmaker.best/games/top_transfers_p97.html'
    );

    const okWww = gas.post({
      type: 'create_open_challenge',
      url: 'https://www.playmaker.best/es/games/top_transfers_p97.html',
      creatorName: 'Alex',
      participantId: 'p_url_ok2',
      gameId: 'top_transfers',
      puzzleNum: 97,
      puzzleUrl: 'https://www.playmaker.best/es/games/top_transfers_p97.html',
    });
    assert.strictEqual(okWww.status, 'success');
    assert.strictEqual(
      okWww.challenge.puzzleUrl,
      'https://www.playmaker.best/es/games/top_transfers_p97.html'
    );
  });

  await test('GAS: gameId allowlist matches GAMES_REGISTRY and enforces per-game maxScore & lives caps', () => {
    const gas = createGasSandbox();
    const registrySrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'registry.js'),
      'utf8'
    );
    const registryIds = Array.from(registrySrc.matchAll(/id:\s*'([a-z0-9_]+)'/g)).map((m) => m[1]);
    assert.strictEqual(registryIds.length, 14, 'Expected 14 games in GAMES_REGISTRY');

    // Every registered gameId is accepted
    for (const id of registryIds) {
      const parsed = gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', participantId: 'p_reg', score: 1, maxScore: 1, lives: 0 },
        id
      );
      assert.ok(parsed, `Expected gameId ${id} to be allowed`);
    }

    // Unknown gameId rejected in parseOpenChallengeEntryInput_ and create_open_challenge
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', score: 1, maxScore: 5, lives: 1 },
        'fake_game'
      ),
      null
    );
    const badGame = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_bad_game',
      gameId: 'fake_game',
      puzzleNum: 1,
    });
    assert.strictEqual(badGame.status, 'error');

    // club_connect caps: maxScore <= 5, lives <= 3
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', score: 5, maxScore: 6, lives: 2 },
        'club_connect'
      ),
      null
    );
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', score: 5, maxScore: 5, lives: 4 },
        'club_connect'
      ),
      null
    );
    assert.ok(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', participantId: 'p_reg', score: 5, maxScore: 5, lives: 3 },
        'club_connect'
      )
    );

    // teammates caps: lives <= 0
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', participantId: 'p_reg', score: 10, maxScore: 10, lives: 1 },
        'teammates'
      ),
      null
    );

    // anyone_but allows up to 60 maxScore, rejects 61
    assert.ok(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', participantId: 'p_reg', score: 59, maxScore: 59, lives: 5 },
        'anyone_but'
      )
    );
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'Tester', participantId: 'p_reg', score: 61, maxScore: 61, lives: 5 },
        'anyone_but'
      ),
      null
    );

    // End-to-end submit_open_challenge_entry rejects inflated score/lives for club_connect
    const cc = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_cc_host',
      gameId: 'club_connect',
      puzzleNum: 12,
    });
    assert.strictEqual(cc.status, 'success');
    const inflated = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: cc.challenge.id,
      participantId: 'p_cc_cheat',
      playerName: 'Cheat',
      score: 10,
      maxScore: 10,
      lives: 3,
    });
    assert.strictEqual(inflated.status, 'error');
  });

  await test('GAS: negative caching serves repeated missing IDs from CacheService (60s TTL) and clears on creation', () => {
    const gas = createGasSandbox();
    // Seed Open_Challenges with one row so readOpenChallengeFromSheets_ actually scans Sheets on miss
    const seed = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Seed',
      participantId: 'p_seed',
      gameId: 'top_transfers',
      puzzleNum: 1,
    });
    assert.strictEqual(seed.status, 'success');

    const readsBefore = gas.sheetReadCounts.get('Open_Challenges') || 0;
    const miss1 = gas.get({ action: 'get_open_challenge', id: 'oc_negtest1' });
    assert.strictEqual(miss1.status, 'not_found');
    const readsAfter1 = gas.sheetReadCounts.get('Open_Challenges') || 0;
    assert.strictEqual(readsAfter1, readsBefore + 1, 'First miss should scan Open_Challenges once');
    assert.strictEqual(
      gas.cacheTtls.get('open_challenge_v1_oc_negtest1'),
      60,
      'Negative cache entry must use 60-second TTL'
    );

    // Second lookup must hit CacheService without reading Sheets
    const miss2 = gas.get({ action: 'get_open_challenge', id: 'oc_negtest1' });
    assert.strictEqual(miss2.status, 'not_found');
    assert.strictEqual(
      gas.sheetReadCounts.get('Open_Challenges') || 0,
      readsAfter1,
      'Second miss within TTL must not read Sheets'
    );

    // Creating a challenge with that ID clears the negative cache entry and serves the created challenge
    gas.sandbox.generateOpenChallengeId_ = () => 'oc_negtest1';
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Revived',
      participantId: 'p_revived',
      gameId: 'top_transfers',
      puzzleNum: 2,
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.challenge.id, 'oc_negtest1');

    const fetched = gas.get({ action: 'get_open_challenge', id: 'oc_negtest1' });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(fetched.challenge.creatorName, 'Revived');
  });

  await test('GAS: handleCreateOpenChallenge_ retries ID generation up to 5 times on collision and fails safely', () => {
    const gas = createGasSandbox();
    let seq = ['oc_collide1', 'oc_collide1', 'oc_collide1', 'oc_unique99'];
    let idx = 0;
    gas.sandbox.generateOpenChallengeId_ = () => seq[Math.min(idx++, seq.length - 1)];

    // First create takes 'oc_collide1'
    const first = gas.post({
      type: 'create_open_challenge',
      creatorName: 'First',
      participantId: 'p_col_1',
      gameId: 'top_transfers',
      puzzleNum: 1,
    });
    assert.strictEqual(first.status, 'success');
    assert.strictEqual(first.challenge.id, 'oc_collide1');

    // Second create hits collision twice, then succeeds with 'oc_unique99'
    const second = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Second',
      participantId: 'p_col_2',
      gameId: 'top_transfers',
      puzzleNum: 2,
    });
    assert.strictEqual(second.status, 'success');
    assert.strictEqual(second.challenge.id, 'oc_unique99');

    // Exhausting all retries fails safely without appending rows
    let attempts = 0;
    gas.sandbox.generateOpenChallengeId_ = () => {
      attempts += 1;
      return 'oc_collide1';
    };
    const rowsBefore = gas.sheets.get('Open_Challenges')._rows.length;
    const failed = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Third',
      participantId: 'p_col_3',
      gameId: 'top_transfers',
      puzzleNum: 3,
    });
    assert.strictEqual(failed.status, 'error');
    assert.strictEqual(attempts, 6, 'Should try initial generation plus 5 retries');
    assert.strictEqual(gas.sheets.get('Open_Challenges')._rows.length, rowsBefore);
  });

  await test('GAS: handleCreateOpenChallenge_ rebuilds both challenge and initialEntry rows on ID collision', () => {
    const gas = createGasSandbox();
    const seq = ['oc_col_entry1', 'oc_col_entry1', 'oc_col_entry2'];
    let idx = 0;
    gas.sandbox.generateOpenChallengeId_ = () => seq[Math.min(idx++, seq.length - 1)];

    const first = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostOne',
      participantId: 'p_col_entry_1',
      gameId: 'top_transfers',
      puzzleNum: 11,
    });
    assert.strictEqual(first.status, 'success');
    assert.strictEqual(first.challenge.id, 'oc_col_entry1');

    const second = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostTwo',
      participantId: 'p_col_entry_2',
      gameId: 'top_transfers',
      puzzleNum: 12,
      initialEntry: {
        score: 7,
        maxScore: 10,
        lives: 3,
        attempts: 4,
        outcome: 'partial',
        solveTimeSec: 52,
        rarityScore: 18,
      },
    });
    assert.strictEqual(second.status, 'success');
    assert.strictEqual(second.challenge.id, 'oc_col_entry2');

    const challengeRows = gas.sheets.get('Open_Challenges')._rows;
    const latestChallengeRow = challengeRows[challengeRows.length - 1];
    assert.strictEqual(latestChallengeRow[0], 'oc_col_entry2');
    assert.strictEqual(latestChallengeRow[5], 'HostTwo');
    assert.strictEqual(latestChallengeRow[6], 'p_col_entry_2');

    const entryRows = gas.sheets.get('Open_Challenge_Entries')._rows;
    const latestEntryRow = entryRows[entryRows.length - 1];
    assert.strictEqual(latestEntryRow[0], 'oc_col_entry2');
    assert.strictEqual(latestEntryRow[1], 'p_col_entry_2');
    assert.strictEqual(latestEntryRow[2], 'HostTwo');
    assert.strictEqual(latestEntryRow[3], 7);
    assert.strictEqual(latestEntryRow[4], 10);
    assert.strictEqual(latestEntryRow[5], 3);
    assert.strictEqual(latestEntryRow[6], 4);
    assert.strictEqual(latestEntryRow[7], 'partial');
    assert.strictEqual(latestEntryRow[8], 52);
    assert.strictEqual(latestEntryRow[9], 18);

    const fetched = gas.get({
      action: 'get_open_challenge',
      id: 'oc_col_entry2',
      participantId: 'p_col_entry_2',
    });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(fetched.challenge.entries.length, 1);
    assert.strictEqual(fetched.challenge.entries[0].participantId, undefined);
    assert.strictEqual(fetched.challenge.entries[0].isMe, true);
    assert.strictEqual(fetched.challenge.entries[0].isHost, true);
    assert.strictEqual(fetched.challenge.entries[0].playerName, 'HostTwo');
    assert.strictEqual(fetched.challenge.entries[0].score, 7);
  });

  await test('GAS: pruneExpiredOpenChallenges, admin route, daily trigger, and onOpen menu work end-to-end', () => {
    const gas = createGasSandbox({ scriptProps: { ADMIN_API_TOKEN: 'secret_admin_token' } });
    const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0);
    const oldIso = new Date(nowMs - 35 * 86400 * 1000).toISOString();
    const freshIso = new Date(nowMs - 5 * 86400 * 1000).toISOString();

    // Create two challenges with entries
    const cOld = gas.post({
      type: 'create_open_challenge',
      creatorName: 'OldHost',
      participantId: 'p_old_host',
      gameId: 'top_transfers',
      puzzleNum: 10,
      initialEntry: { score: 8, maxScore: 10, lives: 3, outcome: 'partial' },
    });
    const cFresh = gas.post({
      type: 'create_open_challenge',
      creatorName: 'FreshHost',
      participantId: 'p_fresh_host',
      gameId: 'top_scorers',
      puzzleNum: 20,
      initialEntry: { score: 10, maxScore: 10, lives: 6, outcome: 'win' },
    });
    assert.strictEqual(cOld.status, 'success');
    assert.strictEqual(cFresh.status, 'success');

    // Backdate cOld and its entry to 35 days ago, set cFresh to 5 days ago
    const cSheet = gas.sheets.get('Open_Challenges');
    const eSheet = gas.sheets.get('Open_Challenge_Entries');
    cSheet._rows[1][1] = oldIso;
    cSheet._rows[2][1] = freshIso;
    eSheet._rows[1][10] = oldIso;
    eSheet._rows[2][10] = freshIso;

    // Run prune directly with fixed nowMs
    const pruneSummary = gas.sandbox.pruneExpiredOpenChallenges(nowMs);
    assert.strictEqual(pruneSummary.prunedChallenges, 1);
    assert.strictEqual(pruneSummary.prunedEntries, 1);
    assert.strictEqual(pruneSummary.remainingChallenges, 1);
    assert.strictEqual(pruneSummary.remainingEntries, 1);

    // Headers + active rows intact; batched setValues + single deleteRows used
    assert.strictEqual(cSheet._rows.length, 2);
    assert.strictEqual(cSheet._rows[0][0], 'Challenge ID');
    assert.strictEqual(cSheet._rows[1][0], cFresh.challenge.id);
    assert.strictEqual(eSheet._rows.length, 2);
    assert.strictEqual(eSheet._rows[0][0], 'Challenge ID');
    assert.strictEqual(eSheet._rows[1][0], cFresh.challenge.id);
    assert.strictEqual(gas.sheetMutationStats.get('Open_Challenges').setValuesCalls, 1);
    assert.strictEqual(gas.sheetMutationStats.get('Open_Challenges').deleteRowsCalls, 1);
    assert.strictEqual(gas.sheetMutationStats.get('Open_Challenge_Entries').setValuesCalls, 1);
    assert.strictEqual(gas.sheetMutationStats.get('Open_Challenge_Entries').deleteRowsCalls, 1);

    // Expired challenge evicted from CacheService
    assert.strictEqual(gas.cacheStore.has(`open_challenge_v1_${cOld.challenge.id}`), false);
    assert.strictEqual(gas.cacheStore.has(`open_challenge_v1_${cFresh.challenge.id}`), true);

    // Admin route requires valid adminToken
    const unauth = gas.post({ type: 'prune_open_challenges', adminToken: 'wrong' });
    assert.strictEqual(unauth.status, 'error');
    const authed = gas.post({ type: 'prune_open_challenges', adminToken: 'secret_admin_token' });
    assert.strictEqual(authed.status, 'success');
    assert.strictEqual(typeof authed.prune.prunedChallenges, 'number');

    // Daily trigger installer deduplicates
    const t1 = gas.sandbox.installOpenChallengePruneTrigger();
    assert.strictEqual(t1.installed, true);
    assert.strictEqual(gas.triggers.length, 1);
    assert.strictEqual(gas.triggers[0].handler, 'pruneExpiredOpenChallenges');
    const t2 = gas.sandbox.installOpenChallengePruneTrigger();
    assert.strictEqual(t2.installed, false);
    assert.strictEqual(t2.reason, 'already_exists');

    // onOpen exposes both Open Challenge pruning menu items
    gas.sandbox.onOpen();
    const fnNames = gas.menuItems.map((m) => m.fnName);
    assert.ok(fnNames.includes('pruneExpiredOpenChallenges'));
    assert.ok(fnNames.includes('installOpenChallengePruneTrigger'));
  });

  // 2. Client Unit & Ranking Tests
  await test('Client: normalizeOpenChallengeId & buildOpenChallengeUrl work for EN/ES/localhost', () => {
    const enEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?c=old',
      lang: 'en',
    });
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('  OC_Ab12Cd34 '), 'oc_ab12cd34');
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('bad!'), '');
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('abc'), '');

    const enUrl = enEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(enUrl, 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_ab12cd34');

    const esUrl = enEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'es',
    });
    assert.strictEqual(
      esUrl,
      'https://playmaker.best/es/games/top_transfers_p97.html?oc=oc_ab12cd34'
    );

    const localLeagueEnv = createClientEnv({
      url: 'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&c=old1v1',
      lang: 'en',
    });
    const localLeagueUrl = localLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'club_connect',
      leagueSlug: 'premier-league',
      puzzleNum: 3,
    });
    assert.strictEqual(
      localLeagueUrl,
      'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&oc=oc_ab12cd34'
    );

    const localLeagueFallbackUrl = localLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34');
    assert.strictEqual(
      localLeagueFallbackUrl,
      'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&oc=oc_ab12cd34'
    );

    const localEsLeagueEnv = createClientEnv({
      url: 'http://127.0.0.1:8000/es/games/club_connect.html?league=la-liga&p=2',
      lang: 'es',
    });
    const localEsLeagueUrl = localEsLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'club_connect',
      leagueSlug: 'la-liga',
      puzzleNum: 2,
      lang: 'es',
    });
    assert.strictEqual(
      localEsLeagueUrl,
      'http://127.0.0.1:8000/es/games/club_connect.html?league=la-liga&p=2&oc=oc_ab12cd34'
    );
  });

  await test('Client: rankOpenChallengeEntries enforces deterministic tie-breaking & competition ranks', () => {
    const env = createClientEnv();
    const entries = [
      {
        participantId: 'p4',
        playerName: 'LossPlayer',
        score: 6,
        maxScore: 10,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 40,
        submittedAt: '2026-12-22T10:00:00Z',
      },
      {
        participantId: 'p2',
        playerName: 'SlowerWin',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 90,
        submittedAt: '2026-12-22T10:01:00Z',
      },
      {
        participantId: 'p1',
        playerName: 'FastWin',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 45,
        submittedAt: '2026-12-22T10:02:00Z',
      },
      {
        participantId: 'p2b',
        playerName: 'ExactTie',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 90,
        submittedAt: '2026-12-22T10:03:00Z',
      },
      {
        participantId: 'p0',
        playerName: 'MoreLives',
        score: 10,
        maxScore: 10,
        lives: 5,
        outcome: 'win',
        solveTimeSec: 120,
        submittedAt: '2026-12-22T10:04:00Z',
      },
    ];

    const ranked = env.FootyUI.rankOpenChallengeEntries(entries, 'top_transfers');
    assert.deepStrictEqual(
      ranked.map((r) => [r.participantId, r.rank]),
      [
        ['p0', 1], // 10/10, 5 lives
        ['p1', 2], // 10/10, 4 lives, 45s
        ['p2', 3], // 10/10, 4 lives, 90s
        ['p2b', 3], // exact tie with p2 -> rank 3
        ['p4', 5], // competition ranking skips 4 -> rank 5
      ]
    );

    // Lower-is-better mode (club_connect): win with fewer clues beats win with more clues; win beats loss
    const clueEntries = [
      {
        participantId: 'a',
        playerName: 'Missed',
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 30,
      },
      {
        participantId: 'b',
        playerName: 'FourClues',
        score: 4,
        maxScore: 5,
        lives: 0,
        outcome: 'win',
        solveTimeSec: 25,
      },
      {
        participantId: 'c',
        playerName: 'TwoClues',
        score: 2,
        maxScore: 5,
        lives: 0,
        outcome: 'win',
        solveTimeSec: 50,
      },
    ];
    const rankedClues = env.FootyUI.rankOpenChallengeEntries(clueEntries, 'club_connect');
    assert.deepStrictEqual(
      rankedClues.map((r) => r.participantId),
      ['c', 'b', 'a']
    );
  });

  // 3. Client Interactive UI Flow Tests
  await test('Client UI: header button mounts, Create modal validates blank name, creates & copies link', async () => {
    const gas = createGasSandbox();
    const env = createClientEnv({
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const res = gas.post(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });

    const ocHeaderBtn = env.document.getElementById('fa-open-challenge-btn');
    assert.ok(ocHeaderBtn, '#fa-open-challenge-btn should mount in game header');

    env.FootyUI.openOpenChallengeModal({ mode: 'create' });
    const form = env.document.getElementById('fa-oc-create-form');
    const nameInput = env.document.getElementById('fa-oc-name-input');
    const errEl = env.document.getElementById('fa-oc-form-error');
    assert.ok(form && nameInput && errEl);

    // Blank name should show error and NOT create
    nameInput.value = '   ';
    await form.onsubmit({ preventDefault() {} });
    assert.ok(!errEl.classList.contains('hidden'), 'Blank name must display inline error');

    // Valid name should create challenge, copy UTM-tagged URL, render dashboard empty state
    nameInput.value = '  Maria  ';
    await form.onsubmit({ preventDefault() {} });
    assert.strictEqual(env.clipboardWrites.length, 1);
    assert.match(
      env.clipboardWrites[0],
      /\?oc=oc_[a-z0-9]{8}&utm_source=copy_link&utm_medium=social_share&utm_campaign=open_challenge$/
    );
    const card = env.document.getElementById('fa-oc-card');
    assert.ok(
      card.innerHTML.includes('Waiting for the first score'),
      '0-entry dashboard shows empty state'
    );
    const banner = env.document.getElementById('fa-challenge-banner');
    assert.ok(banner, 'Active Open Challenge banner should be rendered');
  });

  await test('Client UI: joining via ?oc= link, finishing puzzle, end-game modal & returning player dashboard', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_999',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: {
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'partial',
        solveTimeSec: 88,
      },
    });
    const ocId = created.challenge.id;
    const mockFetch = (url, opts) => {
      if (opts && opts.method === 'POST') {
        const res = gas.post(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      }
      const u = new URL(url);
      const res = gas.get(Object.fromEntries(u.searchParams.entries()));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
    };

    // Friend opens shareable link
    const friendEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: mockFetch,
    });
    await new Promise((r) => setImmediate(r));

    // Join modal should be open with HostAlex invited message
    const card = friendEnv.document.getElementById('fa-oc-card');
    assert.ok(card.innerHTML.includes('HostAlex'), 'Join modal should display creator name');
    const joinInput = friendEnv.document.getElementById('fa-oc-join-name-input');
    const joinForm = friendEnv.document.getElementById('fa-oc-join-form');
    joinInput.value = 'FriendSam';
    await joinForm.onsubmit({ preventDefault() {} });

    // Friend completes puzzle -> FootyModal.show() auto-submits entry & shows rank card + existing share buttons
    const modal = new friendEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 61,
    });
    await new Promise((r) => setImmediate(r));

    const ocModalCard = friendEnv.document.getElementById('fa-modal-open-challenge');
    assert.ok(ocModalCard, 'End-game modal should render #fa-modal-open-challenge');
    assert.ok(ocModalCard.innerHTML.includes('Rank #1 of 2'), 'FriendSam should be Rank #1 of 2');
    assert.ok(
      friendEnv.document.getElementById('modal-share-btn'),
      'Existing Share button preserved'
    );
    assert.ok(
      friendEnv.document.getElementById('modal-copy-btn'),
      'Existing Copy button preserved'
    );
    assert.ok(
      friendEnv.document.getElementById('modal-whatsapp-btn'),
      'Existing WhatsApp button preserved'
    );

    // Open Dashboard from end-game modal -> highlights current player row with YOU badge
    const viewBoardBtn = friendEnv.document.getElementById('fa-open-challenge-view-board-btn');
    viewBoardBtn.onclick();
    const dashHtml = friendEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(dashHtml.includes('FriendSam') && dashHtml.includes('HostAlex'));
    assert.ok(dashHtml.includes('is-current-player'), 'Current player row must be highlighted');
    assert.ok(dashHtml.includes('YOU'), 'Current player row must show YOU badge');

    // Returning player reloads the same ?oc= link -> jumps straight to Dashboard with welcome-back notice
    const returningEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: Object.assign({}, friendEnv.localStorageStore),
      fetchImpl: mockFetch,
    });
    await new Promise((r) => setImmediate(r));
    const retHtml = returningEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(
      retHtml.includes('Welcome back, FriendSam!'),
      'Returning player sees welcome-back notice on dashboard'
    );
    assert.ok(!retHtml.includes('fa-oc-join-form'), 'Returning player skips join form');
  });

  await test('Client UI: invalid ?oc= ID shows friendly invalid banner and Spanish locale renders ES copy', async () => {
    const badEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=!!!',
      lang: 'en',
    });
    await new Promise((r) => setImmediate(r));
    const badBanner = badEnv.document.getElementById('fa-challenge-banner');
    assert.ok(badBanner && badBanner.classList.contains('fa-challenge-banner--invalid'));

    const esEnv = createClientEnv({
      url: 'https://playmaker.best/es/games/top_transfers_p97.html',
      lang: 'es',
    });
    esEnv.FootyUI.openOpenChallengeModal({ mode: 'create' });
    const esCard = esEnv.document.getElementById('fa-oc-card');
    assert.ok(esCard.innerHTML.includes('Crear Reto Abierto'), 'Spanish modal renders ES title');
  });

  await test('Client UI: puzzle lobby #fa-oc-lobby-btn mounts after PnP/Give Up, syncs active state, and ?mode=open-challenge auto-opens', async () => {
    // 1. Mounts after #pnp-trigger-btn on Pass & Play games
    const pnpEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      lobbyAnchorId: 'pnp-trigger-btn',
    });
    const pnpLobbyBtn = pnpEnv.document.getElementById('fa-oc-lobby-btn');
    assert.ok(pnpLobbyBtn, '#fa-oc-lobby-btn should mount after #pnp-trigger-btn');
    assert.ok(pnpLobbyBtn.innerHTML.includes('Open Challenge'));

    // 2. Mounts after #give-up-btn on non-Pass-&-Play games
    const giveUpEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      lobbyAnchorId: 'give-up-btn',
    });
    const giveUpLobbyBtn = giveUpEnv.document.getElementById('fa-oc-lobby-btn');
    assert.ok(giveUpLobbyBtn, '#fa-oc-lobby-btn should mount after #give-up-btn');

    // Clicking #fa-oc-lobby-btn opens the Create Open Challenge modal
    giveUpLobbyBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      giveUpEnv.document.getElementById('fa-oc-create-form'),
      'Clicking #fa-oc-lobby-btn should open Create modal'
    );

    // Active challenge banner updates #fa-oc-lobby-btn to active Leaderboard state
    giveUpEnv.FootyUI.renderOpenChallengeBanner({
      id: 'oc_actv1234',
      creatorName: 'Host',
      entries: [],
    });
    assert.ok(
      giveUpLobbyBtn.classList.contains('is-active'),
      'Active challenge must mark #fa-oc-lobby-btn as is-active'
    );
    assert.strictEqual(giveUpLobbyBtn.getAttribute('aria-pressed'), 'true');

    // 3. ?mode=open-challenge auto-opens Create modal on boot
    const deepLinkEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?mode=open-challenge',
      lobbyAnchorId: 'give-up-btn',
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(
      deepLinkEnv.document.getElementById('fa-oc-create-form'),
      '?mode=open-challenge should auto-open Create modal on boot'
    );
  });

  await test('Client UI: all 7 Open Challenge funnel events fire with tiebreaker & surface metadata', async () => {
    const gas = createGasSandbox();
    const webhookEvents = [];
    const gtagEvents = [];

    const makeTrackingEnv = ({ url, localStore = {}, fetchExtra = null }) => {
      const env = createClientEnv({
        url,
        localStore: Object.assign({ playmaker_cookie_consent: 'granted' }, localStore),
        fetchImpl: (fetchUrl, opts) => {
          if (opts && opts.method === 'POST') {
            const parsed = JSON.parse(opts.body);
            if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              webhookEvents.push(...parsed.events);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (parsed.type === 'event') {
              webhookEvents.push(parsed);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (fetchExtra) {
              const extra = fetchExtra(fetchUrl, opts, parsed);
              if (extra) return extra;
            }
            const res = gas.post(parsed);
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(fetchUrl);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      env.window.gtag = (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      };
      return env;
    };

    // 1. Create with initial entry (solveTimeSec + rarityScore) -> open_challenge_created
    const hostEnv = makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
    });
    const created = await hostEnv.FootyUI.createOpenChallenge({
      creatorName: 'HostOne',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: {
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
        solveTimeSec: 72,
        rarityScore: 84,
      },
    });
    const ocId = created.challenge.id;
    const createdEv = webhookEvents.find((e) => e.eventName === 'open_challenge_created');
    assert.ok(createdEv, 'open_challenge_created must fire');
    assert.strictEqual(createdEv.challenge_id, ocId);
    assert.strictEqual(createdEv.solve_time_sec, 72);
    assert.strictEqual(createdEv.rarity_score, 84);
    assert.ok(createdEv.extraDetails.includes(`challenge_id: ${ocId}`));
    assert.ok(createdEv.extraDetails.includes('solve_time_sec: 72'));
    assert.ok(createdEv.extraDetails.includes('rarity_score: 84'));

    // 2. Invalid malformed_id & not_found -> challenge_link_invalid
    const malformedEnv = makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=bad!',
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(malformedEnv.document.getElementById('fa-challenge-banner'));
    const malformedEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' && e.extraDetails.includes('reason: malformed_id')
    );
    assert.ok(malformedEv, 'challenge_link_invalid (malformed_id) must fire');

    makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_missing99',
    });
    await new Promise((r) => setImmediate(r));
    const notFoundEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' &&
        e.challenge_id === 'oc_missing99' &&
        e.extraDetails.includes('reason: not_found')
    );
    assert.ok(notFoundEv, 'challenge_link_invalid (not_found) must fire');

    // 3. Friend opens valid ?oc= link -> open_challenge_opened, peek board, join, complete, share
    const friendEnv = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_friend_two_99' },
    });
    await new Promise((r) => setImmediate(r));
    const openedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_opened' && e.challenge_id === ocId
    );
    assert.ok(openedEv, 'open_challenge_opened must fire');
    assert.ok(openedEv.extraDetails.includes('already_submitted: false'));

    // Join form submit -> open_challenge_joined
    const joinInput = friendEnv.document.getElementById('fa-oc-join-name-input');
    const joinForm = friendEnv.document.getElementById('fa-oc-join-form');
    joinInput.value = 'GuestTwo';
    await joinForm.onsubmit({ preventDefault() {} });
    const joinedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_joined' && e.challenge_id === ocId
    );
    assert.ok(joinedEv, 'open_challenge_joined must fire');

    // Banner copy button -> open_challenge_shared (oc_banner)
    const bannerCopyBtn = friendEnv.document.getElementById('fa-oc-banner-copy-btn');
    bannerCopyBtn.onclick();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.method === 'clipboard' &&
          e.shareChannel === 'copy_link' &&
          e.share_surface === 'oc_banner'
      ),
      'open_challenge_shared must fire from banner copy button'
    );

    // Complete puzzle -> open_challenge_completed with tiebreaker fields
    const modal = new friendEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 54,
      rarityScore: 91,
    });
    await new Promise((r) => setImmediate(r));

    const completedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_completed' && e.challenge_id === ocId
    );
    assert.ok(completedEv, 'open_challenge_completed must fire');
    assert.strictEqual(completedEv.solve_time_sec, 54);
    assert.strictEqual(completedEv.rarity_score, 91);
    assert.ok(completedEv.extraDetails.includes(`challenge_id: ${ocId}`));
    assert.ok(completedEv.extraDetails.includes('solve_time_sec: 54'));
    assert.ok(completedEv.extraDetails.includes('rarity_score: 91'));

    // End-game modal view board + copy -> open_challenge_leaderboard_viewed & open_challenge_shared
    friendEnv.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.share_surface === 'end_modal'
      ),
      'open_challenge_shared must fire from end-game modal copy button'
    );

    friendEnv.document.getElementById('fa-open-challenge-view-board-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'end_modal' &&
          e.extraDetails.includes('is_refresh: false')
      ),
      'open_challenge_leaderboard_viewed must fire from end-game modal'
    );

    // Dashboard WhatsApp share & Refresh
    friendEnv.document.getElementById('fa-oc-wa-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.method === 'whatsapp' &&
          e.shareChannel === 'whatsapp' &&
          e.share_surface === 'oc_dashboard'
      ),
      'open_challenge_shared must fire for WhatsApp share'
    );

    await friendEnv.document.getElementById('fa-oc-refresh-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'oc_dashboard_refresh' &&
          e.extraDetails.includes('is_refresh: true')
      ),
      'open_challenge_leaderboard_viewed must fire on dashboard refresh with is_refresh: true'
    );

    // Header button -> open_challenge_leaderboard_viewed with header_btn
    friendEnv.document.getElementById('fa-open-challenge-btn').click();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'header_btn'
      ),
      'open_challenge_leaderboard_viewed must fire from header button'
    );

    // GA4 gtag forwarding includes challenge_id and solve_time_sec
    const gtagCompleted = gtagEvents.find((e) => e.name === 'open_challenge_completed');
    assert.ok(gtagCompleted, 'gtag must receive open_challenge_completed');
    assert.strictEqual(gtagCompleted.params.challenge_id, ocId);
    assert.strictEqual(gtagCompleted.params.solve_time_sec, 54);
    assert.strictEqual(gtagCompleted.params.rarity_score, 91);
  });

  await test('Client UI: modal restore skips duplicate submit_open_challenge_entry POST and clipboard falls back cleanly', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostBob',
      participantId: 'p_host_bob',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const ocId = created.challenge.id;
    let submitPostCount = 0;

    const env = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (parsed.type === 'submit_open_challenge_entry') submitPostCount += 1;
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));

    env.document.getElementById('fa-oc-join-name-input').value = 'Restorer';
    await env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    // First completion submits exactly once
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 4,
      solveTimeSec: 48,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(submitPostCount, 1, 'Initial completion should POST once');

    // Modal restore emits ZERO additional POSTs
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 4,
      solveTimeSec: 48,
      isRestore: true,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(submitPostCount, 1, 'Restored modal must emit zero duplicate POSTs');

    // Direct duplicate submitOpenChallengeEntry also short-circuits before fetch
    const dupRes = await env.FootyUI.submitOpenChallengeEntry(ocId, {
      score: 10,
      maxScore: 10,
      lives: 4,
      won: true,
    });
    assert.strictEqual(dupRes.duplicate, true);
    assert.strictEqual(
      submitPostCount,
      1,
      'Direct duplicate submit must short-circuit without POST'
    );

    // Clipboard fallback: navigator.clipboard.writeText rejects -> execCommand('copy') succeeds
    const toasts = [];
    env.FootyUI.toast = (msg) => toasts.push(msg);
    let execCommandCalls = 0;
    env.window.navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    env.document.execCommand = (cmd) => {
      if (cmd === 'copy') execCommandCalls += 1;
      return true;
    };
    const origCreateEl = env.document.createElement;
    env.document.createElement = (tag) => {
      const el = origCreateEl(tag);
      el.select = () => {};
      return el;
    };

    env.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(execCommandCalls, 1, 'Modal copy must fall back to execCommand("copy")');
    assert.strictEqual(toasts[toasts.length - 1], 'Challenge link copied!');

    // Both clipboard and execCommand fail -> suppress success toast, show failure toast
    env.document.execCommand = () => false;
    env.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      toasts[toasts.length - 1],
      'Could not copy link automatically.',
      'Copy failure must suppress success toast and show failure message'
    );
  });

  // 4. GAS Cache-First, Sheets v4 Fast Path, Indexed Lookup & Benchmark Tests
  await test('GAS v4: warm create_open_challenge and submit_open_challenge_entry use zero SpreadsheetApp opens and zero sheet reads', () => {
    const gas = createGasSandbox({ enableSheetsV4: true, enableTextFinder: true });

    // Cold bootstrap creates both sheets, persists spreadsheet ID, and sets sheet-initialized cache flags
    const bootstrap = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Init',
      participantId: 'p_init',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 8, maxScore: 10, lives: 3, outcome: 'partial', solveTimeSec: 60 },
    });
    assert.strictEqual(bootstrap.status, 'success');
    assert.strictEqual(
      gas.cacheTtls.get('open_challenge_v1_' + bootstrap.challenge.id),
      21600,
      'Open Challenge cache TTL must be 21600 seconds (6 hours)'
    );

    // Warm create_open_challenge (with initialEntry): zero SpreadsheetApp opens, 2 Sheets v4 appends
    gas.resetMetrics();
    const warmCreated = gas.post({
      type: 'create_open_challenge',
      creatorName: 'WarmCreator',
      participantId: 'p_warm_creator',
      gameId: 'top_transfers',
      puzzleNum: 98,
      lang: 'es',
      initialEntry: { score: 10, maxScore: 10, lives: 5, outcome: 'win', solveTimeSec: 42 },
    });
    assert.strictEqual(warmCreated.status, 'success');
    assert.strictEqual(
      gas.metrics.spreadsheetOpens,
      0,
      'Warm create_open_challenge must make zero SpreadsheetApp.getActiveSpreadsheet calls'
    );
    assert.strictEqual(gas.metrics.getDataRangeCalls, 0);
    assert.strictEqual(gas.metrics.sheetsAppendCalls, 2);
    assert.deepStrictEqual(gas.metrics.sheetsAppendArgs[0].opts, {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });
    assert.deepStrictEqual(gas.metrics.sheetsAppendArgs[1].opts, {
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
    });

    // Warm submit_open_challenge_entry: zero SpreadsheetApp opens, zero sheet reads, 1 Sheets v4 append
    gas.resetMetrics();
    const warmSubmit = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: warmCreated.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'FriendOne',
      score: 9,
      maxScore: 10,
      lives: 4,
      outcome: 'partial',
      solveTimeSec: 55,
      rarityScore: 120,
    });
    assert.strictEqual(warmSubmit.status, 'success');
    assert.strictEqual(warmSubmit.duplicate, false);
    assert.strictEqual(warmSubmit.challenge.entries.length, 2);
    assert.strictEqual(
      gas.metrics.spreadsheetOpens,
      0,
      'Warm submit_open_challenge_entry must make zero SpreadsheetApp.getActiveSpreadsheet calls'
    );
    assert.strictEqual(
      gas.metrics.getDataRangeCalls,
      0,
      'Warm submit_open_challenge_entry must make zero getDataRange calls'
    );
    assert.strictEqual(
      gas.metrics.sheetsBatchGetCalls,
      0,
      'Warm submit_open_challenge_entry must make zero sheet read RPCs'
    );
    assert.strictEqual(gas.metrics.cellsRead, 0);
    assert.strictEqual(gas.metrics.sheetsAppendCalls, 1);

    // Warm duplicate submit: zero reads, zero writes, zero SpreadsheetApp opens
    gas.resetMetrics();
    const warmDup = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: warmCreated.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'FriendOne',
      score: 1,
      maxScore: 10,
      lives: 0,
      outcome: 'loss',
    });
    assert.strictEqual(warmDup.status, 'success');
    assert.strictEqual(warmDup.duplicate, true);
    assert.strictEqual(warmDup.entry.score, 9);
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(gas.metrics.sheetsBatchGetCalls, 0);
    assert.strictEqual(gas.metrics.sheetsAppendCalls, 0);

    // Warm max-entries limit enforcement from cache without touching Sheets
    const maxCacheKey = 'open_challenge_v1_' + warmCreated.challenge.id;
    const cachedObj = JSON.parse(gas.cacheStore.get(maxCacheKey));
    while (cachedObj.entries.length < 200) {
      cachedObj.entries.push({
        participantId: 'p_fill_' + cachedObj.entries.length,
        playerName: 'Fill',
        score: 5,
        maxScore: 10,
        lives: 2,
        outcome: 'partial',
        submittedAt: '2026-12-23T00:00:00Z',
      });
    }
    gas.cacheStore.set(maxCacheKey, JSON.stringify(cachedObj));
    gas.resetMetrics();
    const limitRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: warmCreated.challenge.id,
      participantId: 'p_overflow',
      playerName: 'Overflow',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(limitRes.status, 'error');
    assert.match(limitRes.message, /limit reached/i);
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(gas.metrics.sheetsAppendCalls, 0);
  });

  await test('GAS v4: cold get_open_challenge and submit_open_challenge_entry use indexed batchGet without getDataRange', () => {
    const gas = createGasSandbox({ enableSheetsV4: true, enableTextFinder: true });

    // Create two challenges and interleave entries so target entries span non-contiguous ranges
    const c1 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alpha',
      participantId: 'p_alpha',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 8, maxScore: 10, lives: 3, outcome: 'partial', solveTimeSec: 70 },
    });
    const c2 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Beta',
      participantId: 'p_beta',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 9, maxScore: 10, lives: 4, outcome: 'partial', solveTimeSec: 65 },
    });
    gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: c1.challenge.id,
      participantId: 'p_alpha_2',
      playerName: 'Alpha2',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 40,
    });
    gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: c1.challenge.id,
      participantId: 'p_alpha_3',
      playerName: 'Alpha3',
      score: 7,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
      solveTimeSec: 80,
    });

    // Expire challenge cache entry only (keep spreadsheetId persisted in ScriptProperties)
    gas.cacheStore.delete('open_challenge_v1_' + c1.challenge.id);
    gas.resetMetrics();

    const coldGet = gas.get({ action: 'get_open_challenge', id: c1.challenge.id });
    assert.strictEqual(coldGet.status, 'success');
    assert.strictEqual(coldGet.challenge.id, c1.challenge.id);
    assert.strictEqual(coldGet.challenge.entries.length, 3);
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(gas.metrics.getDataRangeCalls, 0);
    assert.strictEqual(gas.metrics.sheetsBatchGetCalls, 2);
    assert.deepStrictEqual(gas.metrics.sheetsBatchGetRanges[0], [
      'Open_Challenges!A2:A',
      'Open_Challenge_Entries!A2:A',
    ]);
    assert.deepStrictEqual(gas.metrics.sheetsBatchGetRanges[1], [
      'Open_Challenges!A2:N2',
      'Open_Challenge_Entries!A2:K2',
      'Open_Challenge_Entries!A4:K5',
    ]);

    // Cold submit after cache expiry: 2 batchGets + 1 append, 0 SpreadsheetApp opens, 0 getDataRange
    gas.cacheStore.delete('open_challenge_v1_' + c2.challenge.id);
    gas.resetMetrics();
    const coldSubmit = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: c2.challenge.id,
      participantId: 'p_beta_2',
      playerName: 'Beta2',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 45,
    });
    assert.strictEqual(coldSubmit.status, 'success');
    assert.strictEqual(coldSubmit.duplicate, false);
    assert.strictEqual(coldSubmit.challenge.entries.length, 2);
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(gas.metrics.getDataRangeCalls, 0);
    assert.strictEqual(gas.metrics.sheetsBatchGetCalls, 2);
    assert.strictEqual(gas.metrics.sheetsAppendCalls, 1);

    // Cold not_found should stop after the first column-A batchGet
    gas.resetMetrics();
    const notFound = gas.get({ action: 'get_open_challenge', id: 'oc_notfound1' });
    assert.strictEqual(notFound.status, 'not_found');
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(gas.metrics.sheetsBatchGetCalls, 1);
  });

  await test('GAS fallback: Sheets v4 failures and unavailable environments fall back cleanly to SpreadsheetApp (TextFinder and minimal)', () => {
    const gasV4Fail = createGasSandbox({
      enableSheetsV4: true,
      failSheetsV4: true,
      enableTextFinder: true,
    });
    const gasMinimal = createGasSandbox({
      enableSheetsV4: false,
      enableTextFinder: false,
    });

    // Create on both sandboxes
    const createdFail = gasV4Fail.post({
      type: 'create_open_challenge',
      creatorName: '=SUM(1,2)',
      participantId: 'p_creator',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 9, maxScore: 10, lives: 4, outcome: 'partial', solveTimeSec: 50 },
    });
    const createdMin = gasMinimal.post({
      type: 'create_open_challenge',
      creatorName: '=SUM(1,2)',
      participantId: 'p_creator',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 9, maxScore: 10, lives: 4, outcome: 'partial', solveTimeSec: 50 },
    });
    assert.strictEqual(createdFail.status, 'success');
    assert.strictEqual(createdMin.status, 'success');
    assert.strictEqual(createdFail.challenge.creatorName, createdMin.challenge.creatorName);

    // Clear cache so get_open_challenge exercises Sheets v4 failure -> TextFinder fallback vs getDataRange fallback
    gasV4Fail.cacheStore.delete('open_challenge_v1_' + createdFail.challenge.id);
    gasMinimal.cacheStore.delete('open_challenge_v1_' + createdMin.challenge.id);
    gasV4Fail.resetMetrics();

    const fetchedFail = gasV4Fail.get({
      action: 'get_open_challenge',
      id: createdFail.challenge.id,
    });
    const fetchedMin = gasMinimal.get({
      action: 'get_open_challenge',
      id: createdMin.challenge.id,
    });
    assert.strictEqual(fetchedFail.status, 'success');
    assert.strictEqual(fetchedMin.status, 'success');
    assert.strictEqual(fetchedFail.challenge.creatorName, fetchedMin.challenge.creatorName);
    assert.strictEqual(fetchedFail.challenge.entries.length, 1);
    assert.strictEqual(fetchedMin.challenge.entries.length, 1);
    assert.strictEqual(
      fetchedFail.challenge.entries[0].score,
      fetchedMin.challenge.entries[0].score
    );
    assert.strictEqual(
      gasV4Fail.metrics.getDataRangeCalls,
      0,
      'SpreadsheetApp fallback with createTextFinder must not call getDataRange'
    );
    assert.ok(gasV4Fail.metrics.textFinderCalls >= 2, 'Should use createTextFinder on both sheets');

    // Submit on Sheets v4 failure -> falls back cleanly to SpreadsheetApp appendRow
    gasV4Fail.cacheStore.delete('open_challenge_v1_' + createdFail.challenge.id);
    const subFail = gasV4Fail.post({
      type: 'submit_open_challenge_entry',
      challengeId: createdFail.challenge.id,
      participantId: 'p_joiner',
      playerName: 'Joiner',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 39,
    });
    const subMin = gasMinimal.post({
      type: 'submit_open_challenge_entry',
      challengeId: createdMin.challenge.id,
      participantId: 'p_joiner',
      playerName: 'Joiner',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 39,
    });
    assert.strictEqual(subFail.status, 'success');
    assert.strictEqual(subMin.status, 'success');
    assert.strictEqual(subFail.duplicate, false);
    assert.strictEqual(subFail.challenge.entries.length, 2);
    assert.strictEqual(subMin.challenge.entries.length, 2);
  });

  await test('GAS benchmark: multi-thousand-row dataset eliminates full-sheet scans and records before/after metrics', () => {
    const CHALLENGE_ROWS = 2000;
    const ENTRY_ROWS = 5000;
    const TARGET_ID = 'oc_bench999';

    function seedLargeSheets(gas) {
      const cSheet =
        gas.sandbox.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Open_Challenges');
      cSheet._rows.push([
        'Challenge ID',
        'Created At',
        'Game ID',
        'Puzzle Number',
        'League Slug',
        'Creator Name',
        'Creator Participant ID',
        'Puzzle URL',
        'Lang',
      ]);
      for (let i = 1; i <= CHALLENGE_ROWS; i++) {
        const id = i === 1850 ? TARGET_ID : 'oc_' + String(10000000 + i).slice(-8);
        cSheet._rows.push([
          id,
          '2026-12-23T00:00:00Z',
          'top_transfers',
          97,
          '',
          'Player' + i,
          'p_' + i,
          'https://playmaker.best/games/top_transfers_p97.html',
          'en',
        ]);
      }

      const eSheet =
        gas.sandbox.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Open_Challenge_Entries');
      eSheet._rows.push([
        'Challenge ID',
        'Participant ID',
        'Player Name',
        'Score',
        'Max Score',
        'Lives',
        'Attempts',
        'Outcome',
        'Solve Time Sec',
        'Rarity Score',
        'Submitted At',
      ]);
      const targetEntryRows = new Set([1200, 1201, 1202, 4500, 4501]);
      for (let j = 1; j <= ENTRY_ROWS; j++) {
        const isTarget = targetEntryRows.has(j);
        const id = isTarget
          ? TARGET_ID
          : 'oc_' + String(10000000 + ((j % CHALLENGE_ROWS) + 1)).slice(-8);
        eSheet._rows.push([
          id,
          'p_entry_' + j,
          'Entrant' + j,
          8,
          10,
          3,
          '',
          'partial',
          60,
          '',
          '2026-12-23T00:00:00Z',
        ]);
      }
      gas.scriptProps.set('SHEET_SPREADSHEET_ID', 'sheet_test_123');
      gas.cacheStore.set('sheet_init_v1_open_challenges', 'true');
      gas.cacheStore.set('sheet_init_v1_open_challenge_entries', 'true');
      gas.cacheStore.set(
        'sheet_headers_v1_open_challenges',
        JSON.stringify([
          'Challenge ID',
          'Created At',
          'Game ID',
          'Puzzle Number',
          'League Slug',
          'Creator Name',
          'Creator Participant ID',
          'Puzzle URL',
          'Lang',
          'Match ID',
          'Next Challenge ID',
          'Max Score',
          'Series ID',
          'Parent Challenge ID',
        ])
      );
      gas.cacheStore.set(
        'sheet_headers_v1_open_challenge_entries',
        JSON.stringify(eSheet._rows[0])
      );
      gas.resetMetrics();
    }

    // Baseline: minimal full-sheet scan (simulates pre-optimization getDataRange behavior)
    const legacyGas = createGasSandbox({ enableSheetsV4: false, enableTextFinder: false });
    seedLargeSheets(legacyGas);
    const tLegacyStart = process.hrtime.bigint();
    const legacyRes = legacyGas.get({ action: 'get_open_challenge', id: TARGET_ID });
    const legacyMs = Number(process.hrtime.bigint() - tLegacyStart) / 1e6;
    assert.strictEqual(legacyRes.status, 'success');
    assert.strictEqual(legacyRes.challenge.entries.length, 5);
    const legacyCellsRead = legacyGas.metrics.cellsRead;
    assert.strictEqual(legacyGas.metrics.getDataRangeCalls, 2);

    // Optimized cold get_open_challenge via Sheets v4 indexed batchGet
    const v4Gas = createGasSandbox({ enableSheetsV4: true, enableTextFinder: true });
    seedLargeSheets(v4Gas);
    const tColdStart = process.hrtime.bigint();
    const coldRes = v4Gas.get({ action: 'get_open_challenge', id: TARGET_ID });
    const coldMs = Number(process.hrtime.bigint() - tColdStart) / 1e6;
    assert.strictEqual(coldRes.status, 'success');
    assert.strictEqual(coldRes.challenge.entries.length, 5);
    assert.strictEqual(v4Gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(
      v4Gas.metrics.getDataRangeCalls,
      0,
      'Cold Sheets v4 lookup must never fall back to getDataRange'
    );
    assert.strictEqual(v4Gas.metrics.sheetsBatchGetCalls, 2);
    const coldV4CellsRead = v4Gas.metrics.cellsRead;
    assert.ok(
      coldV4CellsRead < legacyCellsRead * 0.15,
      `Expected >85% cell read reduction on cold miss (${coldV4CellsRead} vs ${legacyCellsRead})`
    );

    // Optimized warm submit_open_challenge_entry via CacheService + Sheets v4 append
    v4Gas.resetMetrics();
    const tWarmStart = process.hrtime.bigint();
    const warmRes = v4Gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: TARGET_ID,
      participantId: 'p_new_bench',
      playerName: 'BenchPlayer',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 38,
    });
    const warmMs = Number(process.hrtime.bigint() - tWarmStart) / 1e6;
    assert.strictEqual(warmRes.status, 'success');
    assert.strictEqual(warmRes.challenge.entries.length, 6);
    assert.strictEqual(v4Gas.metrics.spreadsheetOpens, 0);
    assert.strictEqual(v4Gas.metrics.getDataRangeCalls, 0);
    assert.strictEqual(v4Gas.metrics.sheetsBatchGetCalls, 0);
    assert.strictEqual(v4Gas.metrics.cellsRead, 0);
    assert.strictEqual(v4Gas.metrics.sheetsAppendCalls, 1);

    console.log(
      `    [Benchmark ${CHALLENGE_ROWS} challenges / ${ENTRY_ROWS} entries] ` +
        `Legacy full scan: ${legacyCellsRead} cells (${legacyMs.toFixed(2)}ms) | ` +
        `Sheets v4 cold lookup: ${coldV4CellsRead} cells, 2 batchGet, 0 workbook opens (${coldMs.toFixed(2)}ms) | ` +
        `Cache-first warm submit: 0 cells read, 0 workbook opens, 1 append (${warmMs.toFixed(2)}ms)`
    );
  });

  await test('Client UI: createOpenChallenge fails explicitly on backend error with inline alert & one-tap retry (EN & ES)', async () => {
    const cases = [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        expectedErr: "Couldn't create your Open Challenge right now",
        expectedRetry: 'Try Again',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers_p97.html',
        expectedErr: 'No pudimos crear tu Reto Abierto ahora mismo',
        expectedRetry: 'Reintentar',
      },
    ];

    for (const c of cases) {
      const gas = createGasSandbox();
      let failBackend = true;
      const toasts = [];
      const env = createClientEnv({
        url: c.url,
        lang: c.lang,
        fetchImpl: (url, opts) => {
          if (failBackend) {
            return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
          }
          if (opts && opts.method === 'POST') {
            const res = gas.post(JSON.parse(opts.body));
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(url);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      const toastContainer = env.document.createElement('div');
      toastContainer.id = 'fa-toast-container';
      const origAppendToast = toastContainer.appendChild.bind(toastContainer);
      toastContainer.appendChild = (item) => {
        toasts.push({ msg: item.textContent, className: item.className });
        return origAppendToast(item);
      };
      env.document.body.appendChild(toastContainer);

      // Direct createOpenChallenge returns error and writes zero localOnly storage entries
      const directRes = await env.FootyUI.createOpenChallenge({
        creatorName: 'Alex',
        gameId: 'top_transfers',
        puzzleNum: 97,
      });
      assert.strictEqual(directRes.status, 'error');
      assert.ok(directRes.message.includes(c.expectedErr));
      assert.strictEqual(env.localStorageStore.fa_open_challenges_v1, undefined);
      assert.strictEqual(env.FootyUI.getActiveOpenChallenge('top_transfers', 97), null);
      assert.deepStrictEqual(
        Object.keys(env.sessionStorageStore).filter((k) => k !== 'fa_pre_consent_queue'),
        []
      );

      // Modal flow: submit while backend returns 500 -> inline alert, no copy, name preserved, retry enabled
      env.FootyUI.openOpenChallengeModal({ mode: 'create' });
      const form = env.document.getElementById('fa-oc-create-form');
      const nameInput = env.document.getElementById('fa-oc-name-input');
      const errEl = env.document.getElementById('fa-oc-form-error');
      const submitBtn = env.document.getElementById('fa-oc-submit-create-btn');

      nameInput.value = 'Alex';
      await form.onsubmit({ preventDefault() {} });

      assert.ok(!errEl.classList.contains('hidden'), `${c.lang}: inline alert must be visible`);
      assert.strictEqual(errEl.getAttribute('role'), 'alert');
      assert.ok(
        errEl.textContent.includes(c.expectedErr),
        `${c.lang}: expected localized error message, got: ${errEl.textContent}`
      );
      assert.strictEqual(env.clipboardWrites.length, 0, 'Must NOT copy dead link on failure');
      assert.strictEqual(toasts.length, 0, 'Must NOT show copy success toast on failure');
      assert.strictEqual(nameInput.value, 'Alex', 'Entered display name must remain intact');
      assert.strictEqual(submitBtn.disabled, false, 'Submit button must be re-enabled for retry');
      assert.ok(
        submitBtn.innerHTML.includes(c.expectedRetry),
        `${c.lang}: submit button should show retry CTA (${c.expectedRetry})`
      );
      assert.strictEqual(env.localStorageStore.fa_open_challenges_v1, undefined);

      // Retry after backend recovers -> creates challenge, copies link, opens dashboard
      failBackend = false;
      await form.onsubmit({ preventDefault() {} });
      assert.strictEqual(env.clipboardWrites.length, 1);
      assert.match(
        env.clipboardWrites[0],
        /\?oc=oc_[a-z0-9]{8}&utm_source=copy_link&utm_medium=social_share&utm_campaign=open_challenge$/
      );
      assert.ok(env.document.getElementById('fa-oc-share-url-input'));
      const cached = JSON.parse(env.localStorageStore.fa_open_challenges_v1 || '{}');
      const ids = Object.keys(cached);
      assert.strictEqual(ids.length, 1);
      assert.ok(!cached[ids[0]].localOnly, 'Created challenge must not be localOnly');
    }
  });

  await test('Client UI: fetchOpenChallenge distinguishes networkError/error from not_found and Refresh shows localized failure toast (EN & ES)', async () => {
    const cases = [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        cachedToast: "Couldn't refresh live rankings. Showing last saved standings.",
        uncachedToast: "Couldn't refresh live rankings right now. Please try again.",
        updatedToast: 'Updated just now',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers_p97.html',
        cachedToast:
          'No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.',
        uncachedToast:
          'No se pudo actualizar la clasificación en vivo ahora mismo. Inténtalo de nuevo.',
        updatedToast: 'Actualizado ahora',
      },
    ];

    for (const c of cases) {
      const gas = createGasSandbox();
      const created = gas.post({
        type: 'create_open_challenge',
        creatorName: 'HostAlex',
        participantId: 'p_host_1',
        gameId: 'top_transfers',
        puzzleNum: 97,
        initialEntry: {
          score: 9,
          maxScore: 10,
          lives: 4,
          outcome: 'partial',
          solveTimeSec: 70,
        },
      });
      const ocId = created.challenge.id;

      let mode = 'ok';
      const toasts = [];
      const env = createClientEnv({
        url: `${c.url}?oc=${ocId}`,
        lang: c.lang,
        fetchImpl: (url, opts) => {
          if (mode === 'offline') return Promise.reject(new Error('offline'));
          if (mode === '500') {
            return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
          }
          if (opts && opts.method === 'POST') {
            const res = gas.post(JSON.parse(opts.body));
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(url);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      await new Promise((r) => setImmediate(r));
      const toastContainer = env.document.createElement('div');
      toastContainer.id = 'fa-toast-container';
      const origAppendToast = toastContainer.appendChild.bind(toastContainer);
      toastContainer.appendChild = (item) => {
        toasts.push({ msg: item.textContent, className: item.className });
        return origAppendToast(item);
      };
      env.document.body.appendChild(toastContainer);

      // Open dashboard with cached challenge
      env.FootyUI.openOpenChallengeModal({ mode: 'dashboard' });

      // 1. Fresh refresh -> toasts "Updated just now"
      await env.document.getElementById('fa-oc-refresh-btn').onclick();
      assert.strictEqual(toasts[toasts.length - 1].msg, c.updatedToast);

      // 2. Offline refresh with cached entry -> fetchOpenChallenge sets networkError + fromCache,
      //    dashboard keeps rows, resets button, toasts cached error instead of "Updated just now"
      mode = 'offline';
      const cachedFetch = await env.FootyUI.fetchOpenChallenge(ocId);
      assert.strictEqual(cachedFetch.status, 'success');
      assert.strictEqual(cachedFetch.fromCache, true);
      assert.strictEqual(cachedFetch.networkError, true);

      const refreshBtn = env.document.getElementById('fa-oc-refresh-btn');
      await refreshBtn.onclick();
      assert.strictEqual(refreshBtn.disabled, false);
      assert.strictEqual(toasts[toasts.length - 1].msg, c.cachedToast);
      assert.ok(toasts[toasts.length - 1].className.includes('fa-toast-error'));
      assert.ok(
        env.document.getElementById('fa-oc-card').innerHTML.includes('HostAlex'),
        'Previously loaded leaderboard rows must stay visible'
      );

      // 3. Uncached HTTP 500 -> fetchOpenChallenge returns status: 'error' (distinct from 'not_found')
      delete env.localStorageStore.fa_open_challenges_v1;
      mode = '500';
      const errFetch = await env.FootyUI.fetchOpenChallenge(ocId);
      assert.strictEqual(errFetch.status, 'error');
      assert.strictEqual(errFetch.networkError, true);

      await refreshBtn.onclick();
      assert.strictEqual(refreshBtn.disabled, false);
      assert.strictEqual(toasts[toasts.length - 1].msg, c.uncachedToast);
      assert.ok(toasts[toasts.length - 1].className.includes('fa-toast-error'));

      // 4. Genuine not_found from backend stays status: 'not_found'
      mode = 'ok';
      const nfFetch = await env.FootyUI.fetchOpenChallenge('oc_missing9');
      assert.strictEqual(nfFetch.status, 'not_found');
    }
  });

  await test('Client UI: submitOpenChallengeEntry returns synced: false on POST failure and modal surfaces warning toast', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const ocId = created.challenge.id;
    let failSubmit = false;
    const toasts = [];

    const env = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (failSubmit && parsed.type === 'submit_open_challenge_entry') {
            return Promise.reject(new Error('network down'));
          }
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));
    env.FootyUI.toast = (msg, type) => toasts.push({ msg, type });

    env.document.getElementById('fa-oc-join-name-input').value = 'OfflinePlayer';
    await env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    failSubmit = true;
    const directSub = await env.FootyUI.submitOpenChallengeEntry(ocId, {
      score: 8,
      maxScore: 10,
      lives: 3,
      won: false,
      isPartial: true,
    });
    assert.strictEqual(directSub.status, 'pending_sync');
    assert.strictEqual(directSub.synced, false);
    assert.strictEqual(directSub.pendingSync, true);

    // Reset joined record to idle before testing end-game modal initial submit failure
    // (because modal.show now skips auto-submit when already pending_sync).
    const joinedKey = `fa_oc_joined_${ocId}`;
    const joinedRec = JSON.parse(env.window.localStorage.getItem(joinedKey));
    env.window.localStorage.setItem(
      joinedKey,
      JSON.stringify({
        participantId: joinedRec.participantId,
        playerName: joinedRec.playerName,
        submitted: false,
        syncStatus: 'idle',
      })
    );

    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 50,
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(
      toasts.some(
        (t) => t.msg.includes("couldn't sync to the live leaderboard") && t.type === 'error'
      ),
      'End-game modal must surface non-blocking warning toast when score fails to sync'
    );
  });

  await test('Client: pending_sync queues transient failures, supports Retry CTA & reload auto-retry, and surfaces terminal errors in EN/ES', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const ocId = created.challenge.id;

    // 1. Network error & Server busy -> pending_sync (not submitted: true)
    let failMode = 'network';
    const env = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      lang: 'en',
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (parsed.type === 'submit_open_challenge_entry') {
            if (failMode === 'network') return Promise.reject(new Error('Offline'));
            if (failMode === 'busy') {
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({ status: 'error', message: 'Server busy, please retry' }),
              });
            }
            if (failMode === 'limit') {
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({
                    status: 'error',
                    message: 'Challenge participant limit reached',
                  }),
              });
            }
          }
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));

    env.document.getElementById('fa-oc-join-name-input').value = 'Jordan';
    await env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    // End-game submission fails due to network error -> pending_sync
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 4,
      solveTimeSec: 52,
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const joinedRaw = JSON.parse(env.localStorageStore['fa_oc_joined_' + ocId]);
    assert.strictEqual(joinedRaw.submitted, false, 'Failed submit must NOT set submitted: true');
    assert.strictEqual(joinedRaw.syncStatus, 'pending_sync', 'Must persist pending_sync status');
    assert.strictEqual(
      env.FootyUI.hasSubmittedOpenChallenge(ocId),
      false,
      'hasSubmittedOpenChallenge must return false for pending_sync'
    );
    const retryBtn = env.document.getElementById('fa-open-challenge-retry-btn');
    assert.ok(retryBtn, 'End-game modal must render explicit Retry CTA when pending_sync');

    // Server busy also remains pending_sync (advance past initial backoff cooldown for auto_retry)
    failMode = 'busy';
    const pendingBeforeBusy = JSON.parse(env.localStorageStore['fa_oc_joined_' + ocId]);
    pendingBeforeBusy.nextRetryAt = Date.now() - 1000;
    env.localStorageStore['fa_oc_joined_' + ocId] = JSON.stringify(pendingBeforeBusy);
    const busyRes = await env.FootyUI.retryPendingOpenChallengeSync(ocId);
    assert.strictEqual(busyRes.status, 'pending_sync');
    assert.strictEqual(env.FootyUI.hasSubmittedOpenChallenge(ocId), false);

    // Backend recovers -> clicking Retry CTA flushes queue and updates leaderboard
    failMode = 'ok';
    retryBtn.onclick();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      env.FootyUI.hasSubmittedOpenChallenge(ocId),
      true,
      'Clicking Retry CTA must flush pending_sync once backend succeeds'
    );
    const syncedJoined = JSON.parse(env.localStorageStore['fa_oc_joined_' + ocId]);
    assert.strictEqual(syncedJoined.submitted, true);
    assert.strictEqual(syncedJoined.syncStatus, 'synced');

    // 2. Reload auto-retry in initOpenChallenge flushes queued pending_sync entry
    const reloadStore = {
      fa_oc_participant_id: 'p_reload_user',
      ['fa_oc_joined_' + ocId]: JSON.stringify({
        participantId: 'p_reload_user',
        playerName: 'Reloaded',
        isCreator: false,
        submitted: false,
        syncStatus: 'pending_sync',
        pendingEntry: {
          participantId: 'p_reload_user',
          playerName: 'Reloaded',
          score: 9,
          maxScore: 10,
          lives: 3,
          outcome: 'partial',
          solveTimeSec: 70,
          submittedAt: '2026-12-23T10:10:00Z',
        },
        joinedAt: new Date(Date.now() - 60 * 1000).toISOString(),
      }),
    };
    const reloadEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      lang: 'es',
      localStore: reloadStore,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const res = gas.post(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      reloadEnv.FootyUI.hasSubmittedOpenChallenge(ocId),
      true,
      'initOpenChallenge must auto-retry pending_sync on page load'
    );

    // 3. Terminal participant limit error surfaces clear localized Spanish message without pretending sync
    const limitEnv = createClientEnv({
      url: `https://playmaker.best/es/games/top_transfers_p97.html?oc=${ocId}`,
      lang: 'es',
      localStore: { fa_oc_participant_id: 'p_limit_user' },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({ status: 'error', message: 'Challenge participant limit reached' }),
          });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));
    const limitRes = await limitEnv.FootyUI.submitOpenChallengeEntry(ocId, {
      playerName: 'Sofia',
      score: 8,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
    });
    assert.strictEqual(limitRes.terminal, true);
    assert.strictEqual(limitRes.errorCode, 'participant_limit');
    assert.ok(
      limitRes.message.includes('completo'),
      `Expected localized Spanish limit message, got: ${limitRes.message}`
    );
    assert.strictEqual(
      limitEnv.FootyUI.hasSubmittedOpenChallenge(ocId),
      false,
      'Terminal participant limit error must NOT mark entry as submitted'
    );
  });

  await test('Client: rankOpenChallengeEntries is transitive across all permutations with mixed null/numeric rarity & time, and ties lowerIsBetter losses', () => {
    const env = createClientEnv();
    const baseEntries = [
      {
        participantId: 'e1',
        playerName: 'RareFast',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        rarityScore: 40,
        solveTimeSec: 50,
        submittedAt: '2026-12-23T10:00:00Z',
      },
      {
        participantId: 'e2',
        playerName: 'RareNoTime',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        rarityScore: 40,
        solveTimeSec: null,
        submittedAt: '2026-12-23T10:01:00Z',
      },
      {
        participantId: 'e3',
        playerName: 'CommonFast',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        rarityScore: 120,
        solveTimeSec: 30,
        submittedAt: '2026-12-23T10:02:00Z',
      },
      {
        participantId: 'e4',
        playerName: 'NoRarityFast',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        rarityScore: null,
        solveTimeSec: 20,
        submittedAt: '2026-12-23T10:03:00Z',
      },
      {
        participantId: 'e5',
        playerName: 'NoRarityNoTime',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        rarityScore: null,
        solveTimeSec: null,
        submittedAt: '2026-12-23T10:04:00Z',
      },
    ];

    const expectedOrder = ['e1', 'e2', 'e3', 'e4', 'e5'];
    // Generate all 5! = 120 permutations
    const perms = [];
    const permute = (arr, m = []) => {
      if (arr.length === 0) {
        perms.push(m);
        return;
      }
      for (let i = 0; i < arr.length; i++) {
        const curr = arr.slice();
        const next = curr.splice(i, 1);
        permute(curr, m.concat(next));
      }
    };
    permute(baseEntries);
    assert.strictEqual(perms.length, 120);
    for (const p of perms) {
      const ranked = env.FootyUI.rankOpenChallengeEntries(p, 'top_scorers');
      assert.deepStrictEqual(
        ranked.map((r) => r.participantId),
        expectedOrder,
        'Ranking order must be deterministic across all 120 input permutations'
      );
    }

    // lowerIsBetter losses must tie on outcome rather than sorting by ascending clue count
    const ccLosses = [
      {
        participantId: 'win1',
        playerName: 'Winner',
        score: 2,
        maxScore: 5,
        lives: 3,
        outcome: 'win',
        solveTimeSec: 40,
      },
      {
        participantId: 'loss3',
        playerName: 'LossThree',
        score: 3,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 65,
      },
      {
        participantId: 'loss5',
        playerName: 'LossFive',
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 65,
      },
    ];
    const rankedLosses = env.FootyUI.rankOpenChallengeEntries(ccLosses, 'club_connect');
    assert.deepStrictEqual(
      rankedLosses.map((r) => [r.participantId, r.rank]),
      [
        ['win1', 1],
        ['loss3', 2],
        ['loss5', 2],
      ],
      'Two club_connect loss entries with equal lives/time must share rank 2'
    );
  });

  await test('Client: buildOpenChallengeUrl preserves ?match= for linem_up league sessions on localhost and production', () => {
    const localLinemUp = createClientEnv({
      url: 'http://127.0.0.1:8000/games/linem_up.html?league=champions-league&match=match_2025_ucl_final',
      lang: 'en',
    });
    const localUrl = localLinemUp.FootyUI.buildOpenChallengeUrl('oc_ucl2025', {
      gameId: 'linem_up',
      leagueSlug: 'champions-league',
    });
    assert.strictEqual(
      localUrl,
      'http://127.0.0.1:8000/games/linem_up.html?league=champions-league&match=match_2025_ucl_final&oc=oc_ucl2025'
    );

    const prodLinemUp = createClientEnv({
      url: 'https://playmaker.best/es/games/linem_up.html?league=la-liga&match=ll_4821',
      lang: 'es',
    });
    const prodUrl = prodLinemUp.FootyUI.buildOpenChallengeUrl('oc_laliga1', {
      gameId: 'linem_up',
      leagueSlug: 'la-liga',
      lang: 'es',
    });
    assert.strictEqual(
      prodUrl,
      'https://playmaker.best/es/games/linem_up.html?league=la-liga&match=ll_4821&oc=oc_laliga1'
    );

    // Also resolves matchId from FootyLeagueMode.active when query lacks ?match=
    prodLinemUp.window.FootyLeagueMode = {
      active: { gameId: 'linem_up', slug: 'premier-league', matchId: 'epl_9001' },
    };
    const activeMatchUrl = prodLinemUp.FootyUI.buildOpenChallengeUrl('oc_epl9001', {
      gameId: 'linem_up',
      leagueSlug: 'premier-league',
      lang: 'en',
      matchId: 'epl_9001',
    });
    assert.strictEqual(
      activeMatchUrl,
      'https://playmaker.best/games/linem_up.html?league=premier-league&match=epl_9001&oc=oc_epl9001'
    );
  });

  await test('Client A11y: Open Challenge view transitions, Escape close ordering, share URL aria-label (EN/ES), and banner focus preservation', async () => {
    for (const lang of ['en', 'es']) {
      const isEs = lang === 'es';
      const room = {
        id: 'oc_a11y0001',
        createdAt: '2026-12-23T10:00:00Z',
        gameId: 'top_transfers',
        puzzleNum: 97,
        leagueSlug: '',
        creatorName: 'HostOne',
        creatorParticipantId: 'host_part_1',
        entries: [
          {
            participantId: 'host_part_1',
            playerName: 'HostOne',
            score: 8,
            maxScore: 10,
            lives: 3,
            outcome: 'win',
            solveTimeSec: 45,
          },
        ],
      };

      const env = createClientEnv({
        url: isEs
          ? 'https://playmaker.best/es/games/top_transfers_p97.html'
          : 'https://playmaker.best/games/top_transfers_p97.html',
        lang,
        fetchImpl: async (_url, opts) => {
          if (opts && opts.method === 'POST') {
            return {
              ok: true,
              json: async () => ({ status: 'success', challenge: room }),
            };
          }
          return {
            ok: true,
            json: async () => ({ status: 'success', challenge: room }),
          };
        },
      });

      const headerBtn = env.document.getElementById('fa-open-challenge-btn');
      assert.ok(headerBtn, `${lang}: #fa-open-challenge-btn should exist`);
      headerBtn.focus();

      // 1. Open Create view -> Submit Create -> Dashboard focuses #fa-oc-copy-btn
      env.FootyUI.openOpenChallengeModal({ mode: 'create', triggerEl: headerBtn });
      const modal = env.document.getElementById('fa-open-challenge-modal');
      assert.ok(modal && !modal.classList.contains('hidden'));
      const nameInput = env.document.getElementById('fa-oc-name-input');
      nameInput.value = 'HostOne';
      const createForm = env.document.getElementById('fa-oc-create-form');
      await createForm.onsubmit({ preventDefault() {} });
      assert.strictEqual(
        env.document.activeElement?.id,
        'fa-oc-copy-btn',
        `${lang}: Create -> Dashboard must focus #fa-oc-copy-btn`
      );
      assert.ok(modal.contains(env.document.activeElement));

      // Verify distinct localized aria-label on #fa-oc-share-url-input
      const shareInput = env.document.getElementById('fa-oc-share-url-input');
      const copyBtn = env.document.getElementById('fa-oc-copy-btn');
      assert.strictEqual(
        shareInput.getAttribute('aria-label'),
        isEs ? 'Enlace del reto' : 'Challenge share link',
        `${lang}: #fa-oc-share-url-input must have localized accessible label`
      );
      assert.notStrictEqual(
        shareInput.getAttribute('aria-label'),
        copyBtn.textContent,
        `${lang}: #fa-oc-share-url-input label must differ from Copy Link button`
      );

      // 2. Dashboard Refresh -> focus stays on re-rendered #fa-oc-refresh-btn
      const refreshBtn = env.document.getElementById('fa-oc-refresh-btn');
      refreshBtn.focus();
      await refreshBtn.onclick();
      assert.strictEqual(
        env.document.activeElement?.id,
        'fa-oc-refresh-btn',
        `${lang}: Dashboard refresh must restore focus to #fa-oc-refresh-btn`
      );

      // 3. Unjoined visitor: Dashboard -> Join via Play Now focuses #fa-oc-join-name-input,
      //    and Join -> Dashboard via Peek focuses #fa-oc-play-now-btn (with share drawer collapsed)
      const visitorEnv = createClientEnv({
        url: isEs
          ? 'https://playmaker.best/es/games/top_transfers_p97.html'
          : 'https://playmaker.best/games/top_transfers_p97.html',
        lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: room }),
        }),
      });
      const visitorTrigger = visitorEnv.document.getElementById('fa-open-challenge-btn');
      visitorTrigger.focus();
      visitorEnv.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: room,
        triggerEl: visitorTrigger,
      });
      const visitorModal = visitorEnv.document.getElementById('fa-open-challenge-modal');
      const playNowBtn = visitorEnv.document.getElementById('fa-oc-play-now-btn');
      assert.ok(playNowBtn, `${lang}: #fa-oc-play-now-btn should exist for unjoined visitor`);
      const visitorShareToggle = visitorEnv.document.getElementById('fa-oc-share-toggle-btn');
      const visitorShareDrawer = visitorEnv.document.getElementById('fa-oc-share-drawer');
      assert.ok(visitorShareToggle, `${lang}: #fa-oc-share-toggle-btn must exist`);
      assert.strictEqual(
        visitorShareToggle.getAttribute('aria-expanded'),
        'false',
        `${lang}: share drawer must default to collapsed for invited players`
      );
      assert.ok(
        visitorShareDrawer?.classList?.contains('hidden'),
        `${lang}: #fa-oc-share-drawer must start hidden when collapsed`
      );
      const visitorCard = visitorEnv.document.getElementById('fa-oc-card');
      assert.ok(
        (visitorCard?.innerHTML || '').includes(isEs ? 'Compartir Reto' : 'Share Challenge'),
        `${lang}: Share Challenge toggle must use localized copy`
      );
      visitorShareToggle.onclick();
      assert.strictEqual(
        visitorShareToggle.getAttribute('aria-expanded'),
        'true',
        `${lang}: toggling Share Challenge must set aria-expanded=true`
      );
      assert.ok(
        !visitorShareDrawer.classList.contains('hidden'),
        `${lang}: toggling Share Challenge must reveal #fa-oc-share-drawer`
      );
      visitorShareToggle.onclick();
      assert.strictEqual(
        visitorShareToggle.getAttribute('aria-expanded'),
        'false',
        `${lang}: toggling Share Challenge again must collapse drawer`
      );
      playNowBtn.focus();
      playNowBtn.onclick();
      assert.strictEqual(
        visitorEnv.document.activeElement?.id,
        'fa-oc-join-name-input',
        `${lang}: Dashboard -> Join must focus #fa-oc-join-name-input`
      );
      assert.ok(visitorModal.contains(visitorEnv.document.activeElement));

      // 4. Join -> Dashboard via Peek focuses #fa-oc-play-now-btn (share drawer starts collapsed)
      const peekBtn = visitorEnv.document.getElementById('fa-oc-peek-board-btn');
      peekBtn.focus();
      peekBtn.onclick();
      assert.strictEqual(
        visitorEnv.document.activeElement?.id,
        'fa-oc-play-now-btn',
        `${lang}: Join -> Dashboard via Peek must focus #fa-oc-play-now-btn`
      );

      // 4b. Join -> Dashboard via immediate submit (already completed puzzle) focuses #fa-oc-copy-btn
      const playNowBtn2 = visitorEnv.document.getElementById('fa-oc-play-now-btn');
      playNowBtn2.onclick();
      const joinNameInput = visitorEnv.document.getElementById('fa-oc-join-name-input');
      joinNameInput.value = 'GuestPlayer';
      const resultModal = new visitorEnv.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      resultModal.show({ won: true, score: 9, maxScore: 10, lives: 4, streak: 1 });
      visitorEnv.FootyUI.FootyDialog.close(visitorEnv.document.getElementById('result-modal'));
      const joinForm = visitorEnv.document.getElementById('fa-oc-join-form');
      await joinForm.onsubmit({ preventDefault() {} });
      assert.strictEqual(
        visitorEnv.document.activeElement?.id,
        'fa-oc-copy-btn',
        `${lang}: Join -> Dashboard via immediate submit must focus #fa-oc-copy-btn`
      );

      // 5. Escape hides modal BEFORE FootyDialog.close restores trigger focus, with no re-entry
      let hiddenBeforeFocusRestore = null;
      const origFocus = headerBtn.focus;
      headerBtn.focus = () => {
        hiddenBeforeFocusRestore = modal.classList.contains('hidden');
        origFocus();
      };
      env.document._dispatch('keydown', { key: 'Escape', preventDefault() {} });
      assert.strictEqual(
        hiddenBeforeFocusRestore,
        true,
        `${lang}: Modal must be hidden before focus is restored to trigger on Escape`
      );
      assert.strictEqual(
        env.document.activeElement,
        headerBtn,
        `${lang}: Escape must restore focus to #fa-open-challenge-btn`
      );
      assert.strictEqual(env.FootyUI.FootyDialog.isOpen(modal), false);
      headerBtn.focus = origFocus;

      // 6. Dismissing Open Challenge banner moves focus to #guess-input (never document.body)
      const ocDismissBtn = env.document.getElementById('fa-challenge-dismiss-btn');
      assert.ok(ocDismissBtn, `${lang}: Open Challenge banner dismiss button should exist`);
      ocDismissBtn.focus();
      ocDismissBtn.click();
      assert.notStrictEqual(
        env.document.activeElement,
        env.document.body,
        `${lang}: Dismissing Open Challenge banner must not drop focus to document.body`
      );
      assert.strictEqual(
        env.document.activeElement?.id,
        'guess-input',
        `${lang}: Dismissing Open Challenge banner should move focus to #guess-input`
      );

      // 7. Dismissing invalid challenge banner moves focus to #guess-input
      env.FootyUI.renderInvalidChallengeBanner();
      const invDismissBtn = env.document.getElementById('fa-challenge-dismiss-btn');
      invDismissBtn.focus();
      invDismissBtn.click();
      assert.strictEqual(
        env.document.activeElement?.id,
        'guess-input',
        `${lang}: Dismissing invalid challenge banner must preserve focus`
      );
    }
  });

  await test('Open Challenge forms expose aria-invalid/aria-describedby with input cleanup and dashboard table-wrap is a focusable localized scroll region (EN & ES)', async () => {
    for (const [lang, expectedRegionAria] of [
      ['en', 'Open Challenge leaderboard'],
      ['es', 'Clasificación del Reto Abierto'],
    ]) {
      const room = {
        id: 'oc_a11y_test',
        gameId: 'played_with',
        puzzleNum: 77,
        creatorName: 'HostA',
        creatorParticipantId: 'p_host_a',
        entries: [
          {
            participantId: 'p_host_a',
            playerName: 'HostA',
            score: 10,
            maxScore: 10,
            lives: 5,
            outcome: 'win',
            solveTimeSec: 40,
          },
        ],
      };
      const env = createClientEnv({
        lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: room }),
        }),
      });

      // 1. Create form validation & input cleanup
      env.FootyUI.openOpenChallengeModal({ mode: 'create', gameId: 'played_with', puzzleNum: 77 });
      const createForm = env.document.getElementById('fa-oc-create-form');
      const createInput = env.document.getElementById('fa-oc-name-input');
      const createErr = env.document.getElementById('fa-oc-form-error');
      createInput.value = '   ';
      await createForm.onsubmit({ preventDefault() {} });
      assert.strictEqual(createInput.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(createInput.getAttribute('aria-describedby'), 'fa-oc-form-error');
      assert.strictEqual(createErr.classList.contains('hidden'), false);
      assert.strictEqual(env.document.activeElement, createInput);

      // Whitespace-only input keeps error state
      createInput.value = '  ';
      createInput._dispatch('input');
      assert.strictEqual(createInput.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(createInput.getAttribute('aria-describedby'), 'fa-oc-form-error');
      assert.strictEqual(createErr.classList.contains('hidden'), false);

      // Valid input clears aria-invalid, aria-describedby, and hides error
      createInput.value = 'Alex';
      createInput._dispatch('input');
      assert.strictEqual(createInput.getAttribute('aria-invalid'), null);
      assert.strictEqual(createInput.getAttribute('aria-describedby'), null);
      assert.strictEqual(createErr.classList.contains('hidden'), true);

      // 2. Join form validation & input cleanup
      env.FootyUI.openOpenChallengeModal({ mode: 'join', challenge: room });
      const joinForm = env.document.getElementById('fa-oc-join-form');
      const joinInput = env.document.getElementById('fa-oc-join-name-input');
      const joinErr = env.document.getElementById('fa-oc-form-error');
      joinInput.value = '';
      await joinForm.onsubmit({ preventDefault() {} });
      assert.strictEqual(joinInput.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(joinInput.getAttribute('aria-describedby'), 'fa-oc-form-error');
      assert.strictEqual(joinErr.classList.contains('hidden'), false);
      assert.strictEqual(env.document.activeElement, joinInput);

      joinInput.value = 'Diego';
      joinInput._dispatch('input');
      assert.strictEqual(joinInput.getAttribute('aria-invalid'), null);
      assert.strictEqual(joinInput.getAttribute('aria-describedby'), null);
      assert.strictEqual(joinErr.classList.contains('hidden'), true);

      // 3. Dashboard leaderboard scroll region markup
      env.FootyUI.openOpenChallengeModal({ mode: 'dashboard', challenge: room });
      const cardHtml = env.document
        .getElementById('fa-open-challenge-modal')
        .querySelector('.fa-oc-card').innerHTML;
      assert.ok(
        cardHtml.includes('class="fa-oc-table-wrap fa-scroll-region"'),
        `${lang}: .fa-oc-table-wrap must include fa-scroll-region`
      );
      assert.ok(
        cardHtml.includes('tabindex="0" role="region"'),
        `${lang}: .fa-oc-table-wrap must declare tabindex="0" and role="region"`
      );
      assert.ok(
        cardHtml.includes(`aria-label="${expectedRegionAria}"`),
        `${lang}: .fa-oc-table-wrap must include localized aria-label="${expectedRegionAria}"`
      );
    }
  });

  await test('Client Analytics: sync failure, retry across all 5 callers, create funnel/failure, leaderboard dedupe, and consent gating', async () => {
    const makeTrackedEnv = ({ url, localStore = {}, consent = 'granted', onPost, onGet }) => {
      const webhookEvents = [];
      const gtagEvents = [];
      const env = createClientEnv({
        url,
        localStore: { playmaker_cookie_consent: consent, ...localStore },
        fetchImpl: async (fetchUrl, opts) => {
          if (opts && opts.method === 'POST') {
            const parsed = JSON.parse(opts.body);
            if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              webhookEvents.push(...parsed.events);
              return { ok: true, json: async () => ({ status: 'success' }) };
            }
            if (parsed.type === 'event') {
              webhookEvents.push(parsed);
              return { ok: true, json: async () => ({ status: 'success' }) };
            }
            return onPost ? onPost(parsed) : { ok: true, json: async () => ({ status: 'error' }) };
          }
          return onGet ? onGet(fetchUrl) : { ok: true, json: async () => ({ status: 'error' }) };
        },
      });
      env.window.gtag = (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      };
      return { env, webhookEvents, gtagEvents };
    };

    const baseRoom = {
      id: 'oc_tele0001',
      createdAt: '2026-12-23T10:00:00Z',
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorName: 'HostOne',
      creatorParticipantId: 'p_host_tele',
      entries: [],
    };
    const syncedRoom = {
      ...baseRoom,
      entries: [
        {
          participantId: 'p_player_tele',
          playerName: 'PlayerOne',
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'win',
          solveTimeSec: 40,
        },
      ],
    };

    // 1. submitOpenChallengeEntry terminal errors (participant_limit, not_found, invalid_payload) + transient pending_sync
    {
      let postResponse = {
        ok: true,
        json: async () => ({ status: 'error', message: 'Participant limit reached' }),
      };
      const { env, webhookEvents, gtagEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
        },
        onPost: async () => postResponse,
      });

      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'PlayerOne',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      const limitEv = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_sync_failed' && e.reason === 'participant_limit'
      );
      assert.ok(limitEv, 'open_challenge_sync_failed must fire for participant_limit');
      assert.strictEqual(limitEv.challenge_id, baseRoom.id);
      assert.strictEqual(limitEv.gameId, 'top_transfers');
      assert.strictEqual(limitEv.puzzleNum, 97);
      assert.strictEqual(limitEv.outcome_reason, 'terminal_error');
      assert.strictEqual(limitEv.method, 'initial_submit');
      assert.ok(limitEv.extraDetails.includes('outcome_reason: terminal_error'));
      assert.ok(limitEv.extraDetails.includes('reason: participant_limit'));
      const gtagLimit = gtagEvents.find(
        (e) => e.name === 'open_challenge_sync_failed' && e.params.reason === 'participant_limit'
      );
      assert.ok(gtagLimit, 'gtag must receive open_challenge_sync_failed');
      assert.strictEqual(gtagLimit.params.outcome_reason, 'terminal_error');

      postResponse = {
        ok: true,
        json: async () => ({ status: 'not_found', message: 'Not found' }),
      };
      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'PlayerOne',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      assert.ok(
        webhookEvents.some(
          (e) =>
            e.eventName === 'open_challenge_sync_failed' &&
            e.reason === 'not_found' &&
            e.outcome_reason === 'terminal_error'
        ),
        'open_challenge_sync_failed must fire for not_found'
      );

      postResponse = {
        ok: true,
        json: async () => ({ status: 'error', message: 'Invalid score value' }),
      };
      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'PlayerOne',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      assert.ok(
        webhookEvents.some(
          (e) =>
            e.eventName === 'open_challenge_sync_failed' &&
            e.reason === 'invalid_payload' &&
            e.outcome_reason === 'terminal_error'
        ),
        'open_challenge_sync_failed must fire for invalid_payload'
      );

      postResponse = { ok: false, json: async () => null };
      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'PlayerOne',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      const transientEv = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_sync_failed' && e.reason === 'transient'
      );
      assert.ok(transientEv, 'open_challenge_sync_failed must fire for transient pending_sync');
      assert.strictEqual(transientEv.outcome_reason, 'pending_sync');
      assert.strictEqual(transientEv.method, 'initial_submit');
    }

    // 2. Dashboard auto-retry + manual retry (#fa-oc-retry-sync-btn) + refresh: dedupe leaderboard_viewed & emit sync_retry
    {
      let postMode = 'fail';
      const { env, webhookEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
        },
        onPost: async () => {
          if (postMode === 'fail') return { ok: false, json: async () => null };
          if (postMode === 'terminal') {
            return {
              ok: true,
              json: async () => ({ status: 'error', message: 'Participant limit reached' }),
            };
          }
          return { ok: true, json: async () => ({ status: 'success', challenge: syncedRoom }) };
        },
        onGet: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: syncedRoom }),
        }),
      });

      // Queue pending_sync
      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'PlayerOne',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      // Advance past initial backoff cooldown so dashboard open auto-retries
      const queuedJoined = JSON.parse(
        env.window.localStorage.getItem(`fa_oc_joined_${baseRoom.id}`)
      );
      queuedJoined.nextRetryAt = Date.now() - 1000;
      env.window.localStorage.setItem(`fa_oc_joined_${baseRoom.id}`, JSON.stringify(queuedJoined));
      webhookEvents.length = 0;

      // Open pending_sync dashboard -> auto-retry succeeds and redraws, but leaderboard_viewed fires ONLY ONCE
      postMode = 'success';
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: baseRoom,
        shareSurface: 'header_btn',
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      const lbViewsAfterAuto = webhookEvents.filter(
        (e) => e.eventName === 'open_challenge_leaderboard_viewed'
      );
      assert.strictEqual(
        lbViewsAfterAuto.length,
        1,
        'Auto-retry redraw in openOpenChallengeModal must emit open_challenge_leaderboard_viewed only once'
      );
      const autoRetryEv = webhookEvents.find((e) => e.eventName === 'open_challenge_sync_retry');
      assert.ok(
        autoRetryEv,
        'open_challenge_sync_retry must fire on openOpenChallengeModal auto-retry'
      );
      assert.strictEqual(autoRetryEv.method, 'auto_retry');
      assert.strictEqual(autoRetryEv.share_surface, 'header_btn');
      assert.strictEqual(autoRetryEv.outcome_reason, 'synced');
      assert.strictEqual(autoRetryEv.reason, undefined);

      // Explicit #fa-oc-refresh-btn click MUST still emit open_challenge_leaderboard_viewed with is_refresh: true
      await env.document.getElementById('fa-oc-refresh-btn').onclick();
      const lbViewsAfterRefresh = webhookEvents.filter(
        (e) => e.eventName === 'open_challenge_leaderboard_viewed'
      );
      assert.strictEqual(
        lbViewsAfterRefresh.length,
        2,
        'Explicit #fa-oc-refresh-btn must still emit open_challenge_leaderboard_viewed'
      );
      assert.ok(lbViewsAfterRefresh[1].extraDetails.includes('is_refresh: true'));

      // Re-queue pending_sync and test manual #fa-oc-retry-sync-btn failure + success redraws (0 extra leaderboard_viewed)
      postMode = 'fail';
      env.window.localStorage.setItem(
        `fa_oc_joined_${baseRoom.id}`,
        JSON.stringify({
          participantId: 'p_player_tele',
          playerName: 'PlayerOne',
          submitted: false,
          syncStatus: 'pending_sync',
          syncErrorCode: 'transient',
          pendingEntry: {
            participantId: 'p_player_tele',
            playerName: 'PlayerOne',
            score: 8,
            maxScore: 10,
            lives: 3,
            outcome: 'win',
          },
        })
      );
      webhookEvents.length = 0;
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: baseRoom,
        skipAutoRetry: true,
        shareSurface: 'oc_banner',
      });
      assert.strictEqual(
        webhookEvents.filter((e) => e.eventName === 'open_challenge_leaderboard_viewed').length,
        1
      );

      // Manual retry fails (pending_sync) -> zero extra leaderboard_viewed, sync_retry records pending_sync + transient
      await env.document.getElementById('fa-oc-retry-sync-btn').onclick();
      assert.strictEqual(
        webhookEvents.filter((e) => e.eventName === 'open_challenge_leaderboard_viewed').length,
        1,
        'Failed manual retry redraw must not emit duplicate open_challenge_leaderboard_viewed'
      );
      const manualFailRetry = webhookEvents.find(
        (e) =>
          e.eventName === 'open_challenge_sync_retry' &&
          e.method === 'manual_retry' &&
          e.outcome_reason === 'pending_sync'
      );
      assert.ok(manualFailRetry, 'manual retry failure must emit open_challenge_sync_retry');
      assert.strictEqual(manualFailRetry.share_surface, 'oc_dashboard');
      assert.strictEqual(manualFailRetry.reason, 'transient');

      // Manual retry succeeds -> still zero extra leaderboard_viewed, sync_retry records synced
      postMode = 'success';
      await env.document.getElementById('fa-oc-retry-sync-btn').onclick();
      assert.strictEqual(
        webhookEvents.filter((e) => e.eventName === 'open_challenge_leaderboard_viewed').length,
        1,
        'Successful manual retry redraw must not emit duplicate open_challenge_leaderboard_viewed'
      );
      const manualOkRetry = webhookEvents.find(
        (e) =>
          e.eventName === 'open_challenge_sync_retry' &&
          e.method === 'manual_retry' &&
          e.outcome_reason === 'synced'
      );
      assert.ok(manualOkRetry, 'manual retry success must emit open_challenge_sync_retry');
      assert.strictEqual(manualOkRetry.share_surface, 'oc_dashboard');
      assert.strictEqual(manualOkRetry.reason, undefined);

      // Auto-retry terminal_error redraw -> 1 leaderboard_viewed, sync_retry records terminal_error + participant_limit
      postMode = 'terminal';
      env.window.localStorage.setItem(
        `fa_oc_joined_${baseRoom.id}`,
        JSON.stringify({
          participantId: 'p_player_tele',
          playerName: 'PlayerOne',
          submitted: false,
          syncStatus: 'pending_sync',
          syncErrorCode: 'transient',
          pendingEntry: {
            participantId: 'p_player_tele',
            playerName: 'PlayerOne',
            score: 8,
            maxScore: 10,
            lives: 3,
            outcome: 'win',
          },
        })
      );
      webhookEvents.length = 0;
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: baseRoom,
        shareSurface: 'end_modal',
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        webhookEvents.filter((e) => e.eventName === 'open_challenge_leaderboard_viewed').length,
        1,
        'Terminal auto-retry redraw must not emit duplicate open_challenge_leaderboard_viewed'
      );
      const autoTermRetry = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_sync_retry' && e.outcome_reason === 'terminal_error'
      );
      assert.ok(autoTermRetry, 'terminal auto-retry must emit open_challenge_sync_retry');
      assert.strictEqual(autoTermRetry.method, 'auto_retry');
      assert.strictEqual(autoTermRetry.share_surface, 'end_modal');
      assert.strictEqual(autoTermRetry.reason, 'participant_limit');
    }

    // 3. Remaining 3 retry callers: initOpenChallenge (?oc=), initOpenChallenge (scoped), and end-game modal (#fa-open-challenge-retry-btn)
    {
      const pendingJoined = JSON.stringify({
        participantId: 'p_player_tele',
        playerName: 'PlayerOne',
        submitted: false,
        syncStatus: 'pending_sync',
        syncErrorCode: 'transient',
        pendingEntry: {
          participantId: 'p_player_tele',
          playerName: 'PlayerOne',
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'win',
        },
      });

      // 3a. initOpenChallenge ?oc= auto-retry
      const { webhookEvents: ocInitEvents } = makeTrackedEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${baseRoom.id}`,
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
          [`fa_oc_joined_${baseRoom.id}`]: pendingJoined,
        },
        onGet: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: baseRoom }),
        }),
        onPost: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: syncedRoom }),
        }),
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      const ocInitRetry = ocInitEvents.find((e) => e.eventName === 'open_challenge_sync_retry');
      assert.ok(
        ocInitRetry,
        'initOpenChallenge ?oc= auto-retry must emit open_challenge_sync_retry'
      );
      assert.strictEqual(ocInitRetry.method, 'auto_retry');
      assert.strictEqual(ocInitRetry.share_surface, 'oc_returning_link');
      assert.strictEqual(ocInitRetry.outcome_reason, 'synced');

      // 3b. initOpenChallenge scoped auto-retry
      const { env: scopedEnv, webhookEvents: scopedEvents2 } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
          [`fa_oc_joined_${baseRoom.id}`]: pendingJoined,
        },
        onPost: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: syncedRoom }),
        }),
      });
      scopedEnv.window.sessionStorage.setItem('fa_oc_scope_top_transfers_97', baseRoom.id);
      await scopedEnv.FootyUI.initOpenChallenge();
      const scopedRetry = scopedEvents2.find((e) => e.eventName === 'open_challenge_sync_retry');
      assert.ok(
        scopedRetry,
        'initOpenChallenge scoped auto-retry must emit open_challenge_sync_retry'
      );
      assert.strictEqual(scopedRetry.method, 'auto_retry');
      assert.strictEqual(scopedRetry.share_surface, 'init_scoped');
      assert.strictEqual(scopedRetry.outcome_reason, 'synced');

      // 3c. End-game modal #fa-open-challenge-retry-btn
      let endModalPostOk = false;
      const { env: modalEnv, webhookEvents: modalEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
          [`fa_oc_joined_${baseRoom.id}`]: JSON.stringify({
            participantId: 'p_player_tele',
            playerName: 'PlayerOne',
            submitted: false,
          }),
        },
        onPost: async () =>
          endModalPostOk
            ? { ok: true, json: async () => ({ status: 'success', challenge: syncedRoom }) }
            : { ok: false, json: async () => null },
      });
      modalEnv.window.sessionStorage.setItem('fa_oc_scope_top_transfers_97', baseRoom.id);
      const endModal = new modalEnv.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      endModal.show({
        gameId: 'top_transfers',
        puzzleNum: 97,
        won: true,
        score: 8,
        maxScore: 10,
        lives: 3,
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      const modalRetryBtn = modalEnv.document.getElementById('fa-open-challenge-retry-btn');
      assert.ok(modalRetryBtn, '#fa-open-challenge-retry-btn must render when pending_sync');
      endModalPostOk = true;
      modalRetryBtn.onclick();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      const endModalRetryEv = modalEvents.find((e) => e.eventName === 'open_challenge_sync_retry');
      assert.ok(endModalRetryEv, 'End-game modal retry button must emit open_challenge_sync_retry');
      assert.strictEqual(endModalRetryEv.method, 'manual_retry');
      assert.strictEqual(endModalRetryEv.share_surface, 'end_modal');
      assert.strictEqual(endModalRetryEv.outcome_reason, 'synced');
    }

    // 4. Create funnel attribution (header_btn, lobby_btn, end_modal, lobby_deeplink) + open_challenge_create_failed
    {
      let createResp = { ok: false, json: async () => null };
      const { env, webhookEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        onPost: async () => createResp,
      });

      // Header button -> open_challenge_create_opened (header_btn) -> network_error -> backend status -> success
      env.document.getElementById('fa-open-challenge-btn').click();
      const headerOpened = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_create_opened' && e.entry_source === 'header_btn'
      );
      assert.ok(
        headerOpened,
        'open_challenge_create_opened must fire with entry_source: header_btn'
      );

      env.document.getElementById('fa-oc-name-input').value = 'HostOne';
      await env.document.getElementById('fa-oc-create-form').onsubmit({ preventDefault() {} });
      const netFail = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_create_failed' && e.reason === 'network_error'
      );
      assert.ok(netFail, 'open_challenge_create_failed must fire with reason: network_error');
      assert.strictEqual(netFail.entry_source, 'header_btn');
      assert.strictEqual(netFail.gameId, 'top_transfers');
      assert.strictEqual(netFail.puzzleNum, 97);

      createResp = {
        ok: true,
        json: async () => ({ status: 'rate_limited', message: 'Slow down' }),
      };
      await env.document.getElementById('fa-oc-create-form').onsubmit({ preventDefault() {} });
      const rateFail = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_create_failed' && e.reason === 'rate_limited'
      );
      assert.ok(rateFail, 'open_challenge_create_failed must fire with backend status reason');
      assert.strictEqual(rateFail.entry_source, 'header_btn');

      createResp = { ok: true, json: async () => ({ status: 'success', challenge: baseRoom }) };
      await env.document.getElementById('fa-oc-create-form').onsubmit({ preventDefault() {} });
      const headerCreated = webhookEvents.find(
        (e) => e.eventName === 'open_challenge_created' && e.entry_source === 'header_btn'
      );
      assert.ok(headerCreated, 'open_challenge_created must forward entry_source: header_btn');
      assert.ok(headerCreated.extraDetails.includes('entry_source: header_btn'));

      // In-game lobby chip (#fa-oc-lobby-btn) -> entry_source: lobby_btn
      const { env: lobbyBtnEnv, webhookEvents: lobbyBtnEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
      });
      const lobbyChip = lobbyBtnEnv.document.getElementById('fa-oc-lobby-btn');
      if (lobbyChip) {
        lobbyChip.click();
        assert.ok(
          lobbyBtnEvents.some(
            (e) => e.eventName === 'open_challenge_create_opened' && e.entry_source === 'lobby_btn'
          ),
          'in-game lobby chip must emit open_challenge_create_opened with entry_source: lobby_btn'
        );
      }

      // End-game modal create button -> entry_source: end_modal
      const { env: endCreateEnv, webhookEvents: endCreateEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        onPost: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge: baseRoom }),
        }),
      });
      const endCreateModal = new endCreateEnv.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      endCreateModal.show({ won: true, score: 8, maxScore: 10, lives: 3 });
      endCreateEnv.document.getElementById('fa-open-challenge-create-btn').onclick();
      assert.ok(
        endCreateEvents.some(
          (e) => e.eventName === 'open_challenge_create_opened' && e.entry_source === 'end_modal'
        ),
        'end-game modal create button must emit open_challenge_create_opened with entry_source: end_modal'
      );
      endCreateEnv.document.getElementById('fa-oc-name-input').value = 'HostEnd';
      await endCreateEnv.document
        .getElementById('fa-oc-create-form')
        .onsubmit({ preventDefault() {} });
      assert.ok(
        endCreateEvents.some(
          (e) => e.eventName === 'open_challenge_created' && e.entry_source === 'end_modal'
        ),
        'open_challenge_created must forward entry_source: end_modal'
      );

      // Deep link (?mode=open-challenge) -> entry_source: lobby_deeplink
      const { webhookEvents: deepEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html?mode=open-challenge',
      });
      await new Promise((r) => setImmediate(r));
      assert.ok(
        deepEvents.some(
          (e) =>
            e.eventName === 'open_challenge_create_opened' && e.entry_source === 'lobby_deeplink'
        ),
        '?mode=open-challenge deep link must emit open_challenge_create_opened with entry_source: lobby_deeplink'
      );
    }

    // 5. Consent denied suppresses all new Open Challenge telemetry events
    {
      const { env, webhookEvents, gtagEvents } = makeTrackedEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        consent: 'denied',
        localStore: {
          fa_oc_participant_id: 'p_player_tele',
          fa_open_challenges_v1: JSON.stringify({ [baseRoom.id]: baseRoom }),
        },
        onPost: async () => ({ ok: false, json: async () => null }),
      });
      env.FootyUI.openOpenChallengeModal({ mode: 'create', entrySource: 'header_btn' });
      await env.FootyUI.createOpenChallenge({
        creatorName: 'HostDenied',
        entrySource: 'header_btn',
      });
      await env.FootyUI.submitOpenChallengeEntry(baseRoom.id, {
        playerName: 'DeniedPlayer',
        score: 5,
        maxScore: 10,
        lives: 2,
        outcome: 'partial',
      });
      await env.FootyUI.retryPendingOpenChallengeSync(baseRoom.id, {
        method: 'manual_retry',
        shareSurface: 'oc_dashboard',
      });
      assert.strictEqual(webhookEvents.length, 0, 'Denied consent must block all webhook events');
      assert.strictEqual(gtagEvents.length, 0, 'Denied consent must block all gtag events');
    }
  });

  await test('Client: initOpenChallenge (?oc=) runs pending_sync POST first with GET fallback only when needed', async () => {
    const ocId = 'oc_post1st';
    const baseChallenge = {
      id: ocId,
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorParticipantId: 'p_host',
      creatorName: 'Host',
      entries: [
        {
          participantId: 'p_host',
          playerName: 'Host',
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'partial',
        },
      ],
    };
    const syncedChallenge = {
      ...baseChallenge,
      entries: [
        ...baseChallenge.entries,
        {
          participantId: 'p_ret_user',
          playerName: 'Returning',
          score: 10,
          maxScore: 10,
          lives: 4,
          outcome: 'win',
        },
      ],
    };
    const makePendingStore = (extra = {}) => ({
      playmaker_cookie_consent: 'granted',
      fa_oc_participant_id: 'p_ret_user',
      [`fa_oc_joined_${ocId}`]: JSON.stringify({
        participantId: 'p_ret_user',
        playerName: 'Returning',
        isCreator: false,
        submitted: false,
        syncStatus: 'pending_sync',
        pendingEntry: {
          participantId: 'p_ret_user',
          playerName: 'Returning',
          score: 10,
          maxScore: 10,
          lives: 4,
          outcome: 'win',
          solveTimeSec: 42,
        },
        joinedAt: new Date(Date.now() - 60 * 1000).toISOString(),
      }),
      ...extra,
    });
    const collectEvent = (body, events) => {
      if (body.type === 'analytics_batch' && Array.isArray(body.events)) {
        events.push(...body.events);
      } else if (body.eventName) {
        events.push(body);
      }
    };

    // 1. Happy path: POST succeeds -> 1 POST, 0 GET, 1 cache write, synced dashboard rendered
    {
      let getCalls = 0;
      let postCalls = 0;
      let cacheWrites = 0;
      const events = [];
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: makePendingStore(),
        onLocalStorageSet: (k) => {
          if (k === 'fa_open_challenges_v1') cacheWrites += 1;
        },
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success', challenge: syncedChallenge }),
              });
            }
            collectEvent(body, events);
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) {
            getCalls += 1;
          }
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'success', challenge: baseChallenge }),
          });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1, 'Pending-sync reload success must issue exactly 1 POST');
      assert.strictEqual(getCalls, 0, 'Pending-sync reload success must issue 0 GET requests');
      assert.strictEqual(cacheWrites, 1, 'Pending-sync reload success must write cache once');
      assert.strictEqual(env.FootyUI.hasSubmittedOpenChallenge(ocId), true);
      assert.ok(
        env.document.getElementById('fa-challenge-banner'),
        'Banner must render after POST sync'
      );
      const ocModal = env.document.getElementById('fa-open-challenge-modal');
      assert.ok(ocModal && !ocModal.classList.contains('hidden'), 'Dashboard modal must open');
      assert.ok(
        events.some((e) => e.eventName === 'open_challenge_opened'),
        'open_challenge_opened must still be tracked'
      );
      assert.ok(
        events.some((e) => e.eventName === 'open_challenge_completed'),
        'open_challenge_completed must be tracked on non-duplicate sync'
      );
    }

    // 2. Idempotent duplicate POST response -> 1 POST, 0 GET, 1 cache write, no duplicate completed event
    {
      let getCalls = 0;
      let postCalls = 0;
      let cacheWrites = 0;
      const events = [];
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: makePendingStore(),
        onLocalStorageSet: (k) => {
          if (k === 'fa_open_challenges_v1') cacheWrites += 1;
        },
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({
                    status: 'success',
                    duplicate: true,
                    challenge: syncedChallenge,
                  }),
              });
            }
            collectEvent(body, events);
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) getCalls += 1;
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'success', challenge: baseChallenge }),
          });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1);
      assert.strictEqual(getCalls, 0);
      assert.strictEqual(cacheWrites, 1);
      assert.strictEqual(env.FootyUI.hasSubmittedOpenChallenge(ocId), true);
      assert.strictEqual(
        events.some((e) => e.eventName === 'open_challenge_completed'),
        false,
        'Duplicate POST response must not emit duplicate open_challenge_completed event'
      );
    }

    // 3. Expired challenge (not_found) -> 1 POST, 0 GET, challenge_link_invalid (not_found) + oc_not_found banner
    {
      let getCalls = 0;
      let postCalls = 0;
      const events = [];
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: makePendingStore(),
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({ status: 'not_found', message: 'Challenge not found' }),
              });
            }
            collectEvent(body, events);
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) getCalls += 1;
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'not_found' }),
          });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1, 'Expired pending-sync must issue 1 POST');
      assert.strictEqual(getCalls, 0, 'Expired pending-sync must skip fallback GET');
      const invalidEv = events.find((e) => e.eventName === 'challenge_link_invalid');
      assert.ok(invalidEv, 'challenge_link_invalid must be tracked for expired challenge');
      assert.ok(
        String(invalidEv.extraDetails || '').includes('reason: not_found'),
        `Expected reason: not_found in extraDetails, got: ${invalidEv.extraDetails}`
      );
      const invalidBanner = env.document.getElementById('fa-challenge-banner');
      assert.ok(invalidBanner, 'Invalid challenge banner must render on not_found');
      const bannerText =
        invalidBanner.querySelector('.fa-challenge-banner-text')?.textContent || '';
      assert.ok(
        bannerText.includes('not found or has expired'),
        `Expected oc_not_found copy, got: ${bannerText}`
      );
    }

    // 4. Terminal participant_limit -> 1 POST + 1 GET fallback, renders leaderboard + localized terminal error copy
    {
      let getCalls = 0;
      let postCalls = 0;
      const env = createClientEnv({
        url: `https://playmaker.best/es/games/top_transfers_p97.html?oc=${ocId}`,
        lang: 'es',
        localStore: makePendingStore(),
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({
                    status: 'error',
                    message: 'Challenge participant limit reached',
                  }),
              });
            }
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) {
            getCalls += 1;
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success', challenge: baseChallenge }),
            });
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1, 'participant_limit must attempt 1 POST');
      assert.strictEqual(
        getCalls,
        1,
        'participant_limit must fall back to 1 GET for live standings'
      );
      assert.strictEqual(env.FootyUI.hasSubmittedOpenChallenge(ocId), false);
      const card = env.document.getElementById('fa-oc-card');
      assert.ok(card && card.innerHTML.includes('Host'), 'Leaderboard must render live standings');
      assert.ok(
        card.innerHTML.includes('completo'),
        `Expected localized Spanish participant_limit notice in dashboard, got: ${card.innerHTML}`
      );
    }

    // 5a. Offline transient failure WITH local cache -> 1 POST, 0 GET, renders cached dashboard + Retry CTA
    {
      let getCalls = 0;
      let postCalls = 0;
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: makePendingStore({
          fa_open_challenges_v1: JSON.stringify({ [ocId]: baseChallenge }),
        }),
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.reject(new Error('offline'));
            }
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) getCalls += 1;
          return Promise.reject(new Error('offline'));
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1, 'Cached offline pending-sync must issue 1 POST');
      assert.strictEqual(
        getCalls,
        0,
        'Cached offline pending-sync must skip redundant failing GET'
      );
      assert.ok(
        env.document.getElementById('fa-challenge-banner'),
        'Cached banner must render offline'
      );
      assert.ok(
        env.document.getElementById('fa-oc-retry-sync-btn'),
        'Cached offline dashboard must show Retry Sync CTA'
      );
    }

    // 5b. Offline transient failure WITHOUT local cache -> 1 POST + 1 GET fallback -> oc_load_error_banner
    {
      let getCalls = 0;
      let postCalls = 0;
      const events = [];
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: makePendingStore(),
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              postCalls += 1;
              return Promise.reject(new Error('offline'));
            }
            collectEvent(body, events);
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) {
            getCalls += 1;
            return Promise.reject(new Error('offline'));
          }
          return Promise.reject(new Error('offline'));
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(postCalls, 1, 'Uncached offline pending-sync must issue 1 POST');
      assert.strictEqual(getCalls, 1, 'Uncached offline pending-sync must fall back to 1 GET');
      const invalidBanner = env.document.getElementById('fa-challenge-banner');
      assert.ok(invalidBanner, 'Uncached offline fallback must render invalid/load error banner');
      const bannerText =
        invalidBanner.querySelector('.fa-challenge-banner-text')?.textContent || '';
      assert.ok(
        bannerText.includes('check your connection'),
        `Expected oc_load_error_banner copy, got: ${bannerText}`
      );
      assert.ok(
        events.some(
          (e) =>
            e.eventName === 'challenge_link_invalid' &&
            String(e.extraDetails || '').includes('reason: network_error')
        ),
        'Uncached offline fallback must track challenge_link_invalid with reason: network_error'
      );
    }

    // 6. No pending_sync entry -> unchanged behavior (1 GET, 0 POST)
    {
      let getCalls = 0;
      let postCalls = 0;
      const env = createClientEnv({
        url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
        localStore: { fa_oc_participant_id: 'p_fresh_user' },
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') postCalls += 1;
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(url).includes('action=get_open_challenge')) {
            getCalls += 1;
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success', challenge: baseChallenge }),
            });
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(getCalls, 1, 'Normal ?oc= load without pending_sync must issue 1 GET');
      assert.strictEqual(postCalls, 0, 'Normal ?oc= load without pending_sync must issue 0 POSTs');
      assert.ok(
        env.document.getElementById('fa-challenge-banner'),
        'Banner must render on normal load'
      );
    }
  });

  await test('Client UI: Next Puzzle Rematch CTA resolves unplayed/league/fallback targets, tracks analytics, and ?oc_rematch=1 auto-opens Create modal', async () => {
    // 1. resolveOpenChallengeRematchTarget: daily unplayed target
    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      lang: 'en',
    });
    const challengeApi = await env.FootyUI._loadChallenge();
    const dailyTarget = challengeApi.resolveOpenChallengeRematchTarget(
      { id: 'oc_rematch1', gameId: 'top_transfers', puzzleNum: 97 },
      { lang: 'en' }
    );
    assert.strictEqual(dailyTarget.type, 'game');
    assert.ok(dailyTarget.gameId && dailyTarget.gameId !== 'top_transfers');
    assert.ok(
      dailyTarget.url.includes('oc_rematch=1'),
      `Daily rematch URL must include oc_rematch=1, got ${dailyTarget.url}`
    );

    // 2. League pack rematch preserves league slug & appends oc_rematch=1
    const leagueEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html?league=premier-league&p=3',
      lang: 'en',
    });
    leagueEnv.window.FootyLeagueMode = {
      active: { slug: 'premier-league', hubUrl: '/leagues/premier-league/' },
      LEAGUE_MODES: { 'premier-league': ['top_transfers', 'club_connect'] },
    };
    const leagueChallengeApi = await leagueEnv.FootyUI._loadChallenge();
    const leagueTarget = leagueChallengeApi.resolveOpenChallengeRematchTarget(
      {
        id: 'oc_rematch2',
        gameId: 'top_transfers',
        leagueSlug: 'premier-league',
        puzzleNum: 3,
      },
      { lang: 'en' }
    );
    assert.strictEqual(leagueTarget.type, 'game');
    assert.strictEqual(leagueTarget.league, 'premier-league');
    assert.ok(leagueTarget.url.includes('league=premier-league'));
    assert.ok(leagueTarget.url.includes('oc_rematch=1'));

    // 3. All games completed fallback -> EN /?cat=open_challenge and ES /es/?cat=open_challenge
    const allWonStatus = Object.fromEntries(
      env.FootyUI.GAMES_REGISTRY.map((g) => [g.id, { status: 'won', score: 10, maxScore: 10 }])
    );
    const enFallback = challengeApi.resolveOpenChallengeRematchTarget(
      { id: 'oc_rematch3', gameId: 'top_transfers', puzzleNum: 97 },
      { lang: 'en', snapshotOpts: { statusByGameId: allWonStatus } }
    );
    assert.strictEqual(enFallback.type, 'lobby');
    assert.strictEqual(enFallback.url, '/?cat=open_challenge');

    const esFallback = challengeApi.resolveOpenChallengeRematchTarget(
      { id: 'oc_rematch4', gameId: 'top_transfers', puzzleNum: 97 },
      { lang: 'es', snapshotOpts: { statusByGameId: allWonStatus } }
    );
    assert.strictEqual(esFallback.type, 'lobby');
    assert.strictEqual(esFallback.url, '/es/?cat=open_challenge');

    // 4. Dashboard renders #fa-oc-rematch-btn ONLY when myEntry exists, and click emits open_challenge_rematch_clicked
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'RematchHost',
      participantId: 'p_rematch_host',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 9, maxScore: 10, lives: 4, outcome: 'partial', solveTimeSec: 55 },
    });
    const ocId = created.challenge.id;
    const gtagEvents = [];

    const dashEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: {
        fa_oc_participant_id: 'p_rematch_host',
        fa_oc_player_name: 'RematchHost',
        playmaker_cookie_consent: 'granted',
      },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (parsed.type === 'event' || parsed.type === 'analytics_batch') {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    dashEnv.window.gtag = (cmd, name, params) => {
      if (cmd === 'event') gtagEvents.push({ name, params });
    };
    await new Promise((r) => setImmediate(r));

    const rematchBtn = dashEnv.document.getElementById('fa-oc-rematch-btn');
    assert.ok(rematchBtn, '#fa-oc-rematch-btn must render when current player has submitted');
    rematchBtn.onclick();
    const rematchEv = gtagEvents.find((e) => e.name === 'open_challenge_rematch_clicked');
    assert.ok(rematchEv, 'Clicking #fa-oc-rematch-btn must emit open_challenge_rematch_clicked');
    assert.strictEqual(rematchEv.params.challenge_id, ocId);
    assert.strictEqual(rematchEv.params.from_game, 'top_transfers');
    assert.strictEqual(rematchEv.params.locale, 'en');

    // Unsubmitted viewer should NOT see #fa-oc-rematch-btn on dashboard
    const viewerEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_unsubmitted_viewer' },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const res = gas.post(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));
    const viewerFetched = gas.get({
      action: 'get_open_challenge',
      id: ocId,
      participantId: 'p_unsubmitted_viewer',
    });
    viewerEnv.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: viewerFetched.challenge,
    });
    assert.strictEqual(
      Boolean(viewerEnv.document.getElementById('fa-oc-rematch-btn')),
      false,
      'Unsubmitted viewer must not see #fa-oc-rematch-btn'
    );

    // 5. ?oc_rematch=1 auto-opens Create modal with saved display name prefilled
    const rematchAutoEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?oc_rematch=1',
      localStore: { fa_challenge_name: 'RematchHost' },
    });
    await new Promise((r) => setImmediate(r));
    const createForm = rematchAutoEnv.document.getElementById('fa-oc-create-form');
    const createCard = rematchAutoEnv.document.getElementById('fa-oc-card');
    assert.ok(createForm, '?oc_rematch=1 must auto-open Create Open Challenge modal');
    assert.ok(
      createCard.innerHTML.includes('value="RematchHost"'),
      '?oc_rematch=1 Create modal must prefill saved display name'
    );
  });

  await test('Open Challenge dashboard BEST TIME excludes losses/surrenders and falls back cleanly', () => {
    const mixedEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      localStore: { fa_oc_participant_id: 'p_loss' },
    });
    mixedEnv.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      skipAutoRetry: true,
      challenge: {
        id: 'oc_bt_dash1',
        gameId: 'top_transfers',
        puzzleNum: 88,
        creatorName: 'Diego',
        creatorParticipantId: 'p_win',
        entries: [
          {
            participantId: 'p_win',
            playerName: 'Diego',
            score: 10,
            maxScore: 10,
            lives: 4,
            outcome: 'win',
            solveTimeSec: 65,
          },
          {
            participantId: 'p_loss',
            playerName: 'Alex',
            score: 2,
            maxScore: 10,
            lives: 0,
            outcome: 'loss',
            solveTimeSec: 12,
          },
        ],
      },
    });
    const mixedHtml = mixedEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(
      mixedHtml.includes('>1:05<'),
      `Dashboard BEST TIME must show fastest winning run (1:05), got: ${mixedHtml.slice(0, 600)}`
    );
    assert.ok(
      !mixedHtml.includes('fa-oc-stat-val">0:12<'),
      'Dashboard BEST TIME must not use faster surrender/loss time (0:12)'
    );

    const lossOnlyEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      localStore: { fa_oc_participant_id: 'p_loss' },
    });
    lossOnlyEnv.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      skipAutoRetry: true,
      challenge: {
        id: 'oc_bt_dash2',
        gameId: 'top_transfers',
        puzzleNum: 88,
        creatorName: 'Alex',
        creatorParticipantId: 'p_loss',
        entries: [
          {
            participantId: 'p_loss',
            playerName: 'Alex',
            score: 2,
            maxScore: 10,
            lives: 0,
            outcome: 'loss',
            solveTimeSec: 12,
          },
          {
            participantId: 'p_part',
            playerName: 'Sam',
            score: 7,
            maxScore: 10,
            lives: 0,
            outcome: 'partial',
            solveTimeSec: 30,
          },
        ],
      },
    });
    const lossHtml = lossOnlyEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(
      lossHtml.includes('>—<'),
      'Dashboard BEST TIME must fall back to — when no winning timed entry exists'
    );
  });

  await test('Open Challenge WhatsApp invite omits #0 when puzzleNum is 0 or missing and retains #N when > 0 (EN & ES)', () => {
    for (const lang of ['en', 'es']) {
      const openedUrls = [];
      const env = createClientEnv({
        url:
          lang === 'es'
            ? 'https://playmaker.best/es/games/linem_up.html'
            : 'https://playmaker.best/games/linem_up.html',
        localStore: { fa_oc_participant_id: 'p_host' },
      });
      const openedPopups = [];
      env.window.open = function (u, target, features) {
        assert.strictEqual(
          this,
          env.vmWindow,
          'window.open must be called with window as receiver'
        );
        assert.strictEqual(target, '_blank');
        assert.strictEqual(features, undefined, 'window.open must omit noopener,noreferrer');
        openedUrls.push(String(u));
        const popup = { closed: false, opener: env.vmWindow };
        openedPopups.push(popup);
        return popup;
      };

      // puzzleNum === 0 -> must NOT contain #0
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        skipAutoRetry: true,
        challenge: {
          id: 'oc_wa_zero',
          gameId: 'linem_up',
          puzzleNum: 0,
          leagueSlug: 'premier-league',
          creatorName: 'Host',
          creatorParticipantId: 'p_host',
          entries: [],
        },
      });
      env.document.getElementById('fa-oc-wa-btn').onclick();
      const decodedZero = decodeURIComponent(openedUrls[openedUrls.length - 1]);
      assert.ok(
        !decodedZero.includes('#0'),
        `WhatsApp copy (${lang}) must omit #0 when puzzleNum is 0: ${decodedZero}`
      );

      // puzzleNum missing -> must NOT contain #undefined or #0
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        skipAutoRetry: true,
        challenge: {
          id: 'oc_wa_missing',
          gameId: 'linem_up',
          creatorName: 'Host',
          creatorParticipantId: 'p_host',
          entries: [],
        },
      });
      env.document.getElementById('fa-oc-wa-btn').onclick();
      const decodedMissing = decodeURIComponent(openedUrls[openedUrls.length - 1]);
      assert.ok(
        !decodedMissing.includes('#0') && !decodedMissing.includes('#undefined'),
        `WhatsApp copy (${lang}) must omit #N when puzzleNum is missing: ${decodedMissing}`
      );

      // puzzleNum > 0 -> must retain #42
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        skipAutoRetry: true,
        challenge: {
          id: 'oc_wa_pos',
          gameId: 'linem_up',
          puzzleNum: 42,
          creatorName: 'Host',
          creatorParticipantId: 'p_host',
          entries: [],
        },
      });
      env.document.getElementById('fa-oc-wa-btn').onclick();
      const decodedPos = decodeURIComponent(openedUrls[openedUrls.length - 1]);
      assert.ok(
        decodedPos.includes('#42'),
        `WhatsApp copy (${lang}) must retain #42 when puzzleNum > 0: ${decodedPos}`
      );
    }
  });

  await test('GAS Hardening: responses strip raw participantIds, emit isCreator/isMe/isHost booleans, and keep internal cache IDs', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_secret_host',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 9, maxScore: 10, lives: 4, outcome: 'partial' },
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(created.challenge, 'creatorParticipantId'),
      false,
      'create_open_challenge must strip creatorParticipantId'
    );
    assert.strictEqual(created.challenge.isCreator, true);
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(created.challenge.entries[0], 'participantId'),
      false,
      'create_open_challenge must strip entries[].participantId'
    );
    assert.strictEqual(created.challenge.entries[0].isMe, true);
    assert.strictEqual(created.challenge.entries[0].isHost, true);

    const submitted = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_secret_friend',
      playerName: 'Friend',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(submitted.status, 'success');
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(submitted.challenge, 'creatorParticipantId'),
      false,
      'submit_open_challenge_entry must strip creatorParticipantId'
    );
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(submitted.entry, 'participantId'),
      false,
      'submit_open_challenge_entry must strip entry.participantId'
    );
    assert.strictEqual(submitted.entry.isMe, true);
    assert.strictEqual(submitted.entry.isHost, false);
    assert.strictEqual(submitted.challenge.isCreator, false);
    assert.strictEqual(
      submitted.challenge.entries.every(
        (e) => !Object.prototype.hasOwnProperty.call(e, 'participantId')
      ),
      true
    );
    assert.strictEqual(submitted.challenge.entries[0].isHost, true);
    assert.strictEqual(submitted.challenge.entries[0].isMe, false);
    assert.strictEqual(submitted.challenge.entries[1].isHost, false);
    assert.strictEqual(submitted.challenge.entries[1].isMe, true);

    // GET as creator
    const getAsHost = gas.get({
      action: 'get_open_challenge',
      id: created.challenge.id,
      participantId: 'p_secret_host',
    });
    assert.strictEqual(getAsHost.status, 'success');
    assert.strictEqual(getAsHost.challenge.isCreator, true);
    assert.strictEqual(getAsHost.challenge.entries[0].isMe, true);
    assert.strictEqual(getAsHost.challenge.entries[0].isHost, true);
    assert.strictEqual(getAsHost.challenge.entries[1].isMe, false);
    assert.strictEqual(getAsHost.challenge.entries[1].isHost, false);
    assert.strictEqual(JSON.stringify(getAsHost).includes('p_secret_host'), false);
    assert.strictEqual(JSON.stringify(getAsHost).includes('p_secret_friend'), false);

    // GET as unauthenticated spectator
    const getAnon = gas.get({
      action: 'get_open_challenge',
      id: created.challenge.id,
    });
    assert.strictEqual(getAnon.status, 'success');
    assert.strictEqual(getAnon.challenge.isCreator, false);
    assert.strictEqual(getAnon.challenge.entries[0].isMe, false);
    assert.strictEqual(getAnon.challenge.entries[0].isHost, true);
    assert.strictEqual(getAnon.challenge.entries[1].isMe, false);
    assert.strictEqual(getAnon.challenge.entries[1].isHost, false);

    // Internal cache still retains participantId for server-side duplicate checks
    const cachedRaw = gas.cacheStore.get('open_challenge_v1_' + created.challenge.id);
    assert.ok(cachedRaw, 'Internal cache must still exist');
    const cachedObj = JSON.parse(cachedRaw);
    assert.strictEqual(cachedObj.creatorParticipantId, 'p_secret_host');
    assert.strictEqual(cachedObj.entries[1].participantId, 'p_secret_friend');

    const dup = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_secret_friend',
      playerName: 'Friend',
      score: 1,
      maxScore: 10,
      lives: 0,
      outcome: 'loss',
    });
    assert.strictEqual(dup.status, 'success');
    assert.strictEqual(dup.duplicate, true);
    assert.strictEqual(dup.entry.score, 10);
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(dup.entry, 'participantId'),
      false,
      'duplicate submit response must strip entry.participantId'
    );
  });

  await test('GAS Hardening: safeCachePutJson_ executes inside DocumentLock before releaseSheetWriteLock_', () => {
    const gas = createGasSandbox();
    const trace = [];
    const origGetCache = gas.sandbox.CacheService.getScriptCache;
    gas.sandbox.CacheService.getScriptCache = () => {
      const inner = origGetCache();
      return Object.assign({}, inner, {
        put: (k, v, ttl) => {
          if (String(k).startsWith('open_challenge_v1_')) {
            trace.push({ op: 'cache.put', key: k });
          }
          return inner.put(k, v, ttl);
        },
      });
    };
    const origGetDocLock = gas.sandbox.LockService.getDocumentLock;
    gas.sandbox.LockService.getDocumentLock = () => {
      const lock = origGetDocLock();
      return {
        tryLock: (ms) => {
          trace.push({ op: 'lock.acquire' });
          return lock.tryLock(ms);
        },
        releaseLock: () => {
          trace.push({ op: 'lock.release' });
          return lock.releaseLock();
        },
      };
    };

    // 1. handleCreateOpenChallenge_
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'LockHost',
      participantId: 'p_lock_order_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: { score: 8, maxScore: 10, lives: 3, outcome: 'partial' },
    });
    assert.strictEqual(created.status, 'success');
    const createOps = trace.map((t) => t.op);
    const createPutIdx = createOps.indexOf('cache.put');
    const createAcquireIdx = createOps.lastIndexOf('lock.acquire', createPutIdx);
    const createPrevReleaseIdx = createOps.lastIndexOf('lock.release', createPutIdx);
    const createReleaseIdx = createOps.indexOf('lock.release', createPutIdx);
    assert.ok(
      createPutIdx >= 0 &&
        createAcquireIdx >= 0 &&
        createAcquireIdx > createPrevReleaseIdx &&
        createReleaseIdx > createPutIdx,
      `Expected cache.put between lock.acquire and lock.release in create, got: ${JSON.stringify(createOps)}`
    );

    // 2. handleSubmitOpenChallengeEntry_
    trace.length = 0;
    const sub = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_lock_order_2',
      playerName: 'LockFriend',
      score: 9,
      maxScore: 10,
      lives: 4,
      outcome: 'partial',
    });
    assert.strictEqual(sub.status, 'success');
    const submitOps = trace.map((t) => t.op);
    const submitPutIdx = submitOps.indexOf('cache.put');
    const submitAcquireIdx = submitOps.lastIndexOf('lock.acquire', submitPutIdx);
    const submitPrevReleaseIdx = submitOps.lastIndexOf('lock.release', submitPutIdx);
    const submitReleaseIdx = submitOps.indexOf('lock.release', submitPutIdx);
    assert.ok(
      submitPutIdx >= 0 &&
        submitAcquireIdx >= 0 &&
        submitAcquireIdx > submitPrevReleaseIdx &&
        submitReleaseIdx > submitPutIdx,
      `Expected cache.put between lock.acquire and lock.release in submit, got: ${JSON.stringify(submitOps)}`
    );
  });

  await test('GAS Hardening: rejects missing participantId, rejects club_connect 0-clue wins, and pins entry.maxScore server-side', () => {
    const gas = createGasSandbox();

    // Missing / invalid participantId rejected across parser, create, and submit
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        { playerName: 'NoId', score: 5, maxScore: 10, lives: 3, outcome: 'partial' },
        'top_transfers'
      ),
      null
    );
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        {
          playerName: 'BadId',
          participantId: '!!!',
          score: 5,
          maxScore: 10,
          lives: 3,
          outcome: 'partial',
        },
        'top_transfers'
      ),
      null
    );
    const createNoId = gas.post({
      type: 'create_open_challenge',
      creatorName: 'NoIdHost',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(createNoId.status, 'error');

    // club_connect 0-clue win rejected; 0-clue loss still allowed
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        {
          playerName: 'ZeroWin',
          participantId: 'p_cc_0',
          score: 0,
          maxScore: 5,
          lives: 3,
          outcome: 'win',
        },
        'club_connect'
      ),
      null
    );
    assert.strictEqual(
      gas.sandbox.parseOpenChallengeEntryInput_(
        {
          playerName: 'ZeroWonFlag',
          participantId: 'p_cc_0b',
          score: 0,
          maxScore: 5,
          lives: 3,
          won: true,
        },
        'club_connect'
      ),
      null
    );
    assert.ok(
      gas.sandbox.parseOpenChallengeEntryInput_(
        {
          playerName: 'ZeroLoss',
          participantId: 'p_cc_loss',
          score: 0,
          maxScore: 5,
          lives: 0,
          outcome: 'loss',
        },
        'club_connect'
      ),
      'club_connect loss with score 0 should still be valid'
    );

    const ccChallenge = gas.post({
      type: 'create_open_challenge',
      creatorName: 'CCHost',
      participantId: 'p_cc_h1',
      gameId: 'club_connect',
      puzzleNum: 12,
    });
    assert.strictEqual(ccChallenge.status, 'success');
    const ccZeroWin = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: ccChallenge.challenge.id,
      participantId: 'p_cc_cheat0',
      playerName: 'Cheat0',
      score: 0,
      maxScore: 5,
      lives: 3,
      outcome: 'win',
    });
    assert.strictEqual(ccZeroWin.status, 'error');

    const submitNoId = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: ccChallenge.challenge.id,
      playerName: 'NoIdFriend',
      score: 2,
      maxScore: 5,
      lives: 3,
      outcome: 'win',
    });
    assert.strictEqual(submitNoId.status, 'error');

    // Server-side maxScore pinning:
    // Case A: pre-play challenge with creator-supplied maxScore (5) pins all entries to 5
    // and anchors all later entries to that pinned denominator (rejecting score > pinnedMaxScore).
    const ttNoInit = gas.post({
      type: 'create_open_challenge',
      creatorName: 'TTHost',
      participantId: 'p_tt_pin_h',
      gameId: 'top_transfers',
      puzzleNum: 97,
      maxScore: 5,
    });
    assert.strictEqual(ttNoInit.status, 'success');
    const firstEntryPin = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: ttNoInit.challenge.id,
      gameId: 'top_transfers',
      participantId: 'p_tt_pin_f',
      playerName: 'FirstFinisher',
      score: 5,
      maxScore: 5,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(firstEntryPin.status, 'success');
    assert.strictEqual(
      firstEntryPin.entry.maxScore,
      5,
      'First entry on a pre-play challenge must pin maxScore to challenge.maxScore (5)'
    );
    const entryRows = gas.sheets.get('Open_Challenge_Entries')._rows;
    const lastRow = entryRows[entryRows.length - 1];
    assert.strictEqual(lastRow[4], 5, 'Persisted sheet row must use challenge pinned maxScore');

    const secondEntryInflated = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: ttNoInit.challenge.id,
      gameId: 'top_transfers',
      participantId: 'p_tt_pin_f2',
      playerName: 'SecondFinisher',
      score: 4,
      maxScore: 10,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(secondEntryInflated.status, 'success');
    assert.strictEqual(
      secondEntryInflated.entry.maxScore,
      5,
      'Subsequent entry must remain pinned to challenge.maxScore (5)'
    );
    const secondEntryOverflow = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: ttNoInit.challenge.id,
      gameId: 'top_transfers',
      participantId: 'p_tt_pin_f3',
      playerName: 'OverflowCheater',
      score: 8,
      maxScore: 10,
      lives: 5,
      outcome: 'partial',
    });
    assert.strictEqual(
      secondEntryOverflow.status,
      'error',
      'Score exceeding first-entry pinnedMaxScore must be rejected'
    );

    // Case B: challenge with initial entry pins to initialEntry.maxScore (e.g., anyone_but with 25)
    const abChallenge = gas.post({
      type: 'create_open_challenge',
      creatorName: 'ABHost',
      participantId: 'p_ab_pin_h',
      gameId: 'anyone_but',
      puzzleNum: 42,
      initialEntry: { score: 20, maxScore: 25, lives: 4, outcome: 'partial' },
    });
    assert.strictEqual(abChallenge.status, 'success');
    const abFriend = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: abChallenge.challenge.id,
      participantId: 'p_ab_pin_f1',
      playerName: 'ABFriend',
      score: 18,
      maxScore: 60,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(abFriend.status, 'success');
    assert.strictEqual(
      abFriend.entry.maxScore,
      25,
      'maxScore must be pinned to initialEntry.maxScore (25)'
    );
    // Score exceeding pinned initialEntry.maxScore is rejected
    const abOverflow = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: abChallenge.challenge.id,
      participantId: 'p_ab_pin_f2',
      playerName: 'ABCheat',
      score: 30,
      maxScore: 60,
      lives: 5,
      outcome: 'partial',
    });
    assert.strictEqual(abOverflow.status, 'error');
  });

  await test('Client & GAS Hardening: fetchOpenChallenge sends participantId on GET (avoiding anon rate-limit collapse) and dashboard renders badges without data-participant-id', async () => {
    // 1. Verify fetchOpenChallenge appends participantId query parameter
    const fetchedUrls = [];
    const sanitizedChallenge = {
      id: 'oc_sanit01',
      createdAt: '2026-12-23T09:00:00Z',
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorName: 'HostPro',
      lang: 'en',
      isCreator: false,
      entries: [
        {
          playerName: 'HostPro',
          score: 10,
          maxScore: 10,
          lives: 5,
          outcome: 'win',
          solveTimeSec: 40,
          submittedAt: '2026-12-23T09:01:00Z',
          isMe: false,
          isHost: true,
        },
        {
          playerName: 'PlayerMe',
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'partial',
          solveTimeSec: 55,
          submittedAt: '2026-12-23T09:05:00Z',
          isMe: true,
          isHost: false,
        },
      ],
    };

    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      localStore: { fa_oc_participant_id: 'p_client_get_1' },
      fetchImpl: (url) => {
        fetchedUrls.push(String(url));
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'success', challenge: sanitizedChallenge }),
        });
      },
    });
    const fetchRes = await env.FootyUI.fetchOpenChallenge('oc_sanit01');
    assert.strictEqual(fetchRes.status, 'success');
    assert.strictEqual(fetchedUrls.length, 1);
    const parsedGet = new URL(fetchedUrls[0]);
    assert.strictEqual(parsedGet.searchParams.get('action'), 'get_open_challenge');
    assert.strictEqual(parsedGet.searchParams.get('id'), 'oc_sanit01');
    assert.strictEqual(parsedGet.searchParams.get('participantId'), 'p_client_get_1');

    // 2. Verify distinct participantIds on GET do not share the 60/min anon bucket
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'RateHost',
      participantId: 'p_rl_host',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    for (let i = 0; i < 65; i++) {
      const r = gas.get({
        action: 'get_open_challenge',
        id: created.challenge.id,
        participantId: `p_reader_${i}`,
      });
      assert.strictEqual(
        r.status,
        'success',
        `Expected distinct participant GET #${i + 1} to succeed beyond 60/min anon cap`
      );
    }

    // 3. Verify dashboard renders YOU and HOST badges from boolean flags with NO data-participant-id
    env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: sanitizedChallenge,
      skipTrack: true,
    });
    const card = env.document.querySelector('.fa-oc-card');
    assert.ok(card, 'Dashboard card should render');
    assert.strictEqual(
      card.innerHTML.includes('data-participant-id'),
      false,
      'Rendered dashboard HTML must not contain data-participant-id'
    );
    assert.ok(card.innerHTML.includes('fa-oc-pill--host'), 'HOST badge must render from isHost');
    assert.ok(card.innerHTML.includes('fa-oc-pill--you'), 'YOU badge must render from isMe');
    assert.ok(
      card.innerHTML.includes('is-current-player'),
      'Current player row highlight must render from isMe'
    );
    assert.strictEqual(
      env.FootyUI.hasSubmittedOpenChallenge('oc_sanit01'),
      true,
      'hasSubmittedOpenChallenge must detect entry.isMe'
    );
  });

  await test('GAS: Match ID column persists on create, parses legacy 9-col rows safely, and submit rejects mismatched scope', () => {
    const gas = createGasSandbox({ enableSheetsV4: true });

    // 1. Create linem_up league Open Challenge with matchId
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Luka',
      participantId: 'p_luka_10',
      gameId: 'linem_up',
      puzzleNum: 4,
      leagueSlug: 'champions-league',
      matchId: 'ucl_2025_final',
      lang: 'en',
      puzzleUrl:
        'https://playmaker.best/games/linem_up.html?league=champions-league&match=ucl_2025_final',
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.challenge.matchId, 'ucl_2025_final');

    // Verify cold Sheets V4 read returns matchId via A:J
    gas.cacheStore.delete('open_challenge_v1_' + created.challenge.id);
    const fetched = gas.get({ action: 'get_open_challenge', id: created.challenge.id });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(fetched.challenge.matchId, 'ucl_2025_final');

    // 2. Reject mismatched puzzleNum, leagueSlug, and matchId without appending a row
    const entriesBefore = gas.sheets.get('Open_Challenge_Entries')?._rows.length || 0;
    const badPuzzle = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'Friend1',
      gameId: 'linem_up',
      puzzleNum: 9,
      leagueSlug: 'champions-league',
      matchId: 'ucl_2025_final',
      score: 11,
      maxScore: 11,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(badPuzzle.status, 'error');
    assert.match(badPuzzle.message, /puzzle number mismatch/i);

    const badLeague = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'Friend1',
      gameId: 'linem_up',
      puzzleNum: 4,
      leagueSlug: 'premier-league',
      matchId: 'ucl_2025_final',
      score: 11,
      maxScore: 11,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(badLeague.status, 'error');
    assert.match(badLeague.message, /league mismatch/i);

    const badMatch = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'Friend1',
      gameId: 'linem_up',
      puzzleNum: 4,
      leagueSlug: 'champions-league',
      matchId: 'ucl_2024_semi',
      score: 11,
      maxScore: 11,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(badMatch.status, 'error');
    assert.match(badMatch.message, /match id mismatch/i);

    const entriesAfterRejects = gas.sheets.get('Open_Challenge_Entries')?._rows.length || 0;
    assert.strictEqual(
      entriesAfterRejects,
      entriesBefore,
      'Rejected submissions must not append rows'
    );

    // 3. Matching scope succeeds
    const goodSubmit = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_friend_1',
      playerName: 'Friend1',
      gameId: 'linem_up',
      puzzleNum: 4,
      leagueSlug: 'champions-league',
      matchId: 'ucl_2025_final',
      score: 11,
      maxScore: 11,
      lives: 4,
      outcome: 'win',
    });
    assert.strictEqual(goodSubmit.status, 'success');
    assert.strictEqual(goodSubmit.challenge.entries.length, 1);

    // 4. Backward compatibility: legacy 9-column row parses with matchId === ''
    const challengesSheet = gas.sheets.get('Open_Challenges');
    challengesSheet._rows.push([
      'oc_legacy99',
      '2026-12-01T00:00:00Z',
      'top_transfers',
      50,
      '',
      'LegacyHost',
      'p_legacy1',
      'https://playmaker.best/games/top_transfers_p50.html',
      'en',
    ]);
    const legacyFetched = gas.get({ action: 'get_open_challenge', id: 'oc_legacy99' });
    assert.strictEqual(legacyFetched.status, 'success');
    assert.strictEqual(legacyFetched.challenge.matchId, '');
    assert.strictEqual(legacyFetched.challenge.puzzleNum, 50);
  });

  await test('Client: initOpenChallenge rejects mismatched scope with EN/ES banner + redirect CTA and leaves puzzle unbound', async () => {
    for (const lang of ['en', 'es']) {
      const isEs = lang === 'es';
      const staleRoom = {
        id: 'oc_stale88',
        gameId: 'played_with',
        puzzleNum: 88,
        leagueSlug: '',
        matchId: '',
        creatorName: 'Alex',
        creatorParticipantId: 'p_alex',
        lang,
        entries: [],
      };
      const env = createClientEnv({
        url: `https://playmaker.best/${isEs ? 'es/' : ''}games/played_with_p89.html?oc=oc_stale88`,
        lang,
        fetchImpl: (url) => {
          if (String(url).includes('action=get_open_challenge')) {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ status: 'success', challenge: staleRoom }),
            });
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      assert.strictEqual(
        env.FootyUI.getActiveOpenChallenge('played_with', 89, ''),
        null,
        `Mismatched challenge must not bind activeOpenChallenge (${lang})`
      );
      const banner = env.document.getElementById('fa-challenge-banner');
      assert.ok(banner, `Mismatch banner must render (${lang})`);
      assert.ok(
        banner.classList.contains('fa-challenge-banner--mismatch'),
        `Mismatch banner must have mismatch class (${lang})`
      );
      const goBtn = banner.querySelector('#fa-oc-mismatch-go-btn');
      assert.ok(goBtn, `Mismatch banner must include redirect CTA button (${lang})`);
      const targetUrl = goBtn.getAttribute('data-target-url');
      assert.strictEqual(
        targetUrl,
        `https://playmaker.best/${isEs ? 'es/' : ''}games/played_with_p88.html?oc=oc_stale88`
      );
      goBtn.onclick();
      assert.strictEqual(env.window.location.href, targetUrl);
    }
  });

  await test('Client: submitOpenChallengeEntry includes full scope, buildShareUrl strips oc, and Refresh retries pending_sync first', async () => {
    const callOrder = [];
    let submitPayload = null;
    const room = {
      id: 'oc_ref9001',
      gameId: 'linem_up',
      puzzleNum: 3,
      leagueSlug: 'champions-league',
      matchId: 'ucl_2025_qf1',
      creatorName: 'Host',
      creatorParticipantId: 'p_host99',
      lang: 'en',
      entries: [
        {
          participantId: 'p_host99',
          playerName: 'Host',
          score: 11,
          maxScore: 11,
          lives: 5,
          outcome: 'win',
          submittedAt: '2026-12-24T10:00:00Z',
        },
      ],
    };
    const syncedRoom = Object.assign({}, room, {
      entries: [
        ...room.entries,
        {
          participantId: 'p_player_refresh',
          playerName: 'Sam',
          score: 10,
          maxScore: 11,
          lives: 3,
          outcome: 'partial',
          submittedAt: '2026-12-24T10:05:00Z',
        },
      ],
    });
    let failFirstSubmit = true;
    const env = createClientEnv({
      url: 'https://playmaker.best/games/linem_up.html?league=champions-league&match=ucl_2025_qf1&oc=oc_ref9001',
      lang: 'en',
      puzzleNum: 3,
      leagueSlug: 'champions-league',
      localStore: {
        fa_oc_participant_id: 'p_player_refresh',
        fa_challenge_name: 'Sam',
      },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.type === 'submit_open_challenge_entry') {
            callOrder.push('POST_submit');
            submitPayload = body;
            if (failFirstSubmit) {
              failFirstSubmit = false;
              return Promise.resolve({
                ok: true,
                json: () =>
                  Promise.resolve({ status: 'error', message: 'Server busy, please retry' }),
              });
            }
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({ status: 'success', duplicate: false, challenge: syncedRoom }),
            });
          }
        }
        if (String(url).includes('action=get_open_challenge')) {
          callOrder.push('GET_fetch');
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'success',
                challenge: failFirstSubmit ? room : syncedRoom,
              }),
          });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    env.window.PUZZLE_NUMBER = 3;
    env.window.FootyLeagueMode = {
      active: { gameId: 'linem_up', slug: 'champions-league', matchId: 'ucl_2025_qf1', index: 2 },
    };

    // Regular share URL strips stale oc parameter
    const cleanShare = env.FootyUI.buildShareUrl(
      'https://playmaker.best/games/played_with_p89.html?oc=oc_ref9001&utm_source=old#oc=oc_ref9001',
      'copy',
      'played_with',
      89
    );
    assert.ok(!cleanShare.includes('oc='), `buildShareUrl must strip oc param, got: ${cleanShare}`);

    // Initial submit fails transiently -> queues pending_sync with full scope payload
    const firstSubmit = await env.FootyUI.submitOpenChallengeEntry('oc_ref9001', {
      score: 10,
      maxScore: 11,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(firstSubmit.status, 'pending_sync');
    assert.strictEqual(submitPayload.gameId, 'linem_up');
    assert.strictEqual(submitPayload.puzzleNum, 3);
    assert.strictEqual(submitPayload.leagueSlug, 'champions-league');
    assert.strictEqual(submitPayload.matchId, 'ucl_2025_qf1');

    // Open dashboard with skipAutoRetry, then click Refresh -> must retry POST before GET
    callOrder.length = 0;
    env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: room,
      skipAutoRetry: true,
    });
    const refreshBtn = env.document.getElementById('fa-oc-refresh-btn');
    assert.ok(refreshBtn, 'Dashboard refresh button must exist');
    await refreshBtn.onclick();
    assert.strictEqual(callOrder[0], 'POST_submit', 'Refresh must retry pending_sync POST first');
    assert.strictEqual(callOrder[1], 'GET_fetch', 'Refresh must fetch standings after retry');
    assert.strictEqual(
      env.FootyUI.getOpenChallengeSyncState('oc_ref9001').status,
      'synced',
      'Sync state must be synced after Refresh retry'
    );
  });

  await test('Client UI: structured reason on challenge_link_invalid, banner dismiss, mismatch redirect, and share drawer toggle events', async () => {
    const webhookEvents = [];
    const gtagEvents = [];
    const beaconFlags = [];

    const makeTelemetryEnv = ({ url, fetchImpl }) => {
      const env = createClientEnv({
        url,
        localStore: { playmaker_cookie_consent: 'granted' },
        fetchImpl: (fetchUrl, opts) => {
          if (opts && opts.method === 'POST') {
            const parsed = JSON.parse(opts.body);
            if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              for (const ev of parsed.events) {
                webhookEvents.push(ev);
                beaconFlags.push({ eventName: ev.eventName, keepalive: Boolean(opts.keepalive) });
              }
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (parsed.type === 'event') {
              webhookEvents.push(parsed);
              beaconFlags.push({ eventName: parsed.eventName, keepalive: Boolean(opts.keepalive) });
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
          }
          return fetchImpl
            ? fetchImpl(fetchUrl, opts)
            : Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      env.window.gtag = (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      };
      return env;
    };

    // 1. malformed_id -> top-level reason + legacy extraDetails
    const malformedEnv = makeTelemetryEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=bad!',
    });
    await malformedEnv.FootyUI.initOpenChallenge();
    await new Promise((r) => setImmediate(r));
    const malformedEv = webhookEvents.find(
      (e) => e.eventName === 'challenge_link_invalid' && e.reason === 'malformed_id'
    );
    assert.ok(malformedEv, 'challenge_link_invalid must include top-level reason: malformed_id');
    assert.ok(malformedEv.extraDetails.includes('reason: malformed_id'));
    assert.ok(
      gtagEvents.some(
        (e) => e.name === 'challenge_link_invalid' && e.params.reason === 'malformed_id'
      ),
      'GA4 challenge_link_invalid must receive reason: malformed_id'
    );

    // 2. not_found -> top-level reason + legacy extraDetails
    makeTelemetryEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_missing42',
      fetchImpl: () =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'not_found' }),
        }),
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const notFoundEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' &&
        e.challenge_id === 'oc_missing42' &&
        e.reason === 'not_found'
    );
    assert.ok(notFoundEv, 'challenge_link_invalid must include top-level reason: not_found');
    assert.ok(notFoundEv.extraDetails.includes('reason: not_found'));

    // 3. network_error -> top-level reason + legacy extraDetails
    makeTelemetryEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_neterr42',
      fetchImpl: () => Promise.reject(new Error('offline')),
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const netErrEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' &&
        e.challenge_id === 'oc_neterr42' &&
        e.reason === 'network_error'
    );
    assert.ok(netErrEv, 'challenge_link_invalid must include top-level reason: network_error');
    assert.ok(netErrEv.extraDetails.includes('reason: network_error'));

    // 4. Scope mismatch -> top-level reason, mismatch CTA redirect with beacon, and mismatch banner dismiss (no duplicate)
    const mismatchRoom = {
      id: 'oc_mism77',
      gameId: 'top_scorers',
      puzzleNum: 88,
      creatorName: 'Rival',
      creatorParticipantId: 'p_rival77',
      lang: 'en',
      entries: [],
    };
    const mismatchEnv = makeTelemetryEnv({
      url: 'https://playmaker.best/games/played_with_p89.html?oc=oc_mism77',
      fetchImpl: (fetchUrl) => {
        if (String(fetchUrl).includes('action=get_open_challenge')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'success', challenge: mismatchRoom }),
          });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const mismatchInvalidEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' &&
        e.challenge_id === 'oc_mism77' &&
        e.reason === 'game_mismatch'
    );
    assert.ok(
      mismatchInvalidEv,
      'challenge_link_invalid must include top-level reason from scopeCheck.reason'
    );
    assert.ok(mismatchInvalidEv.extraDetails.includes('reason: game_mismatch'));

    // Click #fa-oc-mismatch-go-btn -> emits beacon event with challenge_id, from_game, to_game
    const mismatchBanner = mismatchEnv.document.getElementById('fa-challenge-banner');
    assert.ok(mismatchBanner, 'Mismatch banner must render');
    const goBtn = mismatchBanner.querySelector('#fa-oc-mismatch-go-btn');
    assert.ok(goBtn, '#fa-oc-mismatch-go-btn must exist');
    goBtn.onclick();

    const redirectEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_mismatch_redirect' && e.challenge_id === 'oc_mism77'
    );
    assert.ok(redirectEv, 'Clicking #fa-oc-mismatch-go-btn must emit redirect event');
    assert.strictEqual(redirectEv.from_game, 'played_with');
    assert.strictEqual(redirectEv.to_game, 'top_scorers');
    assert.ok(
      gtagEvents.some(
        (e) =>
          e.name === 'open_challenge_mismatch_redirect' &&
          e.params.challenge_id === 'oc_mism77' &&
          e.params.from_game === 'played_with' &&
          e.params.to_game === 'top_scorers' &&
          e.params.transport_type === 'beacon'
      ),
      'Mismatch redirect must use beacon transport in GA4'
    );
    assert.ok(
      beaconFlags.some(
        (b) => b.eventName === 'open_challenge_mismatch_redirect' && b.keepalive === true
      ),
      'Mismatch redirect must send with keepalive/beacon'
    );

    // Dismiss mismatch banner -> emits challenge_banner_dismissed once (no duplicates on repeat)
    const mismatchDismissCountBefore = webhookEvents.filter(
      (e) => e.eventName === 'challenge_banner_dismissed' && e.challenge_id === 'oc_mism77'
    ).length;
    const mismatchDismissBtn = mismatchBanner.querySelector('#fa-challenge-dismiss-btn');
    assert.ok(mismatchDismissBtn, 'Mismatch banner dismiss button must exist');
    mismatchDismissBtn.onclick();
    mismatchEnv.FootyUI.dismissChallengeBanner();
    const mismatchDismissEvents = webhookEvents.filter(
      (e) => e.eventName === 'challenge_banner_dismissed' && e.challenge_id === 'oc_mism77'
    );
    assert.strictEqual(
      mismatchDismissEvents.length - mismatchDismissCountBefore,
      1,
      'Dismissing mismatch banner must emit challenge_banner_dismissed exactly once'
    );
    assert.strictEqual(mismatchDismissEvents[0].gameId, 'played_with');
    assert.strictEqual(mismatchDismissEvents[0].puzzleNum, 89);

    // 5. Active Open Challenge banner dismiss + dashboard share drawer toggle open/close
    const activeRoom = {
      id: 'oc_active55',
      gameId: 'top_transfers',
      puzzleNum: 97,
      creatorName: 'HostFive',
      creatorParticipantId: 'p_host55',
      lang: 'en',
      entries: [
        {
          participantId: 'p_host55',
          playerName: 'HostFive',
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'partial',
          submittedAt: '2026-12-24T12:00:00Z',
        },
      ],
    };
    const activeEnv = makeTelemetryEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_active55',
      fetchImpl: (fetchUrl) => {
        if (String(fetchUrl).includes('action=get_open_challenge')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'success', challenge: activeRoom }),
          });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const openBanner = activeEnv.document.getElementById('fa-challenge-banner');
    assert.ok(
      openBanner && openBanner.classList.contains('fa-challenge-banner--open'),
      'Open Challenge banner must render with fa-challenge-banner--open'
    );
    const openDismissBtn = openBanner.querySelector('#fa-challenge-dismiss-btn');
    assert.ok(openDismissBtn, 'Open Challenge banner dismiss button must exist');
    openDismissBtn.onclick();
    activeEnv.FootyUI.dismissChallengeBanner();
    const openDismissEvents = webhookEvents.filter(
      (e) => e.eventName === 'challenge_banner_dismissed' && e.challenge_id === 'oc_active55'
    );
    assert.strictEqual(
      openDismissEvents.length,
      1,
      'Dismissing Open Challenge banner must emit challenge_banner_dismissed exactly once'
    );
    assert.strictEqual(openDismissEvents[0].gameId, 'top_transfers');
    assert.strictEqual(openDismissEvents[0].puzzleNum, 97);

    // Open dashboard and toggle share drawer open -> close
    activeEnv.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: activeRoom,
    });
    const shareToggleBtn = activeEnv.document.getElementById('fa-oc-share-toggle-btn');
    assert.ok(shareToggleBtn, '#fa-oc-share-toggle-btn must exist on dashboard');
    shareToggleBtn.onclick();
    shareToggleBtn.onclick();

    const toggleEvents = webhookEvents.filter(
      (e) =>
        e.eventName === 'open_challenge_share_drawer_toggled' && e.challenge_id === 'oc_active55'
    );
    assert.strictEqual(toggleEvents.length, 2, 'Share drawer toggle must emit on open and close');
    assert.strictEqual(toggleEvents[0].share_surface, 'oc_dashboard');
    assert.strictEqual(toggleEvents[0].value, 'open');
    assert.strictEqual(toggleEvents[1].share_surface, 'oc_dashboard');
    assert.strictEqual(toggleEvents[1].value, 'close');
  });

  await test('GAS: pre-play Open Challenges pin creator maxScore across variable-score modes and reject overflows', () => {
    const gas = createGasSandbox();
    const cases = [
      { gameId: 'linem_up', score: 6, maxScore: 6, secondScore: 5, ceiling: 11 },
      { gameId: 'anyone_but', score: 15, maxScore: 15, secondScore: 12, ceiling: 60 },
      { gameId: 'transfer_destination', score: 5, maxScore: 5, secondScore: 4, ceiling: 10 },
      { gameId: 'this_and_that', score: 8, maxScore: 8, secondScore: 7, ceiling: 12 },
    ];

    for (const c of cases) {
      const created = gas.post({
        type: 'create_open_challenge',
        creatorName: 'PrePlayHost',
        participantId: `p_host_${c.gameId}`,
        gameId: c.gameId,
        puzzleNum: 42,
        maxScore: c.maxScore,
      });
      assert.strictEqual(created.status, 'success', `Create failed for ${c.gameId}`);
      assert.strictEqual(created.challenge.entries.length, 0);

      const first = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: created.challenge.id,
        gameId: c.gameId,
        participantId: `p_first_${c.gameId}`,
        playerName: 'FirstPlayer',
        score: c.score,
        maxScore: c.maxScore,
        lives: 5,
        outcome: 'win',
      });
      assert.strictEqual(first.status, 'success', `First submit failed for ${c.gameId}`);
      assert.strictEqual(
        first.entry.maxScore,
        c.maxScore,
        `${c.gameId} first entry must keep ${c.score}/${c.maxScore}`
      );

      // Second player submitting with matching or ceiling maxScore stays pinned to first entry's maxScore
      const second = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: created.challenge.id,
        gameId: c.gameId,
        participantId: `p_second_${c.gameId}`,
        playerName: 'SecondPlayer',
        score: c.secondScore,
        maxScore: c.ceiling,
        lives: 3,
        outcome: 'partial',
      });
      assert.strictEqual(second.status, 'success', `Second submit failed for ${c.gameId}`);
      assert.strictEqual(
        second.entry.maxScore,
        c.maxScore,
        `${c.gameId} second entry must stay pinned to ${c.maxScore}`
      );
      assert.strictEqual(second.challenge.entries.length, 2);
      assert.strictEqual(second.challenge.entries[0].maxScore, c.maxScore);
      assert.strictEqual(second.challenge.entries[1].maxScore, c.maxScore);

      // Score > pinnedMaxScore is rejected
      const overPinned = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: created.challenge.id,
        gameId: c.gameId,
        participantId: `p_over_pin_${c.gameId}`,
        playerName: 'OverPinned',
        score: c.maxScore + 1,
        maxScore: c.ceiling,
        lives: 5,
        outcome: 'partial',
      });
      assert.strictEqual(
        overPinned.status,
        'error',
        `${c.gameId} must reject score > pinnedMaxScore`
      );

      // maxScore > gameRules.maxScore is rejected
      const overCeiling = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: created.challenge.id,
        gameId: c.gameId,
        participantId: `p_over_ceil_${c.gameId}`,
        playerName: 'OverCeiling',
        score: c.score,
        maxScore: c.ceiling + 1,
        lives: 5,
        outcome: 'partial',
      });
      assert.strictEqual(
        overCeiling.status,
        'error',
        `${c.gameId} must reject maxScore > gameRules.maxScore`
      );
    }
  });

  await test('Client UI: dismissed Join modal triggers inline name recovery (EN/ES), submits once, supports pending_sync, and Join modal pendingEntry claim', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_rec',
      gameId: 'linem_up',
      puzzleNum: 32,
      maxScore: 6,
    });
    const ocId = created.challenge.id;
    let submitPosts = 0;
    let failSubmit = false;

    const makeFetch = () => (url, opts) => {
      if (opts && opts.method === 'POST') {
        const parsed = JSON.parse(opts.body);
        if (parsed.type === 'submit_open_challenge_entry') {
          submitPosts += 1;
          if (failSubmit) return Promise.reject(new Error('offline'));
        }
        const res = gas.post(parsed);
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      }
      const u = new URL(url);
      const res = gas.get(Object.fromEntries(u.searchParams.entries()));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
    };

    // 1. Direct submitOpenChallengeEntry with empty name returns missing_player_name errorCode
    const env = createClientEnv({
      url: `https://playmaker.best/games/linem_up_p32.html?oc=${ocId}`,
      gameId: 'linem_up',
      puzzleNum: 32,
      fetchImpl: makeFetch(),
    });
    await new Promise((r) => setImmediate(r));

    const missingRes = await env.FootyUI.submitOpenChallengeEntry(ocId, {
      score: 6,
      maxScore: 6,
      lives: 5,
      won: true,
    });
    assert.strictEqual(missingRes.status, 'error');
    assert.strictEqual(missingRes.errorCode, 'missing_player_name');
    assert.strictEqual(submitPosts, 0, 'Missing player name must not fire POST');

    // Dismiss Join modal without entering a name
    env.FootyUI.closeOpenChallengeModal();

    // Complete puzzle -> end-game modal renders inline name prompt without locking ocSubmittedForId
    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'linem_up',
      puzzleNum: 32,
      won: true,
      score: 6,
      maxScore: 6,
      lives: 5,
      solveTimeSec: 42,
    });
    await new Promise((r) => setImmediate(r));

    const ocCard = env.document.getElementById('fa-modal-open-challenge');
    assert.ok(ocCard, 'End-game Open Challenge card must render');
    assert.ok(
      ocCard.innerHTML.includes('fa-modal-oc-claim-form'),
      'End-game card must render inline name prompt when player name is missing'
    );
    assert.ok(
      ocCard.innerHTML.includes('fa-modal-oc-open-join-btn'),
      'End-game card must render secondary link to open Join modal'
    );
    assert.strictEqual(submitPosts, 0, 'Must not submit before player enters a name');

    // Empty submission shows validation error and keeps form open
    const claimForm = ocCard.querySelector('#fa-modal-oc-claim-form');
    const claimInput = ocCard.querySelector('#fa-modal-oc-name-input');
    const claimErr = ocCard.querySelector('#fa-modal-oc-name-error');
    claimInput.value = '   ';
    claimForm.onsubmit({ preventDefault() {} });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(claimInput.getAttribute('aria-invalid'), 'true');
    assert.ok(claimErr.textContent.length > 0, 'Validation message must appear on empty name');
    assert.strictEqual(submitPosts, 0);

    // Offline inline submit enters pending_sync retry state and saves fa_challenge_name
    failSubmit = true;
    claimInput.value = '  Maya  ';
    claimForm.onsubmit({ preventDefault() {} });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(env.window.localStorage.getItem('fa_challenge_name'), 'Maya');
    assert.strictEqual(submitPosts, 1);
    assert.ok(
      ocCard.innerHTML.includes('fa-open-challenge-retry-btn'),
      'Offline inline submit must surface pending_sync Retry CTA'
    );

    // Retry sync online -> updates card to live Rank #1 of 1 and preserves 6/6 denominator
    failSubmit = false;
    const retryBtn = ocCard.querySelector('#fa-open-challenge-retry-btn');
    retryBtn.onclick();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(submitPosts, 2);
    assert.ok(
      ocCard.innerHTML.includes('Rank #1 of 1'),
      `Expected Rank #1 of 1 after retry, got: ${ocCard.innerHTML}`
    );
    assert.strictEqual(
      gas.get({ action: 'get_open_challenge', id: ocId }).challenge.entries[0].maxScore,
      6
    );

    // 2. Second invited player claims via secondary Join modal link (ES locale) -> prefers pendingEntry & refreshes end-game card
    const esEnv = createClientEnv({
      url: `https://playmaker.best/es/games/linem_up_p32.html?oc=${ocId}`,
      gameId: 'linem_up',
      puzzleNum: 32,
      lang: 'es',
      localStore: { fa_oc_participant_id: 'p_es_player_2' },
      fetchImpl: makeFetch(),
    });
    await new Promise((r) => setImmediate(r));
    esEnv.FootyUI.closeOpenChallengeModal();

    const esModal = new esEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    esModal.show({
      gameId: 'linem_up',
      puzzleNum: 32,
      won: false,
      isPartial: true,
      score: 5,
      maxScore: 6,
      lives: 3,
      solveTimeSec: 55,
    });
    await new Promise((r) => setImmediate(r));

    const esCard = esEnv.document.getElementById('fa-modal-open-challenge');
    assert.ok(
      esCard.innerHTML.includes('Introduce tu nombre'),
      `Spanish locale must render Spanish inline claim copy, got: ${esCard.innerHTML}`
    );
    const openJoinBtn = esCard.querySelector('#fa-modal-oc-open-join-btn');
    assert.ok(openJoinBtn, 'Secondary Join modal button must exist');
    openJoinBtn.onclick();

    const postsBeforeJoin = submitPosts;
    esEnv.document.getElementById('fa-oc-join-name-input').value = 'Leo';
    await esEnv.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(
      submitPosts,
      postsBeforeJoin + 1,
      'Join modal must submit pendingEntry once'
    );
    assert.ok(
      esCard.innerHTML.includes('Puesto #2 de 2'),
      `End-game card must refresh to Puesto #2 de 2 after Join modal submit, got: ${esCard.innerHTML}`
    );
    assert.ok(
      !esCard.innerHTML.includes('fa-modal-oc-claim-form'),
      'Inline claim form must be replaced by ranked state after Join modal submit'
    );
    const finalRoom = gas.get({ action: 'get_open_challenge', id: ocId }).challenge;
    assert.strictEqual(finalRoom.entries.length, 2);
    assert.strictEqual(finalRoom.entries[1].maxScore, 6, 'Second entry must stay pinned to 6/6');
  });

  await test('GAS: warm cache-hit get_open_challenge succeeds lock-free even when DocumentLock and ScriptLock are held', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_warm_host',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    const id = created.challenge.id;

    // Simulate both DocumentLock and ScriptLock held by concurrent traffic
    const busyLock = { tryLock: () => false, releaseLock: () => {} };
    gas.sandbox.LockService.getDocumentLock = () => busyLock;
    gas.sandbox.LockService.getScriptLock = () => busyLock;

    const warmRes = gas.get({
      action: 'get_open_challenge',
      id,
      participantId: 'p_warm_reader',
    });
    assert.strictEqual(
      warmRes.status,
      'success',
      `Warm cache-hit get_open_challenge must succeed under held locks, got ${JSON.stringify(warmRes)}`
    );
    assert.strictEqual(warmRes.challenge.id, id);
  });

  await test('GAS: parentChallengeId links Round 1 -> Round 2, invalidates parent cache, preserves first link on concurrent clicks, and parses legacy rows', () => {
    const gas = createGasSandbox();
    // Round 1 creation
    const r1 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(r1.status, 'success');
    assert.strictEqual(r1.challenge.nextChallengeId, '');

    // Reject malformed parentChallengeId
    const badParent = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: 'bad!id',
    });
    assert.strictEqual(badParent.status, 'error');

    // Warm Round 1 cache before Round 2 creation
    const r1Before = gas.get({ action: 'get_open_challenge', id: r1.challenge.id });
    assert.strictEqual(r1Before.challenge.nextChallengeId, '');

    // Round 2 creation with parentChallengeId
    const r2 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
    });
    assert.strictEqual(r2.status, 'success');
    assert.strictEqual(r2.challenge.nextChallengeId, '');

    // Parent cache must have been invalidated, so reading Round 1 immediately exposes nextChallengeId
    const r1After = gas.get({ action: 'get_open_challenge', id: r1.challenge.id });
    assert.strictEqual(r1After.status, 'success');
    assert.strictEqual(
      r1After.challenge.nextChallengeId,
      r2.challenge.id,
      'Round 1 must expose linked Round 2 nextChallengeId'
    );

    // Concurrent second rematch click referencing Round 1 must NOT overwrite existing nextChallengeId
    const r2Duplicate = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Sam',
      participantId: 'p_sam',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
    });
    assert.strictEqual(r2Duplicate.status, 'success');
    gas.cacheStore.delete(`open_challenge_v1_${r1.challenge.id}`);
    const r1AfterDup = gas.get({ action: 'get_open_challenge', id: r1.challenge.id });
    assert.strictEqual(
      r1AfterDup.challenge.nextChallengeId,
      r2.challenge.id,
      'Existing Round 1 -> Round 2 link must be preserved on concurrent rematch creation'
    );

    // Legacy 10-column row without Next Challenge ID parses cleanly as empty string
    const sheet = gas.sheets.get('Open_Challenges');
    sheet._rows.push([
      'oc_legacy10',
      '2026-12-20T00:00:00.000Z',
      'top_transfers',
      90,
      '',
      'Legacy',
      'p_legacy',
      'https://playmaker.best/games/top_transfers.html',
      'en',
      '',
    ]);
    const legacyRes = gas.get({ action: 'get_open_challenge', id: 'oc_legacy10' });
    assert.strictEqual(legacyRes.status, 'success');
    assert.strictEqual(legacyRes.challenge.nextChallengeId, '');
  });

  await test('Client UI: rate_limited responses with retryAfterSec show localized EN/ES busy copy in initOpenChallenge, createOpenChallenge, and dashboard refresh', async () => {
    for (const locale of [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers.html?oc=oc_rl45test',
        expectFrag: '45s',
        expectBusy: 'busy',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers.html?oc=oc_rl45test',
        expectFrag: '45s',
        expectBusy: 'ocupad',
      },
    ]) {
      const toasts = [];
      const env = createClientEnv({
        url: locale.url,
        lang: locale.lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            status: 'rate_limited',
            scope: 'global',
            retryAfterSec: 45,
            message: 'Too many requests, please retry shortly',
          }),
        }),
      });
      const toastContainer = env.document.createElement('div');
      toastContainer.id = 'fa-toast-container';
      const origAppendToast = toastContainer.appendChild.bind(toastContainer);
      toastContainer.appendChild = (item) => {
        toasts.push({ msg: item.textContent, className: item.className });
        return origAppendToast(item);
      };
      env.document.body.appendChild(toastContainer);

      // 1. fetchOpenChallenge returns rate_limited directly (not networkError)
      const fetchRes = await env.FootyUI.fetchOpenChallenge('oc_rl45test');
      assert.strictEqual(fetchRes.status, 'rate_limited');
      assert.strictEqual(fetchRes.retryAfterSec, 45);
      assert.ok(fetchRes.message.includes(locale.expectFrag));
      assert.ok(fetchRes.message.toLowerCase().includes(locale.expectBusy));

      // 2. initOpenChallenge renders busy banner with retry timing instead of connection error
      await env.FootyUI.initOpenChallenge();
      const bannerText =
        env.document
          .getElementById('fa-challenge-banner')
          ?.querySelector('.fa-challenge-banner-text')?.textContent || '';
      assert.ok(
        bannerText.includes(locale.expectFrag) &&
          bannerText.toLowerCase().includes(locale.expectBusy),
        `[${locale.lang}] Expected busy banner with 45s, got: ${bannerText}`
      );
      assert.ok(
        !bannerText.toLowerCase().includes('connection') &&
          !bannerText.toLowerCase().includes('conexión'),
        `[${locale.lang}] Banner must not show generic connection error copy: ${bannerText}`
      );

      // 3. createOpenChallenge returns rate_limited with localized message
      const createRes = await env.FootyUI.createOpenChallenge({
        creatorName: 'Alex',
        gameId: 'top_transfers',
        puzzleNum: 97,
        lang: locale.lang,
      });
      assert.strictEqual(createRes.status, 'rate_limited');
      assert.strictEqual(createRes.retryAfterSec, 45);
      assert.ok(
        createRes.message.includes(locale.expectFrag) &&
          createRes.message.toLowerCase().includes(locale.expectBusy),
        `[${locale.lang}] Expected busy create message, got: ${createRes.message}`
      );

      // 4. Dashboard refresh shows rate-limited busy toast with retry timing
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: {
          id: 'oc_rl45test',
          gameId: 'top_transfers',
          puzzleNum: 97,
          leagueSlug: '',
          creatorName: 'Alex',
          lang: locale.lang,
          entries: [
            {
              playerName: 'Alex',
              score: 8,
              maxScore: 10,
              lives: 3,
              outcome: 'win',
              isMe: true,
              isHost: true,
            },
          ],
        },
      });
      const refreshBtn = env.document.getElementById('fa-oc-refresh-btn');
      assert.ok(refreshBtn, 'Refresh button must exist');
      await refreshBtn.onclick();
      const lastToast = toasts[toasts.length - 1];
      assert.ok(
        lastToast &&
          lastToast.msg.includes(locale.expectFrag) &&
          lastToast.msg.toLowerCase().includes(locale.expectBusy),
        `[${locale.lang}] Expected rate-limit refresh toast, got: ${JSON.stringify(lastToast)}`
      );
    }
  });

  await test('Client UI: rematch URL carries oc_parent, Round 1 dashboard shows Join Next Round when nextChallengeId is set, and oc_rematch=1 preserves active scoped challenge', async () => {
    const postedBodies = [];
    const env = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?oc_rematch=1&oc_parent=oc_round1a',
      lang: 'en',
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          const body = JSON.parse(init.body);
          postedBodies.push(body);
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              challenge: {
                id: 'oc_round2b',
                gameId: body.gameId,
                puzzleNum: body.puzzleNum,
                leagueSlug: body.leagueSlug || '',
                creatorName: body.creatorName,
                lang: body.lang || 'en',
                nextChallengeId: '',
                isCreator: true,
                entries: [],
              },
            }),
          };
        }
        if (String(url).includes('id=oc_round2b')) {
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              challenge: {
                id: 'oc_round2b',
                gameId: 'club_connect',
                puzzleNum: 97,
                leagueSlug: '',
                creatorName: 'Alex',
                lang: 'en',
                nextChallengeId: '',
                entries: [],
              },
            }),
          };
        }
        return { ok: true, json: async () => ({ status: 'not_found' }) };
      },
    });
    env.FootyUI.setChallengeName('Alex');

    // 1. resolveOpenChallengeRematchTarget includes oc_parent
    const challengeApi = await env.FootyUI._loadChallenge();
    const target = challengeApi.resolveOpenChallengeRematchTarget(
      { id: 'oc_round1a', gameId: 'top_transfers', puzzleNum: 97 },
      { lang: 'en' }
    );
    assert.strictEqual(target.type, 'game');
    assert.ok(target.url.includes('oc_rematch=1'), `Expected oc_rematch=1 in ${target.url}`);
    assert.ok(
      target.url.includes('oc_parent=oc_round1a'),
      `Expected oc_parent=oc_round1a in ${target.url}`
    );

    // 2. initOpenChallenge with oc_rematch=1&oc_parent=oc_round1a opens Create modal and forwards parentChallengeId on submit
    await env.FootyUI.initOpenChallenge();
    const createForm = env.document.getElementById('fa-oc-create-form');
    assert.ok(createForm, 'Create modal must open when no active scoped challenge exists');
    await createForm.onsubmit({ preventDefault() {} });
    assert.strictEqual(postedBodies.length, 1);
    assert.strictEqual(
      postedBodies[0].parentChallengeId,
      'oc_round1a',
      'Create POST must forward parentChallengeId from oc_parent query param'
    );

    // 3. Re-running initOpenChallenge with oc_rematch=1 when active scoped challenge ALREADY exists opens Dashboard instead of Create
    await env.FootyUI.initOpenChallenge();
    assert.ok(
      !env.document.getElementById('fa-oc-create-form'),
      'oc_rematch=1 must not overwrite active scoped challenge with Create form'
    );
    assert.ok(
      env.document.getElementById('fa-oc-refresh-btn'),
      'oc_rematch=1 with active scoped challenge must open existing Dashboard'
    );

    // 4. Round 1 dashboard with nextChallengeId renders Join Next Round button instead of generic rematch CTA
    const navigated = [];
    env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: {
        id: 'oc_round1a',
        gameId: 'top_transfers',
        puzzleNum: 97,
        leagueSlug: '',
        creatorName: 'Alex',
        lang: 'en',
        nextChallengeId: 'oc_round2b',
        entries: [
          {
            playerName: 'Alex',
            score: 9,
            maxScore: 10,
            lives: 4,
            outcome: 'win',
            isMe: true,
            isHost: true,
          },
        ],
      },
      onNavigate: (url, meta) => navigated.push({ url, meta }),
    });
    const nextBtn = env.document.getElementById('fa-oc-next-round-btn');
    assert.ok(nextBtn, 'Round 1 dashboard with nextChallengeId must render #fa-oc-next-round-btn');
    assert.ok(
      !env.document.getElementById('fa-oc-rematch-btn'),
      'Generic rematch button must be replaced by Join Next Round when nextChallengeId is present'
    );
    assert.strictEqual(nextBtn.getAttribute('data-next-challenge-id'), 'oc_round2b');
    await nextBtn.onclick();
    assert.strictEqual(navigated.length, 1);
    assert.ok(
      navigated[0].url.includes('club_connect_p97.html?oc=oc_round2b'),
      `Join Next Round must navigate to linked Round 2 URL, got: ${navigated[0].url}`
    );
  });

  await test('Client UI: openOpenChallengeModal dashboard does not crash when challenge.id and pendingOpenChallengeEntry are undefined', async () => {
    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      gameId: 'top_transfers',
      puzzleNum: 1,
    });
    const modal = env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: {
        code: 'TEST01',
        gameId: 'top_transfers',
        puzzleNum: 1,
        hostName: 'Alex',
        entries: [
          {
            name: 'Alex',
            score: 8,
            maxScore: 10,
            won: true,
            livesLeft: 2,
            solveMs: 42000,
            isHost: true,
          },
        ],
      },
    });
    assert.ok(modal, 'Modal element must be returned');
    const toggle = env.document.getElementById('fa-oc-share-toggle-btn');
    assert.ok(toggle, '#fa-oc-share-toggle-btn must render even when challenge.id is undefined');
    const urlInput = env.document.getElementById('fa-oc-share-url-input');
    assert.ok(urlInput, '#fa-oc-share-url-input must render in dashboard view');
  });

  await test('Client UI: HTTP 429 JSON responses preserve retryAfterSec in _ocPost and fetchOpenChallenge (EN & ES) while malformed 429 / HTTP 500 preserve fallbacks', async () => {
    for (const locale of [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers.html?oc=oc_rl429',
        expectFrag: '37s',
        expectBusy: 'busy',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers.html?oc=oc_rl429',
        expectFrag: '37s',
        expectBusy: 'ocupad',
      },
    ]) {
      const env = createClientEnv({
        url: locale.url,
        lang: locale.lang,
        fetchImpl: async () => ({
          ok: false,
          status: 429,
          json: async () => ({
            status: 'rate_limited',
            retryAfterSec: 37,
            message: 'Too many requests',
          }),
        }),
      });

      const fetchRes = await env.FootyUI.fetchOpenChallenge('oc_rl429');
      assert.strictEqual(fetchRes.status, 'rate_limited');
      assert.strictEqual(fetchRes.retryAfterSec, 37);
      assert.ok(fetchRes.message.includes(locale.expectFrag));
      assert.ok(fetchRes.message.toLowerCase().includes(locale.expectBusy));

      const createRes = await env.FootyUI.createOpenChallenge({
        creatorName: 'Alex',
        gameId: 'top_transfers',
        puzzleNum: 97,
        lang: locale.lang,
      });
      assert.strictEqual(createRes.status, 'rate_limited');
      assert.strictEqual(createRes.retryAfterSec, 37);
      assert.ok(createRes.message.includes(locale.expectFrag));
      assert.ok(createRes.message.toLowerCase().includes(locale.expectBusy));

      // Offline retry queue in submitOpenChallengeEntry must remain pending_sync on HTTP 429
      const subRes = await env.FootyUI.submitOpenChallengeEntry('oc_rl429', {
        playerName: 'Alex',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'win',
      });
      assert.strictEqual(subRes.status, 'pending_sync');
    }

    // Malformed JSON on HTTP 429 falls back cleanly to null / generic error
    const badJsonEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html?oc=oc_bad429',
      lang: 'en',
      fetchImpl: async () => ({
        ok: false,
        status: 429,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      }),
    });
    const badFetch = await badJsonEnv.FootyUI.fetchOpenChallenge('oc_bad429');
    assert.strictEqual(badFetch.status, 'error');
    assert.strictEqual(badFetch.networkError, true);
    const badCreate = await badJsonEnv.FootyUI.createOpenChallenge({
      creatorName: 'Alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'en',
    });
    assert.strictEqual(badCreate.status, 'error');

    // Non-429 HTTP 500 still ignores error body and returns generic error
    const err500Env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html?oc=oc_err500',
      lang: 'en',
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        json: async () => ({ status: 'rate_limited', retryAfterSec: 12 }),
      }),
    });
    const err500Fetch = await err500Env.FootyUI.fetchOpenChallenge('oc_err500');
    assert.strictEqual(err500Fetch.status, 'error');
    assert.strictEqual(err500Fetch.networkError, true);
    const err500Create = await err500Env.FootyUI.createOpenChallenge({
      creatorName: 'Alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'en',
    });
    assert.strictEqual(err500Create.status, 'error');
  });

  await test('Client: Open Challenge external share channels emit UTM tags in EN/ES while internal redirects stay untagged', async () => {
    for (const cfg of [
      { lang: 'en', url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_utm12345' },
      { lang: 'es', url: 'https://playmaker.best/es/games/top_transfers_p97.html?oc=oc_utm12345' },
    ]) {
      const challenge = {
        id: 'oc_utm12345',
        gameId: 'top_transfers',
        puzzleNum: 97,
        creatorName: 'Diego',
        creatorParticipantId: 'p_diego',
        nextChallengeId: 'oc_next9999',
        entries: [
          {
            participantId: 'p_diego',
            playerName: 'Diego',
            score: 10,
            maxScore: 10,
            outcome: 'win',
            solveTimeSec: 40,
          },
        ],
      };

      const openedUrls = [];
      let imageShareOpts = null;
      const env = createClientEnv({
        url: cfg.url,
        lang: cfg.lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ status: 'success', challenge }),
        }),
      });
      const openedPopups = [];
      env.window.open = function (u, target, features) {
        assert.strictEqual(
          this,
          env.vmWindow,
          'window.open must be called with window as receiver'
        );
        assert.strictEqual(target, '_blank');
        assert.strictEqual(features, undefined, 'window.open must omit noopener,noreferrer');
        openedUrls.push(u);
        const popup = { closed: false, opener: env.vmWindow };
        openedPopups.push(popup);
        return popup;
      };
      env.FootyUI.shareOpenChallengeImage = async (opts) => {
        imageShareOpts = opts;
        return { method: 'image_download', downloaded: true };
      };

      // 1. Untracked internal buildOpenChallengeUrl omits UTM tags
      const untagged = env.FootyUI.buildOpenChallengeUrl(challenge.id, {
        ...challenge,
        lang: cfg.lang,
      });
      assert.ok(!untagged.includes('utm_source='), `${cfg.lang}: default URL must stay untagged`);

      // 2. Explicit utmSource emits utm_source, utm_medium=social_share, utm_campaign=open_challenge
      for (const src of ['copy_link', 'whatsapp', 'image']) {
        const tagged = new URL(
          env.FootyUI.buildOpenChallengeUrl(challenge.id, {
            ...challenge,
            lang: cfg.lang,
            utmSource: src,
          })
        );
        assert.strictEqual(tagged.searchParams.get('oc'), challenge.id);
        assert.strictEqual(tagged.searchParams.get('utm_source'), src);
        assert.strictEqual(tagged.searchParams.get('utm_medium'), 'social_share');
        assert.strictEqual(tagged.searchParams.get('utm_campaign'), 'open_challenge');
      }

      // 3. Banner Copy Link emits utm_source=copy_link
      env.FootyUI.renderOpenChallengeBanner(challenge);
      env.document.getElementById('fa-oc-banner-copy-btn').onclick();
      await new Promise((r) => setImmediate(r));
      const bannerCopied = new URL(env.clipboardWrites[env.clipboardWrites.length - 1]);
      assert.strictEqual(bannerCopied.searchParams.get('utm_source'), 'copy_link');
      assert.strictEqual(bannerCopied.searchParams.get('utm_medium'), 'social_share');
      assert.strictEqual(bannerCopied.searchParams.get('utm_campaign'), 'open_challenge');

      // 4. Dashboard Copy Link, WhatsApp, and Image emit channel-specific UTM tags
      let navigatedUrl = '';
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge,
        onNavigate: (u) => {
          navigatedUrl = u;
        },
      });
      env.document.getElementById('fa-oc-copy-btn').onclick();
      await new Promise((r) => setImmediate(r));
      const dashCopied = new URL(env.clipboardWrites[env.clipboardWrites.length - 1]);
      assert.strictEqual(dashCopied.searchParams.get('utm_source'), 'copy_link');
      assert.strictEqual(dashCopied.searchParams.get('utm_medium'), 'social_share');
      assert.strictEqual(dashCopied.searchParams.get('utm_campaign'), 'open_challenge');

      env.document.getElementById('fa-oc-wa-btn').onclick();
      const waRaw = decodeURIComponent(openedUrls[openedUrls.length - 1].split('text=')[1] || '');
      assert.strictEqual(
        openedPopups[openedPopups.length - 1].opener,
        null,
        `${cfg.lang}: Open Challenge WhatsApp popup must clear popup.opener = null`
      );
      assert.ok(
        waRaw.includes('utm_source=whatsapp&utm_medium=social_share&utm_campaign=open_challenge'),
        `${cfg.lang}: WhatsApp message must contain whatsapp UTM params, got: ${waRaw}`
      );

      env.document.getElementById('fa-oc-image-btn').onclick();
      await new Promise((r) => setImmediate(r));
      const imgUrl = new URL(imageShareOpts.shareUrl);
      assert.strictEqual(imgUrl.searchParams.get('utm_source'), 'image');
      assert.strictEqual(imgUrl.searchParams.get('utm_medium'), 'social_share');
      assert.strictEqual(imgUrl.searchParams.get('utm_campaign'), 'open_challenge');

      // 5. Internal Next Round redirect stays untagged
      const nextBtn = env.document.getElementById('fa-oc-next-round-btn');
      if (nextBtn) {
        await nextBtn.onclick();
        assert.ok(
          navigatedUrl && !navigatedUrl.includes('utm_source='),
          `${cfg.lang}: internal Next Round navigation must remain untagged, got: ${navigatedUrl}`
        );
      }

      // 6. End-game modal Copy Link emits utm_source=copy_link
      env.FootyUI._challengeApi = {
        ...env.FootyUI,
        getActiveOpenChallenge: () => challenge,
        hasSubmittedOpenChallenge: () => true,
        getOpenChallengeSyncState: () => ({ status: 'synced' }),
        copyTextToClipboard: (txt) => {
          env.clipboardWrites.push(txt);
          return Promise.resolve(true);
        },
        getOpenChallengeCopyToast: () => 'Copied!',
      };
      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 97,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        streak: 1,
      });
      await new Promise((r) => setImmediate(r));
      const endCopyBtn = env.document.getElementById('fa-open-challenge-copy-link-btn');
      assert.ok(endCopyBtn, `${cfg.lang}: end-game modal copy button must render`);
      endCopyBtn.onclick();
      await new Promise((r) => setImmediate(r));
      const endCopied = new URL(env.clipboardWrites[env.clipboardWrites.length - 1]);
      assert.strictEqual(endCopied.searchParams.get('utm_source'), 'copy_link');
      assert.strictEqual(endCopied.searchParams.get('utm_medium'), 'social_share');
      assert.strictEqual(endCopied.searchParams.get('utm_campaign'), 'open_challenge');
    }
  });

  // ── Double-loss ranking ties & neutral lives placeholder (EN/ES) ──
  await test('Client: rankOpenChallengeEntries ties double losses regardless of lives or solveTimeSec and renders neutral lives cell', () => {
    for (const cfg of [
      { lang: 'en', url: 'https://playmaker.best/games/club_connect_p142.html', missed: 'Missed' },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/club_connect_p142.html',
        missed: 'Fallado',
      },
    ]) {
      const env = createClientEnv({ url: cfg.url, lang: cfg.lang });
      const ccEntries = [
        {
          participantId: 'p_giveup',
          playerName: 'Quitter',
          score: 1,
          maxScore: 5,
          lives: 3,
          outcome: 'loss',
          solveTimeSec: 10,
          submittedAt: '2026-12-27T10:00:00Z',
        },
        {
          participantId: 'p_tried',
          playerName: 'Fighter',
          score: 5,
          maxScore: 5,
          lives: 0,
          outcome: 'loss',
          solveTimeSec: 120,
          submittedAt: '2026-12-27T10:02:00Z',
        },
        {
          participantId: 'p_winner',
          playerName: 'Champ',
          score: 3,
          maxScore: 5,
          lives: 2,
          outcome: 'win',
          solveTimeSec: 45,
          submittedAt: '2026-12-27T10:03:00Z',
        },
      ];
      const rankedCc = env.FootyUI.rankOpenChallengeEntries(ccEntries, 'club_connect');
      assert.strictEqual(rankedCc[0].playerName, 'Champ');
      assert.strictEqual(rankedCc[0].rank, 1);
      assert.strictEqual(rankedCc[1].rank, 2, `${cfg.lang}: first loss should rank #2`);
      assert.strictEqual(
        rankedCc[2].rank,
        2,
        `${cfg.lang}: second loss must tie #2 regardless of lives or solveTimeSec`
      );

      // Standard game equal-score double losses also tie regardless of lives/solveTimeSec
      const stdEntries = [
        {
          participantId: 'p_a',
          playerName: 'GiveUp',
          score: 0,
          maxScore: 10,
          lives: 5,
          outcome: 'loss',
          solveTimeSec: 5,
          submittedAt: '2026-12-27T10:00:00Z',
        },
        {
          participantId: 'p_b',
          playerName: 'OutOfLives',
          score: 0,
          maxScore: 10,
          lives: 0,
          outcome: 'loss',
          solveTimeSec: 90,
          submittedAt: '2026-12-27T10:01:00Z',
        },
      ];
      const rankedStd = env.FootyUI.rankOpenChallengeEntries(stdEntries, 'top_transfers');
      assert.strictEqual(rankedStd[0].rank, 1);
      assert.strictEqual(
        rankedStd[1].rank,
        1,
        `${cfg.lang}: standard game equal-score double losses must tie at rank 1`
      );

      // Open Challenge leaderboard HTML omits hearts on loss rows and renders '—'
      env.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: {
          id: 'ocloss1234',
          gameId: 'club_connect',
          puzzleNum: 142,
          leagueSlug: '',
          creatorName: 'Champ',
          lang: cfg.lang,
          maxScore: 5,
          entries: ccEntries,
        },
        skipAutoRetry: true,
      });
      const card = env.document.getElementById('fa-oc-card');
      assert.ok(card, `${cfg.lang}: OC modal card must render`);
      assert.ok(
        card.innerHTML.includes(cfg.missed),
        `${cfg.lang}: OC table shows localized Missed`
      );
      assert.ok(
        card.innerHTML.includes('❤️ 2'),
        `${cfg.lang}: winning row must still display remaining lives`
      );
      assert.ok(
        !card.innerHTML.includes('❤️ 3') && !card.innerHTML.includes('❤️ 0'),
        `${cfg.lang}: loss rows must not display remaining lives hearts`
      );
      assert.ok(
        card.innerHTML.includes('<td class="fa-oc-cell-lives">—</td>'),
        `${cfg.lang}: loss rows must render neutral '—' in lives column`
      );
    }
  });

  await test('Client: modal skips auto-submit on terminal_error and pending_sync across reopen and reload', async () => {
    const room = {
      id: 'oc_guard01',
      createdAt: new Date().toISOString(),
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorName: 'HostOne',
      creatorParticipantId: 'p_host',
      lang: 'en',
      entries: [],
    };
    const terminalCodes = ['not_found', 'scope_mismatch', 'participant_limit', 'invalid_payload'];
    for (const code of terminalCodes) {
      let submitCalls = 0;
      const events = [];
      const env = createClientEnv({
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        localStore: {
          playmaker_cookie_consent: 'granted',
          fa_oc_participant_id: 'p_guard_u1',
          fa_open_challenges_v1: JSON.stringify({ [room.id]: room }),
          [`fa_oc_joined_${room.id}`]: JSON.stringify({
            participantId: 'p_guard_u1',
            playerName: 'Sam',
            submitted: false,
            syncStatus: 'terminal_error',
            syncErrorCode: code,
            pendingEntry: null,
            joinedAt: new Date().toISOString(),
          }),
        },
        fetchImpl: (url, opts) => {
          if (opts && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            if (body.type === 'submit_open_challenge_entry') {
              submitCalls += 1;
            } else if (body.type === 'analytics_batch' && Array.isArray(body.events)) {
              events.push(...body.events);
            } else if (body.eventName) {
              events.push(body);
            }
          }
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'success', challenge: room }),
          });
        },
      });
      env.window.sessionStorage.setItem('fa_oc_scope_top_transfers_97', room.id);
      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
      });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: 97,
        won: true,
        score: 8,
        maxScore: 10,
        lives: 3,
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        submitCalls,
        0,
        `terminal_error (${code}) must emit 0 submit_open_challenge_entry calls on modal open/reload`
      );
      assert.strictEqual(
        events.filter((e) => e.eventName === 'open_challenge_sync_failed').length,
        0,
        `terminal_error (${code}) must emit 0 open_challenge_sync_failed events on modal open/reload`
      );
    }

    // Also verify pending_sync skips auto-submit on modal reopen
    let pendingSubmitCalls = 0;
    const pendingEvents = [];
    const pendingEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      localStore: {
        playmaker_cookie_consent: 'granted',
        fa_oc_participant_id: 'p_guard_u2',
        fa_open_challenges_v1: JSON.stringify({ [room.id]: room }),
        [`fa_oc_joined_${room.id}`]: JSON.stringify({
          participantId: 'p_guard_u2',
          playerName: 'Sam',
          submitted: false,
          syncStatus: 'pending_sync',
          syncErrorCode: 'transient',
          retryCount: 0,
          nextRetryAt: Date.now() + 30000,
          pendingSince: Date.now(),
          pendingEntry: {
            participantId: 'p_guard_u2',
            playerName: 'Sam',
            score: 8,
            maxScore: 10,
            lives: 3,
            outcome: 'win',
          },
          joinedAt: new Date().toISOString(),
        }),
      },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.type === 'submit_open_challenge_entry') pendingSubmitCalls += 1;
          else if (body.type === 'analytics_batch' && Array.isArray(body.events)) {
            pendingEvents.push(...body.events);
          } else if (body.eventName) pendingEvents.push(body);
        }
        return Promise.resolve({ ok: false, json: () => Promise.resolve(null) });
      },
    });
    pendingEnv.window.sessionStorage.setItem('fa_oc_scope_top_transfers_97', room.id);
    const pendingModal = new pendingEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      titleId: 'modal-title',
    });
    pendingModal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 8,
      maxScore: 10,
      lives: 3,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(pendingSubmitCalls, 0, 'pending_sync must skip auto-submit on modal reopen');
    assert.strictEqual(
      pendingEvents.filter((e) => e.eventName === 'open_challenge_sync_failed').length,
      0
    );
  });

  await test('Client: sync backoff, 5-retry cap, 24h TTL expiry, legacy fallback, and deduplicated retry telemetry', async () => {
    const room = {
      id: 'oc_back01',
      createdAt: new Date().toISOString(),
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorName: 'HostOne',
      creatorParticipantId: 'p_host',
      lang: 'en',
      entries: [],
    };
    let submitCalls = 0;
    const webhookEvents = [];
    const gtagEvents = [];
    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      localStore: {
        playmaker_cookie_consent: 'granted',
        fa_oc_participant_id: 'p_back_u1',
        fa_open_challenges_v1: JSON.stringify({ [room.id]: room }),
      },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.type === 'submit_open_challenge_entry') {
            submitCalls += 1;
            return Promise.resolve({ ok: false, json: () => Promise.resolve(null) });
          }
          if (body.type === 'analytics_batch' && Array.isArray(body.events)) {
            webhookEvents.push(...body.events);
          } else if (body.eventName) {
            webhookEvents.push(body);
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'success', challenge: room }),
        });
      },
    });
    env.window.gtag = (cmd, name, params) => {
      if (cmd === 'event') gtagEvents.push({ name, params });
    };

    // 1. Initial transient failure -> retryCount: 0, 30s backoff, 1 open_challenge_sync_failed
    const t0 = Date.now();
    const initialRes = await env.FootyUI.submitOpenChallengeEntry(room.id, {
      playerName: 'BackoffPlayer',
      score: 7,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
    });
    assert.strictEqual(initialRes.status, 'pending_sync');
    assert.strictEqual(initialRes.retryCount, 0);
    assert.ok(initialRes.nextRetryAt >= t0 + 29000, 'Initial failure must schedule >=30s backoff');
    assert.strictEqual(
      webhookEvents.filter((e) => e.eventName === 'open_challenge_sync_failed').length,
      1
    );

    // 2. Auto-retry during cooldown is skipped (0 network calls, 0 events)
    webhookEvents.length = 0;
    gtagEvents.length = 0;
    const callsBeforeSkip = submitCalls;
    const stateCooling = env.FootyUI.getOpenChallengeSyncState(room.id);
    assert.strictEqual(stateCooling.status, 'pending_sync');
    assert.strictEqual(stateCooling.canAutoRetry, false);
    assert.strictEqual(stateCooling.canManualRetry, true);
    const skippedRes = await env.FootyUI.retryPendingOpenChallengeSync(room.id, {
      method: 'auto_retry',
      shareSurface: 'header_btn',
    });
    assert.strictEqual(skippedRes, null, 'Auto-retry must skip while Date.now() < nextRetryAt');
    assert.strictEqual(submitCalls, callsBeforeSkip, 'Skipped auto-retry must make 0 POST calls');

    // 3. Step through 5 failed auto-retries -> verify backoff schedule, deduplicated telemetry, and retry_exhausted
    const expectedDelaysMs = [120000, 600000, 1800000, 3600000];
    for (let attempt = 1; attempt <= 5; attempt++) {
      const rec = JSON.parse(env.window.localStorage.getItem(`fa_oc_joined_${room.id}`));
      rec.nextRetryAt = Date.now() - 1000;
      env.window.localStorage.setItem(`fa_oc_joined_${room.id}`, JSON.stringify(rec));

      webhookEvents.length = 0;
      gtagEvents.length = 0;
      const beforeAttemptMs = Date.now();
      const retryRes = await env.FootyUI.retryPendingOpenChallengeSync(room.id, {
        method: 'auto_retry',
        shareSurface: 'init_scoped',
      });
      assert.strictEqual(
        webhookEvents.filter((e) => e.eventName === 'open_challenge_sync_failed').length,
        0,
        `Attempt ${attempt}: failed retry must emit ZERO open_challenge_sync_failed events`
      );
      const retryEvs = webhookEvents.filter((e) => e.eventName === 'open_challenge_sync_retry');
      assert.strictEqual(
        retryEvs.length,
        1,
        `Attempt ${attempt}: failed retry must emit EXACTLY ONE open_challenge_sync_retry event`
      );
      assert.strictEqual(retryEvs[0].retry_count, attempt);
      const gtagRetry = gtagEvents.find((e) => e.name === 'open_challenge_sync_retry');
      assert.ok(gtagRetry, 'GA4 must receive open_challenge_sync_retry');
      assert.strictEqual(gtagRetry.params.retry_count, attempt);

      if (attempt < 5) {
        assert.strictEqual(retryRes.status, 'pending_sync');
        assert.strictEqual(retryRes.retryCount, attempt);
        assert.ok(
          retryRes.nextRetryAt >= beforeAttemptMs + expectedDelaysMs[attempt - 1] - 1000,
          `Attempt ${attempt}: expected >= ${expectedDelaysMs[attempt - 1]}ms backoff`
        );
      } else {
        assert.strictEqual(retryRes.terminal, true, '5th failed retry must become terminal_error');
        assert.strictEqual(retryRes.errorCode, 'retry_exhausted');
        assert.strictEqual(retryEvs[0].outcome_reason, 'terminal_error');
        assert.strictEqual(retryEvs[0].reason, 'retry_exhausted');
        const finalState = env.FootyUI.getOpenChallengeSyncState(room.id);
        assert.strictEqual(finalState.status, 'terminal_error');
        assert.strictEqual(finalState.errorCode, 'retry_exhausted');
        assert.strictEqual(finalState.canAutoRetry, false);
        assert.strictEqual(finalState.canManualRetry, false);
      }
    }

    // 4. 24-hour TTL expiry transitions legacy record (updatedAt fallback) to sync_expired without POST
    const callsBeforeExpiry = submitCalls;
    env.window.localStorage.setItem(
      `fa_oc_joined_${room.id}`,
      JSON.stringify({
        participantId: 'p_back_u1',
        playerName: 'BackoffPlayer',
        submitted: false,
        syncStatus: 'pending_sync',
        pendingEntry: {
          participantId: 'p_back_u1',
          playerName: 'BackoffPlayer',
          score: 7,
          maxScore: 10,
          lives: 2,
          outcome: 'partial',
        },
        updatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      })
    );
    const expiredRes = await env.FootyUI.retryPendingOpenChallengeSync(room.id, {
      method: 'manual_retry',
      shareSurface: 'oc_dashboard',
    });
    assert.strictEqual(submitCalls, callsBeforeExpiry, 'Expired entry must not issue POST');
    assert.strictEqual(expiredRes.terminal, true);
    assert.strictEqual(expiredRes.errorCode, 'sync_expired');
    const expiredState = env.FootyUI.getOpenChallengeSyncState(room.id);
    assert.strictEqual(expiredState.status, 'terminal_error');
    assert.strictEqual(expiredState.errorCode, 'sync_expired');
  });

  await test('Client: 429 classification on submit/refresh/next-round and parent_challenge_id rematch lineage', async () => {
    const room = {
      id: 'oc_rl0001',
      nextChallengeId: 'oc_rl0002',
      createdAt: new Date().toISOString(),
      gameId: 'top_transfers',
      puzzleNum: 97,
      leagueSlug: '',
      creatorName: 'HostOne',
      creatorParticipantId: 'p_host',
      lang: 'en',
      entries: [
        {
          participantId: 'p_host',
          playerName: 'HostOne',
          score: 8,
          maxScore: 10,
          lives: 2,
          outcome: 'win',
          solveTimeSec: 40,
        },
      ],
    };
    const webhookEvents = [];
    const gtagEvents = [];
    const toasts = [];
    let submitCalls = 0;

    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      localStore: {
        playmaker_cookie_consent: 'granted',
        fa_oc_participant_id: 'p_rl_u1',
        fa_open_challenges_v1: JSON.stringify({ [room.id]: room }),
        [`fa_oc_joined_${room.id}`]: JSON.stringify({
          participantId: 'p_rl_u1',
          playerName: 'RatePlayer',
          submitted: false,
          syncStatus: 'idle',
          joinedAt: new Date().toISOString(),
        }),
      },
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.type === 'submit_open_challenge_entry') {
            submitCalls += 1;
            return Promise.resolve({
              ok: false,
              status: 429,
              json: () =>
                Promise.resolve({
                  status: 'rate_limited',
                  retryAfterSec: 90,
                  message: 'Too many requests',
                }),
            });
          }
          if (body.type === 'create_open_challenge') {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: () =>
                Promise.resolve({
                  status: 'success',
                  challenge: Object.assign({}, room, {
                    id: 'oc_rem002',
                    parentChallengeId: body.parentChallengeId,
                  }),
                }),
            });
          }
          if (body.type === 'analytics_batch' && Array.isArray(body.events)) {
            webhookEvents.push(...body.events);
          } else if (body.eventName) {
            webhookEvents.push(body);
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
        }
        return Promise.resolve({
          ok: false,
          status: 429,
          json: () =>
            Promise.resolve({
              status: 'rate_limited',
              retryAfterSec: 42,
              message: 'Too many requests',
            }),
        });
      },
    });
    env.window.gtag = (cmd, name, params) => {
      if (cmd === 'event') gtagEvents.push({ name, params });
    };
    env.FootyUI.toast = (msg, type) => toasts.push({ msg, type });
    env.window.sessionStorage.setItem('fa_oc_scope_top_transfers_97', room.id);

    // 1. End-game modal submit 429 -> reason: rate_limited, nextRetryAt honors retryAfterSec (90s), rate-limit toast
    const before429 = Date.now();
    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      titleId: 'modal-title',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 9,
      maxScore: 10,
      lives: 3,
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const fail429 = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_sync_failed' && e.reason === 'rate_limited'
    );
    assert.ok(fail429, 'Submit 429 must emit open_challenge_sync_failed with reason: rate_limited');
    assert.strictEqual(fail429.retry_after_sec, 90);
    const gtagFail429 = gtagEvents.find(
      (e) => e.name === 'open_challenge_sync_failed' && e.params.reason === 'rate_limited'
    );
    assert.ok(gtagFail429, 'GA4 must receive retry_after_sec on submit 429');
    assert.strictEqual(gtagFail429.params.retry_after_sec, 90);
    assert.ok(
      toasts.some((t) => t.msg.includes('90s') && t.type === 'error'),
      `Result modal toast must show localized rate-limit copy with 90s, got: ${JSON.stringify(toasts)}`
    );
    const rlState = env.FootyUI.getOpenChallengeSyncState(room.id);
    assert.ok(rlState.nextRetryAt >= before429 + 89000, 'nextRetryAt must honor retryAfterSec=90s');
    assert.strictEqual(
      rlState.canManualRetry,
      false,
      'Manual retry must honor retryAfterSec cooldown'
    );

    // Manual retry while in retryAfterSec cooldown skips network POST
    const callsBeforeManualRl = submitCalls;
    const manualRlRes = await env.FootyUI.retryPendingOpenChallengeSync(room.id, {
      method: 'manual_retry',
      shareSurface: 'oc_dashboard',
    });
    assert.strictEqual(submitCalls, callsBeforeManualRl);
    assert.strictEqual(manualRlRes.errorCode, 'rate_limited');
    assert.strictEqual(manualRlRes.skipped, true);

    // 2. Dashboard Refresh 429 & Next Round 429 -> emit open_challenge_rate_limited
    webhookEvents.length = 0;
    gtagEvents.length = 0;
    env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      challenge: room,
      skipAutoRetry: true,
      shareSurface: 'header_btn',
    });
    await env.document.getElementById('fa-oc-refresh-btn').onclick();
    const refreshRlEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_rate_limited' && e.method === 'refresh'
    );
    assert.ok(refreshRlEv, 'Dashboard Refresh 429 must emit open_challenge_rate_limited');
    assert.strictEqual(refreshRlEv.challenge_id, room.id);
    assert.strictEqual(refreshRlEv.share_surface, 'oc_dashboard_refresh');
    assert.strictEqual(refreshRlEv.retry_after_sec, 42);
    const gtagRefreshRl = gtagEvents.find(
      (e) => e.name === 'open_challenge_rate_limited' && e.params.method === 'refresh'
    );
    assert.ok(gtagRefreshRl, 'GA4 must receive open_challenge_rate_limited for refresh');
    assert.strictEqual(gtagRefreshRl.params.retry_after_sec, 42);

    await env.document.getElementById('fa-oc-next-round-btn').onclick();
    const nextRoundRlEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_rate_limited' && e.method === 'next_round'
    );
    assert.ok(nextRoundRlEv, 'Next Round 429 must emit open_challenge_rate_limited');
    assert.strictEqual(nextRoundRlEv.challenge_id, 'oc_rl0002');
    assert.strictEqual(nextRoundRlEv.share_surface, 'oc_dashboard_next_round');
    assert.strictEqual(nextRoundRlEv.retry_after_sec, 42);

    // 3. Rematch creation includes parent_challenge_id on open_challenge_created (GAS & GA4)
    webhookEvents.length = 0;
    gtagEvents.length = 0;
    const createdRes = await env.FootyUI.createOpenChallenge({
      creatorName: 'HostOne',
      gameId: 'top_transfers',
      puzzleNum: 97,
      entrySource: 'oc_rematch',
      parentChallengeId: 'oc_rl0001',
    });
    assert.strictEqual(createdRes.status, 'success');
    const createdEv = webhookEvents.find((e) => e.eventName === 'open_challenge_created');
    assert.ok(createdEv, 'open_challenge_created must fire on rematch create');
    assert.strictEqual(createdEv.parent_challenge_id, 'oc_rl0001');
    assert.ok(createdEv.extraDetails.includes('parent_challenge_id: oc_rl0001'));
    const gtagCreated = gtagEvents.find((e) => e.name === 'open_challenge_created');
    assert.ok(gtagCreated, 'GA4 must receive parent_challenge_id via EXTRA_EVENT_KEYS');
    assert.strictEqual(gtagCreated.params.parent_challenge_id, 'oc_rl0001');
  });

  await test('GAS: non-participant cannot write Column K on parent challenge and receives rematchLinkStatus=not_participant', () => {
    const gas = createGasSandbox();
    const r1 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex_host',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(r1.status, 'success');
    assert.strictEqual(r1.challenge.nextChallengeId, '');

    // External attacker who never created or joined Round 1 attempts to hijack Column K
    const hijack = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Intruder',
      participantId: 'p_intruder',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
    });
    assert.strictEqual(hijack.status, 'success');
    assert.strictEqual(
      hijack.rematchLinkStatus,
      'not_participant',
      'Unauthorized caller must receive rematchLinkStatus: "not_participant"'
    );
    assert.notStrictEqual(hijack.challenge.id, r1.challenge.id);
    assert.ok(!hijack.rematchCoalesced, 'Unauthorized caller must not coalesce into Round 2');

    // Verify Round 1 Column K remains empty
    gas.cacheStore.delete(`open_challenge_v1_${r1.challenge.id}`);
    const r1AfterHijack = gas.get({ action: 'get_open_challenge', id: r1.challenge.id });
    assert.strictEqual(
      r1AfterHijack.challenge.nextChallengeId,
      '',
      'Non-participant must not be allowed to write Column K on parent challenge'
    );

    // Once a legitimate participant joins Round 1, they CAN link Round 2
    const joinRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: r1.challenge.id,
      playerName: 'Sam',
      participantId: 'p_sam_friend',
      gameId: 'top_transfers',
      puzzleNum: 97,
      score: 8,
      maxScore: 10,
      lives: 3,
      outcome: 'win',
    });
    assert.strictEqual(joinRes.status, 'success');

    const r2ByFriend = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Sam',
      participantId: 'p_sam_friend',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
    });
    assert.strictEqual(r2ByFriend.status, 'success');
    assert.ok(!r2ByFriend.rematchLinkStatus, 'Verified participant must link without warning');

    const r1AfterValidLink = gas.get({ action: 'get_open_challenge', id: r1.challenge.id });
    assert.strictEqual(
      r1AfterValidLink.challenge.nextChallengeId,
      r2ByFriend.challenge.id,
      'Verified participant must be able to link Round 1 -> Round 2'
    );
  });

  await test('GAS: concurrent rematch creations by valid parent participants coalesce into a single Round 2 row and merge matching initialEntry', () => {
    const gas = createGasSandbox();
    const r1 = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex_r1',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(r1.status, 'success');

    // Friends Sam and Taylor join Round 1
    for (const [name, pid] of [
      ['Sam', 'p_sam_r1'],
      ['Taylor', 'p_taylor_r1'],
    ]) {
      const sub = gas.post({
        type: 'submit_open_challenge_entry',
        challengeId: r1.challenge.id,
        playerName: name,
        participantId: pid,
        gameId: 'top_transfers',
        puzzleNum: 97,
        score: 7,
        maxScore: 10,
        lives: 2,
        outcome: 'win',
      });
      assert.strictEqual(sub.status, 'success');
    }

    const challengesSheet = gas.sheets.get('Open_Challenges');
    const entriesSheet = gas.sheets.get('Open_Challenge_Entries');
    const rowsBeforeR2 = challengesSheet._rows.length;

    // Player 1 (Alex) creates Round 2 on player_chain #97 with initialEntry
    const r2First = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex_r1',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
      initialEntry: { score: 6, maxScore: 8, lives: 3, outcome: 'win' },
    });
    assert.strictEqual(r2First.status, 'success');
    assert.ok(!r2First.rematchCoalesced);
    assert.strictEqual(challengesSheet._rows.length, rowsBeforeR2 + 1);

    // Player 2 (Sam) concurrently creates Round 2 on the SAME puzzle with initialEntry
    const r2Second = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Sam',
      participantId: 'p_sam_r1',
      gameId: 'player_chain',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
      initialEntry: { score: 7, maxScore: 8, lives: 4, outcome: 'win' },
    });
    assert.strictEqual(r2Second.status, 'success');
    assert.strictEqual(
      r2Second.rematchCoalesced,
      true,
      'Second valid participant must receive rematchCoalesced: true'
    );
    assert.strictEqual(
      r2Second.challenge.id,
      r2First.challenge.id,
      'Concurrent rematch must coalesce to the first Round 2 challenge ID'
    );
    assert.strictEqual(
      challengesSheet._rows.length,
      rowsBeforeR2 + 1,
      'Coalesced rematch must NOT append a duplicate Round 2 row'
    );
    assert.strictEqual(
      r2Second.challenge.entries.length,
      2,
      'Matching initialEntry must be merged into existing Round 2 entries'
    );
    assert.ok(
      r2Second.challenge.entries.some((e) => e.playerName === 'Sam' && e.score === 7 && e.isMe),
      'Coalesced response must include merged entry for second participant'
    );

    // Player 3 (Taylor) concurrently creates Round 2 on a DIFFERENT game with initialEntry -> coalesces without merging wrong-game score
    const entriesBeforeTaylor = entriesSheet._rows.length;
    const r2Third = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Taylor',
      participantId: 'p_taylor_r1',
      gameId: 'club_connect',
      puzzleNum: 97,
      parentChallengeId: r1.challenge.id,
      initialEntry: { score: 4, maxScore: 5, lives: 3, outcome: 'win' },
    });
    assert.strictEqual(r2Third.status, 'success');
    assert.strictEqual(r2Third.rematchCoalesced, true);
    assert.strictEqual(r2Third.challenge.id, r2First.challenge.id);
    assert.strictEqual(
      challengesSheet._rows.length,
      rowsBeforeR2 + 1,
      'Different-puzzle coalesced rematch must still not append a duplicate Round 2 row'
    );
    assert.strictEqual(
      entriesSheet._rows.length,
      entriesBeforeTaylor,
      'Mismatched-scope initialEntry must NOT be merged into existing Round 2 entries'
    );
    assert.strictEqual(r2Third.challenge.entries.length, 2);
  });

  await test('Client UI: dismissing pre-game rematch modal retains oc_parent for end-game modal, header button, and direct create, then clears on create', async () => {
    const postedBodies = [];
    const env = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?oc_rematch=1&oc_parent=oc_round1keep',
      gameId: 'club_connect',
      puzzleNum: 97,
      lang: 'en',
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          const body = JSON.parse(init.body);
          postedBodies.push(body);
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              challenge: {
                id: 'oc_round2kept',
                gameId: body.gameId,
                puzzleNum: body.puzzleNum,
                leagueSlug: body.leagueSlug || '',
                creatorName: body.creatorName,
                lang: body.lang || 'en',
                nextChallengeId: '',
                isCreator: true,
                entries: [],
              },
            }),
          };
        }
        return { ok: true, json: async () => ({ status: 'not_found' }) };
      },
    });
    env.FootyUI.setChallengeName('Alex');

    // 1. Auto-open pre-game rematch modal, then dismiss it to play first
    await env.FootyUI.initOpenChallenge();
    assert.ok(env.document.getElementById('fa-oc-create-form'));
    env.FootyUI.closeOpenChallengeModal();

    // 2. Simulate end-game modal CTA opening create modal without passing parentChallengeId
    env.FootyUI.openOpenChallengeModal({
      mode: 'create',
      gameId: 'club_connect',
      puzzleNum: 97,
      leagueSlug: '',
      entrySource: 'end_modal',
      initialEntry: { score: 4, maxScore: 5, lives: 3, outcome: 'win' },
    });
    const endModalForm = env.document.getElementById('fa-oc-create-form');
    assert.ok(endModalForm, 'End-game modal create form must open');
    await endModalForm.onsubmit({ preventDefault() {} });
    assert.strictEqual(postedBodies.length, 1);
    assert.strictEqual(
      postedBodies[0].parentChallengeId,
      'oc_round1keep',
      'End-game modal create after dismissing pre-game modal must preserve parentChallengeId'
    );

    // 3. After creation, retained oc_parent for this puzzle scope is cleared
    const challengeApi = await env.FootyUI._loadChallenge();
    await challengeApi.createOpenChallenge({
      creatorName: 'Alex',
      gameId: 'club_connect',
      puzzleNum: 97,
      leagueSlug: '',
    });
    assert.strictEqual(postedBodies.length, 2);
    assert.strictEqual(
      postedBodies[1].parentChallengeId,
      undefined,
      'Retained oc_parent must be cleared after a challenge is created for that puzzle scope'
    );

    // 4. Header trophy button flow on a fresh session with ?oc_rematch=1&oc_parent=oc_round1hdr
    const hdrPosts = [];
    const hdrEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?oc_rematch=1&oc_parent=oc_round1hdr',
      gameId: 'club_connect',
      puzzleNum: 97,
      lang: 'en',
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          const body = JSON.parse(init.body);
          hdrPosts.push(body);
          return {
            ok: true,
            json: async () => ({
              status: 'success',
              challenge: {
                id: 'oc_round2hdr',
                gameId: body.gameId,
                puzzleNum: body.puzzleNum,
                leagueSlug: body.leagueSlug || '',
                creatorName: body.creatorName,
                lang: body.lang || 'en',
                nextChallengeId: '',
                isCreator: true,
                entries: [],
              },
            }),
          };
        }
        return { ok: true, json: async () => ({ status: 'not_found' }) };
      },
    });
    hdrEnv.FootyUI.setChallengeName('Alex');
    await hdrEnv.FootyUI.initOpenChallenge();
    hdrEnv.FootyUI.closeOpenChallengeModal();
    // Header button calls openOpenChallengeModal with shareSurface/entrySource only (no parentChallengeId)
    hdrEnv.FootyUI.openOpenChallengeModal({
      shareSurface: 'header_btn',
      entrySource: 'header_btn',
    });
    const hdrForm = hdrEnv.document.getElementById('fa-oc-create-form');
    await hdrForm.onsubmit({ preventDefault() {} });
    assert.strictEqual(hdrPosts.length, 1);
    assert.strictEqual(
      hdrPosts[0].parentChallengeId,
      'oc_round1hdr',
      'Header button create after dismissing pre-game modal must preserve parentChallengeId'
    );
  });

  await test('Client UI: _renderCreateView handles rematchCoalesced for same-puzzle dashboard and different-puzzle navigation in EN and ES', async () => {
    for (const cfg of [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/club_connect.html?oc_rematch=1&oc_parent=oc_r1coal',
        sameToastFrag: 'Round 2',
        otherToastFrag: 'another puzzle',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/club_connect.html?oc_rematch=1&oc_parent=oc_r1coal',
        sameToastFrag: 'Ronda 2',
        otherToastFrag: 'otro reto',
      },
    ]) {
      // A. Same-puzzle coalesced rematch -> opens dashboard + localized toast
      const sameToasts = [];
      const sameEnv = createClientEnv({
        url: cfg.url,
        gameId: 'club_connect',
        puzzleNum: 97,
        lang: cfg.lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            status: 'success',
            rematchCoalesced: true,
            challenge: {
              id: 'oc_r2shared',
              gameId: 'club_connect',
              puzzleNum: 97,
              leagueSlug: '',
              creatorName: 'Alex',
              lang: cfg.lang,
              nextChallengeId: '',
              isCreator: false,
              entries: [
                {
                  playerName: 'Alex',
                  score: 4,
                  maxScore: 5,
                  lives: 3,
                  outcome: 'win',
                  isHost: true,
                },
                { playerName: 'Sam', score: 5, maxScore: 5, lives: 4, outcome: 'win', isMe: true },
              ],
            },
          }),
        }),
      });
      const sameToastContainer = sameEnv.document.createElement('div');
      sameToastContainer.id = 'fa-toast-container';
      const origSameAppend = sameToastContainer.appendChild.bind(sameToastContainer);
      sameToastContainer.appendChild = (item) => {
        sameToasts.push({ msg: item.textContent, className: item.className });
        return origSameAppend(item);
      };
      sameEnv.document.body.appendChild(sameToastContainer);
      sameEnv.FootyUI.setChallengeName('Sam');
      sameEnv.FootyUI.openOpenChallengeModal({ mode: 'create', parentChallengeId: 'oc_r1coal' });
      await sameEnv.document.getElementById('fa-oc-create-form').onsubmit({ preventDefault() {} });
      assert.ok(
        sameEnv.document.getElementById('fa-oc-refresh-btn'),
        `${cfg.lang}: same-puzzle coalesced rematch must open dashboard view`
      );
      const sameToast = sameToasts[sameToasts.length - 1]?.msg || '';
      assert.ok(
        sameToast.includes(cfg.sameToastFrag),
        `${cfg.lang}: expected same-puzzle coalesced toast containing "${cfg.sameToastFrag}", got "${sameToast}"`
      );

      // B. Different-puzzle coalesced rematch -> shows notice toast and navigates cleanly to Round 2 URL
      const navigated = [];
      const diffToasts = [];
      const diffEnv = createClientEnv({
        url: cfg.url,
        gameId: 'club_connect',
        puzzleNum: 97,
        lang: cfg.lang,
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            status: 'success',
            rematchCoalesced: true,
            challenge: {
              id: 'oc_r2other',
              gameId: 'player_chain',
              puzzleNum: 97,
              leagueSlug: '',
              creatorName: 'Alex',
              lang: cfg.lang,
              nextChallengeId: '',
              isCreator: false,
              entries: [],
            },
          }),
        }),
      });
      const diffToastContainer = diffEnv.document.createElement('div');
      diffToastContainer.id = 'fa-toast-container';
      const origDiffAppend = diffToastContainer.appendChild.bind(diffToastContainer);
      diffToastContainer.appendChild = (item) => {
        diffToasts.push({ msg: item.textContent, className: item.className });
        return origDiffAppend(item);
      };
      diffEnv.document.body.appendChild(diffToastContainer);
      diffEnv.FootyUI.setChallengeName('Sam');
      diffEnv.FootyUI.openOpenChallengeModal({
        mode: 'create',
        parentChallengeId: 'oc_r1coal',
        onNavigate: (url, meta) => navigated.push({ url, meta }),
      });
      await diffEnv.document.getElementById('fa-oc-create-form').onsubmit({ preventDefault() {} });
      assert.strictEqual(
        navigated.length,
        1,
        `${cfg.lang}: different-puzzle coalesced rematch must navigate to existing Round 2 URL`
      );
      assert.ok(
        navigated[0].url.includes('player_chain_p97.html?oc=oc_r2other'),
        `${cfg.lang}: expected player_chain Round 2 URL, got ${navigated[0].url}`
      );
      const diffToast = diffToasts[diffToasts.length - 1]?.msg || '';
      assert.ok(
        diffToast.includes(cfg.otherToastFrag),
        `${cfg.lang}: expected other-puzzle coalesced toast containing "${cfg.otherToastFrag}", got "${diffToast}"`
      );
    }
  });

  // ── Pre-play Open Challenge Column L Max Score pinning & legacy 11-column compatibility ──
  await test('GAS: pre-play Open Challenge persists Column L Max Score, blocks forged maxScore griefing, and supports legacy 11-col rows', () => {
    const gas = createGasSandbox();

    // 1. Pre-play Anyone But challenge with explicit creator maxScore = 18
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_host_1',
      gameId: 'anyone_but',
      puzzleNum: 57,
      maxScore: 18,
      puzzleUrl: 'https://playmaker.best/games/anyone_but_p57.html',
      lang: 'en',
    });
    assert.strictEqual(created.status, 'success');
    assert.strictEqual(created.challenge.maxScore, 18);

    // Verify Column L header and value in Open_Challenges sheet
    const ocSheet = gas.sheets.get('Open_Challenges');
    assert.strictEqual(ocSheet._rows[0][11], 'Max Score', 'Column L header must be Max Score');
    assert.strictEqual(Number(ocSheet._rows[1][11]), 18, 'Column L must persist creator maxScore');

    // Invalid maxScore rejected on create
    const badMaxLow = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_host_bad',
      gameId: 'anyone_but',
      puzzleNum: 57,
      maxScore: 0,
      puzzleUrl: 'https://playmaker.best/games/anyone_but_p57.html',
    });
    assert.strictEqual(badMaxLow.status, 'error');
    const badMaxHigh = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Host',
      participantId: 'p_host_bad',
      gameId: 'anyone_but',
      puzzleNum: 57,
      maxScore: 61,
      puzzleUrl: 'https://playmaker.best/games/anyone_but_p57.html',
    });
    assert.strictEqual(badMaxHigh.status, 'error');

    // 2. Unauthenticated griefer posts { score: 0, maxScore: 1 } first -> server anchors entry.maxScore to 18
    const grieferRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_griefer',
      playerName: 'Troll',
      score: 0,
      maxScore: 1,
      lives: 5,
      outcome: 'loss',
    });
    assert.strictEqual(grieferRes.status, 'success');
    assert.strictEqual(
      grieferRes.entry.maxScore,
      18,
      'Forged low maxScore must be anchored to stored puzzle maxScore (18)'
    );

    // 3. Subsequent friend submits valid higher score (15/18) -> succeeds!
    const friendRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_friend',
      playerName: 'Friend',
      score: 15,
      maxScore: 18,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(
      friendRes.status,
      'success',
      'Valid friend score must succeed after forged low-maxScore submission'
    );
    assert.strictEqual(friendRes.entry.score, 15);
    assert.strictEqual(friendRes.entry.maxScore, 18);

    // 4. Score exceeding creator maxScore (19 > 18) is rejected
    const overRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_cheater',
      playerName: 'Cheater',
      score: 19,
      maxScore: 19,
      lives: 5,
      outcome: 'win',
    });
    assert.strictEqual(
      overRes.status,
      'error',
      'Score exceeding stored challenge maxScore must be rejected'
    );

    // 5. Cold Sheets v4 read preserves Column L maxScore
    gas.cacheStore.delete('open_challenge_v1_' + created.challenge.id);
    const coldRead = gas.get({ action: 'get_open_challenge', id: created.challenge.id });
    assert.strictEqual(coldRead.status, 'success');
    assert.strictEqual(coldRead.challenge.maxScore, 18);

    // 6. Legacy 11-column row without Max Score: unauthenticated first entry cannot pin maxScore
    const legacyId = 'legacy11col1';
    ocSheet._rows.push([
      legacyId,
      new Date().toISOString(),
      'anyone_but',
      58,
      '',
      'LegacyHost',
      'p_legacy_host',
      'https://playmaker.best/games/anyone_but_p58.html',
      'en',
      '',
      '',
    ]);
    const legacyRead = gas.get({ action: 'get_open_challenge', id: legacyId });
    assert.strictEqual(legacyRead.status, 'success');
    assert.strictEqual(legacyRead.challenge.maxScore, null);

    // Non-creator submits { score: 0, maxScore: 1 } first on legacy 11-column row
    const legacyTroll = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: legacyId,
      participantId: 'p_legacy_troll',
      playerName: 'Troll',
      score: 0,
      maxScore: 1,
      lives: 5,
      outcome: 'loss',
    });
    assert.strictEqual(legacyTroll.status, 'success');

    // Legitimate friend submits { score: 16, maxScore: 18 } -> must succeed because troll is not creator!
    const legacyFriend = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: legacyId,
      participantId: 'p_legacy_friend',
      playerName: 'Friend',
      score: 16,
      maxScore: 18,
      lives: 4,
      outcome: 'partial',
    });
    assert.strictEqual(
      legacyFriend.status,
      'success',
      'Legacy 11-col pre-play row must not let non-creator first entry pin maxScore'
    );

    // 7. Legacy 11-column row where creator IS first entry still pins maxScore to creator's maxScore
    const legacyCreatorId = 'legacy11col2';
    ocSheet._rows.push([
      legacyCreatorId,
      new Date().toISOString(),
      'anyone_but',
      59,
      '',
      'LegacyCreator',
      'p_legacy_creator',
      'https://playmaker.best/games/anyone_but_p59.html',
      'en',
      '',
      '',
    ]);
    const creatorEntry = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: legacyCreatorId,
      participantId: 'p_legacy_creator',
      playerName: 'LegacyCreator',
      score: 10,
      maxScore: 14,
      lives: 3,
      outcome: 'partial',
    });
    assert.strictEqual(creatorEntry.status, 'success');
    const overCreatorRes = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: legacyCreatorId,
      participantId: 'p_other_2',
      playerName: 'Other',
      score: 15,
      maxScore: 15,
      lives: 3,
      outcome: 'win',
    });
    assert.strictEqual(
      overCreatorRes.status,
      'error',
      'Legacy 11-col row with creator first entry must pin maxScore to creator entry'
    );

    // 8. Client createOpenChallenge sends active puzzle maxScore (window.PUZZLE_MAX_SCORE & default fallback)
    const sentPayloads = [];
    const clientEnv = createClientEnv({
      url: 'https://playmaker.best/games/anyone_but_p57.html',
      lang: 'en',
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        sentPayloads.push(body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'success',
            challenge: {
              id: 'occlient1234',
              gameId: body.gameId,
              puzzleNum: body.puzzleNum,
              creatorName: body.creatorName,
              maxScore: body.maxScore,
              entries: [],
            },
          }),
        };
      },
    });
    clientEnv.window.PUZZLE_MAX_SCORE = 22;
    return clientEnv.FootyUI.createOpenChallenge({
      creatorName: 'Alex',
      gameId: 'anyone_but',
      puzzleNum: 57,
    }).then((res) => {
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(
        sentPayloads[0].maxScore,
        22,
        'createOpenChallenge must pass active puzzle maxScore from window.PUZZLE_MAX_SCORE'
      );
    });
  });

  await test('Client UI: failed fetchOpenChallenge in nextRoundBtn.onclick re-enables button, shows localized EN/ES toasts, and does not redirect to parent game', async () => {
    for (const cfg of [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers.html',
        notFoundFrag: 'no longer available',
        netFrag: 'Check your connection',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers.html',
        notFoundFrag: 'ya no está disponible',
        netFrag: 'Comprueba tu conexión',
      },
    ]) {
      for (const failureMode of ['not_found', 'network_error']) {
        const navigated = [];
        const errToasts = [];
        const env = createClientEnv({
          url: cfg.url,
          gameId: 'top_transfers',
          puzzleNum: 97,
          lang: cfg.lang,
          fetchImpl: async () => {
            if (failureMode === 'not_found') {
              return { ok: true, json: async () => ({ status: 'not_found' }) };
            }
            throw new Error('Simulated network drop');
          },
        });
        const toastContainer = env.document.createElement('div');
        toastContainer.id = 'fa-toast-container';
        const origAppend = toastContainer.appendChild.bind(toastContainer);
        toastContainer.appendChild = (item) => {
          errToasts.push({ msg: item.textContent, className: item.className });
          return origAppend(item);
        };
        env.document.body.appendChild(toastContainer);
        env.FootyUI.openOpenChallengeModal({
          mode: 'dashboard',
          challenge: {
            id: 'oc_round1err',
            gameId: 'top_transfers',
            puzzleNum: 97,
            leagueSlug: '',
            creatorName: 'Alex',
            lang: cfg.lang,
            nextChallengeId: 'oc_round2err',
            entries: [
              {
                playerName: 'Alex',
                score: 9,
                maxScore: 10,
                lives: 4,
                outcome: 'win',
                isMe: true,
                isHost: true,
              },
            ],
          },
          onNavigate: (url, meta) => navigated.push({ url, meta }),
        });
        const nextBtn = env.document.getElementById('fa-oc-next-round-btn');
        assert.ok(nextBtn, `${cfg.lang}/${failureMode}: #fa-oc-next-round-btn must render`);
        await nextBtn.onclick();
        assert.strictEqual(
          nextBtn.disabled,
          false,
          `${cfg.lang}/${failureMode}: nextRoundBtn must be re-enabled on fetch failure`
        );
        assert.strictEqual(
          navigated.length,
          0,
          `${cfg.lang}/${failureMode}: nextRoundBtn must NOT redirect to parent gameId on fetch failure`
        );
        const toastText = errToasts[errToasts.length - 1]?.msg || '';
        const expectedFrag = failureMode === 'not_found' ? cfg.notFoundFrag : cfg.netFrag;
        assert.ok(
          toastText.includes(expectedFrag),
          `${cfg.lang}/${failureMode}: expected toast containing "${expectedFrag}", got "${toastText}"`
        );
      }
    }
  });

  await test('WCAG 2.2 SC 2.5.3: EN & ES #fa-oc-next-round-btn and #fa-oc-rematch-btn (game + all-done) omit conflicting aria-label overrides', async () => {
    const allGameIds = [
      'top_transfers',
      'transfer_destination',
      'top_scorers',
      'club_connect',
      'player_chain',
      'played_with',
      'teammates',
      'anyone_but',
      'passport_fc',
      'linem_up',
      'this_and_that',
      'more_or_less',
      'footy_grid',
      'career_flight',
    ];
    const todayKey = new Date().toISOString().slice(0, 10);
    const allPlayedStore = {};
    for (const gid of allGameIds) {
      allPlayedStore[`footy_v2_${gid}`] = JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: todayKey,
        lastPuzzleNum: 97,
        history: { 97: { won: true, outcome: 'win', score: 10, maxScore: 10, date: todayKey } },
      });
    }

    const locales = [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        nextRoundText: 'Join Next Round',
        rematchPrefix: 'Next Puzzle Rematch:',
        allDoneText: 'All Done! Browse Open Challenges',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers_p97.html',
        nextRoundText: 'Unirme a la Siguiente Ronda',
        rematchPrefix: 'Revancha Siguiente Reto:',
        allDoneText: '¡Todo Completado! Ver Retos Abiertos',
      },
    ];

    for (const cfg of locales) {
      // 1. Linked next round button (#fa-oc-next-round-btn)
      const nextEnv = createClientEnv({
        url: cfg.url,
        lang: cfg.lang,
        gameId: 'top_transfers',
        puzzleNum: 97,
      });
      nextEnv.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: {
          id: 'oc_a11y_r1',
          gameId: 'top_transfers',
          puzzleNum: 97,
          leagueSlug: '',
          creatorName: 'Alex',
          lang: cfg.lang,
          nextChallengeId: 'oc_a11y_r2',
          entries: [
            {
              playerName: 'Alex',
              score: 9,
              maxScore: 10,
              lives: 4,
              outcome: 'win',
              isMe: true,
              isHost: true,
            },
          ],
        },
      });
      const nextBtn = nextEnv.document.getElementById('fa-oc-next-round-btn');
      const nextCard = nextEnv.document.getElementById('fa-oc-card');
      assert.ok(nextBtn, `${cfg.lang}: #fa-oc-next-round-btn must render`);
      assert.strictEqual(
        nextBtn.getAttribute('aria-label'),
        null,
        `${cfg.lang}: #fa-oc-next-round-btn must not set aria-label override`
      );
      assert.strictEqual(nextBtn.getAttribute('data-next-challenge-id'), 'oc_a11y_r2');
      assert.ok(
        nextCard.innerHTML.includes(cfg.nextRoundText) &&
          nextCard.innerHTML.includes('aria-hidden="true"'),
        `${cfg.lang}: #fa-oc-next-round-btn must expose visible text "${cfg.nextRoundText}" and aria-hidden SVG`
      );

      // 2. Rematch game state (#fa-oc-rematch-btn, data-rematch-type="game")
      const gameEnv = createClientEnv({
        url: cfg.url,
        lang: cfg.lang,
        gameId: 'top_transfers',
        puzzleNum: 97,
      });
      gameEnv.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: {
          id: 'oc_a11y_game',
          gameId: 'top_transfers',
          puzzleNum: 97,
          leagueSlug: '',
          creatorName: 'Alex',
          lang: cfg.lang,
          entries: [
            {
              playerName: 'Alex',
              score: 9,
              maxScore: 10,
              lives: 4,
              outcome: 'win',
              isMe: true,
              isHost: true,
            },
          ],
        },
      });
      const rematchGameBtn = gameEnv.document.getElementById('fa-oc-rematch-btn');
      const rematchGameCard = gameEnv.document.getElementById('fa-oc-card');
      assert.ok(rematchGameBtn, `${cfg.lang}: #fa-oc-rematch-btn (game) must render`);
      assert.strictEqual(
        rematchGameBtn.getAttribute('aria-label'),
        null,
        `${cfg.lang}: #fa-oc-rematch-btn (game) must not set aria-label override`
      );
      assert.strictEqual(rematchGameBtn.getAttribute('data-rematch-type'), 'game');
      assert.ok(
        rematchGameBtn.getAttribute('data-rematch-url'),
        `${cfg.lang}: #fa-oc-rematch-btn (game) must preserve data-rematch-url`
      );
      assert.ok(
        rematchGameCard.innerHTML.includes(cfg.rematchPrefix) &&
          rematchGameCard.innerHTML.includes('aria-hidden="true"'),
        `${cfg.lang}: #fa-oc-rematch-btn (game) must expose visible text "${cfg.rematchPrefix}"`
      );

      // 3. Rematch all-done state (#fa-oc-rematch-btn, data-rematch-type="lobby")
      const allDoneEnv = createClientEnv({
        url: cfg.url,
        lang: cfg.lang,
        gameId: 'top_transfers',
        puzzleNum: 97,
        localStore: allPlayedStore,
      });
      allDoneEnv.FootyUI.openOpenChallengeModal({
        mode: 'dashboard',
        challenge: {
          id: 'oc_a11y_done',
          gameId: 'top_transfers',
          puzzleNum: 97,
          leagueSlug: '',
          creatorName: 'Alex',
          lang: cfg.lang,
          entries: [
            {
              playerName: 'Alex',
              score: 10,
              maxScore: 10,
              lives: 5,
              outcome: 'win',
              isMe: true,
              isHost: true,
            },
          ],
        },
      });
      const rematchDoneBtn = allDoneEnv.document.getElementById('fa-oc-rematch-btn');
      const rematchDoneCard = allDoneEnv.document.getElementById('fa-oc-card');
      assert.ok(rematchDoneBtn, `${cfg.lang}: #fa-oc-rematch-btn (all-done) must render`);
      assert.strictEqual(
        rematchDoneBtn.getAttribute('aria-label'),
        null,
        `${cfg.lang}: #fa-oc-rematch-btn (all-done) must not set aria-label override`
      );
      assert.strictEqual(rematchDoneBtn.getAttribute('data-rematch-type'), 'lobby');
      assert.ok(
        rematchDoneBtn.getAttribute('data-rematch-url'),
        `${cfg.lang}: #fa-oc-rematch-btn (all-done) must preserve data-rematch-url`
      );
      assert.ok(
        rematchDoneCard.innerHTML.includes(cfg.allDoneText) &&
          rematchDoneCard.innerHTML.includes('aria-hidden="true"'),
        `${cfg.lang}: #fa-oc-rematch-btn (all-done) must expose visible text "${cfg.allDoneText}"`
      );
    }
  });

  await test('GAS: blank column J headers, expired header cache with warm init cache, dynamic v4 range beyond col L, and cache TTL sync', () => {
    const blankColJHeaders = [
      'Challenge ID',
      'Created At',
      'Game ID',
      'Puzzle Number',
      'League Slug',
      'Creator Name',
      'Creator Participant ID',
      'Puzzle URL',
      'Lang',
      '',
      'Match ID',
      'Next Challenge ID',
      'Max Score',
      'Series ID',
      'Parent Challenge ID',
    ];
    const entryHeaders = [
      'Challenge ID',
      'Participant ID',
      'Player Name',
      'Score',
      'Max Score',
      'Lives',
      'Attempts',
      'Outcome',
      'Solve Time Sec',
      'Rarity Score',
      'Submitted At',
    ];

    const gas = createGasSandbox({ enableSheetsV4: true, enableTextFinder: true });
    const doc = gas.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const cSheet = doc.insertSheet('Open_Challenges');
    const eSheet = doc.insertSheet('Open_Challenge_Entries');
    cSheet._rows.push(blankColJHeaders.slice());
    cSheet._rows.push([
      'oc_parent01',
      '2026-12-23T00:00:00Z',
      'top_transfers',
      97,
      '',
      'Alice',
      'p_alice_01',
      'https://playmaker.best/games/top_transfers_p97.html',
      'en',
      '',
      'match_abc_01',
      '',
      10,
    ]);
    eSheet._rows.push(entryHeaders.slice());
    eSheet._rows.push([
      'oc_parent01',
      'p_alice_01',
      'Alice',
      9,
      10,
      4,
      '',
      'partial',
      45,
      '',
      '2026-12-23T00:01:00Z',
    ]);
    gas.scriptProps.set('SHEET_SPREADSHEET_ID', 'sheet_test_123');

    // 1) Warm init cache WITHOUT headers cache must NOT fall back to defaultHeaders
    gas.cacheStore.set('sheet_init_v1_open_challenges', 'true');
    gas.cacheStore.set('sheet_init_v1_open_challenge_entries', 'true');
    gas.resetMetrics();

    const created = gas.post({
      type: 'create_open_challenge',
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      gameId: 'top_transfers',
      puzzleNum: 97,
      creatorName: 'Alice',
      participantId: 'p_alice_01',
      lang: 'en',
      matchId: 'match_rematch_02',
      parentChallengeId: 'oc_parent01',
      maxScore: 8,
    });
    assert.strictEqual(created.status, 'success');
    assert.ok(!created.rematchLinkStatus, 'Verified participant must link without warning');
    assert.ok(
      gas.metrics.spreadsheetOpens >= 1,
      'Expired header cache with warm init cache must fall back to SpreadsheetApp instead of defaultHeaders'
    );

    // Verify new row preserved blank col J and placed Match ID (K), Next Challenge ID (L), Max Score (M)
    const newRow = cSheet._rows[2];
    assert.strictEqual(newRow[9], '', 'Blank column J must stay empty');
    assert.strictEqual(newRow[10], 'match_rematch_02', 'Match ID must land in column K');
    assert.strictEqual(newRow[11], '', 'Next Challenge ID must land in column L');
    assert.strictEqual(newRow[12], 8, 'Max Score must land in column M');

    // Verify parent row preserved Match ID in column K and wrote Next Challenge ID in column L
    assert.strictEqual(cSheet._rows[1][9], '', 'Parent blank column J must stay empty');
    assert.strictEqual(cSheet._rows[1][10], 'match_abc_01', 'Parent Match ID in col K untouched');
    assert.strictEqual(
      cSheet._rows[1][11],
      created.challenge.id,
      'Parent Next Challenge ID must be written to column L'
    );

    // 2) Now Open_Challenges header cache is populated by step 1's SpreadsheetApp fallback;
    // warm Open_Challenge_Entries header cache too and verify v4 read fetches A3:M3 and refreshes TTLs
    assert.deepStrictEqual(
      JSON.parse(gas.cacheStore.get('sheet_headers_v1_open_challenges')),
      blankColJHeaders,
      'SpreadsheetApp fallback must cache the real live Row 1 headers including blank col J'
    );
    gas.cacheStore.set('sheet_headers_v1_open_challenge_entries', JSON.stringify(entryHeaders));
    gas.cacheStore.delete('open_challenge_v1_' + created.challenge.id);
    gas.cacheTtls.delete('sheet_headers_v1_open_challenges');
    gas.cacheTtls.delete('sheet_headers_v1_open_challenge_entries');
    gas.resetMetrics();

    const fetched = gas.get({
      action: 'get_open_challenge',
      id: created.challenge.id,
      participantId: 'p_alice_01',
    });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(gas.metrics.spreadsheetOpens, 0, 'Warm headers + init cache must use v4');
    assert.strictEqual(fetched.challenge.matchId, 'match_rematch_02');
    assert.strictEqual(fetched.challenge.maxScore, 8, 'Dynamic v4 range must read col M Max Score');
    const fetchedDataRanges = gas.metrics.sheetsBatchGetRanges[1] || [];
    assert.ok(
      fetchedDataRanges.some((r) => r === 'Open_Challenges!A3:O3'),
      `Expected dynamic v4 range Open_Challenges!A3:O3, got ${JSON.stringify(fetchedDataRanges)}`
    );
    assert.strictEqual(
      gas.cacheTtls.get('sheet_headers_v1_open_challenges'),
      21600,
      'Active v4 read must refresh sheet_headers_v1_open_challenges TTL alongside init cache'
    );
    assert.strictEqual(
      gas.cacheTtls.get('sheet_headers_v1_open_challenge_entries'),
      21600,
      'Active v4 read must refresh sheet_headers_v1_open_challenge_entries TTL alongside init cache'
    );
  });

  await test('GAS: unmigrated blank-col-J sheet without Max Score parses maxScore as null (not col L) and repairOpenChallengesBlankHeaderColumn_ safely repairs or aborts', () => {
    const unmigratedHeaders = [
      'Challenge ID',
      'Created At',
      'Game ID',
      'Puzzle Number',
      'League Slug',
      'Creator Name',
      'Creator Participant ID',
      'Puzzle URL',
      'Lang',
      '',
      'Match ID',
      'Next Challenge ID',
    ];
    const gas = createGasSandbox({ enableSheetsV4: false, enableTextFinder: false });
    const headerMap = gas.sandbox.buildHeaderIndexMap_(unmigratedHeaders);
    const parsed = gas.sandbox.parseOpenChallengeMetaRow_(
      [
        'oc_unmig01',
        '2026-12-23T00:00:00Z',
        'top_transfers',
        97,
        '',
        'Alice',
        'p_alice_01',
        'https://playmaker.best/games/top_transfers_p97.html',
        'en',
        '',
        'match_u1',
        'oc_next0001',
      ],
      'oc_unmig01',
      headerMap
    );
    assert.ok(parsed);
    assert.strictEqual(parsed.matchId, 'match_u1');
    assert.strictEqual(parsed.nextChallengeId, 'oc_next0001');
    assert.strictEqual(
      parsed.maxScore,
      null,
      'Missing max score header must return null instead of reading column L'
    );

    const parsedNumericColL = gas.sandbox.parseOpenChallengeMetaRow_(
      [
        'oc_unmig02',
        '2026-12-23T00:00:00Z',
        'top_transfers',
        97,
        '',
        'Alice',
        'p_alice_01',
        'https://playmaker.best/games/top_transfers_p97.html',
        'en',
        '',
        'match_u2',
        '10', // numeric string in col L must NOT be misread as Max Score
      ],
      'oc_unmig02',
      headerMap
    );
    assert.ok(parsedNumericColL);
    assert.strictEqual(
      parsedNumericColL.maxScore,
      null,
      'Numeric value in column L must not be read as maxScore when max score header is absent'
    );

    // 1) Repair aborts when blank column J contains non-empty shifted data
    const doc = gas.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const cSheet = doc.insertSheet('Open_Challenges');
    cSheet._rows.push(unmigratedHeaders.slice());
    cSheet._rows.push([
      'oc_shift01',
      '2026-12-23T00:00:00Z',
      'top_transfers',
      97,
      '',
      'Bob',
      'p_bob_01',
      'https://playmaker.best/games/top_transfers_p97.html',
      'en',
      'shifted_match_id',
      'oc_next01',
      '10',
    ]);

    const abortRes = gas.sandbox.repairOpenChallengesBlankHeaderColumn_();
    assert.strictEqual(abortRes.status, 'aborted');
    assert.strictEqual(abortRes.deleted, false);
    assert.strictEqual(abortRes.affectedRows.length, 1);
    assert.strictEqual(abortRes.affectedRows[0].row, 2);
    assert.strictEqual(abortRes.affectedRows[0].value, 'shifted_match_id');
    assert.strictEqual(cSheet._rows[0][9], '', 'Blank column J must not be deleted on abort');
    assert.ok(
      gas.loggerMessages.some((m) => m.includes('shifted_match_id')),
      'Abort must log affected rows via Logger.log'
    );

    // 2) Clear shifted cell, test dryRun, then apply repair and verify idempotency
    cSheet._rows[1][9] = '';
    gas.cacheStore.set('sheet_init_v1_open_challenges', 'true');
    gas.cacheStore.set('sheet_headers_v1_open_challenges', JSON.stringify(unmigratedHeaders));

    const dryRes = gas.sandbox.repairOpenChallengesBlankHeaderColumn_({ dryRun: true });
    assert.strictEqual(dryRes.status, 'dry_run');
    assert.strictEqual(dryRes.deleted, false);
    assert.strictEqual(dryRes.wouldDeleteColumn, 10);
    assert.strictEqual(cSheet._rows[0][9], '', 'dryRun must not delete blank column J');

    const repairRes = gas.sandbox.repairOpenChallengesBlankHeaderColumn_();
    assert.strictEqual(repairRes.status, 'repaired');
    assert.strictEqual(repairRes.deleted, true);
    assert.strictEqual(cSheet._rows[0][9], 'Match ID');
    assert.strictEqual(cSheet._rows[0][10], 'Next Challenge ID');
    assert.strictEqual(cSheet._rows[0][11], 'Max Score');
    assert.strictEqual(
      gas.cacheStore.has('sheet_init_v1_open_challenges'),
      false,
      'Repair must clear init cache'
    );
    assert.strictEqual(
      gas.cacheStore.has('sheet_headers_v1_open_challenges'),
      false,
      'Repair must clear headers cache'
    );

    // Second run is a clean idempotent no-op
    const noopRes = gas.sandbox.repairOpenChallengesBlankHeaderColumn_();
    assert.strictEqual(noopRes.status, 'noop');
    assert.strictEqual(noopRes.deleted, false);
    assert.strictEqual(noopRes.reason, 'column_j_not_blank');
  });

  await test('Client UI: open_challenge_joined tracks pre_game_modal, post_game_claim, and post_game_auto_submit with join_surface, dedupe, retry, creator exclusion, and restricted storage fallback', async () => {
    const gas = createGasSandbox();
    const makeTrackingEnv = ({ url, localStore = {}, sessionStore = {}, fetchExtra = null }) => {
      const webhookEvents = [];
      const gtagEvents = [];
      const env = createClientEnv({
        url,
        localStore: Object.assign({ playmaker_cookie_consent: 'granted' }, localStore),
        sessionStore,
        fetchImpl: (fetchUrl, opts) => {
          if (opts && opts.method === 'POST') {
            const parsed = JSON.parse(opts.body);
            if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              webhookEvents.push(...parsed.events);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (parsed.type === 'event') {
              webhookEvents.push(parsed);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (fetchExtra) {
              const extra = fetchExtra(fetchUrl, opts, parsed);
              if (extra) return extra;
            }
            const res = gas.post(parsed);
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(fetchUrl);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      env.window.gtag = (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      };
      return { env, webhookEvents, gtagEvents };
    };

    // Host creates an open challenge without an initial entry
    const host = makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      localStore: { fa_oc_participant_id: 'p_host_join_01' },
    });
    const created = await host.env.FootyUI.createOpenChallenge({
      creatorName: 'HostCaptain',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    const ocId = created.challenge.id;

    // 1. Creator exclusion: creator finishing puzzle and auto-submitting must NOT emit open_challenge_joined
    const hostModal = new host.env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    hostModal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      host.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      0,
      'Creator must never emit open_challenge_joined on post-game auto-submit'
    );
    assert.strictEqual(
      host.webhookEvents.filter((e) => e.eventName === 'open_challenge_completed').length,
      1,
      'Creator submission must still emit open_challenge_completed'
    );

    // 2. Pre-game modal join + post-game submit deduplication
    const preGame = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_pregame_01' },
    });
    await new Promise((r) => setImmediate(r));
    preGame.env.document.getElementById('fa-oc-join-name-input').value = 'PreGameAlice';
    await preGame.env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    const preJoinWebhook = preGame.webhookEvents.filter(
      (e) => e.eventName === 'open_challenge_joined'
    );
    assert.strictEqual(preJoinWebhook.length, 1, 'pre_game_modal must emit 1 join event');
    assert.strictEqual(preJoinWebhook[0].challenge_id, ocId);
    assert.strictEqual(preJoinWebhook[0].join_surface, 'pre_game_modal');
    assert.ok(
      preJoinWebhook[0].extraDetails.includes('join_surface: pre_game_modal'),
      'extraDetails must include join_surface: pre_game_modal'
    );
    const preJoinGtag = preGame.gtagEvents.filter((e) => e.name === 'open_challenge_joined');
    assert.strictEqual(preJoinGtag.length, 1);
    assert.strictEqual(preJoinGtag[0].params.join_surface, 'pre_game_modal');

    const preJoinedRecord = JSON.parse(
      preGame.env.window.localStorage.getItem('fa_oc_joined_' + ocId)
    );
    assert.strictEqual(
      preJoinedRecord.joinTracked,
      true,
      'fa_oc_joined_<id> must record joinTracked'
    );

    const preModal = new preGame.env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    preModal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 9,
      maxScore: 10,
      lives: 4,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      preGame.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      1,
      'Post-game auto-submit after pre_game_modal join must not emit a duplicate join event'
    );
    assert.strictEqual(
      preGame.webhookEvents.filter((e) => e.eventName === 'open_challenge_completed').length,
      1,
      'Post-game submit must still emit open_challenge_completed'
    );

    // 3. Post-game claim form path (dismissed pre-game modal, no saved name)
    const claim = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_claim_02' },
    });
    await new Promise((r) => setImmediate(r));
    claim.env.FootyUI.closeOpenChallengeModal();
    assert.strictEqual(
      claim.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      0,
      'Dismissing pre-game modal must not emit open_challenge_joined'
    );
    const claimModal = new claim.env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    claimModal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 8,
      maxScore: 10,
      lives: 3,
    });
    await new Promise((r) => setImmediate(r));
    const claimInput = claim.env.document.getElementById('fa-modal-oc-name-input');
    const claimForm = claim.env.document.getElementById('fa-modal-oc-claim-form');
    assert.ok(claimForm, 'Post-game claim form must render for unnamed player');
    claimInput.value = 'ClaimBob';
    claimForm.onsubmit({ preventDefault() {} });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const claimJoinIdx = claim.webhookEvents.findIndex(
      (e) => e.eventName === 'open_challenge_joined'
    );
    const claimCompIdx = claim.webhookEvents.findIndex(
      (e) => e.eventName === 'open_challenge_completed'
    );
    assert.ok(claimJoinIdx >= 0, 'post_game_claim must emit open_challenge_joined');
    assert.ok(
      claimCompIdx > claimJoinIdx,
      'open_challenge_joined must fire before open_challenge_completed'
    );
    assert.strictEqual(claim.webhookEvents[claimJoinIdx].join_surface, 'post_game_claim');
    assert.ok(
      claim.webhookEvents[claimJoinIdx].extraDetails.includes('join_surface: post_game_claim')
    );
    const claimJoinGtag = claim.gtagEvents.find((e) => e.name === 'open_challenge_joined');
    assert.strictEqual(claimJoinGtag?.params?.join_surface, 'post_game_claim');

    // 4. Returning-player post-game auto-submit path (fa_challenge_name saved, pre-game modal dismissed)
    const autoSub = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: {
        fa_oc_participant_id: 'p_autosub_03',
        fa_challenge_name: 'ReturningCarla',
      },
    });
    await new Promise((r) => setImmediate(r));
    autoSub.env.FootyUI.closeOpenChallengeModal();
    assert.strictEqual(
      autoSub.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      0
    );
    const autoModal = new autoSub.env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    autoModal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
    });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const autoJoinIdx = autoSub.webhookEvents.findIndex(
      (e) => e.eventName === 'open_challenge_joined'
    );
    const autoCompIdx = autoSub.webhookEvents.findIndex(
      (e) => e.eventName === 'open_challenge_completed'
    );
    assert.ok(autoJoinIdx >= 0, 'post_game_auto_submit must emit open_challenge_joined');
    assert.ok(
      autoCompIdx > autoJoinIdx,
      'open_challenge_joined must fire before open_challenge_completed'
    );
    assert.strictEqual(autoSub.webhookEvents[autoJoinIdx].join_surface, 'post_game_auto_submit');
    assert.ok(
      autoSub.webhookEvents[autoJoinIdx].extraDetails.includes(
        'join_surface: post_game_auto_submit'
      )
    );

    // 5. Pending-sync retry preserves joinTracked & never emits a second open_challenge_joined
    let failSubmitOnce = true;
    const retryTest = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_retry_04' },
      fetchExtra: (_u, _o, parsed) => {
        if (parsed.type === 'submit_open_challenge_entry' && failSubmitOnce) {
          failSubmitOnce = false;
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'error', message: 'Server busy, please retry' }),
          });
        }
        return null;
      },
    });
    await new Promise((r) => setImmediate(r));
    retryTest.env.document.getElementById('fa-oc-join-name-input').value = 'RetryDan';
    await retryTest.env.document
      .getElementById('fa-oc-join-form')
      .onsubmit({ preventDefault() {} });
    assert.strictEqual(
      retryTest.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      1
    );
    const pendingRes = await retryTest.env.FootyUI.submitOpenChallengeEntry(ocId, {
      playerName: 'RetryDan',
      score: 7,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
    });
    assert.strictEqual(pendingRes.status, 'pending_sync');
    const pendingRecord = JSON.parse(
      retryTest.env.window.localStorage.getItem('fa_oc_joined_' + ocId)
    );
    assert.strictEqual(
      pendingRecord.joinTracked,
      true,
      'pending_sync write must preserve joinTracked: true'
    );
    const syncedRetry = await retryTest.env.FootyUI.retryPendingOpenChallengeSync(ocId, {
      method: 'manual_retry',
    });
    assert.strictEqual(syncedRetry.status, 'success');
    assert.strictEqual(
      retryTest.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      1,
      'retryPendingOpenChallengeSync must not emit a second open_challenge_joined'
    );

    // 6. Server duplicate: true response must not emit open_challenge_joined
    const dupTest = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: {
        fa_oc_participant_id: 'p_claim_02',
        fa_challenge_name: 'ClaimBob',
      },
    });
    await new Promise((r) => setImmediate(r));
    const dupRes = await dupTest.env.FootyUI.submitOpenChallengeEntry(
      ocId,
      {
        playerName: 'ClaimBob',
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'partial',
      },
      { joinSurface: 'post_game_auto_submit' }
    );
    assert.strictEqual(dupRes.status, 'success');
    assert.strictEqual(dupRes.duplicate, true);
    assert.strictEqual(
      dupTest.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      0,
      'duplicate: true submission must not emit open_challenge_joined'
    );

    // 7. Restricted storage mode (localStorage & sessionStorage throw) falls back to in-memory set
    const restricted = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
    });
    await new Promise((r) => setImmediate(r));
    const origLsGet = restricted.env.window.localStorage.getItem;
    restricted.env.window.localStorage.getItem = (k) => {
      if (k === 'playmaker_cookie_consent') return origLsGet(k);
      throw new Error('SecurityError: localStorage blocked');
    };
    restricted.env.window.localStorage.setItem = () => {
      throw new Error('SecurityError: localStorage blocked');
    };
    restricted.env.window.sessionStorage.getItem = () => {
      throw new Error('SecurityError: sessionStorage blocked');
    };
    restricted.env.window.sessionStorage.setItem = () => {
      throw new Error('SecurityError: sessionStorage blocked');
    };

    restricted.env.document.getElementById('fa-oc-join-name-input').value = 'PrivateEve';
    await restricted.env.document
      .getElementById('fa-oc-join-form')
      .onsubmit({ preventDefault() {} });
    const restrictedSubmit = await restricted.env.FootyUI.submitOpenChallengeEntry(
      ocId,
      {
        playerName: 'PrivateEve',
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
      },
      { joinSurface: 'post_game_auto_submit' }
    );
    assert.strictEqual(restrictedSubmit.status, 'success');
    assert.strictEqual(
      restricted.webhookEvents.filter((e) => e.eventName === 'open_challenge_joined').length,
      1,
      'Restricted storage mode must deduplicate via in-memory set and not throw'
    );
    assert.strictEqual(
      restricted.webhookEvents.filter((e) => e.eventName === 'open_challenge_completed').length,
      1
    );
  });

  await test('Open Challenge Series: rematch chain inherits seriesId, computes cumulative W-D-L, caches/invalidates, hides participantId, and supports legacy rows', () => {
    const gas = createGasSandbox();

    // 1. Legacy 12-column row (no Series ID / Parent Challenge ID) loads cleanly without seriesSummary
    const r1 = gas.post({
      type: 'create_open_challenge',
      participantId: 'p_series_a',
      creatorName: 'Alex',
      gameId: 'top_transfers',
      puzzleNum: 10,
      puzzleUrl: 'https://playmaker.best/games/top_transfers.html',
      initialEntry: {
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
        solveTimeSec: 50,
      },
    });
    assert.strictEqual(r1.status, 'success', JSON.stringify(r1));
    assert.strictEqual(r1.challenge.seriesId, undefined, 'Standalone Round 1 has no seriesId yet');
    assert.strictEqual(r1.challenge.parentChallengeId, undefined);
    assert.strictEqual(
      r1.challenge.seriesSummary,
      undefined,
      'Single-round challenge has no seriesSummary'
    );

    // Simulate legacy 12-column row (no Series ID / Parent Challenge ID columns in sheet)
    const ocSheet = gas.sheets.get('Open_Challenges');
    const r1Row = ocSheet._rows.find((row) => row[0] === r1.challenge.id);
    assert.ok(r1Row, 'Round 1 row must exist in Open_Challenges');
    assert.strictEqual(ocSheet._rows[0][12], 'Series ID');
    assert.strictEqual(ocSheet._rows[0][13], 'Parent Challenge ID');
    r1Row.length = 12; // Truncate to legacy 12 columns
    gas.cacheStore.delete('open_challenge_v1_' + r1.challenge.id);
    const legacyGet = gas.get({
      action: 'get_open_challenge',
      id: r1.challenge.id,
      participantId: 'p_series_a',
    });
    assert.strictEqual(legacyGet.status, 'success');
    assert.strictEqual(legacyGet.challenge.seriesId, undefined);
    assert.strictEqual(legacyGet.challenge.seriesSummary, undefined);

    // Opponent submits to Round 1 (Alex 9 vs Mateo 8 -> Alex wins Round 1)
    const r1Sub = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: r1.challenge.id,
      participantId: 'p_series_b',
      playerName: 'Mateo',
      score: 8,
      maxScore: 10,
      lives: 3,
      outcome: 'partial',
      solveTimeSec: 60,
    });
    assert.strictEqual(r1Sub.status, 'success');

    // 2. Rematch (Round 2) linked to legacy Round 1 -> backfills Series ID onto Round 1 and sets Parent Challenge ID on Round 2
    const r2 = gas.post({
      type: 'create_open_challenge',
      participantId: 'p_series_b',
      creatorName: 'Mateo',
      gameId: 'top_scorers',
      puzzleNum: 11,
      puzzleUrl: 'https://playmaker.best/games/top_scorers.html',
      parentChallengeId: r1.challenge.id,
      initialEntry: {
        score: 10,
        maxScore: 10,
        lives: 5,
        outcome: 'win',
        solveTimeSec: 35,
      },
    });
    assert.strictEqual(r2.status, 'success', JSON.stringify(r2));
    const sharedSeriesId = r2.challenge.seriesId;
    assert.ok(sharedSeriesId && sharedSeriesId.startsWith('ocs_'));
    assert.strictEqual(r2.challenge.parentChallengeId, r1.challenge.id);
    const updatedR1Row = ocSheet._rows.find((row) => row[0] === r1.challenge.id);
    assert.strictEqual(
      updatedR1Row[12],
      sharedSeriesId,
      'Legacy parent row must receive backfilled Series ID'
    );

    // Alex submits to Round 2 with lower score (Mateo 10 vs Alex 7 -> Mateo wins Round 2)
    const r2Sub = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: r2.challenge.id,
      participantId: 'p_series_a',
      playerName: 'Alex',
      score: 7,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
      solveTimeSec: 70,
    });
    assert.strictEqual(r2Sub.status, 'success');
    assert.ok(r2Sub.challenge.seriesSummary, 'Round 2 must include seriesSummary');
    assert.strictEqual(r2Sub.challenge.seriesSummary.seriesId, sharedSeriesId);
    assert.strictEqual(r2Sub.challenge.seriesSummary.roundNumber, 2);
    assert.strictEqual(r2Sub.challenge.seriesSummary.totalRounds, 2);
    assert.strictEqual(r2Sub.challenge.seriesSummary.completedRounds, 2);
    const pAlex2 = r2Sub.challenge.seriesSummary.participants.find((p) => p.playerName === 'Alex');
    const pMateo2 = r2Sub.challenge.seriesSummary.participants.find(
      (p) => p.playerName === 'Mateo'
    );
    assert.deepStrictEqual(
      { w: pAlex2.wins, d: pAlex2.draws, l: pAlex2.losses, isMe: pAlex2.isMe },
      { w: 1, d: 0, l: 1, isMe: true }
    );
    assert.deepStrictEqual(
      { w: pMateo2.wins, d: pMateo2.draws, l: pMateo2.losses, isMe: pMateo2.isMe },
      { w: 1, d: 0, l: 1, isMe: false }
    );
    // Privacy: no raw participantId anywhere in seriesSummary
    assert.strictEqual(
      JSON.stringify(r2Sub.challenge.seriesSummary).includes('p_series_'),
      false,
      'seriesSummary must never expose raw participantId'
    );

    // Cache check: series cache key is populated after GET
    const seriesCacheKey = 'open_challenge_series_v1_' + sharedSeriesId;
    assert.ok(
      gas.cacheStore.has(seriesCacheKey),
      'seriesSummary raw data must be cached in CacheService'
    );

    // 3. Round 3 tie + 3rd player (Samira) -> cache invalidated on create and on submit
    const r3 = gas.post({
      type: 'create_open_challenge',
      participantId: 'p_series_a',
      creatorName: 'Alex',
      gameId: 'transfer_destination',
      puzzleNum: 12,
      puzzleUrl: 'https://playmaker.best/games/transfer_destination.html',
      parentChallengeId: r2.challenge.id,
      initialEntry: {
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'partial',
        solveTimeSec: 55,
      },
    });
    assert.strictEqual(r3.status, 'success');
    assert.strictEqual(r3.challenge.seriesId, sharedSeriesId);
    assert.strictEqual(r3.challenge.seriesSummary.roundNumber, 3);
    assert.strictEqual(r3.challenge.seriesSummary.totalRounds, 3);

    // Mateo ties Alex exactly on Round 3; Samira finishes 3rd
    gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: r3.challenge.id,
      participantId: 'p_series_b',
      playerName: 'Mateo',
      score: 8,
      maxScore: 10,
      lives: 3,
      outcome: 'partial',
      solveTimeSec: 55,
    });
    const r3Sub3 = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: r3.challenge.id,
      participantId: 'p_series_c',
      playerName: 'Samira',
      score: 6,
      maxScore: 10,
      lives: 1,
      outcome: 'partial',
      solveTimeSec: 90,
    });
    assert.strictEqual(r3Sub3.status, 'success');
    const sum3 = r3Sub3.challenge.seriesSummary;
    assert.strictEqual(sum3.completedRounds, 3);
    const sAlex = sum3.participants.find((p) => p.playerName === 'Alex');
    const sMateo = sum3.participants.find((p) => p.playerName === 'Mateo');
    const sSamira = sum3.participants.find((p) => p.playerName === 'Samira');
    assert.deepStrictEqual(
      { w: sAlex.wins, d: sAlex.draws, l: sAlex.losses },
      { w: 1, d: 1, l: 1 }
    );
    assert.deepStrictEqual(
      { w: sMateo.wins, d: sMateo.draws, l: sMateo.losses },
      { w: 1, d: 1, l: 1 }
    );
    assert.deepStrictEqual(
      { w: sSamira.wins, d: sSamira.draws, l: sSamira.losses, isMe: sSamira.isMe },
      { w: 0, d: 0, l: 1, isMe: true }
    );
  });

  await test('Client UI: #fa-oc-wa-btn enforces window receiver, clears popup.opener, and falls back to clipboard/manual toast with outcome_reason when blocked', async () => {
    const webhookEvents = [];
    const env = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      localStore: {
        fa_oc_participant_id: 'p_host_wa',
        playmaker_cookie_consent: 'granted',
        fa_cookie_consent_v1: JSON.stringify({
          essential: true,
          analytics: true,
          timestamp: Date.now(),
        }),
      },
      fetchImpl: async (url, opts) => {
        if (opts?.method === 'POST' && opts?.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (parsed?.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              webhookEvents.push(...parsed.events);
            } else if (parsed?.eventName) {
              webhookEvents.push(parsed);
            }
          } catch (_) {}
        }
        return { ok: true, json: async () => ({ status: 'ok' }) };
      },
    });

    const toasts = [];
    const toastContainer = env.document.createElement('div');
    toastContainer.id = 'fa-toast-container';
    const origAppendToast = toastContainer.appendChild.bind(toastContainer);
    toastContainer.appendChild = (item) => {
      toasts.push({ msg: item.textContent, className: item.className });
      return origAppendToast(item);
    };
    env.document.body.appendChild(toastContainer);

    let failClipboard = false;
    env.window.navigator.clipboard = {
      writeText: (txt) => {
        if (failClipboard) return Promise.reject(new Error('NotAllowedError'));
        env.clipboardWrites.push(String(txt));
        return Promise.resolve();
      },
    };
    env.document.execCommand = () => false;

    const challenge = {
      id: 'oc_wa_fallback',
      gameId: 'top_transfers',
      puzzleNum: 99,
      creatorName: 'Host',
      creatorParticipantId: 'p_host_wa',
      entries: [],
    };
    env.FootyUI.openOpenChallengeModal({
      mode: 'dashboard',
      skipAutoRetry: true,
      challenge,
    });

    // 1. Happy path: strict window receiver, no features, opener cleared, whatsapp tracked
    env.document.getElementById('fa-oc-wa-btn').onclick();
    assert.strictEqual(env.openedPopups.length, 1);
    assert.strictEqual(env.openedPopups[0].opener, null);
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === 'oc_wa_fallback' &&
          e.method === 'whatsapp' &&
          e.shareChannel === 'whatsapp'
      ),
      'Happy path must track open_challenge_shared with method=whatsapp'
    );

    // 2. Blocked popup (returns null) -> clipboard copy succeeds, info toast, popup_blocked_clipboard
    webhookEvents.length = 0;
    toasts.length = 0;
    env.clipboardWrites.length = 0;
    env.window.open = function () {
      assert.strictEqual(this, env.vmWindow, 'window.open must be called on window receiver');
      return null;
    };
    env.document.getElementById('fa-oc-wa-btn').onclick();
    assert.strictEqual(
      webhookEvents.length,
      0,
      'Must not track method=whatsapp synchronously when popup is blocked'
    );
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(env.clipboardWrites.length, 1);
    assert.ok(
      env.clipboardWrites[0].includes('oc=oc_wa_fallback') &&
        env.clipboardWrites[0].includes('utm_source=whatsapp'),
      `Blocked fallback must copy full WhatsApp message, got: ${env.clipboardWrites[0]}`
    );
    assert.strictEqual(toasts.length, 1);
    assert.ok(toasts[0].className.includes('fa-toast-info'));
    assert.ok(toasts[0].msg.includes('Pop-up blocked'));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === 'oc_wa_fallback' &&
          e.method === 'popup_blocked_clipboard' &&
          e.shareChannel === 'whatsapp' &&
          e.outcome_reason === 'popup_blocked'
      ),
      'Blocked clipboard fallback must track popup_blocked_clipboard with outcome_reason=popup_blocked'
    );

    // 3. Throwing window.open + clipboard failure -> error toast, popup_blocked_manual_copy
    webhookEvents.length = 0;
    toasts.length = 0;
    failClipboard = true;
    env.window.open = function () {
      throw new Error('Blocked');
    };
    env.document.getElementById('fa-oc-wa-btn').onclick();
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(toasts.length, 1);
    assert.ok(toasts[0].className.includes('fa-toast-error'));
    assert.ok(toasts[0].msg.includes('Pop-up blocked'));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === 'oc_wa_fallback' &&
          e.method === 'popup_blocked_manual_copy' &&
          e.shareChannel === 'whatsapp' &&
          e.outcome_reason === 'popup_blocked'
      ),
      'Blocked manual copy fallback must track popup_blocked_manual_copy with outcome_reason=popup_blocked'
    );
  });

  console.log(`\n✓ All ${passed} Open Challenge tests passed!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
