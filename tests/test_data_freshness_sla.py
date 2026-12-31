"""Unit tests for scripts/check_data_freshness.py."""

import datetime
import json
import tempfile
import unittest
from pathlib import Path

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

    def test_transfer_csv_age_classification(self):
        today = datetime.date(2026, 12, 31)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nTest Player,2026-08-15\n", encoding="utf-8"
            )
            res_ok = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_ok["status"], "ok")
            self.assertEqual(res_ok["rows"], 1)

            (root / "daily_transfer_games.csv").write_text(
                "player_name,transfer_date\nOld Player,2025-06-01\n", encoding="utf-8"
            )
            res_breach = check_data_freshness._check_transfer_csv(today, root)
            self.assertEqual(res_breach["status"], "breach")

    def test_live_repo_evaluate_freshness_returns_structured_report(self):
        report = check_data_freshness.evaluate_freshness(today=datetime.date(2026, 12, 31))
        self.assertEqual(len(report["checks"]), 5)
        self.assertIn("breaches", report)
        self.assertIn("warnings", report)


if __name__ == "__main__":
    unittest.main()
