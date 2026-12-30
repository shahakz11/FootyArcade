'use strict';

/**
 * Unit tests for Daily Community Benchmarks across all 12 modes:
 * 1. GAS backend (google-apps-script.js): runDailyBenchmarkRollup, installDailyBenchmarkRollupTrigger,
 *    and doGet(action=get_daily_benchmarks) with CacheService, sampleCount >= 20 vs < 20,
 *    exclusion of isBackInTime / is_replay / league_id / malformed rows, and zero-PII enforcement.
 * 2. Client benchmark math, 5-minute sessionStorage cache, offline/error silence,
 *    and EN/ES rendering in FootyModal and FootyStats.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games/footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games/footy-ui.js'), 'utf8');
const KIT_CODE = fs.readFileSync(path.join(ROOT, 'games/footy-engine-kit.js'), 'utf8');

const ALL_12_MODES = [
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

// ── 1. GAS Backend Harness ───────────────────────────────────────────────────

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => r.slice());
  let readCount = 0;
  let getDataRangeCalls = 0;
  let cellsRead = 0;
  let clearContentsCalls = 0;
  let styleCalls = 0;
  let failNextSetValues = null;
  const getRangeReadCalls = [];
  const setValuesCalls = [];
  const deleteRowsCalls = [];
  return {
    name,
    getName: () => name,
    getReadCount: () => readCount,
    getDataRangeCalls: () => getDataRangeCalls,
    getRangeReadCalls: () => getRangeReadCalls.slice(),
    getCellsRead: () => cellsRead,
    getClearContentsCalls: () => clearContentsCalls,
    getSetValuesCalls: () => setValuesCalls.slice(),
    getDeleteRowsCalls: () => deleteRowsCalls.slice(),
    getStyleCalls: () => styleCalls,
    setFailNextSetValues: (err) => {
      failNextSetValues = err;
    },
    getRows: () => rows.map((r) => r.slice()),
    appendRawRow(row) {
      rows.push(row.slice());
    },
    setCellValue(row1Based, col0Based, val) {
      if (!rows[row1Based - 1]) rows[row1Based - 1] = [];
      rows[row1Based - 1][col0Based] = val;
    },
    clearContents() {
      clearContentsCalls += 1;
      rows.length = 0;
    },
    deleteRows(rowPosition, howMany) {
      deleteRowsCalls.push({ rowPosition, howMany });
      rows.splice(rowPosition - 1, howMany);
    },
    getDataRange() {
      return {
        getValues() {
          readCount += 1;
          getDataRangeCalls += 1;
          for (let r = 0; r < rows.length; r++) {
            cellsRead += rows[r] ? rows[r].length : 0;
          }
          return rows.map((r) => r.slice());
        },
      };
    },
    getLastRow() {
      return rows.length;
    },
    getLastColumn() {
      let maxCol = 0;
      for (let r = 0; r < rows.length; r++) {
        if (rows[r] && rows[r].length > maxCol) {
          maxCol = rows[r].length;
        }
      }
      return maxCol;
    },
    getRange(startRow, startCol, numRows, numCols) {
      const effectiveRows = numRows === undefined ? 1 : numRows;
      const effectiveCols = numCols === undefined ? 1 : numCols;
      return {
        getValues() {
          readCount += 1;
          getRangeReadCalls.push({
            row: startRow,
            col: startCol,
            numRows: effectiveRows,
            numCols: effectiveCols,
          });
          const out = [];
          for (let r = 0; r < effectiveRows; r++) {
            const srcRow = rows[startRow - 1 + r] || [];
            const rowOut = [];
            for (let c = 0; c < effectiveCols; c++) {
              const val = srcRow[startCol - 1 + c];
              rowOut.push(val !== undefined ? val : '');
            }
            cellsRead += effectiveCols;
            out.push(rowOut);
          }
          return out;
        },
        setValues(vals) {
          setValuesCalls.push({
            row: startRow,
            col: startCol,
            numRows: effectiveRows,
            numCols: effectiveCols,
          });
          if (failNextSetValues) {
            const err = failNextSetValues;
            failNextSetValues = null;
            throw err;
          }
          for (let r = 0; r < effectiveRows; r++) {
            const idx = startRow - 1 + r;
            if (!rows[idx]) rows[idx] = [];
            for (let c = 0; c < effectiveCols; c++) {
              rows[idx][startCol - 1 + c] = vals[r][c];
            }
          }
        },
        setFontWeight() {
          styleCalls += 1;
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      };
    },
  };
}

function a1LettersToColIndex(letters) {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function makeMockSheetsV4(
  eventsRows,
  {
    failBatchGet = false,
    onBatchGet = null,
    getBenchmarksRows = null,
    failBenchmarksBatchGet = false,
    failBenchmarksGet = false,
    enableWrites = false,
  } = {}
) {
  const batchGetCalls = [];
  const getCalls = [];
  const benchBatchGetCalls = [];
  const benchGetCalls = [];
  const batchUpdateCalls = [];
  const appendCalls = [];
  let batchGetCellsRead = 0;
  let benchCellsRead = 0;
  let boundSheets = null;
  let failNextBatchUpdate = null;
  let failNextAppend = null;

  const resolveEventsRows = () => {
    if (boundSheets && boundSheets.has('Events')) {
      return boundSheets.get('Events').getRows();
    }
    return eventsRows;
  };

  const resolveBenchRows = () => {
    if (typeof getBenchmarksRows === 'function') {
      return getBenchmarksRows();
    }
    if (Array.isArray(getBenchmarksRows)) {
      return getBenchmarksRows;
    }
    if (boundSheets && boundSheets.has('Daily_Puzzle_Benchmarks')) {
      return boundSheets.get('Daily_Puzzle_Benchmarks').getRows();
    }
    return null;
  };

  const valuesApi = {
    get: (spreadsheetId, range) => {
      getCalls.push({ spreadsheetId, range });
      if (range === "'Events'!1:1") {
        const liveEv = resolveEventsRows();
        return { range, values: [liveEv[0] ? liveEv[0].slice() : []] };
      }
      if (enableWrites && String(range).startsWith("'Events'!")) {
        const liveEv = resolveEventsRows();
        const cellMatch = String(range).match(/^'Events'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
        if (cellMatch) {
          const sCol = a1LettersToColIndex(cellMatch[1]);
          const sRow = parseInt(cellMatch[2], 10);
          const eCol = a1LettersToColIndex(cellMatch[3]);
          const eRow = parseInt(cellMatch[4], 10);
          const values = [];
          for (let r = sRow - 1; r <= eRow - 1; r++) {
            const src = liveEv[r] || [];
            const rowOut = [];
            for (let c = sCol; c <= eCol; c++) {
              rowOut.push(src[c] !== undefined ? src[c] : '');
            }
            values.push(rowOut);
          }
          return { range, values };
        }
      }
      if (String(range).startsWith("'Daily_Puzzle_Benchmarks'!")) {
        benchGetCalls.push({ spreadsheetId, range });
        if (failBenchmarksGet) {
          throw new Error('Simulated Sheets v4 Values.get error for Daily_Puzzle_Benchmarks');
        }
        const benchRows = resolveBenchRows();
        if (!benchRows) {
          throw new Error("Unable to parse range: 'Daily_Puzzle_Benchmarks'!");
        }
        if (range === "'Daily_Puzzle_Benchmarks'!1:1") {
          const header = benchRows[0] ? benchRows[0].slice() : [];
          benchCellsRead += header.length;
          return { range, values: header.length > 0 ? [header] : [] };
        }
        const rowMatch = String(range).match(
          /^'Daily_Puzzle_Benchmarks'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/
        );
        assert.ok(rowMatch, `Unexpected Daily_Puzzle_Benchmarks get range: ${range}`);
        const startCol = a1LettersToColIndex(rowMatch[1]);
        const startRow = parseInt(rowMatch[2], 10);
        const endCol = a1LettersToColIndex(rowMatch[3]);
        const endRow = parseInt(rowMatch[4], 10);
        const values = [];
        for (let r = startRow - 1; r <= endRow - 1; r++) {
          const src = benchRows[r] || [];
          const slice = [];
          for (let c = startCol; c <= endCol; c++) {
            if (c < src.length) {
              slice.push(src[c]);
            }
          }
          benchCellsRead += slice.length;
          if (slice.length > 0) {
            values.push(slice);
          }
        }
        return { range, values };
      }
      return { range, values: [] };
    },
    batchGet: (spreadsheetId, opts) => {
      batchGetCalls.push({ spreadsheetId, opts });
      const ranges = (opts && opts.ranges) || [];
      const isBenchBatch =
        ranges.length > 0 &&
        ranges.every((r) => String(r).startsWith("'Daily_Puzzle_Benchmarks'!"));
      if (isBenchBatch) {
        benchBatchGetCalls.push({ spreadsheetId, opts });
        if (failBenchmarksBatchGet) {
          throw new Error('Simulated Sheets v4 batchGet error for Daily_Puzzle_Benchmarks');
        }
        const benchRows = resolveBenchRows();
        if (!benchRows) {
          throw new Error("Unable to parse range: 'Daily_Puzzle_Benchmarks'!1:1");
        }
        const valueRanges = ranges.map((range) => {
          if (range === "'Daily_Puzzle_Benchmarks'!1:1") {
            const header = benchRows[0] ? benchRows[0].slice() : [];
            benchCellsRead += header.length;
            return { range, values: header.length > 0 ? [header] : [] };
          }
          if (range === "'Daily_Puzzle_Benchmarks'!A2:B") {
            const keyRows = [];
            for (let r = 1; r < benchRows.length; r++) {
              const row = benchRows[r] || [];
              const pair = [row[0] !== undefined ? row[0] : '', row[1] !== undefined ? row[1] : ''];
              benchCellsRead += 2;
              keyRows.push(pair);
            }
            return { range, values: keyRows };
          }
          const targetedMatch = String(range).match(
            /^'Daily_Puzzle_Benchmarks'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/
          );
          if (targetedMatch) {
            const sCol = a1LettersToColIndex(targetedMatch[1]);
            const sRow = parseInt(targetedMatch[2], 10);
            const eCol = a1LettersToColIndex(targetedMatch[3]);
            const eRow = parseInt(targetedMatch[4], 10);
            const values = [];
            for (let r = sRow - 1; r <= eRow - 1; r++) {
              const src = benchRows[r] || [];
              const rowOut = [];
              for (let c = sCol; c <= eCol; c++) {
                rowOut.push(src[c] !== undefined ? src[c] : '');
              }
              benchCellsRead += rowOut.length;
              values.push(rowOut);
            }
            return { range, values };
          }
          assert.fail(`Unexpected Daily_Puzzle_Benchmarks batchGet range: ${range}`);
        });
        return { spreadsheetId, valueRanges };
      }
      if (failBatchGet) {
        throw new Error('Simulated Sheets v4 batchGet transient error');
      }
      if (typeof onBatchGet === 'function') {
        return onBatchGet(spreadsheetId, opts);
      }
      const liveEv = resolveEventsRows();
      const valueRanges = ranges.map((range) => {
        const match = range.match(/!([A-Z]+)(\d+):[A-Z]+(\d*)$/);
        assert.ok(match, `Unexpected A1 range format: ${range}`);
        const colIdx = a1LettersToColIndex(match[1]);
        const startRow1Based = parseInt(match[2], 10);
        const endRow1Based = match[3] ? parseInt(match[3], 10) : liveEv.length;
        const col = [];
        for (let r = startRow1Based - 1; r < Math.min(endRow1Based, liveEv.length); r++) {
          col.push(liveEv[r][colIdx] !== undefined ? liveEv[r][colIdx] : '');
        }
        batchGetCellsRead += col.length;
        return { range, majorDimension: 'COLUMNS', values: [col] };
      });
      return { spreadsheetId, valueRanges };
    },
  };

  if (enableWrites) {
    valuesApi.batchUpdate = (requestBody, spreadsheetId) => {
      batchUpdateCalls.push({ spreadsheetId, requestBody });
      if (failNextBatchUpdate) {
        const err = failNextBatchUpdate;
        failNextBatchUpdate = null;
        throw err;
      }
      const benchSheet = boundSheets && boundSheets.get('Daily_Puzzle_Benchmarks');
      assert.ok(benchSheet, 'Daily_Puzzle_Benchmarks must exist for batchUpdate');
      const dataList = (requestBody && requestBody.data) || [];
      for (const item of dataList) {
        const m = String(item.range).match(
          /^'Daily_Puzzle_Benchmarks'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/
        );
        assert.ok(m, `Unexpected batchUpdate range: ${item.range}`);
        const startCol = a1LettersToColIndex(m[1]) + 1;
        const startRow = parseInt(m[2], 10);
        const vals = item.values || [];
        if (vals.length > 0) {
          benchSheet.getRange(startRow, startCol, vals.length, vals[0].length).setValues(vals);
        }
      }
      return { spreadsheetId, totalUpdatedRows: dataList.length };
    };
    valuesApi.append = (requestBody, spreadsheetId, range, opts) => {
      appendCalls.push({ spreadsheetId, range, requestBody, opts });
      if (failNextAppend) {
        const err = failNextAppend;
        failNextAppend = null;
        throw err;
      }
      const benchSheet = boundSheets && boundSheets.get('Daily_Puzzle_Benchmarks');
      assert.ok(benchSheet, 'Daily_Puzzle_Benchmarks must exist for append');
      const vals = (requestBody && requestBody.values) || [];
      for (const row of vals) {
        benchSheet.appendRawRow(row);
      }
      return { spreadsheetId, updates: { updatedRows: vals.length } };
    };
  }

  const api = {
    Spreadsheets: {
      Values: valuesApi,
    },
  };
  return {
    api,
    batchGetCalls,
    getCalls,
    benchBatchGetCalls,
    benchGetCalls,
    batchUpdateCalls,
    appendCalls,
    setFailNextBatchUpdate: (err) => {
      failNextBatchUpdate = err;
    },
    setFailNextAppend: (err) => {
      failNextAppend = err;
    },
    bindSheets: (sheetsMap) => {
      boundSheets = sheetsMap;
    },
    getBatchGetCellsRead: () => batchGetCellsRead,
    getBenchCellsRead: () => benchCellsRead,
    resetBenchMetrics: () => {
      benchBatchGetCalls.length = 0;
      benchGetCalls.length = 0;
      benchCellsRead = 0;
    },
  };
}

function createGasHarness(eventsRows = [], opts = {}) {
  const {
    sheetsApi = null,
    enablePutAll = true,
    initialCache = null,
    initialProperties = null,
    initialBenchmarksRows = null,
    spreadsheetId = 'sheet-123',
  } = opts;
  const sheets = new Map();
  if (eventsRows.length > 0) {
    sheets.set('Events', createMockSheet('Events', eventsRows));
  }
  if (Array.isArray(initialBenchmarksRows)) {
    sheets.set(
      'Daily_Puzzle_Benchmarks',
      createMockSheet('Daily_Puzzle_Benchmarks', initialBenchmarksRows)
    );
  }
  const cacheStore = new Map();
  if (initialCache && typeof initialCache === 'object') {
    for (const [k, v] of Object.entries(initialCache)) {
      cacheStore.set(k, { val: String(v), ttl: 300 });
    }
  }
  const propsStore = new Map();
  if (initialProperties && typeof initialProperties === 'object') {
    for (const [k, v] of Object.entries(initialProperties)) {
      propsStore.set(k, String(v));
    }
  }
  const cachePutCalls = [];
  const cachePutAllCalls = [];
  const triggers = [];
  const menuItems = [];
  let spreadsheetAppCalls = 0;
  let documentLockCalls = 0;
  let lockShouldAcquire = true;

  const doc = {
    getId: () => spreadsheetId,
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, []);
      sheets.set(name, sh);
      return sh;
    },
  };

  const scriptCache = {
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k).val : null),
    put: (k, v, ttl) => {
      cachePutCalls.push({ key: k, bytes: Buffer.byteLength(String(v), 'utf8'), ttl });
      cacheStore.set(k, { val: String(v), ttl });
    },
    remove: (k) => cacheStore.delete(k),
    removeAll: (ks) => ks.forEach((k) => cacheStore.delete(k)),
  };
  if (enablePutAll) {
    scriptCache.putAll = (entries, ttl) => {
      const keys = Object.keys(entries);
      cachePutAllCalls.push({ keys, ttl });
      for (const k of keys) {
        cacheStore.set(k, { val: String(entries[k]), ttl });
      }
    };
  }

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: { log() {} },
    Utilities: {
      newBlob: (str) => ({ getBytes: () => Buffer.from(String(str), 'utf8') }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return text;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({ getContent: () => html }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        spreadsheetAppCalls += 1;
        return doc;
      },
      openById: () => {
        spreadsheetAppCalls += 1;
        return doc;
      },
      getUi: () => ({
        createMenu: (title) => {
          const menuObj = {
            title,
            addItem(label, fnName) {
              menuItems.push({ menu: title, label, fnName });
              return menuObj;
            },
            addToUi() {},
          };
          return menuObj;
        },
      }),
    },
    CacheService: {
      getScriptCache: () => scriptCache,
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
        setProperty: (k, v) => {
          propsStore.set(k, String(v));
        },
      }),
    },
    LockService: {
      getDocumentLock: () => ({
        tryLock: () => {
          documentLockCalls += 1;
          return lockShouldAcquire;
        },
        releaseLock: () => {},
      }),
      getScriptLock: () => ({
        tryLock: () => lockShouldAcquire,
        releaseLock: () => {},
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (fnName) => ({
        timeBased: () => ({
          everyMinutes: (mins) => ({
            create: () => {
              triggers.push({
                getHandlerFunction: () => fnName,
                everyMinutes: mins,
              });
            },
          }),
          everyDays: (days) => ({
            atHour: (h) => ({
              create: () => {
                triggers.push({
                  getHandlerFunction: () => fnName,
                  everyDays: days,
                  atHour: h,
                });
              },
            }),
          }),
        }),
      }),
    },
  };
  if (sheetsApi) {
    sandbox.Sheets = sheetsApi;
  }

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return {
    sandbox,
    sheets,
    cacheStore,
    propsStore,
    cachePutCalls,
    cachePutAllCalls,
    triggers,
    menuItems,
    getDocumentLockCalls: () => documentLockCalls,
    setLockShouldAcquire: (val) => {
      lockShouldAcquire = Boolean(val);
    },
    getSpreadsheetAppCalls: () => spreadsheetAppCalls,
    resetSpreadsheetAppCalls: () => {
      spreadsheetAppCalls = 0;
    },
  };
}

// ── 2. Browser Harness for FootyModal & FootyStats ───────────────────────────

function createBrowserHarness({
  pathname = '/games/passport_fc.html',
  lang = 'en',
  online = true,
  fetchImpl = null,
  includeKit = false,
} = {}) {
  const elementsById = new Map();
  const localStore = new Map();
  const sessionStore = new Map();
  const consoleErrors = [];

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: { setProperty() {} },
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      remove() {},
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
        add: (...cls) => cls.forEach((c) => c && classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, f) => {
          if (f === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (f) classes.add(c);
          else classes.delete(c);
        },
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        // Materialize stats-community-benchmark, stats-community-avg-legend, stats-bars-wrap on stats-modal
        if (el.id === 'stats-modal') {
          for (const subId of [
            'stats-community-benchmark',
            'stats-community-avg-legend',
            'stats-bars-wrap',
            'stats-close-btn',
            'stats-share-btn',
          ]) {
            if (el._innerHTML.includes(`id="${subId}"`)) {
              const sub = createEl('div', subId);
              if (subId === 'stats-community-benchmark' || subId === 'stats-community-avg-legend') {
                sub.classList.add('hidden');
              }
              sub.parentNode = el;
              sub.parentElement = el;
              elementsById.set(subId, sub);
            }
          }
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
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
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
        const idx = children.indexOf(refNode);
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener() {},
      focus() {},
      querySelector(sel) {
        if (sel === '.fa-modal-card') return el.children[0] || el;
        if (sel && sel.startsWith('#')) {
          const targetId = sel.slice(1);
          return elementsById.get(targetId) || null;
        }
        return null;
      },
      querySelectorAll: () => [],
      get firstElementChild() {
        return children[0] || null;
      },
      get nextSibling() {
        if (!el.parentNode) return null;
        const idx = el.parentNode.children.indexOf(el);
        return idx >= 0 ? el.parentNode.children[idx + 1] || null : null;
      },
    };
    if (id) el.id = id;
    return el;
  }

  const body = createEl('body', 'body');
  const resultModal = createEl('div', 'result-modal');
  resultModal.classList.add('hidden');
  const modalCard = createEl('div', 'modal-card');
  modalCard.className = 'fa-modal-card';
  const statsBox = createEl('div', 'modal-stats-box');
  const scoreWrap = createEl('div');
  const scoreEl = createEl('span', 'modal-score');
  scoreWrap.appendChild(scoreEl);
  statsBox.appendChild(scoreWrap);
  modalCard.appendChild(createEl('span', 'modal-icon'));
  modalCard.appendChild(createEl('h3', 'modal-title'));
  modalCard.appendChild(createEl('p', 'modal-message'));
  modalCard.appendChild(statsBox);
  modalCard.appendChild(createEl('span', 'modal-streak'));
  resultModal.appendChild(modalCard);
  body.appendChild(resultModal);

  const doc = {
    readyState: 'loading',
    documentElement: {
      lang,
      style: { setProperty() {} },
      setAttribute() {},
      getAttribute: () => null,
    },
    head: createEl('head'),
    body,
    activeElement: null,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (tag) => createEl(tag),
    querySelector: (sel) => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const nav = {
    language: lang === 'es' ? 'es-ES' : 'en-US',
    userAgent: 'node-test',
    onLine: online,
  };

  const mockConsole = {
    log: () => {},
    info: () => {},
    warn: () => {},
    error: (...args) => consoleErrors.push(args.join(' ')),
  };

  const sandbox = {
    console: mockConsole,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    AbortController,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date,
    Math,
    JSON,
    Promise,
    document: doc,
    navigator: nav,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
      get length() {
        return sessionStore.size;
      },
      key: (i) => Array.from(sessionStore.keys())[i] || null,
    },
    location: {
      hostname: 'playmaker.best',
      pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    fetch: fetchImpl || (() => Promise.reject(new Error('network_disabled'))),
    PUZZLE_NUMBER: 101,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  doc.defaultView = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
  vm.runInContext(UI_CODE, sandbox, { filename: 'games/footy-ui.js' });
  if (includeKit) {
    vm.runInContext(KIT_CODE, sandbox, { filename: 'games/footy-engine-kit.js' });
  }

  return { sandbox, elementsById, localStore, sessionStore, consoleErrors, nav };
}

async function runTests() {
  console.log('▶ Running Daily Community Benchmarks Tests...');

  // ── Test 1: GAS rollup across all 12 modes, filtering archive/replay/league/malformed rows ──
  {
    const headers = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
      'Visitor ID',
    ];
    const rows = [headers];

    // Add 25 valid passport_fc plays for puzzle #101 (17 wins, 3 partials, 5 losses)
    for (let i = 0; i < 17; i++) {
      rows.push([
        '2026-12-24T10:00:00Z',
        'game_end',
        'passport_fc',
        101,
        6,
        6,
        true,
        'win',
        50,
        false,
        false,
        '',
        `vis-${i}`,
      ]);
    }
    for (let i = 0; i < 3; i++) {
      rows.push([
        '2026-12-24T10:05:00Z',
        'game_end',
        'passport_fc',
        101,
        4,
        6,
        false,
        'partial',
        90,
        false,
        false,
        '',
        `vis-p-${i}`,
      ]);
    }
    for (let i = 0; i < 5; i++) {
      rows.push([
        '2026-12-24T10:10:00Z',
        'game_end',
        'passport_fc',
        101,
        0,
        6,
        false,
        'loss',
        '',
        false,
        false,
        '',
        `vis-l-${i}`,
      ]);
    }

    // Add excluded rows for passport_fc #101: archive, replay, league, non-game_end, malformed
    rows.push([
      '2026-12-24T10:11:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      true,
      false,
      '',
      'v-bit',
    ]);
    rows.push([
      '2026-12-24T10:12:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      'true',
      false,
      '',
      'v-bit2',
    ]);
    rows.push([
      '2026-12-24T10:13:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      true,
      '',
      'v-rep',
    ]);
    rows.push([
      '2026-12-24T10:14:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      'true',
      '',
      'v-rep2',
    ]);
    rows.push([
      '2026-12-24T10:15:00Z',
      'game_end',
      'passport_fc',
      101,
      6,
      6,
      true,
      'win',
      40,
      false,
      false,
      'premier_league',
      'v-lg',
    ]);
    rows.push([
      '2026-12-24T10:16:00Z',
      'guess',
      'passport_fc',
      101,
      1,
      6,
      false,
      '',
      10,
      false,
      false,
      '',
      'v-g',
    ]);
    rows.push([
      '2026-12-24T10:17:00Z',
      'game_end',
      'unknown_mode',
      101,
      5,
      5,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad1',
    ]);
    rows.push([
      '2026-12-24T10:18:00Z',
      'game_end',
      'passport_fc',
      'not-a-num',
      6,
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad2',
    ]);
    rows.push([
      '2026-12-24T10:19:00Z',
      'game_end',
      'passport_fc',
      101,
      'bad',
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad3',
    ]);
    rows.push([
      '2026-12-24T10:20:00Z',
      'game_end',
      'passport_fc',
      101,
      99,
      6,
      true,
      'win',
      30,
      false,
      false,
      '',
      'v-bad4',
    ]);

    // Add 1 valid row for each of the other 11 modes (testing all 12 modes, low-sample < 20)
    for (const mode of ALL_12_MODES) {
      if (mode === 'passport_fc') continue;
      rows.push([
        '2026-12-24T10:30:00Z',
        'game_end',
        mode,
        12,
        3,
        '',
        true,
        'win',
        45,
        false,
        false,
        '',
        `v-${mode}`,
      ]);
    }

    const { sandbox, sheets, cacheStore } = createGasHarness(rows);
    const rollupRes = sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(rollupRes.puzzleCount, 12, 'Should aggregate all 12 daily modes');
    assert.strictEqual(rollupRes.skippedRows, 4, 'Should skip the 4 malformed rows cleanly');

    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');
    assert.ok(benchSheet, 'Daily_Puzzle_Benchmarks sheet should be created');
    assert.strictEqual(benchSheet.getRows().length, 13, 'Header + 12 mode rows');

    // Verify passport_fc #101 via doGet (warm cache hit)
    const readsBefore = benchSheet.getReadCount();
    const res1 = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(res1.status, 'success');
    assert.strictEqual(res1.ready, true);
    assert.strictEqual(res1.sampleCount, 25);
    assert.strictEqual(res1.winCount, 17);
    assert.strictEqual(res1.partialCount, 3);
    assert.strictEqual(res1.lossCount, 5);
    assert.strictEqual(res1.winRate, 68);
    assert.strictEqual(res1.avgScore, 4.6); // (17*6 + 3*4 + 5*0)/25 = 114/25 = 4.56 -> 4.6
    assert.strictEqual(res1.maxScore, 6);
    assert.strictEqual(res1.avgSolveTimeSec, 56); // (17*50 + 3*90)/20 = 1120/20 = 56
    assert.deepStrictEqual(JSON.parse(JSON.stringify(res1.scoreHistogram)), {
      0: 5,
      4: 3,
      6: 17,
    });
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBefore,
      'Warm CacheService hit must not read Daily_Puzzle_Benchmarks sheet'
    );

    // Zero PII check
    for (const forbidden of ['visitorId', 'sessionId', 'email', 'ip', 'vis-0']) {
      assert.ok(
        !JSON.stringify(res1).includes(forbidden),
        `Benchmark response must not expose PII (${forbidden})`
      );
    }

    // Verify CACHE_MAX_BYTES compliance
    for (const [k, entry] of cacheStore.entries()) {
      if (k.startsWith('daily_benchmark_v1_')) {
        assert.ok(
          Buffer.byteLength(entry.val, 'utf8') < 95 * 1024,
          `Cache entry ${k} must stay below CACHE_MAX_BYTES`
        );
      }
    }

    // Verify cache miss falls back to targeted Daily_Puzzle_Benchmarks getRange reads (0 getDataRange)
    cacheStore.clear();
    const rangeReadsBeforeMiss = benchSheet.getRangeReadCalls().length;
    const resMiss = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(resMiss.ready, true);
    assert.strictEqual(resMiss.sampleCount, 25);
    assert.strictEqual(
      benchSheet.getDataRangeCalls(),
      0,
      'Cache miss fallback must not call Daily_Puzzle_Benchmarks.getDataRange()'
    );
    assert.strictEqual(
      benchSheet.getRangeReadCalls().length - rangeReadsBeforeMiss,
      3,
      'Targeted getRange fallback should read header row, A2:B keys, and 1 matched row'
    );
    assert.strictEqual(
      cacheStore.get('daily_benchmark_v1_passport_fc_101').ttl,
      1200,
      'Cache miss backfill must use 1200-second (20-min) TTL'
    );

    // Verify low-sample mode (< 20 plays) returns ready: false
    const resLow = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'club_connect', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.strictEqual(resLow.status, 'success');
    assert.strictEqual(resLow.ready, false);
    assert.strictEqual(resLow.sampleCount, 1);
    assert.strictEqual(resLow.minSample, 20);

    // Verify invalid params return error
    const resBadGame = JSON.parse(
      sandbox
        .doGet({ parameter: { action: 'get_daily_benchmarks', gameId: 'nope', puzzleNum: '1' } })
        .getContent()
    );
    assert.strictEqual(resBadGame.status, 'error');
    const resBadPuzzle = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '0' },
        })
        .getContent()
    );
    assert.strictEqual(resBadPuzzle.status, 'error');

    // Verify 15-minute trigger installation is idempotent
    const trig1 = sandbox.installDailyBenchmarkRollupTrigger();
    const trig2 = sandbox.installDailyBenchmarkRollupTrigger();
    assert.strictEqual(trig1.installed, true);
    assert.strictEqual(trig2.installed, false);
    assert.strictEqual(trig2.reason, 'already_exists');
  }
  console.log(
    '✓ 1. GAS rollup, 15-min trigger, CacheService, low-sample, validation, and zero-PII passed'
  );

  // ── Test 1b: GAS puzzleNum upper bound, rate limiting, and fail-closed hardening ──
  {
    const { sandbox, sheets, cacheStore } = createGasHarness([
      [
        'Timestamp',
        'Event',
        'Game ID',
        'Puzzle Number',
        'Score',
        'Max Score',
        'Won',
        'Outcome',
        'Solve Time Sec',
        'Back In Time',
        'Is Replay',
        'League ID',
        'Visitor ID',
      ],
      [
        '2026-12-24T10:00:00Z',
        'game_end',
        'teammates',
        42,
        8,
        10,
        true,
        'win',
        55,
        false,
        false,
        '',
        'vis-1',
      ],
    ]);
    sandbox.runDailyBenchmarkRollup();
    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');
    assert.ok(benchSheet);

    // 1. Out-of-range puzzleNum (> 100000) and malformed strings rejected with 0 sheet reads & 0 cache writes
    cacheStore.clear();
    const readsBeforeBad = benchSheet.getReadCount();
    const invalidNums = ['100001', '999900', '-5', '101abc', '1.5', ''];
    for (const badNum of invalidNums) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: badNum,
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error', `Expected error for puzzleNum=${badNum}`);
      assert.strictEqual(res.message, 'Invalid puzzleNum');
    }
    for (let i = 0; i < 70; i++) {
      const res = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: String(999900 + i),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error');
      assert.strictEqual(res.message, 'Invalid puzzleNum');
    }
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeBad,
      'Out-of-range puzzleNum requests must perform zero sheet reads'
    );
    assert.strictEqual(
      cacheStore.size,
      0,
      'Out-of-range puzzleNum requests must perform zero cache writes'
    );

    // 2. Boundary puzzleNum === 100000 is accepted
    const resBoundary = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'teammates',
            puzzleNum: '100000',
            participantId: 'p_boundary',
          },
        })
        .getContent()
    );
    assert.strictEqual(resBoundary.status, 'success');
    assert.strictEqual(resBoundary.puzzleNum, 100000);

    // 3. Burst of valid cache-miss requests exceeding per-minute cap (60/min) is rate-limited
    const origDateNow = Date.now;
    const fixedRateLimitNowMs = 1798387210000; // Fixed mid-minute timestamp to avoid minute-boundary flake
    Date.now = () => fixedRateLimitNowMs;
    try {
      const readsBeforeBurst = benchSheet.getReadCount();
      let rateLimitedCount = 0;
      for (let i = 1; i <= 70; i++) {
        const res = JSON.parse(
          sandbox
            .doGet({
              parameter: {
                action: 'get_daily_benchmarks',
                gameId: 'teammates',
                puzzleNum: String(1000 + i),
                participantId: 'p_burst_bench',
              },
            })
            .getContent()
        );
        if (i <= 60) {
          assert.strictEqual(res.status, 'success', `Request ${i} should succeed within cap`);
        } else {
          assert.strictEqual(res.status, 'rate_limited', `Request ${i} should be rate_limited`);
          assert.strictEqual(res.scope, 'participant');
          assert.ok(res.retryAfterSec >= 1);
          rateLimitedCount += 1;
        }
      }
      assert.strictEqual(rateLimitedCount, 10);
      assert.strictEqual(
        benchSheet.getDataRangeCalls(),
        0,
        'Targeted fallback must not call getDataRange() during cache-miss burst'
      );
      assert.strictEqual(
        benchSheet.getReadCount() - readsBeforeBurst,
        60 * 2,
        'Rate limiter must stop Daily_Puzzle_Benchmarks sheet reads after per-minute cap (2 targeted range reads per allowed miss)'
      );

      // 4. Global minute cap (600/min) blocks fresh participant without reading sheet
      const readsBeforeGlobal = benchSheet.getReadCount();
      const minuteBucket = Math.floor(fixedRateLimitNowMs / 60000);
      cacheStore.set(`oc_rl_v1_g_get_daily_benchmarks_${minuteBucket}`, { val: '600', ttl: 120 });
      const resGlobal = JSON.parse(
        sandbox
          .doGet({
            parameter: {
              action: 'get_daily_benchmarks',
              gameId: 'teammates',
              puzzleNum: '500',
              participantId: 'p_fresh_global',
            },
          })
          .getContent()
      );
      assert.strictEqual(resGlobal.status, 'rate_limited');
      assert.strictEqual(resGlobal.scope, 'global');
      assert.strictEqual(
        benchSheet.getReadCount(),
        readsBeforeGlobal,
        'Global rate limit must block before reading Daily_Puzzle_Benchmarks sheet'
      );
    } finally {
      Date.now = origDateNow;
    }

    // 5. CacheService outage fails closed on get_daily_benchmarks with zero sheet reads
    const readsBeforeErr = benchSheet.getReadCount();
    sandbox.CacheService.getScriptCache = () => {
      throw new Error('CacheService outage');
    };
    const resCacheErr = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'teammates',
            puzzleNum: '42',
            participantId: 'p_cache_err',
          },
        })
        .getContent()
    );
    assert.strictEqual(resCacheErr.status, 'rate_limited');
    assert.strictEqual(resCacheErr.scope, 'error');
    assert.strictEqual(resCacheErr.retryAfterSec, 60);
    assert.strictEqual(benchSheet.getReadCount(), readsBeforeErr);
  }
  console.log(
    '✓ 1b. GAS puzzleNum upper bound, get_daily_benchmarks rate limiting, and fail-closed guards passed'
  );

  // ── Test 2: Client percentile math (standard + club_connect + edge cases) ──
  {
    const { pathToFileURL } = require('url');
    const lazyUtils = await import(
      pathToFileURL(path.join(ROOT, 'src/footy-ui/js/lazy-utils.js')).href
    );
    const fn = lazyUtils.computeScorePercentile;
    assert.strictEqual(typeof fn, 'function');

    const hist = { 6: 36, 5: 30, 4: 20, 3: 10, 0: 4 };
    assert.strictEqual(fn(6, hist, { gameId: 'passport_fc', maxScore: 6 }), 18);
    assert.strictEqual(fn(5, hist, { gameId: 'passport_fc', maxScore: 6 }), 51);
    assert.strictEqual(fn(0, hist, { gameId: 'passport_fc', maxScore: 6 }), 98);

    // club_connect: lower non-zero clue count is better; 0 is loss
    const ccHist = { 1: 10, 2: 20, 3: 30, 4: 20, 5: 10, 0: 10 };
    assert.strictEqual(fn(1, ccHist, { gameId: 'club_connect', maxScore: 5 }), 5);
    assert.strictEqual(fn(5, ccHist, { gameId: 'club_connect', maxScore: 5 }), 85);
    assert.strictEqual(fn(0, ccHist, { gameId: 'club_connect', maxScore: 5 }), 95);

    // Edge cases
    assert.strictEqual(fn(NaN, hist), null);
    assert.strictEqual(fn(5, {}), null);
  }
  console.log('✓ 2. Client percentile math passed (standard modes, club_connect, and edge cases)');

  // ── Test 3: Client sessionStorage 5-min TTL cache, offline & network failure silence ──
  {
    let fetchCount = 0;
    const mockBench = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 412,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 148, 5: 132, 4: 68, 3: 32, 0: 32 },
    };
    const { sandbox, sessionStore, consoleErrors, nav, elementsById } = createBrowserHarness({
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          fetchCount += 1;
          return Promise.resolve({ ok: true, json: () => Promise.resolve(mockBench) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    const modal = new sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1);
    assert.ok(sessionStore.has('footy_daily_bench_v1_passport_fc|101'));

    // Second modal open hits sessionStorage cache -> 0 additional benchmark network calls
    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1, 'Second open within 5 min must reuse sessionStorage cache');

    // Offline on uncached puzzle skips fetch silently with 0 console errors
    nav.onLine = false;
    modal.show({
      isRestore: true,
      gameId: 'top_transfers',
      puzzleNum: 50,
      won: true,
      score: 8,
      maxScore: 10,
      streak: 2,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fetchCount, 1);
    assert.ok(elementsById.get('modal-community-benchmark').classList.contains('hidden'));
    assert.strictEqual(consoleErrors.length, 0);
  }
  console.log('✓ 3. Client sessionStorage 5-minute cache and offline silence passed');

  // ── Test 4: FootyModal & FootyStats EN + ES rendering (ready, low-sample, network error) ──
  {
    const readyPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 412,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 148, 5: 132, 4: 68, 3: 32, 0: 32 },
    };
    const lowPayload = {
      status: 'success',
      ready: false,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 7,
      minSample: 20,
    };

    // 4a. English ready state in FootyModal & FootyStats
    const enH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: () => Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) }),
    });
    const today = new Date().toISOString().slice(0, 10);
    enH.localStore.set(
      'footy_v2_passport_fc',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 101,
        history: { 101: { won: true, outcome: 'win', score: 6, maxScore: 6, date: today } },
      })
    );
    const modal = new enH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const modalBenchEl = enH.elementsById.get('modal-community-benchmark');
    assert.ok(modalBenchEl && !modalBenchEl.classList.contains('hidden'));
    assert.ok(modalBenchEl.innerHTML.includes("Today's Community"));
    assert.ok(modalBenchEl.innerHTML.includes('68%'));
    assert.ok(modalBenchEl.innerHTML.includes('4.6/6'));
    assert.ok(modalBenchEl.innerHTML.includes('Top 18%'));

    enH.sandbox.FootyUI.openStatsModal('passport_fc');
    await new Promise((r) => setTimeout(r, 20));
    const statsBenchEl = enH.elementsById.get('stats-community-benchmark');
    assert.ok(statsBenchEl && !statsBenchEl.classList.contains('hidden'));
    assert.ok(statsBenchEl.innerHTML.includes('68%'));
    assert.ok(statsBenchEl.innerHTML.includes('4.6/6'));
    assert.ok(statsBenchEl.innerHTML.includes('Top 18%'));
    const legendEl = enH.elementsById.get('stats-community-avg-legend');
    assert.ok(legendEl && !legendEl.classList.contains('hidden'));
    assert.strictEqual(enH.consoleErrors.length, 0);

    // 4b. Spanish low-sample fallback in FootyModal
    const esH = createBrowserHarness({
      pathname: '/es/games/passport_fc.html',
      lang: 'es',
      fetchImpl: () => Promise.resolve({ ok: true, json: () => Promise.resolve(lowPayload) }),
    });
    const esModal = new esH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    esModal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const esBenchEl = esH.elementsById.get('modal-community-benchmark');
    assert.ok(esBenchEl && !esBenchEl.classList.contains('hidden'));
    assert.ok(esBenchEl.innerHTML.includes('Comunidad de Hoy'));
    assert.ok(esBenchEl.innerHTML.includes('20 partidas'));

    // 4c. Network failure hides cleanly with zero console errors
    const errH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: () => Promise.reject(new Error('timeout')),
    });
    const errModal = new errH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    errModal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 20));
    const errBenchEl = errH.elementsById.get('modal-community-benchmark');
    assert.ok(errBenchEl && errBenchEl.classList.contains('hidden'));
    assert.strictEqual(errH.consoleErrors.length, 0);

    // 4d. Archive routes (_dN.html / _pN.html) gate fetchDailyBenchmark in FootyStats
    let archiveFetchCount = 0;
    const archH = createBrowserHarness({
      pathname: '/games/top_transfers_d1.html',
      lang: 'en',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) archiveFetchCount += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
      },
    });
    archH.sandbox.FootyUI.openStatsModal('top_transfers');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(
      archiveFetchCount,
      0,
      'openStatsModal on archive route must fire zero get_daily_benchmarks requests'
    );
    const archBenchEl = archH.elementsById.get('stats-community-benchmark');
    assert.ok(archBenchEl && archBenchEl.classList.contains('hidden'));
    assert.strictEqual(archH.consoleErrors.length, 0);
  }
  console.log(
    '✓ 4. FootyModal & FootyStats EN/ES rendering, low-sample fallback, and silent network failure passed'
  );

  // ── Test 5: GAS per-slot pick rarity aggregation, top-25 cap, sampleCount >= 20 gate, and CACHE_MAX_BYTES bound ──
  {
    const headers = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
      'Visitor ID',
      'Slot Picks',
    ];
    const rows = [headers];

    // 25 valid passport_fc #101 plays with per-slot picks
    for (let i = 0; i < 25; i++) {
      const slot0Pick = i < 17 ? 'Andy Robertson' : i < 23 ? 'Scott McTominay' : 'Kieran Tierney';
      const slot1Pick = i < 20 ? 'David Silva' : 'José Gayà';
      rows.push([
        '2026-12-24T11:00:00Z',
        'game_end',
        'passport_fc',
        101,
        2,
        2,
        true,
        'win',
        42,
        false,
        false,
        '',
        `v-sp-${i}`,
        JSON.stringify({ 0: slot0Pick, 1: slot1Pick }),
      ]);
    }

    // 10 plays for this_and_that #101 (below sampleCount 20 -> must omit slotPicks)
    for (let i = 0; i < 10; i++) {
      rows.push([
        '2026-12-24T11:10:00Z',
        'game_end',
        'this_and_that',
        101,
        3,
        3,
        true,
        'win',
        35,
        false,
        false,
        '',
        `v-tat-${i}`,
        JSON.stringify({ 0: ['Player A', 'Player B', 'Player C'] }),
      ]);
    }

    // 40 plays for anyone_but #102 with 35 distinct players in slot 0 -> must cap stored candidates to top 25
    for (let i = 0; i < 40; i++) {
      const pName = i < 10 ? 'Top Popular Player' : `Candidate Player ${i}`;
      rows.push([
        '2026-12-24T11:20:00Z',
        'game_end',
        'anyone_but',
        102,
        1,
        1,
        true,
        'win',
        30,
        false,
        false,
        '',
        `v-ab-${i}`,
        JSON.stringify({ 0: [pName] }),
      ]);
    }

    const { sandbox, sheets, cacheStore } = createGasHarness(rows);
    const rollupRes = sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(rollupRes.puzzleCount, 3);

    // 5a. passport_fc #101 (sampleCount 25 >= 20) includes live slotPicks with accurate percentages
    const resLive = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(resLive.ready, true);
    assert.ok(resLive.slotPicks, 'Expected slotPicks when sampleCount >= 20');
    assert.strictEqual(resLive.slotPicks['0'].total, 25);
    assert.strictEqual(resLive.slotPicks['0'].top.name, 'Andy Robertson');
    assert.strictEqual(resLive.slotPicks['0'].top.pct, 68); // 17/25 = 68%
    assert.strictEqual(resLive.slotPicks['0'].rates['Kieran Tierney'], 8); // 2/25 = 8%
    assert.strictEqual(resLive.slotPicks['1'].rates['David Silva'], 80); // 20/25 = 80%
    assert.strictEqual(resLive.slotPicks['1'].rates['José Gayà'], 20); // 5/25 = 20%

    // 5b. Cache miss reloads slotPicks from Daily_Puzzle_Benchmarks 'Slot Picks JSON' column
    cacheStore.clear();
    const resFromSheet = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(resFromSheet.ready, true);
    assert.strictEqual(resFromSheet.slotPicks['0'].top.name, 'Andy Robertson');
    assert.strictEqual(resFromSheet.slotPicks['0'].rates['Kieran Tierney'], 8);

    // 5c. Low-sample (< 20) omits slotPicks
    const resLow = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'this_and_that', puzzleNum: '101' },
        })
        .getContent()
    );
    assert.strictEqual(resLow.ready, false);
    assert.strictEqual(resLow.slotPicks, undefined);

    // 5d. Stored candidates capped at 25 per slot
    const resCapped = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'anyone_but', puzzleNum: '102' },
        })
        .getContent()
    );
    assert.strictEqual(resCapped.ready, true);
    assert.ok(resCapped.slotPicks && resCapped.slotPicks['0']);
    assert.ok(
      Object.keys(resCapped.slotPicks['0'].rates).length <= 25,
      'Per-slot rates must be capped at 25 candidates'
    );
    assert.strictEqual(resCapped.slotPicks['0'].top.name, 'Top Popular Player');
    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');
    const benchRows = benchSheet.getRows();
    const slotPicksCol = benchRows[0].indexOf('Slot Picks JSON');
    assert.ok(slotPicksCol >= 0, 'Daily_Puzzle_Benchmarks must have Slot Picks JSON header');

    // 5e. Payload size bound stress test: huge synthetic slotPicks still serializes strictly < CACHE_MAX_BYTES (95 KB)
    const hugeSlotPicks = {};
    for (let s = 0; s < 60; s++) {
      const picks = {};
      for (let c = 0; c < 25; c++) {
        picks[`Long Synthetic Footballer Name Slot ${s} Candidate ${c} Extra Padding`] = 50 - c;
      }
      hugeSlotPicks[String(s)] = { total: 500, picks };
    }
    const stressResponse = sandbox.buildDailyBenchmarkResponse_('anyone_but', 999, {
      sampleCount: 500,
      winCount: 400,
      partialCount: 50,
      lossCount: 50,
      scoreSum: 4600,
      maxScore: 10,
      solveTimeSum: 27000,
      solveTimeCount: 450,
      scoreHistogram: { 10: 400, 5: 50, 0: 50 },
      slotPicks: hugeSlotPicks,
      updatedAt: '2026-12-24T12:00:00Z',
    });
    const stressBytes = Buffer.byteLength(JSON.stringify(stressResponse), 'utf8');
    assert.ok(
      stressBytes < 95 * 1024,
      `Stress benchmark response (${stressBytes} bytes) must stay below 95 KB CACHE_MAX_BYTES`
    );
  }
  console.log(
    '✓ 5. GAS per-slot pick rarity aggregation, top-25 cap, sampleCount >= 20 gate, and CACHE_MAX_BYTES bound passed'
  );

  // ── Test 6: Client slot_picks emission gating & FootyModal live rarity upgrade + static fallback ──
  {
    const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
    const postedPayloads = [];
    const liveBenchPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      sampleCount: 184,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 90, 5: 50, 4: 24, 0: 20 },
      slotPicks: {
        0: {
          total: 184,
          top: { name: 'Andy Robertson', pct: 68 },
          rates: { 'Andy Robertson': 68, 'Kieran Tierney': 4 },
        },
      },
    };

    // 6a. Daily open-answer completion emits slot_picks via GAS analytics POST and upgrades #modal-rarity-row
    const liveH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(liveBenchPayload) });
        }
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) postedPayloads.push(...parsed.events);
            else postedPayloads.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    liveH.localStore.set('playmaker_cookie_consent', 'granted');

    const staticSummary = liveH.sandbox.FootyEngineKit.computeRaritySummary(
      [
        {
          slotKey: '0',
          name: 'Kieran Tierney',
          weight: 35,
          label: '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland',
          candidates: ['Andy Robertson', 'Kieran Tierney'],
          weightStr: '84',
        },
      ],
      1,
      { buckets }
    );

    const liveModal = new liveH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    liveModal.show({
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 3,
      slotPicks: { 0: 'Kieran Tierney' },
      ...staticSummary,
    });

    // Verify daily game_end emitted slot_picks in GAS payload
    liveH.sandbox.FootyUI.flushAnalyticsBatch();
    const gameEndPayload = postedPayloads.find((p) => p.eventName === 'game_end');
    assert.ok(gameEndPayload, 'Expected game_end GAS POST payload to be sent');
    assert.strictEqual(gameEndPayload.slot_picks, JSON.stringify({ 0: 'Kieran Tierney' }));

    // Initially renders static estimated state
    const rarityRow = liveH.elementsById.get('modal-rarity-row');
    assert.ok(rarityRow);
    assert.strictEqual(rarityRow.getAttribute('data-rarity-source'), 'estimated');
    assert.strictEqual(liveH.elementsById.get('modal-rarity-score').textContent, '35');

    // After fetchDailyBenchmark resolves, #modal-rarity-row upgrades to live percentages
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(rarityRow.getAttribute('data-rarity-source'), 'live');
    assert.strictEqual(liveH.elementsById.get('modal-rarity-score').textContent, '4');
    assert.strictEqual(liveH.consoleErrors.length, 0);

    // 6b. Replay and Archive completions omit slot_picks
    const repPayloads = [];
    const repH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) repPayloads.push(...parsed.events);
            else repPayloads.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(liveBenchPayload) });
      },
    });
    repH.localStore.set('playmaker_cookie_consent', 'granted');
    const repModal = new repH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    repModal.show({
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 3,
      isReplay: true,
      slotPicks: { 0: 'Kieran Tierney' },
      ...staticSummary,
    });
    repH.sandbox.FootyUI.flushAnalyticsBatch();
    const replayEnd = repPayloads.find((p) => p.eventName === 'game_end');
    assert.ok(replayEnd && replayEnd.slot_picks === undefined, 'Replay must omit slot_picks');

    const archPayloads = [];
    const archH = createBrowserHarness({
      pathname: '/games/passport_fc_d1.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) archPayloads.push(...parsed.events);
            else archPayloads.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(liveBenchPayload) });
      },
    });
    archH.localStore.set('playmaker_cookie_consent', 'granted');
    const archModal = new archH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    archModal.show({
      gameId: 'passport_fc',
      puzzleNum: 1,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 1,
      slotPicks: { 0: 'Kieran Tierney' },
      ...staticSummary,
    });
    archH.sandbox.FootyUI.flushAnalyticsBatch();
    const archEnd = archPayloads.find((p) => p.eventName === 'game_end');
    assert.ok(archEnd && archEnd.slot_picks === undefined, 'Archive must omit slot_picks');

    // 6c. When fetchDailyBenchmark returns ready: false, #modal-rarity-row retains static values cleanly
    const lowH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: () =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({ status: 'success', ready: false, sampleCount: 5, minSample: 20 }),
        }),
    });
    const lowSummary = lowH.sandbox.FootyEngineKit.computeRaritySummary(
      [
        {
          slotKey: '0',
          name: 'Kieran Tierney',
          weight: 35,
          label: '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland',
          candidates: ['Andy Robertson', 'Kieran Tierney'],
          weightStr: '84',
        },
      ],
      1,
      { buckets }
    );
    const lowModal = new lowH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    lowModal.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 101,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 1,
      ...lowSummary,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      lowH.elementsById.get('modal-rarity-row').getAttribute('data-rarity-source'),
      'estimated'
    );
    assert.strictEqual(lowH.elementsById.get('modal-rarity-score').textContent, '35');
    assert.strictEqual(lowH.consoleErrors.length, 0);

    // 6d. Live rarity upgrade refreshes #fa-modal-h2h verdict/PNG closure and open #fa-png-preview-sheet without duplicating challenge_completed
    {
      let resolveBench;
      const benchPromise = new Promise((res) => {
        resolveBench = res;
      });
      const h2hPosted = [];
      const previewCalls = [];
      const h2hH = createBrowserHarness({
        pathname: '/games/passport_fc.html',
        lang: 'en',
        includeKit: true,
        fetchImpl: (url, opts) => {
          if (String(url).includes('action=get_daily_benchmarks')) {
            return benchPromise.then((payload) => ({
              ok: true,
              json: () => Promise.resolve(payload),
            }));
          }
          if (opts && opts.method === 'POST' && opts.body) {
            try {
              const parsed = JSON.parse(opts.body);
              if (Array.isArray(parsed.events)) h2hPosted.push(...parsed.events);
              else h2hPosted.push(parsed);
            } catch (_) {}
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      h2hH.localStore.set('playmaker_cookie_consent', 'granted');

      const activeChallenger = {
        gameId: 'passport_fc',
        puzzleNum: 101,
        score: 1,
        maxScore: 1,
        lives: 3,
        won: true,
        outcome: 'win',
        rarityScore: 20,
        challengerName: 'Rival',
      };
      h2hH.sandbox.FootyUI._challengeApi = {
        getActiveChallenge: () => activeChallenger,
        compareChallengeResults: (player, challenger) => {
          const verdict =
            player.rarityScore < challenger.rarityScore
              ? 'win'
              : player.rarityScore > challenger.rarityScore
                ? 'loss'
                : 'tie';
          return {
            gameId: player.gameId,
            maxScore: player.maxScore,
            verdict,
            tieBreaker: 'rarity',
            challengerName: challenger.challengerName,
            playerScore: player.score,
            playerLives: player.lives,
            playerOutcome: player.outcome,
            playerRarity: player.rarityScore,
            challengerScore: challenger.score,
            challengerLives: challenger.lives,
            challengerOutcome: challenger.outcome,
            challengerRarity: challenger.rarityScore,
          };
        },
        formatChallengeStats: ({ score, maxScore }) => ({
          scoreText: `${score}/${maxScore}`,
          showLives: false,
          livesText: '',
        }),
      };
      h2hH.sandbox.FootyUI.renderScorecardPreview = async (previewOpts) => {
        previewCalls.push({
          rarityScore: previewOpts.rarityScore,
          isLiveRarity: previewOpts.isLiveRarity,
          rarestPick: previewOpts.rarestPick,
        });
        return {
          dataUrl: `data:image/png;base64,R${previewOpts.rarityScore}`,
          title: 'Preview',
          savePng: async () => ({ method: 'image_download', downloaded: true }),
          sharePng: async () => ({ method: 'web_share_image' }),
        };
      };

      const imgBtn = h2hH.sandbox.document.createElement('button');
      imgBtn.id = 'modal-image-btn';
      h2hH.elementsById.set('modal-image-btn', imgBtn);
      h2hH.elementsById.get('modal-card').appendChild(imgBtn);

      const h2hModal = new h2hH.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        imageBtnId: 'modal-image-btn',
      });
      h2hModal.show({
        gameId: 'passport_fc',
        puzzleNum: 101,
        won: true,
        score: 1,
        maxScore: 1,
        lives: 3,
        streak: 3,
        slotPicks: { 0: 'Kieran Tierney' },
        ...staticSummary,
      });

      const h2hEl = h2hH.elementsById.get('fa-modal-h2h');
      assert.ok(h2hEl, 'Expected #fa-modal-h2h to render');
      assert.strictEqual(
        h2hEl.getAttribute('data-verdict'),
        'loss',
        'Static rarity 35 vs challenger 20 must initially be loss'
      );

      assert.strictEqual(typeof imgBtn.onclick, 'function', 'modal-image-btn must bind onclick');
      imgBtn.onclick({ preventDefault() {} });
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(previewCalls.length, 1, 'Initial preview must render once');
      assert.strictEqual(previewCalls[0].rarityScore, 35);

      resolveBench(liveBenchPayload);
      await new Promise((r) => setTimeout(r, 30));

      assert.strictEqual(
        h2hEl.getAttribute('data-verdict'),
        'win',
        'Live rarity 4 vs challenger 20 must refresh #fa-modal-h2h verdict to win'
      );
      assert.strictEqual(
        previewCalls.length,
        2,
        'Open #fa-png-preview-sheet must refresh when live rarity updates'
      );
      assert.strictEqual(previewCalls[1].rarityScore, 4);
      assert.strictEqual(previewCalls[1].isLiveRarity, true);

      h2hH.sandbox.FootyUI.flushAnalyticsBatch();
      const challengeCompletedEvents = h2hPosted.filter(
        (p) => p.eventName === 'challenge_completed'
      );
      assert.strictEqual(
        challengeCompletedEvents.length,
        1,
        `challenge_completed must fire only once, got ${challengeCompletedEvents.length}`
      );
    }
  }
  console.log(
    '✓ 6. Client slot_picks emission gating and FootyModal live rarity upgrade / static fallback passed'
  );

  // ── Test 7: Benchmark render/fetch-error telemetry & Back-in-Time suppression ──
  {
    const readyPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      sampleCount: 120,
      winRate: 72,
      avgScore: 4.8,
      maxScore: 6,
      scoreHistogram: { 6: 40, 5: 40, 4: 20, 3: 20 },
    };
    const lowPayload = {
      status: 'success',
      ready: false,
      gameId: 'passport_fc',
      puzzleNum: 106,
      sampleCount: 5,
      minSample: 20,
    };

    const makeTelemetryHarness = ({
      pathname = '/games/passport_fc.html',
      lang = 'en',
      fetchImpl,
    }) => {
      const events = [];
      const h = createBrowserHarness({ pathname, lang, fetchImpl });
      h.localStore.set('playmaker_cookie_consent', 'granted');
      h.sandbox.gtag = (cmd, eventName, params) => {
        if (cmd === 'event') events.push({ eventName, params });
      };
      return { ...h, events };
    };

    // 7a. Post-game render (network) -> Stats modal render (cache_hit)
    const hReady = makeTelemetryHarness({
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
      },
    });
    const today = new Date().toISOString().slice(0, 10);
    hReady.localStore.set(
      'footy_v2_passport_fc',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 105,
        history: { 105: { won: true, outcome: 'win', score: 6, maxScore: 6, date: today } },
      })
    );
    const mReady = new hReady.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mReady.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    const pgRender = hReady.events.find(
      (e) => e.eventName === 'community_benchmark_render' && e.params.surface === 'post_game_modal'
    );
    assert.ok(pgRender, 'Expected community_benchmark_render for post_game_modal');
    assert.strictEqual(pgRender.params.reason, 'ready');
    assert.strictEqual(pgRender.params.method, 'network');
    assert.strictEqual(pgRender.params.locale, 'en');

    hReady.sandbox.FootyUI.openStatsModal('passport_fc');
    await new Promise((r) => setTimeout(r, 25));
    const statsRender = hReady.events.find(
      (e) => e.eventName === 'community_benchmark_render' && e.params.surface === 'stats_modal'
    );
    assert.ok(statsRender, 'Expected community_benchmark_render for stats_modal');
    assert.strictEqual(statsRender.params.reason, 'ready');
    assert.strictEqual(statsRender.params.method, 'cache_hit');
    assert.strictEqual(statsRender.params.locale, 'en');

    // 7b. Low-sample render in ES
    const hLow = makeTelemetryHarness({
      pathname: '/es/games/passport_fc.html',
      lang: 'es',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(lowPayload) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
      },
    });
    const mLow = new hLow.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mLow.show({
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 106,
      won: true,
      score: 5,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    const lowRender = hLow.events.find((e) => e.eventName === 'community_benchmark_render');
    assert.ok(lowRender, 'Expected low_sample community_benchmark_render');
    assert.strictEqual(lowRender.params.surface, 'post_game_modal');
    assert.strictEqual(lowRender.params.reason, 'low_sample');
    assert.strictEqual(lowRender.params.locale, 'es');

    // 7c. Fetch errors: http_error, invalid_payload, network_error, timeout
    const errCases = [
      {
        expected: 'http_error',
        fetchImpl: () => Promise.resolve({ ok: false, status: 500 }),
      },
      {
        expected: 'invalid_payload',
        fetchImpl: () =>
          Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'error' }) }),
      },
      {
        expected: 'network_error',
        fetchImpl: () => Promise.reject(new Error('network down')),
      },
      {
        expected: 'timeout',
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener?.('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          }),
        timeoutMs: 15,
      },
    ];
    for (let i = 0; i < errCases.length; i++) {
      const tc = errCases[i];
      const hErr = makeTelemetryHarness({
        fetchImpl: (url, init) => {
          if (String(url).includes('action=get_daily_benchmarks')) {
            return tc.fetchImpl(url, init);
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
        },
      });
      if (tc.timeoutMs) {
        hErr.sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms === 4500 ? tc.timeoutMs : ms);
      }
      const mErr = new hErr.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      mErr.show({
        isRestore: true,
        gameId: 'passport_fc',
        puzzleNum: 200 + i,
        won: true,
        score: 6,
        maxScore: 6,
        streak: 1,
      });
      const deadline = Date.now() + 2000;
      let errEv = hErr.events.find((e) => e.eventName === 'community_benchmark_fetch_error');
      while (!errEv && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40));
        errEv = hErr.events.find((e) => e.eventName === 'community_benchmark_fetch_error');
      }
      assert.ok(errEv, `Expected community_benchmark_fetch_error for ${tc.expected}`);
      assert.strictEqual(errEv.params.reason, tc.expected);
      assert.strictEqual(errEv.params.surface, 'post_game_modal');
      assert.ok(
        hErr.elementsById.get('modal-community-benchmark').classList.contains('hidden'),
        `${tc.expected} must keep benchmark card hidden`
      );
      assert.strictEqual(hErr.consoleErrors.length, 0);
    }

    // 7d. opts.isBackInTime suppresses post-game community benchmarks on daily route
    let bitBenchFetches = 0;
    const hBit = makeTelemetryHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      fetchImpl: (url) => {
        if (String(url).includes('action=get_daily_benchmarks')) bitBenchFetches += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(readyPayload) });
      },
    });
    const mBit = new hBit.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    mBit.show({
      isRestore: true,
      isBackInTime: true,
      gameId: 'passport_fc',
      puzzleNum: 105,
      won: true,
      score: 6,
      maxScore: 6,
      streak: 1,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      bitBenchFetches,
      0,
      'opts.isBackInTime must suppress post-game community benchmark fetch'
    );
    assert.ok(
      hBit.elementsById.get('modal-community-benchmark').classList.contains('hidden'),
      'opts.isBackInTime must keep #modal-community-benchmark hidden'
    );
  }
  console.log(
    '✓ 7. Community benchmark render/fetch-error telemetry & Back-in-Time suppression passed'
  );

  // ── Test 6: 70-column projected reads via Sheets v4 batchGet & getRange fallback (zero getDataRange) ──
  {
    const probe = createGasHarness();
    const fullHeaders = probe.sandbox.getEventsSheetHeaderConfig_().defaultHeaders;
    assert.ok(fullHeaders.length >= 70, `Expected >= 70 Events columns, got ${fullHeaders.length}`);

    const colIdx = (name) => {
      const idx = fullHeaders.indexOf(name);
      assert.ok(idx >= 0, `Expected header "${name}" in Events defaultHeaders`);
      return idx;
    };
    const iTs = colIdx('Timestamp');
    const iEvent = colIdx('Event Name');
    const iGame = colIdx('Game ID');
    const iPuzzle = colIdx('Puzzle Number');
    const iScore = colIdx('Score');
    const iMaxScore = colIdx('Max Score');
    const iWon = colIdx('Won');
    const iOutcome = colIdx('Outcome');
    const iSolveTime = colIdx('Solve Time Sec');
    const iBackInTime = colIdx('Is Back In Time');
    const iReplay = colIdx('Is Replay');
    const iLeague = colIdx('League ID');
    const iExtraDetails = colIdx('Extra Details');
    const iUrl = colIdx('URL');

    const make70ColRow = ({
      event = 'game_end',
      game = 'passport_fc',
      puzzle = 200,
      score = 6,
      maxScore = 6,
      won = true,
      outcome = 'win',
      solveTime = 42,
      backInTime = false,
      replay = false,
      league = '',
    }) => {
      const row = new Array(fullHeaders.length).fill('');
      row[iTs] = '2026-12-25T10:00:00.000Z';
      row[iEvent] = event;
      row[iGame] = game;
      row[iPuzzle] = puzzle;
      row[iScore] = score;
      row[iMaxScore] = maxScore;
      row[iWon] = won;
      row[iOutcome] = outcome;
      row[iSolveTime] = solveTime;
      row[iBackInTime] = backInTime;
      row[iReplay] = replay;
      row[iLeague] = league;
      row[iExtraDetails] = '{"verbose":"payload_that_must_not_be_transferred"}';
      row[iUrl] = 'https://playmaker.best/games/passport_fc.html?utm_source=test';
      return row;
    };

    const eventsRows = [fullHeaders.slice()];
    for (let i = 0; i < 22; i++) {
      eventsRows.push(
        make70ColRow({
          game: 'passport_fc',
          puzzle: 200,
          score: i < 15 ? 6 : 3,
          won: i < 15,
          outcome: i < 15 ? 'win' : 'partial',
          solveTime: 40 + i,
        })
      );
    }
    // Excluded rows
    eventsRows.push(make70ColRow({ game: 'passport_fc', puzzle: 200, backInTime: true }));
    eventsRows.push(make70ColRow({ game: 'passport_fc', puzzle: 200, replay: true }));
    eventsRows.push(make70ColRow({ game: 'passport_fc', puzzle: 200, league: 'la_liga' }));
    eventsRows.push(make70ColRow({ event: 'guess', game: 'passport_fc', puzzle: 200, score: 1 }));

    const numDataRows = eventsRows.length - 1;

    // 6a. Sheets v4 batchGet with cached headers
    const mockV4 = makeMockSheetsV4(eventsRows);
    const v4H = createGasHarness(eventsRows, {
      sheetsApi: mockV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
      spreadsheetId: 'sheet-v4-bench',
    });
    const v4Res = v4H.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(v4Res.puzzleCount, 1);
    assert.strictEqual(v4Res.skippedRows, 0);
    assert.strictEqual(
      v4H.sheets.get('Events').getDataRangeCalls(),
      0,
      'computeDailyBenchmarkRollup_ must NEVER call Events.getDataRange() in v4 mode'
    );
    assert.strictEqual(
      v4H.sheets.get('Events').getCellsRead(),
      0,
      'SpreadsheetApp Events reads must be 0 when headers are cached and v4 batchGet succeeds'
    );
    assert.strictEqual(mockV4.batchGetCalls.length, 1, 'Must issue exactly 1 Sheets v4 batchGet');
    assert.strictEqual(mockV4.batchGetCalls[0].opts.majorDimension, 'COLUMNS');
    assert.strictEqual(
      mockV4.batchGetCalls[0].opts.ranges.length,
      12,
      'Must request only the 12 required benchmark columns from the 71-column Events sheet'
    );
    assert.strictEqual(
      mockV4.getBatchGetCellsRead(),
      12 * numDataRows,
      'Must transfer exactly 12 * numDataRows cells instead of 71 * numDataRows'
    );

    // 6b. SpreadsheetApp column-scoped getRange fallback (no Sheets v4)
    const fbH = createGasHarness(eventsRows, {
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    const fbRes = fbH.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(fbRes.puzzleCount, v4Res.puzzleCount);
    assert.strictEqual(fbRes.skippedRows, v4Res.skippedRows);
    assert.strictEqual(
      fbH.sheets.get('Events').getDataRangeCalls(),
      0,
      'Fallback must NEVER call Events.getDataRange()'
    );
    const fbCalls = fbH.sheets.get('Events').getRangeReadCalls();
    const fbProjectionCalls = fbCalls.filter((c) => c.row === 2 && c.numRows === numDataRows);
    const fbBoundaryCalls = fbCalls.filter(
      (c) => c.row === eventsRows.length && c.numRows === 1 && c.numCols === 1
    );
    assert.strictEqual(
      fbProjectionCalls.length,
      12,
      'Fallback must issue exactly 12 column-scoped getRange calls'
    );
    assert.strictEqual(
      fbProjectionCalls.length + fbBoundaryCalls.length,
      fbCalls.length,
      'Only the 12 column-scoped projection reads plus at most 1 boundary timestamp cell read are allowed'
    );
    for (const call of fbProjectionCalls) {
      assert.strictEqual(call.row, 2);
      assert.strictEqual(call.numRows, numDataRows);
      assert.strictEqual(call.numCols, 1);
    }

    // Verify exact parity between v4 and fallback Daily_Puzzle_Benchmarks rows & API responses
    const v4BenchRows = v4H.sheets
      .get('Daily_Puzzle_Benchmarks')
      .getRows()
      .map((r) => r.slice(0, -1)); // exclude updatedAt timestamp
    const fbBenchRows = fbH.sheets
      .get('Daily_Puzzle_Benchmarks')
      .getRows()
      .map((r) => r.slice(0, -1));
    assert.deepStrictEqual(v4BenchRows, fbBenchRows);

    const v4Api = JSON.parse(
      v4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '200' },
        })
        .getContent()
    );
    const fbApi = JSON.parse(
      fbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '200' },
        })
        .getContent()
    );
    delete v4Api.updatedAt;
    delete fbApi.updatedAt;
    assert.deepStrictEqual(v4Api, fbApi);
    assert.strictEqual(v4Api.ready, true);
    assert.strictEqual(v4Api.sampleCount, 22);
    assert.strictEqual(v4Api.winCount, 15);
    assert.strictEqual(v4Api.partialCount, 7);

    // 6c. Transient batchGet error falls back to column-scoped getRange (still 0 getDataRange)
    const errV4 = makeMockSheetsV4(eventsRows, { failBatchGet: true });
    const errH = createGasHarness(eventsRows, {
      sheetsApi: errV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    const errRes = errH.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(errRes.puzzleCount, 1);
    assert.strictEqual(errV4.batchGetCalls.length, 1);
    assert.strictEqual(errH.sheets.get('Events').getDataRangeCalls(), 0);
    assert.strictEqual(errH.sheets.get('Events').getRangeReadCalls().length, 12);

    // 6d. Ragged trailing-empty columns from Sheets v4 batchGet
    const raggedV4 = makeMockSheetsV4(eventsRows, {
      onBatchGet: (sid, opts) => {
        const valueRanges = opts.ranges.map((range) => {
          const match = range.match(/!([A-Z]+)2:[A-Z]+$/);
          const colI = a1LettersToColIndex(match[1]);
          const col = [];
          for (let r = 1; r < eventsRows.length; r++) {
            col.push(eventsRows[r][colI] !== undefined ? eventsRows[r][colI] : '');
          }
          // Trim trailing empty cells like Sheets v4 API does
          while (col.length > 0 && col[col.length - 1] === '') {
            col.pop();
          }
          return { range, majorDimension: 'COLUMNS', values: col.length > 0 ? [col] : [] };
        });
        return { spreadsheetId: sid, valueRanges };
      },
    });
    const raggedH = createGasHarness(eventsRows, {
      sheetsApi: raggedV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    const raggedRes = raggedH.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(raggedRes.puzzleCount, 1);
    const raggedApi = JSON.parse(
      raggedH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '200' },
        })
        .getContent()
    );
    delete raggedApi.updatedAt;
    assert.deepStrictEqual(raggedApi, v4Api);
  }
  console.log(
    '✓ 6. 70-column projected reads (Sheets v4 batchGet + getRange fallback + ragged columns, 0 getDataRange) passed'
  );

  // ── Test 7: Bounded recent-window batched cache writes (putAll) & historical cache-miss fallback ──
  {
    const probe = createGasHarness();
    const fullHeaders = probe.sandbox.getEventsSheetHeaderConfig_().defaultHeaders;
    const iEvent = fullHeaders.indexOf('Event Name');
    const iGame = fullHeaders.indexOf('Game ID');
    const iPuzzle = fullHeaders.indexOf('Puzzle Number');
    const iScore = fullHeaders.indexOf('Score');
    const iMaxScore = fullHeaders.indexOf('Max Score');
    const iWon = fullHeaders.indexOf('Won');
    const iOutcome = fullHeaders.indexOf('Outcome');
    const iSolveTime = fullHeaders.indexOf('Solve Time Sec');

    // 12 modes x 10 historical puzzles = 120 puzzles total
    const eventsRows = [fullHeaders.slice()];
    for (const mode of ALL_12_MODES) {
      for (let p = 1; p <= 10; p++) {
        // Give puzzle #1 and #10 enough samples (>= 20) to verify ready: true on both historical & recent
        const plays = p === 1 || p === 10 ? 20 : 2;
        for (let k = 0; k < plays; k++) {
          const row = new Array(fullHeaders.length).fill('');
          row[iEvent] = 'game_end';
          row[iGame] = mode;
          row[iPuzzle] = p;
          row[iScore] = 4;
          row[iMaxScore] = 6;
          row[iWon] = true;
          row[iOutcome] = 'win';
          row[iSolveTime] = 55;
          eventsRows.push(row);
        }
      }
    }

    const mockV4 = makeMockSheetsV4(eventsRows);
    const h = createGasHarness(eventsRows, {
      sheetsApi: mockV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    mockV4.bindSheets(h.sheets);
    const res = h.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(res.puzzleCount, 120, 'Should aggregate all 120 historical puzzles');
    assert.strictEqual(
      h.sheets.get('Daily_Puzzle_Benchmarks').getRows().length,
      121,
      'Header + 120 historical puzzle rows in Daily_Puzzle_Benchmarks'
    );

    const benchPutCalls = h.cachePutCalls.filter((c) => c.key.startsWith('daily_benchmark_v1_'));
    assert.strictEqual(
      benchPutCalls.length,
      0,
      'runDailyBenchmarkRollup must not call sequential cache.put when cache.putAll is available'
    );
    assert.strictEqual(
      h.cachePutAllCalls.length,
      1,
      'runDailyBenchmarkRollup must warm all 24 recent keys in exactly 1 cache.putAll call'
    );
    assert.strictEqual(
      h.cachePutAllCalls[0].keys.length,
      24,
      'Bounded recent window must warm 12 games x 2 latest puzzles = 24 keys'
    );
    assert.strictEqual(h.cachePutAllCalls[0].ttl, 1200);

    // Verify only puzzles #9 and #10 are warm per game, and #1..#8 are NOT pre-warmed
    for (const mode of ALL_12_MODES) {
      assert.ok(h.cacheStore.has(`daily_benchmark_v1_${mode}_10`), `Latest puzzle #10 cached`);
      assert.ok(h.cacheStore.has(`daily_benchmark_v1_${mode}_9`), `Previous puzzle #9 cached`);
      assert.ok(
        !h.cacheStore.has(`daily_benchmark_v1_${mode}_8`),
        `Older puzzle #8 not pre-warmed`
      );
      assert.ok(!h.cacheStore.has(`daily_benchmark_v1_${mode}_1`), `Historical #1 not pre-warmed`);
    }

    const benchSheet = h.sheets.get('Daily_Puzzle_Benchmarks');
    const readsBeforeRecent = benchSheet.getReadCount();
    h.resetSpreadsheetAppCalls();
    mockV4.resetBenchMetrics();
    const recentRes = JSON.parse(
      h.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '10' },
        })
        .getContent()
    );
    assert.strictEqual(recentRes.ready, true);
    assert.strictEqual(recentRes.sampleCount, 20);
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeRecent,
      'Recent puzzle #10 must be served directly from ScriptCache with 0 sheet reads'
    );
    assert.strictEqual(
      h.getSpreadsheetAppCalls(),
      0,
      'Warm cache hit must not open SpreadsheetApp'
    );

    // Historical puzzle #1 misses ScriptCache, reads via two-step Sheets v4 (0 SpreadsheetApp reads), and backfills cache with 1200s TTL
    const histRes = JSON.parse(
      h.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(histRes.ready, true);
    assert.strictEqual(histRes.sampleCount, 20);
    assert.strictEqual(
      h.getSpreadsheetAppCalls(),
      0,
      'Historical puzzle #1 cache miss via Sheets v4 must not open SpreadsheetApp'
    );
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeRecent,
      'Historical puzzle #1 cache miss via Sheets v4 must perform 0 SpreadsheetApp reads'
    );
    assert.strictEqual(
      mockV4.benchBatchGetCalls.length,
      1,
      'Historical cache miss must issue 1 Sheets v4 batchGet for header + A2:B keys'
    );
    assert.strictEqual(
      mockV4.benchGetCalls.length,
      1,
      'Historical cache miss must issue 1 Sheets v4 Values.get for the matched row'
    );
    assert.ok(
      h.cacheStore.has('daily_benchmark_v1_passport_fc_1'),
      'Historical puzzle #1 must backfill ScriptCache after Sheets v4 read'
    );
    assert.strictEqual(
      h.cacheStore.get('daily_benchmark_v1_passport_fc_1').ttl,
      1200,
      'handleGetDailyBenchmarks_ must backfill cache with 1200-second TTL'
    );

    // Verify safeCachePutAllJson_ enforces CACHE_MAX_BYTES, chunking, and cache.put fallback
    const putAllBeforeSafePut = h.cachePutAllCalls.length;
    const oversizedVal = { blob: 'x'.repeat(100 * 1024) };
    const writtenCount = h.sandbox.safeCachePutAllJson_(
      {
        test_ok_1: { a: 1 },
        test_too_big: oversizedVal,
        test_ok_2: { b: 2 },
        test_ok_3: { c: 3 },
      },
      300,
      2
    );
    assert.strictEqual(writtenCount, 3, 'Should write 3 valid entries and skip oversized entry');
    assert.ok(!h.cacheStore.has('test_too_big'), 'Oversized entry (>95KB) must be skipped');
    assert.ok(h.cacheStore.has('test_ok_1') && h.cacheStore.has('test_ok_3'));
    assert.strictEqual(
      h.cachePutAllCalls.length - putAllBeforeSafePut,
      2,
      'With maxEntriesPerBatch=2, 3 valid entries should split into 2 putAll calls'
    );

    // Fallback when cache.putAll is unavailable
    const noPutAllH = createGasHarness(eventsRows, {
      sheetsApi: makeMockSheetsV4(eventsRows).api,
      enablePutAll: false,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    noPutAllH.sandbox.runDailyBenchmarkRollup();
    const fallbackBenchPuts = noPutAllH.cachePutCalls.filter((c) =>
      c.key.startsWith('daily_benchmark_v1_')
    );
    assert.strictEqual(
      fallbackBenchPuts.length,
      24,
      'When cache.putAll is unavailable, fallback must write only the 24 recent keys via cache.put'
    );
  }
  console.log(
    '✓ 7. Bounded recent-window batched cache writes (putAll + CACHE_MAX_BYTES + put fallback + historical miss) passed'
  );

  // ── Test 8: Before-and-after benchmark harness (cells transferred & cache write RPCs) ──
  {
    const probe = createGasHarness();
    const fullHeaders = probe.sandbox.getEventsSheetHeaderConfig_().defaultHeaders;
    const totalCols = fullHeaders.length;
    const iEvent = fullHeaders.indexOf('Event Name');
    const iGame = fullHeaders.indexOf('Game ID');
    const iPuzzle = fullHeaders.indexOf('Puzzle Number');
    const iScore = fullHeaders.indexOf('Score');
    const iMaxScore = fullHeaders.indexOf('Max Score');
    const iWon = fullHeaders.indexOf('Won');
    const iOutcome = fullHeaders.indexOf('Outcome');
    const iSolveTime = fullHeaders.indexOf('Solve Time Sec');

    // Simulate 12 games x 10 historical puzzles x 5 events/puzzle = 600 event rows across 70 columns
    const eventsRows = [fullHeaders.slice()];
    for (const mode of ALL_12_MODES) {
      for (let p = 1; p <= 10; p++) {
        for (let k = 0; k < 5; k++) {
          const row = new Array(totalCols).fill('');
          row[iEvent] = 'game_end';
          row[iGame] = mode;
          row[iPuzzle] = p;
          row[iScore] = 5;
          row[iMaxScore] = 6;
          row[iWon] = true;
          row[iOutcome] = 'win';
          row[iSolveTime] = 48;
          eventsRows.push(row);
        }
      }
    }
    const numDataRows = eventsRows.length - 1;
    const totalPuzzles = ALL_12_MODES.length * 10; // 120

    // Baseline ("before"): full getDataRange() across all 70 columns + O(P) sequential cache.put
    const baselineCellsRead = eventsRows.length * totalCols;
    const baselineCacheRpcs = totalPuzzles;

    // Optimized ("after"): projected 12-column batchGet + 1 batched putAll for recent window
    const mockV4 = makeMockSheetsV4(eventsRows);
    const optH = createGasHarness(eventsRows, {
      sheetsApi: mockV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    const optRes = optH.sandbox.runDailyBenchmarkRollup();
    const optimizedCellsRead =
      mockV4.getBatchGetCellsRead() + optH.sheets.get('Events').getCellsRead();
    const optimizedCacheRpcs =
      optH.cachePutAllCalls.length +
      optH.cachePutCalls.filter((c) => c.key.startsWith('daily_benchmark_v1_')).length;

    const cellReductionPct = ((baselineCellsRead - optimizedCellsRead) / baselineCellsRead) * 100;
    const rpcReductionPct = ((baselineCacheRpcs - optimizedCacheRpcs) / baselineCacheRpcs) * 100;

    // Verify identical Daily_Puzzle_Benchmarks rows and get_daily_benchmarks responses vs fallback
    const refH = createGasHarness(eventsRows, {
      enablePutAll: false,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
    });
    refH.sandbox.runDailyBenchmarkRollup();
    const optBenchRows = optH.sheets
      .get('Daily_Puzzle_Benchmarks')
      .getRows()
      .map((r) => r.slice(0, -1));
    const refBenchRows = refH.sheets
      .get('Daily_Puzzle_Benchmarks')
      .getRows()
      .map((r) => r.slice(0, -1));
    assert.deepStrictEqual(
      optBenchRows,
      refBenchRows,
      'Optimized projected rollup must produce identical Daily_Puzzle_Benchmarks rows'
    );
    const optSampleApi = JSON.parse(
      optH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '10' },
        })
        .getContent()
    );
    const refSampleApi = JSON.parse(
      refH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '10' },
        })
        .getContent()
    );
    delete optSampleApi.updatedAt;
    delete refSampleApi.updatedAt;
    assert.deepStrictEqual(
      optSampleApi,
      refSampleApi,
      'Optimized rollup must produce identical get_daily_benchmarks API responses'
    );

    assert.strictEqual(optRes.puzzleCount, totalPuzzles);
    assert.strictEqual(optimizedCellsRead, 12 * numDataRows);
    assert.ok(
      cellReductionPct >= 83.0,
      `Expected >= 83.0% cell reduction (71 -> 12 cols), got ${cellReductionPct.toFixed(1)}%`
    );
    assert.strictEqual(optimizedCacheRpcs, 1, 'Expected exactly 1 batched cache write RPC');
    assert.ok(
      rpcReductionPct >= 99.0,
      `Expected >= 99.0% cache RPC reduction (120 -> 1), got ${rpcReductionPct.toFixed(1)}%`
    );

    console.log(
      `✓ 8. Before/after benchmark: cells ${baselineCellsRead} -> ${optimizedCellsRead} (-${cellReductionPct.toFixed(1)}%), cache RPCs ${baselineCacheRpcs} -> ${optimizedCacheRpcs} (-${rpcReductionPct.toFixed(1)}%)`
    );
  }

  // ── Test 9: Same-day _p{today}.html permalinks (EN & ES) resolve as live in FootyModal ──
  {
    const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
    const probeH = createBrowserHarness({ pathname: '/games/passport_fc.html', lang: 'en' });
    const liveTodayNum = probeH.sandbox.FootyUI.getGamePuzzleNum('passport_fc');
    assert.ok(liveTodayNum > 10, `Expected liveTodayNum > 10, got ${liveTodayNum}`);

    const makeLiveBench = (puzzleNum) => ({
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum,
      sampleCount: 184,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 90, 5: 50, 4: 24, 0: 20 },
      slotPicks: {
        0: {
          total: 184,
          top: { name: 'Andy Robertson', pct: 68 },
          rates: { 'Andy Robertson': 68, 'Kieran Tierney': 4 },
        },
      },
    });

    // 9a. EN and ES same-day permalinks with window.IS_BACK_IN_TIME = false
    for (const { pathname, lang, expectedHeader } of [
      {
        pathname: `/games/passport_fc_p${liveTodayNum}.html`,
        lang: 'en',
        expectedHeader: "Today's Community",
      },
      {
        pathname: `/es/games/passport_fc_p${liveTodayNum}.html`,
        lang: 'es',
        expectedHeader: 'Comunidad de Hoy',
      },
    ]) {
      let benchmarkFetchCount = 0;
      const postedPayloads = [];
      const snapshotCalls = [];
      const h = createBrowserHarness({
        pathname,
        lang,
        includeKit: true,
        fetchImpl: (url, opts) => {
          if (String(url).includes('action=get_daily_benchmarks')) {
            benchmarkFetchCount += 1;
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve(makeLiveBench(liveTodayNum)),
            });
          }
          if (opts && opts.method === 'POST' && opts.body) {
            try {
              const parsed = JSON.parse(opts.body);
              if (Array.isArray(parsed.events)) postedPayloads.push(...parsed.events);
              else postedPayloads.push(parsed);
            } catch (_) {}
          }
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      });
      h.sandbox.IS_BACK_IN_TIME = false;
      h.sandbox.DAY_OFFSET = 0;
      h.sandbox.PUZZLE_NUMBER = liveTodayNum;
      h.localStore.set('playmaker_cookie_consent', 'granted');

      const origGetSnapshot = h.sandbox.FootyUI.FootyDailyProgress.getSnapshot;
      h.sandbox.FootyUI.FootyDailyProgress.getSnapshot = (opts) => {
        snapshotCalls.push(opts);
        return origGetSnapshot(opts);
      };

      const staticSummary = h.sandbox.FootyEngineKit.computeRaritySummary(
        [
          {
            slotKey: '0',
            name: 'Kieran Tierney',
            weight: 35,
            label: 'Scotland',
            candidates: ['Andy Robertson', 'Kieran Tierney'],
            weightStr: '84',
          },
        ],
        1,
        { buckets }
      );

      const modal = new h.sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      modal.show({
        gameId: 'passport_fc',
        puzzleNum: liveTodayNum,
        won: true,
        score: 1,
        maxScore: 1,
        streak: 2,
        slotPicks: { 0: 'Kieran Tierney' },
        ...staticSummary,
      });

      h.sandbox.FootyUI.flushAnalyticsBatch();
      await new Promise((r) => setTimeout(r, 25));

      assert.strictEqual(
        benchmarkFetchCount,
        1,
        `${pathname}: same-day permalink must call fetchDailyBenchmark`
      );
      const benchEl = h.elementsById.get('modal-community-benchmark');
      assert.ok(
        benchEl && !benchEl.classList.contains('hidden'),
        `${pathname}: #modal-community-benchmark must be visible`
      );
      assert.ok(
        benchEl.innerHTML.includes(expectedHeader),
        `${pathname}: expected localized header "${expectedHeader}"`
      );

      const gameEndPayload = postedPayloads.find((p) => p.eventName === 'game_end');
      assert.ok(gameEndPayload, `${pathname}: expected game_end analytics payload`);
      assert.strictEqual(
        gameEndPayload.slot_picks,
        JSON.stringify({ 0: 'Kieran Tierney' }),
        `${pathname}: same-day permalink must enable includeSlotPicks`
      );

      assert.ok(
        snapshotCalls.some((c) => c && c.excludeGameId === 'passport_fc'),
        `${pathname}: same-day permalink must pass excludeGameId to daily suggestions`
      );
      assert.strictEqual(h.consoleErrors.length, 0);
    }

    // 9b. Past permalink without window.IS_BACK_IN_TIME still falls back to meta.isBackInTime=true (archive)
    const oldNum = liveTodayNum - 3;
    let oldBenchFetches = 0;
    const oldPosted = [];
    const oldSnapshots = [];
    const oldH = createBrowserHarness({
      pathname: `/games/passport_fc_p${oldNum}.html`,
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          oldBenchFetches += 1;
          return Promise.resolve({ ok: true, json: () => Promise.resolve(makeLiveBench(oldNum)) });
        }
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) oldPosted.push(...parsed.events);
            else oldPosted.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    delete oldH.sandbox.IS_BACK_IN_TIME;
    oldH.sandbox.PUZZLE_NUMBER = oldNum;
    oldH.localStore.set('playmaker_cookie_consent', 'granted');
    const origOldSnapshot = oldH.sandbox.FootyUI.FootyDailyProgress.getSnapshot;
    oldH.sandbox.FootyUI.FootyDailyProgress.getSnapshot = (opts) => {
      oldSnapshots.push(opts);
      return origOldSnapshot(opts);
    };
    const oldModal = new oldH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    oldModal.show({
      gameId: 'passport_fc',
      puzzleNum: oldNum,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 1,
      slotPicks: { 0: 'Kieran Tierney' },
    });
    oldH.sandbox.FootyUI.flushAnalyticsBatch();
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(oldBenchFetches, 0, 'Past permalink must suppress fetchDailyBenchmark');
    const oldGameEnd = oldPosted.find((p) => p.eventName === 'game_end');
    assert.ok(oldGameEnd);
    assert.ok(!oldGameEnd.slot_picks, 'Past permalink must omit slot_picks');
    assert.strictEqual(
      oldSnapshots.some((c) => c && c.excludeGameId),
      false,
      'Past permalink must not exclude active game from daily suggestions'
    );
  }
  console.log(
    '✓ 9. Same-day _p{today}.html permalinks (EN & ES) enable benchmarks, slotPicks, and excludeGameId while past permalinks stay gated'
  );

  // ── Test 10: Two-step Sheets v4 miss reads, parity, fallbacks, and 120-row cell-read regression ──
  {
    const benchHeaders13 = [
      'Game ID',
      'Puzzle Number',
      'Sample Count',
      'Win Count',
      'Partial Count',
      'Loss Count',
      'Score Sum',
      'Max Score',
      'Solve Time Sum',
      'Solve Time Count',
      'Score Histogram JSON',
      'Slot Picks JSON',
      'Updated At',
    ];
    const benchHeaders12 = benchHeaders13.filter((h) => h !== 'Slot Picks JSON');

    const slotPicksJson = JSON.stringify({
      0: { total: 25, counts: { 'Andy Robertson': 18, 'Kieran Tierney': 7 } },
    });
    const histJson = JSON.stringify({ 6: 18, 4: 4, 0: 3 });

    const sampleBenchRows = [
      benchHeaders13,
      [
        'passport_fc',
        42,
        25,
        18,
        4,
        3,
        124,
        6,
        1120,
        22,
        histJson,
        slotPicksJson,
        '2026-12-26T00:00:00.000Z',
      ],
      [
        'club_connect',
        7,
        9,
        5,
        2,
        2,
        28,
        5,
        400,
        8,
        JSON.stringify({ 5: 5, 3: 2, 0: 2 }),
        '{}',
        '2026-12-26T00:00:00.000Z',
      ],
    ];

    // 10a. Sheets v4 two-step lookup vs SpreadsheetApp fallback parity (ready, not-ready, missing)
    const v4Mock = makeMockSheetsV4([], { getBenchmarksRows: sampleBenchRows });
    const v4H = createGasHarness([], {
      sheetsApi: v4Mock.api,
      initialBenchmarksRows: sampleBenchRows,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-v4-only' },
    });
    const fbH = createGasHarness([], {
      initialBenchmarksRows: sampleBenchRows,
    });

    // Ready row (sampleCount >= 20)
    const v4Ready = JSON.parse(
      v4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    const fbReady = JSON.parse(
      fbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.deepStrictEqual(
      v4Ready,
      fbReady,
      'Ready row must match exactly between v4 and fallback'
    );
    assert.strictEqual(v4Ready.ready, true);
    assert.strictEqual(v4Ready.sampleCount, 25);
    assert.ok(v4Ready.slotPicks && v4Ready.slotPicks['0'].top.name === 'Andy Robertson');
    assert.strictEqual(v4H.getSpreadsheetAppCalls(), 0, 'v4 hit must make 0 SpreadsheetApp calls');
    assert.strictEqual(v4Mock.benchBatchGetCalls.length, 1);
    assert.deepStrictEqual(Array.from(v4Mock.benchBatchGetCalls[0].opts.ranges), [
      "'Daily_Puzzle_Benchmarks'!1:1",
      "'Daily_Puzzle_Benchmarks'!A2:B",
    ]);
    assert.strictEqual(v4Mock.benchGetCalls.length, 1);
    assert.strictEqual(
      v4Mock.benchGetCalls[0].range,
      "'Daily_Puzzle_Benchmarks'!A2:M2",
      'v4 step 2 must fetch only the single matched row A2:M2'
    );
    assert.strictEqual(v4H.cacheStore.get('daily_benchmark_v1_passport_fc_42').ttl, 1200);
    assert.strictEqual(fbH.sheets.get('Daily_Puzzle_Benchmarks').getDataRangeCalls(), 0);

    // Not-ready row (sampleCount < 20)
    v4Mock.resetBenchMetrics();
    const v4Low = JSON.parse(
      v4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'club_connect', puzzleNum: '7' },
        })
        .getContent()
    );
    const fbLow = JSON.parse(
      fbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'club_connect', puzzleNum: '7' },
        })
        .getContent()
    );
    assert.deepStrictEqual(
      v4Low,
      fbLow,
      'Not-ready row must match exactly between v4 and fallback'
    );
    assert.strictEqual(v4Low.ready, false);
    assert.strictEqual(v4Low.sampleCount, 9);
    assert.strictEqual(v4H.getSpreadsheetAppCalls(), 0);
    assert.strictEqual(v4Mock.benchGetCalls.length, 1);
    assert.strictEqual(v4Mock.benchGetCalls[0].range, "'Daily_Puzzle_Benchmarks'!A3:M3");
    assert.strictEqual(v4H.cacheStore.get('daily_benchmark_v1_club_connect_7').ttl, 1200);

    // Missing row (no second RPC!)
    v4Mock.resetBenchMetrics();
    const v4Missing = JSON.parse(
      v4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'top_scorers', puzzleNum: '999' },
        })
        .getContent()
    );
    const fbMissing = JSON.parse(
      fbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'top_scorers', puzzleNum: '999' },
        })
        .getContent()
    );
    assert.deepStrictEqual(v4Missing, fbMissing, 'Missing row must match between v4 and fallback');
    assert.strictEqual(v4Missing.ready, false);
    assert.strictEqual(v4Missing.sampleCount, 0);
    assert.strictEqual(v4H.getSpreadsheetAppCalls(), 0);
    assert.strictEqual(v4Mock.benchBatchGetCalls.length, 1);
    assert.strictEqual(
      v4Mock.benchGetCalls.length,
      0,
      'Missing puzzle must NOT issue a second Values.get RPC'
    );
    assert.strictEqual(v4H.cacheStore.get('daily_benchmark_v1_top_scorers_999').ttl, 1200);

    // Legacy 12-column row (no Slot Picks JSON)
    const legacy12Rows = [
      benchHeaders12,
      ['passport_fc', 12, 30, 21, 6, 3, 150, 6, 1200, 24, histJson, '2026-10-01T00:00:00.000Z'],
    ];
    const legacyV4Mock = makeMockSheetsV4([], { getBenchmarksRows: legacy12Rows });
    const legacyV4H = createGasHarness([], {
      sheetsApi: legacyV4Mock.api,
      initialBenchmarksRows: legacy12Rows,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-legacy-12' },
    });
    const legacyFbH = createGasHarness([], { initialBenchmarksRows: legacy12Rows });
    const v4Legacy = JSON.parse(
      legacyV4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '12' },
        })
        .getContent()
    );
    const fbLegacy = JSON.parse(
      legacyFbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '12' },
        })
        .getContent()
    );
    assert.deepStrictEqual(v4Legacy, fbLegacy, 'Legacy 12-column row must match exactly');
    assert.strictEqual(v4Legacy.ready, true);
    assert.strictEqual(v4Legacy.sampleCount, 30);
    assert.strictEqual(v4Legacy.updatedAt, '2026-10-01T00:00:00.000Z');
    assert.strictEqual(v4Legacy.slotPicks, undefined);
    assert.strictEqual(legacyV4H.getSpreadsheetAppCalls(), 0);

    // 10b. Reordered columns (Game ID / Puzzle Number not in A:B) falls back cleanly
    const reorderedHeaders = [
      'Updated At',
      'Sample Count',
      'Game ID',
      'Puzzle Number',
      'Win Count',
      'Partial Count',
      'Loss Count',
      'Score Sum',
      'Max Score',
      'Solve Time Sum',
      'Solve Time Count',
      'Score Histogram JSON',
      'Slot Picks JSON',
    ];
    const reorderedRows = [
      reorderedHeaders,
      [
        '2026-12-26T00:00:00.000Z',
        25,
        'passport_fc',
        42,
        18,
        4,
        3,
        124,
        6,
        1120,
        22,
        histJson,
        slotPicksJson,
      ],
    ];
    const reorderedV4Mock = makeMockSheetsV4([], { getBenchmarksRows: reorderedRows });
    const reorderedH = createGasHarness([], {
      sheetsApi: reorderedV4Mock.api,
      initialBenchmarksRows: reorderedRows,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-reordered' },
    });
    const reorderedRes = JSON.parse(
      reorderedH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.deepStrictEqual(
      reorderedRes,
      v4Ready,
      'Reordered columns must fall back cleanly and preserve exact response parity'
    );
    assert.strictEqual(reorderedV4Mock.benchGetCalls.length, 0);
    assert.strictEqual(reorderedH.sheets.get('Daily_Puzzle_Benchmarks').getDataRangeCalls(), 0);

    // 10c. Sheets v4 error fallback (both existing sheet and missing sheet)
    const errV4Mock = makeMockSheetsV4([], {
      getBenchmarksRows: sampleBenchRows,
      failBenchmarksBatchGet: true,
    });
    const errWithSheetH = createGasHarness([], {
      sheetsApi: errV4Mock.api,
      initialBenchmarksRows: sampleBenchRows,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-v4-err' },
    });
    const errRecovered = JSON.parse(
      errWithSheetH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.deepStrictEqual(
      errRecovered,
      v4Ready,
      'Sheets v4 batchGet failure must fall back to targeted SpreadsheetApp read'
    );
    assert.strictEqual(errWithSheetH.getSpreadsheetAppCalls(), 1);
    assert.strictEqual(errWithSheetH.sheets.get('Daily_Puzzle_Benchmarks').getDataRangeCalls(), 0);

    const errMissingSheetH = createGasHarness([], {
      sheetsApi: makeMockSheetsV4([]).api, // no Daily_Puzzle_Benchmarks sheet -> v4 throws
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-no-tab' },
    });
    const missingTabRes = JSON.parse(
      errMissingSheetH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.strictEqual(missingTabRes.status, 'success');
    assert.strictEqual(missingTabRes.ready, false);
    assert.strictEqual(missingTabRes.sampleCount, 0);
    assert.strictEqual(
      errMissingSheetH.cacheStore.get('daily_benchmark_v1_passport_fc_42').ttl,
      1200
    );

    // 10d. Defensive getDataRange() fallback for minimal sheet mocks lacking getRange/getLastRow
    const minimalH = createGasHarness([]);
    minimalH.sheets.set('Daily_Puzzle_Benchmarks', {
      getDataRange: () => ({
        getValues: () => sampleBenchRows.map((r) => r.slice()),
      }),
    });
    const minimalRes = JSON.parse(
      minimalH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
        })
        .getContent()
    );
    assert.deepStrictEqual(
      minimalRes,
      v4Ready,
      'Minimal sheet mock without getRange/getLastRow must still work via getDataRange fallback'
    );

    // 10e. 120-row regression check: bounded cell reads vs full 121 * 13 = 1573 cells
    const rows120 = [benchHeaders13];
    for (const mode of ALL_12_MODES) {
      for (let p = 1; p <= 10; p++) {
        rows120.push([
          mode,
          p,
          25,
          18,
          4,
          3,
          124,
          6,
          1120,
          22,
          histJson,
          slotPicksJson,
          '2026-12-26T00:00:00.000Z',
        ]);
      }
    }
    const fullSheetCells = rows120.length * benchHeaders13.length; // 121 * 13 = 1573
    const expectedBoundedCells = benchHeaders13.length + 120 * 2 + benchHeaders13.length; // 13 + 240 + 13 = 266

    const regV4Mock = makeMockSheetsV4([], { getBenchmarksRows: rows120 });
    const regV4H = createGasHarness([], {
      sheetsApi: regV4Mock.api,
      initialBenchmarksRows: rows120,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-reg-120' },
    });
    const regV4Res = JSON.parse(
      regV4H.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'more_or_less', puzzleNum: '10' },
        })
        .getContent()
    );
    assert.strictEqual(regV4Res.ready, true);
    assert.strictEqual(regV4H.getSpreadsheetAppCalls(), 0);
    assert.strictEqual(
      regV4Mock.getBenchCellsRead(),
      expectedBoundedCells,
      `Sheets v4 cache miss on 120-row sheet must transfer ${expectedBoundedCells} cells instead of ${fullSheetCells}`
    );

    const regFbH = createGasHarness([], { initialBenchmarksRows: rows120 });
    const regFbRes = JSON.parse(
      regFbH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'more_or_less', puzzleNum: '10' },
        })
        .getContent()
    );
    assert.deepStrictEqual(regV4Res, regFbRes);
    assert.strictEqual(regFbH.sheets.get('Daily_Puzzle_Benchmarks').getDataRangeCalls(), 0);
    assert.strictEqual(
      regFbH.sheets.get('Daily_Puzzle_Benchmarks').getCellsRead(),
      expectedBoundedCells,
      `SpreadsheetApp fallback on 120-row sheet must transfer ${expectedBoundedCells} cells instead of ${fullSheetCells}`
    );
    const missReductionPct = ((fullSheetCells - expectedBoundedCells) / fullSheetCells) * 100;
    console.log(
      `✓ 10. Two-step Sheets v4 miss reads, parity, fallbacks & 120-row regression (${fullSheetCells} -> ${expectedBoundedCells} cells, -${missReductionPct.toFixed(1)}%, 0 SpreadsheetApp calls) passed`
    );
  }

  // ── Test 11: GAS buildEventsRow() Slot Picks & Is Live Rarity + client live rarity attribution ──
  {
    const gas = createGasHarness([]);
    const headerConfig = gas.sandbox.getEventsSheetHeaderConfig_();
    const defaultHeaders = headerConfig.defaultHeaders;
    const slotPicksCol = defaultHeaders.indexOf('Slot Picks');
    const stepCol = defaultHeaders.indexOf('Step');
    const livesCol = defaultHeaders.indexOf('Lives Left');
    const isLiveRarityCol = defaultHeaders.indexOf('Is Live Rarity');
    assert.ok(slotPicksCol >= 0, 'Expected Slot Picks in defaultHeaders');
    assert.ok(stepCol >= 0, 'Expected Step in defaultHeaders');
    assert.ok(livesCol >= 0, 'Expected Lives Left in defaultHeaders');
    assert.ok(isLiveRarityCol >= 0, 'Expected Is Live Rarity in defaultHeaders');

    const slotPicks = { 0: 'Kieran Tierney', 1: 'Andy Robertson' };
    const row = gas.sandbox.buildEventsRow(
      defaultHeaders,
      {
        eventName: 'game_end',
        gameId: 'passport_fc',
        puzzleNum: 101,
        score: 2,
        maxScore: 2,
        lives: 4,
        step: 'slot_1',
        slot_picks: slotPicks,
        is_live_rarity: true,
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(
      row[slotPicksCol],
      JSON.stringify(slotPicks),
      'buildEventsRow must persist serialized slot_picks JSON into Slot Picks column'
    );
    assert.strictEqual(row[stepCol], 'slot_1', 'buildEventsRow must persist step into Step column');
    assert.strictEqual(
      row[livesCol],
      4,
      'buildEventsRow must persist lives into Lives Left column'
    );
    assert.strictEqual(
      row[isLiveRarityCol],
      true,
      'buildEventsRow must persist is_live_rarity into Is Live Rarity column'
    );

    const falseRow = gas.sandbox.buildEventsRow(
      defaultHeaders,
      {
        eventName: 'community_benchmark_render',
        gameId: 'passport_fc',
        puzzleNum: 101,
        lives: 3,
        is_live_rarity: false,
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(
      falseRow[slotPicksCol],
      '',
      'Absent slot_picks must serialize to empty string'
    );
    assert.strictEqual(falseRow[livesCol], 3, 'Lives Left must remain 3');
    assert.strictEqual(
      falseRow[isLiveRarityCol],
      false,
      'buildEventsRow must preserve false boolean for Is Live Rarity'
    );

    // Client attribution: community_benchmark_render and share emit is_live_rarity (true on live upgrade, false on fallback)
    const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
    const liveBenchPayload = {
      status: 'success',
      ready: true,
      gameId: 'passport_fc',
      puzzleNum: 109,
      sampleCount: 184,
      winRate: 68,
      avgScore: 4.6,
      maxScore: 6,
      scoreHistogram: { 6: 90, 5: 50, 4: 24, 0: 20 },
      slotPicks: {
        0: {
          total: 184,
          top: { name: 'Andy Robertson', pct: 68 },
          rates: { 'Andy Robertson': 68, 'Kieran Tierney': 4 },
        },
      },
    };
    const postedLive = [];
    const gtagLive = [];
    const liveH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(liveBenchPayload) });
        }
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) postedLive.push(...parsed.events);
            else postedLive.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    liveH.localStore.set('playmaker_cookie_consent', 'granted');
    liveH.sandbox.gtag = (cmd, eventName, params) => {
      if (cmd === 'event') gtagLive.push({ eventName, params });
    };
    liveH.sandbox.navigator.clipboard = { writeText: () => Promise.resolve() };

    const summary = liveH.sandbox.FootyEngineKit.computeRaritySummary(
      [
        {
          slotKey: '0',
          name: 'Kieran Tierney',
          weight: 35,
          label: '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland',
          candidates: ['Andy Robertson', 'Kieran Tierney'],
          weightStr: '84',
        },
      ],
      1,
      { buckets }
    );
    const modalOpts = {
      gameId: 'passport_fc',
      puzzleNum: 109,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 3,
      slotPicks: { 0: 'Kieran Tierney' },
      ...summary,
    };
    const liveModal = new liveH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    liveModal.show(modalOpts);
    await new Promise((r) => setTimeout(r, 25));

    // Trigger share after live upgrade (opts.isLiveRarity === true)
    await liveH.sandbox.FootyUI.share(modalOpts);
    await new Promise((r) => setTimeout(r, 10));
    liveH.sandbox.FootyUI.flushAnalyticsBatch();

    const benchRenderGas = postedLive.find((e) => e.eventName === 'community_benchmark_render');
    assert.ok(benchRenderGas, 'Expected community_benchmark_render GAS event');
    assert.strictEqual(
      benchRenderGas.is_live_rarity,
      true,
      'community_benchmark_render must emit is_live_rarity=true after live upgrade'
    );
    const benchRenderGa4 = gtagLive.find((e) => e.eventName === 'community_benchmark_render');
    assert.ok(benchRenderGa4 && benchRenderGa4.params.is_live_rarity === true);

    const liveShareGas = postedLive.find((e) => e.eventName === 'share');
    assert.ok(liveShareGas, 'Expected live rarity share GAS event');
    assert.strictEqual(
      liveShareGas.is_live_rarity,
      true,
      'Live rarity share must emit is_live_rarity=true'
    );

    // Low-sample fallback: community_benchmark_render and share emit is_live_rarity=false
    const postedLow = [];
    const lowH = createBrowserHarness({
      pathname: '/games/passport_fc.html',
      lang: 'en',
      includeKit: true,
      fetchImpl: (url, opts) => {
        if (String(url).includes('action=get_daily_benchmarks')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({ status: 'success', ready: false, sampleCount: 5, minSample: 20 }),
          });
        }
        if (opts && opts.method === 'POST' && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (Array.isArray(parsed.events)) postedLow.push(...parsed.events);
            else postedLow.push(parsed);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
    });
    lowH.localStore.set('playmaker_cookie_consent', 'granted');
    lowH.sandbox.navigator.clipboard = { writeText: () => Promise.resolve() };
    const lowModalOpts = {
      isRestore: true,
      gameId: 'passport_fc',
      puzzleNum: 109,
      won: true,
      score: 1,
      maxScore: 1,
      streak: 1,
      ...summary,
    };
    const lowModal = new lowH.sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    lowModal.show(lowModalOpts);
    await new Promise((r) => setTimeout(r, 25));
    await lowH.sandbox.FootyUI.share(lowModalOpts);
    await new Promise((r) => setTimeout(r, 10));
    lowH.sandbox.FootyUI.flushAnalyticsBatch();
    const lowBenchRender = postedLow.find((e) => e.eventName === 'community_benchmark_render');
    assert.ok(lowBenchRender, 'Expected low-sample community_benchmark_render GAS event');
    assert.strictEqual(
      lowBenchRender.is_live_rarity,
      false,
      'Low-sample community_benchmark_render must emit is_live_rarity=false'
    );
    const lowShareGas = postedLow.find((e) => e.eventName === 'share');
    assert.ok(lowShareGas, 'Expected static fallback share GAS event');
    assert.strictEqual(
      lowShareGas.is_live_rarity,
      false,
      'Static fallback share must emit is_live_rarity=false'
    );
  }
  console.log(
    '✓ 11. GAS buildEventsRow Slot Picks & Is Live Rarity mapping and client live rarity attribution passed'
  );

  // ── Test 12: In-place overwrite-then-trim, mid-write failure retention, and empty-sheet cache guard ──
  {
    const eventHeaders = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
    ];
    const makePlay = (game, puzzleNum) => [
      '2026-12-26T10:00:00Z',
      'game_end',
      game,
      puzzleNum,
      6,
      6,
      true,
      'win',
      45,
      false,
      false,
      '',
    ];

    // 12a. Overwrite-then-trim, single setValues call, conditional header styling, and zero-row cleanup
    const initialEvents = [
      eventHeaders,
      makePlay('passport_fc', 1),
      makePlay('club_connect', 2),
      makePlay('top_scorers', 3),
    ];
    const h = createGasHarness(initialEvents);
    h.sandbox.runDailyBenchmarkRollup();

    const benchSheet = h.sheets.get('Daily_Puzzle_Benchmarks');
    assert.ok(benchSheet, 'Daily_Puzzle_Benchmarks sheet must be created');
    assert.strictEqual(
      benchSheet.getClearContentsCalls(),
      0,
      'runDailyBenchmarkRollup must never call clearContents()'
    );
    assert.strictEqual(
      benchSheet.getSetValuesCalls().length,
      1,
      'Initial rollup must write header and data rows in one setValues() call'
    );
    assert.deepStrictEqual(benchSheet.getSetValuesCalls()[0], {
      row: 1,
      col: 1,
      numRows: 4,
      numCols: 13,
    });
    assert.strictEqual(
      benchSheet.getStyleCalls(),
      1,
      'New Daily_Puzzle_Benchmarks sheet must style row 1 once'
    );
    assert.strictEqual(benchSheet.getDeleteRowsCalls().length, 0);
    assert.strictEqual(benchSheet.getRows().length, 4);

    // Shrink dataset from 3 puzzles to 1 puzzle:
    // Default non-incremental run preserves older puzzles; opt-in destructiveReplace overwrites and trims trailing rows
    h.sheets.set('Events', createMockSheet('Events', [eventHeaders, makePlay('passport_fc', 1)]));
    h.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(
      benchSheet.getRows().length,
      4,
      'Default non-incremental rollup must preserve historical rows absent from Events'
    );
    assert.strictEqual(benchSheet.getDeleteRowsCalls().length, 0);

    const setValuesBeforeDestructive = benchSheet.getSetValuesCalls().length;
    h.sandbox.runDailyBenchmarkRollup({ destructiveReplace: true });
    assert.strictEqual(benchSheet.getClearContentsCalls(), 0);
    assert.strictEqual(benchSheet.getSetValuesCalls().length, setValuesBeforeDestructive + 1);
    assert.deepStrictEqual(benchSheet.getSetValuesCalls().slice(-1)[0], {
      row: 1,
      col: 1,
      numRows: 2,
      numCols: 13,
    });
    assert.deepStrictEqual(
      benchSheet.getDeleteRowsCalls(),
      [{ rowPosition: 3, howMany: 2 }],
      'Destructive shrinking rollup must trim only excess trailing rows after setValues succeeds'
    );
    assert.strictEqual(
      benchSheet.getStyleCalls(),
      1,
      'Matching header row must not trigger redundant styleHeaderRange_ RPCs'
    );
    assert.strictEqual(benchSheet.getRows().length, 2);
    assert.strictEqual(benchSheet.getRows()[1][0], 'passport_fc');

    // Header mismatch re-triggers styling
    benchSheet.getRange(1, 1, 1, 1).setValues([['Legacy Game ID']]);
    const styleBeforeMismatch = benchSheet.getStyleCalls();
    h.sandbox.runDailyBenchmarkRollup();
    assert.strictEqual(
      benchSheet.getStyleCalls(),
      styleBeforeMismatch + 1,
      'Header mismatch must re-apply styleHeaderRange_'
    );

    // Zero-row rollup with destructiveReplace keeps row 1 headers intact and trims row 2+
    h.sheets.set('Events', createMockSheet('Events', [eventHeaders]));
    h.sandbox.runDailyBenchmarkRollup({ destructiveReplace: true });
    assert.strictEqual(benchSheet.getClearContentsCalls(), 0);
    assert.strictEqual(
      benchSheet.getRows().length,
      1,
      'Zero-row rollup must keep row 1 headers and remove stale data rows'
    );
    assert.strictEqual(benchSheet.getRows()[0][0], 'Game ID');
    assert.deepStrictEqual(
      benchSheet.getDeleteRowsCalls().slice(-1)[0],
      { rowPosition: 2, howMany: 1 },
      'Zero-row rollup must delete rows starting from row 2'
    );

    // 12b. Mid-write setValues failure leaves prior Daily_Puzzle_Benchmarks contents intact
    const priorRows = [
      [
        'Game ID',
        'Puzzle Number',
        'Sample Count',
        'Win Count',
        'Partial Count',
        'Loss Count',
        'Score Sum',
        'Max Score',
        'Solve Time Sum',
        'Solve Time Count',
        'Score Histogram JSON',
        'Slot Picks JSON',
        'Updated At',
      ],
      ['passport_fc', 42, 25, 18, 4, 3, 124, 6, 1120, 22, '{"6":18}', '{}', '2026-12-26T00:00:00Z'],
    ];
    const failH = createGasHarness([eventHeaders, makePlay('club_connect', 9)], {
      initialBenchmarksRows: priorRows,
    });
    const failSheet = failH.sheets.get('Daily_Puzzle_Benchmarks');
    failSheet.setFailNextSetValues(new Error('Simulated transient Sheets RPC timeout'));
    assert.throws(
      () => failH.sandbox.runDailyBenchmarkRollup(),
      /Simulated transient Sheets RPC timeout/
    );
    assert.strictEqual(failSheet.getClearContentsCalls(), 0);
    assert.strictEqual(failSheet.getDeleteRowsCalls().length, 0);
    assert.deepStrictEqual(
      failSheet.getRows(),
      priorRows,
      'Simulated setValues failure must leave prior Daily_Puzzle_Benchmarks rows intact'
    );

    // 12c. Empty/headerless sheet cache guard (Sheets v4 & SpreadsheetApp fallback)
    const emptyCases = [
      { label: 'blank sheet', rows: [] },
      {
        label: 'headerless sheet',
        rows: [
          ['passport_fc', 42, 25, 18, 4, 3, 124, 6, 1120, 22, '{}', '{}', '2026-12-26T00:00:00Z'],
          ['club_connect', 7, 12, 8, 2, 2, 50, 6, 400, 10, '{}', '{}', '2026-12-26T00:00:00Z'],
        ],
      },
      {
        label: 'header-only sheet (0 data rows)',
        rows: [priorRows[0]],
      },
    ];
    for (const tc of emptyCases) {
      // Sheets v4 path
      const v4EmptyMock = makeMockSheetsV4([], { getBenchmarksRows: tc.rows });
      const v4EmptyH = createGasHarness([], {
        sheetsApi: v4EmptyMock.api,
        initialBenchmarksRows: tc.rows,
        initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-empty-v4' },
      });
      const v4EmptyRes = JSON.parse(
        v4EmptyH.sandbox
          .doGet({
            parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
          })
          .getContent()
      );
      assert.strictEqual(v4EmptyRes.status, 'success');
      assert.strictEqual(v4EmptyRes.ready, false, `v4 ${tc.label} must return ready: false`);
      assert.strictEqual(
        v4EmptyH.cacheStore.has('daily_benchmark_v1_passport_fc_42'),
        false,
        `v4 ${tc.label} must not store a 1200-second entry in ScriptCache`
      );

      // SpreadsheetApp fallback path
      const fbEmptyH = createGasHarness([], { initialBenchmarksRows: tc.rows });
      const fbEmptyRes = JSON.parse(
        fbEmptyH.sandbox
          .doGet({
            parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
          })
          .getContent()
      );
      assert.strictEqual(fbEmptyRes.status, 'success');
      assert.strictEqual(fbEmptyRes.ready, false, `fallback ${tc.label} must return ready: false`);
      assert.strictEqual(
        fbEmptyH.cacheStore.has('daily_benchmark_v1_passport_fc_42'),
        false,
        `fallback ${tc.label} must not store a 1200-second entry in ScriptCache`
      );
    }

    // Minimal getDataRange()-only mock with blank or headerless data must also skip caching
    for (const minimalRows of [[], [['passport_fc', 42, 25]]]) {
      const minEmptyH = createGasHarness([]);
      minEmptyH.sheets.set('Daily_Puzzle_Benchmarks', {
        getDataRange: () => ({
          getValues: () => minimalRows.map((r) => r.slice()),
        }),
      });
      const minRes = JSON.parse(
        minEmptyH.sandbox
          .doGet({
            parameter: { action: 'get_daily_benchmarks', gameId: 'passport_fc', puzzleNum: '42' },
          })
          .getContent()
      );
      assert.strictEqual(minRes.ready, false);
      assert.strictEqual(minEmptyH.cacheStore.has('daily_benchmark_v1_passport_fc_42'), false);
    }

    // Populated sheet with < 20 samples still returns ready: false and caches normally for 1200s
    const lowSampleRows = [
      priorRows[0],
      ['club_connect', 7, 12, 8, 2, 2, 50, 6, 400, 10, '{"6":4}', '{}', '2026-12-26T00:00:00Z'],
    ];
    const lowSampleV4 = makeMockSheetsV4([], { getBenchmarksRows: lowSampleRows });
    const lowSampleH = createGasHarness([], {
      sheetsApi: lowSampleV4.api,
      initialBenchmarksRows: lowSampleRows,
      initialProperties: { SHEET_SPREADSHEET_ID: 'sheet-low-sample' },
    });
    const lowSampleRes = JSON.parse(
      lowSampleH.sandbox
        .doGet({
          parameter: { action: 'get_daily_benchmarks', gameId: 'club_connect', puzzleNum: '7' },
        })
        .getContent()
    );
    assert.strictEqual(lowSampleRes.ready, false);
    assert.strictEqual(lowSampleRes.sampleCount, 12);
    assert.strictEqual(
      lowSampleH.cacheStore.get('daily_benchmark_v1_club_connect_7').ttl,
      1200,
      'Populated sheet with < 20 samples must still cache normally for 1200 seconds'
    );
  }
  console.log(
    '✓ 12. In-place overwrite-then-trim, mid-write failure retention, and empty-sheet cache guard passed'
  );

  // ── Test 13: Watermarked incremental rollup, targeted upserts, no-op, invalidation & recovery ──
  {
    const eventHeaders = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
      'Slot Picks',
    ];
    const makeRow = ({
      ts = '2026-12-26T10:00:00.000Z',
      event = 'game_end',
      game = 'passport_fc',
      puzzle = 101,
      score = 6,
      maxScore = 6,
      won = true,
      outcome = 'win',
      solveTime = 45,
      backInTime = false,
      replay = false,
      league = '',
      slotPicks = '',
    } = {}) => [
      ts,
      event,
      game,
      puzzle,
      score,
      maxScore,
      won,
      outcome,
      solveTime,
      backInTime,
      replay,
      league,
      slotPicks,
    ];

    const initialEvents = [
      eventHeaders,
      makeRow({
        ts: '2026-12-26T09:00:00.000Z',
        game: 'passport_fc',
        puzzle: 101,
        score: 6,
        solveTime: 30,
        slotPicks: JSON.stringify({ s1: ['Messi'] }),
      }),
      makeRow({
        ts: '2026-12-26T09:05:00.000Z',
        game: 'passport_fc',
        puzzle: 101,
        score: 4,
        won: false,
        outcome: 'partial',
        solveTime: 60,
        slotPicks: JSON.stringify({ s1: ['Ronaldo'] }),
      }),
      makeRow({
        ts: '2026-12-26T09:10:00.000Z',
        game: 'club_connect',
        puzzle: 50,
        score: 3,
        maxScore: 5,
        won: false,
        outcome: 'loss',
        solveTime: 90,
      }),
    ];

    // 13a. Incremental two-step parity in Sheets v4 (batchGet / batchUpdate / append) AND SpreadsheetApp fallback
    for (const mode of ['v4', 'fallback']) {
      const mockV4 = mode === 'v4' ? makeMockSheetsV4(initialEvents, { enableWrites: true }) : null;
      const h = createGasHarness(initialEvents, {
        sheetsApi: mockV4 ? mockV4.api : null,
        spreadsheetId: `sheet-inc-${mode}`,
      });
      if (mockV4) mockV4.bindSheets(h.sheets);

      const run1 = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(run1.partial, false);
      assert.strictEqual(run1.incremental, false);
      assert.strictEqual(run1.watermark, 4);
      assert.strictEqual(h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'), '4');
      const meta1 = JSON.parse(h.propsStore.get('DAILY_BENCHMARK_ROLLUP_WATERMARK_V1'));
      assert.strictEqual(meta1.lastProcessedRow, 4);
      assert.strictEqual(meta1.boundaryTimestamp, '2026-12-26T09:10:00.000Z');
      assert.strictEqual(meta1.boundaryEventName, 'game_end');
      assert.strictEqual(meta1.schemaVersion, 1);
      assert.ok(meta1.updatedAt);

      // 13b. Quiet window no-op: zero Events data reads, zero Daily_Puzzle_Benchmarks writes, zero locks, zero clearContents
      const evSheet = h.sheets.get('Events');
      const benchSheet = h.sheets.get('Daily_Puzzle_Benchmarks');
      const evReadsBeforeNoOp = evSheet.getReadCount();
      const v4BatchGetsBeforeNoOp = mockV4 ? mockV4.batchGetCalls.length : 0;
      const v4UpdatesBeforeNoOp = mockV4 ? mockV4.batchUpdateCalls.length : 0;
      const v4AppendsBeforeNoOp = mockV4 ? mockV4.appendCalls.length : 0;
      const setValsBeforeNoOp = benchSheet.getSetValuesCalls().length;
      const locksBeforeNoOp = h.getDocumentLockCalls();

      const noOpRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(noOpRes.noOp, true, `${mode}: quiet window must return noOp: true`);
      assert.strictEqual(noOpRes.puzzleCount, 2);
      assert.strictEqual(
        evSheet.getReadCount(),
        evReadsBeforeNoOp,
        `${mode}: quiet window must issue 0 Events reads`
      );
      if (mockV4) {
        assert.strictEqual(
          mockV4.batchGetCalls.length,
          v4BatchGetsBeforeNoOp,
          'v4 quiet window must issue 0 batchGet calls'
        );
        assert.strictEqual(mockV4.batchUpdateCalls.length, v4UpdatesBeforeNoOp);
        assert.strictEqual(mockV4.appendCalls.length, v4AppendsBeforeNoOp);
      }
      assert.strictEqual(
        benchSheet.getSetValuesCalls().length,
        setValsBeforeNoOp,
        `${mode}: quiet window must issue 0 Daily_Puzzle_Benchmarks writes`
      );
      assert.strictEqual(
        h.getDocumentLockCalls(),
        locksBeforeNoOp,
        `${mode}: quiet window must not acquire DocumentLock`
      );
      assert.strictEqual(benchSheet.getClearContentsCalls(), 0);

      // Append 2 new Events rows (1 touching existing passport_fc #101, 1 new top_scorers #77)
      evSheet.appendRawRow(
        makeRow({
          ts: '2026-12-26T10:15:00.000Z',
          game: 'passport_fc',
          puzzle: 101,
          score: 6,
          solveTime: 40,
          slotPicks: JSON.stringify({ s1: ['Messi'] }),
        })
      );
      evSheet.appendRawRow(
        makeRow({
          ts: '2026-12-26T10:20:00.000Z',
          game: 'top_scorers',
          puzzle: 77,
          score: 9,
          maxScore: 10,
          won: false,
          outcome: 'partial',
          solveTime: 55,
        })
      );

      const evRangeCallsBeforeRun2 = evSheet.getRangeReadCalls().length;
      const v4BatchGetsBeforeRun2 = mockV4 ? mockV4.batchGetCalls.length : 0;
      const setValsBeforeRun2 = benchSheet.getSetValuesCalls().length;

      const run2 = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(run2.incremental, true, `${mode}: run 2 must be incremental`);
      assert.strictEqual(run2.noOp, false);
      assert.strictEqual(run2.watermark, 6);
      assert.strictEqual(run2.updatedRows, 1);
      assert.strictEqual(run2.appendedRows, 1);
      assert.strictEqual(run2.puzzleCount, 3);
      assert.strictEqual(evSheet.getDataRangeCalls(), 0, `${mode}: never call Events.getDataRange`);
      assert.strictEqual(
        benchSheet.getDataRangeCalls(),
        0,
        `${mode}: never call Daily_Puzzle_Benchmarks.getDataRange`
      );
      assert.strictEqual(
        benchSheet.getClearContentsCalls(),
        0,
        `${mode}: never call clearContents during incremental update`
      );

      // Regression guard: row 2 MUST NOT be rescanned on incremental run
      if (mockV4) {
        const evDeltaCall = mockV4.batchGetCalls[v4BatchGetsBeforeRun2];
        assert.ok(evDeltaCall, 'v4 incremental run must issue Events batchGet');
        for (const r of evDeltaCall.opts.ranges) {
          assert.ok(
            /![A-Z]+5:[A-Z]+6$/.test(r),
            `v4 incremental run must read rows 5..6 only, got ${r}`
          );
          assert.ok(!/![A-Z]+2:/.test(r), `v4 incremental run must never rescan row 2, got ${r}`);
        }
        assert.strictEqual(
          mockV4.batchUpdateCalls.length,
          1,
          'v4 incremental run must update touched row via Values.batchUpdate'
        );
        assert.strictEqual(
          mockV4.appendCalls.length,
          1,
          'v4 incremental run must append new puzzle row via Values.append'
        );
      } else {
        const newEvRangeCalls = evSheet.getRangeReadCalls().slice(evRangeCallsBeforeRun2);
        const multiRowCalls = newEvRangeCalls.filter((c) => c.numRows > 1);
        assert.ok(multiRowCalls.length > 0);
        for (const c of multiRowCalls) {
          assert.strictEqual(c.row, 5, 'Fallback incremental run must start at row 5, never row 2');
          assert.strictEqual(c.numRows, 2);
        }
        const newSetValCalls = benchSheet.getSetValuesCalls().slice(setValsBeforeRun2);
        assert.strictEqual(
          newSetValCalls.length,
          2,
          'Fallback incremental run must only write 1 updated row + 1 appended row'
        );
        assert.strictEqual(newSetValCalls[0].numRows, 1);
        assert.strictEqual(newSetValCalls[1].numRows, 1);
      }

      // Exact parity comparison against a fresh full rebuild
      const fullH = createGasHarness(evSheet.getRows());
      fullH.sandbox.runDailyBenchmarkRollup();
      const sortByKey = (rows) =>
        rows
          .slice(1)
          .map((r) => r.slice(0, 12))
          .sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : Number(a[1]) - Number(b[1])));
      assert.deepStrictEqual(
        JSON.parse(JSON.stringify(sortByKey(benchSheet.getRows()))),
        JSON.parse(
          JSON.stringify(sortByKey(fullH.sheets.get('Daily_Puzzle_Benchmarks').getRows()))
        ),
        `${mode}: incremental totals, histograms, and slotPicks must match full rebuild identically`
      );
    }

    // 13c. Watermark invalidation & automatic full rebuild (truncation, boundary mutation, cleared summary)
    {
      const h = createGasHarness(initialEvents);
      h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'), '4');

      // (i) Mutating boundary row timestamp + appending a new row triggers full rebuild
      const evSheet = h.sheets.get('Events');
      evSheet.setCellValue(4, 0, '2026-12-26T09:10:01.000Z');
      evSheet.appendRawRow(
        makeRow({ ts: '2026-12-26T11:00:00.000Z', game: 'passport_fc', puzzle: 101, score: 5 })
      );
      const mutTsRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(
        mutTsRes.incremental,
        false,
        'Mutating boundary timestamp must automatically trigger a full rebuild'
      );
      assert.strictEqual(mutTsRes.watermark, 5);

      // (ii) Mutating boundary row event name + appending a new row triggers full rebuild
      evSheet.setCellValue(5, 1, 'page_view');
      evSheet.appendRawRow(
        makeRow({ ts: '2026-12-26T11:05:00.000Z', game: 'passport_fc', puzzle: 101, score: 6 })
      );
      const mutEvRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(
        mutEvRes.incremental,
        false,
        'Mutating boundary event name must automatically trigger a full rebuild'
      );
      assert.strictEqual(mutEvRes.watermark, 6);

      // (iii) Clearing Daily_Puzzle_Benchmarks triggers full rebuild
      const benchSheet = h.sheets.get('Daily_Puzzle_Benchmarks');
      benchSheet.clearContents();
      const clearedRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(
        clearedRes.incremental,
        false,
        'Clearing Daily_Puzzle_Benchmarks must automatically trigger a full rebuild'
      );
      assert.strictEqual(clearedRes.watermark, 6);

      // (iv) Truncating Events below lastProcessedRow triggers full rebuild and resets watermark
      h.sheets.set('Events', createMockSheet('Events', initialEvents.slice(0, 3)));
      const truncRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(
        truncRes.incremental,
        false,
        'Truncating Events below watermark must automatically trigger a full rebuild'
      );
      assert.strictEqual(truncRes.watermark, 3);
      assert.strictEqual(h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'), '3');
    }

    // 13d. Failure safety: lock timeout & mid-write batchUpdate error must NOT advance watermark
    {
      const mockV4 = makeMockSheetsV4(initialEvents, { enableWrites: true });
      const h = createGasHarness(initialEvents, {
        sheetsApi: mockV4.api,
        spreadsheetId: 'sheet-fail-safe',
      });
      mockV4.bindSheets(h.sheets);
      h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'), '4');

      h.sheets
        .get('Events')
        .appendRawRow(
          makeRow({ ts: '2026-12-26T12:00:00.000Z', game: 'passport_fc', puzzle: 101, score: 6 })
        );

      // Lock timeout must not advance watermark
      h.setLockShouldAcquire(false);
      const lockFail = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(lockFail.skipped, true);
      assert.strictEqual(lockFail.reason, 'lock_timeout');
      assert.strictEqual(
        h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'),
        '4',
        'Lock timeout must not advance watermark'
      );

      // Mid-write batchUpdate error must not advance watermark
      h.setLockShouldAcquire(true);
      mockV4.setFailNextBatchUpdate(new Error('Simulated v4 batchUpdate failure'));
      assert.throws(() => h.sandbox.runDailyBenchmarkRollup(), /Simulated v4 batchUpdate failure/);
      assert.strictEqual(
        h.propsStore.get('BENCHMARK_ROLLUP_EVENTS_WATERMARK'),
        '4',
        'Failed sheet write must not advance watermark'
      );

      // Retry succeeds cleanly without skipping row 5
      const retryRes = h.sandbox.runDailyBenchmarkRollup();
      assert.strictEqual(retryRes.incremental, true);
      assert.strictEqual(retryRes.watermark, 5);
      const p101Row = h.sheets
        .get('Daily_Puzzle_Benchmarks')
        .getRows()
        .find((r) => r[0] === 'passport_fc' && Number(r[1]) === 101);
      assert.strictEqual(Number(p101Row[2]), 3, 'Retry must include row 5 cleanly');
    }

    // 13e. onOpen menu registration & rebuildDailyBenchmarksFull() operator recovery
    {
      const h = createGasHarness(initialEvents);
      h.sandbox.onOpen();
      assert.ok(
        h.menuItems.some(
          (item) =>
            item.menu === 'Playmaker Analytics' &&
            item.label === 'Rebuild Daily Benchmarks (Full)' &&
            item.fnName === 'rebuildDailyBenchmarksFull'
        ),
        'onOpen() must register Rebuild Daily Benchmarks (Full) in Playmaker Analytics menu'
      );

      h.sandbox.runDailyBenchmarkRollup();
      const rebuildRes = h.sandbox.rebuildDailyBenchmarksFull();
      assert.strictEqual(
        rebuildRes.incremental,
        false,
        'rebuildDailyBenchmarksFull() must force a full rebuild even when watermark is current'
      );
      assert.strictEqual(rebuildRes.watermark, 4);
    }
  }
  console.log(
    '✓ 13. Incremental watermarked scan, targeted v4/fallback upserts, no-op, invalidation, failure safety, and full rebuild menu passed'
  );

  // ── Test 14: Before-and-after synthetic benchmark (50,000+ Events rows + 20 delta rows) ──
  {
    const eventHeaders = [
      'Timestamp',
      'Event',
      'Game',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time Sec',
      'Back in Time',
      'Is Replay',
      'League ID',
      'Slot Picks',
    ];
    const HISTORICAL_ROWS = 50000;
    const DELTA_ROWS = 20;
    const rows = new Array(HISTORICAL_ROWS + 1);
    rows[0] = eventHeaders;
    for (let i = 0; i < HISTORICAL_ROWS; i++) {
      const game = ALL_12_MODES[i % ALL_12_MODES.length];
      const puzzle = 1 + (i % 500);
      const score = 4 + (i % 3);
      rows[i + 1] = [
        '2026-12-20T00:00:00.000Z',
        'game_end',
        game,
        puzzle,
        score,
        6,
        score === 6,
        score === 6 ? 'win' : 'partial',
        30 + (i % 40),
        false,
        false,
        '',
        '',
      ];
    }

    const mockV4 = makeMockSheetsV4(rows, { enableWrites: true });
    const h = createGasHarness(rows, {
      sheetsApi: mockV4.api,
      initialCache: { sheet_headers_v17_events: JSON.stringify(eventHeaders) },
      spreadsheetId: 'sheet-bench-50k',
    });
    mockV4.bindSheets(h.sheets);

    // Baseline: full-history rebuild over 50,000 Events rows
    const t0Full = Date.now();
    const fullRes = h.sandbox.runDailyBenchmarkRollup();
    const fullMs = Date.now() - t0Full;
    const fullEventsCellsRead = mockV4.getBatchGetCellsRead();
    const fullEventsRowsRead = Math.round(fullEventsCellsRead / 12);
    const fullWriteRows = fullRes.puzzleCount;

    // Append 20 new delta rows touching 2 existing puzzles + 1 new puzzle
    const evSheet = h.sheets.get('Events');
    for (let d = 0; d < DELTA_ROWS; d++) {
      const puzzle = d < 10 ? 1 : d < 18 ? 2 : 999;
      evSheet.appendRawRow([
        `2026-12-27T00:${String(d).padStart(2, '0')}:00.000Z`,
        'game_end',
        'top_transfers',
        puzzle,
        6,
        6,
        true,
        'win',
        35,
        false,
        false,
        '',
        '',
      ]);
    }

    const cellsBeforeDelta = mockV4.getBatchGetCellsRead();
    const t0Inc = Date.now();
    const incRes = h.sandbox.runDailyBenchmarkRollup();
    const incMs = Date.now() - t0Inc;
    const incEventsCellsRead = mockV4.getBatchGetCellsRead() - cellsBeforeDelta;
    const incEventsRowsRead = Math.round(incEventsCellsRead / 12);
    const incWriteRows = incRes.updatedRows + incRes.appendedRows;

    assert.strictEqual(incRes.incremental, true);
    assert.strictEqual(fullEventsRowsRead, HISTORICAL_ROWS);
    assert.strictEqual(
      incEventsRowsRead,
      DELTA_ROWS,
      'Incremental run must read only the 20 newly appended Events rows'
    );
    assert.ok(
      incWriteRows <= 3,
      `Incremental run must write only touched puzzles (<= 3), got ${incWriteRows}`
    );
    assert.ok(
      fullWriteRows >= 500,
      `Full rebuild wrote ${fullWriteRows} puzzle rows vs incremental ${incWriteRows}`
    );
    assert.strictEqual(h.sheets.get('Events').getDataRangeCalls(), 0);
    assert.strictEqual(h.sheets.get('Daily_Puzzle_Benchmarks').getDataRangeCalls(), 0);
    assert.strictEqual(h.sheets.get('Daily_Puzzle_Benchmarks').getClearContentsCalls(), 0);

    console.log(
      `✓ 14. 50,000-row benchmark passed — Full: read=${fullEventsRowsRead} rows, write=${fullWriteRows} rows, time=${fullMs}ms | Incremental (+${DELTA_ROWS} delta): read=${incEventsRowsRead} rows, write=${incWriteRows} rows, time=${incMs}ms`
    );
  }

  // ── Test 15: Cached get_daily_benchmarks bypasses ScriptLock; client sends participantId ──
  {
    const seedRows = [
      [
        'Timestamp',
        'Event',
        'Game ID',
        'Puzzle Number',
        'Score',
        'Max Score',
        'Won',
        'Outcome',
        'Solve Time Sec',
        'Back In Time',
        'Is Replay',
        'League ID',
        'Visitor ID',
      ],
    ];
    for (let i = 0; i < 25; i++) {
      seedRows.push([
        `2026-12-27T00:${String(i).padStart(2, '0')}:00.000Z`,
        'game_end',
        'passport_fc',
        42,
        i < 20 ? 6 : 2,
        6,
        i < 20,
        i < 20 ? 'win' : 'loss',
        45,
        false,
        false,
        '',
        '',
      ]);
    }
    const { sandbox, sheets, cacheStore } = createGasHarness(seedRows);
    sandbox.runDailyBenchmarkRollup();
    cacheStore.clear();
    const benchSheet = sheets.get('Daily_Puzzle_Benchmarks');

    let scriptLockCalls = 0;
    let allowScriptLock = true;
    sandbox.LockService.getScriptLock = () => {
      scriptLockCalls += 1;
      return {
        tryLock: () => allowScriptLock,
        releaseLock: () => {},
      };
    };

    // 1. Cold cache miss populates ScriptCache and acquires ScriptLock once for rate limiting
    const missRes = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'passport_fc',
            puzzleNum: '42',
            participantId: 'p_cache_hit_bench_1',
          },
        })
        .getContent()
    );
    assert.strictEqual(missRes.status, 'success');
    assert.strictEqual(missRes.ready, true);
    assert.strictEqual(missRes.sampleCount, 25);
    assert.strictEqual(scriptLockCalls, 1, 'Cold cache miss must check rate limit via ScriptLock');

    // 2. Warm cache hit must NOT call LockService.getScriptLock() even when lock would fail
    scriptLockCalls = 0;
    allowScriptLock = false;
    const readsBeforeHit = benchSheet.getReadCount();
    const hitRes = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'passport_fc',
            puzzleNum: '42',
            participantId: 'p_cache_hit_bench_2',
          },
        })
        .getContent()
    );
    assert.strictEqual(hitRes.status, 'success');
    assert.strictEqual(hitRes.ready, true);
    assert.strictEqual(hitRes.sampleCount, 25);
    assert.strictEqual(
      scriptLockCalls,
      0,
      'Cached get_daily_benchmarks hit must bypass LockService.getScriptLock()'
    );
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeHit,
      'Cached get_daily_benchmarks hit must not read sheet'
    );

    // 3. Uncached puzzle under ScriptLock contention still fails closed with zero sheet reads
    const contendedMissRes = JSON.parse(
      sandbox
        .doGet({
          parameter: {
            action: 'get_daily_benchmarks',
            gameId: 'passport_fc',
            puzzleNum: '43',
            participantId: 'p_cache_hit_bench_2',
          },
        })
        .getContent()
    );
    assert.strictEqual(contendedMissRes.status, 'rate_limited');
    assert.strictEqual(contendedMissRes.scope, 'error');
    assert.strictEqual(contendedMissRes.retryAfterSec, 60);
    assert.strictEqual(
      scriptLockCalls,
      1,
      'Uncached get_daily_benchmarks miss must still invoke ScriptLock rate limiter'
    );
    assert.strictEqual(
      benchSheet.getReadCount(),
      readsBeforeHit,
      'Failed-closed get_daily_benchmarks miss must perform zero sheet reads'
    );

    // 4. Client fetchDailyBenchmark sends participantId (opts, localStorage, generated, and private-mode fallback)
    const { pathToFileURL } = require('url');
    const lazyUtils = await import(
      `${pathToFileURL(path.join(ROOT, 'src/footy-ui/js/lazy-utils.js')).href}?pid_test=1`
    );

    const origFetch = global.fetch;
    const origLocalStorage = global.localStorage;
    const origSessionStorage = global.sessionStorage;
    const capturedUrls = [];
    const mockOkBench = (gameId, puzzleNum) => ({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          status: 'success',
          ready: false,
          gameId,
          puzzleNum,
          sampleCount: 0,
          minSample: 20,
        }),
    });

    try {
      const memLocal = new Map();
      global.sessionStorage = {
        getItem: () => null,
        setItem: () => {},
      };
      global.localStorage = {
        getItem: (k) => (memLocal.has(k) ? memLocal.get(k) : null),
        setItem: (k, v) => memLocal.set(k, String(v)),
      };
      global.fetch = (url) => {
        capturedUrls.push(String(url));
        const parsed = new URL(String(url));
        return Promise.resolve(
          mockOkBench(
            parsed.searchParams.get('gameId'),
            Number(parsed.searchParams.get('puzzleNum'))
          )
        );
      };

      // 4a. Explicit opts.participantId
      await lazyUtils.fetchDailyBenchmark('passport_fc', 501, {
        participantId: 'p_explicit_bench_1',
      });
      assert.strictEqual(
        new URL(capturedUrls[0]).searchParams.get('participantId'),
        'p_explicit_bench_1',
        'fetchDailyBenchmark must honor explicit opts.participantId'
      );

      // 4b. Existing localStorage fa_oc_participant_id
      memLocal.set('fa_oc_participant_id', 'p_stored_browser_99');
      await lazyUtils.fetchDailyBenchmark('passport_fc', 502);
      assert.strictEqual(
        new URL(capturedUrls[1]).searchParams.get('participantId'),
        'p_stored_browser_99',
        'fetchDailyBenchmark must reuse localStorage fa_oc_participant_id'
      );

      // 4c. Empty localStorage generates and persists p_ ID
      memLocal.clear();
      await lazyUtils.fetchDailyBenchmark('passport_fc', 503);
      const generatedPid = new URL(capturedUrls[2]).searchParams.get('participantId');
      assert.match(
        generatedPid,
        /^p_[a-zA-Z0-9_-]{4,62}$/,
        'fetchDailyBenchmark must generate a valid p_ participantId when missing'
      );
      assert.strictEqual(
        memLocal.get('fa_oc_participant_id'),
        generatedPid,
        'fetchDailyBenchmark must persist generated participantId under fa_oc_participant_id'
      );

      // 4d. Blocked localStorage (private browsing) falls back to a stable per-session in-memory p_ ID
      global.localStorage = {
        getItem: () => {
          throw new Error('SecurityError: storage blocked');
        },
        setItem: () => {
          throw new Error('SecurityError: storage blocked');
        },
      };
      await lazyUtils.fetchDailyBenchmark('passport_fc', 504);
      await lazyUtils.fetchDailyBenchmark('passport_fc', 505);
      const fallbackPid1 = new URL(capturedUrls[3]).searchParams.get('participantId');
      const fallbackPid2 = new URL(capturedUrls[4]).searchParams.get('participantId');
      assert.match(
        fallbackPid1,
        /^p_[a-zA-Z0-9_-]{4,62}$/,
        'Private-browsing fallback must still send a valid p_ participantId'
      );
      assert.strictEqual(
        fallbackPid1,
        fallbackPid2,
        'Private-browsing fallback must reuse the same per-session in-memory participantId'
      );
    } finally {
      global.fetch = origFetch;
      global.localStorage = origLocalStorage;
      global.sessionStorage = origSessionStorage;
    }

    console.log(
      '✓ 15. Cached get_daily_benchmarks bypasses ScriptLock and client fetchDailyBenchmark sends participantId'
    );
  }
  console.log('✅ All Daily Community Benchmarks tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
