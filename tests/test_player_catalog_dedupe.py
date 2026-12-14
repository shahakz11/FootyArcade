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

    def test_exported_footy_players_js_deduped_and_sorted(self):
        js_path = os.path.join(ROOT_DIR, "games", "footy-players.js")
        with open(js_path, "r", encoding="utf-8") as f:
            raw_js = f.read().strip()
        self.assertTrue(raw_js.startswith("var ALL_PLAYERS = "))
        json_str = raw_js[len("var ALL_PLAYERS = "):].rstrip(";")
        players = json.loads(json_str)
        self.assertGreater(len(players), 50000)

        # Check zero same-nationality duplicates & pre-sorted descending MarketValue
        seen = set()
        prev_val = float("inf")
        for p in players:
            if not isinstance(p, dict):
                continue
            val = float(p.get("MarketValue") or 0)
            self.assertLessEqual(val, prev_val, f"ALL_PLAYERS not sorted by descending MarketValue at {p}")
            prev_val = val
            nat = p.get("Nationality") or ""
            self.assertEqual(nat, canonicalize_country(nat), f"Non-canonical country exported: {nat}")
            key = (normalize_search_text(p.get("Name") or ""), nat.lower())
            self.assertNotIn(key, seen, f"Duplicate same-nationality player in exported catalog: {p}")
            seen.add(key)


if __name__ == "__main__":
    unittest.main()
