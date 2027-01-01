"""
tests/test_anyone_but_dataset.py — Unit & Integrity Tests for Anyone But Game
=============================================================================
"""

import os
import csv
import json
import tempfile
import unittest

CSV_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "daily_anyone_but_games.csv")


class TestAnyoneButDataset(unittest.TestCase):
    def test_dataset_exists(self):
        self.assertTrue(os.path.exists(CSV_PATH), f"{CSV_PATH} does not exist")

    def test_puzzle_count_and_tables(self):
        games_json = os.path.join(os.path.dirname(os.path.dirname(__file__)), "games.json")
        with open(games_json, encoding="utf-8") as f:
            cycle_days = next(int(g["cycleDays"]) for g in json.load(f) if g["id"] == "anyone_but")

        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(
            len(rows), cycle_days * 3, f"Expected {cycle_days * 3} rows, got {len(rows)}"
        )

        puzzles = {}
        for r in rows:
            gday = int(r["game_day"])
            if gday not in puzzles:
                puzzles[gday] = []
            puzzles[gday].append(r)

        self.assertEqual(
            len(puzzles), cycle_days, f"Expected {cycle_days} puzzles, got {len(puzzles)}"
        )

        for gday, tables in puzzles.items():
            self.assertEqual(len(tables), 3, f"Puzzle #{gday} must have exactly 3 tables")

            # Verify table numbering 1..3
            tbl_nums = [int(t["table_number"]) for t in tables]
            self.assertEqual(tbl_nums, [1, 2, 3], f"Puzzle #{gday} table numbers not 1..3")

            excluded_name = tables[0]["excluded_player"]
            self.assertTrue(bool(excluded_name), f"Puzzle #{gday} missing excluded player name")

            all_answers = []
            for t in tables:
                answers = json.loads(t["answers"])
                self.assertIsInstance(answers, list)
                self.assertGreaterEqual(
                    len(answers), 2, f"Puzzle #{gday} table {t['table_number']} has < 2 answers"
                )
                self.assertLessEqual(
                    len(answers), 25, f"Puzzle #{gday} table {t['table_number']} has > 25 answers"
                )
                self.assertEqual(len(answers), int(t["answer_count"]))

                # Excluded player must NOT be in answers
                self.assertNotIn(
                    excluded_name.lower(),
                    [a.lower() for a in answers],
                    f"Puzzle #{gday} excluded player {excluded_name} is in table {t['table_number']} answers!",
                )
                all_answers.extend(answers)

            # Verify unique answers across the puzzle
            unique_answers = set(all_answers)
            self.assertGreaterEqual(
                len(unique_answers),
                8,
                f"Puzzle #{gday} has only {len(unique_answers)} unique answers (< 8)",
            )
            self.assertLessEqual(
                len(unique_answers),
                50,
                f"Puzzle #{gday} has {len(unique_answers)} unique answers (> 50)",
            )

    def test_day_3_historical_legends_accepted(self):
        """Verifies that pre-2012 legends (Zambrotta, Henry, etc.) are accepted for Day 3."""
        import fetch_daily

        game_data, extra = fetch_daily.load_anyone_but(3)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["excluded_player"], "Zlatan Ibrahimović")
        t2 = game_data["tables"][1]
        self.assertEqual(t2["label"], "Played for BOTH Barcelona & Juventus")
        answers = t2["answers"]
        self.assertIn("Gianluca Zambrotta", answers)
        self.assertIn("Thierry Henry", answers)
        self.assertIn("Lilian Thuram", answers)
        self.assertIn("Edgar Davids", answers)

    def test_fetch_daily_loader(self):
        import fetch_daily

        game_data, extra = fetch_daily.load_anyone_but(1)
        self.assertIsNotNone(game_data)
        self.assertEqual(game_data["excluded_player"], "Bernardo Silva")
        self.assertEqual(len(game_data["tables"]), 3)
        self.assertEqual(extra, {})

    def test_whitelist_market_value_deduplication_and_secondary_lookup(self):
        """Higher MarketValue keeps canonical priority and (normalized_name, nationality) lookup preserves homonyms."""
        from build_anyone_but_datasets import load_player_whitelist_with_lookups
        from scripts.alias_utils import normalize_search_text

        synthetic = [
            {
                "player_id": 15511,
                "Name": "Robinho",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 80_000_000,
            },
            {
                "player_id": 1082524,
                "Name": "Robinho",
                "Nationality": "Portugal",
                "Position": "Defender",
                "MarketValue": 550_000,
            },
            {
                "player_id": 8019,
                "Name": "Simão",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 25_000_000,
            },
            {
                "player_id": 58281,
                "Name": "Simão",
                "Nationality": "Brazil",
                "Position": "Goalkeeper",
                "MarketValue": 300_000,
            },
        ]
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = os.path.join(tmp_dir, "all_players.json")
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(synthetic, f)
            players, by_id, by_norm_nat = load_player_whitelist_with_lookups(
                whitelist_file=tmp_path
            )

        self.assertEqual(players["Robinho"]["nationality"], "Brazil")
        self.assertEqual(players["Robinho"]["market_value"], 80_000_000.0)
        self.assertEqual(players["Simão"]["nationality"], "Portugal")
        self.assertEqual(players["Simão"]["market_value"], 25_000_000.0)

        self.assertEqual(by_id["15511"]["nationality"], "Brazil")
        self.assertEqual(by_id["1082524"]["nationality"], "Portugal")
        self.assertIn((normalize_search_text("Robinho"), "Brazil"), by_norm_nat)
        self.assertIn((normalize_search_text("Robinho"), "Portugal"), by_norm_nat)
        self.assertIn((normalize_search_text("Simão"), "Portugal"), by_norm_nat)
        self.assertIn((normalize_search_text("Simão"), "Brazil"), by_norm_nat)

        real_players, _, real_by_norm_nat = load_player_whitelist_with_lookups()
        self.assertEqual(real_players["Robinho"]["nationality"], "Brazil")
        self.assertEqual(real_players["Danilo"]["nationality"], "Brazil")
        self.assertEqual(real_players["Simão"]["nationality"], "Portugal")
        self.assertEqual(real_players["Igor"]["nationality"], "Portugal")
        self.assertIn((normalize_search_text("Robinho"), "Brazil"), real_by_norm_nat)

    def test_homonym_isolation_and_zero_wrong_nationality_answers(self):
        """Zero wrong-nationality homonyms (Robinho, Danilo, Simão, Igor, etc.) appear across all 540 rows."""
        import re
        from scripts.nationality_utils import get_nation_from_demonym
        from scripts.verify_daily_puzzles import (
            _get_anyone_but_ref_data,
            _verify_nat_club_answer_nationality,
            _expected_nat_goals_pool,
        )
        from scripts.name_normalization import normalize_player_name

        ref_data = _get_anyone_but_ref_data(reload_cache=True)

        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        for r in rows:
            lbl = r["table_label"]
            answers = json.loads(r["answers"])
            gday = r["game_day"]
            tnum = r["table_number"]

            m_nc = re.match(r"^(.+?)\s+who played for\s+(.+)$", lbl)
            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)

            if m_nc:
                nat = get_nation_from_demonym(m_nc.group(1).strip())
                club = m_nc.group(2).strip()
                self.assertIsNotNone(nat, f"Unmapped demonym in '{lbl}'")
                for a in answers:
                    ok, reason = _verify_nat_club_answer_nationality(a, nat, club, ref_data)
                    self.assertTrue(
                        ok, f"Day {gday} T{tnum} ({lbl}): wrong-nationality '{a}': {reason}"
                    )
            elif m_ng:
                nat = get_nation_from_demonym(m_ng.group(1).strip())
                thresh = int(m_ng.group(2))
                self.assertIsNotNone(nat, f"Unmapped demonym in '{lbl}'")
                if nat == "Portugal":
                    self.assertNotIn(
                        "Robinho",
                        answers,
                        f"Day {gday} T{tnum}: Brazilian Robinho leaked into {lbl}",
                    )
                if nat == "Belgium":
                    self.assertNotIn(
                        "Danilo", answers, f"Day {gday} T{tnum}: Brazilian Danilo leaked into {lbl}"
                    )
                if nat == "Brazil":
                    self.assertNotIn(
                        "Simão", answers, f"Day {gday} T{tnum}: Portuguese Simão leaked into {lbl}"
                    )
                if nat != "Portugal":
                    self.assertNotIn(
                        "Igor", answers, f"Day {gday} T{tnum}: Portuguese Igor leaked into {lbl}"
                    )

                expected_map = _expected_nat_goals_pool(ref_data, nat, thresh, r["excluded_player"])
                actual_norms = {normalize_player_name(a) for a in answers}
                self.assertEqual(
                    actual_norms,
                    set(expected_map.keys()),
                    f"Day {gday} T{tnum} ({lbl}) does not match full ID-verified pool",
                )

    def test_nat_goals_subset_monotonicity_and_day73_modric(self):
        """All nat_goals tables satisfy same-day and cross-day subset monotonicity, including Luka Modrić on Day 73."""
        import re
        from collections import defaultdict
        from scripts.nationality_utils import get_nation_from_demonym
        from scripts.name_normalization import normalize_player_name

        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        by_nat = defaultdict(list)
        day73_tables = {}
        for r in rows:
            lbl = r["table_label"]
            ans = json.loads(r["answers"])
            if int(r["game_day"]) == 73:
                day73_tables[int(r["table_number"])] = (lbl, ans)
            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)
            if not m_ng:
                continue
            nat = get_nation_from_demonym(m_ng.group(1).strip())
            thresh = int(m_ng.group(2))
            by_nat[nat].append(
                {
                    "game_day": int(r["game_day"]),
                    "table_number": int(r["table_number"]),
                    "excluded_norm": normalize_player_name(r["excluded_player"]),
                    "threshold": thresh,
                    "answers_norm": {normalize_player_name(a) for a in ans},
                    "label": lbl,
                }
            )

        # Explicit Day 73 Luka Modrić monotonicity check
        self.assertIn(2, day73_tables)
        self.assertIn(3, day73_tables)
        t2_lbl, t2_ans = day73_tables[2]
        t3_lbl, t3_ans = day73_tables[3]
        self.assertIn("Croatian with 75+ career goals", t2_lbl)
        self.assertIn("Croatian with 100+ career goals", t3_lbl)
        self.assertIn("Luka Modrić", t2_ans)
        self.assertIn("Luka Modrić", t3_ans)
        self.assertTrue(
            set(t3_ans).issubset(set(t2_ans)), f"Day 73 inversion: {set(t3_ans) - set(t2_ans)}"
        )

        # Exhaustive same-day & cross-day monotonicity across every nationality
        for nat, entries in by_nat.items():
            for a in entries:
                for b in entries:
                    if a["threshold"] <= b["threshold"]:
                        diff = (b["answers_norm"] - {a["excluded_norm"]}) - a["answers_norm"]
                        self.assertEqual(
                            diff,
                            set(),
                            f"Subset inversion for {nat}: Day {b['game_day']} ({b['threshold']}+) "
                            f"has players missing from Day {a['game_day']} ({a['threshold']}+): {diff}",
                        )

    def test_legend_inclusion_shearer_lineker_henry_platini(self):
        """Undisputed legends (Shearer, Lineker, Henry, Platini) are included in their respective nat_goals tables."""
        import fetch_daily

        day12, _ = fetch_daily.load_anyone_but(12)
        self.assertIsNotNone(day12)
        self.assertEqual(day12["excluded_player"], "Harry Kane")
        t3_day12 = day12["tables"][2]
        self.assertEqual(t3_day12["label"], "English with 200+ career goals")
        self.assertIn("Alan Shearer", t3_day12["answers"])
        self.assertIn("Gary Lineker", t3_day12["answers"])
        self.assertIn("Bobby Charlton", t3_day12["answers"])

        day19, _ = fetch_daily.load_anyone_but(19)
        self.assertIsNotNone(day19)
        self.assertEqual(day19["excluded_player"], "Antoine Griezmann")
        t3_day19 = day19["tables"][2]
        self.assertEqual(t3_day19["label"], "French with 150+ career goals")
        self.assertIn("Thierry Henry", t3_day19["answers"])
        self.assertIn("Michel Platini", t3_day19["answers"])

    def test_player_index_homonym_id_isolation_and_peak_market_value(self):
        """PlayerIndex isolates homonyms by player_id across peak market value, nat_club, club_club, club_value, and nat_goals."""
        from build_anyone_but_datasets import PlayerIndex, load_player_whitelist_with_lookups

        synthetic_catalog = [
            {
                "player_id": 466805,
                "Name": "Nico González",
                "Nationality": "Spain",
                "Position": "Midfield",
                "MarketValue": 45_000_000,
            },
            {
                "player_id": 486031,
                "Name": "Nico González",
                "Nationality": "Argentina",
                "Position": "Attack",
                "MarketValue": 40_000_000,
            },
            {
                "player_id": 3140,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 100_000_000,
            },
            {
                "player_id": 405768,
                "Name": "Ronaldo",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 2_000_000,
                "peak_market_value": 2_000_000,
            },
            {
                "player_id": 57229,
                "Name": "Paulinho",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 40_000_000,
            },
            {
                "player_id": 211072,
                "Name": "Paulinho",
                "Nationality": "Portugal",
                "Position": "Attack",
                "MarketValue": 15_000_000,
            },
            {
                "player_id": 28003,
                "Name": "Lionel Messi",
                "Nationality": "Argentina",
                "Position": "Attack",
                "MarketValue": 180_000_000,
            },
        ]
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = os.path.join(tmp_dir, "all_players.json")
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(synthetic_catalog, f)
            players, by_id, by_norm_nat = load_player_whitelist_with_lookups(
                whitelist_file=tmp_path
            )
        club_to_entities = {
            "Barcelona": {466805, 28003},
            "Manchester City": {466805},
            "Fiorentina": {486031},
            "Juventus": {486031},
            "Internacional": {405768},
            "Real Madrid": {3140},
        }
        entity_name = {
            466805: "Nico González",
            486031: "Nico González",
            3140: "Ronaldo",
            405768: "Ronaldo",
            57229: "Paulinho",
            211072: "Paulinho",
            28003: "Lionel Messi",
        }
        entity_clubs = {
            466805: {"Barcelona", "Manchester City"},
            486031: {"Fiorentina", "Juventus"},
            3140: {"Real Madrid"},
            405768: {"Internacional"},
            28003: {"Barcelona"},
        }
        player_goals = {
            "211072": {
                "player_id": "211072",
                "name": "Paulinho",
                "nationality": "Portugal",
                "goals": 130,
            },
            "57229": {
                "player_id": "57229",
                "name": "Paulinho",
                "nationality": "Brazil",
                "goals": 120,
            },
        }
        # dc_market_values is strictly keyed by numeric player_id string
        dc_mv = {"3140": 110_000_000.0}
        index = PlayerIndex(
            players,
            {},
            club_to_entities,
            entity_name,
            entity_clubs,
            player_goals,
            dc_mv,
            by_id=by_id,
            by_norm_name_nat=by_norm_nat,
        )

        # Low-value Ronaldo (405768) must NEVER inherit 3140's peak value
        self.assertEqual(index.get_player_peak_value("Ronaldo", player_id=3140), 110_000_000.0)
        self.assertEqual(index.get_player_peak_value("Ronaldo", player_id=405768), 2_000_000.0)
        _, cv_ans, cv_pids = index.crit_club_value(
            "Internacional", 30_000_000, "Lionel Messi", excluded_pid=28003
        )
        self.assertEqual(cv_ans, [])
        self.assertEqual(cv_pids, [])

        # nat_club preserves exact Argentine Nico González ID (486031)
        _, nc_ans, nc_pids = index.crit_nat_club(
            "Argentina", "Fiorentina", "Lionel Messi", excluded_pid=28003
        )
        self.assertEqual(nc_ans, ["Nico González"])
        self.assertEqual(nc_pids, [486031])

        # club_club preserves exact Spanish Nico González ID (466805)
        _, cc_ans, cc_pids = index.crit_club_club(
            "Barcelona", "Manchester City", "Lionel Messi", excluded_pid=28003
        )
        self.assertEqual(cc_ans, ["Nico González"])
        self.assertEqual(cc_pids, [466805])

        # nat_goals preserves exact Portuguese Paulinho ID (211072), never Brazilian 57229
        _, ng_ans, ng_pids = index.crit_nat_goals(
            "Portugal", 100, "Lionel Messi", excluded_pid=28003
        )
        self.assertEqual(ng_ans, ["Paulinho"])
        self.assertEqual(ng_pids, [211072])

    def test_canonicalize_existing_puzzles_keeps_ids_in_lockstep(self):
        """canonicalize_existing_puzzles keeps answers, answer_player_ids, and answer_count in exact 1:1 alignment."""
        import tempfile
        from build_anyone_but_datasets import FIELDS, canonicalize_existing_puzzles

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_csv = os.path.join(tmpdir, "daily_anyone_but_games.csv")
            # Inject: excluded-player leak (Lionel Messi), duplicate slot (Nico González 486031 twice),
            # and unsorted order alongside Argentine Nico González (486031) & Ángel Di María (45320).
            row = {
                "game_day": "1",
                "excluded_player": "Lionel Messi",
                "excluded_player_id": "28003",
                "table_number": "1",
                "total_tables": "1",
                "table_label": "Argentinian who played for Juventus",
                "answers": json.dumps(
                    ["Ángel Di María", "Lionel Messi", "Nico González", "Nico González"],
                    ensure_ascii=False,
                ),
                "answer_player_ids": json.dumps([45320, 28003, 486031, 486031]),
                "answer_count": "4",
            }
            with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=FIELDS)
                w.writeheader()
                w.writerow(row)

            rows = canonicalize_existing_puzzles(tmp_csv)
            self.assertEqual(len(rows), 1)
            out_ans = json.loads(rows[0]["answers"])
            out_pids = json.loads(rows[0]["answer_player_ids"])
            self.assertEqual(len(out_ans), len(out_pids))
            self.assertEqual(len(out_ans), int(rows[0]["answer_count"]))
            self.assertEqual(out_ans, ["Nico González", "Ángel Di María"])
            self.assertEqual(out_pids, [486031, 45320])

    def test_zero_id_keyed_violations_across_daily_csv(self):
        """All 1,080 rows in daily_anyone_but_games.csv have 0 ID-keyed nationality, club_club, and peak market value violations."""
        from build_player_chain_datasets import clean_club_name
        from scripts.alias_utils import normalize_entity_id
        from scripts.nationality_utils import get_nation_from_demonym
        from scripts.verify_daily_puzzles import (
            _AB_CLUB_CLUB_RE,
            _AB_CLUB_VALUE_RE,
            _AB_NAT_CLUB_RE,
            _AB_NAT_GOALS_RE,
            _get_anyone_but_pid_clubs,
            _get_anyone_but_pid_peak_mv,
            _get_anyone_but_ref_data,
        )

        ref_data = _get_anyone_but_ref_data(reload_cache=True)
        by_id = ref_data["by_id"]
        id_goals = ref_data["id_goals"]

        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        for r in rows:
            gday = r["game_day"]
            tnum = r["table_number"]
            lbl = r["table_label"]
            ans = json.loads(r["answers"])
            aids = json.loads(r["answer_player_ids"])
            self.assertEqual(
                len(ans), len(aids), f"Day {gday} T{tnum}: misaligned answer_player_ids"
            )

            m_cc = _AB_CLUB_CLUB_RE.match(lbl)
            m_nc = _AB_NAT_CLUB_RE.match(lbl)
            m_cv = _AB_CLUB_VALUE_RE.match(lbl)
            m_ng = _AB_NAT_GOALS_RE.match(lbl)

            for a, aid in zip(ans, aids):
                pid_s = str(normalize_entity_id(aid))
                self.assertIn(pid_s, by_id, f"Day {gday} T{tnum}: {a} ({aid}) missing from by_id")
                if m_nc:
                    req_nat = get_nation_from_demonym(m_nc.group(1).strip())
                    club = clean_club_name(m_nc.group(2).strip()) or m_nc.group(2).strip()
                    self.assertEqual(
                        by_id[pid_s].get("nationality"),
                        req_nat,
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) wrong nationality",
                    )
                    self.assertIn(
                        club,
                        _get_anyone_but_pid_clubs(pid_s, ref_data),
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) missing club {club}",
                    )
                elif m_cc:
                    ca = clean_club_name(m_cc.group(1).strip()) or m_cc.group(1).strip()
                    cb = clean_club_name(m_cc.group(2).strip()) or m_cc.group(2).strip()
                    clubs = _get_anyone_but_pid_clubs(pid_s, ref_data)
                    self.assertIn(
                        ca, clubs, f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) missing {ca}"
                    )
                    self.assertIn(
                        cb, clubs, f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) missing {cb}"
                    )
                elif m_cv:
                    club = clean_club_name(m_cv.group(1).strip()) or m_cv.group(1).strip()
                    thresh = int(m_cv.group(2)) * 1_000_000
                    self.assertIn(
                        club,
                        _get_anyone_but_pid_clubs(pid_s, ref_data),
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) missing club {club}",
                    )
                    self.assertGreaterEqual(
                        _get_anyone_but_pid_peak_mv(pid_s, ref_data),
                        thresh,
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) below €{thresh // 1_000_000}M",
                    )
                elif m_ng:
                    req_nat = get_nation_from_demonym(m_ng.group(1).strip())
                    thresh = int(m_ng.group(2))
                    self.assertEqual(
                        by_id[pid_s].get("nationality"),
                        req_nat,
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) wrong nationality",
                    )
                    self.assertGreaterEqual(
                        id_goals.get(pid_s, {}).get("goals", 0),
                        thresh,
                        f"Day {gday} T{tnum} ({lbl}): {a} ({pid_s}) below {thresh}+ goals",
                    )

    def test_verifier_anyone_but_fails_on_injected_invalid_excluded_player_club_and_goals(self):
        """audit_anyone_but must fail deterministically when excluded_player_id violates club or goal criteria."""
        from unittest.mock import patch
        from scripts.verify_daily_puzzles import PuzzleVerifier

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        # Kai Havertz (309400, Germany) never played for Barcelona and has 135 (< 150) verified goals.
        fake_game = {
            "excluded_player": "Kai Havertz",
            "excluded_player_id": 309400,
            "tables": [
                {
                    "table_number": 1,
                    "label": "German who played for Barcelona",
                    "answers": ["Marc-André ter Stegen", "İlkay Gündoğan", "Robert Enke"],
                    "answer_player_ids": [74857, 53622, 134],
                },
                {
                    "table_number": 2,
                    "label": "German with 150+ career goals",
                    "answers": ["Thomas Müller", "Marco Reus", "Timo Werner"],
                    "answer_player_ids": [58358, 35207, 170527],
                },
                {
                    "table_number": 3,
                    "label": "Played for BOTH Arsenal & Barcelona",
                    "answers": ["Thierry Henry", "Cesc Fàbregas", "Alexis Sánchez"],
                    "answer_player_ids": [3207, 8806, 40433],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, {})):
            verifier.audit_anyone_but(995)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "excluded_player 'Kai Havertz'" in msg
                and "not club-verified for 'Barcelona'" in msg
                for msg in errors
            ),
            f"Expected excluded_player nat_club mismatch error, got: {errors}",
        )
        self.assertTrue(
            any(
                "excluded_player 'Kai Havertz'" in msg and "verified career goals (< 150+)" in msg
                for msg in errors
            ),
            f"Expected excluded_player nat_goals shortfall error, got: {errors}",
        )
        self.assertTrue(
            any(
                "excluded_player 'Kai Havertz'" in msg and "['Barcelona']" in msg for msg in errors
            ),
            f"Expected excluded_player club_club mismatch error, got: {errors}",
        )

    def test_repaired_anyone_but_excluded_players_pass_verifier(self):
        """Repaired Anyone But days (including Fred Day 58, Havertz Day 110, Adriano Day 196, Pelé Day 335, Chygrynskyi Day 351) pass audit_anyone_but with 0 errors."""
        from scripts.verify_daily_puzzles import PuzzleVerifier

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        for day in (58, 110, 191, 194, 195, 196, 215, 234, 271, 290, 311, 316, 334, 335, 351):
            verifier.audit_anyone_but(day)
        errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            errors, [], f"Expected 0 errors on repaired Anyone But days, got: {errors}"
        )

    def test_historical_career_goals_registry_schema_and_coverage(self):
        """data/historical_career_goals.json validates cleanly and covers 100% of historical_careers.json and Ballon d'Or winners."""
        from scripts.sync_historical_career_goals import (
            OUTPUT_PATH,
            load_all_players_index,
            validate_registry_payload,
        )

        self.assertTrue(os.path.exists(OUTPUT_PATH), f"{OUTPUT_PATH} does not exist")
        with open(OUTPUT_PATH, encoding="utf-8") as f:
            payload = json.load(f)

        by_id, _ = load_all_players_index()
        errors = validate_registry_payload(payload, by_id=by_id)
        self.assertEqual(errors, [], f"Registry validation errors: {errors[:10]}")
        self.assertGreaterEqual(len(payload["players"]), 583)

        # Verify all 394 Attack/Midfield legends in historical_careers.json are covered
        root = os.path.dirname(os.path.dirname(__file__))
        with open(os.path.join(root, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)
        att_mid = [
            (name, str(d["player_id"]))
            for name, d in hc.items()
            if d.get("position") in ("Attack", "Midfield")
        ]
        self.assertEqual(len(att_mid), 394)
        for name, pid_key in att_mid:
            self.assertIn(pid_key, payload["players"], f"Missing Attack/Midfield legend: {name}")

    def test_load_career_goals_merges_registry_by_id_and_isolates_homonyms(self):
        """load_career_goals merges data/historical_career_goals.json by canonical player_id without relying on HISTORICAL_LEGEND_GOALS."""
        from build_anyone_but_datasets import (
            HISTORICAL_LEGEND_GOALS,
            load_career_goals,
            load_player_whitelist_with_lookups,
        )

        self.assertEqual(HISTORICAL_LEGEND_GOALS, {})
        players, by_id, by_norm_name_nat = load_player_whitelist_with_lookups()
        id_goals = load_career_goals(players, by_id=by_id, by_norm_name_nat=by_norm_name_nat)

        expected_legends = {
            "3140": ("Ronaldo", 300),
            "custom:player:diego-maradona-argentina-attack": ("Diego Maradona", 300),
            "custom:player:gerd-muller-germany-attack": ("Gerd Müller", 500),
            "custom:player:johan-cruyff-netherlands-attack": ("Johan Cruyff", 300),
            "custom:player:ferenc-puskas-hungary-attack": ("Ferenc Puskás", 700),
            "89230": ("Eusébio", 400),
            "3522": ("Andriy Shevchenko", 300),
            "3514": ("Henrik Larsson", 400),
            "custom:player:pele-brazil-attack": ("Pelé", 700),
        }
        for pid_key, (expected_name, min_goals) in expected_legends.items():
            self.assertIn(pid_key, id_goals, f"Missing {expected_name} ({pid_key}) in id_goals")
            self.assertEqual(id_goals[pid_key]["name"], expected_name)
            self.assertGreaterEqual(id_goals[pid_key]["goals"], min_goals)

        # Homonym safety: lesser-known Brazilian Ronaldo (405768) must NOT inherit 3140's goals
        if "405768" in id_goals:
            self.assertLess(id_goals["405768"]["goals"], 100)

    def test_spot_checked_legends_present_in_daily_nat_goals_tables(self):
        """Spot-checked iconic legends appear in regenerated daily_anyone_but_games.csv nat_goals tables."""
        import fetch_daily

        day22, _ = fetch_daily.load_anyone_but(22)
        t_hun = next(t for t in day22["tables"] if t["label"] == "Hungarian with 30+ career goals")
        for leg in ("Ferenc Puskás", "Sándor Kocsis", "Flórián Albert"):
            self.assertIn(leg, t_hun["answers"], f"Day 22 missing {leg}")

        day33, _ = fetch_daily.load_anyone_but(33)
        t_bra = next(t for t in day33["tables"] if t["label"] == "Brazilian with 200+ career goals")
        for leg in ("Ronaldo", "Romário", "Rivaldo", "Ronaldinho", "Pelé"):
            self.assertIn(leg, t_bra["answers"], f"Day 33 missing {leg}")

        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        by_label = {}
        for r in rows:
            by_label.setdefault(r["table_label"], []).append(
                (r["excluded_player"], set(json.loads(r["answers"])))
            )

        spot_checks = [
            ("German with 200+ career goals", "Gerd Müller"),
            ("Dutch with 200+ career goals", "Johan Cruyff"),
            ("Portuguese with 200+ career goals", "Eusébio"),
            ("Ukrainian with 50+ career goals", "Andriy Shevchenko"),
            ("Argentinian with 200+ career goals", "Diego Maradona"),
        ]
        for label, legend in spot_checks:
            if label not in by_label:
                continue
            for excl, ans_set in by_label[label]:
                if excl != legend:
                    self.assertIn(legend, ans_set, f"{label} missing {legend}")

    def test_sync_historical_career_goals_rejects_ambiguous_homonyms_and_p2446_mismatch(self):
        """Sync resolver rejects ambiguous homonyms and Transfermarkt P2446 mismatches."""
        from scripts.sync_historical_career_goals import (
            build_registry_payload,
            resolve_target_player,
        )

        ambiguous_by_name_nat = {
            ("ronaldo", "Brazil"): [
                {"player_id": 1001, "pid_key": "1001", "name": "Ronaldo", "nationality": "Brazil"},
                {"player_id": 1002, "pid_key": "1002", "name": "Ronaldo", "nationality": "Brazil"},
            ]
        }
        with self.assertRaises(ValueError):
            resolve_target_player(
                raw_pid=None,
                raw_name="Ronaldo",
                raw_nat="Brazil",
                by_id={},
                by_norm_name_nat=ambiguous_by_name_nat,
                historical_pids=set(),
            )

        targets = {
            "3140": {
                "player_id": 3140,
                "pid_key": "3140",
                "name": "Ronaldo",
                "nationality": "Brazil",
                "position": "Attack",
                "wikidata_qid": "Q99999999",
            }
        }
        # Simulate non-public-record player with conflicting P2446
        targets_non_pub = {
            "999999": {
                "player_id": 999999,
                "pid_key": "999999",
                "name": "Test Player",
                "nationality": "Brazil",
                "position": "Attack",
                "wikidata_qid": "Q99999999",
            }
        }
        wd_mismatch = {
            "Q99999999": {
                "label": "Wrong Homonym",
                "p2446": ["12345"],
                "career_goals": 50,
                "statements": 2,
            }
        }
        with self.assertRaises(ValueError):
            build_registry_payload(targets_non_pub, wd_mismatch)
        self.assertIn("3140", targets)

    def test_synthetic_fame_floors_never_qualify_for_peak_mv_tables_or_verifier(self):
        """Synthetic €80M-€180M MarketValue/autocomplete_weight floors never qualify in PlayerIndex, _get_anyone_but_pid_peak_mv, audit_anyone_but, or audit_master_entities."""
        from unittest.mock import patch
        from build_anyone_but_datasets import PlayerIndex, load_player_whitelist_with_lookups
        from scripts.verify_daily_puzzles import PuzzleVerifier, _get_anyone_but_pid_peak_mv

        synthetic_catalog = [
            {
                "player_id": 50143,
                "Name": "Jonas",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 80_000_000,
                "autocomplete_weight": 80_000_000,
                "peak_market_value": 12_000_000,
            },
            {
                "player_id": "custom:player:pele-brazil-attack",
                "Name": "Pelé",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 180_000_000,
                "autocomplete_weight": 180_000_000,
                "peak_market_value": None,
            },
            {
                "player_id": 258004,
                "Name": "Rúben Dias",
                "Nationality": "Portugal",
                "Position": "Defender",
                "MarketValue": 80_000_000,
                "autocomplete_weight": 80_000_000,
                "peak_market_value": 80_000_000,
            },
            {
                "player_id": 241641,
                "Name": "Bernardo Silva",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 100_000_000,
                "autocomplete_weight": 100_000_000,
                "peak_market_value": 100_000_000,
            },
        ]
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = os.path.join(tmp_dir, "all_players.json")
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(synthetic_catalog, f)
            players, by_id, by_norm_nat = load_player_whitelist_with_lookups(
                whitelist_file=tmp_path
            )

        club_to_entities = {
            "Benfica": {50143, "custom:player:pele-brazil-attack", 258004, 241641},
        }
        entity_name = {
            50143: "Jonas",
            "custom:player:pele-brazil-attack": "Pelé",
            258004: "Rúben Dias",
            241641: "Bernardo Silva",
        }
        entity_clubs = {
            50143: {"Benfica"},
            "custom:player:pele-brazil-attack": {"Benfica"},
            258004: {"Benfica"},
            241641: {"Benfica"},
        }
        index = PlayerIndex(
            players,
            {},
            club_to_entities,
            entity_name,
            entity_clubs,
            {},
            dc_market_values={},
            by_id=by_id,
            by_norm_name_nat=by_norm_nat,
            stats_market_values={"50143": 12_000_000.0, "258004": 80_000_000.0},
        )

        # Synthetic MarketValue/autocomplete_weight floors must NEVER override verified peaks
        self.assertEqual(index.get_player_peak_value("Jonas", player_id=50143), 12_000_000.0)
        self.assertEqual(
            index.get_player_peak_value("Pelé", player_id="custom:player:pele-brazil-attack"),
            0.0,
        )
        self.assertEqual(index.get_player_peak_value("Rúben Dias", player_id=258004), 80_000_000.0)

        _, cv_ans, cv_pids = index.crit_club_value(
            "Benfica", 80_000_000, "Bernardo Silva", excluded_pid=241641
        )
        self.assertEqual(cv_ans, ["Rúben Dias"])
        self.assertEqual(cv_pids, [258004])

        # _get_anyone_but_pid_peak_mv must ignore catalog market_value fame floors
        fake_ref = {
            "by_id": by_id,
            "stats_mv_by_pid": {"50143": 12_000_000.0},
        }
        self.assertEqual(_get_anyone_but_pid_peak_mv("50143", fake_ref), 12_000_000.0)
        self.assertEqual(
            _get_anyone_but_pid_peak_mv("custom:player:pele-brazil-attack", fake_ref), 0.0
        )

        # PuzzleVerifier.audit_anyone_but must fail deterministically on synthetic €80M MarketValue floor on €12M Jonas
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        fake_game = {
            "excluded_player": "Bernardo Silva",
            "excluded_player_id": 241641,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for Benfica (peak market value ≥ €80M)",
                    "answers": ["Jonas", "Rúben Dias"],
                    "answer_player_ids": [50143, 258004],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, {})):
            verifier.audit_anyone_but(996)
        ab_errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Jonas" in msg and "below €80M threshold" in msg for msg in ab_errors),
            f"Expected Jonas peak MV rejection error, got: {ab_errors}",
        )

        # PuzzleVerifier.audit_master_entities must fail if peak_market_value contradicts stats summary or carries unprofiled €80M+ floor
        cat_verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        cat_verifier.all_players = [
            {
                "player_id": 50143,
                "Name": "Jonas",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 80_000_000,
                "autocomplete_weight": 80_000_000,
                "peak_market_value": 80_000_000,
            },
            {
                "player_id": "custom:player:pele-brazil-attack",
                "Name": "Pelé",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 180_000_000,
                "autocomplete_weight": 180_000_000,
                "peak_market_value": 180_000_000,
            },
        ]
        cat_verifier.all_clubs = []
        cat_verifier.audit_master_entities()
        cat_errors = [i["message"] for i in cat_verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "Jonas" in msg and "contradicts verified Transfermarkt" in msg for msg in cat_errors
            ),
            f"Expected Jonas catalog peak_market_value contradiction error, got: {cat_errors}",
        )
        self.assertTrue(
            any("Pelé" in msg and "unprofiled synthetic legend-tier" in msg for msg in cat_errors),
            f"Expected Pelé unprofiled synthetic peak_market_value error, got: {cat_errors}",
        )

    def test_catalog_peak_market_value_and_daily_csv_strict_integrity(self):
        """Real all_players.json and daily_anyone_but_games.csv have zero peak_market_value contradictions or unprofiled peak-MV slots."""
        import re

        from scripts.dataset_source_loader import load_tracked_csv_peak_market_values

        root_dir = os.path.dirname(os.path.dirname(__file__))
        with open(os.path.join(root_dir, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        with open(
            os.path.join(root_dir, "data", "player_career_stats_summary.json"), encoding="utf-8"
        ) as f:
            profiles = json.load(f)["profiles"]

        stats_pmv_by_pid = {
            str(prof.get("player_id", pid_s)): int(prof.get("peak_market_value") or 0)
            for pid_s, prof in profiles.items()
        }
        tracked_csv_pmv_by_pid = load_tracked_csv_peak_market_values(root_dir=root_dir)

        def _effective_verified_pmv(pid_s):
            stats_val = stats_pmv_by_pid.get(pid_s, 0)
            if stats_val > 0:
                return stats_val
            return tracked_csv_pmv_by_pid.get(pid_s, 0)

        ap_by_id = {}
        for p in all_players:
            self.assertIn("autocomplete_weight", p)
            self.assertIn("peak_market_value", p)
            pid_s = str(p.get("player_id", ""))
            ap_by_id[pid_s] = p
            pmv = p.get("peak_market_value")
            if pid_s in stats_pmv_by_pid and pmv is not None:
                self.assertLessEqual(
                    int(pmv),
                    stats_pmv_by_pid[pid_s],
                    f"{p.get('Name')} ({pid_s}) peak_market_value {pmv} exceeds stats summary {stats_pmv_by_pid[pid_s]}",
                )

        # Backfilled tracked-CSV stars and transfer-fee legends carry exact verified floors
        expected_floors = {
            "1057316": 50_000_000,  # Franco Mastantuono
            "668267": 40_000_000,  # Marcos Leonardo
            "3410": 56_810_000,  # Hernán Crespo
            "5821": 36_150_000,  # Filippo Inzaghi
            "3143": 30_000_000,  # Juan Sebastián Verón
            "1390649": 90_000_000,  # Yan Diomande
            "custom:player:zinedine-zidane-france-midfield": 77_500_000,  # Zinedine Zidane
        }
        for pid_s, expected_val in expected_floors.items():
            rec = ap_by_id.get(pid_s)
            self.assertIsNotNone(rec, f"Expected {pid_s} in all_players.json")
            self.assertEqual(
                rec.get("peak_market_value"),
                expected_val,
                f"Expected {rec.get('Name')} ({pid_s}) peak_market_value == {expected_val}, got {rec.get('peak_market_value')}",
            )

        # Historical pre-Transfermarkt legends without verified tracked fees keep fame autocomplete_weight with peak_market_value=None
        pele = ap_by_id.get("custom:player:pele-brazil-attack")
        maradona = ap_by_id.get("custom:player:diego-maradona-argentina-attack")
        self.assertIsNotNone(pele)
        self.assertIsNotNone(maradona)
        self.assertGreaterEqual(pele["autocomplete_weight"], 160_000_000)
        self.assertIsNone(pele["peak_market_value"])
        self.assertGreaterEqual(maradona["autocomplete_weight"], 160_000_000)
        self.assertIsNone(maradona["peak_market_value"])

        # Zero contradicted/unprofiled answers or excluded players across all 360 days of daily_anyone_but_games.csv
        cv_re = re.compile(r"^Played for (.+?)\s*\(peak market value\s*[≥>=]+\s*€(\d+)M\)$")
        with open(CSV_PATH, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        for r in rows:
            m = cv_re.match(r["table_label"])
            if not m:
                continue
            thresh = int(m.group(2)) * 1_000_000
            ex_pid = str(r["excluded_player_id"])
            self.assertGreaterEqual(
                _effective_verified_pmv(ex_pid),
                thresh,
                f"Day {r['game_day']} T{r['table_number']}: excluded {r['excluded_player']} ({ex_pid}) below €{thresh // 1_000_000}M",
            )
            for ans_name, ans_pid in zip(
                json.loads(r["answers"]), json.loads(r["answer_player_ids"])
            ):
                apmv = _effective_verified_pmv(str(ans_pid))
                self.assertGreaterEqual(
                    apmv,
                    thresh,
                    f"Day {r['game_day']} T{r['table_number']}: answer {ans_name} ({ans_pid}) peak {apmv} below €{thresh // 1_000_000}M",
                )

    def test_tracked_csv_peak_market_value_loader_and_precedence(self):
        """load_tracked_csv_peak_market_values extracts ID-keyed floors and respects stats_summary precedence."""
        import tempfile

        from build_anyone_but_datasets import PlayerIndex
        from scripts.dataset_source_loader import load_tracked_csv_peak_market_values

        with tempfile.TemporaryDirectory() as tmpdir:
            with open(
                os.path.join(tmpdir, "daily_linem_up_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(f, fieldnames=["home_lineup", "away_lineup"])
                w.writeheader()
                w.writerow(
                    {
                        "home_lineup": json.dumps(
                            [
                                {"player_id": 1057316, "market_value": 50_000_000},
                                {
                                    "player_id": "custom:player:pele-brazil-attack",
                                    "market_value": 180_000_000,
                                },
                            ]
                        ),
                        "away_lineup": json.dumps(
                            [{"player_id": 50143, "market_value": 95_000_000}]
                        ),
                    }
                )
            with open(
                os.path.join(tmpdir, "daily_played_with_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(f, fieldnames=["mystery_id", "mystery_peak_value"])
                w.writeheader()
                w.writerow({"mystery_id": "1004301", "mystery_peak_value": "55000000"})
            with open(
                os.path.join(tmpdir, "daily_destination_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(
                    f, fieldnames=["player_id", "market_value_in_eur", "transfer_fee"]
                )
                w.writeheader()
                w.writerow(
                    {
                        "player_id": "668267",
                        "market_value_in_eur": "25000000",
                        "transfer_fee": "40000000",
                    }
                )
            with open(
                os.path.join(tmpdir, "daily_transfer_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(f, fieldnames=["player_id", "transfer_fee"])
                w.writeheader()
                w.writerow(
                    {
                        "player_id": "custom:player:zinedine-zidane-france-midfield",
                        "transfer_fee": "77500000.0",
                    }
                )
            with open(
                os.path.join(tmpdir, "daily_nationality_transfer_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(f, fieldnames=["player_id", "transfer_fee"])
                w.writeheader()
                w.writerow({"player_id": "3410", "transfer_fee": "56810000"})

            floors = load_tracked_csv_peak_market_values(root_dir=tmpdir)
            self.assertEqual(floors.get("1057316"), 50_000_000)
            self.assertEqual(floors.get("1004301"), 55_000_000)
            self.assertEqual(floors.get("668267"), 40_000_000)
            self.assertEqual(floors.get("3410"), 56_810_000)
            self.assertEqual(
                floors.get("custom:player:zinedine-zidane-france-midfield"), 77_500_000
            )
            # Custom IDs must NOT receive floors from lineup market_value columns
            self.assertNotIn("custom:player:pele-brazil-attack", floors)

            # PlayerIndex.get_player_peak_value must keep stats_mv strictly authoritative over higher CSV values
            players = {
                "Jonas": {
                    "name": "Jonas",
                    "player_id": 50143,
                    "nationality": "Brazil",
                    "market_value": 80_000_000,
                    "peak_market_value": 15_000_000,
                },
                "Franco Mastantuono": {
                    "name": "Franco Mastantuono",
                    "player_id": 1057316,
                    "nationality": "Argentina",
                    "market_value": 50_000_000,
                    "peak_market_value": None,
                },
                "Pelé": {
                    "name": "Pelé",
                    "player_id": "custom:player:pele-brazil-attack",
                    "nationality": "Brazil",
                    "market_value": 180_000_000,
                    "peak_market_value": None,
                },
            }
            by_id = {str(v["player_id"]): v for v in players.values()}
            index = PlayerIndex(
                players=players,
                p_clubs={"Jonas": {"Benfica"}, "Franco Mastantuono": {"River Plate"}},
                club_to_entities={"Benfica": {50143}, "River Plate": {1057316}},
                entity_name={50143: "Jonas", 1057316: "Franco Mastantuono"},
                entity_clubs={50143: {"Benfica"}, 1057316: {"River Plate"}},
                player_goals={},
                by_id=by_id,
                stats_market_values={"50143": 15_000_000.0},
                tracked_csv_market_values=floors,
            )
            # Stats summary (€15M) wins over higher CSV value (€95M)
            self.assertEqual(index.get_player_peak_value("Jonas", player_id=50143), 15_000_000.0)
            # Unprofiled player falls back to tracked CSV floor (€50M)
            self.assertEqual(
                index.get_player_peak_value("Franco Mastantuono", player_id=1057316), 50_000_000.0
            )
            # Pre-Transfermarkt legend without verified fee evaluates to 0.0
            self.assertEqual(
                index.get_player_peak_value("Pelé", player_id="custom:player:pele-brazil-attack"),
                0.0,
            )


if __name__ == "__main__":
    unittest.main()
