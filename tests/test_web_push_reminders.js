'use strict';

/**
 * test_web_push_reminders.js
 * ==========================
 * Unit tests covering:
 * 1. Client Web Push controller in reminders.js + Settings UI (#fa-settings-reminders)
 *    - enable, reschedule, disable push reminders with EN/ES status feedback and GA4 events
 *    - permission denied & unsupported browser recovery guidance + working calendar fallbacks
 *    - iOS Safari non-standalone mode surfaces showIOSInstallSheet instead of failing silently
 *    - post-game modal active state pill (#fa-modal-reminder-active)
 *    - notification click landing attribution (daily_reminder_push_click)
 * 2. sw.js `push` (EN & ES payload rendering) and `notificationclick` (focus existing tab vs openWindow)
 * 3. Cloudflare Worker (`workers/push-reminders/src/index.js` & `vapid.js`)
 *    - subscribe/unsubscribe validation & zero-PII enforcement
 *    - cron scheduler per-timezone HH:MM matching, once-per-day dedupe, and HTTP 404/410 auto-cleanup
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const REPO_ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_SHELL_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-shell.js'), 'utf8');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');
const REMINDERS_CODE = fs
  .readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'reminders.js'), 'utf8')
  .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, '')
  .replace(/^\s*export\s+(const|function)\s+/gm, '$1 ');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const { checkPushConfig, DUMMY_CODELAB_VAPID_KEY } = require(
  path.join(REPO_ROOT, 'scripts', 'verify_push_config.js')
);

// Valid 65-byte uncompressed P-256 public key (0x04 || 64 bytes) for configured-push test cases.
const TEST_VALID_VAPID_KEY = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 0x42)]).toString(
  'base64url'
);

function makeValidP256dh(seed = 1) {
  const buf = Buffer.alloc(65, seed & 0xff);
  buf[0] = 0x04;
  return buf.toString('base64url');
}

function makeValidAuth(seed = 7) {
  const buf = Buffer.alloc(16, seed & 0xff);
  return buf.toString('base64url');
}

const VALID_TEST_VAPID_PUBLIC_KEY = makeValidP256dh(42);
const VALID_TEST_P256DH = makeValidP256dh(11);
const VALID_TEST_AUTH = makeValidAuth(22);

function createMockD1() {
  const rows = new Map();
  const selectQueries = [];
  const batchCalls = [];
  const metrics = {
    reads: 0,
    writes: 0,
    rowsRead: 0,
  };

  function runStatement(sql, params) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    metrics.writes += 1;
    if (/^INSERT INTO push_subscriptions/i.test(norm)) {
      if (params.length === 12) {
        const [
          endpoint_hash,
          endpoint,
          p256dh,
          auth,
          time,
          time_zone,
          locale,
          last_sent_date,
          last_sent_utc_date,
          last_played_utc_date,
          next_due_at,
          updated_at,
        ] = params;
        rows.set(endpoint_hash, {
          endpoint_hash,
          endpoint,
          p256dh,
          auth,
          time,
          time_zone,
          locale,
          last_sent_date,
          last_sent_utc_date,
          last_played_utc_date,
          next_due_at,
          consecutive_failures: 0,
          updated_at,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (params.length === 10) {
        const [
          endpoint_hash,
          endpoint,
          p256dh,
          auth,
          time,
          time_zone,
          locale,
          last_played_utc_date,
          next_due_at,
          updated_at,
        ] = params;
        const existing = rows.get(endpoint_hash);
        const existingPlayed = existing ? existing.last_played_utc_date : null;
        const mergedPlayed =
          last_played_utc_date && existingPlayed
            ? last_played_utc_date >= existingPlayed
              ? last_played_utc_date
              : existingPlayed
            : last_played_utc_date || existingPlayed || null;
        rows.set(endpoint_hash, {
          endpoint_hash,
          endpoint,
          p256dh,
          auth,
          time,
          time_zone,
          locale,
          last_sent_date: existing ? existing.last_sent_date : null,
          last_sent_utc_date: existing ? existing.last_sent_utc_date : null,
          last_played_utc_date: mergedPlayed,
          next_due_at,
          consecutive_failures: 0,
          updated_at,
        });
        return { success: true, meta: { changes: 1 } };
      }
      const [
        endpoint_hash,
        endpoint,
        p256dh,
        auth,
        time,
        time_zone,
        locale,
        next_due_at,
        updated_at,
      ] = params;
      const existing = rows.get(endpoint_hash);
      rows.set(endpoint_hash, {
        endpoint_hash,
        endpoint,
        p256dh,
        auth,
        time,
        time_zone,
        locale,
        last_sent_date: existing ? existing.last_sent_date : null,
        last_sent_utc_date: existing ? existing.last_sent_utc_date : null,
        last_played_utc_date: existing ? existing.last_played_utc_date : null,
        next_due_at,
        consecutive_failures: 0,
        updated_at,
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (
      /^DELETE FROM push_subscriptions WHERE endpoint_hash = \? AND updated_at = \?$/i.test(norm)
    ) {
      const [endpoint_hash, expected_updated_at] = params;
      const existing = rows.get(endpoint_hash);
      if (existing && (existing.updated_at ?? null) === (expected_updated_at ?? null)) {
        rows.delete(endpoint_hash);
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (/^DELETE FROM push_subscriptions WHERE endpoint_hash = \?$/i.test(norm)) {
      const existed = rows.delete(params[0]);
      return { success: true, meta: { changes: existed ? 1 : 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET last_sent_date = \?, last_sent_utc_date = \?, consecutive_failures = 0, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \? AND updated_at = \?$/i.test(
        norm
      )
    ) {
      const [
        last_sent_date,
        last_sent_utc_date,
        next_due_at,
        updated_at,
        endpoint_hash,
        expected_updated_at,
      ] = params;
      const existing = rows.get(endpoint_hash);
      if (existing && (existing.updated_at ?? null) === (expected_updated_at ?? null)) {
        existing.last_sent_date = last_sent_date;
        existing.last_sent_utc_date = last_sent_utc_date;
        existing.consecutive_failures = 0;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET last_sent_date = \?, last_sent_utc_date = \?, consecutive_failures = 0, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [last_sent_date, last_sent_utc_date, next_due_at, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.last_sent_date = last_sent_date;
        existing.last_sent_utc_date = last_sent_utc_date;
        existing.consecutive_failures = 0;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET consecutive_failures = \?, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \? AND updated_at = \?$/i.test(
        norm
      )
    ) {
      const [consecutive_failures, next_due_at, updated_at, endpoint_hash, expected_updated_at] =
        params;
      const existing = rows.get(endpoint_hash);
      if (existing && (existing.updated_at ?? null) === (expected_updated_at ?? null)) {
        existing.consecutive_failures = consecutive_failures;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET consecutive_failures = \?, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [consecutive_failures, next_due_at, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.consecutive_failures = consecutive_failures;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET consecutive_failures = 0, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \? AND updated_at = \?$/i.test(
        norm
      )
    ) {
      const [next_due_at, updated_at, endpoint_hash, expected_updated_at] = params;
      const existing = rows.get(endpoint_hash);
      if (existing && (existing.updated_at ?? null) === (expected_updated_at ?? null)) {
        existing.consecutive_failures = 0;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET consecutive_failures = 0, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [next_due_at, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.consecutive_failures = 0;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET last_played_utc_date = \?, next_due_at = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [last_played_utc_date, next_due_at, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.last_played_utc_date = last_played_utc_date;
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET next_due_at = \?, updated_at = \? WHERE endpoint_hash = \? AND next_due_at = \? AND updated_at = \?$/i.test(
        norm
      )
    ) {
      const [next_due_at, updated_at, endpoint_hash, expected_next_due_at, expected_updated_at] =
        params;
      const existing = rows.get(endpoint_hash);
      if (
        existing &&
        (existing.next_due_at ?? '1970-01-01T00:00:00.000Z') === expected_next_due_at &&
        (existing.updated_at ?? null) === (expected_updated_at ?? null)
      ) {
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET next_due_at = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [next_due_at, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.next_due_at = next_due_at;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    if (
      /^UPDATE push_subscriptions SET last_played_utc_date = \?, updated_at = \? WHERE endpoint_hash = \?$/i.test(
        norm
      )
    ) {
      const [last_played_utc_date, updated_at, endpoint_hash] = params;
      const existing = rows.get(endpoint_hash);
      if (existing) {
        existing.last_played_utc_date = last_played_utc_date;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 0 } };
    }
    throw new Error(`Unsupported mock D1 run SQL: ${norm}`);
  }

  function firstStatement(sql, params) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    metrics.reads += 1;
    if (/^SELECT .+ FROM push_subscriptions WHERE endpoint_hash = \?/i.test(norm)) {
      const existing = rows.get(params[0]);
      if (existing) {
        metrics.rowsRead += 1;
        return { ...existing };
      }
      return null;
    }
    throw new Error(`Unsupported mock D1 first SQL: ${norm}`);
  }

  function allStatement(sql, params) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    metrics.reads += 1;
    if (
      /^SELECT .+ FROM push_subscriptions WHERE next_due_at <= \? AND \(next_due_at > \? OR \(next_due_at = \? AND endpoint_hash > \?\)\) ORDER BY next_due_at ASC, endpoint_hash ASC LIMIT \?/i.test(
        norm
      )
    ) {
      selectQueries.push({ sql: norm, params: [...params] });
      const [nowIso, cursorNextDue, cursorNextDueEq, cursorEndpointHash, limit] = params;
      const eligible = Array.from(rows.values())
        .map((r) => ({
          ...r,
          next_due_at: r.next_due_at ?? '1970-01-01T00:00:00.000Z',
          consecutive_failures: r.consecutive_failures ?? 0,
        }))
        .filter(
          (r) =>
            r.next_due_at <= nowIso &&
            (r.next_due_at > cursorNextDue ||
              (r.next_due_at === cursorNextDueEq && r.endpoint_hash > cursorEndpointHash))
        )
        .sort((a, b) => {
          if (a.next_due_at !== b.next_due_at) return a.next_due_at < b.next_due_at ? -1 : 1;
          return a.endpoint_hash < b.endpoint_hash ? -1 : a.endpoint_hash > b.endpoint_hash ? 1 : 0;
        });
      const sliced = eligible.slice(0, limit);
      metrics.rowsRead += sliced.length;
      return {
        success: true,
        results: sliced,
      };
    }
    if (
      /^SELECT .+ FROM push_subscriptions WHERE next_due_at <= \? ORDER BY next_due_at ASC, endpoint_hash ASC LIMIT \?/i.test(
        norm
      )
    ) {
      selectQueries.push({ sql: norm, params: [...params] });
      const [nowIso, limit] = params;
      const eligible = Array.from(rows.values())
        .map((r) => ({
          ...r,
          next_due_at: r.next_due_at ?? '1970-01-01T00:00:00.000Z',
          consecutive_failures: r.consecutive_failures ?? 0,
        }))
        .filter((r) => r.next_due_at <= nowIso)
        .sort((a, b) => {
          if (a.next_due_at !== b.next_due_at) return a.next_due_at < b.next_due_at ? -1 : 1;
          return a.endpoint_hash < b.endpoint_hash ? -1 : a.endpoint_hash > b.endpoint_hash ? 1 : 0;
        });
      const sliced = eligible.slice(0, limit);
      metrics.rowsRead += sliced.length;
      return {
        success: true,
        results: sliced,
      };
    }
    throw new Error(`Unsupported mock D1 all SQL: ${norm}`);
  }

  return {
    rows,
    selectQueries,
    batchCalls,
    metrics,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            _sql: sql,
            _params: params,
            async run() {
              return runStatement(sql, params);
            },
            async first() {
              return firstStatement(sql, params);
            },
            async all() {
              return allStatement(sql, params);
            },
          };
        },
      };
    },
    async batch(statements) {
      batchCalls.push(statements.length);
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt.run());
      }
      return results;
    },
  };
}

class FakeClassList {
  constructor(owner) {
    this._owner = owner;
    this._set = new Set();
  }
  _syncFromString(str) {
    this._set = new Set(
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
    );
  }
  add(...tokens) {
    tokens.forEach((t) => t && this._set.add(t));
    this._owner._className = Array.from(this._set).join(' ');
  }
  remove(...tokens) {
    tokens.forEach((t) => this._set.delete(t));
    this._owner._className = Array.from(this._set).join(' ');
  }
  contains(token) {
    return this._set.has(token);
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this.dataset = {};
    this._id = '';
    this._className = '';
    this._innerHTML = '';
    this._textContent = '';
    this.value = '';
    this.classList = new FakeClassList(this);
  }
  get id() {
    return this._id;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  set id(v) {
    this._id = String(v || '');
    if (this._id) this.attributes.set('id', this._id);
  }
  get className() {
    return this._className;
  }
  set className(v) {
    this._className = String(v || '');
    this.classList._syncFromString(this._className);
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(v) {
    this._textContent = String(v ?? '');
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(html) {
    this._innerHTML = String(html || '');
    this.children = [];
    const tagRe = /<(form|button|input|a|span|div|h2|h3|p|label|textarea)\b([^>]*)>/gi;
    let m;
    while ((m = tagRe.exec(this._innerHTML)) !== null) {
      const el = new FakeElement(m[1], this.ownerDocument);
      const attrs = m[2] || '';
      const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(attrs)) !== null) {
        const [, k, val] = am;
        if (k === 'id') el.id = val;
        else if (k === 'class') el.className = val;
        else if (k === 'value') el.value = val;
        el.attributes.set(k, val);
      }
      this.appendChild(el);
    }
  }
  appendChild(child) {
    child.parentNode = this;
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    child.parentNode = this;
    child.parentElement = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
    this.parentElement = null;
  }
  setAttribute(k, v) {
    const val = String(v);
    this.attributes.set(k, val);
    if (k === 'id') this._id = val;
    if (k === 'class') this.className = val;
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this.listeners.get(ev.type) || [];
    for (const fn of list) fn(ev);
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  scrollIntoView() {}
  querySelector(sel) {
    if (sel.startsWith('#')) return this._findById(sel.slice(1));
    if (sel.startsWith('.')) return this._findByClass(sel.slice(1));
    return null;
  }
  _findByClass(cls) {
    if (this.classList.contains(cls)) return this;
    for (const c of this.children) {
      const found = c._findByClass(cls);
      if (found) return found;
    }
    return null;
  }
  _findById(id) {
    if (this._id === id) return this;
    for (const c of this.children) {
      const found = c._findById(id);
      if (found) return found;
    }
    return null;
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
}

function createClientHarness(pathname = '/index.html', opts = {}) {
  const storageMap = new Map();
  const sessionMap = new Map();
  if (opts.grantConsent !== false) {
    storageMap.set('footy_consent', 'granted');
    if (opts.preGrantCookieConsent) {
      storageMap.set('playmaker_cookie_consent', 'granted');
    }
  }
  if (opts.initialPrefs) {
    storageMap.set('footy_v2_reminder_prefs', JSON.stringify(opts.initialPrefs));
  }
  if (opts.initialStorage && typeof opts.initialStorage === 'object') {
    for (const [k, v] of Object.entries(opts.initialStorage)) {
      storageMap.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
  }

  const gtagCalls = [];
  const fetchCalls = [];
  const beaconCalls = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const historyReplaceCalls = [];
  let subscribedSub = opts.initialSubscription || null;
  let requestPermissionCalls = 0;
  let unsubscribeCalls = 0;

  const doc = {
    readyState: 'complete',
    visibilityState: opts.visibilityState || 'visible',
    activeElement: null,
    documentElement: null,
    body: null,
    head: null,
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    getElementById(id) {
      return doc.body._findById(id);
    },
    querySelector(sel) {
      if (sel.startsWith('#')) return doc.getElementById(sel.slice(1));
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = docListeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    },
  };
  doc.documentElement = new FakeElement('html', doc);
  doc.body = new FakeElement('body', doc);
  doc.head = new FakeElement('head', doc);

  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  const sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k),
  };

  const pushManager = {
    async getSubscription() {
      if (opts.getSubscriptionThrows) throw new Error('getSubscription failed');
      return subscribedSub;
    },
    async subscribe(subscribeOpts) {
      if (opts.subscribeThrows) throw new Error('subscribe failed');
      subscribedSub = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        applicationServerKey: subscribeOpts.applicationServerKey,
        toJSON() {
          return {
            endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          };
        },
        async unsubscribe() {
          unsubscribeCalls += 1;
          subscribedSub = null;
          return true;
        },
      };
      return subscribedSub;
    },
  };

  const swReg = { pushManager };
  const locationReplaceCalls = [];
  const navigatorObj = {
    userAgent: opts.userAgent || 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile',
    maxTouchPoints: opts.maxTouchPoints || 0,
    onLine: opts.onLine !== undefined ? opts.onLine : true,
    ...(opts.captureSendBeacon
      ? {
          sendBeacon(url, data) {
            let body = null;
            try {
              body = typeof data === 'string' ? JSON.parse(data) : null;
            } catch (_) {
              // leave body as null on non-JSON payloads
            }
            beaconCalls.push({
              url,
              body,
              beforeRedirect: locationReplaceCalls.length === 0,
            });
            return true;
          },
        }
      : {}),
    ...(opts.noServiceWorker
      ? {}
      : {
          serviceWorker: {
            register: async () => swReg,
            getRegistration: async () => swReg,
            ready: Promise.resolve(swReg),
          },
        }),
  };

  const NotificationMock = opts.noNotification
    ? undefined
    : {
        permission: opts.permission || 'default',
        async requestPermission() {
          requestPermissionCalls += 1;
          const next = opts.requestPermissionResult || 'granted';
          NotificationMock.permission = next;
          return next;
        },
      };

  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    if (typeof opts.customFetch === 'function') {
      return await opts.customFetch(url, init);
    }
    if (String(url).endsWith('/api/push/config')) {
      if (opts.configStatus && opts.configStatus >= 400) {
        return { ok: false, status: opts.configStatus };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return opts.noVapidConfig
            ? { ok: true }
            : { ok: true, vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY };
        },
      };
    }
    if (opts.fetchStatus && opts.fetchStatus >= 400) {
      return { ok: false, status: opts.fetchStatus };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true };
      },
    };
  };

  const windowObj = {
    location: {
      origin: 'https://playmaker.best',
      hostname: 'playmaker.best',
      pathname,
      search: opts.search || '',
      hash: opts.hash || '',
      href: `https://playmaker.best${pathname}${opts.search || ''}${opts.hash || ''}`,
      replace(nextUrl) {
        locationReplaceCalls.push(String(nextUrl));
      },
    },
    history: {
      replaceState(_state, _title, url) {
        historyReplaceCalls.push(String(url));
      },
    },
    ...(opts.vapidPublicKey !== undefined
      ? { __FA_VAPID_PUBLIC_KEY__: opts.vapidPublicKey }
      : { __FA_VAPID_PUBLIC_KEY__: TEST_VALID_VAPID_KEY }),
    ...(opts.pushApiUrl !== undefined ? { __FA_PUSH_API_URL__: opts.pushApiUrl } : {}),
    ...(opts.dailyProgressSnapshot
      ? {
          FootyDailyProgress: {
            getSnapshot() {
              return opts.dailyProgressSnapshot;
            },
          },
        }
      : {}),
    matchMedia: (q) => ({
      matches: Boolean(opts.standalone && q.includes('standalone')),
    }),
    localStorage,
    sessionStorage,
    navigator: navigatorObj,
    document: doc,
    gtag(cmd, eventName, params) {
      if (cmd === 'event') gtagCalls.push({ eventName, params });
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    },
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    URLSearchParams,
    fetch: fetchImpl,
    ...(opts.windowVapidKey ? { __FA_VAPID_PUBLIC_KEY__: opts.windowVapidKey } : {}),
    ...(opts.noPushManager ? {} : { PushManager: function PushManager() {} }),
  };

  const sandbox = {
    window: windowObj,
    self: windowObj,
    globalThis: windowObj,
    document: doc,
    navigator: navigatorObj,
    localStorage,
    sessionStorage,
    Notification: NotificationMock,
    PushManager: opts.noPushManager ? undefined : windowObj.PushManager,
    AbortController,
    fetch: fetchImpl,
    URL,
    URLSearchParams,
    Uint8Array,
    Buffer,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout,
    clearTimeout,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'footy-i18n.js' });
  vm.runInContext(opts.useShell ? FOOTY_SHELL_CODE : FOOTY_UI_CODE, sandbox, {
    filename: opts.useShell ? 'footy-shell.js' : 'footy-ui.js',
  });
  const remindersApi = vm.runInContext(
    `(function() {
      const getLocale = (l) => window.FootyUI.getLocale(l);
      const getLocalePrefix = (l) => window.FootyUI.getLocalePrefix(l);
      const getDisplayMode = () => (window.matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser');
      const FootyAnnouncer = { announce: (m, p) => window.FootyUI.announce(m, p) };
      const trackEvent = (n, p) => window.FootyUI.trackEvent(n, p);
      const runtimeState = {};
      ${REMINDERS_CODE}
      return {
        PUSH_VAPID_PUBLIC_KEY,
        PUSH_FETCH_TIMEOUT_MS,
        enablePushReminders,
        updatePushReminderSchedule,
        disablePushReminders,
        syncPushPlayedToday,
        doesSubscriptionMatchVapidKey,
        handlePushSubscriptionRotated,
      };
    })()`,
    sandbox,
    { filename: 'reminders.js' }
  );
  if (opts.grantConsent !== false) {
    windowObj.FootyConsent?.setConsent?.('granted');
  }

  return {
    window: windowObj,
    document: doc,
    FootyUI: windowObj.FootyUI,
    remindersApi,
    gtagCalls,
    fetchCalls,
    beaconCalls,
    locationReplaceCalls,
    historyReplaceCalls,
    NotificationMock,
    getRequestPermissionCalls: () => requestPermissionCalls,
    getUnsubscribeCalls: () => unsubscribeCalls,
    getSubscribedSub: () => subscribedSub,
  };
}

function createSwHarness(options = {}) {
  const listeners = {};
  const shownNotifications = [];
  const openedWindows = [];
  const focusedClients = [];
  const navigatedClients = [];

  const clientsList = (options.clients || []).map((c) => ({
    url: c.url,
    async focus() {
      focusedClients.push(c.url);
      return this;
    },
    async navigate(target) {
      navigatedClients.push({ from: c.url, to: target });
      this.url = target;
      return this;
    },
  }));

  const sandbox = {
    self: {
      location: { origin: 'https://playmaker.best' },
      registration: {
        async showNotification(title, opts) {
          shownNotifications.push({ title, opts });
        },
      },
      clients: {
        claim: async () => {},
        async matchAll() {
          return clientsList;
        },
        async openWindow(url) {
          openedWindows.push(url);
          return { url };
        },
      },
      skipWaiting: async () => {},
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
    },
    caches: {
      open: async () => ({ match: async () => undefined, put: async () => {} }),
      match: async () => undefined,
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => ({
      status: 200,
      clone() {
        return this;
      },
    }),
    Response: function MockResponse(body, init) {
      return { body, status: init?.status || 200 };
    },
    URL,
    Set,
    console: { warn() {}, error() {}, log() {} },
  };
  vm.runInNewContext(SW_CODE, sandbox, { filename: 'sw.js' });

  return {
    listeners,
    shownNotifications,
    openedWindows,
    focusedClients,
    navigatedClients,
  };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  }

  console.log('Running Web Push Daily Reminders tests...');

  await test('Never requests Notification permission automatically on load', async () => {
    const h = createClientHarness('/index.html');
    assert.strictEqual(h.getRequestPermissionCalls(), 0);
  });

  await test('Enable, reschedule, and disable Web Push from #fa-settings-reminders in EN', async () => {
    const h = createClientHarness('/index.html');
    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });

    const toggle = h.document.getElementById('fa-toggle-push-reminders');
    assert.ok(toggle, 'Push Notifications toggle must be rendered');
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'false');

    toggle.click();
    await new Promise((r) => setTimeout(r, 25));

    assert.strictEqual(h.getRequestPermissionCalls(), 1);
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'true');
    const bar = h.document.getElementById('fa-push-status-bar');
    assert.ok(bar.classList.contains('is-active'));
    assert.ok(bar.innerHTML.includes('09:00 AM'));
    assert.ok(h.fetchCalls.some((c) => c.url === 'https://push.playmaker.best/api/push/subscribe'));
    assert.ok(
      h.gtagCalls.some(
        (c) => c.eventName === 'daily_reminder_push_enabled' && c.params.value === '09:00'
      ),
      'Must emit daily_reminder_push_enabled in GA4'
    );

    // Reschedule time to 18:30
    const timeInput = h.document.getElementById('fa-reminder-time-input');
    timeInput.value = '18:30';
    timeInput.dispatchEvent({ type: 'change', target: timeInput });
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(bar.innerHTML.includes('06:30 PM'));
    const subCalls = h.fetchCalls.filter((c) => c.url.endsWith('/api/push/subscribe'));
    assert.strictEqual(subCalls.length, 2, 'Rescheduling must update worker subscription');
    assert.strictEqual(JSON.parse(subCalls[1].init.body).time, '18:30');

    // Disable push reminders
    toggle.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'false');
    assert.ok(h.fetchCalls.some((c) => c.url.endsWith('/api/push/unsubscribe')));
    assert.ok(
      h.gtagCalls.some((c) => c.eventName === 'daily_reminder_push_disabled'),
      'Must emit daily_reminder_push_disabled in GA4'
    );
  });

  await test('Shows Spanish status feedback and recovery guidance when permission is denied', async () => {
    const h = createClientHarness('/es/index.html', {
      permission: 'default',
      requestPermissionResult: 'denied',
    });
    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const toggle = h.document.getElementById('fa-toggle-push-reminders');
    toggle.click();
    await new Promise((r) => setTimeout(r, 25));

    assert.strictEqual(toggle.getAttribute('aria-checked'), 'false');
    const bar = h.document.getElementById('fa-push-status-bar');
    assert.ok(bar.classList.contains('is-warn'));
    assert.ok(bar.innerHTML.includes('bloqueadas'));
    assert.ok(h.document.getElementById('fa-reminder-ics-btn'), 'Calendar .ics fallback remains');
    assert.ok(
      h.document.getElementById('fa-reminder-gcal-btn'),
      'Google Calendar fallback remains'
    );
    assert.ok(
      h.gtagCalls.some((c) => c.eventName === 'daily_reminder_push_denied'),
      'Must emit daily_reminder_push_denied in GA4'
    );
  });

  await test('Shows unsupported browser notice while keeping calendar fallbacks', async () => {
    const h = createClientHarness('/index.html', { noPushManager: true });
    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const modal = h.document.getElementById('fa-settings-modal');
    const bar = h.document.getElementById('fa-push-status-bar');
    assert.ok(bar.classList.contains('is-warn'));
    assert.ok(modal.innerHTML.includes('not supported'));
    assert.ok(h.document.getElementById('fa-reminder-ics-btn'));
    assert.ok(h.document.getElementById('fa-reminder-gcal-btn'));
  });

  await test('iOS Safari outside standalone mode surfaces showIOSInstallSheet on push toggle', async () => {
    const h = createClientHarness('/index.html', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      standalone: false,
    });
    let iosSheetCalls = 0;
    h.FootyUI.showIOSInstallSheet = () => {
      iosSheetCalls += 1;
    };
    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const modal = h.document.getElementById('fa-settings-modal');
    const bar = h.document.getElementById('fa-push-status-bar');
    assert.ok(bar.classList.contains('is-warn'));
    assert.ok(modal.innerHTML.includes('Home Screen'));

    h.document.getElementById('fa-toggle-push-reminders').click();
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(iosSheetCalls, 1, 'Must open showIOSInstallSheet on iOS non-standalone');
    assert.strictEqual(
      h.getRequestPermissionCalls(),
      0,
      'Must not call Notification.requestPermission'
    );
  });

  await test('Post-game modal shows active reminder state pill when push is enabled', async () => {
    const h = createClientHarness('/games/top_transfers.html', {
      initialPrefs: {
        time: '09:00',
        addedAt: '2026-12-27T08:00:00.000Z',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/demo',
      },
    });
    const resultModal = h.document.createElement('div');
    resultModal.id = 'result-modal';
    const card = h.document.createElement('div');
    card.className = 'fa-modal-card';
    resultModal.appendChild(card);
    h.document.body.appendChild(resultModal);
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({ won: true, score: 9, maxScore: 10, gameId: 'top_transfers', track: false });
    assert.strictEqual(h.document.getElementById('fa-modal-reminder-btn'), null);
    const activePill = h.document.getElementById('fa-modal-reminder-active');
    const progressEl = h.document.getElementById('fa-modal-daily-progress');
    assert.ok(activePill, 'Must render #fa-modal-reminder-active pill when push is enabled');
    assert.ok(progressEl.innerHTML.includes('Push · 09:00'));
  });

  await test('Remote VAPID fallback keeps push toggle visible when key is empty, while invalid/dummy keys fail closed', async () => {
    const remSrc = fs
      .readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'reminders.js'), 'utf8')
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
      .replace(/\bexport\s+(?=(?:function|const|let|var|class|async\s+function)\b)/g, '');

    // 1. Empty local VAPID key: getPushSupportState() returns unconfigured without allowRemoteVapidKey,
    //    but Settings passes { allowRemoteVapidKey: true } so #fa-toggle-push-reminders stays visible
    //    and resolves vapidPublicKey from GET /api/push/config on user click.
    {
      const hEmpty = createClientHarness('/index.html', {
        vapidPublicKey: '',
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.endsWith('/api/push/config')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({ vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY }),
            };
          }
          if (u.endsWith('/api/push/subscribe')) {
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
          }
          return { ok: true, status: 200, json: async () => ({}) };
        },
      });
      hEmpty.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
      const toggle = hEmpty.document.getElementById('fa-toggle-push-reminders');
      assert.ok(
        toggle,
        'Settings must keep #fa-toggle-push-reminders visible when PUSH_VAPID_PUBLIC_KEY is empty (remote fallback)'
      );
      assert.strictEqual(
        hEmpty.fetchCalls.filter((c) => String(c.url).includes('/api/push/')).length,
        0,
        'Must not call /api/push/config on modal open before explicit user click'
      );
      toggle.click();
      await new Promise((r) => setTimeout(r, 25));
      assert.ok(
        hEmpty.fetchCalls.some((c) => String(c.url).includes('/api/push/config')),
        'Activating push toggle with empty local key must fetch GET /api/push/config'
      );
      assert.strictEqual(
        toggle.getAttribute('aria-checked'),
        'true',
        'Push toggle must activate after resolving remote VAPID key'
      );
    }

    // 2. Explicitly invalid or dummy codelab keys still fail closed everywhere.
    for (const badKey of [DUMMY_CODELAB_VAPID_KEY, 'not-a-valid-key']) {
      const h = createClientHarness('/index.html', { vapidPublicKey: badKey });

      // Direct unit check on getPushSupportState + enablePushReminders
      const remSandbox = {
        window: h.window,
        document: h.document,
        navigator: h.window.navigator,
        localStorage: h.window.localStorage,
        sessionStorage: h.window.sessionStorage,
        Notification: h.NotificationMock,
        PushManager: h.window.PushManager,
        fetch: h.window.fetch,
        URL,
        URLSearchParams,
        Uint8Array,
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        FootyAnnouncer: { announce() {} },
        FootyI18n: h.window.FootyI18n,
        trackEvent() {},
        getActiveLang: () => 'en',
        getLocale: () => 'en',
        console: { log() {}, warn() {}, error() {} },
      };
      vm.runInNewContext(
        `${remSrc}\nglobalThis.__rem = { getPushSupportState, enablePushReminders };`,
        remSandbox,
        { filename: 'reminders.js' }
      );
      const support = remSandbox.__rem.getPushSupportState({ allowRemoteVapidKey: true });
      assert.strictEqual(support.supported, false);
      assert.strictEqual(support.reason, 'unconfigured');

      const res = await remSandbox.__rem.enablePushReminders({ time: '09:00' });
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.reason, 'unconfigured');
      assert.strictEqual(h.getRequestPermissionCalls(), 0, 'Must not prompt permission');
      const pushFetchCalls = h.fetchCalls.filter(
        (c) => String(c.url).includes('/api/push/') || String(c.url).includes('push.playmaker.best')
      );
      assert.strictEqual(pushFetchCalls.length, 0, 'Must not make failed push API requests');

      // Full bundled Settings UI check
      h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
      assert.strictEqual(
        Boolean(h.document.getElementById('fa-toggle-push-reminders')),
        false,
        'Push toggle must be hidden when VAPID key is invalid or dummy codelab key'
      );
      assert.strictEqual(
        Boolean(h.document.getElementById('fa-push-status-bar')),
        false,
        'Push status bar must be hidden when VAPID key is invalid'
      );
      const icsBtn = h.document.getElementById('fa-reminder-ics-btn');
      const gcalBtn = h.document.getElementById('fa-reminder-gcal-btn');
      assert.ok(icsBtn, '.ics calendar button must remain visible');
      assert.ok(gcalBtn, 'Google Calendar button must remain visible');
      assert.ok(
        icsBtn.classList.contains('fa-reminder-btn--primary'),
        '.ics calendar button should be promoted to primary when push is unconfigured'
      );
    }
  });

  await test('Tracks daily_reminder_push_click once and routes ?next_unplayed=1 on EN/ES/PT lobbies', async () => {
    const h = createClientHarness('/index.html', {
      search:
        '?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    });
    const clickEvents = h.gtagCalls.filter((c) => c.eventName === 'daily_reminder_push_click');
    assert.strictEqual(clickEvents.length, 1);
    assert.strictEqual(clickEvents[0].params.method, 'web_push');
    assert.strictEqual(clickEvents[0].params.transport_type, 'beacon');
    assert.strictEqual(h.locationReplaceCalls.length, 0);

    // PT lobby with next_unplayed=1 routes to next unplayed game preserving UTM params
    // and flushes daily_reminder_push_click synchronously via navigator.sendBeacon before location.replace
    const hPt = createClientHarness('/pt/', {
      preGrantCookieConsent: true,
      captureSendBeacon: true,
      search:
        '?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push&next_unplayed=1',
      dailyProgressSnapshot: {
        played: 1,
        total: 10,
        nextUnplayed: { id: 'top_transfers', url: 'games/top_transfers.html' },
      },
    });
    const ptClickGtag = hPt.gtagCalls.filter((c) => c.eventName === 'daily_reminder_push_click');
    assert.strictEqual(ptClickGtag.length, 1);
    assert.strictEqual(ptClickGtag[0].params.transport_type, 'beacon');
    const ptPushBeacons = hPt.beaconCalls.filter((b) => {
      const evs =
        b.body && b.body.type === 'analytics_batch' && Array.isArray(b.body.events)
          ? b.body.events
          : b.body
            ? [b.body]
            : [];
      return evs.some((e) => e.eventName === 'daily_reminder_push_click');
    });
    assert.strictEqual(
      ptPushBeacons.length,
      1,
      'daily_reminder_push_click must flush immediately via navigator.sendBeacon'
    );
    assert.strictEqual(
      ptPushBeacons[0].beforeRedirect,
      true,
      'daily_reminder_push_click beacon must fire before location.replace unloads the page'
    );
    const expectedPtNextUrl = hPt.FootyUI.FootyDailyProgress.getSnapshot({
      lang: 'pt',
      context: 'hub',
    }).nextGame.url;
    assert.strictEqual(hPt.locationReplaceCalls.length, 1);
    assert.strictEqual(
      hPt.locationReplaceCalls[0],
      `${expectedPtNextUrl}?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push`
    );
  });

  await test('sw.js push handler renders localized EN, ES, and PT notifications safely', async () => {
    const sw = createSwHarness();
    assert.strictEqual(typeof sw.listeners.push, 'function');

    // EN payload
    let waitP;
    sw.listeners.push({
      data: { json: () => ({ locale: 'en' }) },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications.length, 1);
    assert.ok(sw.shownNotifications[0].title.includes('Daily Kickoff'));
    assert.strictEqual(sw.shownNotifications[0].opts.icon, '/assets/favicon-192.png');
    assert.strictEqual(
      sw.shownNotifications[0].opts.data.url,
      'https://playmaker.best/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push'
    );

    // ES payload with unsafe external URL must be sanitized back to /es/
    sw.listeners.push({
      data: { json: () => ({ locale: 'es', url: 'https://evil.example/phish' }) },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications.length, 2);
    assert.ok(sw.shownNotifications[1].title.includes('Retos Diarios'));
    assert.ok(
      sw.shownNotifications[1].opts.data.url.startsWith(
        'https://playmaker.best/es/?utm_source=web_push'
      )
    );

    // PT payload renders Portuguese copy and sanitizes unsafe external URL back to /pt/
    sw.listeners.push({
      data: { json: () => ({ locale: 'pt', url: 'https://evil.example/phish' }) },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications.length, 3);
    assert.ok(sw.shownNotifications[2].title.includes('Desafios Diários'));
    assert.ok(sw.shownNotifications[2].opts.body.includes('jogos diários'));
    assert.strictEqual(sw.shownNotifications[2].opts.data.locale, 'pt');
    assert.ok(
      sw.shownNotifications[2].opts.data.url.startsWith(
        'https://playmaker.best/pt/?utm_source=web_push'
      )
    );
  });

  await test('sw.js notificationclick focuses active game tab without navigate, isolates PT/ES/EN, and routes lobbies/fresh opens to next_unplayed', async () => {
    // Case 1: existing ES active game tab -> focus in place WITHOUT calling navigate()
    const sw1 = createSwHarness({
      clients: [{ url: 'https://playmaker.best/es/games/top_transfers.html' }],
    });
    let closed = false;
    let waitP;
    sw1.listeners.notificationclick({
      notification: {
        close() {
          closed = true;
        },
        data: {
          locale: 'es',
          url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(closed, true);
    assert.strictEqual(sw1.focusedClients.length, 1);
    assert.strictEqual(
      sw1.navigatedClients.length,
      0,
      'Must NOT call navigate() on an active game tab'
    );
    assert.strictEqual(sw1.openedWindows.length, 0);

    // Case 2: PT notification with only EN/ES tabs open -> opens fresh PT window with next_unplayed=1
    const swPt = createSwHarness({
      clients: [
        { url: 'https://playmaker.best/games/top_transfers.html' },
        { url: 'https://playmaker.best/es/' },
      ],
    });
    swPt.listeners.notificationclick({
      notification: {
        close() {},
        data: {
          locale: 'pt',
          url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(swPt.focusedClients.length, 0, 'Must not focus EN/ES tab for PT click');
    assert.strictEqual(swPt.openedWindows.length, 1);
    assert.ok(swPt.openedWindows[0].startsWith('https://playmaker.best/pt/?utm_source=web_push'));
    assert.ok(swPt.openedWindows[0].includes('next_unplayed=1'));

    // Case 2b: existing EN and PT active game tabs -> PT notification focuses the /pt/ tab in place
    const swPtMatch = createSwHarness({
      clients: [
        { url: 'https://playmaker.best/games/top_transfers.html' },
        { url: 'https://playmaker.best/pt/games/top_transfers.html' },
      ],
    });
    swPtMatch.listeners.notificationclick({
      notification: {
        close() {},
        data: {
          locale: 'pt',
          url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(swPtMatch.focusedClients.length, 1);
    assert.strictEqual(
      swPtMatch.focusedClients[0],
      'https://playmaker.best/pt/games/top_transfers.html'
    );
    assert.strictEqual(swPtMatch.navigatedClients.length, 0);

    // Case 3: existing PT lobby tab -> focuses and navigates to next_unplayed=1
    const swPtLobby = createSwHarness({
      clients: [{ url: 'https://playmaker.best/pt/' }],
    });
    swPtLobby.listeners.notificationclick({
      notification: {
        close() {},
        data: {
          locale: 'pt',
          url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(swPtLobby.focusedClients.length, 1);
    assert.strictEqual(swPtLobby.navigatedClients.length, 1);
    assert.ok(swPtLobby.navigatedClients[0].to.includes('next_unplayed=1'));

    // Case 4: no open tabs -> openWindow with next_unplayed=1
    const sw2 = createSwHarness({ clients: [] });
    sw2.listeners.notificationclick({
      notification: {
        close() {},
        data: {
          locale: 'en',
          url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw2.openedWindows.length, 1);
    assert.ok(sw2.openedWindows[0].startsWith('https://playmaker.best/?utm_source=web_push'));
    assert.ok(sw2.openedWindows[0].includes('next_unplayed=1'));

    // Case 5: active EN, ES, and PT League Mode game tabs (trailing slash, no slash, index.html, query string)
    // -> focus in place WITHOUT calling navigate()
    const leagueGameCases = [
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/bundesliga/top-transfers/',
      },
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/bundesliga/top-transfers',
      },
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/bundesliga/top-transfers/index.html?mode=daily',
      },
      {
        locale: 'es',
        url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/es/ligas/bundesliga/top-transfers/',
      },
      {
        locale: 'es',
        url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/es/ligas/bundesliga/top-transfers/index.html',
      },
      {
        locale: 'pt',
        url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/pt/ligas/bundesliga/top-transfers/',
      },
      {
        locale: 'pt',
        url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/pt/ligas/bundesliga/top-transfers/index.html',
      },
    ];
    for (const tc of leagueGameCases) {
      const swLeague = createSwHarness({
        clients: [{ url: tc.clientUrl }],
      });
      swLeague.listeners.notificationclick({
        notification: {
          close() {},
          data: {
            locale: tc.locale,
            url: tc.url,
          },
        },
        waitUntil(p) {
          waitP = p;
        },
      });
      await waitP;
      assert.strictEqual(
        swLeague.focusedClients.length,
        1,
        `Must focus active League Mode game tab: ${tc.clientUrl}`
      );
      assert.strictEqual(swLeague.focusedClients[0], tc.clientUrl);
      assert.strictEqual(
        swLeague.navigatedClients.length,
        0,
        `Must NOT call navigate() on active League Mode game tab: ${tc.clientUrl}`
      );
      assert.strictEqual(swLeague.openedWindows.length, 0);
    }

    // Case 6: EN, ES, and PT league hub tabs and top-level league index tabs
    // -> focus and navigate to daily launch URL with next_unplayed=1
    const leagueHubAndIndexCases = [
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/',
        expectedPrefix: 'https://playmaker.best/?utm_source=web_push',
      },
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/index.html',
        expectedPrefix: 'https://playmaker.best/?utm_source=web_push',
      },
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/bundesliga/',
        expectedPrefix: 'https://playmaker.best/?utm_source=web_push',
      },
      {
        locale: 'en',
        url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/leagues/bundesliga/index.html',
        expectedPrefix: 'https://playmaker.best/?utm_source=web_push',
      },
      {
        locale: 'es',
        url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/es/ligas/',
        expectedPrefix: 'https://playmaker.best/es/?utm_source=web_push',
      },
      {
        locale: 'es',
        url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/es/ligas/bundesliga/',
        expectedPrefix: 'https://playmaker.best/es/?utm_source=web_push',
      },
      {
        locale: 'es',
        url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/es/ligas/bundesliga/index.html',
        expectedPrefix: 'https://playmaker.best/es/?utm_source=web_push',
      },
      {
        locale: 'pt',
        url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/pt/ligas/',
        expectedPrefix: 'https://playmaker.best/pt/?utm_source=web_push',
      },
      {
        locale: 'pt',
        url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/pt/ligas/bundesliga/',
        expectedPrefix: 'https://playmaker.best/pt/?utm_source=web_push',
      },
      {
        locale: 'pt',
        url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
        clientUrl: 'https://playmaker.best/pt/ligas/bundesliga/index.html',
        expectedPrefix: 'https://playmaker.best/pt/?utm_source=web_push',
      },
    ];
    for (const tc of leagueHubAndIndexCases) {
      const swHub = createSwHarness({
        clients: [{ url: tc.clientUrl }],
      });
      swHub.listeners.notificationclick({
        notification: {
          close() {},
          data: {
            locale: tc.locale,
            url: tc.url,
          },
        },
        waitUntil(p) {
          waitP = p;
        },
      });
      await waitP;
      assert.strictEqual(
        swHub.focusedClients.length,
        1,
        `Must focus league hub/index tab: ${tc.clientUrl}`
      );
      assert.strictEqual(
        swHub.navigatedClients.length,
        1,
        `Must navigate league hub/index tab to daily launch URL: ${tc.clientUrl}`
      );
      assert.ok(
        swHub.navigatedClients[0].to.startsWith(tc.expectedPrefix),
        `Expected ${swHub.navigatedClients[0].to} to start with ${tc.expectedPrefix}`
      );
      assert.ok(
        swHub.navigatedClients[0].to.includes('next_unplayed=1'),
        `Expected ${swHub.navigatedClients[0].to} to include next_unplayed=1`
      );
      assert.strictEqual(swHub.openedWindows.length, 0);
    }
  });

  await test('Lobby reminder chip (#fa-hub-reminder-chip) is localized for PT', async () => {
    const h = createClientHarness('/pt/', { vapidPublicKey: '' });
    const strip = h.document.createElement('div');
    strip.id = 'fa-daily-progress-strip';
    h.document.body.appendChild(strip);
    const sandbox = {
      window: h.window,
      self: h.window,
      globalThis: h.window,
      document: h.document,
      navigator: h.window.navigator,
      localStorage: h.window.localStorage,
      sessionStorage: h.window.sessionStorage,
      FootyUI: h.FootyUI,
      FootyI18n: h.window.FootyI18n,
      FootyDailyProgress: {
        getSnapshot: () => ({ played: 0, total: 10, playedIds: [], nextUnplayed: null }),
      },
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      console: { log() {}, warn() {}, error() {} },
    };
    h.window.FootyDailyProgress = sandbox.FootyDailyProgress;
    vm.runInNewContext(FOOTY_LOBBY_CODE, sandbox, { filename: 'footy-lobby.js' });
    h.window.FootyLobby.renderDailyProgressStrip({ lang: 'pt' });
    const chip = h.document.getElementById('fa-hub-reminder-chip');
    assert.ok(chip, '#fa-hub-reminder-chip must be rendered');
    assert.strictEqual(chip.getAttribute('aria-label'), 'Lembrete diário');
    assert.ok(strip.innerHTML.includes('Lembrete'), 'Chip label must be localized to Lembrete');
  });

  await test('verify_push_config guardrail enforces VAPID and Cloudflare provisioning checks', async () => {
    const os = require('os');
    const defaultCheck = checkPushConfig({ repoRoot: REPO_ROOT, env: {} });
    assert.strictEqual(
      defaultCheck.ok,
      true,
      `Default push config check failed: ${defaultCheck.errors.join('; ')}`
    );

    const dummyEnvCheck = checkPushConfig({
      repoRoot: REPO_ROOT,
      env: { PLAYMAKER_VAPID_PUBLIC_KEY: DUMMY_CODELAB_VAPID_KEY },
    });
    assert.strictEqual(dummyEnvCheck.ok, false, 'Must reject dummy codelab VAPID key in env');

    const deployCheck = checkPushConfig({
      repoRoot: REPO_ROOT,
      requireWorkerProvisioned: true,
      env: {},
    });
    assert.strictEqual(
      deployCheck.ok,
      true,
      `Provisioned D1 wrangler.toml should pass deploy check: ${deployCheck.errors.join('; ')}`
    );

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'push-cfg-'));
    try {
      const workerDir = path.join(tmpRoot, 'workers', 'push-reminders');
      fs.mkdirSync(workerDir, { recursive: true });
      fs.writeFileSync(
        path.join(workerDir, 'wrangler.toml'),
        'name = "test"\nid = "REPLACE_WITH_KV_NAMESPACE_ID"\n',
        'utf8'
      );
      const placeholderCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireWorkerProvisioned: true,
        env: {},
      });
      assert.strictEqual(
        placeholderCheck.ok,
        false,
        'Must fail worker deploy check when REPLACE_WITH_KV_NAMESPACE_ID is present'
      );
      assert.ok(
        placeholderCheck.errors.some((e) => e.includes('REPLACE_WITH_KV_NAMESPACE_ID')),
        'Error message should mention REPLACE_WITH_KV_NAMESPACE_ID'
      );
      assert.ok(
        placeholderCheck.errors.some((e) => e.includes('PUSH_DB')),
        'Error message should require [[d1_databases]] PUSH_DB binding'
      );

      fs.writeFileSync(
        path.join(workerDir, 'wrangler.toml'),
        'name = "test"\nroutes = [{ pattern = "push.playmaker.best", custom_domain = true }]\n[[d1_databases]]\nbinding = "PUSH_DB"\ndatabase_id = "REPLACE_WITH_D1_DATABASE_ID"\n',
        'utf8'
      );
      const d1PlaceholderCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireWorkerProvisioned: true,
        env: {},
      });
      assert.strictEqual(
        d1PlaceholderCheck.ok,
        false,
        'Must fail worker deploy check when REPLACE_WITH_D1_DATABASE_ID is present'
      );
      assert.ok(
        d1PlaceholderCheck.errors.some((e) => e.includes('REPLACE_WITH_D1_DATABASE_ID')),
        'Error message should mention REPLACE_WITH_D1_DATABASE_ID'
      );

      // --require-vapid-key rejects empty env/bundle keys, dummy/invalid keys, and mismatched keys
      const gamesDir = path.join(tmpRoot, 'games');
      fs.mkdirSync(gamesDir, { recursive: true });
      fs.writeFileSync(
        path.join(gamesDir, 'footy-ui.js'),
        "const PUSH_VAPID_PUBLIC_KEY = '';\n",
        'utf8'
      );
      fs.writeFileSync(
        path.join(gamesDir, 'footy-shell.js'),
        "const PUSH_VAPID_PUBLIC_KEY = '';\n",
        'utf8'
      );

      const emptyRequiredCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: true,
        env: {},
      });
      assert.strictEqual(
        emptyRequiredCheck.ok,
        false,
        '--require-vapid-key must reject empty env and bundle VAPID keys'
      );
      assert.ok(
        emptyRequiredCheck.errors.some((e) => e.includes('PLAYMAKER_VAPID_PUBLIC_KEY')),
        'Error must mention missing PLAYMAKER_VAPID_PUBLIC_KEY'
      );
      assert.ok(
        emptyRequiredCheck.errors.some((e) => e.includes('footy-ui.js')),
        'Error must mention empty footy-ui.js PUSH_VAPID_PUBLIC_KEY'
      );
      assert.ok(
        emptyRequiredCheck.errors.some((e) => e.includes('footy-shell.js')),
        'Error must mention empty footy-shell.js PUSH_VAPID_PUBLIC_KEY'
      );

      const invalidKeyCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: true,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: 'too-short' },
      });
      assert.strictEqual(
        invalidKeyCheck.ok,
        false,
        '--require-vapid-key must reject invalid base64url VAPID keys'
      );

      const dummyRequiredCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: true,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: DUMMY_CODELAB_VAPID_KEY },
      });
      assert.strictEqual(
        dummyRequiredCheck.ok,
        false,
        '--require-vapid-key must reject dummy codelab VAPID key'
      );

      fs.writeFileSync(
        path.join(gamesDir, 'footy-ui.js'),
        `const PUSH_VAPID_PUBLIC_KEY = '${VALID_TEST_VAPID_PUBLIC_KEY}';\n`,
        'utf8'
      );
      fs.writeFileSync(
        path.join(gamesDir, 'footy-shell.js'),
        `const PUSH_VAPID_PUBLIC_KEY = '${TEST_VALID_VAPID_KEY}';\n`,
        'utf8'
      );
      const mismatchCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: true,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY },
      });
      assert.strictEqual(
        mismatchCheck.ok,
        false,
        '--require-vapid-key must reject bundles whose key differs from PLAYMAKER_VAPID_PUBLIC_KEY'
      );

      fs.writeFileSync(
        path.join(gamesDir, 'footy-shell.js'),
        `const PUSH_VAPID_PUBLIC_KEY = '${VALID_TEST_VAPID_PUBLIC_KEY}';\n`,
        'utf8'
      );
      const validRequiredCheck = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: true,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY },
      });
      assert.strictEqual(
        validRequiredCheck.ok,
        true,
        `--require-vapid-key must pass with valid injected key: ${validRequiredCheck.errors.join('; ')}`
      );

      // Degraded mode (requireVapidKey: false) still validates non-empty env keys and bundle parity
      const degradedValidMatch = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY },
      });
      assert.strictEqual(
        degradedValidMatch.ok,
        true,
        `Degraded mode must pass when non-empty env key is valid and matches bundles: ${degradedValidMatch.errors.join('; ')}`
      );

      const degradedInvalidEnv = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: 'too-short' },
      });
      assert.strictEqual(
        degradedInvalidEnv.ok,
        false,
        'Degraded mode must reject invalid non-empty PLAYMAKER_VAPID_PUBLIC_KEY'
      );
      assert.ok(
        degradedInvalidEnv.errors.some((e) => e.includes('valid base64url VAPID public key')),
        'Error must explain invalid base64url VAPID public key in degraded mode'
      );

      const degradedPlaceholderEnv = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: 'REPLACE_WITH_VAPID_PUBLIC_KEY' },
      });
      assert.strictEqual(
        degradedPlaceholderEnv.ok,
        false,
        'Degraded mode must reject placeholder PLAYMAKER_VAPID_PUBLIC_KEY'
      );

      fs.writeFileSync(
        path.join(gamesDir, 'footy-shell.js'),
        `const PUSH_VAPID_PUBLIC_KEY = '${TEST_VALID_VAPID_KEY}';\n`,
        'utf8'
      );
      const degradedMismatch = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY },
      });
      assert.strictEqual(
        degradedMismatch.ok,
        false,
        'Degraded mode must reject mismatched bundle key when PLAYMAKER_VAPID_PUBLIC_KEY is non-empty'
      );
      assert.ok(
        degradedMismatch.errors.some((e) => e.includes('footy-shell.js')),
        'Mismatch error in degraded mode must name footy-shell.js'
      );

      fs.writeFileSync(
        path.join(gamesDir, 'footy-ui.js'),
        "const PUSH_VAPID_PUBLIC_KEY = '';\n",
        'utf8'
      );
      fs.writeFileSync(
        path.join(gamesDir, 'footy-shell.js'),
        "const PUSH_VAPID_PUBLIC_KEY = '';\n",
        'utf8'
      );
      const degradedEmptyWithValidEnv = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: { PLAYMAKER_VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY },
      });
      assert.strictEqual(
        degradedEmptyWithValidEnv.ok,
        false,
        'Degraded mode must fail when PLAYMAKER_VAPID_PUBLIC_KEY is set but bundles have empty keys'
      );

      const degradedEmptyBoth = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: {},
      });
      assert.strictEqual(
        degradedEmptyBoth.ok,
        true,
        `Degraded mode must pass when both env and bundle VAPID keys are empty: ${degradedEmptyBoth.errors.join('; ')}`
      );

      fs.writeFileSync(
        path.join(gamesDir, 'footy-ui.js'),
        "const PUSH_VAPID_PUBLIC_KEY = 'bad-key';\n",
        'utf8'
      );
      const degradedInvalidBundle = checkPushConfig({
        repoRoot: tmpRoot,
        requireVapidKey: false,
        env: {},
      });
      assert.strictEqual(
        degradedInvalidBundle.ok,
        false,
        'Degraded mode must reject invalid non-empty PUSH_VAPID_PUBLIC_KEY in bundles'
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  await test('enablePushReminders and updatePushReminderSchedule fall back to GET /api/push/config when no local VAPID key is present', async () => {
    // 1. enablePushReminders with empty local VAPID key and valid PUSH_API_ORIGIN fetches GET /api/push/config
    const hEnable = createClientHarness('/index.html', {
      vapidPublicKey: '',
      permission: 'default',
      requestPermissionResult: 'granted',
    });
    const enableRes = await hEnable.remindersApi.enablePushReminders({ time: '08:30' });
    assert.strictEqual(
      enableRes.ok,
      true,
      `enablePushReminders should succeed via GET /api/push/config fallback (got ${JSON.stringify(enableRes)})`
    );
    const enableConfigCalls = hEnable.fetchCalls.filter((c) =>
      String(c.url).endsWith('/api/push/config')
    );
    assert.strictEqual(
      enableConfigCalls.length,
      1,
      'enablePushReminders must call GET /api/push/config when local VAPID key is absent'
    );
    assert.strictEqual(enableConfigCalls[0].url, 'https://push.playmaker.best/api/push/config');
    assert.ok(
      hEnable.fetchCalls.some((c) => String(c.url).endsWith('/api/push/subscribe')),
      'enablePushReminders must subscribe after hydrating key from /api/push/config'
    );

    // 2. updatePushReminderSchedule with empty local VAPID key and missing browser subscription re-subscribes via GET /api/push/config
    const hUpdate = createClientHarness('/index.html', {
      vapidPublicKey: '',
      permission: 'granted',
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/old-endpoint',
        timeZone: 'UTC',
      },
      initialSubscription: null,
    });
    const updateRes = await hUpdate.remindersApi.updatePushReminderSchedule({ time: '17:15' });
    assert.strictEqual(
      updateRes.ok,
      true,
      `updatePushReminderSchedule should re-subscribe via GET /api/push/config fallback (got ${JSON.stringify(updateRes)})`
    );
    const updateConfigCalls = hUpdate.fetchCalls.filter((c) =>
      String(c.url).endsWith('/api/push/config')
    );
    assert.strictEqual(
      updateConfigCalls.length,
      1,
      'updatePushReminderSchedule must call GET /api/push/config when local VAPID key is absent'
    );
    assert.ok(
      hUpdate.fetchCalls.some((c) => String(c.url).endsWith('/api/push/subscribe')),
      'updatePushReminderSchedule must POST /api/push/subscribe after re-subscribing'
    );

    // 3. When GET /api/push/config returns no valid key, enablePushReminders returns vapid_unavailable
    const hUnavailable = createClientHarness('/index.html', {
      vapidPublicKey: '',
      permission: 'granted',
      noVapidConfig: true,
    });
    const unavailableRes = await hUnavailable.remindersApi.enablePushReminders({ time: '09:00' });
    assert.strictEqual(unavailableRes.ok, false);
    assert.strictEqual(unavailableRes.reason, 'vapid_unavailable');

    // 4. When PUSH_API_ORIGIN is invalid, enablePushReminders still fails closed as unconfigured without hitting network
    const hBadOrigin = createClientHarness('/index.html', {
      vapidPublicKey: '',
      pushApiUrl: 'http://insecure.example.com',
      permission: 'default',
    });
    const badOriginRes = await hBadOrigin.remindersApi.enablePushReminders({ time: '09:00' });
    assert.strictEqual(badOriginRes.ok, false);
    assert.strictEqual(badOriginRes.reason, 'unconfigured');
    const badOriginPushCalls = hBadOrigin.fetchCalls.filter(
      (c) => String(c.url).includes('/api/push/') || String(c.url).includes('insecure.example.com')
    );
    assert.strictEqual(badOriginPushCalls.length, 0);
  });

  await test('Client removes GoogleChromeLabs demo VAPID key, enforces AbortController timeouts, and guards empty keys on schedule update', async () => {
    const remindersSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'reminders.js'),
      'utf8'
    );
    assert.ok(
      !remindersSrc.includes(
        'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
      ),
      'Hardcoded GoogleChromeLabs demo VAPID key must be removed from reminders.js'
    );

    // 1. updatePushReminderSchedule must NEVER post empty keys when getSubscription() returns null and permission is not granted
    const hEmpty = createClientHarness('/index.html', {
      permission: 'default',
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/stale-endpoint',
        timeZone: 'UTC',
      },
      initialSubscription: null,
    });
    const emptyRes = await hEmpty.remindersApi.updatePushReminderSchedule({ time: '14:00' });
    assert.strictEqual(emptyRes.ok, false);
    assert.strictEqual(emptyRes.reason, 'missing_subscription');
    assert.strictEqual(
      hEmpty.fetchCalls.filter((c) => c.url.endsWith('/api/push/subscribe')).length,
      0,
      'Must never POST empty keys to /api/push/subscribe'
    );

    // 2. updatePushReminderSchedule attempts clean re-subscription when permission is granted and site data was cleared
    const hResub = createClientHarness('/pt/index.html', {
      permission: 'granted',
      windowVapidKey: VALID_TEST_VAPID_PUBLIC_KEY,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/old-endpoint',
        timeZone: 'UTC',
      },
      initialSubscription: null,
    });
    const resubRes = await hResub.remindersApi.updatePushReminderSchedule({
      time: '15:30',
      lang: 'pt',
    });
    assert.strictEqual(resubRes.ok, true);
    const resubPost = hResub.fetchCalls.find((c) => c.url.endsWith('/api/push/subscribe'));
    assert.ok(resubPost, 'Re-subscribed schedule update must POST to /api/push/subscribe');
    const resubBody = JSON.parse(resubPost.init.body);
    assert.strictEqual(resubBody.keys.p256dh, VALID_TEST_P256DH);
    assert.strictEqual(resubBody.keys.auth, VALID_TEST_AUTH);
    assert.strictEqual(resubBody.locale, 'pt');
    assert.ok(resubPost.init.signal, 'Push subscribe fetch must include AbortSignal');

    // 3. AbortController timeout aborts hung requests cleanly in enable, update, and disable
    const hungFetch = (_url, init = {}) =>
      new Promise((_resolve, reject) => {
        assert.ok(init.signal, 'Fetch call must pass AbortController signal');
        init.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const hTimeout = createClientHarness('/index.html', {
      permission: 'granted',
      windowVapidKey: VALID_TEST_VAPID_PUBLIC_KEY,
      customFetch: hungFetch,
    });
    const enableTimeoutRes = await hTimeout.remindersApi.enablePushReminders({
      time: '09:00',
      timeoutMs: 20,
    });
    assert.strictEqual(enableTimeoutRes.ok, false);
    assert.strictEqual(enableTimeoutRes.reason, 'timeout');

    const hUpdateTimeout = createClientHarness('/index.html', {
      permission: 'granted',
      windowVapidKey: VALID_TEST_VAPID_PUBLIC_KEY,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        timeZone: 'UTC',
      },
      initialSubscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        }),
        unsubscribe: async () => true,
      },
      customFetch: hungFetch,
    });
    const updateTimeoutRes = await hUpdateTimeout.remindersApi.updatePushReminderSchedule({
      time: '10:00',
      timeoutMs: 20,
    });
    assert.strictEqual(updateTimeoutRes.ok, false);
    assert.strictEqual(updateTimeoutRes.reason, 'timeout');

    const disableTimeoutRes = await hUpdateTimeout.remindersApi.disablePushReminders({
      timeoutMs: 20,
    });
    assert.strictEqual(disableTimeoutRes.ok, true, 'Disable must complete cleanly even on timeout');
  });

  await test('wrangler.toml and GitHub Actions workflow configure D1, 3-min cron, and secret-driven Wrangler deploy', async () => {
    const wranglerToml = fs.readFileSync(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'wrangler.toml'),
      'utf8'
    );
    assert.ok(wranglerToml.includes('crons = ["*/3 * * * *"]'), 'Cron must be */3 * * * *');
    assert.ok(wranglerToml.includes('[[d1_databases]]'), 'Must configure D1 database binding');
    assert.ok(!wranglerToml.includes('kv_namespaces'), 'Must remove KV namespace binding');
    assert.ok(!wranglerToml.includes('REPLACE_WITH_'), 'Must not contain placeholder IDs');

    const migrationSql = fs.readFileSync(
      path.join(
        REPO_ROOT,
        'workers',
        'push-reminders',
        'migrations',
        '0001_create_push_subscriptions.sql'
      ),
      'utf8'
    );
    for (const col of [
      'endpoint_hash',
      'endpoint',
      'p256dh',
      'auth',
      'time',
      'time_zone',
      'locale',
      'last_sent_date',
      'updated_at',
    ]) {
      assert.ok(migrationSql.includes(col), `Migration SQL must define column ${col}`);
    }

    const workflowYaml = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'deploy_push_worker.yml'),
      'utf8'
    );
    for (const token of [
      'pull_request:',
      'scripts/verify_push_config.js',
      'scripts/lint_push_migrations.js',
      'tests/test_web_push_reminders.js',
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
      'validate:',
      'deploy:',
      'needs: validate',
      './.github/actions/setup-node-cached',
      'workers/push-reminders/package-lock.json',
      'node tests/test_web_push_reminders.js',
      'node scripts/lint_push_migrations.js',
      'd1 migrations apply playmaker-push-reminders --local',
      'wrangler deploy --dry-run',
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_D1_DATABASE_ID',
      'VAPID_PUBLIC_KEY',
      'VAPID_PRIVATE_KEY',
      'verify_only',
      'verify_push_config.js --require-worker-provisioned',
      'Dry-run Worker deploy before D1 migrations',
      'd1 migrations apply playmaker-push-reminders --remote',
      './node_modules/.bin/wrangler deploy',
      './node_modules/.bin/wrangler secret bulk',
      'PUSH_WORKER_USE_CUSTOM_DOMAIN',
      'PUSH_API_ORIGIN',
      '/api/push/health',
      '/api/push/config',
      'DEPLOYED_COMMIT',
      'deployedCommit',
      'check_drift',
    ]) {
      assert.ok(workflowYaml.includes(token), `Workflow must include ${token}`);
    }
    assert.ok(
      !workflowYaml.includes('npx --yes wrangler@4') && !workflowYaml.includes('wrangler@4'),
      'Workflow must not invoke floating wrangler@4'
    );
    assert.ok(
      !workflowYaml.includes('npx --yes'),
      'Workflow must not invoke floating npx --yes commands'
    );
    assert.ok(
      !workflowYaml.includes('wrangler secret put'),
      'Workflow must use atomic wrangler secret bulk instead of sequential secret put'
    );
    const dryRunPreMigrateIdx = workflowYaml.indexOf('Dry-run Worker deploy before D1 migrations');
    const remoteMigrateIdx = workflowYaml.indexOf(
      'd1 migrations apply playmaker-push-reminders --remote'
    );
    assert.ok(
      dryRunPreMigrateIdx !== -1 &&
        remoteMigrateIdx !== -1 &&
        dryRunPreMigrateIdx < remoteMigrateIdx,
      'Workflow must run wrangler deploy --dry-run before applying remote D1 migrations'
    );
    const deployCmdIdx = workflowYaml.indexOf('./node_modules/.bin/wrangler deploy --var');
    const secretBulkIdx = workflowYaml.indexOf('./node_modules/.bin/wrangler secret bulk');
    assert.ok(
      deployCmdIdx !== -1 && secretBulkIdx !== -1 && deployCmdIdx < secretBulkIdx,
      'Workflow must run wrangler deploy before syncing secrets via wrangler secret bulk'
    );

    const prodWranglerToml = fs.readFileSync(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'wrangler.toml'),
      'utf8'
    );
    const envSectionIdx = prodWranglerToml.search(/^\[env\./m);
    const topLevelWrangler =
      envSectionIdx === -1 ? prodWranglerToml : prodWranglerToml.slice(0, envSectionIdx);
    assert.match(
      topLevelWrangler,
      /^\s*workers_dev\s*=\s*true\b/m,
      'wrangler.toml must enable workers_dev = true as the default route'
    );
    assert.ok(
      !topLevelWrangler.includes('push.playmaker.best'),
      'wrangler.toml must not unconditionally bind push.playmaker.best on default deploys'
    );
    assert.ok(
      prodWranglerToml.includes('[env.custom_domain]') &&
        prodWranglerToml.includes('push.playmaker.best'),
      'wrangler.toml must provide an optional [env.custom_domain] environment for push.playmaker.best'
    );

    const { isValidPushApiOrigin } = require(
      path.join(REPO_ROOT, 'scripts', 'verify_push_config.js')
    );
    assert.strictEqual(isValidPushApiOrigin('https://push.playmaker.best'), true);
    assert.strictEqual(
      isValidPushApiOrigin('https://playmaker-push-reminders.example.workers.dev'),
      true
    );
    assert.strictEqual(isValidPushApiOrigin('https://*.workers.dev'), false);
    assert.strictEqual(
      isValidPushApiOrigin('http://playmaker-push-reminders.example.workers.dev'),
      false
    );

    const workerPkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'workers', 'push-reminders', 'package.json'), 'utf8')
    );
    assert.match(
      workerPkg.devDependencies && workerPkg.devDependencies.wrangler
        ? workerPkg.devDependencies.wrangler
        : '',
      /^\d+\.\d+\.\d+$/,
      'workers/push-reminders/package.json must pin an exact wrangler version'
    );
    assert.ok(
      fs.existsSync(path.join(REPO_ROOT, 'workers', 'push-reminders', 'package-lock.json')),
      'workers/push-reminders/package-lock.json must be committed'
    );

    const deployWorkflowYaml = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'deploy.yml'),
      'utf8'
    );
    for (const token of [
      'WEB_PUSH_ENABLED: ${{ vars.WEB_PUSH_ENABLED }}',
      'PLAYMAKER_PUSH_API_ORIGIN: ${{ vars.PUSH_API_ORIGIN }}',
      'node scripts/verify_push_config.js --require-vapid-key',
      'node scripts/verify_push_config.js',
      '::warning::',
      'GITHUB_STEP_SUMMARY',
    ]) {
      assert.ok(deployWorkflowYaml.includes(token), `deploy.yml must include ${token}`);
    }
  });

  await test('lint_push_migrations enforces expand-and-contract guardrail for destructive DDL', async () => {
    const os = require('node:os');
    const { lintPushMigrations } = require(
      path.join(REPO_ROOT, 'scripts', 'lint_push_migrations.js')
    );

    // Production migrations directory passes (0003 is in the legacy allowlist)
    const prodResult = lintPushMigrations();
    assert.strictEqual(
      prodResult.ok,
      true,
      `Existing migrations must pass lint: ${prodResult.errors.join('; ')}`
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-migration-lint-'));
    try {
      // Safe additive migration and comment mentioning DROP TABLE pass
      fs.writeFileSync(
        path.join(tmpDir, '0004_safe_expand.sql'),
        '-- Note: do not DROP TABLE or DROP INDEX in expand phase\n' +
          '/* Future cleanup may DROP COLUMN old_col */\n' +
          'ALTER TABLE push_subscriptions ADD COLUMN new_col TEXT;\n',
        'utf8'
      );
      const safeResult = lintPushMigrations({ migrationsDir: tmpDir });
      assert.strictEqual(
        safeResult.ok,
        true,
        `Additive migration with comments should pass: ${safeResult.errors.join('; ')}`
      );

      // Unannotated destructive DDL fails
      for (const [idx, stmt] of [
        ['0005_drop_table.sql', 'DROP TABLE IF EXISTS legacy_subs;\n'],
        ['0006_drop_col.sql', 'ALTER TABLE push_subscriptions DROP COLUMN old_col;\n'],
        ['0007_drop_idx.sql', 'DROP INDEX IF EXISTS idx_old;\n'],
      ]) {
        const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-migration-bad-'));
        try {
          fs.writeFileSync(path.join(badDir, idx), stmt, 'utf8');
          const badResult = lintPushMigrations({ migrationsDir: badDir });
          assert.strictEqual(badResult.ok, false, `Unannotated ${idx} must fail migration lint`);
          assert.ok(
            badResult.errors[0].includes('allow-destructive-migration: post-deploy-cleanup'),
            `Error for ${idx} must explain required annotation`
          );
        } finally {
          fs.rmSync(badDir, { recursive: true, force: true });
        }
      }

      // Annotated post-deploy cleanup migration passes
      fs.writeFileSync(
        path.join(tmpDir, '0008_cleanup.sql'),
        '-- allow-destructive-migration: post-deploy-cleanup\n' +
          'DROP INDEX IF EXISTS idx_legacy;\n',
        'utf8'
      );
      const annotatedResult = lintPushMigrations({ migrationsDir: tmpDir });
      assert.strictEqual(
        annotatedResult.ok,
        true,
        `Annotated post-deploy cleanup migration should pass: ${annotatedResult.errors.join('; ')}`
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('Cloudflare Worker D1 subscribe, config, unsubscribe, 15-min catch-up window, PT payload, zero-PII, error logging, and 410 cleanup', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best,https://www.playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // GET /api/push/health exposes deployedCommit (defaulting to 'unknown' when unset)
    const healthDefaultRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/health', {
        method: 'GET',
        headers: { Origin: 'https://playmaker.best' },
      }),
      env
    );
    assert.strictEqual(healthDefaultRes.status, 200);
    const healthDefaultJson = await healthDefaultRes.json();
    assert.strictEqual(healthDefaultJson.ok, true);
    assert.strictEqual(healthDefaultJson.service, 'playmaker-push-reminders');
    assert.strictEqual(healthDefaultJson.deployedCommit, 'unknown');

    const stampedPushSha = '1122334455667788990011223344556677889900';
    const healthStampedRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/health', {
        method: 'GET',
        headers: { Origin: 'https://playmaker.best' },
      }),
      { ...env, DEPLOYED_COMMIT: ` ${stampedPushSha} ` }
    );
    assert.strictEqual(healthStampedRes.status, 200);
    const healthStampedJson = await healthStampedRes.json();
    assert.strictEqual(healthStampedJson.ok, true);
    assert.strictEqual(healthStampedJson.service, 'playmaker-push-reminders');
    assert.strictEqual(healthStampedJson.deployedCommit, stampedPushSha);

    // GET /api/push/config returns production VAPID public key
    const cfgRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/config', {
        method: 'GET',
        headers: { Origin: 'https://playmaker.best' },
      }),
      env
    );
    assert.strictEqual(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.strictEqual(cfgJson.vapidPublicKey, VALID_TEST_VAPID_PUBLIC_KEY);

    // Verify buildNotificationPayload('pt')
    const ptPayload = worker.buildNotificationPayload('pt');
    assert.strictEqual(ptPayload.locale, 'pt');
    assert.ok(ptPayload.title.includes('Desafios Diários'));
    assert.ok(ptPayload.url.startsWith('/pt/?utm_source=web_push'));

    // Subscribe three anonymous endpoints (EN active, ES returning 410, PT returning 502 then succeeding after 15m backoff)
    const subscribeNowMs = Date.parse('2026-12-27T08:00:00Z');
    const subscribe = (endpoint, locale, time = '09:00', extra = {}) =>
      worker.handleFetch(
        new Request('https://push.playmaker.best/api/push/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'CF-Connecting-IP': '203.0.113.10',
          },
          body: JSON.stringify({
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time,
            timeZone: 'UTC',
            locale,
            ...extra,
          }),
        }),
        env,
        { now: () => subscribeNowMs }
      );

    assert.strictEqual(
      (
        await subscribe('https://fcm.googleapis.com/fcm/send/active-en', 'en', '09:00', {
          email: 'should-never-be-stored@example.com',
        })
      ).status,
      200
    );
    assert.strictEqual(
      (await subscribe('https://updates.push.services.mozilla.com/wpush/v2/gone-es', 'es', '09:00'))
        .status,
      200
    );
    assert.strictEqual(
      (await subscribe('https://web.push.apple.com/Qpt-sub-1', 'pt', '09:00')).status,
      200
    );
    assert.strictEqual(db.rows.size, 3);

    // Ensure zero PII stored in D1
    for (const row of db.rows.values()) {
      assert.ok(!JSON.stringify(row).includes('email'), 'D1 record must never store email/PII');
    }

    // Run Cron at 09:14 UTC (past the 0..14 min daily jitter window for 09:00):
    // EN succeeds (201), ES returns 410 (deleted), PT returns 502 (logged with hash & status, zero PII)
    const sentPayloads = [];
    const errorLogs = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:14:00Z') },
      env,
      {
        logger: { error: (msg) => errorLogs.push(String(msg)) },
        sendPush: async ({ subscription, payload }) => {
          sentPayloads.push({ endpoint: subscription.endpoint, payload });
          if (subscription.endpoint.endsWith('gone-es')) return { ok: false, status: 410 };
          if (subscription.endpoint.includes('Qpt-sub-1')) return { ok: false, status: 502 };
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(stats.checked, 3);
    assert.strictEqual(stats.sent, 1);
    assert.strictEqual(stats.deleted, 1);
    assert.strictEqual(stats.failed, 1);
    assert.strictEqual(db.rows.size, 2, 'HTTP 410 subscription must be auto-deleted from D1');
    assert.strictEqual(errorLogs.length, 1);
    const parsedErr = JSON.parse(errorLogs[0]);
    assert.strictEqual(parsedErr.status, 502);
    assert.ok(
      /^[0-9a-f]{64}$/.test(parsedErr.endpoint_hash),
      'Error log must contain SHA-256 hash'
    );
    assert.ok(!errorLogs[0].includes('Qpt-sub-1'), 'Error log must never log raw endpoint');

    // Re-running Cron at 09:19 UTC respects 15-min backoff (PT is not retried yet, EN is not double-sent)
    const earlyRetry = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:19:00Z') },
      env,
      {
        sendPush: async () => ({ ok: true, status: 201 }),
      }
    );
    assert.strictEqual(
      earlyRetry.sent,
      0,
      'PT subscriber must remain in 15-minute backoff at 09:19'
    );

    // Re-running Cron at 09:29 UTC delivers PT (after 15-min backoff) and does NOT double-send EN
    const secondSent = [];
    const stats2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:29:00Z') },
      env,
      {
        sendPush: async ({ subscription, payload }) => {
          secondSent.push({ endpoint: subscription.endpoint, payload });
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(stats2.sent, 1, 'Only unsent PT subscriber should be delivered on retry');
    assert.strictEqual(secondSent[0].payload.locale, 'pt');
    assert.ok(secondSent[0].payload.url.startsWith('/pt/?utm_source=web_push'));

    // Midnight rollover catch-up: reminder at 23:55 delivered at 00:05 marks previous local date
    const midnightCheck = worker.isDueInWindow(
      new Date('2026-12-28T00:05:00Z'),
      '23:55',
      'UTC',
      null,
      15
    );
    assert.strictEqual(midnightCheck.due, true);
    assert.strictEqual(midnightCheck.dateKey, '2026-12-27');

    // Unsubscribe removes remaining EN record
    const unsubReq = new Request('https://push.playmaker.best/api/push/unsubscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://playmaker.best',
        'CF-Connecting-IP': '203.0.113.10',
      },
      body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/active-en' }),
    });
    const unsubRes = await worker.handleFetch(unsubReq, env);
    assert.strictEqual(unsubRes.status, 200);
    assert.strictEqual(db.rows.size, 1);
  });

  await test('Cloudflare Worker batches 100 due subscriptions at <= 20 per tick (< 50 subrequests) and drains across ticks', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    for (let i = 0; i < 100; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/sub-${String(i).padStart(3, '0')}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: i % 3 === 0 ? 'pt' : i % 3 === 1 ? 'es' : 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        updated_at: `2026-12-26T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`,
      });
    }

    const deliveredEndpoints = new Set();
    const runTick = async (isoTime) => {
      let subrequests = 0;
      const stats = await worker.handleScheduled({ scheduledTime: Date.parse(isoTime) }, env, {
        sendPush: async ({ subscription }) => {
          subrequests += 1;
          deliveredEndpoints.add(subscription.endpoint);
          return { ok: true, status: 201 };
        },
      });
      assert.ok(
        subrequests <= worker.MAX_DISPATCHES_PER_TICK,
        `Tick ${isoTime} exceeded ${worker.MAX_DISPATCHES_PER_TICK} dispatches: ${subrequests}`
      );
      assert.ok(subrequests < 50, `Tick ${isoTime} must stay under 50 subrequests: ${subrequests}`);
      return { stats, subrequests };
    };

    for (const isoTime of [
      '2026-12-27T09:00:00Z',
      '2026-12-27T09:15:00Z',
      '2026-12-27T09:30:00Z',
      '2026-12-27T09:45:00Z',
      '2026-12-27T10:00:00Z',
    ]) {
      const tick = await runTick(isoTime);
      assert.strictEqual(tick.stats.sent, 20);
      assert.strictEqual(tick.subrequests, 20);
    }

    const tDone = await runTick('2026-12-27T10:15:00Z');
    assert.strictEqual(tDone.stats.sent, 0);
    assert.strictEqual(tDone.subrequests, 0);

    assert.strictEqual(
      deliveredEndpoints.size,
      100,
      'All 100 unique subscribers must be drained across ticks within the 90-minute catch-up window'
    );
  });

  await test('Cloudflare Worker rejects arbitrary HTTPS endpoints, IP literals, bad origins, malformed keys, and rate-limits floods', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best,https://www.playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      RATE_LIMIT_MAX_REQUESTS: '3',
      RATE_LIMIT_WINDOW_MS: '60000',
      PUSH_DB: db,
    };

    const postSubscribe = (body, headers = {}, nowMs = 1_700_000_000_000) =>
      worker.handleFetch(
        new Request('https://push.playmaker.best/api/push/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'CF-Connecting-IP': '198.51.100.1',
            ...headers,
          },
          body: JSON.stringify(body),
        }),
        env,
        { now: () => nowMs }
      );

    // 1. Disallowed and missing Origin headers -> HTTP 403
    const badOriginRes = await postSubscribe(
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
        keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        time: '09:00',
        timeZone: 'UTC',
      },
      { Origin: 'https://evil.example', 'CF-Connecting-IP': '198.51.100.2' }
    );
    assert.strictEqual(badOriginRes.status, 403);

    const missingOriginRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.3' },
        body: JSON.stringify({
          endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
        }),
      }),
      env
    );
    assert.strictEqual(missingOriginRes.status, 403);

    // 2. Arbitrary HTTPS domains, IP literals, userinfo, non-default ports -> HTTP 400
    const badEndpoints = [
      'https://evil.example/hook',
      'https://fcm.googleapis.com.evil.example/fcm/send/1',
      'https://127.0.0.1/fcm/send/1',
      'https://[::1]/fcm/send/1',
      'https://user:pass@fcm.googleapis.com/fcm/send/1',
      'https://fcm.googleapis.com:8443/fcm/send/1',
      'http://fcm.googleapis.com/fcm/send/1',
      'https://fcm.googleapis.com/',
    ];
    for (let i = 0; i < badEndpoints.length; i++) {
      const res = await postSubscribe(
        {
          endpoint: badEndpoints[i],
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
        },
        { 'CF-Connecting-IP': `198.51.100.${10 + i}` }
      );
      assert.strictEqual(res.status, 400, `Expected HTTP 400 for endpoint ${badEndpoints[i]}`);
    }
    assert.strictEqual(db.rows.size, 0, 'Rejected endpoints must never be persisted');

    // 3. Official push provider allowlist check
    for (const good of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/Qabc',
      'https://wns2-bl2p.notify.windows.com/w/?token=abc',
    ]) {
      assert.strictEqual(worker.isValidPushEndpoint(good), true, `Must allow ${good}`);
    }

    // 4. Malformed p256dh (wrong length or wrong prefix) and auth (wrong length) -> HTTP 400
    const badPrefixP256dh = Buffer.alloc(65, 2);
    badPrefixP256dh[0] = 0x03;
    const malformedKeyPayloads = [
      { p256dh: 'short-key', auth: VALID_TEST_AUTH },
      { p256dh: badPrefixP256dh.toString('base64url'), auth: VALID_TEST_AUTH },
      { p256dh: VALID_TEST_P256DH, auth: Buffer.alloc(12, 1).toString('base64url') },
      { p256dh: '', auth: '' },
    ];
    for (let i = 0; i < malformedKeyPayloads.length; i++) {
      const res = await postSubscribe(
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/bad-key',
          keys: malformedKeyPayloads[i],
          time: '09:00',
          timeZone: 'UTC',
        },
        { 'CF-Connecting-IP': `198.51.100.${50 + i}` }
      );
      assert.strictEqual(res.status, 400, `Expected HTTP 400 for malformed keys case ${i}`);
    }

    // 5. Per-IP fixed-window rate limiting -> 4th request within window returns HTTP 429
    const validBody = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/rate-test',
      keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
      time: '09:00',
      timeZone: 'UTC',
    };
    const ipHeader = { 'CF-Connecting-IP': '198.51.100.99' };
    assert.strictEqual((await postSubscribe(validBody, ipHeader, 1_700_000_000_000)).status, 200);
    assert.strictEqual((await postSubscribe(validBody, ipHeader, 1_700_000_001_000)).status, 200);
    assert.strictEqual((await postSubscribe(validBody, ipHeader, 1_700_000_002_000)).status, 200);
    const limitedRes = await postSubscribe(validBody, ipHeader, 1_700_000_003_000);
    assert.strictEqual(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('Retry-After')) >= 1);

    // Next fixed window resets the counter
    const nextWindowRes = await postSubscribe(validBody, ipHeader, 1_700_000_065_000);
    assert.strictEqual(nextWindowRes.status, 200);
  });

  await test('sw.js push handler supports PT fallback copy and rejects protocol-relative icon/badge paths', async () => {
    const sw = createSwHarness();
    let waitP;

    // PT payload with missing fields and external URL falls back to PT defaults and /pt/ UTM URL
    sw.listeners.push({
      data: { json: () => ({ locale: 'pt', url: 'https://evil.example/phish' }) },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications.length, 1);
    assert.ok(sw.shownNotifications[0].title.includes('Desafios Diários'));
    assert.ok(sw.shownNotifications[0].opts.body.includes('14 jogos diários'));
    assert.strictEqual(sw.shownNotifications[0].opts.data.locale, 'pt');
    assert.strictEqual(
      sw.shownNotifications[0].opts.data.url,
      'https://playmaker.best/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push'
    );

    // Regional pt-BR tag normalizes to pt and rejects protocol-relative & external icon/badge values
    sw.listeners.push({
      data: {
        json: () => ({
          locale: 'pt-BR',
          icon: '//evil.example/a.png',
          badge: '//evil.example/b.png',
        }),
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications.length, 2);
    assert.strictEqual(sw.shownNotifications[1].opts.data.locale, 'pt');
    assert.strictEqual(sw.shownNotifications[1].opts.icon, '/assets/favicon-192.png');
    assert.strictEqual(sw.shownNotifications[1].opts.badge, '/assets/favicon-192.png');

    // Backslash and absolute external icon/badge paths are rejected while valid same-origin paths pass
    sw.listeners.push({
      data: {
        json: () => ({
          locale: 'pt',
          icon: '/\\evil.example/a.png',
          badge: 'https://evil.example/b.png',
        }),
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications[2].opts.icon, '/assets/favicon-192.png');
    assert.strictEqual(sw.shownNotifications[2].opts.badge, '/assets/favicon-192.png');

    sw.listeners.push({
      data: {
        json: () => ({
          locale: 'pt',
          icon: '/assets/custom-icon.png',
          badge: '/assets/custom-badge.png',
        }),
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw.shownNotifications[3].opts.icon, '/assets/custom-icon.png');
    assert.strictEqual(sw.shownNotifications[3].opts.badge, '/assets/custom-badge.png');
  });

  await test('sw.js notificationclick isolates /, /es/, and /pt/ tabs accurately', async () => {
    const ptUtmUrl =
      '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push';
    const enUtmUrl =
      '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push';

    // Case 1: EN, ES, and PT tabs all open -> PT notification focuses only the /pt/ tab
    const sw1 = createSwHarness({
      clients: [
        { url: 'https://playmaker.best/games/top_transfers.html' },
        { url: 'https://playmaker.best/es/games/top_transfers.html' },
        { url: 'https://playmaker.best/pt/games/top_transfers.html' },
      ],
    });
    let waitP;
    sw1.listeners.notificationclick({
      notification: {
        close() {},
        data: { locale: 'pt', url: ptUtmUrl },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.deepStrictEqual(sw1.focusedClients, [
      'https://playmaker.best/pt/games/top_transfers.html',
    ]);
    assert.strictEqual(sw1.openedWindows.length, 0);

    // Case 2: Only EN and ES tabs open -> PT notification opens a new /pt/ window
    const sw2 = createSwHarness({
      clients: [{ url: 'https://playmaker.best/' }, { url: 'https://playmaker.best/es/' }],
    });
    sw2.listeners.notificationclick({
      notification: {
        close() {},
        data: { locale: 'pt-BR', url: ptUtmUrl },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw2.focusedClients.length, 0);
    assert.deepStrictEqual(sw2.openedWindows, [
      `https://playmaker.best${ptUtmUrl}&next_unplayed=1`,
    ]);

    // Case 3: /es/ and /pt/ tabs precede root EN tab -> EN notification ignores /es/ and /pt/ and selects root tab
    const sw3 = createSwHarness({
      clients: [
        { url: 'https://playmaker.best/es/' },
        { url: 'https://playmaker.best/pt/' },
        { url: 'https://playmaker.best/games/top_transfers.html' },
      ],
    });
    sw3.listeners.notificationclick({
      notification: {
        close() {},
        data: { locale: 'en', url: enUtmUrl },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.deepStrictEqual(sw3.focusedClients, ['https://playmaker.best/games/top_transfers.html']);
    assert.strictEqual(sw3.openedWindows.length, 0);

    // Case 4: Only /pt/ tab open -> EN notification excludes /pt/ tab and opens root window
    const sw4 = createSwHarness({
      clients: [{ url: 'https://playmaker.best/pt/games/top_transfers.html' }],
    });
    sw4.listeners.notificationclick({
      notification: {
        close() {},
        data: { locale: 'en', url: enUtmUrl },
      },
      waitUntil(p) {
        waitP = p;
      },
    });
    await waitP;
    assert.strictEqual(sw4.focusedClients.length, 0);
    assert.deepStrictEqual(sw4.openedWindows, [
      `https://playmaker.best${enUtmUrl}&next_unplayed=1`,
    ]);
  });

  await test('Cloudflare Worker persists pt and pt-BR subscriptions and builds Portuguese Cron payloads', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    assert.strictEqual(worker.normalizeLocale('pt'), 'pt');
    assert.strictEqual(worker.normalizeLocale('pt-BR'), 'pt');
    assert.strictEqual(worker.normalizeLocale('es-MX'), 'es');
    assert.strictEqual(worker.normalizeLocale('fr-FR'), 'en');
    assert.strictEqual(worker.normalizeLocale(null), 'en');

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // Subscribe with locale: 'pt'
    const ptSubNowMs = Date.parse('2026-12-27T10:00:00Z');
    const ptReq = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-pt',
        keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        locale: 'pt',
      }),
    });
    const ptRes = await worker.handleFetch(ptReq, env, { now: () => ptSubNowMs });
    assert.strictEqual(ptRes.status, 200);
    const ptBody = await ptRes.json();
    assert.strictEqual(ptBody.locale, 'pt');

    // Subscribe with regional locale: 'pt-BR' and update schedule without downgrading to 'en'
    const ptBrReq = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-pt-br',
        keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        locale: 'pt-BR',
      }),
    });
    const ptBrRes = await worker.handleFetch(ptBrReq, env, { now: () => ptSubNowMs });
    assert.strictEqual(ptBrRes.status, 200);
    const ptBrBody = await ptBrRes.json();
    assert.strictEqual(ptBrBody.locale, 'pt');

    assert.strictEqual(db.rows.size, 2);
    for (const row of db.rows.values()) {
      assert.strictEqual(row.locale, 'pt', 'D1 must persist normalized locale "pt"');
    }

    // Run Cron at 11:44 UTC (08:44 America/Sao_Paulo, UTC-3, past 0..14 min daily jitter window)
    const sentPayloads = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T11:44:00Z') },
      env,
      {
        sendPush: async ({ subscription, payload }) => {
          sentPayloads.push({ endpoint: subscription.endpoint, payload });
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(stats.checked, 2);
    assert.strictEqual(stats.sent, 2);
    assert.strictEqual(sentPayloads.length, 2);
    for (const item of sentPayloads) {
      assert.strictEqual(item.payload.locale, 'pt');
      assert.ok(item.payload.title.includes('Desafios Diários'));
      assert.ok(item.payload.body.includes('12 jogos diários'));
      assert.strictEqual(
        item.payload.url,
        '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push'
      );
      assert.strictEqual(item.payload.icon, '/assets/favicon-192.png');
      assert.strictEqual(item.payload.badge, '/assets/favicon-192.png');
    }
  });

  await test('Failed /api/push/subscribe on schedule change reverts localStorage/input, renders is-error + Retry, and succeeds on retry', async () => {
    let shouldFail = true;
    const h = createClientHarness('/index.html', {
      permission: 'granted',
      initialPrefs: {
        time: '09:00',
        addedAt: '2026-12-27T08:00:00.000Z',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        timeZone: 'UTC',
      },
      initialSubscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        toJSON() {
          return {
            endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          };
        },
        async unsubscribe() {
          return true;
        },
      },
      customFetch: async (url) => {
        if (String(url).endsWith('/api/push/subscribe') && shouldFail) {
          return { ok: false, status: 500 };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true };
          },
        };
      },
    });

    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const timeInput = h.document.getElementById('fa-reminder-time-input');
    const bar = h.document.getElementById('fa-push-status-bar');
    const gcalBtn = h.document.getElementById('fa-reminder-gcal-btn');

    // Typing (input event) must NOT persist to localStorage before server confirmation
    timeInput.value = '18:30';
    timeInput.dispatchEvent({ type: 'input', target: timeInput });
    assert.strictEqual(
      JSON.parse(h.window.localStorage.getItem('footy_v2_reminder_prefs')).time,
      '09:00',
      'input event must not persist unsynced push time to localStorage'
    );

    // Committing (change event) while API fails must revert input, gcal link, and localStorage
    timeInput.dispatchEvent({ type: 'change', target: timeInput });
    await new Promise((r) => setTimeout(r, 30));

    assert.strictEqual(timeInput.value, '09:00', 'Input must revert to confirmed server time');
    assert.strictEqual(
      JSON.parse(h.window.localStorage.getItem('footy_v2_reminder_prefs')).time,
      '09:00',
      'localStorage must keep confirmed server time after failure'
    );
    assert.ok(
      gcalBtn.getAttribute('href').includes('T090000'),
      'Google Calendar link must stay synced to confirmed server time'
    );
    assert.ok(bar.classList.contains('is-error'), 'Status bar must show is-error on failure');
    assert.ok(
      !bar.classList.contains('is-active'),
      'Status bar must never show is-active on failure'
    );
    const retryBtn = h.document.getElementById('fa-push-retry-btn');
    assert.ok(retryBtn, 'Inline #fa-push-retry-btn must render on failure');

    // Connectivity returns -> clicking Retry resends 18:30 and restores is-active
    shouldFail = false;
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    assert.strictEqual(timeInput.value, '18:30', 'Input must update to retried time on success');
    assert.strictEqual(
      JSON.parse(h.window.localStorage.getItem('footy_v2_reminder_prefs')).time,
      '18:30',
      'localStorage must persist 18:30 after server confirmation'
    );
    assert.ok(
      bar.classList.contains('is-active'),
      'Status bar must restore is-active on retry success'
    );
    assert.ok(bar.innerHTML.includes('06:30 PM'), 'Status bar must display confirmed time');
    assert.strictEqual(h.document.getElementById('fa-push-retry-btn'), null);
  });

  await test('Monotonic request sequence ignores stale out-of-order push schedule responses', async () => {
    const resolvers = [];
    const h = createClientHarness('/index.html', {
      permission: 'granted',
      initialPrefs: {
        time: '09:00',
        addedAt: '2026-12-27T08:00:00.000Z',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        timeZone: 'UTC',
      },
      initialSubscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        toJSON() {
          return {
            endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          };
        },
        async unsubscribe() {
          return true;
        },
      },
      customFetch: (url) => {
        if (String(url).endsWith('/api/push/subscribe')) {
          return new Promise((resolve) => {
            resolvers.push(resolve);
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          async json() {
            return { ok: true };
          },
        });
      },
    });

    h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const timeInput = h.document.getElementById('fa-reminder-time-input');
    const bar = h.document.getElementById('fa-push-status-bar');

    // Request 1: 18:30
    timeInput.value = '18:30';
    timeInput.dispatchEvent({ type: 'change', target: timeInput });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(
      bar.classList.contains('is-saving'),
      'Status bar should show saving state while in flight'
    );

    // Request 2: 20:15 (newer edit before Request 1 resolves)
    timeInput.value = '20:15';
    timeInput.dispatchEvent({ type: 'change', target: timeInput });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(resolvers.length, 2);

    // Resolve Request 2 first with success
    resolvers[1]({
      ok: true,
      status: 200,
      async json() {
        return { ok: true };
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(bar.classList.contains('is-active'));
    assert.ok(bar.innerHTML.includes('08:15 PM'));

    // Now resolve stale Request 1 with failure — must NOT overwrite newer 20:15 state
    resolvers[0]({ ok: false, status: 500 });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(timeInput.value, '20:15');
    assert.ok(bar.classList.contains('is-active'));
    assert.ok(bar.innerHTML.includes('08:15 PM'));
  });

  await test('enablePushReminders offline guard skips permission prompt and HTTP 500 unsubscribes orphaned PushSubscription', async () => {
    // 1. Offline guard
    const hOffline = createClientHarness('/index.html', { onLine: false, permission: 'default' });
    const offlineRes = await hOffline.remindersApi.enablePushReminders({ time: '09:00' });
    assert.strictEqual(offlineRes.ok, false);
    assert.strictEqual(offlineRes.reason, 'offline');
    assert.strictEqual(
      hOffline.getRequestPermissionCalls(),
      0,
      'Must not call Notification.requestPermission() when offline'
    );
    assert.strictEqual(hOffline.fetchCalls.length, 0, 'Must not issue fetch requests when offline');

    // 2. HTTP 500 on /api/push/subscribe unsubscribes newly created PushSubscription
    const hApiErr = createClientHarness('/index.html', {
      permission: 'granted',
      fetchStatus: 500,
    });
    const apiErrRes = await hApiErr.remindersApi.enablePushReminders({ time: '09:00' });
    assert.strictEqual(apiErrRes.ok, false);
    assert.strictEqual(apiErrRes.reason, 'api_error');
    assert.strictEqual(
      hApiErr.getUnsubscribeCalls(),
      1,
      'Must unsubscribe newly created PushSubscription when /api/push/subscribe returns HTTP 500'
    );
    assert.strictEqual(hApiErr.getSubscribedSub(), null, 'Zero orphaned browser subscriptions');
    const saved = JSON.parse(
      hApiErr.window.localStorage.getItem('footy_v2_reminder_prefs') || '{}'
    );
    assert.ok(!saved.pushEnabled, 'pushEnabled must remain false after HTTP 500');

    // 3. updatePushReminderSchedule on missing_subscription does not mutate localStorage
    const hMissing = createClientHarness('/index.html', {
      permission: 'default',
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/stale',
        timeZone: 'UTC',
      },
      initialSubscription: null,
    });
    const missingRes = await hMissing.remindersApi.updatePushReminderSchedule({ time: '16:45' });
    assert.strictEqual(missingRes.ok, false);
    assert.strictEqual(missingRes.reason, 'missing_subscription');
    assert.strictEqual(
      JSON.parse(hMissing.window.localStorage.getItem('footy_v2_reminder_prefs')).time,
      '09:00',
      'missing_subscription must not write unconfirmed time to localStorage'
    );
  });

  await test('#fa-toggle-push-reminders is disabled when permission denied or unsupported on non-iOS, and enabled on iOS non-standalone', async () => {
    // Denied permission -> disabled
    const hDenied = createClientHarness('/index.html', { permission: 'denied' });
    hDenied.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const deniedToggle = hDenied.document.getElementById('fa-toggle-push-reminders');
    assert.strictEqual(deniedToggle.disabled, true);
    assert.strictEqual(deniedToggle.getAttribute('aria-disabled'), 'true');
    assert.ok(hDenied.document.getElementById('fa-reminder-ics-btn'));
    assert.ok(hDenied.document.getElementById('fa-reminder-gcal-btn'));

    // Unsupported non-iOS -> disabled
    const hUnsupported = createClientHarness('/index.html', { noPushManager: true });
    hUnsupported.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const unsupToggle = hUnsupported.document.getElementById('fa-toggle-push-reminders');
    assert.strictEqual(unsupToggle.disabled, true);
    assert.strictEqual(unsupToggle.getAttribute('aria-disabled'), 'true');

    // iOS non-standalone -> stays interactive
    const hIos = createClientHarness('/index.html', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      standalone: false,
    });
    hIos.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    const iosToggle = hIos.document.getElementById('fa-toggle-push-reminders');
    assert.strictEqual(iosToggle.disabled, false);
    assert.strictEqual(iosToggle.getAttribute('aria-disabled'), null);
  });

  await test('New push reminder sync, error, and retry copy renders cleanly in EN, ES, and PT without raw keys', async () => {
    const locales = [
      { path: '/index.html', retry: 'Retry', offlineFrag: 'offline' },
      { path: '/es/index.html', retry: 'Reintentar', offlineFrag: 'Sin conexión' },
      { path: '/pt/index.html', retry: 'Tentar novamente', offlineFrag: 'offline' },
    ];
    for (const loc of locales) {
      const h = createClientHarness(loc.path, { onLine: false, permission: 'default' });
      h.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
      h.document.getElementById('fa-toggle-push-reminders').click();
      await new Promise((r) => setTimeout(r, 25));

      const bar = h.document.getElementById('fa-push-status-bar');
      assert.ok(
        bar.classList.contains('is-error'),
        `${loc.path}: bar must show is-error when offline`
      );
      assert.ok(
        bar.innerHTML.toLowerCase().includes(loc.offlineFrag.toLowerCase()),
        `${loc.path}: expected offline copy (${loc.offlineFrag}), got: ${bar.innerHTML}`
      );
      assert.ok(
        bar.innerHTML.includes(loc.retry),
        `${loc.path}: expected localized retry label (${loc.retry}), got: ${bar.innerHTML}`
      );
      assert.ok(!bar.innerHTML.includes('rem_push_'), `${loc.path}: must not render raw i18n keys`);
    }
  });

  await test('Cloudflare Worker handles cron jitter, DST spring-forward skip, UTC+ rollover, late-day cutoff, and legacy last_sent_date migration', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const seedRow = async (endpoint, time, timeZone, overrides = {}) => {
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time,
        time_zone: timeZone,
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        updated_at: '2026-03-01T00:00:00.000Z',
        ...overrides,
      });
      return hash;
    };

    // 1. Cron jitter: 09:00 UTC fires at 09:04 UTC and fires at most once per UTC day
    const jitterHash = await seedRow(
      'https://fcm.googleapis.com/fcm/send/jitter-sub',
      '09:00',
      'UTC'
    );
    const jitterSent = [];
    const jitterRun1 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T09:04:00Z') },
      env,
      {
        sendPush: async ({ subscription }) => {
          jitterSent.push(subscription.endpoint);
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(jitterRun1.sent, 1);
    assert.strictEqual(db.rows.get(jitterHash).last_sent_utc_date, '2026-03-08');

    const jitterRun2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T09:15:00Z') },
      env,
      {
        sendPush: async ({ subscription }) => {
          jitterSent.push(subscription.endpoint);
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(jitterRun2.sent, 0, 'Must fire at most once per UTC day');
    assert.strictEqual(jitterSent.length, 1);

    // 2. Late-day cutoff: 09:00 UTC subscription created/checked at 14:00 UTC does not fire unexpectedly
    const lateCheck = worker.isDueInWindow(new Date('2026-03-08T14:00:00Z'), '09:00', 'UTC', null);
    assert.strictEqual(lateCheck.due, false, 'Late-day check must not fire 5 hours after target');

    // 3. DST spring-forward skip: America/New_York 02:30 on 2026-03-08 (clocks jump 02:00 -> 03:00 EDT at 07:00 UTC)
    db.rows.clear();
    const dstHash = await seedRow(
      'https://fcm.googleapis.com/fcm/send/dst-ny',
      '02:30',
      'America/New_York'
    );
    // 06:45 UTC is 01:45 EST (before target) -> must not fire
    const dstBefore = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T06:45:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(dstBefore.sent, 0);

    // 07:05 UTC is 03:05 EDT (02:30 was skipped!) -> catch-up window fires once for 2026-03-08
    const dstAfter = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T07:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(dstAfter.sent, 1, 'DST spring-forward skipped reminder must still fire');
    assert.strictEqual(db.rows.get(dstHash).last_sent_utc_date, '2026-03-08');

    // 4. UTC+ early-morning rollover: Asia/Tokyo (UTC+9) with 08:00 target
    db.rows.clear();
    const tokyoHash = await seedRow(
      'https://fcm.googleapis.com/fcm/send/tokyo-morning',
      '08:00',
      'Asia/Tokyo'
    );
    // 2026-12-27T23:00:00Z is 2026-12-28 08:00 JST, BEFORE 2026-12-28 00:00 UTC puzzle rollover -> must NOT fire
    const tokyoPreRollover = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T23:00:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      tokyoPreRollover.sent,
      0,
      'UTC+ early-morning reminder must not fire before 00:00 UTC puzzle rollover'
    );

    // 2026-12-28T00:05:00Z is 2026-12-28 09:05 JST, right after 00:00 UTC rollover -> MUST fire for 2026-12-28
    const tokyoPostRollover = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T00:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      tokyoPostRollover.sent,
      1,
      'UTC+ early-morning reminder must fire after 00:00 UTC puzzle rollover'
    );
    assert.strictEqual(db.rows.get(tokyoHash).last_sent_utc_date, '2026-12-28');

    // 5. Legacy last_sent_date compatibility: record with only last_sent_date set for today does not double-send
    db.rows.clear();
    await seedRow('https://fcm.googleapis.com/fcm/send/legacy-sub', '09:00', 'UTC', {
      last_sent_date: '2026-12-28',
      last_sent_utc_date: null,
    });
    const legacyRun = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(legacyRun.sent, 0, 'Legacy last_sent_date must suppress duplicate send');
  });

  await test('Cloudflare Worker separates UTC and legacy local send-date checks across multi-day UTC-, UTC, UTC+, midnight-wrap, and legacy schedules', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    // 1. Direct 4-argument isDueInWindow calls across 4 consecutive days for UTC- evening timezones
    const utcMinusDirectCases = [
      {
        label: 'America/New_York 20:00',
        time: '20:00',
        timeZone: 'America/New_York',
        ticks: [
          {
            now: '2026-01-11T01:05:00Z',
            repeat: '2026-01-11T01:35:00Z',
            dateKey: '2026-01-10',
            utcDate: '2026-01-11',
          },
          {
            now: '2026-01-12T01:05:00Z',
            repeat: '2026-01-12T01:35:00Z',
            dateKey: '2026-01-11',
            utcDate: '2026-01-12',
          },
          {
            now: '2026-01-13T01:05:00Z',
            repeat: '2026-01-13T01:35:00Z',
            dateKey: '2026-01-12',
            utcDate: '2026-01-13',
          },
          {
            now: '2026-01-14T01:05:00Z',
            repeat: '2026-01-14T01:35:00Z',
            dateKey: '2026-01-13',
            utcDate: '2026-01-14',
          },
        ],
      },
      {
        label: 'America/Los_Angeles 17:00',
        time: '17:00',
        timeZone: 'America/Los_Angeles',
        ticks: [
          {
            now: '2026-01-11T01:05:00Z',
            repeat: '2026-01-11T01:35:00Z',
            dateKey: '2026-01-10',
            utcDate: '2026-01-11',
          },
          {
            now: '2026-01-12T01:05:00Z',
            repeat: '2026-01-12T01:35:00Z',
            dateKey: '2026-01-11',
            utcDate: '2026-01-12',
          },
          {
            now: '2026-01-13T01:05:00Z',
            repeat: '2026-01-13T01:35:00Z',
            dateKey: '2026-01-12',
            utcDate: '2026-01-13',
          },
          {
            now: '2026-01-14T01:05:00Z',
            repeat: '2026-01-14T01:35:00Z',
            dateKey: '2026-01-13',
            utcDate: '2026-01-14',
          },
        ],
      },
      {
        label: 'America/Sao_Paulo 21:00',
        time: '21:00',
        timeZone: 'America/Sao_Paulo',
        ticks: [
          {
            now: '2026-01-11T00:05:00Z',
            repeat: '2026-01-11T00:35:00Z',
            dateKey: '2026-01-10',
            utcDate: '2026-01-11',
          },
          {
            now: '2026-01-12T00:05:00Z',
            repeat: '2026-01-12T00:35:00Z',
            dateKey: '2026-01-11',
            utcDate: '2026-01-12',
          },
          {
            now: '2026-01-13T00:05:00Z',
            repeat: '2026-01-13T00:35:00Z',
            dateKey: '2026-01-12',
            utcDate: '2026-01-13',
          },
          {
            now: '2026-01-14T00:05:00Z',
            repeat: '2026-01-14T00:35:00Z',
            dateKey: '2026-01-13',
            utcDate: '2026-01-14',
          },
        ],
      },
    ];

    for (const tc of utcMinusDirectCases) {
      let lastSentUtcDate = null;
      for (let i = 0; i < tc.ticks.length; i += 1) {
        const tick = tc.ticks[i];
        const dueCheck = worker.isDueInWindow(
          new Date(tick.now),
          tc.time,
          tc.timeZone,
          lastSentUtcDate
        );
        assert.strictEqual(
          dueCheck.due,
          true,
          `${tc.label} day ${i + 1} (${tick.now}) must be due (lastSentUtcDate=${lastSentUtcDate})`
        );
        assert.strictEqual(dueCheck.dateKey, tick.dateKey);
        assert.strictEqual(dueCheck.utcDate, tick.utcDate);
        lastSentUtcDate = dueCheck.utcDate;

        const repeatCheck = worker.isDueInWindow(
          new Date(tick.repeat),
          tc.time,
          tc.timeZone,
          lastSentUtcDate
        );
        assert.strictEqual(
          repeatCheck.due,
          false,
          `${tc.label} day ${i + 1} repeat tick (${tick.repeat}) must be suppressed`
        );
      }
    }

    // Direct isDueInWindow legacy check: empty lastSentUtcDate falls back to lastSentDate against deliveryDateKey
    const legacyDirectSuppressed = worker.isDueInWindow(
      new Date('2026-01-11T01:15:00Z'),
      '20:00',
      'America/New_York',
      '',
      90,
      '2026-01-10'
    );
    assert.strictEqual(legacyDirectSuppressed.due, false);
    const legacyDirectNextDay = worker.isDueInWindow(
      new Date('2026-01-12T01:05:00Z'),
      '20:00',
      'America/New_York',
      '',
      90,
      '2026-01-10'
    );
    assert.strictEqual(legacyDirectNextDay.due, true);

    // 2. handleScheduled across 4 consecutive days for UTC-, UTC, and UTC+ subscribers with repeat ticks
    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const seedRow = async (endpoint, time, timeZone, overrides = {}) => {
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time,
        time_zone: timeZone,
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        updated_at: '2026-01-01T00:00:00.000Z',
        ...overrides,
      });
      return hash;
    };

    const nyEndpoint = 'https://fcm.googleapis.com/fcm/send/multiday-ny';
    const laEndpoint = 'https://fcm.googleapis.com/fcm/send/multiday-la';
    const spEndpoint = 'https://fcm.googleapis.com/fcm/send/multiday-sp';
    const utcEndpoint = 'https://fcm.googleapis.com/fcm/send/multiday-utc';
    const tokyoEndpoint = 'https://fcm.googleapis.com/fcm/send/multiday-tokyo';

    const nyHash = await seedRow(nyEndpoint, '20:00', 'America/New_York');
    const laHash = await seedRow(laEndpoint, '17:00', 'America/Los_Angeles');
    const spHash = await seedRow(spEndpoint, '21:00', 'America/Sao_Paulo');
    const utcHash = await seedRow(utcEndpoint, '09:00', 'UTC');
    const tokyoHash = await seedRow(tokyoEndpoint, '08:00', 'Asia/Tokyo');

    const sentCounts = new Map([
      [nyEndpoint, 0],
      [laEndpoint, 0],
      [spEndpoint, 0],
      [utcEndpoint, 0],
      [tokyoEndpoint, 0],
    ]);

    const runTick = async (isoTime) => {
      const sentEndpoints = [];
      const stats = await worker.handleScheduled({ scheduledTime: Date.parse(isoTime) }, env, {
        sendPush: async ({ subscription }) => {
          sentEndpoints.push(subscription.endpoint);
          sentCounts.set(subscription.endpoint, (sentCounts.get(subscription.endpoint) || 0) + 1);
          return { ok: true, status: 201 };
        },
      });
      return { stats, sentEndpoints };
    };

    const days = ['2026-01-11', '2026-01-12', '2026-01-13', '2026-01-14'];
    const prevDays = ['2026-01-10', '2026-01-11', '2026-01-12', '2026-01-13'];

    for (let d = 0; d < days.length; d += 1) {
      const utcDay = days[d];
      const localPrevDay = prevDays[d];

      // 00:15 UTC: Sao Paulo (21:15 BRT) and Tokyo (09:15 JST post-rollover catch-up) fire
      const tick0005 = await runTick(`${utcDay}T00:15:00Z`);
      assert.deepStrictEqual(
        new Set(tick0005.sentEndpoints),
        new Set([spEndpoint, tokyoEndpoint]),
        `Day ${d + 1} 00:15Z must send to Sao Paulo and Tokyo`
      );
      assert.strictEqual(db.rows.get(spHash).last_sent_date, localPrevDay);
      assert.strictEqual(db.rows.get(spHash).last_sent_utc_date, utcDay);
      assert.strictEqual(db.rows.get(tokyoHash).last_sent_date, utcDay);
      assert.strictEqual(db.rows.get(tokyoHash).last_sent_utc_date, utcDay);

      // 00:35 UTC: repeat tick inside 90-min catch-up window must suppress both
      const tick0035 = await runTick(`${utcDay}T00:35:00Z`);
      assert.strictEqual(tick0035.stats.sent, 0, `Day ${d + 1} 00:35Z repeat must be suppressed`);

      // 01:15 UTC: New York (20:15 EST) and Los Angeles (17:15 PST) fire
      const tick0105 = await runTick(`${utcDay}T01:15:00Z`);
      assert.deepStrictEqual(
        new Set(tick0105.sentEndpoints),
        new Set([nyEndpoint, laEndpoint]),
        `Day ${d + 1} 01:15Z must send to New York and Los Angeles`
      );
      assert.strictEqual(db.rows.get(nyHash).last_sent_date, localPrevDay);
      assert.strictEqual(db.rows.get(nyHash).last_sent_utc_date, utcDay);
      assert.strictEqual(db.rows.get(laHash).last_sent_date, localPrevDay);
      assert.strictEqual(db.rows.get(laHash).last_sent_utc_date, utcDay);

      // 01:35 UTC: repeat tick inside 90-min catch-up window must suppress both
      const tick0135 = await runTick(`${utcDay}T01:35:00Z`);
      assert.strictEqual(tick0135.stats.sent, 0, `Day ${d + 1} 01:35Z repeat must be suppressed`);

      // 09:15 UTC: UTC subscriber fires
      const tick0905 = await runTick(`${utcDay}T09:15:00Z`);
      assert.deepStrictEqual(tick0905.sentEndpoints, [utcEndpoint]);
      assert.strictEqual(db.rows.get(utcHash).last_sent_date, utcDay);
      assert.strictEqual(db.rows.get(utcHash).last_sent_utc_date, utcDay);

      // 09:35 UTC: repeat tick inside 90-min catch-up window must suppress UTC subscriber
      const tick0935 = await runTick(`${utcDay}T09:35:00Z`);
      assert.strictEqual(tick0935.stats.sent, 0, `Day ${d + 1} 09:35Z repeat must be suppressed`);
    }

    for (const [ep, count] of sentCounts.entries()) {
      assert.strictEqual(count, 4, `${ep} must receive exactly 4 sends across 4 consecutive days`);
    }

    // 3. Midnight catch-up wrap across consecutive days (both UTC- and UTC)
    db.rows.clear();
    const wrapNyEndpoint = 'https://fcm.googleapis.com/fcm/send/wrap-ny';
    const wrapUtcEndpoint = 'https://fcm.googleapis.com/fcm/send/wrap-utc';
    const wrapNyHash = await seedRow(wrapNyEndpoint, '23:55', 'America/New_York');
    const wrapUtcHash = await seedRow(wrapUtcEndpoint, '23:55', 'UTC');

    for (let d = 0; d < days.length; d += 1) {
      const utcDay = days[d];
      const localPrevDay = prevDays[d];

      // 00:10 UTC: UTC 23:55 wraps to previous UTC/local day (past 0..14 min daily jitter)
      const utcWrapSend = await worker.handleScheduled(
        { scheduledTime: Date.parse(`${utcDay}T00:10:00Z`) },
        env,
        { sendPush: async () => ({ ok: true, status: 201 }) }
      );
      assert.strictEqual(utcWrapSend.sent, 1, `UTC midnight wrap day ${d + 1} must send`);
      assert.strictEqual(db.rows.get(wrapUtcHash).last_sent_date, localPrevDay);
      assert.strictEqual(db.rows.get(wrapUtcHash).last_sent_utc_date, localPrevDay);

      const utcWrapRepeat = await worker.handleScheduled(
        { scheduledTime: Date.parse(`${utcDay}T00:20:00Z`) },
        env,
        { sendPush: async () => ({ ok: true, status: 201 }) }
      );
      assert.strictEqual(
        utcWrapRepeat.sent,
        0,
        `UTC midnight wrap day ${d + 1} repeat must be suppressed`
      );

      // 05:10 UTC (00:10 EST): America/New_York 23:55 wraps to localPrevDay while UTC date is utcDay
      const nyWrapSend = await worker.handleScheduled(
        { scheduledTime: Date.parse(`${utcDay}T05:10:00Z`) },
        env,
        { sendPush: async () => ({ ok: true, status: 201 }) }
      );
      assert.strictEqual(nyWrapSend.sent, 1, `NY midnight wrap day ${d + 1} must send`);
      assert.strictEqual(db.rows.get(wrapNyHash).last_sent_date, localPrevDay);
      assert.strictEqual(db.rows.get(wrapNyHash).last_sent_utc_date, utcDay);

      const nyWrapRepeat = await worker.handleScheduled(
        { scheduledTime: Date.parse(`${utcDay}T05:20:00Z`) },
        env,
        { sendPush: async () => ({ ok: true, status: 201 }) }
      );
      assert.strictEqual(
        nyWrapRepeat.sent,
        0,
        `NY midnight wrap day ${d + 1} repeat must be suppressed`
      );
    }

    // 4. Legacy last_sent_date-only row in UTC- evening timezone suppresses same day, fires next day, then continues daily
    db.rows.clear();
    const legacyNyHash = await seedRow(
      'https://fcm.googleapis.com/fcm/send/legacy-ny',
      '20:00',
      'America/New_York',
      {
        last_sent_date: '2026-01-10',
        last_sent_utc_date: null,
      }
    );

    const legacySameDay = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-01-11T01:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      legacySameDay.sent,
      0,
      'Legacy UTC- row with matching local last_sent_date must be suppressed on the same day'
    );
    assert.strictEqual(db.rows.get(legacyNyHash).last_sent_utc_date, null);

    const legacyNextDay = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-01-12T01:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      legacyNextDay.sent,
      1,
      'Legacy UTC- row must fire on the next day and backfill last_sent_utc_date'
    );
    assert.strictEqual(db.rows.get(legacyNyHash).last_sent_date, '2026-01-11');
    assert.strictEqual(db.rows.get(legacyNyHash).last_sent_utc_date, '2026-01-12');

    const legacyNextDayRepeat = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-01-12T01:25:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(legacyNextDayRepeat.sent, 0, 'Backfilled row must suppress same-day repeat');

    const legacyThirdDay = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-01-13T01:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      legacyThirdDay.sent,
      1,
      'Backfilled UTC- row must continue firing on consecutive days'
    );
    assert.strictEqual(db.rows.get(legacyNyHash).last_sent_date, '2026-01-12');
    assert.strictEqual(db.rows.get(legacyNyHash).last_sent_utc_date, '2026-01-13');
  });

  await test('Cloudflare Worker POST /api/push/played sets last_played_utc_date and suppresses delivery in handleScheduled', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const endpoint = 'https://fcm.googleapis.com/fcm/send/played-user-1';
    const playedNowMs = Date.parse('2026-12-28T08:00:00Z');
    const subRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'CF-Connecting-IP': '198.51.100.77',
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
          locale: 'en',
        }),
      }),
      env,
      { now: () => playedNowMs }
    );
    assert.strictEqual(subRes.status, 200);

    // Reject invalid date or disallowed origin
    const badDateRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'CF-Connecting-IP': '198.51.100.77',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-02-31' }),
      }),
      env,
      { now: () => playedNowMs }
    );
    assert.strictEqual(badDateRes.status, 400);

    const badOriginRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          'CF-Connecting-IP': '198.51.100.77',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => playedNowMs }
    );
    assert.strictEqual(badOriginRes.status, 403);

    // Valid POST /api/push/played updates last_played_utc_date and advances next_due_at to tomorrow
    const playedRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'CF-Connecting-IP': '198.51.100.77',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => playedNowMs }
    );
    assert.strictEqual(playedRes.status, 200);
    const hash = await worker.hashPushEndpoint(endpoint);
    assert.strictEqual(db.rows.get(hash).last_played_utc_date, '2026-12-28');
    const expectedNextDayJitter = worker.computeDailyJitterMinutes(hash, '2026-12-29');
    assert.strictEqual(
      db.rows.get(hash).next_due_at,
      new Date(
        Date.parse('2026-12-29T09:00:00.000Z') + expectedNextDayJitter * 60_000
      ).toISOString(),
      '/api/push/played must advance next_due_at to the next UTC puzzle day (with daily jitter)'
    );

    // handleScheduled on 2026-12-28 skips the row without even scanning it via next_due_at index
    let sendCalls = 0;
    const statsSuppressed = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:05:00Z') },
      env,
      {
        sendPush: async () => {
          sendCalls += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(
      statsSuppressed.checked,
      0,
      'Played subscriber must not be scanned on 2026-12-28'
    );
    assert.strictEqual(statsSuppressed.sent, 0);
    assert.strictEqual(sendCalls, 0);

    // Stale next_due_at row with matching last_played_utc_date is still suppressed in-worker
    db.rows.get(hash).time = '00:00';
    db.rows.get(hash).next_due_at = '2026-12-28T00:00:00.000Z';
    const statsRolloverSuppressed = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T00:05:00Z') },
      env,
      {
        sendPush: async () => {
          sendCalls += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(statsRolloverSuppressed.suppressed, 1);
    assert.strictEqual(statsRolloverSuppressed.sent, 0);
    assert.strictEqual(sendCalls, 0);
    db.rows.get(hash).time = '09:00';
    db.rows.get(hash).next_due_at = '2026-12-29T09:00:00.000Z';

    // Next UTC day (2026-12-29) is NOT suppressed
    const statsNextDay = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-29T09:05:00Z') },
      env,
      {
        sendPush: async () => {
          sendCalls += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(statsNextDay.suppressed, 0);
    assert.strictEqual(statsNextDay.sent, 1);
    assert.strictEqual(sendCalls, 1);
  });

  await test('Client recordResult syncs /api/push/played once per UTC day when pushEnabled is true and skips duplicates/archive', async () => {
    const h = createClientHarness('/games/top_transfers.html', {
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/daily-sync-1',
        timeZone: 'UTC',
      },
    });

    const storage1 = new h.FootyUI.FootyStorage('top_transfers');
    const storage2 = new h.FootyUI.FootyStorage('teammates');
    const utcDay = h.FootyUI.todayStr();

    // First daily completion triggers exactly one POST /api/push/played
    storage1.recordResult(100, true, 8, 10, false, 'win', { puzzleDate: utcDay });
    await new Promise((r) => setTimeout(r, 25));

    const playedCallsAfterFirst = h.fetchCalls.filter((c) => c.url.endsWith('/api/push/played'));
    assert.strictEqual(
      playedCallsAfterFirst.length,
      1,
      'Completing first daily game must POST /api/push/played once'
    );
    const firstPayload = JSON.parse(playedCallsAfterFirst[0].init.body);
    assert.strictEqual(firstPayload.endpoint, 'https://fcm.googleapis.com/fcm/send/daily-sync-1');
    assert.strictEqual(firstPayload.utcDate, utcDay);

    const savedPrefs = JSON.parse(h.window.localStorage.getItem('footy_v2_reminder_prefs'));
    assert.strictEqual(savedPrefs.lastSyncedPlayedUtcDate, utcDay);

    // Second daily game on the same UTC day must NOT send a duplicate request
    storage2.recordResult(100, true, 9, 10, false, 'win', { puzzleDate: utcDay });
    await new Promise((r) => setTimeout(r, 25));
    const playedCallsAfterSecond = h.fetchCalls.filter((c) => c.url.endsWith('/api/push/played'));
    assert.strictEqual(
      playedCallsAfterSecond.length,
      1,
      'Subsequent daily game on the same UTC day must skip duplicate /api/push/played'
    );

    // Archive game on a fresh day must NOT trigger /api/push/played
    const hArchive = createClientHarness('/games/top_transfers.html', {
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/daily-sync-2',
        timeZone: 'UTC',
      },
    });
    const archiveStorage = new hArchive.FootyUI.FootyStorage('top_transfers');
    archiveStorage.recordResult(1, true, 7, 10, true);
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hArchive.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length,
      0,
      'Archive (back-in-time) games must not call /api/push/played'
    );
  });

  await test('Lobby hasActiveReminderLocal recognizes pushEnabled without addedAt and hides #fa-hub-reminder-chip', async () => {
    const h = createClientHarness('/index.html', {
      initialPrefs: {
        time: '09:00',
        addedAt: null,
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/lobby-push-only',
      },
    });
    const strip = h.document.createElement('div');
    strip.id = 'fa-daily-progress-strip';
    h.document.body.appendChild(strip);

    const lobbySandbox = {
      window: h.window,
      self: h.window,
      globalThis: h.window,
      document: h.document,
      localStorage: h.window.localStorage,
      sessionStorage: h.window.sessionStorage,
      navigator: h.window.navigator,
      location: h.window.location,
      FootyUI: h.FootyUI,
      FootyI18n: h.window.FootyI18n,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval() {},
      console: { log() {}, warn() {}, error() {} },
    };
    vm.createContext(lobbySandbox);
    vm.runInContext(FOOTY_LOBBY_CODE, lobbySandbox, { filename: 'footy-lobby.js' });

    lobbySandbox.window.FootyLobby.renderDailyProgressStrip({ lang: 'en' });
    assert.strictEqual(
      h.document.getElementById('fa-hub-reminder-chip'),
      null,
      'Lobby must hide #fa-hub-reminder-chip when pushEnabled is true even if addedAt is absent'
    );
  });

  await test('Inline post-game reminder card activates Web Push in one tap without opening Settings, and handles retry, denied, and iOS fallbacks', async () => {
    // 1. One-tap inline activation on push-supported browser (with empty local VAPID key -> remote config fallback)
    const h = createClientHarness('/games/top_transfers.html', {
      vapidPublicKey: '',
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith('/api/push/config')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    const resultModal = h.document.createElement('div');
    resultModal.id = 'result-modal';
    const card = h.document.createElement('div');
    card.className = 'fa-modal-card';
    resultModal.appendChild(card);
    h.document.body.appendChild(resultModal);
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });
    const reminderCard = h.document.getElementById('fa-modal-reminder-card');
    assert.ok(
      reminderCard,
      'Post-game #fa-modal-reminder-card must render inside action zone when no reminder is active'
    );
    const reminderBtn = h.document.getElementById('fa-modal-reminder-btn');
    assert.ok(reminderBtn, 'Inline reminder card must render #fa-modal-reminder-btn');
    assert.strictEqual(
      h.getRequestPermissionCalls(),
      0,
      'Must not request Notification permission on modal open'
    );

    reminderBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    assert.strictEqual(
      Boolean(h.document.getElementById('fa-settings-modal')),
      false,
      'One-tap inline push activation must not open #fa-settings-modal'
    );
    assert.strictEqual(
      Boolean(h.document.getElementById('fa-modal-reminder-card')),
      false,
      'Inline reminder card must be removed once push reminder is active'
    );
    const activeBadge = h.document.getElementById('fa-modal-reminder-active');
    assert.ok(activeBadge, 'Must switch UI to #fa-modal-reminder-active after one-tap activation');
    assert.ok(
      activeBadge.innerHTML.includes('Push · 09:00'),
      'Active badge must show Push · 09:00'
    );
    assert.ok(
      h.gtagCalls.some(
        (c) =>
          c.eventName === 'reminder_cta_click' &&
          c.params?.entry_source === 'result_modal_reminder_cta'
      ),
      'Must track reminder_cta_click with entry_source result_modal_reminder_cta'
    );
    assert.ok(
      h.gtagCalls.some(
        (c) =>
          c.eventName === 'daily_reminder_push_enabled' &&
          c.params?.entry_source === 'result_modal_reminder_cta'
      ),
      'Must track daily_reminder_push_enabled with entry_source result_modal_reminder_cta'
    );

    // Clicking active badge still opens Settings focused on #fa-toggle-push-reminders
    activeBadge.click();
    assert.strictEqual(
      h.document.activeElement?.id,
      'fa-toggle-push-reminders',
      'Clicking #fa-modal-reminder-active must open Settings and focus #fa-toggle-push-reminders'
    );

    // 2. Permission denied transitions inline card to blocked state with direct .ics and Google Calendar controls
    const hDenied = createClientHarness('/games/top_transfers.html', {
      permission: 'default',
      requestPermissionResult: 'denied',
    });
    const rModal2 = hDenied.document.createElement('div');
    rModal2.id = 'result-modal';
    const card2 = hDenied.document.createElement('div');
    card2.className = 'fa-modal-card';
    rModal2.appendChild(card2);
    hDenied.document.body.appendChild(rModal2);
    new hDenied.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    hDenied.document.getElementById('fa-modal-reminder-btn').click();
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(
      hDenied.document.getElementById('fa-modal-reminder-ics-btn'),
      'Denied state must surface inline #fa-modal-reminder-ics-btn'
    );
    assert.ok(
      hDenied.document.getElementById('fa-modal-reminder-gcal-btn'),
      'Denied state must surface inline #fa-modal-reminder-gcal-btn'
    );

    // 3. iOS non-standalone Safari opens showIOSInstallSheet and exposes inline calendar fallbacks
    const hIos = createClientHarness('/games/top_transfers.html', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    });
    let iosSheetCalled = false;
    hIos.FootyUI.showIOSInstallSheet = () => {
      iosSheetCalled = true;
    };
    const rModal3 = hIos.document.createElement('div');
    rModal3.id = 'result-modal';
    const card3 = hIos.document.createElement('div');
    card3.className = 'fa-modal-card';
    rModal3.appendChild(card3);
    hIos.document.body.appendChild(rModal3);
    new hIos.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    assert.ok(
      hIos.document.getElementById('fa-modal-reminder-ics-btn'),
      'iOS non-standalone inline card must expose .ics action'
    );
    assert.ok(
      hIos.document.getElementById('fa-modal-reminder-gcal-btn'),
      'iOS non-standalone inline card must expose Google Calendar action'
    );
    hIos.document.getElementById('fa-modal-reminder-btn').click();
    assert.strictEqual(
      iosSheetCalled,
      true,
      'Clicking inline reminder CTA on iOS non-standalone must call showIOSInstallSheet'
    );

    // 4. Settings focus fallback when push is unconfigured (invalid VAPID key) focuses #fa-reminder-time-input
    const hUnconfigured = createClientHarness('/games/top_transfers.html', {
      vapidPublicKey: 'not-a-valid-key',
    });
    hUnconfigured.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
    assert.strictEqual(
      hUnconfigured.document.activeElement?.id,
      'fa-reminder-time-input',
      'Must fall back to #fa-reminder-time-input when #fa-toggle-push-reminders is unavailable'
    );
  });

  await test('Stats modal #stats-streak-risk-remind-btn activates push inline on supported browsers without opening Settings', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const yesterdayIso = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const h = createClientHarness('/index.html', { vapidPublicKey: '' });
    h.window.localStorage.setItem(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: 4,
        best: 6,
        lastPlayedDate: yesterdayIso,
        freezes: 1,
        maxFreezes: 2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      })
    );
    h.window.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 4,
        won: 4,
        streak: 4,
        bestStreak: 4,
        lastPlayedDate: yesterdayIso,
        lastPuzzleNum: 99,
        history: {
          99: { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterdayIso },
        },
      })
    );
    assert.notStrictEqual(todayIso, yesterdayIso);

    h.FootyUI.openStatsModal('lobby');
    const statsModal = h.document.getElementById('stats-modal');
    assert.ok(statsModal && !statsModal.classList.contains('hidden'));
    const statsRemindBtn = statsModal.querySelector('#stats-streak-risk-remind-btn');
    assert.ok(statsRemindBtn, 'Expected #stats-streak-risk-remind-btn in stats modal');

    statsRemindBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    assert.strictEqual(
      statsModal.classList.contains('hidden'),
      false,
      'Stats modal must stay open during inline push activation'
    );
    assert.strictEqual(
      Boolean(h.document.getElementById('fa-settings-modal')),
      false,
      'Must not open #fa-settings-modal when push is supported'
    );
    assert.ok(
      String(statsRemindBtn.textContent || '').includes('Push · 09:00'),
      'Stats remind button must show inline confirmation after push activation'
    );
    assert.ok(
      h.gtagCalls.some(
        (c) =>
          c.eventName === 'daily_reminder_push_enabled' &&
          c.params?.entry_source === 'stats_streak_risk_banner'
      ),
      'Must track daily_reminder_push_enabled with entry_source stats_streak_risk_banner'
    );
  });

  await test('Cloudflare Worker memoizes Intl.DateTimeFormat per timezone within a scheduled run', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const timeZones = ['UTC', 'America/New_York'];
    for (let i = 0; i < 20; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/tz-cache-${i}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '14:00',
        time_zone: timeZones[i % timeZones.length],
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-27T14:00:00.000Z',
        consecutive_failures: 0,
        updated_at: `2026-12-26T00:00:${String(i).padStart(2, '0')}.000Z`,
      });
    }

    const OrigDateTimeFormat = Intl.DateTimeFormat;
    let constructorCalls = 0;
    let formatToPartsCalls = 0;
    Intl.DateTimeFormat = function WrappedDateTimeFormat(...args) {
      constructorCalls += 1;
      const instance = new OrigDateTimeFormat(...args);
      const origFormatToParts = instance.formatToParts.bind(instance);
      instance.formatToParts = (d) => {
        formatToPartsCalls += 1;
        return origFormatToParts(d);
      };
      return instance;
    };

    try {
      const stats = await worker.handleScheduled(
        { scheduledTime: Date.parse('2026-12-27T14:05:00Z') },
        env,
        { sendPush: async () => ({ ok: true, status: 201 }) }
      );
      assert.strictEqual(stats.checked, 20);
      assert.strictEqual(stats.sent, 10, '10 UTC rows should be due at 14:05 UTC');
      assert.strictEqual(
        constructorCalls,
        2,
        `Expected 1 Intl.DateTimeFormat per unique timezone (2), got ${constructorCalls}`
      );
      assert.ok(
        formatToPartsCalls <= 20,
        `Expected memoized formatToParts across 20 rows (<= 20 calls including computeNextDueAt), got ${formatToPartsCalls}`
      );
    } finally {
      Intl.DateTimeFormat = OrigDateTimeFormat;
    }
  });

  await test('Cloudflare Worker imports VAPID key once per run and reuses one JWT per push service origin', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const vapidUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'vapid.js')
    ).href;
    const worker = await import(workerUrl);
    const vapidMod = await import(vapidUrl);

    const vapidPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const vapidJwk = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
    const vapidRawPub = new Uint8Array(await crypto.subtle.exportKey('raw', vapidPair.publicKey));
    const vapidPublicKey = vapidMod.base64UrlEncode(vapidRawPub);

    const subPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]);
    const subRawPub = new Uint8Array(await crypto.subtle.exportKey('raw', subPair.publicKey));
    const realP256dh = vapidMod.base64UrlEncode(subRawPub);
    const realAuth = vapidMod.base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: vapidPublicKey,
      VAPID_PRIVATE_KEY: vapidJwk.d,
      PUSH_DB: db,
    };

    const endpoints = [
      'https://fcm.googleapis.com/fcm/send/reuse-1',
      'https://fcm.googleapis.com/fcm/send/reuse-2',
      'https://fcm.googleapis.com/fcm/send/reuse-3',
      'https://fcm.googleapis.com/fcm/send/reuse-4',
      'https://updates.push.services.mozilla.com/wpush/v2/reuse-5',
      'https://updates.push.services.mozilla.com/wpush/v2/reuse-6',
    ];
    for (let i = 0; i < endpoints.length; i++) {
      const hash = await worker.hashPushEndpoint(endpoints[i]);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint: endpoints[i],
        p256dh: realP256dh,
        auth: realAuth,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-27T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: `2026-12-26T00:00:0${i}.000Z`,
      });
    }

    const origImportKey = crypto.subtle.importKey.bind(crypto.subtle);
    const origSign = crypto.subtle.sign.bind(crypto.subtle);
    let ecdsaImports = 0;
    let ecdsaSigns = 0;
    crypto.subtle.importKey = (...args) => {
      if (args[0] === 'jwk' && args[2]?.name === 'ECDSA') ecdsaImports += 1;
      return origImportKey(...args);
    };
    crypto.subtle.sign = (...args) => {
      if (args[0]?.name === 'ECDSA') ecdsaSigns += 1;
      return origSign(...args);
    };

    const seenHeaders = new Map();
    try {
      const stats = await worker.handleScheduled(
        { scheduledTime: Date.parse('2026-12-27T09:05:00Z') },
        env,
        {
          concurrency: 3,
          sendPush: (args) =>
            vapidMod.sendWebPushNotification({
              ...args,
              fetchImpl: async (url, init) => {
                const origin = new URL(url).origin;
                if (!seenHeaders.has(origin)) seenHeaders.set(origin, new Set());
                seenHeaders.get(origin).add(init.headers.Authorization);
                return { ok: true, status: 201 };
              },
            }),
        }
      );

      assert.strictEqual(stats.sent, 6);
      assert.strictEqual(ecdsaImports, 1, 'ECDSA VAPID signing key must be imported once per run');
      assert.strictEqual(
        ecdsaSigns,
        2,
        'ECDSA VAPID JWT must be signed once per unique push service origin (2)'
      );
      assert.strictEqual(
        seenHeaders.get('https://fcm.googleapis.com').size,
        1,
        'All 4 FCM requests must share the exact same signed Authorization header'
      );
      assert.strictEqual(
        seenHeaders.get('https://updates.push.services.mozilla.com').size,
        1,
        'Both Mozilla requests must share the exact same signed Authorization header'
      );
      const [fcmHeader] = seenHeaders.get('https://fcm.googleapis.com');
      const [mozHeader] = seenHeaders.get('https://updates.push.services.mozilla.com');
      assert.notStrictEqual(fcmHeader, mozHeader, 'Different origins must get distinct JWT aud');
    } finally {
      crypto.subtle.importKey = origImportKey;
      crypto.subtle.sign = origSign;
    }
  });

  await test('sendWebPushNotification passes AbortSignal timeout and aborts hanging endpoints without blocking other micro-batches', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const vapidUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'vapid.js')
    ).href;
    const worker = await import(workerUrl);
    const vapidMod = await import(vapidUrl);

    const vapidPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const vapidJwk = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
    const vapidRawPub = new Uint8Array(await crypto.subtle.exportKey('raw', vapidPair.publicKey));
    const vapidPublicKey = vapidMod.base64UrlEncode(vapidRawPub);

    const subPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]);
    const subRawPub = new Uint8Array(await crypto.subtle.exportKey('raw', subPair.publicKey));
    const realP256dh = vapidMod.base64UrlEncode(subRawPub);
    const realAuth = vapidMod.base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: vapidPublicKey,
      VAPID_PRIVATE_KEY: vapidJwk.d,
      PUSH_DB: db,
    };

    const endpoints = [
      'https://fcm.googleapis.com/fcm/send/hang-sub',
      'https://fcm.googleapis.com/fcm/send/fast-sub-1',
      'https://fcm.googleapis.com/fcm/send/fast-sub-2',
      'https://fcm.googleapis.com/fcm/send/fast-sub-3',
    ];
    for (let i = 0; i < endpoints.length; i++) {
      const hash = await worker.hashPushEndpoint(endpoints[i]);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint: endpoints[i],
        p256dh: realP256dh,
        auth: realAuth,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-27T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: `2026-12-26T00:00:0${i}.000Z`,
      });
    }

    const signalsSeen = [];
    const errorLogs = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:05:00Z') },
      env,
      {
        concurrency: 2,
        pushTimeoutMs: 30,
        logger: { error: (msg) => errorLogs.push(String(msg)) },
        sendPush: (args) =>
          vapidMod.sendWebPushNotification({
            ...args,
            fetchImpl: (url, init) => {
              signalsSeen.push(Boolean(init && init.signal));
              if (url.endsWith('/hang-sub')) {
                return new Promise((_resolve, reject) => {
                  init.signal.addEventListener('abort', () => {
                    reject(
                      init.signal.reason ||
                        Object.assign(new Error('Aborted'), { name: 'AbortError' })
                    );
                  });
                });
              }
              return Promise.resolve({ ok: true, status: 201 });
            },
          }),
      }
    );

    assert.strictEqual(signalsSeen.length, 4);
    assert.ok(signalsSeen.every(Boolean), 'Every outbound fetch must receive an AbortSignal');
    assert.strictEqual(stats.failed, 1, 'Hanging endpoint must fail on AbortSignal timeout');
    assert.strictEqual(
      stats.sent,
      3,
      'All non-hanging endpoints across micro-batches must succeed'
    );
    assert.strictEqual(errorLogs.length, 1);
    const parsedErr = JSON.parse(errorLogs[0]);
    assert.strictEqual(parsedErr.event, 'push_dispatch_error');
    assert.strictEqual(parsedErr.error, 'TimeoutError');
    assert.ok(!errorLogs[0].includes('hang-sub'), 'Timeout log must never include raw endpoint');
  });

  await test('Cloudflare Worker checkpoints D1 batch after each micro-batch so mid-run abort preserves earlier tracking', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const hashes = [];
    for (let i = 0; i < 12; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/checkpoint-${String(i).padStart(2, '0')}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      hashes.push(hash);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: `2026-12-27T09:00:${String(i).padStart(2, '0')}.000Z`,
        consecutive_failures: 0,
        updated_at: `2026-12-26T00:00:${String(i).padStart(2, '0')}.000Z`,
      });
    }

    // Verify micro-batch 1 is already persisted in D1 before micro-batch 2 starts
    let persistedBeforeChunk2 = 0;
    let dispatchCount = 0;
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:05:00Z') },
      env,
      {
        concurrency: 5,
        sendPush: async () => {
          dispatchCount += 1;
          if (dispatchCount === 6) {
            for (let j = 0; j < 5; j++) {
              if (db.rows.get(hashes[j]).last_sent_utc_date === '2026-12-27') {
                persistedBeforeChunk2 += 1;
              }
            }
          }
          return { ok: true, status: 201 };
        },
      }
    );

    assert.strictEqual(stats.sent, 12);
    assert.deepStrictEqual(
      db.batchCalls,
      [5, 5, 5, 5, 2, 2],
      'D1 batch must execute pre-claim + post-send once per micro-batch (5, 5, 5, 5, 2, 2)'
    );
    assert.strictEqual(
      persistedBeforeChunk2,
      5,
      'All 5 rows from micro-batch 1 must already have last_sent_utc_date persisted before micro-batch 2 runs'
    );

    // Simulate a D1 batch failure on micro-batch 2 pre-claim: micro-batch 1 and 3 persist cleanly and micro-batch 2 skips sendPush
    for (let i = 0; i < hashes.length; i++) {
      const row = db.rows.get(hashes[i]);
      row.last_sent_date = null;
      row.last_sent_utc_date = null;
      row.next_due_at = `2026-12-28T09:00:${String(i).padStart(2, '0')}.000Z`;
      row.updated_at = `2026-12-26T00:00:${String(i).padStart(2, '0')}.000Z`;
    }
    const checkpointErrors = [];
    let batchInvocation = 0;
    const flakyDb = {
      ...db,
      async batch(statements) {
        batchInvocation += 1;
        // Invocation 1: chunk 1 pre-claim, 2: chunk 1 post-send, 3: chunk 2 pre-claim (fails!)
        if (batchInvocation === 3) {
          const err = new Error('D1 transient write error');
          err.name = 'D1Error';
          throw err;
        }
        return db.batch(statements);
      },
    };
    const flakyStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:05:00Z') },
      { ...env, PUSH_DB: flakyDb },
      {
        concurrency: 5,
        logger: { error: (msg) => checkpointErrors.push(String(msg)) },
        sendPush: async () => ({ ok: true, status: 201 }),
      }
    );
    assert.strictEqual(
      flakyStats.sent,
      7,
      'Chunks 1 (5) and 3 (2) send while failed pre-claim chunk 2 skips sendPush'
    );
    assert.strictEqual(checkpointErrors.length, 1);
    const parsedCheckpointErr = JSON.parse(checkpointErrors[0]);
    assert.strictEqual(parsedCheckpointErr.event, 'push_db_checkpoint_error');
    assert.strictEqual(parsedCheckpointErr.phase, 'pre_claim');
    assert.strictEqual(parsedCheckpointErr.batch_size, 5);
    assert.strictEqual(parsedCheckpointErr.error, 'D1Error');
    // Micro-batch 1 (0..4) and micro-batch 3 (10..11) persisted cleanly despite micro-batch 2 pre-claim D1 error
    for (let j = 0; j < 5; j++) {
      assert.strictEqual(db.rows.get(hashes[j]).last_sent_utc_date, '2026-12-28');
    }
    assert.strictEqual(db.rows.get(hashes[10]).last_sent_utc_date, '2026-12-28');
    assert.strictEqual(db.rows.get(hashes[11]).last_sent_utc_date, '2026-12-28');
  });

  await test('Cloudflare Worker skips future next_due_at rows via D1 index and preserves midnight rollover catch-up', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const seed = async (suffix, overrides = {}) => {
      const endpoint = `https://fcm.googleapis.com/fcm/send/prefilter-${suffix}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-26T00:00:00.000Z',
        ...overrides,
      });
      return hash;
    };

    await seed('already-sent', {
      last_sent_utc_date: '2026-12-28',
      last_sent_date: '2026-12-28',
      next_due_at: '2026-12-29T09:00:00.000Z',
    });
    await seed('already-played', {
      last_played_utc_date: '2026-12-28',
      next_due_at: '2026-12-29T09:00:00.000Z',
    });
    await seed('eligible');

    // Indexed WHERE next_due_at <= ? scans only the 1 eligible due row
    const outsideStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      outsideStats.checked,
      1,
      'D1 indexed next_due_at query must skip already-sent and already-played rows'
    );
    assert.strictEqual(outsideStats.sent, 1);
    assert.ok(
      /\bWHERE next_due_at <= \?/i.test(db.selectQueries[db.selectQueries.length - 1].sql),
      'Scheduled query must use indexed WHERE next_due_at <= ?'
    );

    // Inside midnight rollover edge (00:05 UTC): 23:55 UTC yesterday still fires even if 2026-12-28 was played
    db.rows.clear();
    await seed('midnight-wrap', {
      time: '23:55',
      last_played_utc_date: '2026-12-28',
      next_due_at: '2026-12-27T23:55:00.000Z',
    });
    const rolloverStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T00:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      rolloverStats.sent,
      1,
      'Midnight-wrap reminder for 2026-12-27 must still fire'
    );
  });

  await test('40 failing subscriptions (429, 500, 403, thrown error) back off out of the queue so healthy subscribers still receive reminders', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // Seed 500 future (non-due) rows to confirm indexed query does NOT scan non-due rows
    for (let i = 0; i < 500; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/future-${i}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '18:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T18:00:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    // Seed 40 failing subscriptions with earlier next_due_at than healthy subscribers
    const failureModes = [429, 500, 403, 'throw'];
    for (let i = 0; i < 40; i++) {
      const mode = failureModes[i % failureModes.length];
      const endpoint = `https://fcm.googleapis.com/fcm/send/fail-${mode}-${String(i).padStart(2, '0')}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    // Seed 5 healthy subscriptions due 1 second later
    const healthyEndpoints = [];
    for (let i = 0; i < 5; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/healthy-${i}`;
      healthyEndpoints.push(endpoint);
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T09:00:01.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    const sendPush = async ({ subscription }) => {
      if (subscription.endpoint.includes('fail-429-')) {
        return { ok: false, status: 429, retryAfterSeconds: 1800 };
      }
      if (subscription.endpoint.includes('fail-500-')) {
        return { ok: false, status: 500, retryAfterSeconds: null };
      }
      if (subscription.endpoint.includes('fail-403-')) {
        return { ok: false, status: 403, retryAfterSeconds: null };
      }
      if (subscription.endpoint.includes('fail-throw-')) {
        throw new Error('ECONNRESET');
      }
      return { ok: true, status: 201, retryAfterSeconds: null };
    };

    // Ticks 1 & 2 at 09:01 and 09:02 UTC: process 20 failing rows each (40 total) and move them forward via backoff
    for (const iso of ['2026-12-28T09:01:00Z', '2026-12-28T09:02:00Z']) {
      db.metrics.rowsRead = 0;
      const tick = await worker.handleScheduled({ scheduledTime: Date.parse(iso) }, env, {
        sendPush,
        logger: { error() {} },
      });
      assert.strictEqual(
        tick.checked,
        worker.MAX_DISPATCHES_PER_TICK,
        `Dispatch loop must cap due dispatches at ${worker.MAX_DISPATCHES_PER_TICK} per tick`
      );
      assert.ok(
        db.metrics.rowsRead <= worker.MAX_SCAN_ROWS_PER_TICK,
        `Indexed query must scan at most ${worker.MAX_SCAN_ROWS_PER_TICK} due rows and never scan the 500 future non-due rows (got ${db.metrics.rowsRead})`
      );
      assert.strictEqual(tick.failed, worker.MAX_DISPATCHES_PER_TICK);
      assert.strictEqual(tick.sent, 0);
    }

    // Tick 3 at 09:03 UTC: all 40 failing rows are backed off, so all 5 healthy rows are delivered!
    db.metrics.rowsRead = 0;
    const delivered = [];
    const tick3 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:03:00Z') },
      env,
      {
        logger: { error() {} },
        sendPush: async ({ subscription }) => {
          delivered.push(subscription.endpoint);
          return sendPush({ subscription });
        },
      }
    );
    assert.strictEqual(db.metrics.rowsRead, 5, 'Tick 3 must read only the 5 remaining due rows');
    assert.strictEqual(
      tick3.sent,
      5,
      'All 5 healthy subscribers must be delivered without starvation'
    );
    assert.deepStrictEqual(delivered.sort(), healthyEndpoints.sort());
  });

  await test('sendWebPushNotification parses numeric and HTTP-date Retry-After, and handleScheduled enforces exponential backoff and 5-failure/403 pruning', async () => {
    const vapidUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'vapid.js')
    ).href;
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const vapidMod = await import(vapidUrl);
    const worker = await import(workerUrl);

    // 1. Direct parseRetryAfterSeconds unit checks
    const fixedNow = Date.parse('2026-12-28T09:00:00Z');
    assert.strictEqual(vapidMod.parseRetryAfterSeconds('120', fixedNow), 120);
    assert.strictEqual(vapidMod.parseRetryAfterSeconds('0', fixedNow), 0);
    assert.strictEqual(
      vapidMod.parseRetryAfterSeconds('Mon, 28 Dec 2026 09:10:00 GMT', fixedNow),
      600
    );
    assert.strictEqual(vapidMod.parseRetryAfterSeconds('invalid-date', fixedNow), null);
    assert.strictEqual(vapidMod.parseRetryAfterSeconds(null, fixedNow), null);

    // 2. sendWebPushNotification extracts Retry-After from real fetchImpl responses
    const vapidKeyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', vapidKeyPair.publicKey));
    const privJwk = await crypto.subtle.exportKey('jwk', vapidKeyPair.privateKey);
    const vapidCreds = {
      subject: 'mailto:support@playmaker.best',
      publicKey: vapidMod.base64UrlEncode(pubRaw),
      privateKey: privJwk.d,
    };
    const uaKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]);
    const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyPair.publicKey));
    const testSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/retry-after-check',
      keys: {
        p256dh: vapidMod.base64UrlEncode(uaPubRaw),
        auth: VALID_TEST_AUTH,
      },
    };

    const numRes = await vapidMod.sendWebPushNotification({
      subscription: testSub,
      payload: { title: 'Test' },
      vapid: vapidCreds,
      nowMs: fixedNow,
      fetchImpl: async () =>
        new Response(null, { status: 429, headers: { 'Retry-After': '1800' } }),
    });
    assert.strictEqual(numRes.ok, false);
    assert.strictEqual(numRes.status, 429);
    assert.strictEqual(numRes.retryAfterSeconds, 1800);

    const dateRes = await vapidMod.sendWebPushNotification({
      subscription: testSub,
      payload: { title: 'Test' },
      vapid: vapidCreds,
      nowMs: fixedNow,
      fetchImpl: async () =>
        new Response(null, {
          status: 503,
          headers: { 'Retry-After': 'Mon, 28 Dec 2026 09:45:00 GMT' },
        }),
    });
    assert.strictEqual(dateRes.status, 503);
    assert.strictEqual(dateRes.retryAfterSeconds, 2700);

    // 3. handleScheduled respects Retry-After, applies exponential backoff, and prunes after 5 failures
    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const ep500 = 'https://fcm.googleapis.com/fcm/send/backoff-500';
    const hash500 = await worker.hashPushEndpoint(ep500);
    db.rows.set(hash500, {
      endpoint_hash: hash500,
      endpoint: ep500,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    const ep429 = 'https://fcm.googleapis.com/fcm/send/backoff-429';
    const hash429 = await worker.hashPushEndpoint(ep429);
    db.rows.set(hash429, {
      endpoint_hash: hash429,
      endpoint: ep429,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    const ep403 = 'https://fcm.googleapis.com/fcm/send/perm-403';
    const hash403 = await worker.hashPushEndpoint(ep403);
    db.rows.set(hash403, {
      endpoint_hash: hash403,
      endpoint: ep403,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    // Failure #1 at 09:00 UTC
    await worker.handleScheduled({ scheduledTime: Date.parse('2026-12-28T09:00:00Z') }, env, {
      logger: { error() {} },
      sendPush: async ({ subscription }) => {
        if (subscription.endpoint === ep429) {
          return { ok: false, status: 429, retryAfterSeconds: 2400 };
        }
        if (subscription.endpoint === ep403) {
          return { ok: false, status: 403, retryAfterSeconds: null };
        }
        return { ok: false, status: 500, retryAfterSeconds: null };
      },
    });
    assert.strictEqual(db.rows.get(hash500).consecutive_failures, 1);
    assert.strictEqual(db.rows.get(hash500).next_due_at, '2026-12-28T09:15:00.000Z'); // +15m
    assert.strictEqual(db.rows.get(hash429).consecutive_failures, 1);
    assert.strictEqual(db.rows.get(hash429).next_due_at, '2026-12-28T09:40:00.000Z'); // Retry-After 2400s
    assert.strictEqual(db.rows.get(hash403).consecutive_failures, 1);
    assert.strictEqual(db.rows.get(hash403).next_due_at, '2026-12-28T09:15:00.000Z');

    // Failure #2 at 09:15 UTC: 403 is pruned on repeat permanent client error; 500 backs off +1h to 10:15
    const r2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:15:00Z') },
      env,
      {
        logger: { error() {} },
        sendPush: async ({ subscription }) =>
          subscription.endpoint === ep403
            ? { ok: false, status: 403, retryAfterSeconds: null }
            : { ok: false, status: 500, retryAfterSeconds: null },
      }
    );
    assert.strictEqual(r2.deleted, 1, 'Repeat HTTP 403 must prune the subscription');
    assert.strictEqual(db.rows.has(hash403), false);
    assert.strictEqual(db.rows.get(hash500).consecutive_failures, 2);
    assert.strictEqual(db.rows.get(hash500).next_due_at, '2026-12-28T10:15:00.000Z'); // +1h

    // Failure #3 at 10:15 UTC: 500 backs off +4h to 14:15; 429 succeeds and resets consecutive_failures to 0
    await worker.handleScheduled({ scheduledTime: Date.parse('2026-12-28T10:15:00Z') }, env, {
      logger: { error() {} },
      sendPush: async ({ subscription }) =>
        subscription.endpoint === ep429
          ? { ok: true, status: 201, retryAfterSeconds: null }
          : { ok: false, status: 500, retryAfterSeconds: null },
    });
    assert.strictEqual(db.rows.get(hash429).consecutive_failures, 0);
    const expected429NextDue = new Date(
      Date.parse('2026-12-29T09:00:00.000Z') +
        worker.computeDailyJitterMinutes(hash429, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(db.rows.get(hash429).next_due_at, expected429NextDue);
    assert.strictEqual(db.rows.get(hash500).consecutive_failures, 3);
    assert.strictEqual(db.rows.get(hash500).next_due_at, '2026-12-28T14:15:00.000Z'); // +4h

    // Failure #4 at 14:15 UTC: 500 backs off +12h to 2026-12-29T02:15:00.000Z
    await worker.handleScheduled({ scheduledTime: Date.parse('2026-12-28T14:15:00Z') }, env, {
      logger: { error() {} },
      sendPush: async () => ({ ok: false, status: 500, retryAfterSeconds: null }),
    });
    assert.strictEqual(db.rows.get(hash500).consecutive_failures, 4);
    assert.strictEqual(db.rows.get(hash500).next_due_at, '2026-12-29T02:15:00.000Z'); // +12h

    // Failure #5 at 2026-12-29T09:00:00Z (when 09:00 UTC reminder is due): reaches 5 consecutive failures -> deleted!
    const r5 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-29T09:00:00Z') },
      env,
      {
        logger: { error() {} },
        sendPush: async () => ({ ok: false, status: 500, retryAfterSeconds: null }),
      }
    );
    assert.strictEqual(r5.deleted, 1, '5th consecutive failure must prune subscription');
    assert.strictEqual(db.rows.has(hash500), false);
  });

  await test('POST /api/push/played deduplicates repeat writes via Workers Cache API and write routes enforce Sec-Fetch-Site', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const cacheStore = new Map();
    const mockCache = {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        return cacheStore.get(key) || undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        cacheStore.set(key, res);
      },
    };
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      PUSH_DB: db,
    };

    const endpoint = 'https://fcm.googleapis.com/fcm/send/cache-dedupe-user';
    const nowMs = Date.parse('2026-12-28T08:00:00Z');

    // Sec-Fetch-Site: cross-site and none must be rejected with HTTP 403
    for (const badFetchSite of ['cross-site', 'none']) {
      const rejected = await worker.handleFetch(
        new Request('https://push.playmaker.best/api/push/played', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'Sec-Fetch-Site': badFetchSite,
            'CF-Connecting-IP': '203.0.113.55',
          },
          body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
        }),
        env,
        { now: () => nowMs, cache: mockCache }
      );
      assert.strictEqual(
        rejected.status,
        403,
        `Sec-Fetch-Site: ${badFetchSite} must be rejected with 403`
      );
    }

    // Subscribe with Sec-Fetch-Site: same-site succeeds
    const subRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '203.0.113.55',
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
          locale: 'en',
        }),
      }),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(subRes.status, 200);

    // First /api/push/played hits D1 once and advances next_due_at
    const writesBefore = db.metrics.writes;
    const readsBefore = db.metrics.reads;
    const played1 = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '203.0.113.55',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => nowMs, cache: mockCache }
    );
    assert.strictEqual(played1.status, 200);
    assert.strictEqual(db.metrics.writes, writesBefore + 1);
    assert.strictEqual(db.metrics.reads, readsBefore + 1);

    // Second /api/push/played for same endpoint + utcDate is short-circuited by cache (0 D1 reads/writes)
    const played2 = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-origin',
          'CF-Connecting-IP': '203.0.113.55',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => nowMs + 1000, cache: mockCache }
    );
    assert.strictEqual(played2.status, 200);
    const played2Json = await played2.json();
    assert.strictEqual(played2Json.deduplicated, true);
    assert.strictEqual(
      db.metrics.writes,
      writesBefore + 1,
      'Duplicate /api/push/played must not issue redundant D1 writes'
    );
    assert.strictEqual(
      db.metrics.reads,
      readsBefore + 1,
      'Duplicate /api/push/played must not issue redundant D1 reads'
    );
  });

  await test('computeNextDueAt matches isDueInWindow across DST spring-forward, DST fall-back, and UTC+ rollover edge cases', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    // 1. DST spring-forward: America/New_York 02:30 on 2026-03-08 (02:00 jumps to 03:00 EDT at 07:00 UTC)
    const springDue = worker.computeNextDueAt({
      now: new Date('2026-03-08T05:00:00Z'),
      time: '02:30',
      timeZone: 'America/New_York',
    });
    assert.strictEqual(springDue, '2026-03-08T07:00:00.000Z');
    assert.strictEqual(
      worker.isDueInWindow(
        new Date(Date.parse(springDue) - 60_000),
        '02:30',
        'America/New_York',
        null
      ).due,
      false
    );
    assert.strictEqual(
      worker.isDueInWindow(new Date(springDue), '02:30', 'America/New_York', null).due,
      true
    );

    // 2. DST fall-back: America/New_York 01:30 on 2026-11-01 (01:30 occurs at 05:30 UTC EDT and 06:30 UTC EST)
    const fallDue = worker.computeNextDueAt({
      now: new Date('2026-11-01T04:00:00Z'),
      time: '01:30',
      timeZone: 'America/New_York',
    });
    assert.strictEqual(
      fallDue,
      '2026-11-01T05:30:00.000Z',
      'DST fall-back must resolve to the first (EDT) occurrence'
    );
    assert.strictEqual(
      worker.isDueInWindow(
        new Date(Date.parse(fallDue) - 60_000),
        '01:30',
        'America/New_York',
        null
      ).due,
      false
    );
    assert.strictEqual(
      worker.isDueInWindow(new Date(fallDue), '01:30', 'America/New_York', null).due,
      true
    );
    // After sending on fall-back day, next_due_at advances to 2026-11-02 01:30 EST (06:30 UTC)
    const dayAfterFall = worker.computeNextDueAt({
      now: new Date('2026-11-01T05:35:00Z'),
      time: '01:30',
      timeZone: 'America/New_York',
      lastSentUtcDate: '2026-11-01',
    });
    assert.strictEqual(dayAfterFall, '2026-11-02T06:30:00.000Z');

    // 3. UTC+ early-morning rollover: Asia/Tokyo (UTC+9) 08:00 local = 23:00 UTC prev day -> clamps to 00:00 UTC
    const tokyoDue = worker.computeNextDueAt({
      now: new Date('2026-12-27T22:30:00Z'),
      time: '08:00',
      timeZone: 'Asia/Tokyo',
    });
    assert.strictEqual(tokyoDue, '2026-12-28T00:00:00.000Z');
    assert.strictEqual(
      worker.isDueInWindow(new Date('2026-12-27T23:59:00Z'), '08:00', 'Asia/Tokyo', null).due,
      false
    );
    assert.strictEqual(
      worker.isDueInWindow(new Date(tokyoDue), '08:00', 'Asia/Tokyo', null).due,
      true
    );
  });

  await test('Migration 0003 and worker README define next_due_at index, backfill, and Cloudflare Free-plan WAF rule', async () => {
    const migration0003 = fs.readFileSync(
      path.join(
        REPO_ROOT,
        'workers',
        'push-reminders',
        'migrations',
        '0003_add_next_due_and_backoff.sql'
      ),
      'utf8'
    );
    for (const token of [
      'next_due_at',
      'consecutive_failures',
      'idx_push_subscriptions_next_due',
      'ON push_subscriptions (next_due_at, endpoint_hash)',
      'UPDATE push_subscriptions',
    ]) {
      assert.ok(migration0003.includes(token), `Migration 0003 must include ${token}`);
    }

    const readme = fs.readFileSync(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'README.md'),
      'utf8'
    );
    assert.ok(
      readme.includes('push.playmaker.best') && readme.includes('/api/push/'),
      'Worker README must document WAF rate limiting for push.playmaker.best/api/push/*'
    );
    assert.ok(
      readme.includes('WAF') && readme.includes('Rate Limiting'),
      'Worker README must document Cloudflare Free-plan WAF Rate Limiting configuration'
    );
  });

  await test('Offline daily completion replays POST /api/push/played on online, visibilitychange (visible), and fresh online boot', async () => {
    const pushEndpoint = 'https://fcm.googleapis.com/fcm/send/offline-replay-1';
    const failOfflineFetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    // 1. Complete daily puzzle offline -> initial sync fails and leaves lastSyncedPlayedUtcDate unset;
    //    when connectivity returns and `online` fires, played-today sync replays once.
    let isOffline = true;
    const hOnline = createClientHarness('/games/top_transfers.html', {
      onLine: false,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint,
        timeZone: 'UTC',
      },
      customFetch: async (url, init) => {
        if (isOffline) return failOfflineFetch(url, init);
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true };
          },
        };
      },
    });
    const utcDay = hOnline.FootyUI.todayStr();
    const stOnline = new hOnline.FootyUI.FootyStorage('top_transfers');
    stOnline.recordResult(100, true, 8, 10, false, 'win', { puzzleDate: utcDay });
    await new Promise((r) => setTimeout(r, 25));

    const prefsOffline = JSON.parse(hOnline.window.localStorage.getItem('footy_v2_reminder_prefs'));
    assert.strictEqual(
      prefsOffline.lastSyncedPlayedUtcDate,
      undefined,
      'Offline completion must leave lastSyncedPlayedUtcDate unset when sync fails'
    );
    const callsBeforeReconnect = hOnline.fetchCalls.filter((c) =>
      c.url.endsWith('/api/push/played')
    ).length;
    assert.strictEqual(callsBeforeReconnect, 1, 'Initial offline attempt tries once and fails');

    // Regain connectivity and fire `online`
    isOffline = false;
    hOnline.window.navigator.onLine = true;
    hOnline.window.dispatchEvent({ type: 'online' });
    await new Promise((r) => setTimeout(r, 25));

    const playedAfterReconnect = hOnline.fetchCalls.filter((c) =>
      c.url.endsWith('/api/push/played')
    );
    assert.strictEqual(
      playedAfterReconnect.length,
      2,
      'Firing online after offline completion must replay POST /api/push/played once'
    );
    assert.strictEqual(
      JSON.parse(playedAfterReconnect[1].init.body).utcDate,
      utcDay,
      'Replayed POST /api/push/played must send today UTC date'
    );
    const prefsAfterReconnect = JSON.parse(
      hOnline.window.localStorage.getItem('footy_v2_reminder_prefs')
    );
    assert.strictEqual(
      prefsAfterReconnect.lastSyncedPlayedUtcDate,
      utcDay,
      'Replayed sync must persist lastSyncedPlayedUtcDate'
    );

    // Subsequent `online` and `visibilitychange` events after sync must trigger zero requests
    hOnline.window.dispatchEvent({ type: 'online' });
    hOnline.document.visibilityState = 'visible';
    hOnline.document.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hOnline.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length,
      2,
      'Already-synced UTC date must trigger zero network requests on reconnect or visibilitychange'
    );

    // 2. Returning to foreground online via `visibilitychange` replays sync (and ignores `hidden`)
    let visOffline = true;
    const hVis = createClientHarness('/index.html', {
      useShell: true,
      onLine: false,
      visibilityState: 'hidden',
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint,
        timeZone: 'UTC',
      },
      customFetch: async (url, init) => {
        if (visOffline) return failOfflineFetch(url, init);
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true };
          },
        };
      },
    });
    const stVis = new hVis.FootyUI.FootyStorage('top_transfers');
    stVis.recordResult(100, true, 8, 10, false, 'win', { puzzleDate: utcDay });
    await new Promise((r) => setTimeout(r, 25));
    const visCallsBefore = hVis.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length;

    visOffline = false;
    hVis.window.navigator.onLine = true;
    hVis.document.visibilityState = 'hidden';
    hVis.document.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(
      hVis.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length,
      visCallsBefore,
      'visibilitychange with visibilityState=hidden must not trigger sync'
    );

    hVis.document.visibilityState = 'visible';
    hVis.document.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hVis.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length,
      visCallsBefore + 1,
      'visibilitychange with visibilityState=visible while online must replay POST /api/push/played'
    );
    assert.strictEqual(
      JSON.parse(hVis.window.localStorage.getItem('footy_v2_reminder_prefs'))
        .lastSyncedPlayedUtcDate,
      utcDay
    );

    // 3. Fresh online boot reconciles unsynced daily completion saved earlier offline
    const savedGameKey = 'footy_v2_top_transfers';
    const savedGameState = hVis.window.localStorage.getItem(savedGameKey);
    const hBoot = createClientHarness('/index.html', {
      useShell: true,
      onLine: true,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint,
        timeZone: 'UTC',
      },
      initialStorage: {
        [savedGameKey]: savedGameState,
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    const bootPlayedCalls = hBoot.fetchCalls.filter((c) => c.url.endsWith('/api/push/played'));
    assert.strictEqual(
      bootPlayedCalls.length,
      1,
      'Fresh online boot with completed daily game and unset lastSyncedPlayedUtcDate must POST /api/push/played once'
    );
    assert.strictEqual(
      JSON.parse(hBoot.window.localStorage.getItem('footy_v2_reminder_prefs'))
        .lastSyncedPlayedUtcDate,
      utcDay
    );
  });

  await test('Users without pushEnabled:true never trigger FootyDailyProgress.getSnapshot or syncPushPlayedToday on boot, online, or visibilitychange', async () => {
    let snapshotCalls = 0;
    let syncCalls = 0;
    const h = createClientHarness('/index.html', {
      useShell: true,
      onLine: true,
      initialPrefs: {
        time: '09:00',
        pushEnabled: false,
      },
    });
    const origGetSnapshot = h.FootyUI.FootyDailyProgress.getSnapshot;
    const origSync = h.FootyUI.syncPushPlayedToday;
    h.FootyUI.FootyDailyProgress.getSnapshot = (...args) => {
      snapshotCalls += 1;
      return origGetSnapshot(...args);
    };
    h.FootyUI.syncPushPlayedToday = (...args) => {
      syncCalls += 1;
      return origSync(...args);
    };

    h.window.dispatchEvent({ type: 'online' });
    h.document.visibilityState = 'visible';
    h.document.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((r) => setTimeout(r, 25));

    assert.strictEqual(
      snapshotCalls,
      0,
      'Non-push users must not invoke FootyDailyProgress.getSnapshot on online/visibilitychange'
    );
    assert.strictEqual(
      syncCalls,
      0,
      'Non-push users must not invoke syncPushPlayedToday (avoids loading lazy settings chunk)'
    );
    assert.strictEqual(
      h.fetchCalls.filter((c) => c.url.endsWith('/api/push/played')).length,
      0,
      'Non-push users must trigger zero /api/push/played requests'
    );
  });

  await test('Offline push landing skips location.replace, strips next_unplayed via history.replaceState preserving UTM/hash, and still tracks click analytics across EN/ES/PT', async () => {
    for (const localePath of ['/', '/es/', '/pt/']) {
      const hOffline = createClientHarness(localePath, {
        useShell: true,
        onLine: false,
        search:
          '?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push&next_unplayed=1',
        hash: '#daily',
      });
      assert.strictEqual(
        hOffline.locationReplaceCalls.length,
        0,
        `Offline push landing on ${localePath} must NOT call location.replace`
      );
      assert.strictEqual(
        hOffline.historyReplaceCalls.length,
        1,
        `Offline push landing on ${localePath} must call history.replaceState once`
      );
      assert.strictEqual(
        hOffline.historyReplaceCalls[0],
        `${localePath}?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push#daily`,
        `Offline push landing on ${localePath} must strip next_unplayed while preserving UTM params and hash`
      );
      const clickEvents = hOffline.gtagCalls.filter(
        (c) => c.eventName === 'daily_reminder_push_click'
      );
      assert.strictEqual(
        clickEvents.length,
        1,
        `Offline push landing on ${localePath} must still track daily_reminder_push_click`
      );
    }

    // Online push landing still redirects synchronously to the next unplayed game preserving UTM params
    const hOnline = createClientHarness('/', {
      useShell: true,
      onLine: true,
      search:
        '?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push&next_unplayed=1',
    });
    assert.strictEqual(
      hOnline.locationReplaceCalls.length,
      1,
      'Online push landing must still call location.replace'
    );
    assert.ok(
      hOnline.locationReplaceCalls[0].startsWith('/games/') &&
        hOnline.locationReplaceCalls[0].includes('utm_source=web_push') &&
        hOnline.locationReplaceCalls[0].includes('utm_campaign=daily_reminder') &&
        !hOnline.locationReplaceCalls[0].includes('next_unplayed'),
      `Online redirect must route to next unplayed game with UTM params preserved (got ${hOnline.locationReplaceCalls[0]})`
    );
  });

  await test('POST /api/push/played does not poison cache for unknown endpoints and suppresses after subscribe', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const cacheStore = new Map();
    const mockCache = {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        return cacheStore.get(key) || undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        cacheStore.set(key, res);
      },
    };
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const endpoint = 'https://fcm.googleapis.com/fcm/send/played-before-subscribe';
    const endpointHash = await worker.hashPushEndpoint(endpoint);
    const nowMs = Date.parse('2026-12-28T08:00:00Z');

    // 1. Played before subscribing must NOT populate edge dedupe cache
    const preSubPlayed = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.10',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => nowMs, cache: mockCache }
    );
    assert.strictEqual(preSubPlayed.status, 200);
    assert.strictEqual(
      cacheStore.size,
      0,
      'POST /api/push/played for an unknown endpoint must not write to caches.default'
    );

    // 2. Player later subscribes for 09:00 UTC
    const subRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.10',
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
          locale: 'en',
        }),
      }),
      env,
      { now: () => nowMs + 60_000 }
    );
    assert.strictEqual(subRes.status, 200);

    // 3. Subsequent played call for the same endpoint + UTC date updates D1 and writes cache
    const postSubPlayed = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.10',
        },
        body: JSON.stringify({ endpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => nowMs + 120_000, cache: mockCache }
    );
    assert.strictEqual(postSubPlayed.status, 200);
    const postSubJson = await postSubPlayed.json();
    assert.notStrictEqual(postSubJson.deduplicated, true);
    assert.strictEqual(db.rows.get(endpointHash).last_played_utc_date, '2026-12-28');
    const expectedPostSubNextDue = new Date(
      Date.parse('2026-12-29T09:00:00.000Z') +
        worker.computeDailyJitterMinutes(endpointHash, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(db.rows.get(endpointHash).next_due_at, expectedPostSubNextDue);
    assert.strictEqual(cacheStore.size, 1);

    // 4. Cron at 09:05 UTC does not dispatch today's reminder
    const cronStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(cronStats.sent, 0);
  });

  await test('POST /api/push/subscribe preserves last_played_utc_date and last_sent_utc_date when updating locale or time', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // Case 1: Row already played today -> updating locale and time keeps next_due_at on tomorrow
    const playedEndpoint = 'https://fcm.googleapis.com/fcm/send/update-after-played';
    const playedHash = await worker.hashPushEndpoint(playedEndpoint);
    db.rows.set(playedHash, {
      endpoint_hash: playedHash,
      endpoint: playedEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: '2026-12-28',
      next_due_at: '2026-12-29T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-28T08:00:00.000Z',
    });

    const updatePlayedRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.11',
        },
        body: JSON.stringify({
          endpoint: playedEndpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '10:00',
          timeZone: 'UTC',
          locale: 'es',
        }),
      }),
      env,
      { now: () => Date.parse('2026-12-28T08:30:00Z') }
    );
    assert.strictEqual(updatePlayedRes.status, 200);
    const expectedPlayedTomorrow = new Date(
      Date.parse('2026-12-29T10:00:00.000Z') +
        worker.computeDailyJitterMinutes(playedHash, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(
      db.rows.get(playedHash).next_due_at,
      expectedPlayedTomorrow,
      'Updating schedule on a row with last_played_utc_date=today must schedule tomorrow (with daily jitter)'
    );
    assert.strictEqual(db.rows.get(playedHash).locale, 'es');

    // Case 2: Row already sent today -> updating locale and time keeps next_due_at on tomorrow
    const sentEndpoint = 'https://fcm.googleapis.com/fcm/send/update-after-sent';
    const sentHash = await worker.hashPushEndpoint(sentEndpoint);
    db.rows.set(sentHash, {
      endpoint_hash: sentHash,
      endpoint: sentEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: '2026-12-28',
      last_sent_utc_date: '2026-12-28',
      last_played_utc_date: null,
      next_due_at: '2026-12-29T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-28T09:05:00.000Z',
    });

    const updateSentRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.11',
        },
        body: JSON.stringify({
          endpoint: sentEndpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '11:00',
          timeZone: 'UTC',
          locale: 'pt',
        }),
      }),
      env,
      { now: () => Date.parse('2026-12-28T10:00:00Z') }
    );
    assert.strictEqual(updateSentRes.status, 200);
    const expectedSentTomorrow = new Date(
      Date.parse('2026-12-29T11:00:00.000Z') +
        worker.computeDailyJitterMinutes(sentHash, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(
      db.rows.get(sentHash).next_due_at,
      expectedSentTomorrow,
      'Updating schedule on a row with last_sent_utc_date=today must schedule tomorrow (with daily jitter)'
    );

    // Cron checks later today must not re-dispatch either row
    const cronStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T11:05:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(cronStats.checked, 0);
    assert.strictEqual(cronStats.sent, 0);
  });

  await test('handleScheduled DST spring-forward and fall-back transitions never write next_due_at <= now or loop writes', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // Direct strictFuture contract check: returns strictly > now even inside catch-up window
    const strictSpring = worker.computeNextDueAt({
      now: new Date('2026-03-08T08:15:00Z'),
      time: '02:30',
      timeZone: 'America/New_York',
      strictFuture: true,
    });
    assert.ok(
      strictSpring > '2026-03-08T08:15:00.000Z',
      `strictFuture computeNextDueAt must be > now (got ${strictSpring})`
    );
    assert.strictEqual(strictSpring, '2026-03-09T06:30:00.000Z');

    // 1. Spring-forward: America/New_York 02:30 on 2026-03-08 (due at 07:00 UTC, window to 08:30 UTC)
    // At 08:15 UTC (04:15 EDT), unified UTC-instant isDueInWindow dispatches once and advances to next day
    const springEndpoint = 'https://fcm.googleapis.com/fcm/send/dst-spring-ny';
    const springHash = await worker.hashPushEndpoint(springEndpoint);
    db.rows.set(springHash, {
      endpoint_hash: springHash,
      endpoint: springEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '02:30',
      time_zone: 'America/New_York',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-03-08T07:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-03-07T00:00:00.000Z',
    });

    const springTick1 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T08:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(springTick1.sent, 1, 'Spring-forward row at 08:15 UTC must dispatch once');
    assert.ok(
      db.rows.get(springHash).next_due_at > '2026-03-08T08:15:00.000Z',
      'Spring-forward next_due_at must be strictly greater than now'
    );
    const writesAfterSpring1 = db.metrics.writes;
    const springTick2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T08:30:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(springTick2.checked, 0);
    assert.strictEqual(
      db.metrics.writes,
      writesAfterSpring1,
      'Consecutive spring-forward cron tick must perform zero repeated D1 writes'
    );

    // Spring-forward !shouldDispatch normalization branch (stale next_due_at when already sent)
    db.rows.get(springHash).next_due_at = '2026-03-08T07:00:00.000Z';
    const springNormTick1 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-03-08T08:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(springNormTick1.sent, 0);
    assert.ok(
      db.rows.get(springHash).next_due_at > '2026-03-08T08:15:00.000Z',
      'Normalized spring-forward next_due_at must be strictly > now'
    );
    const writesAfterSpringNorm = db.metrics.writes;
    await worker.handleScheduled({ scheduledTime: Date.parse('2026-03-08T08:30:00Z') }, env, {
      sendPush: async () => ({ ok: true, status: 201 }),
    });
    assert.strictEqual(db.metrics.writes, writesAfterSpringNorm);

    // 2. Fall-back: America/New_York 01:30 on 2026-11-01 (first occurrence 05:30 UTC, window to 07:00 UTC)
    // At 06:15 UTC (01:15 EST after clocks fall back), unified isDueInWindow dispatches once and advances strictly past now
    db.rows.clear();
    const fallEndpoint = 'https://fcm.googleapis.com/fcm/send/dst-fall-ny';
    const fallHash = await worker.hashPushEndpoint(fallEndpoint);
    db.rows.set(fallHash, {
      endpoint_hash: fallHash,
      endpoint: fallEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '01:30',
      time_zone: 'America/New_York',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-11-01T05:30:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-10-31T00:00:00.000Z',
    });

    const fallTick1 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-11-01T06:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(fallTick1.sent, 1, 'Fall-back row at 06:15 UTC must dispatch once');
    const expectedFallTomorrow = new Date(
      Date.parse('2026-11-02T06:30:00.000Z') +
        worker.computeDailyJitterMinutes(fallHash, '2026-11-02') * 60_000
    ).toISOString();
    assert.strictEqual(db.rows.get(fallHash).next_due_at, expectedFallTomorrow);
    assert.ok(
      db.rows.get(fallHash).next_due_at > '2026-11-01T06:15:00.000Z',
      'Fall-back next_due_at must be strictly greater than now'
    );
    const writesAfterFall1 = db.metrics.writes;
    const fallTick2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-11-01T06:30:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(fallTick2.checked, 0);
    assert.strictEqual(
      db.metrics.writes,
      writesAfterFall1,
      'Consecutive fall-back cron tick must perform zero repeated D1 writes'
    );

    // Fall-back !shouldDispatch normalization branch (stale next_due_at when already sent)
    db.rows.get(fallHash).next_due_at = '2026-11-01T05:30:00.000Z';
    const fallNormTick1 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-11-01T06:15:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(fallNormTick1.sent, 0);
    assert.ok(
      db.rows.get(fallHash).next_due_at > '2026-11-01T06:15:00.000Z',
      'Normalized fall-back next_due_at must be strictly > now'
    );
    const writesAfterFallNorm = db.metrics.writes;
    await worker.handleScheduled({ scheduledTime: Date.parse('2026-11-01T06:30:00Z') }, env, {
      sendPush: async () => ({ ok: true, status: 201 }),
    });
    assert.strictEqual(db.metrics.writes, writesAfterFallNorm);
  });

  await test('handleFetch returns CORS-safe HTTP 503 JSON and logs non-PII metadata on D1 errors', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const failingDb = {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                throw new Error('D1_ERROR: transient outage');
              },
              async run() {
                throw new Error('D1_ERROR: transient outage');
              },
            };
          },
        };
      },
    };
    const cacheStore = new Map();
    const mockCache = {
      async match() {
        return undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        cacheStore.set(key, res);
      },
    };
    const loggedErrors = [];
    const mockLogger = {
      error(msg) {
        loggedErrors.push(msg);
      },
    };
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      PUSH_DB: failingDb,
    };

    const endpoint = 'https://fcm.googleapis.com/fcm/send/d1-error-endpoint';
    const routes = [
      {
        path: '/api/push/subscribe',
        body: {
          endpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          time: '09:00',
          timeZone: 'UTC',
          locale: 'en',
        },
      },
      {
        path: '/api/push/unsubscribe',
        body: { endpoint },
      },
      {
        path: '/api/push/played',
        body: { endpoint, utcDate: '2026-12-28' },
      },
    ];

    for (const route of routes) {
      const res = await worker.handleFetch(
        new Request(`https://push.playmaker.best${route.path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'Sec-Fetch-Site': 'same-site',
            'CF-Connecting-IP': '198.51.100.12',
          },
          body: JSON.stringify(route.body),
        }),
        env,
        { now: () => Date.parse('2026-12-28T08:00:00Z'), cache: mockCache, logger: mockLogger }
      );
      assert.strictEqual(res.status, 503, `${route.path} must return HTTP 503 on D1 rejection`);
      assert.strictEqual(
        res.headers.get('Access-Control-Allow-Origin'),
        'https://playmaker.best',
        `${route.path} 503 response must include Access-Control-Allow-Origin`
      );
      assert.strictEqual(
        res.headers.get('Vary'),
        'Origin',
        `${route.path} 503 response must include Vary: Origin`
      );
      const json = await res.json();
      assert.deepStrictEqual(json, { ok: false, error: 'db_error' });
    }

    assert.strictEqual(
      cacheStore.size,
      0,
      'Failed D1 /api/push/played must not write to played cache'
    );
    assert.strictEqual(loggedErrors.length, 3);
    for (let i = 0; i < routes.length; i += 1) {
      const parsed = JSON.parse(loggedErrors[i]);
      assert.strictEqual(parsed.event, 'push_db_error');
      assert.strictEqual(parsed.route, routes[i].path);
      assert.strictEqual(parsed.error, 'Error');
      assert.ok(
        !loggedErrors[i].includes(endpoint) && !loggedErrors[i].includes(VALID_TEST_P256DH),
        'Error logs must not leak push endpoint or subscription keys'
      );
    }
  });

  await test('sw.js pushsubscriptionchange resolves VAPID key, resubscribes when missing or outdated, calls POST /api/push/rotate, and notifies same-origin window clients', async () => {
    const activeKeyBytes = new Uint8Array(Buffer.from(VALID_TEST_VAPID_PUBLIC_KEY, 'base64url'));
    const outdatedKeyBytes = new Uint8Array(Buffer.from(makeValidP256dh(99), 'base64url'));
    const oldEndpoint = 'https://fcm.googleapis.com/fcm/send/sw-old-endpoint';
    const freshEndpoint = 'https://fcm.googleapis.com/fcm/send/sw-fresh-endpoint';
    const reusedEndpoint = 'https://fcm.googleapis.com/fcm/send/sw-reused-endpoint';

    const runSwRotation = async ({ eventNewSub, rotateOk = true }) => {
      const listeners = {};
      const fetchCalls = [];
      const subscribeCalls = [];
      const clientMessages = [];
      let staleUnsubscribeCount = 0;

      const sameOriginClient = {
        url: 'https://playmaker.best/games/who-are-ya.html',
        postMessage(msg) {
          clientMessages.push({ client: 'same-origin', msg });
        },
      };
      const crossOriginClient = {
        url: 'https://evil.example/phish',
        postMessage(msg) {
          clientMessages.push({ client: 'cross-origin', msg });
        },
      };

      const sandbox = {
        self: {
          location: { origin: 'https://playmaker.best' },
          registration: {
            pushManager: {
              async subscribe(subOpts) {
                subscribeCalls.push(subOpts);
                return {
                  endpoint: freshEndpoint,
                  options: { applicationServerKey: subOpts.applicationServerKey.buffer },
                  toJSON() {
                    return {
                      endpoint: freshEndpoint,
                      keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
                    };
                  },
                };
              },
            },
          },
          clients: {
            claim: async () => {},
            async matchAll() {
              return [sameOriginClient, crossOriginClient];
            },
          },
          skipWaiting: async () => {},
          addEventListener(type, fn) {
            listeners[type] = fn;
          },
        },
        caches: {
          open: async () => ({ match: async () => undefined, put: async () => {} }),
          match: async () => undefined,
          keys: async () => [],
          delete: async () => true,
        },
        fetch: async (url, init) => {
          fetchCalls.push({ url: String(url), init });
          if (String(url).endsWith('/api/push/config')) {
            return {
              ok: true,
              status: 200,
              async json() {
                return { ok: true, vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY };
              },
            };
          }
          if (String(url).endsWith('/api/push/rotate')) {
            return {
              ok: rotateOk,
              status: rotateOk ? 200 : 404,
              async json() {
                return rotateOk
                  ? { ok: true, rotated: true }
                  : { ok: false, error: 'subscription_not_found' };
              },
            };
          }
          return { ok: false, status: 404 };
        },
        Response: function MockResponse(body, init) {
          return { body, status: init?.status || 200 };
        },
        URL,
        Set,
        Uint8Array,
        ArrayBuffer,
        atob: (str) => Buffer.from(str, 'base64').toString('binary'),
        console: { warn() {}, error() {}, log() {} },
      };
      vm.runInNewContext(SW_CODE, sandbox, { filename: 'sw.js' });
      assert.strictEqual(
        typeof listeners.pushsubscriptionchange,
        'function',
        'sw.js must register a pushsubscriptionchange listener'
      );

      let waitPromise = Promise.resolve();
      const wrappedNewSub = eventNewSub
        ? {
            ...eventNewSub,
            async unsubscribe() {
              staleUnsubscribeCount += 1;
              return true;
            },
          }
        : null;

      listeners.pushsubscriptionchange({
        oldSubscription: { endpoint: oldEndpoint },
        newSubscription: wrappedNewSub,
        waitUntil(p) {
          waitPromise = Promise.resolve(p);
        },
      });
      await waitPromise;
      return { fetchCalls, subscribeCalls, clientMessages, staleUnsubscribeCount };
    };

    // Case 1: event.newSubscription is missing -> subscribes with active VAPID key, rotates, notifies same-origin only
    const missingRes = await runSwRotation({ eventNewSub: null });
    assert.strictEqual(missingRes.subscribeCalls.length, 1);
    assert.deepStrictEqual(
      Array.from(missingRes.subscribeCalls[0].applicationServerKey),
      Array.from(activeKeyBytes)
    );
    const rotateCall1 = missingRes.fetchCalls.find((c) => c.url.endsWith('/api/push/rotate'));
    assert.ok(rotateCall1, 'Must POST to /api/push/rotate');
    assert.deepStrictEqual(JSON.parse(rotateCall1.init.body), {
      oldEndpoint,
      endpoint: freshEndpoint,
      keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
    });
    assert.strictEqual(missingRes.clientMessages.length, 1);
    assert.strictEqual(missingRes.clientMessages[0].client, 'same-origin');
    assert.deepStrictEqual(
      { ...missingRes.clientMessages[0].msg },
      {
        type: 'PUSH_SUBSCRIPTION_ROTATED',
        endpoint: freshEndpoint,
        oldEndpoint,
      }
    );

    // Case 2: event.newSubscription has outdated VAPID key -> unsubscribes stale sub, creates new sub with active key
    const outdatedRes = await runSwRotation({
      eventNewSub: {
        endpoint: reusedEndpoint,
        options: { applicationServerKey: outdatedKeyBytes.buffer },
        toJSON() {
          return {
            endpoint: reusedEndpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          };
        },
      },
    });
    assert.strictEqual(outdatedRes.staleUnsubscribeCount, 1);
    assert.strictEqual(outdatedRes.subscribeCalls.length, 1);
    const rotateCall2 = outdatedRes.fetchCalls.find((c) => c.url.endsWith('/api/push/rotate'));
    assert.strictEqual(JSON.parse(rotateCall2.init.body).endpoint, freshEndpoint);

    // Case 3: event.newSubscription already matches active VAPID key -> reuses without calling subscribe
    const matchingRes = await runSwRotation({
      eventNewSub: {
        endpoint: reusedEndpoint,
        options: { applicationServerKey: activeKeyBytes.buffer },
        toJSON() {
          return {
            endpoint: reusedEndpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
          };
        },
      },
    });
    assert.strictEqual(matchingRes.subscribeCalls.length, 0);
    assert.strictEqual(matchingRes.staleUnsubscribeCount, 0);
    const rotateCall3 = matchingRes.fetchCalls.find((c) => c.url.endsWith('/api/push/rotate'));
    assert.strictEqual(JSON.parse(rotateCall3.init.body).endpoint, reusedEndpoint);
    assert.strictEqual(matchingRes.clientMessages[0].msg.endpoint, reusedEndpoint);

    // Case 4: Client reminders.js handlePushSubscriptionRotated updates footy_v2_reminder_prefs
    const h = createClientHarness('/', {
      initialPrefs: {
        time: '09:30',
        pushEnabled: true,
        pushEndpoint: oldEndpoint,
        timeZone: 'UTC',
      },
    });
    const rotResult = h.remindersApi.handlePushSubscriptionRotated({
      type: 'PUSH_SUBSCRIPTION_ROTATED',
      endpoint: freshEndpoint,
      oldEndpoint,
    });
    assert.strictEqual(rotResult.ok, true);
    const storedAfterRotate = JSON.parse(h.window.localStorage.getItem('footy_v2_reminder_prefs'));
    assert.strictEqual(storedAfterRotate.pushEndpoint, freshEndpoint);
    assert.strictEqual(storedAfterRotate.time, '09:30');
    assert.strictEqual(storedAfterRotate.pushEnabled, true);
  });

  await test('Worker POST /api/push/rotate atomically migrates schedule and history, resets failures, deletes old row, and enforces security guards', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      PUSH_DB: db,
    };

    const oldEndpoint = 'https://fcm.googleapis.com/fcm/send/rotate-old-1';
    const newEndpoint = 'https://fcm.googleapis.com/fcm/send/rotate-new-1';
    const oldHash = await worker.hashPushEndpoint(oldEndpoint);
    const newHash = await worker.hashPushEndpoint(newEndpoint);
    const newP256dh = makeValidP256dh(55);
    const newAuth = makeValidAuth(66);

    db.rows.set(oldHash, {
      endpoint_hash: oldHash,
      endpoint: oldEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '08:15',
      time_zone: 'America/New_York',
      locale: 'es',
      last_sent_date: '2026-12-27',
      last_sent_utc_date: '2026-12-27',
      last_played_utc_date: '2026-12-28',
      next_due_at: '2026-12-29T13:15:00.000Z',
      consecutive_failures: 3,
      updated_at: '2026-12-27T13:15:00.000Z',
    });

    const nowMs = Date.parse('2026-12-28T15:00:00Z');
    const makeRotateReq = (body, headers = {}) =>
      new Request('https://push.playmaker.best/api/push/rotate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.40',
          ...headers,
        },
        body: JSON.stringify(body),
      });

    // 1. Rejects disallowed origin
    const badOriginRes = await worker.handleFetch(
      makeRotateReq(
        { oldEndpoint, endpoint: newEndpoint, keys: { p256dh: newP256dh, auth: newAuth } },
        { Origin: 'https://evil.example' }
      ),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(badOriginRes.status, 403);

    // 2. Rejects cross-site Sec-Fetch-Site
    const badFetchSiteRes = await worker.handleFetch(
      makeRotateReq(
        { oldEndpoint, endpoint: newEndpoint, keys: { p256dh: newP256dh, auth: newAuth } },
        { 'Sec-Fetch-Site': 'cross-site' }
      ),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(badFetchSiteRes.status, 403);

    // 3. Rejects invalid endpoints and keys
    const badOldRes = await worker.handleFetch(
      makeRotateReq({
        oldEndpoint: 'https://evil.example/push/1',
        endpoint: newEndpoint,
        keys: { p256dh: newP256dh, auth: newAuth },
      }),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(badOldRes.status, 400);

    const badNewRes = await worker.handleFetch(
      makeRotateReq({
        oldEndpoint,
        endpoint: 'https://evil.example/push/2',
        keys: { p256dh: newP256dh, auth: newAuth },
      }),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(badNewRes.status, 400);

    // 4. Returns 404 when old endpoint row does not exist
    const missingRes = await worker.handleFetch(
      makeRotateReq({
        oldEndpoint: 'https://fcm.googleapis.com/fcm/send/does-not-exist',
        endpoint: newEndpoint,
        keys: { p256dh: newP256dh, auth: newAuth },
      }),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(missingRes.status, 404);

    // 5. Valid rotation atomically copies schedule & history via batch, resets failures to 0, deletes old row
    const okRes = await worker.handleFetch(
      makeRotateReq({
        oldEndpoint,
        endpoint: newEndpoint,
        keys: { p256dh: newP256dh, auth: newAuth },
      }),
      env,
      { now: () => nowMs }
    );
    assert.strictEqual(okRes.status, 200);
    assert.deepStrictEqual(await okRes.json(), { ok: true, rotated: true });
    assert.strictEqual(db.batchCalls.length, 1, 'Rotation must use atomic D1 batch');
    assert.strictEqual(db.batchCalls[0], 2, 'Batch must contain upsert and delete');
    assert.strictEqual(db.rows.has(oldHash), false, 'Old endpoint_hash row must be deleted');
    const migrated = db.rows.get(newHash);
    assert.ok(migrated, 'New endpoint_hash row must exist');
    assert.strictEqual(migrated.endpoint, newEndpoint);
    assert.strictEqual(migrated.p256dh, newP256dh);
    assert.strictEqual(migrated.auth, newAuth);
    assert.strictEqual(migrated.time, '08:15');
    assert.strictEqual(migrated.time_zone, 'America/New_York');
    assert.strictEqual(migrated.locale, 'es');
    assert.strictEqual(migrated.last_sent_date, '2026-12-27');
    assert.strictEqual(migrated.last_sent_utc_date, '2026-12-27');
    assert.strictEqual(migrated.last_played_utc_date, '2026-12-28');
    assert.strictEqual(migrated.next_due_at, '2026-12-29T13:15:00.000Z');
    assert.strictEqual(migrated.consecutive_failures, 0);
    assert.strictEqual(migrated.updated_at, '2026-12-28T15:00:00.000Z');

    // 6. Same-endpoint key rotation updates keys without deleting the row
    const rotatedP256dh2 = makeValidP256dh(77);
    const sameEndpointRes = await worker.handleFetch(
      makeRotateReq({
        oldEndpoint: newEndpoint,
        endpoint: newEndpoint,
        keys: { p256dh: rotatedP256dh2, auth: newAuth },
      }),
      env,
      { now: () => nowMs + 1000 }
    );
    assert.strictEqual(sameEndpointRes.status, 200);
    assert.strictEqual(db.rows.has(newHash), true, 'Same-endpoint rotation must not delete row');
    assert.strictEqual(db.rows.get(newHash).p256dh, rotatedP256dh2);
  });

  await test('Client enablePushReminders and updatePushReminderSchedule replace browser subscriptions on applicationServerKey mismatch', async () => {
    const staleKeyBytes = new Uint8Array(Buffer.from(makeValidP256dh(88), 'base64url'));
    const activeKey = VALID_TEST_VAPID_PUBLIC_KEY;
    const activeKeyBytes = new Uint8Array(Buffer.from(activeKey, 'base64url'));

    // 1. enablePushReminders unsubscribes stale subscription and subscribes with active VAPID key
    let staleUnsubscribed1 = 0;
    let subscribeCalls1 = 0;
    let currentSub1 = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/stale-enable-sub',
      options: { applicationServerKey: staleKeyBytes.buffer },
      toJSON() {
        return {
          endpoint: 'https://fcm.googleapis.com/fcm/send/stale-enable-sub',
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        };
      },
      async unsubscribe() {
        staleUnsubscribed1 += 1;
        currentSub1 = null;
        return true;
      },
    };
    const h1 = createClientHarness('/', {
      permission: 'granted',
      vapidPublicKey: activeKey,
    });
    h1.window.navigator.serviceWorker.getRegistration = async () => ({
      pushManager: {
        async getSubscription() {
          return currentSub1;
        },
        async subscribe(subOpts) {
          subscribeCalls1 += 1;
          assert.deepStrictEqual(
            Array.from(subOpts.applicationServerKey),
            Array.from(activeKeyBytes)
          );
          currentSub1 = {
            endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-enable-sub',
            options: { applicationServerKey: subOpts.applicationServerKey.buffer },
            toJSON() {
              return {
                endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-enable-sub',
                keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
              };
            },
            async unsubscribe() {
              currentSub1 = null;
              return true;
            },
          };
          return currentSub1;
        },
      },
    });

    const enableRes = await h1.remindersApi.enablePushReminders({
      time: '09:00',
      vapidPublicKey: activeKey,
    });
    assert.strictEqual(enableRes.ok, true);
    assert.strictEqual(staleUnsubscribed1, 1, 'Must unsubscribe mismatched subscription on enable');
    assert.strictEqual(subscribeCalls1, 1, 'Must subscribe with active VAPID key on enable');
    assert.strictEqual(enableRes.endpoint, 'https://fcm.googleapis.com/fcm/send/fresh-enable-sub');

    // 2. updatePushReminderSchedule unsubscribes stale subscription and subscribes with active VAPID key
    let staleUnsubscribed2 = 0;
    let subscribeCalls2 = 0;
    let currentSub2 = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/stale-update-sub',
      options: { applicationServerKey: staleKeyBytes.buffer },
      toJSON() {
        return {
          endpoint: 'https://fcm.googleapis.com/fcm/send/stale-update-sub',
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        };
      },
      async unsubscribe() {
        staleUnsubscribed2 += 1;
        currentSub2 = null;
        return true;
      },
    };
    const h2 = createClientHarness('/', {
      permission: 'granted',
      vapidPublicKey: activeKey,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/stale-update-sub',
        timeZone: 'UTC',
      },
    });
    h2.window.navigator.serviceWorker.getRegistration = async () => ({
      pushManager: {
        async getSubscription() {
          return currentSub2;
        },
        async subscribe(subOpts) {
          subscribeCalls2 += 1;
          assert.deepStrictEqual(
            Array.from(subOpts.applicationServerKey),
            Array.from(activeKeyBytes)
          );
          currentSub2 = {
            endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-update-sub',
            options: { applicationServerKey: subOpts.applicationServerKey.buffer },
            toJSON() {
              return {
                endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-update-sub',
                keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
              };
            },
            async unsubscribe() {
              currentSub2 = null;
              return true;
            },
          };
          return currentSub2;
        },
      },
    });

    const updateRes = await h2.remindersApi.updatePushReminderSchedule({
      time: '11:30',
      vapidPublicKey: activeKey,
    });
    assert.strictEqual(updateRes.ok, true);
    assert.strictEqual(
      staleUnsubscribed2,
      1,
      'Must unsubscribe mismatched subscription on schedule update'
    );
    assert.strictEqual(
      subscribeCalls2,
      1,
      'Must subscribe with active VAPID key on schedule update'
    );
    assert.strictEqual(
      updateRes.prefs.pushEndpoint,
      'https://fcm.googleapis.com/fcm/send/fresh-update-sub'
    );

    // 3. Existing subscription without exposed options.applicationServerKey is NOT unsubscribed on schedule update
    let unexposedUnsubscribed = 0;
    let unexposedSubscribeCalls = 0;
    const unexposedSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/unexposed-key-sub',
      toJSON() {
        return {
          endpoint: 'https://fcm.googleapis.com/fcm/send/unexposed-key-sub',
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        };
      },
      async unsubscribe() {
        unexposedUnsubscribed += 1;
        return true;
      },
    };
    const h3 = createClientHarness('/', {
      permission: 'granted',
      vapidPublicKey: activeKey,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: 'https://fcm.googleapis.com/fcm/send/unexposed-key-sub',
        timeZone: 'UTC',
      },
    });
    h3.window.navigator.serviceWorker.getRegistration = async () => ({
      pushManager: {
        async getSubscription() {
          return unexposedSub;
        },
        async subscribe() {
          unexposedSubscribeCalls += 1;
          return unexposedSub;
        },
      },
    });
    const unexposedUpdateRes = await h3.remindersApi.updatePushReminderSchedule({
      time: '12:45',
      vapidPublicKey: activeKey,
    });
    assert.strictEqual(unexposedUpdateRes.ok, true);
    assert.strictEqual(
      unexposedUnsubscribed,
      0,
      'Must not unsubscribe existing subscription when options.applicationServerKey is not exposed'
    );
    assert.strictEqual(
      unexposedSubscribeCalls,
      0,
      'Must reuse existing subscription when options.applicationServerKey is not exposed'
    );
  });

  await test('POST /api/push/played returns found:false without caching on missing row, and syncPushPlayedToday recovers once or disables on denied permission', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const cacheStore = new Map();
    const mockCache = {
      async match(req) {
        return cacheStore.get(typeof req === 'string' ? req : req.url) || undefined;
      },
      async put(req, res) {
        cacheStore.set(typeof req === 'string' ? req : req.url, res);
      },
    };
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      PUSH_DB: db,
    };

    const purgedEndpoint = 'https://fcm.googleapis.com/fcm/send/purged-played-row';
    const recoveredEndpoint = 'https://fcm.googleapis.com/fcm/send/recovered-played-row';
    const nowMs = Date.parse('2026-12-28T10:00:00Z');

    // 1. Worker returns HTTP 200 { ok: true, utcDate, found: false } and skips playedCache
    const missingPlayedRes = await worker.handleFetch(
      new Request('https://push.playmaker.best/api/push/played', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://playmaker.best',
          'Sec-Fetch-Site': 'same-site',
          'CF-Connecting-IP': '198.51.100.51',
        },
        body: JSON.stringify({ endpoint: purgedEndpoint, utcDate: '2026-12-28' }),
      }),
      env,
      { now: () => nowMs, cache: mockCache }
    );
    assert.strictEqual(missingPlayedRes.status, 200);
    assert.deepStrictEqual(await missingPlayedRes.json(), {
      ok: true,
      utcDate: '2026-12-28',
      found: false,
    });
    assert.strictEqual(cacheStore.size, 0, 'Missing D1 row must not write playedCache');

    // 2. Client syncPushPlayedToday detects found:false, silently re-subscribes with active VAPID key, and retries played once
    const staleKeyBytes = new Uint8Array(Buffer.from(makeValidP256dh(91), 'base64url'));
    let currentSub = {
      endpoint: purgedEndpoint,
      options: { applicationServerKey: staleKeyBytes.buffer },
      toJSON() {
        return {
          endpoint: purgedEndpoint,
          keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
        };
      },
      async unsubscribe() {
        currentSub = null;
        return true;
      },
    };
    const hRecover = createClientHarness('/', {
      permission: 'granted',
      initialPrefs: {
        time: '08:45',
        pushEnabled: true,
        pushEndpoint: purgedEndpoint,
        timeZone: 'Europe/London',
      },
    });
    hRecover.window.navigator.serviceWorker.getRegistration = async () => ({
      pushManager: {
        async getSubscription() {
          return currentSub;
        },
        async subscribe(subOpts) {
          currentSub = {
            endpoint: recoveredEndpoint,
            options: { applicationServerKey: subOpts.applicationServerKey.buffer },
            toJSON() {
              return {
                endpoint: recoveredEndpoint,
                keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
              };
            },
            async unsubscribe() {
              currentSub = null;
              return true;
            },
          };
          return currentSub;
        },
      },
    });

    const workerFetch = async (url, init = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set('Origin', 'https://playmaker.best');
      headers.set('Sec-Fetch-Site', 'same-site');
      headers.set('CF-Connecting-IP', '198.51.100.52');
      return worker.handleFetch(
        new Request(url, { method: init.method || 'GET', headers, body: init.body }),
        env,
        { now: () => nowMs, cache: mockCache }
      );
    };

    const recoveryResult = await hRecover.FootyUI.syncPushPlayedToday('2026-12-28', {
      fetchImpl: workerFetch,
    });
    assert.strictEqual(recoveryResult.ok, true);
    assert.strictEqual(recoveryResult.recovered, true);

    const recoveredHash = await worker.hashPushEndpoint(recoveredEndpoint);
    assert.ok(db.rows.has(recoveredHash), 'Recovered subscription must be persisted in D1');
    assert.strictEqual(db.rows.get(recoveredHash).time, '08:45');
    assert.strictEqual(db.rows.get(recoveredHash).time_zone, 'Europe/London');
    assert.strictEqual(db.rows.get(recoveredHash).last_played_utc_date, '2026-12-28');
    assert.strictEqual(cacheStore.size, 1, 'Successful retry after recovery should populate cache');

    const storedAfterRecover = JSON.parse(
      hRecover.window.localStorage.getItem('footy_v2_reminder_prefs')
    );
    assert.strictEqual(storedAfterRecover.pushEndpoint, recoveredEndpoint);
    assert.strictEqual(storedAfterRecover.lastSyncedPlayedUtcDate, '2026-12-28');

    // 3. Per-session recovery attempt flag prevents retry loops when worker subscribe fails
    let subscribeAttempts = 0;
    const hLoopGuard = createClientHarness('/', {
      permission: 'granted',
      vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY,
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: purgedEndpoint,
        timeZone: 'UTC',
      },
    });
    const failingRecoveryFetch = async (url) => {
      if (String(url).endsWith('/api/push/played')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, utcDate: '2026-12-28', found: false };
          },
        };
      }
      if (String(url).endsWith('/api/push/subscribe')) {
        subscribeAttempts += 1;
        return {
          ok: false,
          status: 503,
          async json() {
            return { ok: false };
          },
        };
      }
      return { ok: false, status: 404 };
    };
    const fail1 = await hLoopGuard.FootyUI.syncPushPlayedToday('2026-12-28', {
      fetchImpl: failingRecoveryFetch,
      vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY,
    });
    assert.strictEqual(fail1.ok, false);
    assert.strictEqual(subscribeAttempts, 1);
    const prefsAfterFail1 = JSON.parse(
      hLoopGuard.window.localStorage.getItem('footy_v2_reminder_prefs')
    );
    assert.strictEqual(
      prefsAfterFail1.lastSyncedPlayedUtcDate,
      undefined,
      'Must not set lastSyncedPlayedUtcDate when found:false recovery fails'
    );

    const fail2 = await hLoopGuard.FootyUI.syncPushPlayedToday('2026-12-28', {
      fetchImpl: failingRecoveryFetch,
      vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY,
    });
    assert.strictEqual(fail2.ok, false);
    assert.strictEqual(fail2.reason, 'subscription_missing');
    assert.strictEqual(
      subscribeAttempts,
      1,
      'Per-session recovery guard must prevent second subscribe attempt'
    );

    // 4. Denied notification permission disables pushEnabled in localStorage and stops future syncs
    const hDenied = createClientHarness('/', {
      permission: 'denied',
      initialPrefs: {
        time: '09:00',
        pushEnabled: true,
        pushEndpoint: purgedEndpoint,
        timeZone: 'UTC',
      },
    });
    let deniedFetchCount = 0;
    const deniedFetch = async () => {
      deniedFetchCount += 1;
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, utcDate: '2026-12-28', found: false };
        },
      };
    };
    const deniedRes1 = await hDenied.FootyUI.syncPushPlayedToday('2026-12-28', {
      fetchImpl: deniedFetch,
    });
    assert.strictEqual(deniedRes1.ok, false);
    assert.strictEqual(deniedRes1.reason, 'permission_denied');
    const prefsAfterDenied = JSON.parse(
      hDenied.window.localStorage.getItem('footy_v2_reminder_prefs')
    );
    assert.strictEqual(prefsAfterDenied.pushEnabled, undefined);
    assert.strictEqual(prefsAfterDenied.pushEndpoint, undefined);

    const deniedRes2 = await hDenied.FootyUI.syncPushPlayedToday('2026-12-28', {
      fetchImpl: deniedFetch,
    });
    assert.strictEqual(deniedRes2.ok, false);
    assert.strictEqual(deniedRes2.reason, 'not_enabled');
    assert.strictEqual(deniedFetchCount, 1, 'Must stop sending played syncs after disabling push');
  });

  await test('200 clustered 09:00 UTC subscribers drain within 90-min window at 3-min ticks (<= 20/tick) with daily-rotated jitter', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const hashes = [];
    const jitterBucketsDay1 = new Set();
    let rotatedAcrossDays = 0;

    for (let i = 0; i < 200; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/clustered-${String(i).padStart(3, '0')}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      hashes.push(hash);

      const jitterDay1 = worker.computeDailyJitterMinutes(hash, '2026-12-27');
      const jitterDay2 = worker.computeDailyJitterMinutes(hash, '2026-12-28');
      assert.ok(jitterDay1 >= 0 && jitterDay1 <= 14, `Jitter must be 0..14, got ${jitterDay1}`);
      assert.ok(jitterDay2 >= 0 && jitterDay2 <= 14, `Jitter must be 0..14, got ${jitterDay2}`);
      jitterBucketsDay1.add(jitterDay1);
      if (jitterDay1 !== jitterDay2) rotatedAcrossDays += 1;

      const nextDue = worker.computeNextDueAt({
        now: new Date('2026-12-27T08:00:00Z'),
        time: '09:00',
        timeZone: 'UTC',
        endpointHash: hash,
      });
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: nextDue,
        consecutive_failures: 0,
        updated_at: '2026-12-27T08:00:00.000Z',
      });
    }

    assert.ok(
      jitterBucketsDay1.size >= 10,
      `Expected clustered subscribers to spread across 0..14 minute jitter buckets, got ${jitterBucketsDay1.size}`
    );
    assert.ok(
      rotatedAcrossDays >= 150,
      `Expected daily jitter rotation across consecutive UTC days, only ${rotatedAcrossDays}/200 changed`
    );

    const deliveryCounts = new Map();
    const startMs = Date.parse('2026-12-27T09:00:00Z');
    // 31 ticks at 3-minute intervals from 09:00 to 10:30 UTC (90-minute catch-up window)
    for (let minute = 0; minute <= 90; minute += 3) {
      let tickDispatches = 0;
      const stats = await worker.handleScheduled(
        { scheduledTime: startMs + minute * 60_000 },
        env,
        {
          sendPush: async ({ subscription }) => {
            tickDispatches += 1;
            deliveryCounts.set(
              subscription.endpoint,
              (deliveryCounts.get(subscription.endpoint) || 0) + 1
            );
            return { ok: true, status: 201 };
          },
        }
      );
      assert.ok(
        tickDispatches <= worker.MAX_DISPATCHES_PER_TICK,
        `Tick +${minute}m exceeded ${worker.MAX_DISPATCHES_PER_TICK} dispatches: ${tickDispatches}`
      );
      assert.strictEqual(
        stats.missed,
        0,
        `No subscriber should miss the 90-min window at +${minute}m`
      );
    }

    assert.strictEqual(
      deliveryCounts.size,
      200,
      'All 200 clustered subscribers must receive their reminder within the 90-minute window'
    );
    for (const [ep, count] of deliveryCounts.entries()) {
      assert.strictEqual(
        count,
        1,
        `Subscriber ${ep} must receive exactly 1 reminder, got ${count}`
      );
    }
  });

  await test('50 invalid or already-played rows ahead of 20 due rows still dispatch all 20 due rows in the same tick', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // 25 invalid rows at 08:55:00Z
    for (let i = 0; i < 25; i++) {
      const hash = `0000invalid${String(i).padStart(4, '0')}`;
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint: 'https://evil.example/not-allowed',
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-27T08:55:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-26T00:00:00.000Z',
      });
    }

    // 25 already-played rows with stale next_due_at at 08:56:00Z
    for (let i = 0; i < 25; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/played-ahead-${String(i).padStart(2, '0')}`;
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: '2026-12-27',
        next_due_at: '2026-12-27T08:56:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T08:00:00.000Z',
      });
    }

    // 20 valid due rows at 09:00:00Z
    const expectedDueEndpoints = [];
    for (let i = 0; i < 20; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/due-behind-${String(i).padStart(2, '0')}`;
      expectedDueEndpoints.push(endpoint);
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-27T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-26T00:00:00.000Z',
      });
    }

    const delivered = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:03:00Z') },
      env,
      {
        sendPush: async ({ subscription }) => {
          delivered.push(subscription.endpoint);
          return { ok: true, status: 201 };
        },
      }
    );

    assert.strictEqual(stats.deleted, 25, 'All 25 invalid rows must be deleted');
    assert.strictEqual(stats.suppressed, 25, 'All 25 already-played rows must be suppressed');
    assert.strictEqual(
      stats.sent,
      20,
      'All 20 due rows behind invalid/played rows must dispatch in the same tick'
    );
    assert.deepStrictEqual(delivered.sort(), expectedDueEndpoints.sort());
  });

  await test('Asia/Tokyo 23:00 retry at 15:45Z (after local midnight) dispatches and resets consecutive_failures, and missed catch-up window logs structured warning', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // 1. Asia/Tokyo 23:00 on 2026-12-27 is 14:00Z; backoff due at 15:45Z (00:45 2026-12-28 local)
    const tokyoEndpoint = 'https://fcm.googleapis.com/fcm/send/tokyo-retry-2300';
    const tokyoHash = await worker.hashPushEndpoint(tokyoEndpoint);
    db.rows.set(tokyoHash, {
      endpoint_hash: tokyoHash,
      endpoint: tokyoEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '23:00',
      time_zone: 'Asia/Tokyo',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-27T15:45:00.000Z',
      consecutive_failures: 1,
      updated_at: '2026-12-27T14:45:00.000Z',
    });

    // 2. Expired row that missed the 90-min catch-up window (09:00 UTC checked at 15:45Z) with stale consecutive_failures = 0
    const missedEndpoint = 'https://fcm.googleapis.com/fcm/send/missed-window-0900';
    const missedHash = await worker.hashPushEndpoint(missedEndpoint);
    db.rows.set(missedHash, {
      endpoint_hash: missedHash,
      endpoint: missedEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-27T09:05:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-26T09:00:00.000Z',
    });

    // 3. Expired retry row from yesterday whose today's due time hasn't passed yet (UTC 20:00 checked at 15:45Z)
    const expiredRetryEndpoint = 'https://fcm.googleapis.com/fcm/send/expired-retry-2000';
    const expiredRetryHash = await worker.hashPushEndpoint(expiredRetryEndpoint);
    db.rows.set(expiredRetryHash, {
      endpoint_hash: expiredRetryHash,
      endpoint: expiredRetryEndpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '20:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-27T02:00:00.000Z',
      consecutive_failures: 3,
      updated_at: '2026-12-26T22:00:00.000Z',
    });

    const warnings = [];
    const sentEndpoints = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T15:45:00Z') },
      env,
      {
        logger: {
          error() {},
          warn: (msg) => warnings.push(String(msg)),
        },
        sendPush: async ({ subscription }) => {
          sentEndpoints.push(subscription.endpoint);
          return { ok: true, status: 201 };
        },
      }
    );

    assert.deepStrictEqual(sentEndpoints, [tokyoEndpoint]);
    assert.strictEqual(stats.sent, 1);
    assert.strictEqual(db.rows.get(tokyoHash).consecutive_failures, 0);
    assert.strictEqual(db.rows.get(tokyoHash).last_sent_utc_date, '2026-12-27');
    assert.strictEqual(db.rows.get(tokyoHash).last_sent_date, '2026-12-27');

    // Expired retry row must have consecutive_failures reset to 0 and normalized to future
    assert.strictEqual(db.rows.get(expiredRetryHash).consecutive_failures, 0);
    assert.ok(db.rows.get(expiredRetryHash).next_due_at > '2026-12-27T15:45:00.000Z');

    // Missed catch-up window must emit structured warning without PII
    assert.strictEqual(stats.missed, 1);
    assert.strictEqual(warnings.length, 1);
    const parsedWarn = JSON.parse(warnings[0]);
    assert.strictEqual(parsedWarn.event, 'push_catchup_window_missed');
    assert.strictEqual(parsedWarn.endpoint_hash, missedHash);
    assert.strictEqual(parsedWarn.utc_date, '2026-12-27');
    assert.strictEqual(parsedWarn.window_minutes, worker.CATCHUP_WINDOW_MINUTES);
    assert.ok(!warnings[0].includes(missedEndpoint), 'Warning log must not leak endpoint URL');
  });

  await test('Pre-claim D1 error aborts sendPush cleanly, and post-send D1 error produces zero duplicate pushes on next tick', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const endpoint = 'https://fcm.googleapis.com/fcm/send/preclaim-guard-sub';
    const hash = await worker.hashPushEndpoint(endpoint);
    db.rows.set(hash, {
      endpoint_hash: hash,
      endpoint,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-27T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-26T00:00:00.000Z',
    });

    // 1. Pre-claim D1 error: zero pushes sent on that tick, row stays due for next tick
    const preClaimErrors = [];
    let preClaimSendCalls = 0;
    const failPreClaimDb = {
      ...db,
      async batch() {
        const err = new Error('D1 pre-claim unavailable');
        err.name = 'D1Error';
        throw err;
      },
    };
    const preClaimStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:00:00Z') },
      { ...env, PUSH_DB: failPreClaimDb },
      {
        logger: { error: (msg) => preClaimErrors.push(String(msg)) },
        sendPush: async () => {
          preClaimSendCalls += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(preClaimSendCalls, 0, 'Pre-claim D1 error must send zero pushes');
    assert.strictEqual(preClaimStats.dispatched, 0);
    assert.strictEqual(preClaimStats.sent, 0);
    assert.strictEqual(preClaimErrors.length, 1);
    assert.strictEqual(JSON.parse(preClaimErrors[0]).phase, 'pre_claim');
    assert.strictEqual(db.rows.get(hash).next_due_at, '2026-12-27T09:00:00.000Z');

    // 2. Post-send D1 error (even when batch retry AND per-statement fallback fail):
    //    push delivers once on tick 1, and tick 2 (+3m) sends ZERO duplicate pushes
    const postSendErrors = [];
    let postSendBatchCalls = 0;
    let totalPushesSent = 0;
    const failPostSendDb = {
      ...db,
      prepare(sql) {
        const prepared = db.prepare(sql);
        const isPostSendUpdate = /SET last_sent_date = \?/i.test(sql);
        return {
          bind(...params) {
            const bound = prepared.bind(...params);
            if (!isPostSendUpdate) return bound;
            return {
              ...bound,
              async run() {
                const err = new Error('D1 post-send statement failed');
                err.name = 'D1Error';
                throw err;
              },
            };
          },
        };
      },
      async batch(statements) {
        postSendBatchCalls += 1;
        // Call 1 is pre-claim (succeeds); calls 2 & 3 are post-send initial + retry (fail)
        if (postSendBatchCalls >= 2) {
          const err = new Error('D1 post-send batch failed');
          err.name = 'D1Error';
          throw err;
        }
        return db.batch(statements);
      },
    };

    const tick1Stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:03:00Z') },
      { ...env, PUSH_DB: failPostSendDb },
      {
        logger: { error: (msg) => postSendErrors.push(String(msg)) },
        sendPush: async () => {
          totalPushesSent += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(tick1Stats.sent, 1);
    assert.strictEqual(totalPushesSent, 1);
    assert.strictEqual(
      postSendBatchCalls,
      3,
      'Post-send must attempt batch + 1 retry before fallback'
    );
    assert.strictEqual(postSendErrors.length, 1);
    assert.strictEqual(JSON.parse(postSendErrors[0]).phase, 'post_send');
    assert.ok(
      db.rows.get(hash).next_due_at > '2026-12-27T09:03:00.000Z',
      'Pre-claim must have already advanced next_due_at to tomorrow'
    );

    // Next cron tick 3 minutes later on healthy DB must send ZERO duplicate pushes
    const tick2Stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:06:00Z') },
      env,
      {
        sendPush: async () => {
          totalPushesSent += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(tick2Stats.checked, 0);
    assert.strictEqual(tick2Stats.sent, 0);
    assert.strictEqual(
      totalPushesSent,
      1,
      'Must never send duplicate pushes on next tick after post-send D1 error'
    );

    // 3. Transient post-send batch failure recovers via per-statement fallback when batch fails twice
    const epFallback = 'https://fcm.googleapis.com/fcm/send/postsend-fallback-sub';
    const hashFallback = await worker.hashPushEndpoint(epFallback);
    db.rows.set(hashFallback, {
      endpoint_hash: hashFallback,
      endpoint: epFallback,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-27T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-26T00:00:00.000Z',
    });
    let fallbackBatchCalls = 0;
    const fallbackErrors = [];
    const fallbackDb = {
      ...db,
      async batch(statements) {
        fallbackBatchCalls += 1;
        // Call 1 = pre-claim succeeds; Calls 2 & 3 = post-send batch + retry fail -> falls back to stmt.run()
        if (fallbackBatchCalls >= 2) {
          throw new Error('Batch endpoint flaky');
        }
        return db.batch(statements);
      },
    };
    const fallbackStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:09:00Z') },
      { ...env, PUSH_DB: fallbackDb },
      {
        logger: { error: (msg) => fallbackErrors.push(String(msg)) },
        sendPush: async () => ({ ok: true, status: 201 }),
      }
    );
    assert.strictEqual(fallbackStats.sent, 1);
    assert.strictEqual(fallbackBatchCalls, 3);
    assert.strictEqual(
      fallbackErrors.length,
      0,
      'Per-statement fallback recovery must leave zero errors'
    );
    assert.strictEqual(
      db.rows.get(hashFallback).last_sent_utc_date,
      '2026-12-27',
      'Per-statement fallback must persist last_sent_utc_date'
    );
  });

  await test('Client enablePushReminders sends lastPlayedUtcDate after playing today and records lastSyncedPlayedUtcDate', async () => {
    const todayUtc = new Date().toISOString().slice(0, 10);

    // 1. Player already finished a daily puzzle today -> sends lastPlayedUtcDate and records lastSyncedPlayedUtcDate
    const hPlayed = createClientHarness('/index.html', {
      permission: 'granted',
      dailyProgressSnapshot: { completed: 2, total: 12, allCompleted: false },
    });
    const resPlayed = await hPlayed.remindersApi.enablePushReminders({
      time: '09:00',
      timeZone: 'UTC',
      lang: 'en',
    });
    assert.strictEqual(resPlayed.ok, true);
    const subCallPlayed = hPlayed.fetchCalls.find((c) =>
      String(c.url).endsWith('/api/push/subscribe')
    );
    assert.ok(subCallPlayed, 'Must POST to /api/push/subscribe');
    const bodyPlayed = JSON.parse(subCallPlayed.init.body);
    assert.strictEqual(
      bodyPlayed.lastPlayedUtcDate,
      todayUtc,
      'Post-game opt-in must include today UTC date as lastPlayedUtcDate'
    );
    assert.strictEqual(
      resPlayed.prefs.lastSyncedPlayedUtcDate,
      todayUtc,
      'Post-game opt-in must persist lastSyncedPlayedUtcDate in reminder prefs'
    );

    // Subsequent syncPushPlayedToday for today must skip duplicate network call
    const beforePlayedCalls = hPlayed.fetchCalls.filter((c) =>
      String(c.url).endsWith('/api/push/played')
    ).length;
    const dupSync = await hPlayed.remindersApi.syncPushPlayedToday(todayUtc);
    assert.strictEqual(dupSync.ok, true);
    assert.strictEqual(dupSync.skipped, true);
    assert.strictEqual(
      hPlayed.fetchCalls.filter((c) => String(c.url).endsWith('/api/push/played')).length,
      beforePlayedCalls,
      'syncPushPlayedToday must skip duplicate /api/push/played call when synced on subscribe'
    );

    // 2. Explicit opts.lastPlayedUtcDate overrides progress snapshot
    const hExplicit = createClientHarness('/index.html', {
      permission: 'granted',
      dailyProgressSnapshot: { completed: 0, total: 12, allCompleted: false },
    });
    const resExplicit = await hExplicit.remindersApi.enablePushReminders({
      time: '09:00',
      timeZone: 'UTC',
      lang: 'en',
      lastPlayedUtcDate: '2026-12-28',
    });
    assert.strictEqual(resExplicit.ok, true);
    const bodyExplicit = JSON.parse(
      hExplicit.fetchCalls.find((c) => String(c.url).endsWith('/api/push/subscribe')).init.body
    );
    assert.strictEqual(bodyExplicit.lastPlayedUtcDate, '2026-12-28');
    assert.strictEqual(resExplicit.prefs.lastSyncedPlayedUtcDate, '2026-12-28');

    // 3. Player who has not played today omits lastPlayedUtcDate and leaves lastSyncedPlayedUtcDate unset
    const hFresh = createClientHarness('/index.html', {
      permission: 'granted',
      dailyProgressSnapshot: { completed: 0, total: 12, allCompleted: false },
    });
    const resFresh = await hFresh.remindersApi.enablePushReminders({
      time: '09:00',
      timeZone: 'UTC',
      lang: 'en',
    });
    assert.strictEqual(resFresh.ok, true);
    const bodyFresh = JSON.parse(
      hFresh.fetchCalls.find((c) => String(c.url).endsWith('/api/push/subscribe')).init.body
    );
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(bodyFresh, 'lastPlayedUtcDate'),
      false,
      'Pre-game opt-in must omit lastPlayedUtcDate'
    );
    assert.strictEqual(resFresh.prefs.lastSyncedPlayedUtcDate, undefined);
  });

  await test('Worker POST /api/push/subscribe enforces strictFuture on initial subscribe, persists lastPlayedUtcDate, rejects invalid dates, and keeps newer play dates', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const postSubscribe = (payload, nowIso) =>
      worker.handleFetch(
        new Request('https://push.playmaker.best/api/push/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'Sec-Fetch-Site': 'same-site',
            'CF-Connecting-IP': '198.51.100.77',
          },
          body: JSON.stringify({
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time: '09:00',
            timeZone: 'UTC',
            locale: 'en',
            ...payload,
          }),
        }),
        env,
        { now: () => Date.parse(nowIso) }
      );

    // 1. Initial subscribe inside 90-min catch-up window (09:30 UTC for 09:00 UTC) must NOT fire immediately
    const epCatchup = 'https://fcm.googleapis.com/fcm/send/strict-future-catchup';
    const hashCatchup = await worker.hashPushEndpoint(epCatchup);
    const resCatchup = await postSubscribe({ endpoint: epCatchup }, '2026-12-28T09:30:00Z');
    assert.strictEqual(resCatchup.status, 200);
    const expectedTomorrowCatchup = new Date(
      Date.parse('2026-12-29T09:00:00.000Z') +
        worker.computeDailyJitterMinutes(hashCatchup, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(
      db.rows.get(hashCatchup).next_due_at,
      expectedTomorrowCatchup,
      'Initial subscribe inside 90-min catch-up window must schedule tomorrow (strictFuture: true)'
    );
    assert.strictEqual(db.rows.get(hashCatchup).last_played_utc_date, null);
    const immediateCron = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:33:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      immediateCron.sent,
      0,
      'Next cron tick after catch-up-window opt-in must not send an immediate push'
    );

    // 2. Initial subscribe before reminder time WITH lastPlayedUtcDate=today skips today and persists last_played_utc_date
    const epPostGame = 'https://fcm.googleapis.com/fcm/send/post-game-opt-in';
    const hashPostGame = await worker.hashPushEndpoint(epPostGame);
    const resPostGame = await postSubscribe(
      { endpoint: epPostGame, lastPlayedUtcDate: '2026-12-28' },
      '2026-12-28T08:00:00Z'
    );
    assert.strictEqual(resPostGame.status, 200);
    assert.strictEqual(db.rows.get(hashPostGame).last_played_utc_date, '2026-12-28');
    const expectedTomorrowPostGame = new Date(
      Date.parse('2026-12-29T09:00:00.000Z') +
        worker.computeDailyJitterMinutes(hashPostGame, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(
      db.rows.get(hashPostGame).next_due_at,
      expectedTomorrowPostGame,
      'Initial subscribe with lastPlayedUtcDate=today must skip same-day reminder'
    );

    // 3. Re-subscribing with omitted or older lastPlayedUtcDate preserves existing newer last_played_utc_date
    const resOlder = await postSubscribe(
      { endpoint: epPostGame, time: '10:00', lastPlayedUtcDate: '2026-12-27' },
      '2026-12-28T08:15:00Z'
    );
    assert.strictEqual(resOlder.status, 200);
    assert.strictEqual(
      db.rows.get(hashPostGame).last_played_utc_date,
      '2026-12-28',
      'Older client lastPlayedUtcDate must not overwrite newer existing last_played_utc_date'
    );
    const expectedTomorrow10 = new Date(
      Date.parse('2026-12-29T10:00:00.000Z') +
        worker.computeDailyJitterMinutes(hashPostGame, '2026-12-29') * 60_000
    ).toISOString();
    assert.strictEqual(db.rows.get(hashPostGame).next_due_at, expectedTomorrow10);

    const resOmitted = await postSubscribe(
      { endpoint: epPostGame, time: '11:00' },
      '2026-12-28T08:20:00Z'
    );
    assert.strictEqual(resOmitted.status, 200);
    assert.strictEqual(
      db.rows.get(hashPostGame).last_played_utc_date,
      '2026-12-28',
      'Omitting lastPlayedUtcDate on schedule update must preserve existing last_played_utc_date'
    );

    // 4. Malformed non-empty lastPlayedUtcDate is rejected with HTTP 400 invalid_utc_date
    for (const badDate of ['2026-02-30', '2026/12/28', 'not-a-date', 20261228]) {
      const badRes = await postSubscribe(
        { endpoint: epPostGame, lastPlayedUtcDate: badDate },
        '2026-12-28T08:25:00Z'
      );
      assert.strictEqual(badRes.status, 400, `Expected HTTP 400 for bad date ${badDate}`);
      const badJson = await badRes.json();
      assert.strictEqual(badJson.error, 'invalid_utc_date');
    }

    // Empty string / null lastPlayedUtcDate is treated as omitted (HTTP 200)
    const emptyRes = await postSubscribe(
      { endpoint: epPostGame, lastPlayedUtcDate: '   ' },
      '2026-12-28T08:26:00Z'
    );
    assert.strictEqual(emptyRes.status, 200);
    assert.strictEqual(db.rows.get(hashPostGame).last_played_utc_date, '2026-12-28');
  });

  await test('Overlapping cron ticks send each due push at most once via CAS meta.changes filtering and stay compatible with legacy mocks', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const endpoints = [];
    for (let i = 0; i < 4; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/overlap-tick-${i}`;
      endpoints.push(endpoint);
      const hash = await worker.hashPushEndpoint(endpoint);
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: `2026-12-28T09:00:0${i}.000Z`,
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    // Coordinate two overlapping cron ticks so both finish their initial SELECT before either runs pre_claim
    let selectBarrierCount = 0;
    let releaseBarrier;
    const barrierPromise = new Promise((resolve) => {
      releaseBarrier = resolve;
    });
    const overlappingDb = {
      ...db,
      prepare(sql) {
        const prepared = db.prepare(sql);
        const isSelect = /^SELECT /i.test(sql.trim());
        return {
          bind(...params) {
            const bound = prepared.bind(...params);
            if (!isSelect) return bound;
            return {
              ...bound,
              async all() {
                const res = await bound.all();
                selectBarrierCount += 1;
                if (selectBarrierCount === 2) {
                  releaseBarrier();
                } else {
                  await barrierPromise;
                }
                return res;
              },
            };
          },
        };
      },
    };

    const delivered = [];
    const sendPush = async ({ subscription }) => {
      delivered.push(subscription.endpoint);
      return { ok: true, status: 201 };
    };

    const [tickA, tickB] = await Promise.all([
      worker.handleScheduled(
        { scheduledTime: Date.parse('2026-12-28T09:03:00Z') },
        { ...env, PUSH_DB: overlappingDb },
        { sendPush }
      ),
      worker.handleScheduled(
        { scheduledTime: Date.parse('2026-12-28T09:03:05Z') },
        { ...env, PUSH_DB: overlappingDb },
        { sendPush }
      ),
    ]);

    assert.strictEqual(
      delivered.length,
      4,
      'Overlapping cron ticks must send each due subscription exactly once'
    );
    assert.deepStrictEqual([...delivered].sort(), [...endpoints].sort());
    assert.strictEqual(tickA.dispatched + tickB.dispatched, 4);
    assert.strictEqual(tickA.sent + tickB.sent, 4);
    assert.strictEqual(
      Math.min(tickA.dispatched, tickB.dispatched),
      0,
      'Losing overlapping tick must skip sendPush when meta.changes === 0'
    );

    // Legacy D1 mock omitting meta on batch results still dispatches as claimed
    const epLegacy = 'https://fcm.googleapis.com/fcm/send/legacy-no-meta';
    const hashLegacy = await worker.hashPushEndpoint(epLegacy);
    db.rows.set(hashLegacy, {
      endpoint_hash: hashLegacy,
      endpoint: epLegacy,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });
    const legacyDb = {
      ...db,
      async batch(statements) {
        const res = await db.batch(statements);
        return res.map((r) => ({ success: r.success }));
      },
    };
    const legacyStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:06:00Z') },
      { ...env, PUSH_DB: legacyDb },
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(
      legacyStats.sent,
      1,
      'Legacy D1 mock omitting meta must remain compatible with pre_claim filtering'
    );
  });

  await test('Concurrent /api/push/subscribe schedule edits survive pre_claim, pre_dispatch, and post_send via CAS guards', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const postSubscribe = (endpoint, time, nowIso) =>
      worker.handleFetch(
        new Request('https://push.playmaker.best/api/push/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'Sec-Fetch-Site': 'same-site',
            'CF-Connecting-IP': '198.51.100.88',
          },
          body: JSON.stringify({
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time,
            timeZone: 'UTC',
            locale: 'en',
          }),
        }),
        env,
        { now: () => Date.parse(nowIso) }
      );

    // 1. User edits schedule between scan and pre_claim -> pre_claim CAS skips row & preserves new schedule
    const epPreClaimRace = 'https://fcm.googleapis.com/fcm/send/cas-preclaim-race';
    const hashPreClaimRace = await worker.hashPushEndpoint(epPreClaimRace);
    db.rows.set(hashPreClaimRace, {
      endpoint_hash: hashPreClaimRace,
      endpoint: epPreClaimRace,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    let raceTriggered = false;
    const preClaimRaceDb = {
      ...db,
      async batch(statements) {
        if (
          !raceTriggered &&
          statements.some((s) => /SET next_due_at = \?, updated_at = \?/i.test(s._sql))
        ) {
          raceTriggered = true;
          const res = await postSubscribe(epPreClaimRace, '18:00', '2026-12-28T09:02:59Z');
          assert.strictEqual(res.status, 200);
        }
        return db.batch(statements);
      },
    };

    let preClaimRaceSends = 0;
    const preClaimRaceStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:03:00Z') },
      { ...env, PUSH_DB: preClaimRaceDb },
      {
        sendPush: async () => {
          preClaimRaceSends += 1;
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(
      preClaimRaceSends,
      0,
      'Concurrent subscribe edit must prevent stale pre_claim send'
    );
    assert.strictEqual(preClaimRaceStats.dispatched, 0);
    const updatedRow1 = db.rows.get(hashPreClaimRace);
    assert.strictEqual(updatedRow1.time, '18:00');
    assert.strictEqual(updatedRow1.updated_at, '2026-12-28T09:02:59.000Z');
    assert.ok(
      updatedRow1.next_due_at.startsWith('2026-12-28T18:'),
      'Concurrent 18:00 schedule must not be overwritten with stale tomorrow 09:00 claimedNextDue'
    );

    // 2. User edits schedule while sendPush is in flight -> post_send CAS preserves new schedule
    const epPostSendRace = 'https://fcm.googleapis.com/fcm/send/cas-postsend-race';
    const hashPostSendRace = await worker.hashPushEndpoint(epPostSendRace);
    db.rows.set(hashPostSendRace, {
      endpoint_hash: hashPostSendRace,
      endpoint: epPostSendRace,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    const postSendRaceStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:06:00Z') },
      env,
      {
        sendPush: async () => {
          const res = await postSubscribe(epPostSendRace, '19:30', '2026-12-28T09:06:01Z');
          assert.strictEqual(res.status, 200);
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(postSendRaceStats.sent, 1);
    assert.strictEqual(
      postSendRaceStats.checkpointFailures,
      0,
      'CAS miss from concurrent subscribe edit is not a D1 checkpoint failure'
    );
    const updatedRow2 = db.rows.get(hashPostSendRace);
    assert.strictEqual(updatedRow2.time, '19:30');
    assert.strictEqual(updatedRow2.updated_at, '2026-12-28T09:06:01.000Z');
    assert.ok(
      updatedRow2.next_due_at.startsWith('2026-12-28T19:'),
      'post_send CAS must not overwrite user schedule edited during in-flight sendPush'
    );

    // 3. User edits schedule between scan and pre_dispatch normalization -> pre_dispatch CAS preserves edit
    const epPreDispatchRace = 'https://fcm.googleapis.com/fcm/send/cas-predispatch-race';
    const hashPreDispatchRace = await worker.hashPushEndpoint(epPreDispatchRace);
    db.rows.set(hashPreDispatchRace, {
      endpoint_hash: hashPreDispatchRace,
      endpoint: epPreDispatchRace,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '06:00', // Outside 90-min catch-up window at 09:09Z -> triggers pre_dispatch normalization
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T06:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    let preDispatchTriggered = false;
    const preDispatchRaceDb = {
      ...db,
      async batch(statements) {
        if (
          !preDispatchTriggered &&
          statements.some((s) => /SET consecutive_failures = 0, next_due_at = \?/i.test(s._sql))
        ) {
          preDispatchTriggered = true;
          const res = await postSubscribe(epPreDispatchRace, '20:00', '2026-12-28T09:08:59Z');
          assert.strictEqual(res.status, 200);
        }
        return db.batch(statements);
      },
    };
    await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:09:00Z') },
      { ...env, PUSH_DB: preDispatchRaceDb },
      { logger: { error() {}, warn() {} }, sendPush: async () => ({ ok: true, status: 201 }) }
    );
    const updatedRow3 = db.rows.get(hashPreDispatchRace);
    assert.strictEqual(updatedRow3.time, '20:00');
    assert.strictEqual(updatedRow3.updated_at, '2026-12-28T09:08:59.000Z');
    assert.ok(
      updatedRow3.next_due_at.startsWith('2026-12-28T20:'),
      'pre_dispatch CAS must preserve concurrent schedule edit'
    );
  });

  await test('Transient sendPush failure plus post_send D1 failure retries once more, records stats.checkpointFailures, and logs structured zero-PII error', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // 1. Recoverable post_send failure on backoff statement: batch + retry + per-stmt fallback fail, extra retry succeeds
    const epRecover = 'https://fcm.googleapis.com/fcm/send/postsend-backoff-recover';
    const hashRecover = await worker.hashPushEndpoint(epRecover);
    db.rows.set(hashRecover, {
      endpoint_hash: hashRecover,
      endpoint: epRecover,
      p256dh: VALID_TEST_P256DH,
      auth: VALID_TEST_AUTH,
      time: '09:00',
      time_zone: 'UTC',
      locale: 'en',
      last_sent_date: null,
      last_sent_utc_date: null,
      last_played_utc_date: null,
      next_due_at: '2026-12-28T09:00:00.000Z',
      consecutive_failures: 0,
      updated_at: '2026-12-27T00:00:00.000Z',
    });

    let recoverBatchCalls = 0;
    let recoverRunCalls = 0;
    const recoverErrors = [];
    const recoverDb = {
      ...db,
      prepare(sql) {
        const prepared = db.prepare(sql);
        const isBackoff = /SET consecutive_failures = \?, next_due_at = \?/i.test(sql);
        return {
          bind(...params) {
            const bound = prepared.bind(...params);
            if (!isBackoff) return bound;
            return {
              ...bound,
              async run() {
                recoverRunCalls += 1;
                if (recoverRunCalls === 1) {
                  const err = new Error('Transient D1 backoff write fail');
                  err.name = 'D1BackoffTransientError';
                  throw err;
                }
                return bound.run();
              },
            };
          },
        };
      },
      async batch(statements) {
        recoverBatchCalls += 1;
        if (recoverBatchCalls >= 2) {
          throw new Error('Batch unavailable');
        }
        return db.batch(statements);
      },
    };

    const recoverStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:03:00Z') },
      { ...env, PUSH_DB: recoverDb },
      {
        logger: { error: (msg) => recoverErrors.push(String(msg)) },
        sendPush: async () => ({ ok: false, status: 500 }),
      }
    );
    assert.strictEqual(recoverStats.failed, 1);
    assert.strictEqual(
      recoverStats.checkpointFailures,
      0,
      'Recovered backoff retry must report zero checkpointFailures'
    );
    assert.strictEqual(
      recoverRunCalls,
      2,
      'Backoff statement must retry once more after fallback failure'
    );
    assert.strictEqual(db.rows.get(hashRecover).consecutive_failures, 1);
    assert.strictEqual(
      db.rows.get(hashRecover).next_due_at,
      '2026-12-28T09:18:00.000Z',
      'Recovered backoff must restore 15-minute retry schedule instead of dropping for 24h'
    );
    assert.ok(
      !recoverErrors.some((e) => e.includes('push_post_send_checkpoint_failed')),
      'Recovered backoff must not emit push_post_send_checkpoint_failed'
    );

    // 2. Persistent post_send D1 failure on both backoff (500) and delete (410) logs zero-PII push_post_send_checkpoint_failed
    db.rows.clear();
    const epFailBackoff = 'https://fcm.googleapis.com/fcm/send/postsend-hard-fail-backoff';
    const hashFailBackoff = await worker.hashPushEndpoint(epFailBackoff);
    const epFailDelete = 'https://fcm.googleapis.com/fcm/send/postsend-hard-fail-delete';
    const hashFailDelete = await worker.hashPushEndpoint(epFailDelete);
    for (const [hash, endpoint] of [
      [hashFailBackoff, epFailBackoff],
      [hashFailDelete, epFailDelete],
    ]) {
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T09:00:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    let hardFailBatchCalls = 0;
    const hardFailErrors = [];
    const hardFailDb = {
      ...db,
      prepare(sql) {
        const prepared = db.prepare(sql);
        const isPostSendCritical =
          /SET consecutive_failures = \?, next_due_at = \?/i.test(sql) ||
          /^DELETE FROM push_subscriptions/i.test(sql.trim());
        return {
          bind(...params) {
            const bound = prepared.bind(...params);
            if (!isPostSendCritical) return bound;
            return {
              ...bound,
              async run() {
                const err = new Error('Persistent D1 outage');
                err.name = 'D1PersistentError';
                throw err;
              },
            };
          },
        };
      },
      async batch(statements) {
        hardFailBatchCalls += 1;
        if (hardFailBatchCalls >= 2) {
          const err = new Error('Persistent D1 batch outage');
          err.name = 'D1PersistentError';
          throw err;
        }
        return db.batch(statements);
      },
    };

    const hardFailStats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:06:00Z') },
      { ...env, PUSH_DB: hardFailDb },
      {
        logger: { error: (msg) => hardFailErrors.push(String(msg)) },
        sendPush: async ({ subscription }) =>
          subscription.endpoint === epFailDelete
            ? { ok: false, status: 410 }
            : { ok: false, status: 500 },
      }
    );

    assert.strictEqual(hardFailStats.checkpointFailures, 2);
    const checkpointFailedLogs = hardFailErrors
      .map((msg) => JSON.parse(msg))
      .filter((entry) => entry.event === 'push_post_send_checkpoint_failed');
    assert.strictEqual(checkpointFailedLogs.length, 2);
    const actions = checkpointFailedLogs.map((e) => e.action).sort();
    assert.deepStrictEqual(actions, ['backoff', 'delete']);
    for (const logEntry of checkpointFailedLogs) {
      assert.strictEqual(logEntry.error, 'D1PersistentError');
      assert.ok(
        logEntry.endpoint_hash === hashFailBackoff || logEntry.endpoint_hash === hashFailDelete
      );
      const raw = JSON.stringify(logEntry);
      assert.ok(!raw.includes(epFailBackoff), 'Error log must not leak endpoint URL');
      assert.ok(!raw.includes(epFailDelete), 'Error log must not leak endpoint URL');
    }
  });

  await test('Multi-page scan uses keyset pagination cursor and never re-reads queued dueBatch rows', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    // Page 0: 5 due rows (08:55Z) + 5 played rows (08:56Z)
    // Page 1: 10 played rows (08:56Z)
    // Page 2: 5 due rows (08:57Z)
    for (let i = 0; i < 5; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/keyset-due-early-${i}`;
      const hash = `0001due${String(i).padStart(4, '0')}`;
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T08:55:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }
    for (let i = 0; i < 15; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/keyset-played-${i}`;
      const hash = `0002played${String(i).padStart(4, '0')}`;
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: '2026-12-28',
        next_due_at: '2026-12-28T08:56:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }
    for (let i = 0; i < 5; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/keyset-due-late-${i}`;
      const hash = `0003due${String(i).padStart(4, '0')}`;
      db.rows.set(hash, {
        endpoint_hash: hash,
        endpoint,
        p256dh: VALID_TEST_P256DH,
        auth: VALID_TEST_AUTH,
        time: '09:00',
        time_zone: 'UTC',
        locale: 'en',
        last_sent_date: null,
        last_sent_utc_date: null,
        last_played_utc_date: null,
        next_due_at: '2026-12-28T08:57:00.000Z',
        consecutive_failures: 0,
        updated_at: '2026-12-27T00:00:00.000Z',
      });
    }

    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-28T09:03:00Z') },
      env,
      {
        batchLimit: 10,
        scanLimit: 10,
        sendPush: async () => ({ ok: true, status: 201 }),
      }
    );

    assert.strictEqual(stats.sent, 10);
    assert.strictEqual(stats.suppressed, 15);
    assert.strictEqual(db.selectQueries.length, 3, 'Should scan across 3 pages of size 10');
    assert.strictEqual(
      db.metrics.rowsRead,
      25,
      'Keyset pagination must read each row once (25 total) without re-reading queued dueBatch rows'
    );
    assert.ok(
      !/AND \(next_due_at > \?/i.test(db.selectQueries[0].sql),
      'Page 0 must not include a keyset cursor filter'
    );
    assert.ok(
      /AND \(next_due_at > \? OR \(next_due_at = \? AND endpoint_hash > \?\)\)/i.test(
        db.selectQueries[1].sql
      ),
      'Page 1 must filter with keyset cursor'
    );
    assert.deepStrictEqual(db.selectQueries[1].params, [
      '2026-12-28T09:03:00.000Z',
      '2026-12-28T08:56:00.000Z',
      '2026-12-28T08:56:00.000Z',
      '0002played0004',
      10,
    ]);
    assert.deepStrictEqual(db.selectQueries[2].params, [
      '2026-12-28T09:03:00.000Z',
      '2026-12-28T08:56:00.000Z',
      '2026-12-28T08:56:00.000Z',
      '0002played0014',
      10,
    ]);
  });

  await test('POST /api/push/unsubscribe and /api/push/subscribe invalidate today and yesterday played edge cache keys safely', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);
    worker.resetRateLimitStore();

    const db = createMockD1();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: VALID_TEST_VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_DB: db,
    };

    const cacheStore = new Map();
    const deletedKeys = [];
    const fakeCache = {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        const val = cacheStore.get(key);
        return val ? val.clone() : undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        cacheStore.set(key, res.clone());
      },
      async delete(req) {
        const key = typeof req === 'string' ? req : req.url;
        deletedKeys.push(key);
        return cacheStore.delete(key);
      },
    };

    const postJson = (pathname, body, nowIso, cache = fakeCache) =>
      worker.handleFetch(
        new Request(`https://push.playmaker.best${pathname}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://playmaker.best',
            'Sec-Fetch-Site': 'same-site',
            'CF-Connecting-IP': '198.51.100.99',
          },
          body: JSON.stringify(body),
        }),
        env,
        { now: () => Date.parse(nowIso), cache }
      );

    const endpoint = 'https://fcm.googleapis.com/fcm/send/played-cache-invalidation';
    const hash = await worker.hashPushEndpoint(endpoint);
    const todayKey = `https://push-cache.playmaker.best/api/push/played/${hash}/2026-12-28`;
    const yesterdayKey = `https://push-cache.playmaker.best/api/push/played/${hash}/2026-12-27`;

    // 1. Subscribe, play today (populates 24h edge cache), confirm dedupe hit
    assert.strictEqual(
      (
        await postJson(
          '/api/push/subscribe',
          {
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time: '09:00',
            timeZone: 'UTC',
            locale: 'en',
          },
          '2026-12-28T07:00:00Z'
        )
      ).status,
      200
    );
    const played1 = await (
      await postJson(
        '/api/push/played',
        { endpoint, utcDate: '2026-12-28' },
        '2026-12-28T07:10:00Z'
      )
    ).json();
    assert.strictEqual(played1.found, true);
    assert.strictEqual(played1.deduplicated, undefined);

    const playedDup = await (
      await postJson(
        '/api/push/played',
        { endpoint, utcDate: '2026-12-28' },
        '2026-12-28T07:11:00Z'
      )
    ).json();
    assert.strictEqual(playedDup.deduplicated, true);

    // Also seed yesterday key to verify UTC-midnight boundary cleanup
    cacheStore.set(yesterdayKey, new Response('1', { status: 200 }));
    deletedKeys.length = 0;

    // 2. Unsubscribe must delete both today and yesterday UTC cache keys
    assert.strictEqual(
      (await postJson('/api/push/unsubscribe', { endpoint }, '2026-12-28T07:15:00Z')).status,
      200
    );
    assert.deepStrictEqual(deletedKeys, [todayKey, yesterdayKey]);
    assert.strictEqual(cacheStore.has(todayKey), false);
    assert.strictEqual(cacheStore.has(yesterdayKey), false);

    // 3. Re-subscribe with a stale cache entry (e.g. another PoP) still invalidates cache so /api/push/played updates D1
    cacheStore.set(todayKey, new Response('1', { status: 200 }));
    cacheStore.set(yesterdayKey, new Response('1', { status: 200 }));
    deletedKeys.length = 0;
    assert.strictEqual(
      (
        await postJson(
          '/api/push/subscribe',
          {
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time: '09:00',
            timeZone: 'UTC',
            locale: 'en',
          },
          '2026-12-28T07:20:00Z'
        )
      ).status,
      200
    );
    assert.deepStrictEqual(deletedKeys, [todayKey, yesterdayKey]);
    assert.strictEqual(db.rows.get(hash).last_played_utc_date, null);

    // Subsequent /api/push/played must bypass stale cache and persist last_played_utc_date in D1
    const playedAfterResub = await (
      await postJson(
        '/api/push/played',
        { endpoint, utcDate: '2026-12-28' },
        '2026-12-28T07:25:00Z'
      )
    ).json();
    assert.strictEqual(playedAfterResub.found, true);
    assert.strictEqual(playedAfterResub.deduplicated, undefined);
    assert.strictEqual(db.rows.get(hash).last_played_utc_date, '2026-12-28');

    // 4. Updating schedule when existing.last_played_utc_date === todayUtcDate keeps valid today cache intact
    deletedKeys.length = 0;
    assert.strictEqual(
      (
        await postJson(
          '/api/push/subscribe',
          {
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time: '10:00',
            timeZone: 'UTC',
            locale: 'en',
          },
          '2026-12-28T07:30:00Z'
        )
      ).status,
      200
    );
    assert.strictEqual(
      deletedKeys.length,
      0,
      'Schedule update when existing row already played today must not invalidate valid cache'
    );

    // 5. Throwing playedCache.delete must remain non-fatal on both unsubscribe and subscribe
    const throwingCache = {
      async match() {
        return undefined;
      },
      async put() {},
      async delete() {
        throw new Error('Edge cache delete failure');
      },
    };
    assert.strictEqual(
      (await postJson('/api/push/unsubscribe', { endpoint }, '2026-12-28T07:35:00Z', throwingCache))
        .status,
      200
    );
    assert.strictEqual(
      (
        await postJson(
          '/api/push/subscribe',
          {
            endpoint,
            keys: { p256dh: VALID_TEST_P256DH, auth: VALID_TEST_AUTH },
            time: '10:00',
            timeZone: 'UTC',
            locale: 'en',
          },
          '2026-12-28T07:36:00Z',
          throwingCache
        )
      ).status,
      200
    );
  });

  await test('Reminder card transitions preserve focus inside #result-modal via moveFocusSafely and suppress denied permission on open', async () => {
    // 1. Pre-existing Notification.permission === 'denied' suppresses #fa-modal-reminder-card on modal open
    const hPreDenied = createClientHarness('/games/top_transfers.html', {
      permission: 'denied',
    });
    const preModalEl = hPreDenied.document.createElement('div');
    preModalEl.id = 'result-modal';
    const preCard = hPreDenied.document.createElement('div');
    preCard.className = 'fa-modal-card';
    preModalEl.appendChild(preCard);
    hPreDenied.document.body.appendChild(preModalEl);
    new hPreDenied.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    assert.strictEqual(
      hPreDenied.document.getElementById('fa-modal-reminder-card'),
      null,
      'Must suppress #fa-modal-reminder-card on modal open when Notification.permission is already denied'
    );

    // 2. Push -> active badge restores focus to #fa-modal-reminder-active (never document.body)
    const hPushOk = createClientHarness('/games/top_transfers.html', {
      permission: 'default',
      requestPermissionResult: 'granted',
      fetchImpl: async (url) => {
        if (String(url).includes('/api/push/config')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ vapidPublicKey: VALID_TEST_VAPID_PUBLIC_KEY }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    const okModalEl = hPushOk.document.createElement('div');
    okModalEl.id = 'result-modal';
    const okCard = hPushOk.document.createElement('div');
    okCard.className = 'fa-modal-card';
    okModalEl.appendChild(okCard);
    hPushOk.document.body.appendChild(okModalEl);
    new hPushOk.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    const okBtn = hPushOk.document.getElementById('fa-modal-reminder-btn');
    okBtn.focus();
    okBtn.click();
    // Simulate browser dropping focus to body when primaryBtn becomes disabled
    hPushOk.document.activeElement = hPushOk.document.body;
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hPushOk.document.activeElement?.id,
      'fa-modal-reminder-active',
      'Push activation must move focus to #fa-modal-reminder-active instead of document.body'
    );

    // 3. Push -> denied transitions focus to #fa-modal-reminder-ics-btn
    const hDenyNow = createClientHarness('/games/top_transfers.html', {
      permission: 'default',
      requestPermissionResult: 'denied',
    });
    const denyModalEl = hDenyNow.document.createElement('div');
    denyModalEl.id = 'result-modal';
    const denyCard = hDenyNow.document.createElement('div');
    denyCard.className = 'fa-modal-card';
    denyModalEl.appendChild(denyCard);
    hDenyNow.document.body.appendChild(denyModalEl);
    new hDenyNow.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    const denyBtn = hDenyNow.document.getElementById('fa-modal-reminder-btn');
    denyBtn.focus();
    denyBtn.click();
    hDenyNow.document.activeElement = hDenyNow.document.body;
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hDenyNow.document.activeElement?.id,
      'fa-modal-reminder-ics-btn',
      'Transitioning push -> denied must move focus to #fa-modal-reminder-ics-btn'
    );
    assert.ok(
      hDenyNow.document.getElementById('fa-modal-reminder-dismiss-btn'),
      'Denied transition card must still include #fa-modal-reminder-dismiss-btn'
    );

    // 4. Push -> error restores focus to retry #fa-modal-reminder-btn
    const hErr = createClientHarness('/games/top_transfers.html', {
      permission: 'default',
      requestPermissionResult: 'granted',
      fetchStatus: 500,
    });
    const errModalEl = hErr.document.createElement('div');
    errModalEl.id = 'result-modal';
    const errCard = hErr.document.createElement('div');
    errCard.className = 'fa-modal-card';
    errModalEl.appendChild(errCard);
    hErr.document.body.appendChild(errModalEl);
    new hErr.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      won: true,
      score: 8,
      maxScore: 10,
      gameId: 'top_transfers',
      track: false,
    });
    const errBtn = hErr.document.getElementById('fa-modal-reminder-btn');
    errBtn.focus();
    errBtn.click();
    hErr.document.activeElement = hErr.document.body;
    await new Promise((r) => setTimeout(r, 25));
    assert.strictEqual(
      hErr.document.activeElement?.id,
      'fa-modal-reminder-btn',
      'Transitioning push -> error must restore focus to retry #fa-modal-reminder-btn'
    );
  });

  console.log(`\nAll ${passed} Web Push daily reminder tests passed!`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
