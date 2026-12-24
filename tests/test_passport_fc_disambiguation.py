"""
tests/test_passport_fc_disambiguation.py

Unit tests verifying:
1. Entity-level nationality isolation in Passport FC daily games dataset.
2. Pepe is strictly Portuguese (Real Madrid, Porto, Besiktas) and never Brazilian.
3. Kaká, Robinho, Fabinho, Roberto Carlos, and Danilo are strictly Brazilian and never Portuguese/Belgian.
4. Real Madrid Day 10 (Portugal) and Day 89 (Brazil) qualifying pools are 100% accurate.
5. Global consistency check across all 180 puzzles ensuring no cross-nation contamination.
"""

import csv
import glob
import json
import os
import sys
import tempfile
import unittest

csv.field_size_limit(sys.maxsize)

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

CSV_PATH = os.path.join(ROOT_DIR, "daily_passport_fc_games.csv")


class TestPassportFCDisambiguation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.puzzles_by_day = {}
        with open(CSV_PATH, encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                day = int(row["game_day"])
                if day not in cls.puzzles_by_day:
                    cls.puzzles_by_day[day] = []
                cls.puzzles_by_day[day].append(row)

    def test_day_10_real_madrid_portugal_qualifying_pool(self):
        """Verify Real Madrid Day 10 Portugal step contains Pepe and NO Brazilians."""
        day_rows = self.puzzles_by_day.get(10, [])
        self.assertTrue(day_rows, "Day 10 puzzle not found in daily_passport_fc_games.csv")

        portugal_step = next((r for r in day_rows if r["nationality"] == "Portugal"), None)
        self.assertIsNotNone(portugal_step, "Day 10 missing Portugal step")

        valid_players = json.loads(portugal_step["valid_players"])
        valid_lower = [p.lower() for p in valid_players]

        # Must include legitimate Portuguese players
        self.assertTrue(
            any("pepe" == p or "pêpê" == p for p in valid_lower),
            f"Pepe missing from Real Madrid Portugal pool: {valid_players}",
        )
        self.assertTrue(
            any("cristiano ronaldo" in p for p in valid_lower),
            "Cristiano Ronaldo missing from Portugal pool",
        )
        self.assertTrue(
            any("ricardo carvalho" in p for p in valid_lower),
            "Ricardo Carvalho missing from Portugal pool",
        )

        # MUST NOT include Brazilian players who previously collided
        self.assertFalse(
            any("kaka" in p or "káká" in p or "kaká" in p for p in valid_lower),
            "Kaká erroneously found in Portugal pool",
        )
        self.assertFalse(
            any("robinho" in p for p in valid_lower), "Robinho erroneously found in Portugal pool"
        )
        self.assertFalse(
            any("fabinho" in p for p in valid_lower), "Fabinho erroneously found in Portugal pool"
        )
        self.assertFalse(
            any("danilo" in p for p in valid_lower), "Danilo erroneously found in Portugal pool"
        )
        self.assertFalse(
            any("roberto carlos" in p for p in valid_lower),
            "Roberto Carlos erroneously found in Portugal pool",
        )

    def test_day_89_real_madrid_brazil_qualifying_pool(self):
        """Verify Real Madrid Day 89 Brazil step contains Brazilian icons and NO Pepe."""
        day_rows = self.puzzles_by_day.get(89, [])
        self.assertTrue(day_rows, "Day 89 puzzle not found in daily_passport_fc_games.csv")

        brazil_step = next((r for r in day_rows if r["nationality"] == "Brazil"), None)
        self.assertIsNotNone(brazil_step, "Day 89 missing Brazil step")

        valid_players = json.loads(brazil_step["valid_players"])
        valid_lower = [p.lower() for p in valid_players]

        # Must include Brazilian superstars
        self.assertTrue(
            any("kaka" in p or "kaká" in p for p in valid_lower),
            "Kaká missing from Real Madrid Brazil pool",
        )
        self.assertTrue(
            any("robinho" in p for p in valid_lower), "Robinho missing from Real Madrid Brazil pool"
        )
        self.assertTrue(
            any("fabinho" in p for p in valid_lower), "Fabinho missing from Real Madrid Brazil pool"
        )
        self.assertTrue(
            any("danilo" in p for p in valid_lower), "Danilo missing from Real Madrid Brazil pool"
        )
        self.assertTrue(
            any("roberto carlos" in p for p in valid_lower),
            "Roberto Carlos missing from Real Madrid Brazil pool",
        )
        self.assertTrue(
            any("vinicius" in p for p in valid_lower),
            "Vinicius Junior missing from Real Madrid Brazil pool",
        )
        self.assertTrue(
            any("casemiro" in p for p in valid_lower),
            "Casemiro missing from Real Madrid Brazil pool",
        )

        # MUST NOT include Portuguese Pepe
        self.assertFalse(
            any(p == "pepe" for p in valid_lower),
            "Portuguese Pepe erroneously found in Brazil pool",
        )

    def test_real_madrid_belgium_qualifying_pool(self):
        """Verify Real Madrid Belgium step contains Courtois & Hazard and NOT Danilo."""
        day_rows = self.puzzles_by_day.get(123, [])
        self.assertTrue(day_rows, "Day 123 puzzle not found")

        belgium_step = next((r for r in day_rows if r["nationality"] == "Belgium"), None)
        self.assertIsNotNone(belgium_step, "Day 123 missing Belgium step")

        valid_players = json.loads(belgium_step["valid_players"])
        valid_lower = [p.lower() for p in valid_players]

        self.assertTrue(
            any("courtois" in p for p in valid_lower), "Courtois missing from Belgium step"
        )
        self.assertTrue(any("hazard" in p for p in valid_lower), "Hazard missing from Belgium step")
        self.assertFalse(
            any("danilo" in p for p in valid_lower), "Danilo erroneously found in Belgium step"
        )

    def test_global_no_cross_nationality_contamination(self):
        """Verify across all 180 days that known homonyms never leak into incorrect nationalities."""
        KNOWN_BRAZILIAN_NAMES = {
            "kaká",
            "kaka",
            "robinho",
            "fabinho",
            "roberto carlos",
            "ronaldinho",
            "rivaldo",
        }
        KNOWN_PORTUGUESE_NAMES = {
            "pepe",
            "luís figo",
            "luis figo",
            "ricardo carvalho",
            "fábio coentrão",
            "fabio coentrao",
        }

        for day, rows in self.puzzles_by_day.items():
            for r in rows:
                nat = r["nationality"]
                club = r["club"]
                valid_players = json.loads(r["valid_players"])
                valid_lower = {p.lower() for p in valid_players}

                # If nationality is NOT Brazil, no strictly Brazilian player should be in pool
                if nat != "Brazil":
                    for b_name in KNOWN_BRAZILIAN_NAMES:
                        self.assertNotIn(
                            b_name,
                            valid_lower,
                            f"Cross-contamination: Brazilian player '{b_name}' found in {club} [{nat}] pool on Day {day}",
                        )

                # If nationality is NOT Portugal, no strictly Portuguese player should be in pool
                if nat != "Portugal":
                    for p_name in KNOWN_PORTUGUESE_NAMES:
                        self.assertNotIn(
                            p_name,
                            valid_lower,
                            f"Cross-contamination: Portuguese player '{p_name}' found in {club} [{nat}] pool on Day {day}",
                        )

    def test_inter_milan_modric_and_messi_isolation(self):
        """Verify Inter Milan puzzles never include Luka Modric (Inter Zapresic) or Lionel Messi (Inter Miami)."""
        for day, rows in self.puzzles_by_day.items():
            for r in rows:
                if r["club"] == "Inter":
                    valid_players = json.loads(r["valid_players"])
                    valid_lower = [p.lower() for p in valid_players]
                    self.assertFalse(
                        any("modri" in p for p in valid_lower),
                        f"Luka Modrić erroneously found in Inter Milan pool on Day {day}: {valid_players}",
                    )
                    self.assertFalse(
                        any("messi" in p for p in valid_lower),
                        f"Lionel Messi erroneously found in Inter Milan pool on Day {day}: {valid_players}",
                    )

    def test_liverpool_and_ajax_homonym_isolation(self):
        """Verify Liverpool never contains Carlos Bueno (Liverpool Montevideo)."""
        for day, rows in self.puzzles_by_day.items():
            for r in rows:
                if r["club"] == "Liverpool":
                    valid_players = json.loads(r["valid_players"])
                    valid_lower = [p.lower() for p in valid_players]
                    self.assertFalse(
                        any("carlos bueno" in p for p in valid_lower),
                        f"Carlos Bueno erroneously found in Liverpool pool on Day {day}: {valid_players}",
                    )

    def test_all_1440_rows_have_aligned_non_empty_catalog_valid_player_ids(self):
        """Every row in daily_passport_fc_games.csv has aligned, non-empty, in-catalog valid_player_ids."""
        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        catalog_ids = {
            str(p["player_id"])
            for p in all_players
            if isinstance(p, dict) and p.get("player_id") is not None
        }

        total_rows = sum(len(rows) for rows in self.puzzles_by_day.values())
        self.assertEqual(total_rows, 1440, f"Expected 1440 rows, found {total_rows}")

        for day, rows in self.puzzles_by_day.items():
            for r in rows:
                self.assertIn("valid_player_ids", r, f"Day {day} missing valid_player_ids column")
                vp = json.loads(r["valid_players"])
                vids = json.loads(r["valid_player_ids"])
                self.assertGreater(len(vp), 0, f"Day {day} step {r['step_number']} has empty pool")
                self.assertEqual(
                    len(vp),
                    len(vids),
                    f"Day {day} step {r['step_number']} valid_players/valid_player_ids length mismatch",
                )
                for pid in vids:
                    self.assertIsNotNone(pid, f"Day {day} has null player_id")
                    self.assertIn(
                        str(pid),
                        catalog_ids,
                        f"Day {day} step {r['step_number']} player_id {pid!r} missing from all_players.json",
                    )

    def test_day_4_bayern_munich_brazil_rejects_phantom_homonyms(self):
        """Day 4 Bayern Munich + Brazil accepts Rafinha (33947) & Lúcio (77) and rejects 129473 & 52010."""
        import fetch_daily

        game_data, _ = fetch_daily.load_passport_fc(4)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["club"], "Bayern Munich")
        brazil_step = next((s for s in game_data["steps"] if s["nationality"] == "Brazil"), None)
        self.assertIsNotNone(brazil_step, "Day 4 missing Brazil step")

        valid_ids = {str(pid) for pid in brazil_step["valid_player_ids"]}
        self.assertIn("33947", valid_ids, "Bayern defender Rafinha (33947) missing")
        self.assertIn("77", valid_ids, "Bayern defender Lúcio (77) missing")
        self.assertNotIn(
            "129473", valid_ids, "Phantom Rafinha Alcantara (129473) leaked into Day 4"
        )
        self.assertNotIn("52010", valid_ids, "Phantom goalkeeper Lúcio (52010) leaked into Day 4")

    def test_bayer_leverkusen_brazil_daily_and_bundesliga_league_pack(self):
        """Bayer Leverkusen + Brazil rejects Marquinhos (181767) and Paulinho (57229) in daily & League Mode."""
        import fetch_daily

        # Daily puzzle Day 55 (Bayer Leverkusen + Brazil)
        game_data, _ = fetch_daily.load_passport_fc(55)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["club"], "Bayer Leverkusen")
        brazil_step = next((s for s in game_data["steps"] if s["nationality"] == "Brazil"), None)
        self.assertIsNotNone(brazil_step, "Day 55 missing Brazil step")
        daily_ids = {str(pid) for pid in brazil_step["valid_player_ids"]}
        self.assertIn("428791", daily_ids, "Bayer Leverkusen Paulinho (428791) missing")
        self.assertIn("77", daily_ids, "Bayer Leverkusen Lúcio (77) missing")
        self.assertNotIn(
            "181767", daily_ids, "PSG Marquinhos (181767) leaked into Bayer Leverkusen"
        )
        self.assertNotIn(
            "57229", daily_ids, "Midfielder Paulinho (57229) leaked into Bayer Leverkusen"
        )

        # League Mode Bundesliga pack
        pack_chunks = sorted(
            glob.glob(
                os.path.join(
                    ROOT_DIR, "games", "league-packs", "bundesliga", "passport_fc", "c*.json"
                )
            )
        )
        self.assertTrue(pack_chunks, "Bundesliga passport_fc pack chunks not found")
        found_leverkusen_brazil = 0
        for chunk_path in pack_chunks:
            with open(chunk_path, encoding="utf-8") as f:
                chunk = json.load(f)
            for pz in chunk.get("puzzles", []):
                data = pz.get("data", pz)
                if data.get("club") != "Bayer Leverkusen":
                    continue
                for st in data.get("steps", []):
                    if st.get("nationality") != "Brazil":
                        continue
                    found_leverkusen_brazil += 1
                    pack_ids = {str(pid) for pid in st.get("valid_player_ids", [])}
                    self.assertIn("428791", pack_ids)
                    self.assertIn("77", pack_ids)
                    self.assertNotIn("181767", pack_ids)
                    self.assertNotIn("57229", pack_ids)
                    self.assertEqual(len(st["valid_players"]), len(st["valid_player_ids"]))
        self.assertGreater(
            found_leverkusen_brazil, 0, "Bayer Leverkusen + Brazil not found in Bundesliga pack"
        )

    def test_csv_to_loader_valid_player_ids_parity_all_360_days(self):
        """fetch_daily.load_passport_fc returns exact CSV valid_player_ids without club-agnostic expansion."""
        import fetch_daily

        for day in range(1, 361):
            csv_rows = sorted(self.puzzles_by_day[day], key=lambda r: int(r["step_number"]))
            game_data, _ = fetch_daily.load_passport_fc(day)
            self.assertIsNotNone(game_data, f"load_passport_fc({day}) returned None")
            self.assertEqual(len(game_data["steps"]), len(csv_rows))
            for csv_row, loaded_step in zip(csv_rows, game_data["steps"]):
                expected_ids = json.loads(csv_row["valid_player_ids"])
                self.assertEqual(
                    loaded_step["valid_player_ids"],
                    expected_ids,
                    f"Day {day} step {csv_row['step_number']} loader/CSV valid_player_ids mismatch",
                )
                self.assertEqual(
                    len(loaded_step["valid_players"]),
                    len(loaded_step["valid_player_ids"]),
                )

    def test_dedupe_players_by_id_preserves_same_club_homonyms(self):
        """Deduplicating by player_id preserves distinct same-name players at the same club."""
        import fetch_daily

        names = ["Nuno Santos", "Nuno Santos", "Nuno Santos"]
        ids = [290391, 13832, 290391]
        out_names, out_ids = fetch_daily._dedupe_players_by_id(names, ids)
        self.assertEqual(out_names, ["Nuno Santos", "Nuno Santos"])
        self.assertEqual(out_ids, [290391, 13832])

    def test_update_passport_fc_pools_synchronizes_valid_player_ids(self):
        """update_passport_fc_pools keeps valid_player_ids aligned when appending new players."""
        from scripts.verify_daily_puzzles import update_passport_fc_pools

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_csv = os.path.join(tmpdir, "daily_passport_fc_games.csv")
            with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "game_day",
                        "club",
                        "step_number",
                        "total_steps",
                        "difficulty",
                        "nationality",
                        "pool_size",
                        "sample_players",
                        "valid_players",
                        "valid_player_ids",
                    ],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": 4,
                        "club": "Bayern Munich",
                        "step_number": 2,
                        "total_steps": 4,
                        "difficulty": "Medium",
                        "nationality": "Brazil",
                        "pool_size": 1,
                        "sample_players": json.dumps(["Rafinha"]),
                        "valid_players": json.dumps(["Rafinha"]),
                        "valid_player_ids": json.dumps([33947]),
                    }
                )

            catalog = [
                {
                    "player_id": 33947,
                    "Name": "Rafinha",
                    "Nationality": "Brazil",
                    "MarketValue": 12000000,
                },
                {
                    "player_id": 77,
                    "Name": "Lúcio",
                    "Nationality": "Brazil",
                    "MarketValue": 80000000,
                },
            ]
            updated = update_passport_fc_pools(
                [(4, 2, ["Lúcio"])], csv_path=tmp_csv, catalog=catalog
            )
            self.assertTrue(updated)
            with open(tmp_csv, encoding="utf-8") as f:
                row = next(csv.DictReader(f))
            self.assertEqual(json.loads(row["valid_players"]), ["Rafinha", "Lúcio"])
            self.assertEqual(json.loads(row["valid_player_ids"]), [33947, 77])
            self.assertEqual(int(row["pool_size"]), 2)

    def test_acf_fiorentina_alias_override(self):
        """ACF Fiorentina normalizes to canonical key 'fiorentina'."""
        from build_passport_fc_datasets import (
            PASSPORT_CLUB_ALIAS_OVERRIDES,
            normalize_passport_club_key,
        )

        self.assertEqual(PASSPORT_CLUB_ALIAS_OVERRIDES.get("acf fiorentina"), "fiorentina")
        self.assertEqual(normalize_passport_club_key("ACF Fiorentina"), "fiorentina")

    def test_zero_strict_unverified_club_assignments_across_all_360_days(self):
        """Auditing all 1,440 rows against load_offline_career_club_index reports 0 strict unverified entries."""
        from build_passport_fc_datasets import (
            load_offline_career_club_index,
            normalize_passport_club_key,
        )

        entity_to_clubs, club_alias_norm = load_offline_career_club_index(ROOT_DIR)
        unverified = []

        for day, rows in sorted(self.puzzles_by_day.items()):
            for r in rows:
                club = r["club"]
                club_key = normalize_passport_club_key(club, club_alias_norm)
                vp = json.loads(r["valid_players"])
                vids = json.loads(r["valid_player_ids"])
                self.assertGreaterEqual(int(r["pool_size"]), 1, f"Day {day} has pool_size < 1")
                self.assertEqual(len(vp), len(vids), f"Day {day} valid_players/ids length mismatch")
                self.assertEqual(int(r["pool_size"]), len(vp), f"Day {day} pool_size mismatch")
                for name, pid in zip(vp, vids):
                    pid_key = str(pid)
                    if pid_key in entity_to_clubs and club_key not in entity_to_clubs[pid_key]:
                        unverified.append(
                            (day, r["step_number"], club, r["nationality"], name, pid)
                        )

        self.assertEqual(
            unverified,
            [],
            f"Found {len(unverified)} strict unverified club assignments (first 5): {unverified[:5]}",
        )

    def test_known_phantom_club_assignments_excluded(self):
        """Known phantom inclusions are excluded from daily_passport_fc_games.csv and League Mode packs."""
        forbidden = {
            "PSV Eindhoven": {"478573"},  # Ryan Gravenberch
            "Arsenal": {"532826"},  # Mason Greenwood
            "Paris Saint-Germain": {"532826"},  # Mason Greenwood
            "Leipzig": {"388198"},  # Nico Schlotterbeck
            "RB Leipzig": {"388198"},  # Nico Schlotterbeck
        }

        for day, rows in self.puzzles_by_day.items():
            for r in rows:
                club = r["club"]
                banned_ids = forbidden.get(club)
                if not banned_ids:
                    continue
                vids = {str(pid) for pid in json.loads(r["valid_player_ids"])}
                overlap = vids & banned_ids
                self.assertEqual(
                    overlap,
                    set(),
                    f"Phantom player_id(s) {sorted(overlap)} found in {club} Day {day} ({r['nationality']})",
                )

        # Also verify regenerated Passport FC League Mode packs exclude these phantom IDs
        pack_chunks = sorted(
            glob.glob(
                os.path.join(ROOT_DIR, "games", "league-packs", "*", "passport_fc", "c*.json")
            )
        )
        self.assertTrue(pack_chunks, "Expected Passport FC league pack chunks")
        for chunk_path in pack_chunks:
            with open(chunk_path, encoding="utf-8") as f:
                chunk = json.load(f)
            for pz in chunk.get("puzzles", []):
                data = pz.get("data", pz)
                club = data.get("club", "")
                banned_ids = forbidden.get(club)
                if not banned_ids:
                    continue
                for st in data.get("steps", []):
                    vids = {str(pid) for pid in st.get("valid_player_ids", [])}
                    overlap = vids & banned_ids
                    self.assertEqual(
                        overlap,
                        set(),
                        f"Phantom player_id(s) {sorted(overlap)} found in League Mode {chunk_path} ({club})",
                    )

    def test_audit_passport_fc_rejects_unverified_non_homonym_club_assignment(self):
        """audit_passport_fc flags an unverified non-homonym player while allowing verified players and unindexed custom legends."""
        from unittest.mock import patch

        from scripts.verify_daily_puzzles import PuzzleVerifier

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)

        synthetic_bad = (
            {
                "club": "PSV Eindhoven",
                "total_steps": 1,
                "steps": [
                    {
                        "step_number": 1,
                        "difficulty": "Easy",
                        "nationality": "Netherlands",
                        "pool_size": 2,
                        "sample_players": ["Ruud van Nistelrooy", "Ryan Gravenberch"],
                        "valid_players": ["Ruud van Nistelrooy", "Ryan Gravenberch"],
                        "valid_player_ids": [3407, 478573],
                    }
                ],
            },
            None,
        )

        with patch("scripts.verify_daily_puzzles.load_passport_fc", return_value=synthetic_bad):
            verifier.audit_passport_fc(999)

        club_errors = [
            issue
            for issue in verifier.issues
            if issue.get("severity") == "ERROR" and "not club-verified" in issue.get("message", "")
        ]
        self.assertEqual(
            len(club_errors),
            1,
            f"Expected exactly 1 club-verification error for 478573, got: {verifier.issues}",
        )
        self.assertIn("478573", club_errors[0]["message"])
        self.assertIn("Ryan Gravenberch", club_errors[0]["message"])

        # Verify unindexed custom:player:* legend does not trigger a false club-verification error
        verifier_ok = PuzzleVerifier(fix_mode=False, dry_run=True)
        synthetic_unindexed = (
            {
                "club": "Arsenal",
                "total_steps": 1,
                "steps": [
                    {
                        "step_number": 1,
                        "difficulty": "Easy",
                        "nationality": "England",
                        "pool_size": 1,
                        "sample_players": ["Zechariah Medley"],
                        "valid_players": ["Zechariah Medley"],
                        "valid_player_ids": ["custom:player:zechariah-medley-england-defender"],
                    }
                ],
            },
            None,
        )
        with patch(
            "scripts.verify_daily_puzzles.load_passport_fc", return_value=synthetic_unindexed
        ):
            verifier_ok.audit_passport_fc(998)

        unindexed_errors = [
            issue for issue in verifier_ok.issues if issue.get("severity") == "ERROR"
        ]
        self.assertEqual(
            unindexed_errors,
            [],
            f"Unindexed custom:player:* legend should not fail club verification: {unindexed_errors}",
        )


class TestPlayerIdScopedAliases(unittest.TestCase):
    def test_scoped_player_id_and_player_ids_alias_support(self):
        """filter_and_canonicalize_players scopes aliases by player_id/player_ids while preserving unscoped entries."""
        from scripts.alias_utils import (
            filter_and_canonicalize_players,
            get_player_alias_groups,
            get_player_id_alias_groups,
        )

        config = {
            "players": {
                "groups": [
                    {
                        "display_name": "Edin Dzeko",
                        "aliases": ["Edin Džeko"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Rafinha",
                        "player_id": 129473,
                        "aliases": ["Rafael Alcantara"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Ronaldo",
                        "player_ids": [3140, "8198"],
                        "aliases": ["Fenomeno"],
                        "hidden": False,
                    },
                ],
                "hidden": [],
            }
        }

        unscoped = get_player_alias_groups(config)
        self.assertIn("Edin Dzeko", unscoped)
        self.assertNotIn("Rafinha", unscoped)
        self.assertNotIn("Ronaldo", unscoped)

        scoped = get_player_id_alias_groups(config)
        self.assertEqual(scoped["129473"], ["Rafael Alcantara"])
        self.assertEqual(scoped["3140"], ["Fenomeno"])
        self.assertEqual(scoped["8198"], ["Fenomeno"])

        players = [
            {
                "player_id": 129473,
                "Name": "Rafinha",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 80000000,
            },
            {
                "player_id": 33947,
                "Name": "Rafinha",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 12000000,
            },
            {
                "player_id": 566875,
                "Name": "Rafinha",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 300000,
            },
            {
                "player_id": 1189523,
                "Name": "Rafinha",
                "Nationality": "Spain",
                "Position": "Attack",
                "MarketValue": 300000,
            },
            {
                "player_id": 28396,
                "Name": "Edin Dzeko",
                "Nationality": "Bosnia and Herzegovina",
                "Position": "Attack",
                "MarketValue": 30000000,
            },
        ]
        cleaned = filter_and_canonicalize_players(players, config)
        by_pid = {str(p["player_id"]): p for p in cleaned}

        self.assertIn("Rafael Alcantara", by_pid["129473"].get("Aliases", []))
        self.assertNotIn("Rafael Alcantara", by_pid["33947"].get("Aliases", []))
        self.assertNotIn("Rafael Alcantara", by_pid["566875"].get("Aliases", []))
        self.assertNotIn("Rafael Alcantara", by_pid["1189523"].get("Aliases", []))
        self.assertIn("Edin Džeko", by_pid["28396"].get("Aliases", []))

    def test_exported_catalog_shards_attach_rafael_alcantara_only_to_129473(self):
        """Exported autocomplete shards attach 'Rafael Alcantara' exclusively to player_id 129473."""
        from scripts.alias_utils import normalize_search_text

        shard_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        owners = set()
        for shard_path in sorted(glob.glob(os.path.join(shard_dir, "*.json"))):
            with open(shard_path, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, list):
                continue
            for item in data:
                if not isinstance(item, list) or len(item) < 6:
                    continue
                pid, aliases = item[4], item[5]
                if isinstance(aliases, list) and any(
                    "rafael alcantara" in normalize_search_text(a) for a in aliases
                ):
                    owners.add(str(pid))

        self.assertEqual(
            owners,
            {"129473"},
            f"Expected 'Rafael Alcantara' only on 129473, found on {sorted(owners)}",
        )
        for forbidden_pid in ("33947", "566875", "1189523"):
            self.assertNotIn(forbidden_pid, owners)


if __name__ == "__main__":
    unittest.main()
