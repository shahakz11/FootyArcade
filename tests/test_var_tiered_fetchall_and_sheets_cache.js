'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createTrackedSheet(initialRows = [], { onRead = null, onWrite = null } = {}) {
    const rows = initialRows.map((r) => [...r]);
    const stats = {
        getLastColumnCalls: 0,
        getLastRowCalls: 0,
        row1HeaderReads: 0,
        getDataRangeCalls: 0,
        appendCalls: 0,
        readsBeforeLastAppend: 0,
        _readsSinceLastAppend: 0,
    };

    function recordRead(type) {
        stats._readsSinceLastAppend++;
        if (onRead) onRead(type);
    }

    function makeRange(startRow, startCol, numRows, numCols) {
        return {
            getValues() {
                if (startRow === 1 && numRows === 1) {
                    stats.row1HeaderReads++;
                }
                recordRead('range.getValues');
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
                if (onWrite) onWrite('range.setValue');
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
        stats,
        getLastRow: () => {
            stats.getLastRowCalls++;
            recordRead('getLastRow');
            return rows.length;
        },
        getLastColumn: () => {
            stats.getLastColumnCalls++;
            recordRead('getLastColumn');
            return rows.reduce((m, r) => Math.max(m, r.length), 0);
        },
        appendRow: (row) => {
            stats.readsBeforeLastAppend = stats._readsSinceLastAppend;
            stats._readsSinceLastAppend = 0;
            stats.appendCalls++;
            if (onWrite) onWrite('appendRow');
            rows.push([...row]);
        },
        getDataRange: () => ({
            getValues: () => {
                stats.getDataRangeCalls++;
                recordRead('getDataRange.getValues');
                return rows.map((r) => [...r]);
            },
        }),
        getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
        setFrozenRows: () => {},
    };
}

function createMockCache({ throwOnGet = false, throwOnPut = false, throwOnRemove = false } = {}) {
    const store = new Map();
    const ttls = new Map();
    return {
        store,
        ttls,
        get(key) {
            if (throwOnGet) throw new Error('Cache get failed');
            return store.has(key) ? store.get(key) : null;
        },
        put(key, value, ttl) {
            if (throwOnPut) throw new Error('Cache put failed');
            store.set(key, String(value));
            ttls.set(key, ttl);
        },
        remove(key) {
            if (throwOnRemove) throw new Error('Cache remove failed');
            store.delete(key);
            ttls.delete(key);
        },
        removeAll(keys) {
            if (throwOnRemove) throw new Error('Cache removeAll failed');
            for (const k of keys) {
                store.delete(k);
                ttls.delete(k);
            }
        },
    };
}

function makeGeminiOkResponse(payloadObj, extraPadding = '') {
    const body = {
        candidates: [{
            content: {
                parts: [{
                    text: JSON.stringify(payloadObj),
                }],
            },
        }],
    };
    if (extraPadding) {
        body.debugPadding = extraPadding;
    }
    return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify(body),
    };
}

function makeHttpErrorResponse(code, bodyText) {
    return {
        getResponseCode: () => code,
        getContentText: () => bodyText,
    };
}

function loadGasSandbox({
    sourceFile = path.join('gas', 'Code.js'),
    geminiKey = 'test-gemini-key',
    sheets = {},
    cache = null,
    fetchAllHandler = null,
    clock = null,
} = {}) {
    const gasCode = fs.readFileSync(path.join(REPO_ROOT, sourceFile), 'utf8');
    const mockCache = cache || createMockCache();
    const fetchAllCalls = [];
    const fetchCalls = [];
    const logs = [];
    const propStore = new Map([['GEMINI_API_KEY', geminiKey]]);

    const mockSpreadsheet = {
        getSheetByName: (name) => sheets[name] || null,
        insertSheet: (name) => {
            sheets[name] = createTrackedSheet([]);
            return sheets[name];
        },
    };

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Logger: {
            log: (msg) => { logs.push(String(msg)); },
        },
        CacheService: {
            getScriptCache: () => mockCache,
        },
        LockService: {
            getScriptLock: () => ({
                tryLock: () => true,
                releaseLock: () => {},
            }),
        },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: (k) => (propStore.has(k) ? propStore.get(k) : ''),
                setProperty: (k, v) => { propStore.set(k, String(v)); },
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
                fetchCalls.push({ url, opts });
                throw new Error('Unexpected sequential UrlFetchApp.fetch call when fetchAll is available');
            },
            fetchAll: (requests) => {
                fetchAllCalls.push(requests);
                if (fetchAllHandler) {
                    return fetchAllHandler(requests, fetchAllCalls.length);
                }
                return requests.map(() => makeGeminiOkResponse({
                    accepted: false,
                    reason: 'Default rejected verdict.',
                }));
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
    if (clock) {
        const vmDate = vm.runInContext('Date', sandbox);
        vmDate.now = () => clock.now;
    }
    vm.runInContext(gasCode, sandbox, { filename: sourceFile });
    return { sandbox, sheets, mockCache, fetchAllCalls, fetchCalls, logs };
}

function invokeVarCheck(sandbox, payload) {
    const out = sandbox.doPost({
        postData: {
            contents: JSON.stringify(Object.assign({ type: 'var_check' }, payload)),
        },
    });
    return JSON.parse(out.getContent());
}

function runTests() {
    console.log('=== Testing Tiered UrlFetchApp.fetchAll, Scoped Prompts, Sheets Caching & Telemetry ===');

    // 1. Parity & static verification of fetchAll / VAR_DEADLINE_MS
    {
        const codeJs = fs.readFileSync(path.join(REPO_ROOT, 'gas', 'Code.js'), 'utf8');
        const mirrorJs = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
        assert.strictEqual(codeJs, mirrorJs, 'gas/Code.js and google-apps-script.js must be byte-for-byte identical');
        assert(codeJs.includes('UrlFetchApp.fetchAll'), 'gas/Code.js must use UrlFetchApp.fetchAll');
        assert(codeJs.includes('var VAR_DEADLINE_MS = 22000;'), 'gas/Code.js must define named VAR_DEADLINE_MS constant');

        // Verify handleVarCheck body itself contains zero UrlFetchApp.fetch calls
        const handleStart = codeJs.indexOf('function handleVarCheck(');
        const handleEnd = codeJs.indexOf('function ensurePuzzleOverridesHeaders(');
        const handleBody = codeJs.slice(handleStart, handleEnd);
        assert(!handleBody.includes('UrlFetchApp.fetch('), 'handleVarCheck must not call UrlFetchApp.fetch directly');
        console.log('  ✓ gas/Code.js and google-apps-script.js are byte-identical and use UrlFetchApp.fetchAll + VAR_DEADLINE_MS');
    }

    // 2. Tier 1 parallel fetchAll: priority selection + zero-wait failover on 429 / 500 / invalid JSON
    {
        // 2a. Both Tier 1 models succeed -> primary (gemini-2.5-flash) selected in 1 batch
        const { sandbox, fetchAllCalls, fetchCalls, logs } = loadGasSandbox({
            fetchAllHandler: (requests) => {
                assert.strictEqual(requests.length, 2, 'Tier 1 must dispatch 2 models in one fetchAll batch');
                assert(requests[0].url.includes('gemini-2.5-flash:generateContent'));
                assert(requests[1].url.includes('gemini-2.5-flash-lite:generateContent'));
                for (const req of requests) {
                    assert.strictEqual(req.headers['x-goog-api-key'], 'test-gemini-key');
                    const body = JSON.parse(req.payload);
                    assert(Array.isArray(body.tools) && body.tools[0].googleSearch, 'Must enable googleSearch');
                }
                return [
                    makeGeminiOkResponse({ accepted: true, reason: 'Primary verdict', stat: '€80.0M Transfer', fee_amount: 80000000, year: '2022', from_club: 'Monaco', to_club: 'Real Madrid' }),
                    makeGeminiOkResponse({ accepted: false, reason: 'Secondary verdict' }),
                ];
            },
        });

        const res = invokeVarCheck(sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 10,
            theme: 'Real Madrid',
            guess: 'Aurelien Tchouameni',
            context: 'Cutoff fee is €30.0M',
            visitorId: 'v-1',
        });
        assert.strictEqual(res.status, 'success');
        assert.strictEqual(res.accepted, true);
        assert.strictEqual(res.reason, 'Primary verdict');
        assert.strictEqual(fetchAllCalls.length, 1, 'Primary success must require only 1 fetchAll batch');
        assert.strictEqual(fetchCalls.length, 0, 'Must perform 0 sequential UrlFetchApp.fetch calls');

        // Verify exact 15-field HTTP response schema
        const expectedKeys = [
            'status', 'accepted', 'reason', 'stat', 'fee_amount', 'year',
            'from_club', 'to_club', 'goals', 'club', 'appearances',
            'nationality', 'table_number', 'table_numbers', 'isError',
        ];
        assert.deepStrictEqual(Object.keys(res).sort(), expectedKeys.sort(), 'HTTP JSON response contract must remain exact');

        // Verify structured timing telemetry log
        const timingLog = logs.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
            .find((obj) => obj && obj.event === 'var_check_timing');
        assert(timingLog, 'Expected var_check_timing log entry');
        assert.strictEqual(timingLog.tierUsed, 1);
        assert.strictEqual(timingLog.modelUsed, 'gemini-2.5-flash (Search Grounded)');
        assert.strictEqual(typeof timingLog.llmElapsedMs, 'number');
        assert.strictEqual(typeof timingLog.sheetsElapsedMs, 'number');
        assert.strictEqual(typeof timingLog.totalElapsedMs, 'number');

        // 2b. Primary returns 429, secondary returns valid JSON -> zero extra round trips!
        const failoverCases = [
            { name: 'HTTP 429', primaryRes: makeHttpErrorResponse(429, 'Rate limit exceeded') },
            { name: 'HTTP 500', primaryRes: makeHttpErrorResponse(500, 'Internal error') },
            { name: 'Invalid JSON', primaryRes: { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not valid json at all' }] } }] }) } },
        ];
        for (const fc of failoverCases) {
            const env = loadGasSandbox({
                fetchAllHandler: () => [
                    fc.primaryRes,
                    makeGeminiOkResponse({ accepted: true, reason: `Recovered via secondary after ${fc.name}`, goals: 15, stat: '15 Goals' }),
                ],
            });
            const fRes = invokeVarCheck(env.sandbox, {
                gameId: 'top_scorers',
                puzzleNum: 7,
                theme: 'Champions League 2023/24',
                guess: 'Harry Kane',
                context: 'Cutoff is 8 goals',
                visitorId: 'v-failover',
            });
            assert.strictEqual(fRes.accepted, true, `Expected secondary recovery on ${fc.name}`);
            assert.strictEqual(fRes.isError, false);
            assert.strictEqual(env.fetchAllCalls.length, 1, `Failover on ${fc.name} must require 0 extra fetchAll batches`);
            assert.strictEqual(env.fetchCalls.length, 0);
        }
        console.log('  ✓ Tier 1 fetchAll selects priority verdict and fails over on 429/500/invalid JSON with 0 extra round trips');
    }

    // 3. Tier 2 bounded fallback & VAR_DEADLINE_MS guard
    {
        // 3a. Both Tier 1 models fail under deadline -> Tier 2 runs and recovers in batch #2
        const clock = { now: 1000000 };
        const env = loadGasSandbox({
            clock,
            fetchAllHandler: (_requests, batchNum) => {
                clock.now += 4000; // 4s per batch (< 22s deadline)
                if (batchNum === 1) {
                    return [
                        makeHttpErrorResponse(429, 'Quota exhausted'),
                        makeHttpErrorResponse(500, 'Backend error'),
                    ];
                }
                return [
                    makeGeminiOkResponse({ accepted: false, reason: 'Verified rejection in Tier 2' }),
                    makeHttpErrorResponse(500, 'Ignored'),
                ];
            },
        });
        const res = invokeVarCheck(env.sandbox, {
            gameId: 'player_chain',
            puzzleNum: 4,
            theme: 'Arsenal & Chelsea',
            guess: 'Olivier Giroud',
            context: 'Must have played for Arsenal & Chelsea',
            visitorId: 'v-tier2',
        });
        assert.strictEqual(res.isError, false);
        assert.strictEqual(res.reason, 'Verified rejection in Tier 2');
        assert.strictEqual(env.fetchAllCalls.length, 2, 'Should run exactly 2 bounded tiers when Tier 1 fails under deadline');
        const t2Log = env.logs.map((l) => JSON.parse(l)).find((o) => o.event === 'var_check_timing');
        assert.strictEqual(t2Log.tierUsed, 2);

        // 3b. Tier 1 takes >= VAR_DEADLINE_MS (22s) -> Tier 2 is skipped immediately
        const slowClock = { now: 2000000 };
        const slowEnv = loadGasSandbox({
            clock: slowClock,
            fetchAllHandler: () => {
                slowClock.now += 22500; // exceeds 22,000 ms deadline
                return [
                    makeHttpErrorResponse(500, 'Timeout'),
                    makeHttpErrorResponse(500, 'Timeout'),
                ];
            },
        });
        const slowRes = invokeVarCheck(slowEnv.sandbox, {
            gameId: 'player_chain',
            puzzleNum: 5,
            theme: 'Arsenal & Chelsea',
            guess: 'Cesc Fabregas',
            visitorId: 'v-slow',
        });
        assert.strictEqual(slowRes.isError, true);
        assert.strictEqual(slowEnv.fetchAllCalls.length, 1, 'Tier 2 must be skipped once VAR_DEADLINE_MS is reached');
        console.log('  ✓ Tier 2 recovers when Tier 1 fails under VAR_DEADLINE_MS and aborts cleanly at 22s deadline');
    }

    // 4. Scoped prompt builder sends only active gameId criteria and reduces prompt size
    {
        const { sandbox } = loadGasSandbox();
        const games = [
            { id: 'top_transfers', mustHave: 'RECORD SIGNINGS / INCOMING ARRIVALS', mustNotHave: "For 'anyone_but':" },
            { id: 'top_scorers', mustHave: "For 'top_scorers':", mustNotHave: 'RECORD SIGNINGS / INCOMING ARRIVALS' },
            { id: 'player_chain', mustHave: "For 'player_chain':", mustNotHave: "For 'this_and_that':" },
            { id: 'passport_fc', mustHave: "For 'passport_fc':", mustNotHave: "For 'club_connect':" },
            { id: 'transfer_destination', mustHave: "For 'transfer_destination':", mustNotHave: "For 'passport_fc':" },
            { id: 'club_connect', mustHave: "For 'club_connect':", mustNotHave: "For 'player_chain':" },
            { id: 'anyone_but', mustHave: "- For 'anyone_but':", mustNotHave: "- For 'top_scorers':" },
            { id: 'this_and_that', mustHave: "For 'this_and_that':", mustNotHave: "For 'anyone_but':" },
        ];
        for (const g of games) {
            const p = sandbox.buildVarPrompt(g.id, 'Test Theme', 'Test Player', 'Test Context');
            assert(p.includes('DEFAULT TO REJECT'), `${g.id}: missing DEFAULT TO REJECT`);
            assert(p.includes('ZERO HALLUCINATION POLICY'), `${g.id}: missing ZERO HALLUCINATION POLICY`);
            assert(p.includes('STRICT NUMERIC THRESHOLD ENFORCEMENT'), `${g.id}: missing STRICT NUMERIC THRESHOLD ENFORCEMENT`);
            assert(p.includes('OUTPUT SCHEMA:'), `${g.id}: missing OUTPUT SCHEMA`);
            assert(p.includes(g.mustHave), `${g.id}: missing its own criteria block`);
            assert(!p.includes(g.mustNotHave), `${g.id}: leaked unrelated game criteria block`);
            assert(p.length < 4500, `${g.id}: expected scoped prompt < 4500 chars, got ${p.length}`);
        }
        console.log('  ✓ Scoped buildVarPrompt includes only active gameId criteria while preserving shared rules & schema');
    }

    // 5. Warm CacheService hits: 0 Sheets read RPCs before appending + duplicate suppression + graceful fallback
    {
        const varHeaders = [
            'Timestamp', 'Visitor ID', 'Session ID', 'Game ID', 'Puzzle Number', 'Puzzle ID',
            'Theme', 'Guessed Player', 'Decision', 'Reason', 'Stat', 'Fee Amount', 'Year',
            'From Club', 'To Club', 'Goals', 'Appearances', 'Nationality', 'Model Used',
            'Prompt Sent to AI', 'Full AI Response (Raw JSON)', 'Full Request Payload',
            'Error / Exception Details', 'URL',
        ];
        const ovHeaders = [
            'Timestamp', 'Game ID', 'Puzzle Number', 'Player Name', 'Stat', 'Fee Amount',
            'Year', 'From Club', 'To Club', 'Goals', 'Reason', 'Status',
        ];
        const varSheet = createTrackedSheet([varHeaders]);
        const ovSheet = createTrackedSheet([
            ovHeaders,
            ['2026-12-15T00:00:00Z', 'top_transfers', 10, 'Zinedine Zidane', '€77.5M', 77500000, '2001', 'Juventus', 'Real Madrid', 0, 'Verified', 'Approved'],
        ]);

        const { sandbox, mockCache } = loadGasSandbox({
            sheets: { 'VAR Reviews': varSheet, 'Puzzle Overrides': ovSheet },
            fetchAllHandler: (requests) => requests.map(() => makeGeminiOkResponse({
                accepted: true,
                reason: 'Verified transfer record.',
                stat: '€100.0M Transfer',
                fee_amount: 100000000,
                year: '2019',
                from_club: 'Chelsea',
                to_club: 'Real Madrid',
            })),
        });

        // Cold accepted appeal #1 warms VAR Reviews headers, Puzzle Overrides headers, and override_keys_v1
        const coldRes = invokeVarCheck(sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 10,
            puzzleId: 'tt-10',
            theme: 'Real Madrid',
            guess: 'Eden Hazard',
            context: 'Cutoff fee is €30.0M',
            visitorId: 'v-cold',
        });
        assert.strictEqual(coldRes.accepted, true);
        assert.strictEqual(mockCache.ttls.get('sheet_headers_v1_var_reviews'), 21600);
        assert.strictEqual(mockCache.ttls.get('sheet_headers_v1_puzzle_overrides'), 21600);
        assert.strictEqual(mockCache.ttls.get('override_keys_v1'), 21600);

        // Warm accepted appeal #2 (new player): MUST perform 0 Sheets read RPCs before appending!
        varSheet.stats._readsSinceLastAppend = 0;
        ovSheet.stats._readsSinceLastAppend = 0;
        const varLastColBefore = varSheet.stats.getLastColumnCalls;
        const varRow1Before = varSheet.stats.row1HeaderReads;
        const ovLastColBefore = ovSheet.stats.getLastColumnCalls;
        const ovRow1Before = ovSheet.stats.row1HeaderReads;
        const ovScanBefore = ovSheet.stats.getDataRangeCalls;

        const warmRes = invokeVarCheck(sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 10,
            puzzleId: 'tt-10',
            theme: 'Real Madrid',
            guess: 'Gareth Bale',
            context: 'Cutoff fee is €30.0M',
            visitorId: 'v-warm-1',
        });
        assert.strictEqual(warmRes.accepted, true);
        assert.strictEqual(varSheet.stats.getLastColumnCalls - varLastColBefore, 0, 'Warm VAR Reviews must skip getLastColumn()');
        assert.strictEqual(varSheet.stats.row1HeaderReads - varRow1Before, 0, 'Warm VAR Reviews must skip Row 1 getValues()');
        assert.strictEqual(varSheet.stats.readsBeforeLastAppend, 0, 'Warm VAR Reviews must perform 0 read RPCs before appendRow');
        assert.strictEqual(ovSheet.stats.getLastColumnCalls - ovLastColBefore, 0, 'Warm Puzzle Overrides must skip getLastColumn()');
        assert.strictEqual(ovSheet.stats.row1HeaderReads - ovRow1Before, 0, 'Warm Puzzle Overrides must skip Row 1 getValues()');
        assert.strictEqual(ovSheet.stats.getDataRangeCalls - ovScanBefore, 0, 'Warm Puzzle Overrides must skip getDataRange().getValues()');
        assert.strictEqual(ovSheet.stats.readsBeforeLastAppend, 0, 'Warm Puzzle Overrides must perform 0 read RPCs before appendRow');

        // Duplicate accepted appeal (same player, different case, puzzleId=0 so ruling cache doesn't short-circuit):
        // Hits override_keys_v1 -> 0 getDataRange reads AND 0 duplicate appendRow writes!
        const ovAppendsBeforeDup = ovSheet.stats.appendCalls;
        const ovScansBeforeDup = ovSheet.stats.getDataRangeCalls;
        const dupRes = invokeVarCheck(sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 10,
            puzzleId: 0,
            theme: 'Real Madrid',
            guess: 'gareth bale',
            context: 'Cutoff fee is €30.0M',
            visitorId: 'v-warm-2',
        });
        assert.strictEqual(dupRes.accepted, true);
        assert.strictEqual(ovSheet.stats.getDataRangeCalls - ovScansBeforeDup, 0, 'Duplicate override check must hit CacheService');
        assert.strictEqual(ovSheet.stats.appendCalls - ovAppendsBeforeDup, 0, 'Duplicate override must not be appended twice');

        // CacheService failure degrades gracefully to live Sheets reads
        const failEnv = loadGasSandbox({
            sheets: { 'VAR Reviews': createTrackedSheet([varHeaders]), 'Puzzle Overrides': createTrackedSheet([ovHeaders]) },
            cache: createMockCache({ throwOnGet: true, throwOnPut: true, throwOnRemove: true }),
            fetchAllHandler: (requests) => requests.map(() => makeGeminiOkResponse({ accepted: true, reason: 'OK' })),
        });
        // Direct check of ensureVarReviewsHeaders & ensurePuzzleOverridesHeaders under failing cache
        const fallbackHeaders = failEnv.sandbox.ensureVarReviewsHeaders(failEnv.sheets['VAR Reviews']);
        assert.strictEqual(fallbackHeaders.length, 24);
        const fallbackStatusIdx = failEnv.sandbox.ensurePuzzleOverridesHeaders(failEnv.sheets['Puzzle Overrides']);
        assert.strictEqual(fallbackStatusIdx, 11);
        console.log('  ✓ Warm appeals hit CacheService with 0 Sheets read RPCs before appending and deduplicate overrides safely');
    }

    // 6. Oversized rawResponse & requestPayload truncation + 24 columns + secret redaction
    {
        const CANARY_KEY = 'CANARY_SUPER_SECRET_KEY_12345';
        const varSheet = createTrackedSheet([]);
        const { sandbox } = loadGasSandbox({
            geminiKey: CANARY_KEY,
            sheets: { 'VAR Reviews': varSheet },
            fetchAllHandler: (requests) => requests.map(() => makeGeminiOkResponse(
                { accepted: false, reason: 'Rejected' },
                'X'.repeat(15000) + CANARY_KEY + 'Y'.repeat(5000)
            )),
        });

        const res = invokeVarCheck(sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 1,
            theme: 'Real Madrid',
            guess: 'Test Player',
            extraBlob: 'Z'.repeat(8000),
            visitorId: 'v-trunc',
        });
        assert.strictEqual(res.status, 'success');
        assert.strictEqual(varSheet._rows[0].length, 24, 'VAR Reviews must preserve all 24 header columns');
        assert.strictEqual(varSheet._rows[1].length, 24, 'VAR Reviews data row must preserve all 24 columns');

        const rawRespCell = String(varSheet._rows[1][20]);
        const reqPayloadCell = String(varSheet._rows[1][21]);
        assert(rawRespCell.length <= 8000, `rawResponse must be capped at <= 8000 chars, got ${rawRespCell.length}`);
        assert(rawRespCell.endsWith('...[TRUNCATED]'), 'Oversized rawResponse must end with ...[TRUNCATED]');
        assert(!rawRespCell.includes(CANARY_KEY), 'Redaction must run before truncation so key never leaks');
        assert(reqPayloadCell.length <= 4000, `requestPayload must be capped at <= 4000 chars, got ${reqPayloadCell.length}`);
        assert(reqPayloadCell.endsWith('...[TRUNCATED]'), 'Oversized requestPayload must end with ...[TRUNCATED]');
        console.log('  ✓ Oversized rawResponse and requestPayload are truncated safely while keeping all 24 columns intact');
    }

    // 7. Deterministic programmatic cutoff rejections preserved for top_transfers & top_scorers
    {
        // 7a. top_transfers fee below cutoff
        const tEnv = loadGasSandbox({
            fetchAllHandler: (requests) => requests.map(() => makeGeminiOkResponse({
                accepted: true,
                reason: 'Signed for €17.5M.',
                stat: '€17.5M Transfer',
                fee_amount: 17500000,
                year: '2021',
                from_club: 'Club A',
                to_club: 'Real Madrid',
            })),
        });
        const tRes = invokeVarCheck(tEnv.sandbox, {
            gameId: 'top_transfers',
            puzzleNum: 12,
            theme: 'Real Madrid',
            guess: 'Below Cutoff Player',
            context: '10th-place cutoff fee is €23.0M',
            visitorId: 'v-cutoff-1',
        });
        assert.strictEqual(tRes.accepted, false, 'top_transfers fee below cutoff must be rejected deterministically');
        assert(tRes.reason.includes('17.5M') && tRes.reason.includes('23.0M'));

        // 7b. top_scorers goals below cutoff
        const sEnv = loadGasSandbox({
            fetchAllHandler: (requests) => requests.map(() => makeGeminiOkResponse({
                accepted: true,
                reason: 'Scored 9 goals.',
                stat: '9 Goals',
                goals: 9,
            })),
        });
        const sRes = invokeVarCheck(sEnv.sandbox, {
            gameId: 'top_scorers',
            puzzleNum: 12,
            theme: 'Premier League 2022/23',
            guess: 'Below Cutoff Scorer',
            context: '10th-place cutoff is 12 goals',
            visitorId: 'v-cutoff-2',
        });
        assert.strictEqual(sRes.accepted, false, 'top_scorers goals below cutoff must be rejected deterministically');
        assert(sRes.reason.includes('9 goals') && sRes.reason.includes('12 goals'));
        console.log('  ✓ Deterministic cutoff rejections preserved for top_transfers and top_scorers');
    }

    // 8. Reproducible Before-vs-After Latency Benchmark
    {
        const LATENCY = {
            geminiPrimaryOkMs: 3200,
            geminiSecondaryOkMs: 2400,
            gemini429Ms: 900,
            gemini500Ms: 1100,
            sheetsReadRpcMs: 350,
            sheetsWriteRpcMs: 350,
        };

        const varHeaders = [
            'Timestamp', 'Visitor ID', 'Session ID', 'Game ID', 'Puzzle Number', 'Puzzle ID',
            'Theme', 'Guessed Player', 'Decision', 'Reason', 'Stat', 'Fee Amount', 'Year',
            'From Club', 'To Club', 'Goals', 'Appearances', 'Nationality', 'Model Used',
            'Prompt Sent to AI', 'Full AI Response (Raw JSON)', 'Full Request Payload',
            'Error / Exception Details', 'URL',
        ];
        const ovHeaders = [
            'Timestamp', 'Game ID', 'Puzzle Number', 'Player Name', 'Stat', 'Fee Amount',
            'Year', 'From Club', 'To Club', 'Goals', 'Reason', 'Status',
        ];

        const clock = { now: 5000000 };
        const varSheet = createTrackedSheet([varHeaders], {
            onRead: () => { clock.now += LATENCY.sheetsReadRpcMs; },
            onWrite: () => { clock.now += LATENCY.sheetsWriteRpcMs; },
        });
        const ovSheet = createTrackedSheet([ovHeaders], {
            onRead: () => { clock.now += LATENCY.sheetsReadRpcMs; },
            onWrite: () => { clock.now += LATENCY.sheetsWriteRpcMs; },
        });

        let scenario = 'warmup';
        const { sandbox, logs } = loadGasSandbox({
            clock,
            sheets: { 'VAR Reviews': varSheet, 'Puzzle Overrides': ovSheet },
            fetchAllHandler: (_requests, batchNum) => {
                if (scenario === 'warmup' || scenario === 'warm_primary_ok') {
                    // fetchAll waits for max(primary, secondary)
                    clock.now += Math.max(LATENCY.geminiPrimaryOkMs, LATENCY.geminiSecondaryOkMs);
                    return [
                        makeGeminiOkResponse({ accepted: true, reason: 'Verified', stat: '€80M', fee_amount: 80000000 }),
                        makeGeminiOkResponse({ accepted: true, reason: 'Verified', stat: '€80M', fee_amount: 80000000 }),
                    ];
                }
                if (scenario === 'primary_429_failover') {
                    // Primary returns 429 in 900ms, secondary returns 200 in 2400ms -> fetchAll finishes in 2400ms
                    clock.now += Math.max(LATENCY.gemini429Ms, LATENCY.geminiSecondaryOkMs);
                    return [
                        makeHttpErrorResponse(429, 'Rate limited'),
                        makeGeminiOkResponse({ accepted: false, reason: 'Verified rejection' }),
                    ];
                }
                if (scenario === 'tier1_outage_tier2_recovery') {
                    if (batchNum === 1 || (batchNum % 2 === 1)) {
                        clock.now += Math.max(LATENCY.gemini429Ms, LATENCY.gemini500Ms);
                        return [
                            makeHttpErrorResponse(429, 'Rate limited'),
                            makeHttpErrorResponse(500, 'Transient 500'),
                        ];
                    }
                    clock.now += Math.max(LATENCY.geminiSecondaryOkMs, LATENCY.geminiPrimaryOkMs);
                    return [
                        makeGeminiOkResponse({ accepted: false, reason: 'Recovered in Tier 2' }),
                        makeGeminiOkResponse({ accepted: false, reason: 'Recovered in Tier 2' }),
                    ];
                }
                return [];
            },
        });

        const getLastTiming = () => {
            for (let i = logs.length - 1; i >= 0; i--) {
                try {
                    const obj = JSON.parse(logs[i]);
                    if (obj && obj.event === 'var_check_timing') return obj;
                } catch (_) {}
            }
            return null;
        };

        // Warm up caches
        scenario = 'warmup';
        invokeVarCheck(sandbox, {
            gameId: 'top_transfers', puzzleNum: 1, puzzleId: 'b-1',
            theme: 'Real Madrid', guess: 'Warmup Player', context: 'Cutoff fee is €30M', visitorId: 'bench-0',
        });

        // Benchmark 1: Warm accepted appeal (primary OK)
        scenario = 'warm_primary_ok';
        invokeVarCheck(sandbox, {
            gameId: 'top_transfers', puzzleNum: 1, puzzleId: 'b-2',
            theme: 'Real Madrid', guess: 'Eden Hazard', context: 'Cutoff fee is €30M', visitorId: 'bench-1',
        });
        const afterPrimaryOk = getLastTiming();
        // Legacy baseline: primary LLM (3200ms) + 2 VAR header reads + 1 VAR write + 2 OV header reads + 1 OV scan + 1 OV getLastRow + 1 OV write
        const beforePrimaryOkMs = LATENCY.geminiPrimaryOkMs + 6 * LATENCY.sheetsReadRpcMs + 2 * LATENCY.sheetsWriteRpcMs;

        // Benchmark 2: Primary 429 failover to secondary (rejected appeal)
        scenario = 'primary_429_failover';
        invokeVarCheck(sandbox, {
            gameId: 'top_scorers', puzzleNum: 2, puzzleId: 'b-3',
            theme: 'Champions League 2023/24', guess: 'Test Failover', context: 'Cutoff is 8 goals', visitorId: 'bench-2',
        });
        const afterFailover = getLastTiming();
        // Legacy baseline: primary 429 (900ms) + secondary (2400ms) sequential + 2 VAR header reads + 1 VAR write
        const beforeFailoverMs = LATENCY.gemini429Ms + LATENCY.geminiSecondaryOkMs + 2 * LATENCY.sheetsReadRpcMs + LATENCY.sheetsWriteRpcMs;

        // Benchmark 3: Full Tier 1 outage -> Tier 2 recovery
        const bench3Clock = { now: 6000000 };
        const bench3VarSheet = createTrackedSheet([varHeaders], {
            onRead: () => { bench3Clock.now += LATENCY.sheetsReadRpcMs; },
            onWrite: () => { bench3Clock.now += LATENCY.sheetsWriteRpcMs; },
        });
        const b3 = loadGasSandbox({
            clock: bench3Clock,
            sheets: { 'VAR Reviews': bench3VarSheet },
            fetchAllHandler: (_requests, batchNum) => {
                if (batchNum === 1) {
                    bench3Clock.now += Math.max(LATENCY.gemini429Ms, LATENCY.gemini500Ms);
                    return [makeHttpErrorResponse(429, '429'), makeHttpErrorResponse(500, '500')];
                }
                bench3Clock.now += Math.max(LATENCY.geminiSecondaryOkMs, LATENCY.geminiPrimaryOkMs);
                return [makeGeminiOkResponse({ accepted: false, reason: 'Tier 2 ok' }), makeHttpErrorResponse(500, '500')];
            },
        });
        // Warm VAR Reviews headers first
        b3.sandbox.ensureVarReviewsHeaders(bench3VarSheet);
        invokeVarCheck(b3.sandbox, {
            gameId: 'player_chain', puzzleNum: 3, puzzleId: 'b-4',
            theme: 'Arsenal & Chelsea', guess: 'Test Recovery', visitorId: 'bench-3',
        });
        const afterTier2 = b3.logs.map((l) => JSON.parse(l)).find((o) => o.event === 'var_check_timing');
        // Legacy 11-step sequential waterfall under 22s deadline would burn through retries sequentially
        const legacyMultiFailoverMs = 11 * 2000; // 22,000 ms deadline cutoff

        assert(afterPrimaryOk.totalElapsedMs < beforePrimaryOkMs, 'Warm accepted appeal must be faster than baseline');
        assert(afterFailover.totalElapsedMs < beforeFailoverMs, 'Primary 429 failover must be faster than sequential baseline');
        assert(afterTier2.totalElapsedMs < legacyMultiFailoverMs, 'Tier 2 recovery must finish well under 22s deadline');

        const promptLenTopScorers = sandbox.buildVarPrompt('top_scorers', 'CL 2023/24', 'Harry Kane', 'Cutoff is 8 goals').length;
        const promptLenPlayerChain = sandbox.buildVarPrompt('player_chain', 'Arsenal & Chelsea', 'Giroud', 'Clubs').length;
        const promptLenTopTransfers = sandbox.buildVarPrompt('top_transfers', 'Real Madrid', 'Hazard', 'Cutoff €30M').length;

        console.log('\n--- Before vs After VAR Benchmark Summary ---');
        console.log(`  Peak sequential LLM round trips       | 11 sequential -> <= 2 parallel fetchAll tiers`);
        console.log(`  Warm accepted appeal (total latency)  | ${beforePrimaryOkMs} ms -> ${afterPrimaryOk.totalElapsedMs} ms (-${Math.round((1 - afterPrimaryOk.totalElapsedMs / beforePrimaryOkMs) * 100)}%)`);
        console.log(`  Primary 429 failover (total latency)  | ${beforeFailoverMs} ms -> ${afterFailover.totalElapsedMs} ms (-${Math.round((1 - afterFailover.totalElapsedMs / beforeFailoverMs) * 100)}%)`);
        console.log(`  Multi-model failover recovery         | ${legacyMultiFailoverMs} ms (22s cutoff) -> ${afterTier2.totalElapsedMs} ms (Tier ${afterTier2.tierUsed})`);
        console.log(`  Warm Sheets read RPCs before append   | 5-6 RPCs -> 0 RPCs (-100%)`);
        console.log(`  Prompt size (legacy 6,252 chars)      | top_scorers=${promptLenTopScorers}, player_chain=${promptLenPlayerChain}, top_transfers=${promptLenTopTransfers}`);
    }

    console.log('\n✅ All tiered fetchAll, scoped prompt, Sheets caching & telemetry tests passed!');
}

runTests();
