'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const OUTREACH_CODE = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
const ANALYTICS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

function createMockSheet(name, initialRows = [], sheetOpts = {}) {
  const rows = initialRows.map((r) => r.slice());
  const setValuesCalls = [];
  const setValueCalls = [];
  const rangeListCalls = [];
  let clearContentsCalls = 0;
  const sheet = {
    _name: name,
    _rows: rows,
    _appendCalls: [],
    _setValuesCalls: setValuesCalls,
    _setValueCalls: setValueCalls,
    _rangeListCalls: rangeListCalls,
    getClearContentsCalls: () => clearContentsCalls,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    clearContents: () => {
      clearContentsCalls++;
      rows.length = 0;
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => r.slice()),
    }),
    getRange: (startRow, startCol, numRows = 1, numCols = 1) => {
      const rangeApi = {
        getValue: () => {
          const r = rows[startRow - 1];
          return r && startCol - 1 < r.length ? r[startCol - 1] : '';
        },
        getValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const rowArr = rows[startRow - 1 + r] || [];
            const slice = [];
            for (let c = 0; c < numCols; c++) {
              slice.push(startCol - 1 + c < rowArr.length ? rowArr[startCol - 1 + c] : '');
            }
            out.push(slice);
          }
          return out;
        },
        setValue: (val) => {
          setValueCalls.push({ startRow, startCol, value: val });
          while (rows.length < startRow) rows.push([]);
          while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
          rows[startRow - 1][startCol - 1] = val;
          return rangeApi;
        },
        setValues: (vals) => {
          setValuesCalls.push({
            startRow,
            startCol,
            numRows,
            numCols,
            values: vals.map((r) => r.slice()),
          });
          for (let r = 0; r < vals.length; r++) {
            const targetIdx = startRow - 1 + r;
            while (rows.length <= targetIdx) rows.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              const colIdx = startCol - 1 + c;
              while (rows[targetIdx].length <= colIdx) rows[targetIdx].push('');
              rows[targetIdx][colIdx] = vals[r][c];
            }
          }
          return rangeApi;
        },
        setBackground: () => rangeApi,
        setFontColor: () => rangeApi,
        setFontWeight: () => rangeApi,
        setHorizontalAlignment: () => rangeApi,
        setVerticalAlignment: () => rangeApi,
        setWrap: () => rangeApi,
        setDataValidation: () => rangeApi,
        clearDataValidations: () => rangeApi,
      };
      return rangeApi;
    },
    appendRow: (row) => {
      const copy = row.slice();
      rows.push(copy);
      return copy;
    },
    setFrozenRows: () => {},
    setColumnWidth: () => {},
  };

  if (sheetOpts.enableRangeList) {
    sheet.getRangeList = (a1Ranges) => ({
      setValue: (val) => {
        rangeListCalls.push({ a1Ranges: a1Ranges.slice(), value: val });
        for (const a1 of a1Ranges) {
          const match = /^A(\d+)(?::A(\d+))?$/.exec(a1);
          if (!match) throw new Error('Unexpected A1 range in mock getRangeList: ' + a1);
          const start = parseInt(match[1], 10);
          const end = match[2] ? parseInt(match[2], 10) : start;
          for (let r = start; r <= end; r++) {
            while (rows.length < r) rows.push([]);
            rows[r - 1][0] = val;
          }
        }
      },
    });
  }

  return sheet;
}

function loadOutreachSandbox(opts = {}) {
  const sheets = Object.assign({}, opts.sheets || {});
  const scriptProps = Object.assign(
    { OUTREACH_API_TOKEN: opts.apiToken || 'test-token' },
    opts.scriptProps || {}
  );
  const urlFetchCalls = [];
  const lockEvents = [];
  const timeline = [];
  const uiAlerts = [];
  const flushEvents = [];
  const sentEmails = [];
  const activeTriggers = (opts.initialTriggers || []).map((t) => ({
    _id: t.id,
    getHandlerFunction: () => t.handler,
  }));
  const createdTriggers = [];
  const deletedTriggers = [];
  let lockHeld = false;
  let forceLockContention = Boolean(opts.forceLockContention);
  let remainingQuota = typeof opts.remainingQuota === 'number' ? opts.remainingQuota : 100;

  const ss = {
    getId: () => 'outreach-sheet-id',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      const s = createMockSheet(name, []);
      sheets[name] = s;
      return s;
    },
    getActiveSheet: () => {
      if (opts.activeSheetName && sheets[opts.activeSheetName]) {
        return sheets[opts.activeSheetName];
      }
      return sheets['Outreach - English'] || sheets['Outreach - Spanish'] || null;
    },
  };

  const uiButtons = { YES: 'YES', NO: 'NO', OK: 'OK' };
  const uiButtonSets = { YES_NO: 'YES_NO', OK: 'OK' };
  const mockUi = {
    Button: uiButtons,
    ButtonSet: uiButtonSets,
    alert: (title, body, buttonSet) => {
      const event = {
        action: 'ui.alert',
        title,
        body,
        buttonSet: buttonSet || null,
        lockHeldAtAlert: lockHeld,
      };
      uiAlerts.push(event);
      timeline.push(event);
      if (typeof opts.onUiAlert === 'function') {
        return opts.onUiAlert(title, body, buttonSet);
      }
      if (buttonSet === uiButtonSets.YES_NO) {
        return opts.uiAlertChoice === 'NO' ? uiButtons.NO : uiButtons.YES;
      }
      return uiButtons.OK;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    Logger: { log: () => {} },
    Utilities: {
      sleep: () => {},
      formatDate: (d) => d.toISOString().slice(0, 10),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null,
        setProperty: (k, v) => {
          scriptProps[k] = String(v);
        },
        deleteProperty: (k) => {
          delete scriptProps[k];
        },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (content) => ({
        _content: content,
        getContent: () => content,
        setMimeType: function () {
          return this;
        },
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => remainingQuota,
    },
    GmailApp: {
      createDraft: (to, subject, body, options) => ({
        send: () => {
          sentEmails.push({ to, subject, body, options });
          remainingQuota = Math.max(0, remainingQuota - 1);
          if (typeof opts.gmailSendHandler === 'function') {
            opts.gmailSendHandler(to, subject, body, options);
          }
          const tid = 'thread-' + sentEmails.length;
          return { getThread: () => ({ getId: () => tid }) };
        },
      }),
      sendEmail: (to, subject, body, options) => {
        sentEmails.push({ to, subject, body, options });
        remainingQuota = Math.max(0, remainingQuota - 1);
        if (typeof opts.gmailSendHandler === 'function') {
          opts.gmailSendHandler(to, subject, body, options);
        }
      },
      search: () => [],
      getThreadById: (id) => (opts.gmailThreadsById && opts.gmailThreadsById[id]) || null,
      getMessagesForThreads: (threads) => threads.map((t) => t.getMessages()),
    },
    ScriptApp: {
      getProjectTriggers: () => activeTriggers.slice(),
      deleteTrigger: (trigger) => {
        const idx = activeTriggers.indexOf(trigger);
        if (idx !== -1) activeTriggers.splice(idx, 1);
        deletedTriggers.push(trigger);
        timeline.push({
          action: 'trigger.delete',
          handler: trigger.getHandlerFunction(),
          lockHeld,
        });
      },
      newTrigger: (handler) => ({
        timeBased: () => ({
          after: (delayMs) => ({
            create: () => {
              const t = {
                _id: 'trig-' + (createdTriggers.length + 1),
                getHandlerFunction: () => handler,
              };
              activeTriggers.push(t);
              createdTriggers.push({ handler, delayMs });
              timeline.push({ action: 'trigger.create', handler, delayMs, lockHeld });
              return t;
            },
          }),
        }),
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      getUi: () => {
        if (!opts.uiAvailable) {
          throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        }
        return mockUi;
      },
      flush: () => {
        flushEvents.push({ lockHeld });
        timeline.push({ action: 'flush', lockHeld });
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
          const ev = { action: 'tryLock', waitMs, alreadyHeld: lockHeld };
          lockEvents.push(ev);
          timeline.push(ev);
          if (forceLockContention) return false;
          if (lockHeld) {
            throw new Error('Nested ScriptLock deadlock detected');
          }
          lockHeld = true;
          return true;
        },
        releaseLock: () => {
          const ev = { action: 'releaseLock' };
          lockEvents.push(ev);
          timeline.push(ev);
          lockHeld = false;
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, params) => {
        urlFetchCalls.push({ url, params });
        if (typeof opts.onFetch === 'function') {
          return opts.onFetch(url, params);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><title>Default</title><body></body></html>',
        };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(OUTREACH_CODE, sandbox);
  sandbox.HEADERS = vm.runInContext('HEADERS', sandbox);
  return {
    sandbox,
    sheets,
    scriptProps,
    urlFetchCalls,
    lockEvents,
    timeline,
    uiAlerts,
    flushEvents,
    sentEmails,
    activeTriggers,
    createdTriggers,
    deletedTriggers,
    setForceLockContention: (val) => {
      forceLockContention = Boolean(val);
    },
  };
}

function loadAnalyticsSandbox(opts = {}) {
  const sheets = Object.assign({}, opts.sheets || {});
  const cacheStore = new Map(Object.entries(opts.initialCache || {}));
  const scriptProps = Object.assign(
    { SHEET_SPREADSHEET_ID: opts.spreadsheetId || 'analytics-sheet-id' },
    opts.scriptProps || {}
  );
  const v4AppendCalls = [];
  const v4BatchGetCalls = [];
  const v4GetCalls = [];
  let tzReadCalls = 0;

  const ss = {
    getId: () => opts.spreadsheetId || 'analytics-sheet-id',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      const s = createMockSheet(name, []);
      sheets[name] = s;
      return s;
    },
  };
  if (opts.spreadsheetTimeZone !== undefined) {
    ss.getSpreadsheetTimeZone = () => {
      tzReadCalls += 1;
      return opts.spreadsheetTimeZone;
    };
  }

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (content) => ({
        getContent: () => content,
        setMimeType: function () {
          return this;
        },
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null,
        setProperty: (k, v) => {
          scriptProps[k] = String(v);
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => {
          cacheStore.set(k, String(v));
        },
        remove: (k) => {
          cacheStore.delete(k);
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      flush: () => {},
    },
    LockService: {
      getDocumentLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
  };

  if (opts.enableSheetsV4) {
    sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          get: (spreadsheetId, range) => {
            v4GetCalls.push({ spreadsheetId, range });
            if (typeof opts.onV4Get === 'function') {
              return opts.onV4Get(spreadsheetId, range);
            }
            return { values: [] };
          },
          append: (body, spreadsheetId, range, params) => {
            v4AppendCalls.push({ body, spreadsheetId, range, params });
            if (opts.failV4Append) {
              throw new Error('Simulated v4 append failure');
            }
            return { updates: { updatedRows: body.values.length } };
          },
          batchGet: (spreadsheetId, params) => {
            v4BatchGetCalls.push({ spreadsheetId, params });
            if (typeof opts.onV4BatchGet === 'function') {
              return opts.onV4BatchGet(spreadsheetId, params);
            }
            return { valueRanges: [] };
          },
        },
      },
    };
  }

  vm.createContext(sandbox);
  vm.runInContext(ANALYTICS_CODE, sandbox);
  return {
    sandbox,
    sheets,
    cacheStore,
    v4AppendCalls,
    v4BatchGetCalls,
    v4GetCalls,
    getTzReadCalls: () => tzReadCalls,
  };
}

console.log('▶ Running Outreach Parity, Locking & Schema-Safe Fix Tests...');

// 1. Requirement 1: extractDomainForAttributionSlug_ strips social suffixes & matches fallback-only leads
{
  const { sandbox } = loadOutreachSandbox();
  assert.strictEqual(
    sandbox.extractDomainForAttributionSlug_('', 'https://example.com (Twitter: @handle)'),
    'example.com',
    'Must strip Twitter suffix separated by space'
  );
  assert.strictEqual(
    sandbox.extractDomainForAttributionSlug_(
      '',
      'https://www.footyblog.es/contacto (LinkedIn: https://linkedin.com/company/footyblog)'
    ),
    'footyblog.es',
    'Must strip www., path, and LinkedIn suffix'
  );
  assert.strictEqual(
    sandbox.extractDomainForAttributionSlug_('', 'http://tactics.co.uk\t(Twitter: @tactics)'),
    'tactics.co.uk',
    'Must split on tab whitespace as well as spaces'
  );
  assert.strictEqual(
    sandbox.extractDomainForAttributionSlug_(
      'editor@actual.org',
      'https://other.com (Twitter: @x)'
    ),
    'actual.org',
    'Email domain must continue taking precedence over fallbackUrl'
  );

  // End-to-end syncOutreachAttribution matching a fallback-only row with appended Twitter suffix
  const headers = sandbox.HEADERS.slice();
  const enSheet = createMockSheet('Outreach - English', [
    headers,
    [
      'NEEDS_FALLBACK',
      'Some Unrelated Label',
      'Sports Media / Web',
      '',
      'Twitter DM',
      'https://example.com (Twitter: @handle)',
      'Subject',
      'Body',
      '',
      'Notes',
      '',
      '',
      '',
    ],
  ]);
  const syncEnv = loadOutreachSandbox({ sheets: { 'Outreach - English': enSheet } });
  const syncRes = syncEnv.sandbox.syncOutreachAttribution([
    {
      utm_source: 'example_com',
      cookieless_landings: 12,
      consented_visits: 5,
      game_starts: 3,
      press_kit_downloads: 1,
      last_referral_at: '2026-12-23T14:00:00.000Z',
    },
  ]);
  assert.strictEqual(
    syncRes.updatedRows,
    1,
    'Fallback-only lead with Twitter suffix must match partner slug'
  );
  assert.strictEqual(enSheet._rows[1][13], 12);
  assert.strictEqual(enSheet._rows[1][14], 5);
  assert.strictEqual(enSheet._rows[1][15], 3);
  assert.strictEqual(enSheet._rows[1][16], 1);
  assert.strictEqual(enSheet._rows[1][17], '2026-12-23T14:00:00.000Z');
  console.log(
    '  ✓ extractDomainForAttributionSlug_ strips social suffixes and syncOutreachAttribution matches fallback-only leads'
  );
}

// 2. Requirement 2: prospectAndAddDomain parity (parked domains, isBlockedPrimaryEmail, suppressed recipients, duplicate primary emails, deadlock-free tab creation)
{
  // 2a: Parked domains rejected before any HTTP call or sheet write
  const enSheet = createMockSheet('Outreach - English', [loadOutreachSandbox().sandbox.HEADERS]);
  const parkedEnv = loadOutreachSandbox({ sheets: { 'Outreach - English': enSheet } });
  const parkedRes = parkedEnv.sandbox.prospectAndAddDomain('https://www.mundomaldini.com', true);
  assert.strictEqual(parkedRes.success, false);
  assert.strictEqual(parkedRes.parked, true);
  assert.strictEqual(parkedRes.domain, 'mundomaldini.com');
  assert.strictEqual(
    parkedEnv.urlFetchCalls.length,
    0,
    'Parked domain must not trigger HTTP fetches'
  );
  assert.strictEqual(enSheet._rows.length, 1, 'Parked domain must not append any row');

  // 2b: Blocked primary prefixes & malformed emails filtered via isBlockedPrimaryEmail -> NEEDS_FALLBACK when only blocked emails exist
  const blockedSheet = createMockSheet('Outreach - English', [parkedEnv.sandbox.HEADERS]);
  const blockedEnv = loadOutreachSandbox({
    sheets: { 'Outreach - English': blockedSheet },
    onFetch: () => ({
      getResponseCode: () => 200,
      getHeaders: () => ({}),
      getContentText: () =>
        '<html><title>Blocked Only FC</title><body>noreply@blockedfc.example support@blockedfc.example admin@blockedfc.example bad@.invalid</body></html>',
    }),
  });
  const blockedRes = blockedEnv.sandbox.prospectAndAddDomain('blockedfc.example', false);
  assert.strictEqual(blockedRes.success, true);
  assert.strictEqual(blockedRes.email, '', 'All blocked/malformed emails must be filtered out');
  assert.strictEqual(blockedSheet._rows.length, 2);
  assert.strictEqual(
    blockedSheet._rows[1][0],
    'NEEDS_FALLBACK',
    'Lead with only blocked emails must route to NEEDS_FALLBACK'
  );
  assert.strictEqual(blockedSheet._rows[1][3], '');

  // 2c: Blocked email skipped in favor of valid editorial email on the same page
  const mixedSheet = createMockSheet('Outreach - English', [parkedEnv.sandbox.HEADERS]);
  const mixedEnv = loadOutreachSandbox({
    sheets: { 'Outreach - English': mixedSheet },
    onFetch: () => ({
      getResponseCode: () => 200,
      getHeaders: () => ({}),
      getContentText: () =>
        '<html><title>Mixed Media</title><body>support@mixedmedia.example editorial@mixedmedia.example</body></html>',
    }),
  });
  const mixedRes = mixedEnv.sandbox.prospectAndAddDomain('mixedmedia.example', false);
  assert.strictEqual(mixedRes.success, true);
  assert.strictEqual(mixedRes.email, 'editorial@mixedmedia.example');
  assert.strictEqual(mixedSheet._rows[1][0], 'PENDING_REVIEW');

  // 2d: Suppressed recipient skipped inside lock without appending row
  const headers = parkedEnv.sandbox.HEADERS;
  const esSuppressedSheet = createMockSheet('Outreach - Spanish', [
    headers,
    [
      'UNSUBSCRIBED',
      'Old Brand',
      'Medio Deportivo / Web',
      'press@shared-agency.example',
      'Web Form / Direct',
      'https://oldbrand.example',
      'Sub',
      'Body',
      '',
      'Opted out',
      '',
      '',
      '',
    ],
  ]);
  const enEmptySheet = createMockSheet('Outreach - English', [headers]);
  const suppressedEnv = loadOutreachSandbox({
    sheets: { 'Outreach - Spanish': esSuppressedSheet, 'Outreach - English': enEmptySheet },
    onFetch: () => ({
      getResponseCode: () => 200,
      getHeaders: () => ({}),
      getContentText: () =>
        '<html><title>New Sister Site</title><body>press@shared-agency.example</body></html>',
    }),
  });
  const suppressedRes = suppressedEnv.sandbox.prospectAndAddDomain('sistersite.example', false);
  assert.strictEqual(suppressedRes.success, false);
  assert.strictEqual(suppressedRes.suppressed, true);
  assert.strictEqual(suppressedRes.email, 'press@shared-agency.example');
  assert.strictEqual(enEmptySheet._rows.length, 1, 'Suppressed recipient must not be appended');

  // 2e: Duplicate primary email (non-suppressed PENDING_REVIEW) skipped inside lock
  const esDupEmailSheet = createMockSheet('Outreach - Spanish', [
    headers,
    [
      'PENDING_REVIEW',
      'Existing Partner',
      'Medio Deportivo / Web',
      'partners@shared-group.example',
      'Web Form / Direct',
      'https://existingpartner.example',
      'Sub',
      'Body',
      '',
      'Notes',
      '',
      '',
      '',
    ],
  ]);
  const enDupSheet = createMockSheet('Outreach - English', [headers]);
  const dupEmailEnv = loadOutreachSandbox({
    sheets: { 'Outreach - Spanish': esDupEmailSheet, 'Outreach - English': enDupSheet },
    onFetch: () => ({
      getResponseCode: () => 200,
      getHeaders: () => ({}),
      getContentText: () =>
        '<html><title>Another Brand</title><body>partners@shared-group.example</body></html>',
    }),
  });
  const dupEmailRes = dupEmailEnv.sandbox.prospectAndAddDomain('anotherbrand.example', false);
  assert.strictEqual(dupEmailRes.success, false);
  assert.strictEqual(dupEmailRes.duplicate, true);
  assert.strictEqual(dupEmailRes.email, 'partners@shared-group.example');
  assert.strictEqual(enDupSheet._rows.length, 1, 'Duplicate primary email must not be appended');

  // 2f: Deadlock-free auto-creation of missing tab from inside prospectAndAddDomain
  const missingTabEnv = loadOutreachSandbox({
    sheets: {},
    onFetch: () => ({
      getResponseCode: () => 200,
      getHeaders: () => ({}),
      getContentText: () =>
        '<html><title>Fresh FC</title><body>contact@freshfc.example</body></html>',
    }),
  });
  const freshRes = missingTabEnv.sandbox.prospectAndAddDomain('freshfc.example', false);
  assert.strictEqual(
    freshRes.success,
    true,
    'Missing tab setup inside prospectAndAddDomain must not deadlock'
  );
  assert.strictEqual(
    missingTabEnv.lockEvents.filter((e) => e.action === 'tryLock').length,
    1,
    'Must acquire ScriptLock exactly once without nested re-acquisition'
  );
  assert.strictEqual(missingTabEnv.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);

  console.log(
    '  ✓ prospectAndAddDomain enforces parked domains, isBlockedPrimaryEmail, suppressed/duplicate email checks, and deadlock-free tab setup'
  );
}

// 3. Requirement 3: setup_es and setup_en webhook dispatch uses withOutreachWriteLock_
{
  for (const action of ['setup_es', 'setup_en']) {
    const okEnv = loadOutreachSandbox({ apiToken: 'tok-123' });
    const okResp = JSON.parse(
      okEnv.sandbox
        .doPost({
          postData: { contents: JSON.stringify({ action, token: 'tok-123' }) },
        })
        .getContent()
    );
    assert.strictEqual(okResp.status, 'ok', `${action} must succeed when lock is free`);
    assert.strictEqual(okResp.action, action);
    assert.strictEqual(okEnv.lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(okEnv.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);

    const lockedEnv = loadOutreachSandbox({ apiToken: 'tok-123', forceLockContention: true });
    const lockedResp = JSON.parse(
      lockedEnv.sandbox
        .doPost({
          postData: { contents: JSON.stringify({ action, token: 'tok-123' }) },
        })
        .getContent()
    );
    assert.strictEqual(lockedResp.status, 'error');
    assert.strictEqual(lockedResp.code, 'locked');
    assert.strictEqual(lockedResp.retryable, true);
  }
  console.log(
    '  ✓ doPost setup_es and setup_en serialize under withOutreachWriteLock_ and return retryable locked error on contention'
  );
}

// 4. Requirement 4: handleOutreachReferral maps fields by live header order in both Sheets v4 and fallback paths
{
  const reorderedHeaders = [
    'Last Updated',
    'Custom Notes',
    'Landings',
    'Path',
    'Locale',
    'UTM Content',
    'UTM Campaign',
    'UTM Medium',
    'UTM Source',
    'UTC Date',
  ];

  const payload = {
    type: 'outreach_referral',
    url: 'https://playmaker.best/es/games/player-chain?utm_source=panenka&utm_medium=outreach_email',
    date: '2026-12-23',
    utm_source: 'panenka',
    utm_medium: 'outreach_email',
    utm_campaign: 'partner_outreach_es',
    utm_content: 'hero_cta',
    locale: 'es',
    path: '/es/games/player-chain',
  };

  // 4a: Sheets v4 warm fast path with reordered + extended headers
  const v4Env = loadAnalyticsSandbox({
    enableSheetsV4: true,
    initialCache: {
      sheet_headers_v1_outreach_referrals: JSON.stringify(reorderedHeaders),
    },
  });
  const v4Resp = JSON.parse(
    v4Env.sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()
  );
  assert.strictEqual(v4Resp.status, 'success');
  assert.strictEqual(v4Env.v4AppendCalls.length, 1);
  const v4Row = v4Env.v4AppendCalls[0].body.values[0];
  assert.strictEqual(v4Row.length, reorderedHeaders.length);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(v4Row[0]), 'Last Updated in col 0');
  assert.strictEqual(v4Row[1], '', 'Extra custom column must be empty string');
  assert.strictEqual(v4Row[2], 1, 'Landings in col 2');
  assert.strictEqual(v4Row[3], '/es/games/player-chain', 'Path in col 3');
  assert.strictEqual(v4Row[4], 'es', 'Locale in col 4');
  assert.strictEqual(v4Row[5], 'hero_cta', 'UTM Content in col 5');
  assert.strictEqual(v4Row[6], 'partner_outreach_es', 'UTM Campaign in col 6');
  assert.strictEqual(v4Row[7], 'outreach_email', 'UTM Medium in col 7');
  assert.strictEqual(v4Row[8], 'panenka', 'UTM Source in col 8');
  assert.strictEqual(v4Row[9], '2026-12-23', 'UTC Date in col 9');

  // 4b: SpreadsheetApp ensureOutreachReferralsHeaders_ fallback path with reordered + extended headers
  const refSheet = createMockSheet('Outreach_Referrals', [reorderedHeaders]);
  const fallbackEnv = loadAnalyticsSandbox({
    sheets: { Outreach_Referrals: refSheet },
    enableSheetsV4: true,
    failV4Append: true,
    initialCache: {
      sheet_headers_v1_outreach_referrals: JSON.stringify(reorderedHeaders),
    },
  });
  const fbResp = JSON.parse(
    fallbackEnv.sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()
  );
  assert.strictEqual(fbResp.status, 'success');
  assert.strictEqual(refSheet._rows.length, 2);
  const fbRow = refSheet._rows[1];
  assert.strictEqual(fbRow.length, reorderedHeaders.length);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(fbRow[0]), 'Fallback Last Updated in col 0');
  assert.strictEqual(fbRow[1], '', 'Fallback extra custom column must be empty string');
  assert.strictEqual(fbRow[2], 1, 'Fallback Landings in col 2');
  assert.strictEqual(fbRow[3], '/es/games/player-chain', 'Fallback Path in col 3');
  assert.strictEqual(fbRow[4], 'es', 'Fallback Locale in col 4');
  assert.strictEqual(fbRow[5], 'hero_cta', 'Fallback UTM Content in col 5');
  assert.strictEqual(fbRow[6], 'partner_outreach_es', 'Fallback UTM Campaign in col 6');
  assert.strictEqual(fbRow[7], 'outreach_email', 'Fallback UTM Medium in col 7');
  assert.strictEqual(fbRow[8], 'panenka', 'Fallback UTM Source in col 8');
  assert.strictEqual(fbRow[9], '2026-12-23', 'Fallback UTC Date in col 9');

  console.log(
    '  ✓ handleOutreachReferral maps values by live Outreach_Referrals header order on both Sheets v4 and fallback paths'
  );
}

// 5. Requirement 5: readProjectedEventsColumns_ passes UNFORMATTED_VALUE + SERIAL_NUMBER and toIsoTimestampCellString_ converts serial dates
{
  const env = loadAnalyticsSandbox();
  // Backward compatibility checks
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(new Date('2026-12-23T15:30:00.000Z')),
    '2026-12-23T15:30:00.000Z'
  );
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_('2026-12-23'),
    '2026-12-23T00:00:00.000Z'
  );
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_('2026-12-23T18:45:00.000Z'),
    '2026-12-23T18:45:00.000Z'
  );
  assert.strictEqual(env.sandbox.toIsoTimestampCellString_(0), '');
  assert.strictEqual(env.sandbox.toIsoTimestampCellString_(-5), '');
  assert.strictEqual(env.sandbox.toIsoTimestampCellString_(NaN), '');

  // Serial date conversion checks (Google Sheets epoch: 25569 = 1970-01-01T00:00:00.000Z)
  const serialEarly = Date.UTC(2026, 11, 20, 9, 0, 0) / 86400000 + 25569; // 2026-12-20T09:00:00.000Z
  const serialLate = Date.UTC(2026, 11, 23, 18, 30, 0) / 86400000 + 25569; // 2026-12-23T18:30:00.000Z
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(serialEarly),
    '2026-12-20T09:00:00.000Z'
  );
  assert.strictEqual(env.sandbox.toIsoTimestampCellString_(serialLate), '2026-12-23T18:30:00.000Z');

  // End-to-end computeOutreachAttributionRollup verifying batchGet options & maxTimestamp ordering
  const eventsHeaders = [
    'Timestamp',
    'Event Name',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];
  const eventsSheet = createMockSheet('Events', [
    eventsHeaders,
    [serialEarly, 'page_view', 'the_athletic', 'outreach_email', 'camp_en', 'cta_a'],
    [serialLate, 'game_start', 'the_athletic', 'outreach_email', 'camp_en', 'cta_a'],
  ]);
  const rollupEnv = loadAnalyticsSandbox({
    sheets: { Events: eventsSheet },
    enableSheetsV4: true,
    initialCache: {
      sheet_headers_v12_events: JSON.stringify(eventsHeaders),
    },
    onV4BatchGet: () => ({
      valueRanges: [
        { values: [[serialEarly, serialLate]] },
        { values: [['page_view', 'game_start']] },
        { values: [['the_athletic', 'the_athletic']] },
        { values: [['outreach_email', 'outreach_email']] },
        { values: [['camp_en', 'camp_en']] },
        { values: [['cta_a', 'cta_a']] },
      ],
    }),
  });

  const rollup = rollupEnv.sandbox.computeOutreachAttributionRollup();
  assert.strictEqual(rollupEnv.v4BatchGetCalls.length, 1);
  assert.strictEqual(
    rollupEnv.v4BatchGetCalls[0].params.valueRenderOption,
    'UNFORMATTED_VALUE',
    'batchGet must request UNFORMATTED_VALUE'
  );
  assert.strictEqual(
    rollupEnv.v4BatchGetCalls[0].params.dateTimeRenderOption,
    'SERIAL_NUMBER',
    'batchGet must request SERIAL_NUMBER'
  );
  assert.strictEqual(
    rollup.byPartner.the_athletic.last_referral_at,
    '2026-12-23T18:30:00.000Z',
    'maxTimestamp must order converted serial dates accurately'
  );
  assert.strictEqual(rollup.totals.last_referral_at, '2026-12-23T18:30:00.000Z');
  console.log(
    '  ✓ readProjectedEventsColumns_ requests UNFORMATTED_VALUE + SERIAL_NUMBER and toIsoTimestampCellString_ converts serial dates accurately'
  );
}

// 6. Requirement 6: toIsoTimestampCellString_ and computeOutreachAttributionRollup convert serial dates using spreadsheet timezone
{
  // 6a: Explicit non-UTC timezone conversions (positive, negative, fractional, DST, invalid fallback)
  const env = loadAnalyticsSandbox();
  // Wall-clock 2026-12-23 13:30:00 in America/New_York (EST = UTC-5) -> 2026-12-23T18:30:00.000Z
  const nyWinterSerial = Date.UTC(2026, 11, 23, 13, 30, 0) / 86400000 + 25569;
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(nyWinterSerial, 'America/New_York'),
    '2026-12-23T18:30:00.000Z',
    'America/New_York winter serial must shift by +5h to UTC'
  );

  // Wall-clock 2026-12-23 20:30:00 in Asia/Jerusalem (IST = UTC+2) -> 2026-12-23T18:30:00.000Z
  const jerusalemWinterSerial = Date.UTC(2026, 11, 23, 20, 30, 0) / 86400000 + 25569;
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(jerusalemWinterSerial, 'Asia/Jerusalem'),
    '2026-12-23T18:30:00.000Z',
    'Asia/Jerusalem winter serial must shift by -2h to UTC'
  );

  // Wall-clock 2026-12-23 18:30:00 in Asia/Kolkata (UTC+5:30) -> 2026-12-23T13:00:00.000Z
  const kolkataSerial = Date.UTC(2026, 11, 23, 18, 30, 0) / 86400000 + 25569;
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(kolkataSerial, 'Asia/Kolkata'),
    '2026-12-23T13:00:00.000Z',
    'Asia/Kolkata serial must shift by -5h30m to UTC'
  );

  // DST spring-forward boundary: 2026-03-08 03:30:00 in America/New_York (EDT = UTC-4) -> 2026-03-08T07:30:00.000Z
  const nyDstSerial = Date.UTC(2026, 2, 8, 3, 30, 0) / 86400000 + 25569;
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(nyDstSerial, 'America/New_York'),
    '2026-03-08T07:30:00.000Z',
    'America/New_York DST transition serial must use EDT (UTC-4)'
  );

  // Invalid timezone must fall back safely to UTC
  assert.strictEqual(
    env.sandbox.toIsoTimestampCellString_(nyWinterSerial, 'Invalid/Timezone'),
    '2026-12-23T13:30:00.000Z',
    'Invalid timezone must safely fall back to UTC'
  );

  // 6b: Implicit fallback to getSpreadsheetTimeZoneSafe_() when timeZone arg is omitted
  const jerusalemEnv = loadAnalyticsSandbox({ spreadsheetTimeZone: 'Asia/Jerusalem' });
  assert.strictEqual(
    jerusalemEnv.sandbox.toIsoTimestampCellString_(jerusalemWinterSerial),
    '2026-12-23T18:30:00.000Z',
    'Omitted timeZone must resolve spreadsheet timezone via getSpreadsheetTimeZoneSafe_()'
  );
  assert.strictEqual(jerusalemEnv.getTzReadCalls(), 1);

  // 6c: End-to-end computeOutreachAttributionRollup on a non-UTC spreadsheet resolves timezone once
  const eventsHeaders = [
    'Timestamp',
    'Event Name',
    'URL Source',
    'UTM Medium',
    'UTM Campaign',
    'UTM Content',
  ];
  const nyEarlySerial = Date.UTC(2026, 11, 20, 4, 0, 0) / 86400000 + 25569; // 09:00 UTC
  const nyLateSerial = Date.UTC(2026, 11, 23, 13, 30, 0) / 86400000 + 25569; // 18:30 UTC
  const eventsSheet = createMockSheet('Events', [
    eventsHeaders,
    [nyEarlySerial, 'page_view', 'the_athletic', 'outreach_email', 'camp_en', 'cta_a'],
    [nyLateSerial, 'game_start', 'the_athletic', 'outreach_email', 'camp_en', 'cta_a'],
  ]);
  const nyRollupEnv = loadAnalyticsSandbox({
    sheets: { Events: eventsSheet },
    spreadsheetTimeZone: 'America/New_York',
    enableSheetsV4: true,
    initialCache: {
      sheet_headers_v12_events: JSON.stringify(eventsHeaders),
    },
    onV4BatchGet: () => ({
      valueRanges: [
        { values: [[nyEarlySerial, nyLateSerial]] },
        { values: [['page_view', 'game_start']] },
        { values: [['the_athletic', 'the_athletic']] },
        { values: [['outreach_email', 'outreach_email']] },
        { values: [['camp_en', 'camp_en']] },
        { values: [['cta_a', 'cta_a']] },
      ],
    }),
  });

  const nyRollup = nyRollupEnv.sandbox.computeOutreachAttributionRollup();
  assert.strictEqual(
    nyRollup.byPartner.the_athletic.last_referral_at,
    '2026-12-23T18:30:00.000Z',
    'computeOutreachAttributionRollup must convert non-UTC serial dates to UTC ISO-8601'
  );
  assert.strictEqual(nyRollup.totals.last_referral_at, '2026-12-23T18:30:00.000Z');
  assert.strictEqual(
    nyRollupEnv.getTzReadCalls(),
    1,
    'computeOutreachAttributionRollup must resolve spreadsheet timezone once per rollup, not per row'
  );

  console.log(
    '  ✓ toIsoTimestampCellString_ and computeOutreachAttributionRollup convert non-UTC serial dates accurately without per-row timezone lookups'
  );
}

// ---------------------------------------------------------------------------
// 7. CSV-to-GAS parity, parent-group overlap tagging & zero audit defects
// ---------------------------------------------------------------------------
{
  const parseCsvSimple = (text) => {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        continue;
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    const headers = rows[0];
    return rows.slice(1).map((cols) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx] !== undefined ? cols[idx] : '';
      });
      return obj;
    });
  };

  const enCsv = parseCsvSimple(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_english_leads.csv'), 'utf8')
  );
  const esCsv = parseCsvSimple(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_spanish_leads.csv'), 'utf8')
  );

  const env = loadOutreachSandbox();
  const enGas = vm.runInContext('ENGLISH_LEADS', env.sandbox);
  const esGas = vm.runInContext('SPANISH_LEADS', env.sandbox);

  assert.strictEqual(enGas.length, enCsv.length, 'ENGLISH_LEADS length must match EN CSV');
  assert.strictEqual(esGas.length, esCsv.length, 'SPANISH_LEADS length must match ES CSV');

  for (const [label, csvRows, gasRows] of [
    ['EN', enCsv, enGas],
    ['ES', esCsv, esGas],
  ]) {
    for (let i = 0; i < csvRows.length; i++) {
      assert.strictEqual(
        csvRows[i]['Target Company'],
        gasRows[i].company,
        `${label}[${i}] company`
      );
      assert.strictEqual(csvRows[i]['Category'], gasRows[i].category, `${label}[${i}] category`);
      assert.strictEqual(csvRows[i]['Recipient Email'], gasRows[i].email, `${label}[${i}] email`);
      assert.ok(
        String(csvRows[i]['Recipient Email'] || '').trim().length > 0,
        `${label}[${i}] (${csvRows[i]['Target Company']}) must not have a blank Recipient Email`
      );
      assert.strictEqual(
        csvRows[i]['Fallback URL / Handle'],
        gasRows[i].fallbackUrl,
        `${label}[${i}] fallbackUrl`
      );
    }
  }

  // Ensure audited dormant/off-topic/blank leads are removed
  const allCompanies = new Set([...enGas, ...esGas].map((l) => l.company));
  for (const removed of ['These Football Times', 'Gamedle', 'La Pelotona']) {
    assert.strictEqual(
      allCompanies.has(removed),
      false,
      `Audited defective lead "${removed}" must not remain in committed leads`
    );
  }

  // Ensure multi-brand parent-group overlaps are tagged
  const enByCompany = new Map(enGas.map((l) => [l.company, l]));
  const esByCompany = new Map(esGas.map((l) => [l.company, l]));
  for (const name of ['Football365 (Planet Sport)', 'Planet Football (Football Quizzes)']) {
    assert.ok(
      enByCompany.get(name)?.category.includes('[Parent Group: Planet Sport Group]'),
      `${name} must carry Planet Sport Group parent-group tag`
    );
  }
  assert.strictEqual(
    enByCompany.get('Football365 (Planet Sport)').fallbackUrl,
    'https://www.football365.com/contact-us',
    'Football365 fallbackUrl must align with editorial contact page'
  );
  for (const name of [
    'Biwenger (Diario AS)',
    'Play Fútbol (Cadena SER)',
    'Los Tenores de ADN (Chile)',
  ]) {
    assert.ok(
      esByCompany.get(name)?.category.includes('[Parent Group: PRISA Media]'),
      `${name} must carry PRISA Media parent-group tag`
    );
  }

  console.log(
    '  ✓ CSV-to-GAS parity, zero blank/dormant/off-topic leads, and Planet Sport / PRISA Media parent-group tags verified'
  );
}

// 7. Modal decoupling: lock.releaseLock() executes strictly before showUiAlertIfAvailable() across all send, preflight, fallback, and setup paths
{
  const headers = loadOutreachSandbox().sandbox.HEADERS.slice();
  const validComplianceProps = {
    OUTREACH_SENDER_NAME: 'Playmaker Team',
    OUTREACH_REPLY_TO: 'partners@playmaker.best',
  };

  const assertReleaseBeforeAlert = (timeline, uiAlerts, label) => {
    assert.strictEqual(uiAlerts.length, 1, `${label}: expected exactly 1 UI alert`);
    assert.strictEqual(
      uiAlerts[0].lockHeldAtAlert,
      false,
      `${label}: ScriptLock must NOT be held when UI alert executes`
    );
    const releaseIdx = timeline.findIndex((e) => e.action === 'releaseLock');
    const alertIdx = timeline.findIndex((e) => e.action === 'ui.alert');
    assert.ok(releaseIdx !== -1, `${label}: releaseLock must run`);
    assert.ok(alertIdx > releaseIdx, `${label}: ui.alert must execute strictly after releaseLock`);
  };

  // 7a: batchSendActiveTabOutreach — compliance config error modal
  {
    const sheet = createMockSheet('Outreach - English', [headers]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      remainingQuota: 100,
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'missing_compliance_config');
    assert.strictEqual(res.resumeScheduled, false);
    assertReleaseBeforeAlert(env.timeline, env.uiAlerts, 'batchSend compliance error');
  }

  // 7b: batchSendActiveTabOutreach — quota reserve modal
  {
    const sheet = createMockSheet('Outreach - English', [headers]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      scriptProps: validComplianceProps,
      uiAvailable: true,
      remainingQuota: 10,
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'quota_reserve');
    assert.strictEqual(res.resumeScheduled, false);
    assertReleaseBeforeAlert(env.timeline, env.uiAlerts, 'batchSend quota reserve');
  }

  // 7c: batchSendActiveTabOutreach — empty tab modal
  {
    const sheet = createMockSheet('Outreach - English', [headers]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      scriptProps: validComplianceProps,
      uiAvailable: true,
      remainingQuota: 100,
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(res.sent, 0);
    assertReleaseBeforeAlert(env.timeline, env.uiAlerts, 'batchSend empty tab');
  }

  // 7d: batchSendActiveTabOutreach — summary modal after sending
  {
    const sheet = createMockSheet('Outreach - English', [
      headers,
      [
        'READY',
        'Test Media',
        'Sports Media / Web',
        'editor@testmedia.example',
        'Web Form',
        'https://testmedia.example',
        'Hello Playmaker',
        'Great football games for your readers.',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      scriptProps: validComplianceProps,
      uiAvailable: true,
      remainingQuota: 100,
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.sent, 1);
    assert.strictEqual(res.stoppedReason, 'completed');
    assertReleaseBeforeAlert(env.timeline, env.uiAlerts, 'batchSend summary');
  }

  // 7e: batchSendActiveTabOutreach — bounce circuit breaker modal runs after lock release
  {
    const sheet = createMockSheet('Outreach - English', [headers]);
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      scriptProps: {
        ...validComplianceProps,
        OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: futureIso,
      },
      uiAvailable: true,
      remainingQuota: 100,
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'bounce_circuit_breaker');
    assert.strictEqual(res.resumeScheduled, false);
    assertReleaseBeforeAlert(env.timeline, env.uiAlerts, 'batchSend bounce circuit breaker');
  }

  // 7f: sendDueFollowUps — compliance, quota, and summary modals all run after lock release
  {
    const enSheet = createMockSheet('Outreach - English', [headers]);
    const complianceEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      uiAvailable: true,
      remainingQuota: 100,
    });
    const compRes = complianceEnv.sandbox.sendDueFollowUps({ bypassGate: true, showAlert: true });
    assert.strictEqual(compRes.stoppedReason, 'missing_compliance_config');
    assertReleaseBeforeAlert(
      complianceEnv.timeline,
      complianceEnv.uiAlerts,
      'sendDueFollowUps compliance'
    );

    const quotaEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      scriptProps: validComplianceProps,
      uiAvailable: true,
      remainingQuota: 10,
    });
    const quotaRes = quotaEnv.sandbox.sendDueFollowUps({ bypassGate: true, showAlert: true });
    assert.strictEqual(quotaRes.stoppedReason, 'quota_reserve');
    assertReleaseBeforeAlert(quotaEnv.timeline, quotaEnv.uiAlerts, 'sendDueFollowUps quota');

    const dueSheet = createMockSheet('Outreach - English', [
      headers,
      [
        'SENT',
        'Due Partner',
        'Sports Media / Web',
        'due@partner.example',
        '',
        'https://partner.example',
        'Initial Subject',
        'Initial Body',
        '2026-12-10T10:00:00.000Z',
        'Sent',
        'thread-due-1',
        1,
        '2026-12-17',
      ],
    ]);
    const summaryEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': dueSheet },
      scriptProps: validComplianceProps,
      uiAvailable: true,
      remainingQuota: 100,
      gmailThreadsById: {
        'thread-due-1': {
          getFirstMessageSubject: () => 'Initial Subject',
          getMessages: () => [{ getFrom: () => 'Playmaker Team <partners@playmaker.best>' }],
        },
      },
    });
    const summaryRes = summaryEnv.sandbox.sendDueFollowUps({ bypassGate: true, showAlert: true });
    assert.strictEqual(summaryRes.sent, 1);
    assert.strictEqual(summaryRes.stoppedReason, 'completed');
    assertReleaseBeforeAlert(summaryEnv.timeline, summaryEnv.uiAlerts, 'sendDueFollowUps summary');
  }

  console.log(
    '  ✓ lock.releaseLock() executes strictly before showUiAlertIfAvailable() across all preflight, batch send, and follow-up modal paths'
  );
}

// 8. Locked auto-resume recovery: resumeBatchSendOutreach preserves RESUME_TAB_PROPERTY and reschedules retry when ScriptLock is busy
{
  const headers = loadOutreachSandbox().sandbox.HEADERS.slice();
  const enSheet = createMockSheet('Outreach - English', [
    headers,
    [
      'READY',
      'Resume FC',
      'Sports Media / Web',
      'resume@fc.example',
      '',
      'https://resumefc.example',
      'Resume Subject',
      'Resume Body',
      '',
      '',
      '',
      '',
      '',
    ],
  ]);
  const env = loadOutreachSandbox({
    sheets: { 'Outreach - English': enSheet },
    activeSheetName: 'Outreach - English',
    scriptProps: {
      OUTREACH_SENDER_NAME: 'Playmaker Team',
      OUTREACH_REPLY_TO: 'partners@playmaker.best',
      OUTREACH_RESUME_TAB: 'Outreach - English',
    },
    initialTriggers: [{ id: 'fired-resume-1', handler: 'resumeBatchSendOutreach' }],
    forceLockContention: true,
    remainingQuota: 100,
  });

  const lockedRes = env.sandbox.resumeBatchSendOutreach();
  assert.strictEqual(lockedRes.stoppedReason, 'locked');
  assert.strictEqual(lockedRes.resumeScheduled, true);
  assert.strictEqual(
    env.scriptProps.OUTREACH_RESUME_TAB,
    'Outreach - English',
    'RESUME_TAB_PROPERTY must be preserved when ScriptLock is busy'
  );
  assert.strictEqual(
    env.activeTriggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
    1,
    'A retry trigger must remain scheduled when ScriptLock is busy'
  );
  assert.strictEqual(env.createdTriggers.length, 1);
  assert.strictEqual(env.createdTriggers[0].delayMs, 2 * 60 * 1000);
  const firstTryLockIdx = env.timeline.findIndex((e) => e.action === 'tryLock');
  const firstDeleteIdx = env.timeline.findIndex((e) => e.action === 'trigger.delete');
  assert.ok(
    firstTryLockIdx !== -1 && (firstDeleteIdx === -1 || firstTryLockIdx < firstDeleteIdx),
    'resumeBatchSendOutreach must not delete pending triggers before trying ScriptLock'
  );

  // Once lock is free, resumeBatchSendOutreach clears trigger inside lock, sends row, and cleans up property
  env.setForceLockContention(false);
  const okRes = env.sandbox.resumeBatchSendOutreach();
  assert.strictEqual(okRes.sent, 1);
  assert.strictEqual(okRes.stoppedReason, 'completed');
  assert.strictEqual(okRes.resumeScheduled, false);
  assert.strictEqual(
    env.activeTriggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
    0,
    'Completed resume run must leave zero pending triggers'
  );
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(env.scriptProps, 'OUTREACH_RESUME_TAB'),
    false,
    'Completed resume run must clear RESUME_TAB_PROPERTY'
  );

  console.log(
    '  ✓ resumeBatchSendOutreach preserves RESUME_TAB_PROPERTY and reschedules retry when ScriptLock is busy, then cleans up on completion'
  );
}

// 9. Locked sparse resetErrorsToReady: acquires lock only after confirmation, writes only ERROR rows, preserves SENT/UNSUBSCRIBED
{
  const headers = loadOutreachSandbox().sandbox.HEADERS.slice();
  const makeRows = () => [
    headers,
    ['ERROR', 'Err 1', 'Media', 'e1@err.example', '', '', 'S', 'B', '', 'fail 1', '', '', ''],
    [
      'SENT',
      'Sent 1',
      'Media',
      's1@sent.example',
      '',
      '',
      'S',
      'B',
      '2026-12-20',
      'ok',
      '',
      '',
      '',
    ],
    [
      'UNSUBSCRIBED',
      'OptOut',
      'Media',
      'u1@opt.example',
      '',
      '',
      'S',
      'B',
      '',
      'optout',
      '',
      '',
      '',
    ],
    ['ERROR', 'Err 2', 'Media', 'e2@err.example', '', '', 'S', 'B', '', 'fail 2', '', '', ''],
    ['ERROR', 'Err 3', 'Media', 'e3@err.example', '', '', 'S', 'B', '', 'fail 3', '', '', ''],
  ];

  // 9a: Cancelled confirmation must not acquire ScriptLock or mutate rows
  {
    const sheet = createMockSheet('Outreach - English', makeRows());
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      uiAlertChoice: 'NO',
    });
    const cancelRes = env.sandbox.resetErrorsToReady();
    assert.strictEqual(cancelRes.reset, 0);
    assert.strictEqual(cancelRes.cancelled, true);
    assert.strictEqual(env.lockEvents.length, 0, 'Cancelled reset must not touch ScriptLock');
    assert.strictEqual(sheet._setValuesCalls.length, 0);
    assert.strictEqual(sheet._rows[1][0], 'ERROR');
  }

  // 9b: Confirmed reset acquires lock AFTER ui.alert, writes only ERROR rows (sparse fallback), flushes inside lock
  {
    const sheet = createMockSheet('Outreach - English', makeRows());
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      uiAlertChoice: 'YES',
    });
    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.reset, 3);
    assert.strictEqual(res.cancelled, false);
    const alertIdx = env.timeline.findIndex((e) => e.action === 'ui.alert');
    const lockIdx = env.timeline.findIndex((e) => e.action === 'tryLock');
    const flushIdx = env.timeline.findIndex((e) => e.action === 'flush');
    const releaseIdx = env.timeline.findIndex((e) => e.action === 'releaseLock');
    assert.ok(
      alertIdx !== -1 && lockIdx > alertIdx,
      'ScriptLock must be acquired only after ui.alert'
    );
    assert.ok(
      flushIdx > lockIdx && flushIdx < releaseIdx,
      'safeSpreadsheetFlush must run inside ScriptLock'
    );
    assert.strictEqual(env.uiAlerts[0].lockHeldAtAlert, false);
    assert.deepStrictEqual(
      sheet._setValuesCalls.map((c) => ({ startRow: c.startRow, numRows: c.numRows })),
      [
        { startRow: 2, numRows: 1 },
        { startRow: 5, numRows: 2 },
      ],
      'Sparse updates must target only ERROR row indices (2 and 5-6), never SENT (3) or UNSUBSCRIBED (4)'
    );
    assert.strictEqual(sheet._rows[1][0], 'READY');
    assert.strictEqual(sheet._rows[2][0], 'SENT');
    assert.strictEqual(sheet._rows[3][0], 'UNSUBSCRIBED');
    assert.strictEqual(sheet._rows[4][0], 'READY');
    assert.strictEqual(sheet._rows[5][0], 'READY');
  }

  // 9c: Sparse getRangeList fast path when Sheet.getRangeList is available
  {
    const sheet = createMockSheet('Outreach - English', makeRows(), { enableRangeList: true });
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      uiAlertChoice: 'YES',
    });
    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.reset, 3);
    assert.strictEqual(res.cancelled, false);
    assert.strictEqual(sheet._rangeListCalls.length, 1);
    assert.deepStrictEqual(Array.from(sheet._rangeListCalls[0].a1Ranges), ['A2', 'A5:A6']);
    assert.strictEqual(sheet._rangeListCalls[0].value, 'READY');
    assert.strictEqual(sheet._rows[2][0], 'SENT');
    assert.strictEqual(sheet._rows[3][0], 'UNSUBSCRIBED');
  }

  console.log(
    '  ✓ resetErrorsToReady acquires ScriptLock only after confirmation, writes only ERROR rows, and preserves SENT/UNSUBSCRIBED'
  );
}

// 10. Locked setupSpanishOutreachTab, setupEnglishOutreachTab, openFallbackCopySummary, and deadlock-free internal callers
{
  const headers = loadOutreachSandbox().sandbox.HEADERS.slice();

  // 10a: Direct setupSpanishOutreachTab & setupEnglishOutreachTab acquire ScriptLock and alert only after release
  for (const fnName of ['setupSpanishOutreachTab', 'setupEnglishOutreachTab']) {
    const env = loadOutreachSandbox({ uiAvailable: true });
    const res = env.sandbox[fnName]();
    assert.ok(res && res.tabName && res.totalLeads > 0);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    assert.strictEqual(env.uiAlerts.length, 1);
    assert.strictEqual(env.uiAlerts[0].lockHeldAtAlert, false);
    assert.ok(
      env.timeline.findIndex((e) => e.action === 'ui.alert') >
        env.timeline.findIndex((e) => e.action === 'releaseLock'),
      `${fnName}: UI alert must run after releaseLock`
    );

    const lockedEnv = loadOutreachSandbox({ forceLockContention: true });
    assert.throws(
      () => lockedEnv.sandbox[fnName](),
      (err) => err && err.code === 'locked',
      `${fnName} must fail with retryable locked error when ScriptLock is busy`
    );
  }

  // 10b: openFallbackCopySummary acquires ScriptLock around sheet writes & flush, and alerts after lock release
  {
    const enSheet = createMockSheet('Outreach - English', [
      headers,
      [
        'BOUNCED',
        'Bounce Co',
        'Sports Media / Web',
        'bounced@co.example',
        'Twitter DM',
        'https://twitter.com/bounceco',
        'Sub',
        'Body',
        '',
        'Hard bounce',
        '',
        '',
        '',
      ],
    ]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      uiAvailable: true,
    });
    const res = env.sandbox.openFallbackCopySummary();
    assert.strictEqual(res.total, 1);
    assert.strictEqual(res.bounced, 1);
    assert.strictEqual(res.sheetName, 'Fallback Queue');
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    assert.strictEqual(env.flushEvents.length, 1);
    assert.strictEqual(
      env.flushEvents[0].lockHeld,
      true,
      'Fallback Queue flush must run inside ScriptLock'
    );
    assert.strictEqual(env.uiAlerts.length, 1);
    assert.strictEqual(env.uiAlerts[0].lockHeldAtAlert, false);
    assert.ok(
      env.timeline.findIndex((e) => e.action === 'ui.alert') >
        env.timeline.findIndex((e) => e.action === 'releaseLock'),
      'openFallbackCopySummary alert must execute after lock release'
    );

    const lockedEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      forceLockContention: true,
    });
    assert.throws(
      () => lockedEnv.sandbox.openFallbackCopySummary(),
      (err) => err && err.code === 'locked',
      'openFallbackCopySummary must fail with retryable locked error on contention'
    );
  }

  // 10c: ingestVerifiedProspects auto-creates missing tab under existing ScriptLock without double-locking or modal
  {
    const ingestEnv = loadOutreachSandbox({ sheets: {}, uiAvailable: true });
    const ingestRes = ingestEnv.sandbox.ingestVerifiedProspects(
      [
        {
          domain: 'newfootballblog.example',
          company: 'New Football Blog',
          email: 'editor@newfootballblog.example',
          isSpanish: false,
          categoryKey: 'media',
        },
      ],
      false
    );
    assert.strictEqual(
      ingestRes.insertedReady + ingestRes.insertedPendingReview + ingestRes.insertedNeedsFallback,
      1
    );
    assert.strictEqual(ingestRes.details.length, 1);
    assert.strictEqual(
      ingestEnv.lockEvents.filter((e) => e.action === 'tryLock').length,
      1,
      'ingestVerifiedProspects must acquire ScriptLock exactly once when auto-creating missing tab'
    );
    assert.strictEqual(ingestEnv.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    assert.strictEqual(
      ingestEnv.uiAlerts.length,
      0,
      'ingestVerifiedProspects must not show a modal while holding ScriptLock'
    );
  }

  console.log(
    '  ✓ setupSpanishOutreachTab, setupEnglishOutreachTab, and openFallbackCopySummary acquire ScriptLock while internal callers avoid double-locking'
  );
}

// ---------------------------------------------------------------------------
// 11. Write-ahead SENDING claim, PropertiesService ledger & startup reconciliation
// ---------------------------------------------------------------------------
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

  const enSheet = createMockSheet('Outreach - English', [
    FULL_HEADERS,
    [
      'READY',
      'Ledger FC',
      'Media',
      'ledger-fc@example.com',
      '',
      '',
      'Pitch 1',
      'Body 1',
      '',
      '',
      '',
      '',
      '',
    ],
    [
      'READY',
      'Ledger FC Dup',
      'Media',
      'ledger-fc@example.com',
      '',
      '',
      'Pitch 2',
      'Body 2',
      '',
      '',
      '',
      '',
      '',
    ],
  ]);
  const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

  let failPostSendWrite = true;
  const origGetRange = enSheet.getRange;
  enSheet.getRange = (r, c, nr = 1, nc = 1) => {
    const range = origGetRange(r, c, nr, nc);
    return Object.assign({}, range, {
      setValues: (matrix) => {
        // Allow pre-send SENDING claim; fail post-send SENT writeback while failPostSendWrite is true
        if (failPostSendWrite && r === 2 && c === 1 && matrix[0] && matrix[0][0] === 'SENT') {
          throw new Error('Simulated Sheets writeback outage after Gmail delivery');
        }
        return range.setValues(matrix);
      },
    });
  };

  const sentEmails = [];
  const propsStore = {
    OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
    OUTREACH_REPLY_TO: 'alex@playmaker.best',
  };
  const outreachCode = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const sheetsMap = { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet };
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    Utilities: { sleep: () => {} },
    MailApp: { getRemainingDailyQuota: () => 100 },
    GmailApp: {
      createDraft: (to, subject, body, opts) => ({
        send: () => {
          sentEmails.push({ to, subject, body, opts });
          return { getThread: () => ({ getId: () => 'thr_ledger_1' }) };
        },
      }),
      sendEmail: (to, subject, body, opts) => {
        sentEmails.push({ to, subject, body, opts });
      },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null,
        setProperty: (k, v) => {
          propsStore[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsStore[k];
        },
      }),
    },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (name) => sheetsMap[name] || null,
        getActiveSheet: () => enSheet,
      }),
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => sheetsMap[name] || null,
        getActiveSheet: () => enSheet,
      }),
      flush: () => {},
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(outreachCode, sandbox);

  // Run 1: post-send writeback throws -> row stays SENDING, ledger records entry, duplicate row 3 skipped
  const run1 = sandbox.batchSendActiveTabOutreach('Outreach - English');
  assert.strictEqual(run1.sent, 1);
  assert.strictEqual(run1.skipped, 1);
  assert.strictEqual(run1.errors, 0);
  assert.strictEqual(sentEmails.length, 1);
  assert.strictEqual(
    enSheet._rows[1][0],
    'SENDING',
    'Row 2 must remain SENDING when post-send SENT writeback fails'
  );
  assert.strictEqual(enSheet._rows[2][0], 'SKIP', 'Duplicate row 3 must be skipped');
  assert.ok(
    propsStore.OUTREACH_PENDING_SENT_LEDGER,
    'OUTREACH_PENDING_SENT_LEDGER must record the unreconciled initial send'
  );
  const ledger1 = JSON.parse(propsStore.OUTREACH_PENDING_SENT_LEDGER);
  assert.strictEqual(ledger1.length, 1);
  assert.strictEqual(ledger1[0].k, 'i');
  assert.strictEqual(ledger1[0].e, 'ledger-fc@example.com');
  assert.strictEqual(ledger1[0].tid, 'thr_ledger_1');

  // Verify buildSuppressedRecipientsMap includes ledger entry even if row were reverted to READY
  const suppressedMap = sandbox.buildSuppressedRecipientsMap();
  assert.ok(
    suppressedMap.has('ledger-fc@example.com'),
    'buildSuppressedRecipientsMap must suppress pending ledger recipients'
  );

  // Run 2 (Sheets recovers): startup reconciliation restores row 2 to SENT and clears Script Property
  failPostSendWrite = false;
  const run2 = sandbox.batchSendActiveTabOutreach('Outreach - English');
  assert.strictEqual(run2.sent, 0, 'Reconciled row must not be emailed a second time');
  assert.strictEqual(sentEmails.length, 1);
  assert.strictEqual(
    enSheet._rows[1][0],
    'SENT',
    'Startup reconciliation must restore row 2 to SENT'
  );
  assert.strictEqual(enSheet._rows[1][10], 'thr_ledger_1', 'Reconciliation must restore Thread ID');
  assert.strictEqual(enSheet._rows[1][11], 1, 'Reconciliation must restore Follow-Up Stage = 1');
  assert.ok(enSheet._rows[1][12], 'Reconciliation must restore Next Action Date');
  assert.strictEqual(
    propsStore.OUTREACH_PENDING_SENT_LEDGER,
    undefined,
    'Reconciled entry must be removed from OUTREACH_PENDING_SENT_LEDGER'
  );

  // Verify ledger payload stays strictly bounded well below GAS 9 KB property limit
  const nowMs = Date.now();
  const manyEntries = [];
  for (let i = 0; i < 120; i++) {
    manyEntries.push({
      k: 'i',
      t: 'e',
      r: i + 2,
      e: `partner-${i}@long-domain-example.com`,
      ts: nowMs - (120 - i) * 1000,
      tid: `thr_very_long_id_${i}`,
      na: '2026-12-30',
      n: 'b',
    });
  }
  sandbox.savePendingSentLedger_(manyEntries, nowMs);
  assert.ok(
    propsStore.OUTREACH_PENDING_SENT_LEDGER.length <= 7500,
    `Ledger payload (${propsStore.OUTREACH_PENDING_SENT_LEDGER.length} bytes) must stay <= 7500 bytes (well below GAS 9 KB limit)`
  );

  console.log(
    '  ✓ Write-ahead SENDING claim, post-send ledger fallback, 9 KB payload bound, and startup reconciliation verified'
  );
}

console.log('✅ All Outreach Parity, Locking & Schema-Safe Fix Tests passed!');
