const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

console.log('=== Testing Autocomplete Performance, Idle Indexing, Deduplication & Badges ===');

const rootDir = path.join(__dirname, '..');

// Load exported deduplicated players from games/catalog/players/*.json shards
const playersDir = path.join(rootDir, 'games', 'catalog', 'players');
const playerMap = new Map();
for (const fname of fs.readdirSync(playersDir)) {
    if (!fname.endsWith('.json') || fname === '_seed.json') continue;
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
                MarketValue: row[3] || 0
            };
            if (Array.isArray(row[4]) && row[4].length) obj.Aliases = row[4];
            playerMap.set(key, obj);
        }
    }
}
const ALL_PLAYERS = Array.from(playerMap.values()).sort((a, b) => {
    if (b.MarketValue !== a.MarketValue) return b.MarketValue - a.MarketValue;
    return a.Name < b.Name ? -1 : (a.Name > b.Name ? 1 : 0);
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
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: (c) => classes.has(c),
            toggle: (c, f) => (f ? classes.add(c) : classes.delete(c))
        },
        get className() { return Array.from(classes).join(' '); },
        set className(s) { classes.clear(); (s || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
        get textContent() {
            if (children.length) return children.map(c => c.textContent).join('');
            return text;
        },
        set textContent(v) { text = String(v); children.length = 0; },
        get innerHTML() { return ''; },
        set innerHTML(v) { if (v === '') { children.length = 0; text = ''; } },
        appendChild: (c) => {
            if (c.isFragment) {
                c.children.forEach(ch => { ch.parentNode = el; children.push(ch); });
                c.children.length = 0;
            } else {
                c.parentNode = el;
                children.push(c);
            }
            return c;
        },
        insertBefore: (c) => { children.unshift(c); return c; },
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        hasAttribute: (k) => attrs.has(k),
        querySelector: () => createEl('sub'),
        querySelectorAll: () => [],
        addEventListener: (e, h) => { (listeners[e] = listeners[e] || []).push(h); },
        removeEventListener: () => {},
        _dispatch: (e, ev = {}) => (listeners[e] || []).forEach(h => h(ev)),
        focus: () => {},
        scrollIntoView: () => {},
        contains: () => false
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
    location: { hostname: 'localhost', pathname: '/games/linem_up.html', search: '', href: 'http://localhost/games/linem_up.html' },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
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
        appendChild(c) { this.children.push(c); return c; }
    }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
};

eval(fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.js'), 'utf8'));
const FootyUI = global.window.FootyUI;

async function runTests() {
    const dropdown = new FootyUI.FootyDropdown({
        inputId: 'guess-input',
        listId: 'autocomplete-list',
        data: ALL_PLAYERS,
        labelFn: p => p.Name,
        badgeFn: p => (p.Nationality && p.Position) ? `${p.Nationality} · ${p.Position}` : (p.Nationality || p.Position || ''),
        onSelect: () => {}
    });

    // 1. Cold first-keystroke latency (< 16 ms)
    const tCold0 = performance.now();
    const coldMatch = dropdown.getTopMatch('caicedo');
    const coldMs = performance.now() - tCold0;
    console.log(`Cold first-keystroke ('caicedo'): ${coldMs.toFixed(2)} ms -> ${coldMatch && coldMatch.Name}`);
    assert(coldMatch && coldMatch.Name === 'Moisés Caicedo', 'Cold query must return Moisés Caicedo');
    assert(coldMs < 16, `Cold first-keystroke must stay under 16 ms (got ${coldMs.toFixed(2)} ms)`);

    const listbox = list.children.find(c => c.getAttribute('role') === 'listbox');
    assert(listbox, 'Inner listbox container must be created inside #autocomplete-list');

    // 2. Typing a 1-character query on large catalog does not open dropdown or render rows
    input.value = 'a';
    input._dispatch('input');
    await new Promise(r => setTimeout(r, 120));
    assert.strictEqual(list.classList.contains('hidden'), true, '1-char query on large catalog must keep dropdown hidden');
    assert.strictEqual(listbox.children.length, 0, '1-char query must render 0 rows');
    console.log('✓ 1-character query on large catalog renders 0 rows and keeps list closed');

    // Wait for idle indexing to finish
    await new Promise(r => setTimeout(r, 1400));

    // 3. Warm query latency (< 16 ms) and single-row deduplication for key players
    const targetPlayers = [
        { query: 'Moises Caicedo', expectedName: 'Moisés Caicedo' },
        { query: 'Andrea Pirlo', expectedName: 'Andrea Pirlo' },
        { query: "N'Golo Kante", expectedName: "N'Golo Kanté" },
        { query: 'Aurelien Tchouameni', expectedName: 'Aurélien Tchouaméni' },
        { query: 'Didier Drogba', expectedName: 'Didier Drogba' },
        { query: 'Edin Dzeko', expectedName: 'Edin Dzeko', expectedBadge: 'Bosnia and Herzegovina · Attack' }
    ];

    for (const tc of targetPlayers) {
        const t0 = performance.now();
        const top = dropdown.getTopMatch(tc.query);
        const dt = performance.now() - t0;
        assert(top && top.Name === tc.expectedName, `Expected top match ${tc.expectedName} for "${tc.query}", got ${top && top.Name}`);
        assert(dt < 16, `Warm query "${tc.query}" exceeded 16 ms (${dt.toFixed(2)} ms)`);

        // Also test debounced input rendering & row count
        input.value = tc.query;
        input._dispatch('input');
        await new Promise(r => setTimeout(r, 110));

        assert.strictEqual(list.classList.contains('hidden'), false, `Dropdown must open for "${tc.query}"`);
        const matchingRows = listbox.children.filter(row => {
            const labelSpan = row.children[0];
            return FootyUI.normalizeStr(labelSpan.textContent) === FootyUI.normalizeStr(tc.expectedName);
        });
        assert.strictEqual(matchingRows.length, 1, `Expected exactly 1 row for "${tc.query}", got ${matchingRows.length}`);

        // Verify match highlighting (<mark class="fa-match-highlight">)
        const labelSpan = matchingRows[0].children[0];
        const hasHighlight = labelSpan.children.some(c => c.tagName === 'MARK' && c.className.includes('fa-match-highlight'));
        assert.strictEqual(hasHighlight, true, `Row label for "${tc.query}" must highlight matched query text`);

        if (tc.expectedBadge) {
            const badgeEl = matchingRows[0].children.find(c => c.className && c.className.includes('fa-row-badge'));
            assert(badgeEl, `Expected visible badge for "${tc.query}"`);
            assert.strictEqual(badgeEl.textContent, tc.expectedBadge, `Expected badge "${tc.expectedBadge}", got "${badgeEl.textContent}"`);
        }

        console.log(`✓ Warm query "${tc.query}": ${dt.toFixed(2)} ms, 1 row, highlighted${tc.expectedBadge ? `, badge="${tc.expectedBadge}"` : ''}`);
    }

    // 4. Warm 2-character prefix queries stay under 16 ms and cap at 25 rows
    for (const q2 of ['me', 'ro', 'ca', 'dz']) {
        const t0 = performance.now();
        const top = dropdown.getTopMatch(q2);
        const dt = performance.now() - t0;
        assert(top, `Expected match for "${q2}"`);
        assert(dt < 16, `2-char warm query "${q2}" exceeded 16 ms (${dt.toFixed(2)} ms)`);

        input.value = q2;
        input._dispatch('input');
        await new Promise(r => setTimeout(r, 110));
        assert(listbox.children.length > 0 && listbox.children.length <= 25, `Expected 1..25 rows for "${q2}", got ${listbox.children.length}`);
        console.log(`✓ 2-char warm query "${q2}": ${dt.toFixed(2)} ms, ${listbox.children.length} rows`);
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
            { Name: 'Didier Drogba', Nationality: "Cote d'Ivoire", Position: 'Attack', MarketValue: 100000000 },
            { Name: 'Didier Drogba', Nationality: 'Ivory Coast', Position: 'Player', MarketValue: 50000000 },
            { Name: 'Danilo', Nationality: 'Brazil', Position: 'Defender', MarketValue: 25000000 },
            { Name: 'Danilo', Nationality: 'Portugal', Position: 'Midfield', MarketValue: 20000000 }
        ],
        labelFn: p => p.Name,
        badgeFn: p => `${p.Nationality} · ${p.Position}`,
        onSelect: () => {}
    });

    const dynamicListbox = dynamicList.children.find(c => c.getAttribute('role') === 'listbox');
    assert(dynamicListbox, 'Dynamic dropdown must create inner listbox');

    dynamicInput.value = 'drogba';
    dynamicInput._dispatch('input');
    await new Promise(r => setTimeout(r, 110));
    assert.strictEqual(dynamicListbox.children.length, 1, 'Runtime safeguard must dedupe Cote d\'Ivoire vs Ivory Coast');

    dynamicInput.value = 'danilo';
    dynamicInput._dispatch('input');
    await new Promise(r => setTimeout(r, 110));
    assert.strictEqual(dynamicListbox.children.length, 2, 'Distinct homonyms with different nationalities must remain separate rows');
    console.log('✓ Runtime canonical nationality deduplication and distinct homonym preservation verified');

    console.log('\n✅ All autocomplete perf, idle index, dedupe, and badge tests PASSED!');
}

runTests().catch(err => {
    console.error('❌ Test failed:', err);
    process.exit(1);
});
