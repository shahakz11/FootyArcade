'use strict';

/**
 * End-to-end unit tests for:
 * 1. Client-side cookieless outreach_referral pings (games/footy-ui.js & games/footy-shell.js)
 * 2. Analytics backend (google-apps-script.js) Outreach_Referrals counter & rollup endpoints
 * 3. Outreach sheet backend (gas_outreach/Code.js) sync_outreach_attribution action
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');

// ── 1. Client-side Cookieless Outreach Referral Ping Tests ──────────────────

function createMockBrowser(
  url,
  {
    consent = null,
    bundle = 'games/footy-ui.js',
    webdriver = false,
    userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    visibilityState = 'visible',
  } = {}
) {
  const parsed = new URL(url);
  const localStore = {};
  const sessionStore = {};
  if (consent === 'granted' || consent === 'denied') {
    localStore.playmaker_cookie_consent = consent;
  }

  let nowMs = 1766800000000;
  let nextTimerId = 1;
  let nextRafId = 1;
  const timers = new Map();
  const rafQueue = new Map();
  const docListeners = new Map();
  const winListeners = new Map();

  const addListener = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const removeListener = (map, type, fn) => {
    if (map.has(type)) map.get(type).delete(fn);
  };
  const dispatchTo = (map, type, evt = {}) => {
    const fns = map.has(type) ? [...map.get(type)] : [];
    for (const fn of fns) fn({ type, ...evt });
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() {
      return nowMs;
    }
  }

  const fetchCalls = [];
  const noopEl = () => ({
    id: '',
    tagName: 'DIV',
    style: {},
    dataset: {},
    className: '',
    innerHTML: '',
    textContent: '',
    classList: { add: () => {}, remove: () => {}, contains: () => false },
    appendChild: () => {},
    insertBefore: () => {},
    querySelector: () => noopEl(),
    querySelectorAll: () => [],
    getAttribute: () => null,
    setAttribute: () => {},
    hasAttribute: () => false,
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
  });

  const mockDoc = {
    referrer: '',
    readyState: 'complete',
    visibilityState,
    hidden: visibilityState !== 'visible',
    documentElement: {
      lang: parsed.pathname.startsWith('/es') ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    body: noopEl(),
    head: noopEl(),
    getElementById: (id) =>
      id === 'fa-feedback-btn' || id === 'fa-feedback-modal' || id === 'fa-cookie-consent-banner'
        ? null
        : noopEl(),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => noopEl(),
    addEventListener: (type, fn) => addListener(docListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(docListeners, type, fn),
  };

  const mockWin = {
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      replace: () => {},
    },
    document: mockDoc,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(localStore, k) ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) =>
        Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : null,
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
      get length() {
        return Object.keys(sessionStore).length;
      },
      key: (i) => Object.keys(sessionStore)[i] || null,
    },
    fetch: (targetUrl, opts) => {
      fetchCalls.push({ url: targetUrl, opts });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
    },
    navigator: {
      userAgent,
      webdriver,
      clipboard: { writeText: () => Promise.resolve() },
    },
    addEventListener: (type, fn) => addListener(winListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(winListeners, type, fn),
    setTimeout: (fn, delay = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, runAt: nowMs + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    requestAnimationFrame: (fn) => {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafQueue.delete(id);
    },
    URL,
    URLSearchParams,
    Date: MockDate,
    Math,
    JSON,
    console,
    crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
  };
  mockDoc.defaultView = mockWin;
  mockWin.window = mockWin;
  mockWin.global = mockWin;
  mockWin.globalThis = mockWin;

  const flushAnimationFrames = () => {
    const callbacks = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, fn] of callbacks) {
      fn(nowMs);
    }
  };

  const advanceTime = (ms) => {
    const target = nowMs + Math.max(0, Number(ms) || 0);
    while (true) {
      let nextId = null;
      let nextRunAt = Infinity;
      for (const [id, entry] of timers.entries()) {
        if (entry.runAt <= target && entry.runAt < nextRunAt) {
          nextRunAt = entry.runAt;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = timers.get(nextId);
      timers.delete(nextId);
      nowMs = entry.runAt;
      entry.fn();
    }
    nowMs = target;
  };

  const setVisibility = (state) => {
    mockDoc.visibilityState = state;
    mockDoc.hidden = state !== 'visible';
    dispatchTo(docListeners, 'visibilitychange');
  };

  const dispatchWindowEvent = (type, evt = {}) => {
    dispatchTo(winListeners, type, evt);
  };

  const getListenerCount = (target, type) => {
    const map = target === 'document' ? docListeners : winListeners;
    return map.has(type) ? map.get(type).size : 0;
  };

  const code = fs.readFileSync(path.join(REPO_ROOT, bundle), 'utf8');
  const ctx = vm.createContext(mockWin);
  vm.runInContext(code, ctx);
  return {
    mockWin,
    fetchCalls,
    localStore,
    sessionStore,
    flushAnimationFrames,
    advanceTime,
    setVisibility,
    dispatchWindowEvent,
    getListenerCount,
  };
}

console.log('▶ Running Cookieless Outreach Referral & Rollup Tests...');

// Test 1: Clean browser (consent === null) on playmaker.best with utm_medium=outreach_email defers until first paint + 1500ms dwell, then sends 1 cookieless ping
{
  const url =
    'https://playmaker.best/es/?utm_source=Panenka%20Mag&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=hero_cta';
  const { mockWin, fetchCalls, flushAnimationFrames, advanceTime } = createMockBrowser(url, {
    consent: null,
    bundle: 'games/footy-shell.js',
  });

  assert.strictEqual(
    fetchCalls.length,
    0,
    'Visible human page load must send zero outreach_referral requests at synchronous boot'
  );

  flushAnimationFrames();
  advanceTime(1499);
  assert.strictEqual(
    fetchCalls.length,
    0,
    'Must not send outreach_referral ping before 1500ms of visible dwell'
  );

  advanceTime(1);
  const outreachCalls = fetchCalls.filter((c) => {
    try {
      return JSON.parse(c.opts.body).type === 'outreach_referral';
    } catch (_) {
      return false;
    }
  });
  assert.strictEqual(
    outreachCalls.length,
    1,
    'Expected exactly one outreach_referral ping after first visible paint + 1500ms dwell'
  );
  assert.strictEqual(
    outreachCalls[0].opts.credentials,
    'omit',
    'Must omit cookies via credentials: omit'
  );
  assert.strictEqual(outreachCalls[0].opts.mode, 'no-cors');

  const payload = JSON.parse(outreachCalls[0].opts.body);
  assert.strictEqual(payload.type, 'outreach_referral');
  assert.match(payload.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.strictEqual(payload.utm_source, 'panenka_mag');
  assert.strictEqual(payload.utm_medium, 'outreach_email');
  assert.strictEqual(payload.utm_campaign, 'partner_outreach_es');
  assert.strictEqual(payload.utm_content, 'hero_cta');
  assert.strictEqual(payload.locale, 'es');
  assert.strictEqual(payload.path, '/es/');
  assert.strictEqual(payload.host, 'playmaker.best');
  assert.strictEqual('visitorId' in payload, false, 'Must never include visitorId');
  assert.strictEqual('sessionId' in payload, false, 'Must never include sessionId');
  assert.strictEqual('url' in payload, false, 'Must not include raw URL with query params');

  // Calling trackOutreachReferralLanding() a second time on the same page load must be a no-op
  const second = mockWin.FootyUI.trackOutreachReferralLanding();
  assert.strictEqual(second, false, 'Must send at most one ping per page load');
  assert.strictEqual(fetchCalls.length, 1);
  console.log(
    '  ✓ Clean browser pre-consent outreach landing sends 1 cookieless ping with zero user IDs'
  );
}

// Test 2: Declined consent sends ZERO outreach_referral pings
{
  const url =
    'https://playmaker.best/?utm_source=the_athletic&utm_medium=outreach_email&utm_campaign=partner_outreach_en';
  const { fetchCalls } = createMockBrowser(url, {
    consent: 'denied',
    bundle: 'games/footy-ui.js',
  });
  assert.strictEqual(
    fetchCalls.length,
    0,
    'Declined consent must send zero outreach_referral pings'
  );
  console.log('  ✓ Declined consent sends zero outreach_referral pings');
}

// Test 3: Granted consent sends normal consented page_view, NOT cookieless outreach_referral
{
  const url =
    'https://playmaker.best/?utm_source=the_athletic&utm_medium=outreach_email&utm_campaign=partner_outreach_en';
  const { mockWin, fetchCalls } = createMockBrowser(url, {
    consent: 'granted',
    bundle: 'games/footy-shell.js',
  });
  mockWin.FootyUI.flushAnalyticsBatch();
  const outreachCalls = fetchCalls.filter(
    (c) => JSON.parse(c.opts.body).type === 'outreach_referral'
  );
  const eventCalls = fetchCalls.flatMap((c) => {
    const parsed = JSON.parse(c.opts.body);
    if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) return parsed.events;
    return parsed.type === 'event' ? [parsed] : [];
  });
  assert.strictEqual(
    outreachCalls.length,
    0,
    'Granted consent must not send cookieless outreach_referral'
  );
  assert.strictEqual(
    eventCalls.length,
    1,
    'Granted consent should still send normal consented page_view'
  );
  console.log(
    '  ✓ Granted consent sends consented page_view and zero cookieless outreach_referral pings'
  );
}

// Test 4: Non-production host, template route, and non-outreach utm_medium are ignored
{
  const blockedUrls = [
    'http://localhost:8000/?utm_source=the_athletic&utm_medium=outreach_email',
    'https://playmaker.best/templates/game_template.html?utm_source=the_athletic&utm_medium=outreach_email',
    'https://playmaker.best/?utm_source=google&utm_medium=organic',
    'https://playmaker.best/?utm_source=google_ads&utm_medium=cpc',
    'https://playmaker.best/?utm_source=whatsapp&utm_medium=social_share',
    'https://playmaker.best/?utm_medium=outreach_email',
    'https://playmaker.best/?utm_medium=shorts',
  ];
  for (const url of blockedUrls) {
    const { fetchCalls } = createMockBrowser(url, {
      consent: null,
      bundle: 'games/footy-shell.js',
    });
    assert.strictEqual(fetchCalls.length, 0, `Expected 0 pings for ${url}`);
  }
  console.log('  ✓ Non-production host, template routes, and non-outreach traffic send zero pings');
}

// Test 4b: Channel-specific fallback & short-form video/social utm_mediums send exact utm_medium
{
  const channelCases = [
    {
      medium: 'outreach_social_dm',
      bundle: 'games/footy-shell.js',
      url: 'https://playmaker.best/es/?utm_source=futbol_latam&utm_medium=outreach_social_dm&utm_campaign=partner_outreach_es&utm_content=fallback',
      expectedLocale: 'es',
    },
    {
      medium: 'outreach_web_form',
      bundle: 'games/footy-ui.js',
      url: 'https://playmaker.best/games/top_transfers.html?utm_source=matchday_blog&utm_medium=outreach_web_form&utm_campaign=partner_outreach_en&utm_content=fallback',
      expectedLocale: 'en',
    },
    {
      medium: 'shorts',
      bundle: 'games/footy-ui.js',
      url: 'https://playmaker.best/games/top_transfers.html?utm_source=youtube&utm_medium=shorts&utm_campaign=top_transfers_daily',
      expectedLocale: 'en',
    },
    {
      medium: 'reels',
      bundle: 'games/footy-shell.js',
      url: 'https://playmaker.best/es/?utm_source=instagram&utm_medium=reels&utm_campaign=player_chain_daily&utm_content=es',
      expectedLocale: 'es',
    },
    {
      medium: 'social',
      bundle: 'games/footy-shell.js',
      url: 'https://playmaker.best/?utm_source=tiktok&utm_medium=social&utm_campaign=daily_clip',
      expectedLocale: 'en',
    },
  ];
  for (const tc of channelCases) {
    const { fetchCalls, flushAnimationFrames, advanceTime } = createMockBrowser(tc.url, {
      consent: null,
      bundle: tc.bundle,
    });
    assert.strictEqual(fetchCalls.length, 0, `Must defer ping at boot for ${tc.medium}`);
    flushAnimationFrames();
    advanceTime(1500);
    const outreachCalls = fetchCalls.filter((c) => {
      try {
        return JSON.parse(c.opts.body).type === 'outreach_referral';
      } catch (_) {
        return false;
      }
    });
    assert.strictEqual(outreachCalls.length, 1, `Expected 1 ping for ${tc.medium}`);
    const payload = JSON.parse(outreachCalls[0].opts.body);
    assert.strictEqual(payload.utm_medium, tc.medium);
    assert.strictEqual(payload.locale, tc.expectedLocale);
    assert.strictEqual('visitorId' in payload, false, 'Must never include visitorId');
    assert.strictEqual('sessionId' in payload, false, 'Must never include sessionId');
  }

  // Shorts traffic with granted consent skips cookieless ping and logs normal consented page_view
  {
    const shortsUrl =
      'https://playmaker.best/games/top_transfers.html?utm_source=youtube&utm_medium=shorts&utm_campaign=top_transfers_daily';
    const { mockWin, fetchCalls } = createMockBrowser(shortsUrl, {
      consent: 'granted',
      bundle: 'games/footy-ui.js',
    });
    mockWin.FootyUI.flushAnalyticsBatch();
    const outreachCalls = fetchCalls.filter(
      (c) => JSON.parse(c.opts.body).type === 'outreach_referral'
    );
    const eventCalls = fetchCalls.flatMap((c) => {
      const parsed = JSON.parse(c.opts.body);
      if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) return parsed.events;
      return parsed.type === 'event' ? [parsed] : [];
    });
    assert.strictEqual(outreachCalls.length, 0, 'Granted consent must skip cookieless shorts ping');
    assert.strictEqual(
      eventCalls.length,
      1,
      'Granted consent must send normal consented page_view'
    );
  }

  // Shorts traffic with denied consent sends zero pings
  {
    const shortsUrl =
      'https://playmaker.best/games/top_transfers.html?utm_source=youtube&utm_medium=shorts&utm_campaign=top_transfers_daily';
    const { fetchCalls } = createMockBrowser(shortsUrl, {
      consent: 'denied',
      bundle: 'games/footy-ui.js',
    });
    assert.strictEqual(fetchCalls.length, 0, 'Denied consent must send zero shorts pings');
  }

  console.log(
    '  ✓ Client runtime accepts and records outreach_social_dm, outreach_web_form, shorts, reels, and social mediums'
  );
}

// ── 2. Analytics GAS Backend Tests (google-apps-script.js) ─────────────────

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const setValueCalls = [];
  const setValuesCalls = [];
  const appendRowCalls = [];
  const deleteRowsCalls = [];
  const getValuesCalls = [];
  const getRangeReadCalls = [];
  let getDataRangeCalls = 0;
  let cellsRead = 0;
  let clearContentsCalls = 0;
  let styleCalls = 0;
  let failNextSetValues = null;

  function makeRange(startRow, startCol, numRows = 1, numCols = 1, fromDataRange = false) {
    return {
      getValue() {
        cellsRead += 1;
        const row = rows[startRow - 1] || [];
        return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
      },
      getValues() {
        getValuesCalls.push({ row: startRow, col: startCol, numRows, numCols });
        cellsRead += numRows * numCols;
        if (!fromDataRange) {
          getRangeReadCalls.push({ row: startRow, col: startCol, numRows, numCols });
        }
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = rows[startRow - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(row[startCol - 1 + c] !== undefined ? row[startCol - 1 + c] : '');
          }
          out.push(slice);
        }
        return out;
      },
      setValue(val) {
        setValueCalls.push({ row: startRow, col: startCol, val });
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(vals) {
        setValuesCalls.push({
          row: startRow,
          col: startCol,
          numRows: vals.length,
          numCols: vals[0] ? vals[0].length : 0,
        });
        if (failNextSetValues) {
          const err = failNextSetValues;
          failNextSetValues = null;
          throw err;
        }
        for (let r = 0; r < vals.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            while (rows[startRow + r - 1].length < startCol + c) {
              rows[startRow + r - 1].push('');
            }
            rows[startRow + r - 1][startCol + c - 1] = vals[r][c];
          }
        }
        return this;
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
      setHorizontalAlignment() {
        return this;
      },
    };
  }

  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getRange: (r, c, nr, nc) => makeRange(r, c, nr || 1, nc || 1, false),
    getDataRange: () => {
      getDataRangeCalls += 1;
      return makeRange(
        1,
        1,
        Math.max(rows.length, 1),
        Math.max(
          rows.reduce((m, r) => Math.max(m, r.length), 0),
          1
        ),
        true
      );
    },
    appendRow: (row) => {
      appendRowCalls.push([...row]);
      rows.push([...row]);
    },
    deleteRows: (rowPosition, howMany) => {
      deleteRowsCalls.push({ rowPosition, howMany });
      rows.splice(rowPosition - 1, howMany);
    },
    clearContents: () => {
      clearContentsCalls += 1;
      rows.length = 0;
    },
    _setFailNextSetValues: (err) => {
      failNextSetValues = err;
    },
    _rows: rows,
    _setValueCalls: setValueCalls,
    _setValuesCalls: setValuesCalls,
    _appendRowCalls: appendRowCalls,
    _deleteRowsCalls: deleteRowsCalls,
    _getValuesCalls: getValuesCalls,
    _getRangeReadCalls: getRangeReadCalls,
    get _getDataRangeCalls() {
      return getDataRangeCalls;
    },
    get _cellsRead() {
      return cellsRead;
    },
    get _clearContentsCalls() {
      return clearContentsCalls;
    },
    get _styleCalls() {
      return styleCalls;
    },
  };
}

function loadAnalyticsGas(
  initialSheets = {},
  scriptProps = {},
  {
    fetchResponder = null,
    uiAvailable = false,
    lockAvailable = true,
    enableCache = false,
    useCacheStore = false,
    initialCache = null,
    sheetsApi = null,
    spreadsheetId = 'mock-spreadsheet-id',
    nowFn = null,
    onSleep = null,
  } = {}
) {
  const sheets = {};
  for (const [k, v] of Object.entries(initialSheets)) {
    sheets[k] = createMockSheet(k, v);
  }
  const urlFetchCalls = [];
  const sleepCalls = [];
  const menuItems = [];
  const lockEvents = [];
  const cacheStore = new Map(Object.entries(initialCache || {}));
  let spreadsheetOpenCalls = 0;
  let lockHeld = false;

  const makeMockLock = (kind) => ({
    tryLock: (waitMs) => {
      lockEvents.push({ kind, action: 'tryLock', waitMs, acquired: lockAvailable });
      if (lockAvailable) lockHeld = true;
      return lockAvailable;
    },
    releaseLock: () => {
      lockHeld = false;
      lockEvents.push({ kind, action: 'releaseLock' });
    },
  });

  const mockSpreadsheet = {
    getId: () => scriptProps.SHEET_SPREADSHEET_ID || spreadsheetId,
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    },
  };

  const mockUi = {
    createMenu: (title) => {
      const menu = {
        addItem(label, fnName) {
          menuItems.push({ menuTitle: title, label, fnName });
          return menu;
        },
        addSeparator() {
          return menu;
        },
        addToUi() {},
      };
      return menu;
    },
  };

  const MockDate =
    typeof nowFn === 'function'
      ? class extends Date {
          constructor(...args) {
            if (args.length === 0) {
              super(nowFn());
            } else {
              super(...args);
            }
          }
          static now() {
            return nowFn();
          }
        }
      : Date;

  const sandbox = {
    console,
    Date: MockDate,
    Math,
    JSON,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => {
        spreadsheetOpenCalls += 1;
        return mockSpreadsheet;
      },
      flush: () => {},
      getUi: () => {
        if (!uiAvailable) {
          throw new Error('UI unavailable');
        }
        return mockUi;
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null,
        setProperty: (k, v) => {
          scriptProps[k] = String(v);
        },
      }),
    },
    CacheService: {
      getScriptCache: () =>
        useCacheStore || enableCache || initialCache
          ? {
              get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
              put: (k, v) => {
                cacheStore.set(k, String(v));
              },
              remove: (k) => {
                cacheStore.delete(k);
              },
              removeAll: (keys) => {
                for (const k of keys || []) cacheStore.delete(k);
              },
            }
          : { get: () => null, put: () => {} },
    },
    LockService: {
      getDocumentLock: () => makeMockLock('document'),
      getScriptLock: () => makeMockLock('script'),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        _content: str,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._content;
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        urlFetchCalls.push({ url, opts, lockHeldDuringFetch: lockHeld });
        if (typeof fetchResponder === 'function') {
          return fetchResponder(url, opts);
        }
        return { getResponseCode: () => 200, getContentText: () => '{"status":"ok"}' };
      },
    },
    Utilities: {
      sleep: (ms) => {
        sleepCalls.push(ms);
        if (typeof onSleep === 'function') {
          onSleep(ms);
        }
      },
    },
    Logger: { log: () => {} },
  };
  if (sheetsApi) {
    sandbox.Sheets = sheetsApi;
  }

  const code = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx);
  return {
    ctx,
    sheets,
    urlFetchCalls,
    sleepCalls,
    menuItems,
    lockEvents,
    cacheStore,
    getSpreadsheetOpenCalls: () => spreadsheetOpenCalls,
  };
}

// Test 5: google-apps-script.js increments Outreach_Referrals counter without raw visitor IDs
{
  const { ctx, sheets } = loadAnalyticsGas({}, { ADMIN_API_TOKEN: 'admin-secret' });

  const makePost = (obj) =>
    JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).getContent());

  // Non-prod / template rejected
  assert.strictEqual(
    makePost({
      type: 'outreach_referral',
      host: 'localhost',
      path: '/',
      utm_source: 'the_athletic',
      utm_medium: 'outreach_email',
    }).status,
    'ignored'
  );
  assert.strictEqual(
    makePost({
      type: 'outreach_referral',
      host: 'playmaker.best',
      path: '/templates/game_template.html',
      utm_source: 'the_athletic',
      utm_medium: 'outreach_email',
    }).status,
    'ignored'
  );

  // Valid production ping creates row with landings=1
  const res1 = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'The Athletic',
    utm_medium: 'outreach_email',
    utm_campaign: 'partner_outreach_en',
    utm_content: 'hero_cta',
    locale: 'en',
    path: '/',
    host: 'playmaker.best',
    visitorId: 'should-never-be-stored',
    sessionId: 'should-never-be-stored',
  });
  assert.strictEqual(res1.status, 'success');
  assert.strictEqual(res1.landings, 1);

  // Second identical ping appends a new row with landings=1 (rollup sums both to 2)
  const res2 = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'the_athletic',
    utm_medium: 'outreach_email',
    utm_campaign: 'partner_outreach_en',
    utm_content: 'hero_cta',
    locale: 'en',
    path: '/',
    host: 'playmaker.best',
  });
  assert.strictEqual(res2.status, 'success');
  assert.strictEqual(res2.landings, 1);

  const refSheet = sheets.Outreach_Referrals;
  assert.ok(refSheet, 'Outreach_Referrals sheet must be created');
  assert.strictEqual(refSheet._rows.length, 3, 'Header + 2 append-only rows');
  assert.strictEqual(refSheet._rows[1][7], 1, 'First appended row must record landings=1');
  assert.strictEqual(refSheet._rows[2][7], 1, 'Second appended row must record landings=1');
  assert.strictEqual(
    refSheet._getValuesCalls.filter((c) => c.row >= 2).length,
    0,
    'handleOutreachReferral must perform zero historical row scans'
  );

  // Rollup sums both identical pings to cookieless_landings === 2 for partner & segment
  const rollupAfterTwo = ctx.computeOutreachAttributionRollup();
  assert.strictEqual(rollupAfterTwo.byPartner.the_athletic.cookieless_landings, 2);
  const segAfterTwo = rollupAfterTwo.bySegment.find(
    (s) =>
      s.utm_source === 'the_athletic' &&
      s.utm_campaign === 'partner_outreach_en' &&
      s.utm_content === 'hero_cta'
  );
  assert.ok(segAfterTwo, 'Segment rollup entry must exist for the_athletic');
  assert.strictEqual(segAfterTwo.cookieless_landings, 2);

  // Channel-specific fallback mediums are accepted and tracked as distinct rows
  const dmRes = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'the_athletic',
    utm_medium: 'outreach_social_dm',
    utm_campaign: 'partner_outreach_en',
    utm_content: 'fallback',
    locale: 'en',
    path: '/',
    host: 'playmaker.best',
  });
  assert.strictEqual(dmRes.status, 'success');
  assert.strictEqual(dmRes.landings, 1);

  const webRes = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'the_athletic',
    utm_medium: 'outreach_web_form',
    utm_campaign: 'partner_outreach_en',
    utm_content: 'fallback',
    locale: 'en',
    path: '/',
    host: 'playmaker.best',
  });
  assert.strictEqual(webRes.status, 'success');
  assert.strictEqual(webRes.landings, 1);

  // Short-form video & social mediums (shorts, reels, social) are accepted; unsupported mediums ignored
  const shortsRes = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'youtube',
    utm_medium: 'shorts',
    utm_campaign: 'top_transfers_daily',
    utm_content: '',
    locale: 'en',
    path: '/games/top_transfers.html',
    host: 'playmaker.best',
  });
  assert.strictEqual(shortsRes.status, 'success');
  assert.strictEqual(shortsRes.landings, 1);

  const reelsRes = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'instagram',
    utm_medium: 'reels',
    utm_campaign: 'top_transfers_daily',
    utm_content: '',
    locale: 'en',
    path: '/games/top_transfers.html',
    host: 'playmaker.best',
  });
  assert.strictEqual(reelsRes.status, 'success');
  assert.strictEqual(reelsRes.landings, 1);

  const socialRes = makePost({
    type: 'outreach_referral',
    date: '2026-12-22',
    utm_source: 'tiktok',
    utm_medium: 'social',
    utm_campaign: 'daily_clip',
    utm_content: '',
    locale: 'en',
    path: '/',
    host: 'playmaker.best',
  });
  assert.strictEqual(socialRes.status, 'success');
  assert.strictEqual(socialRes.landings, 1);

  assert.strictEqual(
    makePost({
      type: 'outreach_referral',
      date: '2026-12-22',
      utm_source: 'google',
      utm_medium: 'organic',
      host: 'playmaker.best',
      path: '/',
    }).status,
    'ignored'
  );
  assert.strictEqual(
    makePost({
      type: 'outreach_referral',
      date: '2026-12-22',
      utm_source: 'google_ads',
      utm_medium: 'cpc',
      host: 'playmaker.best',
      path: '/',
    }).status,
    'ignored'
  );

  assert.strictEqual(refSheet._rows.length, 8, 'Header + 7 append-only rows across 6 mediums');
  assert.strictEqual(refSheet._rows[3][2], 'outreach_social_dm');
  assert.strictEqual(refSheet._rows[4][2], 'outreach_web_form');
  assert.strictEqual(refSheet._rows[5][2], 'shorts');
  assert.strictEqual(refSheet._rows[6][2], 'reels');
  assert.strictEqual(refSheet._rows[7][2], 'social');

  const rollupWithVideo = ctx.computeOutreachAttributionRollup();
  assert.strictEqual(rollupWithVideo.byPartner.youtube.cookieless_landings, 1);
  assert.strictEqual(rollupWithVideo.byPartner.instagram.cookieless_landings, 1);
  assert.strictEqual(rollupWithVideo.byPartner.tiktok.cookieless_landings, 1);

  const serializedSheet = JSON.stringify(refSheet._rows);
  assert.strictEqual(serializedSheet.includes('should-never-be-stored'), false);
  console.log(
    '  ✓ google-apps-script.js appends Outreach_Referrals rows without user IDs and rollup sums to 2'
  );
}

// Test 6: Rollup aggregates Outreach_Referrals + consented Events separately & enforces admin auth
{
  const initialSheets = {
    Outreach_Referrals: [
      [
        'UTC Date',
        'UTM Source',
        'UTM Medium',
        'UTM Campaign',
        'UTM Content',
        'Locale',
        'Path',
        'Landings',
        'Last Updated',
      ],
      [
        '2026-12-22',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
        'en',
        '/',
        5,
        '2026-12-22T10:00:00.000Z',
      ],
      [
        '2026-12-22',
        'panenka',
        'outreach_email',
        'partner_outreach_es',
        'press_kit',
        'es',
        '/es/',
        3,
        '2026-12-22T11:00:00.000Z',
      ],
    ],
    Events: [
      ['Timestamp', 'Event Name', 'URL Source', 'UTM Medium', 'UTM Campaign', 'UTM Content'],
      [
        '2026-12-22T10:05:00.000Z',
        'page_view',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
      ],
      [
        '2026-12-22T10:06:00.000Z',
        'game_start',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
      ],
      [
        '2026-12-22T10:08:00.000Z',
        'press_kit_download',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
      ],
      [
        '2026-12-22T10:09:00.000Z',
        'guess',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
      ],
      ['2026-12-22T10:10:00.000Z', 'page_view', 'google', 'organic', 'daily_short', 'bio'],
    ],
  };

  const { ctx, sheets, urlFetchCalls } = loadAnalyticsGas(initialSheets, {
    ADMIN_API_TOKEN: 'admin-secret',
    OUTREACH_WEBHOOK_URL: 'https://script.google.com/macros/s/outreach/exec',
    OUTREACH_API_TOKEN: 'outreach-secret',
  });

  // Unauthorized admin request rejected
  const unauth = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({ type: 'get_outreach_attribution', adminToken: 'wrong' }),
        },
      })
      .getContent()
  );
  assert.strictEqual(unauth.status, 'error');
  assert.strictEqual(unauth.message, 'Unauthorized');

  // Authorized admin request succeeds
  const auth = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'get_outreach_attribution',
            adminToken: 'admin-secret',
          }),
        },
      })
      .getContent()
  );
  assert.strictEqual(auth.status, 'success');
  assert.strictEqual(auth.totals.cookieless_landings, 8);
  assert.strictEqual(auth.totals.consented_visits, 1);
  assert.strictEqual(auth.totals.game_starts, 1);
  assert.strictEqual(auth.totals.press_kit_downloads, 1);
  assert.strictEqual(auth.byPartner.the_athletic.cookieless_landings, 5);
  assert.strictEqual(auth.byPartner.the_athletic.consented_visits, 1);
  assert.strictEqual(auth.byPartner.the_athletic.game_starts, 1);
  assert.strictEqual(auth.byPartner.the_athletic.press_kit_downloads, 1);
  assert.strictEqual(auth.byPartner.panenka.cookieless_landings, 3);
  assert.strictEqual(auth.byPartner.panenka.consented_visits, 0);

  // Scheduled rollup writes summary tab and pushes sync_outreach_attribution to gas_outreach
  const runRes = ctx.runOutreachAttributionRollup();
  assert.strictEqual(runRes.partnerCount, 2);
  assert.strictEqual(runRes.sync.synced, true);
  assert.ok(
    sheets.Outreach_Attribution_Rollup,
    'Outreach_Attribution_Rollup sheet must be written'
  );
  assert.strictEqual(urlFetchCalls.length, 1);
  const pushed = JSON.parse(urlFetchCalls[0].opts.payload);
  assert.strictEqual(pushed.action, 'sync_outreach_attribution');
  assert.strictEqual(pushed.token, 'outreach-secret');
  assert.strictEqual(pushed.partners.the_athletic.cookieless_landings, 5);
  console.log(
    '  ✓ Rollup summarizes cookieless landings & consented conversions separately and enforces admin auth'
  );
}

// ── 3. Outreach Sheet GAS Backend Tests (gas_outreach/Code.js) ──────────────

function loadOutreachGas(initialSheets = {}, scriptProps = {}, { lockAvailable = true } = {}) {
  const sheets = {};
  for (const [k, v] of Object.entries(initialSheets)) {
    sheets[k] = createMockSheet(k, v);
  }
  const lockEvents = [];
  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    SpreadsheetApp: {
      openById: () => mockSpreadsheet,
      getActiveSpreadsheet: () => mockSpreadsheet,
      flush: () => {},
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (waitMs) => {
          lockEvents.push({ action: 'tryLock', waitMs, acquired: lockAvailable });
          return lockAvailable;
        },
        releaseLock: () => {
          lockEvents.push({ action: 'releaseLock' });
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null,
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        _content: str,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._content;
        },
      }),
    },
    Logger: { log: () => {} },
  };

  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach/Code.js'), 'utf8');
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx);
  return { ctx, sheets, lockEvents };
}

// Test 7: sync_outreach_attribution enforces token auth and updates matching rows in EN & ES tabs
{
  const baseHeaders = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
  ];
  const initialSheets = {
    'Outreach - English': [
      baseHeaders,
      [
        'SENT',
        'The Athletic',
        'editorial',
        'tips@theathletic.com',
        '',
        'https://theathletic.com',
        'Subj',
        'Body',
        '2026-12-20',
        '',
      ],
      [
        'READY',
        'FourFourTwo',
        'editorial',
        'ed@fourfourtwo.com',
        '',
        'https://fourfourtwo.com',
        'Subj',
        'Body',
        '',
        '',
      ],
    ],
    'Outreach - Spanish': [
      baseHeaders,
      [
        'SENT',
        'Panenka',
        'editorial',
        'redaccion@panenka.org',
        '',
        'https://panenka.org',
        'Asunto',
        'Cuerpo',
        '2026-12-20',
        '',
      ],
    ],
  };

  const { ctx, sheets } = loadOutreachGas(initialSheets, { OUTREACH_API_TOKEN: 'outreach-secret' });

  // Unauthorized request rejected
  const unauth = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            action: 'sync_outreach_attribution',
            token: 'wrong-token',
            partners: {},
          }),
        },
      })
      .getContent()
  );
  assert.strictEqual(unauth.status, 'unauthorized');

  // Authorized request updates both EN and ES sheets
  const res = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            action: 'sync_outreach_attribution',
            token: 'outreach-secret',
            partners: {
              the_athletic: {
                utm_source: 'the_athletic',
                cookieless_landings: 12,
                consented_visits: 4,
                game_starts: 3,
                press_kit_downloads: 1,
                last_referral_at: '2026-12-22T10:08:00.000Z',
              },
              panenka: {
                utm_source: 'panenka',
                cookieless_landings: 6,
                consented_visits: 2,
                game_starts: 2,
                press_kit_downloads: 0,
                last_referral_at: '2026-12-22T11:00:00.000Z',
              },
            },
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'ok');
  assert.strictEqual(res.action, 'sync_outreach_attribution');
  assert.strictEqual(res.result.updatedRows, 2);
  assert.strictEqual(res.result.matchedPartners, 2);

  const enRow = sheets['Outreach - English']._rows[1];
  assert.strictEqual(enRow[0], 'SENT', 'Must preserve existing status column');
  assert.strictEqual(enRow[13], 12, 'Cookieless Landings');
  assert.strictEqual(enRow[14], 4, 'Consented Visits');
  assert.strictEqual(enRow[15], 3, 'Game Starts');
  assert.strictEqual(enRow[16], 1, 'Press Kit Downloads');
  assert.strictEqual(enRow[17], '2026-12-22T10:08:00.000Z', 'Last Referral At');

  const esRow = sheets['Outreach - Spanish']._rows[1];
  assert.strictEqual(esRow[13], 6);
  assert.strictEqual(esRow[14], 2);
  assert.strictEqual(esRow[15], 2);
  assert.strictEqual(esRow[16], 0);
  assert.strictEqual(esRow[17], '2026-12-22T11:00:00.000Z');
  console.log(
    '  ✓ gas_outreach/Code.js sync_outreach_attribution enforces auth and updates EN & ES tabs'
  );
}

// Test 8: runOutreachAttributionRollup rejects HTTP 200 JSON unauthorized/error/invalid-JSON responses
{
  const baseProps = {
    OUTREACH_WEBHOOK_URL: 'https://script.google.com/macros/s/outreach/exec',
    OUTREACH_API_TOKEN: 'outreach-secret',
  };

  // 8a: HTTP 200 with { status: "unauthorized" }
  {
    const { ctx } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ status: 'unauthorized' }),
      }),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.statusCode, 200);
    assert.strictEqual(res.sync.responseStatus, 'unauthorized');
    assert.ok(res.sync.error && res.sync.error.includes('unauthorized'));
  }

  // 8b: HTTP 200 with { status: "error", message: "Sheet unavailable" }
  {
    const { ctx } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ status: 'error', message: 'Sheet unavailable' }),
      }),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.statusCode, 200);
    assert.strictEqual(res.sync.responseStatus, 'error');
    assert.strictEqual(res.sync.error, 'Sheet unavailable');
  }

  // 8c: HTTP 200 with non-JSON HTML error body
  {
    const { ctx } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => ({
        getResponseCode: () => 200,
        getContentText: () => '<html><body>Authorization required</body></html>',
      }),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.statusCode, 200);
    assert.ok(res.sync.error && res.sync.error.includes('Invalid JSON'));
  }

  // 8d: HTTP 500 even if body says status ok
  {
    const { ctx } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => ({
        getResponseCode: () => 500,
        getContentText: () => JSON.stringify({ status: 'ok' }),
      }),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.statusCode, 500);
  }

  console.log(
    '  ✓ runOutreachAttributionRollup sets sync.synced=false on HTTP 200 unauthorized/error/invalid-JSON responses'
  );
}

// Test 9: google-apps-script.js onOpen() exposes installOutreachRollupTrigger and runOutreachAttributionRollup
{
  const { ctx, menuItems } = loadAnalyticsGas({}, {}, { uiAvailable: true });
  ctx.onOpen();
  const fnNames = menuItems.map((item) => item.fnName);
  assert.ok(
    fnNames.includes('runOutreachAttributionRollup'),
    'onOpen menu must expose runOutreachAttributionRollup'
  );
  assert.ok(
    fnNames.includes('installOutreachRollupTrigger'),
    'onOpen menu must expose installOutreachRollupTrigger'
  );

  // Also verify onOpen does not throw when UI is unavailable
  const headless = loadAnalyticsGas({}, {}, { uiAvailable: false });
  assert.doesNotThrow(() => headless.ctx.onOpen());
  console.log(
    '  ✓ google-apps-script.js onOpen() exposes runOutreachAttributionRollup and installOutreachRollupTrigger'
  );
}

// Test 10: Migrated 15-col sheet keeps attribution in N-R on subsequent sync_outreach_attribution without duplicating headers
{
  const pre475Headers = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
    'Cookieless Landings',
    'Consented Visits',
    'Game Starts',
    'Press Kit Downloads',
    'Last Referral At',
  ];
  const initialSheets = {
    'Outreach - English': [
      pre475Headers,
      [
        'SENT',
        'The Athletic',
        'editorial',
        'tips@theathletic.com',
        '',
        'https://theathletic.com',
        'Subj',
        'Body',
        '2026-12-20',
        '',
        10,
        3,
        2,
        1,
        '2026-12-21T08:00:00.000Z',
      ],
    ],
  };

  const { ctx, sheets } = loadOutreachGas(initialSheets, { OUTREACH_API_TOKEN: 'outreach-secret' });
  ctx.migrateAndEnsureFollowUpHeaders_(sheets['Outreach - English']);

  const res = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            action: 'sync_outreach_attribution',
            token: 'outreach-secret',
            partners: {
              the_athletic: {
                utm_source: 'the_athletic',
                cookieless_landings: 15,
                consented_visits: 6,
                game_starts: 4,
                press_kit_downloads: 2,
                last_referral_at: '2026-12-22T12:00:00.000Z',
              },
            },
          }),
        },
      })
      .getContent()
  );

  assert.strictEqual(res.status, 'ok');
  assert.strictEqual(
    sheets['Outreach - English']._rows[0].length,
    18,
    'Must not duplicate headers'
  );
  assert.strictEqual(sheets['Outreach - English']._rows[1][13], 15);
  assert.strictEqual(sheets['Outreach - English']._rows[1][14], 6);
  assert.strictEqual(sheets['Outreach - English']._rows[1][15], 4);
  assert.strictEqual(sheets['Outreach - English']._rows[1][16], 2);
  assert.strictEqual(sheets['Outreach - English']._rows[1][17], '2026-12-22T12:00:00.000Z');
  console.log(
    '  ✓ Post-migration sync_outreach_attribution updates N-R in place without duplicating headers'
  );
}

// Test 11: handleOutreachReferral returns busy error and performs zero sheet writes on lock contention
{
  const existingReferralRows = [
    [
      'UTC Date',
      'UTM Source',
      'UTM Medium',
      'UTM Campaign',
      'UTM Content',
      'Locale',
      'Path',
      'Landings',
      'Last Updated',
    ],
    [
      '2026-12-22',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      4,
      '2026-12-22T10:00:00.000Z',
    ],
  ];
  const { ctx, sheets, lockEvents } = loadAnalyticsGas(
    { Outreach_Referrals: existingReferralRows },
    {},
    { lockAvailable: false }
  );
  const res = JSON.parse(
    ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'outreach_referral',
            date: '2026-12-22',
            utm_source: 'the_athletic',
            utm_medium: 'outreach_email',
            utm_campaign: 'partner_outreach_en',
            utm_content: 'hero_cta',
            locale: 'en',
            path: '/',
            host: 'playmaker.best',
          }),
        },
      })
      .getContent()
  );
  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.message, 'Server busy, please retry');
  assert.strictEqual(sheets.Outreach_Referrals._rows[1][7], 4, 'Existing count must not mutate');
  assert.strictEqual(sheets.Outreach_Referrals._setValuesCalls.length, 0);
  assert.strictEqual(sheets.Outreach_Referrals._setValueCalls.length, 0);
  assert.strictEqual(sheets.Outreach_Referrals._appendRowCalls.length, 0);
  assert.ok(
    lockEvents.some((e) => e.action === 'tryLock' && e.acquired === false),
    'Must attempt to acquire write lock'
  );
  assert.strictEqual(
    lockEvents.filter((e) => e.action === 'releaseLock').length,
    0,
    'Must not release unacquired lock'
  );
  console.log(
    '  ✓ handleOutreachReferral returns busy error with zero sheet writes on lock contention'
  );
}

// Test 12: runOutreachAttributionRollup locks sheet rewrite (outside UrlFetchApp.fetch) and aborts cleanly on contention
{
  const initialSheets = {
    Outreach_Referrals: [
      [
        'UTC Date',
        'UTM Source',
        'UTM Medium',
        'UTM Campaign',
        'UTM Content',
        'Locale',
        'Path',
        'Landings',
        'Last Updated',
      ],
      [
        '2026-12-22',
        'the_athletic',
        'outreach_email',
        'partner_outreach_en',
        'hero_cta',
        'en',
        '/',
        5,
        '2026-12-22T10:00:00.000Z',
      ],
    ],
    Outreach_Attribution_Rollup: [
      [
        'UTM Source',
        'UTM Campaign',
        'UTM Content',
        'Cookieless Landings',
        'Consented Visits',
        'Game Starts',
        'Press Kit Downloads',
        'Last Referral At',
        'Generated At',
      ],
      ['prior_partner', 'c', 'x', 9, 1, 1, 0, '2026-12-21T00:00:00.000Z', '2026-12-21T03:00:00Z'],
    ],
  };

  // 12a: Unlocked contention aborts without clearing Outreach_Attribution_Rollup or calling UrlFetchApp
  {
    const { ctx, sheets, urlFetchCalls } = loadAnalyticsGas(
      initialSheets,
      {
        ADMIN_API_TOKEN: 'admin-secret',
        OUTREACH_WEBHOOK_URL: 'https://script.google.com/macros/s/outreach/exec',
        OUTREACH_API_TOKEN: 'outreach-secret',
      },
      { lockAvailable: false }
    );
    const postRes = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_outreach_attribution_rollup',
              adminToken: 'admin-secret',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(postRes.status, 'error');
    assert.strictEqual(postRes.message, 'Server busy, please retry');
    assert.strictEqual(postRes.rollup.skipped, true);
    assert.strictEqual(postRes.rollup.reason, 'lock_timeout');
    assert.strictEqual(
      sheets.Outreach_Attribution_Rollup._clearContentsCalls,
      0,
      'Must never clear Outreach_Attribution_Rollup when lock acquisition fails'
    );
    assert.strictEqual(sheets.Outreach_Attribution_Rollup._rows.length, 2);
    assert.strictEqual(sheets.Outreach_Attribution_Rollup._rows[1][0], 'prior_partner');
    assert.strictEqual(urlFetchCalls.length, 0, 'Must not fire webhook sync when rollup aborted');
  }

  // 12b: Successful rollup releases lock BEFORE UrlFetchApp.fetch runs
  {
    const { ctx, urlFetchCalls, lockEvents } = loadAnalyticsGas(
      initialSheets,
      {
        OUTREACH_WEBHOOK_URL: 'https://script.google.com/macros/s/outreach/exec',
        OUTREACH_API_TOKEN: 'outreach-secret',
      },
      { lockAvailable: true }
    );
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, true);
    assert.strictEqual(urlFetchCalls.length, 1);
    assert.strictEqual(
      urlFetchCalls[0].lockHeldDuringFetch,
      false,
      'Sheet write lock must be released before outbound UrlFetchApp.fetch'
    );
    assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
  }
  console.log(
    '  ✓ runOutreachAttributionRollup acquires/releases write lock before UrlFetchApp.fetch and aborts cleanly on contention'
  );
}

// Test 13: syncOutreachAttribution enforces ScriptLock (retryable: true on contention) and batches writes with setValues
{
  const fullHeaders = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
    'Thread ID',
    'Follow-Up Stage',
    'Next Action Date',
    'Cookieless Landings',
    'Consented Visits',
    'Game Starts',
    'Press Kit Downloads',
    'Last Referral At',
  ];

  const makeInitialEn = () => [
    fullHeaders,
    [
      'SENT',
      'The Athletic',
      'editorial',
      'tips@theathletic.com',
      '',
      'https://theathletic.com',
      'S',
      'B',
      '2026-12-20',
      '',
      't1',
      1,
      '2026-12-27',
      0,
      0,
      0,
      0,
      '',
    ],
    [
      'READY',
      'Unmatched Partner',
      'editorial',
      'hello@unmatched.org',
      '',
      'https://unmatched.org',
      'S',
      'B',
      '',
      '',
      '',
      '',
      '',
      7,
      2,
      1,
      0,
      '2026-12-19T00:00:00.000Z',
    ],
    [
      'SENT',
      'FourFourTwo',
      'editorial',
      'ed@fourfourtwo.com',
      '',
      'https://fourfourtwo.com',
      'S',
      'B',
      '2026-12-21',
      '',
      't2',
      1,
      '2026-12-28',
      0,
      0,
      0,
      0,
      '',
    ],
  ];

  // 13a: Lock contention returns retryable: true with zero sheet mutations
  {
    const { ctx, sheets } = loadOutreachGas(
      { 'Outreach - English': makeInitialEn() },
      { OUTREACH_API_TOKEN: 'outreach-secret' },
      { lockAvailable: false }
    );
    const res = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'sync_outreach_attribution',
              token: 'outreach-secret',
              partners: {
                the_athletic: {
                  cookieless_landings: 12,
                  consented_visits: 4,
                  game_starts: 3,
                  press_kit_downloads: 1,
                  last_referral_at: '2026-12-22T15:00:00.000Z',
                },
              },
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res.status, 'error');
    assert.strictEqual(res.code, 'locked');
    assert.strictEqual(res.retryable, true);
    assert.strictEqual(sheets['Outreach - English']._setValueCalls.length, 0);
    assert.strictEqual(sheets['Outreach - English']._setValuesCalls.length, 0);
    assert.strictEqual(sheets['Outreach - English']._rows[1][13], 0);
  }

  // 13b: Batched setValues writes all matched rows in 1 RPC per tab with 0 setValue calls, preserving unmatched rows
  {
    const { ctx, sheets, lockEvents } = loadOutreachGas(
      { 'Outreach - English': makeInitialEn() },
      { OUTREACH_API_TOKEN: 'outreach-secret' },
      { lockAvailable: true }
    );
    const res = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'sync_outreach_attribution',
              token: 'outreach-secret',
              partners: {
                the_athletic: {
                  cookieless_landings: 12,
                  consented_visits: 4,
                  game_starts: 3,
                  press_kit_downloads: 1,
                  last_referral_at: '2026-12-22T15:00:00.000Z',
                },
                fourfourtwo: {
                  cookieless_landings: 8,
                  consented_visits: 2,
                  game_starts: 1,
                  press_kit_downloads: 0,
                  last_referral_at: '2026-12-22T16:00:00.000Z',
                },
              },
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res.status, 'ok');
    assert.strictEqual(res.result.updatedRows, 2);
    const enSheet = sheets['Outreach - English'];
    assert.strictEqual(
      enSheet._setValueCalls.length,
      0,
      'Must perform zero per-row setValue calls when headers already exist'
    );
    assert.strictEqual(
      enSheet._setValuesCalls.length,
      1,
      'Must perform exactly 1 batched setValues call for the tab'
    );
    assert.deepStrictEqual(enSheet._setValuesCalls[0], {
      row: 2,
      col: 14,
      numRows: 3,
      numCols: 5,
    });
    // Matched rows updated
    assert.strictEqual(enSheet._rows[1][13], 12);
    assert.strictEqual(enSheet._rows[1][17], '2026-12-22T15:00:00.000Z');
    assert.strictEqual(enSheet._rows[3][13], 8);
    assert.strictEqual(enSheet._rows[3][17], '2026-12-22T16:00:00.000Z');
    // Unmatched row preserved verbatim
    assert.strictEqual(enSheet._rows[2][13], 7);
    assert.strictEqual(enSheet._rows[2][14], 2);
    assert.strictEqual(enSheet._rows[2][17], '2026-12-19T00:00:00.000Z');
    // Lock acquired and released
    assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
  }

  console.log(
    '  ✓ syncOutreachAttribution enforces ScriptLock (retryable: true) and batches updates in 1 setValues call per tab'
  );
}

// Test 13b: handleOutreachReferral uses lock-free Sheets v4 append on warm path and caches headers on fallback
{
  const headers = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
    'First Seen',
  ];
  const v4GetCalls = [];
  const v4AppendCalls = [];
  let shouldThrowOnSheetsV4 = false;

  const initialRows = [headers];
  const { ctx, sheets, lockEvents, cacheStore, getSpreadsheetOpenCalls } = loadAnalyticsGas(
    { Outreach_Referrals: initialRows },
    { SHEET_SPREADSHEET_ID: 'sheet-v4-outreach' },
    {
      useCacheStore: true,
      sheetsApi: {
        Spreadsheets: {
          Values: {
            get: (spreadsheetId, range) => {
              if (shouldThrowOnSheetsV4) {
                throw new Error('Simulated Sheets v4 outage');
              }
              v4GetCalls.push({ spreadsheetId, range });
              return { values: [headers] };
            },
            append: (body, spreadsheetId, range, opts) => {
              if (shouldThrowOnSheetsV4) {
                throw new Error('Simulated Sheets v4 outage');
              }
              v4AppendCalls.push({ body, spreadsheetId, range, opts });
              for (const row of body.values) {
                sheets.Outreach_Referrals._rows.push([...row]);
              }
              return { updates: { updatedRows: body.values.length } };
            },
          },
        },
      },
    }
  );

  const sendPing = (overrides = {}) =>
    JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'outreach_referral',
              date: '2026-12-23',
              utm_source: 'the_athletic',
              utm_medium: 'outreach_email',
              utm_campaign: 'partner_outreach_en',
              utm_content: 'hero_cta',
              locale: 'en',
              path: '/',
              host: 'playmaker.best',
              ...overrides,
            }),
          },
        })
        .getContent()
    );

  // Cold Sheets v4 ping: fetches row 1 via Sheets v4, caches headers, appends lock-free
  const coldRes = sendPing();
  assert.strictEqual(coldRes.status, 'success');
  assert.strictEqual(coldRes.landings, 1);
  assert.strictEqual(v4GetCalls.length, 1);
  assert.strictEqual(v4AppendCalls.length, 1);
  assert.strictEqual(lockEvents.length, 0, 'Sheets v4 cold path must acquire 0 locks');
  assert.strictEqual(getSpreadsheetOpenCalls(), 0, 'Sheets v4 cold path must not open workbook');
  assert.ok(
    cacheStore.has('sheet_headers_v2_outreach_referrals'),
    'Cold Sheets v4 path must warm SHEET_HEADERS_CACHE_KEY_OUTREACH_REFERRALS'
  );

  // Warm Sheets v4 ping: 0 Values.get, 0 getValues, 0 DocumentLock, 0 workbook opens, 1 Values.append
  const warmRes = sendPing();
  assert.strictEqual(warmRes.status, 'success');
  assert.strictEqual(warmRes.landings, 1);
  assert.strictEqual(v4GetCalls.length, 1, 'Warm Sheets v4 path must execute 0 Values.get calls');
  assert.strictEqual(v4AppendCalls.length, 2, 'Warm Sheets v4 path must execute 1 Values.append');
  assert.strictEqual(lockEvents.length, 0, 'Warm Sheets v4 path must acquire 0 locks');
  assert.strictEqual(getSpreadsheetOpenCalls(), 0, 'Warm Sheets v4 path must not open workbook');
  assert.strictEqual(
    sheets.Outreach_Referrals._getValuesCalls.length,
    0,
    'Warm Sheets v4 path must execute 0 SpreadsheetApp getValues calls'
  );

  // Rollup sums both lock-free appended rows to cookieless_landings === 2
  const rollup = ctx.computeOutreachAttributionRollup();
  assert.strictEqual(rollup.byPartner.the_athletic.cookieless_landings, 2);
  assert.strictEqual(rollup.bySegment[0].cookieless_landings, 2);

  // Simulated Sheets v4 outage: falls back to SpreadsheetApp under DocumentLock with cached headers & 0 scans
  shouldThrowOnSheetsV4 = true;
  const fallbackRes1 = sendPing({ utm_content: 'outage_fallback' });
  assert.strictEqual(fallbackRes1.status, 'success');
  assert.strictEqual(fallbackRes1.landings, 1);
  assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
  assert.strictEqual(sheets.Outreach_Referrals._appendRowCalls.length, 1);
  assert.strictEqual(
    sheets.Outreach_Referrals._getValuesCalls.filter((c) => c.row >= 2).length,
    0,
    'Fallback path must perform 0 historical row scans'
  );

  // Fallback with cold cache reads row 1 once, then second fallback call uses cached headers (0 getValues)
  cacheStore.delete('sheet_headers_v2_outreach_referrals');
  const getValuesBeforeColdFallback = sheets.Outreach_Referrals._getValuesCalls.length;
  const fallbackRes2 = sendPing({ utm_content: 'cold_fallback_1' });
  assert.strictEqual(fallbackRes2.status, 'success');
  assert.strictEqual(
    sheets.Outreach_Referrals._getValuesCalls.length,
    getValuesBeforeColdFallback + 1,
    'Cold fallback must read row 1 headers once'
  );
  const getValuesAfterColdFallback = sheets.Outreach_Referrals._getValuesCalls.length;
  const fallbackRes3 = sendPing({ utm_content: 'warm_fallback_2' });
  assert.strictEqual(fallbackRes3.status, 'success');
  assert.strictEqual(
    sheets.Outreach_Referrals._getValuesCalls.length,
    getValuesAfterColdFallback,
    'Warm fallback must use cached headers with 0 getValues calls'
  );

  console.log(
    '  ✓ handleOutreachReferral appends lock-free via Sheets v4 on warm path and falls back cleanly with cached headers'
  );
}

// ── 4. Events 6-Column Projection & Attribution Rollup Cache Tests ──────────

function a1LettersToColIndex(letters) {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function makeMockSheetsV4(eventsRows, { onBatchGet = null, failBatchGet = false } = {}) {
  const batchGetCalls = [];
  const getCalls = [];
  let batchGetCellsRead = 0;
  const api = {
    Spreadsheets: {
      Values: {
        get: (spreadsheetId, range) => {
          getCalls.push({ spreadsheetId, range });
          if (range === "'Events'!1:1") {
            return { range, values: [eventsRows[0] ? eventsRows[0].slice() : []] };
          }
          return { range, values: [] };
        },
        batchGet: (spreadsheetId, opts) => {
          batchGetCalls.push({ spreadsheetId, opts });
          if (failBatchGet) {
            throw new Error('Simulated Sheets v4 batchGet transient error');
          }
          if (typeof onBatchGet === 'function') {
            return onBatchGet(spreadsheetId, opts);
          }
          const valueRanges = (opts.ranges || []).map((range) => {
            const match = range.match(/!([A-Z]+)2:[A-Z]+$/);
            assert.ok(match, `Unexpected A1 range format: ${range}`);
            const colIdx = a1LettersToColIndex(match[1]);
            const col = [];
            for (let r = 1; r < eventsRows.length; r++) {
              col.push(eventsRows[r][colIdx] !== undefined ? eventsRows[r][colIdx] : '');
            }
            batchGetCellsRead += col.length;
            return { range, majorDimension: 'COLUMNS', values: [col] };
          });
          return { spreadsheetId, valueRanges };
        },
      },
    },
  };
  return {
    api,
    batchGetCalls,
    getCalls,
    getBatchGetCellsRead: () => batchGetCellsRead,
  };
}

// Test 14: computeOutreachAttributionRollup projects only 6 Events columns via Sheets v4 batchGet and never calls getDataRange
{
  const probe = loadAnalyticsGas();
  const fullHeaders = probe.ctx.getEventsSheetHeaderConfig_().defaultHeaders;
  const idxTs = fullHeaders.indexOf('Timestamp');
  const idxEvent = fullHeaders.indexOf('Event Name');
  const idxSource = fullHeaders.indexOf('URL Source');
  const idxMedium = fullHeaders.indexOf('UTM Medium');
  const idxCampaign = fullHeaders.indexOf('UTM Campaign');
  const idxContent = fullHeaders.indexOf('UTM Content');

  const makeEventRow = (ts, ev, src, med, camp, content) => {
    const row = new Array(fullHeaders.length).fill('');
    row[idxTs] = ts;
    row[idxEvent] = ev;
    row[idxSource] = src;
    row[idxMedium] = med;
    row[idxCampaign] = camp;
    row[idxContent] = content;
    return row;
  };

  const eventsRows = [
    fullHeaders.slice(),
    makeEventRow(
      '2026-12-22T10:05:00.000Z',
      'page_view',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta'
    ),
    makeEventRow(
      '2026-12-22T10:06:00.000Z',
      'game_start',
      'the_athletic',
      'outreach_social_dm',
      'partner_outreach_en',
      'hero_cta'
    ),
    makeEventRow(
      '2026-12-22T10:08:00.000Z',
      'press_kit_download',
      'panenka',
      'outreach_web_form',
      'partner_outreach_es',
      'press_kit'
    ),
    makeEventRow('2026-12-22T10:09:00.000Z', 'page_view', 'google', 'organic', '', ''),
  ];
  const referralsRows = [
    [
      'UTC Date',
      'UTM Source',
      'UTM Medium',
      'UTM Campaign',
      'UTM Content',
      'Locale',
      'Path',
      'Landings',
      'Last Updated',
    ],
    [
      '2026-12-22',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      4,
      '2026-12-22T10:00:00.000Z',
    ],
  ];

  // 14a: Sheets v4 batchGet with cached Events headers (zero row-1 reads, 1 batchGet with 6 ranges)
  const mockV4 = makeMockSheetsV4(eventsRows);
  const v4Env = loadAnalyticsGas(
    { Events: eventsRows, Outreach_Referrals: referralsRows },
    {},
    {
      enableCache: true,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
      sheetsApi: mockV4.api,
      spreadsheetId: 'sheet-v4-test',
    }
  );
  const v4Rollup = v4Env.ctx.computeOutreachAttributionRollup();

  assert.strictEqual(
    v4Env.sheets.Events._getDataRangeCalls,
    0,
    'computeOutreachAttributionRollup must NEVER call eventsSheet.getDataRange()'
  );
  assert.strictEqual(
    v4Env.sheets.Events._cellsRead,
    0,
    'SpreadsheetApp Events reads must be 0 when headers are cached and Sheets v4 batchGet succeeds'
  );
  assert.strictEqual(mockV4.getCalls.length, 0, 'Cached Events headers must avoid Values.get');
  assert.strictEqual(mockV4.batchGetCalls.length, 1, 'Must issue exactly 1 batchGet request');
  assert.strictEqual(mockV4.batchGetCalls[0].spreadsheetId, 'sheet-v4-test');
  assert.strictEqual(mockV4.batchGetCalls[0].opts.majorDimension, 'COLUMNS');
  assert.deepStrictEqual(Array.from(mockV4.batchGetCalls[0].opts.ranges), [
    "'Events'!A2:A",
    "'Events'!B2:B",
    "'Events'!U2:U",
    "'Events'!AF2:AF",
    "'Events'!AG2:AG",
    "'Events'!AT2:AT",
    "'Events'!S2:S",
  ]);

  // 14b: Fallback without Sheets v4 uses column-scoped getRange and matches v4 totals identically
  const fallbackEnv = loadAnalyticsGas(
    { Events: eventsRows, Outreach_Referrals: referralsRows },
    {},
    { enableCache: true, initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) } }
  );
  const fallbackRollup = fallbackEnv.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(
    fallbackEnv.sheets.Events._getDataRangeCalls,
    0,
    'Fallback must NEVER call eventsSheet.getDataRange()'
  );
  assert.strictEqual(
    fallbackEnv.sheets.Events._getRangeReadCalls.length,
    7,
    'Fallback must read only the 7 required columns via column-scoped getRange'
  );
  for (const call of fallbackEnv.sheets.Events._getRangeReadCalls) {
    assert.strictEqual(call.row, 2);
    assert.strictEqual(call.numRows, 4);
    assert.strictEqual(call.numCols, 1);
  }
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(v4Rollup.totals)),
    JSON.parse(JSON.stringify(fallbackRollup.totals))
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(v4Rollup.byPartner)),
    JSON.parse(JSON.stringify(fallbackRollup.byPartner))
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(v4Rollup.bySegment)),
    JSON.parse(JSON.stringify(fallbackRollup.bySegment))
  );
  assert.strictEqual(v4Rollup.totals.cookieless_landings, 4);
  assert.strictEqual(v4Rollup.totals.consented_visits, 1);
  assert.strictEqual(v4Rollup.totals.game_starts, 1);
  assert.strictEqual(v4Rollup.totals.press_kit_downloads, 1);

  console.log(
    '  ✓ computeOutreachAttributionRollup projects 6 Events columns via 1 Sheets v4 batchGet (0 getDataRange calls) with exact fallback parity'
  );
}

// Test 15: Ragged trailing-empty batchGet columns & Traffic Source / Source alias resolution
{
  const eventsRows = [
    ['Timestamp', 'Event Name', 'Extra1', 'Traffic Source', 'UTM Medium', 'UTM Campaign'],
    ['2026-12-22T10:00:00.000Z', 'page_view', 'x', 'the_athletic', 'outreach_email', 'camp_en'],
    ['2026-12-22T10:01:00.000Z', 'game_start', 'x', 'the_athletic', 'outreach_email', ''],
    ['2026-12-22T10:02:00.000Z', 'page_view', 'x', '', '', ''],
  ];
  const mockV4 = makeMockSheetsV4(eventsRows, {
    onBatchGet: (spreadsheetId, opts) => {
      assert.deepStrictEqual(Array.from(opts.ranges), [
        "'Events'!A2:A",
        "'Events'!B2:B",
        "'Events'!D2:D",
        "'Events'!E2:E",
        "'Events'!F2:F",
      ]);
      // Simulate Sheets API omitting trailing empty cells in columns D, E, and F
      return {
        spreadsheetId,
        valueRanges: [
          {
            range: "'Events'!A2:A",
            majorDimension: 'COLUMNS',
            values: [
              ['2026-12-22T10:00:00.000Z', '2026-12-22T10:01:00.000Z', '2026-12-22T10:02:00.000Z'],
            ],
          },
          {
            range: "'Events'!B2:B",
            majorDimension: 'COLUMNS',
            values: [['page_view', 'game_start', 'page_view']],
          },
          {
            range: "'Events'!D2:D",
            majorDimension: 'COLUMNS',
            values: [['the_athletic', 'the_athletic']],
          },
          {
            range: "'Events'!E2:E",
            majorDimension: 'COLUMNS',
            values: [['outreach_email', 'outreach_email']],
          },
          {
            range: "'Events'!F2:F",
            majorDimension: 'COLUMNS',
            values: [['camp_en']],
          },
        ],
      };
    },
  });

  const env = loadAnalyticsGas({ Events: eventsRows }, {}, { sheetsApi: mockV4.api });
  const rollup = env.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(env.sheets.Events._getDataRangeCalls, 0);
  assert.strictEqual(mockV4.getCalls.length, 1, "Uncached headers read 'Events'!1:1 once");
  assert.strictEqual(rollup.totals.consented_visits, 1);
  assert.strictEqual(rollup.totals.game_starts, 1);
  assert.strictEqual(rollup.byPartner.the_athletic.consented_visits, 1);
  assert.strictEqual(rollup.byPartner.the_athletic.game_starts, 1);
  assert.deepStrictEqual(Array.from(rollup.byPartner.the_athletic.campaigns), ['camp_en']);

  console.log(
    '  ✓ Ragged trailing-empty batchGet columns and Traffic Source alias resolve safely without dropping rows'
  );
}

// Test 16: Transient Sheets v4 batchGet error falls back to column-scoped getRange (never getDataRange)
{
  const eventsRows = [
    ['Timestamp', 'Event Name', 'Source', 'UTM Medium', 'UTM Campaign', 'UTM Content'],
    [
      '2026-12-22T12:00:00.000Z',
      'press_kit_download',
      'fourfourtwo',
      'outreach_email',
      'winter_push',
      'sidebar',
    ],
  ];
  const mockV4 = makeMockSheetsV4(eventsRows, { failBatchGet: true });
  const env = loadAnalyticsGas({ Events: eventsRows }, {}, { sheetsApi: mockV4.api });
  const rollup = env.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(mockV4.batchGetCalls.length, 1);
  assert.strictEqual(env.sheets.Events._getDataRangeCalls, 0);
  assert.strictEqual(env.sheets.Events._getRangeReadCalls.length, 6);
  assert.strictEqual(rollup.totals.press_kit_downloads, 1);
  assert.strictEqual(rollup.byPartner.fourfourtwo.press_kit_downloads, 1);

  console.log(
    '  ✓ Transient Sheets v4 batchGet failure falls back cleanly to column-scoped getRange'
  );
}

// Test 17: ScriptCache hit on repeated get_outreach_attribution, forceRefresh bypass, and runOutreachAttributionRollup cache refresh
{
  const eventsRows = [
    ['Timestamp', 'Event Name', 'URL Source', 'UTM Medium', 'UTM Campaign', 'UTM Content'],
    [
      '2026-12-22T10:05:00.000Z',
      'page_view',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
    ],
  ];
  const mockV4 = makeMockSheetsV4(eventsRows);
  const env = loadAnalyticsGas(
    { Events: eventsRows },
    { ADMIN_API_TOKEN: 'admin-secret' },
    { enableCache: true, sheetsApi: mockV4.api }
  );

  const post = (body) =>
    JSON.parse(env.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

  // Cold call populates ScriptCache
  const res1 = post({ type: 'get_outreach_attribution', adminToken: 'admin-secret' });
  assert.strictEqual(res1.status, 'success');
  assert.strictEqual(res1.totals.consented_visits, 1);
  assert.strictEqual(mockV4.batchGetCalls.length, 1);
  assert.ok(
    env.cacheStore.has('outreach_attribution_rollup_v1'),
    'handleGetOutreachAttribution must populate ScriptCache'
  );

  // Mutate underlying Events sheet; warm cached call must return cached totals with 0 new Events reads
  eventsRows.push([
    '2026-12-22T10:06:00.000Z',
    'game_start',
    'the_athletic',
    'outreach_email',
    'partner_outreach_en',
    'hero_cta',
  ]);
  env.sheets.Events._rows.push(eventsRows[eventsRows.length - 1]);

  const res2 = post({ type: 'get_outreach_attribution', adminToken: 'admin-secret' });
  assert.strictEqual(res2.status, 'success');
  assert.strictEqual(res2.generatedAt, res1.generatedAt);
  assert.strictEqual(res2.totals.game_starts, 0, 'Warm cache hit must not re-read Events');
  assert.strictEqual(mockV4.batchGetCalls.length, 1, 'Zero new batchGet calls on cache hit');

  // forceRefresh: true bypasses cache and refreshes it
  const res3 = post({
    type: 'get_outreach_attribution',
    adminToken: 'admin-secret',
    forceRefresh: true,
  });
  assert.strictEqual(res3.status, 'success');
  assert.strictEqual(res3.totals.game_starts, 1, 'forceRefresh must recompute fresh Events totals');
  assert.strictEqual(mockV4.batchGetCalls.length, 2);

  // Mutate Events again, run scheduled rollup, and confirm subsequent get_outreach_attribution serves refreshed cache with 0 reads
  eventsRows.push([
    '2026-12-22T10:07:00.000Z',
    'press_kit_download',
    'the_athletic',
    'outreach_email',
    'partner_outreach_en',
    'hero_cta',
  ]);
  env.sheets.Events._rows.push(eventsRows[eventsRows.length - 1]);

  const runRes = env.ctx.runOutreachAttributionRollup();
  assert.strictEqual(runRes.totals.press_kit_downloads, 1);
  assert.strictEqual(mockV4.batchGetCalls.length, 3);

  const res4 = post({ type: 'get_outreach_attribution', adminToken: 'admin-secret' });
  assert.strictEqual(res4.totals.press_kit_downloads, 1);
  assert.strictEqual(
    mockV4.batchGetCalls.length,
    3,
    'runOutreachAttributionRollup must refresh ScriptCache for subsequent get_outreach_attribution calls'
  );

  console.log(
    '  ✓ ScriptCache serves warm get_outreach_attribution with 0 Events reads, supports forceRefresh, and refreshes on daily rollup'
  );
}

// Test 18: 10,000-row full-width Events benchmark verifies 11.5x+ cell-read reduction and exact parity
{
  const probe = loadAnalyticsGas();
  const fullHeaders = probe.ctx.getEventsSheetHeaderConfig_().defaultHeaders;
  assert.ok(fullHeaders.length >= 69, `Expected >= 69 Events columns, got ${fullHeaders.length}`);

  const idxTs = fullHeaders.indexOf('Timestamp');
  const idxEvent = fullHeaders.indexOf('Event Name');
  const idxSource = fullHeaders.indexOf('URL Source');
  const idxMedium = fullHeaders.indexOf('UTM Medium');
  const idxCampaign = fullHeaders.indexOf('UTM Campaign');
  const idxContent = fullHeaders.indexOf('UTM Content');

  const NUM_ROWS = 10000;
  const eventsRows = [fullHeaders.slice()];
  const partnerPool = ['the_athletic', 'panenka', 'fourfourtwo', 'kicker'];
  const convEvents = ['page_view', 'game_start', 'press_kit_download'];
  for (let i = 0; i < NUM_ROWS; i++) {
    const row = new Array(fullHeaders.length).fill('');
    const day = String(1 + (i % 20)).padStart(2, '0');
    const sec = String(i % 60).padStart(2, '0');
    row[idxTs] = `2026-12-${day}T10:00:${sec}.000Z`;
    if (i % 25 === 0) {
      row[idxEvent] = convEvents[i % convEvents.length];
      row[idxSource] = partnerPool[i % partnerPool.length];
      row[idxMedium] = 'outreach_email';
      row[idxCampaign] = 'partner_outreach_en';
      row[idxContent] = i % 50 === 0 ? 'hero_cta' : 'press_kit';
    } else {
      row[idxEvent] = 'guess';
      row[idxSource] = 'direct';
      row[idxMedium] = 'organic';
    }
    eventsRows.push(row);
  }

  const mockV4 = makeMockSheetsV4(eventsRows);
  const v4Env = loadAnalyticsGas(
    { Events: eventsRows },
    { ADMIN_API_TOKEN: 'bench-secret' },
    {
      enableCache: true,
      initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) },
      sheetsApi: mockV4.api,
    }
  );
  const v4Cold = JSON.parse(
    v4Env.ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'get_outreach_attribution',
            adminToken: 'bench-secret',
          }),
        },
      })
      .getContent()
  );
  const coldCells = mockV4.getBatchGetCellsRead() + v4Env.sheets.Events._cellsRead;
  assert.strictEqual(coldCells, NUM_ROWS * 7, 'Cold rollup must read exactly 70,000 Events cells');
  assert.strictEqual(v4Env.sheets.Events._getDataRangeCalls, 0);

  const v4Warm = JSON.parse(
    v4Env.ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'get_outreach_attribution',
            adminToken: 'bench-secret',
          }),
        },
      })
      .getContent()
  );
  const warmDeltaCells = mockV4.getBatchGetCellsRead() + v4Env.sheets.Events._cellsRead - coldCells;
  assert.strictEqual(warmDeltaCells, 0, 'Warm cached call must read 0 Events cells');
  assert.deepStrictEqual(v4Warm.totals, v4Cold.totals);

  // Verify exact parity with column-scoped SpreadsheetApp fallback
  const fbEnv = loadAnalyticsGas(
    { Events: eventsRows },
    {},
    { enableCache: true, initialCache: { sheet_headers_v17_events: JSON.stringify(fullHeaders) } }
  );
  const fbRollup = fbEnv.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(fbEnv.sheets.Events._cellsRead, NUM_ROWS * 7);
  assert.strictEqual(fbEnv.sheets.Events._getDataRangeCalls, 0);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fbRollup.totals)), v4Cold.totals);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fbRollup.byPartner)), v4Cold.byPartner);

  console.log(
    `  ✓ 10,000-row x ${fullHeaders.length}-col benchmark read ${coldCells} cells cold (vs ${NUM_ROWS * fullHeaders.length} full-scan) and 0 cells warm with exact parity`
  );
}

// Test 19: Lossless daily compaction of Outreach_Referrals under lock + projected column reads + idempotent no-op
{
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const initialReferrals = [
    refHeaders,
    // Duplicate tuple #1 (3 rows, out-of-order timestamps, Date cell variant)
    [
      '2026-12-22',
      'The Athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      1,
      '2026-12-22T09:00:00.000Z',
    ],
    [
      new Date('2026-12-22T00:00:00.000Z'),
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      2,
      '2026-12-22T14:30:00.000Z',
    ],
    [
      '2026-12-22',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      1,
      '2026-12-22T11:15:00.000Z',
    ],
    // Distinct path (must NOT merge with tuple #1)
    [
      '2026-12-22',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/games/top_transfers.html',
      1,
      '2026-12-22T10:00:00.000Z',
    ],
    // Duplicate tuple #2 (2 rows for panenka in es)
    [
      '2026-12-22',
      'panenka',
      'outreach_email',
      'partner_outreach_es',
      'press_kit',
      'es',
      '/es/',
      3,
      '2026-12-22T08:00:00.000Z',
    ],
    [
      '2026-12-22',
      'panenka',
      'outreach_email',
      'partner_outreach_es',
      'press_kit',
      'es',
      '/es/',
      4,
      '2026-12-22T16:45:00.000Z',
    ],
    // Distinct date (must NOT merge with tuple #2)
    [
      '2026-12-23',
      'panenka',
      'outreach_email',
      'partner_outreach_es',
      'press_kit',
      'es',
      '/es/',
      2,
      '2026-12-23T07:00:00.000Z',
    ],
  ];

  const { ctx, sheets } = loadAnalyticsGas({ Outreach_Referrals: initialReferrals });
  const refSheet = sheets.Outreach_Referrals;

  // Pre-compaction rollup reads only the 7 required Outreach_Referrals columns (0 getDataRange calls)
  const rollupBefore = ctx.computeOutreachAttributionRollup();
  assert.strictEqual(
    refSheet._getDataRangeCalls,
    0,
    'computeOutreachAttributionRollup must read only required Outreach_Referrals columns without getDataRange'
  );
  assert.strictEqual(
    refSheet._getRangeReadCalls.filter((c) => c.row === 1 && c.numCols === 1 && c.numRows > 1)
      .length,
    7,
    'computeOutreachAttributionRollup must read exactly the 7 required Outreach_Referrals columns'
  );
  assert.strictEqual(rollupBefore.totals.cookieless_landings, 14);
  assert.strictEqual(rollupBefore.byPartner.the_athletic.cookieless_landings, 5);
  assert.strictEqual(rollupBefore.byPartner.panenka.cookieless_landings, 9);

  // Run daily rollup -> compacts 7 data rows down to 4 unique daily tuples via 1 setValues + 1 deleteRows
  const run1 = ctx.runOutreachAttributionRollup();
  assert.strictEqual(run1.compaction.compacted, true);
  assert.strictEqual(run1.compaction.rowsBefore, 7);
  assert.strictEqual(run1.compaction.rowsAfter, 4);
  assert.strictEqual(run1.compaction.rowsRemoved, 3);
  assert.strictEqual(refSheet._rows.length, 5, 'Header + 4 unique compacted rows');
  assert.deepStrictEqual(
    refSheet._rows[0],
    [...refHeaders, 'First Seen'],
    '10-column header schema upgraded with First Seen'
  );
  assert.strictEqual(refSheet._setValuesCalls.length, 1, 'Exactly 1 batched setValues call');
  assert.deepStrictEqual(refSheet._setValuesCalls[0], { row: 1, col: 1, numRows: 5, numCols: 10 });
  assert.strictEqual(refSheet._deleteRowsCalls.length, 1, 'Exactly 1 deleteRows call');
  assert.deepStrictEqual(refSheet._deleteRowsCalls[0], { rowPosition: 6, howMany: 3 });

  // Verify summed landings, latest ISO lastUpdated, and earliest ISO firstSeen per compacted row
  assert.deepStrictEqual(refSheet._rows[1], [
    '2026-12-22',
    'the_athletic',
    'outreach_email',
    'partner_outreach_en',
    'hero_cta',
    'en',
    '/',
    4,
    '2026-12-22T14:30:00.000Z',
    '2026-12-22T09:00:00.000Z',
  ]);
  assert.deepStrictEqual(refSheet._rows[2], [
    '2026-12-22',
    'the_athletic',
    'outreach_email',
    'partner_outreach_en',
    'hero_cta',
    'en',
    '/games/top_transfers.html',
    1,
    '2026-12-22T10:00:00.000Z',
    '2026-12-22T10:00:00.000Z',
  ]);
  assert.deepStrictEqual(refSheet._rows[3], [
    '2026-12-22',
    'panenka',
    'outreach_email',
    'partner_outreach_es',
    'press_kit',
    'es',
    '/es/',
    7,
    '2026-12-22T16:45:00.000Z',
    '2026-12-22T08:00:00.000Z',
  ]);
  assert.deepStrictEqual(refSheet._rows[4], [
    '2026-12-23',
    'panenka',
    'outreach_email',
    'partner_outreach_es',
    'press_kit',
    'es',
    '/es/',
    2,
    '2026-12-23T07:00:00.000Z',
    '2026-12-23T07:00:00.000Z',
  ]);

  // Post-compaction rollup totals, byPartner, and bySegment must match pre-compaction identically
  const rollupAfter = ctx.computeOutreachAttributionRollup();
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(rollupAfter.totals)),
    JSON.parse(JSON.stringify(rollupBefore.totals))
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(rollupAfter.byPartner)),
    JSON.parse(JSON.stringify(rollupBefore.byPartner))
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(rollupAfter.bySegment)),
    JSON.parse(JSON.stringify(rollupBefore.bySegment))
  );

  // Second rollup on already-compacted sheet must be a no-op (0 additional setValues / deleteRows)
  const run2 = ctx.runOutreachAttributionRollup();
  assert.strictEqual(run2.compaction.compacted, false);
  assert.strictEqual(run2.compaction.rowsBefore, 4);
  assert.strictEqual(run2.compaction.rowsAfter, 4);
  assert.strictEqual(run2.compaction.rowsRemoved, 0);
  assert.strictEqual(refSheet._setValuesCalls.length, 1, 'No-op run must not rewrite sheet');
  assert.strictEqual(refSheet._deleteRowsCalls.length, 1, 'No-op run must not delete rows');

  console.log(
    '  ✓ Lossless daily compaction reduces duplicate Outreach_Referrals rows with exact rollup parity and skips rewrite when unique'
  );
}

// Test 20: Bounded jittered retries, exhaustion, fail-fast non-retryables, and doPost lock_timeout metadata
{
  const baseProps = {
    ADMIN_API_TOKEN: 'admin-secret',
    OUTREACH_WEBHOOK_URL: 'https://script.google.com/macros/s/outreach/exec',
    OUTREACH_API_TOKEN: 'outreach-secret',
  };

  // 20a: Retries locked, HTTP 429, HTTP 503, and transient fetch exception, succeeding on attempt 5
  {
    let callIdx = 0;
    const sequence = [
      () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({ status: 'error', code: 'locked', retryable: true, message: 'Busy' }),
      }),
      () => ({
        getResponseCode: () => 429,
        getContentText: () => 'Rate limited',
      }),
      () => ({
        getResponseCode: () => 503,
        getContentText: () => 'Service unavailable',
      }),
      () => {
        throw new Error('Transient DNS failure');
      },
      () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ status: 'ok' }),
      }),
    ];
    const { ctx, urlFetchCalls, sleepCalls } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => sequence[callIdx++](),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, true);
    assert.strictEqual(res.sync.attempts, 5);
    assert.strictEqual(res.sync.retryable, false);
    assert.strictEqual(urlFetchCalls.length, 5);
    assert.ok(
      urlFetchCalls.every((c) => c.lockHeldDuringFetch === false),
      'Lock must never be held during sync retries'
    );
    assert.strictEqual(sleepCalls.length, 4, 'Must sleep between each failed attempt');
    const totalSleepMs = sleepCalls.reduce((a, b) => a + b, 0);
    assert.ok(totalSleepMs > 0 && totalSleepMs <= 45000, `Total sleep bounded: ${totalSleepMs}ms`);
  }

  // 20b: Retry exhaustion on persistent { status: 'error', code: 'busy' } returns retryable metadata
  {
    const { ctx, urlFetchCalls, sleepCalls } = loadAnalyticsGas({}, baseProps, {
      fetchResponder: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ status: 'error', code: 'busy', message: 'Locked' }),
      }),
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.code, 'busy');
    assert.strictEqual(res.sync.retryable, true);
    assert.strictEqual(res.sync.attempts, 5);
    assert.strictEqual(urlFetchCalls.length, 5);
    assert.strictEqual(sleepCalls.length, 4);
    const totalSleepMs = sleepCalls.reduce((a, b) => a + b, 0);
    assert.ok(totalSleepMs <= 45000, `Exhaustion total sleep bounded: ${totalSleepMs}ms`);
  }

  // 20c: Fail-fast (1 attempt, 0 sleeps) on Unauthorized, HTTP 400/401/403, and HTTP 200 invalid JSON
  {
    const nonRetryableCases = [
      {
        label: 'JSON error Unauthorized',
        code: 200,
        body: JSON.stringify({ status: 'error', message: 'Unauthorized' }),
      },
      { label: 'HTTP 400', code: 400, body: JSON.stringify({ status: 'error', retryable: true }) },
      { label: 'HTTP 401', code: 401, body: JSON.stringify({ status: 'unauthorized' }) },
      { label: 'HTTP 403', code: 403, body: 'Forbidden' },
      { label: 'HTTP 200 invalid JSON', code: 200, body: '<html>error</html>' },
    ];
    for (const tc of nonRetryableCases) {
      const { ctx, urlFetchCalls, sleepCalls } = loadAnalyticsGas({}, baseProps, {
        fetchResponder: () => ({
          getResponseCode: () => tc.code,
          getContentText: () => tc.body,
        }),
      });
      const res = ctx.runOutreachAttributionRollup();
      assert.strictEqual(res.sync.synced, false, `${tc.label} must fail`);
      assert.strictEqual(res.sync.retryable, false, `${tc.label} must be non-retryable`);
      assert.strictEqual(res.sync.attempts, 1, `${tc.label} must not retry`);
      assert.strictEqual(urlFetchCalls.length, 1, `${tc.label} must issue exactly 1 fetch`);
      assert.strictEqual(sleepCalls.length, 0, `${tc.label} must not sleep`);
    }
  }

  // 20d: doPost run_outreach_attribution_rollup returns code='lock_timeout' and retryable=true on contention
  {
    const { ctx } = loadAnalyticsGas({}, baseProps, { lockAvailable: false });
    const postRes = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_outreach_attribution_rollup',
              adminToken: 'admin-secret',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(postRes.status, 'error');
    assert.strictEqual(postRes.code, 'lock_timeout');
    assert.strictEqual(postRes.retryable, true);
    assert.strictEqual(postRes.rollup.code, 'lock_timeout');
    assert.strictEqual(postRes.rollup.retryable, true);
    assert.strictEqual(postRes.rollup.sync.code, 'lock_timeout');
    assert.strictEqual(postRes.rollup.sync.retryable, true);
  }

  // 20e: OUTREACH_SYNC_MAX_ELAPSED_MS stops further retries early when slow fetches exhaust the 90s wall-clock cap
  {
    let clockMs = 1_700_000_000_000;
    const { ctx, urlFetchCalls, sleepCalls } = loadAnalyticsGas({}, baseProps, {
      nowFn: () => clockMs,
      onSleep: (ms) => {
        clockMs += ms;
      },
      fetchResponder: () => {
        clockMs += 50000;
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({ status: 'error', code: 'locked', retryable: true, message: 'Busy' }),
        };
      },
    });
    assert.strictEqual(vm.runInContext('OUTREACH_SYNC_MAX_ELAPSED_MS', ctx), 90000);
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.code, 'locked');
    assert.strictEqual(res.sync.retryable, true);
    assert.strictEqual(res.sync.attempts, 2, 'Must exit early once elapsed time reaches 90s');
    assert.strictEqual(urlFetchCalls.length, 2);
    assert.strictEqual(sleepCalls.length, 1, 'Must not sleep after 90s wall-clock cap is exceeded');
  }

  // 20f: OUTREACH_SYNC_MAX_ELAPSED_MS skips sleeping when next backoff delay would exceed remaining cap
  {
    let clockMs = 1_700_000_000_000;
    const { ctx, urlFetchCalls, sleepCalls } = loadAnalyticsGas({}, baseProps, {
      nowFn: () => clockMs,
      onSleep: (ms) => {
        clockMs += ms;
      },
      fetchResponder: () => {
        clockMs += 89500;
        return {
          getResponseCode: () => 503,
          getContentText: () => 'Service unavailable',
        };
      },
    });
    const res = ctx.runOutreachAttributionRollup();
    assert.strictEqual(res.sync.synced, false);
    assert.strictEqual(res.sync.code, 'http_503');
    assert.strictEqual(res.sync.retryable, true);
    assert.strictEqual(res.sync.attempts, 1);
    assert.strictEqual(urlFetchCalls.length, 1);
    assert.strictEqual(
      sleepCalls.length,
      0,
      'Must skip backoff sleep when delay exceeds remaining elapsed budget'
    );
  }

  // 20g: gas_outreach/Code.js syncOutreachAttribution uses ATTRIBUTION_SYNC_LOCK_WAIT_MS (5000ms) while keeping INGEST_LOCK_WAIT_MS (15000ms)
  {
    const { ctx, lockEvents } = loadOutreachGas(
      {},
      { OUTREACH_API_TOKEN: 'outreach-secret' },
      { lockAvailable: false }
    );
    assert.strictEqual(vm.runInContext('ATTRIBUTION_SYNC_LOCK_WAIT_MS', ctx), 5000);
    assert.strictEqual(vm.runInContext('INGEST_LOCK_WAIT_MS', ctx), 15000);

    const lockedRes = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'sync_outreach_attribution',
              token: 'outreach-secret',
              partners: { the_athletic: { cookieless_landings: 1 } },
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(lockedRes.status, 'error');
    assert.strictEqual(lockedRes.code, 'locked');
    assert.strictEqual(lockedRes.retryable, true);
    assert.ok(
      lockedRes.message.includes('5000ms'),
      `Expected 5000ms wait in lock error message, got: ${lockedRes.message}`
    );
    const tryLockEvents = lockEvents.filter((e) => e.action === 'tryLock');
    assert.strictEqual(tryLockEvents.length, 1);
    assert.strictEqual(tryLockEvents[0].waitMs, 5000);
  }

  console.log(
    '  ✓ runOutreachAttributionRollup retries transient lock/429/5xx/fetch errors with bounded backoff, enforces 90s elapsed cap, uses 5s outreach sync lock wait, fails fast on non-retryables, and exposes lock_timeout metadata'
  );
}

// Test 21: runOutreachAttributionRollup overwrites in place, trims trailing rows, skips redundant styling, and retains prior rows on setValues failure
{
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const initialReferrals = [
    refHeaders,
    [
      '2026-12-22',
      'the_athletic',
      'outreach_email',
      'partner_outreach_en',
      'hero_cta',
      'en',
      '/',
      5,
      '2026-12-22T10:00:00.000Z',
    ],
    [
      '2026-12-22',
      'panenka',
      'outreach_email',
      'partner_outreach_es',
      'press_kit',
      'es',
      '/es/',
      3,
      '2026-12-22T11:00:00.000Z',
    ],
  ];

  // 21a. Overwrite-then-trim, conditional header styling, and zero-row cleanup
  const { ctx, sheets } = loadAnalyticsGas({ Outreach_Referrals: initialReferrals });
  ctx.runOutreachAttributionRollup();

  const summarySheet = sheets.Outreach_Attribution_Rollup;
  assert.ok(summarySheet, 'Outreach_Attribution_Rollup sheet must be created');
  assert.strictEqual(
    summarySheet._clearContentsCalls,
    0,
    'runOutreachAttributionRollup must never call clearContents()'
  );
  assert.strictEqual(
    summarySheet._setValuesCalls.length,
    1,
    'Initial outreach rollup must write headers + data in one setValues() call'
  );
  assert.deepStrictEqual(summarySheet._setValuesCalls[0], {
    row: 1,
    col: 1,
    numRows: 3,
    numCols: 11,
  });
  assert.strictEqual(summarySheet._styleCalls, 1, 'New summary sheet must style row 1 once');
  assert.strictEqual(summarySheet._deleteRowsCalls.length, 0);
  assert.strictEqual(summarySheet._rows.length, 3);

  // Shrink from 2 segments to 1 segment
  sheets.Outreach_Referrals = createMockSheet('Outreach_Referrals', [
    refHeaders,
    initialReferrals[1],
  ]);
  ctx.runOutreachAttributionRollup();
  assert.strictEqual(summarySheet._clearContentsCalls, 0);
  assert.strictEqual(summarySheet._setValuesCalls.length, 2);
  assert.deepStrictEqual(summarySheet._setValuesCalls[1], {
    row: 1,
    col: 1,
    numRows: 2,
    numCols: 11,
  });
  assert.deepStrictEqual(
    summarySheet._deleteRowsCalls,
    [{ rowPosition: 3, howMany: 1 }],
    'Shrinking outreach rollup must trim only stale trailing rows'
  );
  assert.strictEqual(
    summarySheet._styleCalls,
    1,
    'Matching header row must not trigger redundant styleHeaderRange_ calls'
  );
  assert.strictEqual(summarySheet._rows.length, 2);
  assert.strictEqual(summarySheet._rows[1][0], 'the_athletic');

  // Header mismatch re-triggers styling
  summarySheet.getRange(1, 1, 1, 1).setValues([['Legacy Source']]);
  const styleBeforeMismatch = summarySheet._styleCalls;
  ctx.runOutreachAttributionRollup();
  assert.strictEqual(
    summarySheet._styleCalls,
    styleBeforeMismatch + 1,
    'Header mismatch must re-apply styleHeaderRange_'
  );

  // Zero-segment rollup keeps row 1 headers and trims row 2+
  sheets.Outreach_Referrals = createMockSheet('Outreach_Referrals', [refHeaders]);
  ctx.runOutreachAttributionRollup();
  assert.strictEqual(summarySheet._clearContentsCalls, 0);
  assert.strictEqual(summarySheet._rows.length, 1);
  assert.strictEqual(summarySheet._rows[0][0], 'UTM Source');
  assert.deepStrictEqual(summarySheet._deleteRowsCalls.slice(-1)[0], {
    rowPosition: 2,
    howMany: 1,
  });

  // 21b. Mid-write setValues failure retains prior Outreach_Attribution_Rollup rows
  const priorSummaryRows = [
    [
      'UTM Source',
      'UTM Campaign',
      'UTM Content',
      'Cookieless Landings',
      'Consented Visits',
      'Game Starts',
      'Press Kit Downloads',
      'Last Referral At',
      'Rollup Updated At',
    ],
    [
      'prior_partner',
      'partner_outreach_en',
      'hero_cta',
      9,
      2,
      1,
      0,
      '2026-12-21T00:00:00.000Z',
      '2026-12-21T03:00:00.000Z',
    ],
  ];
  const failRun = loadAnalyticsGas({
    Outreach_Referrals: initialReferrals,
    Outreach_Attribution_Rollup: priorSummaryRows,
  });
  const failSummary = failRun.sheets.Outreach_Attribution_Rollup;
  failSummary._setFailNextSetValues(new Error('Simulated Sheets RPC timeout on outreach rollup'));
  assert.throws(
    () => failRun.ctx.runOutreachAttributionRollup(),
    /Simulated Sheets RPC timeout on outreach rollup/
  );
  assert.strictEqual(failSummary._clearContentsCalls, 0);
  assert.strictEqual(failSummary._deleteRowsCalls.length, 0);
  assert.deepStrictEqual(
    failSummary._rows,
    priorSummaryRows,
    'Simulated setValues failure must leave prior Outreach_Attribution_Rollup rows intact'
  );

  console.log(
    '  ✓ runOutreachAttributionRollup overwrites in place, trims trailing rows, skips redundant styling, and retains prior rows on setValues failure'
  );
}

// ── 22. Short-form video & social rollup aggregation (cookieless vs consented) ──
{
  const initialSheets = {
    Outreach_Referrals: [
      [
        'UTC Date',
        'UTM Source',
        'UTM Medium',
        'UTM Campaign',
        'UTM Content',
        'Locale',
        'Path',
        'Landings',
        'Last Updated',
      ],
      [
        '2026-12-27',
        'youtube',
        'shorts',
        'top_transfers_daily',
        '',
        'en',
        '/games/top_transfers.html',
        4,
        '2026-12-27T10:00:00.000Z',
      ],
      [
        '2026-12-27',
        'instagram',
        'reels',
        'player_chain_daily',
        'es',
        'es',
        '/es/games/player_chain.html',
        2,
        '2026-12-27T11:00:00.000Z',
      ],
      [
        '2026-12-27',
        'tiktok',
        'social',
        'daily_clip',
        '',
        'en',
        '/',
        1,
        '2026-12-27T12:00:00.000Z',
      ],
    ],
    Events: [
      ['Timestamp', 'Event Name', 'URL Source', 'UTM Medium', 'UTM Campaign', 'UTM Content'],
      ['2026-12-27T10:05:00.000Z', 'page_view', 'youtube', 'shorts', 'top_transfers_daily', ''],
      ['2026-12-27T10:06:00.000Z', 'game_start', 'youtube', 'shorts', 'top_transfers_daily', ''],
      ['2026-12-27T11:05:00.000Z', 'page_view', 'instagram', 'reels', 'player_chain_daily', 'es'],
      ['2026-12-27T12:10:00.000Z', 'page_view', 'google', 'organic', 'seo', ''],
      ['2026-12-27T12:15:00.000Z', 'page_view', 'google_ads', 'cpc', 'brand', ''],
    ],
  };

  const { ctx } = loadAnalyticsGas(initialSheets);
  const rollup = ctx.computeOutreachAttributionRollup();
  assert.strictEqual(rollup.totals.cookieless_landings, 7);
  assert.strictEqual(rollup.totals.consented_visits, 2);
  assert.strictEqual(rollup.totals.game_starts, 1);
  assert.strictEqual(rollup.byPartner.youtube.cookieless_landings, 4);
  assert.strictEqual(rollup.byPartner.youtube.consented_visits, 1);
  assert.strictEqual(rollup.byPartner.youtube.game_starts, 1);
  assert.strictEqual(rollup.byPartner.instagram.cookieless_landings, 2);
  assert.strictEqual(rollup.byPartner.instagram.consented_visits, 1);
  assert.strictEqual(rollup.byPartner.tiktok.cookieless_landings, 1);
  assert.strictEqual(rollup.byPartner.tiktok.consented_visits, 0);
  assert.strictEqual(rollup.byPartner.google, undefined, 'organic must not appear in rollup');
  assert.strictEqual(rollup.byPartner.google_ads, undefined, 'cpc must not appear in rollup');
  console.log(
    '  ✓ Rollup separates cookieless_landings and consented_visits for shorts, reels, and social'
  );
}

// ── 23. Cross-file OUTREACH_UTM_MEDIUMS parity & Python uploader verification ──
{
  const outreachReferralSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'outreach-referral.js'),
    'utf8'
  );
  const bootstrapSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'runtime-bootstrap.js'),
    'utf8'
  );
  const gasSrc = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

  // Extract mediums from src/footy-ui/js/outreach-referral.js
  const referralMatch = outreachReferralSrc.match(
    /const\s+OUTREACH_UTM_MEDIUMS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/
  );
  assert.ok(referralMatch, 'outreach-referral.js must define OUTREACH_UTM_MEDIUMS Set');
  const referralMediums = [...referralMatch[1].matchAll(/['"]([a-z0-9_]+)['"]/g)]
    .map((m) => m[1])
    .sort();

  // Extract mediums from src/footy-ui/js/runtime-bootstrap.js regexes (legacy/unscoped + generic standard)
  const bootstrapRegexMatches = [
    ...bootstrapSrc.matchAll(/(\/[^\n]*utm_medium=[^\n]*\/([a-z]*))\.test\(/g),
  ];
  assert.strictEqual(
    bootstrapRegexMatches.length,
    2,
    'runtime-bootstrap.js must define both unscoped and generic-standard utm_medium regex gates'
  );
  const expandedBootstrapMediums = [];
  const bootstrapRegexes = [];
  for (const m of bootstrapRegexMatches) {
    const rawPattern = m[1];
    const flags = m[2];
    const patternBody = rawPattern.slice(1, rawPattern.lastIndexOf('/'));
    bootstrapRegexes.push(new RegExp(patternBody, flags));

    const groupMatch = patternBody.match(/utm_medium=\(\?:([^)]*\([^)]*\)[^)]*|[^)]+)\)/);
    assert.ok(groupMatch, 'runtime-bootstrap.js utm_medium regex must list supported mediums');
    const rawGroup = groupMatch[1];
    const outreachSub = rawGroup.match(/outreach_\(\?:([^)]+)\)/);
    if (outreachSub) {
      for (const suffix of outreachSub[1].split('|')) {
        expandedBootstrapMediums.push(`outreach_${suffix}`);
      }
    }
    const remainder = rawGroup.replace(/outreach_\(\?:[^)]+\)/g, '');
    for (const token of remainder.split('|')) {
      const cleaned = token.trim();
      if (cleaned) expandedBootstrapMediums.push(cleaned);
    }
  }
  expandedBootstrapMediums.sort();

  const campaignRegexMatch = bootstrapSrc.match(/(\/[^\n]*utm_campaign=[^\n]*\/([a-z]*))\.test\(/);
  assert.ok(
    campaignRegexMatch,
    'runtime-bootstrap.js must define utm_campaign scope regex for generic standard mediums'
  );
  const rawCampPattern = campaignRegexMatch[1];
  const bootstrapCampaignRe = new RegExp(
    rawCampPattern.slice(1, rawCampPattern.lastIndexOf('/')),
    campaignRegexMatch[2]
  );

  // Extract mediums from google-apps-script.js
  const gasMatch = gasSrc.match(/const\s+OUTREACH_UTM_MEDIUMS\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(gasMatch, 'google-apps-script.js must define OUTREACH_UTM_MEDIUMS map');
  const gasMediums = [...gasMatch[1].matchAll(/([a-z0-9_]+)\s*:\s*true/g)].map((m) => m[1]).sort();

  const expectedMediums = [
    'comment_reply',
    'email',
    'organic_social',
    'organic_video',
    'outreach_email',
    'outreach_social_dm',
    'outreach_web_form',
    'reels',
    'referral',
    'shorts',
    'social',
  ];

  assert.deepStrictEqual(
    referralMediums,
    expectedMediums,
    'outreach-referral.js OUTREACH_UTM_MEDIUMS must contain all 11 standard + legacy mediums'
  );
  assert.deepStrictEqual(
    gasMediums,
    expectedMediums,
    'google-apps-script.js OUTREACH_UTM_MEDIUMS must contain all 11 standard + legacy mediums'
  );
  assert.deepStrictEqual(
    expandedBootstrapMediums,
    expectedMediums,
    'runtime-bootstrap.js utm_medium matchers must contain all 11 standard + legacy mediums'
  );
  assert.deepStrictEqual(
    referralMediums,
    gasMediums,
    'Client and Apps Script OUTREACH_UTM_MEDIUMS must be identical'
  );
  assert.deepStrictEqual(
    expandedBootstrapMediums,
    referralMediums,
    'runtime-bootstrap.js and outreach-referral.js mediums must be identical'
  );

  // Verify the compiled bootstrap regexes match all 11 mediums and enforce campaign scoping on generic mediums
  const [unscopedRe, genericRe] = bootstrapRegexes;
  const matchesBootstrapGate = (qs) =>
    unscopedRe.test(qs) || (genericRe.test(qs) && bootstrapCampaignRe.test(qs));

  for (const m of [
    'outreach_email',
    'outreach_social_dm',
    'outreach_web_form',
    'shorts',
    'reels',
    'comment_reply',
    'social',
  ]) {
    assert.strictEqual(
      matchesBootstrapGate(`?utm_medium=${m}`),
      true,
      `Gate must match legacy ${m}`
    );
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=test&utm_medium=${m.toUpperCase()}&utm_campaign=c`),
      true,
      `Gate must match uppercase ${m}`
    );
  }
  for (const m of ['email', 'organic_social', 'organic_video', 'referral']) {
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=partner&utm_medium=${m}&utm_campaign=partner_outreach_en`),
      true,
      `Gate must match generic ${m} with partner_outreach_en`
    );
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=youtube&utm_medium=${m}&utm_campaign=top_transfers_daily`),
      true,
      `Gate must match generic ${m} with *_daily`
    );
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=youtube&utm_medium=${m}&utm_campaign=linem_up_reply`),
      true,
      `Gate must match generic ${m} with *_reply`
    );
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=blog&utm_medium=${m}`),
      false,
      `Gate must reject generic ${m} without scoped campaign`
    );
    assert.strictEqual(
      matchesBootstrapGate(`?utm_source=blog&utm_medium=${m}&utm_campaign=unrelated_promo`),
      false,
      `Gate must reject generic ${m} with unrelated campaign`
    );
  }
  for (const unsupported of ['organic', 'cpc', 'social_share', 'shorts_extra', 'reels2']) {
    assert.strictEqual(
      matchesBootstrapGate(
        `?utm_source=test&utm_medium=${unsupported}&utm_campaign=partner_outreach_en`
      ),
      false,
      `Gate must reject unsupported medium ${unsupported}`
    );
  }

  // Verify Python uploader & social config scripts emit GA4-standard mediums in the supported set
  const supportedSet = new Set(expectedMediums);
  const ytUploaderSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts', 'youtube_uploader.py'),
    'utf8'
  );
  const dailyShortsSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts', 'upload_daily_shorts.py'),
    'utf8'
  );
  const igUploaderSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts', 'instagram_uploader.py'),
    'utf8'
  );
  const socialConfigSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts', 'social_config.py'),
    'utf8'
  );

  assert.ok(
    /medium\s*=\s*["']organic_video["']/.test(ytUploaderSrc),
    'scripts/youtube_uploader.py must emit medium="organic_video"'
  );
  assert.ok(
    /medium\s*=\s*["']organic_video["']/.test(dailyShortsSrc),
    'scripts/upload_daily_shorts.py must emit medium="organic_video"'
  );
  assert.ok(
    /medium\s*=\s*["']organic_video["']/.test(igUploaderSrc),
    'scripts/instagram_uploader.py must emit medium="organic_video"'
  );
  assert.ok(
    /medium\s*=\s*["']organic_social["']/.test(socialConfigSrc),
    'scripts/social_config.py must emit medium="organic_social"'
  );
  assert.ok(supportedSet.has('organic_video'), 'Supported set must include organic_video');
  assert.ok(supportedSet.has('organic_social'), 'Supported set must include organic_social');
  assert.ok(supportedSet.has('email'), 'Supported set must include email');
  assert.ok(supportedSet.has('referral'), 'Supported set must include referral');
  assert.ok(supportedSet.has('shorts'), 'Supported set must retain legacy shorts');
  assert.ok(supportedSet.has('reels'), 'Supported set must retain legacy reels');
  assert.ok(supportedSet.has('comment_reply'), 'Supported set must retain legacy comment_reply');

  console.log(
    '  ✓ Cross-file OUTREACH_UTM_MEDIUMS parity verified across client, Apps Script, and Python uploaders'
  );
}

// ── 24. Client presence gate: webdriver, bot UAs, hidden-tab deferral, dwell, early interaction, consent cancellation ──
{
  const testUrl =
    'https://playmaker.best/?utm_source=tifo_football&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero_cta';

  // 24a. navigator.webdriver === true sends zero pings
  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.js']) {
    const env = createMockBrowser(testUrl, { consent: null, bundle, webdriver: true });
    env.flushAnimationFrames();
    env.dispatchWindowEvent('pointerdown');
    env.advanceTime(5000);
    assert.strictEqual(
      env.fetchCalls.length,
      0,
      `${bundle}: navigator.webdriver === true must send zero outreach_referral pings`
    );
  }

  // 24b. Known headless browsers, crawlers, and email security scanner UAs send zero pings
  const botUserAgents = [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/128.0.0.0 Safari/537.36',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mimecast/1.0 Security Link Scanner',
    'Proofpoint URL Defense Scanner',
    'Barracuda Sentinel Link Protection',
    'Microsoft Office/16.0 (Windows NT 10.0; SafeLinks)',
    'curl/8.4.0',
    'python-requests/2.31.0',
  ];
  for (const ua of botUserAgents) {
    const env = createMockBrowser(testUrl, {
      consent: null,
      bundle: 'games/footy-shell.js',
      userAgent: ua,
    });
    env.flushAnimationFrames();
    env.dispatchWindowEvent('keydown');
    env.advanceTime(5000);
    assert.strictEqual(env.fetchCalls.length, 0, `Bot/scanner UA must send zero pings: ${ua}`);
  }

  // 24c. Hidden-tab deferral: starts hidden (0 pings), waits until visible -> first paint -> 1500ms dwell
  {
    const env = createMockBrowser(testUrl, {
      consent: null,
      bundle: 'games/footy-ui.js',
      visibilityState: 'hidden',
    });
    env.flushAnimationFrames();
    env.advanceTime(10000);
    env.dispatchWindowEvent('pointerdown');
    assert.strictEqual(env.fetchCalls.length, 0, 'Hidden tab must send zero pings');

    env.setVisibility('visible');
    assert.strictEqual(
      env.fetchCalls.length,
      0,
      'Becoming visible must still wait for first paint'
    );
    env.flushAnimationFrames();
    env.advanceTime(1499);
    assert.strictEqual(env.fetchCalls.length, 0, 'Must wait full 1500ms visible dwell');
    const visListenersBeforeSend = env.getListenerCount('document', 'visibilitychange');
    env.advanceTime(1);
    assert.strictEqual(env.fetchCalls.length, 1, 'Expected 1 ping after visible paint + 1500ms');
    assert.strictEqual(
      env.getListenerCount('document', 'visibilitychange'),
      visListenersBeforeSend - 1,
      'Must clean up outreach visibilitychange listener after send'
    );
    assert.strictEqual(
      env.getListenerCount('window', 'pointerdown'),
      0,
      'Must clean up pointerdown listener after send'
    );
  }

  // 24d. Pausing dwell timer when tab leaves visible and resuming when returning to visible
  {
    const env = createMockBrowser(testUrl, {
      consent: null,
      bundle: 'games/footy-shell.js',
      visibilityState: 'visible',
    });
    env.flushAnimationFrames();
    env.advanceTime(700);
    assert.strictEqual(env.fetchCalls.length, 0);

    env.setVisibility('hidden');
    env.advanceTime(5000);
    assert.strictEqual(
      env.fetchCalls.length,
      0,
      'Hidden time must not count toward visible dwell timer'
    );

    env.setVisibility('visible');
    env.advanceTime(799);
    assert.strictEqual(env.fetchCalls.length, 0, 'Must require remaining 800ms of visible dwell');
    env.advanceTime(1);
    assert.strictEqual(
      env.fetchCalls.length,
      1,
      'Expected 1 ping after cumulative 1500ms visible dwell'
    );
  }

  // 24e. Early visible user interaction (pointerdown, keydown, scroll) triggers 1 ping after first paint
  for (const evtType of ['pointerdown', 'keydown', 'scroll']) {
    const env = createMockBrowser(testUrl, {
      consent: null,
      bundle: 'games/footy-ui.js',
      visibilityState: 'visible',
    });
    // Interaction before first visible paint must not fire
    env.dispatchWindowEvent(evtType);
    assert.strictEqual(
      env.fetchCalls.length,
      0,
      `${evtType} before first visible paint must not send ping`
    );

    env.flushAnimationFrames();
    // Clicking inside cookie consent banner must not prematurely trigger cookieless ping
    if (evtType === 'pointerdown') {
      env.dispatchWindowEvent('pointerdown', {
        target: { closest: (sel) => (sel === '#fa-cookie-consent-banner' ? {} : null) },
      });
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        'pointerdown inside consent banner must not send premature cookieless ping'
      );
    }

    env.dispatchWindowEvent(evtType);
    assert.strictEqual(
      env.fetchCalls.length,
      1,
      `${evtType} after first visible paint must trigger 1 ping immediately`
    );
    // Advancing past dwell must not double-send
    env.advanceTime(3000);
    assert.strictEqual(env.fetchCalls.length, 1, 'Dwell timer must be cancelled after interaction');
    assert.strictEqual(env.getListenerCount('window', evtType), 0, 'Must clean up listener');
  }

  // 24f. Consent change to granted or denied before dwell completes cancels pending cookieless ping
  for (const newConsent of ['granted', 'denied']) {
    const env = createMockBrowser(testUrl, {
      consent: null,
      bundle: 'games/footy-shell.js',
      visibilityState: 'visible',
    });
    env.flushAnimationFrames();
    env.advanceTime(500);
    env.mockWin.FootyUI.FootyConsent.setConsent(newConsent);
    env.advanceTime(2000);
    const outreachCalls = env.fetchCalls.filter((c) => {
      try {
        return JSON.parse(c.opts.body).type === 'outreach_referral';
      } catch (_) {
        return false;
      }
    });
    assert.strictEqual(
      outreachCalls.length,
      0,
      `Changing consent to ${newConsent} before dwell completes must cancel cookieless ping`
    );
  }

  console.log(
    '  ✓ Client presence gate enforces webdriver/bot blocking, hidden-tab deferral, 1500ms dwell, early interaction, and consent-change cancellation'
  );
}

// ── 25. Server rollup scanner burst (10s cross-link) & post-send proximity (60s) filtering ──
{
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const prospectHeaders = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
  ];

  // 25a. Cross-link 10s burst filtering works gracefully even when Outreach - English/Spanish tabs are absent
  {
    const { ctx } = loadAnalyticsGas({
      Outreach_Referrals: [
        refHeaders,
        // Scanner burst: 2 distinct utm_content links for same partner within 10s (2.5s apart) -> filtered
        [
          '2026-12-27',
          'burst_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-27T12:00:00.000Z',
        ],
        [
          '2026-12-27',
          'burst_partner',
          'outreach_email',
          'partner_outreach_en',
          'press_kit',
          'en',
          '/marketing.html',
          1,
          '2026-12-27T12:00:02.500Z',
        ],
        // Human clicking two different links 15 seconds apart (> 10s) -> counted
        [
          '2026-12-27',
          'slow_human',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-27T13:00:00.000Z',
        ],
        [
          '2026-12-27',
          'slow_human',
          'outreach_email',
          'partner_outreach_en',
          'press_kit',
          'en',
          '/marketing.html',
          1,
          '2026-12-27T13:00:15.000Z',
        ],
        // Same utm_content twice within 1s -> NOT a cross-link burst, counted
        [
          '2026-12-27',
          'same_link_human',
          'outreach_email',
          'partner_outreach_en',
          'hero_cta',
          'en',
          '/',
          1,
          '2026-12-27T14:00:00.000Z',
        ],
        [
          '2026-12-27',
          'same_link_human',
          'outreach_email',
          'partner_outreach_en',
          'hero_cta',
          'en',
          '/',
          1,
          '2026-12-27T14:00:01.000Z',
        ],
        // Non-outreach_email medium (shorts) with 2 distinct contents 1s apart -> NOT filtered
        [
          '2026-12-27',
          'youtube',
          'shorts',
          'daily_short',
          'clip_a',
          'en',
          '/',
          1,
          '2026-12-27T15:00:00.000Z',
        ],
        [
          '2026-12-27',
          'youtube',
          'shorts',
          'daily_short',
          'clip_b',
          'en',
          '/',
          1,
          '2026-12-27T15:00:01.000Z',
        ],
      ],
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.burst_partner.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.burst_partner.filtered_bot_landings, 2);
    assert.strictEqual(rollup.byPartner.slow_human.cookieless_landings, 2);
    assert.strictEqual(rollup.byPartner.slow_human.filtered_bot_landings, 0);
    assert.strictEqual(rollup.byPartner.same_link_human.cookieless_landings, 2);
    assert.strictEqual(rollup.byPartner.same_link_human.filtered_bot_landings, 0);
    assert.strictEqual(rollup.byPartner.youtube.cookieless_landings, 2);
    assert.strictEqual(rollup.byPartner.youtube.filtered_bot_landings, 0);
    assert.strictEqual(rollup.totals.cookieless_landings, 6);
    assert.strictEqual(rollup.totals.filtered_bot_landings, 2);
  }

  // 25b. Post-send 60s proximity filtering from Outreach - English & Outreach - Spanish
  {
    const { ctx } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Post Send Bot',
          'editorial',
          'bot@example.com',
          '',
          '',
          'Subj',
          'Body',
          '2026-12-27T10:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'Human Reader',
          'editorial',
          'human@example.com',
          '',
          '',
          'Subj',
          'Body',
          '2026-12-27T10:00:00.000Z',
          '',
        ],
      ],
      'Outreach - Spanish': [
        prospectHeaders,
        [
          'SENT',
          'Diario Bot ES',
          'editorial',
          'bot@es.example.com',
          '',
          '',
          'Asunto',
          'Cuerpo',
          '2026-12-27T11:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders,
        // Single-link hit 20s after Sent Timestamp -> filtered by 60s post-send rule
        [
          '2026-12-27',
          'post_send_bot',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-27T10:00:20.000Z',
        ],
        // Single-link hit exactly 60s after Sent Timestamp -> filtered
        [
          '2026-12-27',
          'diario_bot_es',
          'outreach_email',
          'partner_outreach_es',
          'game_link',
          'es',
          '/es/',
          1,
          '2026-12-27T11:01:00.000Z',
        ],
        // Single-link hit 301s after Sent Timestamp -> counted normally as human
        [
          '2026-12-27',
          'human_reader',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-27T10:05:01.000Z',
        ],
      ],
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.post_send_bot.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.post_send_bot.filtered_bot_landings, 1);
    assert.strictEqual(rollup.byPartner.diario_bot_es.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.diario_bot_es.filtered_bot_landings, 1);
    assert.strictEqual(rollup.byPartner.human_reader.cookieless_landings, 1);
    assert.strictEqual(rollup.byPartner.human_reader.filtered_bot_landings, 0);
    assert.strictEqual(rollup.totals.cookieless_landings, 1);
    assert.strictEqual(rollup.totals.filtered_bot_landings, 2);
  }

  // 25b-pt. Post-send 60s proximity filtering from Outreach - Portuguese (and graceful skip when absent)
  {
    const { ctx } = loadAnalyticsGas({
      'Outreach - Portuguese': [
        prospectHeaders,
        [
          'SENT',
          'Trivela Bot PT',
          'editorial',
          'bot@trivela.example',
          '',
          '',
          'Assunto',
          'Corpo',
          '2026-12-27T12:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'Leitor Humano PT',
          'editorial',
          'leitor@trivela.example',
          '',
          '',
          'Assunto',
          'Corpo',
          '2026-12-27T12:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders,
        // Single-link PT hit 30s after Sent Timestamp -> filtered by 60s post-send rule
        [
          '2026-12-27',
          'trivela_bot_pt',
          'outreach_email',
          'partner_outreach_pt',
          'game_link',
          'pt',
          '/pt/',
          1,
          '2026-12-27T12:00:30.000Z',
        ],
        // Single-link PT hit 301s after Sent Timestamp -> counted normally as human
        [
          '2026-12-27',
          'leitor_humano_pt',
          'outreach_email',
          'partner_outreach_pt',
          'game_link',
          'pt',
          '/pt/',
          1,
          '2026-12-27T12:05:01.000Z',
        ],
      ],
    });

    const sentByPartner = ctx.readOutreachSentTimestampsByPartner_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.ok(
      Array.isArray(sentByPartner.trivela_bot_pt) && sentByPartner.trivela_bot_pt.length === 1,
      'readOutreachSentTimestampsByPartner_ must load Outreach - Portuguese Sent Timestamps'
    );
    assert.ok(
      Array.isArray(sentByPartner.leitor_humano_pt) && sentByPartner.leitor_humano_pt.length === 1,
      'readOutreachSentTimestampsByPartner_ must load all Outreach - Portuguese rows'
    );

    const scannerFlags = ctx.markOutreachScannerRows_(
      [
        {
          source: 'trivela_bot_pt',
          medium: 'outreach_email',
          content: 'game_link',
          eventMs: Date.parse('2026-12-27T12:00:30.000Z'),
        },
        {
          source: 'leitor_humano_pt',
          medium: 'outreach_email',
          content: 'game_link',
          eventMs: Date.parse('2026-12-27T12:05:01.000Z'),
        },
      ],
      sentByPartner
    );
    assert.deepStrictEqual(Array.from(scannerFlags), [true, false]);

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.trivela_bot_pt.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.trivela_bot_pt.filtered_bot_landings, 1);
    assert.strictEqual(rollup.byPartner.leitor_humano_pt.cookieless_landings, 1);
    assert.strictEqual(rollup.byPartner.leitor_humano_pt.filtered_bot_landings, 0);
    assert.strictEqual(rollup.totals.cookieless_landings, 1);
    assert.strictEqual(rollup.totals.filtered_bot_landings, 1);
  }

  // 25c. December 27 dataset (13 scanner rows across 5 partners) yields 0 cookieless_landings and 13 filtered_bot_landings without deleting raw rows
  {
    const dec27Rows = [
      refHeaders,
      // tifo_football (3 rows, 6.7s-9.1s post-send, paired links 200ms-2200ms apart)
      [
        '2026-12-27',
        'tifo_football',
        'outreach_email',
        'partner_outreach_en',
        'game_link',
        'en',
        '/',
        1,
        '2026-12-27T09:00:06.700Z',
      ],
      [
        '2026-12-27',
        'tifo_football',
        'outreach_email',
        'partner_outreach_en',
        'press_kit',
        'en',
        '/marketing.html',
        1,
        '2026-12-27T09:00:06.900Z',
      ],
      [
        '2026-12-27',
        'tifo_football',
        'outreach_email',
        'partner_outreach_en',
        'game_link',
        'en',
        '/',
        1,
        '2026-12-27T09:00:09.100Z',
      ],
      // wordfinder_yourdictionary (3 rows, 11.2s-14.7s post-send)
      [
        '2026-12-27',
        'wordfinder_yourdictionary',
        'outreach_email',
        'partner_outreach_en',
        'game_link',
        'en',
        '/',
        1,
        '2026-12-27T09:01:11.200Z',
      ],
      [
        '2026-12-27',
        'wordfinder_yourdictionary',
        'outreach_email',
        'partner_outreach_en',
        'press_kit',
        'en',
        '/marketing.html',
        1,
        '2026-12-27T09:01:11.350Z',
      ],
      [
        '2026-12-27',
        'wordfinder_yourdictionary',
        'outreach_email',
        'partner_outreach_en',
        'press_kit',
        'en',
        '/marketing.html',
        1,
        '2026-12-27T09:01:14.712Z',
      ],
      // puzzmo (2 rows, 18.0s-18.093s post-send, 93ms apart)
      [
        '2026-12-27',
        'puzzmo',
        'outreach_email',
        'partner_outreach_en',
        'game_link',
        'en',
        '/',
        1,
        '2026-12-27T09:02:18.000Z',
      ],
      [
        '2026-12-27',
        'puzzmo',
        'outreach_email',
        'partner_outreach_en',
        'press_kit',
        'en',
        '/marketing.html',
        1,
        '2026-12-27T09:02:18.093Z',
      ],
      // radioestadio_onda_cero (3 rows, 24.0s-27.5s post-send)
      [
        '2026-12-27',
        'radioestadio_onda_cero',
        'outreach_email',
        'partner_outreach_es',
        'game_link',
        'es',
        '/es/',
        1,
        '2026-12-27T09:03:24.000Z',
      ],
      [
        '2026-12-27',
        'radioestadio_onda_cero',
        'outreach_email',
        'partner_outreach_es',
        'press_kit',
        'es',
        '/es/marketing.html',
        1,
        '2026-12-27T09:03:25.100Z',
      ],
      [
        '2026-12-27',
        'radioestadio_onda_cero',
        'outreach_email',
        'partner_outreach_es',
        'game_link',
        'es',
        '/es/',
        1,
        '2026-12-27T09:03:27.512Z',
      ],
      // xataka (2 rows, 31.8s-32.3s post-send)
      [
        '2026-12-27',
        'xataka',
        'outreach_email',
        'partner_outreach_es',
        'game_link',
        'es',
        '/es/',
        1,
        '2026-12-27T09:04:31.800Z',
      ],
      [
        '2026-12-27',
        'xataka',
        'outreach_email',
        'partner_outreach_es',
        'press_kit',
        'es',
        '/es/marketing.html',
        1,
        '2026-12-27T09:04:32.300Z',
      ],
    ];

    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Tifo Football',
          'youtube',
          'a@tifo.example',
          '',
          '',
          'S',
          'B',
          '2026-12-27T09:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'WordFinder YourDictionary',
          'games',
          'b@wf.example',
          '',
          '',
          'S',
          'B',
          '2026-12-27T09:01:00.000Z',
          '',
        ],
        [
          'SENT',
          'Puzzmo',
          'games',
          'c@puzzmo.example',
          '',
          '',
          'S',
          'B',
          '2026-12-27T09:02:00.000Z',
          '',
        ],
      ],
      'Outreach - Spanish': [
        prospectHeaders,
        [
          'SENT',
          'Radioestadio Onda Cero',
          'radio',
          'd@ondacero.example',
          '',
          '',
          'S',
          'B',
          '2026-12-27T09:03:00.000Z',
          '',
        ],
        [
          'SENT',
          'Xataka',
          'media',
          'e@xataka.example',
          '',
          '',
          'S',
          'B',
          '2026-12-27T09:04:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: dec27Rows,
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.totals.cookieless_landings, 0);
    assert.strictEqual(rollup.totals.filtered_bot_landings, 13);
    assert.strictEqual(rollup.totals.active_partners, 0);
    for (const slug of [
      'tifo_football',
      'wordfinder_yourdictionary',
      'puzzmo',
      'radioestadio_onda_cero',
      'xataka',
    ]) {
      assert.strictEqual(rollup.byPartner[slug].cookieless_landings, 0);
      assert.ok(rollup.byPartner[slug].filtered_bot_landings >= 2);
    }
    assert.strictEqual(
      sheets.Outreach_Referrals._rows.length,
      14,
      'Raw Outreach_Referrals rows (header + 13 rows) must remain intact for audit'
    );
  }

  console.log(
    '  ✓ Server rollup filters 10s multi-content bursts and 60s post-send scanner rows into filtered_bot_landings without deleting raw rows'
  );
}

// ── 26. GA4-standard mediums + campaign scope guard across client & server + email scanner filter ──
{
  // 26a. Client outreach-referral.js accepts GA4-standard mediums with scoped campaigns
  for (const [medium, campaign] of [
    ['email', 'partner_outreach_en'],
    ['referral', 'partner_outreach_es'],
    ['organic_social', 'partner_outreach_pt'],
    ['organic_video', 'top_transfers_daily'],
    ['organic_social', 'linem_up_reply'],
    ['organic_social', 'comment_reply'],
  ]) {
    const env = createMockBrowser(
      `https://playmaker.best/?utm_source=test_partner&utm_medium=${medium}&utm_campaign=${campaign}`,
      { consent: null, bundle: 'games/footy-ui.js', visibilityState: 'visible' }
    );
    env.flushAnimationFrames();
    env.advanceTime(1500);
    assert.strictEqual(
      env.fetchCalls.length,
      1,
      `Client must send 1 cookieless ping for ${medium} + ${campaign}`
    );
    const body = JSON.parse(env.fetchCalls[0].opts.body);
    assert.strictEqual(body.utm_medium, medium);
    assert.strictEqual(body.utm_campaign, campaign);
  }

  // 26b. Client ignores unrelated generic standard mediums (e.g., utm_medium=referral without outreach campaign)
  for (const url of [
    'https://playmaker.best/?utm_source=random_blog&utm_medium=referral',
    'https://playmaker.best/?utm_source=random_blog&utm_medium=referral&utm_campaign=spring_promo',
    'https://playmaker.best/?utm_source=newsletter&utm_medium=email&utm_campaign=weekly_digest',
    'https://playmaker.best/?utm_source=youtube&utm_medium=organic_video&utm_campaign=brand_trailer',
  ]) {
    const env = createMockBrowser(url, {
      consent: null,
      bundle: 'games/footy-ui.js',
      visibilityState: 'visible',
    });
    env.flushAnimationFrames();
    env.advanceTime(2000);
    assert.strictEqual(
      env.fetchCalls.length,
      0,
      `Client must ignore unrelated generic medium URL: ${url}`
    );
  }

  // 26c. Server handleOutreachReferral enforces campaign scope guard on generic standard mediums
  const { ctx } = loadAnalyticsGas({});
  const postReferral = (payload) =>
    JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'outreach_referral',
              host: 'playmaker.best',
              path: '/',
              ...payload,
            }),
          },
        })
        .getContent()
    );

  assert.strictEqual(
    postReferral({
      utm_source: 'men_in_blazers',
      utm_medium: 'email',
      utm_campaign: 'partner_outreach_en',
    }).status,
    'success',
    'handleOutreachReferral must accept email + partner_outreach_en'
  );
  assert.strictEqual(
    postReferral({
      utm_source: 'random_blog',
      utm_medium: 'referral',
      utm_campaign: 'unrelated_link',
    }).status,
    'ignored',
    'handleOutreachReferral must ignore referral without outreach campaign'
  );
  assert.strictEqual(
    postReferral({
      utm_source: 'legacy_partner',
      utm_medium: 'outreach_email',
      utm_campaign: '',
    }).status,
    'success',
    'handleOutreachReferral must continue accepting legacy outreach_email'
  );

  // 26d. Email scanner burst filter also applies to standardized utm_medium='email'
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const emailScannerEnv = loadAnalyticsGas({
    Outreach_Referrals: [
      refHeaders,
      [
        '2026-12-28',
        'std_burst_partner',
        'email',
        'partner_outreach_en',
        'game_link',
        'en',
        '/',
        1,
        '2026-12-28T10:00:00.000Z',
      ],
      [
        '2026-12-28',
        'std_burst_partner',
        'email',
        'partner_outreach_en',
        'press_kit',
        'en',
        '/marketing.html',
        1,
        '2026-12-28T10:00:02.000Z',
      ],
      // Unrelated referral row in Outreach_Referrals must be ignored by rollup
      [
        '2026-12-28',
        'random_blog',
        'referral',
        'unrelated_promo',
        'sidebar',
        'en',
        '/',
        5,
        '2026-12-28T10:05:00.000Z',
      ],
    ],
  });
  const emailScannerRollup = emailScannerEnv.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(emailScannerRollup.byPartner.std_burst_partner.cookieless_landings, 0);
  assert.strictEqual(emailScannerRollup.byPartner.std_burst_partner.filtered_bot_landings, 2);
  assert.strictEqual(
    emailScannerRollup.byPartner.random_blog,
    undefined,
    'Unrelated referral row must not appear in outreach rollup'
  );

  console.log(
    '  ✓ GA4-standard mediums + campaign scope guard verified across client, server ingestion, and email scanner filter'
  );
}

// ── 27. 7-day Visitor ID cross-session attribution & incremental touchpoint persistence ──
{
  const evHeaders = [
    'Timestamp',
    'Event Name',
    'Visitor ID',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];

  // 27a. Men in Blazers real-world scenario: outreach page_view -> 40 min later game_start with empty UTMs
  const mibVisitor = 'e920666d-38ba-4945-83f4-03e3df8e75a7';
  const expiredVisitor = '11111111-2222-3333-4444-555555555555';
  const lastTouchVisitor = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  const eventsRows = [
    evHeaders,
    // 1. Men in Blazers legacy outreach_email landing
    [
      '2026-12-27T11:44:16.000Z',
      'page_view',
      mibVisitor,
      'men_in_blazers',
      'outreach_email',
      'partner_outreach_en',
      'game_more_or_less',
    ],
    // 2. Same visitor returns 40 minutes later in a new tab -> empty UTMs -> unattributed page_view (MUST increment consented_visits via 7-day Visitor ID join)
    ['2026-12-27T12:24:00.000Z', 'page_view', mibVisitor, '', '', '', ''],
    // 3. Same visitor starts more_or_less game -> MUST increment game_starts for men_in_blazers
    ['2026-12-27T12:24:16.000Z', 'game_start', mibVisitor, '', '', '', ''],
    // 4. Same visitor downloads press kit 2 hours later -> MUST increment press_kit_downloads
    ['2026-12-27T14:00:00.000Z', 'press_kit_download', mibVisitor, '', '', '', ''],
    // 5. Blank Visitor ID game_start -> MUST NOT be attributed
    ['2026-12-27T12:30:00.000Z', 'game_start', '', '', '', '', ''],
    // 6. Unrelated generic referral page_view (not outreach-scoped) -> MUST NOT create touchpoint or count
    ['2026-12-27T12:31:00.000Z', 'page_view', 'non-outreach-v', 'blog', 'referral', 'promo', ''],
    ['2026-12-27T12:35:00.000Z', 'game_start', 'non-outreach-v', '', '', '', ''],
    // 7. Expired (> 7 days) touchpoint -> game_start at +8 days MUST NOT be attributed
    [
      '2026-12-18T10:00:00.000Z',
      'page_view',
      expiredVisitor,
      'old_partner',
      'email',
      'partner_outreach_en',
      'hero',
    ],
    ['2026-12-26T10:00:01.000Z', 'game_start', expiredVisitor, '', '', '', ''],
    // 8. Last-touch precedence: visitor clicks partner_a, then partner_b, then starts game -> attributed to partner_b
    [
      '2026-12-27T09:00:00.000Z',
      'page_view',
      lastTouchVisitor,
      'partner_a',
      'email',
      'partner_outreach_en',
      'hero_a',
    ],
    [
      '2026-12-27T10:00:00.000Z',
      'page_view',
      lastTouchVisitor,
      'partner_b',
      'organic_video',
      'top_transfers_daily',
      'es',
    ],
    ['2026-12-27T10:30:00.000Z', 'game_start', lastTouchVisitor, '', '', '', ''],
  ];

  const env = loadAnalyticsGas({ Events: eventsRows });
  const rollup = env.ctx.computeOutreachAttributionRollup();

  assert.strictEqual(rollup.byPartner.men_in_blazers.consented_visits, 2);
  assert.strictEqual(
    rollup.byPartner.men_in_blazers.game_starts,
    1,
    'Cross-session game_start 40 min later must increment game_starts for men_in_blazers'
  );
  assert.strictEqual(
    rollup.byPartner.men_in_blazers.press_kit_downloads,
    1,
    'Cross-session press_kit_download must increment press_kit_downloads for men_in_blazers'
  );
  const mibSeg = rollup.bySegment.find(
    (s) =>
      s.utm_source === 'men_in_blazers' &&
      s.utm_campaign === 'partner_outreach_en' &&
      s.utm_content === 'game_more_or_less'
  );
  assert.ok(mibSeg, 'men_in_blazers segment must exist');
  assert.strictEqual(mibSeg.game_starts, 1);
  assert.strictEqual(mibSeg.press_kit_downloads, 1);

  assert.strictEqual(
    rollup.byPartner.old_partner.game_starts,
    0,
    'Events outside the 7-day attribution window must NOT be attributed'
  );
  assert.strictEqual(
    rollup.byPartner.partner_a.game_starts,
    0,
    'Earlier touchpoint must not receive conversion after later touchpoint'
  );
  assert.strictEqual(
    rollup.byPartner.partner_b.game_starts,
    1,
    'Most recent outreach touchpoint (last-touch) must receive cross-session game_start'
  );
  assert.strictEqual(
    rollup.byPartner.blog,
    undefined,
    'Unrelated referral without outreach campaign must not appear in rollup'
  );

  // 27b. Incremental rollup persists active visitor touchpoints and joins delta game_start rows
  const incEnv = loadAnalyticsGas({
    Events: [
      evHeaders,
      [
        '2026-12-27T11:44:16.000Z',
        'page_view',
        mibVisitor,
        'men_in_blazers',
        'email',
        'partner_outreach_en',
        'hero',
      ],
      [
        '2026-12-10T10:00:00.000Z',
        'page_view',
        expiredVisitor,
        'ancient_partner',
        'outreach_email',
        'partner_outreach_en',
        'old',
      ],
    ],
  });
  const run1 = incEnv.ctx.runOutreachAttributionRollup();
  assert.strictEqual(run1.totals.consented_visits, 2);
  assert.strictEqual(run1.totals.game_starts, 0);

  const savedMeta = JSON.parse(
    incEnv.ctx.PropertiesService.getScriptProperties().getProperty('OUTREACH_ROLLUP_WATERMARK_V1')
  );
  assert.strictEqual(savedMeta.schemaVersion, 5);
  assert.ok(
    savedMeta.vt && savedMeta.vt[mibVisitor],
    'Active visitor touchpoint must be persisted in watermark metadata'
  );
  assert.strictEqual(
    savedMeta.vt[expiredVisitor],
    undefined,
    'Expired (>7d) visitor touchpoint must be pruned from persisted metadata'
  );

  // Append a cross-session game_start in a later delta batch and run incremental rollup
  incEnv.sheets.Events._rows.push([
    '2026-12-28T11:44:16.000Z',
    'game_start',
    mibVisitor,
    '',
    '',
    '',
    '',
  ]);
  const run2Rollup = incEnv.ctx.computeOutreachAttributionRollup();
  assert.strictEqual(run2Rollup.incremental, true, 'Second run must execute incrementally');
  assert.strictEqual(
    run2Rollup.byPartner.men_in_blazers.game_starts,
    1,
    'Incremental rollup must join delta game_start using persisted Visitor ID touchpoints'
  );

  // Force full scan must match incremental totals identically
  const fullBackfill = incEnv.ctx.computeOutreachAttributionRollup(null, { forceFullScan: true });
  assert.strictEqual(fullBackfill.incremental, false);
  assert.strictEqual(fullBackfill.byPartner.men_in_blazers.game_starts, 1);

  console.log(
    '  ✓ 7-day Visitor ID cross-session attribution, window bounds, last-touch precedence, and incremental touchpoint persistence verified'
  );
}

// ── 28. Consented Events scanner filtering, visitorTouchpoints protection, 10-column Filtered Bot Landings, ghost-row suppression & v3 rescan ──
{
  const evHeaders = [
    'Timestamp',
    'Event Name',
    'Visitor ID',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];
  const refHeaders = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const prospectHeaders = [
    'Status',
    'Company / Entity',
    'Role',
    'Email',
    'Notes',
    'Link',
    'Subject',
    'Body',
    'Sent Timestamp',
    'Reply',
  ];

  // 28a. Post-send 60s scanner filtering on consented Events across EN, ES, PT-BR + visitorTouchpoints isolation + raw row preservation
  {
    const botVisitorEn = 'v-bot-mib-54s';
    const botVisitorEs = 'v-bot-es-30s';
    const botVisitorPt = 'v-bot-pt-45s';
    const humanVisitorEn = 'v-human-en-120s';

    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'BOUNCED',
          'Men in Blazers',
          'editorial',
          'hello@meninblazers.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'Human Partner EN',
          'editorial',
          'editor@humanpartner.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
      ],
      'Outreach - Spanish': [
        prospectHeaders,
        [
          'SENT',
          'Marca Bot ES',
          'editorial',
          'bot@marca.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T11:00:00.000Z',
          '',
        ],
      ],
      'Outreach - Portuguese': [
        prospectHeaders,
        [
          'SENT',
          'Trivela Bot PT',
          'editorial',
          'bot@trivela.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T12:00:00.000Z',
          '',
        ],
      ],
      Events: [
        evHeaders,
        // Men in Blazers scanner page_view 54.07s after bounced send -> MUST be filtered
        [
          '2026-12-30T10:00:54.070Z',
          'page_view',
          botVisitorEn,
          'men_in_blazers',
          'outreach_email',
          'partner_outreach_en',
          'game_more_or_less',
        ],
        // Subsequent game_start & press_kit_download from same bot Visitor ID -> MUST NOT be attributed
        ['2026-12-30T10:05:00.000Z', 'game_start', botVisitorEn, '', '', '', ''],
        ['2026-12-30T10:06:00.000Z', 'press_kit_download', botVisitorEn, '', '', '', ''],
        // Spanish scanner game_start 30s after send -> MUST be filtered
        [
          '2026-12-30T11:00:30.000Z',
          'game_start',
          botVisitorEs,
          'marca_bot_es',
          'email',
          'partner_outreach_es',
          'game_link',
        ],
        // Portuguese scanner press_kit_download 45s after send -> MUST be filtered
        [
          '2026-12-30T12:00:45.000Z',
          'press_kit_download',
          botVisitorPt,
          'trivela_bot_pt',
          'outreach_email',
          'partner_outreach_pt',
          'press_kit',
        ],
        // Genuine human visit 360s after send -> MUST count & seed visitorTouchpoints
        [
          '2026-12-30T10:06:00.000Z',
          'page_view',
          humanVisitorEn,
          'human_partner_en',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
        // Cross-session human game_start 10 min later -> MUST attribute via visitorTouchpoints
        ['2026-12-30T10:16:00.000Z', 'game_start', humanVisitorEn, '', '', '', ''],
      ],
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.men_in_blazers.consented_visits, 0);
    assert.strictEqual(rollup.byPartner.men_in_blazers.game_starts, 0);
    assert.strictEqual(rollup.byPartner.men_in_blazers.press_kit_downloads, 0);
    assert.strictEqual(rollup.byPartner.men_in_blazers.last_referral_at, '');
    assert.strictEqual(rollup.byPartner.men_in_blazers.filtered_bot_landings, 1);

    assert.strictEqual(rollup.byPartner.marca_bot_es.game_starts, 0);
    assert.strictEqual(rollup.byPartner.marca_bot_es.filtered_bot_landings, 1);

    assert.strictEqual(rollup.byPartner.trivela_bot_pt.press_kit_downloads, 0);
    assert.strictEqual(rollup.byPartner.trivela_bot_pt.filtered_bot_landings, 1);

    assert.strictEqual(
      rollup.visitorTouchpoints[botVisitorEn],
      undefined,
      'Scanner-flagged Events row must NEVER write into visitorTouchpoints'
    );
    assert.strictEqual(
      rollup.visitorTouchpoints[botVisitorEs],
      undefined,
      'ES scanner-flagged Events row must NEVER write into visitorTouchpoints'
    );
    assert.strictEqual(
      rollup.visitorTouchpoints[botVisitorPt],
      undefined,
      'PT scanner-flagged Events row must NEVER write into visitorTouchpoints'
    );
    assert.ok(
      rollup.visitorTouchpoints[humanVisitorEn],
      'Human Events row >60s post-send must seed visitorTouchpoints'
    );

    assert.strictEqual(rollup.byPartner.human_partner_en.consented_visits, 1);
    assert.strictEqual(rollup.byPartner.human_partner_en.game_starts, 1);
    assert.strictEqual(rollup.byPartner.human_partner_en.filtered_bot_landings, 0);
    assert.strictEqual(rollup.totals.consented_visits, 1);
    assert.strictEqual(rollup.totals.game_starts, 1);
    assert.strictEqual(rollup.totals.press_kit_downloads, 0);
    assert.strictEqual(rollup.totals.filtered_bot_landings, 3);
    assert.strictEqual(rollup.totals.active_partners, 1);
    assert.strictEqual(
      sheets.Events._rows.length,
      8,
      'Raw Events rows (header + 7 rows) must remain untouched for audit'
    );
  }

  // 28b. 10-second multi-content burst on consented Events (email only; non-email mediums & same-content unaffected)
  {
    const burstVisitor = 'v-burst-ev';
    const { ctx } = loadAnalyticsGas({
      Events: [
        evHeaders,
        // Email burst: 2 distinct utm_content within 3 seconds -> both filtered
        [
          '2026-12-30T14:00:00.000Z',
          'page_view',
          burstVisitor,
          'burst_email_partner',
          'email',
          'partner_outreach_en',
          'game_link',
        ],
        [
          '2026-12-30T14:00:03.000Z',
          'page_view',
          burstVisitor,
          'burst_email_partner',
          'email',
          'partner_outreach_en',
          'press_kit',
        ],
        // Follow-up game_start from burst visitor -> MUST NOT attribute
        ['2026-12-30T14:05:00.000Z', 'game_start', burstVisitor, '', '', '', ''],
        // Non-email medium (organic_video) with 2 distinct contents within 2s -> MUST NOT be filtered
        [
          '2026-12-30T14:00:00.000Z',
          'page_view',
          'v-yt-1',
          'youtube',
          'organic_video',
          'top_transfers_daily',
          'en',
        ],
        [
          '2026-12-30T14:00:02.000Z',
          'page_view',
          'v-yt-2',
          'youtube',
          'organic_video',
          'top_transfers_daily',
          'es',
        ],
        // Same-content human email visit + game_start within 4s -> MUST NOT be filtered
        [
          '2026-12-30T14:10:00.000Z',
          'page_view',
          'v-same-content',
          'same_content_human',
          'outreach_email',
          'partner_outreach_en',
          'hero',
        ],
        [
          '2026-12-30T14:10:04.000Z',
          'game_start',
          'v-same-content',
          'same_content_human',
          'outreach_email',
          'partner_outreach_en',
          'hero',
        ],
      ],
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.burst_email_partner.consented_visits, 0);
    assert.strictEqual(rollup.byPartner.burst_email_partner.game_starts, 0);
    assert.strictEqual(rollup.byPartner.burst_email_partner.filtered_bot_landings, 2);
    assert.strictEqual(rollup.visitorTouchpoints[burstVisitor], undefined);

    assert.strictEqual(rollup.byPartner.youtube.consented_visits, 2);
    assert.strictEqual(rollup.byPartner.youtube.filtered_bot_landings, 0);

    assert.strictEqual(rollup.byPartner.same_content_human.consented_visits, 1);
    assert.strictEqual(rollup.byPartner.same_content_human.game_starts, 1);
    assert.strictEqual(rollup.byPartner.same_content_human.filtered_bot_landings, 0);
  }

  // 28c. Sent Timestamp lookup is loaded once per computeOutreachAttributionRollup run and shared across Referrals & Events
  {
    const { ctx } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Shared Partner',
          'editorial',
          'shared@example.com',
          '',
          '',
          'S',
          'B',
          '2026-12-30T15:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders,
        [
          '2026-12-30',
          'shared_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-30T15:00:15.000Z',
        ],
      ],
      Events: [
        evHeaders,
        [
          '2026-12-30T15:00:25.000Z',
          'page_view',
          'v-shared-bot',
          'shared_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
      ],
    });

    let readSentCalls = 0;
    const origReadSent = ctx.readOutreachSentTimestampsByPartner_;
    ctx.readOutreachSentTimestampsByPartner_ = function (...args) {
      readSentCalls++;
      return origReadSent.apply(this, args);
    };

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(
      readSentCalls,
      1,
      'readOutreachSentTimestampsByPartner_ must be called once per rollup run and shared across Outreach_Referrals and Events'
    );
    assert.strictEqual(rollup.byPartner.shared_partner.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.shared_partner.consented_visits, 0);
    assert.strictEqual(rollup.byPartner.shared_partner.filtered_bot_landings, 2);
  }

  // 28d. runOutreachAttributionRollup writes 11-column headers, exposes Filtered Bot Landings & Filtered Events Bots, suppresses ghost rows, and preserves Events bot counts across incremental runs
  {
    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'BOUNCED',
          'Ghost Only Bot',
          'editorial',
          'ghost@example.com',
          '',
          '',
          'S',
          'B',
          '2026-12-30T16:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'Mixed Partner',
          'editorial',
          'mixed@example.com',
          '',
          '',
          'S',
          'B',
          '2026-12-30T16:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders,
        // Ghost-only bot landing 10s post-send
        [
          '2026-12-30',
          'ghost_only_bot',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          2,
          '2026-12-30T16:00:10.000Z',
        ],
        // Mixed partner: 1 bot landing (15s post-send) + 1 human cookieless landing (360s post-send)
        [
          '2026-12-30',
          'mixed_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/games/top_transfers.html',
          1,
          '2026-12-30T16:00:15.000Z',
        ],
        [
          '2026-12-30',
          'mixed_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-30T16:06:00.000Z',
        ],
      ],
      Events: [
        evHeaders,
        // Ghost-only bot consented hit 20s post-send
        [
          '2026-12-30T16:00:20.000Z',
          'page_view',
          'v-ghost',
          'ghost_only_bot',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
        // Mixed partner: 1 bot consented hit (25s post-send) + 1 human consented visit (360s post-send)
        [
          '2026-12-30T16:00:25.000Z',
          'page_view',
          'v-mixed-bot',
          'mixed_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
        [
          '2026-12-30T16:06:00.000Z',
          'page_view',
          'v-mixed-human',
          'mixed_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
      ],
    });

    const run1 = ctx.runOutreachAttributionRollup();
    const rollupSheet = sheets.Outreach_Attribution_Rollup;
    assert.deepStrictEqual(rollupSheet._rows[0], [
      'UTM Source',
      'UTM Campaign',
      'UTM Content',
      'Cookieless Landings',
      'Filtered Bot Landings',
      'Consented Visits',
      'Game Starts',
      'Press Kit Downloads',
      'Last Referral At',
      'Rollup Updated At',
      'Filtered Events Bots',
    ]);
    assert.strictEqual(
      rollupSheet._rows.length,
      2,
      'Zero-human ghost_only_bot row must be omitted from Outreach_Attribution_Rollup (header + 1 active row)'
    );
    const activeRow = rollupSheet._rows[1];
    assert.strictEqual(activeRow[0], 'mixed_partner');
    assert.strictEqual(activeRow[3], 1, 'Cookieless Landings');
    assert.strictEqual(activeRow[4], 2, 'Filtered Bot Landings (1 referral bot + 1 Events bot)');
    assert.strictEqual(activeRow[5], 1, 'Consented Visits');
    assert.strictEqual(activeRow[6], 0, 'Game Starts');
    assert.strictEqual(activeRow[7], 0, 'Press Kit Downloads');
    assert.strictEqual(activeRow[10], 1, 'Filtered Events Bots (1 Events bot)');
    assert.strictEqual(run1.totals.filtered_bot_landings, 5);
    assert.strictEqual(run1.totals.filtered_events_bot_landings, 2);
    assert.strictEqual(run1.totals.cookieless_landings, 1);
    assert.strictEqual(run1.totals.consented_visits, 1);

    // Incremental run 2 reads 11-column sheet, preserves Events bot landing, and does not double-count referral bot
    sheets.Events._rows.push([
      '2026-12-30T16:10:00.000Z',
      'game_start',
      'v-mixed-human',
      '',
      '',
      '',
      '',
    ]);
    const incCheck = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(incCheck.incremental, true, 'Second run must execute incrementally');
    assert.strictEqual(incCheck.byPartner.mixed_partner.consented_visits, 1);
    assert.strictEqual(incCheck.byPartner.mixed_partner.game_starts, 1);
    assert.strictEqual(
      incCheck.byPartner.mixed_partner.cookieless_landings,
      1,
      'Cookieless landings must remain 1'
    );
    assert.strictEqual(
      incCheck.byPartner.mixed_partner.filtered_bot_landings,
      2,
      'Incremental run 2 must preserve 1 persisted Events bot + 1 fresh referral bot without double-counting'
    );
    assert.strictEqual(
      incCheck.byPartner.mixed_partner.filtered_events_bot_landings,
      1,
      'Incremental run 2 must preserve 1 persisted Events bot'
    );

    // Persist run 2, then run incremental run 3 with one new Events scanner hit
    ctx.runOutreachAttributionRollup();
    assert.strictEqual(rollupSheet._rows.length, 2, 'ghost_only_bot must remain omitted on run 2');
    assert.strictEqual(rollupSheet._rows[1][4], 2);
    assert.strictEqual(rollupSheet._rows[1][10], 1);

    sheets.Events._rows.push([
      '2026-12-30T16:00:30.000Z',
      'page_view',
      'v-mixed-bot-2',
      'mixed_partner',
      'outreach_email',
      'partner_outreach_en',
      'game_link',
    ]);
    const incRun3 = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(incRun3.incremental, true, 'Third run must execute incrementally');
    assert.strictEqual(
      incRun3.byPartner.mixed_partner.filtered_bot_landings,
      3,
      'Incremental run 3 must increment filtered_bot_landings to 3 (1 referral bot + 2 Events bots) without double-counting referral bot'
    );
    assert.strictEqual(
      incRun3.byPartner.mixed_partner.filtered_events_bot_landings,
      2,
      'Incremental run 3 must increment filtered_events_bot_landings to 2'
    );

    // Positional fallback check for loadOutreachRollupBaseline_ on an 11-column sheet without headers
    const fallback11Sheet = createMockSheet('Outreach_Attribution_Rollup', [
      ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'],
      [
        'fallback_partner',
        'partner_outreach_en',
        'hero',
        4,
        9,
        3,
        2,
        1,
        '2026-12-30T17:00:00.000Z',
        '2026-12-30T18:00:00.000Z',
        5,
      ],
    ]);
    const fb11Partners = {};
    const fb11Segments = {};
    const fb11Campaigns = {};
    const fbMaxTs = (a, b) => (!a ? b || '' : !b ? a : b > a ? b : a);
    const makeEnsurePartner = (map) => (slug) => {
      if (!map[slug]) {
        map[slug] = {
          filtered_bot_landings: 0,
          filtered_events_bot_landings: 0,
          consented_visits: 0,
          game_starts: 0,
          press_kit_downloads: 0,
          last_referral_at: '',
          campaigns: {},
          contents: {},
        };
      }
      return map[slug];
    };
    const makeEnsureSegment = (map) => (slug, camp, cont) => {
      const k = [slug, camp, cont].join('|');
      if (!map[k]) {
        map[k] = {
          filtered_bot_landings: 0,
          filtered_events_bot_landings: 0,
          consented_visits: 0,
          game_starts: 0,
          press_kit_downloads: 0,
          last_referral_at: '',
        };
      }
      return map[k];
    };
    const fb11Latest = ctx.loadOutreachRollupBaseline_(
      fallback11Sheet,
      'UTC',
      makeEnsurePartner(fb11Partners),
      makeEnsureSegment(fb11Segments),
      fb11Campaigns,
      fbMaxTs
    );
    assert.strictEqual(fb11Partners.fallback_partner.consented_visits, 3);
    assert.strictEqual(fb11Partners.fallback_partner.game_starts, 2);
    assert.strictEqual(fb11Partners.fallback_partner.press_kit_downloads, 1);
    assert.strictEqual(
      fb11Partners.fallback_partner.filtered_events_bot_landings,
      5,
      '11-column headerless fallback must restore Filtered Events Bots from column 10'
    );
    assert.strictEqual(
      fb11Partners.fallback_partner.filtered_bot_landings,
      5,
      '11-column headerless fallback must seed filtered_bot_landings from Filtered Events Bots (not combined column 4)'
    );
    assert.strictEqual(
      fb11Segments['fallback_partner|partner_outreach_en|hero'].filtered_events_bot_landings,
      5
    );
    assert.strictEqual(
      fb11Segments['fallback_partner|partner_outreach_en|hero'].filtered_bot_landings,
      5
    );
    assert.strictEqual(fb11Latest, '2026-12-30T17:00:00.000Z');

    // Positional fallback check for loadOutreachRollupBaseline_ on a legacy 10-column sheet without headers
    const fallback10Sheet = createMockSheet('Outreach_Attribution_Rollup', [
      ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'],
      [
        'legacy10_partner',
        'partner_outreach_en',
        'hero',
        4,
        9,
        3,
        2,
        1,
        '2026-12-30T17:00:00.000Z',
        '2026-12-30T18:00:00.000Z',
      ],
    ]);
    const fb10Partners = {};
    const fb10Segments = {};
    const fb10Latest = ctx.loadOutreachRollupBaseline_(
      fallback10Sheet,
      'UTC',
      makeEnsurePartner(fb10Partners),
      makeEnsureSegment(fb10Segments),
      {},
      fbMaxTs
    );
    assert.strictEqual(fb10Partners.legacy10_partner.consented_visits, 3);
    assert.strictEqual(fb10Partners.legacy10_partner.game_starts, 2);
    assert.strictEqual(fb10Partners.legacy10_partner.press_kit_downloads, 1);
    assert.strictEqual(
      fb10Partners.legacy10_partner.filtered_events_bot_landings,
      0,
      'Legacy 10-column headerless fallback must default missing Filtered Events Bots to 0'
    );
    assert.strictEqual(
      fb10Partners.legacy10_partner.filtered_bot_landings,
      0,
      'Legacy 10-column headerless fallback must not read combined column 4'
    );
    assert.strictEqual(fb10Latest, '2026-12-30T17:00:00.000Z');

    // Legacy 10-column sheet WITH headers (and an unrelated 11th column) must safely default Filtered Events Bots to 0
    const legacyHeaderedSheet = createMockSheet('Outreach_Attribution_Rollup', [
      [
        'UTM Source',
        'UTM Campaign',
        'UTM Content',
        'Cookieless Landings',
        'Filtered Bot Landings',
        'Consented Visits',
        'Game Starts',
        'Press Kit Downloads',
        'Last Referral At',
        'Rollup Updated At',
        'Notes',
      ],
      [
        'legacy_header_partner',
        'partner_outreach_en',
        'hero',
        1,
        7,
        2,
        1,
        0,
        '2026-12-30T17:00:00.000Z',
        '2026-12-30T18:00:00.000Z',
        '42',
      ],
    ]);
    const lhPartners = {};
    const lhSegments = {};
    ctx.loadOutreachRollupBaseline_(
      legacyHeaderedSheet,
      'UTC',
      makeEnsurePartner(lhPartners),
      makeEnsureSegment(lhSegments),
      {},
      fbMaxTs
    );
    assert.strictEqual(lhPartners.legacy_header_partner.consented_visits, 2);
    assert.strictEqual(
      lhPartners.legacy_header_partner.filtered_events_bot_landings,
      0,
      'Headered sheet missing Filtered Events Bots must not read unrelated column 10'
    );
  }

  // 28e. Watermark schemaVersion bump (2 -> 3) forces one-time full rescan that purges legacy bot Consented Visits & ghost rows
  {
    const legacy9ColHeaders = [
      'UTM Source',
      'UTM Campaign',
      'UTM Content',
      'Cookieless Landings',
      'Consented Visits',
      'Game Starts',
      'Press Kit Downloads',
      'Last Referral At',
      'Rollup Updated At',
    ];
    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'BOUNCED',
          'Men in Blazers',
          'editorial',
          'hello@meninblazers.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
      ],
      Events: [
        evHeaders,
        [
          '2026-12-30T10:00:54.070Z',
          'page_view',
          'v-mib-bot',
          'men_in_blazers',
          'outreach_email',
          'partner_outreach_en',
          'game_more_or_less',
        ],
      ],
      Outreach_Attribution_Rollup: [
        legacy9ColHeaders,
        [
          'men_in_blazers',
          'partner_outreach_en',
          'game_more_or_less',
          0,
          1,
          0,
          0,
          '2026-12-30T10:00:54.070Z',
          '2026-12-30T10:30:00.000Z',
        ],
        [
          'tifo_football',
          'partner_outreach_en',
          'game_link',
          0,
          0,
          0,
          0,
          '',
          '2026-12-30T10:30:00.000Z',
        ],
      ],
    });

    // Seed legacy v2 watermark pointing at row 2
    const props = ctx.PropertiesService.getScriptProperties();
    props.setProperty('OUTREACH_ROLLUP_EVENTS_WATERMARK', '2');
    props.setProperty(
      'OUTREACH_ROLLUP_WATERMARK_V1',
      JSON.stringify({
        lastProcessedRow: 2,
        boundaryTimestamp: '2026-12-30T10:00:54.070Z',
        boundaryEventName: 'page_view',
        schemaVersion: 2,
        updatedAt: '2026-12-30T10:30:00.000Z',
        vt: {},
      })
    );

    const checkRescan = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(
      checkRescan.incremental,
      false,
      'Legacy schemaVersion 2 watermark must force a one-time full rescan'
    );
    assert.strictEqual(checkRescan.totals.consented_visits, 0);
    assert.strictEqual(checkRescan.totals.filtered_bot_landings, 1);

    ctx.runOutreachAttributionRollup();
    const cleanedRows = sheets.Outreach_Attribution_Rollup._rows;
    assert.strictEqual(cleanedRows[0].length, 11, 'Headers must upgrade to 11 columns');
    assert.strictEqual(
      cleanedRows.length,
      1,
      'Full rescan must purge historical bot Consented Visits and ghost rows from Outreach_Attribution_Rollup'
    );
    const upgradedMeta = JSON.parse(props.getProperty('OUTREACH_ROLLUP_WATERMARK_V1'));
    assert.strictEqual(upgradedMeta.schemaVersion, 5);
  }

  console.log(
    '  ✓ Consented Events scanner filtering, visitorTouchpoints protection, 11-column Filtered Events Bots persistence, ghost-row suppression, and v5 rescan verified'
  );
}

// ── 29. Hardened attribution pipeline: 300s window, BOUNCED leads, First Seen compaction, UTC date drift, returning page_view join, and v3->v4 rescan ──
{
  const prospectHeaders = [
    'Status',
    'Company / Entity',
    'Category',
    'Email',
    'Social',
    'Website',
    'Subject',
    'Body',
    'Sent Timestamp',
    'Reply',
  ];
  const refHeaders9 = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const evHeaders = [
    'Timestamp',
    'Event Name',
    'Visitor ID',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];

  // 29a. 300s post-send scanner window & BOUNCED-only lead classification
  {
    const { ctx } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Puzzmo',
          'editorial',
          'hello@puzzmo.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
        [
          'BOUNCED',
          'Bounced Only Media',
          'editorial',
          'bounce@media.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
        [
          'BOUNCED',
          'Retry Success Media',
          'editorial',
          'old@retry.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T09:00:00.000Z',
          '',
        ],
        [
          'SENT',
          'Retry Success Media',
          'editorial',
          'new@retry.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
      ],
      'Outreach - Spanish': [
        prospectHeaders,
        [
          'SENT',
          'Radioestadio Onda Cero',
          'radio',
          'radio@ondacero.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T11:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders9,
        // puzzmo/press_kit +154.91s -> classified as bot under 300s window
        [
          '2026-12-30',
          'puzzmo',
          'outreach_email',
          'partner_outreach_en',
          'press_kit',
          'en',
          '/marketing.html',
          1,
          '2026-12-30T10:02:34.910Z',
        ],
        // radioestadio_onda_cero/press_kit +173.45s -> classified as bot under 300s window
        [
          '2026-12-30',
          'radioestadio_onda_cero',
          'outreach_email',
          'partner_outreach_es',
          'press_kit',
          'es',
          '/es/marketing.html',
          1,
          '2026-12-30T11:02:53.450Z',
        ],
        // Exact 300s boundary -> classified as bot
        [
          '2026-12-30',
          'puzzmo',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-30T10:05:00.000Z',
        ],
        // 301s post-send on SENT lead -> human cookieless landing
        [
          '2026-12-30',
          'puzzmo',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/games/top_transfers.html',
          1,
          '2026-12-30T10:05:01.000Z',
        ],
        // BOUNCED-only lead hit 2 hours later -> MUST still classify as bot for outreach_email/email
        [
          '2026-12-30',
          'bounced_only_media',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-30T12:00:00.000Z',
        ],
        // BOUNCED-only lead via non-email medium (outreach_social_dm) -> MUST remain human
        [
          '2026-12-30',
          'bounced_only_media',
          'outreach_social_dm',
          'partner_outreach_en',
          'dm_link',
          'en',
          '/',
          1,
          '2026-12-30T12:05:00.000Z',
        ],
        // Partner with BOTH BOUNCED and SENT rows, hit 10 minutes after SENT -> MUST remain human
        [
          '2026-12-30',
          'retry_success_media',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-30T10:10:00.000Z',
        ],
      ],
    });

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(rollup.byPartner.puzzmo.filtered_bot_landings, 2);
    assert.strictEqual(rollup.byPartner.puzzmo.cookieless_landings, 1);
    assert.strictEqual(rollup.byPartner.radioestadio_onda_cero.filtered_bot_landings, 1);
    assert.strictEqual(rollup.byPartner.radioestadio_onda_cero.cookieless_landings, 0);
    assert.strictEqual(rollup.byPartner.bounced_only_media.filtered_bot_landings, 1);
    assert.strictEqual(rollup.byPartner.bounced_only_media.cookieless_landings, 1);
    assert.strictEqual(rollup.byPartner.retry_success_media.filtered_bot_landings, 0);
    assert.strictEqual(rollup.byPartner.retry_success_media.cookieless_landings, 1);
  }

  // 29b. Compaction preserves min(First Seen) alongside max(Last Updated) so rescans keep scanner classification
  {
    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Compact Bot Partner',
          'editorial',
          'bot@compact.example',
          '',
          '',
          'S',
          'B',
          '2026-12-30T10:00:00.000Z',
          '',
        ],
      ],
      Outreach_Referrals: [
        refHeaders9,
        // Earlier scanner hit at +45s
        [
          '2026-12-30',
          'compact_bot_partner',
          'outreach_email',
          'partner_outreach_en',
          'press_kit',
          'en',
          '/',
          1,
          '2026-12-30T10:00:45.000Z',
        ],
        // Duplicate same-day row 30 minutes later (outside 300s window)
        [
          '2026-12-30',
          'compact_bot_partner',
          'outreach_email',
          'partner_outreach_en',
          'press_kit',
          'en',
          '/',
          1,
          '2026-12-30T10:30:00.000Z',
        ],
      ],
    });

    const compactRes = ctx.compactOutreachReferralsSheet_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(compactRes.compacted, true);
    assert.strictEqual(sheets.Outreach_Referrals._rows[0][9], 'First Seen');
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][7], 2);
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][8], '2026-12-30T10:30:00.000Z');
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][9], '2026-12-30T10:00:45.000Z');

    // Subsequent full rollup MUST still classify the compacted row as a scanner using First Seen (+45s)
    const rollupAfterCompact = ctx.computeOutreachAttributionRollup(null, { forceFullScan: true });
    assert.strictEqual(rollupAfterCompact.byPartner.compact_bot_partner.filtered_bot_landings, 2);
    assert.strictEqual(rollupAfterCompact.byPartner.compact_bot_partner.cookieless_landings, 0);
  }

  // 29c. handleOutreachReferral ignores client payload.date, writes server UTC date, and normalizeOutreachReferralDateCell_ prevents positive-UTC-offset 1-day drift
  {
    const numberFormats = [];
    const { ctx, sheets } = loadAnalyticsGas({
      Outreach_Referrals: [[...refHeaders9, 'First Seen']],
    });
    const refSheet = sheets.Outreach_Referrals;
    const origGetRange = refSheet.getRange.bind(refSheet);
    refSheet.getRange = (r, c, nr, nc) => {
      const rng = origGetRange(r, c, nr, nc);
      rng.setNumberFormat = (fmt) => {
        numberFormats.push({ r, c, nr, nc, fmt });
        return rng;
      };
      return rng;
    };

    const res = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'outreach_referral',
              date: '2020-01-01', // spoofed / drifted client date MUST be ignored
              utm_source: 'tifo_football',
              utm_medium: 'outreach_email',
              utm_campaign: 'partner_outreach_en',
              utm_content: 'game_link',
              locale: 'en',
              path: '/',
              host: 'playmaker.best',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res.status, 'success');
    const serverTodayUtc = new Date().toISOString().slice(0, 10);
    assert.strictEqual(
      refSheet._rows[1][0],
      serverTodayUtc,
      'handleOutreachReferral must ignore client payload.date and write server UTC YYYY-MM-DD'
    );
    assert.strictEqual(
      refSheet._rows[1][9],
      refSheet._rows[1][8],
      'handleOutreachReferral must populate First Seen equal to Last Updated on initial append'
    );
    assert.ok(
      numberFormats.some((f) => f.c === 1 && f.fmt === '@'),
      'SpreadsheetApp fallback write must set plain-text (@) format on UTC Date column'
    );

    // Local-midnight Date cells in positive-UTC-offset spreadsheets must NOT shift backward by 1 day
    // 2026-12-27 00:00:00 in Asia/Jerusalem (UTC+2) === 2026-12-26T22:00:00.000Z
    const jerusalemMidnight = new Date('2026-12-26T22:00:00.000Z');
    assert.strictEqual(
      ctx.normalizeOutreachReferralDateCell_(jerusalemMidnight, 'Asia/Jerusalem'),
      '2026-12-27',
      'Asia/Jerusalem local-midnight Date must normalize to 2026-12-27 without 1-day backward shift'
    );
    // 2026-12-27 00:00:00 in Europe/Madrid (UTC+1) === 2026-12-26T23:00:00.000Z
    const madridMidnight = new Date('2026-12-26T23:00:00.000Z');
    assert.strictEqual(
      ctx.normalizeOutreachReferralDateCell_(madridMidnight, 'Europe/Madrid'),
      '2026-12-27',
      'Europe/Madrid local-midnight Date must normalize to 2026-12-27 without 1-day backward shift'
    );
    // Compaction also sets '@' on UTC Date column
    numberFormats.length = 0;
    refSheet._rows.push([
      jerusalemMidnight,
      'tifo_football',
      'outreach_email',
      'partner_outreach_en',
      'game_link',
      'en',
      '/',
      1,
      '2026-12-27T10:00:00.000Z',
      '2026-12-27T10:00:00.000Z',
    ]);
    refSheet._rows.push([
      '2026-12-27',
      'tifo_football',
      'outreach_email',
      'partner_outreach_en',
      'game_link',
      'en',
      '/',
      1,
      '2026-12-27T12:00:00.000Z',
      '2026-12-27T12:00:00.000Z',
    ]);
    const tzCompact = ctx.compactOutreachReferralsSheet_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'Asia/Jerusalem'
    );
    assert.strictEqual(tzCompact.compacted, true);
    assert.ok(
      numberFormats.some((f) => f.c === 1 && f.fmt === '@'),
      'compactOutreachReferralsSheet_ must set plain-text (@) format on UTC Date column'
    );
    const mergedTifoRow = refSheet._rows.find(
      (r) => r[0] === '2026-12-27' && r[1] === 'tifo_football'
    );
    assert.ok(mergedTifoRow, 'Jerusalem Date cell and string 2026-12-27 must merge on 2026-12-27');
    assert.strictEqual(mergedTifoRow[7], 2);
    assert.strictEqual(mergedTifoRow[8], '2026-12-27T12:00:00.000Z');
    assert.strictEqual(mergedTifoRow[9], '2026-12-27T10:00:00.000Z');
  }

  // 29d. Returning page_view 7-day Visitor ID join (excludes competing explicit sources) & v3->v4 watermark rescan
  {
    const visitor = 'v-returning-pv-1';
    const { ctx } = loadAnalyticsGas({
      Events: [
        evHeaders,
        // Initial partner outreach visit
        [
          '2026-12-28T10:00:00.000Z',
          'page_view',
          visitor,
          'men_in_blazers',
          'outreach_email',
          'partner_outreach_en',
          'game_more_or_less',
        ],
        // Unattributed returning page_view 2 days later -> MUST count as consented_visits
        ['2026-12-30T10:00:00.000Z', 'page_view', visitor, '', '', '', ''],
        // Returning page_view with competing explicit source (google/organic) -> MUST NOT count for men_in_blazers
        ['2026-12-30T11:00:00.000Z', 'page_view', visitor, 'google', 'organic', '', ''],
        // Unattributed returning page_view 9 days later (outside 7d window) -> MUST NOT count
        ['2027-01-06T10:00:01.000Z', 'page_view', visitor, '', '', '', ''],
      ],
      Outreach_Attribution_Rollup: [
        [
          'UTM Source',
          'UTM Campaign',
          'UTM Content',
          'Cookieless Landings',
          'Filtered Bot Landings',
          'Consented Visits',
          'Game Starts',
          'Press Kit Downloads',
          'Last Referral At',
          'Rollup Updated At',
        ],
        [
          'men_in_blazers',
          'partner_outreach_en',
          'game_more_or_less',
          0,
          0,
          1,
          0,
          0,
          '2026-12-28T10:00:00.000Z',
          '2026-12-28T12:00:00.000Z',
        ],
      ],
    });

    // Seed v3 watermark -> migrating v3 -> v4 MUST trigger a clean full rescan
    const props = ctx.PropertiesService.getScriptProperties();
    props.setProperty('OUTREACH_ROLLUP_EVENTS_WATERMARK', '2');
    props.setProperty(
      'OUTREACH_ROLLUP_WATERMARK_V1',
      JSON.stringify({
        lastProcessedRow: 2,
        boundaryTimestamp: '2026-12-28T10:00:00.000Z',
        boundaryEventName: 'page_view',
        schemaVersion: 3,
        updatedAt: '2026-12-28T12:00:00.000Z',
        vt: {},
      })
    );

    const rollup = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(
      rollup.incremental,
      false,
      'Watermark schema v3 -> v4 migration must trigger a full rescan'
    );
    assert.strictEqual(
      rollup.byPartner.men_in_blazers.consented_visits,
      2,
      'Returning unattributed page_view within 7d must count, while competing-source and >7d page_views must not'
    );

    ctx.runOutreachAttributionRollup();
    const upgradedMeta = JSON.parse(props.getProperty('OUTREACH_ROLLUP_WATERMARK_V1'));
    assert.strictEqual(upgradedMeta.schemaVersion, 5);
  }

  // 29e. Watermark schema v4 -> v5 migration forces one full rescan and backfills Filtered Events Bots
  {
    const { ctx, sheets } = loadAnalyticsGas({
      'Outreach - English': [
        prospectHeaders,
        [
          'SENT',
          'Backfill Partner',
          'editorial',
          'backfill@example.com',
          '',
          '',
          'S',
          'B',
          '2026-12-30T16:00:00.000Z',
          '',
        ],
      ],
      Events: [
        evHeaders,
        // Bot hit 20s post-send
        [
          '2026-12-30T16:00:20.000Z',
          'page_view',
          'v-backfill-bot',
          'backfill_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
        // Human visit 360s post-send
        [
          '2026-12-30T16:06:00.000Z',
          'page_view',
          'v-backfill-human',
          'backfill_partner',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
        ],
      ],
      Outreach_Attribution_Rollup: [
        [
          'UTM Source',
          'UTM Campaign',
          'UTM Content',
          'Cookieless Landings',
          'Filtered Bot Landings',
          'Consented Visits',
          'Game Starts',
          'Press Kit Downloads',
          'Last Referral At',
          'Rollup Updated At',
        ],
        [
          'backfill_partner',
          'partner_outreach_en',
          'game_link',
          0,
          0,
          1,
          0,
          0,
          '2026-12-30T16:06:00.000Z',
          '2026-12-30T16:10:00.000Z',
        ],
      ],
    });

    const props = ctx.PropertiesService.getScriptProperties();
    props.setProperty('OUTREACH_ROLLUP_EVENTS_WATERMARK', '3');
    props.setProperty(
      'OUTREACH_ROLLUP_WATERMARK_V1',
      JSON.stringify({
        lastProcessedRow: 3,
        boundaryTimestamp: '2026-12-30T16:06:00.000Z',
        boundaryEventName: 'page_view',
        schemaVersion: 4,
        updatedAt: '2026-12-30T16:10:00.000Z',
        vt: {},
      })
    );

    const checkV4 = ctx.computeOutreachAttributionRollup();
    assert.strictEqual(
      checkV4.incremental,
      false,
      'Stored schemaVersion 4 watermark must trigger a one-time full rescan'
    );
    assert.strictEqual(checkV4.byPartner.backfill_partner.filtered_bot_landings, 1);
    assert.strictEqual(checkV4.byPartner.backfill_partner.filtered_events_bot_landings, 1);

    ctx.runOutreachAttributionRollup();
    const migratedSheet = sheets.Outreach_Attribution_Rollup;
    assert.strictEqual(migratedSheet._rows[0].length, 11);
    assert.strictEqual(migratedSheet._rows[0][10], 'Filtered Events Bots');
    assert.strictEqual(migratedSheet._rows[1][4], 1);
    assert.strictEqual(migratedSheet._rows[1][10], 1);
    const metaV5 = JSON.parse(props.getProperty('OUTREACH_ROLLUP_WATERMARK_V1'));
    assert.strictEqual(metaV5.schemaVersion, 5);
  }

  console.log(
    '  ✓ 300s post-send window, BOUNCED lead filtering, First Seen compaction, UTC date drift fix, returning page_view join, and v3/v4->v5 rescan verified'
  );
}

// ── 30. Outreach_Referrals 9->10 First Seen Migration & Historical UTC Date Drift Reconciliation ──
{
  const refHeaders9 = [
    'UTC Date',
    'UTM Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
    'Locale',
    'Path',
    'Landings',
    'Last Updated',
  ];
  const refHeaders10 = [...refHeaders9, 'First Seen'];

  // 30a. handleOutreachReferral migrates a legacy 9-column sheet under Sheets v4 and ignores stale v1 cache
  {
    const v4GetCalls = [];
    const v4AppendCalls = [];
    const { ctx, sheets, cacheStore } = loadAnalyticsGas(
      { Outreach_Referrals: [refHeaders9.slice()] },
      { SHEET_SPREADSHEET_ID: 'sheet-v4-migrate-9-to-10' },
      {
        useCacheStore: true,
        sheetsApi: {
          Spreadsheets: {
            Values: {
              get: (spreadsheetId, range) => {
                v4GetCalls.push({ spreadsheetId, range });
                return { values: [sheets.Outreach_Referrals._rows[0].slice()] };
              },
              append: (body, spreadsheetId, range, opts) => {
                v4AppendCalls.push({ body, spreadsheetId, range, opts });
                for (const row of body.values) {
                  sheets.Outreach_Referrals._rows.push([...row]);
                }
                return { updates: { updatedRows: body.values.length } };
              },
            },
          },
        },
      }
    );

    // Seed stale v1 9-column cache entry to prove v2 key bypasses it immediately
    cacheStore.set('sheet_headers_v1_outreach_referrals', JSON.stringify(refHeaders9));

    const sendPing = (utmContent) =>
      JSON.parse(
        ctx
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'outreach_referral',
                utm_source: 'panenka',
                utm_medium: 'outreach_email',
                utm_campaign: 'partner_outreach_es',
                utm_content: utmContent,
                locale: 'es',
                path: '/es/',
                host: 'playmaker.best',
              }),
            },
          })
          .getContent()
      );

    // First ping: v4 Values.get sees 9 columns -> rejects -> falls back to SpreadsheetApp -> appends First Seen -> caches v2
    const firstRes = sendPing('migrate_first');
    assert.strictEqual(firstRes.status, 'success');
    assert.strictEqual(v4GetCalls.length, 1);
    assert.strictEqual(v4AppendCalls.length, 0, 'Legacy 9-col header must fall back to migrate');
    assert.strictEqual(sheets.Outreach_Referrals._rows[0].length, 10);
    assert.strictEqual(sheets.Outreach_Referrals._rows[0][9], 'First Seen');
    assert.strictEqual(sheets.Outreach_Referrals._rows[1].length, 10);
    assert.strictEqual(
      sheets.Outreach_Referrals._rows[1][9],
      sheets.Outreach_Referrals._rows[1][8],
      'Migrated first write must persist First Seen equal to Last Updated'
    );
    assert.ok(
      cacheStore.has('sheet_headers_v2_outreach_referrals'),
      'Migration must warm sheet_headers_v2_outreach_referrals'
    );
    assert.strictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v2_outreach_referrals')).length,
      10
    );

    // Second ping: warm v2 10-column cache -> lock-free Sheets v4 append with First Seen
    const secondRes = sendPing('migrate_second');
    assert.strictEqual(secondRes.status, 'success');
    assert.strictEqual(v4GetCalls.length, 1, 'Warm v2 cache must avoid extra Values.get');
    assert.strictEqual(v4AppendCalls.length, 1, 'Second ping must use lock-free Sheets v4 append');
    assert.strictEqual(v4AppendCalls[0].body.values[0].length, 10);
    assert.strictEqual(
      v4AppendCalls[0].body.values[0][9],
      v4AppendCalls[0].body.values[0][8],
      'Lock-free v4 append must include First Seen'
    );
  }

  // 30b. compactOutreachReferralsSheet_ migrates 9-column sheets with 0, 1, and 2 unique rows without calling deleteRows
  {
    // 0 data rows (header only)
    const {
      ctx: ctx0,
      sheets: sheets0,
      cacheStore: cache0,
    } = loadAnalyticsGas(
      { Outreach_Referrals: [refHeaders9.slice()] },
      {},
      { useCacheStore: true }
    );
    let deleteCalls0 = 0;
    sheets0.Outreach_Referrals.deleteRows = () => {
      deleteCalls0 += 1;
    };
    const res0 = ctx0.compactOutreachReferralsSheet_(
      ctx0.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(res0.compacted, false);
    assert.strictEqual(res0.rowsBefore, 0);
    assert.strictEqual(res0.rowsAfter, 0);
    assert.strictEqual(res0.rowsRemoved, 0);
    assert.strictEqual(res0.datesRepaired, 0);
    assert.strictEqual(deleteCalls0, 0);
    assert.strictEqual(sheets0.Outreach_Referrals._rows[0][9], 'First Seen');
    assert.ok(cache0.has('sheet_headers_v2_outreach_referrals'));

    // 1 unique data row on 9-column sheet
    const {
      ctx: ctx1,
      sheets: sheets1,
      cacheStore: cache1,
    } = loadAnalyticsGas(
      {
        Outreach_Referrals: [
          refHeaders9.slice(),
          [
            '2026-12-27',
            'tifo_football',
            'outreach_email',
            'partner_outreach_en',
            'game_link',
            'en',
            '/',
            1,
            '2026-12-27T11:43:33.000Z',
          ],
        ],
      },
      {},
      { useCacheStore: true }
    );
    let deleteCalls1 = 0;
    sheets1.Outreach_Referrals.deleteRows = () => {
      deleteCalls1 += 1;
    };
    const res1 = ctx1.compactOutreachReferralsSheet_(
      ctx1.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(res1.compacted, true);
    assert.strictEqual(res1.rowsBefore, 1);
    assert.strictEqual(res1.rowsAfter, 1);
    assert.strictEqual(res1.rowsRemoved, 0);
    assert.strictEqual(res1.datesRepaired, 0);
    assert.strictEqual(deleteCalls1, 0, 'Zero-deletion 1-row migration must not call deleteRows');
    assert.strictEqual(sheets1.Outreach_Referrals._rows[0][9], 'First Seen');
    assert.strictEqual(sheets1.Outreach_Referrals._rows[1][9], '2026-12-27T11:43:33.000Z');
    assert.ok(cache1.has('sheet_headers_v2_outreach_referrals'));

    // 2 unique data rows on 9-column sheet
    const {
      ctx: ctx2,
      sheets: sheets2,
      cacheStore: cache2,
    } = loadAnalyticsGas(
      {
        Outreach_Referrals: [
          refHeaders9.slice(),
          [
            '2026-12-27',
            'tifo_football',
            'outreach_email',
            'partner_outreach_en',
            'game_link',
            'en',
            '/',
            1,
            '2026-12-27T11:43:33.000Z',
          ],
          [
            '2026-12-28',
            'panenka',
            'outreach_email',
            'partner_outreach_es',
            'hero_cta',
            'es',
            '/es/',
            2,
            '2026-12-28T09:15:00.000Z',
          ],
        ],
      },
      {},
      { useCacheStore: true }
    );
    let deleteCalls2 = 0;
    sheets2.Outreach_Referrals.deleteRows = () => {
      deleteCalls2 += 1;
    };
    const res2 = ctx2.compactOutreachReferralsSheet_(
      ctx2.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(res2.compacted, true);
    assert.strictEqual(res2.rowsBefore, 2);
    assert.strictEqual(res2.rowsAfter, 2);
    assert.strictEqual(res2.rowsRemoved, 0);
    assert.strictEqual(deleteCalls2, 0, 'Zero-deletion 2-row migration must not call deleteRows');
    assert.strictEqual(sheets2.Outreach_Referrals._rows[0][9], 'First Seen');
    assert.strictEqual(sheets2.Outreach_Referrals._rows[1][9], '2026-12-27T11:43:33.000Z');
    assert.strictEqual(sheets2.Outreach_Referrals._rows[2][9], '2026-12-28T09:15:00.000Z');
    assert.ok(cache2.has('sheet_headers_v2_outreach_referrals'));
  }

  // 30c. Unique drifted UTC Date rows, single-row repair, non-string Date/serial cells, plain-text '@' formatting without deleteRows, and idempotent second run
  {
    const numberFormats = [];
    let deleteCalls = 0;
    let setValuesCalls = 0;
    const serialDate = Date.UTC(2026, 11, 29, 0, 0, 0) / 86400000 + 25569; // 2026-12-29 serial
    const { ctx, sheets } = loadAnalyticsGas({
      Outreach_Referrals: [
        refHeaders10.slice(),
        // Drifted 3 days behind First Seen
        [
          '2026-12-24',
          'tifo_football',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          1,
          '2026-12-27T11:43:33.000Z',
          '2026-12-27T11:43:33.000Z',
        ],
        // Non-string Date cell matching First Seen date -> must still count as repaired & rewrite as plain text
        [
          new Date('2026-12-28T00:00:00.000Z'),
          'xataka',
          'outreach_email',
          'partner_outreach_es',
          'hero_cta',
          'es',
          '/es/',
          2,
          '2026-12-28T11:44:00.000Z',
          '2026-12-28T11:44:00.000Z',
        ],
        // Serial number date cell -> must count as repaired & reconcile to First Seen date
        [
          serialDate,
          'youtube',
          'organic_video',
          'shorts_dec',
          'bio_link',
          'en',
          '/',
          3,
          '2026-12-30T18:30:37.000Z',
          '2026-12-30T18:30:37.000Z',
        ],
        // Fallback row with no valid ISO firstSeen/lastUpdated -> preserves normalized UTC Date
        [
          '2026-12-26',
          'legacy_partner',
          'outreach_email',
          'partner_outreach_en',
          'link',
          'en',
          '/',
          1,
          '',
          '',
        ],
      ],
    });
    const refSheet = sheets.Outreach_Referrals;
    const origGetRange = refSheet.getRange.bind(refSheet);
    refSheet.getRange = (r, c, nr, nc) => {
      const rng = origGetRange(r, c, nr, nc);
      const origSetValues = rng.setValues.bind(rng);
      rng.setValues = (vals) => {
        setValuesCalls += 1;
        return origSetValues(vals);
      };
      rng.setNumberFormat = (fmt) => {
        numberFormats.push({ r, c, nr, nc, fmt });
        return rng;
      };
      return rng;
    };
    refSheet.deleteRows = () => {
      deleteCalls += 1;
    };

    const firstRun = ctx.compactOutreachReferralsSheet_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(firstRun.compacted, true);
    assert.strictEqual(firstRun.rowsBefore, 4);
    assert.strictEqual(firstRun.rowsAfter, 4);
    assert.strictEqual(firstRun.rowsRemoved, 0);
    assert.strictEqual(firstRun.datesRepaired, 3);
    assert.strictEqual(deleteCalls, 0, 'Unique date repair must never call deleteRows');
    assert.strictEqual(setValuesCalls, 1);
    assert.ok(
      numberFormats.some((f) => f.r === 2 && f.c === 1 && f.nr === 4 && f.fmt === '@'),
      'Unique date repair must apply plain-text (@) formatting to UTC Date column'
    );
    assert.strictEqual(refSheet._rows[1][0], '2026-12-27');
    assert.strictEqual(refSheet._rows[2][0], '2026-12-28');
    assert.strictEqual(refSheet._rows[3][0], '2026-12-30');
    assert.strictEqual(refSheet._rows[4][0], '2026-12-26');

    // Idempotent second run: zero writes, compacted: false, datesRepaired: 0
    setValuesCalls = 0;
    numberFormats.length = 0;
    const secondRun = ctx.compactOutreachReferralsSheet_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(secondRun.compacted, false);
    assert.strictEqual(secondRun.rowsBefore, 4);
    assert.strictEqual(secondRun.rowsAfter, 4);
    assert.strictEqual(secondRun.rowsRemoved, 0);
    assert.strictEqual(secondRun.datesRepaired, 0);
    assert.strictEqual(setValuesCalls, 0, 'Idempotent second run must perform 0 setValues writes');
    assert.strictEqual(deleteCalls, 0);

    // Single-row drifted-date repair (initialLastRow === 2)
    const { ctx: singleCtx, sheets: singleSheets } = loadAnalyticsGas({
      Outreach_Referrals: [
        refHeaders10.slice(),
        [
          '2026-12-25',
          'puzzmo',
          'outreach_email',
          'partner_outreach_en',
          'hero_cta',
          'en',
          '/',
          1,
          '2026-12-27T11:44:00.000Z',
          '2026-12-27T11:44:00.000Z',
        ],
      ],
    });
    let singleDeleteCalls = 0;
    singleSheets.Outreach_Referrals.deleteRows = () => {
      singleDeleteCalls += 1;
    };
    const singleRes = singleCtx.compactOutreachReferralsSheet_(
      singleCtx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(singleRes.compacted, true);
    assert.strictEqual(singleRes.rowsBefore, 1);
    assert.strictEqual(singleRes.rowsAfter, 1);
    assert.strictEqual(singleRes.rowsRemoved, 0);
    assert.strictEqual(singleRes.datesRepaired, 1);
    assert.strictEqual(singleDeleteCalls, 0);
    assert.strictEqual(singleSheets.Outreach_Referrals._rows[1][0], '2026-12-27');
  }

  // 30d. Drifted rows merge when reconciled dates match, calling deleteRows once
  {
    let deleteCalls = 0;
    const { ctx, sheets } = loadAnalyticsGas({
      Outreach_Referrals: [
        refHeaders10.slice(),
        [
          '2026-12-24',
          'tifo_football',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          2,
          '2026-12-27T11:43:33.000Z',
          '2026-12-27T11:43:33.000Z',
        ],
        [
          '2026-12-27',
          'tifo_football',
          'outreach_email',
          'partner_outreach_en',
          'game_link',
          'en',
          '/',
          3,
          '2026-12-27T15:00:00.000Z',
          '2026-12-27T14:00:00.000Z',
        ],
      ],
    });
    const origDeleteRows = sheets.Outreach_Referrals.deleteRows.bind(sheets.Outreach_Referrals);
    sheets.Outreach_Referrals.deleteRows = (pos, count) => {
      deleteCalls += 1;
      return origDeleteRows(pos, count);
    };
    const mergeRes = ctx.compactOutreachReferralsSheet_(
      ctx.SpreadsheetApp.getActiveSpreadsheet(),
      'UTC'
    );
    assert.strictEqual(mergeRes.compacted, true);
    assert.strictEqual(mergeRes.rowsBefore, 2);
    assert.strictEqual(mergeRes.rowsAfter, 1);
    assert.strictEqual(mergeRes.rowsRemoved, 1);
    assert.strictEqual(mergeRes.datesRepaired, 1);
    assert.strictEqual(deleteCalls, 1);
    assert.strictEqual(sheets.Outreach_Referrals._rows.length, 2);
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][0], '2026-12-27');
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][7], 5);
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][8], '2026-12-27T15:00:00.000Z');
    assert.strictEqual(sheets.Outreach_Referrals._rows[1][9], '2026-12-27T11:43:33.000Z');
  }

  console.log(
    '  ✓ Outreach_Referrals 9->10 First Seen migration, unique/single-row UTC Date drift repair, merged reconciliation, and idempotency verified'
  );
}

console.log('✅ All Cookieless Outreach Referral & Rollup Tests passed!');
