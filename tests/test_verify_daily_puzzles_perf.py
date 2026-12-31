"""
tests/test_verify_daily_puzzles_perf.py

Regression tests ensuring PuzzleVerifier consolidates full-catalog player scans
into a single shared index, runs audit_master_entities in one pass over
self.all_players while catching every error class, and skips redundant
fetch_daily catalog index building and rarity encoding during verification.
"""

import csv
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily
from scripts import player_catalog_cache
from scripts import verify_daily_puzzles as vdp


def _write_json(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)


class TestVerifyDailyPuzzlesPerf(unittest.TestCase):
    def setUp(self):
        player_catalog_cache.clear_player_catalog_cache()

    def tearDown(self):
        player_catalog_cache.clear_player_catalog_cache()

    def test_verifier_reuses_shared_index_without_redundant_scans_or_normalize_nationality(self):
        self.assertFalse(
            hasattr(vdp, "_build_master_player_set"),
            "_build_master_player_set should be removed in favor of shared verifier player indexes",
        )

        # Synthetic catalog with many players sharing only 2 unique nationalities
        sample_players = [
            {
                "Name": f"Player {i}",
                "Nationality": "England" if i % 2 == 0 else "Spain",
                "Position": "Midfield",
                "MarketValue": 1000000 + i,
                "player_id": 10000 + i,
                "Aliases": [f"Alias {i}"],
            }
            for i in range(40)
        ]
        sample_clubs = [{"name": "Arsenal", "club_id": 11, "aliases": []}]

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            ac_path = os.path.join(tmp_dir, "all_clubs.json")
            tax_path = os.path.join(tmp_dir, "data", "nationality_taxonomy.json")
            _write_json(ap_path, sample_players)
            _write_json(ac_path, sample_clubs)
            _write_json(
                tax_path,
                {
                    "nations": [
                        {
                            "iso_code": "GB-ENG",
                            "fifa_code": "ENG",
                            "canonical_name": "England",
                            "demonym": "English",
                            "flag_emoji": "🏴",
                            "aliases": [],
                        },
                        {
                            "iso_code": "ES",
                            "fifa_code": "ESP",
                            "canonical_name": "Spain",
                            "demonym": "Spanish",
                            "flag_emoji": "🇪🇸",
                            "aliases": [],
                        },
                    ]
                },
            )

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                with (
                    mock.patch(
                        "scripts.player_catalog_cache.normalize_nationality",
                        wraps=player_catalog_cache.normalize_nationality,
                    ) as mock_cache_norm_nat,
                    mock.patch(
                        "scripts.verify_daily_puzzles.normalize_nationality",
                        wraps=vdp.normalize_nationality,
                    ) as mock_vdp_norm_nat,
                    mock.patch(
                        "scripts.verify_daily_puzzles.load_raw_all_players",
                        wraps=vdp.load_raw_all_players,
                    ) as mock_vdp_load_raw,
                ):
                    verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
                    # Only 2 unique nationalities normalized during single-pass index build
                    self.assertEqual(mock_cache_norm_nat.call_count, 2)
                    self.assertIn("player 0", verifier.player_set)
                    self.assertIn("alias 39", verifier.player_set)
                    self.assertEqual(verifier.raw_nationalities, frozenset({"England", "Spain"}))

                    mock_vdp_norm_nat.reset_mock()
                    mock_vdp_load_raw.reset_mock()

                    # _get_player_id_nationality_map must reuse shared pid_to_nationality
                    pid_nat = verifier._get_player_id_nationality_map()
                    self.assertEqual(pid_nat["10000"], "England")
                    self.assertEqual(pid_nat["10001"], "Spain")
                    self.assertEqual(mock_vdp_norm_nat.call_count, 0)

                    # _get_passport_fc_career_index must reuse shared homonyms & pid_to_nationality
                    with mock.patch(
                        "build_passport_fc_datasets.load_offline_career_club_index",
                        return_value=({}, {}),
                    ):
                        _, _, homonyms, p2n = verifier._get_passport_fc_career_index()
                    self.assertEqual(homonyms[("player 0", "England")], frozenset({"10000"}))
                    self.assertIs(p2n, pid_nat)
                    self.assertEqual(mock_vdp_norm_nat.call_count, 0)

                    # verify_nationality_taxonomy must iterate verifier.raw_nationalities (2 items),
                    # not rescan all_players.json via load_raw_all_players
                    tax_errors = vdp.verify_nationality_taxonomy(
                        root_dir=tmp_dir, verifier=verifier
                    )
                    self.assertEqual(tax_errors, [])
                    self.assertEqual(mock_vdp_load_raw.call_count, 0)
                    self.assertLessEqual(mock_vdp_norm_nat.call_count, 2)

                    # audit_master_entities must not call normalize_nationality per record
                    mock_vdp_norm_nat.reset_mock()
                    with mock.patch.object(
                        verifier, "_get_entity_senior_clubs_map", return_value={}
                    ):
                        verifier.audit_master_entities()
                    self.assertEqual(mock_vdp_norm_nat.call_count, 0)
            finally:
                os.chdir(orig_cwd)

    def test_audit_top_transfers_passes_players_by_id_and_skips_fetch_daily_catalog_index(self):
        verifier = vdp.PuzzleVerifier.__new__(vdp.PuzzleVerifier)
        verifier.players_by_id = {
            "433177": {"Name": "Bukayo Saka", "Nationality": "England", "player_id": 433177}
        }
        verifier._cross_csv_transfer_clubs_checked = True
        verifier._all_transfer_csv_days_checked = True
        verifier.issues = []

        sample_row = {
            "game_day": "1",
            "selected_club": "Arsenal",
            "player_id": "433177",
            "player_name": "Bukayo Saka",
            "nationality_name": "",
            "from_club_name": "Arsenal U21",
            "to_club_name": "Arsenal",
            "transfer_fee": "0",
            "transfer_date": "2019-07-01",
        }
        fake_csv_index = {"rows_by_day": {1: [sample_row]}}

        with (
            mock.patch.object(fetch_daily, "_get_csv_row_index", return_value=fake_csv_index),
            mock.patch.object(
                fetch_daily,
                "_get_player_catalog_index",
                side_effect=AssertionError("_get_player_catalog_index must not be called"),
            ),
            mock.patch.object(
                vdp, "load_top_transfers", wraps=fetch_daily.load_top_transfers
            ) as mock_load_tt,
            mock.patch.object(
                verifier, "_validate_top_transfers_puzzle", return_value=(None, "", {})
            ) as mock_validate,
        ):
            verifier.audit_top_transfers(1)

        mock_load_tt.assert_called_once_with(1, players_by_id=verifier.players_by_id)
        validated_game = mock_validate.call_args[0][1]
        self.assertEqual(validated_game["transfers"][0]["nationality"], "England")

    def test_audit_player_chain_skips_rarity_while_default_loader_populates_rarity_weights(self):
        sample_row = {
            "game_day": "1",
            "target_player": "Bukayo Saka",
            "target_player_id": "433177",
            "target_nationality": "England",
            "target_position": "Attack",
            "total_steps": "1",
            "step_number": "1",
            "new_constraint": "Played for Arsenal",
            "club": "Arsenal",
            "active_constraints": json.dumps(["Played for Arsenal"]),
            "active_clubs": json.dumps(["Arsenal"]),
            "valid_players": json.dumps(["Bukayo Saka", "Declan Rice"]),
            "valid_player_ids": json.dumps([433177, 357662]),
        }
        fake_csv_index = {"rows_by_day": {1: [sample_row]}}

        # 1. Default load_player_chain(1) still computes and populates rarity_weights
        with (
            mock.patch.object(fetch_daily, "_get_csv_row_index", return_value=fake_csv_index),
            mock.patch.object(
                fetch_daily,
                "_get_player_market_value_map",
                return_value={"bukayo saka": 140000000, "declan rice": 120000000},
            ),
            mock.patch.object(
                fetch_daily,
                "encode_rarity_weights",
                wraps=fetch_daily.encode_rarity_weights,
            ) as mock_encode,
        ):
            default_game, _ = fetch_daily.load_player_chain(1)
            self.assertEqual(mock_encode.call_count, 1)
            self.assertIn("rarity_weights", default_game["steps"][0])

        # 2. audit_player_chain calls load_player_chain(..., include_rarity=False)
        #    and skips both _get_player_market_value_map and encode_rarity_weights
        verifier = vdp.PuzzleVerifier.__new__(vdp.PuzzleVerifier)
        verifier.issues = []
        verifier.canonical_nationalities = {"England"}
        verifier._override_ledger_index = set()
        verifier._override_ledger_path = None
        verifier.ensure_player_exists = mock.Mock()
        verifier.verify_player_id_in_catalog = mock.Mock(return_value=True)
        verifier.ensure_club_exists = mock.Mock()
        verifier._get_career_db_entities = mock.Mock(return_value=({}, {}, {}))

        with (
            mock.patch.object(fetch_daily, "_get_csv_row_index", return_value=fake_csv_index),
            mock.patch.object(
                fetch_daily,
                "_get_player_market_value_map",
                side_effect=AssertionError("_get_player_market_value_map must not be called"),
            ),
            mock.patch.object(
                fetch_daily,
                "encode_rarity_weights",
                side_effect=AssertionError("encode_rarity_weights must not be called"),
            ),
            mock.patch.object(
                vdp, "load_player_chain", wraps=fetch_daily.load_player_chain
            ) as mock_load_pc,
        ):
            verifier.audit_player_chain(1)

        mock_load_pc.assert_called_once_with(1, include_rarity=False)

    def test_audit_master_entities_catches_all_error_classes_in_single_pass(self):
        # Build >= 1000 players so the CSV ID cross-check branch also runs in the same pass
        corrupt_players = [
            # 1. Invisible Unicode
            {
                "Name": "Nemanja\u200e Vidic",
                "Nationality": "Serbia",
                "Position": "Defender",
                "MarketValue": 1000000,
                "player_id": 1001,
            },
            # 2. Double spaces
            {
                "Name": "Double  Space",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 1000000,
                "player_id": 1002,
            },
            # 3. Raw compound Transfermarkt position
            {
                "Name": "Compound Pos",
                "Nationality": "Spain",
                "Position": "Attack - Centre-Forward",
                "MarketValue": 1000000,
                "player_id": 1003,
            },
            # 4. Duplicate canonical player_id
            {
                "Name": "Dup Id One",
                "Nationality": "France",
                "Position": "Defender",
                "MarketValue": 1000000,
                "player_id": 1004,
            },
            {
                "Name": "Dup Id Two",
                "Nationality": "France",
                "Position": "Midfield",
                "MarketValue": 1000000,
                "player_id": 1004,
            },
            # 5. Custom-vs-numeric collision
            {
                "Name": "Neymar",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 50000000,
                "player_id": 68290,
            },
            {
                "Name": "Neymar",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 1000000,
                "player_id": "custom:player:neymar-brazil",
            },
            # 6. Fuzzy legend collision (token-reordered sharing >=2 senior clubs)
            {
                "Name": "Roberto Baggio",
                "Nationality": "Italy",
                "Position": "Attack",
                "MarketValue": 20000000,
                "player_id": 4153,
            },
            {
                "Name": "Baggio Roberto",
                "Nationality": "Italy",
                "Position": "Attack",
                "MarketValue": 1000000,
                "player_id": "custom:player:baggio-roberto",
            },
            # 7. Cloned high-tier MarketValue (>= 5M) + 8. Missing disambiguator
            {
                "Name": "Gabriel Silva",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 12000000,
                "player_id": 2001,
            },
            {
                "Name": "Gabriel Silva",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 12000000,
                "player_id": 2002,
            },
        ]
        # Pad to 1000 records so CSV ID cross-check executes
        for i in range(1000 - len(corrupt_players)):
            corrupt_players.append(
                {
                    "Name": f"Filler Player {i}",
                    "Nationality": "England",
                    "Position": "Midfield",
                    "MarketValue": 500000,
                    "player_id": 50000 + i,
                }
            )

        clubs_by_pid = {
            "4153": {"Juventus", "AC Milan"},
            "custom:player:baggio-roberto": {"Juventus", "AC Milan"},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            scorers_csv = os.path.join(tmp_dir, "daily_scorers_games.csv")
            with open(scorers_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=["game_day", "player_id", "player_name"])
                w.writeheader()
                w.writerow(
                    {
                        "game_day": "1",
                        "player_id": "999999999",
                        "player_name": "Missing Csv Player",
                    }
                )

            with (
                mock.patch(
                    "scripts.verify_daily_puzzles.load_master_entities",
                    return_value=([], corrupt_players, set(), set()),
                ),
                mock.patch.object(vdp, "PROJECT_ROOT", tmp_dir),
            ):
                verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
                with (
                    mock.patch.object(
                        verifier, "_get_entity_senior_clubs_map", return_value=clubs_by_pid
                    ),
                    mock.patch.object(verifier, "_get_shard_player_ids", return_value=frozenset()),
                ):
                    verifier.audit_master_entities()

            err_msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("invisible Unicode" in m and "Nemanja" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any("consecutive whitespace" in m and "Double  Space" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(any("raw compound Position string" in m for m in err_msgs), err_msgs)
            self.assertTrue(
                any("duplicate canonical player_id=1004" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any(
                    "custom player_id 'custom:player:neymar-brazil' collides" in m for m in err_msgs
                ),
                err_msgs,
            )
            self.assertTrue(
                any("fuzzy (token-reordered) legend collision" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any("cloned high-tier MarketValue" in m and "Gabriel Silva" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any(
                    "missing non-empty Disambiguator" in m and "Gabriel Silva" in m
                    for m in err_msgs
                ),
                err_msgs,
            )
            self.assertTrue(
                any("daily_scorers_games.csv (day 1): player_id=999999999" in m for m in err_msgs),
                err_msgs,
            )

    def test_unified_player_and_club_snapshots_avoid_redundant_full_catalog_scans(self):
        import more_or_less_generator as mol

        sample_players = [
            {
                "Name": f"Player {i}",
                "Nationality": "England" if i % 2 == 0 else "Spain",
                "Position": "Midfield",
                "MarketValue": 1000000 + i,
                "player_id": 20000 + i,
                "Aliases": [f"Alias {i}"],
            }
            for i in range(25)
        ]
        sample_clubs = [
            {"name": "Arsenal", "club_id": 11, "aliases": ["The Gunners"]},
            {"name": "Chelsea", "club_id": 631, "aliases": []},
        ]
        empty_cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            ac_path = os.path.join(tmp_dir, "all_clubs.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, sample_players)
            _write_json(ac_path, sample_clubs)
            _write_json(cfg_path, empty_cfg)

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                with (
                    mock.patch(
                        "scripts.player_catalog_cache.json.load",
                        wraps=json.load,
                    ) as mock_json_load,
                    mock.patch(
                        "scripts.player_catalog_cache.build_verifier_player_indexes",
                        wraps=player_catalog_cache.build_verifier_player_indexes,
                    ) as mock_verifier_build,
                    mock.patch(
                        "scripts.player_catalog_cache._build_canonical_players",
                        wraps=player_catalog_cache._build_canonical_players,
                    ) as mock_canonical_build,
                    mock.patch(
                        "scripts.player_catalog_cache._build_resolver_preindexed",
                        wraps=player_catalog_cache._build_resolver_preindexed,
                    ) as mock_resolver_build,
                    mock.patch(
                        "scripts.player_catalog_cache._build_player_pids_by_norm_name",
                        wraps=player_catalog_cache._build_player_pids_by_norm_name,
                    ) as mock_pids_build,
                    mock.patch(
                        "scripts.player_catalog_cache.filter_and_canonicalize_clubs",
                        wraps=player_catalog_cache.filter_and_canonicalize_clubs,
                    ) as mock_club_scan,
                ):
                    verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
                    # PuzzleVerifier.__init__ must materialize ONLY verifier_player_indexes
                    self.assertEqual(mock_verifier_build.call_count, 1)
                    self.assertEqual(mock_canonical_build.call_count, 0)
                    self.assertEqual(mock_resolver_build.call_count, 0)
                    self.assertEqual(mock_pids_build.call_count, 0)

                    canon_idx = player_catalog_cache.load_canonical_player_indexes(
                        ap_path, root_dir=tmp_dir
                    )
                    resolver = player_catalog_cache.load_cached_player_resolver(
                        path=ap_path, root_dir=tmp_dir
                    )
                    mol_pids = mol._load_all_players_pids_by_name(ap_path)
                    by_norm, _ = fetch_daily._get_club_catalog_index()

                    # all_players.json, all_clubs.json, and aliases_config.json parsed once each
                    self.assertEqual(mock_json_load.call_count, 3)
                    self.assertEqual(mock_verifier_build.call_count, 1)
                    self.assertEqual(mock_canonical_build.call_count, 1)
                    self.assertEqual(mock_resolver_build.call_count, 1)
                    self.assertEqual(mock_pids_build.call_count, 1)
                    self.assertEqual(
                        mock_club_scan.call_count,
                        1,
                        f"Expected 1 full scan over all_clubs.json, got {mock_club_scan.call_count}",
                    )
                    self.assertIn("player 0", verifier.player_set)
                    self.assertIn("Player 0", canon_idx["tat"][0])
                    self.assertEqual(resolver.canonical_name_for_id(20000), "Player 0")
                    self.assertEqual(mol_pids["player 0"], frozenset({"20000"}))
                    self.assertEqual(by_norm["the gunners"]["club_id"], 11)
            finally:
                os.chdir(orig_cwd)


if __name__ == "__main__":
    unittest.main()
