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
  const rpcCounts = { getValue: 0, getValues: 0, setValue: 0, setValues: 0, rangeListSetValue: 0 };
  const setValueCalls = [];
  const setValuesCalls = [];
  const rangeListCalls = [];

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValue() {
        rpcCounts.getValue++;
        const row = rows[startRow - 1] || [];
        return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
      },
      getValues() {
        rpcCounts.getValues++;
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
        rpcCounts.setValue++;
        setValueCalls.push({ startRow, startCol, value: val });
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(matrix) {
        rpcCounts.setValues++;
        setValuesCalls.push({
          startRow,
          startCol,
          numRows,
          numCols,
          values: matrix.map((r) => [...r]),
        });
        for (let r = 0; r < matrix.length; r++) {
          const targetRow = startRow - 1 + r;
          while (rows.length <= targetRow) rows.push([]);
          for (let c = 0; c < matrix[r].length; c++) {
            const targetCol = startCol - 1 + c;
            while (rows[targetRow].length <= targetCol) rows[targetRow].push('');
            rows[targetRow][targetCol] = matrix[r][c];
          }
        }
        return this;
      },
      setBackground() {
        return this;
      },
      setFontColor() {
        return this;
      },
      setFontWeight() {
        return this;
      },
      setHorizontalAlignment() {
        return this;
      },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const targetRowIdx = startRow - 1 + r;
          if (!rows[targetRowIdx]) continue;
          for (let c = 0; c < numCols; c++) {
            const targetColIdx = startCol - 1 + c;
            if (targetColIdx < rows[targetRowIdx].length) {
              rows[targetRowIdx][targetColIdx] = '';
            }
          }
        }
        while (
          rows.length > 0 &&
          rows[rows.length - 1].every((cell) => cell === '' || cell === null || cell === undefined)
        ) {
          rows.pop();
        }
        return this;
      },
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _rows: rows,
    _rpcCounts: rpcCounts,
    _setValueCalls: setValueCalls,
    _setValuesCalls: setValuesCalls,
    _rangeListCalls: rangeListCalls,
    getName: () => name,
    getRangeList: (a1Notations) => ({
      setValue(val) {
        rpcCounts.rangeListSetValue++;
        rangeListCalls.push({ a1Notations: [...a1Notations], value: val });
        for (const a1 of a1Notations) {
          const match = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(String(a1).trim());
          if (!match) continue;
          const col = match[1].charCodeAt(0) - 64;
          const startRow = parseInt(match[2], 10);
          const endRow = match[4] ? parseInt(match[4], 10) : startRow;
          for (let r = startRow; r <= endRow; r++) {
            while (rows.length < r) rows.push([]);
            while (rows[r - 1].length < col) rows[r - 1].push('');
            rows[r - 1][col - 1] = val;
          }
        }
        return this;
      },
    }),
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    appendRow: (row) => {
      rows.push([...row]);
    },
    clearContents: () => {
      rows.length = 0;
    },
    setFrozenRows: () => {},
    autoResizeColumns: () => {},
  };
}

function makeLeadRow(status, company, email, notes = '') {
  return [status, company, 'Media', email, 'Twitter', '@handle', 'Subj', 'Body', '', notes];
}

function loadOutreachSandbox({
  apiToken = '',
  scriptProperties = {},
  sheets = {},
  activeSheetName = null,
  gmailThreads = [],
  gmailSearchHandler = null,
  includeBatchFetch = true,
  gmailBatchFetchHandler = null,
  activeUserEmail = 'playmaker.team@gmail.com',
  remainingQuota = 100,
  uiAvailable = false,
  uiAlertResponse = 'YES',
  dateNow = null,
  initialTriggers = [],
  lockAvailable = true,
  urlFetchHandler = null,
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const gmailSearchCalls = [];
  const gmailBatchFetchCalls = [];
  const sentEmails = [];
  const uiAlerts = [];
  const menuItems = [];
  const logMessages = [];
  const lockEvents = [];
  const urlFetchCalls = [];
  const flushCalls = [];
  let quotaCalls = 0;
  let lockHeld = false;
  const triggers = initialTriggers.map((t) => ({ ...t }));
  let quotaCounter = remainingQuota;

  const propsMap = Object.assign(
    {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, Suite 400, London EC1A 1BB, UK',
    },
    scriptProperties
  );
  if (apiToken !== '' || !('OUTREACH_API_TOKEN' in propsMap)) {
    propsMap.OUTREACH_API_TOKEN = apiToken;
  }

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    },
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
    Logger: {
      log: (msg) => {
        logMessages.push(String(msg));
      },
    },
    Utilities: { sleep: () => {} },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeUserEmail }),
      getEffectiveUser: () => ({ getEmail: () => activeUserEmail }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (waitMs) => {
          lockEvents.push({ action: 'tryLock', waitMs, acquired: lockAvailable });
          if (lockAvailable) lockHeld = true;
          return lockAvailable;
        },
        releaseLock: () => {
          lockHeld = false;
          lockEvents.push({ action: 'releaseLock' });
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        urlFetchCalls.push({ url, opts, lockHeldDuringFetch: lockHeld });
        if (typeof urlFetchHandler === 'function') {
          return urlFetchHandler(url, opts);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><head><title>New Partner</title></head><body>Contact: hello@newpartner.example</body></html>',
        };
      },
    },
    MailApp: {
      getRemainingDailyQuota: () => {
        quotaCalls++;
        return quotaCounter;
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) =>
          Object.prototype.hasOwnProperty.call(propsMap, key) ? propsMap[key] : null,
        setProperty: (key, val) => {
          propsMap[key] = String(val);
        },
        deleteProperty: (key) => {
          delete propsMap[key];
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      flush: () => {
        flushCalls.push({ sentSoFar: sentEmails.length });
      },
      newDataValidation: () => ({
        requireValueInList() {
          return this;
        },
        build() {
          return {};
        },
      }),
      getUi: () => {
        if (!uiAvailable) {
          throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        }
        return mockUi;
      },
    },
    GmailApp: Object.assign(
      {
        search: (query, start, max) => {
          gmailSearchCalls.push({ query, start, max, lockHeldDuringSearch: lockHeld });
          if (gmailSearchHandler) {
            return gmailSearchHandler(query, start, max);
          }
          return gmailThreads;
        },
        sendEmail: (recipient, subject, body, opts) => {
          sentEmails.push({ recipient, subject, body, opts });
          quotaCounter = Math.max(0, quotaCounter - 1);
        },
        createDraft: (recipient, subject, body, opts) => ({
          send: () => {
            sentEmails.push({ recipient, subject, body, opts });
            quotaCounter = Math.max(0, quotaCounter - 1);
            const threadId = 'thread_' + sentEmails.length;
            return { getThread: () => ({ getId: () => threadId }) };
          },
        }),
      },
      includeBatchFetch
        ? {
            getMessagesForThreads: (chunk) => {
              gmailBatchFetchCalls.push({
                count: chunk.length,
                lockHeldDuringBatchFetch: lockHeld,
              });
              if (typeof gmailBatchFetchHandler === 'function') {
                return gmailBatchFetchHandler(chunk);
              }
              return chunk.map((t) =>
                Array.isArray(t && t._messages)
                  ? t._messages
                  : t && typeof t.getMessages === 'function'
                    ? t.getMessages()
                    : []
              );
            },
          }
        : {}
    ),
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
    gmailBatchFetchCalls,
    sentEmails,
    uiAlerts,
    menuItems,
    logMessages,
    triggers,
    lockEvents,
    urlFetchCalls,
    flushCalls,
    getQuotaCalls: () => quotaCalls,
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
      'https://www.googleapis.com/auth/userinfo.email',
    ];
    for (const scope of requiredScopes) {
      assert.ok(
        manifest.oauthScopes.includes(scope),
        `gas_outreach/appsscript.json must include scope: ${scope}`
      );
    }
    console.log(
      '  ✓ Manifest includes userinfo.email and script.scriptapp while preserving all existing OAuth scopes'
    );
  }

  // 2. Protocol-first DSN query covers mailer-daemon, postmaster, newer_than:14d, and page size 50 without brittle subject allowlists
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
    assert.strictEqual(
      query,
      '(from:mailer-daemon OR from:postmaster) newer_than:14d',
      'Bounce search query must be protocol-first without a localized subject allowlist'
    );
    console.log(
      '  ✓ Protocol-first DSN query covers mailer-daemon/postmaster, 14d window, and page size 50'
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

  // 12. Thread-aware role-inbox reply matching & UNSUBSCRIBED precedence across personal replies
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Partner Editorial', 'editorial@partner.com'),
      makeLeadRow('SENT', 'Club Media', 'info@club.com'),
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('SENT', 'Diario Deportivo', 'redaccion@diario.es'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      activeUserEmail: 'playmaker.team@gmail.com',
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      gmailThreads: [
        // Thread 1: Outbound sent to editorial@partner.com, personal editor replies from jane@partner.com
        {
          getMessages: () => [
            {
              getFrom: () => 'Alex Rivera (Playmaker) <playmaker.team@gmail.com>',
              getTo: () => 'Editorial Desk <editorial@partner.com>',
              getPlainBody: () =>
                'Hi Partner Editorial Team,\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
            },
            {
              getFrom: () => 'Jane Doe <jane@partner.com>',
              getTo: () => 'playmaker.team@gmail.com',
              getPlainBody: () => 'Hi Alex, love Playmaker! Let us discuss a feature.',
            },
          ],
        },
        // Thread 2: Outbound sent to redaccion@diario.es, editor opts out from carlos@diario.es
        {
          getMessages: () => [
            {
              getFrom: () => 'Alex Rivera (Playmaker) <playmaker.team@gmail.com>',
              getTo: () => 'redaccion@diario.es',
              getPlainBody: () => 'Hola equipo de Diario Deportivo...',
            },
            {
              getFrom: () => 'Carlos <carlos@diario.es>',
              getTo: () => 'playmaker.team@gmail.com',
              getPlainBody: () => 'Por favor dar de baja a esta dirección.',
            },
          ],
        },
        // Thread 3: Earlier positive reply then later opt-out from a different colleague on info@club.com thread
        {
          getMessages: () => [
            {
              getFrom: () => 'Alex Rivera (Playmaker) <playmaker.team@gmail.com>',
              getTo: () => 'info@club.com',
              getPlainBody: () => 'Hi Club Media Team...',
            },
            {
              getFrom: () => 'colleague1@club.com',
              getTo: () => 'playmaker.team@gmail.com',
              getPlainBody: () => 'Interesting, forwarding to our editor.',
            },
            {
              getFrom: () => 'colleague2@club.com',
              getTo: () => 'playmaker.team@gmail.com',
              getPlainBody: () => 'Please remove us from your mailing list.',
            },
          ],
        },
      ],
    });

    const res = sandbox.scanRepliesAndOptOuts();
    assert.strictEqual(
      res.replied,
      1,
      'Role-inbox personal reply must mark editorial@partner.com REPLIED'
    );
    assert.strictEqual(
      res.unsubscribed,
      2,
      'Role-inbox personal opt-outs must mark redaccion@diario.es and info@club.com UNSUBSCRIBED'
    );
    assert.strictEqual(enSheet._rows[1][0], 'REPLIED');
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED');
    assert.strictEqual(esSheet._rows[1][0], 'UNSUBSCRIBED');
    console.log(
      '  ✓ Thread-aware scanner maps personal replies & opt-outs on role-inbox threads back to column D with UNSUBSCRIBED precedence'
    );
  }

  // 13. RFC 3834 auto-responders and EN/ES out-of-office subjects are skipped
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'AutoSub Co', 'autosub@example.com'),
      makeLeadRow('SENT', 'PrecBulk Co', 'precbulk@example.com'),
      makeLeadRow('SENT', 'XSuppress Co', 'xsuppress@example.com'),
      makeLeadRow('SENT', 'XAutoreply Co', 'xautoreply@example.com'),
      makeLeadRow('SENT', 'XAutorespond Co', 'xautorespond@example.com'),
      makeLeadRow('SENT', 'En OOO Co', 'en-ooo@example.com'),
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('SENT', 'Es OOO Co', 'es-ooo@example.es'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getFrom: () => 'autosub@example.com',
              getHeader: (h) => (h === 'Auto-Submitted' ? 'auto-replied' : ''),
              getPlainBody: () => 'I am out of office. Reply stop to cancel.',
            },
            {
              getFrom: () => 'precbulk@example.com',
              getHeader: (h) => (h === 'Precedence' ? 'bulk' : ''),
              getPlainBody: () => 'Automated bulk receipt.',
            },
            {
              getFrom: () => 'xsuppress@example.com',
              getHeader: (h) => (h === 'X-Auto-Response-Suppress' ? 'OOF, AutoReply' : ''),
              getPlainBody: () => 'On vacation until Monday.',
            },
            {
              getFrom: () => 'xautoreply@example.com',
              getHeader: (h) => (h === 'X-Autoreply' ? 'yes' : ''),
              getPlainBody: () => 'Thank you for your email.',
            },
            {
              getFrom: () => 'xautorespond@example.com',
              getHeader: (h) => (h === 'X-Autorespond' ? 'yes' : ''),
              getPlainBody: () => 'Auto-response received.',
            },
            {
              getFrom: () => 'en-ooo@example.com',
              getSubject: () => 'Automatic reply: Out of office until Jan 5',
              getPlainBody: () => 'Thanks for reaching out, I am away.',
            },
            {
              getFrom: () => 'es-ooo@example.es',
              getSubject: () => 'Respuesta automática: Fuera de la oficina',
              getPlainBody: () => 'Estoy de vacaciones hasta el lunes.',
            },
          ],
        },
      ],
    });

    const res = sandbox.scanRepliesAndOptOuts();
    assert.strictEqual(res.replied, 0, 'Auto-responders must never mark rows REPLIED');
    assert.strictEqual(res.unsubscribed, 0, 'Auto-responders must never mark rows UNSUBSCRIBED');
    for (let i = 1; i <= 6; i++) {
      assert.strictEqual(enSheet._rows[i][0], 'SENT', `EN row ${i} must remain SENT`);
    }
    assert.strictEqual(esSheet._rows[1][0], 'SENT', 'ES OOO row must remain SENT');
    console.log(
      '  ✓ RFC 3834 auto-responder headers and EN/ES out-of-office subjects are skipped cleanly'
    );
  }

  // 13b. getMessageHeader trusts getHeader() without calling getRawContent(), caches raw fallback once per message, and handles edge cases
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Normal Reply Co', 'normal-reply@example.com'),
      makeLeadRow('SENT', 'Header Auto Co', 'header-auto@example.com'),
      makeLeadRow('SENT', 'Legacy Normal Co', 'legacy-normal@example.com'),
      makeLeadRow('SENT', 'Legacy Auto Co', 'legacy-auto@example.com'),
      makeLeadRow('SENT', 'Throwing Header Co', 'throwing-header@example.com'),
    ]);

    let normalReplyRawCalls = 0;
    let headerAutoRawCalls = 0;
    let legacyNormalRawCalls = 0;
    let legacyAutoRawCalls = 0;
    let throwingHeaderRawCalls = 0;

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getFrom: () => 'normal-reply@example.com',
              getHeader: () => '',
              getRawContent: () => {
                normalReplyRawCalls++;
                return 'From: normal-reply@example.com\r\nSubject: Re: Partnership\r\n\r\nSounds great!';
              },
              getSubject: () => 'Re: Partnership',
              getPlainBody: () => 'Sounds great, let us chat next week!',
            },
            {
              getFrom: () => 'header-auto@example.com',
              getHeader: (h) => (h === 'Auto-Submitted' ? 'auto-replied' : ''),
              getRawContent: () => {
                headerAutoRawCalls++;
                return 'From: header-auto@example.com\r\nAuto-Submitted: auto-replied\r\n\r\nOOO';
              },
              getSubject: () => 'Re: Partnership',
              getPlainBody: () => 'Away from keyboard.',
            },
            {
              getFrom: () => 'legacy-normal@example.com',
              getRawContent: () => {
                legacyNormalRawCalls++;
                return 'From: legacy-normal@example.com\r\nSubject: Re: Partnership\r\n\r\nInterested!';
              },
              getSubject: () => 'Re: Partnership',
              getPlainBody: () => 'Interested in collaborating!',
            },
            {
              getFrom: () => 'legacy-auto@example.com',
              getRawContent: () => {
                legacyAutoRawCalls++;
                return 'From: legacy-auto@example.com\r\nX-Autorespond: yes\r\n\r\nAutomated response.';
              },
              getSubject: () => 'Re: Partnership',
              getPlainBody: () => 'Automated response.',
            },
            {
              getFrom: () => 'throwing-header@example.com',
              getHeader: () => {
                throw new Error('Transient Gmail getHeader failure');
              },
              getRawContent: () => {
                throwingHeaderRawCalls++;
                return 'From: throwing-header@example.com\r\nPrecedence: bulk\r\n\r\nBulk notice.';
              },
              getSubject: () => 'Re: Partnership',
              getPlainBody: () => 'Bulk notice.',
            },
          ],
        },
      ],
    });

    const res = sandbox.scanRepliesAndOptOuts();
    assert.strictEqual(
      normalReplyRawCalls,
      0,
      'Normal reply with getHeader() returning "" must never invoke getRawContent()'
    );
    assert.strictEqual(
      headerAutoRawCalls,
      0,
      'RFC 3834 auto-responder detected via getHeader() must never invoke getRawContent()'
    );
    assert.strictEqual(
      legacyNormalRawCalls,
      1,
      'Legacy message without getHeader() must call getRawContent() at most once across all 5 header checks'
    );
    assert.strictEqual(
      legacyAutoRawCalls,
      1,
      'Legacy auto-responder without getHeader() must call getRawContent() at most once'
    );
    assert.strictEqual(
      throwingHeaderRawCalls,
      1,
      'Message whose getHeader() throws must fall back to cached getRawContent() at most once'
    );
    assert.strictEqual(res.replied, 2, 'Normal and legacy human replies must be marked REPLIED');
    assert.strictEqual(res.unsubscribed, 0);
    assert.strictEqual(enSheet._rows[1][0], 'REPLIED', 'Normal reply row must be REPLIED');
    assert.strictEqual(enSheet._rows[2][0], 'SENT', 'Header auto-responder row must remain SENT');
    assert.strictEqual(enSheet._rows[3][0], 'REPLIED', 'Legacy human reply row must be REPLIED');
    assert.strictEqual(enSheet._rows[4][0], 'SENT', 'Legacy auto-responder row must remain SENT');
    assert.strictEqual(
      enSheet._rows[5][0],
      'SENT',
      'Throwing-getHeader auto-responder fallback must skip row and keep SENT'
    );

    // Empty raw content is also cached so getRawContent() is only called once
    let emptyRawCalls = 0;
    const emptyRawMsg = {
      getRawContent: () => {
        emptyRawCalls++;
        return '';
      },
    };
    assert.strictEqual(sandbox.getMessageHeader(emptyRawMsg, 'Auto-Submitted'), '');
    assert.strictEqual(sandbox.getMessageHeader(emptyRawMsg, 'Precedence'), '');
    assert.strictEqual(
      emptyRawCalls,
      1,
      'Empty getRawContent() result must be cached and not re-fetched'
    );

    // Guard against null, undefined, and non-object inputs
    assert.strictEqual(sandbox.getMessageHeader(null, 'Auto-Submitted'), '');
    assert.strictEqual(sandbox.getMessageHeader(undefined, 'Auto-Submitted'), '');
    assert.strictEqual(sandbox.getMessageHeader('not-an-object', 'Auto-Submitted'), '');
    assert.strictEqual(sandbox.getMessageHeader(42, 'Auto-Submitted'), '');

    console.log(
      '  ✓ getMessageHeader trusts getHeader() (0 raw calls), caches raw fallback once per message, and guards edge cases'
    );
  }

  // 14. Phrase-level EN/ES opt-outs vs casual positive replies ("stop", "remove", "baja") and unquoted privacy/opt-out footers
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Casual Stop Remove', 'casual-en@example.com'),
      makeLeadRow('SENT', 'Unquoted Footer Reply', 'unquoted-footer@example.com'),
      makeLeadRow('SENT', 'Standalone Stop', 'standalone-stop@example.com'),
      makeLeadRow('SENT', 'Phrase Stop Contacting', 'phrase-stop@example.com'),
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('SENT', 'Casual Baja ES', 'casual-es@example.es'),
      makeLeadRow('SENT', 'Standalone Baja ES', 'standalone-baja@example.es'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getFrom: () => 'casual-en@example.com',
              getPlainBody: () =>
                "We can't stop playing Playmaker, can we remove the UTM parameter?",
            },
            {
              getFrom: () => 'unquoted-footer@example.com',
              getPlainBody: () =>
                'Sounds awesome, let us set up a call!\n\n' +
                'Mailing address: 123 Football Way, Suite 400, London EC1A 1BB, UK\n' +
                'You are receiving this B2B outreach at a public editorial/business address under legitimate interest (GDPR Art. 6(1)(f)); we retain only your business contact details for partnership outreach and honor all opt-out or erasure requests immediately.\n' +
                'If you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.',
            },
            {
              getFrom: () => 'standalone-stop@example.com',
              getPlainBody: () => 'STOP!',
            },
            {
              getFrom: () => 'phrase-stop@example.com',
              getPlainBody: () => 'Please stop contacting us.',
            },
            {
              getFrom: () => 'casual-es@example.es',
              getPlainBody: () =>
                'La baja de Pedri nos complica el partido, pero nos encanta Playmaker.',
            },
            {
              getFrom: () => 'standalone-baja@example.es',
              getPlainBody: () => '  Baja.  ',
            },
          ],
        },
      ],
    });

    const res = sandbox.scanRepliesAndOptOuts();
    assert.strictEqual(
      res.replied,
      3,
      'Casual EN/ES replies and unquoted-footer reply must be REPLIED'
    );
    assert.strictEqual(
      res.unsubscribed,
      3,
      'Standalone stop/baja and explicit opt-out phrase must be UNSUBSCRIBED'
    );
    assert.strictEqual(enSheet._rows[1][0], 'REPLIED');
    assert.strictEqual(enSheet._rows[2][0], 'REPLIED');
    assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[4][0], 'UNSUBSCRIBED');
    assert.strictEqual(esSheet._rows[1][0], 'REPLIED');
    assert.strictEqual(esSheet._rows[2][0], 'UNSUBSCRIBED');
    console.log(
      '  ✓ Phrase-level opt-outs avoid false positives on casual stop/remove/baja and strip unquoted compliance footers'
    );
  }

  // 15. Status gating: READY / PENDING_REVIEW / BOUNCED rows are never mutated by unrelated inbox threads; FALLBACK_SENT can become REPLIED
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('READY', 'Unsent Ready', 'ready-lead@example.com'),
      makeLeadRow('PENDING_REVIEW', 'Unsent Pending', 'pending-lead@example.com'),
      makeLeadRow('READY', 'Unsent Ready OptOut', 'ready-optout@example.com'),
      makeLeadRow('BOUNCED', 'Bounced Lead', 'bounced-lead@example.com', 'BOUNCED: 550'),
      makeLeadRow('FALLBACK_SENT', 'Fallback Lead', 'fallback-lead@example.com', 'DM sent'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      gmailThreads: [
        {
          getMessages: () => [
            {
              getFrom: () => 'ready-lead@example.com',
              getPlainBody: () => 'Unrelated newsletter or inbound email.',
            },
            {
              getFrom: () => 'pending-lead@example.com',
              getPlainBody: () => 'Unrelated inbox thread.',
            },
            {
              getFrom: () => 'ready-optout@example.com',
              getPlainBody: () => 'Click here to unsubscribe from our newsletter.',
            },
            {
              getFrom: () => 'bounced-lead@example.com',
              getPlainBody: () => 'Hello from bounced lead.',
            },
            {
              getFrom: () => 'fallback-lead@example.com',
              getPlainBody: () => 'Saw your DM, happy to chat by email!',
            },
          ],
        },
      ],
    });

    const res = sandbox.scanRepliesAndOptOuts();
    assert.strictEqual(res.replied, 1, 'Only FALLBACK_SENT row should transition to REPLIED');
    assert.strictEqual(
      res.unsubscribed,
      0,
      'Unrelated inbox message must not unsubscribe unsent READY row'
    );
    assert.strictEqual(enSheet._rows[1][0], 'READY');
    assert.strictEqual(enSheet._rows[2][0], 'PENDING_REVIEW');
    assert.strictEqual(enSheet._rows[3][0], 'READY');
    assert.strictEqual(enSheet._rows[4][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[5][0], 'REPLIED');
    console.log(
      '  ✓ Status gating prevents READY/PENDING_REVIEW/BOUNCED rows from mutating on unrelated inbox threads while allowing FALLBACK_SENT -> REPLIED'
    );
  }

  // 16. Outreach compliance config: OUTREACH_SENDER_NAME + OUTREACH_REPLY_TO are required, OUTREACH_POSTAL_ADDRESS is optional
  {
    const enSheetNoAddr = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('READY', 'Partner NoAddr', 'partner-noaddr@example.com'),
    ]);
    const esSheetNoAddr = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('READY', 'Socio SinDir', 'socio-sindir@example.es'),
    ]);

    // Empty / unset postal address does NOT block batchSendActiveTabOutreach() or sendDailyBilingualBatch()
    const { sandbox: noAddrActiveSb, sentEmails: noAddrActiveSent } = loadOutreachSandbox({
      scriptProperties: { OUTREACH_POSTAL_ADDRESS: '' },
      sheets: { 'Outreach - English': enSheetNoAddr },
      activeSheetName: 'Outreach - English',
    });
    const noAddrConfig = noAddrActiveSb.getOutreachComplianceConfig();
    assert.strictEqual(noAddrConfig.isValid, true, 'Config must be valid without postal address');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(noAddrConfig.missing)), []);
    assert.strictEqual(noAddrConfig.postalAddress, '');

    const noAddrActiveRes = noAddrActiveSb.batchSendActiveTabOutreach();
    assert.strictEqual(
      noAddrActiveRes.sent,
      1,
      'EN batch send must succeed without postal address'
    );
    assert.strictEqual(noAddrActiveSent.length, 1);
    assert.ok(
      !noAddrActiveSent[0].body.includes('Mailing address:'),
      'Dispatched EN email must omit Mailing address label when postal address is empty'
    );
    assert.ok(
      !noAddrActiveSent[0].body.includes('Dirección postal:'),
      'Dispatched EN email must not include Spanish postal label'
    );
    assert.ok(
      !noAddrActiveSent[0].body.includes('\n\n\n'),
      'Dispatched EN email must not contain extra blank lines when postal address is omitted'
    );
    assert.strictEqual(noAddrActiveSent[0].body, noAddrActiveSent[0].body.trim());
    assert.ok(
      noAddrActiveSent[0].body.includes('GDPR Art. 6(1)(f)'),
      'Dispatched EN email must still include GDPR privacy notice when postal address is omitted'
    );
    assert.ok(
      noAddrActiveSent[0].body.includes('reply with "unsubscribe"'),
      'Dispatched EN email must still include opt-out line when postal address is omitted'
    );

    const { sandbox: noAddrDailySb, sentEmails: noAddrDailySent } = loadOutreachSandbox({
      scriptProperties: { OUTREACH_POSTAL_ADDRESS: undefined },
      sheets: { 'Outreach - English': enSheetNoAddr, 'Outreach - Spanish': esSheetNoAddr },
    });
    const noAddrDailyRes = noAddrDailySb.sendDailyBilingualBatch();
    assert.strictEqual(noAddrDailyRes.sent, 1, 'ES daily send must succeed without postal address');
    assert.strictEqual(noAddrDailySent.length, 1);
    assert.ok(
      !noAddrDailySent[0].body.includes('Dirección postal:'),
      'Dispatched ES email must omit Dirección postal label when postal address is unset'
    );
    assert.ok(
      !noAddrDailySent[0].body.includes('Mailing address:'),
      'Dispatched ES email must not include English postal label'
    );
    assert.ok(
      !noAddrDailySent[0].body.includes('\n\n\n'),
      'Dispatched ES email must not contain extra blank lines when postal address is omitted'
    );
    assert.strictEqual(noAddrDailySent[0].body, noAddrDailySent[0].body.trim());
    assert.ok(
      noAddrDailySent[0].body.includes('RGPD art. 6.1.f'),
      'Dispatched ES email must still include ES GDPR privacy notice when postal address is omitted'
    );
    assert.ok(
      noAddrDailySent[0].body.includes('responde con "baja"'),
      'Dispatched ES email must still include ES opt-out line when postal address is omitted'
    );

    // Direct helper checks for buildOutreachComplianceFooter() and ensureOutboundBodyCompliance()
    const enFooterNoAddr = noAddrActiveSb.buildOutreachComplianceFooter(false, '');
    assert.ok(!enFooterNoAddr.includes('Mailing address:'));
    assert.strictEqual(enFooterNoAddr.split('\n').length, 2);
    const esFooterNoAddr = noAddrActiveSb.buildOutreachComplianceFooter(true, '   ');
    assert.ok(!esFooterNoAddr.includes('Dirección postal:'));
    assert.strictEqual(esFooterNoAddr.split('\n').length, 2);
    const bodyWithOptOutOnly =
      'Hello partner!\n\nIf you prefer not to receive future emails from us, simply reply with "unsubscribe" and we will remove you immediately.';
    const compliantNoAddr = noAddrActiveSb.ensureOutboundBodyCompliance(bodyWithOptOutOnly, false, {
      postalAddress: '',
    });
    assert.ok(!compliantNoAddr.includes('Mailing address:'));
    assert.ok(!compliantNoAddr.includes('\n\n\n'));
    assert.ok(compliantNoAddr.includes('GDPR Art. 6(1)(f)'));
    assert.ok(
      compliantNoAddr.endsWith('reply with "unsubscribe" and we will remove you immediately.')
    );

    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('READY', 'Partner One', 'partner1@example.com'),
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeLeadRow('READY', 'Socio Uno', 'socio1@example.es'),
    ]);

    // Missing or invalid reply-to blocks batchSendActiveTabOutreach()
    const {
      sandbox: missingReplySb,
      sentEmails: missingReplySent,
      logMessages: missingReplyLogs,
    } = loadOutreachSandbox({
      scriptProperties: { OUTREACH_REPLY_TO: 'not-an-email' },
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
    });
    const blockedActiveRes = missingReplySb.batchSendActiveTabOutreach();
    assert.strictEqual(blockedActiveRes.sent, 0);
    assert.strictEqual(blockedActiveRes.stoppedReason, 'missing_compliance_config');
    assert.strictEqual(
      missingReplySent.length,
      0,
      'Must not call GmailApp.sendEmail when reply-to is invalid'
    );
    assert.ok(
      missingReplyLogs.some((m) => m.includes('OUTREACH_REPLY_TO')),
      'Must log explicit configuration error mentioning OUTREACH_REPLY_TO'
    );
    assert.ok(
      !missingReplyLogs.some((m) => m.includes('OUTREACH_POSTAL_ADDRESS')),
      'Configuration error must not list optional OUTREACH_POSTAL_ADDRESS as required'
    );
    assert.strictEqual(
      enSheet._rows[1][0],
      'READY',
      'Row must remain READY when config blocks send'
    );

    // Missing sender name blocks sendDailyBilingualBatch()
    const {
      sandbox: missingSenderSb,
      sentEmails: missingSenderSent,
      logMessages: missingSenderLogs,
    } = loadOutreachSandbox({
      scriptProperties: { OUTREACH_SENDER_NAME: '' },
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
    });
    const blockedDailyRes = missingSenderSb.sendDailyBilingualBatch();
    assert.strictEqual(blockedDailyRes.sent, 0);
    assert.strictEqual(blockedDailyRes.stoppedReason, 'missing_compliance_config');
    assert.strictEqual(
      missingSenderSent.length,
      0,
      'Daily batch must not send when sender name is missing'
    );
    assert.ok(
      missingSenderLogs.some((m) => m.includes('OUTREACH_SENDER_NAME')),
      'Must log explicit configuration error mentioning OUTREACH_SENDER_NAME'
    );
    assert.ok(
      !missingSenderLogs.some((m) => m.includes('OUTREACH_POSTAL_ADDRESS')),
      'Daily batch error must not list optional OUTREACH_POSTAL_ADDRESS as required'
    );

    // Valid config with optional postal address configured passes name + replyTo and appends postal address & privacy/opt-out footers on both send paths
    const { sandbox: okActiveSb, sentEmails: okActiveSent } = loadOutreachSandbox({
      scriptProperties: {
        OUTREACH_SENDER_NAME: 'Jordan Lee (Playmaker)',
        OUTREACH_REPLY_TO: 'jordan@playmaker.best',
        OUTREACH_POSTAL_ADDRESS: '42 Pitch Lane, Austin, TX 78701, USA',
      },
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
    });
    const okActiveRes = okActiveSb.batchSendActiveTabOutreach();
    assert.strictEqual(okActiveRes.sent, 1);
    assert.strictEqual(okActiveSent.length, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(okActiveSent[0].opts)), {
      name: 'Jordan Lee (Playmaker)',
      replyTo: 'jordan@playmaker.best',
    });
    assert.ok(
      okActiveSent[0].body.includes('Mailing address: 42 Pitch Lane, Austin, TX 78701, USA'),
      'Dispatched EN email must include physical postal address when configured'
    );
    assert.ok(
      okActiveSent[0].body.includes('GDPR Art. 6(1)(f)'),
      'Dispatched EN email must include GDPR privacy notice'
    );

    const { sandbox: okDailySb, sentEmails: okDailySent } = loadOutreachSandbox({
      scriptProperties: {
        OUTREACH_SENDER_NAME: 'Jordan Lee (Playmaker)',
        OUTREACH_REPLY_TO: 'jordan@playmaker.best',
        OUTREACH_POSTAL_ADDRESS: '42 Pitch Lane, Austin, TX 78701, USA',
      },
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
    });
    const okDailyRes = okDailySb.sendDailyBilingualBatch();
    assert.strictEqual(okDailyRes.sent, 1);
    assert.strictEqual(okDailySent.length, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(okDailySent[0].opts)), {
      name: 'Jordan Lee (Playmaker)',
      replyTo: 'jordan@playmaker.best',
    });
    assert.ok(
      okDailySent[0].body.includes('Dirección postal: 42 Pitch Lane, Austin, TX 78701, USA'),
      'Dispatched ES email must include localized physical postal address when configured'
    );
    assert.ok(
      okDailySent[0].body.includes('RGPD art. 6.1.f'),
      'Dispatched ES email must include ES GDPR privacy notice'
    );
    console.log(
      '  ✓ Both GmailApp.sendEmail() paths require sender name + replyTo, treat postal address as optional, and include/omit compliance footers cleanly'
    );
  }

  // 18. ScriptLock guards on scanRepliesAndOptOuts, detectAndMarkBounces, and prospectAndAddDomain (network I/O outside lock, retryable: true on contention, duplicate re-check inside lock)
  {
    const replyThread = {
      getMessages: () => [
        {
          isDraft: () => false,
          getFrom: () => 'partner@lockedsite.example',
          getTo: () => 'playmaker.team@gmail.com',
          getPlainBody: () => 'Please unsubscribe me from future emails.',
          getHeader: () => '',
        },
      ],
    };
    const bounceThread = {
      getMessages: () => [
        {
          getHeader: (name) =>
            name === 'Final-Recipient' ? 'rfc822; bounce@lockedsite.example' : '',
          getPlainBody: () => '550 5.1.1 User unknown',
        },
      ],
    };

    // 18a: scanRepliesAndOptOuts lock contention returns retryable: true via doPost with zero sheet writes
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'LockedSite', 'partner@lockedsite.example'),
      ]);
      const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
        apiToken: 'sec-token',
        sheets: { 'Outreach - English': enSheet },
        gmailThreads: [replyThread],
        lockAvailable: false,
      });
      const resp = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({ action: 'scan_replies', token: 'sec-token' }),
            },
          })
          .getContent()
      );
      assert.strictEqual(resp.status, 'error');
      assert.strictEqual(resp.code, 'locked');
      assert.strictEqual(resp.retryable, true);
      assert.strictEqual(
        enSheet._rows[1][0],
        'SENT',
        'Sheet must not mutate when lock unavailable'
      );
      assert.strictEqual(gmailSearchCalls[0].lockHeldDuringSearch, false);
    }

    // 18b: scanRepliesAndOptOuts acquires and releases lock AFTER Gmail search
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'LockedSite', 'partner@lockedsite.example'),
      ]);
      const { sandbox, gmailSearchCalls, lockEvents } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        gmailThreads: [replyThread],
        lockAvailable: true,
      });
      const res = sandbox.scanRepliesAndOptOuts();
      assert.strictEqual(res.unsubscribed, 1);
      assert.strictEqual(enSheet._rows[1][0], 'UNSUBSCRIBED');
      assert.strictEqual(gmailSearchCalls[0].lockHeldDuringSearch, false);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    }

    // 18c: detectAndMarkBounces lock contention returns retryable: true via doPost with zero sheet writes
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'BounceSite', 'bounce@lockedsite.example'),
      ]);
      const { sandbox, gmailSearchCalls } = loadOutreachSandbox({
        apiToken: 'sec-token',
        sheets: { 'Outreach - English': enSheet },
        gmailThreads: [bounceThread],
        lockAvailable: false,
      });
      const resp = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({ action: 'bounces', token: 'sec-token' }),
            },
          })
          .getContent()
      );
      assert.strictEqual(resp.status, 'error');
      assert.strictEqual(resp.code, 'locked');
      assert.strictEqual(resp.retryable, true);
      assert.strictEqual(
        enSheet._rows[1][0],
        'SENT',
        'Sheet must not mutate when lock unavailable'
      );
      assert.strictEqual(gmailSearchCalls[0].lockHeldDuringSearch, false);
    }

    // 18d: detectAndMarkBounces acquires and releases lock AFTER Gmail search
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'BounceSite', 'bounce@lockedsite.example'),
      ]);
      const { sandbox, gmailSearchCalls, lockEvents } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        gmailThreads: [bounceThread],
        lockAvailable: true,
      });
      const res = sandbox.detectAndMarkBounces();
      assert.strictEqual(res.bounced, 1);
      assert.strictEqual(enSheet._rows[1][0], 'BOUNCED');
      assert.strictEqual(gmailSearchCalls[0].lockHeldDuringSearch, false);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    }

    // 18e: prospectAndAddDomain runs HTTP fetch outside lock, returns retryable: true on lock contention, and re-checks duplicates inside lock
    {
      const enSheet = createMockSheet('Outreach - English', [HEADERS]);
      const { sandbox, urlFetchCalls } = loadOutreachSandbox({
        apiToken: 'sec-token',
        sheets: { 'Outreach - English': enSheet },
        lockAvailable: false,
      });
      const resp = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                action: 'prospect_domain',
                token: 'sec-token',
                domain: 'newpartner.example',
                isSpanish: false,
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(resp.status, 'error');
      assert.strictEqual(resp.code, 'locked');
      assert.strictEqual(resp.retryable, true);
      assert.strictEqual(enSheet._rows.length, 1, 'Must not append row when lock unavailable');
      assert.ok(urlFetchCalls.length >= 1);
      assert.strictEqual(urlFetchCalls[0].lockHeldDuringFetch, false);
    }

    {
      // Simulate a concurrent writer inserting the same domain while HTTP fetch is in flight
      const enSheet = createMockSheet('Outreach - English', [HEADERS]);
      const { sandbox, urlFetchCalls, lockEvents } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        lockAvailable: true,
        urlFetchHandler: () => {
          enSheet.appendRow(makeLeadRow('PENDING_REVIEW', 'RaceFC', 'hi@racepartner.example'));
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><head><title>RaceFC</title></head><body>hi@racepartner.example</body></html>',
          };
        },
      });
      const res = sandbox.prospectAndAddDomain('racepartner.example', false);
      assert.strictEqual(res.success, false);
      assert.strictEqual(
        res.duplicate,
        true,
        'Duplicate re-check inside ScriptLock must detect concurrent insertion'
      );
      assert.strictEqual(enSheet._rows.length, 2, 'Must not append duplicate row');
      assert.strictEqual(urlFetchCalls[0].lockHeldDuringFetch, false);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    }

    console.log(
      '  ✓ scanRepliesAndOptOuts, detectAndMarkBounces, and prospectAndAddDomain enforce ScriptLock with network I/O outside lock and duplicate re-check'
    );
  }

  // 19. evaluateBounceCircuitBreaker filters timestampedRows by cutoffMs before untimestamped fallback
  {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const staleTs = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days ago (< 14d cutoff)
    const recentTs = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString(); // 2 days ago (>= 14d cutoff)

    // 19a: Stale timestamped rows + recent untimestamped high-bounce rows must fall back to untimestampedByTab and trip
    {
      const enRows = [HEADERS];
      enRows.push(['SENT', 'OldCo', 'Media', 'old@x.example', '', '', 'S', 'B', staleTs, '']);
      for (let i = 1; i <= 4; i++) {
        enRows.push(['BOUNCED', `B${i}`, 'Media', `b${i}@x.example`, '', '', 'S', 'B', '', '']);
      }
      for (let i = 1; i <= 6; i++) {
        enRows.push(['SENT', `S${i}`, 'Media', `s${i}@x.example`, '', '', 'S', 'B', '', '']);
      }
      const { sandbox } = loadOutreachSandbox({
        sheets: { 'Outreach - English': createMockSheet('Outreach - English', enRows) },
        dateNow: () => nowMs,
      });
      const cb = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(
        cb.windowMode,
        'latest_rows',
        'Must fall back to latest_rows when all timestamped rows are older than cutoffMs'
      );
      assert.strictEqual(cb.totalDispatched, 10);
      assert.strictEqual(cb.bouncedCount, 4);
      assert.strictEqual(cb.bounceRatePct, 40);
      assert.strictEqual(
        cb.tripped,
        true,
        'Circuit breaker must trip on untimestamped bounce spike when timestamped rows are stale'
      );
    }

    // 19b: When recent in-window timestamped rows exist, stay in rolling_days mode and ignore stale/untimestamped rows
    {
      const enRows = [HEADERS];
      enRows.push(['BOUNCED', 'OldB', 'Media', 'oldb@x.example', '', '', 'S', 'B', staleTs, '']);
      for (let i = 1; i <= 5; i++) {
        enRows.push(['BOUNCED', `UntB${i}`, 'Media', `ub${i}@x.example`, '', '', 'S', 'B', '', '']);
      }
      for (let i = 1; i <= 10; i++) {
        enRows.push([
          'SENT',
          `RecS${i}`,
          'Media',
          `rs${i}@x.example`,
          '',
          '',
          'S',
          'B',
          recentTs,
          '',
        ]);
      }
      const { sandbox } = loadOutreachSandbox({
        sheets: { 'Outreach - English': createMockSheet('Outreach - English', enRows) },
        dateNow: () => nowMs,
      });
      const cb = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(cb.windowMode, 'rolling_days');
      assert.strictEqual(cb.totalDispatched, 10);
      assert.strictEqual(cb.bouncedCount, 0);
      assert.strictEqual(cb.tripped, false);
    }

    console.log(
      '  ✓ evaluateBounceCircuitBreaker falls back to untimestamped rows when all timestamped rows are older than cutoffMs'
    );
  }

  // 20. Batch GmailApp.getMessagesForThreads in scanRepliesAndOptOuts & detectAndMarkBounces, fallback, and indexed O(M*B) bounce matching
  {
    // 20a: scanRepliesAndOptOuts on 120 threads batches into chunks of [50, 50, 20] with 0 direct getMessages() calls
    {
      const enRows = [HEADERS];
      for (let i = 0; i < 120; i++) {
        enRows.push(makeLeadRow('SENT', `Lead${i}`, `lead${i}@batch.example`));
      }
      let directGetMessagesCalls = 0;
      const allThreads = Array.from({ length: 120 }, (_, i) => {
        const msgs = [
          {
            isDraft: () => false,
            getFrom: () => 'playmaker.team@gmail.com',
            getTo: () => `lead${i}@batch.example`,
            getHeader: () => '',
            getPlainBody: () => 'Initial outreach',
          },
          {
            isDraft: () => false,
            getFrom: () => `lead${i}@batch.example`,
            getTo: () => 'playmaker.team@gmail.com',
            getHeader: () => '',
            getSubject: () => 'Re: Partnership',
            getPlainBody: () =>
              i % 10 === 0 ? 'Please unsubscribe me' : 'Interested, let us talk',
          },
        ];
        return {
          _messages: msgs,
          getMessages: () => {
            directGetMessagesCalls++;
            return msgs;
          },
        };
      });

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, gmailBatchFetchCalls } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        },
        gmailSearchHandler: (query, start, max) => allThreads.slice(start, start + max),
      });

      const res = sandbox.scanRepliesAndOptOuts();
      assert.strictEqual(res.unsubscribed, 12);
      assert.strictEqual(res.replied, 108);
      assert.strictEqual(
        directGetMessagesCalls,
        0,
        'scanRepliesAndOptOuts must make 0 direct thread.getMessages() calls when getMessagesForThreads exists'
      );
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [50, 50, 20],
        'scanRepliesAndOptOuts on 120 threads must batch into chunks of [50, 50, 20]'
      );
      assert.ok(
        gmailBatchFetchCalls.every((c) => c.lockHeldDuringBatchFetch === false),
        'getMessagesForThreads in scanRepliesAndOptOuts must run outside ScriptLock'
      );
    }

    // 20b: detectAndMarkBounces on 120 threads batches into chunks of [50, 50, 20] with 0 direct getMessages() calls
    {
      const enRows = [HEADERS];
      for (let i = 0; i < 120; i++) {
        enRows.push(makeLeadRow('SENT', `BounceLead${i}`, `bounce${i}@batch.example`));
      }
      let directGetMessagesCalls = 0;
      const allThreads = Array.from({ length: 120 }, (_, i) => {
        const msgs = [
          {
            getFrom: () => 'mailer-daemon@googlemail.com',
            getHeader: (h) =>
              h === 'Final-Recipient'
                ? `rfc822; bounce${i}@batch.example`
                : h === 'Status'
                  ? '5.1.1'
                  : '',
            getPlainBody: () => 'Address not found 550 5.1.1',
          },
        ];
        return {
          _messages: msgs,
          getMessages: () => {
            directGetMessagesCalls++;
            return msgs;
          },
        };
      });

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, gmailBatchFetchCalls } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        },
        gmailSearchHandler: (query, start, max) => allThreads.slice(start, start + max),
      });

      const res = sandbox.detectAndMarkBounces();
      assert.strictEqual(res.bounced, 120);
      assert.strictEqual(res.softBounced, 0);
      assert.strictEqual(
        directGetMessagesCalls,
        0,
        'detectAndMarkBounces must make 0 direct thread.getMessages() calls when getMessagesForThreads exists'
      );
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [50, 50, 20],
        'detectAndMarkBounces on 120 threads must batch into chunks of [50, 50, 20]'
      );
      assert.ok(
        gmailBatchFetchCalls.every((c) => c.lockHeldDuringBatchFetch === false),
        'getMessagesForThreads in detectAndMarkBounces must run outside ScriptLock'
      );
    }

    // 20c: Fallback to per-thread getMessages() when GmailApp.getMessagesForThreads is unavailable, plus chunk cap & MAX_EXECUTION_MS
    {
      let fallbackGetMessagesCalls = 0;
      const threads = Array.from({ length: 3 }, (_, i) => {
        const msgs = [
          {
            getFrom: () => 'mailer-daemon@googlemail.com',
            getHeader: (h) =>
              h === 'Final-Recipient'
                ? `rfc822; fb${i}@example.org`
                : h === 'Status'
                  ? '5.1.1'
                  : '',
            getPlainBody: () => '550 5.1.1 User unknown',
          },
        ];
        return {
          _messages: msgs,
          getMessages: () => {
            fallbackGetMessagesCalls++;
            return msgs;
          },
        };
      });
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'FB0', 'fb0@example.org'),
        makeLeadRow('SENT', 'FB1', 'fb1@example.org'),
        makeLeadRow('SENT', 'FB2', 'fb2@example.org'),
      ]);
      const { sandbox } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        },
        includeBatchFetch: false,
        gmailThreads: threads,
      });
      const res = sandbox.detectAndMarkBounces();
      assert.strictEqual(res.bounced, 3);
      assert.strictEqual(
        fallbackGetMessagesCalls,
        3,
        'Must fall back to per-thread getMessages() when GmailApp.getMessagesForThreads is unavailable'
      );

      // Verify getMessagesForThreadsInChunks clamps chunkSize > 50 to 50 and stops at MAX_EXECUTION_MS
      let fakeNow = 1000;
      const { sandbox: capSb, gmailBatchFetchCalls: capCalls } = loadOutreachSandbox({
        dateNow: () => fakeNow,
        gmailBatchFetchHandler: (chunk) => {
          fakeNow += 200000; // Exceeds 270000ms after 2 chunks
          return chunk.map(() => []);
        },
      });
      const dummyThreads = Array.from({ length: 120 }, () => ({ _messages: [] }));
      const fetched = capSb.getMessagesForThreadsInChunks(dummyThreads, 1000, 999);
      assert.deepStrictEqual(
        capCalls.map((c) => c.count),
        [50, 50],
        'getMessagesForThreadsInChunks must clamp chunkSize to 50 and stop before exceeding MAX_EXECUTION_MS'
      );
      assert.strictEqual(fetched.length, 100);
    }

    // 20d: Scale benchmark & regression guard on 500 threads and 2,000 sheet rows:
    // proves 10 batch RPCs (0 per-thread) and O(M*B) indexed bounce matching (0 bouncedEmails.has() full-table scans)
    {
      const enRows = [HEADERS];
      for (let i = 0; i < 1998; i++) {
        enRows.push(makeLeadRow('SENT', `Row${i}`, `lead${i}@scale.example`));
      }
      // Add duplicate row for lead0 and a protected REPLIED row for lead1
      enRows.push(makeLeadRow('SENT', 'Row0Dup', 'lead0@scale.example'));
      enRows.push(makeLeadRow('REPLIED', 'Row1Protected', 'lead1@scale.example', 'REPLIED: hello'));

      let directGetMessagesCalls = 0;
      let setHasCalls = 0;
      let setForEachIterations = 0;
      const allThreads = Array.from({ length: 500 }, (_, i) => {
        const msgs = [
          {
            getFrom: () => 'mailer-daemon@googlemail.com',
            getHeader: (h) =>
              h === 'Final-Recipient'
                ? `rfc822; lead${i}@scale.example`
                : h === 'Status'
                  ? '5.1.1'
                  : '',
            getPlainBody: () => '550 5.1.1 Address not found',
          },
        ];
        return {
          _messages: msgs,
          getMessages: () => {
            directGetMessagesCalls++;
            return msgs;
          },
        };
      });

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, gmailBatchFetchCalls } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        },
        gmailSearchHandler: (query, start, max) => allThreads.slice(start, start + max),
      });

      const origExtract = sandbox.extractBouncedEmailsFromMessage;
      sandbox.extractBouncedEmailsFromMessage = function (msg) {
        const set = origExtract(msg);
        const origHas = set.has.bind(set);
        const origForEach = set.forEach.bind(set);
        set.has = function (key) {
          setHasCalls++;
          return origHas(key);
        };
        set.forEach = function (cb) {
          return origForEach((val) => {
            setForEachIterations++;
            cb(val);
          });
        };
        return set;
      };

      const res = sandbox.detectAndMarkBounces();
      assert.strictEqual(
        res.bounced,
        501,
        'All 500 bounced addresses plus duplicate row for lead0 must be marked BOUNCED while protected REPLIED row stays untouched'
      );
      assert.strictEqual(enSheet._rows[1999][0], 'BOUNCED', 'Duplicate row must be marked BOUNCED');
      assert.strictEqual(
        enSheet._rows[2000][0],
        'REPLIED',
        'Protected REPLIED row must remain untouched'
      );
      assert.strictEqual(
        directGetMessagesCalls,
        0,
        '500-thread bounce scan must make 0 direct thread.getMessages() calls'
      );
      assert.strictEqual(
        gmailBatchFetchCalls.length,
        10,
        '500-thread bounce scan must make exactly 10 GmailApp.getMessagesForThreads calls'
      );
      assert.strictEqual(
        setHasCalls,
        0,
        'detectAndMarkBounces must not scan emailToRows keys via bouncedEmails.has()'
      );
      assert.strictEqual(
        setForEachIterations,
        500,
        'detectAndMarkBounces must iterate only over bouncedEmails (500 lookups vs 1,000,000 O(M*R) scans)'
      );
    }

    console.log(
      '  ✓ Batched getMessagesForThreads (120 & 500 threads), fallback, and O(M*B) indexed bounce matching verified'
    );
  }

  // 21. detectAndMarkBounces ignores drafts, outbound cold emails, and partner replies so 4xx soft-bounce threads stay SENT
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Soft Bounce Partner', 'soft-partner@example.com', 'Initial send'),
      makeLeadRow('SENT', 'DSN Header Only Co', 'dsn-only@example.com', ''),
      makeLeadRow('SENT', 'Empty From Non-DSN Co', 'empty-from@example.com', ''),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
      },
      gmailThreads: [
        {
          getMessages: () => [
            // Outbound cold email in the same thread (no SMTP status code -> must NOT default to hard bounce)
            {
              isDraft: () => false,
              getFrom: () => 'Alex Rivera <playmaker.team@gmail.com>',
              getPlainBody: () =>
                'Hi soft-partner@example.com, would love to partner on Playmaker!',
            },
            // Draft message from mailer-daemon -> must be skipped
            {
              isDraft: () => true,
              getFrom: () => 'mailer-daemon@googlemail.com',
              getHeader: (name) => {
                if (name === 'Final-Recipient') return 'rfc822; soft-partner@example.com';
                if (name === 'Status') return '5.1.1';
                return '';
              },
              getPlainBody: () => '550 5.1.1 User unknown',
            },
            // Inbound reply from partner in the same thread -> must be skipped
            {
              isDraft: () => false,
              getFrom: () => 'Partner Editor <soft-partner@example.com>',
              getPlainBody: () => 'Please resend to soft-partner@example.com later.',
            },
            // Actual 4xx soft-bounce DSN from mailer-daemon
            {
              isDraft: () => false,
              getFrom: () => 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
              getHeader: (name) => {
                if (name === 'Final-Recipient') return 'rfc822; soft-partner@example.com';
                if (name === 'Status') return '4.2.2';
                return '';
              },
              getPlainBody: () =>
                'Temporary failure.\nThe response from the remote server was: 452 4.2.2 Mailbox full\n',
            },
          ],
        },
        {
          getMessages: () => [
            // Legacy fixture with empty getFrom() but structured DSN headers -> still processed
            {
              isDraft: () => false,
              getFrom: () => '',
              getHeader: (name) => {
                if (name === 'Final-Recipient') return 'rfc822; dsn-only@example.com';
                if (name === 'Status') return '5.1.1';
                return '';
              },
              getPlainBody: () => '550 5.1.1 User unknown',
            },
            // Empty getFrom() with NO structured DSN headers -> skipped
            {
              isDraft: () => false,
              getFrom: () => '',
              getPlainBody: () => 'Random thread note mentioning empty-from@example.com',
            },
          ],
        },
      ],
    });

    const res = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      res.bounced,
      1,
      'Only the structured-DSN 5xx message should be marked as hard bounce (not outbound/draft/reply)'
    );
    assert.strictEqual(res.softBounced, 1, '4xx soft-bounce DSN must be logged once');
    assert.strictEqual(
      enSheet._rows[1][0],
      'SENT',
      '4xx soft-bounce thread with outbound email must leave partner status as SENT'
    );
    assert.ok(
      enSheet._rows[1][9].includes('SOFT_BOUNCE (4xx)'),
      '4xx soft-bounce note must be appended'
    );
    assert.strictEqual(
      enSheet._rows[2][0],
      'BOUNCED',
      'Structured DSN message without sender header must still mark BOUNCED'
    );
    assert.strictEqual(
      enSheet._rows[3][0],
      'SENT',
      'Message with empty getFrom() and no structured DSN headers must be ignored'
    );
    console.log(
      '  ✓ detectAndMarkBounces skips drafts and non-bounce senders so 4xx soft-bounce threads remain SENT'
    );
  }

  // 22. getMessagesForThreadsInChunks catches batch & per-thread Gmail errors, preserves alignment, and lets bounce/reply scans finish
  {
    const m0 = { id: 'm0' };
    const m2 = { id: 'm2' };
    const m3 = { id: 'm3' };
    const t0 = {
      _messages: [m0],
      getMessages: () => [m0],
    };
    const t1 = {
      _messages: [{ id: 'never' }],
      getMessages: () => {
        throw new Error('Thread 1 transiently unavailable');
      },
    };
    const t2 = {
      _messages: [m2],
      getMessages: () => [m2],
    };
    const t3 = {
      _messages: [m3],
      getMessages: () => [m3],
    };

    let chunkAttempt = 0;
    const { sandbox, logMessages } = loadOutreachSandbox({
      gmailBatchFetchHandler: (chunk) => {
        chunkAttempt++;
        if (chunkAttempt === 1) {
          throw new Error('Transient Gmail batch API failure');
        }
        return chunk.map((t) => t._messages);
      },
    });

    const result = sandbox.getMessagesForThreadsInChunks([t0, t1, t2, t3], Date.now(), 2);
    assert.strictEqual(result.length, 4, 'Result length must match input threads array length');
    assert.strictEqual(result[0].length, 1);
    assert.strictEqual(result[0][0].id, 'm0');
    assert.strictEqual(result[1].length, 0, 'Throwing thread must yield empty array at its index');
    assert.strictEqual(result[2].length, 1);
    assert.strictEqual(result[2][0].id, 'm2');
    assert.strictEqual(result[3].length, 1);
    assert.strictEqual(result[3][0].id, 'm3');
    assert.ok(
      logMessages.some((l) => l.includes('GmailApp.getMessagesForThreads failed')),
      'Batch fetch error must be logged'
    );
    assert.ok(
      logMessages.some((l) => l.includes('Gmail thread.getMessages() failed')),
      'Per-thread error must be logged'
    );

    // End-to-end: detectAndMarkBounces and scanRepliesAndOptOuts both complete when getMessagesForThreads throws
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeLeadRow('SENT', 'Good Bounce Co', 'good-bounce@example.com'),
      makeLeadRow('SENT', 'Good Reply Co', 'good-reply@example.com'),
    ]);
    const { sandbox: sbE2E } = loadOutreachSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
      },
      gmailBatchFetchHandler: () => {
        throw new Error('Gmail batch RPC error');
      },
      gmailSearchHandler: (query) => {
        if (query.includes('to:me')) {
          return [
            {
              getMessages: () => {
                throw new Error('Corrupt reply thread');
              },
            },
            {
              getMessages: () => [
                {
                  isDraft: () => false,
                  getFrom: () => 'good-reply@example.com',
                  getPlainBody: () => 'Yes, sounds great!',
                },
              ],
            },
          ];
        }
        return [
          {
            getMessages: () => {
              throw new Error('Corrupt bounce thread');
            },
          },
          {
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => 'mailer-daemon@googlemail.com',
                getHeader: (h) =>
                  h === 'Final-Recipient'
                    ? 'rfc822; good-bounce@example.com'
                    : h === 'Status'
                      ? '5.1.1'
                      : '',
                getPlainBody: () => '550 5.1.1 User unknown',
              },
            ],
          },
        ];
      },
    });

    const replyRes = sbE2E.scanRepliesAndOptOuts();
    assert.strictEqual(replyRes.replied, 1, 'scanRepliesAndOptOuts must complete via fallback');
    assert.strictEqual(enSheet._rows[2][0], 'REPLIED');

    const bounceRes = sbE2E.detectAndMarkBounces();
    assert.strictEqual(bounceRes.bounced, 1, 'detectAndMarkBounces must complete via fallback');
    assert.strictEqual(enSheet._rows[1][0], 'BOUNCED');
    console.log(
      '  ✓ getMessagesForThreadsInChunks falls back to per-thread reads with alignment preserved on Gmail errors'
    );
  }

  // Batched SpreadsheetApp writes & in-memory quota regression tests
  {
    const FULL_HEADERS = HEADERS.concat(['Thread ID', 'Follow-Up Stage', 'Next Action Date']);

    // A. scanRepliesAndOptOuts: 0 setValue(), <= 2 setValues() per modified tab, 0 writes when no rows match
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'ReplyCo1', 'r1@batch.example'),
        makeLeadRow('SENT', 'ReplyCo2', 'r2@batch.example'),
        makeLeadRow('SENT', 'UnsubCo1', 'u1@batch.example'),
        makeLeadRow('READY', 'UntouchedCo', 'stay@batch.example', 'keep-note'),
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [
        HEADERS,
        makeLeadRow('SENT', 'NoMatchEs', 'nomatch@batch.es'),
      ]);

      const { sandbox, flushCalls } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        gmailThreads: [
          {
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => 'r1@batch.example',
                getPlainBody: () => 'Yes!',
              },
            ],
          },
          {
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => 'r2@batch.example',
                getPlainBody: () => 'Interested',
              },
            ],
          },
          {
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => 'u1@batch.example',
                getPlainBody: () => 'Please unsubscribe me',
              },
            ],
          },
        ],
      });

      const res = sandbox.scanRepliesAndOptOuts();
      assert.strictEqual(res.replied, 2);
      assert.strictEqual(res.unsubscribed, 1);
      assert.strictEqual(
        enSheet._rpcCounts.setValue,
        0,
        'scanRepliesAndOptOuts must perform 0 setValue() calls'
      );
      assert.strictEqual(
        enSheet._rpcCounts.setValues,
        2,
        'scanRepliesAndOptOuts must perform at most 2 setValues() calls per modified tab'
      );
      assert.strictEqual(esSheet._rpcCounts.setValue, 0);
      assert.strictEqual(
        esSheet._rpcCounts.setValues,
        0,
        'scanRepliesAndOptOuts must perform 0 write calls on unmodified tabs'
      );
      assert.strictEqual(
        flushCalls.length,
        1,
        'scanRepliesAndOptOuts must flush once after batched writes'
      );
      assert.strictEqual(enSheet._rows[1][0], 'REPLIED');
      assert.strictEqual(enSheet._rows[2][0], 'REPLIED');
      assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED');
      assert.strictEqual(enSheet._rows[4][0], 'READY');
      assert.strictEqual(enSheet._rows[4][9], 'keep-note');
    }

    // B. detectAndMarkBounces: 0 setValue(), 1 setValues() for soft-only tab, 2 setValues() for hard-bounce tab, 0 when no match
    {
      const enSoftSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('SENT', 'Soft1', 'soft1@bounce.example'),
        makeLeadRow('SENT', 'Soft2', 'soft2@bounce.example'),
      ]);
      const esHardSheet = createMockSheet('Outreach - Spanish', [
        HEADERS,
        makeLeadRow('SENT', 'Hard1', 'hard1@bounce.es'),
        makeLeadRow('SENT', 'Hard2', 'hard2@bounce.es'),
      ]);

      const { sandbox, flushCalls } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSoftSheet, 'Outreach - Spanish': esHardSheet },
        gmailThreads: [
          {
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => 'mailer-daemon@googlemail.com',
                getHeader: (h) =>
                  h === 'Final-Recipient'
                    ? 'rfc822; soft1@bounce.example'
                    : h === 'Status'
                      ? '4.2.2'
                      : '',
                getPlainBody: () => '452 4.2.2 Mailbox full',
              },
              {
                isDraft: () => false,
                getFrom: () => 'mailer-daemon@googlemail.com',
                getHeader: (h) =>
                  h === 'Final-Recipient'
                    ? 'rfc822; soft2@bounce.example'
                    : h === 'Status'
                      ? '4.2.2'
                      : '',
                getPlainBody: () => '452 4.2.2 Mailbox full',
              },
              {
                isDraft: () => false,
                getFrom: () => 'mailer-daemon@googlemail.com',
                getHeader: (h) =>
                  h === 'Final-Recipient'
                    ? 'rfc822; hard1@bounce.es'
                    : h === 'Status'
                      ? '5.1.1'
                      : '',
                getPlainBody: () => '550 5.1.1 User unknown',
              },
              {
                isDraft: () => false,
                getFrom: () => 'mailer-daemon@googlemail.com',
                getHeader: (h) =>
                  h === 'Final-Recipient'
                    ? 'rfc822; hard2@bounce.es'
                    : h === 'Status'
                      ? '5.1.1'
                      : '',
                getPlainBody: () => '550 5.1.1 User unknown',
              },
            ],
          },
        ],
      });

      const res = sandbox.detectAndMarkBounces();
      assert.strictEqual(res.softBounced, 2);
      assert.strictEqual(res.bounced, 2);
      assert.strictEqual(enSoftSheet._rpcCounts.setValue, 0);
      assert.strictEqual(
        enSoftSheet._rpcCounts.setValues,
        1,
        'Soft-bounce-only tab must issue exactly 1 setValues() call (col 10 only)'
      );
      assert.strictEqual(enSoftSheet._setValuesCalls[0].startCol, 10);
      assert.strictEqual(esHardSheet._rpcCounts.setValue, 0);
      assert.strictEqual(
        esHardSheet._rpcCounts.setValues,
        2,
        'Hard-bounce tab must issue exactly 2 setValues() calls (col 1 and col 10)'
      );
      assert.strictEqual(flushCalls.length, 1);

      // Re-running with no new matches produces 0 write calls
      const enSoftWritesBefore = enSoftSheet._rpcCounts.setValues;
      const esHardWritesBefore = esHardSheet._rpcCounts.setValues;
      const resRepeat = sandbox.detectAndMarkBounces();
      assert.strictEqual(resRepeat.bounced, 0);
      assert.strictEqual(resRepeat.softBounced, 0);
      assert.strictEqual(enSoftSheet._rpcCounts.setValues, enSoftWritesBefore);
      assert.strictEqual(esHardSheet._rpcCounts.setValues, esHardWritesBefore);
    }

    // C. resetErrorsToReady: 1 getValues(), 0 getValue(), 1 sparse getRangeList().setValue() when ERROR exists, 0 writes when none exist
    {
      const enSheet = createMockSheet('Outreach - English', [
        HEADERS,
        makeLeadRow('ERROR', 'Err1', 'e1@reset.example', 'err1'),
        makeLeadRow('SENT', 'Sent1', 's1@reset.example', 'sent1'),
        makeLeadRow('ERROR', 'Err2', 'e2@reset.example', 'err2'),
      ]);
      const { sandbox } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
      });

      const res1 = sandbox.resetErrorsToReady();
      assert.strictEqual(res1.reset, 2);
      assert.strictEqual(
        enSheet._rpcCounts.getValue,
        0,
        'resetErrorsToReady must not call getValue()'
      );
      assert.strictEqual(
        enSheet._rpcCounts.getValues,
        1,
        'resetErrorsToReady must issue 1 getValues() read'
      );
      assert.strictEqual(
        enSheet._rpcCounts.setValue,
        0,
        'resetErrorsToReady must not call per-row setValue()'
      );
      assert.strictEqual(
        enSheet._rpcCounts.setValues,
        0,
        'resetErrorsToReady must not rewrite full Column A via setValues() when getRangeList is available'
      );
      assert.strictEqual(
        enSheet._rpcCounts.rangeListSetValue,
        1,
        'resetErrorsToReady must issue 1 sparse getRangeList().setValue() write'
      );
      assert.deepStrictEqual(enSheet._rangeListCalls[0].a1Notations, ['A2', 'A4']);
      assert.strictEqual(enSheet._rows[1][0], 'READY');
      assert.strictEqual(enSheet._rows[2][0], 'SENT');
      assert.strictEqual(enSheet._rows[3][0], 'READY');

      // Second call with 0 ERROR rows performs 1 read and 0 writes
      const res2 = sandbox.resetErrorsToReady();
      assert.strictEqual(res2.reset, 0);
      assert.strictEqual(enSheet._rpcCounts.getValues, 2);
      assert.strictEqual(
        enSheet._rpcCounts.rangeListSetValue,
        1,
        'No writes when 0 ERROR rows exist'
      );
    }

    // D. dispatchInitialOutreachRow_ & callers: 0 per-row quota RPCs, 2 setValues() per sent row, non-contiguous fallback, deferred SKIP/ERROR flush
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        ['READY', 'Send1', 'Media', 's1@disp.example', '', '', 'Sub1', 'Body1', '', '', '', '', ''],
        ['READY', 'Send2', 'Media', 's2@disp.example', '', '', 'Sub2', 'Body2', '', '', '', '', ''],
        [
          'READY',
          'Dup1',
          'Media',
          's1@disp.example',
          '',
          '',
          'SubDup',
          'BodyDup',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Blank1',
          'Media',
          'blank@disp.example',
          '',
          '',
          '',
          'BodyOnly',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const { sandbox, flushCalls, getQuotaCalls } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
        remainingQuota: 100,
      });

      const res = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(res.sent, 2);
      assert.strictEqual(res.skipped, 1);
      assert.strictEqual(res.errors, 1);
      assert.strictEqual(res.remainingQuota, 98);
      assert.strictEqual(
        getQuotaCalls(),
        1,
        'batchSendActiveTabOutreach must call MailApp.getRemainingDailyQuota() once in preflight and 0 times per row'
      );
      assert.strictEqual(
        enSheet._rpcCounts.setValue,
        0,
        'dispatchInitialOutreachRow_ must perform 0 setValue() calls'
      );
      // 2 sent rows * 3 setValues (pre-send SENDING col 1 + post-send col 1 + cols 9..13) + 1 skip * 2 + 1 error * 2 = 10 total
      assert.strictEqual(enSheet._rpcCounts.setValues, 10);
      assert.strictEqual(enSheet._setValuesCalls[0].startCol, 1);
      assert.strictEqual(enSheet._setValuesCalls[0].numCols, 1);
      assert.strictEqual(enSheet._setValuesCalls[0].values[0][0], 'SENDING');
      assert.strictEqual(enSheet._setValuesCalls[1].startCol, 1);
      assert.strictEqual(enSheet._setValuesCalls[1].numCols, 1);
      assert.strictEqual(enSheet._setValuesCalls[1].values[0][0], 'SENT');
      assert.strictEqual(enSheet._setValuesCalls[2].startCol, 9);
      assert.strictEqual(
        enSheet._setValuesCalls[2].numCols,
        5,
        'Contiguous columns 9..13 must be written in a single 1x5 setValues() call'
      );
      // Centralized lock-release flushes in withOutreachWriteLock_ guarantee every lock-protected
      // section (init + 2*(SENDING+SENT) + skip + error + final) flushes before releasing ScriptLock
      assert.ok(
        flushCalls.length >= 5,
        `Expected at least 5 flushes across lock releases, got ${flushCalls.length}`
      );
      assert.ok(
        flushCalls.some((f) => f.sentSoFar === 0),
        'Must flush before 1st send'
      );
      assert.ok(
        flushCalls.some((f) => f.sentSoFar === 1),
        'Must flush after 1st send / before 2nd send'
      );
      assert.strictEqual(
        flushCalls[flushCalls.length - 1].sentSoFar,
        2,
        'Final flush must occur after all sends and trailing SKIP/ERROR writes'
      );

      // Non-contiguous custom layout falls back to minimal contiguous runs without touching intervening cols
      const customHeaders = FULL_HEADERS.slice(0, 10).concat([
        'Custom A',
        'Custom B',
        'Custom C',
        'Thread ID',
        'Follow-Up Stage',
        'Custom D',
        'Next Action Date',
      ]);
      const customSheet = createMockSheet('Outreach - English', [
        customHeaders,
        [
          'READY',
          'CustomCo',
          'Media',
          'custom@disp.example',
          '',
          '',
          'SubC',
          'BodyC',
          '',
          '',
          'keepA',
          'keepB',
          'keepC',
          '',
          '',
          'keepD',
          '',
        ],
      ]);
      const customSb = loadOutreachSandbox({
        sheets: { 'Outreach - English': customSheet },
        activeSheetName: 'Outreach - English',
        remainingQuota: 50,
      });
      const customRes = customSb.sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(customRes.sent, 1);
      assert.strictEqual(customSheet._rpcCounts.setValue, 0);
      // Pre-send SENDING [1] + post-send runs [1], [9,10], [14,15], [17] -> 5 minimal contiguous setValues() calls
      assert.strictEqual(customSheet._rpcCounts.setValues, 5);
      assert.deepStrictEqual(
        customSheet._setValuesCalls.map((c) => [c.startCol, c.numCols]),
        [
          [1, 1],
          [1, 1],
          [9, 2],
          [14, 2],
          [17, 1],
        ]
      );
      assert.strictEqual(customSheet._rows[1][10], 'keepA');
      assert.strictEqual(customSheet._rows[1][11], 'keepB');
      assert.strictEqual(customSheet._rows[1][12], 'keepC');
      assert.strictEqual(customSheet._rows[1][15], 'keepD');

      // sendDailyBilingualBatch also uses 1 preflight quota RPC and 0 per-row quota RPCs
      const biEn = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        ['READY', 'BiEn1', 'Media', 'bien1@disp.example', '', '', 'S1', 'B1', '', '', '', '', ''],
      ]);
      const biEs = createMockSheet('Outreach - Spanish', [
        FULL_HEADERS,
        ['READY', 'BiEs1', 'Media', 'bies1@disp.es', '', '', 'S2', 'B2', '', '', '', '', ''],
      ]);
      const biSb = loadOutreachSandbox({
        sheets: { 'Outreach - English': biEn, 'Outreach - Spanish': biEs },
        remainingQuota: 60,
      });
      const biRes = biSb.sandbox.sendDailyBilingualBatch();
      assert.strictEqual(biRes.sent, 2);
      assert.strictEqual(biRes.remainingQuota, 58);
      assert.strictEqual(
        biSb.getQuotaCalls(),
        1,
        'sendDailyBilingualBatch must call MailApp.getRemainingDailyQuota() once in preflight and 0 times per row'
      );
      assert.strictEqual(biEn._rpcCounts.setValue, 0);
      assert.strictEqual(biEn._rpcCounts.setValues, 3);
      assert.strictEqual(biEs._rpcCounts.setValue, 0);
      assert.strictEqual(biEs._rpcCounts.setValues, 3);
    }

    // E. 500-row scale regression test confirming O(1) write RPCs for scans, bounces, resets, and 2 RPCs/email for sends
    {
      const rows500Replies = [HEADERS];
      const replyThreads = [];
      for (let i = 1; i <= 500; i++) {
        const email = `lead${i}@scale.example`;
        rows500Replies.push(makeLeadRow('SENT', `Co ${i}`, email));
        if (i <= 200) {
          replyThreads.push({
            getMessages: () => [
              {
                isDraft: () => false,
                getFrom: () => email,
                getPlainBody: () => (i % 2 === 0 ? 'Please unsubscribe me' : 'Thanks, interested!'),
              },
            ],
          });
        }
      }
      const replySheet500 = createMockSheet('Outreach - English', rows500Replies);
      const replySb500 = loadOutreachSandbox({
        sheets: { 'Outreach - English': replySheet500 },
        gmailThreads: replyThreads,
      });
      const replyRes500 = replySb500.sandbox.scanRepliesAndOptOuts();
      assert.strictEqual(replyRes500.replied, 100);
      assert.strictEqual(replyRes500.unsubscribed, 100);
      assert.strictEqual(replySheet500._rpcCounts.setValue, 0);
      assert.strictEqual(
        replySheet500._rpcCounts.setValues,
        2,
        '500-row reply scan with 200 matches must stay O(1) at 2 setValues() calls'
      );

      const rows500Bounces = [HEADERS];
      const softMessages = [];
      const hardMessages = [];
      for (let i = 1; i <= 500; i++) {
        const email = `b${i}@scale.example`;
        rows500Bounces.push(makeLeadRow('SENT', `BCo ${i}`, email));
        if (i <= 200) {
          softMessages.push({
            isDraft: () => false,
            getFrom: () => 'mailer-daemon@googlemail.com',
            getHeader: (h) =>
              h === 'Final-Recipient' ? `rfc822; ${email}` : h === 'Status' ? '4.2.2' : '',
            getPlainBody: () => '452 4.2.2 Temporary mailbox full',
          });
          hardMessages.push({
            isDraft: () => false,
            getFrom: () => 'mailer-daemon@googlemail.com',
            getHeader: (h) =>
              h === 'Final-Recipient' ? `rfc822; ${email}` : h === 'Status' ? '5.1.1' : '',
            getPlainBody: () => '550 5.1.1 User unknown',
          });
        }
      }
      const softSheet500 = createMockSheet('Outreach - English', rows500Bounces);
      const softSb500 = loadOutreachSandbox({
        sheets: { 'Outreach - English': softSheet500 },
        gmailThreads: [{ getMessages: () => softMessages }],
      });
      const softRes500 = softSb500.sandbox.detectAndMarkBounces();
      assert.strictEqual(softRes500.softBounced, 200);
      assert.strictEqual(softSheet500._rpcCounts.setValue, 0);
      assert.strictEqual(
        softSheet500._rpcCounts.setValues,
        1,
        '500-row soft-bounce-only scan must stay O(1) at 1 setValues() call'
      );

      const hardSheet500 = createMockSheet('Outreach - English', rows500Bounces);
      const hardSb500 = loadOutreachSandbox({
        sheets: { 'Outreach - English': hardSheet500 },
        gmailThreads: [{ getMessages: () => hardMessages }],
      });
      const hardRes500 = hardSb500.sandbox.detectAndMarkBounces();
      assert.strictEqual(hardRes500.bounced, 200);
      assert.strictEqual(hardSheet500._rpcCounts.setValue, 0);
      assert.strictEqual(
        hardSheet500._rpcCounts.setValues,
        2,
        '500-row hard-bounce scan must stay O(1) at 2 setValues() calls'
      );

      const rows500Reset = [HEADERS];
      for (let i = 1; i <= 500; i++) {
        rows500Reset.push(
          makeLeadRow(i % 2 === 0 ? 'ERROR' : 'SENT', `RCo ${i}`, `r${i}@scale.example`)
        );
      }
      const resetSheet500 = createMockSheet('Outreach - English', rows500Reset);
      const resetSb500 = loadOutreachSandbox({
        sheets: { 'Outreach - English': resetSheet500 },
        activeSheetName: 'Outreach - English',
      });
      const resetRes500 = resetSb500.sandbox.resetErrorsToReady();
      assert.strictEqual(resetRes500.reset, 250);
      assert.strictEqual(resetSheet500._rpcCounts.getValue, 0);
      assert.strictEqual(resetSheet500._rpcCounts.getValues, 1);
      assert.strictEqual(resetSheet500._rpcCounts.setValue, 0);
      assert.strictEqual(resetSheet500._rpcCounts.setValues, 0);
      assert.strictEqual(
        resetSheet500._rpcCounts.rangeListSetValue,
        1,
        '500-row resetErrorsToReady must stay O(1) at 1 getValues() + 1 sparse getRangeList().setValue()'
      );

      const rowsSendScale = [FULL_HEADERS];
      for (let i = 1; i <= 25; i++) {
        rowsSendScale.push([
          'READY',
          `SendCo ${i}`,
          'Media',
          `send${i}@scale.example`,
          '',
          '',
          `Sub ${i}`,
          `Body ${i}`,
          '',
          '',
          '',
          '',
          '',
        ]);
      }
      const sendSheetScale = createMockSheet('Outreach - English', rowsSendScale);
      const sendSbScale = loadOutreachSandbox({
        sheets: { 'Outreach - English': sendSheetScale },
        activeSheetName: 'Outreach - English',
        remainingQuota: 200,
      });
      const sendResScale = sendSbScale.sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(sendResScale.sent, 25);
      assert.strictEqual(sendSheetScale._rpcCounts.setValue, 0);
      assert.strictEqual(
        sendSheetScale._rpcCounts.setValues,
        75,
        '25 sent emails must issue exactly 75 setValues() calls (1 pre-send SENDING claim + 2 post-send batched writes per email)'
      );
      assert.strictEqual(sendSbScale.getQuotaCalls(), 1);
    }

    console.log(
      '  ✓ Batched SpreadsheetApp writes & in-memory quota tracking verified (including 500-row O(1) scale regression)'
    );
  }

  // 24. SENDING status rules + persisted run_bounce_burst cooldown across all send entry points
  {
    const FULL_HEADERS = [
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
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
    ];

    let currentMs = Date.parse('2026-12-20T10:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENDING',
        'InFlight Co',
        'Media',
        'inflight@breaker.example',
        '',
        '',
        'Subj 0',
        'Body 0',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Ready Co',
        'Media',
        'ready@breaker.example',
        '',
        '',
        'Subj 1',
        'Body 1',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENT',
        'Due FU Co',
        'Media',
        'duefu@breaker.example',
        '',
        '',
        'Subj 2',
        'Body 2',
        '2026-12-10T10:00:00.000Z',
        '',
        'thr_due_fu',
        1,
        '2026-12-17',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    const { sandbox, sentEmails, uiAlerts, menuItems } = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - English',
      scriptProperties: {
        OUTREACH_FOLLOWUP_ENABLED: 'true',
        OUTREACH_RESUME_TAB: 'Outreach - English',
      },
      uiAvailable: true,
      dateNow: () => currentMs,
    });
    const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

    // 24a: SENDING is in STATUS_OPTIONS & SUPPRESSED_SEND_STATUSES, excluded from EMAIL_DISPATCHED_STATUSES
    const statusOptions = vm.runInContext('STATUS_OPTIONS', sandbox);
    const suppressedStatuses = vm.runInContext('SUPPRESSED_SEND_STATUSES', sandbox);
    const emailDispatched = vm.runInContext('EMAIL_DISPATCHED_STATUSES', sandbox);
    assert.ok(statusOptions.includes('SENDING'), 'STATUS_OPTIONS must include SENDING');
    assert.ok(
      suppressedStatuses.includes('SENDING'),
      'SUPPRESSED_SEND_STATUSES must include SENDING'
    );
    assert.ok(
      !emailDispatched.includes('SENDING'),
      'EMAIL_DISPATCHED_STATUSES must exclude SENDING so pre-send claims do not skew bounce denominators'
    );

    // 24b: Trigger run_bounce_burst -> persists cooldown timestamp (default 24h) to Script Properties
    const burstEval = sandbox.evaluateBounceCircuitBreaker(null, 5);
    assert.strictEqual(burstEval.tripped, true);
    assert.strictEqual(burstEval.reason, 'run_bounce_burst');
    assert.strictEqual(
      burstEval.totalDispatched,
      1,
      'SENDING row must not count in totalDispatched'
    );
    assert.strictEqual(burstEval.persistedCooldownActive, true);
    assert.strictEqual(
      getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'),
      '2026-12-21T10:00:00.000Z',
      'run_bounce_burst must persist a 24h cooldown ISO timestamp in Script Properties'
    );

    // Subsequent evaluation with 0 runHardBounces remains tripped during cooldown
    currentMs += 2 * 60 * 60 * 1000; // +2h
    const stillTripped = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(stillTripped.tripped, true);
    assert.strictEqual(stillTripped.reason, 'run_bounce_burst');
    assert.strictEqual(stillTripped.persistedCooldownActive, true);

    // 24c: All 5 send entry points halt with stoppedReason: 'bounce_circuit_breaker' and send 0 emails
    const batchRes = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(batchRes.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(batchRes.sent, 0);
    assert.ok(
      uiAlerts.some((a) => String(a.prompt).includes('clearBounceCircuitBreakerCooldown')),
      'Manual batch send must display an operator alert explaining cooldown and how to clear it'
    );

    const resumeRes = sandbox.resumeBatchSendOutreach();
    assert.strictEqual(resumeRes.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(resumeRes.sent, 0);

    const dailyRes = sandbox.sendDailyBilingualBatch();
    assert.strictEqual(dailyRes.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(dailyRes.sent, 0);

    const fuRes = sandbox.sendDueFollowUps();
    assert.strictEqual(fuRes.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(fuRes.sent, 0);

    const manualFuRes = sandbox.runManualDueFollowUps();
    assert.strictEqual(manualFuRes.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(manualFuRes.sent, 0);
    assert.strictEqual(sentEmails.length, 0, 'No entry point may dispatch emails during cooldown');

    // 24d: Operator helper clears cooldown and menu exposes it
    sandbox.onOpen();
    assert.ok(
      menuItems.some((m) => m.fnName === 'clearBounceCircuitBreakerCooldown'),
      'onOpen() must expose clearBounceCircuitBreakerCooldown'
    );
    const clearRes = sandbox.clearBounceCircuitBreakerCooldown();
    assert.strictEqual(clearRes.cleared, true);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), null);
    const afterClear = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(afterClear.tripped, false);

    // 24e: Cooldown expiration auto-clears persisted property
    sandbox.evaluateBounceCircuitBreaker(null, 5);
    assert.ok(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'));
    currentMs += 25 * 60 * 60 * 1000; // +25h (past 24h cooldown)
    const afterExpiry = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(afterExpiry.tripped, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), null);

    console.log(
      '  ✓ SENDING status, persisted run_bounce_burst cooldown, all-entry-point preflight enforcement, expiry, and operator clear helper verified'
    );
  }

  // 25. Send-lease separation & concurrent suppression race regressions
  //     (UNSUBSCRIBED / BOUNCED landed during sleep or during Gmail send)
  {
    const FULL_HEADERS = [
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
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
    ];

    // 25a: Suppression landed during pacing sleep (scanRepliesAndOptOuts & detectAndMarkBounces)
    //      blocks subsequent unsent rows (including cross-row duplicates) and never holds ScriptLock
    //      across GmailApp or Utilities.sleep.
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'READY',
          'Row 1 Co',
          'Media',
          'row1@example.com',
          '',
          '',
          'Subj 1',
          'Body 1',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'SENT',
          'Prior OptOut Row',
          'Media',
          'optout@example.com',
          '',
          '',
          'Subj Old',
          'Body Old',
          '2026-12-10T10:00:00.000Z',
          '',
          'thr_opt',
          1,
          '2026-12-17',
        ],
        [
          'READY',
          'Dup OptOut Row',
          'Media',
          'optout@example.com',
          '',
          '',
          'Subj OptOut',
          'Body OptOut',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Bounced Row',
          'Media',
          'bounced@example.com',
          '',
          '',
          'Subj Bounce',
          'Body Bounce',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

      const optOutThread = {
        getMessages: () => [
          {
            isDraft: () => false,
            getFrom: () => 'alex@playmaker.best',
            getTo: () => 'optout@example.com',
            getSubject: () => 'Subj Old',
            getPlainBody: () => 'Hi!',
            getHeader: () => '',
          },
          {
            isDraft: () => false,
            getFrom: () => 'optout@example.com',
            getTo: () => 'alex@playmaker.best',
            getSubject: () => 'Re: Subj Old',
            getPlainBody: () => 'Please unsubscribe me from your list.',
            getHeader: () => '',
          },
        ],
      };
      const bounceThread = {
        getMessages: () => [
          {
            isDraft: () => false,
            getFrom: () => 'mailer-daemon@googlemail.com',
            getTo: () => 'alex@playmaker.best',
            getSubject: () => 'Delivery Status Notification (Failure)',
            getPlainBody: () => '550 5.1.1 User unknown: bounced@example.com',
            getHeader: (name) => (name === 'Final-Recipient' ? 'rfc822; bounced@example.com' : ''),
          },
        ],
      };

      const { sandbox, sentEmails } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        activeSheetName: 'Outreach - English',
      });
      sandbox.GmailApp.search = (query, start) => {
        if (start > 0) return [];
        if (String(query).includes('to:me')) return [optOutThread];
        return [bounceThread];
      };

      // Track ScriptLock state dynamically
      let isLockHeld = false;
      const lockChecks = [];
      sandbox.LockService = {
        getScriptLock: () => ({
          tryLock: () => {
            if (isLockHeld) return false;
            isLockHeld = true;
            return true;
          },
          releaseLock: () => {
            isLockHeld = false;
          },
        }),
      };
      const origCreateDraft = sandbox.GmailApp.createDraft;
      sandbox.GmailApp.createDraft = (recipient, subject, body, opts) => {
        lockChecks.push({ op: 'createDraft', lockHeld: isLockHeld });
        const draft = origCreateDraft(recipient, subject, body, opts);
        return {
          send: () => {
            lockChecks.push({ op: 'draft.send', lockHeld: isLockHeld });
            return draft.send();
          },
          deleteDraft: draft.deleteDraft,
        };
      };
      let sleepWebhookFired = false;
      sandbox.Utilities.sleep = () => {
        lockChecks.push({ op: 'Utilities.sleep', lockHeld: isLockHeld });
        if (!sleepWebhookFired) {
          sleepWebhookFired = true;
          // Simulate concurrent reply scan & bounce detection running during pacing sleep
          const replyRes = sandbox.scanRepliesAndOptOuts();
          assert.strictEqual(replyRes.unsubscribed, 2);
          const bounceRes = sandbox.detectAndMarkBounces();
          assert.strictEqual(bounceRes.bounced, 1);
        }
      };

      const res = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(res.sent, 1, 'Only row1@example.com should be sent');
      assert.strictEqual(
        res.skipped,
        2,
        'Both optout@example.com and bounced@example.com must be skipped'
      );
      assert.deepStrictEqual(
        sentEmails.map((m) => m.recipient),
        ['row1@example.com']
      );
      assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED');
      assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED');
      assert.strictEqual(enSheet._rows[4][0], 'BOUNCED');
      for (const chk of lockChecks) {
        assert.strictEqual(chk.lockHeld, false, `ScriptLock must not be held during ${chk.op}`);
      }
    }

    // 25b: Suppression landed DURING Gmail send (between SENDING and post-send writeback)
    //      must NEVER be downgraded back to SENT, while still recording Sent Timestamp,
    //      Thread ID, and merged notes.
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'READY',
          'Mid-Send Unsub Co',
          'Media',
          'midunsub@example.com',
          '',
          '',
          'Subj Unsub',
          'Body Unsub',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Mid-Send Bounce Co',
          'Media',
          'midbounce@example.com',
          '',
          '',
          'Subj Bounce',
          'Body Bounce',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, sentEmails } = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
      });

      let isLockHeld = false;
      sandbox.LockService = {
        getScriptLock: () => ({
          tryLock: () => {
            if (isLockHeld) return false;
            isLockHeld = true;
            return true;
          },
          releaseLock: () => {
            isLockHeld = false;
          },
        }),
      };

      const origCreateDraft = sandbox.GmailApp.createDraft;
      sandbox.GmailApp.createDraft = (recipient, subject, body, opts) => {
        const draft = origCreateDraft(recipient, subject, body, opts);
        return {
          send: () => {
            assert.strictEqual(
              isLockHeld,
              false,
              'ScriptLock must be released during draft.send()'
            );
            const msg = draft.send();
            // Simulate concurrent webhook marking the row UNSUBSCRIBED or BOUNCED before writeback
            if (recipient === 'midunsub@example.com') {
              enSheet._rows[1][0] = 'UNSUBSCRIBED';
              enSheet._rows[1][9] = 'UNSUBSCRIBED: Stop emailing me';
            } else if (recipient === 'midbounce@example.com') {
              enSheet._rows[2][0] = 'BOUNCED';
              enSheet._rows[2][9] = 'BOUNCED: 550 User unknown';
            }
            return msg;
          },
          deleteDraft: draft.deleteDraft,
        };
      };

      const res = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(res.sent, 2);
      assert.strictEqual(sentEmails.length, 2);

      // Row 2: UNSUBSCRIBED preserved, Sent Timestamp + Thread ID + merged notes recorded
      assert.strictEqual(
        enSheet._rows[1][0],
        'UNSUBSCRIBED',
        'Post-send writeback must NEVER downgrade UNSUBSCRIBED to SENT'
      );
      assert.ok(String(enSheet._rows[1][8]).includes('T'), 'Sent Timestamp must still be recorded');
      assert.ok(String(enSheet._rows[1][10]).trim().length > 0, 'Thread ID must still be recorded');
      assert.ok(
        String(enSheet._rows[1][9]).includes('UNSUBSCRIBED: Stop emailing me') &&
          String(enSheet._rows[1][9]).includes('Successfully dispatched via Gmail'),
        'Post-send writeback must preserve suppression note and append dispatch note'
      );

      // Row 3: BOUNCED preserved, Sent Timestamp + Thread ID + merged notes recorded
      assert.strictEqual(
        enSheet._rows[2][0],
        'BOUNCED',
        'Post-send writeback must NEVER downgrade BOUNCED to SENT'
      );
      assert.ok(String(enSheet._rows[2][8]).includes('T'), 'Sent Timestamp must still be recorded');
      assert.ok(String(enSheet._rows[2][10]).trim().length > 0, 'Thread ID must still be recorded');
      assert.ok(
        String(enSheet._rows[2][9]).includes('BOUNCED: 550 User unknown') &&
          String(enSheet._rows[2][9]).includes('Successfully dispatched via Gmail'),
        'Post-send writeback must preserve bounce note and append dispatch note'
      );
    }

    console.log(
      '  ✓ Send-lease race regressions verified: concurrent UNSUBSCRIBED/BOUNCED skip unsent rows and are never downgraded to SENT on writeback'
    );
  }

  // 26. Bounce window reset watermark (OUTREACH_BOUNCE_WINDOW_FLOOR_ISO), untimestamped-row suppression,
  //     post-reset re-trip, operator alert/menu, and authenticated doPost clear_bounce_circuit_breaker
  {
    let currentMs = Date.parse('2026-12-29T12:00:00.000Z');
    const dec27Iso = '2026-12-27T11:45:00.000Z';
    const enRows = [HEADERS];
    const esRows = [HEADERS];

    // Mirror Dec 27 incident: 25 EN (20 SENT, 5 BOUNCED) + 25 ES (15 SENT, 10 BOUNCED) = 15/50 (30.0%)
    // plus historical untimestamped BOUNCED rows that must NOT re-trip after watermark is set.
    for (let i = 1; i <= 20; i++) {
      enRows.push([
        'SENT',
        `EN Sent ${i}`,
        'Media',
        `en-sent-${i}@example.com`,
        'Web',
        'https://en.example.com',
        'Subj',
        'Body',
        dec27Iso,
        '',
      ]);
    }
    for (let i = 1; i <= 5; i++) {
      enRows.push([
        'BOUNCED',
        `EN Bounced ${i}`,
        'Media',
        `en-bounced-${i}@example.com`,
        'Web',
        'https://en.example.com',
        'Subj',
        'Body',
        dec27Iso,
        '',
      ]);
    }
    for (let i = 1; i <= 15; i++) {
      esRows.push([
        'SENT',
        `ES Sent ${i}`,
        'Media',
        `es-sent-${i}@example.es`,
        'Web',
        'https://es.example.es',
        'Subj',
        'Body',
        dec27Iso,
        '',
      ]);
    }
    for (let i = 1; i <= 10; i++) {
      esRows.push([
        'BOUNCED',
        `ES Bounced ${i}`,
        'Media',
        `es-bounced-${i}@example.es`,
        'Web',
        'https://es.example.es',
        'Subj',
        'Body',
        dec27Iso,
        '',
      ]);
    }
    // Historical untimestamped BOUNCED rows
    for (let i = 1; i <= 12; i++) {
      enRows.push([
        'BOUNCED',
        `Legacy Bounced ${i}`,
        'Media',
        `legacy-bounced-${i}@old.example`,
        'Web',
        'https://old.example',
        'Subj',
        'Body',
        '',
        '',
      ]);
    }
    // Ready prospect for cold send verification
    enRows.push([
      'READY',
      'Cleaned Ready Co',
      'Media',
      'clean-ready@example.com',
      'Web',
      'https://clean-ready.example.com',
      'Hello Clean',
      'Clean body',
      '',
      '',
    ]);

    const enSheet = createMockSheet('Outreach - English', enRows);
    const esSheet = createMockSheet('Outreach - Spanish', esRows);
    const VALID_TOKEN = 'test-outreach-reset-token-123';

    const { sandbox, uiAlerts, menuItems } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - English',
      scriptProperties: {
        OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: '2026-12-30T12:00:00.000Z',
      },
      dateNow: () => currentMs,
      uiAvailable: true,
    });

    const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

    // Before reset: 15/50 (30%) rateTripped AND burst cooldown active
    const beforeReset = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(beforeReset.tripped, true);
    assert.strictEqual(beforeReset.rateTripped, true);
    assert.strictEqual(beforeReset.burstTripped, true);
    assert.strictEqual(beforeReset.bouncedCount, 15);
    assert.strictEqual(beforeReset.totalDispatched, 50);
    assert.strictEqual(beforeReset.bounceRatePct, 30);

    // Operator menu item 13 reflects reset of cooldown and window
    sandbox.onOpen();
    const item13 = menuItems.find((m) => m.fnName === 'clearBounceCircuitBreakerCooldown');
    assert.ok(item13, 'onOpen() must register clearBounceCircuitBreakerCooldown');
    assert.ok(
      item13.label.includes('ventana'),
      'Menu item 13 label must mention resetting the rolling window'
    );

    // 26a: clearBounceCircuitBreakerCooldown clears cooldown, writes OUTREACH_BOUNCE_WINDOW_FLOOR_ISO,
    //      returns previous & updated watermarks, and alerts UI
    const resetRes1 = sandbox.clearBounceCircuitBreakerCooldown();
    assert.strictEqual(resetRes1.cleared, true);
    assert.strictEqual(resetRes1.previousCooldownUntil, '2026-12-30T12:00:00.000Z');
    assert.strictEqual(resetRes1.previousWindowFloorIso, null);
    assert.strictEqual(resetRes1.windowFloorIso, '2026-12-29T12:00:00.000Z');
    assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), null);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_WINDOW_FLOOR_ISO'), '2026-12-29T12:00:00.000Z');
    assert.ok(
      uiAlerts.some(
        (a) =>
          String(a.prompt).includes('2026-12-29T12:00:00.000Z') &&
          String(a.prompt).includes('previous watermark: none')
      ),
      'Confirmation alert must include updated and previous watermark values'
    );

    // Immediately after reset: tripped=false, totalDispatched=0 in rolling_days mode (untimestamped rows ignored)
    const afterReset = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(afterReset.tripped, false);
    assert.strictEqual(afterReset.rateTripped, false);
    assert.strictEqual(afterReset.burstTripped, false);
    assert.strictEqual(afterReset.totalDispatched, 0);
    assert.strictEqual(afterReset.bouncedCount, 0);
    assert.strictEqual(
      afterReset.windowMode,
      'rolling_days',
      'Active watermark must keep rolling_days mode instead of falling back to historical untimestamped rows'
    );
    assert.strictEqual(afterReset.windowFloorIso, '2026-12-29T12:00:00.000Z');
    assert.strictEqual(afterReset.effectiveCutoffIso, '2026-12-29T12:00:00.000Z');

    // 26b: Post-reset batch of 10 sends with 1 bounce (10%) re-trips rateTripped and blocks cold outreach
    currentMs += 60 * 60 * 1000; // +1h
    const postResetIso = new Date(currentMs).toISOString();
    for (let i = 1; i <= 9; i++) {
      enSheet.appendRow([
        'SENT',
        `PostReset Sent ${i}`,
        'Media',
        `post-sent-${i}@example.com`,
        'Web',
        'https://post.example.com',
        'Subj',
        'Body',
        postResetIso,
        '',
      ]);
    }
    enSheet.appendRow([
      'BOUNCED',
      'PostReset Bounced 1',
      'Media',
      'post-bounced-1@example.com',
      'Web',
      'https://post.example.com',
      'Subj',
      'Body',
      postResetIso,
      '',
    ]);

    const postResetEval = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(postResetEval.tripped, true);
    assert.strictEqual(postResetEval.rateTripped, true);
    assert.strictEqual(postResetEval.burstTripped, false);
    assert.strictEqual(postResetEval.reason, 'bounce_rate_exceeded');
    assert.strictEqual(postResetEval.totalDispatched, 10);
    assert.strictEqual(postResetEval.bouncedCount, 1);
    assert.strictEqual(postResetEval.bounceRatePct, 10);

    const blockedCold = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(blockedCold.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(blockedCold.sent, 0);

    // 26c: Authenticated doPost clear_bounce_circuit_breaker resets cooldown and advances watermark;
    //      invalid token returns unauthorized and doGet fails closed
    sandbox.evaluateBounceCircuitBreaker(null, 5); // also set burst cooldown
    assert.ok(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'));

    const unauthPost = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: 'wrong-token',
              action: 'clear_bounce_circuit_breaker',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(unauthPost.status, 'unauthorized');
    assert.ok(
      getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'),
      'Unauthorized doPost must not clear cooldown'
    );

    const getResp = JSON.parse(
      sandbox
        .doGet({
          parameter: { token: VALID_TOKEN, action: 'clear_bounce_circuit_breaker' },
        })
        .getContent()
    );
    assert.strictEqual(getResp.status, 'unauthorized', 'doGet must always fail closed');

    currentMs += 60 * 60 * 1000; // +1h more (14:00:00Z)
    const alertsBeforePost = uiAlerts.length;
    const authPost = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'clear_bounce_circuit_breaker',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(authPost.status, 'ok');
    assert.strictEqual(authPost.action, 'clear_bounce_circuit_breaker');
    assert.strictEqual(authPost.result.cleared, true);
    assert.strictEqual(authPost.result.previousWindowFloorIso, '2026-12-29T12:00:00.000Z');
    assert.strictEqual(authPost.result.windowFloorIso, '2026-12-29T14:00:00.000Z');
    assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), null);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_WINDOW_FLOOR_ISO'), '2026-12-29T14:00:00.000Z');
    assert.strictEqual(
      uiAlerts.length,
      alertsBeforePost,
      'doPost reset action must invoke clearBounceCircuitBreakerCooldown with showAlert: false'
    );

    const afterDoPostEval = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(afterDoPostEval.tripped, false);
    assert.strictEqual(afterDoPostEval.totalDispatched, 0);
    assert.strictEqual(afterDoPostEval.windowMode, 'rolling_days');

    // 26d: Authenticated doPost bounce_circuit_breaker_status is strictly read-only
    //      (zero Script Property writes, even when an expired cooldown property is present)
    const unauthStatus = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: 'wrong-token',
              action: 'bounce_circuit_breaker_status',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(unauthStatus.status, 'unauthorized');

    const getStatusResp = JSON.parse(
      sandbox
        .doGet({
          parameter: { token: VALID_TOKEN, action: 'bounce_circuit_breaker_status' },
        })
        .getContent()
    );
    assert.strictEqual(getStatusResp.status, 'unauthorized');

    // Seed an expired cooldown timestamp and spy on Script Properties writes
    const props = sandbox.PropertiesService.getScriptProperties();
    const expiredCooldownIso = '2026-12-28T00:00:00.000Z';
    props.setProperty('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL', expiredCooldownIso);
    const propWrites = [];
    const origSetProp = props.setProperty;
    const origDeleteProp = props.deleteProperty;
    props.setProperty = (k, v) => {
      propWrites.push({ op: 'set', key: k, value: v });
      return origSetProp(k, v);
    };
    props.deleteProperty = (k) => {
      propWrites.push({ op: 'delete', key: k });
      return origDeleteProp(k);
    };

    try {
      const statusPost = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                token: VALID_TOKEN,
                action: 'bounce_circuit_breaker_status',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(statusPost.status, 'ok');
      assert.strictEqual(statusPost.action, 'bounce_circuit_breaker_status');
      assert.ok(statusPost.circuitBreaker && typeof statusPost.circuitBreaker === 'object');
      assert.deepStrictEqual(statusPost.result, statusPost.circuitBreaker);
      assert.strictEqual(statusPost.circuitBreaker.tripped, false);
      assert.strictEqual(statusPost.circuitBreaker.reason, 'ok');
      assert.strictEqual(statusPost.circuitBreaker.bounceRatePct, 0);
      assert.strictEqual(statusPost.circuitBreaker.bouncedCount, 0);
      assert.strictEqual(statusPost.circuitBreaker.totalDispatched, 0);
      assert.strictEqual(statusPost.circuitBreaker.windowFloorIso, '2026-12-29T14:00:00.000Z');
      assert.strictEqual(statusPost.circuitBreaker.cooldownUntil, null);
      assert.strictEqual(
        propWrites.length,
        0,
        'bounce_circuit_breaker_status must perform zero Script Property writes'
      );
      assert.strictEqual(
        getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'),
        expiredCooldownIso,
        'Read-only status check must not delete expired cooldown property'
      );
    } finally {
      props.setProperty = origSetProp;
      props.deleteProperty = origDeleteProp;
    }

    console.log(
      '  ✓ Bounce window reset watermark, untimestamped-row suppression, post-reset re-trip, and doPost bounce_circuit_breaker_status / clear_bounce_circuit_breaker verified'
    );
  }

  // 27. Protocol-first bounce gating: accepts regional/PT DSNs, updates evaluateBounceCircuitBreaker,
  //     rejects non-failure postmaster/mailer-daemon messages, and enforces ALL_OUTREACH_TABS registry parity
  {
    const nowIso = '2026-12-30T10:00:00.000Z';
    const makeSentWithTs = (company, email) => [
      'SENT',
      company,
      'Media',
      email,
      'Web Form',
      'https://example.com/contact',
      'Subj',
      'Body',
      nowIso,
      '',
    ];

    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      makeSentWithTs('PT Falha', 'pt-falha@uol.example'),
      makeSentWithTs('PT Nao Possivel', 'pt-naopossivel@terra.example'),
      makeSentWithTs('PT Mensagem Nao Entregue', 'pt-msg@globo.example'),
      makeSentWithTs('PT Erro Entrega', 'pt-erro@ig.example'),
      makeSentWithTs('Regional MTA RFC3464', 'regional-mta@bol.example'),
      makeSentWithTs('DMARC Innocent', 'dmarc-innocent@partner.example'),
      makeSentWithTs('Delivered Innocent', 'delivered-innocent@partner.example'),
      makeSentWithTs('Postmaster Digest Innocent', 'digest-innocent@partner.example'),
    ]);

    const { sandbox } = loadOutreachSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': ptSheet,
      },
      dateNow: () => Date.parse('2026-12-30T12:00:00.000Z'),
      gmailThreads: [
        {
          getMessages: () => [
            // 1. PT "Falha na entrega" without RFC 3464 headers + PT remote server prefix
            {
              isDraft: () => false,
              getFrom: () => 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
              getSubject: () => 'Falha na entrega',
              getHeader: () => '',
              getPlainBody: () =>
                'Endereço não encontrado: pt-falha@uol.example\n' +
                'A resposta do servidor remoto foi:\n' +
                '550 5.1.1 Conta inexistente no servidor UOL',
            },
            // 2. PT "Não foi possível entregar"
            {
              isDraft: () => false,
              getFrom: () => 'postmaster@terra.example',
              getSubject: () => 'Não foi possível entregar: Desafio diário',
              getHeader: () => '',
              getPlainBody: () =>
                'pt-naopossivel@terra.example\nA resposta foi: 550 5.1.1 Destinatario desconhecido',
            },
            // 3. PT "Mensagem não entregue"
            {
              isDraft: () => false,
              getFrom: () => 'mailer-daemon@globo.example',
              getSubject: () => 'Mensagem não entregue',
              getHeader: () => '',
              getPlainBody: () => 'Falha ao entregar para pt-msg@globo.example (550 5.1.1)',
            },
            // 4. PT "Erro na entrega"
            {
              isDraft: () => false,
              getFrom: () => 'postmaster@ig.example',
              getSubject: () => 'Erro na entrega',
              getHeader: () => '',
              getPlainBody: () => 'Erro ao enviar para pt-erro@ig.example (550 User unknown)',
            },
            // 5. Regional MTA with non-allowlisted subject carrying RFC 3464 Status: 5.1.1 header
            {
              isDraft: () => false,
              getFrom: () => 'mailer-daemon@bol.example',
              getSubject: () => 'Aviso do servidor de correio #9821',
              getHeader: (h) => {
                if (h === 'Final-Recipient') return 'rfc822; regional-mta@bol.example';
                if (h === 'Status') return '5.1.1';
                return '';
              },
              getPlainBody: () => 'Aviso automatico do MTA regional.',
            },
            // 6. Non-failure DMARC aggregate report from postmaster -> MUST BE REJECTED
            {
              isDraft: () => false,
              getFrom: () => 'postmaster@partner.example',
              getSubject: () => 'Report Domain: playmaker.best Submitter: partner.example',
              getHeader: () => '',
              getPlainBody: () =>
                'DMARC aggregate report attached. Contact dmarc-innocent@partner.example for questions.',
            },
            // 7. RFC 3464 delivery confirmation (Status: 2.1.5 / Action: delivered) -> MUST BE REJECTED
            {
              isDraft: () => false,
              getFrom: () => 'postmaster@partner.example',
              getSubject: () => 'Relayed: Partnership idea',
              getHeader: (h) => {
                if (h === 'Final-Recipient') return 'rfc822; delivered-innocent@partner.example';
                if (h === 'Status') return '2.1.5';
                if (h === 'Action') return 'delivered';
                return '';
              },
              getPlainBody: () =>
                'Your message to delivered-innocent@partner.example was delivered.',
            },
            // 8. Non-failure postmaster weekly digest -> MUST BE REJECTED
            {
              isDraft: () => false,
              getFrom: () => 'mailer-daemon@partner.example',
              getSubject: () => 'Postmaster Tools weekly summary',
              getHeader: () => '',
              getPlainBody: () =>
                'Weekly domain reputation summary for digest-innocent@partner.example.',
            },
          ],
        },
      ],
    });

    const bounceRes = sandbox.detectAndMarkBounces();
    assert.strictEqual(
      bounceRes.bounced,
      5,
      'All 5 PT & regional RFC 3464 hard bounces must be marked BOUNCED and 3 non-failure notices ignored'
    );
    assert.strictEqual(ptSheet._rows[1][0], 'BOUNCED');
    assert.ok(
      ptSheet._rows[1][9].includes('550 5.1.1 Conta inexistente no servidor UOL'),
      `Expected PT failure reason in notes, got: ${ptSheet._rows[1][9]}`
    );
    assert.strictEqual(ptSheet._rows[2][0], 'BOUNCED');
    assert.ok(
      ptSheet._rows[2][9].includes('550 5.1.1 Destinatario desconhecido'),
      `Expected short PT failure reason in notes, got: ${ptSheet._rows[2][9]}`
    );
    assert.strictEqual(ptSheet._rows[3][0], 'BOUNCED');
    assert.strictEqual(ptSheet._rows[4][0], 'BOUNCED');
    assert.strictEqual(ptSheet._rows[5][0], 'BOUNCED');
    assert.strictEqual(
      ptSheet._rows[6][0],
      'SENT',
      'DMARC report from postmaster must never mark row BOUNCED'
    );
    assert.strictEqual(
      ptSheet._rows[7][0],
      'SENT',
      'RFC 3464 delivery confirmation (Status 2.1.5) must never mark row BOUNCED'
    );
    assert.strictEqual(
      ptSheet._rows[8][0],
      'SENT',
      'Generic postmaster summary must never mark row BOUNCED'
    );

    // Verify evaluateBounceCircuitBreaker counts the 5 PT & regional hard bounces
    const breaker = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(breaker.bouncedCount, 5);
    assert.strictEqual(breaker.totalDispatched, 8);

    // Verify ALL_OUTREACH_TABS registry parity & footer self-stripping safety
    const allTabs = vm.runInContext('ALL_OUTREACH_TABS', sandbox);
    const monitoringRegistry = vm.runInContext('OUTREACH_LOCALE_MONITORING_REGISTRY', sandbox);
    for (const tabName of allTabs) {
      const lang = sandbox.getOutreachLanguageForTab_(tabName);
      const entry = monitoringRegistry[lang];
      assert.ok(entry, `Missing registry entry for ${tabName}`);
      const footer = sandbox.buildOutreachComplianceFooter(lang, '123 Football Way, London');
      const stripped = sandbox.stripQuotedReplyLines('Happy to chat next week!\n\n' + footer);
      assert.strictEqual(
        sandbox.isOptOutReply(stripped),
        false,
        `Stripping ${tabName} footer must never trigger isOptOutReply`
      );
    }

    console.log(
      '  ✓ Protocol-first bounce gating captures PT & regional RFC 3464 DSNs, rejects DMARC/delivery confirmations, updates circuit breaker, and verifies registry parity'
    );
  }

  // 28. Per-language bounce breaker isolation, global burst-stop precedence, canary cap (default 2, max 3),
  //     canary bounce re-lockout, and per-tab watermark reset via clearBounceCircuitBreakerCooldown / doPost
  {
    let currentMs = Date.parse('2027-01-01T10:00:00.000Z');
    const recentIso = '2026-12-27T11:44:26.695Z';
    const mkRow = (status, idx, prefix, ts = recentIso) => [
      status,
      `${prefix} ${idx}`,
      'Media',
      `${prefix.toLowerCase()}-${idx}@example.com`,
      'Web',
      `https://${prefix.toLowerCase()}${idx}.example.com`,
      `Subject ${prefix} ${idx}`,
      `Body ${prefix} ${idx}`,
      ts,
      '',
    ];

    // 28a: 5 EN bounces / 25 dispatched (20%), 10 ES bounces / 25 dispatched (40%), 0 PT bounces + 4 PT READY
    //      With canary disabled (0), EN & ES are PAUSED while PT is ACTIVE and dispatches READY leads!
    const buildIsolationSheets = () => {
      const enRows = [HEADERS];
      for (let i = 1; i <= 20; i++) enRows.push(mkRow('SENT', i, 'EnSent'));
      for (let i = 1; i <= 5; i++) enRows.push(mkRow('BOUNCED', i, 'EnBounce'));
      for (let i = 1; i <= 4; i++) enRows.push(mkRow('READY', i, 'EnReady', ''));

      const esRows = [HEADERS];
      for (let i = 1; i <= 15; i++) esRows.push(mkRow('SENT', i, 'EsSent'));
      for (let i = 1; i <= 10; i++) esRows.push(mkRow('BOUNCED', i, 'EsBounce'));
      for (let i = 1; i <= 4; i++) esRows.push(mkRow('READY', i, 'EsReady', ''));

      const ptRows = [HEADERS];
      // 2 bounces out of 5 dispatched on PT (< DEFAULT_BOUNCE_MIN_SAMPLE=10) must NOT rate-trip PT
      for (let i = 1; i <= 3; i++) ptRows.push(mkRow('SENT', i, 'PtSent'));
      for (let i = 1; i <= 2; i++) ptRows.push(mkRow('BOUNCED', i, 'PtBounce'));
      for (let i = 1; i <= 4; i++) ptRows.push(mkRow('READY', i, 'PtReady', ''));

      return {
        enSheet: createMockSheet('Outreach - English', enRows),
        esSheet: createMockSheet('Outreach - Spanish', esRows),
        ptSheet: createMockSheet('Outreach - Portuguese', ptRows),
      };
    };

    {
      const { enSheet, esSheet, ptSheet } = buildIsolationSheets();
      const { sandbox, sheets, sentEmails } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': esSheet,
          'Outreach - Portuguese': ptSheet,
        },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '20',
          OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
        },
        dateNow: () => currentMs,
      });

      const cb = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });
      assert.strictEqual(cb.tripped, true);
      assert.strictEqual(cb.rateTripped, true);
      assert.strictEqual(cb.burstTripped, false);
      assert.strictEqual(cb.byLang.en.rateTripped, true);
      assert.strictEqual(cb.byLang.en.state, 'PAUSED');
      assert.strictEqual(cb.byLang.es.rateTripped, true);
      assert.strictEqual(cb.byLang.es.state, 'PAUSED');
      assert.strictEqual(
        cb.byLang.pt.tripped,
        false,
        'PT with < minSample (5 < 10) must not rate-trip'
      );
      assert.strictEqual(cb.byLang.pt.state, 'ACTIVE');

      const pipeRes = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(pipeRes.sentEn, 0, 'PAUSED EN tab must send 0');
      assert.strictEqual(pipeRes.sentEs, 0, 'PAUSED ES tab must send 0');
      assert.strictEqual(pipeRes.sentPt, 4, 'Clean PT tab must continue dispatching READY leads');
      assert.strictEqual(pipeRes.sent, 4);
      assert.ok(
        sheets['Outreach Status'],
        'runDailyOutreachPipeline must write Outreach Status tab'
      );

      // Per-tab reset for 'en' clears EN watermark without resetting ES
      const clearEn = sandbox.clearBounceCircuitBreakerCooldown({ lang: 'en', showAlert: false });
      assert.strictEqual(clearEn.cleared, true);
      assert.strictEqual(clearEn.scope, 'en');
      const afterClearEn = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });
      assert.strictEqual(afterClearEn.byLang.en.tripped, false);
      assert.strictEqual(afterClearEn.byLang.en.state, 'ACTIVE');
      assert.strictEqual(
        afterClearEn.byLang.es.tripped,
        true,
        'ES must remain tripped after EN-only reset'
      );
      assert.strictEqual(afterClearEn.byLang.es.state, 'PAUSED');
      assert.ok(
        sentEmails.some((e) => String(e.subject || '').includes('Bounce Circuit Breaker')),
        'First tripped pipeline run must send one-time owner alert email'
      );
    }

    // 28b: Default canary mode (default 2/tab/day), hard cap 3/tab/day, global burst-stop precedence,
    //      and immediate re-lockout when a canary email bounces
    {
      const { enSheet, esSheet, ptSheet } = buildIsolationSheets();
      const { sandbox } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': esSheet,
          'Outreach - Portuguese': ptSheet,
        },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '20',
          // Default OUTREACH_BOUNCE_CANARY_MAX_SENDS is unset -> defaults to 2
        },
        dateNow: () => currentMs,
      });

      const cbCanary = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });
      assert.strictEqual(cbCanary.canaryMaxSends, 2, 'Default canary cap must be 2');
      assert.strictEqual(cbCanary.byLang.en.state, 'CANARY');
      assert.strictEqual(cbCanary.byLang.en.canaryCap, 2);
      assert.strictEqual(cbCanary.byLang.es.state, 'CANARY');
      assert.strictEqual(cbCanary.byLang.es.canaryCap, 2);
      assert.strictEqual(cbCanary.byLang.pt.state, 'ACTIVE');

      // Run 1: sends at most 2 EN canary, 2 ES canary, and all 4 PT active leads
      const run1 = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(run1.sentEn, 2, 'EN canary tab must cap sends at default 2');
      assert.strictEqual(run1.sentEs, 2, 'ES canary tab must cap sends at default 2');
      assert.strictEqual(run1.sentPt, 4, 'PT active tab sends all 4 READY leads');
      assert.strictEqual(run1.canarySentEn, 2);
      assert.strictEqual(run1.canarySentEs, 2);
      assert.strictEqual(run1.canarySentPt, 0);

      // Same-day Run 2: EN and ES already hit daily canary cap (2/2), so 0 more canary sends
      const run2 = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(run2.sentEn, 0, 'EN must not exceed daily canary cap on same day');
      assert.strictEqual(run2.sentEs, 0, 'ES must not exceed daily canary cap on same day');

      // Simulate one of EN's canary-sent rows bouncing on the next day -> immediate PAUSED re-lockout!
      currentMs += 25 * 60 * 60 * 1000;
      const enCanarySentRow = enSheet._rows.find(
        (r, idx) => idx > 0 && r[3] === 'enready-1@example.com'
      );
      assert.ok(enCanarySentRow, 'Canary-sent EN row must exist');
      assert.strictEqual(enCanarySentRow[0], 'SENT');
      enCanarySentRow[0] = 'BOUNCED';

      const cbAfterCanaryBounce = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(cbAfterCanaryBounce.byLang.en.canaryBounceDetected, true);
      assert.strictEqual(cbAfterCanaryBounce.byLang.en.canaryLockoutActive, true);
      assert.strictEqual(cbAfterCanaryBounce.byLang.en.state, 'PAUSED');
      assert.strictEqual(cbAfterCanaryBounce.byLang.en.canaryCap, 0);
      assert.strictEqual(
        cbAfterCanaryBounce.byLang.es.state,
        'CANARY',
        'ES without canary bounce remains eligible for canary recovery'
      );

      // Next day pipeline run: EN sends 0 (re-locked PAUSED), ES sends 2 (fresh day canary cap)
      const run3 = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(run3.sentEn, 0, 'Canary-bounced EN tab must remain PAUSED and send 0');
      assert.strictEqual(run3.sentEs, 2, 'Clean ES canary tab continues bounded recovery');

      // Hard max 3 enforcement even if OUTREACH_BOUNCE_CANARY_MAX_SENDS is set to 10
      sandbox.PropertiesService.getScriptProperties().setProperty(
        'OUTREACH_BOUNCE_CANARY_MAX_SENDS',
        '10'
      );
      const cbHardCap = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });
      assert.strictEqual(
        cbHardCap.canaryMaxSends,
        3,
        'Canary cap must be strictly clamped to hard max 3'
      );

      // Global burst-stop precedence: 5 run bounces set 24h cooldown and block ALL tabs (including PT & canary)
      const burstEval = sandbox.evaluateBounceCircuitBreaker(null, 5);
      assert.strictEqual(burstEval.burstTripped, true);
      assert.strictEqual(burstEval.overallState, 'PAUSED');
      assert.strictEqual(burstEval.byLang.en.state, 'PAUSED');
      assert.strictEqual(burstEval.byLang.es.state, 'PAUSED');
      assert.strictEqual(burstEval.byLang.pt.state, 'PAUSED');
      assert.strictEqual(burstEval.byLang.es.canaryEligible, false);
      assert.strictEqual(burstEval.byLang.pt.canaryCap, 0);
    }

    console.log(
      '  ✓ Per-tab bounce isolation, global burst-stop precedence, canary caps (default 2, max 3), and canary bounce re-lockout verified'
    );
  }

  // 29. Outreach Status tab formatting, Fallback Queue 10-column schema preservation,
  //     owner alert email deduplication & quota reserve, weekly digest breaker status,
  //     lease-guarded doPost clear_bounce_circuit_breaker, and getOutreachHealthSnapshot_
  {
    const VALID_TOKEN = 'test-ops-token-29';
    let currentMs = Date.parse('2027-01-01T12:00:00.000Z');
    const recentIso = '2026-12-27T11:44:26.695Z';
    const enRows = [HEADERS];
    for (let i = 1; i <= 8; i++) {
      enRows.push([
        'SENT',
        `Sent ${i}`,
        'Media',
        `sent-${i}@example.com`,
        'Web',
        'https://sent.example',
        'Subj',
        'Body',
        recentIso,
        '',
      ]);
    }
    for (let i = 1; i <= 2; i++) {
      enRows.push([
        'BOUNCED',
        `Bounced ${i}`,
        'Media',
        `bounced-${i}@example.com`,
        'X/Twitter',
        'https://x.com/bounced',
        'Subj',
        'Body',
        recentIso,
        'BOUNCED: 550',
      ]);
    }
    enRows.push([
      'READY',
      'Ready EN',
      'Media',
      'ready-en@example.com',
      'Web',
      'https://ready.example',
      'Subj',
      'Body',
      '',
      '',
    ]);

    const enSheet = createMockSheet('Outreach - English', enRows);
    const esSheet = createMockSheet('Outreach - Spanish', [HEADERS]);
    const ptSheet = createMockSheet('Outreach - Portuguese', [HEADERS]);

    const { sandbox, sheets, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
      },
      scriptProperties: {
        OUTREACH_AUTO_SEND_ENABLED: 'true',
        OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
        OUTREACH_QUOTA_RESERVE: '15',
      },
      remainingQuota: 100,
      dateNow: () => currentMs,
    });

    // Run 1 (tripped): updates Outreach Status tab, preserves 10-col Fallback Queue, sends 1 owner alert
    const r1 = sandbox.runDailyOutreachPipeline();
    assert.strictEqual(r1.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(r1.breakerAlert.sent, true);
    assert.strictEqual(
      sentEmails.length,
      1,
      'Must send exactly 1 owner alert email on initial trip'
    );
    assert.ok(sentEmails[0].subject.includes('Bounce Circuit Breaker'));
    assert.ok(sentEmails[0].body.includes('outreach_ops.yml'));
    assert.ok(!sentEmails[0].body.includes(VALID_TOKEN), 'Alert email must never leak API token');

    const statusSheet = sheets['Outreach Status'];
    assert.ok(statusSheet, 'Outreach Status tab must be created');
    const flatStatus = statusSheet._rows.map((r) => r.join(' | ')).join('\n');
    assert.ok(flatStatus.includes('PAUSED'), 'Outreach Status must display PAUSED state');
    assert.ok(flatStatus.includes('20% (2/10)'), 'Outreach Status must display exact bounce ratio');
    assert.ok(
      flatStatus.includes('outreach_ops.yml'),
      'Outreach Status must display reset instructions'
    );
    assert.ok(
      flatStatus.includes('Auto-Send Enabled'),
      'Outreach Status must display Auto-Send Enabled row'
    );
    assert.ok(
      flatStatus.includes('Follow-Up Enabled'),
      'Outreach Status must display Follow-Up Enabled row'
    );
    assert.ok(
      flatStatus.includes('Daily Pipeline Trigger Installed'),
      'Outreach Status must display Daily Pipeline Trigger Installed row'
    );
    assert.ok(
      flatStatus.includes('Daily Monitor Trigger Installed'),
      'Outreach Status must display Daily Monitor Trigger Installed row'
    );
    assert.ok(
      !flatStatus.includes(VALID_TOKEN),
      'Outreach Status must never leak OUTREACH_API_TOKEN'
    );

    const fallbackSheet = sheets['Fallback Queue'];
    assert.ok(fallbackSheet, 'Fallback Queue tab must still be refreshed');
    assert.strictEqual(
      fallbackSheet._rows[0].length,
      10,
      'Fallback Queue must preserve its 10-column schema'
    );

    // Run 2 (still tripped): skips duplicate owner alert email!
    const r2 = sandbox.runDailyOutreachPipeline();
    assert.strictEqual(r2.breakerAlert.sent, false);
    assert.strictEqual(r2.breakerAlert.reason, 'already_alerted');
    assert.strictEqual(
      sentEmails.length,
      1,
      'Repeated tripped runs must not send duplicate alert emails'
    );

    // Weekly fallback digest includes bounce circuit breaker status & reset instructions
    const digestRes = sandbox.sendWeeklyFallbackDigest();
    assert.strictEqual(digestRes.sent, true);
    const digestEmail = sentEmails[sentEmails.length - 1];
    assert.ok(digestEmail.body.includes('BOUNCE CIRCUIT BREAKER STATUS'));
    assert.ok(digestEmail.body.includes('Outreach - English [EN]: PAUSED'));
    assert.ok(digestEmail.body.includes('outreach_ops.yml'));

    // getOutreachHealthSnapshot_ exposes per-tab state & canary counts
    const health = sandbox.getOutreachHealthSnapshot_();
    assert.strictEqual(health.circuitBreaker.byLang.en.state, 'PAUSED');
    assert.strictEqual(health.circuitBreaker.byLang.pt.state, 'ACTIVE');
    assert.strictEqual(typeof health.circuitBreaker.byLang.en.canarySentCount, 'number');

    // doPost clear_bounce_circuit_breaker refuses reset while OUTREACH_SEND_LEASE is active
    const props = sandbox.PropertiesService.getScriptProperties();
    props.setProperty(
      'OUTREACH_SEND_LEASE',
      JSON.stringify({
        ownerId: 'active-owner',
        runner: 'sendDailyBilingualBatch',
        acquiredAtMs: currentMs,
        expiresAtMs: currentMs + 60000,
      })
    );
    const statusWhileLocked = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'bounce_circuit_breaker_status',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(statusWhileLocked.status, 'ok');
    assert.strictEqual(statusWhileLocked.sendLeaseActive, true);

    const lockedReset = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'clear_bounce_circuit_breaker',
              lang: 'en',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(lockedReset.status, 'error');
    assert.strictEqual(lockedReset.code, 'locked');

    // Release lease -> doPost reset succeeds, updates Outreach Status to ACTIVE, and clears alert dedup
    props.deleteProperty('OUTREACH_SEND_LEASE');
    const okReset = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'clear_bounce_circuit_breaker',
              lang: 'en',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(okReset.status, 'ok');
    assert.strictEqual(okReset.result.cleared, true);
    assert.strictEqual(okReset.result.scope, 'en');
    assert.strictEqual(
      props.getProperty('OUTREACH_BOUNCE_BREAKER_ALERT_SENT_AT'),
      null,
      'Clearing the tripped breaker must clear alert dedup property'
    );
    const updatedStatusText = sheets['Outreach Status']._rows.map((r) => r.join(' | ')).join('\n');
    assert.ok(
      updatedStatusText.includes('Overall Breaker State | ACTIVE'),
      'Outreach Status must update to ACTIVE after clearBounceCircuitBreakerCooldown'
    );

    console.log(
      '  ✓ Outreach Status tab, 10-col Fallback Queue preservation, alert deduplication, weekly digest status, lease-safe doPost reset, and health snapshot verified'
    );
  }

  // 30. Canary lockout expiry clears canary metadata, readOnly avoids mutation/synthetic relock,
  //     14-day rolling cutoff prevents stale bounces from re-locking, and re-entry re-locks on new bounce
  {
    let currentMs = Date.parse('2026-12-20T12:00:00.000Z');
    const recentIso = new Date(currentMs - 2 * 24 * 60 * 60 * 1000).toISOString();

    const enRows = [HEADERS];
    for (let i = 1; i <= 8; i++) {
      enRows.push([
        'SENT',
        `EN Sent ${i}`,
        'Media',
        `en-sent-${i}@example.com`,
        'Web',
        'https://en.example.com',
        'Subj',
        'Body',
        recentIso,
        '',
      ]);
    }
    for (let i = 1; i <= 2; i++) {
      enRows.push([
        'BOUNCED',
        `EN Bounced ${i}`,
        'Media',
        `en-bounced-${i}@example.com`,
        'Web',
        'https://en.example.com',
        'Subj',
        'Body',
        recentIso,
        '',
      ]);
    }
    for (let i = 1; i <= 4; i++) {
      enRows.push([
        'READY',
        `EN Ready ${i}`,
        'Media',
        `en-canary-ready-${i}@example.com`,
        'Web',
        'https://en.example.com',
        'Subj',
        'Body',
        '',
        '',
      ]);
    }

    const enSheet = createMockSheet('Outreach - English', enRows);
    const esSheet = createMockSheet('Outreach - Spanish', [HEADERS]);
    const ptSheet = createMockSheet('Outreach - Portuguese', [HEADERS]);

    const { sandbox } = loadOutreachSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
      },
      scriptProperties: {
        OUTREACH_AUTO_SEND_ENABLED: 'true',
        OUTREACH_DAILY_SEND_CAP: '20',
      },
      dateNow: () => currentMs,
    });
    const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

    // Day 1: EN is in CANARY; send 2 canary emails
    const run1 = sandbox.runDailyOutreachPipeline();
    assert.strictEqual(run1.sentEn, 2);
    assert.ok(getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'), 'Canary send metadata must be persisted');

    // Day 2: first canary bounces -> 24h lockout persisted
    currentMs += 25 * 60 * 60 * 1000;
    const firstCanaryRow = enSheet._rows.find(
      (r, idx) => idx > 0 && r[3] === 'en-canary-ready-1@example.com'
    );
    assert.ok(firstCanaryRow);
    firstCanaryRow[0] = 'BOUNCED';

    const lockedEval = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(lockedEval.byLang.en.state, 'PAUSED');
    assert.strictEqual(lockedEval.byLang.en.canaryLockoutActive, true);
    const persistedLockoutBeforeExpiry = getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN');
    const persistedMetaBeforeExpiry = getProp('OUTREACH_BOUNCE_CANARY_SENT_EN');
    assert.ok(persistedLockoutBeforeExpiry);
    assert.ok(persistedMetaBeforeExpiry);

    // Day 3 (+25h): lockout has expired, bounced canary row is still inside the 14-day rolling window.
    // readOnly check must NOT mutate Script Properties and must NOT report a synthetic lockout.
    currentMs += 25 * 60 * 60 * 1000;
    const readOnlyPostExpiry = sandbox.evaluateBounceCircuitBreaker(null, 0, null, {
      readOnly: true,
    });
    assert.strictEqual(readOnlyPostExpiry.byLang.en.state, 'CANARY');
    assert.strictEqual(readOnlyPostExpiry.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(readOnlyPostExpiry.byLang.en.canaryLockoutUntil, null);
    assert.strictEqual(readOnlyPostExpiry.byLang.en.canaryBounceDetected, false);
    assert.strictEqual(readOnlyPostExpiry.byLang.en.canaryCap, 2);
    assert.strictEqual(
      getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'),
      persistedLockoutBeforeExpiry,
      'readOnly post-expiry check must not delete lockout property'
    );
    assert.strictEqual(
      getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'),
      persistedMetaBeforeExpiry,
      'readOnly post-expiry check must not delete canary metadata property'
    );

    // Write pass deletes BOTH lockout & canary metadata and exits cleanly to CANARY (no relock loop)
    const writePostExpiry = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(writePostExpiry.byLang.en.state, 'CANARY');
    assert.strictEqual(writePostExpiry.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(writePostExpiry.byLang.en.canaryLockoutUntil, null);
    assert.strictEqual(writePostExpiry.byLang.en.canaryBounceDetected, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'), null);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'), null);

    // Re-entering CANARY and sending fresh canary emails does NOT re-lock from the old bounce,
    // but a bounce on one of the NEW canary emails triggers a fresh 24-hour lockout
    const runAfterExpiry = sandbox.runDailyOutreachPipeline();
    assert.strictEqual(runAfterExpiry.sentEn, 2, 'EN must send fresh canary batch after expiry');
    assert.ok(getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'));
    const cleanAfterNewCanary = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(cleanAfterNewCanary.byLang.en.state, 'CANARY');
    assert.strictEqual(cleanAfterNewCanary.byLang.en.canaryLockoutActive, false);

    const thirdCanaryRow = enSheet._rows.find(
      (r, idx) => idx > 0 && r[3] === 'en-canary-ready-3@example.com'
    );
    assert.ok(thirdCanaryRow);
    thirdCanaryRow[0] = 'BOUNCED';
    const relockedOnNewBounce = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(relockedOnNewBounce.byLang.en.state, 'PAUSED');
    assert.strictEqual(relockedOnNewBounce.byLang.en.canaryBounceDetected, true);
    assert.strictEqual(relockedOnNewBounce.byLang.en.canaryLockoutActive, true);
    assert.ok(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'));

    // Advance 15 days so both the lockout expires AND all bounced rows age out of the 14-day window
    currentMs += 15 * 24 * 60 * 60 * 1000;
    const activeAfterWindow = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(activeAfterWindow.byLang.en.state, 'ACTIVE');
    assert.strictEqual(activeAfterWindow.byLang.en.tripped, false);
    assert.strictEqual(activeAfterWindow.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'), null);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'), null);

    // 14-day rolling cutoff enforcement: stale canary metadata + BOUNCED row outside 14d window
    // must NOT trigger canaryBounceFromRow or re-lock the tab
    const props = sandbox.PropertiesService.getScriptProperties();
    const staleFirstSentMs = currentMs - 20 * 24 * 60 * 60 * 1000;
    props.setProperty(
      'OUTREACH_BOUNCE_CANARY_SENT_EN',
      JSON.stringify({
        date: new Date(staleFirstSentMs).toISOString().slice(0, 10),
        countToday: 0,
        totalCount: 2,
        firstSentMs: staleFirstSentMs,
        lastSentIso: new Date(staleFirstSentMs).toISOString(),
      })
    );
    const cutoffEval = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(cutoffEval.byLang.en.state, 'ACTIVE');
    assert.strictEqual(cutoffEval.byLang.en.canaryBounceDetected, false);
    assert.strictEqual(cutoffEval.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'), null);

    // Corrupt/invalid lockout timestamp is treated as expired/invalid in both readOnly and write modes
    props.setProperty('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN', 'not-a-valid-date');
    const invalidReadOnly = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });
    assert.strictEqual(invalidReadOnly.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(invalidReadOnly.byLang.en.canaryBounceDetected, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'), 'not-a-valid-date');
    const invalidWrite = sandbox.evaluateBounceCircuitBreaker(null, 0);
    assert.strictEqual(invalidWrite.byLang.en.canaryLockoutActive, false);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_LOCKOUT_UNTIL_EN'), null);
    assert.strictEqual(getProp('OUTREACH_BOUNCE_CANARY_SENT_EN'), null);

    console.log(
      '  ✓ Canary lockout expiry cleanup, readOnly safety, 14-day rolling cutoff, and fresh-bounce re-lockout verified'
    );
  }

  // 31. clearBounceCircuitBreakerCooldown exclusive mutation lock (menu & doPost) and
  //     non-destructive overwrite-then-trim writes in refreshOutreachStatusTab_
  {
    const VALID_TOKEN = 'test-secret-token-lock-31';
    const currentMs = Date.parse('2026-12-30T12:00:00.000Z');
    const initialCooldown = '2026-12-31T12:00:00.000Z';

    // 31a: Menu call (throwOnLocked: false) returns locked result without mutating props or Outreach Status
    {
      const statusSheet = createMockSheet('Outreach Status', [
        ['Overall Breaker State', 'PAUSED'],
        ['Row 2', 'Keep Intact'],
      ]);
      const { sandbox, uiAlerts } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
          'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
          'Outreach Status': statusSheet,
        },
        scriptProperties: {
          OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: initialCooldown,
          OUTREACH_SEND_LEASE: JSON.stringify({
            ownerId: 'active-send-owner',
            runner: 'sendDailyBilingualBatch',
            acquiredAtMs: currentMs,
            expiresAtMs: currentMs + 60000,
          }),
        },
        uiAvailable: true,
        dateNow: () => currentMs,
      });
      const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

      const lockedMenuRes = sandbox.clearBounceCircuitBreakerCooldown();
      assert.strictEqual(lockedMenuRes.cleared, false);
      assert.strictEqual(lockedMenuRes.locked, true);
      assert.strictEqual(lockedMenuRes.skipped, true);
      assert.strictEqual(lockedMenuRes.stoppedReason, 'locked');
      assert.strictEqual(
        getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'),
        initialCooldown,
        'Contended menu reset must not clear cooldown property'
      );
      assert.strictEqual(
        statusSheet._rows[0][1],
        'PAUSED',
        'Contended menu reset must not mutate Outreach Status tab'
      );
      assert.strictEqual(uiAlerts.length, 1, 'Contended menu reset must surface UI alert');
    }

    // 31b: ScriptLock contention blocks both menu call (non-throwing) and doPost (retryable locked JSON)
    {
      const { sandbox } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
          'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
        },
        scriptProperties: {
          OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: initialCooldown,
        },
        lockAvailable: false,
        dateNow: () => currentMs,
      });
      const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

      const menuLockContended = sandbox.clearBounceCircuitBreakerCooldown({ showAlert: false });
      assert.strictEqual(menuLockContended.cleared, false);
      assert.strictEqual(menuLockContended.locked, true);
      assert.strictEqual(menuLockContended.skipped, true);
      assert.strictEqual(menuLockContended.stoppedReason, 'locked');
      assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), initialCooldown);

      const postLockContended = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                token: VALID_TOKEN,
                action: 'clear_bounce_circuit_breaker',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(postLockContended.status, 'error');
      assert.strictEqual(postLockContended.code, 'locked');
      assert.strictEqual(postLockContended.retryable, true);
      assert.strictEqual(getProp('OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL'), initialCooldown);
    }

    // 31c: Menu call releases ScriptLock and OUTREACH_SEND_LEASE before showing UI alert
    {
      let lockHeld = false;
      let alertWhileLocked = false;
      let alertWhileLeaseHeld = false;
      const { sandbox, uiAlerts } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
          'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
        },
        scriptProperties: {
          OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: initialCooldown,
        },
        uiAvailable: true,
        dateNow: () => currentMs,
      });
      const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

      const origGetLock = sandbox.LockService.getScriptLock;
      sandbox.LockService.getScriptLock = () => {
        const inner = origGetLock();
        return {
          tryLock: (ms) => {
            const ok = inner.tryLock(ms);
            if (ok) lockHeld = true;
            return ok;
          },
          releaseLock: () => {
            lockHeld = false;
            return inner.releaseLock();
          },
        };
      };
      const origGetUi = sandbox.SpreadsheetApp.getUi;
      sandbox.SpreadsheetApp.getUi = () => {
        const ui = origGetUi();
        const origAlert = ui.alert;
        return {
          ...ui,
          alert: (...args) => {
            if (lockHeld) alertWhileLocked = true;
            if (getProp('OUTREACH_SEND_LEASE')) alertWhileLeaseHeld = true;
            return origAlert(...args);
          },
        };
      };

      const res = sandbox.clearBounceCircuitBreakerCooldown();
      assert.strictEqual(res.cleared, true);
      assert.strictEqual(uiAlerts.length, 1);
      assert.strictEqual(alertWhileLocked, false, 'UI alert must fire after ScriptLock release');
      assert.strictEqual(
        alertWhileLeaseHeld,
        false,
        'UI alert must fire after OUTREACH_SEND_LEASE release'
      );
      assert.strictEqual(getProp('OUTREACH_SEND_LEASE'), null, 'Send lease must be released');
    }

    // 31d: refreshOutreachStatusTab_ preserves existing rows on setValues() failure, trims trailing
    //      rows/columns without calling clearContents(), and falls back cleanly when clearContent() is absent
    {
      const staleRows = [];
      for (let i = 0; i < 25; i++) {
        const row = [];
        for (let c = 0; c < 15; c++) {
          row.push(`stale-r${i + 1}-c${c + 1}`);
        }
        staleRows.push(row);
      }
      const statusSheet = createMockSheet('Outreach Status', staleRows);
      let clearContentsCalled = false;
      statusSheet.clearContents = () => {
        clearContentsCalled = true;
        statusSheet._rows.length = 0;
      };

      const { sandbox } = loadOutreachSandbox({
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
          'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
          'Outreach Status': statusSheet,
        },
        dateNow: () => currentMs,
      });

      const cb = sandbox.evaluateBounceCircuitBreaker(null, 0, null, { readOnly: true });

      // Simulate setValues() throwing -> existing rows must remain intact
      const origGetRange = statusSheet.getRange;
      statusSheet.getRange = (r, c, nr, nc) => {
        const range = origGetRange(r, c, nr, nc);
        return {
          ...range,
          setValues: () => {
            throw new Error('Simulated transient Sheets write failure');
          },
        };
      };
      assert.throws(
        () => sandbox.refreshOutreachStatusTab_(null, cb),
        /Simulated transient Sheets write failure/
      );
      assert.strictEqual(
        clearContentsCalled,
        false,
        'refreshOutreachStatusTab_ must never call destructive clearContents()'
      );
      assert.strictEqual(statusSheet._rows.length, 25, 'Existing rows must stay intact on error');
      assert.strictEqual(statusSheet._rows[0][0], 'stale-r1-c1');

      // Restore getRange -> normal overwrite trims trailing rows and trailing columns via clearContent()
      statusSheet.getRange = origGetRange;
      const writeRes = sandbox.refreshOutreachStatusTab_(null, cb);
      assert.strictEqual(writeRes.written, true);
      assert.strictEqual(clearContentsCalled, false);
      assert.strictEqual(statusSheet._rows.length, writeRes.rowCount);
      assert.ok(statusSheet._rows.length < 25, 'Trailing rows must be trimmed');
      for (let r = 0; r < statusSheet._rows.length; r++) {
        for (let c = 12; c < statusSheet._rows[r].length; c++) {
          assert.strictEqual(
            statusSheet._rows[r][c],
            '',
            `Trailing column ${c + 1} on row ${r + 1} must be cleared`
          );
        }
      }

      // Fallback path when Range.clearContent is absent
      const fallbackStatusSheet = createMockSheet('Outreach Status', [
        ...statusSheet._rows.map((r) => [...r, 'extra-col-13']),
        ['stale-tail-1', 'stale-tail-2'],
        ['stale-tail-3', 'stale-tail-4'],
      ]);
      const origFallbackGetRange = fallbackStatusSheet.getRange;
      fallbackStatusSheet.getRange = (r, c, nr, nc) => {
        const range = origFallbackGetRange(r, c, nr, nc);
        delete range.clearContent;
        return range;
      };
      const fallbackEnv = loadOutreachSandbox({
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
          'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
          'Outreach Status': fallbackStatusSheet,
        },
        dateNow: () => currentMs,
      });
      const fbRes = fallbackEnv.sandbox.refreshOutreachStatusTab_(null, cb);
      assert.strictEqual(fbRes.written, true);
      assert.strictEqual(
        fallbackStatusSheet._rows[fbRes.rowCount][0],
        '',
        'Fallback trailing row clear must blank stale cells when clearContent is absent'
      );
      assert.strictEqual(
        fallbackStatusSheet._rows[0][12],
        '',
        'Fallback trailing column clear must blank stale cells when clearContent is absent'
      );
    }

    console.log(
      '  ✓ Exclusive locking in clearBounceCircuitBreakerCooldown and safe overwrite-then-trim in refreshOutreachStatusTab_ verified'
    );
  }

  console.log('\n✅ All GAS outreach reply, opt-out, bounce & trigger tests passed!');
}

runTests();
