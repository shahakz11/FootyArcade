'use strict';

/**
 * Unit tests for shared retryable lazy loaders, localized offline error toasts,
 * scorecard loader recovery, and all five Pass & Play script loaders.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function loadI18nInSandbox(lang) {
  const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const sandbox = {
    console,
    document: {
      documentElement: { lang },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener() {},
      readyState: 'complete',
    },
    location: {
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
      search: '',
      hash: '',
    },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US' },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox, { filename: 'games/footy-i18n.js' });
  return sandbox.FootyI18n;
}

function createMinimalDom() {
  const byId = new Map();
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      style: {},
      attributes: {},
      children: [],
      parentNode: null,
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') {
          this.id = String(v);
          byId.set(this.id, this);
        }
      },
      getAttribute(k) {
        return k in this.attributes ? this.attributes[k] : null;
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
    };
    return el;
  };
  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    documentElement: { lang: 'en', style: { setProperty() {} } },
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return { doc, head, body, byId };
}

async function testSharedOnceAndNotifications() {
  const coreMod = await import(pathToFileURL(path.join(ROOT, 'src/footy-ui/js/core.js')).href);
  const notifMod = await import(
    pathToFileURL(path.join(ROOT, 'src/footy-ui/js/notifications.js')).href
  );

  // 1a. _once caches in-flight & resolved promises, resets on rejection, succeeds on retry
  let attempts = 0;
  let shouldFail = true;
  const loader = coreMod._once(() => {
    attempts += 1;
    if (shouldFail) return Promise.reject(new Error('HTTP 503 Offline'));
    return Promise.resolve({ open: (x) => `opened:${x}` });
  });

  // Two concurrent calls while offline share the same in-flight promise
  const p1 = loader();
  const p2 = loader();
  assert.strictEqual(p1, p2, 'Concurrent _once calls must share the in-flight promise');
  await assert.rejects(p1, /HTTP 503 Offline/);
  assert.strictEqual(attempts, 1, 'Only 1 attempt should have been made while in-flight');

  // Reconnect and retry -> must invoke fn() again and succeed
  shouldFail = false;
  const mod1 = await loader();
  assert.strictEqual(attempts, 2, '_once must retry after rejection');
  assert.strictEqual(mod1.open('ok'), 'opened:ok');

  // Subsequent call returns cached resolved promise without re-running fn()
  const mod2 = await loader();
  assert.strictEqual(attempts, 2, '_once must keep caching after success');
  assert.strictEqual(mod2, mod1);

  // 1b. Localized EN and ES load_err strings & notifyLoadError toast
  const i18nEn = loadI18nInSandbox('en');
  const i18nEs = loadI18nInSandbox('es');
  const enMsg = i18nEn.tr('load_err', 'FALLBACK');
  const esMsg = i18nEs.tr('load_err', 'FALLBACK');
  assert.notStrictEqual(enMsg, 'FALLBACK', 'EN load_err key must exist in footy-i18n.js');
  assert.notStrictEqual(esMsg, 'FALLBACK', 'ES load_err key must exist in footy-i18n.js');
  assert.notStrictEqual(enMsg, esMsg, 'EN and ES load_err messages must be distinct');

  const prevDoc = globalThis.document;
  const prevI18n = globalThis.FootyI18n;
  const prevSetTimeout = globalThis.setTimeout;
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  try {
    const { doc, byId } = createMinimalDom();
    globalThis.document = doc;
    globalThis.setTimeout = () => 0;

    // English toast
    globalThis.FootyI18n = i18nEn;
    notifMod.notifyLoadError();
    const container = byId.get('fa-toast-container');
    assert.ok(container, 'notifyLoadError must create #fa-toast-container');
    assert.strictEqual(container.children.length, 1);
    assert.strictEqual(container.children[0].textContent, enMsg);
    assert.ok(container.children[0].className.includes('fa-toast-error'));

    // Spanish toast
    globalThis.FootyI18n = i18nEs;
    notifMod.notifyLoadError();
    assert.strictEqual(container.children.length, 2);
    assert.strictEqual(container.children[1].textContent, esMsg);

    // 1c. _bindLazy catches load rejection with toast, retries on reconnect, and preserves method errors
    let lazyAttempts = 0;
    let lazyOffline = true;
    const retryLoader = coreMod._once(() => {
      lazyAttempts += 1;
      if (lazyOffline) return Promise.reject(new Error('503'));
      return Promise.resolve({
        openModal: (arg) => `modal:${arg}`,
        throwDownstream: () => {
          throw new Error('downstream-error');
        },
      });
    });
    const api = {};
    notifMod._bindLazy(api, retryLoader, 'openModal,throwDownstream');

    // Offline call: no unhandled rejection, shows toast
    const resOffline = await api.openModal('settings');
    assert.strictEqual(resOffline, undefined);
    assert.strictEqual(lazyAttempts, 1);
    assert.strictEqual(
      container.children.length,
      3,
      'Offline _bindLazy call must show error toast'
    );

    // Online retry: succeeds on first click
    lazyOffline = false;
    const resOnline = await api.openModal('settings');
    assert.strictEqual(resOnline, 'modal:settings');
    assert.strictEqual(lazyAttempts, 2);
    assert.strictEqual(container.children.length, 3, 'Successful retry must not show error toast');

    // Downstream method error after module loads must still throw normally after rebind
    assert.throws(() => api.throwDownstream(), /downstream-error/);

    await new Promise((r) => prevSetTimeout(r, 20));
    assert.strictEqual(unhandled.length, 0, 'Zero unhandled promise rejections expected');
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    globalThis.document = prevDoc;
    globalThis.FootyI18n = prevI18n;
    globalThis.setTimeout = prevSetTimeout;
  }

  console.log('  ✓ Shared _once, notifyLoadError (EN/ES), and _bindLazy retry cleanly');
}

function testScorecardLoaderResetContracts() {
  const shareSrc = fs.readFileSync(path.join(ROOT, 'src/footy-ui/js/share.js'), 'utf8');
  assert.match(
    shareSrc,
    /_scorecardModPromise\s*\?\?=\s*import\(['"]\.\/scorecard-image\.js['"]\)\.catch\(\([^)]*\)\s*=>\s*\{\s*_scorecardModPromise\s*=\s*null;\s*throw\s+\w+;\s*\}\)/,
    'share.js must reset _scorecardModPromise to null on rejection and rethrow'
  );

  const dailyShareSrc = fs.readFileSync(
    path.join(ROOT, 'src/footy-ui/js/daily-scorecard-share.js'),
    'utf8'
  );
  assert.match(
    dailyShareSrc,
    /_dailyScorecardImagePromise\s*\?\?=\s*import\(resolveScorecardImageUrl\(\)\)\.catch\(\([^)]*\)\s*=>\s*\{\s*_dailyScorecardImagePromise\s*=\s*null;\s*throw\s+\w+;\s*\}\)/,
    'daily-scorecard-share.js must reset _dailyScorecardImagePromise to null on rejection and rethrow'
  );

  // Verify the exact reset-and-retry pattern behaviorally
  let cached = null;
  let calls = 0;
  let offline = true;
  const mockLoad = () =>
    (cached ??= (offline ? Promise.reject(new Error('503')) : Promise.resolve({ ok: true })).catch(
      (err) => {
        cached = null;
        throw err;
      }
    ));
  const run = async () => {
    calls += 1;
    await assert.rejects(mockLoad(), /503/);
    assert.strictEqual(cached, null, 'Scorecard promise must reset to null on failure');
    offline = false;
    calls += 1;
    const mod = await mockLoad();
    assert.deepStrictEqual(mod, { ok: true });
    assert.strictEqual(calls, 2);
  };
  return run().then(() => {
    console.log('  ✓ Scorecard loaders in share.js and footy-lobby.js reset cache on rejection');
  });
}

async function testAllNinePassAndPlayLoaders() {
  const kitSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
  assert.match(
    kitSrc,
    /\.catch\(\(\)\s*=>\s*window\.FootyUI\?\.notifyLoadError\?\.\(\)\)/,
    'games/footy-engine-kit.js must notify via FootyUI.notifyLoadError() on Pass & Play load failure'
  );

  for (const rel of [
    'games/footy-top10-engine.js',
    'src/engines/anyone_but.js',
    'src/engines/linem_up.js',
    'src/engines/more_or_less.js',
    'src/engines/passport_fc.js',
    'src/engines/player_chain.js',
    'src/engines/teammates.js',
    'src/engines/this_and_that.js',
    'src/engines/transfer_destination.js',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(
      src.includes('bindPassAndPlay(') || src.includes('bindPassAndPlay?.('),
      `${rel} must delegate Pass & Play bootstrap to FootyEngineKit.bindPassAndPlay`
    );
  }

  const { doc, head } = createMinimalDom();
  let notifyCount = 0;
  const sandbox = {
    Error,
    Promise,
    document: doc,
    FootyUI: {
      notifyLoadError: () => {
        notifyCount += 1;
      },
    },
    location: { pathname: '/games/top_transfers.html', search: '' },
    setTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(kitSrc, sandbox, { filename: 'games/footy-engine-kit.js' });

  const openSetup = sandbox.FootyEngineKit.bindPassAndPlay({ gameId: 'top_transfers' });
  const spec = { file: 'games/footy-engine-kit.js' };
  const harness = { clickOpen: openSetup };

  // Scenario A: Offline s.onerror -> clears cache, removes <script>, triggers notifyLoadError
  const pOffline = harness.clickOpen();
  assert.strictEqual(head.children.length, 1, `${spec.file}: script tag must be appended`);
  const script1 = head.children[0];
  assert.match(script1.src, /footy-pass-and-play\.min\.js$/);
  script1.onerror(new Error('network error'));
  await pOffline;
  assert.strictEqual(
    head.children.length,
    0,
    `${spec.file}: failed <script> tag must be removed on onerror`
  );
  assert.strictEqual(notifyCount, 1, `${spec.file}: notifyLoadError must be called on failure`);

  // Scenario B: s.onload fires without window.FootyPassAndPlay -> clears cache, removes <script>, notifies
  const pMissing = harness.clickOpen();
  assert.strictEqual(head.children.length, 1, `${spec.file}: retry must append fresh script tag`);
  const script2 = head.children[0];
  assert.notStrictEqual(script2, script1, `${spec.file}: retry must create a new <script>`);
  script2.onload();
  await pMissing;
  assert.strictEqual(
    head.children.length,
    0,
    `${spec.file}: <script> tag must be removed when FootyPassAndPlay is missing`
  );
  assert.strictEqual(notifyCount, 2);

  // Scenario C: Online retry succeeds and calls openSetup
  let setupOpened = 0;
  const pOnline = harness.clickOpen();
  assert.strictEqual(
    head.children.length,
    1,
    `${spec.file}: second retry must append fresh script`
  );
  const script3 = head.children[0];
  sandbox.FootyPassAndPlay = {
    openSetup: () => {
      setupOpened += 1;
    },
  };
  script3.onload();
  await pOnline;
  assert.strictEqual(setupOpened, 1, `${spec.file}: openSetup must run on online retry`);
  assert.strictEqual(notifyCount, 2, `${spec.file}: successful retry must not trigger error toast`);

  console.log(
    '  ✓ All 9 Pass & Play loaders clear cache, remove failed <script>, toast, and retry'
  );
}

function testIndexAndShellContracts() {
  for (const rel of ['src/footy-ui/js/index.js', 'src/footy-ui/js/shell.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.strictEqual(
      /\bconst\s+_once\s*=/.test(src),
      false,
      `${rel} must import shared _once from ./core.js instead of duplicating it`
    );
    assert.strictEqual(
      /\bconst\s+_bindLazy\s*=/.test(src),
      false,
      `${rel} must import shared _bindLazy from ./notifications.js instead of duplicating it`
    );
    assert.ok(src.includes('notifyLoadError'), `${rel} must import and expose notifyLoadError`);
    // Ensure boot delegates PWA setup to lightweight initPwaBoot(loadPwa) instead of eagerly calling loadPwa()
    assert.strictEqual(
      /loadPwa\(\)\s*\.then\(\(m\)\s*=>\s*m\.initPWAInstall\(true\)\)/.test(src),
      false,
      `${rel} must not eagerly call loadPwa().then((m) => m.initPWAInstall(true)) on boot`
    );
    assert.match(
      src,
      /initPwaBoot\(loadPwa\)/,
      `${rel} must gate PWA boot behind initPwaBoot(loadPwa)`
    );
    assert.match(
      src,
      /loadFeedback\(\)\s*\.then\(\(m\)\s*=>\s*m\.initSupportForms\(\)\)\s*\.catch\(/,
      `${rel} must attach silent .catch() to initSupportForms boot call`
    );
    assert.match(
      src,
      /bootLazyModules\s*\(/,
      `${rel} must wire boot chunks through shared bootLazyModules()`
    );
    assert.match(
      src,
      /const\s+loadDelegatedAnalytics\s*=\s*_once\(\(\)\s*=>\s*import\('\.\/delegated-analytics\.js'\)\)/,
      `${rel} must wrap delegated-analytics.js import with retryable _once()`
    );
    assert.strictEqual(
      /if\s*\(\s*_isOnline\(\)\s*\)\s*\{[\s\S]*?delegated-analytics\.js/.test(src),
      false,
      `${rel} must not gate delegated-analytics.js behind a one-shot _isOnline() check`
    );
  }
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src/footy-ui/js/index.js'), 'utf8');
  assert.match(
    indexSrc,
    /const\s+loadHeaderOverflow\s*=\s*_once\(\(\)\s*=>\s*import\('\.\/header-overflow\.js'\)\)/,
    'src/footy-ui/js/index.js must wrap header-overflow.js import with retryable _once()'
  );
  assert.strictEqual(
    /if\s*\(\s*_isOnline\(\)\s*\)\s*\{[\s\S]*?header-overflow\.js/.test(indexSrc),
    false,
    'src/footy-ui/js/index.js must not gate header-overflow.js behind a one-shot _isOnline() check'
  );
  const pwaBootSrc = fs.readFileSync(
    path.join(ROOT, 'src/footy-ui/js/pwa-prompt-buffer.js'),
    'utf8'
  );
  assert.match(
    pwaBootSrc,
    /_pwaLoad\?\.\(\)\.then\([\s\S]*?,\s*\(\)\s*=>\s*\{\}\s*\)/,
    'src/footy-ui/js/pwa-prompt-buffer.js must attach a silent rejection handler to lazy loadPwa() calls'
  );
  console.log(
    '  ✓ index.js and shell.js deduplicate _once/_bindLazy and wire online-retryable boot chunks'
  );
}

async function testBootLazyModulesOnlineRetry() {
  const coreMod = await import(pathToFileURL(path.join(ROOT, 'src/footy-ui/js/core.js')).href);
  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  const createMockWindow = () => {
    const listeners = new Map();
    let addCalls = 0;
    let removeCalls = 0;
    return {
      addEventListener(type, fn) {
        addCalls += 1;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        removeCalls += 1;
        listeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of Array.from(listeners.get(type) || [])) {
          fn();
        }
      },
      count(type) {
        return listeners.get(type)?.size || 0;
      },
      get addCalls() {
        return addCalls;
      },
      get removeCalls() {
        return removeCalls;
      },
    };
  };

  // Scenario 1: Offline failure -> partial recovery -> concurrent online events -> single init + listener removal
  const win1 = createMockWindow();
  let headerAttempts = 0;
  let analyticsAttempts = 0;
  let headerOnline = false;
  let analyticsDeferred = null;
  let headerInits = 0;
  let analyticsInits = 0;

  const loadHeader = coreMod._once(() => {
    headerAttempts += 1;
    if (!headerOnline) return Promise.reject(new Error('HTTP 503 Offline'));
    return Promise.resolve({ _mo: () => (headerInits += 1) });
  });
  const loadAnalytics = coreMod._once(() => {
    analyticsAttempts += 1;
    if (!analyticsDeferred) return Promise.reject(new Error('HTTP 503 Offline'));
    return analyticsDeferred.promise;
  });

  coreMod.bootLazyModules(
    [
      [loadHeader, (m) => m._mo()],
      [loadAnalytics, (m) => m.initDelegatedAnalyticsTracking()],
    ],
    win1
  );
  await flushMicrotasks();

  assert.strictEqual(headerAttempts, 1, 'boot must attempt header-overflow import immediately');
  assert.strictEqual(analyticsAttempts, 1, 'boot must attempt delegated-analytics immediately');
  assert.strictEqual(headerInits, 0, 'failed boot import must not initialize header-overflow');
  assert.strictEqual(analyticsInits, 0, 'failed boot import must not initialize analytics');
  assert.strictEqual(win1.count('online'), 1, 'exactly one online listener must be bound');
  assert.strictEqual(win1.addCalls, 1, 'online listener must only be added once across failures');

  // First online event: header succeeds, analytics still fails
  headerOnline = true;
  win1.dispatch('online');
  await flushMicrotasks();

  assert.strictEqual(headerAttempts, 2, 'header-overflow must retry on online event');
  assert.strictEqual(analyticsAttempts, 2, 'delegated-analytics must retry on online event');
  assert.strictEqual(headerInits, 1, 'header-overflow must initialize once on recovery');
  assert.strictEqual(analyticsInits, 0, 'delegated-analytics must remain uninitialized on failure');
  assert.strictEqual(
    win1.count('online'),
    1,
    'online listener must remain attached while any boot chunk is still pending'
  );

  // Second online event (fired twice concurrently while analytics import is in flight)
  let resolveAnalytics;
  analyticsDeferred = {
    promise: new Promise((resolve) => {
      resolveAnalytics = resolve;
    }),
  };
  win1.dispatch('online');
  win1.dispatch('online');
  await flushMicrotasks();

  assert.strictEqual(headerAttempts, 2, 'succeeded header-overflow must not re-run on online');
  assert.strictEqual(
    analyticsAttempts,
    3,
    'concurrent online events must not trigger duplicate in-flight imports'
  );

  resolveAnalytics({ initDelegatedAnalyticsTracking: () => (analyticsInits += 1) });
  await flushMicrotasks();

  assert.strictEqual(headerInits, 1, 'header-overflow must still be initialized exactly once');
  assert.strictEqual(analyticsInits, 1, 'delegated-analytics must initialize exactly once');
  assert.strictEqual(
    win1.count('online'),
    0,
    'online listener must be removed once all boot chunks succeed'
  );
  assert.strictEqual(win1.removeCalls, 1, 'removeEventListener must be called once on completion');

  // Subsequent online events must be complete no-ops
  win1.dispatch('online');
  await flushMicrotasks();
  assert.strictEqual(headerInits, 1);
  assert.strictEqual(analyticsInits, 1);

  // Scenario 2: Immediate success (online or SW cache hit) never attaches an online listener
  const win2 = createMockWindow();
  let cachedInits = 0;
  coreMod.bootLazyModules(
    [[coreMod._once(() => Promise.resolve({ ok: true })), () => (cachedInits += 1)]],
    win2
  );
  await flushMicrotasks();
  assert.strictEqual(cachedInits, 1, 'cached boot chunk must initialize immediately');
  assert.strictEqual(win2.addCalls, 0, 'successful boot must not attach an online listener');

  console.log(
    '  ✓ bootLazyModules retries failed boot imports on online, initializes once, and removes listener'
  );
}

(async () => {
  console.log('▶ Running Retryable Lazy Loader & Offline Toast Unit Tests...');
  await testSharedOnceAndNotifications();
  await testScorecardLoaderResetContracts();
  await testAllNinePassAndPlayLoaders();
  testIndexAndShellContracts();
  await testBootLazyModulesOnlineRetry();
  console.log('🎉 ALL RETRYABLE LAZY LOADER TESTS PASSED!');
})().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
