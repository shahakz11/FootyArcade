'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(initialRows = []) {
    const rows = initialRows.map((r) => [...r]);

    function makeRange(startRow, startCol, numRows, numCols) {
        return {
            getValues() {
                const out = [];
                for (let r = 0; r < numRows; r++) {
                    const row = rows[startRow - 1 + r] || [];
                    const slice = [];
                    for (let c = 0; c < numCols; c++) {
                        slice.push(row[startCol - 1 + c] !== undefined ? row[startCol - 1 + c] : '');
                    }
                    out.push(slice);
                }
                return out;
            },
            setValue(val) {
                while (rows.length < startRow) rows.push([]);
                while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
                rows[startRow - 1][startCol - 1] = val;
                return this;
            },
            setFontWeight() { return this; },
            setBackground() { return this; },
            setFontColor() { return this; },
            setDataValidation() { return this; },
        };
    }

    return {
        _rows: rows,
        getLastRow: () => rows.length,
        getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
        appendRow: (row) => rows.push([...row]),
        getDataRange: () => ({
            getValues: () => rows.map((r) => [...r]),
        }),
        getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
        setFrozenRows: () => {},
    };
}

function loadGasSandbox({ geminiKey = '', sheets = {}, urlFetchHandler = null }) {
    const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'gas', 'Code.js'), 'utf8');
    const fetchCalls = [];

    const mockSpreadsheet = {
        getSheetByName: (name) => sheets[name] || null,
        insertSheet: (name) => {
            sheets[name] = createMockSheet([]);
            return sheets[name];
        },
    };

    const cacheStore = new Map();
    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Logger: { log: () => {} },
        CacheService: {
            getScriptCache: () => ({
                get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
                put: (k, v) => { cacheStore.set(k, String(v)); },
                remove: (k) => { cacheStore.delete(k); },
            }),
        },
        LockService: {
            getScriptLock: () => ({
                tryLock: () => true,
                releaseLock: () => {},
            }),
        },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: (key) => (key === 'GEMINI_API_KEY' ? geminiKey : ''),
            }),
        },
        SpreadsheetApp: {
            getActiveSpreadsheet: () => mockSpreadsheet,
            newDataValidation: () => ({
                requireValueInList() { return this; },
                setAllowInvalid() { return this; },
                build() { return {}; },
            }),
        },
        UrlFetchApp: {
            fetch: (url, opts) => {
                fetchCalls.push({ url: String(url), opts });
                if (urlFetchHandler) return urlFetchHandler(url, opts);
                return {
                    getResponseCode: () => 200,
                    getContentText: () => JSON.stringify({}),
                };
            },
        },
        ContentService: {
            MimeType: { JSON: 'application/json' },
            createTextOutput: (text) => ({
                _text: text,
                setMimeType() { return this; },
                getContent() { return this._text; },
            }),
        },
        HtmlService: {
            createHtmlOutput: (html) => ({ html }),
        },
    };

    vm.createContext(sandbox);
    vm.runInContext(gasCode, sandbox, { filename: 'gas/Code.js' });
    return { sandbox, sheets, fetchCalls };
}

function runTests() {
    console.log('=== Testing GAS VAR Gemini Header Auth & Error Redaction ===');

    const CANARY_KEY = 'CANARY_GEMINI_KEY_987654321';

    // 1. Static parity check between gas/Code.js and google-apps-script.js
    {
        const gasCodeFile = fs.readFileSync(path.join(REPO_ROOT, 'gas', 'Code.js'), 'utf8');
        const rootGasFile = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
        assert.strictEqual(gasCodeFile, rootGasFile, 'gas/Code.js and google-apps-script.js must be identical');
        assert(!gasCodeFile.includes(':generateContent?key='), 'Gemini URL must not append ?key= query param');
        console.log('  ✓ gas/Code.js and google-apps-script.js are synchronized and free of ?key= on Gemini URL');
    }

    // 2. UrlFetchApp.fetch exception path: key in header only, never in URL, response, or VAR Reviews row
    {
        const sheets = {};
        const { sandbox, fetchCalls } = loadGasSandbox({
            geminiKey: CANARY_KEY,
            sheets,
            urlFetchHandler: (url) => {
                throw new Error('Request failed for ' + String(url) + ' (simulated timeout)');
            },
        });

        const output = sandbox.doPost({
            postData: {
                contents: JSON.stringify({
                    type: 'var_check',
                    gameId: 'top_transfers',
                    puzzleNum: 12,
                    theme: 'Real Madrid',
                    guess: 'Test Player',
                }),
            },
        });

        const rawOutput = output.getContent();
        const parsed = JSON.parse(rawOutput);

        assert.ok(fetchCalls.length >= 1, 'Expected at least one Gemini fetch call');
        for (const call of fetchCalls) {
            assert(!call.url.includes(CANARY_KEY), `Gemini key must not appear in request URL: ${call.url}`);
            assert(!call.url.includes('?key='), `Query param ?key= must not appear in request URL: ${call.url}`);
            assert.strictEqual(
                call.opts && call.opts.headers && call.opts.headers['x-goog-api-key'],
                CANARY_KEY,
                'GEMINI_API_KEY must be sent via x-goog-api-key header'
            );
        }

        assert.strictEqual(parsed.isError, true, 'Exception should set isError: true');
        assert.strictEqual(parsed.accepted, false, 'Exception should set accepted: false');
        assert(!rawOutput.includes(CANARY_KEY), 'HTTP JSON response must not contain GEMINI_API_KEY');
        assert(!parsed.reason.includes('simulated timeout'), 'Client reason must be generic, not raw exception text');

        const varSheet = sheets['VAR Reviews'];
        assert.ok(varSheet && varSheet._rows.length >= 2, 'VAR Reviews row should be logged');
        const loggedRow = varSheet._rows[1];
        for (const cell of loggedRow) {
            assert(!String(cell).includes(CANARY_KEY), `VAR Reviews sheet cell leaked GEMINI_API_KEY: ${cell}`);
        }
        console.log('  ✓ Exception path sends key in x-goog-api-key header and never leaks key to response or sheet');
    }

    // 3. Exception explicitly echoing raw key & query parameters is redacted in VAR Reviews and hidden from client
    {
        const sheets = {};
        const { sandbox } = loadGasSandbox({
            geminiKey: CANARY_KEY,
            sheets,
            urlFetchHandler: () => {
                throw new Error(
                    'Upstream failure at https://example.com/v1?key=SECRET_QP_1&api_key=SECRET_QP_2 with ' + CANARY_KEY
                );
            },
        });

        const output = sandbox.doPost({
            postData: {
                contents: JSON.stringify({
                    type: 'var_check',
                    gameId: 'top_transfers',
                    guess: 'Test Player',
                }),
            },
        });

        const rawOutput = output.getContent();
        const parsed = JSON.parse(rawOutput);
        assert.strictEqual(parsed.isError, true);
        assert(!rawOutput.includes(CANARY_KEY), 'Response must not contain canary key');
        assert(!rawOutput.includes('SECRET_QP_1'), 'Response must not contain leaked query param key');
        assert(!rawOutput.includes('SECRET_QP_2'), 'Response must not contain leaked api_key param');

        const varSheet = sheets['VAR Reviews'];
        const headers = varSheet._rows[0];
        const loggedRow = varSheet._rows[1];
        const errColIdx = headers.findIndex((h) => String(h).toLowerCase().includes('error'));
        assert.ok(errColIdx >= 0, 'Expected Error column in VAR Reviews');
        const loggedError = String(loggedRow[errColIdx]);
        assert(loggedError.includes('[REDACTED]'), 'Expected [REDACTED] marker in VAR Reviews errorDetails');
        assert(!loggedError.includes(CANARY_KEY), 'errorDetails must not contain canary key');
        assert(!loggedError.includes('SECRET_QP_1'), 'errorDetails must not contain key= query value');
        assert(!loggedError.includes('SECRET_QP_2'), 'errorDetails must not contain api_key= query value');
        console.log('  ✓ Exception echoing key and query params is redacted in VAR Reviews and hidden from client');
    }

    // 4. Non-exception HTTP 4xx/5xx response echoing key is redacted in both errorDetails and rawResponse
    {
        const sheets = {};
        const { sandbox } = loadGasSandbox({
            geminiKey: CANARY_KEY,
            sheets,
            urlFetchHandler: () => ({
                getResponseCode: () => 500,
                getContentText: () =>
                    JSON.stringify({
                        error: {
                            message: 'Invalid credential ' + CANARY_KEY + ' on https://api.example/?key=ECHOED_SECRET',
                        },
                    }),
            }),
        });

        const output = sandbox.doPost({
            postData: {
                contents: JSON.stringify({
                    type: 'var_check',
                    gameId: 'top_transfers',
                    guess: 'Test Player',
                }),
            },
        });

        const rawOutput = output.getContent();
        const parsed = JSON.parse(rawOutput);
        assert.strictEqual(parsed.isError, true);
        assert(!rawOutput.includes(CANARY_KEY), 'Response must not leak key echoed by upstream 500');
        assert(!rawOutput.includes('ECHOED_SECRET'), 'Response must not leak query param echoed by upstream 500');

        const varSheet = sheets['VAR Reviews'];
        const loggedRow = varSheet._rows[1];
        for (const cell of loggedRow) {
            const text = String(cell);
            assert(!text.includes(CANARY_KEY), `Sheet cell leaked key from HTTP 500 body: ${text}`);
            assert(!text.includes('ECHOED_SECRET'), `Sheet cell leaked query param from HTTP 500 body: ${text}`);
        }
        console.log('  ✓ HTTP 500 body echoing key is redacted from response and VAR Reviews sheet');
    }

    // 5. Empty secret edge case: redactSensitiveText must not corrupt text when secrets are empty
    {
        const { sandbox } = loadGasSandbox({ geminiKey: '' });
        const original = 'Connection timed out after 22s';
        const result = sandbox.redactSensitiveText(original, ['', null, undefined]);
        assert.strictEqual(result, original, 'Empty secrets must not alter error text');
        console.log('  ✓ Empty secrets do not corrupt redacted text');
    }

    // 6. Normal 200 VAR response continues to work with header auth
    {
        const sheets = {};
        const { sandbox, fetchCalls } = loadGasSandbox({
            geminiKey: CANARY_KEY,
            sheets,
            urlFetchHandler: () => ({
                getResponseCode: () => 200,
                getContentText: () =>
                    JSON.stringify({
                        candidates: [{
                            content: {
                                parts: [{
                                    text: JSON.stringify({
                                        accepted: false,
                                        reason: 'Player did not meet the transfer cutoff.',
                                        stat: '€15.0M Transfer',
                                    }),
                                }],
                            },
                        }],
                    }),
            }),
        });

        const output = sandbox.doPost({
            postData: {
                contents: JSON.stringify({
                    type: 'var_check',
                    gameId: 'top_transfers',
                    guess: 'Test Player',
                }),
            },
        });
        const parsed = JSON.parse(output.getContent());
        assert.strictEqual(fetchCalls.length, 1);
        assert.strictEqual(fetchCalls[0].opts.headers['x-goog-api-key'], CANARY_KEY);
        assert(!fetchCalls[0].url.includes(CANARY_KEY));
        assert.strictEqual(parsed.isError, false);
        assert.strictEqual(parsed.accepted, false);
        assert.strictEqual(parsed.reason, 'Player did not meet the transfer cutoff.');
        console.log('  ✓ Normal 200 VAR response works with x-goog-api-key header');
    }

    console.log('\n✅ All GAS VAR key header & error redaction tests passed!');
}

runTests();
