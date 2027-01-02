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
  const writeLog = [];
  const formatLog = [];
  const rangeListCalls = [];
  const sheet = {
    _name: name,
    _rows: rows,
    _appendCalls: [],
    _writeLog: writeLog,
    _formatLog: formatLog,
    _rangeListCalls: rangeListCalls,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map((r) => r.slice()),
    }),
    clearContents: () => {
      rows.length = 0;
    },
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
          writeLog.push({ op: 'setValue', startRow, startCol, val });
          while (rows.length < startRow) rows.push([]);
          while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
          rows[startRow - 1][startCol - 1] = val;
          return rangeApi;
        },
        setValues: (vals) => {
          writeLog.push({
            op: 'setValues',
            startRow,
            startCol,
            numRows: vals.length,
            numCols: vals[0] ? vals[0].length : 0,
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
        setBackground: (val) => {
          formatLog.push({ op: 'setBackground', startRow, startCol, numRows, numCols, val });
          return rangeApi;
        },
        setFontColor: (val) => {
          formatLog.push({ op: 'setFontColor', startRow, startCol, numRows, numCols, val });
          return rangeApi;
        },
        setFontWeight: (val) => {
          formatLog.push({ op: 'setFontWeight', startRow, startCol, numRows, numCols, val });
          return rangeApi;
        },
        setHorizontalAlignment: (val) => {
          formatLog.push({
            op: 'setHorizontalAlignment',
            startRow,
            startCol,
            numRows,
            numCols,
            val,
          });
          return rangeApi;
        },
        setVerticalAlignment: () => rangeApi,
        setWrap: () => rangeApi,
        setDataValidation: () => {
          formatLog.push({ op: 'setDataValidation', startRow, startCol, numRows, numCols });
          return rangeApi;
        },
        clearDataValidations: () => rangeApi,
      };
      return rangeApi;
    },
    appendRow: (row) => {
      const copy = row.slice();
      rows.push(copy);
      return copy;
    },
    deleteRow: (rowIndex) => {
      writeLog.push({ op: 'deleteRow', rowIndex });
      if (rowIndex >= 1 && rowIndex <= rows.length) {
        rows.splice(rowIndex - 1, 1);
      }
    },
    setFrozenRows: (count) => {
      formatLog.push({ op: 'setFrozenRows', count });
    },
    setColumnWidth: (col, width) => {
      formatLog.push({ op: 'setColumnWidth', col, width });
    },
  };
  if (sheetOpts.supportDeleteRows !== false) {
    sheet.deleteRows = (startRow, count) => {
      writeLog.push({ op: 'deleteRows', startRow, count });
      if (startRow >= 1 && count > 0 && startRow <= rows.length) {
        rows.splice(startRow - 1, count);
      }
    };
  }
  if (sheetOpts.supportRangeList !== false) {
    sheet.getRangeList = (a1Notations) => ({
      setValue: (val) => {
        const notations = Array.from(a1Notations);
        rangeListCalls.push({ a1Notations: notations, val });
        writeLog.push({ op: 'rangeListSetValue', a1Notations: notations, val });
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
  const alertCalls = [];
  const sentEmails = [];
  const triggers = (opts.initialTriggers || []).map((t) => ({
    id: t.id || 'trg-' + Math.random().toString(36).slice(2),
    handler: t.handler,
    getHandlerFunction: () => t.handler,
  }));
  const deletedTriggers = [];
  const createdTriggers = [];
  let lockHeld = false;
  let forceLockContention = Boolean(opts.forceLockContention);
  let flushCount = 0;

  const ss = {
    getId: () => 'outreach-sheet-id',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      const s = createMockSheet(name, []);
      sheets[name] = s;
      return s;
    },
    getActiveSheet: () =>
      (opts.activeSheetName && sheets[opts.activeSheetName]) ||
      sheets['Outreach - English'] ||
      sheets['Outreach - Spanish'] ||
      null,
  };

  const uiMock = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK' },
    alert: (title, body, buttonSet) => {
      const entry = { title, body, buttonSet, lockHeldAtAlert: lockHeld };
      alertCalls.push(entry);
      timeline.push({ event: 'alert', title, lockHeld });
      if (typeof opts.onAlert === 'function') {
        return opts.onAlert(entry);
      }
      if (buttonSet === 'YES_NO') {
        return opts.confirmResponse || 'YES';
      }
      return 'OK';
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
    MailApp: {
      getRemainingDailyQuota: () =>
        typeof opts.remainingQuota === 'number' ? opts.remainingQuota : 100,
    },
    GmailApp: {
      createDraft: (recipient, subject, body, sendOptions) => ({
        send: () => {
          sentEmails.push({ recipient, subject, body, sendOptions });
          return {
            getThread: () => ({
              getId: () => 'thread-' + sentEmails.length,
            }),
          };
        },
      }),
      getThreadById: () => null,
      search: () => [],
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (trg) => {
        const idx = triggers.indexOf(trg);
        if (idx !== -1) triggers.splice(idx, 1);
        deletedTriggers.push(trg.handler || trg.getHandlerFunction());
        timeline.push({
          event: 'deleteTrigger',
          handler: trg.handler || trg.getHandlerFunction(),
          lockHeld,
        });
      },
      newTrigger: (handler) => ({
        timeBased: () => ({
          after: (delayMs) => ({
            create: () => {
              const created = {
                handler,
                delayMs,
                getHandlerFunction: () => handler,
              };
              triggers.push(created);
              createdTriggers.push({ handler, delayMs });
              timeline.push({ event: 'createTrigger', handler, delayMs, lockHeld });
              return created;
            },
          }),
        }),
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
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      getUi: () => {
        if (opts.uiAvailable) return uiMock;
        throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
      },
      flush: () => {
        flushCount++;
        timeline.push({ event: 'flush', lockHeld });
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
          lockEvents.push({ action: 'tryLock', waitMs, alreadyHeld: lockHeld });
          timeline.push({ event: 'tryLock', waitMs, alreadyHeld: lockHeld });
          if (forceLockContention) return false;
          if (lockHeld) {
            throw new Error('Nested ScriptLock deadlock detected');
          }
          lockHeld = true;
          return true;
        },
        releaseLock: () => {
          lockEvents.push({ action: 'releaseLock' });
          timeline.push({ event: 'releaseLock' });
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
    alertCalls,
    sentEmails,
    triggers,
    deletedTriggers,
    createdTriggers,
    getFlushCount: () => flushCount,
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

// 3. Requirement 3: setup_es, setup_en, and setup_pt webhook dispatch use withOutreachExclusiveMutationLock_
{
  for (const action of ['setup_es', 'setup_en', 'setup_pt']) {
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
    // Lease acquire (1) + write lock (1) + owner-verified lease release (1)
    assert.strictEqual(okEnv.lockEvents.filter((e) => e.action === 'tryLock').length, 3);
    assert.strictEqual(okEnv.lockEvents.filter((e) => e.action === 'releaseLock').length, 3);
    assert.strictEqual(
      okEnv.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      `${action} must release OUTREACH_SEND_LEASE after completion`
    );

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
    '  ✓ doPost setup_es, setup_en, and setup_pt serialize under withOutreachExclusiveMutationLock_ and return retryable locked error on contention'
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
    'First Seen',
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
      sheet_headers_v2_outreach_referrals: JSON.stringify(reorderedHeaders),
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
  assert.strictEqual(v4Row[9], v4Row[0].slice(0, 10), 'Server-derived UTC Date in col 9');
  assert.strictEqual(v4Row[10], v4Row[0], 'First Seen in col 10');

  // 4b: SpreadsheetApp ensureOutreachReferralsHeaders_ fallback path with reordered + extended headers
  const refSheet = createMockSheet('Outreach_Referrals', [reorderedHeaders]);
  const fallbackEnv = loadAnalyticsSandbox({
    sheets: { Outreach_Referrals: refSheet },
    enableSheetsV4: true,
    failV4Append: true,
    initialCache: {
      sheet_headers_v2_outreach_referrals: JSON.stringify(reorderedHeaders),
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
  assert.strictEqual(fbRow[9], fbRow[0].slice(0, 10), 'Fallback server-derived UTC Date in col 9');
  assert.strictEqual(fbRow[10], fbRow[0], 'Fallback First Seen in col 10');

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
  for (const removed of [
    'These Football Times',
    'Gamedle',
    'La Pelotona',
    'Breaking The Lines',
    'The Set Pieces',
  ]) {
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

// ---------------------------------------------------------------------------
// 8. Write-ahead SENDING claim, PropertiesService ledger & startup reconciliation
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

// ---------------------------------------------------------------------------
// 9. Decoupled modals: lock.releaseLock() executes strictly before showUiAlertIfAvailable()
//    across all send/preflight alert paths (including bounce breaker) + openFallbackCopySummary
// ---------------------------------------------------------------------------
{
  const BASE_HEADERS = [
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

  const assertReleaseBeforeAlert = (env, label) => {
    assert.strictEqual(env.alertCalls.length, 1, `${label}: expected 1 UI alert`);
    assert.strictEqual(
      env.alertCalls[0].lockHeldAtAlert,
      false,
      `${label}: ScriptLock must NOT be held during showUiAlertIfAvailable()`
    );
    const releaseIdx = env.timeline.findIndex((e) => e.event === 'releaseLock');
    const alertIdx = env.timeline.findIndex((e) => e.event === 'alert');
    assert.ok(releaseIdx !== -1, `${label}: expected releaseLock event`);
    assert.ok(alertIdx > releaseIdx, `${label}: releaseLock must happen strictly before alert`);
  };

  // 9a: validateOutreachSendPreflight_ compliance config error alert (via batchSendActiveTabOutreach)
  {
    const sheet = createMockSheet('Outreach - English', [BASE_HEADERS]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      scriptProps: {}, // missing OUTREACH_SENDER_NAME & OUTREACH_REPLY_TO
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'missing_compliance_config');
    assert.strictEqual(res.resumeScheduled, false);
    assertReleaseBeforeAlert(env, 'preflight compliance error');
  }

  // 9b: validateOutreachSendPreflight_ bounce circuit breaker alert (via batchSendActiveTabOutreach)
  {
    const sheet = createMockSheet('Outreach - English', [BASE_HEADERS]);
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: futureIso,
      },
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'bounce_circuit_breaker');
    assertReleaseBeforeAlert(env, 'preflight bounce circuit breaker');
  }

  // 9c: validateOutreachSendPreflight_ quota reserve alert (via batchSendActiveTabOutreach)
  {
    const sheet = createMockSheet('Outreach - English', [BASE_HEADERS]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      remainingQuota: 10,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_QUOTA_RESERVE: '15',
      },
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'quota_reserve');
    assertReleaseBeforeAlert(env, 'preflight quota reserve');
  }

  // 9d: batchSendActiveTabOutreach empty tab alert
  {
    const sheet = createMockSheet('Outreach - English', [BASE_HEADERS]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
      },
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(res.sent, 0);
    assertReleaseBeforeAlert(env, 'batchSend empty tab');
  }

  // 9e: batchSendActiveTabOutreach normal summary alert
  {
    const sheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'READY',
        'Goal Digest',
        'Media',
        'editor@goaldigest.example',
        '',
        '',
        'Partnership idea',
        'Hello from Playmaker! Reply STOP to opt out.',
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
      uiAvailable: true,
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
      },
    });
    const res = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(res.sent, 1);
    assertReleaseBeforeAlert(env, 'batchSend summary');
  }

  // 9f: sendDueFollowUps summary alert + preflight alert paths
  {
    const enSheet = createMockSheet('Outreach - English', [BASE_HEADERS]);
    const esSheet = createMockSheet('Outreach - Spanish', [BASE_HEADERS]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      uiAvailable: true,
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
      },
    });
    const res = env.sandbox.sendDueFollowUps({ showAlert: true });
    assert.strictEqual(res.stoppedReason, 'completed');
    assert.strictEqual(res.sent, 0);
    assertReleaseBeforeAlert(env, 'sendDueFollowUps summary');

    // Follow-up preflight compliance alert must also run after lock release
    const badCfgEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      uiAvailable: true,
      scriptProps: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
    });
    const badCfgRes = badCfgEnv.sandbox.sendDueFollowUps({ showAlert: true });
    assert.strictEqual(badCfgRes.stoppedReason, 'missing_compliance_config');
    assertReleaseBeforeAlert(badCfgEnv, 'sendDueFollowUps preflight compliance');
  }

  // 9g: openFallbackCopySummary alert runs strictly after ScriptLock release
  {
    const enSheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'NEEDS_FALLBACK',
        'Footy Pod',
        'Podcast',
        '',
        'Contact Form',
        'https://footypod.example/contact',
        'Sub',
        'Body',
        '',
        '',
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
    assert.strictEqual(res.needsFallback, 1);
    assert.strictEqual(res.sheetName, 'Fallback Queue');
    assertReleaseBeforeAlert(env, 'openFallbackCopySummary');
    const flushIdx = env.timeline.findIndex((e) => e.event === 'flush');
    const releaseIdx = env.timeline.findIndex((e) => e.event === 'releaseLock');
    assert.ok(flushIdx !== -1 && flushIdx < releaseIdx, 'flush must occur before releaseLock');

    // Contention throws retryable code: 'locked' without mutating Fallback Queue
    const lockedEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      uiAvailable: true,
      forceLockContention: true,
    });
    assert.throws(
      () => lockedEnv.sandbox.openFallbackCopySummary(),
      (err) => err && err.code === 'locked'
    );
    assert.strictEqual(lockedEnv.sheets['Fallback Queue'], undefined);
  }

  console.log(
    '  ✓ All send/preflight alert paths (including bounce breaker) and openFallbackCopySummary release ScriptLock before showUiAlertIfAvailable()'
  );
}

// ---------------------------------------------------------------------------
// 10. Locked auto-resume recovery in resumeBatchSendOutreach()
// ---------------------------------------------------------------------------
{
  const BASE_HEADERS = [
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
    BASE_HEADERS,
    [
      'READY',
      'Pitch Weekly',
      'Newsletter',
      'hi@pitchweekly.example',
      '',
      '',
      'Playmaker Collab',
      'Hello! Reply STOP to opt out.',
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
    forceLockContention: true,
    remainingQuota: 100,
    scriptProps: {
      OUTREACH_SENDER_NAME: 'Playmaker Team',
      OUTREACH_REPLY_TO: 'partners@playmaker.best',
      OUTREACH_RESUME_TAB: 'Outreach - English',
    },
    initialTriggers: [{ id: 'fired-resume-1', handler: 'resumeBatchSendOutreach' }],
  });

  // 10a: When ScriptLock is busy, RESUME_TAB_PROPERTY is preserved and a retry trigger is scheduled
  const lockedRes = env.sandbox.resumeBatchSendOutreach();
  assert.strictEqual(lockedRes.stoppedReason, 'locked');
  assert.strictEqual(lockedRes.resumeScheduled, true);
  assert.strictEqual(
    env.scriptProps.OUTREACH_RESUME_TAB,
    'Outreach - English',
    'RESUME_TAB_PROPERTY must be preserved when ScriptLock is busy'
  );
  assert.strictEqual(
    env.triggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
    1,
    'A retry trigger must remain scheduled when ScriptLock is busy'
  );
  const firstTryLockIdx = env.timeline.findIndex((e) => e.event === 'tryLock');
  const firstDeleteIdx = env.timeline.findIndex((e) => e.event === 'deleteTrigger');
  assert.ok(
    firstTryLockIdx !== -1 && (firstDeleteIdx === -1 || firstTryLockIdx < firstDeleteIdx),
    'resumeBatchSendOutreach must not delete pending resume triggers before attempting ScriptLock'
  );

  // 10b: Once ScriptLock is free, resumeBatchSendOutreach clears trigger inside lock, sends row, and cleans up
  env.setForceLockContention(false);
  const resumedRes = env.sandbox.resumeBatchSendOutreach();
  assert.strictEqual(resumedRes.stoppedReason, 'completed');
  assert.strictEqual(resumedRes.sent, 1);
  assert.strictEqual(resumedRes.resumeScheduled, false);
  assert.strictEqual(
    env.triggers.filter((t) => t.getHandlerFunction() === 'resumeBatchSendOutreach').length,
    0,
    'Completed auto-resume must clear pending resume triggers'
  );
  assert.strictEqual(
    env.scriptProps.OUTREACH_RESUME_TAB,
    undefined,
    'Completed auto-resume must clear RESUME_TAB_PROPERTY'
  );

  console.log(
    '  ✓ resumeBatchSendOutreach preserves RESUME_TAB_PROPERTY and reschedules retry when ScriptLock is busy'
  );
}

// ---------------------------------------------------------------------------
// 11. Sparse, locked resetErrorsToReady() after operator confirmation
// ---------------------------------------------------------------------------
{
  const BASE_HEADERS = [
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

  // 11a: Cancelled confirmation acquires 0 locks and mutates 0 rows
  {
    const sheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      ['ERROR', 'Err1', 'Media', 'e1@ex.com', '', '', 'S', 'B', '', ''],
    ]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      confirmResponse: 'NO',
    });
    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.reset, 0);
    assert.strictEqual(res.cancelled, true);
    assert.strictEqual(env.lockEvents.length, 0, 'Cancelled reset must not acquire ScriptLock');
    assert.strictEqual(sheet._rows[1][0], 'ERROR');
  }

  // 11b: Confirmed reset acquires ScriptLock ONLY after alert, writes ONLY ERROR rows (RangeList path),
  //      flushes before release, and preserves concurrent SENT / UNSUBSCRIBED rows
  {
    const sheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      ['ERROR', 'Err1', 'Media', 'e1@ex.com', '', '', 'S', 'B', '', ''],
      ['SENT', 'Sent1', 'Media', 's1@ex.com', '', '', 'S', 'B', '2026-12-20', 'Sent'],
      ['ERROR', 'Err2', 'Media', 'e2@ex.com', '', '', 'S', 'B', '', ''],
      ['ERROR', 'Err3', 'Media', 'e3@ex.com', '', '', 'S', 'B', '', ''],
      ['UNSUBSCRIBED', 'Unsub1', 'Media', 'u1@ex.com', '', '', 'S', 'B', '2026-12-21', 'Opt out'],
    ]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      confirmResponse: 'YES',
      onAlert: () => {
        // Simulate concurrent webhook changing row 2 from ERROR to UNSUBSCRIBED while modal is open
        sheet._rows[1][0] = 'UNSUBSCRIBED';
        return 'YES';
      },
    });
    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.reset, 2);
    assert.strictEqual(res.cancelled, false);
    assert.strictEqual(env.alertCalls[0].lockHeldAtAlert, false);
    const alertIdx = env.timeline.findIndex((e) => e.event === 'alert');
    const firstTryLockIdx = env.timeline.findIndex((e) => e.event === 'tryLock');
    const tryLockIndices = env.timeline
      .map((e, idx) => (e.event === 'tryLock' ? idx : -1))
      .filter((idx) => idx !== -1);
    const releaseIndices = env.timeline
      .map((e, idx) => (e.event === 'releaseLock' ? idx : -1))
      .filter((idx) => idx !== -1);
    const flushIdx = env.timeline.findIndex((e) => e.event === 'flush');
    assert.ok(alertIdx < firstTryLockIdx, 'Confirmation alert must complete before lease/lock');
    assert.strictEqual(
      tryLockIndices.length,
      3,
      'Expected lease acquire, write lock, lease release'
    );
    assert.strictEqual(releaseIndices.length, 3, 'Expected matching ScriptLock releases');
    assert.ok(
      tryLockIndices[1] < flushIdx && flushIdx < releaseIndices[1],
      'Flush must happen inside write ScriptLock'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'resetErrorsToReady must release OUTREACH_SEND_LEASE after completion'
    );
    assert.deepStrictEqual(sheet._rangeListCalls, [{ a1Notations: ['A4:A5'], val: 'READY' }]);
    assert.strictEqual(sheet._rows[1][0], 'UNSUBSCRIBED', 'Concurrent UNSUBSCRIBED must survive');
    assert.strictEqual(sheet._rows[2][0], 'SENT', 'SENT row must remain untouched');
    assert.strictEqual(sheet._rows[3][0], 'READY');
    assert.strictEqual(sheet._rows[4][0], 'READY');
    assert.strictEqual(sheet._rows[5][0], 'UNSUBSCRIBED', 'UNSUBSCRIBED row must remain untouched');
  }

  // 11c: Fallback path (without getRangeList) writes only contiguous ERROR runs, never touching SENT/UNSUBSCRIBED
  {
    const sheet = createMockSheet(
      'Outreach - English',
      [
        BASE_HEADERS,
        ['ERROR', 'Err1', 'Media', 'e1@ex.com', '', '', 'S', 'B', '', ''],
        ['SENT', 'Sent1', 'Media', 's1@ex.com', '', '', 'S', 'B', '', ''],
        ['ERROR', 'Err2', 'Media', 'e2@ex.com', '', '', 'S', 'B', '', ''],
        ['UNSUBSCRIBED', 'Unsub1', 'Media', 'u1@ex.com', '', '', 'S', 'B', '', ''],
      ],
      { supportRangeList: false }
    );
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': sheet },
      activeSheetName: 'Outreach - English',
    });
    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.reset, 2);
    assert.strictEqual(res.cancelled, false);
    assert.strictEqual(sheet._writeLog.length, 2);
    assert.deepStrictEqual(
      sheet._writeLog.map((w) => ({ op: w.op, startRow: w.startRow, numRows: w.numRows })),
      [
        { op: 'setValues', startRow: 2, numRows: 1 },
        { op: 'setValues', startRow: 4, numRows: 1 },
      ]
    );
    assert.strictEqual(sheet._rows[1][0], 'READY');
    assert.strictEqual(sheet._rows[2][0], 'SENT');
    assert.strictEqual(sheet._rows[3][0], 'READY');
    assert.strictEqual(sheet._rows[4][0], 'UNSUBSCRIBED');
  }

  console.log(
    '  ✓ resetErrorsToReady acquires ScriptLock only after confirmation, writes only ERROR rows, flushes, and preserves SENT/UNSUBSCRIBED'
  );
}

// ---------------------------------------------------------------------------
// 12. Locked setupSpanishOutreachTab / setupEnglishOutreachTab without nested deadlock
// ---------------------------------------------------------------------------
{
  // 12a: Direct menu calls acquire OUTREACH_SEND_LEASE + ScriptLock, release both, and show alert strictly after release
  for (const [fnName, expectedTab] of [
    ['setupSpanishOutreachTab', 'Outreach - Spanish'],
    ['setupEnglishOutreachTab', 'Outreach - English'],
    ['setupPortugueseOutreachTab', 'Outreach - Portuguese'],
  ]) {
    const env = loadOutreachSandbox({ uiAvailable: true });
    const res = env.sandbox[fnName]();
    assert.strictEqual(res.tabName, expectedTab);
    // Lease acquire (1) + write lock (1) + owner-verified lease release (1)
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'tryLock').length, 3);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'releaseLock').length, 3);
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      `${fnName} must release OUTREACH_SEND_LEASE after completion`
    );
    assert.strictEqual(env.alertCalls.length, 1);
    assert.strictEqual(env.alertCalls[0].lockHeldAtAlert, false);
    const lastReleaseIdx = env.timeline.map((e) => e.event).lastIndexOf('releaseLock');
    const alertIdx = env.timeline.findIndex((e) => e.event === 'alert');
    assert.ok(lastReleaseIdx !== -1 && alertIdx > lastReleaseIdx);

    const lockedEnv = loadOutreachSandbox({ uiAvailable: true, forceLockContention: true });
    const lockedRes = lockedEnv.sandbox[fnName]();
    assert.strictEqual(lockedRes.locked, true);
    assert.strictEqual(lockedRes.skipped, true);
    assert.strictEqual(lockedRes.stoppedReason, 'locked');
    assert.strictEqual(lockedEnv.alertCalls.length, 1);
    assert.strictEqual(lockedEnv.alertCalls[0].lockHeldAtAlert, false);
  }

  // 12b: ingestVerifiedProspects initializes missing tabs inside its single ScriptLock without double-locking
  {
    const env = loadOutreachSandbox({ uiAvailable: true });
    const summary = env.sandbox.ingestVerifiedProspects(
      [
        {
          domain: 'freshclubblog.example',
          company: 'Fresh Club Blog',
          email: 'editor@freshclubblog.example',
          language: 'en',
        },
      ],
      false
    );
    assert.strictEqual(
      summary.insertedReady + summary.insertedPendingReview + summary.insertedNeedsFallback,
      1
    );
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'tryLock').length, 1);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
    assert.strictEqual(
      env.alertCalls.length,
      0,
      'Internal tab setup inside ingestVerifiedProspects must not show UI alerts while locked'
    );
  }

  console.log(
    '  ✓ setupSpanishOutreachTab and setupEnglishOutreachTab acquire ScriptLock directly while internal locked callers avoid double-locking'
  );
}

// ---------------------------------------------------------------------------
// 13. Send-lease separation: ScriptLock released across Gmail/sleep, concurrent
//     doPost webhooks succeed, lease contention/heartbeat/expiry, & lock-trace benchmark
// ---------------------------------------------------------------------------
{
  const BASE_HEADERS = [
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

  // 13a & 13b: ScriptLock is never held during GmailApp or Utilities.sleep across all 3 runners,
  //            and concurrent doPost webhooks (ingest_verified_prospects + sync_outreach_attribution)
  //            acquire ScriptLock and return status: 'ok' during Gmail dispatch and pacing sleep.
  {
    const enSheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'READY',
        'Goal Digest',
        'Media',
        'editor@goaldigest.example',
        '',
        '',
        'Collab 1',
        'Hello from Playmaker! Reply STOP to opt out.',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Pitch Weekly',
        'Newsletter',
        'hi@pitchweekly.example',
        '',
        '',
        'Collab 2',
        'Hello from Playmaker! Reply STOP to opt out.',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENT',
        'Due Partner',
        'Blog',
        'due@partner.example',
        '',
        '',
        'Initial Subj',
        'Initial Body',
        '2026-12-01T10:00:00.000Z',
        'Initial note',
        'thr_due_1',
        1,
        '2026-12-10',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      BASE_HEADERS,
      [
        'READY',
        'Fútbol Diario',
        'Media',
        'hola@futboldiario.example',
        '',
        '',
        'Idea Playmaker',
        'Hola! Responde con "baja" para no recibir más correos.',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);

    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_API_TOKEN: 'secret-tok',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
      },
    });

    const lockHeldObservations = [];
    const webhookResults = [];
    let isLockHeld = false;
    let webhookDuringSendRan = false;
    let webhookDuringSleepRan = false;

    env.sandbox.LockService = {
      getScriptLock: () => ({
        tryLock: (waitMs) => {
          if (isLockHeld) {
            return false;
          }
          isLockHeld = true;
          env.lockEvents.push({ action: 'tryLock', waitMs });
          return true;
        },
        releaseLock: () => {
          isLockHeld = false;
          env.lockEvents.push({ action: 'releaseLock' });
        },
      }),
    };

    const mockDueThread = {
      getId: () => 'thr_due_1',
      getFirstMessageSubject: () => 'Initial Subj',
      getMessages: () => [
        {
          isDraft: () => false,
          getFrom: () => 'partners@playmaker.best',
          getTo: () => 'due@partner.example',
          getSubject: () => 'Initial Subj',
          getPlainBody: () => 'Initial Body',
        },
      ],
    };

    env.sandbox.GmailApp = {
      createDraft: (recipient, subject, body, sendOptions) => {
        lockHeldObservations.push({ op: 'createDraft', lockHeld: isLockHeld });
        return {
          send: () => {
            lockHeldObservations.push({ op: 'draft.send', lockHeld: isLockHeld });
            if (!webhookDuringSendRan) {
              webhookDuringSendRan = true;
              const resp = env.sandbox.doPost({
                parameter: { token: 'secret-tok' },
                postData: {
                  contents: JSON.stringify({
                    action: 'ingest_verified_prospects',
                    token: 'secret-tok',
                    isSpanish: false,
                    prospects: [
                      {
                        domain: 'concurrent-ingest.example',
                        company: 'Concurrent Ingest FC',
                        email: 'hello@concurrent-ingest.example',
                        mxVerified: true,
                        relevanceScore: 5,
                      },
                    ],
                  }),
                },
              });
              webhookResults.push({
                phase: 'during_gmail_send',
                body: JSON.parse(resp.getContent()),
              });
            }
            env.sentEmails.push({ recipient, subject, body, sendOptions });
            return { getThread: () => ({ getId: () => 'thr_' + env.sentEmails.length }) };
          },
          deleteDraft: () => {},
        };
      },
      getThreadById: (id) => {
        lockHeldObservations.push({ op: 'getThreadById', lockHeld: isLockHeld });
        return id === 'thr_due_1' ? mockDueThread : null;
      },
      getMessagesForThreads: (threads) => {
        lockHeldObservations.push({ op: 'getMessagesForThreads', lockHeld: isLockHeld });
        return threads.map((t) => t.getMessages());
      },
      sendEmail: (recipient, subject, body, sendOptions) => {
        lockHeldObservations.push({ op: 'sendEmail', lockHeld: isLockHeld });
        env.sentEmails.push({ recipient, subject, body, sendOptions });
      },
      search: () => [],
    };

    env.sandbox.Utilities = Object.assign({}, env.sandbox.Utilities, {
      sleep: (ms) => {
        lockHeldObservations.push({ op: 'Utilities.sleep', ms, lockHeld: isLockHeld });
        if (!webhookDuringSleepRan) {
          webhookDuringSleepRan = true;
          const resp = env.sandbox.doPost({
            parameter: { token: 'secret-tok' },
            postData: {
              contents: JSON.stringify({
                action: 'sync_outreach_attribution',
                token: 'secret-tok',
                partners: [
                  {
                    slug: 'goal_digest',
                    domain: 'goaldigest.example',
                    cookielessLandings: 12,
                    consentedVisits: 8,
                    gameStarts: 5,
                    pressKitDownloads: 1,
                    lastReferralAt: '2026-12-20T12:00:00.000Z',
                  },
                ],
              }),
            },
          });
          webhookResults.push({
            phase: 'during_pacing_sleep',
            body: JSON.parse(resp.getContent()),
          });
        }
      },
    });

    const batchRes = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(batchRes.sent, 2);
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'batchSendActiveTabOutreach must release OUTREACH_SEND_LEASE on completion'
    );

    const dailyRes = env.sandbox.sendDailyBilingualBatch();
    assert.strictEqual(
      dailyRes.sent,
      2,
      'Should send both the ES READY row and the concurrently-ingested EN READY row'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'sendDailyBilingualBatch must release OUTREACH_SEND_LEASE on completion'
    );

    const fuRes = env.sandbox.sendDueFollowUps();
    assert.strictEqual(fuRes.sent, 1);
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'sendDueFollowUps must release OUTREACH_SEND_LEASE on completion'
    );

    // Every GmailApp & Utilities.sleep observation across all 3 runners must have lockHeld === false
    assert.ok(lockHeldObservations.length >= 10);
    for (const obs of lockHeldObservations) {
      assert.strictEqual(obs.lockHeld, false, `ScriptLock must NOT be held during ${obs.op}`);
    }

    // Both concurrent doPost webhooks must succeed without code: 'locked'
    assert.strictEqual(webhookResults.length, 2);
    assert.strictEqual(webhookResults[0].body.status, 'ok');
    assert.strictEqual(webhookResults[0].body.action, 'ingest_verified_prospects');
    assert.strictEqual(webhookResults[0].body.result.insertedReady, 1);
    assert.strictEqual(webhookResults[1].body.status, 'ok');
    assert.strictEqual(webhookResults[1].body.action, 'sync_outreach_attribution');
    assert.strictEqual(webhookResults[1].body.result.updatedRows, 1);
  }

  // 13c: Contention regression: active OUTREACH_SEND_LEASE blocks second send runner with
  //      stoppedReason: 'locked', heartbeat refreshes expiresAtMs, ownerId-safe release,
  //      and expired lease recovers cleanly.
  {
    let nowMs = Date.parse('2026-12-22T10:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'READY',
        'Lease Test 1',
        'Media',
        'one@leasetest.example',
        '',
        '',
        'Subj 1',
        'Body 1. Reply STOP to opt out.',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Lease Test 2',
        'Media',
        'two@leasetest.example',
        '',
        '',
        'Subj 2',
        'Body 2. Reply STOP to opt out.',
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
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
        OUTREACH_SEND_LEASE: JSON.stringify({
          ownerId: 'other-runner-owner',
          runner: 'sendDailyBilingualBatch',
          acquiredAtMs: nowMs - 10000,
          expiresAtMs: nowMs + 120000,
        }),
      },
    });
    env.sandbox.Date.now = () => nowMs;

    // Unexpired lease blocks all 3 runners immediately with stoppedReason: 'locked'
    const lockedBatch = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(lockedBatch.stoppedReason, 'locked');
    assert.strictEqual(lockedBatch.sent, 0);

    const lockedDaily = env.sandbox.sendDailyBilingualBatch();
    assert.strictEqual(lockedDaily.stoppedReason, 'locked');
    assert.strictEqual(lockedDaily.sent, 0);

    const lockedFu = env.sandbox.sendDueFollowUps();
    assert.strictEqual(lockedFu.stoppedReason, 'locked');
    assert.strictEqual(lockedFu.sent, 0);
    assert.strictEqual(env.sentEmails.length, 0);

    // Owner-safe release must NOT delete another owner's lease
    env.sandbox.releaseOutreachSendLease_({ ownerId: 'wrong-owner' });
    assert.ok(
      env.scriptProps.OUTREACH_SEND_LEASE,
      'releaseOutreachSendLease_ must not delete lease owned by a different ownerId'
    );

    // Advance clock past expiresAtMs: crashed-run lease is reclaimed automatically
    nowMs += 130000;
    const leaseSnapshotsDuringSend = [];
    env.sandbox.GmailApp.createDraft = (recipient, subject, body, sendOptions) => ({
      send: () => {
        leaseSnapshotsDuringSend.push(JSON.parse(env.scriptProps.OUTREACH_SEND_LEASE));
        env.sentEmails.push({ recipient, subject, body, sendOptions });
        nowMs += 2500; // advance clock between sends to verify heartbeat refresh
        return { getThread: () => ({ getId: () => 'thr_lease_' + env.sentEmails.length }) };
      },
      deleteDraft: () => {},
    });

    const recoveredRes = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(recoveredRes.stoppedReason, 'completed');
    assert.strictEqual(recoveredRes.sent, 2);
    assert.strictEqual(leaseSnapshotsDuringSend.length, 2);
    assert.strictEqual(leaseSnapshotsDuringSend[0].runner, 'batchSendActiveTabOutreach');
    assert.strictEqual(leaseSnapshotsDuringSend[1].ownerId, leaseSnapshotsDuringSend[0].ownerId);
    assert.ok(
      leaseSnapshotsDuringSend[1].expiresAtMs > leaseSnapshotsDuringSend[0].expiresAtMs,
      'Lease heartbeat must extend expiresAtMs on each send iteration'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'Completed run must delete its own OUTREACH_SEND_LEASE in finally'
    );
  }

  // 13d: Lock-trace benchmark: record before-and-after maximum ScriptLock hold duration across 5-email batch
  {
    const GMAIL_RPC_MS = 400;
    const SLEEP_PACING_MS = 2000;
    const SHEET_IO_MS = 15;
    const EMAIL_COUNT = 5;

    const rows = [BASE_HEADERS];
    for (let i = 1; i <= EMAIL_COUNT; i++) {
      rows.push([
        'READY',
        `Bench Co ${i}`,
        'Media',
        `bench${i}@example.com`,
        '',
        '',
        `Pitch ${i}`,
        `Hello Bench ${i}! Reply STOP to opt out.`,
        '',
        '',
        '',
        '',
        '',
      ]);
    }
    const enSheet = createMockSheet('Outreach - English', rows);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
      },
    });

    let virtualNowMs = Date.parse('2026-12-22T12:00:00.000Z');
    env.sandbox.Date.now = () => virtualNowMs;

    let lockStartMs = null;
    const holdDurationsMs = [];
    env.sandbox.LockService = {
      getScriptLock: () => ({
        tryLock: () => {
          lockStartMs = virtualNowMs;
          virtualNowMs += SHEET_IO_MS;
          return true;
        },
        releaseLock: () => {
          if (lockStartMs !== null) {
            holdDurationsMs.push(virtualNowMs - lockStartMs);
            lockStartMs = null;
          }
        },
      }),
    };
    env.sandbox.GmailApp.createDraft = (recipient, subject, body, sendOptions) => ({
      send: () => {
        virtualNowMs += GMAIL_RPC_MS;
        env.sentEmails.push({ recipient, subject, body, sendOptions });
        return { getThread: () => ({ getId: () => 'thr_bench_' + env.sentEmails.length }) };
      },
      deleteDraft: () => {},
    });
    env.sandbox.Utilities = Object.assign({}, env.sandbox.Utilities, {
      sleep: () => {
        virtualNowMs += SLEEP_PACING_MS;
      },
    });

    const benchRes = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(benchRes.sent, EMAIL_COUNT);

    const afterMaxHoldMs = Math.max(...holdDurationsMs);
    // Before refactor: a single ScriptLock spanned all 5 Gmail RPCs + 5 pacing sleeps + sheet I/O
    const beforeEstimatedHoldMs = EMAIL_COUNT * (GMAIL_RPC_MS + SLEEP_PACING_MS + SHEET_IO_MS * 2);
    assert.ok(
      afterMaxHoldMs <= 100,
      `Expected max ScriptLock hold <= 100ms after refactor, got ${afterMaxHoldMs}ms`
    );
    assert.ok(
      afterMaxHoldMs < beforeEstimatedHoldMs / 100,
      `Expected >100x reduction in max ScriptLock hold (${beforeEstimatedHoldMs}ms -> ${afterMaxHoldMs}ms)`
    );
    console.log(
      `  ✓ Send-lease separation verified: 0 Gmail/sleep calls under ScriptLock, concurrent doPost webhooks ok, lease contention/heartbeat/expiry verified, max ScriptLock hold ${beforeEstimatedHoldMs}ms -> ${afterMaxHoldMs}ms`
    );
  }
}

// ---------------------------------------------------------------------------
// 14. withOutreachSendLock_ removed & withOutreachWriteLock_ flush before releaseLock()
// ---------------------------------------------------------------------------
{
  const env = loadOutreachSandbox();
  assert.strictEqual(
    typeof env.sandbox.withOutreachSendLock_,
    'undefined',
    'Dead legacy helper withOutreachSendLock_ must be removed'
  );

  let shouldThrowOnFlush = false;
  const origFlush = env.sandbox.SpreadsheetApp.flush;
  env.sandbox.SpreadsheetApp.flush = () => {
    origFlush();
    if (shouldThrowOnFlush) {
      throw new Error('Simulated outreach flush error');
    }
  };

  // 14a. withOutreachWriteLock_ normal return flushes before releaseLock()
  env.timeline.length = 0;
  const writeOk = env.sandbox.withOutreachWriteLock_(1000, 'test write', () => 'written');
  assert.strictEqual(writeOk, 'written');
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'flush', 'releaseLock'],
    'withOutreachWriteLock_ must flush before releaseLock() on normal return'
  );
  assert.strictEqual(
    env.timeline[1].lockHeld,
    true,
    'withOutreachWriteLock_ must execute flush while ScriptLock is still held'
  );

  // 14b. withOutreachWriteLock_ flushes before releaseLock() even when callback throws
  env.timeline.length = 0;
  assert.throws(
    () =>
      env.sandbox.withOutreachWriteLock_(1000, 'test throwing write', () => {
        throw new Error('Simulated write callback failure');
      }),
    /Simulated write callback failure/
  );
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'flush', 'releaseLock'],
    'withOutreachWriteLock_ must flush before releaseLock() when callback throws'
  );

  // 14c. withOutreachWriteLock_ with default options propagates flush() error and still releases lock
  env.timeline.length = 0;
  shouldThrowOnFlush = true;
  assert.throws(
    () => env.sandbox.withOutreachWriteLock_(1000, 'test flush err', () => 'ok'),
    /Simulated outreach flush error/,
    'withOutreachWriteLock_ must propagate safeSpreadsheetFlush() errors by default'
  );
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'flush', 'releaseLock'],
    'withOutreachWriteLock_ must still call releaseLock() if safeSpreadsheetFlush() throws'
  );

  // 14d. withOutreachWriteLock_ with { flush: false } skips flush and succeeds even when flush() throws
  env.timeline.length = 0;
  shouldThrowOnFlush = true;
  const writeNoFlush = env.sandbox.withOutreachWriteLock_(
    1000,
    'test no flush',
    () => 'ok-no-flush',
    {
      flush: false,
    }
  );
  assert.strictEqual(writeNoFlush, 'ok-no-flush');
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'releaseLock'],
    'withOutreachWriteLock_({ flush: false }) must skip SpreadsheetApp.flush() and still release lock'
  );

  // 14e. When callback throws AND flush() also throws, original callback error is NOT masked and lock releases
  env.timeline.length = 0;
  shouldThrowOnFlush = true;
  assert.throws(
    () =>
      env.sandbox.withOutreachWriteLock_(1000, 'test callback+flush err', () => {
        throw new Error('Original callback domain error');
      }),
    /Original callback domain error/,
    'withOutreachWriteLock_ must not mask callback error with best-effort finally flush error'
  );
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'flush', 'releaseLock'],
    'withOutreachWriteLock_ must attempt best-effort flush and release lock when callback throws'
  );

  // 14f. appendPendingSentLedgerEntry_ succeeds while SpreadsheetApp.flush() throws (0 flush calls)
  env.timeline.length = 0;
  shouldThrowOnFlush = true;
  const ledgerAppended = env.sandbox.appendPendingSentLedgerEntry_({
    k: 'i',
    t: 'e',
    r: 2,
    e: 'outage@example.com',
    ts: Date.now(),
  });
  assert.strictEqual(
    ledgerAppended,
    true,
    'appendPendingSentLedgerEntry_ must succeed even when SpreadsheetApp.flush() throws'
  );
  assert.deepStrictEqual(
    env.timeline.map((e) => e.event),
    ['tryLock', 'releaseLock'],
    'appendPendingSentLedgerEntry_ must not call SpreadsheetApp.flush()'
  );
  const storedLedger = JSON.parse(env.scriptProps.OUTREACH_PENDING_SENT_LEDGER || '[]');
  assert.strictEqual(storedLedger.length, 1);
  assert.strictEqual(storedLedger[0].e, 'outage@example.com');
  shouldThrowOnFlush = false;

  // 14g. Pre-send SENDING flush failure in dispatchInitialOutreachRow_ aborts before email send
  //      and does NOT mutate the in-memory snapshot to SENDING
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
        'Flush Fail FC',
        'Media',
        'presend-flush-fail@example.com',
        '',
        '',
        'Pitch Subject',
        'Pitch Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const preEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'hello@playmaker.example',
      },
    });
    const origPreFlush = preEnv.sandbox.SpreadsheetApp.flush;
    preEnv.sandbox.SpreadsheetApp.flush = () => {
      origPreFlush();
      throw new Error('Simulated pre-send Sheets flush failure');
    };
    const ss = preEnv.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const snapshot = preEnv.sandbox.createOutreachPipelineSnapshot_(ss);
    const tabSnap = preEnv.sandbox.getOutreachTabMetadataSnapshot_(
      ss,
      'Outreach - English',
      snapshot
    );
    assert.strictEqual(tabSnap.rows[0].status, 'READY');

    assert.throws(
      () =>
        preEnv.sandbox.dispatchInitialOutreachRow_(
          enSheet,
          {
            rowIndex: 2,
            company: 'Flush Fail FC',
            recipient: 'presend-flush-fail@example.com',
            subject: 'Pitch Subject',
            body: 'Pitch Body',
            hydrated: true,
          },
          {
            ss,
            isSpanish: false,
            language: 'en',
            complianceConfig: {
              senderName: 'Playmaker Team',
              replyTo: 'hello@playmaker.example',
            },
            quotaReserve: 5,
            remainingQuota: 50,
            suppressedRecipients: new Map(),
            pipelineSnapshot: snapshot,
            startTimeMs: Date.now(),
            tabName: 'Outreach - English',
            successNote: 'Sent',
            suppressionTabLabel: 'Outreach - English',
          }
        ),
      /Simulated pre-send Sheets flush failure/,
      'Pre-send flush failure must propagate out of dispatchInitialOutreachRow_'
    );
    assert.strictEqual(
      preEnv.sentEmails.length,
      0,
      'No email may be sent when pre-send SENDING flush fails'
    );
    assert.strictEqual(
      tabSnap.rows[0].status,
      'READY',
      'In-memory snapshot must remain READY (not SENDING) when pre-send flush fails'
    );
    assert.strictEqual(
      preEnv.lockEvents.filter((e) => e.event === 'tryLock').length,
      preEnv.lockEvents.filter((e) => e.event === 'releaseLock').length,
      'ScriptLock must be released after pre-send flush failure'
    );
  }

  // 14h. Post-send flush failure in dispatchInitialOutreachRow_ triggers commitPostSendWriteback_
  //      retry and persists an initial entry to OUTREACH_PENDING_SENT_LEDGER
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
        'PostSend Flush FC',
        'Media',
        'postsend-flush-fail@example.com',
        '',
        '',
        'Pitch Subject',
        'Pitch Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const postEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'hello@playmaker.example',
      },
    });
    let postSendFlushAttempts = 0;
    const origPostFlush = postEnv.sandbox.SpreadsheetApp.flush;
    postEnv.sandbox.SpreadsheetApp.flush = () => {
      origPostFlush();
      // Let pre-send SENDING flush succeed; fail all post-send flushes (initial + retry)
      if (postEnv.sentEmails.length > 0) {
        postSendFlushAttempts++;
        throw new Error('Simulated post-send Sheets flush failure');
      }
    };
    const ss = postEnv.sandbox.SpreadsheetApp.getActiveSpreadsheet();
    const snapshot = postEnv.sandbox.createOutreachPipelineSnapshot_(ss);
    const dispatchRes = postEnv.sandbox.dispatchInitialOutreachRow_(
      enSheet,
      {
        rowIndex: 2,
        company: 'PostSend Flush FC',
        recipient: 'postsend-flush-fail@example.com',
        subject: 'Pitch Subject',
        body: 'Pitch Body',
        hydrated: true,
      },
      {
        ss,
        isSpanish: false,
        language: 'en',
        complianceConfig: {
          senderName: 'Playmaker Team',
          replyTo: 'hello@playmaker.example',
        },
        quotaReserve: 5,
        remainingQuota: 50,
        suppressedRecipients: new Map(),
        pipelineSnapshot: snapshot,
        startTimeMs: Date.now(),
        tabName: 'Outreach - English',
        successNote: 'Successfully dispatched via daily auto-send',
        suppressionTabLabel: 'Outreach - English',
      }
    );
    assert.strictEqual(dispatchRes.status, 'sent');
    assert.strictEqual(postEnv.sentEmails.length, 1);
    assert.strictEqual(
      postSendFlushAttempts,
      2,
      'Post-send flush failure must trigger exactly one bounded retry (2 flush attempts total)'
    );
    const ledger = JSON.parse(postEnv.scriptProps.OUTREACH_PENDING_SENT_LEDGER || '[]');
    assert.strictEqual(
      ledger.length,
      1,
      'Initial post-send flush failure must persist an entry in OUTREACH_PENDING_SENT_LEDGER'
    );
    assert.strictEqual(ledger[0].k, 'i');
    assert.strictEqual(ledger[0].e, 'postsend-flush-fail@example.com');
  }

  // 14i. Post-send flush failure in sendDueFollowUps triggers commitPostSendWriteback_
  //      retry and persists a stage-2 follow-up entry to OUTREACH_PENDING_SENT_LEDGER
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
        'SENT',
        'FollowUp Flush FC',
        'Media',
        'followup-flush-fail@example.com',
        '',
        '',
        'Initial Subject',
        'Initial Body',
        '2026-12-01T10:00:00.000Z',
        'Sent initial',
        'thread-fu-flush-1',
        1,
        '2026-12-10',
      ],
    ]);
    const fuEnv = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'hello@playmaker.example',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
      },
    });
    const fakeThread = {
      getId: () => 'thread-fu-flush-1',
      getFirstMessageSubject: () => 'Initial Subject',
      getMessages: () => [
        {
          getFrom: () => 'Playmaker Team <hello@playmaker.example>',
          getTo: () => 'followup-flush-fail@example.com',
          getSubject: () => 'Initial Subject',
          getPlainBody: () => 'Initial Body',
          isDraft: () => false,
          getDate: () => new Date('2026-12-01T10:00:00.000Z'),
        },
      ],
    };
    fuEnv.sandbox.GmailApp = {
      getThreadById: (id) => (id === 'thread-fu-flush-1' ? fakeThread : null),
      getMessagesForThreads: (threads) => threads.map((t) => t.getMessages()),
      sendEmail: (recipient, subject, body, sendOptions) => {
        fuEnv.sentEmails.push({ recipient, subject, body, sendOptions });
      },
      search: () => [],
    };
    let followUpPostFlushAttempts = 0;
    const origFuFlush = fuEnv.sandbox.SpreadsheetApp.flush;
    fuEnv.sandbox.SpreadsheetApp.flush = () => {
      origFuFlush();
      if (fuEnv.sentEmails.length > 0) {
        followUpPostFlushAttempts++;
        throw new Error('Simulated follow-up post-send Sheets flush failure');
      }
    };

    const fuRes = fuEnv.sandbox.sendDueFollowUps({ showAlert: false });
    assert.strictEqual(fuRes.sent, 1);
    assert.strictEqual(fuEnv.sentEmails.length, 1);
    assert.strictEqual(
      followUpPostFlushAttempts,
      2,
      'Follow-up post-send flush failure must trigger one bounded retry (2 flush attempts total)'
    );
    const fuLedger = JSON.parse(fuEnv.scriptProps.OUTREACH_PENDING_SENT_LEDGER || '[]');
    assert.strictEqual(
      fuLedger.length,
      1,
      'Follow-up post-send flush failure must persist an entry in OUTREACH_PENDING_SENT_LEDGER'
    );
    assert.strictEqual(fuLedger[0].k, 'f');
    assert.strictEqual(fuLedger[0].e, 'followup-flush-fail@example.com');
    assert.strictEqual(fuLedger[0].st, 2);
  }

  console.log(
    '  ✓ withOutreachSendLock_ removed and withOutreachWriteLock_ explicit flush propagation, { flush: false } ledger opt-out, pre-send abort, and post-send retry/ledger fallback verified'
  );
}

// ---------------------------------------------------------------------------
// 15. Ledger-less stale SENDING recovery, locked ledger appends, hardened
//     error catch block, and recoverStaleSendingRows() operator helper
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
  const outreachCode = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');

  // 15a. Ledger-less stale SENDING recovery promotes delivered rows to SENT with threadId,
  //      moves undelivered rows to ERROR with audit note, preserves CONCURRENT_SUPPRESSION_STATUSES,
  //      never holds ScriptLock during GmailApp.search, and does 0 Gmail RPCs when no stale rows exist.
  {
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENDING',
        'Delivered FC',
        'Media',
        'delivered@example.com',
        '',
        '',
        'Pitch Delivered',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENDING',
        'Undelivered FC',
        'Media',
        'undelivered@example.com',
        '',
        '',
        'Pitch Undelivered',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENDING',
        'Concurrent OptOut FC',
        'Media',
        'concurrent-optout@example.com',
        '',
        '',
        'Pitch OptOut',
        'Body',
        '',
        'Prior note',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    let lockHeld = false;
    const gmailSearchCalls = [];
    const propsStore = {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
    };
    const sheetsMap = { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet };
    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      Logger: { log: () => {} },
      Utilities: { sleep: () => {} },
      MailApp: { getRemainingDailyQuota: () => 100 },
      GmailApp: {
        search: (query, start, max) => {
          gmailSearchCalls.push({ query, start, max, lockHeld });
          if (query.includes('delivered@example.com')) {
            return [
              {
                getId: () => 'thr_recovered_delivered_1',
                getMessages: () => [
                  {
                    isDraft: () => false,
                    getFrom: () => 'Alex Rivera <alex@playmaker.best>',
                    getTo: () => 'delivered@example.com',
                    getSubject: () => 'Pitch Delivered',
                    getDate: () => new Date('2026-12-20T12:00:00.000Z'),
                  },
                ],
              },
            ];
          }
          if (query.includes('concurrent-optout@example.com')) {
            // Simulate concurrent opt-out landing while ScriptLock is released during Gmail search
            enSheet._rows[3][0] = 'UNSUBSCRIBED';
            return [];
          }
          return [];
        },
        createDraft: () => {
          throw new Error('createDraft must not be called for SENDING rows');
        },
        sendEmail: () => {
          throw new Error('sendEmail must not be called for SENDING rows');
        },
      },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => {
            lockHeld = true;
            return true;
          },
          releaseLock: () => {
            lockHeld = false;
          },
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

    // Ledger is completely empty
    assert.strictEqual(propsStore.OUTREACH_PENDING_SENT_LEDGER, undefined);

    const run1 = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(run1.sent, 0);
    assert.strictEqual(gmailSearchCalls.length, 3, 'Must verify all 3 stale SENDING rows in Gmail');
    for (const call of gmailSearchCalls) {
      assert.strictEqual(
        call.lockHeld,
        false,
        `ScriptLock must NOT be held during GmailApp.search (${call.query})`
      );
      assert.ok(call.max <= 5, 'GmailApp.search must be bounded');
    }

    // Row 2: delivered in Gmail Sent -> SENT with captured threadId, stage 1, Next Action Date
    assert.strictEqual(enSheet._rows[1][0], 'SENT');
    assert.strictEqual(enSheet._rows[1][8], '2026-12-20T12:00:00.000Z');
    assert.strictEqual(enSheet._rows[1][10], 'thr_recovered_delivered_1');
    assert.strictEqual(enSheet._rows[1][11], 1);
    assert.strictEqual(enSheet._rows[1][12], '2026-12-27');
    assert.ok(String(enSheet._rows[1][9]).includes('Recovered stale SENDING row via Gmail Sent'));

    // Row 3: not in Gmail Sent -> ERROR with audit note (never READY)
    assert.strictEqual(enSheet._rows[2][0], 'ERROR');
    assert.ok(String(enSheet._rows[2][9]).includes('interrupted send'));

    // Row 4: concurrently changed to UNSUBSCRIBED -> preserved
    assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED');

    // Run 2: zero stale rows remain -> zero GmailApp.search calls (fast path)
    gmailSearchCalls.length = 0;
    const run2 = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(run2.sent, 0);
    assert.strictEqual(
      gmailSearchCalls.length,
      0,
      'Fast path must perform 0 GmailApp.search calls when no stale SENDING rows exist'
    );
  }

  // 15b. appendPendingSentLedgerEntry_ acquires ScriptLock before reading/writing
  //      OUTREACH_PENDING_SENT_LEDGER and fails gracefully when lock is busy.
  {
    let lockHeld = false;
    let allowLock = true;
    const propEvents = [];
    const propsStore = {};
    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      Logger: { log: () => {} },
      SpreadsheetApp: { flush: () => {} },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => {
            if (!allowLock) return false;
            lockHeld = true;
            return true;
          },
          releaseLock: () => {
            lockHeld = false;
          },
        }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => {
            propEvents.push({ op: 'get', key: k, lockHeld });
            return Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null;
          },
          setProperty: (k, v) => {
            propEvents.push({ op: 'set', key: k, lockHeld });
            propsStore[k] = String(v);
          },
          deleteProperty: (k) => {
            delete propsStore[k];
          },
        }),
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(outreachCode, sandbox);

    const ok1 = sandbox.appendPendingSentLedgerEntry_({
      k: 'i',
      t: 'e',
      r: 2,
      e: 'a@example.com',
      ts: Date.now(),
    });
    assert.strictEqual(ok1, true);
    assert.strictEqual(lockHeld, false, 'ScriptLock must be released after ledger append');
    assert.ok(propEvents.length >= 2);
    for (const ev of propEvents) {
      assert.strictEqual(ev.lockHeld, true, `ScriptLock must be held during ${ev.op} on ${ev.key}`);
    }

    // When lock is contended, returns false and preserves existing ledger untouched
    allowLock = false;
    const ok2 = sandbox.appendPendingSentLedgerEntry_({
      k: 'i',
      t: 'e',
      r: 3,
      e: 'b@example.com',
      ts: Date.now(),
    });
    assert.strictEqual(ok2, false, 'Contended ledger append must return false cleanly');
    const stored = JSON.parse(propsStore.OUTREACH_PENDING_SENT_LEDGER);
    assert.strictEqual(stored.length, 1);
    assert.strictEqual(stored[0].e, 'a@example.com');
  }

  // 15c. Hardened initial-send error catch block: failed error writeback logs cleanly,
  //      does not crash the run, leaves row SENDING, and next run reconciles to ERROR.
  {
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'READY',
        'ErrorWriteFail FC',
        'Media',
        'err-writefail@example.com',
        '',
        '',
        'Pitch Err',
        'Body Err',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    let failErrorWriteback = true;
    const origGetRange = enSheet.getRange;
    enSheet.getRange = (r, c, nr = 1, nc = 1) => {
      const range = origGetRange(r, c, nr, nc);
      return Object.assign({}, range, {
        setValues: (matrix) => {
          if (failErrorWriteback && r === 2 && c === 1 && matrix[0] && matrix[0][0] === 'ERROR') {
            throw new Error('Simulated Sheets lock/outage during ERROR writeback');
          }
          return range.setValues(matrix);
        },
      });
    };

    const logs = [];
    const propsStore = {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
    };
    const sheetsMap = { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet };
    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      Logger: { log: (msg) => logs.push(String(msg)) },
      Utilities: { sleep: () => {} },
      MailApp: { getRemainingDailyQuota: () => 100 },
      GmailApp: {
        createDraft: () => ({
          send: () => {
            throw new Error('Simulated Gmail quota/network send failure');
          },
          deleteDraft: () => {},
        }),
        search: () => [],
      },
      LockService: {
        getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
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

    const run1 = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(
      run1.errors,
      1,
      'Batch must complete without throwing when error writeback fails'
    );
    assert.strictEqual(
      enSheet._rows[1][0],
      'SENDING',
      'Row remains SENDING when ERROR writeback fails'
    );
    assert.ok(
      logs.some((l) => l.includes('stale-SENDING reconciliation')),
      'Error catch block must log clearly that row remains eligible for stale-SENDING reconciliation'
    );

    // Run 2: Sheets recovers -> startup reconciliation verifies Gmail Sent (empty) and moves row to ERROR
    failErrorWriteback = false;
    const run2 = sandbox.batchSendActiveTabOutreach('Outreach - English');
    assert.strictEqual(run2.sent, 0);
    assert.strictEqual(
      enSheet._rows[1][0],
      'ERROR',
      'Next run must reconcile stranded SENDING row to ERROR after confirming not in Gmail Sent'
    );
  }

  // 15d. recoverStaleSendingRows() operator helper respects active send lease, verifies Gmail Sent,
  //      releases lock/lease before alert, never resets SENDING to READY, and is wired in onOpen().
  {
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENDING',
        'Manual Rec Sent FC',
        'Media',
        'manual-sent@example.com',
        '',
        '',
        'Manual Pitch 1',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENDING',
        'Manual Rec Err FC',
        'Media',
        'manual-err@example.com',
        '',
        '',
        'Manual Pitch 2',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    let lockHeld = false;
    const alerts = [];
    const menuItems = [];
    const propsStore = {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
    };
    const sheetsMap = { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet };
    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: () => {} },
      Logger: { log: () => {} },
      Utilities: { sleep: () => {} },
      GmailApp: {
        search: (query) => {
          if (query.includes('manual-sent@example.com')) {
            return [
              {
                getId: () => 'thr_manual_rec_1',
                getMessages: () => [
                  {
                    isDraft: () => false,
                    getFrom: () => 'alex@playmaker.best',
                    getTo: () => 'manual-sent@example.com',
                    getSubject: () => 'Manual Pitch 1',
                    getDate: () => new Date('2026-12-21T09:00:00.000Z'),
                  },
                ],
              },
            ];
          }
          return [];
        },
      },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => {
            lockHeld = true;
            return true;
          },
          releaseLock: () => {
            lockHeld = false;
          },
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
        getUi: () => ({
          ButtonSet: { OK: 'OK' },
          alert: (title, body) => {
            alerts.push({
              title,
              body,
              lockHeld,
              leaseActive: Boolean(propsStore.OUTREACH_SEND_LEASE),
            });
          },
          createMenu: () => {
            const builder = {
              addItem: (label, fnName) => {
                menuItems.push({ label, fnName });
                return builder;
              },
              addSeparator: () => builder,
              addToUi: () => {},
            };
            return builder;
          },
        }),
        flush: () => {},
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(outreachCode, sandbox);

    // Menu wiring check
    sandbox.onOpen();
    assert.ok(
      menuItems.some((m) => m.fnName === 'recoverStaleSendingRows'),
      'onOpen() must wire recoverStaleSendingRows into the outreach menu'
    );

    // Blocked while another send lease is active
    const vmNowMs = vm.runInContext('Date.now()', sandbox);
    propsStore.OUTREACH_SEND_LEASE = JSON.stringify({
      ownerId: 'other-runner-1',
      runner: 'sendDailyBilingualBatch',
      acquiredAtMs: vmNowMs - 1000,
      expiresAtMs: vmNowMs + 60000,
    });
    const blockedRes = sandbox.recoverStaleSendingRows();
    assert.strictEqual(blockedRes.stoppedReason, 'locked');
    assert.strictEqual(enSheet._rows[1][0], 'SENDING');
    assert.strictEqual(enSheet._rows[2][0], 'SENDING');

    // Once lease expires (> OUTREACH_SEND_LEASE_TTL_MS), operator recovery succeeds
    propsStore.OUTREACH_SEND_LEASE = JSON.stringify({
      ownerId: 'crashed-runner-1',
      runner: 'sendDailyBilingualBatch',
      acquiredAtMs: vmNowMs - 400000,
      expiresAtMs: vmNowMs - 1000,
    });
    alerts.length = 0;
    const recRes = sandbox.recoverStaleSendingRows();
    assert.strictEqual(recRes.stoppedReason, 'completed');
    assert.strictEqual(recRes.resolvedSent, 1);
    assert.strictEqual(recRes.resolvedError, 1);
    assert.strictEqual(enSheet._rows[1][0], 'SENT');
    assert.strictEqual(enSheet._rows[1][10], 'thr_manual_rec_1');
    assert.strictEqual(enSheet._rows[2][0], 'ERROR');
    assert.notStrictEqual(
      enSheet._rows[2][0],
      'READY',
      'Must never reset SENDING directly to READY'
    );
    assert.strictEqual(alerts.length, 1);
    assert.strictEqual(alerts[0].lockHeld, false, 'ScriptLock must be released before UI alert');
    assert.strictEqual(alerts[0].leaseActive, false, 'Send lease must be released before UI alert');
  }

  console.log(
    '  ✓ Ledger-less SENDING recovery, locked appendPendingSentLedgerEntry_, hardened error catch block, and recoverStaleSendingRows() verified'
  );
}

// ---------------------------------------------------------------------------
// 16. Fail-closed send lease checks (read/write failures, deleted/stolen lease,
//     mid-run takeover across all 3 runners, and follow-up prefetch heartbeats)
// ---------------------------------------------------------------------------
{
  const BASE_HEADERS = [
    'Status',
    'Company / Channel',
    'Category',
    'Email Address',
    'Fallback Channel',
    'Fallback URL',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes',
    'Thread ID',
    'Follow-Up Stage',
    'Next Action Date',
  ];

  // 16a: PropertiesService unavailable / getProperty throws / setProperty throws fail closed
  //      in tryAcquireOutreachSendLease_ and all 3 send runners
  {
    const makeReadyEnv = () => {
      const enSheet = createMockSheet('Outreach - English', [
        BASE_HEADERS,
        [
          'READY',
          'Fail Closed Co',
          'Media',
          'fc@failclosed.example',
          '',
          '',
          'Subj',
          'Body. Reply STOP to opt out.',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'SENT',
          'Fail Closed FU',
          'Blog',
          'fu@failclosed.example',
          '',
          '',
          'Initial Subj',
          'Initial Body',
          '2026-12-01T10:00:00.000Z',
          'Initial note',
          'thr_fc_fu_1',
          1,
          '2026-12-10',
        ],
      ]);
      const env = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
        remainingQuota: 100,
        scriptProps: {
          OUTREACH_SENDER_NAME: 'Playmaker Team',
          OUTREACH_REPLY_TO: 'partners@playmaker.best',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
        },
      });
      return { env, enSheet };
    };

    // Case 1: PropertiesService unavailable
    {
      const { env } = makeReadyEnv();
      env.sandbox.PropertiesService = null;
      const acq = env.sandbox.tryAcquireOutreachSendLease_('testRunner');
      assert.strictEqual(acq.acquired, false);
      assert.strictEqual(acq.reason, 'lease_read_failed');
    }

    // Case 2: getProperty throws on OUTREACH_SEND_LEASE
    {
      const { env } = makeReadyEnv();
      const origProps = env.sandbox.PropertiesService.getScriptProperties();
      env.sandbox.PropertiesService = {
        getScriptProperties: () => ({
          getProperty: (k) => {
            if (k === 'OUTREACH_SEND_LEASE') throw new Error('Simulated getProperty outage');
            return origProps.getProperty(k);
          },
          setProperty: (k, v) => origProps.setProperty(k, v),
          deleteProperty: (k) => origProps.deleteProperty(k),
        }),
      };
      const acq = env.sandbox.tryAcquireOutreachSendLease_('testRunner');
      assert.strictEqual(acq.acquired, false);
      assert.strictEqual(acq.reason, 'lease_read_failed');

      const r1 = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(r1.stoppedReason, 'locked');
      assert.strictEqual(r1.sent, 0);

      const r2 = env.sandbox.sendDailyBilingualBatch();
      assert.strictEqual(r2.stoppedReason, 'locked');
      assert.strictEqual(r2.sent, 0);

      const r3 = env.sandbox.sendDueFollowUps();
      assert.strictEqual(r3.stoppedReason, 'locked');
      assert.strictEqual(r3.sent, 0);
      assert.strictEqual(env.sentEmails.length, 0);
    }

    // Case 3: setProperty throws on OUTREACH_SEND_LEASE
    {
      const { env } = makeReadyEnv();
      const origProps = env.sandbox.PropertiesService.getScriptProperties();
      env.sandbox.PropertiesService = {
        getScriptProperties: () => ({
          getProperty: (k) => origProps.getProperty(k),
          setProperty: (k, v) => {
            if (k === 'OUTREACH_SEND_LEASE') throw new Error('Simulated setProperty outage');
            return origProps.setProperty(k, v);
          },
          deleteProperty: (k) => origProps.deleteProperty(k),
        }),
      };
      const acq = env.sandbox.tryAcquireOutreachSendLease_('testRunner');
      assert.strictEqual(acq.acquired, false);
      assert.strictEqual(acq.reason, 'lease_write_failed');

      const r1 = env.sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(r1.stoppedReason, 'locked');
      assert.strictEqual(r1.sent, 0);

      const r2 = env.sandbox.sendDailyBilingualBatch();
      assert.strictEqual(r2.stoppedReason, 'locked');
      assert.strictEqual(r2.sent, 0);

      const r3 = env.sandbox.sendDueFollowUps();
      assert.strictEqual(r3.stoppedReason, 'locked');
      assert.strictEqual(r3.sent, 0);
      assert.strictEqual(env.sentEmails.length, 0);
    }
  }

  // 16b: refreshOutreachSendLeaseUnlocked_ fails closed when lease is deleted/missing,
  //      owned by another ownerId, unreadable, or unwritable
  {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const env = loadOutreachSandbox({ scriptProps: {} });
    env.sandbox.Date.now = () => nowMs;

    const acq = env.sandbox.tryAcquireOutreachSendLease_('runnerA', 60000);
    assert.strictEqual(acq.acquired, true);
    const myLease = acq.lease;

    // Deleted / missing lease must return false and must NOT recreate it
    delete env.scriptProps.OUTREACH_SEND_LEASE;
    assert.strictEqual(
      env.sandbox.refreshOutreachSendLeaseUnlocked_(myLease, 60000),
      false,
      'refreshOutreachSendLeaseUnlocked_ must fail closed when OUTREACH_SEND_LEASE is missing'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'refreshOutreachSendLeaseUnlocked_ must not recreate a deleted lease'
    );

    // Owned by another ownerId must return false and preserve new owner
    const otherLeaseJson = JSON.stringify({
      ownerId: 'runnerB-owner',
      runner: 'runnerB',
      acquiredAtMs: nowMs,
      expiresAtMs: nowMs + 60000,
    });
    env.scriptProps.OUTREACH_SEND_LEASE = otherLeaseJson;
    assert.strictEqual(
      env.sandbox.refreshOutreachSendLeaseUnlocked_(myLease, 60000),
      false,
      'refreshOutreachSendLeaseUnlocked_ must return false when owned by another ownerId'
    );
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, otherLeaseJson);

    // Restore own lease, test read error and write error
    env.scriptProps.OUTREACH_SEND_LEASE = JSON.stringify(myLease);
    const origProps = env.sandbox.PropertiesService.getScriptProperties();

    env.sandbox.PropertiesService = {
      getScriptProperties: () => ({
        getProperty: () => {
          throw new Error('Read error on refresh');
        },
        setProperty: (k, v) => origProps.setProperty(k, v),
        deleteProperty: (k) => origProps.deleteProperty(k),
      }),
    };
    assert.strictEqual(
      env.sandbox.refreshOutreachSendLeaseUnlocked_(myLease, 60000),
      false,
      'refreshOutreachSendLeaseUnlocked_ must return false on getProperty error'
    );

    const priorExpiresAt = myLease.expiresAtMs;
    nowMs += 10000;
    env.sandbox.PropertiesService = {
      getScriptProperties: () => ({
        getProperty: (k) => origProps.getProperty(k),
        setProperty: () => {
          throw new Error('Write error on refresh');
        },
        deleteProperty: (k) => origProps.deleteProperty(k),
      }),
    };
    assert.strictEqual(
      env.sandbox.refreshOutreachSendLeaseUnlocked_(myLease, 60000),
      false,
      'refreshOutreachSendLeaseUnlocked_ must return false on setProperty error'
    );
    assert.strictEqual(
      myLease.expiresAtMs,
      priorExpiresAt,
      'Failed write must not advance local lease.expiresAtMs'
    );
  }

  // 16c: Mid-run owner takeover aborts batchSendActiveTabOutreach and sendDailyBilingualBatch
  //      before marking row 2 SENDING, leaving new owner's lease intact
  for (const runnerName of ['batchSendActiveTabOutreach', 'sendDailyBilingualBatch']) {
    let nowMs = Date.parse('2026-12-22T13:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'READY',
        'Takeover 1',
        'Media',
        't1@takeover.example',
        '',
        '',
        'Subj 1',
        'Body 1. Reply STOP to opt out.',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Takeover 2',
        'Media',
        't2@takeover.example',
        '',
        '',
        'Subj 2',
        'Body 2. Reply STOP to opt out.',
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
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
      },
    });
    env.sandbox.Date.now = () => nowMs;

    const takeoverLease = JSON.stringify({
      ownerId: 'new-runner-takeover-' + runnerName,
      runner: 'otherRunner',
      acquiredAtMs: nowMs + 5000,
      expiresAtMs: nowMs + 400000,
    });
    let draftsSent = 0;
    env.sandbox.GmailApp.createDraft = (recipient, subject, body, sendOptions) => ({
      send: () => {
        draftsSent++;
        env.sentEmails.push({ recipient, subject, body, sendOptions });
        if (draftsSent === 1) {
          // Simulate another runner taking over the lease while this runner was stalled
          env.scriptProps.OUTREACH_SEND_LEASE = takeoverLease;
        }
        return { getThread: () => ({ getId: () => 'thr_takeover_' + draftsSent }) };
      },
      deleteDraft: () => {},
    });

    const res =
      runnerName === 'batchSendActiveTabOutreach'
        ? env.sandbox.batchSendActiveTabOutreach('Outreach - English')
        : env.sandbox.sendDailyBilingualBatch();

    assert.strictEqual(
      res.stoppedReason,
      'locked',
      `${runnerName} must abort with stoppedReason: locked after mid-run lease takeover`
    );
    assert.strictEqual(res.sent, 1, `${runnerName} must stop after row 1`);
    assert.strictEqual(env.sentEmails.length, 1);
    assert.strictEqual(
      enSheet._rows[2][0],
      'READY',
      `${runnerName} must NOT mark row 2 SENDING after losing lease`
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      takeoverLease,
      `${runnerName} finally release must leave the new owner's lease intact`
    );
  }

  // 16d: Mid-run owner takeover in sendDueFollowUps pre-send check aborts before GmailApp.sendEmail
  {
    let nowMs = Date.parse('2026-12-22T14:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      BASE_HEADERS,
      [
        'SENT',
        'FU Partner 1',
        'Blog',
        'fu1@takeover.example',
        '',
        '',
        'Initial 1',
        'Body 1',
        '2026-12-01T10:00:00.000Z',
        'Initial note',
        'thr_fu_to_1',
        1,
        '2026-12-10',
      ],
      [
        'SENT',
        'FU Partner 2',
        'Blog',
        'fu2@takeover.example',
        '',
        '',
        'Initial 2',
        'Body 2',
        '2026-12-01T10:00:00.000Z',
        'Initial note',
        'thr_fu_to_2',
        1,
        '2026-12-10',
      ],
    ]);
    const env = loadOutreachSandbox({
      sheets: { 'Outreach - English': enSheet },
      activeSheetName: 'Outreach - English',
      remainingQuota: 100,
      scriptProps: {
        OUTREACH_SENDER_NAME: 'Playmaker Team',
        OUTREACH_REPLY_TO: 'partners@playmaker.best',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
      },
    });
    env.sandbox.Date.now = () => nowMs;

    const makeMockThread = (id, to) => ({
      getId: () => id,
      getFirstMessageSubject: () => 'Initial Subj',
      getMessages: () => [
        {
          isDraft: () => false,
          getFrom: () => 'partners@playmaker.best',
          getTo: () => to,
          getSubject: () => 'Initial Subj',
          getPlainBody: () => 'Initial Body',
        },
      ],
    });
    const threadsById = {
      thr_fu_to_1: makeMockThread('thr_fu_to_1', 'fu1@takeover.example'),
      thr_fu_to_2: makeMockThread('thr_fu_to_2', 'fu2@takeover.example'),
    };
    const takeoverLease = JSON.stringify({
      ownerId: 'new-fu-owner',
      runner: 'sendDueFollowUps',
      acquiredAtMs: nowMs + 5000,
      expiresAtMs: nowMs + 400000,
    });

    env.sandbox.GmailApp = {
      getThreadById: (id) => threadsById[id] || null,
      getMessagesForThreads: (threads) => threads.map((t) => t.getMessages()),
      sendEmail: (recipient, subject, body, sendOptions) => {
        env.sentEmails.push({ recipient, subject, body, sendOptions });
        if (env.sentEmails.length === 1) {
          env.scriptProps.OUTREACH_SEND_LEASE = takeoverLease;
        }
      },
      search: () => [],
    };

    const fuRes = env.sandbox.sendDueFollowUps();
    assert.strictEqual(fuRes.stoppedReason, 'locked');
    assert.strictEqual(fuRes.sent, 1);
    assert.strictEqual(env.sentEmails.length, 1);
    assert.strictEqual(
      enSheet._rows[2][11],
      1,
      'Row 2 Follow-Up Stage must remain 1 (not FOLLOWUP_SENDING) after lease takeover'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      takeoverLease,
      'Displaced sendDueFollowUps must leave new owner lease intact'
    );
  }

  // 16e: sendDueFollowUps prefetch heartbeat extends expiresAtMs during slow getThreadById
  //      and aborts cleanly on takeover during getThreadById or getMessagesForThreads
  {
    const makeFollowUpEnv = (nowRef) => {
      const enSheet = createMockSheet('Outreach - English', [
        BASE_HEADERS,
        [
          'SENT',
          'Prefetch 1',
          'Blog',
          'pf1@example.com',
          '',
          '',
          'Subj 1',
          'Body 1',
          '2026-12-01T10:00:00.000Z',
          'Note 1',
          'thr_pf_1',
          1,
          '2026-12-10',
        ],
        [
          'SENT',
          'Prefetch 2',
          'Blog',
          'pf2@example.com',
          '',
          '',
          'Subj 2',
          'Body 2',
          '2026-12-01T10:00:00.000Z',
          'Note 2',
          'thr_pf_2',
          1,
          '2026-12-10',
        ],
      ]);
      const env = loadOutreachSandbox({
        sheets: { 'Outreach - English': enSheet },
        activeSheetName: 'Outreach - English',
        remainingQuota: 100,
        scriptProps: {
          OUTREACH_SENDER_NAME: 'Playmaker Team',
          OUTREACH_REPLY_TO: 'partners@playmaker.best',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
        },
      });
      env.sandbox.Date.now = () => nowRef.ms;
      const makeThread = (id, to) => ({
        getId: () => id,
        getFirstMessageSubject: () => 'Subj',
        getMessages: () => [
          {
            isDraft: () => false,
            getFrom: () => 'partners@playmaker.best',
            getTo: () => to,
            getSubject: () => 'Subj',
            getPlainBody: () => 'Body',
          },
        ],
      });
      return {
        env,
        threadsById: {
          thr_pf_1: makeThread('thr_pf_1', 'pf1@example.com'),
          thr_pf_2: makeThread('thr_pf_2', 'pf2@example.com'),
        },
      };
    };

    // Subcase 1: Healthy slow prefetch refreshes lease during getThreadById loop and after chunk fetch
    {
      const nowRef = { ms: Date.parse('2026-12-22T15:00:00.000Z') };
      const { env, threadsById } = makeFollowUpEnv(nowRef);
      const observedExpiries = [];
      env.sandbox.GmailApp = {
        getThreadById: (id) => {
          observedExpiries.push(JSON.parse(env.scriptProps.OUTREACH_SEND_LEASE).expiresAtMs);
          nowRef.ms += 35000; // exceed OUTREACH_SEND_LEASE_PREFETCH_REFRESH_INTERVAL_MS
          return threadsById[id] || null;
        },
        getMessagesForThreads: (threads) => {
          observedExpiries.push(JSON.parse(env.scriptProps.OUTREACH_SEND_LEASE).expiresAtMs);
          nowRef.ms += 5000;
          return threads.map((t) => t.getMessages());
        },
        sendEmail: (recipient, subject, body, sendOptions) => {
          observedExpiries.push(JSON.parse(env.scriptProps.OUTREACH_SEND_LEASE).expiresAtMs);
          env.sentEmails.push({ recipient, subject, body, sendOptions });
        },
        search: () => [],
      };

      const res = env.sandbox.sendDueFollowUps();
      assert.strictEqual(res.stoppedReason, 'completed');
      assert.strictEqual(res.sent, 2);
      assert.ok(
        observedExpiries[1] > observedExpiries[0],
        'Periodic prefetch refresh must extend expiresAtMs between slow getThreadById calls'
      );
      assert.ok(
        observedExpiries[2] > observedExpiries[1],
        'Periodic prefetch refresh must continue extending expiresAtMs before getMessagesForThreads'
      );
    }

    // Subcase 2: Lease takeover during slow getThreadById aborts before getMessagesForThreads and sendEmail
    {
      const nowRef = { ms: Date.parse('2026-12-22T16:00:00.000Z') };
      const { env, threadsById } = makeFollowUpEnv(nowRef);
      const takeoverLease = JSON.stringify({
        ownerId: 'prefetch-thread-takeover-owner',
        runner: 'sendDueFollowUps',
        acquiredAtMs: nowRef.ms + 35000,
        expiresAtMs: nowRef.ms + 400000,
      });
      let chunkFetchCalled = false;
      env.sandbox.GmailApp = {
        getThreadById: (id) => {
          nowRef.ms += 35000;
          env.scriptProps.OUTREACH_SEND_LEASE = takeoverLease;
          return threadsById[id] || null;
        },
        getMessagesForThreads: (threads) => {
          chunkFetchCalled = true;
          return threads.map((t) => t.getMessages());
        },
        sendEmail: (recipient, subject, body, sendOptions) => {
          env.sentEmails.push({ recipient, subject, body, sendOptions });
        },
        search: () => [],
      };

      const res = env.sandbox.sendDueFollowUps();
      assert.strictEqual(res.stoppedReason, 'locked');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(env.sentEmails.length, 0);
      assert.strictEqual(
        chunkFetchCalled,
        false,
        'Must abort before getMessagesForThreads when periodic prefetch refresh fails'
      );
      assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, takeoverLease);
    }

    // Subcase 3: Lease takeover during getMessagesForThreads aborts before sendEmail
    {
      const nowRef = { ms: Date.parse('2026-12-22T17:00:00.000Z') };
      const { env, threadsById } = makeFollowUpEnv(nowRef);
      const takeoverLease = JSON.stringify({
        ownerId: 'prefetch-chunk-takeover-owner',
        runner: 'sendDueFollowUps',
        acquiredAtMs: nowRef.ms + 5000,
        expiresAtMs: nowRef.ms + 400000,
      });
      env.sandbox.GmailApp = {
        getThreadById: (id) => threadsById[id] || null,
        getMessagesForThreads: (threads) => {
          env.scriptProps.OUTREACH_SEND_LEASE = takeoverLease;
          return threads.map((t) => t.getMessages());
        },
        sendEmail: (recipient, subject, body, sendOptions) => {
          env.sentEmails.push({ recipient, subject, body, sendOptions });
        },
        search: () => [],
      };

      const res = env.sandbox.sendDueFollowUps();
      assert.strictEqual(res.stoppedReason, 'locked');
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(env.sentEmails.length, 0);
      assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, takeoverLease);
    }
  }

  console.log(
    '  ✓ Fail-closed send lease checks (read/write failures, deleted/stolen refresh, mid-run takeover, and follow-up prefetch heartbeats) verified'
  );
}

// ---------------------------------------------------------------------------
// Post-deploy idempotent reconciliation (reconcile_live_outreach_sheets & refresh_fallback_queue)
// ---------------------------------------------------------------------------
{
  const LEGACY_ES_HEADER = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
  ];
  const CANONICAL_HEADER = [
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

  const makeReconcileSandbox = (opts = {}) => {
    const esSheet = createMockSheet('Outreach - Spanish', [
      LEGACY_ES_HEADER,
      // Legacy 8-col misaligned row (E=Subject, F=Email Body, G=Sent Timestamp, H=Notes)
      [
        'SENT',
        'Futbol Red',
        'Media',
        'editorial@futbolred.com',
        'Propuesta Playmaker',
        'Hola equipo de Futbol Red,\n\nTenemos un juego diario de fútbol.',
        '2026-12-01T10:00:00Z',
        'Enviado ok',
      ],
      // Duplicate partner of Futbol Red (should be reconciled to SKIP)
      [
        'READY',
        'Futbol Red (Duplicado)',
        'Media',
        'editorial@futbolred.com',
        'Propuesta Playmaker 2',
        'Hola equipo,\n\nSegundo borrador.',
        '',
        '',
      ],
      // Legacy 8-col NEEDS_FALLBACK row
      [
        'NEEDS_FALLBACK',
        'Marca Podcast',
        'Podcast',
        '',
        'Propuesta Playmaker',
        'Hola equipo,\n\nContacto vía formulario.',
        '',
        'domain: marca.com',
      ],
    ]);

    const enSheet = createMockSheet('Outreach - English', [
      CANONICAL_HEADER,
      // Dirty brand title on READY row (should be repaired)
      [
        'READY',
        'Football365 — Latest Premier League News, Transfer Rumours & Scores | Live',
        'Media',
        'tips@football365.com',
        'Web Form',
        'https://football365.com/contact',
        'Playmaker partnership',
        'Hi team, check out Playmaker.',
        '',
        '',
        '',
        '',
        '',
      ],
      // Protected SENT row with dirty title (must NOT be modified)
      [
        'SENT',
        'BBC Sport — Football News, Scores & Results | Live',
        'Media',
        'sport@bbc.co.uk',
        'Web Form',
        'https://bbc.co.uk/sport',
        'Playmaker partnership',
        'Hi BBC team.',
        '2026-12-10T09:00:00Z',
        'Sent ok',
        'thr-1',
        '1',
        '',
      ],
      // BOUNCED row (must be preserved & included in Fallback Queue)
      [
        'BOUNCED',
        'FourFourTwo',
        'Media',
        'old@fourfourtwo.com',
        'Twitter DM',
        'https://twitter.com/FourFourTwo',
        'Playmaker partnership',
        'Hi FourFourTwo team.',
        '2026-12-11T09:00:00Z',
        'Hard bounce',
        'thr-2',
        '1',
        '',
      ],
      // Valid NEEDS_FALLBACK row with dedicated social channel (stays NEEDS_FALLBACK & enters Fallback Queue)
      [
        'NEEDS_FALLBACK',
        'Tifo Football',
        'Media',
        'noreply@tifofootball.com',
        'Twitter DM',
        'https://tifofootball.com/contact (Twitter: @TifoFootball_)',
        'Playmaker partnership',
        'Hi Tifo team.',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);

    return loadOutreachSandbox(
      Object.assign(
        {
          sheets: {
            'Outreach - Spanish': esSheet,
            'Outreach - English': enSheet,
          },
          apiToken: 'reconcile-secret-token',
        },
        opts
      )
    );
  };

  const callDoPost = (env, payloadObj) => {
    const raw = env.sandbox.doPost({
      postData: { contents: JSON.stringify(payloadObj) },
    });
    return JSON.parse(raw.getContent());
  };

  // 1. Auth required
  {
    const env = makeReconcileSandbox();
    const unauth = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'wrong-token',
      dryRun: true,
    });
    assert.strictEqual(unauth.status, 'unauthorized');
    const unauthFq = callDoPost(env, {
      action: 'refresh_fallback_queue',
      token: 'wrong-token',
      dryRun: true,
    });
    assert.strictEqual(unauthFq.status, 'unauthorized');
  }

  // 2. Dry-run preview returns planned counts with ZERO writes and ZERO created tabs
  {
    const env = makeReconcileSandbox();
    const res = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: true,
    });
    assert.strictEqual(res.status, 'ok');
    assert.strictEqual(res.action, 'reconcile_live_outreach_sheets');
    assert.strictEqual(res.dryRun, true);
    assert.deepStrictEqual(res.stepOrder, [
      'spanishRepair',
      'englishSetup',
      'spanishSetup',
      'portugueseSetup',
      'dirtyProspectCleanup',
      'fallbackQueueRefresh',
      'statusTabRefresh',
    ]);
    assert.strictEqual(res.steps.spanishRepair.headerMigrated, true);
    assert.strictEqual(res.steps.spanishRepair.shiftedRows, 3);
    assert.strictEqual(res.steps.spanishRepair.reconciledDuplicates, 1);
    assert.strictEqual(res.steps.dirtyProspectCleanup.repaired, 1);
    assert.strictEqual(res.steps.dirtyProspectCleanup.protectedSkipped, 3);
    assert.strictEqual(res.steps.englishSetup.tabCreated, false);
    assert.ok(res.steps.englishSetup.added > 0);
    assert.strictEqual(res.steps.spanishSetup.tabCreated, false);
    assert.ok(res.steps.spanishSetup.added > 0);
    assert.strictEqual(res.steps.portugueseSetup.tabCreated, true);
    assert.ok(res.steps.portugueseSetup.added > 0);
    assert.strictEqual(res.steps.fallbackQueueRefresh.written, false);
    assert.strictEqual(res.steps.fallbackQueueRefresh.bouncedCount, 1);
    assert.strictEqual(res.steps.fallbackQueueRefresh.needsFallbackCount, 2);
    assert.strictEqual(res.steps.statusTabRefresh.written, false);
    assert.strictEqual(res.steps.statusTabRefresh.sheetName, 'Outreach Status');
    assert.ok(
      res.steps.statusTabRefresh.rowCount > 0,
      'Dry-run statusTabRefresh must report previewed row count'
    );
    assert.ok(
      res.circuitBreaker && typeof res.circuitBreaker === 'object',
      'Dry-run reconcile_live_outreach_sheets must include read-only circuitBreaker snapshot'
    );
    assert.strictEqual(typeof res.circuitBreaker.tripped, 'boolean');
    assert.strictEqual(typeof res.circuitBreaker.bounceRatePct, 'number');
    assert.strictEqual(typeof res.circuitBreaker.bouncedCount, 'number');
    assert.strictEqual(typeof res.circuitBreaker.totalDispatched, 'number');
    assert.ok('windowFloorIso' in res.circuitBreaker);
    assert.ok('cooldownUntil' in res.circuitBreaker);
    assert.ok(
      res.diagnostics && typeof res.diagnostics === 'object',
      'Dry-run reconcile_live_outreach_sheets must include send-readiness diagnostics'
    );
    assert.strictEqual(res.diagnostics.autoSendEnabled, false);
    assert.strictEqual(res.diagnostics.followupEnabled, false);
    assert.strictEqual(res.diagnostics.remainingDailyQuota, 100);
    assert.deepStrictEqual(res.diagnostics.triggerHandlers, []);
    assert.strictEqual(res.diagnostics.dailyPipelineTriggerInstalled, false);
    assert.strictEqual(res.diagnostics.dailyMonitorTriggerInstalled, false);

    // Zero writes on existing sheets and neither PT, Fallback Queue, nor Outreach Status created
    assert.strictEqual(env.sheets['Outreach - Spanish']._writeLog.length, 0);
    assert.strictEqual(env.sheets['Outreach - English']._writeLog.length, 0);
    assert.strictEqual(env.sheets['Outreach - Portuguese'], undefined);
    assert.strictEqual(env.sheets['Fallback Queue'], undefined);
    assert.strictEqual(env.sheets['Outreach Status'], undefined);
    assert.strictEqual(env.lockEvents.length, 0);
  }

  // 3. Live apply runs all 6 steps in deterministic order under a single ScriptLock, then is idempotent
  {
    const env = makeReconcileSandbox();
    // Seed live READY rows that should be downgraded to NEEDS_FALLBACK via EN/ES catalog sync
    // plus a READY catalog row with a corrupted freemail/generic company name.
    env.sheets['Outreach - English']._rows.push(
      [
        'READY',
        'Sidemen',
        'Creator',
        'enquiries@sidemen-ent.com',
        'YouTube / TikTok',
        'https://www.youtube.com/@Sidemen',
        'Old Subject',
        'Old Body with 8 League Hubs',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Gmail',
        'Podcast',
        'show@stak.london',
        'Twitter DM',
        'https://x.com/FootballRamble',
        'Old Subject',
        'Old Body',
        '',
        '',
        '',
        '',
        '',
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
        '',
        '',
        '',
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
        '',
        '',
        '',
        '',
      ]
    );
    env.sheets['Outreach - Spanish']._rows.push([
      'READY',
      'Live Radio',
      'Media',
      'advertise@impremedia.com',
      'Propuesta Playmaker',
      'Hola equipo,\n\nPropuesta antigua.',
      '',
      '',
    ]);

    const first = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(first.status, 'ok');
    assert.strictEqual(first.dryRun, false);
    assert.deepStrictEqual(first.stepOrder, [
      'spanishRepair',
      'englishSetup',
      'spanishSetup',
      'portugueseSetup',
      'dirtyProspectCleanup',
      'fallbackQueueRefresh',
      'statusTabRefresh',
    ]);
    // Outer OUTREACH_SEND_LEASE acquire (1) + single outer ScriptLock across all 7 steps (1) + owner-verified lease release (1)
    const acquires = env.lockEvents.filter((e) => e.action === 'tryLock');
    const releases = env.lockEvents.filter((e) => e.action === 'releaseLock');
    assert.strictEqual(
      acquires.length,
      3,
      'Expected lease acquire, single outer write lock, and lease release'
    );
    assert.strictEqual(
      releases.length,
      3,
      'Expected matching ScriptLock releases for lease acquire, write lock, and lease release'
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'reconcileLiveOutreachSheets must release OUTREACH_SEND_LEASE after completion'
    );

    assert.strictEqual(first.steps.spanishRepair.headerMigrated, true);
    assert.ok(
      first.circuitBreaker && typeof first.circuitBreaker === 'object',
      'Live reconcile_live_outreach_sheets must include read-only circuitBreaker snapshot'
    );
    assert.strictEqual(typeof first.circuitBreaker.tripped, 'boolean');
    assert.strictEqual(typeof first.circuitBreaker.bounceRatePct, 'number');
    assert.ok('windowFloorIso' in first.circuitBreaker);
    assert.ok('cooldownUntil' in first.circuitBreaker);
    assert.strictEqual(first.steps.spanishRepair.shiftedRows, 4);
    assert.strictEqual(first.steps.spanishRepair.reconciledDuplicates, 1);
    assert.ok(first.steps.dirtyProspectCleanup.repaired >= 1);
    // 1 SENT + 1 SKIP (reconciled in step 1) on Spanish + 1 SENT + 1 BOUNCED on English
    assert.strictEqual(first.steps.dirtyProspectCleanup.protectedSkipped, 4);
    assert.ok(
      first.steps.englishSetup.updated >= 2,
      'EN setup must update Sidemen & Football Ramble'
    );
    assert.ok(first.steps.spanishSetup.updated >= 1, 'ES setup must update La Opinión');
    assert.strictEqual(first.steps.portugueseSetup.tabCreated, true);
    assert.ok(first.steps.portugueseSetup.added > 0);
    assert.strictEqual(first.steps.fallbackQueueRefresh.written, true);
    assert.ok(first.steps.fallbackQueueRefresh.total >= 6);
    assert.strictEqual(first.steps.statusTabRefresh.written, true);
    assert.strictEqual(first.steps.statusTabRefresh.sheetName, 'Outreach Status');
    assert.ok(first.steps.statusTabRefresh.rowCount > 0);
    assert.ok(
      first.diagnostics && typeof first.diagnostics === 'object',
      'Live reconcile_live_outreach_sheets must include send-readiness diagnostics'
    );
    assert.strictEqual(first.diagnostics.autoSendEnabled, false);
    assert.strictEqual(first.diagnostics.followupEnabled, false);
    assert.strictEqual(first.diagnostics.dailyPipelineTriggerInstalled, false);
    assert.strictEqual(first.diagnostics.dailyMonitorTriggerInstalled, false);
    assert.ok(env.sheets['Outreach Status'], 'Outreach Status tab must be created on live apply');
    const statusFlat = env.sheets['Outreach Status']._rows.map((r) => r.join(' | ')).join('\n');
    assert.ok(statusFlat.includes('Auto-Send Enabled | false'));
    assert.ok(statusFlat.includes('Follow-Up Enabled | false'));
    assert.ok(statusFlat.includes('Daily Pipeline Trigger Installed | false'));
    assert.ok(statusFlat.includes('Daily Monitor Trigger Installed | false'));

    // EN/ES NEEDS_FALLBACK downgrades and companyCol repairs persisted to live sheets
    const sidemenRow = env.sheets['Outreach - English']._rows.find(
      (r) => r[3] === 'enquiries@sidemen-ent.com'
    );
    assert.ok(sidemenRow, 'Sidemen row must exist on English sheet');
    assert.strictEqual(sidemenRow[0], 'NEEDS_FALLBACK');
    assert.ok(!/8\s+League\s+Hubs/i.test(sidemenRow[7]), 'Sidemen body must be refreshed');

    const footballRambleRow = env.sheets['Outreach - English']._rows.find(
      (r) => r[3] === 'show@stak.london'
    );
    assert.ok(footballRambleRow, 'Football Ramble row must exist on English sheet');
    assert.strictEqual(footballRambleRow[0], 'NEEDS_FALLBACK');
    assert.strictEqual(footballRambleRow[1], 'Football Ramble');

    const laOpinionRow = env.sheets['Outreach - Spanish']._rows.find(
      (r) => r[3] === 'advertise@impremedia.com'
    );
    assert.ok(laOpinionRow, 'La Opinión row must exist on Spanish sheet');
    assert.strictEqual(laOpinionRow[0], 'NEEDS_FALLBACK');
    assert.strictEqual(laOpinionRow[1], 'La Opinión (US Hispanic)');

    // Fallback Queue must contain Sidemen, Football Ramble, La Opinión, and Diario Depor
    const fallbackCompanies = new Set(
      env.sheets['Fallback Queue']._rows.slice(1).map((r) => String(r[3] || '').trim())
    );
    for (const expectedCompany of [
      'Sidemen',
      'Football Ramble',
      'La Opinión (US Hispanic)',
      'Diario Depor (Perú)',
    ]) {
      assert.ok(
        fallbackCompanies.has(expectedCompany),
        `Expected ${expectedCompany} to appear in Fallback Queue`
      );
    }

    // Non-catalog dirty rows cleaned by dirtyProspectCleanup
    const liveRadioRow = env.sheets['Outreach - English']._rows.find(
      (r) => r[3] === 'radio@footyfm.example'
    );
    assert.strictEqual(liveRadioRow[0], 'READY');
    assert.strictEqual(liveRadioRow[1], 'Footyfm');

    const freemailRow = env.sheets['Outreach - English']._rows.find(
      (r) => r[3] === 'scarvesandspikes@gmail.com'
    );
    assert.strictEqual(freemailRow[0], 'PENDING_REVIEW');
    assert.strictEqual(freemailRow[1], 'Partner');

    // Protected SENT row on English sheet must be completely untouched
    const bbcRow = env.sheets['Outreach - English']._rows[2];
    assert.strictEqual(bbcRow[0], 'SENT');
    assert.strictEqual(bbcRow[1], 'BBC Sport — Football News, Scores & Results | Live');

    // Outreach - Portuguese and Fallback Queue now exist and have rows
    assert.ok(env.sheets['Outreach - Portuguese'], 'Outreach - Portuguese tab must be created');
    const ptRowCountAfterFirst = env.sheets['Outreach - Portuguese']._rows.length;
    assert.strictEqual(ptRowCountAfterFirst, 1 + first.steps.portugueseSetup.added);
    assert.ok(env.sheets['Fallback Queue'], 'Fallback Queue tab must be created');
    assert.strictEqual(
      env.sheets['Fallback Queue']._rows.length,
      1 + first.steps.fallbackQueueRefresh.total
    );

    // Second consecutive live apply must be a clean idempotent no-op
    const second = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(second.status, 'ok');
    assert.strictEqual(second.steps.spanishRepair.headerMigrated, false);
    assert.strictEqual(second.steps.spanishRepair.shiftedRows, 0);
    assert.strictEqual(second.steps.spanishRepair.reconciledDuplicates, 0);
    assert.strictEqual(second.steps.spanishRepair.totalMutations, 0);
    assert.strictEqual(second.steps.dirtyProspectCleanup.repaired, 0);
    assert.strictEqual(second.steps.dirtyProspectCleanup.reclassified, 0);
    assert.strictEqual(second.steps.dirtyProspectCleanup.removed, 0);
    assert.strictEqual(second.steps.englishSetup.added, 0);
    assert.strictEqual(second.steps.englishSetup.updated, 0);
    assert.strictEqual(second.steps.spanishSetup.added, 0);
    assert.strictEqual(second.steps.spanishSetup.updated, 0);
    assert.strictEqual(second.steps.portugueseSetup.tabCreated, false);
    assert.strictEqual(second.steps.portugueseSetup.added, 0);
    assert.strictEqual(second.steps.portugueseSetup.updated, 0);
    assert.strictEqual(second.steps.statusTabRefresh.written, true);
    assert.strictEqual(second.steps.statusTabRefresh.sheetName, 'Outreach Status');
    assert.strictEqual(env.sheets['Outreach - Portuguese']._rows.length, ptRowCountAfterFirst);
  }

  // 4. Lock contention returns retryable locked error envelope
  {
    const env = makeReconcileSandbox({ forceLockContention: true });
    const lockedRes = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(lockedRes.status, 'error');
    assert.strictEqual(lockedRes.code, 'locked');
    assert.strictEqual(lockedRes.retryable, true);
  }

  // 5. Standalone refresh_fallback_queue action supports dryRun preview and live write
  {
    const env = makeReconcileSandbox();
    const preview = callDoPost(env, {
      action: 'refresh_fallback_queue',
      token: 'reconcile-secret-token',
      dryRun: true,
    });
    assert.strictEqual(preview.status, 'ok');
    assert.strictEqual(preview.action, 'refresh_fallback_queue');
    assert.strictEqual(preview.dryRun, true);
    assert.strictEqual(preview.result.written, false);
    assert.strictEqual(preview.result.bouncedCount, 1);
    assert.strictEqual(env.sheets['Fallback Queue'], undefined);

    const applied = callDoPost(env, {
      action: 'refresh_fallback_queue',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(applied.status, 'ok');
    assert.strictEqual(applied.dryRun, false);
    assert.strictEqual(applied.result.written, true);
    assert.ok(env.sheets['Fallback Queue']);
    assert.strictEqual(env.sheets['Fallback Queue']._rows.length, 1 + applied.result.total);
  }

  // 6. Active OUTREACH_SEND_LEASE blocks live reconcile & cleanup (zero mutations, zero row shifts)
  //    while allowing dry-run reads and protecting SENDING rows
  {
    const activeLeaseJson = JSON.stringify({
      ownerId: 'batchSendActiveTabOutreach-live-1',
      runner: 'batchSendActiveTabOutreach',
      acquiredAtMs: Date.now() - 5000,
      expiresAtMs: Date.now() + 180000,
    });

    const env = makeReconcileSandbox({
      scriptProps: {
        OUTREACH_SEND_LEASE: activeLeaseJson,
      },
    });
    // Row layout reproducing mid-batch send contention:
    // Row 2 (index 1): blocked domain that cleanup would normally delete
    // Row 3 (index 2): in-flight SENDING row with dirty company name & blocked domain
    env.sheets['Outreach - English'] = createMockSheet('Outreach - English', [
      CANONICAL_HEADER,
      [
        'READY',
        'FIFA Institutional',
        'Media',
        'press@fifa.com',
        '',
        'https://fifa.com',
        'Old Subject',
        'Old Body',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'SENDING',
        'In-Flight Partner — Breaking News | Live',
        'Media',
        'editor@inflight-partner.example',
        '',
        'https://inflight-partner.example',
        'Playmaker partnership',
        'Hi team.',
        '',
        'Sending now',
        '',
        '',
        '',
      ],
      [
        'READY',
        'Next Partner',
        'Media',
        'next@partner.example',
        '',
        'https://partner.example',
        'Playmaker partnership',
        'Hi next team.',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const beforeEnRows = JSON.stringify(env.sheets['Outreach - English']._rows);
    const beforeEsRows = JSON.stringify(env.sheets['Outreach - Spanish']._rows);

    // 6a. Direct reconcileLiveOutreachSheets({ dryRun: false }) throws retryable locked error
    let directReconcileErr = null;
    try {
      env.sandbox.reconcileLiveOutreachSheets({ dryRun: false });
    } catch (err) {
      directReconcileErr = err;
    }
    assert.ok(directReconcileErr, 'Expected live reconcileLiveOutreachSheets to throw when leased');
    assert.strictEqual(directReconcileErr.code, 'locked');
    assert.strictEqual(directReconcileErr.retryable, true);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - Spanish']._rows), beforeEsRows);
    assert.strictEqual(env.sheets['Outreach - Portuguese'], undefined);
    assert.strictEqual(env.sheets['Fallback Queue'], undefined);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 6b. doPost reconcile_live_outreach_sheets returns retryable locked JSON error
    const reconcilePostRes = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(reconcilePostRes.status, 'error');
    assert.strictEqual(reconcilePostRes.code, 'locked');
    assert.strictEqual(reconcilePostRes.retryable, true);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 6c. Direct cleanupDirtyProspectRows({ dryRun: false }) throws retryable locked error with zero row shifts
    let directCleanupErr = null;
    try {
      env.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    } catch (err) {
      directCleanupErr = err;
    }
    assert.ok(directCleanupErr, 'Expected live cleanupDirtyProspectRows to throw when leased');
    assert.strictEqual(directCleanupErr.code, 'locked');
    assert.strictEqual(directCleanupErr.retryable, true);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);
    // Cached rowIndex 3 (array index 2) must still point to the exact same SENDING partner
    assert.strictEqual(
      env.sheets['Outreach - English']._rows[2][3],
      'editor@inflight-partner.example'
    );
    assert.strictEqual(env.sheets['Outreach - English']._rows[2][0], 'SENDING');
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 6d. doPost cleanup_dirty_prospects returns retryable locked JSON error
    const cleanupPostRes = callDoPost(env, {
      action: 'cleanup_dirty_prospects',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(cleanupPostRes.status, 'error');
    assert.strictEqual(cleanupPostRes.code, 'locked');
    assert.strictEqual(cleanupPostRes.retryable, true);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 6e. Dry-run calls proceed without requiring OUTREACH_SEND_LEASE, skip SENDING, and write nothing
    const dryCleanup = env.sandbox.cleanupDirtyProspectRows({
      dryRun: true,
      tabNames: ['Outreach - English'],
    });
    assert.strictEqual(dryCleanup.dryRun, true);
    assert.strictEqual(dryCleanup.protectedSkipped, 1); // 1 SENDING on EN
    assert.strictEqual(dryCleanup.removed.length, 1); // only row 2 (fifa.com) planned for removal
    assert.strictEqual(dryCleanup.repaired.length, 0); // SENDING row not planned for repair
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);

    const dryReconcile = callDoPost(env, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: true,
    });
    assert.strictEqual(dryReconcile.status, 'ok');
    assert.strictEqual(dryReconcile.dryRun, true);
    assert.strictEqual(JSON.stringify(env.sheets['Outreach - English']._rows), beforeEnRows);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 6f. Once send lease is cleared, live cleanup protects SENDING row (even with blocked domain/dirty brand),
    //     increments protectedSkipped, and releases its own OUTREACH_SEND_LEASE on completion
    delete env.scriptProps.OUTREACH_SEND_LEASE;
    env.sheets['Outreach - English']._rows.push([
      'SENDING',
      'UEFA In-Flight — Live',
      'Media',
      'media@uefa.com',
      '',
      'https://uefa.com',
      'Playmaker partnership',
      'Hi UEFA.',
      '',
      'Sending now',
      '',
      '',
      '',
    ]);
    const liveCleanup = env.sandbox.cleanupDirtyProspectRows({
      dryRun: false,
      tabNames: ['Outreach - English'],
    });
    assert.strictEqual(liveCleanup.dryRun, false);
    assert.strictEqual(liveCleanup.protectedSkipped, 2, 'Both SENDING rows must be skipped');
    assert.strictEqual(liveCleanup.removed.length, 1, 'Only READY fifa.com row should be removed');
    assert.strictEqual(liveCleanup.repaired.length, 0, 'SENDING rows must never be repaired');
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'cleanupDirtyProspectRows must release OUTREACH_SEND_LEASE on completion'
    );
    const remainingSending = env.sheets['Outreach - English']._rows.filter(
      (r) => r[0] === 'SENDING'
    );
    assert.strictEqual(remainingSending.length, 2);
    assert.strictEqual(remainingSending[0][1], 'In-Flight Partner — Breaking News | Live');
    assert.strictEqual(remainingSending[1][3], 'media@uefa.com');
  }

  // 7. Send-readiness diagnostics reflect enabled flags & installed triggers in Outreach Status,
  //    and degrade safely when ScriptApp / MailApp are unavailable or throw
  {
    const envReady = makeReconcileSandbox({
      scriptProps: {
        OUTREACH_AUTO_SEND_ENABLED: 'true',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
      },
      remainingQuota: 77,
      initialTriggers: [
        { handler: 'runDailyOutreachPipeline' },
        { handler: 'runDailyOutreachMonitor' },
      ],
    });
    const readyRes = callDoPost(envReady, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: false,
    });
    assert.strictEqual(readyRes.status, 'ok');
    assert.strictEqual(readyRes.steps.statusTabRefresh.written, true);
    assert.strictEqual(readyRes.diagnostics.autoSendEnabled, true);
    assert.strictEqual(readyRes.diagnostics.followupEnabled, true);
    assert.strictEqual(readyRes.diagnostics.remainingDailyQuota, 77);
    assert.deepStrictEqual(readyRes.diagnostics.triggerHandlers, [
      'runDailyOutreachPipeline',
      'runDailyOutreachMonitor',
    ]);
    assert.strictEqual(readyRes.diagnostics.dailyPipelineTriggerInstalled, true);
    assert.strictEqual(readyRes.diagnostics.dailyMonitorTriggerInstalled, true);

    const readyStatusFlat = envReady.sheets['Outreach Status']._rows
      .map((r) => r.join(' | '))
      .join('\n');
    assert.ok(readyStatusFlat.includes('Auto-Send Enabled | true'));
    assert.ok(readyStatusFlat.includes('Follow-Up Enabled | true'));
    assert.ok(readyStatusFlat.includes('Daily Pipeline Trigger Installed | true'));
    assert.ok(readyStatusFlat.includes('Daily Monitor Trigger Installed | true'));

    // Degraded headless environment: ScriptApp & MailApp throw / unavailable
    const envDegraded = makeReconcileSandbox();
    envDegraded.sandbox.ScriptApp = {
      getProjectTriggers: () => {
        throw new Error('ScriptApp unavailable in headless context');
      },
    };
    envDegraded.sandbox.MailApp = {
      getRemainingDailyQuota: () => {
        throw new Error('MailApp unavailable in headless context');
      },
    };
    const degradedRes = callDoPost(envDegraded, {
      action: 'reconcile_live_outreach_sheets',
      token: 'reconcile-secret-token',
      dryRun: true,
    });
    assert.strictEqual(degradedRes.status, 'ok');
    assert.strictEqual(degradedRes.steps.statusTabRefresh.written, false);
    assert.strictEqual(degradedRes.diagnostics.remainingDailyQuota, null);
    assert.deepStrictEqual(degradedRes.diagnostics.triggerHandlers, []);
    assert.strictEqual(degradedRes.diagnostics.dailyPipelineTriggerInstalled, false);
    assert.strictEqual(degradedRes.diagnostics.dailyMonitorTriggerInstalled, false);
    assert.strictEqual(envDegraded.sheets['Outreach Status'], undefined);
  }

  console.log(
    '  ✓ Post-deploy reconcile_live_outreach_sheets (dryRun, single-lock ordering, idempotency, lock/lease contention, SENDING protection, statusTabRefresh & diagnostics) and refresh_fallback_queue verified'
  );
}

// ============================================================================
// TEST 18: Batched dirty-row writes, coalesced deleteRows, and conditional tab formatting
// ============================================================================
{
  const CANONICAL_HEADER = [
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

  // 1. Steady-state reconcileLiveOutreachSheets emits 0 formatting and 0 data-write RPCs on EN/ES/PT
  {
    const env = loadOutreachSandbox({ apiToken: 'rpc-test-token' });
    const first = env.sandbox.reconcileLiveOutreachSheets({ dryRun: false });
    assert.strictEqual(first.steps.englishSetup.tabCreated, true);
    assert.strictEqual(first.steps.spanishSetup.tabCreated, true);
    assert.strictEqual(first.steps.portugueseSetup.tabCreated, true);

    for (const tabName of ['Outreach - English', 'Outreach - Spanish', 'Outreach - Portuguese']) {
      const sheet = env.sheets[tabName];
      assert.ok(sheet, `Expected ${tabName} to be created`);
      // First-time creation must apply full formatting (4 header format + 1 validation + 1 frozen + 13 widths = 19)
      assert.strictEqual(
        sheet._formatLog.filter((e) => e.op === 'setColumnWidth').length,
        13,
        `${tabName} should set all 13 column widths on creation`
      );
      assert.strictEqual(
        sheet._formatLog.filter((e) => e.op === 'setFrozenRows').length,
        1,
        `${tabName} should freeze header row on creation`
      );
      assert.strictEqual(
        sheet._formatLog.filter((e) => e.op === 'setDataValidation').length,
        1,
        `${tabName} should apply status dropdown validation on creation`
      );
      assert.strictEqual(
        sheet._formatLog.filter((e) =>
          ['setBackground', 'setFontColor', 'setFontWeight', 'setHorizontalAlignment'].includes(
            e.op
          )
        ).length,
        4,
        `${tabName} should apply all 4 header styles on creation`
      );

      // Reset logs before steady-state pass
      sheet._writeLog.length = 0;
      sheet._formatLog.length = 0;
    }

    const steady = env.sandbox.reconcileLiveOutreachSheets({ dryRun: false });
    assert.strictEqual(steady.steps.englishSetup.updated, 0);
    assert.strictEqual(steady.steps.englishSetup.added, 0);
    assert.strictEqual(steady.steps.spanishSetup.updated, 0);
    assert.strictEqual(steady.steps.spanishSetup.added, 0);
    assert.strictEqual(steady.steps.portugueseSetup.updated, 0);
    assert.strictEqual(steady.steps.portugueseSetup.added, 0);

    for (const tabName of ['Outreach - English', 'Outreach - Spanish', 'Outreach - Portuguese']) {
      const sheet = env.sheets[tabName];
      assert.strictEqual(
        sheet._formatLog.length,
        0,
        `Steady-state ${tabName} must emit 0 formatting RPCs, got ${JSON.stringify(sheet._formatLog)}`
      );
      assert.strictEqual(
        sheet._writeLog.length,
        0,
        `Steady-state ${tabName} must emit 0 data-write RPCs, got ${JSON.stringify(sheet._writeLog)}`
      );
    }
  }

  // 2. setupSheetTab forceFormat, header migration, and append-only scoped setDataValidation
  {
    const sampleLeads = [
      {
        company: 'Alpha FC Blog',
        category: 'Blog',
        email: 'editor@alphafc.example',
        fallbackChannel: 'Web Form',
        fallbackUrl: 'https://alphafc.example/contact',
        subject: 'Alpha Subject',
        body: 'Alpha Body',
      },
      {
        company: 'Beta FC Pod',
        category: 'Podcast',
        email: 'host@betafc.example',
        fallbackChannel: 'Twitter DM',
        fallbackUrl: 'https://x.com/betafc',
        subject: 'Beta Subject',
        body: 'Beta Body',
      },
    ];

    const enSheet = createMockSheet('Outreach - English', [
      CANONICAL_HEADER,
      [
        'READY',
        'Alpha FC Blog',
        'Blog',
        'editor@alphafc.example',
        'Web Form',
        'https://alphafc.example/contact',
        'Alpha Subject',
        'Alpha Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const env = loadOutreachSandbox({ sheets: { 'Outreach - English': enSheet } });

    // 2a. Appending 1 new lead to an existing formatted tab applies setDataValidation ONLY to the appended row
    const appendRes = env.sandbox.setupSheetTab('Outreach - English', sampleLeads, {
      suppressAlert: true,
      skipFlush: true,
    });
    assert.strictEqual(appendRes.added, 1);
    assert.strictEqual(appendRes.updated, 0);
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setColumnWidth').length, 0);
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setFrozenRows').length, 0);
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setBackground').length, 0);
    const valLogs = enSheet._formatLog.filter((e) => e.op === 'setDataValidation');
    assert.strictEqual(valLogs.length, 1, 'Expected 1 setDataValidation for appended row');
    assert.deepStrictEqual(
      {
        startRow: valLogs[0].startRow,
        startCol: valLogs[0].startCol,
        numRows: valLogs[0].numRows,
        numCols: valLogs[0].numCols,
      },
      { startRow: 3, startCol: 1, numRows: 1, numCols: 1 }
    );

    // 2b. forceFormat: true on an existing clean tab re-applies full formatting
    enSheet._formatLog.length = 0;
    enSheet._writeLog.length = 0;
    env.sandbox.setupSheetTab('Outreach - English', sampleLeads, {
      suppressAlert: true,
      skipFlush: true,
      forceFormat: true,
    });
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setColumnWidth').length, 13);
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setFrozenRows').length, 1);
    assert.strictEqual(enSheet._formatLog.filter((e) => e.op === 'setBackground').length, 1);
    const forceValLogs = enSheet._formatLog.filter((e) => e.op === 'setDataValidation');
    assert.strictEqual(forceValLogs.length, 1);
    assert.strictEqual(forceValLogs[0].startRow, 2);
    assert.strictEqual(forceValLogs[0].numRows, 2);

    // 2c. Existing tab missing follow-up headers triggers migration + full formatting
    const legacySheet = createMockSheet('Outreach - English', [
      CANONICAL_HEADER.slice(0, 10),
      [
        'READY',
        'Alpha FC Blog',
        'Blog',
        'editor@alphafc.example',
        'Web Form',
        'https://alphafc.example/contact',
        'Alpha Subject',
        'Alpha Body',
        '',
        '',
      ],
    ]);
    const legacyEnv = loadOutreachSandbox({ sheets: { 'Outreach - English': legacySheet } });
    legacyEnv.sandbox.setupSheetTab('Outreach - English', [sampleLeads[0]], {
      suppressAlert: true,
      skipFlush: true,
    });
    assert.strictEqual(legacySheet._formatLog.filter((e) => e.op === 'setColumnWidth').length, 13);
    assert.strictEqual(legacySheet._formatLog.filter((e) => e.op === 'setFrozenRows').length, 1);
    assert.strictEqual(
      legacySheet._formatLog.filter((e) => e.op === 'setDataValidation').length,
      1
    );
  }

  // 3. setupSheetTab batches curated row updates with 0 setValue calls and preserves untouched rows/cols
  {
    const leads = [
      {
        company: 'Club One',
        category: 'Media',
        email: 'one@clubone.example',
        fallbackChannel: 'Web Form',
        fallbackUrl: 'https://clubone.example/contact',
        subject: 'New Subject 1',
        body: 'New Body 1',
      },
      {
        company: 'Club Two',
        category: 'Podcast',
        email: 'two@clubtwo.example',
        fallbackChannel: 'Twitter DM',
        fallbackUrl: 'https://x.com/clubtwo',
        subject: 'New Subject 2',
        body: 'New Body 2',
        status: 'NEEDS_FALLBACK',
      },
      {
        company: 'Club Three',
        category: 'Blog',
        email: 'three@clubthree.example',
        fallbackChannel: 'Web Form',
        fallbackUrl: 'https://clubthree.example/contact',
        subject: 'New Subject 3',
        body: 'New Body 3',
      },
      {
        company: 'Club Four Sent',
        category: 'Media',
        email: 'four@clubfour.example',
        fallbackChannel: 'Web Form',
        fallbackUrl: 'https://clubfour.example/contact',
        subject: 'Should Not Overwrite Sent',
        body: 'Should Not Overwrite Sent Body',
      },
    ];

    const headerWithAttr = CANONICAL_HEADER.concat(['Cookieless Landings']);
    const enSheet = createMockSheet('Outreach - English', [
      headerWithAttr,
      [
        'READY',
        'Club One',
        'Old Cat 1',
        'one@clubone.example',
        'Old Chan 1',
        'https://clubone.example/old',
        'Old Subj 1',
        'Old Body 1',
        'TS-KEEP-1',
        'NOTE-KEEP-1',
        'THR-KEEP-1',
        '1',
        '2026-12-31',
        42,
      ],
      [
        'READY',
        'Gmail',
        'Old Cat 2',
        'two@clubtwo.example',
        'Old Chan 2',
        'https://x.com/clubtwo_old',
        'Old Subj 2',
        'Old Body 2',
        'TS-KEEP-2',
        'NOTE-KEEP-2',
        'THR-KEEP-2',
        '2',
        '2026-12-31',
        77,
      ],
      [
        'READY',
        'Club Three',
        'Old Cat 3',
        'three@clubthree.example',
        'Old Chan 3',
        'https://clubthree.example/old',
        'Old Subj 3',
        'Old Body 3',
        'TS-KEEP-3',
        'NOTE-KEEP-3',
        'THR-KEEP-3',
        '',
        '',
        99,
      ],
      [
        'SENT',
        'Club Four Sent',
        'Media',
        'four@clubfour.example',
        'Web Form',
        'https://clubfour.example/contact',
        'Original Sent Subject',
        'Original Sent Body',
        '2026-12-01T10:00:00Z',
        'Sent ok',
        'thr-sent-4',
        '1',
        '',
        123,
      ],
    ]);
    const env = loadOutreachSandbox({ sheets: { 'Outreach - English': enSheet } });
    const res = env.sandbox.setupSheetTab('Outreach - English', leads, {
      suppressAlert: true,
      skipFlush: true,
    });
    assert.strictEqual(res.updated, 3);
    assert.strictEqual(res.preserved, 1);
    assert.strictEqual(res.added, 0);

    // Zero setValue RPCs, zero formatting RPCs, batched setValues only
    assert.strictEqual(
      enSheet._writeLog.filter((w) => w.op === 'setValue').length,
      0,
      'setupSheetTab must emit 0 per-cell setValue calls'
    );
    const setValuesOps = enSheet._writeLog.filter((w) => w.op === 'setValues');
    assert.ok(
      setValuesOps.length >= 1 && setValuesOps.length <= 4,
      `Expected <=4 batched setValues RPCs for 3 dirty rows, got ${setValuesOps.length}`
    );
    assert.strictEqual(
      enSheet._formatLog.length,
      0,
      'Existing tab updates must emit 0 format RPCs'
    );

    // Never touch Recipient Email (col 4), Sent Timestamp (col 9), Notes (col 10), Thread ID (col 11), Attribution (col 14), or SENT row 5
    for (const op of setValuesOps) {
      const endCol = op.startCol + op.numCols - 1;
      const endRow = op.startRow + op.numRows - 1;
      assert.ok(
        !(op.startCol <= 4 && endCol >= 4),
        `Must never overwrite Recipient Email col 4: ${JSON.stringify(op)}`
      );
      assert.ok(endCol <= 8, `Must never overwrite cols > 8: ${JSON.stringify(op)}`);
      assert.ok(endRow <= 4, `Must never overwrite SENT row 5: ${JSON.stringify(op)}`);
    }

    // Verify exact cell updates & preserved fields
    assert.strictEqual(enSheet._rows[1][2], 'Media');
    assert.strictEqual(enSheet._rows[1][6], 'New Subject 1');
    assert.strictEqual(enSheet._rows[1][8], 'TS-KEEP-1');
    assert.strictEqual(enSheet._rows[1][13], 42);

    assert.strictEqual(enSheet._rows[2][0], 'NEEDS_FALLBACK');
    assert.strictEqual(enSheet._rows[2][1], 'Club Two');
    assert.strictEqual(enSheet._rows[2][7], 'New Body 2');
    assert.strictEqual(enSheet._rows[2][9], 'NOTE-KEEP-2');
    assert.strictEqual(enSheet._rows[2][13], 77);

    assert.strictEqual(enSheet._rows[3][6], 'New Subject 3');
    assert.strictEqual(enSheet._rows[3][13], 99);

    assert.strictEqual(enSheet._rows[4][6], 'Original Sent Subject');
    assert.strictEqual(enSheet._rows[4][7], 'Original Sent Body');
  }

  // 4. cleanupDirtyProspectRows batches cell writes, coalesces descending deleteRows, and matches deleteRow fallback
  {
    const buildCleanupRows = () => [
      CANONICAL_HEADER,
      // Row 2: blocked domain (delete run A: 2..3)
      [
        'READY',
        'FIFA Org',
        'Media',
        'press@fifa.com',
        '',
        'https://fifa.com',
        'Subj',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 3: blocked domain (delete run A: 2..3)
      [
        'READY',
        'UEFA Org',
        'Media',
        'media@uefa.com',
        '',
        'https://uefa.com',
        'Subj',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 4: reclassified NEEDS_FALLBACK with contact URL
      [
        'NEEDS_FALLBACK',
        'Tactics Blog',
        'Blog',
        '',
        'Web Form',
        'https://tacticsblog.example/contact',
        'Old subj',
        'Old body',
        '',
        'Initial note',
        '',
        '',
        '',
      ],
      // Row 5: repaired dirty brand name
      [
        'READY',
        'PitchSide — Latest Premier League News, Transfer Rumours & Scores | Live',
        'Media',
        'tips@pitchside.example',
        'Web Form',
        'https://pitchside.example/contact',
        'Old subj',
        'Old body',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 6: stale hub copy on READY row
      [
        'READY',
        'CleanHubBlog',
        'Blog',
        'hello@cleanhubblog.example',
        'Web Form',
        'https://cleanhubblog.example/contact',
        'Old subj',
        'Check out our 8 League Hubs today',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 7: protected SENT row with blocked domain & dirty brand (must remain untouched)
      [
        'SENT',
        'FIFA — Breaking News | Live',
        'Media',
        'sent@fifa.com',
        '',
        'https://fifa.com',
        'Sent Subj',
        'Sent Body',
        '2026-12-01T10:00:00Z',
        'Sent ok',
        'thr-sent',
        '1',
        '',
      ],
      // Row 8: bare no-email NEEDS_FALLBACK (delete run B: 8)
      [
        'NEEDS_FALLBACK',
        'Bare Homepage Blog',
        'Blog',
        '',
        '',
        'https://barehomepage.example',
        'Old subj',
        'Old body',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 9: untouched clean READY row
      [
        'READY',
        'Clean Partner',
        'Blog',
        'hello@cleanpartner.example',
        'Web Form',
        'https://cleanpartner.example/contact',
        'Clean Subject',
        'Clean Body',
        '',
        'Keep note',
        '',
        '',
        '',
      ],
      // Row 10: blocked domain (delete run C: 10..11)
      [
        'READY',
        'Blocked One',
        'Media',
        'one@fifa.com',
        '',
        'https://fifa.com',
        'Subj',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
      // Row 11: blocked domain (delete run C: 10..11)
      [
        'READY',
        'Blocked Two',
        'Media',
        'two@uefa.com',
        '',
        'https://uefa.com',
        'Subj',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ];

    const batchedSheet = createMockSheet('Outreach - English', buildCleanupRows(), {
      supportDeleteRows: true,
    });
    const batchedEnv = loadOutreachSandbox({ sheets: { 'Outreach - English': batchedSheet } });
    const batchedReport = batchedEnv.sandbox.cleanupDirtyProspectRows({
      dryRun: false,
      tabNames: ['Outreach - English'],
    });

    assert.strictEqual(batchedReport.reclassified.length, 1);
    assert.strictEqual(batchedReport.repaired.length, 2);
    assert.strictEqual(batchedReport.removed.length, 5);
    assert.strictEqual(batchedReport.protectedSkipped, 1);
    assert.strictEqual(batchedReport.unchanged, 1);

    // Zero individual setValue and zero single-row deleteRow calls
    assert.strictEqual(
      batchedSheet._writeLog.filter((w) => w.op === 'setValue').length,
      0,
      'cleanupDirtyProspectRows must emit 0 individual setValue calls'
    );
    assert.strictEqual(
      batchedSheet._writeLog.filter((w) => w.op === 'deleteRow').length,
      0,
      'cleanupDirtyProspectRows must use deleteRows when available'
    );

    // All setValues writes must execute BEFORE any deleteRows calls
    const firstDeleteIdx = batchedSheet._writeLog.findIndex((w) => w.op === 'deleteRows');
    const lastSetValuesIdx = batchedSheet._writeLog.reduce(
      (acc, w, idx) => (w.op === 'setValues' ? idx : acc),
      -1
    );
    assert.ok(lastSetValuesIdx >= 0 && firstDeleteIdx > lastSetValuesIdx);

    // Coalesced descending deleteRows ranges: (10, 2), (8, 1), (2, 2)
    const deleteRuns = batchedSheet._writeLog
      .filter((w) => w.op === 'deleteRows')
      .map((w) => ({ startRow: w.startRow, count: w.count }));
    assert.deepStrictEqual(deleteRuns, [
      { startRow: 10, count: 2 },
      { startRow: 8, count: 1 },
      { startRow: 2, count: 2 },
    ]);

    // Fallback when sheet mock lacks deleteRows produces exact cell-for-cell identical output
    const fallbackSheet = createMockSheet('Outreach - English', buildCleanupRows(), {
      supportDeleteRows: false,
    });
    const fallbackEnv = loadOutreachSandbox({ sheets: { 'Outreach - English': fallbackSheet } });
    const fallbackReport = fallbackEnv.sandbox.cleanupDirtyProspectRows({
      dryRun: false,
      tabNames: ['Outreach - English'],
    });

    assert.strictEqual(
      fallbackSheet._writeLog.filter((w) => w.op === 'deleteRow').length,
      5,
      'Fallback mock without deleteRows must call descending deleteRow for each removed row'
    );
    assert.deepStrictEqual(fallbackSheet._rows, batchedSheet._rows);
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(fallbackReport)),
      JSON.parse(JSON.stringify(batchedReport))
    );
  }

  console.log(
    '  ✓ Batched dirty-row writes, coalesced descending deleteRows, and conditional tab formatting verified'
  );
}

// ============================================================================
// TEST 19: Centralized withOutreachExclusiveMutationLock_ lease contention,
//          dry-run bypass, interactive alerts, and clean lease release
// ============================================================================
{
  const LEGACY_ES_HEADERS = [
    'Status',
    'Company / Entity',
    'Category',
    'Recipient Email',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
  ];
  const CANONICAL_HEADERS = [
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
    'Follow-up Stage',
    'Last Contacted',
    'Next Action Date',
  ];

  const makeActiveLease = () =>
    JSON.stringify({
      ownerId: 'batchSendActiveTabOutreach-active-99',
      runner: 'batchSendActiveTabOutreach',
      acquiredAtMs: Date.now() - 4000,
      expiresAtMs: Date.now() + 180000,
    });

  const makeLegacySpanishSheet = () =>
    createMockSheet('Outreach - Spanish', [
      LEGACY_ES_HEADERS,
      [
        'ERROR',
        'Marca Test Partner',
        'Media',
        'redaccion@marcatest.example',
        'Propuesta Playmaker',
        'Hola equipo,\nQueremos proponer una colaboración.',
        '',
        'Domain: marcatest.example',
        '',
        'Blocked send: blank email subject',
      ],
      [
        'READY',
        'AS Test Partner',
        'Media',
        'contacto@astest.example',
        'Propuesta Playmaker',
        'Hola equipo,\nQueremos proponer una colaboración.',
        '',
        'Domain: astest.example',
      ],
    ]);

  const callDoPostJson = (env, body) =>
    JSON.parse(
      env.sandbox
        .doPost({
          postData: { contents: JSON.stringify(body) },
        })
        .getContent()
    );

  // 19a. Helper acquires OUTREACH_SEND_LEASE before ScriptLock and releases lease even on callback error
  {
    const env = loadOutreachSandbox();
    let leaseSeenInsideCallback = null;
    const okVal = env.sandbox.withOutreachExclusiveMutationLock_(
      {
        runner: 'testExclusiveRunner',
        contextLabel: 'test exclusive runner',
        throwOnLocked: true,
      },
      (leaseHandle) => {
        leaseSeenInsideCallback = env.scriptProps.OUTREACH_SEND_LEASE;
        assert.ok(leaseHandle && leaseHandle.lease && leaseHandle.lease.ownerId);
        return 'ok-result';
      }
    );
    assert.strictEqual(okVal, 'ok-result');
    assert.ok(leaseSeenInsideCallback, 'OUTREACH_SEND_LEASE must be held before callback executes');
    assert.strictEqual(
      JSON.parse(leaseSeenInsideCallback).runner,
      'testExclusiveRunner',
      'Lease runner must match caller'
    );
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'tryLock').length, 3);
    assert.strictEqual(env.lockEvents.filter((e) => e.action === 'releaseLock').length, 3);
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'OUTREACH_SEND_LEASE must be released in finally after normal completion'
    );

    assert.throws(
      () =>
        env.sandbox.withOutreachExclusiveMutationLock_(
          {
            runner: 'testExclusiveErrorRunner',
            contextLabel: 'test exclusive error runner',
            throwOnLocked: true,
          },
          () => {
            assert.ok(env.scriptProps.OUTREACH_SEND_LEASE);
            throw new Error('simulated mutation boom');
          }
        ),
      /simulated mutation boom/
    );
    assert.strictEqual(
      env.scriptProps.OUTREACH_SEND_LEASE,
      undefined,
      'OUTREACH_SEND_LEASE must be released in finally even when callback throws'
    );
  }

  // 19b. Active OUTREACH_SEND_LEASE blocks doPost setup_es, setup_en, setup_pt, and
  //      repair_legacy_spanish_outreach_schema with retryable locked JSON, zero writes, intact lease
  {
    const activeLeaseJson = makeActiveLease();
    const esSheet = makeLegacySpanishSheet();
    const enSheet = createMockSheet('Outreach - English', [
      CANONICAL_HEADERS,
      [
        'READY',
        'Initial EN',
        'Media',
        'init@en.example',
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
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      CANONICAL_HEADERS,
      [
        'READY',
        'Initial PT',
        'Media',
        'init@pt.example',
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
    const env = loadOutreachSandbox({
      apiToken: 'excl-token',
      sheets: {
        'Outreach - Spanish': esSheet,
        'Outreach - English': enSheet,
        'Outreach - Portuguese': ptSheet,
      },
      scriptProps: { OUTREACH_SEND_LEASE: activeLeaseJson },
    });
    const beforeEs = JSON.stringify(esSheet._rows);
    const beforeEn = JSON.stringify(enSheet._rows);
    const beforePt = JSON.stringify(ptSheet._rows);

    for (const payload of [
      { action: 'setup_es', token: 'excl-token' },
      { action: 'setup_en', token: 'excl-token' },
      { action: 'setup_pt', token: 'excl-token' },
      { action: 'repair_legacy_spanish_outreach_schema', token: 'excl-token', dryRun: false },
    ]) {
      const resp = callDoPostJson(env, payload);
      assert.strictEqual(resp.status, 'error', `${payload.action} must return error when leased`);
      assert.strictEqual(resp.code, 'locked', `${payload.action} must return code=locked`);
      assert.strictEqual(resp.retryable, true, `${payload.action} must be retryable`);
      assert.strictEqual(JSON.stringify(esSheet._rows), beforeEs);
      assert.strictEqual(JSON.stringify(enSheet._rows), beforeEn);
      assert.strictEqual(JSON.stringify(ptSheet._rows), beforePt);
      assert.strictEqual(esSheet._writeLog.length, 0);
      assert.strictEqual(enSheet._writeLog.length, 0);
      assert.strictEqual(ptSheet._writeLog.length, 0);
      assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);
    }

    // 19c. Dry-run calls succeed while OUTREACH_SEND_LEASE is active with zero writes and intact lease
    const dryPost = callDoPostJson(env, {
      action: 'repair_legacy_spanish_outreach_schema',
      token: 'excl-token',
      dryRun: true,
    });
    assert.strictEqual(dryPost.status, 'ok');
    assert.strictEqual(dryPost.result.dryRun, true);
    assert.ok(dryPost.result.totalMutations > 0);
    assert.strictEqual(JSON.stringify(esSheet._rows), beforeEs);
    assert.strictEqual(esSheet._writeLog.length, 0);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    const dryMenu = env.sandbox.repairLegacySpanishOutreachSchemaDryRun();
    assert.strictEqual(dryMenu.dryRun, true);
    assert.ok(dryMenu.totalMutations > 0);
    assert.strictEqual(JSON.stringify(esSheet._rows), beforeEs);
    assert.strictEqual(esSheet._writeLog.length, 0);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    const dryReconcile = env.sandbox.reconcileLiveOutreachSheets({ dryRun: true });
    assert.strictEqual(dryReconcile.dryRun, true);
    assert.strictEqual(JSON.stringify(esSheet._rows), beforeEs);
    assert.strictEqual(JSON.stringify(enSheet._rows), beforeEn);
    assert.strictEqual(JSON.stringify(ptSheet._rows), beforePt);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);
  }

  // 19d. Active OUTREACH_SEND_LEASE blocks interactive menu actions with zero sheet writes,
  //      intact lease, locked UI alert, and no uncaught error
  {
    const activeLeaseJson = makeActiveLease();
    const esSheet = makeLegacySpanishSheet();
    const enSheet = createMockSheet('Outreach - English', [
      CANONICAL_HEADERS,
      [
        'ERROR',
        'Err Partner',
        'Media',
        'err@en.example',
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
      [
        'SENDING',
        'InFlight',
        'Media',
        'fly@en.example',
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
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      CANONICAL_HEADERS,
      ['READY', 'Init PT', 'Media', 'init@pt.example', '', '', 'Subj', 'Body', '', '', '', '', ''],
    ]);
    const env = loadOutreachSandbox({
      sheets: {
        'Outreach - Spanish': esSheet,
        'Outreach - English': enSheet,
        'Outreach - Portuguese': ptSheet,
      },
      activeSheetName: 'Outreach - English',
      uiAvailable: true,
      confirmResponse: 'YES',
      scriptProps: { OUTREACH_SEND_LEASE: activeLeaseJson },
    });
    const beforeEs = JSON.stringify(esSheet._rows);
    const beforeEn = JSON.stringify(enSheet._rows);
    const beforePt = JSON.stringify(ptSheet._rows);

    for (const fnName of [
      'setupSpanishOutreachTab',
      'setupEnglishOutreachTab',
      'setupPortugueseOutreachTab',
      'repairLegacySpanishOutreachSchema',
    ]) {
      const prevAlerts = env.alertCalls.length;
      const res = env.sandbox[fnName]();
      assert.strictEqual(res.locked, true, `${fnName} must return locked: true when leased`);
      assert.strictEqual(res.skipped, true, `${fnName} must return skipped: true when leased`);
      assert.strictEqual(res.stoppedReason, 'locked');
      assert.strictEqual(
        env.alertCalls.length,
        prevAlerts + 1,
        `${fnName} must surface a single locked UI alert (not a completion alert)`
      );
      assert.strictEqual(env.alertCalls[env.alertCalls.length - 1].lockHeldAtAlert, false);
      assert.strictEqual(JSON.stringify(esSheet._rows), beforeEs);
      assert.strictEqual(JSON.stringify(enSheet._rows), beforeEn);
      assert.strictEqual(JSON.stringify(ptSheet._rows), beforePt);
      assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);
    }

    // resetErrorsToReady: confirmation alert happens first, then locked alert after YES
    const prevAlertsBeforeReset = env.alertCalls.length;
    const resetLockedRes = env.sandbox.resetErrorsToReady();
    assert.strictEqual(resetLockedRes.reset, 0);
    assert.strictEqual(resetLockedRes.cancelled, false);
    assert.strictEqual(resetLockedRes.locked, true);
    assert.strictEqual(resetLockedRes.skipped, true);
    assert.strictEqual(resetLockedRes.stoppedReason, 'locked');
    assert.strictEqual(
      env.alertCalls.length,
      prevAlertsBeforeReset + 2,
      'resetErrorsToReady must show confirmation modal first, then locked alert'
    );
    assert.strictEqual(env.alertCalls[prevAlertsBeforeReset].lockHeldAtAlert, false);
    assert.strictEqual(env.alertCalls[prevAlertsBeforeReset + 1].lockHeldAtAlert, false);
    assert.strictEqual(JSON.stringify(enSheet._rows), beforeEn);
    assert.strictEqual(enSheet._rangeListCalls.length, 0);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, activeLeaseJson);

    // 19e. Once the active send lease clears, every guarded interactive and doPost entry point
    //      succeeds and releases its own OUTREACH_SEND_LEASE cleanly
    delete env.scriptProps.OUTREACH_SEND_LEASE;

    const resetOk = env.sandbox.resetErrorsToReady();
    assert.strictEqual(resetOk.reset, 1);
    assert.strictEqual(resetOk.cancelled, false);
    assert.strictEqual(enSheet._rows[1][0], 'READY');
    assert.strictEqual(enSheet._rows[2][0], 'SENDING');
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, undefined);

    const repairMenuOk = env.sandbox.repairLegacySpanishOutreachSchema();
    assert.strictEqual(repairMenuOk.locked, undefined);
    assert.strictEqual(repairMenuOk.headerMigrated, true);
    assert.strictEqual(repairMenuOk.shiftedRows.length, 2);
    assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, undefined);

    for (const fnName of [
      'setupSpanishOutreachTab',
      'setupEnglishOutreachTab',
      'setupPortugueseOutreachTab',
    ]) {
      const setupOk = env.sandbox[fnName]();
      assert.strictEqual(setupOk.locked, undefined);
      assert.ok(setupOk.totalLeads > 0);
      assert.strictEqual(env.scriptProps.OUTREACH_SEND_LEASE, undefined);
    }

    // Also verify doPost endpoints succeed and release OUTREACH_SEND_LEASE once lease clears
    const postEnv = loadOutreachSandbox({
      apiToken: 'excl-token',
      sheets: { 'Outreach - Spanish': makeLegacySpanishSheet() },
    });
    for (const payload of [
      { action: 'repair_legacy_spanish_outreach_schema', token: 'excl-token', dryRun: false },
      { action: 'setup_es', token: 'excl-token' },
      { action: 'setup_en', token: 'excl-token' },
      { action: 'setup_pt', token: 'excl-token' },
    ]) {
      const okResp = callDoPostJson(postEnv, payload);
      assert.strictEqual(okResp.status, 'ok', `${payload.action} must succeed once lease clears`);
      assert.strictEqual(
        postEnv.scriptProps.OUTREACH_SEND_LEASE,
        undefined,
        `${payload.action} must release OUTREACH_SEND_LEASE on completion`
      );
    }
  }

  console.log(
    '  ✓ Centralized withOutreachExclusiveMutationLock_ verified across all 8 newly guarded endpoints/menu actions, dry-run bypass, and clean lease release'
  );
}

console.log('✅ All Outreach Parity, Locking & Schema-Safe Fix Tests passed!');
