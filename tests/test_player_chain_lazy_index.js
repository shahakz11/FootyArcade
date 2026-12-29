'use strict';

/**
 * Regression tests for two-tier lazy step indexing in src/engines/player_chain.js:
 * - Tier 1 builds `byId` without calling `FootyUI.normalizeStr` on `valid_players`.
 * - Tier 2 lazily builds `byNorm` / `byNormNoId` only when a candidate lacks `player_id`
 *   or misses `byId` on a step containing string entries without IDs.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const ENGINE_CODE = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'player_chain.js'), 'utf8');

function loadFootyUI() {
  const sb = {
    window: {},
    document: {
      readyState: 'loading',
      addEventListener() {},
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: { appendChild() {} },
      body: {},
      scripts: [],
      getElementById() {
        return null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    },
    location: {
      hostname: 'playmaker.best',
      pathname: '/games/player_chain.html',
      search: '',
      href: 'https://playmaker.best/games/player_chain.html',
    },
    localStorage: {
      getItem() {
        return null;
      },
      setItem() {},
      removeItem() {},
    },
    sessionStorage: {
      getItem() {
        return null;
      },
      setItem() {},
      removeItem() {},
    },
    navigator: { userAgent: 'node' },
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
  };
  sb.window = sb;
  vm.runInNewContext(UI_CODE, sb);
  return sb.FootyUI;
}

function loadStepHelpers(footyUI) {
  const startIdx = ENGINE_CODE.indexOf('const stepValidIndexCache = new WeakMap();');
  const endIdx = ENGINE_CODE.indexOf('const puzzleId =', startIdx);
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'Could not locate step index helpers');
  const snippet =
    ENGINE_CODE.slice(startIdx, endIdx) +
    '\n({ getStepValidIndex, ensureStepNormIndex, isPlayerInStep });';
  return vm.runInNewContext(snippet, {
    FootyUI: footyUI,
    WeakMap,
    Map,
    Set,
    Array,
    String,
    Number,
  });
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const realFootyUI = loadFootyUI();

test('ID-backed match does not call FootyUI.normalizeStr on pool entries', () => {
  let normalizeCalls = 0;
  const spyFootyUI = {
    normalizeStr(val) {
      normalizeCalls++;
      return realFootyUI.normalizeStr(val);
    },
    isPlayerMatch: realFootyUI.isPlayerMatch,
  };
  const { getStepValidIndex, isPlayerInStep } = loadStepHelpers(spyFootyUI);

  const step = {
    valid_players: ['Zlatan Ibrahimović', 'Andrea Pirlo', 'Roberto Baggio', 'Kaká'],
    valid_player_ids: ['3455', '5817', '4153', '3366'],
  };

  assert.strictEqual(isPlayerInStep({ Name: 'Zlatan Ibrahimović', player_id: '3455' }, step), true);
  assert.strictEqual(
    normalizeCalls,
    0,
    'ID-backed match must not call FootyUI.normalizeStr on any pool entry'
  );
  const idx = getStepValidIndex(step);
  assert.strictEqual(idx.normBuilt, false, 'Name index should remain unbuilt after ID match');
});

test('ID-backed miss on all-ID pool does not trigger pool string normalization', () => {
  let normalizeCalls = 0;
  const spyFootyUI = {
    normalizeStr(val) {
      normalizeCalls++;
      return realFootyUI.normalizeStr(val);
    },
    isPlayerMatch: realFootyUI.isPlayerMatch,
  };
  const { getStepValidIndex, isPlayerInStep } = loadStepHelpers(spyFootyUI);

  const step = {
    valid_players: ['Zlatan Ibrahimović', 'Andrea Pirlo'],
    valid_player_ids: ['3455', '5817'],
  };

  assert.strictEqual(isPlayerInStep({ Name: 'Lionel Messi', player_id: '28003' }, step), false);
  assert.strictEqual(
    normalizeCalls,
    0,
    'ID-backed miss when all step strings have IDs must not normalize pool entries'
  );
  assert.strictEqual(getStepValidIndex(step).normBuilt, false);
});

test('Name-only candidates and aliases still match accurately via lazy name index', () => {
  let normalizeCalls = 0;
  const spyFootyUI = {
    normalizeStr(val) {
      normalizeCalls++;
      return realFootyUI.normalizeStr(val);
    },
    isPlayerMatch: realFootyUI.isPlayerMatch,
  };
  const { getStepValidIndex, isPlayerInStep } = loadStepHelpers(spyFootyUI);

  const step = {
    valid_players: ['Zlatan Ibrahimović', 'Andrea Pirlo', 'Kaká'],
    valid_player_ids: ['3455', '5817', '3366'],
  };

  // First check ID-backed candidate -> 0 normalize calls
  assert.strictEqual(isPlayerInStep({ Name: 'Andrea Pirlo', player_id: '5817' }, step), true);
  assert.strictEqual(normalizeCalls, 0);

  // Now check name-only string candidate (diacritic-insensitive)
  assert.strictEqual(isPlayerInStep('Zlatan Ibrahimovic', step), true);
  assert.strictEqual(getStepValidIndex(step).normBuilt, true);
  assert.ok(normalizeCalls >= 4, 'Lazy normalization should run once for name-only candidate');

  // Alias match on object without player_id
  assert.strictEqual(isPlayerInStep({ Name: 'Ricardo Izecson', Aliases: ['Kaka'] }, step), true);

  // Non-matching name-only candidate
  assert.strictEqual(isPlayerInStep('Cristiano Ronaldo', step), false);
});

test('Mixed ID and non-ID string entries match ID-backed candidate against non-ID entry lazily', () => {
  const { getStepValidIndex, isPlayerInStep } = loadStepHelpers(realFootyUI);

  const step = {
    valid_players: ['Andrea Pirlo', 'Roberto Baggio'],
    valid_player_ids: ['5817', ''],
  };

  // Roberto Baggio has no ID in step, so ID-backed candidate with same name must fall back to byNormNoId
  assert.strictEqual(isPlayerInStep({ Name: 'Roberto Baggio', player_id: '4153' }, step), true);
  assert.strictEqual(getStepValidIndex(step).normBuilt, true);

  // Different player_id with same name as an ID-backed entry (Andrea Pirlo) must NOT match by name
  assert.strictEqual(isPlayerInStep({ Name: 'Andrea Pirlo', player_id: '999999' }, step), false);
});

test('Object entries in valid_players still match via byId and FootyUI.isPlayerMatch', () => {
  const { isPlayerInStep } = loadStepHelpers(realFootyUI);
  const step = {
    valid_players: [{ Name: 'Paolo Maldini', player_id: '5803' }, { Name: 'Franco Baresi' }],
  };

  assert.strictEqual(isPlayerInStep({ Name: 'Paolo Maldini', player_id: '5803' }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Franco Baresi' }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Alessandro Nesta', player_id: '4171' }, step), false);
});

test('Compact delta-encoded step decodes numeric IDs, custom IDs, and homonyms with zero normalizeStr calls', () => {
  let normalizeCalls = 0;
  const spyFootyUI = {
    normalizeStr(val) {
      normalizeCalls++;
      return realFootyUI.normalizeStr(val);
    },
    isPlayerMatch: realFootyUI.isPlayerMatch,
  };
  const { getStepValidIndex, isPlayerInStep } = loadStepHelpers(spyFootyUI);

  // Encoded numeric IDs: 3366, 3455 (+89), 4153 (+698), 5817 (+1664)
  const step = {
    valid_id_deltas: [3366, 89, 698, 1664],
    valid_custom_ids: ['custom:player:diego-maradona'],
    valid_players_count: 5,
    valid_names_pool: { id: 'pc_names_abc123def456', v: 'abc123def456' },
  };

  assert.strictEqual(isPlayerInStep({ Name: 'Kaká', player_id: 3366 }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Zlatan Ibrahimović', player_id: '3455' }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Andrea Pirlo', player_id: '5817' }, step), true);
  assert.strictEqual(
    isPlayerInStep({ Name: 'Diego Maradona', player_id: 'custom:player:diego-maradona' }, step),
    true
  );
  // Homonym with same display name but different player_id must NOT match
  assert.strictEqual(
    isPlayerInStep({ Name: 'Zlatan Ibrahimović', player_id: '999999' }, step),
    false
  );
  assert.strictEqual(normalizeCalls, 0, 'Compact ID-only step must never call normalizeStr');
  const idx = getStepValidIndex(step);
  assert.strictEqual(idx.idToWeightIdx.get('3366'), 0);
  assert.strictEqual(idx.idToWeightIdx.get('5817'), 3);
  assert.strictEqual(idx.idToWeightIdx.get('custom:player:diego-maradona'), 4);
});

test('Compact step with valid_names_no_id matches ID-less fallback entries lazily', () => {
  const { isPlayerInStep } = loadStepHelpers(realFootyUI);
  const step = {
    valid_id_deltas: [100, 50],
    valid_names_no_id: ['Pelé'],
    valid_players_count: 3,
  };

  assert.strictEqual(isPlayerInStep({ Name: 'Player A', player_id: '100' }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Player B', player_id: '150' }, step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Pele', player_id: '77777' }, step), true);
  assert.strictEqual(isPlayerInStep('Pele', step), true);
  assert.strictEqual(isPlayerInStep({ Name: 'Unknown', player_id: '101' }, step), false);
});

test('resolveNamePoolUrl resolves /pt/games/ and /es/games/ to ../../games/pools without data-asset-prefix', () => {
  const playerChainSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'engines', 'player_chain.js'),
    'utf8'
  );
  const fnMatch = playerChainSrc.match(
    /function resolveNamePoolUrl\([\s\S]*?return `\$\{base\}\/\$\{encodeURIComponent\(poolId\)\}\.json\$\{q\}`;\s*\}/
  );
  assert.ok(fnMatch, 'Expected resolveNamePoolUrl in src/engines/player_chain.js');
  const runResolve = (pathname, assetPrefix = '') => {
    const sb = {
      document: {
        body: {
          getAttribute: (k) => (k === 'data-asset-prefix' ? assetPrefix : null),
        },
      },
      window: { location: { pathname } },
      encodeURIComponent,
    };
    vm.createContext(sb);
    vm.runInContext(`${fnMatch[0]}\nthis.resolveNamePoolUrl = resolveNamePoolUrl;`, sb);
    return sb.resolveNamePoolUrl({ id: 'pc_names_test', v: 'abc123' });
  };

  assert.strictEqual(
    runResolve('/pt/games/player_chain.html'),
    '../../games/pools/pc_names_test.json?v=abc123'
  );
  assert.strictEqual(
    runResolve('/es/games/player_chain.html'),
    '../../games/pools/pc_names_test.json?v=abc123'
  );
  assert.strictEqual(
    runResolve('/games/player_chain.html'),
    '../games/pools/pc_names_test.json?v=abc123'
  );
});

console.log(`\nAll ${passed} player_chain lazy index tests passed!`);
