import os
import unittest


class TestHintAndLifeToasts(unittest.TestCase):
    """
    Automated regression tests for Task #41:
    Verifies that all 6 game templates, footy-ui.css, footy-ui.js, and footy-i18n.js
    contain consistent, localized toast notifications for Hints and +1 Life additions.
    """

    def setUp(self):
        self.base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.css_path = os.path.join(self.base_dir, "games", "footy-ui.css")
        self.js_path = os.path.join(self.base_dir, "games", "footy-ui.js")
        self.i18n_path = os.path.join(self.base_dir, "games", "footy-i18n.js")
        self.templates_dir = os.path.join(self.base_dir, "templates")

    def test_css_toast_info_styling(self):
        """Verify .fa-toast-info uses editorial amber styling without legacy neon glow in footy-ui-deferred.css"""
        deferred_css_path = os.path.join(self.base_dir, "games", "footy-ui-deferred.css")
        with open(deferred_css_path, encoding="utf-8") as f:
            css = f.read()

        self.assertIn(".fa-toast-info", css)
        self.assertIn("Plus Jakarta Sans", css)
        self.assertIn("#f59e0b", css)
        self.assertNotIn("#ffd700", css)
        self.assertNotIn("--fa-toast-info-glow", css)
        self.assertNotIn("rgba(255, 215, 0", css)

    def test_i18n_toast_dictionary_keys(self):
        """Verify toast_life_added and toast_hint_revealed exist for both EN and ES in footy-i18n.js"""
        with open(self.i18n_path, encoding="utf-8") as f:
            i18n = f.read()

        # English
        self.assertIn("toast_life_added: '+1 Life! ❤️'", i18n)
        self.assertIn("toast_hint_revealed: 'Hint revealed! 💡'", i18n)

        # Spanish
        self.assertIn("toast_life_added: '¡+1 Vida! ❤️'", i18n)
        self.assertIn("toast_hint_revealed: '¡Pista revelada! 💡'", i18n)

    def test_footy_lives_add_triggers_toast(self):
        """Verify FootyLives.prototype.add in footy-ui.js triggers a toast when lives are added"""
        with open(self.js_path, encoding="utf-8") as f:
            js = f.read()

        self.assertRegex(
            js,
            r"(?:this\.add\s*=|add:)\s*\(n = 1, reason = 'bonus', opts = \{\}\) =>",
        )
        self.assertIn("toast_life_added", js)
        self.assertRegex(
            js,
            r"toast\(\s*(?:toastMsg|_tKey\(\s*'toast_life_added'[^;]*?\))\s*,\s*'success'\s*\)",
        )

    def _assert_top10_engine_hint_toast(self):
        engine_path = os.path.join(self.base_dir, "games", "footy-top10-engine.js")
        with open(engine_path, encoding="utf-8") as f:
            engine = f.read()

        self.assertIn("function revealHint(index, silent = false)", engine)
        self.assertIn("FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true })", engine)
        self.assertIn("toast_hint_revealed", engine)
        self.assertIn("if (!silent && !gameOver)", engine)
        self.assertIn("revealHint(i, true);", engine)
        self.assertIn("revealHint(index, true);", engine)

    def test_top_transfers_hint_toast(self):
        """Verify top_transfers uses footy-top10-engine.min.js whose revealHint supports silent mode and dispatches FootyUI.toast"""
        self._assert_top10_engine_hint_toast()
        template_path = os.path.join(self.templates_dir, "top_transfers_template.html")
        with open(template_path, encoding="utf-8") as f:
            tpl = f.read()
        with open(
            os.path.join(self.base_dir, "src", "engines", "top_transfers.js"), encoding="utf-8"
        ) as f:
            content = f.read()

        self.assertIn("footy-top10-engine.min.js", tpl)
        self.assertIn("engines/top_transfers.min.js?v=", tpl)
        self.assertIn("FootyTop10.init(", content)
        self.assertIn("hintElementIds", content)
        self.assertIn("getHintAnnouncementParts", content)

    def test_top_scorers_hint_toast(self):
        """Verify top_scorers uses footy-top10-engine.min.js whose revealHint supports silent mode and dispatches FootyUI.toast"""
        self._assert_top10_engine_hint_toast()
        template_path = os.path.join(self.templates_dir, "top_scorers_template.html")
        with open(template_path, encoding="utf-8") as f:
            tpl = f.read()
        with open(
            os.path.join(self.base_dir, "src", "engines", "top_scorers.js"), encoding="utf-8"
        ) as f:
            content = f.read()

        self.assertIn("footy-top10-engine.min.js", tpl)
        self.assertIn("engines/top_scorers.min.js?v=", tpl)
        self.assertIn("FootyTop10.init(", content)
        self.assertIn("hintElementIds", content)
        self.assertIn("getHintAnnouncementParts", content)

    def test_club_connect_hint_toast(self):
        """Verify revealCardHint in src/engines/club_connect.js dispatches FootyUI.toast with hint_revealed and guards trackHint"""
        with open(
            os.path.join(self.base_dir, "src", "engines", "club_connect.js"), encoding="utf-8"
        ) as f:
            content = f.read()

        self.assertIn("function revealCardHint(index, silent = false)", content)
        self.assertIn("FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true })", content)
        self.assertIn("toast_hint_revealed", content)
        self.assertIn("if (!silent)", content)

    def test_transfer_destination_hint_toast(self):
        """Verify reveal-btn in src/engines/transfer_destination.js dispatches FootyUI.toast with hint_revealed"""
        with open(
            os.path.join(self.base_dir, "src", "engines", "transfer_destination.js"),
            encoding="utf-8",
        ) as f:
            content = f.read()

        self.assertIn("FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true })", content)
        self.assertIn("toast_hint_revealed", content)

    def test_player_chain_hint_toast(self):
        """Verify hint-nat-btn and hint-pos-btn in src/engines/player_chain.js dispatch FootyUI.toast"""
        with open(
            os.path.join(self.base_dir, "src", "engines", "player_chain.js"), encoding="utf-8"
        ) as f:
            content = f.read()

        self.assertIn("FootyUI.toast(msg, 'info')", content)
        self.assertIn("Nationality revealed:", content)
        self.assertIn("Position revealed:", content)

    def test_passport_fc_hint_toast(self):
        """Verify revealActiveHint in src/engines/passport_fc.js dispatches localized FootyUI.toast with hint_revealed"""
        with open(
            os.path.join(self.base_dir, "src", "engines", "passport_fc.js"), encoding="utf-8"
        ) as f:
            content = f.read()

        self.assertIn("FootyUI.toast(hintToastMsg, 'info', { silentAnnounce: true })", content)
        self.assertIn("toast_hint_revealed", content)


if __name__ == "__main__":
    unittest.main()
