"""
test_more_or_less.py — Unit and integration tests for the daily More or Less stats puzzle.
"""

from __future__ import annotations

import json
import os
import unittest

import more_or_less_generator as mol

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestMoreOrLessGenerator(unittest.TestCase):
    def test_deterministic_generation_per_day(self):
        p1 = mol.generate_more_or_less_puzzle(1)
        p1_again = mol.generate_more_or_less_puzzle(1)
        p2 = mol.generate_more_or_less_puzzle(2)

        self.assertEqual(p1, p1_again, "Generator must be deterministic for the same game_day")
        self.assertNotEqual(
            p1["chain"], p2["chain"], "Different days must generate different chains"
        )

    def test_consecutive_pairs_have_distinct_players_stats_and_unequal_values(self):
        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
        with open(stats_path, encoding="utf-8") as f:
            profiles = json.load(f)["profiles"]

        for day in range(1, 35):
            puzzle = mol.generate_more_or_less_puzzle(day, stats_path=stats_path)
            self.assertEqual(puzzle["game_day"], day)
            self.assertEqual(puzzle["total_rounds"], mol.DEFAULT_CHAIN_ROUNDS)
            chain = puzzle["chain"]
            self.assertEqual(len(chain), mol.DEFAULT_CHAIN_ROUNDS + 1)

            seen_players = set()
            for idx, node in enumerate(chain):
                pid_str = str(node["player_id"])
                self.assertNotIn(
                    pid_str,
                    seen_players,
                    f"Day {day}: player {node['name']} repeated in the same chain",
                )
                seen_players.add(pid_str)

                sk = node["stat_key"]
                self.assertIn(sk, mol.COMPARABLE_STAT_KEYS)
                self.assertIsInstance(node["stat_value"], int)
                self.assertGreaterEqual(node["stat_value"], 0)

                # Verify exact parity with data/player_career_stats_summary.json
                self.assertIn(pid_str, profiles)
                sec, field, _, _ = mol.STAT_META_BY_KEY[sk]
                self.assertEqual(profiles[pid_str][sec][field], node["stat_value"])

                if idx > 0:
                    prev = chain[idx - 1]
                    self.assertNotEqual(
                        str(prev["player_id"]),
                        pid_str,
                        f"Day {day} round {idx}: consecutive duplicate player",
                    )
                    self.assertNotEqual(
                        prev["stat_key"],
                        sk,
                        f"Day {day} round {idx}: consecutive duplicate stat_key '{sk}'",
                    )
                    self.assertNotEqual(
                        prev["stat_value"],
                        node["stat_value"],
                        f"Day {day} round {idx}: consecutive tied stat_value {node['stat_value']}",
                    )

    def test_compiled_pages_sitemap_and_sw_include_more_or_less(self):
        en_page = os.path.join(ROOT_DIR, "games", "more_or_less.html")
        es_page = os.path.join(ROOT_DIR, "es", "games", "more_or_less.html")
        self.assertTrue(os.path.isfile(en_page), "Missing compiled games/more_or_less.html")
        self.assertTrue(os.path.isfile(es_page), "Missing compiled es/games/more_or_less.html")

        with open(en_page, encoding="utf-8") as f:
            en_html = f.read()
        with open(es_page, encoding="utf-8") as f:
            es_html = f.read()

        self.assertIn("DAILY_MOREORLESS_GAME", en_html)
        self.assertIn("more_or_less.min.js", en_html)
        self.assertIn('id="give-up-btn"', en_html)
        self.assertIn("Give Up", en_html)
        self.assertIn("MÁS O MENOS", es_html)
        self.assertIn("DAILY_MOREORLESS_GAME", es_html)
        self.assertIn('id="give-up-btn"', es_html)
        self.assertIn("Rendirse", es_html)

        tpl_path = os.path.join(ROOT_DIR, "templates", "more_or_less_template.html")
        with open(tpl_path, encoding="utf-8") as f:
            tpl_html = f.read()
        self.assertIn('id="give-up-btn"', tpl_html)

        engine_src = os.path.join(ROOT_DIR, "src", "engines", "more_or_less.js")
        with open(engine_src, encoding="utf-8") as f:
            engine_js = f.read()
        self.assertNotIn("FootyShare", engine_js)
        self.assertIn("buildShareOpts", engine_js)
        self.assertIn("FootyUI.share", engine_js)
        self.assertIn("buildBackInTimeLinks", engine_js)
        self.assertIn("bindGiveUpButton", engine_js)

        with open(os.path.join(ROOT_DIR, "sitemap.xml"), encoding="utf-8") as f:
            sitemap_index = f.read()
        self.assertIn("https://playmaker.best/sitemap-core.xml", sitemap_index)
        with open(os.path.join(ROOT_DIR, "sitemap-core.xml"), encoding="utf-8") as f:
            sitemap = f.read()
        self.assertIn("https://playmaker.best/games/more_or_less.html", sitemap)
        self.assertIn("https://playmaker.best/es/games/more_or_less.html", sitemap)

    def test_all_365_days_have_no_total_assists_and_disambiguate_all_homonyms(self):
        import unicodedata

        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
        with open(stats_path, encoding="utf-8") as f:
            summary_payload = json.load(f)

        self.assertEqual(summary_payload.get("as_of_date"), "2026-06-30")
        self.assertNotIn("overall.total_assists", mol.COMPARABLE_STAT_KEYS)

        pool = mol.load_eligible_profiles(stats_path)
        homonym_keys = mol.get_homonym_name_keys(stats_path)
        self.assertGreaterEqual(
            len(homonym_keys), 20, "Expected full-catalog homonym keys across summary + all_players"
        )
        for expected_name in ("Otávio", "Danilo", "Rodri", "Fernando"):
            self.assertIn(
                mol._normalize_name_key(expected_name),
                homonym_keys,
                f"Expected homonym key for {expected_name}",
            )

        for p in pool:
            if mol._normalize_name_key(p["name"]) in homonym_keys:
                self.assertTrue(
                    str(p.get("disambiguation") or "").strip(),
                    f"Pool homonym {p['name']} ({p['player_id']}) missing disambiguation",
                )

        for day in range(1, 366):
            puzzle = mol.generate_more_or_less_puzzle(day, stats_path=stats_path)
            for node in puzzle["chain"]:
                self.assertNotEqual(node["stat_key"], "overall.total_assists")
                self.assertFalse(
                    any(unicodedata.category(ch) == "Cf" for ch in node["name"]),
                    f"Day {day}: invisible Unicode char in {node['name']!r}",
                )
                self.assertNotEqual(node["nationality"].lower(), "unknown")
                if mol._normalize_name_key(node["name"]) in homonym_keys:
                    self.assertTrue(
                        str(node.get("disambiguation") or "").strip(),
                        f"Day {day}: homonym {node['name']} ({node['player_id']}) missing disambiguation",
                    )

        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        mol_cfg = next(g for g in games if g["id"] == "more_or_less")
        self.assertEqual(mol_cfg["freshnessDate"], "June 2026")
        self.assertEqual(mol_cfg["freshnessDate_es"], "junio de 2026")

    def test_more_or_less_has_zero_cross_mode_inversions_against_top_scorers(self):
        import csv

        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
        scorers_csv = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(stats_path, encoding="utf-8") as f:
            profiles = json.load(f)["profiles"]

        inversions = []
        with open(scorers_csv, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                pid = str(row.get("player_id") or "").strip()
                if pid not in profiles:
                    continue
                club = profiles[pid].get("club", {})
                ts_goals = int(row.get("goals") or 0)
                ts_apps = int(row.get("appearances") or 0)
                if ts_goals > int(club.get("goals") or 0):
                    inversions.append(
                        (pid, row.get("player_name"), "goals", ts_goals, club.get("goals"))
                    )
                if ts_apps > int(club.get("appearances") or 0):
                    inversions.append(
                        (
                            pid,
                            row.get("player_name"),
                            "appearances",
                            ts_apps,
                            club.get("appearances"),
                        )
                    )

        self.assertEqual(inversions, [], f"Cross-mode inversions found: {inversions[:10]}")

    def test_is_valid_portrait_url_accepts_verified_and_rejects_placeholders(self):
        valid_urls = [
            "https://commons.wikimedia.org/wiki/Special:FilePath/Thierry_Henry_(51649035951)_(cropped).jpg?width=300",
            "https://commons.wikimedia.org/wiki/Special:FilePath/Erling_Braut_Haaland_Norway.jpg?width=300",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/Thierry_Henry_2011.jpg/800px-Thierry_Henry_2011.jpg",
            "assets/players/thierry_henry.jpg",
            "/assets/players/erling_haaland.webp",
        ]
        for url in valid_urls:
            self.assertTrue(mol.is_valid_portrait_url(url), f"Expected valid portrait URL: {url}")

        invalid_urls = [
            "",
            None,
            "   ",
            "https://img.a.transfermarkt.technology/portrait/header/3207-1683199668.jpg?lm=1",
            "http://img.a.transfermarkt.technology/portrait/header/10-1448468291.jpg?lm=1",
            "https://img.a.transfermarkt.technology/portrait/header/default.jpg?lm=1",
            "https://img.a.transfermarkt.technology/portrait/header/default.png",
            "https://example.com/placeholder.jpg",
        ]
        for url in invalid_urls:
            self.assertFalse(
                mol.is_valid_portrait_url(url),
                f"Expected invalid portrait URL to be rejected: {url!r}",
            )

    def test_all_pool_summary_chains_and_html_payloads_have_verified_portraits(self):
        import re

        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
        with open(stats_path, encoding="utf-8") as f:
            profiles = json.load(f)["profiles"]

        # 1. Zero Transfermarkt hotlinks and every non-empty portrait URL is verified Wikimedia/local
        with_portrait = 0
        for pid, prof in profiles.items():
            img_url = str(prof.get("image_url") or "").strip()
            self.assertNotIn(
                "transfermarkt.technology",
                img_url.lower(),
                f"Summary profile {pid} ({prof.get('name')}) still hotlinks Transfermarkt CDN: {img_url!r}",
            )
            if img_url:
                with_portrait += 1
                self.assertTrue(
                    mol.is_valid_portrait_url(img_url),
                    f"Summary profile {pid} ({prof.get('name')}) has invalid portrait URL: {img_url!r}",
                )
        self.assertGreaterEqual(
            with_portrait / max(len(profiles), 1),
            0.90,
            f"Expected >=90% of profiles to have Wikimedia P18 portraits (got {with_portrait}/{len(profiles)})",
        )

        # 2. Every player in the eligible More or Less pool has a verified portrait URL
        pool = mol.load_eligible_profiles(stats_path)
        self.assertGreaterEqual(len(pool), 50)
        henry = next((p for p in pool if str(p["player_id"]) == "3207"), None)
        self.assertIsNotNone(henry, "Thierry Henry (3207) must remain in the eligible star pool")
        self.assertTrue(
            henry["image_url"].startswith("https://commons.wikimedia.org/wiki/Special:FilePath/"),
            f"Thierry Henry should use Wikimedia Commons P18 URL, got: {henry['image_url']!r}",
        )
        for p in pool:
            self.assertTrue(
                mol.is_valid_portrait_url(p.get("image_url")),
                f"Eligible pool player {p['player_id']} ({p['name']}) has invalid portrait URL: {p.get('image_url')!r}",
            )

        # 3. Every node across all 365 daily More or Less chains has a verified portrait URL
        for day in range(1, 366):
            puzzle = mol.generate_more_or_less_puzzle(day, stats_path=stats_path)
            for idx, node in enumerate(puzzle["chain"]):
                self.assertTrue(
                    mol.is_valid_portrait_url(node.get("image_url")),
                    f"Day {day} node {idx} ({node['name']}) has invalid portrait URL: {node.get('image_url')!r}",
                )

        # 4. Compiled EN/ES pages and HTML template embed valid portrait URLs for every node
        for rel_path in (
            os.path.join("games", "more_or_less.html"),
            os.path.join("es", "games", "more_or_less.html"),
            os.path.join("templates", "more_or_less_template.html"),
        ):
            full_path = os.path.join(ROOT_DIR, rel_path)
            with open(full_path, encoding="utf-8") as f:
                html = f.read()
            m = re.search(r"const DAILY_MOREORLESS_GAME\s*=\s*(\{.*?\});", html, flags=re.DOTALL)
            self.assertIsNotNone(m, f"{rel_path} missing DAILY_MOREORLESS_GAME payload")
            payload = json.loads(m.group(1))
            chain = payload.get("chain") or []
            self.assertGreaterEqual(len(chain), 2, f"{rel_path} chain too short")
            for idx, node in enumerate(chain):
                self.assertTrue(
                    mol.is_valid_portrait_url(node.get("image_url")),
                    f"{rel_path} node {idx} ({node.get('name')}) has invalid portrait URL: {node.get('image_url')!r}",
                )

    def test_generator_excludes_empty_and_placeholder_portraits_even_in_fallback_pool(self):
        import tempfile

        fixture = {
            "as_of_date": "2026-06-30",
            "count": 3,
            "profiles": {
                "1": {
                    "player_id": 1,
                    "name": "Valid Player",
                    "nationality": "Spain",
                    "position": "Attack",
                    "peak_market_value": 1000000.0,
                    "image_url": "https://commons.wikimedia.org/wiki/Special:FilePath/Valid_Player.jpg?width=300",
                    "club": {"goals": 50, "appearances": 150, "assists": 20, "clubs": ["Valencia"]},
                    "international": {"caps": 10, "goals": 3},
                    "overall": {"total_appearances": 160, "total_goals": 53},
                },
                "2": {
                    "player_id": 2,
                    "name": "Missing Portrait Player",
                    "nationality": "Spain",
                    "position": "Attack",
                    "peak_market_value": 50000000.0,
                    "image_url": "",
                    "club": {"goals": 60, "appearances": 160, "assists": 25, "clubs": ["Valencia"]},
                    "international": {"caps": 15, "goals": 5},
                    "overall": {"total_appearances": 175, "total_goals": 65},
                },
                "3": {
                    "player_id": 3,
                    "name": "Default Silhouette Player",
                    "nationality": "Spain",
                    "position": "Attack",
                    "peak_market_value": 50000000.0,
                    "image_url": "https://img.a.transfermarkt.technology/portrait/header/default.jpg?lm=1",
                    "club": {"goals": 70, "appearances": 170, "assists": 30, "clubs": ["Valencia"]},
                    "international": {"caps": 20, "goals": 7},
                    "overall": {"total_appearances": 190, "total_goals": 77},
                },
            },
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
            json.dump(fixture, tf)
            tmp_path = tf.name
        try:
            pool = mol.load_eligible_profiles(tmp_path)
            self.assertEqual([p["player_id"] for p in pool], [1])
        finally:
            os.unlink(tmp_path)

    def test_load_eligible_profiles_excludes_incomplete_profiles_from_stars_and_fallback(self):
        """Non-complete profiles are excluded from both stars and fallback pools regardless of MIN_STAR_PEAK_VALUE."""
        import tempfile

        valid_img = "https://commons.wikimedia.org/wiki/Special:FilePath/Test_Player.jpg?width=300"

        def _make_profile(pid: int, peak_mv: float, completeness: str) -> dict:
            return {
                "player_id": pid,
                "name": f"Player {pid}",
                "nationality": "Spain",
                "position": "Attack",
                "peak_market_value": peak_mv,
                "image_url": valid_img,
                "club_stats_source": "salimt_player_performances"
                if completeness == "complete"
                else "davidcariboo_appearances_post_2012",
                "club_stats_completeness": completeness,
                "club": {"goals": 50, "appearances": 150, "assists": 20, "clubs": ["Valencia"]},
                "international": {"caps": 20, "goals": 5},
                "overall": {"total_appearances": 170, "total_goals": 55},
            }

        # 1. Fallback pool (< 50 stars): high-value and low-value non-complete profiles excluded
        fallback_profiles = {
            "1": _make_profile(1, 5_000_000.0, "complete"),
            "2": _make_profile(2, 100_000_000.0, "partial_post_2012"),
            "3": _make_profile(3, 5_000_000.0, "incomplete"),
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
            json.dump({"as_of_date": "2026-06-30", "profiles": fallback_profiles}, tf)
            tmp_fallback = tf.name
        try:
            pool_fb = mol.load_eligible_profiles(tmp_fallback, all_players_path=None)
            self.assertEqual([p["player_id"] for p in pool_fb], [1])
        finally:
            os.unlink(tmp_fallback)

        # 2. Stars pool (>= 50 stars): high-value non-complete profiles still excluded
        star_profiles = {str(i): _make_profile(i, 50_000_000.0, "complete") for i in range(1, 55)}
        star_profiles["200"] = _make_profile(200, 120_000_000.0, "partial_post_2012")
        star_profiles["201"] = _make_profile(201, 150_000_000.0, "incomplete")
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
            json.dump({"as_of_date": "2026-06-30", "profiles": star_profiles}, tf)
            tmp_stars = tf.name
        try:
            pool_stars = mol.load_eligible_profiles(tmp_stars, all_players_path=None)
            star_ids = {p["player_id"] for p in pool_stars}
            self.assertEqual(len(star_ids), 54)
            self.assertNotIn(200, star_ids)
            self.assertNotIn(201, star_ids)
        finally:
            os.unlink(tmp_stars)

    def test_template_and_compiled_league_pages_preserve_cls_min_height_reservations(self):
        """templates/more_or_less_template.html and all 16 compiled league pages retain the four PR #1009 CLS min-h-* classes."""
        import glob
        import re

        required_reservations = (
            ("status-hud", "min-h-[112px] sm:min-h-[116px]"),
            ("round-progress-bar", "min-h-[8px]"),
            ("arena-section", "min-h-[320px] sm:min-h-[504px]"),
            ("comparison-prompt", "min-h-[40px] sm:min-h-[48px]"),
        )

        def assert_has_reservations(path: str) -> None:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            for elem_id, expected_cls in required_reservations:
                match = re.search(
                    rf'<[a-z]+\b[^>]*\bid="{re.escape(elem_id)}"[^>]*>',
                    html,
                    flags=re.DOTALL | re.IGNORECASE,
                )
                self.assertIsNotNone(match, f"{path} is missing element #{elem_id}")
                self.assertIn(
                    expected_cls,
                    match.group(0),
                    f"{path} element #{elem_id} is missing CLS reservation {expected_cls!r}",
                )

        assert_has_reservations(os.path.join(ROOT_DIR, "templates", "more_or_less_template.html"))

        league_pages = sorted(
            glob.glob(os.path.join(ROOT_DIR, "leagues", "*", "more-or-less", "index.html"))
            + glob.glob(os.path.join(ROOT_DIR, "es", "ligas", "*", "mas-o-menos", "index.html"))
        )
        self.assertEqual(
            len(league_pages),
            20,
            f"Expected 20 compiled EN/ES league more-or-less pages, found {len(league_pages)}",
        )
        for page_path in league_pages:
            assert_has_reservations(page_path)


if __name__ == "__main__":
    unittest.main()
