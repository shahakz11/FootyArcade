#!/usr/bin/env python3
"""Unit tests for outreach attribution fetching and Stitch Loop stream reporting."""

import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import fetch_analytics  # noqa: E402
import send_stitch_loop_streams  # noqa: E402


class FakeHttpResponse:
    def __init__(self, body_dict):
        self._raw = json.dumps(body_dict).encode("utf-8")

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class TestOutreachAttributionReporting(unittest.TestCase):
    def test_fetch_outreach_attribution_missing_token_returns_unavailable(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            result = fetch_analytics.fetch_outreach_attribution()
        self.assertFalse(result["available"])
        self.assertEqual(result["reason"], "missing_config")
        self.assertEqual(result["totals"]["cookieless_landings"], 0)
        self.assertEqual(result["totals"]["consented_visits"], 0)
        self.assertEqual(result["totals"]["game_starts"], 0)
        self.assertEqual(result["totals"]["press_kit_downloads"], 0)

    def test_fetch_outreach_attribution_posts_admin_token_and_parses_rollup(self):
        sample_response = {
            "status": "success",
            "generatedAt": "2026-12-22T12:00:00.000Z",
            "totals": {
                "cookieless_landings": 14,
                "consented_visits": 6,
                "game_starts": 4,
                "press_kit_downloads": 2,
                "active_partners": 2,
                "active_campaigns": 2,
                "last_referral_at": "2026-12-22T11:55:00.000Z",
            },
            "partners": [
                {
                    "utm_source": "the_athletic",
                    "cookieless_landings": 10,
                    "consented_visits": 4,
                    "game_starts": 3,
                    "press_kit_downloads": 1,
                    "last_referral_at": "2026-12-22T11:55:00.000Z",
                },
                {
                    "utm_source": "panenka",
                    "cookieless_landings": 4,
                    "consented_visits": 2,
                    "game_starts": 1,
                    "press_kit_downloads": 1,
                    "last_referral_at": "2026-12-21T09:00:00.000Z",
                },
            ],
            "bySegment": [
                {
                    "utm_source": "the_athletic",
                    "utm_campaign": "partner_outreach_en",
                    "utm_content": "hero_cta",
                    "cookieless_landings": 10,
                    "consented_visits": 4,
                    "game_starts": 3,
                    "press_kit_downloads": 1,
                    "last_referral_at": "2026-12-22T11:55:00.000Z",
                }
            ],
        }

        captured_req = {}

        def fake_urlopen(req, timeout=15):
            captured_req["url"] = req.full_url
            captured_req["method"] = req.get_method()
            captured_req["body"] = json.loads(req.data.decode("utf-8"))
            return FakeHttpResponse(sample_response)

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            result = fetch_analytics.fetch_outreach_attribution(
                webhook_url="https://script.google.com/macros/s/test/exec",
                admin_token="secret-admin-token",
            )

        self.assertEqual(captured_req["url"], "https://script.google.com/macros/s/test/exec")
        self.assertEqual(captured_req["method"], "POST")
        self.assertEqual(
            captured_req["body"],
            {"type": "get_outreach_attribution", "adminToken": "secret-admin-token"},
        )
        self.assertTrue(result["available"])
        self.assertEqual(result["totals"]["cookieless_landings"], 14)
        self.assertEqual(result["totals"]["consented_visits"], 6)
        self.assertEqual(result["totals"]["game_starts"], 4)
        self.assertEqual(result["totals"]["press_kit_downloads"], 2)
        self.assertEqual(len(result["partners"]), 2)
        self.assertEqual(len(result["by_segment"]), 1)

    def test_analyze_outreach_attribution_prints_summary(self):
        fake_data = {
            "available": True,
            "generated_at": "2026-12-22T12:00:00.000Z",
            "totals": {
                "cookieless_landings": 9,
                "consented_visits": 3,
                "game_starts": 2,
                "press_kit_downloads": 1,
                "active_partners": 1,
                "active_campaigns": 1,
                "last_referral_at": "2026-12-22T11:00:00.000Z",
            },
            "partners": [
                {
                    "utm_source": "the_athletic",
                    "cookieless_landings": 9,
                    "consented_visits": 3,
                    "game_starts": 2,
                    "press_kit_downloads": 1,
                }
            ],
            "by_segment": [],
        }
        buf = io.StringIO()
        with (
            mock.patch.object(
                fetch_analytics, "fetch_outreach_attribution", return_value=fake_data
            ),
            mock.patch("sys.stdout", buf),
        ):
            fetch_analytics.analyze_outreach_attribution()
        output = buf.getvalue()
        self.assertIn("OUTREACH REFERRAL & CONVERSION ATTRIBUTION", output)
        self.assertIn("Cookieless Landings:   9", output)
        self.assertIn("Consented Visits:      3", output)
        self.assertIn("the_athletic", output)

    def test_send_stitch_loop_streams_includes_live_attribution_and_csv_counts(self):
        fake_attribution = {
            "available": True,
            "generated_at": "2026-12-22T12:00:00.000Z",
            "totals": {
                "cookieless_landings": 21,
                "consented_visits": 7,
                "game_starts": 5,
                "press_kit_downloads": 3,
                "active_partners": 2,
                "active_campaigns": 2,
                "last_referral_at": "2026-12-22T11:59:00.000Z",
            },
            "partners": [
                {
                    "utm_source": "panenka",
                    "cookieless_landings": 5,
                    "consented_visits": 2,
                    "game_starts": 1,
                    "press_kit_downloads": 1,
                },
                {
                    "utm_source": "the_athletic",
                    "cookieless_landings": 16,
                    "consented_visits": 5,
                    "game_starts": 4,
                    "press_kit_downloads": 2,
                },
            ],
            "by_segment": [],
        }

        with mock.patch.object(
            send_stitch_loop_streams,
            "fetch_outreach_attribution",
            return_value=fake_attribution,
        ):
            stream = send_stitch_loop_streams.collect_shorts_and_outreach()

        self.assertEqual(stream["dataSource"], "football-shorts-and-outreach")
        data = stream["data"]
        self.assertIn("outreach_leads", data)
        self.assertIn("english_rows", data["outreach_leads"])
        self.assertIn("spanish_rows", data["outreach_leads"])
        self.assertIn("outreach_attribution", data)
        attr = data["outreach_attribution"]
        self.assertTrue(attr["available"])
        self.assertEqual(attr["totals"]["cookieless_landings"], 21)
        self.assertEqual(attr["totals"]["consented_visits"], 7)
        self.assertEqual(attr["totals"]["game_starts"], 5)
        self.assertEqual(attr["totals"]["press_kit_downloads"], 3)
        self.assertEqual(attr["top_partners"][0]["utm_source"], "the_athletic")


if __name__ == "__main__":
    unittest.main()
