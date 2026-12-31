#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const TOKENS_CSS_PATH = path.join(REPO_ROOT, 'src', 'footy-ui', 'css', 'tokens-and-base.css');
const CORE_JS_PATH = path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'core.js');
const GAMES_JSON_PATH = path.join(REPO_ROOT, 'games.json');
const LINEM_UP_JS_PATH = path.join(REPO_ROOT, 'src', 'engines', 'linem_up.js');

const WCAG_AA_NORMAL_TEXT = 4.5;

// Elevated modal/tab surfaces in stats-modal.css and settings.css (dark theme)
const STATS_HEADER_SURFACE = [39, 51, 69]; // #273345 (.fa-stats-subtitle backdrop)
const STATS_TAB_TRACK_SURFACE = [48, 60, 78]; // #303c4e (inactive .fa-lobby-view-tab backdrop)

// Tailwind v3 amber palette RGBs used by the Line'm Up captain (C) badge
const TAILWIND_AMBER_RGB = {
  'amber-300': [252, 211, 77], // #fcd34d
  'amber-400': [251, 191, 36], // #fbbf24
  'amber-500': [245, 158, 11], // #f59e0b
  'amber-800': [146, 64, 14], // #92400e
};

function extractCssBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'm');
  const match = css.match(regex);
  assert.ok(match, `Expected CSS block for selector "${selector}"`);
  return match[1];
}

function parseCustomProperties(blockBody) {
  const props = new Map();
  const propRegex = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let match;
  while ((match = propRegex.exec(blockBody)) !== null) {
    props.set(match[1].trim(), match[2].trim());
  }
  return props;
}

function parseRgbTriplet(raw, tokenName) {
  assert.ok(raw, `Missing required dark-theme token: ${tokenName}`);
  const cleaned = raw.replace(/!important/g, '').trim();
  const hexMatch = cleaned.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const hex = hexMatch[1];
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbMatch = cleaned.match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/);
  if (rgbMatch) {
    return [
      Number.parseInt(rgbMatch[1], 10),
      Number.parseInt(rgbMatch[2], 10),
      Number.parseInt(rgbMatch[3], 10),
    ];
  }
  throw new Error(`Unable to parse RGB color for ${tokenName}: "${raw}"`);
}

function compositeAlpha(fgRgb, alpha, bgRgb) {
  return [
    Math.round(fgRgb[0] * alpha + bgRgb[0] * (1 - alpha)),
    Math.round(fgRgb[1] * alpha + bgRgb[1] * (1 - alpha)),
    Math.round(fgRgb[2] * alpha + bgRgb[2] * (1 - alpha)),
  ];
}

function relativeLuminance(rgb) {
  const channel = (value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

function contrastRatio(rgbA, rgbB) {
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function formatRgb(rgb) {
  return `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

function validateDarkThemeTokens(css) {
  const darkBlock = extractCssBlock(css, ":root[data-theme='dark']");
  const tokens = parseCustomProperties(darkBlock);

  // Requirement 1: --fa-accent-rgb MUST be explicitly defined in :root[data-theme='dark']
  assert.ok(
    tokens.has('--fa-accent-rgb'),
    "Dark theme (:root[data-theme='dark']) must explicitly define --fa-accent-rgb so Tailwind and modal CSS do not fall back to light-mode #059669."
  );

  const bgRgb = parseRgbTriplet(tokens.get('--fa-bg-rgb'), '--fa-bg-rgb');
  const surfaceRgb = parseRgbTriplet(tokens.get('--fa-surface-rgb'), '--fa-surface-rgb');
  const surfaceHighRgb = parseRgbTriplet(
    tokens.get('--fa-surface-high-rgb'),
    '--fa-surface-high-rgb'
  );
  const surfaceHighestRgb = parseRgbTriplet(
    tokens.get('--fa-surface-highest-rgb'),
    '--fa-surface-highest-rgb'
  );
  const onBgRgb = parseRgbTriplet(tokens.get('--fa-on-bg-rgb'), '--fa-on-bg-rgb');
  const onSurfaceVariantRgb = parseRgbTriplet(
    tokens.get('--fa-on-surface-variant-rgb'),
    '--fa-on-surface-variant-rgb'
  );
  const accentRgb = parseRgbTriplet(tokens.get('--fa-accent-rgb'), '--fa-accent-rgb');
  const accentBtnTextRgb = parseRgbTriplet(
    tokens.get('--fa-accent-btn-text'),
    '--fa-accent-btn-text'
  );
  const textPrimaryRgb = parseRgbTriplet(tokens.get('--fa-text-primary'), '--fa-text-primary');
  const textSecondaryRgb = parseRgbTriplet(
    tokens.get('--fa-text-secondary'),
    '--fa-text-secondary'
  );
  const textMutedRgb = parseRgbTriplet(tokens.get('--fa-text-muted'), '--fa-text-muted');
  const textPlaceholderRgb = parseRgbTriplet(
    tokens.get('--fa-text-placeholder'),
    '--fa-text-placeholder'
  );
  const textLockedRgb = parseRgbTriplet(tokens.get('--fa-text-locked'), '--fa-text-locked');
  const textGeoMetaRgb = parseRgbTriplet(tokens.get('--fa-text-geo-meta'), '--fa-text-geo-meta');
  const langInactiveRgb = parseRgbTriplet(
    tokens.get('--fa-lang-inactive-text'),
    '--fa-lang-inactive-text'
  );
  const pinkHexRgb = parseRgbTriplet(tokens.get('--fa-accent-pink'), '--fa-accent-pink');
  const pinkTripletRgb = parseRgbTriplet(
    tokens.get('--fa-accent-pink-rgb'),
    '--fa-accent-pink-rgb'
  );

  assert.deepEqual(
    pinkHexRgb,
    pinkTripletRgb,
    '--fa-accent-pink and --fa-accent-pink-rgb must stay synchronized in dark theme'
  );

  const blackRgb = [0, 0, 0];
  const emeraldPillOverBg = compositeAlpha(accentRgb, 0.2, bgRgb);
  const emeraldPillOverSurface = compositeAlpha(accentRgb, 0.2, surfaceRgb);
  const pinkPillOverBg = compositeAlpha(pinkHexRgb, 0.2, bgRgb);
  const pinkPillOverSurface = compositeAlpha(pinkHexRgb, 0.2, surfaceRgb);

  const pairs = [
    // Primary & secondary text on dark surfaces
    ['--fa-on-bg-rgb on --fa-bg-rgb', onBgRgb, bgRgb],
    ['--fa-text-primary on --fa-surface-rgb', textPrimaryRgb, surfaceRgb],
    ['--fa-text-secondary on --fa-surface-high-rgb', textSecondaryRgb, surfaceHighRgb],
    ['--fa-on-surface-variant-rgb on --fa-bg-rgb', onSurfaceVariantRgb, bgRgb],
    ['--fa-on-surface-variant-rgb on --fa-surface-rgb', onSurfaceVariantRgb, surfaceRgb],
    [
      '--fa-on-surface-variant-rgb on stats tab track (#303c4e)',
      onSurfaceVariantRgb,
      STATS_TAB_TRACK_SURFACE,
    ],
    [
      '--fa-on-surface-variant-rgb on --fa-surface-high-rgb (#fa-consent-decline)',
      onSurfaceVariantRgb,
      surfaceHighRgb,
    ],
    [
      '--fa-on-surface-variant-rgb on --fa-surface-highest-rgb',
      onSurfaceVariantRgb,
      surfaceHighestRgb,
    ],

    // Muted, placeholder, locked, geo-meta, and inactive language labels
    ['--fa-text-muted on --fa-bg-rgb', textMutedRgb, bgRgb],
    ['--fa-text-muted on --fa-surface-rgb', textMutedRgb, surfaceRgb],
    ['--fa-text-muted on stats tab track (#303c4e)', textMutedRgb, STATS_TAB_TRACK_SURFACE],
    ['--fa-text-muted on --fa-surface-high-rgb', textMutedRgb, surfaceHighRgb],
    ['--fa-text-placeholder on --fa-surface-rgb', textPlaceholderRgb, surfaceRgb],
    ['--fa-text-locked on --fa-surface-rgb', textLockedRgb, surfaceRgb],
    ['--fa-text-geo-meta on --fa-surface-rgb', textGeoMetaRgb, surfaceRgb],
    ['--fa-lang-inactive-text on --fa-surface-rgb', langInactiveRgb, surfaceRgb],
    [
      '--fa-lang-inactive-text on stats tab track (#303c4e)',
      langInactiveRgb,
      STATS_TAB_TRACK_SURFACE,
    ],

    // Emerald dark accent on dark surfaces, elevated modal surfaces, and 20%-alpha tinted pills
    ['--fa-accent-rgb on --fa-bg-rgb', accentRgb, bgRgb],
    ['--fa-accent-rgb on --fa-surface-rgb', accentRgb, surfaceRgb],
    ['--fa-accent-rgb on .fa-stats-subtitle surface (#273345)', accentRgb, STATS_HEADER_SURFACE],
    ['--fa-accent-rgb on --fa-surface-high-rgb', accentRgb, surfaceHighRgb],
    ['--fa-accent-rgb on bg-accent/20 over --fa-bg-rgb', accentRgb, emeraldPillOverBg],
    ['--fa-accent-rgb on bg-accent/20 over --fa-surface-rgb', accentRgb, emeraldPillOverSurface],

    // Button ink on emerald accent
    ['--fa-accent-btn-text on --fa-accent-rgb', accentBtnTextRgb, accentRgb],
    ['#000000 (#fa-consent-accept) on --fa-accent-rgb', blackRgb, accentRgb],

    // Pink dark accent on dark surfaces, 20%-alpha tinted pills, and button ink
    ['--fa-accent-pink on --fa-bg-rgb', pinkHexRgb, bgRgb],
    ['--fa-accent-pink on --fa-surface-rgb', pinkHexRgb, surfaceRgb],
    ['--fa-accent-pink on --fa-surface-high-rgb', pinkHexRgb, surfaceHighRgb],
    ['--fa-accent-pink on bg-accent/20 over --fa-bg-rgb', pinkHexRgb, pinkPillOverBg],
    ['--fa-accent-pink on bg-accent/20 over --fa-surface-rgb', pinkHexRgb, pinkPillOverSurface],
    ['--fa-accent-btn-text on --fa-accent-pink', accentBtnTextRgb, pinkHexRgb],
    ['#000000 on --fa-accent-pink', blackRgb, pinkHexRgb],
  ];

  const failures = [];
  for (const [label, fg, bg] of pairs) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < WCAG_AA_NORMAL_TEXT) {
      failures.push(
        `${label}: ${formatRgb(fg)} on ${formatRgb(bg)} = ${ratio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }
  }

  assert.equal(
    failures.length,
    0,
    `Dark-theme WCAG 2.2 AA contrast violations detected:\n  - ${failures.join('\n  - ')}`
  );

  return pairs.length;
}

function parseDarkAccentMap(coreJs) {
  const match = coreJs.match(/const\s+DARK_ACCESSIBLE_ACCENT_HEX\s*=\s*\{([\s\S]*?)\};/m);
  assert.ok(match, 'Expected DARK_ACCESSIBLE_ACCENT_HEX map in src/footy-ui/js/core.js');
  const map = new Map();
  const entryRegex = /['"](#[0-9a-f]{6})['"]\s*:\s*['"](#[0-9a-f]{6})['"]/gi;
  let entry;
  while ((entry = entryRegex.exec(match[1])) !== null) {
    map.set(entry[1].toLowerCase(), entry[2].toLowerCase());
  }
  return map;
}

function validateGameAccents(games, darkAccentMap, tokensCss, { checkTemplates = true } = {}) {
  const darkBlock = extractCssBlock(tokensCss, ":root[data-theme='dark']");
  const tokens = parseCustomProperties(darkBlock);
  const bgRgb = parseRgbTriplet(tokens.get('--fa-bg-rgb'), '--fa-bg-rgb');
  const surfaceRgb = parseRgbTriplet(tokens.get('--fa-surface-rgb'), '--fa-surface-rgb');
  const accentBtnTextRgb = parseRgbTriplet(
    tokens.get('--fa-accent-btn-text'),
    '--fa-accent-btn-text'
  );

  // Header language switcher container uses bg-white/5 over --fa-bg-rgb (#0f172a)
  const headerPillContainer = compositeAlpha([255, 255, 255], 0.05, bgRgb);
  const remappedGames = new Set(['played_with', 'this_and_that', 'more_or_less', 'career_flight']);
  const failures = [];
  let checked = 0;

  assert.equal(games.length, 13, `Expected 13 daily games in games.json, got ${games.length}`);

  for (const game of games) {
    const rawHex = String(game.accentHex || '')
      .trim()
      .toLowerCase();
    const resolvedHex = darkAccentMap.get(rawHex) || rawHex;
    const resolvedRgb = parseRgbTriplet(resolvedHex, `${game.id}.accentHex`);

    // 1. Active language pill: text-accent over bg-accent/20 on header bg-white/5
    const activePillBg = compositeAlpha(resolvedRgb, 0.2, headerPillContainer);
    const pillRatio = contrastRatio(resolvedRgb, activePillBg);
    checked++;
    if (pillRatio < WCAG_AA_NORMAL_TEXT) {
      failures.push(
        `${game.id} active language pill (${resolvedHex} on ${formatRgb(activePillBg)}): ${pillRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }

    // 2. Button ink (#020617) on resolved accent
    const btnRatio = contrastRatio(accentBtnTextRgb, resolvedRgb);
    checked++;
    if (btnRatio < WCAG_AA_NORMAL_TEXT) {
      failures.push(
        `${game.id} button ink (${formatRgb(accentBtnTextRgb)} on ${resolvedHex}): ${btnRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
      );
    }

    // 3. Remapped games also pass over --fa-surface-rgb and match inline template :root defaults
    if (remappedGames.has(game.id)) {
      const surfacePillBg = compositeAlpha(resolvedRgb, 0.2, surfaceRgb);
      const surfacePillRatio = contrastRatio(resolvedRgb, surfacePillBg);
      checked++;
      if (surfacePillRatio < WCAG_AA_NORMAL_TEXT) {
        failures.push(
          `${game.id} surface pill (${resolvedHex} on ${formatRgb(surfacePillBg)}): ${surfacePillRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
        );
      }

      if (checkTemplates && game.templateFile) {
        const tplPath = path.join(REPO_ROOT, 'templates', game.templateFile);
        const tplHtml = fs.readFileSync(tplPath, 'utf8');
        const rootMatch = tplHtml.match(/:root\s*\{[\s\S]*?--fa-accent-rgb:\s*([^;]+);/m);
        assert.ok(
          rootMatch,
          `Expected inline :root --fa-accent-rgb in templates/${game.templateFile}`
        );
        const inlineRgb = parseRgbTriplet(rootMatch[1], `${game.templateFile}:--fa-accent-rgb`);
        assert.deepEqual(
          inlineRgb,
          resolvedRgb,
          `templates/${game.templateFile} inline --fa-accent-rgb (${inlineRgb.join(', ')}) must match DARK_ACCESSIBLE_ACCENT_HEX resolved RGB (${resolvedRgb.join(', ')})`
        );
      }
    }
  }

  assert.equal(
    failures.length,
    0,
    `Dark-theme game accent WCAG 2.2 AA contrast violations detected:\n  - ${failures.join('\n  - ')}`
  );

  return checked;
}

function parseTailwindAmberBg(classToken) {
  const match = classToken.match(/^(?:dark:)?bg-(amber-\d+)\/(\d+)$/);
  assert.ok(match, `Expected Tailwind amber alpha background class, got "${classToken}"`);
  const rgb = TAILWIND_AMBER_RGB[match[1]];
  assert.ok(rgb, `Unknown Tailwind amber color "${match[1]}"`);
  return { rgb, alpha: Number.parseInt(match[2], 10) / 100 };
}

function parseTailwindAmberText(classToken) {
  const match = classToken.match(/^(?:dark:)?text-(amber-\d+)$/);
  assert.ok(match, `Expected Tailwind amber text class, got "${classToken}"`);
  const rgb = TAILWIND_AMBER_RGB[match[1]];
  assert.ok(rgb, `Unknown Tailwind amber color "${match[1]}"`);
  return rgb;
}

function validateLinemUpCaptainBadge(linemUpJs, tokensCss) {
  const badgeMatch = linemUpJs.match(
    /p\.team_captain\s*\?\s*'<span class="([^"]+)">\(C\)<\/span>'/
  );
  assert.ok(badgeMatch, "Expected Line'm Up captain (C) badge markup in src/engines/linem_up.js");
  const classes = badgeMatch[1].split(/\s+/);

  const lightTextClass = classes.find((c) => /^text-amber-\d+$/.test(c));
  const lightBgClass = classes.find((c) => /^bg-amber-\d+\/\d+$/.test(c));
  const darkTextClass = classes.find((c) => /^dark:text-amber-\d+$/.test(c));
  const darkBgClass = classes.find((c) => /^dark:bg-amber-\d+\/\d+$/.test(c));

  assert.ok(
    lightTextClass && lightBgClass,
    'Missing light-mode amber classes on captain (C) badge'
  );
  assert.ok(darkTextClass && darkBgClass, 'Missing dark-mode amber classes on captain (C) badge');

  const lightRootBlock = extractCssBlock(tokensCss, ':root');
  const lightTokens = parseCustomProperties(lightRootBlock);
  const darkBlock = extractCssBlock(tokensCss, ":root[data-theme='dark']");
  const darkTokens = parseCustomProperties(darkBlock);

  const lightSurfaceHigh = parseRgbTriplet(
    lightTokens.get('--fa-surface-high-rgb'),
    'light --fa-surface-high-rgb'
  );
  const darkSurfaceHigh = parseRgbTriplet(
    darkTokens.get('--fa-surface-high-rgb'),
    'dark --fa-surface-high-rgb'
  );

  const lightFg = parseTailwindAmberText(lightTextClass);
  const lightBgSpec = parseTailwindAmberBg(lightBgClass);
  const lightCompositeBg = compositeAlpha(lightBgSpec.rgb, lightBgSpec.alpha, lightSurfaceHigh);
  const lightRatio = contrastRatio(lightFg, lightCompositeBg);

  const darkFg = parseTailwindAmberText(darkTextClass);
  const darkBgSpec = parseTailwindAmberBg(darkBgClass);
  const darkCompositeBg = compositeAlpha(darkBgSpec.rgb, darkBgSpec.alpha, darkSurfaceHigh);
  const darkRatio = contrastRatio(darkFg, darkCompositeBg);

  const failures = [];
  if (lightRatio < WCAG_AA_NORMAL_TEXT) {
    failures.push(
      `Light captain (C) badge (${formatRgb(lightFg)} on ${formatRgb(lightCompositeBg)}): ${lightRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );
  }
  if (darkRatio < WCAG_AA_NORMAL_TEXT) {
    failures.push(
      `Dark captain (C) badge (${formatRgb(darkFg)} on ${formatRgb(darkCompositeBg)}): ${darkRatio.toFixed(2)}:1 (< ${WCAG_AA_NORMAL_TEXT}:1)`
    );
  }

  assert.equal(
    failures.length,
    0,
    `Line'm Up captain (C) badge WCAG 2.2 AA contrast violations detected:\n  - ${failures.join('\n  - ')}`
  );

  return 2;
}

// 1. Validate committed tokens-and-base.css passes all dark-theme contrast guardrails
const tokensCss = fs.readFileSync(TOKENS_CSS_PATH, 'utf8');
const checkedCount = validateDarkThemeTokens(tokensCss);

// 2. Validate all 12 daily game accents (over header bg-white/5 + bg-accent/20 & button ink #020617)
const coreJs = fs.readFileSync(CORE_JS_PATH, 'utf8');
const darkAccentMap = parseDarkAccentMap(coreJs);
const gamesList = JSON.parse(fs.readFileSync(GAMES_JSON_PATH, 'utf8'));
const checkedGameAccents = validateGameAccents(gamesList, darkAccentMap, tokensCss);

// 3. Validate Line'm Up captain (C) badge in both Dark and Light modes
const linemUpJs = fs.readFileSync(LINEM_UP_JS_PATH, 'utf8');
const checkedCaptainPairs = validateLinemUpCaptainBadge(linemUpJs, tokensCss);

// 4. Ensure light-mode guard and high-contrast blocks remain intact
const lightGuardBlock = extractCssBlock(tokensCss, ":root:not([data-theme='dark'])");
assert.match(lightGuardBlock, /--fa-accent-rgb:\s*6,\s*95,\s*70\s*!important;/);
const highContrastBlock = extractCssBlock(tokensCss, ":root[data-contrast='high']");
assert.match(highContrastBlock, /--fa-accent-rgb:\s*140,\s*45,\s*11\s*!important;/);

// 5. Negative tests: verify guardrail catches missing --fa-accent-rgb, sub-4.5:1 tokens,
//    unmapped failing game accents, and regressed captain (C) badge classes
const missingAccentCss = tokensCss.replace(/^\s*--fa-accent-rgb:\s*52,\s*211,\s*153;\s*$/m, '');
assert.throws(
  () => validateDarkThemeTokens(missingAccentCss),
  /must explicitly define --fa-accent-rgb/,
  'Guardrail must fail when --fa-accent-rgb is removed from dark theme'
);

const lowContrastAccentCss = tokensCss.replace(
  /--fa-accent-rgb:\s*52,\s*211,\s*153;/,
  '--fa-accent-rgb: 16, 185, 129;'
);
assert.throws(
  () => validateDarkThemeTokens(lowContrastAccentCss),
  /contrast violations detected/,
  'Guardrail must fail when dark --fa-accent-rgb regresses to #10b981 (4.40:1 on tinted pill)'
);

const lowContrastMutedCss = tokensCss.replace(
  /--fa-text-muted:\s*#b0becf;/,
  '--fa-text-muted: #94a3b8;'
);
assert.throws(
  () => validateDarkThemeTokens(lowContrastMutedCss),
  /contrast violations detected/,
  'Guardrail must fail when dark --fa-text-muted regresses to #94a3b8 (4.35:1 on #303c4e)'
);

const lowContrastPinkCss = tokensCss
  .replace(/--fa-accent-pink:\s*#ff94b8;/, '--fa-accent-pink: #ff6699;')
  .replace(/--fa-accent-pink-rgb:\s*255,\s*148,\s*184;/, '--fa-accent-pink-rgb: 255, 102, 153;');
assert.throws(
  () => validateDarkThemeTokens(lowContrastPinkCss),
  /contrast violations detected/,
  'Guardrail must fail when dark --fa-accent-pink regresses to #ff6699 (< 4.5:1 on tinted pill)'
);

for (const unmappedHex of ['#f97316', '#c084fc', '#fb7185']) {
  const regressedMap = new Map(darkAccentMap);
  regressedMap.delete(unmappedHex);
  assert.throws(
    () => validateGameAccents(gamesList, regressedMap, tokensCss, { checkTemplates: false }),
    /contrast violations detected/,
    `Guardrail must fail when ${unmappedHex} is omitted from DARK_ACCESSIBLE_ACCENT_HEX`
  );
}

const regressedCaptainJs = linemUpJs
  .replace('dark:text-amber-300', 'dark:text-amber-400')
  .replace('dark:bg-amber-400/15', 'dark:bg-amber-400/20');
assert.throws(
  () => validateLinemUpCaptainBadge(regressedCaptainJs, tokensCss),
  /captain \(C\) badge WCAG 2\.2 AA contrast violations detected/,
  'Guardrail must fail when captain (C) badge regresses to dark:text-amber-400 + dark:bg-amber-400/20 (4.18:1)'
);

console.log(
  `PASS: Dark-theme WCAG 2.2 AA contrast guardrail verified ${checkedCount} token pairings, ${checkedGameAccents} game accent checks across ${gamesList.length} games, ${checkedCaptainPairs} captain badge pairings, and 8 negative regression checks.`
);
