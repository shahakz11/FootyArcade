'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const SRC_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const EN_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.en.min.js'), 'utf8');
const ES_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.es.min.js'), 'utf8');
const EN_MODALS_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-i18n-modals.en.min.js'),
  'utf8'
);
const ES_MODALS_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-i18n-modals.es.min.js'),
  'utf8'
);
const PT_MODALS_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-i18n-modals.pt.min.js'),
  'utf8'
);
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

function loadI18n(code, pathname = '/', hreflangMap = {}, origin = 'https://playmaker.best') {
  const storage = {};
  const sandbox = {
    URL,
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    location: {
      pathname,
      search: '',
      hash: '',
      origin,
      href: origin + pathname,
    },
    document: {
      readyState: 'complete',
      addEventListener() {},
      querySelector(sel) {
        const m = sel.match(/hreflang="([^"]+)"/);
        if (m && hreflangMap[m[1]]) {
          return { getAttribute: () => hreflangMap[m[1]] };
        }
        return null;
      },
      querySelectorAll: () => [],
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { i18n: sandbox.window.FootyI18n, sandbox, storage };
}

// 1. Public API contract parity on both locale bundles
{
  const srcApi = Object.keys(loadI18n(SRC_CODE, '/').i18n).sort();
  const enApi = Object.keys(loadI18n(EN_CODE, '/').i18n).sort();
  const esApi = Object.keys(loadI18n(ES_CODE, '/es/').i18n).sort();
  assert.deepStrictEqual(enApi, srcApi, 'EN bundle must preserve full window.FootyI18n API');
  assert.deepStrictEqual(esApi, srcApi, 'ES bundle must preserve full window.FootyI18n API');
}

// 2. Full EN translation parity across core + lazy modal chunk
{
  const { i18n: srcEn } = loadI18n(SRC_CODE, '/games/top_transfers.html');
  const { i18n: minEn, sandbox: minEnSb } = loadI18n(EN_CODE, '/games/top_transfers.html');
  const enKeys = Object.keys(srcEn.TRANSLATIONS.en);
  assert.ok(enKeys.length >= 489, `Expected >= 489 EN keys, got ${enKeys.length}`);
  assert.strictEqual(
    minEn.TRANSLATIONS.en.m_eb,
    undefined,
    'EN core bundle must not eagerly bundle modal-only key m_eb'
  );
  vm.runInContext(EN_MODALS_CODE, minEnSb);
  assert.strictEqual(Object.keys(minEn.TRANSLATIONS.en).length, enKeys.length);
  assert.strictEqual(
    Object.keys(minEn.TRANSLATIONS.es).length,
    0,
    'EN bundle TRANSLATIONS.es must be empty'
  );

  for (const key of enKeys) {
    assert.strictEqual(minEn.t(key), srcEn.t(key), `EN bundle mismatch for key "${key}"`);
  }
  assert.strictEqual(
    minEn.t('rarity_share_line', { score: 42, tier: 'Unicorn' }),
    srcEn.t('rarity_share_line', { score: 42, tier: 'Unicorn' })
  );
}

// 3. Full ES translation parity across core + lazy modal chunk and Spanish entity translators
{
  const { i18n: srcEs } = loadI18n(SRC_CODE, '/es/games/top_transfers.html');
  const { i18n: minEs, sandbox: minEsSb } = loadI18n(ES_CODE, '/es/games/top_transfers.html');
  const esKeys = Object.keys(srcEs.TRANSLATIONS.es);
  assert.ok(esKeys.length >= 489, `Expected >= 489 ES keys, got ${esKeys.length}`);
  assert.strictEqual(
    minEs.TRANSLATIONS.es.m_eb,
    undefined,
    'ES core bundle must not eagerly bundle modal-only key m_eb'
  );
  vm.runInContext(ES_MODALS_CODE, minEsSb);
  assert.strictEqual(Object.keys(minEs.TRANSLATIONS.es).length, esKeys.length);
  assert.strictEqual(
    Object.keys(minEs.TRANSLATIONS.en).length,
    0,
    'ES bundle TRANSLATIONS.en must be empty'
  );

  for (const key of esKeys) {
    assert.strictEqual(minEs.t(key), srcEs.t(key), `ES bundle mismatch for key "${key}"`);
  }

  for (const zone of ['GK', 'DEF', 'MID', 'FWD', 'gk', '']) {
    assert.strictEqual(minEs.translateZone(zone), srcEs.translateZone(zone));
  }
  for (const pos of ['Forward', 'Centre-Back', 'Attacking Midfield', 'Goalkeeper', 'Unknown', '']) {
    assert.strictEqual(minEs.translatePosition(pos), srcEs.translatePosition(pos));
  }
  for (const nat of [
    'Germany',
    'Spain',
    'Ivory Coast',
    'USA',
    'South Korea',
    'Brazil',
    'Unknown',
    '',
  ]) {
    assert.strictEqual(minEs.translateNationality(nat), srcEs.translateNationality(nat));
    assert.strictEqual(minEs.translateDemonym(nat), srcEs.translateDemonym(nat));
  }
  for (const round of [
    'Group Stage',
    'Round of 16 1st leg',
    'Quarter-Finals 2nd leg',
    'Semi-Final',
    'Final',
    '3. Matchday',
    'Group B',
    '',
  ]) {
    assert.strictEqual(minEs.translateMatchRound(round), srcEs.translateMatchRound(round));
  }
  for (const form of ['4-2-3-1 double 6', '4-4-2 diamond', '4-3-3 attacking', '3-5-2 flat', '']) {
    assert.strictEqual(minEs.translateFormation(form), srcEs.translateFormation(form));
  }
}

// 4. Counterpart URL, switchLanguage, and renderLanguageSwitcher parity on both bundles
{
  const paths = [
    '/',
    '/games/top_transfers.html',
    '/leagues/premier-league/',
    '/leagues/world-cup/',
    '/guides/football-wordle-games/',
    '/es/',
    '/es/games/top_transfers.html',
    '/es/ligas/premier-league/',
    '/es/ligas/mundial/',
    '/es/guias/juegos-wordle-futbol/',
  ];
  for (const p of paths) {
    const isEs = p === '/es' || p.startsWith('/es/');
    const src = loadI18n(SRC_CODE, p);
    const min = loadI18n(isEs ? ES_CODE : EN_CODE, p);
    assert.strictEqual(min.i18n.getCounterpartUrl('en'), src.i18n.getCounterpartUrl('en'));
    assert.strictEqual(min.i18n.getCounterpartUrl('es'), src.i18n.getCounterpartUrl('es'));
    assert.strictEqual(min.i18n.renderLanguageSwitcher(), src.i18n.renderLanguageSwitcher());

    const target = isEs ? 'en' : 'es';
    min.i18n.switchLanguage(target);
    src.i18n.switchLanguage(target);
    assert.strictEqual(min.storage.playmaker_lang, target);
    assert.strictEqual(min.sandbox.location.href, src.sandbox.location.href);
  }

  // 4b. All 82 League x Mode routes + all 7 league hubs + club/nation/VAR hubs across source and minified locale bundles
  const modePairs = [
    ['club-connect', 'conexion-de-clubes'],
    ['top-transfers', 'top-fichajes'],
    ['top-scorers', 'maximos-goleadores'],
    ['linem-up', 'once-inicial'],
    ['player-chain', 'cadena-de-jugadores'],
    ['this-and-that', 'esto-y-aquello'],
  ];
  const leagueHubPairs = [
    ['/leagues/premier-league/', '/es/ligas/premier-league/'],
    ['/leagues/la-liga/', '/es/ligas/la-liga/'],
    ['/leagues/champions-league/', '/es/ligas/champions-league/'],
    ['/leagues/serie-a/', '/es/ligas/serie-a/'],
    ['/leagues/bundesliga/', '/es/ligas/bundesliga/'],
    ['/leagues/ligue-1/', '/es/ligas/ligue-1/'],
    ['/leagues/world-cup/', '/es/ligas/mundial/'],
    ['/clubs/', '/es/clubes/'],
    ['/clubs/ac-milan/', '/es/clubes/ac-milan/'],
    ['/clubs/arsenal/', '/es/clubes/arsenal/'],
    ['/clubs/barcelona/', '/es/clubes/barcelona/'],
    ['/clubs/bayern-munich/', '/es/clubes/bayern-munich/'],
    ['/clubs/juventus/', '/es/clubes/juventus/'],
    ['/clubs/liverpool/', '/es/clubes/liverpool/'],
    ['/clubs/manchester-united/', '/es/clubes/manchester-united/'],
    ['/clubs/real-madrid/', '/es/clubes/real-madrid/'],
    ['/nations/', '/es/selecciones/'],
    ['/nations/argentina/', '/es/selecciones/argentina/'],
    ['/nations/brazil/', '/es/selecciones/brasil/'],
    ['/nations/england/', '/es/selecciones/inglaterra/'],
    ['/nations/france/', '/es/selecciones/francia/'],
    ['/nations/germany/', '/es/selecciones/alemania/'],
    ['/nations/italy/', '/es/selecciones/italia/'],
    ['/nations/spain/', '/es/selecciones/espana/'],
    ['/nations/uruguay/', '/es/selecciones/uruguay/'],
    ['/guides/football-trivia-mistakes/', '/es/guias/errores-trivia-futbol/'],
  ];
  const leagueModePairs = [];
  for (const league of [
    'premier-league',
    'la-liga',
    'champions-league',
    'serie-a',
    'bundesliga',
    'ligue-1',
  ]) {
    for (const [mEn, mEs] of modePairs) {
      leagueModePairs.push([`/leagues/${league}/${mEn}/`, `/es/ligas/${league}/${mEs}/`]);
    }
  }
  for (const [mEn, mEs] of modePairs) {
    if (mEn === 'club-connect') continue;
    leagueModePairs.push([`/leagues/world-cup/${mEn}/`, `/es/ligas/mundial/${mEs}/`]);
  }
  assert.strictEqual(
    leagueModePairs.length,
    41,
    'Expected 41 bidirectional League x Mode pairs (82 routes)'
  );

  for (const [enPath, esPath] of [...leagueHubPairs, ...leagueModePairs]) {
    for (const code of [SRC_CODE, EN_CODE]) {
      const enEnv = loadI18n(code, enPath);
      enEnv.sandbox.location.search = '?match=7';
      enEnv.sandbox.location.hash = '#board';
      assert.strictEqual(
        enEnv.i18n.getCounterpartUrl('es'),
        `${esPath}?match=7#board`,
        `EN->ES mismatch for ${enPath}`
      );
      assert.strictEqual(
        enEnv.i18n.getCounterpartUrl('en'),
        `${enPath}?match=7#board`,
        `EN->EN self mismatch for ${enPath}`
      );
    }
    for (const code of [SRC_CODE, ES_CODE]) {
      const esEnv = loadI18n(code, esPath);
      esEnv.sandbox.location.search = '?match=7';
      esEnv.sandbox.location.hash = '#board';
      assert.strictEqual(
        esEnv.i18n.getCounterpartUrl('en'),
        `${enPath}?match=7#board`,
        `ES->EN mismatch for ${esPath}`
      );
      assert.strictEqual(
        esEnv.i18n.getCounterpartUrl('es'),
        `${esPath}?match=7#board`,
        `ES->ES self mismatch for ${esPath}`
      );
    }
  }

  // Verify nonexistent world-cup/club-connect route is NOT explicitly registered
  assert.notStrictEqual(
    loadI18n(EN_CODE, '/leagues/world-cup/club-connect/').i18n.getCounterpartUrl('es'),
    '/es/ligas/world-cup/conexion-de-clubes/'
  );

  // 4c. hreflang-first precedence over naive /leagues/ <-> /es/ligas/ prefix replacement
  for (const code of [SRC_CODE, EN_CODE]) {
    const enCustom = loadI18n(code, '/leagues/eredivisie/linem-up/', {
      es: 'https://playmaker.best/es/ligas/eredivisie/once-inicial/',
    });
    assert.strictEqual(
      enCustom.i18n.getCounterpartUrl('es'),
      '/es/ligas/eredivisie/once-inicial/',
      'DOM hreflang must take precedence over naive /leagues/ prefix swap'
    );
    const enCrossOrigin = loadI18n(code, '/leagues/eredivisie/linem-up/', {
      es: 'https://evil.example/es/ligas/eredivisie/once-inicial/',
    });
    assert.strictEqual(
      enCrossOrigin.i18n.getCounterpartUrl('es'),
      '/es/ligas/eredivisie/linem-up/',
      'Cross-origin hreflang must be ignored in favor of fallback'
    );
  }
  for (const code of [SRC_CODE, ES_CODE]) {
    const esCustom = loadI18n(code, '/es/ligas/eredivisie/once-inicial/', {
      en: 'https://playmaker.best/leagues/eredivisie/linem-up/',
    });
    assert.strictEqual(
      esCustom.i18n.getCounterpartUrl('en'),
      '/leagues/eredivisie/linem-up/',
      'DOM hreflang must take precedence over naive /es/ligas/ prefix swap'
    );
  }

  // 4d. Localhost and preview hosts accept canonical https://playmaker.best hreflang but reject untrusted origins
  for (const hostOrigin of ['http://127.0.0.1:8000', 'https://preview-123.web.app']) {
    for (const code of [SRC_CODE, EN_CODE]) {
      const envOk = loadI18n(
        code,
        '/leagues/eredivisie/player-chain/',
        { es: 'https://playmaker.best/es/ligas/eredivisie/cadena-de-jugadores/' },
        hostOrigin
      );
      envOk.sandbox.location.search = '?ref=local';
      envOk.sandbox.location.hash = '#top';
      assert.strictEqual(
        envOk.i18n.getCounterpartUrl('es'),
        '/es/ligas/eredivisie/cadena-de-jugadores/?ref=local#top',
        `Canonical playmaker.best hreflang should resolve pathname on ${hostOrigin}`
      );

      for (const badHref of [
        'https://evil.example/es/ligas/eredivisie/cadena-de-jugadores/',
        'http://playmaker.best/es/ligas/eredivisie/cadena-de-jugadores/',
        'https://playmaker.best.evil.com/es/ligas/eredivisie/cadena-de-jugadores/',
      ]) {
        const envBad = loadI18n(
          code,
          '/leagues/eredivisie/player-chain/',
          { es: badHref },
          hostOrigin
        );
        assert.strictEqual(
          envBad.i18n.getCounterpartUrl('es'),
          '/es/ligas/eredivisie/player-chain/',
          `Untrusted hreflang "${badHref}" must be rejected on ${hostOrigin}`
        );
      }
    }
  }
}

// 5. modal.js national-team detection works identically with EN bundle
{
  const { i18n: srcEn } = loadI18n(SRC_CODE, '/games/top_transfers.html');
  const { i18n: minEn } = loadI18n(EN_CODE, '/games/top_transfers.html');
  assert.deepStrictEqual(
    Object.keys(minEn.NATIONALITIES_ES).sort(),
    Object.keys(srcEn.NATIONALITIES_ES).sort(),
    'EN bundle NATIONALITIES_ES must retain exact English country-name keys for modal.js'
  );
  // Ensure no Spanish nationality values leaked into EN NATIONALITIES_ES
  for (const [k, v] of Object.entries(minEn.NATIONALITIES_ES)) {
    assert.strictEqual(
      v,
      k,
      `EN bundle NATIONALITIES_ES["${k}"] must not hold Spanish value "${v}"`
    );
  }

  // Execute real FootyUI.FootyModal celebration GIF query path against EN bundle
  const fetchedQueries = [];
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: {},
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    appendChild() {},
    focus() {},
    textContent: '',
    innerHTML: '',
  });
  const modalSandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en-US', userAgent: 'node-test' },
    location: {
      hostname: 'playmaker.best',
      pathname: '/games/top_transfers.html',
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best/games/top_transfers.html',
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    fetch: async (url) => {
      fetchedQueries.push(String(url));
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    },
    document: {
      readyState: 'loading',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: { appendChild() {} },
      body: makeEl(),
      getElementById: () => makeEl(),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      addEventListener() {},
    },
  };
  modalSandbox.window = modalSandbox;
  modalSandbox.self = modalSandbox;
  modalSandbox.globalThis = modalSandbox;
  vm.createContext(modalSandbox);
  vm.runInContext(EN_CODE, modalSandbox);
  vm.runInContext(UI_CODE, modalSandbox);

  const modal = new modalSandbox.window.FootyUI.FootyModal({
    modalId: 'result-modal',
    gifId: 'modal-gif',
    gifContainerId: 'modal-gif-container',
  });
  modal.show({ won: true, targetName: 'Brazil', track: false });
  assert.ok(
    fetchedQueries.some((u) => decodeURIComponent(u).includes('Brazil football team')),
    `Expected national-team celebration query for Brazil, got: ${JSON.stringify(fetchedQueries)}`
  );
}

// 6. Negative leakage checks: no opposite-locale strings or Spanish-only lookup maps
{
  const { i18n: minEn } = loadI18n(EN_CODE, '/');
  assert.strictEqual(Object.keys(minEn.POSITIONS_ES).length, 0);
  assert.strictEqual(Object.keys(minEn.DEMONYMS_ES).length, 0);
  assert.strictEqual(Object.keys(minEn.ZONES_ES).length, 0);

  const forbiddenInEn = [
    'Puntuación de Rareza',
    'Elección más rara',
    'Centrocampista',
    'Defensa Central',
    'Alemania',
    'Países Bajos',
    'Costa de Marfil',
    'estadounidense',
    'Fase de Grupos',
    'Octavos de Final',
    'doble pivote',
  ];
  for (const s of forbiddenInEn) {
    assert.strictEqual(
      EN_CODE.includes(s),
      false,
      `Spanish-only string "${s}" must not appear in games/footy-i18n.en.min.js`
    );
  }

  const forbiddenInEs = [
    'Rarity Score',
    'Rarest pick',
    'Lower is rarer',
    "Today's Challenge",
    'Back to Arcade',
    'Cookie Preferences',
  ];
  for (const s of forbiddenInEs) {
    assert.strictEqual(
      ES_CODE.includes(s),
      false,
      `English-only string "${s}" must not appear in games/footy-i18n.es.min.js`
    );
  }
}

function reportBundleHeadroom(label, sizeBytes, capBytes) {
  const remaining = capBytes - sizeBytes;
  const pct = ((sizeBytes / capBytes) * 100).toFixed(1);
  console.log(
    `[budget] ${label}: ${sizeBytes} B / ${capBytes} B (${pct}% used, ${remaining} B headroom)`
  );
  if (sizeBytes / capBytes > 0.9) {
    console.warn(
      `::warning::Bundle budget >90%: ${label} is at ${sizeBytes} B / ${capBytes} B (${pct}%, ${remaining} B remaining)`
    );
  }
}

// 7. Payload size reduction checks vs combined baseline (41,693 B raw / 17,375 B gz9)
{
  const PT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.pt.min.js'), 'utf8');
  const enRaw = Buffer.byteLength(EN_CODE, 'utf8');
  const esRaw = Buffer.byteLength(ES_CODE, 'utf8');
  const ptRaw = Buffer.byteLength(PT_CODE, 'utf8');
  const enGz9 = zlib.gzipSync(Buffer.from(EN_CODE, 'utf8'), { level: 9 }).length;
  const esGz9 = zlib.gzipSync(Buffer.from(ES_CODE, 'utf8'), { level: 9 }).length;
  const ptGz9 = zlib.gzipSync(Buffer.from(PT_CODE, 'utf8'), { level: 9 }).length;

  reportBundleHeadroom('games/footy-i18n.en.min.js (raw)', enRaw, 44000);
  reportBundleHeadroom('games/footy-i18n.es.min.js (raw)', esRaw, 51000);
  reportBundleHeadroom('games/footy-i18n.pt.min.js (raw)', ptRaw, 51000);
  reportBundleHeadroom('games/footy-i18n.en.min.js (gz9)', enGz9, 18500);
  reportBundleHeadroom('games/footy-i18n.es.min.js (gz9)', esGz9, 21500);
  reportBundleHeadroom('games/footy-i18n.pt.min.js (gz9)', ptGz9, 21500);

  assert.ok(enRaw < 44000, `EN bundle raw size too large: ${enRaw} B (cap 44000 B)`);
  assert.ok(esRaw < 51000, `ES bundle raw size too large: ${esRaw} B (cap 51000 B)`);
  assert.ok(ptRaw < 51000, `PT bundle raw size too large: ${ptRaw} B (cap 51000 B)`);
  assert.ok(enGz9 < 18500, `EN bundle gz9 size too large: ${enGz9} B (cap 18500 B)`);
  assert.ok(esGz9 < 21500, `ES bundle gz9 size too large: ${esGz9} B (cap 21500 B)`);
  assert.ok(ptGz9 < 21500, `PT bundle gz9 size too large: ${ptGz9} B (cap 21500 B)`);

  // 8. PT-BR locale bundle parity, entity translators, 3-way counterpart routing, and negative leakage checks
  const { i18n: srcPt } = loadI18n(SRC_CODE, '/pt/games/top_transfers.html');
  const { i18n: minPt, sandbox: minPtSb } = loadI18n(PT_CODE, '/pt/games/top_transfers.html');
  assert.deepStrictEqual(
    Object.keys(minPt).sort(),
    Object.keys(srcPt).sort(),
    'PT bundle must preserve full window.FootyI18n API'
  );
  assert.strictEqual(minPt.getLang(), 'pt');
  assert.strictEqual(minPt.getLocalePrefix(), '/pt');
  assert.strictEqual(minPt.getLocalePrefix('en'), '');
  assert.strictEqual(minPt.getLocalePrefix('es'), '/es');
  assert.strictEqual(
    minPt.stripLocalePrefix('/pt/games/top_transfers.html'),
    '/games/top_transfers.html'
  );
  assert.strictEqual(minPt.stripLocalePrefix('/es/'), '/');
  assert.strictEqual(minPt.stripLocalePrefix('/pt'), '/');
  assert.strictEqual(minPt.isPortuguese(), true);
  assert.strictEqual(minPt.isSpanish(), false);
  assert.strictEqual(minPt.hasPortugueseCounterpart(), true);
  const ptKeys = Object.keys(srcPt.TRANSLATIONS.pt);
  assert.ok(ptKeys.length >= 600, `Expected >= 600 PT keys, got ${ptKeys.length}`);
  assert.strictEqual(
    minPt.TRANSLATIONS.pt.m_eb,
    undefined,
    'PT core bundle must not eagerly bundle modal-only key m_eb'
  );
  vm.runInContext(PT_MODALS_CODE, minPtSb);
  assert.strictEqual(Object.keys(minPt.TRANSLATIONS.pt).length, ptKeys.length);
  assert.strictEqual(Object.keys(minPt.TRANSLATIONS.en).length, 0);
  assert.strictEqual(Object.keys(minPt.TRANSLATIONS.es).length, 0);
  for (const key of ptKeys) {
    assert.strictEqual(minPt.t(key), srcPt.t(key), `PT bundle mismatch for key "${key}"`);
  }
  for (const zone of ['GK', 'DEF', 'MID', 'FWD', 'gk', '']) {
    assert.strictEqual(minPt.translateZone(zone), srcPt.translateZone(zone));
  }
  for (const pos of ['Forward', 'Centre-Back', 'Attacking Midfield', 'Goalkeeper', 'Unknown', '']) {
    assert.strictEqual(minPt.translatePosition(pos), srcPt.translatePosition(pos));
  }
  for (const nat of [
    'Germany',
    'Spain',
    'Ivory Coast',
    'USA',
    'South Korea',
    'Brazil',
    'Unknown',
    '',
  ]) {
    assert.strictEqual(minPt.translateNationality(nat), srcPt.translateNationality(nat));
    assert.strictEqual(minPt.translateDemonym(nat), srcPt.translateDemonym(nat));
  }
  for (const round of [
    'Group Stage',
    'Round of 16 1st leg',
    'Quarter-Finals 2nd leg',
    'Semi-Final',
    'Final',
    '3. Matchday',
    'Group B',
    '',
  ]) {
    assert.strictEqual(minPt.translateMatchRound(round), srcPt.translateMatchRound(round));
  }
  for (const form of ['4-2-3-1 double 6', '4-4-2 diamond', '4-3-3 attacking', '3-5-2 flat', '']) {
    assert.strictEqual(minPt.translateFormation(form), srcPt.translateFormation(form));
  }

  // 8b. Full nationality parity (nationalities + additional_nationalities) in ES and PT bundles
  const esGlossary = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'i18n', 'es.json'), 'utf8')
  ).glossary;
  const ptGlossary = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'i18n', 'pt.json'), 'utf8')
  ).glossary;
  const mergedEsNats = {
    ...(esGlossary.nationalities || {}),
    ...(esGlossary.additional_nationalities || {}),
  };
  const mergedPtNats = {
    ...(ptGlossary.nationalities || {}),
    ...(ptGlossary.additional_nationalities || {}),
  };
  assert.ok(Object.keys(mergedEsNats).length >= 230);
  assert.ok(Object.keys(mergedPtNats).length >= 230);

  const { i18n: minEsNat } = loadI18n(ES_CODE, '/es/games/top_transfers.html');
  assert.strictEqual(
    Object.keys(minEsNat.NATIONALITIES_ES).length,
    Object.keys(mergedEsNats).length
  );
  assert.strictEqual(Object.keys(minPt.NATIONALITIES_ES).length, Object.keys(mergedPtNats).length);
  for (const [country, expectedEs] of Object.entries(mergedEsNats)) {
    assert.strictEqual(
      minEsNat.translateNationality(country),
      expectedEs,
      `ES bundle translateNationality("${country}") mismatch`
    );
  }
  for (const [country, expectedPt] of Object.entries(mergedPtNats)) {
    assert.strictEqual(
      minPt.translateNationality(country),
      expectedPt,
      `PT bundle translateNationality("${country}") mismatch`
    );
  }
  assert.deepStrictEqual({ ...minEsNat.DEMONYMS_ES }, esGlossary.demonyms_by_country);
  assert.deepStrictEqual({ ...minPt.DEMONYMS_ES }, ptGlossary.demonyms_by_country);
  assert.strictEqual(minEsNat.translateDemonym('Bosnia & Herzegovina'), 'bosnio');
  assert.strictEqual(minEsNat.translateDemonym('Guinea-Bissau'), 'bisauguineano');
  assert.strictEqual(minPt.translateDemonym('Bosnia & Herzegovina'), 'bósnio');
  assert.strictEqual(minPt.translateDemonym('Guinea-Bissau'), 'guineense');
  assert.strictEqual(minPt.getCounterpartUrl('en'), '/games/top_transfers.html');
  assert.strictEqual(minPt.getCounterpartUrl('es'), '/es/games/top_transfers.html');
  assert.strictEqual(minPt.getCounterpartUrl('pt'), '/pt/games/top_transfers.html');
  assert.strictEqual(
    loadI18n(EN_CODE, '/clubs/flamengo/').i18n.getCounterpartUrl('pt'),
    '/pt/clubes/flamengo/'
  );
  assert.strictEqual(
    loadI18n(EN_CODE, '/leagues/brasileirao/').i18n.getCounterpartUrl('pt'),
    '/pt/ligas/brasileirao/'
  );
  assert.strictEqual(
    loadI18n(EN_CODE, '/nations/brazil/').i18n.getCounterpartUrl('pt'),
    '/pt/selecoes/brasil/'
  );
  for (const mode of [
    'club_connect',
    'player_chain',
    'played_with',
    'this_and_that',
    'anyone_but',
    'teammates',
  ]) {
    assert.strictEqual(
      loadI18n(EN_CODE, `/games/${mode}.html`).i18n.hasPortugueseCounterpart(),
      true,
      `Expected PT counterpart for /games/${mode}.html`
    );
    assert.strictEqual(
      loadI18n(EN_CODE, `/games/${mode}.html`).i18n.getCounterpartUrl('pt'),
      `/pt/games/${mode}.html`,
      `Expected /pt/games/${mode}.html counterpart`
    );
  }
  assert.strictEqual(
    loadI18n(EN_CODE, '/clubs/real-madrid/').i18n.hasPortugueseCounterpart(),
    false
  );
  assert.strictEqual(loadI18n(EN_CODE, '/clubs/real-madrid/').i18n.getCounterpartUrl('pt'), '/pt/');
  assert.strictEqual(
    loadI18n(PT_CODE, '/pt/selecoes/brasil/').i18n.getCounterpartUrl('en'),
    '/nations/brazil/'
  );
  assert.strictEqual(
    loadI18n(PT_CODE, '/pt/selecoes/brasil/').i18n.getCounterpartUrl('es'),
    '/es/selecciones/brasil/'
  );
  // 9. Shell + lazy modal i18n parity, size budgets, and cross-locale negative leakage checks
  const localesReg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'locales.json'), 'utf8'));
  const localeCodes = localesReg.locales.map((l) => l.code);
  assert.deepStrictEqual(localeCodes, ['en', 'es', 'pt']);

  const shellCodes = {};
  const modalCodes = {};
  for (const loc of localeCodes) {
    const shellCode = fs.readFileSync(
      path.join(ROOT, 'games', `footy-i18n-shell.${loc}.min.js`),
      'utf8'
    );
    const modalCode = fs.readFileSync(
      path.join(ROOT, 'games', `footy-i18n-modals.${loc}.min.js`),
      'utf8'
    );
    shellCodes[loc] = shellCode;
    modalCodes[loc] = modalCode;

    const shellGz9 = zlib.gzipSync(Buffer.from(shellCode, 'utf8'), { level: 9 }).length;
    reportBundleHeadroom(`games/footy-i18n-shell.${loc}.min.js (gz9)`, shellGz9, 3500);
    assert.ok(
      shellGz9 < 3500,
      `games/footy-i18n-shell.${loc}.min.js gz9 size must stay < 3,500 B, got ${shellGz9} B`
    );

    const p = loc === 'en' ? '/' : `/${loc}/`;
    const env = loadI18n(shellCode, p);
    assert.strictEqual(env.i18n.getLang(), loc);
    // Core shell keys present before modal chunk loads
    assert.ok(env.i18n.TRANSLATIONS[loc].switch_to, `${loc} shell missing switch_to`);
    assert.strictEqual(
      env.i18n.TRANSLATIONS[loc].feedback_submit_btn,
      undefined,
      `${loc} shell must not eagerly bundle modal-only key feedback_submit_btn`
    );

    // Loading lazy modal chunk hydrates modal keys onto window.FootyI18n.TRANSLATIONS[loc]
    vm.runInContext(modalCode, env.sandbox);
    const catalog = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'data', 'i18n', `${loc}.json`), 'utf8')
    );
    for (const modalKey of [
      'feedback_submit_btn',
      'feedback_modal_title_general',
      'pwa_badge_app',
      'pwa_banner_desc',
    ]) {
      assert.strictEqual(
        env.i18n.t(modalKey),
        catalog.runtime[modalKey],
        `${loc} modal chunk mismatch for key "${modalKey}"`
      );
    }

    // Other locale dicts must remain empty
    for (const other of localeCodes) {
      if (other !== loc) {
        assert.strictEqual(
          Object.keys(env.i18n.TRANSLATIONS[other] || {}).length,
          0,
          `${loc} shell+modal bundle must keep TRANSLATIONS.${other} empty`
        );
      }
    }
  }

  // Cross-locale negative leakage checks across full, shell, and modal bundles
  const ptLeakStrings = ['Pontuação de Raridade', 'Voltar ao Arcade', 'Preferências de Cookies'];
  for (const s of ptLeakStrings) {
    assert.strictEqual(EN_CODE.includes(s), false, `PT string "${s}" leaked into EN bundle`);
    assert.strictEqual(ES_CODE.includes(s), false, `PT string "${s}" leaked into ES bundle`);
    assert.strictEqual(
      shellCodes.en.includes(s) || modalCodes.en.includes(s),
      false,
      `PT string "${s}" leaked into EN shell/modal bundles`
    );
    assert.strictEqual(
      shellCodes.es.includes(s) || modalCodes.es.includes(s),
      false,
      `PT string "${s}" leaked into ES shell/modal bundles`
    );
  }
  const nonPtLeakStrings = [
    'Puntuación de Rareza',
    'Volver al Arcade',
    'Preferencias de Cookies',
    'Rarity Score',
    'Back to Arcade',
    'Cookie Preferences',
  ];
  for (const s of nonPtLeakStrings) {
    assert.strictEqual(PT_CODE.includes(s), false, `Non-PT string "${s}" leaked into PT bundle`);
    assert.strictEqual(
      shellCodes.pt.includes(s) || modalCodes.pt.includes(s),
      false,
      `Non-PT string "${s}" leaked into PT shell/modal bundles`
    );
  }

  // Dynamic locale resolution in src/footy-ui/js/shell.js + shell-i18n.js (no hardcoded EN/ES ternary)
  const shellSrc =
    fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'shell.js'), 'utf8') +
    '\n' +
    fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'shell-i18n.js'), 'utf8');
  assert.ok(
    shellSrc.includes('resolveActiveLocale()'),
    'src/footy-ui/js/shell.js (or shell-i18n.js) must resolve active locale dynamically via resolveActiveLocale()'
  );
  assert.strictEqual(
    shellSrc.includes("isSpanishLocale() ? 'es' : 'en'"),
    false,
    'src/footy-ui/js/shell.js must not hardcode isSpanishLocale() ? es : en'
  );
  assert.ok(
    shellSrc.includes("_loadI18n('modals')"),
    'src/footy-ui/js/shell.js (or shell-i18n.js) must load lazy footy-i18n-modals.<locale>.min.js chunks on modal open'
  );

  // 10. FootyUI analytics metadata, locale helpers, and PT route classification
  for (const [routePath, expectedGameId] of [
    ['/pt/', 'lobby'],
    ['/pt/games/top_transfers.html', 'top_transfers'],
    ['/pt/selecoes/brasil/', 'nations'],
  ]) {
    const uiEnv = loadI18n(PT_CODE, routePath);
    uiEnv.sandbox.document.readyState = 'loading';
    uiEnv.sandbox.document.documentElement = { lang: 'pt-BR', style: { setProperty() {} } };
    uiEnv.sandbox.document.head = { appendChild() {} };
    uiEnv.sandbox.document.body = { appendChild() {}, classList: { add() {}, remove() {} } };
    uiEnv.sandbox.document.getElementById = () => null;
    uiEnv.sandbox.document.createElement = () => ({
      style: {},
      setAttribute() {},
      appendChild() {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      classList: { add() {}, remove() {} },
    });
    uiEnv.sandbox.sessionStorage = uiEnv.sandbox.localStorage;
    uiEnv.sandbox.navigator = { userAgent: 'node-test' };
    uiEnv.sandbox.addEventListener = () => {};
    uiEnv.sandbox.setTimeout = () => 0;
    uiEnv.sandbox.clearTimeout = () => {};
    uiEnv.sandbox.URLSearchParams = URLSearchParams;
    vm.runInContext(UI_CODE, uiEnv.sandbox);
    const ui = uiEnv.sandbox.window.FootyUI;
    const meta = ui.getActiveGameMetadata();
    assert.strictEqual(meta.locale, 'pt', `Expected locale 'pt' on ${routePath}`);
    assert.strictEqual(
      meta.gameId,
      expectedGameId,
      `Expected gameId '${expectedGameId}' on ${routePath}`
    );
    assert.strictEqual(ui.getLocale(), 'pt', `Expected getLocale() === 'pt' on ${routePath}`);
    assert.strictEqual(ui.getLocalePrefix(), '/pt');
    assert.strictEqual(ui.stripLocalePrefix(routePath), routePath.replace(/^\/pt/, '') || '/');
    assert.strictEqual(ui.isSpanishLocale(), false);
  }

  // 11. footy-route-prefetch.js and footy-permalink.js resolve ../../games/ on /pt/games/*_p1.html
  {
    const prefetchCode = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );
    const permalinkCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
    const fetchedUrls = [];
    const doc = {
      readyState: 'complete',
      head: { appendChild() {} },
      createElement: () => ({ setAttribute() {} }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    };
    const sandbox = {
      URL,
      URLSearchParams,
      location: {
        pathname: '/pt/games/top_transfers_p1.html',
        search: '',
        hash: '',
        origin: 'https://playmaker.best',
        href: 'https://playmaker.best/pt/games/top_transfers_p1.html',
      },
      document: doc,
      navigator: { connection: { saveData: false, effectiveType: '4g' } },
      fetch: (url) => {
        fetchedUrls.push(String(url));
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ puzzles: {} }) });
      },
      setTimeout: () => 0,
      clearTimeout: () => {},
      addEventListener() {},
      console,
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(prefetchCode, sandbox);
    assert.ok(
      sandbox.window.__faRoutePrefetch &&
        sandbox.window.__faRoutePrefetch.url === '../../games/puzzles/top_transfers/p1.json',
      `footy-route-prefetch.js must prefetch ../../games/puzzles/top_transfers/p1.json on /pt/games/top_transfers_p1.html, got: ${sandbox.window.__faRoutePrefetch?.url}`
    );
    assert.ok(
      fetchedUrls.includes('../../games/puzzles/top_transfers/p1.json'),
      `Expected fetch for ../../games/puzzles/top_transfers/p1.json, got: ${JSON.stringify(fetchedUrls)}`
    );

    vm.runInContext(permalinkCode, sandbox);
    const parsed = sandbox.window.FootyUI.parsePermalinkRoute('/pt/games/top_transfers_p1.html');
    assert.strictEqual(parsed.gameId, 'top_transfers');
    assert.strictEqual(parsed.puzzleNum, 1);
    assert.strictEqual(
      sandbox.window.FootyUI.resolvePuzzleJsonUrl('top_transfers', 1),
      '../../games/puzzles/top_transfers/p1.json',
      'footy-permalink.js must resolve ../../games/ on /pt/games/*_p1.html'
    );
  }

  // 12. Engine/lobby binary locale-branch guardrails, lb_* parity, modal chunk isolation, and cross-locale leakage
  {
    // 12a. Zero binary isSpanishLocale() or isSpanish() checks in src/engines/*.js
    const enginesDir = path.join(ROOT, 'src', 'engines');
    const engineFiles = fs.readdirSync(enginesDir).filter((f) => f.endsWith('.js'));
    assert.ok(engineFiles.length >= 10, `Expected >= 10 engine files, got ${engineFiles.length}`);
    for (const file of engineFiles) {
      const code = fs.readFileSync(path.join(enginesDir, file), 'utf8');
      assert.strictEqual(
        /\b(?:isSpanishLocale|isSpanish)\s*\(/.test(code),
        false,
        `src/engines/${file} must not contain binary isSpanishLocale()/isSpanish() copy checks`
      );
    }

    // 12b. Zero binary isEs or isSpanish checks in games/footy-lobby.js
    const lobbyCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
    assert.strictEqual(
      /\bisEs\b|\bisSpanish\b/.test(lobbyCode),
      false,
      'games/footy-lobby.js must not contain binary isEs/isSpanish checks'
    );

    // 12c. All lb_* keys referenced via trLeaderboard/_t across lazy-utils/leaderboard/modal have EN/ES/PT parity,
    //      hydrate via footy-i18n-modals.<locale>.min.js, and NEVER enter footy-i18n-shell.<locale>.min.js
    const lbSourceFiles = [
      path.join(ROOT, 'src', 'footy-ui', 'js', 'lazy-utils.js'),
      path.join(ROOT, 'src', 'footy-ui', 'js', 'leaderboard.js'),
      path.join(ROOT, 'src', 'footy-ui', 'js', 'modal.js'),
    ];
    const lbReferencedKeys = new Set();
    const lbCallRe = /\b(?:trLeaderboard|_t|FootyI18n\.tr|tr)\s*\(\s*['"](lb_[a-zA-Z0-9_]+)['"]/g;
    for (const filePath of lbSourceFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      let m;
      while ((m = lbCallRe.exec(src)) !== null) {
        lbReferencedKeys.add(m[1]);
      }
    }
    assert.ok(
      lbReferencedKeys.size >= 100,
      `Expected >= 100 referenced lb_* keys, got ${lbReferencedKeys.size}`
    );

    const catalogs = Object.fromEntries(
      localeCodes.map((loc) => [
        loc,
        JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'i18n', `${loc}.json`), 'utf8')).runtime,
      ])
    );

    for (const key of lbReferencedKeys) {
      for (const loc of localeCodes) {
        assert.strictEqual(
          typeof catalogs[loc][key],
          'string',
          `data/i18n/${loc}.json missing runtime key "${key}"`
        );
        assert.ok(
          catalogs[loc][key].trim().length > 0,
          `data/i18n/${loc}.json has empty runtime key "${key}"`
        );
      }
    }

    const gameplayOnlyPrefixes = [
      'ab_',
      'cc_',
      'lu_',
      'mol_',
      'pc_',
      'pfc_',
      'pw_',
      'tat_',
      'td_',
      'tm_',
    ];
    for (const loc of localeCodes) {
      const p = loc === 'en' ? '/' : `/${loc}/`;
      const env = loadI18n(shellCodes[loc], p);
      const shellKeys = Object.keys(env.i18n.TRANSLATIONS[loc]);
      for (const key of shellKeys) {
        assert.strictEqual(
          key.startsWith('lb_'),
          false,
          `games/footy-i18n-shell.${loc}.min.js must not eagerly bundle leaderboard key "${key}"`
        );
        for (const pfx of gameplayOnlyPrefixes) {
          assert.strictEqual(
            key.startsWith(pfx),
            false,
            `games/footy-i18n-shell.${loc}.min.js must not eagerly bundle gameplay-only key "${key}"`
          );
        }
      }

      vm.runInContext(modalCodes[loc], env.sandbox);
      for (const key of lbReferencedKeys) {
        assert.strictEqual(
          env.i18n.t(key),
          catalogs[loc][key],
          `games/footy-i18n-modals.${loc}.min.js missing or mismatched leaderboard key "${key}"`
        );
      }
    }

    // 12d. Cross-locale negative leakage checks for leaderboard & engine PT-BR/EN/ES copy
    const ptLbLeakStrings = ['Classificação Diária', 'CLASSIFICAÇÃO GLOBAL DO ARCADE'];
    for (const s of ptLbLeakStrings) {
      assert.strictEqual(EN_CODE.includes(s), false, `PT string "${s}" leaked into EN bundle`);
      assert.strictEqual(ES_CODE.includes(s), false, `PT string "${s}" leaked into ES bundle`);
      assert.strictEqual(
        modalCodes.en.includes(s),
        false,
        `PT string "${s}" leaked into EN modal bundle`
      );
      assert.strictEqual(
        modalCodes.es.includes(s),
        false,
        `PT string "${s}" leaked into ES modal bundle`
      );
    }
    const nonPtLbLeakStrings = ['Daily Leaderboard', 'Clasificación Diaria'];
    for (const s of nonPtLbLeakStrings) {
      assert.strictEqual(PT_CODE.includes(s), false, `Non-PT string "${s}" leaked into PT bundle`);
      assert.strictEqual(
        modalCodes.pt.includes(s),
        false,
        `Non-PT string "${s}" leaked into PT modal bundle`
      );
    }

    // 13. Bare switchLanguage() deterministically cycles en -> es -> pt -> en and persists playmaker_lang
    for (const [label, code, startPath, expectedSeq] of [
      ['source (from en)', SRC_CODE, '/', ['es', 'pt', 'en']],
      ['source (from es)', SRC_CODE, '/es/', ['pt', 'en', 'es']],
      ['source (from pt)', SRC_CODE, '/pt/', ['en', 'es', 'pt']],
      ['en.min.js', EN_CODE, '/', ['es', 'pt', 'en']],
      ['es.min.js', ES_CODE, '/es/', ['pt', 'en', 'es']],
      ['pt.min.js', PT_CODE, '/pt/', ['en', 'es', 'pt']],
    ]) {
      const env = loadI18n(code, startPath);
      for (const expectedLang of expectedSeq) {
        env.i18n.switchLanguage();
        assert.strictEqual(
          env.i18n.getLang(),
          expectedLang,
          `${label}: bare switchLanguage() should cycle to ${expectedLang}`
        );
        assert.strictEqual(
          env.storage.playmaker_lang,
          expectedLang,
          `${label}: bare switchLanguage() should persist playmaker_lang=${expectedLang}`
        );
      }
    }

    // 14. FootyUI.getLocale() reads playmaker_lang first and falls back to legacy footy_lang
    const SHELL_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
    for (const [bundleLabel, bundleCode] of [
      ['games/footy-ui.js', UI_CODE],
      ['games/footy-shell.js', SHELL_CODE],
    ]) {
      const makeLocaleSandbox = (initialStorage) => {
        const store = Object.assign({}, initialStorage);
        const sb = {
          URL,
          URLSearchParams,
          Date,
          Math,
          JSON,
          console,
          setTimeout,
          clearTimeout,
          localStorage: {
            getItem: (k) => (k in store ? store[k] : null),
            setItem: (k, v) => {
              store[k] = String(v);
            },
            removeItem: (k) => {
              delete store[k];
            },
          },
          sessionStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
          },
          location: {
            pathname: '/',
            search: '',
            hash: '',
            hostname: 'playmaker.best',
            origin: 'https://playmaker.best',
            href: 'https://playmaker.best/',
            replace: () => {},
          },
          navigator: { userAgent: 'node-test', language: 'en-US' },
          document: {
            readyState: 'loading',
            documentElement: {
              lang: '',
              getAttribute: () => null,
              setAttribute: () => {},
              classList: { add: () => {}, remove: () => {}, contains: () => false },
            },
            head: { appendChild: () => {} },
            body: { appendChild: () => {} },
            addEventListener: () => {},
            querySelector: () => null,
            querySelectorAll: () => [],
            getElementById: () => null,
            createElement: () => ({
              setAttribute: () => {},
              getAttribute: () => null,
              appendChild: () => {},
              remove: () => {},
              querySelector: () => null,
              querySelectorAll: () => [],
              addEventListener: () => {},
              style: {},
              classList: { add: () => {}, remove: () => {}, contains: () => false },
            }),
          },
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => {},
          matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        };
        sb.window = sb;
        sb.self = sb;
        sb.globalThis = sb;
        vm.createContext(sb);
        vm.runInContext(bundleCode, sb);
        return sb.window.FootyUI;
      };

      assert.strictEqual(
        makeLocaleSandbox({ playmaker_lang: 'pt' }).getLocale(),
        'pt',
        `${bundleLabel}: getLocale() must return pt from playmaker_lang`
      );
      assert.strictEqual(
        makeLocaleSandbox({ playmaker_lang: 'pt-BR' }).getLocale(),
        'pt',
        `${bundleLabel}: getLocale() must normalize pt-BR from playmaker_lang to pt`
      );
      assert.strictEqual(
        makeLocaleSandbox({ playmaker_lang: 'en', footy_lang: 'es' }).getLocale(),
        'en',
        `${bundleLabel}: getLocale() must prefer playmaker_lang over legacy footy_lang`
      );
      assert.strictEqual(
        makeLocaleSandbox({ footy_lang: 'pt' }).getLocale(),
        'pt',
        `${bundleLabel}: getLocale() must fall back to legacy footy_lang when playmaker_lang is absent`
      );
      assert.strictEqual(
        makeLocaleSandbox({ footy_lang: 'es' }).getLocale(),
        'es',
        `${bundleLabel}: getLocale() must fall back to legacy footy_lang=es when playmaker_lang is absent`
      );
      assert.strictEqual(
        makeLocaleSandbox({}).getLocale(),
        'en',
        `${bundleLabel}: getLocale() must default to en when storage is empty`
      );
    }
    // 15. Static CI key-reference lint across all runtime UI modules in src/footy-ui/js/
    {
      const uiJsDir = path.join(ROOT, 'src', 'footy-ui', 'js');
      const uiFiles = fs
        .readdirSync(uiJsDir)
        .filter((f) => f.endsWith('.js'))
        .sort();
      const keyCallRe =
        /\b(?:uiT|_tKey|_scTr|_ocT|trLeaderboard)\s*\(\s*['"]([a-z][a-z0-9_]{1,60})['"]/g;
      const missingRefs = [];
      let scannedRefs = 0;
      for (const file of uiFiles) {
        const src = fs.readFileSync(path.join(uiJsDir, file), 'utf8');
        for (const m of src.matchAll(keyCallRe)) {
          scannedRefs++;
          const key = m[1];
          for (const loc of localeCodes) {
            if (typeof catalogs[loc][key] !== 'string' || !catalogs[loc][key].trim()) {
              missingRefs.push(`${file}: missing "${key}" in data/i18n/${loc}.json`);
            }
          }
        }
      }
      assert.ok(scannedRefs >= 300, `Expected >= 300 i18n key references, got ${scannedRefs}`);
      assert.deepStrictEqual(
        missingRefs,
        [],
        `Uncataloged runtime i18n keys found:\n  ${missingRefs.slice(0, 20).join('\n  ')}`
      );
    }

    // 16. Verify all 14 missing runtime keys + 3 Open Challenge error keys and core vs modal split placement
    {
      const modalOnlyMilestoneKeys = [
        'm_s',
        'm_w',
        'm_sw',
        'm_swn',
        'm_p',
        'm_ex',
        'm_eb',
        'm_sb',
        'clean_sheet_badge',
        'modal_time_label',
      ];
      const eagerGameplayKeys = [
        'searching',
        'share_success_toast',
        'copied_btn',
        'oc_btn_aria',
        'oc_copy_failed',
        'oc_create_failed',
        'oc_submit_unsynced',
      ];
      const coreBundles = { en: EN_CODE, es: ES_CODE, pt: PT_CODE };
      for (const loc of localeCodes) {
        const pathname =
          loc === 'en' ? '/games/top_transfers.html' : `/${loc}/games/top_transfers.html`;
        const env = loadI18n(coreBundles[loc], pathname);
        const dict = env.i18n.TRANSLATIONS[loc];
        for (const k of eagerGameplayKeys) {
          assert.strictEqual(
            dict[k],
            catalogs[loc][k],
            `games/footy-i18n.${loc}.min.js must eagerly include "${k}"`
          );
        }
        for (const k of modalOnlyMilestoneKeys) {
          assert.strictEqual(
            dict[k],
            undefined,
            `games/footy-i18n.${loc}.min.js must keep modal-only key "${k}" out of core bundle`
          );
        }
        vm.runInContext(modalCodes[loc], env.sandbox);
        for (const k of modalOnlyMilestoneKeys) {
          assert.strictEqual(
            dict[k],
            catalogs[loc][k],
            `games/footy-i18n-modals.${loc}.min.js must hydrate "${k}"`
          );
        }
        if (loc !== 'en') {
          for (const k of [
            'm_eb',
            'm_sb',
            'm_s',
            'searching',
            'share_success_toast',
            'oc_copy_failed',
          ]) {
            assert.notStrictEqual(
              catalogs[loc][k],
              catalogs.en[k],
              `${loc} translation for "${k}" must not leak English`
            );
          }
        }
      }

      // 16b. Guardrail: all 79 offloaded modal-only keys (var_*, a11y_var_*, shortcuts_*, rarity_*, modal_*, streak_*)
      // must live exclusively in footy-i18n-modals.<locale>.min.js while eager VAR badge & shortcuts footer keys stay in core.
      const eagerVarAndShortcutsKeys = [
        'var_check_btn',
        'var_check_for_aria',
        'var_end_btn',
        'var_left_badge',
        'var_review',
        'a11y_var_available',
        'a11y_var_final',
        'shortcuts_footer_prefix',
        'shortcuts_footer_suffix',
        'shortcuts_footer_aria',
      ];
      const eagerVarAndShortcutsSet = new Set(eagerVarAndShortcutsKeys);
      const offloadedModalKeys = [
        ...Object.keys(catalogs.en).filter(
          (k) =>
            (k.startsWith('var_') || k.startsWith('a11y_var_') || k.startsWith('shortcuts_')) &&
            !eagerVarAndShortcutsSet.has(k)
        ),
        'modal_back_to_hub_cta',
        'modal_share_daily_scorecard_btn',
        'rarity_breakdown_caption',
        'rarity_breakdown_region',
        'rarity_breakdown_toggle',
        'rarity_col_pick',
        'rarity_col_popular',
        'rarity_col_rarest',
        'rarity_est',
        'rarity_missed_label',
        'rarity_rarest_pick',
        'rarity_score',
        'rarity_share_line',
        'rarity_status_estimated',
        'rarity_status_live',
        'rarity_status_live_generic',
        'rarity_tooltip',
        'rarity_tooltip_live',
        'streak_freezes_label',
        'streak_modal_repair_cta',
        'streak_modal_repair_prompt',
        'streak_modal_repair_prompt_one',
        'streak_repaired_msg',
      ];
      assert.strictEqual(
        offloadedModalKeys.length,
        79,
        `Expected 79 offloaded modal-only keys, got ${offloadedModalKeys.length}`
      );
      for (const loc of localeCodes) {
        const pathname =
          loc === 'en' ? '/games/top_transfers.html' : `/${loc}/games/top_transfers.html`;
        const env = loadI18n(coreBundles[loc], pathname);
        const dict = env.i18n.TRANSLATIONS[loc];
        for (const k of eagerVarAndShortcutsKeys) {
          assert.strictEqual(
            dict[k],
            catalogs[loc][k],
            `games/footy-i18n.${loc}.min.js must keep eager key "${k}"`
          );
        }
        for (const k of offloadedModalKeys) {
          assert.strictEqual(
            dict[k],
            undefined,
            `games/footy-i18n.${loc}.min.js must exclude offloaded modal key "${k}"`
          );
        }
        vm.runInContext(modalCodes[loc], env.sandbox);
        for (const k of offloadedModalKeys) {
          assert.strictEqual(
            dict[k],
            catalogs[loc][k],
            `games/footy-i18n-modals.${loc}.min.js must hydrate offloaded modal key "${k}"`
          );
        }
      }
    }

    // 17. Gameplay modal.js lazy modal i18n chunk hydration (online, offline cache hit, offline cache miss)
    // 18. Verify 3-way en/es/pt resolution across all 6 migrated fallback helpers
    (async () => {
      const modalSrc = fs.readFileSync(
        path.join(ROOT, 'src', 'footy-ui', 'js', 'modal.js'),
        'utf8'
      );
      assert.ok(
        modalSrc.includes('ensureModalI18n') && modalSrc.includes('i18n-modals.'),
        'src/footy-ui/js/modal.js must lazily load footy-i18n-modals.<locale>.min.js'
      );
      assert.ok(
        modalSrc.includes('caches?.match'),
        'src/footy-ui/js/modal.js must check caches.match() before injecting modal i18n script offline'
      );
      const runGameplayModalHydration = async ({ online, cacheHit }) => {
        const injected = [];
        const cacheChecks = [];
        const env = loadI18n(PT_CODE, '/pt/games/top_transfers.html');
        const sb = env.sandbox;
        sb.document.readyState = 'loading';
        sb.document.documentElement = { lang: 'pt-BR', style: { setProperty() {} } };
        sb.document.querySelector = (sel) =>
          sel === 'script[src*="footy-i18n."]'
            ? { getAttribute: () => '../../games/footy-i18n.pt.min.js?v=194' }
            : null;
        sb.document.head = {
          appendChild(el) {
            injected.push(el.src);
            vm.runInContext(PT_MODALS_CODE, sb);
            el.onload?.();
          },
        };
        sb.document.body = { appendChild() {}, classList: { add() {}, remove() {} } };
        sb.document.getElementById = () => null;
        sb.document.createElement = () => ({
          style: {},
          setAttribute() {},
          getAttribute: () => null,
          appendChild() {},
          remove() {},
          addEventListener() {},
          querySelector: () => null,
          querySelectorAll: () => [],
          classList: { add() {}, remove() {} },
        });
        sb.HTMLScriptElement = function HTMLScriptElement() {};
        sb.navigator = { userAgent: 'node-test', onLine: online };
        sb.caches = {
          async match(req) {
            cacheChecks.push(req);
            return cacheHit ? { status: 200 } : undefined;
          },
        };
        sb.sessionStorage = sb.localStorage;
        sb.addEventListener = () => {};
        sb.setTimeout = setTimeout;
        sb.clearTimeout = clearTimeout;
        sb.URLSearchParams = URLSearchParams;
        vm.runInContext(UI_CODE, sb);
        const modal = new sb.window.FootyUI.FootyModal({ modalId: 'result-modal' });
        await modal.show({ won: true, score: 5, maxScore: 5, skipConfetti: true, track: false });
        return { injected, cacheChecks, dict: sb.window.FootyI18n.TRANSLATIONS.pt };
      };

      const onlineRes = await runGameplayModalHydration({ online: true, cacheHit: false });
      assert.deepStrictEqual(onlineRes.injected, ['../../games/footy-i18n-modals.pt.min.js?v=194']);
      assert.strictEqual(onlineRes.dict.m_eb, 'MARCO DESBLOQUEADO');

      const offlineHit = await runGameplayModalHydration({ online: false, cacheHit: true });
      assert.deepStrictEqual(offlineHit.cacheChecks, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.deepStrictEqual(offlineHit.injected, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.strictEqual(offlineHit.dict.m_eb, 'MARCO DESBLOQUEADO');

      const offlineMiss = await runGameplayModalHydration({ online: false, cacheHit: false });
      assert.deepStrictEqual(offlineMiss.cacheChecks, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.deepStrictEqual(offlineMiss.injected, []);
      assert.strictEqual(offlineMiss.dict.m_eb, undefined);

      // 17b. VAR startVarReview lazy modal i18n chunk hydration (online, offline cache hit, offline cache miss)
      const runVarModalHydration = async ({ online, cacheHit }) => {
        const injected = [];
        const cacheChecks = [];
        const appendedCards = [];
        const env = loadI18n(PT_CODE, '/pt/games/top_transfers.html');
        const sb = env.sandbox;
        sb.document.readyState = 'loading';
        sb.document.documentElement = { lang: 'pt-BR', style: { setProperty() {} } };
        sb.document.querySelector = (sel) =>
          sel === 'script[src*="footy-i18n."]'
            ? { getAttribute: () => '../../games/footy-i18n.pt.min.js?v=194' }
            : null;
        sb.document.querySelectorAll = () => [];
        sb.document.head = {
          appendChild(el) {
            injected.push(el.src);
            vm.runInContext(PT_MODALS_CODE, sb);
            el.onload?.();
            return el;
          },
        };
        const makeEl = (tag) => ({
          tagName: String(tag || 'div').toUpperCase(),
          style: {},
          dataset: {},
          innerHTML: '',
          textContent: '',
          children: [],
          setAttribute() {},
          getAttribute: () => null,
          hasAttribute: () => false,
          appendChild(c) {
            this.children.push(c);
            return c;
          },
          remove() {},
          addEventListener() {},
          querySelector: () => null,
          querySelectorAll: () => [],
          classList: { add() {}, remove() {}, contains: () => false },
        });
        sb.document.body = {
          appendChild(el) {
            appendedCards.push(el);
            return el;
          },
          classList: { add() {}, remove() {} },
        };
        sb.document.getElementById = () => null;
        sb.document.createElement = makeEl;
        sb.HTMLScriptElement = function HTMLScriptElement() {};
        sb.navigator = { userAgent: 'node-test', onLine: online };
        sb.caches = {
          async match(req) {
            cacheChecks.push(req);
            return cacheHit ? { status: 200 } : undefined;
          },
        };
        sb.sessionStorage = sb.localStorage;
        sb.addEventListener = () => {};
        sb.removeEventListener = () => {};
        sb.setTimeout = () => 1;
        sb.clearTimeout = () => {};
        sb.setInterval = () => 1;
        sb.clearInterval = () => {};
        sb.URLSearchParams = URLSearchParams;
        sb.fetch = async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ accepted: false, reason: 'Decisão mantida' }),
        });
        vm.runInContext(UI_CODE, sb);
        await sb.window.FootyUI.startVarReview({
          guess: 'Neymar',
          gameId: 'top_transfers',
          puzzleNum: 1,
        });
        const varBackdrop = appendedCards.find((el) =>
          String(el.className || '').includes('fa-var-modal-backdrop')
        );
        const modalHtml = varBackdrop?.children?.[0]?.innerHTML || '';
        return {
          injected,
          cacheChecks,
          modalOpened: Boolean(varBackdrop),
          modalHtml,
          dict: sb.window.FootyI18n.TRANSLATIONS.pt,
        };
      };

      const varOnline = await runVarModalHydration({ online: true, cacheHit: false });
      assert.deepStrictEqual(varOnline.injected, ['../../games/footy-i18n-modals.pt.min.js?v=194']);
      assert.strictEqual(varOnline.modalOpened, true);
      assert.strictEqual(varOnline.dict.var_official_review, catalogs.pt.var_official_review);
      assert.ok(
        varOnline.modalHtml.includes(catalogs.pt.var_official_review),
        'VAR modal must render localized var_official_review after online hydration'
      );

      const varOfflineHit = await runVarModalHydration({ online: false, cacheHit: true });
      assert.deepStrictEqual(varOfflineHit.cacheChecks, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.deepStrictEqual(varOfflineHit.injected, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.strictEqual(varOfflineHit.modalOpened, true);
      assert.strictEqual(varOfflineHit.dict.var_official_review, catalogs.pt.var_official_review);
      assert.ok(
        varOfflineHit.modalHtml.includes(catalogs.pt.var_official_review),
        'VAR modal must render localized var_official_review after offline cache hit'
      );

      const varOfflineMiss = await runVarModalHydration({ online: false, cacheHit: false });
      assert.deepStrictEqual(varOfflineMiss.cacheChecks, [
        '../../games/footy-i18n-modals.pt.min.js?v=194',
      ]);
      assert.deepStrictEqual(varOfflineMiss.injected, []);
      assert.strictEqual(varOfflineMiss.modalOpened, true);
      assert.strictEqual(varOfflineMiss.dict.var_official_review, undefined);

      // 17c. FootyShortcuts.openModal lazy modal i18n chunk hydration (online, offline cache hit, offline cache miss)
      const runShortcutsModalHydration = async ({ online, cacheHit }) => {
        const injected = [];
        const cacheChecks = [];
        const byId = new Map();
        const env = loadI18n(ES_CODE, '/es/games/top_transfers.html');
        const sb = env.sandbox;
        sb.document.readyState = 'loading';
        sb.document.documentElement = { lang: 'es', style: { setProperty() {} } };
        sb.document.querySelector = (sel) =>
          sel === 'script[src*="footy-i18n."]'
            ? { getAttribute: () => '../../games/footy-i18n.es.min.js?v=194' }
            : null;
        sb.document.querySelectorAll = () => [];
        sb.document.head = {
          appendChild(el) {
            injected.push(el.src);
            vm.runInContext(ES_MODALS_CODE, sb);
            el.onload?.();
            return el;
          },
        };
        const makeClassList = (initial = '') => {
          const set = new Set(String(initial).split(/\s+/).filter(Boolean));
          return {
            add: (...c) => c.forEach((x) => x && set.add(x)),
            remove: (...c) => c.forEach((x) => set.delete(x)),
            contains: (x) => set.has(x),
          };
        };
        const makeEl = (tag) => {
          let _id = '';
          let _cls = '';
          const el = {
            tagName: String(tag || 'div').toUpperCase(),
            style: {},
            dataset: {},
            innerHTML: '',
            textContent: '',
            children: [],
            get id() {
              return _id;
            },
            set id(v) {
              _id = String(v || '');
              if (_id) byId.set(_id, el);
            },
            get className() {
              return _cls;
            },
            set className(v) {
              _cls = String(v || '');
              el.classList = makeClassList(_cls);
            },
            classList: makeClassList(''),
            setAttribute() {},
            getAttribute: () => null,
            hasAttribute: () => false,
            appendChild(c) {
              this.children.push(c);
              return c;
            },
            remove() {},
            addEventListener() {},
            querySelector: () => null,
            querySelectorAll: () => [],
            contains: () => false,
          };
          return el;
        };
        sb.document.body = {
          appendChild(el) {
            if (el.id) byId.set(el.id, el);
            return el;
          },
          classList: makeClassList(''),
        };
        sb.document.getElementById = (id) => byId.get(id) || null;
        sb.document.createElement = makeEl;
        sb.HTMLScriptElement = function HTMLScriptElement() {};
        sb.navigator = { userAgent: 'node-test', onLine: online };
        sb.caches = {
          async match(req) {
            cacheChecks.push(req);
            return cacheHit ? { status: 200 } : undefined;
          },
        };
        sb.sessionStorage = sb.localStorage;
        sb.addEventListener = () => {};
        sb.removeEventListener = () => {};
        sb.setTimeout = setTimeout;
        sb.clearTimeout = clearTimeout;
        sb.URLSearchParams = URLSearchParams;
        vm.runInContext(UI_CODE, sb);
        const opened = sb.window.FootyUI.FootyShortcuts.openModal();
        await new Promise((r) => setTimeout(r, 10));
        const modal = byId.get('fa-shortcuts-modal');
        return {
          opened,
          isOpen: sb.window.FootyUI.FootyShortcuts.isModalOpen(),
          injected,
          cacheChecks,
          modalHtml: modal?.innerHTML || '',
          dict: sb.window.FootyI18n.TRANSLATIONS.es,
        };
      };

      const scOnline = await runShortcutsModalHydration({ online: true, cacheHit: false });
      assert.strictEqual(scOnline.opened, true);
      assert.strictEqual(scOnline.isOpen, true);
      assert.deepStrictEqual(scOnline.injected, ['../../games/footy-i18n-modals.es.min.js?v=194']);
      assert.strictEqual(scOnline.dict.shortcuts_title, catalogs.es.shortcuts_title);
      assert.ok(
        scOnline.modalHtml.includes(catalogs.es.shortcuts_title) &&
          scOnline.modalHtml.includes(catalogs.es.shortcuts_action_close),
        'Shortcuts modal must re-render localized ES copy after online hydration'
      );

      const scOfflineHit = await runShortcutsModalHydration({ online: false, cacheHit: true });
      assert.strictEqual(scOfflineHit.opened, true);
      assert.strictEqual(scOfflineHit.isOpen, true);
      assert.deepStrictEqual(scOfflineHit.cacheChecks, [
        '../../games/footy-i18n-modals.es.min.js?v=194',
      ]);
      assert.deepStrictEqual(scOfflineHit.injected, [
        '../../games/footy-i18n-modals.es.min.js?v=194',
      ]);
      assert.strictEqual(scOfflineHit.dict.shortcuts_title, catalogs.es.shortcuts_title);
      assert.ok(
        scOfflineHit.modalHtml.includes(catalogs.es.shortcuts_title),
        'Shortcuts modal must render localized ES copy after offline cache hit'
      );

      const scOfflineMiss = await runShortcutsModalHydration({ online: false, cacheHit: false });
      assert.strictEqual(scOfflineMiss.opened, true);
      assert.strictEqual(scOfflineMiss.isOpen, true);
      assert.deepStrictEqual(scOfflineMiss.cacheChecks, [
        '../../games/footy-i18n-modals.es.min.js?v=194',
      ]);
      assert.deepStrictEqual(scOfflineMiss.injected, []);
      assert.strictEqual(scOfflineMiss.dict.shortcuts_title, undefined);

      // 18a. daily-progress.js resolves game.name_pt for all 12 games in games.json
      const gamesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
      const makeUiSandboxNoI18n = (pathname) => {
        const store = {};
        const announced = [];
        const toasts = [];
        const sb = {
          URL,
          URLSearchParams,
          Date,
          Math,
          JSON,
          console,
          setTimeout: (fn) => {
            if (typeof fn === 'function') fn();
            return 0;
          },
          clearTimeout: () => {},
          localStorage: {
            getItem: (k) => (k in store ? store[k] : null),
            setItem: (k, v) => {
              store[k] = String(v);
            },
            removeItem: (k) => {
              delete store[k];
            },
          },
          sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          location: {
            pathname,
            search: '',
            hash: '',
            hostname: 'playmaker.best',
            origin: 'https://playmaker.best',
            href: 'https://playmaker.best' + pathname,
          },
          navigator: { userAgent: 'node-test', language: 'pt-BR' },
          document: {
            readyState: 'loading',
            documentElement: {
              lang: pathname.startsWith('/pt') ? 'pt-BR' : pathname.startsWith('/es') ? 'es' : 'en',
              getAttribute: () => null,
              setAttribute() {},
              classList: { add() {}, remove() {}, contains: () => false },
            },
            head: { appendChild() {} },
            body: {
              appendChild(el) {
                if (el && el.id && el.id.includes('a11y')) announced.push(el);
              },
              classList: { add() {}, remove() {} },
            },
            addEventListener() {},
            querySelector: () => null,
            querySelectorAll: () => [],
            getElementById: () => null,
            createElement: () => ({
              setAttribute() {},
              getAttribute: () => null,
              appendChild() {},
              remove() {},
              querySelector: () => null,
              querySelectorAll: () => [],
              addEventListener() {},
              style: {},
              textContent: '',
              classList: { add() {}, remove() {}, contains: () => false },
            }),
          },
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {},
          matchMedia: () => ({ matches: false, addEventListener() {} }),
        };
        sb.window = sb.self = sb.globalThis = sb;
        vm.createContext(sb);
        vm.runInContext(UI_CODE, sb);
        sb.window.FootyUI.toast = (msg, type) => toasts.push({ msg, type });
        return { sb, ui: sb.window.FootyUI, toasts };
      };

      for (const [loc, pathname, field] of [
        ['en', '/', 'name'],
        ['es', '/es/', 'name_es'],
        ['pt', '/pt/', 'name_pt'],
      ]) {
        const { ui } = makeUiSandboxNoI18n(pathname);
        const snap = ui.FootyDailyProgress.getSnapshot({ games: gamesJson, lang: loc });
        assert.strictEqual(snap.games.length, gamesJson.length);
        for (const g of gamesJson) {
          const entry = snap.games.find((x) => x.id === g.id);
          assert.strictEqual(
            entry.title,
            g[field],
            `daily-progress.js (${loc}) must resolve ${field} for ${g.id}`
          );
        }
      }

      // 18b. accessibility.js 3-way fallback without FootyI18n
      for (const [pathname, expectedHint, expectedStep, expectedPlayer] of [
        ['/', 'Hint revealed: Real Madrid', 'Step revealed: Step 2', 'Player revealed: Pelé'],
        ['/es/', 'Pista revelada: Real Madrid', 'Paso revelado: Step 2', 'Jugador revelado: Pelé'],
        ['/pt/', 'Dica revelada: Real Madrid', 'Passo revelado: Step 2', 'Jogador revelado: Pelé'],
      ]) {
        const { ui } = makeUiSandboxNoI18n(pathname);
        assert.strictEqual(ui.announceHint('Real Madrid'), expectedHint);
        assert.strictEqual(ui.announceReveal('Step 2', { type: 'step' }), expectedStep);
        assert.strictEqual(ui.announceReveal('Pelé'), expectedPlayer);
      }

      // 18c. daily-scorecard-share.js 3-way PNG toast fallback without FootyI18n
      for (const [loc, pathname, expectedOk, expectedErr] of [
        ['en', '/', 'PNG saved!', 'PNG error.'],
        ['es', '/es/', '¡PNG listo!', 'Error PNG.'],
        ['pt', '/pt/', 'PNG salvo!', 'Erro ao gerar PNG.'],
      ]) {
        const { ui, toasts } = makeUiSandboxNoI18n(pathname);
        await ui.shareDailyScorecardImage({
          lang: loc,
          loadRenderer: () => ({
            renderAndShareDailyScorecard: async () => ({ method: 'download', downloaded: true }),
          }),
        });
        assert.strictEqual(toasts[0]?.msg, expectedOk, `daily-scorecard-share ok toast (${loc})`);
        await ui.shareDailyScorecardImage({
          lang: loc,
          loadRenderer: () => ({
            renderAndShareDailyScorecard: async () => ({ method: 'download', downloaded: false }),
          }),
        });
        assert.strictEqual(toasts[1]?.msg, expectedErr, `daily-scorecard-share err toast (${loc})`);
      }

      // 18d. lazy-utils.js trLeaderboard 3-way fallback without FootyI18n
      const lazyUtilsSrc = fs.readFileSync(
        path.join(ROOT, 'src', 'footy-ui', 'js', 'lazy-utils.js'),
        'utf8'
      );
      assert.ok(
        lazyUtilsSrc.includes("resolvedLang === 'pt'"),
        'src/footy-ui/js/lazy-utils.js trLeaderboard must resolve PT fallbacks'
      );

      // 18e. challenge.js _ocT 3-way fallback without FootyI18n
      const challengeSrc = fs.readFileSync(
        path.join(ROOT, 'src', 'footy-ui', 'js', 'challenge.js'),
        'utf8'
      );
      assert.ok(
        challengeSrc.includes("lang === 'pt' ? pt || en"),
        'src/footy-ui/js/challenge.js _ocT must resolve 3-way en/es/pt fallbacks'
      );

      // 18f. games/footy-permalink.js _getNavVisibleLabel 3-way fallback
      const permalinkSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
      assert.ok(
        permalinkSrc.includes("lang === 'pt'") && permalinkSrc.includes("'Próx.'"),
        'games/footy-permalink.js _getNavVisibleLabel must resolve PT Próx./Ant. fallbacks'
      );

      console.log(
        `[test_i18n_locale_bundles] PASS — EN: ${enRaw} B raw (${enGz9} B gz9), ES: ${esRaw} B raw (${esGz9} B gz9), PT: ${ptRaw} B raw (${ptGz9} B gz9)`
      );
    })().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  }
}
