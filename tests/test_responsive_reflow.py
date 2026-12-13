#!/usr/bin/env python3
"""
tests/test_responsive_reflow.py
===============================
Validates WCAG 2.2 SC 1.4.10 Reflow shared CSS rules in games/footy-ui.css,
template/lobby class wiring, and compiled English/Spanish HTML output.
"""

import os
import re
import unittest

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))


def read_file(rel_path: str) -> str:
    with open(os.path.join(BASE_DIR, rel_path), 'r', encoding='utf-8') as f:
        return f.read()


class TestResponsiveReflow(unittest.TestCase):

    def test_footy_ui_css_reflow_rules(self):
        css = read_file('games/footy-ui.css')

        # Requirement 1: #fa-lives-bar wraps cleanly (WCAG Technique C31)
        lives_match = re.search(r'#fa-lives-bar\s*\{([^}]+)\}', css)
        self.assertIsNotNone(lives_match, '#fa-lives-bar rule missing')
        self.assertIn('flex-wrap: wrap', lives_match.group(1))
        self.assertIn('gap:', lives_match.group(1))

        # Requirement 2: .fa-leaderboard-table mobile reflow (WCAG Technique C32)
        self.assertIn('table.fa-leaderboard-table', css)
        self.assertIn('table-layout: fixed', css)
        self.assertIn('overflow-wrap: anywhere', css)
        self.assertIn('.fa-leaderboard-table .redacted-box', css)
        self.assertIn('max-width: 7rem', css)
        self.assertIn('.fa-leaderboard-table button:focus-visible', css)

        # Requirement 4: .fa-game-header mobile reflow
        self.assertIn('header.fa-game-header', css)
        self.assertIn('.fa-game-header-brand', css)
        self.assertIn('.fa-game-header-controls', css)
        self.assertIn('.fa-game-header-title', css)

        # Requirement 5: .fa-standings-stats fluid 3-column grid
        self.assertIn('div.fa-standings-stats', css)
        self.assertIn('grid-template-columns: repeat(3, minmax(0, 1fr))', css)
        self.assertIn('min-width: 0', css)

    def test_leaderboard_templates_and_compiled_pages(self):
        for rel in (
            'templates/top_transfers_template.html',
            'templates/top_scorers_template.html',
            'games/top_transfers.html',
            'es/games/top_transfers.html',
            'games/top_scorers.html',
            'es/games/top_scorers.html',
        ):
            html = read_file(rel)
            self.assertIn('fa-leaderboard-table', html, f'{rel} missing .fa-leaderboard-table')
            self.assertNotIn('redacted-box w-28', html, f'{rel} still has fixed w-28 redacted bar')
            self.assertIn('redacted-box w-full max-w-[7rem]', html, f'{rel} missing fluid redacted bar')

        # Ensure Spanish table headers stayed localized during compilation
        es_transfers = read_file('es/games/top_transfers.html')
        self.assertIn('>Coste<', es_transfers)
        self.assertIn('>Acciones<', es_transfers)

        es_scorers = read_file('es/games/top_scorers.html')
        self.assertIn('>Goles<', es_scorers)
        self.assertIn('>Acciones<', es_scorers)

    def test_linem_up_header_classes(self):
        for rel in (
            'templates/linem_up_template.html',
            'games/linem_up.html',
            'es/games/linem_up.html',
        ):
            html = read_file(rel)
            self.assertIn('fa-game-header', html, f'{rel} missing .fa-game-header')
            self.assertIn('fa-game-header-brand', html, f'{rel} missing .fa-game-header-brand')
            self.assertIn('fa-game-header-title', html, f'{rel} missing .fa-game-header-title')
            self.assertIn('fa-game-header-controls', html, f'{rel} missing .fa-game-header-controls')

    def test_lobby_standings_stats_classes(self):
        for rel in ('index.html', 'es/index.html'):
            html = read_file(rel)
            self.assertIn('fa-standings-stats', html, f'{rel} missing .fa-standings-stats')


if __name__ == '__main__':
    unittest.main()
