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
        with open(CSV_PATH, encoding="utf-8") as f:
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
        with open(CSV_PATH, encoding="utf-8") as f:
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

    def test_resolve_club_badge_canonical_and_safe_matching(self):
        from build_linem_up_datasets import resolve_club_badge

        badges_dir = os.path.join(BASE_DIR, "assets", "badges")
        existing_badges = {f for f in os.listdir(badges_dir) if f.endswith(".png")}

        self.assertEqual(
            resolve_club_badge("Bayer 04 Leverkusen", existing_badges),
            "assets/badges/bayer_leverkusen.png",
        )
        self.assertEqual(
            resolve_club_badge("Borussia Mönchengladbach", existing_badges),
            "assets/badges/m_nchengladbach.png",
        )
        self.assertEqual(
            resolve_club_badge("Stade Rennais FC", existing_badges),
            "assets/badges/rennes.png",
        )
        self.assertEqual(
            resolve_club_badge("Celta de Vigo", existing_badges),
            "assets/badges/celta_vigo.png",
        )
        self.assertEqual(
            resolve_club_badge("Società Sportiva Lazio S.p.A.", existing_badges),
            "assets/badges/lazio.png",
        )
        self.assertEqual(
            resolve_club_badge("Lazio", existing_badges),
            "assets/badges/lazio.png",
        )
        self.assertEqual(
            resolve_club_badge("Roma", existing_badges),
            "assets/badges/roma.png",
        )
        # Short/unrelated names must not match unrelated badges by substring
        self.assertEqual(
            resolve_club_badge("AZ", {"az.png", "lazio.png"}),
            "assets/badges/az.png",
        )
        self.assertEqual(
            resolve_club_badge("FC Unknown Club 99", existing_badges),
            "assets/badges/mystery_origin.png",
        )

    def test_build_match_record_normalizes_legal_club_names_and_dataset_has_zero_leaks(self):
        from build_linem_up_datasets import build_match_record
        from scripts.verify_daily_puzzles import _find_unnormalized_club_label_issue

        badges_dir = os.path.join(BASE_DIR, "assets", "badges")
        existing_badges = {f for f in os.listdir(badges_dir) if f.endswith(".png")}
        fake_game = {
            "game_id": 999999,
            "competition_id": "IT1",
            "competition_type": "domestic_league",
            "season": 2024,
            "round": "1. Matchday",
            "date": "2024-09-01",
            "stadium": "Stadio Olimpico",
            "attendance": 65000,
            "referee": "Referee",
            "home_club_id": 12,
            "home_club_name": "Associazione Sportiva Roma",
            "home_club_goals": 2,
            "home_club_formation": "4-3-3",
            "away_club_id": 398,
            "away_club_name": "Società Sportiva Lazio S.p.A.",
            "away_club_goals": 1,
            "away_club_formation": "4-2-3-1",
        }
        rec = build_match_record(1, fake_game, [], [], {"IT1": "Serie A"}, existing_badges)
        self.assertEqual(rec["home_club_name"], "Roma")
        self.assertEqual(rec["away_club_name"], "Lazio")
        self.assertEqual(rec["clash_name"], "Roma vs Lazio")
        self.assertEqual(rec["home_club_crest"], "assets/badges/roma.png")
        self.assertEqual(rec["away_club_crest"], "assets/badges/lazio.png")

        with open(JSON_PATH, encoding="utf-8") as f:
            games = json.load(f)
        for game in games:
            day = game["game_day"]
            for field in ("home_club_name", "away_club_name", "clash_name"):
                val = game[field]
                self.assertIsNone(
                    _find_unnormalized_club_label_issue(val),
                    f"Lin'em Up JSON day {day} {field} has leaked legal club name: {val!r}",
                )

        with open(CSV_PATH, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                day = row["game_day"]
                for field in ("home_club_name", "away_club_name", "clash_name"):
                    val = row[field]
                    self.assertIsNone(
                        _find_unnormalized_club_label_issue(val),
                        f"Lin'em Up CSV day {day} {field} has leaked legal club name: {val!r}",
                    )

    def test_dataset_has_no_resolvable_mystery_origin_badges(self):
        from build_linem_up_datasets import ALLOWED_MYSTERY_BADGE_CLUBS, resolve_club_badge

        badges_dir = os.path.join(BASE_DIR, "assets", "badges")
        existing_badges = {f for f in os.listdir(badges_dir) if f.endswith(".png")}

        with open(JSON_PATH, encoding="utf-8") as f:
            games = json.load(f)

        for game in games:
            day = game["game_day"]
            for side in ("home", "away"):
                club = game[f"{side}_club_name"]
                crest = game[f"{side}_club_crest"]
                if crest == "assets/badges/mystery_origin.png":
                    self.assertIn(
                        club,
                        ALLOWED_MYSTERY_BADGE_CLUBS,
                        f"Day {day} ({side}): unexpected mystery_origin.png for '{club}'",
                    )
                    self.assertEqual(
                        resolve_club_badge(club, existing_badges),
                        "assets/badges/mystery_origin.png",
                        f"Day {day} ({side}): '{club}' has a matching badge on disk",
                    )

    def test_validate_enriched_match_rejects_unvalued_hidden_players(self):
        from build_linem_up_datasets import validate_enriched_match

        def _make_side(hidden_mv=10000000.0, visible_mv=5000000.0):
            side = []
            for idx in range(11):
                is_hidden = idx < 3
                side.append(
                    {
                        "player_id": 1000 + idx,
                        "player_name": f"Player {idx}",
                        "autocomplete_name": f"Player {idx}",
                        "flag": "🇩🇪",
                        "in_autocomplete": True,
                        "is_hidden": is_hidden,
                        "market_value": hidden_mv if is_hidden else visible_mv,
                    }
                )
            return side

        self.assertTrue(validate_enriched_match(_make_side(), _make_side()))
        self.assertTrue(
            validate_enriched_match(_make_side(visible_mv=None), _make_side()),
            "Non-hidden unverified null market_value should remain allowed",
        )
        self.assertFalse(
            validate_enriched_match(_make_side(hidden_mv=None), _make_side()),
            "Hidden player with market_value=None must be rejected",
        )
        self.assertFalse(
            validate_enriched_match(_make_side(hidden_mv=0.0), _make_side()),
            "Hidden player with market_value=0.0 must be rejected",
        )


if __name__ == "__main__":
    unittest.main()
