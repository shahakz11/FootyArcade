#!/usr/bin/env python3
"""
tests/test_borders_touch_targets_formatting.py
==============================================
Regression tests covering:
1. Zero occurrences of invalid `border-white/8` across templates/, games/, and es/games/.
2. Shared `.fa-social-link` WCAG 2.2 SC 2.5.8 CSS rules and template/compiled wiring across all 11 games.
3. Enlarged `.slot-hint-btn` pill CSS rules and Lin'em Up EN/ES markup.
4. `FootyUI.formatCompetition()` and `FootyUI.formatMatchDate()` helpers and `renderMatchHeader()` wiring.
5. Preservation of PR #21 responsive mobile header reflow rules.
6. Local `tailwind.min.css` loaded before `footy-ui.css` with zero `cdn.tailwindcss.com` references.
"""

import csv
import glob
import json
import os
import re
import subprocess
import unittest

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

ALL_GAME_IDS = [
    "anyone_but",
    "club_connect",
    "linem_up",
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
    "this_and_that",
    "top_scorers",
    "top_transfers",
    "transfer_destination",
]

SOCIAL_ANCHOR_RE = re.compile(
    r'<a\b[^>]*href="https://www\.(?:instagram\.com/playmaker\.best1|tiktok\.com/@playmaker\.best|youtube\.com/@best\.playmaker)"[^>]*>',
    re.DOTALL,
)


def read_file(rel_path: str) -> str:
    with open(os.path.join(BASE_DIR, rel_path), encoding="utf-8") as f:
        return f.read()


class TestBordersTouchTargetsFormatting(unittest.TestCase):
    def test_zero_border_white_8_across_templates_and_compiled_pages(self):
        search_paths = (
            sorted(glob.glob(os.path.join(BASE_DIR, "templates", "*_template.html")))
            + sorted(glob.glob(os.path.join(BASE_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(BASE_DIR, "es", "games", "*.html")))
        )
        self.assertGreater(len(search_paths), 100, "Expected templates and compiled EN/ES pages")

        offenders = []
        for path in search_paths:
            with open(path, encoding="utf-8") as f:
                content = f.read()
            if "border-white/8" in content:
                offenders.append(os.path.relpath(path, BASE_DIR))

        self.assertEqual(offenders, [], f"Found invalid border-white/8 in: {offenders}")

    def test_footy_ui_css_social_link_and_slot_hint_rules(self):
        css = read_file("games/footy-ui.css")

        # .fa-social-link base rule (>= 24x24px desktop)
        social_base = re.search(r"\.fa-social-link\s*\{([^}]+)\}", css)
        self.assertIsNotNone(social_base, ".fa-social-link base rule missing")
        self.assertIn("min-width: 28px", social_base.group(1))
        self.assertIn("min-height: 28px", social_base.group(1))
        self.assertIn("display: inline-flex", social_base.group(1))

        # .fa-social-link focus-visible rule
        self.assertRegex(css, r"\.fa-social-link:focus-visible\s*\{[^}]*outline:")

        # .fa-social-link mobile 44x44px rule inside @media (max-width: 640px), (pointer: coarse)
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[^@]*\.fa-social-link\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px",
        )

        # .slot-hint-btn base pill rule (>= 24px desktop) and 44px mobile rule
        hint_base = re.search(r"\.slot-hint-btn\s*\{([^}]+)\}", css)
        self.assertIsNotNone(hint_base, ".slot-hint-btn base rule missing")
        self.assertIn("width: 100%", hint_base.group(1))
        self.assertIn("min-height: 28px", hint_base.group(1))
        self.assertIn("border-radius: 9999px", hint_base.group(1))
        self.assertRegex(css, r"\.slot-hint-btn:focus-visible\s*\{[^}]*outline:")
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[^@]*\.slot-hint-btn\s*\{[^}]*min-height:\s*44px",
        )

        # Guardrail: PR #21 header reflow rules remain intact
        self.assertIn("header.fa-game-header", css)
        self.assertIn(".fa-game-header-brand", css)
        self.assertIn(".fa-game-header-controls", css)
        self.assertIn(".fa-game-header-title", css)

    def test_all_social_links_have_fa_social_link_class(self):
        for game_id in ALL_GAME_IDS:
            for rel in (
                f"templates/{game_id}_template.html",
                f"games/{game_id}.html",
                f"es/games/{game_id}.html",
            ):
                html = read_file(rel)
                if rel.startswith("templates/"):
                    import fetch_daily

                    html = fetch_daily.expand_template_partials(html, {"id": game_id})
                anchors = SOCIAL_ANCHOR_RE.findall(html)
                expected_min = 3 if game_id == "linem_up" else 6
                self.assertGreaterEqual(
                    len(anchors),
                    expected_min,
                    f"{rel} expected at least {expected_min} social links, found {len(anchors)}",
                )
                for anchor in anchors:
                    self.assertIn(
                        "fa-social-link",
                        anchor,
                        f"{rel} has social anchor missing .fa-social-link: {anchor}",
                    )

    def test_mobile_header_hides_socials_and_enforces_44px_touch_targets(self):
        css = read_file("games/footy-ui.css")

        # Regression guard: 28px/26px width shrinkage and 0px/2px gap overrides must not return
        self.assertNotRegex(
            css,
            r"header:not\(\.fa-game-header\)\s*\.fa-social-link[^{]*\{[^}]*min-width:\s*28px",
            "Legacy 28px mobile header shrinkage override must not return",
        )
        self.assertNotRegex(
            css,
            r"header:not\(\.fa-game-header\)\s*#fa-settings-btn\s*\{[^}]*min-width:\s*26px",
            "Legacy 26px mobile settings button shrinkage override must not return",
        )
        self.assertNotRegex(
            css,
            r"header:not\(\.fa-game-header\)\s*>\s*div:last-child\s*\{[^}]*gap:\s*0\b",
            "Legacy 0px mobile header gap override must not return",
        )

        # Mobile (< 640px) hides header social links while preserving desktop & footer socials
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*639px\)\s*\{[\s\S]*?header\s+\.fa-social-link[^{]*\{[^}]*display:\s*none",
            "Expected header .fa-social-link to be hidden below 640px",
        )

        # Mobile (< 640px) enforces >= 44px touch targets on header controls and >= 40x44px on lang switcher
        self.assertRegex(
            css,
            r"header\s+#stats-btn,\s*header\s+#how-to-play-btn,\s*header\s+#fa-settings-btn,\s*header\s+\.fa-header-report-btn,\s*header\s+#fa-open-challenge-btn,\s*header\s+\.fa-header-oc-btn\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px",
            "Expected 44x44px mobile touch-target rule for header utility buttons",
        )
        self.assertRegex(
            css,
            r"header\s+#lang-switcher\s+a\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px",
            "Expected >= 44x44px mobile touch-target rule for #lang-switcher links",
        )
        self.assertRegex(
            css,
            r'header\s+a\[aria-label="Back to game lobby"\],\s*header\s+a\[aria-label="Volver al lobby de juegos"\][^{]*header\s*>\s*a:first-child\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px',
            "Expected >= 44px mobile touch-target rule for header back links and direct-child Home links",
        )

        # Compact 16px / 12px mobile logo caps must be scoped to game headers only
        self.assertRegex(
            css,
            r'@media\s*\(max-width:\s*639px\)\s*\{[\s\S]*?header\.fa-game-header\s+img\[src\*=["\']?playmaker_header_logo["\']?\]\s*\{[^}]*max-height:\s*16px',
            "Expected 16px mobile logo cap below 640px to be scoped to header.fa-game-header",
        )
        self.assertRegex(
            css,
            r'@media\s*\(max-width:\s*380px\)\s*\{[\s\S]*?header\.fa-game-header\s+img\[src\*=["\']?playmaker_header_logo["\']?\]\s*\{[^}]*max-height:\s*12px',
            "Expected 12px narrow-mobile logo cap at <= 380px to be scoped to header.fa-game-header",
        )
        self.assertRegex(
            css,
            r'@media\s*\(max-width:\s*380px\)\s*\{[\s\S]*?header:not\(\.fa-game-header\)\s+img\[src\*=["\']?playmaker_header_logo["\']?\]\s*\{[^}]*max-height:\s*28px',
            "Expected gentle 28px narrow-mobile logo cap for non-game headers at <= 380px",
        )
        self.assertNotRegex(
            css,
            r'(?m)^\s*header\s+img\[src\*=["\']?playmaker_header_logo["\']?\]\s*\{[^}]*max-height:\s*(?:16|12)px',
            "Unscoped header img[src*='playmaker_header_logo'] 16px/12px mobile cap must not exist",
        )

        # Info & legal pages (EN & ES) must carry .fa-social-link in both header and footer (6 links total)
        for rel in (
            "contact.html",
            "about.html",
            "report-bug.html",
            "privacy.html",
            "terms.html",
            "es/contact.html",
            "es/about.html",
            "es/report-bug.html",
            "es/privacy.html",
            "es/terms.html",
        ):
            html = read_file(rel)
            header_m = re.search(r"<header\b[\s\S]*?</header>", html)
            footer_m = re.search(r"<footer\b[\s\S]*?</footer>", html)
            self.assertIsNotNone(header_m, f"{rel} missing <header>")
            self.assertIsNotNone(footer_m, f"{rel} missing <footer>")
            header_socials = SOCIAL_ANCHOR_RE.findall(header_m.group(0))
            footer_socials = SOCIAL_ANCHOR_RE.findall(footer_m.group(0))
            self.assertEqual(
                len(header_socials),
                3,
                f"{rel} expected 3 header social links, found {len(header_socials)}",
            )
            self.assertEqual(
                len(footer_socials),
                3,
                f"{rel} expected 3 footer social links, found {len(footer_socials)}",
            )
            for anchor in header_socials + footer_socials:
                self.assertIn(
                    "fa-social-link",
                    anchor,
                    f"{rel} has social anchor missing .fa-social-link: {anchor}",
                )

    def test_local_tailwind_loaded_before_footy_ui_without_cdn(self):
        search_paths = (
            sorted(glob.glob(os.path.join(BASE_DIR, "templates", "*_template.html")))
            + sorted(glob.glob(os.path.join(BASE_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(BASE_DIR, "es", "games", "*.html")))
        )
        self.assertGreater(len(search_paths), 100, "Expected templates and compiled EN/ES pages")

        for path in search_paths:
            rel = os.path.relpath(path, BASE_DIR)
            with open(path, encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "cdn.tailwindcss.com",
                content,
                f"{rel} must not load cdn.tailwindcss.com",
            )
            tw_idx = content.find("tailwind.min.css")
            ui_idx = content.find("footy-ui.min.css")
            self.assertNotEqual(tw_idx, -1, f"{rel} missing local tailwind.min.css stylesheet")
            self.assertNotEqual(ui_idx, -1, f"{rel} missing footy-ui.min.css stylesheet")
            self.assertLess(
                tw_idx,
                ui_idx,
                f"{rel} must load tailwind.min.css before footy-ui.min.css",
            )

    def test_linem_up_slot_hint_pill_and_formatter_wiring(self):
        engine = read_file("src/engines/linem_up.js")
        self.assertIn(
            "slot-hint-btn w-full rounded-full",
            engine,
            "src/engines/linem_up.js missing full-width pill .slot-hint-btn",
        )
        self.assertIn(
            "FootyUI.formatCompetition",
            engine,
            "src/engines/linem_up.js missing FootyUI.formatCompetition call",
        )
        self.assertIn(
            "FootyUI.formatMatchDate",
            engine,
            "src/engines/linem_up.js missing FootyUI.formatMatchDate call",
        )
        self.assertIn(
            "tr('eng_hint_btn', 'HINT')",
            engine,
            "src/engines/linem_up.js missing localized eng_hint_btn HINT label",
        )
        for locale, expected_label in (
            ("en", "HINT"),
            ("es", "PISTA"),
            ("pt", "DICA"),
        ):
            catalog = json.loads(read_file(f"data/i18n/{locale}.json"))
            self.assertEqual(
                catalog.get("runtime", {}).get("eng_hint_btn"),
                expected_label,
                f"data/i18n/{locale}.json must define runtime.eng_hint_btn={expected_label!r}",
            )
        for rel in (
            "templates/linem_up_template.html",
            "games/linem_up.html",
            "es/games/linem_up.html",
            "pt/games/linem_up.html",
        ):
            html = read_file(rel)
            self.assertIn(
                "engines/linem_up.min.js?v=",
                html,
                f"{rel} missing versioned engines/linem_up.min.js",
            )

    def test_format_competition_and_match_date_behavior_in_node(self):
        # Collect all slugs present in daily_linem_up_games.csv to guarantee complete coverage
        csv_slugs = set()
        with open(os.path.join(BASE_DIR, "daily_linem_up_games.csv"), encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if row.get("competition_name"):
                    csv_slugs.add(row["competition_name"].strip())

        self.assertEqual(
            csv_slugs,
            {
                "uefa-champions-league",
                "laliga",
                "fa-cup",
                "premier-league",
                "serie-a",
                "bundesliga",
                "ligue-1",
            },
        )

        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-ui.js'), 'utf8');
const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/linem_up.html', search: '', href: 'https://playmaker.best/games/linem_up.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const FootyUI = sandbox.FootyUI;
assert.strictEqual(typeof FootyUI.formatCompetition, 'function');
assert.strictEqual(typeof FootyUI.formatMatchDate, 'function');

// Known CSV slugs
assert.strictEqual(FootyUI.formatCompetition('uefa-champions-league'), 'UEFA Champions League');
assert.strictEqual(FootyUI.formatCompetition('UEFA-CHAMPIONS-LEAGUE'), 'UEFA Champions League');
assert.strictEqual(FootyUI.formatCompetition('laliga'), 'LaLiga');
assert.strictEqual(FootyUI.formatCompetition('fa-cup'), 'FA Cup');
assert.strictEqual(FootyUI.formatCompetition('premier-league'), 'Premier League');
assert.strictEqual(FootyUI.formatCompetition('serie-a'), 'Serie A');
assert.strictEqual(FootyUI.formatCompetition('bundesliga'), 'Bundesliga');
assert.strictEqual(FootyUI.formatCompetition('ligue-1'), 'Ligue 1');

// Hyphen-to-space title-case fallback
assert.strictEqual(FootyUI.formatCompetition('copa-del-rey'), 'Copa Del Rey');
assert.strictEqual(FootyUI.formatCompetition('world_cup_final'), 'World Cup Final');
assert.strictEqual(FootyUI.formatCompetition(''), '');
assert.strictEqual(FootyUI.formatCompetition(null), '');

// Localized match date formatting
assert.strictEqual(FootyUI.formatMatchDate('2023-05-17', 'en'), 'May 17, 2023');
assert.strictEqual(FootyUI.formatMatchDate('2023-05-17', 'es'), '17 may 2023');
assert.strictEqual(FootyUI.formatMatchDate('2014-04-23', 'en'), 'Apr 23, 2014');
assert.strictEqual(FootyUI.formatMatchDate('2014-04-23', 'es'), '23 abr 2014');
assert.strictEqual(FootyUI.formatMatchDate('2015-06-06', 'en'), 'Jun 6, 2015');
assert.strictEqual(FootyUI.formatMatchDate('2015-06-06', 'es'), '6 jun 2015');
assert.strictEqual(FootyUI.formatMatchDate('not-a-date', 'en'), 'not-a-date');
assert.strictEqual(FootyUI.formatMatchDate('', 'en'), '');

console.log('PASS');
"""
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=BASE_DIR,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"Node test failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertIn("PASS", proc.stdout)

    def test_shared_mobile_gameplay_and_lobby_touch_targets(self):
        css = read_file("games/footy-ui.css")
        lobby_css = read_file("games/footy-lobby-critical.css")

        # .fa-filter-toggle aligns with .fa-filter-chip at 36px on desktop
        toggle_base = re.search(r"\}\s*\.fa-filter-toggle\s*\{([^}]+)\}", lobby_css)
        self.assertIsNotNone(toggle_base, ".fa-filter-toggle base rule missing")
        self.assertIn("min-height: 36px", toggle_base.group(1))

        # Lobby filter chips and toggle raise to 44px on mobile / coarse pointers
        self.assertRegex(
            lobby_css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[^@]*\.fa-filter-chip,\s*\.fa-filter-toggle\s*\{[^}]*min-height:\s*44px",
        )

        # Shared gameplay controls enforce 44px height on mobile / coarse pointers
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[^@]*#give-up-btn,\s*#add-life-btn,\s*#hint-btn,\s*#hint-nat-btn,\s*#nav-back-btn,\s*#nav-front-btn,\s*\.card-hint-btn\s*\{[^}]*min-height:\s*44px",
        )

        # Icon-only puzzle navigation arrows enforce 44px min-width and puzzle badge aligns at 44px
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?#nav-back-btn,\s*#nav-front-btn\s*\{[^}]*min-width:\s*44px",
        )
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?#puzzle-badge:not\(\.hidden\)\s*\{[^}]*min-height:\s*44px",
        )

        # Club Connect player cards and hint buttons adjust for compact mobile fold & 44px target without clipping
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?#cards-grid\s+\.player-card\s*\{[^}]*min-height:\s*96px",
        )
        self.assertRegex(
            css,
            r"@media\s*\(max-width:\s*640px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?#cards-grid\s+\.card-hint-btn\s*\{[^}]*min-height:\s*44px",
        )


if __name__ == "__main__":
    unittest.main()
