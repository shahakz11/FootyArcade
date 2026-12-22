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
    if (openModal && ctx.sandbox.FootyUI?.dialog?.close) {
      ctx.sandbox.FootyUI.dialog.close(openModal);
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
    await withBundle(bundle, { readyState: 'complete' }, async (ctx) => {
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
    });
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

  const css = fs.readFileSync(path.join(ROOT, 'games/footy-ui-deferred.css'), 'utf8');
  for (const selector of [
    '.fa-pwa-ios-head',
    '.fa-pwa-ios-brand',
    '.fa-pwa-ios-title',
    '.fa-pwa-ios-desc',
    '.fa-pwa-ios-ico',
    '.fa-pwa-ios-ico-inline',
    '.fa-pwa-ios-done',
  ]) {
    assert.ok(css.includes(selector), `games/footy-ui-deferred.css must define ${selector}`);
  }
  const pwaCss = fs.readFileSync(path.join(ROOT, 'src/footy-ui/css/pwa.css'), 'utf8');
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
        await withBundle(bundle, { userAgent: iosUa, readyState: 'complete' }, async (ctx) => {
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
        });
      }
    }
  }

  // Edge case: showIOSInstallSheet opened from a surviving external trigger restores focus to it
  {
    const ctx = runBundle('games/footy-ui.js', { userAgent: iosUa, readyState: 'complete' });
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
    const ctx = runBundle('games/footy-ui.js', { readyState: 'complete' });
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
    const ctx = runBundle('games/footy-ui.js', { readyState: 'complete' });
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

  console.log('\nAll PWA install tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
