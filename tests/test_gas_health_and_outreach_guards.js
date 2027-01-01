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

  console.log('\n✅ All GAS health/maintenance & Outreach guard tests passed!');
}

runTests();
