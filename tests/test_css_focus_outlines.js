'use strict';

/**
 * Automated WCAG 2.2 SC 2.4.7 / Failure F78 / SC 1.4.11 CSS focus outline
 * regression guardrails:
 * 1. Fails if any modular stylesheet in src/footy-ui/css/ or the built
 *    games/footy-ui.css bundle declares `outline: none` or `outline: 0`.
 * 2. Verifies `textarea.fa-manual-copy-textarea:focus-visible` is wired into
 *    both src/footy-ui/css/feedback-and-focus.css (element-qualified (0,2,1)
 *    two-color focus ring over @tailwindcss/forms) and the
 *    `@media (forced-colors: active)` focus rule in
 *    src/footy-ui/css/accessibility-and-reflow.css.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CSS_DIR = path.join(ROOT, 'src', 'footy-ui', 'css');
const BUILT_CSS = path.join(ROOT, 'games', 'footy-ui.css');
const BUILT_DEFERRED_CSS = path.join(ROOT, 'games', 'footy-ui-deferred.css');
const CUSTOM_STUDIO_SRC_CSS = path.join(ROOT, 'src', 'footy-custom-studio.css');
const CUSTOM_STUDIO_MIN_CSS = path.join(ROOT, 'games', 'footy-custom-studio.min.css');
const OUTLINE_SUPPRESSION_RE = /\boutline\s*:\s*(?:none|0)(?:\s*!important)?\s*(?:;|\}|$)/i;

function stripCssCommentsPreservingLines(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function findOutlineSuppressions(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const cleaned = stripCssCommentsPreservingLines(raw);
  const lines = cleaned.split('\n');
  const violations = [];
  for (let i = 0; i < lines.length; i++) {
    if (OUTLINE_SUPPRESSION_RE.test(lines[i])) {
      violations.push({
        file: path.relative(ROOT, filePath),
        line: i + 1,
        text: lines[i].trim(),
      });
    }
  }
  return violations;
}

// 1. Scan every CSS partial in src/footy-ui/css/ and games/footy-ui.css
const cssFiles = fs
  .readdirSync(CSS_DIR)
  .filter((name) => name.endsWith('.css'))
  .sort()
  .map((name) => path.join(CSS_DIR, name));

assert.ok(cssFiles.length > 0, 'Expected CSS files in src/footy-ui/css/');
cssFiles.push(BUILT_CSS, BUILT_DEFERRED_CSS, CUSTOM_STUDIO_SRC_CSS, CUSTOM_STUDIO_MIN_CSS);

const allViolations = [];
for (const filePath of cssFiles) {
  allViolations.push(...findOutlineSuppressions(filePath));
}

assert.deepStrictEqual(
  allViolations,
  [],
  `Found forbidden outline suppression (WCAG Failure F78):\n${allViolations
    .map((v) => `  - ${v.file}:${v.line}: ${v.text}`)
    .join('\n')}`
);

// 2. Verify textarea.fa-manual-copy-textarea:focus-visible in feedback-and-focus.css
const feedbackFocusCss = stripCssCommentsPreservingLines(
  fs.readFileSync(path.join(CSS_DIR, 'feedback-and-focus.css'), 'utf8')
);
assert.ok(
  feedbackFocusCss.includes('textarea.fa-manual-copy-textarea:focus-visible'),
  'src/footy-ui/css/feedback-and-focus.css must include textarea.fa-manual-copy-textarea:focus-visible'
);

// 3. Verify textarea.fa-manual-copy-textarea:focus-visible inside @media (forced-colors: active)
const accessibilityCss = stripCssCommentsPreservingLines(
  fs.readFileSync(path.join(CSS_DIR, 'accessibility-and-reflow.css'), 'utf8')
);
const forcedColorsMatch = accessibilityCss.match(
  /@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*?)\n\}/
);
assert.ok(
  forcedColorsMatch,
  'src/footy-ui/css/accessibility-and-reflow.css must declare @media (forced-colors: active)'
);
assert.ok(
  forcedColorsMatch[1].includes('textarea.fa-manual-copy-textarea:focus-visible'),
  '@media (forced-colors: active) in src/footy-ui/css/accessibility-and-reflow.css must include textarea.fa-manual-copy-textarea:focus-visible'
);

// 4. Verify .cps-input:focus-visible and @media (forced-colors: active) in src/footy-custom-studio.css
const customStudioCss = stripCssCommentsPreservingLines(
  fs.readFileSync(CUSTOM_STUDIO_SRC_CSS, 'utf8')
);
assert.ok(
  customStudioCss.includes('.cps-input:focus-visible'),
  'src/footy-custom-studio.css must include .cps-input:focus-visible'
);
const studioForcedColorsMatch = customStudioCss.match(
  /@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*?)\n\}/
);
assert.ok(
  studioForcedColorsMatch,
  'src/footy-custom-studio.css must declare @media (forced-colors: active)'
);
assert.ok(
  studioForcedColorsMatch[1].includes('.cps-input:focus-visible'),
  '@media (forced-colors: active) in src/footy-custom-studio.css must include .cps-input:focus-visible'
);

// 5. Guardrail: no :focus or :focus-visible rule in src/footy-ui/css/ may reference undefined var(--fa-accent)
const UNDEFINED_ACCENT_VAR_RE = /var\(\s*--fa-accent\s*(?:,|\))/;
const undefinedAccentViolations = [];
const footyCssFiles = fs
  .readdirSync(CSS_DIR)
  .filter((name) => name.endsWith('.css'))
  .sort()
  .map((name) => path.join(CSS_DIR, name));
footyCssFiles.push(BUILT_CSS, BUILT_DEFERRED_CSS);

for (const filePath of footyCssFiles) {
  const cleaned = stripCssCommentsPreservingLines(fs.readFileSync(filePath, 'utf8'));
  const focusRuleRe = /([^{}]*:focus(?:-visible)?[^{}]*)\{([^}]*)\}/g;
  let match;
  while ((match = focusRuleRe.exec(cleaned)) !== null) {
    if (UNDEFINED_ACCENT_VAR_RE.test(match[2])) {
      const line = cleaned.slice(0, match.index).split('\n').length;
      undefinedAccentViolations.push({
        file: path.relative(ROOT, filePath),
        line,
        selector: match[1].trim().replace(/\s+/g, ' '),
      });
    }
  }
}

assert.deepStrictEqual(
  undefinedAccentViolations,
  [],
  `Found undefined var(--fa-accent) in focus rule (use rgb(var(--fa-accent-rgb, ...)) instead):\n${undefinedAccentViolations
    .map((v) => `  - ${v.file}:${v.line}: ${v.selector}`)
    .join('\n')}`
);

// 6. Verify .fa-var-report-link:focus-visible, Forced Colors coverage, and .fa-dialog-close-btn:focus-visible
const varCss = stripCssCommentsPreservingLines(
  fs.readFileSync(path.join(CSS_DIR, 'var.css'), 'utf8')
);
assert.ok(
  /\.fa-var-report-link:focus-visible\s*\{[^}]*rgb\(\s*var\(--fa-accent-rgb/.test(varCss),
  'src/footy-ui/css/var.css must style .fa-var-report-link:focus-visible with rgb(var(--fa-accent-rgb, ...))'
);
assert.ok(
  forcedColorsMatch[1].includes('a.fa-var-report-link:focus-visible'),
  '@media (forced-colors: active) in src/footy-ui/css/accessibility-and-reflow.css must include a.fa-var-report-link:focus-visible'
);
const modalShellCss = stripCssCommentsPreservingLines(
  fs.readFileSync(path.join(CSS_DIR, 'modal-shell.css'), 'utf8')
);
assert.ok(
  modalShellCss.includes('.fa-dialog-close-btn:focus-visible'),
  'src/footy-ui/css/modal-shell.css must declare .fa-dialog-close-btn:focus-visible'
);

console.log(
  `✓ CSS focus outline guardrails passed (${cssFiles.length} stylesheets checked, 0 outline suppressions, 0 undefined --fa-accent tokens).`
);
