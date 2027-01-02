'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const prettier = require('prettier');
const { checkPushConfig, DUMMY_CODELAB_VAPID_KEY } = require('./verify_push_config');

const ROOT = path.resolve(__dirname, '..');
const PRETTIER_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, '.prettierrc.json'), 'utf8'));

// Ordered ES modules under src/footy-ui/js/ assembled into the readable
// unminified compatibility file games/footy-ui.js (preserving comments, const
// declarations, and Unicode literals for static tests and local inspection).
// games/footy-ui.min.js is bundled directly from src/footy-ui/js/index.js via esbuild.
const FOOTY_UI_JS_MODULES = [
  'state.js',
  'core.js',
  'shell-i18n.js',
  'sfx.js',
  'header-overflow.js',
  'gas-client.js',
  'lazy-utils.js',
  'normalization.js',
  'registry.js',
  'catalog.js',
  'accessibility.js',
  'dom-visibility.js',
  'focus-handoff.js',
  'dialog.js',
  'notifications.js',
  'dropdown.js',
  'lives.js',
  'date-utils.js',
  'streak-core.js',
  'storage.js',
  'arcade-streak.js',
  'milestones.js',
  'consent-ui.js',
  'mixpanel.js',
  'consent.js',
  'analytics.js',
  'delegated-analytics.js',
  'outreach-referral.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'onboarding.js',
  'locale-prompt.js',
  'daily-progress.js',
  'daily-progress-ui.js',
  'share-transport.js',
  'daily-scorecard-share.js',
  'leaderboard.js',
  'stats.js',
  'reminders.js',
  'backup.js',
  'settings.js',
  'challenge-codec.js',
  'custom-puzzle-codec.js',
  'h2h-share-copy.js',
  'challenge.js',
  'scorecard-image.js',
  'share.js',
  'var.js',
  'modal.js',
  'shortcuts.js',
  'runtime-bootstrap.js',
  'gameplay-boot.js',
  'index-compat.js',
];

// Ordered non-game shell ES modules under src/footy-ui/js/ assembled into
// games/footy-shell.js and bundled via esbuild into games/footy-shell.min.js.
const FOOTY_SHELL_JS_MODULES = [
  'state.js',
  'core.js',
  'shell-i18n.js',
  'gas-client.js',
  'lazy-utils.js',
  'registry.js',
  'accessibility.js',
  'dom-visibility.js',
  'focus-handoff.js',
  'dialog.js',
  'notifications.js',
  'date-utils.js',
  'streak-core.js',
  'storage.js',
  'arcade-streak.js',
  'milestones.js',
  'consent-ui.js',
  'mixpanel.js',
  'consent.js',
  'analytics.js',
  'delegated-analytics.js',
  'outreach-referral.js',
  'feedback.js',
  'pwa-prompt-buffer.js',
  'pwa.js',
  'locale-prompt.js',
  'daily-progress.js',
  'daily-progress-ui.js',
  'share-transport.js',
  'daily-scorecard-share.js',
  'leaderboard.js',
  'stats.js',
  'reminders.js',
  'backup.js',
  'settings.js',
  'shortcuts.js',
  'runtime-bootstrap.js',
  'shell-compat.js',
];

const ENGINE_GAMES = [
  'anyone_but',
  'career_flight',
  'club_connect',
  'footy_grid',
  'linem_up',
  'more_or_less',
  'passport_fc',
  'played_with',
  'player_chain',
  'teammates',
  'this_and_that',
  'top_scorers',
  'top_transfers',
  'transfer_destination',
];

function loadLocalesRegistry(rootDir = ROOT) {
  const regPath = path.join(rootDir, 'data', 'locales.json');
  return JSON.parse(fs.readFileSync(regPath, 'utf8'));
}

function loadLocaleCatalog(locale, rootDir = ROOT) {
  const catPath = path.join(rootDir, 'data', 'i18n', `${locale}.json`);
  if (!fs.existsSync(catPath)) return null;
  return JSON.parse(fs.readFileSync(catPath, 'utf8'));
}

const LOCALE_CODES = (() => {
  const reg = loadLocalesRegistry(ROOT);
  if (Array.isArray(reg.locales)) return reg.locales.map((l) => l.code).filter(Boolean);
  return Object.keys(reg.locales || { en: {}, es: {}, pt: {} });
})();

const STANDALONE_TARGETS = [
  { src: 'games/footy-consent-init.js', out: 'games/footy-consent-init.min.js', js: true },
  { src: 'games/footy-route-prefetch.js', out: 'games/footy-route-prefetch.min.js', js: true },
  ...LOCALE_CODES.flatMap((locale) => [
    {
      src: 'games/footy-i18n.js',
      out: `games/footy-i18n.${locale}.min.js`,
      js: true,
      compactI18n: locale,
      charset: 'utf8',
    },
    {
      src: 'games/footy-i18n.js',
      out: `games/footy-i18n-shell.${locale}.min.js`,
      js: true,
      compactI18n: locale,
      shellOnly: true,
      charset: 'utf8',
    },
    {
      src: 'games/footy-i18n.js',
      out: `games/footy-i18n-modals.${locale}.min.js`,
      js: true,
      compactI18n: locale,
      modalOnly: true,
      charset: 'utf8',
    },
  ]),
  {
    src: 'games/footy-lobby.js',
    out: 'games/footy-lobby.min.js',
    js: true,
    compactFallbackGames: true,
    compactFallbacks: true,
    charset: 'utf8',
  },
  { src: 'games/footy-permalink.js', out: 'games/footy-permalink.min.js', js: true },
  {
    src: 'src/footy-league-mode.js',
    out: 'games/footy-league-mode.min.js',
    compatOut: 'games/footy-league-mode.js',
    compatModules: [
      'src/league-shared/league-storage.js',
      'src/league-shared/pack-pool.js',
      'src/footy-league-mode.js',
    ],
    js: true,
    bundle: true,
    format: 'iife',
  },
  {
    src: 'src/footy-league-hub.js',
    out: 'games/footy-league-hub.min.js',
    compatOut: 'games/footy-league-hub.js',
    compatModules: ['src/league-shared/league-storage.js', 'src/footy-league-hub.js'],
    js: true,
    bundle: true,
    format: 'iife',
    minifyInlineCss: true,
  },
  {
    src: 'games/footy-engine-kit.js',
    out: 'games/footy-engine-kit.min.js',
    js: true,
    compactFallbacks: true,
    charset: 'utf8',
  },
  {
    src: 'games/footy-top10-engine.js',
    out: 'games/footy-top10-engine.min.js',
    js: true,
    compactFallbacks: true,
    charset: 'utf8',
  },
  {
    src: 'src/footy-pass-and-play.js',
    out: 'games/footy-pass-and-play.min.js',
    compatOut: 'games/footy-pass-and-play.js',
    compatModules: [
      'src/league-shared/pack-pool.js',
      'src/footy-ui/js/dom-visibility.js',
      'src/footy-pass-and-play.js',
    ],
    js: true,
    bundle: true,
    format: 'iife',
    minifyInlineCss: true,
  },
  { src: 'games/footy-sfx.js', out: 'games/footy-sfx.min.js', js: true },
  {
    src: 'src/footy-ui/js/scorecard-image.js',
    out: 'games/footy-scorecard-image.min.js',
    js: true,
    bundle: true,
    format: 'esm',
    charset: 'utf8',
  },
  {
    src: 'src/footy-ui/js/custom-puzzle-codec.js',
    out: 'games/footy-custom-codec.min.js',
    js: true,
    bundle: true,
    format: 'esm',
    charset: 'utf8',
  },
  {
    src: 'src/footy-custom-studio.js',
    out: 'games/footy-custom-studio.min.js',
    js: true,
    bundle: true,
    format: 'iife',
    charset: 'utf8',
  },
  { src: 'src/hub-cards.css', out: 'games/hub-cards.min.css', css: true },
  { src: 'src/footy-league-hub.css', out: 'games/footy-league-hub.min.css', css: true },
  { src: 'src/footy-custom-studio.css', out: 'games/footy-custom-studio.min.css', css: true },
  ...ENGINE_GAMES.map((game) => ({
    src: `src/engines/${game}.js`,
    out: `games/engines/${game}.min.js`,
    js: true,
  })),
];

function rgbaToHex(_, r, g, b, a) {
  const h = (n) =>
    Math.max(0, Math.min(255, Math.round(Number(n))))
      .toString(16)
      .padStart(2, '0');
  const hex = h(r) + h(g) + h(b) + h(parseFloat(a) * 255);
  return (
    '#' +
    (hex[0] === hex[1] && hex[2] === hex[3] && hex[4] === hex[5] && hex[6] === hex[7]
      ? hex[0] + hex[2] + hex[4] + hex[6]
      : hex)
  );
}

function compactHtmlTemplateWhitespace(code) {
  return code
    .replace(/>\s*\n\s+</g, '><')
    .replace(/`\s*\n\s+</g, '`<')
    .replace(/>\s*\n\s+`/g, '>`')
    .replace(/>\s*\n\s+\$\{/g, '>${')
    .replace(/\}\s*\n\s+</g, '}<');
}

function compactMinJsInlineStyles(code) {
  return code
    .replace(
      /font-family:'Space Grotesk',(?:system-ui,)?sans-serif/g,
      'font-family:var(--fa-font-display)'
    )
    .replace(/ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace/g, 'var(--fa-font-mono)')
    .replace(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9]*\.?[0-9]+)\)/g, rgbaToHex);
}

function stripModuleSyntax(source) {
  // Remove single-line and multi-line static import and re-export declarations.
  let out = source.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\n?/gm, '');
  out = out.replace(/^import\s+['"][^'"]+\.css['"];\n?/gm, '');
  out = out.replace(/^export\s+\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];\n?/gm, '');
  // Remove leading `export ` keyword on top-level declarations.
  out = out.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '');
  // Replace ESM-only import.meta.url for compatibility IIFE bundles.
  out = out.replace(/\bimport\.meta\.url\b/g, "''");
  return out.trim();
}

function compactDiacriticMapSource(rawSource) {
  const match = rawSource.match(/export const FAST_DIACRITIC_MAP = \{[\s\S]*?\n\};/);
  if (!match) return rawSource;
  const vm = require('vm');
  const mapExpr = match[0].replace(/^export const FAST_DIACRITIC_MAP = /, '').replace(/;$/, '');
  const origMap = vm.runInNewContext(`(${mapExpr})`);
  const byVal = {};
  for (const [k, v] of Object.entries(origMap)) {
    const lo = k.toLowerCase();
    if (k !== lo && origMap[lo] === v && lo.toUpperCase() === k && k.charCodeAt(0) > 127) {
      continue;
    }
    if (!byVal[v]) byVal[v] = [];
    byVal[v].push(k);
  }
  const packed = Object.entries(byVal)
    .map(([v, ks]) => `${v}:${ks.join('')}`)
    .join('|');
  const replacement = [
    'export const FAST_DIACRITIC_MAP = {};',
    `for (const _p of ${JSON.stringify(packed)}.split('|')) {`,
    "  const [_v, _ks] = _p.split(':');",
    '  for (const _ch of _ks) {',
    '    FAST_DIACRITIC_MAP[_ch] = _v;',
    '    const _u = _ch.toUpperCase();',
    '    if (_u.length === 1 && _u !== _ch && _u.charCodeAt(0) > 127) {',
    '      FAST_DIACRITIC_MAP[_u] = _v;',
    '    }',
    '  }',
    '}',
  ].join('\n');
  return rawSource.replace(match[0], replacement);
}

const NON_DECOMPOSING_LATIN_MAP = {
  ø: 'o',
  Ø: 'O',
  ł: 'l',
  Ł: 'L',
  ß: 'ss',
  ẞ: 'SS',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  ı: 'i',
  İ: 'I',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  þ: 'th',
  Þ: 'TH',
};

function normalizeTaxonomyText(str) {
  let s = String(str || '').replace(
    /[øØłŁßẞđĐðÐıİæÆœŒþÞ]/g,
    (ch) => NON_DECOMPOSING_LATIN_MAP[ch] || ch
  );
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Curated supplemental club aliases and homonym-protection groups merged with
// data/aliases_config.json so distinct homonyms (FC Barcelona vs Barcelona SC,
// AC Milan vs Inter Milan, Inter Miami vs Inter Milan, Club Brugge vs Cercle Brugge,
// Liverpool vs Liverpool Montevideo) remain strictly isolated while common football
// nicknames (Spurs, Juve, OM, OL, Bruges, etc.) stay supported.
const SUPPLEMENTAL_CLUB_ALIAS_GROUPS = [
  ['manchester city', 'man city'],
  ['manchester united', 'man utd', 'man united'],
  ['tottenham hotspur', 'spurs', 'tottenham'],
  ['newcastle united', 'newcastle'],
  ['west ham united', 'west ham'],
  ['wolverhampton wanderers', 'wolves', 'wolverhampton'],
  ['leicester city', 'leicester'],
  ['leeds united', 'leeds'],
  ['brighton and hove albion', 'brighton', 'brighton hove albion'],
  ['nottingham forest', 'nott m forest', 'nottm forest'],
  ['ipswich town', 'ipswich'],
  ['norwich city', 'norwich'],
  ['swansea city', 'swansea'],
  ['cardiff city', 'cardiff'],
  ['new york city'],
  ['new york red bulls'],
  ['aston villa'],
  ['barcelona', 'barca', 'fc barcelona'],
  ['barcelona sc', 'barcelona sporting club', 'barcelona guayaquil'],
  ['real madrid'],
  ['atletico madrid', 'atletico', 'atletico de madrid'],
  ['atletico madrid b', 'atl madrileno', 'atletico madrileno'],
  ['athletic bilbao', 'athletic', 'athletic club'],
  ['sevilla', 'sevilla fc'],
  ['real betis', 'betis'],
  ['real sociedad'],
  ['villarreal', 'villarreal cf'],
  ['valencia', 'valencia cf'],
  ['celta vigo', 'celta de vigo'],
  ['espanyol', 'rcd espanyol'],
  ['mallorca', 'rcd mallorca'],
  ['bayern munich', 'bayern munchen', 'fc bayern', 'fc bayern munchen', 'fc bayern munich'],
  ['borussia dortmund', 'dortmund', 'b dortmund', 'bor dortmund'],
  ['bayer leverkusen', 'leverkusen', 'b leverkusen', 'bayer 04 leverkusen'],
  ['rb leipzig', 'leipzig', 'rasenballsport leipzig'],
  ['borussia monchengladbach', 'm gladbach', 'borussia m gladbach'],
  ['schalke 04', 'schalke', 'fc schalke 04'],
  ['tsg hoffenheim', 'hoffenheim', 'tsg 1899 hoffenheim', '1899 hoffenheim'],
  ['mainz 05', 'mainz', '1 fsv mainz 05', 'fsv mainz 05'],
  ['eintracht frankfurt', 'frankfurt'],
  ['vfb stuttgart', 'stuttgart'],
  ['vfl wolfsburg', 'wolfsburg'],
  ['1 fc nurnberg', 'nuremberg', 'nurnberg', '1 fc nuremberg'],
  ['1 fc koln', 'koln', 'cologne', 'fc koln'],
  ['inter milan', 'inter', 'internazionale', 'fc internazionale', 'fc internazionale milano'],
  ['ac milan', 'milan'],
  ['juventus', 'juve', 'juventus fc'],
  ['as roma', 'roma'],
  ['ssc napoli', 'napoli'],
  ['ss lazio', 'lazio'],
  ['atalanta', 'atalanta bc'],
  ['acf fiorentina', 'fiorentina'],
  ['paris saint germain', 'psg', 'paris sg'],
  ['marseille', 'om', 'olympique marseille', 'olympique de marseille'],
  ['lyon', 'ol', 'olympique lyon', 'olympique lyonnais'],
  ['as monaco', 'monaco'],
  ['lille osc', 'lille', 'losc lille'],
  ['stade rennais', 'rennes', 'stade rennais fc'],
  ['sporting cp', 'sporting', 'sporting lisbon'],
  ['sl benfica', 'benfica'],
  ['fc porto', 'porto'],
  ['afc ajax', 'ajax'],
  ['psv eindhoven', 'psv'],
  ['feyenoord rotterdam', 'feyenoord'],
  ['red bull salzburg', 'salzburg', 'rb salzburg'],
  ['club brugge', 'brugge', 'bruges'],
  ['cercle brugge'],
  ['lyngby', 'lyngby bk', 'lyngby boldklub'],
  ['fc copenhagen', 'copenhagen'],
];

const CLUB_AFFIX_RULES = {
  prefixes: [
    '1 fc',
    '1 fsv',
    'fussball club',
    'fussballclub',
    'associazione calcio',
    'societa sportiva calcio',
    'societa sportiva',
    'unione sportiva',
    'sport club',
    'sportclub',
    'sportklub',
    'sportverein',
    'turn und sportgemeinschaft',
    'verein fur leibesubungen',
    'verein fur bewegungsspiele',
    'esporte clube',
    'sociedade esportiva',
    'clube de regatas do',
    's a f',
    'fc',
    'cf',
    'ac',
    'as',
    'ss',
    'sv',
    'sc',
    'sd',
    'cd',
    'ud',
    'rc',
    'rcd',
    'fk',
    'sk',
    'bk',
    'if',
    'ifk',
    'ogc',
    'us',
    'afc',
    'ca',
    'vfb',
    'vfl',
    'tsg',
    'bsc',
    'fsv',
    'sl',
    'ssc',
    'acf',
    'rsc',
    'krc',
    'hnk',
    'uc',
    'kv',
    'ao',
    'pfk',
    'aps',
  ],
  suffixes: [
    's a de c v',
    's a d',
    's p a',
    's a f',
    'esporte clube',
    'futebol clube',
    'fussball spielbetriebs',
    'union deportiva',
    'jimnastik kulubu',
    'athlitikos omilos',
    'calcio',
    'fc',
    'cf',
    'cfc',
    'sc',
    'bk',
    'sv',
    'ac',
    'sd',
    'ud',
    'rc',
    'afc',
    'bc',
    'cp',
    'osc',
    'fk',
    'kv',
  ],
  ambiguousStems: ['atletico', 'inter', 'sporting', 'athletic', 'vitoria', 'spezia'],
};

function buildClubAffixRegexSources(affixRules = CLUB_AFFIX_RULES) {
  const prefixPattern = affixRules.prefixes.map((p) => p.replace(/\s+/g, '\\s+')).join('|');
  const suffixPattern = affixRules.suffixes.map((s) => s.replace(/\s+/g, '\\s+')).join('|');
  return {
    prefixSource: `^(${prefixPattern})\\s+`,
    suffixSource: `\\s+(${suffixPattern})$`,
  };
}

const CLUB_AFFIX_REGEX_SOURCES = buildClubAffixRegexSources(CLUB_AFFIX_RULES);
const CLUB_AFFIX_PREFIX_RE = new RegExp(CLUB_AFFIX_REGEX_SOURCES.prefixSource);
const CLUB_AFFIX_SUFFIX_RE = new RegExp(CLUB_AFFIX_REGEX_SOURCES.suffixSource);
const CLUB_AMBIGUOUS_AFFIX_STEMS = new Set(CLUB_AFFIX_RULES.ambiguousStems);

function normalizeClubAliasTerm(str) {
  let s = String(str || '')
    .replace(/\s*\(\s*-\s*\d{4}\s*\)/g, ' ')
    .replace(/[øØłŁßẞđĐðÐıİæÆœŒþÞ]/g, (ch) => NON_DECOMPOSING_LATIN_MAP[ch] || ch);
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripClubAffixRepeated(norm) {
  let cur = norm
    .replace(/\bverein\s+fur\s+leibesubungen(?:\s+\d{4})?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+von\s+(?:18|19)\d{2}$/, '')
    .trim();
  for (let i = 0; i < 3; i++) {
    const next =
      cur.replace(CLUB_AFFIX_PREFIX_RE, '').replace(CLUB_AFFIX_SUFFIX_RE, '').trim() || cur;
    if (next === cur || CLUB_AMBIGUOUS_AFFIX_STEMS.has(next)) break;
    cur = next;
  }
  return cur;
}

function buildClubAliasSpecFromConfig(rootDir = ROOT) {
  const cfgPath = path.join(rootDir, 'data', 'aliases_config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const groups = [];
  const termToGroupIdx = new Map();

  const addGroup = (rawTerms, normalizer = normalizeTaxonomyText) => {
    const terms = [];
    for (const t of rawTerms) {
      const nt = normalizer(t);
      if (nt && !terms.includes(nt)) terms.push(nt);
    }
    if (terms.length === 0) return;

    const matchingIdxs = new Set();
    for (const t of terms) {
      if (termToGroupIdx.has(t)) matchingIdxs.add(termToGroupIdx.get(t));
    }

    if (matchingIdxs.size === 0) {
      const idx = groups.length;
      groups.push(terms);
      for (const t of terms) termToGroupIdx.set(t, idx);
      return;
    }

    const sortedIdxs = Array.from(matchingIdxs).sort((a, b) => a - b);
    const primaryIdx = sortedIdxs[0];
    const primary = groups[primaryIdx];
    for (let i = 1; i < sortedIdxs.length; i++) {
      const mergeIdx = sortedIdxs[i];
      for (const t of groups[mergeIdx]) {
        if (!primary.includes(t)) primary.push(t);
        termToGroupIdx.set(t, primaryIdx);
      }
      groups[mergeIdx] = [];
    }
    for (const t of terms) {
      if (!primary.includes(t)) primary.push(t);
      termToGroupIdx.set(t, primaryIdx);
    }
  };

  for (const g of SUPPLEMENTAL_CLUB_ALIAS_GROUPS) {
    addGroup(g);
  }
  const sharedAffixStrip = (rawTerm) => {
    const clean = String(rawTerm || '').trim();
    if (/-[A-Z]{2}$/.test(clean) || /\(-\d{4}\)/.test(clean)) return '';
    const n = normalizeTaxonomyText(clean);
    if (!n) return '';
    return n.replace(CLUB_AFFIX_PREFIX_RE, '').replace(CLUB_AFFIX_SUFFIX_RE, '').trim() || n;
  };
  const ambiguousAffixStems = CLUB_AMBIGUOUS_AFFIX_STEMS;

  const jsonGroups = (cfg && cfg.clubs && cfg.clubs.groups) || [];
  for (const g of jsonGroups) {
    if (!g || !g.display_name) continue;
    const rawTerms = [g.display_name, ...(Array.isArray(g.aliases) ? g.aliases : [])];
    const uniqueNorms = new Set(rawTerms.map((t) => normalizeTaxonomyText(t)).filter(Boolean));
    // Skip pure diacritic-only groups whose non-empty aliases all collapse to the same ASCII key
    // as display_name (preserving intentional empty-alias homonym guards like Liverpool Montevideo).
    if (Array.isArray(g.aliases) && g.aliases.length > 0 && uniqueNorms.size < 2) continue;
    // Skip pure affix-only groups when every term collapses identically under the shared client/GAS
    // affix stripper and none of the terms touch an existing group or ambiguous homonym stem.
    if (Array.isArray(g.aliases) && g.aliases.length > 0) {
      const strippedKeys = rawTerms.map((t) => sharedAffixStrip(t));
      const allNonEmpty = strippedKeys.every((k) => k && k.length >= 3);
      const uniqueStripped = new Set(strippedKeys);
      const touchesExisting =
        Array.from(uniqueNorms).some((t) => termToGroupIdx.has(t)) ||
        Array.from(uniqueStripped).some((t) => termToGroupIdx.has(t));
      if (
        allNonEmpty &&
        uniqueStripped.size === 1 &&
        !strippedKeys[0].includes(' ') &&
        !touchesExisting &&
        !ambiguousAffixStems.has(strippedKeys[0])
      ) {
        continue;
      }
    }
    addGroup(rawTerms);
  }

  // Merge catalog club aliases from all_clubs.json deterministically without collapsing
  // distinct clubs that share homonym stems or overly generic short codes.
  const allClubsPath = path.join(rootDir, 'all_clubs.json');
  if (fs.existsSync(allClubsPath)) {
    const allClubs = JSON.parse(fs.readFileSync(allClubsPath, 'utf8'));
    if (Array.isArray(allClubs)) {
      const canonicalOf = (rawTerm) => {
        const strippedRaw = String(rawTerm || '')
          .replace(/\s*\(\s*-\s*\d{4}\s*\)/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const norm = normalizeClubAliasTerm(strippedRaw);
        if (!norm) return '';
        if (termToGroupIdx.has(norm)) return groups[termToGroupIdx.get(norm)][0] || norm;
        if (/-[A-Z]{2}$/.test(strippedRaw)) return norm;
        const stripped = stripClubAffixRepeated(norm);
        if (
          stripped !== norm &&
          ambiguousAffixStems.has(stripped) &&
          termToGroupIdx.has(stripped) &&
          groups[termToGroupIdx.get(stripped)][0] !== stripped
        ) {
          return norm;
        }
        if (termToGroupIdx.has(stripped))
          return groups[termToGroupIdx.get(stripped)][0] || stripped;
        return stripped;
      };

      const clubTermCounts = new Map();
      for (const c of allClubs) {
        if (!c || !c.name || !Array.isArray(c.aliases) || c.aliases.length === 0) continue;
        const seenInClub = new Set();
        for (const raw of [c.name, ...c.aliases]) {
          const nt = normalizeClubAliasTerm(raw);
          if (nt && !seenInClub.has(nt)) {
            seenInClub.add(nt);
            clubTermCounts.set(nt, (clubTermCounts.get(nt) || 0) + 1);
          }
        }
      }

      for (const c of allClubs) {
        if (!c || !c.name || !Array.isArray(c.aliases) || c.aliases.length === 0) continue;
        const nameNorm = normalizeClubAliasTerm(c.name);
        if (!nameNorm) continue;
        const nameCanon = canonicalOf(c.name);
        const nameGroupIdx = termToGroupIdx.has(nameNorm)
          ? termToGroupIdx.get(nameNorm)
          : termToGroupIdx.has(nameCanon)
            ? termToGroupIdx.get(nameCanon)
            : undefined;

        const neededTerms = [nameCanon || nameNorm];
        if (!neededTerms.includes(nameNorm)) neededTerms.push(nameNorm);
        let hasUnmatchedAlias = false;

        for (const rawAlias of c.aliases) {
          const aliasNorm = normalizeClubAliasTerm(rawAlias);
          if (!aliasNorm || aliasNorm === nameNorm) continue;
          // Guard short (<= 3 char) tokens against colliding across multiple distinct clubs.
          if (aliasNorm.length <= 3 && (clubTermCounts.get(aliasNorm) || 0) > 1) continue;
          const aliasCanon = canonicalOf(rawAlias);
          if (aliasCanon && nameCanon && aliasCanon === nameCanon) continue;
          // Do not merge two distinct existing alias groups via a catalog alias.
          const aliasGroupIdx = termToGroupIdx.get(aliasNorm);
          if (
            aliasGroupIdx !== undefined &&
            nameGroupIdx !== undefined &&
            aliasGroupIdx !== nameGroupIdx
          ) {
            continue;
          }
          if (!neededTerms.includes(aliasNorm)) {
            neededTerms.push(aliasNorm);
            hasUnmatchedAlias = true;
          }
        }

        if (hasUnmatchedAlias) {
          addGroup(neededTerms, normalizeClubAliasTerm);
        }
      }
    }
  }

  // Fail-fast homonym isolation checks
  const mustDiffer = [
    ['barcelona', 'barcelona sc'],
    ['ac milan', 'inter milan'],
    ['inter miami', 'inter milan'],
    ['liverpool', 'liverpool montevideo'],
    ['club brugge', 'cercle brugge'],
    ['atletico madrid', 'atletico madrid b'],
    ['dinamo zagreb', 'dynamo moscow'],
    ['atletico cp', 'atletico madrid'],
    ['fc inter', 'inter milan'],
    ['sporting fc', 'sporting cp'],
  ];
  for (const [a, b] of mustDiffer) {
    if (termToGroupIdx.get(a) !== undefined && termToGroupIdx.get(a) === termToGroupIdx.get(b)) {
      throw new Error(`Homonym collision detected in club alias table: "${a}" vs "${b}"`);
    }
  }

  // Prune non-canonical terms that already resolve to the same group via affix stripping,
  // keeping canonical keys and explicit homonym-protecting singletons intact.
  const explicitSingletons = new Set([
    'aston villa',
    'inter miami',
    'liverpool montevideo',
    'los angeles',
    'new york city',
    'new york red bulls',
    'queens park rangers',
    'racing club',
  ]);
  const prunedGroups = groups
    .filter((g) => g.length > 0)
    .map((g) => {
      const [canon, ...rest] = g;
      const groupSet = new Set(g);
      const kept = [];
      for (const t of rest) {
        const st = stripClubAffixRepeated(t);
        if (
          st !== t &&
          !ambiguousAffixStems.has(st) &&
          (st === canon ||
            (groupSet.has(st) && termToGroupIdx.get(st) === termToGroupIdx.get(canon)))
        ) {
          continue;
        }
        kept.push(t);
      }
      return [canon, ...kept.sort()];
    })
    .filter((g) => g.length > 1 || explicitSingletons.has(g[0]));

  return prunedGroups
    .map((g) => g.join('|'))
    .sort()
    .join(';');
}

function buildNationalitySpecFromTaxonomy(rootDir = ROOT) {
  const taxPath = path.join(rootDir, 'data', 'nationality_taxonomy.json');
  const tax = JSON.parse(fs.readFileSync(taxPath, 'utf8'));
  const nations = Array.isArray(tax && tax.nations) ? tax.nations : [];
  if (nations.length === 0) {
    throw new Error('data/nationality_taxonomy.json must contain a non-empty nations array');
  }
  const rows = [];
  for (const n of nations) {
    const canon = normalizeTaxonomyText(n && n.canonical_name);
    if (!canon) continue;
    const extras = new Set();
    const candidates = [n.demonym, ...(Array.isArray(n.aliases) ? n.aliases : [])];
    for (const c of candidates) {
      const nc = normalizeTaxonomyText(c);
      if (nc && nc !== canon) extras.add(nc);
    }
    rows.push([canon, ...Array.from(extras).sort()].join('|'));
  }
  return rows.sort().join(';');
}

function formatSpecChunks(spec, maxLineChars = 90) {
  const segments = spec.split(';');
  const lines = [];
  let cur = '';
  for (let i = 0; i < segments.length; i++) {
    const part = i < segments.length - 1 ? `${segments[i]};` : segments[i];
    if (cur && cur.length + part.length > maxLineChars) {
      lines.push(cur);
      cur = part;
    } else {
      cur += part;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function replaceBoundedBlock(rawSource, beginMarker, endMarker, replacementBody, fileLabel) {
  const startIdx = rawSource.indexOf(beginMarker);
  const endIdx = rawSource.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error(
      `Could not locate bounded markers ${beginMarker} .. ${endMarker} in ${fileLabel}`
    );
  }
  const afterEndIdx = endIdx + endMarker.length;
  return (
    rawSource.slice(0, startIdx) +
    `${beginMarker}\n${replacementBody}\n${endMarker}` +
    rawSource.slice(afterEndIdx)
  );
}

function compactDelimitedSpec(spec, allowSwap = false) {
  return spec
    .split(';')
    .map((row) => {
      const parts = row.split('|');
      const canon = parts[0];
      if (!canon || parts.length <= 1) return row;
      const words = allowSwap ? canon.split(' ') : [];
      const swapped = words.length === 2 ? `${words[1]} ${words[0]}` : '';
      const encoded = parts.slice(1).map((t) => {
        if (swapped && t === swapped) return '!';
        if (t.startsWith(canon)) return `~${t.slice(canon.length)}`;
        if (t.endsWith(canon)) return `${t.slice(0, t.length - canon.length)}~`;
        if (canon.length > 3 && t.startsWith(canon.slice(0, -1))) {
          return `^${t.slice(canon.length - 1)}`;
        }
        return t;
      });
      return [canon, ...encoded].join('|');
    })
    .join(';');
}

async function syncClubAliasesInNormalizationSource(
  rawSource,
  clubSpec,
  natSpec,
  affixRules = CLUB_AFFIX_RULES
) {
  const beginMarker =
    '// BEGIN GENERATED: CLUB_ALIASES (from data/aliases_config.json — run `npm run build:runtime`)';
  const endMarker = '// END GENERATED: CLUB_ALIASES';
  const compactClubSpec = compactDelimitedSpec(clubSpec, true);
  const chunks = formatSpecChunks(compactClubSpec, 88)
    .map((line) => `  '${line.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(' +\n');
  const body = `export const CLUB_ALIASES = /* @__PURE__ */ _expandMap(\n${chunks},\n  true\n);`;
  let updated = replaceBoundedBlock(
    rawSource,
    beginMarker,
    endMarker,
    body,
    'src/footy-ui/js/normalization.js'
  );
  const { prefixSource, suffixSource } = buildClubAffixRegexSources(affixRules);
  const affixBegin =
    '// BEGIN GENERATED: CLUB_AFFIX_RULES (from scripts/build_runtime.js — run `npm run build:runtime`)';
  const affixEnd = '// END GENERATED: CLUB_AFFIX_RULES';
  const affixStemsList = affixRules.ambiguousStems
    .map((s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(', ');
  const affixBody = [
    `const _clubAffixPrefixRe = /${prefixSource}/;`,
    `const _clubAffixSuffixRe = /${suffixSource}/;`,
    `const _ambiguousAffixStems = new Set([${affixStemsList}]);`,
  ].join('\n');
  updated = replaceBoundedBlock(
    updated,
    affixBegin,
    affixEnd,
    affixBody,
    'src/footy-ui/js/normalization.js'
  );
  if (typeof natSpec === 'string' && natSpec.length > 0) {
    const natBegin =
      '// BEGIN GENERATED: NATIONALITY_MAP (from data/nationality_taxonomy.json — run `npm run build:runtime`)';
    const natEnd = '// END GENERATED: NATIONALITY_MAP';
    const compactNatSpec = compactDelimitedSpec(natSpec, false);
    const natChunks = formatSpecChunks(compactNatSpec, 88)
      .map((line) => `  '${line.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
      .join(' +\n');
    const natBody = `export const NATIONALITY_MAP = /* @__PURE__ */ _expandMultiMap(\n${natChunks}\n);`;
    updated = replaceBoundedBlock(
      updated,
      natBegin,
      natEnd,
      natBody,
      'src/footy-ui/js/normalization.js'
    );
  }
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

async function syncTaxonomiesInGasSource(
  rawSource,
  clubSpec,
  natSpec,
  affixRules = CLUB_AFFIX_RULES
) {
  const clubBegin =
    '// BEGIN GENERATED: VAR_CLUB_ALIASES_ (from data/aliases_config.json — run `npm run build:runtime`)';
  const clubEnd = '// END GENERATED: VAR_CLUB_ALIASES_';
  const clubChunks = formatSpecChunks(clubSpec, 88)
    .map((line) => `    '${line.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(' +\n');
  const clubBody = [
    'const VAR_CLUB_ALIASES_ = (() => {',
    '  const spec =',
    `${clubChunks};`,
    '  const out = {};',
    "  const groups = spec.split(';');",
    '  for (let gi = 0; gi < groups.length; gi++) {',
    "    const parts = groups[gi].split('|');",
    '    const canon = parts[0];',
    '    if (!canon) continue;',
    '    for (let pi = 0; pi < parts.length; pi++) {',
    '      if (parts[pi]) out[parts[pi]] = canon;',
    '    }',
    '  }',
    '  return out;',
    '})();',
  ].join('\n');

  const natBegin =
    '// BEGIN GENERATED: VAR_NATIONALITY_MAP_ (from data/nationality_taxonomy.json — run `npm run build:runtime`)';
  const natEnd = '// END GENERATED: VAR_NATIONALITY_MAP_';
  const natChunks = formatSpecChunks(natSpec, 88)
    .map((line) => `    '${line.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(' +\n');
  const natBody = [
    'const VAR_NATIONALITY_MAP_ = (() => {',
    '  const spec =',
    `${natChunks};`,
    '  const out = {};',
    "  const groups = spec.split(';');",
    '  for (let gi = 0; gi < groups.length; gi++) {',
    "    const parts = groups[gi].split('|');",
    '    const canon = parts[0];',
    '    if (!canon) continue;',
    '    for (let pi = 0; pi < parts.length; pi++) {',
    '      const key = parts[pi];',
    '      if (!key) continue;',
    '      if (!out[key]) out[key] = [canon];',
    '      else if (out[key].indexOf(canon) === -1) out[key].push(canon);',
    '    }',
    '  }',
    '  return out;',
    '})();',
  ].join('\n');

  const { prefixSource, suffixSource } = buildClubAffixRegexSources(affixRules);
  const affixBegin =
    '// BEGIN GENERATED: CLUB_AFFIX_RULES (from scripts/build_runtime.js — run `npm run build:runtime`)';
  const affixEnd = '// END GENERATED: CLUB_AFFIX_RULES';
  const gasAmbiguousEntries = affixRules.ambiguousStems.map((s) => `  ${s}: true,`).join('\n');
  const affixBody = [
    `const VAR_CLUB_AFFIX_PREFIX_RE_ = /${prefixSource}/;`,
    `const VAR_CLUB_AFFIX_SUFFIX_RE_ = /${suffixSource}/;`,
    'const VAR_AMBIGUOUS_CLUB_AFFIX_STEMS_ = {',
    gasAmbiguousEntries,
    '};',
  ].join('\n');

  let updated = replaceBoundedBlock(
    rawSource,
    clubBegin,
    clubEnd,
    clubBody,
    'google-apps-script.js'
  );
  updated = replaceBoundedBlock(updated, natBegin, natEnd, natBody, 'google-apps-script.js');
  updated = replaceBoundedBlock(updated, affixBegin, affixEnd, affixBody, 'google-apps-script.js');
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

function syncClubAliasesInAliasUtilsSource(rawSource, clubSpec) {
  const beginMarker =
    '# BEGIN GENERATED: CLUB_CANONICAL_ALIASES (from data/aliases_config.json; npm run build:runtime)';
  const endMarker = '# END GENERATED: CLUB_CANONICAL_ALIASES';
  const entries = [];
  for (const group of clubSpec.split(';')) {
    const parts = group.split('|').filter(Boolean);
    if (parts.length === 0) continue;
    const canon = parts[0];
    for (const term of parts) {
      entries.push([term, canon]);
    }
  }
  const lines = entries.map(
    ([term, canon]) => `    ${JSON.stringify(term)}: ${JSON.stringify(canon)},`
  );
  const body = `CLUB_CANONICAL_ALIASES = {\n${lines.join('\n')}\n}`;
  return replaceBoundedBlock(rawSource, beginMarker, endMarker, body, 'scripts/alias_utils.py');
}

function loadGamesRegistryMetadataMap() {
  const gamesPath = path.join(ROOT, 'games.json');
  const gamesList = JSON.parse(fs.readFileSync(gamesPath, 'utf8'));
  const map = new Map();
  if (Array.isArray(gamesList)) {
    for (const g of gamesList) {
      if (g && typeof g.id === 'string') {
        map.set(g.id, {
          supportsVar: g.supportsVar,
          initialLives: g.initialLives,
          lowerIsBetter: g.lowerIsBetter,
        });
      }
    }
  }
  return map;
}

function injectRegistryMetadataIntoSource(rawSource, metaMap) {
  const match = rawSource.match(/export const GAMES_REGISTRY = \[[\s\S]*?\n\];/);
  if (!match) {
    throw new Error('Could not locate GAMES_REGISTRY array in src/footy-ui/js/registry.js');
  }
  const vm = require('vm');
  const arrExpr = match[0].replace(/^export const GAMES_REGISTRY = /, '').replace(/;$/, '');
  const list = vm.runInNewContext(`(${arrExpr})`);
  if (!Array.isArray(list) || !list.length) {
    throw new Error('GAMES_REGISTRY must be a non-empty array');
  }
  const enriched = list.map((g) => {
    if (!metaMap.has(g.id)) {
      throw new Error(`GAMES_REGISTRY game ID '${g.id}' is missing from games.json`);
    }
    const meta = metaMap.get(g.id);
    if (!meta || typeof meta !== 'object') {
      throw new Error(`games.json entry '${g.id}' must provide registry metadata object`);
    }
    const { supportsVar, initialLives, lowerIsBetter } = meta;
    if (typeof supportsVar !== 'boolean') {
      throw new Error(
        `games.json entry '${g.id}' must define a boolean supportsVar value (got ${typeof supportsVar})`
      );
    }
    if (!Number.isInteger(initialLives) || initialLives < 0) {
      throw new Error(
        `games.json entry '${g.id}' must define a non-negative integer initialLives value (got ${initialLives})`
      );
    }
    if (typeof lowerIsBetter !== 'boolean') {
      throw new Error(
        `games.json entry '${g.id}' must define a boolean lowerIsBetter value (got ${typeof lowerIsBetter})`
      );
    }
    return { ...g, supportsVar, initialLives, lowerIsBetter };
  });
  const replacement = `export const GAMES_REGISTRY = ${JSON.stringify(enriched, null, 2)};`;
  return rawSource.replace(match[0], replacement);
}

function compactRegistrySource(rawSource) {
  const match = rawSource.match(/export const GAMES_REGISTRY = \[[\s\S]*?\n\];/);
  if (!match) return rawSource;
  const vm = require('vm');
  const arrExpr = match[0].replace(/^export const GAMES_REGISTRY = /, '').replace(/;$/, '');
  const list = vm.runInNewContext(`(${arrExpr})`);
  if (!Array.isArray(list) || !list.length) return rawSource;
  const fields = [
    'id',
    'icon',
    'color',
    'defaultName',
    'defaultTagline',
    'launchDate',
    'cycleDays',
    'mechanic',
    'friction',
    'maxScore',
    'supportsVar',
    'initialLives',
    'lowerIsBetter',
  ];
  const canPack = list.every((g) => {
    const ks = Object.keys(g);
    return (
      ks.every((k) => fields.includes(k)) &&
      typeof g.supportsVar === 'boolean' &&
      Number.isInteger(g.initialLives) &&
      g.initialLives >= 0 &&
      typeof g.lowerIsBetter === 'boolean' &&
      (g.maxScore === undefined || (Number.isInteger(g.maxScore) && g.maxScore > 0)) &&
      fields.every((k) => !/[\t\n]/.test(String(g[k] ?? '')))
    );
  });
  if (!canPack) return rawSource;
  const packed = list
    .map((g) =>
      [
        g.id,
        g.icon,
        g.color,
        g.defaultName,
        g.defaultTagline,
        g.launchDate,
        g.cycleDays === 360 ? '' : g.cycleDays,
        g.supportsVar ? '' : '0',
        g.initialLives === 5 ? '' : g.initialLives,
        g.lowerIsBetter ? '1' : '',
        !g.mechanic || g.mechanic === 'player_search' ? '' : g.mechanic[0],
        g.friction === 'low' ? '1' : '',
        g.maxScore === undefined || g.maxScore === 10 ? '' : g.maxScore,
      ].join('\t')
    )
    .join('\n');
  const hasDerivedForEach =
    /GAMES_REGISTRY\.forEach\(\(g\) => \{\s*g\.nameKey = `game_\$\{g\.id\}`;\s*g\.taglineKey = `tagline_\$\{g\.id\}`;\s*g\.file = `\$\{g\.id\}\.html`;\s*\}\);/.test(
      rawSource
    );
  const derivedProps = hasDerivedForEach
    ? ', nameKey: `game_${id}`, taglineKey: `tagline_${id}`, file: `${id}.html`'
    : '';
  const replacement = [
    `export const GAMES_REGISTRY = ${JSON.stringify(packed)}.split('\\n').map((_r) => {`,
    "  const [id, icon, color, defaultName, defaultTagline, launchDate, _c, _v, _l, _lb, _m, _f, _ms] = _r.split('\\t');",
    `  return { id, icon, color, defaultName, defaultTagline, launchDate, cycleDays: _c ? +_c : 360, supportsVar: _v !== '0', initialLives: _l === '' ? 5 : +_l, lowerIsBetter: _lb === '1', mechanic: { c: 'club_search', g: 'grid_lineup', q: 'quick_tap' }[_m] || 'player_search', friction: _f ? 'low' : 'standard', maxScore: _ms === '' ? 10 : +_ms${derivedProps} };`,
    '});',
  ].join('\n');
  let out = rawSource.replace(match[0], replacement);
  if (hasDerivedForEach) {
    out = out.replace(
      /\nGAMES_REGISTRY\.forEach\(\(g\) => \{\s*g\.nameKey = `game_\$\{g\.id\}`;\s*g\.taglineKey = `tagline_\$\{g\.id\}`;\s*g\.file = `\$\{g\.id\}\.html`;\s*\}\);/,
      ''
    );
  }
  return out;
}

function loadFallbackGamesFromCatalog(rootDir = ROOT) {
  const gamesPath = path.join(rootDir, 'games.json');
  const gamesList = JSON.parse(fs.readFileSync(gamesPath, 'utf8'));
  if (!Array.isArray(gamesList) || !gamesList.length) {
    throw new Error('games.json must be a non-empty array');
  }
  const requiredStringKeys = [
    'id',
    'category',
    'name',
    'name_es',
    'name_pt',
    'description',
    'description_es',
    'description_pt',
    'link',
    'link_es',
    'link_pt',
    'icon',
    'accentHex',
    'launchDate',
  ];
  return gamesList.map((g, idx) => {
    if (!g || typeof g !== 'object') {
      throw new Error(`games.json entry at index ${idx} must be an object`);
    }
    for (const key of requiredStringKeys) {
      if (typeof g[key] !== 'string' || !g[key].trim()) {
        throw new Error(
          `games.json entry '${g.id || idx}' must define a non-empty string '${key}'`
        );
      }
    }
    if (!Number.isInteger(g.initialLives) || g.initialLives < 0) {
      throw new Error(
        `games.json entry '${g.id}' must define a non-negative integer initialLives value (got ${g.initialLives})`
      );
    }
    if (!Number.isInteger(g.cycleDays) || g.cycleDays <= 0) {
      throw new Error(
        `games.json entry '${g.id}' must define a positive integer cycleDays value (got ${g.cycleDays})`
      );
    }
    const entry = {
      id: g.id,
      category: g.category,
      name: g.name,
      name_es: g.name_es,
      name_pt: g.name_pt,
      description: g.description,
      description_es: g.description_es,
      description_pt: g.description_pt,
      link: g.link,
      link_es: g.link_es,
      link_pt: g.link_pt,
      icon: g.icon,
      accentHex: g.accentHex,
      initialLives: g.initialLives,
    };
    if (typeof g.livesLabel === 'string' && g.livesLabel) {
      entry.livesLabel = g.livesLabel;
    }
    if (typeof g.livesLabel_es === 'string' && g.livesLabel_es) {
      entry.livesLabel_es = g.livesLabel_es;
    }
    if (typeof g.livesLabel_pt === 'string' && g.livesLabel_pt) {
      entry.livesLabel_pt = g.livesLabel_pt;
    }
    entry.launchDate = g.launchDate;
    entry.cycleDays = g.cycleDays;
    if (g.supportsPassAndPlay === true) {
      entry.supportsPassAndPlay = true;
    }
    if (typeof g.status === 'string' && g.status) {
      entry.status = g.status;
    }
    if (typeof g.active === 'boolean') {
      entry.active = g.active;
    }
    if (typeof g.isNew === 'boolean') {
      entry.isNew = g.isNew;
    }
    return entry;
  });
}

async function syncFallbackGamesInLobbySource(rawSource, fallbackGames) {
  const match = rawSource.match(/const FALLBACK_GAMES = \[[\s\S]*?\n {2}\];/);
  if (!match) {
    throw new Error('Could not locate FALLBACK_GAMES array in games/footy-lobby.js');
  }
  if (!Array.isArray(fallbackGames) || !fallbackGames.length) {
    throw new Error('fallbackGames must be a non-empty array');
  }
  const replacement = `const FALLBACK_GAMES = ${JSON.stringify(fallbackGames, null, 2)};`;
  const updated = rawSource.replace(match[0], replacement);
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

function compactFallbackGamesSource(rawSource) {
  const match = rawSource.match(/const FALLBACK_GAMES = \[[\s\S]*?\n {2}\];/);
  if (!match) return rawSource;
  const vm = require('vm');
  const arrExpr = match[0].replace(/^const FALLBACK_GAMES = /, '').replace(/;$/, '');
  const list = vm.runInNewContext(`(${arrExpr})`);
  if (!Array.isArray(list) || !list.length) return rawSource;
  const allowed = new Set([
    'id',
    'category',
    'name',
    'name_es',
    'name_pt',
    'description',
    'description_es',
    'description_pt',
    'link',
    'link_es',
    'link_pt',
    'icon',
    'accentHex',
    'initialLives',
    'livesLabel',
    'livesLabel_es',
    'livesLabel_pt',
    'launchDate',
    'cycleDays',
    'supportsPassAndPlay',
  ]);
  const canPack = list.every((g) => {
    const ks = Object.keys(g);
    if (!ks.every((k) => allowed.has(k))) return false;
    if (
      g.link !== `games/${g.id}.html` ||
      g.link_es !== `es/games/${g.id}.html` ||
      g.link_pt !== `pt/games/${g.id}.html`
    )
      return false;
    return ks.every((k) => !/[\t\n]/.test(String(g[k] ?? '')));
  });
  if (!canPack) return rawSource;
  const packed = list
    .map((g) =>
      [
        g.id,
        g.category || '',
        g.name,
        g.name_es,
        g.name_pt,
        g.description,
        g.description_es,
        g.description_pt,
        g.icon,
        g.accentHex,
        g.initialLives === 5 ? '' : g.initialLives,
        g.launchDate,
        g.cycleDays === 360 ? '' : g.cycleDays,
        g.livesLabel || '',
        g.livesLabel_es || '',
        g.livesLabel_pt || '',
        g.supportsPassAndPlay ? '1' : '',
      ].join('\t')
    )
    .join('\n');
  const replacement = [
    `const FALLBACK_GAMES = ${JSON.stringify(packed)}.split('\\n').map((_r) => {`,
    "  const [id, category, name, name_es, name_pt, description, description_es, description_pt, icon, accentHex, _l, launchDate, _c, _ll, _lles, _llpt, _pnp] = _r.split('\\t');",
    '  const _g = { id, category, name, name_es, name_pt, description, description_es, description_pt, link: `games/${id}.html`, link_es: `es/games/${id}.html`, link_pt: `pt/games/${id}.html`, icon, accentHex, initialLives: _l === "" ? 5 : +_l, launchDate, cycleDays: _c ? +_c : 360 };',
    '  if (_ll) _g.livesLabel = _ll;',
    '  if (_lles) _g.livesLabel_es = _lles;',
    '  if (_llpt) _g.livesLabel_pt = _llpt;',
    '  if (_pnp) _g.supportsPassAndPlay = true;',
    '  return _g;',
    '});',
  ].join('\n');
  return rawSource.replace(match[0], replacement);
}

function getBilingualI18nKeys() {
  const vm = require('vm');
  const raw = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const sb = { window: {}, document: {}, location: { pathname: '/' } };
  vm.runInNewContext(raw, sb);
  const T = sb.window.FootyI18n && sb.window.FootyI18n.TRANSLATIONS;
  if (!T || !T.en || !T.es || !T.pt) return new Set();
  return new Set(Object.keys(T.en).filter((k) => T.es[k] !== undefined && T.pt[k] !== undefined));
}

function compactRedundantI18nFallbacks(rawSource, bilingualKeys) {
  if (!bilingualKeys || bilingualKeys.size === 0) return rawSource;
  let out = rawSource.replace(
    /((?:\bFootyI18n\.t|\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\btr|\bt))\(\s*'([^']+)'\s*,\s*(?:isEs\w*|isSpanish\w*(?:\(\))?|es|(?:lang|l)\s*===\s*'es')\s*\?\s*(['"`])(?:\\.|(?!\3).)*?\3\s*:\s*((['"`])(?:\\.|(?!\5).)*?\5)/gs,
    (match, fn, key, _esQ, enLiteral) =>
      bilingualKeys.has(key) ? `${fn}('${key}', ${enLiteral}` : match
  );
  out = out.replace(
    /((?:\bFootyI18n\.t|\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\btr|\bt))\(\s*'([^']+)'\s*,\s*_(?:fb|m|s|d)Pick\([\s\S]*?\)\s*\)/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}')` : match)
  );
  out = out.replace(
    /((?:\bFootyI18n\.t|\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\bloc|\btr|\bt))\(\s*'([^']+)'\s*,\s*(['"`])(?:\\.|(?!\3)[^`$])*\3\s*\)/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}')` : match)
  );
  out = out.replace(
    /((?:\bFootyI18n\.t|\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\bloc|\btr|\bt))\(\s*'([^']+)'\s*,\s*`(?:[^`$\\]|\\.|\$\{[a-zA-Z0-9_.?+\s]+\})*`\s*\)/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}')` : match)
  );
  out = out.replace(
    /((?:\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\bloc|\btr))\(\s*'([^']+)'\s*,\s*(['"`])(?:\\.|(?!\3)[^`$])*\3\s*,/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}','',` : match)
  );
  out = out.replace(
    /((?:\b_tKey|\buiT|\bvarT|\bstatsT|\b_settingsT|\bloc|\btr))\(\s*'([^']+)'\s*,\s*`(?:[^`$\\]|\\.|\$\{[a-zA-Z0-9_.?+\s]+\})*`\s*,/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}','',` : match)
  );
  out = out.replace(
    /((?:\bFootyI18n\.t|\buiT|\bvarT|\bstatsT|\b_settingsT|\bt))\(\s*'([^']+)'\s*,\s*(\{[^}]*\})\s*,\s*(?:(?:isEs\w*|isSpanish\w*(?:\(\))?|es|lang\s*===\s*'es')\s*\?\s*(['"`])(?:\\.|(?!\4).)*?\4\s*:\s*)?(['"`])(?:\\.|(?!\5).)*?\5\s*\)/gs,
    (match, fn, key, params) => (bilingualKeys.has(key) ? `${fn}('${key}',${params})` : match)
  );
  out = out.replace(
    /(\bt)\(\s*'([^']+)'\s*,\s*(['"`])(?:\\.|(?!\3)[^`$])*\3\s*,\s*(['"`])(?:\\.|(?!\4)[^`$])*\4\s*\)/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}')` : match)
  );
  out = out.replace(
    /(\bi18nText)\(\s*'([^']+)'\s*,\s*null\s*,\s*(?:isSpanishLocale\(\)\s*\?\s*(['"`])(?:\\.|(?!\3).)*?\3\s*:\s*)?(['"`])(?:\\.|(?!\4)[^`$])*\4\s*\)/gs,
    (match, fn, key) => (bilingualKeys.has(key) ? `${fn}('${key}')` : match)
  );
  out = out.replace(
    /(\bi18nText)\(\s*([^?,)]+\?\s*'([^']+)'\s*:\s*'([^']+)')\s*,\s*null\s*,\s*`(?:[^`$\\]|\\.|\$\{[^}]+\})*`\s*\)/gs,
    (match, fn, keyExpr, k1, k2) =>
      bilingualKeys.has(k1) && bilingualKeys.has(k2) ? `${fn}(${keyExpr})` : match
  );
  out = out.replace(
    /(\bi18nText)\(\s*'([^']+)'\s*,\s*(\{[^}]*\})\s*,\s*`(?:[^`$\\]|\\.|\$\{[^}]+\})*`\s*\)/gs,
    (match, fn, key, params) => (bilingualKeys.has(key) ? `${fn}('${key}',${params},'')` : match)
  );
  out = out.replace(
    /(\buiT)\(\s*([^?,)]+\?\s*'([^']+)'\s*:\s*'([^']+)')\s*,\s*(\{[^}]*\})\s*,\s*`(?:[^`$\\]|\\.|\$\{[^}]+\})*`\s*\)/gs,
    (match, fn, keyExpr, k1, k2, params) =>
      bilingualKeys.has(k1) && bilingualKeys.has(k2) ? `${fn}(${keyExpr},${params})` : match
  );
  out = out.replace(
    /(\b_tKey|\buiT|\bstatsT|\btr)\(\s*([^?,)]+\?\s*'([^']+)'\s*:\s*'([^']+)')\s*,\s*`(?:[^`$\\]|\\.|\$\{[^}]+\})*`\s*\)/gs,
    (match, fn, keyExpr, k1, k2) =>
      bilingualKeys.has(k1) && bilingualKeys.has(k2) ? `${fn}(${keyExpr})` : match
  );
  out = out.replace(
    /(\b_tKey|\buiT|\bstatsT|\btr)\(\s*([^?,)]+\?\s*'([^']+)'\s*:\s*'([^']+)')\s*,\s*`(?:[^`$\\]|\\.|\$\{[^}]+\})*`\s*,/gs,
    (match, fn, keyExpr, k1, k2) =>
      bilingualKeys.has(k1) && bilingualKeys.has(k2) ? `${fn}(${keyExpr},'',` : match
  );
  out = out.replace(
    /(\bstatsT|\b_tKey|\buiT)\(\s*([^?,)]+\?\s*'([^']+)'\s*:\s*'([^']+)')\s*,\s*[^?,)]+\?\s*isEs\w*\s*\?\s*'[^']+'\s*:\s*'[^']+'\s*:\s*isEs\w*\s*\?\s*'[^']+'\s*:\s*'[^']+'\s*\)/gs,
    (match, fn, keyExpr, k1, k2) =>
      bilingualKeys.has(k1) && bilingualKeys.has(k2) ? `${fn}(${keyExpr})` : match
  );
  return out;
}
function compactPlayersManifestExpr(manifestObj) {
  const split2 = Array.isArray(manifestObj?.split2) ? manifestObj.split2 : [];
  const split3 = Array.isArray(manifestObj?.split3) ? manifestObj.split3 : [];
  const encode = (arr, len) => {
    if (arr.length === 0) return '[]';
    if (arr.every((s) => typeof s === 'string' && s.length === len)) {
      return `${JSON.stringify(arr.join(''))}.match(/${'.'.repeat(len)}/g)`;
    }
    return JSON.stringify(arr);
  };
  return `({split2:${encode(split2, 2)},split3:${encode(split3, 3)}})`;
}

function injectPushBuildConfig(source, env = process.env) {
  let out = source;
  const vapidKey =
    typeof env?.PLAYMAKER_VAPID_PUBLIC_KEY === 'string'
      ? env.PLAYMAKER_VAPID_PUBLIC_KEY.trim()
      : '';
  if (vapidKey) {
    if (vapidKey === DUMMY_CODELAB_VAPID_KEY) {
      throw new Error(
        'Refusing to build with PLAYMAKER_VAPID_PUBLIC_KEY set to the dummy codelab VAPID key.'
      );
    }
    out = out.replace(
      /^export const PUSH_VAPID_PUBLIC_KEY = ['"][^'"]*['"];/m,
      `export const PUSH_VAPID_PUBLIC_KEY = ${JSON.stringify(vapidKey)};`
    );
  }
  const pushOrigin =
    typeof env?.PLAYMAKER_PUSH_API_ORIGIN === 'string'
      ? env.PLAYMAKER_PUSH_API_ORIGIN.trim().replace(/\/+$/, '')
      : '';
  if (pushOrigin) {
    out = out.replace(
      /^export const PUSH_API_ORIGIN = ['"][^'"]*['"];/m,
      `export const PUSH_API_ORIGIN = ${JSON.stringify(pushOrigin)};`
    );
  }
  return out;
}

async function buildFootyUiJs(
  bilingualKeys,
  cssContext = { sharedRootVars: new Set(), activeCssAliases: [] }
) {
  const jsDir = path.join(ROOT, 'src', 'footy-ui', 'js');
  const gamesDir = path.join(ROOT, 'games');
  const devOutfile = path.join(gamesDir, 'footy-ui.js');
  const manifestPath = path.join(gamesDir, 'catalog', 'players', '_manifest.json');
  const playersManifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const playersManifestJson = JSON.stringify(playersManifestObj);
  const playersManifestMinExpr = compactPlayersManifestExpr(playersManifestObj);
  const registryMetaMap = loadGamesRegistryMetadataMap();

  const chunks = [];
  for (const modName of FOOTY_UI_JS_MODULES) {
    let raw = fs.readFileSync(path.join(jsDir, modName), 'utf8');
    if (modName === 'registry.js') {
      raw = injectRegistryMetadataIntoSource(raw, registryMetaMap);
    }
    if (modName === 'reminders.js') {
      raw = injectPushBuildConfig(raw);
    }
    const body = stripModuleSyntax(raw).replace(
      /\b__FOOTY_PLAYERS_MANIFEST__\b/g,
      playersManifestJson
    );
    chunks.push(`  // ── Module: src/footy-ui/js/${modName} ──\n${body}`);
  }

  const assembled = [
    '/*',
    ' * Generated from src/footy-ui/js/ via `npm run build:runtime` — edit modular sources, not this file.',
    ' */',
    '(function () {',
    "  'use strict';",
    '',
    chunks.join('\n\n'),
    '})();',
    '',
  ].join('\n');

  const devContent = await prettier.format(assembled, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });

  const minResult = await esbuild.build({
    entryPoints: {
      'footy-ui.min': path.join(jsDir, 'index.js'),
      'footy-shell.min': path.join(jsDir, 'shell.js'),
    },
    bundle: true,
    format: 'esm',
    splitting: true,
    outdir: gamesDir,
    chunkNames: 'chunks/[name]-[hash]',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    plugins: [
      {
        name: 'compact-runtime-tables',
        setup(build) {
          build.onResolve({ filter: /\.css$/ }, (args) => {
            const absPath = path.resolve(args.resolveDir, args.path);
            return {
              path: path.relative(ROOT, absPath).split(path.sep).join('/'),
              namespace: 'fa-lazy-css',
            };
          });
          build.onLoad({ filter: /.*/, namespace: 'fa-lazy-css' }, (args) => {
            const absPath = path.resolve(ROOT, args.path);
            const cssMinResult = esbuild.buildSync({
              entryPoints: [absPath],
              bundle: true,
              minify: true,
              external: ['./fonts/*'],
              legalComments: 'none',
              write: false,
            });
            let css = compactMinifiedCss(
              cssMinResult.outputFiles[0].text,
              cssContext.sharedRootVars
            );
            for (const [varName, literal] of cssContext.activeCssAliases || []) {
              css = css.replaceAll(literal, `var(${varName})`);
            }
            const id = path.basename(absPath, '.css');
            return {
              contents: `import { injectCss } from './inject-css.js';\ninjectCss(${JSON.stringify(id)}, ${JSON.stringify(css)});\n`,
              resolveDir: jsDir,
              loader: 'js',
            };
          });
          build.onLoad({ filter: /[/\\]normalization\.js$/ }, (args) => ({
            contents: compactDiacriticMapSource(fs.readFileSync(args.path, 'utf8')),
            loader: 'js',
          }));
          build.onLoad({ filter: /[/\\]registry\.js$/ }, (args) => ({
            contents: compactRegistrySource(
              injectRegistryMetadataIntoSource(fs.readFileSync(args.path, 'utf8'), registryMetaMap)
            ),
            loader: 'js',
          }));
          build.onLoad({ filter: /[/\\]src[/\\]footy-ui[/\\]js[/\\][^/\\]+\.js$/ }, (args) => {
            let contents = compactRedundantI18nFallbacks(
              fs.readFileSync(args.path, 'utf8'),
              bilingualKeys
            );
            const base = path.basename(args.path);
            if (base === 'catalog.js') {
              contents = contents.replace(
                /\b__FOOTY_PLAYERS_MANIFEST__\b/g,
                playersManifestMinExpr
              );
            }
            if (base === 'state.js') {
              contents = contents.replace(
                /^import\s+\{\s*normalizeStr\s*\}\s+from\s+'\.\/normalization\.js';\n?/m,
                'const normalizeStr = (s) => globalThis.FootyUI.normalizeStr(s);\n'
              );
            }
            if (base === 'var.js') {
              contents = contents.replace(
                /^import\s+\{\s*normalizeStr\s*\}\s+from\s+'\.\/normalization\.js';\n?/m,
                'const normalizeStr = globalThis.FootyUI.normalizeStr;\n'
              );
            }
            if (base === 'reminders.js') {
              contents = injectPushBuildConfig(contents).replace(
                /^import\s+\{\s*FootyDailyProgress\s*\}\s+from\s+'\.\/daily-progress\.js';\n?/m,
                'const FootyDailyProgress = globalThis.FootyUI.FootyDailyProgress;\n'
              );
            }
            if (base === 'stats.js' || base === 'onboarding.js') {
              contents = contents
                .replace(
                  /^import\s+\{\s*FootyStorage\s*\}\s+from\s+'\.\/storage\.js';\n?/m,
                  'const FootyStorage = globalThis.FootyUI.FootyStorage;\n'
                )
                .replace(
                  /^import\s+\{\s*FootyDailyProgress\s*\}\s+from\s+'\.\/daily-progress\.js';\n?/m,
                  'const FootyDailyProgress = globalThis.FootyUI.FootyDailyProgress;\n'
                );
            }
            return { contents, loader: 'js' };
          });
        },
      },
    ],
    write: false,
  });

  const esmOutputs = minResult.outputFiles
    .map((file) => {
      const relOut = path.relative(ROOT, file.path).split(path.sep).join('/');
      const content = compactMinJsInlineStyles(compactHtmlTemplateWhitespace(file.text));
      return { relOut, absOut: file.path, content };
    })
    .sort((a, b) => a.relOut.localeCompare(b.relOut));

  return [{ relOut: 'games/footy-ui.js', absOut: devOutfile, content: devContent }, ...esmOutputs];
}

async function buildFootyShellJs() {
  const jsDir = path.join(ROOT, 'src', 'footy-ui', 'js');
  const devOutfile = path.join(ROOT, 'games', 'footy-shell.js');
  const registryMetaMap = loadGamesRegistryMetadataMap();

  const chunks = [];
  for (const modName of FOOTY_SHELL_JS_MODULES) {
    let raw = fs.readFileSync(path.join(jsDir, modName), 'utf8');
    if (modName === 'registry.js') {
      raw = injectRegistryMetadataIntoSource(raw, registryMetaMap);
    }
    if (modName === 'reminders.js') {
      raw = injectPushBuildConfig(raw);
    }
    const body = stripModuleSyntax(raw);
    chunks.push(`  // ── Module: src/footy-ui/js/${modName} ──\n${body}`);
  }

  const assembled = [
    '/*',
    ' * Generated from src/footy-ui/js/ via `npm run build:runtime` — edit modular sources, not this file.',
    ' */',
    '(function () {',
    "  'use strict';",
    '',
    chunks.join('\n\n'),
    '})();',
    '',
  ].join('\n');

  const devContent = await prettier.format(assembled, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });

  return [{ relOut: 'games/footy-shell.js', absOut: devOutfile, content: devContent }];
}

function compactMinifiedCss(minCss, sharedRootVars) {
  const rootMatch = minCss.match(/:root\{([^}]+)\}/);
  const rootVars = new Set(sharedRootVars || []);
  if (rootMatch) {
    for (const m of rootMatch[1].matchAll(/(--fa-[a-z0-9-]+):/g)) {
      rootVars.add(m[1]);
    }
  }
  rootVars.delete('--fa-text-placeholder');
  let out = minCss
    .replace(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9]*\.?[0-9]+)\)/g, rgbaToHex)
    .replace(/var\((--fa-[a-z0-9-]+),[^()]+\)/g, (m, v) => (rootVars.has(v) ? `var(${v})` : m));
  const parts = out.split(/("[^"]*"|'[^']*')/);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/,\s+/g, ',')
      .replace(/\s+!important/g, '!important')
      .replace(/(--[a-z0-9-]+):\s+/g, '$1:');
  }
  return parts.join('');
}

function buildFootyUiCss() {
  const criticalEntry = path.join(ROOT, 'src', 'footy-ui', 'css', 'index.css');
  const criticalDevOutfile = path.join(ROOT, 'games', 'footy-ui.css');
  const criticalMinOutfile = path.join(ROOT, 'games', 'footy-ui.min.css');

  const deferredEntry = path.join(ROOT, 'src', 'footy-ui', 'css', 'deferred.css');
  const deferredDevOutfile = path.join(ROOT, 'games', 'footy-ui-deferred.css');
  const deferredMinOutfile = path.join(ROOT, 'games', 'footy-ui-deferred.min.css');

  const lobbyCriticalEntry = path.join(ROOT, 'src', 'footy-ui', 'css', 'lobby-critical.css');
  const lobbyCriticalDevOutfile = path.join(ROOT, 'games', 'footy-lobby-critical.css');
  const lobbyCriticalMinOutfile = path.join(ROOT, 'games', 'footy-lobby-critical.min.css');

  const lobbyDeferredEntry = path.join(ROOT, 'src', 'footy-ui', 'css', 'lobby-deferred.css');
  const lobbyDeferredDevOutfile = path.join(ROOT, 'games', 'footy-lobby-deferred.css');
  const lobbyDeferredMinOutfile = path.join(ROOT, 'games', 'footy-lobby-deferred.min.css');

  const gameplayDeferredEntry = path.join(ROOT, 'src', 'footy-ui', 'css', 'gameplay-deferred.css');
  const gameplayDeferredDevOutfile = path.join(ROOT, 'games', 'footy-gameplay-deferred.css');
  const gameplayDeferredMinOutfile = path.join(ROOT, 'games', 'footy-gameplay-deferred.min.css');

  const banner =
    '/* Generated from src/footy-ui/css/ via `npm run build:runtime` — edit modular sources, not this file. */\n';

  const criticalDevResult = esbuild.buildSync({
    entryPoints: [criticalEntry],
    bundle: true,
    minify: false,
    external: ['./fonts/*'],
    write: false,
    outfile: criticalDevOutfile,
  });
  const criticalDevContent = banner + criticalDevResult.outputFiles[0].text;

  const criticalMinResult = esbuild.buildSync({
    entryPoints: [criticalEntry],
    bundle: true,
    minify: true,
    external: ['./fonts/*'],
    legalComments: 'none',
    write: false,
    outfile: criticalMinOutfile,
  });

  const deferredDevResult = esbuild.buildSync({
    entryPoints: [deferredEntry],
    bundle: true,
    minify: false,
    external: ['./fonts/*'],
    write: false,
    outfile: deferredDevOutfile,
  });
  const deferredDevContent = banner + deferredDevResult.outputFiles[0].text;

  const deferredMinResult = esbuild.buildSync({
    entryPoints: [deferredEntry],
    bundle: true,
    minify: true,
    external: ['./fonts/*'],
    legalComments: 'none',
    write: false,
    outfile: deferredMinOutfile,
  });

  const lobbyCriticalDevResult = esbuild.buildSync({
    entryPoints: [lobbyCriticalEntry],
    bundle: true,
    minify: false,
    external: ['./fonts/*'],
    write: false,
    outfile: lobbyCriticalDevOutfile,
  });
  const lobbyCriticalDevContent = banner + lobbyCriticalDevResult.outputFiles[0].text;

  const lobbyCriticalMinResult = esbuild.buildSync({
    entryPoints: [lobbyCriticalEntry],
    bundle: true,
    minify: true,
    external: ['./fonts/*'],
    legalComments: 'none',
    write: false,
    outfile: lobbyCriticalMinOutfile,
  });

  const lobbyDeferredDevResult = esbuild.buildSync({
    entryPoints: [lobbyDeferredEntry],
    bundle: true,
    minify: false,
    external: ['./fonts/*'],
    write: false,
    outfile: lobbyDeferredDevOutfile,
  });
  const lobbyDeferredDevContent = banner + lobbyDeferredDevResult.outputFiles[0].text;

  const lobbyDeferredMinResult = esbuild.buildSync({
    entryPoints: [lobbyDeferredEntry],
    bundle: true,
    minify: true,
    external: ['./fonts/*'],
    legalComments: 'none',
    write: false,
    outfile: lobbyDeferredMinOutfile,
  });

  const gameplayDeferredDevResult = esbuild.buildSync({
    entryPoints: [gameplayDeferredEntry],
    bundle: true,
    minify: false,
    external: ['./fonts/*'],
    write: false,
    outfile: gameplayDeferredDevOutfile,
  });
  const gameplayDeferredDevContent = banner + gameplayDeferredDevResult.outputFiles[0].text;

  const gameplayDeferredMinResult = esbuild.buildSync({
    entryPoints: [gameplayDeferredEntry],
    bundle: true,
    minify: true,
    external: ['./fonts/*'],
    legalComments: 'none',
    write: false,
    outfile: gameplayDeferredMinOutfile,
  });

  const criticalRawMin = criticalMinResult.outputFiles[0].text;
  const criticalRootMatch = criticalRawMin.match(/:root\{([^}]+)\}/);
  const sharedRootVars = new Set(
    criticalRootMatch
      ? Array.from(criticalRootMatch[1].matchAll(/(--fa-[a-z0-9-]+):/g), (m) => m[1])
      : []
  );

  let criticalMinContent = compactMinifiedCss(criticalRawMin, sharedRootVars);
  let lobbyCriticalMinContent = compactMinifiedCss(
    lobbyCriticalMinResult.outputFiles[0].text,
    sharedRootVars
  );
  let deferredMinContent = compactMinifiedCss(
    deferredMinResult.outputFiles[0].text,
    sharedRootVars
  );
  let lobbyDeferredMinContent = compactMinifiedCss(
    lobbyDeferredMinResult.outputFiles[0].text,
    sharedRootVars
  );
  let gameplayDeferredMinContent = compactMinifiedCss(
    gameplayDeferredMinResult.outputFiles[0].text,
    sharedRootVars
  );

  const cssAliases = [
    ['--_fm', 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace'],
    ['--_fg', 'Plus Jakarta Sans,sans-serif'],
    ['--_e1', 'cubic-bezier(.4,0,.2,1)'],
    ['--_e2', 'cubic-bezier(.34,1.56,.64,1)'],
  ];
  const cssDir = path.join(ROOT, 'src', 'footy-ui', 'css');
  const lazyCssRawCorpus = fs
    .readdirSync(cssDir)
    .filter(
      (name) =>
        name.endsWith('.css') &&
        name !== 'index.css' &&
        name !== 'lobby-critical.css' &&
        name !== 'deferred.css' &&
        name !== 'lobby-deferred.css' &&
        name !== 'gameplay-deferred.css'
    )
    .map((name) => {
      const res = esbuild.buildSync({
        entryPoints: [path.join(cssDir, name)],
        bundle: true,
        minify: true,
        external: ['./fonts/*'],
        legalComments: 'none',
        write: false,
      });
      return compactMinifiedCss(res.outputFiles[0].text, sharedRootVars);
    })
    .join('\n');

  const rootDefs = [];
  const activeCssAliases = [];
  for (const [varName, literal] of cssAliases) {
    const totalOccurrences =
      criticalMinContent.split(literal).length -
      1 +
      (lobbyCriticalMinContent.split(literal).length - 1) +
      (deferredMinContent.split(literal).length - 1) +
      (lobbyDeferredMinContent.split(literal).length - 1) +
      (gameplayDeferredMinContent.split(literal).length - 1) +
      (lazyCssRawCorpus.split(literal).length - 1);
    if (totalOccurrences > 3) {
      rootDefs.push(`${varName}:${literal}`);
      activeCssAliases.push([varName, literal]);
      criticalMinContent = criticalMinContent.replaceAll(literal, `var(${varName})`);
      lobbyCriticalMinContent = lobbyCriticalMinContent.replaceAll(literal, `var(${varName})`);
      deferredMinContent = deferredMinContent.replaceAll(literal, `var(${varName})`);
      lobbyDeferredMinContent = lobbyDeferredMinContent.replaceAll(literal, `var(${varName})`);
      gameplayDeferredMinContent = gameplayDeferredMinContent.replaceAll(
        literal,
        `var(${varName})`
      );
    }
  }
  if (rootDefs.length > 0) {
    criticalMinContent = `:root{${rootDefs.join(';')}}` + criticalMinContent;
  }

  return {
    sharedRootVars,
    activeCssAliases,
    outputs: [
      { relOut: 'games/footy-ui.css', absOut: criticalDevOutfile, content: criticalDevContent },
      { relOut: 'games/footy-ui.min.css', absOut: criticalMinOutfile, content: criticalMinContent },
      {
        relOut: 'games/footy-lobby-critical.css',
        absOut: lobbyCriticalDevOutfile,
        content: lobbyCriticalDevContent,
      },
      {
        relOut: 'games/footy-lobby-critical.min.css',
        absOut: lobbyCriticalMinOutfile,
        content: lobbyCriticalMinContent,
      },
      {
        relOut: 'games/footy-ui-deferred.css',
        absOut: deferredDevOutfile,
        content: deferredDevContent,
      },
      {
        relOut: 'games/footy-ui-deferred.min.css',
        absOut: deferredMinOutfile,
        content: deferredMinContent,
      },
      {
        relOut: 'games/footy-lobby-deferred.css',
        absOut: lobbyDeferredDevOutfile,
        content: lobbyDeferredDevContent,
      },
      {
        relOut: 'games/footy-lobby-deferred.min.css',
        absOut: lobbyDeferredMinOutfile,
        content: lobbyDeferredMinContent,
      },
      {
        relOut: 'games/footy-gameplay-deferred.css',
        absOut: gameplayDeferredDevOutfile,
        content: gameplayDeferredDevContent,
      },
      {
        relOut: 'games/footy-gameplay-deferred.min.css',
        absOut: gameplayDeferredMinOutfile,
        content: gameplayDeferredMinContent,
      },
    ],
  };
}

function loadLocaleGlossary(locale, rootDir = ROOT) {
  const catalog = loadLocaleCatalog(locale, rootDir);
  if (!catalog || !catalog.glossary) {
    throw new Error(`Missing glossary in data/i18n/${locale}.json`);
  }
  return catalog.glossary;
}

function loadEsGlossary(rootDir = ROOT) {
  return loadLocaleGlossary('es', rootDir);
}

function loadPtGlossary(rootDir = ROOT) {
  return loadLocaleGlossary('pt', rootDir);
}

function mergeGlossaryNationalities(glossary) {
  return {
    ...(glossary.nationalities || {}),
    ...(glossary.additional_nationalities || {}),
  };
}

function buildEsGlossaryMapsSource(glossary, locale = 'es') {
  const isPt = locale === 'pt';
  const matchdayExpr = isPt ? "(m[1] || m[2]) + 'ª Rodada'" : "'Jornada ' + (m[1] || m[2])";
  const leg2Label = isPt ? ' (Volta)' : ' (Vuelta)';
  const posGroups = new Map();
  for (const [key, val] of Object.entries(glossary.positions || {})) {
    if (!posGroups.has(val)) posGroups.set(val, []);
    posGroups.get(val).push(key);
  }
  const posRows = Array.from(posGroups.entries()).map(
    ([label, keys]) => `${keys.join('|')};${label}`
  );
  const posLines = posRows.map(
    (row, idx) =>
      `    ${JSON.stringify(row + (idx < posRows.length - 1 ? '\n' : ''))}${idx < posRows.length - 1 ? ' +' : ''}`
  );

  const natMap = mergeGlossaryNationalities(glossary);
  const demMap = glossary.demonyms_by_country || {};
  const allCountryKeys = Array.from(new Set([...Object.keys(natMap), ...Object.keys(demMap)]));
  const countryGroups = new Map();
  for (const key of allCountryKeys) {
    const hasNat = Object.prototype.hasOwnProperty.call(natMap, key);
    const natRaw = hasNat ? natMap[key] : null;
    const natCode = !hasNat ? '-' : natRaw === key ? '' : natRaw;
    const dem = demMap[key] || '';
    const sig = `${natCode}\t${dem}`;
    if (!countryGroups.has(sig)) countryGroups.set(sig, { keys: [], natCode, dem });
    countryGroups.get(sig).keys.push(key);
  }
  const countryRows = Array.from(countryGroups.values())
    .map(
      ({ keys, natCode, dem }) =>
        `${keys.join('|')}${dem ? `;${natCode};${dem}` : natCode ? `;${natCode}` : ''}`
    )
    .sort();
  const countryLines = countryRows.map(
    (row, idx) =>
      `    ${JSON.stringify(row + (idx < countryRows.length - 1 ? '\n' : ''))}${idx < countryRows.length - 1 ? ' +' : ''}`
  );

  const roundGroups = new Map();
  for (const [key, val] of Object.entries(glossary.match_rounds || {})) {
    if (!roundGroups.has(val)) roundGroups.set(val, []);
    roundGroups.get(val).push(key);
  }
  const roundRows = Array.from(roundGroups.entries()).map(
    ([val, keys]) => `${keys.join('|')};${val}`
  );
  const roundLines = roundRows.map(
    (row, idx) =>
      `    ${JSON.stringify(row + (idx < roundRows.length - 1 ? '\n' : ''))}${idx < roundRows.length - 1 ? ' +' : ''}`
  );

  const zonesObj = glossary.zones || {};
  const zoneLines = Object.entries(zonesObj).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`);
  const formModsObj = glossary.formation_modifiers || {};
  const formModLines = Object.entries(formModsObj).map(([k, v]) => {
    const keyOut = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
    return `    ${keyOut}: ${JSON.stringify(v)},`;
  });

  return [
    'const POSITIONS_ES = {};',
    '  const _fill = (t, s) =>',
    '    _each(s, (k, v) => {',
    "      k.split('|').forEach((n) => {",
    '        t[n] = v;',
    '      });',
    '    });',
    '  _fill(',
    '    POSITIONS_ES,',
    ...posLines,
    '  );',
    '',
    '  const NATIONALITIES_ES = {};',
    '  const DEMONYMS_ES = {};',
    '  _each(',
    ...countryLines,
    '    ,',
    '    (keys, nat, dem) => {',
    "      keys.split('|').forEach((k) => {",
    "        if (nat !== '-') NATIONALITIES_ES[k] = (typeof nat === 'string' && nat) || k;",
    "        if (typeof dem === 'string' && dem) DEMONYMS_ES[k] = dem;",
    '      });',
    '    }',
    '  );',
    '',
    '  const ZONES_ES = {',
    ...zoneLines,
    '  };',
    '',
    '  const _tx = (map, val, lang, upper) => {',
    "    if (!val) return '';",
    `    return (lang || getLang()) === '${locale}'`,
    '      ? map[upper ? String(val).trim().toUpperCase() : val] || val',
    '      : val;',
    '  };',
    '  const translateZone = (z, l) => _tx(ZONES_ES, z, l, true);',
    '  const translatePosition = (p, l) => _tx(POSITIONS_ES, p, l);',
    '  const translateNationality = (n, l) => _tx(NATIONALITIES_ES, n, l);',
    '  const translateDemonym = (n, l) => _tx(DEMONYMS_ES, n, l);',
    '',
    '  const MATCH_ROUNDS_ES = {};',
    '  _fill(',
    '    MATCH_ROUNDS_ES,',
    ...roundLines,
    '  );',
    '',
    '  function translateMatchRound(round, lang) {',
    "    if (!round) return '';",
    '    const raw = String(round).trim();',
    `    if ((lang || getLang()) !== '${locale}') return raw;`,
    '    const m = raw.match(/^(?:(\\d+)\\.\\s*matchday|matchday\\s*(\\d+))$/i);',
    `    if (m) return ${matchdayExpr};`,
    '    const leg = raw.match(/\\s+(1st|2nd)\\s+leg$/i);',
    '    const base = leg ? raw.slice(0, leg.index).trim() : raw;',
    '    const tx = MATCH_ROUNDS_ES[base.toLowerCase()];',
    `    if (tx) return tx + (leg ? (leg[1][0] === '1' ? ' (Ida)' : '${leg2Label}') : '');`,
    '    const g = raw.match(/^group\\s+([a-z0-9]+)$/i);',
    "    return g ? 'Grupo ' + g[1].toUpperCase() : raw;",
    '  }',
    '',
    '  const FORM_MODS_ES = {',
    ...formModLines,
    '  };',
    '',
    '  function translateFormation(formation, lang) {',
    "    if (!formation) return '';",
    '    const raw = String(formation).trim();',
    `    return (lang || getLang()) === '${locale}'`,
    '      ? raw.replace(',
    '          /\\b(double\\s+6|diamond|attacking|defending|flat)\\b/gi,',
    "          (m) => FORM_MODS_ES[m.toLowerCase().replace(/\\s+/, ' ')] || m",
    '        )',
    '      : raw;',
    '  }',
    '',
    '',
  ].join('\n');
}

function buildMultiLocaleGlossaryMapsSource(esGlossary, ptGlossary) {
  const buildMaps = (glossary, suffix) => {
    const posGroups = new Map();
    for (const [key, val] of Object.entries(glossary.positions || {})) {
      if (!posGroups.has(val)) posGroups.set(val, []);
      posGroups.get(val).push(key);
    }
    const posRows = Array.from(posGroups.entries()).map(
      ([label, keys]) => `${keys.join('|')};${label}`
    );
    const posLines = posRows.map(
      (row, idx) =>
        `    ${JSON.stringify(row + (idx < posRows.length - 1 ? '\n' : ''))}${idx < posRows.length - 1 ? ' +' : ''}`
    );

    const natMap = mergeGlossaryNationalities(glossary);
    const demMap = glossary.demonyms_by_country || {};
    const allCountryKeys = Array.from(new Set([...Object.keys(natMap), ...Object.keys(demMap)]));
    const countryGroups = new Map();
    for (const key of allCountryKeys) {
      const hasNat = Object.prototype.hasOwnProperty.call(natMap, key);
      const natRaw = hasNat ? natMap[key] : null;
      const natCode = !hasNat ? '-' : natRaw === key ? '' : natRaw;
      const dem = demMap[key] || '';
      const sig = `${natCode}\t${dem}`;
      if (!countryGroups.has(sig)) countryGroups.set(sig, { keys: [], natCode, dem });
      countryGroups.get(sig).keys.push(key);
    }
    const countryRows = Array.from(countryGroups.values())
      .map(({ keys, natCode, dem }) => `${keys.join('|')};${natCode};${dem}`)
      .sort();
    const countryLines = countryRows.map(
      (row, idx) =>
        `    ${JSON.stringify(row + (idx < countryRows.length - 1 ? '\n' : ''))}${idx < countryRows.length - 1 ? ' +' : ''}`
    );

    const roundGroups = new Map();
    for (const [key, val] of Object.entries(glossary.match_rounds || {})) {
      if (!roundGroups.has(val)) roundGroups.set(val, []);
      roundGroups.get(val).push(key);
    }
    const roundRows = Array.from(roundGroups.entries()).map(
      ([val, keys]) => `${keys.join('|')};${val}`
    );
    const roundLines = roundRows.map(
      (row, idx) =>
        `    ${JSON.stringify(row + (idx < roundRows.length - 1 ? '\n' : ''))}${idx < roundRows.length - 1 ? ' +' : ''}`
    );

    const zonesObj = glossary.zones || {};
    const zoneLines = Object.entries(zonesObj).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`);
    const formModsObj = glossary.formation_modifiers || {};
    const formModLines = Object.entries(formModsObj).map(([k, v]) => {
      const keyOut = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
      return `    ${keyOut}: ${JSON.stringify(v)},`;
    });

    return [
      `  const POSITIONS_${suffix} = {};`,
      ...(suffix === 'ES'
        ? [
            '  const _fill = (t, s) =>',
            '    _each(s, (k, v) => {',
            "      k.split('|').forEach((n) => {",
            '        t[n] = v;',
            '      });',
            '    });',
          ]
        : []),
      '  _fill(',
      `    POSITIONS_${suffix},`,
      ...posLines,
      '  );',
      '',
      `  const NATIONALITIES_${suffix} = {};`,
      `  const DEMONYMS_${suffix} = {};`,
      '  _each(',
      ...countryLines,
      '    ,',
      '    (keys, nat, dem) => {',
      "      keys.split('|').forEach((k) => {",
      `        if (nat !== '-') NATIONALITIES_${suffix}[k] = nat || k;`,
      `        if (dem) DEMONYMS_${suffix}[k] = dem;`,
      '      });',
      '    }',
      '  );',
      '',
      `  const ZONES_${suffix} = {`,
      ...zoneLines,
      '  };',
      '',
      `  const MATCH_ROUNDS_${suffix} = {};`,
      '  _fill(',
      `    MATCH_ROUNDS_${suffix},`,
      ...roundLines,
      '  );',
      '',
      `  const FORM_MODS_${suffix} = {`,
      ...formModLines,
      '  };',
      '',
    ];
  };

  const esLines = buildMaps(esGlossary, 'ES');
  // Preserve leading line format (`const POSITIONS_ES = {};` without extra indent) for indexOf anchor
  esLines[0] = 'const POSITIONS_ES = {};';
  const ptLines = buildMaps(ptGlossary, 'PT');

  return [
    ...esLines,
    ...ptLines,
    '  const _tx = (maps, val, lang, upper) => {',
    "    if (!val) return '';",
    '    const map = maps[lang || getLang()];',
    '    return map ? map[upper ? String(val).trim().toUpperCase() : val] || val : val;',
    '  };',
    '  const translateZone = (z, l) => _tx({ es: ZONES_ES, pt: ZONES_PT }, z, l, true);',
    '  const translatePosition = (p, l) => _tx({ es: POSITIONS_ES, pt: POSITIONS_PT }, p, l);',
    '  const translateNationality = (n, l) => _tx({ es: NATIONALITIES_ES, pt: NATIONALITIES_PT }, n, l);',
    '  const translateDemonym = (n, l) => _tx({ es: DEMONYMS_ES, pt: DEMONYMS_PT }, n, l);',
    '',
    '  function translateMatchRound(round, lang) {',
    "    if (!round) return '';",
    '    const raw = String(round).trim();',
    '    const active = lang || getLang();',
    "    if (active !== 'es' && active !== 'pt') return raw;",
    "    const isPt = active === 'pt';",
    '    const rounds = isPt ? MATCH_ROUNDS_PT : MATCH_ROUNDS_ES;',
    '    const m = raw.match(/^(?:(\\d+)\\.\\s*matchday|matchday\\s*(\\d+))$/i);',
    "    if (m) return isPt ? (m[1] || m[2]) + 'ª Rodada' : 'Jornada ' + (m[1] || m[2]);",
    '    const leg = raw.match(/\\s+(1st|2nd)\\s+leg$/i);',
    '    const base = leg ? raw.slice(0, leg.index).trim() : raw;',
    '    const tx = rounds[base.toLowerCase()];',
    "    if (tx) return tx + (leg ? (leg[1][0] === '1' ? ' (Ida)' : isPt ? ' (Volta)' : ' (Vuelta)') : '');",
    '    const g = raw.match(/^group\\s+([a-z0-9]+)$/i);',
    "    return g ? 'Grupo ' + g[1].toUpperCase() : raw;",
    '  }',
    '',
    '  function translateFormation(formation, lang) {',
    "    if (!formation) return '';",
    '    const raw = String(formation).trim();',
    '    const active = lang || getLang();',
    "    const mods = active === 'pt' ? FORM_MODS_PT : active === 'es' ? FORM_MODS_ES : null;",
    '    return mods',
    '      ? raw.replace(',
    '          /\\b(double\\s+6|diamond|attacking|defending|flat)\\b/gi,',
    "          (m) => mods[m.toLowerCase().replace(/\\s+/, ' ')] || m",
    '        )',
    '      : raw;',
    '  }',
    '',
    '',
  ].join('\n');
}

async function syncEsGlossaryInI18nSource(rawSource, glossary, ptGlossary = loadPtGlossary(ROOT)) {
  let sourceWithTranslations = rawSource;
  const transStart = sourceWithTranslations.indexOf('const TRANSLATIONS = {');
  const transEndMarker = '\n  };';
  const transEnd = sourceWithTranslations.indexOf(transEndMarker, transStart);
  if (transStart !== -1 && transEnd !== -1) {
    const localeBlocks = LOCALE_CODES.map((loc) => {
      const catalog = loadLocaleCatalog(loc, ROOT);
      const runtime = (catalog && catalog.runtime) || {};
      const sortedEntries = Object.keys(runtime)
        .sort()
        .map((k) => `      ${k}: ${JSON.stringify(runtime[k])},`)
        .join('\n');
      return `    ${loc}: {\n${sortedEntries}\n    },`;
    }).join('\n');
    sourceWithTranslations =
      sourceWithTranslations.slice(0, transStart) +
      `const TRANSLATIONS = {\n${localeBlocks}\n  };` +
      sourceWithTranslations.slice(transEnd + transEndMarker.length);
  }
  const esMapsStart = sourceWithTranslations.indexOf('const POSITIONS_ES = {};');
  const esMapsEnd = sourceWithTranslations.indexOf('  function renderLanguageSwitcher() {');
  if (esMapsStart === -1 || esMapsEnd === -1 || esMapsEnd <= esMapsStart) {
    throw new Error('Could not locate Spanish glossary section in games/footy-i18n.js');
  }
  const updated =
    sourceWithTranslations.slice(0, esMapsStart) +
    buildMultiLocaleGlossaryMapsSource(glossary, ptGlossary) +
    sourceWithTranslations.slice(esMapsEnd);
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

const SHELL_MODAL_ONLY_MODULES = new Set([
  'stats.js',
  'leaderboard.js',
  'settings.js',
  'backup.js',
  'reminders.js',
  'feedback.js',
  'pwa.js',
  'milestones.js',
  'lazy-utils.js',
  'daily-scorecard-share.js',
  'share-transport.js',
  'locale-prompt.js',
  'shortcuts.js',
]);

const EAGER_VAR_KEYS = new Set([
  'var_check_btn',
  'var_check_for_aria',
  'var_end_btn',
  'var_left_badge',
  'var_review',
  'a11y_var_available',
  'a11y_var_final',
]);

const EAGER_SHORTCUTS_KEYS = new Set([
  'shortcuts_footer_prefix',
  'shortcuts_footer_suffix',
  'shortcuts_footer_aria',
]);

const GAMEPLAY_ONLY_KEYS = new Set([
  'a11y_hint_revealed',
  'a11y_player_revealed',
  'a11y_step_revealed',
  'b_as',
  'b_ca',
  'b_ls',
  'b_p',
  'b_rk',
  'b_t',
  'b_wr',
  'back_to_playmaker',
  'badge_failed',
  'badge_in_progress',
  'badge_new',
  'badge_partial',
  'badge_solved',
  'feedback_modal_title_puzzle',
  'more_daily_challenges',
]);

const EAGER_GAMEPLAY_KEYS = new Set([
  'searching',
  'share_success_toast',
  'copied_btn',
  'oc_title',
  'oc_btn_aria',
  'oc_copy_failed',
  'oc_create_failed',
  'oc_submit_unsynced',
  'streak_day1_nudge_title',
  'streak_day1_nudge_desc',
  'pf_in_progress',
  'img_saved',
  'img_ok',
  'img_err',
  'share',
  'daily_scorecard_title',
  'daily_scorecard_completed',
  'daily_scorecard_streak',
  'daily_scorecard_streak_one',
  'daily_scorecard_copied',
  'daily_scorecard_copy_failed',
]);

const GAMEPLAY_MODAL_ONLY_KEYS = new Set([
  'm_s',
  'm_w',
  'm_sw',
  'm_swn',
  'm_p',
  'm_ex',
  'm_eb',
  'm_sb',
  'm_er',
  'clean_sheet_badge',
  'modal_time_label',
  'modal_action_zone_label',
  'modal_league_action_zone_label',
  'modal_back_to_hub_cta',
  'modal_share_daily_scorecard_btn',
  'x_btn',
  'oc_modal_create_cta',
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
]);

function extractI18nKeysFromFiles(filePaths, bilingualKeys) {
  const keys = new Set();
  const callRe =
    /(?:\bFootyI18n\.(?:t|tr)|\b_tKey|\b_sKey|\b_scTr|\b_ocT|\buiT|\bpwaT|\bvarT|\bstatsT|\b_settingsT|\btrLeaderboard|\b_t|\btr|\bt|\bi18nText)\s*\(([^)]*)\)/g;
  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) continue;
    const src = fs.readFileSync(filePath, 'utf8');
    for (const m of src.matchAll(callRe)) {
      for (const q of m[1].matchAll(/['"]([a-z][a-z0-9_]{1,60})['"]/g)) {
        if (bilingualKeys.has(q[1]) && !GAMEPLAY_ONLY_KEYS.has(q[1])) keys.add(q[1]);
      }
    }
  }
  return keys;
}

function collectShellI18nKeys(bilingualKeys, rootDir = ROOT) {
  const jsDir = path.join(rootDir, 'src', 'footy-ui', 'js');
  const corePaths = [
    ...FOOTY_SHELL_JS_MODULES.filter((mod) => !SHELL_MODAL_ONLY_MODULES.has(mod)).map((mod) =>
      path.join(jsDir, mod)
    ),
    path.join(jsDir, 'shell.js'),
    path.join(rootDir, 'src', 'footy-league-hub.js'),
  ];
  // Lobby pages load the full footy-i18n.<locale>.min.js bundle (not footy-i18n-shell),
  // so collect lobby keys separately to keep them out of shell bundles while retaining
  // them eagerly in coreGameplayKeys.
  const lobbyKeys = extractI18nKeysFromFiles(
    [path.join(rootDir, 'games', 'footy-lobby.js')],
    bilingualKeys
  );
  const modalPaths = FOOTY_SHELL_JS_MODULES.filter((mod) => SHELL_MODAL_ONLY_MODULES.has(mod)).map(
    (mod) => path.join(jsDir, mod)
  );
  const coreKeys = extractI18nKeysFromFiles(corePaths, bilingualKeys);
  for (const k of [
    'switch_to',
    'switch_to_en_title',
    'switch_to_es_title',
    'switch_to_pt_title',
    ...EAGER_SHORTCUTS_KEYS,
  ]) {
    coreKeys.add(k);
  }
  const registryPath = path.join(jsDir, 'registry.js');
  if (fs.existsSync(registryPath)) {
    const regSrc = fs.readFileSync(registryPath, 'utf8');
    const regMatch = regSrc.match(/export\s+const\s+GAMES_REGISTRY\s*=\s*\[([\s\S]*?)\];/);
    if (regMatch) {
      for (const idMatch of regMatch[1].matchAll(/\bid\s*:\s*['"]([a-z][a-z0-9_]{1,60})['"]/g)) {
        const gameKey = `game_${idMatch[1]}`;
        if (bilingualKeys.has(gameKey) && !GAMEPLAY_ONLY_KEYS.has(gameKey)) coreKeys.add(gameKey);
      }
    }
  }
  const rawModalKeys = extractI18nKeysFromFiles(modalPaths, bilingualKeys);
  for (const k of bilingualKeys) {
    if (k.startsWith('backup_error_')) rawModalKeys.add(k);
    if (k.endsWith('_one')) {
      const base = k.slice(0, -4);
      if (coreKeys.has(base)) coreKeys.add(k);
      if (rawModalKeys.has(base)) rawModalKeys.add(k);
    }
  }
  const modalKeys = new Set();
  for (const k of rawModalKeys) {
    if (!coreKeys.has(k)) modalKeys.add(k);
  }
  for (const k of GAMEPLAY_MODAL_ONLY_KEYS) {
    if (bilingualKeys.has(k) && !coreKeys.has(k)) modalKeys.add(k);
  }
  for (const k of bilingualKeys) {
    if (
      ((k.startsWith('var_') || k.startsWith('a11y_var_')) && !EAGER_VAR_KEYS.has(k)) ||
      (k.startsWith('shortcuts_') && !EAGER_SHORTCUTS_KEYS.has(k))
    ) {
      if (!coreKeys.has(k)) modalKeys.add(k);
    }
  }
  const challengePath = path.join(jsDir, 'challenge.js');
  for (const k of extractI18nKeysFromFiles([challengePath], bilingualKeys)) {
    if (k.startsWith('oc_') && !coreKeys.has(k) && !EAGER_GAMEPLAY_KEYS.has(k)) {
      modalKeys.add(k);
    }
  }
  const coreGameplayKeys = new Set();
  for (const k of bilingualKeys) {
    if (!modalKeys.has(k) || EAGER_GAMEPLAY_KEYS.has(k) || lobbyKeys.has(k)) {
      coreGameplayKeys.add(k);
    }
  }
  return { coreKeys, modalKeys, coreGameplayKeys };
}

function packLocaleDictExpression(keys, localeDict) {
  const canPack = keys.every(
    (k) =>
      /^[a-z0-9_]+$/.test(k) &&
      localeDict[k] !== undefined &&
      localeDict[k] !== '' &&
      !String(localeDict[k]).includes('\n')
  );
  if (!canPack) return null;
  let prevKey = '';
  const packedKeys = keys.map((k) => {
    let lcp = 0;
    const maxLen = Math.min(prevKey.length, k.length, 27);
    while (lcp < maxLen && prevKey[lcp] === k[lcp]) lcp++;
    prevKey = k;
    return lcp >= 2 ? String.fromCharCode(63 + lcp) + k.slice(lcp) : k;
  });
  const parts = [...packedKeys, ...keys.map((k) => localeDict[k])];
  return parts.join('\n').replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function buildModalI18nChunkSource(locale, localeDict, modalKeys) {
  const keys = Array.from(modalKeys)
    .filter((k) => localeDict[k] !== undefined)
    .sort();
  const packed = packLocaleDictExpression(keys, localeDict);
  if (packed !== null) {
    return (
      `(function (global) {\n` +
      `  const api = global.FootyI18n;\n` +
      `  if (!api || !api.TRANSLATIONS) return;\n` +
      `  const dict = api.TRANSLATIONS[${JSON.stringify(locale)}] || (api.TRANSLATIONS[${JSON.stringify(locale)}] = {});\n` +
      `  const _p = \`${packed}\`.split('\\n');\n` +
      `  const _n = _p.length / 2;\n` +
      `  let _pre = '';\n` +
      `  for (let i = 0; i < _n; i++) {\n` +
      `    let k = _p[i];\n` +
      `    const _c = k.charCodeAt(0);\n` +
      `    if (_c >= 65 && _c <= 90) k = _pre.slice(0, _c - 63) + k.slice(1);\n` +
      `    _pre = k;\n` +
      `    dict[k] = _p[i + _n];\n` +
      `  }\n` +
      `})(typeof window !== 'undefined' ? window : this);\n`
    );
  }
  const filtered = Object.fromEntries(keys.map((k) => [k, localeDict[k]]));
  return (
    `(function (global) {\n` +
    `  const api = global.FootyI18n;\n` +
    `  if (!api || !api.TRANSLATIONS) return;\n` +
    `  const dict = api.TRANSLATIONS[${JSON.stringify(locale)}] || (api.TRANSLATIONS[${JSON.stringify(locale)}] = {});\n` +
    `  Object.assign(dict, ${JSON.stringify(filtered)});\n` +
    `})(typeof window !== 'undefined' ? window : this);\n`
  );
}

function verifyShellI18nBundle(bundleCode, locale, requiredKeys) {
  const vm = require('vm');
  const pathname = locale === 'pt' ? '/pt/' : locale === 'es' ? '/es/' : '/';
  const sb = { window: {}, document: {}, location: { pathname } };
  vm.runInNewContext(bundleCode, sb);
  const api = sb.window.FootyI18n;
  if (!api) {
    throw new Error(`footy-i18n-shell.${locale}.min.js failed to export window.FootyI18n`);
  }
  const requiredMethods = [
    'getLang',
    'getLocalePrefix',
    'stripLocalePrefix',
    'setLang',
    'isSpanish',
    'isPortuguese',
    'hasPortugueseCounterpart',
    't',
    'tr',
    'escapeAttr',
    'getCounterpartUrl',
    'switchLanguage',
    'renderLanguageSwitcher',
  ];
  for (const method of requiredMethods) {
    if (typeof api[method] !== 'function') {
      throw new Error(`footy-i18n-shell.${locale}.min.js missing required method: ${method}`);
    }
  }
  const dict = api.TRANSLATIONS && api.TRANSLATIONS[locale];
  if (!dict) {
    throw new Error(`footy-i18n-shell.${locale}.min.js missing TRANSLATIONS.${locale}`);
  }
  const missing = [];
  for (const key of requiredKeys) {
    if (dict[key] === undefined) missing.push(key);
  }
  if (missing.length > 0) {
    throw new Error(
      `footy-i18n-shell.${locale}.min.js missing ${missing.length} shell i18n keys: ${missing.slice(0, 10).join(', ')}`
    );
  }
}

function compactI18nSource(rawSource, locale, glossary, options = {}) {
  const vm = require('vm');
  const sb = { window: {}, document: {}, location: { pathname: '/' } };
  vm.runInNewContext(rawSource, sb);
  const T = sb.window.FootyI18n && sb.window.FootyI18n.TRANSLATIONS;
  if (!T || !T.en || !T.es) return rawSource;
  const activeLocale = String(locale || 'en')
    .trim()
    .toLowerCase();
  const catalog = loadLocaleCatalog(activeLocale, ROOT);
  const localeDict = (catalog && catalog.runtime) || T[activeLocale] || T.en;
  if (options && options.modalOnly) {
    return buildModalI18nChunkSource(activeLocale, localeDict, options.allowedKeys || new Set());
  }
  const startIdx = rawSource.indexOf('const TRANSLATIONS = {');
  const endMarker = '\n  };';
  const endIdx = rawSource.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) return rawSource;
  const shellOnly = Boolean(options && options.shellOnly);
  const allowedKeys = options && options.allowedKeys;
  const keys = Object.keys(localeDict)
    .filter((k) => !allowedKeys || allowedKeys.has(k))
    .sort();
  const packed = packLocaleDictExpression(keys, localeDict);
  const emptyLocalesObj = LOCALE_CODES.map((c) => `${c}: {}`).join(', ');
  let replacement;
  if (packed !== null) {
    replacement =
      `const TRANSLATIONS = { ${emptyLocalesObj} };\n` +
      `  const _p = \`${packed}\`.split('\\n');\n` +
      `  const _n = _p.length / 2;\n` +
      `  let _pre = '';\n` +
      `  for (let i = 0; i < _n; i++) {\n` +
      `    let k = _p[i];\n` +
      `    const _c = k.charCodeAt(0);\n` +
      `    if (_c >= 65 && _c <= 90) k = _pre.slice(0, _c - 63) + k.slice(1);\n` +
      `    _pre = k;\n` +
      `    TRANSLATIONS[${JSON.stringify(activeLocale)}][k] = _p[i + _n];\n` +
      `  }`;
  } else {
    const filteredDict = Object.fromEntries(keys.map((k) => [k, localeDict[k]]));
    replacement =
      `const TRANSLATIONS = { ${emptyLocalesObj} };\n` +
      `  Object.assign(TRANSLATIONS[${JSON.stringify(activeLocale)}], ${JSON.stringify(filteredDict)});`;
  }
  let output =
    rawSource.slice(0, startIdx) + replacement + rawSource.slice(endIdx + endMarker.length);

  const esMapsStart = output.indexOf('const POSITIONS_ES = {};');
  const esMapsEnd = output.indexOf('  function renderLanguageSwitcher() {');
  if (esMapsStart !== -1 && esMapsEnd !== -1 && esMapsEnd > esMapsStart) {
    if (shellOnly) {
      output = output.slice(0, esMapsStart) + output.slice(esMapsEnd);
      const routeStart = output.indexOf('  const R_EN = {};');
      const switchStart = output.indexOf('  function switchLanguage(targetLang) {');
      if (routeStart !== -1 && switchStart !== -1 && switchStart > routeStart) {
        const shellRouteBlock =
          '  function getHreflangCounterpart(lang) {\n' +
          '    try {\n' +
          '      const o = _win.location.origin,\n' +
          '        h = _doc.querySelector(`link[rel="alternate"][hreflang="${lang}"]`)?.getAttribute(\'href\'),\n' +
          '        u = h && new URL(h, o);\n' +
          "      return u && u.origin !== 'null' && (u.origin === o || u.origin === 'https://playmaker.best') ? u.pathname : null;\n" +
          '    } catch { return null; }\n' +
          '  }\n' +
          "  const _ptOf = (p) => _isPt(p) ? p : getHreflangCounterpart('pt-BR');\n" +
          "  const hasPortugueseCounterpart = () => !!_ptOf(_path() || '/');\n" +
          '  function getCounterpartUrl(t) {\n' +
          '    const loc = _win?.location;\n' +
          "    if (!loc) return '/';\n" +
          "    const p = loc.pathname || '/',\n" +
          "      d = t === 'pt' || t === 'pt-BR'\n" +
          "        ? _ptOf(p) || '/pt/'\n" +
          "        : t === 'es'\n" +
          "          ? (_isEs(p) ? p : getHreflangCounterpart('es') || '/es/')\n" +
          "          : (!_isEs(p) && !_isPt(p) ? p : getHreflangCounterpart('en') || '/');\n" +
          "    return d + (loc.search || '') + (loc.hash || '');\n" +
          '  }\n';
        output = output.slice(0, routeStart) + shellRouteBlock + output.slice(switchStart);
      }
      const exportStart = output.indexOf('  function applyTranslations(root) {');
      const exportEnd = output.indexOf("})(typeof window !== 'undefined' ? window : this);");
      if (exportStart !== -1 && exportEnd !== -1 && exportEnd > exportStart) {
        const shellExport =
          `  global.FootyI18n = {\n` +
          `    getLang,\n` +
          `    getLocalePrefix,\n` +
          `    stripLocalePrefix,\n` +
          `    setLang,\n` +
          `    isSpanish,\n` +
          `    isPortuguese,\n` +
          `    hasPortugueseCounterpart,\n` +
          `    t,\n` +
          `    tr,\n` +
          `    trPlural,\n` +
          `    escapeAttr,\n` +
          `    getCounterpartUrl,\n` +
          `    switchLanguage,\n` +
          `    renderLanguageSwitcher,\n` +
          `    TRANSLATIONS,\n` +
          `  };\n`;
        output = output.slice(0, exportStart) + shellExport + output.slice(exportEnd);
      }
      return output;
    }
    const resolvedGlossary =
      (catalog &&
        catalog.glossary &&
        Object.keys(catalog.glossary).length > 0 &&
        catalog.glossary) ||
      (activeLocale === 'pt' ? loadPtGlossary(ROOT) : glossary || loadEsGlossary(ROOT));
    if (activeLocale === 'en') {
      const natKeys = Object.keys(mergeGlossaryNationalities(resolvedGlossary)).sort();
      const packedNatKeys = natKeys
        .join('|')
        .replace(/\\/g, '\\\\')
        .replace(/`/g, '\\`')
        .replace(/\$\{/g, '\\${');
      const enMapsStub =
        `const POSITIONS_ES = {};\n` +
        `  const NATIONALITIES_ES = {};\n` +
        `  const DEMONYMS_ES = {};\n` +
        `  const ZONES_ES = {};\n` +
        `  \`${packedNatKeys}\`.split('|').forEach((k) => {\n` +
        `    if (k) NATIONALITIES_ES[k] = k;\n` +
        `  });\n` +
        `  const _tx = (val) => (val ? val : '');\n` +
        `  const translateZone = _tx;\n` +
        `  const translatePosition = _tx;\n` +
        `  const translateNationality = _tx;\n` +
        `  const translateDemonym = _tx;\n` +
        `  const translateMatchRound = (round) => (round ? String(round).trim() : '');\n` +
        `  const translateFormation = (formation) => (formation ? String(formation).trim() : '');\n\n`;
      output = output.slice(0, esMapsStart) + enMapsStub + output.slice(esMapsEnd);
    } else {
      output =
        output.slice(0, esMapsStart) +
        buildEsGlossaryMapsSource(resolvedGlossary, activeLocale) +
        output.slice(esMapsEnd);
    }
  }

  return output;
}

function minifyInlineStyleTemplates(rawSource) {
  return rawSource.replace(
    /(style\.textContent\s*=\s*`)([\s\S]*?)(`;)/g,
    (_, prefix, css, suffix) => {
      if (css.includes('${')) return `${prefix}${css}${suffix}`;
      const minCss = compactMinJsInlineStyles(
        esbuild.transformSync(css, { loader: 'css', minify: true }).code.trim()
      );
      return `${prefix}${minCss}${suffix}`;
    }
  );
}

async function buildCompatIife(target) {
  const chunks = target.compatModules.map((relMod) => {
    const raw = fs.readFileSync(path.join(ROOT, relMod), 'utf8');
    const body = stripModuleSyntax(raw);
    return `  // ── Module: ${relMod} ──\n${body}`;
  });
  const assembled = [
    '/*',
    ` * Generated from ${target.src} and shared modules via \`npm run build:runtime\` — edit modular sources, not this file.`,
    ' */',
    '(function () {',
    "  'use strict';",
    '',
    chunks.join('\n\n'),
    '})();',
    '',
  ].join('\n');
  return prettier.format(assembled, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

async function buildStandaloneTarget(
  target,
  bilingualKeys,
  glossary,
  shellI18nKeySets,
  sharedRootVars
) {
  const entry = path.join(ROOT, target.src);
  const outfile = path.join(ROOT, target.out);
  const coreShellKeys = shellI18nKeySets && shellI18nKeySets.coreKeys;
  const modalShellKeys = shellI18nKeySets && shellI18nKeySets.modalKeys;
  const coreGameplayKeys = shellI18nKeySets && shellI18nKeySets.coreGameplayKeys;
  const results = [];
  if (target.compatOut && Array.isArray(target.compatModules)) {
    const compatContent = await buildCompatIife(target);
    results.push({
      relOut: target.compatOut,
      absOut: path.join(ROOT, target.compatOut),
      content: compatContent,
    });
  }
  let result;
  if (target.bundle) {
    const plugins = target.minifyInlineCss
      ? [
          {
            name: 'minify-inline-css',
            setup(build) {
              build.onLoad({ filter: /\.js$/ }, (args) => ({
                contents: minifyInlineStyleTemplates(fs.readFileSync(args.path, 'utf8')),
                loader: 'js',
              }));
            },
          },
        ]
      : [];
    result = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      minify: true,
      target: 'es2022',
      legalComments: 'none',
      ...(target.format ? { format: target.format } : {}),
      ...(target.charset ? { charset: target.charset } : {}),
      ...(plugins.length ? { plugins } : {}),
      write: false,
      outfile,
    });
    let content = result.outputFiles[0].text;
    if (target.minifyInlineCss) {
      content = compactMinJsInlineStyles(compactHtmlTemplateWhitespace(content));
    } else if (target.js) {
      content = compactHtmlTemplateWhitespace(content);
    }
    results.push({ relOut: target.out, absOut: outfile, content });
    return results;
  }
  if (
    target.compactI18n ||
    target.compactFallbackGames ||
    target.compactFallbacks ||
    target.minifyInlineCss
  ) {
    let compacted = fs.readFileSync(entry, 'utf8');
    if (target.compactI18n) {
      compacted = compactI18nSource(compacted, target.compactI18n, glossary, {
        shellOnly: Boolean(target.shellOnly),
        modalOnly: Boolean(target.modalOnly),
        allowedKeys: target.shellOnly
          ? coreShellKeys
          : target.modalOnly
            ? modalShellKeys
            : coreGameplayKeys || null,
      });
    }
    if (target.compactFallbackGames) compacted = compactFallbackGamesSource(compacted);
    if (target.compactFallbacks) {
      compacted = compactRedundantI18nFallbacks(compacted, bilingualKeys);
    }
    if (target.minifyInlineCss) compacted = minifyInlineStyleTemplates(compacted);
    result = esbuild.transformSync(compacted, {
      loader: 'js',
      minify: true,
      target: 'es2022',
      legalComments: 'none',
      ...(target.charset ? { charset: target.charset } : {}),
    });
    let content = compactMinJsInlineStyles(compactHtmlTemplateWhitespace(result.code));
    if (target.shellOnly && coreShellKeys) {
      verifyShellI18nBundle(content, target.compactI18n, coreShellKeys);
    }
    results.push({ relOut: target.out, absOut: outfile, content });
    return results;
  }
  result = esbuild.buildSync({
    entryPoints: [entry],
    minify: true,
    legalComments: 'none',
    ...(target.format ? { format: target.format } : {}),
    ...(target.charset ? { charset: target.charset } : {}),
    write: false,
    outfile,
  });
  let content = result.outputFiles[0].text;
  if (target.js) {
    content = compactHtmlTemplateWhitespace(content);
  } else if (target.css) {
    content = compactMinifiedCss(content, sharedRootVars);
  }
  results.push({ relOut: target.out, absOut: outfile, content });
  return results;
}

const RUNTIME_CACHE_MANIFEST_REL = 'data/runtime_cache_manifest.json';

const OFFLINE_ESSENTIAL_CHUNK_PREFIXES = [
  'daily-scorecard-share',
  'modal',
  'onboarding',
  'pwa',
  'settings',
  'share',
  'shell-i18n',
  'shortcuts',
  'stats',
  'var',
];

const PRECACHE_BOOT_CHUNK_PREFIXES = ['delegated-analytics', 'focus-handoff', 'header-overflow'];

function isOfflineEssentialChunkName(chunkName) {
  return OFFLINE_ESSENTIAL_CHUNK_PREFIXES.some((prefix) => chunkName.startsWith(`${prefix}-`));
}

function isPrecacheBootChunkName(chunkName) {
  return PRECACHE_BOOT_CHUNK_PREFIXES.some((prefix) => chunkName.startsWith(`${prefix}-`));
}

function extractStaticEntryChunks(outputsOrRoot = ROOT, options = {}) {
  const entryRelPath = (options && options.entryRelPath) || 'games/footy-ui.min.js';
  const includeOfflineEssential = Boolean(options && options.includeOfflineEssential);
  const includePrecacheBoot = Boolean(options && options.includePrecacheBoot);
  const byRel = new Map();
  if (Array.isArray(outputsOrRoot)) {
    for (const item of outputsOrRoot) {
      if (item && typeof item.relOut === 'string' && typeof item.content === 'string') {
        byRel.set(item.relOut, item.content);
      }
    }
  }
  const readRel = (relPath) => {
    if (byRel.has(relPath)) return byRel.get(relPath);
    if (typeof outputsOrRoot === 'string') {
      const fullPath = path.join(outputsOrRoot, relPath);
      if (fs.existsSync(fullPath)) return fs.readFileSync(fullPath, 'utf8');
    }
    return null;
  };

  const entryContent = readRel(entryRelPath);
  if (typeof entryContent !== 'string') {
    throw new Error(`Could not read ${entryRelPath} to extract static ESM chunks`);
  }

  const visited = new Set();
  const queue = [];
  for (const match of entryContent.matchAll(
    /(?:\bfrom|\bimport)\s*["']\.\/chunks\/([^"']+\.js)["']/g
  )) {
    const chunkName = match[1];
    if (!visited.has(chunkName)) {
      visited.add(chunkName);
      queue.push(chunkName);
    }
  }

  if (includeOfflineEssential || includePrecacheBoot) {
    for (const match of entryContent.matchAll(
      /\bimport\s*\(\s*["']\.\/chunks\/([^"']+\.js)["']\s*\)/g
    )) {
      const chunkName = match[1];
      const matchesDynamic =
        (includeOfflineEssential && isOfflineEssentialChunkName(chunkName)) ||
        (includePrecacheBoot && isPrecacheBootChunkName(chunkName));
      if (matchesDynamic && !visited.has(chunkName)) {
        visited.add(chunkName);
        queue.push(chunkName);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const chunkContent = readRel(`games/chunks/${current}`);
    if (typeof chunkContent !== 'string') continue;
    for (const match of chunkContent.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^/"']+\.js)["']/g)) {
      const depName = match[1];
      if (!visited.has(depName)) {
        visited.add(depName);
        queue.push(depName);
      }
    }
  }

  return Array.from(visited).sort();
}

function extractStaticFootyUiChunks(outputsOrRoot = ROOT, options = {}) {
  return extractStaticEntryChunks(outputsOrRoot, {
    ...options,
    entryRelPath: 'games/footy-ui.min.js',
  });
}

function extractStaticFootyShellChunks(outputsOrRoot = ROOT, options = {}) {
  return extractStaticEntryChunks(outputsOrRoot, {
    ...options,
    entryRelPath: 'games/footy-shell.min.js',
  });
}

function extractPrecacheFootyUiChunks(outputsOrRoot = ROOT) {
  return extractStaticFootyUiChunks(outputsOrRoot, {
    includePrecacheBoot: true,
  });
}

function extractDailyPackLazyChunks(outputsOrRoot = ROOT) {
  const allOfflineChunks = new Set([
    ...extractStaticFootyUiChunks(outputsOrRoot, {
      includeOfflineEssential: true,
    }),
    ...extractStaticFootyShellChunks(outputsOrRoot, {
      includeOfflineEssential: true,
    }),
  ]);
  const precacheSet = new Set(extractPrecacheFootyUiChunks(outputsOrRoot));
  return Array.from(allOfflineChunks)
    .filter((chunk) => !precacheSet.has(chunk))
    .sort();
}

async function syncDailyPackLazyChunksInLobbySource(rawSource, lazyChunks) {
  const chunks = Array.from(new Set(lazyChunks || [])).sort();
  const beginMarker =
    '// BEGIN GENERATED: DAILY_PACK_LAZY_CHUNKS (from games/footy-ui.min.js — run `npm run build:runtime`)';
  const endMarker = '// END GENERATED: DAILY_PACK_LAZY_CHUNKS';
  const body = `  const DAILY_PACK_LAZY_CHUNKS = [\n${chunks.map((chunk) => `    '${chunk}',`).join('\n')}\n  ];`;
  const updated = replaceBoundedBlock(
    rawSource,
    beginMarker,
    endMarker,
    body,
    'games/footy-lobby.js'
  );
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

function syncModulePreloadsInHtml(rawHtml, staticChunks) {
  const chunks = Array.from(new Set(staticChunks || [])).sort();
  // Remove any previously emitted modulepreload links for games/chunks/*.js
  // (handles both indented multiline HTML and single-line minified HTML).
  const cleaned = rawHtml
    .replace(
      /^[ \t]*<link\s+rel="modulepreload"\s+href="[^"]*games\/chunks\/[^"]+\.js"\s*\/?>[ \t]*\r?\n?/gm,
      ''
    )
    .replace(/<link\s+rel="modulepreload"\s+href="[^"]*games\/chunks\/[^"]+\.js"\s*\/?>/g, '');
  if (chunks.length === 0) return cleaned;

  const cssPattern =
    /^([ \t]*)(<link\s+rel="stylesheet"\s+href="((?:\.\.\/|\/)*)games\/footy-ui\.min\.css(?:\?v=[^"]*)?"\s*\/?>)/m;
  if (cssPattern.test(cleaned)) {
    return cleaned.replace(cssPattern, (_match, indent, cssTag, prefix) => {
      const preloadLines = chunks.map(
        (chunk) => `${indent}<link rel="modulepreload" href="${prefix}games/chunks/${chunk}"/>`
      );
      return `${indent}${cssTag}\n${preloadLines.join('\n')}`;
    });
  }

  const inlineCssPattern =
    /(<link\s+rel="stylesheet"\s+href="((?:\.\.\/|\/)*)games\/footy-ui\.min\.css(?:\?v=[^"]*)?"\s*\/?>)/;
  if (!inlineCssPattern.test(cleaned)) {
    return cleaned;
  }

  return cleaned.replace(inlineCssPattern, (_match, cssTag, prefix) => {
    const preloadLinks = chunks.map(
      (chunk) => `<link rel="modulepreload" href="${prefix}games/chunks/${chunk}"/>`
    );
    return `${cssTag}${preloadLinks.join('')}`;
  });
}

function readActiveDailyGameCountFromRegistry(rootDir = ROOT) {
  const registryPath = path.join(rootDir, 'src', 'footy-ui', 'js', 'registry.js');
  const rawSource = fs.readFileSync(registryPath, 'utf8');
  const match = rawSource.match(/export const GAMES_REGISTRY = \[[\s\S]*?\n\];/);
  if (!match) {
    throw new Error('Could not locate GAMES_REGISTRY array in src/footy-ui/js/registry.js');
  }
  const vm = require('vm');
  const arrExpr = match[0].replace(/^export const GAMES_REGISTRY = /, '').replace(/;$/, '');
  const list = vm.runInNewContext(`(${arrExpr})`);
  if (!Array.isArray(list) || !list.length) {
    throw new Error('GAMES_REGISTRY must be a non-empty array');
  }
  return list.filter((g) => g && g.id && g.status !== 'coming_soon').length;
}

function syncPushDefaultCopyModeCountInSwSource(rawSwSource, activeModeCount) {
  if (!Number.isInteger(activeModeCount) || activeModeCount < 1) {
    throw new Error(`Invalid activeModeCount for sw.js PUSH_DEFAULT_COPY: ${activeModeCount}`);
  }
  const pushCopyRe = /(const\s+PUSH_DEFAULT_COPY\s*=\s*\{)([\s\S]*?)(\n\};)/;
  const match = rawSwSource.match(pushCopyRe);
  if (!match) {
    throw new Error('Could not locate PUSH_DEFAULT_COPY object in sw.js');
  }
  let block = match[2];
  const patterns = [
    {
      locale: 'en',
      re: /(Today's\s+)\d+(\s+daily football puzzles)/g,
      replacement: `$1${activeModeCount}$2`,
    },
    {
      locale: 'es',
      re: /(Los\s+)\d+(\s+juegos diarios de fútbol)/g,
      replacement: `$1${activeModeCount}$2`,
    },
    {
      locale: 'pt',
      re: /(Os\s+)\d+(\s+jogos diários de futebol)/g,
      replacement: `$1${activeModeCount}$2`,
    },
  ];
  for (const { locale, re, replacement } of patterns) {
    if (!re.test(block)) {
      throw new Error(
        `Could not locate ${locale} daily mode count copy inside PUSH_DEFAULT_COPY in sw.js`
      );
    }
    re.lastIndex = 0;
    block = block.replace(re, replacement);
  }
  return rawSwSource.replace(pushCopyRe, `$1${block}$3`);
}

async function syncStaticChunksInSwSource(rawSwSource, staticChunks, activeModeCount = null) {
  const chunks = Array.from(new Set(staticChunks || [])).sort();
  const precacheRe = /(const\s+PRECACHE_ASSETS\s*=\s*\[)([\s\S]*?)(\];)/;
  const match = rawSwSource.match(precacheRe);
  if (!match) {
    throw new Error('Could not locate PRECACHE_ASSETS array in sw.js');
  }
  const existingEntries = Array.from(match[2].matchAll(/'([^']+)'/g), (m) => m[1]).filter(
    (entry) => !/^\.\/games\/chunks\/[^/]+\.js$/.test(entry)
  );
  const chunkEntries = chunks.map((chunk) => `./games/chunks/${chunk}`);
  const uiIdx = existingEntries.findIndex((entry) =>
    /^\.\/games\/footy-ui\.min\.js(?:\?v=[^']*)?$/.test(entry)
  );
  if (uiIdx !== -1) {
    existingEntries.splice(uiIdx + 1, 0, ...chunkEntries);
  } else {
    existingEntries.push(...chunkEntries);
  }
  const formattedList = existingEntries.map((entry) => `  '${entry}',`).join('\n');
  let updated = rawSwSource.replace(precacheRe, `$1\n${formattedList}\n$3`);
  if (Number.isInteger(activeModeCount) && activeModeCount > 0) {
    updated = syncPushDefaultCopyModeCountInSwSource(updated, activeModeCount);
  }
  return prettier.format(updated, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });
}

function collectGameHtmlFiles(rootDir = ROOT) {
  const files = [];
  const addDirHtml = (dirRel, filterFn) => {
    const fullDir = path.join(rootDir, dirRel);
    if (!fs.existsSync(fullDir)) return;
    for (const name of fs.readdirSync(fullDir).sort()) {
      if (!name.endsWith('.html')) continue;
      if (filterFn && !filterFn(name)) continue;
      files.push(path.join(dirRel, name).split(path.sep).join('/'));
    }
  };
  addDirHtml('templates', (name) => name.endsWith('_template.html'));
  addDirHtml('games');
  addDirHtml(path.join('es', 'games'));

  for (const baseRel of ['leagues', path.join('es', 'ligas')]) {
    const baseDir = path.join(rootDir, baseRel);
    if (!fs.existsSync(baseDir)) continue;
    for (const league of fs.readdirSync(baseDir).sort()) {
      const leagueDir = path.join(baseDir, league);
      if (!fs.statSync(leagueDir).isDirectory()) continue;
      for (const mode of fs.readdirSync(leagueDir).sort()) {
        const indexPath = path.join(leagueDir, mode, 'index.html');
        if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
          files.push(path.relative(rootDir, indexPath).split(path.sep).join('/'));
        }
      }
    }
  }
  return files;
}

const RUNTIME_HTML_EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'dist', 'video_engine']);

function collectRuntimeHtmlFiles(rootDir = ROOT) {
  const files = [];
  const walk = (absDir, relDir) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (RUNTIME_HTML_EXCLUDED_DIRS.has(entry.name)) continue;
        const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name;
        walk(path.join(absDir, entry.name), nextRel);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        if (entry.name === 'offline.html') continue;
        files.push(relDir ? `${relDir}/${entry.name}` : entry.name);
      }
    }
  };
  walk(rootDir, '');
  return files.sort();
}
const RUNTIME_CACHE_TRACKED_BUNDLES = [
  'games/footy-ui.min.js',
  'games/footy-shell.min.js',
  'games/footy-ui.min.css',
  'games/footy-lobby-critical.min.css',
  'games/footy-ui-deferred.min.css',
  'games/footy-lobby-deferred.min.css',
  'games/footy-gameplay-deferred.min.css',
  'games/footy-i18n.en.min.js',
  'games/footy-i18n.es.min.js',
  'games/footy-i18n.pt.min.js',
  'games/footy-i18n-shell.en.min.js',
  'games/footy-i18n-shell.es.min.js',
  'games/footy-i18n-shell.pt.min.js',
  'games/footy-i18n-modals.en.min.js',
  'games/footy-i18n-modals.es.min.js',
  'games/footy-i18n-modals.pt.min.js',
  'games/footy-lobby.min.js',
  'games/footy-permalink.min.js',
  'games/footy-league-mode.min.js',
  'games/footy-league-hub.min.js',
  'games/footy-engine-kit.min.js',
  'games/footy-top10-engine.min.js',
  'games/footy-scorecard-image.min.js',
  'games/footy-pass-and-play.min.js',
  'games/footy-sfx.min.js',
  'games/engines/anyone_but.min.js',
  'games/engines/club_connect.min.js',
  'games/engines/footy_grid.min.js',
  'games/engines/linem_up.min.js',
  'games/engines/more_or_less.min.js',
  'games/engines/passport_fc.min.js',
  'games/engines/played_with.min.js',
  'games/engines/player_chain.min.js',
  'games/engines/teammates.min.js',
  'games/engines/this_and_that.min.js',
  'games/engines/top_scorers.min.js',
  'games/engines/top_transfers.min.js',
  'games/engines/transfer_destination.min.js',
];

function readAssetVersionFromFetchDaily(rootDir = ROOT) {
  const src = fs.readFileSync(path.join(rootDir, 'fetch_daily.py'), 'utf8');
  const m = src.match(/^ASSET_VERSION\s*=\s*["'](\d+)["']/m);
  if (!m) {
    throw new Error('Could not parse ASSET_VERSION from fetch_daily.py');
  }
  return m[1];
}

function computeRuntimeCacheManifest(outputs, assetVersion) {
  const byRel = new Map(outputs.map((item) => [item.relOut, item.content]));
  const chunks = outputs
    .filter((item) => item.relOut.startsWith('games/chunks/') && item.relOut.endsWith('.js'))
    .map((item) => path.basename(item.relOut))
    .sort();
  const bundles = {};
  for (const rel of RUNTIME_CACHE_TRACKED_BUNDLES) {
    const content = byRel.get(rel);
    if (typeof content !== 'string') {
      throw new Error(`Missing tracked runtime bundle in build outputs: ${rel}`);
    }
    bundles[rel] = crypto.createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16);
  }
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify({ chunks, bundles }), 'utf8')
    .digest('hex')
    .slice(0, 16);
  return {
    assetVersion: String(assetVersion),
    chunks,
    bundles,
    runtimeFingerprint: fingerprint,
  };
}

function validateRuntimeCacheManifest(committed, current) {
  if (!committed || typeof committed !== 'object') {
    return {
      ok: false,
      reason: `Missing ${RUNTIME_CACHE_MANIFEST_REL}. Run \`npm run build:runtime\` to generate it.`,
    };
  }
  const sameChunks = JSON.stringify(committed.chunks || []) === JSON.stringify(current.chunks);
  const sameBundles = JSON.stringify(committed.bundles || {}) === JSON.stringify(current.bundles);
  const sameFingerprint = committed.runtimeFingerprint === current.runtimeFingerprint;
  const contentChanged = !sameChunks || !sameBundles || !sameFingerprint;
  const committedVer = String(committed.assetVersion || '');
  const currentVer = String(current.assetVersion || '');

  if (contentChanged && committedVer === currentVer) {
    return {
      ok: false,
      reason:
        `Runtime bundles or games/chunks/* filenames changed while ASSET_VERSION is still "${currentVer}". ` +
        `Bump ASSET_VERSION in fetch_daily.py, update ?v= asset references (sw.js, templates, CSS font URL, compiled HTML), ` +
        `and rerun \`npm run build:runtime\` so returning clients do not hit stale Playmaker caches.`,
    };
  }
  if (committedVer !== currentVer || contentChanged) {
    return {
      ok: false,
      reason:
        `${RUNTIME_CACHE_MANIFEST_REL} is out of sync with ASSET_VERSION="${currentVer}" / built runtime outputs. ` +
        `Run \`npm run build:runtime\` to refresh it.`,
    };
  }
  return { ok: true, reason: '' };
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const forceUpdateManifest = process.argv.includes('--update-cache-manifest');

  const clubSpec = buildClubAliasSpecFromConfig(ROOT);
  const natSpec = buildNationalitySpecFromTaxonomy(ROOT);
  const esGlossary = loadEsGlossary(ROOT);
  const normPath = path.join(ROOT, 'src', 'footy-ui', 'js', 'normalization.js');
  const gasPath = path.join(ROOT, 'google-apps-script.js');
  const aliasUtilsPath = path.join(ROOT, 'scripts', 'alias_utils.py');
  const i18nPath = path.join(ROOT, 'games', 'footy-i18n.js');
  const normExisting = fs.readFileSync(normPath, 'utf8');
  const gasExisting = fs.readFileSync(gasPath, 'utf8');
  const aliasUtilsExisting = fs.readFileSync(aliasUtilsPath, 'utf8');
  const i18nExisting = fs.readFileSync(i18nPath, 'utf8');
  const normSynced = await syncClubAliasesInNormalizationSource(normExisting, clubSpec, natSpec);
  const gasSynced = await syncTaxonomiesInGasSource(gasExisting, clubSpec, natSpec);
  const aliasUtilsSynced = syncClubAliasesInAliasUtilsSource(aliasUtilsExisting, clubSpec);
  const i18nSynced = await syncEsGlossaryInI18nSource(i18nExisting, esGlossary);

  const syncedSources = [
    {
      relOut: 'src/footy-ui/js/normalization.js',
      absOut: normPath,
      existing: normExisting,
      content: normSynced,
    },
    { relOut: 'google-apps-script.js', absOut: gasPath, existing: gasExisting, content: gasSynced },
    {
      relOut: 'scripts/alias_utils.py',
      absOut: aliasUtilsPath,
      existing: aliasUtilsExisting,
      content: aliasUtilsSynced,
    },
    {
      relOut: 'games/footy-i18n.js',
      absOut: i18nPath,
      existing: i18nExisting,
      content: i18nSynced,
    },
  ];

  const stale = [];
  for (const srcItem of syncedSources) {
    const kb = (Buffer.byteLength(srcItem.content, 'utf8') / 1024).toFixed(1);
    if (checkOnly) {
      if (srcItem.existing !== srcItem.content) {
        stale.push(srcItem.relOut);
      }
      console.log(
        `  [check] ${srcItem.relOut}  ${kb}kb${srcItem.existing === srcItem.content ? '  OK' : '  STALE'}`
      );
    } else if (srcItem.existing !== srcItem.content) {
      fs.writeFileSync(srcItem.absOut, srcItem.content, 'utf8');
      console.log(`  [synced] ${srcItem.relOut}  ${kb}kb`);
    } else {
      console.log(`  [synced] ${srcItem.relOut}  ${kb}kb  (unchanged)`);
    }
  }

  const bilingualKeys = getBilingualI18nKeys();
  const cssBuild = buildFootyUiCss();
  const outputs = [
    ...(await buildFootyUiJs(bilingualKeys, cssBuild)),
    ...(await buildFootyShellJs(bilingualKeys)),
    ...cssBuild.outputs,
  ];

  const dailyPackLazyChunks = extractDailyPackLazyChunks(outputs);
  const fallbackGames = loadFallbackGamesFromCatalog(ROOT);
  const lobbyPath = path.join(ROOT, 'games', 'footy-lobby.js');
  if (fs.existsSync(lobbyPath)) {
    const lobbyExisting = fs.readFileSync(lobbyPath, 'utf8');
    const lobbyWithFallback = await syncFallbackGamesInLobbySource(lobbyExisting, fallbackGames);
    const lobbySynced = await syncDailyPackLazyChunksInLobbySource(
      lobbyWithFallback,
      dailyPackLazyChunks
    );
    const kb = (Buffer.byteLength(lobbySynced, 'utf8') / 1024).toFixed(1);
    if (checkOnly) {
      if (lobbyExisting !== lobbySynced) {
        stale.push('games/footy-lobby.js');
      }
      console.log(
        `  [check] games/footy-lobby.js  ${kb}kb${lobbyExisting === lobbySynced ? '  OK' : '  STALE'}`
      );
    } else if (lobbyExisting !== lobbySynced) {
      fs.writeFileSync(lobbyPath, lobbySynced, 'utf8');
      console.log(`  [synced] games/footy-lobby.js  ${kb}kb`);
    } else {
      console.log(`  [synced] games/footy-lobby.js  ${kb}kb  (unchanged)`);
    }
  }

  const shellI18nKeys = collectShellI18nKeys(bilingualKeys, ROOT);
  for (const target of STANDALONE_TARGETS) {
    outputs.push(
      ...(await buildStandaloneTarget(
        target,
        bilingualKeys,
        esGlossary,
        shellI18nKeys,
        cssBuild.sharedRootVars
      ))
    );
  }

  const chunksDir = path.join(ROOT, 'games', 'chunks');
  const expectedChunks = new Set(
    outputs
      .filter((item) => item.relOut.startsWith('games/chunks/'))
      .map((item) => path.basename(item.relOut))
  );

  for (const item of outputs) {
    const kb = (Buffer.byteLength(item.content, 'utf8') / 1024).toFixed(1);
    if (checkOnly) {
      const existing = fs.existsSync(item.absOut) ? fs.readFileSync(item.absOut, 'utf8') : null;
      if (existing !== item.content) {
        stale.push(item.relOut);
      }
      console.log(
        `  [check] ${item.relOut}  ${kb}kb${existing === item.content ? '  OK' : '  STALE'}`
      );
    } else {
      fs.mkdirSync(path.dirname(item.absOut), { recursive: true });
      fs.writeFileSync(item.absOut, item.content, 'utf8');
      console.log(`  ${item.relOut}  ${kb}kb`);
    }
  }

  if (fs.existsSync(chunksDir)) {
    for (const name of fs.readdirSync(chunksDir).sort()) {
      if (!expectedChunks.has(name)) {
        const relChunk = `games/chunks/${name}`;
        if (checkOnly) {
          stale.push(`${relChunk} (orphaned)`);
          console.log(`  [check] ${relChunk}  ORPHANED`);
        } else {
          fs.unlinkSync(path.join(chunksDir, name));
          console.log(`  [removed orphan] ${relChunk}`);
        }
      }
    }
  }

  const staticUiChunks = extractStaticFootyUiChunks(outputs);
  const staticShellChunks = extractStaticFootyShellChunks(outputs);
  const precacheChunks = extractPrecacheFootyUiChunks(outputs);
  const activeModeCount = readActiveDailyGameCountFromRegistry(ROOT);
  const swPath = path.join(ROOT, 'sw.js');
  if (fs.existsSync(swPath)) {
    const swExisting = fs.readFileSync(swPath, 'utf8');
    const swSynced = await syncStaticChunksInSwSource(swExisting, precacheChunks, activeModeCount);
    const kb = (Buffer.byteLength(swSynced, 'utf8') / 1024).toFixed(1);
    if (checkOnly) {
      if (swExisting !== swSynced) {
        stale.push('sw.js');
      }
      console.log(`  [check] sw.js  ${kb}kb${swExisting === swSynced ? '  OK' : '  STALE'}`);
    } else if (swExisting !== swSynced) {
      fs.writeFileSync(swPath, swSynced, 'utf8');
      console.log(`  [synced] sw.js  ${kb}kb`);
    } else {
      console.log(`  [synced] sw.js  ${kb}kb  (unchanged)`);
    }
  }

  const runtimeHtmlFiles = collectRuntimeHtmlFiles(ROOT);
  let htmlCheckedCount = 0;
  let htmlUpdatedCount = 0;
  let htmlStaleCount = 0;
  for (const relHtml of runtimeHtmlFiles) {
    const absHtml = path.join(ROOT, relHtml);
    const existingHtml = fs.readFileSync(absHtml, 'utf8');
    const targetChunks = existingHtml.includes('footy-ui.min.js')
      ? staticUiChunks
      : existingHtml.includes('footy-shell.min.js')
        ? staticShellChunks
        : null;
    if (!targetChunks) {
      continue;
    }
    htmlCheckedCount += 1;
    const syncedHtml = syncModulePreloadsInHtml(existingHtml, targetChunks);
    if (checkOnly) {
      if (existingHtml !== syncedHtml) {
        stale.push(relHtml);
        htmlStaleCount += 1;
      }
    } else if (existingHtml !== syncedHtml) {
      fs.writeFileSync(absHtml, syncedHtml, 'utf8');
      htmlUpdatedCount += 1;
    }
  }
  const allStaticChunks = Array.from(new Set([...staticUiChunks, ...staticShellChunks])).sort();
  if (checkOnly) {
    console.log(
      `  [check] modulepreload HTML pages (${htmlCheckedCount} checked, ${allStaticChunks.join(', ')})  ${htmlStaleCount === 0 ? 'OK' : `${htmlStaleCount} STALE`}`
    );
  } else {
    console.log(
      `  [synced] modulepreload HTML pages (${htmlUpdatedCount}/${htmlCheckedCount} updated, ${allStaticChunks.join(', ')})`
    );
  }

  const assetVersion = readAssetVersionFromFetchDaily(ROOT);
  const currentManifest = computeRuntimeCacheManifest(outputs, assetVersion);
  const manifestPath = path.join(ROOT, RUNTIME_CACHE_MANIFEST_REL);
  const committedManifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : null;
  const manifestValidation = validateRuntimeCacheManifest(committedManifest, currentManifest);

  if (checkOnly) {
    if (!manifestValidation.ok) {
      stale.push(RUNTIME_CACHE_MANIFEST_REL);
      console.error(
        `  [check] ${RUNTIME_CACHE_MANIFEST_REL}  FAILED: ${manifestValidation.reason}`
      );
    } else {
      console.log(
        `  [check] ${RUNTIME_CACHE_MANIFEST_REL}  v${currentManifest.assetVersion} (${currentManifest.runtimeFingerprint})  OK`
      );
    }
  } else if (
    !committedManifest ||
    forceUpdateManifest ||
    String(committedManifest.assetVersion || '') !== currentManifest.assetVersion
  ) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, `${JSON.stringify(currentManifest, null, 2)}\n`, 'utf8');
    console.log(
      `  ${RUNTIME_CACHE_MANIFEST_REL}  v${currentManifest.assetVersion} (${currentManifest.runtimeFingerprint})`
    );
  } else if (!manifestValidation.ok) {
    console.warn(`  [warn] ${manifestValidation.reason}`);
  }

  const pushCheck = checkPushConfig({ repoRoot: ROOT });
  if (!pushCheck.ok) {
    for (const err of pushCheck.errors) {
      console.error(`ERROR: ${err}`);
    }
    process.exit(1);
  }

  if (checkOnly && stale.length > 0) {
    console.error(
      `Runtime build outputs are out of date (${stale.join(', ')}). Run \`npm run build:runtime\`.`
    );
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  CLUB_AFFIX_RULES,
  buildClubAffixRegexSources,
  normalizeTaxonomyText,
  buildClubAliasSpecFromConfig,
  buildNationalitySpecFromTaxonomy,
  syncClubAliasesInNormalizationSource,
  syncClubAliasesInAliasUtilsSource,
  syncTaxonomiesInGasSource,
  loadGamesRegistryMetadataMap,
  injectRegistryMetadataIntoSource,
  compactRegistrySource,
  loadFallbackGamesFromCatalog,
  syncFallbackGamesInLobbySource,
  compactFallbackGamesSource,
  loadEsGlossary,
  buildEsGlossaryMapsSource,
  syncEsGlossaryInI18nSource,
  collectShellI18nKeys,
  RUNTIME_CACHE_MANIFEST_REL,
  RUNTIME_CACHE_TRACKED_BUNDLES,
  OFFLINE_ESSENTIAL_CHUNK_PREFIXES,
  PRECACHE_BOOT_CHUNK_PREFIXES,
  extractStaticEntryChunks,
  extractStaticFootyUiChunks,
  extractStaticFootyShellChunks,
  extractPrecacheFootyUiChunks,
  extractDailyPackLazyChunks,
  syncDailyPackLazyChunksInLobbySource,
  syncModulePreloadsInHtml,
  readActiveDailyGameCountFromRegistry,
  syncPushDefaultCopyModeCountInSwSource,
  syncStaticChunksInSwSource,
  collectGameHtmlFiles,
  collectRuntimeHtmlFiles,
  readAssetVersionFromFetchDaily,
  computeRuntimeCacheManifest,
  validateRuntimeCacheManifest,
};
