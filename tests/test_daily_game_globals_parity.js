'use strict';

/**
 * Parity tests verifying that DAILY_*_GAME globals declared in eslint.config.mjs
 * stay aligned with GAME_DATA_VAR in fetch_daily.py and src/engines/*.js, and
 * that FootyUI.buildShareText resolves canonical DAILY_ANYONEBUT_GAME and
 * DAILY_LINEMUP_GAME fallbacks when opts.targetName is omitted.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');
const FETCH_DAILY_PATH = path.join(ROOT_DIR, 'fetch_daily.py');
const ESLINT_CONFIG_PATH = path.join(ROOT_DIR, 'eslint.config.mjs');
const ENGINES_DIR = path.join(ROOT_DIR, 'src', 'engines');
const SHARE_JS_PATH = path.join(ROOT_DIR, 'src', 'footy-ui', 'js', 'share.js');
const FOOTY_UI_JS_PATH = path.join(ROOT_DIR, 'games', 'footy-ui.js');

const DAILY_GLOBAL_RE = /^DAILY_[A-Z0-9_]+_GAME$/;
const DAILY_GLOBAL_SCAN_RE = /\bDAILY_[A-Z0-9_]+_GAME\b/g;

function parseGameDataVarFromFetchDaily(source) {
  const match = source.match(/GAME_DATA_VAR\s*=\s*\{([\s\S]*?)\}/);
  assert.ok(match, 'Could not find GAME_DATA_VAR dictionary in fetch_daily.py');
  const entries = new Map();
  const entryRe = /["']([^"']+)["']\s*:\s*["']([^"']+)["']/g;
  let m;
  while ((m = entryRe.exec(match[1])) !== null) {
    entries.set(m[1], m[2]);
  }
  assert.ok(entries.size > 0, 'GAME_DATA_VAR in fetch_daily.py must not be empty');
  return entries;
}

function collectEngineDailyGlobals(enginesDir) {
  const files = fs
    .readdirSync(enginesDir)
    .filter((name) => name.endsWith('.js'))
    .sort();
  assert.ok(files.length > 0, 'Expected JavaScript engine files under src/engines/');
  const found = new Set();
  for (const file of files) {
    const content = fs.readFileSync(path.join(enginesDir, file), 'utf8');
    const matches = content.match(DAILY_GLOBAL_SCAN_RE) || [];
    for (const name of matches) {
      found.add(name);
    }
  }
  return found;
}

function extractEslintDailyGlobalsFromSource(source) {
  const results = [];
  const blockRe = /globals\s*:\s*\{([\s\S]*?)\}/g;
  let m;
  while ((m = blockRe.exec(source)) !== null) {
    const body = m[1];
    const keyRe = /^\s*(DAILY_[A-Z0-9_]+_GAME)\s*:/gm;
    let km;
    while ((km = keyRe.exec(body)) !== null) {
      results.push(km[1]);
    }
  }
  return results;
}

async function loadEslintDailyGlobals(configPath) {
  const source = fs.readFileSync(configPath, 'utf8');
  const staticList = extractEslintDailyGlobalsFromSource(source);

  try {
    const mod = await import(pathToFileURL(configPath).href);
    const configs = mod.default;
    assert.ok(Array.isArray(configs), 'eslint.config.mjs default export must be an array');

    const dynamicEntries = [];
    for (const block of configs) {
      const blockGlobals = block?.languageOptions?.globals;
      if (!blockGlobals || typeof blockGlobals !== 'object') {
        continue;
      }
      for (const key of Object.keys(blockGlobals)) {
        if (DAILY_GLOBAL_RE.test(key)) {
          dynamicEntries.push({
            blockName: block.name || '(unnamed)',
            globalName: key,
          });
        }
      }
    }

    const dynamicNames = dynamicEntries.map((entry) => entry.globalName).sort();
    const staticNames = [...staticList].sort();
    assert.deepStrictEqual(
      staticNames,
      dynamicNames,
      'Static fallback parser for eslint.config.mjs must match dynamic import() extraction'
    );

    return {
      source: 'import',
      entries: dynamicEntries,
      uniqueNames: new Set(dynamicNames),
    };
  } catch (err) {
    if (err && err.code === 'ERR_MODULE_NOT_FOUND') {
      return {
        source: 'static-fallback',
        entries: staticList.map((globalName) => ({
          blockName: '(static-parse)',
          globalName,
        })),
        uniqueNames: new Set(staticList),
      };
    }
    throw err;
  }
}

function createFootyUiSandbox({ lang = 'en', url, extraGlobals = {} }) {
  const localStore = { footy_lang: lang };
  const parsedUrl = new URL(url);
  const locationObj = {
    href: parsedUrl.href,
    pathname: parsedUrl.pathname,
    search: parsedUrl.search,
    origin: parsedUrl.origin,
    hostname: parsedUrl.hostname,
  };

  const makeEl = () => ({
    style: {},
    classList: {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false,
    },
    setAttribute: () => {},
    getAttribute: () => null,
    removeAttribute: () => {},
    appendChild: (c) => c,
    removeChild: () => {},
    insertBefore: (c) => c,
    remove: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    focus: () => {},
    select: () => {},
    children: [],
    innerHTML: '',
    textContent: '',
    value: '',
  });

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(localStore, k) ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    location: locationObj,
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US' },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    document: {
      documentElement: { lang, getAttribute: () => null },
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: () => {},
      createElement: () => makeEl(),
    },
    FootyI18n: {
      isSpanish: () => lang === 'es',
      getLang: () => lang,
      tr: (en, es) => (lang === 'es' ? es : en),
      t: (key, fallback) => fallback || key,
    },
    ...extraGlobals,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const footyUiCode = fs.readFileSync(FOOTY_UI_JS_PATH, 'utf8');
  vm.runInContext(footyUiCode, sandbox, { filename: 'games/footy-ui.js' });
  return sandbox;
}

async function main() {
  // 1. Parse canonical GAME_DATA_VAR from fetch_daily.py
  const fetchDailySource = fs.readFileSync(FETCH_DAILY_PATH, 'utf8');
  const gameDataVarMap = parseGameDataVarFromFetchDaily(fetchDailySource);
  const canonicalDailyGlobals = new Set(
    Array.from(gameDataVarMap.values()).filter((name) => DAILY_GLOBAL_RE.test(name))
  );
  assert.ok(
    canonicalDailyGlobals.size >= 10,
    `Expected at least 10 DAILY_*_GAME entries in fetch_daily.py GAME_DATA_VAR, got ${canonicalDailyGlobals.size}`
  );

  // 2. Collect DAILY_*_GAME globals referenced in src/engines/*.js
  const engineDailyGlobals = collectEngineDailyGlobals(ENGINES_DIR);

  // 3. Extract DAILY_*_GAME globals declared in eslint.config.mjs
  const eslintResult = await loadEslintDailyGlobals(ESLINT_CONFIG_PATH);
  assert.ok(
    eslintResult.uniqueNames.size > 0,
    'Expected DAILY_*_GAME globals to be declared in eslint.config.mjs'
  );

  // 4. Verify every ESLint DAILY_*_GAME global exists in fetch_daily.py GAME_DATA_VAR and src/engines/*.js
  for (const { blockName, globalName } of eslintResult.entries) {
    assert.ok(
      canonicalDailyGlobals.has(globalName),
      `ESLint block "${blockName}" declares "${globalName}", which is missing from fetch_daily.py GAME_DATA_VAR`
    );
    assert.ok(
      engineDailyGlobals.has(globalName),
      `ESLint block "${blockName}" declares "${globalName}", which is not referenced in src/engines/*.js`
    );
  }

  // 5. Verify every canonical DAILY_*_GAME in fetch_daily.py is declared in ESLint and used in src/engines/*.js
  for (const canonicalName of canonicalDailyGlobals) {
    assert.ok(
      eslintResult.uniqueNames.has(canonicalName),
      `Canonical global "${canonicalName}" from fetch_daily.py is missing from eslint.config.mjs`
    );
    assert.ok(
      engineDailyGlobals.has(canonicalName),
      `Canonical global "${canonicalName}" from fetch_daily.py is not referenced in src/engines/*.js`
    );
  }

  // 6. Verify every DAILY_*_GAME reference in src/footy-ui/js/share.js is canonical
  const shareSource = fs.readFileSync(SHARE_JS_PATH, 'utf8');
  const shareGlobals = new Set(shareSource.match(DAILY_GLOBAL_SCAN_RE) || []);
  assert.ok(
    shareGlobals.has('DAILY_ANYONEBUT_GAME') && shareGlobals.has('DAILY_LINEMUP_GAME'),
    'src/footy-ui/js/share.js must reference DAILY_ANYONEBUT_GAME and DAILY_LINEMUP_GAME'
  );
  for (const globalName of shareGlobals) {
    assert.ok(
      canonicalDailyGlobals.has(globalName),
      `src/footy-ui/js/share.js references non-canonical global "${globalName}"`
    );
  }

  console.log(
    `✓ 1. ESLint (${eslintResult.source}), fetch_daily.py GAME_DATA_VAR, src/engines/*.js, and share.js DAILY_*_GAME parity verified (${canonicalDailyGlobals.size} canonical globals)`
  );

  // 7. Verify FootyUI.buildShareText resolves DAILY_ANYONEBUT_GAME fallback when opts.targetName is omitted
  for (const lang of ['en', 'es']) {
    const anyoneButSandbox = createFootyUiSandbox({
      lang,
      url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/anyone_but.html`,
      extraGlobals: {
        DAILY_ANYONEBUT_GAME: { excluded_player: 'Lionel Messi' },
        PUZZLE_NUMBER: 42,
      },
    });
    const fallbackShare = anyoneButSandbox.FootyUI.buildShareText({
      gameId: 'anyone_but',
      score: 9,
      maxScore: 9,
      won: true,
      lives: 3,
      puzzleNumber: 42,
    });
    assert.ok(
      fallbackShare.includes('🚫 Lionel Messi'),
      `[${lang}] anyone_but share text must resolve DAILY_ANYONEBUT_GAME.excluded_player when opts.targetName is omitted:\n${fallbackShare}`
    );

    const explicitTargetShare = anyoneButSandbox.FootyUI.buildShareText({
      gameId: 'anyone_but',
      targetName: 'Cristiano Ronaldo',
      score: 9,
      maxScore: 9,
      won: true,
      lives: 3,
      puzzleNumber: 42,
    });
    assert.ok(
      explicitTargetShare.includes('🚫 Cristiano Ronaldo'),
      `[${lang}] anyone_but share text must still prefer opts.targetName when provided:\n${explicitTargetShare}`
    );
  }
  console.log('✓ 2. FootyUI.buildShareText resolves DAILY_ANYONEBUT_GAME fallback (EN & ES)');

  // 8. Verify FootyUI.buildShareText resolves DAILY_LINEMUP_GAME fallback when opts.targetName is omitted
  for (const lang of ['en', 'es']) {
    const linemUpSandbox = createFootyUiSandbox({
      lang,
      url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/linem_up.html`,
      extraGlobals: {
        DAILY_LINEMUP_GAME: { clash_name: 'Liverpool vs AC Milan', season: '2004-05' },
        PUZZLE_NUMBER: 42,
      },
    });
    const fallbackShare = linemUpSandbox.FootyUI.buildShareText({
      gameId: 'linem_up',
      score: 11,
      maxScore: 11,
      won: true,
      lives: 3,
      puzzleNumber: 42,
    });
    assert.ok(
      fallbackShare.includes('🏆 Liverpool vs AC Milan (2004-05)'),
      `[${lang}] linem_up share text must resolve DAILY_LINEMUP_GAME.clash_name and season when opts.targetName is omitted:\n${fallbackShare}`
    );

    const explicitTargetShare = linemUpSandbox.FootyUI.buildShareText({
      gameId: 'linem_up',
      targetName: 'Barcelona vs Man Utd (2010-11)',
      score: 11,
      maxScore: 11,
      won: true,
      lives: 3,
      puzzleNumber: 42,
    });
    assert.ok(
      explicitTargetShare.includes('🏆 Barcelona vs Man Utd (2010-11)'),
      `[${lang}] linem_up share text must still prefer opts.targetName when provided:\n${explicitTargetShare}`
    );
  }
  console.log('✓ 3. FootyUI.buildShareText resolves DAILY_LINEMUP_GAME fallback (EN & ES)');

  console.log('ALL DAILY GAME GLOBALS PARITY TESTS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
