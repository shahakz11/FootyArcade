'use strict';

/**
 * Verifies the modular FootyUI JS/CSS source layout under src/footy-ui/,
 * build_runtime.js --check sync, and API surface parity between
 * games/footy-ui.js and games/footy-ui.min.js.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

const EXPECTED_JS_MODULES = [
  'state.js',
  'core.js',
  'normalization.js',
  'registry.js',
  'catalog.js',
  'accessibility.js',
  'notifications.js',
  'dropdown.js',
  'lives.js',
  'storage.js',
  'consent.js',
  'analytics.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'onboarding.js',
  'daily-progress.js',
  'stats.js',
  'settings.js',
  'challenge-codec.js',
  'challenge.js',
  'share.js',
  'var.js',
  'modal.js',
  'index.js',
];

const EXPECTED_SHELL_JS_MODULES = [
  'state.js',
  'core.js',
  'registry.js',
  'accessibility.js',
  'notifications.js',
  'storage.js',
  'consent.js',
  'analytics.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'daily-progress.js',
  'settings.js',
  'shell.js',
];

const EXPECTED_CRITICAL_CSS_PARTIALS = [
  'tokens-and-base.css',
  'dropdown.css',
  'gameplay.css',
  'lobby-and-bars.css',
  'notifications.css',
  'consent.css',
  'feedback-and-focus.css',
  'accessibility-and-reflow.css',
  'daily-progress.css',
  'theme-overrides.css',
];

const EXPECTED_DEFERRED_CSS_PARTIALS = [
  'modals.css',
  'lobby-secondary.css',
  'notifications-modal.css',
  'feedback-modal.css',
  'var.css',
  'pwa.css',
  'suggestions.css',
  'stats-modal.css',
  'modal-daily-progress.css',
  'onboarding.css',
  'settings.css',
  'challenge.css',
];

const EXPECTED_CSS_PARTIALS = [
  'index.css',
  'deferred.css',
  ...EXPECTED_CRITICAL_CSS_PARTIALS,
  ...EXPECTED_DEFERRED_CSS_PARTIALS,
];

function loadFootyUiInSandbox(relPath) {
  const store = {};
  const storage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
  const doc = {
    readyState: 'loading',
    documentElement: { lang: 'en', style: { setProperty() {} } },
    head: { appendChild() {} },
    body: { appendChild() {}, classList: { add() {}, remove() {} } },
    scripts: [],
    currentScript: null,
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {}, classList: { add() {} } };
    },
  };
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    navigator: { language: 'en-US', userAgent: 'node-test' },
    location: {
      hostname: 'playmaker.best',
      pathname: '/games/top_transfers.html',
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best/games/top_transfers.html',
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInContext(code, sandbox, { filename: relPath });
  return sandbox;
}

function hasRuntimeBuildDeps() {
  try {
    require.resolve('esbuild', { paths: [ROOT] });
    require.resolve('prettier', { paths: [ROOT] });
    return true;
  } catch {
    return false;
  }
}

// 1. Verify modular source files exist and cascade/module order markers match
for (const mod of EXPECTED_JS_MODULES) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'js', mod);
  assert.ok(fs.existsSync(full), `Missing modular JS source: src/footy-ui/js/${mod}`);
}
for (const mod of EXPECTED_SHELL_JS_MODULES) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'js', mod);
  assert.ok(fs.existsSync(full), `Missing modular shell JS source: src/footy-ui/js/${mod}`);
}
for (const css of EXPECTED_CSS_PARTIALS) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'css', css);
  assert.ok(fs.existsSync(full), `Missing modular CSS partial: src/footy-ui/css/${css}`);
}

const cssIndexSource = fs.readFileSync(
  path.join(ROOT, 'src', 'footy-ui', 'css', 'index.css'),
  'utf8'
);
const cssImports = Array.from(cssIndexSource.matchAll(/@import\s+['"]\.\/([^'"]+)['"];/g)).map(
  (m) => m[1]
);
assert.deepStrictEqual(
  cssImports,
  EXPECTED_CRITICAL_CSS_PARTIALS,
  'src/footy-ui/css/index.css must import all critical CSS partials in exact cascade order'
);

const cssDeferredSource = fs.readFileSync(
  path.join(ROOT, 'src', 'footy-ui', 'css', 'deferred.css'),
  'utf8'
);
const cssDeferredImports = Array.from(
  cssDeferredSource.matchAll(/@import\s+['"]\.\/([^'"]+)['"];/g)
).map((m) => m[1]);
assert.deepStrictEqual(
  cssDeferredImports,
  EXPECTED_DEFERRED_CSS_PARTIALS,
  'src/footy-ui/css/deferred.css must import all deferred CSS partials in exact cascade order'
);

const generatedDevJs = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
assert.ok(
  generatedDevJs.includes('Generated from src/footy-ui/js/ via `npm run build:runtime`'),
  'games/footy-ui.js must include the generated-from-modular-source banner'
);
let lastMarkerIdx = -1;
for (const mod of EXPECTED_JS_MODULES) {
  const marker = `// ── Module: src/footy-ui/js/${mod} ──`;
  const idx = generatedDevJs.indexOf(marker);
  assert.ok(
    idx > lastMarkerIdx,
    `games/footy-ui.js missing or out-of-order module marker: ${marker}`
  );
  lastMarkerIdx = idx;
}

const generatedShellDevJs = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
assert.ok(
  generatedShellDevJs.includes('Generated from src/footy-ui/js/ via `npm run build:runtime`'),
  'games/footy-shell.js must include the generated-from-modular-source banner'
);
let lastShellMarkerIdx = -1;
for (const mod of EXPECTED_SHELL_JS_MODULES) {
  const marker = `// ── Module: src/footy-ui/js/${mod} ──`;
  const idx = generatedShellDevJs.indexOf(marker);
  assert.ok(
    idx > lastShellMarkerIdx,
    `games/footy-shell.js missing or out-of-order module marker: ${marker}`
  );
  lastShellMarkerIdx = idx;
}

// 2. Verify build_runtime.js --check passes when build devDependencies are installed
if (hasRuntimeBuildDeps()) {
  const check = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'build_runtime.js'), '--check'],
    {
      cwd: ROOT,
      encoding: 'utf8',
    }
  );
  assert.strictEqual(
    check.status,
    0,
    `scripts/build_runtime.js --check failed:\n${check.stdout}\n${check.stderr}`
  );

  // Verify build-time registry metadata injection fails fast on missing game ID or non-boolean supportsVar
  const { injectRegistryMetadataIntoSource } = require('../scripts/build_runtime.js');
  const rawRegistrySrc = fs.readFileSync(
    path.join(ROOT, 'src', 'footy-ui', 'js', 'registry.js'),
    'utf8'
  );
  assert.throws(
    () => injectRegistryMetadataIntoSource(rawRegistrySrc, new Map()),
    /missing from games\.json/i,
    'injectRegistryMetadataIntoSource must fail when a GAMES_REGISTRY game ID is missing from games.json'
  );
  const badTypeMap = new Map(
    JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8')).map((g) => [
      g.id,
      {
        supportsVar: g.id === 'top_transfers' ? 'yes' : g.supportsVar,
        initialLives: g.initialLives,
        lowerIsBetter: g.lowerIsBetter,
      },
    ])
  );
  assert.throws(
    () => injectRegistryMetadataIntoSource(rawRegistrySrc, badTypeMap),
    /boolean supportsVar/i,
    'injectRegistryMetadataIntoSource must fail when supportsVar is not a boolean'
  );
} else {
  console.log(
    '  ℹ Skipping scripts/build_runtime.js --check (esbuild/prettier not installed in zero-dependency environment).'
  );
}

// 3. Verify identical window.FootyUI and window.FootyConsent API surface in dev and min bundles
async function verifyFootyUiApiParity() {
  const { pathToFileURL } = require('url');
  const devSandbox = loadFootyUiInSandbox('games/footy-ui.js');

  const store = {};
  const storage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
  const doc = {
    readyState: 'loading',
    documentElement: { lang: 'en', style: { setProperty() {} } },
    head: { appendChild() {} },
    body: { appendChild() {}, classList: { add() {}, remove() {} } },
    scripts: [],
    currentScript: null,
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {}, classList: { add() {} } };
    },
  };
  const mockWin = {
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    location: {
      hostname: 'playmaker.best',
      pathname: '/games/top_transfers.html',
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best/games/top_transfers.html',
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  globalThis.window = mockWin;
  globalThis.document = doc;
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  globalThis.location = mockWin.location;
  globalThis.matchMedia = mockWin.matchMedia;
  globalThis.addEventListener = mockWin.addEventListener;
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'en-US', userAgent: 'node-test' },
    configurable: true,
    writable: true,
  });

  await import(pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href);

  const minSandbox = mockWin;
  assert.strictEqual(typeof devSandbox.FootyUI, 'object', 'dev FootyUI must be an object');
  assert.strictEqual(typeof minSandbox.FootyUI, 'object', 'min FootyUI must be an object');
  assert.strictEqual(
    typeof devSandbox.FootyConsent,
    'object',
    'dev FootyConsent must be an object'
  );
  assert.strictEqual(
    typeof minSandbox.FootyConsent,
    'object',
    'min FootyConsent must be an object'
  );

  const isPublicKey = (k) => !k.startsWith('_');
  const devKeys = Object.keys(devSandbox.FootyUI).filter(isPublicKey).sort();
  const minKeys = Object.keys(minSandbox.FootyUI).filter(isPublicKey).sort();
  assert.deepStrictEqual(
    minKeys,
    devKeys,
    'games/footy-ui.min.js and games/footy-ui.js must expose the exact same window.FootyUI keys'
  );
  for (const key of devKeys) {
    assert.strictEqual(
      typeof minSandbox.FootyUI[key],
      typeof devSandbox.FootyUI[key],
      `Type mismatch for FootyUI.${key}`
    );
  }

  // 4. Verify identical window.FootyUI and window.FootyConsent API surface in shell dev and min bundles
  const shellDevSandbox = loadFootyUiInSandbox('games/footy-shell.js');
  const shellMockWin = {
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    location: {
      hostname: 'playmaker.best',
      pathname: '/',
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best/',
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  globalThis.window = shellMockWin;
  globalThis.location = shellMockWin.location;
  await import(pathToFileURL(path.join(ROOT, 'games', 'footy-shell.min.js')).href);
  const shellMinSandbox = shellMockWin;
  assert.strictEqual(
    typeof shellDevSandbox.FootyUI,
    'object',
    'shell dev FootyUI must be an object'
  );
  assert.strictEqual(
    typeof shellMinSandbox.FootyUI,
    'object',
    'shell min FootyUI must be an object'
  );
  assert.strictEqual(
    typeof shellDevSandbox.FootyConsent,
    'object',
    'shell dev FootyConsent must be an object'
  );
  assert.strictEqual(
    typeof shellMinSandbox.FootyConsent,
    'object',
    'shell min FootyConsent must be an object'
  );

  const shellDevKeys = Object.keys(shellDevSandbox.FootyUI).filter(isPublicKey).sort();
  const shellMinKeys = Object.keys(shellMinSandbox.FootyUI).filter(isPublicKey).sort();
  assert.deepStrictEqual(
    shellMinKeys,
    shellDevKeys,
    'games/footy-shell.min.js and games/footy-shell.js must expose the exact same window.FootyUI keys'
  );
  for (const key of shellDevKeys) {
    assert.strictEqual(
      typeof shellMinSandbox.FootyUI[key],
      typeof shellDevSandbox.FootyUI[key],
      `Type mismatch for shell FootyUI.${key}`
    );
  }

  // 5. Verify GAMES_REGISTRY exposes supportsVar, initialLives, and lowerIsBetter matching games.json across all 4 bundles
  const gamesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
  const expectedMeta = new Map(
    gamesJson.map((g) => [
      g.id,
      {
        supportsVar: g.supportsVar,
        initialLives: g.initialLives,
        lowerIsBetter: g.lowerIsBetter,
      },
    ])
  );
  for (const [bundleLabel, registry] of [
    ['games/footy-ui.js', devSandbox.FootyUI.GAMES_REGISTRY],
    ['games/footy-ui.min.js', minSandbox.FootyUI.GAMES_REGISTRY],
    ['games/footy-shell.js', shellDevSandbox.FootyUI.GAMES_REGISTRY],
    ['games/footy-shell.min.js', shellMinSandbox.FootyUI.GAMES_REGISTRY],
  ]) {
    assert.strictEqual(
      registry.length,
      expectedMeta.size,
      `${bundleLabel}: GAMES_REGISTRY length must match games.json`
    );
    for (const entry of registry) {
      const exp = expectedMeta.get(entry.id);
      assert.strictEqual(
        typeof entry.supportsVar,
        'boolean',
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].supportsVar must be boolean`
      );
      assert.strictEqual(
        entry.supportsVar,
        exp.supportsVar,
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].supportsVar must match games.json`
      );
      assert.strictEqual(
        Number.isInteger(entry.initialLives),
        true,
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].initialLives must be integer`
      );
      assert.strictEqual(
        entry.initialLives,
        exp.initialLives,
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].initialLives must match games.json`
      );
      assert.strictEqual(
        typeof entry.lowerIsBetter,
        'boolean',
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].lowerIsBetter must be boolean`
      );
      assert.strictEqual(
        entry.lowerIsBetter,
        exp.lowerIsBetter,
        `${bundleLabel}: GAMES_REGISTRY[${entry.id}].lowerIsBetter must match games.json`
      );
    }
  }

  // 6. Verify static & offline-essential ESM chunk extraction and HTML/sw.js sync helpers when build deps are installed
  if (hasRuntimeBuildDeps()) {
    const {
      extractStaticFootyUiChunks,
      extractPrecacheFootyUiChunks,
      syncModulePreloadsInHtml,
      syncStaticChunksInSwSource,
    } = require('../scripts/build_runtime.js');

    const mockBuildOutputs = [
      {
        relOut: 'games/footy-ui.min.js',
        content:
          'import{a}from"./chunks/chunk-BBB.js";' +
          'import"./chunks/chunk-AAA.js";' +
          'import("./chunks/modal-MOD1.js");' +
          'import("./chunks/stats-STA1.js");' +
          'import("./chunks/settings-SET1.js");' +
          'import("./chunks/onboarding-ONB1.js");' +
          'import("./chunks/share-SHR1.js");' +
          'import("./chunks/var-LAZY.js");' +
          'import("./chunks/feedback-LAZY.js");' +
          'import("./chunks/challenge-LAZY.js");' +
          'import("./chunks/pwa-LAZY.js");',
      },
      {
        relOut: 'games/chunks/chunk-BBB.js',
        content: 'import{b}from"./chunk-CCC.js";',
      },
      {
        relOut: 'games/chunks/chunk-CCC.js',
        content: 'export const b=1;',
      },
      {
        relOut: 'games/chunks/share-SHR1.js',
        content: 'import{s}from"./chunk-SHARED.js";import("./scorecard-image-LAZY.js");',
      },
      {
        relOut: 'games/chunks/chunk-SHARED.js',
        content: 'export const s=1;',
      },
    ];

    const extracted = extractStaticFootyUiChunks(mockBuildOutputs);
    assert.deepStrictEqual(
      extracted,
      ['chunk-AAA.js', 'chunk-BBB.js', 'chunk-CCC.js'],
      'extractStaticFootyUiChunks must follow transitive static imports and exclude dynamic imports'
    );

    const extractedPrecache = extractPrecacheFootyUiChunks(mockBuildOutputs);
    assert.deepStrictEqual(
      extractedPrecache,
      [
        'chunk-AAA.js',
        'chunk-BBB.js',
        'chunk-CCC.js',
        'chunk-SHARED.js',
        'modal-MOD1.js',
        'onboarding-ONB1.js',
        'settings-SET1.js',
        'share-SHR1.js',
        'stats-STA1.js',
      ],
      'extractPrecacheFootyUiChunks must include static + allowlisted offline-essential chunks and transitive static deps while excluding network-only/optional chunks'
    );

    const sampleHtml = [
      '<head>',
      '    <link rel="stylesheet" href="../../games/footy-ui.min.css?v=21"/>',
      '    <link rel="modulepreload" href="../../games/chunks/chunk-STALE.js"/>',
      '</head>',
    ].join('\n');
    const syncedHtml = syncModulePreloadsInHtml(sampleHtml, extracted);
    assert.strictEqual(
      syncedHtml,
      [
        '<head>',
        '    <link rel="stylesheet" href="../../games/footy-ui.min.css?v=21"/>',
        '    <link rel="modulepreload" href="../../games/chunks/chunk-AAA.js"/>',
        '    <link rel="modulepreload" href="../../games/chunks/chunk-BBB.js"/>',
        '    <link rel="modulepreload" href="../../games/chunks/chunk-CCC.js"/>',
        '</head>',
      ].join('\n'),
      'syncModulePreloadsInHtml must replace stale chunks with static chunks only and preserve relative prefix and indentation'
    );

    const sampleSw =
      "const PRECACHE_ASSETS = [\n  './games.json',\n  './games/footy-ui-deferred.min.css?v=21',\n  './games/footy-ui.min.js?v=21',\n  './games/chunks/chunk-OLD.js',\n  './games/footy-lobby.min.js?v=21',\n  './games/footy-pass-and-play.min.js?v=21',\n];\n";
    const syncedSw = await syncStaticChunksInSwSource(sampleSw, extractedPrecache);
    for (const chunk of extractedPrecache) {
      assert.ok(
        syncedSw.includes(`'./games/chunks/${chunk}'`),
        `synced sw.js must include ${chunk}`
      );
    }
    assert.ok(!syncedSw.includes('chunk-OLD.js'), 'synced sw.js must remove stale chunk-OLD.js');
    for (const excluded of [
      'var-LAZY.js',
      'feedback-LAZY.js',
      'challenge-LAZY.js',
      'pwa-LAZY.js',
      'scorecard-image-LAZY.js',
    ]) {
      assert.ok(!syncedSw.includes(excluded), `synced sw.js must exclude ${excluded}`);
    }
  }

  console.log(
    `✓ Modular FootyUI build verified (${EXPECTED_JS_MODULES.length} UI modules, ${EXPECTED_SHELL_JS_MODULES.length} shell modules, ${EXPECTED_CSS_PARTIALS.length - 1} CSS partials, ${devKeys.length} UI / ${shellDevKeys.length} shell API exports).`
  );
}

verifyFootyUiApiParity().catch((err) => {
  console.error(err);
  process.exit(1);
});
