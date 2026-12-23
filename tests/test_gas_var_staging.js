'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(initialRows = []) {
  const rows = initialRows.map((r) => [...r]);

  function makeRange(startRow, startCol, numRows, numCols) {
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
      setValue(val) {
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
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
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => rows.push([...row]),
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
  };
}

function loadGasSandbox({ geminiKey = '', adminToken = '', sheets = {}, urlFetchHandler = null }) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const urlFetchCalls = [];

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const cacheStore = new Map();
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        getAll: (keys) => {
          const out = {};
          for (const k of keys) {
            if (cacheStore.has(k)) out[k] = cacheStore.get(k);
          }
          return out;
        },
        put: (k, v) => {
          cacheStore.set(k, String(v));
        },
        putAll: (entries) => {
          for (const [k, v] of Object.entries(entries)) {
            cacheStore.set(k, String(v));
          }
        },
        remove: (k) => {
          cacheStore.delete(k);
        },
        removeAll: (keys) => {
          for (const k of keys) cacheStore.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
      getDocumentLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => {
          if (key === 'GEMINI_API_KEY') return geminiKey;
          if (key === 'ADMIN_API_TOKEN') return adminToken;
          return '';
        },
        getProperties: () => {
          const out = {};
          if (geminiKey) out.GEMINI_API_KEY = geminiKey;
          if (adminToken) out.ADMIN_API_TOKEN = adminToken;
          return out;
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
        urlFetchCalls.push({ url, opts });
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({}),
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
  vm.runInContext(gasCode, sandbox, { filename: 'google-apps-script.js' });
  return { sandbox, sheets, urlFetchCalls };
}

function runTests() {
  console.log('=== Testing GAS Staged Gemini VAR & mark_review_applied ===');

  // 1. Missing GEMINI_API_KEY returns isError: true and makes 0 external API calls
  {
    const { sandbox, urlFetchCalls } = loadGasSandbox({ geminiKey: '' });
    const out = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'var_check',
          gameId: 'top_transfers',
          puzzleNum: 10,
          theme: 'Real Madrid',
          guess: 'Eden Hazard',
          context: 'Cutoff: €30M',
        }),
      },
    });
    const parsed = JSON.parse(out.getContent());
    assert.strictEqual(parsed.isError, true, 'Missing GEMINI_API_KEY must return isError: true');
    assert.strictEqual(parsed.accepted, false);
    assert.strictEqual(
      urlFetchCalls.length,
      0,
      'Must not call any LLM API when GEMINI_API_KEY is missing'
    );
    console.log('  ✓ Missing GEMINI_API_KEY returns isError: true without fallback');
  }

  // 2. Accepted VAR appeal uses search-grounded Gemini, writes Status=Pending, and is excluded from get_overrides until Approved
  {
    const sheets = {};
    const { sandbox, urlFetchCalls } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      sheets,
      urlFetchHandler: (url, opts) => {
        const body = JSON.parse(opts.payload);
        assert(
          url.includes('generativelanguage.googleapis.com'),
          `Expected Gemini URL, got ${url}`
        );
        assert(
          Array.isArray(body.tools) && body.tools[0].googleSearch,
          'Must enable googleSearch grounding'
        );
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
                          accepted: true,
                          reason: 'Verified transfer record.',
                          stat: '€100.0M Transfer',
                          fee_amount: 100000000,
                          year: '2019',
                          from_club: 'Chelsea',
                          to_club: 'Real Madrid',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
        };
      },
    });

    const postOut = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'var_check',
          gameId: 'top_transfers',
          puzzleNum: 10,
          theme: 'Real Madrid',
          guess: 'Eden Hazard',
          context: 'Club mode. Cutoff: €30M',
        }),
      },
    });
    const varRes = JSON.parse(postOut.getContent());
    assert.strictEqual(varRes.accepted, true);
    assert.strictEqual(varRes.isError, false);
    assert.strictEqual(urlFetchCalls.length, 1);

    // Verify Puzzle Overrides sheet recorded Status = 'Pending'
    const ovSheet = sheets['Puzzle Overrides'];
    assert(ovSheet, 'Puzzle Overrides sheet should be created');
    assert.strictEqual(ovSheet._rows[0][11], 'Status');
    assert.strictEqual(ovSheet._rows[1][3], 'Eden Hazard');
    assert.strictEqual(ovSheet._rows[1][11], 'Pending');

    // Verify get_overrides excludes Pending rows
    const getPendingOut = sandbox.doGet({
      parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '10' },
    });
    const pendingRes = JSON.parse(getPendingOut.getContent());
    assert.strictEqual(
      pendingRes.overrides.length,
      0,
      'Pending override must NOT be returned by get_overrides'
    );

    // Human approves the row -> now get_overrides returns it
    ovSheet._rows[1][11] = 'Approved';
    sandbox.invalidateOverridesCache_('top_transfers');
    const getApprovedOut = sandbox.doGet({
      parameter: { action: 'get_overrides', gameId: 'top_transfers', puzzleNum: '10' },
    });
    const approvedRes = JSON.parse(getApprovedOut.getContent());
    assert.strictEqual(
      approvedRes.overrides.length,
      1,
      'Approved override MUST be returned by get_overrides'
    );
    assert.strictEqual(approvedRes.overrides[0].player_name, 'Eden Hazard');
    console.log(
      '  ✓ Accepted VAR appeal stages as Pending and only Approved rows appear in get_overrides'
    );
  }

  // 3. mark_review_applied writes ISO timestamp into column J (index 9) of Puzzle Review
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
    const { sandbox } = loadGasSandbox({
      geminiKey: 'test-key',
      adminToken: 'test-admin-token',
      sheets: { 'Puzzle Review': reviewSheet },
    });

    const ts = '2026-12-15T14:00:00Z';
    const out = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'mark_review_applied',
          adminToken: 'test-admin-token',
          rowIndex: 2,
          gameId: 'this_and_that',
          puzzleNum: 1,
          appliedDate: ts,
        }),
      },
    });
    const res = JSON.parse(out.getContent());
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.appliedDate, ts);
    assert.strictEqual(reviewSheet._rows[1][9], ts, 'Column J (Applied Date) must be updated');

    // Query-string adminToken on doGet must be rejected
    const remGetOut = sandbox.doGet({
      parameter: { action: 'get_approved_reviews', adminToken: 'test-admin-token' },
    });
    const remGetRes = JSON.parse(remGetOut.getContent());
    assert.notStrictEqual(
      remGetRes.status,
      'success',
      'doGet must reject query-string get_approved_reviews'
    );
    assert.strictEqual(remGetRes.approved, undefined);

    // get_approved_reviews via POST should now exclude row 2 because Applied Date is set
    const remOut = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'get_approved_reviews',
          adminToken: 'test-admin-token',
        }),
      },
    });
    const remRes = JSON.parse(remOut.getContent());
    assert.strictEqual(remRes.status, 'success');
    assert.strictEqual(
      remRes.approved.length,
      0,
      'Applied review row must no longer be returned by get_approved_reviews'
    );
    console.log('  ✓ mark_review_applied writes Applied Date to column J and prevents replay');
  }

  // 4. Non-anyone_but overrides clear table_number/table_numbers and deduplicate identically
  {
    const sheets = {};
    let callCount = 0;
    const { sandbox } = loadGasSandbox({
      geminiKey: 'test-gemini-key',
      sheets,
      urlFetchHandler: () => {
        callCount++;
        const payload = {
          accepted: true,
          reason: 'Verified transfer record.',
          stat: '€100.0M Transfer',
          fee_amount: 100000000,
          year: '2019',
          from_club: 'Chelsea',
          to_club: 'Real Madrid',
        };
        if (callCount === 1) {
          payload.table_number = 1;
          payload.table_numbers = [1];
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
            }),
        };
      },
    });

    // Direct buildOverrideDedupKey_ check
    const keyWithTable = sandbox.buildOverrideDedupKey_('top_transfers', '10', 'Eden Hazard', {
      table_number: 1,
      table_numbers: [1],
    });
    const keyWithoutTable = sandbox.buildOverrideDedupKey_(
      'top_transfers',
      '10',
      'Eden Hazard',
      {}
    );
    assert.strictEqual(
      keyWithTable,
      keyWithoutTable,
      'Non-anyone_but buildOverrideDedupKey_ must ignore table_number/table_numbers'
    );
    assert.strictEqual(
      sandbox.buildOverrideDedupKey_('top_transfers', '10', 'Eden Hazard', 'tables:1'),
      keyWithoutTable,
      'Non-anyone_but buildOverrideDedupKey_ must ignore tables: scope string'
    );
    assert.notStrictEqual(
      sandbox.buildOverrideDedupKey_('anyone_but', '10', 'Eden Hazard', { table_number: 1 }),
      sandbox.buildOverrideDedupKey_('anyone_but', '10', 'Eden Hazard', { table_number: 2 }),
      'anyone_but must retain table-scoped deduplication'
    );

    // End-to-end handleVarCheck staging: two appeals with different contexts (to bypass ruling cache)
    // where model 1 echoes table_number: 1 and model 2 omits it -> only 1 Puzzle Overrides row staged
    const res1 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleNum: 10,
              theme: 'Real Madrid',
              guess: 'Eden Hazard',
              context: 'Club mode. Cutoff: €30M',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res1.accepted, true);
    assert.strictEqual(res1.table_number, 0, 'top_transfers response must clear table_number');
    assert.deepStrictEqual(
      res1.table_numbers,
      [],
      'top_transfers response must clear table_numbers'
    );

    const res2 = JSON.parse(
      sandbox
        .doPost({
          postData: {
            contents: JSON.stringify({
              type: 'var_check',
              gameId: 'top_transfers',
              puzzleNum: 10,
              theme: 'Real Madrid',
              guess: 'Eden Hazard',
              context: 'Club mode. Cutoff: €30.0M',
            }),
          },
        })
        .getContent()
    );
    assert.strictEqual(res2.accepted, true);

    const ovSheet = sheets['Puzzle Overrides'];
    assert.strictEqual(
      ovSheet._rows.length,
      2,
      'Duplicate top_transfers override must not be written when one model echoes table_number: 1'
    );
    assert.strictEqual(ovSheet._rows[1][13], 0, 'Table Number column must be 0 for top_transfers');
    assert.strictEqual(
      ovSheet._rows[1][14],
      '',
      'Table Numbers column must be empty for top_transfers'
    );
    console.log(
      '  ✓ Non-anyone_but overrides clear table_number/table_numbers and produce one dedup key'
    );
  }

  // 5. Mocked HTTP 429 with bare limit: 0 on model 1 does not set key-wide grounding cooldown and lets model 2 run grounded
  {
    const sheets = {};
    const { sandbox, urlFetchCalls } = loadGasSandbox({
      geminiKey: 'test-gemini-limit0-key',
      sheets,
      urlFetchHandler: (url, opts) => {
        const body = JSON.parse(opts.payload);
        if (urlFetchCalls.length === 1) {
          assert(Array.isArray(body.tools) && body.tools[0].googleSearch);
          return {
            getResponseCode: () => 429,
            getContentText: () =>
              JSON.stringify({
                error: {
                  code: 429,
                  message:
                    'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.5-flash-lite',
                },
              }),
          };
        }
        assert(
          Array.isArray(body.tools) && body.tools[0].googleSearch,
          'Subsequent model must still run with googleSearch enabled'
        );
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
                          accepted: true,
                          reason: 'Verified via secondary grounded model.',
                          stat: '€100.0M Transfer',
                          fee_amount: 100000000,
                          year: '2019',
                          from_club: 'Chelsea',
                          to_club: 'Real Madrid',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
        };
      },
    });

    const out = sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'var_check',
          gameId: 'top_transfers',
          puzzleNum: 11,
          theme: 'Real Madrid',
          guess: 'Eden Hazard',
          context: 'Club mode. Cutoff: €30M',
        }),
      },
    });
    const parsed = JSON.parse(out.getContent());
    assert.strictEqual(parsed.accepted, true);
    assert.strictEqual(parsed.isError, false);
    assert.strictEqual(
      urlFetchCalls.length,
      2,
      'Expected model 1 (429 limit: 0) then model 2 (200 grounded)'
    );
    const keyWideCooldownKey = sandbox.buildVarGroundingCooldownCacheKey_('test-gemini-limit0-key');
    assert.strictEqual(
      sandbox.CacheService.getScriptCache().get(keyWideCooldownKey),
      null,
      'Per-model limit: 0 429 must not set key-wide var_grounding_unavail_v1_ cache entry'
    );
    console.log(
      '  ✓ Bare limit: 0 429 skips affected model without setting key-wide grounding cooldown'
    );
  }

  console.log('\n✅ All GAS VAR staging & review tests passed!');
}

runTests();
