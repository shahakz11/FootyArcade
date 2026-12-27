"""
tests/test_this_and_that_integrity.py — Full Pool Parity & Honours Registry Integrity Tests
============================================================================================
Validates:
1. data/honours_registry.json exists, follows schema, and 100% of active winner entries
   resolve deterministically to canonical all_players.json names via normalize_search_text.
2. Required benchmark winners (Jude Bellingham, Ousmane Dembélé, Achraf Hakimi, Luis Figo,
   Álvaro Arbeloa, Kurt Zouma, Nuno Mendes, Kevin Großkreutz, Erik Durm, Pavel Nedvěd) are present.
3. Ambiguous homonyms are strictly rejected by CatalogResolver rather than guessed by name alone.
4. MLS and Saudi Pro League intersections derive deterministically from .player_career_db.pkl
   club rosters (including Ashley Cole for Chelsea/Arsenal ∩ MLS) without manual allowlists.
5. All 180 rows of daily_this_and_that_games.csv have 4–9 unique answers, unique scenarios,
   zero MIN_MV-dropped players, and 100% pool parity against .player_career_db.pkl,
   all_players.json, and data/honours_registry.json.
6. PuzzleVerifier.audit_this_and_that catches synthetic pool-parity regressions and passes
   with zero errors on real puzzles.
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

from build_this_and_that_datasets import (
    HONOURS_REGISTRY_PATH,
    LEAGUES,
    MAX_ANSWERS,
    MIN_ANSWERS,
    OUTPUT_CSV,
    TROPHY_CLUB_MAX_ANSWERS,
    ThisAndThatEngine,
    max_answers_for_category,
)
from scripts.alias_utils import normalize_search_text
from scripts.sync_honours_registry import CatalogResolver
from scripts.verify_daily_puzzles import PuzzleVerifier, load_master_entities


class TestThisAndThatIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = ThisAndThatEngine()
        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            cls.all_players = json.load(f)
        cls.whitelist = {p["Name"] for p in cls.all_players}
        cls.whitelist_norm = {normalize_search_text(p["Name"]) for p in cls.all_players}

        with open(HONOURS_REGISTRY_PATH, encoding="utf-8") as f:
            cls.registry = json.load(f)
        cls.honours_by_id = {h["id"]: h for h in cls.registry.get("honours", [])}

        with open(OUTPUT_CSV, encoding="utf-8") as f:
            cls.rows = list(csv.DictReader(f))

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

    def test_honours_registry_100_percent_canonical_resolution(self):
        """100% of names in data/honours_registry.json resolve deterministically to all_players.json."""
        self.assertEqual(
            set(self.honours_by_id.keys()),
            {"ucl_winner", "world_cup_winner", "ballon_dor"},
            "honours_registry.json must contain ucl_winner, world_cup_winner, and ballon_dor",
        )
        for hid, h in self.honours_by_id.items():
            players = h.get("players", [])
            entries = h.get("entries", [])
            self.assertGreater(len(players), 0, f"{hid} has no players")
            self.assertEqual(len(players), len(entries), f"{hid} players/entries length mismatch")
            for pname in players:
                self.assertIn(
                    pname,
                    self.whitelist,
                    f"{hid}: '{pname}' is not a canonical Name in all_players.json",
                )
                self.assertIn(
                    normalize_search_text(pname),
                    self.whitelist_norm,
                    f"{hid}: normalized '{pname}' missing from all_players.json",
                )

    def test_required_benchmark_winners_present(self):
        """All required UCL, World Cup, and Ballon d'Or winners exist in data/honours_registry.json."""
        expected = [
            ("ucl_winner", "Jude Bellingham"),
            ("ucl_winner", "Ousmane Dembélé"),
            ("ucl_winner", "Achraf Hakimi"),
            ("ucl_winner", "Luis Figo"),
            ("ucl_winner", "Álvaro Arbeloa"),
            ("ucl_winner", "Kurt Zouma"),
            ("ucl_winner", "Nuno Mendes"),
            ("world_cup_winner", "Kevin Großkreutz"),
            ("world_cup_winner", "Erik Durm"),
            ("world_cup_winner", "Álvaro Arbeloa"),
            ("world_cup_winner", "Rudi Völler"),
            ("world_cup_winner", "Emmanuel Petit"),
            ("world_cup_winner", "Jorginho"),
            ("ballon_dor", "Pavel Nedvěd"),
            ("ballon_dor", "Luis Figo"),
            ("ballon_dor", "Ousmane Dembélé"),
        ]
        for hid, target_name in expected:
            norm_players = {normalize_search_text(n) for n in self.honours_by_id[hid]["players"]}
            self.assertIn(
                normalize_search_text(target_name),
                norm_players,
                f"Expected winner '{target_name}' missing from {hid} in honours_registry.json",
            )

    def test_world_cup_1990_2026_winners_complete_and_reflected_in_daily_pools(self):
        """All 231 verified 1990-2026 FIFA World Cup winners resolve in world_cup_winner and appear in Day 144 & Day 158 pools."""
        from scripts.verify_daily_puzzles import VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS

        self.assertEqual(len(VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS), 231)
        wc_entries = self.honours_by_id["world_cup_winner"]["entries"]
        resolved_qids = {
            str(e.get("wikidata_qid") or "").strip()
            for e in wc_entries
            if str(e.get("wikidata_qid") or "").strip()
        }
        missing_qids = sorted(VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS - resolved_qids)
        self.assertEqual(
            missing_qids,
            [],
            f"Missing verified 1990-2026 FIFA World Cup winners in honours_registry.json: {missing_qids}",
        )

        # Verify 1994 Brazilian Jorginho (Q163750, player_id=17166) is distinct from Italian Jorginho (102017)
        jorginho_entry = next((e for e in wc_entries if e.get("wikidata_qid") == "Q163750"), None)
        self.assertIsNotNone(jorginho_entry)
        self.assertEqual(jorginho_entry["canonical_name"], "Jorginho")
        self.assertNotEqual(jorginho_entry["player_id"], 102017)

        # Verify Day 144 (Werder Bremen) includes Rudi Völler and Day 158 (Bayer Leverkusen) includes Rudi Völler & Jorginho
        by_day = {int(r["game_day"]): r for r in self.rows}
        day144_answers = set(json.loads(by_day[144]["answer_names"]))
        self.assertIn("Rudi Völler", day144_answers)
        day158_answers = set(json.loads(by_day[158]["answer_names"]))
        self.assertIn("Rudi Völler", day158_answers)
        self.assertIn("Jorginho", day158_answers)

    def test_homonym_rejection_in_catalog_resolver(self):
        """CatalogResolver rejects cross-nationality and ambiguous homonyms rather than guessing by name."""
        mock_players = [
            {
                "player_id": 44352,
                "Name": "Luis Suárez",
                "Nationality": "Uruguay",
                "Position": "Attack",
                "MarketValue": 90000000,
            },
            {
                "player_id": 424784,
                "Name": "Luis Suárez",
                "Nationality": "Colombia",
                "Position": "Attack",
                "MarketValue": 30000000,
            },
            {
                "player_id": "custom:player:john-smith-england-a",
                "Name": "John Smith",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 0,
            },
            {
                "player_id": "custom:player:john-smith-england-b",
                "Name": "John Smith",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 0,
            },
        ]
        resolver = CatalogResolver(mock_players)

        # 1960 Spanish Ballon d'Or Luis Suárez must NOT match Uruguayan/Colombian Luis Suárez
        status, match, _ = resolver.resolve(
            {
                "qid": "Q270367",
                "label": "Luis Suárez",
                "tm_ids": {172315},
                "birth_year": 1935,
                "nationalities": {"Spain"},
                "positions": {"midfielder"},
            }
        )
        self.assertEqual(status, "not_in_catalog")
        self.assertIsNone(match)

        # Two indistinguishable same-name, same-nationality, same-position custom entries must be rejected as ambiguous
        status2, match2, _ = resolver.resolve(
            {
                "qid": "Q999999",
                "label": "John Smith",
                "tm_ids": set(),
                "birth_year": 1995,
                "nationalities": {"England"},
                "positions": {"midfielder"},
            }
        )
        self.assertEqual(status2, "ambiguous")
        self.assertIsNone(match2)

    def test_mls_and_saudi_rosters_derive_from_career_db(self):
        """MLS and Saudi Pro League pools come from .player_career_db.pkl rosters and include Ashley Cole."""
        self.assertTrue(LEAGUES["MLS"].get("roster_complete"))
        self.assertTrue(LEAGUES["Saudi Pro League"].get("roster_complete"))
        self.assertGreater(len(LEAGUES["MLS"]["clubs"]), 20)
        self.assertGreater(len(LEAGUES["Saudi Pro League"]["clubs"]), 15)

        chelsea_mls = self.engine.get_league_members("Chelsea", "MLS")
        arsenal_mls = self.engine.get_league_members("Arsenal", "MLS")
        self.assertIn(
            "Ashley Cole", chelsea_mls, "Ashley Cole must appear in Chelsea ∩ MLS from career DB"
        )
        self.assertIn(
            "Ashley Cole", arsenal_mls, "Ashley Cole must appear in Arsenal ∩ MLS from career DB"
        )

        real_madrid_saudi = self.engine.get_league_members("Real Madrid", "Saudi Pro League")
        self.assertIn("Cristiano Ronaldo", real_madrid_saudi)
        self.assertIn("Karim Benzema", real_madrid_saudi)

    def test_no_min_mv_filter_on_valid_answers(self):
        """Zero market-value cutoff: €0 retired/low-MV whitelisted players qualify in _is_valid_answer."""
        for low_mv_player in ("Laurent Blanc", "Dietmar Hamann", "David James"):
            if low_mv_player in self.whitelist:
                self.assertTrue(
                    self.engine._is_valid_answer(low_mv_player),
                    f"Whitelisted player '{low_mv_player}' was dropped by _is_valid_answer",
                )

    def test_all_cycle_puzzles_full_pool_parity(self):
        """All rows of daily_this_and_that_games.csv (1..cycleDays) match exact full intersections with zero dropped players."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            cycle_days = next(
                int(g["cycleDays"]) for g in json.load(f) if g["id"] == "this_and_that"
            )
        self.assertEqual(len(self.rows), cycle_days)
        seen_scenarios = set()
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._tat_engine = self.engine

        for row in self.rows:
            day = int(row["game_day"])
            st_a = row["statement_a"].strip()
            st_b = row["statement_b"].strip()
            scenario_key = tuple(sorted([st_a, st_b]))
            self.assertNotIn(
                scenario_key, seen_scenarios, f"Day {day}: duplicate scenario {scenario_key}"
            )
            seen_scenarios.add(scenario_key)

            answers = json.loads(row["answer_names"])
            max_ans = max_answers_for_category(row.get("category", ""))
            self.assertGreaterEqual(len(answers), MIN_ANSWERS, f"Day {day} below MIN_ANSWERS")
            self.assertLessEqual(len(answers), max_ans, f"Day {day} above max answers ({max_ans})")

            expected_pool = verifier._compute_expected_this_and_that_pool(st_a, st_b)
            self.assertIsNotNone(
                expected_pool, f"Day {day}: unrecognized statement pair ({st_a!r}, {st_b!r})"
            )

            expected_norm = {normalize_search_text(n): n for n in expected_pool}
            actual_norm = {normalize_search_text(n): n for n in answers}

            missing = sorted(expected_norm[k] for k in expected_norm if k not in actual_norm)
            extra = sorted(actual_norm[k] for k in actual_norm if k not in expected_norm)
            self.assertEqual(
                missing,
                [],
                f"Day {day} ({st_a} AND {st_b}): missing qualifying player(s): {missing}",
            )
            self.assertEqual(
                extra,
                [],
                f"Day {day} ({st_a} AND {st_b}): non-qualifying extra player(s): {extra}",
            )

    def test_verifier_audit_this_and_that_catches_missing_player(self):
        """PuzzleVerifier.audit_this_and_that flags a missing qualifying player as a Tier 1 ERROR."""
        day1 = self.rows[0]
        full_answers = json.loads(day1["answer_names"])
        truncated = full_answers[:-1]
        mock_data = {
            "category": day1["category"],
            "statement_a": day1["statement_a"],
            "statement_b": day1["statement_b"],
            "answer_names": truncated,
            "total_answers": len(truncated),
        }
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._tat_engine = self.engine
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(mock_data, {})):
            verifier.audit_this_and_that(1)

        parity_errors = [
            i
            for i in verifier.issues
            if i["game_id"] == "this_and_that" and "Pool parity mismatch" in i["message"]
        ]
        self.assertGreaterEqual(
            len(parity_errors), 1, "audit_this_and_that failed to catch missing player"
        )

    def test_club_club_intersection_uses_entity_id_to_prevent_homonym_collisions(self):
        """Distinct homonyms across clubs (Rafinha, Danilo) must not falsely intersect, while genuine dual-club players (Emerson) qualify."""
        barca_bayern = self.engine.get_club_club_members("Barcelona", "Bayern Munich")
        self.assertNotIn(
            "Rafinha",
            barca_bayern,
            "Distinct Rafinha homonyms (Barcelona vs Bayern Munich) must not collide",
        )

        madrid_ajax = self.engine.get_club_club_members("Real Madrid", "Ajax")
        self.assertNotIn(
            "Danilo",
            madrid_ajax,
            "Distinct Danilo homonyms (Real Madrid vs Ajax) must not collide",
        )

        madrid_leverkusen = self.engine.get_club_club_members("Real Madrid", "Bayer Leverkusen")
        self.assertIn(
            "Emerson",
            madrid_leverkusen,
            "Emerson (player_id 1969) played for both Real Madrid and Bayer Leverkusen",
        )

    def test_ballon_dor_sparql_filters_deprecated_and_sub_awards_and_coverage_parity(self):
        """fetch_ballon_dor_winners filters wikibase:DeprecatedRank, sub-award qualifiers, and aligns 1956-2025."""
        from scripts.sync_honours_registry import HONOUR_DEFINITIONS, build_ballon_dor_sparql_query

        bd_def = next(d for d in HONOUR_DEFINITIONS if d["id"] == "ballon_dor")
        self.assertEqual(bd_def["max_year"], 2025)
        self.assertIn("1956–2025", bd_def["coverage"])
        self.assertIn("1956–2025", bd_def["coverage_es"])
        self.assertIn("1956–2025", self.registry.get("coverage_window", ""))
        self.assertEqual(self.honours_by_id["ballon_dor"]["coverage"], bd_def["coverage"])
        self.assertEqual(self.honours_by_id["ballon_dor"]["coverage_es"], bd_def["coverage_es"])

        query = build_ballon_dor_sparql_query(max_year=bd_def["max_year"])
        self.assertIn("wikibase:DeprecatedRank", query)
        self.assertIn("FILTER(?rank != wikibase:DeprecatedRank)", query)
        self.assertIn("FILTER(?year <= 2025)", query)
        for qual in ("pq:P166", "pq:P518", "pq:P642", "pq:P1013"):
            self.assertIn(qual, query, f"Expected sub-award qualifier guard for {qual}")

    def test_harry_kane_excluded_from_ballon_dor_and_day_39(self):
        """Harry Kane (132098 / Q969725) is excluded from ballon_dor registry and Day 39 Bayern Munich puzzle."""
        bd = self.honours_by_id["ballon_dor"]
        self.assertNotIn("Harry Kane", bd["players"])
        self.assertFalse(
            any(
                e.get("player_id") == 132098 or e.get("wikidata_qid") == "Q969725"
                for e in bd["entries"]
            ),
            "Harry Kane (132098 / Q969725) must not appear in ballon_dor entries",
        )

        day39 = next(r for r in self.rows if int(r["game_day"]) == 39)
        self.assertEqual(day39["statement_a"], "Won the Ballon d'Or")
        self.assertEqual(day39["statement_b"], "Played for Bayern Munich")
        answers = json.loads(day39["answer_names"])
        pids = json.loads(day39["valid_player_ids"])
        self.assertEqual(int(day39["total_answers"]), 5)
        self.assertEqual(
            set(answers),
            {
                "Franz Beckenbauer",
                "Gerd Müller",
                "Lothar Matthäus",
                "Karl-Heinz Rummenigge",
                "Jean-Pierre Papin",
            },
        )
        self.assertNotIn("Harry Kane", answers)
        self.assertNotIn(132098, pids)

    def test_paolo_rossi_homonym_rejected_by_p2446_guard_and_subotic_nationality_parity(self):
        """P2446 guard rejects homonym 102059 when 116757 is absent, live catalog resolves Q178628 to 116757, and Subotic is Serbia."""
        paolo_record = {
            "qid": "Q178628",
            "label": "Paolo Rossi",
            "tm_ids": {116757},
            "birth_year": 1956,
            "nationalities": {"Italy"},
            "positions": {"association football forward"},
        }
        # 1. Without 116757 in the catalog, P2446 guard strictly rejects numeric homonym 102059
        homonym_only_players = [p for p in self.all_players if p.get("player_id") != 116757]
        homonym_resolver = CatalogResolver(homonym_only_players)
        status, match, reason = homonym_resolver.resolve(paolo_record)
        self.assertEqual(status, "not_in_catalog")
        self.assertIsNone(match)
        self.assertEqual(reason, "tm_id_mismatch_homonym_rejected")

        # 2. In the full catalog, Q178628 resolves deterministically via P2446 to 116757 (never 102059)
        resolver = CatalogResolver(self.all_players)
        live_status, live_match, live_method = resolver.resolve(paolo_record)
        self.assertEqual(live_status, "resolved")
        self.assertIsNotNone(live_match)
        self.assertEqual(live_match["player_id"], 116757)
        self.assertEqual(live_method, "p2446_transfermarkt_id")

        subotic_ap = next(p for p in self.all_players if p.get("player_id") == 40995)
        with open(os.path.join(PROJECT_ROOT, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)
        subotic_hc = hc["Neven Subotic"]
        self.assertEqual(subotic_ap["Nationality"], "Serbia")
        self.assertEqual(subotic_hc["nationality"], "Serbia")

    def test_league_membership_index_and_homonym_disambiguation(self):
        """LEAGUES and data/league_membership_index.json exclude bare homonyms and false players while retaining valid SA1/MLS1 stars."""
        from build_this_and_that_datasets import LEAGUE_MEMBERSHIP_INDEX_PATH

        self.assertTrue(
            os.path.exists(LEAGUE_MEMBERSHIP_INDEX_PATH),
            "data/league_membership_index.json must exist",
        )
        with open(LEAGUE_MEMBERSHIP_INDEX_PATH, encoding="utf-8") as f:
            index_data = json.load(f)
        comps = index_data.get("competitions", {})
        self.assertIn("SA1", comps)
        self.assertIn("MLS1", comps)
        self.assertIn(18487, comps["SA1"]["club_ids"])
        self.assertIn(8023, comps["SA1"]["club_ids"])
        self.assertIn(69261, comps["MLS1"]["club_ids"])
        # Non-Saudi / non-MLS homonym club IDs must never appear in SA1/MLS1
        for bad_sa_cid in (15541, 3612, 7, 6297, 3963, 13505):
            self.assertNotIn(bad_sa_cid, comps["SA1"]["club_ids"])
        for bad_mls_cid in (42814, 9713):
            self.assertNotIn(bad_mls_cid, comps["MLS1"]["club_ids"])

        # Bare homonym club keys must be absent from LEAGUES
        sa_clubs = set(LEAGUES["Saudi Pro League"]["clubs"])
        mls_clubs = set(LEAGUES["MLS"]["clubs"])
        self.assertNotIn("Al-Ahli", sa_clubs)
        self.assertNotIn("Al-Ittihad", sa_clubs)
        self.assertIn("Al-Ahli Saudi", sa_clubs)
        self.assertIn("Al-Ittihad Jeddah", sa_clubs)
        self.assertNotIn("Miami", mls_clubs)
        self.assertIn("Inter Miami", mls_clubs)

        # Verify false homonym players are excluded from all 8 previously contaminated daily puzzles
        rows_by_day = {int(r["game_day"]): r for r in self.rows}
        expected_exclusions = {
            18: {"Fabio Cannavaro", "Olivier Kapo"},
            27: {"Ricardo Quaresma"},
            45: {"Julian Draxler", "Kaba Diawara"},
            117: {"Hussein Yasser"},
            161: {"Fabio Cannavaro"},
            202: {"Matuzalém"},
            245: {"Ewerthon"},
            347: {"Kaba Diawara"},
        }
        for day, forbidden_players in expected_exclusions.items():
            answers = set(json.loads(rows_by_day[day]["answer_names"]))
            self.assertGreaterEqual(len(answers), MIN_ANSWERS, f"Day {day} below MIN_ANSWERS")
            self.assertLessEqual(len(answers), MAX_ANSWERS, f"Day {day} above MAX_ANSWERS")
            for bad_player in forbidden_players:
                self.assertNotIn(
                    bad_player,
                    answers,
                    f"False homonym player '{bad_player}' must be excluded from Day {day}",
                )

        # Verify valid Saudi Pro League and MLS players remain included
        self.assertIn("Merih Demiral", json.loads(rows_by_day[18]["answer_names"]))
        self.assertIn("N'Golo Kanté", json.loads(rows_by_day[27]["answer_names"]))
        self.assertIn("Edouard Mendy", json.loads(rows_by_day[27]["answer_names"]))
        self.assertIn("Neymar", json.loads(rows_by_day[45]["answer_names"]))
        self.assertIn("Danilo Pereira", json.loads(rows_by_day[45]["answer_names"]))
        self.assertIn("Moussa Diaby", json.loads(rows_by_day[45]["answer_names"]))
        self.assertIn("Gonzalo Higuaín", json.loads(rows_by_day[202]["answer_names"]))
        self.assertIn("Ashley Cole", self.engine.get_league_members("Chelsea", "MLS"))

        # Verify all_clubs.json unification and daily_player_chain_games.csv normalization
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        ahli_18487 = [c for c in all_clubs if c.get("club_id") == 18487]
        self.assertEqual(len(ahli_18487), 1)
        self.assertEqual(ahli_18487[0]["name"], "Al-Ahli Saudi")
        self.assertFalse(any(c.get("club_id") == "custom:club:al-ahli-saudi" for c in all_clubs))
        self.assertFalse(any(c.get("name") == "Al-Ahli" for c in all_clubs))

        import re

        with open(
            os.path.join(PROJECT_ROOT, "daily_player_chain_games.csv"), encoding="utf-8"
        ) as f:
            pc_text = f.read()
        self.assertEqual(
            re.findall(r"Al-Ahli(?! \(| Saudi)", pc_text),
            [],
            "daily_player_chain_games.csv must contain zero bare 'Al-Ahli' references",
        )

    def test_verifier_rejects_bare_homonym_club_key_and_false_league_answer(self):
        """PuzzleVerifier logs an ERROR when LEAGUES contains a bare homonym key or a false league answer is present."""
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._tat_engine = self.engine

        # 1. Synthetic bare homonym club key in LEAGUES
        poisoned_leagues = dict(LEAGUES)
        poisoned_sa = dict(LEAGUES["Saudi Pro League"])
        poisoned_sa["clubs"] = list(poisoned_sa["clubs"]) + ["Al-Ahli"]
        poisoned_leagues["Saudi Pro League"] = poisoned_sa

        with patch("build_this_and_that_datasets.LEAGUES", poisoned_leagues):
            pool = verifier._compute_expected_this_and_that_pool(
                "Played for Paris Saint-Germain",
                "Played in the Saudi Pro League",
                puzzle_num=45,
            )
        self.assertIsNone(pool)
        homonym_errors = [
            i
            for i in verifier.issues
            if i["severity"] == "ERROR" and "homonym" in i["message"].lower()
        ]
        self.assertTrue(
            homonym_errors,
            "Verifier must report an ERROR when LEAGUES contains bare 'Al-Ahli'",
        )

        # 2. Synthetic false league answer (Julian Draxler, player_id=85148, Al-Ahli Doha)
        verifier2 = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier2._tat_engine = self.engine
        fake_game_data = {
            "category": "club_league",
            "statement_a": "Played for Paris Saint-Germain",
            "statement_b": "Played in the Saudi Pro League",
            "answer_names": [
                "Neymar",
                "Kingsley Coman",
                "Moussa Diaby",
                "Georginio Wijnaldum",
                "Julian Draxler",
            ],
            "valid_player_ids": [68290, 243714, 395516, 49499, 85148],
            "answer_details": [],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_this_and_that",
            return_value=(fake_game_data, None),
        ):
            verifier2.audit_this_and_that(45)
        unverified_errors = [
            i
            for i in verifier2.issues
            if i["severity"] == "ERROR" and "Julian Draxler" in i["message"]
        ]
        self.assertTrue(
            unverified_errors,
            "Verifier must report an ERROR when false league answer Julian Draxler (85148) is injected",
        )

    def test_backfilled_14_orphaned_legends_have_clubs_in_historical_careers_and_career_db(self):
        """All 14 backfilled custom:player:* honours legends have verified clubs in historical_careers.json and .player_career_db.pkl."""
        from scripts.nationality_utils import get_canonical_nationalities

        expected_legends = {
            "Alfredo Di Stéfano": (
                "custom:player:alfredo-di-stefano-argentina-attack",
                "Q164546",
                "Real Madrid",
            ),
            "Bobby Charlton": (
                "custom:player:bobby-charlton-england-midfield",
                "Q171583",
                "Manchester United",
            ),
            "Daniel Van Buyten": (
                "custom:player:daniel-van-buyten-belgium-defender",
                "Q44309",
                "Bayern Munich",
            ),
            "Felix": (
                "custom:player:felix-brazil-defender",
                "Q372058",
                "Fluminense",
            ),
            "Ferenc Puskás": (
                "custom:player:ferenc-puskas-hungary-attack",
                "Q482931",
                "Real Madrid",
            ),
            "Florent Malouda": (
                "custom:player:florent-malouda-france-attack",
                "Q1913",
                "Chelsea",
            ),
            "Garrincha": (
                "custom:player:garrincha-brazil-attack",
                "Q180642",
                "Botafogo",
            ),
            "George Best": (
                "custom:player:george-best-northern-ireland-attack",
                "Q164521",
                "Manchester United",
            ),
            "Joan Capdevila": (
                "custom:player:joan-capdevila-spain-defender",
                "Q188793",
                "Villarreal",
            ),
            "John O'Shea": (
                "custom:player:john-o-shea-ireland-defender",
                "Q306351",
                "Manchester United",
            ),
            "John Robertson": (
                "custom:player:john-robertson-scotland-attack",
                "Q579743",
                "Nottingham Forest",
            ),
            "Lev Yashin": (
                "custom:player:lev-yashin-russia-goalkeeper",
                "Q167828",
                "Dynamo Moscow",
            ),
            "McDonald Mariga": (
                "custom:player:mcdonald-mariga-kenya-defender",
                "Q313893",
                "Inter",
            ),
            "Tom Starke": (
                "custom:player:tom-starke-germany-goalkeeper",
                "Q312115",
                "Bayern Munich",
            ),
        }

        with open(os.path.join(PROJECT_ROOT, "historical_careers.json"), encoding="utf-8") as f:
            hc = json.load(f)

        country_tokens = get_canonical_nationalities()
        for name, (expected_pid, expected_qid, anchor_club) in expected_legends.items():
            self.assertIn(name, hc, f"{name} missing from historical_careers.json")
            rec = hc[name]
            self.assertEqual(rec.get("player_id"), expected_pid)
            self.assertEqual(rec.get("wikidata_qid"), expected_qid)
            self.assertGreater(len(rec.get("clubs", [])), 0, f"{name} has empty clubs list")

            db_clubs = {
                c
                for c in self.engine.entity_clubs.get(expected_pid, set())
                if c not in country_tokens
            }
            self.assertGreater(
                len(db_clubs), 0, f"{name} ({expected_pid}) has 0 clubs in .player_career_db.pkl"
            )
            self.assertIn(
                anchor_club,
                db_clubs,
                f"{name} ({expected_pid}) missing anchor club '{anchor_club}' in entity_clubs",
            )
            self.assertIn(
                expected_pid,
                self.engine.club_to_entities.get(anchor_club, set()),
                f"{name} ({expected_pid}) missing from club_to_entities['{anchor_club}']",
            )

        # Zero entries across the entire honours registry may have 0 club records
        for hid, h_obj in self.honours_by_id.items():
            for entry in h_obj.get("entries", []):
                epid = entry.get("player_id")
                raw = self.engine.entity_clubs.get(epid) or self.engine.entity_clubs.get(
                    str(epid), set()
                )
                senior_clubs = {c for c in raw if c not in country_tokens}
                self.assertGreater(
                    len(senior_clubs),
                    0,
                    f"data/honours_registry.json ({hid}): {entry.get('canonical_name')} ({epid}) has 0 club records",
                )

    def test_real_madrid_ballon_dor_pool_includes_alfredo_di_stefano_in_daily_and_league_pack(self):
        """Day 216 and la-liga-tat-49 both accept 11 Real Madrid Ballon d'Or winners including Alfredo Di Stéfano and Raymond Kopa."""
        self.assertEqual(TROPHY_CLUB_MAX_ANSWERS, 11)
        self.assertEqual(MAX_ANSWERS, 9)

        rm_bd_pool = self.engine.get_trophy_club_members("ballon_dor", "Real Madrid")
        self.assertEqual(len(rm_bd_pool), 11)
        self.assertIn("Alfredo Di Stéfano", rm_bd_pool)
        self.assertIn("Raymond Kopa", rm_bd_pool)
        valid, sorted_names = self.engine._validate_pool(rm_bd_pool, category="trophy_club")
        self.assertTrue(valid)
        self.assertEqual(len(sorted_names), 11)

        di_stefano_id = "custom:player:alfredo-di-stefano-argentina-attack"
        kopa_id = "custom:player:raymond-kopa-france-midfield"
        day216 = next(r for r in self.rows if int(r["game_day"]) == 216)
        self.assertEqual(day216["statement_a"], "Won the Ballon d'Or")
        self.assertEqual(day216["statement_b"], "Played for Real Madrid")
        self.assertEqual(int(day216["total_answers"]), 11)
        day216_answers = json.loads(day216["answer_names"])
        day216_pids = json.loads(day216["valid_player_ids"])
        self.assertEqual(len(day216_answers), 11)
        self.assertIn("Alfredo Di Stéfano", day216_answers)
        self.assertIn("Raymond Kopa", day216_answers)
        self.assertIn(di_stefano_id, day216_pids)
        self.assertIn(kopa_id, day216_pids)

        la_dir = os.path.join(PROJECT_ROOT, "games", "league-packs", "la-liga", "this_and_that")
        la_liga_rm = None
        for fname in sorted(os.listdir(la_dir)):
            if not (fname.startswith("c") and fname.endswith(".json")):
                continue
            with open(os.path.join(la_dir, fname), encoding="utf-8") as f:
                chunk_payload = json.load(f)
            puzzles = (
                chunk_payload
                if isinstance(chunk_payload, list)
                else chunk_payload.get("puzzles", [])
            )
            la_liga_rm = next(
                (
                    p
                    for p in puzzles
                    if (p.get("data") or {}).get("statement_a") == "Won the Ballon d'Or"
                    and (p.get("data") or {}).get("statement_b") == "Played for Real Madrid"
                ),
                None,
            )
            if la_liga_rm is not None:
                break
        self.assertIsNotNone(
            la_liga_rm,
            "Expected Real Madrid Ballon d'Or puzzle in games/league-packs/la-liga/this_and_that",
        )
        la_data = la_liga_rm["data"]
        self.assertEqual(la_data["total_answers"], 11)
        self.assertIn("Alfredo Di Stéfano", la_data["answer_names"])
        self.assertIn("Raymond Kopa", la_data["answer_names"])
        self.assertIn(di_stefano_id, la_data["valid_player_ids"])
        self.assertIn(kopa_id, la_data["valid_player_ids"])

    def test_verifier_flags_zero_club_honours_entry_as_tier1_error(self):
        """PuzzleVerifier.audit_master_entities reports a Tier 1 ERROR when an honours entry has 0 club records."""
        import tempfile

        with tempfile.TemporaryDirectory() as tmpdir:
            hr_path = os.path.join(tmpdir, "honours_registry.json")
            synthetic_registry = {
                "schema_version": 1,
                "coverage_window": "1990–2026 (plus historic Ballon d'Or legends 1956–2025)",
                "honours": [
                    {
                        "id": "ucl_winner",
                        "players": ["Ghost Legend"],
                        "entries": [
                            {
                                "canonical_name": "Ghost Legend",
                                "player_id": "custom:player:ghost-legend-spain-attack",
                                "wikidata_qid": "Q99999999",
                                "match_method": "custom_legend",
                            }
                        ],
                    }
                ],
            }
            with open(hr_path, "w", encoding="utf-8") as f:
                json.dump(synthetic_registry, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.all_players = [
                {
                    "player_id": "custom:player:ghost-legend-spain-attack",
                    "Name": "Ghost Legend",
                    "Nationality": "Spain",
                    "Position": "Attack",
                    "MarketValue": 0,
                }
            ]
            verifier.all_clubs = []
            verifier._honours_registry_path = hr_path
            verifier._career_db_entities_cache = ({}, {}, {})
            verifier.audit_master_entities()

            orphan_errors = [
                i
                for i in verifier.issues
                if i["severity"] == "ERROR"
                and i["game_id"] == "master_entities"
                and "Ghost Legend" in i["message"]
                and "0 club records" in i["message"]
            ]
            self.assertEqual(
                len(orphan_errors),
                1,
                f"Expected 1 zero-club honours ERROR for Ghost Legend, got: {verifier.issues}",
            )

    def test_pre_2012_legends_and_club_catalog_parity_in_league_membership_index(self):
        """data/league_membership_index.json has 100% club/player catalog parity and includes pre-2012 legends."""
        from build_this_and_that_datasets import LEAGUE_MEMBERSHIP_INDEX_PATH

        with open(LEAGUE_MEMBERSHIP_INDEX_PATH, encoding="utf-8") as f:
            comps = json.load(f)["competitions"]
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)

        numeric_club_ids = {
            c["club_id"]
            for c in all_clubs
            if isinstance(c.get("club_id"), int) and not isinstance(c.get("club_id"), bool)
        }
        numeric_player_ids = {
            int(p["player_id"])
            for p in self.all_players
            if (isinstance(p.get("player_id"), int) and not isinstance(p.get("player_id"), bool))
            or (isinstance(p.get("player_id"), str) and p["player_id"].isdigit())
        }

        for comp_id, info in comps.items():
            missing_clubs = [cid for cid in info["club_ids"] if cid not in numeric_club_ids]
            self.assertEqual(
                missing_clubs,
                [],
                f"{comp_id} has club_id(s) missing from all_clubs.json: {missing_clubs}",
            )
            missing_players = [pid for pid in info["player_ids"] if pid not in numeric_player_ids]
            self.assertEqual(
                missing_players,
                [],
                f"{comp_id} has player_id(s) missing from all_players.json: {missing_players[:10]}",
            )

        expected_legends = {
            3207: ("Thierry Henry", {"GB1", "ES1", "FR1", "IT1", "MLS1"}),
            3139: ("David Beckham", {"GB1", "ES1", "IT1", "FR1", "MLS1"}),
            3455: ("Zlatan Ibrahimovic", {"ES1", "GB1", "IT1", "FR1", "MLS1"}),
            18922: ("Karim Benzema", {"FR1", "ES1", "SA1"}),
            3373: ("Ronaldinho", {"FR1", "ES1", "IT1"}),
            3140: ("Ronaldo", {"ES1", "IT1"}),
        }
        for pid, (name, expected_comps) in expected_legends.items():
            for comp_id in expected_comps:
                self.assertIn(
                    pid,
                    comps[comp_id]["player_ids"],
                    f"{name} (pid={pid}) must be present in {comp_id}",
                )

    def test_build_league_membership_index_relegated_club_and_homonym_guards(self):
        """build_league_membership_index unions pre-2012 legends while blocking relegated clubs, youth teams, and bare homonyms."""
        import tempfile

        from scripts.build_league_membership_index import build_league_membership_index

        with tempfile.TemporaryDirectory() as tmpdir:
            dc_dir = os.path.join(tmpdir, "dc")
            salimt_dir = os.path.join(tmpdir, "salimt")
            os.makedirs(os.path.join(salimt_dir, "transfer_history"), exist_ok=True)
            os.makedirs(dc_dir, exist_ok=True)
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)

            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"player_id": 3111, "Name": "Zinedine Zidane"},
                        {"player_id": 999001, "Name": "Lower Div Player"},
                        {"player_id": 999002, "Name": "Serie B Juve Player"},
                        {"player_id": 999003, "Name": "Youth Homonym Player"},
                    ],
                    f,
                )
            with open(os.path.join(tmpdir, "all_clubs.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"club_id": 11, "name": "Arsenal", "market_value": 100},
                        {"club_id": 40, "name": "G. Bordeaux", "market_value": 100},
                        {"club_id": 418, "name": "Real Madrid", "market_value": 100},
                        {"club_id": 506, "name": "Juventus", "market_value": 100},
                        {"club_id": 23826, "name": "Leipzig", "market_value": 100},
                    ],
                    f,
                )
            with open(os.path.join(tmpdir, "historical_careers.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "Youth Homonym Player": {
                            "player_id": 999003,
                            "clubs": ["Arsenal U21", "Real Madrid Castilla", "Real", "Al-Ahli"],
                        }
                    },
                    f,
                )
            with open(
                os.path.join(tmpdir, "data", "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump({"version": 1, "profiles": {}}, f)

            with open(os.path.join(dc_dir, "clubs.csv"), "w", encoding="utf-8", newline="") as f:
                f.write("club_id,name,domestic_competition_id\n")
                f.write("11,Arsenal,GB1\n")
                f.write("40,G. Bordeaux,FR1\n")
                f.write("418,Real Madrid,ES1\n")
                f.write("506,Juventus,IT1\n")
                f.write("23826,RB Leipzig,L1\n")

            with open(
                os.path.join(dc_dir, "appearances.csv"), "w", encoding="utf-8", newline=""
            ) as f:
                f.write("competition_id,player_id,player_club_id\n")

            with open(
                os.path.join(dc_dir, "transfers.csv"), "w", encoding="utf-8", newline=""
            ) as f:
                f.write("player_id,transfer_date,transfer_season,from_club_id,to_club_id\n")
                # RB Leipzig in 09/10 (lower division) -> must NOT grant L1 credit
                f.write("999001,2009-07-01,09/10,1,23826\n")
                # Juventus in 06/07 (Serie B) -> must NOT grant IT1 credit
                f.write("999002,2006-07-01,06/07,1,506\n")

            with open(
                os.path.join(salimt_dir, "transfer_history", "transfer_history.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                f.write("player_id,season_name,transfer_date,from_team_id,to_team_id\n")
                f.write("3111,96/97,1996-07-01,40,506\n")
                f.write("3111,01/02,2001-07-01,506,418\n")

            idx = build_league_membership_index(
                root_dir=tmpdir, dc_path=dc_dir, salimt_path=salimt_dir
            )
            comps = idx["competitions"]
            self.assertIn(3111, comps["FR1"]["player_ids"])
            self.assertIn(3111, comps["IT1"]["player_ids"])
            self.assertIn(3111, comps["ES1"]["player_ids"])
            self.assertNotIn(999001, comps["L1"]["player_ids"])
            self.assertNotIn(999002, comps["IT1"]["player_ids"])
            self.assertNotIn(999003, comps["GB1"]["player_ids"])
            self.assertNotIn(999003, comps["ES1"]["player_ids"])


if __name__ == "__main__":
    unittest.main()
