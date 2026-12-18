import os
import sys
import unittest
import tempfile
import pandas as pd

# Add repo root to sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fetch_daily import load_transfer_destination
from scripts.verify_daily_puzzles import PuzzleVerifier


class TestTransferDestinationFiltering(unittest.TestCase):
    def test_daily_destination_csv_has_no_same_club_transfers(self):
        """Verify that daily_destination_games.csv has 0 transfers where from_club_name == to_club_name."""
        csv_path = "daily_destination_games.csv"
        self.assertTrue(os.path.exists(csv_path), "daily_destination_games.csv should exist")

        df = pd.read_csv(csv_path)
        same_club = df[
            df["from_club_name"].str.strip().str.lower()
            == df["to_club_name"].str.strip().str.lower()
        ]
        self.assertEqual(
            len(same_club),
            0,
            f"Found {len(same_club)} same-club transfers in CSV: {same_club[['game_day', 'player_name', 'from_club_name', 'to_club_name']].to_dict('records')}",
        )

    def test_all_cycle_days_have_at_least_two_transfers(self):
        """Verify that all puzzle days (1..cycleDays) have at least 2 distinct transfers."""
        import json as _json

        with open("games.json", "r", encoding="utf-8") as f:
            cycle_days = next(
                int(g["cycleDays"]) for g in _json.load(f) if g["id"] == "transfer_destination"
            )
        df = pd.read_csv("daily_destination_games.csv")
        days = df["game_day"].unique()
        self.assertEqual(len(days), cycle_days, f"Expected {cycle_days} days, found {len(days)}")

        counts = df.groupby("game_day").size()
        invalid_days = counts[counts < 2]
        self.assertEqual(len(invalid_days), 0, f"Days with < 2 transfers: {invalid_days.to_dict()}")

    def test_daily_transfer_games_all_cycle_days_have_10_unique_players(self):
        """Verify all cycle days in daily_transfer_games.csv have 10 unique players with transfer_fee >= 6M."""
        import json as _json

        with open("games.json", "r", encoding="utf-8") as f:
            cycle_days = next(
                int(g["cycleDays"]) for g in _json.load(f) if g["id"] == "top_transfers"
            )
        csv_path = "daily_transfer_games.csv"
        self.assertTrue(os.path.exists(csv_path), "daily_transfer_games.csv should exist")

        df = pd.read_csv(csv_path)
        days = sorted(df["game_day"].unique().tolist())
        self.assertEqual(
            days,
            list(range(1, cycle_days + 1)),
            f"Expected game_day 1..{cycle_days} in daily_transfer_games.csv",
        )

        row_counts = df.groupby("game_day").size()
        short_days = row_counts[row_counts != 10]
        self.assertEqual(len(short_days), 0, f"Days without 10 rows: {short_days.to_dict()}")

        unique_counts = df.groupby("game_day")["player_name"].nunique()
        dup_days = unique_counts[unique_counts != 10]
        self.assertEqual(len(dup_days), 0, f"Days without 10 unique players: {dup_days.to_dict()}")

        low_fee = df[pd.to_numeric(df["transfer_fee"], errors="coerce").fillna(0) < 6_000_000]
        self.assertEqual(
            len(low_fee), 0, f"Found {len(low_fee)} rows below 6M EUR in daily_transfer_games.csv"
        )

    def test_daily_destination_csv_enforces_1m_min_fee_and_no_loans(self):
        """Verify all rows in daily_destination_games.csv have transfer_fee >= 1M EUR and exclude loans."""
        df = pd.read_csv("daily_destination_games.csv")
        fees = pd.to_numeric(df["transfer_fee"], errors="coerce").fillna(0)
        low_fee = df[fees < 1_000_000]
        self.assertEqual(
            len(low_fee),
            0,
            f"Found {len(low_fee)} rows below 1M EUR: {low_fee[['game_day', 'player_name', 'transfer_fee']].head(5).to_dict('records')}",
        )

        if "transfer_type" in df.columns:
            loans = df[
                df["transfer_type"]
                .fillna("")
                .astype(str)
                .str.contains("loan", case=False, na=False)
            ]
            self.assertEqual(
                len(loans),
                0,
                f"Found {len(loans)} loan rows: {loans[['game_day', 'player_name', 'transfer_type']].head(5).to_dict('records')}",
            )

    def test_club_spelling_alias_continuity(self):
        """Verify Atlético-PR / Athletico-PR and TJ Quanjian / TJ Tianhai normalize to continuous career chains."""
        from scripts.alias_utils import clean_career_transfers

        mock_raw = [
            {
                "from_club_name": "Audax",
                "to_club_name": "Atlético-PR",
                "transfer_date": "2018-01-01",
                "transfer_fee": 1000000,
                "transfer_type": "Transfer",
            },
            {
                "from_club_name": "Athletico-PR",
                "to_club_name": "Lyon",
                "transfer_date": "2020-01-30",
                "transfer_fee": 20000000,
                "transfer_type": "Transfer",
            },
        ]
        cleaned = clean_career_transfers(mock_raw)
        self.assertEqual(len(cleaned), 2)
        self.assertEqual(cleaned[0]["to_club_name"], cleaned[1]["from_club_name"])
        self.assertEqual(cleaned[0]["to_club_name"], "Athletico-PR")

        mock_tj = [
            {
                "from_club_name": "Zenit S-Pb",
                "to_club_name": "TJ Quanjian",
                "transfer_date": "2017-01-03",
                "transfer_fee": 20000000,
                "transfer_type": "Transfer",
            },
            {
                "from_club_name": "TJ Tianhai",
                "to_club_name": "Borussia Dortmund",
                "transfer_date": "2018-08-06",
                "transfer_fee": 20000000,
                "transfer_type": "Transfer",
            },
        ]
        cleaned_tj = clean_career_transfers(mock_tj)
        self.assertEqual(len(cleaned_tj), 2)
        self.assertEqual(cleaned_tj[0]["to_club_name"], cleaned_tj[1]["from_club_name"])
        self.assertEqual(cleaned_tj[0]["to_club_name"], "Tianjin Tianhai")

    def test_rafael_leao_puzzle_clean(self):
        """Verify Rafael Leão's 1M+ EUR transfers are clean without youth/B-team self moves."""
        df = pd.read_csv("daily_destination_games.csv")
        matches = df[df["player_name"].str.contains("Rafael Leão", case=False, na=False)]
        self.assertGreater(
            len(matches), 0, "Rafael Leão should be present in daily_destination_games.csv"
        )
        day_num = int(matches["game_day"].iloc[0])

        game_data, _ = load_transfer_destination(day_num)
        self.assertIsNotNone(game_data)
        self.assertIn("Rafael Leão", game_data["player_name"])

        transfers = game_data["transfers"]
        self.assertGreaterEqual(len(transfers), 2)
        for tr in transfers:
            self.assertNotEqual(
                tr["from_club_name"].strip().lower(),
                tr["to_club_name"].strip().lower(),
                f"Found self-transfer for Rafael Leão: {tr}",
            )
            self.assertGreaterEqual(float(tr["transfer_fee"]), 1_000_000)

        # Destination game runs reversed (most recent first):
        # Lille -> AC Milan, then Sporting CP -> Lille
        self.assertEqual(transfers[0]["from_club_name"], "Lille")
        self.assertEqual(transfers[0]["to_club_name"], "AC Milan")
        self.assertEqual(transfers[1]["from_club_name"], "Sporting CP")
        self.assertEqual(transfers[1]["to_club_name"], "Lille")

    def test_axel_witsel_continuous_chain_after_alias_normalization(self):
        """Verify Axel Witsel's career chain has no TJ Quanjian / TJ Tianhai discontinuity."""
        df = pd.read_csv("daily_destination_games.csv")
        matches = df[df["player_name"].str.contains("Axel Witsel", case=False, na=False)]
        self.assertGreater(
            len(matches), 0, "Axel Witsel should be present in daily_destination_games.csv"
        )
        day_num = int(matches["game_day"].iloc[0])

        game_data, _ = load_transfer_destination(day_num)
        self.assertIsNotNone(game_data)
        transfers = game_data["transfers"]
        self.assertGreaterEqual(len(transfers), 4)

        # Reversed chronological order: transfers[i].from_club_name == transfers[i+1].to_club_name
        for i in range(len(transfers) - 1):
            self.assertEqual(
                transfers[i]["from_club_name"].lower(),
                transfers[i + 1]["to_club_name"].lower(),
                f"Expected continuous chain for Axel Witsel, got break between {transfers[i]} and {transfers[i + 1]}",
            )

    def test_all_180_days_have_no_consecutive_duplicate_targets(self):
        """Verify that all 180 days have no consecutive duplicate target clubs or identical moves."""
        for day in range(1, 181):
            game_data, _ = load_transfer_destination(day)
            self.assertIsNotNone(game_data, f"Day {day} game data should not be None")
            transfers = game_data["transfers"]
            self.assertGreaterEqual(
                len(transfers), 2, f"Day {day} ({game_data['player_name']}) has < 2 transfers"
            )

            for i in range(len(transfers)):
                tr = transfers[i]
                self.assertNotEqual(
                    tr["from_club_name"].strip().lower(),
                    tr["to_club_name"].strip().lower(),
                    f"Day {day} ({game_data['player_name']}) has same-club transfer: {tr}",
                )
                if i < len(transfers) - 1:
                    next_tr = transfers[i + 1]
                    # No duplicate consecutive from_clubs (targets)
                    self.assertNotEqual(
                        tr["from_club_name"].strip().lower(),
                        next_tr["from_club_name"].strip().lower(),
                        f"Day {day} ({game_data['player_name']}) has consecutive duplicate target '{tr['from_club_name']}'",
                    )

    def test_antoine_griezmann_multi_spell_career_preserved(self):
        """Verify Antoine Griezmann preserves his multi-spell 1M+ EUR career across Barcelona and Atletico Madrid."""
        df = pd.read_csv("daily_destination_games.csv")
        matches = df[df["player_name"].str.contains("Antoine Griezmann", case=False, na=False)]
        self.assertGreater(
            len(matches), 0, "Antoine Griezmann should be present in daily_destination_games.csv"
        )
        day_num = int(matches["game_day"].iloc[0])

        game_data, _ = load_transfer_destination(day_num)
        self.assertIsNotNone(game_data)
        self.assertIn("Antoine Griezmann", game_data["player_name"])

        transfers = game_data["transfers"]
        self.assertGreaterEqual(
            len(transfers), 3, f"Expected at least 3 paid career transfers, found {len(transfers)}"
        )

        from_clubs = [t["from_club_name"] for t in transfers]
        to_clubs = [t["to_club_name"] for t in transfers]

        # Barcelona and Atletico Madrid must be present
        self.assertIn("Barcelona", from_clubs + to_clubs)
        self.assertIn("Atletico Madrid", from_clubs + to_clubs)

        # No self-transfers and all >= 1M EUR
        for tr in transfers:
            self.assertNotEqual(
                tr["from_club_name"].strip().lower(),
                tr["to_club_name"].strip().lower(),
                f"Found same-club move for Antoine Griezmann: {tr}",
            )
            self.assertGreaterEqual(float(tr["transfer_fee"]), 1_000_000)

    def test_same_date_duplicate_deduplication(self):
        """Verify clean_career_transfers deduplicates exact identical moves and same-date duplicates without deleting multi-year spells."""
        from scripts.alias_utils import clean_career_transfers

        mock_raw = [
            {
                "from_club_name": "Inter",
                "to_club_name": "Fenerbahce",
                "transfer_date": "2023-07-01",
                "transfer_fee": 0,
                "transfer_type": "Transfer",
            },
            {
                "from_club_name": "Inter",
                "to_club_name": "Fenerbahçe",
                "transfer_date": "2023-07-01",
                "transfer_fee": 0,
                "transfer_type": "",
            },
            {
                "from_club_name": "Fenerbahce",
                "to_club_name": "Fiorentina",
                "transfer_date": "2024-07-01",
                "transfer_fee": 5000000,
                "transfer_type": "Transfer",
            },
        ]
        cleaned = clean_career_transfers(mock_raw)
        self.assertEqual(len(cleaned), 2)
        self.assertEqual(cleaned[0]["from_club_name"], "Inter")
        self.assertEqual(cleaned[0]["to_club_name"], "Fenerbahce")
        self.assertEqual(cleaned[1]["from_club_name"], "Fenerbahce")
        self.assertEqual(cleaned[1]["to_club_name"], "Fiorentina")

    def test_fetch_daily_defensively_filters_same_club(self):
        """Verify that load_transfer_destination skips identical from/to clubs even if present in CSV."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            sample_csv = os.path.join(tmp_dir, "daily_destination_games.csv")
            with open(sample_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,transfer_date,transfer_season,from_club_id,to_club_id,from_club_name,to_club_name,transfer_fee,market_value_in_eur,player_name,transfer_type,date_of_birth,country_of_citizenship,position,age_at_transfer,game_day,transfer_date_str\n"
                    "9999,2020-01-01,19/20,1,1,Sporting CP,Sporting CP,0.0,0.0,Test Player,Transfer,2000-01-01,Portugal,Attack,20.0,999,2020-01-01\n"
                    "9999,2021-01-01,20/21,1,2,Sporting CP,Lille,10000000.0,5000000.0,Test Player,Transfer,2000-01-01,Portugal,Attack,21.0,999,2021-01-01\n"
                    "9999,2022-01-01,21/22,2,3,Lille,AC Milan,20000000.0,15000000.0,Test Player,Transfer,2000-01-01,Portugal,Attack,22.0,999,2022-01-01\n"
                )

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                with open("all_clubs.json", "w", encoding="utf-8") as f:
                    f.write("[]")

                game_data, _ = load_transfer_destination(999)
                self.assertIsNotNone(game_data)
                self.assertEqual(len(game_data["transfers"]), 2)
                # transfers are reversed (recent first): Lille -> AC Milan, Sporting CP -> Lille
                self.assertEqual(game_data["transfers"][0]["from_club_name"], "Lille")
                self.assertEqual(game_data["transfers"][0]["to_club_name"], "AC Milan")
                self.assertEqual(game_data["transfers"][1]["from_club_name"], "Sporting CP")
                self.assertEqual(game_data["transfers"][1]["to_club_name"], "Lille")
            finally:
                os.chdir(orig_cwd)

    def test_verifier_audit_passes_clean_day(self):
        """Verify that PuzzleVerifier logs 0 issues for cleaned Day 51."""
        verifier = PuzzleVerifier()
        verifier.audit_transfer_destination(51)
        day51_issues = [
            i
            for i in verifier.issues
            if i["game_id"] == "transfer_destination" and i["puzzle_num"] == 51
        ]
        self.assertEqual(len(day51_issues), 0, f"Unexpected issues in Day 51: {day51_issues}")


if __name__ == "__main__":
    unittest.main()
