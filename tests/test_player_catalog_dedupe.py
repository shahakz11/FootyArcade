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
from scripts.enrich_player_market_values import (
    collapse_whitespace,
    resolve_role_bucket_pid,
    role_bucket,
    to_macro_pos,
)
from scripts.name_normalization import (
    INVISIBLE_CHARS_RE,
    strip_invisible_chars,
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
        self.assertEqual(
            fetch_daily.normalize_catalog_str("Barış Alper Yılmaz"), "baris alper yilmaz"
        )
        self.assertEqual(
            fetch_daily.normalize_catalog_str("İrfan Can Kahveci"), "irfan can kahveci"
        )

        yi_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yi.json")
        yl_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yl.json")
        ki_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "ki.json")
        ti_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "ti.json")

        with open(yi_path, encoding="utf-8") as f:
            yi_names = {row[0] for row in json.load(f)}
        with open(yl_path, encoding="utf-8") as f:
            yl_names = {row[0] for row in json.load(f)}
        with open(ki_path, encoding="utf-8") as f:
            ki_names = {row[0] for row in json.load(f)}
        with open(ti_path, encoding="utf-8") as f:
            ti_names = {row[0] for row in json.load(f)}

        self.assertIn("Kenan Yıldız", yi_names)
        self.assertIn("Barış Alper Yılmaz", yi_names)
        self.assertNotIn("Kenan Yıldız", yl_names)
        self.assertNotIn("Barış Alper Yılmaz", yl_names)
        self.assertIn("Semih Kılıçsoy", ki_names)
        self.assertIn("Demir Ege Tıknaz", ti_names)

    def test_merge_duplicates_preserve_homonyms_and_accents(self):
        raw = [
            {
                "Name": "Moises Caicedo",
                "Nationality": "Ecuador",
                "Position": "Midfield",
                "MarketValue": 110000000,
            },
            {
                "Name": "Moisés Caicedo",
                "Nationality": "Ecuador",
                "Position": "Defender",
                "MarketValue": 116000000,
            },
            {
                "Name": "Moises Caicedo",
                "Nationality": "Ecuador",
                "Position": "Player",
                "MarketValue": 1000000,
            },
            {
                "Name": "Didier Drogba",
                "Nationality": "Cote d'Ivoire",
                "Position": "Attack",
                "MarketValue": 100000000,
            },
            {
                "Name": "Didier Drogba",
                "Nationality": "Ivory Coast",
                "Position": "",
                "MarketValue": 80000000,
            },
            {
                "Name": "Edin Dzeko",
                "Nationality": "Bosnia-Herzegovina",
                "Position": "Attack",
                "MarketValue": 32000000,
                "Aliases": ["E. Dzeko"],
            },
            {
                "Name": "Edin Dzeko",
                "Nationality": "Bosnia and Herzegovina",
                "Position": "Attack",
                "MarketValue": 80000000,
                "Aliases": ["Edin Džeko"],
            },
            # Distinct homonyms (different nationalities) must remain separate
            {
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 25000000,
            },
            {
                "Name": "Danilo",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 20000000,
            },
            # Distinct same-nationality goalkeeper vs outfield homonyms must remain separate
            {
                "Name": "Jesús Corona",
                "Nationality": "Mexico",
                "Position": "Attack",
                "MarketValue": 30000000,
            },
            {
                "Name": "Jesús Corona",
                "Nationality": "Mexico",
                "Position": "Goalkeeper",
                "MarketValue": 5000000,
            },
            # (All) wildcards still collapse regardless of position metadata
            {
                "Name": "Pelé (All)",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 100000000,
            },
            {
                "Name": "Pelé (All)",
                "Nationality": "Brazil",
                "Position": "Goalkeeper",
                "MarketValue": 1000000,
            },
        ]
        empty_cfg = {
            "clubs": {"groups": [], "hidden_standalone": []},
            "players": {"groups": [], "hidden": []},
        }
        result = filter_and_canonicalize_players(raw, empty_cfg)

        def _role_bucket(p):
            name = p.get("Name", "")
            if name.lower().endswith("(all)"):
                return ""
            return "gk" if (p.get("Position") or "").strip().lower() == "goalkeeper" else "outfield"

        by_key = {
            (normalize_search_text(p["Name"]), p["Nationality"], _role_bucket(p)): p for p in result
        }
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
        self.assertIn(("pele all", "", ""), by_key)
        self.assertEqual(by_key[("pele all", "", "")]["Name"], "Pelé (All)")

    def test_exported_player_shards_deduped_and_sorted(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        self.assertTrue(os.path.isdir(players_dir), "Missing games/catalog/players")

        shard_files = sorted(
            f for f in os.listdir(players_dir) if f.endswith(".json") and not f.startswith("_")
        )
        self.assertGreater(len(shard_files), 400)

        unique_players = set()
        for fname in shard_files:
            shard_path = os.path.join(players_dir, fname)
            with open(shard_path, encoding="utf-8") as f:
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
                self.assertLessEqual(
                    val, prev_val, f"Shard {fname} not sorted by descending MarketValue at {row}"
                )
                prev_val = val
                self.assertEqual(
                    nat,
                    canonicalize_country(nat),
                    f"Non-canonical country exported in {fname}: {nat}",
                )
                if isinstance(pid, int):
                    key = ("id", pid)
                    self.assertNotIn(
                        key, seen_in_shard, f"Duplicate player_id in shard {fname}: {row}"
                    )
                    seen_in_shard.add(key)
                    unique_players.add(key)
                else:
                    is_all_wildcard = name.strip().lower().endswith("(all)")
                    role_bucket = (
                        ""
                        if is_all_wildcard
                        else ("gk" if pos.lower() == "goalkeeper" else "outfield")
                    )
                    key = ("name_nat_role", normalize_search_text(name), nat.lower(), role_bucket)
                    self.assertNotIn(
                        key,
                        seen_custom_name_nat,
                        f"Duplicate same-nationality/role custom player in shard {fname}: {row}",
                    )
                    seen_custom_name_nat.add(key)
                    unique_players.add(key)

        self.assertGreater(len(unique_players), 50000)

    def test_to_macro_pos_defensive_midfield_and_sub_positions(self):
        self.assertEqual(to_macro_pos("Defensive Midfield"), "Midfield")
        self.assertEqual(to_macro_pos("Attacking Midfield"), "Midfield")
        self.assertEqual(to_macro_pos("Central Midfield"), "Midfield")
        self.assertEqual(to_macro_pos("Centre-Back"), "Defender")
        self.assertEqual(to_macro_pos("Left-Back"), "Defender")
        self.assertEqual(to_macro_pos("Attack - Centre-Forward"), "Attack")
        self.assertEqual(to_macro_pos("Attack - Second Striker"), "Attack")
        self.assertEqual(to_macro_pos("Goalkeeper"), "Goalkeeper")
        self.assertEqual(to_macro_pos("GK"), "Goalkeeper")

    def test_strip_invisible_chars_nemanja_vidic(self):
        self.assertEqual(strip_invisible_chars("Nemanja Vidic\u200e"), "Nemanja Vidic")
        self.assertEqual(strip_invisible_chars("\ufeffNemanja\u200b Vidić\u200e"), "Nemanja Vidić")

    def test_step_4c_role_bucket_deduplication(self):
        players_by_id = {
            "687626": {
                "player_id": 687626,
                "Name": "Moisés Caicedo",
                "Nationality": "Ecuador",
                "Position": "Midfield",
                "MarketValue": 110000000,
            },
            "125165": {
                "player_id": 125165,
                "Name": "Jesús Corona",
                "Nationality": "Mexico",
                "Position": "Attack",
                "MarketValue": 30000000,
            },
        }
        role_to_pid = {
            ("moises caicedo", "ecuador", "outfield"): "687626",
            ("jesus corona", "mexico", "outfield"): "125165",
        }
        # Outfield custom duplicate (wrongly tagged Defender) merges into numeric Midfield record
        matched_caicedo = resolve_role_bucket_pid(
            norm="moises caicedo",
            norm_nat="ecuador",
            macro_pos="Defender",
            players_by_id=players_by_id,
            role_to_pid=role_to_pid,
        )
        self.assertEqual(matched_caicedo, 687626)

        # Same-nationality Goalkeeper homonym stays in separate 'gk' role bucket (no collision with outfield)
        self.assertEqual(role_bucket("Goalkeeper"), "gk")
        self.assertEqual(role_bucket("Attack"), "outfield")
        matched_corona_gk = resolve_role_bucket_pid(
            norm="jesus corona",
            norm_nat="mexico",
            macro_pos="Goalkeeper",
            players_by_id=players_by_id,
            role_to_pid=role_to_pid,
        )
        self.assertIsNone(matched_corona_gk)

    def test_no_invisible_unicode_chars_in_exported_player_shards(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        for fname in sorted(os.listdir(players_dir)):
            if not fname.endswith(".json"):
                continue
            shard_path = os.path.join(players_dir, fname)
            with open(shard_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIsNone(
                INVISIBLE_CHARS_RE.search(content),
                f"Invisible Unicode control character found in {fname}",
            )

    def test_aliases_config_has_no_orphaned_all_groups_or_conflicts(self):
        cfg_path = os.path.join(ROOT_DIR, "data", "aliases_config.json")
        with open(cfg_path, encoding="utf-8") as f:
            cfg = json.load(f)
        p_groups = cfg.get("players", {}).get("groups", [])
        all_groups = [
            g.get("display_name")
            for g in p_groups
            if str(g.get("display_name") or "").strip().lower().endswith("(all)")
        ]
        self.assertEqual(all_groups, [], f"Orphaned (All) player groups found: {all_groups[:5]}")

        norm_owners = {}
        for g in p_groups:
            dn = str(g.get("display_name") or "").strip()
            for alias in [dn] + list(g.get("aliases") or []):
                na = normalize_search_text(alias)
                if na:
                    norm_owners.setdefault(na, set()).add(dn)
        conflicts = {k: sorted(v) for k, v in norm_owners.items() if len(v) > 1}
        self.assertEqual(conflicts, {}, f"Normalized player alias conflicts found: {conflicts}")

    def test_all_players_zero_cloned_high_tier_mv_and_distinct_disambiguators(self):
        import collections
        from scripts.alias_utils import is_numeric_entity_id

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            players = json.load(f)

        by_name = collections.defaultdict(list)
        by_nnp = collections.defaultdict(list)
        by_nn = collections.defaultdict(list)
        for p in players:
            nm = normalize_search_text(p.get("Name", ""))
            nat = canonicalize_country(str(p.get("Nationality") or "").strip()).lower()
            pos = str(p.get("Position") or "").strip().lower()
            if nm:
                by_name[nm].append(p)
                by_nnp[(nm, nat, pos)].append(p)
                by_nn[(nm, nat)].append(p)

        # 1. Zero same-name homonym groups with cloned MarketValue >= 5M
        cloned = []
        for nm, recs in by_name.items():
            if len(recs) < 2:
                continue
            mv_counts = collections.Counter(
                int(r.get("MarketValue") or 0)
                for r in recs
                if int(r.get("MarketValue") or 0) >= 5000000
            )
            dups = {mv: c for mv, c in mv_counts.items() if c > 1}
            if dups:
                cloned.append((nm, dups))
        self.assertEqual(
            cloned, [], f"Found cloned MarketValue >= €5M homonym groups: {cloned[:5]}"
        )

        # 2. Every colliding (Name, Nationality, Position) group has distinct non-empty Disambiguators
        for key, recs in by_nnp.items():
            if len(recs) < 2:
                continue
            disambigs = [str(r.get("Disambiguator") or "").strip() for r in recs]
            self.assertTrue(
                all(disambigs),
                f"Colliding homonym group {key} has missing Disambiguator: {disambigs}",
            )
            self.assertEqual(
                len({normalize_search_text(d) for d in disambigs}),
                len(recs),
                f"Colliding homonym group {key} has duplicate Disambiguators: {disambigs}",
            )

        # 3. Zero same-role or unknown-position custom:player:* collisions with numeric IDs
        def _rb(pos_val):
            p_low = (pos_val or "").strip().lower()
            if not p_low or p_low in ("player", "unknown", "missing"):
                return "unknown"
            return "gk" if p_low == "goalkeeper" else "outfield"

        for key, recs in by_nn.items():
            nums = [r for r in recs if is_numeric_entity_id(r.get("player_id"))]
            custs = [r for r in recs if not is_numeric_entity_id(r.get("player_id"))]
            if not nums or not custs:
                continue
            num_roles = {_rb(r.get("Position")) for r in nums}
            for c in custs:
                c_role = _rb(c.get("Position"))
                self.assertFalse(
                    c_role == "unknown" or "unknown" in num_roles or c_role in num_roles,
                    f"True custom-vs-numeric duplicate remains for {key}: {[(r.get('player_id'), r.get('Position')) for r in recs]}",
                )

    def test_unknown_position_custom_merges_into_numeric_id(self):
        players_by_id = {
            "49597": {
                "player_id": 49597,
                "Name": "Ben Hinchliffe",
                "Nationality": "England",
                "Position": "Player",
                "MarketValue": 0,
            },
            "841263": {
                "player_id": 841263,
                "Name": "Pedro Rangel",
                "Nationality": "Brazil",
                "Position": "Goalkeeper",
                "MarketValue": 1000000,
            },
        }
        nn_to_pids = {
            ("ben hinchliffe", "england"): ["49597"],
            ("pedro rangel", "brazil"): ["841263"],
        }
        # Custom Goalkeeper record merges into numeric record whose Position was generic 'Player'
        self.assertEqual(
            resolve_role_bucket_pid(
                norm="ben hinchliffe",
                norm_nat="england",
                macro_pos="Goalkeeper",
                players_by_id=players_by_id,
                role_to_pid={},
                nn_to_pids=nn_to_pids,
            ),
            49597,
        )
        # Custom generic 'Player' record merges into numeric Goalkeeper record
        self.assertEqual(
            resolve_role_bucket_pid(
                norm="pedro rangel",
                norm_nat="brazil",
                macro_pos="Player",
                players_by_id=players_by_id,
                role_to_pid={},
                nn_to_pids=nn_to_pids,
            ),
            841263,
        )

    def test_collapse_whitespace_and_zero_double_spaces_in_catalog(self):
        import re

        self.assertEqual(collapse_whitespace("Miguel  Xavier"), "Miguel Xavier")
        self.assertEqual(collapse_whitespace("  Thonny   Anderson  "), "Thonny Anderson")
        self.assertEqual(collapse_whitespace("Nemanja\u200b  Vidić\u200e"), "Nemanja Vidić")

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            players = json.load(f)

        double_spaced = [
            (p.get("player_id"), p.get("Name"))
            for p in players
            if re.search(r"\s{2,}", str(p.get("Name") or ""))
        ]
        self.assertEqual(
            double_spaced,
            [],
            f"Found double-space player names in all_players.json: {double_spaced[:5]}",
        )

    def test_resolve_role_bucket_pid_forbids_name_only_homonym_fallback(self):
        # Distinct homonym with different nationality must NOT fall back to local_by_name
        local_by_id = {
            262608: {
                "player_id": 262608,
                "Name": "Adama Traoré",
                "Nationality": "Mali",
                "Position": "Midfield",
                "MarketValue": 10000000,
            }
        }
        matched_diff_nat = resolve_role_bucket_pid(
            norm="adama traore",
            norm_nat="ivory coast",
            macro_pos="Defender",
            players_by_id={},
            role_to_pid={},
            local_by_nnp={},
            local_by_nn={("adama traore", "mali"): [262608]},
            local_by_name={"adama traore": [262608]},
            local_by_id=local_by_id,
        )
        self.assertIsNone(matched_diff_nat)

        # Blank nationality must also NOT fall back to local_by_name
        matched_blank_nat = resolve_role_bucket_pid(
            norm="adama traore",
            norm_nat="",
            macro_pos="Midfield",
            players_by_id={},
            role_to_pid={},
            local_by_nnp={},
            local_by_nn={("adama traore", "mali"): [262608]},
            local_by_name={"adama traore": [262608]},
            local_by_id=local_by_id,
        )
        self.assertIsNone(matched_blank_nat)

    def test_no_compound_positions_across_datasets_and_stats_parity(self):
        import csv

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            players = json.load(f)
        ap_compound = [
            (p.get("player_id"), p.get("Name"), p.get("Position"))
            for p in players
            if " - " in str(p.get("Position") or "")
        ]
        self.assertEqual(
            ap_compound, [], f"Compound positions in all_players.json: {ap_compound[:5]}"
        )

        with open(os.path.join(ROOT_DIR, "daily_destination_games.csv"), encoding="utf-8") as f:
            dest_compound = [
                (r.get("player_id"), r.get("player_name"), r.get("position"))
                for r in csv.DictReader(f)
                if " - " in str(r.get("position") or "")
            ]
        self.assertEqual(
            dest_compound,
            [],
            f"Compound positions in daily_destination_games.csv: {dest_compound[:5]}",
        )

        with open(os.path.join(ROOT_DIR, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)
        hc_compound = [
            (k, v.get("position"))
            for k, v in hc.items()
            if isinstance(v, dict) and " - " in str(v.get("position") or "")
        ]
        self.assertEqual(
            hc_compound, [], f"Compound positions in historical_careers.json: {hc_compound[:5]}"
        )
        self.assertEqual(hc["Roberto Baggio"]["position"], "Attack")

        # Strict numeric player_id parity with data/player_career_stats_summary.json
        with open(
            os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json"),
            encoding="utf-8",
        ) as f:
            profiles = json.load(f).get("profiles") or {}

        ap_by_id = {str(p.get("player_id")): p for p in players if p.get("player_id") is not None}
        for pid_str, prof in profiles.items():
            p = ap_by_id.get(str(pid_str))
            if not p:
                continue
            ap_nat = canonicalize_country(str(p.get("Nationality") or "").strip())
            st_nat = canonicalize_country(str(prof.get("nationality") or "").strip())
            if ap_nat and st_nat:
                self.assertEqual(
                    ap_nat,
                    st_nat,
                    f"Nationality mismatch for player_id={pid_str} ({p.get('Name')})",
                )
            ap_pos = to_macro_pos(str(p.get("Position") or "").strip())
            st_pos = to_macro_pos(str(prof.get("position") or "").strip())
            if ap_pos != "Player" and st_pos != "Player":
                self.assertEqual(
                    ap_pos,
                    st_pos,
                    f"Position mismatch for player_id={pid_str} ({p.get('Name')})",
                )

    def test_verify_daily_puzzles_audit_master_entities_metadata_guards(self):
        import tempfile
        from scripts.verify_daily_puzzles import PuzzleVerifier

        v = PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = [
            {
                "player_id": 24954,
                "Name": "Miguel  Xavier",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 0,
            },
            {
                "player_id": 4153,
                "Name": "Roberto Baggio",
                "Nationality": "Italy",
                "Position": "Attack - Second Striker",
                "MarketValue": 80000000,
            },
            {
                "player_id": 262608,
                "Name": "Adama Traoré",
                "Nationality": "Ivory Coast",
                "Position": "Defender",
                "MarketValue": 10000000,
            },
        ]
        v.all_clubs = []
        v._career_stats_profiles = {
            "262608": {
                "player_id": 262608,
                "name": "Adama Traoré",
                "nationality": "Mali",
                "position": "Midfield",
            }
        }
        v._get_legend_crosswalk = lambda: {
            "Roberto Baggio": {
                "player_id": 4153,
                "nationality": "Italy",
                "position": "Attack - Second Striker",
                "clubs": ["Juventus"],
            }
        }
        v._get_career_db_entities = lambda: ({}, {}, {})

        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".csv", encoding="utf-8", delete=False
        ) as tmp_csv:
            tmp_csv.write("game_day,player_id,player_name,position\n")
            tmp_csv.write("1,4182,Claude Makélélé,Midfield - Defensive Midfield\n")
            tmp_csv_path = tmp_csv.name

        try:
            v._destination_csv_path = tmp_csv_path
            v.issues = []
            v.audit_master_entities()
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        finally:
            os.unlink(tmp_csv_path)

        self.assertTrue(
            any("consecutive whitespace in Name 'Miguel  Xavier'" in m for m in err_msgs),
            err_msgs,
        )
        self.assertTrue(
            any("raw compound Position string 'Attack - Second Striker'" in m for m in err_msgs),
            err_msgs,
        )
        self.assertTrue(
            any(
                "daily_destination_games.csv" in m
                and "raw compound position string 'Midfield - Defensive Midfield'" in m
                for m in err_msgs
            ),
            err_msgs,
        )
        self.assertTrue(
            any(
                "historical_careers.json ('Roberto Baggio'): raw compound position string 'Attack - Second Striker'"
                in m
                for m in err_msgs
            ),
            err_msgs,
        )
        self.assertTrue(
            any(
                "player_id=262608): Nationality contradiction 'Ivory Coast' vs data/player_career_stats_summary.json 'Mali'"
                in m
                for m in err_msgs
            ),
            err_msgs,
        )
        self.assertTrue(
            any(
                "player_id=262608): Position contradiction 'Defender' vs data/player_career_stats_summary.json 'Midfield'"
                in m
                for m in err_msgs
            ),
            err_msgs,
        )

    def test_sanitize_non_identical_homonym_leaks_and_preserve_legends(self):
        from scripts.enrich_player_market_values import sanitize_cloned_homonym_valuations

        players_by_id = {
            # Non-identical homonym leak: legend Alexis Sánchez (80M) vs obscure namesake (70M, zero clubs)
            "40433": {
                "player_id": 40433,
                "Name": "Alexis Sánchez",
                "Nationality": "Chile",
                "Position": "Attack",
                "MarketValue": 80000000,
            },
            "943238": {
                "player_id": 943238,
                "Name": "Alexis Sanchez",
                "Nationality": "Argentina",
                "Position": "Goalkeeper",
                "MarketValue": 70000000,
            },
            # Non-identical homonym leak: prominent Giovanni Leoni (25M) vs obscure namesake (29.45M, non-prominent clubs)
            "1086619": {
                "player_id": 1086619,
                "Name": "Giovanni Leoni",
                "Nationality": "Italy",
                "Position": "Defender",
                "MarketValue": 25000000,
            },
            "956555": {
                "player_id": 956555,
                "Name": "Giovanni Leoni",
                "Nationality": "Italy",
                "Position": "Goalkeeper",
                "MarketValue": 29450000,
            },
            # Retired custom-ID legend in legend_pids with zero pkl club records must be preserved
            "custom:player:pele-brazil-attack": {
                "player_id": "custom:player:pele-brazil-attack",
                "Name": "Pelé",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 180000000,
            },
            "106987": {
                "player_id": 106987,
                "Name": "Pelé",
                "Nationality": "Guinea-Bissau",
                "Position": "Midfield",
                "MarketValue": 10000000,
            },
            # Legitimate distinct homonyms: both have senior club prominence or authoritative MV
            "100": {
                "player_id": 100,
                "Name": "Danilo",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 25000000,
            },
            "200": {
                "player_id": 200,
                "Name": "Danilo",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 18000000,
            },
        }
        authoritative_mv_by_id = {
            40433: 80000000,
            943238: 0,
            1086619: 25000000,
            956555: 25000,
            "custom:player:pele-brazil-attack": 180000000,
            106987: 10000000,
            100: 25000000,
            200: 18000000,
        }
        legend_pids = {40433, "custom:player:pele-brazil-attack"}
        pkl_clubs_by_id = {
            40433: {"Arsenal", "Barcelona"},
            1086619: {"Liverpool", "Parma"},
            956555: {"Acireale", "Fermana"},
            106987: {"Monaco"},
            100: {"Juventus"},
            200: {"PSG"},
        }
        club_mv_by_norm = {
            "arsenal": 1000000000,
            "barcelona": 1000000000,
            "liverpool": 1200000000,
            "monaco": 300000000,
            "juventus": 600000000,
            "psg": 1100000000,
        }

        reset_count = sanitize_cloned_homonym_valuations(
            players_by_id=players_by_id,
            authoritative_mv_by_id=authoritative_mv_by_id,
            legend_pids=legend_pids,
            pkl_clubs_by_id=pkl_clubs_by_id,
            club_mv_by_norm=club_mv_by_norm,
            country_norms=set(),
        )

        self.assertEqual(reset_count, 2)
        self.assertEqual(players_by_id["943238"]["MarketValue"], 0)
        self.assertEqual(players_by_id["956555"]["MarketValue"], 25000)
        self.assertEqual(players_by_id["40433"]["MarketValue"], 80000000)
        self.assertEqual(players_by_id["1086619"]["MarketValue"], 25000000)
        self.assertEqual(
            players_by_id["custom:player:pele-brazil-attack"]["MarketValue"], 180000000
        )
        self.assertEqual(players_by_id["106987"]["MarketValue"], 10000000)
        self.assertEqual(players_by_id["100"]["MarketValue"], 25000000)
        self.assertEqual(players_by_id["200"]["MarketValue"], 18000000)

    def test_apply_player_metadata_override_replaces_non_empty_metadata(self):
        from scripts.enrich_player_market_values import apply_player_metadata_override

        overrides = {
            "15445": {"Nationality": "Brazil", "Position": "Midfield"},
            "214104": {"Nationality": "England", "Position": "Attack"},
        }
        nat, pos, applied = apply_player_metadata_override(15445, "Italy", "Goalkeeper", overrides)
        self.assertTrue(applied)
        self.assertEqual(nat, "Brazil")
        self.assertEqual(pos, "Midfield")

        nat2, pos2, applied2 = apply_player_metadata_override(
            214104, "Wales", "Defender", overrides
        )
        self.assertTrue(applied2)
        self.assertEqual(nat2, "England")
        self.assertEqual(pos2, "Attack")

        nat3, pos3, applied3 = apply_player_metadata_override(999999, "Spain", "Attack", overrides)
        self.assertFalse(applied3)
        self.assertEqual((nat3, pos3), ("Spain", "Attack"))

    def test_attach_homonym_disambiguators_uses_overrides_and_extra_clubs(self):
        from scripts.enrich_player_market_values import attach_homonym_disambiguators

        players = [
            {
                "player_id": 147094,
                "Name": "José Izquierdo",
                "Nationality": "Colombia",
                "Position": "Attack",
                "MarketValue": 14000000,
            },
            {
                "player_id": 7725,
                "Name": "José Izquierdo",
                "Nationality": "Colombia",
                "Position": "Attack",
                "MarketValue": 0,
            },
            {
                "player_id": 84481,
                "Name": "Éder",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 0,
            },
            {
                "player_id": 149452,
                "Name": "Éder",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 8000000,
            },
        ]
        attach_homonym_disambiguators(
            players,
            pkl_clubs_by_id={7725: {"Osasuna"}, 149452: {"Ponte Preta"}},
            club_mv_by_norm={"club brugge": 150000000, "ponte preta": 10000000},
            country_norms={"colombia", "portugal"},
            metadata_overrides_by_id={"84481": {"Disambiguator": "Lille"}},
            extra_clubs_by_id={"147094": ["Club Brugge", "Brighton"]},
        )
        by_id = {p["player_id"]: p for p in players}
        self.assertEqual(by_id[147094]["Disambiguator"], "Club Brugge")
        self.assertEqual(by_id[7725]["Disambiguator"], "Osasuna")
        self.assertEqual(by_id[84481]["Disambiguator"], "Lille")
        self.assertEqual(by_id[149452]["Disambiguator"], "Ponte Preta")

    def test_all_players_repaired_homonyms_felix_and_zero_raw_id_disambiguators(self):
        import re

        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            players = json.load(f)
        by_id = {str(p.get("player_id")): p for p in players}

        raw_id_disambigs = [
            (p.get("player_id"), p.get("Name"), p.get("Disambiguator"))
            for p in players
            if re.match(r"^#\d+$", str(p.get("Disambiguator") or "").strip())
        ]
        self.assertEqual(
            raw_id_disambigs, [], f"Found raw #<id> disambiguators: {raw_id_disambigs}"
        )

        felix = by_id["custom:player:felix-brazil-defender"]
        self.assertEqual(felix["Nationality"], "Brazil")
        self.assertEqual(felix["Position"], "Goalkeeper")

        expected = {
            "15445": ("Brazil", "Midfield"),
            "214104": ("England", "Attack"),
            "1396": ("Brazil", "Attack"),
            "42352": ("Brazil", "Midfield"),
            "190185": ("Brazil", "Defender"),
            "187828": ("Uruguay", "Attack"),
        }
        for pid, (exp_nat, exp_pos) in expected.items():
            self.assertEqual(
                (by_id[pid]["Nationality"], by_id[pid]["Position"]),
                (exp_nat, exp_pos),
                f"Unexpected metadata for player_id={pid}: {by_id[pid]}",
            )

    def test_this_and_that_days_47_65_189_repaired(self):
        import csv

        csv_path = os.path.join(ROOT_DIR, "daily_this_and_that_games.csv")
        rows_by_day = {}
        with open(csv_path, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if row["game_day"] in ("47", "65", "189"):
                    rows_by_day[row["game_day"]] = row

        # Day 65 (Wales + Manchester United) grew from 5 to 8 after backfilling
        # verified senior academy debutants (Tom Lawrence, Dylan Levitt, Regan Poole).
        for day, excluded_pid, expected_count in (("47", 15445, 7), ("65", 214104, 8)):
            row = rows_by_day[day]
            names = json.loads(row["answer_names"])
            vids = json.loads(row["valid_player_ids"])
            details = json.loads(row["answer_details"])
            self.assertEqual(int(row["total_answers"]), expected_count)
            self.assertEqual(len(names), expected_count)
            self.assertEqual(len(vids), expected_count)
            self.assertEqual(len(details), expected_count)
            self.assertNotIn(excluded_pid, vids)
            self.assertFalse(any(d.get("player_id") == excluded_pid for d in details))

        day189_details = json.loads(rows_by_day["189"]["answer_details"])
        ewerthon = [d for d in day189_details if d.get("player_id") == 1396]
        self.assertEqual(len(ewerthon), 1)
        self.assertEqual(ewerthon[0]["position"], "Attack")

    def test_reconcile_homonym_metadata_from_cache_and_allowlist(self):
        from scripts.enrich_player_market_values import (
            HOMONYM_CACHE_ANOMALY_ALLOWLIST,
            apply_player_metadata_override,
            reconcile_homonym_metadata_from_cache,
        )

        self.assertIn(4151, HOMONYM_CACHE_ANOMALY_ALLOWLIST)
        self.assertIn(102017, HOMONYM_CACHE_ANOMALY_ALLOWLIST)

        players_by_id = {
            # Swapped homonym pair: 812625 (actually Uruguay/Attack) vs 999001 (Argentina/Defender)
            "812625": {
                "player_id": 812625,
                "Name": "Agustín Álvarez",
                "Nationality": "Argentina",
                "Position": "Defender",
            },
            "999001": {
                "player_id": 999001,
                "Name": "Agustín Álvarez",
                "Nationality": "Uruguay",
                "Position": "Attack",
            },
            # Tied overlap pair -> must NOT be modified
            "700001": {
                "player_id": 700001,
                "Name": "Tie Player",
                "Nationality": "Spain",
                "Position": "Defender",
            },
            "700002": {
                "player_id": 700002,
                "Name": "Tie Player",
                "Nationality": "Portugal",
                "Position": "Attack",
            },
            # Single-club overlap (< 2) -> must NOT be modified
            "700003": {
                "player_id": 700003,
                "Name": "One Club",
                "Nationality": "France",
                "Position": "Midfield",
            },
            "700004": {
                "player_id": 700004,
                "Name": "One Club",
                "Nationality": "Belgium",
                "Position": "Attack",
            },
            # Cache anomaly allowlist: 4151 Aldair must stay Brazil/Defender
            "4151": {
                "player_id": 4151,
                "Name": "Aldair",
                "Nationality": "Brazil",
                "Position": "Defender",
            },
            "194603": {
                "player_id": 194603,
                "Name": "Aldair",
                "Nationality": "Guinea-Bissau",
                "Position": "Attack",
            },
            # Cache anomaly allowlist: 102017 Jorginho must stay Italy/Midfield
            "102017": {
                "player_id": 102017,
                "Name": "Jorginho",
                "Nationality": "Italy",
                "Position": "Midfield",
            },
            "999002": {
                "player_id": 999002,
                "Name": "Jorginho",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
        }
        pkl_clubs_by_id = {
            812625: {"Peñarol", "Sassuolo", "Sampdoria", "Elche", "Argentina"},
            999001: {"Godoy Cruz"},
            700001: {"Sevilla", "Valencia"},
            700003: {"Lyon"},
            4151: {"Flamengo", "Benfica", "Roma", "Genoa"},
            102017: {"Verona", "Napoli", "Chelsea", "Arsenal"},
        }
        cache_records = [
            {
                "Name": "Agustín Álvarez",
                "Nationality": "Uruguay",
                "Position": "Centre-Forward",
                "Clubs": "Peñarol, Sassuolo, Sampdoria, Elche",
            },
            {
                "Name": "Tie Player",
                "Nationality": "Portugal",
                "Position": "Attack",
                "Clubs": "Sevilla, Valencia",
            },
            {
                "Name": "Tie Player",
                "Nationality": "Spain",
                "Position": "Defender",
                "Clubs": "Sevilla, Valencia",
            },
            {
                "Name": "One Club",
                "Nationality": "Belgium",
                "Position": "Attack",
                "Clubs": "Lyon, Anderlecht",
            },
            {
                "Name": "Aldair",
                "Nationality": "Guinea-Bissau",
                "Position": "Left Winger",
                "Clubs": "Flamengo, Benfica, Roma, Genoa",
            },
            {
                "Name": "Jorginho",
                "Nationality": "Brazil",
                "Position": "Attacking Midfield",
                "Clubs": "Verona, Napoli, Chelsea, Arsenal",
            },
        ]

        reconciled = reconcile_homonym_metadata_from_cache(
            players_by_id=players_by_id,
            pkl_clubs_by_id=pkl_clubs_by_id,
            catalog_cache_records=cache_records,
            club_cleaner=lambda c: c,
        )
        self.assertEqual(reconciled, 1)
        self.assertEqual(players_by_id["812625"]["Nationality"], "Uruguay")
        self.assertEqual(players_by_id["812625"]["Position"], "Attack")
        # Untouched: tie, < 2 clubs, and allowlisted cache anomalies
        self.assertEqual(players_by_id["700001"]["Nationality"], "Spain")
        self.assertEqual(players_by_id["700003"]["Nationality"], "France")
        self.assertEqual(players_by_id["4151"]["Nationality"], "Brazil")
        self.assertEqual(players_by_id["4151"]["Position"], "Defender")
        self.assertEqual(players_by_id["102017"]["Nationality"], "Italy")

        # Precedence check: explicit override beats automated cache match
        ov_nat, ov_pos, applied = apply_player_metadata_override(
            812625,
            players_by_id["812625"]["Nationality"],
            players_by_id["812625"]["Position"],
            {"812625": {"Nationality": "Uruguay", "Position": "Midfield"}},
        )
        self.assertTrue(applied)
        self.assertEqual((ov_nat, ov_pos), ("Uruguay", "Midfield"))

    def test_all_players_homonym_reconciliation_and_non_cache_overrides(self):
        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            players = json.load(f)
        by_id = {str(p.get("player_id")): p for p in players}

        expected = {
            # Cache-reconciled homonyms
            "1089144": ("Brazil", "Attack"),  # Gabriel Carvalho
            "812625": ("Uruguay", "Attack"),  # Agustín Álvarez
            # Verified cache-anomaly allowlist preserved
            "4151": ("Brazil", "Defender"),  # Aldair
            "102017": ("Italy", "Midfield"),  # Jorginho
            # Non-cache manual overrides
            "93935": ("Spain", "Defender"),  # Sergio Escudero
            "54836": ("Argentina", "Defender"),  # Sergio Escudero
            "227183": ("England", "Attack"),  # Sam Gallagher
            "126624": ("Australia", "Defender"),  # Sam Gallagher
            "14378": ("Portugal", "Defender"),  # Tito
            "253963": ("Spain", "Defender"),  # Tito
            "54275": ("Brazil", "Defender"),  # André Santos
            "131666": ("Portugal", "Midfield"),  # André Santos
            "61891": ("Brazil", "Defender"),  # Fábio
            "22415": ("Brazil", "Goalkeeper"),  # Fábio
            "933018": ("England", "Attack"),  # Tom Watson
            "874012": ("England", "Goalkeeper"),  # Tom Watson
            "1095551": ("Brazil", "Attack"),  # Beto
        }
        for pid, (exp_nat, exp_pos) in expected.items():
            self.assertIn(pid, by_id, f"Missing expected player_id={pid} in all_players.json")
            self.assertEqual(
                (by_id[pid]["Nationality"], by_id[pid]["Position"]),
                (exp_nat, exp_pos),
                f"Unexpected metadata for player_id={pid}: {by_id[pid]}",
            )


if __name__ == "__main__":
    unittest.main()
