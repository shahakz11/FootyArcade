"""Parity tests ensuring static SSR #lives-counter, const INITIAL_LIVES, and games.json match.

Checks every life-based game (initialLives > 0 in games.json) across:
  - Its source template in templates/
  - All compiled English live and _d1.._d<maxBackDays> archive pages in games/
  - All compiled Spanish live and _d1.._d<maxBackDays> archive pages in es/games/

Non-life-based games (initialLives <= 0, such as teammates) are skipped.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
GAMES_JSON_PATH = ROOT_DIR / "games.json"

LIVES_COUNTER_RE = re.compile(
    r'<span\b[^>]*\bid=["\']lives-counter["\'][^>]*>\s*(\d+)\s*</span>',
    re.DOTALL,
)
INITIAL_LIVES_RE = re.compile(r"\bconst\s+INITIAL_LIVES\s*=\s*(\d+)\s*;")


def extract_ssr_lives_counter(html: str) -> int | None:
    """Return the integer rendered inside <span id="lives-counter">...</span>, or None."""
    match = LIVES_COUNTER_RE.search(html)
    return int(match.group(1)) if match else None


def extract_initial_lives_const(html: str) -> int | None:
    """Return the integer assigned to `const INITIAL_LIVES = N;`, or None."""
    match = INITIAL_LIVES_RE.search(html)
    return int(match.group(1)) if match else None


def load_games() -> list[dict]:
    """Load all game configs from games.json."""
    return json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))


def load_life_based_games() -> list[dict]:
    """Return all games in games.json configured with initialLives > 0."""
    return [g for g in load_games() if (g.get("initialLives") or 0) > 0]


def compiled_page_paths(game: dict) -> list[Path]:
    """Return live and _d1.._d<maxBackDays> compiled EN and ES paths for a game."""
    game_id = game["id"]
    max_back_days = int(game.get("maxBackDays", 7))
    paths: list[Path] = []
    for base_dir in (ROOT_DIR / "games", ROOT_DIR / "es" / "games"):
        paths.append(base_dir / f"{game_id}.html")
        for day in range(1, max_back_days + 1):
            paths.append(base_dir / f"{game_id}_d{day}.html")
    return paths


class TestLivesCounterParity(unittest.TestCase):
    def test_templates_match_games_json_initial_lives(self):
        life_games = load_life_based_games()
        self.assertGreater(len(life_games), 0, "Expected at least one life-based game")

        mismatches: list[str] = []
        for game in life_games:
            expected = int(game["initialLives"])
            template_rel = f"templates/{game['templateFile']}"
            template_path = ROOT_DIR / template_rel
            self.assertTrue(template_path.is_file(), f"Missing template: {template_rel}")

            html = template_path.read_text(encoding="utf-8")
            ssr_lives = extract_ssr_lives_counter(html)
            js_lives = extract_initial_lives_const(html)

            if ssr_lives != expected:
                mismatches.append(
                    f"{template_rel}: SSR #lives-counter={ssr_lives!r} != games.json initialLives={expected}"
                )
            if js_lives != expected:
                mismatches.append(
                    f"{template_rel}: const INITIAL_LIVES={js_lives!r} != games.json initialLives={expected}"
                )

        self.assertEqual(mismatches, [], "\n".join(mismatches))

    def test_compiled_en_and_es_pages_match_games_json_initial_lives(self):
        life_games = load_life_based_games()
        mismatches: list[str] = []

        for game in life_games:
            expected = int(game["initialLives"])
            for page_path in compiled_page_paths(game):
                rel = page_path.relative_to(ROOT_DIR).as_posix()
                if not page_path.is_file():
                    mismatches.append(f"{rel}: compiled page missing")
                    continue

                html = page_path.read_text(encoding="utf-8")
                ssr_lives = extract_ssr_lives_counter(html)
                js_lives = extract_initial_lives_const(html)

                if ssr_lives != expected:
                    mismatches.append(
                        f"{rel}: SSR #lives-counter={ssr_lives!r} != games.json initialLives={expected}"
                    )
                if js_lives != expected:
                    mismatches.append(
                        f"{rel}: const INITIAL_LIVES={js_lives!r} != games.json initialLives={expected}"
                    )

        self.assertEqual(mismatches, [], "\n".join(mismatches))

    def test_non_life_based_games_are_skipped(self):
        all_games = load_games()
        life_game_ids = {g["id"] for g in load_life_based_games()}
        non_life_games = [g for g in all_games if (g.get("initialLives") or 0) <= 0]
        self.assertGreater(len(non_life_games), 0, "Expected at least one non-life-based game")
        for game in non_life_games:
            self.assertNotIn(game["id"], life_game_ids)

    def test_regex_handles_multiline_and_attribute_bearing_spans(self):
        multiline_html = '<span>Lives:&nbsp;<span\n        id="lives-counter">5</span></span>'
        self.assertEqual(extract_ssr_lives_counter(multiline_html), 5)

        attr_html = '<span id="lives-counter" class="font-headline text-lg text-white">5</span>'
        self.assertEqual(extract_ssr_lives_counter(attr_html), 5)

        reordered_attr_html = "<span class=\"font-headline\" id='lives-counter'> 3 </span>"
        self.assertEqual(extract_ssr_lives_counter(reordered_attr_html), 3)


if __name__ == "__main__":
    unittest.main()
