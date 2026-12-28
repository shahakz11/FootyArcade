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
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const { checkPushConfig, DUMMY_CODELAB_VAPID_KEY } = require(
  path.join(REPO_ROOT, 'scripts', 'verify_push_config.js')
);

// Valid 65-byte uncompressed P-256 public key (0x04 || 64 bytes) for configured-push test cases.
const TEST_VALID_VAPID_KEY = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 0x42)]).toString(
  'base64url'
);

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
  if (opts.grantConsent !== false) storageMap.set('footy_consent', 'granted');
  if (opts.initialPrefs) {
    storageMap.set('footy_v2_reminder_prefs', JSON.stringify(opts.initialPrefs));
  }

  const gtagCalls = [];
  const fetchCalls = [];
  let subscribedSub = opts.initialSubscription || null;
  let requestPermissionCalls = 0;

  const doc = {
    readyState: 'complete',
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
    addEventListener() {},
    removeEventListener() {},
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
      return subscribedSub;
    },
    async subscribe(subscribeOpts) {
      subscribedSub = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
        applicationServerKey: subscribeOpts.applicationServerKey,
        toJSON() {
          return {
            endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-123',
            keys: { p256dh: 'BTestP256dhKeyBase64Url', auth: 'TestAuthSecret123' },
          };
        },
        async unsubscribe() {
          subscribedSub = null;
          return true;
        },
      };
      return subscribedSub;
    },
  };

  const swReg = { pushManager };
  const navigatorObj = {
    userAgent: opts.userAgent || 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile',
    maxTouchPoints: opts.maxTouchPoints || 0,
    onLine: true,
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

  const locationReplaceCalls = [];
  const windowObj = {
    location: {
      origin: 'https://playmaker.best',
      hostname: 'playmaker.best',
      pathname,
      search: opts.search || '',
      hash: '',
      href: `https://playmaker.best${pathname}${opts.search || ''}`,
      replace(nextUrl) {
        locationReplaceCalls.push(String(nextUrl));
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
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    fetch: fetchImpl,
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
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'footy-ui.js' });
  if (opts.grantConsent !== false) {
    windowObj.FootyConsent?.setConsent?.('granted');
  }

  return {
    window: windowObj,
    document: doc,
    FootyUI: windowObj.FootyUI,
    gtagCalls,
    fetchCalls,
    locationReplaceCalls,
    NotificationMock,
    getRequestPermissionCalls: () => requestPermissionCalls,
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

  await test('Fails closed when VAPID key is unconfigured or dummy codelab key, promoting calendar controls', async () => {
    const remSrc = fs
      .readFileSync(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'reminders.js'), 'utf8')
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
      .replace(/\bexport\s+(?=(?:function|const|let|var|class|async\s+function)\b)/g, '');

    for (const badKey of ['', DUMMY_CODELAB_VAPID_KEY, 'not-a-valid-key']) {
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
      const support = remSandbox.__rem.getPushSupportState();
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
        h.document.getElementById('fa-toggle-push-reminders'),
        null,
        'Push toggle must be hidden when unconfigured'
      );
      assert.strictEqual(
        h.document.getElementById('fa-push-status-bar'),
        null,
        'Push status bar must be hidden when unconfigured'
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
    assert.strictEqual(h.locationReplaceCalls.length, 0);

    // PT lobby with next_unplayed=1 routes to next unplayed game preserving UTM params
    const hPt = createClientHarness('/pt/', {
      search:
        '?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push&next_unplayed=1',
      dailyProgressSnapshot: {
        played: 1,
        total: 10,
        nextUnplayed: { id: 'top_transfers', url: 'games/top_transfers.html' },
      },
    });
    assert.strictEqual(hPt.locationReplaceCalls.length, 1);
    assert.strictEqual(
      hPt.locationReplaceCalls[0],
      '/pt/games/top_transfers.html?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push'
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

    // PT payload with unsafe external URL must be sanitized back to /pt/ and use Portuguese copy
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

  await test('verify_push_config guardrail enforces VAPID and Cloudflare KV provisioning checks', async () => {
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
      false,
      'Must fail worker deploy check while REPLACE_WITH_KV_NAMESPACE_ID is present'
    );
    assert.ok(
      deployCheck.errors.some((e) => e.includes('REPLACE_WITH_KV_NAMESPACE_ID')),
      'Error message should mention REPLACE_WITH_KV_NAMESPACE_ID'
    );
  });

  await test('Cloudflare Worker subscribe, unsubscribe, Cron matching, zero-PII, and 410 cleanup', async () => {
    const workerUrl = pathToFileURL(
      path.join(REPO_ROOT, 'workers', 'push-reminders', 'src', 'index.js')
    ).href;
    const worker = await import(workerUrl);

    const kvStore = new Map();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: 'BTestPub',
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_SUBSCRIPTIONS: {
        async get(k) {
          return kvStore.has(k) ? kvStore.get(k) : null;
        },
        async put(k, v) {
          kvStore.set(k, v);
        },
        async delete(k) {
          kvStore.delete(k);
        },
        async list({ prefix = '' } = {}) {
          const keys = Array.from(kvStore.keys())
            .filter((k) => k.startsWith(prefix))
            .map((name) => ({ name }));
          return { keys, list_complete: true };
        },
      },
    };

    // Subscribe two anonymous endpoints (one EN active, one ES that will return 410)
    const req1 = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-en',
        keys: { p256dh: 'p256dh-en', auth: 'auth-en' },
        time: '09:00',
        timeZone: 'UTC',
        locale: 'en',
        email: 'should-never-be-stored@example.com',
      }),
    });
    const res1 = await worker.handleFetch(req1, env);
    assert.strictEqual(res1.status, 200);

    const req2 = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/gone-es',
        keys: { p256dh: 'p256dh-es', auth: 'auth-es' },
        time: '09:00',
        timeZone: 'UTC',
        locale: 'es',
      }),
    });
    const res2 = await worker.handleFetch(req2, env);
    assert.strictEqual(res2.status, 200);

    const req3 = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-pt',
        keys: { p256dh: 'p256dh-pt', auth: 'auth-pt' },
        time: '09:00',
        timeZone: 'UTC',
        locale: 'pt-BR',
      }),
    });
    const res3 = await worker.handleFetch(req3, env);
    assert.strictEqual(res3.status, 200);
    assert.strictEqual(kvStore.size, 3);

    // Ensure zero PII stored in KV and pt-BR normalized to pt
    let foundPt = false;
    for (const raw of kvStore.values()) {
      assert.ok(!raw.includes('email'), 'KV record must never store email/PII');
      const parsed = JSON.parse(raw);
      if (parsed.endpoint.endsWith('active-pt')) {
        assert.strictEqual(parsed.locale, 'pt');
        foundPt = true;
      }
    }
    assert.strictEqual(foundPt, true, 'PT subscription record must be stored with locale=pt');

    // Run Cron at 09:00 UTC -> sends EN (201) + PT (201) and deletes ES (410)
    const sentPayloads = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:00:00Z') },
      env,
      {
        sendPush: async ({ subscription, payload }) => {
          sentPayloads.push({ endpoint: subscription.endpoint, payload });
          if (subscription.endpoint.endsWith('gone-es')) {
            return { ok: false, status: 410 };
          }
          return { ok: true, status: 201 };
        },
      }
    );
    assert.strictEqual(stats.checked, 3);
    assert.strictEqual(stats.sent, 2);
    assert.strictEqual(stats.deleted, 1);
    assert.strictEqual(kvStore.size, 2, 'HTTP 410 subscription must be auto-deleted from KV');

    const ptSent = sentPayloads.find((p) => p.endpoint.endsWith('active-pt'));
    assert.ok(ptSent, 'PT subscription must receive push payload');
    assert.strictEqual(ptSent.payload.locale, 'pt');
    assert.ok(ptSent.payload.title.includes('Desafios Diários'));
    assert.ok(ptSent.payload.url.startsWith('/pt/?utm_source=web_push'));

    // Re-running Cron same minute must NOT double-send (lastSentDate dedupe)
    const stats2 = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T09:00:00Z') },
      env,
      { sendPush: async () => ({ ok: true, status: 201 }) }
    );
    assert.strictEqual(stats2.sent, 0, 'Must not send duplicate notification on same local date');

    // Unsubscribe removes remaining records
    for (const ep of [
      'https://fcm.googleapis.com/fcm/send/active-en',
      'https://fcm.googleapis.com/fcm/send/active-pt',
    ]) {
      const unsubReq = new Request('https://push.playmaker.best/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
        body: JSON.stringify({ endpoint: ep }),
      });
      const unsubRes = await worker.handleFetch(unsubReq, env);
      assert.strictEqual(unsubRes.status, 200);
    }
    assert.strictEqual(kvStore.size, 0);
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
    assert.ok(sw.shownNotifications[0].opts.body.includes('12 jogos diários'));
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

    assert.strictEqual(worker.normalizeLocale('pt'), 'pt');
    assert.strictEqual(worker.normalizeLocale('pt-BR'), 'pt');
    assert.strictEqual(worker.normalizeLocale('es-MX'), 'es');
    assert.strictEqual(worker.normalizeLocale('fr-FR'), 'en');
    assert.strictEqual(worker.normalizeLocale(null), 'en');

    const kvStore = new Map();
    const env = {
      ALLOWED_ORIGINS: 'https://playmaker.best',
      VAPID_SUBJECT: 'mailto:support@playmaker.best',
      VAPID_PUBLIC_KEY: 'BTestPub',
      VAPID_PRIVATE_KEY: 'TestPriv',
      PUSH_SUBSCRIPTIONS: {
        async get(k) {
          return kvStore.has(k) ? kvStore.get(k) : null;
        },
        async put(k, v) {
          kvStore.set(k, v);
        },
        async delete(k) {
          kvStore.delete(k);
        },
        async list({ prefix = '' } = {}) {
          const keys = Array.from(kvStore.keys())
            .filter((k) => k.startsWith(prefix))
            .map((name) => ({ name }));
          return { keys, list_complete: true };
        },
      },
    };

    // Subscribe with locale: 'pt'
    const ptReq = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-pt',
        keys: { p256dh: 'p256dh-pt', auth: 'auth-pt' },
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        locale: 'pt',
      }),
    });
    const ptRes = await worker.handleFetch(ptReq, env);
    assert.strictEqual(ptRes.status, 200);
    const ptBody = await ptRes.json();
    assert.strictEqual(ptBody.locale, 'pt');

    // Subscribe with regional locale: 'pt-BR' and update schedule without downgrading to 'en'
    const ptBrReq = new Request('https://push.playmaker.best/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://playmaker.best' },
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-pt-br',
        keys: { p256dh: 'p256dh-pt-br', auth: 'auth-pt-br' },
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        locale: 'pt-BR',
      }),
    });
    const ptBrRes = await worker.handleFetch(ptBrReq, env);
    assert.strictEqual(ptBrRes.status, 200);
    const ptBrBody = await ptBrRes.json();
    assert.strictEqual(ptBrBody.locale, 'pt');

    for (const raw of kvStore.values()) {
      const parsed = JSON.parse(raw);
      assert.strictEqual(parsed.locale, 'pt', 'KV must persist normalized locale "pt"');
    }

    // Run Cron at 11:30 UTC (08:30 America/Sao_Paulo, UTC-3)
    const sentPayloads = [];
    const stats = await worker.handleScheduled(
      { scheduledTime: Date.parse('2026-12-27T11:30:00Z') },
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

  console.log(`\nAll ${passed} Web Push daily reminder tests passed!`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
