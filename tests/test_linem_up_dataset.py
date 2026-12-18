#!/usr/bin/env python3
"""
tests/test_linem_up_dataset.py
==============================
Validates the Lin'em Up daily puzzle dataset for completeness, schema integrity,
and trivia design invariants.
"""

import os
import json
import csv
import unittest

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CSV_PATH = os.path.join(BASE_DIR, "daily_linem_up_games.csv")
JSON_PATH = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")


class TestLinemUpDataset(unittest.TestCase):
    def test_files_exist(self):
        self.assertTrue(os.path.exists(CSV_PATH), "daily_linem_up_games.csv missing")
        self.assertTrue(os.path.exists(JSON_PATH), "data/daily_linem_up_games.json missing")

    def test_csv_volume_and_headers(self):
        with open(CSV_PATH, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            rows = list(reader)

        self.assertGreaterEqual(len(rows), 40, "Dataset should have at least 40 historic matches")

        required_cols = [
            "game_day",
            "game_id",
            "clash_name",
            "competition",
            "competition_name",
            "season",
            "round",
            "date",
            "stadium",
            "home_club_id",
            "home_club_name",
            "home_club_crest",
            "home_club_score",
            "home_club_formation",
            "away_club_id",
            "away_club_name",
            "away_club_crest",
            "away_club_score",
            "away_club_formation",
            "home_hidden_players",
            "away_hidden_players",
            "total_missing",
            "home_lineup",
            "away_lineup",
        ]
        for col in required_cols:
            self.assertIn(col, reader.fieldnames, f"Missing required column: {col}")

    def test_lineup_and_missing_invariants(self):
        with open(CSV_PATH, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                day = row["game_day"]
                clash = row["clash_name"]

                home_lineup = json.loads(row["home_lineup"])
                away_lineup = json.loads(row["away_lineup"])

                # Invariant 1: Exactly 11 starters per team
                self.assertEqual(
                    len(home_lineup), 11, f"Day {day} ({clash}): Home team must have 11 starters"
                )
                self.assertEqual(
                    len(away_lineup), 11, f"Day {day} ({clash}): Away team must have 11 starters"
                )

                # Invariant 2: Exactly 3 missing per team, total 6
                home_missing = [p for p in home_lineup if p.get("is_hidden")]
                away_missing = [p for p in away_lineup if p.get("is_hidden")]

                self.assertEqual(
                    len(home_missing),
                    3,
                    f"Day {day} ({clash}): Home team must have 3 hidden players",
                )
                self.assertEqual(
                    len(away_missing),
                    3,
                    f"Day {day} ({clash}): Away team must have 3 hidden players",
                )
                self.assertEqual(
                    int(row["total_missing"]), 6, f"Day {day}: total_missing must be 6"
                )

                # Invariant 3: Goalkeeper (GK) is NEVER hidden
                for p in home_lineup + away_lineup:
                    if p.get("zone") == "GK":
                        self.assertFalse(
                            p.get("is_hidden"),
                            f"Day {day} ({clash}): GK {p['player_name']} must not be hidden",
                        )

                # Invariant 4: Hidden players have valid names and zones
                for p in home_missing + away_missing:
                    self.assertTrue(
                        len(p.get("player_name", "")) > 0, f"Day {day}: Hidden player missing name"
                    )
                    self.assertIn(
                        p.get("zone"),
                        ["DEF", "MID", "FWD"],
                        f"Day {day}: Hidden player invalid zone",
                    )


if __name__ == "__main__":
    unittest.main()
