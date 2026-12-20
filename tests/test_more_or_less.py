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
        with open(stats_path, "r", encoding="utf-8") as f:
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

        with open(en_page, "r", encoding="utf-8") as f:
            en_html = f.read()
        with open(es_page, "r", encoding="utf-8") as f:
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
        with open(tpl_path, "r", encoding="utf-8") as f:
            tpl_html = f.read()
        self.assertIn('id="give-up-btn"', tpl_html)

        engine_src = os.path.join(ROOT_DIR, "src", "engines", "more_or_less.js")
        with open(engine_src, "r", encoding="utf-8") as f:
            engine_js = f.read()
        self.assertNotIn("FootyShare", engine_js)
        self.assertIn("buildShareOpts", engine_js)
        self.assertIn("FootyUI.share", engine_js)
        self.assertIn("buildBackInTimeLinks", engine_js)
        self.assertIn("bindGiveUpButton", engine_js)

        with open(os.path.join(ROOT_DIR, "sitemap.xml"), "r", encoding="utf-8") as f:
            sitemap = f.read()
        self.assertIn("https://playmaker.best/games/more_or_less.html", sitemap)
        self.assertIn("https://playmaker.best/es/games/more_or_less.html", sitemap)

    def test_all_365_days_have_no_total_assists_and_disambiguate_all_homonyms(self):
        import unicodedata
        from collections import Counter

        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
        with open(stats_path, "r", encoding="utf-8") as f:
            summary_payload = json.load(f)

        self.assertEqual(summary_payload.get("as_of_date"), "2025-09-30")
        self.assertNotIn("overall.total_assists", mol.COMPARABLE_STAT_KEYS)

        pool = mol.load_eligible_profiles(stats_path)
        name_counts = Counter(mol._normalize_name_key(p["name"]) for p in pool)
        homonym_keys = {k for k, v in name_counts.items() if v > 1}
        self.assertGreaterEqual(len(homonym_keys), 4, "Expected at least 4 homonym pairs in pool")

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

        with open(os.path.join(ROOT_DIR, "games.json"), "r", encoding="utf-8") as f:
            games = json.load(f)
        mol_cfg = next(g for g in games if g["id"] == "more_or_less")
        self.assertEqual(mol_cfg["freshnessDate"], "September 2025")
        self.assertEqual(mol_cfg["freshnessDate_es"], "septiembre de 2025")


if __name__ == "__main__":
    unittest.main()
