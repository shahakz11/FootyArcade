"""Unit tests for scripts/live_prod_canary.py."""

import json
import unittest

from scripts import live_prod_canary


class TestLiveProdCanary(unittest.TestCase):
    def _ok_headers(self):
        return {
            "content-security-policy": "default-src 'self'",
            "x-content-type-options": "nosniff",
            "strict-transport-security": "max-age=31536000; includeSubDomains",
        }

    def _make_fetcher(self, overrides=None):
        overrides = overrides or {}
        games_payload = json.dumps(
            [
                {
                    "id": f"game_{i}",
                    "link": f"games/game_{i}.html",
                    "link_es": f"es/games/game_{i}.html",
                    "link_pt": f"pt/games/game_{i}.html",
                }
                for i in range(12)
            ]
        )

        def fetcher(url: str):
            for pattern, resp in overrides.items():
                if pattern in url:
                    return resp
            if url.endswith("/games.json"):
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": games_payload,
                    "latency_ms": 10,
                    "error": "",
                }
            if url.endswith("/sw.js"):
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": "const CACHE_NAME = 'playmaker-v218';",
                    "latency_ms": 10,
                    "error": "",
                }
            if url.endswith("/robots.txt"):
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": "User-agent: *\nSitemap: https://playmaker.best/sitemap.xml\n",
                    "latency_ms": 5,
                    "error": "",
                }
            if url.endswith("/sitemap.xml"):
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": "<urlset><url><loc>https://playmaker.best/</loc></url></urlset>",
                    "latency_ms": 5,
                    "error": "",
                }
            if "action=health" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": json.dumps(
                        {
                            "status": "ok",
                            "ok": True,
                            "cacheHealthy": True,
                            "varKeyOutageCached": False,
                        }
                    ),
                    "latency_ms": 50,
                    "error": "",
                }
            if "/api/push/health" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": json.dumps(
                        {
                            "ok": True,
                            "service": "playmaker-push-reminders",
                            "deployedCommit": "a" * 40,
                        }
                    ),
                    "latency_ms": 20,
                    "error": "",
                }
            if "ops.playmaker.best/health" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "headers": {},
                    "body": json.dumps(
                        {
                            "ok": True,
                            "service": "playmaker-ops-cron",
                            "deployedCommit": "b" * 40,
                            "jobsCount": 7,
                        }
                    ),
                    "latency_ms": 20,
                    "error": "",
                }
            if "top_scorers.html" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "headers": self._ok_headers(),
                    "body": '<script>const DAILY_SCORERS_GAME = {};</script><link href="a.css?v=218">',
                    "latency_ms": 15,
                    "error": "",
                }
            return {
                "ok": True,
                "status": 200,
                "headers": self._ok_headers(),
                "body": '<html><script src="/games/footy-ui.min.js?v=218"></script></html>',
                "latency_ms": 15,
                "error": "",
            }

        return fetcher

    def test_all_checks_pass_on_healthy_prod(self):
        report = live_prod_canary.run_canary(
            expected_push_commit="a" * 40,
            expected_ops_commit="b" * 40,
            fetcher=self._make_fetcher(),
        )
        self.assertTrue(report["ok"])
        self.assertEqual(report["hard_failures"], 0)
        self.assertEqual(report["warnings"], [])
        self.assertEqual(report["checks_total"], 12)

    def test_detects_sw_version_skew(self):
        report = live_prod_canary.run_canary(
            fetcher=self._make_fetcher(
                {
                    "/sw.js": {
                        "ok": True,
                        "status": 200,
                        "headers": {},
                        "body": "const CACHE_NAME = 'playmaker-v217';",
                        "latency_ms": 10,
                        "error": "",
                    }
                }
            )
        )
        self.assertFalse(report["ok"])
        self.assertEqual(report["hard_failures"], 1)
        sw_check = next(c for c in report["checks"] if c["name"] == "sw_js")
        self.assertFalse(sw_check["passed"])
        self.assertIn("Version skew", sw_check["detail"])

    def test_push_health_is_advisory_unless_strict(self):
        down_push = {
            "/api/push/health": {
                "ok": False,
                "status": 0,
                "headers": {},
                "body": "",
                "latency_ms": 10,
                "error": "DNS lookup failed",
            }
        }
        advisory = live_prod_canary.run_canary(
            strict_push=False, fetcher=self._make_fetcher(down_push)
        )
        self.assertTrue(advisory["ok"])
        self.assertEqual(len(advisory["warnings"]), 1)

        strict = live_prod_canary.run_canary(
            strict_push=True, fetcher=self._make_fetcher(down_push)
        )
        self.assertFalse(strict["ok"])
        self.assertEqual(strict["hard_failures"], 1)

    def test_fails_when_gas_var_key_outage_is_cached(self):
        report = live_prod_canary.run_canary(
            fetcher=self._make_fetcher(
                {
                    "action=health": {
                        "ok": True,
                        "status": 200,
                        "headers": {},
                        "body": json.dumps(
                            {
                                "status": "ok",
                                "ok": True,
                                "cacheHealthy": True,
                                "varKeyOutageCached": True,
                            }
                        ),
                        "latency_ms": 50,
                        "error": "",
                    }
                }
            )
        )
        self.assertFalse(report["ok"])
        self.assertEqual(report["hard_failures"], 1)
        gas_check = next(c for c in report["checks"] if c["name"] == "gas_health")
        self.assertFalse(gas_check["passed"])
        self.assertIn("varKeyOutageCached=True", gas_check["detail"])

    def test_fails_when_ops_worker_has_stale_or_unknown_commit(self):
        stale_report = live_prod_canary.run_canary(
            expected_ops_commit="c" * 40,
            fetcher=self._make_fetcher(),
        )
        self.assertFalse(stale_report["ok"])
        self.assertEqual(stale_report["hard_failures"], 1)
        ops_check = next(c for c in stale_report["checks"] if c["name"] == "ops_health")
        self.assertFalse(ops_check["passed"])
        self.assertIn("deployedCommit drift", ops_check["detail"])

        unknown_report = live_prod_canary.run_canary(
            fetcher=self._make_fetcher(
                {
                    "ops.playmaker.best/health": {
                        "ok": True,
                        "status": 200,
                        "headers": {},
                        "body": json.dumps(
                            {
                                "ok": True,
                                "service": "playmaker-ops-cron",
                                "deployedCommit": "unknown",
                            }
                        ),
                        "latency_ms": 15,
                        "error": "",
                    }
                }
            )
        )
        self.assertFalse(unknown_report["ok"])
        unknown_ops = next(c for c in unknown_report["checks"] if c["name"] == "ops_health")
        self.assertFalse(unknown_ops["passed"])
        self.assertIn("unknown", unknown_ops["detail"])

    def test_fails_when_push_worker_has_stale_commit_in_strict_mode(self):
        report = live_prod_canary.run_canary(
            strict_push=True,
            expected_push_commit="d" * 40,
            fetcher=self._make_fetcher(),
        )
        self.assertFalse(report["ok"])
        self.assertEqual(report["hard_failures"], 1)
        push_check = next(c for c in report["checks"] if c["name"] == "push_health")
        self.assertFalse(push_check["passed"])
        self.assertIn("deployedCommit drift", push_check["detail"])


if __name__ == "__main__":
    unittest.main()
