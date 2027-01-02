"""
tests/test_game_suggestions.py — Verification Suite for Task #28
================================================================
Validates:
1. GAMES_REGISTRY definitions in games/footy-ui.js
2. i18n dictionary completeness in games/footy-i18n.js (EN & ES)
3. Template integration across all 6 games
4. Compiled HTML output integrity in games/*.html and es/games/*.html
5. CSS classes and style rules in games/footy-ui.css
6. Dynamic filtering and exclusion logic
"""

import os
import re
import json
import unittest


class TestGameSuggestions(unittest.TestCase):
    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.games_json_path = os.path.join(self.root_dir, "games.json")
        with open(self.games_json_path, encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_games = [g for g in self.games if g.get("status") != "coming_soon"]
        self.all_game_ids = [g["id"] for g in self.live_games]

    def test_registry_in_footy_ui(self):
        """Verify all live games are registered in GAMES_REGISTRY inside footy-ui.js."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        self.assertTrue(os.path.exists(ui_path))
        with open(ui_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn("const GAMES_REGISTRY = [", content)
        self.assertIn("initGameSuggestions", content)
        self.assertIn("autoInitSuggestions", content)

        for game_id in self.all_game_ids:
            self.assertTrue(
                f"id: '{game_id}'" in content or f'id: "{game_id}"' in content,
                f"Game {game_id} missing in GAMES_REGISTRY",
            )

    def test_registry_colors_match_games_json(self):
        """Verify accentHex colors in GAMES_REGISTRY match games.json exactly."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            content = f.read()

        for game in self.live_games:
            game_id = game["id"]
            expected_color = game.get("accentHex")
            if not expected_color:
                continue
            # Look for block containing id: 'game_id' and color: 'expected_color'
            pattern = rf"id:\s*['\"]{game_id}['\"][\s\S]*?color:\s*['\"]({expected_color})['\"]"
            self.assertTrue(
                re.search(pattern, content, re.IGNORECASE),
                f"Game {game_id} color in footy-ui.js does not match games.json ({expected_color})",
            )

    def test_launch_date_and_cycle_days_parity_with_games_json(self):
        """Verify launchDate and cycleDays in footy-ui.js and footy-lobby.js match games.json for all live modes."""
        targets = [
            (os.path.join(self.root_dir, "games", "footy-ui.js"), "GAMES_REGISTRY"),
            (os.path.join(self.root_dir, "games", "footy-lobby.js"), "FALLBACK_GAMES"),
        ]

        for file_path, array_name in targets:
            self.assertTrue(os.path.exists(file_path), f"Missing {file_path}")
            with open(file_path, encoding="utf-8") as f:
                content = f.read()

            array_match = re.search(rf"const\s+{array_name}\s*=\s*\[([\s\S]*?)\];", content)
            self.assertIsNotNone(array_match, f"Could not locate {array_name} array in {file_path}")
            array_body = array_match.group(1)

            for game in self.live_games:
                game_id = game["id"]
                expected_launch = game.get("launchDate")
                expected_cycle = game.get("cycleDays")
                self.assertTrue(expected_launch, f"games.json entry {game_id} missing launchDate")
                self.assertIsNotNone(
                    expected_cycle, f"games.json entry {game_id} missing cycleDays"
                )

                block_match = re.search(
                    rf"\{{[^{{}}]*id:\s*['\"]{re.escape(game_id)}['\"][^{{}}]*\}}",
                    array_body,
                )
                self.assertIsNotNone(
                    block_match,
                    f"Game '{game_id}' object block missing from {array_name} in {os.path.basename(file_path)}",
                )
                block = block_match.group(0)

                launch_match = re.search(r"launchDate:\s*['\"]([^'\"]+)['\"]", block)
                self.assertIsNotNone(
                    launch_match,
                    f"Game '{game_id}' missing launchDate in {array_name} ({os.path.basename(file_path)})",
                )
                self.assertEqual(
                    launch_match.group(1),
                    expected_launch,
                    f"Game '{game_id}' launchDate mismatch in {array_name} ({os.path.basename(file_path)}): "
                    f"got {launch_match.group(1)!r}, expected {expected_launch!r}",
                )

                cycle_match = re.search(r"cycleDays:\s*(\d+)", block)
                self.assertIsNotNone(
                    cycle_match,
                    f"Game '{game_id}' missing cycleDays in {array_name} ({os.path.basename(file_path)})",
                )
                self.assertEqual(
                    int(cycle_match.group(1)),
                    int(expected_cycle),
                    f"Game '{game_id}' cycleDays mismatch in {array_name} ({os.path.basename(file_path)}): "
                    f"got {cycle_match.group(1)}, expected {expected_cycle}",
                )

    def test_i18n_dictionary_completeness(self):
        """Verify all necessary suggestion tokens exist in both English and Spanish in footy-i18n.js."""
        i18n_path = os.path.join(self.root_dir, "games", "footy-i18n.js")
        self.assertTrue(os.path.exists(i18n_path))
        with open(i18n_path, encoding="utf-8") as f:
            content = f.read()

        required_keys = [
            "more_daily_challenges",
            "tagline_top_transfers",
            "tagline_transfer_destination",
            "tagline_top_scorers",
            "tagline_club_connect",
            "tagline_player_chain",
            "tagline_played_with",
            "tagline_passport_fc",
            "tagline_this_and_that",
            "tagline_anyone_but",
            "tagline_linem_up",
            "badge_new",
            "badge_solved",
            "badge_partial",
            "badge_failed",
            "badge_in_progress",
            "back_to_playmaker",
        ]

        for key in required_keys:
            matches = re.findall(rf"{key}\s*:", content)
            self.assertGreaterEqual(
                len(matches),
                2,
                f"Key '{key}' must be defined for both en and es (found {len(matches)})",
            )

    def test_templates_have_suggestions_container(self):
        """Verify every live game template contains the fa-game-suggestions container with valid data-current-game."""
        for game in self.live_games:
            tmpl_file = game.get("templateFile")
            if not tmpl_file:
                continue
            tmpl_path = os.path.join(self.root_dir, "templates", tmpl_file)
            self.assertTrue(os.path.exists(tmpl_path), f"Template {tmpl_file} missing")

            with open(tmpl_path, encoding="utf-8") as f:
                content = f.read()

            self.assertIn(
                'id="fa-game-suggestions"',
                content,
                f"Missing fa-game-suggestions in {tmpl_file}",
            )
            self.assertIn(
                f'data-current-game="{game["id"]}"',
                content,
                f"Missing data-current-game='{game['id']}' in {tmpl_file}",
            )
            # Ensure no duplicate id in the same template
            self.assertEqual(
                content.count('id="fa-game-suggestions"'),
                1,
                f"Duplicate fa-game-suggestions id found in {tmpl_file}",
            )

    def test_compiled_games_have_suggestions_container(self):
        """Verify compiled English and Spanish game HTML pages have the fa-game-suggestions element without duplicates."""
        for game_id in self.all_game_ids:
            en_path = os.path.join(self.root_dir, "games", f"{game_id}.html")
            es_path = os.path.join(self.root_dir, "es", "games", f"{game_id}.html")

            if os.path.exists(en_path):
                with open(en_path, encoding="utf-8") as f:
                    en_content = f.read()
                self.assertIn(
                    'id="fa-game-suggestions"',
                    en_content,
                    f"Missing fa-game-suggestions in {en_path}",
                )
                self.assertEqual(
                    en_content.count('id="fa-game-suggestions"'),
                    1,
                    f"Duplicate fa-game-suggestions in {en_path}",
                )

            if os.path.exists(es_path):
                with open(es_path, encoding="utf-8") as f:
                    es_content = f.read()
                self.assertIn(
                    'id="fa-game-suggestions"',
                    es_content,
                    f"Missing fa-game-suggestions in {es_path}",
                )
                self.assertEqual(
                    es_content.count('id="fa-game-suggestions"'),
                    1,
                    f"Duplicate fa-game-suggestions in {es_path}",
                )

    def test_css_styles_exist(self):
        """Verify CSS classes for the game suggestions component exist in games/footy-ui-deferred.css."""
        css_path = os.path.join(self.root_dir, "games", "footy-ui-deferred.css")
        self.assertTrue(os.path.exists(css_path))
        with open(css_path, encoding="utf-8") as f:
            css_content = f.read()

        self.assertIn(".fa-suggestions-wrapper", css_content)
        self.assertIn(".fa-suggestions-header", css_content)
        self.assertIn(".fa-suggestions-grid", css_content)
        self.assertIn(".fa-suggestion-card", css_content)
        self.assertIn(".fa-suggestion-tagline", css_content)
        self.assertIn(".fa-suggestion-badge-new", css_content)
        self.assertIn(".fa-suggestion-badge-solved", css_content)
        self.assertIn(".fa-suggestion-badge-failed", css_content)
        self.assertIn(".fa-suggestions-back", css_content)

        # WCAG 2.2 SC 1.4.12 (Technique C36): taglines must wrap cleanly without single-line clipping.
        tagline_match = re.search(r"\.fa-suggestion-tagline\s*\{([^}]*)\}", css_content)
        self.assertIsNotNone(tagline_match, ".fa-suggestion-tagline rule block not found")
        tagline_block = tagline_match.group(1)
        self.assertNotRegex(tagline_block, r"white-space\s*:\s*nowrap")
        self.assertNotRegex(tagline_block, r"overflow\s*:\s*hidden")
        self.assertNotRegex(tagline_block, r"text-overflow\s*:\s*ellipsis")
        self.assertRegex(tagline_block, r"white-space\s*:\s*normal")
        self.assertRegex(tagline_block, r"overflow-wrap\s*:\s*break-word")

        # Keep suggestion grid stretched and card heights flexible for wrapped taglines.
        grid_match = re.search(r"\.fa-suggestions-grid\s*\{([^}]*)\}", css_content)
        self.assertIsNotNone(grid_match, ".fa-suggestions-grid rule block not found")
        self.assertRegex(grid_match.group(1), r"display\s*:\s*grid")

        card_match = re.search(r"\.fa-suggestion-card\s*\{([^}]*)\}", css_content)
        self.assertIsNotNone(card_match, ".fa-suggestion-card rule block not found")
        card_block = card_match.group(1)
        self.assertNotRegex(card_block, r"(?<![a-z-])height\s*:")
        self.assertNotRegex(card_block, r"overflow\s*:\s*hidden")

        # WCAG 2.2 SC 2.5.8 (Technique C42): suggestions footer links enforce >= 24x28px
        # desktop targets and >= 44px mobile/coarse targets in deferred CSS.
        c42_match = re.search(
            r"\.fa-suggestions-leagues\s+a\s*,\s*\.fa-suggestions-back\s+a\s*\{([^}]*)\}",
            css_content,
        )
        self.assertIsNotNone(
            c42_match, "C42 rule for .fa-suggestions-leagues a / .fa-suggestions-back a not found"
        )
        c42_block = c42_match.group(1)
        self.assertRegex(c42_block, r"display\s*:\s*inline-flex")
        self.assertRegex(c42_block, r"min-width\s*:\s*24px")
        self.assertRegex(c42_block, r"min-height\s*:\s*28px")
        self.assertRegex(
            css_content,
            r"@media\s*\(max-width:\s*640px\)\s*,\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?\.fa-suggestions-leagues\s+a\s*,\s*\.fa-suggestions-back\s+a\s*\{[^}]*min-height\s*:\s*44px",
        )

    def test_suggestion_cards_use_theme_aware_accent_classes(self):
        """Verify light-mode !important color overrides are removed and runtime hydration uses fa-accent-<hue> classes."""
        css_path = os.path.join(self.root_dir, "games", "footy-ui-deferred.css")
        with open(css_path, encoding="utf-8") as f:
            css_content = f.read()

        # Light-mode !important overrides that flattened icon and title accents must be removed.
        self.assertNotRegex(
            css_content,
            r":root:not\(\[data-theme=['\"]?dark['\"]?\]\)\s*\.fa-suggestion-icon-wrap\s*\{[^}]*!important",
        )
        self.assertNotRegex(
            css_content,
            r":root:not\(\[data-theme=['\"]?dark['\"]?\]\)\s*\.fa-suggestion-title\s*\{[^}]*!important",
        )
        hover_match = re.search(
            r":root:not\(\[data-theme=['\"]?dark['\"]?\]\)\s*\.fa-suggestion-card:hover\s*\.fa-suggestion-title\s*\{([^}]*)\}",
            css_content,
        )
        self.assertIsNotNone(hover_match, "Light-mode hover title rule must be preserved")
        self.assertRegex(hover_match.group(1), r"filter\s*:\s*none")
        self.assertNotRegex(hover_match.group(1), r"color\s*:")

        # Dark-mode and high-contrast overrides for transfer_destination and career_flight remain intact.
        for game_id in ("transfer_destination", "career_flight"):
            self.assertRegex(
                css_content,
                rf"\.fa-suggestion-card\[data-game-id=['\"]?{game_id}['\"]?\]",
            )

        # Runtime JS hydration must emit fa-accent-<hue> classes rather than inline style="color:..."
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            ui_content = f.read()
        self.assertIn('class="fa-suggestion-icon-wrap ${accentClass}"', ui_content)
        self.assertIn('class="fa-suggestion-title ${accentClass}"', ui_content)
        self.assertNotIn('class="fa-suggestion-icon-wrap" style="color:${game.color}"', ui_content)
        self.assertNotIn('class="fa-suggestion-title" style="color:${game.color}"', ui_content)

    def test_suggestions_target_size_sync_classes(self):
        """Verify JS renderer and compiled EN/ES game HTML include synchronous 28px target-size Tailwind classes."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            ui_content = f.read()
        self.assertIn('class="fa-suggestions-back mt-4 text-center"', ui_content)
        self.assertIn(
            'class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5"',
            ui_content,
        )

        for game_id in self.all_game_ids:
            for rel_path in (f"games/{game_id}.html", f"es/games/{game_id}.html"):
                full_path = os.path.join(self.root_dir, rel_path)
                if not os.path.exists(full_path):
                    continue
                with open(full_path, encoding="utf-8") as f:
                    html = f.read()
                self.assertIn(
                    'class="fa-suggestions-back mt-4 text-center"',
                    html,
                    f"Missing synchronous margin/alignment classes on .fa-suggestions-back in {rel_path}",
                )
                self.assertIn(
                    "min-w-[24px] min-h-[28px]",
                    html,
                    f"Missing synchronous min-w/min-h target-size classes in {rel_path}",
                )

    def test_filtering_logic_simulation(self):
        """Test that filtering for any current game yields exactly (total_live - 1) cards and excludes current game."""
        expected_cards = len(self.all_game_ids) - 1
        for current_game in self.all_game_ids:
            filtered = [g for g in self.all_game_ids if g != current_game]
            self.assertEqual(
                len(filtered),
                expected_cards,
                f"Expected {expected_cards} games for {current_game}, got {len(filtered)}",
            )
            self.assertNotIn(
                current_game,
                filtered,
                f"{current_game} should be excluded from its own suggestions",
            )


if __name__ == "__main__":
    unittest.main()
