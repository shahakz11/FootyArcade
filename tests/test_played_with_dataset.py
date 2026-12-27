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
            p_info, _targets, _matrix, shared = bpw.load_dataset(
                dc_path=tmpdir, career_club_index={}
            )
            self.assertEqual(shared[10][20], {"Roma", "Lazio", "Club Brugge"})
            self.assertEqual(p_info[10]["current_club"], "Club Brugge")
            self.assertEqual(p_info[20]["current_club"], "Roma")

    def test_load_dataset_reconciles_swapped_lineup_and_excludes_non_career_clubs(self):
        import tempfile
        import build_played_with_datasets as bpw

        if bpw.pd is None:
            return
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "clubs.csv"), "w", encoding="utf-8") as f:
                f.write("club_id,name\n1,Arsenal FC\n2,Vorskla Poltava\n3,Chelsea FC\n")
            with open(os.path.join(tmpdir, "players.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,current_club_name,image_url\n"
                    "392765,Emile Smith Rowe,England,Midfield,Attacking Midfield,40000000,Arsenal FC,https://img.a.com/392765.jpg\n"
                    "433177,Bukayo Saka,England,Attack,Right Winger,140000000,Arsenal FC,https://img.a.com/433177.jpg\n"
                    "900010,Vorskla Opponent,Ukraine,Defender,Centre-Back,5000000,Vorskla Poltava,https://img.a.com/900010.jpg\n"
                )
            # Match 200: Smith Rowe and Saka corrupted as Vorskla Poltava (2) in appearances,
            # but Arsenal (1) in game_lineups.
            # Match 201: No lineup row, Smith Rowe and Saka corrupted as Chelsea (3) outside career DB.
            with open(os.path.join(tmpdir, "appearances.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_id,player_id,player_club_id,minutes_played\n"
                    "200,392765,2,90\n"
                    "200,433177,2,90\n"
                    "200,900010,2,90\n"
                    "201,392765,3,90\n"
                    "201,433177,3,90\n"
                )
            with open(os.path.join(tmpdir, "game_lineups.csv"), "w", encoding="utf-8") as f:
                f.write("game_id,player_id,club_id\n200,392765,1\n200,433177,1\n200,900010,2\n")
            career_index = {
                "392765": frozenset({"Arsenal", "Fulham", "RB Leipzig"}),
                "433177": frozenset({"Arsenal"}),
                "900010": frozenset({"Vorskla Poltava"}),
            }
            _p_info, _targets, matrix, shared = bpw.load_dataset(
                dc_path=tmpdir, career_club_index=career_index
            )
            # Smith Rowe and Saka are reconciled to Arsenal only (no Vorskla Poltava, no Chelsea)
            self.assertEqual(shared[392765][433177], {"Arsenal"})
            self.assertEqual(matrix[392765][433177], 1)
            self.assertNotIn(900010, matrix[392765])

    def test_committed_played_with_shared_clubs_match_career_index(self):
        import json
        from scripts.alias_utils import canonicalize_club_key
        from scripts.player_catalog_cache import load_cached_career_club_index

        e2c = load_cached_career_club_index()["entity_to_clubs"]
        norm_e2c = {
            str(pid).strip(): frozenset(canonicalize_club_key(c) for c in clubs if c)
            for pid, clubs in e2c.items()
        }
        mismatches = []
        with open(CSV_PATH, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                mpid = str(row["mystery_id"]).strip()
                tpid = str(row["teammate_id"]).strip()
                mclubs = norm_e2c.get(mpid)
                tclubs = norm_e2c.get(tpid)
                for club in json.loads(row["shared_clubs"]):
                    self.assertNotEqual(
                        club,
                        "Vorskla Poltava",
                        f"Played With day {row['game_day']} still lists Vorskla Poltava",
                    )
                    ck = canonicalize_club_key(club)
                    if (mclubs is not None and ck not in mclubs) or (
                        tclubs is not None and ck not in tclubs
                    ):
                        mismatches.append(
                            (
                                row["game_day"],
                                row["step_number"],
                                row["mystery_player"],
                                row["teammate_name"],
                                club,
                            )
                        )
        self.assertEqual(mismatches, [], f"Non-career shared_clubs found: {mismatches[:10]}")


if __name__ == "__main__":
    unittest.main()
