"""
tests/test_anyone_but_archive_nav.py — Regression tests for Anyone But archive navigation
=========================================================================================
Validates:
1. fetch_daily.STRIP_PATTERNS includes a DAY_OFFSET strip regex for every game.
2. fetch_daily.compile_game() injects DAY_OFFSET cleanly without duplicates across recompilations.
3. All 16 compiled EN and ES Anyone But pages contain the exact expected DAY_OFFSET (0..7).
4. setupNavButtons() computes valid hrefs and disabled states for offsets 0, 1, 2, 6, and 7
   in both English and Spanish, as well as puzzleNum <= 1 and clean-URL pathname fallbacks.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import fetch_daily  # noqa: E402


class TestAnyoneButArchiveNav(unittest.TestCase):
    def test_strip_patterns_include_day_offset_for_all_games(self):
        """Every game entry in STRIP_PATTERNS must strip prior const DAY_OFFSET declarations."""
        self.assertGreater(len(fetch_daily.STRIP_PATTERNS), 0)
        for game_id, patterns in fetch_daily.STRIP_PATTERNS.items():
            matched_zero = any(re.search(p, "const DAY_OFFSET       = 0;") for p in patterns)
            matched_seven = any(re.search(p, "const DAY_OFFSET = 7;") for p in patterns)
            self.assertTrue(
                matched_zero and matched_seven,
                f"STRIP_PATTERNS[{game_id!r}] does not strip const DAY_OFFSET declarations",
            )

    def test_compile_game_injects_day_offset_cleanly_across_recompilations(self):
        """compile_game() injects DAY_OFFSET once and strips stale DAY_OFFSET on recompilation."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            all_games = json.load(f)
        anyone_but_cfg = next(g for g in all_games if g["id"] == "anyone_but")
        linem_up_cfg = next(g for g in all_games if g["id"] == "linem_up")

        orig_cwd = os.getcwd()
        orig_out = fetch_daily.OUTPUT_DIR
        orig_es_out = fetch_daily.ES_OUTPUT_DIR
        orig_pt_out = fetch_daily.PT_OUTPUT_DIR
        orig_tpl = fetch_daily.TEMPLATES_DIR

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_en = os.path.join(tmpdir, "games")
            tmp_es = os.path.join(tmpdir, "es", "games")
            tmp_pt = os.path.join(tmpdir, "pt", "games")
            tmp_tpl = os.path.join(tmpdir, "templates")
            os.makedirs(tmp_en, exist_ok=True)
            os.makedirs(tmp_es, exist_ok=True)
            os.makedirs(tmp_pt, exist_ok=True)
            os.makedirs(tmp_tpl, exist_ok=True)

            shutil.copy(
                os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html"),
                os.path.join(tmp_tpl, "anyone_but_template.html"),
            )
            shutil.copy(
                os.path.join(PROJECT_ROOT, "templates", "linem_up_template.html"),
                os.path.join(tmp_tpl, "linem_up_template.html"),
            )

            try:
                os.chdir(PROJECT_ROOT)
                fetch_daily.OUTPUT_DIR = tmp_en
                fetch_daily.ES_OUTPUT_DIR = tmp_es
                fetch_daily.PT_OUTPUT_DIR = tmp_pt
                fetch_daily.TEMPLATES_DIR = tmp_tpl

                # First compile: offset 0 and offset 3
                self.assertTrue(
                    fetch_daily.compile_game(
                        anyone_but_cfg,
                        puzzle_num=46,
                        day_offset=0,
                        max_back_days=7,
                        all_games=all_games,
                    )
                )
                self.assertTrue(
                    fetch_daily.compile_game(
                        anyone_but_cfg,
                        puzzle_num=43,
                        day_offset=3,
                        max_back_days=7,
                        all_games=all_games,
                    )
                )

                for rel_path, expected_offset in [
                    (os.path.join(tmp_en, "anyone_but.html"), 0),
                    (os.path.join(tmp_es, "anyone_but.html"), 0),
                    (os.path.join(tmp_en, "anyone_but_d3.html"), 3),
                    (os.path.join(tmp_es, "anyone_but_d3.html"), 3),
                ]:
                    with open(rel_path, encoding="utf-8") as f:
                        html = f.read()
                    matches = re.findall(r"const\s+DAY_OFFSET\s*=\s*(\d+);", html)
                    self.assertEqual(
                        matches,
                        [str(expected_offset)],
                        f"{rel_path} expected single DAY_OFFSET={expected_offset}, found {matches}",
                    )

                # Simulate recompiling from a template that already contains a stale DAY_OFFSET
                tpl_path = os.path.join(tmp_tpl, "anyone_but_template.html")
                with open(os.path.join(tmp_en, "anyone_but_d3.html"), encoding="utf-8") as f:
                    previously_compiled = f.read()
                with open(tpl_path, "w", encoding="utf-8") as f:
                    f.write(previously_compiled)

                self.assertTrue(
                    fetch_daily.compile_game(
                        anyone_but_cfg,
                        puzzle_num=44,
                        day_offset=2,
                        max_back_days=7,
                        all_games=all_games,
                    )
                )
                for rel_path in [
                    os.path.join(tmp_en, "anyone_but_d2.html"),
                    os.path.join(tmp_es, "anyone_but_d2.html"),
                ]:
                    with open(rel_path, encoding="utf-8") as f:
                        html = f.read()
                    matches = re.findall(r"const\s+DAY_OFFSET\s*=\s*(\d+);", html)
                    self.assertEqual(
                        matches,
                        ["2"],
                        f"Recompiled {rel_path} should have exactly one DAY_OFFSET=2, found {matches}",
                    )

                # Verify another game also compiles and strips DAY_OFFSET cleanly
                self.assertTrue(
                    fetch_daily.compile_game(
                        linem_up_cfg,
                        puzzle_num=10,
                        day_offset=4,
                        max_back_days=7,
                        all_games=all_games,
                    )
                )
                with open(os.path.join(tmp_en, "linem_up_d4.html"), encoding="utf-8") as f:
                    linem_html = f.read()
                self.assertEqual(re.findall(r"const\s+DAY_OFFSET\s*=\s*(\d+);", linem_html), ["4"])
            finally:
                os.chdir(orig_cwd)
                fetch_daily.OUTPUT_DIR = orig_out
                fetch_daily.ES_OUTPUT_DIR = orig_es_out
                fetch_daily.PT_OUTPUT_DIR = orig_pt_out
                fetch_daily.TEMPLATES_DIR = orig_tpl

    def test_all_compiled_en_and_es_anyone_but_pages_have_exact_day_offset(self):
        """Compiled EN, ES, and PT Anyone But daily shells must declare DAY_OFFSET=0 once with no static _d*.html files."""
        for lang_dir in ["games", os.path.join("es", "games"), os.path.join("pt", "games")]:
            path = os.path.join(PROJECT_ROOT, lang_dir, "anyone_but.html")
            self.assertTrue(os.path.exists(path), f"Missing compiled page: {path}")
            with open(path, encoding="utf-8") as f:
                html = f.read()
            matches = re.findall(r"const\s+DAY_OFFSET\s*=\s*(\d+);", html)
            self.assertEqual(
                matches,
                ["0"],
                f"{path} expected single DAY_OFFSET=0, found {matches}",
            )
            for offset in range(1, 8):
                stale_path = os.path.join(PROJECT_ROOT, lang_dir, f"anyone_but_d{offset}.html")
                self.assertFalse(
                    os.path.exists(stale_path),
                    f"Stale static archive page should not exist: {stale_path}",
                )

    def test_setup_nav_buttons_behavior_en_and_es_offsets_and_edge_cases(self):
        """Verify setupNavButtons() hrefs and disabled states for offsets 0, 1, 2, 6, 7 in EN/ES and edge cases."""
        script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeAnchor() {
    const classes = new Set();
    const attrs = {};
    return {
        get href() { return attrs.href; },
        set href(val) { attrs.href = val; },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        removeAttribute(k) { delete attrs[k]; },
        classList: {
            add(...cls) { cls.forEach(c => classes.add(c)); },
            remove(...cls) { cls.forEach(c => classes.delete(c)); },
            contains(c) { return classes.has(c); }
        }
    };
}

function extractSetupNavButtons(html) {
    let source = html;
    if (source.indexOf('function setupNavButtons()') === -1 && source.includes('engines/anyone_but.min.js?v=')) {
        source = fs.readFileSync(path.join(process.cwd(), 'src', 'engines', 'anyone_but.js'), 'utf8');
    }
    const start = source.indexOf('function setupNavButtons()');
    assert.ok(start !== -1, 'setupNavButtons() not found');
    let depth = 0;
    let inFunc = false;
    let end = -1;
    for (let i = start; i < source.length; i++) {
        if (source[i] === '{') {
            depth++;
            inFunc = true;
        } else if (source[i] === '}') {
            depth--;
            if (inFunc && depth === 0) {
                end = i + 1;
                break;
            }
        }
    }
    assert.ok(end !== -1, 'Could not find end of setupNavButtons()');
    return source.slice(start, end);
}

const permalinkRuntimeCode = fs.readFileSync(
    path.join(process.cwd(), 'games', 'footy-permalink.js'),
    'utf8'
);

function runSetupNavButtons(fnSource, { pathname, dayOffset, puzzleNum, maxBackDays, isBackInTime }) {
    const backBtn = makeAnchor();
    const frontBtn = makeAnchor();
    const sandbox = {
        GAME_ID: 'anyone_but',
        puzzleNum,
        maxBackDays,
        isBackInTime,
        window: { location: { pathname } },
        document: {
            getElementById(id) {
                if (id === 'nav-back-btn') return backBtn;
                if (id === 'nav-front-btn') return frontBtn;
                return null;
            }
        }
    };
    if (dayOffset !== undefined) {
        sandbox.DAY_OFFSET = dayOffset;
    }
    vm.createContext(sandbox);
    vm.runInContext(permalinkRuntimeCode, sandbox);
    sandbox.FootyUI = sandbox.window.FootyUI;
    vm.runInContext(fnSource + '\nsetupNavButtons();', sandbox);
    return { backBtn, frontBtn };
}

function parseConst(html, name) {
    const re = new RegExp(`const\\s+${name}\\s*=\\s*([^;]+);`);
    const m = html.match(re);
    assert.ok(m, `Missing const ${name}`);
    return JSON.parse(m[1].trim());
}

const cases = [
    { offset: 0, backHref: 'anyone_but_d1.html', backDisabled: false, frontHref: null, frontDisabled: true },
    { offset: 1, backHref: 'anyone_but_d2.html', backDisabled: false, frontHref: 'anyone_but.html', frontDisabled: false },
    { offset: 2, backHref: 'anyone_but_d3.html', backDisabled: false, frontHref: 'anyone_but_d1.html', frontDisabled: false },
    { offset: 6, backHref: 'anyone_but_d7.html', backDisabled: false, frontHref: 'anyone_but_d5.html', frontDisabled: false },
    { offset: 7, backHref: (p) => (p > 1 ? `anyone_but_p${p - 1}.html` : null), backDisabled: (p) => p <= 1, frontHref: 'anyone_but_d6.html', frontDisabled: false },
];

for (const langDir of ['games', path.join('es', 'games')]) {
    const shellPath = path.join(process.cwd(), langDir, 'anyone_but.html');
    const html = fs.readFileSync(shellPath, 'utf8');
    const fnSource = extractSetupNavButtons(html);

    const liveDayOffset = parseConst(html, 'DAY_OFFSET');
    const livePuzzleNum = parseConst(html, 'PUZZLE_NUMBER');
    const maxBackDays = parseConst(html, 'MAX_BACK_DAYS');
    assert.strictEqual(liveDayOffset, 0, `${shellPath} DAY_OFFSET mismatch`);

    for (const c of cases) {
        const file = c.offset === 0 ? 'anyone_but.html' : `anyone_but_d${c.offset}.html`;
        const fullPath = path.join(process.cwd(), langDir, file);
        const dayOffset = c.offset;
        const puzzleNum = Math.max(1, livePuzzleNum - c.offset);
        const isBackInTime = c.offset > 0;

        const { backBtn, frontBtn } = runSetupNavButtons(fnSource, {
            pathname: `/${langDir.replace(/\\/g, '/')}/${file}`,
            dayOffset,
            puzzleNum,
            maxBackDays,
            isBackInTime
        });

        const expectedBackHref = typeof c.backHref === 'function' ? c.backHref(puzzleNum) : c.backHref;
        const expectedBackDisabled = typeof c.backDisabled === 'function' ? c.backDisabled(puzzleNum) : c.backDisabled;
        assert.strictEqual(backBtn.getAttribute('href'), expectedBackHref, `${fullPath} backBtn href`);
        assert.strictEqual(backBtn.classList.contains('opacity-30'), expectedBackDisabled, `${fullPath} backBtn opacity-30`);
        assert.strictEqual(backBtn.classList.contains('pointer-events-none'), expectedBackDisabled, `${fullPath} backBtn pointer-events-none`);

        assert.strictEqual(frontBtn.getAttribute('href'), c.frontHref, `${fullPath} frontBtn href`);
        assert.strictEqual(frontBtn.classList.contains('opacity-30'), c.frontDisabled, `${fullPath} frontBtn opacity-30`);
        assert.strictEqual(frontBtn.classList.contains('pointer-events-none'), c.frontDisabled, `${fullPath} frontBtn pointer-events-none`);
    }
}

// Edge cases on template setupNavButtons()
const tplHtml = fs.readFileSync(path.join(process.cwd(), 'templates', 'anyone_but_template.html'), 'utf8');
const tplFn = extractSetupNavButtons(tplHtml);

// 1. puzzleNum <= 1 disables backBtn even when currentOffset < maxBackDays
{
    const { backBtn, frontBtn } = runSetupNavButtons(tplFn, {
        pathname: '/games/anyone_but_d2.html',
        dayOffset: 2,
        puzzleNum: 1,
        maxBackDays: 7,
        isBackInTime: true
    });
    assert.strictEqual(backBtn.getAttribute('href'), null);
    assert.strictEqual(backBtn.classList.contains('opacity-30'), true);
    assert.strictEqual(backBtn.classList.contains('pointer-events-none'), true);
    assert.strictEqual(frontBtn.getAttribute('href'), 'anyone_but_d1.html');
}

// 2. Fallback to pathname regex when DAY_OFFSET is undefined (.html URL)
{
    const { backBtn, frontBtn } = runSetupNavButtons(tplFn, {
        pathname: '/es/games/anyone_but_d4.html',
        dayOffset: undefined,
        puzzleNum: 42,
        maxBackDays: 7,
        isBackInTime: true
    });
    assert.strictEqual(backBtn.getAttribute('href'), 'anyone_but_d5.html');
    assert.strictEqual(frontBtn.getAttribute('href'), 'anyone_but_d3.html');
}

// 3. Fallback to pathname regex when DAY_OFFSET is undefined (clean URL without .html)
{
    const { backBtn, frontBtn } = runSetupNavButtons(tplFn, {
        pathname: '/games/anyone_but_d3',
        dayOffset: undefined,
        puzzleNum: 43,
        maxBackDays: 7,
        isBackInTime: true
    });
    assert.strictEqual(backBtn.getAttribute('href'), 'anyone_but_d4.html');
    assert.strictEqual(frontBtn.getAttribute('href'), 'anyone_but_d2.html');
}

// 4. Clean URL at maxBackDays bridges to _p{puzzleNum - 1}.html when puzzleNum > 1 and disables at puzzleNum === 1
{
    const { backBtn, frontBtn } = runSetupNavButtons(tplFn, {
        pathname: '/es/games/anyone_but_d7',
        dayOffset: undefined,
        puzzleNum: 39,
        maxBackDays: 7,
        isBackInTime: true
    });
    assert.strictEqual(backBtn.getAttribute('href'), 'anyone_but_p38.html');
    assert.strictEqual(backBtn.classList.contains('opacity-30'), false);
    assert.strictEqual(backBtn.classList.contains('pointer-events-none'), false);
    assert.strictEqual(frontBtn.getAttribute('href'), 'anyone_but_d6.html');
}
{
    const { backBtn, frontBtn } = runSetupNavButtons(tplFn, {
        pathname: '/es/games/anyone_but_d7',
        dayOffset: undefined,
        puzzleNum: 1,
        maxBackDays: 7,
        isBackInTime: true
    });
    assert.strictEqual(backBtn.getAttribute('href'), null);
    assert.strictEqual(backBtn.classList.contains('opacity-30'), true);
    assert.strictEqual(backBtn.classList.contains('pointer-events-none'), true);
    assert.strictEqual(frontBtn.getAttribute('href'), 'anyone_but_d6.html');
}

console.log('ALL_NAV_ASSERTIONS_PASSED');
"""
        proc = subprocess.run(
            ["node", "-e", script],
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"Node behavioral verification failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("ALL_NAV_ASSERTIONS_PASSED", proc.stdout)


if __name__ == "__main__":
    unittest.main()
