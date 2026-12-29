'use strict';

/**
 * test_pwa_install_lifecycle.js — src/footy-ui/js/pwa.js Unit Lifecycle Suite
 * ============================================================================
 * Exercises src/footy-ui/js/pwa.js directly in an isolated Node.js VM with mocked
 * DOM, storage, matchMedia, navigator, FootyDialog, toast, and analytics hooks:
 *  1. Service Worker registration on window 'load' (and immediately when readyState === 'complete',
 *     graceful rejection handling, and no-op when navigator.serviceWorker is absent).
 *  2. beforeinstallprompt capture, preventDefault(), userChoice accepted/dismissed outcomes,
 *     and duplicate-click guard.
 *  3. 7-day localStorage dismissal cooldown (banner suppression during cooldown and expiry after 7 days).
 *  4. iOS Safari detection (iPhone/iPad/iPod/iPadOS touch Mac; excluding CriOS/FxiOS/desktop Mac)
 *     and iOS install sheet rendering, FootyDialog integration, and close/backdrop cleanup.
 *  5. Standalone installed-state suppression (display-mode: standalone, navigator.standalone,
 *     and android-app:// referrer).
 *  6. appinstalled event banner removal and analytics tracking.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const PWA_SOURCE_PATH = path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'pwa.js');
const PWA_RAW_CODE = fs.readFileSync(PWA_SOURCE_PATH, 'utf8');
const CONSENT_INIT_PATH = path.join(REPO_ROOT, 'games', 'footy-consent-init.js');
const CONSENT_INIT_CODE = fs.readFileSync(CONSENT_INIT_PATH, 'utf8');
const CONSENT_INIT_MIN_PATH = path.join(REPO_ROOT, 'games', 'footy-consent-init.min.js');
const CONSENT_INIT_MIN_CODE = fs.readFileSync(CONSENT_INIT_MIN_PATH, 'utf8');

function transformPwaModuleForVm(source) {
  // Strip ES module imports and convert exported functions into plain declarations returned at the end.
  const withoutImports = source.replace(/^import\s+[\s\S]*?;\s*$/gm, '');
  const withoutExports = withoutImports.replace(/^export\s+function\s+/gm, 'function ');
  return `${withoutExports}\nmoduleExports.showIOSInstallSheet = showIOSInstallSheet;\nmoduleExports.renderPWABanner = renderPWABanner;\nmoduleExports.initPWAInstall = initPWAInstall;\nmoduleExports.getPWAInstallState = getPWAInstallState;\nmoduleExports.triggerManualPWAInstall = triggerManualPWAInstall;\n`;
}

const PWA_VM_CODE = transformPwaModuleForVm(PWA_RAW_CODE);

function createPwaVmHarness(options = {}) {
  const {
    userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
    maxTouchPoints = 0,
    readyState = 'loading',
    standaloneMedia = false,
    navigatorStandalone = false,
    referrer = '',
    hasServiceWorker = true,
    swRegisterError = null,
    initialStorage = {},
    nowMs = 1_750_000_000_000,
    deferredCssMedia = null,
    runHeadShim = false,
    useMinifiedHeadShim = false,
  } = options;

  let currentNow = nowMs;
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
  let sessionInstalled = false;
  const getTodayUtc = () => new Date(currentNow).toISOString().slice(0, 10);
  const hasCompletedAnyPuzzleInStorage = () => {
    for (const k of Object.keys(store)) {
      if (!k.startsWith('footy_v2_') || k.endsWith('_inprogress')) continue;
      try {
        const d = JSON.parse(store[k]);
        if (d && Number(d.played) > 0) return true;
      } catch (_e) {
        /* ignore */
      }
    }
    return false;
  };
  const recordPwaFirstVisitUtc = () => {
    const today = getTodayUtc();
    if (!store.playmaker_pwa_first_visit_utc) {
      store.playmaker_pwa_first_visit_utc = today;
    }
    return store.playmaker_pwa_first_visit_utc;
  };
  const hasPwaAutoPromptEligibility = () => {
    if (hasCompletedAnyPuzzleInStorage()) return true;
    const first = store.playmaker_pwa_first_visit_utc || recordPwaFirstVisitUtc();
    return Boolean(first && first < getTodayUtc());
  };

  const trackedEvents = [];
  const toastMessages = [];
  const announcements = [];
  const dialogOpens = [];
  const dialogCloses = [];
  let dialogOpenFlag = false;
  const runtimeState = {};
  const swRegistrations = [];
  const windowListeners = {};
  const timeouts = [];
  const clearedTimeouts = new Set();
  const bodyChildren = [];
  const virtualElements = new Map();
  let deferredCssLink = null;
  if (deferredCssMedia !== null) {
    deferredCssLink = makeElement('link');
    deferredCssLink.rel = 'stylesheet';
    deferredCssLink.href = 'games/footy-ui-deferred.min.css?v=26';
    deferredCssLink.media = deferredCssMedia;
    deferredCssLink.getAttribute = (attr) => {
      if (attr === 'media') return deferredCssLink.media;
      if (attr === 'href') return deferredCssLink.href;
      if (attr === 'rel') return deferredCssLink.rel;
      return null;
    };
    deferredCssLink.removeEventListener = (type, fn) => {
      if (!deferredCssLink.listeners[type]) return;
      deferredCssLink.listeners[type] = deferredCssLink.listeners[type].filter((e) => e.fn !== fn);
    };
  }

  function makeElement(tag, id = '') {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id,
      className: '',
      style: {},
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
      _attrs: {},
      setAttribute(k, v) {
        this._attrs[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
      },
      _innerHTML: '',
      listeners: {},
      set innerHTML(val) {
        this._innerHTML = String(val);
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
      addEventListener(type, fn, opts) {
        if (!this.listeners[type]) this.listeners[type] = [];
        this.listeners[type].push({ fn, opts });
      },
      async dispatch(type, evt = {}) {
        const list = this.listeners[type] ? [...this.listeners[type]] : [];
        for (const entry of list) {
          await entry.fn(Object.assign({ target: this, preventDefault() {} }, evt));
        }
      },
      async click(evt = {}) {
        await this.dispatch('click', evt);
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          return virtualElements.get(sel.slice(1)) || null;
        }
        return null;
      },
      remove() {
        const idx = bodyChildren.indexOf(this);
        if (idx !== -1) bodyChildren.splice(idx, 1);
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
    referrer,
    body: {
      children: bodyChildren,
      appendChild(el) {
        bodyChildren.push(el);
        return el;
      },
    },
    createElement(tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      const direct = bodyChildren.find((child) => child.id === id);
      if (direct) return direct;
      return virtualElements.get(id) || null;
    },
    querySelector(sel) {
      if (deferredCssLink && typeof sel === 'string' && sel.includes('footy-ui-deferred.min.css')) {
        return deferredCssLink;
      }
      return null;
    },
  };

  const nav = {
    userAgent,
    maxTouchPoints,
    standalone: navigatorStandalone,
  };
  if (hasServiceWorker) {
    nav.serviceWorker = {
      register(url) {
        swRegistrations.push(url);
        if (swRegisterError) {
          return Promise.reject(swRegisterError);
        }
        return Promise.resolve({ scope: '/' });
      },
    };
  }

  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [currentNow]));
    }
    static now() {
      return currentNow;
    }
  }

  const moduleExports = {};
  const sandbox = {
    moduleExports,
    Date: MockDate,
    parseInt,
    console: {
      debug() {},
      warn() {},
      error() {},
      log() {},
    },
    setTimeout(fn, delay) {
      const id = timeouts.length + 1;
      timeouts.push({ id, fn, delay });
      return id;
    },
    clearTimeout(id) {
      clearedTimeouts.add(id);
    },
    document: doc,
    navigator: nav,
    localStorage,
    matchMedia: (query) => ({
      matches: query === '(display-mode: standalone)' ? standaloneMedia : false,
    }),
    addEventListener(type, fn, opts) {
      if (!windowListeners[type]) windowListeners[type] = [];
      windowListeners[type].push({ fn, opts });
    },
    removeEventListener(type, fn) {
      if (!windowListeners[type]) return;
      windowListeners[type] = windowListeners[type].filter((entry) => entry.fn !== fn);
    },
    // Injected module dependencies for src/footy-ui/js/pwa.js
    $id: (id) => doc.getElementById(id),
    $el: (tag) => doc.createElement(tag),
    uiT: (key, arg2, arg3) => {
      if (typeof arg2 === 'string' && arg2) return arg2;
      if (typeof arg3 === 'string' && arg3) return arg3;
      return key;
    },
    faIconSvg: (icon, size, cls = '') =>
      `<svg data-icon="${icon}" data-size="${size}" class="${cls}"></svg>`,
    ICON_IOS_SHARE: 'ios_share',
    ICON_INSTALL_MOBILE: 'install_mobile',
    ICON_CLOSE: 'close',
    ICON_ADD_BOX: 'add_box',
    ICON_DOWNLOAD: 'download',
    getLocale: () =>
      typeof document !== 'undefined' && document.documentElement?.lang === 'es' ? 'es' : 'en',
    getDisplayMode: () =>
      standaloneMedia || navigatorStandalone || String(referrer).includes('android-app://')
        ? 'standalone'
        : 'browser',
    FootyDialog: {
      open(overlay, opts) {
        dialogOpenFlag = true;
        dialogOpens.push({ overlay, opts });
      },
      close(overlay) {
        dialogOpenFlag = false;
        dialogCloses.push(overlay);
      },
      isOpen() {
        return dialogOpenFlag;
      },
      getFocusableElements() {
        return [];
      },
    },
    runtimeState,
    moveFocusSafely() {
      return null;
    },
    preserveFocusOnRemoval(_el, mutationFn) {
      return typeof mutationFn === 'function' ? mutationFn() : undefined;
    },
    toast(msg) {
      toastMessages.push(msg);
    },
    trackEvent(name, params) {
      trackedEvents.push({ name, params });
    },
    FootyAnnouncer: {
      announce(msg, politeness) {
        announcements.push({ msg, politeness });
      },
    },
    consumeBufferedInstallPrompt: () => null,
    peekBufferedInstallPrompt: () => null,
    hasCompletedAnyPuzzleInStorage,
    recordPwaFirstVisitUtc,
    hasPwaAutoPromptEligibility,
    isPwaInstalledInSession: () => sessionInstalled,
    markPwaInstalledInSession: () => {
      sessionInstalled = true;
    },
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const vmContext = vm.createContext(sandbox);
  if (runHeadShim) {
    const shimCode = useMinifiedHeadShim ? CONSENT_INIT_MIN_CODE : CONSENT_INIT_CODE;
    vm.runInContext(shimCode, vmContext, {
      filename: useMinifiedHeadShim
        ? 'games/footy-consent-init.min.js'
        : 'games/footy-consent-init.js',
    });
  }

  let pwaLoaded = false;
  function loadPwaModule() {
    if (pwaLoaded) return;
    pwaLoaded = true;
    vm.runInContext(PWA_VM_CODE, vmContext, { filename: 'src/footy-ui/js/pwa.js' });
  }
  if (!runHeadShim) {
    loadPwaModule();
  }

  function dispatchWindowEvent(type, evt = {}) {
    const list = windowListeners[type] ? [...windowListeners[type]] : [];
    for (const entry of list) {
      entry.fn(evt);
      if (entry.opts && entry.opts.once) {
        sandbox.removeEventListener(type, entry.fn);
      }
    }
  }

  return {
    exports: moduleExports,
    sandbox,
    doc,
    deferredCssLink,
    localStorage,
    store,
    swRegistrations,
    windowListeners,
    timeouts,
    clearedTimeouts,
    trackedEvents,
    toastMessages,
    announcements,
    dialogOpens,
    dialogCloses,
    runtimeState,
    setDialogOpen(open) {
      dialogOpenFlag = Boolean(open);
    },
    loadPwaModule,
    dispatchWindowEvent,
    setNow(ms) {
      currentNow = ms;
    },
  };
}

async function runTests() {
  // 1. Service Worker registration on window 'load', immediate when complete, and safe fallback
  {
    const h = createPwaVmHarness({ readyState: 'loading' });
    h.exports.initPWAInstall();
    assert.strictEqual(
      h.swRegistrations.length,
      0,
      'SW must wait for load when readyState != complete'
    );
    assert.strictEqual((h.windowListeners.load || []).length, 1);
    assert.strictEqual(Boolean(h.windowListeners.load[0].opts.once), true);

    h.dispatchWindowEvent('load');
    h.dispatchWindowEvent('load');
    assert.deepStrictEqual(h.swRegistrations, ['/sw.js'], 'load event must register /sw.js once');

    // Immediate registration when readyState === 'complete'
    const hComplete = createPwaVmHarness({ readyState: 'complete' });
    hComplete.exports.initPWAInstall();
    assert.deepStrictEqual(hComplete.swRegistrations, ['/sw.js']);
    assert.strictEqual((hComplete.windowListeners.load || []).length, 0);

    // Rejection during register() is caught cleanly
    const hReject = createPwaVmHarness({
      readyState: 'complete',
      swRegisterError: new Error('SW blocked'),
    });
    hReject.exports.initPWAInstall();
    await Promise.resolve();
    assert.deepStrictEqual(hReject.swRegistrations, ['/sw.js']);

    // Missing navigator.serviceWorker does not throw
    const hNoSw = createPwaVmHarness({ readyState: 'complete', hasServiceWorker: false });
    hNoSw.exports.initPWAInstall();
    assert.strictEqual(hNoSw.swRegistrations.length, 0);
    console.log('✓ 1. pwa.js registers /sw.js on load (or immediately) and handles errors/absence');
  }

  // 2. beforeinstallprompt capture and userChoice outcomes (accepted vs dismissed)
  {
    // Accepted flow
    const h = createPwaVmHarness({
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    h.exports.initPWAInstall();
    let prevented = false;
    let promptCalls = 0;
    h.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {
        prevented = true;
      },
      prompt() {
        promptCalls += 1;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.strictEqual(prevented, true, 'beforeinstallprompt must call preventDefault()');
    assert.ok(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      'Banner must render on beforeinstallprompt'
    );
    assert.ok(
      h.trackedEvents.some(
        (e) =>
          e.name === 'pwa_banner_shown' &&
          e.params.platform === 'desktop' &&
          e.params.install_method === 'native_prompt'
      ),
      'Rendering banner must track pwa_banner_shown with platform and install_method'
    );

    await h.doc.getElementById('fa-pwa-btn-install').click();
    assert.strictEqual(promptCalls, 1);
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Accepted must remove banner'
    );
    assert.strictEqual(
      h.localStorage.getItem('playmaker_pwa_dismissed'),
      null,
      'Accepted must not set dismissal cooldown'
    );
    assert.ok(
      h.trackedEvents.some(
        (e) =>
          e.name === 'pwa_install_click' &&
          e.params.platform === 'desktop' &&
          e.params.install_method === 'native_prompt'
      )
    );
    assert.ok(
      h.trackedEvents.some(
        (e) =>
          e.name === 'pwa_prompt_outcome' &&
          e.params.outcome === 'accepted' &&
          e.params.platform === 'desktop' &&
          e.params.install_method === 'native_prompt'
      )
    );

    // Dismissed flow on Android + double-click guard (must NOT double-fire pwa_prompt_dismissed)
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const hDismiss = createPwaVmHarness({
      userAgent: androidUa,
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    hDismiss.exports.initPWAInstall();
    let resolveChoice;
    let dismissPromptCalls = 0;
    hDismiss.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {
        dismissPromptCalls += 1;
      },
      userChoice: new Promise((resolve) => {
        resolveChoice = resolve;
      }),
    });
    const installBtn = hDismiss.doc.getElementById('fa-pwa-btn-install');
    const p1 = installBtn.click();
    const p2 = installBtn.click();
    assert.strictEqual(dismissPromptCalls, 1, 'Pending prompt must guard against double clicks');
    resolveChoice({ outcome: 'dismissed' });
    await Promise.all([p1, p2]);

    assert.strictEqual(hDismiss.doc.getElementById('fa-pwa-banner-wrap'), null);
    assert.ok(hDismiss.localStorage.getItem('playmaker_pwa_dismissed'));
    assert.ok(
      hDismiss.trackedEvents.some(
        (e) =>
          e.name === 'pwa_prompt_outcome' &&
          e.params.outcome === 'dismissed' &&
          e.params.platform === 'android' &&
          e.params.install_method === 'native_prompt'
      )
    );
    assert.strictEqual(
      hDismiss.trackedEvents.some((e) => e.name === 'pwa_prompt_dismissed'),
      false,
      'Native prompt rejection must not fire a duplicate pwa_prompt_dismissed event'
    );
    console.log('✓ 2. pwa.js captures beforeinstallprompt and handles accepted/dismissed outcomes');
  }

  // 3. 7-day localStorage dismissal cooldown (suppression within 7 days, expiry after 7 days)
  {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const baseNow = 1_750_000_000_000;
    const h = createPwaVmHarness({ readyState: 'complete', nowMs: baseNow });
    h.exports.renderPWABanner();
    assert.ok(h.doc.getElementById('fa-pwa-banner-wrap'));

    // Dismiss via close button
    await h.doc.getElementById('fa-pwa-btn-close').click();
    assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
    assert.strictEqual(h.localStorage.getItem('playmaker_pwa_dismissed'), String(baseNow));

    // 6 days later: still within 7-day cooldown
    h.setNow(baseNow + 6 * DAY_MS);
    h.exports.renderPWABanner();
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Banner must stay suppressed at day 6 of 7-day cooldown'
    );

    // 7 days + 1 second later: cooldown expired, banner renders again
    h.setNow(baseNow + 7 * DAY_MS + 1000);
    h.exports.renderPWABanner();
    assert.ok(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      'Banner must render again after 7-day cooldown expires'
    );

    // Fallback guidance toast when no deferredInstallPrompt on non-iOS browser
    await h.doc.getElementById('fa-pwa-btn-install').click();
    assert.strictEqual(h.toastMessages.length, 1, 'Non-iOS fallback should display toast guidance');
    assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
    assert.ok(
      h.trackedEvents.some(
        (e) =>
          e.name === 'pwa_prompt_dismissed' &&
          e.params.platform === 'desktop' &&
          e.params.install_method === 'fallback_toast'
      )
    );
    console.log('✓ 3. pwa.js enforces 7-day localStorage dismissal cooldown and expiry');
  }

  // 4. iOS Safari detection and install sheet rendering/closing
  {
    const iosSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const hIos = createPwaVmHarness({
      userAgent: iosSafariUa,
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    hIos.exports.initPWAInstall();
    const timer = hIos.timeouts.find((t) => t.delay === 2500);
    assert.ok(timer, 'iOS Safari should schedule delayed banner rendering');
    timer.fn();
    assert.ok(hIos.doc.getElementById('fa-pwa-banner-wrap'));

    // Clicking Install on iOS opens the iOS install sheet via FootyDialog
    await hIos.doc.getElementById('fa-pwa-btn-install').click();
    const modal = hIos.doc.getElementById('fa-pwa-ios-modal');
    assert.ok(modal, 'iOS Install click must render #fa-pwa-ios-modal');
    assert.strictEqual(hIos.dialogOpens.length, 1);
    assert.strictEqual(hIos.dialogOpens[0].opts.labelledBy, 'fa-pwa-ios-title');
    assert.ok(
      hIos.trackedEvents.some(
        (e) =>
          e.name === 'pwa_ios_sheet_shown' &&
          e.params.platform === 'ios' &&
          e.params.install_method === 'ios_sheet'
      ),
      'Opening iOS install sheet must emit pwa_ios_sheet_shown'
    );

    // Duplicate call is a no-op while modal is open
    hIos.exports.showIOSInstallSheet();
    assert.strictEqual(hIos.dialogOpens.length, 1);

    // Closing via #fa-pwa-ios-done closes dialog, removes modal and banner, sets cooldown,
    // and emits pwa_ios_guide_completed WITHOUT firing pwa_prompt_dismissed
    await hIos.doc.getElementById('fa-pwa-ios-done').click();
    assert.strictEqual(hIos.dialogCloses.length, 1);
    assert.strictEqual(hIos.doc.getElementById('fa-pwa-ios-modal'), null);
    assert.strictEqual(hIos.doc.getElementById('fa-pwa-banner-wrap'), null);
    assert.ok(hIos.localStorage.getItem('playmaker_pwa_dismissed'));
    assert.ok(
      hIos.trackedEvents.some(
        (e) =>
          e.name === 'pwa_ios_guide_completed' &&
          e.params.platform === 'ios' &&
          e.params.install_method === 'ios_sheet'
      ),
      'Clicking #fa-pwa-ios-done must emit pwa_ios_guide_completed'
    );
    assert.strictEqual(
      hIos.trackedEvents.some((e) => e.name === 'pwa_prompt_dismissed'),
      false,
      'Clicking #fa-pwa-ios-done must not fire pwa_prompt_dismissed'
    );

    // Backdrop click also closes sheet once (idempotent) and fires pwa_prompt_dismissed
    const hBackdrop = createPwaVmHarness({ userAgent: iosSafariUa, readyState: 'complete' });
    hBackdrop.exports.showIOSInstallSheet();
    const overlay = hBackdrop.doc.getElementById('fa-pwa-ios-modal');
    await overlay.click({ target: overlay });
    await overlay.click({ target: overlay });
    assert.strictEqual(hBackdrop.dialogCloses.length, 1);
    assert.strictEqual(hBackdrop.doc.getElementById('fa-pwa-ios-modal'), null);
    assert.strictEqual(
      hBackdrop.trackedEvents.filter(
        (e) =>
          e.name === 'pwa_prompt_dismissed' &&
          e.params.platform === 'ios' &&
          e.params.install_method === 'ios_sheet'
      ).length,
      1,
      'Closing iOS sheet via backdrop must fire pwa_prompt_dismissed once with ios_sheet'
    );

    // iPadOS touch Mac, CriOS, and FxiOS are detected; desktop Mac is excluded
    const ipadUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const hIpad = createPwaVmHarness({
      userAgent: ipadUa,
      maxTouchPoints: 5,
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    hIpad.exports.initPWAInstall();
    assert.ok(hIpad.timeouts.some((t) => t.delay === 2500));

    const hDesktopMac = createPwaVmHarness({
      userAgent: ipadUa,
      maxTouchPoints: 0,
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    hDesktopMac.exports.initPWAInstall();
    assert.strictEqual(
      hDesktopMac.timeouts.find((t) => t.delay === 2500),
      undefined,
      'desktop Mac must not trigger iOS install banner'
    );

    for (const [label, ua, expectedBrowser, expectedText] of [
      ['iOS Chrome (CriOS)', `${iosSafariUa} CriOS/126.0.0.0`, 'chrome', 'Chrome'],
      ['iOS Firefox (FxiOS)', `${iosSafariUa} FxiOS/126.0`, 'firefox', 'Firefox'],
    ]) {
      const hBrowser = createPwaVmHarness({
        userAgent: ua,
        initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
      });
      hBrowser.exports.initPWAInstall();
      assert.ok(
        hBrowser.timeouts.some((t) => t.delay === 2500),
        `${label} must schedule iOS install banner once eligible`
      );
      hBrowser.exports.showIOSInstallSheet();
      const sheet = hBrowser.doc.getElementById('fa-pwa-ios-modal');
      assert.ok(sheet, `${label} must render #fa-pwa-ios-modal`);
      assert.strictEqual(sheet.getAttribute('data-ios-browser'), expectedBrowser);
      assert.ok(
        sheet.innerHTML.includes(expectedText),
        `${label} install sheet must include ${expectedText} toolbar guidance`
      );
    }
    console.log(
      '✓ 4. pwa.js detects iOS Safari/Chrome/Firefox/iPadOS and manages iOS install sheet lifecycle'
    );
  }

  // 5. Standalone installed-state suppression
  {
    const iosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';
    for (const [label, opts] of [
      ['display-mode: standalone', { standaloneMedia: true, userAgent: iosUa }],
      ['navigator.standalone === true', { navigatorStandalone: true, userAgent: iosUa }],
      [
        'android-app:// referrer',
        { referrer: 'android-app://com.playmaker.twa/', userAgent: iosUa },
      ],
    ]) {
      const h = createPwaVmHarness(opts);
      h.exports.initPWAInstall();
      assert.strictEqual(
        h.timeouts.find((t) => t.delay === 2500),
        undefined,
        `${label} must suppress iOS install timer`
      );
      h.dispatchWindowEvent('beforeinstallprompt', {
        preventDefault() {},
        prompt() {},
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      assert.strictEqual(
        h.doc.getElementById('fa-pwa-banner-wrap'),
        null,
        `${label} must suppress PWA banner`
      );
    }
    console.log('✓ 5. pwa.js suppresses install UI in all standalone installed states');
  }

  // 6. appinstalled event removes banner and tracks pwa_installed_success
  {
    const h = createPwaVmHarness({ readyState: 'complete' });
    h.exports.initPWAInstall();
    h.exports.renderPWABanner();
    assert.ok(h.doc.getElementById('fa-pwa-banner-wrap'));

    h.dispatchWindowEvent('appinstalled');
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'appinstalled must remove #fa-pwa-banner-wrap'
    );
    assert.ok(
      h.trackedEvents.some(
        (e) =>
          e.name === 'pwa_installed_success' &&
          e.params.platform === 'desktop' &&
          e.params.install_method === 'native_prompt'
      ),
      'appinstalled must track pwa_installed_success with platform and install_method'
    );

    // Firing appinstalled when no banner is present does not throw
    h.dispatchWindowEvent('appinstalled');
    assert.strictEqual(h.trackedEvents.filter((e) => e.name === 'pwa_installed_success').length, 2);
    console.log('✓ 6. pwa.js removes banner and tracks analytics on appinstalled');
  }

  // 7. Synchronous <head> shim captures early beforeinstallprompt and hands off to initPWAInstall()
  for (const [label, useMinifiedHeadShim] of [
    ['source footy-consent-init.js', false],
    ['minified footy-consent-init.min.js', true],
  ]) {
    const h = createPwaVmHarness({
      readyState: 'complete',
      runHeadShim: true,
      useMinifiedHeadShim,
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    assert.ok(h.sandbox.__faPwaBuffer, `${label} must create window.__faPwaBuffer`);
    assert.strictEqual((h.windowListeners.beforeinstallprompt || []).length, 1);
    assert.strictEqual((h.windowListeners.appinstalled || []).length, 1);

    let prevented = false;
    let promptCalls = 0;
    const earlyEvent = {
      preventDefault() {
        prevented = true;
      },
      prompt() {
        promptCalls += 1;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    };

    // Dispatch before pwa.js is even loaded/evaluated
    h.dispatchWindowEvent('beforeinstallprompt', earlyEvent);
    assert.strictEqual(prevented, true, `${label} shim must call preventDefault() synchronously`);
    assert.strictEqual(
      h.sandbox.__faPwaBuffer.prompt,
      earlyEvent,
      `${label} shim must store early beforeinstallprompt event`
    );
    assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);

    // Lazy load pwa.js and run initPWAInstall()
    h.loadPwaModule();
    h.exports.initPWAInstall(true);

    // Shim listeners detached and replaced by single permanent listeners
    assert.strictEqual(h.sandbox.__faPwaBuffer, undefined, 'Buffer must be cleaned up on handoff');
    assert.strictEqual(
      (h.windowListeners.beforeinstallprompt || []).length,
      1,
      'Must have exactly 1 beforeinstallprompt listener after handoff'
    );
    assert.strictEqual(
      (h.windowListeners.appinstalled || []).length,
      1,
      'Must have exactly 1 appinstalled listener after handoff'
    );

    // Banner rendered and analytics tracked once
    assert.ok(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      `${label}: Banner must render after initPWAInstall() drains buffered prompt`
    );
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
      1,
      'pwa_banner_shown must be tracked once'
    );

    // Clicking Install triggers prompt() on the buffered event
    await h.doc.getElementById('fa-pwa-btn-install').click();
    assert.strictEqual(promptCalls, 1, 'Clicking Install must invoke buffered event.prompt()');
    assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);

    // Calling initPWAInstall() a second time must not attach duplicate listeners or re-drain
    h.exports.initPWAInstall(true);
    assert.strictEqual((h.windowListeners.beforeinstallprompt || []).length, 1);
    assert.strictEqual((h.windowListeners.appinstalled || []).length, 1);

    // Post-handoff events fire once with no duplicates
    let postPrevented = 0;
    h.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {
        postPrevented += 1;
      },
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.strictEqual(postPrevented, 1, 'Post-handoff beforeinstallprompt must fire once');
    assert.strictEqual(h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length, 2);

    h.dispatchWindowEvent('appinstalled');
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_installed_success').length,
      1,
      'Post-handoff appinstalled must track pwa_installed_success once'
    );
    assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
  }
  console.log(
    '✓ 7. Head event buffer shim captures early beforeinstallprompt, hands off cleanly, and avoids duplicate listeners'
  );

  // 8. Synchronous <head> shim captures early appinstalled (clearing any buffered prompt)
  {
    const h = createPwaVmHarness({
      readyState: 'complete',
      runHeadShim: true,
      useMinifiedHeadShim: true,
    });
    h.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.ok(h.sandbox.__faPwaBuffer.prompt, 'Prompt buffered prior to early appinstalled');

    h.dispatchWindowEvent('appinstalled');
    assert.strictEqual(h.sandbox.__faPwaBuffer.installed, true);
    assert.strictEqual(
      h.sandbox.__faPwaBuffer.prompt,
      null,
      'Early appinstalled must clear any buffered beforeinstallprompt event'
    );

    h.loadPwaModule();
    h.exports.initPWAInstall(true);

    assert.strictEqual(h.sandbox.__faPwaBuffer, undefined);
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Early appinstalled must suppress banner rendering after handoff'
    );
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
      0,
      'Early appinstalled must not track pwa_banner_shown'
    );
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_installed_success').length,
      1,
      'Early appinstalled must track pwa_installed_success exactly once after handoff'
    );
    console.log(
      '✓ 8. Head event buffer shim drains early appinstalled once and suppresses stale banner'
    );
  }

  // 9. renderPWABanner() mounts immediately even while footy-ui-deferred.min.css has media="print"
  //    because pwa.css is co-located synchronously inside the lazy pwa.js chunk.
  {
    const hImmediate = createPwaVmHarness({
      readyState: 'complete',
      deferredCssMedia: 'print',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    hImmediate.exports.initPWAInstall(true);
    hImmediate.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.ok(
      hImmediate.doc.getElementById('fa-pwa-banner-wrap'),
      'Banner must mount immediately without waiting on footy-ui-deferred.min.css'
    );
    assert.strictEqual(
      hImmediate.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
      1,
      'pwa_banner_shown must fire immediately when banner mounts'
    );
    hImmediate.dispatchWindowEvent('appinstalled');
    assert.strictEqual(
      hImmediate.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'appinstalled must remove mounted PWA banner'
    );
    console.log(
      '✓ 9. renderPWABanner() mounts immediately with co-located pwa.css (no wait on footy-ui-deferred.min.css)'
    );
  }

  // 10. First-visit deferral, 1-puzzle/2nd-day unlock, and manual install trigger bypassing cooldown
  {
    const baseNow = Date.UTC(2026, 5, 10, 12, 0, 0);
    const hFresh = createPwaVmHarness({ readyState: 'complete', nowMs: baseNow });
    hFresh.exports.initPWAInstall(true);

    let promptCalls = 0;
    const earlyPrompt = {
      preventDefault() {},
      prompt() {
        promptCalls += 1;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    };
    hFresh.dispatchWindowEvent('beforeinstallprompt', earlyPrompt);
    assert.strictEqual(
      hFresh.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Clean first visit must defer automatic banner mounting even after beforeinstallprompt'
    );
    assert.strictEqual(
      hFresh.exports.getPWAInstallState().canPrompt,
      true,
      'beforeinstallprompt must remain buffered in memory on clean first visit'
    );

    // Even with a dismissal cooldown active, triggerManualPWAInstall must bypass it and invoke buffered prompt
    hFresh.localStorage.setItem('playmaker_pwa_dismissed', String(baseNow));
    const manualRes = await hFresh.exports.triggerManualPWAInstall({
      entrySource: 'settings_install_row',
    });
    assert.strictEqual(promptCalls, 1, 'Manual install trigger must invoke buffered prompt');
    assert.strictEqual(manualRes.status, 'accepted');
    assert.ok(
      hFresh.trackedEvents.some(
        (e) => e.name === 'pwa_install_click' && e.params.entry_source === 'settings_install_row'
      ),
      'Manual install trigger must track entry_source'
    );

    // 1 completed puzzle unlocks automatic banner on the same UTC day
    const hPuzzle = createPwaVmHarness({
      readyState: 'complete',
      nowMs: baseNow,
      initialStorage: {
        footy_v2_top_transfers: JSON.stringify({ played: 1, won: 1 }),
      },
    });
    hPuzzle.exports.initPWAInstall(true);
    hPuzzle.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.ok(
      hPuzzle.doc.getElementById('fa-pwa-banner-wrap'),
      '1 completed puzzle in localStorage must unlock automatic PWA banner'
    );

    // Standalone state returns { status: 'installed' }
    const hStandalone = createPwaVmHarness({ standaloneMedia: true, readyState: 'complete' });
    assert.strictEqual(hStandalone.exports.getPWAInstallState().installed, true);
    const stRes = await hStandalone.exports.triggerManualPWAInstall();
    assert.strictEqual(stRes.status, 'installed');

    console.log(
      '✓ 10. First-visit deferral, 1-puzzle unlock, buffered prompt retention, and manual install trigger verified'
    );
  }

  // 11. Modal-open guard defers #fa-pwa-banner-wrap on FootyDialog.isOpen(), #result-modal,
  //     #fa-settings-modal, and #fa-cookie-consent-banner, then mounts after footy:dialog-change
  {
    const h = createPwaVmHarness({
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    h.exports.initPWAInstall(true);

    // (a) FootyDialog.isOpen() blocks mountPWABanner and queues it
    h.setDialogOpen(true);
    h.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Banner must not mount while FootyDialog.isOpen() is true'
    );
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
      0,
      'Deferred banner must not fire pwa_banner_shown while modal is open'
    );

    // Closing dialog fires footy:dialog-change -> schedules settle timer
    h.setDialogOpen(false);
    h.dispatchWindowEvent('footy:dialog-change');
    const firstSettle = h.timeouts.find((t) => t.delay === 300);
    assert.ok(firstSettle, 'footy:dialog-change must schedule settle timer');

    // Re-opening another dialog during settle cancels the pending settle timer
    h.setDialogOpen(true);
    h.dispatchWindowEvent('footy:dialog-change');
    assert.ok(
      h.clearedTimeouts.has(firstSettle.id),
      'Opening another dialog during settle must cancel pending settle timer'
    );

    // Closing again schedules a fresh settle timer and mounts banner cleanly
    h.setDialogOpen(false);
    h.dispatchWindowEvent('footy:dialog-change');
    const secondSettle = h.timeouts.filter((t) => t.delay === 300).pop();
    assert.ok(secondSettle && secondSettle.id !== firstSettle.id);
    secondSettle.fn();
    assert.ok(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      'Queued banner must mount after footy:dialog-change and settle delay'
    );
    assert.strictEqual(
      h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
      1,
      'pwa_banner_shown must fire once when deferred banner finally mounts'
    );

    // (b) #result-modal, #fa-settings-modal, and #fa-cookie-consent-banner each block banner mounting
    for (const blockerId of ['result-modal', 'fa-settings-modal', 'fa-cookie-consent-banner']) {
      const hb = createPwaVmHarness({
        readyState: 'complete',
        initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
      });
      hb.exports.initPWAInstall(true);
      const blocker = hb.doc.createElement('div');
      blocker.id = blockerId;
      hb.doc.body.appendChild(blocker);
      hb.dispatchWindowEvent('beforeinstallprompt', {
        preventDefault() {},
        prompt() {},
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      assert.strictEqual(
        hb.doc.getElementById('fa-pwa-banner-wrap'),
        null,
        `Banner must not mount while #${blockerId} is open`
      );
      blocker.classList.add('hidden');
      hb.dispatchWindowEvent('footy:dialog-change');
      const st = hb.timeouts.find((t) => t.delay === 300);
      assert.ok(st, `Closing #${blockerId} + footy:dialog-change should schedule settle timer`);
      st.fn();
      assert.ok(
        hb.doc.getElementById('fa-pwa-banner-wrap'),
        `Banner must mount after #${blockerId} hides and settle delay completes`
      );
    }

    // (c) handleDialogChange() must not mount banner on non-iOS when no deferredInstallPrompt is available
    {
      const hNoPrompt = createPwaVmHarness({
        readyState: 'complete',
        initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
      });
      const blocker = hNoPrompt.doc.createElement('div');
      blocker.id = 'fa-settings-modal';
      hNoPrompt.doc.body.appendChild(blocker);
      hNoPrompt.exports.renderPWABanner();
      blocker.classList.add('hidden');
      hNoPrompt.dispatchWindowEvent('footy:dialog-change');
      const st = hNoPrompt.timeouts.find(
        (t) => t.delay === 300 && !hNoPrompt.clearedTimeouts.has(t.id)
      );
      if (st) st.fn();
      assert.strictEqual(
        hNoPrompt.doc.getElementById('fa-pwa-banner-wrap'),
        null,
        'handleDialogChange() must not mount #fa-pwa-banner-wrap when deferredInstallPrompt is null on non-iOS'
      );
    }

    console.log(
      '✓ 11. Modal-open guard defers #fa-pwa-banner-wrap across all modals and mounts cleanly on footy:dialog-change'
    );
  }

  // 12. Synchronous puzzle-completion race protection (storage.recordResult -> runtimeState._pc before FootyModal.show)
  {
    const h = createPwaVmHarness({
      readyState: 'complete',
      initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
    });
    h.exports.initPWAInstall(true);
    assert.strictEqual(
      typeof h.runtimeState._pc,
      'function',
      'initPWAInstall must bind runtimeState._pc to handlePuzzleCompleted'
    );

    // Buffer a deferredInstallPrompt while a modal is open, then simulate a later puzzle completion
    h.setDialogOpen(true);
    h.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {},
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    h.setDialogOpen(false);

    // Simulate synchronous storage.recordResult() invoking runtimeState._pc() right BEFORE #result-modal opens
    h.runtimeState._pc();
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'handlePuzzleCompleted must defer past the current turn instead of mounting synchronously'
    );

    // Immediately in the same turn, FootyModal.show() opens #result-modal
    const resultModal = h.doc.createElement('div');
    resultModal.id = 'result-modal';
    h.doc.body.appendChild(resultModal);
    h.setDialogOpen(true);

    // When the short puzzle-completion defer timer fires, #result-modal is already open -> stays queued
    const puzzleTimer = h.timeouts.find((t) => t.delay === 150);
    assert.ok(puzzleTimer, 'handlePuzzleCompleted should schedule short defer timer');
    puzzleTimer.fn();
    assert.strictEqual(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Deferred puzzle completion must NOT mount banner while #result-modal is open'
    );

    // Closing #result-modal dispatches footy:dialog-change and mounts banner cleanly
    resultModal.classList.add('hidden');
    h.setDialogOpen(false);
    h.dispatchWindowEvent('footy:dialog-change');
    const settleTimer = h.timeouts.find((t) => t.delay === 300);
    assert.ok(settleTimer, 'Closing #result-modal must trigger settle timer');
    settleTimer.fn();
    assert.ok(
      h.doc.getElementById('fa-pwa-banner-wrap'),
      'Banner must mount cleanly after #result-modal closes'
    );
    console.log(
      '✓ 12. Synchronous puzzle-completion race protection defers handlePuzzleCompleted until #result-modal closes'
    );
  }

  // 13. Throwing/rejecting install prompts and missing userChoice outcome
  {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const expectedGuidance =
        'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".';

      // 13a. Banner install click: synchronous prompt() throw, rejecting prompt(), rejecting userChoice
      const bannerCases = [
        {
          label: 'throwing prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              throw new Error('prompt failed synchronously');
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'rejecting prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              return Promise.reject(new Error('prompt promise rejected'));
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'rejecting userChoice',
          makeEvent: () => {
            let rejectChoice;
            const userChoice = new Promise((_resolve, reject) => {
              rejectChoice = reject;
            });
            return {
              preventDefault() {},
              prompt() {
                rejectChoice(new Error('userChoice rejected'));
              },
              userChoice,
            };
          },
        },
      ];

      for (const tc of bannerCases) {
        const h = createPwaVmHarness({
          readyState: 'complete',
          initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
        });
        h.exports.initPWAInstall(true);
        h.dispatchWindowEvent('beforeinstallprompt', tc.makeEvent());
        assert.ok(
          h.doc.getElementById('fa-pwa-banner-wrap'),
          `Banner must mount before testing ${tc.label}`
        );

        await h.doc.getElementById('fa-pwa-btn-install').click();

        assert.strictEqual(
          h.toastMessages.length,
          1,
          `Banner ${tc.label} must display fallback guidance toast`
        );
        assert.strictEqual(h.toastMessages[0], expectedGuidance);
        assert.deepStrictEqual(
          h.announcements,
          [{ msg: expectedGuidance, politeness: 'polite' }],
          `Banner ${tc.label} must announce fallback guidance politely`
        );
        assert.strictEqual(
          h.doc.getElementById('fa-pwa-banner-wrap'),
          null,
          `Banner ${tc.label} must remove banner`
        );
        assert.strictEqual(
          h.localStorage.getItem('playmaker_pwa_dismissed'),
          null,
          `Banner ${tc.label} must not set 7-day dismissal cooldown`
        );
        assert.strictEqual(
          h.trackedEvents.some((e) => e.name === 'pwa_prompt_dismissed'),
          false,
          `Banner ${tc.label} must not fire pwa_prompt_dismissed`
        );

        // Lock reset: a subsequent beforeinstallprompt can mount and accept cleanly
        let retryPromptCalls = 0;
        h.dispatchWindowEvent('beforeinstallprompt', {
          preventDefault() {},
          prompt() {
            retryPromptCalls += 1;
          },
          userChoice: Promise.resolve({ outcome: 'accepted' }),
        });
        assert.ok(
          h.doc.getElementById('fa-pwa-banner-wrap'),
          `Banner must remount on retry after ${tc.label}`
        );
        await h.doc.getElementById('fa-pwa-btn-install').click();
        assert.strictEqual(retryPromptCalls, 1, `Retry after ${tc.label} must invoke prompt()`);
        assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
      }

      // 11b. Banner userChoice resolving without an outcome property
      {
        const h = createPwaVmHarness({
          readyState: 'complete',
          initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
        });
        h.exports.initPWAInstall(true);
        h.dispatchWindowEvent('beforeinstallprompt', {
          preventDefault() {},
          prompt() {},
          userChoice: Promise.resolve(undefined),
        });
        await h.doc.getElementById('fa-pwa-btn-install').click();
        assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
        assert.strictEqual(h.toastMessages.length, 0);
      }

      // 11c. triggerManualPWAInstall: synchronous throw, rejecting prompt(), rejecting userChoice
      const manualCases = [
        {
          label: 'throwing prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              throw new Error('manual prompt throw');
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'rejecting prompt()',
          makeEvent: () => ({
            preventDefault() {},
            prompt() {
              return Promise.reject(new Error('manual prompt reject'));
            },
            userChoice: Promise.resolve({ outcome: 'accepted' }),
          }),
        },
        {
          label: 'rejecting userChoice',
          makeEvent: () => {
            let rejectChoice;
            const userChoice = new Promise((_resolve, reject) => {
              rejectChoice = reject;
            });
            return {
              preventDefault() {},
              prompt() {
                rejectChoice(new Error('manual userChoice reject'));
              },
              userChoice,
            };
          },
        },
      ];

      for (const tc of manualCases) {
        const h = createPwaVmHarness({ readyState: 'complete' });
        h.exports.initPWAInstall(true);
        h.dispatchWindowEvent('beforeinstallprompt', tc.makeEvent());

        const res = await h.exports.triggerManualPWAInstall({
          entrySource: 'settings_install_row',
        });
        assert.strictEqual(
          res.status,
          'fallback_toast',
          `Manual ${tc.label} must resolve to { status: 'fallback_toast' }`
        );
        assert.strictEqual(
          h.toastMessages.length,
          1,
          `Manual ${tc.label} must show fallback guidance toast`
        );
        assert.strictEqual(h.toastMessages[0], expectedGuidance);
        assert.deepStrictEqual(
          h.announcements,
          [{ msg: expectedGuidance, politeness: 'polite' }],
          `Manual ${tc.label} must announce fallback guidance politely`
        );
        assert.strictEqual(
          h.localStorage.getItem('playmaker_pwa_dismissed'),
          null,
          `Manual ${tc.label} must not set dismissal cooldown`
        );
        assert.strictEqual(
          h.trackedEvents.some((e) => e.name === 'pwa_prompt_dismissed'),
          false,
          `Manual ${tc.label} must not fire pwa_prompt_dismissed`
        );

        // Lock reset: manualPrompting must be false so a subsequent retry is not blocked as 'busy'
        let retryCalls = 0;
        h.dispatchWindowEvent('beforeinstallprompt', {
          preventDefault() {},
          prompt() {
            retryCalls += 1;
          },
          userChoice: Promise.resolve({ outcome: 'accepted' }),
        });
        const retryRes = await h.exports.triggerManualPWAInstall({
          entrySource: 'settings_install_row',
        });
        assert.strictEqual(retryCalls, 1, `Manual retry after ${tc.label} must invoke prompt()`);
        assert.strictEqual(retryRes.status, 'accepted');
      }

      // 11d. triggerManualPWAInstall userChoice resolving without an outcome property
      {
        const h = createPwaVmHarness({ readyState: 'complete' });
        h.exports.initPWAInstall(true);
        h.dispatchWindowEvent('beforeinstallprompt', {
          preventDefault() {},
          prompt() {},
          userChoice: Promise.resolve({}),
        });
        const res = await h.exports.triggerManualPWAInstall();
        assert.strictEqual(res.status, 'dismissed');
      }

      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        unhandled.length,
        0,
        `Expected zero unhandled rejections, got: ${unhandled.map(String).join('; ')}`
      );
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
    console.log(
      '✓ 13. Throwing/rejecting banner and manual install prompts show fallback guidance without unhandled rejections'
    );
  }

  // 14. Manual PWA install from #fa-settings-modal does not queue or mount auto-banners on modal close
  {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
    const iosSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

    const flushActiveTimers = (h) => {
      for (const t of [...h.timeouts]) {
        if (!h.clearedTimeouts.has(t.id) && (t.delay === 300 || t.delay === 2500)) {
          t.fn();
        }
      }
    };

    const makePromptEvent = (outcome) => {
      if (outcome === 'rejected') {
        return {
          preventDefault() {},
          prompt() {
            return Promise.reject(new Error('prompt rejected'));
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

    // 14a. Cold and warm manual installs with #fa-settings-modal open across Android & Desktop
    for (const [platformLabel, userAgent] of [
      ['Android', androidUa],
      ['Desktop', desktopUa],
    ]) {
      for (const mode of ['cold', 'warm']) {
        for (const outcome of ['accepted', 'dismissed', 'rejected']) {
          const h = createPwaVmHarness({
            userAgent,
            readyState: 'complete',
            runHeadShim: mode === 'cold',
            initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
          });
          const settingsModal = h.doc.createElement('div');
          settingsModal.id = 'fa-settings-modal';
          h.doc.body.appendChild(settingsModal);

          if (mode === 'warm') {
            h.exports.initPWAInstall(true);
            h.dispatchWindowEvent('beforeinstallprompt', makePromptEvent(outcome));
            assert.strictEqual(
              h.doc.getElementById('fa-pwa-banner-wrap'),
              null,
              `${platformLabel} (${mode}/${outcome}): banner must stay hidden while #fa-settings-modal is open`
            );
          } else {
            // Cold load: head shim buffers beforeinstallprompt before pwa.js loads
            h.dispatchWindowEvent('beforeinstallprompt', makePromptEvent(outcome));
            h.loadPwaModule();
          }

          const res = await h.exports.triggerManualPWAInstall({
            entrySource: 'settings_install_row',
          });
          const expectedStatus = outcome === 'rejected' ? 'fallback_toast' : outcome;
          assert.strictEqual(
            res.status,
            expectedStatus,
            `${platformLabel} (${mode}/${outcome}): unexpected manual install status`
          );

          // Close #fa-settings-modal and fire footy:dialog-change -> must NOT mount auto-banner
          settingsModal.classList.add('hidden');
          h.dispatchWindowEvent('footy:dialog-change');
          flushActiveTimers(h);
          assert.strictEqual(
            h.doc.getElementById('fa-pwa-banner-wrap'),
            null,
            `${platformLabel} (${mode}/${outcome}): closing #fa-settings-modal must not mount #fa-pwa-banner-wrap`
          );
          assert.strictEqual(
            h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
            0,
            `${platformLabel} (${mode}/${outcome}): must not emit pwa_banner_shown`
          );

          // Subsequent beforeinstallprompt later in the same session still works normally
          h.dispatchWindowEvent('beforeinstallprompt', makePromptEvent('accepted'));
          assert.ok(
            h.doc.getElementById('fa-pwa-banner-wrap'),
            `${platformLabel} (${mode}/${outcome}): later beforeinstallprompt must still mount banner`
          );
        }
      }
    }

    // 14b. Cold and warm manual installs on iOS with #fa-settings-modal open
    for (const mode of ['cold', 'warm']) {
      for (const closeBtnId of ['fa-pwa-ios-close', 'fa-pwa-ios-done']) {
        const h = createPwaVmHarness({
          userAgent: iosSafariUa,
          readyState: 'complete',
          initialStorage: { playmaker_pwa_first_visit_utc: '2020-01-01' },
        });
        const settingsModal = h.doc.createElement('div');
        settingsModal.id = 'fa-settings-modal';
        h.doc.body.appendChild(settingsModal);

        if (mode === 'warm') {
          // Warm load: initPWAInstall schedules 2500ms timer, and even if it fires while settings is open,
          // manual install must clear pendingBannerDisplay and pendingIosTimer.
          h.exports.initPWAInstall(true);
          const iosTimer = h.timeouts.find((t) => t.delay === 2500);
          assert.ok(iosTimer, 'Warm iOS initPWAInstall should schedule 2500ms timer');
          if (closeBtnId === 'fa-pwa-ios-done') {
            h.clearedTimeouts.add(iosTimer.id);
            iosTimer.fn();
            assert.strictEqual(h.doc.getElementById('fa-pwa-banner-wrap'), null);
          }
        }

        const res = await h.exports.triggerManualPWAInstall({
          entrySource: 'settings_install_row',
        });
        assert.strictEqual(res.status, 'ios_sheet', `iOS (${mode}): must open manual iOS sheet`);
        assert.ok(
          h.doc.getElementById('fa-pwa-ios-modal'),
          `iOS (${mode}): #fa-pwa-ios-modal must render`
        );
        if (mode === 'cold') {
          assert.strictEqual(
            h.timeouts.some((t) => t.delay === 2500 && !h.clearedTimeouts.has(t.id)),
            false,
            'Cold iOS manual install must not schedule a 2500ms auto-banner timer'
          );
        }

        // Close #fa-settings-modal and #fa-pwa-ios-modal, then fire footy:dialog-change
        settingsModal.classList.add('hidden');
        await h.doc.getElementById(closeBtnId).click();
        assert.strictEqual(h.doc.getElementById('fa-pwa-ios-modal'), null);
        assert.strictEqual(
          h.localStorage.getItem('playmaker_pwa_dismissed'),
          null,
          `iOS (${mode}/${closeBtnId}): manual sheet close must preserve retryability (no cooldown)`
        );

        h.dispatchWindowEvent('footy:dialog-change');
        flushActiveTimers(h);
        assert.strictEqual(
          h.doc.getElementById('fa-pwa-banner-wrap'),
          null,
          `iOS (${mode}/${closeBtnId}): closing #fa-pwa-ios-modal must not mount #fa-pwa-banner-wrap after 300ms or 2500ms`
        );
        assert.strictEqual(
          h.trackedEvents.filter((e) => e.name === 'pwa_banner_shown').length,
          0,
          `iOS (${mode}/${closeBtnId}): must not emit pwa_banner_shown`
        );
      }
    }

    console.log(
      '✓ 14. Cold and warm manual PWA installs with #fa-settings-modal open do not mount auto-banners on modal close'
    );
  }

  console.log('\nAll PWA install lifecycle tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
