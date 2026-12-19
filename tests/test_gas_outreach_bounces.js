'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

const HEADERS = [
  'Status',
  'Company / Entity',
  'Category',
  'Recipient Email',
  'Fallback Channel',
  'Fallback URL / Handle',
  'Subject',
  'Email Body',
  'Sent Timestamp',
  'Notes / Log',
];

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
    };
  }

  return {
    _rows: rows,
    getName: () => name,
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
  };
}

function makeLeadRow(status, company, email) {
  return [status, company, 'Media', email, 'Twitter', '@handle', 'Subj', 'Body', '', ''];
}

function loadOutreachSandbox({ apiToken = '', sheets = {}, gmailThreads = [] } = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const gmailSearchCalls = [];

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    getActiveSheet: () => {
      const first = Object.keys(sheets)[0];
      return first ? sheets[first] : null;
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
    },
    GmailApp: {
      search: (query, start, max) => {
        gmailSearchCalls.push({ query, start, max });
        return gmailThreads;
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'gas_outreach/Code.js' });

  return { sandbox, sheets, gmailSearchCalls };
}

function runTests() {
  console.log('=== Testing GAS Outreach Gmail Scope & Bounce Detection ===');

  // 1. Manifest declares gmail.readonly while preserving all existing OAuth scopes
  {
    const manifestPath = path.join(REPO_ROOT, 'gas_outreach', 'appsscript.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(Array.isArray(manifest.oauthScopes), 'oauthScopes must be an array');

    const requiredScopes = [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/script.send_mail',
      'https://www.googleapis.com/auth/script.container.ui',
      'https://www.googleapis.com/auth/script.external_request',
    ];
    for (const scope of requiredScopes) {
      assert.ok(
        manifest.oauthScopes.includes(scope),
        `gas_outreach/appsscript.json must include scope: ${scope}`
      );
    }
    console.log('  ✓ Manifest includes gmail.readonly and preserves all existing scopes');
  }

  // 2. Bilingual query covers mailer-daemon, postmaster, EN & ES delivery-failure phrases, newer_than:14d
  {
    const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
      sheets: { 'Outreach - English': createMockSheet('Outreach - English', [HEADERS]) },
      gmailThreads: [],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(res.bounced, 0);
    assert.strictEqual(gmailSearchCalls.length, 1);

    const { query, start, max } = gmailSearchCalls[0];
    assert.strictEqual(start, 0, 'GmailApp.search start offset must remain 0');
    assert.strictEqual(max, 40, 'GmailApp.search max results must remain 40');
    assert.ok(query.includes('from:mailer-daemon'), 'Query must match mailer-daemon');
    assert.ok(query.includes('from:postmaster'), 'Query must match postmaster');
    assert.ok(
      query.includes('Delivery Status Notification (Failure)'),
      'Query must include English DSN failure phrase'
    );
    assert.ok(
      /No se ha podido entregar|No se pudo entregar|Error en la entrega/i.test(query),
      'Query must include Spanish delivery-failure phrases'
    );
    assert.ok(query.includes('newer_than:14d'), 'Query must restrict to newer_than:14d');
    console.log('  ✓ Gmail search query covers mailer-daemon, postmaster, EN/ES phrases, and 14d');
  }

  // 3. Exact email matching prevents substring false positives (myinfo@foo.com must not flag info@foo.com)
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Foo Media', 'info@foo.com'),
      makeLeadRow('SENT', 'Exact Target', 'exact@foo.com'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getPlainBody: () =>
                'Delivery incomplete for myinfo@foo.com.\n' +
                'The response from the remote server was: 550 5.1.1 User unknown\n',
            },
            {
              getHeader: (name) => (name === 'Final-Recipient' ? 'rfc822; EXACT@FOO.COM' : ''),
              getPlainBody: () => 'Mail delivery failed. Address could not be reached.',
            },
          ],
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(res.bounced, 1, 'Only exact@foo.com should be marked bounced');
    assert.strictEqual(
      enSheet._rows[1][0],
      'SENT',
      'info@foo.com must NOT be flagged by myinfo@foo.com bounce'
    );
    assert.strictEqual(enSheet._rows[1][9], '', 'info@foo.com notes must remain untouched');
    assert.strictEqual(enSheet._rows[2][0], 'BOUNCED', 'exact@foo.com should be marked BOUNCED');
    console.log(
      '  ✓ Exact email matching ignores substring myinfo@foo.com -> info@foo.com and matches Final-Recipient'
    );
  }

  // 4. Duplicate notices do not double-count, and duplicate sheet rows are all updated once
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Dup One', 'dup@example.org'),
      makeLeadRow('SENT', 'Dup Two', 'DUP@EXAMPLE.ORG'),
      makeLeadRow('BOUNCED', 'Already Bounced', 'already@example.org'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getPlainBody: () =>
                'Delivery failed to dup@example.org and already@example.org.\n' +
                'The response from the remote server was: 550 No such user\n',
            },
            {
              getPlainBody: () =>
                'Second failure notice for dup@example.org.\n' +
                'The response from the remote server was: 550 No such user\n',
            },
          ],
        },
        {
          getMessages: () => [
            {
              getRawContent: () =>
                'From: mailer-daemon@googlemail.com\r\n' +
                'Final-Recipient: rfc822; dup@example.org\r\n\r\n' +
                'Delivery failed.',
              getPlainBody: () => 'Third failure notice for dup@example.org.',
            },
          ],
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      res.bounced,
      2,
      'Both duplicate rows for dup@example.org should be marked once (no double-counting)'
    );
    assert.strictEqual(enSheet._rows[1][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[2][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[3][0], 'BOUNCED');
    assert.ok(enSheet._rows[1][9].includes('550 No such user'));
    assert.ok(enSheet._rows[2][9].includes('550 No such user'));
    console.log('  ✓ Duplicate bounce notices are idempotent and update all duplicate rows');
  }

  // 5. Spanish postmaster bounce preserves fallback note and ignores quoted sender address
  {
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('SENT', 'Diario Futbol', 'redaccion@diariofutbol.es'),
      makeLeadRow('SENT', 'Marca Fan', 'contacto@marcafan.es'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      apiToken: 'bounce-test-token',
      sheets: { 'Outreach - Spanish': esSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getRawContent: () =>
                'From: postmaster@diariofutbol.es\r\n' +
                'To: playmaker.team@gmail.com\r\n' +
                'Final-Recipient: rfc822; redaccion@diariofutbol.es\r\n\r\n' +
                'No se ha podido entregar el mensaje.',
              getPlainBody: () =>
                'De: playmaker.team@gmail.com\n' +
                'No se ha podido entregar su mensaje a <redaccion@diariofutbol.es>.',
            },
          ],
        },
      ],
    });

    const postOut = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({ action: 'bounces', token: 'bounce-test-token' }),
          },
        })
        .getContent()
    );

    assert.strictEqual(postOut.status, 'ok');
    assert.strictEqual(postOut.action, 'bounces');
    assert.strictEqual(postOut.result.bounced, 1);
    assert.strictEqual(esSheet._rows[1][0], 'BOUNCED');
    assert.strictEqual(
      esSheet._rows[1][9],
      'BOUNCED: Address rejected / mailbox not found by server (Use Fallback Channel)'
    );
    assert.strictEqual(esSheet._rows[2][0], 'SENT', 'Unrelated Spanish lead must stay SENT');
    console.log(
      '  ✓ Spanish postmaster bounce marks Spanish tab with fallback note and ignores sender address'
    );
  }

  console.log('\n✅ All GAS outreach bounce detection tests passed!');
}

runTests();
