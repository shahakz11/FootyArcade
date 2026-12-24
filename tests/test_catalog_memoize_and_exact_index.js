const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Catalog Memoization, Exact-Match Maps & PoolIndex Reuse ===');

const ROOT = path.join(__dirname, '..');
const CATALOG_ROOT = path.join(ROOT, 'games', 'catalog');

function createMockEl(id, tag = 'div') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    id,
    tagName: tag.toUpperCase(),
    style: {},
    value: '',
    placeholder: '',
    children: [],
    textContent: '',
    _innerHTML: '',
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(v) {
      this._innerHTML = v;
      if (v === '') this.children = [];
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, f) =>
        f === undefined
          ? classes.has(c)
            ? classes.delete(c)
            : classes.add(c)
          : f
            ? classes.add(c)
            : classes.delete(c),
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => {
      delete attrs[k];
    },
    addEventListener: (ev, fn) => {
      (listeners[ev] = listeners[ev] || []).push(fn);
    },
    dispatchEvent: (ev) => {
      (listeners[ev.type] || []).forEach((fn) => fn(ev));
    },
    appendChild: (child) => {
      el.children.push(child);
      child.parentNode = el;
      if (child.id) elements[child.id] = child;
      return child;
    },
    focus: () => {},
    scrollIntoView: () => {},
    contains: () => false,
    querySelector: () => createMockEl('sub'),
    querySelectorAll: () => [],
  };
  return el;
}

const elements = {};
global.document = {
  readyState: 'complete',
  documentElement: { lang: 'en' },
  scripts: [{ getAttribute: () => '../games/footy-ui.js?v=35' }],
  body: createMockEl('body', 'body'),
  getElementById: (id) => elements[id] || (elements[id] = createMockEl(id)),
  createElement: (tag) => createMockEl(`dyn_${Math.random().toString(36).slice(2)}`, tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
};
global.window = {
  location: {
    href: 'https://playmaker.best/games/top_transfers.html',
    pathname: '/games/top_transfers.html',
    hostname: 'playmaker.best',
    search: '',
  },
  addEventListener: () => {},
};
global.location = global.window.location;
global.localStorage = {
  _d: {},
  getItem(k) {
    return this._d[k] || null;
  },
  setItem(k, v) {
    this._d[k] = String(v);
  },
  removeItem(k) {
    delete this._d[k];
  },
};
global.sessionStorage = global.localStorage;

let offlineMode = false;
let customMockResponses = null;

global.fetch = async (url) => {
  if (offlineMode) {
    throw new Error('Network offline');
  }
  const cleanUrl = url.split('?')[0];
  const rel = cleanUrl.replace(/^.*\/catalog\//, '');
  if (customMockResponses && Object.prototype.hasOwnProperty.call(customMockResponses, rel)) {
    const payload = customMockResponses[rel];
    return { ok: true, status: 200, json: async () => payload };
  }
  const fullPath = path.join(CATALOG_ROOT, rel);
  if (!fs.existsSync(fullPath)) {
    return { ok: false, status: 404, json: async () => [] };
  }
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  return { ok: true, status: 200, json: async () => data };
};

eval(fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8'));
const FootyUI = window.FootyUI;
const { FootyCatalog, FootyDropdown, normalizeStr, isPlayerMatch, isClubMatch } = FootyUI;

function baselineMatchInList(entityType, list, rawName) {
  if (!Array.isArray(list) || !rawName) return null;
  const normTarget = normalizeStr(rawName);
  if (!normTarget) return null;
  const matchFn = entityType === 'clubs' ? isClubMatch : isPlayerMatch;
  return (
    list.find(
      (it) =>
        it &&
        normalizeStr(typeof it === 'object' ? it.Name || it.name || '' : String(it)) === normTarget
    ) ||
    list.find((it) => it && matchFn(it, rawName)) ||
    null
  );
}

async function runTests() {
  // 1. getLoadedItems memoization & invalidation lifecycle
  FootyCatalog.clearCache();
  const empty1 = FootyCatalog.getLoadedItems('players');
  const empty2 = FootyCatalog.getLoadedItems('players');
  assert.strictEqual(empty1, empty2, 'Empty getLoadedItems must return the same cached reference');
  assert.strictEqual(empty1.length, 0);

  await FootyCatalog.loadShard('players', 'fr');
  const afterFr1 = FootyCatalog.getLoadedItems('players');
  const afterFr2 = FootyCatalog.getLoadedItems('players');
  assert.strictEqual(afterFr1, afterFr2, 'getLoadedItems must reuse array reference after shard');
  assert.notStrictEqual(afterFr1, empty1, 'Loading a shard must invalidate memoized array');
  assert(afterFr1.length >= 400, 'fr shard should populate loaded items');

  // Re-loading an already-cached shard must NOT invalidate the memoized array
  await FootyCatalog.loadShard('players', 'fr');
  const afterFrAgain = FootyCatalog.getLoadedItems('players');
  assert.strictEqual(
    afterFrAgain,
    afterFr1,
    'Re-requesting an already-cached shard must preserve memoized array reference'
  );

  // Loading a second shard invalidates and re-memoizes
  await FootyCatalog.loadShard('players', 'ko');
  const afterKo1 = FootyCatalog.getLoadedItems('players');
  const afterKo2 = FootyCatalog.getLoadedItems('players');
  assert.notStrictEqual(afterKo1, afterFr1, 'Loading a new shard must invalidate memoized array');
  assert.strictEqual(afterKo1, afterKo2, 'Consecutive calls after new shard must reuse reference');
  assert(afterKo1.length > afterFr1.length);

  // Loading seed invalidates and re-memoizes
  await FootyCatalog.loadSeed('players');
  const afterSeed1 = FootyCatalog.getLoadedItems('players');
  const afterSeed2 = FootyCatalog.getLoadedItems('players');
  assert.notStrictEqual(afterSeed1, afterKo1, 'Loading seed must invalidate memoized array');
  assert.strictEqual(afterSeed1, afterSeed2, 'Consecutive calls after seed must reuse reference');

  // Clubs memoization is independent of players
  const clubsEmpty = FootyCatalog.getLoadedItems('clubs');
  await FootyCatalog.loadShard('clubs', 'ba');
  const clubsBa1 = FootyCatalog.getLoadedItems('clubs');
  const clubsBa2 = FootyCatalog.getLoadedItems('clubs');
  assert.strictEqual(clubsBa1, clubsBa2, 'Club getLoadedItems must reuse cached reference');
  assert.notStrictEqual(clubsBa1, clubsEmpty, 'Club shard load must invalidate club cache');
  assert.strictEqual(
    FootyCatalog.getLoadedItems('players'),
    afterSeed1,
    'Loading a club shard must not invalidate player loadedItemsCache'
  );

  // clearCache invalidates both entity types
  FootyCatalog.clearCache();
  const afterClear = FootyCatalog.getLoadedItems('players');
  assert.notStrictEqual(afterClear, afterSeed1, 'clearCache must invalidate memoized array');
  assert.strictEqual(afterClear.length, 0);
  console.log('✓ Test 1 passed: getLoadedItems identity reuse and invalidation lifecycle');

  // 2. Exact-match parity on 5 sampled player shards (fr, ko, si, la, vi) + clubs
  FootyCatalog.clearCache();
  for (const shard of ['fr', 'ko', 'si', 'la', 'vi']) {
    await FootyCatalog.loadShard('players', shard);
  }
  const fiveShards = FootyCatalog.getLoadedItems('players');
  assert(
    fiveShards.length >= 2000,
    `Expected >=2000 players across 5 shards, got ${fiveShards.length}`
  );

  const playerQueries = [
    'Frank Lampard',
    'franck ribery',
    'Franck Ribéry',
    'Kobe',
    'Silvio',
    'Lamine Yamal',
    'Vinícius Júnior',
    'Vinicius Junior',
    'Vini Jr',
    'Zzz Nonexistent Player 999',
    'Frank Nonexistent 999',
  ];
  for (const q of playerQueries) {
    const actual = FootyCatalog.findCached('players', q);
    const prefix = FootyCatalog.getShardPrefix(q, null);
    const shardList = FootyCatalog.getCachedForQuery('players', q);
    const expected =
      (shardList && baselineMatchInList('players', shardList, q)) ||
      baselineMatchInList('players', fiveShards, q);
    assert.strictEqual(
      actual ? actual.player_id : null,
      expected ? expected.player_id : null,
      `findCached mismatch for "${q}": expected ${expected?.Name} (${expected?.player_id}), got ${actual?.Name} (${actual?.player_id}) [prefix=${prefix}]`
    );
  }

  // Constant-time miss performance check across 5 loaded player shards
  const MISS_ITERS = 200;
  const tMissStart = performance.now();
  for (let i = 0; i < MISS_ITERS; i++) {
    assert.strictEqual(FootyCatalog.findCached('players', `Zzz Nobody ${i}`), null);
  }
  const avgMissMs = (performance.now() - tMissStart) / MISS_ITERS;
  assert(
    avgMissMs < 0.5,
    `Expected O(1) sub-millisecond findCached miss, got ${avgMissMs.toFixed(4)} ms/call`
  );
  console.log(
    `✓ Test 2 passed: 5-shard exact parity verified (${fiveShards.length} players, avg miss ${avgMissMs.toFixed(4)} ms)`
  );

  // 3. Two-pass precedence & tie-breaking (primary > alias/canonical, earlier wins ties, seed-after-shard)
  FootyCatalog.clearCache();
  customMockResponses = {
    'players/al.json': [
      ['Alpha One', 'Brazil', 'Attack', 1000, 'p1', ['Beta Prime']],
      ['Beta Prime', 'Spain', 'Midfield', 2000, 'p2'],
      ['Homonym Star', 'Argentina', 'Attack', 5000, 'p3'],
      ['Homonym Star', 'Chile', 'Defender', 100, 'p4'],
      ['Alias First', 'France', 'Midfield', 100, 'p5', ['Shared Alias']],
      ['Alias Second', 'Italy', 'Attack', 200, 'p6', ['Shared Alias']],
    ],
    'players/_seed.json': [['Seed Winner', 'Germany', 'Attack', 9000, 'p_seed', ['Shared Alias']]],
    'clubs/ba.json': [
      ['Alpha Club', 100, 'c1', ['FC Gamma']],
      ['Gamma FC', 200, 'c2', []],
      ['FC Gamma', 300, 'c3', []],
      ['Avai-SC', 50, 'c4', []],
      ['Barcelona', 1000, 'c5', ['Barca']],
    ],
  };

  await FootyCatalog.loadShard('players', 'al');
  // Primary name ("Beta Prime") must beat earlier item whose alias is "Beta Prime"
  assert.strictEqual(
    FootyCatalog.findCached('players', 'Beta Prime')?.player_id,
    'p2',
    'Primary normalized name must beat earlier alias match'
  );
  // Earlier homonym wins Pass 1 tie
  assert.strictEqual(
    FootyCatalog.findCached('players', 'Homonym Star')?.player_id,
    'p3',
    'Earlier entry must win Pass 1 homonym tie'
  );
  // Earlier alias wins Pass 2 tie
  assert.strictEqual(
    FootyCatalog.findCached('players', 'Shared Alias')?.player_id,
    'p5',
    'Earlier entry must win Pass 2 alias tie'
  );

  // Loading seed AFTER shard must give seed precedence in getLoadedItems / findCached
  await FootyCatalog.loadSeed('players');
  assert.strictEqual(
    FootyCatalog.findCached('players', 'Shared Alias')?.player_id,
    'p_seed',
    'Seed loaded after shard must take precedence in findCached'
  );

  // Club canonical vs alias precedence & tie-breaking
  await FootyCatalog.loadShard('clubs', 'ba');
  // Primary name "FC Gamma" (c3) beats earlier alias "FC Gamma" (c1) and canonical "Gamma FC" (c2)
  assert.strictEqual(
    FootyCatalog.findCached('clubs', 'FC Gamma')?.club_id,
    'c3',
    'Primary club name must beat earlier alias/canonical match'
  );
  // Query "Gamma" has no primary match; c1 has alias "FC Gamma" (canonical "gamma"), c2 has name "Gamma FC" (canonical "gamma") -> c1 is earlier!
  assert.strictEqual(
    FootyCatalog.findCached('clubs', 'Gamma')?.club_id,
    'c1',
    'Earlier club entry must win Pass 2 canonical tie'
  );
  // Club alias "Barca" -> Barcelona
  assert.strictEqual(
    FootyCatalog.findCached('clubs', 'Barca')?.club_id,
    'c5',
    'Club alias Barca must resolve to Barcelona'
  );
  // Brazilian state suffix preservation
  assert.strictEqual(
    FootyCatalog.findCached('clubs', 'Avai-SC')?.club_id,
    'c4',
    'Brazilian state suffix club must resolve accurately'
  );
  customMockResponses = null;
  console.log('✓ Test 3 passed: Two-pass precedence, tie-breaking, and club canonical semantics');

  // 4. FootyDropdown.resolveMatch indexed lookup (default & custom labelFn) + cfg.data invalidation
  FootyCatalog.clearCache();
  await FootyCatalog.loadShard('players', 'fr');
  await FootyCatalog.loadShard('clubs', 'ba');

  const localPlayers = [
    { Name: 'Local Alias Holder', player_id: 'l1', Aliases: ['Target Local'] },
    { Name: 'Target Local', player_id: 'l2' },
  ];
  const snapshotBefore = localPlayers.slice();

  const ddDefault = new FootyDropdown({
    catalogType: 'players',
    inputId: 'dd-default-in',
    listId: 'dd-default-list',
    data: localPlayers,
    maxResults: 10,
  });

  // Primary beats alias in cfg.data
  const resLocal = await ddDefault.resolveMatch('Target Local', { exactOnly: true });
  assert.strictEqual(resLocal?.player_id, 'l2', 'resolveMatch must prefer primary over alias');

  // Mutating localPlayers length invalidates WeakMap exact index without mutating caller array internally
  localPlayers.push({ Name: 'Appended Player', player_id: 'l3' });
  const resAppended = await ddDefault.resolveMatch('Appended Player', { exactOnly: true });
  assert.strictEqual(
    resAppended?.player_id,
    'l3',
    'Exact index must invalidate when cfg.data length changes'
  );
  assert.strictEqual(localPlayers.length, snapshotBefore.length + 1);

  // Replacing cfg.data via setData invalidates exact index
  ddDefault.setData([{ Name: 'Replaced Only', player_id: 'l4' }]);
  assert.strictEqual(
    (await ddDefault.resolveMatch('Replaced Only', { exactOnly: true }))?.player_id,
    'l4'
  );
  assert.strictEqual(await ddDefault.resolveMatch('Appended Player', { exactOnly: true }), null);

  // Custom labelFn dropdown
  const customData = [
    { Name: 'Internal Name', customTitle: 'Custom Display Label', player_id: 'cust1' },
  ];
  const ddCustom = new FootyDropdown({
    inputId: 'dd-custom-in',
    listId: 'dd-custom-list',
    data: customData,
    labelFn: (it) => it.customTitle,
    maxResults: 10,
  });
  assert.strictEqual(
    (await ddCustom.resolveMatch('Custom Display Label', { exactOnly: true }))?.player_id,
    'cust1',
    'Custom labelFn must match via custom label'
  );
  assert.strictEqual(
    (await ddCustom.resolveMatch('Internal Name', { exactOnly: true }))?.player_id,
    'cust1',
    'Custom labelFn must still fall back to Pass 2 isPlayerMatch'
  );

  // Club dropdown resolveMatch
  const ddClub = new FootyDropdown({
    catalogType: 'clubs',
    inputId: 'dd-club-in',
    listId: 'dd-club-list',
    data: [],
    maxResults: 10,
  });
  const barcaMatch = await ddClub.resolveMatch('Barca', { exactOnly: true });
  assert.strictEqual(
    barcaMatch?.name,
    'Barcelona',
    'Club dropdown resolveMatch must resolve Barca'
  );
  console.log(
    '✓ Test 4 passed: FootyDropdown.resolveMatch indexed lookups & cfg.data invalidation'
  );

  // 5. Offline getTopMatch, runQuery, and resolveMatch reuse poolIndexCache without rebuilding
  FootyCatalog.clearCache();
  for (const shard of ['fr', 'ko', 'si', 'la', 'vi']) {
    await FootyCatalog.loadShard('players', shard);
  }
  const ddOffline = new FootyDropdown({
    catalogType: 'players',
    inputId: 'dd-off-in',
    listId: 'dd-off-list',
    data: [],
    maxResults: 10,
  });

  offlineMode = true;
  const loadedRefBefore = FootyCatalog.getLoadedItems('players');

  // Warm poolIndexCache once via getTopMatch on an uncached prefix ('zz')
  ddOffline.getTopMatch('zzzz');
  // Wait for any idle chunking if applicable, then measure repeated calls
  const tTop0 = performance.now();
  for (let i = 0; i < 20; i++) {
    ddOffline.getTopMatch('zznonexistent');
  }
  const topAvgMs = (performance.now() - tTop0) / 20;
  assert.strictEqual(
    FootyCatalog.getLoadedItems('players'),
    loadedRefBefore,
    'Offline getTopMatch calls must reuse the exact same getLoadedItems array reference'
  );

  // Warm exactListCache once, then measure repeated offline resolveMatch misses
  assert.strictEqual(await ddOffline.resolveMatch('zznonexistent', { exactOnly: true }), null);
  const tRes0 = performance.now();
  for (let i = 0; i < 20; i++) {
    const r = await ddOffline.resolveMatch('zznonexistent', { exactOnly: true });
    assert.strictEqual(r, null);
    assert.strictEqual(ddOffline.hasFetchError(), true);
  }
  const resAvgMs = (performance.now() - tRes0) / 20;
  assert(
    resAvgMs < 1.0,
    `Expected sub-millisecond offline resolveMatch exactOnly miss, got ${resAvgMs.toFixed(4)} ms`
  );
  assert.strictEqual(
    FootyCatalog.getLoadedItems('players'),
    loadedRefBefore,
    'Offline resolveMatch calls must reuse the exact same getLoadedItems array reference'
  );

  // Offline input runQuery fallback
  const offInput = document.getElementById('dd-off-in');
  offInput.value = 'frank';
  offInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 80));
  assert(
    ddOffline.getCurrentItems().some((p) => /Frank Lampard/i.test(p.Name)),
    'Cached shard query works while offline'
  );

  offlineMode = false;
  ddDefault.destroy();
  ddCustom.destroy();
  ddClub.destroy();
  ddOffline.destroy();
  console.log(
    `✓ Test 5 passed: Offline getTopMatch (${topAvgMs.toFixed(3)} ms/call) and resolveMatch (${resAvgMs.toFixed(4)} ms/call) reuse memoized loaded items`
  );

  console.log('\n🎉 ALL CATALOG MEMOIZATION & EXACT-MATCH INDEX TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
