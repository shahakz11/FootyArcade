"""
tests/test_player_catalog_dedupe.py

Verifies build-time country normalization, player deduplication,
homonym preservation, and pre-sorted ALL_PLAYERS export.
"""

import json
import os
import sys
import unittest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts.alias_utils import (
    canonicalize_country,
    filter_and_canonicalize_players,
    normalize_search_text,
)


class TestPlayerCatalogDedupe(unittest.TestCase):
    def test_canonicalize_country_variants(self):
        self.assertEqual(canonicalize_country("Cote d'Ivoire"), "Ivory Coast")
        self.assertEqual(canonicalize_country("Ivory Coast"), "Ivory Coast")
        self.assertEqual(canonicalize_country("Bosnia-Herzegovina"), "Bosnia and Herzegovina")
        self.assertEqual(canonicalize_country("Bosnia & Herzegovina"), "Bosnia and Herzegovina")
        self.assertEqual(canonicalize_country("Bosnia and Herzegovina"), "Bosnia and Herzegovina")
        self.assertEqual(canonicalize_country("Türkiye"), "Turkey")
        self.assertEqual(canonicalize_country("Korea, South"), "South Korea")
        self.assertEqual(canonicalize_country("Neukaledonien"), "New Caledonia")

    def test_turkish_dotless_i_normalization_and_sharding(self):
        import fetch_daily

        self.assertEqual(normalize_search_text("Kenan Yıldız"), "kenan yildiz")
        self.assertEqual(normalize_search_text("Barış Alper Yılmaz"), "baris alper yilmaz")
        self.assertEqual(normalize_search_text("İrfan Can Kahveci"), "irfan can kahveci")
        self.assertEqual(fetch_daily.normalize_catalog_str("Kenan Yıldız"), "kenan yildiz")
        self.assertEqual(fetch_daily.normalize_catalog_str("Barış Alper Yılmaz"), "baris alper yilmaz")
        self.assertEqual(fetch_daily.normalize_catalog_str("İrfan Can Kahveci"), "irfan can kahveci")

        yi_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yi.json")
        yl_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yl.json")
        ki_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "ki.json")
        ti_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "ti.json")

        with open(yi_path, "r", encoding="utf-8") as f:
            yi_names = {row[0] for row in json.load(f)}
        with open(yl_path, "r", encoding="utf-8") as f:
            yl_names = {row[0] for row in json.load(f)}
        with open(ki_path, "r", encoding="utf-8") as f:
            ki_names = {row[0] for row in json.load(f)}
        with open(ti_path, "r", encoding="utf-8") as f:
            ti_names = {row[0] for row in json.load(f)}

        self.assertIn("Kenan Yıldız", yi_names)
        self.assertIn("Barış Alper Yılmaz", yi_names)
        self.assertNotIn("Kenan Yıldız", yl_names)
        self.assertNotIn("Barış Alper Yılmaz", yl_names)
        self.assertIn("Semih Kılıçsoy", ki_names)
        self.assertIn("Demir Ege Tıknaz", ti_names)

    def test_merge_duplicates_preserve_homonyms_and_accents(self):
        raw = [
            {"Name": "Moises Caicedo", "Nationality": "Ecuador", "Position": "Midfield", "MarketValue": 110000000},
            {"Name": "Moisés Caicedo", "Nationality": "Ecuador", "Position": "Defender", "MarketValue": 116000000},
            {"Name": "Moises Caicedo", "Nationality": "Ecuador", "Position": "Player", "MarketValue": 1000000},
            {"Name": "Didier Drogba", "Nationality": "Cote d'Ivoire", "Position": "Attack", "MarketValue": 100000000},
            {"Name": "Didier Drogba", "Nationality": "Ivory Coast", "Position": "", "MarketValue": 80000000},
            {"Name": "Edin Dzeko", "Nationality": "Bosnia-Herzegovina", "Position": "Attack", "MarketValue": 32000000, "Aliases": ["E. Dzeko"]},
            {"Name": "Edin Dzeko", "Nationality": "Bosnia and Herzegovina", "Position": "Attack", "MarketValue": 80000000, "Aliases": ["Edin Džeko"]},
            # Distinct homonyms (different nationalities) must remain separate
            {"Name": "Danilo", "Nationality": "Brazil", "Position": "Defender", "MarketValue": 25000000},
            {"Name": "Danilo", "Nationality": "Portugal", "Position": "Midfield", "MarketValue": 20000000},
            # Distinct same-nationality goalkeeper vs outfield homonyms must remain separate
            {"Name": "Jesús Corona", "Nationality": "Mexico", "Position": "Attack", "MarketValue": 30000000},
            {"Name": "Jesús Corona", "Nationality": "Mexico", "Position": "Goalkeeper", "MarketValue": 5000000},
            # (All) wildcards still collapse regardless of position metadata
            {"Name": "Pelé (All)", "Nationality": "Brazil", "Position": "Attack", "MarketValue": 100000000},
            {"Name": "Pelé (All)", "Nationality": "Brazil", "Position": "Goalkeeper", "MarketValue": 1000000},
        ]
        empty_cfg = {"clubs": {"groups": [], "hidden_standalone": []}, "players": {"groups": [], "hidden": []}}
        result = filter_and_canonicalize_players(raw, empty_cfg)

        def _role_bucket(p):
            name = p.get("Name", "")
            if name.lower().endswith("(all)"):
                return ""
            return "gk" if (p.get("Position") or "").strip().lower() == "goalkeeper" else "outfield"

        by_key = {(normalize_search_text(p["Name"]), p["Nationality"], _role_bucket(p)): p for p in result}
        self.assertEqual(len(result), 8)

        # Caicedo merged with accented name & highest value across Midfield/Defender/Player
        caicedo = by_key[("moises caicedo", "Ecuador", "outfield")]
        self.assertEqual(caicedo["Name"], "Moisés Caicedo")
        self.assertEqual(caicedo["MarketValue"], 116000000)

        # Drogba merged under canonical Ivory Coast (empty position maps to outfield)
        drogba = by_key[("didier drogba", "Ivory Coast", "outfield")]
        self.assertEqual(drogba["MarketValue"], 100000000)

        # Dzeko merged under canonical Bosnia and Herzegovina with merged Aliases
        dzeko = by_key[("edin dzeko", "Bosnia and Herzegovina", "outfield")]
        self.assertEqual(dzeko["MarketValue"], 80000000)
        self.assertIn("Edin Džeko", dzeko.get("Aliases", []))
        self.assertIn("E. Dzeko", dzeko.get("Aliases", []))

        # Both Danilo homonyms preserved
        self.assertIn(("danilo", "Brazil", "outfield"), by_key)
        self.assertIn(("danilo", "Portugal", "outfield"), by_key)

        # Both Jesús Corona homonyms (Attack & Goalkeeper) preserved
        self.assertIn(("jesus corona", "Mexico", "outfield"), by_key)
        self.assertIn(("jesus corona", "Mexico", "gk"), by_key)
        self.assertEqual(by_key[("jesus corona", "Mexico", "outfield")]["Position"], "Attack")
        self.assertEqual(by_key[("jesus corona", "Mexico", "gk")]["Position"], "Goalkeeper")

        # (All) wildcard collapsed into a single entry
        self.assertIn(("pele (all)", "", ""), by_key)

    def test_exported_player_shards_deduped_and_sorted(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        self.assertTrue(os.path.isdir(players_dir), "Missing games/catalog/players")

        shard_files = sorted(
            f for f in os.listdir(players_dir)
            if f.endswith(".json")
        )
        self.assertGreater(len(shard_files), 400)

        unique_players = set()
        for fname in shard_files:
            shard_path = os.path.join(players_dir, fname)
            with open(shard_path, "r", encoding="utf-8") as f:
                rows = json.load(f)
            seen_in_shard = set()
            seen_custom_name_nat = set()
            prev_val = float("inf")
            for row in rows:
                name = row[0] if len(row) > 0 else ""
                nat = row[1] if len(row) > 1 else ""
                pos = (row[2] if len(row) > 2 and row[2] else "").strip()
                val = float(row[3] if len(row) > 3 and row[3] is not None else 0)
                pid = row[4] if len(row) > 4 else None
                self.assertLessEqual(val, prev_val, f"Shard {fname} not sorted by descending MarketValue at {row}")
                prev_val = val
                self.assertEqual(nat, canonicalize_country(nat), f"Non-canonical country exported in {fname}: {nat}")
                if isinstance(pid, int):
                    key = ("id", pid)
                    self.assertNotIn(key, seen_in_shard, f"Duplicate player_id in shard {fname}: {row}")
                    seen_in_shard.add(key)
                    unique_players.add(key)
                else:
                    is_all_wildcard = name.strip().lower().endswith("(all)")
                    role_bucket = "" if is_all_wildcard else ("gk" if pos.lower() == "goalkeeper" else "outfield")
                    key = ("name_nat_role", normalize_search_text(name), nat.lower(), role_bucket)
                    self.assertNotIn(key, seen_custom_name_nat, f"Duplicate same-nationality/role custom player in shard {fname}: {row}")
                    seen_custom_name_nat.add(key)
                    unique_players.add(key)

        self.assertGreater(len(unique_players), 50000)


if __name__ == "__main__":
    unittest.main()
