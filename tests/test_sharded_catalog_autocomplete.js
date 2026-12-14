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
        get innerHTML() { return this._innerHTML; },
        set innerHTML(v) { this._innerHTML = v; if (v === '') this.children = []; },
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: (c) => classes.has(c),
            toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c)))
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        removeAttribute: (k) => { delete attrs[k]; },
        addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
        dispatchEvent: (ev) => { (listeners[ev.type] || []).forEach(fn => fn(ev)); },
        appendChild: (child) => { el.children.push(child); child.parentNode = el; return child; },
        focus: () => {},
        scrollIntoView: () => {},
        contains: () => false,
        querySelector: () => createMockEl('sub'),
        querySelectorAll: () => []
    };
    return el;
}

const elements = {};
global.document = {
    readyState: 'complete',
    documentElement: { lang: 'en' },
    scripts: [{ getAttribute: () => '../games/footy-ui.js?v=11' }],
    body: createMockEl('body', 'body'),
    getElementById: (id) => elements[id] || (elements[id] = createMockEl(id)),
    createElement: (tag) => createMockEl(`dyn_${Math.random().toString(36).slice(2)}`, tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {}
};
global.window = {
    location: { href: 'https://playmaker.best/games/top_transfers.html', pathname: '/games/top_transfers.html', hostname: 'playmaker.best', search: '' },
    addEventListener: () => {}
};
global.location = global.window.location;
global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
global.sessionStorage = global.localStorage;

const CATALOG_ROOT = path.join(__dirname, '..', 'games', 'catalog');
let fetchCalls = [];
let offlineMode = false;
let artificialDelayMs = 0;

global.fetch = async (url) => {
    fetchCalls.push(url);
    if (artificialDelayMs > 0) {
        const d = artificialDelayMs;
        await new Promise(r => setTimeout(r, d));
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
        data: [{ Name: 'Custom Offline Answer', Nationality: 'Brazil', Position: 'Attack', MarketValue: 50000000 }],
        maxResults: 10,
        labelFn: p => p.Name
    });
    assert.strictEqual(fetchCalls.length, 0, 'Zero catalog requests should occur on initial load');
    console.log('✓ Test 1 passed: Zero catalog fetches on initial load');

    // 2. Typing accented/alias queries fetches only the matching 2-char shard
    pInput.value = 'Pele';
    pInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 80));
    const peleItems = playerDropdown.getCurrentItems();
    assert(peleItems.length > 0, 'Pele query should return results');
    assert(peleItems[0].Name === 'Pelé' || peleItems[0].Name === 'Pelé (All)', `Expected Pelé as #1, got ${peleItems[0].Name}`);
    assert(fetchCalls.some(u => u.includes('/players/pe.json?v=11')), 'Should fetch versioned pe.json shard');
    console.log(`✓ Test 2 passed: Accented query "Pele" fetches pe.json?v=11 and ranks ${peleItems[0].Name} #1`);

    // 3. Club alias query ("Barca" -> Barcelona)
    fetchCalls = [];
    const cInput = document.getElementById('c-input');
    const clubDropdown = new FootyUI.FootyDropdown({
        catalogType: 'clubs',
        inputId: 'c-input',
        listId: 'c-list',
        data: [],
        maxResults: 10,
        labelFn: c => c.name
    });
    cInput.value = 'Barca';
    cInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 80));
    const barcaItems = clubDropdown.getCurrentItems();
    assert(barcaItems.length > 0, 'Barca query should return results');
    assert.strictEqual(barcaItems[0].name, 'Barcelona', `Expected Barcelona as #1 for Barca, got ${barcaItems[0].name}`);
    assert(fetchCalls.some(u => u.includes('/clubs/ba.json?v=11')), 'Should fetch versioned ba.json club shard');
    console.log('✓ Test 3 passed: Club alias "Barca" fetches ba.json?v=11 and ranks Barcelona #1');

    // 4. Stale async response cancellation
    FootyUI.FootyCatalog.clearCache();
    artificialDelayMs = 90;
    pInput.value = 'me';
    pInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 35));
    artificialDelayMs = 5;
    pInput.value = 'haaland';
    pInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 150));
    const latestItems = playerDropdown.getCurrentItems();
    assert(latestItems.length > 0 && latestItems[0].Name === 'Erling Haaland', `Stale response leaked! Got ${latestItems[0] && latestItems[0].Name}`);
    artificialDelayMs = 0;
    console.log('✓ Test 4 passed: Stale async response cancelled properly');

    // 5. Async resolveMatch for typed submit without dropdown click
    const resolved = await playerDropdown.resolveMatch('mbappe');
    assert(resolved && resolved.Name === 'Kylian Mbappé', `Expected Kylian Mbappé from resolveMatch, got ${resolved && resolved.Name}`);
    const resolvedClub = await clubDropdown.resolveMatch('Man Utd', { exactOnly: true });
    assert(resolvedClub && resolvedClub.name === 'Manchester United', `Expected Manchester United from resolveMatch, got ${resolvedClub && resolvedClub.name}`);
    console.log('✓ Test 5 passed: Async resolveMatch resolves accented players and club aliases');

    // 6. Offline fallback uses cached shards + seed + local puzzle answers
    offlineMode = true;
    pInput.value = 'Custom Offline';
    pInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 60));
    const offlineLocal = playerDropdown.getCurrentItems();
    assert(offlineLocal.length > 0 && offlineLocal[0].Name === 'Custom Offline Answer', 'In-page puzzle answer must remain searchable offline');

    pInput.value = 'Haaland';
    pInput.dispatchEvent({ type: 'input' });
    await new Promise(r => setTimeout(r, 60));
    const offlineCached = playerDropdown.getCurrentItems();
    assert(offlineCached.length > 0 && offlineCached[0].Name === 'Erling Haaland', 'Previously cached shard must remain searchable offline');
    offlineMode = false;
    console.log('✓ Test 6 passed: Offline fallback searches local puzzle answers and cached shards');

    console.log('\n🎉 ALL SHARDED ASYNC CATALOG TESTS PASSED!');
}

runTests().catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
});
