'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

const LEGACY_HEADERS = [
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

const FULL_HEADERS = LEGACY_HEADERS.concat(['Thread ID', 'Follow-Up Stage', 'Next Action Date']);
const ATTRIBUTION_HEADERS = [
  'Cookieless Landings',
  'Consented Visits',
  'Game Starts',
  'Press Kit Downloads',
  'Last Referral At',
];

function createMockSheet(
  name,
  initialRows = [],
  { supportInsertColumns = false, onGetValues = null } = {}
) {
  const rows = initialRows.map((r) => [...r]);
  const columnWidths = {};
  const insertColumnsCalls = [];
  const writeLog = [];
  const readLog = [];

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValue() {
        const row = rows[startRow - 1] || [];
        return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
      },
      getValues() {
        const entry = { op: 'getValues', sheet: name, startRow, startCol, numRows, numCols };
        readLog.push(entry);
        if (typeof onGetValues === 'function') {
          onGetValues(entry);
        }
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
        writeLog.push({ op: 'setValue', row: startRow, col: startCol, val });
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(values) {
        writeLog.push({
          op: 'setValues',
          row: startRow,
          col: startCol,
          numRows: values.length,
          numCols: values[0] ? values[0].length : 0,
          values: values.map((r) => [...r]),
        });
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
      clearContent() {
        writeLog.push({
          op: 'clearContent',
          row: startRow,
          col: startCol,
          numRows,
          numCols,
        });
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

  const sheet = {
    _rows: rows,
    _columnWidths: columnWidths,
    _insertColumnsCalls: insertColumnsCalls,
    _writeLog: writeLog,
    _readLog: readLog,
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
    clearContents: () => {
      rows.length = 0;
    },
    setFrozenRows: () => {},
    setColumnWidth: (col, width) => {
      columnWidths[col] = width;
    },
  };

  if (supportInsertColumns) {
    sheet.insertColumnsBefore = (beforePosition, howMany) => {
      insertColumnsCalls.push({ beforePosition, howMany });
      const idx = beforePosition - 1;
      const blanks = Array(howMany).fill('');
      for (let r = 0; r < rows.length; r++) {
        while (rows[r].length < idx) rows[r].push('');
        rows[r].splice(idx, 0, ...blanks);
      }
    };
  }

  return sheet;
}

function createMockThread(id, messages = [], { firstMessageSubject = '' } = {}) {
  const replies = [];
  const thread = {
    _id: id,
    _messages: messages,
    _replies: replies,
    _getMessagesCalls: 0,
    getId: () => id,
    getMessages: () => {
      thread._getMessagesCalls++;
      return messages;
    },
    getFirstMessageSubject: () => firstMessageSubject,
    reply: (body, opts) => {
      replies.push({ body, opts });
    },
  };
  return thread;
}

function createMockMessage(from, body = '', { isDraft = false } = {}) {
  return {
    getFrom: () => from,
    getPlainBody: () => body,
    isDraft: () => isDraft,
    getHeader: () => '',
  };
}

function loadSandbox({
  sheets = {},
  activeSheetName = null,
  scriptProperties = {},
  threadsById = {},
  includeBatchFetch = true,
  gmailBatchFetchHandler = null,
  getThreadByIdHandler = null,
  activeUserEmail = 'ops@playmaker.best',
  scriptTimeZone = 'Asia/Jerusalem',
  includeUtilitiesFormatDate = true,
  remainingQuota = 100,
  lockAvailable = true,
  dateNow = null,
  uiAvailable = false,
  initialTriggers = [],
  sendEmailError = null,
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const draftSends = [];
  const sentEmails = [];
  const gmailBatchFetchCalls = [];
  const threadLookupIds = [];
  const sleepCalls = [];
  const uiAlerts = [];
  const menuItems = [];
  const lockEvents = [];
  const flushCalls = [];
  const logMessages = [];
  const triggers = initialTriggers.map((t) => ({ ...t }));
  let quotaCounter = remainingQuota;
  let quotaCalls = 0;

  const propsMap = Object.assign(
    {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, Suite 400, London EC1A 1BB, UK',
    },
    scriptProperties
  );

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
      return 'OK';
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
    Utilities: Object.assign(
      {
        sleep: (ms) => {
          sleepCalls.push(ms);
        },
      },
      includeUtilitiesFormatDate
        ? {
            formatDate: (date, tz, format) => {
              if (format !== 'yyyy-MM-dd') {
                throw new Error('Unsupported mock formatDate pattern: ' + format);
              }
              const parts = new Intl.DateTimeFormat('en-US', {
                timeZone: tz,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              }).formatToParts(date);
              const year = parts.find((p) => p.type === 'year').value;
              const month = parts.find((p) => p.type === 'month').value;
              const day = parts.find((p) => p.type === 'day').value;
              return `${year}-${month}-${day}`;
            },
          }
        : {}
    ),
    Session: {
      getActiveUser: () => ({ getEmail: () => activeUserEmail }),
      getEffectiveUser: () => ({ getEmail: () => activeUserEmail }),
      getScriptTimeZone: () => scriptTimeZone,
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (waitMs) => {
          lockEvents.push({ action: 'tryLock', waitMs, acquired: lockAvailable });
          return lockAvailable;
        },
        releaseLock: () => {
          lockEvents.push({ action: 'releaseLock' });
        },
      }),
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
          throw new Error('UI unavailable');
        }
        return mockUi;
      },
    },
    GmailApp: Object.assign(
      {
        search: () => [],
        sendEmail: (recipient, subject, body, opts) => {
          if (typeof sendEmailError === 'function') {
            const maybeErr = sendEmailError(recipient, subject, body, opts);
            if (maybeErr) throw maybeErr;
          } else if (sendEmailError instanceof Error) {
            throw sendEmailError;
          }
          sentEmails.push({ recipient, subject, body, opts });
          quotaCounter = Math.max(0, quotaCounter - 1);
        },
        createDraft: (recipient, subject, body, opts) => ({
          send: () => {
            const threadId = 'thr_' + (draftSends.length + 1);
            draftSends.push({ recipient, subject, body, opts, threadId });
            quotaCounter = Math.max(0, quotaCounter - 1);
            return { getThread: () => ({ getId: () => threadId }) };
          },
        }),
        getThreadById: (id) => {
          threadLookupIds.push(id);
          if (typeof getThreadByIdHandler === 'function') {
            return getThreadByIdHandler(id, threadsById);
          }
          const entry = threadsById[id];
          if (entry instanceof Error) throw entry;
          return entry || null;
        },
      },
      includeBatchFetch
        ? {
            getMessagesForThreads: (chunk) => {
              gmailBatchFetchCalls.push({ count: chunk.length });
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
      WeekDay: { MONDAY: 'MONDAY' },
      getProjectTriggers: () =>
        triggers.map((t) => ({
          _id: t.id,
          getHandlerFunction: () => t.handler,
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
          onWeekDay(day) {
            spec.weekDay = day;
            return builder;
          },
          everyWeeks(weeks) {
            spec.everyWeeks = weeks;
            return builder;
          },
          atHour(hour) {
            spec.atHour = hour;
            return builder;
          },
          create() {
            triggers.push(spec);
            return { _id: spec.id, getHandlerFunction: () => spec.handler };
          },
        };
        return builder;
      },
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
    draftSends,
    sentEmails,
    gmailBatchFetchCalls,
    threadLookupIds,
    sleepCalls,
    flushCalls,
    logMessages,
    getQuotaCalls: () => quotaCalls,
    uiAlerts,
    menuItems,
    lockEvents,
    triggers,
  };
}

function runTests() {
  console.log('=== Testing GAS Outreach 7-Day Follow-Up & Fallback Digest Workflow ===');

  // 1. Schema migration: setupSpanishOutreachTab() and setupEnglishOutreachTab() append cols K-M without shifting A-J
  {
    const legacyEnSheet = createMockSheet('Outreach - English', [
      [...LEGACY_HEADERS],
      [
        'SENT',
        'Legacy Partner',
        'Editorial',
        'legacy@partner.com',
        'Web Contact',
        'https://partner.com/contact',
        'Legacy Subject',
        'Legacy Body',
        '2026-12-01T00:00:00.000Z',
        'Legacy note',
      ],
    ]);
    const { sandbox, sheets } = loadSandbox({
      sheets: { 'Outreach - English': legacyEnSheet },
    });

    sandbox.setupEnglishOutreachTab();
    sandbox.setupSpanishOutreachTab();

    // Legacy EN tab preserves A-J and appends K, L, M
    assert.deepStrictEqual(legacyEnSheet._rows[0].slice(0, 13), FULL_HEADERS);
    assert.strictEqual(legacyEnSheet._rows[1][0], 'SENT');
    assert.strictEqual(legacyEnSheet._rows[1][1], 'Legacy Partner');
    assert.strictEqual(legacyEnSheet._rows[1][9], 'Legacy note');
    assert.strictEqual(legacyEnSheet._columnWidths[11], 180);
    assert.strictEqual(legacyEnSheet._columnWidths[12], 120);
    assert.strictEqual(legacyEnSheet._columnWidths[13], 140);

    // Newly created ES tab has 13-column headers and 13-column rows
    const esSheet = sheets['Outreach - Spanish'];
    assert.deepStrictEqual(esSheet._rows[0], FULL_HEADERS);
    assert.strictEqual(esSheet._rows[1].length, 13);

    // SUPPRESSED_SEND_STATUSES includes SENDING alongside terminal initial-send statuses
    const suppressed = JSON.parse(
      JSON.stringify(vm.runInContext('SUPPRESSED_SEND_STATUSES.slice()', sandbox))
    );
    assert.deepStrictEqual(suppressed, [
      'SENDING',
      'SENT',
      'REPLIED',
      'BOUNCED',
      'FALLBACK_SENT',
      'UNSUBSCRIBED',
    ]);
    console.log(
      '  ✓ Schema migration appends Thread ID, Follow-Up Stage, and Next Action Date in cols K-M without shifting A-J'
    );
  }

  // 2. Initial sends capture Thread ID via createDraft().send(), set Follow-Up Stage = 1, and Next Action Date = +7d
  {
    const fixedMs = Date.parse('2026-12-10T10:00:00.000Z');
    const expectedNextIso = '2026-12-17';

    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'READY',
        'Alpha FC',
        'Editorial',
        'alpha@example.com',
        'Web',
        'https://alpha.example.com',
        'Hello Alpha',
        'Body for Alpha',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      FULL_HEADERS,
      [
        'READY',
        'Beta Fútbol',
        'Editorial',
        'beta@example.es',
        'Web',
        'https://beta.example.es',
        'Hola Beta',
        'Cuerpo para Beta',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);

    const { sandbox, draftSends } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      activeSheetName: 'Outreach - English',
      dateNow: () => fixedMs,
    });

    const activeRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(activeRes.sent, 1);
    assert.strictEqual(draftSends.length, 1);
    assert.strictEqual(enSheet._rows[1][0], 'SENT');
    assert.strictEqual(enSheet._rows[1][10], 'thr_1');
    assert.strictEqual(enSheet._rows[1][11], 1);
    assert.strictEqual(enSheet._rows[1][12], expectedNextIso);

    const dailyRes = sandbox.sendDailyBilingualBatch();
    assert.strictEqual(dailyRes.sent, 1);
    assert.strictEqual(draftSends.length, 2);
    assert.strictEqual(esSheet._rows[1][0], 'SENT');
    assert.strictEqual(esSheet._rows[1][10], 'thr_2');
    assert.strictEqual(esSheet._rows[1][11], 1);
    assert.strictEqual(esSheet._rows[1][12], expectedNextIso);
    console.log(
      '  ✓ Initial sends via batchSendActiveTabOutreach() and sendDailyBilingualBatch() capture Thread ID, stage 1, and +7d Next Action Date'
    );
  }

  // 3. Follow-up gating, thread safety, one-touch cap, cross-tab suppression, and shared daily cap
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');

    const thrDueEn = createMockThread('thr_due_en', [
      createMockMessage('Alex Rivera <ops@playmaker.best>', 'Initial EN pitch'),
    ]);
    const thrDueEs = createMockThread('thr_due_es', [
      createMockMessage('Alex Rivera <alex@playmaker.best>', 'Initial ES pitch'),
    ]);
    const thrHasReply = createMockThread('thr_has_reply', [
      createMockMessage('ops@playmaker.best', 'Initial pitch'),
      createMockMessage('editor@repliedthread.com', 'Sounds interesting!'),
    ]);
    const thrHasBounce = createMockThread('thr_has_bounce', [
      createMockMessage('ops@playmaker.best', 'Initial pitch'),
      createMockMessage('mailer-daemon@googlemail.com', '550 5.1.1 User unknown'),
    ]);
    const thrStage2 = createMockThread('thr_stage2', [
      createMockMessage('ops@playmaker.best', 'Initial pitch'),
    ]);
    const thrFuture = createMockThread('thr_future', [
      createMockMessage('ops@playmaker.best', 'Initial pitch'),
    ]);
    const thrCrossTabBlocked = createMockThread('thr_cross_blocked', [
      createMockMessage('ops@playmaker.best', 'Initial pitch'),
    ]);

    const buildEnRows = () => [
      FULL_HEADERS,
      // Due stage-1 EN row -> SHOULD receive 1 follow-up
      [
        'SENT',
        'Due EN Partner',
        'Editorial',
        'due@enpartner.com',
        'Web',
        'https://enpartner.com',
        'Subj',
        'Body',
        '2026-12-15T09:00:00.000Z',
        'Initial send',
        'thr_due_en',
        1,
        '2026-12-22',
      ],
      // Legacy SENT row with missing Thread ID -> SKIP
      [
        'SENT',
        'Legacy No Thread',
        'Editorial',
        'legacy@nothread.com',
        'Web',
        'https://nothread.com',
        'Subj',
        'Body',
        '2026-12-10T09:00:00.000Z',
        '',
        '',
        1,
        '2026-12-17',
      ],
      // Null thread lookup -> SKIP
      [
        'SENT',
        'Missing Thread',
        'Editorial',
        'missing@thread.com',
        'Web',
        'https://missing.com',
        'Subj',
        'Body',
        '2026-12-10T09:00:00.000Z',
        '',
        'thr_does_not_exist',
        1,
        '2026-12-17',
      ],
      // Thread with external inbound reply -> SKIP
      [
        'SENT',
        'Inbound Reply Thread',
        'Editorial',
        'editor@repliedthread.com',
        'Web',
        'https://repliedthread.com',
        'Subj',
        'Body',
        '2026-12-10T09:00:00.000Z',
        '',
        'thr_has_reply',
        1,
        '2026-12-17',
      ],
      // Thread with bounce daemon message -> SKIP
      [
        'SENT',
        'Bounce Daemon Thread',
        'Editorial',
        'bounce@daemon.com',
        'Web',
        'https://daemon.com',
        'Subj',
        'Body',
        '2026-12-10T09:00:00.000Z',
        '',
        'thr_has_bounce',
        1,
        '2026-12-17',
      ],
      // Stage 2 already -> SKIP (one-touch cap)
      [
        'SENT',
        'Already Followed Up',
        'Editorial',
        'stage2@example.com',
        'Web',
        'https://stage2.com',
        'Subj',
        'Body',
        '2026-12-01T09:00:00.000Z',
        '',
        'thr_stage2',
        2,
        '2026-12-08',
      ],
      // Future Next Action Date -> SKIP
      [
        'SENT',
        'Not Due Yet',
        'Editorial',
        'future@example.com',
        'Web',
        'https://future.com',
        'Subj',
        'Body',
        '2026-12-20T09:00:00.000Z',
        '',
        'thr_future',
        1,
        '2026-12-27',
      ],
      // Cross-tab suppressed (UNSUBSCRIBED in ES tab) -> SKIP
      [
        'SENT',
        'Cross Tab Suppressed',
        'Editorial',
        'cross@blocked.com',
        'Web',
        'https://blocked.com',
        'Subj',
        'Body',
        '2026-12-10T09:00:00.000Z',
        '',
        'thr_cross_blocked',
        1,
        '2026-12-17',
      ],
      // Suppressed statuses -> SKIP
      [
        'REPLIED',
        'Replied Co',
        'Ed',
        'rep@ex.com',
        'W',
        'https://rep.ex',
        'S',
        'B',
        '',
        '',
        'thr_due_en',
        1,
        '2026-12-17',
      ],
      [
        'BOUNCED',
        'Bounced Co',
        'Ed',
        'bnc@ex.com',
        'W',
        'https://bnc.ex',
        'S',
        'B',
        '',
        '',
        'thr_due_en',
        1,
        '2026-12-17',
      ],
      [
        'UNSUBSCRIBED',
        'Unsub Co',
        'Ed',
        'uns@ex.com',
        'W',
        'https://uns.ex',
        'S',
        'B',
        '',
        '',
        'thr_due_en',
        1,
        '2026-12-17',
      ],
      [
        'FALLBACK_SENT',
        'Fb Co',
        'Ed',
        'fb@ex.com',
        'W',
        'https://fb.ex',
        'S',
        'B',
        '',
        '',
        'thr_due_en',
        1,
        '2026-12-17',
      ],
      // READY row for shared daily cap check
      [
        'READY',
        'Fresh Ready Lead',
        'Editorial',
        'fresh@ready.com',
        'Web',
        'https://ready.com',
        'Fresh Subj',
        'Fresh Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ];

    const buildEsRows = () => [
      FULL_HEADERS,
      // Due stage-1 ES row -> SHOULD receive 1 follow-up
      [
        'SENT',
        'Socio ES',
        'Editorial',
        'socio@espartner.es',
        'Web',
        'https://espartner.es',
        'Asunto',
        'Cuerpo',
        '2026-12-14T09:00:00.000Z',
        'Enviado inicial',
        'thr_due_es',
        1,
        '2026-12-21',
      ],
      // Cross-tab UNSUBSCRIBED blocking cross@blocked.com in EN tab
      [
        'UNSUBSCRIBED',
        'Cross Tab Suppressed ES',
        'Editorial',
        'cross@blocked.com',
        'Web',
        'https://blocked.com',
        'Asunto',
        'Cuerpo',
        '',
        '',
        '',
        '',
        '',
      ],
    ];

    // 3a: Gate OFF (OUTREACH_FOLLOWUP_ENABLED unset/false) -> zero follow-ups
    {
      const { sandbox } = loadSandbox({
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', buildEnRows()),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', buildEsRows()),
        },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '3',
        },
        threadsById: {
          thr_due_en: thrDueEn,
          thr_due_es: thrDueEs,
        },
        dateNow: () => todayMs,
      });
      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.followupEnabled, false);
      assert.strictEqual(res.followups.sent, 0);
      assert.strictEqual(res.followups.stoppedReason, 'followup_disabled');
      assert.strictEqual(thrDueEn._replies.length, 0);
      assert.strictEqual(thrDueEs._replies.length, 0);
    }

    // 3b: Both kill-switches ON, DAILY_SEND_CAP=3 -> sends 2 due follow-ups + 1 initial send = 3 total
    {
      const enSheet = createMockSheet('Outreach - English', buildEnRows());
      const esSheet = createMockSheet('Outreach - Spanish', buildEsRows());
      const { sandbox, draftSends, sentEmails } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': esSheet,
        },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '3',
        },
        threadsById: {
          thr_due_en: thrDueEn,
          thr_due_es: thrDueEs,
          thr_has_reply: thrHasReply,
          thr_has_bounce: thrHasBounce,
          thr_stage2: thrStage2,
          thr_future: thrFuture,
          thr_cross_blocked: thrCrossTabBlocked,
        },
        dateNow: () => todayMs,
      });

      const res = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(res.followupEnabled, true);
      assert.strictEqual(res.followups.sent, 2);
      assert.strictEqual(res.followups.sentEn, 1);
      assert.strictEqual(res.followups.sentEs, 1);
      assert.strictEqual(res.sent, 1, 'Remaining daily cap (3 - 2 = 1) used by initial send');
      assert.strictEqual(draftSends.length, 1);
      assert.strictEqual(
        sentEmails.length,
        2,
        'Follow-ups must be dispatched via GmailApp.sendEmail to prospect addresses'
      );

      // Verify thread.reply() is NEVER called on self-only threads
      assert.strictEqual(
        thrDueEn._replies.length,
        0,
        'EN follow-up must not call thread.reply() on a self-only thread'
      );
      assert.strictEqual(
        thrDueEs._replies.length,
        0,
        'ES follow-up must not call thread.reply() on a self-only thread'
      );

      // Verify EN follow-up dispatch, UTMs, compliance footer, & sheet state
      const enFollowUp = sentEmails[0];
      assert.strictEqual(enFollowUp.recipient, 'due@enpartner.com');
      assert.strictEqual(enFollowUp.subject, 'Re: Subj');
      assert.strictEqual(enFollowUp.opts.name, 'Alex Rivera (Playmaker)');
      assert.strictEqual(enFollowUp.opts.replyTo, 'alex@playmaker.best');
      assert.ok(
        enFollowUp.body.includes(
          'https://playmaker.best/?utm_source=due_en_partner&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=followup_7d'
        ),
        'EN follow-up must contain full UTM-tagged Playmaker URL'
      );
      assert.ok(
        enFollowUp.body.includes(
          'https://playmaker.best/marketing.html?utm_source=due_en_partner&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=followup_7d_press_kit'
        ),
        'EN follow-up must contain UTM-tagged English press kit URL'
      );
      assert.ok(
        /Private Friend Leagues/i.test(enFollowUp.body),
        'EN follow-up must include a 2026 second-touch feature hook'
      );
      assert.ok(
        enFollowUp.body.includes('reply with "unsubscribe"'),
        'EN follow-up must include OUTREACH_OPTOUT_EN'
      );
      assert.strictEqual(enSheet._rows[1][11], 2, 'Follow-Up Stage must advance to 2');
      assert.strictEqual(enSheet._rows[1][12], '', 'Next Action Date must be cleared');
      assert.ok(
        String(enSheet._rows[1][9]).includes('Sent 7-day in-thread follow-up (stage 2)'),
        'Notes / Log must record timestamped follow-up note'
      );

      // Verify ES follow-up dispatch, UTMs, neutral Latin-American Spanish, compliance footer, & sheet state
      const esFollowUp = sentEmails[1];
      assert.strictEqual(esFollowUp.recipient, 'socio@espartner.es');
      assert.strictEqual(esFollowUp.subject, 'Re: Asunto');
      assert.strictEqual(esFollowUp.opts.name, 'Alex Rivera (Playmaker)');
      assert.strictEqual(esFollowUp.opts.replyTo, 'alex@playmaker.best');
      assert.ok(
        esFollowUp.body.includes(
          'https://playmaker.best/es/?utm_source=socio_es&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=followup_7d'
        ),
        'ES follow-up must contain full UTM-tagged Playmaker /es/ URL'
      );
      assert.ok(
        esFollowUp.body.includes(
          'https://playmaker.best/es/marketing.html?utm_source=socio_es&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=followup_7d_press_kit'
        ),
        'ES follow-up must contain UTM-tagged Spanish press kit URL'
      );
      assert.ok(
        /Ligas Privadas/i.test(esFollowUp.body),
        'ES follow-up must include a 2026 second-touch feature hook'
      );
      assert.ok(
        esFollowUp.body.includes('Si les encaja') && esFollowUp.body.includes('con su comunidad'),
        'ES follow-up must use neutral Latin-American Spanish (les, su)'
      );
      assert.ok(
        !/\b(?:os|vuestr[ao]s?)\b/i.test(esFollowUp.body),
        'ES follow-up must not use Castilian vosotros forms'
      );
      assert.ok(
        esFollowUp.body.includes('responde con "baja"'),
        'ES follow-up must include OUTREACH_OPTOUT_ES'
      );
      assert.strictEqual(esSheet._rows[1][11], 2);
      assert.strictEqual(esSheet._rows[1][12], '');

      // Verify skipped threads received ZERO replies
      assert.strictEqual(thrHasReply._replies.length, 0);
      assert.strictEqual(thrHasBounce._replies.length, 0);
      assert.strictEqual(thrStage2._replies.length, 0);
      assert.strictEqual(thrFuture._replies.length, 0);
      assert.strictEqual(thrCrossTabBlocked._replies.length, 0);

      // Re-running pipeline must send 0 follow-ups (hard one-touch cap)
      const secondRun = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(secondRun.followups.sent, 0);
      assert.strictEqual(sentEmails.length, 2);
      assert.strictEqual(thrDueEn._replies.length, 0);
      assert.strictEqual(thrDueEs._replies.length, 0);
    }

    // 3c: LockService contention prevents concurrent follow-up sends
    {
      const { sandbox, lockEvents } = loadSandbox({
        sheets: { 'Outreach - English': createMockSheet('Outreach - English', buildEnRows()) },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        lockAvailable: false,
      });
      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.stoppedReason, 'locked');
      assert.ok(lockEvents.some((e) => e.action === 'tryLock' && e.acquired === false));
    }

    console.log(
      '  ✓ Follow-up gating, thread safety, cross-tab suppression, one-touch cap, shared daily cap, and LockService verified'
    );
  }

  // 4. Fallback copy builder, weekly digest, trigger installer, and Sheets menu actions
  {
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'BOUNCED',
        'Footy Creator',
        'YouTube Creator',
        'dead@footycreator.com',
        'Twitter DM',
        'https://x.com/footycreator',
        'Collab',
        'Try Playmaker here: https://playmaker.best/?utm_source=footy_creator&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=hero',
        '',
        'Hard bounce',
        '',
        '',
        '',
      ],
      [
        'NEEDS_FALLBACK',
        'Matchday Blog',
        'Editorial',
        '',
        'Web Contact Form',
        'https://matchdayblog.com/contact',
        'Pitch',
        'No link in body',
        '',
        'No public email',
        '',
        '',
        '',
      ],
      [
        'SENT',
        'Already Sent Co',
        'Editorial',
        'ok@sent.com',
        'Web',
        'https://sent.com',
        'S',
        'B',
        '',
        '',
        '',
        1,
        '2026-12-29',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      FULL_HEADERS,
      [
        'BOUNCED',
        'Diario Gol',
        'Medio Deportivo',
        'rebote@diariogol.es',
        'Web Contact',
        'https://diariogol.es/contacto',
        'Asunto',
        'Prueba Playmaker: https://playmaker.best/es/?utm_source=diario_gol&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=cta',
        '',
        'Bounce 550',
        '',
        '',
        '',
      ],
    ]);

    const { sandbox, sheets, sentEmails, menuItems, uiAlerts, triggers } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      uiAvailable: true,
      initialTriggers: [
        { id: 't_daily', handler: 'runDailyOutreachPipeline' },
        { id: 't_old_weekly', handler: 'sendWeeklyFallbackDigest' },
      ],
    });

    // 4a: openFallbackCopySummary writes 'Fallback Queue' tab with all 3 BOUNCED/NEEDS_FALLBACK rows
    const summaryRes = sandbox.openFallbackCopySummary();
    assert.strictEqual(summaryRes.total, 3);
    assert.strictEqual(summaryRes.bounced, 2);
    assert.strictEqual(summaryRes.needsFallback, 1);
    assert.strictEqual(summaryRes.sheetName, 'Fallback Queue');

    const queueSheet = sheets['Fallback Queue'];
    assert.ok(queueSheet, 'Fallback Queue tab must be created');
    assert.strictEqual(queueSheet._rows.length, 4, '1 header + 3 actionable fallback leads');

    const dmEntry = summaryRes.items.find((i) => i.company === 'Footy Creator');
    assert.strictEqual(dmEntry.channelType, 'social_dm');
    assert.ok(dmEntry.copyText.includes('utm_source=footy_creator'));
    assert.ok(
      dmEntry.playmakerUrl.includes('utm_medium=organic_social'),
      'Social DM fallback must rewrite utm_medium to organic_social'
    );
    assert.strictEqual(
      dmEntry.playmakerUrl.includes('utm_medium=email'),
      false,
      'Social DM fallback must not retain utm_medium=email'
    );
    assert.strictEqual(dmEntry.subject, '');

    const webEnEntry = summaryRes.items.find((i) => i.company === 'Matchday Blog');
    assert.strictEqual(webEnEntry.channelType, 'web_form');
    assert.ok(webEnEntry.copyText.startsWith('Subject: '));
    assert.ok(webEnEntry.playmakerUrl.includes('utm_source=matchday_blog'));
    assert.ok(
      webEnEntry.playmakerUrl.includes('utm_medium=referral'),
      'Synthesized web form fallback must emit utm_medium=referral'
    );

    const webEsEntry = summaryRes.items.find((i) => i.company === 'Diario Gol');
    assert.strictEqual(webEsEntry.channelType, 'web_form');
    assert.strictEqual(webEsEntry.language, 'ES');
    assert.ok(webEsEntry.copyText.startsWith('Asunto: '));
    assert.ok(webEsEntry.copyText.includes('utm_source=diario_gol'));
    assert.ok(
      webEsEntry.playmakerUrl.includes('utm_medium=referral'),
      'Spanish web form fallback must rewrite utm_medium to referral'
    );

    // 4a-ii: Spanish social DM & web form fallback copy must use neutral ustedes (zero Castilian vosotros)
    const vosotrosRe = /\b(?:os|vuestr[oa]s?|pod[eé]is|quer[eé]is|ten[eé]is|sois)\b/i;
    const dmEsCopy = sandbox.buildFallbackCopyForLead({
      company: 'Fútbol Total LatAm',
      category: 'Podcast',
      fallbackChannel: 'Instagram DM',
      fallbackUrl: 'https://instagram.com/futboltotallatam',
      emailBody:
        'Prueba: https://playmaker.best/es/?utm_source=futbol_total_latam&utm_medium=email&utm_campaign=partner_outreach_es',
      isSpanish: true,
    });
    assert.strictEqual(dmEsCopy.channelType, 'social_dm');
    assert.ok(dmEsCopy.playmakerUrl.includes('utm_medium=organic_social'));
    assert.strictEqual(
      vosotrosRe.test(dmEsCopy.copyText),
      false,
      'Spanish social DM fallback must not contain Castilian vosotros: ' + dmEsCopy.copyText
    );
    const countHubDirs = (relDir) => {
      const fullDir = path.join(REPO_ROOT, relDir);
      return fs
        .readdirSync(fullDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(fullDir, d.name, 'index.html')))
        .length;
    };
    const enLeagueHubCount = countHubDirs('leagues');
    const esLeagueHubCount = countHubDirs('es/ligas');
    const enAwardHubCount = countHubDirs('awards');
    const esAwardHubCount = countHubDirs('es/premios');

    assert.ok(dmEsCopy.copyText.includes('¿Les gustaría'));
    assert.ok(dmEsCopy.copyText.includes('su comunidad'));
    assert.ok(dmEsCopy.copyText.includes(`${esLeagueHubCount} Hubs de Liga`));
    assert.ok(dmEsCopy.copyText.includes(`${esAwardHubCount} Hubs de Premios`));
    assert.ok(dmEsCopy.copyText.includes('Pasar y Jugar (2 jugadores) en 12 de 12 modos'));

    assert.strictEqual(
      vosotrosRe.test(webEsEntry.copyText),
      false,
      'Spanish web form fallback must not contain Castilian vosotros: ' + webEsEntry.copyText
    );
    assert.ok(webEsEntry.copyText.includes('Les escribimos'));
    assert.ok(webEsEntry.copyText.includes('Pueden probarlo'));
    assert.ok(webEsEntry.copyText.includes(`${esLeagueHubCount} Hubs de Liga`));
    assert.ok(webEsEntry.copyText.includes(`${esAwardHubCount} Hubs de Premios`));
    assert.ok(webEsEntry.copyText.includes('Pasar y Jugar (2 jugadores) en 12 de 12 modos'));

    const dmEnCopy = sandbox.buildFallbackCopyForLead({
      company: 'Footy Creator',
      category: 'Podcast',
      fallbackChannel: 'X DM',
      fallbackUrl: 'https://x.com/footycreator',
      emailBody:
        'Try: https://playmaker.best/?utm_source=footy_creator&utm_medium=email&utm_campaign=partner_outreach_en',
      isSpanish: false,
    });
    assert.ok(dmEnCopy.copyText.includes(`${enLeagueHubCount} League Hubs`));
    assert.ok(dmEnCopy.copyText.includes(`${enAwardHubCount} Award Hubs`));
    assert.ok(dmEnCopy.copyText.includes('2-Player Pass & Play across 12 of 12 modes'));

    const webEnCopy = sandbox.buildFallbackCopyForLead({
      company: 'Matchday Blog',
      category: 'Digital Football Media',
      fallbackChannel: 'Web Contact',
      fallbackUrl: 'https://matchdayblog.com/contact',
      emailBody:
        'Try: https://playmaker.best/?utm_source=matchday_blog&utm_medium=email&utm_campaign=partner_outreach_en',
      isSpanish: false,
    });
    assert.ok(webEnCopy.copyText.includes(`${enLeagueHubCount} League Hubs`));
    assert.ok(webEnCopy.copyText.includes(`${enAwardHubCount} Award Hubs`));
    assert.ok(webEnCopy.copyText.includes('2-Player Pass & Play across 12 of 12 modes'));

    const followUpEn = sandbox.buildFollowUpReplyBody('Matchday Blog', false, null, 'a@b.com');
    assert.ok(followUpEn.includes(`${enLeagueHubCount} League Hubs`));
    assert.ok(followUpEn.includes(`${enAwardHubCount} Award Hubs`));
    assert.ok(followUpEn.includes('2-Player Pass & Play across 12 of 12 modes'));

    const followUpEs = sandbox.buildFollowUpReplyBody('Diario Gol', true, null, 'a@b.es');
    assert.ok(followUpEs.includes(`${esLeagueHubCount} Hubs de Liga`));
    assert.ok(followUpEs.includes(`${esAwardHubCount} Hubs de Premios`));
    assert.ok(followUpEs.includes('Pasar y Jugar (2 jugadores) en 12 de 12 modos'));

    const dmPtCopy = sandbox.buildFallbackCopyForLead({
      company: 'Trivela',
      category: 'Mídia Esportiva (Brasil)',
      fallbackChannel: 'Instagram DM',
      fallbackUrl: 'https://instagram.com/trivela',
      emailBody:
        'Confira: https://playmaker.best/pt/ligas/brasileirao/?utm_source=trivela&utm_medium=email&utm_campaign=partner_outreach_pt',
      language: 'pt',
    });
    assert.strictEqual(dmPtCopy.channelType, 'social_dm');
    assert.ok(dmPtCopy.playmakerUrl.includes('utm_medium=organic_social'));
    assert.ok(dmPtCopy.playmakerUrl.includes('/pt/'));
    assert.ok(dmPtCopy.copyText.includes(`${enLeagueHubCount} Hubs de Liga`));
    assert.ok(dmPtCopy.copyText.includes(`${enAwardHubCount} Hubs de Premiações`));

    const followUpPt = sandbox.buildFollowUpReplyBody(
      'Trivela',
      'pt',
      null,
      'contato@trivela.com.br'
    );
    assert.ok(followUpPt.includes('/pt/'));
    assert.ok(followUpPt.includes('partner_outreach_pt'));
    assert.ok(
      followUpPt.includes(
        'https://playmaker.best/pt/marketing.html?utm_source=trivela&utm_medium=email&utm_campaign=partner_outreach_pt&utm_content=followup_7d_press_kit'
      ),
      'PT follow-up must contain UTM-tagged Portuguese press kit URL with followup_7d_press_kit'
    );
    assert.ok(
      !followUpPt.includes('/pt/about.html') && !followUpPt.includes('followup_7d_about'),
      'PT follow-up must not link to /pt/about.html or followup_7d_about'
    );
    assert.ok(followUpPt.includes('LGPD'));

    // Default email UTM builder must remain email
    const defaultEmailUrl = sandbox.buildPlaymakerUtmUrl(
      '/',
      'The Athletic',
      'partner_outreach_en',
      'hero'
    );
    assert.ok(defaultEmailUrl.includes('utm_medium=email'));

    // 4b: sendWeeklyFallbackDigest emails active user grouped EN & ES digest
    const digestRes = sandbox.sendWeeklyFallbackDigest();
    assert.strictEqual(digestRes.sent, true);
    assert.strictEqual(digestRes.recipient, 'ops@playmaker.best');
    assert.strictEqual(digestRes.total, 3);
    assert.strictEqual(sentEmails.length, 1);
    assert.ok(sentEmails[0].body.includes('https://x.com/footycreator'));
    assert.ok(sentEmails[0].body.includes('https://matchdayblog.com/contact'));
    assert.ok(sentEmails[0].body.includes('https://diariogol.es/contacto'));
    assert.ok(sentEmails[0].body.includes('FALLBACK_SENT'));

    // 4c: installWeeklyFallbackDigestTrigger deduplicates weekly trigger without removing daily pipeline trigger
    const trigRes = sandbox.installWeeklyFallbackDigestTrigger();
    assert.strictEqual(trigRes.installed, true);
    assert.strictEqual(trigRes.removedExisting, 1);
    assert.strictEqual(triggers.filter((t) => t.handler === 'sendWeeklyFallbackDigest').length, 1);
    assert.strictEqual(
      triggers.filter((t) => t.handler === 'runDailyOutreachPipeline').length,
      1,
      'Daily pipeline trigger must remain intact'
    );

    // 4d: onOpen() wires all 3 new menu actions
    sandbox.onOpen();
    const fnNames = menuItems.map((m) => m.fnName);
    assert.ok(fnNames.includes('runManualDueFollowUps'));
    assert.ok(fnNames.includes('openFallbackCopySummary'));
    assert.ok(fnNames.includes('installWeeklyFallbackDigestTrigger'));
    assert.ok(uiAlerts.length >= 2);

    console.log(
      '  ✓ Fallback copy builder (EN/ES social DM & web form), Fallback Queue summary, weekly digest, trigger installer, and onOpen() menu verified'
    );
  }

  // 5. 15-column pre-PR-#475 attribution migration, idempotency, and header-resolved send/follow-up flows
  {
    const PRE_475_HEADERS = LEGACY_HEADERS.concat(ATTRIBUTION_HEADERS);
    const CANONICAL_18_HEADERS = FULL_HEADERS.concat(ATTRIBUTION_HEADERS);

    // 5a & 5b: setupEnglishOutreachTab() shifts K-O attribution to N-R with zero data loss and is idempotent
    for (const supportInsertColumns of [true, false]) {
      const pre475Sheet = createMockSheet(
        'Outreach - English',
        [
          [...PRE_475_HEADERS],
          [
            'SENT',
            'The Athletic',
            'Editorial',
            'tips@theathletic.com',
            'Web',
            'https://theathletic.com',
            'Pitch Subject',
            'Pitch Body',
            '2026-12-10T10:00:00.000Z',
            'Sent earlier',
            12,
            4,
            3,
            1,
            '2026-12-22T10:08:00.000Z',
          ],
        ],
        { supportInsertColumns }
      );

      const { sandbox } = loadSandbox({
        sheets: { 'Outreach - English': pre475Sheet },
      });

      sandbox.setupEnglishOutreachTab();

      assert.deepStrictEqual(
        pre475Sheet._rows[0],
        CANONICAL_18_HEADERS,
        `15-col tab must migrate to 18 canonical headers (insertColumns=${supportInsertColumns})`
      );
      assert.strictEqual(pre475Sheet._rows[1][0], 'SENT');
      assert.strictEqual(pre475Sheet._rows[1][10], '', 'Thread ID must be blank for legacy row');
      assert.strictEqual(pre475Sheet._rows[1][11], '', 'Follow-Up Stage must be blank');
      assert.strictEqual(pre475Sheet._rows[1][12], '', 'Next Action Date must be blank');
      assert.strictEqual(pre475Sheet._rows[1][13], 12, 'Cookieless Landings preserved in col N');
      assert.strictEqual(pre475Sheet._rows[1][14], 4, 'Consented Visits preserved in col O');
      assert.strictEqual(pre475Sheet._rows[1][15], 3, 'Game Starts preserved in col P');
      assert.strictEqual(pre475Sheet._rows[1][16], 1, 'Press Kit Downloads preserved in col Q');
      assert.strictEqual(
        pre475Sheet._rows[1][17],
        '2026-12-22T10:08:00.000Z',
        'Last Referral At preserved in col R'
      );
      assert.strictEqual(pre475Sheet._columnWidths[11], 180);
      assert.strictEqual(pre475Sheet._columnWidths[12], 120);
      assert.strictEqual(pre475Sheet._columnWidths[13], 140);
      if (supportInsertColumns) {
        assert.strictEqual(pre475Sheet._insertColumnsCalls.length, 1);
      }

      // Repeated setupSheetTab run must be completely idempotent (no second shift or duplicate headers)
      sandbox.setupEnglishOutreachTab();
      assert.deepStrictEqual(pre475Sheet._rows[0], CANONICAL_18_HEADERS);
      assert.strictEqual(pre475Sheet._rows[1][13], 12);
      assert.strictEqual(pre475Sheet._rows[1][14], 4);
      assert.strictEqual(pre475Sheet._rows[1][15], 3);
      assert.strictEqual(pre475Sheet._rows[1][16], 1);
      assert.strictEqual(pre475Sheet._rows[1][17], '2026-12-22T10:08:00.000Z');
      if (supportInsertColumns) {
        assert.strictEqual(
          pre475Sheet._insertColumnsCalls.length,
          1,
          'Idempotent repeat run must not call insertColumnsBefore again'
        );
      }
    }

    // 5c: batchSendActiveTabOutreach & sendDailyBilingualBatch on 10-col legacy and 15-col pre-PR-#475 tabs
    {
      const fixedMs = Date.parse('2026-12-10T10:00:00.000Z');
      const expectedNextIso = '2026-12-17';

      const pre475EnSheet = createMockSheet(
        'Outreach - English',
        [
          [...PRE_475_HEADERS],
          [
            'READY',
            'Guardian Football',
            'Editorial',
            'sport@guardian.example.com',
            'Web',
            'https://guardian.example.com',
            'Hello Guardian',
            'Body for Guardian',
            '',
            '',
            9,
            3,
            2,
            1,
            '2026-12-09T12:00:00.000Z',
          ],
        ],
        { supportInsertColumns: true }
      );
      const legacy10EsSheet = createMockSheet('Outreach - Spanish', [
        [...LEGACY_HEADERS],
        [
          'READY',
          'Panenka',
          'Editorial',
          'hola@panenka.example.es',
          'Web',
          'https://panenka.example.es',
          'Hola Panenka',
          'Cuerpo para Panenka',
          '',
          '',
        ],
      ]);

      const { sandbox } = loadSandbox({
        sheets: {
          'Outreach - English': pre475EnSheet,
          'Outreach - Spanish': legacy10EsSheet,
        },
        activeSheetName: 'Outreach - English',
        dateNow: () => fixedMs,
      });

      const activeRes = sandbox.batchSendActiveTabOutreach();
      assert.strictEqual(activeRes.sent, 1);
      assert.deepStrictEqual(pre475EnSheet._rows[0], CANONICAL_18_HEADERS);
      assert.strictEqual(pre475EnSheet._rows[1][0], 'SENT');
      assert.strictEqual(pre475EnSheet._rows[1][10], 'thr_1');
      assert.strictEqual(pre475EnSheet._rows[1][11], 1);
      assert.strictEqual(pre475EnSheet._rows[1][12], expectedNextIso);
      // Attribution metrics must remain intact in N-R
      assert.strictEqual(pre475EnSheet._rows[1][13], 9);
      assert.strictEqual(pre475EnSheet._rows[1][14], 3);
      assert.strictEqual(pre475EnSheet._rows[1][15], 2);
      assert.strictEqual(pre475EnSheet._rows[1][16], 1);
      assert.strictEqual(pre475EnSheet._rows[1][17], '2026-12-09T12:00:00.000Z');

      const dailyRes = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(dailyRes.sent, 1);
      assert.deepStrictEqual(legacy10EsSheet._rows[0], FULL_HEADERS);
      assert.strictEqual(legacy10EsSheet._rows[1][0], 'SENT');
      assert.strictEqual(legacy10EsSheet._rows[1][10], 'thr_2');
      assert.strictEqual(legacy10EsSheet._rows[1][11], 1);
      assert.strictEqual(legacy10EsSheet._rows[1][12], expectedNextIso);
    }

    // 5d: buildFollowUpBlockedRecipientsSet & sendDueFollowUps respect header-resolved columns
    {
      const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
      const thrCustom = createMockThread('thr_custom_pos', [
        createMockMessage('ops@playmaker.best', 'Initial pitch'),
      ]);

      // EN tab is pre-PR-#475 15-col with Consented Visits = 7 in col 12 (L) and NO follow-up headers
      const pre475EnSheet = createMockSheet('Outreach - English', [
        [...PRE_475_HEADERS],
        [
          'SENT',
          'Shared Contact Co',
          'Editorial',
          'shared@partner.com',
          'Web',
          'https://partner.com',
          'Subj',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          15,
          7,
          5,
          2,
          '2026-12-21T10:00:00.000Z',
        ],
      ]);

      // ES tab has attribution in K-O (11-15) and follow-up headers in P-R (16-18)
      const customOrderEsHeaders = LEGACY_HEADERS.concat(ATTRIBUTION_HEADERS).concat([
        'Thread ID',
        'Follow-Up Stage',
        'Next Action Date',
      ]);
      const customOrderEsSheet = createMockSheet('Outreach - Spanish', [
        customOrderEsHeaders,
        [
          'SENT',
          'Socio Personalizado',
          'Editorial',
          'shared@partner.com',
          'Web',
          'https://partner.es',
          'Asunto',
          'Cuerpo',
          '2026-12-14T09:00:00.000Z',
          'Enviado',
          8,
          4,
          3,
          1,
          '2026-12-21T11:00:00.000Z',
          'thr_custom_pos',
          1,
          '2026-12-21',
        ],
      ]);

      const { sandbox, sentEmails } = loadSandbox({
        sheets: {
          'Outreach - English': pre475EnSheet,
          'Outreach - Spanish': customOrderEsSheet,
        },
        scriptProperties: {
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '5',
        },
        threadsById: { thr_custom_pos: thrCustom },
        dateNow: () => todayMs,
      });

      const res = sandbox.sendDueFollowUps();
      // EN row's Consented Visits (7) in col 12 must NOT block shared@partner.com as stage >= 2
      assert.strictEqual(res.sent, 1);
      assert.strictEqual(res.sentEs, 1);
      assert.strictEqual(thrCustom._replies.length, 0);
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(sentEmails[0].recipient, 'shared@partner.com');
      assert.strictEqual(sentEmails[0].subject, 'Re: Asunto');
      // EN 15-col attribution values untouched
      assert.strictEqual(pre475EnSheet._rows[1][10], 15);
      assert.strictEqual(pre475EnSheet._rows[1][11], 7);
      assert.strictEqual(pre475EnSheet._rows[1][12], 5);
      // ES attribution values in K-O untouched; follow-up columns in P-R updated
      assert.strictEqual(customOrderEsSheet._rows[1][10], 8);
      assert.strictEqual(customOrderEsSheet._rows[1][11], 4);
      assert.strictEqual(customOrderEsSheet._rows[1][12], 3);
      assert.strictEqual(customOrderEsSheet._rows[1][13], 1);
      assert.strictEqual(customOrderEsSheet._rows[1][14], '2026-12-21T11:00:00.000Z');
      assert.strictEqual(customOrderEsSheet._rows[1][15], 'thr_custom_pos');
      assert.strictEqual(customOrderEsSheet._rows[1][16], 2);
      assert.strictEqual(customOrderEsSheet._rows[1][17], '');
    }

    console.log(
      '  ✓ 15-column pre-PR-#475 migration, idempotency, and header-resolved send/follow-up flows verified'
    );
  }

  // 6. Timezone normalization (Asia/Jerusalem), Re: subject fallback, empty-company greetings, & neutral ES copy
  {
    // 6a: Asia/Jerusalem Date cell normalization (winter UTC+2 & summer DST UTC+3) with and without Utilities.formatDate
    const winterMidnightJerusalem = new Date('2026-12-21T22:00:00.000Z'); // 2026-12-22 00:00 Asia/Jerusalem
    const summerMidnightJerusalem = new Date('2026-07-14T21:00:00.000Z'); // 2026-07-15 00:00 Asia/Jerusalem

    for (const includeUtilitiesFormatDate of [true, false]) {
      const { sandbox } = loadSandbox({
        scriptTimeZone: 'Asia/Jerusalem',
        includeUtilitiesFormatDate,
      });
      assert.strictEqual(
        sandbox.normalizeIsoDateOnly(winterMidnightJerusalem),
        '2026-12-22',
        'Winter Asia/Jerusalem midnight Date cell must not shift to previous UTC day'
      );
      assert.strictEqual(
        sandbox.normalizeIsoDateOnly(summerMidnightJerusalem),
        '2026-07-15',
        'Summer DST Asia/Jerusalem midnight Date cell must not shift to previous UTC day'
      );
      assert.strictEqual(
        sandbox.formatIsoDateOnly(winterMidnightJerusalem.getTime()),
        '2026-12-22',
        'formatIsoDateOnly must use script timezone rather than UTC'
      );
    }

    // 6b: End-to-end day-6 vs day-7 trigger with Date cell + thread subject fallback + no double Re: + empty company greetings
    const thrFallbackSubj = createMockThread(
      'thr_fallback_subj',
      [createMockMessage('ops@playmaker.best', 'Initial EN pitch')],
      { firstMessageSubject: 'Daily football trivia partnership' }
    );
    const thrAlreadyRe = createMockThread(
      'thr_already_re',
      [createMockMessage('ops@playmaker.best', 'Initial ES pitch')],
      { firstMessageSubject: 'Ignored thread subject' }
    );

    const buildTzEnRows = () => [
      FULL_HEADERS,
      [
        'SENT',
        '', // Empty company -> must greet "Hi there," and derive utm_source from recipient
        'Editorial',
        'editor@footyblog.com',
        'Web',
        'https://footyblog.com',
        '', // Empty row subject -> must fall back to thread.getFirstMessageSubject()
        'Initial EN body',
        '2026-12-15T09:00:00.000Z',
        '',
        'thr_fallback_subj',
        1,
        winterMidnightJerusalem, // Date cell for 2026-12-22 00:00 Asia/Jerusalem
      ],
    ];
    const buildTzEsRows = () => [
      FULL_HEADERS,
      [
        'SENT',
        '', // Empty company -> must greet "Hola equipo," and derive utm_source from recipient
        'Medio Deportivo',
        'redaccion@diariogol.es',
        'Web',
        'https://diariogol.es',
        'Re: Propuesta Playmaker', // Already prefixed with Re: -> must not double-prefix
        'Initial ES body',
        '2026-12-15T09:00:00.000Z',
        '',
        'thr_already_re',
        1,
        winterMidnightJerusalem,
      ],
    ];

    // On Day 6 in Asia/Jerusalem (2026-12-21 12:00 Asia/Jerusalem = 2026-12-21T10:00:00.000Z) -> must NOT fire
    {
      const { sandbox, sentEmails } = loadSandbox({
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', buildTzEnRows()),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', buildTzEsRows()),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: {
          thr_fallback_subj: thrFallbackSubj,
          thr_already_re: thrAlreadyRe,
        },
        dateNow: () => Date.parse('2026-12-21T10:00:00.000Z'),
      });
      const day6Res = sandbox.sendDueFollowUps();
      assert.strictEqual(day6Res.sent, 0, 'Follow-ups must not fire on day 6 in Asia/Jerusalem');
      assert.strictEqual(sentEmails.length, 0);
    }

    // On Day 7 in Asia/Jerusalem (2026-12-22 09:00 Asia/Jerusalem = 2026-12-22T07:00:00.000Z) -> MUST fire
    {
      const { sandbox, sentEmails } = loadSandbox({
        sheets: {
          'Outreach - English': createMockSheet('Outreach - English', buildTzEnRows()),
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', buildTzEsRows()),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: {
          thr_fallback_subj: thrFallbackSubj,
          thr_already_re: thrAlreadyRe,
        },
        dateNow: () => Date.parse('2026-12-22T07:00:00.000Z'),
      });
      const day7Res = sandbox.sendDueFollowUps();
      assert.strictEqual(day7Res.sent, 2, 'Follow-ups must fire on day 7 in Asia/Jerusalem');
      assert.strictEqual(sentEmails.length, 2);
      assert.strictEqual(thrFallbackSubj._replies.length, 0);
      assert.strictEqual(thrAlreadyRe._replies.length, 0);

      // EN empty-company & thread subject fallback checks
      const enMail = sentEmails[0];
      assert.strictEqual(enMail.recipient, 'editor@footyblog.com');
      assert.strictEqual(enMail.subject, 'Re: Daily football trivia partnership');
      assert.ok(enMail.body.startsWith('Hi there,\n\n'), 'EN empty company must greet "Hi there,"');
      assert.ok(
        !enMail.body.includes('Hi there team,'),
        'EN empty company must never output "Hi there team,"'
      );
      assert.ok(
        enMail.body.includes(
          'https://playmaker.best/?utm_source=editor_footyblog_com&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=followup_7d'
        ),
        'EN empty-company follow-up must derive utm_source from recipient'
      );

      // ES empty-company, no double Re:, & neutral Latin-American Spanish checks
      const esMail = sentEmails[1];
      assert.strictEqual(esMail.recipient, 'redaccion@diariogol.es');
      assert.strictEqual(esMail.subject, 'Re: Propuesta Playmaker');
      assert.ok(
        esMail.body.startsWith('Hola equipo,\n\n'),
        'ES empty company must greet "Hola equipo,"'
      );
      assert.ok(
        !esMail.body.includes('Hola equipo de equipo,'),
        'ES empty company must never output "Hola equipo de equipo,"'
      );
      assert.ok(
        esMail.body.includes(
          'https://playmaker.best/es/?utm_source=redaccion_diariogol_es&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=followup_7d'
        ),
        'ES empty-company follow-up must derive utm_source from recipient'
      );
      assert.ok(
        esMail.body.includes('Si les encaja') && esMail.body.includes('con su comunidad'),
        'ES follow-up must use neutral Latin-American Spanish'
      );
      assert.ok(
        !/\b(?:os|vuestr[ao]s?)\b/i.test(esMail.body),
        'ES follow-up must contain no Castilian vosotros forms'
      );
    }

    console.log(
      '  ✓ Asia/Jerusalem Date normalization, Re: subject fallback, empty-company greetings, UTMs, and neutral Spanish copy verified'
    );
  }

  // 7. Batched post-send Follow-Up Stage + Next Action Date write (contiguous & non-contiguous) and send-error backoff
  {
    const nowMs = Date.parse('2026-12-22T10:00:00.000Z');
    const thrOk = createMockThread('thr_ok_batch', [
      createMockMessage('ops@playmaker.best', 'Initial email'),
    ]);
    const thrErr = createMockThread('thr_err_backoff', [
      createMockMessage('ops@playmaker.best', 'Initial email'),
    ]);

    // 7a: Contiguous stage & next-action cols (12, 13) coalesce into a single setValues([[2, '']])
    const enSheetContig = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENT',
        'Batch FC',
        'Media',
        'ok@batchfc.example',
        'Web',
        'https://batchfc.example',
        'Partnership idea',
        'Body',
        '2026-12-15T09:00:00.000Z',
        'Initial note',
        'thr_ok_batch',
        1,
        '2026-12-22',
      ],
      [
        'SENT',
        'Fail FC',
        'Media',
        'fail@failfc.example',
        'Web',
        'https://failfc.example',
        'Partnership idea',
        'Body',
        '2026-12-15T09:00:00.000Z',
        'Prior note',
        'thr_err_backoff',
        1,
        '2026-12-22',
      ],
    ]);

    const { sandbox, sentEmails } = loadSandbox({
      sheets: { 'Outreach - English': enSheetContig },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById: { thr_ok_batch: thrOk, thr_err_backoff: thrErr },
      dateNow: () => nowMs,
      sendEmailError: (recipient) =>
        recipient === 'fail@failfc.example' ? new Error('=Permanent recipient error 550') : null,
    });

    const res = sandbox.sendDueFollowUps();
    assert.strictEqual(res.sent, 1);
    assert.strictEqual(res.errors, 1);
    assert.strictEqual(sentEmails.length, 1);

    // Row 2 (success): Follow-Up Stage & Next Action Date written together in 1 setValues call
    const row2BatchWrites = enSheetContig._writeLog.filter(
      (w) => w.row === 2 && w.op === 'setValues' && w.col === 12 && w.numCols === 2
    );
    assert.strictEqual(
      row2BatchWrites.length,
      1,
      'Must coalesce Follow-Up Stage and Next Action Date into a single setValues call'
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(row2BatchWrites[0].values)), [[2, '']]);
    assert.strictEqual(enSheetContig._rows[1][11], 2);
    assert.strictEqual(enSheetContig._rows[1][12], '');

    // Row 3 (send error): stage stays 1, Next Action Date advances by 3 days to 2026-12-25, error logged & sanitized
    assert.strictEqual(enSheetContig._rows[2][11], 1, 'Failed row must remain stage 1');
    assert.strictEqual(
      enSheetContig._rows[2][12],
      '2026-12-25',
      'Failed row Next Action Date must advance by FOLLOWUP_ERROR_BACKOFF_DAYS (3 days)'
    );
    assert.ok(
      String(enSheetContig._rows[2][9]).includes('Follow-up send error (backoff until 2026-12-25)'),
      'Failed row Notes / Log must record backoff error note'
    );
    assert.ok(
      String(enSheetContig._rows[2][9]).includes('Permanent recipient error 550'),
      'Error note must include error message'
    );

    // Re-running on 2026-12-23 (next day) must NOT retry the backed-off row
    const dayNextMs = Date.parse('2026-12-23T10:00:00.000Z');
    const { sandbox: nextDaySb } = loadSandbox({
      sheets: { 'Outreach - English': enSheetContig },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById: { thr_ok_batch: thrOk, thr_err_backoff: thrErr },
      dateNow: () => dayNextMs,
      sendEmailError: () => new Error('Should not be called during backoff window'),
    });
    const nextDayRes = nextDaySb.sendDueFollowUps();
    assert.strictEqual(nextDayRes.sent, 0);
    assert.strictEqual(
      nextDayRes.errors,
      0,
      'Backed-off row must not be retried before backoff date'
    );

    // 7b: Non-contiguous Follow-Up Stage & Next Action Date writes Follow-Up Stage FIRST
    const nonContigHeaders = LEGACY_HEADERS.concat([
      'Thread ID',
      'Follow-Up Stage',
      'Custom Spacer',
      'Next Action Date',
    ]);
    const enSheetNonContig = createMockSheet('Outreach - English', [
      nonContigHeaders,
      [
        'SENT',
        'NonContig FC',
        'Media',
        'nc@noncontig.example',
        'Web',
        'https://noncontig.example',
        'Partnership idea',
        'Body',
        '2026-12-15T09:00:00.000Z',
        '',
        'thr_ok_batch',
        1,
        'spacer',
        '2026-12-22',
      ],
    ]);
    const { sandbox: ncSb } = loadSandbox({
      sheets: { 'Outreach - English': enSheetNonContig },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById: { thr_ok_batch: thrOk },
      dateNow: () => nowMs,
    });
    const ncRes = ncSb.sendDueFollowUps();
    assert.strictEqual(ncRes.sent, 1);
    const ncRowWrites = enSheetNonContig._writeLog.filter((w) => w.row === 2);
    assert.strictEqual(
      ncRowWrites.filter((w) => w.op === 'setValue').length,
      0,
      'Non-contiguous post-send writes must use writeRowCellsBatched_ with 0 setValue() calls'
    );
    const stageIdx = ncRowWrites.findIndex(
      (w) => w.op === 'setValues' && w.col === 12 && w.numCols === 1 && w.values[0][0] === 2
    );
    const nextActionIdx = ncRowWrites.findIndex(
      (w) => w.op === 'setValues' && w.col === 14 && w.numCols === 1 && w.values[0][0] === ''
    );
    assert.ok(
      stageIdx !== -1 && nextActionIdx !== -1,
      'Both stage and next action must be written via setValues'
    );
    assert.ok(
      stageIdx < nextActionIdx,
      'Non-contiguous fallback must write Follow-Up Stage BEFORE Next Action Date'
    );
    assert.strictEqual(
      enSheetNonContig._rows[1][12],
      'spacer',
      'Intervening custom spacer column must remain untouched'
    );

    console.log(
      '  ✓ sendDueFollowUps coalesces post-send stage/next-action writes (stage-first fallback) and backs off failed rows'
    );
  }

  // 8. sendDueFollowUps batch-fetches messages via GmailApp.getMessagesForThreads, preserves row-order guards, and keeps threadHasExternalOrBounceMessage backward-compatible
  {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');

    // 8a: 20 due follow-up rows (including external reply, bounce, missing threadId, duplicate recipient)
    //     must batch-fetch messages in 1 getMessagesForThreads call with 0 direct thread.getMessages() calls
    {
      const enRows = [FULL_HEADERS];
      const threadsById = {};
      for (let i = 0; i < 20; i++) {
        const tid = `thr_batch_${i}`;
        const email = i === 19 ? 'due0@batch-fu.example' : `due${i}@batch-fu.example`;
        const threadCell = i === 18 ? '' : tid;
        enRows.push([
          'SENT',
          `BatchCo ${i}`,
          'Media',
          email,
          'Web',
          `https://batchco${i}.example`,
          `Pitch ${i}`,
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          threadCell,
          1,
          '2026-12-20',
        ]);
        if (threadCell) {
          let msgs = [createMockMessage('ops@playmaker.best', 'Initial outreach')];
          if (i === 3) {
            msgs.push(createMockMessage('due3@batch-fu.example', 'Thanks, we already replied'));
          } else if (i === 7) {
            msgs.push(createMockMessage('mailer-daemon@googlemail.com', '550 5.1.1 bounce'));
          }
          threadsById[tid] = createMockThread(tid, msgs, { firstMessageSubject: `Pitch ${i}` });
        }
      }

      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, sentEmails, gmailBatchFetchCalls } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '20' },
        threadsById,
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      // 20 rows total: row 3 external reply (skip), row 7 bounce (skip), row 18 missing threadId (skip), row 19 dup of row 0 (skip) => 16 sent, 4 skipped
      assert.strictEqual(res.sent, 16);
      assert.strictEqual(res.sentEn, 16);
      assert.strictEqual(res.skipped, 4);
      assert.strictEqual(res.stoppedReason, 'completed');
      assert.strictEqual(sentEmails.length, 16);
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [19],
        'sendDueFollowUps must batch-fetch all 19 resolved valid threads in 1 GmailApp.getMessagesForThreads call'
      );
      const totalDirectCalls = Object.values(threadsById).reduce(
        (sum, thr) => sum + thr._getMessagesCalls,
        0
      );
      assert.strictEqual(
        totalDirectCalls,
        0,
        'sendDueFollowUps must make 0 direct thread.getMessages() calls when getMessagesForThreads exists'
      );

      // Verify threadHasExternalOrBounceMessage remains backward-compatible and delegates to messagesHaveExternalOrBounceMessage
      const selfAddresses = new Set(['ops@playmaker.best', 'alex@playmaker.best']);
      assert.strictEqual(
        sandbox.messagesHaveExternalOrBounceMessage(
          threadsById.thr_batch_0._messages,
          selfAddresses
        ),
        false
      );
      assert.strictEqual(
        sandbox.messagesHaveExternalOrBounceMessage(
          threadsById.thr_batch_3._messages,
          selfAddresses
        ),
        true
      );
      assert.strictEqual(
        sandbox.messagesHaveExternalOrBounceMessage(
          threadsById.thr_batch_7._messages,
          selfAddresses
        ),
        true
      );
      assert.strictEqual(
        sandbox.threadHasExternalOrBounceMessage(threadsById.thr_batch_0, selfAddresses),
        false
      );
      assert.strictEqual(
        sandbox.threadHasExternalOrBounceMessage(threadsById.thr_batch_3, selfAddresses),
        true
      );
    }

    // 8b: Fallback when GmailApp.getMessagesForThreads is unavailable still works
    {
      const thrFallback = createMockThread(
        'thr_fb_1',
        [createMockMessage('ops@playmaker.best', 'Initial outreach')],
        { firstMessageSubject: 'Fallback test' }
      );
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'FallbackCo',
          'Media',
          'fb@followup.example',
          'Web',
          'https://fb.example',
          'Fallback test',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_fb_1',
          1,
          '2026-12-20',
        ],
      ]);
      const { sandbox } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_fb_1: thrFallback },
        includeBatchFetch: false,
        dateNow: () => nowMs,
      });
      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 1);
      assert.strictEqual(
        thrFallback._getMessagesCalls,
        1,
        'Must fall back to thread.getMessages() when getMessagesForThreads is unavailable'
      );
    }

    console.log(
      '  ✓ sendDueFollowUps batch-fetches thread messages (20 due rows), preserves row-order guards, and keeps threadHasExternalOrBounceMessage compatible'
    );
  }

  // 9. sendDueFollowUps bounds thread resolution/prefetching to remaining maxSends windows and survives batch-fetch errors
  {
    const baseMs = Date.parse('2026-12-22T12:00:00.000Z');

    // 9a: Large 60-row backlog with maxSends = 5 (and 1 replied thread in window 1) resolves only bounded windows [5, 1]
    {
      const enRows = [FULL_HEADERS];
      const threadsById = {};
      for (let i = 0; i < 60; i++) {
        const tid = `thr_backlog_${i}`;
        enRows.push([
          'SENT',
          `BacklogCo ${i}`,
          'Media',
          `backlog${i}@example.com`,
          'Web',
          `https://backlog${i}.example`,
          `Pitch ${i}`,
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          tid,
          1,
          '2026-12-20',
        ]);
        const msgs = [createMockMessage('ops@playmaker.best', 'Initial outreach')];
        if (i === 2) {
          msgs.push(createMockMessage('backlog2@example.com', 'Already replied!'));
        }
        threadsById[tid] = createMockThread(tid, msgs, { firstMessageSubject: `Pitch ${i}` });
      }

      // Simulate 10s per getThreadById: prefetching all 60 would burn 600s > 270s (0 sends),
      // whereas bounded windows resolve only 6 threads (60s) and send all 5 follow-ups!
      let fakeNow = baseMs;
      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, sentEmails, gmailBatchFetchCalls, threadLookupIds } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '5' },
        threadsById,
        dateNow: () => fakeNow,
        getThreadByIdHandler: (id, map) => {
          fakeNow += 10000;
          return map[id] || null;
        },
      });

      const res = sandbox.sendDueFollowUps({ maxSends: 5, startTimeMs: baseMs });
      assert.strictEqual(res.sent, 5, 'Must send all 5 follow-ups within time budget');
      assert.strictEqual(res.skipped, 1, 'Replied thread at index 2 must be skipped');
      assert.strictEqual(res.stoppedReason, 'daily_cap');
      assert.strictEqual(sentEmails.length, 5);
      assert.strictEqual(
        threadLookupIds.length,
        6,
        'Must resolve only 5 (window 1) + 1 (window 2) threads instead of all 60'
      );
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [5, 1],
        'Batch fetches must be bounded to remainingSends per window ([5, 1])'
      );
    }

    // 9b: Large backlog hitting MAX_EXECUTION_MS during window stops cleanly with time_limit without prefetching all rows
    {
      const enRows = [FULL_HEADERS];
      const threadsById = {};
      for (let i = 0; i < 60; i++) {
        const tid = `thr_tl_${i}`;
        enRows.push([
          'SENT',
          `TimeCo ${i}`,
          'Media',
          `time${i}@example.com`,
          'Web',
          `https://time${i}.example`,
          `Pitch ${i}`,
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          tid,
          1,
          '2026-12-20',
        ]);
        threadsById[tid] = createMockThread(
          tid,
          [createMockMessage('ops@playmaker.best', 'Initial outreach')],
          { firstMessageSubject: `Pitch ${i}` }
        );
      }

      let fakeNow = baseMs;
      const enSheet = createMockSheet('Outreach - English', enRows);
      const { sandbox, threadLookupIds } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '20' },
        threadsById,
        dateNow: () => fakeNow,
        getThreadByIdHandler: (id, map) => {
          fakeNow += 100000;
          return map[id] || null;
        },
      });

      const res = sandbox.sendDueFollowUps({ maxSends: 20, startTimeMs: baseMs });
      assert.strictEqual(res.stoppedReason, 'time_limit');
      assert.ok(
        threadLookupIds.length <= 3,
        `Expected at most 3 lookups before hitting 270s MAX_EXECUTION_MS, got ${threadLookupIds.length}`
      );
    }

    // 9c: sendDueFollowUps completes via per-thread fallback when GmailApp.getMessagesForThreads throws
    {
      const thrOk = createMockThread(
        'thr_err_ok',
        [createMockMessage('ops@playmaker.best', 'Initial outreach')],
        { firstMessageSubject: 'Ok follow-up' }
      );
      const thrReplied = createMockThread(
        'thr_err_rep',
        [
          createMockMessage('ops@playmaker.best', 'Initial outreach'),
          createMockMessage('replied@err.example', 'Thanks!'),
        ],
        { firstMessageSubject: 'Replied follow-up' }
      );
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'OkCo',
          'Media',
          'ok@err.example',
          'Web',
          'https://ok.example',
          'Ok follow-up',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_err_ok',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'RepliedCo',
          'Media',
          'replied@err.example',
          'Web',
          'https://rep.example',
          'Replied follow-up',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_err_rep',
          1,
          '2026-12-20',
        ],
      ]);

      const { sandbox, sentEmails } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_err_ok: thrOk, thr_err_rep: thrReplied },
        gmailBatchFetchHandler: () => {
          throw new Error('Transient GmailApp.getMessagesForThreads failure');
        },
        dateNow: () => baseMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 1, 'Unaffected follow-up must send via per-thread fallback');
      assert.strictEqual(res.skipped, 1, 'Replied thread must still be skipped via fallback');
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(sentEmails[0].recipient, 'ok@err.example');
      assert.strictEqual(thrOk._getMessagesCalls, 1);
      assert.strictEqual(thrReplied._getMessagesCalls, 1);
    }

    console.log(
      '  ✓ sendDueFollowUps bounds thread prefetching to remaining maxSends windows and degrades cleanly on batch-fetch errors'
    );
  }

  // 10. Regression tests: in-memory quota tracking, batched row writes, deferred error flushes, quota-bounded windowLimit, and threadId lookup dedup
  {
    const nowMs = Date.parse('2026-12-22T14:00:00.000Z');

    // 10a: Mixed errors & sends (Error -> Sent -> Sent -> Error):
    //      - Exactly 1 MailApp.getRemainingDailyQuota() call (preflight only)
    //      - 0 setValue() calls on both sent and failed rows
    //      - Minimal setValues() calls: [10,1]+[12,2] per sent row, [10,1]+[13,1] per failed row
    //      - 0 immediate flushes on error rows; flushed on next sent row + 1 loop-exit flush for trailing error
    //      - runManualDueFollowUps UI alert reports accurate in-memory remainingQuota
    {
      const threadsById = {
        thr_rpc_0: createMockThread('thr_rpc_0', [
          createMockMessage('ops@playmaker.best', 'Initial 0'),
        ]),
        thr_rpc_1: createMockThread('thr_rpc_1', [
          createMockMessage('ops@playmaker.best', 'Initial 1'),
        ]),
        thr_rpc_2: createMockThread('thr_rpc_2', [
          createMockMessage('ops@playmaker.best', 'Initial 2'),
        ]),
        thr_rpc_3: createMockThread('thr_rpc_3', [
          createMockMessage('ops@playmaker.best', 'Initial 3'),
        ]),
      };
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'ErrFirst FC',
          'Media',
          'err1@rpc.example',
          'Web',
          'https://err1.example',
          'Pitch 0',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_rpc_0',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'OkOne FC',
          'Media',
          'ok1@rpc.example',
          'Web',
          'https://ok1.example',
          'Pitch 1',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_rpc_1',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'OkTwo FC',
          'Media',
          'ok2@rpc.example',
          'Web',
          'https://ok2.example',
          'Pitch 2',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_rpc_2',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'ErrLast FC',
          'Media',
          'err2@rpc.example',
          'Web',
          'https://err2.example',
          'Pitch 3',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_rpc_3',
          1,
          '2026-12-20',
        ],
      ]);

      const { sandbox, sentEmails, flushCalls, getQuotaCalls, uiAlerts } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        threadsById,
        remainingQuota: 50,
        uiAvailable: true,
        dateNow: () => nowMs,
        sendEmailError: (recipient) =>
          recipient.startsWith('err') ? new Error('Transient SMTP 421') : null,
      });

      const res = sandbox.runManualDueFollowUps();
      assert.strictEqual(res.sent, 2);
      assert.strictEqual(res.sentEn, 2);
      assert.strictEqual(res.sentEs, 0);
      assert.strictEqual(res.skipped, 0);
      assert.strictEqual(res.errors, 2);
      assert.strictEqual(res.stoppedReason, 'completed');
      assert.strictEqual(res.remainingQuota, 48);
      assert.strictEqual(sentEmails.length, 2);

      // Baseline called getRemainingDailyQuota 1 (preflight) + 1 (window) + 4 (candidates) + 1 (summary) = 7 times.
      // Optimized must call it exactly once in preflight.
      assert.strictEqual(
        getQuotaCalls(),
        1,
        'sendDueFollowUps must call MailApp.getRemainingDailyQuota() exactly once in preflight'
      );

      // Zero setValue() calls across both sent and failed follow-up rows
      const setValueWrites = enSheet._writeLog.filter((w) => w.op === 'setValue');
      assert.strictEqual(
        setValueWrites.length,
        0,
        'sendDueFollowUps must issue 0 setValue() calls on sent and failed rows'
      );

      // Each of the 4 rows (2 sent + 2 failed) issues 3 setValues() calls:
      // 1 pre-send FOLLOWUP_SENDING claim [12, 1] + 2 post-send/error writes ([10, 1] + [12, 2]) = 12 total
      const setValuesWrites = enSheet._writeLog.filter((w) => w.op === 'setValues');
      assert.strictEqual(setValuesWrites.length, 12);
      // Row 2 (error): [12, 1] (FOLLOWUP_SENDING claim) + [10, 1] (notes) + [12, 2] (stage 1 + backoff)
      assert.deepStrictEqual(
        setValuesWrites.filter((w) => w.row === 2).map((w) => [w.col, w.numCols]),
        [
          [12, 1],
          [10, 1],
          [12, 2],
        ]
      );
      // Row 3 (sent): [12, 1] (FOLLOWUP_SENDING claim) + [10, 1] (notes) + [12, 2] (stage 2 + empty nextActionDate)
      assert.deepStrictEqual(
        setValuesWrites.filter((w) => w.row === 3).map((w) => [w.col, w.numCols]),
        [
          [12, 1],
          [10, 1],
          [12, 2],
        ]
      );
      assert.strictEqual(enSheet._rows[1][10], 'thr_rpc_0');
      assert.strictEqual(enSheet._rows[2][10], 'thr_rpc_1');

      // Centralized lock-release flushes in withOutreachWriteLock_ flush every lock-protected
      // section (init, pre-send checks, error-backoff writebacks, post-send writebacks, final)
      const sentSoFarSeq = flushCalls.map((f) => f.sentSoFar);
      assert.ok(
        sentSoFarSeq.includes(0) && sentSoFarSeq.includes(1) && sentSoFarSeq.includes(2),
        `Expected lock-release flushes across sentSoFar 0, 1, and 2, got ${JSON.stringify(sentSoFarSeq)}`
      );
      assert.strictEqual(
        sentSoFarSeq[sentSoFarSeq.length - 1],
        2,
        'Trailing error-backoff writeback must be flushed before lock release'
      );

      // Operator alert preserves exact formatting with accurate in-memory remainingQuota
      assert.strictEqual(uiAlerts.length, 1);
      assert.strictEqual(uiAlerts[0].title, 'Follow-Up Pass Complete');
      assert.ok(
        uiAlerts[0].prompt.includes('Remaining Gmail quota: 48'),
        'Manual follow-up alert must report in-memory remainingQuota'
      );
    }

    // 10b: Error followed by Sent with NO trailing error issues only 1 flush (no redundant loop-exit flush)
    {
      const threadsById = {
        thr_ef_0: createMockThread('thr_ef_0', [
          createMockMessage('ops@playmaker.best', 'Initial 0'),
        ]),
        thr_ef_1: createMockThread('thr_ef_1', [
          createMockMessage('ops@playmaker.best', 'Initial 1'),
        ]),
      };
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'ErrCo',
          'Media',
          'err@ef.example',
          'Web',
          'https://err.example',
          'Pitch 0',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_ef_0',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'OkCo',
          'Media',
          'ok@ef.example',
          'Web',
          'https://ok.example',
          'Pitch 1',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_ef_1',
          1,
          '2026-12-20',
        ],
      ]);
      const { sandbox, flushCalls, getQuotaCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById,
        remainingQuota: 40,
        dateNow: () => nowMs,
        sendEmailError: (recipient) => (recipient === 'err@ef.example' ? new Error('421') : null),
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 1);
      assert.strictEqual(res.errors, 1);
      assert.strictEqual(res.remainingQuota, 39);
      assert.strictEqual(getQuotaCalls(), 1);
      const flushSeq10b = flushCalls.map((f) => f.sentSoFar);
      assert.ok(
        flushSeq10b.includes(0) && flushSeq10b.includes(1),
        `Expected lock-release flushes before and after successful send, got ${JSON.stringify(flushSeq10b)}`
      );
      assert.strictEqual(
        flushSeq10b.filter((n) => n === 1).length,
        1,
        'Successful send after error must clear hasPendingFlush so loop exit does not issue an extra flush'
      );
    }

    // 10c: Quota-bounded windowLimit stops thread prefetching at quota headroom near quotaReserve
    {
      const enRows = [FULL_HEADERS];
      const threadsById = {};
      for (let i = 0; i < 15; i++) {
        const tid = `thr_qbound_${i}`;
        enRows.push([
          'SENT',
          `QuotaCo ${i}`,
          'Media',
          `q${i}@quota.example`,
          'Web',
          `https://q${i}.example`,
          `Pitch ${i}`,
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          tid,
          1,
          '2026-12-20',
        ]);
        threadsById[tid] = createMockThread(tid, [
          createMockMessage('ops@playmaker.best', 'Initial'),
        ]);
      }

      const enSheet = createMockSheet('Outreach - English', enRows);
      // quotaReserve = 10, remainingQuota = 12 => headroom = 2 sends (even though maxSends = 20)
      const { sandbox, threadLookupIds, gmailBatchFetchCalls, getQuotaCalls } = loadSandbox({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': createMockSheet('Outreach - Spanish', [FULL_HEADERS]),
        },
        scriptProperties: {
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '20',
          OUTREACH_QUOTA_RESERVE: '10',
        },
        threadsById,
        remainingQuota: 12,
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 2);
      assert.strictEqual(res.stoppedReason, 'quota_reserve');
      assert.strictEqual(res.remainingQuota, 10);
      assert.strictEqual(getQuotaCalls(), 1);
      assert.strictEqual(
        threadLookupIds.length,
        2,
        'windowLimit must be bounded by remainingQuota - quotaReserve (2) instead of prefetching all 15 threads'
      );
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [2]
      );
    }

    // 10d: Duplicate candidate.threadId rows within the same window deduplicate GmailApp.getThreadById RPCs
    {
      const sharedThread = createMockThread('thr_shared_dup', [
        createMockMessage('ops@playmaker.best', 'Initial shared'),
      ]);
      const uniqueThread = createMockThread('thr_unique_1', [
        createMockMessage('ops@playmaker.best', 'Initial unique'),
      ]);
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'SharedCo A',
          'Media',
          'a@shared.example',
          'Web',
          'https://shared.example',
          'Pitch A',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_shared_dup',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'SharedCo B',
          'Media',
          'b@shared.example',
          'Web',
          'https://shared.example',
          'Pitch B',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_shared_dup',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'UniqueCo',
          'Media',
          'u@unique.example',
          'Web',
          'https://unique.example',
          'Pitch U',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_unique_1',
          1,
          '2026-12-20',
        ],
      ]);

      const { sandbox, threadLookupIds, gmailBatchFetchCalls, getQuotaCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '10' },
        threadsById: { thr_shared_dup: sharedThread, thr_unique_1: uniqueThread },
        remainingQuota: 50,
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 3);
      assert.strictEqual(getQuotaCalls(), 1);
      assert.deepStrictEqual(
        threadLookupIds,
        ['thr_shared_dup', 'thr_unique_1'],
        'Duplicate candidate.threadId in the same window must call GmailApp.getThreadById only once'
      );
      assert.deepStrictEqual(
        gmailBatchFetchCalls.map((c) => c.count),
        [2],
        'Deduplicated thread must also be batch-fetched only once in getMessagesForThreads'
      );
    }

    // 10e: Non-contiguous reverse layout (Next Action Date col 12, Custom Spacer col 13, Follow-Up Stage col 14)
    //      must still write Follow-Up Stage BEFORE Next Action Date with 0 setValue() calls and untouched spacer
    {
      const revHeaders = LEGACY_HEADERS.concat([
        'Thread ID',
        'Next Action Date',
        'Custom Spacer',
        'Follow-Up Stage',
      ]);
      const revThread = createMockThread('thr_rev_nc', [
        createMockMessage('ops@playmaker.best', 'Initial'),
      ]);
      const revSheet = createMockSheet('Outreach - English', [
        revHeaders,
        [
          'SENT',
          'RevNC FC',
          'Media',
          'rev@nc.example',
          'Web',
          'https://revnc.example',
          'Pitch',
          'Body',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_rev_nc',
          '2026-12-20',
          'keep_me',
          1,
        ],
      ]);

      const { sandbox } = loadSandbox({
        sheets: { 'Outreach - English': revSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_rev_nc: revThread },
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 1);
      const revWrites = revSheet._writeLog.filter((w) => w.row === 2);
      assert.strictEqual(revWrites.filter((w) => w.op === 'setValue').length, 0);
      const stageIdx = revWrites.findIndex(
        (w) => w.op === 'setValues' && w.col === 14 && w.numCols === 1 && w.values[0][0] === 2
      );
      const nextActionIdx = revWrites.findIndex(
        (w) => w.op === 'setValues' && w.col === 12 && w.numCols === 1 && w.values[0][0] === ''
      );
      assert.ok(stageIdx !== -1 && nextActionIdx !== -1);
      assert.ok(
        stageIdx < nextActionIdx,
        'Reverse non-contiguous layout must still write Follow-Up Stage BEFORE Next Action Date'
      );
      assert.strictEqual(revSheet._rows[1][10], 'thr_rev_nc');
      assert.strictEqual(revSheet._rows[1][12], 'keep_me');
    }

    console.log(
      '  ✓ sendDueFollowUps in-memory quota tracking (1 preflight RPC), batched row writes (0 setValue), deferred error flushes, quota-bounded windows, and threadId dedup verified'
    );
  }

  // 11. Post-send sheet writeback failures record sent counts, suppression, cap enforcement, and pacing
  {
    const nowMs = Date.parse('2026-12-22T09:00:00.000Z');

    // 11a: Duplicate recipient rows when row 2 post-send writeback throws -> only 1 email sent to duplicate recipient, pacing runs, and error is logged
    {
      const thrDup1 = createMockThread('thr_wb_dup_1', [
        createMockMessage('ops@playmaker.best', 'Initial pitch 1'),
      ]);
      const thrDup2 = createMockThread('thr_wb_dup_2', [
        createMockMessage('ops@playmaker.best', 'Initial pitch 2'),
      ]);
      const thrOther = createMockThread('thr_wb_other', [
        createMockMessage('ops@playmaker.best', 'Initial pitch 3'),
      ]);

      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Dup Partner Row 2',
          'Editorial',
          'dup@partner.example',
          'Web',
          'https://partner.example',
          'Pitch 1',
          'Body 1',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_wb_dup_1',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'Dup Partner Row 3',
          'Editorial',
          'dup@partner.example',
          'Web',
          'https://partner.example',
          'Pitch 2',
          'Body 2',
          '2026-12-10T09:00:00.000Z',
          'Initial note 2',
          'thr_wb_dup_2',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'Other Partner Row 4',
          'Editorial',
          'other@partner.example',
          'Web',
          'https://other.example',
          'Pitch 3',
          'Body 3',
          '2026-12-10T09:00:00.000Z',
          'Initial note 3',
          'thr_wb_other',
          1,
          '2026-12-20',
        ],
      ]);

      const origGetRange = enSheet.getRange;
      enSheet.getRange = (r, c, nr = 1, nc = 1) => {
        const range = origGetRange(r, c, nr, nc);
        if (r === 2 && c >= 10) {
          return Object.assign({}, range, {
            setValue: () => {
              throw new Error('Sheets API writeback timeout on row 2');
            },
            setValues: (matrix) => {
              if (c === 12 && nc === 1 && matrix[0] && matrix[0][0] === 'FOLLOWUP_SENDING') {
                return range.setValues(matrix);
              }
              throw new Error('Sheets API writeback timeout on row 2');
            },
          });
        }
        return range;
      };

      const { sandbox, sentEmails, sleepCalls, logMessages } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '5' },
        threadsById: {
          thr_wb_dup_1: thrDup1,
          thr_wb_dup_2: thrDup2,
          thr_wb_other: thrOther,
        },
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps({ startTimeMs: nowMs, maxSends: 5 });
      assert.strictEqual(
        sentEmails.filter((e) => e.recipient === 'dup@partner.example').length,
        1,
        'Duplicate recipient must not be emailed a second time after row 2 writeback throws'
      );
      assert.strictEqual(sentEmails.length, 2, 'Row 2 and non-duplicate row 4 should send');
      assert.strictEqual(
        res.sent,
        2,
        'Delivered follow-ups must be counted even on writeback error'
      );
      assert.strictEqual(res.sentEn, 2);
      assert.strictEqual(res.sentEs, 0);
      assert.strictEqual(res.skipped, 1, 'Duplicate row 3 must be skipped via suppression sets');
      assert.strictEqual(res.errors, 1, 'Writeback failure must still increment errorCount');
      const pacingSleeps = sleepCalls.filter((ms) => ms >= 1500);
      const retrySleeps = sleepCalls.filter((ms) => ms === 500);
      assert.strictEqual(
        pacingSleeps.length,
        2,
        'paceOutreachSend_ must run after both delivered emails, including the writeback-failed row'
      );
      assert.strictEqual(
        retrySleeps.length,
        1,
        'commitPostSendWriteback_ must perform 1 bounded retry sleep after row 2 writeback failure'
      );
      assert.ok(
        logMessages.some((m) => m.includes('Post-send sheet writeback failed for follow-up')),
        'Post-send writeback error must be explicitly logged'
      );
      // Row 2 retains write-ahead FOLLOWUP_SENDING claim (no error backoff written after delivery)
      assert.strictEqual(enSheet._rows[1][11], 'FOLLOWUP_SENDING');
      assert.strictEqual(enSheet._rows[1][12], '2026-12-20');
      // Row 4 updated normally
      assert.strictEqual(enSheet._rows[3][11], 2);
      assert.strictEqual(enSheet._rows[3][12], '');
    }

    // 11b: maxSends = 1 with post-send writeback error stops at daily_cap and feeds runDailyOutreachPipeline with remainingDailyCap = 0
    {
      const thrCap1 = createMockThread('thr_wb_cap_1', [
        createMockMessage('ops@playmaker.best', 'Initial cap 1'),
      ]);
      const thrCap2 = createMockThread('thr_wb_cap_2', [
        createMockMessage('ops@playmaker.best', 'Initial cap 2'),
      ]);

      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Cap Row 2',
          'Editorial',
          'cap1@partner.example',
          'Web',
          'https://cap1.example',
          'Cap Pitch 1',
          'Body 1',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_wb_cap_1',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'Cap Row 3',
          'Editorial',
          'cap2@partner.example',
          'Web',
          'https://cap2.example',
          'Cap Pitch 2',
          'Body 2',
          '2026-12-10T09:00:00.000Z',
          '',
          'thr_wb_cap_2',
          1,
          '2026-12-20',
        ],
        [
          'READY',
          'Fresh Initial Lead',
          'Editorial',
          'fresh@initial.example',
          'Web',
          'https://initial.example',
          'Initial Subject',
          'Initial Body',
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
        if (r === 2 && c >= 10) {
          return Object.assign({}, range, {
            setValue: () => {
              throw new Error('Sheets API transient failure');
            },
            setValues: (matrix) => {
              if (c === 12 && nc === 1 && matrix[0] && matrix[0][0] === 'FOLLOWUP_SENDING') {
                return range.setValues(matrix);
              }
              throw new Error('Sheets API transient failure');
            },
          });
        }
        return range;
      };

      const { sandbox, sentEmails, draftSends, sleepCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_DAILY_SEND_CAP: '1',
        },
        threadsById: {
          thr_wb_cap_1: thrCap1,
          thr_wb_cap_2: thrCap2,
        },
        dateNow: () => nowMs,
      });

      const pipeRes = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(
        sentEmails.length,
        1,
        'sendDueFollowUps must enforce maxSends = 1 even when row 2 writeback throws'
      );
      assert.strictEqual(pipeRes.followups.sent, 1);
      assert.strictEqual(pipeRes.followups.sentEn, 1);
      assert.strictEqual(pipeRes.followups.errors, 1);
      assert.strictEqual(pipeRes.followups.stoppedReason, 'daily_cap');
      const pacingSleeps = sleepCalls.filter((ms) => ms >= 1500);
      assert.strictEqual(
        pacingSleeps.length,
        0,
        'Stopping at daily_cap after row 2 must break before paceOutreachSend_'
      );
      assert.strictEqual(
        draftSends.length,
        0,
        'runDailyOutreachPipeline must not send initial outreach when follow-up hit dailyCap'
      );
      assert.strictEqual(pipeRes.sent, 0);
      assert.strictEqual(pipeRes.stoppedReason, 'daily_cap');
    }

    // 11c: Pre-send GmailApp.sendEmail failure does NOT increment sent counts, suppress recipient, or pace, and still writes error backoff
    {
      const thrFail1 = createMockThread('thr_presend_fail_1', [
        createMockMessage('ops@playmaker.best', 'Initial fail 1'),
      ]);
      const thrFail2 = createMockThread('thr_presend_fail_2', [
        createMockMessage('ops@playmaker.best', 'Initial fail 2'),
      ]);

      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'PreSend Fail Row 2',
          'Editorial',
          'flaky@partner.example',
          'Web',
          'https://flaky.example',
          'Flaky 1',
          'Body 1',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_presend_fail_1',
          1,
          '2026-12-20',
        ],
        [
          'SENT',
          'PreSend Fail Row 3',
          'Editorial',
          'flaky@partner.example',
          'Web',
          'https://flaky.example',
          'Flaky 2',
          'Body 2',
          '2026-12-10T09:00:00.000Z',
          'Initial note 2',
          'thr_presend_fail_2',
          1,
          '2026-12-20',
        ],
      ]);

      let sendAttempts = 0;
      const { sandbox, sentEmails, sleepCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true', OUTREACH_DAILY_SEND_CAP: '5' },
        threadsById: {
          thr_presend_fail_1: thrFail1,
          thr_presend_fail_2: thrFail2,
        },
        dateNow: () => nowMs,
        sendEmailError: () => {
          sendAttempts++;
          return new Error('Gmail temporary backend error');
        },
      });

      const res = sandbox.sendDueFollowUps({ startTimeMs: nowMs, maxSends: 5 });
      assert.strictEqual(sendAttempts, 2, 'Pre-send failure must not suppress the recipient');
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.sentEn, 0);
      assert.strictEqual(res.sentEs, 0);
      assert.strictEqual(res.errors, 2);
      assert.strictEqual(res.stoppedReason, 'completed');
      assert.strictEqual(
        sleepCalls.length,
        0,
        'Pre-send failure must not invoke paceOutreachSend_'
      );
      assert.strictEqual(
        enSheet._rows[1][12],
        '2026-12-25',
        'Pre-send failure must still write FOLLOWUP_ERROR_BACKOFF_DAYS backoff date'
      );
      assert.ok(
        String(enSheet._rows[1][9]).includes('Follow-up send error (backoff until 2026-12-25)'),
        'Pre-send failure must still record error backoff note'
      );
    }

    console.log(
      '  ✓ Post-send sheet writeback failures record counts/suppression, enforce daily_cap across runDailyOutreachPipeline, pace sends, and preserve pre-send error backoff'
    );
  }

  // 12. sendDueFollowUps post-send writeback failure records pending ledger, prevents cross-run duplicates, and reconciles on recovery
  {
    const nowMs = Date.parse('2026-12-20T10:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENT',
        'WriteFail FU FC',
        'Media',
        'fail-fu@example.com',
        'Web',
        'https://fail-fu.example',
        'Original Pitch',
        'Body',
        '2026-12-10T09:00:00.000Z',
        'Initial send note',
        'thr_fail_fu_1',
        1,
        '2026-12-17',
      ],
      [
        'SENT',
        'WriteFail FU Dup',
        'Media',
        'fail-fu@example.com',
        'Web',
        'https://fail-fu.example',
        'Original Pitch 2',
        'Body',
        '2026-12-10T09:00:00.000Z',
        'Initial send note',
        'thr_fail_fu_2',
        1,
        '2026-12-17',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    let failWriteback = true;
    const origGetRange = enSheet.getRange;
    enSheet.getRange = (r, c, nr = 1, nc = 1) => {
      const range = origGetRange(r, c, nr, nc);
      if (failWriteback && r === 2 && c >= 10) {
        return Object.assign({}, range, {
          setValues: (matrix) => {
            // Allow pre-send FOLLOWUP_SENDING write-ahead claim; fail post-send stage-2 writeback
            if (c === 12 && nc === 1 && matrix[0] && matrix[0][0] === 'FOLLOWUP_SENDING') {
              return range.setValues(matrix);
            }
            throw new Error('Simulated Sheets writeback failure after follow-up send');
          },
        });
      }
      return range;
    };

    const thread1 = createMockThread('thr_fail_fu_1', [
      createMockMessage('ops@playmaker.best', 'Initial'),
    ]);
    const thread2 = createMockThread('thr_fail_fu_2', [
      createMockMessage('ops@playmaker.best', 'Initial'),
    ]);

    const { sandbox, sentEmails } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById: { thr_fail_fu_1: thread1, thr_fail_fu_2: thread2 },
      dateNow: () => nowMs,
    });
    const getProp = (k) => sandbox.PropertiesService.getScriptProperties().getProperty(k);

    // Run 1: writeback fails (initial + 1 retry), yet totalSent=1, duplicate row 3 is skipped in-run, and ledger is written
    const run1 = sandbox.sendDueFollowUps();
    assert.strictEqual(
      run1.sent,
      1,
      'totalSent must be incremented immediately after GmailApp.sendEmail'
    );
    assert.strictEqual(run1.sentEn, 1);
    assert.strictEqual(run1.skipped, 1, 'Duplicate recipient row 3 must be suppressed in same run');
    assert.strictEqual(run1.errors, 1, 'Writeback failure must increment errorCount');
    assert.strictEqual(sentEmails.length, 1, 'Exactly one follow-up email must be sent');
    assert.strictEqual(
      enSheet._rows[1][11],
      'FOLLOWUP_SENDING',
      'Row 2 stage remains FOLLOWUP_SENDING while post-send writeback is failing'
    );
    assert.ok(
      getProp('OUTREACH_PENDING_SENT_LEDGER'),
      'Failed post-send follow-up writeback must record an entry in OUTREACH_PENDING_SENT_LEDGER'
    );
    const ledgerAfterRun1 = JSON.parse(getProp('OUTREACH_PENDING_SENT_LEDGER'));
    assert.strictEqual(ledgerAfterRun1.length, 1);
    assert.strictEqual(ledgerAfterRun1[0].k, 'f');
    assert.strictEqual(ledgerAfterRun1[0].e, 'fail-fu@example.com');

    // Run 2 (still failing): startup reconciliation fails gracefully, ledger still blocks duplicate follow-up
    const blockedSet = sandbox.buildFollowUpBlockedRecipientsSet();
    assert.ok(
      blockedSet.has('fail-fu@example.com'),
      'buildFollowUpBlockedRecipientsSet must include unreconciled ledger recipients'
    );
    const run2 = sandbox.sendDueFollowUps();
    assert.strictEqual(
      run2.sent,
      0,
      'Unreconciled ledger entry must prevent duplicate follow-up on next run'
    );
    assert.strictEqual(sentEmails.length, 1);

    // Run 3 (Sheets recovers): startup reconciliation updates row 2 to stage 2 + empty Next Action Date and clears ledger
    failWriteback = false;
    const run3 = sandbox.sendDueFollowUps();
    assert.strictEqual(run3.sent, 0, 'Reconciled row must not be emailed again');
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(
      enSheet._rows[1][11],
      2,
      'Startup reconciliation must restore Follow-Up Stage to MAX_FOLLOWUP_STAGE (2)'
    );
    assert.strictEqual(
      enSheet._rows[1][12],
      '',
      'Startup reconciliation must clear Next Action Date'
    );
    assert.ok(
      String(enSheet._rows[1][9]).includes('Sent 7-day in-thread follow-up (stage 2)'),
      'Startup reconciliation must merge the follow-up note'
    );
    assert.strictEqual(
      getProp('OUTREACH_PENDING_SENT_LEDGER'),
      null,
      'Reconciled entry must be removed from OUTREACH_PENDING_SENT_LEDGER'
    );

    console.log(
      '  ✓ sendDueFollowUps post-send writeback failure tracks in-run sends immediately, suppresses duplicates via ledger, and reconciles to stage 2 on recovery'
    );
  }

  // 18. sendDueFollowUps releases ScriptLock across Gmail thread reads, sends, and sleeps,
  //     and skips rows concurrently suppressed (UNSUBSCRIBED / BOUNCED) before sendEmail
  {
    const nowMs = Date.parse('2026-12-22T10:00:00.000Z');
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'SENT',
        'Due Good Co',
        'Media',
        'good@example.com',
        '',
        '',
        'Initial Good',
        'Body',
        '2026-12-10T10:00:00.000Z',
        'Initial note',
        'thr_fu_good',
        1,
        '2026-12-17',
      ],
      [
        'SENT',
        'Due Unsub Co',
        'Media',
        'unsub@example.com',
        '',
        '',
        'Initial Unsub',
        'Body',
        '2026-12-10T10:00:00.000Z',
        'Initial note',
        'thr_fu_unsub',
        1,
        '2026-12-17',
      ],
      [
        'SENT',
        'Due Bounce Co',
        'Media',
        'bounce@example.com',
        '',
        '',
        'Initial Bounce',
        'Body',
        '2026-12-10T10:00:00.000Z',
        'Initial note',
        'thr_fu_bounce',
        1,
        '2026-12-17',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

    const thrGood = createMockThread('thr_fu_good', [
      createMockMessage('alex@playmaker.best', 'Initial Good', { to: 'good@example.com' }),
    ]);
    const thrUnsub = createMockThread('thr_fu_unsub', [
      createMockMessage('alex@playmaker.best', 'Initial Unsub', { to: 'unsub@example.com' }),
    ]);
    const thrBounce = createMockThread('thr_fu_bounce', [
      createMockMessage('alex@playmaker.best', 'Initial Bounce', { to: 'bounce@example.com' }),
    ]);

    const { sandbox, sentEmails } = loadSandbox({
      sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById: {
        thr_fu_good: thrGood,
        thr_fu_unsub: thrUnsub,
        thr_fu_bounce: thrBounce,
      },
      dateNow: () => nowMs,
    });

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

    const origGetThreadById = sandbox.GmailApp.getThreadById;
    sandbox.GmailApp.getThreadById = (id) => {
      lockChecks.push({ op: 'getThreadById', id, lockHeld: isLockHeld });
      return origGetThreadById(id);
    };
    const origGetMessagesForThreads = sandbox.GmailApp.getMessagesForThreads;
    sandbox.GmailApp.getMessagesForThreads = (threads) => {
      lockChecks.push({ op: 'getMessagesForThreads', lockHeld: isLockHeld });
      // Simulate concurrent opt-out landing during thread batch fetch (while ScriptLock is free)
      enSheet._rows[2][0] = 'UNSUBSCRIBED';
      enSheet._rows[2][9] = 'UNSUBSCRIBED: Opted out concurrently';
      return origGetMessagesForThreads(threads);
    };
    const origSendEmail = sandbox.GmailApp.sendEmail;
    sandbox.GmailApp.sendEmail = (recipient, subject, body, opts) => {
      lockChecks.push({ op: 'sendEmail', recipient, lockHeld: isLockHeld });
      return origSendEmail(recipient, subject, body, opts);
    };
    const origSleep = sandbox.Utilities.sleep;
    sandbox.Utilities.sleep = (ms) => {
      lockChecks.push({ op: 'Utilities.sleep', ms, lockHeld: isLockHeld });
      // Simulate concurrent bounce landing during pacing sleep between follow-ups
      enSheet._rows[3][0] = 'BOUNCED';
      enSheet._rows[3][9] = 'BOUNCED: Hard bounce concurrently';
      return origSleep(ms);
    };

    const res = sandbox.sendDueFollowUps();
    assert.strictEqual(res.sent, 1, 'Only good@example.com should receive a follow-up');
    assert.strictEqual(res.skipped, 2, 'Both concurrently suppressed rows must be skipped');
    assert.deepStrictEqual(
      sentEmails.map((m) => m.recipient),
      ['good@example.com']
    );
    assert.strictEqual(enSheet._rows[1][11], 2);
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[2][11], 1);
    assert.strictEqual(enSheet._rows[3][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[3][11], 1);

    assert.ok(lockChecks.some((c) => c.op === 'getThreadById'));
    assert.ok(lockChecks.some((c) => c.op === 'getMessagesForThreads'));
    assert.ok(lockChecks.some((c) => c.op === 'sendEmail'));
    assert.ok(lockChecks.some((c) => c.op === 'Utilities.sleep'));
    for (const chk of lockChecks) {
      assert.strictEqual(
        chk.lockHeld,
        false,
        `ScriptLock must NOT be held during ${chk.op} in sendDueFollowUps`
      );
    }

    console.log(
      '  ✓ sendDueFollowUps releases ScriptLock across Gmail thread lookups, sends, and sleeps, and skips concurrently suppressed rows'
    );
  }

  // 14. Header-aware collectFallbackLeads, 85-row live Outreach - Spanish repair (dryRun + live + idempotency),
  //     blocked READY dispatch recovery, and company/domain send suppression
  {
    const LEGACY_8_ES_HEADER = [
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
      ...ATTRIBUTION_HEADERS,
    ];

    const makeLegacy8Row = ({
      status,
      company,
      category,
      email,
      subject,
      body,
      sentTimestamp = '',
      notes = '',
      colJ = '',
      threadId = '',
      followupStage = '',
      nextActionDate = '',
      attr = [0, 0, 0, 0, ''],
    }) => [
      status,
      company,
      category,
      email,
      subject,
      body,
      sentTimestamp,
      notes,
      '',
      colJ,
      threadId,
      followupStage,
      nextActionDate,
      ...attr,
    ];

    const makeCanonical18Row = ({
      status,
      company,
      category,
      email,
      fallbackChannel,
      fallbackUrl,
      subject,
      body,
      sentTimestamp = '',
      notes = '',
      threadId = '',
      followupStage = '',
      nextActionDate = '',
      attr = [0, 0, 0, 0, ''],
    }) => [
      status,
      company,
      category,
      email,
      fallbackChannel,
      fallbackUrl,
      subject,
      body,
      sentTimestamp,
      notes,
      threadId,
      followupStage,
      nextActionDate,
      ...attr,
    ];

    // Build an 85-row Outreach - Spanish snapshot matching live production corruption:
    // - Row 1: Legacy 8-column header + blank I..J + K..M follow-up + N..R attribution
    // - Rows 2..15 (14 rows): Legacy 8-column historical SENT rows (Oct 12), including the 4 duplicated partners
    // - Rows 16..76 (61 rows): Aligned canonical rows (including Dec 27 duplicates of the 4 partners)
    // - Rows 77, 78, 84, 85 (4 rows): Legacy 8-column blocked READY/ERROR leads (RedGol, Dale Albo, Futbol Total, El Orden Mundial)
    // - Rows 79..83 (5 rows): Legacy 8-column NEEDS_FALLBACK leads
    const snapshotRows = [LEGACY_8_ES_HEADER];

    const oct12Partners = [
      { company: 'FútbolFantasy', email: 'admin@futbolfantasy.com', threadId: 'thr_oct_ff' },
      { company: 'BeSoccer', email: 'info@besoccer.com', threadId: 'thr_oct_bs' },
      { company: 'Relevo', email: 'redaccion@relevo.com', threadId: 'thr_oct_rel' },
      { company: 'Revista Panenka', email: 'redaccion@panenka.org', threadId: 'thr_oct_pan' },
    ];

    // Rows 2..15 (14 legacy 8-col SENT rows)
    for (let idx = 0; idx < 14; idx++) {
      const partner =
        idx < oct12Partners.length
          ? oct12Partners[idx]
          : {
              company: `Medio Histórico ${idx + 1}`,
              email: `redaccion@historico${idx + 1}.es`,
              threadId: `thr_oct_${idx + 1}`,
            };
      snapshotRows.push(
        makeLegacy8Row({
          status: 'SENT',
          company: partner.company,
          category: 'Medio Deportivo',
          email: partner.email,
          subject: `Propuesta editorial para ${partner.company}`,
          body: `Hola equipo de ${partner.company},\n\nCreamos Playmaker (https://playmaker.best/es/).`,
          sentTimestamp: '2025-10-12T10:00:00.000Z',
          notes: 'Successfully dispatched via Gmail',
          threadId: partner.threadId,
          followupStage: 1,
          nextActionDate: '2025-10-19',
          attr: [idx + 1, idx, idx * 2, 1, '2025-10-15T00:00:00.000Z'],
        })
      );
    }

    // Rows 16..76 (61 canonical aligned rows; first 4 are the Dec 27 duplicates of the 4 partners)
    const dec27Duplicates = [
      {
        company: 'FútbolFantasy',
        email: 'futbolfantasy@gmail.com',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/futbolfantasy',
      },
      {
        company: 'BeSoccer / Resultados de Fútbol',
        email: 'sponsoring@besoccer.com',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/besoccer_ES',
      },
      {
        company: 'Relevo (Vocento)',
        email: 'redaccion_rel@relevo.com',
        fallbackChannel: 'Web Publicidad',
        fallbackUrl: 'https://www.relevo.com/publicidad/',
      },
      {
        company: 'Revista Panenka',
        email: 'publicidad@panenka.org',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/RevistaPanenka',
      },
    ];
    for (let idx = 0; idx < 61; idx++) {
      if (idx < dec27Duplicates.length) {
        const dup = dec27Duplicates[idx];
        snapshotRows.push(
          makeCanonical18Row({
            status: 'SENT',
            company: dup.company,
            category: 'Medio Deportivo',
            email: dup.email,
            fallbackChannel: dup.fallbackChannel,
            fallbackUrl: dup.fallbackUrl,
            subject: `Reto diario para ${dup.company}`,
            body: `Hola equipo de ${dup.company},\n\nNuevo reto en https://playmaker.best/es/.`,
            sentTimestamp: '2025-12-27T10:00:00.000Z',
            notes: 'Successfully dispatched via daily auto-send',
            threadId: `thr_dec_${idx + 1}`,
            followupStage: 1,
            nextActionDate: '2026-01-03',
            attr: [5, 3, 2, 0, '2025-12-28T00:00:00.000Z'],
          })
        );
      } else {
        snapshotRows.push(
          makeCanonical18Row({
            status: 'SENT',
            company: `Partner Canónico ${idx + 1}`,
            category: 'Blog Fútbol',
            email: `editor@canonico${idx + 1}.es`,
            fallbackChannel: 'X DM',
            fallbackUrl: `https://x.com/canonico${idx + 1}`,
            subject: `Reto diario para Partner Canónico ${idx + 1}`,
            body: `Hola equipo de Partner Canónico ${idx + 1},\n\nVisita https://playmaker.best/es/.`,
            sentTimestamp: '2025-11-15T10:00:00.000Z',
            notes: 'Successfully dispatched via Gmail',
            threadId: `thr_can_${idx + 1}`,
            followupStage: 2,
            nextActionDate: '',
            attr: [2, 1, 1, 0, '2025-11-16T00:00:00.000Z'],
          })
        );
      }
    }

    // Rows 77 & 78: Blocked READY/ERROR leads (RedGol, Dale Albo)
    snapshotRows.push(
      makeLegacy8Row({
        status: 'ERROR',
        company: 'RedGol',
        category: 'Medio Deportivo',
        email: 'contacto@redgol.cl',
        subject: 'Reto diario de fútbol para RedGol',
        body: 'Hola equipo de RedGol,\n\nPlaymaker ofrece retos diarios en https://playmaker.best/es/.',
        notes: 'Auto-discovered & MX-verified (discovery, score=4) from redgol.cl',
        colJ: 'Blocked send: blank email subject',
      })
    );
    snapshotRows.push(
      makeLegacy8Row({
        status: 'READY',
        company: 'Dale Albo',
        category: 'Medio Deportivo',
        email: 'redaccion@dalealbo.cl',
        subject: 'Reto diario de fútbol para Dale Albo',
        body: 'Hola equipo de Dale Albo,\n\nPlaymaker ofrece retos diarios en https://playmaker.best/es/.',
        notes: 'Auto-discovered & MX-verified (discovery, score=3) from dalealbo.cl',
      })
    );

    // Rows 79..83: 5 legacy 8-col NEEDS_FALLBACK leads
    const fallbackDomains = [
      { company: 'Sphera Sports', domain: 'spherasports.com' },
      { company: 'Migrantes del Balón', domain: 'migrantesdelbalon.com' },
      { company: 'Fútbol Táctico', domain: 'futboltactico.com' },
      { company: 'Planeta Fútbol', domain: 'planetafutbol.es' },
      { company: 'El Enganche', domain: 'elenganche.es' },
    ];
    for (const fb of fallbackDomains) {
      snapshotRows.push(
        makeLegacy8Row({
          status: 'NEEDS_FALLBACK',
          company: fb.company,
          category: 'Blog Fútbol',
          email: '',
          subject: `Propuesta de reto diario para ${fb.company}`,
          body: `Hola equipo de ${fb.company},\n\nDescubre Playmaker en https://playmaker.best/es/?utm_source=${fb.domain}.`,
          notes: `Auto-discovered (discovery) from ${fb.domain} — No verified public email`,
        })
      );
    }

    // Rows 84 & 85: Blocked READY/ERROR leads (Futbol Total, El Orden Mundial)
    snapshotRows.push(
      makeLegacy8Row({
        status: 'ERROR',
        company: 'Futbol Total',
        category: 'Medio Deportivo',
        email: 'contacto@futboltotal.com.mx',
        subject: 'Reto diario de fútbol para Futbol Total',
        body: 'Hola equipo de Futbol Total,\n\nPlaymaker ofrece retos diarios en https://playmaker.best/es/.',
        notes: 'Auto-discovered & MX-verified (discovery, score=4) from futboltotal.com.mx',
        colJ: 'Blocked send: blank email subject',
      })
    );
    snapshotRows.push(
      makeLegacy8Row({
        status: 'READY',
        company: 'El Orden Mundial',
        category: 'Cultura & Análisis',
        email: 'redaccion@elordenmundial.com',
        subject: 'Reto diario de fútbol para El Orden Mundial',
        body: 'Hola equipo de El Orden Mundial,\n\nPlaymaker ofrece retos diarios en https://playmaker.best/es/.',
        notes: 'Auto-discovered & MX-verified (discovery, score=3) from elordenmundial.com',
      })
    );

    assert.strictEqual(
      snapshotRows.length,
      85,
      'Snapshot must contain header + 84 data rows (85 total)'
    );

    const esSheet = createMockSheet('Outreach - Spanish', snapshotRows, {
      supportInsertColumns: true,
    });
    const enSheet = createMockSheet('Outreach - English', [FULL_HEADERS]);
    const { sandbox, draftSends } = loadSandbox({
      sheets: {
        'Outreach - Spanish': esSheet,
        'Outreach - English': enSheet,
      },
      activeSheetName: 'Outreach - Spanish',
      remainingQuota: 100,
    });

    // 14a: Header-aware collectFallbackLeads on unmigrated legacy 8-col tab NEVER reads subjects/bodies as fallback metadata
    const preRepairFallback = sandbox.collectFallbackLeads();
    assert.strictEqual(preRepairFallback.needsFallbackCount, 5);
    for (const item of preRepairFallback.items) {
      assert.strictEqual(
        item.fallbackChannel,
        '',
        'Unmigrated legacy tab must not read Subject col E as fallbackChannel'
      );
      assert.strictEqual(
        item.fallbackUrl,
        '',
        'Unmigrated legacy tab must not read Email Body col F as fallbackUrl'
      );
    }

    // 14b: Dry-run reports exact legacy rows (2..15 and 77..85), untouched (16..76), 4 duplicate pairs, and ZERO writes
    const expectedShifted = [
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 77, 78, 79, 80, 81, 82, 83, 84, 85,
    ];
    const dryRes = sandbox.repairLegacySpanishOutreachSchema({
      dryRun: true,
      suppressAlert: true,
    });
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.headerMigrated, true);
    assert.deepStrictEqual(Array.from(dryRes.shiftedRows), expectedShifted);
    assert.strictEqual(dryRes.untouchedRows.length, 61);
    assert.strictEqual(dryRes.untouchedRows[0], 16);
    assert.strictEqual(dryRes.untouchedRows[dryRes.untouchedRows.length - 1], 76);
    assert.strictEqual(dryRes.reconciledDuplicates.length, 4);
    assert.strictEqual(esSheet._writeLog.length, 0, 'dryRun must perform zero sheet writes');

    // 14c: Live repair aligns rows, preserves cols K..M and N..R, reconciles 4 duplicate pairs without deleting rows
    const liveRes = sandbox.repairLegacySpanishOutreachSchema({
      dryRun: false,
      suppressAlert: true,
    });
    assert.strictEqual(liveRes.dryRun, false);
    assert.strictEqual(liveRes.headerMigrated, true);
    assert.deepStrictEqual(Array.from(liveRes.shiftedRows), expectedShifted);
    assert.strictEqual(liveRes.untouchedRows.length, 61);
    assert.strictEqual(liveRes.reconciledDuplicates.length, 4);
    assert.strictEqual(esSheet._rows.length, 85, 'Zero rows may be deleted during deduplication');
    assert.deepStrictEqual(esSheet._rows[0].slice(0, 13), FULL_HEADERS);
    assert.deepStrictEqual(esSheet._rows[0].slice(13, 18), ATTRIBUTION_HEADERS);

    // Verify historical Oct 12 row 2 preserved Thread ID/Stage/Next Action Date + Attribution N..R
    assert.strictEqual(esSheet._rows[1][0], 'SENT');
    assert.strictEqual(esSheet._rows[1][6], 'Propuesta editorial para FútbolFantasy');
    assert.ok(esSheet._rows[1][7].startsWith('Hola equipo de FútbolFantasy'));
    assert.strictEqual(esSheet._rows[1][8], '2025-10-12T10:00:00.000Z');
    assert.deepStrictEqual(esSheet._rows[1].slice(10, 13), ['thr_oct_ff', 1, '2025-10-19']);
    assert.deepStrictEqual(esSheet._rows[1].slice(13, 18), [
      1,
      0,
      0,
      1,
      '2025-10-15T00:00:00.000Z',
    ]);

    // Verify all 4 Dec 27 duplicate rows (rows 16..19 -> indices 15..18) are marked SKIP with audit notes & cleared Next Action Date
    for (let idx = 15; idx <= 18; idx++) {
      assert.strictEqual(
        esSheet._rows[idx][0],
        'SKIP',
        `Duplicate row ${idx + 1} must be marked SKIP`
      );
      assert.ok(
        String(esSheet._rows[idx][9]).includes('Duplicate partner reconciled'),
        `Duplicate row ${idx + 1} must carry audit note`
      );
      assert.strictEqual(
        esSheet._rows[idx][12],
        '',
        `Duplicate row ${idx + 1} must clear Next Action Date to prevent follow-ups`
      );
      assert.strictEqual(
        esSheet._rows[idx][8],
        '2025-12-27T10:00:00.000Z',
        `Duplicate row ${idx + 1} must preserve historical Sent Timestamp`
      );
      assert.deepStrictEqual(
        esSheet._rows[idx].slice(13, 18),
        [5, 3, 2, 0, '2025-12-28T00:00:00.000Z'],
        `Duplicate row ${idx + 1} must preserve attribution cols N..R`
      );
    }

    // 14d: Immediate second run reports zero changes and performs zero sheet writes (idempotency)
    const writesAfterFirstRun = esSheet._writeLog.length;
    const secondRes = sandbox.repairLegacySpanishOutreachSchema({
      dryRun: false,
      suppressAlert: true,
    });
    assert.strictEqual(secondRes.headerMigrated, false);
    assert.strictEqual(secondRes.shiftedRows.length, 0);
    assert.strictEqual(secondRes.reconciledDuplicates.length, 0);
    assert.strictEqual(secondRes.totalMutations, 0);
    assert.strictEqual(
      esSheet._writeLog.length,
      writesAfterFirstRun,
      'Second run must perform zero sheet writes'
    );

    // 14e: collectFallbackLeads on repaired snapshot reads valid fallback metadata for rows 79..83
    const postRepairFallback = sandbox.collectFallbackLeads();
    assert.strictEqual(postRepairFallback.needsFallbackCount, 5);
    assert.deepStrictEqual(
      Array.from(postRepairFallback.items, (it) => it.rowIndex),
      [79, 80, 81, 82, 83]
    );
    for (let i = 0; i < fallbackDomains.length; i++) {
      assert.strictEqual(postRepairFallback.items[i].fallbackChannel, 'Web Form / Direct');
      assert.strictEqual(
        postRepairFallback.items[i].fallbackUrl,
        `https://${fallbackDomains[i].domain}`
      );
      assert.ok(
        !postRepairFallback.items[i].fallbackChannel.includes('Propuesta'),
        'Fallback channel must never contain email subject'
      );
    }

    // 14f: batchSendActiveTabOutreach dispatches rows 77, 78, 84, 85 cleanly with 0 blank-subject errors
    const sendRes = sandbox.batchSendActiveTabOutreach('Outreach - Spanish');
    assert.strictEqual(sendRes.sent, 4, 'All 4 unblocked READY leads must dispatch cleanly');
    assert.strictEqual(sendRes.errors, 0, 'Zero blank-subject errors allowed after repair');
    assert.deepStrictEqual(
      draftSends.map((d) => d.recipient),
      [
        'contacto@redgol.cl',
        'redaccion@dalealbo.cl',
        'contacto@futboltotal.com.mx',
        'redaccion@elordenmundial.com',
      ]
    );

    // 14g: dispatchInitialOutreachRow_ suppresses new email for already-contacted partner (company & domain)
    //      while allowing unrelated gmail.com lead to send
    esSheet.appendRow(
      makeCanonical18Row({
        status: 'READY',
        company: 'FútbolFantasy',
        category: 'Fantasy',
        email: 'nuevo.futbolfantasy@gmail.com',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/futbolfantasy',
        subject: 'Dup FF',
        body: 'Hola FútbolFantasy',
      })
    );
    esSheet.appendRow(
      makeCanonical18Row({
        status: 'READY',
        company: 'BeSoccer New Desk',
        category: 'Scores',
        email: 'press@besoccer.com',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/besoccer_ES',
        subject: 'Dup BeSoccer',
        body: 'Hola BeSoccer',
      })
    );
    esSheet.appendRow(
      makeCanonical18Row({
        status: 'READY',
        company: 'Podcast Independiente Sur',
        category: 'Podcast',
        email: 'podcastsur@gmail.com',
        fallbackChannel: 'X DM',
        fallbackUrl: 'https://x.com/podcastsur',
        subject: 'Reto diario para Podcast Independiente Sur',
        body: 'Hola equipo de Podcast Independiente Sur,\n\nhttps://playmaker.best/es/',
      })
    );

    const suppressedRes = sandbox.batchSendActiveTabOutreach('Outreach - Spanish');
    assert.strictEqual(
      suppressedRes.skipped,
      2,
      'Company-matched & domain-matched duplicates must be skipped'
    );
    assert.strictEqual(suppressedRes.sent, 1, 'Unrelated gmail.com lead must still send');
    assert.strictEqual(esSheet._rows[85][0], 'SKIP');
    assert.ok(String(esSheet._rows[85][9]).includes('duplicate partner (company)'));
    assert.strictEqual(esSheet._rows[86][0], 'SKIP');
    assert.ok(String(esSheet._rows[86][9]).includes('duplicate partner (domain)'));
    assert.strictEqual(esSheet._rows[87][0], 'SENT');

    console.log(
      '  ✓ 85-row Outreach - Spanish repair (dryRun + live + idempotency), header-aware collectFallbackLeads, 4-lead send recovery, and company/domain suppression verified'
    );
  }

  // 15. Header-based collectFallbackLeads (Spanish, shifted, partial, headerless) & auto-refresh Fallback Queue
  //     across sendWeeklyFallbackDigest, runDailyOutreachPipeline, and ingestVerifiedProspects/refreshFallbackQueueTab_
  {
    const EXPECTED_QUEUE_HEADERS = [
      'Tab',
      'Row',
      'Status',
      'Company / Entity',
      'Category',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Channel Type',
      'Playmaker UTM URL',
      'Ready-to-Paste Copy',
    ];

    // 15a: Spanish-layout (Subject/Email Body in cols E/F without Fallback Channel/URL) & shifted/partial headers
    {
      const spanishLayoutHeaders = [
        'Status',
        'Company / Entity',
        'Category',
        'Recipient Email',
        'Subject',
        'Email Body',
        'Sent Timestamp',
        'Notes / Log',
      ];
      const shiftedEnHeaders = [
        'Notes / Log',
        'Fallback URL / Handle',
        'Company / Entity',
        'Status',
        'Fallback Channel',
        'Email Body',
      ];
      const esSheet = createMockSheet('Outreach - Spanish', [
        spanishLayoutHeaders,
        [
          'NEEDS_FALLBACK',
          'Fútbol Al Día',
          'Medio Deportivo',
          '',
          'Propuesta Playmaker para Fútbol Al Día',
          'Hola equipo, prueba: https://playmaker.best/es/?utm_source=futbol_al_dia&utm_medium=email&utm_campaign=partner_outreach_es',
          '2026-12-20T10:00:00.000Z',
          'Sin correo público verificado',
        ],
      ]);
      const enSheet = createMockSheet('Outreach - English', [
        shiftedEnHeaders,
        [
          'Hard bounce 550',
          'https://x.com/pitchsidepod',
          'Pitchside Pod',
          'BOUNCED',
          'X DM',
          'Try Playmaker: https://playmaker.best/?utm_source=pitchside_pod&utm_medium=email&utm_campaign=partner_outreach_en',
        ],
      ]);
      const { sandbox } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      });

      const collected = sandbox.collectFallbackLeads();
      assert.strictEqual(collected.total, 2);
      assert.strictEqual(collected.bouncedCount, 1);
      assert.strictEqual(collected.needsFallbackCount, 1);

      const esItem = collected.items.find((i) => i.company === 'Fútbol Al Día');
      assert.ok(esItem, 'Spanish-layout NEEDS_FALLBACK lead must be collected');
      assert.strictEqual(
        esItem.fallbackChannel,
        '',
        'Must not read col E Subject as fallbackChannel'
      );
      assert.strictEqual(esItem.fallbackUrl, '', 'Must not read col F Email Body as fallbackUrl');
      assert.strictEqual(esItem.sentTimestamp, '2026-12-20T10:00:00.000Z');
      assert.strictEqual(esItem.notes, 'Sin correo público verificado');
      assert.ok(
        esItem.playmakerUrl.includes('utm_source=futbol_al_dia') &&
          esItem.playmakerUrl.includes('utm_medium=referral'),
        'Spanish Email Body in col F must still supply UTM URL rewritten to referral'
      );

      const enItem = collected.items.find((i) => i.company === 'Pitchside Pod');
      assert.ok(enItem, 'Shifted-header EN BOUNCED lead must be collected');
      assert.strictEqual(enItem.category, '', 'Missing Category header must return empty string');
      assert.strictEqual(
        enItem.sentTimestamp,
        '',
        'Missing Sent Timestamp header must return empty string'
      );
      assert.strictEqual(enItem.fallbackChannel, 'X DM');
      assert.strictEqual(enItem.fallbackUrl, 'https://x.com/pitchsidepod');
      assert.strictEqual(enItem.notes, 'Hard bounce 550');
      assert.strictEqual(enItem.channelType, 'social_dm');
      assert.ok(
        enItem.playmakerUrl.includes('utm_source=pitchside_pod') &&
          enItem.playmakerUrl.includes('utm_medium=organic_social')
      );
    }

    // 15b: Headerless row 1 falls back to canonical HEADERS positions; recognized headers without Status safely skips tab
    {
      const headerlessEn = createMockSheet('Outreach - English', [
        ['', '', '', '', '', '', '', '', '', ''],
        [
          'BOUNCED',
          'Canonical Fallback FC',
          'Blog',
          'bad@canonical.example',
          'Web Contact',
          'https://canonical.example/contact',
          'Subject',
          'Play: https://playmaker.best/?utm_source=canonical_fc&utm_medium=email',
          '2026-12-21T09:00:00.000Z',
          '550 user unknown',
        ],
      ]);
      const noStatusEs = createMockSheet('Outreach - Spanish', [
        ['Company / Entity', 'Category'],
        ['No Status Co', 'Podcast'],
      ]);
      const { sandbox } = loadSandbox({
        sheets: { 'Outreach - English': headerlessEn, 'Outreach - Spanish': noStatusEs },
      });

      const collected = sandbox.collectFallbackLeads();
      assert.strictEqual(collected.total, 1);
      assert.strictEqual(collected.items[0].company, 'Canonical Fallback FC');
      assert.strictEqual(collected.items[0].fallbackChannel, 'Web Contact');
      assert.strictEqual(collected.items[0].fallbackUrl, 'https://canonical.example/contact');
      assert.strictEqual(collected.items[0].sentTimestamp, '2026-12-21T09:00:00.000Z');
      assert.strictEqual(collected.items[0].notes, '550 user unknown');
    }

    // 15c: sendWeeklyFallbackDigest auto-refreshes Fallback Queue, clears stale rows when total === 0,
    //      and logs warning without aborting digest send on lock contention
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'NEEDS_FALLBACK',
          'Corner Flag Media',
          'Editorial',
          '',
          'Web Form',
          'https://cornerflag.example/contact',
          'Pitch',
          'Try https://playmaker.best/?utm_source=corner_flag&utm_medium=email',
          '',
          'No public email',
          '',
          '',
          '',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const { sandbox, sheets, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      });

      const digestRes = sandbox.sendWeeklyFallbackDigest();
      assert.strictEqual(digestRes.sent, true);
      assert.strictEqual(digestRes.total, 1);
      assert.strictEqual(sentEmails.length, 1);
      assert.ok(
        sheets['Fallback Queue'],
        'sendWeeklyFallbackDigest must create/refresh Fallback Queue'
      );
      assert.deepStrictEqual(sheets['Fallback Queue']._rows[0], EXPECTED_QUEUE_HEADERS);
      assert.strictEqual(sheets['Fallback Queue']._rows.length, 2);
      assert.strictEqual(sheets['Fallback Queue']._rows[1][3], 'Corner Flag Media');

      // Mark lead FALLBACK_SENT -> next sendWeeklyFallbackDigest must clear stale Fallback Queue rows
      enSheet._rows[1][0] = 'FALLBACK_SENT';
      const zeroRes = sandbox.sendWeeklyFallbackDigest();
      assert.strictEqual(zeroRes.sent, false);
      assert.strictEqual(zeroRes.reason, 'no_fallback_leads');
      assert.strictEqual(zeroRes.total, 0);
      assert.deepStrictEqual(sheets['Fallback Queue']._rows[0], EXPECTED_QUEUE_HEADERS);
      assert.strictEqual(
        sheets['Fallback Queue']._rows.length,
        1,
        'Zero-lead weekly digest must clear stale Fallback Queue data rows'
      );

      // Lock contention during sendWeeklyFallbackDigest logs a warning and still sends the email
      enSheet._rows[1][0] = 'BOUNCED';
      const lockedDigestEnv = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        lockAvailable: false,
      });
      const lockedDigestRes = lockedDigestEnv.sandbox.sendWeeklyFallbackDigest();
      assert.strictEqual(
        lockedDigestRes.sent,
        true,
        'Lock contention on queue refresh must not abort weekly fallback digest email'
      );
      assert.strictEqual(lockedDigestEnv.sentEmails.length, 1);
      assert.ok(
        lockedDigestEnv.logMessages.some((m) =>
          m.includes('Weekly fallback digest warning: could not refresh "Fallback Queue"')
        ),
        'Lock contention must log a warning'
      );
    }

    // 15d: runDailyOutreachPipeline auto-refreshes Fallback Queue on !autoSendEnabled,
    //      circuitBreaker.tripped, and normal completion (including stale-row cleanup & lock warning)
    {
      // !autoSendEnabled path with NEEDS_FALLBACK row
      const enDisabled = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'NEEDS_FALLBACK',
          'Touchline Daily',
          'Newsletter',
          '',
          'Twitter DM',
          'https://x.com/touchlinedaily',
          'Pitch',
          'Body',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const esDisabled = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const disabledEnv = loadSandbox({
        sheets: { 'Outreach - English': enDisabled, 'Outreach - Spanish': esDisabled },
        scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'false' },
      });
      const disabledRes = disabledEnv.sandbox.runDailyOutreachPipeline();
      assert.strictEqual(disabledRes.autoSendEnabled, false);
      assert.strictEqual(disabledRes.stoppedReason, 'auto_send_disabled');
      assert.ok(
        disabledEnv.sheets['Fallback Queue'],
        'runDailyOutreachPipeline (!autoSendEnabled) must populate Fallback Queue'
      );
      assert.strictEqual(disabledEnv.sheets['Fallback Queue']._rows.length, 2);
      assert.strictEqual(disabledEnv.sheets['Fallback Queue']._rows[1][3], 'Touchline Daily');

      // circuitBreaker.tripped path (high bounce rate: 2 BOUNCED / 3 dispatched >= 15%)
      const recentIso = new Date().toISOString();
      const enBreaker = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'BOUNCED',
          'Bounce One',
          'Blog',
          'b1@example.com',
          'Web',
          'https://b1.example',
          'S',
          'B',
          recentIso,
          '',
          '',
          '',
          '',
        ],
        [
          'BOUNCED',
          'Bounce Two',
          'Blog',
          'b2@example.com',
          'Web',
          'https://b2.example',
          'S',
          'B',
          recentIso,
          '',
          '',
          '',
          '',
        ],
        [
          'SENT',
          'Sent OK',
          'Blog',
          'ok@example.com',
          'Web',
          'https://ok.example',
          'S',
          'B',
          recentIso,
          '',
          '',
          '',
          '',
        ],
      ]);
      const esBreaker = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const breakerEnv = loadSandbox({
        sheets: { 'Outreach - English': enBreaker, 'Outreach - Spanish': esBreaker },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_BOUNCE_MIN_SAMPLE: '3',
          OUTREACH_BOUNCE_RATE_MAX_PCT: '15',
          OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
        },
      });
      const breakerRes = breakerEnv.sandbox.runDailyOutreachPipeline();
      assert.strictEqual(breakerRes.stoppedReason, 'bounce_circuit_breaker');
      assert.ok(
        breakerEnv.sheets['Fallback Queue'],
        'runDailyOutreachPipeline (circuitBreaker.tripped) must populate Fallback Queue'
      );
      assert.strictEqual(breakerEnv.sheets['Fallback Queue']._rows.length, 3);

      // Normal completion path clears stale Fallback Queue rows when 0 fallback leads remain
      const enClean = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'FALLBACK_SENT',
          'Resolved Co',
          'Blog',
          '',
          'Web',
          'https://resolved.example',
          'S',
          'B',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const esClean = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const staleQueue = createMockSheet('Fallback Queue', [
        EXPECTED_QUEUE_HEADERS,
        [
          'Outreach - English',
          2,
          'NEEDS_FALLBACK',
          'Resolved Co',
          'Blog',
          'Web',
          'https://resolved.example',
          'web_form',
          'https://playmaker.best/',
          'copy',
        ],
      ]);
      const cleanEnv = loadSandbox({
        sheets: {
          'Outreach - English': enClean,
          'Outreach - Spanish': esClean,
          'Fallback Queue': staleQueue,
        },
        scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'true' },
      });
      const cleanRes = cleanEnv.sandbox.runDailyOutreachPipeline();
      assert.strictEqual(cleanRes.autoSendEnabled, true);
      assert.strictEqual(
        staleQueue._rows.length,
        1,
        'runDailyOutreachPipeline must clear stale Fallback Queue rows when 0 fallback leads remain'
      );

      // Lock contention on runDailyOutreachPipeline logs warning without throwing
      const lockedPipeEnv = loadSandbox({
        sheets: { 'Outreach - English': enDisabled, 'Outreach - Spanish': esDisabled },
        scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'false' },
        lockAvailable: false,
      });
      const lockedPipeRes = lockedPipeEnv.sandbox.runDailyOutreachPipeline();
      assert.strictEqual(lockedPipeRes.stoppedReason, 'auto_send_disabled');
      assert.ok(
        lockedPipeEnv.logMessages.some((m) =>
          m.includes('Daily outreach pipeline warning: could not refresh "Fallback Queue"')
        ),
        'Lock contention in runDailyOutreachPipeline must log a warning'
      );
    }

    // 15e: refreshFallbackQueueTab_(ss, { skipLock: true }) does not acquire ScriptLock;
    //      ingestVerifiedProspects() keeps single ScriptLock acquisition and intact return shape
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'NEEDS_FALLBACK',
          'Already Queued FC',
          'Podcast',
          '',
          'X DM',
          'https://x.com/alreadyqueued',
          'Pitch',
          'Body',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const { sandbox, sheets, lockEvents, flushCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
      });

      const refreshed = sandbox.refreshFallbackQueueTab_(null, { skipLock: true });
      assert.strictEqual(refreshed.total, 1);
      assert.strictEqual(
        lockEvents.length,
        0,
        'refreshFallbackQueueTab_ with skipLock: true must never acquire ScriptLock'
      );
      assert.ok(flushCalls.length >= 1, 'refreshFallbackQueueTab_ must flush spreadsheet writes');
      assert.strictEqual(sheets['Fallback Queue']._rows.length, 2);
      assert.strictEqual(sheets['Fallback Queue']._rows[1][3], 'Already Queued FC');

      const ingestRes = sandbox.ingestVerifiedProspects(
        [
          {
            domain: 'newpitch.example',
            company: 'New Pitch FC',
            email: 'tips@newpitch.example',
            mxVerified: true,
            relevanceScore: 5,
            isSpanish: false,
          },
        ],
        false
      );
      assert.strictEqual(ingestRes.insertedReady, 1);
      assert.strictEqual(ingestRes.insertedNeedsFallback, 0);
      assert.strictEqual(
        lockEvents.filter((e) => e.action === 'tryLock').length,
        1,
        'ingestVerifiedProspects must acquire ScriptLock exactly once'
      );
      assert.strictEqual(
        lockEvents.filter((e) => e.action === 'releaseLock').length,
        1,
        'ingestVerifiedProspects must release ScriptLock exactly once'
      );
    }

    console.log(
      '  ✓ Header-based collectFallbackLeads (Spanish, shifted, partial, headerless), auto-refresh Fallback Queue in weekly/daily/ingest flows, stale-row cleanup, and lock resilience verified'
    );
  }

  // 20. Write-ahead FOLLOWUP_SENDING claim crash recovery, self-message count guard,
  //     and pre-send error stage restoration
  {
    const nowMs = Date.parse('2026-12-22T10:00:00.000Z');

    // 20a. Simulated crash after GmailApp.sendEmail (empty ledger): claim was flushed before send,
    //      and next run sends 0 duplicate emails and promotes row to stage 2 + empty Next Action Date.
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Crash FU Co',
          'Media',
          'crash-fu@example.com',
          'Web',
          'https://crash-fu.example',
          'Original Pitch',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial send note',
          'thr_crash_fu_1',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

      const threadMessages = [createMockMessage('ops@playmaker.best', 'Initial')];
      const thread1 = {
        getId: () => 'thr_crash_fu_1',
        getFirstMessageSubject: () => 'Original Pitch',
        getMessages: () => threadMessages,
      };

      let flushCountBeforeSend = 0;
      let stageAtSendTime = null;

      const { sandbox, sentEmails, flushCalls } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_crash_fu_1: thread1 },
        dateNow: () => nowMs,
      });

      // Simulate hard GAS timeout/kill immediately after GmailApp.sendEmail delivers,
      // leaving the pre-send FOLLOWUP_SENDING claim flushed on the sheet and ledger empty.
      const origWriteback = sandbox.writeRowCellsBatched_;
      let blockWritesAfterSend = false;
      sandbox.GmailApp.sendEmail = (to, subject, body, opts) => {
        stageAtSendTime = enSheet._rows[1][11];
        flushCountBeforeSend = flushCalls.length;
        sentEmails.push({ to, subject, body, opts });
        threadMessages.push(createMockMessage('ops@playmaker.best', subject));
        blockWritesAfterSend = true;
        throw new Error('Simulated GAS timeout after Gmail delivery');
      };
      sandbox.writeRowCellsBatched_ = (sheet, rowIndex, updates) => {
        if (blockWritesAfterSend) {
          throw new Error('Process killed after Gmail delivery');
        }
        return origWriteback(sheet, rowIndex, updates);
      };

      sandbox.sendDueFollowUps();
      assert.strictEqual(
        stageAtSendTime,
        'FOLLOWUP_SENDING',
        'FOLLOWUP_SENDING claim must be written to the sheet BEFORE GmailApp.sendEmail'
      );
      assert.ok(
        flushCountBeforeSend >= 1,
        'safeSpreadsheetFlush() must be called after FOLLOWUP_SENDING claim before GmailApp.sendEmail'
      );
      assert.strictEqual(enSheet._rows[1][11], 'FOLLOWUP_SENDING');
      assert.strictEqual(
        sandbox.PropertiesService.getScriptProperties().getProperty('OUTREACH_PENDING_SENT_LEDGER'),
        null,
        'Ledger is empty after simulated hard kill'
      );
      assert.strictEqual(sentEmails.length, 1);

      // Run 2 (recovery): restore normal writeback & sendEmail -> 0 duplicate emails, promoted to stage 2
      blockWritesAfterSend = false;
      sandbox.GmailApp.sendEmail = (to, subject, body, opts) => {
        sentEmails.push({ to, subject, body, opts });
      };
      const run2 = sandbox.sendDueFollowUps();
      assert.strictEqual(run2.sent, 0, 'Next run must send 0 duplicate follow-ups');
      assert.strictEqual(
        sentEmails.length,
        1,
        'Total emails sent across crash + recovery must stay 1'
      );
      assert.strictEqual(
        enSheet._rows[1][11],
        2,
        'Stale FOLLOWUP_SENDING claim with 2 self messages must be promoted to stage 2'
      );
      assert.strictEqual(
        enSheet._rows[1][12],
        '',
        'Next Action Date must be cleared when promoted to stage 2'
      );
      assert.ok(
        String(enSheet._rows[1][9]).includes('Recovered stale FOLLOWUP_SENDING claim'),
        'Recovery must append an audit note'
      );
    }

    // 20b. Stale FOLLOWUP_SENDING claim where Gmail thread has only 1 self-sent message
    //      (crash before sendEmail) -> restores Follow-Up Stage = 1 with FOLLOWUP_ERROR_BACKOFF_DAYS.
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'PreSend Crash FU Co',
          'Media',
          'presend-crash@example.com',
          'Web',
          'https://presend-crash.example',
          'Original Pitch',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial send note',
          'thr_presend_crash_1',
          'FOLLOWUP_SENDING',
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thread1 = createMockThread('thr_presend_crash_1', [
        createMockMessage('ops@playmaker.best', 'Initial'),
      ]);

      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_presend_crash_1: thread1 },
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 0, 'Restored row with 3-day backoff must not send immediately');
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][11],
        1,
        'Stale FOLLOWUP_SENDING claim with <2 self messages must restore Follow-Up Stage = 1'
      );
      assert.strictEqual(
        enSheet._rows[1][12],
        '2026-12-25',
        'Restored follow-up must apply FOLLOWUP_ERROR_BACKOFF_DAYS (3 days) delay'
      );
    }

    // 20c. Self-message count guard: a stage-1 SENT row whose Gmail thread already has 2 non-draft
    //      self-sent messages (plus a draft) is skipped by sendDueFollowUps and promoted to stage 2.
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Already Followed Up Co',
          'Media',
          'already-fu@example.com',
          'Web',
          'https://already-fu.example',
          'Original Pitch',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial send note',
          'thr_already_fu_1',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thread1 = createMockThread('thr_already_fu_1', [
        createMockMessage('ops@playmaker.best', 'Initial'),
        createMockMessage('ops@playmaker.best', 'Re: Original Pitch'),
        createMockMessage('ops@playmaker.best', 'Draft reply', { isDraft: true }),
      ]);

      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_already_fu_1: thread1 },
        dateNow: () => nowMs,
      });

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 0, 'Thread with 2+ self-sent messages must send 0 follow-ups');
      assert.strictEqual(res.skipped, 1);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][11],
        2,
        'Self-message count guard must promote Follow-Up Stage from 1 to 2'
      );
      assert.strictEqual(
        enSheet._rows[1][12],
        '',
        'Next Action Date must be cleared on stage 2 promotion'
      );
    }

    console.log(
      '  ✓ Follow-up write-ahead FOLLOWUP_SENDING claim crash recovery, stale-claim backoff, and self-message count guard verified'
    );
  }

  // 21. sendDueFollowUps fail-closed lease theft, live Follow-Up Stage drift,
  //     pre-send error stage rollback, and post-send timeout claim persistence
  {
    const nowMs = Date.parse('2026-12-22T10:00:00.000Z');

    // 21a. Mid-batch lease theft in sendDueFollowUps aborts immediately with stoppedReason: 'locked'
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'FU Lease Theft 1',
          'Media',
          'fu-theft-1@example.com',
          'Web',
          'https://fu-theft-1.example',
          'Pitch 1',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_fu_theft_1',
          1,
          '2026-12-17',
        ],
        [
          'SENT',
          'FU Lease Theft 2',
          'Media',
          'fu-theft-2@example.com',
          'Web',
          'https://fu-theft-2.example',
          'Pitch 2',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_fu_theft_2',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thr1 = createMockThread('thr_fu_theft_1', [
        createMockMessage('ops@playmaker.best', 'Initial 1'),
      ]);
      const thr2 = createMockThread('thr_fu_theft_2', [
        createMockMessage('ops@playmaker.best', 'Initial 2'),
      ]);
      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_fu_theft_1: thr1, thr_fu_theft_2: thr2 },
        dateNow: () => nowMs,
      });

      const thiefLease = JSON.stringify({
        ownerId: 'thief-owner-followup',
        runner: 'sendDailyBilingualBatch',
        acquiredAtMs: nowMs,
        expiresAtMs: nowMs + 300000,
      });
      const origSendEmail = sandbox.GmailApp.sendEmail;
      sandbox.GmailApp.sendEmail = (recipient, subject, body, opts) => {
        const out = origSendEmail(recipient, subject, body, opts);
        // Simulate another runner stealing OUTREACH_SEND_LEASE after follow-up 1
        sandbox.PropertiesService.getScriptProperties().setProperty(
          'OUTREACH_SEND_LEASE',
          thiefLease
        );
        return out;
      };

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(
        res.stoppedReason,
        'locked',
        'sendDueFollowUps must stop immediately with locked when lease refresh fails'
      );
      assert.strictEqual(res.sent, 1, 'Must send only follow-up 1 before detecting lease theft');
      assert.strictEqual(res.skipped, 0, 'Aborted row must not be counted as skipped');
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(enSheet._rows[1][11], 2, 'Row 1 must complete to stage 2');
      assert.strictEqual(enSheet._rows[2][11], 1, 'Row 2 must remain stage 1 after lease theft');
      assert.strictEqual(
        sandbox.PropertiesService.getScriptProperties().getProperty('OUTREACH_SEND_LEASE'),
        thiefLease,
        'Finally release must not delete the thief lease'
      );
    }

    // 21b. Live Follow-Up Stage drift before pre-send lock skips rows without sending
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Stage Drift 2 Co',
          'Media',
          'drift2@example.com',
          'Web',
          'https://drift2.example',
          'Pitch 1',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_drift_2',
          1,
          '2026-12-17',
        ],
        [
          'SENT',
          'Stage Drift Claim Co',
          'Media',
          'driftclaim@example.com',
          'Web',
          'https://driftclaim.example',
          'Pitch 2',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_drift_claim',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thr1 = createMockThread('thr_drift_2', [
        createMockMessage('ops@playmaker.best', 'Initial 1'),
      ]);
      const thr2 = createMockThread('thr_drift_claim', [
        createMockMessage('ops@playmaker.best', 'Initial 2'),
      ]);
      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_drift_2: thr1, thr_drift_claim: thr2 },
        dateNow: () => nowMs,
      });

      const origGetMessagesForThreads = sandbox.GmailApp.getMessagesForThreads;
      sandbox.GmailApp.getMessagesForThreads = (threads) => {
        // Mutate live Follow-Up Stage after initial snapshot read, before pre-send lock
        enSheet._rows[1][11] = 2;
        enSheet._rows[2][11] = 'FOLLOWUP_SENDING';
        return origGetMessagesForThreads(threads);
      };

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(res.sent, 0, 'Rows with drifted Follow-Up Stage must not be emailed');
      assert.strictEqual(res.skipped, 2);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(enSheet._rows[1][11], 2);
      assert.strictEqual(enSheet._rows[2][11], 'FOLLOWUP_SENDING');
    }

    // 21c. Pre-send GmailApp.sendEmail error writes FOLLOWUP_SENDING claim first and rolls stage back to 1
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'Rollback Co',
          'Media',
          'rollback@example.com',
          'Web',
          'https://rollback.example',
          'Pitch Rollback',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_rollback_1',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thr1 = createMockThread('thr_rollback_1', [
        createMockMessage('ops@playmaker.best', 'Initial'),
      ]);
      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_rollback_1: thr1 },
        dateNow: () => nowMs,
      });

      let stageDuringSendEmail = null;
      sandbox.GmailApp.sendEmail = () => {
        stageDuringSendEmail = enSheet._rows[1][11];
        throw new Error('Transient Gmail SMTP error before delivery');
      };

      const res = sandbox.sendDueFollowUps();
      assert.strictEqual(
        stageDuringSendEmail,
        'FOLLOWUP_SENDING',
        'Write-ahead FOLLOWUP_SENDING claim must be written before calling GmailApp.sendEmail'
      );
      assert.strictEqual(res.sent, 0);
      assert.strictEqual(res.errors, 1);
      assert.strictEqual(sentEmails.length, 0);
      assert.strictEqual(
        enSheet._rows[1][11],
        1,
        'Pre-send GmailApp.sendEmail failure must roll Follow-Up Stage back to 1'
      );
      assert.strictEqual(
        enSheet._rows[1][12],
        '2026-12-25',
        'Pre-send failure must write FOLLOWUP_ERROR_BACKOFF_DAYS backoff date'
      );
    }

    // 21d. Simulated timeout/crash after GmailApp.sendEmail before commitPostSendWriteback_
    //      leaves FOLLOWUP_SENDING on the sheet and prevents duplicate follow-up on next run
    {
      const enSheet = createMockSheet('Outreach - English', [
        FULL_HEADERS,
        [
          'SENT',
          'PostSend Timeout Co',
          'Media',
          'timeout-fu@example.com',
          'Web',
          'https://timeout-fu.example',
          'Pitch Timeout',
          'Body',
          '2026-12-10T09:00:00.000Z',
          'Initial note',
          'thr_timeout_fu_1',
          1,
          '2026-12-17',
        ],
      ]);
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
      const thr1 = createMockThread('thr_timeout_fu_1', [
        createMockMessage('ops@playmaker.best', 'Initial'),
      ]);
      const { sandbox, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
        threadsById: { thr_timeout_fu_1: thr1 },
        dateNow: () => nowMs,
      });

      const origSendEmail = sandbox.GmailApp.sendEmail;
      sandbox.GmailApp.sendEmail = (recipient, subject, body, opts) => {
        const out = origSendEmail(recipient, subject, body, opts);
        // Simulate Gmail thread now having 2 self-sent messages after sendEmail succeeded
        thr1._messages.push(createMockMessage('ops@playmaker.best', body));
        return out;
      };
      const origCommit = sandbox.commitPostSendWriteback_;
      sandbox.commitPostSendWriteback_ = () => {
        throw new Error('Simulated Apps Script execution timeout before writeback');
      };

      const run1 = sandbox.sendDueFollowUps();
      assert.strictEqual(run1.sent, 1);
      assert.strictEqual(run1.errors, 1);
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(
        enSheet._rows[1][11],
        'FOLLOWUP_SENDING',
        'Follow-Up Stage must remain FOLLOWUP_SENDING when execution aborts before writeback'
      );

      // Next run recovers the stale FOLLOWUP_SENDING claim to stage 2 without sending a duplicate
      sandbox.commitPostSendWriteback_ = origCommit;
      const run2 = sandbox.sendDueFollowUps();
      assert.strictEqual(run2.sent, 0, 'Next run must not send a duplicate follow-up');
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(
        enSheet._rows[1][11],
        2,
        'Next run must promote delivered claim to stage 2'
      );
    }

    console.log(
      '  ✓ sendDueFollowUps lease theft abort, live stage drift skip, pre-send error rollback, and post-send timeout duplicate prevention verified'
    );
  }

  // 18. Rate-only bounce lockout exempts delivered Stage 1 follow-ups while keeping cold sends paused;
  //     burst cooldown blocks all send paths including follow-ups
  {
    const todayMs = Date.parse('2027-01-03T12:00:00.000Z');
    const dec27Iso = '2026-12-27T11:45:00.000Z';

    const buildRateLockedRows = () => {
      const rows = [FULL_HEADERS];
      // 7 SENT Stage 1 rows (1 due today, 1 blocked cross-tab, 5 future) + 3 BOUNCED = 3/10 (30% rateTripped)
      rows.push([
        'SENT',
        'Due Stage1 Partner',
        'Editorial',
        'due-stage1@delivered.example',
        'Web',
        'https://delivered.example',
        'Initial Subj',
        'Initial Body',
        dec27Iso,
        'Dispatched',
        'thr_due_rate_lock',
        1,
        '2027-01-03',
      ]);
      rows.push([
        'SENT',
        'Blocked Stage1 Partner',
        'Editorial',
        'blocked-stage1@suppressed.example',
        'Web',
        'https://suppressed.example',
        'Initial Subj',
        'Initial Body',
        dec27Iso,
        'Dispatched',
        'thr_blocked_rate_lock',
        1,
        '2027-01-03',
      ]);
      for (let i = 1; i <= 5; i++) {
        rows.push([
          'SENT',
          `Not Due ${i}`,
          'Editorial',
          `notdue${i}@delivered.example`,
          'Web',
          'https://delivered.example',
          'Subj',
          'Body',
          dec27Iso,
          '',
          `thr_future_${i}`,
          1,
          '2027-01-10',
        ]);
      }
      for (let i = 1; i <= 3; i++) {
        rows.push([
          'BOUNCED',
          `Bounced ${i}`,
          'Editorial',
          `bounced${i}@bad.example`,
          'Web',
          'https://bad.example',
          'Subj',
          'Body',
          dec27Iso,
          'BOUNCED: 550',
          '',
          '',
          '',
        ]);
      }
      rows.push([
        'READY',
        'Cold Ready Prospect',
        'Editorial',
        'cold-ready@prospect.example',
        'Web',
        'https://prospect.example',
        'Cold Subj',
        'Cold Body',
        '',
        '',
        '',
        '',
        '',
      ]);
      return rows;
    };

    // 18a: Rate-only trip (rateTripped=true, burstTripped=false):
    //      batchSendActiveTabOutreach & sendDailyBilingualBatch stop with bounce_circuit_breaker,
    //      while sendDueFollowUps sends due Stage 1 threads and respects buildFollowUpBlockedRecipientsSet
    {
      const thrDue = createMockThread(
        'thr_due_rate_lock',
        [createMockMessage('Alex Rivera <ops@playmaker.best>', 'Initial pitch')],
        { firstMessageSubject: 'Initial Subj' }
      );
      const thrBlocked = createMockThread(
        'thr_blocked_rate_lock',
        [createMockMessage('Alex Rivera <ops@playmaker.best>', 'Initial pitch')],
        { firstMessageSubject: 'Initial Subj' }
      );
      const enSheet = createMockSheet('Outreach - English', buildRateLockedRows());
      const esSheet = createMockSheet('Outreach - Spanish', [
        FULL_HEADERS,
        // Cross-tab UNSUBSCRIBED row to prove buildFollowUpBlockedRecipientsSet is never bypassed
        [
          'UNSUBSCRIBED',
          'Blocked Stage1 Partner ES',
          'Editorial',
          'blocked-stage1@suppressed.example',
          'Web',
          'https://suppressed.example',
          'Subj',
          'Body',
          dec27Iso,
          'UNSUBSCRIBED',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, draftSends, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        activeSheetName: 'Outreach - English',
        threadsById: {
          thr_due_rate_lock: thrDue,
          thr_blocked_rate_lock: thrBlocked,
        },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
        },
        dateNow: () => todayMs,
      });

      const coldManual = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(coldManual.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(coldManual.sent, 0);

      const coldDaily = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(coldDaily.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(coldDaily.sent, 0);
      assert.strictEqual(draftSends.length, 0);

      const fuRes = sandbox.sendDueFollowUps();
      assert.strictEqual(
        fuRes.sent,
        1,
        'sendDueFollowUps must send due Stage 1 thread during rate-only lockout'
      );
      assert.strictEqual(fuRes.sentEn, 1);
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(sentEmails[0].recipient, 'due-stage1@delivered.example');
      assert.strictEqual(enSheet._rows[1][11], 2, 'Delivered follow-up must advance to stage 2');
      assert.strictEqual(
        enSheet._rows[2][11],
        1,
        'Cross-tab UNSUBSCRIBED recipient must remain blocked by buildFollowUpBlockedRecipientsSet'
      );
    }

    // 18b: runDailyOutreachPipeline during rate-only trip runs follow-up phase when OUTREACH_FOLLOWUP_ENABLED=true,
    //      keeps cold outreach paused, and respects OUTREACH_FOLLOWUP_ENABLED=false
    {
      const thrDue = createMockThread(
        'thr_due_rate_lock',
        [createMockMessage('Alex Rivera <ops@playmaker.best>', 'Initial pitch')],
        { firstMessageSubject: 'Initial Subj' }
      );
      const enSheet = createMockSheet('Outreach - English', buildRateLockedRows());
      const esSheet = createMockSheet('Outreach - Spanish', [
        FULL_HEADERS,
        [
          'UNSUBSCRIBED',
          'Blocked Stage1 Partner ES',
          'Editorial',
          'blocked-stage1@suppressed.example',
          'Web',
          'https://suppressed.example',
          'Subj',
          'Body',
          dec27Iso,
          'UNSUBSCRIBED',
          '',
          '',
          '',
        ],
      ]);

      const { sandbox, draftSends, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        threadsById: { thr_due_rate_lock: thrDue },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_BOUNCE_CANARY_MAX_SENDS: '0',
          OUTREACH_BOUNCE_BREAKER_ALERT_SENT_AT: '2027-01-01T00:00:00.000Z',
        },
        dateNow: () => todayMs,
      });

      const pipeRes = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(pipeRes.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(pipeRes.circuitBreaker.rateTripped, true);
      assert.strictEqual(pipeRes.circuitBreaker.burstTripped, false);
      assert.strictEqual(pipeRes.sent, 0, 'Cold outreach must remain paused during rate-only trip');
      assert.strictEqual(draftSends.length, 0);
      assert.strictEqual(
        pipeRes.followups.sent,
        1,
        'Pipeline follow-up phase must still send due Stage 1 threads during rate-only trip'
      );
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(sentEmails[0].recipient, 'due-stage1@delivered.example');
    }

    // 18c: Burst cooldown (persistedCooldownActive=true) blocks ALL send paths including sendDueFollowUps
    //      and runDailyOutreachPipeline follow-up phase
    {
      const thrDue = createMockThread(
        'thr_due_rate_lock',
        [createMockMessage('Alex Rivera <ops@playmaker.best>', 'Initial pitch')],
        { firstMessageSubject: 'Initial Subj' }
      );
      const enSheet = createMockSheet('Outreach - English', buildRateLockedRows());
      const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);

      const { sandbox, draftSends, sentEmails } = loadSandbox({
        sheets: { 'Outreach - English': enSheet, 'Outreach - Spanish': esSheet },
        activeSheetName: 'Outreach - English',
        threadsById: { thr_due_rate_lock: thrDue },
        scriptProperties: {
          OUTREACH_AUTO_SEND_ENABLED: 'true',
          OUTREACH_FOLLOWUP_ENABLED: 'true',
          OUTREACH_BOUNCE_BREAKER_COOLDOWN_UNTIL: '2027-01-04T12:00:00.000Z',
          OUTREACH_BOUNCE_BREAKER_ALERT_SENT_AT: '2027-01-01T00:00:00.000Z',
        },
        dateNow: () => todayMs,
      });

      const coldManual = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(coldManual.stoppedReason, 'bounce_circuit_breaker');

      const coldDaily = sandbox.sendDailyBilingualBatch();
      assert.strictEqual(coldDaily.stoppedReason, 'bounce_circuit_breaker');

      const fuRes = sandbox.sendDueFollowUps();
      assert.strictEqual(fuRes.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(fuRes.sent, 0);

      const manualFuRes = sandbox.runManualDueFollowUps();
      assert.strictEqual(manualFuRes.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(manualFuRes.sent, 0);

      const pipeRes = sandbox.runDailyOutreachPipeline();
      assert.strictEqual(pipeRes.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(pipeRes.circuitBreaker.burstTripped, true);
      assert.strictEqual(pipeRes.followups.sent, 0);
      assert.strictEqual(pipeRes.followups.stoppedReason, 'bounce_circuit_breaker');
      assert.strictEqual(draftSends.length, 0);
      assert.strictEqual(sentEmails.length, 0);
    }

    console.log(
      '  ✓ Rate-only lockout exempts delivered Stage 1 follow-ups while pausing cold sends, and burst cooldown blocks all paths'
    );
  }

  // 19. Batched column-span reads in collectFallbackLeads (<= 15 RPCs regardless of M),
  //     lock-free collection in refreshFallbackQueueTab_, skipLock parity, and multi-layout parity
  {
    function buildScaledThreeTabSheets(totalMatches, onGetValues) {
      const perTab = [
        Math.floor(totalMatches / 3),
        Math.floor(totalMatches / 3),
        totalMatches - 2 * Math.floor(totalMatches / 3),
      ];
      const configs = [
        { tabName: 'Outreach - English', prefix: 'EN', count: perTab[0], urlPath: '/' },
        { tabName: 'Outreach - Spanish', prefix: 'ES', count: perTab[1], urlPath: '/es/' },
        { tabName: 'Outreach - Portuguese', prefix: 'PT', count: perTab[2], urlPath: '/pt/' },
      ];
      const sheets = {};
      for (const cfg of configs) {
        const rows = [FULL_HEADERS];
        for (let i = 0; i < cfg.count; i++) {
          // Interleave non-matching rows so matched rows are non-contiguous
          rows.push([
            'SENT',
            `${cfg.prefix} Delivered ${i}`,
            'Blog',
            `sent${i}@example.com`,
            '',
            '',
            'Pitch',
            'Delivered body',
            '2026-12-01T10:00:00.000Z',
            'Delivered ok',
            '',
            '',
            '',
          ]);
          const isBounced = i % 2 === 0;
          const isSocial = i % 3 === 0;
          rows.push([
            isBounced ? 'BOUNCED' : 'NEEDS_FALLBACK',
            `${cfg.prefix} Lead ${i}`,
            'Media',
            isBounced ? `bounce${i}@example.com` : '',
            isSocial ? 'X DM' : 'Web Form',
            isSocial
              ? `https://x.com/${cfg.prefix.toLowerCase()}lead${i}`
              : `https://lead${i}.example/contact`,
            'Pitch Subject',
            `Playmaker: https://playmaker.best${cfg.urlPath}?utm_source=${cfg.prefix.toLowerCase()}_lead_${i}&utm_medium=email`,
            isBounced ? '2026-12-05T12:00:00.000Z' : '',
            `${cfg.prefix} note ${i}`,
            '',
            '',
            '',
          ]);
        }
        sheets[cfg.tabName] = createMockSheet(cfg.tabName, rows, { onGetValues });
      }
      return { sheets, perTab };
    }

    // 19a: Constant <= 15 getValues() RPCs across M = 25, 50, 100, 200 for skipEmailBody false & true
    for (const skipEmailBody of [false, true]) {
      const rpcCountsByM = {};
      for (const m of [25, 50, 100, 200]) {
        const reads = [];
        const { sheets, perTab } = buildScaledThreeTabSheets(m, (entry) => reads.push(entry));
        const { sandbox } = loadSandbox({ sheets });

        const collected = sandbox.collectFallbackLeads(null, { skipEmailBody });
        rpcCountsByM[m] = reads.length;

        assert.strictEqual(
          collected.total,
          m,
          `Expected ${m} leads for skipEmailBody=${skipEmailBody}`
        );
        assert.strictEqual(collected.byTab['Outreach - English'].length, perTab[0]);
        assert.strictEqual(collected.byTab['Outreach - Spanish'].length, perTab[1]);
        assert.strictEqual(collected.byTab['Outreach - Portuguese'].length, perTab[2]);
        assert.ok(
          reads.length <= 15,
          `collectFallbackLeads(M=${m}, skipEmailBody=${skipEmailBody}) must issue <= 15 getValues() RPCs, got ${reads.length}`
        );

        if (skipEmailBody) {
          const emailBodyReads = reads.filter(
            (r) => r.startRow >= 2 && r.startCol <= 8 && r.startCol + r.numCols - 1 >= 8
          );
          assert.strictEqual(
            emailBodyReads.length,
            0,
            'skipEmailBody: true must never read Email Body column (col 8) on data rows'
          );
        }

        // Spot-check first and last matched items in each tab for rowIndex and field integrity
        const enItems = collected.byTab['Outreach - English'];
        assert.strictEqual(enItems[0].rowIndex, 3);
        assert.strictEqual(enItems[0].company, 'EN Lead 0');
        assert.strictEqual(enItems[0].language, 'EN');
        assert.strictEqual(enItems[0].notes, 'EN note 0');
        const lastPt = collected.byTab['Outreach - Portuguese'][perTab[2] - 1];
        assert.strictEqual(lastPt.rowIndex, perTab[2] * 2 + 1);
        assert.strictEqual(lastPt.company, `PT Lead ${perTab[2] - 1}`);
        assert.strictEqual(lastPt.language, 'PT');
        assert.strictEqual(lastPt.notes, `PT note ${perTab[2] - 1}`);
      }
      assert.strictEqual(
        rpcCountsByM[200],
        rpcCountsByM[25],
        `getValues() RPC count must stay constant as M scales (25->200) for skipEmailBody=${skipEmailBody}`
      );
    }

    // 19b: refreshFallbackQueueTab_(ss) without opts.collected executes all collectFallbackLeads reads
    //      strictly BEFORE ScriptLock.tryLock is called (zero reads while lock is held)
    {
      const timeline = [];
      let lockHeld = false;
      const readsWhileLocked = [];
      const { sheets } = buildScaledThreeTabSheets(30, (entry) => {
        timeline.push({ kind: 'read', entry });
        if (lockHeld) {
          readsWhileLocked.push(entry);
        }
      });
      const { sandbox, lockEvents } = loadSandbox({ sheets });

      const origGetScriptLock = sandbox.LockService.getScriptLock;
      sandbox.LockService.getScriptLock = () => {
        const inner = origGetScriptLock();
        return {
          tryLock: (waitMs) => {
            timeline.push({ kind: 'tryLock', waitMs });
            const acquired = inner.tryLock(waitMs);
            if (acquired) lockHeld = true;
            return acquired;
          },
          releaseLock: () => {
            lockHeld = false;
            timeline.push({ kind: 'releaseLock' });
            return inner.releaseLock();
          },
        };
      };

      const refreshed = sandbox.refreshFallbackQueueTab_();
      assert.strictEqual(refreshed.total, 30);
      assert.strictEqual(
        readsWhileLocked.length,
        0,
        `refreshFallbackQueueTab_ must execute zero collection reads while ScriptLock is held, got ${readsWhileLocked.length}`
      );
      const firstLockIdx = timeline.findIndex((e) => e.kind === 'tryLock');
      const lastReadIdx = timeline.map((e) => e.kind).lastIndexOf('read');
      assert.ok(firstLockIdx > 0, 'ScriptLock.tryLock must be called after collection reads');
      assert.ok(
        lastReadIdx < firstLockIdx,
        `All collection reads must finish before ScriptLock.tryLock (lastReadIdx=${lastReadIdx}, firstLockIdx=${firstLockIdx})`
      );
      const totalReads = timeline.filter((e) => e.kind === 'read').length;
      assert.ok(totalReads <= 15, `Expected <= 15 getValues() calls, got ${totalReads}`);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'tryLock').length, 1);
      assert.strictEqual(lockEvents.filter((e) => e.action === 'releaseLock').length, 1);
      assert.strictEqual(sheets['Fallback Queue']._rows.length, 31);
    }

    // 19c: refreshFallbackQueueTab_(ss, { skipLock: true }) acquires zero locks and executes <= 15 getValues() calls
    {
      const reads = [];
      const { sheets } = buildScaledThreeTabSheets(60, (entry) => reads.push(entry));
      const { sandbox, lockEvents, flushCalls } = loadSandbox({ sheets });

      const refreshed = sandbox.refreshFallbackQueueTab_(null, { skipLock: true });
      assert.strictEqual(refreshed.total, 60);
      assert.strictEqual(lockEvents.length, 0, 'skipLock: true must acquire zero locks');
      assert.ok(
        reads.length <= 15,
        `skipLock: true must issue <= 15 getValues() calls, got ${reads.length}`
      );
      assert.ok(flushCalls.length >= 1, 'skipLock: true must still flush spreadsheet writes');
      assert.strictEqual(sheets['Fallback Queue']._rows.length, 61);
    }

    // 19d: Output parity across shifted/partial EN, headerless ES, and standard PT tabs with non-contiguous rows
    {
      const reads = [];
      const shiftedPartialEn = createMockSheet(
        'Outreach - English',
        [
          [
            'Notes / Log',
            'Fallback URL / Handle',
            'Company / Entity',
            'Status',
            'Fallback Channel',
            'Email Body',
          ],
          [
            'Bounce 550',
            'https://x.com/shiftedfc',
            'Shifted FC',
            'BOUNCED',
            'X DM',
            'Try: https://playmaker.best/?utm_source=shifted_fc&utm_medium=email',
          ],
          ['Ok', '', 'Delivered FC', 'SENT', '', 'Body'],
          ['Pending', '', 'Ready FC', 'READY', '', 'Body'],
          [
            'No email found',
            'https://partialfc.example/contact',
            'Partial FC',
            'NEEDS_FALLBACK',
            'Web Form',
            'Try: https://playmaker.best/?utm_source=partial_fc&utm_medium=email',
          ],
        ],
        { onGetValues: (e) => reads.push(e) }
      );
      const headerlessEs = createMockSheet(
        'Outreach - Spanish',
        [
          ['', '', '', '', '', '', '', '', '', ''],
          ['SENT', 'Skip ES', 'Blog', 'ok@es.example', '', '', 'S', 'B', '2026-12-01', ''],
          [
            'NEEDS_FALLBACK',
            'Sin Cabecera FC',
            'Podcast',
            '',
            'Instagram DM',
            '@sincabecerafc',
            'Asunto',
            'Prueba: https://playmaker.best/es/?utm_source=sin_cabecera_fc&utm_medium=email',
            '2026-12-04T08:00:00.000Z',
            'Sin correo',
          ],
          ['READY', 'Ready ES', 'Blog', 'r@es.example', '', '', 'S', 'B', '', ''],
          [
            'BOUNCED',
            'Rebote ES',
            'Medio',
            'bad@es.example',
            'Web Form',
            'https://rebote.example/contacto',
            'Asunto',
            'Prueba: https://playmaker.best/es/?utm_source=rebote_es&utm_medium=email',
            '2026-12-06T09:00:00.000Z',
            '550 bounce',
          ],
        ],
        { onGetValues: (e) => reads.push(e) }
      );
      const standardPt = createMockSheet(
        'Outreach - Portuguese',
        [
          FULL_HEADERS,
          [
            'BOUNCED',
            'Craque BR',
            'Newsletter',
            'bad@craque.br',
            'X DM',
            'https://x.com/craquebr',
            'Assunto',
            'Jogue: https://playmaker.best/pt/?utm_source=craque_br&utm_medium=email',
            '2026-12-07T11:00:00.000Z',
            'Hard bounce PT',
            '',
            '',
            '',
          ],
          [
            'SENT',
            'Sent BR',
            'Blog',
            'ok@br.example',
            '',
            '',
            'S',
            'B',
            '2026-12-01',
            '',
            '',
            '',
            '',
          ],
          [
            'NEEDS_FALLBACK',
            'Resenha FC',
            'Portal',
            '',
            'Web Form',
            'https://resenhafc.com.br/contato',
            'Assunto',
            'Jogue: https://playmaker.best/pt/?utm_source=resenha_fc&utm_medium=email',
            '',
            'Sem email publico',
            '',
            '',
            '',
          ],
        ],
        { onGetValues: (e) => reads.push(e) }
      );

      const { sandbox } = loadSandbox({
        sheets: {
          'Outreach - English': shiftedPartialEn,
          'Outreach - Spanish': headerlessEs,
          'Outreach - Portuguese': standardPt,
        },
      });

      const collected = sandbox.collectFallbackLeads();
      assert.strictEqual(collected.total, 6);
      assert.strictEqual(collected.bouncedCount, 3);
      assert.strictEqual(collected.needsFallbackCount, 3);
      assert.ok(
        reads.length <= 15,
        `Multi-layout 3-tab collection must issue <= 15 getValues() calls, got ${reads.length}`
      );

      const shiftedFirst = collected.byTab['Outreach - English'][0];
      assert.strictEqual(shiftedFirst.rowIndex, 2);
      assert.strictEqual(shiftedFirst.company, 'Shifted FC');
      assert.strictEqual(shiftedFirst.category, '');
      assert.strictEqual(shiftedFirst.sentTimestamp, '');
      assert.strictEqual(shiftedFirst.fallbackChannel, 'X DM');
      assert.strictEqual(shiftedFirst.fallbackUrl, 'https://x.com/shiftedfc');
      assert.strictEqual(shiftedFirst.notes, 'Bounce 550');
      assert.strictEqual(shiftedFirst.channelType, 'social_dm');
      assert.ok(shiftedFirst.playmakerUrl.includes('utm_source=shifted_fc'));

      const shiftedSecond = collected.byTab['Outreach - English'][1];
      assert.strictEqual(shiftedSecond.rowIndex, 5);
      assert.strictEqual(shiftedSecond.company, 'Partial FC');
      assert.strictEqual(shiftedSecond.channelType, 'web_form');
      assert.strictEqual(shiftedSecond.notes, 'No email found');

      const esFirst = collected.byTab['Outreach - Spanish'][0];
      assert.strictEqual(esFirst.rowIndex, 3);
      assert.strictEqual(esFirst.language, 'ES');
      assert.strictEqual(esFirst.company, 'Sin Cabecera FC');
      assert.strictEqual(esFirst.category, 'Podcast');
      assert.strictEqual(esFirst.fallbackChannel, 'Instagram DM');
      assert.strictEqual(esFirst.fallbackUrl, '@sincabecerafc');
      assert.strictEqual(esFirst.sentTimestamp, '2026-12-04T08:00:00.000Z');
      assert.strictEqual(esFirst.notes, 'Sin correo');
      assert.strictEqual(esFirst.channelType, 'social_dm');

      const esSecond = collected.byTab['Outreach - Spanish'][1];
      assert.strictEqual(esSecond.rowIndex, 5);
      assert.strictEqual(esSecond.company, 'Rebote ES');
      assert.strictEqual(esSecond.channelType, 'web_form');

      const ptFirst = collected.byTab['Outreach - Portuguese'][0];
      assert.strictEqual(ptFirst.rowIndex, 2);
      assert.strictEqual(ptFirst.language, 'PT');
      assert.strictEqual(ptFirst.company, 'Craque BR');
      assert.strictEqual(ptFirst.channelType, 'social_dm');
      assert.ok(ptFirst.playmakerUrl.includes('utm_source=craque_br'));

      const ptSecond = collected.byTab['Outreach - Portuguese'][1];
      assert.strictEqual(ptSecond.rowIndex, 4);
      assert.strictEqual(ptSecond.company, 'Resenha FC');
      assert.strictEqual(ptSecond.channelType, 'web_form');
      assert.strictEqual(ptSecond.notes, 'Sem email publico');
    }

    console.log(
      '  ✓ Batched collectFallbackLeads (<= 15 RPCs across M=25..200), lock-free refreshFallbackQueueTab_ reads, skipLock, and multi-layout parity verified'
    );
  }

  // 20. refreshFallbackQueueTab_ uses non-destructive overwrite-then-trim writes (preserving rows
  //     on setValues() failure, trimming stale trailing rows/columns, and supporting clearContent fallback)
  {
    const enSheet = createMockSheet('Outreach - English', [
      FULL_HEADERS,
      [
        'BOUNCED',
        'Survivor FC',
        'Podcast',
        'bounce@survivor.example',
        'Twitter',
        '@survivorfc',
        'Subj',
        'Body',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [FULL_HEADERS]);
    const ptSheet = createMockSheet('Outreach - Portuguese', [FULL_HEADERS]);

    const queueHeaders = [
      'Tab',
      'Row',
      'Status',
      'Company / Entity',
      'Category',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Channel Type',
      'Playmaker UTM URL',
      'Ready-to-Paste Copy',
    ];
    const staleQueueRows = [
      [...queueHeaders, 'ExtraCol11', 'ExtraCol12'],
      [
        'Outreach - English',
        2,
        'BOUNCED',
        'Old 1',
        'Blog',
        'Web',
        'u1',
        'web',
        'utm',
        'c1',
        'x1',
        'y1',
      ],
      [
        'Outreach - English',
        3,
        'BOUNCED',
        'Old 2',
        'Blog',
        'Web',
        'u2',
        'web',
        'utm',
        'c2',
        'x2',
        'y2',
      ],
      [
        'Outreach - English',
        4,
        'BOUNCED',
        'Old 3',
        'Blog',
        'Web',
        'u3',
        'web',
        'utm',
        'c3',
        'x3',
        'y3',
      ],
    ];
    const queueSheet = createMockSheet('Fallback Queue', staleQueueRows);
    let clearContentsCalled = false;
    queueSheet.clearContents = () => {
      clearContentsCalled = true;
      queueSheet._rows.length = 0;
    };

    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
        'Fallback Queue': queueSheet,
      },
    });

    // 20a: Failure during setValues() leaves existing Fallback Queue rows completely intact
    const origGetRange = queueSheet.getRange;
    queueSheet.getRange = (r, c, nr, nc) => {
      const range = origGetRange(r, c, nr, nc);
      return {
        ...range,
        setValues: () => {
          throw new Error('Simulated Fallback Queue write error');
        },
      };
    };
    assert.throws(() => sandbox.refreshFallbackQueueTab_(), /Simulated Fallback Queue write error/);
    assert.strictEqual(
      clearContentsCalled,
      false,
      'refreshFallbackQueueTab_ must never call clearContents() before setValues()'
    );
    assert.strictEqual(
      queueSheet._rows.length,
      4,
      'Existing queue rows must remain intact on error'
    );
    assert.strictEqual(queueSheet._rows[1][3], 'Old 1');

    // 20b: Successful shrink writes new rows first, then trims trailing rows and columns via clearContent()
    queueSheet.getRange = origGetRange;
    const refreshed = sandbox.refreshFallbackQueueTab_();
    assert.strictEqual(refreshed.total, 1);
    assert.strictEqual(clearContentsCalled, false);
    assert.strictEqual(queueSheet._rows.length, 2, 'Stale trailing rows must be trimmed');
    assert.strictEqual(queueSheet._rows[1][3], 'Survivor FC');
    assert.strictEqual(queueSheet._rows[0][10], '', 'Trailing column 11 on header must be cleared');
    assert.strictEqual(queueSheet._rows[0][11], '', 'Trailing column 12 on header must be cleared');
    assert.strictEqual(queueSheet._rows[1][10], '', 'Trailing column 11 on row 2 must be cleared');
    assert.strictEqual(queueSheet._rows[1][11], '', 'Trailing column 12 on row 2 must be cleared');

    // 20c: Fallback when Range.clearContent is not implemented blanks stale trailing cells cleanly
    const noClearContentQueue = createMockSheet('Fallback Queue', [
      [...queueHeaders, 'Extra11'],
      ['Outreach - English', 2, 'BOUNCED', 'Old 1', 'Blog', 'Web', 'u1', 'web', 'utm', 'c1', 'x1'],
      ['Outreach - English', 3, 'BOUNCED', 'Old 2', 'Blog', 'Web', 'u2', 'web', 'utm', 'c2', 'x2'],
    ]);
    const origNoClearGetRange = noClearContentQueue.getRange;
    noClearContentQueue.getRange = (r, c, nr, nc) => {
      const range = origNoClearGetRange(r, c, nr, nc);
      delete range.clearContent;
      return range;
    };
    const fallbackEnv = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
        'Fallback Queue': noClearContentQueue,
      },
    });
    const fbRefreshed = fallbackEnv.sandbox.refreshFallbackQueueTab_();
    assert.strictEqual(fbRefreshed.total, 1);
    assert.strictEqual(noClearContentQueue._rows[1][3], 'Survivor FC');
    assert.strictEqual(
      noClearContentQueue._rows[2][3],
      '',
      'Fallback clear must blank trailing rows when clearContent() is absent'
    );
    assert.strictEqual(
      noClearContentQueue._rows[0][10],
      '',
      'Fallback clear must blank trailing columns when clearContent() is absent'
    );

    console.log(
      '  ✓ refreshFallbackQueueTab_ overwrite-then-trim safety, trailing row/col trimming, and clearContent fallback verified'
    );
  }

  console.log('\n✅ All GAS outreach 7-day follow-up & fallback digest tests passed!');
}

runTests();
