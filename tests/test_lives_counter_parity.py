"""Parity tests ensuring static SSR #lives-counter, runtime initial lives, and games.json match.

Checks every life-based game (initialLives > 0 in games.json) across:
  - Its source template in templates/
  - All compiled English live and _d1.._d<maxBackDays> archive pages in games/
  - All compiled Spanish live and _d1.._d<maxBackDays> archive pages in es/games/
  - The shared Top-10 runtime engine in games/footy-top10-engine.js

Supports both inline game scripts (`const INITIAL_LIVES = N;`) and extracted
Top-10 engine pages (`footy-top10-engine.js` + `FootyTop10.init({ initialLives: N })`).
Non-life-based games (initialLives <= 0, such as teammates) are skipped.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import json
import re
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
GAMES_JSON_PATH = ROOT_DIR / "games.json"
TOP10_ENGINE_PATH = ROOT_DIR / "games" / "footy-top10-engine.js"

LIVES_COUNTER_RE = re.compile(
    r'<span\b[^>]*\bid=["\']lives-counter["\'][^>]*>\s*(\d+)\s*</span>',
    re.DOTALL,
)
INITIAL_LIVES_RE = re.compile(r"\bconst\s+INITIAL_LIVES\s*=\s*(\d+)\s*;")
TOP10_ENGINE_SCRIPT_RE = re.compile(
    r'<script\b[^>]*\bsrc=["\'][^"\']*footy-top10-engine\.min\.js(?:\?[^"\']*)?["\']',
)
GAME_ENGINE_SCRIPT_RE = re.compile(
    r'<script\b[^>]*\bsrc=["\'][^"\']*engines/([a-z0-9_-]+)\.min\.js(?:\?[^"\']*)?["\']',
)
TOP10_INIT_LIVES_RE = re.compile(
    r"\bFootyTop10\.init\s*\(\s*\{[\s\S]*?(?<![A-Za-z0-9_$])initialLives\s*:\s*(\d+)\b",
)


def extract_ssr_lives_counter(html: str) -> int | None:
    """Return the integer rendered inside <span id="lives-counter">...</span>, or None."""
    match = LIVES_COUNTER_RE.search(html)
    return int(match.group(1)) if match else None


def extract_initial_lives_const(html: str) -> int | None:
    """Return the integer assigned to `const INITIAL_LIVES = N;`, or None."""
    match = INITIAL_LIVES_RE.search(html)
    return int(match.group(1)) if match else None


def extract_top10_initial_lives(html: str, source_text: str | None = None) -> int | None:
    """Return `initialLives: N` passed to `FootyTop10.init({...})` when the engine script is loaded."""
    if not TOP10_ENGINE_SCRIPT_RE.search(html):
        return None
    target = source_text if source_text is not None else html
    match = TOP10_INIT_LIVES_RE.search(target)
    return int(match.group(1)) if match else None


def extract_runtime_initial_lives(html: str) -> int | None:
    """Return runtime initial lives from inline script, FootyTop10.init, or external src/engines/<game>.js."""
    inline_val = extract_initial_lives_const(html)
    if inline_val is not None:
        return inline_val
    top10_val = extract_top10_initial_lives(html)
    if top10_val is not None:
        return top10_val
    eng_match = GAME_ENGINE_SCRIPT_RE.search(html)
    if eng_match:
        engine_path = ROOT_DIR / "src" / "engines" / f"{eng_match.group(1)}.js"
        if engine_path.is_file():
            engine_src = engine_path.read_text(encoding="utf-8")
            val = extract_initial_lives_const(engine_src)
            if val is not None:
                return val
            return extract_top10_initial_lives(html, source_text=engine_src)
    return None


def load_games() -> list[dict]:
    """Load all game configs from games.json."""
    return json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))


def load_life_based_games() -> list[dict]:
    """Return all games in games.json configured with initialLives > 0."""
    return [g for g in load_games() if (g.get("initialLives") or 0) > 0]


def compiled_page_paths(game: dict) -> list[Path]:
    """Return live and available _d1.._d<maxBackDays> compiled EN and ES paths for a game."""
    game_id = game["id"]
    max_back_days = int(game.get("maxBackDays", 7))
    launch_str = game.get("launchDate")
    if launch_str:
        try:
            launch_dt = date.fromisoformat(str(launch_str))
            today_utc = datetime.now(timezone.utc).date()
            max_back_days = min(max_back_days, max(0, (today_utc - launch_dt).days))
        except ValueError:
            pass
    paths: list[Path] = []
    for base_dir in (ROOT_DIR / "games", ROOT_DIR / "es" / "games"):
        paths.append(base_dir / f"{game_id}.html")
        for day in range(1, max_back_days + 1):
            paths.append(base_dir / f"{game_id}_d{day}.html")
    return paths


class TestLivesCounterParity(unittest.TestCase):
    def test_top10_engine_wires_config_initial_lives(self):
        self.assertTrue(TOP10_ENGINE_PATH.is_file(), "Missing games/footy-top10-engine.js")
        engine = TOP10_ENGINE_PATH.read_text(encoding="utf-8")
        self.assertRegex(
            engine,
            r"\bconst\s+INITIAL_LIVES\s*=\s*config\.initialLives\s*;",
            "footy-top10-engine.js must bind INITIAL_LIVES from config.initialLives",
        )
        self.assertRegex(
            engine,
            r"new\s+FootyUI\.FootyLives\s*\(\s*\{[\s\S]*?\binitial\s*:\s*INITIAL_LIVES\b",
            "footy-top10-engine.js must initialize FootyUI.FootyLives with initial: INITIAL_LIVES",
        )
        self.assertIn(
            "initialLives: INITIAL_LIVES",
            engine,
            "footy-top10-engine.js must pass initialLives: INITIAL_LIVES to result modals",
        )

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
            js_lives = extract_runtime_initial_lives(html)

            if ssr_lives != expected:
                mismatches.append(
                    f"{template_rel}: SSR #lives-counter={ssr_lives!r} != games.json initialLives={expected}"
                )
            if js_lives != expected:
                mismatches.append(
                    f"{template_rel}: runtime initialLives={js_lives!r} != games.json initialLives={expected}"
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
                js_lives = extract_runtime_initial_lives(html)

                if ssr_lives != expected:
                    mismatches.append(
                        f"{rel}: SSR #lives-counter={ssr_lives!r} != games.json initialLives={expected}"
                    )
                if js_lives != expected:
                    mismatches.append(
                        f"{rel}: runtime initialLives={js_lives!r} != games.json initialLives={expected}"
                    )
                if "initialVidas:" in html:
                    mismatches.append(
                        f"{rel}: found corrupted JS key 'initialVidas:' (expected 'initialLives:')"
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

    def test_runtime_extractor_handles_inline_and_top10_engine_configs(self):
        inline_html = "<script>const INITIAL_LIVES = 5;</script>"
        self.assertEqual(extract_runtime_initial_lives(inline_html), 5)

        top10_html = (
            '<script src="../games/footy-top10-engine.min.js?v=18"></script>\n'
            "<script>FootyTop10.init({ gameId: 'top_scorers', initialLives: 6 });</script>"
        )
        self.assertEqual(extract_runtime_initial_lives(top10_html), 6)

        missing_engine_script = (
            "<script>FootyTop10.init({ gameId: 'top_scorers', initialLives: 6 });</script>"
        )
        self.assertIsNone(extract_runtime_initial_lives(missing_engine_script))

        corrupted_es_html = (
            '<script src="../../games/footy-top10-engine.min.js?v=18"></script>\n'
            "<script>FootyTop10.init({ gameId: 'top_scorers', initialVidas: 6 });</script>"
        )
        self.assertIsNone(extract_runtime_initial_lives(corrupted_es_html))


if __name__ == "__main__":
    unittest.main()
