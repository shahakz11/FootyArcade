const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Prefix-Sharded Async Catalog & FootyDropdown ===');

// Minimal DOM mock supporting input events & dropdown rendering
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
  scripts: [{ getAttribute: () => '../games/footy-ui.js?v=13' }],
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

const CATALOG_ROOT = path.join(__dirname, '..', 'games', 'catalog');
let fetchCalls = [];
let offlineMode = false;
let artificialDelayMs = 0;

global.fetch = async (url) => {
  fetchCalls.push(url);
  if (artificialDelayMs > 0) {
    const d = artificialDelayMs;
    await new Promise((r) => setTimeout(r, d));
  }
  if (offlineMode) {
    throw new Error('Network offline');
  }
  const cleanUrl = url.split('?')[0];
  const rel = cleanUrl.replace(/^.*\/catalog\//, '');
  const fullPath = path.join(CATALOG_ROOT, rel);
  if (!fs.existsSync(fullPath)) {
    return { ok: false, status: 404, json: async () => [] };
  }
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  return { ok: true, status: 200, json: async () => data };
};

// Load footy-ui.js
eval(fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8'));
const FootyUI = window.FootyUI;
assert(FootyUI && FootyUI.FootyCatalog, 'FootyUI.FootyCatalog must be exported');

async function runTests() {
  // 1. Zero catalog bytes fetched on dropdown initialization
  fetchCalls = [];
  const pInput = document.getElementById('p-input');
  const pList = document.getElementById('p-list');
  const playerDropdown = new FootyUI.FootyDropdown({
    catalogType: 'players',
    inputId: 'p-input',
    listId: 'p-list',
    data: [
      {
        Name: 'Custom Offline Answer',
        Nationality: 'Brazil',
        Position: 'Attack',
        MarketValue: 50000000,
      },
    ],
    maxResults: 10,
    labelFn: (p) => p.Name,
  });
  assert.strictEqual(fetchCalls.length, 0, 'Zero catalog requests should occur on initial load');
  console.log('✓ Test 1 passed: Zero catalog fetches on initial load');

  // 2. Typing accented/alias and 2-char cold queries uses embedded manifest with zero _manifest.json or _seed.json fetches
  pInput.value = 'Pele';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const peleItems = playerDropdown.getCurrentItems();
  assert(peleItems.length > 0, 'Pele query should return results');
  assert(
    peleItems[0].Name === 'Pelé' || peleItems[0].Name === 'Pelé (All)',
    `Expected Pelé as #1, got ${peleItems[0].Name}`
  );
  assert(
    !fetchCalls.some((u) => u.includes('_manifest.json')),
    'Cold query must use embedded manifest instead of fetching _manifest.json'
  );
  assert(
    !fetchCalls.some((u) => u.includes('_seed.json')),
    'Cold shard query must not eagerly fetch _seed.json'
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/pel.json?v=13')),
    'Should fetch versioned adaptive pel.json shard'
  );
  assert.strictEqual(
    fetchCalls.length,
    1,
    `Cold query "Pele" should make exactly 1 fetch, got ${JSON.stringify(fetchCalls)}`
  );

  fetchCalls = [];
  pInput.value = 'me';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  const meItems = playerDropdown.getCurrentItems();
  assert(
    meItems.length > 0 && meItems.some((p) => /Messi/i.test(p.Name)),
    'Cold 2-char query "me" should return Lionel Messi'
  );
  assert(
    !fetchCalls.some((u) => u.includes('_manifest.json')),
    'Cold 2-char query must not fetch _manifest.json'
  );
  assert(
    !fetchCalls.some((u) => u.includes('_seed.json')),
    'Cold 2-char query must not fetch _seed.json'
  );
  assert.deepStrictEqual(
    fetchCalls,
    ['../games/catalog/players/me.json?v=13'],
    `Cold 2-char query "me" should only fetch me.json?v=13, got ${JSON.stringify(fetchCalls)}`
  );
  console.log(
    `✓ Test 2 passed: Cold queries "Pele" and "me" use embedded manifest (0 _manifest.json, 0 _seed.json) and rank ${peleItems[0].Name} #1`
  );

  // 3. Club alias query ("Barca" -> Barcelona)
  fetchCalls = [];
  const cInput = document.getElementById('c-input');
  const clubDropdown = new FootyUI.FootyDropdown({
    catalogType: 'clubs',
    inputId: 'c-input',
    listId: 'c-list',
    data: [],
    maxResults: 10,
    labelFn: (c) => c.name,
  });
  cInput.value = 'Barca';
  cInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const barcaItems = clubDropdown.getCurrentItems();
  assert(barcaItems.length > 0, 'Barca query should return results');
  assert.strictEqual(
    barcaItems[0].name,
    'Barcelona',
    `Expected Barcelona as #1 for Barca, got ${barcaItems[0].name}`
  );
  assert(
    !fetchCalls.some((u) => u.includes('_seed.json')),
    'Club shard query must not eagerly fetch _seed.json'
  );
  assert(
    fetchCalls.some((u) => u.includes('/clubs/ba.json?v=13')),
    'Should fetch versioned ba.json club shard'
  );
  console.log('✓ Test 3 passed: Club alias "Barca" fetches ba.json?v=13 and ranks Barcelona #1');

  // 4. Stale async response cancellation
  FootyUI.FootyCatalog.clearCache();
  artificialDelayMs = 90;
  pInput.value = 'me';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 175));
  artificialDelayMs = 5;
  pInput.value = 'haaland';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  const latestItems = playerDropdown.getCurrentItems();
  assert(
    latestItems.length > 0 && latestItems[0].Name === 'Erling Haaland',
    `Stale response leaked! Got ${latestItems[0] && latestItems[0].Name}`
  );
  artificialDelayMs = 0;
  console.log('✓ Test 4 passed: Stale async response cancelled properly');

  // 5. Async resolveMatch for typed submit without dropdown click
  const resolved = await playerDropdown.resolveMatch('mbappe');
  assert(
    resolved && resolved.Name === 'Kylian Mbappé',
    `Expected Kylian Mbappé from resolveMatch, got ${resolved && resolved.Name}`
  );
  const resolvedClub = await clubDropdown.resolveMatch('Man Utd', { exactOnly: true });
  assert(
    resolvedClub && resolvedClub.name === 'Manchester United',
    `Expected Manchester United from resolveMatch, got ${resolvedClub && resolvedClub.name}`
  );
  console.log('✓ Test 5 passed: Async resolveMatch resolves accented players and club aliases');

  // 6. Offline fallback uses cached shards + seed + local puzzle answers
  offlineMode = true;
  pInput.value = 'Custom Offline';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const offlineLocal = playerDropdown.getCurrentItems();
  assert(
    offlineLocal.length > 0 && offlineLocal[0].Name === 'Custom Offline Answer',
    'In-page puzzle answer must remain searchable offline'
  );

  pInput.value = 'Haaland';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 60));
  const offlineCached = playerDropdown.getCurrentItems();
  assert(
    offlineCached.length > 0 && offlineCached[0].Name === 'Erling Haaland',
    'Previously cached shard must remain searchable offline'
  );
  offlineMode = false;
  console.log('✓ Test 6 passed: Offline fallback searches local puzzle answers and cached shards');

  // 7. FootyCatalog.loadShardResult distinguishes network/HTTP errors from empty 404 shards & never caches failures
  FootyUI.FootyCatalog.clearCache();
  offlineMode = true;
  const netFailRes = await FootyUI.FootyCatalog.loadShardResult('players', 'zi');
  assert.strictEqual(netFailRes.ok, false, 'Offline loadShardResult must return ok: false');
  assert.strictEqual(
    netFailRes.notFound,
    false,
    'Offline loadShardResult must return notFound: false'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.getCachedForQuery('players', 'Zidane'),
    null,
    'Failed shard fetch must NOT be cached'
  );
  offlineMode = false;

  const missingShardRes = await FootyUI.FootyCatalog.loadShardResult('players', 'qq');
  assert.strictEqual(missingShardRes.ok, true, '404 empty shard must return ok: true');
  assert.strictEqual(missingShardRes.notFound, true, '404 empty shard must return notFound: true');
  assert.deepStrictEqual(missingShardRes.items, [], '404 empty shard must return empty items');
  assert(
    Array.isArray(FootyUI.FootyCatalog.getCachedForQuery('players', 'qqtest')),
    '404 empty shard may be cached as empty'
  );
  console.log(
    '✓ Test 7 passed: loadShardResult distinguishes network errors from 404 empty shards without caching failures'
  );

  // 8. Offline uncached search keeps dropdown open with inline error row in sibling feedback, Retry button, and no zero-match announcement
  const pListbox = document.getElementById('p-list-listbox');
  const pFeedback = document.getElementById('p-list-feedback');
  assert.strictEqual(
    pList.getAttribute('role'),
    null,
    'Popup shell #p-list must not have role="listbox"'
  );
  assert.strictEqual(
    pListbox.getAttribute('role'),
    'listbox',
    'Inner #p-list-listbox must have role="listbox"'
  );
  assert.strictEqual(
    pInput.getAttribute('aria-controls'),
    'p-list-listbox',
    'aria-controls must target #p-list-listbox'
  );

  FootyUI.FootyCatalog.clearCache();
  offlineMode = true;
  pInput.value = 'Zidane';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'hasFetchError() must be true after failed shard fetch'
  );
  assert.strictEqual(
    pList.classList.contains('hidden'),
    false,
    'Dropdown shell must stay open on failed shard fetch'
  );
  assert.strictEqual(
    pListbox.classList.contains('hidden'),
    true,
    'Inner listbox must remain hidden on empty failed shard fetch'
  );
  assert.strictEqual(
    pListbox.children.length,
    0,
    'Inner listbox must have zero children on empty failed shard fetch'
  );
  assert.strictEqual(
    pFeedback.classList.contains('hidden'),
    false,
    'Sibling feedback must be visible on failed shard fetch'
  );
  assert.strictEqual(
    pInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must be false when only inline error feedback is visible'
  );
  const errRow = pFeedback.children.find(
    (c) => c.getAttribute('data-fa-dropdown-error') === 'empty'
  );
  assert(
    errRow,
    'Dropdown must render inline error row inside sibling feedback when fetch fails with zero matches'
  );
  const retryBtn = errRow.children.find((c) => c.tagName === 'BUTTON');
  assert(retryBtn, 'Inline error row must include a Retry button');
  await new Promise((r) => setTimeout(r, 270));
  const pStatusEl = document.getElementById('p-list-status');
  assert(
    pStatusEl && /Could not load player list/i.test(pStatusEl.textContent),
    `Status live region should announce connection error, got "${pStatusEl && pStatusEl.textContent}"`
  );
  assert(
    !/No matching players found/i.test(pStatusEl.textContent),
    'Status live region must never announce zero matches on fetch error'
  );
  console.log(
    '✓ Test 8 passed: Failed shard fetch keeps dropdown open with inline error row in sibling feedback, Retry button, and connection status announcement'
  );

  // 9. Clicking Retry after restoring network loads shard and populates matches without clearing input
  offlineMode = false;
  retryBtn.dispatchEvent({ type: 'click', preventDefault: () => {}, stopPropagation: () => {} });
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(pInput.value, 'Zidane', 'Retry must not clear the typed input');
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    false,
    'hasFetchError() must clear after Retry succeeds'
  );
  const zidaneItems = playerDropdown.getCurrentItems();
  assert(
    zidaneItems.length > 0 && zidaneItems.some((p) => /Zidane/i.test(p.Name)),
    'Retry must load shard and populate matching options'
  );
  assert.strictEqual(
    pInput.getAttribute('aria-expanded'),
    'true',
    'aria-expanded must become true when Retry populates options'
  );
  assert.strictEqual(
    pListbox.classList.contains('hidden'),
    false,
    'Inner listbox must be visible after Retry succeeds'
  );
  assert(
    pListbox.children.length > 0 &&
      pListbox.children.every((c) => c.getAttribute('role') === 'option'),
    'Inner listbox must contain only role="option" children after Retry'
  );
  assert.strictEqual(
    pFeedback.classList.contains('hidden'),
    true,
    'Sibling feedback must hide after Retry succeeds'
  );
  assert(
    !pFeedback.children.some((c) => c.getAttribute('data-fa-dropdown-error')),
    'Error row must disappear after Retry succeeds'
  );
  console.log('✓ Test 9 passed: Retry recovers from failed fetch without clearing input');

  // 10. Partial offline results (with cached seed/shard) render merged matches in listbox plus compact offline footer in sibling feedback
  FootyUI.FootyCatalog.clearCache();
  await FootyUI.FootyCatalog.loadSeedResult('players');
  offlineMode = true;
  pInput.value = 'Custom Offline';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'Partial offline search must still flag hasFetchError()'
  );
  assert.strictEqual(
    playerDropdown.getCurrentItems().length,
    1,
    'Partial offline search must still render local match when seed catalog is cached'
  );
  assert.strictEqual(
    pInput.getAttribute('aria-expanded'),
    'true',
    'aria-expanded must be true for partial offline matches'
  );
  assert.strictEqual(
    pListbox.classList.contains('hidden'),
    false,
    'Inner listbox must be visible for partial offline matches'
  );
  assert.strictEqual(
    pListbox.children.length,
    1,
    'Inner listbox must contain only the matching option row'
  );
  assert(
    pListbox.children.every((c) => c.getAttribute('role') === 'option'),
    'Every direct child of [role="listbox"] must have role="option"'
  );
  assert.strictEqual(
    pFeedback.classList.contains('hidden'),
    false,
    'Sibling feedback must be visible for partial offline footer'
  );
  const partialFooter = pFeedback.children.find(
    (c) => c.getAttribute('data-fa-dropdown-error') === 'partial'
  );
  assert(
    partialFooter,
    'Partial offline search must append compact offline footer inside sibling feedback'
  );
  assert(
    partialFooter.children.some((c) => c.tagName === 'BUTTON'),
    'Partial offline footer must include Retry button'
  );
  console.log(
    '✓ Test 10 passed: Partial offline results split options into listbox and compact footer into sibling feedback'
  );

  // 11. resolveMatch sets hasFetchError() on offline failure and clears it on subsequent online invalid guess
  FootyUI.FootyCatalog.clearCache();
  offlineMode = true;
  const offlineResolved = await playerDropdown.resolveMatch('Zidane');
  assert.strictEqual(
    offlineResolved,
    null,
    'resolveMatch must return null on uncached offline failure'
  );
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'hasFetchError() must be true after offline resolveMatch failure'
  );

  offlineMode = false;
  const onlineInvalid = await playerDropdown.resolveMatch('qqnotarealplayerxyz');
  assert.strictEqual(
    onlineInvalid,
    null,
    'resolveMatch must return null for genuinely invalid player online'
  );
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    false,
    'hasFetchError() must clear after online fetch succeeds even with no match'
  );

  playerDropdown.reset();
  assert.strictEqual(playerDropdown.hasFetchError(), false, 'reset() must clear hasFetchError()');
  console.log('✓ Test 11 passed: resolveMatch tracks and clears fetch error state accurately');

  // 12. Turkish dotless ı queries (Yildiz, Yıldız, yilmaz, Rıdvan Yılmaz, Çınar Yıldızlı) resolve Turkish players
  FootyUI.FootyCatalog.clearCache();
  fetchCalls = [];
  for (const q of ['Yildiz', 'yildiz', 'Yıldız']) {
    pInput.value = q;
    pInput.dispatchEvent({ type: 'input' });
    await new Promise((r) => setTimeout(r, 210));
    const items = playerDropdown.getCurrentItems();
    assert(
      items.some((p) => p.Name === 'Kenan Yıldız'),
      `Query "${q}" should return Kenan Yıldız, got ${items.map((p) => p.Name).join(', ')}`
    );
  }
  pInput.value = 'yilmaz';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 80));
  const yilmazItems = playerDropdown.getCurrentItems();
  assert(
    yilmazItems.some((p) => p.Name === 'Barış Alper Yılmaz'),
    `Query "yilmaz" should return Barış Alper Yılmaz, got ${yilmazItems.map((p) => p.Name).join(', ')}`
  );
  for (const [q, expectedName] of [
    ['Rıdvan Yılmaz', 'Rıdvan Yılmaz'],
    ['Ridvan Yilmaz', 'Rıdvan Yılmaz'],
    ['Çınar Yıldızlı', 'Çınar Yıldızlı'],
    ['Cinar Yildizli', 'Çınar Yıldızlı'],
  ]) {
    pInput.value = q;
    pInput.dispatchEvent({ type: 'input' });
    await new Promise((r) => setTimeout(r, 210));
    const items = playerDropdown.getCurrentItems();
    assert(
      items.some((p) => p.Name === expectedName),
      `Query "${q}" should return ${expectedName}, got ${items.map((p) => p.Name).join(', ')}`
    );
  }
  assert(
    fetchCalls.some((u) => u.includes('/players/yi.json?v=13')),
    'Should fetch versioned yi.json?v=13 shard'
  );
  console.log(
    '✓ Test 12 passed: Turkish queries "Yildiz", "Yıldız", "yilmaz", "Rıdvan Yılmaz", and "Çınar Yıldızlı" resolve Turkish players via sharded catalog'
  );

  // 13. Goalkeeper vs outfield homonyms with same name and nationality remain distinct in search results
  pInput.value = 'Jesus Corona';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const coronaItems = playerDropdown
    .getCurrentItems()
    .filter((p) => p.Name === 'Jesús Corona' && p.Nationality === 'Mexico');
  const coronaPositions = new Set(coronaItems.map((p) => p.Position));
  assert(
    coronaPositions.has('Attack') && coronaPositions.has('Goalkeeper'),
    `Expected both Attack and Goalkeeper Jesús Corona (Mexico), got ${Array.from(coronaPositions).join(', ')}`
  );
  console.log(
    '✓ Test 13 passed: Same-nationality goalkeeper and outfield homonyms stay distinct in autocomplete'
  );

  // 14. Adaptive 2-char preview ("ma"), 3-char preview ("mar"), and 4-char drill-down ("marc", "maradona")
  FootyUI.FootyCatalog.clearCache();
  fetchCalls = [];
  pInput.value = 'ma';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 270));
  assert(
    fetchCalls.some((u) => u.includes('/players/_manifest.json?v=13')),
    'After clearCache(), hot 2-char query should fall back to fetching _manifest.json'
  );
  assert(
    !fetchCalls.some((u) => u.includes('_seed.json')),
    'Hot 2-char query must not eagerly fetch _seed.json'
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/ma.json?v=13')),
    'Hot 2-char query should load ma.json preview shard'
  );
  assert(
    playerDropdown.getCurrentItems().length > 0,
    'ma preview query should return ranked suggestions'
  );
  const maCached = FootyUI.FootyCatalog.getCachedForQuery('players', 'ma');
  assert(
    Array.isArray(maCached) && maCached.length <= 520,
    `ma.json preview shard should be capped (~500), got ${maCached && maCached.length}`
  );

  fetchCalls = [];
  pInput.value = 'mar';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 270));
  assert(
    !fetchCalls.some((u) => u.includes('_manifest.json')),
    '_manifest.json must be cached for the session'
  );
  assert(
    !fetchCalls.some((u) => u.includes('_seed.json')),
    '3-char split query must not eagerly fetch _seed.json'
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/mar.json?v=13')),
    '3-char split prefix should load mar.json preview shard'
  );
  assert(
    playerDropdown.getCurrentItems().length > 0,
    'mar preview query should return suggestions'
  );

  fetchCalls = [];
  pInput.value = 'marc';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  assert(
    fetchCalls.some((u) => u.includes('/players/marc.json?v=13')),
    '4-char drill-down should load marc.json'
  );
  assert(
    playerDropdown.getCurrentItems().some((p) => /\bMarc/i.test(p.Name)),
    'marc query should return Marc/Marco players'
  );

  fetchCalls = [];
  pInput.value = 'maradona';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  assert(
    fetchCalls.some((u) => u.includes('/players/mara.json?v=13')),
    'maradona should load mara.json'
  );
  assert(
    playerDropdown.getCurrentItems().some((p) => /Maradona/i.test(p.Name)),
    'maradona query should return Diego Maradona'
  );
  console.log(
    '✓ Test 14 passed: Adaptive 2->3->4 drill-down (ma -> mar -> marc -> maradona) caches manifest and loads compact sub-shards'
  );

  // 15. Adaptive resolveMatch for full names, exact 2-letter words in split prefixes, and non-hot prefixes
  FootyUI.FootyCatalog.clearCache();
  fetchCalls = [];
  const maradonaResolved = await playerDropdown.resolveMatch('Diego Maradona');
  assert(
    maradonaResolved && /Maradona/i.test(maradonaResolved.Name),
    `Expected Diego Maradona, got ${maradonaResolved && maradonaResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/die.json?v=13')),
    'Diego Maradona should resolve via die.json'
  );

  fetchCalls = [];
  const reusResolved = await playerDropdown.resolveMatch('Marco Reus');
  assert(
    reusResolved && reusResolved.Name === 'Marco Reus',
    `Expected Marco Reus, got ${reusResolved && reusResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/marc.json?v=13')),
    'Marco Reus should resolve via marc.json'
  );

  fetchCalls = [];
  const kdbResolved = await playerDropdown.resolveMatch('De Bruyne');
  assert(
    kdbResolved && /De Bruyne/i.test(kdbResolved.Name),
    `Expected Kevin De Bruyne, got ${kdbResolved && kdbResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/de_.json?v=13')),
    'Exact 2-letter word "De Bruyne" should resolve via de_.json'
  );

  fetchCalls = [];
  const leResolved = await playerDropdown.resolveMatch('Lê');
  assert(
    leResolved && leResolved.Name === 'Lê',
    `Expected exact 2-letter player Lê, got ${leResolved && leResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/le.json?v=13')),
    'Single-word 2-letter player Lê should resolve via le.json preview'
  );

  fetchCalls = [];
  const messiResolved = await playerDropdown.resolveMatch('Messi');
  assert(
    messiResolved && /Messi/i.test(messiResolved.Name),
    `Expected Lionel Messi, got ${messiResolved && messiResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/mes.json?v=13')),
    'Split prefix "Messi" should resolve via mes.json'
  );

  fetchCalls = [];
  const dzekoResolved = await playerDropdown.resolveMatch('Dzeko');
  assert(
    dzekoResolved && /Džeko|Dzeko/i.test(dzekoResolved.Name),
    `Expected Edin Džeko, got ${dzekoResolved && dzekoResolved.Name}`
  );
  assert(
    fetchCalls.some((u) => u.includes('/players/dz.json?v=13')),
    'Non-hot prefix "Dzeko" should resolve via dz.json'
  );
  console.log(
    '✓ Test 15 passed: Adaptive resolveMatch resolves Diego Maradona, Marco Reus, De Bruyne (de_), Lê (le), Messi (mes), and Dzeko (dz)'
  );

  // 16. Offline manifest failure + Retry recovery on adaptive 4-char query
  FootyUI.FootyCatalog.clearCache();
  offlineMode = true;
  pInput.value = 'Marco Reus';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'Offline manifest fetch must set hasFetchError()'
  );
  offlineMode = false;
  await playerDropdown.retryLastQuery();
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    false,
    'Retry after restoring network must recover manifest + marc.json'
  );
  assert(
    playerDropdown.getCurrentItems().some((p) => p.Name === 'Marco Reus'),
    'Retry must populate Marco Reus'
  );
  console.log('✓ Test 16 passed: Offline manifest failure recovers cleanly via Retry');

  // 17. Colliding homonyms unpack distinct Disambiguator strings, rank canonical stars first,
  //     and render concise disambiguator badges while non-colliding players stay clean
  const dInput = document.getElementById('d-input');
  const dList = document.getElementById('d-list');
  const disambigDropdown = new FootyUI.FootyDropdown({
    catalogType: 'players',
    inputId: 'd-input',
    listId: 'd-list',
    data: [],
    maxResults: 10,
    labelFn: (p) => p.Name,
    badgeFn: (p) => `${p.Nationality || ''}${p.Position ? ' · ' + p.Position : ''}`,
  });
  const dListbox = document.getElementById('d-list-listbox');

  dInput.value = 'Marcelo';
  dInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const marceloItems = disambigDropdown
    .getCurrentItems()
    .filter((p) => p.Name === 'Marcelo' && p.Nationality === 'Brazil' && p.Position === 'Defender');
  assert.strictEqual(
    marceloItems.length,
    2,
    'Expected 2 colliding Brazilian Defender Marcelo rows'
  );
  assert.strictEqual(
    marceloItems[0].player_id,
    44501,
    `Expected Real Madrid Marcelo (44501) ranked #1, got ${marceloItems[0].player_id}`
  );
  assert(
    marceloItems[0].Disambiguator && marceloItems[1].Disambiguator,
    'Both colliding Marcelo rows must carry non-empty Disambiguator'
  );
  assert.notStrictEqual(
    marceloItems[0].Disambiguator,
    marceloItems[1].Disambiguator,
    'Colliding Marcelo rows must have distinct Disambiguators'
  );
  const allMarceloItems = disambigDropdown.getCurrentItems();
  const marceloIndices = allMarceloItems
    .map((p, i) =>
      p.Name === 'Marcelo' && p.Nationality === 'Brazil' && p.Position === 'Defender' ? i : -1
    )
    .filter((i) => i >= 0);
  const marceloBadges = marceloIndices.map(
    (idx) =>
      (dListbox.children[idx].children.find((c) => c.className === 'fa-row-badge') || {})
        .textContent || ''
  );
  assert(
    marceloBadges[0].includes(marceloItems[0].Disambiguator) &&
      marceloBadges[1].includes(marceloItems[1].Disambiguator),
    `Expected rendered badges to include distinct disambiguators, got ${JSON.stringify(marceloBadges)}`
  );

  dInput.value = 'Burak Yilmaz';
  dInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const burakItems = disambigDropdown
    .getCurrentItems()
    .filter(
      (p) => p.Name === 'Burak Yilmaz' && p.Nationality === 'Turkey' && p.Position === 'Attack'
    );
  assert.strictEqual(burakItems.length, 3, 'Expected 3 colliding Turkish Attack Burak Yilmaz rows');
  assert.strictEqual(
    burakItems[0].player_id,
    34987,
    `Expected canonical Burak Yilmaz (34987) ranked #1, got ${burakItems[0].player_id}`
  );
  const burakDisambigs = new Set(burakItems.map((p) => p.Disambiguator).filter(Boolean));
  assert.strictEqual(
    burakDisambigs.size,
    3,
    `Expected 3 distinct Disambiguators for Burak Yilmaz, got ${JSON.stringify([...burakDisambigs])}`
  );

  // Non-colliding player must NOT carry a Disambiguator or extra badge segment
  dInput.value = 'Lionel Messi';
  dInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 210));
  const messiItems = disambigDropdown.getCurrentItems();
  assert(
    messiItems.length > 0 && messiItems[0].Name === 'Lionel Messi',
    'Expected Lionel Messi #1'
  );
  assert.strictEqual(
    messiItems[0].Disambiguator,
    undefined,
    'Non-colliding player Lionel Messi must not have Disambiguator'
  );
  const messiBadge =
    (dListbox.children[0].children.find((c) => c.className === 'fa-row-badge') || {}).textContent ||
    '';
  assert.strictEqual(
    messiBadge,
    'Argentina · Attack',
    `Expected clean badge for Lionel Messi, got "${messiBadge}"`
  );
  assert(dList, 'Dropdown container exists');
  console.log(
    '✓ Test 17 passed: Colliding homonyms (Marcelo, Burak Yilmaz) rank canonical stars #1 with distinct disambiguator badges while non-colliding players stay compact'
  );

  // 18. Single-character player input triggers 0 fetches (no _seed.json) and keeps dropdown closed
  FootyUI.FootyCatalog.clearCache();
  fetchCalls = [];
  playerDropdown.reset();
  pInput.value = 'm';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  assert.strictEqual(
    fetchCalls.length,
    0,
    `1-char player query must trigger 0 fetches, got ${JSON.stringify(fetchCalls)}`
  );
  assert.strictEqual(
    pList.classList.contains('hidden'),
    true,
    'Dropdown must remain closed for 1-char player query'
  );
  assert.strictEqual(
    pInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must remain false for 1-char player query'
  );
  console.log('✓ Test 18 passed: 1-char player input triggers 0 fetches and keeps dropdown closed');

  // 19. FootyCatalog.isSplitPrefix classifies split2/split3 vs terminal prefixes without network I/O,
  //     and typing "andres" and "maradona" at 140 ms intervals fetches only andr.json and mara.json
  fetchCalls = [];
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('players', 'an'),
    true,
    '"an" must be classified as a split2 prefix'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('players', 'and'),
    true,
    '"and" must be classified as a split3 prefix'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('players', 'andr'),
    false,
    '"andr" must be classified as a terminal prefix'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('players', 'me'),
    true,
    '"me" must be classified as a split2 prefix'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('players', 'dz'),
    false,
    '"dz" must be classified as a terminal prefix'
  );
  assert.strictEqual(
    FootyUI.FootyCatalog.isSplitPrefix('clubs', 'ma'),
    false,
    'Club prefixes must not be classified as split prefixes'
  );
  assert.strictEqual(fetchCalls.length, 0, 'isSplitPrefix must perform zero network I/O');

  for (const [typed, expectedFile, expectedMatchRe] of [
    ['andres', '/players/andr.json?v=13', /Andr[eé]s/i],
    ['maradona', '/players/mara.json?v=13', /Maradona/i],
  ]) {
    // Warm manifest once as in initial page load (embedded manifest) then clear only shard fetches
    await FootyUI.FootyCatalog.loadManifest('players');
    fetchCalls = [];
    playerDropdown.reset();
    for (let i = 1; i <= typed.length; i++) {
      pInput.value = typed.slice(0, i);
      pInput.dispatchEvent({ type: 'input' });
      await new Promise((r) => setTimeout(r, 140));
    }
    await new Promise((r) => setTimeout(r, 260));
    assert.strictEqual(
      fetchCalls.length,
      1,
      `Typing "${typed}" at 140 ms intervals must trigger exactly 1 fetch, got ${JSON.stringify(fetchCalls)}`
    );
    assert(
      fetchCalls[0].includes(expectedFile),
      `Expected only ${expectedFile} for "${typed}", got ${JSON.stringify(fetchCalls)}`
    );
    assert(
      !fetchCalls.some((u) => u.includes('_seed.json')),
      `Typing "${typed}" must never fetch _seed.json`
    );
    assert(
      playerDropdown.getCurrentItems().some((p) => expectedMatchRe.test(p.Name)),
      `Typing "${typed}" must render matching player results`
    );
  }
  console.log(
    '✓ Test 19 passed: Typing "andres" and "maradona" at 140 ms intervals fetches only andr.json and mara.json'
  );

  // 20. Cached prefix re-queries render within 40 ms without waiting for uncached debounce
  fetchCalls = [];
  pInput.value = 'marad';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(fetchCalls.length, 0, 'Cached prefix re-query must perform 0 network fetches');
  assert(
    playerDropdown.getCurrentItems().some((p) => /Maradona/i.test(p.Name)),
    'Cached prefix re-query "marad" must render within 40 ms'
  );
  console.log('✓ Test 20 passed: Cached prefix re-query renders within 40 ms');

  // 21. Large player shard (>500 items, fran.json = 1,335 items) completes idle indexing and refreshes open dropdown
  fetchCalls = [];
  pInput.value = 'frank';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  assert(
    fetchCalls.some((u) => u.includes('/players/fran.json?v=13')),
    'Query "frank" should load fran.json'
  );
  // Wait for any background idle indexing chunks to finish and refresh the open list
  await new Promise((r) => setTimeout(r, 120));
  const frankItems = playerDropdown.getCurrentItems();
  assert(
    frankItems.some((p) => /Frank Lampard/i.test(p.Name)),
    `Expected Frank Lampard after fran.json indexing, got ${frankItems.map((p) => p.Name).join(', ')}`
  );
  assert.strictEqual(
    pList.classList.contains('hidden'),
    false,
    'Dropdown must remain open after fran.json idle indexing completes'
  );
  console.log(
    '✓ Test 21 passed: Large shard fran.json indexes cleanly and keeps dropdown results intact'
  );

  // 22. Offline shard failure auto-loads _seed.json once (deduplicated across rapid keystrokes),
  //     hydrates seedCache, and renders merged seed + local matches with fetchError: true
  const baseFetch = global.fetch;
  FootyUI.FootyCatalog.clearCache();
  let seedFetchCount = 0;
  let shardFailCount = 0;
  global.fetch = async (url) => {
    const cleanUrl = url.split('?')[0];
    if (cleanUrl.endsWith('/_seed.json')) {
      seedFetchCount += 1;
      await new Promise((r) => setTimeout(r, 25));
      const rel = cleanUrl.replace(/^.*\/catalog\//, '');
      const data = JSON.parse(fs.readFileSync(path.join(CATALOG_ROOT, rel), 'utf8'));
      return { ok: true, status: 200, json: async () => data };
    }
    shardFailCount += 1;
    return { ok: false, status: 503, json: async () => ({ error: 'offline' }) };
  };

  // Rapid concurrent offline queries on player dropdown with local puzzle entry + cached seed
  playerDropdown.reset();
  const [r1, r2] = await Promise.all([
    FootyUI.FootyCatalog.loadSeedResult('players'),
    FootyUI.FootyCatalog.loadSeedResult('players'),
  ]);
  assert.strictEqual(r1.ok, true, 'First concurrent loadSeedResult must succeed');
  assert.strictEqual(r2.ok, true, 'Second concurrent loadSeedResult must succeed');
  assert.strictEqual(
    seedFetchCount,
    1,
    `Concurrent loadSeedResult calls must be deduplicated via seedInflight, got ${seedFetchCount}`
  );

  // Now test full dropdown runQuery() flow from a cold cache with shard 503 + cached _seed.json
  FootyUI.FootyCatalog.clearCache();
  seedFetchCount = 0;
  shardFailCount = 0;
  pInput.value = 'Messi';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  assert(shardFailCount >= 1, 'Offline shard query should attempt shard fetch first');
  assert.strictEqual(
    seedFetchCount,
    1,
    `Failed loadQueryResult must invoke loadSeedResult("players") once, got ${seedFetchCount}`
  );
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'Offline seed fallback must preserve fetchError: true'
  );
  assert(
    playerDropdown.getCurrentItems().some((p) => /Lionel Messi/i.test(p.Name)),
    'Offline seed fallback must render Lionel Messi from cached players/_seed.json'
  );
  assert(
    pFeedback.children.some((c) => c.getAttribute('data-fa-dropdown-error') === 'partial'),
    'Offline seed fallback must render partial-offline banner'
  );

  // Subsequent offline query reuses hydrated seedCache without any additional _seed.json fetch
  pInput.value = 'Custom Offline';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  assert.strictEqual(
    seedFetchCount,
    1,
    'Second offline query must reuse hydrated seedCache with 0 extra _seed.json reads'
  );
  assert(
    playerDropdown.getCurrentItems().some((p) => p.Name === 'Custom Offline Answer'),
    'Merged seed + local fallback must still include local puzzle entries'
  );
  console.log(
    '✓ Test 22 passed: Offline shard failure auto-loads _seed.json once (deduplicated), hydrates seedCache, and merges seed + local results with partial-offline banner'
  );

  // 23. When both loadQueryResult() and loadSeedResult() fail, runQuery() suppresses cfg.data alone
  //     (no spoiler leak) and renders the offline connection error row
  FootyUI.FootyCatalog.clearCache();
  global.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: 'offline' }) });
  pInput.value = 'Custom Offline';
  pInput.dispatchEvent({ type: 'input' });
  await new Promise((r) => setTimeout(r, 260));
  assert.strictEqual(
    playerDropdown.hasFetchError(),
    true,
    'Double offline failure must set hasFetchError() === true'
  );
  assert.strictEqual(
    playerDropdown.getCurrentItems().length,
    0,
    'When both shard and seed fail, cfg.data must NOT be rendered alone as a spoiler list'
  );
  assert.strictEqual(
    pListbox.classList.contains('hidden'),
    true,
    'Listbox must stay hidden when both shard and seed fail'
  );
  assert(
    pFeedback.children.some((c) => c.getAttribute('data-fa-dropdown-error') === 'empty'),
    'Offline connection error row must render when both shard and seed fail'
  );
  console.log(
    '✓ Test 23 passed: Double offline failure suppresses spoiler-only cfg.data and renders offline connection error row'
  );

  // 24. Offline resolveMatch() hydrates _seed.json and resolves exact matches in both player and club dropdowns
  FootyUI.FootyCatalog.clearCache();
  let playerSeedLoads = 0;
  let clubSeedLoads = 0;
  global.fetch = async (url) => {
    const cleanUrl = url.split('?')[0];
    if (cleanUrl.endsWith('/players/_seed.json')) {
      playerSeedLoads += 1;
      const data = JSON.parse(
        fs.readFileSync(path.join(CATALOG_ROOT, 'players', '_seed.json'), 'utf8')
      );
      return { ok: true, status: 200, json: async () => data };
    }
    if (cleanUrl.endsWith('/clubs/_seed.json')) {
      clubSeedLoads += 1;
      const data = JSON.parse(
        fs.readFileSync(path.join(CATALOG_ROOT, 'clubs', '_seed.json'), 'utf8')
      );
      return { ok: true, status: 200, json: async () => data };
    }
    return { ok: false, status: 503, json: async () => ({ error: 'offline' }) };
  };

  const offlineSeedPlayer = await playerDropdown.resolveMatch('Lionel Messi', { exactOnly: true });
  assert(
    offlineSeedPlayer && offlineSeedPlayer.Name === 'Lionel Messi',
    `Expected Lionel Messi from offline seed resolveMatch, got ${offlineSeedPlayer?.Name}`
  );
  assert.strictEqual(
    playerSeedLoads,
    1,
    'Offline player resolveMatch must load players/_seed.json once'
  );
  assert.strictEqual(playerDropdown.hasFetchError(), true);

  const offlineSeedClub = await clubDropdown.resolveMatch('Barcelona', { exactOnly: true });
  assert(
    offlineSeedClub && offlineSeedClub.name === 'Barcelona',
    `Expected Barcelona from offline seed resolveMatch, got ${offlineSeedClub?.name}`
  );
  assert.strictEqual(clubSeedLoads, 1, 'Offline club resolveMatch must load clubs/_seed.json once');
  assert.strictEqual(clubDropdown.hasFetchError(), true);

  // Fuzzy match against hydrated seed pool also succeeds
  const offlineFuzzyPlayer = await playerDropdown.resolveMatch('Messi');
  assert(
    offlineFuzzyPlayer && /Messi/i.test(offlineFuzzyPlayer.Name),
    `Expected fuzzy Messi match from hydrated seed pool, got ${offlineFuzzyPlayer?.Name}`
  );
  assert.strictEqual(
    playerSeedLoads,
    1,
    'Subsequent offline resolveMatch must reuse hydrated players seedCache'
  );

  global.fetch = baseFetch;
  console.log(
    '✓ Test 24 passed: Offline resolveMatch hydrates _seed.json for exact and fuzzy matches in both player and club dropdowns'
  );

  console.log('\n🎉 ALL SHARDED ASYNC CATALOG TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
