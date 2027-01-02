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
    MIN_CLUB_ERA_CUTOFF_GOALS,
    backfill_scorer_player_ids,
    build_big5_club_era_candidates,
    build_extra_euro_club_era_candidates,
    build_top_scorers_ties_artifact,
    extract_tied_at_cutoff_scorers,
    filter_club_era_candidates_by_cutoff,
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

    def test_backfill_scorer_player_ids_hardens_homonym_fallback(self):
        existing = pd.DataFrame(
            [
                # 1. Goalkeeper homonym must be excluded when goals > 0
                {
                    "game_day": 53,
                    "selected_target": "Eibar (2012–2026)",
                    "player_name": "Charles",
                    "club_name": "Eibar",
                    "goals": 28,
                    "appearances": 94,
                    "nationality": "Brazil",
                },
                # 2. Same-name + same-nationality outfield homonyms disambiguated by club history
                {
                    "game_day": 43,
                    "selected_target": "Osasuna (2012–2026)",
                    "player_name": "Rubén García",
                    "club_name": "Osasuna",
                    "goals": 24,
                    "appearances": 234,
                    "nationality": "Spain",
                },
                # 3. Wrong-nationality homonym must not be cross-assigned
                {
                    "game_day": 226,
                    "selected_target": "Kayserispor (2012–2026)",
                    "player_name": "Bernard Mensah",
                    "club_name": "Kayserispor",
                    "goals": 15,
                    "appearances": 82,
                    "nationality": "Ghana",
                },
                # 4. Ambiguous homonyms with no club match must NOT blindly pick cands[0]
                {
                    "game_day": 300,
                    "selected_target": "Unknown FC (2012–2026)",
                    "player_name": "Ambiguous Homonym",
                    "club_name": "Unknown FC",
                    "goals": 10,
                    "appearances": 30,
                    "nationality": "Spain",
                },
            ]
        )
        df_players = pd.DataFrame(
            [
                # Goalkeeper listed BEFORE Attack to verify position filter overrides list order
                {
                    "player_id": 181773,
                    "name": "Charles",
                    "country_of_citizenship": "Brazil",
                    "position": "Goalkeeper",
                },
                {
                    "player_id": 154059,
                    "name": "Charles",
                    "country_of_citizenship": "Brazil",
                    "position": "Attack",
                },
                # Wrong-club Rubén García listed BEFORE Osasuna Rubén García
                {
                    "player_id": 361238,
                    "name": "Rubén García",
                    "country_of_citizenship": "Spain",
                    "position": "Defender",
                },
                {
                    "player_id": 213260,
                    "name": "Rubén García",
                    "country_of_citizenship": "Spain",
                    "position": "Attack",
                },
                # Only an England homonym exists for Bernard Mensah in df_players
                {
                    "player_id": 282932,
                    "name": "Bernard Mensah",
                    "country_of_citizenship": "England",
                    "position": "Attack",
                },
                # Two Spain outfield homonyms with unrelated clubs
                {
                    "player_id": 900001,
                    "name": "Ambiguous Homonym",
                    "country_of_citizenship": "Spain",
                    "position": "Attack",
                },
                {
                    "player_id": 900002,
                    "name": "Ambiguous Homonym",
                    "country_of_citizenship": "Spain",
                    "position": "Midfield",
                },
            ]
        )
        player_clubs = {
            181773: {"Vitória Guimarães", "Marítimo"},
            154059: {"Eibar", "Celta Vigo", "Málaga"},
            361238: {"Asteras Tripoli", "Castellón"},
            213260: {"Osasuna", "Levante", "Sporting Gijón"},
            282932: {"Bristol Rovers", "Aldershot"},
            900001: {"Getafe"},
            900002: {"Mallorca"},
        }
        out = backfill_scorer_player_ids(
            existing_df=existing,
            seasonal_targets=[],
            all_club_era_candidates=[],
            df_players=df_players,
            player_clubs=player_clubs,
        )
        ids = out["player_id"].tolist()
        self.assertEqual(ids[0], 154059)
        self.assertEqual(ids[1], 213260)
        self.assertIsInstance(ids[2], str)
        self.assertTrue(ids[2].startswith("custom:player:"))
        self.assertIsInstance(ids[3], str)
        self.assertTrue(ids[3].startswith("custom:player:"))


class TestTopScorersCsvAndVerifier(unittest.TestCase):
    def test_csv_has_360_unique_days_with_player_ids_and_full_non_big5_totals(self):
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, encoding="utf-8") as f:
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

    def test_audit_top_scorers_detects_homonym_nationality_and_goalkeeper_mismatches(self):
        verifier = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        mismatched = {
            "name": "La Liga 2018/19",
            "scorers": [
                # 154059 is Charles (Brazil, Attack) -> row nationality Spain disagrees
                {
                    "player_id": 154059,
                    "player_name": "Charles",
                    "club_name": "Eibar",
                    "goals": 14,
                    "appearances": 34,
                    "nationality": "Spain",
                },
                # 181773 is Charles (Brazil, Goalkeeper) -> scorer with goals > 0
                {
                    "player_id": 181773,
                    "player_name": "Charles GK",
                    "club_name": "Marítimo",
                    "goals": 12,
                    "appearances": 30,
                    "nationality": "Brazil",
                },
            ]
            + [
                {
                    "player_id": 500 + i,
                    "player_name": f"Player {i}",
                    "club_name": "Eibar",
                    "goals": 10,
                    "appearances": 30,
                    "nationality": "Spain",
                }
                for i in range(8)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(mismatched, {})):
            verifier.issues = []
            verifier.audit_top_scorers(996)
            msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("disagrees with all_players.json" in m for m in msgs),
                f"Expected nationality mismatch error, got: {msgs}",
            )
            self.assertTrue(
                any("maps to Goalkeeper entry in all_players.json" in m for m in msgs),
                f"Expected Goalkeeper scorer error, got: {msgs}",
            )

    def test_audited_homonym_rows_match_catalog_and_player_shards(self):
        import json

        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        by_id = {
            p["player_id"]: p
            for p in all_players
            if isinstance(p, dict) and p.get("player_id") is not None
        }

        # All 12 audited CSV lines (1-indexed line numbers in daily_scorers_games.csv)
        audited_lines = [425, 427, 524, 651, 1701, 2033, 2260, 2305, 2400, 3031, 3154, 3189]
        audited_pids = set()
        for line_no in audited_lines:
            row = rows[line_no - 2]
            pid = int(row["player_id"])
            audited_pids.add(pid)
            self.assertIn(
                pid, by_id, f"Line {line_no} player_id {pid} missing from all_players.json"
            )
            cat = by_id[pid]
            self.assertEqual(
                cat["Nationality"],
                row["nationality"],
                f"Line {line_no} ({row['player_name']}, id={pid}) nationality mismatch",
            )
            self.assertNotEqual(
                str(cat["Position"]).lower(),
                "goalkeeper",
                f"Line {line_no} ({row['player_name']}, id={pid}) must not be Goalkeeper",
            )

        # Verify all 9 swapped pairs + disambiguator & legend-value separation invariants
        expected_pairs = {
            213260: ("Spain", "Attack", 10000000),
            361238: ("Spain", "Defender", 250000),
            631002: ("Spain", "Attack", 6000000),
            34601: ("Spain", "Attack", 16000000),
            154059: ("Brazil", "Attack", 3000000),
            181773: ("Brazil", "Goalkeeper", 2000000),
            324321: ("Ghana", "Midfield", 5000000),
            282932: ("England", "Attack", 0),
            23365: ("Brazil", "Attack", 3500000),
            221799: ("Mozambique", "Attack", 600000),
            73783: ("Russia", "Attack", 12000000),
            124541: ("Portugal", "Defender", 2500000),
            121756: ("Italy", "Midfield", 8000000),
            687359: ("Brazil", "Midfield", 7000000),
            71394: ("Spain", "Attack", 2000000),
            76387: ("Chile", "Midfield", 3000000),
            866670: ("Brazil", "Attack", 2000000),
            387925: ("Brazil", "Goalkeeper", 2000000),
        }
        for pid, (exp_nat, exp_pos, exp_mv) in expected_pairs.items():
            cat = by_id[pid]
            self.assertEqual(cat["Nationality"], exp_nat, f"player_id {pid} Nationality")
            self.assertEqual(cat["Position"], exp_pos, f"player_id {pid} Position")
            self.assertEqual(cat["MarketValue"], exp_mv, f"player_id {pid} MarketValue")

        # Same-club Raúl García homonyms must have distinct non-empty Disambiguators
        self.assertTrue(by_id[631002].get("Disambiguator"))
        self.assertTrue(by_id[34601].get("Disambiguator"))
        self.assertNotEqual(by_id[631002]["Disambiguator"], by_id[34601]["Disambiguator"])
        # Ronaldo Goalkeeper (387925) must not hold legend 170M MarketValue
        self.assertLess(by_id[387925]["MarketValue"], 170000000)

        # Verify exported player shards reflect the repaired metadata for all 9 audited scorer IDs
        shards_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        shard_records = {}
        for fname in os.listdir(shards_dir):
            if fname.startswith("_") or not fname.endswith(".json"):
                continue
            with open(os.path.join(shards_dir, fname), encoding="utf-8") as sf:
                entries = json.load(sf)
            for tup in entries:
                if isinstance(tup, list) and len(tup) >= 5 and isinstance(tup[4], int):
                    pid_val = tup[4]
                    if pid_val in expected_pairs:
                        shard_records[pid_val] = tup
        for pid in audited_pids:
            self.assertIn(pid, shard_records, f"Audited player_id {pid} missing from player shards")
            tup = shard_records[pid]
            exp_nat, exp_pos, exp_mv = expected_pairs[pid]
            self.assertEqual(tup[1], exp_nat, f"Shard Nationality mismatch for {pid}")
            self.assertEqual(tup[2], exp_pos, f"Shard Position mismatch for {pid}")
            self.assertEqual(tup[3], exp_mv, f"Shard MarketValue mismatch for {pid}")

    def test_club_alias_normalization_and_zero_raw_legal_club_names(self):
        from build_transfer_datasets import build_transfer_club_cleaner
        from scripts.verify_daily_puzzles import _find_unnormalized_club_label_issue

        cleaner = build_transfer_club_cleaner()
        self.assertEqual(cleaner('Футбольный клуб "Локомотив" Москва'), "Lokomotiv Moscow")
        self.assertEqual(cleaner("Fußballclub Red Bull Salzburg"), "Salzburg")
        self.assertEqual(cleaner("Società Sportiva Lazio S.p.A."), "Lazio")
        self.assertEqual(cleaner("Associazione Sportiva Roma"), "Roma")
        self.assertEqual(cleaner("Olympiakos Syndesmos Filathlon Peiraios"), "Olympiacos")
        self.assertEqual(cleaner("AO Zenit Sankt-Peterburg"), "Zenit S-Pb")
        self.assertEqual(cleaner("A.G.S Asteras Tripolis"), "Asteras Tripolis")
        self.assertEqual(cleaner("APS Atromitos Athinon"), "Atromitos")
        self.assertEqual(cleaner("PFK CSKA Moskva"), "CSKA Moscow")
        self.assertEqual(cleaner("RFK Akhmat Grozny"), "Akhmat Grozny")

        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            for row_idx, row in enumerate(csv.DictReader(f), start=2):
                for col in ("selected_target", "club_name"):
                    val = (row.get(col) or "").strip()
                    issue = _find_unnormalized_club_label_issue(val)
                    self.assertIsNone(
                        issue,
                        f"daily_scorers_games.csv:{row_idx} {col} failed club label check: {issue}",
                    )

        day_344, _ = fetch_daily.load_top_scorers(344)
        self.assertIsNotNone(day_344)
        self.assertEqual(day_344["name"], "Lokomotiv Moscow (2012–2026)")
        self.assertTrue(all(sc["club_name"] == "Lokomotiv Moscow" for sc in day_344["scorers"]))

    def test_world_cup_1998_top_scorers_includes_luis_hernandez_and_catalog_parity(self):
        import json

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        by_id = {str(p.get("player_id")): p for p in all_players}

        striker_id = "custom:player:luis-hernandez-mexico-attack"
        self.assertIn(striker_id, by_id)
        self.assertEqual(by_id[striker_id]["Name"], "Luis Hernández")
        self.assertEqual(by_id[striker_id]["Nationality"], "Mexico")
        self.assertEqual(by_id[striker_id]["Position"], "Attack")
        # Defenders 62945 (Spain) and 53323 (Mexico) must remain distinct
        self.assertEqual(by_id["62945"]["Nationality"], "Spain")
        self.assertEqual(by_id["62945"]["Position"], "Defender")
        self.assertEqual(by_id["53323"]["Nationality"], "Mexico")
        self.assertEqual(by_id["53323"]["Position"], "Defender")

        # Verify Luis Hernández is exported in player catalog shards distinct from defenders
        lui_shard_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "lui.json")
        with open(lui_shard_path, encoding="utf-8") as f:
            lui_shard = json.load(f)
        self.assertTrue(
            any(
                isinstance(t, list)
                and len(t) >= 4
                and t[0] == "Luis Hernández"
                and t[1] == "Mexico"
                and t[2] == "Attack"
                for t in lui_shard
            ),
            "Luis Hernández (Mexico, Attack) missing from games/catalog/players/lui.json",
        )
        self.assertTrue(
            any(isinstance(t, list) and len(t) >= 5 and t[4] == 62945 for t in lui_shard),
            "Spain defender 62945 missing from games/catalog/players/lui.json",
        )
        self.assertTrue(
            any(isinstance(t, list) and len(t) >= 5 and t[4] == 53323 for t in lui_shard),
            "Mexico defender 53323 missing from games/catalog/players/lui.json",
        )

        # Verify raw data/world_cup_top_scorers.json and compiled pack c0.json
        with open(
            os.path.join(ROOT_DIR, "data", "world_cup_top_scorers.json"), encoding="utf-8"
        ) as f:
            raw_wc = json.load(f)
        with open(
            os.path.join(ROOT_DIR, "games", "league-packs", "world-cup", "top_scorers", "c0.json"),
            encoding="utf-8",
        ) as f:
            pack_wc = [p["data"] for p in json.load(f)["puzzles"]]

        for label, entries in (
            ("data/world_cup_top_scorers.json", raw_wc),
            ("world-cup/top_scorers/c0.json", pack_wc),
        ):
            wc98 = next(
                (
                    e
                    for e in entries
                    if (e.get("selected_target") or e.get("name")) == "FIFA World Cup 1998"
                ),
                None,
            )
            self.assertIsNotNone(wc98, f"{label}: missing FIFA World Cup 1998")
            scorers = wc98["scorers"]
            self.assertEqual(len(scorers), 10, f"{label}: expected 10 scorers in 1998")
            goals = [s["goals"] for s in scorers]
            self.assertEqual(
                goals,
                sorted(goals, reverse=True),
                f"{label}: 1998 scorers must be sorted descending by goals",
            )
            hernandez = next((s for s in scorers if s.get("player_id") == striker_id), None)
            self.assertIsNotNone(hernandez, f"{label}: Luis Hernández missing from 1998 scorers")
            self.assertEqual(hernandez["goals"], 4)
            self.assertEqual(hernandez["appearances"], 4)
            self.assertEqual(hernandez["nationality"], "Mexico")
            self.assertFalse(
                any(s.get("player_id") == 3207 for s in scorers),
                f"{label}: 3-goal Thierry Henry should be replaced by 4-goal Luis Hernández",
            )

    def test_verifier_flags_world_cup_top_scorers_missing_catalog_id_and_goal_order(self):
        import json
        import tempfile

        bad_tournament = {
            "selected_target": "FIFA World Cup 1998",
            "scorers": [
                {
                    "player_id": "custom:player:nonexistent-wc-scorer-9999",
                    "player_name": "Ghost Scorer",
                    "club_name": "Necaxa",
                    "goals": 3,
                    "appearances": 4,
                    "nationality": "Mexico",
                },
                {
                    "player_id": 1407,
                    "player_name": "Davor Suker",
                    "club_name": "Real Madrid",
                    "goals": 6,
                    "appearances": 7,
                    "nationality": "Croatia",
                },
            ],
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            import shutil

            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copyfile(
                os.path.join(ROOT_DIR, "data", "nationality_taxonomy.json"),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            with open(
                os.path.join(data_dir, "world_cup_top_scorers.json"), "w", encoding="utf-8"
            ) as f:
                json.dump([bad_tournament], f)

            pack_dir = os.path.join(tmpdir, "games", "league-packs", "world-cup", "top_scorers")
            os.makedirs(pack_dir, exist_ok=True)
            with open(os.path.join(pack_dir, "c0.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "puzzles": [
                            {
                                "puzzle_num": 1,
                                "data": {
                                    "name": "FIFA World Cup 1998",
                                    "scorers": bad_tournament["scorers"],
                                },
                            }
                        ]
                    },
                    f,
                )

            v_raw = PuzzleVerifier(strict_league_data=False)
            v_raw.audit_supporting_datasets(root_dir=tmpdir)
            raw_msgs = [
                i["message"] for i in v_raw.issues if i["game_id"] == "world_cup_top_scorers"
            ]
            self.assertTrue(
                any("missing from all_players.json catalog" in m for m in raw_msgs), raw_msgs
            )
            self.assertTrue(any("not sorted descending by goals" in m for m in raw_msgs), raw_msgs)

            v_pack = PuzzleVerifier(strict_league_data=False)
            v_pack.audit_league_packs(root_dir=tmpdir)
            pack_msgs = [i["message"] for i in v_pack.issues if i["game_id"] == "league_packs"]
            self.assertTrue(
                any("missing from all_players.json catalog" in m for m in pack_msgs), pack_msgs
            )
            self.assertTrue(
                any("not sorted descending by goals" in m for m in pack_msgs), pack_msgs
            )

    def test_seed_conmebol_scorers_removed_from_build_transfer_datasets(self):
        import build_transfer_datasets

        self.assertFalse(
            hasattr(build_transfer_datasets, "seed_conmebol_scorers_puzzles"),
            "seed_conmebol_scorers_puzzles must be removed to prevent career-total seeding",
        )
        with open(os.path.join(ROOT_DIR, "build_transfer_datasets.py"), encoding="utf-8") as f:
            src = f.read()
        self.assertNotIn("--seed-conmebol-scorers", src)

    def test_audit_top_scorers_tier1_provenance_guards_reject_fabricated_and_pass_valid(self):
        # 1. Synthetic appearance guard: >= 2 rows matching appearances == max(goals * 2, 100) with goals >= 50
        synthetic_board = {
            "name": "Flamengo (2012–2026)",
            "scorers": [
                {
                    "player_id": 7001,
                    "player_name": "Romário",
                    "club_name": "Flamengo",
                    "goals": 755,
                    "appearances": 1510,
                    "nationality": "Brazil",
                },
                {
                    "player_id": 7002,
                    "player_name": "Zico",
                    "club_name": "Flamengo",
                    "goals": 500,
                    "appearances": 1000,
                    "nationality": "Brazil",
                },
            ]
            + [
                {
                    "player_id": 7100 + i,
                    "player_name": f"Filler {i}",
                    "club_name": "Flamengo",
                    "goals": 30 - i,
                    "appearances": 80 + i,
                    "nationality": "Brazil",
                }
                for i in range(8)
            ],
        }
        v_synth = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(synthetic_board, {})
        ):
            v_synth.audit_top_scorers(995)
            msgs = [i["message"] for i in v_synth.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Synthetic appearance counts detected" in m for m in msgs),
                f"Expected synthetic appearance ERROR, got: {msgs}",
            )

        # 2. Single-season plausibility cap: Brasileirão 2013 with Jesse Lingard 71g / 373a
        implausible_season = {
            "name": "Brasileirão 2013",
            "scorers": [
                {
                    "player_id": 141660,
                    "player_name": "Jesse Lingard",
                    "club_name": "Corinthians",
                    "goals": 71,
                    "appearances": 373,
                    "nationality": "England",
                },
                {
                    "player_id": 7201,
                    "player_name": "Season Overcap",
                    "club_name": "Flamengo",
                    "goals": 80,
                    "appearances": 50,
                    "nationality": "Brazil",
                },
            ]
            + [
                {
                    "player_id": 7210 + i,
                    "player_name": f"Season Player {i}",
                    "club_name": "Flamengo",
                    "goals": 15 - i,
                    "appearances": 30,
                    "nationality": "Brazil",
                }
                for i in range(8)
            ],
        }
        v_season = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(implausible_season, {})
        ):
            v_season.audit_top_scorers(994)
            msgs = [i["message"] for i in v_season.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Implausible single-season totals" in m and "Jesse Lingard" in m for m in msgs),
                f"Expected single-season appearances cap ERROR for Jesse Lingard, got: {msgs}",
            )
            self.assertTrue(
                any(
                    "Implausible single-season totals" in m and "Season Overcap" in m for m in msgs
                ),
                f"Expected single-season goals cap ERROR for Season Overcap, got: {msgs}",
            )

        # 3. Cross-board career-total duplication guard: identical (player_id, goals, apps) with goals >= 50
        board_a = {
            "name": "Flamengo (2012–2026)",
            "scorers": [
                {
                    "player_id": 88001,
                    "player_name": "Clone Star",
                    "club_name": "Flamengo",
                    "goals": 71,
                    "appearances": 373,
                    "nationality": "Brazil",
                }
            ]
            + [
                {
                    "player_id": 88100 + i,
                    "player_name": f"BoardA Player {i}",
                    "club_name": "Flamengo",
                    "goals": 25 - i,
                    "appearances": 80 + i,
                    "nationality": "Brazil",
                }
                for i in range(9)
            ],
        }
        board_b = {
            "name": "Vasco Da Gama (2012–2026)",
            "scorers": [
                {
                    "player_id": 88001,
                    "player_name": "Clone Star",
                    "club_name": "Vasco Da Gama",
                    "goals": 71,
                    "appearances": 373,
                    "nationality": "Brazil",
                }
            ]
            + [
                {
                    "player_id": 88200 + i,
                    "player_name": f"BoardB Player {i}",
                    "club_name": "Vasco Da Gama",
                    "goals": 24 - i,
                    "appearances": 75 + i,
                    "nationality": "Brazil",
                }
                for i in range(9)
            ],
        }
        v_dup = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(board_a, {})):
            v_dup.audit_top_scorers(993)
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(board_b, {})):
            v_dup.audit_top_scorers(992)
        dup_msgs = [i["message"] for i in v_dup.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Cross-board career-total duplication" in m for m in dup_msgs),
            f"Expected cross-board duplication ERROR, got: {dup_msgs}",
        )

        # 4. No false positives on legitimate European boards (Bundesliga 2020/21 & Barcelona club-era)
        v_valid = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        valid_season = {
            "name": "Bundesliga 2020/21",
            "scorers": [
                {
                    "player_id": 38253,
                    "player_name": "Robert Lewandowski",
                    "club_name": "Bayern Munich",
                    "goals": 41,
                    "appearances": 29,
                    "nationality": "Poland",
                }
            ]
            + [
                {
                    "player_id": 99000 + i,
                    "player_name": f"Valid BL {i}",
                    "club_name": "Bayern Munich",
                    "goals": 20 - i,
                    "appearances": 32,
                    "nationality": "Germany",
                }
                for i in range(9)
            ],
        }
        valid_club_era = {
            "name": "Barcelona (2012–2026)",
            "scorers": [
                {
                    "player_id": 28003,
                    "player_name": "Lionel Messi",
                    "club_name": "Barcelona",
                    "goals": 50,
                    "appearances": 100,
                    "nationality": "Argentina",
                }
            ]
            + [
                {
                    "player_id": 99100 + i,
                    "player_name": f"Valid FCB {i}",
                    "club_name": "Barcelona",
                    "goals": 40 - i,
                    "appearances": 120 + i,
                    "nationality": "Spain",
                }
                for i in range(9)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(valid_season, {})
        ):
            v_valid.audit_top_scorers(991)
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(valid_club_era, {})
        ):
            v_valid.audit_top_scorers(990)
        provenance_errors = [
            i["message"]
            for i in v_valid.issues
            if i["severity"] == "ERROR"
            and any(
                kw in i["message"]
                for kw in (
                    "Synthetic appearance",
                    "Implausible single-season",
                    "Cross-board career-total duplication",
                )
            )
        ]
        self.assertEqual(
            provenance_errors,
            [],
            f"Valid European boards must not trigger provenance guards: {provenance_errors}",
        )

    def test_all_360_live_top_scorers_boards_pass_tier1_provenance_guards(self):
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            targets = {row["selected_target"].strip() for row in csv.DictReader(f)}

        forbidden_markers = (
            "Brasileirão",
            "Copa Libertadores",
            "Argentine Primera División",
            "Flamengo (2012",
            "Palmeiras (2012",
            "Boca Juniors (2012",
            "River Plate (2012",
            "Internacional (2012",
        )
        for marker in forbidden_markers:
            self.assertFalse(
                any(marker in t for t in targets),
                f"Fabricated CONMEBOL target matching '{marker}' still present in daily_scorers_games.csv",
            )

        verifier = PuzzleVerifier(fix_mode=False, check_pool_parity=False)
        for day in range(1, 361):
            verifier.audit_top_scorers(day)
        errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            errors,
            [],
            f"Expected 0 ERRORs across all 360 daily_scorers_games.csv boards, got: {errors[:5]}",
        )

    def test_extract_tied_at_cutoff_and_filter_club_era_candidates(self):
        # 12 players: top 9 have 25..17 goals, #10/#11/#12 all tied at 12 goals
        ranked = pd.DataFrame(
            [
                {
                    "player_id": 100 + i,
                    "player_name": f"Scorer {i}",
                    "club_name": "Test FC",
                    "goals": 25 - i if i < 9 else 12,
                    "appearances": 30 + i,
                    "nationality": "England",
                }
                for i in range(12)
            ]
        )
        top10 = ranked.head(10).copy()
        tied = extract_tied_at_cutoff_scorers(ranked, top10)
        self.assertEqual([t["player_id"] for t in tied], [110, 111])
        self.assertTrue(all(t["goals"] == 12 for t in tied))

        # Club-era cutoff filtering excludes brief top-flight clubs with cutoff <= 10
        high_df = pd.DataFrame([{"goals": 20 - i} for i in range(10)])  # cutoff 11
        low_df = pd.DataFrame([{"goals": 15 - i} for i in range(10)])  # cutoff 6
        kept = filter_club_era_candidates_by_cutoff(
            [(1, "High FC", high_df), (2, "Brief FC", low_df)],
            min_cutoff_goals=MIN_CLUB_ERA_CUTOFF_GOALS,
        )
        self.assertEqual([cn for _, cn, _ in kept], ["High FC"])

        # Companion artifact preserves all day keys and tied lists (without touching repo file)
        day_df = top10.copy()
        day_df.insert(0, "game_day", 49)
        day_df.insert(1, "selected_target", "Test League 2017/18")
        artifact = build_top_scorers_ties_artifact(
            day_df,
            seasonal_full_groups={"Test League 2017/18": ranked},
            output_path=None,
        )
        self.assertEqual(artifact["version"], 1)
        self.assertEqual(len(artifact["days"]), 1)
        self.assertEqual(artifact["days"]["49"]["cutoff_goals"], 12)
        self.assertEqual(
            [t["player_id"] for t in artifact["days"]["49"]["tied_valid_scorers"]],
            [110, 111],
        )


if __name__ == "__main__":
    unittest.main()
