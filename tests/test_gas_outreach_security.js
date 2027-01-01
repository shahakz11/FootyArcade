'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const setValuesCalls = [];
  const setDataValidationCalls = [];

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
      setValues(matrix) {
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
      setFontWeight() {
        return this;
      },
      setBackground() {
        return this;
      },
      setFontColor() {
        return this;
      },
      setHorizontalAlignment() {
        return this;
      },
      setDataValidation(rule) {
        setDataValidationCalls.push({
          startRow,
          startCol,
          numRows,
          numCols,
          rule,
        });
        return this;
      },
    };
  }

  return {
    _name: name,
    _rows: rows,
    _appendedRows: [],
    _setValuesCalls: setValuesCalls,
    _setDataValidationCalls: setDataValidationCalls,
    getName: () => name,
    clear: () => {
      rows.length = 0;
    },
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
  scriptProperties = {},
  sheets = {},
  activeSheetName = null,
  urlFetchHandler = null,
  gmailThreads = [],
  gmailSearchHandler = null,
  gmailSendHandler = null,
  lockAcquired = true,
  remainingQuota = 100,
  uiAvailable = false,
  uiAlertResponse = 'YES',
  uiPromptResponses = [],
  dateNow = null,
  initialTriggers = [],
  scriptAppThrows = false,
  flushHandler = null,
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const fetchedUrls = [];
  const fetchCalls = [];
  const gmailQueries = [];
  const sentEmails = [];
  const appendedRows = [];
  const dataValidations = [];
  const sleepCalls = [];
  const lockEvents = [];
  const logMessages = [];
  const uiAlerts = [];
  const menuItems = [];
  const flushEvents = [];
  const createdTriggers = [];
  const deletedTriggers = [];
  let triggerIdCounter = 1;
  const activeTriggers = initialTriggers.map((t) => ({
    id: t.id || 'init-' + triggerIdCounter++,
    handler: t.handler,
    delayMs: t.delayMs || null,
    getHandlerFunction() {
      return this.handler;
    },
  }));
  let quotaCounter = typeof remainingQuota === 'number' ? remainingQuota : 100;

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

  const promptQueue = Array.isArray(uiPromptResponses) ? [...uiPromptResponses] : [];
  const mockUi = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    alert: (title, prompt, buttons) => {
      uiAlerts.push({ title, prompt, buttons });
      return uiAlertResponse;
    },
    prompt: () => {
      const next = promptQueue.length > 0 ? promptQueue.shift() : { button: 'OK', text: '' };
      return {
        getSelectedButton: () => next.button || 'OK',
        getResponseText: () => next.text || '',
      };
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

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: {
      log: (msg) => {
        logMessages.push(String(msg));
      },
    },
    Utilities: {
      sleep: (ms) => {
        sleepCalls.push(ms);
      },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (timeoutMs) => {
          lockEvents.push({ action: 'tryLock', timeoutMs, acquired: lockAcquired });
          return lockAcquired;
        },
        releaseLock: () => {
          lockEvents.push({ action: 'releaseLock' });
        },
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => {
        if (typeof remainingQuota === 'function') {
          return remainingQuota();
        }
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
    ScriptApp: {
      getProjectTriggers: () => [...activeTriggers],
      deleteTrigger: (trigger) => {
        const idx = activeTriggers.indexOf(trigger);
        if (idx >= 0) {
          activeTriggers.splice(idx, 1);
        }
        deletedTriggers.push({ id: trigger.id, handler: trigger.getHandlerFunction() });
      },
      newTrigger: (handlerName) => {
        if (scriptAppThrows) {
          throw new Error('You do not have permission to call ScriptApp.newTrigger');
        }
        let configuredDelayMs = null;
        let configuredDays = null;
        let configuredHour = null;
        const builder = {
          timeBased() {
            return builder;
          },
          after(ms) {
            configuredDelayMs = ms;
            return builder;
          },
          everyDays(days) {
            configuredDays = days;
            return builder;
          },
          atHour(hour) {
            configuredHour = hour;
            return builder;
          },
          create() {
            const triggerObj = {
              id: 'trg-' + triggerIdCounter++,
              handler: handlerName,
              delayMs: configuredDelayMs,
              everyDays: configuredDays,
              atHour: configuredHour,
              getHandlerFunction() {
                return this.handler;
              },
            };
            activeTriggers.push(triggerObj);
            createdTriggers.push({
              id: triggerObj.id,
              handler: handlerName,
              delayMs: configuredDelayMs,
              everyDays: configuredDays,
              atHour: configuredHour,
            });
            return triggerObj;
          },
        };
        return builder;
      },
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      flush: () => {
        flushEvents.push({ sentSoFar: sentEmails.length });
        if (typeof flushHandler === 'function') {
          flushHandler({ sentSoFar: sentEmails.length });
        }
      },
      getUi: () => {
        if (!uiAvailable) {
          throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        }
        return mockUi;
      },
      newDataValidation: () => {
        let allowedValues = null;
        return {
          requireValueInList(values) {
            allowedValues = Array.isArray(values) ? [...values] : [];
            return this;
          },
          build() {
            const rule = { allowedValues };
            dataValidations.push(rule);
            return rule;
          },
        };
      },
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchedUrls.push(String(url));
        fetchCalls.push({ url: String(url), opts: opts || {} });
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>Inert Target</title><body>contact@inert-target.example</body></html>',
        };
      },
    },
    GmailApp: {
      search: (query, start, max) => {
        gmailQueries.push(query);
        if (gmailSearchHandler) {
          return gmailSearchHandler(query, start, max);
        }
        return gmailThreads;
      },
      sendEmail: (recipient, subject, body, opts) => {
        if (gmailSendHandler) {
          gmailSendHandler(recipient, subject, body, opts);
        }
        sentEmails.push({ recipient, subject, body, opts });
        if (typeof remainingQuota === 'number') {
          quotaCounter = Math.max(0, quotaCounter - 1);
        }
      },
      createDraft: (recipient, subject, body, opts) => ({
        send: () => {
          if (gmailSendHandler) {
            gmailSendHandler(recipient, subject, body, opts);
          }
          sentEmails.push({ recipient, subject, body, opts });
          if (typeof remainingQuota === 'number') {
            quotaCounter = Math.max(0, quotaCounter - 1);
          }
          const threadId = 'thread_' + sentEmails.length;
          return { getThread: () => ({ getId: () => threadId }) };
        },
      }),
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
    fetchedUrls,
    fetchCalls,
    gmailQueries,
    sentEmails,
    appendedRows,
    dataValidations,
    sleepCalls,
    lockEvents,
    logMessages,
    uiAlerts,
    menuItems,
    flushEvents,
    activeTriggers,
    createdTriggers,
    deletedTriggers,
    propsMap,
  };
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

    assert.strictEqual(
      postJson.status,
      'unauthorized',
      'Unauthenticated doPost must return unauthorized'
    );
    assert.strictEqual(
      getJson.status,
      'unauthorized',
      'Unauthenticated doGet must return unauthorized'
    );
    assert.strictEqual(
      fetchedUrls.length,
      0,
      'Unauthenticated doPost must trigger zero UrlFetchApp.fetch calls'
    );
    assert.strictEqual(
      appendedRows.length,
      0,
      'Unauthenticated doPost must append zero sheet rows'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Unauthenticated doGet must trigger zero GmailApp.search calls'
    );
    console.log('  ✓ Unauthenticated doPost and doGet return unauthorized with zero side effects');
  }

  // 2. Fail closed when OUTREACH_API_TOKEN is unset, empty, or mismatched (including doPost fallthrough)
  {
    const { sandbox, fetchedUrls, gmailQueries, appendedRows } = loadOutreachSandbox({
      apiToken: '',
    });

    const res1 = JSON.parse(
      sandbox
        .doPost({
          parameter: { token: '' },
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'inert-target.example',
              token: '',
            }),
          },
        })
        .getContent()
    );
    const res2 = JSON.parse(
      sandbox.doGet({ parameter: { action: 'setup_es', token: 'anything' } }).getContent()
    );
    const res3 = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: { contents: JSON.stringify({ action: 'bounces' }) },
        })
        .getContent()
    );

    assert.strictEqual(res1.status, 'unauthorized');
    assert.strictEqual(res2.status, 'unauthorized');
    assert.strictEqual(res3.status, 'unauthorized');
    assert.strictEqual(fetchedUrls.length, 0);
    assert.strictEqual(appendedRows.length, 0);
    assert.strictEqual(gmailQueries.length, 0);

    // Wrong token when secret IS configured
    const {
      sandbox: sb2,
      fetchedUrls: f2,
      gmailQueries: g2,
    } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
    const wrongPost = JSON.parse(
      sb2
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'inert-target.example',
              token: 'wrong-token',
            }),
          },
        })
        .getContent()
    );
    const wrongGet = JSON.parse(
      sb2.doGet({ parameter: { action: 'setup_en', token: VALID_TOKEN + 'x' } }).getContent()
    );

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
      const out = JSON.parse(
        sandbox
          .doPost({
            parameter: {},
            postData: {
              contents: JSON.stringify({
                action: 'prospect_domain',
                domain: badDomain,
                isSpanish: false,
                token: VALID_TOKEN,
              }),
            },
          })
          .getContent()
      );

      assert.strictEqual(
        out.status,
        'error',
        `Expected error for invalid domain: ${JSON.stringify(badDomain)}`
      );
      assert.strictEqual(
        fetchedUrls.length,
        0,
        `Expected 0 fetches for invalid domain: ${JSON.stringify(badDomain)}`
      );
      assert.strictEqual(
        appendedRows.length,
        0,
        `Expected 0 sheet writes for invalid domain: ${JSON.stringify(badDomain)}`
      );
    }
    console.log(
      `  ✓ Authenticated doPost rejects all ${invalidDomains.length} invalid/SSRF domains before UrlFetchApp.fetch`
    );
  }

  // 4. Authenticated doPost with valid public domain: followRedirects: false, PENDING_REVIEW status, formula sanitization
  {
    const headers = [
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

    const out = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'https://www.Inert-Target.example/',
              isSpanish: false,
              token: VALID_TOKEN,
            }),
          },
        })
        .getContent()
    );

    assert.strictEqual(out.status, 'ok', 'Authenticated valid domain should succeed');
    assert.strictEqual(out.result.success, true);
    assert.strictEqual(out.result.domain, 'inert-target.example');
    assert.ok(fetchCalls.length >= 1, 'Expected at least one fetch call');
    for (const call of fetchCalls) {
      assert.strictEqual(
        call.opts.followRedirects,
        false,
        `followRedirects must be false for ${call.url}`
      );
    }

    assert.strictEqual(appendedRows.length, 1, 'Expected exactly one appended row');
    const row = appendedRows[0].row;
    assert.strictEqual(
      row[0],
      'PENDING_REVIEW',
      'Auto-prospected row must be PENDING_REVIEW, not READY'
    );
    assert.strictEqual(
      row[1].startsWith("'="),
      true,
      `Company formula must be prefixed with single quote: ${row[1]}`
    );
    assert.strictEqual(
      row[3].startsWith("'+"),
      true,
      `Email formula must be prefixed with single quote: ${row[3]}`
    );

    // Verify batchSendActiveTabOutreach does NOT email PENDING_REVIEW rows
    const sendRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(sendRes.sent, 0, 'PENDING_REVIEW rows must not be emailed automatically');
    assert.strictEqual(sentEmails.length, 0);

    // Verify sanitizeCellValue handles all formula triggers (=, +, -, @) and leaves normal text unchanged
    assert.strictEqual(sandbox.sanitizeCellValue('=1+1'), "'=1+1");
    assert.strictEqual(sandbox.sanitizeCellValue('+1+1'), "'+1+1");
    assert.strictEqual(sandbox.sanitizeCellValue('-1+1'), "'-1+1");
    assert.strictEqual(sandbox.sanitizeCellValue('@SUM(A1)'), "'@SUM(A1)");
    assert.strictEqual(sandbox.sanitizeCellValue('  =CMD()'), "'  =CMD()");
    assert.strictEqual(sandbox.sanitizeCellValue('FotMob'), 'FotMob');
    console.log(
      '  ✓ Valid domain uses followRedirects: false, inserts PENDING_REVIEW, and sanitizes formula cells'
    );
  }

  // 5. Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work
  {
    const { sandbox, gmailQueries } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
    const getOut = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'bounces', token: VALID_TOKEN },
        })
        .getContent()
    );
    assert.strictEqual(
      getOut.status,
      'unauthorized',
      'doGet must reject query-string token and fail closed'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Rejected doGet must trigger zero GmailApp.search calls'
    );

    const postQueryOnlyOut = JSON.parse(
      sandbox
        .doPost({
          parameter: { action: 'bounces', token: VALID_TOKEN },
          postData: { contents: JSON.stringify({ action: 'bounces' }) },
        })
        .getContent()
    );
    assert.strictEqual(
      postQueryOnlyOut.status,
      'unauthorized',
      'doPost must reject token supplied only in query string'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Rejected doPost must trigger zero GmailApp.search calls'
    );

    const postBodyOut = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: { contents: JSON.stringify({ action: 'bounces', token: VALID_TOKEN }) },
        })
        .getContent()
    );
    assert.strictEqual(postBodyOut.status, 'ok');
    assert.strictEqual(postBodyOut.action, 'bounces');
    assert.strictEqual(gmailQueries.length, 1);

    // Direct UI call when no HTTP event exists still works
    const directBounceRes = sandbox.detectAndMarkBounces();
    assert.strictEqual(directBounceRes.bounced, 0);
    assert.strictEqual(gmailQueries.length, 2);
    console.log(
      '  ✓ Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work'
    );
  }

  // 6. Same-site 301/308 redirects, relative path resolution, and canonical base URL reuse
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox, fetchedUrls, fetchCalls, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: (url) => {
        if (url === 'https://fotmob.com') {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: 'https://www.fotmob.com/' }),
            getContentText: () => '',
          };
        }
        if (url === 'https://www.fotmob.com/') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>FotMob - Live Football Scores</title><body></body></html>',
          };
        }
        if (url === 'https://www.fotmob.com/contact') {
          return {
            getResponseCode: () => 308,
            getHeaders: () => ({ location: '/contact/' }),
            getContentText: () => '',
          };
        }
        if (url === 'https://www.fotmob.com/contact/') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><body>Email sales@fotmob.com for partnerships</body></html>',
          };
        }
        return {
          getResponseCode: () => 404,
          getHeaders: () => ({}),
          getContentText: () => '',
        };
      },
    });

    const res = sandbox.prospectAndAddDomain('fotmob.com', false);
    assert.strictEqual(res.success, true, 'Redirecting domain fotmob.com should succeed');
    assert.strictEqual(
      res.company,
      'FotMob',
      'Company should be extracted from redirected 200 HTML'
    );
    assert.strictEqual(
      res.email,
      'sales@fotmob.com',
      'Email should be extracted from redirected contact subpage'
    );

    // Every fetch must enforce followRedirects: false and muteHttpExceptions: true
    assert.ok(
      fetchCalls.length >= 4,
      'Expected homepage redirect + canonical contact subpage fetches'
    );
    for (const call of fetchCalls) {
      assert.strictEqual(
        call.opts.followRedirects,
        false,
        `followRedirects must be false for ${call.url}`
      );
      assert.strictEqual(
        call.opts.muteHttpExceptions,
        true,
        `muteHttpExceptions must be true for ${call.url}`
      );
    }

    // Contact subpage must reuse canonical https://www.fotmob.com base URL (never https://fotmob.com/contact)
    assert.strictEqual(
      fetchedUrls.includes('https://fotmob.com/contact'),
      false,
      'Subpage fetch must reuse resolved canonical base URL instead of apex host'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/contact'),
      true,
      'Subpage fetch must target resolved canonical host https://www.fotmob.com/contact'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/contact/'),
      true,
      'Relative /contact/ redirect on subpage must be followed'
    );

    assert.strictEqual(appendedRows.length, 1);
    assert.strictEqual(appendedRows[0].row[0], 'PENDING_REVIEW');
    assert.strictEqual(appendedRows[0].row[3], 'sales@fotmob.com');

    // Verify relative path resolution helper directly (path-relative, dot-segments, query)
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://www.fotmob.com/en/about', 'contact'),
      'https://www.fotmob.com/en/contact'
    );
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://www.fotmob.com/en/about/', '../contacto?ref=1#top'),
      'https://www.fotmob.com/en/contacto?ref=1'
    );
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://fotmob.com', '//www.fotmob.com/home'),
      'https://www.fotmob.com/home'
    );
    console.log(
      '  ✓ Same-site 301/308 redirects and relative paths resolve with followRedirects: false and reuse canonical base URL'
    );
  }

  // 7. Blocked SSRF and cross-domain redirects are rejected before any fetch to the redirect target
  {
    const blockedTargets = [
      'http://169.254.169.254/latest/meta-data',
      'https://evil.example/steal',
      'http://localhost/admin',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://sub.fotmob.com/contact',
      '//evil.example/protocol-relative',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user@fotmob.com/',
      'https://fotmob.com:8080/',
      'https://fotmob.com:8443/',
      'http://fotmob.com:443/',
      'https://fotmob.com:80/',
      'https://fotmob.com:/',
      'http://[::1]:80/',
    ];

    for (const target of blockedTargets) {
      const { sandbox, fetchedUrls } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        urlFetchHandler: () => ({
          getResponseCode: () => 302,
          getHeaders: () => ({ Location: target }),
          getContentText: () => '',
        }),
      });

      const result = sandbox.fetchWithBoundedSameSiteRedirects(
        'https://fotmob.com',
        'fotmob.com',
        {}
      );
      assert.strictEqual(
        result.abortedReason,
        'blocked_redirect',
        `Redirect target ${target} must be blocked`
      );
      assert.strictEqual(
        result.response,
        null,
        `Blocked redirect target ${target} must not return a usable response`
      );
      assert.strictEqual(
        fetchedUrls.length,
        1,
        `Blocked redirect target ${target} must NOT be fetched (only initial URL fetched)`
      );
    }
    console.log(
      `  ✓ All ${blockedTargets.length} SSRF/cross-domain redirect targets are rejected before fetching`
    );
  }

  // 7b. Explicit scheme-default ports (:443 on https, :80 on http) are stripped and allowed;
  //     mismatched, bare, empty, and non-standard ports are rejected
  {
    const { sandbox, fetchedUrls } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      urlFetchHandler: (url) => {
        if (url === 'http://fotmob.com') {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: 'http://www.fotmob.com:80/news' }),
            getContentText: () => '',
          };
        }
        if (url === 'http://www.fotmob.com/news') {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: 'https://www.fotmob.com:443/contact' }),
            getContentText: () => '',
          };
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><body>ok</body></html>',
        };
      },
    });

    assert.strictEqual(
      sandbox.validateAndNormalizeDomain('https://www.fotmob.com:443/'),
      'fotmob.com'
    );
    assert.strictEqual(sandbox.validateAndNormalizeDomain('http://fotmob.com:80'), 'fotmob.com');
    for (const badDom of [
      'fotmob.com:443',
      'fotmob.com:80',
      'http://fotmob.com:443',
      'https://fotmob.com:80',
      'https://fotmob.com:',
      'https://fotmob.com:8443',
      'http://[::1]:80',
      'https://user@fotmob.com:443',
    ]) {
      assert.throws(
        () => sandbox.validateAndNormalizeDomain(badDom),
        /Dominio inválido/,
        `Expected validateAndNormalizeDomain to reject ${badDom}`
      );
    }

    const parsedHttps = sandbox.parseHttpUrl('https://www.fotmob.com:443/contact?x=1');
    assert.strictEqual(parsedHttps.authority, 'www.fotmob.com');
    assert.strictEqual(parsedHttps.baseUrl, 'https://www.fotmob.com');
    assert.strictEqual(parsedHttps.normalizedUrl, 'https://www.fotmob.com/contact?x=1');

    const parsedHttp = sandbox.parseHttpUrl('http://fotmob.com:80/news');
    assert.strictEqual(parsedHttp.authority, 'fotmob.com');
    assert.strictEqual(parsedHttp.normalizedUrl, 'http://fotmob.com/news');

    assert.strictEqual(sandbox.parseHttpUrl('http://fotmob.com:443/'), null);
    assert.strictEqual(sandbox.parseHttpUrl('https://fotmob.com:80/'), null);
    assert.strictEqual(sandbox.parseHttpUrl('https://fotmob.com:/'), null);
    assert.strictEqual(sandbox.parseHttpUrl('http://[::1]:80/'), null);
    assert.strictEqual(sandbox.parseHttpUrl('https://fotmob.com:8443/'), null);

    assert.strictEqual(
      sandbox.isAllowedSameSiteRedirectTarget('https://www.fotmob.com:443/contact', 'fotmob.com'),
      true
    );
    assert.strictEqual(
      sandbox.isAllowedSameSiteRedirectTarget('http://fotmob.com:80/news', 'fotmob.com'),
      true
    );
    assert.strictEqual(
      sandbox.isAllowedSameSiteRedirectTarget('http://fotmob.com:443/news', 'fotmob.com'),
      false
    );
    assert.strictEqual(
      sandbox.isAllowedSameSiteRedirectTarget('https://fotmob.com:80/news', 'fotmob.com'),
      false
    );

    const redirResult = sandbox.fetchWithBoundedSameSiteRedirects(
      'http://fotmob.com',
      'fotmob.com',
      {}
    );
    assert.strictEqual(redirResult.abortedReason, null);
    assert.strictEqual(redirResult.statusCode, 200);
    assert.strictEqual(redirResult.finalUrl, 'https://www.fotmob.com/contact');
    assert.strictEqual(redirResult.baseUrl, 'https://www.fotmob.com');
    assert.deepStrictEqual(fetchedUrls, [
      'http://fotmob.com',
      'http://www.fotmob.com/news',
      'https://www.fotmob.com/contact',
    ]);
    console.log(
      '  ✓ Scheme-default ports (:443 on https, :80 on http) are stripped across domain/URL/redirect validators'
    );
  }

  // 8. Redirect chains longer than 3 hops stop safely
  {
    const { sandbox, fetchedUrls, fetchCalls } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      urlFetchHandler: (url) => {
        const nextMap = {
          'https://fotmob.com': 'https://www.fotmob.com/hop1',
          'https://www.fotmob.com/hop1': '/hop2',
          'https://www.fotmob.com/hop2': '/hop3',
          'https://www.fotmob.com/hop3': '/hop4',
          'https://www.fotmob.com/hop4': '/hop5',
        };
        if (nextMap[url]) {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: nextMap[url] }),
            getContentText: () => '',
          };
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><body>should-not-reach@fotmob.com</body></html>',
        };
      },
    });

    const result = sandbox.fetchWithBoundedSameSiteRedirects(
      'https://fotmob.com',
      'fotmob.com',
      {}
    );
    assert.strictEqual(result.abortedReason, 'max_hops_exceeded');
    assert.strictEqual(result.hops, 3);
    assert.strictEqual(
      fetchedUrls.length,
      4,
      'Initial request + 3 redirect hops = 4 fetches maximum'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/hop4'),
      false,
      '4th redirect hop must never be fetched'
    );
    for (const call of fetchCalls) {
      assert.strictEqual(call.opts.followRedirects, false);
    }
    console.log('  ✓ Redirect chains longer than 3 hops stop safely');
  }

  // 9. Cross-tab deduplication (Spanish -> English and English -> Spanish) with zero fetches & zero rows
  {
    const headers = [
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

    // 9a: Existing in Outreach - Spanish, targeting Outreach - English (even when English tab does not exist yet)
    {
      const sheets = {
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
          headers,
          [
            'READY',
            'FotMob',
            'Scores',
            'sales@fotmob.com',
            'Web Form',
            'https://www.fotmob.com/contact',
            'Sub',
            'Body',
            '',
            '',
          ],
        ]),
      };
      const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
      });

      const res = sandbox.prospectAndAddDomain('fotmob.com', false);
      assert.deepStrictEqual({ ...res }, { success: false, duplicate: true, domain: 'fotmob.com' });
      assert.strictEqual(
        fetchedUrls.length,
        0,
        'Cross-tab duplicate must trigger 0 outbound fetches'
      );
      assert.strictEqual(appendedRows.length, 0, 'Cross-tab duplicate must append 0 rows');
    }

    // 9b: Existing in Outreach - English, targeting Outreach - Spanish
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [
          headers,
          [
            'SENT',
            'Marca',
            'Media',
            'redaccion@marca.com',
            'Web Form',
            'https://www.marca.com',
            'Sub',
            'Body',
            '',
            '',
          ],
        ]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
      };
      const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
      });

      const res = sandbox.prospectAndAddDomain('www.marca.com', true);
      assert.deepStrictEqual({ ...res }, { success: false, duplicate: true, domain: 'marca.com' });
      assert.strictEqual(
        fetchedUrls.length,
        0,
        'Reverse cross-tab duplicate must trigger 0 outbound fetches'
      );
      assert.strictEqual(appendedRows.length, 0, 'Reverse cross-tab duplicate must append 0 rows');
    }
    console.log(
      '  ✓ Cross-tab deduplication blocks duplicates across Spanish and English tabs with zero fetches and zero rows'
    );
  }

  // 10. Domain-boundary matching: foo.com does not collide with myfoo.com or lookalikes
  {
    const headers = [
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
    const sheets = {
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
        headers,
        [
          'READY',
          'MyFoo',
          'Media',
          'info@myfoo.com',
          'Web Form',
          'https://www.myfoo.com/contact',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde myfoo.com',
        ],
        [
          'READY',
          'SubFoo',
          'Media',
          'info@sub.foo.com',
          'Web Form',
          'https://sub.foo.com/contact',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde sub.foo.com',
        ],
        [
          'READY',
          'FooAr',
          'Media',
          'info@foo.com.ar',
          'Web Form',
          'https://foo.com.ar/contacto',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde foo.com.ar',
        ],
        [
          'READY',
          'Other',
          'Media',
          'foo.com@other.com',
          'Web Form',
          'https://other.com/foo.com',
          'Sub',
          'Body',
          '',
          'Ref https://other.com/foo.com',
        ],
      ]),
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
    };

    const { sandbox, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () => '<html><title>Foo FC</title><body>contact@foo.com</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('foo.com', false);
    assert.strictEqual(
      res.success,
      true,
      'foo.com must NOT false-positive against myfoo.com, sub.foo.com, foo.com.ar, or path/local-part mentions'
    );
    assert.strictEqual(appendedRows.length, 1);

    // Now re-submitting foo.com in Spanish tab MUST be caught as duplicate
    const dupRes = sandbox.prospectAndAddDomain('foo.com', true);
    assert.deepStrictEqual({ ...dupRes }, { success: false, duplicate: true, domain: 'foo.com' });
    console.log(
      '  ✓ Domain-boundary matching prevents substring collisions (foo.com vs myfoo.com) while catching exact domain matches'
    );
  }

  // 11. NEEDS_FALLBACK status: assigned when no email found, in dropdown validation, skipped by batchSend, preserved by reset
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        [
          'SENT',
          'Already Sent Co',
          'Media',
          'team@alreadysent.example',
          'Web Form',
          'https://alreadysent.example',
          'Sub',
          'Body',
          '2026-01-01T00:00:00Z',
          'Successfully dispatched via Gmail',
        ],
      ]),
    };

    const { sandbox, appendedRows, dataValidations, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>NoEmail Media</title><body><a href="https://twitter.com/noemailmedia">Twitter</a></body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('noemailmedia.example', false);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.email, '');
    assert.strictEqual(appendedRows.length, 1);

    const addedRow = appendedRows[0].row;
    assert.strictEqual(
      addedRow[0],
      'NEEDS_FALLBACK',
      'Row without email must receive NEEDS_FALLBACK instead of FALLBACK_SENT'
    );
    assert.ok(
      addedRow[9].toLowerCase().includes('fallback'),
      'Notes column must clearly indicate manual fallback outreach is required'
    );

    // Verify NEEDS_FALLBACK is included in STATUS_OPTIONS dropdown validation
    assert.ok(dataValidations.length >= 1, 'Expected status data validation rule to be applied');
    const lastValidation = dataValidations[dataValidations.length - 1];
    assert.ok(
      lastValidation.allowedValues.includes('NEEDS_FALLBACK'),
      'NEEDS_FALLBACK must appear in sheet status dropdown validation'
    );

    // Verify batchSendActiveTabOutreach skips NEEDS_FALLBACK rows (even if an email is later filled in)
    const enSheet = sheets['Outreach - English'];
    const fallbackRowIdx = enSheet.getLastRow();
    enSheet.getRange(fallbackRowIdx, 4).setValue('manual@noemailmedia.example');
    const sendRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(sendRes.sent, 0, 'batchSendActiveTabOutreach must skip NEEDS_FALLBACK rows');
    assert.strictEqual(sentEmails.length, 0);

    // Verify resetErrorsToReady preserves NEEDS_FALLBACK, SENT, and their notes/timestamps
    sandbox.resetErrorsToReady();
    assert.strictEqual(
      enSheet.getRange(fallbackRowIdx, 1).getValue(),
      'NEEDS_FALLBACK',
      'resetErrorsToReady must preserve NEEDS_FALLBACK status'
    );
    assert.ok(
      String(enSheet.getRange(fallbackRowIdx, 10).getValue()).length > 0,
      'resetErrorsToReady must preserve NEEDS_FALLBACK notes'
    );
    assert.strictEqual(
      enSheet.getRange(2, 1).getValue(),
      'SENT',
      'resetErrorsToReady must preserve SENT rows and never revert them to READY'
    );
    console.log(
      '  ✓ NEEDS_FALLBACK assigned on empty email, validated in dropdown, skipped by batchSend, and preserved by resetErrorsToReady'
    );
  }

  // 12. LockService contention: exits immediately with locked status, sends zero emails, and releases lock in finally
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        ['READY', 'LockedCo', 'Media', 'hello@locked.example', '', '', 'Sub', 'Body', '', ''],
      ]),
    };

    const { sandbox, sentEmails, lockEvents } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      lockAcquired: false,
      remainingQuota: 100,
    });

    const res = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(res.sent, 0, 'Locked run must send zero emails');
    assert.strictEqual(res.skipped, 0);
    assert.strictEqual(res.errors, 0);
    assert.strictEqual(res.stoppedReason, 'locked', 'Locked run must return locked stoppedReason');
    assert.strictEqual(sentEmails.length, 0);
    assert.strictEqual(
      sheets['Outreach - English'].getRange(2, 1).getValue(),
      'READY',
      'Row must remain READY when lock is unavailable'
    );
    assert.strictEqual(lockEvents.length, 1);
    assert.strictEqual(lockEvents[0].action, 'tryLock');

    // Verify lock is ALWAYS released in finally even if an exception is thrown (missing sheet)
    const { sandbox: sbThrow, lockEvents: throwLockEvents } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: {},
      lockAcquired: true,
    });
    assert.throws(() => sbThrow.batchSendActiveTabOutreach(), /No se encontró la pestaña/);
    assert.strictEqual(
      throwLockEvents.some((ev) => ev.action === 'releaseLock'),
      true,
      'Script lock must be released in finally block even when an error is thrown'
    );
    console.log(
      '  ✓ LockService blocks concurrent sends with locked status and always releases lock in finally'
    );
  }

  // 13. MailApp quota reserve cutoff (before start and mid-batch, plus Script Property override)
  {
    const headers = [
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

    // 13a: At default reserve threshold (15) -> sends 0 emails
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [
          headers,
          ['READY', 'LowQuotaCo', 'Media', 'a@lowquota.example', '', '', 'Sub', 'Body', '', ''],
        ]),
      };
      const { sandbox, sentEmails, lockEvents } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
        activeSheetName: 'Outreach - English',
        remainingQuota: 15,
      });

      const res = sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(res.sent, 0, 'Quota at reserve (15) must send zero emails');
      assert.strictEqual(res.stoppedReason, 'quota_reserve');
      assert.strictEqual(res.remainingQuota, 15);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(sheets['Outreach - English'].getRange(2, 1).getValue(), 'READY');
      assert.strictEqual(
        lockEvents.some((ev) => ev.action === 'releaseLock'),
        true
      );
    }

    // 13b: Mid-batch cutoff with configurable OUTREACH_QUOTA_RESERVE override
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [
          headers,
          ['READY', 'Lead1', 'Media', 'lead1@quota.example', '', '', 'Sub', 'Body', '', ''],
          ['READY', 'Lead2', 'Media', 'lead2@quota.example', '', '', 'Sub', 'Body', '', ''],
          ['READY', 'Lead3', 'Media', 'lead3@quota.example', '', '', 'Sub', 'Body', '', ''],
        ]),
      };
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_QUOTA_RESERVE: '20' },
        sheets,
        activeSheetName: 'Outreach - English',
        remainingQuota: 22,
      });

      const res = sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(res.sent, 2, 'Should send exactly 2 emails before hitting reserve of 20');
      assert.strictEqual(res.stoppedReason, 'quota_reserve');
      assert.strictEqual(res.remainingQuota, 20);
      assert.strictEqual(sentEmails.length, 2);
      assert.strictEqual(sheets['Outreach - English'].getRange(2, 1).getValue(), 'SENT');
      assert.strictEqual(sheets['Outreach - English'].getRange(3, 1).getValue(), 'SENT');
      assert.strictEqual(sheets['Outreach - English'].getRange(4, 1).getValue(), 'READY');
    }
    console.log(
      '  ✓ MailApp quota reserve blocks sending at/below threshold and supports Script Property override'
    );
  }

  // 14. Per-run send cap (40 READY rows -> max 25 sent, remaining READY), Property override, and jittered 1500-3000ms sleep
  {
    const headers = [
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
    const rows40 = [headers];
    for (let i = 1; i <= 40; i++) {
      rows40.push([
        'READY',
        'Lead ' + i,
        'Media',
        'lead' + i + '@batchcap.example',
        '',
        '',
        'Subject ' + i,
        'Body ' + i,
        '',
        '',
      ]);
    }

    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', rows40),
    };
    const { sandbox, sentEmails, sleepCalls } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
    });

    const res = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(res.sent, 25, 'Default cap must send at most 25 emails');
    assert.strictEqual(res.skipped, 0);
    assert.strictEqual(res.errors, 0);
    assert.strictEqual(res.stoppedReason, 'batch_cap');
    assert.strictEqual(res.remainingQuota, 75);
    assert.strictEqual(sentEmails.length, 25);

    const enSheet = sheets['Outreach - English'];
    assert.strictEqual(enSheet.getRange(26, 1).getValue(), 'SENT', '25th lead (row 26) is SENT');
    for (let r = 27; r <= 41; r++) {
      assert.strictEqual(
        enSheet.getRange(r, 1).getValue(),
        'READY',
        `Remaining row ${r} must stay READY after batch cap`
      );
    }

    assert.strictEqual(sleepCalls.length, 25, 'Expected jittered sleep after each sent email');
    for (const ms of sleepCalls) {
      assert.ok(
        ms >= 1500 && ms <= 3000,
        `Sleep delay ${ms}ms must be within jittered 1500ms-3000ms range`
      );
    }

    // Custom OUTREACH_BATCH_SEND_CAP override via PropertiesService
    const { sandbox: sbCap, sentEmails: capSent } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      scriptProperties: { OUTREACH_BATCH_SEND_CAP: '3' },
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [
          headers,
          ['READY', 'C1', 'Media', 'c1@cap.example', '', '', 'S', 'B', '', ''],
          ['READY', 'C2', 'Media', 'c2@cap.example', '', '', 'S', 'B', '', ''],
          ['READY', 'C3', 'Media', 'c3@cap.example', '', '', 'S', 'B', '', ''],
          ['READY', 'C4', 'Media', 'c4@cap.example', '', '', 'S', 'B', '', ''],
        ]),
      },
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
    });
    const capRes = sbCap.batchSendActiveTabOutreach();
    assert.strictEqual(capRes.sent, 3);
    assert.strictEqual(capRes.stoppedReason, 'batch_cap');
    assert.strictEqual(capSent.length, 3);
    console.log(
      '  ✓ Per-run send cap stops at 25/40 (and supports Property override) with jittered 1500-3000ms delays'
    );
  }

  // 15. Execution time limit stops cleanly at 270 seconds without terminating mid-row
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        ['READY', 'T1', 'Media', 't1@time.example', '', '', 'S', 'B', '', ''],
        ['READY', 'T2', 'Media', 't2@time.example', '', '', 'S', 'B', '', ''],
        ['READY', 'T3', 'Media', 't3@time.example', '', '', 'S', 'B', '', ''],
      ]),
    };

    let fakeNow = 1000000;
    const { sandbox, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
      dateNow: () => fakeNow,
      gmailSendHandler: () => {
        fakeNow += 270000;
      },
    });

    const res = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(res.sent, 1, 'Should stop cleanly after elapsed time reaches 270s');
    assert.strictEqual(res.stoppedReason, 'time_limit');
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sheets['Outreach - English'].getRange(3, 1).getValue(), 'READY');
    assert.strictEqual(sheets['Outreach - English'].getRange(4, 1).getValue(), 'READY');
    console.log('  ✓ Execution time guard stops cleanly at 270s and leaves remaining rows READY');
  }

  // 16. Cross-tab & same-run recipient deduplication + UNSUBSCRIBED in STATUS_OPTIONS
  {
    const headers = [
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
    const sheets = {
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
        headers,
        ['SENT', 'EsSent', 'Media', 'sent-es@dup.example', '', '', 'S', 'B', '2026-01-01', ''],
        [
          'BOUNCED',
          'EsBounce',
          'Media',
          'bounced-es@dup.example',
          '',
          '',
          'S',
          'B',
          '2026-01-01',
          'BOUNCED: 550',
        ],
        [
          'FALLBACK_SENT',
          'EsFallback',
          'Media',
          'fallback-es@dup.example',
          '',
          '',
          'S',
          'B',
          '',
          '',
        ],
        [
          'UNSUBSCRIBED',
          'EsUnsub',
          'Media',
          'unsub-es@dup.example',
          '',
          '',
          'S',
          'B',
          '',
          'Opted out',
        ],
      ]),
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        ['READY', 'DupSent', 'Media', 'SENT-ES@dup.example', '', '', 'S', 'B', '', ''],
        ['READY', 'DupBounce', 'Media', 'Bounced-ES@dup.example', '', '', 'S', 'B', '', ''],
        ['READY', 'DupFallback', 'Media', 'fallback-es@dup.example', '', '', 'S', 'B', '', ''],
        ['READY', 'DupUnsub', 'Media', 'UNSUB-ES@dup.example', '', '', 'S', 'B', '', ''],
        ['READY', 'FreshFirst', 'Media', 'fresh@dup.example', '', '', 'S', 'B', '', ''],
        ['READY', 'FreshSecond', 'Media', 'FRESH@dup.example', '', '', 'S', 'B', '', ''],
      ]),
    };

    const { sandbox, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
    });

    const statusOptions = vm.runInContext('STATUS_OPTIONS', sandbox);
    assert.strictEqual(
      statusOptions.includes('UNSUBSCRIBED'),
      true,
      'STATUS_OPTIONS must include UNSUBSCRIBED'
    );

    const res = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(res.sent, 1, 'Only the first fresh recipient should be emailed');
    assert.strictEqual(
      res.skipped,
      5,
      '4 cross-tab suppressed recipients + 1 same-run duplicate must be skipped'
    );
    assert.strictEqual(res.errors, 0);
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sentEmails[0].recipient, 'fresh@dup.example');

    const enSheet = sheets['Outreach - English'];
    for (const rowNum of [2, 3, 4, 5, 7]) {
      assert.strictEqual(
        enSheet.getRange(rowNum, 1).getValue(),
        'SKIP',
        `Duplicate row ${rowNum} must be marked SKIP`
      );
      const note = String(enSheet.getRange(rowNum, 10).getValue());
      assert.ok(
        note.toLowerCase().includes('skipped duplicate'),
        `Duplicate row ${rowNum} must record deduplication reason in column 10: ${note}`
      );
    }
    assert.strictEqual(enSheet.getRange(6, 1).getValue(), 'SENT');
    console.log(
      '  ✓ Cross-tab (SENT/BOUNCED/FALLBACK_SENT/UNSUBSCRIBED) and same-run deduplication skip duplicates cleanly'
    );
  }

  // 17. resetErrorsToReady() resets ONLY ERROR rows, preserves all other statuses/timestamps/notes, honors UI confirmation, and replaces resetActiveTabToReady in onOpen()
  {
    const headers = [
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
    const makeRows = () => [
      headers,
      ['SENT', 'SentCo', 'Media', 's@ex.com', '', '', 'S', 'B', '2026-01-01T10:00:00Z', 'Sent ok'],
      [
        'BOUNCED',
        'BounceCo',
        'Media',
        'b@ex.com',
        '',
        '',
        'S',
        'B',
        '2026-01-01T11:00:00Z',
        'BOUNCED: 550',
      ],
      ['FALLBACK_SENT', 'FbCo', 'Media', 'fb@ex.com', '', '', 'S', 'B', '2026-01-01', 'DM sent'],
      ['UNSUBSCRIBED', 'UnsubCo', 'Media', 'u@ex.com', '', '', 'S', 'B', '2026-01-01', 'Opt out'],
      ['SKIP', 'SkipCo', 'Media', 'sk@ex.com', '', '', 'S', 'B', '', 'Skipped duplicate'],
      ['PENDING_REVIEW', 'PendCo', 'Media', 'p@ex.com', '', '', 'S', 'B', '', 'Auto-prospected'],
      ['NEEDS_FALLBACK', 'NfCo', 'Media', '', '', '', 'S', 'B', '', 'No public email'],
      ['ERROR', 'ErrCo1', 'Media', 'e1@ex.com', '', '', 'S', 'B', '', 'Transient timeout'],
      ['ERROR', 'ErrCo2', 'Media', 'e2@ex.com', '', '', 'S', 'B', '', 'Rate limit'],
    ];

    // 17a: onOpen() wires resetErrorsToReady and removes resetActiveTabToReady
    {
      const { sandbox, menuItems } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: { 'Outreach - English': createMockSheet('Outreach - English', makeRows()) },
        activeSheetName: 'Outreach - English',
        uiAvailable: true,
      });
      sandbox.onOpen();
      const fnNames = menuItems.map((m) => m.fnName);
      assert.strictEqual(
        fnNames.includes('resetErrorsToReady'),
        true,
        'onOpen menu must include resetErrorsToReady'
      );
      assert.strictEqual(
        fnNames.includes('resetActiveTabToReady'),
        false,
        'onOpen menu must NOT include resetActiveTabToReady'
      );
      assert.strictEqual(
        typeof sandbox.resetActiveTabToReady,
        'undefined',
        'Destructive resetActiveTabToReady must be removed'
      );
    }

    // 17b: UI confirmation cancelled (NO) -> zero rows changed
    {
      const sheets = { 'Outreach - English': createMockSheet('Outreach - English', makeRows()) };
      const { sandbox, uiAlerts } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
        activeSheetName: 'Outreach - English',
        uiAvailable: true,
        uiAlertResponse: 'NO',
      });
      const res = sandbox.resetErrorsToReady();
      assert.strictEqual(uiAlerts.length, 1, 'Expected confirmation alert when UI is available');
      assert.strictEqual(res.cancelled, true);
      assert.strictEqual(res.reset, 0);
      assert.strictEqual(sheets['Outreach - English'].getRange(9, 1).getValue(), 'ERROR');
      assert.strictEqual(sheets['Outreach - English'].getRange(10, 1).getValue(), 'ERROR');
    }

    // 17c: UI confirmation accepted (YES) -> ONLY ERROR rows change to READY; all others untouched
    {
      const sheets = { 'Outreach - English': createMockSheet('Outreach - English', makeRows()) };
      const { sandbox, uiAlerts } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
        activeSheetName: 'Outreach - English',
        uiAvailable: true,
        uiAlertResponse: 'YES',
      });
      const res = sandbox.resetErrorsToReady();
      assert.strictEqual(uiAlerts.length, 1);
      assert.strictEqual(res.cancelled, false);
      assert.strictEqual(res.reset, 2);

      const enSheet = sheets['Outreach - English'];
      const preserved = [
        [2, 'SENT', '2026-01-01T10:00:00Z', 'Sent ok'],
        [3, 'BOUNCED', '2026-01-01T11:00:00Z', 'BOUNCED: 550'],
        [4, 'FALLBACK_SENT', '2026-01-01', 'DM sent'],
        [5, 'UNSUBSCRIBED', '2026-01-01', 'Opt out'],
        [6, 'SKIP', '', 'Skipped duplicate'],
        [7, 'PENDING_REVIEW', '', 'Auto-prospected'],
        [8, 'NEEDS_FALLBACK', '', 'No public email'],
      ];
      for (const [rowNum, expectedStatus, expectedTs, expectedNote] of preserved) {
        assert.strictEqual(enSheet.getRange(rowNum, 1).getValue(), expectedStatus);
        assert.strictEqual(enSheet.getRange(rowNum, 9).getValue(), expectedTs);
        assert.strictEqual(enSheet.getRange(rowNum, 10).getValue(), expectedNote);
      }
      assert.strictEqual(enSheet.getRange(9, 1).getValue(), 'READY');
      assert.strictEqual(enSheet.getRange(10, 1).getValue(), 'READY');
    }
    console.log(
      '  ✓ resetErrorsToReady resets only ERROR rows, preserves all other statuses/logs, prompts UI, and replaces resetActiveTabToReady in menu'
    );
  }

  // 18. Unified subpage email filter blocks .css, .js, example.com, wixpress, and sentry
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: (url) => {
        if (url === 'https://cleanfilter.test') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>CleanFilter FC</title><body>No email here</body></html>',
          };
        }
        if (url === 'https://cleanfilter.test/contact') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><body>' +
              'styles@bundle.css app@chunk.js placeholder@example.com ' +
              'noise@sentry.wixpress.com alert@o123.ingest.sentry.io ' +
              'partnerships@cleanfilter.test' +
              '</body></html>',
          };
        }
        return { getResponseCode: () => 404, getHeaders: () => ({}), getContentText: () => '' };
      },
    });

    const res = sandbox.prospectAndAddDomain('cleanfilter.test', false);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.email, 'partnerships@cleanfilter.test');
    assert.strictEqual(appendedRows.length, 1);
    assert.strictEqual(appendedRows[0].row[3], 'partnerships@cleanfilter.test');
    console.log(
      '  ✓ Subpage email filter blocks .css, .js, example.com, wixpress, and sentry consistently with homepage filter'
    );
  }

  // 19. Contact subpage fetch loop is skipped when homepage scraping already yields valid emails
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox, fetchedUrls } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>HomeEmail FC</title><body>Email us at contact@homeemail.test</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('homeemail.test', false);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.email, 'contact@homeemail.test');
    assert.deepStrictEqual(
      fetchedUrls,
      ['https://homeemail.test'],
      'Must skip contact subpage fetches when homepage already populates cleanEmails'
    );
    console.log(
      '  ✓ Contact subpage fetch loop is skipped when homepage already yields valid emails'
    );
  }

  // 20. LinkedIn extraction preserves personal /in/ URLs and /company/ URLs
  {
    const headers = [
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

    // Personal /in/ profile
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [headers]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
      };
      const { sandbox, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
        activeSheetName: 'Outreach - English',
        urlFetchHandler: () => ({
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>Creator Site</title><body>' +
            'contact@creator-li.test <a href="https://www.linkedin.com/in/jane-football-99">LI</a>' +
            '</body></html>',
        }),
      });
      sandbox.prospectAndAddDomain('creator-li.test', false);
      assert.strictEqual(
        appendedRows[0].row[5].includes('https://linkedin.com/in/jane-football-99'),
        true,
        `Personal LinkedIn /in/ URL must be preserved, got: ${appendedRows[0].row[5]}`
      );
      assert.strictEqual(
        appendedRows[0].row[5].includes('/company/jane-football-99'),
        false,
        'Personal LinkedIn /in/ URL must not be rewritten to /company/'
      );
    }

    // Company /company/ profile
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [headers]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
      };
      const { sandbox, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
        activeSheetName: 'Outreach - English',
        urlFetchHandler: () => ({
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>Company Site</title><body>' +
            'contact@company-li.test <a href="https://www.linkedin.com/company/footy-corp">LI</a>' +
            '</body></html>',
        }),
      });
      sandbox.prospectAndAddDomain('company-li.test', false);
      assert.strictEqual(
        appendedRows[0].row[5].includes('https://linkedin.com/company/footy-corp'),
        true,
        `Company LinkedIn /company/ URL must be preserved, got: ${appendedRows[0].row[5]}`
      );
    }
    console.log('  ✓ LinkedIn extraction preserves personal /in/ and /company/ URLs');
  }

  // 21. detectProspectCategory inspects visible text, title, and meta description rather than raw HTML
  {
    const { sandbox } = loadOutreachSandbox({ apiToken: VALID_TOKEN });

    const fantasyHtmlWithRawCreatorNoise =
      '<html><head>' +
      '<title>Biwenger - Liga Fantasy</title>' +
      '<meta name="description" content="Compite en tu liga fantasy de futbol cada jornada">' +
      '<link rel="preconnect" href="https://youtube.com">' +
      '<style>.modal.show { display: block; } .icon-youtube { color: red; }</style>' +
      '<script>window.socialLinks = ["https://youtube.com/channel/abc", "tiktok", "podcast"];</script>' +
      '</head><body>' +
      '<header><nav class="dropdown show"><svg class="youtube-icon"></svg></nav></header>' +
      '<main><h1>Gestiona tus alineaciones y fichajes de fantasy</h1></main>' +
      '</body></html>';

    const fantasyCat = sandbox.detectProspectCategory(
      'biwenger.example',
      'Biwenger',
      fantasyHtmlWithRawCreatorNoise,
      true
    );
    assert.strictEqual(
      fantasyCat.key,
      'fantasy',
      `Fantasy site with raw HTML creator noise must classify as fantasy, got: ${fantasyCat.key}`
    );

    const mediaHtmlWithShowClass =
      '<html><head><title>Diario Futbol</title><style>.banner.show{opacity:1}</style></head>' +
      '<body><div class="nav show"><p>Noticias de fichajes y actualidad deportiva.</p></div></body></html>';
    const mediaCat = sandbox.detectProspectCategory(
      'diariofutbol.example',
      'Diario Futbol',
      mediaHtmlWithShowClass,
      true
    );
    assert.strictEqual(
      mediaCat.key,
      'editorial',
      `Editorial site with class="show" must classify as editorial, got: ${mediaCat.key}`
    );

    const actualCreatorHtml =
      '<html><head><title>Tactics Weekly</title>' +
      '<meta name="description" content="Weekly football podcast and newsletter for fans">' +
      '</head><body><main><p>Subscribe to our weekly analysis.</p></main></body></html>';
    const creatorCat = sandbox.detectProspectCategory(
      'tacticsweekly.example',
      'Tactics Weekly',
      actualCreatorHtml,
      false
    );
    assert.strictEqual(
      creatorCat.key,
      'creator',
      `Site with creator keywords in meta description must classify as creator, got: ${creatorCat.key}`
    );
    console.log(
      '  ✓ detectProspectCategory strips head/script/style/tags and uses visible text, title, and meta description'
    );
  }

  // 22. promptProspectDomains tracks res.duplicate and reports skipped duplicate count in operator alert
  {
    const headers = [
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
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        [
          'READY',
          'ExistingCo',
          'Media',
          'info@existing.test',
          'Web Form',
          'https://existing.test',
          'S',
          'B',
          '',
          '',
        ],
      ]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox, uiAlerts } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      uiPromptResponses: [
        { button: 'OK', text: 'existing.test, freshdomain.test' },
        { button: 'OK', text: 'EN' },
      ],
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>FreshDomain</title><body>contact@freshdomain.test</body></html>',
      }),
    });

    sandbox.promptProspectDomains();
    assert.strictEqual(uiAlerts.length, 1, 'Expected completion summary alert');
    const summaryText = uiAlerts[0].prompt;
    assert.strictEqual(
      summaryText.includes('Se agregaron 1'),
      true,
      `Alert must report 1 added prospect: ${summaryText}`
    );
    assert.strictEqual(
      summaryText.includes('Se omitieron 1 duplicados'),
      true,
      `Alert must report 1 skipped duplicate: ${summaryText}`
    );
    assert.strictEqual(
      summaryText.includes('existing.test'),
      true,
      `Alert must list skipped duplicate domain: ${summaryText}`
    );
    console.log(
      '  ✓ promptProspectDomains tracks res.duplicate and reports skipped duplicates in alert'
    );
  }

  // 23. Idempotent setupSheetTab() merge: single batched setValues(), selective refresh of READY/PENDING_REVIEW, terminal-row preservation, ui.alert() summary
  {
    const headers = [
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

    const catalogLeads = [];
    for (let i = 1; i <= 36; i++) {
      catalogLeads.push({
        company: i === 25 ? '=FORMULA_CO' : 'Lead ' + i,
        category: 'Updated Cat ' + i,
        email: i === 23 ? '' : 'lead' + i + '@sync.example',
        fallbackChannel: 'Updated Channel ' + i,
        fallbackUrl: 'https://www.lead' + i + '.example/contact',
        subject: 'Updated Subject ' + i,
        body: 'Updated Body ' + i,
      });
    }

    // Seed 23 existing leads with terminal, non-refreshable, and refreshable statuses
    const existingRows = [
      headers,
      [
        'SENT',
        'Lead 1',
        'Old Cat 1',
        'LEAD1@sync.example',
        'Old Ch',
        'https://old1.example',
        'Old Sub 1',
        'Old Body 1',
        '2026-01-01T00:00:00Z',
        'Sent ok',
      ],
      [
        'BOUNCED',
        'Lead 2',
        'Old Cat 2',
        'lead2@sync.example',
        'Old Ch',
        'https://old2.example',
        'Old Sub 2',
        'Old Body 2',
        '2026-01-02T00:00:00Z',
        'BOUNCED: 550',
      ],
      [
        'UNSUBSCRIBED',
        'Lead 3',
        'Old Cat 3',
        'lead3@sync.example',
        'Old Ch',
        'https://old3.example',
        'Old Sub 3',
        'Old Body 3',
        '',
        'Opted out',
      ],
      [
        'FALLBACK_SENT',
        'Lead 4',
        'Old Cat 4',
        'lead4@sync.example',
        'Old Ch',
        'https://old4.example',
        'Old Sub 4',
        'Old Body 4',
        '',
        'DM sent',
      ],
      [
        'SKIP',
        'Lead 5',
        'Old Cat 5',
        'lead5@sync.example',
        'Old Ch',
        'https://old5.example',
        'Old Sub 5',
        'Old Body 5',
        '',
        'Skipped dup',
      ],
      [
        'NEEDS_FALLBACK',
        'Lead 6',
        'Old Cat 6',
        'lead6@sync.example',
        'Old Ch',
        'https://old6.example',
        'Old Sub 6',
        'Old Body 6',
        '',
        'No email',
      ],
      [
        'ERROR',
        'Lead 7',
        'Old Cat 7',
        'lead7@sync.example',
        'Old Ch',
        'https://old7.example',
        'Old Sub 7',
        'Old Body 7',
        '',
        'Timeout',
      ],
    ];
    for (let i = 8; i <= 22; i++) {
      existingRows.push([
        i % 2 === 0 ? 'READY' : 'PENDING_REVIEW',
        'Lead ' + i,
        'Old Cat ' + i,
        'lead' + i + '@sync.example',
        'Old Ch',
        'https://old' + i + '.example',
        'Old Sub ' + i,
        'Old Body ' + i,
        '',
        '',
      ]);
    }
    // Lead 23 has blank email -> matched by normalized domain from fallbackUrl
    existingRows.push([
      'READY',
      'Lead 23',
      'Old Cat 23',
      '',
      'Old Ch',
      'https://lead23.example/old-form',
      'Old Sub 23',
      'Old Body 23',
      '',
      '',
    ]);

    const esSheet = createMockSheet('Outreach - Spanish', existingRows);
    const { sandbox, appendedRows, uiAlerts, flushEvents } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: { 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - Spanish',
      uiAvailable: true,
    });

    const syncRes = sandbox.setupSheetTab('Outreach - Spanish', catalogLeads);
    assert.strictEqual(syncRes.added, 13, 'Must append exactly 13 missing leads (36 - 23)');
    assert.strictEqual(
      syncRes.updated,
      16,
      'Must update 15 READY/PENDING_REVIEW email rows + 1 domain-matched READY row'
    );
    assert.strictEqual(syncRes.preserved, 7, 'Must preserve all 7 non-refreshable/terminal rows');
    assert.strictEqual(appendedRows.length, 0, 'Must NOT use per-row appendRow()');

    // Verify all 13 missing rows were appended in a single batched setValues() call
    const batchAppends = esSheet._setValuesCalls.filter(
      (c) => c.numRows === 13 && c.numCols === 13
    );
    assert.strictEqual(
      batchAppends.length,
      1,
      'Missing leads must be appended in a single batched setValues() call'
    );
    assert.strictEqual(esSheet.getLastRow(), 37, 'Sheet must have 1 header + 36 lead rows');

    // Verify formula sanitization on newly appended lead 25 (=FORMULA_CO -> '=FORMULA_CO)
    const lead25Row = esSheet._rows.find((r) => String(r[3]) === 'lead25@sync.example');
    assert.ok(lead25Row, 'Lead 25 must exist in sheet');
    assert.strictEqual(
      lead25Row[1],
      "'=FORMULA_CO",
      'Appended rows must be sanitized against formula injection'
    );

    // Verify all 7 terminal / non-refreshable rows remained completely untouched
    for (let idx = 1; idx <= 7; idx++) {
      const row = esSheet._rows[idx];
      assert.strictEqual(row[2], 'Old Cat ' + idx, `Preserved row ${idx} category must not change`);
      assert.strictEqual(row[6], 'Old Sub ' + idx, `Preserved row ${idx} subject must not change`);
      assert.strictEqual(row[7], 'Old Body ' + idx, `Preserved row ${idx} body must not change`);
    }

    // Verify READY (row 8) and PENDING_REVIEW (row 9) and domain-matched READY (row 23) were refreshed
    assert.strictEqual(esSheet._rows[8][0], 'READY');
    assert.strictEqual(esSheet._rows[8][2], 'Updated Cat 8');
    assert.strictEqual(esSheet._rows[8][6], 'Updated Subject 8');
    assert.strictEqual(esSheet._rows[8][7], 'Updated Body 8');

    assert.strictEqual(esSheet._rows[9][0], 'PENDING_REVIEW');
    assert.strictEqual(esSheet._rows[9][2], 'Updated Cat 9');
    assert.strictEqual(esSheet._rows[9][6], 'Updated Subject 9');

    assert.strictEqual(esSheet._rows[23][0], 'READY');
    assert.strictEqual(esSheet._rows[23][6], 'Updated Subject 23');

    assert.ok(flushEvents.length >= 1, 'setupSheetTab must flush spreadsheet');
    assert.strictEqual(
      uiAlerts.length,
      1,
      'setupSheetTab must show ui.alert() summary when UI is available'
    );
    assert.ok(uiAlerts[0].prompt.includes('Added: 13'));
    assert.ok(uiAlerts[0].prompt.includes('Updated (READY/PENDING_REVIEW): 16'));
    assert.ok(uiAlerts[0].prompt.includes('Preserved: 7'));

    // Re-running setupSheetTab immediately must be a no-op (added=0, updated=0, preserved=36)
    const secondRes = sandbox.setupSheetTab('Outreach - Spanish', catalogLeads);
    assert.strictEqual(secondRes.added, 0);
    assert.strictEqual(secondRes.updated, 0);
    assert.strictEqual(secondRes.preserved, 36);
    console.log(
      '  ✓ setupSheetTab idempotently merges leads in one batched setValues(), refreshes only READY/PENDING_REVIEW, preserves terminal rows, and alerts UI'
    );
  }

  // 24. batchSendActiveTabOutreach() flushes after every SENT/SKIP/ERROR write and rejects blank subject or body
  {
    const headers = [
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
    const enSheet = createMockSheet('Outreach - English', [
      headers,
      [
        'READY',
        'BlankSub',
        'Media',
        'blank-sub@guard.example',
        '',
        '',
        '   ',
        'Valid body',
        '',
        '',
      ],
      [
        'READY',
        'BlankBody',
        'Media',
        'blank-body@guard.example',
        '',
        '',
        'Valid subject',
        '\n\t  ',
        '',
        '',
      ],
      ['READY', 'BothBlank', 'Media', 'both-blank@guard.example', '', '', '', '', '', ''],
      [
        'READY',
        'Valid1',
        'Media',
        'valid1@guard.example',
        '',
        '',
        '  Hello 1  ',
        '  Body 1  ',
        '',
        '',
      ],
      ['READY', 'Valid2', 'Media', 'valid2@guard.example', '', '', 'Hello 2', 'Body 2', '', ''],
    ]);

    const { sandbox, sentEmails, flushEvents, uiAlerts } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
      uiAvailable: true,
    });

    const res = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(
      res.sent,
      2,
      'Only the 2 rows with non-blank subject and body should be sent'
    );
    assert.strictEqual(res.errors, 3, 'All 3 blank subject/body rows must be counted as errors');
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(sentEmails.length, 2);
    assert.strictEqual(sentEmails[0].subject, 'Hello 1', 'Subject must be trimmed before sending');
    assert.ok(
      sentEmails[0].body.startsWith('Body 1\n\n'),
      'Body must be trimmed before appending compliance footer'
    );
    assert.strictEqual(
      sentEmails[0].body,
      sentEmails[0].body.trim(),
      'Sent body must have no leading or trailing whitespace'
    );
    assert.ok(
      sentEmails[0].body.includes('123 Football Way, Suite 400, London EC1A 1BB, UK'),
      'Sent body must include configured physical postal address'
    );

    for (const [rowNum, expectedSnippet] of [
      [2, 'blank email subject'],
      [3, 'blank email body'],
      [4, 'blank email subject and body'],
    ]) {
      assert.strictEqual(enSheet.getRange(rowNum, 1).getValue(), 'ERROR');
      const note = String(enSheet.getRange(rowNum, 10).getValue()).toLowerCase();
      assert.ok(
        note.includes(expectedSnippet),
        `Row ${rowNum} note must explain blank guard failure: ${note}`
      );
    }

    // Centralized lock-release flushes (read-only init skips flush): 3 blank-guard error locks + 2*(SENDING+SENT) = 7 flushes
    assert.strictEqual(
      flushEvents.length,
      7,
      'Expected 1 flush per write-bearing withOutreachWriteLock_ release (3 blank errors + 2*(SENDING+SENT))'
    );
    assert.strictEqual(
      flushEvents[0].sentSoFar,
      0,
      'Pre-send blank-guard error flushes must occur before 1st send'
    );
    assert.strictEqual(
      flushEvents[4].sentSoFar,
      1,
      'First SENT flush must occur immediately after 1st send'
    );
    assert.strictEqual(
      flushEvents[5].sentSoFar,
      1,
      'Second SENDING claim flush must occur immediately before 2nd send'
    );
    assert.strictEqual(
      flushEvents[6].sentSoFar,
      2,
      'Second SENT flush must occur immediately after 2nd send'
    );

    // Verify ui.alert() summary shown when UI is available
    assert.strictEqual(uiAlerts.length, 1, 'Interactive batch send must show summary ui.alert()');
    assert.ok(uiAlerts[0].prompt.includes('Sent: 2'));
    assert.ok(uiAlerts[0].prompt.includes('Errors: 3'));
    console.log(
      '  ✓ batchSendActiveTabOutreach flushes immediately after every SENT/ERROR write, blocks blank subject/body, and displays ui.alert() summary'
    );
  }

  // 25. ScriptApp auto-resume trigger deduplication on time_limit and optional batch_cap, plus resumeBatchSendOutreach()
  {
    const headers = [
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

    // 25a: time_limit deletes pre-existing resume triggers (preserving unrelated triggers) and creates 1 trigger
    {
      let fakeNow = 500000;
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        ['READY', 'R1', 'Media', 'r1@resume.example', '', '', 'S1', 'B1', '', ''],
        ['READY', 'R2', 'Media', 'r2@resume.example', '', '', 'S2', 'B2', '', ''],
      ]);
      const { sandbox, activeTriggers, createdTriggers, deletedTriggers, propsMap, uiAlerts } =
        loadOutreachSandbox({
          apiToken: VALID_TOKEN,
          sheets: { 'Outreach - English': enSheet },
          activeSheetName: 'Outreach - English',
          remainingQuota: 100,
          uiAvailable: false,
          dateNow: () => fakeNow,
          gmailSendHandler: () => {
            fakeNow += 270000;
          },
          initialTriggers: [
            { id: 'old-resume-1', handler: 'resumeBatchSendOutreach' },
            { id: 'old-resume-2', handler: 'resumeBatchSendOutreach' },
            { id: 'bounce-cron', handler: 'detectAndMarkBounces' },
          ],
        });

      const res = sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.strictEqual(res.resumeScheduled, true);
      assert.strictEqual(
        uiAlerts.length,
        0,
        'Headless/trigger run must skip ui.alert() gracefully'
      );
      assert.strictEqual(deletedTriggers.length, 2, 'Both stale resume triggers must be deleted');
      assert.strictEqual(
        createdTriggers.length,
        1,
        'Exactly one new resume trigger must be created'
      );
      assert.strictEqual(createdTriggers[0].handler, 'resumeBatchSendOutreach');
      assert.strictEqual(createdTriggers[0].delayMs, 120000);
      assert.strictEqual(propsMap.OUTREACH_RESUME_TAB, 'Outreach - English');

      // Active triggers: 1 unrelated bounce trigger + 1 deduplicated resume trigger
      assert.strictEqual(activeTriggers.length, 2);
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
        1
      );
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'detectAndMarkBounces').length,
        1
      );

      // Now invoke resumeBatchSendOutreach() to finish remaining row and clean up trigger
      const resumeRes = sandbox.resumeBatchSendOutreach();
      assert.strictEqual(resumeRes.sent, 1);
      assert.strictEqual(resumeRes.stoppedReason, 'completed');
      assert.strictEqual(resumeRes.resumeScheduled, false);
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
        0,
        'Completed resume run must leave zero pending resume triggers'
      );
    }

    // 25b: batch_cap respects OUTREACH_AUTO_RESUME_BATCH_CAP (false by default, true schedules 24h trigger)
    {
      const makeSheet = () =>
        createMockSheet('Outreach - Spanish', [
          headers,
          ['READY', 'B1', 'Media', 'b1@cap.example', '', '', 'S1', 'B1', '', ''],
          ['READY', 'B2', 'Media', 'b2@cap.example', '', '', 'S2', 'B2', '', ''],
        ]);

      const defaultCap = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_BATCH_SEND_CAP: '1' },
        sheets: { 'Outreach - Spanish': makeSheet() },
        activeSheetName: 'Outreach - Spanish',
        remainingQuota: 100,
      });
      const rDefault = defaultCap.sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(rDefault.stoppedReason, 'batch_cap');
      assert.strictEqual(rDefault.resumeScheduled, false);
      assert.strictEqual(defaultCap.createdTriggers.length, 0);

      const enabledCap = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: {
          OUTREACH_BATCH_SEND_CAP: '1',
          OUTREACH_AUTO_RESUME_BATCH_CAP: 'true',
        },
        sheets: { 'Outreach - Spanish': makeSheet() },
        activeSheetName: 'Outreach - Spanish',
        remainingQuota: 100,
        initialTriggers: [{ id: 'stale-cap', handler: 'resumeBatchSendOutreach' }],
      });
      const rEnabled = enabledCap.sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(rEnabled.stoppedReason, 'batch_cap');
      assert.strictEqual(rEnabled.resumeScheduled, true);
      assert.strictEqual(enabledCap.deletedTriggers.length, 1);
      assert.strictEqual(enabledCap.createdTriggers.length, 1);
      assert.strictEqual(enabledCap.createdTriggers[0].delayMs, 24 * 60 * 60 * 1000);
      assert.strictEqual(
        enabledCap.activeTriggers.filter(
          (t) => t.getHandlerFunction() === 'resumeBatchSendOutreach'
        ).length,
        1
      );
    }
    console.log(
      '  ✓ ScriptApp auto-resume triggers deduplicate cleanly on time_limit/batch_cap and complete via resumeBatchSendOutreach()'
    );
  }

  // 26. ingest_verified_prospects & list_existing_domains: auth, cross-tab dedup, suppression, blocked prefixes, READY vs PENDING_REVIEW vs NEEDS_FALLBACK
  {
    const headers = [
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
    const enSheet = createMockSheet('Outreach - English', [
      headers,
      [
        'SENT',
        'Existing EN',
        'Sports Media / Web',
        'hello@existing-en.com',
        'Web Form',
        'https://existing-en.com',
        'S',
        'B',
        '',
        '',
      ],
      [
        'UNSUBSCRIBED',
        'Opted Out Org',
        'Sports Media / Web',
        'optout@suppressed.org',
        'Web Form',
        'https://suppressed.org',
        'S',
        'B',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      headers,
      [
        'READY',
        'Existente ES',
        'Medio Deportivo / Web',
        'hola@existente-es.es',
        'Web Form',
        'https://existente-es.es',
        'S',
        'B',
        '',
        '',
      ],
    ]);

    const { sandbox, appendedRows, lockEvents } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
    });

    // 26a: Unauthenticated ingest_verified_prospects fails closed
    const unauthRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'ingest_verified_prospects',
              token: 'wrong-token',
              prospects: [{ domain: 'fresh.com', email: 'partners@fresh.com', mxVerified: true }],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(unauthRes.status, 'unauthorized');
    assert.strictEqual(appendedRows.length, 0);

    // 26b: list_existing_domains returns domains and emails across both tabs
    const listRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'list_existing_domains',
              token: VALID_TOKEN,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(listRes.status, 'ok');
    assert.ok(listRes.domains.includes('existing-en.com'));
    assert.ok(listRes.domains.includes('existente-es.es'));
    assert.ok(listRes.emails.includes('optout@suppressed.org'));

    // 26c: Authenticated batch ingestion routes READY, PENDING_REVIEW, NEEDS_FALLBACK, and blocks dedup/suppressed/parked/invalid
    const ingestRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'ingest_verified_prospects',
              token: VALID_TOKEN,
              prospects: [
                {
                  domain: 'readyfooty.com',
                  company: 'Ready Footy',
                  email: 'partners@readyfooty.com',
                  mxVerified: true,
                  relevanceScore: 5,
                  isSpanish: false,
                  source: 'itunes_podcasts',
                },
                {
                  domain: 'lowscore.es',
                  company: 'Low Score',
                  email: 'hola@lowscore.es',
                  mxVerified: true,
                  relevanceScore: 1,
                  isSpanish: true,
                  source: 'wikidata_sparql',
                },
                {
                  domain: 'unverifiedmx.com',
                  company: 'Unverified MX',
                  email: 'info@unverifiedmx.com',
                  mxVerified: false,
                  relevanceScore: 4,
                  isSpanish: false,
                },
                {
                  domain: 'blockedprefix.com',
                  company: '=SUM(1,2)',
                  email: 'support@blockedprefix.com',
                  contactForm: 'https://blockedprefix.com/contact',
                  mxVerified: true,
                  relevanceScore: 6,
                  isSpanish: false,
                },
                {
                  domain: 'bare-no-contact.com',
                  company: 'Bare No Contact',
                  email: '',
                  mxVerified: false,
                  relevanceScore: 5,
                  isSpanish: false,
                },
                {
                  domain: 'existing-en.com',
                  company: 'Dup Cross Tab',
                  email: 'new@existing-en.com',
                  mxVerified: true,
                  relevanceScore: 5,
                  isSpanish: true,
                },
                {
                  domain: 'fresh-domain-suppressed-email.com',
                  company: 'Suppressed Email',
                  email: 'optout@suppressed.org',
                  mxVerified: true,
                  relevanceScore: 5,
                  isSpanish: false,
                },
                {
                  domain: 'mundomaldini.com',
                  company: 'Parked Domain',
                  email: 'contacto@mundomaldini.com',
                  mxVerified: true,
                  relevanceScore: 5,
                  isSpanish: true,
                },
                {
                  domain: '127.0.0.1',
                  company: 'SSRF Host',
                  email: 'a@b.com',
                  mxVerified: true,
                  relevanceScore: 5,
                  isSpanish: false,
                },
              ],
            }),
          },
        })
        .getContent()
    );

    assert.strictEqual(ingestRes.status, 'ok');
    assert.strictEqual(ingestRes.result.insertedReady, 1);
    assert.strictEqual(ingestRes.result.insertedPendingReview, 3);
    assert.strictEqual(ingestRes.result.insertedNeedsFallback, 0);
    assert.strictEqual(ingestRes.result.rejectedNoContact, 1);
    assert.strictEqual(ingestRes.result.skippedDuplicate, 1);
    assert.strictEqual(ingestRes.result.skippedSuppressed, 1);
    assert.strictEqual(ingestRes.result.rejectedInvalid, 2);
    assert.strictEqual(ingestRes.result.truncatedCount, 0);
    assert.strictEqual(ingestRes.result.truncated, false);

    // Rows must be written via batched setValues (one per tab), not per-row appendRow
    assert.strictEqual(
      appendedRows.length,
      0,
      'ingestVerifiedProspects must use setValues, not appendRow'
    );
    const enDataWrites = enSheet._setValuesCalls.filter((c) => c.startRow > 1);
    const esDataWrites = esSheet._setValuesCalls.filter((c) => c.startRow > 1);
    assert.strictEqual(
      enDataWrites.length,
      1,
      'EN tab should receive one batched data setValues call'
    );
    assert.strictEqual(
      esDataWrites.length,
      1,
      'ES tab should receive one batched data setValues call'
    );
    assert.strictEqual(enDataWrites[0].values.length, 3);
    assert.strictEqual(esDataWrites[0].values.length, 1);
    assert.strictEqual(
      enSheet._setDataValidationCalls.length,
      1,
      'EN tab should receive one batched setDataValidation call'
    );
    assert.strictEqual(enSheet._setDataValidationCalls[0].numRows, 3);
    assert.strictEqual(
      esSheet._setDataValidationCalls.length,
      1,
      'ES tab should receive one batched setDataValidation call'
    );
    assert.strictEqual(esSheet._setDataValidationCalls[0].numRows, 1);

    // LockService acquired and released
    assert.ok(lockEvents.some((e) => e.action === 'tryLock' && e.acquired === true));
    assert.ok(lockEvents.some((e) => e.action === 'releaseLock'));

    const readyRow = enSheet._rows.find((r) => r[3] === 'partners@readyfooty.com');
    assert.ok(readyRow);
    assert.strictEqual(readyRow.length, 13);
    assert.strictEqual(readyRow[0], 'READY');

    const lowScoreRow = esSheet._rows.find((r) => r[3] === 'hola@lowscore.es');
    assert.ok(lowScoreRow);
    assert.strictEqual(lowScoreRow.length, 13);
    assert.strictEqual(lowScoreRow[0], 'PENDING_REVIEW');

    const unverifiedRow = enSheet._rows.find((r) => r[3] === 'info@unverifiedmx.com');
    assert.ok(unverifiedRow);
    assert.strictEqual(unverifiedRow[0], 'PENDING_REVIEW');

    const blockedRow = enSheet._rows.find((r) => String(r[5] || '').includes('blockedprefix.com'));
    assert.ok(blockedRow);
    assert.strictEqual(blockedRow[0], 'PENDING_REVIEW');
    assert.strictEqual(
      blockedRow[3],
      '',
      'Blocked support@ prefix must not be saved as primary email'
    );
    assert.strictEqual(blockedRow[1], "'=SUM(1,2)", 'Formula company name must be sanitized');

    // 26d: Zero isDomainDuplicateAcrossTabs calls, truncatedCount reporting past MAX_INGEST_BATCH_SIZE, and LockService contention/release
    {
      const enBatchSheet = createMockSheet('Outreach - English', [headers]);
      const esBatchSheet = createMockSheet('Outreach - Spanish', [headers]);
      const { sandbox: batchSandbox, lockEvents: batchLockEvents } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': enBatchSheet,
          'Outreach - Spanish': esBatchSheet,
        },
      });

      let duplicateAcrossTabsCalls = 0;
      batchSandbox.isDomainDuplicateAcrossTabs = () => {
        duplicateAcrossTabsCalls++;
        throw new Error(
          'isDomainDuplicateAcrossTabs must not be called by ingestVerifiedProspects'
        );
      };

      const oversizedProspects = [];
      for (let i = 0; i < 105; i++) {
        oversizedProspects.push({
          domain: `club${i}.example`,
          company: `Club ${i}`,
          email: `partners@club${i}.example`,
          mxVerified: true,
          relevanceScore: 5,
          isSpanish: i % 2 === 1,
          source: 'batch_test',
        });
      }

      const batchSummary = batchSandbox.ingestVerifiedProspects(oversizedProspects, false);
      assert.strictEqual(
        duplicateAcrossTabsCalls,
        0,
        'Must perform zero isDomainDuplicateAcrossTabs calls'
      );
      assert.strictEqual(batchSummary.insertedReady, 100);
      assert.strictEqual(batchSummary.truncatedCount, 5);
      assert.strictEqual(batchSummary.truncated, true);
      const enBatchDataWrites = enBatchSheet._setValuesCalls.filter((c) => c.startRow > 1);
      const esBatchDataWrites = esBatchSheet._setValuesCalls.filter((c) => c.startRow > 1);
      assert.strictEqual(enBatchDataWrites.length, 1);
      assert.strictEqual(esBatchDataWrites.length, 1);
      assert.strictEqual(enBatchDataWrites[0].values.length, 50);
      assert.strictEqual(esBatchDataWrites[0].values.length, 50);
      assert.strictEqual(enBatchSheet._setDataValidationCalls.length, 1);
      assert.strictEqual(enBatchSheet._setDataValidationCalls[0].numRows, 50);
      assert.strictEqual(esBatchSheet._setDataValidationCalls.length, 1);
      assert.strictEqual(esBatchSheet._setDataValidationCalls[0].numRows, 50);
      assert.strictEqual(batchLockEvents.filter((e) => e.action === 'tryLock').length, 1);
      assert.strictEqual(batchLockEvents.filter((e) => e.action === 'releaseLock').length, 1);

      // Contended lock fails cleanly via doPost without writing rows
      const { sandbox: lockedSandbox, lockEvents: lockedEvents } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        lockAcquired: false,
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', [headers]),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
      });
      const lockedRes = JSON.parse(
        lockedSandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                action: 'ingest_verified_prospects',
                token: VALID_TOKEN,
                prospects: [
                  {
                    domain: 'contended.example',
                    company: 'Contended',
                    email: 'partners@contended.example',
                    mxVerified: true,
                    relevanceScore: 5,
                    isSpanish: false,
                  },
                ],
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(lockedRes.status, 'error');
      assert.strictEqual(lockedRes.code, 'locked');
      assert.strictEqual(lockedRes.retryable, true);
      assert.ok(lockedRes.message.toLowerCase().includes('lock'));
      const lockedTryEvents = lockedEvents.filter((e) => e.action === 'tryLock');
      assert.strictEqual(lockedTryEvents.length, 1);
      assert.strictEqual(
        lockedTryEvents[0].timeoutMs,
        15000,
        'ingestVerifiedProspects must wait up to INGEST_LOCK_WAIT_MS (15000ms) for script lock'
      );
      assert.strictEqual(lockedEvents.filter((e) => e.action === 'releaseLock').length, 0);
      assert.strictEqual(
        batchLockEvents.find((e) => e.action === 'tryLock').timeoutMs,
        15000,
        'ingestVerifiedProspects must call lock.tryLock(15000)'
      );
    }

    console.log(
      '  ✓ ingest_verified_prospects and list_existing_domains enforce auth, LockService, O(1) cross-tab dedup, batched setValues/validation, truncation reporting, and READY/PENDING_REVIEW/NEEDS_FALLBACK routing'
    );
  }

  // 27. runDailyOutreachPipeline(): monitor-first ordering, kill-switch, bounce circuit breaker, bilingual rotation, quota reserve, trigger installer
  {
    const headers = [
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

    // 27a: Kill-switch defaults to false -> runs replies & bounces monitor, sends 0 emails
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        ['READY', 'EN1', 'Media', 'en1@test.example', '', '', 'S1', 'B1', '', ''],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [
        headers,
        ['READY', 'ES1', 'Media', 'es1@test.example', '', '', 'S1', 'B1', '', ''],
      ]);
      const { sandbox, sentEmails, gmailQueries } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        remainingQuota: 100,
      });

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.autoSendEnabled, false);
      assert.strictEqual(res.stoppedReason, 'auto_send_disabled');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(sentEmails.length, 0);
      assert.ok(
        gmailQueries.length >= 2,
        'Monitor must still scan Gmail for replies/opt-outs and bounces when auto-send is disabled'
      );
    }

    // 27b: Bounce-rate circuit breaker pauses auto-send when hard bounce rate >= threshold
    {
      const enRows = [headers];
      for (let i = 1; i <= 8; i++) {
        enRows.push(['SENT', `S${i}`, 'Media', `s${i}@sent.example`, '', '', 'S', 'B', '', '']);
      }
      enRows.push(['BOUNCED', 'B1', 'Media', 'b1@bad.example', '', '', 'S', 'B', '', '']);
      enRows.push(['BOUNCED', 'B2', 'Media', 'b2@bad.example', '', '', 'S', 'B', '', '']);
      enRows.push(['READY', 'Next', 'Media', 'next@ok.example', '', '', 'S', 'B', '', '']);

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_BOUNCE_RATE_MAX_PCT: '10',
          OUTREACH_BOUNCE_MIN_SAMPLE: '10',
          OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
        },
        sheets: { 'Outreach - English': enSheet },
        remainingQuota: 100,
      });

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(res.circuitBreaker.tripped, true);
      assert.strictEqual(res.circuitBreaker.bounceRatePct, 20);
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(
        sentEmails.filter((e) => e.to === 'next@ok.example').length,
        0,
        'No cold outreach email may be sent when paused'
      );
    }

    // 27c: Bilingual rotation with daily cap & per-tab share + monitor runs BEFORE send
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        ['READY', 'EN1', 'Media', 'en1@ok.example', '', '', 'Sub EN1', 'Body EN1', '', ''],
        ['READY', 'EN2', 'Media', 'en2@ok.example', '', '', 'Sub EN2', 'Body EN2', '', ''],
        ['READY', 'EN3', 'Media', 'en3@ok.example', '', '', 'Sub EN3', 'Body EN3', '', ''],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [
        headers,
        ['READY', 'ES1', 'Media', 'es1@ok.example', '', '', 'Sub ES1', 'Body ES1', '', ''],
        ['READY', 'ES2', 'Media', 'es2@ok.example', '', '', 'Sub ES2', 'Body ES2', '', ''],
        ['READY', 'ES3', 'Media', 'es3@ok.example', '', '', 'Sub ES3', 'Body ES3', '', ''],
      ]);

      const callOrder = [];
      const { sandbox, sentEmails, flushEvents, sleepCalls, lockEvents } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '4',
          OUTREACH_PER_TAB_SHARE: '50',
          OUTREACH_QUOTA_RESERVE: '15',
        },
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        remainingQuota: 100,
        gmailSendHandler: (recipient) => {
          callOrder.push('send:' + recipient);
        },
      });

      const origScan = sandbox.scanRepliesAndOptOuts;
      const origBounces = sandbox.detectAndMarkBounces;
      sandbox.scanRepliesAndOptOuts = () => {
        callOrder.push('scanRepliesAndOptOuts');
        return origScan();
      };
      sandbox.detectAndMarkBounces = () => {
        callOrder.push('detectAndMarkBounces');
        return origBounces();
      };

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.sent, 4);
      assert.strictEqual(res.sentEn, 2);
      assert.strictEqual(res.sentEs, 2);
      assert.strictEqual(res.stoppedReason, 'daily_cap');
      assert.strictEqual(callOrder[0], 'scanRepliesAndOptOuts');
      assert.strictEqual(callOrder[1], 'detectAndMarkBounces');
      assert.ok(callOrder[2].startsWith('send:'));
      assert.strictEqual(sentEmails.length, 4);
      // 4 * (pre-send SENDING + post-send SENT) + 1 Outreach Status tab write = 9 lock-release flushes
      assert.strictEqual(flushEvents.length, 9);
      assert.strictEqual(sleepCalls.length, 3);
      assert.ok(lockEvents.some((e) => e.action === 'tryLock' && e.acquired));
      assert.ok(lockEvents.some((e) => e.action === 'releaseLock'));
    }

    // 27d: Stops cleanly when Gmail quota reserve is reached
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        ['READY', 'EN1', 'Media', 'en1@q.example', '', '', 'S1', 'B1', '', ''],
      ]);
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_QUOTA_RESERVE: '15',
        },
        sheets: { 'Outreach - English': enSheet },
        remainingQuota: 15,
      });

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.stoppedReason, 'quota_reserve');
      assert.strictEqual(sentEmails.length, 0);
    }

    // 27e: installDailyOutreachPipelineTrigger enforces single daily trigger ownership & onOpen wires menu item
    {
      const { sandbox, activeTriggers, createdTriggers, deletedTriggers, menuItems, uiAlerts } =
        loadOutreachSandbox({
          apiToken: VALID_TOKEN,
          uiAvailable: true,
          initialTriggers: [
            { id: 'old-pipe-1', handler: 'runDailyOutreachPipeline' },
            { id: 'old-monitor-1', handler: 'runDailyOutreachMonitor' },
            { id: 'unrelated-keep', handler: 'unrelatedHandler' },
          ],
        });

      sandbox.onOpen();
      const pipelineMenuItem = menuItems.find(
        (m) => m.fnName === 'installDailyOutreachPipelineTrigger'
      );
      const monitorMenuItem = menuItems.find(
        (m) => m.fnName === 'installDailyOutreachMonitorTrigger'
      );
      assert.ok(pipelineMenuItem, 'onOpen menu must expose installDailyOutreachPipelineTrigger');
      assert.ok(monitorMenuItem, 'onOpen menu must expose installDailyOutreachMonitorTrigger');
      assert.ok(
        /reemplaza/i.test(pipelineMenuItem.label) && /reemplaza/i.test(monitorMenuItem.label),
        'onOpen menu labels must indicate monitor-only and full pipeline modes are mutually exclusive'
      );

      const installRes = sandbox.installDailyOutreachPipelineTrigger();
      assert.strictEqual(installRes.installed, true);
      assert.strictEqual(installRes.handler, 'runDailyOutreachPipeline');
      assert.strictEqual(installRes.removedExisting, 2);
      assert.strictEqual(deletedTriggers.length, 2);
      assert.strictEqual(createdTriggers.length, 1);
      assert.strictEqual(createdTriggers[0].everyDays, 1);
      assert.strictEqual(createdTriggers[0].atHour, 9);
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'runDailyOutreachPipeline').length,
        1
      );
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'runDailyOutreachMonitor').length,
        0,
        'Installing pipeline trigger must delete any existing runDailyOutreachMonitor trigger'
      );
      assert.strictEqual(
        activeTriggers.filter((t) => t.getHandlerFunction() === 'unrelatedHandler').length,
        1,
        'Unrelated triggers must be preserved'
      );
      assert.ok(
        uiAlerts.some((a) => /mutually exclusive/i.test(a.prompt)),
        'Pipeline trigger confirmation alert must note mutual exclusivity'
      );
    }

    // 27f: Rolling 14-day bounce window ignores historical >14d BOUNCED rows and excludes FALLBACK_SENT
    {
      const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
      const oldTs = new Date(nowMs - 20 * 24 * 60 * 60 * 1000).toISOString();
      const recentTs = new Date(nowMs - 3 * 24 * 60 * 60 * 1000).toISOString();

      const enRows = [headers];
      for (let i = 1; i <= 20; i++) {
        enRows.push([
          'BOUNCED',
          `OldBounce${i}`,
          'Media',
          `old${i}@bounced.example`,
          '',
          '',
          'S',
          'B',
          oldTs,
          'BOUNCED',
        ]);
      }
      for (let i = 1; i <= 12; i++) {
        enRows.push([
          'SENT',
          `Recent${i}`,
          'Media',
          `recent${i}@ok.example`,
          '',
          '',
          'S',
          'B',
          recentTs,
          'Sent',
        ]);
      }
      const enSheet = createMockSheet('Outreach - English', enRows);

      const { sandbox } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: { 'Outreach - English': enSheet },
        dateNow: () => nowMs,
      });

      const cb1 = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(cb1.tripped, false, 'Historical >14d bounces must not trip breaker');
      assert.strictEqual(cb1.totalDispatched, 12);
      assert.strictEqual(cb1.bouncedCount, 0);
      assert.strictEqual(cb1.bounceRatePct, 0);
      assert.strictEqual(cb1.windowMode, 'rolling_days');
      assert.strictEqual(cb1.windowDays, 14);

      // Adding 50 FALLBACK_SENT rows (even with recent timestamps) must not change totalDispatched or bounceRatePct
      for (let i = 1; i <= 50; i++) {
        enSheet.appendRow([
          'FALLBACK_SENT',
          `Fallback${i}`,
          'Media',
          `fallback${i}@social.example`,
          'X',
          '@handle',
          'S',
          'B',
          recentTs,
          'DM sent',
        ]);
      }
      const cb2 = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(
        cb2.totalDispatched,
        12,
        'FALLBACK_SENT must be excluded from denominator'
      );
      assert.strictEqual(cb2.bounceRatePct, 0);
      assert.strictEqual(cb2.tripped, false);

      // Verify FALLBACK_SENT remains in SUPPRESSED_SEND_STATUSES for duplicate-send protection
      const suppressed = vm.runInContext('SUPPRESSED_SEND_STATUSES', sandbox);
      const emailDispatched = vm.runInContext('EMAIL_DISPATCHED_STATUSES', sandbox);
      assert.ok(
        suppressed.includes('FALLBACK_SENT'),
        'SUPPRESSED_SEND_STATUSES must keep FALLBACK_SENT'
      );
      assert.ok(
        !emailDispatched.includes('FALLBACK_SENT'),
        'EMAIL_DISPATCHED_STATUSES must exclude FALLBACK_SENT'
      );
    }

    // 27g: Untimestamped fallback uses latest OUTREACH_BOUNCE_WINDOW_MAX_ROWS dispatched email rows
    {
      const enRows = [headers];
      for (let i = 1; i <= 15; i++) {
        enRows.push(['BOUNCED', `OldB${i}`, 'Media', `ob${i}@x.example`, '', '', 'S', 'B', '', '']);
      }
      for (let i = 1; i <= 10; i++) {
        enRows.push(['SENT', `NewS${i}`, 'Media', `ns${i}@x.example`, '', '', 'S', 'B', '', '']);
      }
      for (let i = 1; i <= 50; i++) {
        enRows.push([
          'FALLBACK_SENT',
          `FB${i}`,
          'Media',
          `fb${i}@x.example`,
          'X',
          '@fb',
          'S',
          'B',
          '',
          '',
        ]);
      }
      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_BOUNCE_WINDOW_MAX_ROWS: '10' },
        sheets: { 'Outreach - English': enSheet },
      });

      const cb = sandbox.evaluateBounceCircuitBreaker(null, 0);
      assert.strictEqual(cb.windowMode, 'latest_rows');
      assert.strictEqual(
        cb.totalDispatched,
        10,
        'Fallback must cap at OUTREACH_BOUNCE_WINDOW_MAX_ROWS'
      );
      assert.strictEqual(cb.bouncedCount, 0, 'Latest 10 untimestamped email rows are all SENT');
      assert.strictEqual(cb.bounceRatePct, 0);
      assert.strictEqual(cb.tripped, false);
    }

    // 27h: 5 new hard bounces in Gmail during runDailyOutreachPipeline halt sending with reason: 'run_bounce_burst'
    {
      const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
      const recentTs = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();
      const enRows = [headers];
      // Add 100 healthy recent SENT rows so rate stays < 10%, isolating run_bounce_burst
      for (let i = 1; i <= 100; i++) {
        enRows.push([
          'SENT',
          `Healthy${i}`,
          'Media',
          `healthy${i}@ok.example`,
          '',
          '',
          'S',
          'B',
          recentTs,
          '',
        ]);
      }
      const burstEmails = [];
      for (let i = 1; i <= 5; i++) {
        const email = `burst${i}@bad.example`;
        burstEmails.push(email);
        enRows.push(['SENT', `Burst${i}`, 'Media', email, '', '', 'S', 'B', recentTs, '']);
      }
      enRows.push([
        'READY',
        'QueuedLead',
        'Media',
        'queued@ok.example',
        '',
        '',
        'Subj',
        'Body',
        '',
        '',
      ]);

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'true' },
        sheets: { 'Outreach - English': enSheet },
        dateNow: () => nowMs,
        gmailSearchHandler: (query) => {
          if (query.includes('to:me')) return [];
          return [
            {
              getMessages: () =>
                burstEmails.map((email) => ({
                  getHeader: (name) => {
                    if (name === 'Final-Recipient') return `rfc822; ${email}`;
                    if (name === 'Status') return '5.1.1';
                    return '';
                  },
                  getPlainBody: () => '550 5.1.1 User unknown',
                })),
            },
          ];
        },
      });

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.bounces.bounced, 5);
      assert.strictEqual(res.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(res.circuitBreaker.tripped, true);
      assert.strictEqual(res.circuitBreaker.runHardBounces, 5);
      assert.strictEqual(res.circuitBreaker.reason, 'run_bounce_burst');
      assert.strictEqual(res.sent, 0, 'Burst of 5 hard bounces must halt batch send');
      assert.strictEqual(
        sentEmails.filter((e) => !String(e.subject || '').includes('Bounce Circuit Breaker'))
          .length,
        0,
        'Burst of 5 hard bounces must send 0 cold outreach emails'
      );
    }

    // 27i: Elapsed time >= MAX_EXECUTION_MS during reply or bounce scan flushes sheet and skips sendDailyBilingualBatch with stoppedReason: 'time_limit'
    {
      for (const phase of ['replies', 'bounces']) {
        let fakeNow = 1000000;
        const enSheet = createMockSheet('Outreach - English', [
          headers,
          ['SENT', 'Partner1', 'Media', 'partner1@example.com', '', '', 'S', 'B', '', ''],
          ['READY', 'Queued1', 'Media', 'queued1@example.com', '', '', 'Subj', 'Body', '', ''],
        ]);

        const { sandbox, sentEmails, flushEvents } = loadOutreachSandbox({
          apiToken: VALID_TOKEN,
          scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'true' },
          sheets: { 'Outreach - English': enSheet },
          dateNow: () => fakeNow,
          gmailSearchHandler: (query) => {
            if (phase === 'replies' && query.includes('to:me')) {
              fakeNow += 270000;
              return [
                {
                  getMessages: () => [
                    {
                      getFrom: () => 'partner1@example.com',
                      getPlainBody: () => 'Please unsubscribe me.',
                    },
                  ],
                },
              ];
            }
            if (phase === 'bounces' && !query.includes('to:me')) {
              fakeNow += 270000;
              return [
                {
                  getMessages: () => [
                    {
                      getHeader: (name) =>
                        name === 'Final-Recipient' ? 'rfc822; partner1@example.com' : '',
                      getPlainBody: () => '550 5.1.1 User unknown',
                    },
                  ],
                },
              ];
            }
            return [];
          },
        });

        let batchCalled = false;
        const origBatch = sandbox.sendDailyBilingualBatch;
        sandbox.sendDailyBilingualBatch = (...args) => {
          batchCalled = true;
          return origBatch(...args);
        };

        const res = sandbox.runDailyOutreachPipeline();
        assert.strictEqual(
          res.stoppedReason,
          'time_limit',
          `Exceeding MAX_EXECUTION_MS during ${phase} scan must return stoppedReason: time_limit`
        );
        assert.strictEqual(
          batchCalled,
          false,
          `sendDailyBilingualBatch must be skipped when ${phase} scan exhausts execution budget`
        );
        assert.strictEqual(sentEmails.length, 0);
        assert.ok(
          flushEvents.length >= 1,
          `safeSpreadsheetFlush() must be called when ${phase} scan stops on MAX_EXECUTION_MS`
        );
      }
    }

    console.log(
      '  ✓ runDailyOutreachPipeline() enforces monitor-first ordering, kill-switch, rolling email-only circuit breaker, shared time budget, bilingual rotation, quota reserve, and single daily trigger ownership'
    );
  }

  // 28. dispatchInitialOutreachRow_ preserves sent status and suppressedRecipients on post-send Sheets writeback/flush failure
  {
    const headers = [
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

    // 28a: setValue throws on col 9 after send succeeds -> row NOT overwritten to ERROR, duplicate row skipped via suppressedRecipients
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'READY',
          'First Co',
          'Media',
          'dup-write-fail@example.com',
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
          'READY',
          'Dup Co',
          'Media',
          'DUP-WRITE-FAIL@EXAMPLE.COM',
          '',
          '',
          'Subj 2',
          'Body 2',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Next Co',
          'Media',
          'next-ok@example.com',
          '',
          '',
          'Subj 3',
          'Body 3',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      const origGetRange = enSheet.getRange;
      enSheet.getRange = (r, c, nr = 1, nc = 1) => {
        const range = origGetRange(r, c, nr, nc);
        if (r === 2 && c === 9) {
          return Object.assign({}, range, {
            setValue: () => {
              throw new Error('Sheets API transient write error on col 9');
            },
            setValues: () => {
              throw new Error('Sheets API transient write error on col 9');
            },
          });
        }
        return range;
      };

      const { sandbox, sentEmails, logMessages } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
      });

      const res = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(res.sent, 2, 'Both row 2 and row 4 must count as sent');
      assert.strictEqual(
        res.skipped,
        1,
        'Duplicate row 3 must be skipped via suppressedRecipients'
      );
      assert.strictEqual(res.errors, 0, 'Post-send writeback failure must not be counted as error');
      assert.strictEqual(
        sentEmails.length,
        2,
        'Duplicate recipient must NOT be emailed a second time'
      );
      assert.notStrictEqual(
        enSheet._rows[1][0],
        'ERROR',
        'Sent row must never be overwritten to ERROR on post-send writeback failure'
      );
      assert.strictEqual(enSheet._rows[1][0], 'SENT');
      assert.strictEqual(enSheet._rows[2][0], 'SKIP');
      assert.strictEqual(enSheet._rows[3][0], 'SENT');
      assert.ok(
        logMessages.some((m) => m.includes('Post-send sheet writeback failed')),
        'Post-send writeback error must be logged'
      );
    }

    // 28b: SpreadsheetApp.flush throws after send succeeds in sendDailyBilingualBatch -> returns sent, no ERROR, suppressedRecipients populated
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'READY',
          'Flush Fail Co',
          'Media',
          'flush-fail@example.com',
          '',
          '',
          'Subj F',
          'Body F',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Flush Fail Dup',
          'Media',
          'flush-fail@example.com',
          '',
          '',
          'Subj F2',
          'Body F2',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      let postSendFlushFailures = 2;
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
        flushHandler: ({ sentSoFar }) => {
          if (sentSoFar > 0 && postSendFlushFailures > 0) {
            postSendFlushFailures--;
            throw new Error('SpreadsheetApp.flush transient timeout');
          }
        },
      });

      const res = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(res.sent, 1, 'First send must still return sent outcome on flush error');
      assert.strictEqual(res.skipped, 1, 'Duplicate row must be skipped via suppressedRecipients');
      assert.strictEqual(res.errors, 0);
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(
        enSheet._rows[1][0],
        'SENT',
        'Row must remain SENT and never be overwritten to ERROR'
      );
      assert.strictEqual(enSheet._rows[2][0], 'SKIP');
    }

    // 28c: Pre-send Gmail failure (emailSent === false) still marks row ERROR and does not suppress recipient
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'READY',
          'Gmail Fail Co',
          'Media',
          'gmail-fail@example.com',
          '',
          '',
          'Subj G',
          'Body G',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
        gmailSendHandler: () => {
          throw new Error('Gmail quota or SMTP rejection before send');
        },
      });

      const res = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.errors, 1);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][0],
        'ERROR',
        'Pre-send Gmail failure must still mark row ERROR'
      );
    }

    console.log(
      '  ✓ dispatchInitialOutreachRow_ preserves sent outcome and suppressedRecipients when post-send Sheets writeback or flush fails'
    );
  }

  // 29. Stale-claim verification timeout returns clean time_limit without TypeError and preserves pipeline fallback refresh
  {
    const headers = [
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

    // 29a: sendDailyBilingualBatch with stale SENDING claim when MAX_EXECUTION_MS expires before first verification
    {
      let fakeNow = 1000000;
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'SENDING',
          'Stale Co',
          'Media',
          'stale@example.com',
          '',
          '',
          'Stale Subj',
          'Stale Body',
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
          'ready@example.com',
          '',
          '',
          'Ready Subj',
          'Ready Body',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      let gmailSearchCalls = 0;
      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
        dateNow: () => fakeNow,
        remainingQuota: 88,
        gmailSearchHandler: () => {
          gmailSearchCalls++;
          return [];
        },
      });

      let writeLockCalls = 0;
      const origWriteLock = sandbox.withOutreachWriteLock_;
      sandbox.withOutreachWriteLock_ = (...args) => {
        writeLockCalls++;
        const res = origWriteLock(...args);
        // Exhaust execution budget immediately after initial locked read returns staleClaims
        if (writeLockCalls === 1) {
          fakeNow += 270000;
        }
        return res;
      };

      const res = sandbox.sendDailyBilingualBatch(fakeNow);
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.remainingQuota, 88);
      assert.strictEqual(
        writeLockCalls,
        1,
        'sendDailyBilingualBatch must not re-acquire write lock when verification returns [] at MAX_EXECUTION_MS'
      );
      assert.strictEqual(
        gmailSearchCalls,
        0,
        'Gmail search must not run when budget is already exhausted'
      );
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(enSheet._rows[1][0], 'SENDING', 'Unverified stale claim remains SENDING');
      assert.strictEqual(enSheet._rows[2][0], 'READY', 'Queued READY row remains unsent');
    }

    // 29b: sendDailyBilingualBatch with 2 stale SENDING claims when MAX_EXECUTION_MS expires after partial verification
    {
      let fakeNow = 2000000;
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'SENDING',
          'Stale One',
          'Media',
          'stale1@example.com',
          '',
          '',
          'Stale Subj 1',
          'Body 1',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'SENDING',
          'Stale Two',
          'Media',
          'stale2@example.com',
          '',
          '',
          'Stale Subj 2',
          'Body 2',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Ready After Stale',
          'Media',
          'ready-after@example.com',
          '',
          '',
          'Ready Subj',
          'Ready Body',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
        dateNow: () => fakeNow,
        gmailSearchHandler: (query) => {
          if (query.includes('stale1@example.com')) {
            // Advance clock past MAX_EXECUTION_MS after verifying the first claim
            fakeNow += 270000;
            return [
              {
                getId: () => 'thread-stale-1',
                getMessages: () => [
                  {
                    isDraft: () => false,
                    getFrom: () => 'alex@playmaker.best',
                    getTo: () => 'stale1@example.com',
                    getSubject: () => 'Stale Subj 1',
                    getDate: () => new Date(2000000),
                  },
                ],
              },
            ];
          }
          return [];
        },
      });

      const res = sandbox.sendDailyBilingualBatch(fakeNow);
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][0],
        'SENT',
        'Partially verified first stale claim must be persisted as SENT'
      );
      assert.strictEqual(
        enSheet._rows[2][0],
        'SENDING',
        'Second unverified stale claim must remain SENDING'
      );
      assert.strictEqual(enSheet._rows[3][0], 'READY', 'READY row must remain unsent on timeout');
    }

    // 29c: sendDailyBilingualBatch with non-timeout empty verifiedStaleClaims does not re-scan or throw TypeError
    {
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'SENDING',
          'Stale Ignored',
          'Media',
          'stale-empty@example.com',
          '',
          '',
          'Stale Subj',
          'Body',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Ready Proceeds',
          'Media',
          'ready-ok@example.com',
          '',
          '',
          'Ready Subj',
          'Ready Body',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
      });
      sandbox.verifyStaleOutreachClaimsAgainstGmail_ = () => [];

      const res = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(res.sent, 1, 'Non-timeout empty verifiedStaleClaims must proceed to send');
      assert.strictEqual(res.stoppedReason, 'completed');
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(enSheet._rows[2][0], 'SENT');
    }

    // 29d: sendDueFollowUps with stale FOLLOWUP_SENDING claim when MAX_EXECUTION_MS expires before first verification
    {
      let fakeNow = 3000000;
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'SENT',
          'Stale FollowUp Co',
          'Media',
          'stale-fu@example.com',
          '',
          '',
          'Orig Subj',
          'Orig Body',
          '2026-01-01T00:00:00.000Z',
          '',
          'thread-fu-stale-1',
          'FOLLOWUP_SENDING',
          '2026-01-08',
        ],
      ]);

      let getThreadCalls = 0;
      const { sandbox, sentEmails, uiAlerts } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
        dateNow: () => fakeNow,
        remainingQuota: 77,
        uiAvailable: true,
      });
      sandbox.GmailApp.getThreadById = () => {
        getThreadCalls++;
        return null;
      };

      let writeLockCalls = 0;
      const origWriteLock = sandbox.withOutreachWriteLock_;
      sandbox.withOutreachWriteLock_ = (...args) => {
        writeLockCalls++;
        const res = origWriteLock(...args);
        if (writeLockCalls === 1) {
          fakeNow += 270000;
        }
        return res;
      };

      const res = sandbox.sendDueFollowUps({
        startTimeMs: fakeNow,
        bypassGate: false,
        showAlert: true,
      });
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.remainingQuota, 77);
      assert.strictEqual(
        writeLockCalls,
        1,
        'sendDueFollowUps must not re-acquire write lock when verification returns [] at MAX_EXECUTION_MS'
      );
      assert.strictEqual(getThreadCalls, 0);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(enSheet._rows[1][11], 'FOLLOWUP_SENDING');
      assert.strictEqual(uiAlerts.length, 1);
      assert.ok(uiAlerts[0].prompt.includes('Stopped: time_limit'));
    }

    // 29e: sendDueFollowUps with 2 stale FOLLOWUP_SENDING claims when MAX_EXECUTION_MS expires after partial verification
    {
      let fakeNow = Date.UTC(2026, 5, 10, 12, 0, 0);
      const enSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'SENT',
          'Stale FU 1',
          'Media',
          'stale-fu-1@example.com',
          '',
          '',
          'Subj 1',
          'Body 1',
          '2026-06-01T00:00:00.000Z',
          '',
          'thread-fu-1',
          'FOLLOWUP_SENDING',
          '2026-06-08',
        ],
        [
          'SENT',
          'Stale FU 2',
          'Media',
          'stale-fu-2@example.com',
          '',
          '',
          'Subj 2',
          'Body 2',
          '2026-06-01T00:00:00.000Z',
          '',
          'thread-fu-2',
          'FOLLOWUP_SENDING',
          '2026-06-08',
        ],
        [
          'SENT',
          'Due FU Row',
          'Media',
          'due-fu@example.com',
          '',
          '',
          'Due Subj',
          'Due Body',
          '2026-06-01T00:00:00.000Z',
          '',
          'thread-fu-due',
          1,
          '2026-06-08',
        ],
      ]);

      const { sandbox, sentEmails } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
        },
        dateNow: () => fakeNow,
      });
      sandbox.GmailApp.getThreadById = (threadId) => {
        if (threadId === 'thread-fu-1') {
          fakeNow += 270000;
          return {
            getMessages: () => [
              { isDraft: () => false, getFrom: () => 'alex@playmaker.best' },
              { isDraft: () => false, getFrom: () => 'alex@playmaker.best' },
            ],
          };
        }
        return null;
      };

      const res = sandbox.sendDueFollowUps({
        startTimeMs: fakeNow,
        bypassGate: false,
        showAlert: false,
      });
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][11],
        2,
        'Partially verified first FOLLOWUP_SENDING claim must be promoted to stage 2'
      );
      assert.strictEqual(
        enSheet._rows[2][11],
        'FOLLOWUP_SENDING',
        'Second unverified FOLLOWUP_SENDING claim must remain untouched'
      );
      assert.strictEqual(
        enSheet._rows[3][11],
        1,
        'Due stage-1 follow-up must remain unsent on timeout'
      );
    }

    // 29f: runDailyOutreachPipeline catches time_limit during stale-claim verification without TypeError and runs maybeRefreshFallbackQueueForPipeline_
    {
      for (const targetPhase of ['followup', 'daily_batch']) {
        let fakeNow = Date.UTC(2026, 5, 10, 12, 0, 0);
        const enSheet = createMockSheet('Outreach - English', [
          headers,
          targetPhase === 'followup'
            ? [
                'SENT',
                'Pipeline Stale FU',
                'Media',
                'pipe-stale-fu@example.com',
                '',
                '',
                'Subj',
                'Body',
                '2026-06-01T00:00:00.000Z',
                '',
                'thread-pipe-fu',
                'FOLLOWUP_SENDING',
                '2026-06-08',
              ]
            : [
                'SENDING',
                'Pipeline Stale Send',
                'Media',
                'pipe-stale-send@example.com',
                '',
                '',
                'Subj',
                'Body',
                '',
                '',
                '',
                '',
                '',
              ],
        ]);

        const { sandbox, sentEmails } = loadOutreachSandbox({
          apiToken: VALID_TOKEN,
          scriptProperties: {
            OUTREACH_AUTO_SEND_ENABLED: 'true',
            OUTREACH_FOLLOWUP_ENABLED: targetPhase === 'followup' ? 'true' : 'false',
          },
          sheets: {
            'Outreach - English': enSheet,
            'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
          },
          dateNow: () => fakeNow,
        });

        let fallbackRefreshCalls = 0;
        const origRefresh = sandbox.maybeRefreshFallbackQueueForPipeline_;
        sandbox.maybeRefreshFallbackQueueForPipeline_ = (...args) => {
          fallbackRefreshCalls++;
          return origRefresh(...args);
        };

        const origVerify = sandbox.verifyStaleOutreachClaimsAgainstGmail_;
        sandbox.verifyStaleOutreachClaimsAgainstGmail_ = (claims, opts) => {
          // Simulate execution budget expiring right as stale-claim verification begins
          fakeNow += 270000;
          return origVerify(claims, opts);
        };

        const res = sandbox.runDailyOutreachPipeline();
        assert.strictEqual(
          res.stoppedReason,
          'time_limit',
          `runDailyOutreachPipeline (${targetPhase}) must return clean time_limit stop`
        );
        assert.strictEqual(res.sent, 0);
        assert.strictEqual(sentEmails.length, 0);
        assert.strictEqual(
          fallbackRefreshCalls,
          1,
          `maybeRefreshFallbackQueueForPipeline_ must still execute when ${targetPhase} times out during stale-claim verification`
        );
      }
    }

    console.log(
      '  ✓ Stale-claim verification timeout returns clean time_limit in sendDailyBilingualBatch, sendDueFollowUps, and runDailyOutreachPipeline without TypeError'
    );
  }

  console.log('\n✅ All GAS outreach security tests passed!');
}

runTests();
