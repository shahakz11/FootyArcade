'use strict';

/**
 * Unit tests for FootyI18n.isSpanish() and FootyI18n.tr(key, fallback, params, langOverride),
 * top10 engine missing-key fallback behavior, and aligned locale detection in
 * footy-league-mode.js and footy-permalink.js.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const I18N_EN_MIN = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.en.min.js'), 'utf8');
const I18N_ES_MIN = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.es.min.js'), 'utf8');
const TOP10_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const LEAGUE_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');
const LEAGUE_HUB_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-hub.js'), 'utf8');
const PERMALINK_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');

function loadI18n(code, { pathname = '/', docLang = 'en' } = {}) {
  const storage = {};
  const sandbox = {
    URL,
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    location: {
      pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best' + pathname,
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: docLang },
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { i18n: sandbox.window.FootyI18n, sandbox };
}

console.log('▶ Running FootyI18n.tr & FootyI18n.isSpanish Unit Tests...');

// 1. FootyI18n.isSpanish() across source, EN bundle, and ES bundle
for (const [label, code] of [
  ['source', I18N_SRC],
  ['en.min', I18N_EN_MIN],
  ['es.min', I18N_ES_MIN],
]) {
  const { i18n: enDefault } = loadI18n(code, {
    pathname: '/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(enDefault.isSpanish(), false, `${label}: EN page should return false`);

  enDefault.setLang('es');
  assert.strictEqual(enDefault.isSpanish(), true, `${label}: setLang('es') should return true`);
  enDefault.setLang('en');
  assert.strictEqual(enDefault.isSpanish(), false, `${label}: setLang('en') should return false`);

  const { i18n: byDocLang } = loadI18n(code, {
    pathname: '/games/top_scorers.html',
    docLang: 'es',
  });
  assert.strictEqual(byDocLang.isSpanish(), true, `${label}: html[lang="es"] should return true`);

  const { i18n: byPath } = loadI18n(code, {
    pathname: '/es/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(byPath.isSpanish(), true, `${label}: /es/ pathname should return true`);

  const { i18n: byNestedPath } = loadI18n(code, {
    pathname: '/preview/es/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(
    byNestedPath.isSpanish(),
    true,
    `${label}: nested /es/ pathname should return true`
  );
}
console.log('  ✓ FootyI18n.isSpanish() detects getLang, documentElement.lang, and /es/ pathname');

// 2. FootyI18n.tr(key, fallback, params, langOverride)
{
  const { i18n } = loadI18n(I18N_SRC, { pathname: '/', docLang: 'en' });

  // Known key in EN and ES via langOverride
  assert.strictEqual(i18n.tr('game_top_transfers', 'Fallback'), 'Top Transfers');
  assert.strictEqual(i18n.tr('game_top_transfers', 'Fallback', null, 'es'), 'Top Fichajes');

  // Known key with interpolation params
  assert.strictEqual(
    i18n.tr('rarity_share_line', 'Fallback {score}', { score: 42, tier: 'Unicorn' }),
    i18n.t('rarity_share_line', { score: 42, tier: 'Unicorn' })
  );

  // Missing key returns fallback instead of raw key
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', 'Clean Fallback'), 'Clean Fallback');

  // Missing key interpolates {param} placeholders on fallback string
  assert.strictEqual(
    i18n.tr('nonexistent_key_xyz', 'Found {score} of {total} players!', { score: 7, total: 10 }),
    'Found 7 of 10 players!'
  );

  // Missing key with explicit empty string fallback returns ''
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', ''), '');

  // Missing key with null/undefined fallback falls back to key
  assert.strictEqual(i18n.tr('nonexistent_key_xyz'), 'nonexistent_key_xyz');
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', null), 'nonexistent_key_xyz');

  // Backward-compatible FootyI18n.t(key, params, langOverride) still works identically
  assert.strictEqual(i18n.t('game_top_transfers', {}, 'es'), 'Top Fichajes');
  assert.strictEqual(i18n.t('nonexistent_key_xyz', 'Legacy Fallback'), 'Legacy Fallback');
  assert.strictEqual(i18n.t('nonexistent_key_xyz', { n: 1 }), 'nonexistent_key_xyz');
}
console.log(
  '  ✓ FootyI18n.tr() resolves keys, interpolates fallbacks, and preserves FootyI18n.t()'
);

// 3. games/footy-top10-engine.js returns fallback text (not raw key) when key is missing from TRANSLATIONS
{
  const elements = {};
  const makeEl = (id) => {
    const el = {
      id,
      textContent: '',
      innerHTML: '',
      value: '',
      style: {},
      classList: { add() {}, remove() {}, contains: () => true },
      addEventListener() {},
      appendChild() {},
      querySelectorAll: () => [],
    };
    elements[id] = el;
    return el;
  };
  [
    'puzzle-badge',
    'target-name',
    'total-rows-counter',
    'score-counter',
    'guess-input',
    'autocomplete-list',
    'give-up-btn',
    'table-body',
  ].forEach(makeEl);

  const storage = {};
  const sandbox = {
    console,
    URL,
    setTimeout: () => 1,
    clearTimeout: () => {},
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    location: { pathname: '/games/top_transfers.html', search: '', hash: '' },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en' },
      addEventListener() {},
      getElementById: (id) => elements[id] || makeEl(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
    },
    FootyUI: new Proxy(
      {
        isSpanishLocale: () => false,
        normalizeStr: (s) => String(s || '').toLowerCase(),
        createVarLifecycle: () => null,
        buildBackInTimeLinks: () => [],
        FootyWrongGuesses: function () {
          this.add = () => {};
          this.has = () => false;
          this.getAll = () => [];
          this.restore = () => {};
        },
        FootyDropdown: function () {
          this.clearSelection = () => {};
          this.selectHighlightedOrTop = () => {};
          this.getSelected = () => null;
        },
        FootyLives: function () {
          this.get = () => 5;
          this.set = () => {};
          this.lose = () => {};
          this.isDead = () => false;
        },
        FootyModal: function () {
          this.show = () => {};
        },
        FootyStorage: function () {
          this.getInProgress = () => null;
          this.saveInProgress = () => {};
          this.clearInProgress = () => {};
          this.getPuzzleResult = () => null;
          this.getStats = () => ({ streak: 0, maxStreak: 0, played: 0, won: 0 });
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => {};
        },
      }
    ),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_SRC, sandbox);

  // Delete puzzle_badge_current from TRANSLATIONS to verify missing-key fallback
  delete sandbox.window.FootyI18n.TRANSLATIONS.en.puzzle_badge_current;
  delete sandbox.window.FootyI18n.TRANSLATIONS.es.puzzle_badge_current;

  vm.runInContext(TOP10_SRC, sandbox);
  sandbox.window.FootyTop10.init({
    gameId: 'top_transfers',
    accentHex: '#39ff14',
    initialLives: 5,
    dataKey: 'transfers',
    puzzleNum: 42,
    puzzleId: 42,
    isBackInTime: false,
    allPlayers: [],
    getGameData: () => ({ name: 'Arsenal', transfers: [] }),
    renderRow: () => makeEl('tr'),
  });

  assert.strictEqual(
    elements['puzzle-badge'].textContent,
    'PUZZLE #42',
    'footy-top10-engine.js must render fallback text instead of raw key when key is missing'
  );
}
console.log('  ✓ games/footy-top10-engine.js returns fallback text when key is missing');

// 4. footy-league-mode.js and footy-permalink.js both delegate to FootyI18n.isSpanish()
{
  assert.ok(
    !LEAGUE_SRC.includes('function isSpanish('),
    'footy-league-mode.js must not define a local isSpanish() function'
  );
  assert.ok(
    !LEAGUE_HUB_SRC.includes('function isSpanish('),
    'footy-league-hub.js must not define a local isSpanish() function'
  );
  assert.ok(
    !PERMALINK_SRC.includes('function isSpanish('),
    'footy-permalink.js must not define a local isSpanish() function'
  );
  assert.ok(
    LEAGUE_SRC.includes('FootyI18n.getLang()'),
    'footy-league-mode.js must call FootyI18n.getLang()'
  );
  assert.ok(
    LEAGUE_HUB_SRC.includes('FootyI18n.isSpanish()') ||
      LEAGUE_HUB_SRC.includes('FootyI18n.getLang()'),
    'footy-league-hub.js must call FootyI18n.isSpanish() or FootyI18n.getLang()'
  );
  assert.ok(
    PERMALINK_SRC.includes('FootyI18n.getLang()'),
    'footy-permalink.js must call FootyI18n.getLang()'
  );
}
console.log('  ✓ footy-league-mode.js and footy-permalink.js delegate to FootyI18n.isSpanish()');

console.log('✅ All FootyI18n.tr & FootyI18n.isSpanish tests passed!');
