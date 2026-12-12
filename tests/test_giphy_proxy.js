'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockElement(id, tagName = 'div') {
    const classes = new Set();
    const children = [];
    let text = '';
    return {
        id,
        tagName,
        src: '',
        style: {},
        dataset: {},
        classList: {
            add: (...cls) => cls.forEach(c => classes.add(c)),
            remove: (...cls) => cls.forEach(c => classes.delete(c)),
            contains: (c) => classes.has(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    classes.has(c) ? classes.delete(c) : classes.add(c);
                } else if (force) {
                    classes.add(c);
                } else {
                    classes.delete(c);
                }
            }
        },
        get className() { return Array.from(classes).join(' '); },
        set className(str) {
            classes.clear();
            (str || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
        },
        get textContent() { return text; },
        set textContent(val) { text = String(val); },
        innerHTML: '',
        appendChild: (child) => children.push(child),
        insertBefore: (child) => children.unshift(child),
        querySelector: () => createMockElement('sub'),
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
        firstElementChild: null
    };
}

function startStaticServer(rootDir) {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const reqPath = (req.url || '/').split('?')[0];
            const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
            const filePath = path.join(rootDir, safePath);
            if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            fs.createReadStream(filePath).pipe(res);
        });
        server.listen(0, '127.0.0.1', () => {
            resolve({ server, port: server.address().port });
        });
    });
}

function httpGetText(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => resolve({ statusCode: res.statusCode, body }));
        }).on('error', reject);
    });
}

function buildFrontendSandbox(footyUiSource, fetchImpl) {
    const mockElements = {};
    function getMockElement(id) {
        if (!mockElements[id]) {
            mockElements[id] = createMockElement(id);
        }
        return mockElements[id];
    }

    const mockModalCard = createMockElement('modal-card');
    const mockModal = createMockElement('result-modal');
    mockModal.firstElementChild = mockModalCard;
    mockElements['result-modal'] = mockModal;
    mockElements['modal-gif-container'] = createMockElement('modal-gif-container');
    mockElements['modal-gif'] = createMockElement('modal-gif', 'img');

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        fetch: fetchImpl,
        document: {
            getElementById: (id) => getMockElement(id),
            createElement: (tag) => createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag),
            body: createMockElement('body'),
            querySelector: (sel) => (sel === '.fa-modal-card' ? mockModalCard : null),
            querySelectorAll: () => [],
            addEventListener: () => {},
            removeEventListener: () => {}
        },
        sessionStorage: {
            _data: {},
            getItem(k) { return this._data[k] || null; },
            setItem(k, v) { this._data[k] = String(v); },
            removeItem(k) { delete this._data[k]; }
        },
        localStorage: {
            _data: {},
            getItem(k) { return this._data[k] || null; },
            setItem(k, v) { this._data[k] = String(v); },
            removeItem(k) { delete this._data[k]; }
        },
        navigator: {
            userAgent: 'Mozilla/5.0 (Linux; Test)',
            clipboard: { writeText: () => Promise.resolve() }
        }
    };

    sandbox.window = {
        location: {
            href: 'https://playmaker.best/games/test.html',
            pathname: '/games/test.html',
            hostname: 'playmaker.best',
            search: '',
            hash: ''
        },
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
        open: () => {},
        addEventListener: () => {},
        removeEventListener: () => {}
    };
    // Explicitly ensure window.GIPHY_API_KEY is unset
    assert.strictEqual(sandbox.window.GIPHY_API_KEY, undefined);

    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(footyUiSource, sandbox, { filename: 'games/footy-ui.js' });
    sandbox.FootyUI = sandbox.window.FootyUI;
    return { sandbox, mockElements };
}

function loadGasSandbox({ apiKey = '', cacheStore = {}, urlFetchHandler = null }) {
    const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'gas', 'Code.js'), 'utf8');
    const urlFetchCalls = [];

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Logger: { log: () => {} },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: (key) => (key === 'GIPHY_API_KEY' ? apiKey : '')
            })
        },
        CacheService: {
            getScriptCache: () => ({
                get: (k) => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
                put: (k, v, ttl) => {
                    cacheStore[k] = v;
                    cacheStore.__lastTtl = ttl;
                }
            })
        },
        UrlFetchApp: {
            fetch: (url, opts) => {
                urlFetchCalls.push({ url, opts });
                if (urlFetchHandler) return urlFetchHandler(url, opts);
                return {
                    getResponseCode: () => 200,
                    getContentText: () => JSON.stringify({ data: [] })
                };
            }
        },
        ContentService: {
            MimeType: { JSON: 'application/json' },
            createTextOutput: (text) => ({
                _text: text,
                _mime: null,
                setMimeType(mime) {
                    this._mime = mime;
                    return this;
                },
                getContent() { return this._text; }
            })
        },
        HtmlService: {
            createHtmlOutput: (html) => ({ html })
        }
    };

    vm.createContext(sandbox);
    vm.runInContext(gasCode, sandbox, { filename: 'gas/Code.js' });
    return { sandbox, urlFetchCalls, cacheStore };
}

async function runTests() {
    console.log('=== Testing Giphy Apps Script Proxy ===');

    // 1. Static checks: no hardcoded key or direct Giphy API calls in games/footy-ui.js
    const footyUiFile = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
    assert(!footyUiFile.includes('hAjBkiCSPhfKZhcg0knhPOGhVVEA6EUD'), 'Hardcoded Giphy API key must be removed');
    assert(!footyUiFile.includes('api.giphy.com/v1/gifs/search'), 'Direct api.giphy.com search call must be removed');
    console.log('  ✓ games/footy-ui.js contains no hardcoded key or direct api.giphy.com call');

    // 2. Verify gas/Code.js and google-apps-script.js are identical
    const gasCodeFile = fs.readFileSync(path.join(REPO_ROOT, 'gas', 'Code.js'), 'utf8');
    const rootGasFile = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
    assert.strictEqual(gasCodeFile, rootGasFile, 'gas/Code.js and google-apps-script.js must stay synchronized');
    console.log('  ✓ gas/Code.js and google-apps-script.js are synchronized');

    // 3. Local HTTP server proof check (serves repo root, fetches /games/footy-ui.js, runs FootyModal.show)
    const { server, port } = await startStaticServer(REPO_ROOT);
    try {
        const res = await httpGetText(`http://127.0.0.1:${port}/games/footy-ui.js`);
        assert.strictEqual(res.statusCode, 200, 'Expected HTTP 200 for /games/footy-ui.js');

        // 3a. Proxy success path
        const capturedFetches = [];
        const { sandbox, mockElements } = buildFrontendSandbox(res.body, (url) => {
            capturedFetches.push(String(url));
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({
                    status: 'success',
                    gifUrl: 'https://media.giphy.com/media/celebration/giphy.gif'
                })
            });
        });

        const modal = new sandbox.FootyUI.FootyModal({
            modalId: 'result-modal',
            gifContainerId: 'modal-gif-container',
            gifId: 'modal-gif'
        });
        modal.show({ won: true, score: 5, maxScore: 5, streak: 1, title: 'Victory', message: 'Nice!' });

        // Wait for promise microtasks
        await new Promise((r) => setTimeout(r, 20));

        const giphyCalls = capturedFetches.filter((u) => u.startsWith('https://api.giphy.com/v1/gifs/search'));
        assert.strictEqual(giphyCalls.length, 0, 'Expected zero direct api.giphy.com calls');

        const proxyCalls = capturedFetches.filter((u) => u.includes('action=giphy_search'));
        assert.strictEqual(proxyCalls.length, 1, 'Expected one Apps Script giphy_search proxy call');
        assert(!proxyCalls[0].includes('api_key='), 'Proxy URL must not include api_key');
        assert(proxyCalls[0].includes('q=soccer%20celebration'), `Expected encoded query in proxy URL, got ${proxyCalls[0]}`);
        assert.strictEqual(mockElements['modal-gif'].src, 'https://media.giphy.com/media/celebration/giphy.gif');
        assert(!mockElements['modal-gif-container'].classList.contains('hidden'), 'GIF container should be visible on success');
        console.log('  ✓ Local HTTP proof check passed: no direct api.giphy.com calls, proxy populates GIF');

        // 3b. Proxy failure path (graceful fallback -> container stays hidden)
        const failFetches = [];
        const failEnv = buildFrontendSandbox(res.body, (url) => {
            failFetches.push(String(url));
            return Promise.reject(new Error('Network timeout'));
        });
        const failModal = new failEnv.sandbox.FootyUI.FootyModal({
            modalId: 'result-modal',
            gifContainerId: 'modal-gif-container',
            gifId: 'modal-gif'
        });
        failModal.show({ won: false, score: 0, maxScore: 5, streak: 0, title: 'Loss', message: 'Try again' });
        await new Promise((r) => setTimeout(r, 20));

        assert.strictEqual(
            failFetches.filter((u) => u.startsWith('https://api.giphy.com/v1/gifs/search')).length,
            0,
            'No direct Giphy calls on failure'
        );
        assert.strictEqual(failEnv.mockElements['modal-gif'].src, '');
        assert(failEnv.mockElements['modal-gif-container'].classList.contains('hidden'), 'GIF container must stay hidden on failure');
        console.log('  ✓ Proxy failure gracefully hides modal GIF container');
    } finally {
        server.close();
    }

    // 4. Backend GAS doGet('giphy_search') tests
    // 4a. Missing GIPHY_API_KEY
    {
        const { sandbox, urlFetchCalls } = loadGasSandbox({ apiKey: '' });
        const out = sandbox.doGet({ parameter: { action: 'giphy_search', q: 'VAR' } });
        const parsed = JSON.parse(out.getContent());
        assert.strictEqual(parsed.status, 'error');
        assert.strictEqual(parsed.gifUrl, null);
        assert.strictEqual(urlFetchCalls.length, 0, 'Must not call UrlFetchApp when GIPHY_API_KEY is missing');
        console.log('  ✓ GAS giphy_search returns gifUrl: null when GIPHY_API_KEY is missing');
    }

    // 4b. Empty query
    {
        const { sandbox, urlFetchCalls } = loadGasSandbox({ apiKey: 'test-secret-key' });
        const out = sandbox.doGet({ parameter: { action: 'giphy_search', q: '   ' } });
        const parsed = JSON.parse(out.getContent());
        assert.strictEqual(parsed.status, 'error');
        assert.strictEqual(parsed.gifUrl, null);
        assert.strictEqual(urlFetchCalls.length, 0, 'Must not call UrlFetchApp when query is empty');
        console.log('  ✓ GAS giphy_search rejects empty query');
    }

    // 4c. Valid query + rating=g + caching + returns only selected gifUrl
    {
        const cacheStore = {};
        const { sandbox, urlFetchCalls } = loadGasSandbox({
            apiKey: 'super-secret-giphy-key',
            cacheStore,
            urlFetchHandler: () => ({
                getResponseCode: () => 200,
                getContentText: () => JSON.stringify({
                    data: [
                        { images: { downsized_medium: { url: 'https://media.giphy.com/media/1/giphy.gif' } } },
                        { images: { fixed_height: { url: 'https://media.giphy.com/media/2/giphy.gif' } } }
                    ]
                })
            })
        });

        const out1 = sandbox.doGet({ parameter: { action: 'giphy_search', q: '  Soccer   Celebration ' } });
        const raw1 = out1.getContent();
        const parsed1 = JSON.parse(raw1);
        assert.strictEqual(parsed1.status, 'success');
        assert(
            parsed1.gifUrl === 'https://media.giphy.com/media/1/giphy.gif' ||
            parsed1.gifUrl === 'https://media.giphy.com/media/2/giphy.gif',
            `Unexpected gifUrl: ${parsed1.gifUrl}`
        );
        assert.deepStrictEqual(Object.keys(parsed1).sort(), ['gifUrl', 'status']);
        assert(!raw1.includes('super-secret-giphy-key'), 'Response must never leak API key');
        assert.strictEqual(urlFetchCalls.length, 1);
        assert(urlFetchCalls[0].url.includes('rating=g'), 'Giphy call must enforce rating=g');
        assert(urlFetchCalls[0].url.includes('q=Soccer%20Celebration'), 'Query must be normalized');
        assert.strictEqual(cacheStore.__lastTtl, 21600, 'Should cache valid results for 6 hours');

        // Second call with different casing should hit cache
        const out2 = sandbox.doGet({ parameter: { action: 'giphy_search', q: 'soccer celebration' } });
        const parsed2 = JSON.parse(out2.getContent());
        assert.strictEqual(parsed2.status, 'success');
        assert(parsed2.gifUrl, 'Cache hit should return a GIF URL');
        assert.strictEqual(urlFetchCalls.length, 1, 'Cache hit must not call UrlFetchApp again');
        console.log('  ✓ GAS giphy_search enforces rating=g, caches results, and returns only selected gifUrl');
    }

    // 4d. Overlong query truncation
    {
        const { sandbox, urlFetchCalls } = loadGasSandbox({
            apiKey: 'test-key',
            urlFetchHandler: () => ({
                getResponseCode: () => 200,
                getContentText: () => JSON.stringify({ data: [] })
            })
        });
        const longQuery = 'a'.repeat(150);
        sandbox.doGet({ parameter: { action: 'giphy_search', q: longQuery } });
        assert.strictEqual(urlFetchCalls.length, 1);
        const parsedUrl = new URL(urlFetchCalls[0].url);
        assert.strictEqual(parsedUrl.searchParams.get('q').length, 80, 'Query must be truncated to 80 chars');
        console.log('  ✓ GAS giphy_search length-limits queries to 80 chars');
    }

    // 4e. Exception handling must never leak API key
    {
        const { sandbox } = loadGasSandbox({
            apiKey: 'TOP_SECRET_KEY_12345',
            urlFetchHandler: (url) => {
                throw new Error(`Request failed for ${url}`);
            }
        });
        const out = sandbox.doGet({ parameter: { action: 'giphy_search', q: 'VAR' } });
        const raw = out.getContent();
        const parsed = JSON.parse(raw);
        assert.strictEqual(parsed.status, 'error');
        assert.strictEqual(parsed.gifUrl, null);
        assert(!raw.includes('TOP_SECRET_KEY_12345'), 'Error response must not leak GIPHY_API_KEY');
        console.log('  ✓ GAS giphy_search handles exceptions without leaking GIPHY_API_KEY');
    }

    console.log('\n✅ All Giphy Apps Script proxy tests passed!');
}

runTests().catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
});
