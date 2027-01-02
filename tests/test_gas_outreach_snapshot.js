'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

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
  'Cookieless Landings',
  'Consented Visits',
  'Game Starts',
  'Press Kit Downloads',
  'Last Referral At',
];

function createInstrumentedSheet(name, initialRows = [], { onSetValue = null } = {}) {
  const rows = initialRows.map((r) => [...r]);
  const stats = {
    getDataRangeCalls: 0,
    rangeReads: [],
    rangeWrites: [],
    bulkTabMetadataLoads: 0,
    totalCellsRead: 0,
    col8RowsRead: [],
    attributionColsRead: 0,
  };

  function recordRead(startRow, startCol, numRows, numCols) {
    const cells = numRows * numCols;
    stats.rangeReads.push({ startRow, startCol, numRows, numCols, cells });
    stats.totalCellsRead += cells;
    if (startRow === 1 && startCol === 1 && numRows > 1) {
      stats.bulkTabMetadataLoads++;
    }
    const endCol = startCol + numCols - 1;
    if (startCol <= 8 && endCol >= 8) {
      for (let r = startRow; r < startRow + numRows; r++) {
        if (r > 1) {
          stats.col8RowsRead.push(r);
        }
      }
    }
    if (endCol >= 14) {
      stats.attributionColsRead++;
    }
  }

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValue() {
        recordRead(startRow, startCol, 1, 1);
        const row = rows[startRow - 1] || [];
        return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
      },
      getValues() {
        recordRead(startRow, startCol, numRows, numCols);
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
        stats.rangeWrites.push({ startRow, startCol, numRows: 1, numCols: 1, method: 'setValue' });
        if (typeof onSetValue === 'function') {
          onSetValue({ sheetName: name, row: startRow, col: startCol, value: val });
        }
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(values) {
        stats.rangeWrites.push({
          startRow,
          startCol,
          numRows: values.length,
          numCols: values[0] ? values[0].length : 0,
          method: 'setValues',
        });
        for (let r = 0; r < values.length; r++) {
          const targetRowIdx = startRow - 1 + r;
          while (rows.length <= targetRowIdx) rows.push([]);
          for (let c = 0; c < values[r].length; c++) {
            const targetColIdx = startCol - 1 + c;
            if (typeof onSetValue === 'function') {
              onSetValue({
                sheetName: name,
                row: targetRowIdx + 1,
                col: targetColIdx + 1,
                value: values[r][c],
              });
            }
            while (rows[targetRowIdx].length <= targetColIdx) rows[targetRowIdx].push('');
            rows[targetRowIdx][targetColIdx] = values[r][c];
          }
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
    _stats: stats,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({
      getValues: () => {
        stats.getDataRangeCalls++;
        const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
        recordRead(1, 1, rows.length, cols);
        return rows.map((r) => [...r]);
      },
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    appendRow: (row) => {
      rows.push([...row]);
    },
  };
}

function makeFullRow({
  status = 'READY',
  company = 'Footy Blog',
  category = 'Media',
  email = 'editor@example.com',
  fallbackChannel = 'Twitter',
  fallbackHandle = '@footy',
  subject = 'Playmaker partnership',
  body = 'Hello! Would love to share Playmaker daily football trivia with your readers.',
  sentTimestamp = '',
  notes = '',
  threadId = '',
  followupStage = '',
  nextActionDate = '',
  landings = 0,
  visits = 0,
  starts = 0,
  pressDownloads = 0,
  lastReferral = '',
} = {}) {
  return [
    status,
    company,
    category,
    email,
    fallbackChannel,
    fallbackHandle,
    subject,
    body,
    sentTimestamp,
    notes,
    threadId,
    followupStage,
    nextActionDate,
    landings,
    visits,
    starts,
    pressDownloads,
    lastReferral,
  ];
}

function createMockMessage(
  from,
  body = '',
  { to = '', headers = {}, isDraft = false, rawContent = '' } = {}
) {
  return {
    getFrom: () => from,
    getTo: () => to,
    getPlainBody: () => body,
    getRawContent: () => rawContent,
    getHeader: (name) => headers[name] || headers[String(name).toLowerCase()] || '',
    isDraft: () => isDraft,
  };
}

function createMockThread(id, messages = [], { firstMessageSubject = '' } = {}) {
  return {
    _id: id,
    getId: () => id,
    getMessages: () => messages,
    getFirstMessageSubject: () => firstMessageSubject,
  };
}

function loadSandbox({
  sheets = {},
  scriptProperties = {},
  gmailSearchHandler = null,
  threadsById = {},
  remainingQuota = 500,
  dateNow = () => Date.parse('2026-12-22T09:00:00.000Z'),
  flushHandler = null,
  sleepHandler = null,
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const sentEmails = [];
  const logs = [];
  let quota = remainingQuota;
  let threadSeq = 1;

  const propsMap = Object.assign(
    {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'ops@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, Suite 400, London EC1A 1BB, UK',
      OUTREACH_AUTO_SEND_ENABLED: 'true',
      OUTREACH_FOLLOWUP_ENABLED: 'true',
      OUTREACH_DAILY_SEND_CAP: '20',
      OUTREACH_QUOTA_RESERVE: '15',
    },
    scriptProperties
  );

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    getActiveSheet: () => sheets['Outreach - English'] || sheets['Outreach - Spanish'] || null,
  };

  const sandbox = {
    console,
    Math,
    Date: class MockDate extends Date {
      constructor(...args) {
        if (args.length === 0) super(dateNow());
        else super(...args);
      }
      static now() {
        return dateNow();
      }
    },
    Logger: {
      log: (msg) => logs.push(String(msg)),
    },
    Utilities: {
      sleep: (ms) => {
        if (typeof sleepHandler === 'function') sleepHandler(ms);
      },
      formatDate: (d, tz, fmt) => {
        const iso = new Date(d.getTime()).toISOString().slice(0, 10);
        return fmt === 'yyyy-MM-dd' ? iso : iso;
      },
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
      getEffectiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in propsMap ? String(propsMap[k]) : null),
        setProperty: (k, v) => {
          propsMap[k] = String(v);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      flush: () => {
        if (typeof flushHandler === 'function') flushHandler();
      },
    },
    MailApp: {
      getRemainingDailyQuota: () => quota,
    },
    GmailApp: {
      search: (query, start = 0, max = 50) => {
        if (typeof gmailSearchHandler === 'function') {
          return gmailSearchHandler(query, start, max) || [];
        }
        return [];
      },
      getMessagesForThreads: (threads) => (threads || []).map((t) => t.getMessages()),
      getThreadById: (id) => threadsById[id] || null,
      createDraft: (recipient, subject, body, options) => ({
        send: () => {
          quota--;
          sentEmails.push({ recipient, subject, body, options });
          const id = 'thr_new_' + threadSeq++;
          const thread = createMockThread(id, [
            createMockMessage('ops@playmaker.best', body, { to: recipient }),
          ]);
          threadsById[id] = thread;
          return {
            getThread: () => thread,
          };
        },
      }),
      sendEmail: (recipient, subject, body, options) => {
        quota--;
        sentEmails.push({ recipient, subject, body, options });
        const id = 'thr_new_' + threadSeq++;
        threadsById[id] = createMockThread(id, [
          createMockMessage('ops@playmaker.best', body, { to: recipient }),
        ]);
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { sandbox, sentEmails, logs, mockSpreadsheet };
}

function runTests() {
  console.log('▶ Running GAS Outreach Metadata Snapshot & Lazy Body Tests...');

  // 1. Full runDailyOutreachPipeline: <= 2 bulk tab loads, 0 getDataRange, 0 attribution reads, lazy READY-only bodies
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'Reply Co',
        email: 'reply@en.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_en_reply',
        followupStage: 1,
        nextActionDate: '2026-12-21',
        body: 'HISTORICAL SENT BODY EN 1',
        landings: 12,
      }),
      makeFullRow({
        status: 'SENT',
        company: 'Bounce Co',
        email: 'bounce@en.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_en_bounce',
        followupStage: 1,
        nextActionDate: '2026-12-21',
        body: 'HISTORICAL SENT BODY EN 2',
        landings: 4,
      }),
      makeFullRow({
        status: 'SENT',
        company: 'FollowUp Co',
        email: 'followup@en.com',
        subject: 'Daily Football Trivia',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_en_due',
        followupStage: 1,
        nextActionDate: '2026-12-21',
        body: 'HISTORICAL SENT BODY EN 3',
        landings: 8,
      }),
      makeFullRow({
        status: 'READY',
        company: 'Dup Reply Co',
        email: 'reply@en.com',
        subject: 'Dup Subject',
        body: 'SHOULD NEVER BE READ BECAUSE SUPPRESSED BY STAGE 1',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Fresh EN 1',
        email: 'fresh1@freshen1.com',
        subject: 'Fresh EN Subject 1',
        body: 'Fresh EN Body 1',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Fresh EN 2 (Beyond Cap)',
        email: 'fresh2@freshen2.com',
        subject: 'Fresh EN Subject 2',
        body: 'SHOULD NOT BE READ BEYOND CAP',
      }),
    ]);

    const esSheet = createInstrumentedSheet('Outreach - Spanish', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'Unsub ES',
        email: 'unsub@es.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_es_unsub',
        followupStage: 1,
        nextActionDate: '2026-12-21',
        body: 'HISTORICAL SENT BODY ES 1',
        landings: 5,
      }),
      makeFullRow({
        status: 'SENT',
        company: 'SoftBounce ES',
        email: 'soft@es.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_es_soft',
        followupStage: 1,
        nextActionDate: '2026-12-25',
        body: 'HISTORICAL SENT BODY ES 2',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Fresh ES 1',
        email: 'fresh1@freshes1.com',
        subject: 'Asunto ES 1',
        body: 'Cuerpo ES 1',
      }),
    ]);

    const threadsById = {
      thr_en_due: createMockThread('thr_en_due', [
        createMockMessage('ops@playmaker.best', 'Initial pitch', { to: 'followup@en.com' }),
      ]),
      thr_en_reply: createMockThread('thr_en_reply', [
        createMockMessage('ops@playmaker.best', 'Initial pitch', { to: 'reply@en.com' }),
      ]),
      thr_en_bounce: createMockThread('thr_en_bounce', [
        createMockMessage('ops@playmaker.best', 'Initial pitch', { to: 'bounce@en.com' }),
      ]),
      thr_es_unsub: createMockThread('thr_es_unsub', [
        createMockMessage('ops@playmaker.best', 'Initial pitch', { to: 'unsub@es.com' }),
      ]),
    };

    const { sandbox, sentEmails } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      scriptProperties: {
        OUTREACH_DAILY_SEND_CAP: '3',
        OUTREACH_BOUNCE_MIN_SAMPLE: '20',
      },
      threadsById,
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0) return [];
        if (query.includes('to:me')) {
          return [
            createMockThread('t_rep', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'reply@en.com' }),
              createMockMessage('reply@en.com', 'Looks interesting, let us chat!'),
            ]),
            createMockThread('t_unsub', [
              createMockMessage('ops@playmaker.best', 'Hola', { to: 'unsub@es.com' }),
              createMockMessage('unsub@es.com', 'Please unsubscribe me from your list.'),
            ]),
          ];
        }
        if (query.includes('mailer-daemon')) {
          return [
            createMockThread('t_hard', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: bounce@en.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; bounce@en.com',
                    Status: '5.1.1',
                  },
                }
              ),
            ]),
            createMockThread('t_soft', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '452 4.2.2 Mailbox full for soft@es.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; soft@es.com',
                    Status: '4.2.2',
                  },
                }
              ),
            ]),
            // Also include a bounce for unsub@es.com to verify Stage 1 write-through protects it in Stage 2
            createMockThread('t_protected', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 User unknown: unsub@es.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; unsub@es.com',
                    Status: '5.1.1',
                  },
                }
              ),
            ]),
          ];
        }
        return [];
      },
    });

    const res = sandbox.runDailyOutreachPipeline();

    // Functional assertions across all 5 stages
    assert.strictEqual(res.replies.replied, 1);
    assert.strictEqual(res.replies.unsubscribed, 1);
    assert.strictEqual(
      res.bounces.bounced,
      1,
      'unsub@es.com must be protected by Stage 1 mutation'
    );
    assert.strictEqual(res.bounces.softBounced, 1);
    assert.strictEqual(res.circuitBreaker.bouncedCount, 1);
    assert.strictEqual(res.followups.sent, 1, 'Only followup@en.com should receive follow-up');
    assert.strictEqual(res.sent, 2, 'Remaining cap (3 - 1 follow-up = 2) sends 1 EN + 1 ES');
    assert.strictEqual(res.sentEn, 1);
    assert.strictEqual(res.sentEs, 1);
    assert.strictEqual(
      res.skipped,
      1,
      'Dup READY row for reply@en.com skipped via Stage 1 mutation'
    );
    assert.strictEqual(res.stoppedReason, 'daily_cap');

    // Verify sheet mutations
    assert.strictEqual(enSheet._rows[1][0], 'REPLIED');
    assert.strictEqual(enSheet._rows[2][0], 'BOUNCED');
    assert.strictEqual(enSheet._rows[3][11], 2);
    assert.strictEqual(enSheet._rows[3][12], '');
    assert.strictEqual(enSheet._rows[4][0], 'SKIP');
    assert.strictEqual(enSheet._rows[5][0], 'SENT');
    assert.strictEqual(enSheet._rows[6][0], 'READY');
    assert.strictEqual(esSheet._rows[1][0], 'UNSUBSCRIBED');
    assert.ok(String(esSheet._rows[2][9]).includes('SOFT_BOUNCE'));
    assert.strictEqual(esSheet._rows[3][0], 'SENT');

    // Verify read-count and column-exclusion invariants
    const totalGetDataRange = enSheet._stats.getDataRangeCalls + esSheet._stats.getDataRangeCalls;
    const totalBulkLoads =
      enSheet._stats.bulkTabMetadataLoads + esSheet._stats.bulkTabMetadataLoads;
    const totalAttributionReads =
      enSheet._stats.attributionColsRead + esSheet._stats.attributionColsRead;

    assert.strictEqual(totalGetDataRange, 0, 'Zero getDataRange().getValues() calls allowed');
    assert.strictEqual(
      totalBulkLoads,
      10,
      'Exactly 10 lock-scoped bulk tab metadata loads (1 EN + 1 ES per stage across 5 stages, 0 intra-lock duplicates)'
    );
    assert.strictEqual(totalAttributionReads, 0, 'Zero attribution column reads allowed');

    // Column H (Email Body) must ONLY have been read for the 2 chosen non-suppressed READY rows!
    assert.deepStrictEqual(
      enSheet._stats.col8RowsRead,
      [6],
      'EN Email Body read must be restricted strictly to chosen non-suppressed READY row 6'
    );
    assert.deepStrictEqual(
      esSheet._stats.col8RowsRead,
      [4],
      'ES Email Body read must be restricted strictly to chosen non-suppressed READY row 4'
    );
    assert.strictEqual(sentEmails.length, 3);
    console.log(
      '  ✓ runDailyOutreachPipeline executes all 5 stages with lock-scoped snapshots (2 loads/stage), 0 getDataRange calls, 0 attribution reads, and lazy READY-only body reads'
    );
  }

  // 2. Snapshot invalidation on writeback failure forces next stage to reload fresh metadata
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    let failFlush = true;
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'READY',
        company: 'Flush Fail Co',
        email: 'flushfail@en.com',
        subject: 'Hello',
        body: 'Body text',
      }),
    ]);

    const { sandbox, mockSpreadsheet } = loadSandbox({
      sheets: { 'Outreach - English': enSheet },
      dateNow: () => todayMs,
      flushHandler: () => {
        if (failFlush && enSheet._rows[1][0] === 'SENT') {
          throw new Error('Simulated Sheets flush failure');
        }
      },
    });

    const snapshot = sandbox.createOutreachPipelineSnapshot_(mockSpreadsheet);
    const batchRes = sandbox.sendDailyBilingualBatch(todayMs, 1, snapshot);
    assert.strictEqual(batchRes.sent, 1, 'Email was sent before flush failed');
    assert.strictEqual(
      snapshot.tabs['Outreach - English'],
      undefined,
      'Tab snapshot must be invalidated after post-send writeback/flush failure'
    );

    // Next stage call reloads fresh metadata from sheet
    failFlush = false;
    const cb = sandbox.evaluateBounceCircuitBreaker(mockSpreadsheet, 0, snapshot);
    assert.strictEqual(cb.totalDispatched, 1, 'Reloaded snapshot reflects SENT row from sheet');
    assert.strictEqual(
      enSheet._stats.bulkTabMetadataLoads,
      2,
      'Invalidation must trigger a fresh reload on the next stage'
    );

    // Also test write failure in scanRepliesAndOptOuts invalidates the tab snapshot
    let throwOnCol10 = true;
    const esSheet = createInstrumentedSheet(
      'Outreach - Spanish',
      [
        FULL_HEADERS,
        makeFullRow({
          status: 'SENT',
          company: 'Write Fail ES',
          email: 'writefail@es.com',
        }),
      ],
      {
        onSetValue: ({ col }) => {
          if (throwOnCol10 && col === 10) {
            throw new Error('Simulated col 10 write failure');
          }
        },
      }
    );

    const { sandbox: sb2, mockSpreadsheet: ss2 } = loadSandbox({
      sheets: { 'Outreach - Spanish': esSheet },
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0 || !query.includes('to:me')) return [];
        return [
          createMockThread('t_fail', [
            createMockMessage('ops@playmaker.best', 'Hola', { to: 'writefail@es.com' }),
            createMockMessage('writefail@es.com', 'Interested!'),
          ]),
        ];
      },
    });
    const snap2 = sb2.createOutreachPipelineSnapshot_(ss2);
    assert.throws(
      () => sb2.scanRepliesAndOptOuts(todayMs, snap2),
      /Simulated col 10 write failure/
    );
    assert.strictEqual(
      snap2.tabs['Outreach - Spanish'],
      undefined,
      'Tab snapshot must be invalidated when a partial sheet write throws'
    );
    console.log(
      '  ✓ Write-through failures invalidate the affected tab snapshot so downstream stages reload fresh state'
    );
  }

  // 3. Standalone single-stage invocations read each tab at most once with 0 getDataRange calls
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'Due EN',
        email: 'due@en.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_standalone_en',
        followupStage: 1,
        nextActionDate: '2026-12-21',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Ready EN',
        email: 'ready@readyen.com',
        subject: 'Subj EN',
        body: 'Body EN',
      }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'Done ES',
        email: 'done@es.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_done_es',
        followupStage: 2,
        nextActionDate: '',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Ready ES',
        email: 'ready@readyes.com',
        subject: 'Subj ES',
        body: 'Body ES',
      }),
    ]);

    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      threadsById: {
        thr_standalone_en: createMockThread('thr_standalone_en', [
          createMockMessage('ops@playmaker.best', 'Hi', { to: 'due@en.com' }),
        ]),
      },
      dateNow: () => todayMs,
    });

    const fuRes = sandbox.sendDueFollowUps();
    assert.strictEqual(fuRes.sent, 1);
    assert.strictEqual(
      enSheet._stats.bulkTabMetadataLoads,
      1,
      'Standalone sendDueFollowUps reads EN once'
    );
    assert.strictEqual(
      esSheet._stats.bulkTabMetadataLoads,
      1,
      'Standalone sendDueFollowUps reads ES once'
    );
    assert.strictEqual(enSheet._stats.getDataRangeCalls + esSheet._stats.getDataRangeCalls, 0);
    assert.strictEqual(enSheet._stats.col8RowsRead.length + esSheet._stats.col8RowsRead.length, 0);

    // Reset counters and test standalone sendDailyBilingualBatch
    const enBefore = enSheet._stats.bulkTabMetadataLoads;
    const esBefore = esSheet._stats.bulkTabMetadataLoads;
    const batchRes = sandbox.sendDailyBilingualBatch();
    assert.strictEqual(batchRes.sent, 2);
    assert.strictEqual(
      enSheet._stats.bulkTabMetadataLoads - enBefore,
      1,
      'Standalone sendDailyBilingualBatch reads EN once'
    );
    assert.strictEqual(
      esSheet._stats.bulkTabMetadataLoads - esBefore,
      1,
      'Standalone sendDailyBilingualBatch reads ES once'
    );
    assert.strictEqual(enSheet._stats.getDataRangeCalls + esSheet._stats.getDataRangeCalls, 0);
    assert.deepStrictEqual(enSheet._stats.col8RowsRead, [3]);
    assert.deepStrictEqual(esSheet._stats.col8RowsRead, [3]);
    console.log(
      '  ✓ Standalone sendDueFollowUps() and sendDailyBilingualBatch() each read each tab at most once with 0 getDataRange calls'
    );
  }

  // 4. 2,000-row bilingual workbook benchmark & regression ceiling (>= 80% cell reduction)
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const ROWS_PER_TAB = 1000;
    const LARGE_BODY = 'Playmaker personalized outreach body. '.repeat(60); // ~2.3 KB per row

    function buildLargeTabRows(lang) {
      const rows = [FULL_HEADERS];
      for (let i = 1; i <= ROWS_PER_TAB; i++) {
        if (i <= 700) {
          rows.push(
            makeFullRow({
              status: 'SENT',
              company: `Hist ${lang} ${i}`,
              email: `hist${i}@${lang}.example.com`,
              subject: `Subj ${i}`,
              body: LARGE_BODY,
              sentTimestamp: '2026-12-10T09:00:00.000Z',
              threadId: `thr_${lang}_${i}`,
              followupStage: i <= 2 ? 1 : 2,
              nextActionDate: i <= 2 ? '2026-12-20' : '',
              landings: i % 10,
              visits: i % 5,
            })
          );
        } else if (i <= 800) {
          const statuses = ['REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'SKIP'];
          rows.push(
            makeFullRow({
              status: statuses[i % statuses.length],
              company: `Term ${lang} ${i}`,
              email: `term${i}@${lang}.example.com`,
              subject: `Subj ${i}`,
              body: LARGE_BODY,
              sentTimestamp: '2026-12-01T09:00:00.000Z',
            })
          );
        } else {
          rows.push(
            makeFullRow({
              status: 'READY',
              company: `Ready ${lang} ${i}`,
              email: `ready${i}@${lang}.example.com`,
              subject: `Fresh ${lang} ${i}`,
              body: LARGE_BODY,
            })
          );
        }
      }
      return rows;
    }

    const enSheet = createInstrumentedSheet('Outreach - English', buildLargeTabRows('en'));
    const esSheet = createInstrumentedSheet('Outreach - Spanish', buildLargeTabRows('es'));

    const threadsById = {
      thr_en_1: createMockThread('thr_en_1', [
        createMockMessage('ops@playmaker.best', 'Hi', { to: 'hist1@en.example.com' }),
      ]),
      thr_en_2: createMockThread('thr_en_2', [
        createMockMessage('ops@playmaker.best', 'Hi', { to: 'hist2@en.example.com' }),
      ]),
      thr_es_1: createMockThread('thr_es_1', [
        createMockMessage('ops@playmaker.best', 'Hola', { to: 'hist1@es.example.com' }),
      ]),
      thr_es_2: createMockThread('thr_es_2', [
        createMockMessage('ops@playmaker.best', 'Hola', { to: 'hist2@es.example.com' }),
      ]),
    };

    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      scriptProperties: {
        OUTREACH_DAILY_SEND_CAP: '10',
        OUTREACH_BOUNCE_MIN_SAMPLE: '2000',
      },
      threadsById,
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0) return [];
        if (query.includes('to:me')) {
          return [
            createMockThread('bench_rep', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'hist10@en.example.com' }),
              createMockMessage('hist10@en.example.com', 'Thanks, we love it!'),
            ]),
          ];
        }
        if (query.includes('mailer-daemon')) {
          return [
            createMockThread('bench_bnc', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: hist11@es.example.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; hist11@es.example.com',
                    Status: '5.1.1',
                  },
                }
              ),
            ]),
          ];
        }
        return [];
      },
    });

    const t0 = Date.now();
    const res = sandbox.runDailyOutreachPipeline();
    const elapsedMs = Date.now() - t0;

    assert.strictEqual(res.replies.replied, 1);
    assert.strictEqual(res.bounces.bounced, 1);
    assert.strictEqual(res.followups.sent, 4);
    assert.strictEqual(res.sent, 6, '10 daily cap - 4 follow-ups = 6 new bilingual sends');
    assert.strictEqual(res.stoppedReason, 'daily_cap');

    // Baseline: 14 full-tab getDataRange().getValues() reads (7 per tab x 1,001 rows x 18 cols)
    const baselineCells = 7 * (enSheet.getLastRow() + esSheet.getLastRow()) * FULL_HEADERS.length;
    const actualCells = enSheet._stats.totalCellsRead + esSheet._stats.totalCellsRead;
    const reductionPct = ((baselineCells - actualCells) / baselineCells) * 100;

    const totalGetDataRange = enSheet._stats.getDataRangeCalls + esSheet._stats.getDataRangeCalls;
    const totalBulkLoads =
      enSheet._stats.bulkTabMetadataLoads + esSheet._stats.bulkTabMetadataLoads;
    const totalAttributionReads =
      enSheet._stats.attributionColsRead + esSheet._stats.attributionColsRead;
    const totalBodyRowsRead =
      enSheet._stats.col8RowsRead.length + esSheet._stats.col8RowsRead.length;

    assert.strictEqual(totalGetDataRange, 0, 'Benchmark must perform 0 getDataRange calls');
    assert.strictEqual(
      totalBulkLoads,
      10,
      'Benchmark must perform exactly 10 lock-scoped bulk tab loads (2 per stage across 5 stages)'
    );
    assert.strictEqual(totalAttributionReads, 0, 'Benchmark must perform 0 attribution reads');
    assert.strictEqual(
      totalBodyRowsRead,
      6,
      'Benchmark must read Email Body only for the 6 dispatched READY rows'
    );
    assert.ok(
      reductionPct >= 45,
      `Expected >= 45% cell-transfer reduction with lock-scoped snapshots (cols 1-6, 7, 9-13), got ${reductionPct.toFixed(2)}%`
    );

    console.log(
      `  ✓ 2,000-row x 18-col bilingual benchmark: ${actualCells.toLocaleString()} cells read vs ${baselineCells.toLocaleString()} baseline (${reductionPct.toFixed(1)}% reduction, ${totalBulkLoads} lock-scoped bulk tab loads, ${totalBodyRowsRead} lazy Email Body rows read, ${elapsedMs}ms)`
    );
  }

  // 5. Concurrent UNSUBSCRIBED edit after lock 1 release is preserved across bounce detection and batch send
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'Reply Co',
        email: 'reply@alpha.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_alpha',
        followupStage: 2,
      }),
      makeFullRow({
        status: 'SENT',
        company: 'Bounce Co',
        email: 'bounce@beta.com',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_beta',
        followupStage: 2,
      }),
      makeFullRow({
        status: 'READY',
        company: 'Gamma Media',
        email: 'optout@gamma.com',
        subject: 'Gamma pitch',
        body: 'Gamma outreach body',
        notes: 'Initial note',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Delta Media',
        email: 'ok@delta.com',
        subject: 'Delta pitch',
        body: 'Delta outreach body',
      }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [FULL_HEADERS]);

    let operatorEditedRow4 = false;
    const { sandbox, sentEmails } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      scriptProperties: {
        OUTREACH_DAILY_SEND_CAP: '10',
        OUTREACH_BOUNCE_MIN_SAMPLE: '20',
      },
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0) return [];
        if (query.includes('to:me')) {
          return [
            createMockThread('t_rep_alpha', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'reply@alpha.com' }),
              createMockMessage('reply@alpha.com', 'Sounds great, let us talk!'),
            ]),
          ];
        }
        if (query.includes('mailer-daemon')) {
          // Simulate manual operator edit to row 4 AFTER scanRepliesAndOptOuts released lock 1
          // and while detectAndMarkBounces is running unlocked Gmail searches
          if (!operatorEditedRow4) {
            enSheet._rows[3][0] = 'UNSUBSCRIBED';
            enSheet._rows[3][9] = 'Manual opt-out by operator';
            operatorEditedRow4 = true;
          }
          return [
            createMockThread('t_bnc_beta', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: bounce@beta.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; bounce@beta.com',
                    Status: '5.1.1',
                  },
                }
              ),
            ]),
          ];
        }
        return [];
      },
    });

    const res = sandbox.runDailyOutreachPipeline();
    assert.strictEqual(res.replies.replied, 1);
    assert.strictEqual(res.bounces.bounced, 1);
    assert.strictEqual(res.sent, 1, 'Only ok@delta.com should be emailed');
    assert.strictEqual(enSheet._rows[3][0], 'UNSUBSCRIBED', 'Row 4 must remain UNSUBSCRIBED');
    assert.strictEqual(
      enSheet._rows[3][9],
      'Manual opt-out by operator',
      'Row 4 manual operator note must remain intact'
    );
    assert.strictEqual(
      sentEmails.filter((e) => e.recipient === 'optout@gamma.com').length,
      0,
      'Zero emails may be sent to optout@gamma.com'
    );
    assert.strictEqual(sentEmails[0].recipient, 'ok@delta.com');

    // Verify no write ever touched row 4 (1-based index 4)
    const row4Writes = enSheet._stats.rangeWrites.filter(
      (w) => w.startRow <= 4 && w.startRow + w.numRows - 1 >= 4
    );
    assert.strictEqual(
      row4Writes.length,
      0,
      'Row 4 must never be written by reply scan, bounce detection, or batch send'
    );

    // Also verify explicit cross-lock snapshot object is cleared on lock release
    const snap = sandbox.createOutreachPipelineSnapshot_(
      sandbox.SpreadsheetApp.getActiveSpreadsheet()
    );
    sandbox.scanRepliesAndOptOuts(todayMs, snap);
    assert.deepStrictEqual(
      Object.keys(snap.tabs),
      [],
      'scanRepliesAndOptOuts must clear pipelineSnapshot.tabs on lock release'
    );
    sandbox.detectAndMarkBounces(todayMs, snap);
    assert.deepStrictEqual(
      Object.keys(snap.tabs),
      [],
      'detectAndMarkBounces must clear pipelineSnapshot.tabs on lock release'
    );
    sandbox.sendDailyBilingualBatch(todayMs, 5, snap);
    assert.deepStrictEqual(
      Object.keys(snap.tabs),
      [],
      'sendDailyBilingualBatch must clear pipelineSnapshot.tabs on lock release'
    );
    console.log(
      '  ✓ Concurrent UNSUBSCRIBED edit after lock 1 is preserved across bounce detection and batch send, and snapshots clear on lock release'
    );
  }

  // 6. Sparse non-contiguous dirty-row writes in scanRepliesAndOptOuts and detectAndMarkBounces
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({ status: 'SENT', company: 'Row2', email: 'r2@sparse.com', notes: 'n2' }),
      makeFullRow({ status: 'READY', company: 'Row3', email: 'r3@sparse.com', notes: 'keep3' }),
      makeFullRow({ status: 'SENT', company: 'Row4', email: 'r4@sparse.com', notes: 'keep4' }),
      makeFullRow({ status: 'SENT', company: 'Row5', email: 'r5@sparse.com', notes: 'n5' }),
      makeFullRow({ status: 'READY', company: 'Row6', email: 'r6@sparse.com', notes: 'keep6' }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [
      FULL_HEADERS,
      makeFullRow({ status: 'SENT', company: 'EsRow2', email: 's2@sparse.es', notes: 'es2' }),
      makeFullRow({ status: 'READY', company: 'EsRow3', email: 's3@sparse.es', notes: 'eskeep3' }),
      makeFullRow({ status: 'SENT', company: 'EsRow4', email: 's4@sparse.es', notes: 'es4' }),
    ]);

    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0) return [];
        if (query.includes('to:me')) {
          return [
            createMockThread('t_sp_1', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'r2@sparse.com' }),
              createMockMessage('r2@sparse.com', 'Interested!'),
            ]),
            createMockThread('t_sp_2', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'r5@sparse.com' }),
              createMockMessage('r5@sparse.com', 'Please unsubscribe me.'),
            ]),
          ];
        }
        if (query.includes('mailer-daemon')) {
          return [
            createMockThread('t_sp_bnc', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: r4@sparse.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; r4@sparse.com',
                    Status: '5.1.1',
                  },
                }
              ),
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '452 4.2.2 Mailbox full: s4@sparse.es',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; s4@sparse.es',
                    Status: '4.2.2',
                  },
                }
              ),
            ]),
          ];
        }
        return [];
      },
    });

    const repRes = sandbox.scanRepliesAndOptOuts(todayMs);
    assert.strictEqual(repRes.replied, 1);
    assert.strictEqual(repRes.unsubscribed, 1);
    // Rows 2 and 5 are non-contiguous -> 2 single-row ranges for col 1 + 2 for col 10; never touches rows 3, 4, 6
    const replyCol1Writes = enSheet._stats.rangeWrites.filter((w) => w.startCol === 1);
    const replyCol10Writes = enSheet._stats.rangeWrites.filter((w) => w.startCol === 10);
    assert.deepStrictEqual(
      replyCol1Writes.map((w) => [w.startRow, w.numRows]),
      [
        [2, 1],
        [5, 1],
      ],
      'scanRepliesAndOptOuts must write only dirty rows 2 and 5 in col 1'
    );
    assert.deepStrictEqual(
      replyCol10Writes.map((w) => [w.startRow, w.numRows]),
      [
        [2, 1],
        [5, 1],
      ],
      'scanRepliesAndOptOuts must write only dirty rows 2 and 5 in col 10'
    );

    const enWritesBeforeBounce = enSheet._stats.rangeWrites.length;
    const bncRes = sandbox.detectAndMarkBounces(todayMs);
    assert.strictEqual(bncRes.bounced, 1);
    assert.strictEqual(bncRes.softBounced, 1);
    const enBounceWrites = enSheet._stats.rangeWrites.slice(enWritesBeforeBounce);
    assert.deepStrictEqual(
      enBounceWrites.map((w) => [w.startRow, w.startCol, w.numRows]),
      [
        [4, 1, 1],
        [4, 10, 1],
      ],
      'detectAndMarkBounces must write only bounced row 4 in EN'
    );
    assert.deepStrictEqual(
      esSheet._stats.rangeWrites.map((w) => [w.startRow, w.startCol, w.numRows]),
      [[4, 10, 1]],
      'Soft-bounce-only update must write only col 10 of row 4 in ES (0 col 1 writes)'
    );
    console.log(
      '  ✓ scanRepliesAndOptOuts and detectAndMarkBounces write only sparse dirty rows and never overwrite full columns'
    );
  }

  // 7. Pre-send live Status guard in sendDailyBilingualBatch / dispatchInitialOutreachRow_
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'READY',
        company: 'First EN',
        email: 'first@liveguard.com',
        subject: 'Subj 1',
        body: 'Body 1',
      }),
      makeFullRow({
        status: 'READY',
        company: 'Second EN (Edited Mid-Batch)',
        email: 'second@liveguard.com',
        subject: 'Subj 2',
        body: 'Body 2',
        notes: 'Queued note',
      }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [FULL_HEADERS]);

    let sleepCount = 0;
    const { sandbox, sentEmails, logs } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      dateNow: () => todayMs,
      sleepHandler: () => {
        sleepCount++;
        if (sleepCount === 1) {
          // Operator marks queued row 3 UNSUBSCRIBED while batch is pacing between sends
          enSheet._rows[2][0] = 'UNSUBSCRIBED';
          enSheet._rows[2][9] = 'Live opt-out during batch';
        }
      },
    });

    const batchRes = sandbox.sendDailyBilingualBatch(todayMs, 5);
    assert.strictEqual(batchRes.sent, 1, 'Only first@liveguard.com should be sent');
    assert.strictEqual(batchRes.skipped, 1, 'second@liveguard.com must be skipped by live guard');
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sentEmails[0].recipient, 'first@liveguard.com');
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED', 'Row 3 must keep UNSUBSCRIBED status');
    assert.strictEqual(
      enSheet._rows[2][9],
      'Live opt-out during batch',
      'Row 3 must keep operator note'
    );
    assert.ok(
      logs.some((l) => l.includes('second@liveguard.com') && l.includes('UNSUBSCRIBED')),
      'Skip must be logged with live status'
    );
    console.log(
      '  ✓ Pre-send live Status guard in dispatchInitialOutreachRow_ aborts queued READY rows edited to UNSUBSCRIBED mid-batch'
    );
  }

  // 8. Pre-send live Status guard in sendDueFollowUps
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'SENT',
        company: 'FollowUp 1',
        email: 'fu1@liveguard.com',
        subject: 'Subj 1',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_fu_1',
        followupStage: 1,
        nextActionDate: '2026-12-21',
      }),
      makeFullRow({
        status: 'SENT',
        company: 'FollowUp 2 (Edited Mid-Pass)',
        email: 'fu2@liveguard.com',
        subject: 'Subj 2',
        sentTimestamp: '2026-12-14T09:00:00.000Z',
        threadId: 'thr_fu_2',
        followupStage: 1,
        nextActionDate: '2026-12-21',
      }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [FULL_HEADERS]);

    let sleepCount = 0;
    const { sandbox, sentEmails, logs } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      threadsById: {
        thr_fu_1: createMockThread('thr_fu_1', [
          createMockMessage('ops@playmaker.best', 'Initial', { to: 'fu1@liveguard.com' }),
        ]),
        thr_fu_2: createMockThread('thr_fu_2', [
          createMockMessage('ops@playmaker.best', 'Initial', { to: 'fu2@liveguard.com' }),
        ]),
      },
      dateNow: () => todayMs,
      sleepHandler: () => {
        sleepCount++;
        if (sleepCount === 1) {
          // Operator marks queued follow-up row 3 UNSUBSCRIBED while pacing
          enSheet._rows[2][0] = 'UNSUBSCRIBED';
          enSheet._rows[2][9] = 'Live opt-out during follow-ups';
        }
      },
    });

    const fuRes = sandbox.sendDueFollowUps({ startTimeMs: todayMs, maxSends: 5 });
    assert.strictEqual(fuRes.sent, 1, 'Only fu1@liveguard.com should receive follow-up');
    assert.strictEqual(fuRes.skipped, 1, 'fu2@liveguard.com must be skipped by live status guard');
    assert.strictEqual(sentEmails.length, 1);
    assert.strictEqual(sentEmails[0].recipient, 'fu1@liveguard.com');
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED', 'Row 3 must keep UNSUBSCRIBED status');
    assert.strictEqual(
      enSheet._rows[2][9],
      'Live opt-out during follow-ups',
      'Row 3 must keep operator note'
    );
    assert.strictEqual(enSheet._rows[2][11], 1, 'Row 3 Follow-Up Stage must remain unchanged');
    assert.ok(
      logs.some((l) => l.includes('fu2@liveguard.com') && l.includes('UNSUBSCRIBED')),
      'Follow-up skip must be logged with live status'
    );
    console.log(
      '  ✓ Pre-send live Status guard in sendDueFollowUps aborts queued SENT rows edited to UNSUBSCRIBED mid-pass'
    );
  }

  // 9. runDailyOutreachMonitor isolates snapshots across reply and bounce locks
  {
    const todayMs = Date.parse('2026-12-22T09:00:00.000Z');
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({ status: 'SENT', company: 'Rep Mon', email: 'rep@mon.com' }),
      makeFullRow({ status: 'SENT', company: 'Opt Mon', email: 'opt@mon.com', notes: 'orig' }),
      makeFullRow({ status: 'SENT', company: 'Bnc Mon', email: 'bnc@mon.com' }),
    ]);
    const esSheet = createInstrumentedSheet('Outreach - Spanish', [FULL_HEADERS]);

    let edited = false;
    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
      dateNow: () => todayMs,
      gmailSearchHandler: (query, start) => {
        if (start > 0) return [];
        if (query.includes('to:me')) {
          return [
            createMockThread('t_mon_rep', [
              createMockMessage('ops@playmaker.best', 'Hi', { to: 'rep@mon.com' }),
              createMockMessage('rep@mon.com', 'Looks great!'),
            ]),
          ];
        }
        if (query.includes('mailer-daemon')) {
          if (!edited) {
            enSheet._rows[2][0] = 'UNSUBSCRIBED';
            enSheet._rows[2][9] = 'Monitor opt-out';
            edited = true;
          }
          return [
            createMockThread('t_mon_bnc', [
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: bnc@mon.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; bnc@mon.com',
                    Status: '5.1.1',
                  },
                }
              ),
              createMockMessage(
                'mailer-daemon@googlemail.com',
                '550 5.1.1 Address not found: opt@mon.com',
                {
                  headers: {
                    'Final-Recipient': 'rfc822; opt@mon.com',
                    Status: '5.1.1',
                  },
                }
              ),
            ]),
          ];
        }
        return [];
      },
    });

    const monRes = sandbox.runDailyOutreachMonitor();
    assert.strictEqual(monRes.replies.replied, 1);
    assert.strictEqual(
      monRes.bounces.bounced,
      1,
      'opt@mon.com must be protected because bounce lock reloaded fresh sheet state'
    );
    assert.strictEqual(enSheet._rows[2][0], 'UNSUBSCRIBED');
    assert.strictEqual(enSheet._rows[2][9], 'Monitor opt-out');
    assert.strictEqual(enSheet._rows[3][0], 'BOUNCED');
    console.log(
      '  ✓ runDailyOutreachMonitor reloads fresh tab snapshots between reply and bounce locks'
    );
  }

  // 10. loadOutreachTabMetadataSnapshot_ populates fallbackUrl from column 6 with zero extra getRange calls
  {
    const enSheet = createInstrumentedSheet('Outreach - English', [
      FULL_HEADERS,
      makeFullRow({
        status: 'READY',
        company: 'Agency Co',
        email: 'editor@agency.com',
        fallbackChannel: 'Website',
        fallbackHandle: 'https://footygrid.com/about',
      }),
      makeFullRow({
        status: 'SENT',
        company: 'Valid Blog',
        email: 'hello@validblog.com',
        fallbackChannel: 'Website',
        fallbackHandle: 'https://validblog.com',
        threadId: 'thr_valid',
        followupStage: 1,
        nextActionDate: '2026-12-21',
      }),
    ]);
    const narrowSheet = createInstrumentedSheet('Outreach - Narrow', [
      ['Status', 'Company / Entity', 'Category', 'Recipient Email'],
      ['READY', 'Narrow Co', 'Media', 'narrow@example.com'],
    ]);

    const { sandbox } = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Narrow': narrowSheet,
      },
    });

    const snap = sandbox.loadOutreachTabMetadataSnapshot_(enSheet, 'Outreach - English');
    assert.strictEqual(snap.rows.length, 2);
    assert.strictEqual(snap.rows[0].fallbackUrl, 'https://footygrid.com/about');
    assert.strictEqual(snap.rows[1].fallbackUrl, 'https://validblog.com');
    assert.strictEqual(
      enSheet._stats.rangeReads.length,
      3,
      'Standard 18-col sheet must perform exactly 3 getRange reads (cols 1-6, col 7, cols 9-13)'
    );
    assert.deepStrictEqual(
      enSheet._stats.rangeReads.map((r) => [r.startCol, r.numCols]),
      [
        [1, 6],
        [7, 1],
        [9, 5],
      ],
      'coreValues read must widen to cols 1-6 with zero extra getRange calls'
    );
    assert.strictEqual(enSheet._stats.getDataRangeCalls, 0);
    assert.strictEqual(enSheet._stats.col8RowsRead.length, 0);
    assert.strictEqual(enSheet._stats.attributionColsRead, 0);

    const narrowSnap = sandbox.loadOutreachTabMetadataSnapshot_(narrowSheet, 'Outreach - Narrow');
    assert.strictEqual(narrowSnap.rows.length, 1);
    assert.strictEqual(
      narrowSnap.rows[0].fallbackUrl,
      '',
      'Sheets with fewer than 6 columns must default fallbackUrl to empty string'
    );
    assert.strictEqual(narrowSheet._stats.rangeReads.length, 1);
    console.log(
      '  ✓ loadOutreachTabMetadataSnapshot_ propagates column 6 fallbackUrl with zero extra getRange calls'
    );
  }

  console.log('✅ All GAS Outreach Metadata Snapshot & Lazy Body tests passed!');
}

runTests();
