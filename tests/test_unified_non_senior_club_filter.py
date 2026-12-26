import csv
import json
import os
import pickle
import tempfile
import unittest
from collections import defaultdict

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestUnifiedNonSeniorClubFilter(unittest.TestCase):
    def test_unified_is_youth_or_reserve_club_name_flags_academy_school_and_reserve_squads(self):
        from scripts.alias_utils import is_youth_or_reserve_club_name

        non_senior_samples = [
            "RM Castilla",
            "Castilla",
            "River Plate II",
            "Stade Reims B",
            "Newell's II",
            "U'haching U19",
            "Sporting U19",
            "SSC Napoli Yout",
            "Chivas Jgd",
            "Pachuca Jgd",
            "Cruz Azul Jgd",
            "Air Bel Jgd",
            "Southampton Aca",
            "Birmingham Aca",
            "Boin HS",
            "Maebashi Ik. HS",
            "Joongdong MS",
            "High School (J)",
            "Korea University",
            "Abuja College",
            "School Team",
            "Meiji Uni",
            "Yonsei Univ",
            "Juve Stabia Y",
            "Paris FC U19",
            "Paris FC U17",
            "Paris FC Yth.",
            "Rennes Jugend",
            "Viterbese Y.",
        ]
        for club in non_senior_samples:
            self.assertTrue(
                is_youth_or_reserve_club_name(club),
                f"Expected non-senior club {club!r} to be flagged",
            )

    def test_senior_club_allowlist_and_false_positive_guards(self):
        from scripts.alias_utils import is_youth_or_reserve_club_name

        senior_samples = [
            "Willem II",
            "Athletic Club",
            "Paris FC",
            "Club Brugge",
            "Toronto FC",
            "B SAD",
            "Shakhtar D.",
            "Metalurg D",
            "B. Jerusalem",
            "B.93",
            "B. Podgorica",
            "B. Banja Luka",
            "R. B. Linense",
            "Univ. Craiova",
            "Uni. Católica",
            "HS Kromeriz",
            "Real Madrid",
            "River Plate",
            "Stade Reims",
            "Newell's",
            "Juve Stabia",
        ]
        for club in senior_samples:
            self.assertFalse(
                is_youth_or_reserve_club_name(club),
                f"Senior club {club!r} must NOT be flagged as youth/reserve",
            )

    def test_canonical_club_name_rejects_youth_and_preserves_senior_clubs(self):
        from scripts.alias_utils import CLUB_SUFFIX_RE, canonical_club_name
        from scripts.player_scores_utils import CLUB_SUFFIX_PATTERN
        from scripts.transfermarkt_club_aliases import (
            TRANSFER_DATASET_DEFAULT_ALIASES,
            strip_club_affixes,
        )

        for youth in (
            "RM Castilla",
            "Castilla",
            "River Plate II",
            "Stade Reims B",
            "Newell's II",
            "U'haching U19",
            "Sporting U19",
            "Bayern Munich II",
            "Paris FC U19",
            "Southampton Aca",
            "Korea University",
        ):
            self.assertEqual(
                canonical_club_name(youth),
                "",
                f"Expected canonical_club_name({youth!r}) == ''",
            )

        for senior in (
            "Paris FC",
            "Athletic Club",
            "Club Brugge",
            "Toronto FC",
            "Willem II",
            "B SAD",
        ):
            self.assertEqual(
                canonical_club_name(senior),
                senior,
                f"Expected canonical_club_name({senior!r}) == {senior!r}",
            )

        for senior in ("Paris FC", "Athletic Club", "Club Brugge", "Toronto FC"):
            self.assertEqual(strip_club_affixes(senior), senior)

        # Youth tokens must no longer be stripped by CLUB_SUFFIX_RE or CLUB_SUFFIX_PATTERN
        self.assertEqual(CLUB_SUFFIX_RE.sub("", "Sporting U19").strip(), "Sporting U19")
        self.assertEqual(CLUB_SUFFIX_PATTERN.sub("", "Sporting U19").strip(), "Sporting U19")
        self.assertEqual(CLUB_SUFFIX_RE.sub("", "RM Castilla").strip(), "RM Castilla")
        self.assertEqual(CLUB_SUFFIX_PATTERN.sub("", "RM Castilla").strip(), "RM Castilla")

        # Explicit youth-to-senior aliases must be removed
        for bad_alias in (
            "Paris FC U19",
            "Paris FC U17",
            "Paris FC Yth.",
            "Paris FC B",
            "Real Sociedad B",
        ):
            self.assertNotIn(bad_alias, TRANSFER_DATASET_DEFAULT_ALIASES)

    def test_live_data_cleanliness_career_db_all_clubs_summary_and_anyone_but(self):
        from scripts.alias_utils import canonical_club_name, is_youth_or_reserve_club_name

        # 1. .player_career_db.pkl has 0 youth/reserve/school clubs
        pkl_path = os.path.join(PROJECT_ROOT, ".player_career_db.pkl")
        with open(pkl_path, "rb") as f:
            _p_clubs, _meta, club_to_entities, _entity_name, _entity_clubs = pickle.load(f)
        youth_in_cdb = [
            k
            for k, v in club_to_entities.items()
            if isinstance(k, str) and v and is_youth_or_reserve_club_name(k)
        ]
        self.assertEqual(
            youth_in_cdb, [], f"Found youth clubs in .player_career_db.pkl: {youth_in_cdb[:10]}"
        )

        # 2. all_clubs.json has 0 youth/reserve/school clubs and 0 duplicate canonical groups
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        youth_in_ac = [
            c.get("name")
            for c in all_clubs
            if isinstance(c, dict) and is_youth_or_reserve_club_name(c.get("name", ""))
        ]
        self.assertEqual(
            youth_in_ac, [], f"Found youth clubs in all_clubs.json: {youth_in_ac[:10]}"
        )

        by_canon = defaultdict(list)
        for c in all_clubs:
            if isinstance(c, dict):
                cn = canonical_club_name(c.get("name", ""))
                if cn:
                    by_canon[cn].append(c.get("club_id"))
        dup_canon = {k: v for k, v in by_canon.items() if len(v) > 1}
        self.assertEqual(dup_canon, {}, f"Found duplicate canonical club groups: {dup_canon}")

        # 3. Marcin Bulka no longer lists Chelsea in player_career_stats_summary.json
        with open(
            os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json"),
            encoding="utf-8",
        ) as f:
            summary = json.load(f)
        bulka = summary["profiles"]["465955"]
        self.assertNotIn("Chelsea", bulka["club"]["clubs"])
        self.assertIn("Paris Saint-Germain", bulka["club"]["clubs"])

        # 4. Marcin Bulka no longer appears in daily_anyone_but_games.csv Day 7 Table 2
        with open(
            os.path.join(PROJECT_ROOT, "daily_anyone_but_games.csv"),
            encoding="utf-8",
            newline="",
        ) as f:
            found_day7_t2 = False
            for row in csv.DictReader(f):
                if row.get("game_day") == "7" and row.get("table_number") == "2":
                    found_day7_t2 = True
                    answers = json.loads(row["answers"])
                    ids = json.loads(row["answer_player_ids"])
                    self.assertNotIn("Marcin Bulka", answers)
                    self.assertNotIn(465955, ids)
            self.assertTrue(found_day7_t2)

    def test_tier1_verifier_blocks_youth_clubs_and_duplicate_canonical_groups(self):
        from scripts.verify_daily_puzzles import PuzzleVerifier

        verifier = PuzzleVerifier()
        verifier.all_players = []
        verifier.all_clubs = [
            {"club_id": 418, "name": "Real Madrid", "market_value": 1000000000},
            {"club_id": "custom:club:rm-castilla", "name": "RM Castilla", "market_value": 5000000},
            {"club_id": 1041, "name": "Lyon", "market_value": 400000000},
            {"club_id": "custom:club:ol-lyon", "name": "Ol. Lyon", "market_value": 0},
        ]
        verifier.issues = []

        with tempfile.TemporaryDirectory() as tmpdir:
            fake_pkl = os.path.join(tmpdir, ".player_career_db.pkl")
            with open(fake_pkl, "wb") as f:
                pickle.dump(
                    (
                        {},
                        {},
                        {"Real Madrid": {1}, "Pachuca Jgd": {2}},
                        {1: "A", 2: "B"},
                        {1: {"Real Madrid"}, 2: {"Pachuca Jgd"}},
                    ),
                    f,
                )
            verifier._career_db_path = fake_pkl
            verifier.audit_master_entities()

        messages = [iss["message"] for iss in verifier.issues if iss["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "youth, reserve, academy, or school club name 'RM Castilla'" in m for m in messages
            ),
            f"Expected youth club error in {messages}",
        )
        self.assertTrue(
            any("duplicate canonical club 'Lyon'" in m for m in messages),
            f"Expected duplicate canonical club error in {messages}",
        )
        self.assertTrue(
            any(
                ".player_career_db.pkl contains 1 youth, reserve, academy, or school club(s)" in m
                for m in messages
            ),
            f"Expected career DB youth club error in {messages}",
        )


if __name__ == "__main__":
    unittest.main()
