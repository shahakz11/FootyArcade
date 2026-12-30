const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Autocomplete Performance, Idle Indexing, Deduplication & Badges ===');

const rootDir = path.join(__dirname, '..');

// Load exported deduplicated players from games/catalog/players/*.json shards
const playersDir = path.join(rootDir, 'games', 'catalog', 'players');
const playerMap = new Map();
for (const fname of fs.readdirSync(playersDir)) {
  if (!fname.endsWith('.json') || fname.startsWith('_')) continue;
  const rows = JSON.parse(fs.readFileSync(path.join(playersDir, fname), 'utf8'));
  for (const row of rows) {
    const name = row[0] || '';
    const nat = row[1] || '';
    const key = `${name}\0${nat}`;
    if (!playerMap.has(key)) {
      const obj = {
        Name: name,
        Nationality: nat,
        Position: row[2] || '',
        MarketValue: row[3] || 0,
      };
      if (Array.isArray(row[4]) && row[4].length) obj.Aliases = row[4];
      playerMap.set(key, obj);
    }
  }
}
const ALL_PLAYERS = Array.from(playerMap.values()).sort((a, b) => {
  if (b.MarketValue !== a.MarketValue) return b.MarketValue - a.MarketValue;
  return a.Name < b.Name ? -1 : a.Name > b.Name ? 1 : 0;
});
assert(Array.isArray(ALL_PLAYERS) && ALL_PLAYERS.length > 50000, 'ALL_PLAYERS must be populated');
console.log(`Loaded ${ALL_PLAYERS.length} deduplicated players from games/catalog/players/*.json`);

// Mock DOM supporting createDocumentFragment and createTextNode
function createEl(id, tag = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  const el = {
    id,
    tagName: tag.toUpperCase(),
    children,
    parentNode: null,
    style: {},
    value: '',
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(s) {
      classes.clear();
      (s || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      if (children.length) return children.map((c) => c.textContent).join('');
      return text;
    },
    set textContent(v) {
      text = String(v);
      children.length = 0;
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(v) {
      if (v === '') {
        children.length = 0;
        text = '';
      }
    },
    appendChild: (c) => {
      if (c.isFragment) {
        c.children.forEach((ch) => {
          ch.parentNode = el;
          children.push(ch);
        });
        c.children.length = 0;
      } else {
        c.parentNode = el;
        children.push(c);
      }
      return c;
    },
    insertBefore: (c) => {
      children.unshift(c);
      return c;
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
    querySelector: () => createEl('sub'),
    querySelectorAll: () => [],
    addEventListener: (e, h) => {
      (listeners[e] = listeners[e] || []).push(h);
    },
    removeEventListener: () => {},
    _dispatch: (e, ev = {}) => (listeners[e] || []).forEach((h) => h(ev)),
    focus: () => {},
    scrollIntoView: () => {},
    contains: () => false,
  };
  return el;
}

const byId = new Map();
const input = createEl('guess-input', 'input');
const list = createEl('autocomplete-list', 'div');
list.classList.add('hidden');
byId.set('guess-input', input);
byId.set('autocomplete-list', list);

global.window = {
  location: {
    hostname: 'localhost',
    pathname: '/games/linem_up.html',
    search: '',
    href: 'http://localhost/games/linem_up.html',
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
};

global.document = {
  readyState: 'complete',
  body: createEl('body', 'body'),
  getElementById: (id) => byId.get(id) || null,
  createElement: (t) => createEl('', t),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  createDocumentFragment: () => ({
    isFragment: true,
    children: [],
    appendChild(c) {
      this.children.push(c);
      return c;
    },
  }),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
};

eval(fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.js'), 'utf8'));
const FootyUI = global.window.FootyUI;

async function runTests() {
  const dropdown = new FootyUI.FootyDropdown({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    data: ALL_PLAYERS,
    labelFn: (p) => p.Name,
    badgeFn: (p) =>
      p.Nationality && p.Position
        ? `${p.Nationality} · ${p.Position}`
        : p.Nationality || p.Position || '',
    onSelect: () => {},
  });

  // Single-shot wall-clock budget: 50 ms catches PoolIndex bypasses / O(N) regressions
  // (100-300+ ms on 100k+ players) without flaking under parallel 4-worker CI contention.
  const KEYSTROKE_BUDGET_MS = 50;

  // 1. Cold first-keystroke latency
  const tCold0 = performance.now();
  const coldMatch = dropdown.getTopMatch('caicedo');
  const coldMs = performance.now() - tCold0;
  console.log(
    `Cold first-keystroke ('caicedo'): ${coldMs.toFixed(2)} ms -> ${coldMatch && coldMatch.Name}`
  );
  assert(coldMatch && coldMatch.Name === 'Moisés Caicedo', 'Cold query must return Moisés Caicedo');
  assert(
    coldMs < KEYSTROKE_BUDGET_MS,
    `Cold first-keystroke must stay under ${KEYSTROKE_BUDGET_MS} ms (got ${coldMs.toFixed(2)} ms)`
  );

  const listbox = list.children.find((c) => c.getAttribute('role') === 'listbox');
  assert(listbox, 'Inner listbox container must be created inside #autocomplete-list');

  // 2. Typing a 1-character query on large catalog does not open dropdown or render rows
  input.value = 'a';
  input._dispatch('input');
  await new Promise((r) => setTimeout(r, 120));
  assert.strictEqual(
    list.classList.contains('hidden'),
    true,
    '1-char query on large catalog must keep dropdown hidden'
  );
  assert.strictEqual(listbox.children.length, 0, '1-char query must render 0 rows');
  console.log('✓ 1-character query on large catalog renders 0 rows and keeps list closed');

  // Wait for idle indexing to finish
  await new Promise((r) => setTimeout(r, 1400));

  // 3. Warm query latency (< 16 ms) and single-row deduplication for key players
  const targetPlayers = [
    { query: 'Moises Caicedo', expectedName: 'Moisés Caicedo' },
    { query: 'Andrea Pirlo', expectedName: 'Andrea Pirlo' },
    { query: "N'Golo Kante", expectedName: "N'Golo Kanté" },
    { query: 'Aurelien Tchouameni', expectedName: 'Aurélien Tchouaméni' },
    { query: 'Didier Drogba', expectedName: 'Didier Drogba' },
    {
      query: 'Edin Dzeko',
      expectedName: 'Edin Dzeko',
      expectedBadge: 'Bosnia and Herzegovina · Attack',
    },
  ];

  for (const tc of targetPlayers) {
    const t0 = performance.now();
    const top = dropdown.getTopMatch(tc.query);
    const dt = performance.now() - t0;
    assert(
      top && top.Name === tc.expectedName,
      `Expected top match ${tc.expectedName} for "${tc.query}", got ${top && top.Name}`
    );
    assert(
      dt < KEYSTROKE_BUDGET_MS,
      `Warm query "${tc.query}" exceeded ${KEYSTROKE_BUDGET_MS} ms (${dt.toFixed(2)} ms)`
    );

    // Also test debounced input rendering & row count
    input.value = tc.query;
    input._dispatch('input');
    await new Promise((r) => setTimeout(r, 110));

    assert.strictEqual(
      list.classList.contains('hidden'),
      false,
      `Dropdown must open for "${tc.query}"`
    );
    const matchingRows = listbox.children.filter((row) => {
      const labelSpan = row.children[0];
      return FootyUI.normalizeStr(labelSpan.textContent) === FootyUI.normalizeStr(tc.expectedName);
    });
    assert.strictEqual(
      matchingRows.length,
      1,
      `Expected exactly 1 row for "${tc.query}", got ${matchingRows.length}`
    );

    // Verify match highlighting (<mark class="fa-match-highlight">)
    const labelSpan = matchingRows[0].children[0];
    const hasHighlight = labelSpan.children.some(
      (c) => c.tagName === 'MARK' && c.className.includes('fa-match-highlight')
    );
    assert.strictEqual(
      hasHighlight,
      true,
      `Row label for "${tc.query}" must highlight matched query text`
    );

    if (tc.expectedBadge) {
      const badgeEl = matchingRows[0].children.find(
        (c) => c.className && c.className.includes('fa-row-badge')
      );
      assert(badgeEl, `Expected visible badge for "${tc.query}"`);
      assert.strictEqual(
        badgeEl.textContent,
        tc.expectedBadge,
        `Expected badge "${tc.expectedBadge}", got "${badgeEl.textContent}"`
      );
    }

    console.log(
      `✓ Warm query "${tc.query}": ${dt.toFixed(2)} ms, 1 row, highlighted${tc.expectedBadge ? `, badge="${tc.expectedBadge}"` : ''}`
    );
  }

  // 4. Warm 2-character prefix queries stay under 16 ms and cap at 25 rows
  for (const q2 of ['me', 'ro', 'ca', 'dz']) {
    const t0 = performance.now();
    const top = dropdown.getTopMatch(q2);
    const dt = performance.now() - t0;
    assert(top, `Expected match for "${q2}"`);
    assert(
      dt < KEYSTROKE_BUDGET_MS,
      `2-char warm query "${q2}" exceeded ${KEYSTROKE_BUDGET_MS} ms (${dt.toFixed(2)} ms)`
    );

    input.value = q2;
    input._dispatch('input');
    await new Promise((r) => setTimeout(r, 110));
    assert(
      listbox.children.length > 0 && listbox.children.length <= 25,
      `Expected 1..25 rows for "${q2}", got ${listbox.children.length}`
    );
    console.log(
      `✓ 2-char warm query "${q2}": ${dt.toFixed(2)} ms, ${listbox.children.length} rows`
    );
  }

  // 5. Runtime safeguard: dynamic duplicate with variant nationality is deduplicated, while distinct homonyms stay separate
  const dynamicInput = createEl('dyn-input', 'input');
  const dynamicList = createEl('dyn-list', 'div');
  dynamicList.classList.add('hidden');
  byId.set('dyn-input', dynamicInput);
  byId.set('dyn-list', dynamicList);

  new FootyUI.FootyDropdown({
    inputId: 'dyn-input',
    listId: 'dyn-list',
    data: [
      {
        Name: 'Didier Drogba',
        Nationality: "Cote d'Ivoire",
        Position: 'Attack',
        MarketValue: 100000000,
      },
      {
        Name: 'Didier Drogba',
        Nationality: 'Ivory Coast',
        Position: 'Player',
        MarketValue: 50000000,
      },
      { Name: 'Danilo', Nationality: 'Brazil', Position: 'Defender', MarketValue: 25000000 },
      { Name: 'Danilo', Nationality: 'Portugal', Position: 'Midfield', MarketValue: 20000000 },
    ],
    labelFn: (p) => p.Name,
    badgeFn: (p) => `${p.Nationality} · ${p.Position}`,
    onSelect: () => {},
  });

  const dynamicListbox = dynamicList.children.find((c) => c.getAttribute('role') === 'listbox');
  assert(dynamicListbox, 'Dynamic dropdown must create inner listbox');

  dynamicInput.value = 'drogba';
  dynamicInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  assert.strictEqual(
    dynamicListbox.children.length,
    1,
    "Runtime safeguard must dedupe Cote d'Ivoire vs Ivory Coast"
  );

  dynamicInput.value = 'danilo';
  dynamicInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  assert.strictEqual(
    dynamicListbox.children.length,
    2,
    'Distinct homonyms with different nationalities must remain separate rows'
  );
  console.log(
    '✓ Runtime canonical nationality deduplication and distinct homonym preservation verified'
  );

  // 6. Sharded catalogType: 'players' regression suite (per-source PoolIndex + zero-copy dual-pool search)
  const catalogRoot = path.join(rootDir, 'games', 'catalog');
  const maCombinedMap = new Map();
  for (const fname of fs.readdirSync(playersDir)) {
    if (!fname.endsWith('.json') || fname.startsWith('_') || !fname.startsWith('ma')) continue;
    const rows = JSON.parse(fs.readFileSync(path.join(playersDir, fname), 'utf8'));
    for (const row of rows) {
      const key = `${row[0]}\0${row[1]}`;
      if (!maCombinedMap.has(key)) maCombinedMap.set(key, row);
    }
  }
  const largeMaShardRows = Array.from(maCombinedMap.values()).sort(
    (a, b) => (b[3] || 0) - (a[3] || 0)
  );
  assert(
    largeMaShardRows.length > 5000,
    `Expected >5000 combined 'ma' player rows, got ${largeMaShardRows.length}`
  );

  let serveLargeMaShard = false;
  global.fetch = async (url) => {
    const cleanUrl = url.split('?')[0];
    const rel = cleanUrl.replace(/^.*\/catalog\//, '');
    if (serveLargeMaShard && rel === 'players/_manifest.json') {
      return { ok: true, status: 200, json: async () => ({ split2: [], split3: [] }) };
    }
    if (serveLargeMaShard && rel === 'players/ma.json') {
      return { ok: true, status: 200, json: async () => largeMaShardRows };
    }
    const fullPath = path.join(catalogRoot, rel);
    if (!fs.existsSync(fullPath)) return { ok: false, status: 404, json: async () => [] };
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(fs.readFileSync(fullPath, 'utf8')),
    };
  };

  const shardInput = createEl('shard-input', 'input');
  const shardList = createEl('shard-list', 'div');
  shardList.classList.add('hidden');
  byId.set('shard-input', shardInput);
  byId.set('shard-list', shardList);

  const localPuzzleAnswers = [
    {
      player_id: 3924,
      Name: 'Didier Drogba',
      Nationality: "Cote d'Ivoire",
      Position: 'Attack',
      MarketValue: 100000000,
    },
    {
      Name: 'Custom Local Striker',
      Nationality: 'Brazil',
      Position: 'Attack',
      MarketValue: 90000000,
    },
  ];

  // 6a. Cold & warm latency on large unsplit 'ma' shard (>5,000 items) — fails if PoolIndex is bypassed
  serveLargeMaShard = true;
  FootyUI.FootyCatalog.clearCache();
  await FootyUI.FootyCatalog.loadQueryResult('players', 'ma');

  const shardedDropdown = new FootyUI.FootyDropdown({
    catalogType: 'players',
    inputId: 'shard-input',
    listId: 'shard-list',
    data: localPuzzleAnswers,
    labelFn: (p) => p.Name,
    badgeFn: (p) =>
      p.Nationality && p.Position
        ? `${p.Nationality} · ${p.Position}`
        : p.Nationality || p.Position || '',
    onSelect: () => {},
  });

  const tShardCold0 = performance.now();
  const shardColdMatch = shardedDropdown.getTopMatch('ma');
  const shardColdMs = performance.now() - tShardCold0;
  assert(shardColdMatch, 'Cold sharded query "ma" must return a top match');
  assert(
    shardColdMs < KEYSTROKE_BUDGET_MS,
    `Cold sharded query on large ma shard must stay under ${KEYSTROKE_BUDGET_MS} ms (got ${shardColdMs.toFixed(2)} ms)`
  );

  // Wait for background idle indexing of the large shard to finish
  await new Promise((r) => setTimeout(r, 500));

  // Verify warm sharded query stays within budget (measured before monkey-patching Array.prototype
  // so V8 prototype deoptimization does not inflate wall-clock latency under parallel CI load).
  const tShardWarm0 = performance.now();
  const shardWarmMatch = shardedDropdown.getTopMatch('mar');
  const shardWarmMs = performance.now() - tShardWarm0;
  assert(shardWarmMatch, 'Warm sharded query "mar" must return a top match');
  assert(
    shardWarmMs < KEYSTROKE_BUDGET_MS,
    `Warm sharded query "mar" must stay under ${KEYSTROKE_BUDGET_MS} ms (got ${shardWarmMs.toFixed(2)} ms)`
  );

  // Separately verify warm sharded query performs zero local.concat(remote) allocations.
  const origConcat = Array.prototype.concat;
  let concatCalls = 0;
  Array.prototype.concat = function (...args) {
    concatCalls++;
    return origConcat.apply(this, args);
  };
  try {
    shardedDropdown.getTopMatch('mar');
  } finally {
    Array.prototype.concat = origConcat;
  }
  assert.strictEqual(
    concatCalls,
    0,
    `Warm sharded query must perform 0 Array.prototype.concat calls (got ${concatCalls})`
  );
  console.log(
    `✓ Sharded large 'ma' (${largeMaShardRows.length} items): cold=${shardColdMs.toFixed(2)}ms, warm=${shardWarmMs.toFixed(2)}ms, 0 concat allocations`
  );

  // 6b. Exact ranking equivalence between dual-pool sharded search and direct single-array search
  const cachedMaShard = FootyUI.FootyCatalog.getCachedForQuery('players', 'ma');
  const directEqInput = createEl('direct-eq-input', 'input');
  const directEqList = createEl('direct-eq-list', 'div');
  directEqList.classList.add('hidden');
  byId.set('direct-eq-input', directEqInput);
  byId.set('direct-eq-list', directEqList);

  const directEqDropdown = new FootyUI.FootyDropdown({
    inputId: 'direct-eq-input',
    listId: 'direct-eq-list',
    data: localPuzzleAnswers.concat(cachedMaShard),
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  await new Promise((r) => setTimeout(r, 350));

  for (const eqQuery of ['mar', 'marc', 'maradona', 'martinez', 'mane']) {
    const shardedTop = shardedDropdown.getTopMatch(eqQuery);
    const directTop = directEqDropdown.getTopMatch(eqQuery);
    assert.strictEqual(
      shardedTop && shardedTop.Name,
      directTop && directTop.Name,
      `Ranking mismatch for "${eqQuery}": sharded=${shardedTop && shardedTop.Name}, direct=${directTop && directTop.Name}`
    );
  }
  console.log('✓ Sharded dual-pool search matches direct single-array ranking exactly');

  // 6c. Real adaptive shards: alias matching, resolveMatch, and cross-pool deduplication
  serveLargeMaShard = false;
  FootyUI.FootyCatalog.clearCache();

  const mbappeResolved = await shardedDropdown.resolveMatch('mbappe');
  assert(
    mbappeResolved && mbappeResolved.Name === 'Kylian Mbappé',
    `Expected Kylian Mbappé from sharded resolveMatch, got ${mbappeResolved && mbappeResolved.Name}`
  );

  const peleResolved = await shardedDropdown.resolveMatch('Pele');
  assert(
    peleResolved && /Pelé/.test(peleResolved.Name),
    `Expected Pelé from sharded resolveMatch, got ${peleResolved && peleResolved.Name}`
  );

  // Cross-pool deduplication: Didier Drogba in localPuzzleAnswers (Cote d'Ivoire) + remote dr.json shard (Ivory Coast)
  await FootyUI.FootyCatalog.loadQueryResult('players', 'drogba');
  shardInput.value = 'drogba';
  shardInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 80));
  const shardListbox = shardList.children.find((c) => c.getAttribute('role') === 'listbox');
  const drogbaRows = shardListbox.children.filter(
    (row) => FootyUI.normalizeStr(row.children[0].textContent) === 'didier drogba'
  );
  assert.strictEqual(
    drogbaRows.length,
    1,
    `Expected 1 deduplicated row for Didier Drogba across local+remote pools, got ${drogbaRows.length}`
  );
  console.log(
    '✓ Sharded alias matching, resolveMatch, and cross-pool canonical nationality deduplication verified'
  );

  // 7. Tier-4 fuzzy fallback gating: bypass on exact matches & >=5 strict matches, preserve on typos & sparse collisions
  const fuzzyGateInput = createEl('fuzzy-gate-input', 'input');
  const fuzzyGateList = createEl('fuzzy-gate-list', 'div');
  fuzzyGateList.classList.add('hidden');
  byId.set('fuzzy-gate-input', fuzzyGateInput);
  byId.set('fuzzy-gate-list', fuzzyGateList);

  const fuzzyGateDropdown = new FootyUI.FootyDropdown({
    inputId: 'fuzzy-gate-input',
    listId: 'fuzzy-gate-list',
    data: [
      {
        Name: 'Lionel Messi',
        Nationality: 'Argentina',
        Position: 'Attack',
        MarketValue: 180000000,
      },
      {
        Name: 'Marco Meszi',
        Nationality: 'Italy',
        Position: 'Midfield',
        MarketValue: 1000000,
      },
      {
        Name: 'Cristiano Ronaldo',
        Nationality: 'Portugal',
        Position: 'Attack',
        MarketValue: 120000000,
      },
      {
        Name: 'Jude Bellingham',
        Nationality: 'England',
        Position: 'Midfield',
        MarketValue: 180000000,
      },
      {
        Name: 'Erling Haaland',
        Nationality: 'Norway',
        Position: 'Attack',
        MarketValue: 180000000,
      },
    ],
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });

  // 7a. Exact-match 4+ char query must NOT return tier-4 fuzzy neighbor ("Marco Meszi")
  fuzzyGateInput.value = 'messi';
  fuzzyGateInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  const exactGateNames = fuzzyGateDropdown.getCurrentItems().map((p) => p.Name);
  assert.deepStrictEqual(
    exactGateNames,
    ['Lionel Messi'],
    `Exact query "messi" must bypass tier-4 fuzzy fallback (got ${JSON.stringify(exactGateNames)})`
  );

  // Real-catalog warm exact-match 4+ char queries must return zero tier-4 fuzzy rows and stay within budget
  const exactCatalogCases = [
    { query: 'messi', expectedName: 'Lionel Messi' },
    { query: 'mertens', expectedName: 'Dries Mertens' },
    { query: 'franz', expectedName: 'Franz Beckenbauer' },
    { query: 'kostic', expectedName: 'Filip Kostić' },
  ];
  for (const tc of exactCatalogCases) {
    const t0 = performance.now();
    const top = dropdown.getTopMatch(tc.query);
    const dt = performance.now() - t0;
    assert(
      top && top.Name === tc.expectedName,
      `Expected top match ${tc.expectedName} for "${tc.query}", got ${top && top.Name}`
    );
    assert(
      dt < KEYSTROKE_BUDGET_MS,
      `Exact 4+ char query "${tc.query}" exceeded ${KEYSTROKE_BUDGET_MS} ms (${dt.toFixed(2)} ms)`
    );

    input.value = tc.query;
    input._dispatch('input');
    await new Promise((r) => setTimeout(r, 110));
    const normQ = FootyUI.normalizeStr(tc.query);
    const rendered = dropdown.getCurrentItems();
    assert(rendered.length > 0, `Expected visible rows for "${tc.query}"`);
    for (const item of rendered) {
      const matchesStrict =
        FootyUI.normalizeStr(item.Name).includes(normQ) ||
        (Array.isArray(item.Aliases) &&
          item.Aliases.some((a) => FootyUI.normalizeStr(a).includes(normQ)));
      assert(
        matchesStrict,
        `Exact query "${tc.query}" returned non-strict tier-4 fuzzy row "${item.Name}"`
      );
    }
    console.log(
      `✓ Exact 4+ char query "${tc.query}": ${dt.toFixed(2)} ms, ${rendered.length} strict rows (0 fuzzy)`
    );
  }

  // 7b. Typo queries with zero exact matches still return expected tier-4 fuzzy matches
  const typoCases = [
    { query: 'mesi', expectedName: 'Lionel Messi' },
    { query: 'ronalod', expectedName: 'Cristiano Ronaldo' },
    { query: 'belinghm', expectedName: 'Jude Bellingham' },
    { query: 'haalnad', expectedName: 'Erling Haaland' },
  ];
  for (const tc of typoCases) {
    const top = fuzzyGateDropdown.getTopMatch(tc.query);
    assert.strictEqual(
      top && top.Name,
      tc.expectedName,
      `Typo query "${tc.query}" must still return "${tc.expectedName}" via tier-4 fuzzy fallback`
    );
  }

  // 7c. Sparse non-exact collisions (tier1.length === 0 && strictCount < 5) still surface tier-4 fuzzy matches
  const sparseInput = createEl('sparse-fuzzy-input', 'input');
  const sparseList = createEl('sparse-fuzzy-list', 'div');
  sparseList.classList.add('hidden');
  byId.set('sparse-fuzzy-input', sparseInput);
  byId.set('sparse-fuzzy-list', sparseList);

  const sparseDropdown = new FootyUI.FootyDropdown({
    inputId: 'sparse-fuzzy-input',
    listId: 'sparse-fuzzy-list',
    data: [
      { Name: 'Mesziano', Nationality: 'Italy', Position: 'Midfield', MarketValue: 5000000 },
      { Name: 'Meszico', Nationality: 'Spain', Position: 'Defender', MarketValue: 4000000 },
      { Name: 'Meszini', Nationality: 'Brazil', Position: 'Attack', MarketValue: 3000000 },
      {
        Name: 'Lionel Messi',
        Nationality: 'Argentina',
        Position: 'Attack',
        MarketValue: 180000000,
      },
    ],
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });

  sparseInput.value = 'meszi';
  sparseInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  const sparseNames = sparseDropdown.getCurrentItems().map((p) => p.Name);
  assert.deepStrictEqual(
    sparseNames,
    ['Mesziano', 'Meszico', 'Meszini', 'Lionel Messi'],
    `Sparse non-exact collision (3 strict < 5) must surface fuzzy match below strict matches (got ${JSON.stringify(sparseNames)})`
  );

  // Dense non-exact collisions (strictCount >= 5) must skip tier-4 fuzzy fallback
  const denseInput = createEl('dense-fuzzy-input', 'input');
  const denseList = createEl('dense-fuzzy-list', 'div');
  denseList.classList.add('hidden');
  byId.set('dense-fuzzy-input', denseInput);
  byId.set('dense-fuzzy-list', denseList);

  const denseDropdown = new FootyUI.FootyDropdown({
    inputId: 'dense-fuzzy-input',
    listId: 'dense-fuzzy-list',
    data: [
      { Name: 'Mesziano', Nationality: 'Italy', Position: 'Midfield', MarketValue: 5000000 },
      { Name: 'Meszico', Nationality: 'Spain', Position: 'Defender', MarketValue: 4000000 },
      { Name: 'Meszini', Nationality: 'Brazil', Position: 'Attack', MarketValue: 3000000 },
      { Name: 'Meszito', Nationality: 'France', Position: 'Midfield', MarketValue: 2000000 },
      { Name: 'Mesziva', Nationality: 'Germany', Position: 'Defender', MarketValue: 1000000 },
      {
        Name: 'Lionel Messi',
        Nationality: 'Argentina',
        Position: 'Attack',
        MarketValue: 180000000,
      },
    ],
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });

  denseInput.value = 'meszi';
  denseInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  const denseNames = denseDropdown.getCurrentItems().map((p) => p.Name);
  assert.strictEqual(
    denseNames.length,
    5,
    `Dense non-exact collision (5 strict >= 5) must skip tier-4 fuzzy fallback (got ${JSON.stringify(denseNames)})`
  );
  assert(
    !denseNames.includes('Lionel Messi'),
    'Dense non-exact collision (5 strict >= 5) must not include tier-4 fuzzy match'
  );
  console.log(
    '✓ Tier-4 fuzzy fallback gating verified (exact bypass, typo tolerance, sparse vs dense collisions)'
  );

  console.log('\n✅ All autocomplete perf, idle index, dedupe, and badge tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
