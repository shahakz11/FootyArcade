"""
tests/test_nationality_taxonomy.py

Verifies the shared nationality taxonomy registry (data/nationality_taxonomy.json),
Python normalizer (scripts/nationality_utils.py), build-time verification in
scripts/verify_daily_puzzles.py, and dataset integrity acceptance criteria.
"""

import csv
import glob
import json
import os
import sys
import unittest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts.nationality_utils import (
    load_nationality_taxonomy,
    normalize_nationality,
    get_demonym,
    get_nation_from_demonym,
    get_flag_emoji,
    is_known_nationality,
)
from scripts.verify_daily_puzzles import verify_nationality_taxonomy


class TestNationalityTaxonomy(unittest.TestCase):
    def test_taxonomy_schema_and_home_nations(self):
        tax = load_nationality_taxonomy(ROOT_DIR)
        nations = tax.get("nations", [])
        self.assertGreaterEqual(len(nations), 200)

        by_name = {n["canonical_name"]: n for n in nations}
        for required_home in ("England", "Scotland", "Wales", "Northern Ireland", "Kosovo"):
            self.assertIn(required_home, by_name)
            entry = by_name[required_home]
            for field in (
                "iso_code",
                "fifa_code",
                "canonical_name",
                "demonym",
                "flag_emoji",
                "aliases",
            ):
                self.assertIn(field, entry)
            self.assertNotEqual(entry["flag_emoji"], "🌐")

    def test_normalize_split_pairs_and_german_labels(self):
        cases = {
            "Türkiye": "Turkey",
            "Turkey": "Turkey",
            "Korea, South": "South Korea",
            "South Korea": "South Korea",
            "Cote d'Ivoire": "Ivory Coast",
            "Ivory Coast": "Ivory Coast",
            "Bosnia-Herzegovina": "Bosnia and Herzegovina",
            "Bosnia and Herzegovina": "Bosnia and Herzegovina",
            "Bosnia & Herzegovina": "Bosnia and Herzegovina",
            "Neukaledonien": "New Caledonia",
            "New Caledonia": "New Caledonia",
            "St. Vincent & Grenadinen": "St. Vincent & the Grenadines",
            "Turks- and Caicosinseln": "Turks and Caicos Islands",
        }
        for raw, expected in cases.items():
            self.assertEqual(normalize_nationality(raw), expected)
            self.assertTrue(is_known_nationality(raw))

    def test_normalize_key_sharp_s_and_invisible_chars(self):
        from scripts.nationality_utils import _normalize_key

        self.assertEqual(_normalize_key("Großbritannien"), "grossbritannien")
        self.assertEqual(_normalize_key("GROẞBRITANNIEN"), "grossbritannien")
        self.assertEqual(_normalize_key("ß"), "ss")
        self.assertEqual(_normalize_key("ẞ"), "ss")
        self.assertEqual(_normalize_key("\ufeff\u200bTürkiye\u200e"), "turkiye")
        self.assertEqual(_normalize_key("Færøerne"), "faeroerne")
        self.assertEqual(_normalize_key("FÆRØERNE"), "faeroerne")
        self.assertEqual(_normalize_key("İstanbul"), "istanbul")
        self.assertEqual(_normalize_key("Þórður & Ðorđe"), "thordur and dorde")

    def test_dual_citizenship_splitting(self):
        self.assertEqual(normalize_nationality("Türkiye  Germany"), "Turkey")
        self.assertEqual(normalize_nationality("Cote d'Ivoire / France"), "Ivory Coast")
        self.assertEqual(
            normalize_nationality("Bosnia-Herzegovina/Croatia"), "Bosnia and Herzegovina"
        )
        self.assertEqual(normalize_nationality(""), "")
        self.assertEqual(normalize_nationality(None), "")

    def test_demonyms_and_reverse_lookup(self):
        self.assertEqual(get_demonym("Türkiye"), "Turkish")
        self.assertEqual(get_demonym("Korea, South"), "South Korean")
        self.assertEqual(get_demonym("Cote d'Ivoire"), "Ivorian")
        self.assertEqual(get_demonym("Bosnia-Herzegovina"), "Bosnian")
        self.assertEqual(get_demonym("Northern Ireland"), "Northern Irish")

        self.assertEqual(get_nation_from_demonym("Turkish"), "Turkey")
        self.assertEqual(get_nation_from_demonym("South Korean"), "South Korea")
        self.assertEqual(get_nation_from_demonym("Ivorian"), "Ivory Coast")
        self.assertEqual(get_nation_from_demonym("Bosnian"), "Bosnia and Herzegovina")
        self.assertEqual(get_nation_from_demonym("Northern Irish"), "Northern Ireland")
        self.assertEqual(get_nation_from_demonym("Costa Rican"), "Costa Rica")

    def test_flag_emojis(self):
        self.assertEqual(get_flag_emoji("Türkiye"), "🇹🇷")
        self.assertEqual(get_flag_emoji("Turkey"), "🇹🇷")
        self.assertEqual(get_flag_emoji("Kenya"), "🇰🇪")
        self.assertEqual(get_flag_emoji("Syria"), "🇸🇾")
        self.assertEqual(get_flag_emoji("England"), "🏴󠁧󠁢󠁥󠁮󠁧󠁿")
        self.assertEqual(get_flag_emoji("Scotland"), "🏴󠁧󠁢󠁳󠁣󠁴󠁿")
        self.assertEqual(get_flag_emoji("Wales"), "🏴󠁧󠁢󠁷󠁬󠁳󠁿")
        self.assertEqual(get_flag_emoji("Northern Ireland"), "🇬🇧")
        self.assertEqual(get_flag_emoji("Kosovo"), "🇽🇰")
        self.assertEqual(get_flag_emoji(""), "🌐")

    def test_verify_nationality_taxonomy_passes_across_all_datasets(self):
        errors = verify_nationality_taxonomy(root_dir=ROOT_DIR)
        self.assertEqual(errors, [], f"Taxonomy verification failed: {errors[:10]}")

    def test_all_players_backfilled_and_merged(self):
        with open(os.path.join(ROOT_DIR, "all_players.json"), encoding="utf-8") as f:
            ap = json.load(f)

        by_name = {}
        for p in ap:
            by_name.setdefault(p["Name"], []).append(p)

        for name, expected_nat in (
            ("Radja Nainggolan", "Belgium"),
            ("Samir Handanovic", "Slovenia"),
            ("Burak Yilmaz", "Turkey"),
            ("Didier Drogba", "Ivory Coast"),
            ("Yaya Touré", "Ivory Coast"),
        ):
            rows = by_name.get(name, [])
            self.assertGreater(len(rows), 0, f"Missing {name} in all_players.json")
            for row in rows:
                self.assertEqual(
                    row["Nationality"], expected_nat, f"Unexpected nationality for {name}: {row}"
                )

    def test_anyone_but_days_28_83_109_enriched(self):
        with open(os.path.join(ROOT_DIR, "daily_anyone_but_games.csv"), encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        days = {(r["game_day"], r["table_number"]): r for r in rows}
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            ab_cycle = next(int(g["cycleDays"]) for g in json.load(f) if g["id"] == "anyone_but")
        self.assertEqual(len({r["game_day"] for r in rows}), ab_cycle)

        day28_t3 = set(json.loads(days[("28", "3")]["answers"]))
        self.assertIn("Sergej Barbarez", day28_t3)

        day83_t3 = set(json.loads(days[("83", "3")]["answers"]))
        self.assertIn("Hakan Çalhanoğlu", day83_t3)
        self.assertIn("Burak Yilmaz", day83_t3)

        day109_t3 = set(json.loads(days[("109", "3")]["answers"]))
        self.assertIn("Yaya Touré", day109_t3)

    def test_scorers_and_nationality_transfers_canonical(self):
        with open(os.path.join(ROOT_DIR, "daily_scorers_games.csv"), encoding="utf-8") as f:
            scorer_rows = list(csv.DictReader(f))
        turkey_rows = [
            r
            for r in scorer_rows
            if "turk" in r["nationality"].lower() or "türk" in r["nationality"].lower()
        ]
        self.assertGreater(len(turkey_rows), 0)
        self.assertTrue(all(r["nationality"] == "Turkey" for r in turkey_rows))

        with open(
            os.path.join(ROOT_DIR, "daily_nationality_transfer_games.csv"), encoding="utf-8"
        ) as f:
            nat_rows = list(csv.DictReader(f))
        selected_nats = {r["selected_nationality"] for r in nat_rows}
        for bad in ("Korea, South", "Cote d'Ivoire", "Bosnia-Herzegovina", "Türkiye"):
            self.assertNotIn(bad, selected_nats)
        for good in ("South Korea", "Ivory Coast", "Bosnia and Herzegovina", "Turkey"):
            self.assertIn(good, selected_nats)

    def test_linem_up_zero_globe_flags_and_specific_starters(self):
        with open(
            os.path.join(ROOT_DIR, "data", "daily_linem_up_games.json"), encoding="utf-8"
        ) as f:
            games = json.load(f)

        checks = {
            (10, "Hakan Çalhanoğlu"): "🇹🇷",
            (46, "Hakan Çalhanoğlu"): "🇹🇷",
            (14, "Victor Wanyama"): "🇰🇪",
            (19, "Victor Wanyama"): "🇰🇪",
            (45, "Mahmoud Dahoud"): "🇸🇾",
        }
        found = {}
        for g in games:
            day = g["game_day"]
            for side in ("home_lineup", "away_lineup"):
                for p in g[side]:
                    self.assertNotEqual(
                        p["flag"], "🌐", f"Globe icon found on Day {day} for {p['player_name']}"
                    )
                    key = (day, p["player_name"])
                    if key in checks:
                        found[key] = p["flag"]
        self.assertEqual(found, checks)

    def test_clean_club_name_preserves_kuwait_sc_and_qatar_sc(self):
        from build_player_chain_datasets import clean_club_name

        self.assertEqual(clean_club_name("Kuwait SC"), "Kuwait SC")
        self.assertEqual(clean_club_name("Qatar SC"), "Qatar SC")

    def test_player_chain_csv_and_serie_a_pack_use_canonical_country_labels(self):
        with open(os.path.join(ROOT_DIR, "daily_player_chain_games.csv"), encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        day122 = [r for r in rows if r["game_day"] == "122"]
        day127 = [r for r in rows if r["game_day"] == "127"]
        self.assertTrue(any(r["club"] == "Ivory Coast" for r in day122))
        self.assertTrue(any(r["club"] == "Bosnia and Herzegovina" for r in day127))
        for r in day122 + day127:
            for col in ("club", "new_constraint", "active_clubs", "active_constraints"):
                self.assertNotIn("Cote d'Ivoire", r[col])
                self.assertNotIn("Bosnia-Herzegovina", r[col])

        serie_a_chunks = sorted(
            glob.glob(
                os.path.join(
                    ROOT_DIR, "games", "league-packs", "serie-a", "player_chain", "c*.json"
                )
            )
        )
        self.assertTrue(serie_a_chunks, "Expected Serie A player_chain pack chunks")
        combined_raw = []
        for chunk_path in serie_a_chunks:
            with open(chunk_path, encoding="utf-8") as f:
                chunk_raw = f.read()
            self.assertNotIn("Bosnia-Herzegovina", chunk_raw)
            combined_raw.append(chunk_raw)
        self.assertIn("Bosnia and Herzegovina", "\n".join(combined_raw))

    def test_verify_nationality_taxonomy_catches_injected_step_and_league_pack_labels(self):
        import shutil
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "data"), exist_ok=True)
            shutil.copy2(
                os.path.join(ROOT_DIR, "data", "nationality_taxonomy.json"),
                os.path.join(tmp, "data", "nationality_taxonomy.json"),
            )
            with open(
                os.path.join(tmp, "daily_player_chain_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.DictWriter(
                    f,
                    fieldnames=[
                        "game_day",
                        "target_player",
                        "target_nationality",
                        "club",
                        "new_constraint",
                        "active_clubs",
                        "active_constraints",
                    ],
                )
                w.writeheader()
                w.writerow(
                    {
                        "game_day": "122",
                        "target_player": "Ibrahim Sangaré",
                        "target_nationality": "Ivory Coast",
                        "club": "Cote d'Ivoire",
                        "new_constraint": "Played for Cote d'Ivoire",
                        "active_clubs": json.dumps(["Toulouse", "Cote d'Ivoire"]),
                        "active_constraints": json.dumps(
                            ["Played for Toulouse", "Played for Cote d'Ivoire"]
                        ),
                    }
                )
            lp_dir = os.path.join(tmp, "games", "league-packs", "serie-a", "player_chain")
            os.makedirs(lp_dir, exist_ok=True)
            with open(os.path.join(lp_dir, "c0.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "puzzles": [
                            {
                                "id": "edin-dzeko-8",
                                "data": {
                                    "target_nationality": "Bosnia and Herzegovina",
                                    "steps": [
                                        {
                                            "step_number": 4,
                                            "club": "Bosnia-Herzegovina",
                                            "new_constraint": "Played for Bosnia-Herzegovina",
                                            "active_clubs": ["Inter", "Bosnia-Herzegovina"],
                                            "active_constraints": [
                                                "Played for Inter",
                                                "Played for Bosnia-Herzegovina",
                                            ],
                                        }
                                    ],
                                },
                            }
                        ]
                    },
                    f,
                )

            errors = verify_nationality_taxonomy(root_dir=tmp)
            self.assertTrue(
                any(
                    "daily_player_chain_games.csv[club]" in e and "Cote d'Ivoire" in e
                    for e in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    "daily_player_chain_games.csv[active_constraints]" in e and "Cote d'Ivoire" in e
                    for e in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    "serie-a/player_chain/c0.json[club]" in e and "Bosnia-Herzegovina" in e
                    for e in errors
                ),
                errors,
            )


if __name__ == "__main__":
    unittest.main()
