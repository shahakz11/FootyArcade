"""
tests/test_played_with_dataset.py — Unit & Integrity Tests for Played With Game
================================================================================
"""

import os
import csv
import unittest

CSV_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "daily_played_with_games.csv")


class TestPlayedWithDataset(unittest.TestCase):
    def test_dataset_exists(self):
        self.assertTrue(os.path.exists(CSV_PATH), f"{CSV_PATH} does not exist")

    def test_puzzle_count_and_steps(self):
        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(len(rows), 365 * 5, f"Expected 1825 rows, got {len(rows)}")

        puzzles = {}
        for r in rows:
            gday = int(r["game_day"])
            if gday not in puzzles:
                puzzles[gday] = []
            puzzles[gday].append(r)

        self.assertEqual(len(puzzles), 365, f"Expected 365 puzzles, got {len(puzzles)}")

        for gday, steps in puzzles.items():
            self.assertEqual(len(steps), 5, f"Puzzle #{gday} must have exactly 5 steps")

            # Verify step numbering 1..5
            step_nums = [int(s["step_number"]) for s in steps]
            self.assertEqual(step_nums, [1, 2, 3, 4, 5], f"Puzzle #{gday} steps not 1..5")

            # Verify mystery player peak value >= 30,000,000
            first = steps[0]
            peak_val = int(first["mystery_peak_value"])
            self.assertGreaterEqual(
                peak_val,
                30_000_000,
                f"Puzzle #{gday} mystery player {first['mystery_player']} peak value {peak_val} < 30M",
            )

            # Verify appearance count is strictly non-decreasing: C1 <= C2 <= C3 <= C4 <= C5
            apps = [int(s["appearances_together"]) for s in steps]
            for i in range(len(apps) - 1):
                self.assertLessEqual(
                    apps[i], apps[i + 1], f"Puzzle #{gday} appearances not non-decreasing: {apps}"
                )
            self.assertLess(
                apps[0],
                apps[4],
                f"Puzzle #{gday} Clue 1 ({apps[0]}) must be strictly less than Clue 5 ({apps[4]})",
            )

            # Verify all 5 teammates in a puzzle are distinct
            tm_ids = [s["teammate_id"] for s in steps]
            self.assertEqual(
                len(set(tm_ids)), 5, f"Puzzle #{gday} contains duplicate teammates: {tm_ids}"
            )

            # Verify mystery player is not one of their own teammates
            self.assertNotIn(
                first["mystery_id"], tm_ids, f"Puzzle #{gday} mystery player in teammates list"
            )

    def test_unique_mystery_players_across_all_days(self):
        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        day_to_mystery = {}
        for r in rows:
            gday = int(r["game_day"])
            mid = str(r["mystery_id"]).strip()
            if gday in day_to_mystery:
                self.assertEqual(
                    day_to_mystery[gday],
                    mid,
                    f"Puzzle #{gday} has inconsistent mystery_id values across steps",
                )
            else:
                day_to_mystery[gday] = mid

        self.assertEqual(len(day_to_mystery), 365, "Expected 365 game_day entries")
        unique_ids = set(day_to_mystery.values())
        self.assertEqual(
            len(unique_ids),
            365,
            f"Expected 365 unique mystery_id values across 365 game_days, found {len(unique_ids)}",
        )

    def test_generate_puzzles_tier_fallback_no_duplicates(self):
        from collections import Counter, defaultdict
        import build_played_with_datasets as bpw

        # Synthetic pool where t1 exhausts early (2 players) and must fall back to t2/t3/t4
        tier_values = [120_000_000] * 2 + [75_000_000] * 6 + [45_000_000] * 6 + [35_000_000] * 6
        p_info = {}
        target_pids = set()
        teammate_matrix = defaultdict(Counter)
        teammate_shared_clubs = defaultdict(lambda: defaultdict(set))

        # Shared teammate pool (IDs 1000..1024)
        for tid in range(1000, 1025):
            p_info[tid] = {
                "player_id": tid,
                "name": f"Teammate {tid}",
                "country": "Spain",
                "position": "Midfield",
                "peak_val": 10_000_000.0,
                "current_club": "Test FC",
            }

        for idx, peak_val in enumerate(tier_values, start=1):
            pid = idx
            target_pids.add(pid)
            p_info[pid] = {
                "player_id": pid,
                "name": f"Mystery {pid}",
                "country": "France",
                "position": "Attack",
                "peak_val": float(peak_val),
                "current_club": "Test FC",
            }
            for offset, tid in enumerate(range(1000, 1025)):
                teammate_matrix[pid][tid] = 30 - offset
                teammate_shared_clubs[pid][tid].add("Test FC")

        rows = bpw.generate_puzzles(
            p_info, target_pids, teammate_matrix, teammate_shared_clubs, num_days=len(tier_values)
        )
        day_mids = {int(r["game_day"]): r["mystery_id"] for r in rows}
        self.assertEqual(len(day_mids), len(tier_values))
        self.assertEqual(
            len(set(day_mids.values())),
            len(tier_values),
            "Tier fallback must increment fallback cursor and never duplicate mystery_id values",
        )

    def test_shared_clubs_canonicalized_in_load_dataset_and_csv(self):
        import json
        import tempfile
        import build_played_with_datasets as bpw
        from scripts.alias_utils import (
            build_normalized_club_alias_map,
            canonical_club_name,
            get_club_alias_map,
            load_aliases_config,
        )

        cfg = load_aliases_config()
        cmap = get_club_alias_map(cfg)
        nmap = build_normalized_club_alias_map(cmap)

        # 1. Committed CSV must have 0 non-canonical shared_clubs
        with open(CSV_PATH, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                gday = row["game_day"]
                for club in json.loads(row["shared_clubs"]):
                    canon = canonical_club_name(club, cmap, nmap) or club
                    self.assertEqual(
                        club,
                        canon,
                        f"Played With day {gday} has non-canonical club {club!r} != {canon!r}",
                    )

        # 2. Synthetic load_dataset fixture verifies raw legal names normalize to canonical clubs
        if bpw.pd is None:
            return
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "clubs.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "club_id,name\n"
                    "1,Associazione Sportiva Roma\n"
                    "2,Società Sportiva Lazio S.p.A.\n"
                    "3,Brugge KV\n"
                )
            with open(os.path.join(tmpdir, "players.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,current_club_name,image_url\n"
                    "10,Mystery Star,Italy,Midfield,Central Midfield,50000000,Brugge KV,https://img.a.com/10.jpg\n"
                    "20,Clue Mate,Italy,Attack,Centre-Forward,20000000,Associazione Sportiva Roma,https://img.a.com/20.jpg\n"
                )
            with open(os.path.join(tmpdir, "appearances.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_id,player_id,player_club_id,minutes_played\n"
                    "100,10,1,90\n"
                    "100,20,1,90\n"
                    "101,10,2,90\n"
                    "101,20,2,90\n"
                    "102,10,3,90\n"
                    "102,20,3,90\n"
                )
            p_info, _targets, _matrix, shared = bpw.load_dataset(dc_path=tmpdir)
            self.assertEqual(shared[10][20], {"Roma", "Lazio", "Club Brugge"})
            self.assertEqual(p_info[10]["current_club"], "Club Brugge")
            self.assertEqual(p_info[20]["current_club"], "Roma")


if __name__ == "__main__":
    unittest.main()
