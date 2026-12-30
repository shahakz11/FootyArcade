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

function loadGasSandbox({ sheets = {} } = {}) {
  const gasCode = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
  const cacheStore = new Map();

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet([]);
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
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
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => '',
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
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({}),
      }),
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
  return { sandbox, sheets, cacheStore };
}

function runTests() {
  console.log('=== Testing GAS VAR Reviews Header Matching & Row Mapping ===');

  const CANONICAL_HEADERS = [
    'Timestamp',
    'Visitor ID',
    'Session ID',
    'Game ID',
    'Puzzle Number',
    'Puzzle ID',
    'Theme',
    'Guessed Player',
    'Decision',
    'Reason',
    'Stat',
    'Fee Amount',
    'Year',
    'From Club',
    'To Club',
    'Goals',
    'Appearances',
    'Nationality',
    'Model Used',
    'Prompt Sent to AI',
    'Full AI Response (Raw JSON)',
    'Full Request Payload',
    'Error / Exception Details',
    'URL',
  ];

  const SAMPLE_DATA = {
    timestamp: '2026-12-26T18:00:00.000Z',
    visitorId: 'visitor-123',
    sessionId: 'session-456',
    gameId: 'top_transfers',
    puzzleNum: 42,
    puzzleId: 'puzzle-42',
    theme: 'Real Madrid',
    guess: 'Jude Bellingham',
    decision: 'ACCEPTED',
    reason: 'Verified permanent transfer from Borussia Dortmund to Real Madrid.',
    stat: '€103.0M Transfer',
    fee_amount: 103,
    year: '2023',
    from_club: 'Borussia Dortmund',
    to_club: 'Real Madrid',
    goals: 23,
    appearances: '42',
    nationality: 'England',
    modelUsed: 'gemini-2.5-flash',
    prompt: 'Verify whether Jude Bellingham transferred from Borussia Dortmund to Real Madrid.',
    rawResponse: '{"accepted":true}',
    requestPayload: '{"type":"var_check","guess":"Jude Bellingham"}',
    errorDetails: 'none',
    url: 'https://playmaker.example/games/top-transfers',
  };

  // 1. All 24 canonical headers map to their exact expected fields
  {
    const { sandbox } = loadGasSandbox();
    const row = sandbox.buildVarReviewsRow(CANONICAL_HEADERS, SAMPLE_DATA);

    const expectedRow = [
      SAMPLE_DATA.timestamp,
      SAMPLE_DATA.visitorId,
      SAMPLE_DATA.sessionId,
      SAMPLE_DATA.gameId,
      SAMPLE_DATA.puzzleNum,
      SAMPLE_DATA.puzzleId,
      SAMPLE_DATA.theme,
      SAMPLE_DATA.guess,
      SAMPLE_DATA.decision,
      SAMPLE_DATA.reason,
      SAMPLE_DATA.stat,
      SAMPLE_DATA.fee_amount,
      SAMPLE_DATA.year,
      SAMPLE_DATA.from_club,
      SAMPLE_DATA.to_club,
      SAMPLE_DATA.goals,
      SAMPLE_DATA.appearances,
      SAMPLE_DATA.nationality,
      SAMPLE_DATA.modelUsed,
      SAMPLE_DATA.prompt,
      SAMPLE_DATA.rawResponse,
      SAMPLE_DATA.requestPayload,
      SAMPLE_DATA.errorDetails,
      SAMPLE_DATA.url,
    ];

    assert.strictEqual(row.length, 24, 'Expected 24 columns for canonical VAR Reviews headers');
    assert.deepStrictEqual(
      row,
      expectedRow,
      'Every canonical VAR Reviews header must map to its exact field'
    );
    assert.strictEqual(
      row[14],
      SAMPLE_DATA.to_club,
      'Column O (To Club) must receive data.to_club'
    );
    assert.strictEqual(
      row[19],
      SAMPLE_DATA.prompt,
      'Column T (Prompt Sent to AI) must receive data.prompt, not data.to_club'
    );
    console.log('  ✓ All 24 canonical VAR Reviews headers map to exact fields');
  }

  // 2. Legacy exact 'To' and 'to_club' headers continue mapping to data.to_club
  {
    const { sandbox } = loadGasSandbox();
    const legacyHeaders = ['From Club', 'To', 'to_club', 'Prompt Sent to AI'];
    const row = sandbox.buildVarReviewsRow(legacyHeaders, SAMPLE_DATA);

    assert.deepStrictEqual(row, [
      SAMPLE_DATA.from_club,
      SAMPLE_DATA.to_club,
      SAMPLE_DATA.to_club,
      SAMPLE_DATA.prompt,
    ]);
    console.log('  ✓ Legacy exact "To" and "to_club" headers map to data.to_club');
  }

  // 3. ensureVarReviewsHeaders appends 'To Club' when 'Prompt Sent to AI' exists without 'To Club'
  {
    const headersWithoutToClub = CANONICAL_HEADERS.filter((h) => h !== 'To Club');
    const sheet = createMockSheet([headersWithoutToClub]);
    const { sandbox } = loadGasSandbox({ sheets: { 'VAR Reviews': sheet } });

    const repairedHeaders = sandbox.ensureVarReviewsHeaders(sheet);
    assert.ok(
      repairedHeaders.includes('To Club'),
      'ensureVarReviewsHeaders must append "To Club" when only "Prompt Sent to AI" is present'
    );
    assert.strictEqual(
      repairedHeaders[repairedHeaders.length - 1],
      'To Club',
      'Missing "To Club" header should be appended at the end without shifting existing columns'
    );
    assert.strictEqual(
      repairedHeaders.length,
      CANONICAL_HEADERS.length,
      'Repaired header row should contain all 24 columns'
    );
    console.log(
      '  ✓ ensureVarReviewsHeaders appends "To Club" when "Prompt Sent to AI" is present without "To Club"'
    );
  }

  // 4. ensureVarReviewsHeaders accepts legacy exact 'To' and 'to_club' without duplicating 'To Club'
  {
    for (const legacyHeader of ['To', 'to_club']) {
      const headersWithLegacy = CANONICAL_HEADERS.map((h) => (h === 'To Club' ? legacyHeader : h));
      const sheet = createMockSheet([headersWithLegacy]);
      const { sandbox } = loadGasSandbox({ sheets: { 'VAR Reviews': sheet } });

      const resultHeaders = sandbox.ensureVarReviewsHeaders(sheet);
      assert.strictEqual(
        resultHeaders.length,
        CANONICAL_HEADERS.length,
        `ensureVarReviewsHeaders must not append duplicate "To Club" when "${legacyHeader}" exists`
      );
      assert.ok(
        !resultHeaders.includes('To Club'),
        `ensureVarReviewsHeaders must preserve existing "${legacyHeader}" header`
      );
    }
    console.log(
      '  ✓ ensureVarReviewsHeaders preserves legacy "To" and "to_club" without duplicating "To Club"'
    );
  }

  // 5. handleGetApprovedReviews preserves string league puzzleId and sets puzzleNum only for strictly positive integers
  {
    const reviewHeaders = [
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
    ];
    const reviewSheet = createMockSheet([
      reviewHeaders,
      [
        '2026-12-30T01:00:00Z',
        '2026-12-30',
        'top_scorers',
        'league:premier-league:arsenal-2025-26',
        'goals',
        '18',
        '19',
        'Confirmed league-pack correction',
        'Approved',
        '',
      ],
      [
        '2026-12-30T01:05:00Z',
        '2026-12-30',
        'top_transfers',
        42,
        'transfer_fee',
        '50000000',
        '55000000',
        'Confirmed daily correction',
        'Approved',
        '',
      ],
      [
        '2026-12-30T01:10:00Z',
        '2026-12-30',
        'top_transfers',
        '42-suffix',
        'transfer_fee',
        '10',
        '12',
        'Non-strict numeric string',
        'Approved',
        '',
      ],
    ]);
    const { sandbox } = loadGasSandbox({ sheets: { 'Puzzle Review': reviewSheet } });

    const approvedRes = JSON.parse(sandbox.handleGetApprovedReviews().getContent());
    assert.strictEqual(approvedRes.status, 'success');
    assert.strictEqual(approvedRes.approved.length, 3);

    const leagueRow = approvedRes.approved[0];
    assert.strictEqual(leagueRow.rowIndex, 2);
    assert.strictEqual(leagueRow.gameId, 'top_scorers');
    assert.strictEqual(leagueRow.puzzleId, 'league:premier-league:arsenal-2025-26');
    assert.strictEqual(leagueRow.puzzleNum, null);

    const dailyRow = approvedRes.approved[1];
    assert.strictEqual(dailyRow.rowIndex, 3);
    assert.strictEqual(dailyRow.puzzleId, '42');
    assert.strictEqual(dailyRow.puzzleNum, 42);

    const mixedRow = approvedRes.approved[2];
    assert.strictEqual(mixedRow.puzzleId, '42-suffix');
    assert.strictEqual(mixedRow.puzzleNum, null);

    // 6. handleMarkReviewApplied stamps Applied Date on string league puzzleId without mismatch error
    const markLeagueRes = JSON.parse(
      sandbox
        .handleMarkReviewApplied({
          rowIndex: 2,
          gameId: 'top_scorers',
          puzzleId: 'league:premier-league:arsenal-2025-26',
          puzzleNum: null,
          appliedDate: '2026-12-30T02:00:00Z',
        })
        .getContent()
    );
    assert.strictEqual(markLeagueRes.status, 'success');
    assert.strictEqual(reviewSheet._rows[1][9], '2026-12-30T02:00:00Z');

    // Mismatched puzzleId is rejected without stamping Applied Date
    const mismatchRes = JSON.parse(
      sandbox
        .handleMarkReviewApplied({
          rowIndex: 3,
          gameId: 'top_transfers',
          puzzleId: 'league:premier-league:wrong-id',
          appliedDate: '2026-12-30T02:01:00Z',
        })
        .getContent()
    );
    assert.strictEqual(mismatchRes.status, 'error');
    assert.strictEqual(reviewSheet._rows[2][9], '');

    // Legacy caller passing only numeric puzzleNum continues to succeed
    const markDailyRes = JSON.parse(
      sandbox
        .handleMarkReviewApplied({
          rowIndex: 3,
          gameId: 'top_transfers',
          puzzleNum: 42,
          appliedDate: '2026-12-30T02:02:00Z',
        })
        .getContent()
    );
    assert.strictEqual(markDailyRes.status, 'success');
    assert.strictEqual(reviewSheet._rows[2][9], '2026-12-30T02:02:00Z');

    console.log(
      '  ✓ handleGetApprovedReviews & handleMarkReviewApplied support string league puzzleId and numeric puzzleNum'
    );
  }

  console.log('\n✅ All GAS VAR Reviews header matching & row mapping tests passed!');
}

runTests();
