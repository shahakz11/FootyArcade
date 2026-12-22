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
    getLastRow: () => rows.length,
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
  };
}

function makeLeadRow(status, company, email, notes = '') {
  return [status, company, 'Media', email, 'Twitter', '@handle', 'Subj', 'Body', '', notes];
}

function loadOutreachSandbox({
  apiToken = '',
  sheets = {},
  activeSheetName = null,
  gmailThreads = [],
  gmailSearchHandler = null,
  activeUserEmail = 'playmaker.team@gmail.com',
  remainingQuota = 100,
  uiAvailable = false,
  uiAlertResponse = 'YES',
  dateNow = null,
  initialTriggers = [],
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const gmailSearchCalls = [];
  const sentEmails = [];
  const uiAlerts = [];
  const menuItems = [];
  const triggers = initialTriggers.map((t) => ({ ...t }));
  let quotaCounter = remainingQuota;

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    getActiveSheet: () => {
      if (activeSheetName && sheets[activeSheetName]) return sheets[activeSheetName];
      const first = Object.keys(sheets)[0];
      return first ? sheets[first] : null;
    },
  };

  const mockUi = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    alert: (title, prompt, buttons) => {
      uiAlerts.push({ title, prompt, buttons });
      return uiAlertResponse;
    },
    createMenu: (title) => {
      const menu = {
        addItem(label, fnName) {
          menuItems.push({ menuTitle: title, label, fnName });
          return menu;
        },
        addSeparator() {
          return menu;
        },
        addToUi() {},
      };
      return menu;
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    Utilities: { sleep: () => {} },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeUserEmail }),
      getEffectiveUser: () => ({ getEmail: () => activeUserEmail }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => quotaCounter,
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (key === 'OUTREACH_API_TOKEN' ? apiToken : null),
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      getUi: () => {
        if (!uiAvailable) {
          throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        }
        return mockUi;
      },
    },
    GmailApp: {
      search: (query, start, max) => {
        gmailSearchCalls.push({ query, start, max });
        if (gmailSearchHandler) {
          return gmailSearchHandler(query, start, max);
        }
        return gmailThreads;
      },
      sendEmail: (recipient, subject, body, opts) => {
        sentEmails.push({ recipient, subject, body, opts });
        quotaCounter = Math.max(0, quotaCounter - 1);
      },
    },
    ScriptApp: {
      getProjectTriggers: () =>
        triggers.map((t) => ({
          _id: t.id,
          getHandlerFunction: () => t.handler,
          everyDays: t.everyDays,
          atHour: t.atHour,
        })),
      deleteTrigger: (trigger) => {
        const idx = triggers.findIndex((t) => t.id === trigger._id);
        if (idx !== -1) triggers.splice(idx, 1);
      },
      newTrigger: (handler) => {
        const spec = { id: 'trg_' + Math.random().toString(36).slice(2), handler };
        const builder = {
          timeBased() {
            spec.type = 'timeBased';
            return builder;
          },
          everyDays(days) {
            spec.everyDays = days;
            return builder;
          },
          atHour(hour) {
            spec.atHour = hour;
            return builder;
          },
          create() {
            triggers.push(spec);
            return {
              _id: spec.id,
              getHandlerFunction: () => spec.handler,
            };
          },
        };
        return builder;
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
  if (typeof dateNow === 'function') {
    sandbox.__dateNow = dateNow;
    vm.runInContext('Date.now = __dateNow;', sandbox);
  }
  vm.runInContext(code, sandbox, { filename: 'gas_outreach/Code.js' });

  return {
    sandbox,
    sheets,
    gmailSearchCalls,
    sentEmails,
    uiAlerts,
    menuItems,
    triggers,
  };
}

function runTests() {
  console.log('=== Testing GAS Outreach Reply, Opt-Out, Bounce & Trigger Automation ===');

  // 1. Manifest declares gmail.readonly and script.scriptapp while preserving all 6 existing OAuth scopes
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
      'https://www.googleapis.com/auth/script.scriptapp',
    ];
    for (const scope of requiredScopes) {
      assert.ok(
        manifest.oauthScopes.includes(scope),
        `gas_outreach/appsscript.json must include scope: ${scope}`
      );
    }
    console.log('  ✓ Manifest includes script.scriptapp and preserves all 6 existing OAuth scopes');
  }

  // 2. Expanded DSN query covers mailer-daemon, postmaster, Exchange/M365/Proofpoint/Spanish phrases, newer_than:14d, and page size 50
  {
    const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
      sheets: { 'Outreach - English': createMockSheet('Outreach - English', [HEADERS]) },
      gmailThreads: [],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(res.bounced, 0);
    assert.strictEqual(res.softBounced, 0);
    assert.strictEqual(gmailSearchCalls.length, 1);

    const { query, start, max } = gmailSearchCalls[0];
    assert.strictEqual(start, 0, 'Initial GmailApp.search start offset must be 0');
    assert.strictEqual(max, 50, 'Paginated GmailApp.search page size must be 50');
    assert.ok(query.includes('from:mailer-daemon'), 'Query must match mailer-daemon');
    assert.ok(query.includes('from:postmaster'), 'Query must match postmaster');
    assert.ok(
      query.includes('Delivery Status Notification (Failure)'),
      'Query must include English DSN failure phrase'
    );
    assert.ok(
      query.includes('Undeliverable:'),
      'Query must include Exchange/Microsoft 365 "Undeliverable:" subject'
    );
    assert.ok(
      query.includes('Returned mail'),
      'Query must include Proofpoint/sendmail "Returned mail"'
    );
    assert.ok(
      query.includes('No se puede entregar'),
      'Query must include Spanish "No se puede entregar" subject'
    );
    assert.ok(
      /No se ha podido entregar|No se pudo entregar|Error en la entrega/i.test(query),
      'Query must preserve existing Spanish delivery-failure phrases'
    );
    assert.ok(query.includes('newer_than:14d'), 'Query must restrict to newer_than:14d');
    console.log(
      '  ✓ Expanded DSN query covers Exchange/M365/Proofpoint/EN/ES subjects, 14d window, and page size 50'
    );
  }

  // 3. Bounce detection paginates past 40 threads (e.g. 65 threads across 2 pages) and respects MAX_EXECUTION_MS
  {
    const enRows = [HEADERS];
    const allThreads = [];
    for (let i = 1; i <= 65; i++) {
      const email = `lead${i}@paginated-bounce.example`;
      enRows.push(makeLeadRow('SENT', `Lead ${i}`, email));
      allThreads.push({
        getMessages: () => [
          {
            getHeader: (name) => {
              if (name === 'Final-Recipient') return `rfc822; ${email}`;
              if (name === 'Status') return '5.1.1';
              return '';
            },
            getPlainBody: () => '550 5.1.1 User unknown',
          },
        ],
      });
    }

    const enSheet = createMockSheet('Outreach - English', enRows);
    const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailSearchHandler: (_query, start, max) => allThreads.slice(start, start + max),
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      res.bounced,
      65,
      'All 65 bounced leads across 2 pages must be marked BOUNCED'
    );
    assert.strictEqual(gmailSearchCalls.length, 2, 'Expected 2 paginated GmailApp.search calls');
    assert.strictEqual(gmailSearchCalls[0].start, 0);
    assert.strictEqual(gmailSearchCalls[0].max, 50);
    assert.strictEqual(gmailSearchCalls[1].start, 50);
    assert.strictEqual(gmailSearchCalls[1].max, 50);
    assert.strictEqual(enSheet._rows[65][0], 'BOUNCED', '65th lead must be marked BOUNCED');

    // Verify MAX_EXECUTION_MS stops pagination safely before timeout
    let fakeNow = 10000;
    const { sandbox: sbTimeout, gmailSearchCalls: timeoutCalls } = loadOutreachSandbox({
      sheets: { 'Outreach - English': createMockSheet('Outreach - English', [HEADERS]) },
      dateNow: () => fakeNow,
      gmailSearchHandler: () => {
        fakeNow += 270000;
        return new Array(50).fill({ getMessages: () => [] });
      },
    });
    sbTimeout.detectAndMarkBounces();
    assert.strictEqual(
      timeoutCalls.length,
      1,
      'Pagination must stop once elapsed time reaches MAX_EXECUTION_MS'
    );
    console.log(
      '  ✓ Bounce detection paginates past 40 threads (65 across 2 pages) and respects MAX_EXECUTION_MS'
    );
  }

  // 4. Exact email matching, Original-Recipient parsing, and restricted plain-body fallback (ignoring quoted lines)
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Foo Media', 'info@foo.com'),
      makeLeadRow('SENT', 'Exact Target', 'exact@foo.com'),
      makeLeadRow('SENT', 'Original Recipient Target', 'orig-target@foo.com'),
      makeLeadRow('SENT', 'Quoted Innocent Lead', 'quoted-innocent@foo.com'),
      makeLeadRow('SENT', 'Body Fallback Target', 'fallback-body@foo.com'),
      makeLeadRow('SENT', 'Quoted Fallback Innocent', 'quoted-fallback@foo.com'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            // Substring test (fallback to plain body since no DSN headers)
            {
              getPlainBody: () =>
                'Delivery incomplete for myinfo@foo.com.\n' +
                'The response from the remote server was: 550 5.1.1 User unknown\n',
            },
            // Final-Recipient header present -> plain body with quoted-innocent@foo.com must be IGNORED
            {
              getHeader: (name) => (name === 'Final-Recipient' ? 'rfc822; EXACT@FOO.COM' : ''),
              getPlainBody: () =>
                'Mail delivery failed. CC: quoted-innocent@foo.com. Address could not be reached.',
            },
            // Original-Recipient header in raw MIME content -> extracted even without Final-Recipient
            {
              getRawContent: () =>
                'From: postmaster@exchange.example\r\n' +
                'Original-Recipient: rfc822; ORIG-TARGET@FOO.COM\r\n' +
                'Status: 5.1.1\r\n\r\n' +
                'Undeliverable: message rejected.',
              getPlainBody: () => 'Undeliverable. See also quoted-innocent@foo.com.',
            },
            // No structured headers -> plain body fallback extracts non-quoted address and ignores '>' quoted line
            {
              getPlainBody: () =>
                'Delivery failed for fallback-body@foo.com.\n' +
                'The response from the remote server was: 550 5.1.1 No such user\n' +
                '> Original message mentioned quoted-fallback@foo.com\n',
            },
          ],
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      res.bounced,
      3,
      'Expected exact, orig-target, and fallback-body to be BOUNCED'
    );
    assert.strictEqual(enSheet._rows[1][0], 'SENT', 'info@foo.com must NOT match myinfo@foo.com');
    assert.strictEqual(
      enSheet._rows[2][0],
      'BOUNCED',
      'Final-Recipient exact@foo.com must be BOUNCED'
    );
    assert.strictEqual(
      enSheet._rows[3][0],
      'BOUNCED',
      'Original-Recipient orig-target@foo.com must be BOUNCED'
    );
    assert.strictEqual(
      enSheet._rows[4][0],
      'SENT',
      'quoted-innocent@foo.com in body must be ignored when structured DSN headers exist'
    );
    assert.strictEqual(
      enSheet._rows[5][0],
      'BOUNCED',
      'fallback-body@foo.com in unquoted fallback body must be BOUNCED'
    );
    assert.strictEqual(
      enSheet._rows[6][0],
      'SENT',
      'quoted-fallback@foo.com on quoted ">" line must be ignored in plain-body fallback'
    );
    console.log(
      '  ✓ Exact matching, Original-Recipient parsing, and restricted quoted-line-stripped body fallback work'
    );
  }

  // 5. 4xx transient soft bounces log sanitized Column 10 notes without changing status to BOUNCED; 5xx hard bounces mark BOUNCED
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow(
        'SENT',
        'Soft Header Co',
        'soft-header@example.com',
        'Successfully dispatched via Gmail'
      ),
      makeLeadRow('SENT', 'Soft SMTP Co', 'soft-smtp@example.com', ''),
      makeLeadRow('SENT', 'Hard Header Co', 'hard-header@example.com', ''),
      makeLeadRow('SENT', 'Hard SMTP Co', 'hard-smtp@example.com', ''),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getHeader: (name) => {
                if (name === 'Final-Recipient') return 'rfc822; soft-header@example.com';
                if (name === 'Status') return '4.2.2';
                return '';
              },
              getPlainBody: () =>
                'Temporary deferral.\nThe response from the remote server was: 452 4.2.2 Mailbox full\n',
            },
            {
              getHeader: (name) =>
                name === 'Final-Recipient' ? 'rfc822; soft-smtp@example.com' : '',
              getPlainBody: () =>
                'The response from the remote server was: =452 Too many recipients right now\n',
            },
            {
              getHeader: (name) => {
                if (name === 'Final-Recipient') return 'rfc822; hard-header@example.com';
                if (name === 'Status') return '5.1.1';
                return '';
              },
              getPlainBody: () =>
                'The response from the remote server was: 550 5.1.1 User does not exist\n',
            },
            {
              getHeader: (name) =>
                name === 'Final-Recipient' ? 'rfc822; hard-smtp@example.com' : '',
              getPlainBody: () =>
                'The response from the remote server was: 550 Mailbox unavailable\n',
            },
          ],
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      res.bounced,
      2,
      'Only 5.1.1 and 550 hard bounces should be counted as bounced'
    );
    assert.strictEqual(res.softBounced, 2, 'Both 4.2.2 and 452 soft bounces should be logged');

    assert.strictEqual(
      enSheet._rows[1][0],
      'SENT',
      '4.2.2 soft bounce must NOT change status to BOUNCED'
    );
    assert.ok(
      enSheet._rows[1][9].includes('SOFT_BOUNCE (4xx)') &&
        enSheet._rows[1][9].includes('452 4.2.2'),
      '4.2.2 soft bounce must append soft-bounce note to existing Column 10 note'
    );
    assert.ok(
      enSheet._rows[1][9].includes('Successfully dispatched via Gmail'),
      '4.2.2 soft bounce must preserve existing Column 10 note'
    );

    assert.strictEqual(
      enSheet._rows[2][0],
      'SENT',
      '452 soft bounce must NOT change status to BOUNCED'
    );
    assert.ok(
      enSheet._rows[2][9].includes('SOFT_BOUNCE (4xx)'),
      '452 soft bounce must record sanitized note'
    );
    assert.strictEqual(
      /^[=+\-@\t\r]/.test(enSheet._rows[2][9]),
      false,
      'Soft bounce note must be safe from formula injection'
    );

    assert.strictEqual(enSheet._rows[3][0], 'BOUNCED', '5.1.1 hard bounce must mark BOUNCED');
    assert.strictEqual(enSheet._rows[4][0], 'BOUNCED', '550 hard bounce must mark BOUNCED');

    // Re-running is idempotent (soft bounce note is not duplicated)
    const res2 = sandbox.detectAndMarkBounces();
    assert.strictEqual(res2.bounced, 0);
    assert.strictEqual(res2.softBounced, 0);
    console.log(
      '  ✓ 4xx soft bounces log notes without marking BOUNCED; 5xx hard bounces mark BOUNCED'
    );
  }

  // 6. Protected terminal statuses (UNSUBSCRIBED, FALLBACK_SENT, REPLIED, BOUNCED) are never overwritten
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow(
        'UNSUBSCRIBED',
        'Unsub Co',
        'unsub@protected.example',
        'UNSUBSCRIBED: unsubscribe'
      ),
      makeLeadRow('FALLBACK_SENT', 'Fallback Co', 'fallback@protected.example', 'DM sent via X'),
      makeLeadRow('REPLIED', 'Replied Co', 'replied@protected.example', 'REPLIED: Sounds great!'),
      makeLeadRow('BOUNCED', 'Bounced Co', 'bounced@protected.example', 'BOUNCED: original reason'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () =>
            [
              'unsub@protected.example',
              'fallback@protected.example',
              'replied@protected.example',
              'bounced@protected.example',
            ].map((email) => ({
              getHeader: (name) => {
                if (name === 'Final-Recipient') return `rfc822; ${email}`;
                if (name === 'Status') return '5.1.1';
                return '';
              },
              getPlainBody: () => 'The response from the remote server was: 550 5.1.1 User unknown',
            })),
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(res.bounced, 0, 'Protected rows must never be overwritten to BOUNCED');
    assert.strictEqual(enSheet._rows[1][0], 'UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[1][9], 'UNSUBSCRIBED: unsubscribe');
    assert.strictEqual(enSheet._rows[2][0], 'FALLBACK_SENT');
    assert.strictEqual(enSheet._rows[2][9], 'DM sent via X');
    assert.strictEqual(enSheet._rows[3][0], 'REPLIED');
    assert.strictEqual(enSheet._rows[3][9], 'REPLIED: Sounds great!');
    assert.strictEqual(enSheet._rows[4][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[4][9], 'BOUNCED: original reason');
    console.log(
      '  ✓ Protected statuses (UNSUBSCRIBED, FALLBACK_SENT, REPLIED, BOUNCED) and their notes remain untouched'
    );
  }

  // 7. Duplicate bounce notices do not double-count, and duplicate sheet rows are all updated once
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

  // 8. Spanish postmaster bounce via authenticated doPost preserves fallback note and ignores sender address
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

  // 9. scanRepliesAndOptOuts(): EN/ES opt-outs across both tabs, positive replies quoting opt-out footers, UNSUBSCRIBED precedence, sender/daemon exclusion, and formula sanitization
  {
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('SENT', 'Es Optout Baja', 'baja@es-partner.es'),
      makeLeadRow('SENT', 'Es Optout NoGracias', 'nogracias@es-partner.es'),
      makeLeadRow('SENT', 'Es Positive Quote', 'positivo@es-partner.es'),
      makeLeadRow('SENT', 'CrossTab Optout ES', 'crosstab@dual.example'),
      makeLeadRow(
        'UNSUBSCRIBED',
        'Already Unsub',
        'already-unsub@es-partner.es',
        'UNSUBSCRIBED: prior'
      ),
    ]);
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'En Optout Unsub', 'unsub@en-partner.com'),
      makeLeadRow('SENT', 'En Optout Stop', 'stop@en-partner.com'),
      makeLeadRow('SENT', 'En Optout Remove', 'remove@en-partner.com'),
      makeLeadRow('SENT', 'En Positive Quote', 'positive@en-partner.com'),
      makeLeadRow('SENT', 'CrossTab Optout EN', 'crosstab@dual.example'),
      makeLeadRow('REPLIED', 'Upgrade To Unsub', 'upgrade@en-partner.com', 'REPLIED: maybe later'),
      makeLeadRow('SENT', 'Formula Reply', 'formula@en-partner.com'),
    ]);

    const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
      apiToken: 'reply-token',
      activeUserEmail: 'playmaker.team@gmail.com',
      sheets: {
        'Outreach - Spanish': esSheet,
        'Outreach - English': enSheet,
      },
      gmailThreads: [
        {
          getMessages: () => [
            // Own sent message with opt-out footer -> MUST BE IGNORED
            {
              getFrom: () => 'Playmaker Team <playmaker.team@gmail.com>',
              getPlainBody: () =>
                'If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
            },
            // Mailer-daemon message -> MUST BE IGNORED
            {
              getFrom: () => 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
              getPlainBody: () => 'unsubscribe',
            },
            // Spanish accent-insensitive opt-out: "BÁJA"
            {
              getFrom: () => 'Redacción <BAJA@es-partner.es>',
              getPlainBody: () => 'Por favor darme de BÁJA de esta lista.',
            },
            // Spanish "No gracias"
            {
              getFrom: () => 'nogracias@es-partner.es',
              getPlainBody: () => 'Hola, no gracias por ahora.',
            },
            // Spanish positive reply quoting OUTREACH_OPTOUT_ES -> MUST BE REPLIED, NOT UNSUBSCRIBED
            {
              getFrom: () => 'Editor <positivo@es-partner.es>',
              getPlainBody: () =>
                '¡Hola! Nos encanta Playmaker, hablemos esta semana.\n\n' +
                'El lun, 21 dic 2026 a las 10:00, Playmaker Team <playmaker.team@gmail.com> escribió:\n' +
                '> Si prefieres no recibir más correos nuestros, simplemente responde con "baja" y te eliminaremos de inmediato.',
            },
            // English "unsubscribe"
            {
              getFrom: () => 'unsub@en-partner.com',
              getPlainBody: () => 'Unsubscribe',
            },
            // English "stop"
            {
              getFrom: () => 'stop@en-partner.com',
              getPlainBody: () => 'STOP emailing us please.',
            },
            // English "remove"
            {
              getFrom: () => 'remove@en-partner.com',
              getPlainBody: () => 'Please remove me from your list.',
            },
            // English positive reply quoting OUTREACH_OPTOUT_EN (with '>' and On ... wrote:) -> MUST BE REPLIED
            {
              getFrom: () => 'Partner <positive@en-partner.com>',
              getPlainBody: () =>
                'Love this nonstop football trivia game! Let us discuss a collab.\n\n' +
                'On Mon, Dec 21, 2026 at 10:00 AM Playmaker Team <playmaker.team@gmail.com> wrote:\n' +
                '> If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
            },
            // Cross-tab lead opts out -> BOTH Spanish and English rows become UNSUBSCRIBED
            {
              getFrom: () => 'crosstab@dual.example',
              getPlainBody: () => 'unsubscribe please',
            },
            // Existing UNSUBSCRIBED lead sends another non-opt-out message -> MUST NOT downgrade to REPLIED
            {
              getFrom: () => 'already-unsub@es-partner.es',
              getPlainBody: () => 'Thanks for confirming.',
            },
            // Existing REPLIED lead sends opt-out -> MUST upgrade to UNSUBSCRIBED
            {
              getFrom: () => 'upgrade@en-partner.com',
              getPlainBody: () => 'Actually, please unsubscribe us.',
            },
            // Formula injection payload in reply body -> sanitized in Column 10
            {
              getFrom: () => 'formula@en-partner.com',
              getPlainBody: () => '=HYPERLINK("http://evil.test","Click") interested!',
            },
          ],
        },
      ],
    });

    // Test via authenticated doPost action: 'scan_replies'
    const postOut = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({ action: 'scan_replies', token: 'reply-token' }),
          },
        })
        .getContent()
    );

    assert.strictEqual(postOut.status, 'ok');
    assert.strictEqual(postOut.action, 'scan_replies');
    assert.strictEqual(
      postOut.result.unsubscribed,
      8,
      '8 rows across both tabs should become UNSUBSCRIBED'
    );
    assert.strictEqual(postOut.result.replied, 3, '3 positive replies should become REPLIED');

    assert.strictEqual(gmailSearchCalls.length, 1);
    assert.ok(gmailSearchCalls[0].query.includes('newer_than:14d'));
    assert.ok(gmailSearchCalls[0].query.includes('-from:mailer-daemon'));
    assert.ok(gmailSearchCalls[0].query.includes('-from:postmaster'));

    // Spanish tab assertions
    assert.strictEqual(esSheet._rows[1][0], 'UNSUBSCRIBED', 'BÁJA -> UNSUBSCRIBED');
    assert.strictEqual(esSheet._rows[2][0], 'UNSUBSCRIBED', 'no gracias -> UNSUBSCRIBED');
    assert.strictEqual(
      esSheet._rows[3][0],
      'REPLIED',
      'Positive ES reply quoting OUTREACH_OPTOUT_ES must be REPLIED, not UNSUBSCRIBED'
    );
    assert.strictEqual(esSheet._rows[4][0], 'UNSUBSCRIBED', 'Cross-tab ES row -> UNSUBSCRIBED');
    assert.strictEqual(
      esSheet._rows[5][0],
      'UNSUBSCRIBED',
      'Existing UNSUBSCRIBED row must never downgrade to REPLIED'
    );
    assert.strictEqual(esSheet._rows[5][9], 'UNSUBSCRIBED: prior');

    // English tab assertions
    assert.strictEqual(enSheet._rows[1][0], 'UNSUBSCRIBED', 'unsubscribe -> UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED', 'stop -> UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED', 'remove -> UNSUBSCRIBED');
    assert.strictEqual(
      enSheet._rows[4][0],
      'REPLIED',
      'Positive EN reply quoting OUTREACH_OPTOUT_EN (and containing "nonstop") must be REPLIED'
    );
    assert.strictEqual(enSheet._rows[5][0], 'UNSUBSCRIBED', 'Cross-tab EN row -> UNSUBSCRIBED');
    assert.strictEqual(
      enSheet._rows[6][0],
      'UNSUBSCRIBED',
      'REPLIED row must upgrade to UNSUBSCRIBED on opt-out'
    );
    assert.strictEqual(enSheet._rows[7][0], 'REPLIED');
    assert.ok(
      enSheet._rows[7][9].startsWith('REPLIED: '),
      'Formula reply note starts with safe REPLIED prefix'
    );

    // Unauthenticated doPost and doGet for scan_replies must fail closed
    const unauthPost = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: { contents: JSON.stringify({ action: 'scan_replies', token: 'wrong' }) },
        })
        .getContent()
    );
    const unauthGet = JSON.parse(
      sandbox.doGet({ parameter: { action: 'scan_replies', token: 'reply-token' } }).getContent()
    );
    assert.strictEqual(unauthPost.status, 'unauthorized');
    assert.strictEqual(unauthGet.status, 'unauthorized');
    console.log(
      '  ✓ scanRepliesAndOptOuts() handles EN/ES opt-outs, quoted footers, precedence, sanitization, and doPost auth'
    );
  }

  // 10. REPLIED in STATUS_OPTIONS & SUPPRESSED_SEND_STATUSES, skipped by batchSendActiveTabOutreach, preserved by resetErrorsToReady
  {
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('REPLIED', 'Replied ES', 'replied-lead@example.com', 'REPLIED: Interested'),
      makeLeadRow('UNSUBSCRIBED', 'Unsub ES', 'unsub-lead@example.com', 'UNSUBSCRIBED: baja'),
    ]);
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('READY', 'Dup Replied', 'REPLIED-LEAD@example.com'),
      makeLeadRow('READY', 'Dup Unsub', 'unsub-lead@example.com'),
      makeLeadRow('READY', 'Fresh Lead', 'fresh-lead@example.com'),
      makeLeadRow('REPLIED', 'Replied EN', 'replied-en@example.com', 'REPLIED: Let us talk'),
      makeLeadRow('ERROR', 'Error EN', 'error-en@example.com', 'Timeout'),
    ]);

    const { sandbox, sentEmails, uiAlerts } = loadOutreachSandbox({
      sheets: {
        'Outreach - Spanish': esSheet,
        'Outreach - English': enSheet,
      },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      uiAlertResponse: 'YES',
    });

    const statusOptions = vm.runInContext('STATUS_OPTIONS', sandbox);
    const suppressedStatuses = vm.runInContext('SUPPRESSED_SEND_STATUSES', sandbox);
    assert.ok(statusOptions.includes('REPLIED'), 'STATUS_OPTIONS must include REPLIED');
    assert.ok(
      suppressedStatuses.includes('REPLIED'),
      'SUPPRESSED_SEND_STATUSES must include REPLIED'
    );

    const sendRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(sendRes.sent, 1, 'Only fresh-lead@example.com should be emailed');
    assert.strictEqual(
      sendRes.skipped,
      2,
      'Leads marked REPLIED or UNSUBSCRIBED across either tab must be skipped'
    );
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sentEmails[0].recipient, 'fresh-lead@example.com');
    assert.strictEqual(enSheet._rows[1][0], 'SKIP');
    assert.strictEqual(enSheet._rows[2][0], 'SKIP');

    const alertsAfterBatchSend = uiAlerts.length;
    assert.strictEqual(
      alertsAfterBatchSend,
      1,
      'batchSendActiveTabOutreach must show 1 summary alert when UI is available'
    );

    const resetRes = sandbox.resetErrorsToReady();
    assert.strictEqual(resetRes.reset, 1, 'Only ERROR row should reset to READY');
    assert.strictEqual(
      enSheet._rows[4][0],
      'REPLIED',
      'REPLIED row must be preserved by resetErrorsToReady'
    );
    assert.strictEqual(enSheet._rows[5][0], 'READY', 'ERROR row must reset to READY');
    const resetAlerts = uiAlerts.slice(alertsAfterBatchSend);
    assert.strictEqual(resetAlerts.length, 1);
    assert.ok(
      resetAlerts[0].prompt.includes('REPLIED'),
      'resetErrorsToReady confirmation prompt must list REPLIED among preserved statuses'
    );
    console.log(
      '  ✓ REPLIED is in STATUS_OPTIONS & SUPPRESSED_SEND_STATUSES, skipped by batchSend, and preserved by resetErrorsToReady'
    );
  }

  // 11. installDailyOutreachMonitorTrigger() deduplicates triggers, runDailyOutreachMonitor() runs replies before bounces, and onOpen() wires menu items
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'OptOut Then Bounce', 'both@example.com'),
    ]);

    const executionOrder = [];
    const { sandbox, triggers, menuItems, uiAlerts } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      uiAvailable: true,
      initialTriggers: [
        { id: 'other_trg', handler: 'unrelatedHandler' },
        { id: 'old_pipeline_trg', handler: 'runDailyOutreachPipeline' },
      ],
      gmailSearchHandler: (query) => {
        if (query.includes('to:me')) {
          executionOrder.push('scanRepliesAndOptOuts');
          return [
            {
              getMessages: () => [
                {
                  getFrom: () => 'both@example.com',
                  getPlainBody: () => 'Please unsubscribe me.',
                },
              ],
            },
          ];
        }
        executionOrder.push('detectAndMarkBounces');
        return [
          {
            getMessages: () => [
              {
                getHeader: (name) => {
                  if (name === 'Final-Recipient') return 'rfc822; both@example.com';
                  if (name === 'Status') return '5.1.1';
                  return '';
                },
                getPlainBody: () => '550 5.1.1 User unknown',
              },
            ],
          },
        ];
      },
    });

    // Running installDailyOutreachMonitorTrigger() removes any existing pipeline trigger and deduplicates cleanly
    const install1 = sandbox.installDailyOutreachMonitorTrigger();
    assert.strictEqual(install1.installed, true);
    assert.strictEqual(install1.handler, 'runDailyOutreachMonitor');
    assert.strictEqual(
      install1.removedExisting,
      1,
      'Installing monitor trigger must remove existing runDailyOutreachPipeline trigger'
    );
    assert.strictEqual(
      triggers.filter((t) => t.handler === 'runDailyOutreachPipeline').length,
      0,
      'runDailyOutreachPipeline trigger must be deleted when installing monitor-only trigger'
    );
    assert.ok(
      uiAlerts.some((a) => /mutually exclusive/i.test(a.prompt)),
      'Monitor trigger installer must display mutual-exclusivity confirmation alert'
    );

    const install2 = sandbox.installDailyOutreachMonitorTrigger();
    assert.strictEqual(install2.installed, true);
    assert.strictEqual(install2.removedExisting, 1);

    const monitorTriggers = triggers.filter((t) => t.handler === 'runDailyOutreachMonitor');
    assert.strictEqual(
      monitorTriggers.length,
      1,
      'Running installDailyOutreachMonitorTrigger() twice must leave exactly 1 monitor trigger'
    );
    assert.strictEqual(
      triggers.filter((t) => t.handler === 'unrelatedHandler').length,
      1,
      'Unrelated project triggers must not be deleted'
    );

    // runDailyOutreachMonitor() runs scanRepliesAndOptOuts() before detectAndMarkBounces()
    const monitorRes = sandbox.runDailyOutreachMonitor();
    assert.deepStrictEqual(executionOrder, ['scanRepliesAndOptOuts', 'detectAndMarkBounces']);
    assert.strictEqual(monitorRes.replies.unsubscribed, 1);
    assert.strictEqual(
      monitorRes.bounces.bounced,
      0,
      'UNSUBSCRIBED row must not be overwritten by bounce scan'
    );
    assert.strictEqual(enSheet._rows[1][0], 'UNSUBSCRIBED');

    // onOpen() exposes reply scanning and daily trigger installation
    sandbox.onOpen();
    const fnNames = menuItems.map((m) => m.fnName);
    assert.ok(
      fnNames.includes('scanRepliesAndOptOuts'),
      'onOpen must expose scanRepliesAndOptOuts'
    );
    assert.ok(
      fnNames.includes('installDailyOutreachMonitorTrigger'),
      'onOpen must expose installDailyOutreachMonitorTrigger'
    );
    console.log(
      '  ✓ Daily monitor trigger deduplicates cleanly, runs replies before bounces, and is wired in onOpen()'
    );
  }

  console.log('\n✅ All GAS outreach reply, opt-out, bounce & trigger tests passed!');
}

runTests();
