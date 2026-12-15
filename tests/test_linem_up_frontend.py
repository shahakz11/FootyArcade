#!/usr/bin/env python3
"""
tests/test_linem_up_frontend.py
===============================
Validates the Lin'em Up HTML templates and compiled output for Playmaker
UX/UI contract compliance.
"""

import os
import json
import unittest

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
TEMPLATE_PATH = os.path.join(BASE_DIR, 'templates', 'linem_up_template.html')
COMPILED_EN = os.path.join(BASE_DIR, 'games', 'linem_up.html')
COMPILED_ES = os.path.join(BASE_DIR, 'es', 'games', 'linem_up.html')
GAMES_JSON = os.path.join(BASE_DIR, 'games.json')

class TestLinemUpFrontend(unittest.TestCase):

    def test_games_json_entry(self):
        with open(GAMES_JSON, 'r', encoding='utf-8') as f:
            games = json.load(f)
        linem_up = next((g for g in games if g.get('id') == 'linem_up'), None)
        self.assertIsNotNone(linem_up, "linem_up entry missing from games.json")
        self.assertEqual(linem_up.get('accentHex'), '#a3e635')
        self.assertEqual(linem_up.get('initialLives'), 5)
        self.assertEqual(linem_up.get('dataVariable'), 'DAILY_LINEMUP_GAME')
        self.assertEqual(linem_up.get('storageKey'), 'footy_v2_linem_up')

    def test_compiled_files_exist(self):
        self.assertTrue(os.path.exists(TEMPLATE_PATH), "Template missing")
        self.assertTrue(os.path.exists(COMPILED_EN), "English compiled game missing")
        self.assertTrue(os.path.exists(COMPILED_ES), "Spanish compiled game missing")

    def test_required_dom_ids_in_compiled_html(self):
        with open(COMPILED_EN, 'r', encoding='utf-8') as f:
            html = f.read()

        required_ids = [
            'puzzle-badge',
            'fa-lives-bar',
            'lives-counter',
            'fa-heart-icon',
            'give-up-btn',
            'fa-guess-panel',
            'guess-input',
            'autocomplete-list',
            'submit-btn',
            'error-message',
            'wrong-guesses-section',
            'wrong-guesses-container',
            'result-modal',
            'modal-icon',
            'modal-title',
            'modal-message',
            'modal-score',
            'modal-streak',
            'modal-best',
            'modal-share-btn',
            'modal-close-btn',
            'modal-close-btn2',
            'bit-wrapper',
            'back-in-time-container',
            'how-to-play-modal',
            'fa-game-suggestions',
            'daily-game-data'
        ]

        for elem_id in required_ids:
            self.assertIn(f'id="{elem_id}"', html, f"Missing required element ID: {elem_id}")

    def test_css_variables_and_dark_tokens(self):
        with open(COMPILED_EN, 'r', encoding='utf-8') as f:
            html = f.read()

        self.assertIn('--fa-accent-rgb: 163, 230, 53', html)
        self.assertIn('#0e0e0e', html)
        self.assertIn('#131313', html)
        self.assertIn('DAILY_LINEMUP_GAME', html)

    def test_user_reported_requirements(self):
        with open(COMPILED_EN, 'r', encoding='utf-8') as f:
            html = f.read()

        # 1. Add life button present and wired
        self.assertIn('id="add-life-btn"', html)
        self.assertIn('+1 Life', html)

        # 2. No team chooser bar tabs (single unified search for both teams)
        self.assertNotIn('id="tab-home-btn"', html)
        self.assertNotIn('id="tab-away-btn"', html)
        self.assertNotIn('id="tab-both-btn"', html)

        # 3. Both home and away pitch cards render simultaneously
        self.assertIn('id="home-pitch-card"', html)
        self.assertIn('id="away-pitch-card"', html)
        self.assertIn('id="home-pitch-board"', html)
        self.assertIn('id="away-pitch-board"', html)

        # 4. Interactive hint mechanism on blank player cards
        self.assertIn('slot-hint-btn', html)
        self.assertIn('revealSlotHint', html)

        # 5. Day navigation buttons exist
        self.assertIn('id="nav-back-btn"', html)
        self.assertIn('id="nav-front-btn"', html)

        # 6. Injection occurs before micro-interaction script
        daily_idx = html.find('id="daily-game-data"')
        script_idx = html.find("const GAME_ID")
        self.assertTrue(daily_idx > 0, "daily-game-data must be present")
        self.assertTrue(script_idx > daily_idx, f"daily-game-data (at {daily_idx}) must be injected BEFORE the game script (at {script_idx})")

        # 7. No invalid storage.getHistory calls (uses FootyStorage getPuzzleResult & getStats)
        self.assertNotIn('storage.getHistory', html, "storage.getHistory does not exist on FootyStorage")
        self.assertIn('checkAlreadyPlayed', html)
        self.assertIn('restoreInProgressState', html)

        # 8. Dropdown only submission validation
        self.assertIn('matchedPlayer', html)
        self.assertIn('Please select a footballer from the dropdown list.', html)

        # 9. Flip animation only on newly solved player
        self.assertIn('newlySolvedPlayerId', html)

        # 10. Mobile-responsive slot sizing & fluid name wrapping (WCAG 2.2 SC 1.4.12)
        self.assertIn('min-w-0 max-w-[130px]', html)
        self.assertIn('fa-wrap-text', html)

        # 11. Modal close button listeners
        self.assertIn("document.getElementById('modal-close-btn')?.addEventListener('click', () => modal.hide())", html)
        self.assertIn("document.getElementById('modal-close-btn2')?.addEventListener('click', () => modal.hide())", html)

        # 12. Partial win support (>= 50%)
        self.assertIn('isPartial', html)
        self.assertIn('SOLID EFFORT!', html)

        # 13. Dynamic asset URL resolution for crests in ES and EN
        self.assertIn('resolveAssetUrl', html)

        # 14. SEO & Rules Article present
        self.assertIn('What is Lin\'em Up?', html)
        self.assertIn('fa-game-suggestions', html)

        # 15. No getTopMatch fallback to arbitrary player (rejects unlisted input)
        #     and confirm-before-submit dropdown contract (no auto-submit in onSelect)
        self.assertNotIn('dropdown.getTopMatch', html)
        self.assertNotIn('lastDropdownSelectTimestamp', html)
        self.assertNotIn('onSelect:', html)
        self.assertIn('dropdown.getSelected()', html)
        self.assertIn('FootyUI.normalizeStr', html)

        # 16. Formation-based tactical lines
        self.assertIn('getTacticalDepth', html)
        self.assertIn('getHorizontalWeight', html)

        # 17. Day 1 reset
        self.assertIn('PUZZLE #1', html)

        # 18. Spanish localization checks
        with open(os.path.join(BASE_DIR, 'es', 'games', 'linem_up.html'), 'r', encoding='utf-8') as f:
            es_html = f.read()
        self.assertIn('ADIVINA CUALQUIER TITULAR (DE CUALQUIER EQUIPO)', es_html)
        self.assertIn('ACERTADOS', es_html)
        self.assertIn('RENDIRSE', es_html)
        self.assertIn('atletico_madrid.png', es_html)

if __name__ == '__main__':
    unittest.main()
