"""Unit tests for scripts/check_data_freshness.py."""

import datetime
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scripts import check_data_freshness


class TestDataFreshnessSla(unittest.TestCase):
    def test_fixtures_calendar_horizon_classification(self):
        today = datetime.date(2026, 12, 31)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()

            # Healthy (> 60 days ahead)
            (root / "data" / "fixtures_calendar.json").write_text(
                json.dumps({"fixtures": [{"date": "2027-06-01"}]}), encoding="utf-8"
            )
            res_ok = check_data_freshness._check_fixtures_calendar(today, root)
            self.assertEqual(res_ok["status"], "ok")

            # Warn (21..59 days ahead)
            (root / "data" / "fixtures_calendar.json").write_text(
                json.dumps({"fixtures": [{"date": "2027-01-30"}]}), encoding="utf-8"
            )
            res_warn = check_data_freshness._check_fixtures_calendar(today, root)
            self.assertEqual(res_warn["status"], "warn")

            # Breach (< 21 days ahead)
            (root / "data" / "fixtures_calendar.json").write_text(
                json.dumps({"fixtures": [{"date": "2027-01-05"}]}), encoding="utf-8"
            )
            res_breach = check_data_freshness._check_fixtures_calendar(today, root)
            self.assertEqual(res_breach["status"], "breach")

    def test_transfer_csv_age_classification_tightened_thresholds(self):
        today = datetime.date(2027, 1, 1)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            # Exactly 120 days old -> ok
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nFresh Player,2026-09-03\n", encoding="utf-8"
            )
            res_ok = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_ok["status"], "ok")
            self.assertEqual(res_ok["age_days"], 120)
            self.assertEqual(res_ok["rows"], 1)

            # 121 days old -> warn
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nAging Player,2026-09-02\n", encoding="utf-8"
            )
            res_warn_low = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_warn_low["status"], "warn")
            self.assertEqual(res_warn_low["age_days"], 121)

            # Exactly 210 days old -> warn
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nBoundary Player,2026-06-05\n", encoding="utf-8"
            )
            res_warn_high = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_warn_high["status"], "warn")
            self.assertEqual(res_warn_high["age_days"], 210)

            # 211 days old -> breach (tightened from 365)
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nStale Player,2026-06-04\n", encoding="utf-8"
            )
            res_breach = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_breach["status"], "breach")
            self.assertEqual(res_breach["age_days"], 211)

            # 328 days old (2026-02-07 on 2027-01-01) -> breach
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nFeb Player,2026-02-07\n", encoding="utf-8"
            )
            res_328 = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_328["status"], "breach")
            self.assertEqual(res_328["age_days"], 328)

    def test_newly_audited_daily_csv_and_json_datasets(self):
        today = datetime.date(2027, 1, 1)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()

            # Timestamped transfer_date format (daily_destination_games.csv)
            (root / "daily_destination_games.csv").write_text(
                "player_name,transfer_date\nPlayer A,2026-06-28 00:00:00\n",
                encoding="utf-8",
            )
            dest = check_data_freshness._check_dated_csv(
                "daily_destination_games.csv", "transfer_date", today, root
            )
            self.assertEqual(dest["status"], "warn")
            self.assertEqual(dest["latest_date"], "2026-06-28")
            self.assertEqual(dest["age_days"], 187)

            # daily_nationality_transfer_games.csv
            (root / "daily_nationality_transfer_games.csv").write_text(
                "player_name,transfer_date\nPlayer B,2026-10-01\n",
                encoding="utf-8",
            )
            nat = check_data_freshness._check_dated_csv(
                "daily_nationality_transfer_games.csv", "transfer_date", today, root
            )
            self.assertEqual(nat["status"], "ok")
            self.assertEqual(nat["latest_date"], "2026-10-01")

            # daily_linem_up_games.csv (230 days old -> breach)
            (root / "daily_linem_up_games.csv").write_text(
                "game_day,date\n1,2026-05-16\n",
                encoding="utf-8",
            )
            linemup_csv = check_data_freshness._check_dated_csv(
                "daily_linem_up_games.csv", "date", today, root
            )
            self.assertEqual(linemup_csv["status"], "breach")
            self.assertEqual(linemup_csv["age_days"], 230)

            # data/daily_linem_up_games.json (230 days old -> breach)
            (root / "data" / "daily_linem_up_games.json").write_text(
                json.dumps([{"game_day": 1, "date": "2026-05-16"}]),
                encoding="utf-8",
            )
            linemup_json = check_data_freshness._check_dated_json_records(
                "data/daily_linem_up_games.json", "date", today, root
            )
            self.assertEqual(linemup_json["status"], "breach")
            self.assertEqual(linemup_json["latest_date"], "2026-05-16")
            self.assertEqual(linemup_json["age_days"], 230)

    def test_json_as_of_date_ignores_recent_git_commit_and_mtime(self):
        today = datetime.date(2027, 1, 1)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "data" / "player_career_stats_summary.json").write_text(
                json.dumps({"version": 1, "as_of_date": "2026-06-30", "profiles": {}}),
                encoding="utf-8",
            )
            (root / "data" / "wikidata_career_backfill.json").write_text(
                json.dumps({"version": 1, "as_of_date": "2025-09-30", "players": {}}),
                encoding="utf-8",
            )

            # Simulate a brand-new git commit on today's date; content as_of_date must still win.
            with mock.patch.object(
                check_data_freshness, "_git_last_commit_date", return_value=today
            ):
                stats_res = check_data_freshness._check_json_as_of_date(
                    "data/player_career_stats_summary.json", today, root
                )
                self.assertEqual(stats_res["status"], "warn")
                self.assertEqual(stats_res["date_source"], "as_of_date")
                self.assertEqual(stats_res["latest_date"], "2026-06-30")
                self.assertEqual(stats_res["age_days"], 185)

                wiki_res = check_data_freshness._check_json_as_of_date(
                    "data/wikidata_career_backfill.json", today, root
                )
                self.assertEqual(wiki_res["status"], "breach")
                self.assertEqual(wiki_res["date_source"], "as_of_date")
                self.assertEqual(wiki_res["latest_date"], "2025-09-30")
                self.assertEqual(wiki_res["age_days"], 458)

    def test_json_as_of_date_missing_and_undated_diagnostic_metadata(self):
        today = datetime.date(2027, 1, 1)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "data" / "required.json").write_text(json.dumps({"count": 1}), encoding="utf-8")
            (root / "all_players.json").write_text(
                json.dumps([{"Name": "Erling Haaland"}]), encoding="utf-8"
            )

            req_res = check_data_freshness._check_json_as_of_date(
                "data/required.json", today, root, require_as_of_date=True
            )
            self.assertEqual(req_res["status"], "breach")
            self.assertEqual(req_res["date_source"], "none")

            with mock.patch.object(
                check_data_freshness, "_git_last_commit_date", return_value=today
            ):
                undated_res = check_data_freshness._check_json_as_of_date(
                    "all_players.json", today, root, require_as_of_date=False
                )
                self.assertEqual(undated_res["status"], "warn")
                self.assertEqual(undated_res["date_source"], "none")
                self.assertEqual(undated_res["git_last_commit_date"], today.isoformat())
                self.assertNotIn("latest_date", undated_res)

    def test_games_json_freshness_parity_flags_lag(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "games.json").write_text(
                json.dumps(
                    [
                        {"id": "top_transfers", "freshnessDate": "June 2026"},
                        {"id": "transfer_destination", "freshnessDate": "June 2026"},
                        {"id": "linem_up", "freshnessDate": "June 2026"},
                    ]
                ),
                encoding="utf-8",
            )

            # Aligned within 45 days -> ok
            ok_checks = [
                {"dataset": "daily_transfer_games.csv", "latest_date": "2026-05-01"},
                {"dataset": "daily_nationality_transfer_games.csv", "latest_date": "2026-06-28"},
                {"dataset": "daily_destination_games.csv", "latest_date": "2026-06-28"},
                {"dataset": "daily_linem_up_games.csv", "latest_date": "2026-05-16"},
                {"dataset": "data/daily_linem_up_games.json", "latest_date": "2026-05-16"},
            ]
            res_ok = check_data_freshness._check_games_json_freshness_parity(ok_checks, root)
            self.assertEqual(res_ok["status"], "ok")
            self.assertEqual(res_ok["mismatches"], [])

            # 60-day lag (2026-04-02 vs June 2026 -> 60 days) -> warn
            warn_checks = [
                {"dataset": "daily_transfer_games.csv", "latest_date": "2026-04-02"},
                {"dataset": "daily_destination_games.csv", "latest_date": "2026-06-28"},
                {"dataset": "daily_linem_up_games.csv", "latest_date": "2026-05-16"},
            ]
            res_warn = check_data_freshness._check_games_json_freshness_parity(warn_checks, root)
            self.assertEqual(res_warn["status"], "warn")
            self.assertEqual(len(res_warn["mismatches"]), 1)
            self.assertEqual(res_warn["mismatches"][0]["game_id"], "top_transfers")
            self.assertEqual(res_warn["mismatches"][0]["lag_days"], 60)

            # 114-day lag (2026-02-07 vs June 2026 -> 114 days) -> breach
            breach_checks = [
                {"dataset": "daily_transfer_games.csv", "latest_date": "2026-02-07"},
                {"dataset": "daily_destination_games.csv", "latest_date": "2026-06-28"},
                {"dataset": "daily_linem_up_games.csv", "latest_date": "2026-05-16"},
            ]
            res_breach = check_data_freshness._check_games_json_freshness_parity(
                breach_checks, root
            )
            self.assertEqual(res_breach["status"], "breach")
            self.assertEqual(res_breach["mismatches"][0]["game_id"], "top_transfers")
            self.assertEqual(res_breach["mismatches"][0]["lag_days"], 114)

    def test_workflow_enforces_fail_on_breach_on_schedule(self):
        workflow_path = (
            Path(__file__).resolve().parent.parent / ".github/workflows/data_freshness_sla.yml"
        )
        content = workflow_path.read_text(encoding="utf-8")
        self.assertIn("default: true", content)
        self.assertIn("github.event_name == 'schedule' || inputs.fail_on_breach", content)
        self.assertIn("--fail-on-breach", content)

    def test_live_repo_evaluate_freshness_returns_structured_report(self):
        report = check_data_freshness.evaluate_freshness(today=datetime.date(2027, 1, 1))
        self.assertEqual(len(report["checks"]), 11)
        self.assertIn("breaches", report)
        self.assertIn("warnings", report)

        by_dataset = {c["dataset"]: c for c in report["checks"]}
        for expected in (
            "data/fixtures_calendar.json",
            "daily_transfer_games.csv",
            "daily_destination_games.csv",
            "daily_nationality_transfer_games.csv",
            "daily_linem_up_games.csv",
            "data/daily_linem_up_games.json",
            "data/player_career_stats_summary.json",
            "data/wikidata_career_backfill.json",
            "all_players.json",
            "historical_careers.json",
            "games.json",
        ):
            self.assertIn(expected, by_dataset)

        self.assertEqual(by_dataset["daily_transfer_games.csv"]["status"], "breach")
        self.assertEqual(
            by_dataset["data/player_career_stats_summary.json"]["date_source"], "as_of_date"
        )
        self.assertEqual(
            by_dataset["data/wikidata_career_backfill.json"]["date_source"], "as_of_date"
        )
        self.assertEqual(by_dataset["data/wikidata_career_backfill.json"]["status"], "breach")


if __name__ == "__main__":
    unittest.main()
