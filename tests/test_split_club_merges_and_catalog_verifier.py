import json
import os
import tempfile
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestSplitClubMergesAndCatalogVerifier(unittest.TestCase):
    def test_willem_ii_preserved_while_reserve_ii_still_stripped(self):
        from scripts.alias_utils import CLUB_SUFFIX_RE, canonical_club_name

        self.assertEqual(canonical_club_name("Willem II"), "Willem II")
        self.assertEqual(CLUB_SUFFIX_RE.sub("", "Willem II").strip(), "Willem II")
        self.assertEqual(CLUB_SUFFIX_RE.sub("", "Willem II U19").strip(), "Willem II")
        # Genuine reserve squads must still strip II
        self.assertEqual(canonical_club_name("Bayern Munich II"), "Bayern Munich")
        self.assertEqual(canonical_club_name("Borussia Dortmund II"), "Borussia Dortmund")

    def test_placeholder_and_junk_club_names_excluded(self):
        from scripts.alias_utils import is_placeholder_or_punctuation_club_name

        for bad in ("Ban", "Career break", "Retired", "Without", "City", "United", "Utd", "RM"):
            self.assertTrue(
                is_placeholder_or_punctuation_club_name(bad),
                f"Expected {bad!r} to be rejected as placeholder/status/junk club name",
            )
        for valid in ("Manchester City", "Manchester United", "Real Madrid", "Willem II", "Genoa"):
            self.assertFalse(
                is_placeholder_or_punctuation_club_name(valid),
                f"Expected valid club {valid!r} not to be rejected",
            )

    def test_unambiguous_affix_normalization_and_ambiguous_suffix_guard(self):
        from scripts.alias_utils import canonicalize_club_key

        self.assertEqual(canonicalize_club_key("Genoa CFC"), canonicalize_club_key("Genoa"))
        self.assertEqual(canonicalize_club_key("Molde FK"), canonicalize_club_key("Molde"))
        self.assertEqual(canonicalize_club_key("KRC Genk"), canonicalize_club_key("Genk"))
        self.assertEqual(
            canonicalize_club_key("HNK Hajduk Split"), canonicalize_club_key("Hajduk Split")
        )
        self.assertEqual(canonicalize_club_key("UC Sampdoria"), canonicalize_club_key("Sampdoria"))
        self.assertEqual(canonicalize_club_key("KV Kortrijk"), canonicalize_club_key("Kortrijk"))
        # Ambiguous suffixes must NOT collapse unrelated clubs
        self.assertNotEqual(
            canonicalize_club_key("Manchester City"), canonicalize_club_key("Manchester United")
        )
        self.assertNotEqual(
            canonicalize_club_key("New York"), canonicalize_club_key("New York City")
        )

    def test_live_all_clubs_and_shards_repaired(self):
        from scripts.alias_utils import make_custom_club_id, normalize_search_text

        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)

        by_id = {str(c["club_id"]): c for c in all_clubs}

        # Willem II maps to 403 with non-zero market_value
        self.assertIn("403", by_id)
        self.assertEqual(by_id["403"]["name"], "Willem II")
        self.assertGreater(int(by_id["403"].get("market_value") or 0), 0)
        self.assertNotIn("custom:club:willem-ii", by_id)

        # All 20 audited split custom IDs must be absent from all_clubs.json
        removed_custom_ids = [
            "custom:club:genoa-cfc",
            "custom:club:uc-sampdoria",
            "custom:club:genk",
            "custom:club:sheff-utd",
            "custom:club:luton-town",
            "custom:club:molde-fk",
            "custom:club:willem-ii",
            "custom:club:hnk-hajduk-split",
            "custom:club:tj-quanjian",
            "custom:club:stoke",
            "custom:club:birmingham-city",
            "custom:club:coventry-city",
            "custom:club:hertha-bsc",
            "custom:club:west-bromwich-albion",
            "custom:club:hamburg",
            "custom:club:orlando-city",
            "custom:club:peterborough-united",
            "custom:club:minnesota-united",
            "custom:club:shrewsbury-town",
            "custom:club:dundee-utd",
        ]
        for cid in removed_custom_ids:
            self.assertNotIn(cid, by_id, f"Duplicate custom club_id {cid} still in all_clubs.json")

        # All 8 status/junk tokens must be absent from all_clubs.json
        junk_norms = {"ban", "career break", "retired", "without", "city", "united", "utd", "rm"}
        for c in all_clubs:
            self.assertNotIn(
                normalize_search_text(c["name"]),
                junk_norms,
                f"Junk/status club {c['name']!r} still in all_clubs.json",
            )

        # Check games/catalog/clubs/*.json shard parity & absence of junk/duplicates
        shard_dir = os.path.join(PROJECT_ROOT, "games", "catalog", "clubs")
        shard_ids = set()
        for fname in os.listdir(shard_dir):
            if not fname.endswith(".json") or fname in ("_seed.json", "_manifest.json"):
                continue
            with open(os.path.join(shard_dir, fname), encoding="utf-8") as f:
                rows = json.load(f)
            for row in rows:
                s_name = row[0]
                self.assertNotIn(
                    normalize_search_text(s_name),
                    junk_norms,
                    f"Junk/status club {s_name!r} still in shard {fname}",
                )
                if len(row) >= 3 and not isinstance(row[2], list) and row[2] not in (None, ""):
                    s_cid = str(row[2])
                else:
                    s_cid = make_custom_club_id(s_name)
                shard_ids.add(s_cid)

        self.assertEqual(shard_ids, set(by_id.keys()))
        for cid in removed_custom_ids:
            self.assertNotIn(cid, shard_ids)

    def test_audit_master_entities_catches_affix_alias_collisions_junk_and_shard_drift(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = []
        v.all_clubs = [
            {"club_id": 252, "name": "Genoa", "market_value": 169170000, "aliases": ["Genoa CFC"]},
            {"club_id": "custom:club:genoa-cfc", "name": "Genoa CFC", "market_value": 100000},
            {
                "club_id": 1038,
                "name": "Sampdoria",
                "market_value": 53259000,
                "aliases": ["UC Sampdoria"],
            },
            {
                "club_id": "custom:club:samp-alias-dup",
                "name": "Samp Alias Dup",
                "market_value": 0,
                "aliases": ["UC Sampdoria"],
            },
            {"club_id": "custom:club:retired", "name": "Retired", "market_value": 0},
            {"club_id": "custom:club:city", "name": "City", "market_value": 0},
        ]
        v._get_career_db_entities = lambda: ({}, {}, {})

        with tempfile.TemporaryDirectory() as tmpdir:
            # Missing club_id 1038, stale custom:club:stale-dup, and junk 'Ban' in shard
            with open(os.path.join(tmpdir, "ge.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [
                        ["Genoa", 169170000, 252, ["Genoa CFC"]],
                        ["Stale Dup", 0],
                        ["Ban", 0],
                    ],
                    f,
                )
            with open(os.path.join(tmpdir, "_seed.json"), "w", encoding="utf-8") as f:
                json.dump([["Stale Seed", 0]], f)

            v._club_catalog_dir = tmpdir
            v.issues = []
            v.audit_master_entities()
            errs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]

        self.assertTrue(
            any("custom:club:genoa-cfc" in m and "collides with numeric" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("custom:club:samp-alias-dup" in m and "collides with numeric" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("punctuation-only or placeholder club name 'Retired'" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("punctuation-only or placeholder club name 'City'" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("games/catalog/clubs/*.json is missing" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any("games/catalog/clubs/*.json contains" in m and "stale club_id" in m for m in errs),
            errs,
        )
        self.assertTrue(
            any(
                "games/catalog/clubs/ge.json: placeholder/status/junk club name 'Ban'" in m
                for m in errs
            ),
            errs,
        )
        self.assertTrue(
            any(
                "games/catalog/clubs/_seed.json contains" in m and "stale club_id" in m
                for m in errs
            ),
            errs,
        )


if __name__ == "__main__":
    unittest.main()
