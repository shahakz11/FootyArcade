"""Unit and regression tests for fetch_daily.py CSV row index caching."""

from __future__ import annotations

import builtins
import json
import os
import tempfile
import unittest
from unittest import mock

import fetch_daily


def _write_text(path: str, content: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def _atomic_write_text(path: str, content: str) -> None:
    tmp_path = f"{path}.tmp"
    _write_text(tmp_path, content)
    os.replace(tmp_path, path)


class TestFetchDailyCsvCache(unittest.TestCase):
    def setUp(self) -> None:
        fetch_daily.clear_csv_loader_cache()

    def tearDown(self) -> None:
        fetch_daily.clear_csv_loader_cache()

    def test_automatic_invalidation_on_edit_and_atomic_replace(self) -> None:
        """Modifying or atomically replacing a CSV invalidates the cache without clear_csv_loader_cache()."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = os.path.join(tmp_dir, "daily_this_and_that_games.csv")
            header = (
                "game_day,category,statement_a,statement_b,statement_a_es,statement_b_es,"
                "answer_names,answer_details\n"
            )
            _write_text(
                csv_path,
                header + '1,club_club,Club A,Club B,Club A,Club B,"[""Player One""]","[]"\n',
            )

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                data1, _ = fetch_daily.load_this_and_that(1)
                self.assertIsNotNone(data1)
                self.assertEqual(data1["statement_a"], "Club A")
                self.assertEqual(data1["answer_names"], ["Player One"])

                # In-place write with different content/size
                _write_text(
                    csv_path,
                    header
                    + '1,club_club,Club Updated,Club B,Club Updated,Club B,"[""Player Two""]","[]"\n',
                )
                data2, _ = fetch_daily.load_this_and_that(1)
                self.assertIsNotNone(data2)
                self.assertEqual(data2["statement_a"], "Club Updated")
                self.assertEqual(data2["answer_names"], ["Player Two"])

                # Atomic os.replace (as used by verify_daily_puzzles._atomic_write_csv)
                _atomic_write_text(
                    csv_path,
                    header
                    + '1,club_club,Club Atomic,Club B,Club Atomic,Club B,"[""Player Three""]","[]"\n',
                )
                data3, _ = fetch_daily.load_this_and_that(1)
                self.assertIsNotNone(data3)
                self.assertEqual(data3["statement_a"], "Club Atomic")
                self.assertEqual(data3["answer_names"], ["Player Three"])

                # Superseded entries for the same abs_path are evicted rather than accumulated
                self.assertEqual(len(fetch_daily._CSV_ROW_INDEX_CACHE), 1)
            finally:
                os.chdir(orig_cwd)

    def test_clear_csv_loader_cache_and_chdir_isolation(self) -> None:
        """clear_csv_loader_cache() clears cached tables and os.chdir isolates temp directories."""
        with (
            tempfile.TemporaryDirectory() as dir_a,
            tempfile.TemporaryDirectory() as dir_b,
        ):
            header = "game_day,selected_target,player_id,player_name,club_name,goals,appearances,nationality\n"
            _write_text(
                os.path.join(dir_a, "daily_scorers_games.csv"),
                header + "1,Target A,101,Alpha Player,Club A,20,30,Spain\n",
            )
            _write_text(
                os.path.join(dir_b, "daily_scorers_games.csv"),
                header + "1,Target B,202,Beta Player,Club B,15,25,France\n",
            )

            orig_cwd = os.getcwd()
            try:
                os.chdir(dir_a)
                data_a, _ = fetch_daily.load_top_scorers(1)
                self.assertIsNotNone(data_a)
                self.assertEqual(data_a["name"], "Target A")

                os.chdir(dir_b)
                data_b, _ = fetch_daily.load_top_scorers(1)
                self.assertIsNotNone(data_b)
                self.assertEqual(data_b["name"], "Target B")

                self.assertEqual(len(fetch_daily._CSV_ROW_INDEX_CACHE), 2)

                fetch_daily.clear_csv_loader_cache()
                self.assertEqual(len(fetch_daily._CSV_ROW_INDEX_CACHE), 0)
                self.assertEqual(len(fetch_daily._CLUB_CONNECT_ANSWER_CLUBS_CACHE), 0)

                # After clearing, the next call re-opens the CSV from disk
                orig_open = builtins.open
                csv_opens = 0

                def counting_open(file, *args, **kwargs):
                    nonlocal csv_opens
                    if isinstance(file, (str, os.PathLike)) and os.fspath(file).endswith(".csv"):
                        csv_opens += 1
                    return orig_open(file, *args, **kwargs)

                with mock.patch("builtins.open", side_effect=counting_open):
                    data_b2, _ = fetch_daily.load_top_scorers(1)
                self.assertEqual(data_b2["name"], "Target B")
                self.assertEqual(csv_opens, 1)
            finally:
                os.chdir(orig_cwd)

    def test_repeated_calls_open_csv_only_once_player_chain_and_linem_up(self) -> None:
        """Repeated calls for distinct days open daily_player_chain_games.csv and daily_linem_up_games.csv only once."""
        orig_open = builtins.open
        opened_csvs: list[str] = []

        def counting_open(file, *args, **kwargs):
            if isinstance(file, (str, os.PathLike)):
                p = os.fspath(file)
                if p.endswith(".csv"):
                    opened_csvs.append(os.path.basename(p))
            return orig_open(file, *args, **kwargs)

        with mock.patch("builtins.open", side_effect=counting_open):
            pc1, _ = fetch_daily.load_player_chain(1)
            pc2, _ = fetch_daily.load_player_chain(2)
            pc3, _ = fetch_daily.load_player_chain(3)
            self.assertIsNotNone(pc1)
            self.assertIsNotNone(pc2)
            self.assertIsNotNone(pc3)

            lu1, _ = fetch_daily.load_linem_up(1)
            lu2, _ = fetch_daily.load_linem_up(2)
            lu3, _ = fetch_daily.load_linem_up(3)
            self.assertIsNotNone(lu1)
            self.assertIsNotNone(lu2)
            self.assertIsNotNone(lu3)

        self.assertEqual(opened_csvs.count("daily_player_chain_games.csv"), 1)
        self.assertEqual(opened_csvs.count("daily_linem_up_games.csv"), 1)

    def test_top_transfers_and_club_connect_share_index_and_cache_answer_clubs(self) -> None:
        """load_top_transfers and load_club_connect share daily_transfer_games.csv index and cache ANSWER_CLUBS."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = os.path.join(tmp_dir, "daily_transfer_games.csv")
            _write_text(
                csv_path,
                "game_day,selected_club,player_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                "1,Club Alpha,Player B,Origin B,Club Alpha,5000000,2022-07-01\n"
                "1,Club Alpha,Player A,Origin A,Club Alpha,1000000,2021-07-01\n"
                "3,Club Beta,Player C,Origin C,Club Beta,2000000,2023-07-01\n",
            )
            _write_text(os.path.join(tmp_dir, "all_clubs.json"), "[]")

            orig_cwd = os.getcwd()
            orig_open = builtins.open
            csv_opens = 0

            def counting_open(file, *args, **kwargs):
                nonlocal csv_opens
                if isinstance(file, (str, os.PathLike)) and os.fspath(file).endswith(".csv"):
                    csv_opens += 1
                return orig_open(file, *args, **kwargs)

            try:
                os.chdir(tmp_dir)
                with mock.patch("builtins.open", side_effect=counting_open):
                    tt1, _ = fetch_daily.load_top_transfers(1)
                    cc1, extra1 = fetch_daily.load_club_connect(1)
                    cc3, extra3 = fetch_daily.load_club_connect(3)

                self.assertEqual(csv_opens, 1)
                self.assertEqual(tt1["name"], "Club Alpha")
                self.assertEqual(cc1["players"][0]["player_name"], "Player A")
                self.assertEqual(cc1["players"][1]["player_name"], "Player B")
                self.assertEqual(extra1["ANSWER_CLUBS"], extra3["ANSWER_CLUBS"])
                parsed_clubs = json.loads(extra1["ANSWER_CLUBS"])
                self.assertEqual([c["name"] for c in parsed_clubs], ["Club Alpha", "Club Beta"])

                # Updating the CSV invalidates both the CSV index and ANSWER_CLUBS cache
                _atomic_write_text(
                    csv_path,
                    "game_day,selected_club,player_name,from_club_name,to_club_name,transfer_fee,transfer_date\n"
                    "1,Club Gamma,Player A,Origin A,Club Gamma,1000000,2021-07-01\n",
                )
                cc1_updated, extra1_updated = fetch_daily.load_club_connect(1)
                self.assertEqual(cc1_updated["club"], "Club Gamma")
                parsed_updated = json.loads(extra1_updated["ANSWER_CLUBS"])
                self.assertEqual([c["name"] for c in parsed_updated], ["Club Gamma"])
            finally:
                os.chdir(orig_cwd)

    def test_linem_up_modulo_cycling_fallback_and_empty_csv(self) -> None:
        """load_linem_up preserves modulo day cycling, first-row fallback, and empty-CSV handling."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = os.path.join(tmp_dir, "daily_linem_up_games.csv")
            header = (
                "game_day,game_id,clash_name,competition,competition_name,season,round,date,"
                "stadium,attendance,referee,home_club_id,home_club_name,home_club_crest,"
                "home_club_score,home_club_formation,away_club_id,away_club_name,away_club_crest,"
                "away_club_score,away_club_formation,home_hidden_players,away_hidden_players,"
                "home_lineup,away_lineup\n"
            )
            _write_text(
                csv_path,
                header
                + '1,10,Match One,CL,Champions League,2020,Final,2020-08-23,Stadium,0,Ref,1,Home1,,1,4-3-3,2,Away1,,0,4-3-3,"[]","[]","[]","[]"\n'
                + '5,20,Match Five,CL,Champions League,2021,Final,2021-05-29,Stadium,0,Ref,3,Home5,,2,4-3-3,4,Away5,,1,4-3-3,"[]","[]","[]","[]"\n',
            )

            orig_cwd = os.getcwd()
            try:
                os.chdir(tmp_dir)
                # 2 rows total: puzzle_num=3 -> target_day = ((3-1)%2)+1 = 1 -> Match One
                d3, _ = fetch_daily.load_linem_up(3)
                self.assertEqual(d3["clash_name"], "Match One")

                # puzzle_num=2 -> target_day = 2 (missing) -> falls back to first_row (Match One)
                d2, _ = fetch_daily.load_linem_up(2)
                self.assertEqual(d2["clash_name"], "Match One")

                # Empty CSV (header only) returns (None, None)
                _atomic_write_text(csv_path, header)
                empty_res = fetch_daily.load_linem_up(1)
                self.assertEqual(empty_res, (None, None))
            finally:
                os.chdir(orig_cwd)


if __name__ == "__main__":
    unittest.main()
