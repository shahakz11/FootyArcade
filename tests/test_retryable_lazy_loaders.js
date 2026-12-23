'use strict';

/**
 * Unit & integration tests for shared retryable lazy loaders, offline error toast
 * notifications, scorecard image loader recovery, and Pass & Play script loader
 * cleanup + retry across all 5 engines.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function loadI18n(lang) {
  const src = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const loc = {
    pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
  };
  const sb = {
    window: { location: loc },
    document: { documentElement: { lang } },
    location: loc,
  };
  vm.runInNewContext(src, sb);
  return sb.window.FootyI18n;
}

function makeMockEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    src: '',
    style: {},
    children: [],
    parentNode: null,
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    getAttribute(name) {
      return name === 'src' ? el.src : null;
    },
    setAttribute(name, val) {
      el[name] = String(val);
    },
  };
  return el;
}

async function testOnceRetryAndDedupe() {
  const { _once } = await import(pathToFileURL(path.join(ROOT, 'src/footy-ui/js/core.js')).href);

  // 1. Concurrent calls share the same in-flight promise, then reset on rejection
  let attempts = 0;
  let rejectFirst;
  const loader = _once(() => {
    attempts += 1;
    if (attempts === 1) {
      return new Promise((_, rej) => {
        rejectFirst = rej;
      });
    }
    return Promise.resolve({ ok: true, attempt: attempts });
  });

  const p1 = loader();
  const p2 = loader();
  assert.strictEqual(p1, p2, 'In-flight concurrent calls must share the same promise');
  assert.strictEqual(attempts, 1, 'Loader function should only be invoked once while in-flight');

  rejectFirst(new Error('offline 503'));
  await assert.rejects(p1, /offline 503/);

  // 2. Subsequent call after rejection retries and succeeds
  const mod = await loader();
  assert.deepStrictEqual(mod, { ok: true, attempt: 2 });
  assert.strictEqual(attempts, 2, 'Loader must retry after rejection');

  // 3. Resolved promise stays cached
  const modAgain = await loader();
  assert.strictEqual(modAgain, mod);
  assert.strictEqual(attempts, 2, 'Resolved loader promise must stay cached');
  console.log(
    '✓ Test 1 passed: _once deduplicates in-flight calls, resets on rejection, and retries'
  );
}

async function testNotifyLoadErrorAndRunLazy() {
  const { _once } = await import(pathToFileURL(path.join(ROOT, 'src/footy-ui/js/core.js')).href);
  const { notifyLoadError, _runLazy, _bindLazy } = await import(
    pathToFileURL(path.join(ROOT, 'src/footy-ui/js/notifications.js')).href
  );
  const { FootyAnnouncer } = await import(
    pathToFileURL(path.join(ROOT, 'src/footy-ui/js/accessibility.js')).href
  );

  const body = makeMockEl('body');
  const announced = [];
  const origAnnounce = FootyAnnouncer.announce;
  FootyAnnouncer.announce = (msg, politeness) => announced.push({ msg, politeness });

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevI18n = globalThis.FootyI18n;
  const prevSetTimeout = globalThis.setTimeout;

  globalThis.setTimeout = () => 0;
  globalThis.document = {
    documentElement: { lang: 'en' },
    body,
    createElement: (tag) => makeMockEl(tag),
    getElementById: (id) => body.children.find((c) => c.id === id) || null,
  };
  globalThis.window = { location: { pathname: '/games/top_transfers.html' } };

  try {
    // EN toast
    globalThis.FootyI18n = loadI18n('en');
    notifyLoadError();
    const container = body.children.find((c) => c.id === 'fa-toast-container');
    assert.ok(container, 'Toast container must be created');
    assert.strictEqual(container.children.length, 1);
    assert.strictEqual(container.children[0].textContent, 'Could not load. Check your connection.');
    assert.strictEqual(container.children[0].className, 'fa-toast-item fa-toast-error');
    assert.deepStrictEqual(announced[0], {
      msg: 'Could not load. Check your connection.',
      politeness: 'assertive',
    });

    // ES toast
    globalThis.document.documentElement.lang = 'es';
    globalThis.window.location.pathname = '/es/games/top_transfers.html';
    globalThis.FootyI18n = loadI18n('es');
    notifyLoadError();
    assert.strictEqual(container.children.length, 2);
    assert.strictEqual(
      container.children[1].textContent,
      'No se pudo cargar. Comprueba tu conexión.'
    );
    assert.deepStrictEqual(announced[1], {
      msg: 'No se pudo cargar. Comprueba tu conexión.',
      politeness: 'assertive',
    });

    // _runLazy user-triggered vs silent boot + retry
    let unhandled = 0;
    const onUnhandled = () => {
      unhandled += 1;
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      let calls = 0;
      const flaky = _once(() => {
        calls += 1;
        if (calls <= 2) return Promise.reject(new Error('503'));
        return Promise.resolve({ open: (x) => `opened:${x}` });
      });

      // Attempt 1 (background silent boot): no toast, no unhandled rejection
      const countBeforeSilent = container.children.length;
      await _runLazy(flaky, (m) => m.open('boot'), 1);
      assert.strictEqual(
        container.children.length,
        countBeforeSilent,
        'Silent boot failure must not show an error toast'
      );

      // Attempt 2 (user tap via _bindLazy): shows error toast, no unhandled rejection
      const api = {};
      _bindLazy(api, [[flaky, 'open']]);
      const countBeforeTap = container.children.length;
      await api.open('btn');
      assert.strictEqual(
        container.children.length,
        countBeforeTap + 1,
        'User-triggered load failure must show error toast'
      );

      // Attempt 3 (retry after reconnect): succeeds on first click
      const res = await api.open('btn');
      assert.strictEqual(res, 'opened:btn');
      assert.strictEqual(calls, 3);
      assert.strictEqual(unhandled, 0, 'Zero unhandled promise rejections expected');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  } finally {
    FootyAnnouncer.announce = origAnnounce;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.FootyI18n = prevI18n;
    globalThis.setTimeout = prevSetTimeout;
  }
  console.log(
    '✓ Test 2 passed: notifyLoadError (EN/ES), _runLazy (user vs silent), and _bindLazy retry'
  );
}

function testSourceContractsAndI18nBundles() {
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src/footy-ui/js/index.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(ROOT, 'src/footy-ui/js/shell.js'), 'utf8');
  const shareSrc = fs.readFileSync(path.join(ROOT, 'src/footy-ui/js/share.js'), 'utf8');
  const lobbySrc = fs.readFileSync(path.join(ROOT, 'games/footy-lobby.js'), 'utf8');

  assert.ok(!/const _once\s*=/.test(indexSrc), 'index.js must not duplicate _once');
  assert.ok(!/const _once\s*=/.test(shellSrc), 'shell.js must not duplicate _once');
  assert.ok(!/const _bindLazy\s*=/.test(indexSrc), 'index.js must not duplicate _bindLazy');
  assert.ok(!/const _bindLazy\s*=/.test(shellSrc), 'shell.js must not duplicate _bindLazy');
  assert.ok(indexSrc.includes('notifyLoadError'), 'index.js must expose notifyLoadError');
  assert.ok(shellSrc.includes('notifyLoadError'), 'shell.js must expose notifyLoadError');
  assert.ok(
    /confirm:\s*\(opts\)\s*=>\s*_runLazy\(loadModal/.test(indexSrc),
    'FootyUI.confirm must use _runLazy(loadModal, ...)'
  );

  // Scorecard loaders reset cached promises on rejection
  assert.ok(
    /_scorecardModPromise\s*\?\?=\s*import\([^)]+\)\.catch\(\(err\)\s*=>\s*\{\s*_scorecardModPromise\s*=\s*null;\s*throw err;\s*\}\)/.test(
      shareSrc
    ),
    'share.js must clear _scorecardModPromise on rejection'
  );
  assert.ok(
    /_lobbyScorecardPromise\s*\?\?=\s*import\(resolveScorecardImageUrl\(\)\)\.catch\(\(err\)\s*=>\s*\{\s*_lobbyScorecardPromise\s*=\s*null;\s*throw err;\s*\}\)/.test(
      lobbySrc
    ),
    'games/footy-lobby.js must clear _lobbyScorecardPromise on rejection'
  );

  // Locale bundles resolve toast_load_error at runtime
  for (const [file, lang, expected] of [
    ['games/footy-i18n.en.min.js', 'en', 'Could not load. Check your connection.'],
    ['games/footy-i18n.es.min.js', 'es', 'No se pudo cargar. Comprueba tu conexión.'],
  ]) {
    const loc = {
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
    };
    const sb = {
      window: { location: loc },
      document: { documentElement: { lang } },
      location: loc,
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sb);
    assert.strictEqual(
      sb.window.FootyI18n.tr('toast_load_error', 'FALLBACK'),
      expected,
      `${file} must resolve toast_load_error`
    );
  }

  // Compat IIFE bundles expose notifyLoadError
  const uiCompat = fs.readFileSync(path.join(ROOT, 'games/footy-ui.js'), 'utf8');
  const shellCompat = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');
  assert.ok(uiCompat.includes('notifyLoadError'), 'games/footy-ui.js must expose notifyLoadError');
  assert.ok(
    shellCompat.includes('notifyLoadError'),
    'games/footy-shell.js must expose notifyLoadError'
  );

  console.log(
    '✓ Test 3 passed: source contracts, scorecard cache resets, and EN/ES i18n bundles verified'
  );
}

async function testScorecardLoaderRetryBehavior() {
  // Simulate the exact scorecard loader pattern from share.js & footy-lobby.js
  let cached = null;
  let attempts = 0;
  function loadScorecard(importFn) {
    return (cached ??= importFn().catch((err) => {
      cached = null;
      throw err;
    }));
  }

  const flakyImport = () => {
    attempts += 1;
    if (attempts === 1) return Promise.reject(new Error('503 offline'));
    return Promise.resolve({ renderAndShareGameScorecard: () => ({ method: 'download' }) });
  };

  await assert.rejects(loadScorecard(flakyImport), /503 offline/);
  assert.strictEqual(cached, null, 'Scorecard promise cache must reset to null after rejection');

  const renderer = await loadScorecard(flakyImport);
  assert.strictEqual(typeof renderer.renderAndShareGameScorecard, 'function');
  assert.strictEqual(attempts, 2);
  console.log('✓ Test 4 passed: scorecard loader resets cache on rejection and succeeds on retry');
}

async function testAllFivePassAndPlayLoaders() {
  const files = [
    { rel: 'games/footy-top10-engine.js', promiseVar: 'pnpPromise', hasGetPnp: true },
    { rel: 'src/engines/anyone_but.js', promiseVar: 'pnpLoadPromise', hasGetPnp: false },
    { rel: 'src/engines/more_or_less.js', promiseVar: 'pnpLoadPromise', hasGetPnp: false },
    { rel: 'src/engines/passport_fc.js', promiseVar: 'pnpLoadPromise', hasGetPnp: false },
    { rel: 'src/engines/this_and_that.js', promiseVar: 'pnpLoadPromise', hasGetPnp: false },
  ];

  for (const spec of files) {
    const src = fs.readFileSync(path.join(ROOT, spec.rel), 'utf8');

    // Verify caller invokes notifyLoadError instead of silent catch
    assert.ok(
      src.includes('notifyLoadError?.()'),
      `${spec.rel} must notify user via FootyUI.notifyLoadError on Pass & Play load failure`
    );

    // Extract loadPassAndPlay() function body and execute it empirically in a VM sandbox
    const fnStart = src.indexOf('function loadPassAndPlay()');
    assert.ok(fnStart !== -1, `Could not find loadPassAndPlay() in ${spec.rel}`);
    let depth = 0;
    let bodyStart = src.indexOf('{', fnStart);
    let i = bodyStart;
    for (; i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const fnCode = src.slice(fnStart, i + 1);

    const head = makeMockEl('head');
    const createdScripts = [];
    const win = {
      location: { pathname: '/games/test.html' },
      FootyPassAndPlay: null,
    };
    let notifyCalls = 0;
    const FootyUI = { notifyLoadError: () => (notifyCalls += 1) };
    win.FootyUI = FootyUI;

    const doc = {
      head,
      body: head,
      currentScript: null,
      createElement: (tag) => {
        const el = makeMockEl(tag);
        createdScripts.push(el);
        return el;
      },
      querySelector: () => ({ getAttribute: () => '../games/footy-engine-kit.min.js' }),
    };

    const harness = `
      let ${spec.promiseVar} = null;
      ${spec.hasGetPnp ? 'const getPnp = () => window.FootyPassAndPlay;' : ''}
      ${fnCode}
      globalThis.__loadPnp = loadPassAndPlay;
      globalThis.__openPnp = () => loadPassAndPlay().then((c) => c.openSetup()).catch(() => window.FootyUI?.notifyLoadError?.());
    `;
    const sb = { window: win, document: doc, FootyUI, Promise };
    sb.globalThis = sb;
    vm.runInNewContext(harness, sb);

    // Attempt 1: offline script error -> removes failed <script>, clears promise, notifies user
    const p1 = sb.__openPnp();
    assert.strictEqual(createdScripts.length, 1);
    assert.strictEqual(head.children.length, 1);
    createdScripts[0].onerror(new Error('network error'));
    await p1;
    assert.strictEqual(
      head.children.length,
      0,
      `${spec.rel}: failed <script> element must be removed from DOM on onerror`
    );
    assert.strictEqual(notifyCalls, 1, `${spec.rel}: notifyLoadError must be called on onerror`);

    // Attempt 2: onload fires but window.FootyPassAndPlay is missing -> removes <script>, clears promise, notifies
    const p2 = sb.__openPnp();
    assert.strictEqual(
      createdScripts.length,
      2,
      `${spec.rel}: must inject fresh <script> on retry`
    );
    assert.strictEqual(head.children.length, 1);
    createdScripts[1].onload();
    await p2;
    assert.strictEqual(
      head.children.length,
      0,
      `${spec.rel}: failed <script> element must be removed when FootyPassAndPlay global is missing`
    );
    assert.strictEqual(notifyCalls, 2);

    // Attempt 3: online retry succeeds -> opens setup and leaves exactly 1 script tag
    let setupOpened = 0;
    const p3 = sb.__openPnp();
    assert.strictEqual(createdScripts.length, 3);
    win.FootyPassAndPlay = { openSetup: () => (setupOpened += 1) };
    createdScripts[2].onload();
    await p3;
    assert.strictEqual(setupOpened, 1, `${spec.rel}: Pass & Play setup must open on online retry`);
    assert.strictEqual(
      head.children.length,
      1,
      `${spec.rel}: DOM should contain only 1 script tag`
    );
    assert.strictEqual(notifyCalls, 2, `${spec.rel}: successful retry must not show error toast`);
  }

  console.log(
    '✓ Test 5 passed: all 5 Pass & Play loaders clear cache, remove failed <script>, toast, and retry'
  );
}

(async () => {
  await testOnceRetryAndDedupe();
  await testNotifyLoadErrorAndRunLazy();
  testSourceContractsAndI18nBundles();
  await testScorecardLoaderRetryBehavior();
  await testAllFivePassAndPlayLoaders();
  console.log('All retryable lazy loader tests passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
