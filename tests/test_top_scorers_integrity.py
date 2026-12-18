"""
tests/test_top_scorers_integrity.py

Unit tests covering:
1. Section 6b Big-5 club-era gating (non-Big-5 clubs with UEFA-only apps are excluded from 6b).
2. Section 6c appearance aggregation (counts all club appearances before filtering goals > 0)
   and domestic-league coverage gating (excludes uncovered leagues like Austria A1).
3. Days 1-180 player_id backfill preserving targets and rankings.
4. Full 360-day daily_scorers_games.csv integrity (player_id populated, major non-Big-5 clubs
   show combined domestic + UEFA totals, zero corrupted appearance boards).
5. Deterministic audit_top_scorers checks in scripts/verify_daily_puzzles.py.
"""

import csv
import os
import sys
import unittest
from unittest.mock import patch

import pandas as pd

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from build_transfer_datasets import (
    backfill_scorer_player_ids,
    build_big5_club_era_candidates,
    build_extra_euro_club_era_candidates,
)
import fetch_daily
from scripts.verify_daily_puzzles import PuzzleVerifier


def _make_club_rows(
    club_id,
    club_name,
    comp_id,
    player_offset,
    num_players=12,
    apps_per_player=10,
    goals_per_scoring_app=1,
    scoring_apps=3,
    season=2022,
    round_name="Group Stage",
):
    rows = []
    app_id = player_offset * 1000
    for i in range(num_players):
        pid = player_offset + i
        for m in range(apps_per_player):
            app_id += 1
            rows.append(
                {
                    "appearance_id": app_id,
                    "competition_id": comp_id,
                    "season": season,
                    "round": round_name,
                    "player_club_id": club_id,
                    "club_name": club_name,
                    "player_id": pid,
                    "player_name": f"{club_name} Player {i}",
                    "country_of_citizenship": "Netherlands",
                    "goals": goals_per_scoring_app if m < scoring_apps else 0,
                }
            )
    return rows


class TestTopScorersDatasetBuilders(unittest.TestCase):
    def test_section_6b_gates_to_big5_clubs_only(self):
        # Arsenal plays in GB1 + CL (Big-5); Ajax plays only in CL inside df_apps_target (non-Big-5)
        rows = (
            _make_club_rows(
                11, "Arsenal", "GB1", 1000, num_players=11, apps_per_player=20, scoring_apps=5
            )
            + _make_club_rows(
                11, "Arsenal", "CL", 1000, num_players=11, apps_per_player=6, scoring_apps=2
            )
            + _make_club_rows(
                610, "Ajax", "CL", 2000, num_players=11, apps_per_player=6, scoring_apps=2
            )
        )
        df_target = pd.DataFrame(rows)

        candidates, _ = build_big5_club_era_candidates(df_target)
        club_names = [cn for _, cn, _ in candidates]

        self.assertIn("Arsenal", club_names)
        self.assertNotIn(
            "Ajax",
            club_names,
            "Non-Big-5 club must not be admitted to Section 6b with UEFA-only totals",
        )

        arsenal_top10 = next(top10 for _, cn, top10 in candidates if cn == "Arsenal")
        # Each Arsenal player has 20 GB1 + 6 CL = 26 apps, 5 + 2 = 7 goals
        self.assertTrue((arsenal_top10["appearances"] == 26).all())
        self.assertTrue((arsenal_top10["goals"] == 7).all())

    def test_section_6c_counts_all_appearances_before_goal_filter_and_excludes_uncovered_leagues(
        self,
    ):
        # Ajax in NL1 (covered) + CL; Red Bull Salzburg in A1 (uncovered) + CL
        rows = (
            _make_club_rows(
                610,
                "Ajax",
                "NL1",
                3000,
                num_players=11,
                apps_per_player=30,
                goals_per_scoring_app=2,
                scoring_apps=4,
            )
            + _make_club_rows(
                610,
                "Ajax",
                "CL",
                3000,
                num_players=11,
                apps_per_player=6,
                goals_per_scoring_app=1,
                scoring_apps=1,
            )
            + _make_club_rows(
                409,
                "Red Bull Salzburg",
                "A1",
                4000,
                num_players=11,
                apps_per_player=25,
                goals_per_scoring_app=1,
                scoring_apps=5,
            )
            + _make_club_rows(
                409,
                "Red Bull Salzburg",
                "CL",
                4000,
                num_players=11,
                apps_per_player=6,
                goals_per_scoring_app=1,
                scoring_apps=2,
            )
        )
        df_merged = pd.DataFrame(rows)
        df_players = pd.DataFrame(
            [
                {"player_id": pid, "country_of_citizenship": "Netherlands"}
                for pid in list(range(3000, 3011)) + list(range(4000, 4011))
            ]
        )
        club_id_to_name = {610: "AFC Ajax", 409: "Red Bull Salzburg"}

        candidates, _ = build_extra_euro_club_era_candidates(
            df_apps_merged=df_merged,
            df_players=df_players,
            club_id_to_name=club_id_to_name,
            existing_cand_clubs=set(),
            clean_club_name_fn=lambda x: "Ajax" if "Ajax" in x else x,
            qualifying_rounds=["Play-Offs"],
        )
        club_names = [cn for _, cn, _ in candidates]

        self.assertIn("Ajax", club_names)
        self.assertNotIn(
            "Red Bull Salzburg",
            club_names,
            "Uncovered domestic league (A1) must be excluded from 6c",
        )

        ajax_top10 = next(top10 for _, cn, top10 in candidates if cn == "Ajax")
        # 30 NL1 + 6 CL = 36 total appearances (NOT 5 scoring appearances!), 4*2 + 1*1 = 9 goals
        self.assertTrue((ajax_top10["appearances"] == 36).all())
        self.assertTrue((ajax_top10["goals"] == 9).all())
        self.assertTrue((ajax_top10["goals"] <= ajax_top10["appearances"]).all())

    def test_backfill_scorer_player_ids_preserves_order_and_populates_ids(self):
        existing = pd.DataFrame(
            [
                {
                    "game_day": 1,
                    "selected_target": "Serie A 2017/18",
                    "player_name": "Ciro Immobile",
                    "club_name": "Lazio",
                    "goals": 29,
                    "appearances": 33,
                    "nationality": "Italy",
                },
                {
                    "game_day": 1,
                    "selected_target": "Serie A 2017/18",
                    "player_name": "Mauro Icardi",
                    "club_name": "Inter",
                    "goals": 29,
                    "appearances": 34,
                    "nationality": "Argentina",
                },
            ]
        )
        top10 = pd.DataFrame(
            [
                {
                    "player_id": 105521,
                    "player_name": "Ciro Immobile",
                    "goals": 29,
                    "appearances": 33,
                },
                {"player_id": 68863, "player_name": "Mauro Icardi", "goals": 29, "appearances": 34},
            ]
        )
        out = backfill_scorer_player_ids(
            existing_df=existing,
            seasonal_targets=[("Serie A 2017/18", top10)],
            all_club_era_candidates=[],
            df_players=pd.DataFrame(columns=["player_id", "name", "country_of_citizenship"]),
        )
        self.assertEqual(out["player_id"].tolist(), [105521, 68863])
        self.assertEqual(out["player_name"].tolist(), ["Ciro Immobile", "Mauro Icardi"])


class TestTopScorersCsvAndVerifier(unittest.TestCase):
    def test_csv_has_360_unique_days_with_player_ids_and_full_non_big5_totals(self):
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(len(rows), 3600)
        by_day = {}
        for r in rows:
            day = int(r["game_day"])
            by_day.setdefault(day, []).append(r)
            pid = (r.get("player_id") or "").strip()
            self.assertNotEqual(pid, "", f"Missing player_id on day {day} for {r['player_name']}")
            int(pid)  # must be numeric integer

        self.assertEqual(len(by_day), 360)
        targets = {}
        for day, day_rows in by_day.items():
            self.assertEqual(len(day_rows), 10)
            pids = [r["player_id"] for r in day_rows]
            self.assertEqual(len(set(pids)), 10, f"Duplicate player_id on day {day}")
            target = day_rows[0]["selected_target"]
            targets[target] = day_rows

            if "(2012–2026)" in target:
                gt_cnt = sum(int(r["goals"]) > int(r["appearances"]) for r in day_rows)
                self.assertLess(gt_cnt, 2, f"Corrupted appearance counts on day {day} ({target})")

        self.assertEqual(len(targets), 360)
        # Major non-Big-5 clubs must reflect combined domestic + UEFA totals (not UEFA-only)
        for club in (
            "Ajax",
            "Benfica",
            "Porto",
            "PSV Eindhoven",
            "Sporting CP",
            "Galatasaray",
            "Celtic",
            "Rangers",
        ):
            label = f"{club} (2012–2026)"
            self.assertIn(label, targets, f"Missing expected club-era target: {label}")
            top_goals = max(int(r["goals"]) for r in targets[label])
            self.assertGreaterEqual(
                top_goals, 50, f"{label} top scorer has only {top_goals} goals (looks UEFA-only)"
            )

    def test_load_top_scorers_includes_player_id(self):
        data, _ = fetch_daily.load_top_scorers(1)
        self.assertIsNotNone(data)
        self.assertEqual(len(data["scorers"]), 10)
        for sc in data["scorers"]:
            self.assertIsInstance(sc.get("player_id"), int)

    def test_audit_top_scorers_detects_missing_duplicate_corrupted_and_uefa_only(self):
        verifier = PuzzleVerifier(fix_mode=False, check_pool_parity=False)

        # 1. Missing and duplicate player_id
        bad_ids = {
            "name": "Premier League 2023/24",
            "scorers": [
                {
                    "player_id": None,
                    "player_name": "Erling Haaland",
                    "club_name": "Manchester City",
                    "goals": 27,
                    "appearances": 31,
                    "nationality": "Norway",
                },
                {
                    "player_id": 100,
                    "player_name": "Cole Palmer",
                    "club_name": "Chelsea",
                    "goals": 22,
                    "appearances": 33,
                    "nationality": "England",
                },
                {
                    "player_id": 100,
                    "player_name": "Alexander Isak",
                    "club_name": "Newcastle United",
                    "goals": 21,
                    "appearances": 30,
                    "nationality": "Sweden",
                },
            ]
            + [
                {
                    "player_id": 200 + i,
                    "player_name": f"Player {i}",
                    "club_name": "Arsenal",
                    "goals": 10,
                    "appearances": 30,
                    "nationality": "England",
                }
                for i in range(7)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(bad_ids, {})):
            verifier.issues = []
            verifier.audit_top_scorers(999)
            msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Missing player_id" in m for m in msgs),
                f"Expected missing player_id error, got: {msgs}",
            )
            self.assertTrue(
                any("Duplicate scorer player_id" in m for m in msgs),
                f"Expected duplicate player_id error, got: {msgs}",
            )

        # 2. Corrupted appearance counts (goals > appearances across club-era board)
        corrupted_apps = {
            "name": "Vitesse Arnhem (2012–2026)",
            "scorers": [
                {
                    "player_id": 300 + i,
                    "player_name": f"Player {i}",
                    "club_name": "Vitesse Arnhem",
                    "goals": 25 - i,
                    "appearances": 20 - i,
                    "nationality": "Netherlands",
                }
                for i in range(10)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(corrupted_apps, {})
        ):
            verifier.issues = []
            verifier.audit_top_scorers(998)
            msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Corrupted appearance counts" in m for m in msgs),
                f"Expected corrupted appearances error, got: {msgs}",
            )

        # 3. UEFA-only totals under full (2012-2026) label
        uefa_only_ajax = {
            "name": "Ajax (2012–2026)",
            "scorers": [
                {
                    "player_id": 400 + i,
                    "player_name": f"Player {i}",
                    "club_name": "Ajax",
                    "goals": 10 - (i // 2),
                    "appearances": 25,
                    "nationality": "Netherlands",
                }
                for i in range(10)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(uefa_only_ajax, {})
        ):
            verifier.issues = []
            verifier.audit_top_scorers(997)
            msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("UEFA-only" in m for m in msgs), f"Expected UEFA-only error, got: {msgs}"
            )


if __name__ == "__main__":
    unittest.main()
