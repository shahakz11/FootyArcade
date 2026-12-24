"""
tests/test_teammates_dataset.py — Unit & Integrity Tests for Teammates Dataset
===============================================================================
"""

import csv
import json
import os
import unittest

import build_teammates_datasets as btd

CSV_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "daily_teammates_games.csv",
)

MAIN_REQUIRED_COLS = {
    "game_day",
    "player_id",
    "name",
    "nationality",
    "position",
    "peak_value_eur",
    "image_url",
    "teammates",
}

TEAMMATE_REQUIRED_KEYS = {
    "player_id",
    "name",
    "nationality",
    "position",
    "peak_value_eur",
    "image_url",
    "shared_clubs",
    "matches_together",
}


def _is_valid_image_url(url: str) -> bool:
    if not isinstance(url, str):
        return False
    cleaned = url.strip()
    if not cleaned or "default.jpg" in cleaned.lower():
        return False
    return cleaned.startswith("http://") or cleaned.startswith("https://")


class TestTeammatesDataset(unittest.TestCase):
    def test_dataset_exists(self):
        self.assertTrue(os.path.exists(CSV_PATH), f"{CSV_PATH} does not exist")

    def test_puzzle_count_uniqueness_and_constraints(self):
        with open(CSV_PATH, encoding="utf-8") as f:
            reader = csv.DictReader(f)
            self.assertTrue(
                MAIN_REQUIRED_COLS.issubset(set(reader.fieldnames or [])),
                f"Missing required columns: {MAIN_REQUIRED_COLS - set(reader.fieldnames or [])}",
            )
            rows = list(reader)

        self.assertGreaterEqual(len(rows), 60, f"Expected >= 60 puzzles, got {len(rows)}")

        seen_days = set()
        seen_main_pids = set()

        for idx, row in enumerate(rows, 1):
            gday = int(row["game_day"])
            self.assertEqual(gday, idx, f"Expected sequential game_day {idx}, got {gday}")
            self.assertNotIn(gday, seen_days, f"Duplicate game_day {gday}")
            seen_days.add(gday)

            main_pid = int(row["player_id"])
            self.assertNotIn(main_pid, seen_main_pids, f"Duplicate main player_id {main_pid}")
            seen_main_pids.add(main_pid)

            self.assertTrue(row["name"].strip(), f"Puzzle #{gday} missing main player name")
            self.assertTrue(
                row["nationality"].strip(),
                f"Puzzle #{gday} main player {row['name']} missing nationality",
            )
            main_peak = int(row["peak_value_eur"])
            self.assertGreater(
                main_peak,
                40_000_000,
                f"Puzzle #{gday} main player {row['name']} peak_value_eur {main_peak} <= 40M",
            )
            self.assertTrue(
                _is_valid_image_url(row["image_url"]),
                f"Puzzle #{gday} invalid main image_url: {row['image_url']}",
            )

            teammates = json.loads(row["teammates"])
            self.assertIsInstance(teammates, list, f"Puzzle #{gday} teammates is not a list")
            self.assertEqual(len(teammates), 10, f"Puzzle #{gday} must have 10 teammates")

            tm_pids = []
            tm_peaks = []
            for r_idx, tm in enumerate(teammates, 1):
                self.assertTrue(
                    TEAMMATE_REQUIRED_KEYS.issubset(set(tm.keys())),
                    f"Puzzle #{gday} R{r_idx} missing keys: {TEAMMATE_REQUIRED_KEYS - set(tm.keys())}",
                )
                self.assertTrue(str(tm["name"]).strip(), f"Puzzle #{gday} R{r_idx} empty name")
                self.assertTrue(
                    str(tm["nationality"]).strip(),
                    f"Puzzle #{gday} R{r_idx} {tm['name']} empty nationality",
                )

                tm_pid = int(tm["player_id"])
                tm_pids.append(tm_pid)

                tm_peak = int(tm["peak_value_eur"])
                self.assertGreater(
                    tm_peak,
                    10_000_000,
                    f"Puzzle #{gday} R{r_idx} {tm['name']} peak_value_eur {tm_peak} <= 10M",
                )
                tm_peaks.append(tm_peak)

                self.assertTrue(
                    _is_valid_image_url(tm["image_url"]),
                    f"Puzzle #{gday} R{r_idx} invalid image_url: {tm['image_url']}",
                )
                self.assertGreaterEqual(
                    int(tm["matches_together"]),
                    1,
                    f"Puzzle #{gday} R{r_idx} matches_together < 1",
                )
                self.assertIsInstance(
                    tm["shared_clubs"], list, f"Puzzle #{gday} R{r_idx} shared_clubs not a list"
                )
                self.assertGreaterEqual(
                    len(tm["shared_clubs"]),
                    1,
                    f"Puzzle #{gday} R{r_idx} shared_clubs empty",
                )
                for club in tm["shared_clubs"]:
                    self.assertTrue(
                        isinstance(club, str) and club.strip() and not club.startswith("Club #"),
                        f"Puzzle #{gday} R{r_idx} invalid shared club: {club}",
                    )

            self.assertEqual(
                len(set(tm_pids)), 10, f"Puzzle #{gday} has duplicate teammates: {tm_pids}"
            )
            self.assertNotIn(
                main_pid, tm_pids, f"Puzzle #{gday} main player appears in own teammates"
            )
            for i in range(len(tm_peaks) - 1):
                self.assertGreaterEqual(
                    tm_peaks[i],
                    tm_peaks[i + 1],
                    f"Puzzle #{gday} teammates not sorted descending by peak_value_eur: {tm_peaks}",
                )

            self.assertGreater(
                tm_peaks[0],
                tm_peaks[-1],
                f"Puzzle #{gday} lacks difficulty spread: R1={tm_peaks[0]} <= R10={tm_peaks[-1]}",
            )
            self.assertLessEqual(
                tm_peaks[-1],
                25_000_000,
                f"Puzzle #{gday} R10 teammate is not lower-value (<=25M): {tm_peaks[-1]}",
            )

    def test_stratified_teammate_selection_spread(self):
        pool = [
            {
                "player_id": i + 1,
                "name": f"Player {i + 1}",
                "nationality": "Spain",
                "position": "Midfield",
                "peak_value_eur": 120_000_000 - i * 5_000_000,
                "image_url": f"https://img.a.com/{i + 1}.jpg",
                "shared_clubs": ["Club A"],
                "matches_together": 10,
            }
            for i in range(21)  # 120M down to 20M
        ]
        selected = btd.select_stratified_teammates(pool, count=10)
        self.assertEqual(len(selected), 10)
        self.assertEqual(selected[0]["peak_value_eur"], 120_000_000)
        self.assertEqual(selected[-1]["peak_value_eur"], 20_000_000)
        for i in range(len(selected) - 1):
            self.assertGreater(selected[i]["peak_value_eur"], selected[i + 1]["peak_value_eur"])

    def test_generate_puzzles_prefers_wide_spread_main_players(self):
        p_info = {
            1: {
                "player_id": 1,
                "name": "Narrow Star",
                "nationality": "France",
                "position": "Attack",
                "peak_value_eur": 120_000_000,
                "image_url": "https://img.a.com/1.jpg",
            },
            2: {
                "player_id": 2,
                "name": "Spread Star",
                "nationality": "Brazil",
                "position": "Attack",
                "peak_value_eur": 110_000_000,
                "image_url": "https://img.a.com/2.jpg",
            },
        }
        teammate_matrix = {1: {}, 2: {}}
        teammate_shared_clubs = {1: {}, 2: {}}

        # Narrow Star has only high-value teammates (70M..100M)
        for idx in range(10):
            tid = 100 + idx
            p_info[tid] = {
                "player_id": tid,
                "name": f"HighTM {idx}",
                "nationality": "France",
                "position": "Midfield",
                "peak_value_eur": 100_000_000 - idx * 3_000_000,
                "image_url": f"https://img.a.com/{tid}.jpg",
            }
            teammate_matrix[1][tid] = 5
            teammate_shared_clubs[1][tid] = {"Club A"}

        # Spread Star has teammates spanning 100M down to 12M
        for idx in range(10):
            tid = 200 + idx
            p_info[tid] = {
                "player_id": tid,
                "name": f"SpreadTM {idx}",
                "nationality": "Brazil",
                "position": "Midfield",
                "peak_value_eur": 100_000_000 - idx * 9_500_000,
                "image_url": f"https://img.a.com/{tid}.jpg",
            }
            teammate_matrix[2][tid] = 5
            teammate_shared_clubs[2][tid] = {"Club B"}

        rows = btd.generate_puzzles(
            p_info, {1, 2}, teammate_matrix, teammate_shared_clubs, num_days=1, seed=42
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["player_id"], 2)
        tms = json.loads(rows[0]["teammates"])
        self.assertLessEqual(tms[-1]["peak_value_eur"], 25_000_000)

    def test_load_teammates_attaches_flag_emojis(self):
        import fetch_daily

        game_data, _ = fetch_daily.load_teammates(1)
        self.assertIsNotNone(game_data)
        self.assertEqual(len(game_data["teammates"]), 10)
        for tm in game_data["teammates"]:
            self.assertTrue(
                str(tm.get("nationality", "")).strip(),
                f"Teammate {tm.get('name')} missing nationality",
            )
            flag = str(tm.get("flag", "")).strip()
            self.assertTrue(flag, f"Teammate {tm.get('name')} missing flag emoji")
            self.assertNotEqual(
                flag,
                "🌐",
                f"Teammate {tm.get('name')} ({tm.get('nationality')}) fell back to globe emoji",
            )

    def test_clean_club_name_normalizes_legal_aliases_and_dataset_clean(self):
        from scripts.verify_daily_puzzles import _find_unnormalized_club_label_issue

        self.assertEqual(
            btd.clean_club_name('Футбольный клуб "Локомотив" Москва'), "Lokomotiv Moscow"
        )
        self.assertEqual(btd.clean_club_name("Fußballclub Red Bull Salzburg"), "Red Bull Salzburg")
        self.assertEqual(btd.clean_club_name("Società Sportiva Lazio S.p.A."), "Lazio")
        self.assertEqual(btd.clean_club_name("Associazione Sportiva Roma"), "Roma")
        self.assertEqual(
            btd.clean_club_name("Olympiakos Syndesmos Filathlon Peiraios"), "Olympiacos"
        )
        self.assertEqual(btd.clean_club_name("AO Zenit Sankt-Peterburg"), "Zenit Saint Petersburg")
        self.assertEqual(btd.clean_club_name("A.G.S Asteras Tripolis"), "Asteras Tripolis")
        self.assertEqual(btd.clean_club_name("APS Atromitos Athinon"), "Atromitos")
        self.assertEqual(btd.clean_club_name("PFK CSKA Moskva"), "CSKA Moscow")
        self.assertEqual(btd.clean_club_name("RFK Akhmat Grozny"), "Akhmat Grozny")

        with open(CSV_PATH, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                gday = row["game_day"]
                for tm in json.loads(row["teammates"]):
                    for club in tm.get("shared_clubs", []):
                        issue = _find_unnormalized_club_label_issue(club)
                        self.assertIsNone(
                            issue,
                            f"Teammates day {gday} ({tm['name']}) failed club label check: {issue}",
                        )

        pw_csv_path = os.path.join(os.path.dirname(CSV_PATH), "daily_played_with_games.csv")
        with open(pw_csv_path, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                gday = row["game_day"]
                raw_sc = (row.get("shared_clubs") or "").strip()
                clubs = (
                    json.loads(raw_sc)
                    if raw_sc.startswith("[")
                    else [c.strip() for c in raw_sc.split(",") if c.strip()]
                )
                for club in clubs:
                    issue = _find_unnormalized_club_label_issue(club)
                    self.assertIsNone(
                        issue,
                        f"Played With day {gday} failed club label check: {issue}",
                    )


if __name__ == "__main__":
    unittest.main()
