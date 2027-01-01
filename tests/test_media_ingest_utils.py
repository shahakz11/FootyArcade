#!/usr/bin/env python3
"""Unit tests for scripts/media_ingest_utils.py and its caller bindings."""

from __future__ import annotations

import ast
import datetime
import email.message
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts import (  # noqa: E402
    fetch_audio,
    fetch_broll,
    fetch_footballer_broll,
    media_ingest_utils as miu,
)


class _FakeResponse:
    def __init__(self, body: bytes) -> None:
        self._buf = io.BytesIO(body)

    def read(self, size: int = -1) -> bytes:
        return self._buf.read(size)

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *_exc: object) -> bool:
        return False


class TestMediaIngestUtils(unittest.TestCase):
    def test_strip_html_tags(self):
        self.assertEqual(
            miu.strip_html_tags('  <a href="https://example.com">Jane <b>Doe</b></a>  '),
            "Jane Doe",
        )
        self.assertEqual(miu.strip_html_tags(""), "")
        self.assertEqual(miu.strip_html_tags(None), "")  # type: ignore[arg-type]

    def test_is_allowed_wikimedia_license(self):
        self.assertEqual(miu.is_allowed_wikimedia_license("CC0"), (True, "CC0/Public Domain"))
        self.assertEqual(
            miu.is_allowed_wikimedia_license("Public domain"), (True, "CC0/Public Domain")
        )
        self.assertEqual(miu.is_allowed_wikimedia_license("PD-self"), (True, "CC0/Public Domain"))
        self.assertEqual(miu.is_allowed_wikimedia_license("CC BY 4.0"), (True, "CC BY 4.0"))
        self.assertEqual(miu.is_allowed_wikimedia_license("CC-BY-SA-3.0"), (True, "CC-BY-SA-3.0"))
        self.assertEqual(
            miu.is_allowed_wikimedia_license("", "https://example.com/licenses/cc-by/4.0"),
            (True, "CC-BY"),
        )

        ok, reason = miu.is_allowed_wikimedia_license("")
        self.assertFalse(ok)
        self.assertEqual(reason, "missing license metadata")

        for disallowed in (
            ("CC BY-NC 4.0", ""),
            ("CC BY-NC-SA 3.0", ""),
            ("CC BY-ND 3.0", ""),
            ("CC BY 4.0", "https://creativecommons.org/licenses/by-nc/4.0"),
            ("NonCommercial", ""),
        ):
            ok, reason = miu.is_allowed_wikimedia_license(*disallowed)
            self.assertFalse(ok, f"Expected rejection for {disallowed}")
            self.assertIn("non-commercial or no-derivatives", reason)

        ok, reason = miu.is_allowed_wikimedia_license("All rights reserved")
        self.assertFalse(ok)
        self.assertIn("unsupported license", reason)

    def test_redact_common_secrets(self):
        self.assertEqual(miu.redact_common_secrets(""), "")

        raw = (
            "GET https://api.example.com/v1?key=secret_q1&api_key=secret_q2&token=tok_99\n"
            "Authorization: Bearer top_secret_bearer\n"
            "Set-Cookie: SID=cookie_secret_val\n"
            "X-Goog-AuthUser: 0-secret-user\n"
            "X-Api-Key: header_key_val\n"
            "explicit=my_secret_value_123 short=abc"
        )
        redacted = miu.redact_common_secrets(raw, secrets=["my_secret_value_123", "abc"])

        for leaked in (
            "secret_q1",
            "secret_q2",
            "tok_99",
            "top_secret_bearer",
            "cookie_secret_val",
            "0-secret-user",
            "header_key_val",
            "my_secret_value_123",
        ):
            self.assertNotIn(leaked, redacted)

        self.assertIn("?key=[REDACTED_KEY]", redacted)
        self.assertIn("&api_key=[REDACTED_KEY]", redacted)
        self.assertIn("&token=[REDACTED_KEY]", redacted)
        self.assertIn("Authorization: [REDACTED]", redacted)
        self.assertIn("Set-Cookie: [REDACTED]", redacted)
        self.assertIn("X-Goog-AuthUser: [REDACTED]", redacted)
        self.assertIn("X-Api-Key: [REDACTED]", redacted)
        self.assertIn("explicit=[REDACTED_KEY]", redacted)
        # Secrets shorter than 4 chars are not replaced literally
        self.assertIn("short=abc", redacted)

    def test_fetch_json_sets_user_agent_merges_headers_and_parses_json(self):
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            captured["timeout"] = timeout
            return _FakeResponse(json.dumps({"ok": True, "count": 3}).encode("utf-8"))

        with mock.patch.object(miu.urllib.request, "urlopen", side_effect=fake_urlopen):
            data = miu.fetch_json(
                "https://example.com/data.json",
                headers={"Authorization": "token123"},
                timeout=12.5,
                user_agent="CustomAgent/2.0",
            )

        self.assertEqual(data, {"ok": True, "count": 3})
        self.assertEqual(captured["url"], "https://example.com/data.json")
        self.assertEqual(captured["timeout"], 12.5)
        self.assertEqual(captured["headers"]["User-agent"], "CustomAgent/2.0")
        self.assertEqual(captured["headers"]["Authorization"], "token123")

    def test_download_http_stream_writes_bytes_and_forwards_options(self):
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            captured["timeout"] = timeout
            return _FakeResponse(b"media-payload-bytes")

        with tempfile.TemporaryDirectory() as tmpdir:
            dest = os.path.join(tmpdir, "clip.bin")
            with mock.patch.object(miu.urllib.request, "urlopen", side_effect=fake_urlopen):
                miu.download_http_stream(
                    "https://cdn.example.com/clip.bin",
                    dest,
                    headers={"X-Test": "1"},
                    timeout=33.0,
                    user_agent="StreamAgent/1.0",
                )
            with open(dest, "rb") as fh:
                self.assertEqual(fh.read(), b"media-payload-bytes")

        self.assertEqual(captured["timeout"], 33.0)
        self.assertEqual(captured["headers"]["User-agent"], "StreamAgent/1.0")
        self.assertEqual(captured["headers"]["X-test"], "1")

    def test_search_wikimedia_commons_items_parses_extmetadata_and_filters_licenses(self):
        seen_urls: list[str] = []
        payload = {
            "query": {
                "pages": {
                    "1": {
                        "title": "File:NonCommercial_Track.ogg",
                        "imageinfo": [
                            {
                                "url": "https://upload.wikimedia.org/nc.ogg",
                                "mime": "audio/ogg",
                                "extmetadata": {
                                    "LicenseShortName": {"value": "CC BY-NC 4.0"},
                                    "Artist": {"value": "NC Creator"},
                                },
                            }
                        ],
                    },
                    "2": {
                        "title": "File:Stadium_Beat.ogg",
                        "imageinfo": [
                            {
                                "url": "https://upload.wikimedia.org/beat.ogg",
                                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Stadium_Beat.ogg",
                                "mime": "AUDIO/OGG",
                                "width": 0,
                                "height": 0,
                                "extmetadata": {
                                    "LicenseShortName": {"value": "<b>CC BY 4.0</b>"},
                                    "LicenseUrl": {
                                        "value": "https://creativecommons.org/licenses/by/4.0"
                                    },
                                    "Artist": {"value": "<a href='#'>DJ Pitch</a>"},
                                    "Credit": {"value": "<span>Own work</span>"},
                                    "ImageDescription": {"value": "<p>Matchday loop</p>"},
                                },
                            }
                        ],
                    },
                    "3": {
                        "title": "File:MissingUrl.jpg",
                        "imageinfo": [{"url": "", "mime": "image/jpeg"}],
                    },
                }
            }
        }

        def fake_fetch(url: str):
            seen_urls.append(url)
            return payload

        items = miu.search_wikimedia_commons_items(
            "stadium loop filetype:audio",
            limit=5,
            fetch_json_fn=fake_fetch,
        )

        self.assertEqual(len(seen_urls), 1)
        parsed = urllib.parse.urlparse(seen_urls[0])
        qs = urllib.parse.parse_qs(parsed.query)
        self.assertEqual(qs["action"], ["query"])
        self.assertEqual(qs["gsrnamespace"], ["6"])
        self.assertEqual(qs["gsrlimit"], ["15"])
        self.assertEqual(qs["gsrsearch"], ["stadium loop filetype:audio"])
        self.assertEqual(qs["prop"], ["imageinfo"])

        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["title"], "File:Stadium_Beat.ogg")
        self.assertEqual(item["clean_title"], "Stadium_Beat.ogg")
        self.assertEqual(item["mime"], "audio/ogg")
        self.assertEqual(item["download_url"], "https://upload.wikimedia.org/beat.ogg")
        self.assertEqual(
            item["description_url"],
            "https://commons.wikimedia.org/wiki/File:Stadium_Beat.ogg",
        )
        self.assertEqual(item["license_short"], "CC BY 4.0")
        self.assertEqual(item["license_url"], "https://creativecommons.org/licenses/by/4.0")
        self.assertEqual(item["artist"], "DJ Pitch")
        self.assertEqual(item["credit"], "Own work")
        self.assertEqual(item["description"], "Matchday loop")

    def test_search_wikimedia_commons_items_redacts_errors_and_handles_bad_payloads(self):
        errors: list[str] = []

        def failing_fetch(_url: str):
            raise urllib.error.URLError("boom https://commons.wikimedia.org?token=secret_tok_99")

        res = miu.search_wikimedia_commons_items(
            "football",
            fetch_json_fn=failing_fetch,
            error_prefix="wikimedia audio search failed for 'football'",
            errors=errors,
        )
        self.assertEqual(res, [])
        self.assertEqual(len(errors), 1)
        self.assertTrue(errors[0].startswith("wikimedia audio search failed for 'football': "))
        self.assertNotIn("secret_tok_99", errors[0])
        self.assertIn("[REDACTED_KEY]", errors[0])

        # Non-dict / missing pages payloads return empty list cleanly
        self.assertEqual(
            miu.search_wikimedia_commons_items("football", fetch_json_fn=lambda _u: None),
            [],
        )
        self.assertEqual(
            miu.search_wikimedia_commons_items(
                "football", fetch_json_fn=lambda _u: {"query": {"pages": []}}
            ),
            [],
        )

    def test_parse_retry_after_handles_seconds_http_date_and_bounds(self):
        self.assertIsNone(miu.parse_retry_after(None))
        self.assertIsNone(miu.parse_retry_after(""))
        self.assertIsNone(miu.parse_retry_after("not-a-date"))
        self.assertEqual(miu.parse_retry_after("4"), 4.0)
        self.assertEqual(miu.parse_retry_after("120", max_delay=15.0), 15.0)
        self.assertEqual(miu.parse_retry_after("-5"), 0.0)

        now = datetime.datetime(2027, 1, 1, 12, 0, 0, tzinfo=datetime.UTC)
        self.assertEqual(
            miu.parse_retry_after("Fri, 01 Jan 2027 12:00:07 GMT", max_delay=30.0, now=now),
            7.0,
        )
        self.assertEqual(
            miu.parse_retry_after("Fri, 01 Jan 2027 12:05:00 GMT", max_delay=10.0, now=now),
            10.0,
        )

    def test_fetch_json_retries_http_429_and_503_with_retry_after_and_backoff(self):
        sleeps: list[float] = []
        hdrs_429 = email.message.Message()
        hdrs_429["Retry-After"] = "2.5"
        hdrs_503 = email.message.Message()

        err_429 = urllib.error.HTTPError(
            "https://commons.wikimedia.org/w/api.php", 429, "Too Many Requests", hdrs_429, None
        )
        err_503 = urllib.error.HTTPError(
            "https://commons.wikimedia.org/w/api.php", 503, "Service Unavailable", hdrs_503, None
        )
        responses: list[object] = [
            err_429,
            err_503,
            _FakeResponse(json.dumps({"ok": True}).encode("utf-8")),
        ]

        def fake_urlopen(_req, timeout=None):
            item = responses.pop(0)
            if isinstance(item, Exception):
                raise item
            return item

        with mock.patch.object(miu.urllib.request, "urlopen", side_effect=fake_urlopen):
            data = miu.fetch_json(
                "https://commons.wikimedia.org/w/api.php",
                max_retries=3,
                backoff_base_sec=1.0,
                backoff_max_sec=10.0,
                sleep_fn=sleeps.append,
            )

        self.assertEqual(data, {"ok": True})
        # Attempt 0 used Retry-After=2.5; attempt 1 used exponential backoff 1.0 * 2^1 = 2.0
        self.assertEqual(sleeps, [2.5, 2.0])

    def test_fetch_json_raises_after_max_retries_and_does_not_retry_404(self):
        sleeps: list[float] = []

        def always_429(_req, timeout=None):
            raise urllib.error.HTTPError(
                "https://commons.wikimedia.org/w/api.php",
                429,
                "Too Many Requests",
                email.message.Message(),
                None,
            )

        with (
            mock.patch.object(miu.urllib.request, "urlopen", side_effect=always_429),
            self.assertRaises(urllib.error.HTTPError) as ctx,
        ):
            miu.fetch_json(
                "https://commons.wikimedia.org/w/api.php",
                max_retries=2,
                backoff_base_sec=1.5,
                backoff_max_sec=2.0,
                sleep_fn=sleeps.append,
            )
        self.assertEqual(ctx.exception.code, 429)
        self.assertEqual(sleeps, [1.5, 2.0])

        sleeps_404: list[float] = []

        def always_404(_req, timeout=None):
            raise urllib.error.HTTPError(
                "https://example.com/missing", 404, "Not Found", email.message.Message(), None
            )

        with (
            mock.patch.object(miu.urllib.request, "urlopen", side_effect=always_404),
            self.assertRaises(urllib.error.HTTPError) as ctx_404,
        ):
            miu.fetch_json(
                "https://example.com/missing",
                max_retries=3,
                sleep_fn=sleeps_404.append,
            )
        self.assertEqual(ctx_404.exception.code, 404)
        self.assertEqual(sleeps_404, [])

    def test_search_wikimedia_commons_items_paces_requests_and_trips_circuit_breaker(self):
        cb = miu.RateLimitCircuitBreaker(threshold=2)
        sleeps: list[float] = []
        calls: list[str] = []
        errors: list[str] = []

        def failing_429(url: str):
            calls.append(url)
            raise urllib.error.HTTPError(
                url, 429, "Too Many Requests", email.message.Message(), None
            )

        for idx in range(4):
            res = miu.search_wikimedia_commons_items(
                f"football query {idx} filetype:video",
                fetch_json_fn=failing_429,
                errors=errors,
                request_delay_sec=0.5 if idx > 0 else 0.0,
                sleep_fn=sleeps.append,
                circuit_breaker=cb,
            )
            self.assertEqual(res, [])

        self.assertTrue(cb.tripped)
        self.assertEqual(len(calls), 2)
        self.assertEqual(sleeps, [0.5])
        self.assertTrue(any("circuit breaker tripped" in err for err in errors))


class TestCallerModuleContractsAndIsolation(unittest.TestCase):
    def test_backward_compatible_bindings_and_user_agents(self):
        self.assertIs(fetch_audio.is_allowed_audio_license, miu.is_allowed_wikimedia_license)
        self.assertIs(
            fetch_footballer_broll.is_allowed_wikimedia_license,
            miu.is_allowed_wikimedia_license,
        )
        self.assertEqual(fetch_audio.WIKIMEDIA_API_URL, miu.WIKIMEDIA_COMMONS_API_URL)
        self.assertEqual(
            fetch_footballer_broll.WIKIMEDIA_COMMONS_API_URL, miu.WIKIMEDIA_COMMONS_API_URL
        )
        self.assertEqual(
            miu.DEFAULT_MEDIA_USER_AGENT,
            "PlaymakerMediaIngest/1.0 (https://footyarcade.com)",
        )
        self.assertEqual(
            fetch_audio.DEFAULT_HTTP_USER_AGENT,
            "PlaymakerAudioCurator/1.0 (https://footyarcade.com)",
        )
        self.assertEqual(
            fetch_broll.DEFAULT_HTTP_USER_AGENT,
            "PlaymakerBrollCurator/1.0 (https://footyarcade.com)",
        )

    def test_media_ingest_utils_is_stdlib_only_and_fetch_audio_has_no_broll_imports(self):
        utils_tree = ast.parse(
            Path(BASE_DIR, "scripts", "media_ingest_utils.py").read_text(encoding="utf-8")
        )
        stdlib_modules = sys.stdlib_module_names
        for node in ast.walk(utils_tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top_pkg = alias.name.split(".")[0]
                    self.assertIn(top_pkg, stdlib_modules)
            elif isinstance(node, ast.ImportFrom) and node.module:
                top_pkg = node.module.split(".")[0]
                self.assertIn(top_pkg, stdlib_modules)

        audio_tree = ast.parse(
            Path(BASE_DIR, "scripts", "fetch_audio.py").read_text(encoding="utf-8")
        )
        forbidden = {"scripts.fetch_broll", "scripts.broll_ffmpeg", "scripts.broll_manager"}
        for node in ast.walk(audio_tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    self.assertNotIn(alias.name, forbidden)
            elif isinstance(node, ast.ImportFrom) and node.module:
                self.assertNotIn(node.module, forbidden)


if __name__ == "__main__":
    unittest.main()
