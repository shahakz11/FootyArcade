#!/usr/bin/env node
'use strict';

/**
 * tests/test_pwa_install.js
 *
 * Zero-dependency test suite for PWA service worker registration,
 * iPadOS 13+ detection, precached banner icon, prompt dismissal cleanup,
 * and themed iOS install modal classes.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function createPwaSandbox(options = {}) {
  const {
    userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    maxTouchPoints = 0,
    includeMaxTouchPoints = true,
    readyState = 'complete',
    standalone = false,
    initialStorage = {},
  } = options;

  const store = Object.assign({}, initialStorage);
  const localStorage = {
    get length() {
      return Object.keys(store).length;
    },
    key: (i) => Object.keys(store)[i] ?? null,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  const sessionStore = {};
  const sessionStorage = {
    getItem: (k) =>
      Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : null,
    setItem: (k, v) => {
      sessionStore[k] = String(v);
    },
    removeItem: (k) => {
      delete sessionStore[k];
    },
  };

  const swRegistrations = [];
  const windowListeners = {};
  const docListeners = {};
  const timeouts = [];
  const docBodyChildren = [];
  const virtualElements = new Map();

  function makeElement(tag, id = '') {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id,
      className: '',
      _innerHTML: '',
      _ownedIds: [],
      style: {},
      dataset: {},
      attributes: {},
      listeners: {},
      children: [],
      parentNode: null,
      isConnected: false,
      disabled: false,
      classList: {
        _set: new Set(),
        add(...cls) {
          cls.forEach((c) => this._set.add(c));
        },
        remove(...cls) {
          cls.forEach((c) => this._set.delete(c));
        },
        contains(c) {
          return this._set.has(c);
        },
      },
      set innerHTML(val) {
        this._innerHTML = String(val);
        this._ownedIds = [];
        // Extract any id="..." elements inside innerHTML so $id() / querySelector() can find them
        const idRe = /id="([^"]+)"/g;
        let match;
        while ((match = idRe.exec(this._innerHTML)) !== null) {
          const childId = match[1];
          this._ownedIds.push(childId);
          if (!virtualElements.has(childId)) {
            const vEl = makeElement('button', childId);
            vEl.parentNode = this;
            vEl.isConnected = this.isConnected;
            virtualElements.set(childId, vEl);
          }
        }
      },
      get innerHTML() {
        return this._innerHTML;
      },
      setAttribute(name, val) {
        this.attributes[name] = String(val);
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name)
          ? this.attributes[name]
          : null;
      },
      hasAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name);
      },
      removeAttribute(name) {
        delete this.attributes[name];
      },
      appendChild(child) {
        child.parentNode = this;
        const markConnected = (node, connected) => {
          node.isConnected = connected;
          for (const cid of node._ownedIds || []) {
            const vEl = virtualElements.get(cid);
            if (vEl) vEl.isConnected = connected;
          }
          for (const c of node.children || []) markConnected(c, connected);
        };
        markConnected(child, this.isConnected);
        this.children.push(child);
        return child;
      },
      addEventListener(type, fn, opts) {
        if (!this.listeners[type]) this.listeners[type] = [];
        this.listeners[type].push({ fn, opts });
      },
      removeEventListener(type, fn) {
        if (!this.listeners[type]) return;
        this.listeners[type] = this.listeners[type].filter((entry) => entry.fn !== fn);
      },
      async click() {
        const list = this.listeners.click ? [...this.listeners.click] : [];
        for (const entry of list) {
          await entry.fn({ target: this, preventDefault() {}, stopPropagation() {} });
        }
      },
      focus() {
        if (this.isConnected !== false && !this.disabled) {
          doc.activeElement = this;
        }
      },
      contains(node) {
        if (!node) return false;
        if (node === this) return true;
        for (const cid of this._ownedIds) {
          if (virtualElements.get(cid) === node) return true;
        }
        for (const child of this.children) {
          if (child === node || child.contains(node)) return true;
        }
        return false;
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          return virtualElements.get(sel.slice(1)) || null;
        }
        return null;
      },
      querySelectorAll() {
        const out = [];
        const isFocusableTag = (n) =>
          ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(n.tagName) ||
          (n.getAttribute('tabindex') !== null && n.getAttribute('tabindex') !== '-1');
        const walk = (node) => {
          for (const cid of node._ownedIds || []) {
            const vEl = virtualElements.get(cid);
            if (vEl && isFocusableTag(vEl)) out.push(vEl);
          }
          for (const c of node.children || []) {
            if (isFocusableTag(c)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      remove() {
        const hadFocus = doc.activeElement === this || this.contains(doc.activeElement);
        const idx = docBodyChildren.indexOf(this);
        if (idx !== -1) docBodyChildren.splice(idx, 1);
        if (this.parentNode && Array.isArray(this.parentNode.children)) {
          const pIdx = this.parentNode.children.indexOf(this);
          if (pIdx !== -1) this.parentNode.children.splice(pIdx, 1);
        }
        this.parentNode = null;
        this.isConnected = false;
        // Clear any virtual child IDs rendered inside this element
        const idRe = /id="([^"]+)"/g;
        let match;
        while ((match = idRe.exec(this._innerHTML)) !== null) {
          const vEl = virtualElements.get(match[1]);
          if (vEl) vEl.isConnected = false;
          virtualElements.delete(match[1]);
        }
        if (hadFocus) {
          doc.activeElement = doc.body;
        }
      },
    };
    return el;
  }

  const doc = {
    readyState,
    referrer: '',
    activeElement: null,
    documentElement: {
      tagName: 'HTML',
      lang: 'en',
      style: { setProperty() {} },
      setAttribute() {},
      classList: {
        add() {},
        remove() {},
        contains() {
          return false;
        },
      },
    },
    head: { appendChild() {} },
    body: {
      tagName: 'BODY',
      isConnected: true,
      children: docBodyChildren,
      appendChild(el) {
        el.parentNode = doc.body;
        const markConnected = (node) => {
          node.isConnected = true;
          for (const cid of node._ownedIds || []) {
            const vEl = virtualElements.get(cid);
            if (vEl) vEl.isConnected = true;
          }
          for (const c of node.children || []) markConnected(c);
        };
        markConnected(el);
        docBodyChildren.push(el);
        return el;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const child of docBodyChildren) {
          if (typeof child.querySelectorAll === 'function') {
            out.push(...child.querySelectorAll(sel));
          }
        }
        return out;
      },
      classList: {
        add() {},
        remove() {},
        contains() {
          return false;
        },
      },
    },
    scripts: [],
    currentScript: null,
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(type, eventObj = {}) {
      const list = docListeners[type] ? [...docListeners[type]] : [];
      for (const fn of list) {
        fn({ preventDefault() {}, stopPropagation() {}, ...eventObj });
      }
    },
    createElement(tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      const findIn = (nodes) => {
        for (const n of nodes) {
          if (n.id === id) return n;
          const nested = findIn(n.children || []);
          if (nested) return nested;
        }
        return null;
      };
      const found = findIn(docBodyChildren);
      if (found) return found;
      return virtualElements.get(id) || null;
    },
    querySelector(sel) {
      if (!sel) return null;
      if (sel.startsWith('#')) {
        return doc.getElementById(sel.slice(1));
      }
      const tag = sel.toUpperCase();
      const findTag = (nodes) => {
        for (const n of nodes) {
          if (n.tagName === tag) return n;
          const nested = findTag(n.children || []);
          if (nested) return nested;
        }
        return null;
      };
      return findTag(docBodyChildren);
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
  };
  doc.activeElement = doc.body;

  const nav = {
    userAgent,
    standalone,
    serviceWorker: {
      register(url) {
        swRegistrations.push(url);
        return Promise.resolve({});
      },
    },
  };
  if (includeMaxTouchPoints) {
    nav.maxTouchPoints = maxTouchPoints;
  }

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout(fn, delay) {
      const id = timeouts.length + 1;
      timeouts.push({ id, fn, delay, cleared: false, fired: false });
      return id;
    },
    clearTimeout(id) {
      const entry = timeouts[id - 1];
      if (entry) entry.cleared = true;
    },
    document: doc,
    navigator: nav,
    localStorage,
    sessionStorage,
    location: {
      href: 'https://playmaker.best/',
      pathname: '/',
      search: '',
      hash: '',
      hostname: 'playmaker.best',
    },
    history: { replaceState() {} },
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener(type, fn, opts) {
      if (!windowListeners[type]) windowListeners[type] = [];
      windowListeners[type].push({ fn, opts });
    },
    removeEventListener(type, fn) {
      if (!windowListeners[type]) return;
      windowListeners[type] = windowListeners[type].filter((entry) => entry.fn !== fn);
    },
    dispatchWindowEvent(type, eventObj = {}) {
      const list = windowListeners[type] ? [...windowListeners[type]] : [];
      for (const entry of list) {
        entry.fn(eventObj);
        if (entry.opts && entry.opts.once) {
          sandbox.removeEventListener(type, entry.fn);
        }
      }
    },
    fetch: () =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve('{}'),
        json: () => Promise.resolve({}),
      }),
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  return {
    sandbox,
    swRegistrations,
    windowListeners,
    timeouts,
    docBodyChildren,
    localStorage,
    doc,
  };
}

const { pathToFileURL } = require('url');

function runBundle(relPath, options = {}) {
  const ctx = createPwaSandbox(options);
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInNewContext(code, ctx.sandbox, { filename: relPath });
  return ctx;
}

let esmImportNonce = 0;

const ESM_BUNDLES = new Set(['games/footy-ui.min.js', 'games/footy-shell.min.js']);

async function withBundle(relPath, options, fn) {
  if (!ESM_BUNDLES.has(relPath)) {
    const ctx = runBundle(relPath, options);
    return await fn(ctx);
  }
  const ctx = createPwaSandbox(options);
  const keys = [
    'window',
    'self',
    'document',
    'navigator',
    'localStorage',
    'sessionStorage',
    'location',
    'history',
    'matchMedia',
    'addEventListener',
    'removeEventListener',
    'setTimeout',
    'clearTimeout',
    'fetch',
  ];
  const saved = new Map();
  for (const k of keys) {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, {
      value: ctx.sandbox[k],
      configurable: true,
      writable: true,
    });
  }
  try {
    const fileUrl = `${pathToFileURL(path.join(ROOT, relPath)).href}?t=${++esmImportNonce}`;
    await import(fileUrl);
    return await fn(ctx);
  } finally {
    const openModal = ctx.doc.getElementById('fa-pwa-ios-modal');
    const dialogClose =
      ctx.sandbox.FootyUI?.FootyDialog?.close || ctx.sandbox.FootyUI?.dialog?.close;
    if (openModal && dialogClose) {
      dialogClose(openModal);
    }
    for (const [k, desc] of saved.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, k, desc);
      } else {
        delete globalThis[k];
      }
    }
  }
}

async function runTests() {
  // 1. Service Worker registration when document.readyState === 'complete'
  for (const bundle of [
    'games/footy-ui.js',
    'games/footy-ui.min.js',
    'games/footy-shell.js',
    'games/footy-shell.min.js',
  ]) {
    await withBundle(bundle, { readyState: 'complete' }, async (ctx) => {
      assert.deepStrictEqual(
        ctx.swRegistrations,
        ['/sw.js'],
        `${bundle}: should register /sw.js immediately when document.readyState === 'complete'`
      );
      const loadListeners = ctx.windowListeners.load || [];
      assert.strictEqual(
        loadListeners.length,
        0,
        `${bundle}: should not attach a window load listener when already complete`
      );
    });
  }
  console.log('PASS: Service worker registers immediately when document.readyState === "complete"');

  // 2. Service Worker registration when document.readyState !== 'complete' uses { once: true }
  {
    const ctx = runBundle('games/footy-ui.js', { readyState: 'interactive' });
    assert.strictEqual(
      ctx.swRegistrations.length,
      0,
      'Should defer SW registration while document.readyState is interactive'
    );
    const loadListeners = ctx.windowListeners.load || [];
    assert.strictEqual(loadListeners.length, 1, 'Should attach one window load listener');
    assert.strictEqual(
      Boolean(loadListeners[0].opts && loadListeners[0].opts.once),
      true,
      'Window load listener should specify { once: true }'
    );
    ctx.sandbox.dispatchWindowEvent('load');
    ctx.sandbox.dispatchWindowEvent('load');
    assert.deepStrictEqual(
      ctx.swRegistrations,
      ['/sw.js'],
      'Dispatching load should register /sw.js once'
    );
  }
  console.log('PASS: Service worker defers with { once: true } load listener before complete');

  // 3. iPadOS 13+ detection, first-visit deferral, & CriOS/FxiOS inclusion
  {
    const ipadOSUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    // Clean first visit: auto-banner must be deferred
    const freshCtx = runBundle('games/footy-ui.js', {
      userAgent: ipadOSUa,
      maxTouchPoints: 5,
      readyState: 'complete',
    });
    assert.strictEqual(
      freshCtx.timeouts.find((t) => t.delay === 2500),
      undefined,
      'Clean first visit on iPadOS must defer automatic PWA banner'
    );

    // Returning visit (2nd UTC day) unlocks auto-banner
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: ipadOSUa,
      maxTouchPoints: 5,
      readyState: 'complete',
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_pwa_first_visit_utc: '2020-01-01',
      },
    });
    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.ok(
      bannerTimer,
      'iPadOS 13+ (Macintosh + maxTouchPoints > 1) should schedule PWA banner once eligible'
    );
    bannerTimer.fn();
    assert.ok(ctx.doc.getElementById('fa-pwa-banner-wrap'), 'iPadOS banner should render');

    const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
    await installBtn.click();
    assert.ok(
      ctx.doc.getElementById('fa-pwa-ios-modal'),
      'Clicking Install on iPadOS 13+ should open the iOS install sheet'
    );
  }
  {
    // Desktop Mac (maxTouchPoints === 0) should NOT be treated as iOS
    const macUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: macUa,
      maxTouchPoints: 0,
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.strictEqual(bannerTimer, undefined, 'Desktop Mac should not trigger iOS PWA banner');
  }
  {
    // Missing navigator.maxTouchPoints should be handled safely
    const macUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: macUa,
      includeMaxTouchPoints: false,
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.strictEqual(
      bannerTimer,
      undefined,
      'Undefined maxTouchPoints should safely evaluate as non-iOS'
    );
  }
  {
    // CriOS and FxiOS on iOS/iPadOS are now supported with browser-accurate instructions
    for (const [browserToken, expectedLabel] of [
      ['CriOS/120.0.0.0', 'Chrome'],
      ['FxiOS/120.0', 'Firefox'],
    ]) {
      const ua = `Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browserToken} Mobile/15E148 Safari/605.1.15`;
      const ctx = runBundle('games/footy-ui.js', {
        userAgent: ua,
        maxTouchPoints: 5,
        readyState: 'complete',
        initialStorage: {
          playmaker_cookie_consent: 'granted',
          playmaker_pwa_first_visit_utc: '2020-01-01',
        },
      });
      const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
      assert.ok(bannerTimer, `${browserToken} should schedule iOS install banner once eligible`);
      bannerTimer.fn();
      await ctx.doc.getElementById('fa-pwa-btn-install').click();
      const modal = ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(modal, `${browserToken} should open iOS install sheet`);
      assert.ok(
        modal.innerHTML.includes(expectedLabel),
        `${browserToken} install sheet must include ${expectedLabel} toolbar guidance`
      );
    }
  }
  console.log(
    'PASS: iPadOS 13+ detection, first-visit deferral, desktop Mac exclusion, and CriOS/FxiOS support'
  );

  // 4. Banner uses precached /assets/favicon-192.png without inline onerror
  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.min.js']) {
    await withBundle(
      bundle,
      { readyState: 'complete', initialStorage: { playmaker_cookie_consent: 'granted' } },
      async (ctx) => {
        await ctx.sandbox.FootyUI.renderPWABanner();
        const wrap = ctx.doc.getElementById('fa-pwa-banner-wrap');
        assert.ok(wrap, `${bundle}: banner should render`);
        assert.ok(
          wrap.innerHTML.includes('src="/assets/favicon-192.png"'),
          `${bundle}: banner icon must use precached /assets/favicon-192.png`
        );
        assert.ok(
          !wrap.innerHTML.includes('/assets/favicon.png'),
          `${bundle}: banner must not reference unprecached /assets/favicon.png`
        );
        assert.ok(
          !wrap.innerHTML.includes('onerror='),
          `${bundle}: banner img must not have inline onerror handler`
        );
      }
    );
  }
  console.log('PASS: Banner icon uses precached /assets/favicon-192.png without inline onerror');

  // 5. Prompt dismissal cleanup, double-click guard, and first-visit buffering
  {
    const ctx = runBundle('games/footy-ui.js', {
      readyState: 'complete',
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_pwa_first_visit_utc: '2020-01-01',
      },
    });
    let resolveChoice;
    let promptCalls = 0;
    const fakePromptEvent = {
      preventDefault() {},
      prompt() {
        promptCalls += 1;
      },
      userChoice: new Promise((resolve) => {
        resolveChoice = resolve;
      }),
    };

    ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', fakePromptEvent);
    const wrap = ctx.doc.getElementById('fa-pwa-banner-wrap');
    assert.ok(wrap, 'beforeinstallprompt should render the install banner');

    const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
    const firstClick = installBtn.click();
    // Double-click while userChoice is still pending
    const secondClick = installBtn.click();

    assert.strictEqual(promptCalls, 1, 'Double-click must not invoke prompt() twice');
    assert.strictEqual(
      ctx.doc.getElementById('fa-toast'),
      null,
      'Double-click while prompt is pending must not trigger fallback toast'
    );

    resolveChoice({ outcome: 'dismissed' });
    await Promise.all([firstClick, secondClick]);

    assert.strictEqual(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Dismissed prompt must remove the banner'
    );
    assert.ok(
      ctx.localStorage.getItem('playmaker_pwa_dismissed'),
      'Dismissed prompt must record 7-day dismissal cooldown'
    );

    // Subsequent renderPWABanner call must be suppressed by cooldown
    ctx.sandbox.FootyUI.renderPWABanner();
    assert.strictEqual(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Banner must stay suppressed during 7-day dismissal cooldown'
    );
  }
  {
    // Accepted prompt removes banner without setting dismissal cooldown
    const ctx = runBundle('games/footy-ui.js', {
      readyState: 'complete',
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_pwa_first_visit_utc: '2020-01-01',
      },
    });
    const fakePromptEvent = {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    };
    ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', fakePromptEvent);
    const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
    await installBtn.click();
    assert.strictEqual(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Accepted prompt must remove the banner'
    );
    assert.strictEqual(
      ctx.localStorage.getItem('playmaker_pwa_dismissed'),
      null,
      'Accepted prompt must not set dismissal cooldown'
    );
  }
  console.log('PASS: Prompt dismissal cleanup, accepted flow, and double-click guard');

  // 5b. Bundle-level prompt() throws and prompt()/userChoice rejections show fallback guidance
  {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const bundleRejectionCases = [
        {
          label: 'banner throwing prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              throw new Error('bundle prompt throw');
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'banner rejecting prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              return Promise.reject(new Error('bundle prompt reject'));
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'banner rejecting userChoice',
          makeEvent: () => {
            let rejectChoice;
            const userChoice = new Promise((_resolve, reject) => {
              rejectChoice = reject;
            });
            return {
              preventDefault() {},
              prompt() {
                rejectChoice(new Error('bundle userChoice reject'));
              },
              userChoice,
            };
          },
        },
      ];

      for (const tc of bundleRejectionCases) {
        const ctx = runBundle('games/footy-ui.js', {
          readyState: 'complete',
          initialStorage: {
            playmaker_cookie_consent: 'granted',
            playmaker_pwa_first_visit_utc: '2020-01-01',
          },
        });
        ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', tc.makeEvent());
        const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
        assert.ok(installBtn, `${tc.label}: install button must exist`);

        await installBtn.click();

        const toastContainer = ctx.doc.getElementById('fa-toast-container');
        assert.ok(toastContainer, `${tc.label}: fallback toast container must render`);
        assert.ok(
          toastContainer.children.some(
            (c) => c.textContent && c.textContent.includes('Install App')
          ),
          `${tc.label}: fallback toast item must contain guidance text`
        );
        assert.strictEqual(
          ctx.doc.getElementById('fa-pwa-banner-wrap'),
          null,
          `${tc.label}: banner must be removed`
        );
        assert.strictEqual(
          ctx.localStorage.getItem('playmaker_pwa_dismissed'),
          null,
          `${tc.label}: must not set dismissal cooldown`
        );
      }

      // Manual trigger rejecting userChoice in compiled bundle
      {
        const ctx = runBundle('games/footy-ui.js', { readyState: 'complete' });
        let rejectChoice;
        const userChoice = new Promise((_resolve, reject) => {
          rejectChoice = reject;
        });
        ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', {
          preventDefault() {},
          prompt() {
            rejectChoice(new Error('bundle manual userChoice reject'));
          },
          userChoice,
        });

        const res = await ctx.sandbox.FootyUI.triggerManualPWAInstall({
          entrySource: 'settings_install_row',
        });
        assert.strictEqual(
          res.status,
          'fallback_toast',
          'Bundle manual trigger rejection must resolve to fallback_toast'
        );
        const toastContainer = ctx.doc.getElementById('fa-toast-container');
        assert.ok(
          toastContainer &&
            toastContainer.children.some(
              (c) => c.textContent && c.textContent.includes('Install App')
            ),
          'Bundle manual trigger rejection must render fallback toast'
        );

        // Lock reset: subsequent call must not return busy
        const nextRes = await ctx.sandbox.FootyUI.triggerManualPWAInstall({
          entrySource: 'settings_install_row',
        });
        assert.notStrictEqual(
          nextRes.status,
          'busy',
          'Bundle manual trigger lock must reset after rejection'
        );
      }

      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        unhandled.length,
        0,
        `Bundle rejection tests produced unhandled rejections: ${unhandled.map(String).join('; ')}`
      );
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
  }
  console.log(
    'PASS: Bundle-level prompt() throws and userChoice rejections show fallback guidance'
  );

  // 6. iOS install modal uses themed CSS classes and zero hardcoded inline colors/styles
  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.min.js']) {
    await withBundle(bundle, { readyState: 'complete' }, async (ctx) => {
      await ctx.sandbox.FootyUI.showIOSInstallSheet();
      const modal = ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(modal, `${bundle}: iOS install modal should render`);
      assert.ok(
        !modal.innerHTML.includes('#39ff14'),
        `${bundle}: iOS modal must not hardcode #39ff14`
      );
      assert.ok(
        !modal.innerHTML.includes('rgba(255,255,255'),
        `${bundle}: iOS modal must not hardcode rgba(255,255,255,...)`
      );
      assert.ok(
        !modal.innerHTML.includes('style='),
        `${bundle}: iOS modal must not use inline style attributes`
      );
      for (const cls of [
        'fa-pwa-ios-head',
        'fa-pwa-ios-brand',
        'fa-pwa-ios-title',
        'fa-pwa-ios-desc',
        'fa-pwa-ios-ico',
        'fa-pwa-ios-ico-inline',
        'fa-pwa-ios-done',
      ]) {
        assert.ok(
          modal.innerHTML.includes(cls),
          `${bundle}: iOS modal should include class ${cls}`
        );
      }
    });
  }

  const pwaCss = fs.readFileSync(path.join(ROOT, 'src/footy-ui/css/pwa.css'), 'utf8');
  for (const selector of [
    '.fa-pwa-ios-head',
    '.fa-pwa-ios-brand',
    '.fa-pwa-ios-title',
    '.fa-pwa-ios-desc',
    '.fa-pwa-ios-ico',
    '.fa-pwa-ios-ico-inline',
    '.fa-pwa-ios-done',
  ]) {
    assert.ok(pwaCss.includes(selector), `src/footy-ui/css/pwa.css must define ${selector}`);
  }
  for (const token of ['var(--fa-font-display)', 'var(--fa-text-muted)', 'var(--fa-correct-hex)']) {
    assert.ok(pwaCss.includes(token), `src/footy-ui/css/pwa.css must use ${token}`);
  }
  console.log('PASS: iOS install modal uses themed CSS classes without hardcoded inline colors');

  // 7. Keyboard focus preservation on iOS install sheet close paths & banner dismissal (WCAG 2.2 SC 2.4.3)
  function mountPageLandmarks(ctx, { includeGuessInput }) {
    const header = ctx.doc.createElement('header');
    const headerLink = ctx.doc.createElement('a');
    headerLink.id = 'header-brand-link';
    headerLink.setAttribute('href', '/');
    header.appendChild(headerLink);
    ctx.doc.body.appendChild(header);

    const main = ctx.doc.createElement('main');
    if (includeGuessInput) {
      const guessInput = ctx.doc.createElement('input');
      guessInput.id = 'guess-input';
      main.appendChild(guessInput);
    } else {
      const hubCta = ctx.doc.createElement('a');
      hubCta.id = 'fa-hub-next-game-cta';
      hubCta.setAttribute('href', '/games/more_or_less.html');
      main.appendChild(hubCta);
    }
    ctx.doc.body.appendChild(main);
    return {
      expectedFallbackId: includeGuessInput ? 'guess-input' : 'fa-hub-next-game-cta',
    };
  }

  const iosUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.min.js']) {
    for (const includeGuessInput of [true, false]) {
      const pageLabel = includeGuessInput ? 'game page' : 'hub page';
      for (const closeAction of ['escape', 'close-btn', 'done-btn', 'banner-close']) {
        await withBundle(
          bundle,
          {
            userAgent: iosUa,
            readyState: 'complete',
            initialStorage: { playmaker_cookie_consent: 'granted' },
          },
          async (ctx) => {
            const { expectedFallbackId } = mountPageLandmarks(ctx, { includeGuessInput });

            await ctx.sandbox.FootyUI.renderPWABanner();
            assert.ok(
              ctx.doc.getElementById('fa-pwa-banner-wrap'),
              `${bundle}: banner should render`
            );

            if (closeAction === 'banner-close') {
              const closeBtn = ctx.doc.getElementById('fa-pwa-btn-close');
              closeBtn.focus();
              await closeBtn.click();
            } else {
              const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
              installBtn.focus();
              await installBtn.click();
              assert.ok(
                ctx.doc.getElementById('fa-pwa-ios-modal'),
                `${bundle} (${pageLabel}): iOS modal should open`
              );

              if (closeAction === 'escape') {
                ctx.doc.dispatchEvent('keydown', { key: 'Escape' });
              } else if (closeAction === 'close-btn') {
                const modalClose = ctx.doc.getElementById('fa-pwa-ios-close');
                modalClose.focus();
                await modalClose.click();
              } else if (closeAction === 'done-btn') {
                const modalDone = ctx.doc.getElementById('fa-pwa-ios-done');
                modalDone.focus();
                await modalDone.click();
              }
            }

            assert.strictEqual(
              ctx.doc.getElementById('fa-pwa-banner-wrap'),
              null,
              `${bundle} (${pageLabel}, ${closeAction}): banner should be removed`
            );
            assert.strictEqual(
              ctx.doc.getElementById('fa-pwa-ios-modal'),
              null,
              `${bundle} (${pageLabel}, ${closeAction}): iOS modal should be removed`
            );
            assert.notStrictEqual(
              ctx.doc.activeElement,
              ctx.doc.body,
              `${bundle} (${pageLabel}, ${closeAction}): focus must never drop to document.body`
            );
            assert.strictEqual(
              ctx.doc.activeElement && ctx.doc.activeElement.id,
              expectedFallbackId,
              `${bundle} (${pageLabel}, ${closeAction}): focus should move to #${expectedFallbackId}`
            );
          }
        );
      }
    }
  }

  // Edge case: showIOSInstallSheet opened from a surviving external trigger restores focus to it
  {
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: iosUa,
      readyState: 'complete',
      initialStorage: { playmaker_cookie_consent: 'granted' },
    });
    mountPageLandmarks(ctx, { includeGuessInput: true });
    const externalTrigger = ctx.doc.createElement('button');
    externalTrigger.id = 'external-install-trigger';
    ctx.doc.body.appendChild(externalTrigger);
    ctx.sandbox.FootyUI.renderPWABanner();

    externalTrigger.focus();
    ctx.sandbox.FootyUI.showIOSInstallSheet();
    ctx.doc.dispatchEvent('keydown', { key: 'Escape' });

    assert.strictEqual(
      ctx.doc.activeElement,
      externalTrigger,
      'Closing iOS sheet opened from surviving external trigger should restore focus to that trigger'
    );
  }

  // Edge case: showIOSInstallSheet opened with no surviving trigger (activeElement === body) falls back safely
  {
    await withBundle(
      'games/footy-shell.min.js',
      { userAgent: iosUa, readyState: 'complete' },
      async (ctx) => {
        mountPageLandmarks(ctx, { includeGuessInput: false });
        ctx.doc.activeElement = ctx.doc.body;
        await ctx.sandbox.FootyUI.showIOSInstallSheet();
        ctx.doc.dispatchEvent('keydown', { key: 'Escape' });

        assert.notStrictEqual(
          ctx.doc.activeElement,
          ctx.doc.body,
          'Closing iOS sheet with no surviving trigger must not leave focus on document.body'
        );
        assert.strictEqual(
          ctx.doc.activeElement && ctx.doc.activeElement.id,
          'fa-hub-next-game-cta',
          'Closing iOS sheet with no surviving trigger should move focus to hub fallback control'
        );
      }
    );
  }

  // Edge case: accepted native prompt transfers focus when install button held focus
  {
    const ctx = runBundle('games/footy-ui.js', {
      readyState: 'complete',
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_pwa_first_visit_utc: '2020-01-01',
      },
    });
    mountPageLandmarks(ctx, { includeGuessInput: true });
    const fakePromptEvent = {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    };
    ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', fakePromptEvent);
    const installBtn = ctx.doc.getElementById('fa-pwa-btn-install');
    installBtn.focus();
    await installBtn.click();
    assert.strictEqual(
      ctx.doc.activeElement && ctx.doc.activeElement.id,
      'guess-input',
      'Accepted install prompt should transfer focus to #guess-input when banner held focus'
    );
  }

  // Edge case: appinstalled does not steal focus when focus is elsewhere on the page
  {
    const ctx = runBundle('games/footy-ui.js', {
      readyState: 'complete',
      initialStorage: { playmaker_cookie_consent: 'granted' },
    });
    mountPageLandmarks(ctx, { includeGuessInput: true });
    const headerLink = ctx.doc.getElementById('header-brand-link');
    ctx.sandbox.FootyUI.renderPWABanner();
    headerLink.focus();
    ctx.sandbox.dispatchWindowEvent('appinstalled');
    assert.strictEqual(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'appinstalled should remove banner'
    );
    assert.strictEqual(
      ctx.doc.activeElement,
      headerLink,
      'appinstalled must not steal focus when focus is outside the banner'
    );
  }

  console.log(
    'PASS: Keyboard focus preserved across iOS sheet close paths, banner dismissal, accepted prompt, and appinstalled'
  );

  // 8. Cold boot must NOT eagerly import games/chunks/pwa-*.js on desktop, standalone, or dismissed sessions;
  //    must defer iOS/iPadOS until the 2500ms timer fires; and must load pwa.js on eligible beforeinstallprompt
  {
    const { spawnSync } = require('child_process');

    // Verify source entrypoints do not eagerly call loadPwa() on boot and sw.js omits pwa-*.js
    for (const rel of ['src/footy-ui/js/shell.js', 'src/footy-ui/js/index.js']) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.strictEqual(
        /loadPwa\(\)\s*\.then\(\(m\)\s*=>\s*m\.initPWAInstall\(true\)\)/.test(src),
        false,
        `${rel}: must not unconditionally call loadPwa() on boot`
      );
    }
    const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.strictEqual(
      /chunks\/pwa-[A-Z0-9]+\.js/.test(swSrc),
      false,
      'sw.js must not precache games/chunks/pwa-*.js'
    );

    function runIsolatedEsmPwaScenario(bundleRelPath, scenarioOpts) {
      const entryUrl = pathToFileURL(path.join(ROOT, bundleRelPath)).href;
      const hookSource = `
        export async function resolve(specifier, context, nextResolve) {
          const res = await nextResolve(specifier, context);
          if (/\\/chunks\\/pwa-[^/]+\\.js/.test(res.url)) {
            process.stderr.write('__PWA_CHUNK_IMPORT__:' + res.url + '\\n');
          }
          return res;
        }
      `;
      const hookUrl = `data:text/javascript,${encodeURIComponent(hookSource)}`;
      const runner = `
        import { register } from 'node:module';
        register(${JSON.stringify(hookUrl)});
        const opts = JSON.parse(process.argv[1]);
        const store = { ...(opts.storage || {}) };
        const localStorage = {
          getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
          setItem: (k, v) => { store[k] = String(v); },
          removeItem: (k) => { delete store[k]; },
        };
        const sessionStore = {};
        const sessionStorage = {
          getItem: (k) => (Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : null),
          setItem: (k, v) => { sessionStore[k] = String(v); },
          removeItem: (k) => { delete sessionStore[k]; },
        };
        const windowListeners = {};
        const timeouts = [];
        const bodyChildren = [];
        const virtualElements = new Map();
        const makeEl = (tag, id = '') => ({
          tagName: String(tag || 'DIV').toUpperCase(),
          id,
          className: '',
          _innerHTML: '',
          style: {},
          dataset: {},
          attributes: {},
          listeners: {},
          children: [],
          parentNode: null,
          isConnected: false,
          classList: { _s: new Set(), add(...c) { c.forEach((x) => this._s.add(x)); }, remove(...c) { c.forEach((x) => this._s.delete(x)); }, contains(c) { return this._s.has(c); } },
          set innerHTML(val) {
            this._innerHTML = String(val);
            const idRe = /id="([^"]+)"/g;
            let m;
            while ((m = idRe.exec(this._innerHTML)) !== null) {
              if (!virtualElements.has(m[1])) virtualElements.set(m[1], makeEl('button', m[1]));
            }
          },
          get innerHTML() { return this._innerHTML; },
          setAttribute(n, v) { this.attributes[n] = String(v); },
          getAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attributes, n) ? this.attributes[n] : null; },
          appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
          addEventListener(t, fn, o) { (this.listeners[t] ||= []).push({ fn, o }); },
          removeEventListener(t, fn) { if (this.listeners[t]) this.listeners[t] = this.listeners[t].filter((x) => x.fn !== fn); },
          async click() { for (const x of [...(this.listeners.click || [])]) await x.fn({ target: this, preventDefault() {}, stopPropagation() {} }); },
          querySelector(sel) { return sel?.startsWith('#') ? virtualElements.get(sel.slice(1)) || null : null; },
          querySelectorAll() { return []; },
          focus() {},
          remove() {
            const idx = bodyChildren.indexOf(this);
            if (idx !== -1) bodyChildren.splice(idx, 1);
            const idRe = /id="([^"]+)"/g;
            let m;
            while ((m = idRe.exec(this._innerHTML)) !== null) virtualElements.delete(m[1]);
          },
        });
        const doc = {
          readyState: 'complete',
          referrer: opts.referrer || '',
          activeElement: null,
          documentElement: { lang: 'en', style: { setProperty() {} }, setAttribute() {}, classList: { add() {}, remove() {}, contains: () => false } },
          head: { appendChild() {} },
          body: {
            children: bodyChildren,
            appendChild(el) { el.parentNode = doc.body; bodyChildren.push(el); return el; },
            querySelectorAll: () => [],
            classList: { add() {}, remove() {}, contains: () => false },
          },
          scripts: [],
          currentScript: null,
          addEventListener() {},
          removeEventListener() {},
          createElement: (t) => makeEl(t),
          getElementById: (id) => bodyChildren.find((n) => n.id === id) || virtualElements.get(id) || null,
          querySelector: (sel) => (sel?.startsWith('#') ? doc.getElementById(sel.slice(1)) : null),
          querySelectorAll: () => [],
        };
        const dataLayer = [];
        const fetchCalls = [];
        const mockWin = {
          document: doc,
          localStorage,
          sessionStorage,
          location: { hostname: 'playmaker.best', pathname: opts.pathname || '/', search: '', hash: '', origin: 'https://playmaker.best', href: 'https://playmaker.best' + (opts.pathname || '/') },
          history: { replaceState() {} },
          dataLayer,
          matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' ? Boolean(opts.standaloneMedia) : false, addEventListener() {}, removeEventListener() {} }),
          addEventListener(t, fn, o) { (windowListeners[t] ||= []).push({ fn, o }); },
          removeEventListener(t, fn) { if (windowListeners[t]) windowListeners[t] = windowListeners[t].filter((x) => x.fn !== fn); },
          setTimeout(fn, delay) { const id = timeouts.length + 1; timeouts.push({ id, fn, delay }); return id; },
          clearTimeout() {},
        };
        const dispatchWin = (t, ev = {}) => {
          for (const x of [...(windowListeners[t] || [])]) {
            x.fn(ev);
            if (x.o?.once) mockWin.removeEventListener(t, x.fn);
          }
        };
        globalThis.window = mockWin;
        globalThis.self = mockWin;
        globalThis.document = doc;
        globalThis.localStorage = localStorage;
        globalThis.sessionStorage = sessionStorage;
        globalThis.location = mockWin.location;
        globalThis.history = mockWin.history;
        globalThis.dataLayer = dataLayer;
        globalThis.matchMedia = mockWin.matchMedia;
        globalThis.addEventListener = mockWin.addEventListener;
        globalThis.removeEventListener = mockWin.removeEventListener;
        const realSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = mockWin.setTimeout;
        globalThis.clearTimeout = mockWin.clearTimeout;
        globalThis.fetch = (url, init) => {
          fetchCalls.push({ url, body: init?.body || '' });
          return Promise.resolve({ ok: true, text: () => Promise.resolve('{}'), json: () => Promise.resolve({}) });
        };
        const flush = async () => {
          for (let i = 0; i < 6; i++) await Promise.resolve();
          await new Promise((r) => realSetTimeout(r, 30));
        };
        const waitFor = async (predicate, timeoutMs = 1500) => {
          const deadline = Date.now() + timeoutMs;
          while (!predicate() && Date.now() < deadline) {
            await new Promise((r) => realSetTimeout(r, 10));
          }
          for (let i = 0; i < 6; i++) await Promise.resolve();
        };
        Object.defineProperty(globalThis, 'navigator', {
          value: {
            language: 'en-US',
            userAgent: opts.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
            maxTouchPoints: opts.maxTouchPoints ?? 0,
            standalone: Boolean(opts.navigatorStandalone),
            serviceWorker: { register: () => Promise.resolve({}) },
          },
          configurable: true,
          writable: true,
        });

        let bufferedPreventedSync = false;
        let bufferedPromptCalls = 0;
        if (opts.headBuffer) {
          const b = (mockWin.__faPwaBuffer = {
            prompt: null,
            installed: false,
            onPrompt(e) {
              e.preventDefault();
              b.prompt = e;
            },
            onInstalled() {
              b.installed = true;
              b.prompt = null;
            },
          });
          mockWin.addEventListener('beforeinstallprompt', b.onPrompt);
          mockWin.addEventListener('appinstalled', b.onInstalled);
          if (opts.headBuffer.type === 'beforeinstallprompt') {
            const earlyEv = {
              preventDefault() {
                bufferedPreventedSync = true;
              },
              prompt() {
                bufferedPromptCalls += 1;
              },
              userChoice: Promise.resolve({ outcome: opts.headBuffer.outcome || 'accepted' }),
            };
            dispatchWin('beforeinstallprompt', earlyEv);
          } else if (opts.headBuffer.type === 'appinstalled') {
            dispatchWin('beforeinstallprompt', {
              preventDefault() {
                bufferedPreventedSync = true;
              },
              prompt() {
                bufferedPromptCalls += 1;
              },
              userChoice: Promise.resolve({ outcome: 'accepted' }),
            });
            dispatchWin('appinstalled');
          }
        }

        await import(${JSON.stringify(entryUrl)});
        if (opts.headBuffer?.type === 'beforeinstallprompt') {
          await waitFor(() => Boolean(doc.getElementById('fa-pwa-banner-wrap')));
        }
        await flush();

        const countInstalledEvents = () => {
          mockWin.FootyUI?.flushAnalyticsBatch?.({ useBeacon: false });
          return fetchCalls.reduce(
            (acc, c) => acc + (String(c.body).match(/pwa_installed_success/g) || []).length,
            0
          );
        };

        const result = {
          hasBannerAfterBoot: Boolean(doc.getElementById('fa-pwa-banner-wrap')),
          bannerCountAfterBoot: bodyChildren.filter((n) => n.id === 'fa-pwa-banner-wrap').length,
          hasBufferAfterBoot: Object.prototype.hasOwnProperty.call(mockWin, '__faPwaBuffer'),
          bufferedPreventedSync,
          beforeinstallpromptListenerCount: (windowListeners.beforeinstallprompt || []).length,
          appinstalledListenerCount: (windowListeners.appinstalled || []).length,
          has2500Timer: timeouts.some((t) => t.delay === 2500),
          preventedSync: false,
          hasBannerAfterAction: false,
          hasBannerAfterInstallClick: false,
          dismissedKeyAfterClick: null,
          promptCalls: bufferedPromptCalls,
          installedTracked: false,
          installedTrackedCount: 0,
        };

        if (opts.action === 'beforeinstallprompt-accepted' || opts.action === 'beforeinstallprompt-dismissed') {
          const outcome = opts.action.endsWith('accepted') ? 'accepted' : 'dismissed';
          let prevented = false;
          const ev = {
            preventDefault() { prevented = true; },
            prompt() { result.promptCalls += 1; },
            userChoice: Promise.resolve({ outcome }),
          };
          dispatchWin('beforeinstallprompt', ev);
          result.preventedSync = prevented;
          await waitFor(() => Boolean(doc.getElementById('fa-pwa-banner-wrap')));
          result.hasBannerAfterAction = Boolean(doc.getElementById('fa-pwa-banner-wrap'));
          const btn = doc.getElementById('fa-pwa-btn-install');
          if (btn) await btn.click();
          await waitFor(() => !doc.getElementById('fa-pwa-banner-wrap'));
          result.hasBannerAfterInstallClick = Boolean(doc.getElementById('fa-pwa-banner-wrap'));
          result.dismissedKeyAfterClick = localStorage.getItem('playmaker_pwa_dismissed');
        } else if (opts.action === 'click-install-buffered') {
          const btn = doc.getElementById('fa-pwa-btn-install');
          if (btn) await btn.click();
          await waitFor(() => !doc.getElementById('fa-pwa-banner-wrap'));
          result.promptCalls = bufferedPromptCalls;
          result.hasBannerAfterInstallClick = Boolean(doc.getElementById('fa-pwa-banner-wrap'));
          result.dismissedKeyAfterClick = localStorage.getItem('playmaker_pwa_dismissed');
          result.beforeinstallpromptListenerCount = (windowListeners.beforeinstallprompt || []).length;
          result.appinstalledListenerCount = (windowListeners.appinstalled || []).length;
        } else if (opts.action === 'run-ios-timer') {
          const timer = timeouts.find((t) => t.delay === 2500);
          if (timer) timer.fn();
          await waitFor(() => Boolean(doc.getElementById('fa-pwa-banner-wrap')));
          result.hasBannerAfterAction = Boolean(doc.getElementById('fa-pwa-banner-wrap'));
        } else if (opts.action === 'appinstalled') {
          dispatchWin('appinstalled');
          await flush();
          result.installedTrackedCount = countInstalledEvents();
          result.installedTracked = result.installedTrackedCount > 0;
        } else if (opts.action === 'flush-analytics') {
          result.installedTrackedCount = countInstalledEvents();
          result.installedTracked = result.installedTrackedCount > 0;
        }

        process.stdout.write(JSON.stringify(result));
      `;

      const res = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', runner, JSON.stringify(scenarioOpts)],
        { cwd: ROOT, encoding: 'utf8' }
      );
      assert.strictEqual(
        res.status,
        0,
        `Isolated ESM PWA scenario failed for ${bundleRelPath} (${JSON.stringify(scenarioOpts)}):\n${res.stdout}\n${res.stderr}`
      );
      const pwaImports = (res.stderr || '')
        .split('\n')
        .filter((line) => line.startsWith('__PWA_CHUNK_IMPORT__:'));
      return { data: JSON.parse(res.stdout), pwaImports };
    }

    const ipadOSUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

    for (const bundle of ['games/footy-ui.min.js', 'games/footy-shell.min.js']) {
      // (a) Cold boot on desktop, standalone, and dismissed sessions must NOT import pwa-*.js
      for (const [label, opts] of [
        ['desktop', {}],
        ['standalone', { standaloneMedia: true, userAgent: iosUa }],
        [
          'dismissed',
          { storage: { playmaker_pwa_dismissed: String(Date.now()) }, userAgent: iosUa },
        ],
      ]) {
        const { data, pwaImports } = runIsolatedEsmPwaScenario(bundle, opts);
        assert.strictEqual(
          pwaImports.length,
          0,
          `${bundle} (${label}): cold boot must trigger 0 pwa-*.js dynamic imports, got ${pwaImports.length}`
        );
        assert.strictEqual(
          data.hasBannerAfterBoot,
          false,
          `${bundle} (${label}): no banner on boot`
        );
        assert.strictEqual(data.has2500Timer, false, `${bundle} (${label}): no 2500ms iOS timer`);
      }

      // (b) appinstalled without prior beforeinstallprompt tracks telemetry without importing pwa-*.js
      {
        const { data, pwaImports } = runIsolatedEsmPwaScenario(bundle, {
          storage: { playmaker_cookie_consent: 'granted' },
          action: 'appinstalled',
        });
        assert.strictEqual(
          pwaImports.length,
          0,
          `${bundle} (appinstalled): must not load pwa-*.js`
        );
        assert.strictEqual(
          data.installedTracked,
          true,
          `${bundle} (appinstalled): must track pwa_installed_success`
        );
      }

      // (c) Eligible beforeinstallprompt calls preventDefault() synchronously, loads pwa.js, renders banner, and completes accepted/dismissed userChoice
      for (const outcome of ['accepted', 'dismissed']) {
        const { data, pwaImports } = runIsolatedEsmPwaScenario(bundle, {
          storage: {
            playmaker_cookie_consent: 'granted',
            playmaker_pwa_first_visit_utc: '2020-01-01',
          },
          action: `beforeinstallprompt-${outcome}`,
        });
        assert.strictEqual(
          data.preventedSync,
          true,
          `${bundle} (${outcome}): must call preventDefault() synchronously`
        );
        assert.strictEqual(
          pwaImports.length,
          1,
          `${bundle} (${outcome}): must lazily import pwa-*.js once`
        );
        assert.strictEqual(
          data.hasBannerAfterAction,
          true,
          `${bundle} (${outcome}): must render #fa-pwa-banner-wrap`
        );
        assert.strictEqual(
          data.promptCalls,
          1,
          `${bundle} (${outcome}): clicking Install must invoke prompt()`
        );
        assert.strictEqual(
          data.hasBannerAfterInstallClick,
          false,
          `${bundle} (${outcome}): banner must be removed after ${outcome}`
        );
        if (outcome === 'dismissed') {
          assert.ok(data.dismissedKeyAfterClick, `${bundle} (dismissed): must set 7-day cooldown`);
        } else {
          assert.strictEqual(
            data.dismissedKeyAfterClick,
            null,
            `${bundle} (accepted): must not set cooldown`
          );
        }
      }

      // (d) Eligible iOS Safari and iPadOS schedule 2500ms timer without eagerly importing pwa.js, then load pwa.js when timer fires
      for (const [label, opts] of [
        [
          'iOS Safari',
          {
            userAgent: iosUa,
            storage: {
              playmaker_cookie_consent: 'granted',
              playmaker_pwa_first_visit_utc: '2020-01-01',
            },
          },
        ],
        [
          'iPadOS touch Mac',
          {
            userAgent: ipadOSUa,
            maxTouchPoints: 5,
            storage: {
              playmaker_cookie_consent: 'granted',
              playmaker_pwa_first_visit_utc: '2020-01-01',
            },
          },
        ],
      ]) {
        const cold = runIsolatedEsmPwaScenario(bundle, opts);
        assert.strictEqual(
          cold.pwaImports.length,
          0,
          `${bundle} (${label}): cold boot must NOT eagerly import pwa-*.js before 2500ms timer fires`
        );
        assert.strictEqual(
          cold.data.has2500Timer,
          true,
          `${bundle} (${label}): must schedule 2500ms timer`
        );

        const afterTimer = runIsolatedEsmPwaScenario(bundle, { ...opts, action: 'run-ios-timer' });
        assert.strictEqual(
          afterTimer.pwaImports.length,
          1,
          `${bundle} (${label}): running 2500ms timer must load pwa-*.js`
        );
        assert.strictEqual(
          afterTimer.data.hasBannerAfterAction,
          true,
          `${bundle} (${label}): running 2500ms timer must render #fa-pwa-banner-wrap`
        );
      }

      // (e) 3-stage handoff: pre-populated window.__faPwaBuffer with buffered beforeinstallprompt -> initPwaBoot() -> lazy pwa-*.js
      for (const outcome of ['accepted', 'dismissed']) {
        const { data, pwaImports } = runIsolatedEsmPwaScenario(bundle, {
          storage: {
            playmaker_cookie_consent: 'granted',
            playmaker_pwa_first_visit_utc: '2020-01-01',
          },
          headBuffer: { type: 'beforeinstallprompt', outcome },
          action: 'click-install-buffered',
        });
        assert.strictEqual(
          data.bufferedPreventedSync,
          true,
          `${bundle} (buffered beforeinstallprompt ${outcome}): head shim must call preventDefault() synchronously`
        );
        assert.strictEqual(
          data.hasBufferAfterBoot,
          false,
          `${bundle} (buffered beforeinstallprompt ${outcome}): initPwaBoot() must delete window.__faPwaBuffer on handoff`
        );
        assert.strictEqual(
          pwaImports.length,
          1,
          `${bundle} (buffered beforeinstallprompt ${outcome}): must lazily import pwa-*.js exactly once`
        );
        assert.strictEqual(
          data.hasBannerAfterBoot,
          true,
          `${bundle} (buffered beforeinstallprompt ${outcome}): must render #fa-pwa-banner-wrap after draining buffer`
        );
        assert.strictEqual(
          data.bannerCountAfterBoot,
          1,
          `${bundle} (buffered beforeinstallprompt ${outcome}): must render #fa-pwa-banner-wrap once`
        );
        assert.strictEqual(
          data.beforeinstallpromptListenerCount,
          1,
          `${bundle} (buffered beforeinstallprompt ${outcome}): must leave exactly 1 beforeinstallprompt listener after shim detach`
        );
        assert.strictEqual(
          data.appinstalledListenerCount,
          1,
          `${bundle} (buffered beforeinstallprompt ${outcome}): must leave exactly 1 appinstalled listener after shim detach`
        );
        assert.strictEqual(
          data.promptCalls,
          1,
          `${bundle} (buffered beforeinstallprompt ${outcome}): clicking Install must invoke buffered prompt() once`
        );
        assert.strictEqual(
          data.hasBannerAfterInstallClick,
          false,
          `${bundle} (buffered beforeinstallprompt ${outcome}): banner must be removed after ${outcome}`
        );
        if (outcome === 'dismissed') {
          assert.ok(
            data.dismissedKeyAfterClick,
            `${bundle} (buffered beforeinstallprompt dismissed): must set 7-day cooldown`
          );
        } else {
          assert.strictEqual(
            data.dismissedKeyAfterClick,
            null,
            `${bundle} (buffered beforeinstallprompt accepted): must not set cooldown`
          );
        }
      }

      // (f) 3-stage handoff: pre-populated window.__faPwaBuffer with buffered appinstalled -> initPwaBoot() suppresses pwa-*.js & banner, tracks once
      {
        const { data, pwaImports } = runIsolatedEsmPwaScenario(bundle, {
          storage: { playmaker_cookie_consent: 'granted' },
          headBuffer: { type: 'appinstalled' },
          action: 'flush-analytics',
        });
        assert.strictEqual(
          data.hasBufferAfterBoot,
          false,
          `${bundle} (buffered appinstalled): initPwaBoot() must delete window.__faPwaBuffer on handoff`
        );
        assert.strictEqual(
          pwaImports.length,
          0,
          `${bundle} (buffered appinstalled): must not import pwa-*.js`
        );
        assert.strictEqual(
          data.hasBannerAfterBoot,
          false,
          `${bundle} (buffered appinstalled): must suppress #fa-pwa-banner-wrap`
        );
        assert.strictEqual(
          data.installedTrackedCount,
          1,
          `${bundle} (buffered appinstalled): must track pwa_installed_success exactly once`
        );
        assert.strictEqual(
          data.beforeinstallpromptListenerCount,
          1,
          `${bundle} (buffered appinstalled): must leave exactly 1 beforeinstallprompt listener after shim detach`
        );
        assert.strictEqual(
          data.appinstalledListenerCount,
          1,
          `${bundle} (buffered appinstalled): must leave exactly 1 appinstalled listener after shim detach`
        );
      }
    }

    console.log(
      'PASS: Cold boot defers pwa-*.js across desktop/standalone/dismissed/iOS, lazily loads on eligible beforeinstallprompt/2500ms iOS timer, and drains 3-stage __faPwaBuffer handoff'
    );
  }

  // 9. iOS boot calls initPWAInstall(true), respects open #result-modal & #fa-cookie-consent-banner, and mounts after footy:dialog-change
  {
    const pwaBufSrc = fs.readFileSync(
      path.join(ROOT, 'src/footy-ui/js/pwa-prompt-buffer.js'),
      'utf8'
    );
    assert.ok(
      pwaBufSrc.includes("_pwaCall('initPWAInstall', true)"),
      'pwa-prompt-buffer.js _schedulePwaBoot must call initPWAInstall on iOS boot'
    );
    assert.strictEqual(
      pwaBufSrc.includes("_pwaCall('renderPWABanner')"),
      false,
      'pwa-prompt-buffer.js must not bypass initPWAInstall with renderPWABanner on iOS boot'
    );

    // On iOS with #result-modal open, 2500ms boot timer defers banner until modal closes + footy:dialog-change
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: iosUa,
      readyState: 'complete',
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_pwa_first_visit_utc: '2020-01-01',
      },
    });
    const resultModal = ctx.doc.createElement('div');
    resultModal.id = 'result-modal';
    ctx.doc.body.appendChild(resultModal);

    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.ok(bannerTimer, 'iOS boot should schedule 2500ms timer');
    bannerTimer.fn();
    assert.strictEqual(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'iOS boot must NOT mount #fa-pwa-banner-wrap while #result-modal is open'
    );

    // Close #result-modal and dispatch footy:dialog-change -> settle timer mounts banner
    resultModal.classList.add('hidden');
    ctx.sandbox.dispatchWindowEvent('footy:dialog-change');
    const settleTimer = ctx.timeouts.find((t) => t.delay === 300);
    assert.ok(settleTimer, 'footy:dialog-change should schedule settle timer for queued banner');
    settleTimer.fn();
    assert.ok(
      ctx.doc.getElementById('fa-pwa-banner-wrap'),
      'Queued PWA banner must mount cleanly after #result-modal closes'
    );

    // Cookie consent banner open also suppresses #fa-pwa-banner-wrap
    const ctxConsent = runBundle('games/footy-ui.js', {
      userAgent: iosUa,
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    assert.ok(
      ctxConsent.doc.getElementById('fa-cookie-consent-banner'),
      'Fresh consent state should render #fa-cookie-consent-banner'
    );
    const consentTimer = ctxConsent.timeouts.find((t) => t.delay === 2500);
    assert.ok(consentTimer, 'iOS boot timer should be scheduled');
    consentTimer.fn();
    assert.strictEqual(
      ctxConsent.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      '#fa-pwa-banner-wrap must not mount while #fa-cookie-consent-banner is open'
    );
    console.log(
      'PASS: iOS boot routes through initPWAInstall(true), defers over open modals/consent banner, and mounts after footy:dialog-change'
    );
  }

  // 11. PT-BR lazy loading of footy-i18n-modals.pt.min.js before mounting PWA banner / iOS sheet
  {
    const ptShellSrc = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-i18n-shell.pt.min.js'),
      'utf8'
    );
    const ptModalsSrc = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-i18n-modals.pt.min.js'),
      'utf8'
    );
    const shellCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
    const runPtPwaLazyScenario = ({ online = true, failScript = false } = {}) => {
      const appendedScripts = [];
      const shellScriptTag = {
        getAttribute: (k) => (k === 'src' ? '../games/footy-i18n-shell.pt.min.js?v=162' : null),
      };
      const ctx = createPwaSandbox({
        userAgent: iosUa,
        readyState: 'complete',
        initialStorage: {
          playmaker_cookie_consent: 'granted',
          playmaker_pwa_first_visit_utc: '2020-01-01',
        },
      });
      const { sandbox, doc } = ctx;
      sandbox.location.pathname = '/pt/';
      sandbox.navigator.onLine = online;
      sandbox.HTMLScriptElement = function HTMLScriptElement() {};
      doc.documentElement.lang = 'pt-BR';
      const origQs = doc.querySelector.bind(doc);
      doc.querySelector = (sel) =>
        sel === 'script[src*="i18n-shell."]' ? shellScriptTag : origQs(sel);
      const origHeadAppend = doc.head.appendChild.bind(doc.head);
      doc.head.appendChild = (el) => {
        const res = origHeadAppend(el);
        if (el && el.tagName === 'SCRIPT' && el.src) {
          appendedScripts.push(el.src);
          Promise.resolve().then(() => {
            if (!failScript && el.src.includes('footy-i18n-modals.pt.min.js')) {
              vm.runInContext(ptModalsSrc, sandbox);
              el.onload?.();
            } else {
              el.onerror?.();
            }
          });
        }
        return res;
      };
      vm.createContext(sandbox);
      vm.runInContext(ptShellSrc, sandbox);
      vm.runInContext(shellCode, sandbox, { filename: 'games/footy-shell.js' });
      return { ctx, appendedScripts };
    };

    // Online: lazy-loads footy-i18n-modals.pt.min.js and mounts Portuguese banner + iOS sheet
    const { ctx, appendedScripts } = runPtPwaLazyScenario({ online: true, failScript: false });
    ctx.sandbox.FootyUI.renderPWABanner();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(
      appendedScripts.some((s) => s.includes('footy-i18n-modals.pt.min.js')),
      `Expected pwa.js to lazy-load footy-i18n-modals.pt.min.js, got: ${JSON.stringify(appendedScripts)}`
    );
    const banner = ctx.doc.getElementById('fa-pwa-banner-wrap');
    assert.ok(banner, 'PT-BR PWA banner must mount after modal i18n loads');
    assert.ok(
      banner.innerHTML.includes('Instale para quizzes diários instantâneos e sequências!'),
      `PT-BR PWA banner must render Portuguese description, got: ${banner.innerHTML}`
    );
    assert.ok(
      banner.innerHTML.includes('Instalar'),
      'PT-BR PWA banner must render Portuguese install button'
    );

    ctx.sandbox.FootyUI.showIOSInstallSheet({ fromManual: true });
    await new Promise((r) => setTimeout(r, 20));
    const iosSheet = ctx.doc.getElementById('fa-pwa-ios-modal');
    assert.ok(iosSheet, 'PT-BR iOS install sheet must mount');
    assert.ok(
      iosSheet.innerHTML.includes('Instalar Playmaker') &&
        iosSheet.innerHTML.includes('Adicionar à Tela de Início') &&
        iosSheet.innerHTML.includes('Entendi!'),
      `PT-BR iOS sheet must render Portuguese copy, got: ${iosSheet.innerHTML}`
    );

    // Offline: does not block or throw when navigator.onLine === false
    const offlineRun = runPtPwaLazyScenario({ online: false });
    offlineRun.ctx.sandbox.FootyUI.renderPWABanner();
    assert.strictEqual(
      offlineRun.appendedScripts.length,
      0,
      'Offline mode must not attempt to fetch footy-i18n-modals script'
    );
    assert.ok(
      offlineRun.ctx.doc.getElementById('fa-pwa-banner-wrap'),
      'Offline mode must still mount PWA banner synchronously without blocking'
    );

    // Script load failure: resolves safely and still mounts banner without throwing
    const failRun = runPtPwaLazyScenario({ online: true, failScript: true });
    failRun.ctx.sandbox.FootyUI.renderPWABanner();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(
      failRun.ctx.doc.getElementById('fa-pwa-banner-wrap'),
      'Script load error must fall back safely and still mount PWA banner'
    );

    console.log(
      'PASS: PT-BR PWA lazy-loads footy-i18n-modals.pt.min.js before mounting and falls back safely offline/on error'
    );
  }

  // 12. Manual PWA install from #fa-settings-modal does not queue or mount auto-banners on modal close
  {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';

    const flushBundleTimers = (ctx) => {
      for (const t of [...ctx.timeouts]) {
        if (!t.cleared && !t.fired && (t.delay === 300 || t.delay === 2500)) {
          t.fired = true;
          t.fn();
        }
      }
    };

    const makePromptEvent = (outcome) => {
      if (outcome === 'rejected') {
        return {
          preventDefault() {},
          prompt() {
            return Promise.reject(new Error('bundle manual prompt rejected'));
          },
          userChoice: Promise.resolve({ outcome: 'dismissed' }),
        };
      }
      return {
        preventDefault() {},
        prompt() {
          return Promise.resolve();
        },
        userChoice: Promise.resolve({ outcome }),
      };
    };

    // 12a. Cold and warm manual installs across Android and Desktop in compiled bundle
    for (const [platformLabel, userAgent] of [
      ['Android', androidUa],
      ['Desktop', desktopUa],
    ]) {
      for (const mode of ['cold', 'warm']) {
        for (const outcome of ['accepted', 'dismissed', 'rejected']) {
          const ctx = runBundle('games/footy-ui.js', {
            userAgent,
            readyState: 'complete',
            initialStorage: {
              playmaker_cookie_consent: 'granted',
              playmaker_pwa_first_visit_utc: '2020-01-01',
            },
          });
          const settingsModal = ctx.doc.createElement('div');
          settingsModal.id = 'fa-settings-modal';
          ctx.doc.body.appendChild(settingsModal);

          if (mode === 'cold') {
            ctx.sandbox.__faPwaBuffer = {
              prompt: makePromptEvent(outcome),
              installed: false,
              onPrompt: null,
              onInstalled: null,
            };
          } else {
            ctx.sandbox.dispatchWindowEvent('beforeinstallprompt', makePromptEvent(outcome));
            assert.strictEqual(
              ctx.doc.getElementById('fa-pwa-banner-wrap'),
              null,
              `Bundle ${platformLabel} (${mode}/${outcome}): banner must defer while #fa-settings-modal is open`
            );
          }

          const res = await ctx.sandbox.FootyUI.triggerManualPWAInstall({
            entrySource: 'settings_install_row',
          });
          const expectedStatus = outcome === 'rejected' ? 'fallback_toast' : outcome;
          assert.strictEqual(
            res.status,
            expectedStatus,
            `Bundle ${platformLabel} (${mode}/${outcome}): unexpected manual install status`
          );

          settingsModal.classList.add('hidden');
          ctx.sandbox.dispatchWindowEvent('footy:dialog-change');
          flushBundleTimers(ctx);
          assert.strictEqual(
            ctx.doc.getElementById('fa-pwa-banner-wrap'),
            null,
            `Bundle ${platformLabel} (${mode}/${outcome}): closing #fa-settings-modal must not mount #fa-pwa-banner-wrap`
          );
        }
      }
    }

    // 12b. Cold and warm manual installs on iOS in compiled bundle
    for (const mode of ['cold', 'warm']) {
      const ctx = runBundle('games/footy-ui.js', {
        userAgent: iosUa,
        readyState: 'complete',
        initialStorage: {
          playmaker_cookie_consent: 'granted',
          playmaker_pwa_first_visit_utc: '2020-01-01',
        },
      });
      const settingsModal = ctx.doc.createElement('div');
      settingsModal.id = 'fa-settings-modal';
      ctx.doc.body.appendChild(settingsModal);

      if (mode === 'warm') {
        const bootTimer = ctx.timeouts.find((t) => t.delay === 2500 && !t.cleared && !t.fired);
        if (bootTimer) {
          bootTimer.fired = true;
          bootTimer.fn();
        }
        assert.strictEqual(
          ctx.doc.getElementById('fa-pwa-banner-wrap'),
          null,
          'Bundle iOS (warm): banner must defer while #fa-settings-modal is open'
        );
      }

      const res = await ctx.sandbox.FootyUI.triggerManualPWAInstall({
        entrySource: 'settings_install_row',
      });
      assert.strictEqual(res.status, 'ios_sheet', `Bundle iOS (${mode}): must open iOS sheet`);
      const iosModal = ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(iosModal, `Bundle iOS (${mode}): #fa-pwa-ios-modal must render`);

      settingsModal.classList.add('hidden');
      const closeBtn = ctx.doc.getElementById('fa-pwa-ios-close');
      if (closeBtn) closeBtn.click();
      ctx.sandbox.dispatchWindowEvent('footy:dialog-change');
      flushBundleTimers(ctx);

      assert.strictEqual(
        ctx.doc.getElementById('fa-pwa-banner-wrap'),
        null,
        `Bundle iOS (${mode}): closing #fa-pwa-ios-modal must not mount #fa-pwa-banner-wrap after 300ms or 2500ms`
      );
      assert.strictEqual(
        ctx.localStorage.getItem('playmaker_pwa_dismissed'),
        null,
        `Bundle iOS (${mode}): manual iOS sheet close must not set dismissal cooldown`
      );
    }

    console.log(
      'PASS: Compiled bundle guards cold and warm manual installs with #fa-settings-modal open across Android, desktop, and iOS'
    );
  }

  // 13. Offline modal i18n caches.match hit/miss paths & localized EN/ES/PT fallbacks
  {
    const shellCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
    const waitForCondition = async (predicate, timeoutMs = 500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    const locales = [
      {
        lang: 'en',
        htmlLang: 'en',
        pathname: '/',
        shellSrcAttr: 'games/footy-i18n-shell.en.min.js?v=180',
        expectedModalUrl: 'games/footy-i18n-modals.en.min.js?v=180',
        expectedIosTitle: 'Install Playmaker',
        expectedIosDesc: 'Install this app on your iPhone or iPad',
        expectedIosStep1Pre: 'Tap the',
        expectedIosStep2Add: 'Add to Home Screen',
        expectedIosDone: 'Got It!',
        expectedBannerDesc: 'Install for instant daily quizzes & streak tracking!',
      },
      {
        lang: 'es',
        htmlLang: 'es',
        pathname: '/es/',
        shellSrcAttr: '../games/footy-i18n-shell.es.min.js?v=180',
        expectedModalUrl: '../games/footy-i18n-modals.es.min.js?v=180',
        expectedIosTitle: 'Instalar Playmaker',
        expectedIosDesc: 'Instala esta app en tu iPhone o iPad',
        expectedIosStep1Pre: 'Pulsa el botón',
        expectedIosStep2Add: 'Añadir a pantalla de inicio',
        expectedIosDone: '¡Entendido!',
        expectedBannerDesc:
          '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
      },
      {
        lang: 'pt',
        htmlLang: 'pt-BR',
        pathname: '/pt/',
        shellSrcAttr: '../games/footy-i18n-shell.pt.min.js?v=180',
        expectedModalUrl: '../games/footy-i18n-modals.pt.min.js?v=180',
        expectedIosTitle: 'Instalar Playmaker',
        expectedIosDesc: 'Instale este app no seu iPhone ou iPad',
        expectedIosStep1Pre: 'Toque no botão',
        expectedIosStep2Add: 'Adicionar à Tela de Início',
        expectedIosDone: 'Entendi!',
        expectedBannerDesc: 'Instale para quizzes diários instantâneos e sequências!',
      },
    ];

    const runOfflinePwaLocaleScenario = ({ locale, cacheHit = false, cacheError = false }) => {
      const shellI18nSrc = fs.readFileSync(
        path.join(ROOT, 'games', `footy-i18n-shell.${locale.lang}.min.js`),
        'utf8'
      );
      const modalsI18nSrc = fs.readFileSync(
        path.join(ROOT, 'games', `footy-i18n-modals.${locale.lang}.min.js`),
        'utf8'
      );
      const appendedScripts = [];
      const cacheQueries = [];
      const shellScriptTag = {
        getAttribute: (k) => (k === 'src' ? locale.shellSrcAttr : null),
      };
      const ctx = createPwaSandbox({
        userAgent: iosUa,
        readyState: 'complete',
        initialStorage: {
          playmaker_cookie_consent: 'granted',
          playmaker_pwa_first_visit_utc: '2020-01-01',
        },
      });
      const { sandbox, doc } = ctx;
      sandbox.location.pathname = locale.pathname;
      sandbox.navigator.onLine = false;
      sandbox.HTMLScriptElement = function HTMLScriptElement() {};
      sandbox.caches = {
        match(url) {
          cacheQueries.push(url);
          if (cacheError) return Promise.reject(new Error('Cache storage unavailable'));
          return Promise.resolve(cacheHit ? { ok: true, url } : undefined);
        },
      };
      doc.documentElement.lang = locale.htmlLang;
      const origQs = doc.querySelector.bind(doc);
      doc.querySelector = (sel) =>
        sel === 'script[src*="i18n-shell."]' ? shellScriptTag : origQs(sel);
      const origHeadAppend = doc.head.appendChild.bind(doc.head);
      doc.head.appendChild = (el) => {
        const res = origHeadAppend(el);
        if (el && el.tagName === 'SCRIPT' && el.src) {
          appendedScripts.push(el.src);
          Promise.resolve().then(() => {
            if (el.src.includes(`footy-i18n-modals.${locale.lang}.min.js`)) {
              vm.runInContext(modalsI18nSrc, sandbox);
              el.onload?.();
            } else {
              el.onerror?.();
            }
          });
        }
        return res;
      };
      vm.createContext(sandbox);
      vm.runInContext(shellI18nSrc, sandbox);
      vm.runInContext(shellCode, sandbox, { filename: 'games/footy-shell.js' });
      return { ctx, appendedScripts, cacheQueries };
    };

    for (const locale of locales) {
      // 13a. Offline caches.match HIT -> loads cached modal bundle and renders full localized sheet
      const hitRun = runOfflinePwaLocaleScenario({ locale, cacheHit: true });
      hitRun.ctx.sandbox.FootyUI.showIOSInstallSheet({ fromManual: true });
      await waitForCondition(() => Boolean(hitRun.ctx.doc.getElementById('fa-pwa-ios-modal')));
      assert.ok(
        hitRun.cacheQueries.includes(locale.expectedModalUrl),
        `[${locale.lang}] offline caches.match must query ${locale.expectedModalUrl}, got ${JSON.stringify(hitRun.cacheQueries)}`
      );
      assert.ok(
        hitRun.appendedScripts.includes(locale.expectedModalUrl),
        `[${locale.lang}] offline cache hit must append modal i18n script, got ${JSON.stringify(hitRun.appendedScripts)}`
      );
      const hitSheet = hitRun.ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(hitSheet, `[${locale.lang}] offline cache hit must mount #fa-pwa-ios-modal`);
      assert.ok(
        !/\bpwa_[a-z0-9_]+\b/.test(hitSheet.innerHTML),
        `[${locale.lang}] offline cache hit iOS sheet must contain zero raw pwa_* keys, got: ${hitSheet.innerHTML}`
      );
      assert.ok(
        hitSheet.innerHTML.includes(locale.expectedIosTitle) &&
          hitSheet.innerHTML.includes(locale.expectedIosDesc) &&
          hitSheet.innerHTML.includes(locale.expectedIosStep1Pre) &&
          hitSheet.innerHTML.includes(locale.expectedIosStep2Add) &&
          hitSheet.innerHTML.includes(locale.expectedIosDone),
        `[${locale.lang}] offline cache hit iOS sheet missing expected localized copy: ${hitSheet.innerHTML}`
      );

      // 13b. Offline caches.match MISS -> appends 0 scripts and renders localized fallbacks for sheet & banner
      const missRun = runOfflinePwaLocaleScenario({ locale, cacheHit: false });
      missRun.ctx.sandbox.FootyUI.showIOSInstallSheet({ fromManual: true });
      await waitForCondition(() => Boolean(missRun.ctx.doc.getElementById('fa-pwa-ios-modal')));
      assert.ok(
        missRun.cacheQueries.includes(locale.expectedModalUrl),
        `[${locale.lang}] offline cache miss must query caches.match(${locale.expectedModalUrl})`
      );
      assert.strictEqual(
        missRun.appendedScripts.length,
        0,
        `[${locale.lang}] offline cache miss must not append <script> tags, got ${JSON.stringify(missRun.appendedScripts)}`
      );
      const missSheet = missRun.ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(
        missSheet,
        `[${locale.lang}] offline cache miss must still mount #fa-pwa-ios-modal`
      );
      assert.ok(
        !/\bpwa_[a-z0-9_]+\b/.test(missSheet.innerHTML),
        `[${locale.lang}] offline cache miss iOS sheet must contain zero raw pwa_* keys, got: ${missSheet.innerHTML}`
      );
      assert.ok(
        missSheet.innerHTML.includes(locale.expectedIosTitle) &&
          missSheet.innerHTML.includes(locale.expectedIosDesc) &&
          missSheet.innerHTML.includes(locale.expectedIosStep1Pre) &&
          missSheet.innerHTML.includes(locale.expectedIosStep2Add) &&
          missSheet.innerHTML.includes(locale.expectedIosDone),
        `[${locale.lang}] offline cache miss iOS sheet missing localized fallback copy: ${missSheet.innerHTML}`
      );

      // Close sheet and verify mountPWABanner renders localized fallback offline too
      missRun.ctx.doc.getElementById('fa-pwa-ios-done')?.click();
      missRun.ctx.sandbox.FootyUI.renderPWABanner();
      await waitForCondition(() => Boolean(missRun.ctx.doc.getElementById('fa-pwa-banner-wrap')));
      assert.strictEqual(
        missRun.appendedScripts.length,
        0,
        `[${locale.lang}] offline banner cache miss must not append <script> tags`
      );
      const missBanner = missRun.ctx.doc.getElementById('fa-pwa-banner-wrap');
      assert.ok(missBanner, `[${locale.lang}] offline cache miss must mount #fa-pwa-banner-wrap`);
      assert.ok(
        !/\bpwa_[a-z0-9_]+\b/.test(missBanner.innerHTML),
        `[${locale.lang}] offline cache miss banner must contain zero raw pwa_* keys, got: ${missBanner.innerHTML}`
      );
      assert.ok(
        missBanner.innerHTML.includes(locale.expectedBannerDesc),
        `[${locale.lang}] offline cache miss banner missing localized fallback copy: ${missBanner.innerHTML}`
      );

      // 13c. Offline caches.match rejection -> degrades gracefully to localized fallbacks without throwing
      const errRun = runOfflinePwaLocaleScenario({ locale, cacheError: true });
      errRun.ctx.sandbox.FootyUI.showIOSInstallSheet({ fromManual: true });
      await waitForCondition(() => Boolean(errRun.ctx.doc.getElementById('fa-pwa-ios-modal')));
      assert.strictEqual(
        errRun.appendedScripts.length,
        0,
        `[${locale.lang}] offline caches.match error must not append <script> tags`
      );
      const errSheet = errRun.ctx.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(errSheet && !/\bpwa_[a-z0-9_]+\b/.test(errSheet.innerHTML));
    }

    // 13d. Verify compiled production chunk games/chunks/pwa-*.js retains EN/ES/PT fallbacks
    const pwaChunks = fs
      .readdirSync(path.join(ROOT, 'games', 'chunks'))
      .filter((f) => f.startsWith('pwa-') && f.endsWith('.js'));
    assert.strictEqual(pwaChunks.length, 1, `Expected 1 pwa-*.js chunk, found ${pwaChunks}`);
    const compiledPwaChunk = fs.readFileSync(
      path.join(ROOT, 'games', 'chunks', pwaChunks[0]),
      'utf8'
    );
    for (const expectedText of [
      'Install this app on your iPhone or iPad',
      'Instala esta app en tu iPhone o iPad',
      'Instale este app no seu iPhone ou iPad',
      'Add to Home Screen',
      'Añadir a pantalla de inicio',
      'Adicionar à Tela de Início',
    ]) {
      assert.ok(
        compiledPwaChunk.includes(expectedText),
        `Compiled ${pwaChunks[0]} must retain localized offline fallback "${expectedText}"`
      );
    }

    console.log(
      'PASS: Offline PWA modal i18n checks caches.match (hit & miss) and renders localized EN/ES/PT fallbacks with zero raw pwa_* keys'
    );
  }

  console.log('\nAll PWA install tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
