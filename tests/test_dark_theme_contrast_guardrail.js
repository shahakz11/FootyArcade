#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const TOKENS_CSS_PATH = path.join(REPO_ROOT, 'src', 'footy-ui', 'css', 'tokens-and-base.css');

const WCAG_AA_NORMAL_TEXT = 4.5;

// Elevated modal/tab surfaces in stats-modal.css and settings.css (dark theme)
const STATS_HEADER_SURFACE = [39, 51, 69]; // #273345 (.fa-stats-subtitle backdrop)
const STATS_TAB_TRACK_SURFACE = [48, 60, 78]; // #303c4e (inactive .fa-lobby-view-tab backdrop)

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

// 1. Validate committed tokens-and-base.css passes all dark-theme contrast guardrails
const tokensCss = fs.readFileSync(TOKENS_CSS_PATH, 'utf8');
const checkedCount = validateDarkThemeTokens(tokensCss);

// 2. Ensure light-mode guard and high-contrast blocks remain intact
const lightGuardBlock = extractCssBlock(tokensCss, ":root:not([data-theme='dark'])");
assert.match(lightGuardBlock, /--fa-accent-rgb:\s*6,\s*95,\s*70\s*!important;/);
const highContrastBlock = extractCssBlock(tokensCss, ":root[data-contrast='high']");
assert.match(highContrastBlock, /--fa-accent-rgb:\s*140,\s*45,\s*11\s*!important;/);

// 3. Negative tests: verify guardrail catches missing --fa-accent-rgb and sub-4.5:1 regressions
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

console.log(
  `PASS: Dark-theme WCAG 2.2 AA contrast guardrail verified ${checkedCount} token pairings and 4 negative regression checks.`
);
