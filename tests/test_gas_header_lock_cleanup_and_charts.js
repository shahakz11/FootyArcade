'use strict';

/**
 * tests/test_gas_header_lock_cleanup_and_charts.js
 *
 * Regression tests for:
 * 1. ensureSheetHeaders_ cache-hit fast path (0 lock acquisitions) and locked cache-miss
 *    double-check preventing concurrent duplicate header appends.
 * 2. Optional lock-ownership flag ({ lockHeld: true }) preserving outer lock ownership
 *    in handleAnalyticsBatch_, doPost, and handleOutreachReferral until outer finally.
 * 3. deduplicateEventsSheetColumns dry-run reporting, bounded-chunk apply mode (merge +
 *    right-to-left delete + cache invalidation), idempotency, and clean post-cleanup writes.
 * 4. OUTREACH_UTM_MEDIUMS expansion ('shorts', 'reels', 'social'), Outreach_Referrals provisioning,
 *    and full-scan recovery in runOutreachAttributionRollup when rollup has 0 data rows.
 * 5. repairAnalyticsCharts dry-run & apply modes for [Chart1] (all 12 game modes) and
 *    [Chart2] (continuous 7-Day Moving Average formulas + missing date gap flagging/backfill).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

function createMockSheet(initialRows = [], { maxRows = null, dateColFormula = '' } = {}) {
  const rows = initialRows.map((r) => r.slice());
  const formulas = new Map();
  const stats = {
    setValueCalls: 0,
    setValuesCalls: 0,
    setFormulasCalls: 0,
    appendRowCalls: 0,
    deleteColumnCalls: [],
    deleteRowsCalls: [],
  };

  function makeRange(startRow, startCol, numRows = 1, numCols = 1) {
    return {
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
      getFormula() {
        const key = `${startRow}:${startCol}`;
        if (formulas.has(key)) return formulas.get(key);
        if (dateColFormula && startRow === 2 && startCol === 7) return dateColFormula;
        return '';
      },
      getFormulas() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            const key = `${startRow + r}:${startCol + c}`;
            if (formulas.has(key)) {
              slice.push(formulas.get(key));
            } else if (dateColFormula && startRow + r === 2 && startCol + c === 7) {
              slice.push(dateColFormula);
            } else {
              slice.push('');
            }
          }
          out.push(slice);
        }
        return out;
      },
      setValue(val) {
        stats.setValueCalls++;
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(vals) {
        stats.setValuesCalls++;
        for (let r = 0; r < vals.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            while (rows[startRow + r - 1].length < startCol + c) {
              rows[startRow + r - 1].push('');
            }
            rows[startRow + r - 1][startCol + c - 1] = vals[r][c];
          }
        }
        return this;
      },
      setFormulas(vals) {
        stats.setFormulasCalls++;
        for (let r = 0; r < vals.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            while (rows[startRow + r - 1].length < startCol + c) {
              rows[startRow + r - 1].push('');
            }
            const f = vals[r][c];
            rows[startRow + r - 1][startCol + c - 1] = f;
            formulas.set(`${startRow + r}:${startCol + c}`, f);
          }
        }
        return this;
      },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const row = rows[startRow - 1 + r];
          if (!row) continue;
          for (let c = 0; c < numCols; c++) {
            if (startCol - 1 + c < row.length) {
              row[startCol - 1 + c] = '';
            }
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
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _rows: rows,
    _formulas: formulas,
    _stats: stats,
    getLastRow: () => rows.length,
    getMaxRows: () => (maxRows !== null ? Math.max(maxRows, rows.length) : rows.length),
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      stats.appendRowCalls++;
      rows.push(row.slice());
    },
    deleteColumn: (colPosition) => {
      stats.deleteColumnCalls.push(colPosition);
      for (let r = 0; r < rows.length; r++) {
        if (colPosition - 1 < rows[r].length) {
          rows[r].splice(colPosition - 1, 1);
        }
      }
    },
    deleteRows: (rowPosition, howMany) => {
      stats.deleteRowsCalls.push({ rowPosition, howMany });
      rows.splice(rowPosition - 1, howMany);
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => r.slice()),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function createGasEnv({ sheets = {}, props = {}, onBeforeTryLock = null } = {}) {
  const cacheStore = new Map();
  const propStore = new Map(Object.entries(props));
  const logs = [];
  const lockEvents = [];
  let docLockHeld = false;
  let docLockAcquires = 0;
  let docLockReleases = 0;

  const mockCache = {
    get(key) {
      return cacheStore.has(key) ? cacheStore.get(key) : null;
    },
    put(key, val) {
      cacheStore.set(key, String(val));
    },
    remove(key) {
      cacheStore.delete(key);
    },
    removeAll(keys) {
      for (const k of keys) cacheStore.delete(k);
    },
  };

  const mockProps = {
    getProperty(key) {
      return propStore.has(key) ? propStore.get(key) : null;
    },
    setProperty(key, val) {
      propStore.set(key, String(val));
    },
    deleteProperty(key) {
      propStore.delete(key);
    },
    getProperties() {
      return Object.fromEntries(propStore.entries());
    },
  };

  const mockDoc = {
    getId: () => 'test-spreadsheet-id',
    getSpreadsheetTimeZone: () => 'UTC',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: {
      log: (msg) => logs.push(String(msg)),
    },
    CacheService: { getScriptCache: () => mockCache },
    PropertiesService: { getScriptProperties: () => mockProps },
    LockService: {
      getDocumentLock: () => ({
        tryLock(timeoutMs) {
          if (typeof onBeforeTryLock === 'function') {
            onBeforeTryLock({ docLockHeld, docLockAcquires, cacheStore, sheets });
          }
          lockEvents.push({ type: 'tryLock', timeoutMs, wasHeld: docLockHeld });
          if (docLockHeld) return false;
          docLockHeld = true;
          docLockAcquires++;
          return true;
        },
        releaseLock() {
          lockEvents.push({ type: 'releaseLock', wasHeld: docLockHeld });
          docLockHeld = false;
          docLockReleases++;
        },
      }),
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockDoc,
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
    Utilities: {
      sleep: () => {},
      formatDate: (d) => d.toISOString().slice(0, 10),
    },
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
    isFinite,
    isNaN,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, ctx);

  return {
    ctx,
    sheets,
    cacheStore,
    propStore,
    logs,
    lockEvents,
    getLockStats: () => ({ docLockHeld, docLockAcquires, docLockReleases }),
  };
}

console.log('▶ Running GAS Header Lock, Events Cleanup, Outreach & Chart Repair Tests...');

// ── Test 1: ensureSheetHeaders_ fast path on cache hit acquires zero locks ──
{
  const env = createGasEnv({
    sheets: {
      Events: createMockSheet([['Timestamp', 'Event Name', 'Game ID']]),
    },
  });
  const config = env.ctx.getEventsSheetHeaderConfig_();
  env.cacheStore.set(config.cacheKey, JSON.stringify(config.defaultHeaders));

  const headers = env.ctx.ensureSheetHeaders_(env.sheets.Events, config);
  assert.strictEqual(headers.length, config.defaultHeaders.length);
  assert.strictEqual(
    env.getLockStats().docLockAcquires,
    0,
    'Cache hit must return immediately without acquiring acquireSheetWriteLock_'
  );
  console.log('  ✓ ensureSheetHeaders_ returns cached headers without acquiring write lock');
}

// ── Test 2: Concurrent ensureSheetHeaders_ cache miss serializes under lock & appends once ──
{
  const partialHeaders = ['Timestamp', 'Event Name', 'Game ID'];
  const eventsSheet = createMockSheet([partialHeaders]);
  let simulatedConcurrentWriterRan = false;

  const env = createGasEnv({
    sheets: { Events: eventsSheet },
    onBeforeTryLock: ({ cacheStore, sheets }) => {
      // Simulate Request A winning the lock and completing header migration while Request B waits
      if (!simulatedConcurrentWriterRan) {
        simulatedConcurrentWriterRan = true;
        const cfg = env.ctx.getEventsSheetHeaderConfig_();
        sheets.Events._rows[0] = cfg.defaultHeaders.slice();
        // Deliberately leave cache empty on first pass to verify Row 1 re-read inside lock
        cacheStore.delete(cfg.cacheKey);
      }
    },
  });

  const config = env.ctx.getEventsSheetHeaderConfig_();
  const resolved = env.ctx.ensureSheetHeaders_(eventsSheet, config);
  const stats = env.getLockStats();

  assert.strictEqual(stats.docLockAcquires, 1, 'Cache miss with missing headers must acquire lock');
  assert.strictEqual(stats.docLockReleases, 1, 'Lock must be released after ensureSheetHeaders_');
  assert.strictEqual(stats.docLockHeld, false);
  assert.strictEqual(
    eventsSheet._stats.setValueCalls,
    0,
    'Re-reading Row 1 inside lock must detect already-migrated headers and append 0 duplicates'
  );
  assert.strictEqual(resolved.length, config.defaultHeaders.length);
  assert.strictEqual(
    new Set(resolved.map((h) => h.trim().toLowerCase())).size,
    resolved.length,
    'Zero duplicate headers allowed after concurrent cache miss'
  );

  // Also test when a single cold-cache writer actually appends missing headers once
  const coldSheet = createMockSheet([['Timestamp', 'Event Name', 'Game ID']]);
  const env2 = createGasEnv({ sheets: { Events: coldSheet } });
  const h1 = env2.ctx.ensureEventsHeaders(coldSheet);
  const h2 = env2.ctx.ensureEventsHeaders(coldSheet);
  assert.strictEqual(h1.length, h2.length);
  assert.strictEqual(
    new Set(coldSheet._rows[0].map((h) => h.trim().toLowerCase())).size,
    coldSheet._rows[0].length,
    'Cold cache append must write each missing header exactly once'
  );
  assert.strictEqual(
    env2.getLockStats().docLockAcquires,
    1,
    'Second call must hit cache with zero additional lock acquisitions'
  );
  console.log(
    '  ✓ Concurrent ensureSheetHeaders_ cache miss acquires lock, re-reads Row 1, and appends zero duplicates'
  );
}

// ── Test 3: Outer lock callers keep lock ownership until outer finally block runs ──
{
  // 3a. handleAnalyticsBatch_
  const envBatch = createGasEnv({ sheets: { Events: createMockSheet([]) } });
  const batchRes = JSON.parse(
    envBatch.ctx
      .handleAnalyticsBatch_({
        type: 'analytics_batch',
        events: [
          {
            eventName: 'game_start',
            gameId: 'top_transfers',
            url: 'https://playmaker.best/games/top_transfers.html',
          },
        ],
      })
      .getContent()
  );
  assert.strictEqual(batchRes.status, 'success');
  assert.strictEqual(batchRes.written, 1);
  assert.strictEqual(
    envBatch.getLockStats().docLockAcquires,
    1,
    'handleAnalyticsBatch_ must acquire lock exactly once'
  );
  assert.strictEqual(
    envBatch.getLockStats().docLockReleases,
    1,
    'handleAnalyticsBatch_ must not release outer lock early inside ensureEventsHeaders'
  );
  assert.strictEqual(envBatch.getLockStats().docLockHeld, false);

  // 3b. doPost (single event)
  const envPost = createGasEnv({ sheets: { Events: createMockSheet([]) } });
  const postRes = JSON.parse(
    envPost.ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'event',
            eventName: 'game_start',
            gameId: 'anyone_but',
            url: 'https://playmaker.best/games/anyone_but.html',
          }),
        },
      })
      .getContent()
  );
  assert.strictEqual(postRes.status, 'success');
  assert.strictEqual(envPost.getLockStats().docLockAcquires, 1);
  assert.strictEqual(envPost.getLockStats().docLockReleases, 1);
  assert.strictEqual(envPost.getLockStats().docLockHeld, false);

  // 3c. handleOutreachReferral (shorts, reels, social)
  const envOutreach = createGasEnv({ sheets: {} });
  for (const [source, medium, campaign] of [
    ['instagram', 'reels', 'daily_reel'],
    ['youtube', 'shorts', 'top_transfers_daily'],
    ['tiktok', 'social', 'daily_clip'],
  ]) {
    const refRes = JSON.parse(
      envOutreach.ctx
        .handleOutreachReferral({
          type: 'outreach_referral',
          host: 'playmaker.best',
          path: '/games/top_transfers.html',
          utm_source: source,
          utm_medium: medium,
          utm_campaign: campaign,
        })
        .getContent()
    );
    assert.strictEqual(refRes.status, 'success', `handleOutreachReferral must accept ${medium}`);
  }
  assert.strictEqual(envOutreach.getLockStats().docLockAcquires, 3);
  assert.strictEqual(envOutreach.getLockStats().docLockReleases, 3);
  assert.strictEqual(envOutreach.getLockStats().docLockHeld, false);

  // 3d. Direct ensureSheetHeaders_ with { lockHeld: true } touches LockService 0 times
  const envDirect = createGasEnv({ sheets: { Events: createMockSheet([]) } });
  const cfgDirect = envDirect.ctx.getEventsSheetHeaderConfig_();
  envDirect.ctx.ensureSheetHeaders_(envDirect.sheets.Events, cfgDirect, { lockHeld: true });
  assert.strictEqual(envDirect.getLockStats().docLockAcquires, 0);
  assert.strictEqual(envDirect.getLockStats().docLockReleases, 0);
  console.log(
    '  ✓ handleAnalyticsBatch_, doPost, and handleOutreachReferral retain outer lock ownership through finally'
  );
}

// ── Test 4: deduplicateEventsSheetColumns dry-run, apply, idempotency & post-cleanup writes ──
{
  const env = createGasEnv({});
  const canonical86 = env.ctx.getEventsSheetHeaderConfig_().defaultHeaders.slice(0, 86);
  assert.strictEqual(canonical86.length, 86, 'Expected 86 canonical headers for fixture');

  // Insert 12 duplicate columns across 11 duplicated header names (matching live sheet drift)
  const dupNames = [
    'Daily Completed',
    'Sort Rank',
    'Is Returning Player',
    'UTM Campaign',
    'Share Surface',
    'Source Locale',
    'Target Locale',
    'Challenge Result',
    'Is Auto Open',
    'UTM Term',
    'UTM Term', // second duplicate of UTM Term (12 duplicates across 11 names)
    'Display Mode',
  ];
  const headers98 = canonical86.slice();
  for (const name of dupNames) {
    const idx = headers98.findIndex((h) => h.toLowerCase() === name.toLowerCase());
    assert.ok(idx >= 0, `Canonical header ${name} must exist`);
    headers98.splice(idx + 1, 0, name);
  }
  assert.strictEqual(headers98.length, 98);

  const dmFirstIdx = headers98.indexOf('Display Mode');
  const dmDupIdx = headers98.lastIndexOf('Display Mode');
  const utmTermFirstIdx = headers98.indexOf('UTM Term');
  const utmTermDup1Idx = headers98.indexOf('UTM Term', utmTermFirstIdx + 1);
  const utmTermDup2Idx = headers98.lastIndexOf('UTM Term');

  const row2 = new Array(98).fill('');
  row2[0] = '2026-12-27T10:00:00.000Z';
  row2[1] = 'game_start';
  row2[2] = 'top_transfers';
  row2[dmFirstIdx] = ''; // blank canonical -> should merge from duplicate!
  row2[dmDupIdx] = 'compact';
  row2[utmTermFirstIdx] = 'canonical_term';
  row2[utmTermDup1Idx] = 'conflicting_term'; // conflict -> canonical must win!
  row2[utmTermDup2Idx] = 'canonical_term'; // identical

  const row3 = new Array(98).fill('');
  row3[0] = '2026-12-27T10:05:00.000Z';
  row3[1] = 'game_start';
  row3[2] = 'anyone_but';
  row3[dmFirstIdx] = 'full';
  row3[dmDupIdx] = 'full'; // identical

  const eventsSheet = createMockSheet([headers98, row2, row3], { maxRows: 1000 });
  const envDedup = createGasEnv({ sheets: { Events: eventsSheet } });
  const eventsCacheKey = envDedup.ctx.getEventsSheetHeaderConfig_().cacheKey;
  envDedup.cacheStore.set(eventsCacheKey, JSON.stringify(headers98));

  // 4a. Dry-run mode reports all 12 duplicates across 11 names without mutating sheet or cache
  const dryRes = envDedup.ctx.deduplicateEventsSheetColumns({ dryRun: true, chunkSize: 1 });
  assert.strictEqual(dryRes.status, 'success');
  assert.strictEqual(dryRes.dryRun, true);
  assert.strictEqual(dryRes.totalColumnsBefore, 98);
  assert.strictEqual(dryRes.uniqueColumnsAfter, 86);
  assert.strictEqual(dryRes.duplicateColumnCount, 12);
  assert.strictEqual(dryRes.duplicatedHeaderCount, 11);
  assert.strictEqual(dryRes.chunksProcessed, 2, 'Bounded chunkSize=1 must process 2 chunks');
  assert.strictEqual(dryRes.cellsMerged, 1);
  assert.strictEqual(dryRes.nonEmptyConflicts, 1);
  assert.strictEqual(dryRes.estimatedCellsReclaimed, 12 * 1000);
  assert.strictEqual(dryRes.cacheCleared, false);
  assert.strictEqual(eventsSheet.getLastColumn(), 98, 'Dry-run must not delete columns');
  assert.strictEqual(eventsSheet._stats.deleteColumnCalls.length, 0);
  assert.strictEqual(envDedup.cacheStore.has(eventsCacheKey), true, 'Dry-run must not clear cache');

  // 4b. Apply mode merges non-empty values, deletes right-to-left, and clears cache
  const applyRes = envDedup.ctx.deduplicateEventsSheetColumns({ dryRun: false, chunkSize: 1 });
  assert.strictEqual(applyRes.status, 'success');
  assert.strictEqual(applyRes.dryRun, false);
  assert.strictEqual(applyRes.totalColumnsBefore, 98);
  assert.strictEqual(applyRes.uniqueColumnsAfter, 86);
  assert.strictEqual(applyRes.duplicateColumnCount, 12);
  assert.strictEqual(applyRes.cellsMerged, 1);
  assert.strictEqual(applyRes.nonEmptyConflicts, 1);
  assert.strictEqual(applyRes.cacheCleared, true);
  assert.strictEqual(eventsSheet.getLastColumn(), 86);
  assert.strictEqual(
    envDedup.cacheStore.has(eventsCacheKey),
    false,
    'Apply mode must clear SHEET_HEADERS_CACHE_KEY_EVENTS'
  );

  // Verify columns were deleted strictly from right to left (descending 1-based indices)
  const delCalls = eventsSheet._stats.deleteColumnCalls;
  assert.strictEqual(delCalls.length, 12);
  for (let i = 1; i < delCalls.length; i++) {
    assert.ok(
      delCalls[i] < delCalls[i - 1],
      `Expected right-to-left deletion order, got ${delCalls.join(',')}`
    );
  }

  // Verify canonical values preserved & blank canonical filled
  const finalHeaders = eventsSheet._rows[0];
  assert.deepStrictEqual(finalHeaders, canonical86);
  const finalDmIdx = finalHeaders.indexOf('Display Mode');
  const finalUtmTermIdx = finalHeaders.indexOf('UTM Term');
  assert.strictEqual(
    eventsSheet._rows[1][finalDmIdx],
    'compact',
    'Blank canonical cell must receive merged non-empty value from duplicate column'
  );
  assert.strictEqual(
    eventsSheet._rows[1][finalUtmTermIdx],
    'canonical_term',
    'Non-empty canonical cell must win on conflict'
  );

  // 4c. Idempotent on second run
  const rerunRes = envDedup.ctx.deduplicateEventsSheetColumnsApply();
  assert.strictEqual(rerunRes.status, 'success');
  assert.strictEqual(rerunRes.duplicateColumnCount, 0);
  assert.strictEqual(eventsSheet.getLastColumn(), 86);

  // 4d. Subsequent doPost writes via buildEventsRow produce canonical rows with 0 duplicate Display Mode
  const postAfterCleanup = JSON.parse(
    envDedup.ctx
      .doPost({
        postData: {
          contents: JSON.stringify({
            type: 'event',
            eventName: 'game_start',
            gameId: 'passport_fc',
            display_mode: 'dark',
            url: 'https://playmaker.best/games/passport_fc.html',
          }),
        },
      })
      .getContent()
  );
  assert.strictEqual(postAfterCleanup.status, 'success');
  const postHeaders = eventsSheet._rows[0];
  const dmOccurrences = postHeaders.filter((h) => h.toLowerCase() === 'display mode').length;
  assert.strictEqual(dmOccurrences, 1, 'Post-cleanup Events must have exactly 1 Display Mode col');
  const appendedRow = eventsSheet._rows[eventsSheet._rows.length - 1];
  assert.strictEqual(appendedRow[postHeaders.indexOf('Display Mode')], 'dark');
  console.log(
    '  ✓ deduplicateEventsSheetColumns dry-run, apply, right-to-left delete, cache clear & post-cleanup writes verified'
  );
}

// ── Test 5: OUTREACH_UTM_MEDIUMS expansion + Outreach_Referrals provisioning + full scan ──
{
  const env = createGasEnv({
    sheets: {
      Events: createMockSheet([
        ['Timestamp', 'Event Name', 'URL Source', 'UTM Medium', 'UTM Campaign', 'UTM Content'],
        ['2026-12-25T12:00:00.000Z', 'page_view', 'instagram', 'reels', 'dec_reel_1', 'bio_link'],
        ['2026-12-25T12:01:00.000Z', 'game_start', 'instagram', 'reels', 'dec_reel_1', 'bio_link'],
        ['2026-12-26T12:00:00.000Z', 'page_view', 'tiktok', 'social', 'daily_clip', 'linktree'],
        [
          '2026-12-26T12:02:00.000Z',
          'page_view',
          'youtube',
          'shorts',
          'top_transfers_daily',
          'desc_link',
        ],
        [
          '2026-12-26T12:03:00.000Z',
          'game_start',
          'youtube',
          'shorts',
          'top_transfers_daily',
          'desc_link',
        ],
        ['2026-12-26T12:05:00.000Z', 'page_view', 'google', 'organic', 'seo', 'home'],
      ]),
      // Outreach_Referrals intentionally MISSING; Outreach_Attribution_Rollup has 0 data rows
      Outreach_Attribution_Rollup: createMockSheet([
        [
          'UTM Source',
          'UTM Campaign',
          'UTM Content',
          'Cookieless Landings',
          'Consented Visits',
          'Game Starts',
          'Press Kit Downloads',
          'Last Referral At',
          'Last Rollup At',
        ],
      ]),
    },
    props: {
      // Stale watermark equal to last Events row — must still full-scan since rollup has 0 data rows!
      OUTREACH_ROLLUP_EVENTS_WATERMARK_ROW: '7',
    },
  });

  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('shorts'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('SHORTS'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('reels'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('REELS'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('social'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('Social'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('outreach_email'), true);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('organic'), false);
  assert.strictEqual(env.ctx.isSupportedOutreachMedium_('cpc'), false);

  const rollupRes = env.ctx.runOutreachAttributionRollup();
  assert.ok(!rollupRes.skipped, 'Rollup must not skip when Outreach_Attribution_Rollup is empty');
  assert.ok(
    env.sheets.Outreach_Referrals,
    'runOutreachAttributionRollup must create missing Outreach_Referrals sheet'
  );
  assert.strictEqual(
    env.sheets.Outreach_Referrals._rows[0][0],
    'UTC Date',
    'Outreach_Referrals must be initialized with canonical cookieless headers'
  );
  assert.strictEqual(
    env.sheets.Outreach_Referrals._rows[0].some((h) => /visitor|session/i.test(h)),
    false,
    'Outreach_Referrals must stay strictly cookieless'
  );

  // Full scan must populate Outreach_Attribution_Rollup with youtube/shorts, instagram/reels, and tiktok/social
  const rollupRows = env.sheets.Outreach_Attribution_Rollup._rows;
  assert.strictEqual(rollupRows.length, 4, 'Expected header + 3 shorts/reels/social segment rows');
  assert.strictEqual(rollupRes.totals.consented_visits, 3);
  assert.strictEqual(rollupRes.totals.game_starts, 2);
  const rollupSources = rollupRows.slice(1).map((r) => r[0]);
  assert.ok(rollupSources.includes('youtube'), 'Rollup must include youtube shorts traffic');
  assert.ok(rollupSources.includes('instagram'), 'Rollup must include instagram reels traffic');
  assert.ok(rollupSources.includes('tiktok'), 'Rollup must include tiktok social traffic');
  assert.ok(!rollupSources.includes('google'), 'Rollup must exclude organic traffic');
  console.log(
    '  ✓ OUTREACH_UTM_MEDIUMS accepts shorts/reels/social, provisions Outreach_Referrals, and full-scans empty rollup'
  );
}

// ── Test 6: repairAnalyticsCharts for [Chart1] (12 modes) & [Chart2] (7-day MA + date gaps) ──
{
  const chart1Sheet = createMockSheet([
    [],
    [],
    ['Game Title', 'Total Starts'],
    ['Club Connect', 62],
    ['Player Chain', 19],
    ['Top Scorers', 86],
    ['Top Transfers', 129],
    ['Transfer Destination', 60],
  ]);

  const chart2Sheet = createMockSheet([
    [
      'Visitor ID',
      'Occurrences',
      '',
      'Session ID',
      'Occurrences',
      '',
      'Date',
      'Unique Visitors',
      '7-Day Moving Average',
    ],
    ['v1', 2, '', 's1', 2, '', '2026-09-14', 26, 27.3],
    ['v2', 2, '', 's2', 1, '', '2026-09-15', 44, 26.6],
    ['v3', 1, '', 's3', 1, '', '2026-09-16', 24, ''],
    ['v4', 1, '', 's4', 1, '', '2026-11-24', 3, ''],
    ['v5', 1, '', 's5', 1, '', '2026-12-16', 2, ''],
    ['v6', 1, '', 's6', 1, '', '2026-12-17', 3, ''],
  ]);

  const eventsSheet = createMockSheet([['Timestamp', 'Event Name', 'Game ID']]);

  const env = createGasEnv({
    sheets: {
      Events: eventsSheet,
      '[Chart1] Total Games Played by Game Title': chart1Sheet,
      '[Chart2] Visitor & Session Stats': chart2Sheet,
    },
  });

  // 6a. Dry-run inspects missing modes, missing MA formulas, and 21-day gap without mutating
  const dryRes = env.ctx.repairAnalyticsCharts({ dryRun: true });
  assert.strictEqual(dryRes.status, 'success');
  assert.strictEqual(dryRes.dryRun, true);
  assert.strictEqual(dryRes.chart1.missingModes.length, 8);
  for (const expectedMissing of [
    'anyone_but',
    'footy_grid',
    'linem_up',
    'more_or_less',
    'passport_fc',
    'played_with',
    'teammates',
    'this_and_that',
  ]) {
    assert.ok(
      dryRes.chart1.missingModes.includes(expectedMissing),
      `Expected ${expectedMissing} in Chart1 missingModes`
    );
  }
  assert.strictEqual(dryRes.chart2.formulasMissingBefore, 4);
  assert.strictEqual(dryRes.chart2.firstMissingFormulaDate, '2026-09-16');
  const novGap = dryRes.chart2.missingDateRanges.find(
    (g) => g.afterDate === '2026-11-24' && g.beforeDate === '2026-12-16'
  );
  assert.ok(novGap, 'Must flag the 21-day gap between 2026-11-24 and 2026-12-16');
  assert.strictEqual(novGap.missingDays, 21);
  assert.strictEqual(chart1Sheet._stats.setValuesCalls, 0, 'Dry-run must not mutate Chart1');
  assert.strictEqual(chart2Sheet._stats.setFormulasCalls, 0, 'Dry-run must not mutate Chart2');

  // 6b. Apply mode updates Chart1 to all 13 modes and restores continuous Chart2 Col I formulas
  const applyRes = env.ctx.repairAnalyticsChartsApply();
  assert.strictEqual(applyRes.status, 'success');
  assert.strictEqual(applyRes.dryRun, false);
  assert.strictEqual(applyRes.chart1.rowsUpdated, 13);
  assert.strictEqual(chart1Sheet._rows.length, 16); // 2 blank rows + header row 3 + 13 modes
  const chart1Titles = chart1Sheet._rows.slice(3, 16).map((r) => r[0]);
  const chart1Formulas = chart1Sheet._rows.slice(3, 16).map((r) => r[1]);
  assert.strictEqual(chart1Titles.length, 13);
  assert.ok(
    chart1Formulas.every((f) =>
      f.startsWith('=COUNTIFS(Events!$B$2:$B,"game_start",Events!$C$2:$C,"')
    )
  );
  for (const modeId of [
    'anyone_but',
    'club_connect',
    'footy_grid',
    'linem_up',
    'more_or_less',
    'passport_fc',
    'played_with',
    'player_chain',
    'teammates',
    'this_and_that',
    'top_scorers',
    'top_transfers',
    'transfer_destination',
  ]) {
    assert.ok(
      chart1Formulas.some((f) => f.includes(`"${modeId}"`)),
      `Chart1 must include COUNTIFS formula for ${modeId}`
    );
  }

  assert.strictEqual(applyRes.chart2.formulasRestored, 6);
  for (let rowNum = 2; rowNum <= 7; rowNum++) {
    const f = chart2Sheet._formulas.get(`${rowNum}:9`);
    assert.strictEqual(
      f,
      `=IF(G${rowNum}="","",AVERAGE(H${Math.max(2, rowNum - 6)}:H${rowNum}))`,
      `Expected continuous 7-day MA formula at I${rowNum}`
    );
  }

  // 6c. Idempotent re-run reports 0 missing modes and 0 missing MA formulas
  const idempotentDry = env.ctx.repairAnalyticsCharts({ dryRun: true });
  assert.strictEqual(idempotentDry.chart1.missingModes.length, 0);
  assert.strictEqual(idempotentDry.chart2.formulasMissingBefore, 0);

  // 6d. Optional backfillMissingDates fills static date gaps with 0 visitors and skips formula-driven Col G
  const staticChart2 = createMockSheet([
    ['', '', '', '', '', '', 'Date', 'Unique Visitors', '7-Day Moving Average'],
    ['', '', '', '', '', '', '2026-11-24', 3, ''],
    ['', '', '', '', '', '', '2026-12-16', 2, ''],
  ]);
  const envBackfill = createGasEnv({
    sheets: { '[Chart2] Visitor & Session Stats': staticChart2 },
  });
  const bfRes = envBackfill.ctx.repairAnalyticsCharts({
    dryRun: false,
    backfillMissingDates: true,
  });
  assert.strictEqual(bfRes.chart2.backfilledDateCount, 21);
  assert.strictEqual(bfRes.chart2.dateRowCount, 23);
  assert.strictEqual(bfRes.chart2.formulasRestored, 23);

  const formulaChart2 = createMockSheet(
    [
      ['', '', '', '', '', '', 'Date', 'Unique Visitors', '7-Day Moving Average'],
      ['', '', '', '', '', '', '2026-11-24', 3, ''],
      ['', '', '', '', '', '', '2026-12-16', 2, ''],
    ],
    { dateColFormula: '=SORT(UNIQUE(Events!A2:A))' }
  );
  const envFormulaSkip = createGasEnv({
    sheets: { '[Chart2] Visitor & Session Stats': formulaChart2 },
  });
  const skipRes = envFormulaSkip.ctx.repairAnalyticsCharts({
    dryRun: false,
    backfillMissingDates: true,
  });
  assert.strictEqual(skipRes.chart2.backfilledDateCount, 0);
  assert.strictEqual(skipRes.chart2.backfillSkippedReason, 'formula_driven_date_column');
  assert.strictEqual(skipRes.chart2.formulasRestored, 2);

  console.log(
    '  ✓ repairAnalyticsCharts dry-run, apply, idempotency, and Chart2 gap detection/backfill verified'
  );
}

// ── Test 7: tryAppendRowsViaSheetsV4_ respects Events maintenance write-freeze flag ──
{
  const env = createGasEnv({
    sheets: {
      Events: createMockSheet([]),
    },
  });
  const cfg = env.ctx.getEventsSheetHeaderConfig_();
  env.sheets.Events._rows.push(cfg.defaultHeaders.slice());
  env.cacheStore.set(cfg.cacheKey, JSON.stringify(cfg.defaultHeaders));
  env.cacheStore.set('sheet_spreadsheet_id_v1', JSON.stringify('test-spreadsheet-id'));

  let v4AppendCalls = 0;
  env.ctx.Sheets = {
    Spreadsheets: {
      Values: {
        append: () => {
          v4AppendCalls++;
          return { updates: { updatedRows: 1 } };
        },
        get: () => ({ values: [cfg.defaultHeaders.slice()] }),
      },
    },
  };

  // 7a. While Events maintenance write freeze is active, tryAppendRowsViaSheetsV4_ must return { ok: false, written: 0 }
  env.ctx.setEventsMaintenanceWriteFreeze_('unit_test', 360);
  assert.strictEqual(env.ctx.isEventsMaintenanceWriteFreezeActive_(), true);

  const directFrozen = env.ctx.tryAppendRowsViaSheetsV4_(
    'Events',
    cfg,
    () => [cfg.defaultHeaders.map(() => '')],
    'unit_test'
  );
  assert.strictEqual(
    directFrozen.ok,
    false,
    'tryAppendRowsViaSheetsV4_ must bypass v4 append while Events maintenance freeze is active'
  );
  assert.strictEqual(directFrozen.written, 0);
  assert.strictEqual(v4AppendCalls, 0);

  // handleAnalyticsBatch_ must fall back to acquireSheetWriteLock_ + SpreadsheetApp when frozen
  const batchFrozen = JSON.parse(
    env.ctx
      .handleAnalyticsBatch_({
        type: 'analytics_batch',
        events: [
          {
            eventName: 'game_start',
            gameId: 'top_transfers',
            url: 'https://playmaker.best/games/top_transfers.html',
          },
        ],
      })
      .getContent()
  );
  assert.strictEqual(batchFrozen.status, 'success');
  assert.strictEqual(batchFrozen.written, 1);
  assert.strictEqual(v4AppendCalls, 0, 'Sheets v4 append must not run during maintenance freeze');
  assert.strictEqual(
    env.getLockStats().docLockAcquires,
    1,
    'Frozen handleAnalyticsBatch_ must fall back to acquireSheetWriteLock_'
  );

  // 7b. Expired freeze payload must not block Sheets v4 permanently
  env.cacheStore.set(
    'events_maintenance_write_freeze_v1',
    JSON.stringify({
      active: true,
      reason: 'stale_crash',
      startedAtMs: Date.now() - 600000,
      expiresAtMs: Date.now() - 1000,
    })
  );
  assert.strictEqual(env.ctx.isEventsMaintenanceWriteFreezeActive_(), false);

  const directAfterExpiry = env.ctx.tryAppendRowsViaSheetsV4_(
    'Events',
    cfg,
    () => [cfg.defaultHeaders.map(() => '')],
    'unit_test'
  );
  assert.strictEqual(directAfterExpiry.ok, true);
  assert.strictEqual(directAfterExpiry.written, 1);
  assert.strictEqual(v4AppendCalls, 1);

  // 7c. Clearing freeze explicitly also restores v4 fast path
  env.ctx.setEventsMaintenanceWriteFreeze_('unit_test', 360);
  env.ctx.clearEventsMaintenanceWriteFreeze_();
  assert.strictEqual(env.ctx.isEventsMaintenanceWriteFreezeActive_(), false);

  console.log(
    '  ✓ tryAppendRowsViaSheetsV4_ returns { ok: false, written: 0 } during Events maintenance freeze and forces locked fallback'
  );
}

// ── Test 8: deduplicateEventsSheetColumns timeout budget, partial: true, cache clear & write-freeze cleanup ──
{
  const headersWithDups = [
    'Timestamp',
    'Event Name',
    'Game ID',
    'Display Mode',
    'Display Mode',
    'UTM Term',
    'UTM Term',
  ];
  const makeRow = (ts, dmDup, utmDup) => [ts, 'game_start', 'top_transfers', '', dmDup, '', utmDup];

  // 8a. Timer expires during merge_chunks: exits early with partial: true, deletes 0 columns, clears freeze in finally
  const chunkSheet = createMockSheet([
    headersWithDups,
    makeRow('2026-12-27T10:00:00.000Z', 'compact', 'term1'),
    makeRow('2026-12-27T10:05:00.000Z', 'full', 'term2'),
  ]);
  const envChunkTimeout = createGasEnv({ sheets: { Events: chunkSheet } });
  let chunkChecks = 0;
  let freezeObservedDuringMerge = false;
  const origGetRange = chunkSheet.getRange.bind(chunkSheet);
  chunkSheet.getRange = (r, c, nr, nc) => {
    if (r === 2) {
      freezeObservedDuringMerge = envChunkTimeout.ctx.isEventsMaintenanceWriteFreezeActive_();
    }
    return origGetRange(r, c, nr, nc);
  };
  const chunkRes = envChunkTimeout.ctx.deduplicateEventsSheetColumns({
    dryRun: false,
    chunkSize: 1,
    timer: {
      isExpired: () => {
        chunkChecks++;
        return chunkChecks > 1; // Allow chunk 1, expire before chunk 2
      },
    },
  });
  assert.strictEqual(chunkRes.status, 'success');
  assert.strictEqual(chunkRes.partial, true);
  assert.strictEqual(chunkRes.partialStage, 'merge_chunks');
  assert.strictEqual(chunkRes.chunksProcessed, 1);
  assert.strictEqual(chunkRes.columnsDeleted, 0);
  assert.strictEqual(chunkRes.remainingDuplicateColumns, 2);
  assert.strictEqual(
    freezeObservedDuringMerge,
    true,
    'Maintenance write freeze must be active while deduplicateEventsSheetColumns runs'
  );
  assert.strictEqual(
    envChunkTimeout.ctx.isEventsMaintenanceWriteFreezeActive_(),
    false,
    'Maintenance write freeze must be cleared in finally after partial chunk timeout'
  );
  assert.strictEqual(envChunkTimeout.getLockStats().docLockHeld, false);

  // 8b. Timer expires mid-way through delete_columns: exits with partial: true, clears header cache & freeze in finally
  const delSheet = createMockSheet([
    headersWithDups,
    makeRow('2026-12-27T10:00:00.000Z', 'compact', 'term1'),
  ]);
  const envDelTimeout = createGasEnv({ sheets: { Events: delSheet } });
  const evCacheKey = envDelTimeout.ctx.getEventsSheetHeaderConfig_().cacheKey;
  envDelTimeout.cacheStore.set(evCacheKey, JSON.stringify(headersWithDups));

  let freezeObservedDuringDelete = false;
  let cachePresentDuringDelete = true;
  const origDeleteCol = delSheet.deleteColumn.bind(delSheet);
  delSheet.deleteColumn = (colPos) => {
    freezeObservedDuringDelete = envDelTimeout.ctx.isEventsMaintenanceWriteFreezeActive_();
    cachePresentDuringDelete = envDelTimeout.cacheStore.has(evCacheKey);
    origDeleteCol(colPos);
    // Simulate another process re-populating cache mid-run to verify finally invalidates it again
    envDelTimeout.cacheStore.set(evCacheKey, JSON.stringify(headersWithDups));
  };

  let delChecks = 0;
  const delRes = envDelTimeout.ctx.deduplicateEventsSheetColumns({
    dryRun: false,
    chunkSize: 10,
    timer: {
      isExpired: () => {
        delChecks++;
        // Check 1: chunk 1 (false), Check 2: first deleteColumn (false), Check 3: second deleteColumn (true)
        return delChecks >= 3;
      },
    },
  });
  assert.strictEqual(delRes.status, 'success');
  assert.strictEqual(delRes.partial, true);
  assert.strictEqual(delRes.partialStage, 'delete_columns');
  assert.strictEqual(delRes.columnsDeleted, 1);
  assert.strictEqual(delRes.remainingDuplicateColumns, 1);
  assert.strictEqual(delRes.uniqueColumnsAfter, 6);
  assert.strictEqual(delRes.cacheCleared, true);
  assert.strictEqual(freezeObservedDuringDelete, true);
  assert.strictEqual(
    cachePresentDuringDelete,
    false,
    'SHEET_HEADERS_CACHE_KEY_EVENTS must be cleared before first deleteColumn'
  );
  assert.strictEqual(
    envDelTimeout.cacheStore.has(evCacheKey),
    false,
    'SHEET_HEADERS_CACHE_KEY_EVENTS must be cleared again in finally after partial deletion'
  );
  assert.strictEqual(
    envDelTimeout.ctx.isEventsMaintenanceWriteFreezeActive_(),
    false,
    'Maintenance write freeze must be cleared in finally after partial deletion'
  );
  assert.strictEqual(envDelTimeout.getLockStats().docLockHeld, false);

  console.log(
    '  ✓ deduplicateEventsSheetColumns exits early with partial: true on timer expiry and clears cache & freeze in finally'
  );
}

// ── Test 9: repairAnalyticsCharts preserves blank/non-date Chart2 rows & guards formula-driven Col H ──
{
  // 9a. Chart2 with blank and non-date rows between date rows: formulas must target exact sheetRow
  const sparseChart2 = createMockSheet([
    ['', '', '', '', '', '', 'Date', 'Unique Visitors', '7-Day Moving Average'],
    ['', '', '', '', '', '', '2026-12-10', 10, ''], // row 2
    ['', '', '', '', '', '', '', '', ''], // row 3 (blank)
    ['', '', '', '', '', '', '2026-12-11', 20, ''], // row 4
    ['', '', '', '', '', '', 'Section Total', 999, 'KEEP_ME'], // row 5 (non-date)
    ['', '', '', '', '', '', '2026-12-12', 30, ''], // row 6
    ['', '', '', '', '', '', '2026-12-13', 40, ''], // row 7
  ]);

  const envSparse = createGasEnv({
    sheets: { '[Chart2] Visitor & Session Stats': sparseChart2 },
  });
  const sparseRes = envSparse.ctx.repairAnalyticsCharts({ dryRun: false });
  assert.strictEqual(sparseRes.status, 'success');
  assert.strictEqual(sparseRes.chart2.dateRowCount, 4);
  assert.strictEqual(sparseRes.chart2.formulasRestored, 4);

  // Verify exact sheetRow formula targets (rows 2, 4, 6, 7)
  assert.strictEqual(
    sparseChart2._formulas.get('2:9'),
    '=IF(G2="","",AVERAGE(H2:H2))',
    'Row 2 must receive moving average formula'
  );
  assert.strictEqual(
    sparseChart2._formulas.get('4:9'),
    '=IF(G4="","",AVERAGE(H2:H4))',
    'Row 4 must receive moving average formula at its exact sheetRow'
  );
  assert.strictEqual(
    sparseChart2._formulas.get('6:9'),
    '=IF(G6="","",AVERAGE(H2:H6))',
    'Row 6 must receive moving average formula at its exact sheetRow'
  );
  assert.strictEqual(
    sparseChart2._formulas.get('7:9'),
    '=IF(G7="","",AVERAGE(H2:H7))',
    'Row 7 must receive moving average formula at its exact sheetRow'
  );

  // Blank row 3 and non-date row 5 must NOT be overwritten
  assert.strictEqual(sparseChart2._formulas.has('3:9'), false, 'Blank row 3 must remain untouched');
  assert.strictEqual(sparseChart2._rows[2][8], '', 'Blank row 3 value must remain blank');
  assert.strictEqual(
    sparseChart2._formulas.has('5:9'),
    false,
    'Non-date row 5 must not have a moving average formula written'
  );
  assert.strictEqual(
    sparseChart2._rows[4][8],
    'KEEP_ME',
    'Non-date row 5 existing cell value must be preserved'
  );

  // 9b. Formula-driven Column H (Unique Visitors) with backfillMissingDates: true must NOT overwrite Col H formulas
  const formulaVisitorsChart2 = createMockSheet([
    ['', '', '', '', '', '', 'Date', 'Unique Visitors', '7-Day Moving Average'],
    ['', '', '', '', '', '', '2026-11-24', 3, ''], // row 2
    ['', '', '', '', '', '', '2026-12-16', 2, ''], // row 3 (21-day gap)
  ]);
  const colHFormulaRow2 = '=COUNTIFS(Events!$A$2:$A,G2)';
  const colHFormulaRow3 = '=COUNTIFS(Events!$A$2:$A,G3)';
  formulaVisitorsChart2._formulas.set('2:8', colHFormulaRow2);
  formulaVisitorsChart2._formulas.set('3:8', colHFormulaRow3);

  const envFormulaH = createGasEnv({
    sheets: { '[Chart2] Visitor & Session Stats': formulaVisitorsChart2 },
  });
  const formulaHRes = envFormulaH.ctx.repairAnalyticsCharts({
    dryRun: false,
    backfillMissingDates: true,
  });
  assert.strictEqual(formulaHRes.status, 'success');
  assert.strictEqual(formulaHRes.chart2.backfilledDateCount, 0);
  assert.strictEqual(
    formulaHRes.chart2.backfillSkippedReason,
    'formula_driven_visitors_column',
    'Formula-driven Column H must skip static backfill'
  );
  assert.strictEqual(
    formulaVisitorsChart2._stats.setValuesCalls,
    0,
    'Must not call setValues on Column G or Column H when Column H is formula-driven'
  );
  assert.strictEqual(formulaVisitorsChart2._formulas.get('2:8'), colHFormulaRow2);
  assert.strictEqual(formulaVisitorsChart2._formulas.get('3:8'), colHFormulaRow3);
  assert.strictEqual(formulaHRes.chart2.formulasRestored, 2);
  assert.strictEqual(formulaVisitorsChart2._formulas.get('2:9'), '=IF(G2="","",AVERAGE(H2:H2))');
  assert.strictEqual(formulaVisitorsChart2._formulas.get('3:9'), '=IF(G3="","",AVERAGE(H2:H3))');

  console.log(
    '  ✓ repairAnalyticsCharts writes Chart2 formulas to exact sheetRow targets and preserves formula-driven Column H'
  );
}

console.log('✅ All GAS Header Lock, Events Cleanup, Outreach & Chart Repair Tests passed!');
