#!/usr/bin/env python3
"""Unit tests for outreach attribution fetching and Stitch Loop stream reporting."""

import http.server
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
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

    def test_summarize_social_items_computes_engagement_and_timing_buckets(self):
        items = [
            {
                "title": "Evening Short",
                "views": 4000,
                "likes": 250,
                "comments": 18,
                "publishedAt": "2026-12-20T19:30:00Z",  # Sunday, 18-23_utc
            },
            {
                "title": "Morning Short",
                "views": 1000,
                "likes": 50,
                "comments": 4,
                "publishedAt": "2026-12-21T09:00:00Z",  # Monday, 06-11_utc
            },
        ]
        summary = send_stitch_loop_streams._summarize_social_items(items, "youtube")
        self.assertEqual(summary["total_views"], 5000)
        self.assertEqual(summary["avg_views"], 2500.0)
        self.assertEqual(summary["total_likes"], 300)
        self.assertEqual(summary["by_weekday"]["Sun"]["posts"], 1)
        self.assertEqual(summary["by_weekday"]["Sun"]["avg_views"], 4000.0)
        self.assertEqual(summary["by_weekday"]["Tue"]["posts"], 0)
        self.assertEqual(summary["by_utc_hour_bucket"]["18-23_utc"]["avg_views"], 4000.0)
        self.assertEqual(summary["by_utc_hour_bucket"]["06-11_utc"]["avg_views"], 1000.0)
        self.assertEqual(summary["top_performers"][0]["label"], "Evening Short")

    def test_extract_low_ctr_pages_filters_and_sorts_by_impressions(self):
        pages = [
            {"page": "https://playmaker.best/es/", "impressions": 348, "ctr": 0.0},
            {
                "page": "https://playmaker.best/games/played_with.html",
                "impressions": 48,
                "ctr": 0.0,
            },
            {
                "page": "https://playmaker.best/games/club_connect.html",
                "impressions": 30,
                "ctr": 0.0,
            },
            {
                "page": "https://playmaker.best/games/top_scorers.html",
                "impressions": 24,
                "ctr": 0.0417,
            },
            {"page": "https://playmaker.best/", "impressions": 112, "ctr": 0.0625},
            {"page": "https://playmaker.best/low_vol", "impressions": 19, "ctr": 0.0},
        ]
        candidates = send_stitch_loop_streams._extract_low_ctr_pages(pages)
        self.assertEqual(
            [c["page"] for c in candidates],
            [
                "https://playmaker.best/es/",
                "https://playmaker.best/games/played_with.html",
                "https://playmaker.best/games/club_connect.html",
                "https://playmaker.best/games/top_scorers.html",
            ],
        )

    def test_format_ga4_error_distinguishes_service_disabled_from_iam_403(self):
        class _FakeHttpError(Exception):
            def __init__(self, message: str, status: int = 403):
                super().__init__(message)
                self.resp = mock.MagicMock(status=status)

        live_disabled_exc = _FakeHttpError(
            "<HttpError 403 when requesting "
            "https://analyticsdata.googleapis.com/v1beta/properties/400986784:runReport?alt=json "
            'returned "Google Analytics Data API has not been used in project 446167069798 '
            "before or it is disabled. Enable it by visiting "
            "https://console.developers.google.com/apis/api/analyticsdata.googleapis.com/"
            'overview?project=446167069798 then retry.". Details: '
            "\"[{'reason': 'SERVICE_DISABLED', 'metadata': {'consumer': 'projects/446167069798', "
            "'service': 'analyticsdata.googleapis.com'}}]\">"
        )
        formatted_disabled = send_stitch_loop_streams._format_ga4_error(live_disabled_exc)
        self.assertIn("SERVICE_DISABLED", formatted_disabled)
        self.assertIn(
            "https://console.developers.google.com/apis/api/analyticsdata.googleapis.com/overview?project=446167069798",
            formatted_disabled,
        )
        self.assertNotIn("grant Viewer access", formatted_disabled)

        proj_only_exc = _FakeHttpError(
            "HttpError 403 SERVICE_DISABLED: analyticsdata.googleapis.com is disabled in project 446167069798"
        )
        formatted_proj_only = send_stitch_loop_streams._format_ga4_error(proj_only_exc)
        self.assertIn(
            "https://console.developers.google.com/apis/api/analyticsdata.googleapis.com/overview?project=446167069798",
            formatted_proj_only,
        )

        iam_exc = _FakeHttpError(
            "HttpError 403 PERMISSION_DENIED: User does not have sufficient permissions for this property."
        )
        formatted_iam = send_stitch_loop_streams._format_ga4_error(iam_exc)
        self.assertIn("grant Viewer access", formatted_iam)
        self.assertIn("403", formatted_iam)

        other_exc = RuntimeError("transient network timeout")
        self.assertEqual(
            send_stitch_loop_streams._format_ga4_error(other_exc),
            "transient network timeout",
        )

    def test_compute_organic_funnel_math_and_zero_session_edge_cases(self):
        self.assertEqual(
            send_stitch_loop_streams._compute_organic_funnel(150, 50),
            {
                "organic_landing_sessions": 150,
                "organic_sessions_with_guess": 50,
                "organic_landing_to_first_guess_rate": 0.3333,
            },
        )
        self.assertEqual(
            send_stitch_loop_streams._compute_organic_funnel(0, 0),
            {
                "organic_landing_sessions": 0,
                "organic_sessions_with_guess": 0,
                "organic_landing_to_first_guess_rate": 0.0,
            },
        )
        self.assertEqual(
            send_stitch_loop_streams._compute_organic_funnel(0, 5),
            {
                "organic_landing_sessions": 0,
                "organic_sessions_with_guess": 5,
                "organic_landing_to_first_guess_rate": 0.0,
            },
        )

    def test_ga4_property_normalization_and_funnel_report(self):
        self.assertEqual(
            send_stitch_loop_streams._normalize_ga4_property_id("412345678"),
            "properties/412345678",
        )
        self.assertEqual(
            send_stitch_loop_streams._normalize_ga4_property_id("properties/412345678"),
            "properties/412345678",
        )
        self.assertEqual(send_stitch_loop_streams._normalize_ga4_property_id("G-8BC1041NX3"), "")

        fake_responses = [
            {
                "rows": [
                    {
                        "metricValues": [
                            {"value": "500"},
                            {"value": "320"},
                            {"value": "1400"},
                            {"value": "0.625"},
                            {"value": "142.4"},
                            {"value": "4200"},
                        ]
                    }
                ]
            },
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "game_start"}],
                        "metricValues": [{"value": "400"}, {"value": "250"}],
                    },
                    {
                        "dimensionValues": [{"value": "game_end"}],
                        "metricValues": [{"value": "200"}, {"value": "150"}],
                    },
                    {
                        "dimensionValues": [{"value": "share"}],
                        "metricValues": [{"value": "40"}, {"value": "35"}],
                    },
                ]
            },
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "/games/top_transfers.html"}],
                        "metricValues": [
                            {"value": "180"},
                            {"value": "120"},
                            {"value": "210"},
                            {"value": "0.71"},
                        ],
                    }
                ]
            },
            # Organic Search total sessions
            {"rows": [{"metricValues": [{"value": "120"}]}]},
            # Organic Search sessions with game_start or guess
            {"rows": [{"metricValues": [{"value": "45"}]}]},
        ]

        fake_service = mock.MagicMock()
        fake_service.properties.return_value.runReport.return_value.execute.side_effect = (
            fake_responses
        )

        report = send_stitch_loop_streams._collect_ga4_report(
            sa_path=None,
            raw_property_id="412345678",
            start_date_iso="2026-11-26",
            end_date_iso="2026-12-24",
            analytics_service=fake_service,
        )
        self.assertTrue(report["available"])
        self.assertEqual(report["property_id"], "412345678")
        self.assertEqual(report["overview"]["sessions"], 500)
        self.assertEqual(report["funnel"]["game_starts_per_session"], 0.8)
        self.assertEqual(report["funnel"]["multi_game_sessions_per_visit"], 0.8)
        self.assertEqual(report["funnel"]["completion_rate"], 0.5)
        self.assertEqual(report["funnel"]["shares_per_completion"], 0.2)
        self.assertEqual(report["organic_funnel"]["organic_landing_sessions"], 120)
        self.assertEqual(report["organic_funnel"]["organic_sessions_with_guess"], 45)
        self.assertEqual(report["organic_funnel"]["organic_landing_to_first_guess_rate"], 0.375)
        self.assertEqual(report["top_pages"][0]["path"], "/games/top_transfers.html")

        run_report_calls = fake_service.properties.return_value.runReport.call_args_list
        self.assertEqual(len(run_report_calls), 5)
        organic_sessions_body = run_report_calls[3].kwargs["body"]
        self.assertEqual(
            organic_sessions_body["dimensionFilter"]["filter"]["fieldName"],
            "sessionDefaultChannelGroup",
        )
        self.assertEqual(
            organic_sessions_body["dimensionFilter"]["filter"]["stringFilter"]["value"],
            "Organic Search",
        )
        organic_guess_body = run_report_calls[4].kwargs["body"]
        expressions = organic_guess_body["dimensionFilter"]["andGroup"]["expressions"]
        self.assertEqual(expressions[0]["filter"]["fieldName"], "sessionDefaultChannelGroup")
        self.assertEqual(expressions[1]["filter"]["fieldName"], "eventName")
        self.assertEqual(
            expressions[1]["filter"]["inListFilter"]["values"],
            ["guess"],
        )

    def test_collect_gsc_and_ga4_performance_7d_and_28d_windows_and_retention(self):
        import tempfile

        fake_ga4_responses = [
            # 28d overview
            {
                "rows": [
                    {
                        "metricValues": [
                            {"value": "1000"},
                            {"value": "600"},
                            {"value": "3000"},
                            {"value": "0.68"},
                            {"value": "155.2"},
                            {"value": "9500"},
                        ]
                    }
                ]
            },
            # 28d events
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "game_start"}],
                        "metricValues": [{"value": "1800"}, {"value": "520"}],
                    },
                    {
                        "dimensionValues": [{"value": "game_end"}],
                        "metricValues": [{"value": "1200"}, {"value": "450"}],
                    },
                ]
            },
            # 28d top pages
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "/games/linem_up.html"}],
                        "metricValues": [
                            {"value": "300"},
                            {"value": "210"},
                            {"value": "350"},
                            {"value": "0.75"},
                        ],
                    }
                ]
            },
            # 28d newVsReturning
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "new"}],
                        "metricValues": [{"value": "420"}, {"value": "620"}],
                    },
                    {
                        "dimensionValues": [{"value": "returning"}],
                        "metricValues": [{"value": "180"}, {"value": "380"}],
                    },
                ]
            },
            # 28d organic sessions
            {"rows": [{"metricValues": [{"value": "200"}]}]},
            # 28d organic sessions with game_start/guess
            {"rows": [{"metricValues": [{"value": "85"}]}]},
            # 7d overview
            {
                "rows": [
                    {
                        "metricValues": [
                            {"value": "250"},
                            {"value": "160"},
                            {"value": "800"},
                            {"value": "0.7"},
                            {"value": "160.0"},
                            {"value": "2400"},
                        ]
                    }
                ]
            },
            # 7d events
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "game_start"}],
                        "metricValues": [{"value": "500"}, {"value": "140"}],
                    },
                    {
                        "dimensionValues": [{"value": "game_end"}],
                        "metricValues": [{"value": "350"}, {"value": "120"}],
                    },
                ]
            },
            # 7d newVsReturning
            {
                "rows": [
                    {
                        "dimensionValues": [{"value": "new"}],
                        "metricValues": [{"value": "100"}, {"value": "140"}],
                    },
                    {
                        "dimensionValues": [{"value": "returning"}],
                        "metricValues": [{"value": "60"}, {"value": "110"}],
                    },
                ]
            },
            # 7d organic sessions (zero-session edge case)
            {"rows": []},
            # 7d organic sessions with game_start/guess
            {"rows": []},
        ]

        fake_gsc_service = mock.MagicMock()
        fake_gsc_service.sites.return_value.list.return_value.execute.return_value = {
            "siteEntry": [{"siteUrl": "sc-domain:playmaker.best"}]
        }
        fake_gsc_service.searchanalytics.return_value.query.return_value.execute.side_effect = [
            # 1. top_queries
            {
                "rows": [
                    {
                        "keys": ["football trivia"],
                        "clicks": 40,
                        "impressions": 500,
                        "ctr": 0.08,
                        "position": 4.2,
                    }
                ]
            },
            # 2. top_pages
            {
                "rows": [
                    {
                        "keys": ["https://playmaker.best/"],
                        "clicks": 40,
                        "impressions": 500,
                        "ctr": 0.08,
                        "position": 4.2,
                    },
                    {
                        "keys": ["https://playmaker.best/es/"],
                        "clicks": 0,
                        "impressions": 348,
                        "ctr": 0.0,
                        "position": 8.89,
                    },
                    {
                        "keys": ["https://playmaker.best/games/played_with.html"],
                        "clicks": 0,
                        "impressions": 48,
                        "ctr": 0.0,
                        "position": 10.08,
                    },
                ]
            },
            # 3. sitewide_totals (dimensions: [])
            {
                "rows": [
                    {
                        "clicks": 40,
                        "impressions": 896,
                        "ctr": 0.04464,
                        "position": 7.123,
                    }
                ]
            },
            # 4. page_query_pairs (dimensions: ["page", "query"], rowLimit: 100)
            {
                "rows": [
                    {
                        "keys": ["https://playmaker.best/", "football trivia"],
                        "clicks": 40,
                        "impressions": 500,
                        "ctr": 0.08,
                        "position": 4.2,
                    },
                    {
                        "keys": ["https://playmaker.best/es/", "juegos de futbol"],
                        "clicks": 0,
                        "impressions": 210,
                        "ctr": 0.0,
                        "position": 8.5,
                    },
                ]
            },
        ]

        fake_ga4_service = mock.MagicMock()
        fake_ga4_service.properties.return_value.runReport.return_value.execute.side_effect = (
            fake_ga4_responses
        )

        def _fake_build(api_name, version, credentials=None):
            if api_name == "searchconsole":
                return fake_gsc_service
            if api_name == "analyticsdata":
                self.assertEqual(version, "v1beta")
                return fake_ga4_service
            raise AssertionError(f"Unexpected API build: {api_name} {version}")

        with tempfile.TemporaryDirectory() as tmpdir:
            sa_file = Path(tmpdir) / "sa.json"
            sa_file.write_text("{}", encoding="utf-8")

            fake_sa_mod = mock.MagicMock()
            fake_sa_mod.Credentials.from_service_account_file.return_value = object()
            fake_disc_mod = mock.MagicMock()
            fake_disc_mod.build.side_effect = _fake_build

            with (
                mock.patch.dict(
                    os.environ,
                    {"GA4_SA_PATH": str(sa_file), "GA4_PROPERTY_ID": "400986784"},
                    clear=False,
                ),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_mod,
                    },
                ),
            ):
                stream = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

        self.assertEqual(stream["dataSource"], "football-gsc-ga4-performance")
        gsc = stream["data"]["gsc"]
        self.assertTrue(gsc["available"])
        self.assertEqual(
            gsc["sitewide_totals"],
            {"clicks": 40, "impressions": 896, "ctr": 0.0446, "position": 7.12},
        )
        self.assertEqual(len(gsc["page_query_pairs"]), 2)
        self.assertEqual(gsc["page_query_pairs"][0]["page"], "https://playmaker.best/")
        self.assertEqual(gsc["page_query_pairs"][0]["query"], "football trivia")
        self.assertEqual(gsc["page_query_pairs"][1]["page"], "https://playmaker.best/es/")
        self.assertEqual(gsc["page_query_pairs"][1]["query"], "juegos de futbol")
        self.assertEqual(
            [p["page"] for p in gsc["high_impression_low_ctr_pages"]],
            [
                "https://playmaker.best/es/",
                "https://playmaker.best/games/played_with.html",
            ],
        )

        gsc_query_calls = fake_gsc_service.searchanalytics.return_value.query.call_args_list
        self.assertEqual(len(gsc_query_calls), 4)
        self.assertEqual(gsc_query_calls[2].kwargs["body"]["dimensions"], [])
        self.assertEqual(gsc_query_calls[3].kwargs["body"]["dimensions"], ["page", "query"])
        self.assertEqual(gsc_query_calls[3].kwargs["body"]["rowLimit"], 100)

        ga4 = stream["data"]["ga4"]
        self.assertTrue(ga4["available"])
        self.assertEqual(ga4["property_id"], "400986784")
        self.assertEqual(ga4["organic_funnel"]["organic_landing_sessions"], 200)
        self.assertEqual(ga4["organic_funnel"]["organic_sessions_with_guess"], 85)
        self.assertEqual(ga4["organic_funnel"]["organic_landing_to_first_guess_rate"], 0.425)
        self.assertEqual(ga4["windows"]["28d"]["sessions"], 1000)
        self.assertEqual(ga4["windows"]["28d"]["game_starts"], 1800)
        self.assertEqual(ga4["windows"]["28d"]["multi_game_sessions_per_visit"], 1.8)
        self.assertEqual(ga4["windows"]["28d"]["returning_user_rate"], 0.3)
        self.assertEqual(ga4["windows"]["28d"]["organic_landing_sessions"], 200)
        self.assertEqual(ga4["windows"]["28d"]["organic_sessions_with_guess"], 85)
        self.assertEqual(ga4["windows"]["28d"]["organic_landing_to_first_guess_rate"], 0.425)
        self.assertEqual(ga4["windows"]["7d"]["sessions"], 250)
        self.assertEqual(ga4["windows"]["7d"]["game_starts"], 500)
        self.assertEqual(ga4["windows"]["7d"]["multi_game_sessions_per_visit"], 2.0)
        self.assertEqual(ga4["windows"]["7d"]["returning_user_rate"], 0.375)
        self.assertEqual(ga4["windows"]["7d"]["organic_landing_sessions"], 0)
        self.assertEqual(ga4["windows"]["7d"]["organic_sessions_with_guess"], 0)
        self.assertEqual(ga4["windows"]["7d"]["organic_landing_to_first_guess_rate"], 0.0)

    def test_collect_gsc_page_query_pairs_backfills_es_page_when_omitted_from_top_100(self):
        import tempfile

        fake_gsc_service = mock.MagicMock()
        fake_gsc_service.sites.return_value.list.return_value.execute.return_value = {
            "siteEntry": [{"siteUrl": "sc-domain:playmaker.best"}]
        }
        fake_gsc_service.searchanalytics.return_value.query.return_value.execute.side_effect = [
            # 1. top_queries
            {"rows": []},
            # 2. top_pages includes /es/
            {
                "rows": [
                    {
                        "keys": ["https://playmaker.best/es/"],
                        "clicks": 0,
                        "impressions": 348,
                        "ctr": 0.0,
                        "position": 8.89,
                    }
                ]
            },
            # 3. sitewide_totals
            {"rows": [{"clicks": 0, "impressions": 348, "ctr": 0.0, "position": 8.89}]},
            # 4. page_query_pairs misses /es/
            {
                "rows": [
                    {
                        "keys": ["https://playmaker.best/", "playmaker"],
                        "clicks": 5,
                        "impressions": 40,
                        "ctr": 0.125,
                        "position": 3.0,
                    }
                ]
            },
            # 5. targeted /es/ fallback query
            {
                "rows": [
                    {
                        "keys": ["https://playmaker.best/es/", "wordle futbol"],
                        "clicks": 0,
                        "impressions": 180,
                        "ctr": 0.0,
                        "position": 9.1,
                    }
                ]
            },
        ]

        fake_ga4_service = mock.MagicMock()
        fake_ga4_service.properties.return_value.runReport.return_value.execute.side_effect = (
            Exception(
                "HttpError 403 SERVICE_DISABLED: Google Analytics Data API has not been used "
                "in project 446167069798 before or it is disabled."
            )
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            sa_file = Path(tmpdir) / "sa.json"
            sa_file.write_text("{}", encoding="utf-8")

            fake_sa_mod = mock.MagicMock()
            fake_sa_mod.Credentials.from_service_account_file.return_value = object()
            fake_disc_mod = mock.MagicMock()
            fake_disc_mod.build.side_effect = lambda api, ver, credentials=None: (
                fake_gsc_service if api == "searchconsole" else fake_ga4_service
            )

            with (
                mock.patch.dict(
                    os.environ,
                    {"GA4_SA_PATH": str(sa_file), "GA4_PROPERTY_ID": "400986784"},
                    clear=False,
                ),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_mod,
                    },
                ),
            ):
                stream = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

        gsc = stream["data"]["gsc"]
        self.assertTrue(gsc["available"])
        self.assertEqual(len(gsc["page_query_pairs"]), 2)
        self.assertEqual(gsc["page_query_pairs"][1]["page"], "https://playmaker.best/es/")
        self.assertEqual(gsc["page_query_pairs"][1]["query"], "wordle futbol")
        self.assertFalse(stream["data"]["ga4"]["available"])
        self.assertIn(
            "https://console.developers.google.com/apis/api/analyticsdata.googleapis.com/overview?project=446167069798",
            stream["data"]["ga4"]["error"],
        )

    def test_collect_gsc_and_ga4_performance_graceful_degradation(self):
        import tempfile

        # 1. Missing GA4_PROPERTY_ID -> available: False with clear error
        missing_prop = send_stitch_loop_streams._collect_ga4_report(
            sa_path=None,
            raw_property_id="",
            start_date_iso="2026-11-26",
            end_date_iso="2026-12-24",
            start_date_7d_iso="2026-12-17",
        )
        self.assertFalse(missing_prop["available"])
        self.assertIn("GA4_PROPERTY_ID", missing_prop["error"])

        # 2. Missing service account file -> available: False with clear error
        missing_sa = send_stitch_loop_streams._collect_ga4_report(
            sa_path=None,
            raw_property_id="400986784",
            start_date_iso="2026-11-26",
            end_date_iso="2026-12-24",
            start_date_7d_iso="2026-12-17",
        )
        self.assertFalse(missing_sa["available"])
        self.assertIn("Service account", missing_sa["error"])

        # 3. HTTP 403 permission error on GA4 -> available: False + Viewer hint, GSC still succeeds
        class _Fake403(Exception):
            def __init__(self):
                super().__init__(
                    "HttpError 403 PERMISSION_DENIED: User does not have sufficient permissions"
                )
                self.resp = mock.MagicMock(status=403)

        fake_gsc_service = mock.MagicMock()
        fake_gsc_service.sites.return_value.list.return_value.execute.return_value = {
            "siteEntry": [{"siteUrl": "sc-domain:playmaker.best"}]
        }
        fake_gsc_service.searchanalytics.return_value.query.return_value.execute.side_effect = [
            {"rows": []},
            {"rows": []},
            {"rows": []},
            {"rows": []},
        ]
        fake_ga4_service = mock.MagicMock()
        fake_ga4_service.properties.return_value.runReport.return_value.execute.side_effect = (
            _Fake403()
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            sa_file = Path(tmpdir) / "sa.json"
            sa_file.write_text("{}", encoding="utf-8")

            fake_sa_mod = mock.MagicMock()
            fake_sa_mod.Credentials.from_service_account_file.return_value = object()
            fake_disc_mod = mock.MagicMock()
            fake_disc_mod.build.side_effect = lambda api, ver, credentials=None: (
                fake_gsc_service if api == "searchconsole" else fake_ga4_service
            )

            with (
                mock.patch.dict(
                    os.environ,
                    {"GA4_SA_PATH": str(sa_file), "GA4_PROPERTY_ID": "400986784"},
                    clear=False,
                ),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_mod,
                    },
                ),
            ):
                stream = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

        self.assertTrue(stream["data"]["gsc"]["available"])
        self.assertFalse(stream["data"]["ga4"]["available"])
        self.assertIn("403", stream["data"]["ga4"]["error"])
        self.assertIn("Viewer", stream["data"]["ga4"]["error"])

    def test_count_csv_rows_handles_large_fields(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "daily_large.csv"
            big_blob = "x" * 200_000
            csv_path.write_text(f"id,payload\n1,{big_blob}\n2,small\n", encoding="utf-8")
            self.assertEqual(send_stitch_loop_streams.count_csv_rows(csv_path), 2)

    def test_compute_ga4_funnel_rates_uses_explicit_share_event_set(self):
        event_counts = {
            "game_start": 200,
            "game_end": 100,
            "share": 10,
            "daily_scorecard_share": 15,
            "open_challenge_shared": 5,
            "share_sheet_dismissed": 80,
            "unshare_action": 40,
        }
        funnel = send_stitch_loop_streams._compute_ga4_funnel_rates(event_counts, sessions=100)
        self.assertEqual(funnel["game_starts"], 200)
        self.assertEqual(funnel["game_ends"], 100)
        self.assertEqual(funnel["share_events"], 30)
        self.assertEqual(funnel["completion_rate"], 0.5)
        self.assertEqual(funnel["shares_per_completion"], 0.3)

    def test_ga4_funnel_captures_events_beyond_rank_25_and_caps_top_events(self):
        event_rows = [
            {
                "dimensionValues": [{"value": f"custom_event_{idx:02d}"}],
                "metricValues": [{"value": str(1000 - idx)}, {"value": "100"}],
            }
            for idx in range(1, 26)
        ] + [
            {
                "dimensionValues": [{"value": "game_start"}],
                "metricValues": [{"value": "300"}, {"value": "180"}],
            },
            {
                "dimensionValues": [{"value": "game_end"}],
                "metricValues": [{"value": "150"}, {"value": "110"}],
            },
            {
                "dimensionValues": [{"value": "daily_scorecard_share"}],
                "metricValues": [{"value": "20"}, {"value": "18"}],
            },
            {
                "dimensionValues": [{"value": "open_challenge_shared"}],
                "metricValues": [{"value": "10"}, {"value": "9"}],
            },
            {
                "dimensionValues": [{"value": "share_sheet_dismissed"}],
                "metricValues": [{"value": "99"}, {"value": "90"}],
            },
        ]

        fake_responses = [
            {
                "rows": [
                    {
                        "metricValues": [
                            {"value": "200"},
                            {"value": "150"},
                            {"value": "600"},
                            {"value": "0.65"},
                            {"value": "120.0"},
                            {"value": "5000"},
                        ]
                    }
                ]
            },
            {"rows": event_rows},
            {"rows": []},
            {"rows": []},
            {"rows": []},
        ]

        fake_service = mock.MagicMock()
        fake_service.properties.return_value.runReport.return_value.execute.side_effect = (
            fake_responses
        )

        report = send_stitch_loop_streams._collect_ga4_report(
            sa_path=None,
            raw_property_id="412345678",
            start_date_iso="2026-11-26",
            end_date_iso="2026-12-24",
            analytics_service=fake_service,
            configured_via_env=False,
        )
        self.assertTrue(report["available"])
        self.assertFalse(report["configured_via_env"])
        self.assertEqual(len(report["top_events"]), 25)
        self.assertEqual(report["funnel"]["game_starts"], 300)
        self.assertEqual(report["funnel"]["game_ends"], 150)
        self.assertEqual(report["funnel"]["share_events"], 30)
        self.assertEqual(report["funnel"]["completion_rate"], 0.5)
        self.assertEqual(report["funnel"]["shares_per_completion"], 0.2)

        run_report_calls = fake_service.properties.return_value.runReport.call_args_list
        events_call_body = run_report_calls[1].kwargs["body"]
        self.assertEqual(events_call_body["dimensions"], [{"name": "eventName"}])
        self.assertEqual(events_call_body["limit"], 100)

    def test_collect_gsc_and_ga4_performance_250_page_limit_and_configured_via_env(self):
        import tempfile

        gsc_page_rows = [
            {
                "keys": [f"https://playmaker.best/top-{idx}"],
                "clicks": 100 - idx,
                "impressions": 500,
                "ctr": 0.12,
                "position": 3.0,
            }
            for idx in range(1, 26)
        ] + [
            {
                "keys": ["https://playmaker.best/low-ctr-rank-26"],
                "clicks": 5,
                "impressions": 800,
                "ctr": 0.00625,
                "position": 14.5,
            },
            {
                "keys": ["https://playmaker.best/low-ctr-rank-27"],
                "clicks": 12,
                "impressions": 1500,
                "ctr": 0.008,
                "position": 11.2,
            },
        ]

        def _make_fake_services():
            fake_gsc_service = mock.MagicMock()
            fake_gsc_service.sites.return_value.list.return_value.execute.return_value = {
                "siteEntry": [{"siteUrl": "sc-domain:playmaker.best"}]
            }
            fake_gsc_service.searchanalytics.return_value.query.return_value.execute.side_effect = [
                {"rows": []},
                {"rows": gsc_page_rows},
                {"rows": []},
                {"rows": []},
            ]
            fake_ga4_service = mock.MagicMock()
            fake_ga4_service.properties.return_value.runReport.return_value.execute.side_effect = [
                {"rows": []} for _ in range(11)
            ]
            return fake_gsc_service, fake_ga4_service

        with tempfile.TemporaryDirectory() as tmpdir:
            sa_file = Path(tmpdir) / "sa.json"
            sa_file.write_text("{}", encoding="utf-8")
            fake_sa_mod = mock.MagicMock()
            fake_sa_mod.Credentials.from_service_account_file.return_value = object()

            # Case 1: GA4_PROPERTY_ID unset -> fallback property ID with configured_via_env=False
            gsc_svc_1, ga4_svc_1 = _make_fake_services()
            fake_disc_1 = mock.MagicMock()
            fake_disc_1.build.side_effect = lambda api, ver, credentials=None: (
                gsc_svc_1 if api == "searchconsole" else ga4_svc_1
            )
            env_without_ga4 = {k: v for k, v in os.environ.items() if k != "GA4_PROPERTY_ID"}
            env_without_ga4["GA4_SA_PATH"] = str(sa_file)
            with (
                mock.patch.dict(os.environ, env_without_ga4, clear=True),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_1,
                    },
                ),
            ):
                stream_unset = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

            gsc_calls = gsc_svc_1.searchanalytics.return_value.query.call_args_list
            self.assertEqual(gsc_calls[1].kwargs["body"]["rowLimit"], 250)
            gsc_data = stream_unset["data"]["gsc"]
            self.assertEqual(len(gsc_data["top_pages"]), 25)
            self.assertEqual(
                [p["page"] for p in gsc_data["high_impression_low_ctr_pages"]],
                [
                    "https://playmaker.best/low-ctr-rank-27",
                    "https://playmaker.best/low-ctr-rank-26",
                ],
            )
            self.assertEqual(send_stitch_loop_streams.DEFAULT_GA4_PROPERTY_ID, "545336808")
            ga4_unset = stream_unset["data"]["ga4"]
            self.assertEqual(
                ga4_unset["property_id"], send_stitch_loop_streams.DEFAULT_GA4_PROPERTY_ID
            )
            self.assertEqual(ga4_unset["property_id"], "545336808")
            self.assertFalse(ga4_unset["configured_via_env"])
            ga4_unset_calls = ga4_svc_1.properties.return_value.runReport.call_args_list
            self.assertGreater(len(ga4_unset_calls), 0)
            self.assertTrue(
                all(call.kwargs["property"] == "properties/545336808" for call in ga4_unset_calls)
            )

            # Case 2: GA4_PROPERTY_ID explicitly set -> configured_via_env=True
            gsc_svc_2, ga4_svc_2 = _make_fake_services()
            fake_disc_2 = mock.MagicMock()
            fake_disc_2.build.side_effect = lambda api, ver, credentials=None: (
                gsc_svc_2 if api == "searchconsole" else ga4_svc_2
            )
            env_with_ga4 = dict(env_without_ga4)
            env_with_ga4["GA4_PROPERTY_ID"] = "412345678"
            with (
                mock.patch.dict(os.environ, env_with_ga4, clear=True),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_2,
                    },
                ),
            ):
                stream_set = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

            ga4_set = stream_set["data"]["ga4"]
            self.assertEqual(ga4_set["property_id"], "412345678")
            self.assertTrue(ga4_set["configured_via_env"])

            # Case 3: GA4_PROPERTY_ID blank whitespace -> falls back to default 545336808
            gsc_svc_3, ga4_svc_3 = _make_fake_services()
            fake_disc_3 = mock.MagicMock()
            fake_disc_3.build.side_effect = lambda api, ver, credentials=None: (
                gsc_svc_3 if api == "searchconsole" else ga4_svc_3
            )
            env_blank_ga4 = dict(env_without_ga4)
            env_blank_ga4["GA4_PROPERTY_ID"] = "   "
            with (
                mock.patch.dict(os.environ, env_blank_ga4, clear=True),
                mock.patch.dict(
                    sys.modules,
                    {
                        "google": mock.MagicMock(),
                        "google.oauth2": mock.MagicMock(service_account=fake_sa_mod),
                        "google.oauth2.service_account": fake_sa_mod,
                        "googleapiclient": mock.MagicMock(),
                        "googleapiclient.discovery": fake_disc_3,
                    },
                ),
            ):
                stream_blank = send_stitch_loop_streams.collect_gsc_and_ga4_performance()

            ga4_blank = stream_blank["data"]["ga4"]
            self.assertEqual(ga4_blank["property_id"], "545336808")
            self.assertFalse(ga4_blank["configured_via_env"])
            ga4_blank_calls = ga4_svc_3.properties.return_value.runReport.call_args_list
            self.assertGreater(len(ga4_blank_calls), 0)
            self.assertTrue(
                all(call.kwargs["property"] == "properties/545336808" for call in ga4_blank_calls)
            )


class TestDailyOutreachAttributionRollupWorkflowContract(unittest.TestCase):
    ROLLUP_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "daily_outreach_attribution_rollup.yml"
    DISCOVERY_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "weekly_outreach_discovery.yml"

    @classmethod
    def setUpClass(cls):
        cls.rollup_text = cls.ROLLUP_WORKFLOW.read_text(encoding="utf-8")
        cls.discovery_text = cls.DISCOVERY_WORKFLOW.read_text(encoding="utf-8")

    def _extract_inline_python(self) -> str:
        match = re.search(
            r"python3 - <<'PY'\n(.*?)\n\s+PY\b",
            self.rollup_text,
            flags=re.DOTALL,
        )
        self.assertIsNotNone(match, "Could not locate inline Python script in rollup workflow")
        assert match is not None
        lines = match.group(1).splitlines()
        indents = [len(line) - len(line.lstrip(" ")) for line in lines if line.strip()]
        min_indent = min(indents) if indents else 0
        return "\n".join(line[min_indent:] if len(line) >= min_indent else "" for line in lines)

    def _run_workflow_script(self, env_overrides: dict[str, str]) -> subprocess.CompletedProcess:
        script = self._extract_inline_python()
        env = {
            "PATH": os.environ.get("PATH", ""),
            "PYTHONPATH": str(REPO_ROOT),
            "GITHUB_EVENT_NAME": "schedule",
            "INPUT_DRY_RUN": "",
            "ADMIN_API_TOKEN": "",
            "PLAYMAKER_ANALYTICS_WEBHOOK_URL": "",
            "OUTREACH_WEBAPP_URL": "",
            "OUTREACH_API_TOKEN": "",
            **env_overrides,
        }
        return subprocess.run(
            [sys.executable, "-c", script],
            cwd=str(REPO_ROOT),
            env=env,
            capture_output=True,
            text=True,
        )

    def test_secret_naming_and_script_properties_documentation(self):
        self.assertIn("OUTREACH_WEBAPP_URL: ${{ secrets.OUTREACH_WEBAPP_URL }}", self.rollup_text)
        self.assertNotIn("secrets.OUTREACH_WEBHOOK_URL", self.rollup_text)
        self.assertIn("Apps Script Script Properties", self.rollup_text)
        self.assertIn("OUTREACH_WEBHOOK_URL", self.rollup_text)

    def test_cron_schedule_staggered_from_weekly_outreach_discovery(self):
        rollup_crons = re.findall(r"cron:\s*['\"]([^'\"]+)['\"]", self.rollup_text)
        discovery_crons = re.findall(r"cron:\s*['\"]([^'\"]+)['\"]", self.discovery_text)
        self.assertEqual(rollup_crons, ["30 4 * * *"])
        self.assertEqual(discovery_crons, ["0 4 * * 0"])

        # Compare (minute, hour) UTC slots so Sunday runs never collide
        r_min, r_hour, *_ = rollup_crons[0].split()
        d_min, d_hour, *_ = discovery_crons[0].split()
        self.assertNotEqual((r_min, r_hour), (d_min, d_hour))

    def test_missing_admin_token_fails_closed_on_schedule_and_warns_on_dispatch(self):
        sched = self._run_workflow_script({"GITHUB_EVENT_NAME": "schedule", "ADMIN_API_TOKEN": ""})
        self.assertEqual(sched.returncode, 1)
        self.assertIn("::error::", sched.stderr)
        self.assertIn("ADMIN_API_TOKEN", sched.stderr)

        dry = self._run_workflow_script(
            {
                "GITHUB_EVENT_NAME": "workflow_dispatch",
                "INPUT_DRY_RUN": "true",
                "ADMIN_API_TOKEN": "",
            }
        )
        self.assertEqual(dry.returncode, 0)
        self.assertIn("Dry-run mode enabled", dry.stdout)

        dispatch = self._run_workflow_script(
            {
                "GITHUB_EVENT_NAME": "workflow_dispatch",
                "INPUT_DRY_RUN": "false",
                "ADMIN_API_TOKEN": "",
            }
        )
        self.assertEqual(dispatch.returncode, 0)
        self.assertIn("::warning::", dispatch.stdout)

    def test_not_configured_sync_fails_closed_on_schedule_and_succeeds_when_synced(self):
        response_state = {"payload": {}}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                body = json.dumps(response_state["payload"]).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            response_state["payload"] = {
                "status": "success",
                "rollup": {
                    "partnerCount": 2,
                    "segmentCount": 3,
                    "totals": {
                        "cookieless_landings": 5,
                        "consented_visits": 2,
                        "game_starts": 1,
                        "press_kit_downloads": 0,
                    },
                    "sync": {"synced": False, "reason": "not_configured"},
                },
            }

            sched = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "super-secret-admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/secret-app/exec",
                    "OUTREACH_API_TOKEN": "super-secret-outreach-tok",
                }
            )
            self.assertEqual(sched.returncode, 1)
            self.assertIn("::error::", sched.stderr)
            self.assertIn("OUTREACH_WEBHOOK_URL", sched.stderr)
            self.assertIn("Apps Script Script Properties", sched.stderr)
            for secret_val in (
                "super-secret-admin-tok",
                "super-secret-outreach-tok",
                "secret-app",
            ):
                self.assertNotIn(secret_val, sched.stdout)
                self.assertNotIn(secret_val, sched.stderr)

            dispatch = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "workflow_dispatch",
                    "ADMIN_API_TOKEN": "super-secret-admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                }
            )
            self.assertEqual(dispatch.returncode, 0)
            self.assertIn("::warning::", dispatch.stdout)
            self.assertNotIn("super-secret-admin-tok", dispatch.stdout)

            response_state["payload"]["rollup"]["sync"] = {"synced": True}
            ok_sched = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "super-secret-admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/secret-app/exec",
                    "OUTREACH_API_TOKEN": "super-secret-outreach-tok",
                }
            )
            self.assertEqual(ok_sched.returncode, 0)
            self.assertIn("synced=True", ok_sched.stdout)
            for secret_val in (
                "super-secret-admin-tok",
                "super-secret-outreach-tok",
                "secret-app",
            ):
                self.assertNotIn(secret_val, ok_sched.stdout)
                self.assertNotIn(secret_val, ok_sched.stderr)
        finally:
            server.shutdown()
            server.server_close()

    def test_retry_defaults_mirror_outreach_prospector_bounds(self):
        script = self._extract_inline_python()
        self.assertIn("timeout-minutes: 20", self.rollup_text)
        self.assertIn('os.environ.get("ROLLUP_MAX_RETRIES", "4")', script)
        self.assertIn('os.environ.get("ROLLUP_INITIAL_BACKOFF_SECONDS", "2.0")', script)
        self.assertIn('os.environ.get("ROLLUP_MAX_BACKOFF_SECONDS", "30.0")', script)
        self.assertIn('os.environ.get("ROLLUP_MAX_TOTAL_BACKOFF_SECONDS", "60.0")', script)
        self.assertIn('os.environ.get("ROLLUP_HTTP_TIMEOUT_SECONDS", "180.0")', script)
        self.assertIn("timeout=HTTP_TIMEOUT_SECONDS", script)

    def test_slow_server_timeout_retries_and_clamps_non_positive_timeout(self):
        release_event = threading.Event()
        state = {"count": 0, "slow_attempts": 1}

        class _SlowHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                attempt_num = state["count"] + 1
                state["count"] = attempt_num
                if attempt_num <= state["slow_attempts"]:
                    release_event.wait(timeout=2.0)
                body = json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 1,
                            "segmentCount": 1,
                            "totals": {
                                "cookieless_landings": 3,
                                "consented_visits": 1,
                                "game_starts": 1,
                                "press_kit_downloads": 0,
                            },
                            "sync": {"synced": True, "attempts": 1},
                        },
                    }
                ).encode("utf-8")
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    return

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _SlowHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            started = time.monotonic()
            result = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/app/exec",
                    "OUTREACH_API_TOKEN": "outreach-tok",
                    "ROLLUP_HTTP_TIMEOUT_SECONDS": "0",
                    "ROLLUP_MAX_RETRIES": "1",
                    "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                    "ROLLUP_MAX_BACKOFF_SECONDS": "0.02",
                    "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                }
            )
            elapsed = time.monotonic() - started
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(state["count"], 2)
            self.assertGreaterEqual(
                elapsed,
                0.9,
                "Non-positive ROLLUP_HTTP_TIMEOUT_SECONDS must clamp to 1.0s minimum",
            )
            self.assertIn("synced=True", result.stdout)
            self.assertIn("::warning::Transient outreach rollup failure", result.stdout)

            state["count"] = 0
            state["slow_attempts"] = 2
            failed = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/app/exec",
                    "OUTREACH_API_TOKEN": "outreach-tok",
                    "ROLLUP_HTTP_TIMEOUT_SECONDS": "-5",
                    "ROLLUP_MAX_RETRIES": "0",
                }
            )
            self.assertEqual(failed.returncode, 1)
            self.assertEqual(state["count"], 1)
            self.assertIn(
                "::error::Daily outreach attribution rollup failed after 1 attempt(s)",
                failed.stderr,
            )
        finally:
            release_event.set()
            server.shutdown()
            server.server_close()

    def test_retries_transient_lock_timeout_locked_sync_and_http_429_503_until_success(self):
        responses = [
            (
                200,
                json.dumps(
                    {
                        "status": "error",
                        "code": "lock_timeout",
                        "retryable": True,
                        "message": "Server busy, please retry",
                        "rollup": {"skipped": True, "reason": "lock_timeout"},
                    }
                ),
            ),
            (
                200,
                json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 2,
                            "segmentCount": 3,
                            "totals": {"cookieless_landings": 5},
                            "sync": {
                                "synced": False,
                                "code": "locked",
                                "retryable": True,
                                "statusCode": 200,
                                "error": "Outreach sheet lock held",
                            },
                        },
                    }
                ),
            ),
            (429, "Too Many Requests"),
            (503, "Service Unavailable"),
            (
                200,
                json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 2,
                            "segmentCount": 3,
                            "totals": {
                                "cookieless_landings": 5,
                                "consented_visits": 2,
                                "game_starts": 1,
                                "press_kit_downloads": 0,
                            },
                            "sync": {"synced": True, "attempts": 1},
                        },
                    }
                ),
            ),
        ]
        request_count = {"n": 0}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                idx = min(request_count["n"], len(responses) - 1)
                request_count["n"] += 1
                status, raw_body = responses[idx]
                body = raw_body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            result = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "super-secret-admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/secret-app/exec",
                    "OUTREACH_API_TOKEN": "super-secret-outreach-tok",
                    "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                    "ROLLUP_MAX_BACKOFF_SECONDS": "0.02",
                    "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                }
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(request_count["n"], 5)
            self.assertIn("synced=True", result.stdout)
            self.assertIn("::warning::Transient outreach rollup failure", result.stdout)
            self.assertNotIn("super-secret-admin-tok", result.stdout)
            self.assertNotIn("super-secret-admin-tok", result.stderr)
        finally:
            server.shutdown()
            server.server_close()

    def test_retry_exhaustion_exits_nonzero(self):
        request_count = {"n": 0}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                request_count["n"] += 1
                body = json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 1,
                            "segmentCount": 1,
                            "totals": {"cookieless_landings": 1},
                            "sync": {
                                "synced": False,
                                "code": "busy",
                                "retryable": True,
                                "statusCode": 200,
                                "error": "Busy",
                            },
                        },
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            result = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": "admin-tok",
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/app/exec",
                    "OUTREACH_API_TOKEN": "outreach-tok",
                    "ROLLUP_MAX_RETRIES": "2",
                    "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                    "ROLLUP_MAX_BACKOFF_SECONDS": "0.02",
                    "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                }
            )
            self.assertEqual(result.returncode, 1)
            self.assertEqual(request_count["n"], 3)
            self.assertIn(
                "::error::Daily outreach attribution rollup failed after 3 attempt(s)",
                result.stderr,
            )
        finally:
            server.shutdown()
            server.server_close()

    def test_non_retryable_errors_fail_fast_without_retrying(self):
        cases = [
            ("http_400", 400, json.dumps({"status": "error", "message": "Bad Request"})),
            ("http_401", 401, json.dumps({"status": "error", "message": "Unauthorized"})),
            ("http_403", 403, "Forbidden"),
            (
                "unauthorized_payload",
                200,
                json.dumps({"status": "error", "message": "Unauthorized"}),
            ),
            (
                "non_retryable_sync_401",
                200,
                json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 1,
                            "segmentCount": 1,
                            "totals": {"cookieless_landings": 1},
                            "sync": {
                                "synced": False,
                                "statusCode": 401,
                                "retryable": False,
                                "error": "Unauthorized",
                            },
                        },
                    }
                ),
            ),
        ]

        state = {"status": 200, "body": "", "count": 0}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                state["count"] += 1
                body = state["body"].encode("utf-8")
                self.send_response(state["status"])
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            for label, http_status, raw_body in cases:
                with self.subTest(case=label):
                    state["status"] = http_status
                    state["body"] = raw_body
                    state["count"] = 0
                    result = self._run_workflow_script(
                        {
                            "GITHUB_EVENT_NAME": "schedule",
                            "ADMIN_API_TOKEN": "admin-tok",
                            "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                            "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/app/exec",
                            "OUTREACH_API_TOKEN": "outreach-tok",
                            "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                            "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                        }
                    )
                    self.assertEqual(result.returncode, 1)
                    self.assertEqual(state["count"], 1, f"{label} must not retry")
                    self.assertIn("::error::", result.stderr)
        finally:
            server.shutdown()
            server.server_close()

    def test_retries_http_200_html_error_page_until_success_and_redacts_secrets(self):
        admin_secret = "super-secret-admin-html-tok"
        outreach_secret = "super-secret-outreach-html-tok"
        outreach_url = "https://script.google.com/macros/s/secret-html-app/exec"
        responses = [
            (
                200,
                "text/html",
                f"<html><body>Temporary Google Apps Script error token={admin_secret} {outreach_secret} {outreach_url}</body></html>",
            ),
            (
                200,
                "application/json",
                json.dumps(
                    {
                        "status": "error",
                        "message": "Skipped due to lock",
                        "rollup": {"skipped": True, "reason": "lock_timeout"},
                    }
                ),
            ),
            (
                200,
                "application/json",
                json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 2,
                            "segmentCount": 3,
                            "totals": {
                                "cookieless_landings": 5,
                                "consented_visits": 2,
                                "game_starts": 1,
                                "press_kit_downloads": 0,
                            },
                            "sync": {"synced": True, "attempts": 1},
                        },
                    }
                ),
            ),
        ]
        request_count = {"n": 0}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                idx = min(request_count["n"], len(responses) - 1)
                request_count["n"] += 1
                status, content_type, raw_body = responses[idx]
                body = raw_body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            result = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": admin_secret,
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": outreach_url,
                    "OUTREACH_API_TOKEN": outreach_secret,
                    "ROLLUP_MAX_RETRIES": "3",
                    "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                    "ROLLUP_MAX_BACKOFF_SECONDS": "0.02",
                    "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                }
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(request_count["n"], 3)
            self.assertIn("synced=True", result.stdout)
            self.assertIn("::warning::Transient outreach rollup failure", result.stdout)
            self.assertIn("non-JSON HTML response", result.stdout)
            for secret_val in (admin_secret, outreach_secret, outreach_url, "secret-html-app"):
                self.assertNotIn(secret_val, result.stdout)
                self.assertNotIn(secret_val, result.stderr)
        finally:
            server.shutdown()
            server.server_close()

    def test_persistent_http_200_html_exhausts_retries_and_redacts_secrets(self):
        admin_secret = "super-secret-admin-exhaust-tok"
        outreach_secret = "super-secret-outreach-exhaust-tok"
        outreach_url = "https://script.google.com/macros/s/secret-exhaust-app/exec"
        request_count = {"n": 0}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                request_count["n"] += 1
                body = (
                    f"<html><body>Service unavailable for {admin_secret} "
                    f"{outreach_secret} {outreach_url}</body></html>"
                ).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            result = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": admin_secret,
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": outreach_url,
                    "OUTREACH_API_TOKEN": outreach_secret,
                    "ROLLUP_MAX_RETRIES": "2",
                    "ROLLUP_INITIAL_BACKOFF_SECONDS": "0.005",
                    "ROLLUP_MAX_BACKOFF_SECONDS": "0.02",
                    "ROLLUP_MAX_TOTAL_BACKOFF_SECONDS": "1.0",
                }
            )
            self.assertEqual(result.returncode, 1)
            self.assertEqual(request_count["n"], 3)
            self.assertIn(
                "::error::Daily outreach attribution rollup failed after 3 attempt(s)",
                result.stderr,
            )
            self.assertIn("non-JSON HTML response", result.stderr)
            for secret_val in (admin_secret, outreach_secret, outreach_url, "secret-exhaust-app"):
                self.assertNotIn(secret_val, result.stdout)
                self.assertNotIn(secret_val, result.stderr)

            request_count["n"] = 0
            no_retry = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": admin_secret,
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": outreach_url,
                    "OUTREACH_API_TOKEN": outreach_secret,
                    "ROLLUP_MAX_RETRIES": "0",
                }
            )
            self.assertEqual(no_retry.returncode, 1)
            self.assertEqual(request_count["n"], 1)
            self.assertIn(
                "::error::Daily outreach attribution rollup failed after 1 attempt(s)",
                no_retry.stderr,
            )
            for secret_val in (admin_secret, outreach_secret, outreach_url, "secret-exhaust-app"):
                self.assertNotIn(secret_val, no_retry.stdout)
                self.assertNotIn(secret_val, no_retry.stderr)
        finally:
            server.shutdown()
            server.server_close()

    def test_transport_and_sync_error_logs_redact_secrets(self):
        admin_secret = "super-secret-admin-transport-tok"
        outreach_secret = "super-secret-outreach-transport-tok"
        outreach_url = "https://script.google.com/macros/s/secret-transport-app/exec"

        # 1. Transport error with secret embedded in webhook URL / query param
        transport_fail = self._run_workflow_script(
            {
                "GITHUB_EVENT_NAME": "schedule",
                "ADMIN_API_TOKEN": admin_secret,
                "PLAYMAKER_ANALYTICS_WEBHOOK_URL": f"http://127.0.0.1:1/exec?adminToken={admin_secret}&token={outreach_secret}",
                "OUTREACH_WEBAPP_URL": outreach_url,
                "OUTREACH_API_TOKEN": outreach_secret,
                "ROLLUP_MAX_RETRIES": "0",
                "ROLLUP_HTTP_TIMEOUT_SECONDS": "1.0",
            }
        )
        self.assertEqual(transport_fail.returncode, 1)
        self.assertIn(
            "::error::Daily outreach attribution rollup failed after 1 attempt(s)",
            transport_fail.stderr,
        )
        for secret_val in (admin_secret, outreach_secret, outreach_url, "secret-transport-app"):
            self.assertNotIn(secret_val, transport_fail.stdout)
            self.assertNotIn(secret_val, transport_fail.stderr)

        # 2. Non-retryable rollup.sync error containing secrets
        class _SyncErrorHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                body = json.dumps(
                    {
                        "status": "success",
                        "rollup": {
                            "partnerCount": 1,
                            "segmentCount": 1,
                            "totals": {"cookieless_landings": 1},
                            "sync": {
                                "synced": False,
                                "statusCode": 403,
                                "retryable": False,
                                "error": (
                                    f"Forbidden calling {outreach_url} with "
                                    f"{outreach_secret} / {admin_secret}"
                                ),
                            },
                        },
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _SyncErrorHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/exec"
            sync_fail = self._run_workflow_script(
                {
                    "GITHUB_EVENT_NAME": "schedule",
                    "ADMIN_API_TOKEN": admin_secret,
                    "PLAYMAKER_ANALYTICS_WEBHOOK_URL": url,
                    "OUTREACH_WEBAPP_URL": outreach_url,
                    "OUTREACH_API_TOKEN": outreach_secret,
                    "ROLLUP_MAX_RETRIES": "1",
                }
            )
            self.assertEqual(sync_fail.returncode, 1)
            self.assertIn(
                "::error::Outreach sheet attribution sync failed (statusCode=403)",
                sync_fail.stderr,
            )
            self.assertIn("[REDACTED]", sync_fail.stderr)
            for secret_val in (admin_secret, outreach_secret, outreach_url, "secret-transport-app"):
                self.assertNotIn(secret_val, sync_fail.stdout)
                self.assertNotIn(secret_val, sync_fail.stderr)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
