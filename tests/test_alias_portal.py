"""
tests/test_alias_portal.py

Automated test suite verifying:
1. alias_utils: config load/save, alias mapping, hidden clubs & hidden players filtering.
2. alias_portal: Flask API endpoints (/api/config, /api/search/clubs, /api/search/players).
3. Pipeline integration with build_transfer_datasets and fetch_daily.
"""

import os
import re
import sys
import json
import tempfile
import unittest
from unittest.mock import patch, MagicMock

# Ensure repo root is on sys.path
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts.alias_utils import (
    load_aliases_config,
    get_club_alias_map,
    get_player_alias_map,
    get_hidden_clubs,
    get_hidden_players,
    filter_and_canonicalize_clubs,
    filter_and_canonicalize_players,
    filter_hidden_players,
    is_womens_club_name,
    is_youth_or_reserve_club_name,
    normalize_search_text,
    validate_aliases_config,
)
from scripts.alias_portal import (
    app,
    CSRF_TOKEN,
    VERIFY_DAILY_PUZZLES_FLAGS,
    YouthClubAliasError,
    _sanitize_groups,
    reset_sync_status,
)


class TestAliasPortal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from scripts.alias_utils import get_config_path
        import scripts.alias_portal as ap

        cls.cfg_path = get_config_path()
        cls.original_content = None
        if os.path.exists(cls.cfg_path):
            with open(cls.cfg_path, "r", encoding="utf-8") as f:
                cls.original_content = f.read()

        # Seed test catalog with curated test fixtures for sub-second test runs
        test_catalog = []
        for ent in ap.CURATED_ENTITIES:
            item = dict(ent)
            item["norm_name"] = ap.normalize_search_text(item["Name"])
            item["norm_full"] = ap.normalize_search_text(item.get("FullName", item["Name"]))
            test_catalog.append(item)

        test_catalog.append(
            {
                "Name": "Lionel Messi",
                "FullName": "Lionel Andrés Messi",
                "DOB": "1987-06-24",
                "Nationality": "Argentina",
                "Position": "Right Winger",
                "Clubs": "Barcelona, Paris Saint-Germain, Inter Miami",
                "MarketValue": 35000000,
                "norm_name": ap.normalize_search_text("Lionel Messi"),
                "norm_full": ap.normalize_search_text("Lionel Andrés Messi"),
            }
        )
        test_catalog.append(
            {
                "Name": "Ángel Di María",
                "FullName": "Ángel Fabián Di María",
                "DOB": "1988-02-14",
                "Nationality": "Argentina",
                "Position": "Right Winger",
                "Clubs": "Benfica, Real Madrid, Manchester United, Paris Saint-Germain, Juventus",
                "MarketValue": 4000000,
                "norm_name": ap.normalize_search_text("Ángel Di María"),
                "norm_full": ap.normalize_search_text("Ángel Fabián Di María"),
            }
        )
        ap.CACHED_PLAYER_CATALOG = test_catalog

    @classmethod
    def tearDownClass(cls):
        if cls.original_content is not None and os.path.exists(cls.cfg_path):
            with open(cls.cfg_path, "w", encoding="utf-8") as f:
                f.write(cls.original_content)

    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        if self.original_content is not None and os.path.exists(self.cfg_path):
            with open(self.cfg_path, "w", encoding="utf-8") as f:
                f.write(self.original_content)

    def _post_headers(self, origin="http://localhost", token=None):
        headers = {"Origin": origin}
        if token is None:
            headers["X-CSRF-Token"] = CSRF_TOKEN
        elif token != "":
            headers["X-CSRF-Token"] = token
        return headers

    def test_alias_mapping(self):
        mock_config = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "Manchester City",
                        "aliases": ["Man City", "Man. City"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Bayern Munich",
                        "aliases": ["FC Bayern", "Bayern München"],
                        "hidden": True,
                    },
                ],
                "hidden_standalone": ["Obscure FC"],
            },
            "players": {"hidden": ["Noisy Player 1"]},
        }

        alias_map = get_club_alias_map(mock_config)
        self.assertEqual(alias_map["Man City"], "Manchester City")
        self.assertEqual(alias_map["Man. City"], "Manchester City")
        self.assertEqual(alias_map["Manchester City"], "Manchester City")
        self.assertEqual(alias_map["FC Bayern"], "Bayern Munich")

        hidden_clubs = get_hidden_clubs(mock_config)
        self.assertIn("Bayern Munich", hidden_clubs)
        self.assertIn("FC Bayern", hidden_clubs)
        self.assertIn("Obscure FC", hidden_clubs)
        self.assertNotIn("Manchester City", hidden_clubs)

        hidden_players = get_hidden_players(mock_config)
        self.assertIn("Noisy Player 1", hidden_players)
        self.assertNotIn("Lionel Messi", hidden_players)

    def test_filter_and_canonicalize_clubs(self):
        mock_config = {
            "version": 1,
            "clubs": {
                "groups": [
                    {"display_name": "Manchester City", "aliases": ["Man City"], "hidden": False},
                    {"display_name": "Fake Club", "aliases": ["FC Fake"], "hidden": True},
                ],
                "hidden_standalone": ["Hidden FC"],
            },
            "players": {"hidden": []},
        }

        raw_clubs = ["Man City", "Arsenal", "FC Fake", "Hidden FC", "Manchester City", "Chelsea"]
        cleaned = filter_and_canonicalize_clubs(raw_clubs, mock_config)

        # Man City should become Manchester City; duplicates removed; Fake Club & Hidden FC removed
        self.assertEqual(cleaned, ["Manchester City", "Arsenal", "Chelsea"])

    def test_filter_hidden_players(self):
        mock_config = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"hidden": ["Bad Player", "Spam Name"]},
        }

        players = [
            {"Name": "Good Player", "MarketValue": 100},
            {"Name": "Bad Player", "MarketValue": 50},
            {"Name": "Another Player", "MarketValue": 75},
            {"Name": "spam name", "MarketValue": 10},
        ]

        filtered = filter_hidden_players(players, mock_config)
        self.assertEqual(len(filtered), 2)
        names = [p["Name"] for p in filtered]
        self.assertIn("Good Player", names)
        self.assertIn("Another Player", names)

    def test_api_config(self):
        res = self.client.get("/api/config")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertEqual(data["status"], "success")
        self.assertIn("config", data)
        self.assertIn("clubs", data["config"])

    def test_normalize_search_text(self):
        self.assertEqual(normalize_search_text("Nürnberg"), "nurnberg")
        self.assertEqual(
            normalize_search_text("Borussia Mönchengladbach"), "borussia monchengladbach"
        )
        self.assertEqual(normalize_search_text("Al-Nassr"), "al nassr")
        self.assertEqual(normalize_search_text("Ángel Di María"), "angel di maria")
        self.assertEqual(normalize_search_text("Kenan Yıldız"), "kenan yildiz")
        self.assertEqual(normalize_search_text("Rıdvan Yılmaz"), "ridvan yilmaz")
        self.assertEqual(normalize_search_text("Çınar Yıldızlı"), "cinar yildizli")
        self.assertEqual(normalize_search_text("İstanbul"), "istanbul")

    def test_api_search_clubs(self):
        res = self.client.get("/api/search/clubs?q=madrid&limit=5")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertIsInstance(data, list)
        self.assertTrue(any("Madrid" in item for item in data))

        # Test accent-insensitive search: "nurnberg" matches "1. FC Nürnberg"
        res_nurn = self.client.get("/api/search/clubs?q=nurnberg&limit=5")
        self.assertEqual(res_nurn.status_code, 200)
        data_nurn = json.loads(res_nurn.data)
        self.assertTrue(any("Nürnberg" in item or "Nuremberg" in item for item in data_nurn))

        # Test accent-insensitive search: "monchengladbach" matches "Borussia Mönchengladbach"
        res_gladbach = self.client.get("/api/search/clubs?q=monchengladbach&limit=5")
        self.assertEqual(res_gladbach.status_code, 200)
        data_gladbach = json.loads(res_gladbach.data)
        self.assertTrue(any("Mönchengladbach" in item for item in data_gladbach))

    def test_api_search_players(self):
        res = self.client.get("/api/search/players?q=messi&limit=5")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertIsInstance(data, list)
        self.assertTrue(
            any("Messi" in (p.get("Name", "") if isinstance(p, dict) else p) for p in data)
        )

        # Test accent-insensitive search: "di maria" matches "Ángel Di María"
        res_maria = self.client.get("/api/search/players?q=di maria&limit=5")
        self.assertEqual(res_maria.status_code, 200)
        data_maria = json.loads(res_maria.data)
        self.assertTrue(
            any(
                "Di María" in (p.get("Name", "") if isinstance(p, dict) else p)
                or "Di Maria" in (p.get("Name", "") if isinstance(p, dict) else p)
                for p in data_maria
            )
        )

        # Test alias search: "rafael alcantara" matches Rafinha / Rafael Alcântara
        res_raf = self.client.get("/api/search/players?q=rafael alcantara&limit=5")
        self.assertEqual(res_raf.status_code, 200)
        data_raf = json.loads(res_raf.data)
        self.assertTrue(len(data_raf) > 0)
        self.assertTrue(
            any("Rafael Alc" in (p.get("Name", "") if isinstance(p, dict) else p) for p in data_raf)
        )

    def test_player_alias_mapping_and_canonicalization(self):
        mock_config = {
            "version": 1,
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {
                "groups": [
                    {
                        "display_name": "Raphinha",
                        "aliases": ["Raphael Dias Belloli", "R. Belloli"],
                        "hidden": False,
                    },
                    {"display_name": "Secret Player", "aliases": ["Alias Secret"], "hidden": True},
                ],
                "hidden": ["Banned Player"],
            },
        }
        alias_map = get_player_alias_map(mock_config)
        self.assertEqual(alias_map.get("Raphael Dias Belloli"), "Raphinha")
        self.assertEqual(alias_map.get("R. Belloli"), "Raphinha")
        self.assertEqual(alias_map.get("Raphinha"), "Raphinha")

        raw_players = [
            "Raphael Dias Belloli",
            "Banned Player",
            "Secret Player",
            "Alias Secret",
            "Lionel Messi",
        ]
        filtered = filter_and_canonicalize_players(raw_players, mock_config)
        self.assertEqual(filtered, ["Raphinha", "Lionel Messi"])

        # Dict format
        dict_players = [
            {"Name": "Raphael Dias Belloli", "Goals": 10},
            {"Name": "Banned Player", "Goals": 5},
            {"Name": "Lionel Messi", "Goals": 30},
        ]
        filtered_dicts = filter_and_canonicalize_players(dict_players, mock_config)
        self.assertEqual(len(filtered_dicts), 2)
        self.assertEqual(filtered_dicts[0]["Name"], "Raphinha")
        self.assertEqual(filtered_dicts[1]["Name"], "Lionel Messi")

    def test_separate_alias_function(self):
        from scripts.alias_utils import separate_alias

        mock_config = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "Sporting CP",
                        "aliases": ["Sporting Lisbon", "Sporting Portugal"],
                        "hidden": False,
                    }
                ],
                "hidden_standalone": [],
            },
            "players": {
                "groups": [
                    {
                        "display_name": "Rafinha",
                        "aliases": ["Rafinha Alcantara", "Rafael Alcantara"],
                        "hidden": False,
                    }
                ],
                "hidden": [],
            },
        }

        # Separate club alias
        success, msg, cfg = separate_alias(
            "clubs",
            "Sporting CP",
            "Sporting Portugal",
            new_display_name="Sporting Portugal",
            config=mock_config,
        )
        self.assertTrue(success)
        sporting_group = next(
            g for g in cfg["clubs"]["groups"] if g["display_name"] == "Sporting CP"
        )
        self.assertNotIn("Sporting Portugal", sporting_group["aliases"])
        self.assertIn("Sporting Lisbon", sporting_group["aliases"])
        new_group = next(
            (g for g in cfg["clubs"]["groups"] if g["display_name"] == "Sporting Portugal"), None
        )
        self.assertIsNotNone(new_group)

        # Separate player alias
        success_p, msg_p, cfg_p = separate_alias(
            "players",
            "Rafinha",
            "Rafinha Alcantara",
            new_display_name="Rafinha Alcantara",
            config=mock_config,
        )
        self.assertTrue(success_p)
        rafinha_group = next(
            g for g in cfg_p["players"]["groups"] if g["display_name"] == "Rafinha"
        )
        self.assertNotIn("Rafinha Alcantara", rafinha_group["aliases"])
        self.assertIn("Rafael Alcantara", rafinha_group["aliases"])
        new_p_group = next(
            (g for g in cfg_p["players"]["groups"] if g["display_name"] == "Rafinha Alcantara"),
            None,
        )
        self.assertIsNotNone(new_p_group)

    def test_api_separate_alias_endpoint(self):
        # Create a temporary group in config
        curr_res = self.client.get("/api/config")
        curr_data = json.loads(curr_res.data)["config"]

        test_group = {
            "display_name": "Temp Test Club",
            "aliases": ["Temp Sub Alias"],
            "hidden": False,
        }
        curr_data["clubs"]["groups"].append(test_group)
        save_res = self.client.post("/api/config", json=curr_data, headers=self._post_headers())
        self.assertEqual(save_res.status_code, 200)

        # Test separation
        sep_res = self.client.post(
            "/api/alias/separate",
            json={
                "entity_type": "clubs",
                "group_display_name": "Temp Test Club",
                "alias_to_separate": "Temp Sub Alias",
                "new_display_name": "Temp Sub Alias",
            },
            headers=self._post_headers(),
        )
        self.assertEqual(sep_res.status_code, 200)
        sep_json = json.loads(sep_res.data)
        self.assertEqual(sep_json["status"], "success")

        # Cleanup
        clean_res = self.client.get("/api/config")
        clean_data = json.loads(clean_res.data)["config"]
        clean_data["clubs"]["groups"] = [
            g
            for g in clean_data["clubs"]["groups"]
            if g["display_name"] not in ("Temp Test Club", "Temp Sub Alias")
        ]
        self.client.post("/api/config", json=clean_data, headers=self._post_headers())

    def test_api_disambiguation_candidates(self):
        res = self.client.get("/api/players/disambiguation-candidates")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertIsInstance(data, list)
        # Verify Rafinha and Fernandinho are found in disambiguation candidates
        names = [c["name"] for c in data]
        self.assertIn("Rafinha", names)
        self.assertIn("Fernandinho", names)

    def test_api_search_players_rich_details_and_homonyms(self):
        # Search for "fernandinho"
        res = self.client.get("/api/search/players?q=fernandinho&limit=10")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertIsInstance(data, list)
        self.assertTrue(len(data) >= 2, f"Expected multiple distinct Fernandinhos, got {len(data)}")

        # Verify all items have rich details: Name, FullName, DOB, Position, Clubs
        for p in data:
            self.assertTrue(any(n in p["Name"] for n in ("Fernandinho", "Édis Baise", "Fernando")))
            self.assertIn("FullName", p)
            self.assertIn("DOB", p)
            self.assertIn("Position", p)
            self.assertIn("Clubs", p)

        # Verify Man City Fernandinho (Fernando Luiz Roza) is present with clubs
        man_city_f = next(
            (
                p
                for p in data
                if "Manchester City" in p["Clubs"] or "Fernando Luiz Roza" in p["FullName"]
            ),
            None,
        )
        self.assertIsNotNone(man_city_f)
        self.assertEqual(man_city_f["FullName"], "Fernando Luiz Roza")
        self.assertIn("Shakhtar", man_city_f["Clubs"])

    def test_rich_hidden_players_config(self):
        # Test saving rich player objects in config without collapsing
        mock_rich_hidden = [
            {
                "Name": "Fernandinho",
                "FullName": "Fernando Luiz Roza",
                "DOB": "1985-05-04",
                "Nationality": "Brazil",
                "Position": "Defensive Midfield",
                "Clubs": "Manchester City, Shakhtar Donetsk",
            },
            {
                "Name": "Fernandinho",
                "FullName": "Édis Baise / Fernandinho",
                "DOB": "1985-11-25",
                "Nationality": "Brazil",
                "Position": "Left Winger",
                "Clubs": "Hellas Verona, Grêmio",
            },
        ]

        # Save config with rich hidden players
        curr_res = self.client.get("/api/config")
        curr_cfg = json.loads(curr_res.data)["config"]
        orig_hidden = list(curr_cfg["players"].get("hidden", []))

        curr_cfg["players"]["hidden"] = mock_rich_hidden
        save_res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(save_res.status_code, 200)
        saved_cfg = json.loads(save_res.data)["config"]

        # Verify both distinct Fernandinhos are preserved
        self.assertEqual(len(saved_cfg["players"]["hidden"]), 2)
        self.assertEqual(saved_cfg["players"]["hidden"][0]["FullName"], "Fernando Luiz Roza")
        self.assertEqual(saved_cfg["players"]["hidden"][1]["FullName"], "Édis Baise / Fernandinho")

        # Verify get_hidden_players returns both names
        hidden_set = get_hidden_players(saved_cfg)
        self.assertIn("Fernandinho", hidden_set)
        self.assertIn("Fernando Luiz Roza", hidden_set)

        # Cleanup
        curr_cfg["players"]["hidden"] = orig_hidden
        self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())

    def test_all_homonym_player_aliases_configured(self):
        """Verify orphaned '(All)' player groups are pruned from data/aliases_config.json while legacy '(All)' config inputs remain safely handled."""
        cfg = load_aliases_config()
        player_groups = cfg.get("players", {}).get("groups", [])
        orphaned_all = [
            g["display_name"]
            for g in player_groups
            if str(g.get("display_name") or "").strip().lower().endswith("(all)")
        ]
        self.assertEqual(
            orphaned_all,
            [],
            f"Expected 0 orphaned '(All)' player groups in data/aliases_config.json, found {len(orphaned_all)}",
        )
        display_names = {g.get("display_name") for g in player_groups}
        self.assertIn("Edin Dzeko", display_names)
        self.assertIn("Rafinha", display_names)

        # Verify filter_and_canonicalize_players still safely handles legacy '(All)' config groups
        legacy_cfg = {
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {
                "groups": [
                    {
                        "display_name": "Fernandinho (All)",
                        "aliases": ["Fernandinho"],
                        "hidden": False,
                    }
                ],
                "hidden": [],
            },
        }
        raw_list = [
            {
                "Name": "Fernandinho",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 80000000,
            },
            {
                "Name": "Robert Lewandowski",
                "Nationality": "Poland",
                "Position": "Attack",
                "MarketValue": 30000000,
            },
        ]
        canon_list = filter_and_canonicalize_players(raw_list, legacy_cfg)
        names = [p["Name"] for p in canon_list if isinstance(p, dict)]
        self.assertIn("Fernandinho (All)", names)
        self.assertIn("Robert Lewandowski", names)

        f_item = next(
            p for p in canon_list if isinstance(p, dict) and p["Name"] == "Fernandinho (All)"
        )
        self.assertIn("Fernandinho", f_item.get("Aliases", []))

    def test_portal_binds_loopback_only(self):
        portal_path = os.path.join(ROOT_DIR, "scripts", "alias_portal.py")
        with open(portal_path, "r", encoding="utf-8") as f:
            source = f.read()
        self.assertIn('app.run(host="127.0.0.1"', source)
        self.assertNotIn('app.run(host="0.0.0.0"', source)

    def test_index_embeds_csrf_token_and_fetch_headers(self):
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        html = res.get_data(as_text=True)
        self.assertIn(f'const CSRF_TOKEN = "{CSRF_TOKEN}";', html)
        self.assertGreaterEqual(html.count("'X-CSRF-Token': CSRF_TOKEN"), 3)

    def test_post_endpoints_reject_cross_origin_and_text_plain(self):
        before_content = None
        if os.path.exists(self.cfg_path):
            with open(self.cfg_path, "r", encoding="utf-8") as f:
                before_content = f.read()

        payload = json.dumps(
            {
                "version": 1,
                "clubs": {"groups": [], "hidden_standalone": []},
                "players": {"groups": [], "hidden": []},
            }
        )

        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            for endpoint in ("/api/config", "/api/alias/separate", "/api/sync-games"):
                res = self.client.post(
                    endpoint,
                    base_url="http://127.0.0.1:5050",
                    data=payload,
                    content_type="text/plain",
                    headers={"Origin": "https://untrusted.example"},
                )
                self.assertIn(
                    res.status_code,
                    (403, 415),
                    f"{endpoint} should reject cross-origin text/plain POST",
                )
            mock_run.assert_not_called()

        if before_content is not None:
            with open(self.cfg_path, "r", encoding="utf-8") as f:
                self.assertEqual(f.read(), before_content)

    def test_post_endpoints_reject_non_json_content_type_with_415(self):
        headers = self._post_headers(origin="http://127.0.0.1:5050")
        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            for endpoint in ("/api/config", "/api/alias/separate", "/api/sync-games"):
                res = self.client.post(
                    endpoint,
                    base_url="http://127.0.0.1:5050",
                    data='{"version": 1}',
                    content_type="text/plain",
                    headers=headers,
                )
                self.assertEqual(
                    res.status_code, 415, f"{endpoint} should return 415 for text/plain"
                )
            mock_run.assert_not_called()

    def test_post_endpoints_enforce_host_origin_and_csrf_token(self):
        # Missing CSRF token -> 403
        res_no_token = self.client.post(
            "/api/config",
            base_url="http://127.0.0.1:5050",
            json={"version": 1},
            headers={"Origin": "http://127.0.0.1:5050"},
        )
        self.assertEqual(res_no_token.status_code, 403)

        # Wrong CSRF token -> 403
        res_bad_token = self.client.post(
            "/api/config",
            base_url="http://127.0.0.1:5050",
            json={"version": 1},
            headers={"Origin": "http://127.0.0.1:5050", "X-CSRF-Token": "wrong-token"},
        )
        self.assertEqual(res_bad_token.status_code, 403)

        # Missing Origin -> 403
        res_no_origin = self.client.post(
            "/api/config",
            base_url="http://127.0.0.1:5050",
            json={"version": 1},
            headers={"X-CSRF-Token": CSRF_TOKEN},
        )
        self.assertEqual(res_no_origin.status_code, 403)

        # Cross-origin Origin -> 403
        res_bad_origin = self.client.post(
            "/api/config",
            base_url="http://127.0.0.1:5050",
            json={"version": 1},
            headers={"Origin": "https://untrusted.example", "X-CSRF-Token": CSRF_TOKEN},
        )
        self.assertEqual(res_bad_origin.status_code, 403)

        # Non-loopback Host -> 403
        res_bad_host = self.client.post(
            "/api/config",
            base_url="http://192.168.1.50:5050",
            json={"version": 1},
            headers={"Origin": "http://192.168.1.50:5050", "X-CSRF-Token": CSRF_TOKEN},
        )
        self.assertEqual(res_bad_host.status_code, 403)

        # Legitimate POST from http://127.0.0.1:5050 and http://localhost:5050 -> 200
        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        for local_origin in ("http://127.0.0.1:5050", "http://localhost:5050"):
            res_ok = self.client.post(
                "/api/config",
                base_url=local_origin,
                json=curr_cfg,
                headers={"Origin": local_origin, "X-CSRF-Token": CSRF_TOKEN},
            )
            self.assertEqual(
                res_ok.status_code, 200, f"Expected 200 for legitimate POST from {local_origin}"
            )

        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            mock_run.return_value = MagicMock(returncode=0, stdout="", stderr="")
            res_sync = self.client.post(
                "/api/sync-games",
                base_url="http://localhost:5050",
                json={},
                headers={"Origin": "http://localhost:5050", "X-CSRF-Token": CSRF_TOKEN},
            )
            self.assertEqual(res_sync.status_code, 200)
            self.assertEqual(mock_run.call_count, 2)
            self.assertEqual(mock_run.call_args_list[0].args[0][1:], ["fetch_daily.py"])
            self.assertEqual(
                mock_run.call_args_list[1].args[0][1:],
                [
                    "scripts/verify_daily_puzzles.py",
                    "--no-ai-guard",
                    "--audit-master-entities",
                    "--no-fix",
                    "--no-report-sheet",
                    "--dry-run",
                ],
            )

    def test_compile_game_escapes_inline_script_json(self):
        import fetch_daily

        with tempfile.TemporaryDirectory() as tmpdir:
            tpl_dir = os.path.join(tmpdir, "templates")
            out_dir = os.path.join(tmpdir, "games")
            es_out_dir = os.path.join(tmpdir, "es", "games")
            os.makedirs(tpl_dir, exist_ok=True)
            os.makedirs(out_dir, exist_ok=True)
            os.makedirs(es_out_dir, exist_ok=True)

            tpl_path = os.path.join(tpl_dir, "xss_test_template.html")
            with open(tpl_path, "w", encoding="utf-8") as f:
                f.write(
                    "<!doctype html><html><head><title>T</title></head><body><!-- Micro-interaction Script --></body></html>"
                )

            malicious_game_data = {
                "player": "Evil </script><script>alert(1)</script> & Co",
                "club": "FC <Test> & Friends",
            }
            malicious_extra = {
                "ALL_CLUBS": json.dumps(["Real </script><img src=x>", "A & B"], ensure_ascii=False),
            }

            def fake_loader(_content_id):
                return malicious_game_data, malicious_extra

            game_cfg = {
                "id": "xss_test",
                "templateFile": "xss_test_template.html",
                "note": "Note </script> & <tag>",
            }

            with (
                patch.object(fetch_daily, "TEMPLATES_DIR", tpl_dir),
                patch.object(fetch_daily, "OUTPUT_DIR", out_dir),
                patch.object(fetch_daily, "ES_OUTPUT_DIR", es_out_dir),
                patch.dict(fetch_daily.GAME_LOADERS, {"xss_test": fake_loader}),
                patch.dict(fetch_daily.GAME_DATA_VAR, {"xss_test": "DAILY_GAME"}),
                patch.object(
                    fetch_daily.build_geo_surfaces,
                    "inject_game_geo_blocks",
                    side_effect=lambda html, *a, **kw: html,
                ),
                patch.object(
                    fetch_daily.build_geo_surfaces,
                    "inject_game_static_links",
                    side_effect=lambda html, *a, **kw: html,
                ),
                patch.object(
                    fetch_daily,
                    "render_head_metadata_and_jsonld",
                    side_effect=lambda html, *a, **kw: html,
                ),
                patch.object(
                    fetch_daily, "inject_asset_version", side_effect=lambda html, *a, **kw: html
                ),
                patch.object(
                    fetch_daily, "localize_for_spanish", side_effect=lambda html, *a, **kw: html
                ),
            ):
                ok = fetch_daily.compile_game(game_cfg, puzzle_num=1, day_offset=0, all_games=[])
                self.assertTrue(ok)

            compiled_path = os.path.join(out_dir, "xss_test.html")
            with open(compiled_path, "r", encoding="utf-8") as f:
                compiled_html = f.read()

            match = re.search(
                r'<script id="daily-game-data">(.*?)</script>',
                compiled_html,
                flags=re.DOTALL,
            )
            self.assertIsNotNone(match, "Expected <script id='daily-game-data'> block")
            script_body = match.group(1)
            self.assertNotIn("</script>", script_body.lower())
            self.assertNotIn("</", script_body)
            self.assertNotIn("<", script_body)
            self.assertNotIn(">", script_body)
            self.assertNotIn("&", script_body)

            # Verify escaped JSON still decodes back to the exact original payloads
            game_data_match = re.search(r"const DAILY_GAME = (\{.*?\});", script_body)
            self.assertIsNotNone(game_data_match)
            self.assertEqual(json.loads(game_data_match.group(1)), malicious_game_data)

            clubs_match = re.search(r"const ALL_CLUBS = (\[.*?\]);", script_body)
            self.assertIsNotNone(clubs_match)
            self.assertEqual(
                json.loads(clubs_match.group(1)), ["Real </script><img src=x>", "A & B"]
            )

    def test_is_youth_or_reserve_club_name_flags_audited_35_and_allows_senior_clubs(self):
        audited_35_youth_and_reserve = [
            "Monaco C",
            "Ipswich Town Yo",
            "Miami 2",
            "PSV Amateurs",
            "Ajax Am. 2",
            "Ajax Amateurs",
            "Liverpool U23",
            "Valencia You",
            "Betis C",
            "Betis Deportivo",
            "Aston Villa U21",
            "Leicester U23",
            "Juve Next Gen",
            "Villarreal CF B",
            "Bilbao Athletic",
            "Real Sociedad C",
            "Real Sociedad Y",
            "Sevilla Atl",
            "Sevilla C",
            "Sevilla D",
            "Benfica B",
            "Benfica S15",
            "Benfica S17",
            "Paris SG U19",
            "Paris SG B",
            "Olymp. Lyon B",
            "Man City U21",
            "Man City U23",
            "Chelsea U23",
            "Real Madrid C",
            "Barcelona Atl",
            "Barcelona Atlco",
            "Barcelona C",
            "Barça Atlètic",
            "Barça Amat",
        ]
        self.assertEqual(len(audited_35_youth_and_reserve), 35)
        for name in audited_35_youth_and_reserve:
            self.assertTrue(
                is_youth_or_reserve_club_name(name),
                f"Expected youth/reserve alias to be flagged: {name!r}",
            )

        # Also verify Juvenil squads are flagged
        self.assertTrue(is_youth_or_reserve_club_name("Real Madrid Juvenil A"))
        self.assertTrue(is_youth_or_reserve_club_name("Barcelona Juvenil"))

        # Legitimate senior clubs must never match
        senior_clubs = [
            "Athletic Club",
            "Athletic Bilbao",
            "Athletic",
            "Atletico Madrid",
            "Atlético Madrid",
            "Atlético de Madrid",
            "Atlético",
            "Atléti",
            "Real Betis",
            "Real Betis Balompié",
            "Real Betis Balompié S.A.D",
            "Barcelona",
            "FC Barcelona",
            "Barça",
            "Real Madrid",
            "Sevilla",
            "Sevilla FC",
            "Sevilla S.A.D",
            "Valencia",
            "Valencia S. A. D",
            "Real Celta de Vigo S. A. D",
            "D. Zagreb",
            "Dinamo Zagreb",
            "Benfica",
            "SL Benfica",
            "Willem II",
            "Shakhtar D.",
            "Atlético Mineiro",
            "Club Atlético River Plate",
        ]
        for club in senior_clubs:
            self.assertFalse(
                is_youth_or_reserve_club_name(club),
                f"Senior club must NOT be flagged as youth/reserve: {club!r}",
            )

    def test_aliases_config_and_all_clubs_contain_zero_youth_aliases(self):
        cfg = load_aliases_config(ROOT_DIR)
        offending_cfg = []
        for g in cfg.get("clubs", {}).get("groups", []):
            display = g.get("display_name", "")
            if is_youth_or_reserve_club_name(display):
                offending_cfg.append((display, display))
            for a in g.get("aliases", []):
                if is_youth_or_reserve_club_name(a):
                    offending_cfg.append((display, a))
        self.assertEqual(
            offending_cfg,
            [],
            f"Found youth/reserve aliases in data/aliases_config.json: {offending_cfg}",
        )

        all_clubs_path = os.path.join(ROOT_DIR, "all_clubs.json")
        with open(all_clubs_path, "r", encoding="utf-8") as f:
            all_clubs = json.load(f)
        offending_catalog = []
        for entry in all_clubs:
            if not isinstance(entry, dict):
                continue
            cname = entry.get("name", "")
            if not is_youth_or_reserve_club_name(cname):
                for a in entry.get("aliases", []):
                    if is_youth_or_reserve_club_name(a):
                        offending_catalog.append((cname, a))
        self.assertEqual(
            offending_catalog,
            [],
            f"Found youth/reserve aliases in all_clubs.json senior clubs: {offending_catalog}",
        )

    def test_api_save_config_rejects_youth_club_aliases_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        # Direct _sanitize_groups validation
        with self.assertRaises(YouthClubAliasError) as ctx:
            _sanitize_groups(
                [{"display_name": "Barcelona", "aliases": ["FC Barcelona", "Barça Atlètic"]}],
                validate_youth_clubs=True,
            )
        self.assertEqual(ctx.exception.rejected_aliases, ["Barça Atlètic"])

        # POST /api/config rejection
        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["clubs"]["groups"].append(
            {
                "display_name": "Test Senior FC",
                "aliases": ["Test Senior", "Barça Atlètic", "Benfica S17"],
                "hidden": False,
            }
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        self.assertIn("Barça Atlètic", body["rejected_aliases"])
        self.assertIn("Benfica S17", body["rejected_aliases"])
        self.assertIn("Barça Atlètic", body["message"])
        self.assertIn("Benfica S17", body["message"])

        # Ensure data/aliases_config.json on disk is unchanged
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)

    def test_verify_daily_puzzles_audit_master_entities_youth_aliases(self):
        import scripts.verify_daily_puzzles as vdp

        verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier.audit_master_entities()
        youth_errors = [
            iss
            for iss in verifier.issues
            if iss.get("severity") == "ERROR"
            and "youth/reserve/amateur alias" in iss.get("message", "")
        ]
        self.assertEqual(
            youth_errors,
            [],
            f"Cleaned data/aliases_config.json should have 0 youth alias errors: {youth_errors}",
        )

        # Inject a youth alias via mocked load_aliases_config and confirm ERROR is logged
        poisoned_cfg = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "Barcelona",
                        "aliases": ["FC Barcelona", "Barça Atlètic"],
                        "hidden": False,
                    }
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }
        verifier2 = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
        with patch.object(vdp, "load_aliases_config", return_value=poisoned_cfg):
            verifier2.audit_master_entities()
        injected_errors = [
            iss
            for iss in verifier2.issues
            if iss.get("severity") == "ERROR"
            and "Barcelona" in iss.get("message", "")
            and "Barça Atlètic" in iss.get("message", "")
        ]
        self.assertEqual(len(injected_errors), 1)

    def test_sync_games_and_sync_status_chain_fetch_and_verify(self):
        import scripts.alias_portal as ap

        reset_sync_status()
        status_res = self.client.get("/api/sync-status")
        self.assertEqual(status_res.status_code, 200)
        init_status = json.loads(status_res.data)["sync_status"]
        self.assertEqual(init_status["state"], "idle")

        # 1. Both fetch_daily.py and CI-aligned verify_daily_puzzles.py succeed
        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            mock_run.side_effect = [
                MagicMock(returncode=0, stdout="fetch ok", stderr=""),
                MagicMock(returncode=0, stdout="verify ok", stderr=""),
            ]
            res = self.client.post("/api/sync-games", json={}, headers=self._post_headers())
            self.assertEqual(res.status_code, 200)
            self.assertEqual(
                mock_run.call_args_list[1].args[0][1:],
                ["scripts/verify_daily_puzzles.py", *VERIFY_DAILY_PUZZLES_FLAGS],
            )
            body = json.loads(res.data)
            self.assertEqual(body["status"], "success")
            self.assertEqual(body["sync_status"]["state"], "passed")
            self.assertEqual(body["sync_status"]["fetch_daily"]["status"], "passed")
            self.assertEqual(body["sync_status"]["verify_daily_puzzles"]["status"], "passed")
            self.assertIn(
                "--audit-master-entities", body["sync_status"]["verify_daily_puzzles"]["summary"]
            )
            self.assertIn("--dry-run", body["sync_status"]["verify_daily_puzzles"]["summary"])
            self.assertIn("--no-fix", body["sync_status"]["verify_daily_puzzles"]["summary"])
            self.assertIn(
                "--no-report-sheet", body["sync_status"]["verify_daily_puzzles"]["summary"]
            )
            self.assertIn("--no-ai-guard", body["sync_status"]["verify_daily_puzzles"]["summary"])

        live = json.loads(self.client.get("/api/sync-status").data)["sync_status"]
        self.assertEqual(live["state"], "passed")
        self.assertEqual(live["fetch_daily"]["status"], "passed")
        self.assertEqual(live["verify_daily_puzzles"]["status"], "passed")

        # 2. fetch_daily.py succeeds, verify_daily_puzzles.py --no-ai fails
        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            mock_run.side_effect = [
                MagicMock(returncode=0, stdout="fetch ok", stderr=""),
                MagicMock(returncode=1, stdout="", stderr="ERROR: youth alias detected"),
            ]
            res = self.client.post("/api/sync-games", json={}, headers=self._post_headers())
            self.assertEqual(res.status_code, 500)
            body = json.loads(res.data)
            self.assertEqual(body["status"], "error")
            self.assertEqual(body["sync_status"]["state"], "failed")
            self.assertEqual(body["sync_status"]["fetch_daily"]["status"], "passed")
            self.assertEqual(body["sync_status"]["verify_daily_puzzles"]["status"], "failed")
            self.assertIn("youth alias detected", body["sync_status"]["error"])

        # 3. fetch_daily.py fails -> verify_daily_puzzles.py is skipped
        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            mock_run.return_value = MagicMock(returncode=1, stdout="", stderr="fetch boom")
            res = self.client.post("/api/sync-games", json={}, headers=self._post_headers())
            self.assertEqual(res.status_code, 500)
            self.assertEqual(mock_run.call_count, 1)
            body = json.loads(res.data)
            self.assertEqual(body["sync_status"]["fetch_daily"]["status"], "failed")
            self.assertEqual(body["sync_status"]["verify_daily_puzzles"]["status"], "skipped")

        # 4. trigger_game_sync() skips subprocesses in TESTING mode
        with patch("scripts.alias_portal.subprocess.run") as mock_run:
            ap.trigger_game_sync()
            mock_run.assert_not_called()

        reset_sync_status()

    def test_is_womens_club_name_flags_womens_squads_and_allows_senior_clubs(self):
        womens_squads = [
            "Chelsea Women",
            "Arsenal Women's",
            "Arsenal WFC",
            "Chelsea W.F.C.",
            "Arsenal Ladies",
            "FC Barcelona Femení",
            "Barcelona Femeni",
            "Real Madrid Femenino",
            "Paris Saint-Germain Féminines",
            "PSG Feminines",
            "Olympique Lyonnais Féminin",
            "FC Bayern Frauen",
            "VfL Wolfsburg (Women)",
        ]
        for name in womens_squads:
            self.assertTrue(
                is_womens_club_name(name),
                f"Expected women's team name to be flagged: {name!r}",
            )

        senior_clubs = [
            "Athletic Club",
            "Atlético Madrid",
            "Barcelona",
            "Real Madrid",
            "Chelsea",
            "Arsenal",
            "Bayern Munich",
            "Willem II",
            "Shakhtar D.",
        ]
        for club in senior_clubs:
            self.assertFalse(
                is_womens_club_name(club),
                f"Senior club must NOT be flagged as women's squad: {club!r}",
            )

    def test_validate_aliases_config_handles_missing_all_clubs_and_allowlist(self):
        cfg = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "Athletic Club",
                        "aliases": ["Athletic Bilbao", "Willem II"],
                        "hidden": False,
                    }
                ],
                "hidden_standalone": [],
            },
            "players": {
                "groups": [
                    {
                        "display_name": "Lionel Messi",
                        "aliases": ["Leo Messi"],
                        "hidden": False,
                    }
                ],
                "hidden": [],
            },
        }
        # Without all_clubs, numeric collision check is skipped and allowlisted senior clubs pass
        self.assertEqual(validate_aliases_config(cfg, all_clubs=None), [])
        self.assertEqual(validate_aliases_config(cfg, all_clubs=[]), [])

        # With all_clubs containing distinct numeric clubs, Willem II collides with Athletic Club
        mock_clubs = [
            {"club_id": 621, "name": "Athletic Club"},
            {"club_id": 403, "name": "Willem II"},
        ]
        violations = validate_aliases_config(cfg, all_clubs=mock_clubs)
        self.assertEqual(len(violations), 1)
        self.assertEqual(violations[0]["code"], "club_numeric_collision")
        self.assertEqual(violations[0]["alias"], "Willem II")

    def test_api_save_config_rejects_womens_club_aliases_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["clubs"]["groups"].append(
            {
                "display_name": "Test Womens Rejection FC",
                "aliases": [
                    "Chelsea Women",
                    "Arsenal WFC",
                    "FC Barcelona Femení",
                    "Real Madrid Femenino",
                    "PSG Féminines",
                    "FC Bayern Frauen",
                    "Arsenal Ladies",
                ],
                "hidden": False,
            }
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        for expected in (
            "Chelsea Women",
            "Arsenal WFC",
            "FC Barcelona Femení",
            "Real Madrid Femenino",
            "PSG Féminines",
            "FC Bayern Frauen",
            "Arsenal Ladies",
        ):
            self.assertIn(expected, body["rejected_aliases"])
        self.assertTrue(any(v["code"] == "womens_club" for v in body["violations"]))

        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)

    def test_api_save_config_rejects_cross_group_club_alias_conflict_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["clubs"]["groups"].extend(
            [
                {
                    "display_name": "Alpha Test Club",
                    "aliases": ["Shared Alias FC"],
                    "hidden": False,
                },
                {
                    "display_name": "Beta Test Club",
                    "aliases": ["shared-alias fc"],
                    "hidden": False,
                },
            ]
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        self.assertTrue(any(v["code"] == "club_alias_conflict" for v in body["violations"]))
        self.assertIn("shared alias fc", body["message"])
        self.assertTrue(len(body["rejected_aliases"]) >= 1)

        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)

    def test_api_save_config_rejects_distinct_numeric_club_collision_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["clubs"]["groups"].append(
            {
                "display_name": "Synthetic Colliding Club",
                "aliases": ["Real Madrid"],
                "hidden": False,
            }
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        self.assertIn("Real Madrid", body["rejected_aliases"])
        self.assertTrue(any(v["code"] == "club_numeric_collision" for v in body["violations"]))
        self.assertIn("distinct numeric club", body["message"])

        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)

    def test_api_save_config_rejects_orphaned_all_player_group_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["players"]["groups"].append(
            {
                "display_name": "Test Homonym (All)",
                "aliases": ["Test Homonym"],
                "hidden": False,
            }
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        self.assertIn("Test Homonym (All)", body["rejected_aliases"])
        self.assertTrue(any(v["code"] == "orphaned_all_player_group" for v in body["violations"]))
        self.assertIn("orphaned '(all)'", body["message"].lower())

        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)

    def test_api_save_config_rejects_cross_group_player_alias_conflict_with_400(self):
        with open(self.cfg_path, "r", encoding="utf-8") as f:
            before_content = f.read()

        curr_cfg = json.loads(self.client.get("/api/config").data)["config"]
        curr_cfg["players"]["groups"].extend(
            [
                {
                    "display_name": "Test Player Alpha",
                    "aliases": ["Ángel Testinho"],
                    "hidden": False,
                },
                {
                    "display_name": "Test Player Beta",
                    "aliases": ["Angel Testinho"],
                    "hidden": False,
                },
            ]
        )
        res = self.client.post("/api/config", json=curr_cfg, headers=self._post_headers())
        self.assertEqual(res.status_code, 400)
        body = json.loads(res.data)
        self.assertEqual(body["status"], "error")
        self.assertTrue(any(v["code"] == "player_alias_conflict" for v in body["violations"]))
        self.assertIn("angel testinho", body["message"])
        self.assertTrue(len(body["rejected_aliases"]) >= 1)

        with open(self.cfg_path, "r", encoding="utf-8") as f:
            self.assertEqual(f.read(), before_content)


if __name__ == "__main__":
    unittest.main()
