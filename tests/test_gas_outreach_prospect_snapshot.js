'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const CODE_PATH = path.join(REPO_ROOT, 'gas_outreach', 'Code.js');
const CODE_SRC = fs.readFileSync(CODE_PATH, 'utf8');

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
];

const LEGACY_8_COL_HEADERS = [
  'Status',
  'Company / Entity',
  'Category',
  'Recipient Email',
  'Subject',
  'Email Body',
  'Sent Timestamp',
  'Notes / Log',
];

const LEGACY_10_COL_HEADERS = FULL_HEADERS.slice(0, 10);

function makeRow({
  status = 'READY',
  company = 'Footy Media',
  category = 'Sports Media / Web',
  email = 'editor@example-footy.com',
  fallbackChannel = 'Web Form / Direct',
  fallbackUrl = 'https://example-footy.com/contact',
  subject = 'Playmaker partnership',
  body = 'Hello from Playmaker!',
  sentTimestamp = '',
  notes = '',
  threadId = '',
  followupStage = '',
  nextActionDate = '',
} = {}) {
  return [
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
  ];
}

function createHarness({
  initialSheets = {},
  fetchHandler = null,
  scriptProps = {},
  onTryLock = null,
  uiPromptResponses = [],
} = {}) {
  const state = {
    lockHeld: false,
    lockAcquisitions: 0,
    rpcLog: [],
    alerts: [],
    logs: [],
  };

  function recordRpc(sheetName, op) {
    state.rpcLog.push({
      sheetName,
      op,
      locked: state.lockHeld,
    });
  }

  function createSheet(name, initialRows = []) {
    const rows = initialRows.map((r) => [...r]);

    function makeRange(startRow, startCol, numRows, numCols) {
      const range = {
        getValue() {
          recordRpc(name, 'getValue');
          const row = rows[startRow - 1] || [];
          return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
        },
        getValues() {
          recordRpc(name, 'range.getValues');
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
          recordRpc(name, 'setValue');
          while (rows.length < startRow) rows.push([]);
          while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
          rows[startRow - 1][startCol - 1] = val;
          return range;
        },
        setValues(values) {
          recordRpc(name, 'setValues');
          for (let r = 0; r < values.length; r++) {
            const targetRowIdx = startRow - 1 + r;
            while (rows.length <= targetRowIdx) rows.push([]);
            for (let c = 0; c < values[r].length; c++) {
              const targetColIdx = startCol - 1 + c;
              while (rows[targetRowIdx].length <= targetColIdx) rows[targetRowIdx].push('');
              rows[targetRowIdx][targetColIdx] = values[r][c];
            }
          }
          return range;
        },
        setDataValidation() {
          recordRpc(name, 'setDataValidation');
          return range;
        },
        setBackground() {
          return range;
        },
        setFontColor() {
          return range;
        },
        setFontWeight() {
          return range;
        },
        setHorizontalAlignment() {
          return range;
        },
        setVerticalAlignment() {
          return range;
        },
        setWrap() {
          return range;
        },
      };
      return range;
    }

    return {
      _rows: rows,
      getName: () => name,
      getLastRow: () => {
        recordRpc(name, 'getLastRow');
        return rows.length;
      },
      getLastColumn: () => {
        recordRpc(name, 'getLastColumn');
        return rows.reduce((m, r) => Math.max(m, r.length), 0);
      },
      getDataRange: () => ({
        getValues: () => {
          recordRpc(name, 'dataRange.getValues');
          return rows.map((r) => [...r]);
        },
      }),
      getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
      appendRow: (row) => {
        recordRpc(name, 'appendRow');
        rows.push([...row]);
      },
      insertColumnsBefore: (beforeCol, count) => {
        recordRpc(name, 'insertColumnsBefore');
        const idx = beforeCol - 1;
        for (let r = 0; r < rows.length; r++) {
          while (rows[r].length < idx) rows[r].push('');
          rows[r].splice(idx, 0, ...new Array(count).fill(''));
        }
      },
      setFrozenRows: () => {},
      setColumnWidth: () => {},
      autoResizeColumns: () => {},
    };
  }

  const sheets = {};
  for (const [tabName, initialRows] of Object.entries(initialSheets)) {
    sheets[tabName] = createSheet(tabName, initialRows);
  }

  const ss = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      recordRpc(name, 'insertSheet');
      const created = createSheet(name, []);
      sheets[name] = created;
      return created;
    },
    getActiveSheet: () => Object.values(sheets)[0] || null,
  };

  const propsStore = { ...scriptProps };
  let promptIdx = 0;

  const ui = {
    ButtonSet: { OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', CANCEL: 'CANCEL' },
    prompt: () => {
      const resp = uiPromptResponses[promptIdx++] || { button: 'CANCEL', text: '' };
      return {
        getSelectedButton: () => resp.button,
        getResponseText: () => resp.text,
      };
    },
    alert: (msg) => {
      state.alerts.push(String(msg));
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Logger: {
      log: (msg) => state.logs.push(String(msg)),
    },
    Utilities: {
      sleep: () => {},
      formatDate: (d) => new Date(d).toISOString(),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null,
        setProperty: (k, v) => {
          propsStore[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsStore[k];
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          state.lockHeld = true;
          state.lockAcquisitions++;
          if (typeof onTryLock === 'function') {
            onTryLock({ sheets, ss, state });
          }
          return true;
        },
        releaseLock: () => {
          state.lockHeld = false;
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      getUi: () => ui,
      flush: () => {
        recordRpc('__spreadsheet__', 'flush');
      },
      newDataValidation: () => ({
        requireValueInList: () => ({
          build: () => ({ type: 'valueInList' }),
        }),
      }),
    },
    UrlFetchApp: {
      fetch: (url, params) => {
        if (typeof fetchHandler === 'function') {
          return fetchHandler(url, params);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>Soccer Hub</title><body>Contact contact@soccerhub.test</body></html>',
        };
      },
    },
    Session: {
      getScriptTimeZone: () => 'UTC',
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(CODE_SRC, sandbox);

  function resetRpcLog() {
    state.rpcLog.length = 0;
  }

  function getLockedStats() {
    const locked = state.rpcLog.filter((e) => e.locked);
    const lockedGetValues = locked.filter(
      (e) => e.op === 'dataRange.getValues' || e.op === 'range.getValues'
    );
    return {
      lockedTotal: locked.length,
      lockedGetValues: lockedGetValues.length,
      lockedOps: locked,
    };
  }

  return { sandbox, ss, sheets, state, propsStore, resetRpcLog, getLockedStats };
}

function makeThreePopulatedTabs() {
  return {
    'Outreach - Spanish': [
      FULL_HEADERS,
      makeRow({
        status: 'READY',
        company: 'Futbol Diario',
        email: 'hola@futboldiario.es',
        fallbackUrl: 'https://futboldiario.es/contacto',
        notes: 'Notes mention https://notessite-es.com',
      }),
    ],
    'Outreach - English': [
      FULL_HEADERS,
      makeRow({
        status: 'SENT',
        company: 'Premier Weekly',
        email: 'team@premierweekly.co.uk',
        fallbackUrl: 'https://premierweekly.co.uk/about',
        notes: 'Sent earlier',
      }),
    ],
    'Outreach - Portuguese': [
      FULL_HEADERS,
      makeRow({
        status: 'PENDING_REVIEW',
        company: 'Bola Brasil',
        email: 'contato@bolabrasil.com.br',
        fallbackUrl: 'https://bolabrasil.com.br/contato',
        notes: 'PT lead',
      }),
    ],
  };
}

function runTests() {
  console.log('▶ Running GAS Outreach Single-Pass Prospect Snapshot Tests...');

  // 1. Single-domain prospectAndAddDomain (with primaryEmail) across all 3 populated tabs
  {
    const { sandbox, sheets, getLockedStats } = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Pitch Tactics</title><body>Reach us at contact@pitchtactics.io</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('pitchtactics.io', 'en');
    assert.strictEqual(res.success, true, 'Expected prospectAndAddDomain with email to succeed');
    assert.strictEqual(res.email, 'contact@pitchtactics.io');

    const { lockedGetValues, lockedTotal } = getLockedStats();
    assert.ok(
      lockedGetValues <= 3,
      `Expected <= 3 locked getValues() RPCs with primaryEmail, got ${lockedGetValues}`
    );
    assert.strictEqual(
      lockedGetValues,
      3,
      'Expected exactly 3 locked getValues() RPCs (1 per tab)'
    );
    assert.ok(
      lockedTotal <= 8,
      `Expected <= 8 total locked Sheets RPCs with primaryEmail, got ${lockedTotal}`
    );

    const appended = sheets['Outreach - English']._rows[2];
    assert.strictEqual(appended[0], 'PENDING_REVIEW');
    assert.strictEqual(appended[1], 'Pitch Tactics');
    assert.strictEqual(appended[3], 'contact@pitchtactics.io');
    console.log(
      `  ✓ prospectAndAddDomain (with primaryEmail): ${lockedGetValues} locked getValues(), ${lockedTotal} total locked RPCs`
    );
  }

  // 2. Single-domain prospectAndAddDomain on NEEDS_FALLBACK path (no primaryEmail)
  {
    const { sandbox, sheets, getLockedStats } = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>No Email FC</title><body>Follow us on twitter.com/noemailfc</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('noemailfc.com', 'en');
    assert.strictEqual(res.success, true, 'Expected NEEDS_FALLBACK prospect to succeed');
    assert.strictEqual(res.email, '');

    const { lockedGetValues, lockedTotal } = getLockedStats();
    assert.ok(
      lockedGetValues <= 3,
      `Expected <= 3 locked getValues() RPCs on NEEDS_FALLBACK, got ${lockedGetValues}`
    );
    assert.strictEqual(lockedGetValues, 3);
    assert.ok(
      lockedTotal <= 8,
      `Expected <= 8 total locked Sheets RPCs on NEEDS_FALLBACK, got ${lockedTotal}`
    );

    const appended = sheets['Outreach - English']._rows[2];
    assert.strictEqual(appended[0], 'NEEDS_FALLBACK');
    assert.strictEqual(appended[3], '');
    console.log(
      `  ✓ prospectAndAddDomain (NEEDS_FALLBACK): ${lockedGetValues} locked getValues(), ${lockedTotal} total locked RPCs`
    );
  }

  // 3. 25-domain promptProspectDomains batch RPC budget
  {
    const domains = [];
    for (let i = 1; i <= 25; i++) {
      domains.push(`clubblog${i}.example.org`);
    }
    const { sandbox, sheets, getLockedStats } = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      uiPromptResponses: [
        { button: 'OK', text: domains.join('\n') },
        { button: 'OK', text: 'EN' },
      ],
      fetchHandler: (url) => {
        const match = String(url).match(/https?:\/\/([^/]+)/i);
        const host = match ? match[1] : 'unknown.org';
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            `<html><title>Blog ${host}</title><body>Email contact@${host}</body></html>`,
        };
      },
    });

    sandbox.promptProspectDomains();
    assert.strictEqual(
      sheets['Outreach - English']._rows.length,
      2 + 25,
      'All 25 domains should be appended'
    );
    const { lockedGetValues, lockedTotal } = getLockedStats();
    assert.ok(
      lockedGetValues <= 75,
      `Expected <= 75 locked getValues() RPCs for 25-domain batch, got ${lockedGetValues}`
    );
    assert.ok(
      lockedTotal <= 200,
      `Expected <= 200 total locked Sheets RPCs for 25-domain batch, got ${lockedTotal}`
    );
    console.log(
      `  ✓ 25-domain promptProspectDomains batch: ${lockedGetValues} locked getValues(), ${lockedTotal} total locked RPCs`
    );
  }

  // 4. Cross-tab domain duplicate parity (via email, fallback URL, and notes) including concurrent lock race
  {
    const cases = [
      {
        label: 'email domain',
        targetDomain: 'raced-email.com',
        concurrentRow: makeRow({
          status: 'READY',
          company: 'Raced Email',
          email: 'hello@raced-email.com',
          fallbackUrl: 'https://other.invalid',
          notes: '',
        }),
      },
      {
        label: 'fallback URL',
        targetDomain: 'raced-fallback.com',
        concurrentRow: makeRow({
          status: 'NEEDS_FALLBACK',
          company: 'Raced Fallback',
          email: '',
          fallbackUrl: 'https://www.raced-fallback.com/contact',
          notes: '',
        }),
      },
      {
        label: 'notes column',
        targetDomain: 'raced-notes.com',
        concurrentRow: makeRow({
          status: 'READY',
          company: 'Raced Notes',
          email: 'info@unrelated.org',
          fallbackUrl: 'https://unrelated.org',
          notes: 'Auto-prospectado desde raced-notes.com',
        }),
      },
    ];

    for (const tc of cases) {
      let injected = false;
      const { sandbox, sheets, getLockedStats } = createHarness({
        initialSheets: makeThreePopulatedTabs(),
        onTryLock: ({ sheets: liveSheets }) => {
          if (!injected) {
            liveSheets['Outreach - Spanish']._rows.push(tc.concurrentRow);
            injected = true;
          }
        },
        fetchHandler: () => ({
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            `<html><title>Fresh Site</title><body>contact@fresh-${tc.targetDomain}</body></html>`,
        }),
      });

      const res = sandbox.prospectAndAddDomain(tc.targetDomain, 'en');
      assert.strictEqual(res.success, false, `Expected duplicate via ${tc.label} to be blocked`);
      assert.strictEqual(res.duplicate, true, `Expected duplicate:true via ${tc.label}`);
      assert.strictEqual(sheets['Outreach - English']._rows.length, 2, 'Should not append row');
      const { lockedGetValues } = getLockedStats();
      assert.strictEqual(lockedGetValues, 3, 'Should still read each tab only once inside lock');
    }
    console.log(
      '  ✓ Cross-tab duplicate parity (email, fallback URL, notes) verified inside lock snapshot'
    );
  }

  // 5. SUPPRESSED_SEND_STATUSES (email, fallbackUrl col 6, company) & pending sent ledger parity
  {
    const pendingLedger = JSON.stringify([
      {
        k: 'i',
        r: 2,
        e: 'ledger@pendingclub.org',
        c: 'Pending Ledger FC',
        t: 'E',
        ts: Date.now(),
      },
    ]);

    const { sandbox, ss, resetRpcLog, state } = createHarness({
      initialSheets: {
        'Outreach - Spanish': [
          FULL_HEADERS,
          makeRow({
            status: 'FALLBACK_SENT',
            company: 'Suppressed Fallback FC',
            email: '',
            fallbackUrl: 'https://suppressed-fallback.es/contacto',
          }),
          makeRow({
            status: 'READY',
            company: 'Not Suppressed FC',
            email: 'open@notsuppressed.es',
            fallbackUrl: 'https://notsuppressed.es',
          }),
        ],
        'Outreach - English': [
          FULL_HEADERS,
          makeRow({
            status: 'UNSUBSCRIBED',
            company: 'Opted Out Blog',
            email: 'editor@optedout.co.uk',
            fallbackUrl: 'https://optedout.co.uk',
          }),
        ],
        'Outreach - Portuguese': [FULL_HEADERS],
      },
      scriptProps: {
        OUTREACH_PENDING_SENT_LEDGER: pendingLedger,
      },
    });

    const snapshot = sandbox.loadOutreachProspectSnapshot_(ss);
    resetRpcLog();

    const suppressed = sandbox.buildSuppressedRecipientsMap(ss, snapshot);
    assert.strictEqual(
      state.rpcLog.length,
      0,
      'buildSuppressedRecipientsMap with prospectSnapshot must issue 0 Sheets RPCs'
    );
    assert.ok(suppressed.has('editor@optedout.co.uk'), 'Should suppress UNSUBSCRIBED email');
    assert.ok(
      suppressed.has('domain:suppressed-fallback.es'),
      'Should extract domain suppression from col 6 (row[5]) fallbackUrl on FALLBACK_SENT row'
    );
    assert.ok(suppressed.has('ledger@pendingclub.org'), 'Should merge pending sent ledger entries');
    assert.ok(
      !suppressed.has('open@notsuppressed.es'),
      'Should NOT suppress READY rows outside SUPPRESSED_SEND_STATUSES'
    );

    // End-to-end: prospectAndAddDomain blocks a lead whose email is in the pending sent ledger
    const blockedByLedger = sandbox.prospectAndAddDomain('newdomain-ledger.com', 'en');
    assert.strictEqual(blockedByLedger.success, true); // sanity: different email succeeds

    const ledgerHarness = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      scriptProps: { OUTREACH_PENDING_SENT_LEDGER: pendingLedger },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Another Brand</title><body>Write ledger@pendingclub.org</body></html>',
      }),
    });
    const suppressedRes = ledgerHarness.sandbox.prospectAndAddDomain('brandnew-site.com', 'en');
    assert.strictEqual(suppressedRes.success, false);
    assert.strictEqual(suppressedRes.suppressed, true);
    assert.strictEqual(ledgerHarness.getLockedStats().lockedGetValues, 3);
    console.log(
      '  ✓ SUPPRESSED_SEND_STATUSES (incl. col 6 fallbackUrl) and pending sent ledger parity verified'
    );
  }

  // 6. Duplicate primary email on a different domain (listExistingDomainsAndEmails with snapshot)
  {
    const { sandbox, sheets, getLockedStats } = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Different Domain</title><body>Email hola@futboldiario.es</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('completely-different-domain.com', 'en');
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.duplicate, true);
    assert.strictEqual(res.email, 'hola@futboldiario.es');
    assert.strictEqual(sheets['Outreach - English']._rows.length, 2);
    assert.strictEqual(getLockedStats().lockedGetValues, 3);
    console.log('  ✓ Duplicate primary email across tabs caught using shared prospectSnapshot');
  }

  // 7. Missing-tab auto-creation (Outreach - Portuguese) with seeded duplicate conflict & non-conflict
  {
    // First discover a seeded domain from PORTUGUESE_LEADS inside the VM
    const probe = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [FULL_HEADERS],
      },
    });
    const firstPtLead = vm.runInContext('PORTUGUESE_LEADS', probe.sandbox)[0];
    const seededEmail = String(firstPtLead.email || '')
      .trim()
      .toLowerCase();
    const seededFallback = String(firstPtLead.fallbackUrl || '');
    const seededDomain = seededEmail.includes('@')
      ? seededEmail.split('@')[1]
      : seededFallback.match(/https?:\/\/([^/]+)/i)[1].replace(/^www\./, '');

    // 7a: Seeded duplicate conflict after setupSheetTab
    const conflictHarness = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [FULL_HEADERS],
      },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          `<html><title>Seeded PT</title><body>contact@${seededDomain}</body></html>`,
      }),
    });

    const conflictRes = conflictHarness.sandbox.prospectAndAddDomain(seededDomain, 'pt');
    assert.strictEqual(
      conflictRes.success,
      false,
      'Seeded PT lead domain must be detected after setupSheetTab'
    );
    assert.strictEqual(conflictRes.duplicate, true);
    assert.ok(
      conflictHarness.sheets['Outreach - Portuguese'],
      'Missing PT tab should have been created'
    );

    const lockedEsReads = conflictHarness.state.rpcLog.filter(
      (e) =>
        e.locked &&
        e.sheetName === 'Outreach - Spanish' &&
        (e.op === 'dataRange.getValues' || e.op === 'range.getValues')
    ).length;
    const lockedEnReads = conflictHarness.state.rpcLog.filter(
      (e) =>
        e.locked &&
        e.sheetName === 'Outreach - English' &&
        (e.op === 'dataRange.getValues' || e.op === 'range.getValues')
    ).length;
    assert.strictEqual(lockedEsReads, 1, 'ES tab must not be rescanned after PT tab setup');
    assert.strictEqual(lockedEnReads, 1, 'EN tab must not be rescanned after PT tab setup');

    // 7b: Non-conflicting PT domain after missing-tab auto-creation
    const okHarness = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [FULL_HEADERS],
      },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Futebol Novo</title><body>contato@futebolnovo.com.br</body></html>',
      }),
    });
    const okRes = okHarness.sandbox.prospectAndAddDomain('futebolnovo.com.br', 'pt');
    assert.strictEqual(okRes.success, true);
    const ptRows = okHarness.sheets['Outreach - Portuguese']._rows;
    assert.strictEqual(ptRows[ptRows.length - 1][3], 'contato@futebolnovo.com.br');
    console.log(
      '  ✓ Missing-tab auto-creation refreshes only the new tab and catches seeded duplicate conflicts'
    );
  }

  // 8. Legacy header migration (8-col missing Fallback, 10-col missing FOLLOWUP_HEADERS, empty sheet)
  {
    // 8a: Legacy 8-column sheet missing Fallback headers
    const h8 = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [
          LEGACY_8_COL_HEADERS,
          ['READY', 'Old Lead', 'Blog', 'old@legacy8.com', 'Subj', 'Body', '', 'Notes'],
        ],
        'Outreach - Portuguese': [FULL_HEADERS],
      },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Migrated 8</title><body>contact@migrated8.com</body></html>',
      }),
    });
    const r8 = h8.sandbox.prospectAndAddDomain('migrated8.com', 'en');
    assert.strictEqual(r8.success, true);
    const en8 = h8.sheets['Outreach - English']._rows;
    assert.strictEqual(en8[0][4], 'Fallback Channel', 'Legacy 8-col sheet must migrate headers');
    assert.strictEqual(en8[0][10], 'Thread ID', 'Legacy 8-col sheet must include FOLLOWUP_HEADERS');
    assert.strictEqual(en8[2][3], 'contact@migrated8.com');

    // 8b: Legacy 10-column sheet missing FOLLOWUP_HEADERS
    const h10 = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [LEGACY_10_COL_HEADERS],
        'Outreach - Portuguese': [FULL_HEADERS],
      },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Migrated 10</title><body>contact@migrated10.com</body></html>',
      }),
    });
    const r10 = h10.sandbox.prospectAndAddDomain('migrated10.com', 'en');
    assert.strictEqual(r10.success, true);
    const en10 = h10.sheets['Outreach - English']._rows;
    assert.strictEqual(en10[0][10], 'Thread ID', 'Legacy 10-col sheet must add Thread ID');
    assert.strictEqual(en10[0][11], 'Follow-Up Stage');
    assert.strictEqual(en10[0][12], 'Next Action Date');
    assert.strictEqual(en10[1][3], 'contact@migrated10.com');

    // 8c: Empty existing sheet (0 rows)
    const hEmpty = createHarness({
      initialSheets: {
        'Outreach - Spanish': [FULL_HEADERS],
        'Outreach - English': [],
        'Outreach - Portuguese': [FULL_HEADERS],
      },
      fetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>Empty Tab</title><body>contact@emptytab.com</body></html>',
      }),
    });
    const rEmpty = hEmpty.sandbox.prospectAndAddDomain('emptytab.com', 'en');
    assert.strictEqual(rEmpty.success, true);
    assert.strictEqual(hEmpty.sheets['Outreach - English']._rows[0][0], 'Status');
    assert.strictEqual(hEmpty.sheets['Outreach - English']._rows[1][3], 'contact@emptytab.com');
    console.log(
      '  ✓ Legacy 8-col, 10-col, and empty sheets still run migrateAndEnsureFollowUpHeaders_'
    );
  }

  // 9. Backward compatibility (no snapshot arg) & lock-boundary isolation
  {
    const { sandbox, ss, sheets } = createHarness({
      initialSheets: makeThreePopulatedTabs(),
      fetchHandler: (url) => {
        const host = String(url).match(/https?:\/\/([^/]+)/i)[1];
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => `<html><title>Site ${host}</title><body>info@${host}</body></html>`,
        };
      },
    });

    assert.strictEqual(sandbox.isDomainDuplicateAcrossTabs(ss, 'futboldiario.es'), true);
    assert.strictEqual(sandbox.isDomainDuplicateAcrossTabs(ss, 'never-seen.org'), false);
    const suppressedNoSnap = sandbox.buildSuppressedRecipientsMap(ss);
    assert.ok(suppressedNoSnap.has('team@premierweekly.co.uk'));
    const existingNoSnap = sandbox.listExistingDomainsAndEmails(ss);
    assert.ok(existingNoSnap.emails.includes('hola@futboldiario.es'));

    // Sequential calls do not share cached rows across ScriptLock boundaries
    const first = sandbox.prospectAndAddDomain('lockbound1.org', 'en');
    assert.strictEqual(first.success, true);
    // Simulate external writer inserting lockbound2.org between locks
    sheets['Outreach - Spanish']._rows.push(
      makeRow({
        status: 'READY',
        company: 'External Insert',
        email: 'hi@lockbound2.org',
        fallbackUrl: 'https://lockbound2.org',
      })
    );
    const second = sandbox.prospectAndAddDomain('lockbound2.org', 'en');
    assert.strictEqual(second.success, false);
    assert.strictEqual(second.duplicate, true);
    console.log('  ✓ Backward compatibility and strict ScriptLock snapshot isolation verified');
  }

  console.log('✅ All GAS Outreach Single-Pass Prospect Snapshot tests passed!');
}

runTests();
