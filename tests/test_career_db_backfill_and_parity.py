import csv
import json
import os
import pickle
import tempfile
import unittest
from collections import defaultdict
from unittest.mock import patch

import build_player_chain_datasets as pc
from scripts.build_historical_careers import build_careers_with_crosswalk
from scripts.verify_daily_puzzles import PuzzleVerifier

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestSeniorAppearanceBackfill(unittest.TestCase):
    """Tests for _ingest_davidcariboo_appearances senior debutant backfill and youth-ID isolation."""

    def test_backfills_positive_minutes_isolates_youth_ids_and_fixes_opponent_mistag(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            app_csv = os.path.join(tmpdir, "appearances.csv")
            gl_csv = os.path.join(tmpdir, "game_lineups.csv")

            with open(app_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow(
                    [
                        "game_id",
                        "player_id",
                        "player_club_id",
                        "minutes_played",
                        "date",
                        "player_name",
                    ]
                )
                # Verified senior debutant (minutes > 0) -> should add Real Madrid
                w.writerow([1001, 948294, 418, 13, "2023-11-08", "Nico Paz"])
                # Unused sub (minutes == 0) -> must NOT add club
                w.writerow([1002, 999100, 418, 0, "2023-11-08", "Unused Sub"])
                # Non-authoritative reserve club ID 9265 -> must isolate as Manchester City (TM:9265)
                w.writerow([1003, 95810, 9265, 90, "2010-08-15", "Kieran Trippier"])
                # National team ID absent from dc_club_raw_name_map -> must be ignored
                w.writerow([1004, 948294, 3437, 25, "2024-10-15", "Nico Paz"])
                # Opponent-club mis-tag in appearances.csv (PSG 583) corrected by game_lineups.csv (Man Utd 985)
                w.writerow([3135808, 532826, 583, 5, "2019-03-06", "Mason Greenwood"])

            with open(gl_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow(["game_id", "player_id", "club_id"])
                w.writerow([1001, 948294, 418])
                w.writerow([3135808, 532826, 985])

            entity_name = {}
            entity_clubs = defaultdict(set)
            club_to_entities = defaultdict(set)

            added = pc._ingest_davidcariboo_appearances(
                app_csv,
                today_str="2026-12-31",
                known_homonym_entities={},
                catalog_id_to_name={
                    948294: "Nico Paz",
                    999100: "Unused Sub",
                    95810: "Kieran Trippier",
                    532826: "Mason Greenwood",
                },
                dc_id_map={},
                player_metadata={
                    "Nico Paz": {"name": "Nico Paz"},
                    "Unused Sub": {"name": "Unused Sub"},
                    "Kieran Trippier": {"name": "Kieran Trippier"},
                    "Mason Greenwood": {"name": "Mason Greenwood"},
                },
                dc_club_raw_name_map={
                    418: "Real Madrid",
                    281: "Manchester City",
                    9265: "Manchester City",
                    583: "Paris Saint-Germain",
                    985: "Manchester United",
                },
                dc_club_map={},
                authoritative_club_ids={
                    "Real Madrid": 418,
                    "Manchester City": 281,
                    "Paris Saint-Germain": 583,
                    "Manchester United": 985,
                },
                entity_name=entity_name,
                entity_clubs=entity_clubs,
                club_to_entities=club_to_entities,
                game_lineups_csv_path=gl_csv,
            )

            self.assertEqual(added, 3)
            self.assertIn("Real Madrid", entity_clubs[948294])
            self.assertEqual(entity_clubs[999100], set())
            self.assertNotIn("Manchester City", entity_clubs[95810])
            self.assertIn("Manchester City (TM:9265)", entity_clubs[95810])
            self.assertIn("Manchester United", entity_clubs[532826])
            self.assertNotIn("Paris Saint-Germain", entity_clubs[532826])

    def test_committed_career_db_has_all_13_debutants_and_blocks_youth_leaks(self):
        pkl_path = os.path.join(REPO_ROOT, ".player_career_db.pkl")
        with open(pkl_path, "rb") as f:
            _p_clubs, _meta, _c2e, _ename, entity_clubs = pickle.load(f)

        expected_debutants = [
            (948294, "Nico Paz", "Real Madrid"),
            (948278, "Jacobo Ramón", "Real Madrid"),
            (948279, "Chema Andrés", "Real Madrid"),
            (182877, "Anthony Martial", "Lyon"),
            (406640, "Felix Nmecha", "Manchester City"),
            (552655, "Troy Parrott", "Tottenham"),
            (118534, "Michael Keane", "Manchester United"),
            (258889, "Dominic Solanke", "Chelsea"),
            (406560, "Rhian Brewster", "Liverpool"),
            (443710, "Angelo Stiller", "Bayern Munich"),
            (326300, "Jeff Reine-Adélaïde", "Arsenal"),
            (651005, "Cher Ndour", "Benfica"),
            (655006, "Diego Moreira", "Benfica"),
        ]
        for pid, pname, club in expected_debutants:
            self.assertIn(
                club,
                entity_clubs.get(pid, set()),
                f"Expected senior debutant {pname} ({pid}) to hold '{club}' in .player_career_db.pkl",
            )

        forbidden_non_senior = [
            (95810, "Kieran Trippier", "Manchester City"),
            (73491, "Danny Drinkwater", "Manchester United"),
            (131505, "Rodrigo", "Real Madrid"),
        ]
        for pid, pname, club in forbidden_non_senior:
            self.assertNotIn(
                club,
                entity_clubs.get(pid, set()),
                f"Non-senior stint {pname} ({pid}) must not hold '{club}' in .player_career_db.pkl",
            )


class TestHistoricalClubCanonicalization(unittest.TestCase):
    """Tests for club-key canonicalization in build_historical_careers.py and historical_careers.json."""

    def test_build_careers_with_crosswalk_canonicalizes_split_and_missing_clubs(self):
        careers = build_careers_with_crosswalk(root_dir=REPO_ROOT)
        with open(os.path.join(REPO_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_club_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }

        all_hist_clubs = {c for entry in careers.values() for c in entry.get("clubs", [])}
        self.assertNotIn("RSC Anderlecht", all_hist_clubs)
        self.assertNotIn("Wigan Athletic", all_hist_clubs)
        self.assertNotIn("Paris", all_hist_clubs)
        self.assertIn("Anderlecht", all_hist_clubs)
        self.assertIn("Wigan", all_hist_clubs)
        self.assertIn("Racing Paris", all_hist_clubs)

        missing = all_hist_clubs - all_club_names
        self.assertEqual(
            missing, set(), f"historical_careers clubs missing from all_clubs.json: {missing}"
        )

    def test_committed_historical_careers_json_aligned_with_all_clubs_and_career_db(self):
        with open(os.path.join(REPO_ROOT, "historical_careers.json"), encoding="utf-8") as f:
            hist = json.load(f)
        with open(os.path.join(REPO_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_club_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }
        with open(os.path.join(REPO_ROOT, ".player_career_db.pkl"), "rb") as f:
            _pc, _pm, club_to_entities, _en, _ec = pickle.load(f)

        hist_clubs = {c for entry in hist.values() for c in entry.get("clubs", [])}
        self.assertNotIn("RSC Anderlecht", hist_clubs)
        self.assertNotIn("Wigan Athletic", hist_clubs)
        self.assertEqual(hist_clubs - all_club_names, set())
        self.assertEqual(hist_clubs - set(club_to_entities.keys()), set())


class TestTier1CareerDbParityAcrossFourModes(unittest.TestCase):
    """Tests that verify_daily_puzzles.py catches injected pool drift and club-key drift in all 4 modes."""

    def _make_verifier(self):
        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=True)
        return v

    def test_audit_anyone_but_flags_pool_drift_and_missing_club_key(self):
        v = self._make_verifier()
        fake_game = {
            "excluded_player": "Kieran Trippier",
            "excluded_player_id": 95810,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for BOTH Atletico Madrid & Manchester City",
                    "answers": ["Rodri", "Danny Drinkwater"],
                    "answer_player_ids": [357565, 73491],
                },
                {
                    "table_number": 2,
                    "label": "Played for BOTH Nonexistent Split FC & Atletico Madrid",
                    "answers": ["Rodri"],
                    "answer_player_ids": [357565],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, None)):
            v.audit_anyone_but(999)

        err_msgs = [i["message"] for i in v.issues if i.get("severity") == "ERROR"]
        self.assertTrue(
            any("career-DB parity mismatch" in m and "Kieran Trippier" in m for m in err_msgs),
            f"Expected excluded-player career-DB parity error for Kieran Trippier, got: {err_msgs}",
        )
        self.assertTrue(
            any("career-DB parity mismatch" in m and "Danny Drinkwater" in m for m in err_msgs),
            f"Expected answer career-DB parity error for Danny Drinkwater, got: {err_msgs}",
        )
        self.assertTrue(
            any("Nonexistent Split FC" in m and ".player_career_db.pkl" in m for m in err_msgs),
            f"Expected missing club-key error for Nonexistent Split FC, got: {err_msgs}",
        )

    def test_audit_passport_fc_flags_pool_drift_and_missing_club_key(self):
        v = self._make_verifier()
        fake_game_pool = {
            "club": "Manchester City",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "England",
                    "valid_players": ["Phil Foden", "Kieran Trippier"],
                    "valid_player_ids": [406635, 95810],
                }
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_passport_fc", return_value=(fake_game_pool, None)
        ):
            v.audit_passport_fc(998)

        err_msgs = [i["message"] for i in v.issues if i.get("severity") == "ERROR"]
        self.assertTrue(
            any("career-DB parity mismatch" in m and "Kieran Trippier" in m for m in err_msgs),
            f"Expected Passport FC career-DB parity error for Kieran Trippier, got: {err_msgs}",
        )

        v2 = self._make_verifier()
        fake_game_club = {
            "club": "RSC Anderlecht",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "Belgium",
                    "valid_players": ["Vincent Kompany"],
                    "valid_player_ids": [9594],
                }
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_passport_fc", return_value=(fake_game_club, None)
        ):
            v2.audit_passport_fc(997)
        err_msgs2 = [i["message"] for i in v2.issues if i.get("severity") == "ERROR"]
        self.assertTrue(
            any("RSC Anderlecht" in m and ".player_career_db.pkl" in m for m in err_msgs2),
            f"Expected Passport FC missing club-key error for RSC Anderlecht, got: {err_msgs2}",
        )

    def test_audit_player_chain_flags_pool_drift_and_missing_club_key(self):
        v = self._make_verifier()
        fake_game = {
            "target_player": "Rodri",
            "target_player_id": 357565,
            "target_nationality": "Spain",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Manchester City",
                    "active_clubs": ["Manchester City"],
                    "valid_players": ["Rodri", "Kieran Trippier"],
                    "valid_player_ids": [357565, 95810],
                },
                {
                    "step_number": 2,
                    "club": "RSC Anderlecht",
                    "active_clubs": ["Manchester City", "RSC Anderlecht"],
                    "valid_players": ["Rodri"],
                    "valid_player_ids": [357565],
                },
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_player_chain", return_value=(fake_game, None)
        ):
            v.audit_player_chain(996)

        err_msgs = [i["message"] for i in v.issues if i.get("severity") == "ERROR"]
        self.assertTrue(
            any("career-DB parity mismatch" in m and "Kieran Trippier" in m for m in err_msgs),
            f"Expected Player Chain career-DB parity error for Kieran Trippier, got: {err_msgs}",
        )
        self.assertTrue(
            any("RSC Anderlecht" in m and ".player_career_db.pkl" in m for m in err_msgs),
            f"Expected Player Chain missing club-key error for RSC Anderlecht, got: {err_msgs}",
        )

    def test_audit_this_and_that_flags_omitted_rashford_and_invalid_trippier(self):
        v = self._make_verifier()
        fake_game = {
            "category": "club_club",
            "statement_a": "Played for Barcelona",
            "statement_b": "Played for Aston Villa",
            "answer_names": [
                "Philippe Coutinho",
                "Pepe Reina",
                "Clément Lenglet",
                "Adama Traoré",
                "Lucas Digne",
                "Kieran Trippier",
            ],
            "valid_player_ids": [80444, 7825, 182904, 204103, 126664, 95810],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_this_and_that", return_value=(fake_game, None)
        ):
            v.audit_this_and_that(119)

        err_msgs = [i["message"] for i in v.issues if i.get("severity") == "ERROR"]
        self.assertTrue(
            any("missing qualifying player(s)" in m and "Marcus Rashford" in m for m in err_msgs),
            f"Expected This & That pool parity error for omitted Marcus Rashford, got: {err_msgs}",
        )
        self.assertTrue(
            any("non-qualifying player(s)" in m and "Kieran Trippier" in m for m in err_msgs),
            f"Expected This & That pool parity error for invalid Kieran Trippier, got: {err_msgs}",
        )


if __name__ == "__main__":
    unittest.main()
