'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const CODE_PATH = path.join(REPO_ROOT, 'gas_outreach', 'Code.js');
const VALID_TOKEN = 'test-outreach-token-guards-1234567890';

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
  'Thread ID',
  'Follow-Up Stage',
  'Next Action Date',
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
      setValues(values) {
        for (let r = 0; r < values.length; r++) {
          const targetRowIdx = startRow - 1 + r;
          while (rows.length <= targetRowIdx) rows.push([]);
          for (let c = 0; c < values[r].length; c++) {
            const targetColIdx = startCol - 1 + c;
            while (rows[targetRowIdx].length <= targetColIdx) rows[targetRowIdx].push('');
            rows[targetRowIdx][targetColIdx] = values[r][c];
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
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _rows: rows,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    appendRow: (row) => {
      rows.push([...row]);
    },
    deleteRow: (rowIndex) => {
      if (rowIndex >= 1 && rowIndex <= rows.length) {
        rows.splice(rowIndex - 1, 1);
      }
    },
    clearContents: () => {
      rows.length = 0;
    },
    setFrozenRows: () => {},
    setColumnWidth: () => {},
  };
}

function loadSandbox({
  sheets = {},
  activeSheetName = 'Outreach - English',
  scriptProperties = {},
  urlFetchHandler = null,
  nowFn = null,
  uiAvailable = true,
  uiPromptResponses = [],
  initialTriggers = [],
  createTriggerError = null,
  remainingQuota = 100,
  sendEmailError = null,
  createDraftHandler = null,
  activeUserEmail = 'ops@playmaker.best',
} = {}) {
  const code = fs.readFileSync(CODE_PATH, 'utf8');
  const fetchCalls = [];
  const lockCalls = [];
  const uiAlerts = [];
  const logMessages = [];
  const sentEmails = [];
  const triggerEvents = [];
  let promptIdx = 0;
  let triggerCounter = 1;

  const activeTriggers = initialTriggers.map((t, idx) => ({
    id: t.id || 'init-' + idx,
    handler: t.handler,
    getHandlerFunction() {
      return this.handler;
    },
  }));

  const propsMap = Object.assign(
    {
      OUTREACH_API_TOKEN: VALID_TOKEN,
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, London',
    },
    scriptProperties
  );

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    },
    getActiveSheet: () => sheets[activeSheetName] || null,
  };

  const mockUi = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    prompt: () => {
      const next = uiPromptResponses[promptIdx++] || { button: 'CANCEL', text: '' };
      return {
        getSelectedButton: () => next.button,
        getResponseText: () => next.text,
      };
    },
    alert: (title, prompt, buttons) => {
      uiAlerts.push({ title, prompt, buttons });
      return 'OK';
    },
  };

  const RealDate = Date;
  const MockDate = function (...args) {
    if (args.length === 0 && typeof nowFn === 'function') {
      return new RealDate(nowFn());
    }
    return new RealDate(...args);
  };
  MockDate.prototype = RealDate.prototype;
  MockDate.UTC = RealDate.UTC;
  MockDate.parse = RealDate.parse;
  MockDate.now = () => (typeof nowFn === 'function' ? nowFn() : RealDate.now());

  const sandbox = {
    Date: MockDate,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: {
      log: (msg) => logMessages.push(String(msg)),
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeUserEmail }),
      getEffectiveUser: () => ({ getEmail: () => activeUserEmail }),
      getScriptTimeZone: () => 'UTC',
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(propsMap, k) ? propsMap[k] : null,
        setProperty: (k, v) => {
          propsMap[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsMap[k];
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      flush: () => {},
      getUi: () => {
        if (!uiAvailable) throw new Error('UI unavailable');
        return mockUi;
      },
      newDataValidation: () => ({
        requireValueInList: () => ({
          build: () => ({}),
        }),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (waitMs) => {
          lockCalls.push({ op: 'tryLock', waitMs });
          return true;
        },
        releaseLock: () => {
          lockCalls.push({ op: 'releaseLock' });
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        if (typeof urlFetchHandler === 'function') {
          return urlFetchHandler(url, opts, fetchCalls.length);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><title>Test</title><body></body></html>',
        };
      },
    },
    MailApp: {
      getRemainingDailyQuota: () => remainingQuota,
    },
    GmailApp: {
      sendEmail: (to, subject, body, opts) => {
        if (sendEmailError) {
          throw sendEmailError;
        }
        sentEmails.push({ to, subject, body, opts });
      },
      createDraft: (recipient, subject, body, opts) => {
        if (typeof createDraftHandler === 'function') {
          return createDraftHandler(recipient, subject, body, opts);
        }
        return {
          send: () => ({
            getThread: () => ({ getId: () => 'thread-default-1' }),
          }),
          deleteDraft: () => {},
        };
      },
    },
    ScriptApp: {
      WeekDay: { MONDAY: 'MONDAY' },
      getProjectTriggers: () => [...activeTriggers],
      deleteTrigger: (trigger) => {
        triggerEvents.push({ op: 'delete', id: trigger.id, handler: trigger.getHandlerFunction() });
        const idx = activeTriggers.indexOf(trigger);
        if (idx !== -1) {
          activeTriggers.splice(idx, 1);
        }
      },
      newTrigger: (handlerName) => {
        const builder = {
          timeBased: () => builder,
          everyDays: () => builder,
          everyWeeks: () => builder,
          onWeekDay: () => builder,
          atHour: () => builder,
          after: () => builder,
          create: () => {
            triggerEvents.push({ op: 'create', handler: handlerName });
            if (createTriggerError) {
              throw createTriggerError;
            }
            const created = {
              id: 'created-' + triggerCounter++,
              handler: handlerName,
              getHandlerFunction() {
                return this.handler;
              },
            };
            activeTriggers.push(created);
            return created;
          },
        };
        return builder;
      },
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
        getContent() {
          return this._text;
        },
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  return {
    sandbox,
    fetchCalls,
    lockCalls,
    uiAlerts,
    logMessages,
    sentEmails,
    activeTriggers,
    triggerEvents,
  };
}

function runTests() {
  console.log('=== Testing GAS Outreach Timeout, Trigger, Quota & Draft Cleanup Guards ===');

  // 1. fetchWithBoundedSameSiteRedirects stops before initial fetch and before redirect hops when MAX_EXECUTION_MS elapses
  {
    let now = 1_000_000;
    const { sandbox, fetchCalls } = loadSandbox({
      nowFn: () => now,
      urlFetchHandler: () => {
        // First hop returns a same-site 301 redirect and advances the clock past MAX_EXECUTION_MS
        now += 270_000;
        return {
          getResponseCode: () => 301,
          getHeaders: () => ({ Location: 'https://www.slowsite.example/next' }),
          getContentText: () => '',
        };
      },
    });

    // 1a. Already expired before hop 0 -> 0 UrlFetchApp.fetch calls
    const immediateTimeout = sandbox.fetchWithBoundedSameSiteRedirects(
      'https://slowsite.example',
      'slowsite.example',
      {},
      3,
      now - 270_000
    );
    assert.strictEqual(immediateTimeout.abortedReason, 'time_limit');
    assert.strictEqual(immediateTimeout.response, null);
    assert.strictEqual(immediateTimeout.hops, 0);
    assert.strictEqual(fetchCalls.length, 0, 'Must not call UrlFetchApp.fetch after time limit');

    // 1b. Expires after hop 0 redirect -> stops before hop 1 (only 1 UrlFetchApp.fetch call)
    const startMs = now;
    const midRedirectTimeout = sandbox.fetchWithBoundedSameSiteRedirects(
      'https://slowsite.example',
      'slowsite.example',
      {},
      3,
      startMs
    );
    assert.strictEqual(midRedirectTimeout.abortedReason, 'time_limit');
    assert.strictEqual(midRedirectTimeout.response, null);
    assert.strictEqual(midRedirectTimeout.hops, 1);
    assert.strictEqual(
      fetchCalls.length,
      1,
      'Must halt redirect loop once MAX_EXECUTION_MS elapses'
    );

    console.log(
      '  ✓ fetchWithBoundedSameSiteRedirects enforces MAX_EXECUTION_MS before hop 0 and redirect hops'
    );
  }

  // 2. prospectAndAddDomain enforces MAX_EXECUTION_MS before homepage, HTTP fallback, and contact subpages
  {
    // 2a. Stops before HTTP fallback when HTTPS throws and clock hits MAX_EXECUTION_MS
    let now = 2_000_000;
    const enSheet1 = createMockSheet('Outreach - English', [HEADERS]);
    const esSheet1 = createMockSheet('Outreach - Spanish', [HEADERS]);
    const env1 = loadSandbox({
      sheets: { 'Outreach - English': enSheet1, 'Outreach - Spanish': esSheet1 },
      nowFn: () => now,
      urlFetchHandler: (url) => {
        now += 270_000;
        throw new Error('SSL timeout on ' + url);
      },
    });
    const resFallback = env1.sandbox.prospectAndAddDomain('slowhttps.example', false, now);
    assert.strictEqual(resFallback.success, false);
    assert.strictEqual(resFallback.timedOut, true);
    assert.strictEqual(resFallback.reason, 'time_limit');
    assert.strictEqual(env1.fetchCalls.length, 1, 'Must not attempt HTTP fallback after timeout');
    assert.strictEqual(env1.fetchCalls[0].url, 'https://slowhttps.example');
    assert.strictEqual(enSheet1._rows.length, 1, 'Timed-out domain must not append incomplete row');
    assert.strictEqual(env1.lockCalls.length, 0, 'Timed-out domain must not acquire write lock');

    // 2b. Stops before contact subpages once MAX_EXECUTION_MS elapses during scraping
    now = 3_000_000;
    const enSheet2 = createMockSheet('Outreach - English', [HEADERS]);
    const esSheet2 = createMockSheet('Outreach - Spanish', [HEADERS]);
    const env2 = loadSandbox({
      sheets: { 'Outreach - English': enSheet2, 'Outreach - Spanish': esSheet2 },
      nowFn: () => now,
      urlFetchHandler: (url) => {
        if (url === 'https://slowsub.example') {
          now += 200_000;
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () => '<html><title>SlowSub</title><body>No email here</body></html>',
          };
        }
        // First subpage pushes elapsed time past MAX_EXECUTION_MS (200k + 80k >= 270k)
        now += 80_000;
        return {
          getResponseCode: () => 404,
          getHeaders: () => ({}),
          getContentText: () => '',
        };
      },
    });
    const resSub = env2.sandbox.prospectAndAddDomain('slowsub.example', false, now);
    assert.strictEqual(resSub.success, false);
    assert.strictEqual(resSub.timedOut, true);
    assert.strictEqual(resSub.reason, 'time_limit');
    assert.strictEqual(
      env2.fetchCalls.length,
      2,
      'Must fetch homepage + 1 subpage and stop before remaining subpages'
    );
    assert.strictEqual(enSheet2._rows.length, 1, 'Must not append row after subpage timeout');

    console.log(
      '  ✓ prospectAndAddDomain enforces MAX_EXECUTION_MS before HTTP fallback and contact subpages'
    );
  }

  // 3. promptProspectDomains stops cleanly when MAX_EXECUTION_MS elapses and reports skipped domains
  {
    let now = 4_000_000;
    const enSheet = createMockSheet('Outreach - English', [HEADERS]);
    const esSheet = createMockSheet('Outreach - Spanish', [HEADERS]);
    const { sandbox, fetchCalls, uiAlerts } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      nowFn: () => now,
      uiPromptResponses: [
        { button: 'OK', text: 'fastone.example, slowtwo.example, slowthree.example' },
        { button: 'OK', text: 'EN' },
      ],
      urlFetchHandler: (url) => {
        // Processing fastone.example takes 275s, exhausting budget before slowtwo.example
        now += 275_000;
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>FastOne</title><body>contact@fastone.example</body></html>',
        };
      },
    });

    const summary = sandbox.promptProspectDomains();
    assert.strictEqual(summary.addedCount, 1);
    assert.strictEqual(summary.timedOut, true);
    assert.deepStrictEqual(Array.from(summary.skippedTimeoutDomains), [
      'slowtwo.example',
      'slowthree.example',
    ]);
    assert.strictEqual(fetchCalls.length, 1, 'Must stop before fetching slowtwo.example');
    assert.strictEqual(enSheet._rows.length, 2, 'Already-added domain row must be preserved');
    assert.strictEqual(uiAlerts.length, 1);
    const alertText = uiAlerts[0].prompt;
    assert.ok(alertText.includes('Se agregaron 1'), `Alert must report 1 added: ${alertText}`);
    assert.ok(
      alertText.includes('2 dominios sin procesar'),
      `Alert must report count of skipped domains: ${alertText}`
    );
    assert.ok(
      alertText.includes('slowtwo.example'),
      `Alert must list slowtwo.example: ${alertText}`
    );
    assert.ok(
      alertText.includes('slowthree.example'),
      `Alert must list slowthree.example: ${alertText}`
    );

    // 3b. Mid-domain timeout during domain 2 subpages stops cleanly and lists domains 2 and 3
    let nowMid = 4_500_000;
    const enSheetMid = createMockSheet('Outreach - English', [HEADERS]);
    const esSheetMid = createMockSheet('Outreach - Spanish', [HEADERS]);
    const midEnv = loadSandbox({
      sheets: { 'Outreach - English': enSheetMid, 'Outreach - Spanish': esSheetMid },
      nowFn: () => nowMid,
      uiPromptResponses: [
        { button: 'OK', text: 'quick.example, stalling.example, unreached.example' },
        { button: 'OK', text: 'EN' },
      ],
      urlFetchHandler: (url) => {
        if (url.includes('quick.example')) {
          nowMid += 10_000;
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>Quick</title><body>hello@quick.example</body></html>',
          };
        }
        // stalling.example homepage has no email and exhausts remaining budget before subpages
        nowMid += 265_000;
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><title>Stalling</title><body>No email</body></html>',
        };
      },
    });
    const midSummary = midEnv.sandbox.promptProspectDomains();
    assert.strictEqual(midSummary.addedCount, 1);
    assert.strictEqual(midSummary.timedOut, true);
    assert.deepStrictEqual(Array.from(midSummary.skippedTimeoutDomains), [
      'stalling.example',
      'unreached.example',
    ]);
    assert.strictEqual(midEnv.fetchCalls.length, 2, 'Must stop before stalling.example subpages');
    assert.strictEqual(enSheetMid._rows.length, 2, 'Only quick.example row must be appended');
    assert.ok(midEnv.uiAlerts[0].prompt.includes('stalling.example'));
    assert.ok(midEnv.uiAlerts[0].prompt.includes('unreached.example'));

    console.log(
      '  ✓ promptProspectDomains halts at MAX_EXECUTION_MS, preserves added rows, and lists skipped domains'
    );
  }

  // 4. doPost action=prospect_domain tracks startTimeMs and returns structured timeout JSON
  {
    let now = 5_000_000;
    const enSheet = createMockSheet('Outreach - English', [HEADERS]);
    const esSheet = createMockSheet('Outreach - Spanish', [HEADERS]);
    const { sandbox, fetchCalls } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      nowFn: () => now,
      urlFetchHandler: () => {
        now += 270_000;
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><title>SlowWebhook</title><body>No email</body></html>',
        };
      },
    });

    const resp = sandbox.doPost({
      parameter: {},
      postData: {
        contents: JSON.stringify({
          token: VALID_TOKEN,
          action: 'prospect_domain',
          domain: 'slowwebhook.example',
          isSpanish: false,
        }),
      },
    });
    const parsed = JSON.parse(resp.getContent());
    assert.strictEqual(parsed.status, 'timeout');
    assert.strictEqual(parsed.action, 'prospect_domain');
    assert.strictEqual(parsed.timedOut, true);
    assert.strictEqual(parsed.reason, 'time_limit');
    assert.strictEqual(parsed.result.timedOut, true);
    assert.strictEqual(parsed.result.domain, 'slowwebhook.example');
    assert.strictEqual(
      fetchCalls.length,
      1,
      'doPost prospect_domain must halt before subpage fetches once MAX_EXECUTION_MS elapses'
    );

    console.log(
      '  ✓ doPost(action: prospect_domain) returns structured timeout JSON at MAX_EXECUTION_MS'
    );
  }

  // 5. Recurring trigger installers enforce MAX_PROJECT_TRIGGERS = 20 and create-before-delete
  {
    const installers = [
      {
        fn: 'installWeeklyFallbackDigestTrigger',
        handler: 'sendWeeklyFallbackDigest',
        existingMatches: [{ id: 'old-weekly-1', handler: 'sendWeeklyFallbackDigest' }],
      },
      {
        fn: 'installDailyOutreachPipelineTrigger',
        handler: 'runDailyOutreachPipeline',
        existingMatches: [
          { id: 'old-pipe-1', handler: 'runDailyOutreachPipeline' },
          { id: 'old-mon-1', handler: 'runDailyOutreachMonitor' },
        ],
      },
      {
        fn: 'installDailyOutreachMonitorTrigger',
        handler: 'runDailyOutreachMonitor',
        existingMatches: [
          { id: 'old-pipe-1', handler: 'runDailyOutreachPipeline' },
          { id: 'old-mon-1', handler: 'runDailyOutreachMonitor' },
        ],
      },
    ];

    for (const spec of installers) {
      // 5a. Reject at 20 triggers without deleting anything
      const twentyTriggers = [];
      for (let i = 0; i < 19; i++) {
        twentyTriggers.push({ id: 'unrelated-' + i, handler: 'unrelatedFn' });
      }
      twentyTriggers.push({ id: 'existing-active', handler: spec.handler });

      const quotaEnv = loadSandbox({ initialTriggers: twentyTriggers });
      const quotaRes = quotaEnv.sandbox[spec.fn]();
      assert.strictEqual(quotaRes.installed, false);
      assert.strictEqual(quotaRes.reason, 'trigger_quota_exceeded');
      assert.strictEqual(quotaRes.removedExisting, 0);
      assert.strictEqual(
        quotaEnv.activeTriggers.length,
        20,
        `${spec.fn} must preserve all 20 triggers`
      );
      assert.strictEqual(
        quotaEnv.triggerEvents.length,
        0,
        `${spec.fn} must neither create nor delete at quota limit`
      );
      assert.ok(quotaEnv.uiAlerts.length >= 1, `${spec.fn} must alert operator on quota limit`);

      // 5b. Preserve existing triggers when .create() throws
      const failEnv = loadSandbox({
        initialTriggers: [
          { id: 'unrelated-keep', handler: 'unrelatedFn' },
          ...spec.existingMatches,
        ],
        createTriggerError: new Error('Apps Script trigger service temporarily unavailable'),
      });
      const failRes = failEnv.sandbox[spec.fn]();
      assert.strictEqual(failRes.installed, false);
      assert.strictEqual(failRes.reason, 'create_error');
      assert.strictEqual(failRes.removedExisting, 0);
      assert.ok(failRes.error.includes('temporarily unavailable'));
      assert.strictEqual(
        failEnv.activeTriggers.length,
        1 + spec.existingMatches.length,
        `${spec.fn} must preserve all existing triggers when .create() throws`
      );
      assert.strictEqual(
        failEnv.triggerEvents.filter((e) => e.op === 'delete').length,
        0,
        `${spec.fn} must not call deleteTrigger when .create() throws`
      );
      assert.ok(failEnv.uiAlerts.length >= 1, `${spec.fn} must alert operator on create failure`);

      // 5c. Create-before-delete ordering on success; deletes only snapshotted old matching triggers
      const okEnv = loadSandbox({
        initialTriggers: [
          { id: 'unrelated-keep', handler: 'unrelatedFn' },
          ...spec.existingMatches,
        ],
      });
      const okRes = okEnv.sandbox[spec.fn]();
      assert.strictEqual(okRes.installed, true);
      assert.strictEqual(okRes.handler, spec.handler);
      assert.strictEqual(okRes.removedExisting, spec.existingMatches.length);
      assert.strictEqual(
        okEnv.triggerEvents[0].op,
        'create',
        `${spec.fn} must call .create() BEFORE deleteTrigger()`
      );
      const deleteEvents = okEnv.triggerEvents.slice(1);
      assert.strictEqual(deleteEvents.length, spec.existingMatches.length);
      assert.ok(deleteEvents.every((e) => e.op === 'delete'));
      assert.strictEqual(
        okEnv.activeTriggers.filter((t) => t.handler === spec.handler).length,
        1,
        `${spec.fn} must leave exactly 1 active replacement trigger`
      );
      assert.strictEqual(
        okEnv.activeTriggers.filter((t) => t.handler === 'unrelatedFn').length,
        1,
        `${spec.fn} must preserve unrelated triggers`
      );
    }

    console.log(
      '  ✓ All 3 recurring trigger installers enforce MAX_PROJECT_TRIGGERS=20 and create-before-delete'
    );
  }

  // 6. sendWeeklyFallbackDigest checks MailApp.getRemainingDailyQuota() and catches GmailApp.sendEmail errors
  {
    const fallbackRow = [
      'BOUNCED',
      'Football Weekly',
      'Podcast',
      'old@footballweekly.example',
      'Twitter DM',
      'https://x.com/footballweekly',
      'Subject',
      'Body',
      '',
      '',
      '',
      '',
      '',
    ];

    // 6a. Quota exhausted -> returns { sent: false, reason: 'quota_exhausted' } and skips sendEmail
    const enSheetQuota = createMockSheet('Outreach - English', [HEADERS, fallbackRow]);
    const esSheetQuota = createMockSheet('Outreach - Spanish', [HEADERS]);
    const quotaEnv = loadSandbox({
      sheets: { 'Outreach - English': enSheetQuota, 'Outreach - Spanish': esSheetQuota },
      remainingQuota: 0,
    });
    const quotaRes = quotaEnv.sandbox.sendWeeklyFallbackDigest();
    assert.strictEqual(quotaRes.sent, false);
    assert.strictEqual(quotaRes.reason, 'quota_exhausted');
    assert.strictEqual(quotaRes.remainingQuota, 0);
    assert.strictEqual(quotaRes.total, 1);
    assert.strictEqual(
      quotaEnv.sentEmails.length,
      0,
      'Must not call GmailApp.sendEmail at 0 quota'
    );

    // 6b. GmailApp.sendEmail throws -> returns { sent: false, reason: 'send_error', error } without throwing
    const enSheetErr = createMockSheet('Outreach - English', [HEADERS, fallbackRow]);
    const esSheetErr = createMockSheet('Outreach - Spanish', [HEADERS]);
    const errEnv = loadSandbox({
      sheets: { 'Outreach - English': enSheetErr, 'Outreach - Spanish': esSheetErr },
      remainingQuota: 50,
      sendEmailError: new Error('Service invoked too many times for one day: email.'),
    });
    const errRes = errEnv.sandbox.sendWeeklyFallbackDigest();
    assert.strictEqual(errRes.sent, false);
    assert.strictEqual(errRes.reason, 'send_error');
    assert.ok(errRes.error.includes('Service invoked too many times'));
    assert.strictEqual(errRes.total, 1);

    console.log(
      '  ✓ sendWeeklyFallbackDigest handles quota_exhausted and send_error without throwing'
    );
  }

  // 7. sendInitialEmailAndCaptureThreadId deletes orphaned draft on draft.send() failure without masking original error
  {
    // 7a. draft.send() fails -> draft.deleteDraft() called, original error rethrown
    let deleteCount = 0;
    const originalErr = new Error('SMTP temporary rejection 421');
    const env1 = loadSandbox({
      createDraftHandler: () => ({
        send: () => {
          throw originalErr;
        },
        deleteDraft: () => {
          deleteCount++;
        },
      }),
    });
    assert.throws(
      () => env1.sandbox.sendInitialEmailAndCaptureThreadId('a@b.com', 'Sub', 'Body', {}),
      (err) => err === originalErr
    );
    assert.strictEqual(deleteCount, 1, 'Orphaned draft must be deleted when draft.send() throws');

    // 7b. draft.send() fails AND draft.deleteDraft() also throws -> original send error still rethrown
    let deleteAttempted = 0;
    const originalErr2 = new Error('Daily send limit exceeded');
    const env2 = loadSandbox({
      createDraftHandler: () => ({
        send: () => {
          throw originalErr2;
        },
        deleteDraft: () => {
          deleteAttempted++;
          throw new Error('Draft already trashed');
        },
      }),
    });
    assert.throws(
      () => env2.sandbox.sendInitialEmailAndCaptureThreadId('a@b.com', 'Sub', 'Body', {}),
      (err) => err === originalErr2
    );
    assert.strictEqual(deleteAttempted, 1, 'deleteDraft() must be attempted');

    // 7c. draft.send() succeeds -> returns threadId and does NOT delete draft
    let deleteOnSuccess = 0;
    const env3 = loadSandbox({
      createDraftHandler: () => ({
        send: () => ({
          getThread: () => ({ getId: () => 'thread-abc-999' }),
        }),
        deleteDraft: () => {
          deleteOnSuccess++;
        },
      }),
    });
    const threadId = env3.sandbox.sendInitialEmailAndCaptureThreadId('a@b.com', 'Sub', 'Body', {});
    assert.strictEqual(threadId, 'thread-abc-999');
    assert.strictEqual(deleteOnSuccess, 0, 'Must not delete draft when draft.send() succeeds');

    console.log(
      '  ✓ sendInitialEmailAndCaptureThreadId cleans up orphaned drafts and preserves original send errors'
    );
  }

  // 8. Prospect hygiene: company sanitization, competitor blocking, no-email gating/capping, and cleanupDirtyProspectRows
  {
    const enSheet = createMockSheet('Outreach - English', [HEADERS]);
    const esSheet = createMockSheet('Outreach - Spanish', [HEADERS]);
    const env = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
    });

    const ingestSummary = env.sandbox.ingestVerifiedProspects(
      [
        {
          domain: 'fantasy.premierleague.com',
          company:
            '  \n  Fantasy Premier League, Official Fantasy Football Game of the Premier League\n  ',
          email: 'partners@fantasy.premierleague.com',
          mxVerified: true,
          relevanceScore: 8,
          isSpanish: false,
        },
        {
          domain: 'oneseventynine.ai',
          company: 'One Seventy Nine — AI Football Analytics for Modern Clubs',
          email: 'hello@oneseventynine.ai',
          mxVerified: true,
          relevanceScore: 7,
          isSpanish: false,
        },
        {
          domain: 'talksport.com',
          company: 'Home of Live Sport, Breaking Football News, Transfers & Opinion',
          email: 'editorial@talksport.com',
          mxVerified: true,
          relevanceScore: 8,
          isSpanish: false,
        },
        // Blocked competitors & institutional unions
        {
          domain: 'footygrid.com',
          company: 'FootyGrid',
          email: 'hi@footygrid.com',
          mxVerified: true,
          relevanceScore: 9,
          isSpanish: false,
        },
        {
          domain: 'whoareya.com',
          company: 'Who Are Ya',
          email: 'hi@whoareya.com',
          mxVerified: true,
          relevanceScore: 9,
          isSpanish: false,
        },
        {
          domain: 'fifpro.org',
          company: 'FIFPRO',
          email: 'press@fifpro.org',
          mxVerified: true,
          relevanceScore: 9,
          isSpanish: false,
        },
        // Bare homepage no-email lead -> dropped
        {
          domain: 'barehomepage.example',
          company: 'Bare Homepage',
          email: '',
          contactForm: 'https://barehomepage.example/',
          socials: {},
          mxVerified: false,
          relevanceScore: 5,
          isSpanish: false,
        },
        // Contact-form-only no-email leads -> routed to PENDING_REVIEW up to cap (3)
        {
          domain: 'form1.example',
          company: 'Form One',
          email: '',
          contactForm: 'https://form1.example/contact',
          mxVerified: false,
          relevanceScore: 5,
          isSpanish: false,
        },
        {
          domain: 'form2.example',
          company: 'Form Two',
          email: '',
          socials: { twitter: 'https://x.com/form2' },
          mxVerified: false,
          relevanceScore: 5,
          isSpanish: false,
        },
        {
          domain: 'form3.example',
          company: 'Form Three',
          email: '',
          contactForm: 'https://form3.example/contacto',
          mxVerified: false,
          relevanceScore: 5,
          isSpanish: true,
        },
        {
          domain: 'form4-capped.example',
          company: 'Form Four Capped',
          email: '',
          contactForm: 'https://form4-capped.example/contact',
          mxVerified: false,
          relevanceScore: 5,
          isSpanish: false,
        },
      ],
      false
    );

    assert.strictEqual(ingestSummary.insertedReady, 3);
    assert.strictEqual(ingestSummary.insertedPendingReview, 3);
    assert.strictEqual(ingestSummary.insertedNeedsFallback, 0);
    assert.strictEqual(ingestSummary.rejectedInvalid, 3);
    assert.strictEqual(ingestSummary.rejectedNoContact, 2);

    const fplRow = enSheet._rows.find((r) => r[3] === 'partners@fantasy.premierleague.com');
    assert.ok(fplRow);
    assert.strictEqual(fplRow[1], 'Fantasy Premier League');
    assert.ok(!/[\r\n]/.test(fplRow[6]), 'Subject must not contain newlines');
    assert.ok(fplRow[7].includes('utm_source=fantasy_premier_league'));

    const osnRow = enSheet._rows.find((r) => r[3] === 'hello@oneseventynine.ai');
    assert.ok(osnRow);
    assert.strictEqual(osnRow[1], 'One Seventy Nine');
    assert.ok(!osnRow[6].includes('—'), 'Subject must not contain em-dash tagline');
    assert.ok(osnRow[7].includes('utm_source=one_seventy_nine'));

    const tsRow = enSheet._rows.find((r) => r[3] === 'editorial@talksport.com');
    assert.ok(tsRow);
    assert.strictEqual(tsRow[1], 'Talksport');
    assert.ok(tsRow[1].length <= 40);

    // Direct prospectAndAddDomain also blocks competitors
    const blockedDirect = env.sandbox.prospectAndAddDomain('https://www.footygrid.com', false);
    assert.strictEqual(blockedDirect.success, false);
    assert.strictEqual(blockedDirect.blocked, true);

    // Test cleanupDirtyProspectRows dry-run and apply modes without touching SENT/REPLIED/BOUNCED/UNSUBSCRIBED
    const cleanEnSheet = createMockSheet('Outreach - English', [
      HEADERS,
      [
        'SENT',
        'Sent Partner — Keep',
        'Media',
        'ok@sent.com',
        '',
        'https://sent.com',
        'S',
        'B',
        '2026-10-01',
        '',
      ],
      [
        'REPLIED',
        'Replied Partner',
        'Media',
        'ok@footygrid.com',
        '',
        'https://footygrid.com',
        'S',
        'B',
        '2026-10-01',
        '',
      ],
      [
        'BOUNCED',
        'Bounced Partner',
        'Media',
        'ok@bounced.com',
        '',
        'https://bounced.com',
        'S',
        'B',
        '2026-10-01',
        '',
      ],
      [
        'UNSUBSCRIBED',
        'OptOut Partner',
        'Media',
        'ok@optout.com',
        '',
        'https://optout.com',
        'S',
        'B',
        '2026-10-01',
        '',
      ],
      [
        'READY',
        '  \nFantasy Premier League, Official Fantasy Football Game\n',
        'Fantasy',
        'media@fantasy.premierleague.com',
        'Web Form',
        'https://fantasy.premierleague.com',
        'Dirty \n Subject',
        'Dirty Body',
        '',
        'Auto',
      ],
      [
        'READY',
        'FootyGrid',
        'Trivia',
        'hi@footygrid.com',
        'Web Form',
        'https://footygrid.com',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
      [
        'NEEDS_FALLBACK',
        'Lantern Podcasts',
        'Creator',
        '',
        'Web Form / Direct',
        'https://lanternpodcasts.com',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
      [
        'NEEDS_FALLBACK',
        'Bare Site',
        'Media',
        '',
        'Web Form / Direct',
        'https://baresite.example',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
      [
        'NEEDS_FALLBACK',
        'Good Form',
        'Media',
        '',
        'Web Form / Direct',
        'https://goodform.example/contact',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
    ]);
    const cleanEsSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      [
        'READY',
        'El Orden Mundial',
        'Media',
        'hola@elordenmundial.com',
        'Web Form',
        'https://elordenmundial.com',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
      [
        'NEEDS_FALLBACK',
        'FutGrid',
        'Trivia',
        '',
        'Web Form',
        'https://futgrid.com',
        'Pitch',
        'Body',
        '',
        'Auto',
      ],
    ]);
    const cleanEnv = loadSandbox({
      sheets: {
        'Outreach - English': cleanEnSheet,
        'Outreach - Spanish': cleanEsSheet,
      },
    });

    const dryReport = cleanEnv.sandbox.cleanupDirtyProspectRows({ dryRun: true });
    assert.strictEqual(dryReport.dryRun, true);
    assert.strictEqual(dryReport.protectedSkipped, 4);
    assert.strictEqual(dryReport.repaired.length, 1);
    assert.strictEqual(dryReport.reclassified.length, 1);
    assert.strictEqual(dryReport.removed.length, 5);
    // Dry-run must not mutate sheets
    assert.strictEqual(cleanEnSheet._rows.length, 10);
    assert.strictEqual(cleanEsSheet._rows.length, 3);

    const applyReport = cleanEnv.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(applyReport.dryRun, false);
    assert.strictEqual(applyReport.protectedSkipped, 4);
    assert.strictEqual(cleanEnSheet._rows.length, 7); // header + 4 protected + 1 repaired + 1 reclassified
    assert.strictEqual(cleanEsSheet._rows.length, 1); // header only
    // Protected SENT row untouched
    assert.strictEqual(cleanEnSheet._rows[1][0], 'SENT');
    assert.strictEqual(cleanEnSheet._rows[1][1], 'Sent Partner — Keep');
    // Repaired READY row has clean company & subject
    const repairedRow = cleanEnSheet._rows.find((r) => r[3] === 'media@fantasy.premierleague.com');
    assert.ok(repairedRow);
    assert.strictEqual(repairedRow[1], 'Fantasy Premier League');
    assert.ok(!/[\r\n]/.test(repairedRow[6]));
    // Reclassified row moved to PENDING_REVIEW
    const reclassRow = cleanEnSheet._rows.find((r) =>
      String(r[5]).includes('goodform.example/contact')
    );
    assert.ok(reclassRow);
    assert.strictEqual(reclassRow[0], 'PENDING_REVIEW');

    // Verify freemail ("Gmail") and generic ("Live Radio") brand rejection + stale "8 League Hubs" / "8 hubs" copy refresh
    assert.strictEqual(cleanEnv.sandbox.formatDomainAsCompanyName('gmail.com'), 'Partner');
    assert.strictEqual(cleanEnv.sandbox.formatDomainAsCompanyName('hotmail.es'), 'Partner');
    assert.strictEqual(
      cleanEnv.sandbox.sanitizeProspectCompanyName('Gmail', 'gmail.com'),
      'Partner'
    );
    assert.strictEqual(
      cleanEnv.sandbox.sanitizeProspectCompanyName('Gmail', 'scarvesandspikes.com'),
      'Scarvesandspikes'
    );
    assert.strictEqual(
      cleanEnv.sandbox.sanitizeProspectCompanyName('Live Radio', 'talksport.com'),
      'Talksport'
    );

    const hygieneEnSheet = createMockSheet('Outreach - English', [
      HEADERS,
      [
        'SENT',
        'Sent Stale Partner',
        'Media',
        'sent@stale.example',
        '',
        'https://stale.example',
        'Old Subject',
        'Includes 8 League Hubs copy that must not be touched on SENT',
        '2026-10-01',
        '',
      ],
      [
        'READY',
        'Gmail',
        'Podcast',
        'scarvesandspikes@gmail.com',
        '',
        '',
        'Old Subject',
        'Old Body',
        '',
        'Auto',
      ],
      [
        'READY',
        'Gmail',
        'Podcast',
        'editor@gmail.com',
        'Web Contact',
        'https://scarvesandspikes.com/contact',
        'Old Subject',
        'Old Body',
        '',
        'Auto',
      ],
      [
        'READY',
        'Live Radio',
        'Media',
        'radio@footyfm.example',
        'Web Contact',
        'https://footyfm.example/contact',
        'Old Subject',
        'Old Body',
        '',
        'Auto',
      ],
      [
        'READY',
        'Stale Hub Gazette',
        'Media',
        'news@stalehub.example',
        'Web Contact',
        'https://stalehub.example/contact',
        'Daily quiz with 8 League Hubs',
        'Play across our 8 League Hubs today.',
        '',
        'Auto',
      ],
    ]);
    const hygieneEsSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      [
        'READY',
        'Diario Viejo',
        'Medio',
        'redaccion@diarioviejo.example',
        'Web Contacto',
        'https://diarioviejo.example/contacto',
        'Retos diarios',
        'Explora nuestros 8 hubs de liga gratis.',
        '',
        'Auto',
      ],
    ]);
    const hygieneEnv = loadSandbox({
      sheets: {
        'Outreach - English': hygieneEnSheet,
        'Outreach - Spanish': hygieneEsSheet,
      },
    });

    const hygieneDry = hygieneEnv.sandbox.cleanupDirtyProspectRows({ dryRun: true });
    assert.strictEqual(hygieneDry.protectedSkipped, 1);
    assert.strictEqual(hygieneDry.reclassified.length, 1);
    assert.strictEqual(hygieneDry.repaired.length, 4);
    assert.strictEqual(hygieneEnSheet._rows[2][0], 'READY');
    assert.strictEqual(hygieneEnSheet._rows[2][1], 'Gmail');

    const hygieneApply = hygieneEnv.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(hygieneApply.protectedSkipped, 1);
    assert.strictEqual(hygieneApply.reclassified.length, 1);
    assert.strictEqual(hygieneApply.repaired.length, 4);

    // Protected SENT row with stale copy remains completely untouched
    assert.strictEqual(hygieneEnSheet._rows[1][0], 'SENT');
    assert.ok(hygieneEnSheet._rows[1][7].includes('8 League Hubs'));

    // Freemail row without fallback URL moves to PENDING_REVIEW and never uses Gmail
    const freemailNoFallback = hygieneEnSheet._rows.find(
      (r) => r[3] === 'scarvesandspikes@gmail.com'
    );
    assert.strictEqual(freemailNoFallback[0], 'PENDING_REVIEW');
    assert.strictEqual(freemailNoFallback[1], 'Partner');
    assert.ok(!/\bGmail\b/i.test(freemailNoFallback[6]));

    // Freemail row with non-freemail fallback URL derives brand from fallback URL
    const freemailWithFallback = hygieneEnSheet._rows.find((r) => r[3] === 'editor@gmail.com');
    assert.strictEqual(freemailWithFallback[0], 'READY');
    assert.strictEqual(freemailWithFallback[1], 'Scarvesandspikes');

    // Generic Live Radio title repaired from domain
    const liveRadioRow = hygieneEnSheet._rows.find((r) => r[3] === 'radio@footyfm.example');
    assert.strictEqual(liveRadioRow[0], 'READY');
    assert.strictEqual(liveRadioRow[1], 'Footyfm');

    // Stale 8 League Hubs (EN) and 8 hubs (ES) copy refreshed on READY rows
    const staleEnRow = hygieneEnSheet._rows.find((r) => r[3] === 'news@stalehub.example');
    assert.strictEqual(staleEnRow[1], 'Stale Hub Gazette');
    assert.ok(!/8\s+League\s+Hubs/i.test(staleEnRow[6]));
    assert.ok(!/8\s+League\s+Hubs/i.test(staleEnRow[7]));

    const staleEsRow = hygieneEsSheet._rows.find((r) => r[3] === 'redaccion@diarioviejo.example');
    assert.strictEqual(staleEsRow[1], 'Diario Viejo');
    assert.ok(!/8\s+hubs/i.test(staleEsRow[7]));

    // Second apply pass is completely idempotent
    const hygieneSecond = hygieneEnv.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(hygieneSecond.repaired.length, 0);
    assert.strictEqual(hygieneSecond.reclassified.length, 0);
    assert.strictEqual(hygieneSecond.removed.length, 0);

    console.log(
      '  ✓ ingestVerifiedProspects & cleanupDirtyProspectRows enforce brand sanitization, competitor blocklist, no-email gating, and sent-history protection'
    );
  }

  // 9. doPost(action: repair_legacy_spanish_outreach_schema) supports dryRun + live repair + idempotency and onOpen() wires menu items
  {
    const legacyHeader = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
      '',
      '',
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
    ];
    const esSheet = createMockSheet('Outreach - Spanish', [
      legacyHeader,
      [
        'READY',
        'RedGol',
        'Medio Deportivo',
        'contacto@redgol.cl',
        'Reto diario para RedGol',
        'Hola equipo de RedGol,\n\nCuerpo de prueba',
        '',
        'Auto-discovered & MX-verified from redgol.cl',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);

    const menuItems = [];
    const env = loadSandbox({
      sheets: { 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - Spanish',
      scriptProperties: { OUTREACH_API_TOKEN: VALID_TOKEN },
    });
    env.sandbox.SpreadsheetApp.getUi = () => ({
      createMenu: () => {
        const menu = {
          addItem(label, fnName) {
            menuItems.push({ label, fnName });
            return menu;
          },
          addSeparator() {
            return menu;
          },
          addToUi() {},
        };
        return menu;
      },
      alert: () => 'OK',
      ButtonSet: { OK: 'OK' },
    });

    // Verify onOpen exposes repairLegacySpanishOutreachSchema
    env.sandbox.onOpen();
    assert.ok(
      menuItems.some((m) => m.fnName === 'repairLegacySpanishOutreachSchema'),
      'onOpen must expose repairLegacySpanishOutreachSchema'
    );
    assert.ok(
      menuItems.some((m) => m.fnName === 'repairLegacySpanishOutreachSchemaDryRun'),
      'onOpen must expose repairLegacySpanishOutreachSchemaDryRun'
    );

    // Dry-run via authenticated doPost
    const dryResp = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'repair_legacy_spanish_outreach_schema',
              dryRun: true,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(dryResp.status, 'ok');
    assert.strictEqual(dryResp.result.dryRun, true);
    assert.strictEqual(dryResp.result.headerMigrated, true);
    assert.deepStrictEqual(Array.from(dryResp.result.shiftedRows), [2]);
    // Header must remain unmodified after dryRun
    assert.strictEqual(esSheet._rows[0][4], 'Subject');

    // Live repair via authenticated doPost
    const liveResp = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'repair_legacy_spanish_outreach_schema',
              dryRun: false,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(liveResp.status, 'ok');
    assert.strictEqual(liveResp.result.dryRun, false);
    assert.strictEqual(liveResp.result.headerMigrated, true);
    assert.deepStrictEqual(Array.from(liveResp.result.shiftedRows), [2]);
    assert.strictEqual(esSheet._rows[0][4], 'Fallback Channel');
    assert.strictEqual(esSheet._rows[1][6], 'Reto diario para RedGol');

    // Second live call via doPost is idempotent (0 mutations)
    const secondResp = JSON.parse(
      env.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_TOKEN,
              action: 'repair_legacy_spanish_outreach_schema',
              dryRun: false,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(secondResp.status, 'ok');
    assert.strictEqual(secondResp.result.totalMutations, 0);

    console.log(
      '  ✓ doPost(action: repair_legacy_spanish_outreach_schema) supports dryRun, live repair, idempotency, and onOpen() menu wiring'
    );
  }

  // 10. Hardened prospect cleanup: freemail competitor brandDomain, retired dead domains, and legacy utm_medium=outreach_email refresh
  {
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
    const customEditorialBody =
      'Hi Editorial Team,\n\nLoved your weekend tactics column. Try Playmaker here: https://playmaker.best/?utm_source=editorial_gazette&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nReply "unsubscribe" to opt out.';
    const sentLegacyBody =
      'Hi Sent Team,\n\nPlay here: https://playmaker.best/?utm_source=sent_partner&utm_medium=outreach_email&utm_campaign=partner_outreach_en';

    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      [
        'SENT',
        'Sent Legacy Partner',
        'Media',
        'editor@sentpartner.example',
        'Web Contact',
        'https://sentpartner.example/contact',
        'Already Sent',
        sentLegacyBody,
        '2026-12-20T00:00:00Z',
        'Sent ok',
      ],
      [
        'SKIP',
        'Skipped Retired Lead',
        'Media',
        'hello@breakingthelines.com',
        'Web Contact',
        'https://breakingthelines.com',
        'Skipped Subject',
        'Skipped Body',
        '',
        'Manual skip',
      ],
      [
        'READY',
        'Footy Grid',
        'Trivia',
        'footygrid@outlook.com',
        'Web Contact',
        'https://footygrid.com',
        'Partner pitch',
        'Check https://playmaker.best/?utm_source=footygrid&utm_medium=outreach_email&utm_campaign=partner_outreach_en',
        '',
        'Auto',
      ],
      [
        'READY',
        'Breaking The Lines',
        'Media',
        'hello@breakingthelines.com',
        'Web Contact',
        'https://breakingthelines.com',
        'Partner pitch',
        'Check https://playmaker.best/?utm_source=btl&utm_medium=outreach_email&utm_campaign=partner_outreach_en',
        '',
        'Curated',
      ],
      [
        'READY',
        'The Set Pieces',
        'Media',
        'hello@thesetpieces.com',
        'Web Contact',
        'https://thesetpieces.com/contact-us/',
        'Partner pitch',
        'Check https://playmaker.best/?utm_source=setpieces&utm_medium=outreach_email&utm_campaign=partner_outreach_en',
        '',
        'Curated',
      ],
      [
        'READY',
        'Editorial Gazette',
        'Media',
        'tips@editorialgazette.example',
        'Web Contact',
        'https://editorialgazette.example/contact',
        'Custom Tactics Pitch',
        customEditorialBody,
        '',
        'Manual note',
      ],
    ]);

    const env = loadSandbox({
      sheets: { 'Outreach - English': enSheet },
    });

    // Dry-run reports 3 removals and 1 repair with zero sheet mutations
    const dryReport = env.sandbox.cleanupDirtyProspectRows({ dryRun: true });
    assert.strictEqual(dryReport.dryRun, true);
    assert.strictEqual(dryReport.protectedSkipped, 2);
    assert.strictEqual(dryReport.removed.length, 3);
    assert.strictEqual(dryReport.repaired.length, 1);
    assert.strictEqual(dryReport.reclassified.length, 0);
    assert.deepStrictEqual(
      Array.from(dryReport.removed, (r) => r.domain),
      ['footygrid.com', 'breakingthelines.com', 'thesetpieces.com']
    );
    assert.strictEqual(dryReport.repaired[0].reason, 'legacy_utm_medium');
    assert.strictEqual(enSheet._rows.length, 7);
    assert.strictEqual(enSheet._rows[6][7], customEditorialBody);

    // Apply deletes the 3 blocked/dead rows, rewrites utm_medium in place, and leaves SENT/SKIP untouched
    const applyReport = env.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(applyReport.dryRun, false);
    assert.strictEqual(applyReport.protectedSkipped, 2);
    assert.strictEqual(applyReport.removed.length, 3);
    assert.strictEqual(applyReport.repaired.length, 1);
    assert.strictEqual(enSheet._rows.length, 4); // header + SENT + SKIP + repaired READY

    assert.strictEqual(enSheet._rows[1][0], 'SENT');
    assert.strictEqual(enSheet._rows[1][7], sentLegacyBody);
    assert.strictEqual(enSheet._rows[2][0], 'SKIP');
    assert.strictEqual(enSheet._rows[2][3], 'hello@breakingthelines.com');

    const repairedRow = enSheet._rows.find((r) => r[3] === 'tips@editorialgazette.example');
    assert.ok(repairedRow, 'Editorial Gazette row must remain');
    assert.strictEqual(repairedRow[6], 'Custom Tactics Pitch');
    assert.ok(
      repairedRow[7].includes('Loved your weekend tactics column.'),
      'Custom editorial copy must be preserved when rewriting legacy UTM'
    );
    assert.ok(
      repairedRow[7].includes('utm_medium=email'),
      'Legacy utm_medium=outreach_email must be rewritten to utm_medium=email'
    );
    assert.ok(
      !repairedRow[7].includes('utm_medium=outreach_email'),
      'No legacy utm_medium=outreach_email may remain after apply'
    );
    assert.ok(
      repairedRow[9].includes('Manual note') && repairedRow[9].includes('utm_medium'),
      'Notes / Log must retain prior notes and append UTM audit note'
    );

    // Second apply pass is strictly idempotent
    const secondReport = env.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(secondReport.removed.length, 0);
    assert.strictEqual(secondReport.repaired.length, 0);
    assert.strictEqual(secondReport.reclassified.length, 0);

    // PENDING_REVIEW legacy UTM rewrite + combined stale-hub & legacy-UTM full rebuild
    const mixedSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      [
        'PENDING_REVIEW',
        'Revista Táctica',
        'Medio',
        'hola@revistatactica.example',
        'Web Contacto',
        'https://revistatactica.example/contacto',
        'Colaboración editorial',
        'Hola equipo, prueba https://playmaker.best/es/?utm_source=revistatactica&utm_medium=outreach_email&utm_campaign=partner_outreach_es',
        '',
        '',
      ],
      [
        'READY',
        'Diario Combinado',
        'Medio',
        'redaccion@diariocombinado.example',
        'Web Contacto',
        'https://diariocombinado.example/contacto',
        'Reto diario con 8 hubs de liga',
        'Explora nuestros 8 hubs de liga en https://playmaker.best/es/?utm_source=diariocombinado&utm_medium=outreach_email&utm_campaign=partner_outreach_es',
        '',
        '',
      ],
    ]);
    const mixedEnv = loadSandbox({
      sheets: { 'Outreach - Spanish': mixedSheet },
    });
    const mixedApply = mixedEnv.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(mixedApply.repaired.length, 2);
    assert.strictEqual(mixedApply.repaired[0].reason, 'legacy_utm_medium');
    assert.strictEqual(mixedApply.repaired[1].reason, 'stale_hub_copy');
    assert.ok(mixedSheet._rows[1][7].includes('utm_medium=email'));
    assert.ok(!mixedSheet._rows[1][7].includes('utm_medium=outreach_email'));
    assert.ok(!/8\s+hubs/i.test(mixedSheet._rows[2][6]));
    assert.ok(!/8\s+hubs/i.test(mixedSheet._rows[2][7]));
    assert.ok(mixedSheet._rows[2][7].includes('utm_medium=email'));
    assert.ok(!mixedSheet._rows[2][7].includes('utm_medium=outreach_email'));

    const mixedSecond = mixedEnv.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(mixedSecond.removed.length, 0);
    assert.strictEqual(mixedSecond.repaired.length, 0);
    assert.strictEqual(mixedSecond.reclassified.length, 0);

    // prospectAndAddDomain rejects retired dead curated domains without network calls
    let fetchCount = 0;
    const prospectEnv = loadSandbox({
      sheets: { 'Outreach - English': createMockSheet('Outreach - English', [HEADERS]) },
      fetchHandler: () => {
        fetchCount++;
        throw new Error('Network call should not happen for retired domains');
      },
    });
    const btlRes = prospectEnv.sandbox.prospectAndAddDomain('breakingthelines.com', 'en');
    assert.strictEqual(btlRes.success, false);
    assert.strictEqual(btlRes.parked, true);
    assert.strictEqual(btlRes.domain, 'breakingthelines.com');

    const tspRes = prospectEnv.sandbox.prospectAndAddDomain('thesetpieces.com', 'en');
    assert.strictEqual(tspRes.success, false);
    assert.strictEqual(tspRes.parked, true);
    assert.strictEqual(tspRes.domain, 'thesetpieces.com');
    assert.strictEqual(fetchCount, 0, 'Zero network calls allowed for retired curated domains');

    // isBlockedPrimaryEmail also blocks retired dead curated domains
    assert.strictEqual(
      prospectEnv.sandbox.isBlockedPrimaryEmail('hello@breakingthelines.com'),
      true
    );
    assert.strictEqual(prospectEnv.sandbox.isBlockedPrimaryEmail('hello@thesetpieces.com'), true);

    console.log(
      '  ✓ Hardened cleanup removes freemail competitors & retired dead domains, rewrites legacy utm_medium=outreach_email, and blocks re-ingestion'
    );
  }

  console.log(
    '\n✅ All GAS outreach timeout, trigger, quota, and draft cleanup guard tests passed!'
  );
}

runTests();
