'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');

const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Minimal RFC 4180 CSV parser supporting quoted multiline fields and escaped quotes ("").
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
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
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

  const headers = rows[0];
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = r[idx] || '';
    });
    return obj;
  });
}

function loadOutreachCode(scriptProperties = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const propsMap = Object.assign(
    {
      OUTREACH_SENDER_NAME: 'Alex Rivera (Playmaker)',
      OUTREACH_REPLY_TO: 'alex@playmaker.best',
      OUTREACH_POSTAL_ADDRESS: '123 Football Way, Suite 400, London EC1A 1BB, UK',
    },
    scriptProperties
  );
  const sandbox = {
    console,
    encodeURIComponent,
    decodeURIComponent,
    Logger: { log: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) =>
          Object.prototype.hasOwnProperty.call(propsMap, key) ? propsMap[key] : null,
      }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    code +
      '\nthis.__OUTREACH_EXPORTS = { SPANISH_LEADS, ENGLISH_LEADS, PORTUGUESE_LEADS, OUTREACH_PRIVACY_EN, OUTREACH_PRIVACY_ES, OUTREACH_PRIVACY_PT, OUTREACH_OPTOUT_EN, OUTREACH_OPTOUT_ES, OUTREACH_OPTOUT_PT, sanitizeUtmSlug, normalizeProspectSlug, sanitizeProspectCompanyName, buildPlaymakerUtmUrl, detectProspectCategory, buildDynamicOutreachPitch };',
    sandbox,
    { filename: 'gas_outreach/Code.js' }
  );
  return sandbox.__OUTREACH_EXPORTS;
}

const FORBIDDEN_EMBED_PATTERNS = [
  /\biframe\b/i,
  /\bwebview\b/i,
  /\bwidget\b/i,
  /\bembeddable\b/i,
  /\bembedded\b/i,
  /\bembedding\b/i,
  /\bembebible\b/i,
  /\bembebido\b/i,
  /\bembeber\b/i,
  /\bturnkey\b/i,
  /\bllave en mano\b/i,
];

const PLACEHOLDER_PATTERNS = [
  /\{\{[^}]+\}\}/,
  /\bundefined\b/,
  /\bNaN\b/,
  /\?\?/,
  /https:\/\/playmaker\.best[^\s)]*\?[^\s)]*\?/,
];

const PASS_AND_PLAY_PATTERN = /\b(?:pass\s*&\s*play|pasar\s+y\s+jugar)\b/i;

function extractPlaymakerUrls(text) {
  const matches = String(text || '').match(/https?:\/\/playmaker\.best[^\s)"'<>]*/gi) || [];
  return matches.map((u) => u.replace(/[.,;:!?]+$/, ''));
}

function resolveProductionFile(urlPathname) {
  let rel = urlPathname.replace(/^\/+/, '');
  if (!rel) return path.join(REPO_ROOT, 'index.html');
  if (rel.endsWith('/')) return path.join(REPO_ROOT, rel, 'index.html');
  return path.join(REPO_ROOT, rel);
}

function countHubDirectories(relDir) {
  const fullDir = path.join(REPO_ROOT, relDir);
  return fs
    .readdirSync(fullDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(fullDir, d.name, 'index.html')))
    .length;
}

function auditPitch(label, subject, body, langOrIsSpanish, games) {
  const lang =
    typeof langOrIsSpanish === 'string'
      ? langOrIsSpanish.toLowerCase()
      : langOrIsSpanish
        ? 'es'
        : 'en';
  const isSpanish = lang === 'es';
  const isPortuguese = lang === 'pt';
  const combined = `${subject}\n${body}`;

  // 1. Zero turnkey iframe/webview/widget promises
  for (const re of FORBIDDEN_EMBED_PATTERNS) {
    assert.strictEqual(
      re.test(combined),
      false,
      `${label}: must not match forbidden embed pattern ${re}`
    );
  }

  // 2. No unresolved placeholders or malformed URLs
  for (const re of PLACEHOLDER_PATTERNS) {
    assert.strictEqual(
      re.test(combined),
      false,
      `${label}: must not contain placeholder or malformed token ${re}`
    );
  }

  // 3. Every Playmaker URL must have valid UTMs, distinct paths/utm_content, and resolve to an existing production route
  const urls = extractPlaymakerUrls(body);
  assert.ok(
    urls.length >= 1 && urls.length <= 2,
    `${label}: expected 1 to 2 Playmaker URLs, found ${urls.length}`
  );

  const gameById = new Map(games.map((g) => [g.id, g]));
  const mentionsPassAndPlay = PASS_AND_PLAY_PATTERN.test(combined);
  const seenPaths = new Set();
  const seenUtmContents = new Set();

  for (const rawUrl of urls) {
    const parsed = new URL(rawUrl);
    assert.strictEqual(parsed.protocol, 'https:', `${label}: URL must use https (${rawUrl})`);
    assert.strictEqual(parsed.hostname, 'playmaker.best', `${label}: unexpected host (${rawUrl})`);

    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    assert.ok(
      !seenPaths.has(normalizedPath),
      `${label}: duplicate Playmaker URL path ${normalizedPath}`
    );
    seenPaths.add(normalizedPath);

    const utmSource = parsed.searchParams.get('utm_source');
    const utmMedium = parsed.searchParams.get('utm_medium');
    const utmCampaign = parsed.searchParams.get('utm_campaign');
    const utmContent = parsed.searchParams.get('utm_content');

    assert.ok(
      utmSource && /^[a-z0-9_]+$/.test(utmSource),
      `${label}: invalid utm_source in ${rawUrl}`
    );
    assert.strictEqual(utmMedium, 'email', `${label}: utm_medium must be "email" in ${rawUrl}`);
    assert.ok(
      utmCampaign && /^[a-z0-9_]+$/.test(utmCampaign),
      `${label}: invalid utm_campaign in ${rawUrl}`
    );
    assert.ok(
      utmContent && /^[a-z0-9_]+$/.test(utmContent),
      `${label}: invalid utm_content in ${rawUrl}`
    );
    assert.ok(
      !seenUtmContents.has(utmContent),
      `${label}: duplicate utm_content ${utmContent} in ${rawUrl}`
    );
    seenUtmContents.add(utmContent);

    const targetFile = resolveProductionFile(parsed.pathname);
    assert.ok(
      fs.existsSync(targetFile),
      `${label}: linked route ${parsed.pathname} does not exist at ${targetFile}`
    );

    if (isPortuguese) {
      assert.ok(
        parsed.pathname.startsWith('/pt/'),
        `${label}: Portuguese pitch should link to /pt/... route, got ${parsed.pathname}`
      );
    } else if (isSpanish) {
      assert.ok(
        parsed.pathname.startsWith('/es/'),
        `${label}: Spanish pitch should link to /es/... route, got ${parsed.pathname}`
      );
    } else {
      assert.ok(
        !parsed.pathname.startsWith('/es/') && !parsed.pathname.startsWith('/pt/'),
        `${label}: English pitch should link to EN route, got ${parsed.pathname}`
      );
    }

    const gameRouteMatch = parsed.pathname.match(/^\/(?:(?:es|pt)\/)?games\/([a-z0-9_]+)\.html$/);
    if (gameRouteMatch) {
      const mode = gameById.get(gameRouteMatch[1]);
      assert.ok(mode, `${label}: linked game route ${parsed.pathname} is not in games.json`);
      if (!isPortuguese) {
        const expectedName = isSpanish ? mode.name_es : mode.name;
        assert.ok(
          body.includes(expectedName),
          `${label}: linked game ${parsed.pathname} must reference exact mode name "${expectedName}" from games.json`
        );
      }
      if (mentionsPassAndPlay) {
        assert.strictEqual(
          mode.supportsPassAndPlay,
          true,
          `${label}: pitch mentions Pass & Play but linked game ${parsed.pathname} does not set supportsPassAndPlay: true in games.json`
        );
      }
    }
  }

  // 4. Every pitch references at least one valid localized mode name from games.json without requiring all 12 inline
  if (!isPortuguese) {
    const matchedModes = games.filter((mode) =>
      body.includes(isSpanish ? mode.name_es : mode.name)
    );
    assert.ok(
      matchedModes.length >= 1,
      `${label}: expected pitch to reference at least one live mode name from games.json`
    );
  }
}

function run() {
  console.log('▶ Running Outreach Pitches Audit & Sync Tests...');

  const games = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'games.json'), 'utf8'));
  assert.ok(
    games.length >= 11,
    `Expected at least 11 live modes in games.json, got ${games.length}`
  );

  const enLeagueHubCount = countHubDirectories('leagues');
  const esLeagueHubCount = countHubDirectories('es/ligas');
  const enAwardHubCount = countHubDirectories('awards');
  const esAwardHubCount = countHubDirectories('es/premios');
  assert.ok(enLeagueHubCount >= 10, `Expected >= 10 EN League Hubs, got ${enLeagueHubCount}`);
  assert.strictEqual(enLeagueHubCount, esLeagueHubCount, 'EN/ES League Hub count mismatch');
  assert.ok(enAwardHubCount >= 3, `Expected >= 3 EN Award Hubs, got ${enAwardHubCount}`);
  assert.strictEqual(enAwardHubCount, esAwardHubCount, 'EN/ES Award Hub count mismatch');

  const outreach = loadOutreachCode();
  const enCsvRows = parseCsv(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_english_leads.csv'), 'utf8')
  );
  const esCsvRows = parseCsv(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_spanish_leads.csv'), 'utf8')
  );
  const ptCsvRows = parseCsv(
    fs.readFileSync(path.join(REPO_ROOT, 'outreach_portuguese_leads.csv'), 'utf8')
  );

  // 1. Verify minimum lead counts & 1:1 sync between CSVs and Code.js
  assert.ok(
    enCsvRows.length >= 50,
    `Expected at least 50 English leads in CSV, got ${enCsvRows.length}`
  );
  assert.ok(
    esCsvRows.length >= 50,
    `Expected at least 50 Spanish leads in CSV, got ${esCsvRows.length}`
  );
  assert.ok(
    ptCsvRows.length >= 5,
    `Expected at least 5 Portuguese leads in CSV, got ${ptCsvRows.length}`
  );
  assert.strictEqual(
    outreach.ENGLISH_LEADS.length,
    enCsvRows.length,
    'ENGLISH_LEADS count must match outreach_english_leads.csv'
  );
  assert.strictEqual(
    outreach.SPANISH_LEADS.length,
    esCsvRows.length,
    'SPANISH_LEADS count must match outreach_spanish_leads.csv'
  );
  assert.strictEqual(
    outreach.PORTUGUESE_LEADS.length,
    ptCsvRows.length,
    'PORTUGUESE_LEADS count must match outreach_portuguese_leads.csv'
  );

  for (let i = 0; i < enCsvRows.length; i++) {
    const csv = enCsvRows[i];
    const js = outreach.ENGLISH_LEADS[i];
    assert.strictEqual(csv['Target Company'], js.company, `EN row ${i} company mismatch`);
    assert.strictEqual(csv['Category'], js.category, `EN row ${i} category mismatch`);
    assert.strictEqual(csv['Recipient Email'], js.email, `EN row ${i} email mismatch`);
    assert.strictEqual(
      csv['Fallback Channel'],
      js.fallbackChannel,
      `EN row ${i} fallbackChannel mismatch`
    );
    assert.strictEqual(
      csv['Fallback URL / Handle'],
      js.fallbackUrl,
      `EN row ${i} fallbackUrl mismatch`
    );
    assert.strictEqual(csv['Subject'], js.subject, `EN row ${i} subject mismatch`);
    assert.strictEqual(csv['Email Body'], js.body, `EN row ${i} body mismatch`);
  }

  for (let i = 0; i < esCsvRows.length; i++) {
    const csv = esCsvRows[i];
    const js = outreach.SPANISH_LEADS[i];
    assert.strictEqual(csv['Target Company'], js.company, `ES row ${i} company mismatch`);
    assert.strictEqual(csv['Category'], js.category, `ES row ${i} category mismatch`);
    assert.strictEqual(csv['Recipient Email'], js.email, `ES row ${i} email mismatch`);
    assert.strictEqual(
      csv['Fallback Channel'],
      js.fallbackChannel,
      `ES row ${i} fallbackChannel mismatch`
    );
    assert.strictEqual(
      csv['Fallback URL / Handle'],
      js.fallbackUrl,
      `ES row ${i} fallbackUrl mismatch`
    );
    assert.strictEqual(csv['Subject'], js.subject, `ES row ${i} subject mismatch`);
    assert.strictEqual(csv['Email Body'], js.body, `ES row ${i} body mismatch`);
  }
  for (let i = 0; i < ptCsvRows.length; i++) {
    const csv = ptCsvRows[i];
    const js = outreach.PORTUGUESE_LEADS[i];
    assert.strictEqual(csv['Target Company'], js.company, `PT row ${i} company mismatch`);
    assert.strictEqual(csv['Category'], js.category, `PT row ${i} category mismatch`);
    assert.strictEqual(csv['Recipient Email'], js.email, `PT row ${i} email mismatch`);
    assert.strictEqual(
      csv['Fallback Channel'],
      js.fallbackChannel,
      `PT row ${i} fallbackChannel mismatch`
    );
    assert.strictEqual(
      csv['Fallback URL / Handle'],
      js.fallbackUrl,
      `PT row ${i} fallbackUrl mismatch`
    );
    assert.strictEqual(csv['Subject'], js.subject, `PT row ${i} subject mismatch`);
    assert.strictEqual(csv['Email Body'], js.body, `PT row ${i} body mismatch`);
  }
  console.log(
    `  ✓ Verified 1:1 synchronization across all ${enCsvRows.length + esCsvRows.length + ptCsvRows.length} CSV rows (EN/ES/PT) and gas_outreach/Code.js`
  );

  // 2. Audit all 23 static leads
  const enterpriseEnCompanies = new Set([
    'FotMob',
    'Football365 (Planet Sport)',
    'Sofascore',
    '365Scores',
    'Livesport / Flashscore',
  ]);
  const enterpriseEsCompanies = new Set([
    'Biwenger (Diario AS)',
    'BeSoccer / Resultados de Fútbol',
    'Relevo (Vocento)',
    'ElDesmarque (Mediaset)',
    'Futbol Sites / Bolavip',
  ]);

  const enHookRegex =
    /(?:Private Friend Leagues|Pick Rarity|40 Club Hubs|16 Nation Hubs|18 Milestone Badges|Trophy Shelf|Liverpool Club Hub|Arsenal Club Hub)/i;
  const esHookRegex =
    /(?:Ligas Privadas|Rareza de Selección|Rareza|40 Hubs de Club|16 Hubs de Selección|18 Insignias|Vitrina de Trofeos)/i;
  const expectedClubHubRoutes = {
    'This Is Anfield': 'https://playmaker.best/clubs/liverpool/?',
    'The Anfield Wrap': 'https://playmaker.best/clubs/liverpool/?',
    'Arseblog (Arsecast)': 'https://playmaker.best/clubs/arsenal/?',
  };

  const staleEnHubRe = /\b(?:8\s+League\s+Hubs|1\s+Award\s+Hub)\b/i;
  const staleEsHubRe = /\b(?:8\s+Hubs\s+de\s+Liga|1\s+Hub\s+de\s+Premios)\b/i;
  let enAwardsHubLeads = 0;
  for (const lead of outreach.ENGLISH_LEADS) {
    auditPitch(`EN:${lead.company}`, lead.subject, lead.body, false, games);
    assert.strictEqual(
      staleEnHubRe.test(lead.body),
      false,
      `EN:${lead.company} must not contain stale 8 League Hubs / 1 Award Hub copy`
    );
    if (lead.body.includes('https://playmaker.best/awards/?')) {
      enAwardsHubLeads++;
    }
    assert.ok(
      lead.body.includes('https://playmaker.best/marketing.html?'),
      `EN:${lead.company} must include English press kit UTM link`
    );
    assert.ok(
      enHookRegex.test(lead.body),
      `EN:${lead.company} must include at least one 2026 product hook`
    );
    if (expectedClubHubRoutes[lead.company]) {
      assert.ok(
        lead.body.includes(expectedClubHubRoutes[lead.company]),
        `EN:${lead.company} must route to dedicated Club Hub ${expectedClubHubRoutes[lead.company]}`
      );
    }
    assert.ok(
      lead.body.includes(outreach.OUTREACH_PRIVACY_EN),
      `EN:${lead.company} must include EN GDPR privacy notice`
    );
    assert.ok(
      lead.body.includes(outreach.OUTREACH_OPTOUT_EN),
      `EN:${lead.company} must include EN opt-out instruction`
    );
    const hasOptInPilotNote = /opt-in pilots only after an initial call/i.test(lead.body);
    assert.strictEqual(
      hasOptInPilotNote,
      enterpriseEnCompanies.has(lead.company),
      `EN:${lead.company} opt-in pilot note scoping mismatch`
    );
  }

  assert.ok(enAwardsHubLeads >= 1, 'Expected at least 1 English lead routed to /awards/');

  let esAwardsHubLeads = 0;
  let esLibertadoresLeads = 0;
  let liberoLead = null;
  for (const lead of outreach.SPANISH_LEADS) {
    auditPitch(`ES:${lead.company}`, lead.subject, lead.body, true, games);
    assert.strictEqual(
      staleEsHubRe.test(lead.body),
      false,
      `ES:${lead.company} must not contain stale 8 Hubs de Liga / 1 Hub de Premios copy`
    );
    if (lead.body.includes('https://playmaker.best/es/premios/?')) {
      esAwardsHubLeads++;
    }
    if (lead.body.includes('https://playmaker.best/es/ligas/copa-libertadores/?')) {
      esLibertadoresLeads++;
    }
    if (lead.company === 'Diario Líbero (Perú)') {
      liberoLead = lead;
    }
    assert.ok(
      lead.body.includes('https://playmaker.best/es/marketing.html?'),
      `ES:${lead.company} must include Spanish press kit UTM link`
    );
    assert.ok(
      esHookRegex.test(lead.body),
      `ES:${lead.company} must include at least one 2026 product hook`
    );
    assert.ok(
      lead.body.includes(outreach.OUTREACH_PRIVACY_ES),
      `ES:${lead.company} must include ES GDPR privacy notice`
    );
    assert.ok(
      lead.body.includes(outreach.OUTREACH_OPTOUT_ES),
      `ES:${lead.company} must include ES opt-out instruction`
    );
    const hasOptInPilotNote = /pilotos dedicados únicamente tras una llamada inicial/i.test(
      lead.body
    );
    assert.strictEqual(
      hasOptInPilotNote,
      enterpriseEsCompanies.has(lead.company),
      `ES:${lead.company} opt-in pilot note scoping mismatch`
    );
  }
  assert.ok(esAwardsHubLeads >= 1, 'Expected at least 1 Spanish lead routed to /es/premios/');
  assert.ok(
    esLibertadoresLeads >= 1,
    'Expected at least 1 Spanish LatAm lead routed to /es/ligas/copa-libertadores/'
  );
  assert.ok(liberoLead, 'Expected Diario Líbero (Perú) in SPANISH_LEADS');
  assert.ok(
    liberoLead.body.includes('https://playmaker.best/es/ligas/copa-libertadores/?'),
    'Diario Líbero (Perú) must route to /es/ligas/copa-libertadores/'
  );

  for (const lead of outreach.PORTUGUESE_LEADS) {
    auditPitch(`PT:${lead.company}`, lead.subject, lead.body, 'pt', games);
    assert.ok(
      lead.body.includes('https://playmaker.best/pt/marketing.html?'),
      `PT:${lead.company} must include Portuguese /pt/marketing.html UTM link`
    );
    assert.ok(
      lead.body.includes('utm_content=press_kit'),
      `PT:${lead.company} must tag Portuguese press kit link with utm_content=press_kit`
    );
    assert.ok(
      !lead.body.includes('/pt/about.html') && !lead.body.includes('utm_content=about_pt'),
      `PT:${lead.company} must not link to /pt/about.html or utm_content=about_pt`
    );
    assert.ok(
      lead.body.includes(outreach.OUTREACH_PRIVACY_PT),
      `PT:${lead.company} must include PT-BR LGPD/GDPR privacy notice`
    );
    assert.ok(
      lead.body.includes(outreach.OUTREACH_OPTOUT_PT),
      `PT:${lead.company} must include PT-BR opt-out instruction`
    );
  }
  console.log(
    `  ✓ Audited all ${enCsvRows.length + esCsvRows.length + ptCsvRows.length} static leads (EN/ES/PT): zero embed promises, valid UTMs, live routes, all ${games.length} modes, 2026 hooks, Club/LatAm/Awards Hub routing, privacy/opt-out footers, scoped opt-in pilot notes`
  );

  // 3. Audit dynamic pitch builders across all 4 archetypes in EN & ES
  const archetypes = ['creator', 'fantasy', 'enterprise_scores', 'editorial'];
  const expectedPostalAddress = '123 Football Way, Suite 400, London EC1A 1BB, UK';
  const expectedSenderName = 'Alex Rivera (Playmaker)';
  for (const isSpanish of [false, true]) {
    for (const categoryKey of archetypes) {
      const pitch = outreach.buildDynamicOutreachPitch({
        company: 'Example FC Media',
        domain: 'examplefc.com',
        categoryKey,
        isSpanish,
      });
      const tag = `DYNAMIC:${isSpanish ? 'ES' : 'EN'}:${categoryKey}`;
      auditPitch(tag, pitch.subject, pitch.body, isSpanish, games);
      assert.ok(
        (isSpanish ? esHookRegex : enHookRegex).test(pitch.body),
        `${tag}: must include at least one 2026 product hook`
      );

      assert.ok(
        pitch.body.includes(expectedSenderName),
        `${tag}: must include configured human sender name`
      );
      assert.ok(
        pitch.body.includes(expectedPostalAddress),
        `${tag}: must include configured physical postal address`
      );
      assert.ok(
        pitch.body.includes(
          isSpanish ? outreach.OUTREACH_PRIVACY_ES : outreach.OUTREACH_PRIVACY_EN
        ),
        `${tag}: must include localized GDPR privacy notice`
      );
      assert.ok(
        pitch.body.includes(isSpanish ? outreach.OUTREACH_OPTOUT_ES : outreach.OUTREACH_OPTOUT_EN),
        `${tag}: must include localized opt-out instruction`
      );

      const hasOptInPilot = isSpanish
        ? /pilotos dedicados únicamente tras una llamada inicial/i.test(pitch.body)
        : /opt-in pilots only after an initial call/i.test(pitch.body);
      assert.strictEqual(
        hasOptInPilot,
        categoryKey === 'enterprise_scores',
        `${tag}: opt-in pilot note must appear only for enterprise_scores`
      );
      if (categoryKey === 'enterprise_scores') {
        assert.ok(
          pitch.body.includes(
            isSpanish ? `${esLeagueHubCount} Hubs de Liga` : `${enLeagueHubCount} League Hubs`
          ),
          `${tag}: enterprise_scores pitch must highlight ${isSpanish ? `${esLeagueHubCount} Hubs de Liga` : `${enLeagueHubCount} League Hubs`}`
        );
        assert.ok(
          pitch.body.includes(
            isSpanish ? `${esAwardHubCount} Hubs de Premios` : `${enAwardHubCount} Award Hubs`
          ),
          `${tag}: enterprise_scores pitch must highlight ${isSpanish ? `${esAwardHubCount} Hubs de Premios` : `${enAwardHubCount} Award Hubs`}`
        );
        assert.ok(
          isSpanish
            ? pitch.body.includes('Pasar y Jugar (2 jugadores) en 12 de 12 modos')
            : pitch.body.includes('2-Player Pass & Play across 12 of 12 modes'),
          `${tag}: enterprise_scores pitch must highlight 2-Player Pass & Play across 12 of 12 modes`
        );
      }
      if (categoryKey === 'creator') {
        assert.ok(
          pitch.body.includes(isSpanish ? 'Reto Abierto' : 'Open Challenge'),
          `${tag}: creator pitch must highlight ${isSpanish ? 'Reto Abierto' : 'Open Challenge'}`
        );
        assert.ok(
          isSpanish ? /Pasar y Jugar/i.test(pitch.body) : /Pass & Play/i.test(pitch.body),
          `${tag}: creator pitch must highlight ${isSpanish ? 'Pasar y Jugar' : '2-Player Pass & Play'}`
        );
      }
      assert.ok(
        pitch.body.includes(
          isSpanish ? 'Clasificación Global Diaria y Semanal' : 'Global Daily & Weekly Leaderboard'
        ),
        `${tag}: dynamic pitch must highlight Global Daily & Weekly Leaderboard`
      );
      assert.ok(
        pitch.body.includes(
          isSpanish ? 'Referencias Diarias de la Comunidad' : 'Daily Community Benchmarks'
        ),
        `${tag}: dynamic pitch must highlight Daily Community Benchmarks`
      );
      assert.ok(
        pitch.body.includes(isSpanish ? 'Archivo de 7 Días' : '7-Day Archive'),
        `${tag}: dynamic pitch must highlight 7-Day Archive`
      );
      assert.ok(
        pitch.body.includes(isSpanish ? 'junio de 2026' : 'June 2026'),
        `${tag}: dynamic pitch must highlight June 2026 Transfermarkt freshness`
      );
    }
  }
  for (const categoryKey of archetypes) {
    const ptPitch = outreach.buildDynamicOutreachPitch({
      company: 'Futebol BR Media',
      domain: 'futebolbr.com.br',
      categoryKey,
      language: 'pt',
    });
    const tag = `DYNAMIC:PT:${categoryKey}`;
    auditPitch(tag, ptPitch.subject, ptPitch.body, 'pt', games);
    assert.ok(
      ptPitch.body.includes(expectedSenderName),
      `${tag}: must include configured human sender name`
    );
    assert.ok(
      ptPitch.body.includes(expectedPostalAddress),
      `${tag}: must include configured physical postal address`
    );
    assert.ok(
      ptPitch.body.includes(outreach.OUTREACH_PRIVACY_PT),
      `${tag}: must include PT-BR LGPD/GDPR privacy notice`
    );
    assert.ok(
      ptPitch.body.includes(outreach.OUTREACH_OPTOUT_PT),
      `${tag}: must include PT-BR opt-out instruction`
    );
    assert.ok(
      ptPitch.body.includes('partner_outreach_pt'),
      `${tag}: must use partner_outreach_pt campaign`
    );
    assert.ok(
      ptPitch.body.includes('https://playmaker.best/pt/marketing.html?'),
      `${tag}: must include Portuguese /pt/marketing.html UTM link`
    );
    assert.ok(
      ptPitch.body.includes('utm_content=press_kit'),
      `${tag}: must tag Portuguese press kit link with utm_content=press_kit`
    );
    assert.ok(
      !ptPitch.body.includes('/pt/about.html') && !ptPitch.body.includes('utm_content=about_pt'),
      `${tag}: must not link to /pt/about.html or utm_content=about_pt`
    );
  }
  console.log(
    '  ✓ Audited all 12 dynamic pitch combinations (4 archetypes × EN/ES/PT) with postal address, privacy notice, and opt-out footer'
  );

  // 3b. Verify dynamic pitches cleanly omit postal address line when OUTREACH_POSTAL_ADDRESS is empty
  const outreachNoAddr = loadOutreachCode({ OUTREACH_POSTAL_ADDRESS: '' });
  for (const isSpanish of [false, true]) {
    const pitch = outreachNoAddr.buildDynamicOutreachPitch({
      company: 'Example FC Media',
      domain: 'examplefc.com',
      categoryKey: 'editorial',
      isSpanish,
    });
    const tag = `DYNAMIC_NO_ADDR:${isSpanish ? 'ES' : 'EN'}`;
    auditPitch(tag, pitch.subject, pitch.body, isSpanish, games);
    assert.ok(
      !pitch.body.includes('Mailing address:') && !pitch.body.includes('Dirección postal:'),
      `${tag}: must omit postal address label when OUTREACH_POSTAL_ADDRESS is empty`
    );
    assert.ok(
      !pitch.body.includes('\n\n\n'),
      `${tag}: must not introduce extra blank lines when postal address is omitted`
    );
    assert.ok(
      pitch.body.includes(
        isSpanish ? outreachNoAddr.OUTREACH_PRIVACY_ES : outreachNoAddr.OUTREACH_PRIVACY_EN
      ),
      `${tag}: must still include localized GDPR privacy notice`
    );
    assert.ok(
      pitch.body.includes(
        isSpanish ? outreachNoAddr.OUTREACH_OPTOUT_ES : outreachNoAddr.OUTREACH_OPTOUT_EN
      ),
      `${tag}: must still include localized opt-out instruction`
    );
  }
  console.log(
    '  ✓ Verified EN/ES dynamic pitches cleanly omit postal address when OUTREACH_POSTAL_ADDRESS is empty'
  );

  // 4. Verify category detection heuristics
  assert.strictEqual(
    outreach.detectProspectCategory('tifo.youtube.com', 'Tifo Podcast', '', false).key,
    'creator'
  );
  assert.strictEqual(
    outreach.detectProspectCategory('fplwire.com', 'FPL Wire', 'fantasy premier league', false).key,
    'fantasy'
  );
  assert.strictEqual(
    outreach.detectProspectCategory('flashscore.com', 'Flashscore', 'live scores standings', false)
      .key,
    'enterprise_scores'
  );
  assert.strictEqual(
    outreach.detectProspectCategory('theathletic.com', 'The Athletic', 'football journalism', false)
      .key,
    'editorial'
  );

  // 4b. Verify 100% cross-runtime parity against shared JSON fixture suite
  const categoryFixtures = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, 'tests', 'fixtures', 'outreach_category_fixtures.json'),
      'utf8'
    )
  );
  assert.ok(
    Array.isArray(categoryFixtures) && categoryFixtures.length >= 10,
    'Expected at least 10 shared category parity fixtures'
  );
  for (const fixture of categoryFixtures) {
    const detected = outreach.detectProspectCategory(
      fixture.domain,
      fixture.company,
      fixture.html,
      Boolean(fixture.isSpanish),
      {
        source: fixture.source || '',
        categoryBucket: fixture.category_bucket || '',
      }
    );
    assert.strictEqual(
      detected.key,
      fixture.expected,
      `Shared fixture ${fixture.name} (${fixture.domain}): expected ${fixture.expected}, got ${detected.key}`
    );
  }
  console.log(
    `  ✓ Verified dynamic prospect category detection and ${categoryFixtures.length} shared cross-runtime parity fixtures`
  );

  // 5. Verify firebase.json clickjacking guardrails remain unchanged
  const firebaseConfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'firebase.json'), 'utf8'));
  const globalRule = firebaseConfig.hosting.headers.find((h) => h.source === '**');
  assert.ok(globalRule, 'firebase.json must define global ** header rule');
  const xfo = globalRule.headers.find((h) => h.key === 'X-Frame-Options');
  const csp = globalRule.headers.find((h) => h.key === 'Content-Security-Policy');
  assert.strictEqual(xfo && xfo.value, 'DENY', 'X-Frame-Options must remain DENY');
  assert.ok(
    csp && csp.value.includes("frame-ancestors 'none'"),
    "CSP must keep frame-ancestors 'none'"
  );
  console.log("  ✓ Verified firebase.json keeps X-Frame-Options: DENY and frame-ancestors 'none'");

  // 6. Verify Pass & Play capability check rejects modes lacking supportsPassAndPlay
  const syntheticSoloGames = games.map((g) =>
    g.id === 'played_with' || g.id === 'club_connect' ? { ...g, supportsPassAndPlay: false } : g
  );
  assert.throws(
    () =>
      auditPitch(
        'SYNTHETIC:EN:played_with_pass_and_play',
        'Test Pass & Play Pitch',
        'Go head-to-head with 2-Player Pass & Play on Played With:\nhttps://playmaker.best/games/played_with.html?utm_source=test_pod&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_played_with',
        false,
        syntheticSoloGames
      ),
    /supportsPassAndPlay/,
    'Expected auditPitch to reject EN Pass & Play pitch linking to a mode without supportsPassAndPlay'
  );
  assert.throws(
    () =>
      auditPitch(
        'SYNTHETIC:ES:played_with_pasar_y_jugar',
        'Prueba Pasar y Jugar',
        'Compite en directo con Pasar y Jugar en Jugó Con:\nhttps://playmaker.best/es/games/played_with.html?utm_source=test_pod&utm_medium=email&utm_campaign=partner_outreach_es&utm_content=game_played_with',
        true,
        syntheticSoloGames
      ),
    /supportsPassAndPlay/,
    'Expected auditPitch to reject ES Pasar y Jugar pitch linking to a mode without supportsPassAndPlay'
  );
  assert.throws(
    () =>
      auditPitch(
        'SYNTHETIC:EN:club_connect_pass_and_play',
        'Test Club Connect Pass & Play',
        'Try Pass & Play on Club Connect:\nhttps://playmaker.best/games/club_connect.html?utm_source=test_pod&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_club_connect',
        false,
        syntheticSoloGames
      ),
    /supportsPassAndPlay/,
    'Expected auditPitch to reject Pass & Play pitch linking to a mode without supportsPassAndPlay'
  );
  auditPitch(
    'SYNTHETIC:EN:played_with_no_pass_and_play',
    'Daily Trivia Link',
    'Share a direct daily link to Played With:\nhttps://playmaker.best/games/played_with.html?utm_source=test_site&utm_medium=email&utm_campaign=partner_outreach_en&utm_content=game_played_with',
    false,
    games
  );
  console.log(
    '  ✓ Verified auditPitch enforces supportsPassAndPlay === true when Pass & Play / Pasar y Jugar is mentioned'
  );

  // Verify buildDynamicOutreachPitch sanitizes multiline, em-dash, and >40-char company names
  const dirtyPitchCases = [
    {
      company:
        '  \n  Fantasy Premier League, Official Fantasy Football Game of the Premier League\n',
      domain: 'fantasy.premierleague.com',
      expectedCompany: 'Fantasy Premier League',
      expectedSlug: 'fantasy_premier_league',
    },
    {
      company: 'One Seventy Nine — AI Football Analytics for Modern Clubs',
      domain: 'oneseventynine.ai',
      expectedCompany: 'One Seventy Nine',
      expectedSlug: 'one_seventy_nine',
    },
    {
      company: 'Home of Live Sport, Breaking Football News, Transfers & Opinion',
      domain: 'talksport.com',
      expectedCompany: 'Talksport',
      expectedSlug: 'talksport',
    },
  ];
  for (const tc of dirtyPitchCases) {
    const pitch = outreach.buildDynamicOutreachPitch({
      company: tc.company,
      domain: tc.domain,
      categoryKey: 'editorial',
      isSpanish: false,
    });
    assert.ok(!/[\r\n]/.test(pitch.subject), `Subject must be single-line for ${tc.domain}`);
    assert.ok(!pitch.subject.includes('—'), `Subject must not include em-dash for ${tc.domain}`);
    assert.ok(
      pitch.subject.includes(tc.expectedCompany),
      `Subject must include clean brand "${tc.expectedCompany}", got "${pitch.subject}"`
    );
    assert.ok(
      pitch.body.startsWith(`Hi ${tc.expectedCompany} Editorial Team,`),
      `Greeting must use clean brand "${tc.expectedCompany}"`
    );
    assert.ok(
      pitch.body.includes(`utm_source=${tc.expectedSlug}`),
      `UTM must include clean utm_source=${tc.expectedSlug}`
    );
  }
  console.log(
    '  ✓ Verified buildDynamicOutreachPitch sanitizes multiline, em-dash, and tagline company names in subjects, greetings, and UTMs'
  );

  console.log('\n🎉 ALL OUTREACH PITCHES AUDIT & SYNC TESTS PASSED!');
}

run();
