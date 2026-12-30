#!/usr/bin/env node
/**
 * Regression guardrails for Editorial Sports `--fa-font-mono` alignment:
 * 1. `--fa-font-mono` resolves to Plus Jakarta Sans (no raw system monospace).
 * 2. `--fa-font-code` defines the true system monospace stack and is used by `.fa-backup-textarea`.
 * 3. No UI stylesheet in `src/` (outside `--fa-font-code`) hardcodes raw monospace as primary font.
 * 4. Injected league-mode styles use `var(--fa-font-mono, ...)` instead of `var(--font-mono, ...)`.
 * 5. Numeric counters and badges (`#puzzle-badge`, `.fa-lm-hub-count`, `.fa-lm-card-count`,
 *    `.fa-lm-counter`) declare `font-variant-numeric: tabular-nums`.
 * 6. Compiled bundles (`games/footy-ui.css`, `games/footy-ui.min.css`,
 *    `games/footy-league-hub.min.css`, `games/footy-league-mode.js`,
 *    `games/footy-league-mode.min.js`) reflect these updates within budget.
 */

'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function collectCssFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      results.push(full);
    }
  }
  return results.sort();
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const RAW_MONO_RE =
  /\b(ui-monospace|sfmono-regular|menlo|monaco|consolas|jetbrains mono|monospace)\b/i;

function testTokensAndBase() {
  const tokensCss = readText('src/footy-ui/css/tokens-and-base.css');

  const monoMatch = tokensCss.match(/--fa-font-mono\s*:\s*([^;]+);/);
  assert.ok(monoMatch, 'tokens-and-base.css must define --fa-font-mono');
  const monoVal = monoMatch[1].replace(/\s+/g, ' ').trim();
  assert.strictEqual(
    monoVal,
    "'Plus Jakarta Sans', 'Plus Jakarta Sans Fallback', system-ui, sans-serif",
    `--fa-font-mono must resolve to Plus Jakarta Sans stack, got: ${monoVal}`
  );
  assert.ok(
    !RAW_MONO_RE.test(monoVal),
    `--fa-font-mono must not contain raw monospace tokens, got: ${monoVal}`
  );

  const codeMatch = tokensCss.match(/--fa-font-code\s*:\s*([^;]+);/);
  assert.ok(codeMatch, 'tokens-and-base.css must define --fa-font-code');
  const codeVal = codeMatch[1].replace(/\s+/g, ' ').trim();
  assert.strictEqual(
    codeVal,
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    `--fa-font-code must define system monospace stack, got: ${codeVal}`
  );
}

function testBackupTextareaUsesFontCode() {
  const settingsCss = readText('src/footy-ui/css/settings.css');
  const blockMatch = settingsCss.match(/\.fa-backup-textarea\s*\{([^}]+)\}/);
  assert.ok(blockMatch, 'settings.css must define .fa-backup-textarea');
  assert.ok(
    /font-family\s*:\s*var\(--fa-font-code\)\s*;/.test(blockMatch[1]),
    '.fa-backup-textarea must use font-family: var(--fa-font-code)'
  );
}

function testNoHardcodedRawMonospaceInUiStylesheets() {
  const cssFiles = collectCssFiles(path.join(ROOT, 'src'));
  assert.ok(cssFiles.length > 0, 'Expected CSS files under src/');

  const violations = [];
  for (const fullPath of cssFiles) {
    const relPath = path.relative(ROOT, fullPath);
    const cleaned = stripCssComments(fs.readFileSync(fullPath, 'utf8'));
    const declRe = /([a-zA-Z0-9_-]+)\s*:\s*([^;{}]+);/g;
    let match;
    while ((match = declRe.exec(cleaned)) !== null) {
      const prop = match[1].toLowerCase();
      const val = match[2].replace(/\s+/g, ' ').trim();
      if (prop === '--fa-font-code') continue;
      if (prop !== 'font-family' && prop !== 'font' && !prop.startsWith('--fa-font')) continue;
      if (!RAW_MONO_RE.test(val)) continue;
      // Allow var(--fa-font-mono, ...) fallbacks or stacks leading with Plus Jakarta Sans
      if (/var\(\s*--fa-font-(mono|code)\b/.test(val)) continue;
      if (/['"]Plus Jakarta Sans['"]/.test(val)) continue;
      violations.push(`${relPath}: ${prop}: ${val};`);
    }
  }

  assert.deepStrictEqual(
    violations,
    [],
    `Found hardcoded raw monospace declarations outside --fa-font-code:\n${violations.join('\n')}`
  );
}

function testTabularNumsAndLeagueMode() {
  const lobbyBarsCss = readText('src/footy-ui/css/lobby-and-bars.css');
  const puzzleBadgeMatch = lobbyBarsCss.match(/#puzzle-badge\s*\{([^}]+)\}/);
  assert.ok(puzzleBadgeMatch, 'lobby-and-bars.css must define #puzzle-badge');
  assert.ok(
    /font-family\s*:\s*var\(--fa-font-mono\)\s*;/.test(puzzleBadgeMatch[1]),
    '#puzzle-badge must use var(--fa-font-mono)'
  );
  assert.ok(
    /font-variant-numeric\s*:\s*tabular-nums\s*;/.test(puzzleBadgeMatch[1]),
    '#puzzle-badge must declare font-variant-numeric: tabular-nums'
  );

  const leagueHubCss = readText('src/footy-league-hub.css');
  assert.ok(
    /\.fa-lm-hub-count\s*,\s*\.fa-lm-card-count\s*\{[^}]*font-variant-numeric\s*:\s*tabular-nums\s*;/s.test(
      leagueHubCss
    ),
    'src/footy-league-hub.css must apply tabular-nums to .fa-lm-hub-count and .fa-lm-card-count'
  );

  const leagueModeJs = readText('src/footy-league-mode.js');
  assert.ok(
    !leagueModeJs.includes('var(--font-mono,'),
    'src/footy-league-mode.js must not reference undefined --font-mono token'
  );
  assert.ok(
    leagueModeJs.includes(
      "font-family:var(--fa-font-mono,'Plus Jakarta Sans',system-ui,sans-serif)"
    ),
    'src/footy-league-mode.js must use var(--fa-font-mono) with Plus Jakarta Sans fallback'
  );
  assert.ok(
    /#fa-league-mode-bar \.fa-lm-counter\{[^}]*font-variant-numeric:tabular-nums/.test(
      leagueModeJs
    ),
    'src/footy-league-mode.js must apply font-variant-numeric:tabular-nums to .fa-lm-counter'
  );
}

function testCompiledBundles() {
  const fullCss = readText('games/footy-ui.css');
  const minCss = readText('games/footy-ui.min.css');
  const leagueHubMinCss = readText('games/footy-league-hub.min.css');
  const leagueModeMinJs = readText('games/footy-league-mode.min.js');

  const fullMonoMatch = fullCss.match(/--fa-font-mono\s*:\s*([^;]+);/);
  assert.ok(
    fullMonoMatch &&
      fullMonoMatch[1].includes('Plus Jakarta Sans') &&
      !RAW_MONO_RE.test(fullMonoMatch[1]),
    'games/footy-ui.css must contain updated --fa-font-mono resolving to Plus Jakarta Sans'
  );
  assert.ok(
    /--fa-font-code\s*:\s*[^;]*ui-monospace/i.test(fullCss),
    'games/footy-ui.css must contain --fa-font-code'
  );
  const minMonoMatch = minCss.match(/--fa-font-mono\s*:\s*([^;]+);/);
  assert.ok(
    minMonoMatch &&
      minMonoMatch[1].includes('Plus Jakarta Sans') &&
      !RAW_MONO_RE.test(minMonoMatch[1]),
    'games/footy-ui.min.css must contain updated --fa-font-mono resolving to Plus Jakarta Sans'
  );
  const minCodeMatch = minCss.match(/--fa-font-code\s*:\s*([^;]+);/);
  assert.ok(minCodeMatch, 'games/footy-ui.min.css must contain --fa-font-code');
  const minCodeVal = minCodeMatch[1].trim();
  const minCodeResolved =
    minCodeVal === 'var(--_fm)'
      ? (minCss.match(/--_fm\s*:\s*([^;}]+)/) || [])[1] || ''
      : minCodeVal;
  assert.ok(
    /ui-monospace/i.test(minCodeResolved),
    `games/footy-ui.min.css --fa-font-code must resolve to system monospace, got: ${minCodeVal}`
  );
  assert.ok(
    leagueHubMinCss.includes('font-variant-numeric:tabular-nums'),
    'games/footy-league-hub.min.css must contain tabular-nums'
  );
  assert.ok(
    leagueModeMinJs.includes('var(--fa-font-mono,') &&
      leagueModeMinJs.includes('font-variant-numeric:tabular-nums'),
    'games/footy-league-mode.min.js must contain updated --fa-font-mono and tabular-nums'
  );

  const minBytes = fs.statSync(path.join(ROOT, 'games/footy-ui.min.css')).size;
  assert.ok(minBytes <= 57000, `games/footy-ui.min.css exceeded 57,000 B budget: ${minBytes} B`);
}

testTokensAndBase();
testBackupTextareaUsesFontCode();
testNoHardcodedRawMonospaceInUiStylesheets();
testTabularNumsAndLeagueMode();
testCompiledBundles();

console.log('PASS: --fa-font-mono alignment and hardcoded monospace regression checks');
