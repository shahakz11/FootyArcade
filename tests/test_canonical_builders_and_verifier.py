"""
tests/test_canonical_builders_and_verifier.py
==============================================
Unit tests verifying the four canonical builder & Tier 1 verifier invariants:
  1. Passport FC: zero nationality contradictions and zero exact-name misses against all_players.json;
     PuzzleVerifier.audit_passport_fc fails deterministically on injected contradictions or exact-name misses.
  2. Player Chain: strict subset monotonicity across consecutive steps and exact-match target_player
     membership in every step; fixed per-entity canonical spellings prevent mid-chain flips;
     PuzzleVerifier.audit_player_chain fails deterministically on expanding pools or missing target_player.
  3. Teammates: zero non-canonical nationality strings in main player and nested teammates[];
     PuzzleVerifier.audit_teammates fails deterministically on injected non-canonical nation labels.
  4. This & That: TOP_NATIONS uses canonical 'Ireland', zero non-canonical nation strings in statements
     or answer_details; PuzzleVerifier.audit_this_and_that fails deterministically on injected non-canonical labels.
"""

import builtins
import csv
import importlib
import json
import os
import re
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import build_passport_fc_datasets as bpfc
import build_played_with_datasets as bpw
import build_player_chain_datasets as bpc
import build_teammates_datasets as btd
import build_this_and_that_datasets as btat
import build_transfer_datasets as btr
from scripts.alias_utils import normalize_search_text
from scripts.nationality_utils import get_canonical_nationalities, normalize_nationality
from scripts import player_scores_utils as psu
from scripts import transfermarkt_club_aliases as tca
from scripts.verify_daily_puzzles import PuzzleVerifier, load_master_entities


class TestCanonicalBuildersAndVerifier(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._cached_master_entities = load_master_entities()

        def _cloned_master_entities():
            all_clubs, all_players, club_set, player_set = cls._cached_master_entities
            return list(all_clubs), list(all_players), set(club_set), set(player_set)

        patcher = patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            side_effect=_cloned_master_entities,
        )
        patcher.start()
        cls.addClassCleanup(patcher.stop)

        cls.canon_nats = get_canonical_nationalities()
        cls.ap_exact_nats = {}
        for p in cls._cached_master_entities[1]:
            if isinstance(p, dict) and p.get("Name"):
                nat = normalize_nationality(p.get("Nationality", ""))
                if nat:
                    cls.ap_exact_nats.setdefault(p["Name"], set()).add(nat)

    def _new_verifier(self):
        return PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)

    # ── 1. Passport FC ──────────────────────────────────────────────────

    def test_passport_fc_csv_zero_contradictions_and_exact_misses(self):
        csv_path = os.path.join(PROJECT_ROOT, "daily_passport_fc_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 1440)
        for r in rows:
            nat = normalize_nationality(r["nationality"])
            self.assertIn(r["nationality"], self.canon_nats)
            for vp in json.loads(r["valid_players"]):
                self.assertIn(
                    vp,
                    self.ap_exact_nats,
                    f"Day {r['game_day']} ({r['club']} / {nat}): exact-name miss '{vp}'",
                )
                self.assertIn(
                    nat,
                    self.ap_exact_nats[vp],
                    f"Day {r['game_day']} ({r['club']} / {nat}): '{vp}' has {self.ap_exact_nats[vp]}",
                )

    def test_verifier_passport_fc_fails_on_injected_nationality_contradiction(self):
        verifier = self._new_verifier()
        fake_game = {
            "club": "Bayern Munich",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "Germany",
                    # Paul Wanner's all_players.json nationality is Austria
                    "valid_players": ["Thomas Müller", "Paul Wanner"],
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_passport_fc", return_value=(fake_game, {})):
            verifier.audit_passport_fc(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Paul Wanner" in msg and "nationality contradiction" in msg for msg in errors),
            f"Expected nationality contradiction error for Paul Wanner, got: {errors}",
        )

    def test_verifier_passport_fc_fails_on_injected_homonym_contradiction(self):
        verifier = self._new_verifier()
        fake_game = {
            "club": "Real Madrid",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "Portugal",
                    # 'Luís Figo' (accented) is Timor-Leste in all_players.json; Portugal is 'Luis Figo'
                    "valid_players": ["Cristiano Ronaldo", "Luís Figo"],
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_passport_fc", return_value=(fake_game, {})):
            verifier.audit_passport_fc(998)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Luís Figo" in msg and "nationality contradiction" in msg for msg in errors),
            f"Expected homonym contradiction error for Luís Figo, got: {errors}",
        )

    def test_passport_fc_canonicalize_existing_resolves_homonyms_and_drops_contradictions(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "daily_passport_fc_games.csv")
            fieldnames = [
                "game_day",
                "club",
                "step_number",
                "total_steps",
                "difficulty",
                "nationality",
                "pool_size",
                "sample_players",
                "valid_players",
            ]
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fieldnames)
                w.writeheader()
                w.writerow(
                    {
                        "game_day": 1,
                        "club": "Real Madrid",
                        "step_number": 1,
                        "total_steps": 4,
                        "difficulty": "Medium",
                        "nationality": "Portugal",
                        "pool_size": 3,
                        "sample_players": json.dumps(
                            ["Cristiano Ronaldo", "Luís Figo", "Diego Maradona"]
                        ),
                        "valid_players": json.dumps(
                            ["Cristiano Ronaldo", "Luís Figo", "Diego Maradona"]
                        ),
                    }
                )
            bpfc.canonicalize_existing_puzzles(out_csv=csv_path, base_dir=PROJECT_ROOT)
            with open(csv_path, encoding="utf-8") as f:
                row = next(csv.DictReader(f))
            vps = json.loads(row["valid_players"])
            self.assertIn("Cristiano Ronaldo", vps)
            self.assertIn("Luis Figo", vps)
            self.assertNotIn("Luís Figo", vps)
            self.assertNotIn("Diego Maradona", vps)

    def test_verifier_passport_fc_shares_cached_career_index_and_invalidates_on_change(self):
        import pickle
        from scripts import player_catalog_cache as pcc
        from scripts import verify_daily_puzzles as vdp

        fake_db = (
            {},
            {},
            {},
            {},
            {1001: {"Real Madrid", "Arsenal"}},
        )
        hist_v1 = {"Sample Legend": {"player_id": 1002, "clubs": ["Barcelona"]}}
        hist_v2 = {"Sample Legend": {"player_id": 1002, "clubs": ["Barcelona", "Juventus"]}}

        with tempfile.TemporaryDirectory() as tmpdir:
            pkl_path = os.path.join(tmpdir, ".player_career_db.pkl")
            hist_path = os.path.join(tmpdir, "historical_careers.json")
            with open(pkl_path, "wb") as f:
                pickle.dump(fake_db, f)
            with open(hist_path, "w", encoding="utf-8") as f:
                json.dump(hist_v1, f)

            try:
                with (
                    patch.object(vdp, "PROJECT_ROOT", tmpdir),
                    patch.object(
                        bpfc,
                        "_build_offline_career_club_index",
                        wraps=bpfc._build_offline_career_club_index,
                    ) as mock_build,
                ):
                    verifier_1 = self._new_verifier()
                    verifier_2 = self._new_verifier()
                    e2c_1, alias_1, homonyms_1, pid_to_nat_1 = (
                        verifier_1._get_passport_fc_career_index()
                    )
                    e2c_2, alias_2, homonyms_2, pid_to_nat_2 = (
                        verifier_2._get_passport_fc_career_index()
                    )

                    self.assertEqual(mock_build.call_count, 1)
                    self.assertIs(e2c_1, e2c_2)
                    self.assertIs(alias_1, alias_2)
                    self.assertIs(homonyms_1, homonyms_2)
                    self.assertIs(pid_to_nat_1, pid_to_nat_2)
                    self.assertIn("barcelona", e2c_1["1002"])
                    self.assertNotIn("juventus", e2c_1["1002"])

                    # Modifying a source file invalidates the shared cache for subsequent verifiers
                    with open(hist_path, "w", encoding="utf-8") as f:
                        json.dump(hist_v2, f)
                    st = os.stat(hist_path)
                    os.utime(hist_path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

                    verifier_3 = self._new_verifier()
                    e2c_3, _, _, _ = verifier_3._get_passport_fc_career_index()
                    self.assertEqual(mock_build.call_count, 2)
                    self.assertIn("juventus", e2c_3["1002"])
            finally:
                pcc.evict_json_cache_path(tmpdir)

    # ── 2. Player Chain ─────────────────────────────────────────────────

    def test_player_chain_csv_monotonic_and_exact_target_membership(self):
        csv_path = os.path.join(PROJECT_ROOT, "daily_player_chain_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 1425)
        by_day = {}
        for r in rows:
            by_day.setdefault(int(r["game_day"]), []).append(r)

        for day, drows in sorted(by_day.items()):
            drows.sort(key=lambda x: int(x["step_number"]))
            target = drows[0]["target_player"]
            self.assertIn(
                target, self.ap_exact_nats, f"Day {day}: target '{target}' not exact in all_players"
            )
            prev = None
            for r in drows:
                vps = set(json.loads(r["valid_players"]))
                self.assertIn(
                    target,
                    vps,
                    f"Day {day} step {r['step_number']}: target '{target}' omitted from valid_players",
                )
                if prev is not None:
                    self.assertTrue(
                        vps.issubset(prev),
                        f"Day {day} step {r['step_number']}: non-monotonic additions {sorted(vps - prev)}",
                    )
                prev = vps

    def test_player_chain_fixed_entity_map_uses_player_id(self):
        # Entity 3446 is Portugal's 'Luis Figo' in all_players.json
        fixed_map, _, _, _ = bpc._build_canonical_entity_name_map(
            {3446: "Luís Figo"},
            all_players_path=os.path.join(PROJECT_ROOT, "all_players.json"),
        )
        self.assertEqual(fixed_map[3446], "Luis Figo")

    def test_verifier_player_chain_fails_on_expanding_pool_and_missing_target(self):
        verifier = self._new_verifier()
        fake_game = {
            "target_player": "Luis Figo",
            "target_nationality": "Portugal",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Barcelona",
                    "active_clubs": ["Barcelona"],
                    "valid_players": ["Luís Figo", "Ronaldo"],
                },
                {
                    "step_number": 2,
                    "club": "Real Madrid",
                    "active_clubs": ["Barcelona", "Real Madrid"],
                    "valid_players": ["Luis Figo", "Ronaldo"],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_player_chain", return_value=(fake_game, {})):
            verifier.audit_player_chain(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("omits exact-match target_player" in msg for msg in errors),
            f"Expected exact-match target omission error, got: {errors}",
        )
        self.assertTrue(
            any("breaks subset monotonicity" in msg for msg in errors),
            f"Expected subset monotonicity error, got: {errors}",
        )

    # ── 3. Teammates ────────────────────────────────────────────────────

    def test_teammates_csv_all_nationalities_canonical(self):
        csv_path = os.path.join(PROJECT_ROOT, "daily_teammates_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 365)
        for r in rows:
            if r["nationality"]:
                self.assertIn(r["nationality"], self.canon_nats)
            for tm in json.loads(r["teammates"]):
                if tm.get("nationality"):
                    self.assertIn(tm["nationality"], self.canon_nats)

    def test_teammates_generate_puzzles_normalizes_nationalities(self):
        p_info = {
            1: {
                "player_id": 1,
                "name": "Star Player",
                "nationality": "Türkiye",
                "position": "Midfield",
                "peak_value_eur": 80_000_000,
                "image_url": "https://img.a.com/1.jpg",
            }
        }
        teammate_matrix = {1: {}}
        teammate_shared_clubs = {1: {}}
        raw_nats = [
            "Türkiye",
            "Cote d'Ivoire",
            "Korea, South",
            "Bosnia-Herzegovina",
            "Republic of Ireland",
        ]
        for idx in range(10):
            tid = 100 + idx
            p_info[tid] = {
                "player_id": tid,
                "name": f"TM {idx}",
                "nationality": raw_nats[idx % len(raw_nats)],
                "position": "Midfield",
                "peak_value_eur": 80_000_000 - idx * 7_000_000,
                "image_url": f"https://img.a.com/{tid}.jpg",
            }
            teammate_matrix[1][tid] = 5
            teammate_shared_clubs[1][tid] = {"Club A"}

        rows = btd.generate_puzzles(
            p_info, {1}, teammate_matrix, teammate_shared_clubs, num_days=1, seed=42
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["nationality"], "Turkey")
        tms = json.loads(rows[0]["teammates"])
        for tm in tms:
            self.assertIn(tm["nationality"], self.canon_nats)

    def test_verifier_teammates_fails_on_non_canonical_nationality(self):
        verifier = self._new_verifier()
        fake_game = {
            "game_day": 999,
            "main_player": {
                "player_id": 1,
                "name": "Hakan Çalhanoğlu",
                "nationality": "Türkiye",
                "position": "Midfield",
                "peak_value_eur": 50_000_000,
                "image_url": "https://img.a.com/1.jpg",
            },
            "teammates": [
                {
                    "player_id": 100 + i,
                    "name": "Lionel Messi",
                    "nationality": "Cote d'Ivoire" if i == 0 else "Argentina",
                    "position": "Attack",
                    "peak_value_eur": 50_000_000 - i * 3_000_000,
                    "image_url": f"https://img.a.com/{i}.jpg",
                    "shared_clubs": ["Inter"],
                    "matches_together": 10,
                }
                for i in range(10)
            ],
        }
        with patch("fetch_daily.load_teammates", return_value=(fake_game, {})):
            verifier.audit_teammates(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Türkiye" in msg and "non-canonical" in msg for msg in errors),
            f"Expected non-canonical main nationality error, got: {errors}",
        )
        self.assertTrue(
            any("Cote d'Ivoire" in msg and "non-canonical" in msg for msg in errors),
            f"Expected non-canonical teammate nationality error, got: {errors}",
        )

    # ── 4. This & That ──────────────────────────────────────────────────

    def test_this_and_that_top_nations_and_csv_all_canonical(self):
        self.assertIn("Ireland", btat.TOP_NATIONS)
        self.assertNotIn("Republic of Ireland", btat.TOP_NATIONS)
        for n in btat.TOP_NATIONS:
            self.assertIn(n, self.canon_nats, f"Non-canonical nation in TOP_NATIONS: {n}")

        csv_path = os.path.join(PROJECT_ROOT, "daily_this_and_that_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 360)
        for r in rows:
            for col in ("statement_a", "statement_b"):
                val = r[col]
                if val.startswith("Represented ") and val.endswith(" internationally"):
                    nat = val[len("Represented ") : -len(" internationally")].strip()
                    self.assertIn(nat, self.canon_nats, f"Day {r['game_day']} {col}: {nat}")
            for d in json.loads(r["answer_details"]):
                if d.get("nationality"):
                    self.assertIn(d["nationality"], self.canon_nats)
                for dk in ("detail_a", "detail_b"):
                    val = d.get(dk, "")
                    if val.startswith("Represented ") and val.endswith(" internationally"):
                        nat = val[len("Represented ") : -len(" internationally")].strip()
                        self.assertIn(nat, self.canon_nats, f"Day {r['game_day']} {dk}: {nat}")

    def test_verifier_this_and_that_fails_on_non_canonical_nation_label(self):
        verifier = self._new_verifier()
        fake_game = {
            "category": "club_nation",
            "statement_a": "Played for Liverpool",
            "statement_b": "Represented Republic of Ireland internationally",
            "answer_names": ["Robbie Keane"],
            "answer_details": [
                {
                    "name": "Robbie Keane",
                    "nationality": "Republic of Ireland",
                    "detail_a": "Played for Liverpool",
                    "detail_b": "Represented Republic of Ireland internationally",
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(fake_game, {})):
            verifier.audit_this_and_that(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Republic of Ireland" in msg and "statement_b" in msg for msg in errors),
            f"Expected non-canonical statement_b error, got: {errors}",
        )
        self.assertTrue(
            any("answer_details[1].nationality" in msg for msg in errors),
            f"Expected non-canonical answer_details nationality error, got: {errors}",
        )
        self.assertTrue(
            any("answer_details[1].detail_b" in msg for msg in errors),
            f"Expected non-canonical answer_details detail_b error, got: {errors}",
        )

    # ── 5. Entity-ID Career Joins & Zero-Overlap Legend Crosswalk ───────

    def test_reconcile_legend_records_requires_club_overlap_and_zero_homonym_merges(self):
        from collections import defaultdict
        import pickle

        # Synthetic zero-overlap numeric entity must NOT absorb legend clubs
        club_to_entities = defaultdict(set, {"Vitória": {387925}})
        entity_name = {387925: "Ronaldo"}
        entity_clubs = defaultdict(set, {387925: {"Vitória", "Brazil"}})
        entity_nationality = {387925: "Brazil"}
        player_metadata = {}
        legends = {
            "Ronaldo": {
                "nationality": "Brazil",
                "position": "Attack",
                "clubs": ["Barcelona", "Real Madrid", "Inter"],
                "player_id": "custom:player:ronaldo-test-brazil-attack",
            }
        }
        bpc.reconcile_legend_records(
            legends,
            entity_name,
            entity_clubs,
            entity_nationality,
            club_to_entities,
            player_metadata,
        )
        # Modern entity 387925 must remain unpolluted
        self.assertNotIn("Barcelona", entity_clubs[387925])
        self.assertNotIn("Real Madrid", entity_clubs[387925])
        self.assertIn("custom:player:ronaldo-test-brazil-attack", entity_clubs)

        # Real .player_career_db.pkl must have 0 homonym-merged p_clubs keys and intact Monaco roster
        with open(os.path.join(PROJECT_ROOT, ".player_career_db.pkl"), "rb") as f:
            real_p_clubs, _meta, real_c2e, real_ename, real_eclubs = pickle.load(f)
        self.assertGreaterEqual(len(real_c2e.get("AS Monaco", set())), 200)
        name_to_eids = {}
        for eid, nm in real_ename.items():
            name_to_eids.setdefault(nm, []).append(eid)
        merged_count = 0
        for pname, clubs in real_p_clubs.items():
            eids = name_to_eids.get(pname, [])
            if len(eids) > 1 and clubs:
                if not any(clubs.issubset(real_eclubs.get(eid, set())) for eid in eids):
                    merged_count += 1
        self.assertEqual(merged_count, 0, "p_clubs must not union clubs across homonym entities")

    def test_regression_single_entity_joins_across_four_daily_csvs(self):
        # 1. Anyone But audited legend days
        ab_expected = {
            191: ("Dida", "5800"),
            195: ("Cafu", "5937"),
            196: ("Adriano", "5876"),
            209: ("Rivaldo", "3372"),
            223: ("Raúl", "7349"),
            271: ("Emerson", "70"),
            311: ("Ronaldo", "3140"),
            312: ("Aílton", "516"),
            317: ("Cris", "3165"),
            318: ("Roberto Carlos", "7518"),
            326: ("Deco", "8564"),
            335: ("Pelé", "custom:player:pele-brazil-attack"),
        }
        with open(os.path.join(PROJECT_ROOT, "daily_anyone_but_games.csv"), encoding="utf-8") as f:
            ab_by_day = {}
            for r in csv.DictReader(f):
                ab_by_day.setdefault(int(r["game_day"]), r)
        for day, (exp_name, exp_pid) in ab_expected.items():
            self.assertEqual(ab_by_day[day]["excluded_player"], exp_name)
            self.assertEqual(str(ab_by_day[day]["excluded_player_id"]), exp_pid)

        # 2. This & That Days 62, 86, 272
        with open(
            os.path.join(PROJECT_ROOT, "daily_this_and_that_games.csv"), encoding="utf-8"
        ) as f:
            tat_by_day = {int(r["game_day"]): r for r in csv.DictReader(f)}
        self.assertTrue(4 <= int(tat_by_day[62]["total_answers"]) <= 9)
        self.assertNotIn("Ronaldo", json.loads(tat_by_day[86]["answer_names"]))
        d272_details = {d["name"]: d for d in json.loads(tat_by_day[272]["answer_details"])}
        self.assertEqual(d272_details["Patrick Vieira"]["nationality"], "France")

        # 3. Player Chain Days 2, 83, 155, 208
        with open(
            os.path.join(PROJECT_ROOT, "daily_player_chain_games.csv"), encoding="utf-8"
        ) as f:
            pc_rows = list(csv.DictReader(f))
        pc_by_day = {}
        for r in pc_rows:
            pc_by_day.setdefault(int(r["game_day"]), []).append(r)
        self.assertNotIn("Dida", json.loads(pc_by_day[2][0]["valid_players"]))
        self.assertEqual(pc_by_day[83][0]["target_nationality"], "Italy")
        self.assertNotIn("Emiliano Martínez", json.loads(pc_by_day[155][0]["valid_players"]))
        self.assertEqual(pc_by_day[208][0]["target_nationality"], "Brazil")

    # ── 6. Played With & Cross-Mode Teammates Count Parity ─────────────

    def test_played_with_csv_zero_blank_or_non_canonical_nationalities(self):
        csv_path = os.path.join(PROJECT_ROOT, "daily_played_with_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 1825)
        for idx, r in enumerate(rows, start=2):
            m_nat = (r.get("mystery_nationality") or "").strip()
            t_nat = (r.get("teammate_nationality") or "").strip()
            self.assertTrue(m_nat, f"Line {idx} Day {r['game_day']}: blank mystery_nationality")
            self.assertIn(m_nat, self.canon_nats, f"Line {idx}: non-canonical '{m_nat}'")
            self.assertTrue(t_nat, f"Line {idx} Day {r['game_day']}: blank teammate_nationality")
            self.assertIn(t_nat, self.canon_nats, f"Line {idx}: non-canonical '{t_nat}'")

    def test_played_with_and_teammates_builders_pin_snapshot_and_fallback_nationality(self):
        self.assertEqual(bpw.PINNED_PLAYER_SCORES_VERSION, btd.PINNED_PLAYER_SCORES_VERSION)
        self.assertEqual(bpw.resolve_dataset_path("/tmp/custom-scores"), "/tmp/custom-scores")
        self.assertEqual(btd.resolve_dataset_path("/tmp/custom-scores"), "/tmp/custom-scores")

        nat_by_id, nat_by_name = bpw._load_all_players_nationality_maps(
            os.path.join(PROJECT_ROOT, "all_players.json")
        )
        self.assertEqual(
            bpw.resolve_player_nationality("", 28021, "Samir Handanovic", nat_by_id, nat_by_name),
            "Slovenia",
        )
        self.assertEqual(
            bpw.resolve_player_nationality(None, 134936, "Jesé", nat_by_id, nat_by_name),
            "Spain",
        )
        self.assertEqual(
            bpw.resolve_player_nationality(
                "", 34787, "Julian Baumgartlinger", nat_by_id, nat_by_name
            ),
            "Austria",
        )

    def test_player_scores_utils_imports_with_stdlib_only(self):
        real_import = builtins.__import__

        def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
            root = name.split(".", 1)[0]
            if root in {"pandas", "kagglehub"}:
                raise ImportError(f"blocked optional dependency: {name}")
            return real_import(name, globals, locals, fromlist, level)

        saved = sys.modules.pop("scripts.player_scores_utils", None)
        try:
            with patch("builtins.__import__", side_effect=_guarded_import):
                reloaded = importlib.import_module("scripts.player_scores_utils")
            self.assertEqual(reloaded.PINNED_PLAYER_SCORES_VERSION, "679")
            self.assertEqual(len(reloaded.CLUB_ALIASES), 58)
            self.assertIsInstance(reloaded.YOUTH_CLUB_NAME_RE, re.Pattern)
            self.assertTrue(reloaded.YOUTH_CLUB_NAME_RE.search("Real Madrid Castilla"))
            self.assertTrue(reloaded.YOUTH_CLUB_NAME_RE.search("Ajax U21"))
            self.assertFalse(reloaded.YOUTH_CLUB_NAME_RE.search("Real Madrid"))
            self.assertTrue(callable(reloaded.clean_club_name))
            self.assertTrue(callable(reloaded.resolve_player_scores_dataset_path))
            self.assertTrue(callable(reloaded.load_all_players_nationality_maps))
        finally:
            if saved is not None:
                sys.modules["scripts.player_scores_utils"] = saved

    def test_youth_club_name_re_shared_bindings_and_stdlib_verifier(self):
        from scripts import verify_daily_puzzles as vdp

        self.assertIs(vdp.YOUTH_CLUB_NAME_RE, psu.YOUTH_CLUB_NAME_RE)
        with open(
            os.path.join(PROJECT_ROOT, "scripts", "verify_daily_puzzles.py"),
            encoding="utf-8",
        ) as f:
            vdp_src = f.read()
        self.assertNotIn("youth_club_re", vdp_src)

        saved_pandas = sys.modules.get("pandas")
        saved_agg = sys.modules.pop("scripts.player_stats_aggregator", None)
        inserted_stub = False
        try:
            if "pandas" not in sys.modules:
                pandas_stub = types.ModuleType("pandas")
                pandas_stub.DataFrame = object
                pandas_stub.Series = object
                sys.modules["pandas"] = pandas_stub
                inserted_stub = True
            agg = importlib.import_module("scripts.player_stats_aggregator")
            self.assertIs(agg.YOUTH_CLUB_NAME_RE, psu.YOUTH_CLUB_NAME_RE)
        finally:
            if saved_agg is not None:
                sys.modules["scripts.player_stats_aggregator"] = saved_agg
            else:
                sys.modules.pop("scripts.player_stats_aggregator", None)
            if inserted_stub:
                if saved_pandas is None:
                    sys.modules.pop("pandas", None)
                else:
                    sys.modules["pandas"] = saved_pandas

    def test_player_scores_utils_shared_bindings_and_club_cleaning(self):
        for mod in (bpw, btd):
            self.assertEqual(mod.PINNED_PLAYER_SCORES_VERSION, psu.PINNED_PLAYER_SCORES_VERSION)
            self.assertIs(mod.resolve_dataset_path, psu.resolve_player_scores_dataset_path)
            self.assertIs(mod.clean_club_name, psu.clean_club_name)
            self.assertIs(mod.PREFIX_PATTERN, psu.CLUB_PREFIX_PATTERN)
            self.assertIs(mod.SUFFIX_PATTERN, psu.CLUB_SUFFIX_PATTERN)
            self.assertIs(mod.ALIASES, psu.CLUB_ALIASES)

        self.assertIs(
            bpw._load_all_players_nationality_maps,
            psu.load_all_players_nationality_maps,
        )
        self.assertIs(bpc.PREFIX_PATTERN, psu.CLUB_PREFIX_PATTERN)
        self.assertIs(bpc.SUFFIX_PATTERN, psu.CLUB_SUFFIX_PATTERN)
        self.assertIsNot(bpc.ALIASES, psu.CLUB_ALIASES)
        self.assertIsNot(bpc.clean_club_name, psu.clean_club_name)
        self.assertGreater(len(bpc.ALIASES), len(psu.CLUB_ALIASES))

        self.assertEqual(psu.clean_club_name("FC Bayern München"), "Bayern Munich")
        self.assertEqual(psu.clean_club_name("FC Internazionale Milano"), "Inter Milan")
        self.assertEqual(psu.clean_club_name("FC Porto"), "Porto")
        self.assertEqual(psu.clean_club_name("Valencia CF"), "Valencia")
        self.assertEqual(psu.clean_club_name("Società Sportiva Lazio S.p.A."), "Lazio")
        self.assertEqual(psu.clean_club_name("Associazione Sportiva Roma"), "Roma")
        self.assertEqual(
            psu.clean_club_name("Olympiakos Syndesmos Filathlon Peiraios"), "Olympiacos"
        )
        self.assertEqual(psu.clean_club_name("AO Zenit Sankt-Peterburg"), "Zenit S-Pb")
        self.assertEqual(psu.clean_club_name("A.G.S Asteras Tripolis"), "Asteras Tripolis")
        self.assertEqual(psu.clean_club_name("APS Atromitos Athinon"), "Atromitos")
        self.assertEqual(psu.clean_club_name("PFK CSKA Moskva"), "CSKA Moscow")
        self.assertEqual(psu.clean_club_name("RFK Akhmat Grozny"), "Akhmat Grozny")
        self.assertEqual(psu.clean_club_name("FC AB"), "FC AB")
        self.assertEqual(psu.clean_club_name(""), "")
        self.assertEqual(psu.clean_club_name(None), "")

        # Anchored prefix/suffix regexes must preserve 'Club de/du ...' and mid-string 'Club' tokens
        preserved_names = [
            "Club de Foot Montréal",
            "Club de Lyon",
            "Club du Havre",
            "Club de Regatas Vasco da Gama",
            "Club de Fútbol Cruz Azul",
            "Football Club de Nantes",
            "Football Club de Metz",
            "Football Club Groningen",
            "Football Club Twente",
            "Football Club Utrecht",
            "Football Club Cincinnati",
        ]
        for raw_club in preserved_names:
            cleaned = psu.clean_club_name(raw_club)
            self.assertEqual(
                cleaned, raw_club, f"clean_club_name mangled {raw_club!r} -> {cleaned!r}"
            )
            self.assertFalse(
                cleaned.startswith("de "), f"Unexpected lowercase 'de ' in {cleaned!r}"
            )
            self.assertEqual(
                tca.strip_club_affixes(raw_club),
                raw_club,
                f"strip_club_affixes mangled {raw_club!r}",
            )

    def test_transfermarkt_club_aliases_imports_with_stdlib_only(self):
        real_import = builtins.__import__

        def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
            root = name.split(".", 1)[0]
            if root in {"pandas", "kagglehub"}:
                raise ImportError(f"blocked optional dependency: {name}")
            return real_import(name, globals, locals, fromlist, level)

        saved = sys.modules.pop("scripts.transfermarkt_club_aliases", None)
        try:
            with patch("builtins.__import__", side_effect=_guarded_import):
                reloaded = importlib.import_module("scripts.transfermarkt_club_aliases")
            self.assertEqual(len(reloaded.TRANSFERMARKT_COMMON_CLUB_ALIASES), 223)
            self.assertEqual(len(reloaded.PLAYER_CHAIN_EXTRA_CLUB_ALIASES), 38)
            self.assertEqual(len(reloaded.TRANSFER_DATASET_EXTRA_CLUB_ALIASES), 34)
            self.assertEqual(len(reloaded.PLAYER_CHAIN_CLUB_ALIASES), 261)
            self.assertEqual(len(reloaded.TRANSFER_DATASET_DEFAULT_ALIASES), 257)
            self.assertTrue(callable(reloaded.strip_club_affixes))
            self.assertTrue(callable(reloaded.normalize_al_prefix))
        finally:
            if saved is not None:
                sys.modules["scripts.transfermarkt_club_aliases"] = saved

    def test_transfermarkt_club_aliases_disjoint_keys_and_composition(self):
        common_keys = set(tca.TRANSFERMARKT_COMMON_CLUB_ALIASES)
        pc_extra_keys = set(tca.PLAYER_CHAIN_EXTRA_CLUB_ALIASES)
        td_extra_keys = set(tca.TRANSFER_DATASET_EXTRA_CLUB_ALIASES)

        self.assertEqual(len(common_keys), 223)
        self.assertEqual(len(pc_extra_keys), 38)
        self.assertEqual(len(td_extra_keys), 34)
        self.assertEqual(common_keys & pc_extra_keys, set())
        self.assertEqual(common_keys & td_extra_keys, set())
        self.assertEqual(pc_extra_keys & td_extra_keys, set())

        self.assertEqual(
            tca.PLAYER_CHAIN_CLUB_ALIASES,
            {**tca.TRANSFERMARKT_COMMON_CLUB_ALIASES, **tca.PLAYER_CHAIN_EXTRA_CLUB_ALIASES},
        )
        self.assertEqual(
            tca.TRANSFER_DATASET_DEFAULT_ALIASES,
            {**tca.TRANSFERMARKT_COMMON_CLUB_ALIASES, **tca.TRANSFER_DATASET_EXTRA_CLUB_ALIASES},
        )
        self.assertIs(bpc.ALIASES, tca.PLAYER_CHAIN_CLUB_ALIASES)

        # Representative entries from common, player-chain extra, and transfer-dataset extra maps
        self.assertEqual(tca.PLAYER_CHAIN_CLUB_ALIASES["FC Internazionale Milano"], "Inter")
        self.assertEqual(tca.TRANSFER_DATASET_DEFAULT_ALIASES["FC Internazionale Milano"], "Inter")
        self.assertEqual(tca.PLAYER_CHAIN_CLUB_ALIASES["Racing"], "Racing Santander")
        self.assertEqual(tca.TRANSFER_DATASET_DEFAULT_ALIASES["Racing"], "Racing Santander")
        self.assertEqual(tca.PLAYER_CHAIN_CLUB_ALIASES["Racing Santander"], "Racing Santander")
        self.assertEqual(tca.PLAYER_CHAIN_CLUB_ALIASES["Shakhtar D."], "Shakhtar D.")
        self.assertNotIn("Shakhtar D.", tca.TRANSFER_DATASET_DEFAULT_ALIASES)
        self.assertEqual(tca.TRANSFER_DATASET_DEFAULT_ALIASES["Associazione Sportiva Roma"], "Roma")
        self.assertEqual(tca.PLAYER_CHAIN_CLUB_ALIASES["Associazione Sportiva Roma"], "Roma")
        self.assertEqual(
            tca.TRANSFER_DATASET_DEFAULT_ALIASES["Bologna Football Club 1909"], "Bologna"
        )
        self.assertNotIn("Bologna Football Club 1909", tca.PLAYER_CHAIN_CLUB_ALIASES)

    def test_transfermarkt_club_aliases_helpers_and_builder_cleaners(self):
        # Shared helper behavior
        self.assertEqual(tca.strip_club_affixes("FC Al Wakrah SC."), "Al Wakrah")
        self.assertEqual(
            tca.strip_club_affixes("1. FC Club Union Berlin Football Club FC."), "Union Berlin"
        )
        self.assertEqual(tca.normalize_al_prefix("Al Wakrah"), "Al-Wakrah")
        self.assertEqual(tca.normalize_al_prefix("Al-Hilal"), "Al-Hilal")
        self.assertEqual(tca.normalize_al_prefix("Arsenal"), "Arsenal")

        # build_player_chain_datasets.clean_club_name: youth, non-clubs, disambiguation, aliases, helpers
        self.assertEqual(bpc.clean_club_name("Arsenal U21"), "")
        self.assertEqual(bpc.clean_club_name("Real Madrid Castilla"), "")
        self.assertEqual(bpc.clean_club_name("Retired"), "")
        self.assertEqual(bpc.clean_club_name("Without Club"), "")
        self.assertEqual(bpc.clean_club_name("Liverpool FC Montevideo"), "Liverpool Montevideo")
        self.assertEqual(bpc.clean_club_name("Barcelona SC"), "Barcelona Guayaquil")
        self.assertEqual(bpc.clean_club_name("Arsenal de Sarandí"), "Arsenal de Sarandí")
        self.assertEqual(bpc.clean_club_name("Everton de Viña del Mar"), "Everton de Viña")
        self.assertEqual(bpc.clean_club_name("FC Internazionale Milano"), "Inter")
        self.assertEqual(bpc.clean_club_name("AS Roma"), "Roma")
        self.assertEqual(bpc.clean_club_name("Shakhtar D."), "Shakhtar D.")
        self.assertEqual(bpc.clean_club_name("Shakhtar Donetsk"), "Shakhtar D.")
        self.assertEqual(bpc.clean_club_name("Atlético CP"), "Atlético CP")
        self.assertEqual(bpc.clean_club_name("Atletico CP"), "Atlético CP")
        self.assertEqual(bpc.clean_club_name("FSV Frankfurt"), "FSV Frankfurt")
        self.assertEqual(bpc.clean_club_name("1. FSV Frankfurt"), "FSV Frankfurt")
        self.assertEqual(bpc.clean_club_name("Forest"), "Nottingham Forest")
        self.assertEqual(bpc.clean_club_name("Nott'm Forest"), "Nottingham Forest")
        self.assertEqual(bpc.clean_club_name("E. Frankfurt"), "Eintracht Frankfurt")
        self.assertEqual(bpc.clean_club_name("Frankfurt"), "Eintracht Frankfurt")
        self.assertEqual(bpc.clean_club_name("Fenerbahce"), "Fenerbahçe")
        self.assertEqual(bpc.clean_club_name("Strasbourg Alsace"), "R. Strasbourg")
        self.assertEqual(bpc.clean_club_name("RB Leipzig"), "RB Leipzig")
        self.assertEqual(bpc.clean_club_name("FC Al Wakrah SC."), "Al-Wakrah")
        self.assertEqual(bpc.clean_club_name(None), "")

        # build_transfer_datasets.build_transfer_club_cleaner: defaults, normalized lookup, overrides
        default_cleaner = btr.build_transfer_club_cleaner()
        self.assertEqual(default_cleaner("FC Internazionale Milano"), "Inter")
        self.assertEqual(default_cleaner("AS Roma"), "Roma")
        self.assertEqual(default_cleaner("Associazione Sportiva Roma"), "Roma")
        self.assertEqual(default_cleaner("Al-Ahly"), "Al-Ahli")
        self.assertEqual(default_cleaner("bayern munchen"), "Bayern Munich")
        self.assertEqual(default_cleaner("FC Al Wakrah SC."), "Al-Wakrah")
        self.assertEqual(default_cleaner(""), "")
        self.assertEqual(default_cleaner(None), "")

        override_cleaner = btr.build_transfer_club_cleaner(
            {"Inter Milan": "Custom Inter", "Custom FC": "Custom Club"}
        )
        self.assertEqual(override_cleaner("Inter Milan"), "Custom Inter")
        self.assertEqual(override_cleaner("inter milan"), "Custom Inter")
        self.assertEqual(override_cleaner("Custom FC"), "Custom Club")
        self.assertEqual(override_cleaner("custom fc"), "Custom Club")
        self.assertEqual(override_cleaner("FC Bayern München"), "Bayern Munich")

    def test_load_all_players_nationality_maps_guards_non_dicts_and_strips_player_id(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            sample_path = os.path.join(tmpdir, "all_players.json")
            rows = [
                None,
                "not-a-dict",
                12345,
                ["nested", "list"],
                {"player_id": " 28021 ", "Name": " Samir Handanovic ", "Nationality": " Slovenia "},
                {"player_id": "\t134936\n", "Name": "Jesé", "Nationality": "Spain"},
                {"player_id": 99999, "Name": "Jesé", "Nationality": "Brazil"},
                {"player_id": "   ", "Name": "Blank ID Player", "Nationality": "France"},
                {"player_id": 55555, "Name": "No Nat Player", "Nationality": "   "},
            ]
            with open(sample_path, "w", encoding="utf-8") as f:
                json.dump(rows, f)

            nat_by_id, nat_by_name = psu.load_all_players_nationality_maps(sample_path)
            self.assertEqual(nat_by_id, {"28021": "Slovenia", "134936": "Spain", "99999": "Brazil"})
            self.assertNotIn("", nat_by_id)
            self.assertEqual(
                nat_by_name,
                {
                    "Samir Handanovic": "Slovenia",
                    "Jesé": "Spain",
                    "Blank ID Player": "France",
                },
            )

            # Missing and malformed files degrade cleanly
            self.assertEqual(
                psu.load_all_players_nationality_maps(os.path.join(tmpdir, "missing.json")),
                ({}, {}),
            )
            bad_json_path = os.path.join(tmpdir, "corrupt.json")
            with open(bad_json_path, "w", encoding="utf-8") as f:
                f.write("{invalid json")
            self.assertEqual(psu.load_all_players_nationality_maps(bad_json_path), ({}, {}))

        # Default path resolves repository-root all_players.json
        default_by_id, default_by_name = psu.load_all_players_nationality_maps()
        self.assertEqual(default_by_id.get("28021"), "Slovenia")
        self.assertEqual(default_by_name.get("Samir Handanovic"), "Slovenia")

    def test_verifier_played_with_fails_on_blank_nationality(self):
        verifier = self._new_verifier()
        fake_game = {
            "mystery_player": "Lionel Messi",
            "mystery_id": 28003,
            "mystery_nationality": "",
            "mystery_position": "Attack",
            "mystery_peak_value": 180000000,
            "steps": [
                {
                    "step_number": i,
                    "teammate_name": name,
                    "teammate_nationality": "" if i == 1 else "Spain",
                    "shared_clubs": ["Barcelona"],
                    "appearances_together": 10 * i,
                }
                for i, name in enumerate(
                    [
                        "Samir Handanovic",
                        "Xavi",
                        "Andrés Iniesta",
                        "Sergio Busquets",
                        "Gerard Piqué",
                    ],
                    start=1,
                )
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_played_with", return_value=(fake_game, {})):
            verifier.audit_played_with(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("missing or empty mystery_nationality" in msg.lower() for msg in errors),
            f"Expected missing mystery_nationality error, got: {errors}",
        )
        self.assertTrue(
            any("missing or empty teammate_nationality" in msg.lower() for msg in errors),
            f"Expected missing teammate_nationality error, got: {errors}",
        )

    def test_cross_mode_played_with_and_teammates_zero_count_mismatches(self):
        pw_path = os.path.join(PROJECT_ROOT, "daily_played_with_games.csv")
        tm_path = os.path.join(PROJECT_ROOT, "daily_teammates_games.csv")
        pw_counts = {}
        with open(pw_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pk = tuple(
                    sorted(
                        (
                            normalize_search_text(r["mystery_player"]),
                            normalize_search_text(r["teammate_name"]),
                        )
                    )
                )
                pw_counts.setdefault(pk, set()).add(int(r["appearances_together"]))

        with open(tm_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                m_norm = normalize_search_text(r["name"])
                for tm in json.loads(r["teammates"]):
                    pk = tuple(sorted((m_norm, normalize_search_text(tm["name"]))))
                    if pk in pw_counts:
                        self.assertIn(
                            int(tm["matches_together"]),
                            pw_counts[pk],
                            f"Day {r['game_day']} ({r['name']} & {tm['name']}): "
                            f"teammates={tm['matches_together']} vs played_with={sorted(pw_counts[pk])}",
                        )

    def test_verifier_teammates_fails_on_injected_count_drift(self):
        verifier = self._new_verifier()
        fake_game = {
            "game_day": 999,
            "main_player": {
                "player_id": 708265,
                "name": "Bradley Barcola",
                "nationality": "France",
                "position": "Attack",
                "peak_value_eur": 70_000_000,
                "image_url": "https://img.a.com/708265.jpg",
            },
            "teammates": [
                {
                    "player_id": 342229,
                    "name": "Kylian Mbappé",
                    "nationality": "France",
                    "position": "Attack",
                    "peak_value_eur": 200_000_000,
                    "image_url": "https://img.a.com/342229.jpg",
                    "shared_clubs": ["Paris Saint-Germain"],
                    # Intentionally drifted from played_with appearances_together=36
                    "matches_together": 33,
                }
            ]
            + [
                {
                    "player_id": 1000 + i,
                    "name": "Lionel Messi",
                    "nationality": "Argentina",
                    "position": "Attack",
                    "peak_value_eur": 50_000_000 - i * 3_000_000,
                    "image_url": f"https://img.a.com/{i}.jpg",
                    "shared_clubs": ["Paris Saint-Germain"],
                    "matches_together": 10,
                }
                for i in range(9)
            ],
        }
        with patch("fetch_daily.load_teammates", return_value=(fake_game, {})):
            verifier.audit_teammates(999)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "Cross-mode match count mismatch" in msg and "Kylian Mbappé" in msg
                for msg in errors
            ),
            f"Expected cross-mode match count mismatch error, got: {errors}",
        )

    # ── 6. Transfer & Nationality Transfer Canonicalization ────────────

    def test_transfer_csvs_zero_non_canonical_clubs_players_or_nationality_mismatches(self):
        club_primary_names = {
            c["name"]
            for c in self._cached_master_entities[0]
            if isinstance(c, dict) and c.get("name")
        }
        player_exact_names = {
            p["Name"]
            for p in self._cached_master_entities[1]
            if isinstance(p, dict) and p.get("Name")
        }
        # Verify Alan (China, 73460) exists alongside Brazilian Alan entries
        alan_records = [
            p
            for p in self._cached_master_entities[1]
            if isinstance(p, dict) and p.get("Name") == "Alan"
        ]
        self.assertIn("China", {p.get("Nationality") for p in alan_records})
        self.assertIn("Brazil", {p.get("Nationality") for p in alan_records})

        for fn, is_nat in (
            ("daily_transfer_games.csv", False),
            ("daily_nationality_transfer_games.csv", True),
        ):
            csv_path = os.path.join(PROJECT_ROOT, fn)
            with open(csv_path, encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(len(rows), 3600)
            for idx, r in enumerate(rows, start=2):
                for col in ("from_club_name", "to_club_name", "selected_club"):
                    val = r.get(col)
                    if val:
                        self.assertIn(
                            val,
                            club_primary_names,
                            f"{fn}:L{idx} non-canonical {col} '{val}'",
                        )
                pname = r["player_name"]
                self.assertIn(
                    pname,
                    player_exact_names,
                    f"{fn}:L{idx} non-canonical player_name '{pname}'",
                )
                if is_nat:
                    sel_nat = r["selected_nationality"]
                    self.assertIn(sel_nat, self.canon_nats)
                    self.assertIn(
                        sel_nat,
                        self.ap_exact_nats.get(pname, set()),
                        f"{fn}:L{idx} nationality mismatch for '{pname}': {sel_nat} not in {self.ap_exact_nats.get(pname)}",
                    )

    def test_transfer_builder_canonicalizes_preserved_rows(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "daily_nationality_transfer_games.csv")
            fieldnames = [
                "player_name",
                "nationality_name",
                "from_club_name",
                "to_club_name",
                "transfer_fee",
                "transfer_date",
                "game_day",
                "selected_nationality",
            ]
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fieldnames)
                w.writeheader()
                w.writerow(
                    {
                        "player_name": "Zinédine Zidane",
                        "nationality_name": "France",
                        "from_club_name": "Milan",
                        "to_club_name": "Leipzig",
                        "transfer_fee": "77500000.0",
                        "transfer_date": "2001-07-09",
                        "game_day": "2",
                        "selected_nationality": "France",
                    }
                )
            club_updates, player_updates = btr.canonicalize_existing_transfer_csv(
                csv_path,
                all_clubs_path=os.path.join(PROJECT_ROOT, "all_clubs.json"),
                all_players_path=os.path.join(PROJECT_ROOT, "all_players.json"),
            )
            self.assertEqual(club_updates, 2)
            self.assertEqual(player_updates, 1)
            with open(csv_path, encoding="utf-8") as f:
                row = next(csv.DictReader(f))
            self.assertEqual(row["player_name"], "Zinedine Zidane")
            self.assertEqual(row["from_club_name"], "AC Milan")
            self.assertEqual(row["to_club_name"], "RB Leipzig")
            self.assertEqual(row["game_day"], "2")

    def test_verifier_top_transfers_fails_on_aliases_and_nationality_mismatch(self):
        verifier = self._new_verifier()
        fake_game = {
            "mode": "nationality",
            "name": "France",
            "transfers": [
                {
                    "player_name": "Zinédine Zidane",
                    "from_club_name": "Milan",
                    "to_club_name": "Leipzig",
                    "transfer_fee": 77500000,
                    "transfer_date": "2001-07-09",
                },
                {
                    "player_name": "Lionel Messi",
                    "from_club_name": "Barcelona",
                    "to_club_name": "Paris Saint-Germain",
                    "transfer_fee": 10000000,
                    "transfer_date": "2021-08-10",
                },
            ]
            + [
                {
                    "player_name": "Kylian Mbappé",
                    "from_club_name": "AS Monaco",
                    "to_club_name": "Paris Saint-Germain",
                    "transfer_fee": 180000000,
                    "transfer_date": "2018-07-01",
                }
                for _ in range(8)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_top_transfers", return_value=(fake_game, {})):
            verifier.audit_top_transfers(998)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Non-canonical player_name 'Zinédine Zidane'" in msg for msg in errors),
            f"Expected non-canonical player_name error, got: {errors}",
        )
        self.assertTrue(
            any("Non-canonical from_club_name 'Milan'" in msg for msg in errors),
            f"Expected non-canonical from_club_name error, got: {errors}",
        )
        self.assertTrue(
            any("Non-canonical to_club_name 'Leipzig'" in msg for msg in errors),
            f"Expected non-canonical to_club_name error, got: {errors}",
        )
        self.assertTrue(
            any("Nationality mismatch for 'Lionel Messi'" in msg for msg in errors),
            f"Expected nationality mismatch error for Lionel Messi, got: {errors}",
        )

    def test_verifier_player_chain_fails_on_injected_invalid_target_and_valid_player_clubs(self):
        """audit_player_chain must fail on injected invalid target_player_id and valid_player_ids clubs, including chains with a national-team step."""
        verifier = self._new_verifier()
        # Mario Gómez (6288, Germany) never played for Córdoba; Rio Ferdinand (3235) never played for Bayern Munich.
        fake_game = {
            "target_player": "Mario Gómez",
            "target_player_id": 6288,
            "target_nationality": "Germany",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Bayern Munich",
                    "active_clubs": ["Bayern Munich"],
                    "valid_players": ["Mario Gómez", "Rio Ferdinand"],
                    "valid_player_ids": [6288, 3235],
                },
                {
                    "step_number": 2,
                    "club": "Córdoba",
                    "active_clubs": ["Bayern Munich", "Córdoba"],
                    "valid_players": ["Mario Gómez"],
                    "valid_player_ids": [6288],
                },
                {
                    "step_number": 3,
                    "club": "Germany",
                    "active_clubs": ["Bayern Munich", "Córdoba", "Germany"],
                    "valid_players": ["Mario Gómez"],
                    "valid_player_ids": [6288],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_player_chain", return_value=(fake_game, {})):
            verifier.audit_player_chain(996)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Rio Ferdinand" in msg and "not club-verified" in msg for msg in errors),
            f"Expected invalid valid_player_ids club error for Rio Ferdinand, got: {errors}",
        )
        self.assertTrue(
            any(
                "Step 3" in msg and "target_player 'Mario Gómez'" in msg and "Córdoba" in msg
                for msg in errors
            ),
            f"Expected target_player_id club error on national-team step for Mario Gómez, got: {errors}",
        )

    def test_player_chain_repaired_days_and_day195_vitolo_pass_verifier(self):
        """Day 195 (Vitolo, Racing Santander) and repaired Days 25, 244, 273, 317 pass audit_player_chain cleanly."""
        verifier = self._new_verifier()
        for day in (25, 195, 244, 273, 317):
            verifier.audit_player_chain(day)
        errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            errors, [], f"Expected 0 errors on repaired Player Chain days, got: {errors}"
        )


class TestUnifiedClubCanonicalizerAndVerifier(unittest.TestCase):
    """Regression suite for unified club canonicalization and Tier 1 verifier coverage."""

    def _new_verifier(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        return PuzzleVerifier(strict_league_data=True)

    def test_all_three_club_canonicalizers_agree_and_are_idempotent(self):
        """canonical_club_name, clean_club_name, and build_transfer_club_cleaner must agree on all acceptance clubs and stay idempotent."""
        import build_player_chain_datasets as bpc
        import build_transfer_datasets as btr
        from scripts.alias_utils import (
            CLUB_YOUTH_PATTERNS,
            canonical_club_name,
            canonicalize_club_name,
        )

        transfer_cleaner = btr.build_transfer_club_cleaner()

        expected_cases = {
            "Milan": "AC Milan",
            "AC Milan": "AC Milan",
            "Leipzig": "RB Leipzig",
            "RB Leipzig": "RB Leipzig",
            "Atalanta BC": "Atalanta",
            "Atalanta": "Atalanta",
            "VfB Stuttgart": "Stuttgart",
            "Stuttgart": "Stuttgart",
            "1.FSV Mainz 05": "Mainz 05",
            "Mainz 05": "Mainz 05",
            "FC Schalke 04": "Schalke",
            "Schalke": "Schalke",
            "Stade Rennais": "Rennes",
            "Rennes": "Rennes",
            "Paris FC": "Paris FC",
            "UD Almería": "Almería",
            "Almería": "Almería",
            "FC Metz": "Metz",
            "Metz": "Metz",
            "Bayern Munich": "Bayern Munich",
            "Borussia Dortmund": "Borussia Dortmund",
            "Bayer Leverkusen": "Bayer Leverkusen",
            "Borussia Mönchengladbach": "Borussia Mönchengladbach",
            "Eintracht Frankfurt": "Eintracht Frankfurt",
            "Hertha Berlin": "Hertha Berlin",
            "FSV Frankfurt": "FSV Frankfurt",
            "Willem II": "Willem II",
            "Aberystwyth": "Aberystwyth",
        }
        for raw, expected in expected_cases.items():
            a = canonical_club_name(raw)
            b = bpc.clean_club_name(raw)
            c = transfer_cleaner(raw)
            self.assertEqual(
                a, expected, f"canonical_club_name({raw!r}) = {a!r}, expected {expected!r}"
            )
            self.assertEqual(
                b, expected, f"clean_club_name({raw!r}) = {b!r}, expected {expected!r}"
            )
            self.assertEqual(
                c, expected, f"transfer_cleaner({raw!r}) = {c!r}, expected {expected!r}"
            )
            # Idempotency
            self.assertEqual(canonicalize_club_name(a), a)
            self.assertEqual(bpc.clean_club_name(b), b)
            self.assertEqual(transfer_cleaner(c), c)

        # Youth filtering preserved in clean_club_name; non-club filtering preserved in both
        for youth in ("Chelsea U21", "Arsenal Youth"):
            self.assertEqual(
                bpc.clean_club_name(youth), "", f"clean_club_name should filter {youth!r}"
            )
        for non_club in ("Without Club", "Retired"):
            self.assertEqual(
                bpc.clean_club_name(non_club), "", f"clean_club_name should filter {non_club!r}"
            )
            self.assertEqual(
                transfer_cleaner(non_club), "", f"transfer_cleaner should filter {non_club!r}"
            )

        # Idempotency & parity across all clubs in historical_careers.json
        with open(os.path.join(PROJECT_ROOT, "historical_careers.json"), encoding="utf-8") as f:
            hist = json.load(f)
        hist_clubs = sorted(
            {
                c
                for info in hist.values()
                if isinstance(info, dict)
                for c in info.get("clubs", [])
                if c
            }
        )
        for club in hist_clubs:
            if CLUB_YOUTH_PATTERNS.search(club):
                continue
            a = canonical_club_name(club)
            b = bpc.clean_club_name(club)
            c = transfer_cleaner(club)
            self.assertEqual(
                a, b, f"historical_careers parity mismatch for {club!r}: {a!r} vs {b!r}"
            )
            self.assertEqual(
                a, c, f"historical_careers parity mismatch for {club!r}: {a!r} vs {c!r}"
            )
            self.assertEqual(canonicalize_club_name(a), a, f"Non-idempotent club {club!r} -> {a!r}")

    def test_paris_fc_protection_and_psg_separation(self):
        """Paris FC must never collapse to 'Paris' or 'Paris Saint-Germain' across any canonicalizer."""
        import build_player_chain_datasets as bpc
        import build_transfer_datasets as btr
        from scripts.alias_utils import canonical_club_name

        transfer_cleaner = btr.build_transfer_club_cleaner()
        for variant in ("Paris FC", "Paris FC.", "paris fc"):
            self.assertEqual(canonical_club_name(variant), "Paris FC")
            self.assertEqual(bpc.clean_club_name(variant), "Paris FC")
            self.assertEqual(transfer_cleaner(variant), "Paris FC")
        for psg_variant in ("PSG", "Paris SG", "Paris Saint-Germain"):
            self.assertEqual(canonical_club_name(psg_variant), "Paris Saint-Germain")
            self.assertEqual(bpc.clean_club_name(psg_variant), "Paris Saint-Germain")
            self.assertEqual(transfer_cleaner(psg_variant), "Paris Saint-Germain")

    def test_verifier_canonicalize_club_token_flags_masked_affix_and_alias_changes(self):
        """_canonicalize_club_token() must flag is_non_canon=True whenever canonicalization alters a token."""
        verifier = self._new_verifier()

        non_canon_cases = {
            "UD Almería": "Almería",
            "FC Metz": "Metz",
            "Milan": "AC Milan",
            "Leipzig": "RB Leipzig",
            "Atalanta BC": "Atalanta",
            "VfB Stuttgart": "Stuttgart",
            "1.FSV Mainz 05": "Mainz 05",
            "FC Schalke 04": "Schalke",
            "Stade Rennais": "Rennes",
            "Monaco": "AS Monaco",
        }
        for raw, expected in non_canon_cases.items():
            canon, is_non_canon = verifier._canonicalize_club_token(raw)
            self.assertEqual(canon, expected, f"Unexpected canonical for {raw!r}: {canon!r}")
            self.assertTrue(
                is_non_canon,
                f"_canonicalize_club_token({raw!r}) masked non-canonical token (returned is_non_canon=False)",
            )

        canon_cases = (
            "Almería",
            "Metz",
            "AC Milan",
            "RB Leipzig",
            "Atalanta",
            "Stuttgart",
            "Mainz 05",
            "Schalke",
            "Rennes",
            "Paris FC",
            "AS Monaco",
        )
        for raw in canon_cases:
            canon, is_non_canon = verifier._canonicalize_club_token(raw)
            self.assertEqual(canon, raw)
            self.assertFalse(
                is_non_canon, f"Canonical club {raw!r} falsely flagged as non-canonical"
            )

        # National teams are skipped (except Monaco -> AS Monaco checked above)
        for nation in ("France", "Brazil", "Argentina", "Italy", "Spain"):
            canon, is_non_canon = verifier._canonicalize_club_token(nation)
            self.assertEqual(canon, nation)
            self.assertFalse(
                is_non_canon,
                f"National team {nation!r} should not be flagged as non-canonical club",
            )

    def test_audit_league_packs_covers_all_12_modes_and_world_cup_top_scorers(self):
        """audit_league_packs() must flag non-canonical clubs across all 12 league-pack modes and world-cup/top_scorers while skipping national teams."""
        mode_payloads = {
            ("premier-league", "top_transfers"): {
                "puzzles": [
                    {
                        "id": 1,
                        "data": {
                            "mode": "club",
                            "name": "Milan",
                            "transfers": [
                                {"from_club_name": "UD Almería", "to_club_name": "AC Milan"}
                            ],
                        },
                    }
                ]
            },
            ("premier-league", "transfer_destination"): {
                "puzzles": [
                    {
                        "id": 2,
                        "data": {
                            "transfers": [{"from_club_name": "FC Metz", "to_club_name": "Leipzig"}]
                        },
                    }
                ]
            },
            ("premier-league", "passport_fc"): {
                "puzzles": [{"id": 3, "data": {"club": "Atalanta BC"}}]
            },
            ("premier-league", "club_connect"): {
                "puzzles": [{"id": 4, "data": {"club": "VfB Stuttgart"}}]
            },
            ("premier-league", "anyone_but"): {
                "puzzles": [
                    {
                        "id": 5,
                        "data": {
                            "tables": [
                                {
                                    "table_number": 1,
                                    "label": "Played for BOTH 1.FSV Mainz 05 & Arsenal",
                                }
                            ]
                        },
                    }
                ]
            },
            ("premier-league", "this_and_that"): {
                "puzzles": [
                    {
                        "id": 6,
                        "data": {
                            "statement_a": "Played for FC Schalke 04",
                            "statement_b": "Played for Arsenal",
                        },
                    }
                ]
            },
            ("premier-league", "played_with"): {
                "puzzles": [
                    {
                        "id": 7,
                        "data": {"steps": [{"step_number": 1, "shared_clubs": ["Stade Rennais"]}]},
                    }
                ]
            },
            ("premier-league", "teammates"): {
                "puzzles": [
                    {
                        "id": 8,
                        "data": {
                            "teammates": [{"name": "Test Player", "shared_clubs": ["UD Almería"]}]
                        },
                    }
                ]
            },
            ("premier-league", "more_or_less"): {
                "puzzles": [
                    {
                        "id": 9,
                        "data": {
                            "chain": [
                                {"name": "Test Player", "disambiguation": "FC Metz"},
                                {"name": "Other Player", "disambiguation": "Arsenal"},
                            ]
                        },
                    }
                ]
            },
            ("premier-league", "player_chain"): {
                "puzzles": [
                    {
                        "id": 10,
                        "data": {"steps": [{"club": "Milan", "active_clubs": ["Milan", "France"]}]},
                    }
                ]
            },
            ("premier-league", "top_scorers"): {
                "puzzles": [
                    {
                        "id": 11,
                        "data": {"scorers": [{"player_name": "Test", "club_name": "Leipzig"}]},
                    }
                ]
            },
            ("premier-league", "linem_up"): {
                "puzzles": [
                    {
                        "id": 12,
                        "data": {"home_club_name": "Atalanta BC", "away_club_name": "Arsenal"},
                    }
                ]
            },
            ("world-cup", "top_scorers"): {
                "puzzles": [
                    {
                        "id": 13,
                        "data": {
                            "scorers": [
                                {"player_name": "Nat Player", "club_name": "France"},
                                {"player_name": "Club Player", "club_name": "VfB Stuttgart"},
                            ]
                        },
                    }
                ]
            },
            ("world-cup", "top_transfers"): {
                "puzzles": [
                    {
                        "id": 14,
                        "data": {
                            "mode": "nationality",
                            "name": "Argentina",
                            "transfers": [
                                {
                                    "from_club_name": "Barcelona",
                                    "to_club_name": "Paris Saint-Germain",
                                }
                            ],
                        },
                    }
                ]
            },
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            packs_root = os.path.join(tmpdir, "games", "league-packs")
            for (league, mode), payload in mode_payloads.items():
                mdir = os.path.join(packs_root, league, mode)
                os.makedirs(mdir, exist_ok=True)
                with open(os.path.join(mdir, "c0.json"), "w", encoding="utf-8") as f:
                    json.dump(payload, f)

            verifier = self._new_verifier()
            verifier.audit_league_packs(root_dir=tmpdir)

        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        expected_targets = [
            "premier-league/top_transfers/c0.json",
            "premier-league/transfer_destination/c0.json",
            "premier-league/passport_fc/c0.json",
            "premier-league/club_connect/c0.json",
            "premier-league/anyone_but/c0.json",
            "premier-league/this_and_that/c0.json",
            "premier-league/played_with/c0.json",
            "premier-league/teammates/c0.json",
            "premier-league/more_or_less/c0.json",
            "premier-league/player_chain/c0.json",
            "premier-league/top_scorers/c0.json",
            "premier-league/linem_up/c0.json",
            "world-cup/top_scorers/c0.json",
        ]
        for target in expected_targets:
            self.assertTrue(
                any(target in msg for msg in errors),
                f"audit_league_packs() missed non-canonical club in {target}; errors={errors}",
            )
        # National-team tokens must NOT be flagged
        self.assertFalse(
            any("'France'" in msg or "'Argentina'" in msg for msg in errors),
            f"audit_league_packs() falsely flagged a national team token: {errors}",
        )


if __name__ == "__main__":
    unittest.main()
