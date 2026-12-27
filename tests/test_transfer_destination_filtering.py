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

        with open("games.json", encoding="utf-8") as f:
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

        with open("games.json", encoding="utf-8") as f:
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
        self.assertEqual(cleaned[0]["to_club_name"], "Fenerbahçe")
        self.assertEqual(cleaned[1]["from_club_name"], "Fenerbahçe")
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

    def test_prenormalized_canonical_club_name_parity_on_daily_destination_csv(self):
        """Verify pre-normalized canonical_club_name matches linear-scan reference across all clubs in daily_destination_games.csv."""
        import csv
        from scripts.alias_utils import (
            CLUB_PREFIX_RE,
            CLUB_SUFFIX_RE,
            DUMMY_STATUS_CLUBS,
            KNOWN_CANONICAL_CLUBS,
            build_normalized_club_alias_map,
            canonical_club_name,
            get_club_alias_map,
            is_youth_or_reserve_club_name,
            load_aliases_config,
            normalize_search_text,
        )

        def linear_reference(c, alias_map):
            if not c or not isinstance(c, str):
                return ""
            c_clean = c.strip().strip(".").strip('"').strip("'")
            if not c_clean or c_clean.lower() in DUMMY_STATUS_CLUBS:
                return ""
            if is_youth_or_reserve_club_name(c_clean):
                return ""
            if alias_map and c_clean in alias_map:
                return alias_map[c_clean]
            norm = normalize_search_text(c_clean)
            if alias_map:
                for k, v in alias_map.items():
                    if normalize_search_text(k) == norm:
                        return v
            if norm in KNOWN_CANONICAL_CLUBS:
                return KNOWN_CANONICAL_CLUBS[norm]
            stripped = CLUB_PREFIX_RE.sub("", c_clean)
            stripped = CLUB_SUFFIX_RE.sub("", stripped)
            stripped = CLUB_PREFIX_RE.sub("", stripped)
            stripped = CLUB_SUFFIX_RE.sub("", stripped).strip().strip(".")
            if stripped and stripped.lower() not in DUMMY_STATUS_CLUBS:
                if alias_map and stripped in alias_map:
                    return alias_map[stripped]
                stripped_norm = normalize_search_text(stripped)
                if alias_map:
                    for k, v in alias_map.items():
                        if normalize_search_text(k) == stripped_norm:
                            return v
                if stripped_norm in KNOWN_CANONICAL_CLUBS:
                    return KNOWN_CANONICAL_CLUBS[stripped_norm]
                if stripped.startswith("Al ") and not stripped.startswith("Al-"):
                    stripped = "Al-" + stripped[3:]
                return stripped
            return c_clean

        alias_map = get_club_alias_map(load_aliases_config())
        normalized_alias_map = build_normalized_club_alias_map(alias_map)

        lookups = 0
        with open("daily_destination_games.csv", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                for col in ("from_club_name", "to_club_name"):
                    club = row.get(col, "")
                    expected = linear_reference(club, alias_map)
                    actual_pre = canonical_club_name(
                        club, alias_map, normalized_alias_map=normalized_alias_map
                    )
                    actual_auto = canonical_club_name(club, alias_map)
                    self.assertEqual(actual_pre, expected, f"Mismatch for {club!r}")
                    self.assertEqual(actual_auto, expected, f"Auto mismatch for {club!r}")
                    lookups += 1

        self.assertGreater(lookups, 0)

    def test_normalized_alias_map_preserves_first_key_wins_precedence(self):
        """Verify build_normalized_club_alias_map and canonical_club_name preserve first-key-wins on normalized collisions."""
        from scripts.alias_utils import build_normalized_club_alias_map, canonical_club_name

        alias_map = {
            "Atlético-PR": "First Club",
            "Atletico PR": "Second Club",
            "São Paulo": "First Stripped",
            "Sao Paulo": "Second Stripped",
        }
        normalized_map = build_normalized_club_alias_map(alias_map)

        # Direct normalized match (non-exact raw spelling) picks the first key
        self.assertEqual(
            canonical_club_name("atletico-pr", alias_map, normalized_alias_map=normalized_map),
            "First Club",
        )
        self.assertEqual(canonical_club_name("atletico-pr", alias_map), "First Club")

        # Exact raw key still wins over normalized collision (matching original lookup order)
        self.assertEqual(
            canonical_club_name("Atletico PR", alias_map, normalized_alias_map=normalized_map),
            "Second Club",
        )

        # Stripped normalized match also uses first-key-wins (for senior affixes), while youth squads are rejected
        self.assertEqual(
            canonical_club_name("FC sao paulo", alias_map, normalized_alias_map=normalized_map),
            "First Stripped",
        )
        self.assertEqual(
            canonical_club_name("FC sao paulo U19", alias_map, normalized_alias_map=normalized_map),
            "",
        )

    def test_custom_mutable_alias_map_is_not_stale_cached(self):
        """Verify mutating a custom alias_map dict in place is immediately reflected by canonical_club_name and clean_career_transfers."""
        from scripts.alias_utils import canonical_club_name, clean_career_transfers

        custom_aliases = {"Fenerbahçe": "Club Alpha"}
        self.assertEqual(canonical_club_name("fenerbahce", custom_aliases), "Club Alpha")

        # Mutate the same dict object in place (identical id(custom_aliases))
        custom_aliases["Fenerbahçe"] = "Club Beta"
        self.assertEqual(canonical_club_name("fenerbahce", custom_aliases), "Club Beta")

        records = [
            {
                "from_club_name": "fenerbahce",
                "to_club_name": "Lyon",
                "transfer_date": "2022-07-01",
                "transfer_fee": 5000000,
                "transfer_type": "Transfer",
            }
        ]
        cleaned_first = clean_career_transfers(records, custom_aliases)
        self.assertEqual(cleaned_first[0]["from_club_name"], "Club Beta")

        custom_aliases["Fenerbahçe"] = "Club Gamma"
        cleaned_second = clean_career_transfers(records, custom_aliases)
        self.assertEqual(cleaned_second[0]["from_club_name"], "Club Gamma")

    def test_load_transfer_destination_caches_alias_config_and_invalidates(self):
        """Verify load_transfer_destination parses aliases_config.json once across days and invalidates on clear or file change."""
        import json
        from unittest import mock
        import fetch_daily
        from scripts.player_catalog_cache import clear_player_catalog_cache

        fetch_daily.clear_csv_loader_cache()
        clear_player_catalog_cache()
        try:
            orig_load_aliases = fetch_daily.load_aliases_config
            orig_json_load = json.load
            alias_load_calls = 0
            alias_json_parses = 0

            def counting_load_aliases(*args, **kwargs):
                nonlocal alias_load_calls
                alias_load_calls += 1
                return orig_load_aliases(*args, **kwargs)

            def counting_json_load(fp, *args, **kwargs):
                nonlocal alias_json_parses
                name = getattr(fp, "name", "")
                if isinstance(name, str) and name.endswith("aliases_config.json"):
                    alias_json_parses += 1
                return orig_json_load(fp, *args, **kwargs)

            with (
                mock.patch.object(
                    fetch_daily, "load_aliases_config", side_effect=counting_load_aliases
                ),
                mock.patch("json.load", side_effect=counting_json_load),
            ):
                for day in range(1, 21):
                    game_data, _ = fetch_daily.load_transfer_destination(day)
                    self.assertIsNotNone(game_data)

            self.assertEqual(alias_load_calls, 1)
            self.assertEqual(alias_json_parses, 1)

            # Clearing the CSV loader cache invalidates _CLUB_ALIAS_MAP_CACHE
            fetch_daily.clear_csv_loader_cache()
            self.assertEqual(len(fetch_daily._CLUB_ALIAS_MAP_CACHE), 0)

            # File-signature invalidation when aliases_config.json changes on disk
            with tempfile.TemporaryDirectory() as tmp_dir:
                cfg_path = os.path.join(tmp_dir, "aliases_config.json")
                with open(cfg_path, "w", encoding="utf-8") as f:
                    json.dump(
                        {
                            "version": 1,
                            "clubs": {
                                "groups": [
                                    {
                                        "display_name": "Club One",
                                        "aliases": ["Custom Alias"],
                                        "hidden": False,
                                    }
                                ],
                                "hidden_standalone": [],
                            },
                            "players": {"groups": [], "hidden": []},
                        },
                        f,
                    )

                with (
                    mock.patch.object(fetch_daily, "get_config_path", return_value=cfg_path),
                    mock.patch("scripts.alias_utils.get_config_path", return_value=cfg_path),
                ):
                    alias_map_1, norm_map_1 = fetch_daily._get_cached_club_alias_maps()
                    self.assertEqual(alias_map_1.get("Custom Alias"), "Club One")
                    self.assertEqual(norm_map_1.get("custom alias"), "Club One")

                    # Atomically replace config with updated alias target
                    tmp_cfg = cfg_path + ".tmp"
                    with open(tmp_cfg, "w", encoding="utf-8") as f:
                        json.dump(
                            {
                                "version": 1,
                                "clubs": {
                                    "groups": [
                                        {
                                            "display_name": "Club Two Updated",
                                            "aliases": ["Custom Alias"],
                                            "hidden": False,
                                        }
                                    ],
                                    "hidden_standalone": [],
                                },
                                "players": {"groups": [], "hidden": []},
                            },
                            f,
                        )
                    os.replace(tmp_cfg, cfg_path)

                    alias_map_2, norm_map_2 = fetch_daily._get_cached_club_alias_maps()
                    self.assertEqual(alias_map_2.get("Custom Alias"), "Club Two Updated")
                    self.assertEqual(norm_map_2.get("custom alias"), "Club Two Updated")
        finally:
            fetch_daily.clear_csv_loader_cache()
            clear_player_catalog_cache()

    def test_clean_career_transfers_collapses_non_adjacent_obligation_duplicate(self):
        """Stale obligation-to-buy duplicate (e.g. Tammy Abraham Roma->Beşiktaş) collapses without losing Aston Villa."""
        from scripts.alias_utils import clean_career_transfers

        tammy_raw = [
            {
                "from_club_name": "Chelsea",
                "to_club_name": "Roma",
                "transfer_date": "2021-08-17",
                "transfer_fee": 41000000.0,
                "transfer_type": "Transfer",
            },
            {
                "from_club_name": "Roma",
                "to_club_name": "Beşiktaş",
                "transfer_date": "2026-01-26",
                "transfer_fee": 15000000.0,
                "transfer_type": "",
            },
            {
                "from_club_name": "Beşiktaş",
                "to_club_name": "Aston Villa",
                "transfer_date": "2026-01-27",
                "transfer_fee": 21000000.0,
                "transfer_type": "",
            },
            {
                "from_club_name": "Roma",
                "to_club_name": "Beşiktaş",
                "transfer_date": "2026-07-01",
                "transfer_fee": 13000000.0,
                "transfer_type": "Transfer",
            },
        ]
        cleaned = clean_career_transfers(tammy_raw)
        self.assertEqual(
            [(r["from_club_name"], r["to_club_name"], r["transfer_date"]) for r in cleaned],
            [
                ("Chelsea", "Roma", "2021-08-17"),
                ("Roma", "Besiktas", "2026-01-26"),
                ("Besiktas", "Aston Villa", "2026-01-27"),
            ],
        )
        # Merged transfer_type from collapsed duplicate and kept max fee
        self.assertEqual(cleaned[1]["transfer_fee"], 15000000.0)
        self.assertEqual(cleaned[1]["transfer_type"], "Transfer")

        # Legitimate return to origin club before repeating (Alpha->Beta) is preserved
        legit_return = [
            {
                "from_club_name": "Club Alpha",
                "to_club_name": "Club Beta",
                "transfer_date": "2018-07-01",
                "transfer_fee": 5000000,
            },
            {
                "from_club_name": "Club Beta",
                "to_club_name": "Club Alpha",
                "transfer_date": "2020-07-01",
                "transfer_fee": 6000000,
            },
            {
                "from_club_name": "Club Alpha",
                "to_club_name": "Club Beta",
                "transfer_date": "2022-07-01",
                "transfer_fee": 7000000,
            },
        ]
        cleaned_legit = clean_career_transfers(legit_return)
        self.assertEqual(len(cleaned_legit), 3)

    def test_build_transfer_datasets_cutoff_and_deduplication_helpers(self):
        """Verify get_transfer_dataset_cutoff_date reads freshness_config.json and deduplicate_transfer_records collapses duplicates."""
        from build_transfer_datasets import (
            deduplicate_transfer_records,
            get_transfer_dataset_cutoff_date,
        )

        self.assertEqual(get_transfer_dataset_cutoff_date(), "2026-06-30")

        df_in = pd.DataFrame(
            [
                {
                    "player_id": 331726,
                    "transfer_date": "2021-08-17",
                    "from_club_name": "Chelsea",
                    "to_club_name": "Roma",
                    "transfer_fee": 41000000.0,
                    "transfer_type": "Transfer",
                },
                {
                    "player_id": 331726,
                    "transfer_date": "2026-01-26",
                    "from_club_name": "Roma",
                    "to_club_name": "Beşiktaş",
                    "transfer_fee": 15000000.0,
                    "transfer_type": "",
                },
                {
                    "player_id": 331726,
                    "transfer_date": "2026-01-27",
                    "from_club_name": "Beşiktaş",
                    "to_club_name": "Aston Villa",
                    "transfer_fee": 21000000.0,
                    "transfer_type": "",
                },
                {
                    "player_id": 331726,
                    "transfer_date": "2026-07-01",
                    "from_club_name": "Roma",
                    "to_club_name": "Beşiktaş",
                    "transfer_fee": 13000000.0,
                    "transfer_type": "Transfer",
                },
            ]
        )
        df_out = deduplicate_transfer_records(df_in)
        self.assertEqual(len(df_out), 3)
        self.assertNotIn("2026-07-01", df_out["transfer_date"].tolist())

    def test_transfer_csvs_and_league_packs_respect_cutoff_canonical_clubs_and_transfer_type(self):
        """Verify all transfer CSVs and 72 league-pack JSONs enforce <= 2026-06-30 cutoff, canonical clubs, and non-blank transfer_type."""
        import csv
        import glob
        import json
        from collections import defaultdict
        from build_transfer_datasets import get_transfer_dataset_cutoff_date

        cutoff = get_transfer_dataset_cutoff_date()
        csvs = (
            "daily_transfer_games.csv",
            "daily_nationality_transfer_games.csv",
            "daily_destination_games.csv",
        )
        by_key = defaultdict(lambda: {"from": set(), "to": set()})
        for path in csvs:
            with open(path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    dt = str(row.get("transfer_date") or "").strip()[:10]
                    self.assertLessEqual(
                        dt,
                        cutoff,
                        f"{path} has post-cutoff transfer_date {dt} > {cutoff} for {row.get('player_name')}",
                    )
                    pid = str(row.get("player_id") or "").strip()
                    fee = float(row.get("transfer_fee") or 0.0)
                    by_key[(pid, dt, fee)]["from"].add((row.get("from_club_name") or "").strip())
                    by_key[(pid, dt, fee)]["to"].add((row.get("to_club_name") or "").strip())

        for key, clubs in by_key.items():
            self.assertEqual(
                len(clubs["from"]), 1, f"from_club_name conflict for {key}: {clubs['from']}"
            )
            self.assertEqual(len(clubs["to"]), 1, f"to_club_name conflict for {key}: {clubs['to']}")

        # Verify daily_transfer_games.csv uses Real Madrid instead of RM
        df_club = pd.read_csv("daily_transfer_games.csv")
        self.assertNotIn("RM", set(df_club["from_club_name"].dropna().astype(str)))

        # Verify daily_destination_games.csv has no blank transfer_type and clean Day 105 Tammy Abraham
        df_dest = pd.read_csv("daily_destination_games.csv", keep_default_na=False)
        blank_tt = df_dest[df_dest["transfer_type"].str.strip() == ""]
        self.assertEqual(len(blank_tt), 0, f"Found {len(blank_tt)} blank transfer_type rows")

        day105, _ = load_transfer_destination(105)
        self.assertEqual(day105["player_name"], "Tammy Abraham")
        self.assertEqual(day105["transfers"][0]["to_club_name"], "Aston Villa")
        self.assertEqual(
            [(t["from_club_name"], t["to_club_name"]) for t in day105["transfers"]],
            [("Besiktas", "Aston Villa"), ("Roma", "Besiktas"), ("Chelsea", "Roma")],
        )

        # Verify all 72 league-pack transfer_destination JSON files respect cutoff and have no duplicate pairs
        pack_files = sorted(glob.glob("games/league-packs/*/transfer_destination/*.json"))
        self.assertEqual(len(pack_files), 72)
        for fp in pack_files:
            with open(fp, encoding="utf-8") as f:
                data = json.load(f)
            items = data if isinstance(data, list) else data.get("puzzles", [])
            for item in items:
                if not isinstance(item, dict):
                    continue
                p = item.get("data", item)
                trs = p.get("transfers") or []
                for tr in trs:
                    dt = str(tr.get("transfer_date") or "").strip()[:10]
                    self.assertLessEqual(dt, cutoff, f"{fp} has post-cutoff date {dt}")

    def test_verifier_flags_post_cutoff_and_non_adjacent_duplicates(self):
        """Verify PuzzleVerifier flags post-cutoff transfer dates and non-adjacent duplicate club pairs."""
        from unittest import mock

        verifier = PuzzleVerifier()
        verifier._cross_csv_transfer_clubs_checked = True
        bad_dest = {
            "player_id": 331726,
            "player_name": "Tammy Abraham",
            "transfers": [
                {
                    "from_club_name": "Roma",
                    "to_club_name": "Beşiktaş",
                    "transfer_date": "2026-07-01",
                    "transfer_fee": 13000000.0,
                },
                {
                    "from_club_name": "Beşiktaş",
                    "to_club_name": "Aston Villa",
                    "transfer_date": "2026-01-27",
                    "transfer_fee": 21000000.0,
                },
                {
                    "from_club_name": "Roma",
                    "to_club_name": "Beşiktaş",
                    "transfer_date": "2026-01-26",
                    "transfer_fee": 15000000.0,
                },
            ],
        }
        with mock.patch(
            "scripts.verify_daily_puzzles.load_transfer_destination", return_value=(bad_dest, None)
        ):
            verifier.audit_transfer_destination(999)
        msgs = [i["message"] for i in verifier.issues]
        self.assertTrue(any("exceeds dataset cutoff" in m for m in msgs), msgs)
        self.assertTrue(any("Duplicate (from_club, to_club) pair" in m for m in msgs), msgs)

    def test_transfer_csvs_have_no_flat_6m_clusters_fee_conflicts_or_theme_drift(self):
        """Verify repository transfer CSVs have zero flat €6M clusters, zero cross-CSV fee conflicts, and zero repeated-theme drift."""
        import csv
        from collections import defaultdict

        # 1. Zero >= 5 flat 6.0M clusters and zero 5-identical bottom-fee days in daily_transfer_games.csv
        by_day = defaultdict(list)
        with open("daily_transfer_games.csv", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                by_day[int(row["game_day"])].append(row)

        for day, rows in sorted(by_day.items()):
            fees = sorted(float(r["transfer_fee"]) for r in rows)
            flat_6m = sum(1 for fee in fees if abs(fee - 6_000_000.0) < 1e-6)
            self.assertLess(
                flat_6m,
                5,
                f"Day {day} ({rows[0]['selected_club']}) has {flat_6m}/10 flat €6.0M fees",
            )
            self.assertGreater(
                len(set(fees[:5])),
                1,
                f"Day {day} ({rows[0]['selected_club']}) has 5 identical lowest fees ({fees[:5]})",
            )

        # 2. Zero cross-CSV transfer_fee conflicts on (player_id, transfer_date[:10])
        fees_by_transfer = defaultdict(set)
        for path in (
            "daily_transfer_games.csv",
            "daily_nationality_transfer_games.csv",
            "daily_destination_games.csv",
        ):
            with open(path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    pid = str(row.get("player_id") or "").strip()
                    dt = str(row.get("transfer_date") or "").strip()[:10]
                    if pid and dt:
                        fees_by_transfer[(pid, dt)].add(round(float(row["transfer_fee"]), 2))

        fee_conflicts = {k: sorted(v) for k, v in fees_by_transfer.items() if len(v) > 1}
        self.assertEqual(fee_conflicts, {}, f"Found cross-CSV fee conflicts: {fee_conflicts}")

        # 3. Zero repeated-theme top-10 drift across club and nationality transfer CSVs
        for path, col in (
            ("daily_transfer_games.csv", "selected_club"),
            ("daily_nationality_transfer_games.csv", "selected_nationality"),
        ):
            theme_days = defaultdict(list)
            with open(path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    theme_days[(row[col].strip(), int(row["game_day"]))].append(row)
            sigs_by_theme = defaultdict(set)
            for (theme, _day), rows in theme_days.items():
                sig = tuple(
                    sorted(
                        (
                            str(r["player_id"]).strip(),
                            r["player_name"].strip(),
                            round(float(r["transfer_fee"]), 2),
                        )
                        for r in rows
                    )
                )
                sigs_by_theme[theme].add(sig)
            drifting = {t: len(s) for t, s in sigs_by_theme.items() if len(s) > 1}
            self.assertEqual(drifting, {}, f"Found repeated-theme drift in {path}: {drifting}")

    def test_verifier_flags_flat_fee_clusters_cross_csv_fee_mismatch_and_club_drift(self):
        """Verify PuzzleVerifier fails on synthetic flat €6M clusters, 5-identical Club Connect clues, cross-CSV fee mismatch, and repeated-theme drift."""
        from unittest import mock

        # 1. Flat €6.0M cluster in _validate_top_transfers_puzzle
        verifier = PuzzleVerifier()
        bad_top_transfers = {
            "mode": "club",
            "name": "Arsenal",
            "transfers": [
                {
                    "player_id": 1000 + i,
                    "player_name": f"Player {i}",
                    "from_club_name": "Chelsea",
                    "to_club_name": "Arsenal",
                    "transfer_fee": 6_000_000.0 if i < 5 else 10_000_000.0 + i * 1_000_000.0,
                    "transfer_date": "2023-07-01",
                }
                for i in range(10)
            ],
        }
        verifier._validate_top_transfers_puzzle(999, bad_top_transfers)
        msgs = [i["message"] for i in verifier.issues]
        self.assertTrue(any("flat €6,000,000 fee cluster" in m for m in msgs), msgs)

        # 2. Five identical fees in audit_club_connect
        verifier_cc = PuzzleVerifier()
        bad_cc = {
            "club": "Arsenal",
            "accepted_clubs": ["Arsenal"],
            "players": [
                {
                    "player_name": f"Player {i}",
                    "from_club_name": "Chelsea",
                    "transfer_fee": 6_000_000.0,
                }
                for i in range(5)
            ],
        }
        with mock.patch(
            "scripts.verify_daily_puzzles.load_club_connect", return_value=(bad_cc, None)
        ):
            verifier_cc.audit_club_connect(999)
        cc_msgs = [i["message"] for i in verifier_cc.issues]
        self.assertTrue(any("5 identical transfer fees" in m for m in cc_msgs), cc_msgs)

        # 3. Cross-CSV fee conflict on (player_id, transfer_date[:10])
        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_a = os.path.join(tmp_dir, "daily_transfer_games.csv")
            csv_b = os.path.join(tmp_dir, "daily_destination_games.csv")
            with open(csv_a, "w", encoding="utf-8") as f:
                f.write(
                    "game_day,selected_club,player_id,player_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                    "1,Stade Reims,683895,Emmanuel Agbadou,KAS Eupen,Stade Reims,6000000.0,2022-07-01\n"
                )
            with open(csv_b, "w", encoding="utf-8") as f:
                f.write(
                    "game_day,player_id,player_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                    "286,683895,Emmanuel Agbadou,KAS Eupen,Stade Reims,2600000.0,2022-07-01\n"
                )
            verifier_x = PuzzleVerifier()
            conflicts = verifier_x.audit_cross_csv_transfer_club_names((csv_a, csv_b))
            self.assertGreaterEqual(conflicts, 1)
            x_msgs = [i["message"] for i in verifier_x.issues]
            self.assertTrue(any("Cross-CSV transfer_fee conflict" in m for m in x_msgs), x_msgs)

            # 4. Repeated-club and repeated-nationality drift in audit_all_transfer_csv_days
            club_csv = os.path.join(tmp_dir, "club_drift.csv")
            nat_csv = os.path.join(tmp_dir, "nat_drift.csv")
            with open(club_csv, "w", encoding="utf-8") as f:
                f.write(
                    "game_day,selected_club,player_id,player_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                    "1,Salzburg,101,Player A,Basel,Salzburg,12000000.0,2022-07-01\n"
                    "2,Salzburg,102,Player B,Liverpool,Salzburg,11800000.0,2024-08-22\n"
                )
            with open(nat_csv, "w", encoding="utf-8") as f:
                f.write(
                    "game_day,selected_nationality,player_id,player_name,nationality_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                    "1,Turkey,201,Player C,Turkey,Benfica,Fenerbahçe,22500000.0,2025-09-01\n"
                    "2,Turkey,202,Player D,Turkey,Feyenoord,Benfica,29700000.0,2023-07-01\n"
                )
            verifier_d = PuzzleVerifier()
            verifier_d.audit_all_transfer_csv_days(
                club_csv_path=club_csv,
                nationality_csv_path=nat_csv,
            )
            d_msgs = [i["message"] for i in verifier_d.issues]
            self.assertTrue(any("Repeated club 'Salzburg'" in m for m in d_msgs), d_msgs)
            self.assertTrue(any("Repeated nationality 'Turkey'" in m for m in d_msgs), d_msgs)


if __name__ == "__main__":
    unittest.main()
