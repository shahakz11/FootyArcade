/**
 * tests/test_lobby_inline_catalog_cache.js
 * Regression tests for:
 *  - Synchronous inline lobby rendering (EN & ES) without blocking on games.json
 *  - Spanish link normalization (games/<id>.html without duplicated es/ prefix)
 *  - Canonical games.json background fetch (no ?t= timestamp query string)
 *  - Catalog signature diffing (no re-render flicker when matching, updates when changed)
 *  - FootyStorage in-memory parsed cache & invalidation (save, resetPuzzle, saveInProgress, clearInProgress)
 *  - Single FootyStorage instantiation per live game & batched DocumentFragment insertion
 *  - sw.js precaching + Stale-While-Revalidate for games.json and firebase.json Cache-Control header
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const GAMES_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'games.json'), 'utf8'));
const FIREBASE_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'firebase.json'), 'utf8'));

function makeEl(tag, id = '') {
    const classes = new Set();
    const attrs = {};
    const el = {
        tagName: tag.toUpperCase(),
        id,
        className: '',
        href: '',
        innerHTML: '',
        textContent: '',
        style: { cssText: '', setProperty() {} },
        children: [],
        _appendCalls: 0,
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return attrs[k] || null; },
        addEventListener() {},
        querySelector() { return null; },
        appendChild(child) {
            this._appendCalls++;
            if (child && child._isFragment) {
                child.children.forEach(c => this.children.push(c));
            } else if (child) {
                this.children.push(child);
            }
            return child;
        }
    };
    return el;
}

function createLobbySandbox({
    lang = 'en',
    fetchImpl = null,
    withDocumentFragment = true,
    initialStore = {}
} = {}) {
    const store = Object.assign({}, initialStore);
    const metrics = {
        getItemCalls: 0,
        jsonParseCalls: 0,
        storageInstantiations: 0,
        fetchedUrls: []
    };

    const grid = makeEl('div', 'games-grid');
    grid.innerHTML = '<div id="games-loading">Loading...</div>';
    const strip = makeEl('section', 'fa-daily-progress-strip');
    const globalPlayed = makeEl('span', 'global-played');
    const globalWins = makeEl('span', 'global-wins');
    const globalStreak = makeEl('span', 'global-streak');

    const els = {
        'games-grid': grid,
        'fa-daily-progress-strip': strip,
        'global-played': globalPlayed,
        'global-wins': globalWins,
        'global-streak': globalStreak
    };

    const doc = {
        readyState: 'loading',
        documentElement: { lang, style: { setProperty() {} } },
        head: makeEl('head'),
        body: makeEl('body'),
        getElementById: (id) => els[id] || null,
        createElement: (tag) => makeEl(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
    };
    if (withDocumentFragment) {
        doc.createDocumentFragment = () => ({
            _isFragment: true,
            children: [],
            appendChild(c) { this.children.push(c); return c; }
        });
    }

    const origParse = JSON.parse;
    const trackedJSON = {
        stringify: JSON.stringify,
        parse(str, rev) {
            metrics.jsonParseCalls++;
            return origParse(str, rev);
        }
    };

    const sandbox = {
        console: { log() {}, warn() {}, error: console.error },
        document: doc,
        localStorage: {
            getItem(k) {
                metrics.getItemCalls++;
                return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
            },
            setItem(k, v) { store[k] = String(v); },
            removeItem(k) { delete store[k]; },
            get length() { return Object.keys(store).length; },
            key(i) { return Object.keys(store)[i] || null; }
        },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        navigator: { language: lang === 'es' ? 'es-ES' : 'en-US', userAgent: 'node-test' },
        location: {
            href: lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/',
            pathname: lang === 'es' ? '/es/' : '/',
            hostname: 'playmaker.best',
            origin: 'https://playmaker.best',
            search: ''
        },
        fetch: (url) => {
            metrics.fetchedUrls.push(String(url));
            if (fetchImpl) return fetchImpl(url);
            return Promise.resolve({ ok: true, json: async () => GAMES_JSON });
        },
        URL, URLSearchParams, Date, Math, JSON: trackedJSON,
        setTimeout: () => 0, clearTimeout: () => {},
        setInterval: () => 0, clearInterval: () => {},
        matchMedia: () => ({ matches: false }),
        addEventListener() {}
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    const ctx = vm.createContext(sandbox);
    vm.runInContext(I18N_CODE, ctx);
    vm.runInContext(UI_CODE, ctx);
    vm.runInContext(LOBBY_CODE, ctx);

    const OrigStorage = sandbox.FootyUI.FootyStorage;
    sandbox.FootyUI.FootyStorage = function TrackedFootyStorage(id) {
        metrics.storageInstantiations++;
        return new OrigStorage(id);
    };

    return {
        sandbox,
        grid,
        globalPlayed,
        globalWins,
        globalStreak,
        metrics,
        store
    };
}

async function runTests() {
    console.log('▶ Running Lobby Inline Catalog, Background Refresh & Cache Regression Tests...\n');

    const liveCount = GAMES_JSON.filter(g => g.status !== 'coming_soon').length;

    // 1. Synchronous render even when games.json never resolves (delayed/blocked)
    {
        for (const lang of ['en', 'es']) {
            const neverResolvingFetch = () => new Promise(() => {});
            const env = createLobbySandbox({ lang, fetchImpl: neverResolvingFetch });
            const url = lang === 'es' ? '../games.json' : 'games.json';
            const res = env.sandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: url });
            env.sandbox.FootyLobby.calculateGlobalStats(res && res.statsByGameId);

            assert.strictEqual(
                env.grid.children.length,
                liveCount,
                `[${lang}] Expected ${liveCount} cards rendered synchronously while fetch is pending`
            );
            assert.strictEqual(env.grid._appendCalls, 1, `[${lang}] Expected 1 batched DocumentFragment append`);

            if (lang === 'es') {
                for (const card of env.grid.children) {
                    assert.ok(
                        /^games\/[a-z0-9_]+\.html$/.test(card.href),
                        `Spanish inline card href must resolve to games/<id>.html, got: ${card.href}`
                    );
                    assert.ok(!card.href.startsWith('es/'), `Spanish href must not have duplicated es/ prefix: ${card.href}`);
                }
            }
        }
        console.log('✓ 1. EN and ES lobbies render all live cards synchronously without waiting for games.json, with clean ES links');
    }

    // 2. Canonical URL (no ?t= timestamp) and zero re-render flicker when payload matches
    {
        for (const lang of ['en', 'es']) {
            const url = lang === 'es' ? '../games.json' : 'games.json';
            const env = createLobbySandbox({ lang });
            const res = env.sandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: url });
            const didRerender = await res.refreshPromise;

            assert.deepStrictEqual(env.metrics.fetchedUrls, [url], `[${lang}] Must fetch canonical URL without ?t=`);
            assert.ok(!env.metrics.fetchedUrls[0].includes('?t='), 'Fetch URL must not contain ?t= cache buster');
            assert.strictEqual(didRerender, false, `[${lang}] Matching games.json must not trigger a re-render`);
            assert.strictEqual(env.grid._appendCalls, 1, `[${lang}] #games-grid must remain at 1 append (no flicker)`);
        }
        console.log('✓ 2. Canonical games.json fetch (no ?t=) and zero re-render flicker when catalog matches');
    }

    // 3. Changed background games.json payload updates #games-grid
    {
        const modified = GAMES_JSON.map((g, idx) =>
            idx === 0 ? Object.assign({}, g, { description: 'Updated live description from server!' }) : g
        );
        const env = createLobbySandbox({
            lang: 'en',
            fetchImpl: async () => ({ ok: true, json: async () => modified })
        });
        const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
        assert.strictEqual(env.grid._appendCalls, 1);
        const didRerender = await res.refreshPromise;
        assert.strictEqual(didRerender, true, 'Changed games.json payload must trigger re-render');
        assert.strictEqual(env.grid._appendCalls, 2, 'Changed payload should perform a second batched append');
        assert.ok(
            env.grid.children.some(c => c.innerHTML.includes('Updated live description from server!')),
            'Updated description must appear in rendered cards'
        );
        console.log('✓ 3. Changed background games.json payload cleanly re-renders #games-grid');
    }

    // 4. Offline / rejected fetch preserves synchronously rendered inline cards
    {
        const env = createLobbySandbox({
            lang: 'en',
            fetchImpl: async () => { throw new Error('Network offline'); }
        });
        const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
        const didRerender = await res.refreshPromise;
        assert.strictEqual(didRerender, false);
        assert.strictEqual(env.grid.children.length, liveCount);
        assert.strictEqual(env.grid._appendCalls, 1);
        console.log('✓ 4. Offline/rejected fetch preserves inline rendered cards with zero flicker');
    }

    // 5. Storage read counts, instantiation counts, and batched DOM append across all 3 user states
    {
        const today = new Date().toISOString().slice(0, 10);
        const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

        for (const state of ['completed_today', 'unplayed_with_history', 'in_progress_today']) {
            const initialStore = {};
            for (const g of GAMES_JSON) {
                if (state === 'completed_today') {
                    initialStore[`footy_v2_${g.id}`] = JSON.stringify({
                        played: 5, won: 4, streak: 2, bestStreak: 3,
                        lastPlayedDate: today, lastPuzzleNum: 10,
                        history: { "10": { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } }
                    });
                } else if (state === 'unplayed_with_history') {
                    initialStore[`footy_v2_${g.id}`] = JSON.stringify({
                        played: 4, won: 3, streak: 1, bestStreak: 3,
                        lastPlayedDate: yesterday, lastPuzzleNum: 9,
                        history: { "9": { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } }
                    });
                } else {
                    initialStore[`footy_v2_${g.id}`] = JSON.stringify({
                        played: 4, won: 3, streak: 1, bestStreak: 3,
                        lastPlayedDate: yesterday, lastPuzzleNum: 9,
                        history: { "9": { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } }
                    });
                    initialStore[`footy_v2_${g.id}_inprogress`] = JSON.stringify({
                        puzzleNum: 10, date: today, state: { lives: 3 }
                    });
                }
            }

            const env = createLobbySandbox({ lang: 'en', initialStore });
            const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
            env.sandbox.FootyLobby.calculateGlobalStats(res && res.statsByGameId);
            await res.refreshPromise;

            const maxGetItems = state === 'completed_today' ? liveCount : liveCount * 2;
            const maxParses = state === 'in_progress_today' ? liveCount * 2 : liveCount;

            assert.strictEqual(
                env.metrics.storageInstantiations,
                liveCount,
                `[${state}] Expected ${liveCount} FootyStorage instantiations, got ${env.metrics.storageInstantiations}`
            );
            assert.ok(
                env.metrics.getItemCalls <= maxGetItems,
                `[${state}] Expected <= ${maxGetItems} localStorage.getItem calls, got ${env.metrics.getItemCalls}`
            );
            assert.ok(
                env.metrics.jsonParseCalls <= maxParses,
                `[${state}] Expected <= ${maxParses} JSON.parse calls (1 per key), got ${env.metrics.jsonParseCalls}`
            );
            assert.strictEqual(env.grid._appendCalls, 1, `[${state}] Expected 1 batched grid.appendChild call`);
        }
        console.log('✓ 5. Storage instantiations, localStorage.getItem, JSON.parse, and batched append bounds verified across all 3 states');
    }

    // 6. Safe fallback when document.createDocumentFragment is absent in test mocks
    {
        const env = createLobbySandbox({ lang: 'en', withDocumentFragment: false });
        const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
        await res.refreshPromise;
        assert.strictEqual(env.grid.children.length, liveCount);
        assert.strictEqual(env.grid._appendCalls, liveCount);
        console.log('✓ 6. Safe fallback works when document.createDocumentFragment is absent');
    }

    // 7. FootyStorage in-memory cache hit & invalidation on save, resetPuzzle, saveInProgress, clearInProgress
    {
        const today = new Date().toISOString().slice(0, 10);
        const env = createLobbySandbox({
            lang: 'en',
            initialStore: {
                footy_v2_cache_test: JSON.stringify({
                    played: 2, won: 2, streak: 2, bestStreak: 2,
                    lastPlayedDate: today, lastPuzzleNum: 10,
                    history: { "10": { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } }
                })
            }
        });
        const storage = new env.sandbox.FootyUI.FootyStorage('cache_test');
        env.metrics.jsonParseCalls = 0;

        storage.getTodayStatus();
        storage.getStats();
        storage.getStreak();
        storage.getBestStreak();
        storage.hasPlayedToday();
        assert.strictEqual(
            env.metrics.jsonParseCalls,
            1,
            `Repeated FootyStorage reads for unchanged key must run JSON.parse once, got ${env.metrics.jsonParseCalls}`
        );

        // Invalidation via resetPuzzle -> saveInProgress -> clearInProgress -> recordResult
        storage.resetPuzzle(10, false);
        assert.strictEqual(storage.getTodayStatus().status, 'unplayed');

        storage.saveInProgress(10, { lives: 4 }, false);
        assert.strictEqual(storage.getTodayStatus().status, 'in_progress');

        storage.clearInProgress(10, false);
        assert.strictEqual(storage.getTodayStatus().status, 'unplayed');

        storage.recordResult(10, true, 5, 5, false, 'win');
        assert.strictEqual(storage.getTodayStatus().status, 'won');
        console.log('✓ 7. FootyStorage in-memory cache avoids duplicate JSON.parse and invalidates cleanly on all mutations');
    }

    // 8. sw.js precaches ./games.json and serves Stale-While-Revalidate keyed by canonical pathname
    {
        assert.ok(SW_CODE.includes("'./games.json'"), 'sw.js PRECACHE_ASSETS must include ./games.json');

        // Simulate sw.js fetch handler in a VM
        const cacheStore = new Map();
        cacheStore.set(
            'https://playmaker.best/games.json',
            { status: 200, _body: 'cached-catalog', clone() { return Object.assign({}, this); } }
        );
        const listeners = {};
        let fetchCount = 0;
        let waitUntilPromise = null;

        const swSandbox = {
            self: {
                location: { origin: 'https://playmaker.best' },
                skipWaiting: () => Promise.resolve(),
                clients: { claim: () => Promise.resolve() },
                addEventListener(type, fn) { listeners[type] = fn; }
            },
            caches: {
                open: async () => ({
                    match: async (key) => cacheStore.get(typeof key === 'string' ? key : key.url) || undefined,
                    put: async (key, val) => { cacheStore.set(typeof key === 'string' ? key : key.url, val); },
                    addAll: async () => {}
                }),
                match: async (key) => cacheStore.get(typeof key === 'string' ? key : key.url) || undefined,
                keys: async () => [],
                delete: async () => true
            },
            fetch: async () => {
                fetchCount++;
                return { status: 200, _body: 'fresh-catalog', clone() { return Object.assign({}, this); } };
            },
            Response: function MockResponse(body, init) {
                this.body = body;
                this.status = (init && init.status) || 200;
            },
            URL,
            console
        };
        vm.runInNewContext(SW_CODE, swSandbox);

        let respondedWith = null;
        listeners.fetch({
            request: { method: 'GET', url: 'https://playmaker.best/games.json?t=12345', mode: 'cors', destination: '' },
            respondWith(p) { respondedWith = p; },
            waitUntil(p) { waitUntilPromise = p; }
        });

        const firstResp = await respondedWith;
        assert.strictEqual(firstResp._body, 'cached-catalog', 'SWR must immediately return cached canonical games.json');
        if (waitUntilPromise) await waitUntilPromise;
        assert.strictEqual(fetchCount, 1, 'SWR must revalidate games.json in background');
        assert.strictEqual(
            cacheStore.get('https://playmaker.best/games.json')._body,
            'fresh-catalog',
            'SWR must update canonical cache key with fresh response'
        );
        console.log('✓ 8. sw.js precaches ./games.json and serves Stale-While-Revalidate keyed by canonical pathname');
    }

    // 9. firebase.json Cache-Control rule for /games.json
    {
        const headers = FIREBASE_JSON.hosting.headers || [];
        const rule = headers.find(h => h.source === '/games.json');
        assert.ok(rule, 'firebase.json must define a header rule for /games.json');
        const cc = (rule.headers || []).find(h => h.key === 'Cache-Control');
        assert.ok(cc && cc.value.includes('max-age=') && cc.value.includes('stale-while-revalidate='),
            `firebase.json /games.json Cache-Control must include max-age and stale-while-revalidate, got: ${cc && cc.value}`
        );
        console.log('✓ 9. firebase.json sets Cache-Control header for /games.json');
    }

    console.log('\n✅ ALL LOBBY INLINE CATALOG, BACKGROUND REFRESH & CACHE TESTS PASSED!');
}

runTests().catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
});
