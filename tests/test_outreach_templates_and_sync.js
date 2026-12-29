'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Minimal RFC 4180 CSV parser (zero external dependencies) supporting multiline
 * quoted fields and escaped double quotes ("").
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const headers = rows[0];
  return rows.slice(1).map((cols) => {
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cols[c] !== undefined ? cols[c] : '';
    }
    return obj;
  });
}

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
      setValues(matrix) {
        for (let r = 0; r < matrix.length; r++) {
          const targetRow = startRow - 1 + r;
          while (rows.length <= targetRow) rows.push([]);
          for (let c = 0; c < matrix[r].length; c++) {
            const targetCol = startCol - 1 + c;
            while (rows[targetRow].length <= targetCol) rows[targetRow].push('');
            rows[targetRow][targetCol] = matrix[r][c];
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
    getName: () => name,
    clear: () => {
      rows.length = 0;
    },
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      rows.push([...row]);
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
    setColumnWidth: () => {},
  };
}

function loadGasOutreach({ urlFetchHandler = null, sheets = {} } = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const appendedRows = [];

  function wrapSheet(sheet) {
    if (sheet._wrapped) return sheet;
    const origAppend = sheet.appendRow;
    sheet.appendRow = (row) => {
      appendedRows.push({ sheet: sheet.getName(), row: [...row] });
      return origAppend(row);
    };
    sheet._wrapped = true;
    return sheet;
  }

  Object.keys(sheets).forEach((k) => wrapSheet(sheets[k]));

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    getActiveSheet: () => {
      const first = Object.keys(sheets)[0];
      return first ? sheets[first] : null;
    },
    insertSheet: (name) => {
      sheets[name] = wrapSheet(createMockSheet(name, []));
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    Utilities: { sleep: () => {} },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => '' }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      flush: () => {},
      newDataValidation: () => ({
        requireValueInList() {
          return this;
        },
        build() {
          return {};
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '',
        };
      },
    },
    GmailApp: {
      search: () => [],
      sendEmail: () => {},
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        setMimeType() {
          return this;
        },
        getContent() {
          return text;
        },
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(
    code +
      '\nthis.__EXPORTS = {' +
      ' SPANISH_LEADS, ENGLISH_LEADS,' +
      ' BLOCKED_PRIMARY_EMAIL_PREFIXES, KNOWN_PARKED_DOMAINS, KNOWN_HARD_BOUNCED_EMAILS,' +
      ' OUTREACH_UTM_MEDIUM, OUTREACH_UTM_CAMPAIGN_EN, OUTREACH_UTM_CAMPAIGN_ES,' +
      ' OUTREACH_OPTOUT_EN, OUTREACH_OPTOUT_ES,' +
      ' PLAYMAKER_URL_EN, PLAYMAKER_URL_ES' +
      ' };',
    sandbox,
    { filename: 'gas_outreach/Code.js' }
  );

  return { sandbox, exports: sandbox.__EXPORTS, appendedRows };
}

const PLAYMAKER_URL_REGEX = /https?:\/\/playmaker\.best[^\s)"'<>]*/gi;
const LOWERCASE_UTM_TOKEN_REGEX = /^[a-z0-9_]+$/;
const MAX_PLAYMAKER_URLS_PER_EMAIL = 2;
const LIVE_GAMES = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'games.json'), 'utf8'));
const LIVE_GAME_IDS = new Set(LIVE_GAMES.map((g) => g.id));
const ALLOWED_UTM_CONTENT_SLOTS = new Set([
  'hero',
  'league_hub',
  'awards_hub',
  'world_cup_hub',
  'press_kit',
  'cta',
  'signature',
  ...LIVE_GAMES.map((g) => `game_${g.id}`),
]);
const EMAIL_SYNTAX_REGEX =
  /^[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const HTTP_URL_REGEX = /https?:\/\/[^\s)"'<>]+/gi;
const MIN_OUTREACH_LEADS_PER_LANG = 50;
const BLOCKED_PRIMARY_PREFIXES = new Set([
  'support',
  'soporte',
  'api',
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'abuse',
  'privacy',
  'legal',
  'billing',
  'dpo',
  'gdpr',
  'help',
  'webmaster',
  'admin',
  'careers',
]);
const KNOWN_PARKED_OR_MISMATCHED_DOMAINS = new Set([
  'mundomaldini.com',
  'rubenmartin.es',
  'marcadorint.com',
  'cartolafcdicas.com',
]);
const KNOWN_HARD_BOUNCED_EMAILS = new Set([
  'show@stak.london',
  'arseblog@arseblog.com',
  'football.weekly@theguardian.com',
  'info@meninblazers.com',
  'editorial@fourfourtwo.com',
  'playfutbol@prisa.com',
  'radioestadio@ondacero.es',
  'radiomarca@marca.com',
  'redaccion@ole.com.ar',
  'contacto@movistarplus.es',
  'contacto@ecosdelbalon.com',
  'contacto@comuniazo.com',
  'contacto@mediotiempo.com',
  'contacto@vandal.net',
  'cartas.hobbyconsolas@henneomagazines.com',
]);

function validateOfflineContactHygiene(
  csvRows,
  normalizeSlug,
  label,
  { seenEmails = new Set(), seenCompanies = new Set() } = {}
) {
  for (let i = 0; i < csvRows.length; i++) {
    const row = csvRows[i];
    const company = (row['Target Company'] || '').trim();
    const rowLabel = `${label} row ${i + 1} (${company || 'unnamed'})`;

    const status = (row['Status'] || '').trim();
    assert.ok(
      status === 'READY' || status === 'NEEDS_FALLBACK',
      `${rowLabel}: Status must be READY or NEEDS_FALLBACK, got ${JSON.stringify(status)}`
    );

    assert.ok(company.length > 0, `${rowLabel}: Target Company must not be empty`);
    const companyKey = normalizeSlug(company);
    assert.ok(!seenCompanies.has(companyKey), `${rowLabel}: duplicate Target Company "${company}"`);
    seenCompanies.add(companyKey);

    const email = (row['Recipient Email'] || '').trim();
    if (status === 'READY' || email.length > 0) {
      assert.ok(
        EMAIL_SYNTAX_REGEX.test(email),
        `${rowLabel}: invalid Recipient Email syntax ${JSON.stringify(email)}`
      );

      const emailLower = email.toLowerCase();
      assert.ok(!seenEmails.has(emailLower), `${rowLabel}: duplicate Recipient Email "${email}"`);
      seenEmails.add(emailLower);

      const atIdx = emailLower.lastIndexOf('@');
      const localPart = emailLower.slice(0, atIdx);
      const domain = emailLower.slice(atIdx + 1);
      assert.ok(
        !BLOCKED_PRIMARY_PREFIXES.has(localPart),
        `${rowLabel}: blocked primary inbox prefix "${localPart}@" (${email})`
      );
      assert.ok(
        !KNOWN_PARKED_OR_MISMATCHED_DOMAINS.has(domain),
        `${rowLabel}: known parked or mismatched domain "${domain}" (${email})`
      );
      if (status === 'READY') {
        assert.ok(
          !KNOWN_HARD_BOUNCED_EMAILS.has(emailLower),
          `${rowLabel}: known hard-bounced email "${email}" cannot be READY`
        );
      }
    }

    const fallbackRaw = (row['Fallback URL / Handle'] || '').trim();
    const httpUrls = (fallbackRaw.match(HTTP_URL_REGEX) || []).filter((rawUrl) => {
      try {
        const parsed = new URL(rawUrl.replace(/[.,;:!?)]+$/, ''));
        return (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host)
        );
      } catch {
        return false;
      }
    });
    assert.ok(
      httpUrls.length >= 1,
      `${rowLabel}: Fallback URL / Handle must contain at least one valid http:// or https:// URL`
    );
  }
}

function validateTemplateCompliance({ body, expectedSlug, isSpanish, optOutFooter, label }) {
  const matches = body.match(PLAYMAKER_URL_REGEX) || [];
  assert.ok(
    matches.length >= 1,
    `${label}: expected at least one playmaker.best URL in email body`
  );
  assert.ok(
    matches.length <= MAX_PLAYMAKER_URLS_PER_EMAIL,
    `${label}: expected at most ${MAX_PLAYMAKER_URLS_PER_EMAIL} playmaker.best URLs in email body, found ${matches.length}`
  );

  const expectedCampaign = isSpanish ? 'partner_outreach_es' : 'partner_outreach_en';
  const seenPaths = new Set();
  const seenUtmContents = new Set();

  for (const rawUrl of matches) {
    const cleanUrl = rawUrl.replace(/[.,;:!?]+$/, '');
    const parsed = new URL(cleanUrl);
    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    const utmSource = parsed.searchParams.get('utm_source');
    const utmMedium = parsed.searchParams.get('utm_medium');
    const utmCampaign = parsed.searchParams.get('utm_campaign');
    const utmContent = parsed.searchParams.get('utm_content');

    assert.ok(
      !seenPaths.has(normalizedPath),
      `${label}: duplicate playmaker.best URL path ${JSON.stringify(normalizedPath)} in email body`
    );
    seenPaths.add(normalizedPath);

    assert.strictEqual(
      utmSource,
      expectedSlug,
      `${label}: URL ${cleanUrl} has utm_source=${JSON.stringify(utmSource)}, expected ${JSON.stringify(expectedSlug)}`
    );
    assert.strictEqual(
      utmMedium,
      'outreach_email',
      `${label}: URL ${cleanUrl} has utm_medium=${JSON.stringify(utmMedium)}, expected "outreach_email"`
    );
    assert.strictEqual(
      utmCampaign,
      expectedCampaign,
      `${label}: URL ${cleanUrl} has utm_campaign=${JSON.stringify(utmCampaign)}, expected ${JSON.stringify(expectedCampaign)}`
    );
    assert.ok(
      utmContent && ALLOWED_UTM_CONTENT_SLOTS.has(utmContent),
      `${label}: URL ${cleanUrl} has invalid utm_content=${JSON.stringify(utmContent)}, expected one of ${Array.from(ALLOWED_UTM_CONTENT_SLOTS).join(', ')}`
    );
    assert.ok(
      !seenUtmContents.has(utmContent),
      `${label}: duplicate utm_content=${JSON.stringify(utmContent)} in email body`
    );
    seenUtmContents.add(utmContent);

    if (utmContent === 'press_kit') {
      const expectedPressKitPath = isSpanish ? '/es/marketing.html' : '/marketing.html';
      assert.strictEqual(
        normalizedPath,
        expectedPressKitPath,
        `${label}: press_kit URL must resolve to ${expectedPressKitPath}, got ${normalizedPath}`
      );
    }

    if (utmContent.startsWith('game_')) {
      const gameSlug = utmContent.slice('game_'.length);
      assert.ok(
        LIVE_GAME_IDS.has(gameSlug),
        `${label}: unknown game slug ${JSON.stringify(gameSlug)} in utm_content=${JSON.stringify(utmContent)}`
      );
      const expectedGamePath = isSpanish ? `/es/games/${gameSlug}.html` : `/games/${gameSlug}.html`;
      assert.strictEqual(
        normalizedPath,
        expectedGamePath,
        `${label}: utm_content=${JSON.stringify(utmContent)} must match route ${expectedGamePath}, got ${normalizedPath}`
      );
    }

    for (const [paramName, paramVal] of [
      ['utm_source', utmSource],
      ['utm_medium', utmMedium],
      ['utm_campaign', utmCampaign],
      ['utm_content', utmContent],
    ]) {
      assert.strictEqual(
        paramVal,
        paramVal.trim().toLowerCase(),
        `${label}: ${paramName} must be lowercase to match analytics.js normalization`
      );
      assert.ok(
        LOWERCASE_UTM_TOKEN_REGEX.test(paramVal),
        `${label}: ${paramName}=${JSON.stringify(paramVal)} must match /^[a-z0-9_]+$/`
      );
    }
  }

  assert.ok(
    body.trimEnd().endsWith(optOutFooter),
    `${label}: email body must end with localized opt-out footer`
  );
}

function validateCsvAndGasParity(csvRows, gasLeads, label) {
  assert.strictEqual(
    csvRows.length,
    gasLeads.length,
    `${label}: CSV row count (${csvRows.length}) must match gas_outreach/Code.js (${gasLeads.length})`
  );

  const fieldMap = [
    ['Target Company', 'company'],
    ['Category', 'category'],
    ['Recipient Email', 'email'],
    ['Fallback Channel', 'fallbackChannel'],
    ['Fallback URL / Handle', 'fallbackUrl'],
    ['Subject', 'subject'],
    ['Email Body', 'body'],
  ];

  for (let i = 0; i < csvRows.length; i++) {
    const csvRow = csvRows[i];
    const gasLead = gasLeads[i];
    const expectedStatus = (csvRow['Status'] || 'READY').trim();
    const actualGasStatus = (gasLead.status || 'READY').trim();
    assert.strictEqual(
      actualGasStatus,
      expectedStatus,
      `${label} row ${i} (${csvRow['Target Company']}): status drift "${expectedStatus}" vs "${actualGasStatus}"`
    );
    for (const [csvKey, gasKey] of fieldMap) {
      assert.strictEqual(
        gasLead[gasKey],
        csvRow[csvKey],
        `${label} row ${i} (${csvRow['Target Company']}): field drift on "${csvKey}" vs "${gasKey}"`
      );
    }
  }
}

function runTests() {
  console.log('=== Testing Outreach UTM Builder, Opt-Out Footers & CSV/GAS Parity ===');

  const { sandbox, exports: gas } = loadGasOutreach();

  // 1. Unit tests for normalizeProspectSlug and buildPlaymakerUtmUrl (and dead helper removal)
  assert.strictEqual(
    typeof sandbox.buildOutreachUtmUrl,
    'undefined',
    'Unused buildOutreachUtmUrl helper must be removed from gas_outreach/Code.js'
  );
  assert.strictEqual(sandbox.normalizeProspectSlug('FotMob'), 'fotmob');
  assert.strictEqual(sandbox.normalizeProspectSlug('FútbolFantasy'), 'futbolfantasy');
  assert.strictEqual(sandbox.normalizeProspectSlug('Comunio España'), 'comunio_espana');
  assert.strictEqual(
    sandbox.normalizeProspectSlug('BeSoccer / Resultados de Fútbol'),
    'besoccer_resultados_de_futbol'
  );
  assert.strictEqual(
    sandbox.normalizeProspectSlug('Football365 (Planet Sport)'),
    'football365_planet_sport'
  );
  assert.strictEqual(sandbox.normalizeProspectSlug('365Scores'), '365scores');
  assert.strictEqual(sandbox.normalizeProspectSlug('!!!', 'whoareya.com'), 'whoareya_com');
  assert.strictEqual(sandbox.normalizeProspectSlug('', ''), 'partner');

  assert.strictEqual(
    sandbox.buildPlaymakerUtmUrl('/', 'FotMob', 'partner_outreach_en', 'hero'),
    'https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero'
  );
  assert.strictEqual(
    sandbox.buildPlaymakerUtmUrl('/es/', 'biwenger_diario_as', 'partner_outreach_es', 'League Hub'),
    'https://playmaker.best/es/?utm_source=biwenger_diario_as&utm_medium=outreach_email&utm_campaign=partner_outreach_es&utm_content=league_hub'
  );
  assert.strictEqual(
    sandbox.buildPlaymakerUtmUrl('/es/games/linem_up.html', 'Promiedos', 'partner_outreach_es'),
    'https://playmaker.best/es/games/linem_up.html?utm_source=promiedos&utm_medium=outreach_email&utm_campaign=partner_outreach_es'
  );
  for (const blankContent of ['', '   ', null, '!!!']) {
    const built = sandbox.buildPlaymakerUtmUrl('/', 'FotMob', 'partner_outreach_en', blankContent);
    assert.strictEqual(
      built,
      'https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en',
      `buildPlaymakerUtmUrl must omit utm_content when blank/empty (${JSON.stringify(blankContent)})`
    );
  }
  console.log(
    '  ✓ normalizeProspectSlug and buildPlaymakerUtmUrl produce deterministic lowercase UTMs with optional utm_content'
  );

  // 2. Parse both CSVs and verify exact 1:1 parity with gas_outreach/Code.js
  const enCsvRows = parseCsv(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_english_leads.csv'), 'utf8')
  );
  const esCsvRows = parseCsv(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_spanish_leads.csv'), 'utf8')
  );

  assert.ok(
    enCsvRows.length >= MIN_OUTREACH_LEADS_PER_LANG,
    `Expected at least ${MIN_OUTREACH_LEADS_PER_LANG} rows in outreach_english_leads.csv, got ${enCsvRows.length}`
  );
  assert.ok(
    esCsvRows.length >= MIN_OUTREACH_LEADS_PER_LANG,
    `Expected at least ${MIN_OUTREACH_LEADS_PER_LANG} rows in outreach_spanish_leads.csv, got ${esCsvRows.length}`
  );

  const sharedSeenEmails = new Set();
  const sharedSeenCompanies = new Set();
  validateOfflineContactHygiene(enCsvRows, sandbox.normalizeProspectSlug, 'ENGLISH_LEADS', {
    seenEmails: sharedSeenEmails,
    seenCompanies: sharedSeenCompanies,
  });
  validateOfflineContactHygiene(esCsvRows, sandbox.normalizeProspectSlug, 'SPANISH_LEADS', {
    seenEmails: sharedSeenEmails,
    seenCompanies: sharedSeenCompanies,
  });
  console.log(
    `  ✓ Offline contact hygiene passed for ${enCsvRows.length} EN + ${esCsvRows.length} ES (${enCsvRows.length + esCsvRows.length} total) leads`
  );

  validateCsvAndGasParity(enCsvRows, gas.ENGLISH_LEADS, 'ENGLISH_LEADS');
  validateCsvAndGasParity(esCsvRows, gas.SPANISH_LEADS, 'SPANISH_LEADS');
  console.log(
    `  ✓ Zero field drift between both outreach CSVs and gas_outreach/Code.js (${enCsvRows.length + esCsvRows.length}/${enCsvRows.length + esCsvRows.length} leads)`
  );

  // 3. Verify 100% UTM coverage and opt-out footers across all static templates
  for (const lead of gas.ENGLISH_LEADS) {
    validateTemplateCompliance({
      body: lead.body,
      expectedSlug: sandbox.normalizeProspectSlug(lead.company),
      isSpanish: false,
      optOutFooter: gas.OUTREACH_OPTOUT_EN,
      label: `Static EN (${lead.company})`,
    });
  }
  for (const lead of gas.SPANISH_LEADS) {
    validateTemplateCompliance({
      body: lead.body,
      expectedSlug: sandbox.normalizeProspectSlug(lead.company),
      isSpanish: true,
      optOutFooter: gas.OUTREACH_OPTOUT_ES,
      label: `Static ES (${lead.company})`,
    });
  }
  console.log(
    `  ✓ 100% of static EN (${enCsvRows.length}) and ES (${esCsvRows.length}) templates carry valid UTMs and opt-out footers`
  );

  // 4. Verify both dynamic auto-prospector templates in gas_outreach/Code.js
  {
    const headers = [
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
    ];
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox: dynSandbox, appendedRows } = loadGasOutreach({
      sheets,
      urlFetchHandler: (url) => {
        if (url === 'https://whoareya.example') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>Who Are Ya? - Football Quiz</title><body>hello@whoareya.example</body></html>',
          };
        }
        if (url === 'https://futboltotal.example') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>Fútbol Total - Noticias</title><body>contacto@futboltotal.example</body></html>',
          };
        }
        return { getResponseCode: () => 404, getHeaders: () => ({}), getContentText: () => '' };
      },
    });

    const enRes = dynSandbox.prospectAndAddDomain('whoareya.example', false);
    assert.strictEqual(enRes.success, true);
    const esRes = dynSandbox.prospectAndAddDomain('futboltotal.example', true);
    assert.strictEqual(esRes.success, true);

    assert.strictEqual(appendedRows.length, 2);
    const enBody = appendedRows[0].row[7];
    const esBody = appendedRows[1].row[7];

    validateTemplateCompliance({
      body: enBody,
      expectedSlug: dynSandbox.normalizeProspectSlug(enRes.company, 'whoareya.example'),
      isSpanish: false,
      optOutFooter: gas.OUTREACH_OPTOUT_EN,
      label: 'Dynamic EN (whoareya.example)',
    });
    validateTemplateCompliance({
      body: esBody,
      expectedSlug: dynSandbox.normalizeProspectSlug(esRes.company, 'futboltotal.example'),
      isSpanish: true,
      optOutFooter: gas.OUTREACH_OPTOUT_ES,
      label: 'Dynamic ES (futboltotal.example)',
    });
    console.log(
      '  ✓ Dynamic EN and ES auto-prospector templates emit valid UTMs and opt-out footers'
    );
  }

  // 5. Negative checks: verify validators catch drift, missing UTMs, and missing opt-out footers
  {
    const driftedGas = gas.SPANISH_LEADS.map((lead, idx) =>
      idx === 0 ? { ...lead, fallbackUrl: lead.fallbackUrl + ' (drift)' } : lead
    );
    assert.throws(
      () => validateCsvAndGasParity(esCsvRows, driftedGas, 'Drifted SPANISH_LEADS'),
      /field drift/i,
      'Parity validator must fail when any lead field drifts'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: `Visit https://playmaker.best\n\n${gas.OUTREACH_OPTOUT_EN}`,
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Missing UTM',
        }),
      /utm_source/i,
      'Compliance validator must fail when a playmaker.best link omits UTM parameters'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: `Visit https://playmaker.best?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en\n\n${gas.OUTREACH_OPTOUT_EN}`,
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Missing utm_content',
        }),
      /utm_content/i,
      'Compliance validator must fail when a playmaker.best link omits utm_content'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: 'Visit https://playmaker.best?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero',
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Missing opt-out',
        }),
      /opt-out footer/i,
      'Compliance validator must fail when a template omits the opt-out footer'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: [
            'Link 1: https://playmaker.best/games/top_scorers.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_top_scorers',
            'Link 2: https://playmaker.best/games/linem_up.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_linem_up',
            'Link 3: https://playmaker.best/marketing.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=press_kit',
            gas.OUTREACH_OPTOUT_EN,
          ].join('\n\n'),
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Too many links',
        }),
      /at most 2 playmaker\.best URLs/i,
      'Compliance validator must fail when an email contains 3 or more playmaker.best URLs'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: [
            'Link 1: https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=hero',
            'Link 2: https://playmaker.best/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=cta',
            gas.OUTREACH_OPTOUT_EN,
          ].join('\n\n'),
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Duplicate URL path',
        }),
      /duplicate playmaker\.best URL path/i,
      'Compliance validator must fail when an email repeats the same URL path'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: [
            'Link 1: https://playmaker.best/leagues/champions-league/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub',
            'Link 2: https://playmaker.best/leagues/premier-league/?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=league_hub',
            gas.OUTREACH_OPTOUT_EN,
          ].join('\n\n'),
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Duplicate utm_content',
        }),
      /duplicate utm_content/i,
      'Compliance validator must fail when an email reuses a utm_content value'
    );

    assert.throws(
      () =>
        validateTemplateCompliance({
          body: `Play: https://playmaker.best/games/top_scorers.html?utm_source=fotmob&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_link\n\n${gas.OUTREACH_OPTOUT_EN}`,
          expectedSlug: 'fotmob',
          isSpanish: false,
          optOutFooter: gas.OUTREACH_OPTOUT_EN,
          label: 'Generic game_link disallowed',
        }),
      /invalid utm_content/i,
      'Compliance validator must reject generic utm_content=game_link in favor of per-game tokens'
    );
    assert.throws(
      () =>
        validateOfflineContactHygiene(
          [
            {
              Status: 'READY',
              'Target Company': 'Bad Support Co',
              'Recipient Email': 'support@example.com',
              'Fallback URL / Handle': 'https://example.com',
            },
          ],
          sandbox.normalizeProspectSlug,
          'BlockedPrefix'
        ),
      /blocked primary inbox prefix/i,
      'Hygiene validator must reject support@ primary inboxes'
    );

    assert.throws(
      () =>
        validateOfflineContactHygiene(
          [
            {
              Status: 'READY',
              'Target Company': 'Parked Lead',
              'Recipient Email': 'contacto@mundomaldini.com',
              'Fallback URL / Handle': 'https://youtube.com/@test',
            },
          ],
          sandbox.normalizeProspectSlug,
          'ParkedDomain'
        ),
      /parked or mismatched domain/i,
      'Hygiene validator must reject known parked domains'
    );

    assert.throws(
      () =>
        validateOfflineContactHygiene(
          [
            {
              Status: 'READY',
              'Target Company': 'No Fallback URL Co',
              'Recipient Email': 'partners@example.com',
              'Fallback URL / Handle': 'sales@example.com',
            },
          ],
          sandbox.normalizeProspectSlug,
          'MissingFallbackUrl'
        ),
      /at least one valid http/i,
      'Hygiene validator must require an HTTP/HTTPS URL in Fallback URL / Handle'
    );

    // NEEDS_FALLBACK with empty email and valid fallback URL must pass hygiene
    validateOfflineContactHygiene(
      [
        {
          Status: 'NEEDS_FALLBACK',
          'Target Company': 'Fallback Only Magazine',
          'Recipient Email': '',
          'Fallback URL / Handle': 'https://fallbackonly.example/contact/',
        },
      ],
      sandbox.normalizeProspectSlug,
      'NeedsFallbackEmptyEmail'
    );

    // READY with empty email must still fail hygiene
    assert.throws(
      () =>
        validateOfflineContactHygiene(
          [
            {
              Status: 'READY',
              'Target Company': 'Ready Empty Email Co',
              'Recipient Email': '',
              'Fallback URL / Handle': 'https://readyempty.example/contact/',
            },
          ],
          sandbox.normalizeProspectSlug,
          'ReadyEmptyEmail'
        ),
      /invalid Recipient Email syntax/i,
      'Hygiene validator must reject READY rows with empty Recipient Email'
    );

    // setupSheetTab must preserve NEEDS_FALLBACK status for fallback-first catalog leads
    {
      const setupSheet = createMockSheet('Outreach - English', []);
      const { sandbox: setupSandbox } = loadGasOutreach({
        sheets: { 'Outreach - English': setupSheet },
      });
      setupSandbox.setupSheetTab('Outreach - English', [
        {
          status: 'NEEDS_FALLBACK',
          company: 'Fallback Only Magazine',
          category: 'Newsletter / Culture Creator',
          email: '',
          fallbackChannel: 'Web Contact',
          fallbackUrl: 'https://fallbackonly.example/contact/',
          subject: 'Daily Football Challenge',
          body: 'Test body',
        },
      ]);
      assert.strictEqual(
        setupSheet._rows[1][0],
        'NEEDS_FALLBACK',
        'setupSheetTab must preserve NEEDS_FALLBACK status for fallback-first leads'
      );
      assert.strictEqual(setupSheet._rows[1][3], '');
    }

    // setupSheetTab must propagate READY / PENDING_REVIEW -> NEEDS_FALLBACK while preserving terminal rows
    {
      const headers = [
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
        'Follow-up 1 Timestamp',
        'Follow-up 2 Timestamp',
        'Reply Timestamp',
      ];
      const existingSheet = createMockSheet('Outreach - English', [
        headers,
        [
          'READY',
          'The Set Pieces',
          'Newsletter / Culture Creator',
          'hello@thesetpieces.com',
          'Web Contact',
          'https://thesetpieces.com/contact-us/',
          'Subject 1',
          'Body 1',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'PENDING_REVIEW',
          'Tifo Football',
          'YouTube / Video Creator',
          'business@theathletic.com',
          'YouTube / Twitter',
          'https://www.youtube.com/@Tifo',
          'Subject 2',
          'Body 2',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'SENT',
          'Sidemen',
          'TikTok & YouTube Shorts Creator',
          'enquiries@sidemen-ent.com',
          'YouTube / TikTok',
          'https://www.youtube.com/@Sidemen',
          'Subject 3',
          'Body 3',
          '2026-12-01T00:00:00Z',
          'Sent ok',
          '',
          '',
          '',
        ],
        [
          'BOUNCED',
          'Diario Depor (Perú)',
          'Medio Deportivo Digital (Perú / LatAm)',
          'depor@depor.pe',
          'X DM',
          'https://x.com/deportuit_peru',
          'Subject 4',
          'Body 4',
          '2026-12-02T00:00:00Z',
          '550 bounce',
          '',
          '',
          '',
        ],
      ]);
      const { sandbox: downgradeSandbox } = loadGasOutreach({
        sheets: { 'Outreach - English': existingSheet },
      });
      const catalog = [
        {
          status: 'NEEDS_FALLBACK',
          company: 'The Set Pieces',
          category: 'Newsletter / Culture Creator',
          email: 'hello@thesetpieces.com',
          fallbackChannel: 'Web Contact',
          fallbackUrl: 'https://thesetpieces.com/contact-us/',
          subject: 'Subject 1',
          body: 'Body 1',
        },
        {
          status: 'NEEDS_FALLBACK',
          company: 'Tifo Football',
          category: 'YouTube / Video Creator',
          email: 'business@theathletic.com',
          fallbackChannel: 'YouTube / Twitter',
          fallbackUrl: 'https://www.youtube.com/@Tifo',
          subject: 'Subject 2',
          body: 'Body 2',
        },
        {
          status: 'NEEDS_FALLBACK',
          company: 'Sidemen',
          category: 'TikTok & YouTube Shorts Creator',
          email: 'enquiries@sidemen-ent.com',
          fallbackChannel: 'YouTube / TikTok',
          fallbackUrl: 'https://www.youtube.com/@Sidemen',
          subject: 'Updated Subject 3',
          body: 'Updated Body 3',
        },
        {
          status: 'NEEDS_FALLBACK',
          company: 'Diario Depor (Perú)',
          category: 'Medio Deportivo Digital (Perú / LatAm)',
          email: 'depor@depor.pe',
          fallbackChannel: 'X DM',
          fallbackUrl: 'https://x.com/deportuit_peru',
          subject: 'Updated Subject 4',
          body: 'Updated Body 4',
        },
      ];
      const firstRun = downgradeSandbox.setupSheetTab('Outreach - English', catalog);
      assert.strictEqual(firstRun.added, 0);
      assert.strictEqual(firstRun.updated, 2);
      assert.strictEqual(firstRun.preserved, 2);
      assert.strictEqual(existingSheet._rows[1][0], 'NEEDS_FALLBACK');
      assert.strictEqual(existingSheet._rows[2][0], 'NEEDS_FALLBACK');
      assert.strictEqual(existingSheet._rows[3][0], 'SENT');
      assert.strictEqual(existingSheet._rows[3][6], 'Subject 3');
      assert.strictEqual(existingSheet._rows[4][0], 'BOUNCED');
      assert.strictEqual(existingSheet._rows[4][6], 'Subject 4');

      const secondRun = downgradeSandbox.setupSheetTab('Outreach - English', catalog);
      assert.strictEqual(secondRun.added, 0);
      assert.strictEqual(secondRun.updated, 0);
      assert.strictEqual(secondRun.preserved, 4);
    }

    console.log(
      '  ✓ Validators fail fast on field drift, missing UTMs, missing opt-out footers, or contact-hygiene regressions'
    );
  }

  // 7. Verified prospect ingestion generates UTM-compliant EN and ES pitches with localized opt-out footers
  {
    const headers = [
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
    ];
    const enSheet = createMockSheet('Outreach - English', [headers]);
    const esSheet = createMockSheet('Outreach - Spanish', [headers]);
    const { sandbox: ingestSandbox, exports: ingestGas } = loadGasOutreach({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
    });

    const ingestResult = ingestSandbox.ingestVerifiedProspects([
      {
        domain: 'premierquiz.co.uk',
        company: 'Premier Quiz',
        email: 'editorial@premierquiz.co.uk',
        mxVerified: true,
        relevanceScore: 5,
        isSpanish: false,
        contactForm: 'https://premierquiz.co.uk/contact',
        source: 'curated_directory',
      },
      {
        domain: 'futbolpodcast.es',
        company: 'Fútbol Podcast',
        email: 'redaccion@futbolpodcast.es',
        mxVerified: true,
        relevanceScore: 6,
        isSpanish: true,
        contactForm: 'https://futbolpodcast.es/contacto',
        source: 'itunes_podcasts',
      },
    ]);

    assert.strictEqual(ingestResult.insertedReady, 2);
    assert.strictEqual(enSheet._rows.length, 2);
    assert.strictEqual(esSheet._rows.length, 2);

    const enRow = enSheet._rows[1];
    validateTemplateCompliance({
      body: enRow[7],
      expectedSlug: ingestSandbox.normalizeProspectSlug('Premier Quiz', 'premierquiz.co.uk'),
      isSpanish: false,
      optOutFooter: ingestGas.OUTREACH_OPTOUT_EN,
      label: 'Ingested EN prospect (Premier Quiz)',
    });

    const esRow = esSheet._rows[1];
    validateTemplateCompliance({
      body: esRow[7],
      expectedSlug: ingestSandbox.normalizeProspectSlug('Fútbol Podcast', 'futbolpodcast.es'),
      isSpanish: true,
      optOutFooter: ingestGas.OUTREACH_OPTOUT_ES,
      label: 'Ingested ES prospect (Fútbol Podcast)',
    });

    validateOfflineContactHygiene(
      [
        {
          Status: enRow[0],
          'Target Company': enRow[1],
          'Recipient Email': enRow[3],
          'Fallback URL / Handle': enRow[5],
        },
        {
          Status: esRow[0],
          'Target Company': esRow[1],
          'Recipient Email': esRow[3],
          'Fallback URL / Handle': esRow[5],
        },
      ],
      ingestSandbox.normalizeProspectSlug,
      'IngestedProspects'
    );

    console.log(
      '  ✓ ingestVerifiedProspects emits UTM-compliant bilingual pitches with opt-out footers and contact hygiene'
    );
  }

  // 7b. ingestVerifiedProspects honors explicit categoryKey and falls back to creator for itunes_podcasts
  {
    const headers = [
      'Status',
      'Target Company',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];
    const enSheet = createMockSheet('Outreach - English', [headers]);
    const esSheet = createMockSheet('Outreach - Spanish', [headers]);
    const { sandbox: catSandbox } = loadGasOutreach({
      sheets: {
        'Outreach - English': enSheet,
        'Outreach - Spanish': esSheet,
      },
    });

    const catResult = catSandbox.ingestVerifiedProspects([
      {
        domain: 'careerwego.com',
        company: 'Career We Go',
        email: 'hello@careerwego.com',
        mxVerified: true,
        relevanceScore: 6,
        isSpanish: false,
        source: 'discovery',
        categoryKey: 'creator',
      },
      {
        domain: 'careerwego-legacy.com',
        company: 'Career We Go Legacy',
        email: 'team@careerwego-legacy.com',
        mxVerified: true,
        relevanceScore: 6,
        isSpanish: false,
        source: 'itunes_podcasts',
      },
      {
        domain: 'explicit-editorial.com',
        company: 'Explicit Editorial',
        email: 'desk@explicit-editorial.com',
        mxVerified: true,
        relevanceScore: 6,
        isSpanish: false,
        source: 'itunes_podcasts',
        categoryKey: 'editorial',
      },
    ]);

    assert.strictEqual(catResult.insertedReady, 3);
    assert.strictEqual(enSheet._rows.length, 4);

    // Row 1: explicit categoryKey: 'creator'
    assert.strictEqual(enSheet._rows[1][2], 'Creator / Podcast / Newsletter');
    assert.ok(
      enSheet._rows[1][6].includes('Beat My Score'),
      'Expected creator pitch subject for explicit categoryKey=creator'
    );

    // Row 2: omitted categoryKey + source: 'itunes_podcasts' -> defensive fallback to creator
    assert.strictEqual(enSheet._rows[2][2], 'Creator / Podcast / Newsletter');
    assert.ok(
      enSheet._rows[2][6].includes('Beat My Score'),
      'Expected creator pitch subject when categoryKey is omitted and source is itunes_podcasts'
    );

    // Row 3: explicit categoryKey: 'editorial' takes precedence over source
    assert.strictEqual(enSheet._rows[3][2], 'Sports Media / Web');

    console.log(
      '  ✓ ingestVerifiedProspects honors explicit categoryKey and resolves itunes_podcasts fallback to creator'
    );
  }

  // 8. Parity check: blocked primary prefixes (17), parked domains (4), and hard-bounced emails (15) stay in lockstep across GAS, JS tests, and Python verifier
  {
    const gasPrefixes = Array.from(gas.BLOCKED_PRIMARY_EMAIL_PREFIXES).sort();
    const jsPrefixes = Array.from(BLOCKED_PRIMARY_PREFIXES).sort();
    const gasParked = Array.from(gas.KNOWN_PARKED_DOMAINS).sort();
    const jsParked = Array.from(KNOWN_PARKED_OR_MISMATCHED_DOMAINS).sort();
    const gasHardBounced = Array.from(gas.KNOWN_HARD_BOUNCED_EMAILS).sort();
    const jsHardBounced = Array.from(KNOWN_HARD_BOUNCED_EMAILS).sort();

    assert.strictEqual(gasPrefixes.length, 17, 'GAS must define all 17 blocked primary prefixes');
    assert.deepStrictEqual(
      gasPrefixes,
      jsPrefixes,
      'GAS BLOCKED_PRIMARY_EMAIL_PREFIXES must match JS test BLOCKED_PRIMARY_PREFIXES'
    );
    assert.strictEqual(gasParked.length, 4, 'GAS must define all 4 known parked domains');
    assert.deepStrictEqual(
      gasParked,
      jsParked,
      'GAS KNOWN_PARKED_DOMAINS must match JS test KNOWN_PARKED_OR_MISMATCHED_DOMAINS'
    );
    assert.strictEqual(
      gasHardBounced.length,
      15,
      'GAS must define all 15 known hard-bounced emails'
    );
    assert.deepStrictEqual(
      gasHardBounced,
      jsHardBounced,
      'GAS KNOWN_HARD_BOUNCED_EMAILS must match JS test KNOWN_HARD_BOUNCED_EMAILS'
    );

    const pySource = fs.readFileSync(
      path.join(REPO_ROOT, 'scripts', 'verify_outreach_leads.py'),
      'utf8'
    );
    const extractPySet = (constName) => {
      const match = pySource.match(
        new RegExp(`${constName}\\s*=\\s*frozenset\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`)
      );
      assert.ok(match, `Could not parse ${constName} from scripts/verify_outreach_leads.py`);
      return Array.from(match[1].matchAll(/"([^"]+)"/g), (m) => m[1]).sort();
    };
    assert.deepStrictEqual(
      gasPrefixes,
      extractPySet('BLOCKED_PRIMARY_PREFIXES'),
      'GAS BLOCKED_PRIMARY_EMAIL_PREFIXES must match scripts/verify_outreach_leads.py'
    );
    assert.deepStrictEqual(
      gasParked,
      extractPySet('KNOWN_PARKED_OR_MISMATCHED_DOMAINS'),
      'GAS KNOWN_PARKED_DOMAINS must match scripts/verify_outreach_leads.py'
    );
    assert.deepStrictEqual(
      gasHardBounced,
      extractPySet('KNOWN_HARD_BOUNCED_EMAILS'),
      'GAS KNOWN_HARD_BOUNCED_EMAILS must match scripts/verify_outreach_leads.py'
    );

    for (const prefix of gasPrefixes) {
      assert.strictEqual(
        sandbox.isBlockedPrimaryEmail(`${prefix}@example-club.com`),
        true,
        `isBlockedPrimaryEmail must reject blocked prefix "${prefix}@"`
      );
    }
    for (const parkedDomain of gasParked) {
      assert.strictEqual(
        sandbox.isBlockedPrimaryEmail(`editorial@${parkedDomain}`),
        true,
        `isBlockedPrimaryEmail must reject parked domain "${parkedDomain}"`
      );
    }
    for (const bouncedEmail of gasHardBounced) {
      assert.strictEqual(
        sandbox.isBlockedPrimaryEmail(bouncedEmail),
        true,
        `isBlockedPrimaryEmail must reject hard-bounced email "${bouncedEmail}"`
      );
    }
    assert.strictEqual(
      sandbox.isBlockedPrimaryEmail('editorial@validclub.com'),
      false,
      'isBlockedPrimaryEmail must allow clean editorial addresses'
    );

    console.log(
      '  ✓ Blocked primary prefixes (17), parked domains (4), and hard-bounced emails (15) match across GAS, JS tests, and Python verifier'
    );
  }

  // 10. Multi-key identity matching in getLeadIdentityKeys & setupSheetTab (company, non-freemail domain, freemail exclusion)
  {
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
    const esSheet = createMockSheet('Outreach - Spanish', [
      HEADERS,
      [
        'SENT',
        'FútbolFantasy',
        'Alineaciones & Fantasy',
        'admin@futbolfantasy.com',
        'X DM',
        'https://x.com/futbolfantasy',
        'Asunto original FF',
        'Hola equipo de FútbolFantasy,\n\nOriginal',
        '2025-10-12T09:00:00.000Z',
        'Successfully dispatched via Gmail',
        'thr_ff_old',
        1,
        '2025-10-19',
      ],
      [
        'SENT',
        'BeSoccer',
        'Scores & Datos',
        'info@besoccer.com',
        'X DM',
        'https://x.com/besoccer_ES',
        'Asunto original BeSoccer',
        'Hola equipo de BeSoccer,\n\nOriginal',
        '2025-10-12T09:05:00.000Z',
        'Successfully dispatched via Gmail',
        'thr_bs_old',
        1,
        '2025-10-19',
      ],
      [
        'SENT',
        'Relevo',
        'Medio Deportivo',
        'redaccion@relevo.com',
        'Web Publicidad',
        'https://www.relevo.com/publicidad/',
        'Asunto original Relevo',
        'Hola equipo de Relevo,\n\nOriginal',
        '2025-10-12T09:10:00.000Z',
        'Successfully dispatched via Gmail',
        'thr_rel_old',
        1,
        '2025-10-19',
      ],
    ]);

    const { sandbox } = loadGasOutreach({
      sheets: { 'Outreach - Spanish': esSheet },
    });

    // Verify getLeadIdentityKeys behavior
    const ffKeys = Array.from(
      sandbox.getLeadIdentityKeys(
        'futbolfantasy@gmail.com',
        'https://x.com/futbolfantasy',
        'FútbolFantasy'
      )
    );
    assert.ok(ffKeys.includes('email:futbolfantasy@gmail.com'));
    assert.ok(ffKeys.includes('company:futbolfantasy'), 'Diacritics must be stripped');
    assert.ok(
      !ffKeys.some((k) => k.startsWith('domain:gmail.com')),
      'Freemail domain gmail.com must be excluded'
    );
    assert.ok(
      !ffKeys.some((k) => k.startsWith('domain:x.com')),
      'Shared social platform x.com must be excluded'
    );

    const relevoKeys = Array.from(
      sandbox.getLeadIdentityKeys(
        'redaccion_rel@relevo.com',
        'https://www.relevo.com/publicidad/',
        'Relevo (Vocento)'
      )
    );
    assert.ok(relevoKeys.includes('email:redaccion_rel@relevo.com'));
    assert.ok(relevoKeys.includes('domain:relevo.com'));
    assert.ok(
      relevoKeys.includes('company:relevo'),
      'Parenthetical suffix (Vocento) must be stripped'
    );

    // Syncing updated emails for existing partners must preserve SENT rows and append 0 duplicates,
    // while distinct freemail leads on gmail.com / hotmail.com / outlook.com / yahoo.com / icloud.com are added cleanly.
    const syncRes = sandbox.setupSheetTab(
      'Outreach - Spanish',
      [
        {
          company: 'FútbolFantasy',
          category: 'Alineaciones & Fantasy',
          email: 'futbolfantasy@gmail.com',
          fallbackChannel: 'X DM',
          fallbackUrl: 'https://x.com/futbolfantasy',
          subject: 'Nuevo asunto FF',
          body: 'Nuevo cuerpo FF',
        },
        {
          company: 'BeSoccer / Resultados de Fútbol',
          category: 'Scores & Datos (España)',
          email: 'sponsoring@besoccer.com',
          fallbackChannel: 'X DM',
          fallbackUrl: 'https://x.com/besoccer_ES',
          subject: 'Nuevo asunto BeSoccer',
          body: 'Nuevo cuerpo BeSoccer',
        },
        {
          company: 'Relevo (Vocento)',
          category: 'Medio Deportivo (España)',
          email: 'redaccion_rel@relevo.com',
          fallbackChannel: 'Web Publicidad',
          fallbackUrl: 'https://www.relevo.com/publicidad/',
          subject: 'Nuevo asunto Relevo',
          body: 'Nuevo cuerpo Relevo',
        },
        {
          company: 'Fantasy Fútbol Cuba (FFC)',
          category: 'Podcast',
          email: 'futbolfantasycuba@gmail.com',
          fallbackChannel: 'Apple Podcasts',
          fallbackUrl: 'https://podcasts.apple.com/mx/podcast/ffc/id123',
          subject: 'Asunto FFC',
          body: 'Cuerpo FFC',
        },
        {
          company: 'Canal Gol Sur',
          category: 'Blog',
          email: 'canalgolsur@hotmail.com',
          fallbackChannel: 'X DM',
          fallbackUrl: 'https://x.com/canalgolsur',
          subject: 'Asunto Gol Sur',
          body: 'Cuerpo Gol Sur',
        },
      ],
      { suppressAlert: true }
    );

    assert.strictEqual(syncRes.preserved, 3, 'All 3 already-SENT partners must be preserved');
    assert.strictEqual(syncRes.added, 2, 'Only the 2 unrelated freemail leads should be added');
    assert.strictEqual(esSheet._rows.length, 6, 'Header + 3 existing SENT + 2 new freemail leads');

    console.log(
      '  ✓ Multi-key identity matching in getLeadIdentityKeys & setupSheetTab deduplicates by company/domain while excluding freemail providers'
    );
  }

  console.log('\n✅ All outreach template, UTM, opt-out, and CSV/GAS sync tests passed!');
}

runTests();
