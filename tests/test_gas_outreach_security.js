'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(name, initialRows = []) {
    const rows = initialRows.map((r) => [...r]);

    function makeRange(startRow, startCol, numRows, numCols) {
        return {
            getValue() {
                const row = rows[startRow - 1] || [];
                return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
            },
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
            setHorizontalAlignment() { return this; },
            setDataValidation() { return this; },
        };
    }

    return {
        _name: name,
        _rows: rows,
        _appendedRows: [],
        getName: () => name,
        clear: () => { rows.length = 0; },
        getLastRow: () => rows.length,
        getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
        appendRow: (row) => {
            const copy = [...row];
            rows.push(copy);
            return copy;
        },
        getDataRange: () => ({
            getValues: () => rows.map((r) => [...r]),
        }),
        getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
        setFrozenRows: () => {},
        setColumnWidth: () => {},
    };
}

function loadOutreachSandbox({
    apiToken = '',
    sheets = {},
    activeSheetName = null,
    urlFetchHandler = null,
    gmailThreads = [],
} = {}) {
    const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
    const fetchedUrls = [];
    const fetchCalls = [];
    const gmailQueries = [];
    const sentEmails = [];
    const appendedRows = [];

    function wrapSheet(sheet) {
        if (sheet._wrapped) return sheet;
        const origAppend = sheet.appendRow;
        sheet.appendRow = (row) => {
            appendedRows.push({ sheet: sheet.getName(), row: [...row] });
            return origAppend(row);
        };
        sheet._wrapped = true;
        return sheet;
    }

    Object.keys(sheets).forEach((k) => wrapSheet(sheets[k]));

    const mockSpreadsheet = {
        getSheetByName: (name) => sheets[name] || null,
        getActiveSheet: () => {
            if (activeSheetName && sheets[activeSheetName]) return sheets[activeSheetName];
            const first = Object.keys(sheets)[0];
            return first ? sheets[first] : null;
        },
        insertSheet: (name) => {
            sheets[name] = wrapSheet(createMockSheet(name, []));
            return sheets[name];
        },
    };

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Logger: { log: () => {} },
        Utilities: { sleep: () => {} },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: (key) => (key === 'OUTREACH_API_TOKEN' ? apiToken : null),
            }),
        },
        SpreadsheetApp: {
            getActiveSpreadsheet: () => mockSpreadsheet,
            openById: () => mockSpreadsheet,
            newDataValidation: () => ({
                requireValueInList() { return this; },
                build() { return {}; },
            }),
        },
        UrlFetchApp: {
            fetch: (url, opts) => {
                fetchedUrls.push(String(url));
                fetchCalls.push({ url: String(url), opts: opts || {} });
                if (urlFetchHandler) return urlFetchHandler(url, opts);
                return {
                    getResponseCode: () => 200,
                    getContentText: () => '<html><title>Inert Target</title><body>contact@inert-target.example</body></html>',
                };
            },
        },
        GmailApp: {
            search: (query) => {
                gmailQueries.push(query);
                return gmailThreads;
            },
            sendEmail: (recipient, subject, body, opts) => {
                sentEmails.push({ recipient, subject, body, opts });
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
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'gas_outreach/Code.js' });

    return { sandbox, sheets, fetchedUrls, fetchCalls, gmailQueries, sentEmails, appendedRows };
}

function runTests() {
    console.log('=== Testing GAS Outreach Web App Auth, Domain Validation & Sanitization ===');

    const VALID_TOKEN = 'test-outreach-secret-token-9f8e7d6c';

    // 1. Exact acceptance criteria proof: unauthenticated doPost & doGet trigger zero side effects
    {
        const { sandbox, fetchedUrls, gmailQueries, appendedRows } = loadOutreachSandbox({
            apiToken: VALID_TOKEN,
        });

        const postOutput = sandbox.doPost({
            parameter: {},
            postData: {
                contents: JSON.stringify({
                    action: 'prospect_domain',
                    domain: 'inert-target.example',
                    isSpanish: false,
                }),
            },
        });
        const getOutput = sandbox.doGet({ parameter: { action: 'bounces' } });

        const postJson = JSON.parse(postOutput.getContent());
        const getJson = JSON.parse(getOutput.getContent());

        assert.strictEqual(postJson.status, 'unauthorized', 'Unauthenticated doPost must return unauthorized');
        assert.strictEqual(getJson.status, 'unauthorized', 'Unauthenticated doGet must return unauthorized');
        assert.strictEqual(fetchedUrls.length, 0, 'Unauthenticated doPost must trigger zero UrlFetchApp.fetch calls');
        assert.strictEqual(appendedRows.length, 0, 'Unauthenticated doPost must append zero sheet rows');
        assert.strictEqual(gmailQueries.length, 0, 'Unauthenticated doGet must trigger zero GmailApp.search calls');
        console.log('  ✓ Unauthenticated doPost and doGet return unauthorized with zero side effects');
    }

    // 2. Fail closed when OUTREACH_API_TOKEN is unset, empty, or mismatched (including doPost fallthrough)
    {
        const { sandbox, fetchedUrls, gmailQueries, appendedRows } = loadOutreachSandbox({
            apiToken: '',
        });

        const res1 = JSON.parse(sandbox.doPost({
            parameter: { token: '' },
            postData: { contents: JSON.stringify({ action: 'prospect_domain', domain: 'inert-target.example', token: '' }) },
        }).getContent());
        const res2 = JSON.parse(sandbox.doGet({ parameter: { action: 'setup_es', token: 'anything' } }).getContent());
        const res3 = JSON.parse(sandbox.doPost({
            parameter: {},
            postData: { contents: JSON.stringify({ action: 'bounces' }) },
        }).getContent());

        assert.strictEqual(res1.status, 'unauthorized');
        assert.strictEqual(res2.status, 'unauthorized');
        assert.strictEqual(res3.status, 'unauthorized');
        assert.strictEqual(fetchedUrls.length, 0);
        assert.strictEqual(appendedRows.length, 0);
        assert.strictEqual(gmailQueries.length, 0);

        // Wrong token when secret IS configured
        const { sandbox: sb2, fetchedUrls: f2, gmailQueries: g2 } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
        const wrongPost = JSON.parse(sb2.doPost({
            parameter: {},
            postData: { contents: JSON.stringify({ action: 'prospect_domain', domain: 'inert-target.example', token: 'wrong-token' }) },
        }).getContent());
        const wrongGet = JSON.parse(sb2.doGet({ parameter: { action: 'setup_en', token: VALID_TOKEN + 'x' } }).getContent());

        assert.strictEqual(wrongPost.status, 'unauthorized');
        assert.strictEqual(wrongGet.status, 'unauthorized');
        assert.strictEqual(f2.length, 0);
        assert.strictEqual(g2.length, 0);
        console.log('  ✓ Fails closed when OUTREACH_API_TOKEN is unset or mismatched');
    }

    // 3. Authenticated doPost rejects IP literals, credentials, ports, query/fragments, local/internal hosts
    {
        const invalidDomains = [
            '169.254.169.254',
            'http://169.254.169.254/latest/meta-data',
            '127.0.0.1',
            '[::1]',
            '::1',
            'user@evil.example:8080',
            'user@evil.example',
            'evil.example:8080',
            'evil.example?foo=bar',
            'evil.example#frag',
            'evil.example/path',
            'evil .example',
            'localhost',
            'sub.localhost',
            'printer.local',
            'metadata.google.internal',
            'router.lan',
            'host.localdomain',
            'host.home.arpa',
            '',
            '   ',
        ];

        for (const badDomain of invalidDomains) {
            const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
            const out = JSON.parse(sandbox.doPost({
                parameter: {},
                postData: {
                    contents: JSON.stringify({
                        action: 'prospect_domain',
                        domain: badDomain,
                        isSpanish: false,
                        token: VALID_TOKEN,
                    }),
                },
            }).getContent());

            assert.strictEqual(out.status, 'error', `Expected error for invalid domain: ${JSON.stringify(badDomain)}`);
            assert.strictEqual(fetchedUrls.length, 0, `Expected 0 fetches for invalid domain: ${JSON.stringify(badDomain)}`);
            assert.strictEqual(appendedRows.length, 0, `Expected 0 sheet writes for invalid domain: ${JSON.stringify(badDomain)}`);
        }
        console.log(`  ✓ Authenticated doPost rejects all ${invalidDomains.length} invalid/SSRF domains before UrlFetchApp.fetch`);
    }

    // 4. Authenticated doPost with valid public domain: followRedirects: false, PENDING_REVIEW status, formula sanitization
    {
        const headers = [
            'Status', 'Company / Entity', 'Category', 'Recipient Email',
            'Fallback Channel', 'Fallback URL / Handle', 'Subject', 'Email Body',
            'Sent Timestamp', 'Notes / Log',
        ];
        const sheets = {
            'Outreach - English': createMockSheet('Outreach - English', [headers]),
        };

        const { sandbox, fetchCalls, appendedRows, sentEmails } = loadOutreachSandbox({
            apiToken: VALID_TOKEN,
            sheets,
            activeSheetName: 'Outreach - English',
            urlFetchHandler: () => ({
                getResponseCode: () => 200,
                getContentText: () =>
                    '<html><title>=HYPERLINK("http://evil.test","Click")</title>' +
                    '<body>Contact us at +contact@inert-target.example</body></html>',
            }),
        });

        const out = JSON.parse(sandbox.doPost({
            parameter: {},
            postData: {
                contents: JSON.stringify({
                    action: 'prospect_domain',
                    domain: 'https://www.Inert-Target.example/',
                    isSpanish: false,
                    token: VALID_TOKEN,
                }),
            },
        }).getContent());

        assert.strictEqual(out.status, 'ok', 'Authenticated valid domain should succeed');
        assert.strictEqual(out.result.success, true);
        assert.strictEqual(out.result.domain, 'inert-target.example');
        assert.ok(fetchCalls.length >= 1, 'Expected at least one fetch call');
        for (const call of fetchCalls) {
            assert.strictEqual(call.opts.followRedirects, false, `followRedirects must be false for ${call.url}`);
        }

        assert.strictEqual(appendedRows.length, 1, 'Expected exactly one appended row');
        const row = appendedRows[0].row;
        assert.strictEqual(row[0], 'PENDING_REVIEW', 'Auto-prospected row must be PENDING_REVIEW, not READY');
        assert.strictEqual(row[1].startsWith("'="), true, `Company formula must be prefixed with single quote: ${row[1]}`);
        assert.strictEqual(row[3].startsWith("'+"), true, `Email formula must be prefixed with single quote: ${row[3]}`);

        // Verify batchSendActiveTabOutreach does NOT email PENDING_REVIEW rows
        const sendRes = sandbox.batchSendActiveTabOutreach();
        assert.strictEqual(sendRes.sent, 0, 'PENDING_REVIEW rows must not be emailed automatically');
        assert.strictEqual(sentEmails.length, 0);

        // Verify sanitizeSheetCell handles all formula triggers (=, +, -, @) and leaves normal text unchanged
        assert.strictEqual(sandbox.sanitizeSheetCell('=1+1'), "'=1+1");
        assert.strictEqual(sandbox.sanitizeSheetCell('+1+1'), "'+1+1");
        assert.strictEqual(sandbox.sanitizeSheetCell('-1+1'), "'-1+1");
        assert.strictEqual(sandbox.sanitizeSheetCell('@SUM(A1)'), "'@SUM(A1)");
        assert.strictEqual(sandbox.sanitizeSheetCell('  =CMD()'), "'  =CMD()");
        assert.strictEqual(sandbox.sanitizeSheetCell('FotMob'), 'FotMob');
        console.log('  ✓ Valid domain uses followRedirects: false, inserts PENDING_REVIEW, and sanitizes formula cells');
    }

    // 5. Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work
    {
        const { sandbox, gmailQueries } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
        const getOut = JSON.parse(sandbox.doGet({
            parameter: { action: 'bounces', token: VALID_TOKEN },
        }).getContent());
        assert.strictEqual(getOut.status, 'unauthorized', 'doGet must reject query-string token and fail closed');
        assert.strictEqual(gmailQueries.length, 0, 'Rejected doGet must trigger zero GmailApp.search calls');

        const postQueryOnlyOut = JSON.parse(sandbox.doPost({
            parameter: { action: 'bounces', token: VALID_TOKEN },
            postData: { contents: JSON.stringify({ action: 'bounces' }) },
        }).getContent());
        assert.strictEqual(postQueryOnlyOut.status, 'unauthorized', 'doPost must reject token supplied only in query string');
        assert.strictEqual(gmailQueries.length, 0, 'Rejected doPost must trigger zero GmailApp.search calls');

        const postBodyOut = JSON.parse(sandbox.doPost({
            parameter: {},
            postData: { contents: JSON.stringify({ action: 'bounces', token: VALID_TOKEN }) },
        }).getContent());
        assert.strictEqual(postBodyOut.status, 'ok');
        assert.strictEqual(postBodyOut.action, 'bounces');
        assert.strictEqual(gmailQueries.length, 1);

        // Direct UI call when no HTTP event exists still works
        const directBounceRes = sandbox.detectAndMarkBounces();
        assert.strictEqual(directBounceRes.bounced, 0);
        assert.strictEqual(gmailQueries.length, 2);
        console.log('  ✓ Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work');
    }

    console.log('\n✅ All GAS outreach security tests passed!');
}

runTests();
