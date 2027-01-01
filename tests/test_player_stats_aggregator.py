"""
tests/test_player_stats_aggregator.py

Unit and regression test suite for PlayerStatsAggregator.
Validates entity resolution, deduplication, career stat aggregation,
and H2H comparison generation.
"""

import json
import os
import tempfile
import unittest
from unittest.mock import patch

from scripts.player_stats_aggregator import PlayerStatsAggregator

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUMMARY_JSON_PATH = os.path.join(REPO_ROOT, "data", "player_career_stats_summary.json")


class TestPlayerStatsAggregator(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.aggregator = PlayerStatsAggregator(lazy_load=False)

    def test_messi_career_stats(self):
        stats = self.aggregator.get_player_career_stats("Lionel Messi")
        self.assertIsNotNone(stats)
        self.assertEqual(stats["name"], "Lionel Messi")
        self.assertEqual(stats["nationality"], "Argentina")

        # Verify club stats are non-zero and reasonable
        self.assertGreaterEqual(stats["club"]["goals"], 700)
        self.assertGreaterEqual(stats["club"]["appearances"], 900)
        self.assertGreaterEqual(stats["club"]["assists"], 300)

        # Verify international stats
        self.assertGreaterEqual(stats["international"]["caps"], 170)
        self.assertGreaterEqual(stats["international"]["goals"], 100)
        self.assertGreaterEqual(stats["international"]["world_cup_goals"], 10)
        self.assertGreaterEqual(stats["international"]["copa_america_goals"], 10)

        # Verify totals consistency (no double counting)
        self.assertEqual(
            stats["overall"]["total_goals"],
            stats["club"]["goals"] + stats["international"]["goals"],
        )
        self.assertEqual(
            stats["overall"]["total_appearances"],
            stats["club"]["appearances"] + stats["international"]["caps"],
        )

    def test_ronaldo_career_stats(self):
        stats = self.aggregator.get_player_career_stats("Cristiano Ronaldo")
        self.assertIsNotNone(stats)
        self.assertEqual(stats["name"], "Cristiano Ronaldo")
        self.assertEqual(stats["nationality"], "Portugal")

        # Verify club + intl goals
        self.assertGreaterEqual(stats["club"]["goals"], 750)
        self.assertGreaterEqual(stats["international"]["caps"], 200)
        self.assertGreaterEqual(stats["international"]["goals"], 120)
        self.assertGreaterEqual(stats["international"]["euro_goals"], 10)
        self.assertGreaterEqual(stats["overall"]["total_goals"], 900)

    def test_accent_and_alias_normalization(self):
        # Querying with or without accents should yield the exact same player ID and stats
        stats_with_accent = self.aggregator.get_player_career_stats("Luka Modrić")
        stats_without_accent = self.aggregator.get_player_career_stats("Luka Modric")

        self.assertIsNotNone(stats_with_accent)
        self.assertIsNotNone(stats_without_accent)
        self.assertEqual(stats_with_accent["player_id"], stats_without_accent["player_id"])
        self.assertEqual(
            stats_with_accent["overall"]["total_goals"],
            stats_without_accent["overall"]["total_goals"],
        )


class TestMinutesAndEfficiencyAggregation(unittest.TestCase):
    """Deterministic unit tests using synthetic CSV fixtures (no Kaggle cache required)."""

    def _build_fixture_aggregator(self, tmpdir: str) -> tuple[PlayerStatsAggregator, dict]:
        players_csv = os.path.join(tmpdir, "players.csv")
        perf_csv = os.path.join(tmpdir, "player_performances.csv")
        app_csv = os.path.join(tmpdir, "appearances.csv")
        nat_csv = os.path.join(tmpdir, "player_national_performances.csv")

        # 101: Corrupted outfield minutes in perf, high coverage (>=85%) in appearances.csv, plus intl goals
        # 102: Zero-goal outfield defender with corrupted/zero minutes in perf, high coverage in appearances.csv
        # 103: Pre-2012 striker with corrupted perf minutes and partial (<85%) appearances.csv window
        # 104: Goalkeeper with plausible perf minutes (~90 mins/app) and 0 G+A
        # 105: Unverified outfield player (corrupted perf minutes, absent from appearances.csv)
        with open(players_csv, "w", encoding="utf-8") as f:
            f.write(
                "player_id,name,country_of_citizenship,position,sub_position,"
                "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                "101,Modern Striker,Norway,Attack,Centre-Forward,180000000,,40,35\n"
                "102,Zero Goal Defender,Spain,Defender,Centre-Back,50000000,,20,0\n"
                "103,Classic Legend,Argentina,Attack,Right Winger,150000000,,100,80\n"
                "104,Safe Goalkeeper,Germany,Goalkeeper,Goalkeeper,45000000,,60,0\n"
                "105,Unverified Midfielder,France,Midfield,Central Midfield,20000000,,10,2\n"
            )

        with open(perf_csv, "w", encoding="utf-8") as f:
            f.write(
                "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                "101,Club A,100,80,20,1200\n"
                "102,Club B,100,0,0,0\n"
                "103,Club C,200,150,50,2500\n"
                "104,Club D,100,0,0,8950\n"
                "105,Club E,80,10,15,900\n"
            )

        app_rows = ["player_id,minutes_played,goals,assists"]
        # 101: 90 appearances * 80 mins = 7200 mins (90% coverage >= 85%, 72.0 mins/club_app)
        for i in range(90):
            g = 1 if i < 70 else 0
            a = 1 if i < 20 else 0
            app_rows.append(f"101,80,{g},{a}")
        # 102: 90 appearances * 85 mins = 7650 mins, 0 goals, 0 assists
        for _ in range(90):
            app_rows.append("102,85,0,0")
        # 103: 100 appearances * 85 mins = 8500 mins (50% coverage < 85%), 60 goals + 40 assists = 100 dc_ga
        for i in range(100):
            g = 1 if i < 60 else 0
            a = 1 if i < 40 else 0
            app_rows.append(f"103,85,{g},{a}")
        with open(app_csv, "w", encoding="utf-8") as f:
            f.write("\n".join(app_rows) + "\n")

        with open(nat_csv, "w", encoding="utf-8") as f:
            f.write("player_id,matches,goals,career_state\n")

        paths = {
            "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
            "players_csv": players_csv,
            "appearances_csv": app_csv,
            "player_performances_csv": perf_csv,
            "player_national_performances_csv": nat_csv,
            "goalscorers_csv": None,
            "results_csv": None,
        }

        agg = PlayerStatsAggregator(lazy_load=True)
        with patch.object(agg, "_resolve_paths", return_value=paths):
            agg.load_data(force_reload=True)
        return agg, paths

    def test_corrupted_outfield_fallback_and_denominator_parity(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            agg, _ = self._build_fixture_aggregator(tmpdir)
            stats = agg.get_player_career_stats(101)
            self.assertIsNotNone(stats)
            # Replaced corrupted 1200 mins with verified 7200 mins from appearances.csv
            self.assertEqual(stats["club"]["minutes_played"], 7200.0)
            # Denominator must be club_ga (80 + 20 = 100), NOT tot_ga (100 + 35 intl = 135)
            self.assertEqual(stats["club"]["mins_per_ga"], 72.0)
            self.assertEqual(stats["overall"]["mins_per_ga"], 72.0)
            self.assertEqual(stats["club"]["mins_per_ga"], stats["overall"]["mins_per_ga"])

    def test_zero_goal_outfield_and_goalkeeper_passthrough(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            agg, _ = self._build_fixture_aggregator(tmpdir)

            defender = agg.get_player_career_stats(102)
            self.assertIsNotNone(defender)
            self.assertEqual(defender["club"]["minutes_played"], 7650.0)
            self.assertIsNone(defender["club"]["mins_per_ga"])
            self.assertIsNone(defender["overall"]["mins_per_ga"])

            gk = agg.get_player_career_stats(104)
            self.assertIsNotNone(gk)
            # Plausible GK minutes from player_performances.csv must pass validation unchanged
            self.assertEqual(gk["club"]["minutes_played"], 8950.0)
            self.assertIsNone(gk["club"]["mins_per_ga"])
            self.assertIsNone(gk["overall"]["mins_per_ga"])

    def test_partial_historical_window_and_unverified_fallback(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            agg, _ = self._build_fixture_aggregator(tmpdir)

            legend = agg.get_player_career_stats(103)
            self.assertIsNotNone(legend)
            # Partial coverage (50% < 85%) must not mix partial minutes with full career appearances
            self.assertIsNone(legend["club"]["minutes_played"])
            # Efficiency computed from matched appearances.csv window: 8500 / (60 + 40) = 85.0
            self.assertEqual(legend["club"]["mins_per_ga"], 85.0)
            self.assertEqual(legend["overall"]["mins_per_ga"], 85.0)

            unverified = agg.get_player_career_stats(105)
            self.assertIsNotNone(unverified)
            self.assertIsNone(unverified["club"]["minutes_played"])
            self.assertIsNone(unverified["club"]["mins_per_ga"])
            self.assertIsNone(unverified["overall"]["mins_per_ga"])


class TestHardenedCareerStatsAggregation(unittest.TestCase):
    """Synthetic fixture regression tests for youth filtering, club fallback, per-row mins_per_ga, and martj42 reconciliation."""

    def test_youth_team_filtering_and_same_row_selection(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            nat_csv = os.path.join(tmpdir, "player_national_performances.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals,current_national_team_id\n"
                    "201,Senior Youth Mix,Australia,Attack,Right Winger,15000000,,17,6,3433\n"
                    "202,Youth Only Striker,France,Attack,Centre-Forward,20000000,,14,17,\n"
                    "203,PlayersCsv Fallback,Spain,Midfield,Central Midfield,25000000,,30,5,3375\n"
                    "204,PlayersCsv Youth Leak,Germany,Attack,Centre-Forward,12000000,,11,12,\n"
                    "418560,Erling Haaland,Norway,Attack,Centre-Forward,200000000,,54,62,\n"
                )

            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "201,Club A,80,15,10,6400\n"
                    "202,Club B,120,40,12,9600\n"
                    "203,Club C,150,20,25,12000\n"
                    "204,Club D,60,12,4,4800\n"
                    "418560,Man City,200,180,30,16000\n"
                )

            # Includes youth/Olympic rows with higher goals than senior row to catch independent max() bugs
            with open(nat_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,matches,goals,career_state\n"
                    "201,Australia,5,1,CURRENT_NATIONAL_PLAYER\n"
                    "201,Australia U17,7,11,FORMER_NATIONAL_PLAYER\n"
                    "201,Australia Olympic,4,5,FORMER_NATIONAL_PLAYER\n"
                    "202,France U21,14,17,FORMER_NATIONAL_PLAYER\n"
                    "202,France Under-19,15,17,FORMER_NATIONAL_PLAYER\n"
                    "418560,Norway,45,48,CURRENT_NATIONAL_PLAYER\n"
                    "418560,Norway U20,5,11,FORMER_NATIONAL_PLAYER\n"
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": None,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": nat_csv,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)

            # 201: Only senior Australia row (5 caps, 1 goal), youth U17/Olympic excluded
            p201 = agg.get_player_career_stats(201)
            self.assertEqual(p201["international"]["caps"], 5)
            self.assertEqual(p201["international"]["goals"], 1)

            # 202: Exclusively youth rows in nat_csv -> 0 senior caps/goals (no youth leakage from players.csv)
            p202 = agg.get_player_career_stats(202)
            self.assertEqual(p202["international"]["caps"], 0)
            self.assertEqual(p202["international"]["goals"], 0)

            # 203: Absent from nat_csv -> falls back to valid players.csv senior totals
            p203 = agg.get_player_career_stats(203)
            self.assertEqual(p203["international"]["caps"], 30)
            self.assertEqual(p203["international"]["goals"], 5)

            # 204: Absent from nat_csv, unallowlisted goals > caps without current_national_team_id -> 0/0
            p204 = agg.get_player_career_stats(204)
            self.assertEqual(p204["international"]["caps"], 0)
            self.assertEqual(p204["international"]["goals"], 0)

            # 418560: Erling Haaland genuine senior goals > caps preserved
            haaland = agg.get_player_career_stats(418560)
            self.assertEqual(haaland["international"]["caps"], 45)
            self.assertEqual(haaland["international"]["goals"], 48)

    def test_dc_club_fallback_per_row_perf_window_and_export_guard(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            app_csv = os.path.join(tmpdir, "appearances.csv")
            clubs_csv = os.path.join(tmpdir, "clubs.csv")
            all_clubs_json = os.path.join(tmpdir, "all_clubs.json")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                    "301,DC Fallback Star,Netherlands,Attack,Centre-Forward,20000000,,76,42\n"
                    "302,Zero Club Capped,India,Attack,Centre-Forward,500000,,150,94\n"
                    "303,Partial Perf Window,Brazil,Midfield,Attacking Midfield,30000000,,20,5\n"
                )

            # 301 & 302 absent from player_performances.csv; 303 has one corrupted row + one plausible row
            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "303,Old Club,100,20,10,0\n"
                    "303,Modern Club,30,10,5,2400\n"
                )

            # 301 has 60 appearances across club 10 (in clubs.csv) and club 20 (in all_clubs.json)
            app_rows = ["player_id,player_club_id,minutes_played,goals,assists"]
            for i in range(60):
                cid = 10 if i < 30 else 20
                g = 1 if i < 25 else 0
                a = 1 if i < 10 else 0
                app_rows.append(f"301,{cid},80,{g},{a}")
            with open(app_csv, "w", encoding="utf-8") as f:
                f.write("\n".join(app_rows) + "\n")

            with open(clubs_csv, "w", encoding="utf-8") as f:
                f.write("club_id,name\n10,Ajax\n")

            with open(all_clubs_json, "w", encoding="utf-8") as f:
                json.dump([{"club_id": 20, "name": "Schalke 04"}], f)

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": app_csv,
                "clubs_csv": clubs_csv,
                "all_clubs_json": all_clubs_json,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)

                # 301 falls back to _dc_appearances_map with club names resolved from clubs.csv & all_clubs.json
                p301 = agg.get_player_career_stats(301)
                self.assertEqual(p301["club"]["appearances"], 60)
                self.assertEqual(p301["club"]["goals"], 25)
                self.assertEqual(p301["club"]["assists"], 10)
                self.assertEqual(p301["club"]["minutes_played"], 4800.0)
                self.assertEqual(p301["club"]["clubs"], ["Ajax", "Schalke"])
                self.assertEqual(p301["club"]["distinct_clubs_count"], 2)

                # 303 computes mins_per_ga from plausible per-row subset (2400 / 15 = 160.0) without fabricating minutes_played
                p303 = agg.get_player_career_stats(303)
                self.assertIsNone(p303["club"]["minutes_played"])
                self.assertEqual(p303["club"]["mins_per_ga"], 160.0)
                self.assertEqual(p303["overall"]["mins_per_ga"], 160.0)

    def test_martj42_dedup_homonym_guard_and_reconciliation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            goals_csv = os.path.join(tmpdir, "goalscorers.csv")
            results_csv = os.path.join(tmpdir, "results.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals,date_of_birth\n"
                    "34495,Adriano,Brazil,Defender,Left-Back,15000000,,17,0,1984-10-26\n"
                    "191614,Fred,Brazil,Midfield,Central Midfield,40000000,,32,0,1993-03-05\n"
                    "401,Unique Scorer,England,Attack,Right Winger,80000000,,40,2,2001-09-05\n"
                )

            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "34495,Sevilla,200,20,30,16000\n"
                    "191614,Man Utd,250,15,25,20000\n"
                    "401,Arsenal,200,50,40,16000\n"
                )

            # Duplicate match row in results.csv should not double-count Unique Scorer's World Cup goal
            with open(results_csv, "w", encoding="utf-8") as f:
                f.write(
                    "date,home_team,away_team,tournament\n"
                    "2022-11-21,England,Iran,FIFA World Cup\n"
                    "2022-11-21,England,Iran,FIFA World Cup\n"
                    "2023-06-19,England,North Macedonia,UEFA Euro qualification\n"
                    "2024-07-06,England,Switzerland,UEFA Euro\n"
                    "2006-06-18,Brazil,Australia,FIFA World Cup\n"
                    "2014-06-23,Brazil,Cameroon,FIFA World Cup\n"
                )

            with open(goals_csv, "w", encoding="utf-8") as f:
                f.write(
                    "date,home_team,away_team,team,scorer,minute,own_goal,penalty\n"
                    "2022-11-21,England,Iran,England,Unique Scorer,43,False,False\n"
                    "2023-06-19,England,North Macedonia,England,Unique Scorer,38,False,False\n"
                    "2024-07-06,England,Switzerland,England,Unique Scorer,80,False,False\n"
                    "2006-06-18,Brazil,Australia,Brazil,Adriano,49,False,False\n"
                    "2014-06-23,Brazil,Cameroon,Brazil,Fred,49,False,False\n"
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": None,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": goals_csv,
                "results_csv": results_csv,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)

            # Zero-goal senior profiles (Adriano 34495, Fred 191614) must get 0 tournament goals
            adriano = agg.get_player_career_stats(34495)
            self.assertEqual(adriano["international"]["goals"], 0)
            self.assertEqual(adriano["international"]["world_cup_goals"], 0)

            fred = agg.get_player_career_stats(191614)
            self.assertEqual(fred["international"]["goals"], 0)
            self.assertEqual(fred["international"]["world_cup_goals"], 0)

            # Unique Scorer: results.csv deduplicated (1 WC + 1 Euro + 1 Qual = 3 goals),
            # reconciled against stale international.goals=2 -> 3, and overall totals recomputed
            scorer = agg.get_player_career_stats(401)
            self.assertEqual(scorer["international"]["world_cup_goals"], 1)
            self.assertEqual(scorer["international"]["euro_goals"], 1)
            self.assertEqual(scorer["international"]["qualifier_goals"], 1)
            self.assertEqual(scorer["international"]["goals"], 3)
            self.assertEqual(scorer["overall"]["total_goals"], 53)
            self.assertEqual(scorer["overall"]["total_ga"], 93)
            self.assertEqual(scorer["overall"]["goals_per_game"], round(53 / 240, 2))

    def test_senior_club_filter_metadata_sanitization_wc_cap_and_wikidata_backfill(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            all_players_json = os.path.join(tmpdir, "all_players.json")
            wd_json = os.path.join(tmpdir, "wikidata_career_backfill.json")
            goals_csv = os.path.join(tmpdir, "goalscorers.csv")
            results_csv = os.path.join(tmpdir, "results.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals,date_of_birth\n"
                    "501,Nemanja Vidic\u200e,,Defender,Centre-Back,35000000,,0,0,1981-10-21\n"
                    "502,WC Record Breaker,France,Attack,Centre-Forward,180000000,,80,40,1998-12-20\n"
                )

            with open(all_players_json, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"player_id": 501, "Name": "Nemanja Vidic", "Nationality": "Serbia"},
                        {"player_id": 502, "Name": "WC Record Breaker", "Nationality": "France"},
                    ],
                    f,
                )

            with open(wd_json, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "version": 1,
                        "players": {
                            "501": {
                                "player_id": 501,
                                "international_caps": 56,
                                "international_goals": 2,
                            }
                        },
                    },
                    f,
                )

            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "501,Manchester United,300,21,4,26000\n"
                    "501,Manchester United U21,10,5,2,900\n"
                    "501,Real Madrid Castilla,5,1,0,450\n"
                    "501,Olympic Charleroi,20,2,1,1700\n"
                    "502,Paris Saint-Germain,200,150,50,16000\n"
                    "502,AS Monaco B,15,10,5,1200\n"
                )

            # 18 pre-cutoff WC goal rows (plus 1 duplicate row) -> must be capped at 16
            res_rows = ["date,home_team,away_team,tournament"]
            goal_rows = ["date,home_team,away_team,team,scorer,minute,own_goal,penalty"]
            for i in range(1, 19):
                dt = f"2022-11-{i:02d}"
                res_rows.append(f"{dt},France,Team{i},FIFA World Cup")
                goal_rows.append(f"{dt},France,Team{i},France,WC Record Breaker,10,False,False")
            # Duplicate of match 1
            goal_rows.append("2022-11-01,France,Team1,France,WC Record Breaker,10,False,False")
            # Post-cutoff 2026 match must be ignored
            res_rows.append("2026-06-20,France,Team99,FIFA World Cup")
            goal_rows.append("2026-06-20,France,Team99,France,WC Record Breaker,55,False,False")

            with open(results_csv, "w", encoding="utf-8") as f:
                f.write("\n".join(res_rows) + "\n")
            with open(goals_csv, "w", encoding="utf-8") as f:
                f.write("\n".join(goal_rows) + "\n")

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": None,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": all_players_json,
                "wikidata_backfill_json": wd_json,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": goals_csv,
                "results_csv": results_csv,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                p501 = agg.get_player_career_stats(501)
                p502 = agg.get_player_career_stats(502)

            self.assertEqual(p501["name"], "Nemanja Vidic")
            self.assertEqual(p501["nationality"], "Serbia")
            self.assertEqual(p501["club"]["appearances"], 320)
            self.assertEqual(p501["club"]["goals"], 23)
            self.assertEqual(p501["club"]["primary_club"], "Manchester United")
            self.assertIn("Olympic Charleroi", p501["club"]["clubs"])
            self.assertNotIn("Manchester United U21", p501["club"]["clubs"])
            self.assertNotIn("Real Madrid Castilla", p501["club"]["clubs"])
            self.assertEqual(p501["international"]["caps"], 56)
            self.assertEqual(p501["international"]["goals"], 2)
            self.assertEqual(p501["overall"]["assists_scope"], "club_only")

            self.assertEqual(p502["club"]["appearances"], 200)
            self.assertNotIn("AS Monaco B", p502["club"]["clubs"])
            self.assertEqual(p502["international"]["world_cup_goals"], 16)


class TestSummaryDatasetIntegrity(unittest.TestCase):
    """Dataset integrity audit over committed data/player_career_stats_summary.json."""

    @classmethod
    def setUpClass(cls):
        with open(SUMMARY_JSON_PATH, encoding="utf-8") as f:
            cls.payload = json.load(f)
        cls.profiles = cls.payload["profiles"]

    def test_metadata_count_matches_profiles(self):
        self.assertEqual(self.payload["count"], len(self.profiles))
        self.assertIn("3207", self.profiles)

    def test_verified_minutes_per_appearance_bounds(self):
        for pid, prof in self.profiles.items():
            club = prof["club"]
            mins = club.get("minutes_played")
            apps = club.get("appearances", 0)
            if mins is not None and apps >= 50:
                mins_per_app = mins / apps
                self.assertGreaterEqual(
                    mins_per_app,
                    40.0,
                    f"Player {prof['name']} ({pid}) has implausibly low mins/app: {mins_per_app:.2f}",
                )
                self.assertLessEqual(
                    mins_per_app,
                    95.0,
                    f"Player {prof['name']} ({pid}) has implausibly high mins/app: {mins_per_app:.2f}",
                )

    def test_mins_per_ga_bounds_and_club_overall_parity(self):
        for pid, prof in self.profiles.items():
            club = prof["club"]
            overall = prof["overall"]
            club_ga = club.get("goals", 0) + club.get("assists", 0)
            if club_ga >= 20:
                self.assertEqual(
                    club.get("mins_per_ga"),
                    overall.get("mins_per_ga"),
                    f"Player {prof['name']} ({pid}) has mismatched club vs overall mins_per_ga",
                )
                if overall.get("mins_per_ga") is not None:
                    self.assertGreaterEqual(
                        overall["mins_per_ga"],
                        50.0,
                        f"Player {prof['name']} ({pid}) has implausible mins_per_ga: {overall['mins_per_ga']}",
                    )

    def test_high_profile_players_realistic_efficiency(self):
        expected_ids = {
            "418560": "Erling Haaland",
            "28003": "Lionel Messi",
            "8198": "Cristiano Ronaldo",
            "342229": "Kylian Mbappé",
            "10": "Miroslav Klose",
            "3207": "Thierry Henry",
        }
        for pid, name in expected_ids.items():
            self.assertIn(pid, self.profiles, f"Missing expected profile {name} ({pid})")
            prof = self.profiles[pid]
            self.assertEqual(prof["name"], name)
            mpg = prof["overall"]["mins_per_ga"]
            self.assertIsNotNone(mpg, f"{name} should have verified mins_per_ga")
            self.assertEqual(prof["club"]["mins_per_ga"], mpg)
            self.assertGreaterEqual(mpg, 50.0)
            self.assertLessEqual(mpg, 200.0)

    def test_no_zero_club_capped_profiles(self):
        zero_club_capped = [
            (pid, prof["name"], prof["international"]["caps"])
            for pid, prof in self.profiles.items()
            if prof["club"].get("appearances", 0) == 0
            and prof["international"].get("caps", 0) >= 50
        ]
        self.assertEqual(
            zero_club_capped,
            [],
            f"Found zero-club profiles with >=50 caps: {zero_club_capped[:10]}",
        )

    def test_international_subtotals_and_overall_sum_consistency(self):
        for pid, prof in self.profiles.items():
            club = prof["club"]
            intl = prof["international"]
            overall = prof["overall"]
            sub_sum = (
                intl.get("world_cup_goals", 0)
                + intl.get("euro_goals", 0)
                + intl.get("copa_america_goals", 0)
                + intl.get("qualifier_goals", 0)
                + intl.get("friendly_goals", 0)
            )
            self.assertLessEqual(
                sub_sum,
                intl.get("goals", 0),
                f"Player {prof['name']} ({pid}) has intl sub-total {sub_sum} > intl.goals {intl.get('goals', 0)}",
            )
            self.assertEqual(
                overall["total_appearances"],
                club["appearances"] + intl["caps"],
                f"Player {prof['name']} ({pid}) total_appearances mismatch",
            )
            self.assertEqual(
                overall["total_goals"],
                club["goals"] + intl["goals"],
                f"Player {prof['name']} ({pid}) total_goals mismatch",
            )
            self.assertGreaterEqual(
                overall["total_assists"],
                club["assists"],
                f"Player {prof['name']} ({pid}) total_assists < club.assists",
            )
            self.assertEqual(
                overall["total_ga"],
                overall["total_goals"] + overall["total_assists"],
                f"Player {prof['name']} ({pid}) total_ga mismatch",
            )

    def test_no_unallowlisted_international_goals_exceeding_caps(self):
        allowlist = {"418560", "647384"}
        offenders = [
            (pid, prof["name"], prof["international"]["caps"], prof["international"]["goals"])
            for pid, prof in self.profiles.items()
            if prof["international"].get("goals", 0) > prof["international"].get("caps", 0)
            and pid not in allowlist
        ]
        self.assertEqual(
            offenders,
            [],
            f"Found unallowlisted profiles with international.goals > caps: {offenders}",
        )
        # Verified senior exception Erling Haaland (418560) must be preserved
        haaland = self.profiles["418560"]
        self.assertGreater(haaland["international"]["goals"], haaland["international"]["caps"])

    def test_known_homonym_and_youth_leakage_regressions_fixed(self):
        # Zero-goal Brazilian players must not inherit homonym World Cup goals
        for pid in ("34495", "191614"):
            if pid in self.profiles:
                intl = self.profiles[pid]["international"]
                self.assertEqual(intl["goals"], 0)
                self.assertEqual(intl["world_cup_goals"], 0)
        # Odsonne Edouard (344152) and Otto Stange (1058520) must not have youth goals > caps
        for pid in ("344152", "1058520", "956920"):
            if pid in self.profiles:
                intl = self.profiles[pid]["international"]
                self.assertLessEqual(intl["goals"], intl["caps"])

    def test_senior_only_clubs_clean_metadata_wc_cap_and_legends(self):
        import unicodedata
        from scripts.player_stats_aggregator import (
            MAX_WORLD_CUP_GOALS,
            _is_youth_or_reserve_club_name,
        )

        self.assertEqual(self.payload.get("as_of_date"), "2026-06-30")

        for pid, prof in self.profiles.items():
            # 0 invisible Unicode format chars (Cf)
            self.assertFalse(
                any(unicodedata.category(ch) == "Cf" for ch in prof["name"]),
                f"Invisible Unicode char in {pid}: {prof['name']!r}",
            )
            # 0 Unknown/empty nationalities
            nat = str(prof.get("nationality") or "").strip()
            self.assertTrue(
                nat and nat.lower() != "unknown", f"Invalid nationality for {pid}: {nat!r}"
            )
            # 0 youth/reserve/B-team clubs in club.clubs
            for club in prof["club"].get("clubs", []):
                self.assertFalse(
                    _is_youth_or_reserve_club_name(club),
                    f"Youth/reserve club {club!r} leaked into {prof['name']} ({pid})",
                )
            # world_cup_goals <= 16
            wc_goals = prof["international"].get("world_cup_goals", 0)
            self.assertLessEqual(
                wc_goals,
                MAX_WORLD_CUP_GOALS,
                f"Impossible world_cup_goals={wc_goals} for {prof['name']} ({pid})",
            )

        # Audited legends must have verified non-zero senior international caps and full club careers
        expected_legends = {
            "4673": ("Wesley Sneijder", 500, 134),
            "26485": ("Jérôme Boateng", 500, 76),
            "102558": ("Marco Verratti", 500, 55),
            "5878": ("Alberto Gilardino", 550, 57),
            "5980": ("Luca Toni", 550, 47),
            "5962": ("Antonio Cassano", 450, 39),
            "133964": ("Lorenzo Insigne", 550, 54),
            "85148": ("Julian Draxler", 450, 58),
            "5352": ("Mahamadou Diarra", 400, 79),
        }
        for pid, (name, min_apps, exp_caps) in expected_legends.items():
            self.assertIn(pid, self.profiles, f"Missing audited legend {name} ({pid})")
            prof = self.profiles[pid]
            self.assertEqual(prof["name"], name)
            self.assertGreaterEqual(prof["club"]["appearances"], min_apps)
            self.assertEqual(prof["international"]["caps"], exp_caps)

    def test_legal_club_alias_normalization_and_count_merging(self):
        # Verify committed player_career_stats_summary.json has no raw Cyrillic Lokomotiv or Fußballclub Salzburg
        for pid, prof in self.profiles.items():
            club_sec = prof.get("club", {})
            pc = club_sec.get("primary_club", "") or ""
            self.assertNotIn("Локомотив", pc, f"Raw Cyrillic primary_club in {pid}: {pc!r}")
            self.assertNotIn(
                "fußballclub", pc.lower(), f"Raw Fußballclub primary_club in {pid}: {pc!r}"
            )
            for cname in club_sec.get("clubs", []):
                self.assertNotIn("Локомотив", cname, f"Raw Cyrillic club in {pid}: {cname!r}")
                self.assertNotIn(
                    "fußballclub", cname.lower(), f"Raw Fußballclub club in {pid}: {cname!r}"
                )

        # Synthetic fixture: alias counts must merge before selecting primary_club
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            app_csv = os.path.join(tmpdir, "appearances.csv")
            clubs_csv = os.path.join(tmpdir, "clubs.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                    "901,Alias Perf Player,Austria,Midfield,Central Midfield,30000000,,10,2\n"
                    "902,Alias DC Player,Russia,Attack,Right Winger,25000000,,5,1\n"
                )

            # 901 has 30 apps at Fußballclub Red Bull Salzburg + 25 apps at Red Bull Salzburg (=55)
            # vs 40 apps at Ajax -> merged Red Bull Salzburg must win primary_club!
            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "901,Fußballclub Red Bull Salzburg,30,10,5,2400\n"
                    "901,Red Bull Salzburg,25,8,4,2000\n"
                    "901,Ajax,40,5,6,3200\n"
                )

            # 902 has no player_performances rows; falls back to appearances.csv with Cyrillic Lokomotiv
            app_rows = ["player_id,player_club_id,minutes_played,goals,assists"]
            for _ in range(12):
                app_rows.append("902,932,80,1,0")
            for _ in range(10):
                app_rows.append("902,933,80,0,1")
            with open(app_csv, "w", encoding="utf-8") as f:
                f.write("\n".join(app_rows) + "\n")

            with open(clubs_csv, "w", encoding="utf-8") as f:
                f.write(
                    'club_id,name\n932,"Футбольный клуб ""Локомотив"" Москва"\n933,Lokomotiv Moscow\n'
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": app_csv,
                "clubs_csv": clubs_csv,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                p901 = agg.get_player_career_stats(901)
                self.assertEqual(p901["club"]["primary_club"], "Salzburg")
                self.assertEqual(p901["club"]["clubs"], ["Salzburg", "Ajax"])
                self.assertEqual(p901["club"]["distinct_clubs_count"], 2)

                p902 = agg.get_player_career_stats(902)
                self.assertEqual(p902["club"]["primary_club"], "Lokomotiv Moscow")
                self.assertEqual(p902["club"]["clubs"], ["Lokomotiv Moscow"])
                self.assertEqual(p902["club"]["distinct_clubs_count"], 1)

    def test_june_2026_reconciliation_canonical_names_and_cross_mode_parity(self):
        import csv

        # 1. Committed summary must have 0 canonical name drifts against all_players.json
        all_players_path = os.path.join(REPO_ROOT, "all_players.json")
        with open(all_players_path, encoding="utf-8") as f:
            all_players = json.load(f)
        canonical_by_pid = {
            str(p["player_id"]): p["Name"]
            for p in all_players
            if isinstance(p, dict) and p.get("player_id") is not None and p.get("Name")
        }
        drifts = [
            (pid, prof["name"], canonical_by_pid[pid])
            for pid, prof in self.profiles.items()
            if pid in canonical_by_pid and prof["name"] != canonical_by_pid[pid]
        ]
        self.assertEqual(drifts, [], f"Canonical display-name drifts remain: {drifts[:10]}")
        for pid, expected_name in (
            ("3176", "Eiður Guðjohnsen"),
            ("29035", "Éderson"),
            ("30739", "John Obi Mikel"),
            ("48859", "Simon Kjaer"),
            ("181778", "Emerson Palmieri"),
            ("435338", "Gabriel Magalhães"),
        ):
            self.assertEqual(self.profiles[pid]["name"], expected_name)

        # 2. Committed summary must have 0 goal or appearance inversions vs daily_scorers_games.csv
        scorers_csv = os.path.join(REPO_ROOT, "daily_scorers_games.csv")
        inversions = []
        with open(scorers_csv, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                pid = str(row.get("player_id") or "").strip()
                if pid not in self.profiles:
                    continue
                club = self.profiles[pid].get("club", {})
                ts_goals = int(row.get("goals") or 0)
                ts_apps = int(row.get("appearances") or 0)
                if ts_goals > int(club.get("goals") or 0):
                    inversions.append((pid, "goals", ts_goals, club.get("goals")))
                if ts_apps > int(club.get("appearances") or 0):
                    inversions.append((pid, "appearances", ts_apps, club.get("appearances")))
        self.assertEqual(inversions, [], f"Cross-mode inversions remain: {inversions[:10]}")

        # 3. Synthetic post-2025-09-30 appearances.csv reconciliation test
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            app_csv = os.path.join(tmpdir, "appearances.csv")
            clubs_csv = os.path.join(tmpdir, "clubs.csv")
            all_players_json = os.path.join(tmpdir, "all_players.json")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                    "777,Old Name,Brazil,Attack,Centre-Forward,50000000,,10,4\n"
                )
            with open(all_players_json, "w", encoding="utf-8") as f:
                json.dump([{"player_id": 777, "Name": "Canonical Name"}], f)

            # Historical performances through 2025-09-30 (verified minutes_played = 1800)
            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "777,Arsenal,20,8,3,1800\n"
                )
            with open(clubs_csv, "w", encoding="utf-8") as f:
                f.write("club_id,name\n11,Arsenal\n12,Arsenal U21\n13,Real Madrid\n")
            # appearances.csv has:
            # - pre-cutoff row (2025-08-15) already in perf -> not double-counted
            # - post-cutoff senior Arsenal row (2025-11-01) -> added (+1 app, +2 goals, +1 assist)
            # - post-cutoff youth Arsenal U21 row (2025-11-15) -> excluded
            # - post-cutoff new senior club Real Madrid row (2026-02-01) -> added & merged into clubs
            # - post-2026-06-30 row (2026-07-05) -> excluded by STATS_AS_OF_DATE cap
            with open(app_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,player_club_id,date,minutes_played,goals,assists\n"
                    "777,11,2025-08-15,90,1,0\n"
                    "777,11,2025-11-01,90,2,1\n"
                    "777,12,2025-11-15,90,5,0\n"
                    "777,13,2026-02-01,80,1,0\n"
                    "777,13,2026-07-05,90,9,0\n"
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": app_csv,
                "clubs_csv": clubs_csv,
                "all_clubs_json": None,
                "all_players_json": all_players_json,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                prof = agg.get_player_career_stats(777)
                self.assertEqual(prof["name"], "Canonical Name")
                self.assertEqual(prof["club"]["appearances"], 22)
                self.assertEqual(prof["club"]["goals"], 11)
                self.assertEqual(prof["club"]["assists"], 4)
                self.assertEqual(prof["club"]["minutes_played"], 1800 + 90 + 80)
                self.assertIn("Real Madrid", prof["club"]["clubs"])
                self.assertNotIn("Arsenal U21", prof["club"]["clubs"])
                self.assertEqual(prof["international"]["caps"], 10)
                self.assertEqual(prof["international"]["goals"], 4)

    def test_non_suffixed_reserve_filtering_and_canonical_dedup_regression(self):
        from scripts.alias_utils import (
            SENIOR_CLUB_ALLOWLIST,
            build_normalized_club_alias_map,
            canonical_club_name,
            get_club_alias_map,
            is_youth_or_reserve_club_name,
            load_aliases_config,
        )

        # 1. All 7 non-suffixed Spanish/Italian reserve clubs (accented & unaccented) must match
        for reserve in (
            "Bilbao Athletic",
            "Atlético Madrileño",
            "Atletico Madrileno",
            "Sevilla Atlético",
            "Sevilla Atletico",
            "Betis Deportivo Balompié",
            "Betis Deportivo Balompie",
            "RC Celta Fortuna",
            "Celta Fortuna",
            "Milan Futuro",
            "Rayo Cantabria",
        ):
            self.assertTrue(
                is_youth_or_reserve_club_name(reserve),
                f"Expected reserve club to be filtered: {reserve!r}",
            )

        # 2. All clubs in SENIOR_CLUB_ALLOWLIST must never be flagged
        for senior in SENIOR_CLUB_ALLOWLIST:
            self.assertFalse(
                is_youth_or_reserve_club_name(senior),
                f"Senior allowlisted club falsely flagged: {senior!r}",
            )

        # 3. Committed player_career_stats_summary.json must have 0 duplicate canonical clubs and 0 reserve clubs
        cfg = load_aliases_config()
        cmap = get_club_alias_map(cfg)
        nmap = build_normalized_club_alias_map(cmap)
        for pid, prof in self.profiles.items():
            club = prof.get("club") or {}
            clubs = club.get("clubs") or []
            self.assertEqual(
                club.get("distinct_clubs_count"),
                len(clubs),
                f"distinct_clubs_count mismatch for {pid} ({prof.get('name')})",
            )
            canons = [canonical_club_name(c, cmap, nmap) or c for c in clubs]
            self.assertEqual(
                len(set(canons)),
                len(clubs),
                f"Duplicate canonical clubs for {pid} ({prof.get('name')}): {clubs}",
            )
            for c in clubs:
                self.assertFalse(
                    is_youth_or_reserve_club_name(c),
                    f"Reserve club leaked into {pid} ({prof.get('name')}): {c!r}",
                )

        # 4. Specific acceptance profiles: Lewandowski (38253), Gravenberch (478573), Koke (74229)
        self.assertEqual(self.profiles["38253"]["club"]["distinct_clubs_count"], 5)
        self.assertEqual(self.profiles["478573"]["club"]["distinct_clubs_count"], 3)
        koke_clubs = self.profiles["74229"]["club"]["clubs"]
        self.assertEqual(koke_clubs, ["Atletico Madrid"])
        self.assertNotIn("Atlético Madrileño", koke_clubs)

        # 5. Synthetic aggregator fixture: non-suffixed reserve stats excluded & variants deduplicated
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            app_csv = os.path.join(tmpdir, "appearances.csv")
            clubs_csv = os.path.join(tmpdir, "clubs.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                    "950,Reserve Filter Test,Spain,Midfield,Central Midfield,40000000,,20,3\n"
                )
            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "950,Atlético de Madrid,50,5,10,4200\n"
                    "950,Atlético Madrileño,30,4,2,2500\n"
                    "950,Sevilla Atlético,10,1,0,800\n"
                    "950,Associazione Sportiva Roma,20,2,3,1600\n"
                    "950,Brugge KV,15,1,1,1200\n"
                )
            with open(app_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,player_club_id,date,minutes_played,goals,assists\n"
                    "950,1,2025-11-01,90,1,0\n"
                    "950,2,2025-11-10,90,2,1\n"
                )
            with open(clubs_csv, "w", encoding="utf-8") as f:
                f.write("club_id,name\n1,Atlético Madrid\n2,Bilbao Athletic\n")

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": app_csv,
                "clubs_csv": clubs_csv,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                p950 = agg.get_player_career_stats(950)
                self.assertEqual(
                    p950["club"]["appearances"], 86
                )  # 50+20+15 + 1 post (excl reserves)
                self.assertEqual(p950["club"]["goals"], 9)  # 5+2+1 + 1 post
                self.assertEqual(p950["club"]["clubs"], ["Atletico Madrid", "Roma", "Club Brugge"])
                self.assertEqual(p950["club"]["distinct_clubs_count"], 3)
                self.assertEqual(p950["club"]["primary_club"], "Atletico Madrid")

    def test_martj42_nationality_normalization_aliases_token_order_and_homonym_rejection(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            all_players_json = os.path.join(tmpdir, "all_players.json")
            aliases_cfg_json = os.path.join(tmpdir, "aliases_config.json")
            goals_csv = os.path.join(tmpdir, "goalscorers.csv")
            results_csv = os.path.join(tmpdir, "results.csv")

            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals,date_of_birth\n"
                    "37304,Shane Long,Ireland,Attack,Centre-Forward,12000000,,88,17,1987-01-22\n"
                    "91845,Heung-min Son,Korea South,Attack,Left Winger,90000000,,135,51,1992-07-08\n"
                    "140436,Lei Wu,China,Attack,Right Winger,10000000,,99,36,1991-11-19\n"
                    "50935,Chicharito,Mexico,Attack,Centre-Forward,25000000,,109,52,1988-06-01\n"
                    "8019,Simao,Portugal,Attack,Left Winger,22000000,,85,22,1979-10-31\n"
                    "129473,Rafinha,Brazil,Midfield,Central Midfield,28000000,,10,5,1993-02-12\n"
                    "40995,Neven Subotic,Germany,Defender,Centre-Back,20000000,,36,2,1988-12-10\n"
                    "9001,Kim Min-jae,South Korea,Defender,Centre-Back,50000000,,50,5,1996-11-15\n"
                    "9002,Min-jae Kim,South Korea,Midfield,Central Midfield,10000000,,20,5,1995-03-10\n"
                    "9003,Alpha Striker,Spain,Attack,Centre-Forward,30000000,,25,8,1994-05-01\n"
                    "9004,Beta Striker,Spain,Attack,Centre-Forward,25000000,,20,6,1994-06-01\n"
                )

            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "37304,Southampton,200,40,20,14000\n"
                    "91845,Tottenham Hotspur,400,160,80,32000\n"
                    "140436,Espanyol,120,20,5,8000\n"
                    "50935,Manchester United,150,59,20,10000\n"
                    "8019,Benfica,200,80,40,16000\n"
                    "129473,Barcelona,100,15,10,7000\n"
                    "40995,Borussia Dortmund,250,18,5,20000\n"
                    "9001,Bayern Munich,100,5,2,8500\n"
                    "9002,FC Seoul,100,10,5,8000\n"
                    "9003,Valencia,150,40,10,12000\n"
                    "9004,Sevilla,150,35,10,12000\n"
                )

            with open(all_players_json, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"player_id": 37304, "Name": "Shane Long", "Nationality": "Ireland"},
                        {
                            "player_id": 91845,
                            "Name": "Heung-min Son",
                            "Nationality": "South Korea",
                            "Aliases": ["Son Heung-min"],
                        },
                        {"player_id": 140436, "Name": "Lei Wu", "Nationality": "China"},
                        {
                            "player_id": 50935,
                            "Name": "Chicharito",
                            "Nationality": "Mexico",
                            "Aliases": ["Javier Hernández"],
                        },
                        {
                            "player_id": 8019,
                            "Name": "Simão",
                            "Nationality": "Portugal",
                            "Aliases": ["Simão Sabrosa"],
                        },
                        {"player_id": 129473, "Name": "Rafinha", "Nationality": "Brazil"},
                        {"player_id": 40995, "Name": "Neven Subotic", "Nationality": "Germany"},
                        {"player_id": 9001, "Name": "Kim Min-jae", "Nationality": "South Korea"},
                        {"player_id": 9002, "Name": "Min-jae Kim", "Nationality": "South Korea"},
                        {
                            "player_id": 9003,
                            "Name": "Alpha Striker",
                            "Nationality": "Spain",
                            "Aliases": ["El Matador"],
                        },
                        {
                            "player_id": 9004,
                            "Name": "Beta Striker",
                            "Nationality": "Spain",
                            "Aliases": ["El Matador"],
                        },
                    ],
                    f,
                )

            with open(aliases_cfg_json, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "version": 1,
                        "clubs": {"groups": []},
                        "players": {
                            "groups": [
                                {
                                    "display_name": "Rafinha",
                                    "player_id": 129473,
                                    "aliases": ["Rafael Alcântara"],
                                    "hidden": False,
                                }
                            ],
                            "hidden": [],
                        },
                    },
                    f,
                )

            with open(results_csv, "w", encoding="utf-8") as f:
                f.write(
                    "date,home_team,away_team,tournament\n"
                    "2015-10-08,Republic of Ireland,Germany,UEFA Euro qualification\n"
                    "2018-06-27,South Korea,Germany,FIFA World Cup\n"
                    "2021-10-07,China PR,Vietnam,FIFA World Cup qualification\n"
                    "2010-06-17,Mexico,France,FIFA World Cup\n"
                    "2010-06-21,Portugal,North Korea,FIFA World Cup\n"
                    "2016-06-08,Brazil,Haiti,Copa América\n"
                    "2009-06-10,Serbia,Faroe Islands,FIFA World Cup qualification\n"
                    "2023-06-16,South Korea,Peru,Friendly\n"
                    "2023-09-08,Spain,Georgia,UEFA Euro qualification\n"
                )

            with open(goals_csv, "w", encoding="utf-8") as f:
                f.write(
                    "date,home_team,away_team,team,scorer,minute,own_goal,penalty\n"
                    "2015-10-08,Republic of Ireland,Germany,Republic of Ireland,Shane Long,70,False,False\n"
                    "2018-06-27,South Korea,Germany,South Korea,Son Heung-min,90,False,False\n"
                    "2021-10-07,China PR,Vietnam,China PR,Wu Lei,75,False,False\n"
                    "2010-06-17,Mexico,France,Mexico,Javier Hernández,64,False,False\n"
                    "2010-06-21,Portugal,North Korea,Portugal,Simão Sabrosa,53,False,False\n"
                    "2016-06-08,Brazil,Haiti,Brazil,Rafael Alcântara,58,False,False\n"
                    "2009-06-10,Serbia,Faroe Islands,Serbia,Neven Subotic,62,False,False\n"
                    "2023-06-16,South Korea,Peru,South Korea,Jae Kim Min,44,False,False\n"
                    "2023-09-08,Spain,Georgia,Spain,El Matador,22,False,False\n"
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "appearances_csv": None,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": all_players_json,
                "aliases_config_json": aliases_cfg_json,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": goals_csv,
                "results_csv": results_csv,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)

                # Republic of Ireland -> Ireland normalization
                shane = agg.get_player_career_stats(37304)
                self.assertEqual(shane["international"]["qualifier_goals"], 1)

                # East Asian token-order swaps (and China PR -> China normalization)
                son = agg.get_player_career_stats(91845)
                self.assertEqual(son["international"]["world_cup_goals"], 1)
                wu = agg.get_player_career_stats(140436)
                self.assertEqual(wu["international"]["qualifier_goals"], 1)

                # all_players.json Aliases
                chicharito = agg.get_player_career_stats(50935)
                self.assertEqual(chicharito["international"]["world_cup_goals"], 1)
                simao = agg.get_player_career_stats(8019)
                self.assertEqual(simao["international"]["world_cup_goals"], 1)

                # data/aliases_config.json players.groups
                rafinha = agg.get_player_career_stats(129473)
                self.assertEqual(rafinha["international"]["copa_america_goals"], 1)

                # VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST (Germany citizenship, Serbia caps/goals)
                subotic = agg.get_player_career_stats(40995)
                self.assertEqual(subotic["international"]["qualifier_goals"], 1)

                # Homonym rejection: colliding token-order permutation must be rejected for both
                kmj1 = agg.get_player_career_stats(9001)
                kmj2 = agg.get_player_career_stats(9002)
                self.assertEqual(kmj1["international"]["friendly_goals"], 0)
                self.assertEqual(kmj2["international"]["friendly_goals"], 0)

                # Homonym rejection: colliding alias on same team must be rejected for both
                alpha = agg.get_player_career_stats(9003)
                beta = agg.get_player_career_stats(9004)
                self.assertEqual(alpha["international"]["qualifier_goals"], 0)
                self.assertEqual(beta["international"]["qualifier_goals"], 0)

    def test_committed_summary_zero_dropped_nationalities_and_recovered_scorers(self):
        sub_keys = (
            "world_cup_goals",
            "euro_goals",
            "copa_america_goals",
            "qualifier_goals",
            "friendly_goals",
        )
        by_nat: dict[str, list[int]] = {}
        for prof in self.profiles.values():
            intl = prof.get("international") or {}
            if intl.get("goals", 0) >= 5:
                nat = str(prof.get("nationality") or "").strip()
                if nat and nat.lower() != "unknown":
                    counts = by_nat.setdefault(nat, [0, 0])
                    counts[0] += 1
                    if sum(intl.get(k, 0) for k in sub_keys) == 0:
                        counts[1] += 1

        dropped_nats = {
            nat: tuple(counts)
            for nat, counts in by_nat.items()
            if counts[0] >= 5 and counts[1] == counts[0]
        }
        self.assertEqual(
            dropped_nats,
            {},
            f"Nationalities with >=5 scorers still have 100% all-zero tournament breakdowns: {dropped_nats}",
        )

        # Known alias and token-order scorers must have verified non-zero tournament breakdowns
        for pid, expected_name in (
            ("91845", "Heung-min Son"),
            ("50935", "Chicharito"),
            ("140436", "Lei Wu"),
            ("8019", "Simão"),
            ("37304", "Shane Long"),
            ("2904", "Rafa Márquez"),
        ):
            self.assertIn(pid, self.profiles, f"Missing expected scorer {expected_name} ({pid})")
            prof = self.profiles[pid]
            sub_total = sum((prof.get("international") or {}).get(k, 0) for k in sub_keys)
            self.assertGreater(
                sub_total,
                0,
                f"Expected non-zero tournament breakdown for {expected_name} ({pid}), got {prof.get('international')}",
            )

    def test_peak_market_value_fallbacks_and_null_normalization(self):
        """Missing highest_market_value_in_eur falls back to market_value_in_eur, player_valuations.csv, then None (never 0.0)."""
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            valuations_csv = os.path.join(tmpdir, "player_valuations.csv")
            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,market_value_in_eur,image_url,"
                    "international_caps,international_goals\n"
                    "961,Peak Direct,Spain,Attack,Centre-Forward,25000000,10000000,,10,2\n"
                    "962,Fallback Current,Germany,Midfield,Central Midfield,,4500000,,5,0\n"
                    "963,Fallback Valuations,Italy,Defender,Centre-Back,0,,,12,1\n"
                    "964,Unverified Null,France,Attack,Right Winger,,,,0,0\n"
                )
            with open(valuations_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,date,market_value_in_eur\n"
                    "963,2022-06-01,2000000\n"
                    "963,2023-06-01,7500000\n"
                    "964,2023-06-01,0\n"
                )

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "player_valuations_csv": valuations_csv,
                "appearances_csv": None,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": None,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                self.assertEqual(agg.get_player_career_stats(961)["peak_market_value"], 25000000.0)
                self.assertEqual(agg.get_player_career_stats(962)["peak_market_value"], 4500000.0)
                self.assertEqual(agg.get_player_career_stats(963)["peak_market_value"], 7500000.0)
                self.assertIsNone(agg.get_player_career_stats(964)["peak_market_value"])

    def test_club_stats_source_and_completeness_metadata(self):
        """get_player_career_stats emits deterministic club_stats_source and club_stats_completeness."""
        with tempfile.TemporaryDirectory() as tmpdir:
            players_csv = os.path.join(tmpdir, "players.csv")
            perf_csv = os.path.join(tmpdir, "player_performances.csv")
            app_csv = os.path.join(tmpdir, "appearances.csv")
            with open(players_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,image_url,international_caps,international_goals\n"
                    "971,Complete Salimt,Spain,Attack,Centre-Forward,30000000,,20,5\n"
                    "972,Fallback DC,Sweden,Midfield,Central Midfield,10000000,,100,15\n"
                    "973,No Club Data,France,Defender,Centre-Back,5000000,,10,0\n"
                )
            with open(perf_csv, "w", encoding="utf-8") as f:
                f.write(
                    "player_id,team_name,nb_on_pitch,goals,assists,minutes_played\n"
                    "971,Arsenal,120,40,15,9600\n"
                )
            with open(app_csv, "w", encoding="utf-8") as f:
                f.write("player_id,minutes_played,goals,assists\n972,90,1,0\n972,80,0,1\n")

            paths = {
                "cache_json": os.path.join(tmpdir, "nonexistent_cache.json"),
                "players_csv": players_csv,
                "player_valuations_csv": None,
                "appearances_csv": app_csv,
                "clubs_csv": None,
                "all_clubs_json": None,
                "all_players_json": None,
                "player_performances_csv": perf_csv,
                "player_national_performances_csv": None,
                "goalscorers_csv": None,
                "results_csv": None,
            }

            agg = PlayerStatsAggregator(lazy_load=True)
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.load_data(force_reload=True)
                p971 = agg.get_player_career_stats(971)
                p972 = agg.get_player_career_stats(972)
                p973 = agg.get_player_career_stats(973)
                self.assertEqual(p971["club_stats_source"], "salimt_player_performances")
                self.assertEqual(p971["club_stats_completeness"], "complete")
                self.assertEqual(p972["club_stats_source"], "davidcariboo_appearances_post_2012")
                self.assertEqual(p972["club_stats_completeness"], "partial_post_2012")
                self.assertEqual(p973["club_stats_source"], "none")
                self.assertEqual(p973["club_stats_completeness"], "incomplete")


if __name__ == "__main__":
    unittest.main()
