import os
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestPassportFcPoolVisibility(unittest.TestCase):
    def test_passport_fc_template_pool_visibility_gating(self):
        """Verify src/engines/passport_fc.js conceals pool counts during active gameplay."""
        engine_path = os.path.join(REPO_ROOT, "src", "engines", "passport_fc.js")
        with open(engine_path, "r", encoding="utf-8") as f:
            content = f.read()

        # Verify poolText is gated behind gameOver
        self.assertIn("if (gameOver) {", content)
        self.assertIn("pf_only_one_unicorn", content)
        self.assertIn("pf_qualifying_players", content)
        self.assertIn("pf_unicorn_stamp", content)
        self.assertIn("pf_stamp_title", content)

        # Verify answerDetail poolBadge is gated behind gameOver
        self.assertIn("const poolBadge = gameOver", content)
        self.assertIn("pf_total_qualifying", content)

        # Verify end-game summary breakdown retains player count and accordion
        self.assertIn("populateSummaryBreakdown", content)
        self.assertIn("passport_view_all_qualifying", content)

    def test_fetch_daily_spanish_replacements(self):
        """Verify games/footy-i18n.js contains EN and ES translations for Passport FC active ladder labels."""
        i18n_path = os.path.join(REPO_ROOT, "games", "footy-i18n.js")
        with open(i18n_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("Stamp #{num}", content)
        self.assertIn("Sello #{num}", content)
        self.assertIn("The Unicorn Stamp", content)
        self.assertIn("El Sello Unicornio", content)

    def test_compiled_passport_games_contain_gating(self):
        """Verify compiled games in games/ and es/games/ load the versioned passport_fc engine."""
        en_game_path = os.path.join(REPO_ROOT, "games", "passport_fc.html")
        es_game_path = os.path.join(REPO_ROOT, "es", "games", "passport_fc.html")

        if os.path.exists(en_game_path):
            with open(en_game_path, "r", encoding="utf-8") as f:
                en_content = f.read()
            self.assertIn("engines/passport_fc.min.js?v=", en_content)

        if os.path.exists(es_game_path):
            with open(es_game_path, "r", encoding="utf-8") as f:
                es_content = f.read()
            self.assertIn("engines/passport_fc.min.js?v=", es_content)


if __name__ == "__main__":
    unittest.main()
