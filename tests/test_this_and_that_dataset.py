"""
tests/test_this_and_that_dataset.py — Verification Suite for This & That Dataset
================================================================================
Validates:
1. Existence and integrity of daily_this_and_that_games.csv
2. Exactly 180 continuous daily puzzles
3. Solution pool Goldilocks sizing (4 to 9 players per challenge)
4. Autocomplete solvability whitelist compliance against all_players.json
5. No duplicates, empty strings, or invalid JSON payloads
"""

import os
import json
import csv
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestThisAndThatDataset(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.csv_path = os.path.join(PROJECT_ROOT, "daily_this_and_that_games.csv")
        cls.all_players_path = os.path.join(PROJECT_ROOT, "all_players.json")

        with open(cls.all_players_path, encoding="utf-8") as f:
            players_data = json.load(f)
        cls.whitelist = set(p["Name"] for p in players_data)

        cls.rows = []
        if os.path.exists(cls.csv_path):
            with open(cls.csv_path, encoding="utf-8") as f:
                cls.rows = list(csv.DictReader(f))

    def test_file_exists_and_populated(self):
        """Verify the CSV file exists and has records."""
        self.assertTrue(
            os.path.exists(self.csv_path), "daily_this_and_that_games.csv does not exist"
        )
        self.assertGreater(len(self.rows), 0, "daily_this_and_that_games.csv is empty")

    def test_continuous_cycle_days(self):
        """Verify continuous daily puzzles matching this_and_that cycleDays in games.json."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            cycle_days = next(
                int(g["cycleDays"]) for g in json.load(f) if g["id"] == "this_and_that"
            )
        self.assertEqual(
            len(self.rows), cycle_days, f"Expected {cycle_days} puzzles, found {len(self.rows)}"
        )
        days = [int(r["game_day"]) for r in self.rows]
        self.assertEqual(
            days,
            list(range(1, cycle_days + 1)),
            f"game_day sequence is not continuous 1..{cycle_days}",
        )

    def test_goldilocks_pool_sizing(self):
        """Verify every challenge has between 4 and 9 answers (up to 10 for trophy_club)."""
        from build_this_and_that_datasets import MIN_ANSWERS, max_answers_for_category

        for r in self.rows:
            day = r["game_day"]
            total = int(r["total_answers"])
            max_ans = max_answers_for_category(r.get("category", ""))
            self.assertGreaterEqual(
                total, MIN_ANSWERS, f"Day {day} has fewer than {MIN_ANSWERS} answers ({total})"
            )
            self.assertLessEqual(
                total, max_ans, f"Day {day} has more than {max_ans} answers ({total})"
            )

    def test_statements_and_translations(self):
        """Verify statements are non-empty and have both English and Spanish."""
        for r in self.rows:
            day = r["game_day"]
            self.assertTrue(r["statement_a"].strip(), f"Day {day} has empty statement_a")
            self.assertTrue(r["statement_b"].strip(), f"Day {day} has empty statement_b")
            self.assertTrue(r["statement_a_es"].strip(), f"Day {day} has empty statement_a_es")
            self.assertTrue(r["statement_b_es"].strip(), f"Day {day} has empty statement_b_es")

    def test_all_answers_in_whitelist(self):
        """Verify every answer in answer_names exists in all_players.json for autocomplete."""
        for r in self.rows:
            day = r["game_day"]
            names = json.loads(r["answer_names"])
            self.assertEqual(
                len(names),
                int(r["total_answers"]),
                f"Day {day}: answer_names count does not match total_answers",
            )
            # Ensure no duplicates within puzzle
            self.assertEqual(
                len(names), len(set(names)), f"Day {day}: contains duplicate answers: {names}"
            )
            for name in names:
                self.assertIn(
                    name,
                    self.whitelist,
                    f"Day {day}: player '{name}' is missing from all_players.json whitelist",
                )

    def test_answer_details_schema(self):
        """Verify answer_details JSON array structure."""
        for r in self.rows:
            day = r["game_day"]
            details = json.loads(r["answer_details"])
            self.assertEqual(
                len(details),
                int(r["total_answers"]),
                f"Day {day}: answer_details count does not match total_answers",
            )
            for d in details:
                self.assertIn("name", d)
                self.assertTrue(d["name"])
                self.assertIn("nationality", d)
                self.assertIn("position", d)

    def test_refresh_existing_metadata_keys_by_id_and_syncs_unconditionally(self):
        """Verify refresh_existing_metadata resolves by player_id / valid_player_ids, lowers MV, and fixes nationality."""
        import tempfile
        from unittest.mock import patch
        import build_this_and_that_datasets as tat

        mock_by_id = {
            1086619: {
                "player_id": 1086619,
                "Name": "Giovanni Leoni",
                "Nationality": "Italy",
                "Position": "Defender",
                "MarketValue": 25000000,
            },
            "1086619": {
                "player_id": 1086619,
                "Name": "Giovanni Leoni",
                "Nationality": "Italy",
                "Position": "Defender",
                "MarketValue": 25000000,
            },
            161869: {
                "player_id": 161869,
                "Name": "Djibril Sidibé",
                "Nationality": "France",
                "Position": "Defender",
                "MarketValue": 23000000,
            },
            "161869": {
                "player_id": 161869,
                "Name": "Djibril Sidibé",
                "Nationality": "France",
                "Position": "Defender",
                "MarketValue": 23000000,
            },
        }
        # Deliberately give name lookup a polluted homonym so ID-keyed lookup must win
        mock_by_name = {
            "Giovanni Leoni": {
                "player_id": 956555,
                "Name": "Giovanni Leoni",
                "Nationality": "Italy",
                "Position": "Goalkeeper",
                "MarketValue": 29450000,
            },
            "Djibril Sidibé": {
                "player_id": 999999,
                "Name": "Djibril Sidibé",
                "Nationality": "Mali",
                "Position": "Midfield",
                "MarketValue": 500000,
            },
        }

        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]
        sample_details = [
            {
                "name": "Giovanni Leoni",
                "nationality": "Italy",
                "position": "Goalkeeper",
                "market_value": 29450000,
                "player_id": 1086619,
            },
            # Missing player_id in detail -> should fall back to aligned valid_player_ids[1]
            {
                "name": "Djibril Sidibé",
                "nationality": "Mali",
                "position": "Defender",
                "market_value": 30000000,
            },
            # Unknown custom ID absent from both by_id and name lookup -> untouched
            {
                "name": "Obscure Custom Legend",
                "nationality": "Uruguay",
                "position": "Attack",
                "market_value": 42000000,
                "player_id": "custom:player:obscure-custom-legend-uruguay-attack",
            },
        ]

        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".csv", encoding="utf-8", newline="", delete=False
        ) as tmp:
            writer = csv.DictWriter(tmp, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                {
                    "game_day": 1,
                    "category": "club_club",
                    "statement_a": "Played for Club A",
                    "statement_b": "Played for Club B",
                    "statement_a_es": "Jugó en Club A",
                    "statement_b_es": "Jugó en Club B",
                    "total_answers": 3,
                    "answer_names": json.dumps(
                        ["Giovanni Leoni", "Djibril Sidibé", "Obscure Custom Legend"]
                    ),
                    "valid_player_ids": json.dumps(
                        [
                            1086619,
                            161869,
                            "custom:player:obscure-custom-legend-uruguay-attack",
                        ]
                    ),
                    "answer_details": json.dumps(sample_details),
                }
            )
            tmp_path = tmp.name

        try:
            with (
                patch.object(tat, "load_player_whitelist", return_value=mock_by_name),
                patch.object(tat, "load_player_whitelist_by_id", return_value=mock_by_id),
                patch("scripts.player_id_backfill.backfill_this_and_that_csv_player_ids"),
            ):
                tat.refresh_existing_metadata(csv_path=tmp_path)

            with open(tmp_path, encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            refreshed = json.loads(rows[0]["answer_details"])

            # Giovanni Leoni: position fixed Goalkeeper -> Defender, MV lowered 29.45M -> 25M
            self.assertEqual(refreshed[0]["position"], "Defender")
            self.assertEqual(refreshed[0]["nationality"], "Italy")
            self.assertEqual(refreshed[0]["market_value"], 25000000)

            # Djibril Sidibé: resolved via valid_player_ids[1], non-empty nat fixed Mali -> France, MV lowered
            self.assertEqual(refreshed[1]["nationality"], "France")
            self.assertEqual(refreshed[1]["position"], "Defender")
            self.assertEqual(refreshed[1]["market_value"], 23000000)

            # Unknown custom ID preserved untouched
            self.assertEqual(refreshed[2]["nationality"], "Uruguay")
            self.assertEqual(refreshed[2]["position"], "Attack")
            self.assertEqual(refreshed[2]["market_value"], 42000000)
        finally:
            os.unlink(tmp_path)

    def test_all_fixture_clubs_covered_by_played_for_prompts(self):
        """Verify every TOP_TEAMS non-international club in fixtures_calendar.json has a 'Played for' prompt."""
        import re
        from scripts.contextual_puzzle_scheduler import (
            INTERNATIONAL_COMPETITIONS,
            canonicalize_club_name,
            canonicalize_competition_name,
        )
        from scripts.sync_fixtures_calendar import EUROPEAN_TOP_TEAMS

        top_team_keys = {canonicalize_club_name(c) for c in EUROPEAN_TOP_TEAMS}

        fixtures_path = os.path.join(PROJECT_ROOT, "data", "fixtures_calendar.json")
        with open(fixtures_path, encoding="utf-8") as f:
            fixtures = json.load(f)

        fixture_clubs = {}
        for fx in fixtures:
            if not isinstance(fx, dict):
                continue
            comp = canonicalize_competition_name(fx.get("competition", ""))
            if comp in INTERNATIONAL_COMPETITIONS:
                continue
            for field in ("home_club", "away_club"):
                raw = (fx.get(field) or "").strip()
                if raw:
                    canon = canonicalize_club_name(raw)
                    if canon in top_team_keys:
                        fixture_clubs[canon] = raw

        covered_clubs = set()
        for r in self.rows:
            for col in ("statement_a", "statement_b"):
                m = re.match(r"^Played for (.+)$", (r.get(col) or "").strip())
                if m:
                    covered_clubs.add(canonicalize_club_name(m.group(1)))

        missing = sorted(raw for canon, raw in fixture_clubs.items() if canon not in covered_clubs)
        self.assertEqual(
            missing,
            [],
            f"TOP_TEAMS fixture clubs missing 'Played for' prompts in daily_this_and_that_games.csv: {missing}",
        )


if __name__ == "__main__":
    unittest.main()
