/**
 * Unit tests for GAS health/diagnostics/maintenance endpoints and Outreach health + pre-send blocklist gate.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadGasScript(relPath, extraGlobals = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Map,
    Set,
    Logger: { log: () => {} },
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
    ...extraGlobals,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: relPath });
  return sandbox;
}

function makeMockSheet(name, rows) {
  const data = rows.map((r) => [...r]);
  return {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getRange: (r, c, numRows = 1, numCols = 1) => ({
      getValues: () =>
        data.slice(r - 1, r - 1 + numRows).map((row) => row.slice(c - 1, c - 1 + numCols)),
      getValue: () => (data[r - 1] ? data[r - 1][c - 1] : ''),
    }),
  };
}

function runTests() {
  console.log('Running GAS health/maintenance & Outreach pre-send blocklist tests...');

  // 1. Playmaker GAS health, diagnostics, ensure_triggers, run_maintenance
  {
    const installedTriggers = ['runOutreachAttributionRollup'];
    const cacheStore = new Map();
    const eventsSheet = makeMockSheet('Events', [
      ['Timestamp', 'Event', 'URL'],
      ['2026-12-30', 'game_win', 'https://playmaker.best'],
    ]);
    const reviewSheet = makeMockSheet('Puzzle Review', [['Timestamp', 'Game ID']]);
    const varReviewsSheet = makeMockSheet('VAR Reviews', [
      ['Timestamp', 'Game ID', 'Verdict', 'Reason'],
      ['2026-12-30', 'anyone_but', 'upheld', 'valid'],
    ]);
    const openChallengesSheet = makeMockSheet('Open_Challenges', [
      ['Challenge ID', 'Game ID', 'Creator'],
      ['ch-1', 'footy_grid', 'alice'],
    ]);
    const openChallengeEntriesSheet = makeMockSheet('Open_Challenge_Entries', [
      ['Challenge ID', 'Participant ID', 'Player Name', 'Score'],
      ['ch-1', 'p-1', 'Alice', 90],
      ['ch-1', 'p-2', 'Bob', 80],
    ]);
    const dailyLeaderboardSheet = makeMockSheet('Daily_Leaderboard_Entries', [
      [
        'UTC Date',
        'Participant ID',
        'Player Name',
        'Game ID',
        'Raw Score',
        'Max Score',
        'Normalized Points',
        'Updated At',
      ],
      ['2026-12-30', 'p-1', 'Alice', 'footy_grid', 9, 9, 100, '2026-12-30T10:00:00Z'],
      ['2026-12-30', 'p-2', 'Bob', 'footy_grid', 8, 9, 89, '2026-12-30T10:05:00Z'],
      ['2026-12-30', 'p-3', 'Cara', 'teammates', 10, 10, 100, '2026-12-30T10:10:00Z'],
    ]);
    const allTimeLeaderboardSheet = makeMockSheet('AllTime_Leaderboard_Totals', [
      [
        'Participant ID',
        'Player Name',
        'Total Points',
        'Games Completed',
        'Days Played',
        'Last Played UTC Date',
        'Updated At',
      ],
      ['p-1', 'Alice', 500, 5, 3, '2026-12-30', '2026-12-30T10:00:00Z'],
    ]);
    const privateLeaguesSheet = makeMockSheet('Private_Leagues', [
      ['League Code', 'League Name', 'Owner ID', 'Created At', 'Status'],
      ['ABC123', 'Sunday XI', 'p-1', '2026-12-20T00:00:00Z', 'active'],
    ]);
    const privateLeagueMembersSheet = makeMockSheet('Private_League_Members', [
      ['League Code', 'Participant ID', 'Player Name', 'Joined At'],
      ['ABC123', 'p-1', 'Alice', '2026-12-20T00:00:00Z'],
      ['ABC123', 'p-2', 'Bob', '2026-12-21T00:00:00Z'],
    ]);
    const sheetsByName = {
      Events: eventsSheet,
      'Puzzle Review': reviewSheet,
      'VAR Reviews': varReviewsSheet,
      Open_Challenges: openChallengesSheet,
      Open_Challenge_Entries: openChallengeEntriesSheet,
      Daily_Leaderboard_Entries: dailyLeaderboardSheet,
      AllTime_Leaderboard_Totals: allTimeLeaderboardSheet,
      Private_Leagues: privateLeaguesSheet,
      Private_League_Members: privateLeagueMembersSheet,
    };

    const gas = loadGasScript('google-apps-script.js', {
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
          put: (k, v) => cacheStore.set(k, String(v)),
          remove: (k) => cacheStore.delete(k),
        }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => {
            if (k === 'ADMIN_API_TOKEN') return 'test-admin-secret';
            if (k === 'GEMINI_API_KEY') return 'test-gemini-key';
            return null;
          },
          setProperty: () => {},
        }),
      },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ({
          getSheetByName: (name) => sheetsByName[name] || null,
        }),
      },
      ScriptApp: {
        getProjectTriggers: () => installedTriggers.map((fn) => ({ getHandlerFunction: () => fn })),
        newTrigger: (fn) => ({
          timeBased: () => ({
            everyMinutes: () => ({ create: () => installedTriggers.push(fn) }),
            everyHours: () => ({ create: () => installedTriggers.push(fn) }),
            everyDays: () => ({
              atHour: () => ({ create: () => installedTriggers.push(fn) }),
            }),
            onWeekDay: () => ({
              atHour: () => ({ create: () => installedTriggers.push(fn) }),
            }),
          }),
        }),
      },
      Utilities: {
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        Charset: { UTF_8: 'UTF_8' },
        computeDigest: () => [1, 2, 3, 4],
      },
    });

    // 1a. GET ?action=health
    const healthOut = JSON.parse(gas.doGet({ parameter: { action: 'health' } }).getContent());
    assert.strictEqual(healthOut.status, 'ok');
    assert.strictEqual(healthOut.ok, true);
    assert.strictEqual(healthOut.service, 'playmaker-gas');
    assert.strictEqual(healthOut.cacheHealthy, true);
    assert.strictEqual(healthOut.varKeyOutageCached, false);

    // 1b. Unauthorized POST diagnostics/ensure_triggers/run_maintenance
    for (const type of ['diagnostics', 'ensure_triggers', 'run_maintenance']) {
      const unauth = JSON.parse(
        gas
          .doPost({ postData: { contents: JSON.stringify({ type, adminToken: 'wrong' }) } })
          .getContent()
      );
      assert.strictEqual(unauth.status, 'error', `${type} must reject invalid adminToken`);
    }

    // 1c. Authorized POST diagnostics (canonical sheet names + missing tab fallback)
    const diag = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'diagnostics', adminToken: 'test-admin-secret' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(diag.status, 'success');
    assert.strictEqual(diag.ok, true);
    assert.strictEqual(diag.sheets.Daily_Leaderboard, undefined);
    assert.deepStrictEqual(diag.sheets.Events, { exists: true, rows: 2, cols: 3 });
    assert.deepStrictEqual(diag.sheets['Puzzle Review'], { exists: true, rows: 1, cols: 2 });
    assert.deepStrictEqual(diag.sheets['VAR Reviews'], { exists: true, rows: 2, cols: 4 });
    assert.deepStrictEqual(diag.sheets.Open_Challenges, { exists: true, rows: 2, cols: 3 });
    assert.deepStrictEqual(diag.sheets.Open_Challenge_Entries, { exists: true, rows: 3, cols: 4 });
    assert.deepStrictEqual(diag.sheets.Daily_Leaderboard_Entries, {
      exists: true,
      rows: 4,
      cols: 8,
    });
    assert.deepStrictEqual(diag.sheets.AllTime_Leaderboard_Totals, {
      exists: true,
      rows: 2,
      cols: 7,
    });
    assert.deepStrictEqual(diag.sheets.Private_Leagues, { exists: true, rows: 2, cols: 5 });
    assert.deepStrictEqual(diag.sheets.Private_League_Members, { exists: true, rows: 3, cols: 4 });
    assert.strictEqual(diag.triggers.count, 1);

    // Missing newly monitored tab must report exists=false without throwing
    delete sheetsByName.Private_League_Members;
    const diagMissing = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'diagnostics', adminToken: 'test-admin-secret' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(diagMissing.status, 'success');
    assert.deepStrictEqual(diagMissing.sheets.Private_League_Members, {
      exists: false,
      rows: 0,
      cols: 0,
    });
    sheetsByName.Private_League_Members = privateLeagueMembersSheet;

    // 1d. Authorized POST ensure_triggers (runs real installers & verifies idempotent second run)
    const expectedAllHandlers = [
      'runOutreachAttributionRollup',
      'pruneExpiredOpenChallenges',
      'pruneExpiredDailyLeaderboardEntries',
      'runDailyBenchmarkRollup',
      'pruneExpiredRetentionTabs',
    ];
    const trigRes1 = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'ensure_triggers', adminToken: 'test-admin-secret' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(trigRes1.status, 'success');
    assert.deepStrictEqual(trigRes1.existing, ['runOutreachAttributionRollup']);
    assert.deepStrictEqual(trigRes1.installed, expectedAllHandlers.slice(1));
    assert.deepStrictEqual(trigRes1.errors, []);
    assert.deepStrictEqual(installedTriggers, expectedAllHandlers);

    const trigRes2 = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'ensure_triggers', adminToken: 'test-admin-secret' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(trigRes2.status, 'success');
    assert.deepStrictEqual(trigRes2.installed, []);
    assert.deepStrictEqual(trigRes2.existing, expectedAllHandlers);
    assert.deepStrictEqual(trigRes2.errors, []);
    assert.strictEqual(installedTriggers.length, 5);

    // 1e. Authorized POST run_maintenance defaults to dryRun=true and propagates failures
    const maintCalls = [];
    gas.deduplicateEventsSheetColumns = (opts) => {
      maintCalls.push({ fn: 'dedupe', dryRun: opts.dryRun });
      return { dryRun: opts.dryRun, duplicateColumns: 12 };
    };
    gas.repairAnalyticsCharts = (opts) => {
      maintCalls.push({ fn: 'charts', dryRun: opts.dryRun });
      return { dryRun: opts.dryRun, repaired: 2 };
    };
    const maintRes = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_maintenance',
              adminToken: 'test-admin-secret',
              tasks: ['dedupe_events', 'repair_charts', 'bogus_task'],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(maintRes.status, 'success');
    assert.strictEqual(maintRes.ok, true);
    assert.strictEqual(maintRes.dryRun, true);
    assert.strictEqual(maintRes.results.dedupe_events.duplicateColumns, 12);
    assert.strictEqual(maintRes.results.repair_charts.repaired, 2);
    assert.strictEqual(maintRes.results.bogus_task.skipped, true);
    assert.deepStrictEqual(maintCalls, [
      { fn: 'dedupe', dryRun: true },
      { fn: 'charts', dryRun: true },
    ]);

    // Unknown tasks only must not report status: 'error'
    const unknownOnlyRes = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_maintenance',
              adminToken: 'test-admin-secret',
              tasks: ['bogus_task'],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(unknownOnlyRes.status, 'success');
    assert.strictEqual(unknownOnlyRes.ok, true);
    assert.deepStrictEqual(unknownOnlyRes.results.bogus_task, {
      skipped: true,
      reason: 'unknown_task',
    });

    // Partial failure: one task succeeds, one task throws (+ unknown task skipped)
    gas.repairAnalyticsCharts = () => {
      throw new Error('chart repair failed');
    };
    const partialRes = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_maintenance',
              adminToken: 'test-admin-secret',
              tasks: ['dedupe_events', 'repair_charts', 'bogus_task'],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(partialRes.status, 'partial_error');
    assert.strictEqual(partialRes.ok, false);
    assert.strictEqual(partialRes.results.dedupe_events.duplicateColumns, 12);
    assert.strictEqual(partialRes.results.repair_charts.error, 'chart repair failed');
    assert.strictEqual(partialRes.results.bogus_task.skipped, true);

    // Total failure: every executed task throws (+ unknown task skipped)
    gas.deduplicateEventsSheetColumns = () => {
      throw new Error('dedupe failed');
    };
    gas.cleanupSyntheticTestSheetRows = () => {
      throw new Error('purge failed');
    };
    const totalErrRes = JSON.parse(
      gas
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'run_maintenance',
              adminToken: 'test-admin-secret',
              tasks: ['dedupe_events', 'purge_synthetic', 'bogus_task'],
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(totalErrRes.status, 'error');
    assert.strictEqual(totalErrRes.ok, false);
    assert.strictEqual(totalErrRes.results.dedupe_events.error, 'dedupe failed');
    assert.strictEqual(totalErrRes.results.purge_synthetic.error, 'purge failed');
    assert.strictEqual(totalErrRes.results.bogus_task.skipped, true);
    console.log(
      '  ✓ Playmaker GAS health, diagnostics, ensure_triggers, and run_maintenance verified'
    );
  }

  // 2. Outreach pre-send blocklist gate & get_outreach_health
  {
    const enSheet = makeMockSheet('EN Outreach', [
      ['Status', 'Email'],
      ['READY', 'editor@footballblog.com'],
      ['SENT', 'ok@soccernews.org'],
      ['BOUNCED', 'bad@deadsite.com'],
    ]);
    const esSheet = makeMockSheet('ES Outreach', [
      ['Status', 'Email'],
      ['SKIP', 'footygrid@outlook.com'],
    ]);
    const ptSheet = makeMockSheet('PT Outreach', [['Status', 'Email']]);
    const outreachSheets = {
      'EN Outreach': enSheet,
      'ES Outreach': esSheet,
      'PT Outreach': ptSheet,
    };

    const outreach = loadGasScript('gas_outreach/Code.js', {
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => {
            if (k === 'OUTREACH_API_TOKEN') return 'outreach-secret-token';
            if (k === 'OUTREACH_AUTO_SEND_ENABLED') return 'true';
            if (k === 'OUTREACH_FOLLOWUP_ENABLED') return 'false';
            return null;
          },
          setProperty: () => {},
        }),
      },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ({
          getSheetByName: (name) => outreachSheets[name] || null,
        }),
      },
      MailApp: {
        getRemainingDailyQuota: () => 85,
      },
      ScriptApp: {
        getProjectTriggers: () => [
          { getHandlerFunction: () => 'runDailyOutreachPipeline' },
          { getHandlerFunction: () => 'runDailyOutreachMonitor' },
        ],
      },
    });

    // 2a. Pre-send blocklist gate catches freemail competitor bypass, competitor domain, website domain, and primary prefix
    assert(
      outreach
        .getPreSendBlockReason_('footygrid@outlook.com', 'FootyGrid', '')
        .startsWith('blocked_freemail_competitor_brand:'),
      'Expected footygrid@outlook.com to be blocked via freemail brand-domain check'
    );
    assert(
      outreach
        .getPreSendBlockReason_('hello@footygrid.com', 'FootyGrid', '')
        .startsWith('blocked_recipient_domain:'),
      'Expected hello@footygrid.com to be blocked via recipient domain'
    );
    assert(
      outreach
        .getPreSendBlockReason_('editor@someagency.com', 'Agency', 'https://footygrid.com/about')
        .startsWith('blocked_website_domain:'),
      'Expected website domain footygrid.com to be blocked'
    );
    assert.strictEqual(
      outreach.getPreSendBlockReason_('noreply@legitfootballblog.com', 'Legit Blog', ''),
      'blocked_primary_email'
    );
    assert.strictEqual(
      outreach.getPreSendBlockReason_(
        'editor@legitfootballblog.com',
        'Legit Football Blog',
        'https://legitfootballblog.com'
      ),
      ''
    );

    // 2b. get_outreach_health endpoint
    outreach.evaluateBounceCircuitBreaker = () => ({
      tripped: true,
      bounceRatePct: 32.6,
      bouncedCount: 15,
      totalDispatched: 46,
      reason: 'rolling_rate',
    });
    const healthRes = JSON.parse(
      outreach
        .doPost({
          postData: {
            contents: JSON.stringify({
              action: 'get_outreach_health',
              token: 'outreach-secret-token',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(healthRes.status, 'ok');
    assert.strictEqual(healthRes.ok, true);
    assert.strictEqual(healthRes.remainingDailyQuota, 85);
    assert.strictEqual(healthRes.autoSendEnabled, true);
    assert.strictEqual(healthRes.followupEnabled, false);
    assert.strictEqual(healthRes.circuitBreaker.tripped, true);
    assert.strictEqual(healthRes.triggers.count, 2);
    console.log('  ✓ Outreach pre-send blocklist gate and get_outreach_health verified');
  }

  // 3. End-to-end column 6 website blocking in sendOutreachBatch & sendDailyBilingualBatch
  //    and pre-send blocklist enforcement in sendDueFollowUps
  {
    const OUTREACH_HEADERS = [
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

    function makeMutableOutreachSheet(name, initialRows) {
      const data = initialRows.map((r) => [...r]);
      return {
        _rows: data,
        getName: () => name,
        getLastRow: () => data.length,
        getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
        getDataRange: () => ({
          getValues: () => data.map((r) => [...r]),
        }),
        getRange: (r, c, numRows = 1, numCols = 1) => ({
          getValues: () => {
            const out = [];
            for (let i = 0; i < numRows; i++) {
              const row = data[r - 1 + i] || [];
              const slice = [];
              for (let j = 0; j < numCols; j++) {
                slice.push(row[c - 1 + j] !== undefined ? row[c - 1 + j] : '');
              }
              out.push(slice);
            }
            return out;
          },
          getValue: () => {
            const row = data[r - 1] || [];
            return row[c - 1] !== undefined ? row[c - 1] : '';
          },
          setValue(val) {
            while (data.length < r) data.push([]);
            while (data[r - 1].length < c) data[r - 1].push('');
            data[r - 1][c - 1] = val;
            return this;
          },
          setValues(values) {
            for (let i = 0; i < values.length; i++) {
              const rowIdx = r - 1 + i;
              while (data.length <= rowIdx) data.push([]);
              for (let j = 0; j < values[i].length; j++) {
                const colIdx = c - 1 + j;
                while (data[rowIdx].length <= colIdx) data[rowIdx].push('');
                data[rowIdx][colIdx] = values[i][j];
              }
            }
            return this;
          },
        }),
      };
    }

    function createOutreachEnv({
      sheets,
      threadsById = {},
      sleepHandler = null,
      nowMs = Date.parse('2026-12-22T09:00:00.000Z'),
    }) {
      const sentEmails = [];
      const threadLookups = [];
      let quota = 200;
      let threadSeq = 1;
      const props = {
        OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
        OUTREACH_REPLY_TO: 'ops@playmaker.best',
        OUTREACH_POSTAL_ADDRESS: '123 Football Way, London EC1A 1BB, UK',
        OUTREACH_AUTO_SEND_ENABLED: 'true',
        OUTREACH_FOLLOWUP_ENABLED: 'true',
        OUTREACH_DAILY_SEND_CAP: '20',
        OUTREACH_QUOTA_RESERVE: '15',
      };
      const ss = {
        getSheetByName: (name) => sheets[name] || null,
        getActiveSheet: () => sheets['Outreach - English'] || null,
      };
      const sandbox = loadGasScript('gas_outreach/Code.js', {
        Date: class MockDate extends Date {
          constructor(...args) {
            if (args.length === 0) super(nowMs);
            else super(...args);
          }
          static now() {
            return nowMs;
          }
        },
        Utilities: {
          sleep: (ms) => {
            if (typeof sleepHandler === 'function') sleepHandler(ms);
          },
          formatDate: (d) => new Date(d.getTime()).toISOString().slice(0, 10),
        },
        Session: {
          getActiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
          getEffectiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
        },
        PropertiesService: {
          getScriptProperties: () => ({
            getProperty: (k) => (k in props ? String(props[k]) : null),
            setProperty: (k, v) => {
              props[k] = String(v);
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
          getActiveSpreadsheet: () => ss,
          openById: () => ss,
          flush: () => {},
        },
        MailApp: {
          getRemainingDailyQuota: () => quota,
        },
        ScriptApp: {
          getProjectTriggers: () => [],
          deleteTrigger: () => {},
          newTrigger: () => ({
            timeBased: () => ({
              after: () => ({ create: () => {} }),
            }),
          }),
        },
        GmailApp: {
          search: () => [],
          getThreadById: (id) => {
            threadLookups.push(id);
            return threadsById[id] || null;
          },
          getMessagesForThreads: (threads) => (threads || []).map((t) => t.getMessages()),
          createDraft: (recipient, subject, body, options) => ({
            send: () => {
              quota--;
              sentEmails.push({ recipient, subject, body, options });
              const id = 'thr_init_' + threadSeq++;
              const thread = {
                getId: () => id,
                getMessages: () => [
                  {
                    getFrom: () => 'ops@playmaker.best',
                    getTo: () => recipient,
                    getPlainBody: () => body,
                    getRawContent: () => '',
                    getHeader: () => '',
                    isDraft: () => false,
                  },
                ],
                getFirstMessageSubject: () => subject,
              };
              threadsById[id] = thread;
              return { getThread: () => thread };
            },
          }),
          sendEmail: (recipient, subject, body, options) => {
            quota--;
            sentEmails.push({ recipient, subject, body, options });
          },
        },
      });
      return { sandbox, sentEmails, threadLookups };
    }

    function makeMockThread(id, recipient) {
      return {
        getId: () => id,
        getFirstMessageSubject: () => 'Daily Football Trivia',
        getMessages: () => [
          {
            getFrom: () => 'ops@playmaker.best',
            getTo: () => recipient,
            getPlainBody: () => 'Initial outreach pitch',
            getRawContent: () => '',
            getHeader: () => '',
            isDraft: () => false,
          },
        ],
      };
    }

    // 3a. sendOutreachBatch blocks READY row with competitor website URL in column 6
    {
      const enSheet = makeMutableOutreachSheet('Outreach - English', [
        OUTREACH_HEADERS,
        [
          'READY',
          'Agency Partner',
          'Agency',
          'editor@someagency.com',
          'Website',
          'https://footygrid.com/about',
          'Partnership idea',
          'Would love to collaborate on Playmaker.',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Clean Blog',
          'Media',
          'editor@cleanfootballblog.com',
          'Website',
          'https://cleanfootballblog.com',
          'Partnership idea',
          'Would love to collaborate on Playmaker.',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const { sandbox, sentEmails } = createOutreachEnv({
        sheets: { 'Outreach - English': enSheet },
      });

      const res = sandbox.batchSendActiveTabOutreach('Outreach - English');
      assert.strictEqual(
        res.sent,
        1,
        'batchSendActiveTabOutreach must send only to the non-blocked row'
      );
      assert.strictEqual(
        res.skipped,
        1,
        'batchSendActiveTabOutreach must skip the col-6 blocked row'
      );
      assert.deepStrictEqual(
        sentEmails.map((e) => e.recipient),
        ['editor@cleanfootballblog.com']
      );
      assert.strictEqual(enSheet._rows[1][0], 'SKIP');
      assert.ok(
        String(enSheet._rows[1][9]).includes('blocked_website_domain:footygrid.com'),
        `Expected blocked_website_domain note in batchSendActiveTabOutreach, got: ${enSheet._rows[1][9]}`
      );
      assert.strictEqual(enSheet._rows[2][0], 'SENT');
      console.log(
        '  ✓ batchSendActiveTabOutreach forwards column 6 and blocks competitor website domains with SKIP'
      );
    }

    // 3b. sendDailyBilingualBatch propagates column 6 from snapshot and blocks competitor website URL
    {
      const enSheet = makeMutableOutreachSheet('Outreach - English', [
        OUTREACH_HEADERS,
        [
          'READY',
          'Agency Partner',
          'Agency',
          'editor@someagency.com',
          'Website',
          'https://footygrid.com/about',
          'Partnership idea',
          'Would love to collaborate on Playmaker.',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'READY',
          'Clean Blog',
          'Media',
          'editor@cleanfootballblog.com',
          'Website',
          'https://cleanfootballblog.com',
          'Partnership idea',
          'Would love to collaborate on Playmaker.',
          '',
          '',
          '',
          '',
          '',
        ],
      ]);
      const esSheet = makeMutableOutreachSheet('Outreach - Spanish', [OUTREACH_HEADERS]);
      const { sandbox, sentEmails } = createOutreachEnv({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': esSheet,
        },
      });

      const res = sandbox.sendDailyBilingualBatch(Date.parse('2026-12-22T09:00:00.000Z'), 10);
      assert.strictEqual(
        res.sent,
        1,
        'sendDailyBilingualBatch must send only to the non-blocked row'
      );
      assert.strictEqual(res.skipped, 1, 'sendDailyBilingualBatch must skip the col-6 blocked row');
      assert.deepStrictEqual(
        sentEmails.map((e) => e.recipient),
        ['editor@cleanfootballblog.com']
      );
      assert.strictEqual(enSheet._rows[1][0], 'SKIP');
      assert.ok(
        String(enSheet._rows[1][9]).includes('blocked_website_domain:footygrid.com'),
        `Expected blocked_website_domain note in sendDailyBilingualBatch, got: ${enSheet._rows[1][9]}`
      );
      assert.strictEqual(enSheet._rows[2][0], 'SENT');
      console.log(
        '  ✓ sendDailyBilingualBatch propagates column 6 from snapshot and blocks competitor website domains with SKIP'
      );
    }

    // 3c. sendDueFollowUps enforces getPreSendBlockReason_ before Gmail thread prefetch and inside locked pre-send check
    {
      const probeEnv = createOutreachEnv({ sheets: {} });
      const hardBouncedEmail = vm.runInContext('KNOWN_HARD_BOUNCED_EMAILS[0]', probeEnv.sandbox);
      const parkedDomain = vm.runInContext('KNOWN_PARKED_DOMAINS[0]', probeEnv.sandbox);
      assert.ok(hardBouncedEmail, 'Expected at least one KNOWN_HARD_BOUNCED_EMAILS entry');
      assert.ok(parkedDomain, 'Expected at least one KNOWN_PARKED_DOMAINS entry');

      const enSheet = makeMutableOutreachSheet('Outreach - English', [
        OUTREACH_HEADERS,
        // Row 2: hard-bounced email
        [
          'SENT',
          'Bounced Co',
          'Media',
          hardBouncedEmail,
          'Website',
          'https://bouncedco.com',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_bounced',
          1,
          '2026-12-21',
        ],
        // Row 3: parked domain
        [
          'SENT',
          'Parked Co',
          'Media',
          `editor@${parkedDomain}`,
          'Website',
          'https://legitsite.com',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_parked',
          1,
          '2026-12-21',
        ],
        // Row 4: role prefix
        [
          'SENT',
          'Role Prefix Co',
          'Media',
          'noreply@legitfootballblog.com',
          'Website',
          'https://legitfootballblog.com',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_role',
          1,
          '2026-12-21',
        ],
        // Row 5: blocked website domain in column 6
        [
          'SENT',
          'Agency Competitor',
          'Agency',
          'editor@someagency.com',
          'Website',
          'https://footygrid.com/about',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_website',
          1,
          '2026-12-21',
        ],
        // Row 6: freemail competitor brand
        [
          'SENT',
          'FootyGrid',
          'Competitor',
          'footygrid@outlook.com',
          'Website',
          '',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_freemail',
          1,
          '2026-12-21',
        ],
        // Row 7: valid follow-up recipient
        [
          'SENT',
          'Valid Blog',
          'Media',
          'editor@validblog.com',
          'Website',
          'https://validblog.com',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_valid',
          1,
          '2026-12-21',
        ],
        // Row 8: becomes blocked mid-pass (operator updates column 6 before locked pre-send check)
        [
          'SENT',
          'MidPass Agency',
          'Agency',
          'editor@midpassagency.com',
          'Website',
          'https://midpassagency.com',
          'Initial pitch',
          'Body',
          '2026-12-14T09:00:00.000Z',
          'Initial sent note',
          'thr_fu_midpass',
          1,
          '2026-12-21',
        ],
      ]);
      const esSheet = makeMutableOutreachSheet('Outreach - Spanish', [OUTREACH_HEADERS]);

      const threadsById = {
        thr_fu_bounced: makeMockThread('thr_fu_bounced', hardBouncedEmail),
        thr_fu_parked: makeMockThread('thr_fu_parked', `editor@${parkedDomain}`),
        thr_fu_role: makeMockThread('thr_fu_role', 'noreply@legitfootballblog.com'),
        thr_fu_website: makeMockThread('thr_fu_website', 'editor@someagency.com'),
        thr_fu_freemail: makeMockThread('thr_fu_freemail', 'footygrid@outlook.com'),
        thr_fu_valid: makeMockThread('thr_fu_valid', 'editor@validblog.com'),
        thr_fu_midpass: makeMockThread('thr_fu_midpass', 'editor@midpassagency.com'),
      };

      let sleepCount = 0;
      const { sandbox, sentEmails, threadLookups } = createOutreachEnv({
        sheets: {
          'Outreach - English': enSheet,
          'Outreach - Spanish': esSheet,
        },
        threadsById,
        sleepHandler: () => {
          sleepCount++;
          if (sleepCount === 1) {
            // Operator updates row 8 column 6 to a blocked competitor URL during pacing
            enSheet._rows[7][5] = 'https://footygrid.com/contact';
          }
        },
      });

      const fuRes = sandbox.sendDueFollowUps({
        startTimeMs: Date.parse('2026-12-22T09:00:00.000Z'),
        maxSends: 10,
      });

      assert.strictEqual(fuRes.sent, 1, 'Only editor@validblog.com should receive a follow-up');
      assert.strictEqual(fuRes.skipped, 6, 'All 6 blocked follow-up rows must be skipped');
      assert.deepStrictEqual(
        sentEmails.map((e) => e.recipient),
        ['editor@validblog.com'],
        'GmailApp.sendEmail must never be called for blocked follow-up rows'
      );
      assert.deepStrictEqual(
        threadLookups,
        ['thr_fu_valid', 'thr_fu_midpass'],
        'Blocked rows caught pre-prefetch must not trigger GmailApp.getThreadById lookups'
      );

      const expectedBlockedRows = [
        { idx: 1, token: 'blocked_hard_bounced_email' },
        { idx: 2, token: `blocked_parked_domain:${parkedDomain}` },
        { idx: 3, token: 'blocked_primary_email' },
        { idx: 4, token: 'blocked_website_domain:footygrid.com' },
        { idx: 5, token: 'blocked_freemail_competitor_brand:' },
        { idx: 7, token: 'blocked_website_domain:footygrid.com' },
      ];
      for (const item of expectedBlockedRows) {
        const row = enSheet._rows[item.idx];
        assert.strictEqual(
          row[0],
          'SENT',
          `Row ${item.idx + 1} must retain Status=SENT for accurate bounce-rate denominators`
        );
        assert.strictEqual(
          row[12],
          '',
          `Row ${item.idx + 1} must have Next Action Date cleared when blocked`
        );
        assert.ok(
          String(row[9]).includes('Initial sent note | ') && String(row[9]).includes(item.token),
          `Row ${item.idx + 1} Notes / Log must preserve prior notes and include ${item.token}, got: ${row[9]}`
        );
        assert.strictEqual(
          row[11],
          1,
          `Row ${item.idx + 1} Follow-Up Stage must remain 1 (not promoted to 2)`
        );
      }

      // Valid row 7 was sent and promoted to stage 2
      assert.strictEqual(enSheet._rows[6][0], 'SENT');
      assert.strictEqual(enSheet._rows[6][11], 2);
      assert.strictEqual(enSheet._rows[6][12], '');
      console.log(
        '  ✓ sendDueFollowUps blocks denylisted/bounced/parked/role/website/freemail rows before prefetch and inside locked pre-send check while preserving Status=SENT'
      );
    }
  }

  console.log('\n✅ All GAS health/maintenance & Outreach guard tests passed!');
}

runTests();
