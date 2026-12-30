'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const CODE_PATH = path.join(REPO_ROOT, 'gas_outreach', 'Code.js');
const README_PATH = path.join(REPO_ROOT, 'gas_outreach', 'README.md');
const VALID_TOKEN = 'test-outreach-tri-locale-token-1234567890';

const HEADERS = [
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

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => [...r]);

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

  return {
    _rows: rows,
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    getRangeList: (a1List) => ({
      setValue(val) {
        for (const a1 of a1List) {
          const parts = a1.split(':');
          const startMatch = parts[0].match(/^([A-Z]+)(\d+)$/i);
          const endMatch = (parts[1] || parts[0]).match(/^([A-Z]+)(\d+)$/i);
          if (!startMatch || !endMatch) continue;
          const col = startMatch[1].toUpperCase().charCodeAt(0) - 64;
          const startRow = parseInt(startMatch[2], 10);
          const endRow = parseInt(endMatch[2], 10);
          for (let row = startRow; row <= endRow; row++) {
            makeRange(row, col, 1, 1).setValue(val);
          }
        }
      },
    }),
    appendRow: (row) => {
      rows.push([...row]);
    },
    deleteRow: (rowIndex) => {
      if (rowIndex >= 1 && rowIndex <= rows.length) {
        rows.splice(rowIndex - 1, 1);
      }
    },
    clearContents: () => {
      rows.length = 0;
    },
    setFrozenRows: () => {},
    setColumnWidth: () => {},
  };
}

function loadSandbox({
  sheets = {},
  activeSheetName = 'Outreach - English',
  scriptProperties = {},
  urlFetchHandler = null,
  uiPromptResponses = [],
  uiAlertResponse = 'YES',
  remainingQuota = 100,
  threadsById = {},
  gmailSearchHandler = null,
} = {}) {
  const code = fs.readFileSync(CODE_PATH, 'utf8');
  const uiPrompts = [];
  const uiAlerts = [];
  const logMessages = [];
  const sentEmails = [];
  const menuItems = [];
  let promptIdx = 0;
  let draftCounter = 1;

  const propsMap = Object.assign(
    {
      OUTREACH_API_TOKEN: VALID_TOKEN,
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, London',
    },
    scriptProperties
  );

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = createMockSheet(name, []);
      return sheets[name];
    },
    getActiveSheet: () => sheets[activeSheetName] || null,
  };

  const mockUi = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    prompt: (title, message) => {
      uiPrompts.push({ title, message });
      const next = uiPromptResponses[promptIdx++] || { button: 'CANCEL', text: '' };
      return {
        getSelectedButton: () => next.button,
        getResponseText: () => next.text,
      };
    },
    alert: (title, message) => {
      uiAlerts.push({ title, message });
      return uiAlertResponse;
    },
    createMenu: (title) => {
      const builder = {
        _title: title,
        addItem(label, fn) {
          menuItems.push({ label, fn });
          return builder;
        },
        addSeparator() {
          return builder;
        },
        addToUi() {
          return builder;
        },
      };
      return builder;
    },
  };

  let quota = remainingQuota;

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Error,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    Logger: {
      log: (msg) => logMessages.push(String(msg)),
    },
    Utilities: {
      sleep: () => {},
      formatDate: (date) => {
        const d = date instanceof Date ? date : new Date(date);
        return d.toISOString().slice(0, 10);
      },
      getUuid: () => 'uuid-' + Math.random().toString(36).slice(2),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          Object.prototype.hasOwnProperty.call(propsMap, k) ? propsMap[k] : null,
        setProperty: (k, v) => {
          propsMap[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsMap[k];
        },
        getProperties: () => Object.assign({}, propsMap),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    SpreadsheetApp: {
      openById: () => mockSpreadsheet,
      getActiveSpreadsheet: () => mockSpreadsheet,
      getUi: () => mockUi,
      flush: () => {},
      newDataValidation: () => ({
        requireValueInList: () => ({ build: () => ({}) }),
      }),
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
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
      getActiveUser: () => ({ getEmail: () => 'ops@playmaker.best' }),
      getScriptTimeZone: () => 'UTC',
    },
    MailApp: {
      getRemainingDailyQuota: () => quota,
    },
    GmailApp: {
      search: (query, start, max) =>
        typeof gmailSearchHandler === 'function' ? gmailSearchHandler(query, start, max) : [],
      getThreadById: (id) => threadsById[id] || null,
      getMessagesForThreads: (threads) => threads.map((t) => t.getMessages()),
      sendEmail: (to, subject, body, options) => {
        sentEmails.push({ to, subject, body, options });
        quota = Math.max(0, quota - 1);
      },
      createDraft: (to, subject, body, options) => {
        const threadId = 'thread-draft-' + draftCounter++;
        return {
          send: () => {
            sentEmails.push({ to, subject, body, options, threadId });
            quota = Math.max(0, quota - 1);
            return {
              getThread: () => ({
                getId: () => threadId,
              }),
            };
          },
          deleteDraft: () => {},
        };
      },
    },
    UrlFetchApp: {
      fetch: (url, params) => {
        if (typeof urlFetchHandler === 'function') {
          return urlFetchHandler(url, params);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><head><title>Futebol Brasil</title></head><body><a href="mailto:contato@futebolbrasil.com.br">Contato</a></body></html>',
        };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  return {
    sandbox,
    sheets,
    propsMap,
    uiPrompts,
    uiAlerts,
    logMessages,
    sentEmails,
    menuItems,
  };
}

function makeReadyRow(tabLang, idx) {
  const domain = `partner-${tabLang}-${idx}.example`;
  const email = `editor@${domain}`;
  const isPt = tabLang === 'pt';
  const isEs = tabLang === 'es';
  const body = isPt
    ? `Olá equipe ${idx},\n\nConfira https://playmaker.best/pt/?utm_source=p_${idx}&utm_medium=outreach_email&utm_campaign=partner_outreach_pt\n\nSe preferir não receber mais e-mails nossos, basta responder com "cancelar".`
    : isEs
      ? `Hola equipo ${idx},\n\nMira https://playmaker.best/es/?utm_source=p_${idx}&utm_medium=outreach_email&utm_campaign=partner_outreach_es\n\nResponde "baja" si no deseas más correos.`
      : `Hi team ${idx},\n\nCheck https://playmaker.best/?utm_source=p_${idx}&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\nReply "unsubscribe" to opt out.`;
  return [
    'READY',
    `Partner ${tabLang.toUpperCase()} ${idx}`,
    'Sports Media / Web',
    email,
    'Web Form',
    `https://${domain}/contact`,
    `Daily trivia for Partner ${tabLang.toUpperCase()} ${idx}`,
    body,
    '',
    '',
    '',
    '',
    '',
  ];
}

function runTests() {
  console.log('▶ Running GAS Outreach Tri-Locale Routing & Telemetry Tests...');

  // 1. prospectAndAddDomain routes PT, auto-creates Outreach - Portuguese, and preserves EN/ES boolean compatibility
  {
    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
      },
      urlFetchHandler: (url) => {
        if (url.includes('futebolbr.com.br')) {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><head><title>Futebol BR</title></head><body>contato@futebolbr.com.br</body></html>',
          };
        }
        if (url.includes('futboles.es')) {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><head><title>Futbol ES</title></head><body>redaccion@futboles.es</body></html>',
          };
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><head><title>Footy EN</title></head><body>editor@footyen.org</body></html>',
        };
      },
    });

    assert.strictEqual(env.sheets['Outreach - Portuguese'], undefined);
    const ptRes = env.sandbox.prospectAndAddDomain('futebolbr.com.br', 'pt');
    assert.strictEqual(ptRes.success, true);
    assert.ok(
      env.sheets['Outreach - Portuguese'],
      'Outreach - Portuguese tab must be auto-created'
    );
    const ptRows = env.sheets['Outreach - Portuguese']._rows;
    assert.ok(
      ptRows.length > 2,
      'Auto-created PT tab must include seeded PORTUGUESE_LEADS + new row'
    );
    const addedPt = ptRows[ptRows.length - 1];
    assert.strictEqual(addedPt[3], 'contato@futebolbr.com.br');
    assert.strictEqual(addedPt[2], 'Mídia Esportiva / Web');
    assert.ok(addedPt[7].includes('playmaker.best/pt/'), 'PT pitch must use /pt/ URL');
    assert.ok(addedPt[7].includes('partner_outreach_pt'), 'PT pitch must use partner_outreach_pt');

    // Legacy boolean compatibility: true -> Spanish, false -> English
    const esRes = env.sandbox.prospectAndAddDomain('futboles.es', true);
    assert.strictEqual(esRes.success, true);
    assert.strictEqual(
      env.sheets['Outreach - Spanish']._rows[env.sheets['Outreach - Spanish']._rows.length - 1][3],
      'redaccion@futboles.es'
    );

    const enRes = env.sandbox.prospectAndAddDomain('footyen.org', false);
    assert.strictEqual(enRes.success, true);
    assert.strictEqual(
      env.sheets['Outreach - English']._rows[env.sheets['Outreach - English']._rows.length - 1][3],
      'editor@footyen.org'
    );

    console.log(
      '  ✓ prospectAndAddDomain routes PT (auto-creating tab from PORTUGUESE_LEADS) and preserves legacy boolean EN/ES routing'
    );
  }

  // 2. promptProspectDomains prompts for ES/EN/PT, routes PT, and reports Outreach - Portuguese
  {
    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
      },
      uiPromptResponses: [
        { button: 'OK', text: 'campeonatobr.com.br' },
        { button: 'OK', text: 'PT' },
      ],
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><head><title>Campeonato BR</title></head><body>contato@campeonatobr.com.br</body></html>',
      }),
    });

    const summary = env.sandbox.promptProspectDomains();
    assert.strictEqual(summary.addedCount, 1);
    assert.ok(
      env.uiPrompts[1].message.includes('PT'),
      'Language prompt must mention PT alongside ES and EN'
    );
    assert.ok(
      env.uiAlerts[0].message.includes('Outreach - Portuguese'),
      'Summary alert must report Outreach - Portuguese target tab'
    );
    assert.strictEqual(env.sheets['Outreach - Portuguese']._rows.length, 2);
    assert.strictEqual(env.sheets['Outreach - Spanish']._rows.length, 1);
    assert.strictEqual(env.sheets['Outreach - English']._rows.length, 1);

    console.log(
      '  ✓ promptProspectDomains accepts PT, resolves via resolveOutreachLanguage_, and reports Outreach - Portuguese'
    );
  }

  // 3. doPost(action: 'prospect_domain') accepts payload.language, payload.locale, query params, and legacy isSpanish
  {
    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
      },
      urlFetchHandler: (url) => {
        const host = url.replace(/^https?:\/\//, '').split('/')[0];
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            `<html><head><title>${host}</title></head><body>contato@${host}</body></html>`,
        };
      },
    });

    const callPost = (payloadObj, parameterObj = {}) => {
      const out = env.sandbox.doPost({
        parameter: parameterObj,
        postData: { contents: JSON.stringify(Object.assign({ token: VALID_TOKEN }, payloadObj)) },
      });
      return JSON.parse(out.getContent());
    };

    const r1 = callPost({
      action: 'prospect_domain',
      domain: 'golbr.com.br',
      language: 'pt',
    });
    assert.strictEqual(r1.status, 'ok');
    assert.strictEqual(r1.result.success, true);
    assert.ok(
      env.sheets['Outreach - Portuguese']._rows.some((r) => r[3] === 'contato@golbr.com.br')
    );

    const r2 = callPost({
      action: 'prospect_domain',
      domain: 'placarbr.com.br',
      locale: 'pt-BR',
    });
    assert.strictEqual(r2.status, 'ok');
    assert.strictEqual(r2.result.success, true);
    assert.ok(
      env.sheets['Outreach - Portuguese']._rows.some((r) => r[3] === 'contato@placarbr.com.br')
    );

    const r3 = callPost(
      { action: 'prospect_domain', domain: 'querypt.com.br' },
      { language: 'pt' }
    );
    assert.strictEqual(r3.status, 'ok');
    assert.strictEqual(r3.result.success, true);
    assert.ok(
      env.sheets['Outreach - Portuguese']._rows.some((r) => r[3] === 'contato@querypt.com.br')
    );

    const r4 = callPost({
      action: 'prospect_domain',
      domain: 'legacyes.es',
      isSpanish: true,
    });
    assert.strictEqual(r4.status, 'ok');
    assert.ok(env.sheets['Outreach - Spanish']._rows.some((r) => r[3] === 'contato@legacyes.es'));

    const r5 = callPost({
      action: 'prospect_domain',
      domain: 'legacyen.org',
      isSpanish: false,
    });
    assert.strictEqual(r5.status, 'ok');
    assert.ok(env.sheets['Outreach - English']._rows.some((r) => r[3] === 'contato@legacyen.org'));

    console.log(
      '  ✓ doPost(prospect_domain) honors payload/query language & locale and preserves legacy isSpanish fallback'
    );
  }

  // 4. resetErrorsToReady operates on Outreach - Portuguese when active without touching Spanish
  {
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      ['ERROR', 'Erro 1', 'Mídia', 'e1@br.example', '', '', 's', 'b', '', '', '', '', ''],
      ['SENT', 'Enviado', 'Mídia', 's1@br.example', '', '', 's', 'b', '', '', '', '', ''],
      ['ERROR', 'Erro 2', 'Mídia', 'e2@br.example', '', '', 's', 'b', '', '', '', '', ''],
      ['UNSUBSCRIBED', 'OptOut', 'Mídia', 'u1@br.example', '', '', 's', 'b', '', '', '', '', ''],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      ['ERROR', 'Error ES', 'Medio', 'es@es.example', '', '', 's', 'b', '', '', '', '', ''],
    ]);

    const env = loadSandbox({
      sheets: {
        'Outreach - Portuguese': ptSheet,
        'Outreach - Spanish': esSheet,
      },
      activeSheetName: 'Outreach - Portuguese',
    });

    const res = env.sandbox.resetErrorsToReady();
    assert.strictEqual(res.cancelled, false);
    assert.strictEqual(res.reset, 2);
    assert.strictEqual(ptSheet._rows[1][0], 'READY');
    assert.strictEqual(ptSheet._rows[2][0], 'SENT');
    assert.strictEqual(ptSheet._rows[3][0], 'READY');
    assert.strictEqual(ptSheet._rows[4][0], 'UNSUBSCRIBED');
    // Spanish tab ERROR row must remain untouched
    assert.strictEqual(esSheet._rows[1][0], 'ERROR');

    console.log(
      '  ✓ resetErrorsToReady resets ERROR rows only on active Outreach - Portuguese tab and preserves protected rows & Spanish tab'
    );
  }

  // 5. cleanupDirtyProspectRows scans Outreach - Portuguese by default and regenerates Portuguese copy & categories
  {
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      [
        'SENT',
        'Enviado — Manter',
        'Mídia Esportiva / Web',
        'sent@mantido.com.br',
        'Web Contato',
        'https://mantido.com.br/contato',
        'Assunto original',
        'Corpo original',
        '2026-10-01',
        '',
      ],
      [
        'READY',
        'Placar Live Scores — Melhor Portal de Futebol do Brasil',
        'Sports Media / Web',
        'contato@placarscores.com.br',
        'Web Contato',
        'https://placarscores.com.br/contato',
        'Dirty\nSubject',
        'Old English body',
        '',
        '',
      ],
      [
        'NEEDS_FALLBACK',
        'Podcast Bola BR',
        'Creator / Podcast / Newsletter',
        '',
        'Twitter DM',
        'https://podcastbola.com.br/contato (Twitter: @podcastbolabr)',
        'Old English subject',
        'Old English body',
        '',
        '',
      ],
    ]);

    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': ptSheet,
      },
    });

    const report = env.sandbox.cleanupDirtyProspectRows({ dryRun: false });
    assert.strictEqual(report.tabs['Outreach - Portuguese'].exists, true);
    assert.strictEqual(report.tabs['Outreach - Portuguese'].scanned, 3);
    assert.strictEqual(report.protectedSkipped, 1);
    assert.strictEqual(report.repaired.length, 1);
    assert.strictEqual(report.reclassified.length, 1);

    // Protected SENT row untouched
    assert.strictEqual(ptSheet._rows[1][0], 'SENT');
    assert.strictEqual(ptSheet._rows[1][1], 'Enviado — Manter');

    // Repaired READY row gets Portuguese category, subject, and body
    const repaired = ptSheet._rows[2];
    assert.strictEqual(repaired[1], 'Placar Live Scores');
    assert.strictEqual(repaired[2], 'Placares & Estatísticas');
    assert.ok(repaired[7].includes('playmaker.best/pt/'), 'Repaired PT body must use /pt/ URL');
    assert.ok(
      repaired[7].includes('partner_outreach_pt'),
      'Repaired PT body must use partner_outreach_pt'
    );

    // Reclassified NEEDS_FALLBACK row gets PENDING_REVIEW + Portuguese category & body
    const reclassified = ptSheet._rows[3];
    assert.strictEqual(reclassified[0], 'PENDING_REVIEW');
    assert.strictEqual(reclassified[2], 'Criador / Podcast / Newsletter');
    assert.ok(
      reclassified[7].includes('playmaker.best/pt/'),
      'Reclassified PT body must use /pt/ URL'
    );

    console.log(
      '  ✓ cleanupDirtyProspectRows scans Outreach - Portuguese by default and regenerates PT categories, subjects, and bodies'
    );
  }

  // 6. sendDueFollowUps increments sentPt, leaves sentEn/sentEs unchanged, and includes sentPt in alertBody & early return
  {
    const todayIso = new Date().toISOString().slice(0, 10);
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      [
        'SENT',
        'Trivela Brasil',
        'Mídia Esportiva / Web',
        'contato@trivela-test.com.br',
        'Web Contato',
        'https://trivela-test.com.br/contato',
        'Desafio diário para o Trivela',
        'Corpo inicial',
        '2026-10-01T10:00:00Z',
        '',
        'thread-pt-1',
        1,
        todayIso,
      ],
    ]);

    const threadsById = {
      'thread-pt-1': {
        getId: () => 'thread-pt-1',
        getFirstMessageSubject: () => 'Desafio diário para o Trivela',
        getMessages: () => [
          {
            getFrom: () => 'ops@playmaker.best',
            getSubject: () => 'Desafio diário para o Trivela',
            getPlainBody: () => 'Corpo inicial',
          },
        ],
      },
    };

    const disabledEnv = loadSandbox({
      sheets: { 'Outreach - Portuguese': ptSheet },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'false' },
    });
    const disabledRes = disabledEnv.sandbox.sendDueFollowUps();
    assert.strictEqual(disabledRes.stoppedReason, 'followup_disabled');
    assert.strictEqual(disabledRes.sentPt, 0);
    assert.strictEqual(
      disabledRes.sent,
      disabledRes.sentEn + disabledRes.sentEs + disabledRes.sentPt
    );

    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': ptSheet,
      },
      scriptProperties: { OUTREACH_FOLLOWUP_ENABLED: 'true' },
      threadsById,
    });

    const fuRes = env.sandbox.sendDueFollowUps({ showAlert: true });
    assert.strictEqual(fuRes.sent, 1);
    assert.strictEqual(fuRes.sentEn, 0);
    assert.strictEqual(fuRes.sentEs, 0);
    assert.strictEqual(fuRes.sentPt, 1);
    assert.strictEqual(fuRes.sent, fuRes.sentEn + fuRes.sentEs + fuRes.sentPt);
    assert.ok(
      env.uiAlerts[0].message.includes('EN: 0, ES: 0, PT: 1'),
      'Follow-up alert must report PT count'
    );

    console.log(
      '  ✓ sendDueFollowUps increments sentPt, preserves sentEn/sentEs, and reports sentPt in result and alertBody'
    );
  }

  // 7. sendDailyBilingualBatch & runDailyOutreachPipeline tri-locale quota, spillover, telemetry, and EN/ES backward compat
  {
    // 7a: Tri-locale allocation + spillover when PT empties early
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      makeReadyRow('en', 1),
      makeReadyRow('en', 2),
      makeReadyRow('en', 3),
      makeReadyRow('en', 4),
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      makeReadyRow('es', 1),
      makeReadyRow('es', 2),
      makeReadyRow('es', 3),
      makeReadyRow('es', 4),
    ]);
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      makeReadyRow('pt', 1),
      // Only 1 PT lead so spillover fills remaining cap across EN/ES
    ]);

    const env = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
      },
      scriptProperties: {
        OUTREACH_AUTO_SEND_ENABLED: 'true',
        OUTREACH_DAILY_SEND_CAP: '6',
        OUTREACH_PER_TAB_SHARE: '50',
      },
    });

    const pipeRes = env.sandbox.runDailyOutreachPipeline();
    assert.strictEqual(pipeRes.sent, 6);
    assert.strictEqual(pipeRes.sentPt, 1);
    assert.strictEqual(pipeRes.sent, pipeRes.sentEn + pipeRes.sentEs + pipeRes.sentPt);
    assert.ok(pipeRes.sentEn >= 2 && pipeRes.sentEs >= 2, 'Spillover must fill cap across EN/ES');
    assert.ok(
      env.logMessages.some(
        (m) => m.includes('PT: 1') && m.includes('FollowUps: 0 (EN: 0, ES: 0, PT: 0)')
      ),
      'Pipeline summary Logger.log must include PT counts for both batch and followups'
    );

    // 7b: Balanced 3-locale cap (dailyCap=6, >=2 leads each -> 2 EN, 2 ES, 2 PT)
    const balEnv = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [
          HEADERS,
          makeReadyRow('en', 1),
          makeReadyRow('en', 2),
          makeReadyRow('en', 3),
        ]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
          HEADERS,
          makeReadyRow('es', 1),
          makeReadyRow('es', 2),
          makeReadyRow('es', 3),
        ]),
        'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [
          HEADERS,
          makeReadyRow('pt', 1),
          makeReadyRow('pt', 2),
          makeReadyRow('pt', 3),
        ]),
      },
      scriptProperties: {
        OUTREACH_DAILY_SEND_CAP: '6',
        OUTREACH_PER_TAB_SHARE: '50',
      },
    });
    const balRes = balEnv.sandbox.sendDailyBilingualBatch();
    assert.strictEqual(balRes.sent, 6);
    assert.strictEqual(balRes.sentEn, 2);
    assert.strictEqual(balRes.sentEs, 2);
    assert.strictEqual(balRes.sentPt, 2);
    assert.strictEqual(balRes.stoppedReason, 'daily_cap');

    // 7c: Two-tab EN/ES backward compatibility when ptQueue is empty (OUTREACH_PER_TAB_SHARE=70)
    const twoTabEnv = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [
          HEADERS,
          ...Array.from({ length: 10 }, (_, i) => makeReadyRow('en', i + 1)),
        ]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
          HEADERS,
          ...Array.from({ length: 10 }, (_, i) => makeReadyRow('es', i + 1)),
        ]),
        'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
      },
      scriptProperties: {
        OUTREACH_DAILY_SEND_CAP: '10',
        OUTREACH_PER_TAB_SHARE: '70',
      },
    });
    const twoTabRes = twoTabEnv.sandbox.sendDailyBilingualBatch();
    assert.strictEqual(twoTabRes.sent, 10);
    assert.strictEqual(twoTabRes.sentEn, 7);
    assert.strictEqual(twoTabRes.sentEs, 3);
    assert.strictEqual(twoTabRes.sentPt, 0);

    // 7d: runDailyOutreachPipeline early return (auto_send_disabled) includes sentPt: 0
    const disabledPipeEnv = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': createMockSheet('Outreach - Portuguese', [HEADERS]),
      },
      scriptProperties: { OUTREACH_AUTO_SEND_ENABLED: 'false' },
    });
    const disabledPipeRes = disabledPipeEnv.sandbox.runDailyOutreachPipeline();
    assert.strictEqual(disabledPipeRes.stoppedReason, 'auto_send_disabled');
    assert.strictEqual(disabledPipeRes.sentPt, 0);

    console.log(
      '  ✓ sendDailyBilingualBatch & runDailyOutreachPipeline enforce tri-locale quota, spillover, sentPt telemetry, and EN/ES share compatibility'
    );
  }

  // 8. onOpen menu item 9 and gas_outreach/README.md document tri-locale EN/ES/PT
  {
    const env = loadSandbox();
    env.sandbox.onOpen();
    const item9 = env.menuItems.find((m) => m.fn === 'installDailyOutreachPipelineTrigger');
    assert.ok(item9, 'Menu item 9 must exist');
    assert.ok(
      item9.label.includes('Auto-Envío EN/ES/PT'),
      `Menu item 9 label must include Auto-Envío EN/ES/PT, got: ${item9.label}`
    );

    const readme = fs.readFileSync(README_PATH, 'utf8');
    assert.ok(
      readme.includes('Outreach - Portuguese'),
      'README must document Outreach - Portuguese'
    );
    assert.ok(
      readme.includes("2b. Inicializar pestaña 'Outreach - Portuguese'"),
      'README must document menu item 2b'
    );

    console.log('  ✓ onOpen menu item 9 and gas_outreach/README.md reflect tri-locale EN/ES/PT');
  }

  // 9. Portuguese opt-out detection (accented & plain) + positive reply quote-stripping
  {
    const env = loadSandbox();
    const { isOptOutReply, stripQuotedReplyLines } = env.sandbox;

    const ptOptOutReplies = [
      'cancelar',
      'CANCELAR!',
      'descadastrar',
      'descadastre',
      'remover',
      'parar',
      'Por favor, quero me descadastrar.',
      'Solicito descadastro imediato.',
      'Quero cancelar inscrição.',
      'Quero cancelar inscricao.',
      'Favor cancelar o recebimento.',
      'Cancelar recebimento destes e-mails.',
      'Quero sair da lista.',
      'Remover da lista, por favor.',
      'Favor retirar da lista imediatamente.',
      'Não tenho interesse, obrigado.',
      'Nao tenho interesse.',
      'Não quero receber mais e-mails.',
      'Nao quero mais receber mensagens.',
      'Por favor, não enviar mais e-mails.',
      'Nao enviar mensagens para este endereço.',
      'Por favor, não entre em contato novamente.',
      'Nao entre em contato.',
      'Não, obrigado.',
      'Nao obrigado',
      'Favor remover meu e-mail da lista.',
      'Remover este endereco da sua lista.',
      'Remova nosso email, por favor.',
    ];
    for (const reply of ptOptOutReplies) {
      assert.strictEqual(
        isOptOutReply(reply),
        true,
        `Expected Portuguese opt-out reply to match: ${JSON.stringify(reply)}`
      );
    }

    // Ambiguous "cancelar" inside longer non-opt-out sentences must NOT trigger opt-out
    const nonOptOutPtReplies = [
      'Vamos cancelar a reunião de sexta e remarcar para segunda.',
      'Precisamos cancelar o evento de amanhã, mas adoramos o Playmaker!',
    ];
    for (const reply of nonOptOutPtReplies) {
      assert.strictEqual(
        isOptOutReply(reply),
        false,
        `Ambiguous non-opt-out PT sentence must NOT match: ${JSON.stringify(reply)}`
      );
    }

    // Positive Portuguese reply quoting OUTREACH_OPTOUT_PT, OUTREACH_PRIVACY_PT, postal address, and PT headers
    const positiveWithUnquotedFooters = [
      'Olá! Adoramos a proposta do Playmaker e vamos divulgar na nossa newsletter.',
      '',
      'Se preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.',
      'Você está recebendo este contato B2B em um endereço editorial/comercial público com base em legítimo interesse (LGPD art. 7º, IX / GDPR Art. 6(1)(f)); mantemos apenas seus dados comerciais para parcerias editoriais e atendemos imediatamente qualquer pedido de descadastramento ou exclusão.',
      'Endereço postal: 123 Football Way, London',
    ].join('\n');
    const strippedUnquoted = stripQuotedReplyLines(positiveWithUnquotedFooters);
    assert.ok(
      strippedUnquoted.includes('Adoramos a proposta do Playmaker'),
      'Positive reply text must be preserved after stripping PT compliance footers'
    );
    assert.ok(
      !strippedUnquoted.includes('cancelar') && !strippedUnquoted.includes('descadastrar'),
      'Unquoted OUTREACH_OPTOUT_PT must be stripped'
    );
    assert.ok(
      !strippedUnquoted.includes('Endereço postal:'),
      'Portuguese postal address line must be stripped'
    );
    assert.strictEqual(
      isOptOutReply(strippedUnquoted),
      false,
      'Positive Portuguese reply quoting OUTREACH_OPTOUT_PT must NOT be classified as opt-out'
    );

    // Positive reply followed by Portuguese reply attribution headers
    const ptHeaderCases = [
      [
        'Perfeito, vamos publicar amanhã!',
        'Em seg., 28 de dez. de 2026 às 10:00, Alex Rivera <alex@playmaker.best> escreveu:',
        'Se preferir não receber mais e-mails nossos, basta responder com "cancelar" ou "descadastrar".',
      ].join('\n'),
      [
        'Excelente ideia!',
        'Em seg., 28 de dez. de 2026 às 10:00, Alex Rivera',
        '<alex@playmaker.best> escreveu:',
        'basta responder com "cancelar"',
      ].join('\n'),
      [
        'Podemos conversar na terça?',
        '--- Mensagem original ---',
        'responder com "descadastrar"',
      ].join('\n'),
      [
        'Encaminhando para o editor.',
        '--- Mensagem encaminhada ---',
        'responder com "cancelar"',
      ].join('\n'),
      [
        'Obrigado pelo envio!',
        'De: Alex Rivera <alex@playmaker.best>',
        'Enviada em: segunda-feira, 28 de dezembro de 2026 10:00',
        'Para: Redação <redacao@trivela.example>',
        'Assunto: Desafio diário de futebol',
        'responder com "descadastrar"',
      ].join('\n'),
      [
        'Vamos publicar no portal!',
        'De: Alex Rivera <alex@playmaker.best>',
        'Enviado em: 28 de dez. de 2026 10:00',
        'responder com "cancelar"',
      ].join('\n'),
      [
        'Ótima iniciativa!',
        'De: Alex Rivera <alex@playmaker.best>',
        'Data: 28/12/2026 10:00',
        'responder com "descadastrar"',
      ].join('\n'),
      [
        'Obrigado pelo envio!',
        'De: Alex Rivera <alex@playmaker.best>',
        'Assunto: Desafio diário de futebol',
        'responder com "descadastrar"',
      ].join('\n'),
    ];
    for (const raw of ptHeaderCases) {
      const cleaned = stripQuotedReplyLines(raw);
      assert.strictEqual(
        isOptOutReply(cleaned),
        false,
        `Portuguese reply header should strip quoted opt-out text: ${JSON.stringify(cleaned)}`
      );
    }

    console.log(
      '  ✓ Portuguese opt-out replies (accented & plain) match UNSUBSCRIBED and quoted PT footers/headers do not false-positive'
    );
  }

  // 10. Portuguese out-of-office auto-responder detection
  {
    const env = loadSandbox();
    const { isAutoResponderMessage } = env.sandbox;

    const ptOooSubjects = [
      'Fora do escritório: Desafio diário',
      'Fora do escritorio até segunda',
      'Resposta automática: Contato Playmaker',
      'Resposta automatica',
      'Ausência temporária - Redação',
      'Ausencia temporaria',
      'Ausente do escritório',
      'Ausente do escritorio',
      'Mensagem automática: Férias',
      'Mensagem automatica',
      'Aviso de férias - Redação',
      'Aviso de ferias',
      'Em férias até segunda-feira',
      'Em ferias',
    ];
    for (const subject of ptOooSubjects) {
      const msg = {
        getSubject: () => subject,
        getHeader: () => '',
      };
      assert.strictEqual(
        isAutoResponderMessage(msg),
        true,
        `Expected Portuguese OOO subject to be detected as auto-responder: ${subject}`
      );
    }

    const normalPtMsg = {
      getSubject: () => 'Re: Desafio diário de futebol para o Trivela',
      getHeader: () => '',
    };
    assert.strictEqual(
      isAutoResponderMessage(normalPtMsg),
      false,
      'Normal Portuguese reply subject must not be treated as auto-responder'
    );

    console.log('  ✓ Portuguese out-of-office subjects are detected by isAutoResponderMessage');
  }

  // 11. Portuguese bounce search query & bounce detection
  {
    const capturedQueries = [];
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      [
        'SENT',
        'Trivela',
        'Sports Media / Web',
        'bounce-pt@trivela.example',
        'Web Form',
        'https://trivela.example/contato',
        'Desafio diário',
        'Corpo',
        '2026-12-27T10:00:00.000Z',
        '',
        'thread-pt-bounce',
        '',
        '',
      ],
    ]);

    const mockBounceThread = {
      getMessages: () => [
        {
          isDraft: () => false,
          getFrom: () => 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
          getSubject: () => 'Falha na entrega',
          getPlainBody: () =>
            'Não foi possível entregar sua mensagem para bounce-pt@trivela.example.\n' +
            'A resposta do servidor remoto foi:\n' +
            '550 5.1.1 The email account that you tried to reach does not exist.',
          getHeader: (name) =>
            name === 'Final-Recipient'
              ? 'rfc822; bounce-pt@trivela.example'
              : name === 'Status'
                ? '5.1.1'
                : '',
          getRawContent: () =>
            'Final-Recipient: rfc822; bounce-pt@trivela.example\r\nStatus: 5.1.1\r\n',
        },
        // Non-failure DMARC report from postmaster must be ignored
        {
          isDraft: () => false,
          getFrom: () => 'postmaster@provedor.com.br',
          getSubject: () => 'Report Domain: playmaker.best Submitter: provedor.com.br',
          getPlainBody: () => 'DMARC aggregate report for bounce-pt@trivela.example.',
          getHeader: () => '',
        },
      ],
    };

    const env = loadSandbox({
      sheets: {
        'Outreach - English': createMockSheet('Outreach - English', [HEADERS]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [HEADERS]),
        'Outreach - Portuguese': ptSheet,
      },
      gmailSearchHandler: (query) => {
        capturedQueries.push(query);
        return [mockBounceThread];
      },
    });

    const bounceRes = env.sandbox.detectAndMarkBounces();
    assert.strictEqual(capturedQueries.length, 1, 'Expected one bounce search query');
    const q = capturedQueries[0];
    assert.strictEqual(
      q,
      '(from:mailer-daemon OR from:postmaster) newer_than:14d',
      `Bounce Gmail query must be protocol-first without localized subject allowlist, got: ${q}`
    );
    assert.strictEqual(bounceRes.bounced, 1);
    assert.strictEqual(ptSheet._rows[1][0], 'BOUNCED');
    assert.ok(
      ptSheet._rows[1][9].includes(
        '550 5.1.1 The email account that you tried to reach does not exist.'
      ),
      `Expected PT remote server bounce reason to be extracted, got: ${ptSheet._rows[1][9]}`
    );

    // Also verify short PT bounce reason prefix ("A resposta foi:")
    const shortPtReason = env.sandbox.extractBounceFailureReason(
      { getHeader: () => '' },
      'Mensagem não entregue.\nA resposta foi: 550 5.1.1 Caixa postal inexistente',
      'hard'
    );
    assert.strictEqual(shortPtReason, '550 5.1.1 Caixa postal inexistente');

    console.log(
      '  ✓ detectAndMarkBounces uses protocol-first query, extracts PT failure reasons, and marks PT leads BOUNCED'
    );
  }

  // 11b. Registry parity: every tab in ALL_OUTREACH_TABS has complete inbound monitoring rules
  // and stripping its own compliance footer never triggers isOptOutReply
  {
    const env = loadSandbox();
    const {
      getOutreachLanguageForTab_,
      buildOutreachComplianceFooter,
      stripQuotedReplyLines,
      isOptOutReply,
    } = env.sandbox;
    const ALL_OUTREACH_TABS = vm.runInContext('ALL_OUTREACH_TABS', env.sandbox);
    const OUTREACH_LOCALE_MONITORING_REGISTRY = vm.runInContext(
      'OUTREACH_LOCALE_MONITORING_REGISTRY',
      env.sandbox
    );

    assert.ok(
      OUTREACH_LOCALE_MONITORING_REGISTRY &&
        typeof OUTREACH_LOCALE_MONITORING_REGISTRY === 'object',
      'OUTREACH_LOCALE_MONITORING_REGISTRY must be defined'
    );
    for (const tabName of ALL_OUTREACH_TABS) {
      const lang = getOutreachLanguageForTab_(tabName);
      const entry = OUTREACH_LOCALE_MONITORING_REGISTRY[lang];
      assert.ok(entry, `Missing monitoring registry entry for tab ${tabName} (lang=${lang})`);
      assert.strictEqual(entry.tabName, tabName);
      assert.ok(entry.optOutPhrases.length > 0, `${lang} must define optOutPhrases`);
      assert.ok(
        entry.optOutStandaloneWords.length > 0,
        `${lang} must define optOutStandaloneWords`
      );
      assert.ok(
        entry.autoResponderSubjects.length > 0,
        `${lang} must define autoResponderSubjects`
      );
      assert.ok(
        entry.replyAttribution && entry.replyAttribution.lead && entry.replyAttribution.verb,
        `${lang} must define replyAttribution`
      );
      assert.ok(entry.forwardedSeparators.length > 0, `${lang} must define forwardedSeparators`);
      assert.ok(
        entry.inlineHeaderFromLabels.length > 0,
        `${lang} must define inlineHeaderFromLabels`
      );
      assert.ok(
        entry.inlineHeaderFieldLabels.length > 0,
        `${lang} must define inlineHeaderFieldLabels`
      );
      assert.ok(
        entry.complianceFooters.length >= 2,
        `${lang} must define opt-out & privacy footers`
      );
      assert.ok(entry.postalAddressPrefix, `${lang} must define postalAddressPrefix`);
      assert.ok(entry.bounceReasonPrefixes.length > 0, `${lang} must define bounceReasonPrefixes`);
      assert.ok(
        entry.bounceFailureSubjectMarkers.length > 0,
        `${lang} must define bounceFailureSubjectMarkers`
      );
      assert.ok(
        entry.bounceFailureBodyMarkers.length > 0,
        `${lang} must define bounceFailureBodyMarkers`
      );

      // Stripping each tab's own unquoted compliance footer must never trigger isOptOutReply
      const footer = buildOutreachComplianceFooter(lang, '123 Football Way, London');
      const replyWithFooter = 'Sounds great, let us collaborate this week!\n\n' + footer;
      const stripped = stripQuotedReplyLines(replyWithFooter);
      assert.strictEqual(
        isOptOutReply(stripped),
        false,
        `Stripping ${tabName} (${lang}) compliance footer must never trigger isOptOutReply; stripped=${JSON.stringify(stripped)}`
      );
    }

    console.log(
      '  ✓ Every tab in ALL_OUTREACH_TABS has complete monitoring registry parity and footer self-stripping safety'
    );
  }

  // 12. collectFallbackLeads labels PT leads as 'PT' and formatWeeklyFallbackDigestBody prints Copy (PT ...)
  {
    const enSheet = createMockSheet('Outreach - English', [
      HEADERS,
      [
        'BOUNCED',
        'Footy Blog EN',
        'Sports Media / Web',
        'en@example.com',
        'Web Form',
        'https://footyblog.example/contact',
        'Subject EN',
        'Body EN',
        '2026-12-27T10:00:00.000Z',
        '',
        '',
        '',
        '',
      ],
    ]);
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      [
        'NEEDS_FALLBACK',
        'Futbol Diario ES',
        'Sports Media / Web',
        'es@example.com',
        'Instagram',
        '@futboldiarioes',
        'Asunto ES',
        'Cuerpo ES',
        '',
        '',
        '',
        '',
        '',
      ],
    ]);
    const ptSheet = createMockSheet('Outreach - Portuguese', [
      HEADERS,
      [
        'BOUNCED',
        'Trivela Brasil',
        'Sports Media / Web',
        'contato@trivela.example',
        'Web Form',
        'https://trivela.example/contato',
        'Desafio diário',
        'Corpo PT',
        '2026-12-27T10:00:00.000Z',
        '',
        '',
        '',
        '',
      ],
    ]);

    const env = loadSandbox({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
        'Outreach - Portuguese': ptSheet,
      },
    });

    const collected = env.sandbox.collectFallbackLeads();
    assert.strictEqual(collected.total, 3);
    const enEntry = collected.items.find((i) => i.company === 'Footy Blog EN');
    const esEntry = collected.items.find((i) => i.company === 'Futbol Diario ES');
    const ptEntry = collected.items.find((i) => i.company === 'Trivela Brasil');
    assert.strictEqual(enEntry.language, 'EN');
    assert.strictEqual(esEntry.language, 'ES');
    assert.strictEqual(ptEntry.language, 'PT');

    const digestBody = env.sandbox.formatWeeklyFallbackDigestBody(collected);
    assert.ok(digestBody.includes('Copy (EN — '), 'Digest must preserve EN copy label');
    assert.ok(digestBody.includes('Copy (ES — '), 'Digest must preserve ES copy label');
    assert.ok(digestBody.includes('Copy (PT — '), 'Digest must output PT copy label');

    console.log(
      '  ✓ collectFallbackLeads returns language: PT and formatWeeklyFallbackDigestBody prints Copy (PT — ...)'
    );
  }

  console.log('\n✅ All GAS Outreach Tri-Locale Routing & Telemetry Tests passed!');
}

runTests();
