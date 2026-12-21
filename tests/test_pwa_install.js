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
  } = options;

  const store = {};
  const localStorage = {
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
  const timeouts = [];
  const docBodyChildren = [];
  const virtualElements = new Map();

  function makeElement(tag, id = '') {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id,
      className: '',
      _innerHTML: '',
      style: {},
      dataset: {},
      attributes: {},
      listeners: {},
      children: [],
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
        // Extract any id="..." elements inside innerHTML so $id() / querySelector() can find them
        const idRe = /id="([^"]+)"/g;
        let match;
        while ((match = idRe.exec(this._innerHTML)) !== null) {
          const childId = match[1];
          if (!virtualElements.has(childId)) {
            virtualElements.set(childId, makeElement('button', childId));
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
      removeAttribute(name) {
        delete this.attributes[name];
      },
      appendChild(child) {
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
      focus() {},
      contains() {
        return false;
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          return virtualElements.get(sel.slice(1)) || null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      remove() {
        const idx = docBodyChildren.indexOf(this);
        if (idx !== -1) docBodyChildren.splice(idx, 1);
        // Clear any virtual child IDs rendered inside this element
        const idRe = /id="([^"]+)"/g;
        let match;
        while ((match = idRe.exec(this._innerHTML)) !== null) {
          virtualElements.delete(match[1]);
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
      children: docBodyChildren,
      appendChild(el) {
        docBodyChildren.push(el);
        return el;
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
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      const top = docBodyChildren.find((c) => c.id === id);
      if (top) return top;
      return virtualElements.get(id) || null;
    },
    querySelector(sel) {
      if (sel && sel.startsWith('#')) {
        return doc.getElementById(sel.slice(1));
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };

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
      timeouts.push({ fn, delay });
      return timeouts.length;
    },
    clearTimeout() {},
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

async function runEsmBundle(relPath, options = {}) {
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
  } finally {
    for (const [k, desc] of saved.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, k, desc);
      } else {
        delete globalThis[k];
      }
    }
  }
  return ctx;
}

async function runTests() {
  // 1. Service Worker registration when document.readyState === 'complete'
  for (const bundle of [
    'games/footy-ui.js',
    'games/footy-ui.min.js',
    'games/footy-shell.js',
    'games/footy-shell.min.js',
  ]) {
    const ctx =
      bundle === 'games/footy-ui.min.js'
        ? await runEsmBundle(bundle, { readyState: 'complete' })
        : runBundle(bundle, { readyState: 'complete' });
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

  // 3. iPadOS 13+ detection & exclusions
  {
    const ipadOSUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const ctx = runBundle('games/footy-ui.js', {
      userAgent: ipadOSUa,
      maxTouchPoints: 5,
      readyState: 'complete',
    });
    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.ok(
      bannerTimer,
      'iPadOS 13+ (Macintosh + maxTouchPoints > 1) should schedule PWA banner'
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
    });
    const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
    assert.strictEqual(
      bannerTimer,
      undefined,
      'Undefined maxTouchPoints should safely evaluate as non-iOS'
    );
  }
  {
    // CriOS and FxiOS on iPadOS / iOS must remain excluded
    for (const browserToken of ['CriOS/120.0.0.0', 'FxiOS/120.0']) {
      const ua = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browserToken} Safari/605.1.15`;
      const ctx = runBundle('games/footy-ui.js', {
        userAgent: ua,
        maxTouchPoints: 5,
        readyState: 'complete',
      });
      const bannerTimer = ctx.timeouts.find((t) => t.delay === 2500);
      assert.strictEqual(
        bannerTimer,
        undefined,
        `${browserToken} should remain excluded from iOS Safari detection`
      );
    }
  }
  console.log(
    'PASS: iPadOS 13+ detection, desktop Mac exclusion, undefined maxTouchPoints, and CriOS/FxiOS exclusions'
  );

  // 4. Banner uses precached /assets/favicon-192.png without inline onerror
  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.min.js']) {
    const ctx = runBundle(bundle, { readyState: 'complete' });
    ctx.sandbox.FootyUI.renderPWABanner();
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
  console.log('PASS: Banner icon uses precached /assets/favicon-192.png without inline onerror');

  // 5. Prompt dismissal cleanup and double-click guard
  {
    const ctx = runBundle('games/footy-ui.js', { readyState: 'complete' });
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
    const ctx = runBundle('games/footy-ui.js', { readyState: 'complete' });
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

  // 6. iOS install modal uses themed CSS classes and zero hardcoded inline colors/styles
  for (const bundle of ['games/footy-ui.js', 'games/footy-shell.min.js']) {
    const ctx = runBundle(bundle, { readyState: 'complete' });
    ctx.sandbox.FootyUI.showIOSInstallSheet();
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
      assert.ok(modal.innerHTML.includes(cls), `${bundle}: iOS modal should include class ${cls}`);
    }
  }

  const css = fs.readFileSync(path.join(ROOT, 'games/footy-ui.css'), 'utf8');
  for (const selector of [
    '.fa-pwa-ios-head',
    '.fa-pwa-ios-brand',
    '.fa-pwa-ios-title',
    '.fa-pwa-ios-desc',
    '.fa-pwa-ios-ico',
    '.fa-pwa-ios-ico-inline',
    '.fa-pwa-ios-done',
  ]) {
    assert.ok(css.includes(selector), `games/footy-ui.css must define ${selector}`);
  }
  const pwaCss = fs.readFileSync(path.join(ROOT, 'src/footy-ui/css/pwa.css'), 'utf8');
  for (const token of ['var(--fa-font-display)', 'var(--fa-text-muted)', 'var(--fa-correct-hex)']) {
    assert.ok(pwaCss.includes(token), `src/footy-ui/css/pwa.css must use ${token}`);
  }
  console.log('PASS: iOS install modal uses themed CSS classes without hardcoded inline colors');

  console.log('\nAll PWA install tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
