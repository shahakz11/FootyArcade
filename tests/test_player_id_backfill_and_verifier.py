"""
tests/test_player_id_backfill_and_verifier.py

Unit tests verifying:
1. All five daily CSVs carry canonical player_id columns populated across every row
   and fetch_daily.py loaders propagate them with strict 1:1 alignment.
2. League packs emitted by scripts/build_league_packs.py include canonical player_id fields.
3. scripts/verify_daily_puzzles.py enforces verify_player_id_in_catalog across
   audit_linem_up, audit_top_transfers, audit_player_chain, audit_anyone_but,
   and audit_this_and_that.
"""

import csv
import json
import os
import sys
import unittest
from unittest.mock import patch

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import fetch_daily  # noqa: E402
from scripts import verify_daily_puzzles as vdp  # noqa: E402

csv.field_size_limit(sys.maxsize)


class TestDailyCsvAndLoaderPlayerIds(unittest.TestCase):
    def test_top_transfers_loaders_expose_canonical_player_id(self):
        # Day 6 Leeds United -> Rodrigo 131505; Day 7 AS Monaco -> João Moutinho 29364
        g6, _ = fetch_daily.load_top_transfers(6)
        self.assertIsNotNone(g6)
        for tr in g6["transfers"]:
            self.assertTrue(tr.get("player_id"), f"Missing player_id in transfer {tr}")
        rodrigos = [tr for tr in g6["transfers"] if tr.get("player_name") == "Rodrigo"]
        if rodrigos:
            self.assertEqual(str(rodrigos[0]["player_id"]), "131505")

        g7, _ = fetch_daily.load_top_transfers(7)
        self.assertIsNotNone(g7)
        moutinhos = [tr for tr in g7["transfers"] if tr.get("player_name") == "João Moutinho"]
        self.assertTrue(moutinhos)
        self.assertEqual(str(moutinhos[0]["player_id"]), "29364")

    def test_player_chain_loader_exposes_target_and_step_ids(self):
        g1, _ = fetch_daily.load_player_chain(1)
        self.assertIsNotNone(g1)
        self.assertEqual(g1["target_player"], "Ronaldo")
        self.assertEqual(str(g1.get("target_player_id")), "3140")
        for st in g1["steps"]:
            self.assertEqual(len(st["valid_players"]), len(st["valid_player_ids"]))
            self.assertIn("3140", [str(x) for x in st["valid_player_ids"]])

    def test_anyone_but_loader_exposes_excluded_and_answer_ids(self):
        g148, _ = fetch_daily.load_anyone_but(148)
        self.assertIsNotNone(g148)
        self.assertEqual(g148["excluded_player"], "Rodri")
        self.assertEqual(str(g148.get("excluded_player_id")), "357565")
        for tbl in g148["tables"]:
            self.assertEqual(len(tbl["answers"]), len(tbl["answer_player_ids"]))
            self.assertTrue(all(aid for aid in tbl["answer_player_ids"]))

    def test_this_and_that_loader_exposes_valid_ids_and_detail_ids(self):
        g4, _ = fetch_daily.load_this_and_that(4)
        self.assertIsNotNone(g4)
        self.assertEqual(len(g4["answer_names"]), len(g4["valid_player_ids"]))
        self.assertIn("525299", [str(x) for x in g4["valid_player_ids"]])
        for detail in g4.get("answer_details", []):
            self.assertTrue(detail.get("player_id"), f"Missing detail player_id: {detail}")

    def test_league_packs_contain_canonical_player_ids(self):
        packs_root = os.path.join(PROJECT_ROOT, "games", "league-packs")
        pack_dir = os.path.join(packs_root, "premier-league")
        with open(os.path.join(pack_dir, "top_transfers", "c0.json"), encoding="utf-8") as f:
            tt = json.load(f)
        self.assertTrue(tt["puzzles"])
        self.assertTrue(all(tr.get("player_id") for tr in tt["puzzles"][0]["data"]["transfers"]))

        with open(os.path.join(pack_dir, "player_chain", "c0.json"), encoding="utf-8") as f:
            pc = json.load(f)
        pc_data = pc["puzzles"][0]["data"]
        self.assertTrue(pc_data.get("target_player_id"))
        step0 = pc_data["steps"][0]
        if "valid_players_pool" in step0:
            pool_id = step0["valid_players_pool"]["id"]
            with open(os.path.join(packs_root, "_pools", f"{pool_id}.json"), encoding="utf-8") as f:
                pool_payload = json.load(f)
            self.assertIsInstance(pool_payload, dict)
            if "valid_id_deltas" in pool_payload:
                total_ids = (
                    len(pool_payload["valid_id_deltas"])
                    + len(pool_payload.get("valid_custom_ids", []))
                    + len(pool_payload.get("valid_names_no_id", []))
                )
                self.assertGreater(total_ids, 0)
                self.assertGreater(pool_payload.get("valid_players_count", 0), 0)
                self.assertIn("valid_names_pool", pool_payload)
            else:
                self.assertEqual(
                    len(pool_payload["valid_players"]),
                    len(pool_payload["valid_player_ids"]),
                )
        else:
            self.assertEqual(
                len(step0["valid_players"]),
                len(step0["valid_player_ids"]),
            )

        with open(os.path.join(pack_dir, "anyone_but", "c0.json"), encoding="utf-8") as f:
            ab = json.load(f)
        ab_data = ab["puzzles"][0]["data"]
        self.assertEqual(
            len(ab_data["tables"][0]["answers"]),
            len(ab_data["tables"][0]["answer_player_ids"]),
        )

        with open(os.path.join(pack_dir, "this_and_that", "c0.json"), encoding="utf-8") as f:
            tat = json.load(f)
        tat_data = tat["puzzles"][0]["data"]
        self.assertEqual(
            len(tat_data["answer_names"]),
            len(tat_data["valid_player_ids"]),
        )


class TestVerifierPlayerIdEnforcement(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.auditor = vdp.PuzzleVerifier(dry_run=True)

    def _make_auditor(self):
        self.auditor.issues.clear()
        return self.auditor

    def _error_messages(self, auditor, game_id):
        return [
            i["message"]
            for i in auditor.issues
            if i.get("game_id") == game_id and i.get("severity") == "ERROR"
        ]

    def test_audit_top_transfers_flags_missing_player_id(self):
        auditor = self._make_auditor()
        bad_game = {
            "mode": "club",
            "target_name": "AS Monaco",
            "transfers": [
                {
                    "player_name": "João Moutinho",
                    "from_club_name": "FC Porto",
                    "to_club_name": "AS Monaco",
                    "transfer_fee": 25000000,
                    "transfer_date": "2013-07-01",
                }
            ],
        }
        with patch.object(vdp, "load_top_transfers", return_value=(bad_game, 1)):
            auditor.audit_top_transfers(7)
        msgs = self._error_messages(auditor, "top_transfers")
        self.assertTrue(any("Missing or invalid player_id" in m for m in msgs), msgs)

    def test_audit_player_chain_flags_missing_ids(self):
        auditor = self._make_auditor()
        bad_game = {
            "target_player": "Ronaldo",
            "target_nationality": "Brazil",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Real Madrid",
                    "active_clubs": ["Real Madrid"],
                    "valid_players": ["Ronaldo"],
                }
            ],
        }
        with patch.object(vdp, "load_player_chain", return_value=(bad_game, 1)):
            auditor.audit_player_chain(1)
        msgs = self._error_messages(auditor, "player_chain")
        self.assertTrue(any("Missing or invalid player_id" in m for m in msgs), msgs)
        self.assertTrue(any("valid_player_ids count" in m for m in msgs), msgs)

    def test_audit_anyone_but_flags_missing_answer_ids(self):
        auditor = self._make_auditor()
        bad_game = {
            "excluded_player": "Rodri",
            "excluded_player_id": 357565,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for Manchester City",
                    "quota": 1,
                    "answers": ["João Moutinho"],
                }
            ],
        }
        with patch.object(vdp, "load_anyone_but", return_value=(bad_game, 1)):
            auditor.audit_anyone_but(148)
        msgs = self._error_messages(auditor, "anyone_but")
        self.assertTrue(any("answer_player_ids count" in m for m in msgs), msgs)

    def test_audit_this_and_that_flags_missing_valid_ids_and_detail_ids(self):
        auditor = self._make_auditor()
        bad_game = {
            "statement_a": "Played for Real Madrid",
            "statement_b": "Played for Napoli",
            "quota": 1,
            "answer_names": ["Miguel Gutiérrez"],
            "answer_details": [{"name": "Miguel Gutiérrez", "nationality": "Spain"}],
        }
        with patch.object(vdp, "load_this_and_that", return_value=(bad_game, 1)):
            auditor.audit_this_and_that(4)
        msgs = self._error_messages(auditor, "this_and_that")
        self.assertTrue(any("Missing or invalid player_id" in m for m in msgs), msgs)
        self.assertTrue(any("valid_player_ids count" in m for m in msgs), msgs)

    def test_audit_linem_up_flags_missing_lineup_player_id(self):
        auditor = self._make_auditor()
        home = [
            {"player_name": "Iker Casillas", "player_id": 3979, "position": "Goalkeeper"}
            for _ in range(10)
        ] + [{"player_name": "Ronaldo", "position": "Attack"}]
        away = [
            {"player_name": "Iker Casillas", "player_id": 3979, "position": "Goalkeeper"}
            for _ in range(11)
        ]
        bad_game = {
            "match_title": "Test Match",
            "home_club": "Real Madrid",
            "away_club": "FC Barcelona",
            "home_lineup": home,
            "away_lineup": away,
            "home_hidden": [],
            "away_hidden": [],
        }
        with patch.object(vdp, "load_linem_up", return_value=(bad_game, 1)):
            auditor.audit_linem_up(1)
        msgs = self._error_messages(auditor, "linem_up")
        self.assertTrue(any("Missing or invalid player_id" in m for m in msgs), msgs)

    def test_backfill_regexes_match_live_labels_and_resolver_loads_profiles(self):
        from scripts.player_id_backfill import (
            PlayerIdResolver,
            _AB_NAT_CLUB_RE,
            _AB_NAT_GOALS_RE,
        )

        # Both optional "players" and live label formats must match
        self.assertIsNotNone(_AB_NAT_CLUB_RE.match("Argentinian who played for Fiorentina"))
        self.assertIsNotNone(_AB_NAT_CLUB_RE.match("Argentinian players who played for Fiorentina"))
        self.assertIsNotNone(_AB_NAT_GOALS_RE.match("Portuguese with 100+ career goals"))
        self.assertIsNotNone(_AB_NAT_GOALS_RE.match("Portuguese players with 100+ career goals"))

        resolver = PlayerIdResolver(root_dir=PROJECT_ROOT)
        self.assertGreater(len(resolver.career_goals_by_pid), 1000)
        # Miroslav Klose (player_id=10) has 232+ career goals in data/player_career_stats_summary.json profiles
        self.assertGreaterEqual(resolver.career_goals_by_pid.get("10", 0), 200)

    def test_audit_anyone_but_flags_wrong_nationality_club_club_and_market_value_ids(self):
        auditor = self._make_auditor()
        bad_game = {
            "excluded_player": "Lionel Messi",
            "excluded_player_id": 28003,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Argentinian who played for Fiorentina",
                    # Wrong-nationality homonym ID: Spanish Nico González (466805) instead of Argentine (486031)
                    "answers": ["Nico González"],
                    "answer_player_ids": [466805],
                },
                {
                    "table_number": 2,
                    "label": "Played for BOTH Atletico Madrid & Barcelona",
                    # Neither-club homonym ID: Espanyol Luis García (8006)
                    "answers": ["Luis García"],
                    "answer_player_ids": [8006],
                },
                {
                    "table_number": 3,
                    "label": "Played for Internacional (peak market value ≥ €80M)",
                    # Below-threshold market value ID: Ronaldo (405768, €2M)
                    "answers": ["Ronaldo"],
                    "answer_player_ids": [405768],
                },
                {
                    "table_number": 4,
                    "label": "Portuguese with 100+ career goals",
                    # Wrong-nationality homonym ID: Brazilian Paulinho (57229)
                    "answers": ["Paulinho"],
                    "answer_player_ids": [57229],
                },
            ],
        }
        with patch.object(vdp, "load_anyone_but", return_value=(bad_game, {})):
            auditor.audit_anyone_but(999)
        msgs = self._error_messages(auditor, "anyone_but")
        self.assertTrue(any("Table 1" in m and "466805" in m for m in msgs), msgs)
        self.assertTrue(any("Table 2" in m and "8006" in m for m in msgs), msgs)
        self.assertTrue(
            any(
                "Table 3" in m
                and "405768" in m
                and ("below" in m or "lacks a verified peak market value" in m)
                for m in msgs
            ),
            msgs,
        )
        self.assertTrue(any("Table 4" in m and "57229" in m for m in msgs), msgs)

    def test_audit_player_chain_flags_wrong_country_homonym_and_allows_dual_citizenship(self):
        auditor = self._make_auditor()
        test_game = {
            "target_player": "Cristiano Ronaldo",
            "target_player_id": 8198,
            "target_nationality": "Portugal",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Portugal",
                    "active_clubs": ["Portugal"],
                    # Alex (18537) is Brazilian in all_players.json -> must be flagged on Portugal step
                    "valid_players": ["Alex", "Cristiano Ronaldo"],
                    "valid_player_ids": [18537, 8198],
                }
            ],
        }
        with patch.object(vdp, "load_player_chain", return_value=(test_game, 1)):
            auditor.audit_player_chain(998)
        msgs = self._error_messages(auditor, "player_chain")
        self.assertTrue(
            any("18537" in m and "wrong-country" in m and "Portugal" in m for m in msgs),
            msgs,
        )

        # Verified dual-citizenship international Neven Subotic (40995, Germany -> Serbia) must pass
        auditor = self._make_auditor()
        serbia_game = {
            "target_player": "Nemanja Matic",
            "target_player_id": 74683,
            "target_nationality": "Serbia",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Serbia",
                    "active_clubs": ["Serbia"],
                    "valid_players": ["Nemanja Matic", "Neven Subotic"],
                    "valid_player_ids": [74683, 40995],
                }
            ],
        }
        with patch.object(vdp, "load_player_chain", return_value=(serbia_game, 1)):
            auditor.audit_player_chain(997)
        msgs = self._error_messages(auditor, "player_chain")
        self.assertFalse(any("wrong-country" in m for m in msgs), msgs)

    def test_career_db_fingerprint_invalidates_and_reconciles_automatically(self):
        import pickle
        import tempfile
        from collections import defaultdict
        import build_player_chain_datasets as bpcd

        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "data"), exist_ok=True)
            ap_path = os.path.join(tmp, "all_players.json")
            hc_path = os.path.join(tmp, "historical_careers.json")
            ac_path = os.path.join(tmp, "data", "aliases_config.json")
            pkl_path = os.path.join(tmp, ".player_career_db.pkl")

            with open(ap_path, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {
                            "player_id": 18537,
                            "Name": "Alex",
                            "Nationality": "Brazil",
                            "Position": "Defender",
                            "MarketValue": 15000000,
                        },
                        {
                            "player_id": 40995,
                            "Name": "Neven Subotic",
                            "Nationality": "Germany",
                            "Position": "Defender",
                            "MarketValue": 20000000,
                        },
                    ],
                    f,
                )
            with open(hc_path, "w", encoding="utf-8") as f:
                json.dump({}, f)
            with open(ac_path, "w", encoding="utf-8") as f:
                json.dump({}, f)

            # Seed stale pickle containing wrong-country 'Portugal' on Brazilian Alex (18537)
            # and 'Monaco' (must remain exempt)
            c2e = defaultdict(set)
            c2e["Portugal"].add(18537)
            c2e["Monaco"].add(18537)
            c2e["Chelsea"].add(18537)
            c2e["Borussia Dortmund"].add(40995)
            ename = {18537: "Alex", 40995: "Neven Subotic"}
            eclubs = defaultdict(
                set,
                {
                    18537: {"Portugal", "Monaco", "Chelsea"},
                    40995: {"Borussia Dortmund"},
                },
            )
            with open(pkl_path, "wb") as f:
                pickle.dump(({}, {}, c2e, ename, eclubs), f)

            # No fingerprint file yet -> build_player_career_database must auto-reconcile
            _p_clubs, _meta, new_c2e, _new_ename, new_eclubs = bpcd.build_player_career_database(
                cache_path=pkl_path
            )
            self.assertNotIn("Portugal", new_eclubs[18537])
            self.assertIn("Brazil", new_eclubs[18537])
            self.assertIn("AS Monaco", new_eclubs[18537])
            self.assertIn("Serbia", new_eclubs[40995])

            fp1 = bpcd._read_career_db_fingerprint(pkl_path)
            self.assertEqual(fp1, bpcd.compute_career_db_input_fingerprint(tmp))

            # Modify all_players.json -> fingerprint changes -> reconcile triggers again
            with open(ap_path, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {
                            "player_id": 18537,
                            "Name": "Alex",
                            "Nationality": "Brazil",
                            "Position": "Defender",
                            "MarketValue": 16000000,
                        },
                        {
                            "player_id": 40995,
                            "Name": "Neven Subotic",
                            "Nationality": "Germany",
                            "Position": "Defender",
                            "MarketValue": 20000000,
                        },
                    ],
                    f,
                )
            with patch.object(
                bpcd, "reconcile_cached_career_db", wraps=bpcd.reconcile_cached_career_db
            ) as spy:
                bpcd.build_player_career_database(cache_path=pkl_path)
                self.assertEqual(spy.call_count, 1)
            self.assertNotEqual(bpcd._read_career_db_fingerprint(pkl_path), fp1)

    def test_career_db_atomic_write_prevents_concurrent_read_truncation(self):
        """Atomic temp-file + os.replace writes must prevent readers from seeing truncated pickles."""
        import pickle
        import tempfile
        import threading
        import build_player_chain_datasets as bpcd

        with tempfile.TemporaryDirectory() as tmp:
            pkl_path = os.path.join(tmp, ".player_career_db.pkl")
            payload_v1 = (
                {"Player": {f"Club {i}" for i in range(500)}},
                {"Player": {"name": "Player", "nationality": "Spain", "position": "Midfield"}},
                {},
                {1: "Player"},
                {1: {f"Club {i}" for i in range(500)}},
            )
            payload_v2 = (
                {"Player": {f"Team {i}" for i in range(500)}},
                {"Player": {"name": "Player", "nationality": "Spain", "position": "Midfield"}},
                {},
                {1: "Player"},
                {1: {f"Team {i}" for i in range(500)}},
            )
            bpcd._atomic_write_career_db(pkl_path, payload_v1)
            bpcd._write_career_db_fingerprint(pkl_path, "a" * 64)

            read_errors = []
            stop_reading = threading.Event()

            def _reader():
                while not stop_reading.is_set():
                    try:
                        with open(pkl_path, "rb") as f:
                            loaded = pickle.load(f)
                        if len(loaded) != 5:
                            read_errors.append(f"Unexpected tuple length: {len(loaded)}")
                    except Exception as exc:
                        read_errors.append(f"{type(exc).__name__}: {exc}")

            reader_thread = threading.Thread(target=_reader)
            reader_thread.start()
            try:
                for i in range(40):
                    bpcd._atomic_write_career_db(pkl_path, payload_v2 if i % 2 else payload_v1)
                    bpcd._write_career_db_fingerprint(pkl_path, f"{i:064x}")
            finally:
                stop_reading.set()
                reader_thread.join(timeout=5)

            self.assertEqual(read_errors, [], f"Concurrent reader observed errors: {read_errors}")
            leftover_tmps = [name for name in os.listdir(tmp) if name.endswith(".tmp")]
            self.assertEqual(leftover_tmps, [], f"Temporary files leaked: {leftover_tmps}")

    def test_backfill_player_chain_filters_wrong_country_homonyms(self):
        import tempfile
        from scripts.player_id_backfill import (
            PlayerIdResolver,
            backfill_player_chain_csv_player_ids,
        )

        resolver = PlayerIdResolver(root_dir=PROJECT_ROOT)
        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".csv", encoding="utf-8", newline="", delete=False
        ) as tf:
            tmp_csv = tf.name
            w = csv.DictWriter(
                tf,
                fieldnames=[
                    "game_day",
                    "target_player",
                    "target_nationality",
                    "target_position",
                    "total_steps",
                    "step_number",
                    "new_constraint",
                    "club",
                    "active_constraints",
                    "active_clubs",
                    "valid_players",
                ],
            )
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": "Cristiano Ronaldo",
                    "target_nationality": "Portugal",
                    "target_position": "Attack",
                    "total_steps": "1",
                    "step_number": "1",
                    "new_constraint": "Played for Portugal",
                    "club": "Portugal",
                    "active_constraints": json.dumps(["Played for Portugal"]),
                    "active_clubs": json.dumps(["Portugal"]),
                    "valid_players": json.dumps(["Alex", "Cristiano Ronaldo"]),
                }
            )
        try:
            backfill_player_chain_csv_player_ids(tmp_csv, resolver=resolver)
            with open(tmp_csv, encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            vids = [str(x) for x in json.loads(rows[0]["valid_player_ids"])]
            self.assertIn("8198", vids)
            self.assertNotIn("18537", vids)
        finally:
            if os.path.exists(tmp_csv):
                os.unlink(tmp_csv)

    def test_audit_top_transfers_rejects_wrong_nationality_homonyms_by_player_id(self):
        auditor = self._make_auditor()
        guinea_game = {
            "mode": "nationality",
            "name": "Guinea",
            "transfers": [
                {
                    "player_name": "Naby Keïta",
                    "player_id": 302215,
                    "from_club_name": "Leipzig",
                    "to_club_name": "Liverpool",
                    "transfer_fee": 60000000,
                    "transfer_date": "2018-07-01",
                },
                {
                    "player_name": "Thierno Barry",
                    "player_id": 937941,
                    "from_club_name": "Villarreal",
                    "to_club_name": "Everton",
                    "transfer_fee": 30000000,
                    "transfer_date": "2025-07-09",
                },
                {
                    "player_name": "Mohamed Camara",
                    "player_id": 543382,
                    "from_club_name": "AS Monaco",
                    "to_club_name": "Al-Sadd",
                    "transfer_fee": 16500000,
                    "transfer_date": "2024-07-30",
                },
                {
                    "player_name": "Ibrahima Diallo",
                    "player_id": 413032,
                    "from_club_name": "Stade Brestois",
                    "to_club_name": "Southampton",
                    "transfer_fee": 12000000,
                    "transfer_date": "2020-10-04",
                },
            ],
        }
        with patch.object(vdp, "load_top_transfers", return_value=(guinea_game, {})):
            auditor.audit_top_transfers(48)
        msgs = self._error_messages(auditor, "top_transfers")
        self.assertTrue(
            any("937941" in m and "Nationality mismatch" in m for m in msgs),
            msgs,
        )
        self.assertTrue(
            any("543382" in m and "Nationality mismatch" in m for m in msgs),
            msgs,
        )
        self.assertTrue(
            any("413032" in m and "Nationality mismatch" in m for m in msgs),
            msgs,
        )
        self.assertFalse(
            any("302215" in m and "Nationality mismatch" in m for m in msgs),
            msgs,
        )

    def test_audit_all_transfer_csv_days_covers_both_parities(self):
        import tempfile

        auditor = self._make_auditor()
        with tempfile.TemporaryDirectory() as tmpdir:
            club_csv = os.path.join(tmpdir, "daily_transfer_games.csv")
            nat_csv = os.path.join(tmpdir, "daily_nationality_transfer_games.csv")

            # Even day (day 2) in club CSV — skipped by load_top_transfers parity
            with open(club_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(
                    f,
                    fieldnames=[
                        "player_name",
                        "player_id",
                        "from_club_name",
                        "to_club_name",
                        "transfer_fee",
                        "transfer_date",
                        "game_day",
                        "selected_club",
                    ],
                )
                w.writeheader()
                w.writerow(
                    {
                        "player_name": "João Moutinho",
                        "player_id": "",
                        "from_club_name": "FC Porto",
                        "to_club_name": "AS Monaco",
                        "transfer_fee": "25000000",
                        "transfer_date": "2013-07-01",
                        "game_day": "2",
                        "selected_club": "AS Monaco",
                    }
                )

            # Odd day (day 1) in nationality CSV — skipped by load_top_transfers parity
            with open(nat_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(
                    f,
                    fieldnames=[
                        "player_name",
                        "player_id",
                        "nationality_name",
                        "from_club_name",
                        "to_club_name",
                        "transfer_fee",
                        "transfer_date",
                        "game_day",
                        "selected_nationality",
                    ],
                )
                w.writeheader()
                w.writerow(
                    {
                        "player_name": "Thierno Barry",
                        "player_id": "937941",
                        "nationality_name": "Guinea",
                        "from_club_name": "Villarreal",
                        "to_club_name": "Everton",
                        "transfer_fee": "30000000",
                        "transfer_date": "2025-07-09",
                        "game_day": "1",
                        "selected_nationality": "Guinea",
                    }
                )

            auditor.audit_all_transfer_csv_days(
                club_csv_path=club_csv,
                nationality_csv_path=nat_csv,
            )

        msgs = self._error_messages(auditor, "top_transfers")
        self.assertTrue(
            any("Missing or invalid player_id" in m for m in msgs),
            msgs,
        )
        self.assertTrue(
            any("937941" in m and "Nationality mismatch" in m for m in msgs),
            msgs,
        )

    def test_resolver_enforces_nationality_compatibility_and_preserves_valid_id(self):
        import tempfile
        from scripts.player_id_backfill import (
            PlayerIdResolver,
            backfill_transfer_csv_player_ids,
        )

        resolver = PlayerIdResolver(root_dir=PROJECT_ROOT)

        # Club overlap for Villarreal/Everton must NOT override requested Guinea nationality
        pid = resolver.resolve(
            "Thierno Barry",
            clubs=["Villarreal", "Everton"],
            nationality="Guinea",
        )
        self.assertEqual(str(pid), "709241")

        # Single-candidate fast path must reject contradicting nationality
        with self.assertRaises(ValueError):
            resolver.resolve("Naby Keïta", nationality="Brazil")

        # Blank-nationality candidate is allowed only when no exact-nationality candidate exists,
        # and contradicting non-empty nationality is always rejected.
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {
                            "player_id": 1001,
                            "Name": "Alex Example",
                            "Nationality": "France",
                            "Position": "Forward",
                            "MarketValue": 50000000,
                        },
                        {
                            "player_id": 1002,
                            "Name": "Alex Example",
                            "Nationality": "",
                            "Position": "Forward",
                            "MarketValue": 1000000,
                        },
                        {
                            "player_id": 2001,
                            "Name": "Same Nat",
                            "Nationality": "Guinea",
                            "Position": "Midfield",
                            "MarketValue": 20000000,
                        },
                        {
                            "player_id": 2002,
                            "Name": "Same Nat",
                            "Nationality": "Guinea",
                            "Position": "Midfield",
                            "MarketValue": 1000000,
                        },
                    ],
                    f,
                )
            mini_resolver = PlayerIdResolver(root_dir=tmpdir)
            self.assertEqual(mini_resolver.resolve("Alex Example", nationality="France"), 1001)
            self.assertEqual(mini_resolver.resolve("Alex Example", nationality="Guinea"), 1002)
            with self.assertRaises(ValueError):
                mini_resolver.resolve("Same Nat", nationality="Brazil")

            # backfill_transfer_csv_player_ids preserves valid existing catalog player_id (2002)
            nat_csv = os.path.join(tmpdir, "nat.csv")
            with open(nat_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(
                    f,
                    fieldnames=[
                        "player_name",
                        "player_id",
                        "nationality_name",
                        "from_club_name",
                        "to_club_name",
                        "transfer_fee",
                        "transfer_date",
                        "game_day",
                        "selected_nationality",
                    ],
                )
                w.writeheader()
                w.writerow(
                    {
                        "player_name": "Same Nat",
                        "player_id": "2002",
                        "nationality_name": "Guinea",
                        "from_club_name": "Club A",
                        "to_club_name": "Club B",
                        "transfer_fee": "10000000",
                        "transfer_date": "2024-07-01",
                        "game_day": "2",
                        "selected_nationality": "Guinea",
                    }
                )
            updated = backfill_transfer_csv_player_ids(
                nat_csv, mode="nationality", resolver=mini_resolver
            )
            self.assertEqual(updated, 0)
            with open(nat_csv, encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(rows[0]["player_id"], "2002")

    def test_daily_nationality_transfer_games_zero_player_id_nationality_mismatches(self):
        from scripts.alias_utils import normalize_entity_id, normalize_nationality

        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            players_by_id = {
                str(normalize_entity_id(p.get("player_id"))): normalize_nationality(
                    p.get("Nationality") or ""
                )
                for p in json.load(f)
                if isinstance(p, dict) and p.get("player_id") is not None
            }

        csv_path = os.path.join(PROJECT_ROOT, "daily_nationality_transfer_games.csv")
        with open(csv_path, encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))

        self.assertEqual(len(rows), 3600)
        days = {int(float(r["game_day"])) for r in rows}
        self.assertEqual(days, set(range(1, 361)))

        mismatches = []
        for r in rows:
            pid = normalize_entity_id(r.get("player_id"))
            expected_nat = normalize_nationality(r.get("selected_nationality") or "")
            actual_nat = players_by_id.get(str(pid), "") if pid is not None else ""
            if not expected_nat or actual_nat != expected_nat:
                mismatches.append(
                    (
                        r.get("game_day"),
                        r.get("selected_nationality"),
                        r.get("player_name"),
                        pid,
                        actual_nat,
                    )
                )
        self.assertEqual(
            mismatches, [], f"Found player_id nationality mismatches: {mismatches[:10]}"
        )


class TestStrictEntityIntegrityAndMetadataGates(unittest.TestCase):
    def _write_csv(self, directory, filename, fieldnames, rows):
        path = os.path.join(directory, filename)
        with open(path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)

    def test_verify_puzzle_entity_integrity_rejects_missing_and_mismatched_ids_across_hardened_modes(
        self,
    ):
        import tempfile

        fake_by_name = {"lionel messi": [{"player_id": 28003, "Name": "Lionel Messi"}]}
        fake_by_id = {"28003": {"player_id": 28003, "Name": "Lionel Messi"}}

        with (
            tempfile.TemporaryDirectory() as tmpdir,
            patch.object(
                fetch_daily,
                "_get_player_catalog_index",
                return_value=({}, fake_by_name, fake_by_id),
            ),
            patch.object(
                fetch_daily,
                "_get_club_catalog_index",
                return_value=({"fc barcelona"}, {"barcelona"}),
            ),
        ):
            # 1. top_transfers_club: valid name, missing ID -> must fail strict_id
            self._write_csv(
                tmpdir,
                "daily_transfer_games.csv",
                ["player_name", "player_id", "selected_club"],
                [{"player_name": "Lionel Messi", "player_id": "", "selected_club": "FC Barcelona"}],
            )
            # 2. top_transfers_nationality: valid name, bogus ID -> must fail strict_id
            self._write_csv(
                tmpdir,
                "daily_nationality_transfer_games.csv",
                ["player_name", "player_id"],
                [{"player_name": "Lionel Messi", "player_id": "999999999"}],
            )
            # 3. player_chain: missing target_player_id + misaligned valid_player_ids
            self._write_csv(
                tmpdir,
                "daily_player_chain_games.csv",
                [
                    "game_day",
                    "target_player",
                    "target_player_id",
                    "valid_players",
                    "valid_player_ids",
                ],
                [
                    {
                        "game_day": "1",
                        "target_player": "Lionel Messi",
                        "target_player_id": "",
                        "valid_players": json.dumps(["Lionel Messi", "Lionel Messi"]),
                        "valid_player_ids": json.dumps([28003]),
                    }
                ],
            )
            # 4. passport_fc: misaligned valid_player_ids must be rejected (no name-only fallback)
            self._write_csv(
                tmpdir,
                "daily_passport_fc_games.csv",
                ["game_day", "club", "valid_players", "valid_player_ids"],
                [
                    {
                        "game_day": "1",
                        "club": "FC Barcelona",
                        "valid_players": json.dumps(["Lionel Messi"]),
                        "valid_player_ids": json.dumps([]),
                    }
                ],
            )
            # 5. anyone_but: valid excluded_player_id, but misaligned answer_player_ids
            self._write_csv(
                tmpdir,
                "daily_anyone_but_games.csv",
                [
                    "game_day",
                    "table_number",
                    "excluded_player",
                    "excluded_player_id",
                    "answers",
                    "answer_player_ids",
                ],
                [
                    {
                        "game_day": "1",
                        "table_number": "1",
                        "excluded_player": "Lionel Messi",
                        "excluded_player_id": "28003",
                        "answers": json.dumps(["Lionel Messi"]),
                        "answer_player_ids": json.dumps([999999999]),
                    }
                ],
            )
            # 6. this_and_that: valid name, misaligned valid_player_ids
            self._write_csv(
                tmpdir,
                "daily_this_and_that_games.csv",
                ["game_day", "answer_names", "valid_player_ids"],
                [
                    {
                        "game_day": "1",
                        "answer_names": json.dumps(["Lionel Messi", "Lionel Messi"]),
                        "valid_player_ids": json.dumps([28003]),
                    }
                ],
            )
            # 7. linem_up: hidden player with valid name but missing player_id
            self._write_csv(
                tmpdir,
                "daily_linem_up_games.csv",
                ["home_lineup", "away_lineup"],
                [
                    {
                        "home_lineup": json.dumps(
                            [{"is_hidden": True, "player_name": "Lionel Messi", "player_id": None}]
                        ),
                        "away_lineup": json.dumps([]),
                    }
                ],
            )

            unresolved = fetch_daily.verify_puzzle_entity_integrity(root_dir=tmpdir)

        for mode in (
            "top_transfers_club",
            "top_transfers_nationality",
            "player_chain",
            "passport_fc",
            "anyone_but",
            "this_and_that",
            "linem_up",
        ):
            self.assertIn(
                mode, unresolved, f"Expected strict-ID failure for {mode}, got {unresolved}"
            )
            self.assertTrue(unresolved[mode], f"Expected non-empty failures for {mode}")

        self.assertTrue(
            any("misaligned player IDs" in m for m in unresolved["player_chain"]),
            unresolved["player_chain"],
        )
        self.assertTrue(
            any("misaligned player IDs" in m for m in unresolved["passport_fc"]),
            unresolved["passport_fc"],
        )
        self.assertTrue(
            any("misaligned player IDs" in m for m in unresolved["this_and_that"]),
            unresolved["this_and_that"],
        )

    def test_verify_daily_puzzles_rejects_placeholder_position_and_blank_nationality(self):
        v = vdp.PuzzleVerifier(dry_run=True, fix_mode=False)
        v.all_players = [
            {
                "player_id": 28003,
                "Name": "Lionel Messi",
                "Nationality": "",
                "Position": "Player",
                "MarketValue": 50000000,
            },
            {
                "player_id": "custom:player:test-empty-pos",
                "Name": "Test Empty Pos",
                "Nationality": "Spain",
                "Position": "",
                "MarketValue": 0,
            },
        ]
        v.all_clubs = []
        v._career_stats_profiles = {
            "28003": {"nationality": "Argentina", "position": "Attack"},
        }
        v.issues.clear()

        with (
            patch.object(v, "_get_legend_crosswalk", return_value={}),
            patch.object(v, "_audit_fuzzy_custom_legend_collisions", return_value=None),
        ):
            v.audit_master_entities()

        errors = [
            i["message"]
            for i in v.issues
            if i.get("game_id") == "master_entities" and i.get("severity") == "ERROR"
        ]
        self.assertTrue(
            any("placeholder or empty Position 'Player'" in m for m in errors),
            f"Expected Tier 1 ERROR for Position == 'Player', got: {errors}",
        )
        self.assertTrue(
            any("placeholder or empty Position ''" in m for m in errors),
            f"Expected Tier 1 ERROR for empty Position, got: {errors}",
        )
        self.assertTrue(
            any("empty Nationality" in m for m in errors),
            f"Expected Tier 1 ERROR for empty Nationality, got: {errors}",
        )
        # Career stats parity must also flag Messi (28003) without exempting 'Player' or blank nat
        self.assertTrue(
            any(
                "Nationality contradiction '' vs data/player_career_stats_summary.json" in m
                for m in errors
            ),
            f"Expected career-stats Nationality contradiction for blank nat, got: {errors}",
        )
        self.assertTrue(
            any(
                "Position contradiction '' vs data/player_career_stats_summary.json" in m
                for m in errors
            ),
            f"Expected career-stats Position contradiction for 'Player' pos, got: {errors}",
        )

    def test_to_macro_pos_logs_error_and_never_emits_player_placeholder(self):
        from scripts import enrich_player_market_values as epmv

        for bad_val in ("", "Player", "player", "missing", None):
            with self.assertLogs(epmv.logger, level="ERROR") as cm:
                res = epmv.to_macro_pos(bad_val, context="unit_test")
            self.assertEqual(res, "", f"to_macro_pos({bad_val!r}) must not emit 'Player'")
            self.assertTrue(
                any("Unresolved missing player position" in msg for msg in cm.output),
                cm.output,
            )

    def test_catalog_and_shards_have_zero_placeholder_positions_and_zero_blank_nationalities(self):
        import glob

        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)

        bad_ap_pos = [
            p["player_id"]
            for p in all_players
            if (p.get("Position") or "").strip()
            not in ("Goalkeeper", "Defender", "Midfield", "Attack")
        ]
        bad_ap_nat = [
            p["player_id"] for p in all_players if not (p.get("Nationality") or "").strip()
        ]
        self.assertEqual(
            bad_ap_pos, [], f"Invalid/placeholder positions in all_players.json: {bad_ap_pos[:10]}"
        )
        self.assertEqual(
            bad_ap_nat, [], f"Blank nationalities in all_players.json: {bad_ap_nat[:10]}"
        )

        shard_dir = os.path.join(PROJECT_ROOT, "games", "catalog", "players")
        bad_shard_pos = 0
        bad_shard_nat = 0
        for sf in glob.glob(os.path.join(shard_dir, "*.json")):
            if os.path.basename(sf) == "_manifest.json":
                continue
            with open(sf, encoding="utf-8") as f:
                rows = json.load(f)
            if not isinstance(rows, list):
                continue
            for row in rows:
                if not isinstance(row, list) or len(row) < 3:
                    continue
                if not str(row[1] or "").strip():
                    bad_shard_nat += 1
                if str(row[2] or "").strip() in ("", "Player"):
                    bad_shard_pos += 1
        self.assertEqual(
            bad_shard_pos, 0, f"Found {bad_shard_pos} placeholder/empty positions in player shards"
        )
        self.assertEqual(
            bad_shard_nat, 0, f"Found {bad_shard_nat} blank nationalities in player shards"
        )


if __name__ == "__main__":
    unittest.main()
