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
  'mixpanel.js',
  'consent.js',
  'analytics.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'onboarding.js',
  'daily-progress.js',
  'share-transport.js',
  'daily-scorecard-share.js',
  'stats.js',
  'settings.js',
  'challenge-codec.js',
  'challenge.js',
  'share.js',
  'var.js',
  'modal.js',
  'runtime-bootstrap.js',
  'gameplay-boot.js',
  'index-compat.js',
];

const EXPECTED_SHELL_JS_MODULES = [
  'state.js',
  'core.js',
  'registry.js',
  'accessibility.js',
  'notifications.js',
  'storage.js',
  'mixpanel.js',
  'consent.js',
  'analytics.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'daily-progress.js',
  'share-transport.js',
  'daily-scorecard-share.js',
  'settings.js',
  'runtime-bootstrap.js',
  'shell-compat.js',
];

const EXPECTED_CRITICAL_CSS_PARTIALS = [
  'tokens-and-base.css',
  'lobby-and-bars.css',
  'daily-progress.css',
  'feedback-and-focus.css',
  'accessibility-and-reflow.css',
  'theme-overrides.css',
];

const EXPECTED_DEFERRED_CSS_PARTIALS = [
  'deferred-tokens.css',
  'notifications.css',
  'consent.css',
  'below-the-fold-reflow.css',
  'suggestions.css',
  'rollover-banner.css',
  'support-status.css',
];

const EXPECTED_LOBBY_DEFERRED_CSS_PARTIALS = ['lobby-secondary.css', 'leaderboard-shell.css'];

const EXPECTED_GAMEPLAY_DEFERRED_CSS_PARTIALS = ['dropdown.css', 'gameplay.css'];

const EXPECTED_LAZY_CSS_PARTIALS = [
  'lazy-tokens.css',
  'modals.css',
  'modal-shell.css',
  'header-overflow.css',
  'notifications-modal.css',
  'feedback-modal.css',
  'var.css',
  'pwa.css',
  'stats-modal.css',
  'streak-risk-banner.css',
  'modal-daily-progress.css',
  'modal-leaderboard-card.css',
  'post-game-bar.css',
  'onboarding.css',
  'settings.css',
  'challenge.css',
  'leaderboard.css',
  'shortcuts.css',
];

const EXPECTED_CSS_PARTIALS = [
  'index.css',
  'lobby-critical.css',
  'deferred.css',
  'lobby-deferred.css',
  'gameplay-deferred.css',
  ...EXPECTED_CRITICAL_CSS_PARTIALS,
  ...EXPECTED_DEFERRED_CSS_PARTIALS,
  ...EXPECTED_LOBBY_DEFERRED_CSS_PARTIALS,
  ...EXPECTED_GAMEPLAY_DEFERRED_CSS_PARTIALS,
  ...EXPECTED_LAZY_CSS_PARTIALS,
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
for (const esmEntry of ['index.js', 'shell.js']) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'js', esmEntry);
  assert.ok(fs.existsSync(full), `Missing modular ESM entrypoint: src/footy-ui/js/${esmEntry}`);
}
const buildRuntimeSource = fs.readFileSync(path.join(ROOT, 'scripts', 'build_runtime.js'), 'utf8');
assert.ok(
  !buildRuntimeSource.includes('buildFootyUiCompatEntry'),
  'scripts/build_runtime.js must not contain embedded buildFootyUiCompatEntry template'
);
assert.ok(
  !buildRuntimeSource.includes('buildFootyShellCompatEntry'),
  'scripts/build_runtime.js must not contain embedded buildFootyShellCompatEntry template'
);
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

const cssLobbyDeferredSource = fs.readFileSync(
  path.join(ROOT, 'src', 'footy-ui', 'css', 'lobby-deferred.css'),
  'utf8'
);
const cssLobbyDeferredImports = Array.from(
  cssLobbyDeferredSource.matchAll(/@import\s+['"]\.\/([^'"]+)['"];/g)
).map((m) => m[1]);
assert.deepStrictEqual(
  cssLobbyDeferredImports,
  EXPECTED_LOBBY_DEFERRED_CSS_PARTIALS,
  'src/footy-ui/css/lobby-deferred.css must import all lobby deferred CSS partials in exact cascade order'
);

const cssGameplayDeferredSource = fs.readFileSync(
  path.join(ROOT, 'src', 'footy-ui', 'css', 'gameplay-deferred.css'),
  'utf8'
);
const cssGameplayDeferredImports = Array.from(
  cssGameplayDeferredSource.matchAll(/@import\s+['"]\.\/([^'"]+)['"];/g)
).map((m) => m[1]);
assert.deepStrictEqual(
  cssGameplayDeferredImports,
  EXPECTED_GAMEPLAY_DEFERRED_CSS_PARTIALS,
  'src/footy-ui/css/gameplay-deferred.css must import all gameplay deferred CSS partials in exact cascade order'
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
      RUNTIME_CACHE_TRACKED_BUNDLES,
      extractStaticEntryChunks,
      extractStaticFootyUiChunks,
      extractStaticFootyShellChunks,
      extractPrecacheFootyUiChunks,
      syncModulePreloadsInHtml,
      syncStaticChunksInSwSource,
      collectRuntimeHtmlFiles,
      collectShellI18nKeys,
    } = require('../scripts/build_runtime.js');

    // Verify collectShellI18nKeys auto-collects all live GAMES_REGISTRY game_<id> keys
    {
      const vm = require('vm');
      const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
      const i18nSb = { window: {}, document: {}, location: { pathname: '/' } };
      vm.runInNewContext(i18nSrc, i18nSb);
      const bilingualKeys = new Set(Object.keys(i18nSb.window.FootyI18n.TRANSLATIONS.en));
      const { coreKeys: collected } = collectShellI18nKeys(bilingualKeys, ROOT);
      const regSrc = fs.readFileSync(
        path.join(ROOT, 'src', 'footy-ui', 'js', 'registry.js'),
        'utf8'
      );
      const regIds = Array.from(
        regSrc
          .match(/export\s+const\s+GAMES_REGISTRY\s*=\s*\[([\s\S]*?)\];/)[1]
          .matchAll(/\bid\s*:\s*['"]([a-z][a-z0-9_]{1,60})['"]/g),
        (m) => m[1]
      );
      assert.strictEqual(regIds.length, 14, 'Expected 14 live GAMES_REGISTRY entries');
      for (const id of regIds) {
        assert.ok(
          collected.has(`game_${id}`),
          `collectShellI18nKeys must auto-collect game_${id} from GAMES_REGISTRY`
        );
      }
      for (const locale of ['en', 'es', 'pt']) {
        const shellCode = fs.readFileSync(
          path.join(ROOT, 'games', `footy-i18n-shell.${locale}.min.js`),
          'utf8'
        );
        const sb = {
          window: {},
          document: {},
          location: { pathname: locale === 'en' ? '/' : `/${locale}/` },
        };
        vm.runInNewContext(shellCode, sb);
        const dict = sb.window.FootyI18n.TRANSLATIONS[locale];
        for (const id of regIds) {
          assert.ok(
            typeof dict[`game_${id}`] === 'string' && dict[`game_${id}`].length > 0,
            `footy-i18n-shell.${locale}.min.js must contain game_${id}`
          );
        }
      }

      // Synthetic registry entry test: adding a new game to GAMES_REGISTRY auto-collects its key
      const tmpRoot = fs.mkdtempSync(path.join(require('os').tmpdir(), 'footy-shell-i18n-'));
      try {
        const tmpJsDir = path.join(tmpRoot, 'src', 'footy-ui', 'js');
        fs.mkdirSync(tmpJsDir, { recursive: true });
        fs.writeFileSync(
          path.join(tmpJsDir, 'registry.js'),
          "export const GAMES_REGISTRY = [{ id: 'synthetic_mode' }, { id: 'untranslated_mode' }];\n",
          'utf8'
        );
        const { coreKeys: synthKeys } = collectShellI18nKeys(
          new Set(['game_synthetic_mode']),
          tmpRoot
        );
        assert.ok(
          synthKeys.has('game_synthetic_mode'),
          'collectShellI18nKeys must collect game_<id> for newly added GAMES_REGISTRY entries'
        );
        assert.ok(
          !synthKeys.has('game_untranslated_mode'),
          'collectShellI18nKeys must omit game_<id> not present in bilingualKeys'
        );
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    }

    assert.ok(
      RUNTIME_CACHE_TRACKED_BUNDLES.includes('games/footy-sfx.min.js'),
      'RUNTIME_CACHE_TRACKED_BUNDLES must include games/footy-sfx.min.js'
    );
    assert.ok(
      RUNTIME_CACHE_TRACKED_BUNDLES.includes('games/footy-pass-and-play.min.js'),
      'RUNTIME_CACHE_TRACKED_BUNDLES must include games/footy-pass-and-play.min.js'
    );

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
          'import("./chunks/pwa-LAZY.js");' +
          'import("./chunks/delegated-analytics-ANA1.js");' +
          'import("./chunks/header-overflow-HDR1.js");',
      },
      {
        relOut: 'games/footy-shell.min.js',
        content:
          'import{a}from"./chunks/chunk-BBB.js";' +
          'import("./chunks/feedback-LAZY.js");' +
          'import("./chunks/stats-STA1.js");' +
          'import("./chunks/settings-SET1.js");' +
          'import("./chunks/pwa-LAZY.js");' +
          'import("./chunks/delegated-analytics-ANA1.js");',
      },
      {
        relOut: 'games/chunks/delegated-analytics-ANA1.js',
        content: 'import{a}from"./chunk-BBB.js";export const init=1;',
      },
      {
        relOut: 'games/chunks/header-overflow-HDR1.js',
        content: 'import{c}from"./chunk-CSS1.js";export const _mo=1;',
      },
      {
        relOut: 'games/chunks/chunk-CSS1.js',
        content: 'export const c=1;',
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

    const extractedShell = extractStaticFootyShellChunks(mockBuildOutputs);
    assert.deepStrictEqual(
      extractedShell,
      ['chunk-BBB.js', 'chunk-CCC.js'],
      'extractStaticFootyShellChunks must follow transitive static imports and exclude dynamic modal chunks'
    );
    assert.deepStrictEqual(
      extractStaticEntryChunks(mockBuildOutputs, { entryRelPath: 'games/footy-shell.min.js' }),
      extractedShell,
      'extractStaticEntryChunks must resolve static chunks for an explicit entryRelPath'
    );

    const extractedPrecache = extractPrecacheFootyUiChunks(mockBuildOutputs);
    assert.deepStrictEqual(
      extractedPrecache,
      [
        'chunk-AAA.js',
        'chunk-BBB.js',
        'chunk-CCC.js',
        'chunk-CSS1.js',
        'delegated-analytics-ANA1.js',
        'header-overflow-HDR1.js',
      ],
      'extractPrecacheFootyUiChunks must include static entry chunks plus boot chunks (delegated-analytics, header-overflow) and transitive static deps while excluding other lazy UI chunks'
    );

    for (const prefix of ['', '/', '../', '../../', '../../../']) {
      const sampleHtml = [
        '<head>',
        `    <link rel="stylesheet" href="${prefix}games/footy-ui.min.css?v=35"/>`,
        `    <link rel="modulepreload" href="${prefix}games/chunks/chunk-STALE.js"/>`,
        '</head>',
      ].join('\n');
      const syncedHtml = syncModulePreloadsInHtml(sampleHtml, extractedShell);
      assert.strictEqual(
        syncedHtml,
        [
          '<head>',
          `    <link rel="stylesheet" href="${prefix}games/footy-ui.min.css?v=35"/>`,
          `    <link rel="modulepreload" href="${prefix}games/chunks/chunk-BBB.js"/>`,
          `    <link rel="modulepreload" href="${prefix}games/chunks/chunk-CCC.js"/>`,
          '</head>',
        ].join('\n'),
        `syncModulePreloadsInHtml must replace stale chunks and preserve prefix ${JSON.stringify(prefix)}`
      );
      assert.strictEqual(
        syncModulePreloadsInHtml(syncedHtml, extractedShell),
        syncedHtml,
        `syncModulePreloadsInHtml must be idempotent for prefix ${JSON.stringify(prefix)}`
      );
    }

    const runtimeHtmlFiles = collectRuntimeHtmlFiles(ROOT);
    assert.ok(
      runtimeHtmlFiles.includes('index.html'),
      'collectRuntimeHtmlFiles must include root shell page index.html'
    );
    assert.ok(
      runtimeHtmlFiles.includes('404.html'),
      'collectRuntimeHtmlFiles must include 404.html'
    );
    assert.ok(
      runtimeHtmlFiles.includes('guides/how-to-play/index.html'),
      'collectRuntimeHtmlFiles must include nested shell content hubs'
    );
    assert.ok(
      !runtimeHtmlFiles.includes('offline.html') && !runtimeHtmlFiles.includes('es/offline.html'),
      'collectRuntimeHtmlFiles must exclude offline fallback pages'
    );
    assert.ok(
      runtimeHtmlFiles.every(
        (rel) =>
          !rel.startsWith('dist/') &&
          !rel.startsWith('node_modules/') &&
          !rel.startsWith('video_engine/')
      ),
      'collectRuntimeHtmlFiles must exclude dist/, node_modules/, and video_engine/'
    );

    const sampleSw =
      "const PRECACHE_ASSETS = [\n  './games.json',\n  './games/footy-ui.min.css?v=21',\n  './games/footy-i18n-shell.en.min.js?v=21',\n  './games/footy-i18n-shell.es.min.js?v=21',\n  './games/footy-ui.min.js?v=21',\n  './games/chunks/chunk-OLD.js',\n  './games/footy-lobby.min.js?v=21',\n];\n";
    const syncedSw = await syncStaticChunksInSwSource(sampleSw, extractedPrecache);
    for (const shellI18n of [
      './games/footy-i18n-shell.en.min.js?v=21',
      './games/footy-i18n-shell.es.min.js?v=21',
    ]) {
      assert.ok(syncedSw.includes(`'${shellI18n}'`), `synced sw.js must preserve ${shellI18n}`);
    }
    for (const chunk of extractedPrecache) {
      assert.ok(
        syncedSw.includes(`'./games/chunks/${chunk}'`),
        `synced sw.js must include ${chunk}`
      );
    }
    assert.ok(!syncedSw.includes('chunk-OLD.js'), 'synced sw.js must remove stale chunk-OLD.js');
    for (const excluded of [
      'chunk-SHARED.js',
      'modal-MOD1.js',
      'onboarding-ONB1.js',
      'settings-SET1.js',
      'share-SHR1.js',
      'stats-STA1.js',
      'var-LAZY.js',
      'feedback-LAZY.js',
      'challenge-LAZY.js',
      'pwa-LAZY.js',
      'scorecard-image-LAZY.js',
    ]) {
      assert.ok(!syncedSw.includes(excluded), `synced sw.js must exclude ${excluded}`);
    }

    const repoSw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const repoPrecacheMatch = repoSw.match(/const\s+PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(repoPrecacheMatch, 'sw.js must define PRECACHE_ASSETS');
    const repoPrecacheEntries = [...repoPrecacheMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const shellI18n of ['footy-i18n-shell.en.min.js', 'footy-i18n-shell.es.min.js']) {
      assert.ok(
        repoPrecacheEntries.some((entry) => entry.includes(`/games/${shellI18n}`)),
        `sw.js PRECACHE_ASSETS must include ${shellI18n}`
      );
    }
    assert.ok(
      !repoPrecacheEntries.some((entry) => entry.includes('footy-ui-deferred.min.css')),
      'sw.js PRECACHE_ASSETS must exclude footy-ui-deferred.min.css'
    );
    assert.ok(
      !repoPrecacheEntries.some((entry) => entry.includes('footy-pass-and-play.min.js')),
      'sw.js PRECACHE_ASSETS must exclude footy-pass-and-play.min.js'
    );
    for (const bootPrefix of ['delegated-analytics-', 'focus-handoff-', 'header-overflow-']) {
      assert.ok(
        repoPrecacheEntries.some((entry) => entry.includes(`/games/chunks/${bootPrefix}`)),
        `sw.js PRECACHE_ASSETS must include boot chunk ${bootPrefix}*.js`
      );
    }
    for (const lazyPrefix of [
      'modal-',
      'onboarding-',
      'settings-',
      'share-',
      'shortcuts-',
      'stats-',
    ]) {
      assert.ok(
        !repoPrecacheEntries.some((entry) => entry.includes(`/games/chunks/${lazyPrefix}`)),
        `sw.js PRECACHE_ASSETS must exclude lazy ${lazyPrefix}*.js chunks`
      );
    }

    const repoPrecacheChunkSet = new Set(
      repoPrecacheEntries
        .map((entry) => {
          const m = entry.match(/\/games\/chunks\/([^/?'"]+\.js)/);
          return m ? m[1] : null;
        })
        .filter(Boolean)
    );
    const lobbySrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
    const lazyMatch = lobbySrc.match(/const\s+DAILY_PACK_LAZY_CHUNKS\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(lazyMatch, 'games/footy-lobby.js must define DAILY_PACK_LAZY_CHUNKS');
    const lazyChunks = [...lazyMatch[1].matchAll(/'([^']+\.js)'/g)].map((m) => m[1]);
    assert.ok(
      lazyChunks.some((c) => c.startsWith('shortcuts-')),
      'DAILY_PACK_LAZY_CHUNKS must include shortcuts-*.js'
    );
    const importExportStmtRe =
      /(?:import(?:\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*from)?\s*["'][^"']+["']|export\s*(?:\{[^}]*\}|\*)(?:\s*from\s*["'][^"']+["'])?)\s*;?/g;
    const namedFromRe =
      /(?:import\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*from|export\s*(?:\{[^}]*\}|\*)\s*from)\s*["']\.\/([^/"']+\.js)["']/g;
    for (const chunkName of lazyChunks) {
      const chunkSrc = fs.readFileSync(path.join(ROOT, 'games', 'chunks', chunkName), 'utf8');
      const ownBody = chunkSrc.replace(importExportStmtRe, '').trim();
      if (chunkName.startsWith('shortcuts-')) {
        assert.ok(
          ownBody.length > 0,
          `DAILY_PACK_LAZY_CHUNKS entry ${chunkName} must contain the shortcuts module body (not a hollow wrapper)`
        );
      }
      if (!ownBody) {
        const hoistedTargets = [...chunkSrc.matchAll(namedFromRe)]
          .map((m) => m[1])
          .filter((target) => repoPrecacheChunkSet.has(target));
        assert.deepStrictEqual(
          hoistedTargets,
          [],
          `DAILY_PACK_LAZY_CHUNKS entry ${chunkName} is a hollow re-export of precached chunk(s): ${hoistedTargets.join(', ')}`
        );
      }
    }
  }

  // 7. Verify boot parity across compatibility (IIFE) and ESM bundles:
  //    (a) direct /sw.js registration with initPWAInstall(true) (no double registration)
  //    (b) utm_medium=outreach_email gating on trackOutreachReferralLanding
  //    (c) !pendingLeague && !hasActiveLeague gating on page_view in FootyUI bundles
  function runCompatBootScenario(relPath, opts) {
    const store = { ...(opts.storage || {}) };
    const storage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    };
    const swCalls = [];
    const fetchCalls = [];
    const gtagEvents = [];
    const winListeners = new Map();
    const rafCallbacks = [];
    const doc = {
      readyState: 'complete',
      visibilityState: 'visible',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: { appendChild() {} },
      body: { appendChild() {}, classList: { add() {}, remove() {} } },
      scripts: [],
      currentScript: null,
      addEventListener() {},
      removeEventListener() {},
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
        const makeEl = () => ({
          style: {},
          dataset: {},
          options: [],
          value: '',
          textContent: '',
          setAttribute() {},
          getAttribute() {
            return null;
          },
          removeAttribute() {},
          appendChild() {},
          insertBefore() {},
          remove() {},
          focus() {},
          reset() {},
          addEventListener() {},
          removeEventListener() {},
          querySelector(sel) {
            return String(sel).includes('fa-feedback-') ? makeEl() : null;
          },
          querySelectorAll() {
            return [];
          },
          classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        });
        return makeEl();
      },
    };
    const pathname = opts.pathname || '/games/top_transfers.html';
    const search = opts.search || '';
    const sandbox = {
      console,
      setTimeout: () => 0,
      clearTimeout() {},
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      document: doc,
      localStorage: storage,
      sessionStorage: storage,
      navigator: {
        language: 'en-US',
        userAgent: 'node-test',
        serviceWorker: {
          register: (url) => {
            swCalls.push(url);
            return Promise.resolve({});
          },
        },
      },
      location: {
        hostname: 'playmaker.best',
        pathname,
        search,
        hash: '',
        origin: 'https://playmaker.best',
        href: `https://playmaker.best${pathname}${search}`,
      },
      fetch: (url, init) => {
        fetchCalls.push({ url, body: init?.body || '' });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
      gtag: (cmd, name) => {
        if (cmd === 'event') gtagEvents.push(name);
      },
      dataLayer: [],
      FootyLeagueMode: opts.leagueMode
        ? {
            parseLeagueParams: (s) => Boolean(new URLSearchParams(s || '').get('league')),
            ...opts.leagueMode,
          }
        : undefined,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      requestAnimationFrame: (fn) => {
        rafCallbacks.push(fn);
        return rafCallbacks.length;
      },
      cancelAnimationFrame() {},
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        if (winListeners.has(type)) winListeners.get(type).delete(fn);
      },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    vm.runInContext(code, sandbox, { filename: relPath });
    if (opts.simulateHumanPresence) {
      while (rafCallbacks.length > 0) rafCallbacks.shift()(Date.now());
      for (const fn of [...(winListeners.get('pointerdown') || [])]) fn({ type: 'pointerdown' });
    }
    sandbox.FootyUI?.flushAnalyticsBatch?.({ useBeacon: false });
    return {
      swCalls,
      fetchCalls,
      leaguePendingLoad: sandbox.FootyLeagueMode?.pendingLoad,
    };
  }

  function runEsmBootScenario(relPath, opts) {
    const entryUrl = pathToFileURL(path.join(ROOT, relPath)).href;
    const runner = `
      const opts = JSON.parse(process.argv[1]);
      const store = { ...(opts.storage || {}) };
      const storage = {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; },
      };
      const swCalls = [];
      const fetchCalls = [];
      const winListeners = new Map();
      const rafCallbacks = [];
      const doc = {
        readyState: 'complete',
        visibilityState: 'visible',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head: { appendChild() {} },
        body: { appendChild() {}, classList: { add() {}, remove() {} } },
        scripts: [],
        currentScript: null,
        addEventListener() {},
        removeEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        getElementById() { return null; },
        createElement() {
          const makeEl = () => ({
            style: {},
            dataset: {},
            options: [],
            value: '',
            textContent: '',
            setAttribute() {},
            getAttribute() { return null; },
            removeAttribute() {},
            appendChild() {},
            insertBefore() {},
            remove() {},
            focus() {},
            reset() {},
            addEventListener() {},
            removeEventListener() {},
            querySelector(sel) { return String(sel).includes('fa-feedback-') ? makeEl() : null; },
            querySelectorAll() { return []; },
            classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
          });
          return makeEl();
        },
      };
      const pathname = opts.pathname || '/games/top_transfers.html';
      const search = opts.search || '';
      const mockWin = {
        document: doc,
        localStorage: storage,
        sessionStorage: storage,
        location: {
          hostname: 'playmaker.best',
          pathname,
          search,
          hash: '',
          origin: 'https://playmaker.best',
          href: 'https://playmaker.best' + pathname + search,
        },
        dataLayer: [],
        FootyLeagueMode: opts.leagueMode
          ? {
              parseLeagueParams: (s) => Boolean(new URLSearchParams(s || '').get('league')),
              ...opts.leagueMode,
            }
          : undefined,
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        requestAnimationFrame: (fn) => {
          rafCallbacks.push(fn);
          return rafCallbacks.length;
        },
        cancelAnimationFrame() {},
        addEventListener(type, fn) {
          if (!winListeners.has(type)) winListeners.set(type, new Set());
          winListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
          if (winListeners.has(type)) winListeners.get(type).delete(fn);
        },
      };
      globalThis.window = mockWin;
      globalThis.self = mockWin;
      globalThis.document = doc;
      globalThis.localStorage = storage;
      globalThis.sessionStorage = storage;
      globalThis.location = mockWin.location;
      globalThis.dataLayer = mockWin.dataLayer;
      globalThis.matchMedia = mockWin.matchMedia;
      globalThis.requestAnimationFrame = mockWin.requestAnimationFrame;
      globalThis.cancelAnimationFrame = mockWin.cancelAnimationFrame;
      globalThis.addEventListener = mockWin.addEventListener;
      globalThis.removeEventListener = mockWin.removeEventListener;
      globalThis.fetch = (url, init) => {
        fetchCalls.push({ url, body: init?.body || '' });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          language: 'en-US',
          userAgent: 'node-test',
          serviceWorker: {
            register: (url) => {
              swCalls.push(url);
              return Promise.resolve({});
            },
          },
        },
        configurable: true,
        writable: true,
      });
      await import(${JSON.stringify(entryUrl)});
      await new Promise((r) => setTimeout(r, 40));
      if (opts.simulateHumanPresence) {
        while (rafCallbacks.length > 0) rafCallbacks.shift()(Date.now());
        for (const fn of [...(winListeners.get('pointerdown') || [])]) fn({ type: 'pointerdown' });
      }
      mockWin.FootyUI?.flushAnalyticsBatch?.({ useBeacon: false });
      process.stdout.write(JSON.stringify({
        swCalls,
        fetchCalls,
        leaguePendingLoad: mockWin.FootyLeagueMode?.pendingLoad,
      }));
    `;
    const res = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', runner, JSON.stringify(opts)],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.strictEqual(
      res.status,
      0,
      `ESM boot scenario failed for ${relPath}:\n${res.stdout}\n${res.stderr}`
    );
    return JSON.parse(res.stdout);
  }

  for (const [bundle, isEsm, pathname] of [
    ['games/footy-ui.js', false, '/games/top_transfers.html'],
    ['games/footy-ui.min.js', true, '/games/top_transfers.html'],
    ['games/footy-shell.js', false, '/'],
    ['games/footy-shell.min.js', true, '/'],
  ]) {
    const runBoot = (opts) =>
      isEsm ? runEsmBootScenario(bundle, opts) : runCompatBootScenario(bundle, opts);

    // (a) Direct /sw.js registration (exactly once, no double registration via initPWAInstall(true))
    // (b1) With unsupported utm_medium values (organic, cpc, social_share), outreach referral ping is NOT sent
    const noOutreach = runBoot({ pathname, search: '?utm_medium=organic&utm_source=google' });
    assert.deepStrictEqual(
      noOutreach.swCalls,
      ['/sw.js'],
      `${bundle}: must register /sw.js directly exactly once on boot`
    );
    const noOutreachPings = noOutreach.fetchCalls.filter((c) =>
      String(c.body).includes('outreach_referral')
    );
    assert.strictEqual(
      noOutreachPings.length,
      0,
      `${bundle}: must not fire outreach referral landing for utm_medium=organic`
    );

    for (const unsupportedSearch of [
      '?utm_medium=cpc&utm_source=google_ads',
      '?utm_medium=social_share&utm_source=whatsapp',
    ]) {
      const skipped = runBoot({ pathname, search: unsupportedSearch });
      const skippedPings = skipped.fetchCalls.filter((c) =>
        String(c.body).includes('outreach_referral')
      );
      assert.strictEqual(
        skippedPings.length,
        0,
        `${bundle}: must not fire outreach referral landing for ${unsupportedSearch}`
      );
    }

    // (b2) With supported outreach/video/social utm_medium and null consent, outreach referral ping IS sent once
    for (const [medium, source] of [
      ['outreach_email', 'newsletter'],
      ['shorts', 'youtube'],
      ['reels', 'instagram'],
      ['social', 'tiktok'],
    ]) {
      const withOutreach = runBoot({
        pathname,
        search: `?utm_medium=${medium}&utm_source=${source}`,
        simulateHumanPresence: true,
      });
      const outreachPings = withOutreach.fetchCalls.filter((c) =>
        String(c.body).includes('outreach_referral')
      );
      assert.strictEqual(
        outreachPings.length,
        1,
        `${bundle}: must fire outreach referral landing once when utm_medium=${medium} and consent is null`
      );
      assert.strictEqual(
        JSON.parse(outreachPings[0].body).utm_medium,
        medium,
        `${bundle}: outreach referral payload must record utm_medium=${medium}`
      );
    }
  }

  // (c) page_view league-load gating (!pendingLeague && !hasActiveLeague) in FootyUI bundles
  const hasPageViewEvent = (fetchCalls) =>
    fetchCalls.some((c) => String(c.body).includes('"eventName":"page_view"'));
  for (const [bundle, isEsm] of [
    ['games/footy-ui.js', false],
    ['games/footy-ui.min.js', true],
  ]) {
    const runBoot = (opts) =>
      isEsm ? runEsmBootScenario(bundle, opts) : runCompatBootScenario(bundle, opts);
    const grantedStorage = { playmaker_cookie_consent: 'granted' };

    const dailyBoot = runBoot({
      pathname: '/games/top_transfers.html',
      search: '',
      storage: grantedStorage,
      leagueMode: { active: false },
    });
    assert.strictEqual(
      dailyBoot.leaguePendingLoad,
      false,
      `${bundle}: daily boot must set FootyLeagueMode.pendingLoad = false`
    );
    assert.ok(
      hasPageViewEvent(dailyBoot.fetchCalls),
      `${bundle}: daily boot without pending or active league must emit page_view`
    );

    const pendingLeagueBoot = runBoot({
      pathname: '/games/top_transfers.html',
      search: '?league=abc123',
      storage: grantedStorage,
      leagueMode: { active: false },
    });
    assert.strictEqual(
      pendingLeagueBoot.leaguePendingLoad,
      true,
      `${bundle}: ?league=... boot must set FootyLeagueMode.pendingLoad = true`
    );
    assert.ok(
      !hasPageViewEvent(pendingLeagueBoot.fetchCalls),
      `${bundle}: pending league boot must suppress daily page_view`
    );

    const activeLeagueBoot = runBoot({
      pathname: '/games/top_transfers.html',
      search: '',
      storage: grantedStorage,
      leagueMode: { active: true },
    });
    assert.ok(
      !hasPageViewEvent(activeLeagueBoot.fetchCalls),
      `${bundle}: active league boot must suppress daily page_view`
    );
  }

  // 8. Verify playSfx propagates entryScriptUrl query string (without hash) and falls back cleanly,
  //    and runtime_cache_manifest.json tracks both footy-sfx.min.js and footy-pass-and-play.min.js
  const runtimeCacheManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'runtime_cache_manifest.json'), 'utf8')
  );
  assert.ok(
    typeof runtimeCacheManifest.bundles?.['games/footy-sfx.min.js'] === 'string',
    'data/runtime_cache_manifest.json must track games/footy-sfx.min.js'
  );
  assert.ok(
    typeof runtimeCacheManifest.bundles?.['games/footy-pass-and-play.min.js'] === 'string',
    'data/runtime_cache_manifest.json must track games/footy-pass-and-play.min.js'
  );

  const appendedScripts = [];
  const sfxDoc = {
    documentElement: { lang: 'en', style: { setProperty() {} } },
    head: {
      appendChild(el) {
        appendedScripts.push(el);
      },
    },
    createElement() {
      return { src: '', onerror: null, addEventListener() {} };
    },
  };
  const sfxWin = { document: sfxDoc, localStorage: storage };
  globalThis.window = sfxWin;
  globalThis.document = sfxDoc;
  globalThis.localStorage = storage;

  const { playSfx } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'core.js')).href
  );
  const { runtimeState } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'state.js')).href
  );

  for (const [entryScriptUrl, expectedSrc] of [
    [
      'https://playmaker.best/games/footy-ui.min.js?v=38',
      'https://playmaker.best/games/footy-sfx.min.js?v=38',
    ],
    [
      'https://playmaker.best/games/footy-ui.min.js?v=38#section',
      'https://playmaker.best/games/footy-sfx.min.js?v=38',
    ],
    [
      'https://playmaker.best/games/footy-ui.min.js#section',
      'https://playmaker.best/games/footy-sfx.min.js',
    ],
    [
      'https://playmaker.best/games/footy-ui.min.js?',
      'https://playmaker.best/games/footy-sfx.min.js',
    ],
    ['', '/games/footy-sfx.min.js'],
  ]) {
    appendedScripts.length = 0;
    runtimeState.entryScriptUrl = entryScriptUrl;
    playSfx('correct');
    assert.strictEqual(
      appendedScripts.length,
      1,
      `playSfx must inject one script tag for entryScriptUrl=${JSON.stringify(entryScriptUrl)}`
    );
    assert.strictEqual(
      appendedScripts[0].src,
      expectedSrc,
      `playSfx script src mismatch for entryScriptUrl=${JSON.stringify(entryScriptUrl)}`
    );
    // Reset cached _sfxS handle via onerror for next test case
    appendedScripts[0].onerror();
  }

  // 9. Verify gameplay-boot.js shared helpers (hasSignal + mountOpenChallengeTrigger)
  //    and end-to-end trigger mounting parity across games/footy-ui.js and games/footy-ui.min.js
  for (const rel of ['src/footy-ui/js/index.js', 'src/footy-ui/js/index-compat.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(
      src.includes("from './gameplay-boot.js'"),
      `${rel} must import shared gameplay bootstrap helpers from ./gameplay-boot.js`
    );
    for (const fnName of [
      'hasSignal',
      'autoInitHowToPlay',
      'autoInitChallenge',
      'mountOpenChallengeTrigger',
    ]) {
      assert.strictEqual(
        new RegExp(`\\bfunction\\s+${fnName}\\s*\\(`).test(src),
        false,
        `${rel} must not define a duplicate local ${fnName}()`
      );
    }
  }
  for (const rel of [
    'src/footy-ui/js/core.js',
    'src/footy-ui/js/runtime-bootstrap.js',
    'src/footy-ui/js/shell.js',
    'src/footy-ui/js/shell-compat.js',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.strictEqual(
      src.includes('gameplay-boot.js'),
      false,
      `${rel} must not import gameplay-boot.js`
    );
  }

  const { hasSignal, mountOpenChallengeTrigger } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'gameplay-boot.js')).href
  );

  // 9a. hasSignal unit checks: URL search, URL hash, standard sessionStorage, and mock fallback
  const ocSearchRe = /[?&](?:oc=|c=|mode=open-challenge)/;
  const ocHashRe = /[#&](?:oc|c)=/;
  const ocPrefixRe = /^fa_(?:oc_scope|challenge)_/;

  assert.strictEqual(
    hasSignal(ocSearchRe, ocHashRe, ocPrefixRe, { location: { search: '?oc=abc123', hash: '' } }),
    true,
    'hasSignal must detect URL search signal'
  );
  assert.strictEqual(
    hasSignal(ocSearchRe, ocHashRe, ocPrefixRe, { location: { search: '', hash: '#c=xyz' } }),
    true,
    'hasSignal must detect URL hash signal'
  );
  const stdSessionStorage = {
    length: 2,
    key: (i) => ['unrelated_key', 'fa_oc_scope_top_transfers'][i] || null,
  };
  assert.strictEqual(
    hasSignal(ocSearchRe, ocHashRe, ocPrefixRe, {
      location: { search: '', hash: '' },
      sessionStorage: stdSessionStorage,
    }),
    true,
    'hasSignal must detect sessionStorage key prefix when length/key exist'
  );
  const mockNoLengthStorage = { getItem: () => null };
  let fallbackPrefixSeen = null;
  assert.strictEqual(
    hasSignal(
      ocSearchRe,
      ocHashRe,
      ocPrefixRe,
      { location: { search: '', hash: '' }, sessionStorage: mockNoLengthStorage },
      (re) => {
        fallbackPrefixSeen = re;
        return re.test('fa_challenge_');
      }
    ),
    true,
    'hasSignal must invoke fallback check when sessionStorage omits length/key'
  );
  assert.strictEqual(
    fallbackPrefixSeen,
    ocPrefixRe,
    'hasSignal fallback must receive prefixRe argument'
  );
  assert.strictEqual(
    hasSignal(
      ocSearchRe,
      ocHashRe,
      ocPrefixRe,
      { location: { search: '', hash: '' }, sessionStorage: mockNoLengthStorage },
      () => false
    ),
    false,
    'hasSignal must return false when no URL or storage signal matches'
  );

  // 9b. mountOpenChallengeTrigger direct check: classes, labels, and click payload
  const makeTestDom = () => {
    const byId = new Map();
    const makeNode = (id) => {
      const listeners = {};
      const attrs = {};
      const node = {
        id: id || '',
        type: '',
        className: '',
        innerHTML: '',
        parentNode: null,
        children: [],
        nextSibling: null,
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return k in attrs ? attrs[k] : null;
        },
        addEventListener(ev, fn) {
          (listeners[ev] ||= []).push(fn);
        },
        click() {
          for (const fn of listeners.click || []) fn({ target: node });
        },
        insertBefore(child, ref) {
          child.parentNode = node;
          if (child.id) byId.set(child.id, child);
          const idx = ref ? node.children.indexOf(ref) : -1;
          if (idx === -1) node.children.push(child);
          else node.children.splice(idx, 0, child);
          for (let i = 0; i < node.children.length; i++) {
            node.children[i].nextSibling = node.children[i + 1] || null;
          }
          return child;
        },
        appendChild(child) {
          return node.insertBefore(child, null);
        },
        querySelector(sel) {
          return String(sel).includes('fa-feedback-') ? makeNode('') : null;
        },
        querySelectorAll() {
          return [];
        },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        style: {},
        dataset: {},
      };
      if (id) byId.set(id, node);
      return node;
    };
    const header = makeNode('header-root');
    const htpBtn = makeNode('how-to-play-btn');
    header.appendChild(htpBtn);
    const controls = makeNode('controls-root');
    const pnpBtn = makeNode('pnp-trigger-btn');
    controls.appendChild(pnpBtn);
    const doc = {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: makeNode('head-root'),
      body: makeNode('body-root'),
      scripts: [],
      currentScript: null,
      addEventListener() {},
      removeEventListener() {},
      querySelector(sel) {
        return sel === 'header' ? header : null;
      },
      querySelectorAll() {
        return [];
      },
      getElementById(id) {
        return byId.get(id) || null;
      },
      createElement() {
        return makeNode('');
      },
    };
    return { doc, byId };
  };

  const directDom = makeTestDom();
  globalThis.document = directDom.doc;
  globalThis.window = {
    document: directDom.doc,
    location: { pathname: '/games/top_transfers.html', search: '', hash: '' },
  };
  const openedPayloads = [];
  mountOpenChallengeTrigger(true, 'top_transfers', (opts) => openedPayloads.push(opts));
  const directHeaderBtn = directDom.byId.get('fa-open-challenge-btn');
  const directLobbyBtn = directDom.byId.get('fa-oc-lobby-btn');
  assert.ok(directHeaderBtn, 'mountOpenChallengeTrigger must mount #fa-open-challenge-btn');
  assert.ok(directLobbyBtn, 'mountOpenChallengeTrigger must mount #fa-oc-lobby-btn');
  assert.strictEqual(
    directLobbyBtn.className,
    'fa-filter-chip fa-oc-lobby-btn',
    'lobby Open Challenge chip must use fa-filter-chip fa-oc-lobby-btn'
  );
  directHeaderBtn.click();
  directLobbyBtn.click();
  assert.deepStrictEqual(
    openedPayloads.map((p) => [p.triggerEl.id, p.shareSurface, p.entrySource]),
    [
      ['fa-open-challenge-btn', 'header_btn', 'header_btn'],
      ['fa-oc-lobby-btn', 'lobby_btn', 'lobby_btn'],
    ],
    'mountOpenChallengeTrigger click handlers must pass matching shareSurface and entrySource'
  );

  // 9b-ii. Pre-rendered #fa-oc-lobby-btn hydrates in place (no duplicate insertion) and is removed when showLobbyBtn=false
  const prerenderedDom = makeTestDom();
  const controlsRoot = prerenderedDom.byId.get('controls-root');
  const existingLobbyBtn = prerenderedDom.doc.createElement('button');
  existingLobbyBtn.id = 'fa-oc-lobby-btn';
  existingLobbyBtn.className = 'fa-filter-chip fa-oc-lobby-btn';
  let removedExisting = false;
  existingLobbyBtn.remove = () => {
    removedExisting = true;
    prerenderedDom.byId.delete('fa-oc-lobby-btn');
    const idx = controlsRoot.children.indexOf(existingLobbyBtn);
    if (idx >= 0) controlsRoot.children.splice(idx, 1);
  };
  controlsRoot.appendChild(existingLobbyBtn);
  globalThis.document = prerenderedDom.doc;
  const hydratedPayloads = [];
  mountOpenChallengeTrigger(true, 'passport_fc', (opts) => hydratedPayloads.push(opts));
  // Calling a second time must be idempotent (no duplicate click listener)
  mountOpenChallengeTrigger(true, 'passport_fc', (opts) => hydratedPayloads.push(opts));
  assert.strictEqual(
    controlsRoot.children.filter((c) => c.id === 'fa-oc-lobby-btn').length,
    1,
    'mountOpenChallengeTrigger must hydrate existing #fa-oc-lobby-btn without inserting a duplicate'
  );
  assert.strictEqual(
    existingLobbyBtn.getAttribute('aria-label'),
    'Open Challenge',
    'hydrated #fa-oc-lobby-btn must receive aria-label'
  );
  existingLobbyBtn.click();
  assert.deepStrictEqual(
    hydratedPayloads.map((p) => [p.triggerEl === existingLobbyBtn, p.shareSurface, p.entrySource]),
    [[true, 'lobby_btn', 'lobby_btn']],
    'hydrated #fa-oc-lobby-btn must fire onOpen once with lobby_btn metadata'
  );
  mountOpenChallengeTrigger(false, 'passport_fc', (opts) => hydratedPayloads.push(opts));
  assert.strictEqual(
    removedExisting,
    true,
    'mountOpenChallengeTrigger(false, ...) must remove pre-rendered #fa-oc-lobby-btn on non-daily routes'
  );
  assert.strictEqual(
    prerenderedDom.doc.getElementById('fa-oc-lobby-btn'),
    null,
    '#fa-oc-lobby-btn must be absent after mountOpenChallengeTrigger(false, ...)'
  );

  // 9c. End-to-end parity across games/footy-ui.js and games/footy-ui.min.js
  function inspectMountedOpenChallengeCompat() {
    const { doc, byId } = makeTestDom();
    const s = {};
    const st = {
      getItem: (k) => (k in s ? s[k] : null),
      setItem: (k, v) => {
        s[k] = String(v);
      },
      removeItem: (k) => {
        delete s[k];
      },
    };
    const sandbox = {
      console,
      setTimeout: () => 0,
      clearTimeout() {},
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      document: doc,
      localStorage: st,
      sessionStorage: st,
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
      removeEventListener() {},
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const code = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    vm.runInContext(code, sandbox, { filename: 'games/footy-ui.js' });
    const snap = (id) => {
      const el = byId.get(id);
      return el
        ? {
            id: el.id,
            className: el.className,
            ariaLabel: el.getAttribute('aria-label'),
            title: el.getAttribute('title'),
            innerHTML: el.innerHTML,
          }
        : null;
    };
    return {
      headerBtn: snap('fa-open-challenge-btn'),
      lobbyBtn: snap('fa-oc-lobby-btn'),
    };
  }

  function inspectMountedOpenChallengeEsm() {
    const entryUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href;
    const runner = `
      const byId = new Map();
      const makeNode = (id) => {
        const attrs = {};
        const node = {
          id: id || '',
          type: '',
          className: '',
          innerHTML: '',
          parentNode: null,
          children: [],
          nextSibling: null,
          setAttribute(k, v) { attrs[k] = String(v); },
          getAttribute(k) { return k in attrs ? attrs[k] : null; },
          addEventListener() {},
          insertBefore(child, ref) {
            child.parentNode = node;
            if (child.id) byId.set(child.id, child);
            const idx = ref ? node.children.indexOf(ref) : -1;
            if (idx === -1) node.children.push(child);
            else node.children.splice(idx, 0, child);
            for (let i = 0; i < node.children.length; i++) {
              node.children[i].nextSibling = node.children[i + 1] || null;
            }
            return child;
          },
          appendChild(child) { return node.insertBefore(child, null); },
          querySelector() { return null; },
          querySelectorAll() { return []; },
          classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
          style: {},
          dataset: {},
        };
        if (id) byId.set(id, node);
        return node;
      };
      const header = makeNode('header-root');
      header.appendChild(makeNode('how-to-play-btn'));
      const controls = makeNode('controls-root');
      controls.appendChild(makeNode('pnp-trigger-btn'));
      const doc = {
        readyState: 'complete',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head: makeNode('head-root'),
        body: makeNode('body-root'),
        scripts: [],
        currentScript: null,
        addEventListener() {},
        removeEventListener() {},
        querySelector(sel) { return sel === 'header' ? header : null; },
        querySelectorAll() { return []; },
        getElementById(id) { return byId.get(id) || null; },
        createElement() { return makeNode(''); },
      };
      const s = {};
      const st = {
        getItem: (k) => (k in s ? s[k] : null),
        setItem: (k, v) => { s[k] = String(v); },
        removeItem: (k) => { delete s[k]; },
      };
      const mockWin = {
        document: doc,
        localStorage: st,
        sessionStorage: st,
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
        removeEventListener() {},
      };
      globalThis.window = mockWin;
      globalThis.self = mockWin;
      globalThis.document = doc;
      globalThis.localStorage = st;
      globalThis.sessionStorage = st;
      globalThis.location = mockWin.location;
      globalThis.matchMedia = mockWin.matchMedia;
      globalThis.addEventListener = mockWin.addEventListener;
      globalThis.removeEventListener = mockWin.removeEventListener;
      Object.defineProperty(globalThis, 'navigator', {
        value: { language: 'en-US', userAgent: 'node-test' },
        configurable: true,
        writable: true,
      });
      await import(${JSON.stringify(entryUrl)});
      const snap = (id) => {
        const el = byId.get(id);
        return el
          ? {
              id: el.id,
              className: el.className,
              ariaLabel: el.getAttribute('aria-label'),
              title: el.getAttribute('title'),
              innerHTML: el.innerHTML,
            }
          : null;
      };
      process.stdout.write(JSON.stringify({
        headerBtn: snap('fa-open-challenge-btn'),
        lobbyBtn: snap('fa-oc-lobby-btn'),
      }));
    `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', runner], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.strictEqual(res.status, 0, `ESM Open Challenge parity check failed:\n${res.stderr}`);
    return JSON.parse(res.stdout);
  }

  const compatMounted = inspectMountedOpenChallengeCompat();
  const esmMounted = inspectMountedOpenChallengeEsm();
  assert.ok(compatMounted.headerBtn, 'games/footy-ui.js must mount #fa-open-challenge-btn');
  assert.ok(compatMounted.lobbyBtn, 'games/footy-ui.js must mount #fa-oc-lobby-btn');
  assert.deepStrictEqual(
    esmMounted,
    compatMounted,
    'games/footy-ui.min.js and games/footy-ui.js must mount identical Open Challenge header and lobby triggers'
  );

  console.log(
    `✓ Modular FootyUI build verified (${EXPECTED_JS_MODULES.length} UI modules, ${EXPECTED_SHELL_JS_MODULES.length} shell modules, ${EXPECTED_CSS_PARTIALS.length - 1} CSS partials, ${devKeys.length} UI / ${shellDevKeys.length} shell API exports).`
  );
}

verifyFootyUiApiParity().catch((err) => {
  console.error(err);
  process.exit(1);
});
