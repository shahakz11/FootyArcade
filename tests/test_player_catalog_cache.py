"""
tests/test_player_catalog_cache.py

Unit tests for scripts/player_catalog_cache.py and the default taxonomy index
fast path in scripts/nationality_utils.py.
"""

import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts import nationality_utils
from scripts import player_catalog_cache


def _write_json(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)


class TestPlayerCatalogCache(unittest.TestCase):
    def setUp(self):
        player_catalog_cache.clear_player_catalog_cache()

    def tearDown(self):
        player_catalog_cache.clear_player_catalog_cache()

    def test_raw_and_canonical_cache_reuse_and_invalidation(self):
        sample_players = [
            {
                "Name": "Alpha\u200e Player",
                "Nationality": "Türkiye",
                "Position": "Forward",
                "MarketValue": 10000000,
                "player_id": 101,
            },
            {
                "Name": "Beta Player",
                "Nationality": "Korea, South",
                "Position": "Midfielder",
                "MarketValue": 25000000,
                "player_id": 202,
            },
        ]
        empty_alias_cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            _write_json(ap_path, sample_players)

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                raw_first = player_catalog_cache.load_raw_all_players(ap_path)
                raw_second = player_catalog_cache.load_raw_all_players(ap_path)
                self.assertIs(raw_first, raw_second)
                self.assertEqual(mock_json_load.call_count, 1)

            with mock.patch(
                "scripts.player_catalog_cache.filter_and_canonicalize_players",
                wraps=player_catalog_cache.filter_and_canonicalize_players,
            ) as mock_canon:
                canon_first = player_catalog_cache.load_canonical_all_players(
                    ap_path, alias_config=empty_alias_cfg
                )
                canon_second = player_catalog_cache.load_canonical_all_players(
                    ap_path, alias_config=empty_alias_cfg
                )
                sorted_first = player_catalog_cache.load_sorted_canonical_all_players(
                    ap_path, alias_config=empty_alias_cfg
                )
                sorted_second = player_catalog_cache.load_sorted_canonical_all_players(
                    ap_path, alias_config=empty_alias_cfg
                )
                self.assertIs(canon_first, canon_second)
                self.assertIs(sorted_first, sorted_second)
                self.assertEqual(mock_canon.call_count, 1)
                self.assertEqual(
                    [p["Name"] for p in sorted_first],
                    ["Beta Player", "Alpha\u200e Player"],
                )

            # Modify file on disk (different size & mtime_ns) and confirm automatic invalidation
            updated_players = sample_players + [
                {
                    "Name": "Gamma Player",
                    "Nationality": "England",
                    "Position": "Defender",
                    "MarketValue": 50000000,
                    "player_id": 303,
                }
            ]
            _write_json(ap_path, updated_players)
            st = os.stat(ap_path)
            os.utime(ap_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

            raw_third = player_catalog_cache.load_raw_all_players(ap_path)
            canon_third = player_catalog_cache.load_canonical_all_players(
                ap_path, alias_config=empty_alias_cfg
            )
            sorted_third = player_catalog_cache.load_sorted_canonical_all_players(
                ap_path, alias_config=empty_alias_cfg
            )
            self.assertEqual(len(raw_third), 3)
            self.assertEqual(len(canon_third), 3)
            self.assertEqual(sorted_third[0]["Name"], "Gamma Player")

    def test_raw_and_canonical_views_are_isolated_and_unmutated(self):
        raw_payload = [
            {
                "Name": "Duplicate Player",
                "Nationality": "Türkiye",
                "Position": "Forward",
                "MarketValue": 5000000,
                "player_id": 501,
            },
            {
                "Name": "Duplicate Player",
                "Nationality": "Turkey",
                "Position": "Forward",
                "MarketValue": 9000000,
                "player_id": 501,
            },
            {
                "Name": "Hidden\u200b Star",
                "Nationality": "Cote d'Ivoire",
                "Position": "Midfielder",
                "MarketValue": 12000000,
                "player_id": 502,
            },
        ]
        alias_cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": ["Hidden\u200b Star"]},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            _write_json(ap_path, raw_payload)

            raw_view = player_catalog_cache.load_raw_all_players(ap_path)
            canon_view = player_catalog_cache.load_canonical_all_players(
                ap_path, alias_config=alias_cfg
            )

            # Raw view preserves uncanonicalized nationality, duplicate IDs, and hidden/invisible entries
            self.assertEqual(len(raw_view), 3)
            self.assertEqual(raw_view[0]["Nationality"], "Türkiye")
            self.assertIn("\u200b", raw_view[2]["Name"])

            # Canonical view deduplicates, normalizes nationality, and filters hidden players
            self.assertEqual(len(canon_view), 1)
            self.assertEqual(canon_view[0]["Name"], "Duplicate Player")
            self.assertEqual(canon_view[0]["Nationality"], "Turkey")
            self.assertEqual(canon_view[0]["MarketValue"], 9000000)

            # Callers copying cached dicts (like build_this_and_that_datasets.load_player_whitelists)
            # must not mutate the shared cache entries
            import build_this_and_that_datasets as tat

            by_name, by_id = tat.load_player_whitelists(path=ap_path)
            by_name["Duplicate Player"]["Nationality"] = "MUTATED"
            self.assertEqual(
                player_catalog_cache.load_canonical_all_players(ap_path)[0]["Nationality"],
                "Turkey",
            )
            self.assertIn("501", by_id)

    def test_alias_config_file_change_invalidates_canonical_cache(self):
        sample_players = [
            {
                "Name": "Alias Target",
                "Nationality": "England",
                "Position": "Forward",
                "MarketValue": 1000000,
                "player_id": 777,
            }
        ]
        cfg_v1 = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }
        cfg_v2 = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": ["Alias Target"]},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, sample_players)
            _write_json(cfg_path, cfg_v1)

            first = player_catalog_cache.load_canonical_all_players(ap_path, root_dir=tmp_dir)
            self.assertEqual(len(first), 1)

            _write_json(cfg_path, cfg_v2)
            st = os.stat(cfg_path)
            os.utime(cfg_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

            second = player_catalog_cache.load_canonical_all_players(ap_path, root_dir=tmp_dir)
            self.assertEqual(len(second), 0)

    def test_nationality_default_index_avoids_abspath_and_custom_root_invalidates(self):
        # Warm up default index
        self.assertEqual(nationality_utils.normalize_nationality("Türkiye"), "Turkey")

        with mock.patch("scripts.nationality_utils.os.path.abspath") as mock_abspath:
            for _ in range(100):
                self.assertEqual(nationality_utils.normalize_nationality("England"), "England")
                self.assertEqual(
                    nationality_utils.normalize_nationality("Korea, South"), "South Korea"
                )
            mock_abspath.assert_not_called()

        # Custom root_dir loads from that exact directory and invalidates on file modification
        tax_v1 = {
            "nations": [
                {
                    "iso_code": "AA",
                    "fifa_code": "AAA",
                    "canonical_name": "AlphaLand",
                    "demonym": "Alphan",
                    "flag_emoji": "🏳️",
                    "aliases": ["Alpha Old"],
                }
            ]
        }
        tax_v2 = {
            "nations": [
                {
                    "iso_code": "AA",
                    "fifa_code": "AAA",
                    "canonical_name": "AlphaLand",
                    "demonym": "Alphan",
                    "flag_emoji": "🏳️",
                    "aliases": ["Alpha Old", "Alpha New"],
                }
            ]
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            tax_path = os.path.join(tmp_dir, "data", "nationality_taxonomy.json")
            _write_json(tax_path, tax_v1)

            self.assertEqual(
                nationality_utils.normalize_nationality("Alpha Old", root_dir=tmp_dir),
                "AlphaLand",
            )
            self.assertEqual(
                nationality_utils.normalize_nationality("Alpha New", root_dir=tmp_dir),
                "Alpha New",
            )

            _write_json(tax_path, tax_v2)
            st = os.stat(tax_path)
            os.utime(tax_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

            self.assertEqual(
                nationality_utils.normalize_nationality("Alpha New", root_dir=tmp_dir),
                "AlphaLand",
            )


if __name__ == "__main__":
    unittest.main()
