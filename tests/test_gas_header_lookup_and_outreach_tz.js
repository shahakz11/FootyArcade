'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MAIN_GAS_SOURCE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const OUTREACH_GAS_SOURCE = fs.readFileSync(path.join(ROOT, 'gas_outreach', 'Code.js'), 'utf8');

function formatDateInTimeZone(date, timeZone, pattern) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  if (pattern === 'yyyy-MM-dd') {
    return `${map.year}-${map.month}-${map.day}`;
  }
  if (pattern === 'yyyy-MM-dd HH:mm:ss') {
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

function colLetterToIndex(colStr) {
  let num = 0;
  for (let i = 0; i < colStr.length; i++) {
    num = num * 26 + (colStr.charCodeAt(i) - 64);
  }
  return num - 1;
}

function parseA1Range(a1) {
  const bang = a1.indexOf('!');
  const rawSheet = bang >= 0 ? a1.slice(0, bang) : a1;
  const sheetName = rawSheet.replace(/^'|'$/g, '');
  const cellPart = bang >= 0 ? a1.slice(bang + 1) : 'A1';
  const [startPart, endPart] = cellPart.split(':');
  const parseRef = (ref) => {
    const m = /^([A-Z]+)(\d+)?$/i.exec(ref);
    if (!m) throw new Error('Invalid A1 ref: ' + ref);
    return {
      col: colLetterToIndex(m[1].toUpperCase()),
      row: m[2] ? parseInt(m[2], 10) : null,
    };
  };
  const start = parseRef(startPart);
  const end = endPart ? parseRef(endPart) : { col: start.col, row: start.row };
  return { sheetName, start, end };
}

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => r.slice());
  const validationCalls = [];

  const ensureRow = (rowIdx) => {
    while (rows.length <= rowIdx) rows.push([]);
  };

  const sheet = {
    _rows: rows,
    _validationCalls: validationCalls,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      rows.push(row.slice());
    },
    insertColumnsBefore: (beforePosition, howMany) => {
      const idx = beforePosition - 1;
      for (let r = 0; r < rows.length; r++) {
        while (rows[r].length < idx) rows[r].push('');
        const blanks = new Array(howMany).fill('');
        rows[r].splice(idx, 0, ...blanks);
      }
    },
    deleteRows: (startRow, howMany) => {
      rows.splice(startRow - 1, howMany);
    },
    deleteColumn: (colPosition) => {
      const idx = colPosition - 1;
      for (let r = 0; r < rows.length; r++) {
        if (idx < rows[r].length) {
          rows[r].splice(idx, 1);
        }
      }
    },
    setFrozenRows: () => {},
    autoResizeColumn: () => {},
    setColumnWidth: () => {},
    getMaxRows: () => Math.max(100, rows.length),
    getDataRange: () => ({
      getValues: () => {
        const width = sheet.getLastColumn();
        return rows.map((r) => {
          const copy = r.slice();
          while (copy.length < width) copy.push('');
          return copy;
        });
      },
    }),
    getRange: (startRow, startCol, numRows = 1, numCols = 1) => {
      const rangeObj = {
        getValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const src = rows[startRow - 1 + r] || [];
            const slice = [];
            for (let c = 0; c < numCols; c++) {
              slice.push(src[startCol - 1 + c] !== undefined ? src[startCol - 1 + c] : '');
            }
            out.push(slice);
          }
          return out;
        },
        getValue: () => {
          const src = rows[startRow - 1] || [];
          return src[startCol - 1] !== undefined ? src[startCol - 1] : '';
        },
        setValue: (val) => {
          ensureRow(startRow - 1);
          rows[startRow - 1][startCol - 1] = val;
          return rangeObj;
        },
        setValues: (vals) => {
          for (let r = 0; r < vals.length; r++) {
            const rowIdx = startRow - 1 + r;
            ensureRow(rowIdx);
            for (let c = 0; c < vals[r].length; c++) {
              rows[rowIdx][startCol - 1 + c] = vals[r][c];
            }
          }
          return rangeObj;
        },
        setFontWeight: () => rangeObj,
        setFontColor: () => rangeObj,
        setBackground: () => rangeObj,
        setHorizontalAlignment: () => rangeObj,
        setDataValidation: (rule) => {
          validationCalls.push({ startRow, startCol, numRows, numCols, rule });
          return rangeObj;
        },
      };
      return rangeObj;
    },
  };
  return sheet;
}

function createMainGasSandbox({ initialSheets = {}, enableSheetsV4 = true } = {}) {
  const sheets = new Map();
  for (const [name, rows] of Object.entries(initialSheets)) {
    sheets.set(name, createMockSheet(name, rows));
  }
  const cacheStore = new Map();
  const cacheTtls = new Map();
  const loggerMessages = [];
  const propStore = new Map([['SPREADSHEET_ID', 'ss_header_test_1']]);
  const v4Log = { get: [], batchGet: [], batchUpdate: [], append: [] };

  const doc = {
    getId: () => 'ss_header_test_1',
    getSpreadsheetTimeZone: () => 'UTC',
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = createMockSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const readRangeValues = (a1) => {
    const parsed = parseA1Range(a1);
    const s = sheets.get(parsed.sheetName);
    if (!s) throw new Error('Sheet not found: ' + parsed.sheetName);
    const startRow = parsed.start.row || 1;
    const endRow = parsed.end.row || s.getLastRow();
    if (endRow < startRow) return [];
    const out = [];
    for (let r = startRow; r <= endRow; r++) {
      const src = s._rows[r - 1] || [];
      const rowOut = [];
      for (let c = parsed.start.col; c <= parsed.end.col; c++) {
        rowOut.push(src[c] !== undefined ? src[c] : '');
      }
      out.push(rowOut);
    }
    return out;
  };

  const writeRangeValues = (a1, values) => {
    const parsed = parseA1Range(a1);
    const s = sheets.get(parsed.sheetName);
    if (!s) throw new Error('Sheet not found: ' + parsed.sheetName);
    const startRow = parsed.start.row || 1;
    s.getRange(startRow, parsed.start.col + 1, values.length, values[0].length).setValues(values);
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
      openById: () => doc,
      newDataValidation: () => ({
        requireValueInList: (list, showDropdown) => ({
          _list: list,
          _showDropdown: showDropdown,
          setAllowInvalid: function (allow) {
            this._allowInvalid = allow;
            return this;
          },
          build: function () {
            return {
              list: this._list,
              showDropdown: this._showDropdown,
              allowInvalid: this._allowInvalid,
            };
          },
        }),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v, ttl) => {
          cacheStore.set(k, String(v));
          cacheTtls.set(k, ttl);
        },
        putAll: (map, ttl) => {
          for (const [k, v] of Object.entries(map || {})) {
            cacheStore.set(k, String(v));
            cacheTtls.set(k, ttl);
          }
        },
        remove: (k) => {
          cacheStore.delete(k);
          cacheTtls.delete(k);
        },
        removeAll: (ks) =>
          (ks || []).forEach((k) => {
            cacheStore.delete(k);
            cacheTtls.delete(k);
          }),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propStore.has(k) ? propStore.get(k) : null),
        setProperty: (k, v) => propStore.set(k, String(v)),
      }),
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
    Session: {
      getScriptTimeZone: () => 'UTC',
    },
    Utilities: {
      formatDate: (d, tz, fmt) => formatDateInTimeZone(d, tz, fmt),
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      sleep: () => {},
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    Logger: {
      log: (msg) => {
        loggerMessages.push(String(msg));
      },
    },
  };

  if (enableSheetsV4) {
    sandbox.Sheets = {
      Spreadsheets: {
        Values: {
          get: (ssId, range) => {
            v4Log.get.push(range);
            return { values: readRangeValues(range) };
          },
          batchGet: (ssId, opts) => {
            v4Log.batchGet.push(opts.ranges.slice());
            return {
              valueRanges: opts.ranges.map((r) => ({ values: readRangeValues(r) })),
            };
          },
          batchUpdate: (body) => {
            v4Log.batchUpdate.push(body.data.map((d) => d.range));
            for (const item of body.data) {
              writeRangeValues(item.range, item.values);
            }
            return { totalUpdatedCells: 1 };
          },
          append: (body, ssId, range) => {
            v4Log.append.push(range);
            const parsed = parseA1Range(range);
            const s = sheets.get(parsed.sheetName);
            if (!s) throw new Error('Sheet not found: ' + parsed.sheetName);
            for (const row of body.values) {
              s.appendRow(row);
            }
            return { updates: { updatedRows: body.values.length } };
          },
        },
      },
    };
  }

  vm.createContext(sandbox);
  vm.runInContext(MAIN_GAS_SOURCE, sandbox, { filename: 'google-apps-script.js' });

  const post = (payload) => {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  };
  const get = (params) => {
    const out = sandbox.doGet({ parameter: params });
    return JSON.parse(out.getContent());
  };

  return {
    sandbox,
    doc,
    sheets,
    cacheStore,
    cacheTtls,
    propStore,
    v4Log,
    loggerMessages,
    post,
    get,
  };
}

function createOutreachGasSandbox({ initialSheets = {}, timeZone = 'Asia/Jerusalem' } = {}) {
  const sheets = new Map();
  for (const [name, rows] of Object.entries(initialSheets)) {
    sheets.set(name, createMockSheet(name, rows));
  }
  const propStore = new Map([['HUNTER_API_KEY', 'test_hunter_key']]);

  const doc = {
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = createMockSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
      newDataValidation: () => ({
        requireValueInList: (list, showDropdown) => ({
          _list: list,
          _showDropdown: showDropdown,
          setAllowInvalid: function (allow) {
            this._allowInvalid = allow;
            return this;
          },
          build: function () {
            return {
              list: this._list,
              showDropdown: this._showDropdown,
              allowInvalid: this._allowInvalid,
            };
          },
        }),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propStore.has(k) ? propStore.get(k) : null),
        setProperty: (k, v) => propStore.set(k, String(v)),
      }),
    },
    Session: {
      getScriptTimeZone: () => timeZone,
    },
    Utilities: {
      formatDate: (d, tz, fmt) => formatDateInTimeZone(d, tz, fmt),
      sleep: () => {},
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    Logger: { log: () => {} },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><head><title>Footy News HQ</title></head><body><a href="mailto:editor@footynews.example">Contact</a></body></html>',
      }),
    },
    GmailApp: {
      getThreadById: () => null,
      search: () => [],
      createDraft: () => ({ getId: () => 'draft_1' }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(OUTREACH_GAS_SOURCE, sandbox, { filename: 'gas_outreach/Code.js' });
  return { sandbox, doc, sheets, propStore };
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('  PASS:', name);
    passed += 1;
  } catch (err) {
    console.error('  FAIL:', name);
    throw err;
  }
}

console.log('Running header lookup, outreach migration, and TZ calendar math tests...');

// ──────────────────────────────────────────────────────────────────────────
// 1. Puzzle Audits & Puzzle Review (reordered + extra col before col C + additive ensure)
// ──────────────────────────────────────────────────────────────────────────
test('GAS Puzzle Audits & Puzzle Review: reordered headers, extra col before C, additive ensure', () => {
  // Missing 'Applied Date' on Puzzle Review & missing 'Issues Detected' on Puzzle Audits to test additive migration
  const auditHeaders = [
    'Status',
    'Ops Note',
    'Target Date',
    'Timestamp',
    'Games Audited',
    'Puzzle Number',
    'Auto-Fixes Applied',
    'Execution Time (s)',
    'Details / Summary',
  ];
  const reviewHeaders = [
    'Status (Action)',
    'Reviewer Note',
    'Suggested / Correct',
    'Game ID',
    'Puzzle #',
    'Field / Player',
    'Current Value',
    'Reason / Note',
    'Target Date',
    'Timestamp',
  ];

  const { sandbox, sheets } = createMainGasSandbox({
    initialSheets: {
      'Puzzle Audits': [auditHeaders],
      'Puzzle Review': [
        reviewHeaders,
        [
          'Approved',
          'keep-me-note',
          'Real Madrid',
          'top_transfers',
          42,
          'Club',
          'FC Barcelona',
          'Verified transfer record',
          '2026-04-01',
          '2026-04-01T08:00:00Z',
        ],
      ],
    },
  });

  // 1) handlePuzzleAudit appends audit row & new review row using resolved headers,
  //    and additively appends missing 'Issues Detected' / 'Applied Date' without shifting existing cols
  const auditRes = JSON.parse(
    sandbox
      .handlePuzzleAudit({
        targetDate: '2026-04-02',
        puzzleNum: 43,
        status: 'WARN',
        gamesAudited: 12,
        issuesCount: 1,
        fixesCount: 0,
        execTimeSec: 4.2,
        summary: '1 mismatch found',
        flaggedReviews: [
          {
            game_id: 'player_chain',
            puzzle_num: 43,
            field: 'Player A',
            current: 'Old',
            correct: 'New',
            reason: 'Stats updated',
          },
        ],
      })
      .getContent()
  );
  assert.strictEqual(auditRes.status, 'success');

  const auditSheet = sheets.get('Puzzle Audits');
  assert.strictEqual(auditSheet._rows[0][0], 'Status');
  assert.strictEqual(auditSheet._rows[0][1], 'Ops Note');
  assert.strictEqual(auditSheet._rows[0][9], 'Issues Detected');
  const appendedAudit = auditSheet._rows[1];
  assert.strictEqual(appendedAudit[0], 'WARN');
  assert.strictEqual(appendedAudit[1], '');
  assert.strictEqual(appendedAudit[2], '2026-04-02');
  assert.strictEqual(appendedAudit[4], 12);
  assert.strictEqual(appendedAudit[5], 43);
  assert.strictEqual(appendedAudit[8], '1 mismatch found');
  assert.strictEqual(appendedAudit[9], 1);

  const reviewSheet = sheets.get('Puzzle Review');
  assert.strictEqual(reviewSheet._rows[0][1], 'Reviewer Note');
  assert.strictEqual(reviewSheet._rows[0][10], 'Applied Date');
  const appendedReview = reviewSheet._rows[2];
  assert.strictEqual(appendedReview[0], 'Pending');
  assert.strictEqual(appendedReview[1], '');
  assert.strictEqual(appendedReview[2], 'New');
  assert.strictEqual(appendedReview[3], 'player_chain');
  assert.strictEqual(appendedReview[4], 43);
  assert.strictEqual(appendedReview[5], 'Player A');
  assert.strictEqual(appendedReview[6], 'Old');
  assert.strictEqual(appendedReview[7], 'Stats updated');
  assert.strictEqual(appendedReview[8], '2026-04-02');
  // Dropdown validation must be applied to resolved Status (Action) column (col 1)
  assert.ok(reviewSheet._validationCalls.length >= 1);
  assert.strictEqual(reviewSheet._validationCalls[0].startCol, 1);

  // 2) handleGetApprovedReviews resolves Approved row by header name
  const approvedRes = JSON.parse(sandbox.handleGetApprovedReviews().getContent());
  assert.strictEqual(approvedRes.status, 'success');
  assert.strictEqual(approvedRes.approved.length, 1);
  assert.strictEqual(approvedRes.approved[0].rowIndex, 2);
  assert.strictEqual(approvedRes.approved[0].gameId, 'top_transfers');
  assert.strictEqual(approvedRes.approved[0].puzzleNum, 42);
  assert.strictEqual(approvedRes.approved[0].field, 'Club');
  assert.strictEqual(approvedRes.approved[0].current, 'FC Barcelona');
  assert.strictEqual(approvedRes.approved[0].correct, 'Real Madrid');

  // 3) handleMarkReviewApplied validates gameId/puzzleNum and writes Applied Date in resolved col without clobbering Reviewer Note
  const markRes = JSON.parse(
    sandbox
      .handleMarkReviewApplied({ rowIndex: 2, gameId: 'top_transfers', puzzleNum: 42 })
      .getContent()
  );
  assert.strictEqual(markRes.status, 'success');
  assert.strictEqual(reviewSheet._rows[1][1], 'keep-me-note');
  assert.ok(
    String(reviewSheet._rows[1][10]).length > 0,
    'Applied Date should be written at col 11'
  );
});

// ──────────────────────────────────────────────────────────────────────────
// 2. Open_Challenges & Open_Challenge_Entries (reordered + extra col before C + v4 warm path)
// ──────────────────────────────────────────────────────────────────────────
test('GAS Open_Challenges & Open_Challenge_Entries: reordered headers, extra col before C, v4 warm path & prune', () => {
  // Missing 'Next Challenge ID' on Open_Challenges to test additive ensure
  const challengeHeaders = [
    'Game ID',
    'Ops Note',
    'Challenge ID',
    'Puzzle Number',
    'Created At',
    'League Slug',
    'Creator Name',
    'Creator Participant ID',
    'Expires At',
    'Match ID',
  ];
  // Missing 'Time Seconds' on Open_Challenge_Entries to test additive ensure
  const entryHeaders = [
    'Player Name',
    'Admin Flag',
    'Challenge ID',
    'Participant ID',
    'Score',
    'Max Score',
    'Lives',
    'Outcome',
    'Rarity Score',
    'Submitted At',
  ];

  const { sandbox, sheets, cacheStore, v4Log, post, get } = createMainGasSandbox({
    initialSheets: {
      Open_Challenges: [challengeHeaders],
      Open_Challenge_Entries: [entryHeaders],
    },
  });

  // Cold create -> ensures missing headers additively & writes mapped columns
  const created = post({
    type: 'create_open_challenge',
    url: 'https://playmaker.best/',
    gameId: 'top_transfers',
    puzzleNum: 105,
    creatorName: 'HostOne',
    participantId: 'part_host_001',
    initialEntry: {
      score: 8,
      maxScore: 10,
      lives: 4,
      won: true,
      solveTimeSec: 32,
    },
  });
  assert.strictEqual(created.status, 'success');
  const challengeId = created.challenge.id;

  const chSheet = sheets.get('Open_Challenges');
  const enSheet = sheets.get('Open_Challenge_Entries');
  assert.strictEqual(chSheet._rows[0][1], 'Ops Note');
  assert.strictEqual(chSheet._rows[0][10], 'Puzzle URL');
  assert.strictEqual(chSheet._rows[0][11], 'Lang');
  const nextChIdx = chSheet._rows[0].indexOf('Next Challenge ID');
  assert.ok(nextChIdx >= 10, 'Next Challenge ID should be appended without shifting existing cols');
  assert.strictEqual(enSheet._rows[0][1], 'Admin Flag');
  assert.strictEqual(enSheet._rows[0][10], 'Attempts');
  const timeSecIdx = enSheet._rows[0].indexOf('Solve Time Sec');
  assert.ok(timeSecIdx >= 10, 'Solve Time Sec should be appended without shifting existing cols');

  // Verify values landed in the reordered columns
  assert.strictEqual(chSheet._rows[1][0], 'top_transfers');
  assert.strictEqual(chSheet._rows[1][2], challengeId);
  assert.strictEqual(chSheet._rows[1][3], 105);
  assert.strictEqual(chSheet._rows[1][6], 'HostOne');
  assert.strictEqual(enSheet._rows[1][0], 'HostOne');
  assert.strictEqual(enSheet._rows[1][2], challengeId);
  assert.strictEqual(enSheet._rows[1][4], 8);
  assert.strictEqual(enSheet._rows[1][timeSecIdx], 32);

  // Put a human note in col B and verify warm Sheets v4 read + submit works with shifted headers
  chSheet._rows[1][1] = 'vip-challenge';
  for (const key of Array.from(cacheStore.keys())) {
    if (key.includes(challengeId)) cacheStore.delete(key);
  }

  const fetchedV4 = get({
    action: 'get_open_challenge',
    id: challengeId,
    participantId: 'part_host_001',
  });
  assert.strictEqual(fetchedV4.status, 'success');
  assert.strictEqual(fetchedV4.challenge.gameId, 'top_transfers');
  assert.strictEqual(fetchedV4.challenge.puzzleNum, 105);
  assert.strictEqual(fetchedV4.challenge.entries.length, 1);
  assert.strictEqual(fetchedV4.challenge.entries[0].playerName, 'HostOne');
  assert.strictEqual(fetchedV4.challenge.entries[0].solveTimeSec, 32);
  assert.ok(v4Log.batchGet.length >= 1, 'Expected Sheets v4 batchGet to run on warm header cache');

  // Submit a second entry and verify it lands in the reordered columns
  const submitted = post({
    type: 'submit_open_challenge_entry',
    url: 'https://playmaker.best/',
    challengeId,
    gameId: 'top_transfers',
    puzzleNum: 105,
    playerName: 'ChallengerTwo',
    participantId: 'part_guest_002',
    score: 9,
    maxScore: 10,
    lives: 5,
    won: true,
    solveTimeSec: 25,
  });
  assert.strictEqual(submitted.status, 'success');
  assert.strictEqual(enSheet._rows.length, 3);
  assert.strictEqual(enSheet._rows[2][0], 'ChallengerTwo');
  assert.strictEqual(enSheet._rows[2][2], challengeId);
  assert.strictEqual(enSheet._rows[2][4], 9);
  assert.strictEqual(enSheet._rows[2][timeSecIdx], 25);

  // Create Round 2 with parentChallengeId -> verifies linkParentOpenChallenge_ writes Next Challenge ID in col 11
  const round2 = post({
    type: 'create_open_challenge',
    url: 'https://playmaker.best/',
    gameId: 'top_transfers',
    puzzleNum: 106,
    creatorName: 'HostOne',
    participantId: 'part_host_001',
    parentChallengeId: challengeId,
    initialEntry: {
      score: 7,
      maxScore: 10,
      lives: 3,
      won: true,
      solveTimeSec: 40,
    },
  });
  assert.strictEqual(round2.status, 'success');
  assert.strictEqual(chSheet._rows[1][nextChIdx], round2.challenge.id);
  assert.strictEqual(chSheet._rows[1][1], 'vip-challenge');

  // Prune with future timestamp strictly past OPEN_CHALLENGE_TTL_DAYS (30d) so both challenges
  // (including round2 created in the same millisecond) and all entries are deterministically pruned
  const pruneRes = sandbox.pruneExpiredOpenChallenges(Date.now() + 31 * 86400 * 1000);
  assert.strictEqual(pruneRes.prunedChallenges, 2);
  assert.strictEqual(pruneRes.prunedEntries, 3);
});

// ──────────────────────────────────────────────────────────────────────────
// 3. Daily_Leaderboard_Entries, Private_Leagues, Private_League_Members
// ──────────────────────────────────────────────────────────────────────────
test('GAS Daily Leaderboard & Private Leagues: reordered headers, extra col before C, v4 warm path & prune', () => {
  // Reordered + extra col before C + missing 'Max Score' / 'Last Active At' / 'Joined At'
  const lbHeaders = [
    'Participant ID',
    'Ops Tag',
    'UTC Date',
    'Game ID',
    'Player Name',
    'Raw Score',
    'Normalized Points',
    'Updated At',
  ];
  const leagueHeaders = ['League Name', 'Admin Note', 'League Code', 'Created By', 'Created At'];
  const memberHeaders = ['Status', 'Mod Note', 'Participant ID', 'League Code', 'Player Name'];

  const { sandbox, sheets, cacheStore, v4Log, post, get } = createMainGasSandbox({
    initialSheets: {
      Daily_Leaderboard_Entries: [lbHeaders],
      Private_Leagues: [leagueHeaders],
      Private_League_Members: [memberHeaders],
    },
  });

  // 1) Submit daily score (cold -> ensures missing 'Max Score' at col 9)
  const sub1 = post({
    type: 'submit_daily_leaderboard_score',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_01',
    nickname: 'AlphaOne',
    gameId: 'top_transfers',
    score: 8,
    maxScore: 10,
    includeSnapshotPeriod: 'daily',
  });
  assert.strictEqual(sub1.status, 'success');
  assert.strictEqual(sub1.snapshot.entries[0].nickname, 'AlphaOne');
  assert.strictEqual(sub1.snapshot.entries[0].totalPoints, 80);

  const lbSheet = sheets.get('Daily_Leaderboard_Entries');
  assert.strictEqual(lbSheet._rows[0][1], 'Ops Tag');
  assert.strictEqual(lbSheet._rows[0][8], 'Max Score');
  assert.strictEqual(lbSheet._rows[1][0], 'p_reordered_01');
  assert.strictEqual(lbSheet._rows[1][4], 'AlphaOne');
  assert.strictEqual(lbSheet._rows[1][6], 80);
  assert.strictEqual(lbSheet._rows[1][8], 10);

  // Add human note in extra col B, then update score & nickname via warm Sheets v4 path
  lbSheet._rows[1][1] = 'keep-lb-note';
  const sub2 = post({
    type: 'submit_daily_leaderboard_score',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_01',
    nickname: 'AlphaPrime',
    gameId: 'top_transfers',
    score: 10,
    maxScore: 10,
  });
  assert.strictEqual(sub2.status, 'success');
  assert.strictEqual(lbSheet._rows[1][1], 'keep-lb-note', 'Extra column value must be preserved');
  assert.strictEqual(lbSheet._rows[1][4], 'AlphaPrime');
  assert.strictEqual(lbSheet._rows[1][6], 100);

  // 2) Create private league (ensures missing 'Last Active At' and 'Joined At' additively)
  const createdLeague = post({
    type: 'create_private_league',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_01',
    nickname: 'AlphaPrime',
    leagueName: 'Shifted FC',
  });
  assert.strictEqual(createdLeague.status, 'success');
  const code = createdLeague.league.code;

  const lgSheet = sheets.get('Private_Leagues');
  const memSheet = sheets.get('Private_League_Members');
  assert.strictEqual(lgSheet._rows[0][1], 'Admin Note');
  assert.strictEqual(lgSheet._rows[0][5], 'Last Active At');
  assert.strictEqual(memSheet._rows[0][1], 'Mod Note');
  assert.strictEqual(memSheet._rows[0][5], 'Joined At');

  // Preserve extra column note on member row
  memSheet._rows[1][1] = 'founder-note';

  // 3) Join as second player (warm v4 path with 6-column A2:F ranges!)
  v4Log.batchGet.length = 0;
  v4Log.batchUpdate.length = 0;
  const joined = post({
    type: 'join_private_league',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_02',
    nickname: 'BetaTwo',
    leagueCode: code,
  });
  assert.strictEqual(joined.status, 'success');
  assert.strictEqual(joined.league.memberCount, 2);
  assert.ok(v4Log.batchGet.length >= 1, 'Warm join should use Sheets v4 batchGet');
  assert.strictEqual(v4Log.batchGet[0][0], "'Private_Leagues'!A2:F");
  assert.strictEqual(v4Log.batchGet[0][1], "'Private_League_Members'!A2:F");

  // Re-join as active member with changed nickname (Player Name at col E, Joined At at col F — contiguous E:F!)
  const nickChange = post({
    type: 'join_private_league',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_02',
    nickname: 'BetaUpdated',
    leagueCode: code,
  });
  assert.strictEqual(nickChange.status, 'success');
  assert.strictEqual(nickChange.alreadyMember, true);
  assert.strictEqual(memSheet._rows[2][4], 'BetaUpdated');

  // 4) Fetch private league leaderboard via Sheets v4 warm path (A2:F, A2:F, A2:I)
  cacheStore.delete(`priv_league_v1_${code}_daily_${sub1.utcDate}`);
  v4Log.batchGet.length = 0;
  const leagueBoard = get({
    action: 'get_daily_leaderboard',
    period: 'daily',
    leagueCode: code,
    participantId: 'p_reordered_01',
  });
  assert.strictEqual(leagueBoard.status, 'success');
  assert.strictEqual(leagueBoard.league.name, 'Shifted FC');
  assert.strictEqual(leagueBoard.entries.length, 2);
  assert.strictEqual(leagueBoard.entries[0].nickname, 'AlphaPrime');
  assert.strictEqual(leagueBoard.entries[0].totalPoints, 100);
  assert.deepStrictEqual(Array.from(v4Log.batchGet[0]), [
    "'Private_Leagues'!A2:F",
    "'Private_League_Members'!A2:F",
    "'Daily_Leaderboard_Entries'!A2:I",
  ]);

  // 5) Leave private league updates Status at col A (index 0) instead of col E
  const left = post({
    type: 'leave_private_league',
    url: 'https://playmaker.best/',
    participantId: 'p_reordered_02',
    leagueCode: code,
  });
  assert.strictEqual(left.status, 'success');
  assert.strictEqual(left.wasMember, true);
  assert.strictEqual(memSheet._rows[2][0], 'left');
  assert.strictEqual(memSheet._rows[1][1], 'founder-note');

  // 6) Prune with far-future timestamp prunes both daily leaderboard entries & inactive leagues
  const pruneRes = sandbox.pruneExpiredDailyLeaderboardEntries(Date.now() + 120 * 86400 * 1000);
  assert.strictEqual(pruneRes.prunedEntries, 1);
  assert.strictEqual(pruneRes.prunedLeagues, 1);
  assert.strictEqual(pruneRes.prunedLeagueMembers, 2);
});

// ──────────────────────────────────────────────────────────────────────────
// 4. Outreach migrateAndEnsureFollowUpHeaders_ idempotency & partial migrations
// ──────────────────────────────────────────────────────────────────────────
test('GAS Outreach: migrateAndEnsureFollowUpHeaders_ is idempotent on legacy, 15-col attribution, and partial migrations', () => {
  const legacyHeaders = [
    'Date Added',
    'Outlet / Name',
    'Domain / URL',
    'Category',
    'Contact Name',
    'Role',
    'Email',
    'Status',
    'Angle / Pitch Hook',
    'Notes',
  ];
  const attributionHeaders = [
    'Cookieless Landings',
    'Consented Visits',
    'Game Starts',
    'Press Kit Downloads',
    'Last Referral At',
  ];

  // Case A: 10-col legacy sheet
  {
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        LegacyTab: [
          legacyHeaders,
          [
            '2026-03-01',
            'SiteA',
            'sitea.com',
            'Blog',
            'Sam',
            'Ed',
            'a@sitea.com',
            'Pending',
            'H',
            'N',
          ],
        ],
      },
    });
    const sheet = sheets.get('LegacyTab');
    const first = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    const snapshotAfterFirst = sheet._rows.map((r) => r.slice());
    const second = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.strictEqual(first.threadIdCol, 11);
    assert.strictEqual(first.followupStageCol, 12);
    assert.strictEqual(first.nextActionDateCol, 13);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(sheet._rows, snapshotAfterFirst);
    assert.deepStrictEqual(sheet._rows[0].slice(10, 13), [
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
    ]);
    assert.strictEqual(sheet._rows[0].length, 13);
  }

  // Case B: 15-col sheet with attribution in K..O
  {
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        AttrTab: [
          [...legacyHeaders, ...attributionHeaders],
          [
            '2026-03-01',
            'SiteB',
            'siteb.com',
            'Blog',
            'Pat',
            'Ed',
            'b@siteb.com',
            'Sent',
            'H',
            'N',
            'camp_b',
            42,
            19,
            '2026-03-10',
            '2026-03-11',
          ],
        ],
      },
    });
    const sheet = sheets.get('AttrTab');
    const first = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    const snapshotAfterFirst = sheet._rows.map((r) => r.slice());
    const second = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(sheet._rows, snapshotAfterFirst);
    assert.deepStrictEqual(sheet._rows[0].slice(10, 18), [
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
      ...attributionHeaders,
    ]);
    // Verify attribution row data shifted intact to cols N..R (indices 13..17)
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [
      'camp_b',
      42,
      19,
      '2026-03-10',
      '2026-03-11',
    ]);
  }

  // Case C: Partially migrated sheet with 1 follow-up header ('Thread ID') + attribution
  {
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        Partial1: [
          [...legacyHeaders, 'Thread ID', ...attributionHeaders],
          [
            '2026-03-01',
            'SiteC',
            'sitec.com',
            'Blog',
            'Lee',
            'Ed',
            'c@sitec.com',
            'Sent',
            'H',
            'N',
            'thr_existing_1',
            'camp_c',
            88,
            31,
            '2026-03-15',
            '2026-03-16',
          ],
        ],
      },
    });
    const sheet = sheets.get('Partial1');
    const first = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    const snapshotAfterFirst = sheet._rows.map((r) => r.slice());
    const second = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(sheet._rows, snapshotAfterFirst);
    // Exactly 18 headers, zero duplicates
    assert.strictEqual(sheet._rows[0].length, 18);
    assert.strictEqual(sheet._rows[0].filter((h) => h === 'Thread ID').length, 1);
    assert.strictEqual(sheet._rows[0].filter((h) => h === 'Follow-Up Stage').length, 1);
    assert.strictEqual(sheet._rows[0].filter((h) => h === 'Next Action Date').length, 1);
    // Existing Thread ID and shifted attribution data preserved
    assert.strictEqual(sheet._rows[1][10], 'thr_existing_1');
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [
      'camp_c',
      88,
      31,
      '2026-03-15',
      '2026-03-16',
    ]);
  }

  // Case D: Partially migrated sheet with 2 follow-up headers ('Thread ID', 'Next Action Date') + attribution
  {
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        Partial2: [
          [...legacyHeaders, 'Thread ID', 'Next Action Date', ...attributionHeaders],
          [
            '2026-03-01',
            'SiteD',
            'sited.com',
            'Blog',
            'Kim',
            'Ed',
            'd@sited.com',
            'Sent',
            'H',
            'N',
            'thr_existing_2',
            '2026-03-20',
            'camp_d',
            12,
            5,
            '2026-03-18',
            '2026-03-19',
          ],
        ],
      },
    });
    const sheet = sheets.get('Partial2');
    const first = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    const snapshotAfterFirst = sheet._rows.map((r) => r.slice());
    const second = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(sheet._rows, snapshotAfterFirst);
    assert.strictEqual(sheet._rows[0].length, 18);
    assert.strictEqual(sheet._rows[0][10], 'Thread ID');
    assert.strictEqual(sheet._rows[0][11], 'Next Action Date');
    assert.strictEqual(sheet._rows[0][12], 'Follow-Up Stage');
    assert.deepStrictEqual(sheet._rows[0].slice(13, 18), attributionHeaders);
    // Existing follow-up values & attribution values preserved
    assert.strictEqual(sheet._rows[1][10], 'thr_existing_2');
    assert.strictEqual(sheet._rows[1][11], '2026-03-20');
    assert.strictEqual(sheet._rows[1][12], '');
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [
      'camp_d',
      12,
      5,
      '2026-03-18',
      '2026-03-19',
    ]);
  }
});

// ──────────────────────────────────────────────────────────────────────────
// 5. Outreach write guards: prospectAndAddDomain & ingestVerifiedProspects
// ──────────────────────────────────────────────────────────────────────────
test('GAS Outreach: prospectAndAddDomain & ingestVerifiedProspects migrate headers and write by header map', () => {
  // Partially migrated & reordered sheet using real outreach HEADERS:
  // 'Status' moved to col 3 (after 'Company' and extra 'Ops Note'), 'Thread ID' present, attribution present
  const reorderedPartialHeaders = [
    'Company / Entity',
    'Ops Note',
    'Status',
    'Category',
    'Recipient Email',
    'Fallback Channel',
    'Fallback URL / Handle',
    'Subject',
    'Email Body',
    'Sent Timestamp',
    'Notes / Log',
    'Thread ID',
    'Cookieless Landings',
    'Consented Visits',
    'Game Starts',
    'Press Kit Downloads',
    'Last Referral At',
  ];

  const { sandbox, sheets } = createOutreachGasSandbox({
    initialSheets: {
      'Outreach - English': [reorderedPartialHeaders],
      'Outreach - Spanish': [reorderedPartialHeaders],
    },
  });

  // 1) prospectAndAddDomain (Outreach - English)
  const added = sandbox.prospectAndAddDomain('footynews.example', false);
  assert.strictEqual(added.success, true);

  const enSheet = sheets.get('Outreach - English');
  const enHeaderMap = sandbox.readSheetHeaderIndexMap_(enSheet);
  assert.ok(enHeaderMap['thread id'], 'Thread ID must exist');
  assert.ok(enHeaderMap['follow-up stage'], 'Follow-Up Stage must be migrated');
  assert.ok(enHeaderMap['next action date'], 'Next Action Date must be migrated');
  // 17 initial + 2 inserted missing follow-up headers = 19 columns, zero duplicates
  assert.strictEqual(enSheet._rows[0].length, 19);
  assert.strictEqual(enSheet._rows[0].filter((h) => h === 'Thread ID').length, 1);

  const appendedRow = enSheet._rows[1];
  assert.strictEqual(appendedRow[enHeaderMap['status'] - 1], 'PENDING_REVIEW');
  assert.strictEqual(appendedRow[enHeaderMap['company / entity'] - 1], 'Footy News HQ');
  assert.strictEqual(appendedRow[enHeaderMap['recipient email'] - 1], 'editor@footynews.example');
  assert.strictEqual(appendedRow[enHeaderMap['follow-up stage'] - 1], '');
  assert.strictEqual(appendedRow[enHeaderMap['next action date'] - 1], '');
  // Dropdown validation must be applied to the resolved Status column (col 3, not col 1!)
  assert.ok(enSheet._validationCalls.length >= 1);
  assert.strictEqual(
    enSheet._validationCalls[enSheet._validationCalls.length - 1].startCol,
    enHeaderMap['status']
  );

  // 2) ingestVerifiedProspects (Outreach - Spanish)
  const ingestRes = sandbox.ingestVerifiedProspects([
    {
      isSpanish: true,
      company: 'Soccer Desk',
      domain: 'soccerdesk.example',
      category: 'Sports Press',
      email: 'jamie@soccerdesk.example',
      subject: 'World Cup trivia angle',
      body: 'Hello Jamie',
      notes: 'Verified via Hunter',
    },
  ]);
  assert.strictEqual(ingestRes.insertedPendingReview, 1);

  const esSheet = sheets.get('Outreach - Spanish');
  const esHeaderMap = sandbox.readSheetHeaderIndexMap_(esSheet);
  assert.strictEqual(esSheet._rows[0].length, 19);
  const ingestedRow = esSheet._rows[1];
  assert.strictEqual(ingestedRow[esHeaderMap['status'] - 1], 'PENDING_REVIEW');
  assert.strictEqual(ingestedRow[esHeaderMap['company / entity'] - 1], 'Soccer Desk');
  assert.strictEqual(ingestedRow[esHeaderMap['recipient email'] - 1], 'jamie@soccerdesk.example');
  assert.strictEqual(ingestedRow[esHeaderMap['follow-up stage'] - 1], '');
  assert.strictEqual(
    esSheet._validationCalls[esSheet._validationCalls.length - 1].startCol,
    esHeaderMap['status']
  );
});

// ──────────────────────────────────────────────────────────────────────────
// 6. TZ-safe calendar math: normalizeIsoDateOnly & computeNextActionDateIso
// ──────────────────────────────────────────────────────────────────────────
test('GAS Outreach: normalizeIsoDateOnly & computeNextActionDateIso handle Asia/Jerusalem DST and UTC midnight', () => {
  const { sandbox } = createOutreachGasSandbox({ timeZone: 'Asia/Jerusalem' });

  // 2026-03-26T22:30:00.000Z is 2026-03-27 00:30:00 in Asia/Jerusalem (UTC+2 before 02:00 DST jump)
  const isoMidnightBoundary = '2026-03-26T22:30:00.000Z';
  assert.strictEqual(
    sandbox.normalizeIsoDateOnly(isoMidnightBoundary),
    '2026-03-27',
    'Full ISO timestamp must format in Asia/Jerusalem timezone'
  );
  assert.strictEqual(
    sandbox.normalizeIsoDateOnly(new Date(isoMidnightBoundary)),
    '2026-03-27',
    'Date object and full ISO timestamp string must produce identical script-TZ date'
  );

  // Bare YYYY-MM-DD strings must return unchanged
  assert.strictEqual(sandbox.normalizeIsoDateOnly('2026-03-26'), '2026-03-26');
  assert.strictEqual(sandbox.normalizeIsoDateOnly('2026-10-25'), '2026-10-25');

  // Spring-forward DST transition in Asia/Jerusalem: 2026-03-27 (23-hour local day)
  // Base time: 2026-03-26T22:30:00.000Z -> local date 2026-03-27 00:30 IST
  const springBaseMs = Date.parse('2026-03-26T22:30:00.000Z');
  assert.strictEqual(sandbox.computeNextActionDateIso(springBaseMs, 1), '2026-03-28');
  assert.strictEqual(sandbox.computeNextActionDateIso(springBaseMs, 3), '2026-03-30');
  assert.strictEqual(sandbox.computeNextActionDateIso(springBaseMs, 7), '2026-04-03');

  // Base time just before spring-forward: 2026-03-26T21:30:00.000Z -> local date 2026-03-26 23:30 IST
  // Naive +86400000ms would land at 2026-03-28 00:30 IDT (+2 calendar days instead of +1)!
  const springLateEveningMs = Date.parse('2026-03-26T21:30:00.000Z');
  assert.strictEqual(
    sandbox.computeNextActionDateIso(springLateEveningMs, 1),
    '2026-03-27',
    'Adding 1 calendar day across spring-forward DST must not skip a day'
  );
  assert.strictEqual(sandbox.computeNextActionDateIso(springLateEveningMs, 3), '2026-03-29');

  // Fall-back DST transition in Asia/Jerusalem: 2026-10-25 (25-hour local day)
  // Base time: 2026-10-24T21:30:00.000Z -> local date 2026-10-25 00:30 IDT (UTC+3)
  // Naive +86400000ms would land at 2026-10-25 23:30 IST (0 calendar days instead of +1)!
  const fallBackEarlyMorningMs = Date.parse('2026-10-24T21:30:00.000Z');
  assert.strictEqual(
    sandbox.computeNextActionDateIso(fallBackEarlyMorningMs, 1),
    '2026-10-26',
    'Adding 1 calendar day across fall-back DST must advance by 1 full calendar day'
  );
  assert.strictEqual(sandbox.computeNextActionDateIso(fallBackEarlyMorningMs, 4), '2026-10-29');
  assert.strictEqual(sandbox.computeNextActionDateIso(fallBackEarlyMorningMs, 7), '2026-11-01');
});

// ──────────────────────────────────────────────────────────────────────────
// 7. Legacy 8-column Outreach - Spanish header migration & collision-free row builder
// ──────────────────────────────────────────────────────────────────────────
test('GAS Outreach: migrateAndEnsureFollowUpHeaders_ upgrades legacy 8-col headers while preserving attribution N..R and buildOutreachRowFromHeaderMap_ avoids collisions', () => {
  const canonicalHeaders = [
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
  const attributionHeaders = [
    'Cookieless Landings',
    'Consented Visits',
    'Game Starts',
    'Press Kit Downloads',
    'Last Referral At',
  ];

  // Case A: Live Outreach - Spanish 8-col header + blank I..J + K..M follow-up + N..R attribution
  {
    const liveEsLegacyHeader = [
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
      ...attributionHeaders,
    ];
    const sampleRow = [
      'SENT',
      'FútbolFantasy',
      'Alineaciones & Fantasy',
      'admin@futbolfantasy.com',
      'Asunto legacy',
      'Hola equipo de FútbolFantasy,\n\nCuerpo del correo',
      '2025-10-12T09:00:00.000Z',
      'Successfully dispatched via Gmail',
      '',
      '',
      'thr_ff_1',
      1,
      '2025-10-19',
      14,
      9,
      21,
      3,
      '2025-10-15T12:00:00.000Z',
    ];
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        'Outreach - Spanish': [liveEsLegacyHeader, sampleRow],
      },
    });
    const sheet = sheets.get('Outreach - Spanish');
    const first = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    const snapshotAfterFirst = sheet._rows.map((r) => r.slice());
    const second = sandbox.migrateAndEnsureFollowUpHeaders_(sheet);

    assert.strictEqual(first.threadIdCol, 11);
    assert.strictEqual(first.followupStageCol, 12);
    assert.strictEqual(first.nextActionDateCol, 13);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(sheet._rows, snapshotAfterFirst);
    assert.deepStrictEqual(sheet._rows[0].slice(0, 13), canonicalHeaders);
    assert.deepStrictEqual(sheet._rows[0].slice(13, 18), attributionHeaders);
    assert.deepStrictEqual(sheet._rows[1].slice(10, 13), ['thr_ff_1', 1, '2025-10-19']);
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [
      14,
      9,
      21,
      3,
      '2025-10-15T12:00:00.000Z',
    ]);
  }

  // Case B: Legacy 8-col header with attribution directly in cols I..M (9..13)
  {
    const compactLegacyHeader = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
      ...attributionHeaders,
    ];
    const compactRow = [
      'SENT',
      'Relevo',
      'Medio Deportivo',
      'redaccion@relevo.com',
      'Asunto Relevo',
      'Hola equipo de Relevo,\n\nCuerpo',
      '2025-10-12T10:00:00.000Z',
      'Sent',
      7,
      5,
      11,
      2,
      '2025-10-14T10:00:00.000Z',
    ];
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        CompactLegacy: [compactLegacyHeader, compactRow],
      },
    });
    const sheet = sheets.get('CompactLegacy');
    sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.deepStrictEqual(sheet._rows[0].slice(0, 13), canonicalHeaders);
    assert.deepStrictEqual(sheet._rows[0].slice(13, 18), attributionHeaders);
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [7, 5, 11, 2, '2025-10-14T10:00:00.000Z']);
  }

  // Case C: Legacy 8-col header with follow-up in I..K and attribution in L..P
  {
    const packedLegacyHeader = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
      'Thread ID',
      'Follow-Up Stage',
      'Next Action Date',
      ...attributionHeaders,
    ];
    const packedRow = [
      'SENT',
      'Revista Panenka',
      'Cultura',
      'redaccion@panenka.org',
      'Asunto Panenka',
      'Hola equipo de Panenka,\n\nCuerpo',
      '2025-10-12T11:00:00.000Z',
      'Sent',
      'thr_panenka_1',
      1,
      '2025-10-19',
      3,
      2,
      5,
      1,
      '2025-10-13T11:00:00.000Z',
    ];
    const { sandbox, sheets } = createOutreachGasSandbox({
      initialSheets: {
        PackedLegacy: [packedLegacyHeader, packedRow],
      },
    });
    const sheet = sheets.get('PackedLegacy');
    sandbox.migrateAndEnsureFollowUpHeaders_(sheet);
    assert.deepStrictEqual(sheet._rows[0].slice(0, 13), canonicalHeaders);
    assert.deepStrictEqual(sheet._rows[0].slice(13, 18), attributionHeaders);
    assert.deepStrictEqual(sheet._rows[1].slice(10, 13), ['thr_panenka_1', 1, '2025-10-19']);
    assert.deepStrictEqual(sheet._rows[1].slice(13, 18), [3, 2, 5, 1, '2025-10-13T11:00:00.000Z']);
  }

  // Case D: buildOutreachRowFromHeaderMap_ never overwrites claimed columns when fallback headers are missing
  {
    const { sandbox } = createOutreachGasSandbox();
    const legacyHeaderMap = {
      status: 1,
      'company / entity': 2,
      category: 3,
      'recipient email': 4,
      subject: 5,
      'email body': 6,
      'sent timestamp': 7,
      'notes / log': 8,
      'thread id': 11,
      'follow-up stage': 12,
      'next action date': 13,
    };
    const builtRow = sandbox.buildOutreachRowFromHeaderMap_(
      legacyHeaderMap,
      {
        status: 'READY',
        company: 'RedGol',
        category: 'Medio Deportivo',
        email: 'contacto@redgol.cl',
        fallbackChannel: 'Web Form / Direct',
        fallbackUrl: 'https://redgol.cl/contacto',
        subject: 'Reto diario para RedGol',
        body: 'Hola equipo de RedGol,\n\nCuerpo del correo',
        sentTimestamp: '',
        notes: 'Auto-discovered from redgol.cl',
        threadId: '',
        followupStage: '',
        nextActionDate: '',
      },
      13
    );
    // Explicit headers land at their claimed indices (Subject=4, Email Body=5, Notes=7)
    assert.strictEqual(builtRow[4], 'Reto diario para RedGol');
    assert.strictEqual(builtRow[5], 'Hola equipo de RedGol,\n\nCuerpo del correo');
    assert.strictEqual(builtRow[7], 'Auto-discovered from redgol.cl');
    // Unmapped Fallback Channel & Fallback URL land in unoccupied slots (8 and 9), never colliding
    assert.strictEqual(builtRow[8], 'Web Form / Direct');
    assert.strictEqual(builtRow[9], 'https://redgol.cl/contacto');
  }
});

// ──────────────────────────────────────────────────────────────────────────
// 8. Sheets v4 header cache guards & Open Challenges blank col J safety
// ──────────────────────────────────────────────────────────────────────────
test('GAS Main: getCachedSheetHeadersForV4_ rejects expired/invalid header cache even when init key is warm and preserves live blank col J headers', () => {
  const { sandbox, cacheStore, cacheTtls } = createMainGasSandbox({ enableSheetsV4: true });
  const config = sandbox.getOpenChallengeSheetHeaderConfig_('Open_Challenges');
  const initKey = sandbox.getOpenChallengeSheetInitCacheKey_('Open_Challenges');

  // Warm init key without header cache -> must return null (no defaultHeaders fallback)
  cacheStore.set(initKey, 'true');
  assert.strictEqual(
    sandbox.getCachedSheetHeadersForV4_(config, initKey),
    null,
    'Missing header cache with warm init key must return null'
  );

  // Invalid / unmigrated header cache (missing Max Score) -> must return null
  cacheStore.set(
    config.cacheKey,
    JSON.stringify([
      'Challenge ID',
      'Created At',
      'Game ID',
      'Puzzle Number',
      'League Slug',
      'Creator Name',
      'Creator Participant ID',
      'Puzzle URL',
      'Lang',
      '',
      'Match ID',
      'Next Challenge ID',
    ])
  );
  assert.strictEqual(
    sandbox.getCachedSheetHeadersForV4_(config, initKey),
    null,
    'Cached headers missing required Max Score column must return null'
  );

  // Valid live headers including blank column J -> returned intact
  const liveBlankColJHeaders = [
    'Challenge ID',
    'Created At',
    'Game ID',
    'Puzzle Number',
    'League Slug',
    'Creator Name',
    'Creator Participant ID',
    'Puzzle URL',
    'Lang',
    '',
    'Match ID',
    'Next Challenge ID',
    'Max Score',
    'Series ID',
    'Parent Challenge ID',
  ];
  cacheStore.set(config.cacheKey, JSON.stringify(liveBlankColJHeaders));
  assert.deepStrictEqual(
    sandbox.getCachedSheetHeadersForV4_(config, initKey),
    liveBlankColJHeaders,
    'Valid live headers with blank column J must be preserved verbatim'
  );

  // markOpenChallengeSheetInitialized_ refreshes both init and header cache TTLs when valid headers are passed
  cacheTtls.clear();
  sandbox.markOpenChallengeSheetInitialized_('Open_Challenges', liveBlankColJHeaders);
  assert.strictEqual(cacheTtls.get(initKey), 21600);
  assert.strictEqual(cacheTtls.get(config.cacheKey), 21600);
  assert.deepStrictEqual(JSON.parse(cacheStore.get(config.cacheKey)), liveBlankColJHeaders);
});

test('GAS Main: parseOpenChallengeMetaRow_ uses missing-column sentinel for Max Score and repairOpenChallengesBlankHeaderColumn_ handles safe repair & abort', () => {
  const unmigratedBlankJ = [
    'Challenge ID',
    'Created At',
    'Game ID',
    'Puzzle Number',
    'League Slug',
    'Creator Name',
    'Creator Participant ID',
    'Puzzle URL',
    'Lang',
    '',
    'Match ID',
    'Next Challenge ID',
  ];
  const { sandbox, sheets, cacheStore, loggerMessages } = createMainGasSandbox({
    initialSheets: {
      Open_Challenges: [
        unmigratedBlankJ,
        [
          'oc_meta01',
          '2026-12-23T00:00:00Z',
          'top_transfers',
          97,
          '',
          'Alex',
          'p_alex_01',
          'https://playmaker.best/games/top_transfers_p97.html',
          'en',
          '',
          'match_m1',
          '99',
        ],
      ],
    },
  });

  const headerMap = sandbox.buildHeaderIndexMap_(unmigratedBlankJ);
  const parsed = sandbox.parseOpenChallengeMetaRow_(
    sheets.get('Open_Challenges')._rows[1],
    'oc_meta01',
    headerMap
  );
  assert.strictEqual(parsed.matchId, 'match_m1');
  assert.strictEqual(
    parsed.maxScore,
    null,
    'Unmigrated headerMap without max score must not read numeric column L as maxScore'
  );
  const parsedWithNextId = sandbox.parseOpenChallengeMetaRow_(
    [
      'oc_meta02',
      '2026-12-23T00:00:00Z',
      'top_transfers',
      97,
      '',
      'Alex',
      'p_alex_01',
      'https://playmaker.best/games/top_transfers_p97.html',
      'en',
      '',
      'match_m2',
      'oc_next0002',
    ],
    'oc_meta02',
    headerMap
  );
  assert.strictEqual(parsedWithNextId.nextChallengeId, 'oc_next0002');
  assert.strictEqual(parsedWithNextId.maxScore, null);

  // Safe repair deletes empty blank column J, appends Max Score, and clears caches
  cacheStore.set('sheet_init_v1_open_challenges', 'true');
  cacheStore.set('sheet_headers_v1_open_challenges', JSON.stringify(unmigratedBlankJ));
  const repairRes = sandbox.repairOpenChallengesBlankHeaderColumn_();
  assert.strictEqual(repairRes.status, 'repaired');
  assert.strictEqual(repairRes.deleted, true);
  assert.strictEqual(sheets.get('Open_Challenges')._rows[0][9], 'Match ID');
  assert.strictEqual(sheets.get('Open_Challenges')._rows[0][10], 'Next Challenge ID');
  assert.strictEqual(sheets.get('Open_Challenges')._rows[0][11], 'Max Score');
  assert.strictEqual(cacheStore.has('sheet_init_v1_open_challenges'), false);
  assert.strictEqual(cacheStore.has('sheet_headers_v1_open_challenges'), false);

  // Re-insert blank col J with non-empty data -> repair aborts and logs affected row
  const sheet = sheets.get('Open_Challenges');
  sheet.insertColumnsBefore(10, 1);
  sheet._rows[1][9] = 'corrupted_val';
  const abortRes = sandbox.repairOpenChallengesBlankHeaderColumn_();
  assert.strictEqual(abortRes.status, 'aborted');
  assert.strictEqual(abortRes.deleted, false);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(abortRes.affectedRows)), [
    { row: 2, value: 'corrupted_val' },
  ]);
  assert.ok(loggerMessages.some((m) => m.includes('corrupted_val')));
});

console.log(
  `\n✓ All ${passed} header lookup, outreach migration, and TZ calendar math tests passed!`
);
