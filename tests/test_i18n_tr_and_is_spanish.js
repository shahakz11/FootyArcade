'use strict';

/**
 * Unit tests for FootyI18n.isSpanish() and FootyI18n.tr(key, fallback, params, langOverride),
 * top10 engine missing-key fallback behavior, and aligned locale detection in
 * footy-league-mode.js and footy-permalink.js.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const I18N_EN_MIN = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.en.min.js'), 'utf8');
const I18N_ES_MIN = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.es.min.js'), 'utf8');
const TOP10_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const LEAGUE_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');
const LEAGUE_HUB_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-hub.js'), 'utf8');
const PERMALINK_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');

function loadI18n(code, { pathname = '/', docLang = 'en' } = {}) {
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
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best' + pathname,
    },
    document: {
      readyState: 'complete',
      documentElement: { lang: docLang },
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { i18n: sandbox.window.FootyI18n, sandbox };
}

console.log('▶ Running FootyI18n.tr & FootyI18n.isSpanish Unit Tests...');

// 1. FootyI18n.isSpanish() across source, EN bundle, and ES bundle
for (const [label, code] of [
  ['source', I18N_SRC],
  ['en.min', I18N_EN_MIN],
  ['es.min', I18N_ES_MIN],
]) {
  const { i18n: enDefault } = loadI18n(code, {
    pathname: '/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(enDefault.isSpanish(), false, `${label}: EN page should return false`);

  enDefault.setLang('es');
  assert.strictEqual(enDefault.isSpanish(), true, `${label}: setLang('es') should return true`);
  enDefault.setLang('en');
  assert.strictEqual(enDefault.isSpanish(), false, `${label}: setLang('en') should return false`);

  const { i18n: byDocLang } = loadI18n(code, {
    pathname: '/games/top_scorers.html',
    docLang: 'es',
  });
  assert.strictEqual(byDocLang.isSpanish(), true, `${label}: html[lang="es"] should return true`);

  const { i18n: byPath } = loadI18n(code, {
    pathname: '/es/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(byPath.isSpanish(), true, `${label}: /es/ pathname should return true`);

  const { i18n: byNestedPath } = loadI18n(code, {
    pathname: '/preview/es/games/top_scorers.html',
    docLang: 'en',
  });
  assert.strictEqual(
    byNestedPath.isSpanish(),
    true,
    `${label}: nested /es/ pathname should return true`
  );
}
console.log('  ✓ FootyI18n.isSpanish() detects getLang, documentElement.lang, and /es/ pathname');

// 2. FootyI18n.tr(key, fallback, params, langOverride)
{
  const { i18n } = loadI18n(I18N_SRC, { pathname: '/', docLang: 'en' });

  // Known key in EN and ES via langOverride
  assert.strictEqual(i18n.tr('game_top_transfers', 'Fallback'), 'Top Transfers');
  assert.strictEqual(i18n.tr('game_top_transfers', 'Fallback', null, 'es'), 'Top Fichajes');

  // Known key with interpolation params
  assert.strictEqual(
    i18n.tr('rarity_share_line', 'Fallback {score}', { score: 42, tier: 'Unicorn' }),
    i18n.t('rarity_share_line', { score: 42, tier: 'Unicorn' })
  );

  // Missing key returns fallback instead of raw key
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', 'Clean Fallback'), 'Clean Fallback');

  // Missing key interpolates {param} placeholders on fallback string
  assert.strictEqual(
    i18n.tr('nonexistent_key_xyz', 'Found {score} of {total} players!', { score: 7, total: 10 }),
    'Found 7 of 10 players!'
  );

  // Missing key with explicit empty string fallback returns ''
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', ''), '');

  // Missing key with null/undefined fallback falls back to key
  assert.strictEqual(i18n.tr('nonexistent_key_xyz'), 'nonexistent_key_xyz');
  assert.strictEqual(i18n.tr('nonexistent_key_xyz', null), 'nonexistent_key_xyz');

  // Backward-compatible FootyI18n.t(key, params, langOverride) still works identically
  assert.strictEqual(i18n.t('game_top_transfers', {}, 'es'), 'Top Fichajes');
  assert.strictEqual(i18n.t('nonexistent_key_xyz', 'Legacy Fallback'), 'Legacy Fallback');
  assert.strictEqual(i18n.t('nonexistent_key_xyz', { n: 1 }), 'nonexistent_key_xyz');
}
console.log(
  '  ✓ FootyI18n.tr() resolves keys, interpolates fallbacks, and preserves FootyI18n.t()'
);

// 3. games/footy-top10-engine.js returns fallback text (not raw key) when key is missing from TRANSLATIONS
{
  const elements = {};
  const makeEl = (id) => {
    const el = {
      id,
      textContent: '',
      innerHTML: '',
      value: '',
      style: {},
      classList: { add() {}, remove() {}, contains: () => true },
      addEventListener() {},
      appendChild() {},
      querySelectorAll: () => [],
    };
    elements[id] = el;
    return el;
  };
  [
    'puzzle-badge',
    'target-name',
    'total-rows-counter',
    'score-counter',
    'guess-input',
    'autocomplete-list',
    'give-up-btn',
    'table-body',
  ].forEach(makeEl);

  const storage = {};
  const sandbox = {
    console,
    URL,
    setTimeout: () => 1,
    clearTimeout: () => {},
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    location: { pathname: '/games/top_transfers.html', search: '', hash: '' },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en' },
      addEventListener() {},
      getElementById: (id) => elements[id] || makeEl(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
    },
    FootyUI: new Proxy(
      {
        isSpanishLocale: () => false,
        normalizeStr: (s) => String(s || '').toLowerCase(),
        createVarLifecycle: () => null,
        buildBackInTimeLinks: () => [],
        FootyWrongGuesses: function () {
          this.add = () => {};
          this.has = () => false;
          this.getAll = () => [];
          this.restore = () => {};
        },
        FootyDropdown: function () {
          this.clearSelection = () => {};
          this.selectHighlightedOrTop = () => {};
          this.getSelected = () => null;
        },
        FootyLives: function () {
          this.get = () => 5;
          this.set = () => {};
          this.lose = () => {};
          this.isDead = () => false;
        },
        FootyModal: function () {
          this.show = () => {};
        },
        FootyStorage: function () {
          this.getInProgress = () => null;
          this.saveInProgress = () => {};
          this.clearInProgress = () => {};
          this.getPuzzleResult = () => null;
          this.getStats = () => ({ streak: 0, maxStreak: 0, played: 0, won: 0 });
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => {};
        },
      }
    ),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_SRC, sandbox);

  // Delete puzzle_badge_current from TRANSLATIONS to verify missing-key fallback
  delete sandbox.window.FootyI18n.TRANSLATIONS.en.puzzle_badge_current;
  delete sandbox.window.FootyI18n.TRANSLATIONS.es.puzzle_badge_current;

  vm.runInContext(
    fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
    sandbox
  );
  vm.runInContext(TOP10_SRC, sandbox);
  sandbox.window.FootyTop10.init({
    gameId: 'top_transfers',
    accentHex: '#39ff14',
    initialLives: 5,
    dataKey: 'transfers',
    puzzleNum: 42,
    puzzleId: 42,
    isBackInTime: false,
    allPlayers: [],
    getGameData: () => ({ name: 'Arsenal', transfers: [] }),
    renderRow: () => makeEl('tr'),
  });

  assert.strictEqual(
    elements['puzzle-badge'].textContent,
    'PUZZLE #42',
    'footy-top10-engine.js must render fallback text instead of raw key when key is missing'
  );
}
console.log('  ✓ games/footy-top10-engine.js returns fallback text when key is missing');

// 4. footy-league-mode.js and footy-permalink.js both delegate to FootyI18n.isSpanish()
{
  assert.ok(
    !LEAGUE_SRC.includes('function isSpanish('),
    'footy-league-mode.js must not define a local isSpanish() function'
  );
  assert.ok(
    !LEAGUE_HUB_SRC.includes('function isSpanish('),
    'footy-league-hub.js must not define a local isSpanish() function'
  );
  assert.ok(
    !PERMALINK_SRC.includes('function isSpanish('),
    'footy-permalink.js must not define a local isSpanish() function'
  );
  assert.ok(
    LEAGUE_SRC.includes('FootyI18n.getLang()'),
    'footy-league-mode.js must call FootyI18n.getLang()'
  );
  assert.ok(
    LEAGUE_HUB_SRC.includes('FootyI18n.isSpanish()') ||
      LEAGUE_HUB_SRC.includes('FootyI18n.getLang()'),
    'footy-league-hub.js must call FootyI18n.isSpanish() or FootyI18n.getLang()'
  );
  assert.ok(
    PERMALINK_SRC.includes('FootyI18n.getLang()'),
    'footy-permalink.js must call FootyI18n.getLang()'
  );
}
console.log('  ✓ footy-league-mode.js and footy-permalink.js delegate to FootyI18n.isSpanish()');

// 5. Singular _one vs plural rendering across en, es, pt for days, matches, and streak titles
{
  const pluralCases = [
    {
      key: 'bit_days',
      vars1: { d: 1 },
      vars2: { d: 2 },
      en: ['1 day ago', '2 days ago'],
      es: ['Hace 1 día', 'Hace 2 días'],
      pt: ['Há 1 dia', 'Há 2 dias'],
    },
    {
      key: 'teammates_matches_together',
      vars1: { count: 1 },
      vars2: { count: 2 },
      en: ['1 match together', '2 matches together'],
      es: ['1 partido juntos', '2 partidos juntos'],
      pt: ['1 jogo juntos', '2 jogos juntos'],
    },
    {
      key: 'pw_matches_together_toast',
      vars1: { name: 'Neymar', count: 1 },
      vars2: { name: 'Neymar', count: 2 },
      en: ['💡 Neymar played 1 match together!', '💡 Neymar played 2 matches together!'],
      es: ['💡 ¡Neymar jugó 1 partido juntos!', '💡 ¡Neymar jugó 2 partidos juntos!'],
      pt: ['💡 Neymar jogou 1 partida junto!', '💡 Neymar jogou 2 partidas junto!'],
    },
    {
      key: 'streak_risk_title',
      vars1: { count: 1 },
      vars2: { count: 2 },
      en: ['Your 1-day Played Streak is at risk!', 'Your 2-day Played Streak is at risk!'],
      es: [
        '¡Tu Racha Jugada de 1 día está en riesgo!',
        '¡Tu Racha Jugada de 2 días está en riesgo!',
      ],
      pt: ['Sua sequência de 1 dia está em risco!', 'Sua sequência de 2 dias está em risco!'],
    },
    {
      key: 'streak_comeback_freeze_title',
      vars1: { count: 1 },
      vars2: { count: 2 },
      en: ['Your 1-day Played Streak is protected!', 'Your 2-day Played Streak is protected!'],
      es: [
        '¡Tu Racha Jugada de 1 día está protegida!',
        '¡Tu Racha Jugada de 2 días está protegida!',
      ],
      pt: ['Sua sequência de 1 dia está protegida!', 'Sua sequência de 2 dias está protegida!'],
    },
    {
      key: 'streak_comeback_repair_title',
      vars1: { count: 1 },
      vars2: { count: 2 },
      en: [
        'Your 1-day Played Streak can be repaired!',
        'Your 2-day Played Streak can be repaired!',
      ],
      es: [
        '¡Tu Racha Jugada de 1 día se puede reparar!',
        '¡Tu Racha Jugada de 2 días se puede reparar!',
      ],
      pt: [
        'Sua sequência de 1 dia pode ser recuperada!',
        'Sua sequência de 2 dias pode ser recuperada!',
      ],
    },
    {
      key: 'streak_modal_repair_prompt',
      vars1: { count: 1 },
      vars2: { count: 2 },
      en: ['Restore your 1-day streak', 'Restore your 2-day streak'],
      es: ['Restaura tu racha de 1 día', 'Restaura tu racha de 2 días'],
      pt: ['Restaure sua sequência de 1 dia', 'Restaure sua sequência de 2 dias'],
    },
  ];

  for (const lang of ['en', 'es', 'pt']) {
    const pathname = lang === 'en' ? '/' : `/${lang}/`;
    const { i18n } = loadI18n(I18N_SRC, { pathname, docLang: lang === 'pt' ? 'pt-BR' : lang });
    for (const tc of pluralCases) {
      assert.strictEqual(
        i18n.trPlural(tc.key, 1, 'fb', tc.vars1, lang),
        tc[lang][0],
        `${lang} ${tc.key} count=1 must render singular`
      );
      assert.strictEqual(
        i18n.trPlural(tc.key, 2, 'fb', tc.vars2, lang),
        tc[lang][1],
        `${lang} ${tc.key} count=2 must render plural`
      );
    }
  }
}
console.log(
  '  ✓ FootyI18n.trPlural renders singular _one for 1 and plural for 2 across en, es, pt'
);

// 6. games/footy-engine-kit.js renders PT-BR rarity tooltips and benchmark titles
{
  const ENGINE_KIT_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
  const sandbox = {
    console,
    location: { pathname: '/pt/games/top_transfers.html', search: '', hash: '' },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'pt-BR' },
      addEventListener() {},
      getElementById: () => null,
      createElement: () => ({}),
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_SRC, sandbox);
  vm.runInContext(ENGINE_KIT_SRC, sandbox);

  const kit = sandbox.window.FootyEngineKit;
  assert.ok(
    kit
      .renderRarityBadgeHtml(12, { variant: 'pick', isLive: true })
      .includes('Escolhido por 12% hoje'),
    'PT-BR live rarity pick tooltip must render in Portuguese'
  );
  assert.ok(
    kit
      .renderRarityBadgeHtml(64, { variant: 'popular', isLive: true })
      .includes('Mais popular hoje (64%)'),
    'PT-BR live popular tooltip must render in Portuguese'
  );
  assert.ok(
    kit
      .renderRarityBadgeHtml(4, { variant: 'rarest', isLive: true })
      .includes('Mais raro possível (4%)'),
    'PT-BR live rarest tooltip must render in Portuguese'
  );
  assert.ok(
    kit.renderRarityBadgeHtml(100, { variant: 'missed' }).includes('Vaga perdida (+100)'),
    'PT-BR missed slot tooltip must render in Portuguese'
  );
  assert.ok(
    kit.renderRarityBadgeHtml(25, { variant: 'pick' }).includes('Raridade: 25 (menor é mais raro)'),
    'PT-BR static rarity pick tooltip must render in Portuguese'
  );
  const benchHtml = kit.renderCandidateBenchmarksHtml({
    mostPopular: { name: 'Neymar', weight: 64 },
    rarestPossible: { name: 'Paulinho', weight: 4 },
  });
  assert.ok(benchHtml.includes('Mais Popular:'), 'PT-BR benchmarks must render Mais Popular');
  assert.ok(
    benchHtml.includes('Mais Raro Possível:'),
    'PT-BR benchmarks must render Mais Raro Possível'
  );
}
console.log('  ✓ games/footy-engine-kit.js renders PT-BR rarity tooltips and benchmark titles');

// 7. games/footy-league-hub.js hydrates PT-BR league hub labels and 2P Pass & Play CTA
{
  const makeHubEl = (tag) => {
    const attrs = {};
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      innerHTML: '',
      children: [],
      parentNode: null,
      classList: {
        _set: new Set(),
        remove(c) {
          this._set.delete(c);
        },
        add(c) {
          this._set.add(c);
        },
      },
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
      },
      appendChild(c) {
        c.parentNode = this;
        this.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        c.parentNode = this;
        const i = this.children.indexOf(ref);
        if (i >= 0) this.children.splice(i, 0, c);
        else this.children.push(c);
        return c;
      },
      querySelector(sel) {
        if (sel === 'h3') return this._h3 || null;
        if (sel === '[data-lm-cta-label]') return this._ctaSpan || null;
        if (sel === '.fa-lm-card-progress') return this._progRow || null;
        if (sel === '.fa-lm-completed-badge') return this._completedBadge || null;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
    };
    return el;
  };

  const card1 = makeHubEl('a');
  card1.setAttribute('href', '/pt/games/top_transfers.html?league=brasileirao');
  card1.setAttribute('data-league-slug', 'brasileirao');
  card1.setAttribute('data-game-id', 'top_transfers');
  card1.setAttribute('data-pack-total', '2');
  card1._h3 = { textContent: 'Top Transferências' };
  card1._ctaSpan = makeHubEl('span');
  const topWrap = makeHubEl('div');
  const topRow = makeHubEl('div');
  topRow.appendChild(card1._h3);
  topRow.appendChild(makeHubEl('span'));
  topWrap.appendChild(topRow);
  card1.appendChild(topWrap);

  const card2 = makeHubEl('a');
  card2.setAttribute('href', '/pt/games/top_scorers.html?league=brasileirao');
  card2.setAttribute('data-league-slug', 'brasileirao');
  card2.setAttribute('data-game-id', 'top_scorers');
  card2.setAttribute('data-pack-total', '2');
  card2._h3 = { textContent: 'Artilheiros' };
  card2._ctaSpan = makeHubEl('span');

  const stripEl = makeHubEl('section');
  stripEl.setAttribute('data-league-name', 'Brasileirão');

  const storage = {
    footy_v2_top_transfers_league_brasileirao: JSON.stringify({
      history: { 1: { won: true }, 2: { won: true } },
    }),
    footy_v2_top_scorers_league_brasileirao: JSON.stringify({
      history: { 1: { won: true } },
    }),
  };

  const sandbox = {
    console,
    URLSearchParams,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
    },
    location: { pathname: '/pt/ligas/brasileirao/', search: '', hash: '' },
    document: {
      readyState: 'complete',
      documentElement: { lang: 'pt-BR' },
      head: makeHubEl('head'),
      addEventListener() {},
      createElement: (t) => makeHubEl(t),
      getElementById: (id) => (id === 'fa-league-hub-progress' ? stripEl : null),
      querySelectorAll: (sel) => (sel.includes('data-league-slug') ? [card1, card2] : []),
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_SRC, sandbox);
  vm.runInContext(LEAGUE_HUB_SRC, sandbox);

  assert.strictEqual(card1._ctaSpan.textContent, 'REJOGAR PACK');
  assert.strictEqual(card2._ctaSpan.textContent, 'CONTINUAR #2');
  assert.ok(stripEl.innerHTML.includes('PROGRESSO BRASILEIRÃO'));
  assert.ok(stripEl.innerHTML.includes('3 / 4 DESAFIOS RESOLVIDOS'));
  assert.ok(stripEl.innerHTML.includes('CONTINUAR: ARTILHEIROS #2'));
  assert.strictEqual(topRow.children[1].children[0].textContent, 'CONCLUÍDO');

  sandbox.window.FootyLeagueHub.setLeagueHubMode('pass-and-play');
  assert.strictEqual(card1._ctaSpan.textContent, 'JOGAR 2P PASSAR E JOGAR');
  assert.strictEqual(card2._ctaSpan.textContent, 'JOGAR 2P PASSAR E JOGAR');
}
console.log('  ✓ games/footy-league-hub.js hydrates PT-BR league hub labels and 2P CTA');

console.log('✅ All FootyI18n.tr & FootyI18n.isSpanish tests passed!');
