"""
tests/test_anyone_but_dataset.py — Unit & Integrity Tests for Anyone But Game
=============================================================================
"""

import os
import csv
import json
import unittest

CSV_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "daily_anyone_but_games.csv")


class TestAnyoneButDataset(unittest.TestCase):
    def test_dataset_exists(self):
        self.assertTrue(os.path.exists(CSV_PATH), f"{CSV_PATH} does not exist")

    def test_puzzle_count_and_tables(self):
        games_json = os.path.join(os.path.dirname(os.path.dirname(__file__)), "games.json")
        with open(games_json, "r", encoding="utf-8") as f:
            cycle_days = next(int(g["cycleDays"]) for g in json.load(f) if g["id"] == "anyone_but")

        with open(CSV_PATH, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(
            len(rows), cycle_days * 3, f"Expected {cycle_days * 3} rows, got {len(rows)}"
        )

        puzzles = {}
        for r in rows:
            gday = int(r["game_day"])
            if gday not in puzzles:
                puzzles[gday] = []
            puzzles[gday].append(r)

        self.assertEqual(
            len(puzzles), cycle_days, f"Expected {cycle_days} puzzles, got {len(puzzles)}"
        )

        for gday, tables in puzzles.items():
            self.assertEqual(len(tables), 3, f"Puzzle #{gday} must have exactly 3 tables")

            # Verify table numbering 1..3
            tbl_nums = [int(t["table_number"]) for t in tables]
            self.assertEqual(tbl_nums, [1, 2, 3], f"Puzzle #{gday} table numbers not 1..3")

            excluded_name = tables[0]["excluded_player"]
            self.assertTrue(bool(excluded_name), f"Puzzle #{gday} missing excluded player name")

            all_answers = []
            for t in tables:
                answers = json.loads(t["answers"])
                self.assertIsInstance(answers, list)
                self.assertGreaterEqual(
                    len(answers), 3, f"Puzzle #{gday} table {t['table_number']} has < 3 answers"
                )
                self.assertLessEqual(
                    len(answers), 25, f"Puzzle #{gday} table {t['table_number']} has > 25 answers"
                )
                self.assertEqual(len(answers), int(t["answer_count"]))

                # Excluded player must NOT be in answers
                self.assertNotIn(
                    excluded_name.lower(),
                    [a.lower() for a in answers],
                    f"Puzzle #{gday} excluded player {excluded_name} is in table {t['table_number']} answers!",
                )
                all_answers.extend(answers)

            # Verify unique answers across the puzzle
            unique_answers = set(all_answers)
            self.assertGreaterEqual(
                len(unique_answers),
                8,
                f"Puzzle #{gday} has only {len(unique_answers)} unique answers (< 8)",
            )
            self.assertLessEqual(
                len(unique_answers),
                50,
                f"Puzzle #{gday} has {len(unique_answers)} unique answers (> 50)",
            )

    def test_day_3_historical_legends_accepted(self):
        """Verifies that pre-2012 legends (Zambrotta, Henry, etc.) are accepted for Day 3."""
        import fetch_daily

        game_data, extra = fetch_daily.load_anyone_but(3)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["excluded_player"], "Zlatan Ibrahimović")
        t2 = game_data["tables"][1]
        self.assertEqual(t2["label"], "Played for BOTH Barcelona & Juventus")
        answers = t2["answers"]
        self.assertIn("Gianluca Zambrotta", answers)
        self.assertIn("Thierry Henry", answers)
        self.assertIn("Lilian Thuram", answers)
        self.assertIn("Edgar Davids", answers)

    def test_fetch_daily_loader(self):
        import fetch_daily

        game_data, extra = fetch_daily.load_anyone_but(1)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["excluded_player"], "Bernardo Silva")
        self.assertEqual(len(game_data["tables"]), 3)
        self.assertEqual(extra, {})

    def test_whitelist_market_value_deduplication_and_secondary_lookup(self):
        """Higher MarketValue keeps canonical priority and (normalized_name, nationality) lookup preserves homonyms."""
        from build_anyone_but_datasets import (
            build_whitelist_lookups,
            load_player_whitelist_with_lookups,
        )
        from scripts.alias_utils import normalize_search_text

        synthetic = [
            {
                "player_id": 15511,
                "Name": "Robinho",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 80_000_000,
            },
            {
                "player_id": 1082524,
                "Name": "Robinho",
                "Nationality": "Portugal",
                "Position": "Defender",
                "MarketValue": 550_000,
            },
            {
                "player_id": 8019,
                "Name": "Simão",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 25_000_000,
            },
            {
                "player_id": 58281,
                "Name": "Simão",
                "Nationality": "Brazil",
                "Position": "Goalkeeper",
                "MarketValue": 300_000,
            },
        ]
        players, by_id, by_norm_nat = build_whitelist_lookups(synthetic)

        self.assertEqual(players["Robinho"]["nationality"], "Brazil")
        self.assertEqual(players["Robinho"]["market_value"], 80_000_000.0)
        self.assertEqual(players["Simão"]["nationality"], "Portugal")
        self.assertEqual(players["Simão"]["market_value"], 25_000_000.0)

        self.assertEqual(by_id["15511"]["nationality"], "Brazil")
        self.assertEqual(by_id["1082524"]["nationality"], "Portugal")
        self.assertIn((normalize_search_text("Robinho"), "Brazil"), by_norm_nat)
        self.assertIn((normalize_search_text("Robinho"), "Portugal"), by_norm_nat)
        self.assertIn((normalize_search_text("Simão"), "Portugal"), by_norm_nat)
        self.assertIn((normalize_search_text("Simão"), "Brazil"), by_norm_nat)

        real_players, _, real_by_norm_nat = load_player_whitelist_with_lookups()
        self.assertEqual(real_players["Robinho"]["nationality"], "Brazil")
        self.assertEqual(real_players["Danilo"]["nationality"], "Brazil")
        self.assertEqual(real_players["Simão"]["nationality"], "Portugal")
        self.assertEqual(real_players["Igor"]["nationality"], "Portugal")
        self.assertIn((normalize_search_text("Robinho"), "Brazil"), real_by_norm_nat)

    def test_homonym_isolation_and_zero_wrong_nationality_answers(self):
        """Zero wrong-nationality homonyms (Robinho, Danilo, Simão, Igor, etc.) appear across all 540 rows."""
        import re
        from scripts.nationality_utils import get_nation_from_demonym
        from scripts.verify_daily_puzzles import (
            _get_anyone_but_ref_data,
            _verify_nat_club_answer_nationality,
            _expected_nat_goals_pool,
        )
        from scripts.name_normalization import normalize_player_name

        ref_data = _get_anyone_but_ref_data(reload_cache=True)

        with open(CSV_PATH, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        for r in rows:
            lbl = r["table_label"]
            answers = json.loads(r["answers"])
            gday = r["game_day"]
            tnum = r["table_number"]

            m_nc = re.match(r"^(.+?)\s+who played for\s+(.+)$", lbl)
            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)

            if m_nc:
                nat = get_nation_from_demonym(m_nc.group(1).strip())
                club = m_nc.group(2).strip()
                self.assertIsNotNone(nat, f"Unmapped demonym in '{lbl}'")
                for a in answers:
                    ok, reason = _verify_nat_club_answer_nationality(a, nat, club, ref_data)
                    self.assertTrue(
                        ok, f"Day {gday} T{tnum} ({lbl}): wrong-nationality '{a}': {reason}"
                    )
            elif m_ng:
                nat = get_nation_from_demonym(m_ng.group(1).strip())
                thresh = int(m_ng.group(2))
                self.assertIsNotNone(nat, f"Unmapped demonym in '{lbl}'")
                if nat == "Portugal":
                    self.assertNotIn(
                        "Robinho",
                        answers,
                        f"Day {gday} T{tnum}: Brazilian Robinho leaked into {lbl}",
                    )
                if nat == "Belgium":
                    self.assertNotIn(
                        "Danilo", answers, f"Day {gday} T{tnum}: Brazilian Danilo leaked into {lbl}"
                    )
                if nat == "Brazil":
                    self.assertNotIn(
                        "Simão", answers, f"Day {gday} T{tnum}: Portuguese Simão leaked into {lbl}"
                    )
                if nat != "Portugal":
                    self.assertNotIn(
                        "Igor", answers, f"Day {gday} T{tnum}: Portuguese Igor leaked into {lbl}"
                    )

                expected_map = _expected_nat_goals_pool(ref_data, nat, thresh, r["excluded_player"])
                actual_norms = {normalize_player_name(a) for a in answers}
                self.assertEqual(
                    actual_norms,
                    set(expected_map.keys()),
                    f"Day {gday} T{tnum} ({lbl}) does not match full ID-verified pool",
                )

    def test_nat_goals_subset_monotonicity_and_day73_modric(self):
        """All nat_goals tables satisfy same-day and cross-day subset monotonicity, including Luka Modrić on Day 73."""
        import re
        from collections import defaultdict
        from scripts.nationality_utils import get_nation_from_demonym
        from scripts.name_normalization import normalize_player_name

        with open(CSV_PATH, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        by_nat = defaultdict(list)
        day73_tables = {}
        for r in rows:
            lbl = r["table_label"]
            ans = json.loads(r["answers"])
            if int(r["game_day"]) == 73:
                day73_tables[int(r["table_number"])] = (lbl, ans)
            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)
            if not m_ng:
                continue
            nat = get_nation_from_demonym(m_ng.group(1).strip())
            thresh = int(m_ng.group(2))
            by_nat[nat].append(
                {
                    "game_day": int(r["game_day"]),
                    "table_number": int(r["table_number"]),
                    "excluded_norm": normalize_player_name(r["excluded_player"]),
                    "threshold": thresh,
                    "answers_norm": {normalize_player_name(a) for a in ans},
                    "label": lbl,
                }
            )

        # Explicit Day 73 Luka Modrić monotonicity check
        self.assertIn(2, day73_tables)
        self.assertIn(3, day73_tables)
        t2_lbl, t2_ans = day73_tables[2]
        t3_lbl, t3_ans = day73_tables[3]
        self.assertIn("Croatian with 75+ career goals", t2_lbl)
        self.assertIn("Croatian with 100+ career goals", t3_lbl)
        self.assertIn("Luka Modrić", t2_ans)
        self.assertIn("Luka Modrić", t3_ans)
        self.assertTrue(
            set(t3_ans).issubset(set(t2_ans)), f"Day 73 inversion: {set(t3_ans) - set(t2_ans)}"
        )

        # Exhaustive same-day & cross-day monotonicity across every nationality
        for nat, entries in by_nat.items():
            for a in entries:
                for b in entries:
                    if a["threshold"] <= b["threshold"]:
                        diff = (b["answers_norm"] - {a["excluded_norm"]}) - a["answers_norm"]
                        self.assertEqual(
                            diff,
                            set(),
                            f"Subset inversion for {nat}: Day {b['game_day']} ({b['threshold']}+) "
                            f"has players missing from Day {a['game_day']} ({a['threshold']}+): {diff}",
                        )

    def test_legend_inclusion_shearer_lineker_henry_platini(self):
        """Undisputed legends (Shearer, Lineker, Henry, Platini) are included in their respective nat_goals tables."""
        import fetch_daily

        day12, _ = fetch_daily.load_anyone_but(12)
        self.assertIsNotNone(day12)
        self.assertEqual(day12["excluded_player"], "Harry Kane")
        t3_day12 = day12["tables"][2]
        self.assertEqual(t3_day12["label"], "English with 150+ career goals")
        self.assertIn("Alan Shearer", t3_day12["answers"])
        self.assertIn("Gary Lineker", t3_day12["answers"])

        day19, _ = fetch_daily.load_anyone_but(19)
        self.assertIsNotNone(day19)
        self.assertEqual(day19["excluded_player"], "Antoine Griezmann")
        t3_day19 = day19["tables"][2]
        self.assertEqual(t3_day19["label"], "French with 150+ career goals")
        self.assertIn("Thierry Henry", t3_day19["answers"])
        self.assertIn("Michel Platini", t3_day19["answers"])


if __name__ == "__main__":
    unittest.main()
