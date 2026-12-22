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

function transformPwaModuleForVm(source) {
  // Strip ES module imports and convert exported functions into plain declarations returned at the end.
  const withoutImports = source.replace(/^import\s+[\s\S]*?;\s*$/gm, '');
  const withoutExports = withoutImports.replace(/^export\s+function\s+/gm, 'function ');
  return `${withoutExports}\nmoduleExports.showIOSInstallSheet = showIOSInstallSheet;\nmoduleExports.renderPWABanner = renderPWABanner;\nmoduleExports.initPWAInstall = initPWAInstall;\n`;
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
  } = options;

  let currentNow = nowMs;
  const store = Object.assign({}, initialStorage);
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  const trackedEvents = [];
  const toastMessages = [];
  const dialogOpens = [];
  const dialogCloses = [];
  const swRegistrations = [];
  const windowListeners = {};
  const timeouts = [];
  const bodyChildren = [];
  const virtualElements = new Map();

  function makeElement(tag, id = '') {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id,
      className: '',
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

  const MockDate = {
    now: () => currentNow,
  };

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
      timeouts.push({ fn, delay });
      return timeouts.length;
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
    getDisplayMode: () =>
      standaloneMedia || navigatorStandalone || String(referrer).includes('android-app://')
        ? 'standalone'
        : 'browser',
    FootyDialog: {
      open(overlay, opts) {
        dialogOpens.push({ overlay, opts });
      },
      close(overlay) {
        dialogCloses.push(overlay);
      },
      getFocusableElements() {
        return [];
      },
    },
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
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(PWA_VM_CODE, sandbox, { filename: 'src/footy-ui/js/pwa.js' });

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
    doc,
    localStorage,
    store,
    swRegistrations,
    windowListeners,
    timeouts,
    trackedEvents,
    toastMessages,
    dialogOpens,
    dialogCloses,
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
    const h = createPwaVmHarness({ readyState: 'complete' });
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
    const hDismiss = createPwaVmHarness({ userAgent: androidUa, readyState: 'complete' });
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
    const hIos = createPwaVmHarness({ userAgent: iosSafariUa, readyState: 'complete' });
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

    // iPadOS touch Mac is detected; CriOS / FxiOS / desktop Mac are excluded
    const ipadUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const hIpad = createPwaVmHarness({ userAgent: ipadUa, maxTouchPoints: 5 });
    hIpad.exports.initPWAInstall();
    assert.ok(hIpad.timeouts.some((t) => t.delay === 2500));

    for (const [label, opts] of [
      ['desktop Mac', { userAgent: ipadUa, maxTouchPoints: 0 }],
      ['iOS Chrome (CriOS)', { userAgent: `${iosSafariUa} CriOS/126.0.0.0` }],
      ['iOS Firefox (FxiOS)', { userAgent: `${iosSafariUa} FxiOS/126.0` }],
    ]) {
      const hExcl = createPwaVmHarness(opts);
      hExcl.exports.initPWAInstall();
      assert.strictEqual(
        hExcl.timeouts.find((t) => t.delay === 2500),
        undefined,
        `${label} must not trigger iOS install banner`
      );
    }
    console.log('✓ 4. pwa.js detects iOS Safari/iPadOS and manages iOS install sheet lifecycle');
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

  console.log('\nAll PWA install lifecycle tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
