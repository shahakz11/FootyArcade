"""
tests/test_player_catalog_cache.py

Unit tests for scripts/player_catalog_cache.py and the default taxonomy index
fast path in scripts/nationality_utils.py.
"""

import json
import os
import pickle
import shutil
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

    def test_career_db_cache_reuse_invalidation_eviction_and_clear(self):
        payload_v1 = (
            {"1": {"Arsenal"}},
            {"1": {"nationality": "England"}},
            {"Arsenal": {"1"}},
            {"1": "Player One"},
            {"1": {"Arsenal"}},
        )
        payload_v2 = (
            {"1": {"Chelsea"}, "2": {"Arsenal"}},
            {"1": {"nationality": "England"}},
            {"Chelsea": {"1"}},
            {"1": "Player One"},
            {"1": {"Chelsea"}},
        )

        with tempfile.TemporaryDirectory() as tmp_dir:
            pkl_path = os.path.join(tmp_dir, ".player_career_db.pkl")
            with open(pkl_path, "wb") as f:
                pickle.dump(payload_v1, f)

            with mock.patch(
                "scripts.player_catalog_cache.pickle.load", wraps=pickle.load
            ) as mock_pickle_load:
                first = player_catalog_cache.load_career_db_cached(pkl_path)
                second = player_catalog_cache.load_career_db_cached(pkl_path)
                self.assertIs(first, second)
                self.assertEqual(first, payload_v1)
                self.assertEqual(mock_pickle_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._CAREER_DB_CACHE), 1)

                # Rewrite with different size and mtime_ns -> invalidates & evicts stale entry
                with open(pkl_path, "wb") as f:
                    pickle.dump(payload_v2, f)
                st = os.stat(pkl_path)
                os.utime(pkl_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                third = player_catalog_cache.load_career_db_cached(pkl_path)
                self.assertEqual(third, payload_v2)
                self.assertEqual(mock_pickle_load.call_count, 2)
                self.assertEqual(len(player_catalog_cache._CAREER_DB_CACHE), 1)

                # Clear cache -> next load re-reads from disk
                player_catalog_cache.clear_player_catalog_cache()
                self.assertEqual(len(player_catalog_cache._CAREER_DB_CACHE), 0)
                fourth = player_catalog_cache.load_career_db_cached(pkl_path)
                self.assertEqual(fourth, payload_v2)
                self.assertEqual(mock_pickle_load.call_count, 3)

    def test_json_cache_reuse_invalidation_eviction_null_and_clear(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            json_path = os.path.join(tmp_dir, "registry.json")
            _write_json(json_path, {"version": 1, "items": ["a"]})

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                first = player_catalog_cache.load_json_cached(json_path)
                second = player_catalog_cache.load_json_cached(json_path)
                self.assertIs(first, second)
                self.assertEqual(mock_json_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._JSON_CACHE), 1)

                # Modify file -> invalidates and evicts old entry for same path
                _write_json(json_path, {"version": 2, "items": ["a", "b"]})
                st = os.stat(json_path)
                os.utime(json_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                third = player_catalog_cache.load_json_cached(json_path)
                self.assertEqual(third["version"], 2)
                self.assertEqual(mock_json_load.call_count, 2)
                self.assertEqual(len(player_catalog_cache._JSON_CACHE), 1)

                # JSON null payload is cached properly without re-parsing
                null_path = os.path.join(tmp_dir, "null.json")
                _write_json(null_path, None)
                self.assertIsNone(player_catalog_cache.load_json_cached(null_path))
                self.assertIsNone(player_catalog_cache.load_json_cached(null_path))
                self.assertEqual(mock_json_load.call_count, 3)

                player_catalog_cache.clear_player_catalog_cache()
                self.assertEqual(len(player_catalog_cache._JSON_CACHE), 0)

    def test_load_aliases_config_uses_cache_and_separate_alias_does_not_mutate_cache(self):
        from scripts import alias_utils

        cfg_v1 = {
            "version": 1,
            "clubs": {
                "groups": [{"display_name": "Club A", "aliases": ["Alias 1"]}],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }
        with tempfile.TemporaryDirectory() as tmp_dir:
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(cfg_path, cfg_v1)

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                first = alias_utils.load_aliases_config(tmp_dir)
                second = alias_utils.load_aliases_config(tmp_dir)
                self.assertIs(first, second)
                self.assertEqual(mock_json_load.call_count, 1)

            # separate_alias must deepcopy before mutating and evict cache on save
            ok, _msg, _updated = alias_utils.separate_alias(
                "clubs", "Club A", "Alias 1", root_dir=tmp_dir
            )
            self.assertTrue(ok)
            reloaded = alias_utils.load_aliases_config(tmp_dir)
            self.assertEqual(len(reloaded["clubs"]["groups"]), 2)
            self.assertEqual(reloaded["clubs"]["groups"][0]["aliases"], [])

    def test_canonical_player_indexes_shared_across_builders_and_invalidation(self):
        import build_anyone_but_datasets as ab
        import build_this_and_that_datasets as tat

        sample_players = [
            {
                "Name": "Alpha Player",
                "Nationality": "Türkiye",
                "Position": "Forward",
                "MarketValue": 15000000,
                "player_id": 1001,
                "Aliases": ["Alpha Alias"],
            },
            {
                "Name": "Beta Player",
                "Nationality": "Korea, South",
                "Position": "Midfielder",
                "MarketValue": 30000000,
                "player_id": 1002,
            },
        ]
        empty_cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, sample_players)
            _write_json(cfg_path, empty_cfg)

            with mock.patch(
                "scripts.player_catalog_cache.load_sorted_canonical_all_players",
                wraps=player_catalog_cache.load_sorted_canonical_all_players,
            ) as mock_sorted:
                tat_by_name, tat_by_id = tat.load_player_whitelists(path=ap_path)
                ab_players, ab_by_id, ab_by_norm_nat = ab.load_player_whitelist_with_lookups(
                    whitelist_file=ap_path
                )
                fd_by_name_nat, fd_by_name, fd_by_id = (
                    player_catalog_cache.load_canonical_player_indexes(path=ap_path)["fetch_daily"]
                )

                # Single full-catalog index build serves all three views
                self.assertEqual(mock_sorted.call_count, 1)
                self.assertEqual(len(player_catalog_cache._CANONICAL_INDEX_CACHE), 1)

            expected_alpha = {
                "name": "Alpha Player",
                "nationality": "Turkey",
                "position": "Forward",
                "market_value": 15000000.0,
                "peak_market_value": 0.0,
                "player_id": 1001,
            }
            expected_beta = {
                "name": "Beta Player",
                "nationality": "South Korea",
                "position": "Midfielder",
                "market_value": 30000000.0,
                "peak_market_value": 0.0,
                "player_id": 1002,
            }
            self.assertEqual(ab_players["Alpha Player"], expected_alpha)
            self.assertEqual(ab_players["Beta Player"], expected_beta)
            self.assertEqual(ab_by_id["1001"], expected_alpha)
            self.assertEqual(ab_by_id["1002"], expected_beta)
            self.assertEqual(ab_by_norm_nat[("alpha player", "Turkey")], expected_alpha)
            self.assertEqual(ab_by_norm_nat[("alpha alias", "Turkey")], expected_alpha)
            self.assertEqual(ab_by_norm_nat[("beta player", "South Korea")], expected_beta)
            self.assertEqual(tat_by_name["Alpha Player"]["Nationality"], "Turkey")
            self.assertIn("1001", tat_by_id)
            self.assertIn("1002", fd_by_id)
            self.assertIn("alpha alias", fd_by_name)
            self.assertIn(("alpha alias", "turkey"), fd_by_name_nat)

            # Updating all_players.json invalidates and evicts stale index entry
            sample_players.append(
                {
                    "Name": "Gamma Player",
                    "Nationality": "England",
                    "Position": "Defender",
                    "MarketValue": 50000000,
                    "player_id": 1003,
                }
            )
            _write_json(ap_path, sample_players)
            st = os.stat(ap_path)
            os.utime(ap_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

            tat_by_name_2, _ = tat.load_player_whitelists(path=ap_path)
            self.assertIn("Gamma Player", tat_by_name_2)
            self.assertEqual(len(player_catalog_cache._CANONICAL_INDEX_CACHE), 1)

    def test_career_db_unpickled_at_most_once_across_verifier_and_builders(self):
        import build_anyone_but_datasets as ab
        import build_this_and_that_datasets as tat
        from scripts import verify_daily_puzzles as vdp

        fake_db = (
            {"1": {"Arsenal"}},
            {"1": {"nationality": "England"}},
            {"Arsenal": {"1"}},
            {"1": "Sample Player"},
            {"1": {"Arsenal"}},
        )

        with tempfile.TemporaryDirectory() as tmp_dir:
            pkl_path = os.path.join(tmp_dir, ".player_career_db.pkl")
            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db, f)
            _write_json(
                os.path.join(tmp_dir, "data", "nationality_taxonomy.json"),
                {
                    "nations": [
                        {
                            "iso_code": "GB-ENG",
                            "fifa_code": "ENG",
                            "canonical_name": "England",
                            "demonym": "English",
                            "flag_emoji": "🏴",
                            "aliases": [],
                        }
                    ]
                },
            )

            verifier = vdp.PuzzleVerifier.__new__(vdp.PuzzleVerifier)
            with (
                mock.patch.object(vdp, "PROJECT_ROOT", tmp_dir),
                mock.patch.object(tat, "ROOT_DIR", tmp_dir),
                mock.patch.object(ab, "ROOT_DIR", tmp_dir),
                mock.patch(
                    "scripts.player_catalog_cache.pickle.load", wraps=pickle.load
                ) as mock_pickle_load,
            ):
                ab_c2e, ab_ename = vdp._get_anyone_but_career_db()
                v_c2e, v_ename, v_eclubs = verifier._get_career_db_entities()
                tax_errors = vdp.verify_nationality_taxonomy(root_dir=tmp_dir)
                tat_db = tat.load_career_db()
                ab_db = ab.load_career_database()

                self.assertEqual(
                    mock_pickle_load.call_count,
                    1,
                    f"Expected .player_career_db.pkl to be unpickled once, got {mock_pickle_load.call_count}",
                )
                self.assertIs(ab_c2e, v_c2e)
                self.assertIs(ab_ename, v_ename)
                self.assertIs(tat_db, ab_db)
                self.assertEqual(v_eclubs, fake_db[4])
                self.assertEqual(tax_errors, [])

    def test_verifier_indexes_resolver_and_shard_ids_cache_reuse_invalidation_and_clear(self):
        sample_clubs = [
            {"name": "Arsenal", "club_id": 11, "aliases": ["The Gunners"]},
        ]
        sample_players = [
            {
                "Name": "Bukayo Saka",
                "Nationality": "England",
                "Position": "Attack",
                "MarketValue": 140000000,
                "player_id": 433177,
                "Aliases": ["Saka"],
            }
        ]
        sample_shard = [["Bukayo Saka", "England", "Attack", 140000000, 433177]]

        with tempfile.TemporaryDirectory() as tmp_dir:
            clubs_path = os.path.join(tmp_dir, "all_clubs.json")
            players_path = os.path.join(tmp_dir, "all_players.json")
            shard_dir = os.path.join(tmp_dir, "games", "catalog", "players")
            shard_path = os.path.join(shard_dir, "b.json")
            _write_json(clubs_path, sample_clubs)
            _write_json(players_path, sample_players)
            _write_json(shard_path, sample_shard)

            c_idx_1 = player_catalog_cache.load_cached_verifier_club_indexes(clubs_path)
            c_idx_2 = player_catalog_cache.load_cached_verifier_club_indexes(clubs_path)
            self.assertIs(c_idx_1, c_idx_2)
            self.assertIn("Arsenal", c_idx_1["club_primary_names"])

            p_idx_1 = player_catalog_cache.load_cached_verifier_player_indexes(players_path)
            p_idx_2 = player_catalog_cache.load_cached_verifier_player_indexes(players_path)
            self.assertIs(p_idx_1, p_idx_2)
            self.assertIn("433177", p_idx_1["player_ids_in_all"])

            res_1 = player_catalog_cache.load_cached_player_resolver(
                path=players_path, root_dir=tmp_dir
            )
            res_2 = player_catalog_cache.load_cached_player_resolver(
                path=players_path, root_dir=tmp_dir
            )
            self.assertIs(res_1, res_2)
            self.assertEqual(res_1.canonical_name_for_id(433177), "Bukayo Saka")

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                shards_1 = player_catalog_cache.load_cached_shard_player_ids(shard_dir)
                shards_2 = player_catalog_cache.load_cached_shard_player_ids(shard_dir)
                self.assertIs(shards_1, shards_2)
                self.assertEqual(shards_1, frozenset({"433177"}))
                self.assertEqual(mock_json_load.call_count, 1)

            # Evicting players_path clears both derived player indexes and cached resolver
            player_catalog_cache.evict_json_cache_path(players_path)
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 0)

            # Updating shard file invalidates shard cache automatically
            _write_json(
                shard_path,
                sample_shard + [["Declan Rice", "England", "Midfield", 120000000, 357662]],
            )
            st = os.stat(shard_path)
            os.utime(shard_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            shards_3 = player_catalog_cache.load_cached_shard_player_ids(shard_dir)
            self.assertEqual(shards_3, frozenset({"433177", "357662"}))

            player_catalog_cache.clear_player_catalog_cache()
            self.assertEqual(len(player_catalog_cache._SHARD_PLAYER_IDS_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 0)

    def test_passport_career_club_index_memoizes_caches_and_invalidates(self):
        import build_passport_fc_datasets as bpfc

        fake_db_v1 = (
            {},
            {},
            {},
            {},
            {
                101: {"FC Bayern München", "Real Madrid", "Arsenal"},
                102: {"FC Bayern München", "Real Madrid", ""},
                103: {"Arsenal", "Custom Alias FC"},
            },
        )
        fake_db_v2 = (
            {},
            {},
            {},
            {},
            {
                101: {"FC Bayern München", "Liverpool"},
            },
        )
        hist_v1 = {
            "Legend One": {"player_id": 101, "clubs": ["Real Madrid", "Inter Milan"]},
            "Legend Two": {"player_id": 104, "clubs": ["Arsenal", "Inter Milan"]},
        }
        hist_v2 = {
            "Legend One": {"player_id": 101, "clubs": ["Real Madrid", "Juventus"]},
            "Legend Two": {"player_id": 104, "clubs": ["Arsenal", "Inter Milan"]},
        }
        stats_v1 = {
            "profiles": {
                "102": {"player_id": 102, "club": {"clubs": ["Chelsea", "Real Madrid"]}},
                "105": {"player_id": 105, "club": {"clubs": ["Chelsea", "FC Bayern München"]}},
            }
        }
        stats_v2 = {
            "profiles": {
                "102": {"player_id": 102, "club": {"clubs": ["Chelsea", "AC Milan"]}},
            }
        }
        cfg_v1 = {
            "version": 1,
            "clubs": {
                "groups": [
                    {"display_name": "Canonical Custom", "aliases": ["Custom Alias FC"]},
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }
        cfg_v2 = {
            "version": 1,
            "clubs": {
                "groups": [
                    {"display_name": "Renamed Custom", "aliases": ["Custom Alias FC"]},
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            pkl_path = os.path.join(tmp_dir, ".player_career_db.pkl")
            hist_path = os.path.join(tmp_dir, "historical_careers.json")
            stats_path = os.path.join(tmp_dir, "data", "player_career_stats_summary.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")

            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db_v1, f)
            _write_json(hist_path, hist_v1)
            _write_json(stats_path, stats_v1)
            _write_json(cfg_path, cfg_v1)

            unique_raw_clubs = {
                "FC Bayern München",
                "Real Madrid",
                "Arsenal",
                "",
                "Custom Alias FC",
                "Inter Milan",
                "Chelsea",
            }

            with (
                mock.patch.object(
                    bpfc,
                    "normalize_passport_club_key",
                    wraps=bpfc.normalize_passport_club_key,
                ) as mock_norm_club,
                mock.patch(
                    "scripts.player_catalog_cache.pickle.load", wraps=pickle.load
                ) as mock_pickle_load,
            ):
                e2c_1, alias_1 = bpfc.load_offline_career_club_index(tmp_dir)
                e2c_2, alias_2 = bpfc.load_offline_career_club_index(tmp_dir)

                # Cache hit returns exact same read-only objects without rebuilding
                self.assertIs(e2c_1, e2c_2)
                self.assertIs(alias_1, alias_2)
                self.assertEqual(mock_pickle_load.call_count, 1)
                self.assertEqual(
                    mock_norm_club.call_count,
                    len(unique_raw_clubs),
                    f"Expected at most one normalize_passport_club_key call per unique raw club "
                    f"({len(unique_raw_clubs)}), got {mock_norm_club.call_count}",
                )

                # Verify exact contents and read-only immutability
                self.assertEqual(
                    e2c_1["101"],
                    frozenset({"fc bayern munchen", "real madrid", "arsenal", "inter"}),
                )
                self.assertEqual(
                    e2c_1["102"],
                    frozenset({"fc bayern munchen", "real madrid", "chelsea"}),
                )
                self.assertEqual(e2c_1["103"], frozenset({"arsenal", "canonical custom"}))
                self.assertEqual(e2c_1["104"], frozenset({"arsenal", "inter"}))
                self.assertEqual(e2c_1["105"], frozenset({"chelsea", "bayern munich"}))
                self.assertIsInstance(e2c_1["101"], frozenset)
                with self.assertRaises(TypeError):
                    e2c_1["999"] = frozenset({"test"})
                with self.assertRaises(TypeError):
                    alias_1["test"] = "mutated"

                # Modifying historical_careers.json invalidates derived index without re-unpickling .pkl
                _write_json(hist_path, hist_v2)
                st = os.stat(hist_path)
                os.utime(hist_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
                e2c_3, _ = bpfc.load_offline_career_club_index(tmp_dir)
                self.assertIn("juventus", e2c_3["101"])
                self.assertNotIn("inter", e2c_3["101"])
                self.assertEqual(mock_pickle_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 1)

                # Modifying player_career_stats_summary.json invalidates derived index
                _write_json(stats_path, stats_v2)
                st = os.stat(stats_path)
                os.utime(stats_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
                e2c_4, _ = bpfc.load_offline_career_club_index(tmp_dir)
                self.assertIn("ac milan", e2c_4["102"])
                self.assertNotIn("105", e2c_4)

                # Modifying aliases_config.json invalidates derived index
                _write_json(cfg_path, cfg_v2)
                st = os.stat(cfg_path)
                os.utime(cfg_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
                e2c_5, alias_5 = bpfc.load_offline_career_club_index(tmp_dir)
                self.assertIn("renamed custom", e2c_5["103"])
                self.assertEqual(alias_5.get("custom alias fc"), "renamed custom")

                # Modifying .player_career_db.pkl invalidates both career DB and derived index
                with open(pkl_path, "wb") as f:
                    pickle.dump(fake_db_v2, f)
                st = os.stat(pkl_path)
                os.utime(pkl_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
                e2c_6, _ = bpfc.load_offline_career_club_index(tmp_dir)
                self.assertIn("liverpool", e2c_6["101"])
                self.assertEqual(mock_pickle_load.call_count, 2)

                # evict_json_cache_path evicts entries referencing any tracked file
                player_catalog_cache.evict_json_cache_path(hist_path)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 0)

                bpfc.load_offline_career_club_index(tmp_dir)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 1)
                player_catalog_cache.evict_json_cache_path(cfg_path)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 0)

                # clear_player_catalog_cache clears derived index cache
                bpfc.load_offline_career_club_index(tmp_dir)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 1)
                player_catalog_cache.clear_player_catalog_cache()
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 0)

    def test_symlinked_files_and_shard_dirs_share_cache_entries(self):
        sample_clubs = [{"name": "Arsenal", "club_id": 11, "aliases": ["The Gunners"]}]
        sample_players = [
            {
                "Name": "Bukayo Saka",
                "Nationality": "England",
                "Position": "Attack",
                "MarketValue": 140000000,
                "player_id": 433177,
                "Aliases": ["Saka"],
            }
        ]
        sample_cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }
        sample_shard = [["Bukayo Saka", "England", "Attack", 140000000, 433177]]
        sample_db = (
            {"433177": {"Arsenal"}},
            {"433177": {"nationality": "England"}},
            {"Arsenal": {"433177"}},
            {"433177": "Bukayo Saka"},
            {"433177": {"Arsenal"}},
        )

        with (
            tempfile.TemporaryDirectory() as real_dir,
            tempfile.TemporaryDirectory() as link_parent,
        ):
            clubs_real = os.path.join(real_dir, "all_clubs.json")
            players_real = os.path.join(real_dir, "all_players.json")
            cfg_real = os.path.join(real_dir, "data", "aliases_config.json")
            db_real = os.path.join(real_dir, ".player_career_db.pkl")
            shard_dir_real = os.path.join(real_dir, "games", "catalog", "players")
            shard_real = os.path.join(shard_dir_real, "b.json")

            _write_json(clubs_real, sample_clubs)
            _write_json(players_real, sample_players)
            _write_json(cfg_real, sample_cfg)
            _write_json(shard_real, sample_shard)
            with open(db_real, "wb") as f:
                pickle.dump(sample_db, f)

            link_root = os.path.join(link_parent, "linked_repo")
            os.symlink(real_dir, link_root)
            clubs_link = os.path.join(link_parent, "all_clubs_link.json")
            players_link = os.path.join(link_parent, "all_players_link.json")
            db_link = os.path.join(link_parent, "career_db_link.pkl")
            shard_dir_link = os.path.join(link_parent, "shards_link")
            os.symlink(clubs_real, clubs_link)
            os.symlink(players_real, players_link)
            os.symlink(db_real, db_link)
            os.symlink(shard_dir_real, shard_dir_link)

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                clubs_1 = player_catalog_cache.load_json_cached(clubs_real)
                clubs_2 = player_catalog_cache.load_json_cached(clubs_link)
                self.assertIs(clubs_1, clubs_2)
                self.assertEqual(mock_json_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._JSON_CACHE), 1)

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                raw_1 = player_catalog_cache.load_raw_all_players(players_real)
                raw_2 = player_catalog_cache.load_raw_all_players(players_link)
                self.assertIs(raw_1, raw_2)
                self.assertEqual(mock_json_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._RAW_CACHE), 1)

            canon_1 = player_catalog_cache.load_canonical_all_players(
                players_real, root_dir=real_dir
            )
            canon_2 = player_catalog_cache.load_canonical_all_players(
                players_link, root_dir=link_root
            )
            self.assertIs(canon_1, canon_2)
            self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 1)

            sorted_1 = player_catalog_cache.load_sorted_canonical_all_players(
                players_real, root_dir=real_dir
            )
            sorted_2 = player_catalog_cache.load_sorted_canonical_all_players(
                players_link, root_dir=link_root
            )
            self.assertIs(sorted_1, sorted_2)
            self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 1)

            idx_1 = player_catalog_cache.load_canonical_player_indexes(
                players_real, root_dir=real_dir
            )
            idx_2 = player_catalog_cache.load_canonical_player_indexes(
                players_link, root_dir=link_root
            )
            self.assertIs(idx_1, idx_2)
            self.assertEqual(len(player_catalog_cache._CANONICAL_INDEX_CACHE), 1)

            with mock.patch(
                "scripts.player_catalog_cache.pickle.load", wraps=pickle.load
            ) as mock_pickle_load:
                db_1 = player_catalog_cache.load_career_db_cached(db_real)
                db_2 = player_catalog_cache.load_career_db_cached(db_link)
                self.assertIs(db_1, db_2)
                self.assertEqual(mock_pickle_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._CAREER_DB_CACHE), 1)

            c_idx_1 = player_catalog_cache.load_cached_verifier_club_indexes(clubs_real)
            c_idx_2 = player_catalog_cache.load_cached_verifier_club_indexes(clubs_link)
            self.assertIs(c_idx_1, c_idx_2)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE["verifier_club_indexes"]), 1
            )

            p_idx_1 = player_catalog_cache.load_cached_verifier_player_indexes(players_real)
            p_idx_2 = player_catalog_cache.load_cached_verifier_player_indexes(players_link)
            self.assertIs(p_idx_1, p_idx_2)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE["verifier_player_indexes"]), 1
            )

            res_1 = player_catalog_cache.load_cached_player_resolver(
                path=players_real, root_dir=real_dir
            )
            res_2 = player_catalog_cache.load_cached_player_resolver(
                path=players_link, root_dir=link_root
            )
            self.assertIs(res_1, res_2)
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 1)

            with mock.patch(
                "scripts.player_catalog_cache.json.load", wraps=json.load
            ) as mock_json_load:
                shards_1 = player_catalog_cache.load_cached_shard_player_ids(shard_dir_real)
                shards_2 = player_catalog_cache.load_cached_shard_player_ids(shard_dir_link)
                self.assertIs(shards_1, shards_2)
                self.assertEqual(mock_json_load.call_count, 1)
                self.assertEqual(len(player_catalog_cache._SHARD_PLAYER_IDS_CACHE), 1)

            import build_passport_fc_datasets as bpfc

            with mock.patch.object(
                bpfc,
                "_build_offline_career_club_index",
                wraps=bpfc._build_offline_career_club_index,
            ) as mock_build_passport_index:
                p_e2c_1, p_alias_1 = bpfc.load_offline_career_club_index(real_dir)
                p_e2c_2, p_alias_2 = bpfc.load_offline_career_club_index(link_root)
                self.assertIs(p_e2c_1, p_e2c_2)
                self.assertIs(p_alias_1, p_alias_2)
                self.assertEqual(mock_build_passport_index.call_count, 1)
                self.assertEqual(len(player_catalog_cache._PASSPORT_CAREER_CLUB_INDEX_CACHE), 1)

    def test_copied_files_remain_isolated_in_caches(self):
        import fetch_daily

        with tempfile.TemporaryDirectory() as src_dir, tempfile.TemporaryDirectory() as copy_dir:
            orig_json = os.path.join(src_dir, "all_clubs.json")
            copied_json = os.path.join(copy_dir, "all_clubs.json")
            _write_json(orig_json, [{"name": "Arsenal", "club_id": 11}])
            shutil.copy2(orig_json, copied_json)

            orig_data = player_catalog_cache.load_json_cached(orig_json)
            copied_data = player_catalog_cache.load_json_cached(copied_json)
            self.assertIsNot(orig_data, copied_data)
            self.assertEqual(len(player_catalog_cache._JSON_CACHE), 2)

            # Mutating the copied file does not affect the original cached entry
            _write_json(copied_json, [{"name": "Chelsea", "club_id": 631}])
            st = os.stat(copied_json)
            os.utime(copied_json, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            self.assertEqual(player_catalog_cache.load_json_cached(orig_json)[0]["name"], "Arsenal")
            self.assertEqual(
                player_catalog_cache.load_json_cached(copied_json)[0]["name"], "Chelsea"
            )

            # fetch_daily CSV cache: symlink shares entry, copied CSV stays isolated
            fetch_daily.clear_csv_loader_cache()
            try:
                orig_csv = os.path.join(src_dir, "daily_test.csv")
                link_csv = os.path.join(copy_dir, "daily_test_link.csv")
                copied_csv = os.path.join(copy_dir, "daily_test_copy.csv")
                with open(orig_csv, "w", encoding="utf-8") as f:
                    f.write("game_day,answer\n1,Arsenal\n")
                os.symlink(orig_csv, link_csv)
                shutil.copy2(orig_csv, copied_csv)

                orig_idx = fetch_daily._get_csv_row_index(orig_csv)
                link_idx = fetch_daily._get_csv_row_index(link_csv)
                copied_idx = fetch_daily._get_csv_row_index(copied_csv)
                self.assertIs(orig_idx, link_idx)
                self.assertIsNot(orig_idx, copied_idx)
                self.assertEqual(len(fetch_daily._CSV_ROW_INDEX_CACHE), 2)
            finally:
                fetch_daily.clear_csv_loader_cache()

    def test_evict_json_cache_path_via_symlink_evicts_all_entries_for_target(self):
        sample_players_v1 = [
            {
                "Name": "Player One",
                "Nationality": "England",
                "Position": "Forward",
                "MarketValue": 10000000,
                "player_id": 101,
            }
        ]
        sample_players_v2 = sample_players_v1 + [
            {
                "Name": "Player Two",
                "Nationality": "Spain",
                "Position": "Midfield",
                "MarketValue": 20000000,
                "player_id": 202,
            }
        ]

        with tempfile.TemporaryDirectory() as real_dir, tempfile.TemporaryDirectory() as link_dir:
            players_real = os.path.join(real_dir, "all_players.json")
            players_link = os.path.join(link_dir, "all_players.json")
            _write_json(players_real, sample_players_v1)
            os.symlink(players_real, players_link)

            player_catalog_cache.load_json_cached(players_real)
            player_catalog_cache.load_raw_all_players(players_real)
            player_catalog_cache.load_canonical_all_players(players_real, root_dir=real_dir)
            player_catalog_cache.load_sorted_canonical_all_players(players_real, root_dir=real_dir)
            player_catalog_cache.load_canonical_player_indexes(players_real, root_dir=real_dir)
            player_catalog_cache.load_cached_verifier_player_indexes(players_real)
            player_catalog_cache.load_cached_player_resolver(path=players_real, root_dir=real_dir)

            self.assertEqual(len(player_catalog_cache._JSON_CACHE), 1)
            self.assertEqual(len(player_catalog_cache._RAW_CACHE), 1)
            self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 1)
            self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 1)
            self.assertEqual(len(player_catalog_cache._CANONICAL_INDEX_CACHE), 1)
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 1)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE["verifier_player_indexes"]), 1
            )

            # Evicting via symlink clears all caches keyed on the underlying real path
            player_catalog_cache.evict_json_cache_path(players_link)

            self.assertEqual(len(player_catalog_cache._JSON_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._RAW_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._CANONICAL_INDEX_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 0)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE["verifier_player_indexes"]), 0
            )

            # Writing updated data (even with preserved mtime/size) reloads fresh payload
            _write_json(players_real, sample_players_v2)
            reloaded = player_catalog_cache.load_json_cached(players_real)
            self.assertEqual(len(reloaded), 2)

    def test_build_verifier_player_indexes_single_pass_fields_and_immutability(self):
        sample_players = [
            {
                "Name": "Hakan Çalhanoğlu",
                "Nationality": "Türkiye",
                "Position": "Midfield",
                "MarketValue": 40000000,
                "player_id": 126414,
                "Aliases": ["Calhanoglu"],
            },
            {
                "Name": "Arda Güler",
                "Nationality": "Türkiye",
                "Position": "Midfield",
                "MarketValue": 45000000,
                "player_id": 861410,
            },
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 10000000,
                "player_id": 145707,
            },
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 25000000,
                "player_id": 725912,
            },
            "Raw String Legacy Entry",
        ]

        with mock.patch(
            "scripts.player_catalog_cache.normalize_nationality",
            wraps=player_catalog_cache.normalize_nationality,
        ) as mock_norm_nat:
            idx = player_catalog_cache.build_verifier_player_indexes(sample_players)
            # Only 2 distinct non-empty raw nationalities ("Türkiye", "Brazil")
            self.assertEqual(mock_norm_nat.call_count, 2)

        self.assertIsInstance(idx["player_set"], frozenset)
        self.assertIn("hakan calhanoglu", idx["player_set"])
        self.assertIn("calhanoglu", idx["player_set"])
        self.assertIn("raw string legacy entry", idx["player_set"])

        self.assertEqual(idx["pid_to_nationality"]["126414"], "Turkey")
        self.assertEqual(idx["pid_to_nationality"]["861410"], "Turkey")
        self.assertEqual(idx["pid_to_nationality"]["145707"], "Brazil")
        with self.assertRaises(TypeError):
            idx["pid_to_nationality"]["999"] = "France"

        self.assertEqual(
            idx["homonyms_by_norm_nat"][("danilo", "Brazil")],
            frozenset({"145707", "725912"}),
        )
        self.assertIsInstance(idx["homonyms_by_norm_nat"][("danilo", "Brazil")], frozenset)
        with self.assertRaises(TypeError):
            idx["homonyms_by_norm_nat"][("x", "Brazil")] = frozenset()

        self.assertEqual(idx["raw_nationalities"], frozenset({"Türkiye", "Brazil"}))
        self.assertIsInstance(idx["raw_nationalities"], frozenset)

    def test_shared_career_club_index_merges_three_sources_and_invalidates(self):
        """load_cached_career_club_index merges 3 sources by canonical player_id, returns read-only views, and invalidates on any source change."""
        fake_db_v1 = (
            {"Player A": {"Arsenal"}},
            {"Player A": {"id": 201, "nationality": "England"}},
            {"Arsenal": {201}},
            {201: "Player A"},
            {201: {"Arsenal"}},
        )
        fake_db_v2 = (
            {"Player A": {"Arsenal", "Chelsea"}},
            {"Player A": {"id": 201, "nationality": "England"}},
            {"Arsenal": {201}, "Chelsea": {201}},
            {201: "Player A"},
            {201: {"Arsenal", "Chelsea"}},
        )
        hist_v1 = {
            "Legend One": {
                "player_id": "custom:player:legend-one",
                "clubs": ["Real Madrid"],
            }
        }
        hist_v2 = {
            "Legend One": {
                "player_id": "custom:player:legend-one",
                "clubs": ["Real Madrid", "Juventus"],
            }
        }
        stats_v1 = {
            "profiles": {
                "202": {"player_id": 202, "club": {"clubs": ["Custom Alias FC", "Sampdoria"]}},
            }
        }
        stats_v2 = {
            "profiles": {
                "202": {"player_id": 202, "club": {"clubs": ["Custom Alias FC", "Roma"]}},
            }
        }
        cfg_v1 = {
            "version": 1,
            "clubs": {
                "groups": [
                    {"display_name": "Canonical Custom", "aliases": ["Custom Alias FC"]},
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }
        cfg_v2 = {
            "version": 1,
            "clubs": {
                "groups": [
                    {"display_name": "Renamed Custom", "aliases": ["Custom Alias FC"]},
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            pkl_path = os.path.join(tmp_dir, ".player_career_db.pkl")
            hist_path = os.path.join(tmp_dir, "historical_careers.json")
            stats_path = os.path.join(tmp_dir, "data", "player_career_stats_summary.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")

            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db_v1, f)
            _write_json(hist_path, hist_v1)
            _write_json(stats_path, stats_v1)
            _write_json(cfg_path, cfg_v1)

            idx_1 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            idx_2 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            self.assertIs(idx_1, idx_2)

            self.assertEqual(idx_1["entity_to_clubs"]["201"], frozenset({"Arsenal"}))
            self.assertEqual(
                idx_1["entity_to_clubs"]["custom:player:legend-one"],
                frozenset({"Real Madrid"}),
            )
            self.assertEqual(
                idx_1["entity_to_clubs"]["202"],
                frozenset({"Canonical Custom", "Sampdoria"}),
            )
            self.assertIn(202, idx_1["club_to_entities"]["Sampdoria"])

            # Verify read-only immutability
            with self.assertRaises(TypeError):
                idx_1["entity_to_clubs"]["999"] = frozenset({"Test"})
            with self.assertRaises(TypeError):
                idx_1["club_to_entities"]["Test"] = frozenset({"999"})

            # Verify load_merged_career_db_cached caches and merges stats summary into 5-tuple
            merged_1 = player_catalog_cache.load_merged_career_db_cached(tmp_dir, pkl_path)
            merged_2 = player_catalog_cache.load_merged_career_db_cached(tmp_dir, pkl_path)
            self.assertIs(merged_1, merged_2)
            self.assertIn(202, merged_1[2]["Sampdoria"])
            self.assertIn("Sampdoria", merged_1[4][202])

            # 1) Modifying historical_careers.json invalidates cache
            _write_json(hist_path, hist_v2)
            st = os.stat(hist_path)
            os.utime(hist_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            idx_3 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            self.assertIsNot(idx_1, idx_3)
            self.assertIn("Juventus", idx_3["entity_to_clubs"]["custom:player:legend-one"])

            # 2) Modifying player_career_stats_summary.json invalidates cache
            _write_json(stats_path, stats_v2)
            st = os.stat(stats_path)
            os.utime(stats_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            idx_4 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            self.assertIn("Roma", idx_4["entity_to_clubs"]["202"])
            self.assertNotIn("Sampdoria", idx_4["entity_to_clubs"]["202"])

            # 3) Modifying aliases_config.json invalidates cache
            _write_json(cfg_path, cfg_v2)
            st = os.stat(cfg_path)
            os.utime(cfg_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            idx_5 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            self.assertIn("Renamed Custom", idx_5["entity_to_clubs"]["202"])
            self.assertNotIn("Canonical Custom", idx_5["entity_to_clubs"]["202"])

            # 4) Modifying .player_career_db.pkl invalidates cache
            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db_v2, f)
            st = os.stat(pkl_path)
            os.utime(pkl_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            idx_6 = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            self.assertIn("Chelsea", idx_6["entity_to_clubs"]["201"])

    def test_shared_career_club_index_filters_youth_reserve_and_preserves_senior_clubs(self):
        """Stats-summary ingestion filters youth/reserve/non-club labels while preserving valid senior clubs."""
        stats = {
            "profiles": {
                "5962": {
                    "player_id": 5962,
                    "club": {
                        "clubs": [
                            "AS Bari U19",
                            "Real Madrid Castilla",
                            "AC Milan Primavera",
                            "FC Barcelona B",
                            "Ajax II",
                            "Unattached",
                            "Retired",
                            "AS Roma",
                            "Real Madrid",
                            "UC Sampdoria",
                            "VfB Stuttgart",
                            "Club Brugge",
                            "RB Leipzig",
                            "Athletic Club",
                            "Dinamo Zagreb",
                        ]
                    },
                }
            }
        }
        with tempfile.TemporaryDirectory() as tmp_dir:
            _write_json(os.path.join(tmp_dir, "data", "player_career_stats_summary.json"), stats)
            idx = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            clubs = idx["entity_to_clubs"]["5962"]
            for expected in (
                "Roma",
                "Real Madrid",
                "Sampdoria",
                "Stuttgart",
                "Club Brugge",
                "RB Leipzig",
                "Athletic Club",
                "Dinamo Zagreb",
            ):
                self.assertIn(expected, clubs)
            for forbidden in (
                "AS Bari U19",
                "Real Madrid Castilla",
                "AC Milan Primavera",
                "FC Barcelona B",
                "Ajax II",
                "Unattached",
                "Retired",
            ):
                self.assertNotIn(forbidden, clubs)

    def test_shared_career_club_index_disambiguates_river_plate_montevideo_homonyms(self):
        """Uruguayan homonym clubs like CA River Plate Montevideo never collapse into River Plate or Liverpool Montevideo."""
        stats = {
            "profiles": {
                "57834": {
                    "player_id": 57834,
                    "club": {
                        "clubs": [
                            "Defensor Sporting",
                            "SL Benfica",
                            "FC Porto",
                            "CA Peñarol",
                            "CA River Plate Montevideo",
                            "Montevideo Wanderers",
                            "Racing Club de Montevideo",
                        ]
                    },
                }
            }
        }
        with tempfile.TemporaryDirectory() as tmp_dir:
            _write_json(os.path.join(tmp_dir, "data", "player_career_stats_summary.json"), stats)
            idx = player_catalog_cache.load_cached_career_club_index(tmp_dir)
            clubs = idx["entity_to_clubs"]["57834"]
            self.assertIn("River Plate Montevideo", clubs)
            self.assertIn("Montevideo Wanderers", clubs)
            self.assertIn("Racing de Montevideo", clubs)
            self.assertNotIn("River Plate", clubs)
            self.assertNotIn("Liverpool Montevideo", clubs)

    def test_symlinked_workspaces_reuse_career_caches_and_copied_files_isolate(self):
        """Symlinked temp workspaces pointing to the same read-only catalog files hit warm caches while copied modified files produce distinct keys."""
        fake_db = (
            {"Player A": {"Arsenal"}},
            {"Player A": {"id": 301, "nationality": "England"}},
            {"Arsenal": {301}},
            {301: "Player A"},
            {301: {"Arsenal"}},
        )
        hist_v1 = {
            "Legend One": {
                "player_id": "custom:player:legend-one",
                "clubs": ["Real Madrid"],
            }
        }
        hist_v2 = {
            "Legend One": {
                "player_id": "custom:player:legend-one",
                "clubs": ["Real Madrid", "Inter"],
            }
        }
        stats = {
            "profiles": {
                "302": {"player_id": 302, "club": {"clubs": ["AC Milan"]}},
            }
        }
        all_players = [
            {"Name": "Player A", "player_id": 301, "Nationality": "England"},
            {"Name": "Player B", "player_id": 302, "Nationality": "Italy"},
        ]
        cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with (
            tempfile.TemporaryDirectory() as src_dir,
            tempfile.TemporaryDirectory() as sym_dir,
            tempfile.TemporaryDirectory() as copy_dir,
        ):
            pkl_path = os.path.join(src_dir, ".player_career_db.pkl")
            hist_path = os.path.join(src_dir, "historical_careers.json")
            stats_path = os.path.join(src_dir, "data", "player_career_stats_summary.json")
            cfg_path = os.path.join(src_dir, "data", "aliases_config.json")
            players_path = os.path.join(src_dir, "all_players.json")

            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db, f)
            _write_json(hist_path, hist_v1)
            _write_json(stats_path, stats)
            _write_json(cfg_path, cfg)
            _write_json(players_path, all_players)

            # Symlinked workspace mirrors TestVarOverrideCsvApplierSync._run_in_isolated_csv_workspace
            for entry in os.listdir(src_dir):
                os.symlink(os.path.join(src_dir, entry), os.path.join(sym_dir, entry))

            # Copied workspace symlinks read-only files except a modified copy of historical_careers.json
            for entry in os.listdir(src_dir):
                src_entry = os.path.join(src_dir, entry)
                dst_entry = os.path.join(copy_dir, entry)
                if entry == "historical_careers.json":
                    _write_json(dst_entry, hist_v2)
                else:
                    os.symlink(src_entry, dst_entry)

            # 1) load_cached_career_club_index reuses warm entry across symlinked workspace
            idx_src = player_catalog_cache.load_cached_career_club_index(src_dir)
            idx_sym = player_catalog_cache.load_cached_career_club_index(sym_dir)
            self.assertIs(idx_src, idx_sym)

            idx_copy = player_catalog_cache.load_cached_career_club_index(copy_dir)
            self.assertIsNot(idx_src, idx_copy)
            self.assertIn("Inter", idx_copy["entity_to_clubs"]["custom:player:legend-one"])
            self.assertNotIn("Inter", idx_src["entity_to_clubs"]["custom:player:legend-one"])

            # 2) load_merged_career_db_cached reuses warm entry across symlinked workspace
            merged_src = player_catalog_cache.load_merged_career_db_cached(src_dir)
            merged_sym = player_catalog_cache.load_merged_career_db_cached(sym_dir)
            self.assertIs(merged_src, merged_sym)

            merged_copy = player_catalog_cache.load_merged_career_db_cached(copy_dir)
            self.assertIsNot(merged_src, merged_copy)
            self.assertIn("Inter", merged_copy[4]["custom:player:legend-one"])
            self.assertNotIn("Inter", merged_src[4]["custom:player:legend-one"])

            # 3) load_cached_passport_career_club_index reuses warm entry across symlinked workspace
            calls = []

            def _fake_passport_builder(base_dir):
                calls.append(base_dir)
                idx = player_catalog_cache.load_cached_career_club_index(base_dir)
                return (idx["entity_to_clubs"], {})

            pass_src = player_catalog_cache.load_cached_passport_career_club_index(
                src_dir, builder=_fake_passport_builder
            )
            pass_sym = player_catalog_cache.load_cached_passport_career_club_index(
                sym_dir, builder=_fake_passport_builder
            )
            self.assertIs(pass_src, pass_sym)
            self.assertEqual(len(calls), 1)

            pass_copy = player_catalog_cache.load_cached_passport_career_club_index(
                copy_dir, builder=_fake_passport_builder
            )
            self.assertIsNot(pass_src, pass_copy)
            self.assertEqual(len(calls), 2)

            # 4) evict_json_cache_path cleanly evicts entries referencing the canonical path
            player_catalog_cache.evict_json_cache_path(hist_path)
            idx_after_evict = player_catalog_cache.load_cached_career_club_index(src_dir)
            self.assertIsNot(idx_src, idx_after_evict)
            merged_after_evict = player_catalog_cache.load_merged_career_db_cached(src_dir)
            self.assertIsNot(merged_src, merged_after_evict)
            pass_after_evict = player_catalog_cache.load_cached_passport_career_club_index(
                src_dir, builder=_fake_passport_builder
            )
            self.assertIsNot(pass_src, pass_after_evict)
            self.assertEqual(len(calls), 3)

    def test_unified_player_snapshot_single_scan_and_invalidation(self):
        import more_or_less_generator as mol

        players_v1 = [
            {
                "Name": "Hakan Çalhanoğlu",
                "Nationality": "Türkiye",
                "Position": "Midfield",
                "MarketValue": 40000000,
                "player_id": 126414,
                "Aliases": ["Calhanoglu"],
            },
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 10000000,
                "player_id": 145707,
            },
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 25000000,
                "player_id": 725912,
            },
        ]
        players_v2 = players_v1 + [
            {
                "Name": "Bukayo Saka",
                "Nationality": "England",
                "Position": "Attack",
                "MarketValue": 140000000,
                "player_id": 433177,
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
            "players": {
                "groups": [
                    {
                        "display_name": "Bukayo Saka",
                        "aliases": ["Starboy"],
                        "player_ids": [433177],
                    }
                ],
                "hidden": [],
            },
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, players_v1)
            _write_json(cfg_path, cfg_v1)

            with (
                mock.patch(
                    "scripts.player_catalog_cache.json.load",
                    wraps=json.load,
                ) as mock_json_load,
                mock.patch(
                    "scripts.player_catalog_cache.build_verifier_player_indexes",
                    wraps=player_catalog_cache.build_verifier_player_indexes,
                ) as mock_build_verifier,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_players",
                    wraps=player_catalog_cache._build_canonical_players,
                ) as mock_build_canonical,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_tat_index",
                    wraps=player_catalog_cache._build_canonical_tat_index,
                ) as mock_build_tat,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_anyone_but_index",
                    wraps=player_catalog_cache._build_canonical_anyone_but_index,
                ) as mock_build_ab,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_fetch_daily_index",
                    wraps=player_catalog_cache._build_canonical_fetch_daily_index,
                ) as mock_build_fd,
                mock.patch(
                    "scripts.player_catalog_cache._build_resolver_preindexed",
                    wraps=player_catalog_cache._build_resolver_preindexed,
                ) as mock_build_resolver,
                mock.patch(
                    "scripts.player_catalog_cache._build_player_pids_by_norm_name",
                    wraps=player_catalog_cache._build_player_pids_by_norm_name,
                ) as mock_build_pids,
            ):
                v_idx = player_catalog_cache.load_cached_verifier_player_indexes(ap_path)
                self.assertEqual(mock_build_verifier.call_count, 1)
                self.assertEqual(mock_build_canonical.call_count, 0)
                self.assertEqual(mock_build_resolver.call_count, 0)
                self.assertEqual(mock_build_pids.call_count, 0)

                c_idx = player_catalog_cache.load_canonical_player_indexes(
                    ap_path, root_dir=tmp_dir
                )
                self.assertEqual(mock_build_canonical.call_count, 1)
                self.assertEqual(mock_build_tat.call_count, 0)
                self.assertEqual(mock_build_ab.call_count, 0)
                self.assertEqual(mock_build_fd.call_count, 0)

                tat_by_name = c_idx["tat"][0]
                self.assertEqual(mock_build_tat.call_count, 1)
                self.assertEqual(mock_build_ab.call_count, 0)
                self.assertEqual(mock_build_fd.call_count, 0)

                resolver = player_catalog_cache.load_cached_player_resolver(
                    path=ap_path, root_dir=tmp_dir
                )
                mol_pids = mol._load_all_players_pids_by_name(ap_path)

                # all_players.json + data/aliases_config.json parsed once each
                self.assertEqual(mock_json_load.call_count, 2)
                self.assertEqual(mock_build_verifier.call_count, 1)
                self.assertEqual(mock_build_canonical.call_count, 1)
                self.assertEqual(mock_build_resolver.call_count, 1)
                self.assertEqual(mock_build_pids.call_count, 1)
                self.assertEqual(len(player_catalog_cache._PLAYER_CATALOG_SNAPSHOT_CACHE), 1)
                self.assertEqual(v_idx["pid_to_nationality"]["126414"], "Turkey")
                self.assertEqual(tat_by_name["Hakan Çalhanoğlu"]["Nationality"], "Turkey")
                self.assertEqual(resolver.canonical_name_for_id(126414), "Hakan Çalhanoğlu")
                self.assertEqual(mol_pids["danilo"], frozenset({"145707", "725912"}))
                with self.assertRaises(TypeError):
                    mol_pids["new"] = frozenset({"999"})

                # Modifying all_players.json invalidates and evicts stale snapshot automatically
                _write_json(ap_path, players_v2)
                st = os.stat(ap_path)
                os.utime(ap_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                v_idx_2 = player_catalog_cache.load_cached_verifier_player_indexes(ap_path)
                mol_pids_2 = mol._load_all_players_pids_by_name(ap_path)
                self.assertIn("433177", v_idx_2["player_ids_in_all"])
                self.assertEqual(mol_pids_2["bukayo saka"], frozenset({"433177"}))
                self.assertEqual(mock_build_verifier.call_count, 2)
                self.assertEqual(mock_build_pids.call_count, 2)
                self.assertEqual(mock_build_canonical.call_count, 1)
                self.assertEqual(mock_build_resolver.call_count, 1)
                self.assertEqual(len(player_catalog_cache._PLAYER_CATALOG_SNAPSHOT_CACHE), 1)

                # Modifying data/aliases_config.json invalidates snapshot automatically
                _write_json(cfg_path, cfg_v2)
                st = os.stat(cfg_path)
                os.utime(cfg_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                resolver_2 = player_catalog_cache.load_cached_player_resolver(
                    path=ap_path, root_dir=tmp_dir
                )
                self.assertIn("starboy", resolver_2.id_to_norm_aliases["433177"])
                self.assertEqual(mock_build_resolver.call_count, 2)
                self.assertEqual(mock_build_verifier.call_count, 2)
                self.assertEqual(mock_build_canonical.call_count, 1)
                self.assertEqual(len(player_catalog_cache._PLAYER_CATALOG_SNAPSHOT_CACHE), 1)

            player_catalog_cache.evict_json_cache_path(ap_path)
            self.assertEqual(len(player_catalog_cache._PLAYER_CATALOG_SNAPSHOT_CACHE), 0)

    def test_unified_club_snapshot_single_scan_and_invalidation(self):
        import fetch_daily

        clubs_v1 = [
            {"name": "Arsenal", "club_id": 11, "aliases": ["The Gunners"]},
            {"name": "Chelsea", "club_id": 631, "aliases": []},
        ]
        clubs_v2 = clubs_v1 + [{"name": "Liverpool", "club_id": 31, "aliases": []}]
        cfg_v1 = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }
        cfg_v2 = {
            "version": 1,
            "clubs": {
                "groups": [{"display_name": "Arsenal", "aliases": ["North London Reds"]}],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            clubs_path = os.path.join(tmp_dir, "all_clubs.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(clubs_path, clubs_v1)
            _write_json(cfg_path, cfg_v1)

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                with mock.patch(
                    "scripts.player_catalog_cache.filter_and_canonicalize_clubs",
                    wraps=player_catalog_cache.filter_and_canonicalize_clubs,
                ) as mock_filter_clubs:
                    v_clubs = player_catalog_cache.load_cached_verifier_club_indexes(clubs_path)
                    by_norm, by_canon = fetch_daily._get_club_catalog_index()

                    self.assertEqual(
                        mock_filter_clubs.call_count,
                        1,
                        f"Expected 1 unified club catalog scan, got {mock_filter_clubs.call_count}",
                    )
                    self.assertEqual(len(player_catalog_cache._CLUB_CATALOG_SNAPSHOT_CACHE), 1)
                    self.assertIn("Arsenal", v_clubs["club_primary_names"])
                    self.assertEqual(by_norm["the gunners"]["club_id"], 11)
                    self.assertIn("arsenal", by_canon)

                    # Modifying all_clubs.json invalidates club snapshot automatically
                    _write_json(clubs_path, clubs_v2)
                    st = os.stat(clubs_path)
                    os.utime(clubs_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                    v_clubs_2 = player_catalog_cache.load_cached_verifier_club_indexes(clubs_path)
                    by_norm_2, _ = fetch_daily._get_club_catalog_index()
                    self.assertIn("Liverpool", v_clubs_2["club_primary_names"])
                    self.assertEqual(by_norm_2["liverpool"]["club_id"], 31)
                    self.assertEqual(mock_filter_clubs.call_count, 2)
                    self.assertEqual(len(player_catalog_cache._CLUB_CATALOG_SNAPSHOT_CACHE), 1)

                    # Modifying data/aliases_config.json invalidates club snapshot automatically
                    _write_json(cfg_path, cfg_v2)
                    st = os.stat(cfg_path)
                    os.utime(cfg_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                    by_norm_3, _ = player_catalog_cache.load_cached_club_catalog_index(
                        clubs_path, root_dir=tmp_dir
                    )
                    self.assertEqual(by_norm_3["north london reds"]["name"], "Arsenal")
                    self.assertEqual(len(player_catalog_cache._CLUB_CATALOG_SNAPSHOT_CACHE), 1)
            finally:
                os.chdir(orig_cwd)

            player_catalog_cache.evict_json_cache_path(clubs_path)
            self.assertEqual(len(player_catalog_cache._CLUB_CATALOG_SNAPSHOT_CACHE), 0)

    def test_unified_career_snapshot_shared_between_club_index_and_merged_db(self):
        fake_db = (
            {"Player A": {"Arsenal"}},
            {"Player A": {"id": 201, "nationality": "England"}},
            {"Arsenal": {201}},
            {201: "Player A"},
            {201: {"Arsenal"}},
        )
        hist = {
            "Legend One": {
                "player_id": "custom:player:legend-one",
                "clubs": ["Real Madrid"],
            }
        }
        stats = {
            "profiles": {
                "202": {"player_id": 202, "name": "Player B", "club": {"clubs": ["Roma"]}},
            }
        }
        with tempfile.TemporaryDirectory() as tmp_dir:
            pkl_path = os.path.join(tmp_dir, ".player_career_db.pkl")
            hist_path = os.path.join(tmp_dir, "historical_careers.json")
            stats_path = os.path.join(tmp_dir, "data", "player_career_stats_summary.json")
            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db, f)
            _write_json(hist_path, hist)
            _write_json(stats_path, stats)

            with mock.patch(
                "scripts.player_catalog_cache._build_unified_career_snapshot",
                wraps=player_catalog_cache._build_unified_career_snapshot,
            ) as mock_build_career:
                idx = player_catalog_cache.load_cached_career_club_index(tmp_dir)
                merged = player_catalog_cache.load_merged_career_db_cached(tmp_dir, pkl_path)
                self.assertEqual(mock_build_career.call_count, 1)
                self.assertEqual(idx["entity_to_clubs"]["202"], frozenset({"Roma"}))
                self.assertIn("Roma", merged[4][202])

            player_catalog_cache.evict_json_cache_path(hist_path)
            self.assertEqual(len(player_catalog_cache._CAREER_SNAPSHOT_CACHE), 0)

    def test_cold_pids_by_norm_name_lightweight_projection_parity_and_invalidation(self):
        from types import MappingProxyType

        players_v1 = [
            "plain string row",
            12345,
            {"Name": "Danilo", "player_id": 145707, "Nationality": "Brazil"},
            {"Name": "Danilo", "player_id": " 725912 ", "Nationality": "Portugal"},
            {"Name": "Hakan Çalhanoğlu", "player_id": 126414, "Nationality": "Turkey"},
            {"Name": "  Ángel   Di\tMaría\n", "player_id": 45320, "Nationality": "Argentina"},
            {"Name": "  Extra   Spaces\tName\n", "player_id": 90001, "Nationality": "England"},
            {"name": "Lowercase Fallback", "player_id": 90002, "Nationality": "Spain"},
            {"Name": "", "name": "Empty Name Fallback", "player_id": 90003, "Nationality": "Italy"},
            {"Name": "Bool True Pid", "player_id": True, "Nationality": "France"},
            {"Name": "Bool False Pid", "player_id": False, "Nationality": "France"},
            {"Name": "None Pid", "player_id": None, "Nationality": "France"},
            {"Name": "Blank Pid", "player_id": "   ", "Nationality": "France"},
            {"Name": "   ", "player_id": 90004, "Nationality": "France"},
        ]
        players_v2 = players_v1 + [
            {"Name": "Bukayo Saka", "player_id": 433177, "Nationality": "England"},
        ]

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            _write_json(ap_path, players_v1)

            with (
                mock.patch(
                    "scripts.player_catalog_cache.build_verifier_player_indexes",
                    wraps=player_catalog_cache.build_verifier_player_indexes,
                ) as mock_build_verifier,
                mock.patch(
                    "scripts.player_catalog_cache._build_resolver_preindexed",
                    wraps=player_catalog_cache._build_resolver_preindexed,
                ) as mock_build_resolver,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_players",
                    wraps=player_catalog_cache._build_canonical_players,
                ) as mock_build_canonical,
                mock.patch(
                    "scripts.player_catalog_cache._build_player_pids_by_norm_name",
                    wraps=player_catalog_cache._build_player_pids_by_norm_name,
                ) as mock_build_light,
            ):
                cold_pids = player_catalog_cache.load_cached_player_pids_by_norm_name(ap_path)
                self.assertEqual(mock_build_verifier.call_count, 0)
                self.assertEqual(mock_build_resolver.call_count, 0)
                self.assertEqual(mock_build_canonical.call_count, 0)
                self.assertEqual(mock_build_light.call_count, 1)
                self.assertIsInstance(cold_pids, MappingProxyType)
                for pids in cold_pids.values():
                    self.assertIsInstance(pids, frozenset)
                with self.assertRaises(TypeError):
                    cold_pids["mutated"] = frozenset({"1"})

                # Second cold-path call hits cache without rebuilding
                cold_pids_cached = player_catalog_cache.load_cached_player_pids_by_norm_name(
                    ap_path
                )
                self.assertIs(cold_pids_cached, cold_pids)
                self.assertEqual(mock_build_light.call_count, 1)
                self.assertEqual(mock_build_verifier.call_count, 0)
                self.assertEqual(mock_build_resolver.call_count, 0)
                self.assertEqual(mock_build_canonical.call_count, 0)

                # Verify exact parity with the unified snapshot's pids_by_norm_name
                snap = player_catalog_cache.load_unified_player_catalog_snapshot(
                    ap_path, root_dir=tmp_dir
                )
                self.assertIs(cold_pids, snap["pids_by_norm_name"])
                self.assertEqual(dict(cold_pids), dict(snap["pids_by_norm_name"]))
                self.assertEqual(cold_pids["danilo"], frozenset({"145707", "725912"}))
                self.assertEqual(cold_pids["hakan calhanoglu"], frozenset({"126414"}))
                self.assertEqual(cold_pids["angel di maria"], frozenset({"45320"}))
                self.assertEqual(cold_pids["extra spaces name"], frozenset({"90001"}))
                self.assertEqual(cold_pids["lowercase fallback"], frozenset({"90002"}))
                self.assertEqual(cold_pids["empty name fallback"], frozenset({"90003"}))
                self.assertNotIn("bool true pid", cold_pids)
                self.assertNotIn("bool false pid", cold_pids)
                self.assertNotIn("none pid", cold_pids)
                self.assertNotIn("blank pid", cold_pids)

            # Invalidation on file modification
            player_catalog_cache.clear_player_catalog_cache()
            pids_v1 = player_catalog_cache.load_cached_player_pids_by_norm_name(ap_path)
            self.assertNotIn("bukayo saka", pids_v1)

            _write_json(ap_path, players_v2)
            st = os.stat(ap_path)
            os.utime(ap_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
            pids_v2 = player_catalog_cache.load_cached_player_pids_by_norm_name(ap_path)
            self.assertEqual(pids_v2["bukayo saka"], frozenset({"433177"}))

            # Invalidation via evict_json_cache_path
            self.assertTrue(player_catalog_cache._DERIVED_STAT_CACHE.get("pids_by_norm_name"))
            player_catalog_cache.evict_json_cache_path(ap_path)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE.get("pids_by_norm_name", {})), 0
            )

            # Invalidation via clear_player_catalog_cache
            player_catalog_cache.load_cached_player_pids_by_norm_name(ap_path)
            self.assertEqual(
                len(player_catalog_cache._DERIVED_STAT_CACHE.get("pids_by_norm_name", {})), 1
            )
            player_catalog_cache.clear_player_catalog_cache()
            self.assertEqual(len(player_catalog_cache._DERIVED_STAT_CACHE), 0)

    def test_warm_unified_snapshot_reused_by_pids_by_norm_name_without_raw_reload(self):
        players = [
            {"Name": "Danilo", "player_id": 145707, "Nationality": "Brazil"},
            {"Name": "Danilo", "player_id": 725912, "Nationality": "Portugal"},
        ]

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            _write_json(ap_path, players)

            snap = player_catalog_cache.load_unified_player_catalog_snapshot(
                ap_path, root_dir=tmp_dir
            )
            # Materialize pids_by_norm_name once on the warm snapshot
            warm_pids = snap["pids_by_norm_name"]

            with (
                mock.patch(
                    "scripts.player_catalog_cache.load_raw_all_players",
                    wraps=player_catalog_cache.load_raw_all_players,
                ) as mock_raw,
                mock.patch(
                    "scripts.player_catalog_cache._build_player_pids_by_norm_name",
                    wraps=player_catalog_cache._build_player_pids_by_norm_name,
                ) as mock_build_light,
            ):
                mol_pids = player_catalog_cache.load_cached_player_pids_by_norm_name(ap_path)
                self.assertEqual(mock_raw.call_count, 0)
                self.assertEqual(mock_build_light.call_count, 0)
                self.assertIs(mol_pids, warm_pids)
                self.assertIs(mol_pids, snap["pids_by_norm_name"])
                self.assertEqual(mol_pids["danilo"], frozenset({"145707", "725912"}))

    def test_lazy_snapshot_view_isolation_regression(self):
        """Reading one view must never trigger construction of any unrelated view or sub-view."""
        from collections.abc import Mapping

        players = [
            {
                "Name": "Hakan Çalhanoğlu",
                "Nationality": "Türkiye",
                "Position": "Midfield",
                "MarketValue": 40000000,
                "peak_market_value": 45000000,
                "player_id": 126414,
                "Aliases": ["Calhanoglu"],
            },
            {
                "Name": "Bukayo Saka",
                "Nationality": "England",
                "Position": "Attack",
                "MarketValue": 140000000,
                "peak_market_value": 150000000,
                "player_id": 433177,
            },
        ]
        cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, players)
            _write_json(cfg_path, cfg)

            def _patch_all_builders():
                return (
                    mock.patch(
                        "scripts.player_catalog_cache.build_verifier_player_indexes",
                        wraps=player_catalog_cache.build_verifier_player_indexes,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_player_pids_by_norm_name",
                        wraps=player_catalog_cache._build_player_pids_by_norm_name,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_resolver_preindexed",
                        wraps=player_catalog_cache._build_resolver_preindexed,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_canonical_players",
                        wraps=player_catalog_cache._build_canonical_players,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_canonical_tat_index",
                        wraps=player_catalog_cache._build_canonical_tat_index,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_canonical_anyone_but_index",
                        wraps=player_catalog_cache._build_canonical_anyone_but_index,
                    ),
                    mock.patch(
                        "scripts.player_catalog_cache._build_canonical_fetch_daily_index",
                        wraps=player_catalog_cache._build_canonical_fetch_daily_index,
                    ),
                )

            # 1) Cold load_unified_player_catalog_snapshot + Mapping metadata checks build 0 views
            p_v, p_p, p_r, p_c, p_tat, p_ab, p_fd = _patch_all_builders()
            with (
                p_v as m_v,
                p_p as m_p,
                p_r as m_r,
                p_c as m_c,
                p_tat as m_tat,
                p_ab as m_ab,
                p_fd as m_fd,
            ):
                snap = player_catalog_cache.load_unified_player_catalog_snapshot(
                    ap_path, root_dir=tmp_dir
                )
                self.assertIsInstance(snap, Mapping)
                self.assertEqual(len(snap), 6)
                self.assertEqual(
                    set(snap.keys()),
                    {
                        "verifier_player_indexes",
                        "pids_by_norm_name",
                        "resolver_preindexed",
                        "canonical_players",
                        "sorted_canonical_players",
                        "canonical_indexes",
                    },
                )
                self.assertIn("verifier_player_indexes", snap)
                self.assertNotIn("nonexistent_view", snap)
                with self.assertRaises(TypeError):
                    snap["verifier_player_indexes"] = {}
                with self.assertRaises(KeyError):
                    _ = snap["nonexistent_view"]
                self.assertEqual(
                    (
                        m_v.call_count,
                        m_p.call_count,
                        m_r.call_count,
                        m_c.call_count,
                        m_tat.call_count,
                        m_ab.call_count,
                        m_fd.call_count,
                    ),
                    (0, 0, 0, 0, 0, 0, 0),
                )
                self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 0)
                self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 0)

            # 2) Cold load_cached_verifier_player_indexes builds ONLY verifier_player_indexes
            player_catalog_cache.clear_player_catalog_cache()
            p_v, p_p, p_r, p_c, p_tat, p_ab, p_fd = _patch_all_builders()
            with (
                p_v as m_v,
                p_p as m_p,
                p_r as m_r,
                p_c as m_c,
                p_tat as m_tat,
                p_ab as m_ab,
                p_fd as m_fd,
            ):
                player_catalog_cache.load_cached_verifier_player_indexes(ap_path)
                self.assertEqual(
                    (
                        m_v.call_count,
                        m_p.call_count,
                        m_r.call_count,
                        m_c.call_count,
                        m_tat.call_count,
                        m_ab.call_count,
                        m_fd.call_count,
                    ),
                    (1, 0, 0, 0, 0, 0, 0),
                )
                self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 0)
                self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 0)

            # 3) Cold load_cached_player_resolver builds ONLY resolver_preindexed
            player_catalog_cache.clear_player_catalog_cache()
            p_v, p_p, p_r, p_c, p_tat, p_ab, p_fd = _patch_all_builders()
            with (
                p_v as m_v,
                p_p as m_p,
                p_r as m_r,
                p_c as m_c,
                p_tat as m_tat,
                p_ab as m_ab,
                p_fd as m_fd,
            ):
                player_catalog_cache.load_cached_player_resolver(path=ap_path, root_dir=tmp_dir)
                self.assertEqual(
                    (
                        m_v.call_count,
                        m_p.call_count,
                        m_r.call_count,
                        m_c.call_count,
                        m_tat.call_count,
                        m_ab.call_count,
                        m_fd.call_count,
                    ),
                    (0, 0, 1, 0, 0, 0, 0),
                )
                self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 0)
                self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 0)

            # 4) Cold load_canonical_player_indexes(path)["tat"] builds ONLY canonical chain + tat
            player_catalog_cache.clear_player_catalog_cache()
            p_v, p_p, p_r, p_c, p_tat, p_ab, p_fd = _patch_all_builders()
            with (
                p_v as m_v,
                p_p as m_p,
                p_r as m_r,
                p_c as m_c,
                p_tat as m_tat,
                p_ab as m_ab,
                p_fd as m_fd,
            ):
                c_idx = player_catalog_cache.load_canonical_player_indexes(
                    ap_path, root_dir=tmp_dir
                )
                self.assertIsInstance(c_idx, Mapping)
                self.assertIn("tat", c_idx)
                self.assertIn("anyone_but", c_idx)
                self.assertIn("fetch_daily", c_idx)
                self.assertNotIn("unknown", c_idx)
                with self.assertRaises(TypeError):
                    c_idx["tat"] = ()
                with self.assertRaises(KeyError):
                    _ = c_idx["unknown"]
                _ = c_idx["tat"]
                self.assertEqual(
                    (
                        m_v.call_count,
                        m_p.call_count,
                        m_r.call_count,
                        m_c.call_count,
                        m_tat.call_count,
                        m_ab.call_count,
                        m_fd.call_count,
                    ),
                    (0, 0, 0, 1, 1, 0, 0),
                )
                self.assertEqual(len(player_catalog_cache._CANONICAL_CACHE), 1)
                self.assertEqual(len(player_catalog_cache._SORTED_CANONICAL_CACHE), 1)

    def test_lazy_snapshot_full_output_parity_edge_cases(self):
        """Verify exact output parity across all 6 views and 3 canonical sub-views on tricky edge cases."""
        from scripts.alias_utils import CanonicalPlayerResolver

        players = [
            "Legacy String Player",
            {
                "Name": "Hakan Çalhanoğlu",
                "Nationality": "Türkiye",
                "Position": "Midfield",
                "MarketValue": 40000000,
                "peak_market_value": 45000000,
                "player_id": 126414,
                "Aliases": ["Calhanoglu"],
            },
            # Duplicate numeric player_id with higher peak_market_value and extra alias
            {
                "Name": "Hakan Calhanoglu",
                "Nationality": "Turkey",
                "Position": "Midfield",
                "MarketValue": 35000000,
                "peak_market_value": 50000000,
                "player_id": 126414,
                "Aliases": ["Hakan C."],
            },
            # Same-nationality homonyms with equal MarketValue to exercise tie-breaking
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 10000000,
                "peak_market_value": 20000000,
                "player_id": 145707,
            },
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 25000000,
                "peak_market_value": 30000000,
                "player_id": 725912,
            },
            # Tie-breaking on identical MarketValue and same alias in anyone_but
            {
                "Name": "Zeta Player",
                "Nationality": "Spain",
                "Position": "Forward",
                "MarketValue": 12000000,
                "peak_market_value": 15000000,
                "player_id": 900010,
                "Aliases": ["Shared Alias"],
            },
            {
                "Name": "Alpha Tie",
                "Nationality": "Spain",
                "Position": "Forward",
                "MarketValue": 12000000,
                "peak_market_value": 14000000,
                "player_id": 900011,
                "Aliases": ["Shared Alias"],
            },
            # Hidden player (excluded from canonical views, still present in raw verifier/resolver)
            {
                "Name": "Hidden Ghost",
                "Nationality": "England",
                "Position": "Forward",
                "MarketValue": 1000000,
                "player_id": 900099,
            },
        ]
        cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {
                "groups": [
                    {
                        "display_name": "Hakan Çalhanoğlu",
                        "aliases": ["Turkish Maestro"],
                        "player_ids": [126414],
                    },
                    {
                        "display_name": "Configured Legend",
                        "aliases": ["The Legend"],
                    },
                ],
                "hidden": ["Hidden Ghost"],
            },
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, players)
            _write_json(cfg_path, cfg)

            snap = player_catalog_cache.load_unified_player_catalog_snapshot(
                ap_path, root_dir=tmp_dir
            )

            # 1) verifier_player_indexes parity with standalone build_verifier_player_indexes
            expected_verifier = player_catalog_cache.build_verifier_player_indexes(players)
            self.assertEqual(dict(snap["verifier_player_indexes"]), dict(expected_verifier))

            # 2) pids_by_norm_name parity
            self.assertEqual(snap["pids_by_norm_name"]["danilo"], frozenset({"145707", "725912"}))
            self.assertEqual(snap["pids_by_norm_name"]["hakan calhanoglu"], frozenset({"126414"}))

            # 3) resolver_preindexed parity with direct CanonicalPlayerResolver
            direct_resolver = CanonicalPlayerResolver(
                all_players=players, aliases_config=cfg, root_dir=tmp_dir
            )
            cached_resolver = player_catalog_cache.load_cached_player_resolver(
                path=ap_path, root_dir=tmp_dir
            )
            self.assertEqual(cached_resolver.id_to_name, direct_resolver.id_to_name)
            self.assertEqual(cached_resolver.id_to_norm_aliases, direct_resolver.id_to_norm_aliases)
            self.assertEqual(cached_resolver.config_alias_map, direct_resolver.config_alias_map)
            self.assertIn("turkish maestro", cached_resolver.id_to_norm_aliases["126414"])

            # 4) canonical_players: hidden filtered, duplicate ID merged with max peak_market_value,
            #    non-ASCII display name preserved, configured group added
            canon_by_id = {
                str(p["player_id"]): p for p in snap["canonical_players"] if isinstance(p, dict)
            }
            self.assertNotIn("900099", canon_by_id)
            hakan = canon_by_id["126414"]
            self.assertEqual(hakan["Name"], "Hakan Çalhanoğlu")
            self.assertEqual(hakan["Nationality"], "Turkey")
            self.assertEqual(hakan["MarketValue"], 40000000)
            self.assertEqual(hakan["peak_market_value"], 50000000)
            self.assertIn("Turkish Maestro", hakan["Aliases"])
            self.assertIn("Hakan C.", hakan["Aliases"])
            self.assertTrue(
                any(
                    isinstance(p, dict) and p.get("Name") == "Configured Legend"
                    for p in snap["canonical_players"]
                )
            )

            # 5) sorted_canonical_players ordering
            sorted_names = [
                p["Name"] for p in snap["sorted_canonical_players"] if isinstance(p, dict)
            ]
            self.assertEqual(sorted_names[0], "Hakan Çalhanoğlu")
            self.assertEqual(sorted_names[1], "Danilo")
            self.assertLess(sorted_names.index("Alpha Tie"), sorted_names.index("Zeta Player"))

            # 6) canonical_indexes sub-views (tat, anyone_but, fetch_daily)
            ci = snap["canonical_indexes"]
            tat_by_name, tat_by_id = ci["tat"]
            self.assertEqual(tat_by_name["Hakan Çalhanoğlu"]["Nationality"], "Turkey")
            self.assertEqual(tat_by_name["Danilo"]["player_id"], 725912)
            self.assertEqual(tat_by_id["126414"]["peak_market_value"], 50000000)

            ab_players, ab_by_id, ab_by_norm_nat = ci["anyone_but"]
            self.assertEqual(ab_by_id["126414"]["peak_market_value"], 50000000.0)
            self.assertEqual(ab_players["Danilo"]["market_value"], 25000000.0)
            # Equal MarketValue tie-breaking picks lexicographically earlier name ("Alpha Tie")
            self.assertEqual(ab_by_norm_nat[("shared alias", "Spain")]["name"], "Alpha Tie")

            fd_by_name_nat, fd_by_name, fd_by_id = ci["fetch_daily"]
            self.assertEqual(fd_by_id["126414"]["Name"], "Hakan Çalhanoğlu")
            self.assertEqual(
                [p["Name"] for p in fd_by_name["shared alias"]],
                ["Alpha Tie", "Zeta Player"],
            )
            self.assertEqual(
                [p["player_id"] for p in fd_by_name_nat[("danilo", "brazil")]],
                [725912, 145707],
            )

    def test_lazy_snapshot_concurrent_reads_build_each_view_once(self):
        """Concurrent threads reading the same lazy view must build it at most once."""
        from concurrent.futures import ThreadPoolExecutor

        players = [
            {
                "Name": f"Player {i}",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 1000000 * (i + 1),
                "player_id": 50000 + i,
            }
            for i in range(50)
        ]
        cfg = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }

        with tempfile.TemporaryDirectory() as tmp_dir:
            ap_path = os.path.join(tmp_dir, "all_players.json")
            cfg_path = os.path.join(tmp_dir, "data", "aliases_config.json")
            _write_json(ap_path, players)
            _write_json(cfg_path, cfg)

            snap = player_catalog_cache.load_unified_player_catalog_snapshot(
                ap_path, root_dir=tmp_dir
            )

            with (
                mock.patch(
                    "scripts.player_catalog_cache.build_verifier_player_indexes",
                    wraps=player_catalog_cache.build_verifier_player_indexes,
                ) as mock_verifier,
                mock.patch(
                    "scripts.player_catalog_cache._build_canonical_tat_index",
                    wraps=player_catalog_cache._build_canonical_tat_index,
                ) as mock_tat,
            ):
                with ThreadPoolExecutor(max_workers=8) as pool:
                    v_results = list(pool.map(lambda _: snap["verifier_player_indexes"], range(16)))
                    tat_results = list(
                        pool.map(lambda _: snap["canonical_indexes"]["tat"], range(16))
                    )

                self.assertEqual(mock_verifier.call_count, 1)
                self.assertEqual(mock_tat.call_count, 1)
                for res in v_results[1:]:
                    self.assertIs(res, v_results[0])
                for res in tat_results[1:]:
                    self.assertIs(res, tat_results[0])


if __name__ == "__main__":
    unittest.main()
