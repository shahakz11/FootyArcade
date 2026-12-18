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

    def test_h2h_comparison_generation(self):
        h2h = self.aggregator.compare_players("Eden Hazard", "Neymar")
        self.assertIsNotNone(h2h)
        self.assertIn("player_a", h2h)
        self.assertIn("player_b", h2h)
        self.assertIn("metrics", h2h)
        self.assertGreaterEqual(len(h2h["metrics"]), 5)

        # Ensure winners are assigned
        for metric in h2h["metrics"]:
            self.assertIn(metric["winner"], ["a", "b", "tie"])

    def test_find_h2h_matchups(self):
        matchups = self.aggregator.find_h2h_matchups(
            position="Attack", anchor_stat="total_goals", tolerance=0.20, limit=5
        )
        self.assertIsInstance(matchups, list)
        self.assertGreater(len(matchups), 0)
        for pair in matchups:
            self.assertIn("player_a", pair)
            self.assertIn("player_b", pair)
            self.assertLessEqual(pair["diff_pct"], 20.0)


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

    def test_export_summary_cache_preserves_curated_overrides_and_exact_count(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            agg, paths = self._build_fixture_aggregator(tmpdir)
            out_json = os.path.join(tmpdir, "summary.json")
            with patch.object(agg, "_resolve_paths", return_value=paths):
                agg.export_summary_cache(output_path=out_json)

            with open(out_json, "r", encoding="utf-8") as f:
                payload = json.load(f)

            self.assertEqual(payload["count"], len(payload["profiles"]))
            # Thierry Henry (3207) curated legend override must be preserved
            self.assertIn("3207", payload["profiles"])
            henry = payload["profiles"]["3207"]
            self.assertEqual(henry["name"], "Thierry Henry")
            self.assertEqual(henry["club"]["mins_per_ga"], henry["overall"]["mins_per_ga"])
            self.assertEqual(henry["club"]["mins_per_ga"], 120.2)


class TestSummaryDatasetIntegrity(unittest.TestCase):
    """Dataset integrity audit over committed data/player_career_stats_summary.json."""

    @classmethod
    def setUpClass(cls):
        with open(SUMMARY_JSON_PATH, "r", encoding="utf-8") as f:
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


if __name__ == "__main__":
    unittest.main()
