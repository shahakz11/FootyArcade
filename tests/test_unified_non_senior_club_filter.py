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
            "Boavista Y19",
            "Sintrense Y19",
            "Farense Y15",
            "Amora Y17",
            "Club J19",
            "Buriram Utd.U21",
            "Ross Cou.U18",
            "Aetos Skydr.U19",
            "DJK Ingols.Jgd",
            "Ph. Union Acad",
            "Acad. Quintana",
            "RB Juniors",
            "Altach Juniors",
            "BSV Juniors",
            "SZ Juniors",
            "Juniors OÖ",
            "LASK Juniors OÖ",
            "Atl. Malagueño",
            "A. Malagueño",
            "Malagueño",
            "FUS Espoirs",
            "Amateur (JP)",
            "Amateur (SK)",
            "Military",
            "military",
            "Football School",
            "Sports School",
            "Transnet School of Excellence",
        ]
        for club in non_senior_samples:
            self.assertTrue(
                is_youth_or_reserve_club_name(club),
                f"Expected non-senior club {club!r} to be flagged",
            )

    def test_womens_and_national_team_country_helpers(self):
        from scripts.alias_utils import is_national_team_country_name, is_womens_club_name

        for w_club in ("Langney WFC", "WFC", "Arsenal Women", "FC Barcelona Femení"):
            self.assertTrue(
                is_womens_club_name(w_club),
                f"Expected women's club {w_club!r} to be flagged",
            )

        for country in ("San Marino", "Albania", "México", "Panamá", "Türkiye", "Portugal"):
            self.assertTrue(
                is_national_team_country_name(country),
                f"Expected bare country name {country!r} to be flagged",
            )

        for allowed in ("Monaco", "AS Monaco", "Austria/VSV", "Real Madrid", "Boca Juniors"):
            self.assertFalse(
                is_national_team_country_name(allowed),
                f"Club name {allowed!r} must NOT be flagged as a bare country name",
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
            "Hamilton Acad",
            "Hamilton Academical",
            "Boca Juniors",
            "Atlético Boca Juniors",
            "Beith Juniors",
            "Dyce Juniors",
            "Hartley Juniors",
            "Juniors Shpytky",
            "Union Military",
            "Monaco",
            "AS Monaco",
            "Austria/VSV",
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
        import sys

        csv.field_size_limit(sys.maxsize)
        from scripts.alias_utils import (
            canonical_club_name,
            is_national_team_country_name,
            is_womens_club_name,
            is_youth_or_reserve_club_name,
        )

        # 1. .player_career_db.pkl has 0 youth/reserve/school/women's clubs (while keeping country keys)
        pkl_path = os.path.join(PROJECT_ROOT, ".player_career_db.pkl")
        with open(pkl_path, "rb") as f:
            _p_clubs, _meta, club_to_entities, _entity_name, _entity_clubs = pickle.load(f)
        non_senior_in_cdb = [
            k
            for k, v in club_to_entities.items()
            if isinstance(k, str)
            and v
            and (is_youth_or_reserve_club_name(k) or is_womens_club_name(k))
        ]
        self.assertEqual(
            non_senior_in_cdb,
            [],
            f"Found non-senior/women's clubs in .player_career_db.pkl: {non_senior_in_cdb[:10]}",
        )
        # Intentional national-team country keys must remain present in .player_career_db.pkl
        for country_key in ("United States", "France", "Brazil"):
            self.assertTrue(
                club_to_entities.get(country_key),
                f"Expected intentional national-team key {country_key!r} in .player_career_db.pkl",
            )

        # 2. all_clubs.json has 0 youth/reserve/school, 0 women's, 0 bare country names, and 0 duplicate canonical groups
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as f:
            all_clubs = json.load(f)
        non_senior_in_ac = [
            c.get("name")
            for c in all_clubs
            if isinstance(c, dict)
            and (
                is_youth_or_reserve_club_name(c.get("name", ""))
                or is_womens_club_name(c.get("name", ""))
                or is_national_team_country_name(c.get("name", ""))
            )
        ]
        self.assertEqual(
            non_senior_in_ac,
            [],
            f"Found non-senior/women's/country entries in all_clubs.json: {non_senior_in_ac[:10]}",
        )

        # 2b. daily_player_chain_games.csv has 0 youth/reserve/women's club constraints
        bad_chain_clubs = []
        with open(
            os.path.join(PROJECT_ROOT, "daily_player_chain_games.csv"),
            encoding="utf-8",
            newline="",
        ) as f:
            for row in csv.DictReader(f):
                club_val = row.get("club", "")
                if is_youth_or_reserve_club_name(club_val) or is_womens_club_name(club_val):
                    bad_chain_clubs.append((row.get("game_day"), club_val))
                for active_c in json.loads(row.get("active_clubs") or "[]"):
                    if is_youth_or_reserve_club_name(active_c) or is_womens_club_name(active_c):
                        bad_chain_clubs.append((row.get("game_day"), active_c))
        self.assertEqual(
            bad_chain_clubs,
            [],
            f"Found non-senior clubs in daily_player_chain_games.csv: {bad_chain_clubs[:10]}",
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
            {"club_id": "custom:club:langney-wfc", "name": "Langney WFC", "market_value": 0},
            {"club_id": "custom:club:san-marino", "name": "San Marino", "market_value": 0},
            {"club_id": 162, "name": "AS Monaco", "market_value": 450000000},
            {"club_id": "custom:club:austria-vsv", "name": "Austria/VSV", "market_value": 0},
        ]
        verifier.issues = []

        with tempfile.TemporaryDirectory() as tmpdir:
            fake_pkl = os.path.join(tmpdir, ".player_career_db.pkl")
            with open(fake_pkl, "wb") as f:
                pickle.dump(
                    (
                        {},
                        {},
                        {
                            "Real Madrid": {1},
                            "Pachuca Jgd": {2},
                            "Langney WFC": {3},
                            "United States": {1},
                        },
                        {1: "A", 2: "B", 3: "C"},
                        {
                            1: {"Real Madrid", "United States"},
                            2: {"Pachuca Jgd"},
                            3: {"Langney WFC"},
                        },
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
            any("women's club name 'Langney WFC'" in m for m in messages),
            f"Expected women's club error in {messages}",
        )
        self.assertTrue(
            any("bare national-team country name 'San Marino'" in m for m in messages),
            f"Expected bare country name error in {messages}",
        )
        self.assertFalse(
            any("AS Monaco" in m or "Austria/VSV" in m for m in messages),
            f"AS Monaco and Austria/VSV must not trigger errors: {messages}",
        )
        self.assertTrue(
            any("duplicate canonical club 'Lyon'" in m for m in messages),
            f"Expected duplicate canonical club error in {messages}",
        )
        self.assertTrue(
            any(
                ".player_career_db.pkl contains 2 youth, reserve, academy, school, or women's club(s)"
                in m
                for m in messages
            ),
            f"Expected career DB non-senior/women's club error in {messages}",
        )


if __name__ == "__main__":
    unittest.main()
