'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  let reads = 0;
  let writes = 0;

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValues() {
        reads++;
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
        writes++;
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setValues(vals) {
        writes++;
        for (let r = 0; r < vals.length; r++) {
          while (rows.length < startRow + r) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            while (rows[startRow - 1 + r].length < startCol + c) rows[startRow - 1 + r].push('');
            rows[startRow - 1 + r][startCol - 1 + c] = vals[r][c];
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
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _rows: rows,
    getStats: () => ({ reads, writes }),
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      writes++;
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => {
        reads++;
        return rows.map((r) => [...r]);
      },
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function createMockCache() {
  const store = new Map();
  return {
    _store: store,
    get: (key) => (store.has(key) ? store.get(key) : null),
    getAll: (keys) => {
      const out = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    put: (key, value) => {
      store.set(key, String(value));
    },
    putAll: (entries) => {
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, String(v));
      }
    },
  };
}

function loadGasSandbox({
  sourceFile = 'google-apps-script.js',
  geminiKey = '',
  adminToken = '',
  sheets = {},
  urlFetchHandler = null,
  cache = null,
  cacheService = undefined,
  lockService = undefined,
  extraProps = {},
}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, sourceFile), 'utf8');
  const urlFetchCalls = [];
  const insertedSheets = [];
  let sheetLookups = 0;

  const mockCache = cache !== null ? cache : createMockCache();
  const propStore = new Map(Object.entries(extraProps || {}));
  if (geminiKey) propStore.set('GEMINI_API_KEY', geminiKey);
  if (adminToken) propStore.set('ADMIN_API_TOKEN', adminToken);

  const lockStats = {
    getScriptLockCalls: 0,
    getDocumentLockCalls: 0,
    tryLockCalls: 0,
    releaseLockCalls: 0,
  };
  const defaultLockService = {
    getScriptLock: () => {
      lockStats.getScriptLockCalls++;
      return {
        tryLock: () => {
          lockStats.tryLockCalls++;
          return true;
        },
        releaseLock: () => {
          lockStats.releaseLockCalls++;
        },
      };
    },
    getDocumentLock: () => {
      lockStats.getDocumentLockCalls++;
      return {
        tryLock: () => {
          lockStats.tryLockCalls++;
          return true;
        },
        releaseLock: () => {
          lockStats.releaseLockCalls++;
        },
      };
    },
  };

  const mockSpreadsheet = {
    getSheetByName: (name) => {
      sheetLookups++;
      return sheets[name] || null;
    },
    insertSheet: (name) => {
      insertedSheets.push(name);
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService:
      cacheService !== undefined
        ? cacheService
        : {
            getScriptCache: () => mockCache,
          },
    LockService: lockService !== undefined ? lockService : defaultLockService,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (propStore.has(key) ? propStore.get(key) : ''),
        getProperties: () => Object.fromEntries(propStore.entries()),
        setProperty: (key, val) => {
          propStore.set(key, String(val));
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      newDataValidation: () => ({
        requireValueInList() {
          return this;
        },
        setAllowInvalid() {
          return this;
        },
        build() {
          return {};
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        urlFetchCalls.push({ url: String(url), opts });
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          accepted: false,
                          reason: 'Rejected by referee.',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
        };
      },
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
    HtmlService: {
      createHtmlOutput: (html) => ({ html }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(
    gasCode +
      '\nthis.VAR_RATE_LIMIT_WINDOW_SEC = VAR_RATE_LIMIT_WINDOW_SEC;' +
      '\nthis.VAR_ANON_POOL_MAX_PER_WINDOW = VAR_ANON_POOL_MAX_PER_WINDOW;' +
      '\nthis.VAR_GLOBAL_MAX_PER_DAY = VAR_GLOBAL_MAX_PER_DAY;',
    sandbox,
    { filename: sourceFile }
  );
  return {
    sandbox,
    sheets,
    urlFetchCalls,
    insertedSheets,
    mockCache,
    propStore,
    lockStats,
    getSheetLookups: () => sheetLookups,
  };
}

function runTests() {
  console.log('=== Testing GAS Admin Auth, repair_feedback Removal & VAR Rate Limiting ===');

  // 1. Constant-time comparison & fail-closed behavior when ADMIN_API_TOKEN is unset
  {
    const { sandbox } = loadGasSandbox({ adminToken: '' });
    assert.strictEqual(sandbox.constantTimeEquals('secret', 'secret'), true);
    assert.strictEqual(sandbox.constantTimeEquals('secret', 'secreT'), false);
    assert.strictEqual(sandbox.constantTimeEquals('secret', 'secret1'), false);
    assert.strictEqual(sandbox.constantTimeEquals('secret', 'sec'), false);
    assert.strictEqual(sandbox.constantTimeEquals(null, 'secret'), false);
    assert.strictEqual(
      sandbox.isValidAdminToken('anything'),
      false,
      'Must fail closed when ADMIN_API_TOKEN is unset'
    );
    assert.strictEqual(sandbox.isValidAdminToken(''), false);
    console.log('  ✓ constantTimeEquals and fail-closed isValidAdminToken work as expected');
  }

  // 3. Unauthenticated puzzle_audit, get_approved_reviews, mark_review_applied, and repair_feedback fail closed
  {
    const reviewSheet = createMockSheet([
      [
        'Timestamp',
        'Target Date',
        'Game ID',
        'Puzzle #',
        'Field / Player',
        'Current Value',
        'Suggested / Correct',
        'Reason / Note',
        'Status (Action)',
        'Applied Date',
      ],
      [
        '2026-12-15T00:00:00Z',
        '2026-12-16',
        'this_and_that',
        1,
        'answer_names',
        '',
        'Ronaldinho',
        'Verified',
        'Approved',
        '',
      ],
    ]);
    const feedbackSheet = createMockSheet([
      ['Timestamp', 'Category', 'Message', 'Email', 'Visitor ID', 'Session ID', 'URL'],
      [
        '2026-12-15T00:00:00Z',
        '12345678-1234-1234-1234-1234567890ab',
        'sess-1',
        'bug',
        'shifted msg',
        '',
        'https://playmaker.best/',
      ],
    ]);
    const { sandbox, sheets, insertedSheets, getSheetLookups } = loadGasSandbox({
      adminToken: 'super-secret-admin-token',
      sheets: {
        'Puzzle Review': reviewSheet,
        Feedback: feedbackSheet,
      },
    });

    // Unauthenticated puzzle_audit
    const auditRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({ type: 'puzzle_audit', status: 'INERT_AUDIT_MARKER' }),
          },
        })
        .getContent()
    );
    assert.strictEqual(auditRes.status, 'error');
    assert.strictEqual(auditRes.message, 'Unauthorized');

    // Wrong token puzzle_audit
    const auditWrongRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'wrong-token',
              status: 'INERT_AUDIT_MARKER',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(auditWrongRes.status, 'error');
    assert.strictEqual(auditWrongRes.message, 'Unauthorized');

    // Unauthenticated mark_review_applied
    const markRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_review_applied',
              rowIndex: 2,
              gameId: 'this_and_that',
              puzzleNum: 1,
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(markRes.status, 'error');
    assert.strictEqual(markRes.message, 'Unauthorized');

    // get_approved_reviews via GET is removed (fails closed even with valid query-string adminToken)
    const reviewsGetRes = JSON.parse(
      sandbox.doGet({ parameter: { action: 'get_approved_reviews' } }).getContent()
    );
    assert.strictEqual(reviewsGetRes.status, 'error');
    assert.strictEqual(reviewsGetRes.message, 'Unsupported action');
    assert.strictEqual(reviewsGetRes.approved, undefined);

    const reviewsGetWithTokenRes = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_approved_reviews', adminToken: 'valid-cron-token-123' },
        })
        .getContent()
    );
    assert.strictEqual(reviewsGetWithTokenRes.status, 'error');
    assert.strictEqual(reviewsGetWithTokenRes.message, 'Unsupported action');
    assert.strictEqual(reviewsGetWithTokenRes.approved, undefined);

    const reviewsPostRes = JSON.parse(
      sandbox
        .doPost({
          postData: { contents: JSON.stringify({ type: 'get_approved_reviews' }) },
        })
        .getContent()
    );
    assert.strictEqual(reviewsPostRes.status, 'error');
    assert.strictEqual(reviewsPostRes.message, 'Unauthorized');
    assert.strictEqual(reviewsPostRes.approved, undefined);

    // repair_feedback via doGet must not invoke repairFeedbackSheet or mutate Feedback
    const repairRes = JSON.parse(
      sandbox.doGet({ parameter: { action: 'repair_feedback' } }).getContent()
    );
    assert.strictEqual(repairRes.status, 'error');
    assert.strictEqual(repairRes.repairedRows, undefined);

    // Zero sheet reads, writes, or inserts occurred
    assert.strictEqual(
      getSheetLookups(),
      0,
      'Unauthenticated/removed routes must not access spreadsheets'
    );
    assert.strictEqual(
      insertedSheets.length,
      0,
      'Unauthenticated/removed routes must not insert sheets'
    );
    assert.strictEqual(reviewSheet.getStats().reads, 0);
    assert.strictEqual(reviewSheet.getStats().writes, 0);
    assert.strictEqual(feedbackSheet.getStats().reads, 0);
    assert.strictEqual(feedbackSheet.getStats().writes, 0);
    assert.strictEqual(sheets['Puzzle Audits'], undefined);
    console.log(
      '  ✓ Unauthenticated admin routes and repair_feedback fail closed with zero sheet access'
    );
  }

  // 4. Authenticated admin routes succeed via POST body
  {
    const reviewSheet = createMockSheet([
      [
        'Timestamp',
        'Target Date',
        'Game ID',
        'Puzzle #',
        'Field / Player',
        'Current Value',
        'Suggested / Correct',
        'Reason / Note',
        'Status (Action)',
        'Applied Date',
      ],
      [
        '2026-12-15T00:00:00Z',
        '2026-12-16',
        'this_and_that',
        1,
        'answer_names',
        '',
        'Ronaldinho',
        'Verified',
        'Approved',
        '',
      ],
    ]);
    const { sandbox, sheets } = loadGasSandbox({
      adminToken: 'valid-cron-token-123',
      sheets: { 'Puzzle Review': reviewSheet },
    });

    const reviewsRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'get_approved_reviews',
              adminToken: 'valid-cron-token-123',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(reviewsRes.status, 'success');
    assert.strictEqual(reviewsRes.approved.length, 1);
    assert.strictEqual(reviewsRes.approved[0].correct, 'Ronaldinho');

    const markRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'mark_review_applied',
              adminToken: 'valid-cron-token-123',
              rowIndex: 2,
              gameId: 'this_and_that',
              puzzleNum: 1,
              appliedDate: '2026-12-16T00:00:00Z',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(markRes.status, 'success');

    const auditRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'puzzle_audit',
              adminToken: 'valid-cron-token-123',
              targetDate: '2026-12-16',
              puzzleNum: 10,
              status: 'PASS',
              gamesAudited: 'all',
              issuesCount: 0,
              fixesCount: 0,
              execTimeSec: 1.5,
              summary: 'All clear',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(auditRes.status, 'success');
    assert.ok(sheets['Puzzle Audits'] && sheets['Puzzle Audits']._rows.length === 2);
    console.log(
      '  ✓ Authenticated get_approved_reviews, mark_review_applied, and puzzle_audit succeed'
    );
  }

  // 5. VAR check input validation rejects disallowed gameId and oversized fields before UrlFetchApp.fetch
  {
    const { sandbox, urlFetchCalls, getSheetLookups } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
    });

    const badCases = [
      { type: 'var_check', guess: 'Messi' },
      { type: 'var_check', gameId: 'evil_game', guess: 'Messi' },
      { type: 'var_check', gameId: 'top_transfers', guess: '   ' },
      { type: 'var_check', gameId: 'top_transfers', guess: 'A'.repeat(101) },
      { type: 'var_check', gameId: 'top_transfers', guess: 'Messi', theme: 'T'.repeat(201) },
      { type: 'var_check', gameId: 'top_transfers', guess: 'Messi', context: 'C'.repeat(601) },
    ];

    for (const payload of badCases) {
      const res = JSON.parse(
        sandbox
          .doPost({
            postData: { contents: JSON.stringify(payload) },
          })
          .getContent()
      );
      assert.strictEqual(
        res.status,
        'error',
        `Expected error for payload: ${JSON.stringify(payload)}`
      );
      assert.strictEqual(res.accepted, false);
      assert.strictEqual(res.isError, true);
    }
    assert.strictEqual(
      urlFetchCalls.length,
      0,
      'Invalid VAR inputs must never trigger UrlFetchApp.fetch'
    );
    assert.strictEqual(getSheetLookups(), 0, 'Invalid VAR inputs must never write to sheets');
    console.log(
      '  ✓ VAR input validation rejects bad gameId and oversized fields with zero API/sheet calls'
    );
  }

  // 6. VAR check server-side rate limiting throttles per-visitor and global floods before UrlFetchApp.fetch
  {
    const { sandbox, urlFetchCalls } = loadGasSandbox({ geminiKey: 'test-gemini-key' });

    // 5 calls from same visitor succeed; 6th is rate-limited
    for (let i = 0; i < 5; i++) {
      const res = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                guess: 'Lionel Messi',
                visitorId: 'visitor-abc',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'success');
      assert.strictEqual(res.rateLimited, undefined);
    }
    assert.strictEqual(urlFetchCalls.length, 5);

    const throttled = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              guess: 'Lionel Messi',
              visitorId: 'visitor-abc',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(throttled.status, 'error');
    assert.strictEqual(throttled.rateLimited, true);
    assert.strictEqual(throttled.isError, true);
    assert.strictEqual(
      urlFetchCalls.length,
      5,
      'Rate-limited call must not invoke UrlFetchApp.fetch'
    );

    // Global limit: 25 more calls across distinct visitors reach 30 total, then 31st is globally rate-limited
    for (let i = 0; i < 25; i++) {
      const res = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                guess: 'Lionel Messi',
                visitorId: 'other-visitor-' + i,
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'success');
    }
    assert.strictEqual(urlFetchCalls.length, 30);

    const globalThrottled = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              guess: 'Lionel Messi',
              visitorId: 'brand-new-visitor',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(globalThrottled.status, 'error');
    assert.strictEqual(globalThrottled.rateLimited, true);
    assert.strictEqual(
      urlFetchCalls.length,
      30,
      'Globally rate-limited call must not invoke UrlFetchApp.fetch'
    );
    console.log(
      '  ✓ VAR per-visitor and global rate limits throttle excessive calls before UrlFetchApp.fetch'
    );
  }

  // 7. Public routes (feedback, events, get_overrides, bare doGet) remain functional for anonymous visitors
  {
    const overridesSheet = createMockSheet([
      [
        'Timestamp',
        'Game ID',
        'Puzzle Number',
        'Player Name',
        'Stat',
        'Fee Amount',
        'Year',
        'From Club',
        'To Club',
        'Goals',
        'Reason',
        'Status',
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        1,
        'Pending Player',
        '',
        0,
        '2020',
        '',
        '',
        0,
        'Pending',
        'Pending',
      ],
      [
        '2026-12-15T00:00:00Z',
        'top_transfers',
        1,
        'Approved Player',
        '',
        0,
        '2020',
        '',
        '',
        0,
        'Approved',
        'Approved',
      ],
    ]);
    const { sandbox, sheets } = loadGasSandbox({
      adminToken: 'secret',
      sheets: { 'Puzzle Overrides': overridesSheet },
    });

    const fbRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'feedback',
              category: 'bug',
              message: 'Great game!',
              url: 'https://playmaker.best/games/top_transfers.html',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(fbRes.status, 'success');
    assert.strictEqual(sheets['Feedback']._rows.length, 2);

    const evRes = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'event',
              eventName: 'game_start',
              gameId: 'top_transfers',
              url: 'https://playmaker.best/games/top_transfers.html',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(evRes.status, 'success');
    assert.strictEqual(sheets['Events']._rows.length, 2);

    const ovRes = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '1' },
        })
        .getContent()
    );
    assert.strictEqual(ovRes.status, 'success');
    assert.strictEqual(ovRes.overrides.length, 1);
    assert.strictEqual(ovRes.overrides[0].player_name, 'Approved Player');

    const healthRes = sandbox.doGet({ parameter: {} });
    assert.ok(healthRes.html && healthRes.html.includes('FootyArcade'));
    console.log(
      '  ✓ Public routes (feedback, events, get_overrides, bare health check) remain functional'
    );
  }

  // 8. Fail-closed when CacheService throws, returns null, or is unavailable (0 UrlFetchApp.fetch calls)
  {
    const failingCache = {
      get() {
        throw new Error('Simulated ScriptCache failure');
      },
      put() {},
    };
    const { sandbox, urlFetchCalls } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      cache: failingCache,
    });

    for (let i = 0; i < 35; i++) {
      const res = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                guess: 'Test Player',
                visitorId: 'same-visitor',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(res.status, 'error');
      assert.strictEqual(res.accepted, false);
      assert.strictEqual(res.isError, true);
      assert.strictEqual(res.rateLimited, true);
    }
    assert.strictEqual(
      urlFetchCalls.length,
      0,
      'Failing CacheService must fail closed with 0 Gemini calls'
    );

    // Null script cache
    const nullCacheCtx = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      cacheService: { getScriptCache: () => null },
    });
    const nullCacheRes = nullCacheCtx.sandbox.checkAndIncrementVarRateLimit('v1', '');
    assert.strictEqual(nullCacheRes.allowed, false);
    assert.strictEqual(nullCacheRes.scope, 'error');

    // Undefined CacheService
    const undefCacheCtx = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      cacheService: null,
    });
    const undefCacheRes = undefCacheCtx.sandbox.checkAndIncrementVarRateLimit('v1', '');
    assert.strictEqual(undefCacheRes.allowed, false);
    assert.strictEqual(undefCacheRes.scope, 'error');
    console.log(
      '  ✓ VAR rate limiter fails closed on CacheService exception, null cache, or missing CacheService'
    );
  }

  // 9. LockService acquisition, timeout handling, and safe releaseLock() in finally
  {
    // Normal invocation acquires and releases script lock every time
    const { sandbox, lockStats } = loadGasSandbox({ geminiKey: 'test-gemini-key' });
    const rl1 = sandbox.checkAndIncrementVarRateLimit('lock-visitor', '');
    assert.strictEqual(rl1.allowed, true);
    assert.strictEqual(lockStats.getScriptLockCalls, 1);
    assert.strictEqual(lockStats.tryLockCalls, 1);
    assert.strictEqual(lockStats.releaseLockCalls, 1);

    // Failed tryLock() returns { allowed: false, scope: 'error' } and must NOT call releaseLock()
    let timeoutReleaseCalls = 0;
    const timeoutCtx = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      lockService: {
        getScriptLock: () => ({
          tryLock: () => false,
          releaseLock: () => {
            timeoutReleaseCalls++;
            throw new Error('releaseLock must not be called when tryLock failed');
          },
        }),
      },
    });
    const rlTimeout = timeoutCtx.sandbox.checkAndIncrementVarRateLimit('v1', '');
    assert.strictEqual(rlTimeout.allowed, false);
    assert.strictEqual(rlTimeout.scope, 'error');
    assert.strictEqual(
      timeoutReleaseCalls,
      0,
      'releaseLock must not be called when tryLock returns false'
    );

    // Unavailable LockService fails closed
    const noLockCtx = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      lockService: null,
    });
    const noLockRes = noLockCtx.sandbox.checkAndIncrementVarRateLimit('v1', '');
    assert.strictEqual(noLockRes.allowed, false);
    assert.strictEqual(noLockRes.scope, 'error');
    console.log(
      '  ✓ LockService.getScriptLock() is acquired/released on every check and fails closed on timeout'
    );
  }

  // 10. Corrupted/non-numeric cache counter values fail closed
  {
    const { sandbox, mockCache } = loadGasSandbox({ geminiKey: 'test-gemini-key' });
    const nowMs = Date.now();
    const bucket = Math.floor(nowMs / (sandbox.VAR_RATE_LIMIT_WINDOW_SEC * 1000));
    mockCache.put('var_rl_g_' + bucket, 'corrupted-count');
    const res = sandbox.checkAndIncrementVarRateLimit('v1', '');
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.scope, 'error');
    console.log('  ✓ Corrupted rate-limit counter values fail closed');
  }

  // 11. Global daily budget cap across 35 one-minute windows, CacheService eviction persistence, and UTC day rollover
  {
    const { sandbox, urlFetchCalls, mockCache, lockStats } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
    });
    const dailyCap = sandbox.VAR_GLOBAL_MAX_PER_DAY;
    assert.ok(
      typeof dailyCap === 'number' && dailyCap > 0 && dailyCap <= 500,
      `Expected safe daily cap, got ${dailyCap}`
    );

    const vmDate = vm.runInContext('Date', sandbox);
    const origNow = vmDate.now;
    let fakeNow = Date.UTC(2026, 11, 17, 1, 0, 0);
    vmDate.now = () => fakeNow;

    try {
      let blockedByDaily = 0;
      for (let win = 0; win < 35; win++) {
        fakeNow = Date.UTC(2026, 11, 17, 1, 0, 0) + win * 60 * 1000;
        for (let req = 0; req < 30; req++) {
          const res = JSON.parse(
            sandbox
              .doPost({
                postData: {
                  contents: JSON.stringify({
                    type: 'var_check',
                    gameId: 'top_scorers',
                    guess: `Player ${win}-${req}`,
                    visitorId: `rotated-v-${win}-${req}`,
                  }),
                },
              })
              .getContent()
          );
          if (res.rateLimited) {
            blockedByDaily++;
          }
        }
      }

      assert.strictEqual(
        urlFetchCalls.length,
        dailyCap,
        `Expected exactly ${dailyCap} Gemini calls before daily cap blocked further requests`
      );
      assert.strictEqual(blockedByDaily, 35 * 30 - dailyCap);
      assert.ok(
        lockStats.getScriptLockCalls >= 35 * 30,
        'LockService must be called on every rate-limit check'
      );

      // Simulate 6-hour CacheService eviction on the same UTC day: PropertiesService backup keeps daily cap enforced
      mockCache._store.clear();
      fakeNow = Date.UTC(2026, 11, 17, 9, 0, 0);
      const afterEviction = sandbox.checkAndIncrementVarRateLimit('post-eviction-visitor', '');
      assert.strictEqual(
        afterEviction.allowed,
        false,
        'Daily cap must remain enforced via Script Properties after CacheService eviction'
      );
      assert.strictEqual(
        afterEviction.scope,
        'daily',
        'Daily cap scope must remain daily after CacheService eviction'
      );

      // Advance to next UTC day: daily counter resets
      fakeNow = Date.UTC(2026, 11, 18, 0, 1, 0);
      const nextDay = sandbox.checkAndIncrementVarRateLimit('next-day-visitor', '');
      assert.strictEqual(nextDay.allowed, true);
    } finally {
      vmDate.now = origNow;
    }
    console.log(
      `  ✓ Global daily cap (${dailyCap}/UTC day) blocks multi-window floods, survives cache eviction, and resets next UTC day`
    );
  }

  // 12. VAR ruling deduplication cache blunts rotated-visitorId floods without consuming rate-limit budget or Gemini calls
  {
    const { sandbox, urlFetchCalls, lockStats } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
    });

    // First appeal for (top_transfers, puzzleId=42, "Kylian Mbappé") hits Gemini once
    const first = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleId: 'tt-42',
              puzzleNum: 42,
              theme: 'Real Madrid',
              guess: 'Kylian Mbappé',
              visitorId: 'visitor-1',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(first.status, 'success');
    assert.strictEqual(first.isError, false);
    assert.strictEqual(urlFetchCalls.length, 1);
    const locksAfterFirst = lockStats.getScriptLockCalls;

    // 50 repeated identical appeals with rotated visitorIds and varied case/accents/whitespace
    for (let i = 0; i < 50; i++) {
      const dup = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_transfers',
                puzzleId: 'tt-42',
                puzzleNum: 42,
                theme: 'Real Madrid',
                guess: i % 2 === 0 ? '  kylian mbappe  ' : 'KYLIAN MBAPPÉ!',
                visitorId: 'rotated-attacker-' + i,
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(dup.status, 'success');
      assert.strictEqual(dup.accepted, first.accepted);
      assert.strictEqual(dup.reason, first.reason);
      assert.strictEqual(dup.rateLimited, undefined);
    }
    assert.strictEqual(
      urlFetchCalls.length,
      1,
      'Cached VAR ruling must not trigger additional Gemini calls'
    );
    assert.strictEqual(
      lockStats.getScriptLockCalls,
      locksAfterFirst,
      'Cached VAR ruling must not consume rate-limit budget'
    );

    // Error rulings (e.g. upstream failure) must NOT be cached
    const errCtx = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      urlFetchHandler: () => ({
        getResponseCode: () => 500,
        getContentText: () => 'Internal Server Error',
      }),
    });
    const err1 = JSON.parse(
      errCtx.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleId: 'tt-99',
              guess: 'Erling Haaland',
              visitorId: 'v-err-1',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(err1.isError, true);
    const callsAfterErr1 = errCtx.urlFetchCalls.length;
    const err2 = JSON.parse(
      errCtx.sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleId: 'tt-99',
              guess: 'Erling Haaland',
              visitorId: 'v-err-2',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(err2.isError, true);
    assert.ok(errCtx.urlFetchCalls.length > callsAfterErr1, 'Error rulings must not be cached');
    console.log(
      '  ✓ VAR ruling deduplication cache serves repeated appeals with 0 extra Gemini/budget calls and skips error rulings'
    );
  }

  // 13. Ephemeral varClientToken isolation, anonymous pool cap, and rateLimitScope/retryAfterSec metadata
  {
    const { sandbox, mockCache } = loadGasSandbox({ geminiKey: 'test-gemini-key' });
    assert.strictEqual(
      sandbox.VAR_ANON_POOL_MAX_PER_WINDOW,
      20,
      'VAR_ANON_POOL_MAX_PER_WINDOW must be 20'
    );

    const vmDate = vm.runInContext('Date', sandbox);
    const origNow = vmDate.now;
    // Pin time 18 seconds into a 60s window => 42s remaining
    const fixedNow = Date.UTC(2026, 11, 17, 12, 0, 18);
    vmDate.now = () => fixedNow;
    const expectedBucket = Math.floor(fixedNow / (sandbox.VAR_RATE_LIMIT_WINDOW_SEC * 1000));

    try {
      // 13a. 6 distinct non-consenting varClientToken appeals succeed in one window
      for (let i = 1; i <= 6; i++) {
        const res = JSON.parse(
          sandbox
            .doPost({
              postData: {
                contents: JSON.stringify({
                  type: 'var_check',
                  gameId: 'top_scorers',
                  puzzleId: 'anon-iso-' + i,
                  guess: 'Anon Player ' + i,
                  varClientToken: 'ephem-token-' + i,
                }),
              },
            })
            .getContent()
        );
        assert.strictEqual(
          res.rateLimited,
          undefined,
          `Distinct varClientToken #${i} should not collide on shared anon bucket`
        );
        assert.strictEqual(
          mockCache.get(`var_rl_v_${expectedBucket}_anon_ephem-token-${i}`),
          '1',
          `Token #${i} should increment its isolated anon_<tokenKey> bucket`
        );
      }
      assert.strictEqual(
        mockCache.get(`var_rl_anon_pool_${expectedBucket}`),
        '6',
        'Anonymous pool counter must track all 6 non-consenting appeals'
      );

      // 13b. Single varClientToken hits the 5-per-minute visitor cap with rateLimitScope & retryAfterSec
      for (let i = 1; i <= 5; i++) {
        const res = JSON.parse(
          sandbox
            .doPost({
              postData: {
                contents: JSON.stringify({
                  type: 'var_check',
                  gameId: 'top_scorers',
                  puzzleId: 'single-tok-' + i,
                  guess: 'Single Token Player ' + i,
                  varClientToken: 'single-abuse-token',
                }),
              },
            })
            .getContent()
        );
        assert.strictEqual(res.rateLimited, undefined, `Appeal #${i} for single token should pass`);
      }
      const sixthSingle = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                puzzleId: 'single-tok-6',
                guess: 'Single Token Player 6',
                varClientToken: 'single-abuse-token',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(sixthSingle.rateLimited, true);
      assert.strictEqual(sixthSingle.rateLimitScope, 'visitor');
      assert.strictEqual(sixthSingle.retryAfterSec, 42);

      // 13c. Omitting visitorId, sessionId, and varClientToken falls back to var_rl_v_<bucket>_anon
      // and still increments var_rl_anon_pool_<bucket>
      const noIdRes = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                puzzleId: 'no-id-1',
                guess: 'No Identity Player 1',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(noIdRes.rateLimited, undefined);
      assert.strictEqual(mockCache.get(`var_rl_v_${expectedBucket}_anon`), '1');
      assert.strictEqual(mockCache.get(`var_rl_anon_pool_${expectedBucket}`), '12');

      // 13d. Rotating varClientToken hits VAR_ANON_POOL_MAX_PER_WINDOW (20) before VAR_GLOBAL_MAX_PER_WINDOW (30)
      for (let i = 13; i <= 20; i++) {
        const res = JSON.parse(
          sandbox
            .doPost({
              postData: {
                contents: JSON.stringify({
                  type: 'var_check',
                  gameId: 'top_scorers',
                  puzzleId: 'rot-tok-' + i,
                  guess: 'Rotated Player ' + i,
                  varClientToken: 'rotated-token-' + i,
                }),
              },
            })
            .getContent()
        );
        assert.strictEqual(res.rateLimited, undefined, `Anonymous pool slot #${i} should pass`);
      }
      const twentyFirstAnon = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                puzzleId: 'rot-tok-21',
                guess: 'Rotated Player 21',
                varClientToken: 'rotated-token-21',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(twentyFirstAnon.rateLimited, true);
      assert.strictEqual(twentyFirstAnon.rateLimitScope, 'anon_pool');
      assert.strictEqual(twentyFirstAnon.retryAfterSec, 42);

      // Consenting visitor still succeeds using remaining global capacity (21..30)
      const consentingRes = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                puzzleId: 'consent-after-pool',
                guess: 'Consenting Player',
                visitorId: 'consenting-visitor-1',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(
        consentingRes.rateLimited,
        undefined,
        'Consenting visitor must not be blocked by anonymous pool cap'
      );

      // 13e. Daily limit returns rateLimitScope: 'daily' and retryAfterSec: 0
      const utcDay = new Date(fixedNow).toISOString().slice(0, 10);
      mockCache.put(`var_rl_d_${utcDay}`, String(sandbox.VAR_GLOBAL_MAX_PER_DAY));
      const dailyBlocked = JSON.parse(
        sandbox
          .doPost({
            postData: {
              contents: JSON.stringify({
                type: 'var_check',
                gameId: 'top_scorers',
                puzzleId: 'daily-blocked',
                guess: 'Daily Blocked Player',
                visitorId: 'consenting-visitor-2',
              }),
            },
          })
          .getContent()
      );
      assert.strictEqual(dailyBlocked.rateLimited, true);
      assert.strictEqual(dailyBlocked.rateLimitScope, 'daily');
      assert.strictEqual(dailyBlocked.retryAfterSec, 0);
    } finally {
      vmDate.now = origNow;
    }
    console.log(
      '  ✓ Ephemeral varClientToken isolates anon buckets, enforces anon pool cap (20) before global cap (30), and returns rateLimitScope/retryAfterSec'
    );
  }

  console.log('\n✅ All GAS admin auth & VAR rate limit tests passed!');
}

runTests();
