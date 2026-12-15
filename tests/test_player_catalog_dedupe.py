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

    def test_merge_duplicates_preserve_homonyms_and_accents(self):
        raw = [
            {"Name": "Moises Caicedo", "Nationality": "Ecuador", "Position": "Midfield", "MarketValue": 110000000},
            {"Name": "Moisés Caicedo", "Nationality": "Ecuador", "Position": "Defender", "MarketValue": 116000000},
            {"Name": "Didier Drogba", "Nationality": "Cote d'Ivoire", "Position": "Attack", "MarketValue": 100000000},
            {"Name": "Didier Drogba", "Nationality": "Ivory Coast", "Position": "Attack", "MarketValue": 80000000},
            {"Name": "Edin Dzeko", "Nationality": "Bosnia-Herzegovina", "Position": "Attack", "MarketValue": 32000000, "Aliases": ["E. Dzeko"]},
            {"Name": "Edin Dzeko", "Nationality": "Bosnia and Herzegovina", "Position": "Attack", "MarketValue": 80000000, "Aliases": ["Edin Džeko"]},
            # Distinct homonyms (different nationalities) must remain separate
            {"Name": "Danilo", "Nationality": "Brazil", "Position": "Defender", "MarketValue": 25000000},
            {"Name": "Danilo", "Nationality": "Portugal", "Position": "Midfield", "MarketValue": 20000000},
        ]
        empty_cfg = {"clubs": {"groups": [], "hidden_standalone": []}, "players": {"groups": [], "hidden": []}}
        result = filter_and_canonicalize_players(raw, empty_cfg)

        by_key = {(normalize_search_text(p["Name"]), p["Nationality"]): p for p in result}
        self.assertEqual(len(result), 5)

        # Caicedo merged with accented name & highest value
        caicedo = by_key[("moises caicedo", "Ecuador")]
        self.assertEqual(caicedo["Name"], "Moisés Caicedo")
        self.assertEqual(caicedo["MarketValue"], 116000000)

        # Drogba merged under canonical Ivory Coast
        drogba = by_key[("didier drogba", "Ivory Coast")]
        self.assertEqual(drogba["MarketValue"], 100000000)

        # Dzeko merged under canonical Bosnia and Herzegovina with merged Aliases
        dzeko = by_key[("edin dzeko", "Bosnia and Herzegovina")]
        self.assertEqual(dzeko["MarketValue"], 80000000)
        self.assertIn("Edin Džeko", dzeko.get("Aliases", []))
        self.assertIn("E. Dzeko", dzeko.get("Aliases", []))

        # Both Danilo homonyms preserved
        self.assertIn(("danilo", "Brazil"), by_key)
        self.assertIn(("danilo", "Portugal"), by_key)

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
                    key = ("name_nat", normalize_search_text(name), nat.lower())
                    self.assertNotIn(key, seen_custom_name_nat, f"Duplicate same-nationality custom player in shard {fname}: {row}")
                    seen_custom_name_nat.add(key)
                    unique_players.add(key)

        self.assertGreater(len(unique_players), 50000)


if __name__ == "__main__":
    unittest.main()
