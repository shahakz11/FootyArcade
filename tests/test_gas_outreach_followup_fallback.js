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

function createMockSheet(name, initialRows = [], { supportInsertColumns = false } = {}) {
  const rows = initialRows.map((r) => [...r]);
  const columnWidths = {};
  const insertColumnsCalls = [];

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

  const sheet = {
    _rows: rows,
    _columnWidths: columnWidths,
    _insertColumnsCalls: insertColumnsCalls,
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

function createMockThread(id, messages = []) {
  const replies = [];
  return {
    _id: id,
    _replies: replies,
    getId: () => id,
    getMessages: () => messages,
    reply: (body, opts) => {
      replies.push({ body, opts });
    },
  };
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
  activeUserEmail = 'ops@playmaker.best',
  remainingQuota = 100,
  lockAvailable = true,
  dateNow = null,
  uiAvailable = false,
  initialTriggers = [],
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const draftSends = [];
  const sentEmails = [];
  const sleepCalls = [];
  const uiAlerts = [];
  const menuItems = [];
  const lockEvents = [];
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
    Logger: { log: () => {} },
    Utilities: {
      sleep: (ms) => {
        sleepCalls.push(ms);
      },
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeUserEmail }),
      getEffectiveUser: () => ({ getEmail: () => activeUserEmail }),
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
      getRemainingDailyQuota: () => quotaCounter,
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
      flush: () => {},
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
    GmailApp: {
      search: () => [],
      sendEmail: (recipient, subject, body, opts) => {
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
        const entry = threadsById[id];
        if (entry instanceof Error) throw entry;
        return entry || null;
      },
    },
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
    sleepCalls,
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

    // SUPPRESSED_SEND_STATUSES remains unchanged for initial-send deduplication
    const suppressed = JSON.parse(
      JSON.stringify(vm.runInContext('SUPPRESSED_SEND_STATUSES.slice()', sandbox))
    );
    assert.deepStrictEqual(suppressed, [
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
      const { sandbox, draftSends } = loadSandbox({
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

      // Verify EN follow-up reply content & sheet state
      assert.strictEqual(thrDueEn._replies.length, 1);
      assert.ok(
        thrDueEn._replies[0].body.includes('reply with "unsubscribe"'),
        'EN follow-up must include OUTREACH_OPTOUT_EN'
      );
      assert.strictEqual(thrDueEn._replies[0].opts.name, 'Alex Rivera (Playmaker)');
      assert.strictEqual(enSheet._rows[1][11], 2, 'Follow-Up Stage must advance to 2');
      assert.strictEqual(enSheet._rows[1][12], '', 'Next Action Date must be cleared');
      assert.ok(
        String(enSheet._rows[1][9]).includes('Sent 7-day in-thread follow-up (stage 2)'),
        'Notes / Log must record timestamped follow-up note'
      );

      // Verify ES follow-up reply content & sheet state
      assert.strictEqual(thrDueEs._replies.length, 1);
      assert.ok(
        thrDueEs._replies[0].body.includes('responde con "baja"'),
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
      assert.strictEqual(thrDueEn._replies.length, 1);
      assert.strictEqual(thrDueEs._replies.length, 1);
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
        'Try Playmaker here: https://playmaker.best/?utm_source=footy_creator&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero',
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
        'Prueba Playmaker: https://playmaker.best/es/?utm_source=diario_gol&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=cta',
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
    assert.strictEqual(dmEntry.subject, '');

    const webEnEntry = summaryRes.items.find((i) => i.company === 'Matchday Blog');
    assert.strictEqual(webEnEntry.channelType, 'web_form');
    assert.ok(webEnEntry.copyText.startsWith('Subject: '));
    assert.ok(webEnEntry.playmakerUrl.includes('utm_source=matchday_blog'));

    const webEsEntry = summaryRes.items.find((i) => i.company === 'Diario Gol');
    assert.strictEqual(webEsEntry.channelType, 'web_form');
    assert.strictEqual(webEsEntry.language, 'ES');
    assert.ok(webEsEntry.copyText.startsWith('Asunto: '));
    assert.ok(webEsEntry.copyText.includes('utm_source=diario_gol'));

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

      const { sandbox } = loadSandbox({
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
      assert.strictEqual(thrCustom._replies.length, 1);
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

  console.log('\n✅ All GAS outreach 7-day follow-up & fallback digest tests passed!');
}

runTests();
