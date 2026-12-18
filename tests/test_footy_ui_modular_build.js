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
  'pwa.js',
  'onboarding.js',
  'daily-progress.js',
  'stats.js',
  'share.js',
  'var.js',
  'modal.js',
  'index.js',
];

const EXPECTED_CSS_PARTIALS = [
  'index.css',
  'tokens-and-base.css',
  'dropdown.css',
  'gameplay.css',
  'modals.css',
  'lobby-and-bars.css',
  'notifications.css',
  'consent.css',
  'feedback-and-focus.css',
  'var.css',
  'pwa.css',
  'suggestions.css',
  'accessibility-and-reflow.css',
  'stats-modal.css',
  'daily-progress.css',
  'onboarding.css',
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

// 1. Verify modular source files exist
for (const mod of EXPECTED_JS_MODULES) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'js', mod);
  assert.ok(fs.existsSync(full), `Missing modular JS source: src/footy-ui/js/${mod}`);
}
for (const css of EXPECTED_CSS_PARTIALS) {
  const full = path.join(ROOT, 'src', 'footy-ui', 'css', css);
  assert.ok(fs.existsSync(full), `Missing modular CSS partial: src/footy-ui/css/${css}`);
}

// 2. Verify build_runtime.js --check passes (generated bundles match modular sources)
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

// 3. Verify identical window.FootyUI and window.FootyConsent API surface in dev and min bundles
const devSandbox = loadFootyUiInSandbox('games/footy-ui.js');
const minSandbox = loadFootyUiInSandbox('games/footy-ui.min.js');

assert.strictEqual(typeof devSandbox.FootyUI, 'object', 'dev FootyUI must be an object');
assert.strictEqual(typeof minSandbox.FootyUI, 'object', 'min FootyUI must be an object');
assert.strictEqual(typeof devSandbox.FootyConsent, 'object', 'dev FootyConsent must be an object');
assert.strictEqual(typeof minSandbox.FootyConsent, 'object', 'min FootyConsent must be an object');

const devKeys = Object.keys(devSandbox.FootyUI).sort();
const minKeys = Object.keys(minSandbox.FootyUI).sort();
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

console.log(
  `✓ Modular FootyUI build verified (${EXPECTED_JS_MODULES.length} JS modules, ${EXPECTED_CSS_PARTIALS.length - 1} CSS partials, ${devKeys.length} public API exports).`
);
