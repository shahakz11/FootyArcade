import os
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestPassportFcAddLife(unittest.TestCase):
    def test_passport_fc_template_add_life_wiring(self):
        """Verify passport_fc template and engine contain button, onChange toggle, and click handler."""
        from scripts.i18n_locale import render_template_i18n

        template_path = os.path.join(REPO_ROOT, "templates", "passport_fc_template.html")
        with open(template_path, encoding="utf-8") as f:
            content = render_template_i18n(f.read(), "en")
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "passport_fc.js"), encoding="utf-8"
        ) as f:
            engine = f.read()

        # 1. Check button in HTML lives bar
        self.assertIn('id="add-life-btn"', content)
        self.assertIn("+1 Life", content)
        self.assertIn("engines/passport_fc.min.js?v=", content)

        # 2. Check FootyLives add-life-btn delegation
        self.assertIn("addBtnId: 'add-life-btn'", engine)
        self.assertIn("isGameOver: () => gameOver", engine)

    def test_player_chain_template_add_life_wiring(self):
        """Verify player_chain template and engine contain button and FootyLives addBtnId wiring."""
        template_path = os.path.join(REPO_ROOT, "templates", "player_chain_template.html")
        with open(template_path, encoding="utf-8") as f:
            content = f.read()
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "player_chain.js"), encoding="utf-8"
        ) as f:
            engine = f.read()

        # Check button in HTML
        self.assertIn('id="add-life-btn"', content)
        self.assertIn("engines/player_chain.min.js?v=", content)

        # Check FootyLives add-life-btn delegation
        self.assertIn("addBtnId: 'add-life-btn'", engine)
        self.assertIn("isGameOver: () => gameOver", engine)

    def test_compiled_passport_games_add_life(self):
        """Verify compiled games in games/ and es/games/ have add-life-btn and load versioned engine."""
        en_game_path = os.path.join(REPO_ROOT, "games", "passport_fc.html")
        es_game_path = os.path.join(REPO_ROOT, "es", "games", "passport_fc.html")

        if os.path.exists(en_game_path):
            with open(en_game_path, encoding="utf-8") as f:
                en_content = f.read()
            self.assertIn('id="add-life-btn"', en_content)
            self.assertIn("+1 Life", en_content)
            self.assertIn("engines/passport_fc.min.js?v=", en_content)

        if os.path.exists(es_game_path):
            with open(es_game_path, encoding="utf-8") as f:
                es_content = f.read()
            self.assertIn('id="add-life-btn"', es_content)
            self.assertIn("+1 Vida", es_content)
            self.assertIn("engines/passport_fc.min.js?v=", es_content)


if __name__ == "__main__":
    unittest.main()
