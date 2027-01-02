import csv
import email.message
import io
import json
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import unicodedata
import unittest
import urllib.error
import urllib.parse
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import outreach_prospector  # noqa: E402


class FakeHTTPResponse:
    def __init__(self, body_dict):
        self._raw = json.dumps(body_dict).encode("utf-8")

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class TestOutreachProspector(unittest.TestCase):
    def test_no_hardcoded_webapp_url_in_source(self):
        src = (REPO_ROOT / "scripts" / "outreach_prospector.py").read_text(encoding="utf-8")
        self.assertNotIn("DEPLOYED_WEBAPP_URL", src)
        self.assertNotIn("script.google.com/macros/s/", src)

    def test_push_fails_closed_when_env_vars_missing(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with mock.patch("urllib.request.urlopen") as mock_urlopen:
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)
                self.assertFalse(ok)
                mock_urlopen.assert_not_called()

    def test_push_fails_closed_when_token_missing(self):
        with mock.patch.dict(
            os.environ,
            {"OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test/exec"},
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen") as mock_urlopen:
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)
                self.assertFalse(ok)
                mock_urlopen.assert_not_called()

    def test_push_sends_token_and_payload_from_env(self):
        captured = {}

        def fake_urlopen(req, timeout=15):
            captured["url"] = req.full_url
            captured["headers"] = dict(req.header_items())
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["timeout"] = timeout
            return FakeHTTPResponse({"status": "ok"})

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/env-deploy/exec",
                "OUTREACH_API_TOKEN": "super-secret-env-token",
            },
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                ok = outreach_prospector.push_to_google_sheet("fotmob.com", is_spanish=False)

        self.assertTrue(ok)
        self.assertEqual(captured["url"], "https://script.google.com/macros/s/env-deploy/exec")
        self.assertEqual(
            captured["body"],
            {
                "action": "prospect_domain",
                "domain": "fotmob.com",
                "isSpanish": False,
                "token": "super-secret-env-token",
            },
        )

    def test_verify_email_domain_doh_mx_success(self):
        doh_payload = {
            "Status": 0,
            "Answer": [
                {"name": "fotmob.com.", "type": 15, "TTL": 300, "data": "10 aspmx.l.google.com."}
            ],
        }
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch(
                    "urllib.request.urlopen", return_value=FakeHTTPResponse(doh_payload)
                ) as mock_open,
                mock.patch("subprocess.run") as mock_run,
            ):
                self.assertTrue(outreach_prospector.verify_email_domain("press@fotmob.com"))
                mock_open.assert_called_once()
                req = mock_open.call_args.args[0]
                self.assertIn("https://dns.google/resolve", req.full_url)
                self.assertIn("name=fotmob.com", req.full_url)
                self.assertIn("type=MX", req.full_url)
                mock_run.assert_not_called()

    def test_verify_email_domain_doh_nxdomain_rejected(self):
        doh_payload = {"Status": 3}
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch("urllib.request.urlopen", return_value=FakeHTTPResponse(doh_payload)),
                mock.patch("subprocess.run") as mock_run,
            ):
                self.assertFalse(
                    outreach_prospector.verify_email_domain(
                        "fake@nonexistent-domain-xyz-99999.invalid"
                    )
                )
                mock_run.assert_not_called()

    def test_verify_email_domain_doh_empty_or_null_mx_rejected(self):
        for payload in (
            {"Status": 0, "Answer": []},
            {"Status": 0, "Answer": [{"name": "fotmob.com.", "type": 1, "data": "1.2.3.4"}]},
            {"Status": 0, "Answer": [{"name": "fotmob.com.", "type": 15, "data": "0 ."}]},
        ):
            with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
                with (
                    mock.patch("urllib.request.urlopen", return_value=FakeHTTPResponse(payload)),
                    mock.patch("subprocess.run") as mock_run,
                ):
                    self.assertFalse(outreach_prospector.verify_email_domain("press@fotmob.com"))
                    mock_run.assert_not_called()

    def test_verify_email_domain_falls_back_to_dig_on_doh_error(self):
        dig_ok = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "fotmob.com"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 12345\n"
                "fotmob.com.\t300\tIN\tMX\t10 aspmx.l.google.com.\n"
            ),
            stderr="",
        )
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
                mock.patch("subprocess.run", return_value=dig_ok) as mock_run,
            ):
                self.assertTrue(outreach_prospector.verify_email_domain("press@fotmob.com"))
                mock_run.assert_called_once()
                self.assertEqual(
                    mock_run.call_args.args[0],
                    ["dig", "+noall", "+comments", "+answer", "MX", "fotmob.com"],
                )

    def test_verify_email_domain_fails_closed_when_doh_and_dig_fail(self):
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
                mock.patch("subprocess.run", side_effect=FileNotFoundError("dig not found")),
            ):
                self.assertFalse(outreach_prospector.verify_email_domain("press@fotmob.com"))

    def test_scan_prospect_domain_records_unverified_emails_on_dns_error(self):
        html = "<html><head><title>FotMob - Football</title></head><body><a href='mailto:Press@FotMob.com'>Contact</a></body></html>"
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch.object(
                    outreach_prospector, "fetch_url", return_value=(html, "https://fotmob.com")
                ),
                mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
                mock.patch("subprocess.run", side_effect=FileNotFoundError("dig not found")),
            ):
                result = outreach_prospector.scan_prospect_domain("https://www.FotMob.com/")

        self.assertEqual(result["domain"], "fotmob.com")
        self.assertEqual(result["company"], "FotMob")
        self.assertEqual(result["verified_emails"], [])
        self.assertEqual(result["unverified_emails"], ["press@fotmob.com"])
        self.assertIn("contact_forms", result)
        self.assertIn("socials", result)

    def test_extract_contacts_strips_script_style_and_filters_noise_emails(self):
        html = """
        <html>
          <head>
            <style>.hero::after { content: "style-leak@fotmob.com"; }</style>
            <script>
              const pkg = "core-js@3.2.1";
              const dsn = "https://abc@o123.ingest.sentry.io/42";
              const hidden = "script-leak@fotmob.com";
            </script>
          </head>
          <body>
            <p>Version core-js@3.2.1 and react-dom@18.2.0</p>
            <p>Telemetry: abc@o123.ingest.sentry.io, abc@sentry.wixpress.com, Root@Sentry.IO</p>
            <p>Placeholders: test@example.com, user@sub.example.org, info@example.net, fake@foo.invalid</p>
            <p>Assets: icon@2x.png, banner@3x.webp</p>
            <p>Real: Editorial@FotMob.com</p>
            <a href="mailto:Partners%40FotMob.com?subject=Hi">Email us</a>
            <a href="mailto:Ignored@Example.ORG">Placeholder mailto</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(html, "https://fotmob.com")
        self.assertEqual(
            set(extracted["emails"]),
            {"editorial@fotmob.com", "partners@fotmob.com"},
        )

    def test_extract_contacts_excludes_non_profile_social_routes(self):
        html = """
        <html>
          <body>
            <a href="https://twitter.com/share?url=https://fotmob.com">Share</a>
            <a href="https://twitter.com/intent/tweet?text=hi">Tweet</a>
            <a href="https://x.com/home">Home</a>
            <a href="https://x.com/search?q=football">Search</a>
            <a href="https://twitter.com/hashtag/football">Hashtag</a>
            <a href="https://twitter.com/sharer">Sharer</a>
            <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Video</a>
            <a href="https://www.instagram.com/p/Cx12345/">Post</a>
            <a href="https://www.instagram.com/reel/Cx12345/">Reel</a>
            <a href="https://www.instagram.com/reels/Cx12345/">Reels</a>
            <a href="https://www.instagram.com/explore/tags/football/">Explore</a>
            <a href="https://twitter.com/FotMob">Twitter Profile</a>
            <a href="https://www.instagram.com/fotmob.official/">Instagram Profile</a>
            <a href="https://www.youtube.com/@FotMob">YouTube Channel</a>
            <a href="https://www.linkedin.com/company/fotmob">LinkedIn Company</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(html, "https://fotmob.com")
        self.assertEqual(
            extracted["socials"],
            {
                "twitter": "https://twitter.com/FotMob",
                "instagram": "https://www.instagram.com/fotmob.official/",
                "youtube": "https://www.youtube.com/@FotMob",
                "linkedin": "https://www.linkedin.com/company/fotmob",
            },
        )

    def test_extract_contacts_returns_empty_socials_when_only_non_profile_routes_exist(self):
        html = """
        <html>
          <body>
            <a href="https://twitter.com/intent/tweet?text=hi">Tweet</a>
            <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Video</a>
            <a href="https://www.instagram.com/p/Cx12345/">Post</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(html, "https://fotmob.com")
        self.assertEqual(extracted["socials"], {})

    def test_validate_and_normalize_domain_accepts_public_fqdns_and_subdomains(self):
        self.assertEqual(
            outreach_prospector.validate_and_normalize_domain("  HTTPS://WWW.FotMob.com/// "),
            "fotmob.com",
        )
        self.assertEqual(
            outreach_prospector.validate_and_normalize_domain("http://blog.fotmob.com"),
            "blog.fotmob.com",
        )
        self.assertEqual(
            outreach_prospector.validate_and_normalize_domain("whoareya.com"),
            "whoareya.com",
        )

    def test_validate_and_normalize_domain_rejects_invalid_and_private_hosts(self):
        invalid_inputs = [
            "",
            "   ",
            None,
            "a" * 250 + ".com",
            "user:pass@fotmob.com",
            "fotmob.com:8080",
            "fotmob.com/path",
            "fotmob.com?foo=bar",
            "fotmob.com#section",
            "fot mob.com",
            "127.0.0.1",
            "169.254.169.254",
            "[::1]",
            "::1",
            "localhost",
            "http://www.localhost/",
            "printer.local",
            "metadata.google.internal",
            "app.localhost",
            "host.localdomain",
            "router.lan",
            "nas.home.arpa",
            "portal.intranet",
            "hr.corp",
        ]
        for raw in invalid_inputs:
            with self.subTest(raw=raw):
                with self.assertRaises(ValueError):
                    outreach_prospector.validate_and_normalize_domain(raw)

    def test_scan_prospect_domain_rejects_invalid_domain_before_fetch(self):
        with mock.patch.object(outreach_prospector, "fetch_url") as mock_fetch:
            for bad_domain in (
                "127.0.0.1",
                "localhost",
                "metadata.google.internal",
                "fotmob.com:8080",
            ):
                with self.subTest(bad_domain=bad_domain):
                    with self.assertRaises(ValueError):
                        outreach_prospector.scan_prospect_domain(bad_domain)
            mock_fetch.assert_not_called()

    def _make_fake_html_response(self, body: bytes, content_type: str = "text/html; charset=utf-8"):
        headers = email.message.Message()
        headers["Content-Type"] = content_type
        stream = io.BytesIO(body)

        class _Resp:
            status = 200

            def __init__(self):
                self.headers = headers
                self.bytes_read = 0

            def read(self, amt=-1):
                chunk = stream.read(amt)
                self.bytes_read += len(chunk)
                return chunk

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        return _Resp()

    def _make_redirect_error(self, url: str, code: int, location: str):
        headers = email.message.Message()
        headers["Location"] = location
        return urllib.error.HTTPError(url, code, "Redirect", headers, io.BytesIO(b""))

    def test_fetch_url_blocks_private_ips_and_dns_failures(self):
        blocked_ips = [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.5",
            "192.168.1.10",
            "169.254.169.254",
            "224.0.0.1",
            "240.0.0.1",
            "0.0.0.0",
            "::1",
            "fe80::1",
            "fc00::1",
            "::ffff:127.0.0.1",
        ]
        for ip in blocked_ips:
            with self.subTest(ip=ip):
                fake_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0))]
                fake_opener = mock.MagicMock()
                with (
                    mock.patch("socket.getaddrinfo", return_value=fake_addr),
                    mock.patch("urllib.request.build_opener", return_value=fake_opener),
                ):
                    html, base_url = outreach_prospector.fetch_url("https://fotmob.com")
                    self.assertIsNone(html)
                    self.assertEqual(base_url, "https://fotmob.com")
                    fake_opener.open.assert_not_called()

        # DNS lookup failure aborts before opening
        fake_opener = mock.MagicMock()
        with (
            mock.patch("socket.getaddrinfo", side_effect=socket.gaierror("NXDOMAIN")),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            html, _ = outreach_prospector.fetch_url("https://fotmob.com")
            self.assertIsNone(html)
            fake_opener.open.assert_not_called()

        # Redirect hop resolving to private IP must be blocked before opening hop 2
        opened_urls = []

        def fake_getaddrinfo(host, *_args, **_kwargs):
            if host == "fotmob.com":
                return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 0))]

        def fake_open(req, timeout=8):
            opened_urls.append(req.full_url)
            raise self._make_redirect_error(req.full_url, 301, "https://www.fotmob.com/")

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_open
        with (
            mock.patch("socket.getaddrinfo", side_effect=fake_getaddrinfo),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            html, _ = outreach_prospector.fetch_url("https://fotmob.com")
            self.assertIsNone(html)
            self.assertEqual(opened_urls, ["https://fotmob.com"])

    def test_fetch_url_blocks_cross_site_and_invalid_scheme_redirects(self):
        blocked_targets = [
            "https://evil.example/steal",
            "https://sub.fotmob.com/contact",
            "http://169.254.169.254/latest/meta-data",
            "http://localhost/admin",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://fotmob.com:8080/",
            "https://user@fotmob.com/",
        ]
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

        for target in blocked_targets:
            with self.subTest(target=target):
                opened_urls = []

                def fake_open(req, timeout=8, _target=target):
                    opened_urls.append(req.full_url)
                    raise self._make_redirect_error(req.full_url, 302, _target)

                fake_opener = mock.MagicMock()
                fake_opener.open.side_effect = fake_open
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=fake_opener),
                ):
                    html, base_url = outreach_prospector.fetch_url("https://fotmob.com")
                    self.assertIsNone(html)
                    self.assertEqual(base_url, "https://fotmob.com")
                    self.assertEqual(opened_urls, ["https://fotmob.com"])

    def test_fetch_url_follows_same_site_redirects_up_to_three_hops(self):
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

        # 3 hops succeed and return canonical base URL
        opened_urls = []

        def fake_open_3_hops(req, timeout=8):
            opened_urls.append(req.full_url)
            redirects = {
                "https://fotmob.com": (301, "https://www.fotmob.com/"),
                "https://www.fotmob.com/": (302, "/en"),
                "https://www.fotmob.com/en": (308, "/en/"),
            }
            if req.full_url in redirects:
                code, loc = redirects[req.full_url]
                raise self._make_redirect_error(req.full_url, code, loc)
            return self._make_fake_html_response(b"<html><body>ok</body></html>")

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_open_3_hops
        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            html, base_url = outreach_prospector.fetch_url("https://fotmob.com")
            self.assertEqual(html, "<html><body>ok</body></html>")
            self.assertEqual(base_url, "https://www.fotmob.com")
            self.assertEqual(len(opened_urls), 4)

        # 4th hop must be aborted without fetching hop 4
        opened_urls_4 = []

        def fake_open_4_hops(req, timeout=8):
            opened_urls_4.append(req.full_url)
            redirects = {
                "https://fotmob.com": (301, "https://www.fotmob.com/h1"),
                "https://www.fotmob.com/h1": (301, "/h2"),
                "https://www.fotmob.com/h2": (301, "/h3"),
                "https://www.fotmob.com/h3": (301, "/h4"),
            }
            if req.full_url in redirects:
                code, loc = redirects[req.full_url]
                raise self._make_redirect_error(req.full_url, code, loc)
            return self._make_fake_html_response(b"<html><body>unreachable</body></html>")

        fake_opener_4 = mock.MagicMock()
        fake_opener_4.open.side_effect = fake_open_4_hops
        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=fake_opener_4),
        ):
            html, base_url = outreach_prospector.fetch_url("https://fotmob.com")
            self.assertIsNone(html)
            self.assertEqual(base_url, "https://www.fotmob.com")
            self.assertEqual(len(opened_urls_4), 4)
            self.assertNotIn("https://www.fotmob.com/h4", opened_urls_4)

    def test_fetch_url_cross_host_redirects_opt_in_follows_rss_redirects(self):
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        rss_body = (
            b'<?xml version="1.0"?><rss><channel>'
            b"<link>https://footypodcast.example/</link>"
            b"</channel></rss>"
        )
        rss_types = ("application/rss+xml", "application/xml", "text/xml")

        redirect_cases = [
            (
                "cross-subdomain-301",
                "https://feeds.megaphone.fm/footyshow",
                301,
                "https://rss.megaphone.fm/footyshow.xml",
                "https://rss.megaphone.fm",
            ),
            (
                "cross-host-302",
                "https://feeds.feedburner.com/footyshow",
                302,
                "https://feeds.acast.com/public/shows/footyshow",
                "https://feeds.acast.com",
            ),
            (
                "cross-host-307",
                "https://feeds.feedburner.com/footyshow",
                307,
                "https://feeds.acast.com/public/shows/footyshow",
                "https://feeds.acast.com",
            ),
            (
                "cross-host-308",
                "https://feeds.megaphone.fm/footyshow",
                308,
                "https://rss.megaphone.fm/footyshow.xml",
                "https://rss.megaphone.fm",
            ),
        ]

        for label, start_url, status_code, target_url, expected_base in redirect_cases:
            with self.subTest(case=label):
                opened_urls = []

                def fake_open(req, timeout=8, _start=start_url, _code=status_code, _dst=target_url):
                    opened_urls.append(req.full_url)
                    if req.full_url == _start:
                        raise self._make_redirect_error(req.full_url, _code, _dst)
                    return self._make_fake_html_response(
                        rss_body, content_type="application/rss+xml; charset=utf-8"
                    )

                fake_opener = mock.MagicMock()
                fake_opener.open.side_effect = fake_open
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=fake_opener),
                ):
                    body, base_url = outreach_prospector.fetch_url(
                        start_url,
                        allowed_content_types=rss_types,
                        allow_cross_host_redirects=True,
                    )
                    self.assertEqual(body, rss_body.decode("utf-8"))
                    self.assertEqual(base_url, expected_base)
                    self.assertEqual(opened_urls, [start_url, target_url])

                # Default (allow_cross_host_redirects=False) still rejects cross-subdomain/cross-host
                default_opened = []

                def fake_open_default(
                    req, timeout=8, _start=start_url, _code=status_code, _dst=target_url
                ):
                    default_opened.append(req.full_url)
                    if req.full_url == _start:
                        raise self._make_redirect_error(req.full_url, _code, _dst)
                    return self._make_fake_html_response(
                        rss_body, content_type="application/rss+xml; charset=utf-8"
                    )

                default_opener = mock.MagicMock()
                default_opener.open.side_effect = fake_open_default
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=default_opener),
                ):
                    body, _ = outreach_prospector.fetch_url(
                        start_url,
                        allowed_content_types=rss_types,
                    )
                    self.assertIsNone(body)
                    self.assertEqual(default_opened, [start_url])

    def test_fetch_url_cross_host_redirects_blocks_ssrf_and_enforces_limits(self):
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        rss_types = ("application/rss+xml", "application/xml", "text/xml")

        # 1. Blocked URL targets on redirect hop (literal private IP, loopback, port, creds, scheme)
        blocked_targets = [
            "http://169.254.169.254/latest/meta-data",
            "http://127.0.0.1/feed.xml",
            "http://localhost/feed.xml",
            "https://[::1]/feed.xml",
            "https://feeds.acast.com:8443/feed.xml",
            "https://user:pass@feeds.acast.com/feed.xml",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ftp://feeds.acast.com/feed.xml",
        ]
        for target in blocked_targets:
            with self.subTest(blocked_target=target):
                opened_urls = []

                def fake_open(req, timeout=8, _target=target):
                    opened_urls.append(req.full_url)
                    raise self._make_redirect_error(req.full_url, 302, _target)

                fake_opener = mock.MagicMock()
                fake_opener.open.side_effect = fake_open
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=fake_opener),
                ):
                    body, _ = outreach_prospector.fetch_url(
                        "https://feeds.feedburner.com/footyshow",
                        allowed_content_types=rss_types,
                        allow_cross_host_redirects=True,
                    )
                    self.assertIsNone(body)
                    self.assertEqual(opened_urls, ["https://feeds.feedburner.com/footyshow"])

        # 2. Cross-host redirect whose DNS resolves to a private IP fails closed before hop 2
        opened_dns_urls = []

        def fake_getaddrinfo(host, *_args, **_kwargs):
            if host == "feeds.feedburner.com":
                return public_addr
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", 0))]

        def fake_open_dns(req, timeout=8):
            opened_dns_urls.append(req.full_url)
            raise self._make_redirect_error(
                req.full_url, 301, "https://internal-rebind.example/feed.xml"
            )

        dns_opener = mock.MagicMock()
        dns_opener.open.side_effect = fake_open_dns
        with (
            mock.patch("socket.getaddrinfo", side_effect=fake_getaddrinfo),
            mock.patch("urllib.request.build_opener", return_value=dns_opener),
        ):
            body, _ = outreach_prospector.fetch_url(
                "https://feeds.feedburner.com/footyshow",
                allowed_content_types=rss_types,
                allow_cross_host_redirects=True,
            )
            self.assertIsNone(body)
            self.assertEqual(opened_dns_urls, ["https://feeds.feedburner.com/footyshow"])

        # 3. Enforces max_hops on cross-host redirect chains
        hop_urls = []

        def fake_open_hops(req, timeout=8):
            hop_urls.append(req.full_url)
            chain = {
                "https://hop0.example/feed": "https://hop1.example/feed",
                "https://hop1.example/feed": "https://hop2.example/feed",
                "https://hop2.example/feed": "https://hop3.example/feed",
                "https://hop3.example/feed": "https://hop4.example/feed",
            }
            if req.full_url in chain:
                raise self._make_redirect_error(req.full_url, 302, chain[req.full_url])
            return self._make_fake_html_response(b"<rss/>", content_type="application/rss+xml")

        hop_opener = mock.MagicMock()
        hop_opener.open.side_effect = fake_open_hops
        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=hop_opener),
        ):
            body, _ = outreach_prospector.fetch_url(
                "https://hop0.example/feed",
                max_hops=3,
                allowed_content_types=rss_types,
                allow_cross_host_redirects=True,
            )
            self.assertIsNone(body)
            self.assertEqual(len(hop_urls), 4)
            self.assertNotIn("https://hop4.example/feed", hop_urls)

    def test_fetch_url_enforces_2mib_response_size_cap(self):
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        oversized = b"a" * (outreach_prospector.MAX_RESPONSE_BYTES + 65536)
        resp = self._make_fake_html_response(oversized)
        fake_opener = mock.MagicMock()
        fake_opener.open.return_value = resp

        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            html, base_url = outreach_prospector.fetch_url("https://fotmob.com")

        self.assertIsNotNone(html)
        self.assertEqual(base_url, "https://fotmob.com")
        self.assertEqual(len(html), outreach_prospector.MAX_RESPONSE_BYTES)
        self.assertEqual(resp.bytes_read, outreach_prospector.MAX_RESPONSE_BYTES)

    def test_extract_contacts_unescapes_html_and_excludes_invalid_form_links(self):
        html = """
        <html>
          <body>
            <p>Press: press&#64;fotmob.com and partners&#x40;fotmob.com</p>
            <a href="javascript:openContact()">JS Contact</a>
            <a href="javascript:void(0)">Contact Void</a>
            <a href="tel:+1-800-contact">Call Support</a>
            <a href="#contact-section">Jump to Contact</a>
            <a href="/contact-team">Real Contact Form</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(html, "https://www.fotmob.com")
        self.assertEqual(set(extracted["emails"]), {"press@fotmob.com", "partners@fotmob.com"})
        self.assertEqual(extracted["contact_forms"], ["https://www.fotmob.com/contact-team"])

    def test_scan_prospect_domain_unescapes_title_reuses_canonical_url_and_crawls_forms_first(self):
        fetched_urls = []

        def fake_fetch(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://fotmob.com":
                return (
                    "<html><head><title>FotMob &amp; Partners - Scores</title></head>"
                    "<body><a href='/reach-contact-us'>Reach Us</a></body></html>",
                    "https://www.fotmob.com",
                )
            if url == "https://www.fotmob.com/reach-contact-us":
                return (
                    "<html><body>Email: hello&#64;fotmob.com</body></html>",
                    "https://www.fotmob.com",
                )
            return None, "https://www.fotmob.com"

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            result = outreach_prospector.scan_prospect_domain("fotmob.com")

        self.assertEqual(result["company"], "FotMob & Partners")
        self.assertEqual(result["verified_emails"], ["hello@fotmob.com"])
        self.assertEqual(
            fetched_urls,
            ["https://fotmob.com", "https://www.fotmob.com/reach-contact-us"],
        )

    def test_cli_input_file_dedupe_csv_csv_out_and_delay(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = pathlib.Path(tmpdir)
            input_file = tmp / "domains.txt"
            input_file.write_text(
                "# Batch domains\nfotmob.com\nwww.biwenger.com, whoareya.com\n",
                encoding="utf-8",
            )
            dedupe_csv = tmp / "existing.csv"
            dedupe_csv.write_text(
                "Target Company,Email,Notes\nFotMob,press@fotmob.com,https://www.fotmob.com\n",
                encoding="utf-8",
            )
            csv_out = tmp / "results.csv"

            scanned = []

            def fake_scan(domain, *, language="es"):
                scanned.append((domain, language))
                return {
                    "domain": domain,
                    "company": domain.split(".")[0].title(),
                    "verified_emails": [f"info@{domain}"],
                    "unverified_emails": [],
                    "contact_forms": [f"https://{domain}/contact"],
                    "socials": {"twitter": f"https://x.com/{domain.split('.')[0]}"},
                }

            with (
                mock.patch.object(
                    outreach_prospector, "scan_prospect_domain", side_effect=fake_scan
                ),
                mock.patch("time.sleep") as mock_sleep,
            ):
                rc = outreach_prospector.main(
                    [
                        "--input-file",
                        str(input_file),
                        "--dedupe-csv",
                        str(dedupe_csv),
                        "--csv-out",
                        str(csv_out),
                        "--delay",
                        "0.25",
                        "--en",
                    ]
                )

            self.assertEqual(rc, 0)
            self.assertEqual(scanned, [("biwenger.com", "en"), ("whoareya.com", "en")])
            mock_sleep.assert_called_once_with(0.25)

            with csv_out.open(encoding="utf-8", newline="") as fh:
                rows = list(csv.DictReader(fh))
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["domain"], "biwenger.com")
            self.assertEqual(rows[0]["verified_emails"], "info@biwenger.com")
            self.assertEqual(rows[0]["twitter"], "https://x.com/biwenger")
            self.assertEqual(rows[1]["domain"], "whoareya.com")

    def test_cli_backward_compatible_positional_domains_and_push(self):
        fake_result = {
            "domain": "fotmob.com",
            "company": "FotMob",
            "verified_emails": ["press@fotmob.com"],
            "unverified_emails": [],
            "contact_forms": [],
            "socials": {},
        }
        with (
            mock.patch.object(
                outreach_prospector, "scan_prospect_domain", return_value=fake_result
            ) as mock_scan,
            mock.patch.object(
                outreach_prospector, "push_to_google_sheet", return_value=True
            ) as mock_push,
        ):
            rc = outreach_prospector.main(["fotmob.com", "--en", "--push"])

        self.assertEqual(rc, 0)
        mock_scan.assert_called_once_with("fotmob.com", language="en")
        mock_push.assert_called_once_with("fotmob.com", is_spanish=False)

    def test_discovery_parses_itunes_podcast_payload_and_rss_fallback(self):
        import outreach_discovery

        payload = {
            "results": [
                {
                    "collectionName": "Premier League Quiz Show",
                    "collectionViewUrl": "https://podcasts.apple.com/us/podcast/id123",
                    "feedUrl": "https://feeds.buzzsprout.com/12345.rss",
                },
                {
                    "collectionName": "Direct Football Blogcast",
                    "collectionViewUrl": "https://www.tacticalfooty.co.uk/podcast",
                    "feedUrl": "https://www.tacticalfooty.co.uk/feed.xml",
                },
            ]
        }
        rss_xml = (
            '<?xml version="1.0"?><rss><channel>'
            "<title>Premier League Quiz Show</title>"
            "<link>https://www.plquizshow.com/</link>"
            "</channel></rss>"
        )
        candidates = outreach_discovery.parse_itunes_podcast_payload(
            payload,
            outreach_prospector.validate_and_normalize_domain,
            rss_fetcher=lambda _url: rss_xml,
        )
        domains = [c["domain"] for c in candidates]
        self.assertEqual(domains, ["plquizshow.com", "tacticalfooty.co.uk"])
        self.assertTrue(all(c["source"] == "itunes_podcasts" for c in candidates))

    def test_discovery_parses_wikidata_sparql_and_excludes_social_hosts(self):
        import outreach_discovery

        sparql_payload = {
            "results": {
                "bindings": [
                    {
                        "itemLabel": {"value": "Football Analytics Daily"},
                        "website": {"value": "https://www.footballanalyticsdaily.com/"},
                    },
                    {
                        "itemLabel": {"value": "Excluded Twitter"},
                        "website": {"value": "https://twitter.com/football"},
                    },
                    {
                        "itemLabel": {"value": "Known Parked"},
                        "website": {"value": "https://mundomaldini.com"},
                    },
                ]
            }
        }
        candidates = outreach_discovery.parse_wikidata_sparql_payload(
            sparql_payload,
            outreach_prospector.validate_and_normalize_domain,
        )
        self.assertEqual([c["domain"] for c in candidates], ["footballanalyticsdaily.com"])
        self.assertEqual(candidates[0]["source"], "wikidata_sparql")

    def test_discovery_extracts_bounded_outbound_links(self):
        import outreach_discovery

        html = """
        <html><body>
          <a href="https://twitter.com/footy">Social</a>
          <a href="https://seedfooty.com/about">Same site</a>
          <a href="https://footballtriviaworld.com/daily">Trivia</a>
          <a href="https://futbolretro.es/archivo">Retro</a>
          <a href="https://playmaker.best/">Self</a>
        </body></html>
        """
        outbound = outreach_discovery.extract_outbound_domains_from_html(
            html,
            "seedfooty.com",
            outreach_prospector.validate_and_normalize_domain,
            max_links=5,
        )
        self.assertEqual(outbound, ["footballtriviaworld.com", "futbolretro.es"])

    def test_relevance_scoring_distinguishes_football_vs_unrelated_sites(self):
        import outreach_discovery

        en_football = outreach_discovery.score_football_relevance(
            "dailyfootyquiz.com",
            "Daily Football Quiz & Premier League Trivia",
            "<html><body>Guess the Champions League striker and starting XI lineup.</body></html>",
            language="en",
        )
        self.assertTrue(en_football["is_relevant"])
        self.assertGreaterEqual(en_football["score"], 3)

        es_football = outreach_discovery.score_football_relevance(
            "retosdefutbol.es",
            "Retos de Fútbol y Fichajes de LaLiga",
            "<html><body>Adivina goleadores, alineaciones y fantasy Biwenger.</body></html>",
            language="es",
        )
        self.assertTrue(es_football["is_relevant"])
        self.assertGreaterEqual(es_football["score"], 3)

        unrelated = outreach_discovery.score_football_relevance(
            "artisanbakery.example",
            "Artisan Sourdough Bakery",
            "<html><body>Fresh croissants, bread, and espresso every morning.</body></html>",
            language="en",
        )
        self.assertFalse(unrelated["is_relevant"])
        self.assertLess(unrelated["score"], outreach_discovery.MIN_FOOTBALL_RELEVANCE_SCORE)

    def test_scan_rejects_blocked_prefixes_parked_html_and_suspect_mx(self):
        # 1. Blocked prefixes rejected, clean partner inbox selected as primary_email
        html = (
            "<html><head><title>Footy Quiz Daily</title></head><body>"
            "Premier League football trivia: support@footyquiz.example, "
            "noreply@footyquiz.example, api@footyquiz.example, "
            "partners@footyquiz.example</body></html>"
        )
        with (
            mock.patch.object(
                outreach_prospector,
                "fetch_url",
                return_value=(html, "https://footyquiz.example"),
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res = outreach_prospector.scan_prospect_domain("footyquiz.example", language="en")

        self.assertEqual(res["primary_email"], "partners@footyquiz.example")
        self.assertEqual(res["verified_emails"], ["partners@footyquiz.example"])
        self.assertIn("support@footyquiz.example", res["rejected_emails"])
        self.assertIn("noreply@footyquiz.example", res["rejected_emails"])
        self.assertIn("api@footyquiz.example", res["rejected_emails"])
        self.assertTrue(res["mx_verified"])
        self.assertFalse(res["parked"])

        # 2. Parked HTML rejected completely
        parked_html = (
            "<html><head><title>Buy this domain</title></head>"
            "<body>This domain is parked free, courtesy of sedoparking. "
            "contact@parkedfooty.example</body></html>"
        )
        with (
            mock.patch.object(
                outreach_prospector,
                "fetch_url",
                return_value=(parked_html, "https://parkedfooty.example"),
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            parked_res = outreach_prospector.scan_prospect_domain(
                "parkedfooty.example", language="en"
            )
        self.assertTrue(parked_res["parked"])
        self.assertEqual(parked_res["primary_email"], "")
        self.assertFalse(parked_res["mx_verified"])

        # 3. Suspect MX host rejected by verify_email_domain
        suspect_doh = {
            "Status": 0,
            "Answer": [
                {
                    "name": "parked.example.",
                    "type": 15,
                    "TTL": 300,
                    "data": "10 mail.sedoparking.com.",
                }
            ],
        }
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with mock.patch("urllib.request.urlopen", return_value=FakeHTTPResponse(suspect_doh)):
                self.assertFalse(outreach_prospector.verify_email_domain("info@parked.example"))

    def test_push_verified_prospects_batch_auth_and_payload(self):
        sample = [
            {
                "domain": "footyquiz.example",
                "company": "Footy Quiz",
                "email": "partners@footyquiz.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
        ]
        # Fails closed without env vars
        with mock.patch.dict(os.environ, {}, clear=True):
            with mock.patch("urllib.request.urlopen") as mock_open:
                self.assertIsNone(outreach_prospector.push_verified_prospects_batch(sample))
                mock_open.assert_not_called()

        captured = {}

        def fake_urlopen(req, timeout=30):
            captured["url"] = req.full_url
            captured["body"] = json.loads(req.data.decode("utf-8"))
            return FakeHTTPResponse({"status": "ok", "result": {"insertedReady": 1}})

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                "OUTREACH_API_TOKEN": "batch-secret-token",
            },
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                resp = outreach_prospector.push_verified_prospects_batch(sample)

        self.assertEqual(resp["status"], "ok")
        self.assertEqual(captured["body"]["action"], "ingest_verified_prospects")
        self.assertEqual(captured["body"]["token"], "batch-secret-token")
        self.assertEqual(captured["body"]["prospects"], sample)

    def test_cli_discover_dry_run_deduplicates_against_existing_csvs(self):
        # Load an existing domain from outreach_english_leads.csv to verify dedup
        existing_domains = outreach_prospector._load_dedupe_domains_from_csv(
            [
                str(REPO_ROOT / "outreach_english_leads.csv"),
                str(REPO_ROOT / "outreach_spanish_leads.csv"),
            ]
        )
        self.assertTrue(len(existing_domains) > 0)
        known_domain = sorted(existing_domains)[0]

        def fake_discover(lang, _norm, _fetch, **_kwargs):
            if lang == "en":
                return [
                    {"domain": known_domain, "language": "en", "source": "curated_directory"},
                    {
                        "domain": "freshfootyquiz.example",
                        "language": "en",
                        "source": "itunes_podcasts",
                    },
                ]
            return [
                {
                    "domain": "nuevofutboltrivia.example",
                    "language": "es",
                    "source": "wikidata_sparql",
                },
            ]

        def fake_scan(domain, *, language="es", source="manual", category_bucket=""):
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "parked": False,
                "relevance_score": 5,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [f"https://{domain}/contact"],
                "socials": {},
            }

        with tempfile.TemporaryDirectory() as tmpdir:
            json_out = os.path.join(tmpdir, "summary.json")
            with (
                mock.patch.object(
                    outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
                ),
                mock.patch.object(
                    outreach_prospector, "scan_prospect_domain", side_effect=fake_scan
                ),
                mock.patch.object(
                    outreach_prospector, "push_verified_prospects_batch"
                ) as mock_push_batch,
            ):
                rc = outreach_prospector.main(
                    [
                        "--discover",
                        "--lang",
                        "both",
                        "--max-prospects",
                        "5",
                        "--dry-run",
                        "--push-verified",
                        "--json-out",
                        json_out,
                    ]
                )
            self.assertEqual(rc, 0)
            mock_push_batch.assert_not_called()
            summary = json.loads(pathlib.Path(json_out).read_text(encoding="utf-8"))
            output_domains = {p["domain"] for p in summary["prospects"]}
            self.assertEqual(
                output_domains, {"freshfootyquiz.example", "nuevofutboltrivia.example"}
            )
            self.assertEqual(output_domains & existing_domains, set())
            self.assertGreaterEqual(summary["skipped_duplicates"], 1)

    def test_push_verified_prospects_batch_chunks_at_50_with_60s_timeout(self):
        prospects = [
            {
                "domain": f"club{i}.example",
                "company": f"Club {i}",
                "email": f"partners@club{i}.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
            for i in range(115)
        ]
        sent_chunks = []
        observed_timeouts = []

        def fake_urlopen(req, timeout=None):
            body = json.loads(req.data.decode("utf-8"))
            sent_chunks.append(body["prospects"])
            observed_timeouts.append(timeout)
            return FakeHTTPResponse(
                {
                    "status": "ok",
                    "result": {
                        "insertedReady": len(body["prospects"]),
                        "insertedPendingReview": 0,
                        "insertedNeedsFallback": 0,
                        "skippedDuplicate": 0,
                        "skippedSuppressed": 0,
                        "rejectedInvalid": 0,
                        "truncatedCount": 0,
                        "truncated": False,
                        "details": [{"domain": p["domain"]} for p in body["prospects"]],
                    },
                }
            )

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                "OUTREACH_API_TOKEN": "batch-secret-token",
            },
            clear=True,
        ):
            with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                resp = outreach_prospector.push_verified_prospects_batch(prospects)

        self.assertIsNotNone(resp)
        self.assertEqual(resp["status"], "ok")
        self.assertEqual([len(c) for c in sent_chunks], [50, 50, 15])
        self.assertEqual(observed_timeouts, [60, 60, 60])
        self.assertEqual(resp["chunks"], 3)
        self.assertEqual(resp["result"]["insertedReady"], 115)
        self.assertEqual(len(resp["result"]["details"]), 115)

    def test_cli_discover_push_verified_exits_one_on_batch_push_failure(self):
        def fake_discover(_lang, _norm, _fetch, **_kwargs):
            return [
                {
                    "domain": "freshfootyquiz.example",
                    "language": "en",
                    "source": "itunes_podcasts",
                }
            ]

        def fake_scan(domain, *, language="en", source="manual", category_bucket=""):
            return {
                "domain": domain,
                "company": "Fresh Footy Quiz",
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "parked": False,
                "relevance_score": 5,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [],
                "socials": {},
            }

        with tempfile.TemporaryDirectory() as tmpdir:
            json_out = os.path.join(tmpdir, "summary.json")
            with (
                mock.patch.object(
                    outreach_prospector,
                    "fetch_existing_sheet_domains",
                    return_value=(set(), set()),
                ),
                mock.patch.object(
                    outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
                ),
                mock.patch.object(
                    outreach_prospector, "scan_prospect_domain", side_effect=fake_scan
                ),
                mock.patch.object(
                    outreach_prospector, "push_verified_prospects_batch", return_value=None
                ),
            ):
                rc = outreach_prospector.main(
                    [
                        "--discover",
                        "--lang",
                        "en",
                        "--max-prospects",
                        "5",
                        "--push-verified",
                        "--json-out",
                        json_out,
                    ]
                )
            self.assertEqual(rc, 1)
            summary = json.loads(pathlib.Path(json_out).read_text(encoding="utf-8"))
            self.assertFalse(summary["ok"])
            self.assertFalse(summary["push_ok"])
            self.assertEqual(summary["accepted"], 1)

    def test_cli_discover_push_verified_exits_one_on_domain_fetch_failure(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            json_out = os.path.join(tmpdir, "summary.json")
            with mock.patch.dict(
                os.environ,
                {
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                    "OUTREACH_API_TOKEN": "secret-token",
                },
                clear=True,
            ):
                with mock.patch(
                    "urllib.request.urlopen", side_effect=urllib.error.URLError("network down")
                ):
                    rc = outreach_prospector.main(
                        [
                            "--discover",
                            "--lang",
                            "en",
                            "--max-prospects",
                            "5",
                            "--push-verified",
                            "--json-out",
                            json_out,
                        ]
                    )
            self.assertEqual(rc, 1)
            summary = json.loads(pathlib.Path(json_out).read_text(encoding="utf-8"))
            self.assertFalse(summary["ok"])
            self.assertFalse(summary["domain_fetch_ok"])
            self.assertTrue(summary["errors"])

    def test_weekly_outreach_workflow_uploads_summary_artifact_and_writes_step_summary(self):
        wf = (REPO_ROOT / ".github" / "workflows" / "weekly_outreach_discovery.yml").read_text(
            encoding="utf-8"
        )
        summary_script = (
            REPO_ROOT / "scripts" / "format_outreach_discovery_summaries.py"
        ).read_text(encoding="utf-8")
        self.assertIn("actions/upload-artifact@", wf)
        self.assertIn("/tmp/outreach_discovery_summary.json", wf)
        self.assertIn("scripts/format_outreach_discovery_summaries.py discovery", wf)
        self.assertIn("scripts/format_outreach_discovery_summaries.py live-verify", wf)
        self.assertIn("GITHUB_STEP_SUMMARY", summary_script)
        self.assertGreaterEqual(wf.count("if: always()"), 2)
        self.assertIn("cron: '0 4 * * 0'", wf)
        self.assertNotIn("cron: '0 7 * * 0'", wf)
        self.assertIn('"${GITHUB_EVENT_NAME:-}" = "schedule"', wf)
        self.assertIn('if [ "$INPUT_DRY_RUN" = "true" ]; then', wf)

    def test_push_verified_prospects_batch_retries_transient_lock_responses_with_backoff(self):
        sample = [
            {
                "domain": "footyquiz.example",
                "company": "Footy Quiz",
                "email": "partners@footyquiz.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
        ]
        responses = [
            FakeHTTPResponse({"status": "busy", "message": "Pipeline busy"}),
            FakeHTTPResponse({"status": "locked", "message": "Script lock held"}),
            FakeHTTPResponse(
                {
                    "status": "error",
                    "code": "locked",
                    "retryable": True,
                    "message": "Could not acquire script lock for prospect ingestion after waiting 15000ms; retry shortly",
                }
            ),
            FakeHTTPResponse({"status": "ok", "result": {"insertedReady": 1}}),
        ]

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                "OUTREACH_API_TOKEN": "batch-secret-token",
            },
            clear=True,
        ):
            with (
                mock.patch("urllib.request.urlopen", side_effect=responses) as mock_open,
                mock.patch("time.sleep") as mock_sleep,
            ):
                resp = outreach_prospector.push_verified_prospects_batch(sample)

        self.assertIsNotNone(resp)
        self.assertEqual(resp["status"], "ok")
        self.assertEqual(resp["result"]["insertedReady"], 1)
        self.assertEqual(mock_open.call_count, 4)
        self.assertEqual(
            [call.args[0] for call in mock_sleep.call_args_list],
            [2.0, 4.0, 8.0],
        )

    def test_push_verified_prospects_batch_caps_retries_and_returns_none_when_exhausted(self):
        sample = [
            {
                "domain": "footyquiz.example",
                "company": "Footy Quiz",
                "email": "partners@footyquiz.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
        ]

        with mock.patch.dict(
            os.environ,
            {
                "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                "OUTREACH_API_TOKEN": "batch-secret-token",
            },
            clear=True,
        ):
            with (
                mock.patch(
                    "urllib.request.urlopen",
                    side_effect=lambda *_a, **_kw: FakeHTTPResponse(
                        {"status": "locked", "message": "Script lock unavailable"}
                    ),
                ) as mock_open,
                mock.patch("time.sleep") as mock_sleep,
            ):
                resp = outreach_prospector.push_verified_prospects_batch(sample)

        self.assertIsNone(resp)
        self.assertEqual(mock_open.call_count, outreach_prospector.INGEST_LOCK_MAX_RETRIES + 1)
        self.assertEqual(
            [call.args[0] for call in mock_sleep.call_args_list],
            [2.0, 4.0, 8.0, 16.0],
        )

    def test_push_verified_prospects_batch_does_not_retry_permanent_errors(self):
        sample = [
            {
                "domain": "footyquiz.example",
                "company": "Footy Quiz",
                "email": "partners@footyquiz.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
        ]
        permanent_responses = [
            {"status": "unauthorized"},
            {"status": "error", "message": "Invalid prospects payload: expected an array"},
            {"status": "error", "message": "Invalid domain: blocked domain"},
        ]

        for payload in permanent_responses:
            with self.subTest(payload=payload):
                with mock.patch.dict(
                    os.environ,
                    {
                        "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test-deploy/exec",
                        "OUTREACH_API_TOKEN": "batch-secret-token",
                    },
                    clear=True,
                ):
                    with (
                        mock.patch(
                            "urllib.request.urlopen",
                            return_value=FakeHTTPResponse(payload),
                        ) as mock_open,
                        mock.patch("time.sleep") as mock_sleep,
                    ):
                        resp = outreach_prospector.push_verified_prospects_batch(sample)

                self.assertIsNone(resp)
                self.assertEqual(mock_open.call_count, 1)
                mock_sleep.assert_not_called()

    def test_extract_contacts_and_scan_filter_contact_forms_to_sorted_same_site_urls(self):
        html = """
        <html>
          <head><title>Footy Quiz - Premier League Trivia</title></head>
          <body>
            <a href="https://support.zendesk.com/hc/en-us/contact">Offsite Zendesk</a>
            <a href="https://otherfootball.example/contact">Offsite Domain</a>
            <a href="https://sub.footyquiz.example/contact">Subdomain</a>
            <a href="/support-center#top">Support</a>
            <a href="/contact-us">Contact</a>
            <a href="/advertise">Advertise</a>
            <a href="/help-desk">Help</a>
            <a href="https://www.footyquiz.example/contact-us">Duplicate WWW</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(
            html, "https://footyquiz.example"
        )
        self.assertEqual(
            extracted["contact_forms"],
            [
                "https://footyquiz.example/advertise",
                "https://footyquiz.example/contact-us",
                "https://footyquiz.example/help-desk",
            ],
        )

        with (
            mock.patch.object(
                outreach_prospector,
                "fetch_url",
                return_value=(html, "https://footyquiz.example"),
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            scan_res = outreach_prospector.scan_prospect_domain("footyquiz.example", language="en")

        self.assertEqual(
            scan_res["contact_forms"],
            [
                "https://footyquiz.example/advertise",
                "https://footyquiz.example/contact-us",
                "https://footyquiz.example/help-desk",
            ],
        )
        payload = outreach_prospector.build_verified_prospect_payload(scan_res)
        self.assertEqual(payload["contactForm"], "https://footyquiz.example/advertise")

    def test_cli_manual_mode_exits_one_when_push_fails_and_passes_language(self):
        fake_result = {
            "domain": "fotmob.com",
            "company": "FotMob",
            "verified_emails": ["press@fotmob.com"],
            "unverified_emails": [],
            "contact_forms": [],
            "socials": {},
        }
        with (
            mock.patch.object(
                outreach_prospector, "scan_prospect_domain", return_value=fake_result
            ) as mock_scan,
            mock.patch.object(
                outreach_prospector, "push_to_google_sheet", return_value=False
            ) as mock_push,
        ):
            rc = outreach_prospector.main(["fotmob.com", "--en", "--push"])

        self.assertEqual(rc, 1)
        mock_scan.assert_called_once_with("fotmob.com", language="en")
        mock_push.assert_called_once_with("fotmob.com", is_spanish=False)

    def test_run_discovery_pipeline_flushes_partial_summary_on_exception_and_sigterm(self):
        import signal

        def fake_discover(_lang, _norm, _fetch, **_kwargs):
            return [
                {"domain": "firstfooty.example", "language": "en", "source": "itunes_podcasts"},
                {"domain": "secondfooty.example", "language": "en", "source": "itunes_podcasts"},
            ]

        def _ok_scan_result(domain, language, source):
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "parked": False,
                "relevance_score": 5,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [],
                "socials": {},
            }

        # 1. Partial summary flushed when an unexpected exception aborts scanning
        def fake_scan_raises(domain, *, language="en", source="manual", category_bucket=""):
            if domain == "secondfooty.example":
                raise RuntimeError("simulated scan crash")
            return _ok_scan_result(domain, language, source)

        with tempfile.TemporaryDirectory() as tmpdir:
            json_out = os.path.join(tmpdir, "partial_exception.json")
            with (
                mock.patch.object(
                    outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
                ),
                mock.patch.object(
                    outreach_prospector, "scan_prospect_domain", side_effect=fake_scan_raises
                ),
            ):
                with self.assertRaisesRegex(RuntimeError, "simulated scan crash"):
                    outreach_prospector.run_discovery_pipeline(
                        languages=("en",),
                        max_prospects=5,
                        dry_run=True,
                        json_out=json_out,
                    )

            summary = json.loads(pathlib.Path(json_out).read_text(encoding="utf-8"))
            self.assertFalse(summary["ok"])
            self.assertEqual(summary["scanned"], 1)
            self.assertEqual(summary["accepted"], 1)
            self.assertEqual([p["domain"] for p in summary["prospects"]], ["firstfooty.example"])
            self.assertTrue(any("simulated scan crash" in err for err in summary["errors"]))

        # 2. Partial summary flushed on SIGTERM and previous handler restored
        if hasattr(signal, "SIGTERM"):
            prev_handler = signal.getsignal(signal.SIGTERM)

            def fake_scan_sigterm(domain, *, language="en", source="manual", category_bucket=""):
                if domain == "secondfooty.example":
                    os.kill(os.getpid(), signal.SIGTERM)
                return _ok_scan_result(domain, language, source)

            with tempfile.TemporaryDirectory() as tmpdir:
                json_out = os.path.join(tmpdir, "partial_sigterm.json")
                with (
                    mock.patch.object(
                        outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
                    ),
                    mock.patch.object(
                        outreach_prospector, "scan_prospect_domain", side_effect=fake_scan_sigterm
                    ),
                ):
                    with self.assertRaises(SystemExit) as cm:
                        outreach_prospector.run_discovery_pipeline(
                            languages=("en",),
                            max_prospects=5,
                            dry_run=True,
                            json_out=json_out,
                        )

                self.assertEqual(cm.exception.code, 128 + signal.SIGTERM)
                self.assertIs(signal.getsignal(signal.SIGTERM), prev_handler)
                summary = json.loads(pathlib.Path(json_out).read_text(encoding="utf-8"))
                self.assertFalse(summary["ok"])
                self.assertEqual(summary["scanned"], 1)
                self.assertEqual(summary["accepted"], 1)
                self.assertEqual(
                    [p["domain"] for p in summary["prospects"]], ["firstfooty.example"]
                )
                self.assertTrue(any("terminated early" in err for err in summary["errors"]))

    def test_run_discovery_pipeline_rotates_all_24_seeds_over_6_weeks_without_repeats(self):
        import outreach_discovery

        synthetic_seeds = [f"seed-{i:02d}.example" for i in range(24)]
        with tempfile.TemporaryDirectory() as tmpdir:
            en_csv = pathlib.Path(tmpdir) / "outreach_english_leads.csv"
            es_csv = pathlib.Path(tmpdir) / "outreach_spanish_leads.csv"
            with en_csv.open("w", encoding="utf-8", newline="") as fh:
                writer = csv.writer(fh)
                writer.writerow(["Target Company", "Email", "Website"])
                for idx, dom in enumerate(synthetic_seeds):
                    writer.writerow([f"Club {idx}", f"info@{dom}", f"https://{dom}"])
                # Webmail rows must never enter outbound seed pools
                writer.writerow(["Gmail Creator", "creator@gmail.com", ""])
                writer.writerow(["Outlook Creator", "creator@outlook.com", ""])
            with es_csv.open("w", encoding="utf-8", newline="") as fh:
                writer = csv.writer(fh)
                writer.writerow(["Target Company", "Email", "Website"])

            crawled_per_week: list[list[str]] = []

            for week in range(6):
                week_crawled: list[str] = []

                def fake_fetch(url, _bucket=week_crawled, **_kwargs):
                    host = urllib.parse.urlsplit(url).netloc
                    _bucket.append(host)
                    return "", url

                with (
                    mock.patch.object(outreach_prospector, "DEFAULT_EN_CSV", en_csv),
                    mock.patch.object(outreach_prospector, "DEFAULT_ES_CSV", es_csv),
                    mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
                    mock.patch.object(
                        outreach_discovery, "discover_itunes_podcast_domains", return_value=[]
                    ),
                    mock.patch.object(
                        outreach_discovery, "discover_wikidata_football_domains", return_value=[]
                    ),
                    mock.patch.object(
                        outreach_discovery, "get_curated_directory_seeds", return_value=[]
                    ),
                ):
                    outreach_prospector.run_discovery_pipeline(
                        languages=("en",),
                        max_prospects=5,
                        dry_run=True,
                        rotation_week=week,
                    )

                self.assertEqual(len(week_crawled), 4)
                crawled_per_week.append(week_crawled)

        all_visited = {dom for week_list in crawled_per_week for dom in week_list}
        self.assertEqual(all_visited, set(synthetic_seeds))
        self.assertNotIn("gmail.com", all_visited)
        self.assertNotIn("outlook.com", all_visited)
        for idx in range(len(crawled_per_week) - 1):
            self.assertEqual(set(crawled_per_week[idx]) & set(crawled_per_week[idx + 1]), set())

    def test_scan_continues_to_contact_subpage_when_homepage_only_has_blocked_or_parked_emails(
        self,
    ):
        fetched_urls: list[str] = []

        def fake_fetch(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://footyblog.example":
                return (
                    "<html><head><title>Footy Blog</title></head><body>"
                    "<p>Premier League football analysis. Privacy: privacy@footyblog.example</p>"
                    "<a href='/contact'>Contact Us</a></body></html>",
                    "https://footyblog.example",
                )
            if url == "https://footyblog.example/contact":
                return (
                    "<html><body><p>Partnerships: partners@footyblog.example</p></body></html>",
                    "https://footyblog.example/contact",
                )
            return None, "https://footyblog.example"

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res = outreach_prospector.scan_prospect_domain("footyblog.example", language="en")

        self.assertEqual(res["primary_email"], "partners@footyblog.example")
        self.assertEqual(res["verified_emails"], ["partners@footyblog.example"])
        self.assertIn("privacy@footyblog.example", res["rejected_emails"])
        self.assertTrue(res["mx_verified"])
        self.assertEqual(
            fetched_urls,
            ["https://footyblog.example", "https://footyblog.example/contact"],
        )

        # Also verify a parked/mismatched-domain email on homepage continues crawling
        parked_domain = next(iter(sorted(outreach_prospector.KNOWN_PARKED_OR_MISMATCHED_DOMAINS)))
        parked_fetches: list[str] = []

        def fake_fetch_parked_email(url, **_kwargs):
            parked_fetches.append(url)
            if url == "https://matchdayhub.example":
                return (
                    f"<html><head><title>Matchday Hub</title></head><body>"
                    f"<p>Football transfers: info@{parked_domain}</p>"
                    f"<a href='/contact'>Contact</a></body></html>",
                    "https://matchdayhub.example",
                )
            if url == "https://matchdayhub.example/contact":
                return (
                    "<html><body><p>Editorial: editorial@matchdayhub.example</p></body></html>",
                    "https://matchdayhub.example/contact",
                )
            return None, "https://matchdayhub.example"

        with (
            mock.patch.object(
                outreach_prospector, "fetch_url", side_effect=fake_fetch_parked_email
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res2 = outreach_prospector.scan_prospect_domain("matchdayhub.example", language="en")

        self.assertEqual(res2["primary_email"], "editorial@matchdayhub.example")
        self.assertEqual(
            parked_fetches,
            ["https://matchdayhub.example", "https://matchdayhub.example/contact"],
        )

    def test_hard_bounced_emails_filtered_from_candidates_and_scan_results(self):
        self.assertEqual(len(outreach_prospector.KNOWN_HARD_BOUNCED_EMAILS), 15)
        for bounced_email in sorted(outreach_prospector.KNOWN_HARD_BOUNCED_EMAILS):
            self.assertFalse(
                outreach_prospector._is_viable_email_candidate(bounced_email),
                f"Expected _is_viable_email_candidate to reject {bounced_email}",
            )
            self.assertFalse(
                outreach_prospector._is_viable_email_candidate(f"  {bounced_email.upper()}  "),
                f"Expected _is_viable_email_candidate to reject uppercase {bounced_email}",
            )
        self.assertTrue(
            outreach_prospector._is_viable_email_candidate("editorial@validclub.example")
        )

        bounced_email = "show@stak.london"
        fetched_urls: list[str] = []

        def fake_fetch_bounced(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://stakpod.example":
                return (
                    f"<html><head><title>Stak Pod</title></head><body>"
                    f"<p>Football podcast contact: {bounced_email}</p>"
                    f"<a href='/contact'>Contact</a></body></html>",
                    "https://stakpod.example",
                )
            if url == "https://stakpod.example/contact":
                return (
                    "<html><body><p>Editorial: editorial@stakpod.example</p></body></html>",
                    "https://stakpod.example/contact",
                )
            return None, "https://stakpod.example"

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch_bounced),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res = outreach_prospector.scan_prospect_domain("stakpod.example", language="en")

        self.assertEqual(res["primary_email"], "editorial@stakpod.example")
        self.assertIn(bounced_email, res["rejected_emails"])
        self.assertEqual(
            fetched_urls,
            ["https://stakpod.example", "https://stakpod.example/contact"],
        )

    def test_extract_contacts_ranks_direct_contact_and_advertise_above_dated_blog_slugs(self):
        html = """
        <html>
          <body>
            <a href="/2026/01/help-your-fpl-team">FPL Help Guide</a>
            <a href="/2026/02/advertise-vs-sponsor-guide">Advertise vs Sponsor</a>
            <a href="/2026/03/support-local-clubs">Support Local Clubs</a>
            <a href="/contact">Contact</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(
            html, "https://footyblog.example"
        )
        self.assertIn("https://footyblog.example/contact", extracted["contact_forms"])
        self.assertEqual(extracted["contact_forms"][0], "https://footyblog.example/contact")
        self.assertEqual(len(extracted["contact_forms"]), 3)

    def test_run_discovery_pipeline_pushes_per_language_flushes_on_time_budget_and_aggregates(self):
        call_log: list[tuple[str, list[str]]] = []
        clock = {"now": 100.0}

        def fake_discover(lang, _norm, _fetch, **_kwargs):
            if lang == "en":
                return [
                    {"domain": "en-footy-1.example", "language": "en", "source": "itunes_podcasts"},
                    {"domain": "en-footy-2.example", "language": "en", "source": "itunes_podcasts"},
                ]
            return [
                {"domain": "es-futbol-1.example", "language": "es", "source": "wikidata_sparql"},
                {"domain": "es-futbol-2.example", "language": "es", "source": "wikidata_sparql"},
            ]

        def fake_scan(domain, *, language="en", source="manual", category_bucket="", deadline=None):
            call_log.append(("scan", [domain]))
            # Expire time budget right after scanning the first Spanish domain
            if domain == "es-futbol-1.example":
                clock["now"] += 20.0
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "reachable": True,
                "parked": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [f"https://{domain}/contact"],
                "socials": {},
            }

        def fake_push(batch):
            domains = [p["domain"] for p in batch]
            call_log.append(("push", domains))
            return {
                "status": "ok",
                "action": "ingest_verified_prospects",
                "chunks": 1,
                "result": {
                    "insertedReady": len(batch),
                    "insertedPendingReview": 0,
                    "insertedNeedsFallback": 0,
                    "skippedDuplicate": 0,
                    "skippedSuppressed": 0,
                    "rejectedInvalid": 0,
                    "truncatedCount": 0,
                    "truncated": False,
                    "details": [{"domain": d, "status": "READY"} for d in domains],
                },
            }

        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(
                outreach_prospector,
                "fetch_existing_sheet_domains",
                return_value=(set(), set()),
            ),
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
            mock.patch.object(
                outreach_prospector, "push_verified_prospects_batch", side_effect=fake_push
            ),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en", "es"),
                max_prospects=5,
                dry_run=False,
                push_verified=True,
                time_budget_seconds=10.0,
            )

        self.assertTrue(summary["ok"])
        self.assertTrue(summary["push_ok"])
        self.assertTrue(summary["time_budget_exceeded"])
        # EN batch pushed BEFORE ES scanning starts, and partial ES lead flushed on budget expiry
        self.assertEqual(
            call_log,
            [
                ("scan", ["en-footy-1.example"]),
                ("scan", ["en-footy-2.example"]),
                ("push", ["en-footy-1.example", "en-footy-2.example"]),
                ("scan", ["es-futbol-1.example"]),
                ("push", ["es-futbol-1.example"]),
            ],
        )
        self.assertEqual(summary["accepted"], 3)
        self.assertEqual(summary["push_response"]["chunks"], 2)
        self.assertEqual(summary["push_response"]["result"]["insertedReady"], 3)
        self.assertEqual(len(summary["push_response"]["result"]["details"]), 3)

    def test_cli_parses_time_budget_seconds_and_workflow_hardening(self):
        parser = outreach_prospector.build_arg_parser()
        parsed = parser.parse_args(["--discover", "--time-budget-seconds", "660"])
        self.assertEqual(parsed.time_budget_seconds, 660.0)

        wf = (REPO_ROOT / ".github" / "workflows" / "weekly_outreach_discovery.yml").read_text(
            encoding="utf-8"
        )
        summary_script_path = REPO_ROOT / "scripts" / "format_outreach_discovery_summaries.py"
        summary_script_text = summary_script_path.read_text(encoding="utf-8")
        self.assertIn("tests/test_outreach_domain_checks.py", wf)
        self.assertIn("--time-budget-seconds 660", wf)
        self.assertIn("scripts/format_outreach_discovery_summaries.py discovery", wf)
        self.assertIn("scripts/format_outreach_discovery_summaries.py live-verify", wf)
        self.assertNotIn("<<'PY'", wf)
        self.assertIn("json.JSONDecodeError", summary_script_text)

        # Execute both summary subcommands against missing, empty, invalid, non-object, and valid JSON
        import subprocess

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = pathlib.Path(tmpdir)
            for subcommand, flag in (("discovery", "--summary"), ("live-verify", "--report")):
                missing_json = tmp / f"{subcommand}_missing.json"
                missing_summary = tmp / f"{subcommand}_missing.md"
                env_without_summary = {
                    k: v for k, v in os.environ.items() if k != "GITHUB_STEP_SUMMARY"
                }
                unset_proc = subprocess.run(
                    [sys.executable, str(summary_script_path), subcommand, flag, str(missing_json)],
                    env=env_without_summary,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(unset_proc.returncode, 0, unset_proc.stderr)

                missing_proc = subprocess.run(
                    [sys.executable, str(summary_script_path), subcommand, flag, str(missing_json)],
                    env={**os.environ, "GITHUB_STEP_SUMMARY": str(missing_summary)},
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(missing_proc.returncode, 0, missing_proc.stderr)
                self.assertIn("No ", missing_summary.read_text(encoding="utf-8"))

                for label, content in (
                    ("empty", ""),
                    ("invalid", "{bad json"),
                    ("array", "[]"),
                ):
                    fake_json = tmp / f"report_{subcommand}_{label}.json"
                    fake_json.write_text(content, encoding="utf-8")
                    step_summary = tmp / f"summary_{subcommand}_{label}.md"
                    proc = subprocess.run(
                        [
                            sys.executable,
                            str(summary_script_path),
                            subcommand,
                            flag,
                            str(fake_json),
                        ],
                        env={**os.environ, "GITHUB_STEP_SUMMARY": str(step_summary)},
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertEqual(
                        proc.returncode,
                        0,
                        f"Summary subcommand {subcommand} failed on {label} JSON: {proc.stderr}",
                    )
                    summary_text = step_summary.read_text(encoding="utf-8")
                    self.assertTrue(summary_text.strip())

    def test_extract_contacts_rejects_extended_asset_extensions(self):
        html = """
        <html>
          <body>
            <p>Assets: hero@2x.avif, favicon@2x.ico, font@2x.woff2, brochure@2026.pdf, manifest@1.json</p>
            <a href="mailto:font@2x.woff2">Font</a>
            <p>Real: editorial@footyhub.example</p>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(html, "https://footyhub.example")
        self.assertEqual(extracted["emails"], ["editorial@footyhub.example"])

        for asset_str in (
            "hero@2x.avif",
            "favicon@2x.ico",
            "font@2x.woff2",
            "brochure@2026.pdf",
            "manifest@1.json",
        ):
            with self.subTest(asset_str=asset_str):
                self.assertIsNone(outreach_prospector._is_accepted_email(asset_str))

    def test_scan_continues_crawling_contact_pages_until_mx_verified_and_caches_mx(self):
        # 1. Root email fails MX (False); /contact has MX-verified email (True)
        fetched_urls: list[str] = []
        mx_calls: list[str] = []

        def fake_fetch(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://footysite.example":
                return (
                    "<html><head><title>Footy Site</title></head><body>"
                    "<p>Premier League news: broken@dead-mx.example</p>"
                    "<a href='/contact'>Contact</a></body></html>",
                    "https://footysite.example",
                )
            if url == "https://footysite.example/contact":
                return (
                    "<html><body><p>Editorial: editorial@footysite.example</p></body></html>",
                    "https://footysite.example/contact",
                )
            return None, "https://footysite.example"

        def fake_mx(email: str) -> bool | None:
            mx_calls.append(email)
            if email.endswith("@dead-mx.example"):
                return False
            if email.endswith("@footysite.example"):
                return True
            return False

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", side_effect=fake_mx),
        ):
            res = outreach_prospector.scan_prospect_domain("footysite.example", language="en")

        self.assertEqual(res["primary_email"], "editorial@footysite.example")
        self.assertEqual(res["verified_emails"], ["editorial@footysite.example"])
        self.assertIn("broken@dead-mx.example", res["rejected_emails"])
        self.assertTrue(res["mx_verified"])
        self.assertEqual(
            fetched_urls,
            ["https://footysite.example", "https://footysite.example/contact"],
        )
        # Each unique domain was MX-checked exactly once (cached across crawl + final classification)
        self.assertEqual(len(mx_calls), 2)

        # 2. Root email has transient DNS error (None); crawling still continues to /contact
        fetched_urls_2: list[str] = []

        def fake_fetch_2(url, **_kwargs):
            fetched_urls_2.append(url)
            if url == "https://footysite2.example":
                return (
                    "<html><head><title>Footy Site 2</title></head><body>"
                    "<p>Football trivia: maybe@dns-timeout.example</p>"
                    "<a href='/contact'>Contact</a></body></html>",
                    "https://footysite2.example",
                )
            if url == "https://footysite2.example/contact":
                return (
                    "<html><body><p>Partners: partners@footysite2.example</p></body></html>",
                    "https://footysite2.example/contact",
                )
            return None, "https://footysite2.example"

        def fake_mx_2(email: str) -> bool | None:
            if email.endswith("@dns-timeout.example"):
                return None
            if email.endswith("@footysite2.example"):
                return True
            return False

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch_2),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", side_effect=fake_mx_2),
        ):
            res2 = outreach_prospector.scan_prospect_domain("footysite2.example", language="en")

        self.assertEqual(res2["primary_email"], "partners@footysite2.example")
        self.assertEqual(res2["unverified_emails"], ["maybe@dns-timeout.example"])
        self.assertTrue(res2["mx_verified"])
        self.assertEqual(
            fetched_urls_2,
            ["https://footysite2.example", "https://footysite2.example/contact"],
        )

    def test_extract_contacts_excludes_youtube_shorts_embed_and_playlist_routes(self):
        non_profile_html = """
        <html>
          <body>
            <a href="https://www.youtube.com/shorts/abc123XYZ">Short</a>
            <a href="https://www.youtube.com/embed/dQw4w9WgXcQ">Embed</a>
            <a href="https://www.youtube.com/playlist?list=PL12345">Playlist Query</a>
            <a href="https://www.youtube.com/playlist/PL12345">Playlist Path</a>
            <a href="https://www.youtube.com/feed/subscriptions">Feed</a>
            <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Watch</a>
          </body>
        </html>
        """
        extracted = outreach_prospector.extract_contacts_from_html(
            non_profile_html, "https://footyhub.example"
        )
        self.assertEqual(extracted["socials"], {})

        for valid_yt in (
            "https://www.youtube.com/@FootyShow",
            "https://www.youtube.com/channel/UC12345abcde",
            "https://www.youtube.com/c/FootyShow",
            "https://www.youtube.com/user/FootyShow",
        ):
            with self.subTest(valid_yt=valid_yt):
                res = outreach_prospector.extract_contacts_from_html(
                    f'<html><body><a href="{valid_yt}">YT</a></body></html>',
                    "https://footyhub.example",
                )
                self.assertEqual(res["socials"].get("youtube"), valid_yt)

    def test_run_discovery_pipeline_partitions_budget_per_language_and_rolls_over_unused_time(self):
        # 1. Exhausted EN partition still reserves remaining budget for ES discovery & scanning
        clock = {"now": 100.0}
        discovered_deadlines: dict[str, float | None] = {}
        scan_deadlines: dict[str, float | None] = {}
        scanned_domains: list[str] = []

        def fake_discover(lang, _norm, _fetch, **kwargs):
            discovered_deadlines[lang] = kwargs.get("deadline")
            if lang == "en":
                return [
                    {"domain": "en-1.example", "language": "en", "source": "itunes_podcasts"},
                    {"domain": "en-2.example", "language": "en", "source": "itunes_podcasts"},
                ]
            return [
                {"domain": "es-1.example", "language": "es", "source": "wikidata_sparql"},
                {"domain": "es-2.example", "language": "es", "source": "wikidata_sparql"},
            ]

        def fake_scan(domain, *, language="en", source="manual", category_bucket="", deadline=None):
            scan_deadlines[language] = deadline
            scanned_domains.append(domain)
            if domain == "en-1.example":
                # Exceed EN's 5s partition (105.0) while leaving 4s of the 10s overall budget
                clock["now"] = 106.0
            else:
                clock["now"] += 1.0
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "reachable": True,
                "parked": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [],
                "socials": {},
            }

        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en", "es"),
                max_prospects=5,
                dry_run=True,
                time_budget_seconds=10.0,
            )

        # Discovery receives 40% of each language's budget; scanning receives the full lang_deadline
        self.assertAlmostEqual(discovered_deadlines["en"], 102.0)
        self.assertAlmostEqual(scan_deadlines["en"], 105.0)
        self.assertAlmostEqual(discovered_deadlines["es"], 107.6)
        self.assertAlmostEqual(scan_deadlines["es"], 110.0)
        # EN stopped after en-1.example (partition exhausted), while ES still discovered & scanned both
        self.assertEqual(scanned_domains, ["en-1.example", "es-1.example", "es-2.example"])
        self.assertTrue(summary["time_budget_exceeded"])
        self.assertEqual(summary["accepted"], 3)

        # 2. Unused EN budget rolls over to ES
        clock2 = {"now": 200.0}
        deadlines2: dict[str, float | None] = {}
        scan_deadlines2: dict[str, float | None] = {}
        scanned2: list[str] = []

        def fake_discover_2(lang, _norm, _fetch, **kwargs):
            deadlines2[lang] = kwargs.get("deadline")
            if lang == "en":
                return [
                    {"domain": "en-fast.example", "language": "en", "source": "itunes_podcasts"}
                ]
            return [
                {"domain": "es-slow-1.example", "language": "es", "source": "wikidata_sparql"},
                {"domain": "es-slow-2.example", "language": "es", "source": "wikidata_sparql"},
            ]

        def fake_scan_2(
            domain, *, language="en", source="manual", category_bucket="", deadline=None
        ):
            scan_deadlines2[language] = deadline
            scanned2.append(domain)
            if domain == "en-fast.example":
                clock2["now"] += 1.0  # Uses only 1s of 5s EN share
            elif domain == "es-slow-1.example":
                clock2["now"] += (
                    7.0  # Uses 7s (>5s), allowed via rollover from EN (now=208.0 < 210.0)
                )
            else:
                clock2["now"] += 1.0
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "reachable": True,
                "parked": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [],
                "socials": {},
            }

        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock2["now"]
            ),
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover_2
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan_2),
        ):
            summary2 = outreach_prospector.run_discovery_pipeline(
                languages=("en", "es"),
                max_prospects=5,
                dry_run=True,
                time_budget_seconds=10.0,
            )

        self.assertAlmostEqual(deadlines2["en"], 202.0)
        self.assertAlmostEqual(scan_deadlines2["en"], 205.0)
        self.assertAlmostEqual(deadlines2["es"], 204.6)
        self.assertAlmostEqual(scan_deadlines2["es"], 210.0)
        self.assertEqual(scanned2, ["en-fast.example", "es-slow-1.example", "es-slow-2.example"])
        self.assertFalse(summary2["time_budget_exceeded"])
        self.assertEqual(summary2["accepted"], 3)

    def test_extract_contacts_decodes_cfemail_jsonld_next_data_unicode_and_rejects_email_com(self):
        def _encode_cfemail(email: str, key: int = 0x2A) -> str:
            return f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in email)

        cf_hex = _encode_cfemail("editor@cfclub.football")
        html = (
            "<html><body>"
            f'<a href="/cdn-cgi/l/email-protection" data-cfemail="{cf_hex}">[email]</a>'
            '<script type="application/ld+json">'
            '{"@type":"Organization","email":"mailto:press@ldclub.football"}'
            "</script>"
            '<script id="__NEXT_DATA__" type="application/json">'
            '{"props":{"pageProps":{"contact":{"email":"hello@nextclub.football"}}}}'
            "</script>"
            r"<p>Desk: desk\u0040unicodeclub.football</p>"
            "<p>Placeholder: test@email.com and fake@sub.email.com</p>"
            '<a href="mailto:test@email.com">Blocked</a>'
            '<a href="mailto:partners@realclub.football">Partners</a>'
            '<a href="/contact">Contact Us</a>'
            '<a href="https://x.com/realclubfc">X</a>'
            "</body></html>"
        )
        extracted = outreach_prospector.extract_contacts_from_html(
            html, "https://realclub.football"
        )
        self.assertEqual(
            extracted["emails"],
            [
                "desk@unicodeclub.football",
                "editor@cfclub.football",
                "hello@nextclub.football",
                "partners@realclub.football",
                "press@ldclub.football",
            ],
        )
        self.assertEqual(extracted["contact_forms"], ["https://realclub.football/contact"])
        self.assertEqual(extracted["socials"].get("twitter"), "https://x.com/realclubfc")
        self.assertIsNone(outreach_prospector._is_accepted_email("test@email.com"))

    def test_run_discovery_pipeline_reserves_scan_time_when_discovery_consumes_its_cap(self):
        clock = {"now": 1000.0}
        discovered_deadlines: dict[str, float | None] = {}
        scanned_by_lang: dict[str, list[str]] = {"en": [], "es": []}

        def fake_discover(lang, _norm, _fetch, **kwargs):
            deadline = kwargs.get("deadline")
            discovered_deadlines[lang] = deadline
            # Simulate discovery running all the way up to its assigned discovery_deadline
            if deadline is not None:
                clock["now"] = deadline
            return [
                {"domain": f"{lang}-cand-1.example", "language": lang, "source": "curated"},
                {"domain": f"{lang}-cand-2.example", "language": lang, "source": "curated"},
            ]

        def fake_scan(domain, *, language="en", source="manual", category_bucket="", deadline=None):
            self.assertIsNotNone(deadline)
            self.assertGreater(deadline, clock["now"])
            scanned_by_lang[language].append(domain)
            clock["now"] += 5.0
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "reachable": True,
                "parked": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [],
                "socials": {},
            }

        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en", "es"),
                max_prospects=5,
                dry_run=True,
                time_budget_seconds=100.0,
            )

        # EN: 50s lang budget -> 20s discovery cap (1020.0), 30s reserved scan -> scans both (now=1030.0)
        self.assertAlmostEqual(discovered_deadlines["en"], 1020.0)
        # ES: 70s remaining -> 28s discovery cap (1058.0), 42s reserved scan -> scans both
        self.assertAlmostEqual(discovered_deadlines["es"], 1058.0)
        self.assertEqual(scanned_by_lang["en"], ["en-cand-1.example", "en-cand-2.example"])
        self.assertEqual(scanned_by_lang["es"], ["es-cand-1.example", "es-cand-2.example"])
        self.assertEqual(summary["scanned"], 4)
        self.assertEqual(summary["accepted"], 4)

    def test_scan_prospect_domain_enforces_deadline_and_clamps_fetch_timeouts(self):
        # 1. Expired deadline before root fetch skips all network calls
        clock = {"now": 500.0}
        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(outreach_prospector, "fetch_url") as m_fetch,
        ):
            res_expired = outreach_prospector.scan_prospect_domain(
                "slowclub.example", language="en", deadline=500.0
            )
        m_fetch.assert_not_called()
        self.assertFalse(res_expired["reachable"])

        # 2. Clamps fetch_url timeout to remaining seconds and stops subpaths at deadline
        clock2 = {"now": 100.0}
        fetch_calls: list[tuple[str, float | None]] = []

        def fake_fetch(url, **kwargs):
            fetch_calls.append((url, kwargs.get("timeout")))
            if url == "https://slowclub.example":
                clock2["now"] += 2.0  # remaining drops from 5.0 -> 3.0
                return (
                    "<html><head><title>Slow Club Football</title></head>"
                    "<body><p>Football news</p>"
                    '<a href="/contact">Contact</a>'
                    '<a href="/about">About</a>'
                    '<a href="https://x.com/slowclubfc">X</a></body></html>',
                    "https://slowclub.example",
                )
            if url == "https://slowclub.example/contact":
                clock2["now"] += 3.5  # crosses deadline 105.0 -> now=105.5
                return (
                    "<html><body><p>Reach us at info@slowclub.example</p></body></html>",
                    "https://slowclub.example/contact",
                )
            raise AssertionError(f"Unexpected subpath fetch after deadline: {url}")

        with (
            mock.patch.object(
                outreach_prospector.time, "monotonic", side_effect=lambda: clock2["now"]
            ),
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=False),
        ):
            res_partial = outreach_prospector.scan_prospect_domain(
                "slowclub.example", language="en", deadline=105.0
            )

        self.assertEqual(
            fetch_calls,
            [
                ("https://slowclub.example", 5.0),
                ("https://slowclub.example/contact", 3.0),
            ],
        )
        self.assertTrue(res_partial["reachable"])
        self.assertEqual(res_partial["company"], "Slow Club Football")
        self.assertEqual(res_partial["socials"].get("twitter"), "https://x.com/slowclubfc")
        self.assertIn("https://slowclub.example/contact", res_partial["contact_forms"])

        # 3. Manual scan (deadline=None) preserves default fetch_url timeout behavior
        default_calls: list[tuple[str, dict]] = []

        def fake_fetch_default(url, **kwargs):
            default_calls.append((url, kwargs))
            return (
                "<html><head><title>Fast Club</title></head>"
                "<body><p>partners@fastclub.example</p></body></html>",
                "https://fastclub.example",
            )

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch_default),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res_default = outreach_prospector.scan_prospect_domain(
                "fastclub.example", language="en"
            )
        self.assertEqual(default_calls, [("https://fastclub.example", {})])
        self.assertEqual(res_default["verified_emails"], ["partners@fastclub.example"])

    def test_scan_prospect_domain_enforces_html_language_and_treats_missing_as_neutral(self):
        # 1. German .com page rejected during EN run without crawling subpages
        de_fetches: list[str] = []

        def fake_fetch_de(url, **_kwargs):
            de_fetches.append(url)
            return (
                '<html lang="de"><head><title>Bundesliga Fussball</title></head>'
                "<body><p>Football soccer Premier League news. Contact info@bundesligafans.com</p>"
                '<a href="/contact">Contact</a></body></html>',
                "https://bundesligafans.com",
            )

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch_de),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res_de = outreach_prospector.scan_prospect_domain("bundesligafans.com", language="en")

        self.assertEqual(res_de["detected_language"], "de")
        self.assertTrue(res_de["language_mismatch"])
        self.assertFalse(res_de["is_relevant"])
        self.assertFalse(res_de["mx_verified"])
        self.assertEqual(de_fetches, ["https://bundesligafans.com"])

        # 2. og:locale and Content-Language fallbacks catch wrong language when <html lang> is absent
        og_fr_html = (
            '<html><head><meta property="og:locale" content="fr_FR">'
            "<title>Foot Ligue 1</title></head>"
            "<body><p>Football Premier League news partners@footfr.com</p></body></html>"
        )
        cl_de_html = (
            '<html><head><meta content="de-AT" http-equiv="Content-Language">'
            "<title>Fussball News</title></head>"
            "<body><p>Football Premier League news partners@footat.com</p></body></html>"
        )
        self.assertEqual(outreach_prospector.extract_html_language(og_fr_html), "fr")
        self.assertEqual(outreach_prospector.extract_html_language(cl_de_html), "de")

        # 3. <html lang="en-GB"> accepted during EN run
        en_gb_html = (
            '<html lang="en-GB"><head><title>Footy Daily</title></head>'
            "<body><p>Premier League football news and quiz. partners@footydaily.com</p></body></html>"
        )
        with (
            mock.patch.object(
                outreach_prospector,
                "fetch_url",
                return_value=(en_gb_html, "https://footydaily.com"),
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res_en_gb = outreach_prospector.scan_prospect_domain("footydaily.com", language="en")

        self.assertEqual(res_en_gb["detected_language"], "en")
        self.assertFalse(res_en_gb["language_mismatch"])
        self.assertTrue(res_en_gb["is_relevant"])
        self.assertTrue(res_en_gb["mx_verified"])

        # 4. Missing lang attribute treated as neutral and accepted
        no_lang_html = (
            "<html><head><title>Footy Daily</title></head>"
            "<body><p>Premier League football news and quiz. partners@footynolang.com</p></body></html>"
        )
        with (
            mock.patch.object(
                outreach_prospector,
                "fetch_url",
                return_value=(no_lang_html, "https://footynolang.com"),
            ),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            res_no_lang = outreach_prospector.scan_prospect_domain("footynolang.com", language="en")

        self.assertEqual(res_no_lang["detected_language"], "")
        self.assertFalse(res_no_lang["language_mismatch"])
        self.assertTrue(res_no_lang["is_relevant"])
        self.assertTrue(res_no_lang["mx_verified"])

    def test_run_discovery_pipeline_tracks_rejected_wrong_language(self):
        def fake_discover(_lang, _norm, _fetch, **_kwargs):
            return [
                {
                    "domain": "germanfooty.com",
                    "source": "itunes_podcasts",
                    "region": "GLOBAL",
                    "category_bucket": "football_media",
                },
                {
                    "domain": "careerwego.com",
                    "source": "itunes_podcasts",
                    "region": "GB",
                    "category_bucket": "football_media",
                },
            ]

        def fake_fetch(url, **_kwargs):
            if "germanfooty.com" in url:
                return (
                    '<html lang="de"><head><title>German Footy</title></head>'
                    "<body><p>Premier League football podcast kontakt@germanfooty.com</p></body></html>",
                    "https://germanfooty.com",
                )
            return (
                '<html lang="en-GB"><head><title>Career We Go</title></head>'
                "<body><h1>Premier League football trivia show</h1><p>hello@careerwego.com</p></body></html>",
                "https://careerwego.com",
            )

        with (
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en",), max_prospects=5, dry_run=True
            )

        self.assertEqual(summary["rejected_wrong_language"], 1)
        self.assertEqual(summary["rejected_low_relevance"], 0)
        self.assertEqual(summary["accepted"], 1)
        self.assertEqual(summary["prospects"][0]["domain"], "careerwego.com")
        self.assertEqual(summary["prospects"][0]["categoryKey"], "creator")

    def test_build_verified_prospect_payload_emits_canonical_category_key(self):
        # Podcast discovered via itunes_podcasts without 'podcast' in domain/company
        podcast_payload = outreach_prospector.build_verified_prospect_payload(
            {
                "domain": "careerwego.com",
                "company": "Career We Go",
                "primary_email": "hello@careerwego.com",
                "mx_verified": True,
                "parked": False,
                "relevance_score": 6,
                "language": "en",
                "source": "itunes_podcasts",
                "contact_forms": [],
                "socials": {},
            }
        )
        self.assertEqual(podcast_payload["categoryKey"], "creator")

        # Fantasy, scores, and editorial derivation
        fantasy_payload = outreach_prospector.build_verified_prospect_payload(
            {
                "domain": "fplhub.example",
                "company": "FPL Hub",
                "source": "curated_directory",
            }
        )
        self.assertEqual(fantasy_payload["categoryKey"], "fantasy")

        scores_payload = outreach_prospector.build_verified_prospect_payload(
            {
                "domain": "livefixtures.example",
                "company": "Live Fixtures & Standings",
                "source": "wikidata",
            }
        )
        self.assertEqual(scores_payload["categoryKey"], "enterprise_scores")

        editorial_payload = outreach_prospector.build_verified_prospect_payload(
            {
                "domain": "footyjournal.example",
                "company": "Footy Journal",
                "source": "wikidata",
            }
        )
        self.assertEqual(editorial_payload["categoryKey"], "editorial")

    def test_derive_prospect_category_key_shared_parity_fixtures(self):
        fixtures_path = REPO_ROOT / "tests" / "fixtures" / "outreach_category_fixtures.json"
        fixtures = json.loads(fixtures_path.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(fixtures), 10)

        for case in fixtures:
            with self.subTest(case=case["name"], domain=case["domain"]):
                actual = outreach_prospector.derive_prospect_category_key(
                    source=case.get("source", ""),
                    category_bucket=case.get("category_bucket", ""),
                    domain=case.get("domain", ""),
                    company=case.get("company", ""),
                    html=case.get("html", ""),
                )
                self.assertEqual(
                    actual,
                    case["expected"],
                    f"{case['name']} ({case['domain']}): expected {case['expected']}, got {actual}",
                )

    def test_run_discovery_pipeline_propagates_category_bucket_to_scan_prospect_domain(self):
        seen_scan_calls = []

        def fake_discover(_lang, _norm, _fetch, **_kwargs):
            return [
                {
                    "domain": "charladefutbol.com",
                    "source": "curated_directory",
                    "region": "LATAM",
                    "category_bucket": "latam_podcast",
                },
                {
                    "domain": "scoutfantasy.example",
                    "source": "curated_directory",
                    "region": "GB",
                    "category_bucket": "football_media",
                },
            ]

        real_scan = outreach_prospector.scan_prospect_domain

        def spy_scan(domain, **kwargs):
            seen_scan_calls.append((domain, dict(kwargs)))
            return real_scan(domain, **kwargs)

        def fake_fetch(url, **_kwargs):
            if "charladefutbol.com" in url:
                return (
                    '<html lang="es"><head><title>Charla de Fútbol</title></head>'
                    "<body><main><h1>Actualidad del fútbol y Liga</h1>"
                    "<p>Contacto: hola@charladefutbol.com</p></main></body></html>",
                    "https://charladefutbol.com",
                )
            return (
                '<html lang="es"><head><title>Scout Fantasy</title></head>'
                "<body><main><h1>Fantasy Premier League y fútbol</h1>"
                "<p>Contacto: team@scoutfantasy.example</p></main>"
                "<footer><a href='https://youtube.com/@scoutfantasy'>YouTube</a></footer></body></html>",
                "https://scoutfantasy.example",
            )

        with (
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=spy_scan),
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("es",), max_prospects=5, dry_run=True
            )

        self.assertEqual(len(seen_scan_calls), 2)
        self.assertEqual(seen_scan_calls[0][0], "charladefutbol.com")
        self.assertEqual(seen_scan_calls[0][1].get("category_bucket"), "latam_podcast")
        self.assertEqual(seen_scan_calls[1][0], "scoutfantasy.example")
        self.assertEqual(seen_scan_calls[1][1].get("category_bucket"), "football_media")

        by_domain = {p["domain"]: p for p in summary["prospects"]}
        self.assertEqual(by_domain["charladefutbol.com"]["categoryKey"], "creator")
        self.assertEqual(by_domain["scoutfantasy.example"]["categoryKey"], "fantasy")

    def test_scan_prospect_domain_crawls_contact_when_homepage_has_only_third_party_email(self):
        fetched_urls: list[str] = []

        def fake_fetch(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://footyblog.com":
                return (
                    "<html><head><title>FootyBlog - Premier League News</title></head>"
                    '<body><footer>Built by <a href="mailto:contact@webdesign-agency.com">Agency</a></footer></body></html>',
                    "https://footyblog.com",
                )
            if url == "https://footyblog.com/contact":
                return (
                    '<html><body><p>Reach us at <a href="mailto:team@footyblog.com">team@footyblog.com</a></p></body></html>',
                    "https://footyblog.com",
                )
            return None, ""

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            result = outreach_prospector.scan_prospect_domain("footyblog.com", language="en")

        self.assertIn("https://footyblog.com/contact", fetched_urls)
        self.assertNotIn("https://footyblog.com/about", fetched_urls)
        self.assertEqual(result["primary_email"], "team@footyblog.com")
        self.assertEqual(
            set(result["verified_emails"]),
            {"contact@webdesign-agency.com", "team@footyblog.com"},
        )

    def test_scan_prospect_domain_prefers_webmail_over_third_party_when_no_same_domain_found(self):
        fetched_urls: list[str] = []

        def fake_fetch(url, **_kwargs):
            fetched_urls.append(url)
            if url == "https://creatorblog.com":
                return (
                    "<html><head><title>Creator Footy - Football Trivia</title></head>"
                    '<body><footer>Design: <a href="mailto:partners@webdesign-agency.com">Agency</a></footer></body></html>',
                    "https://creatorblog.com",
                )
            if url == "https://creatorblog.com/contact":
                return (
                    "<html><body><p>Contact: footycreator@gmail.com</p></body></html>",
                    "https://creatorblog.com",
                )
            return None, ""

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            result = outreach_prospector.scan_prospect_domain("creatorblog.com", language="en")

        self.assertIn("https://creatorblog.com/contact", fetched_urls)
        self.assertEqual(result["primary_email"], "footycreator@gmail.com")

    def test_scan_prospect_domain_decodes_cloudflare_href_on_contact_page(self):
        key = 0x2A
        cf_hex = f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in "editorial@footyblog.com")

        def fake_fetch(url, **_kwargs):
            if url == "https://footyblog.com":
                return (
                    "<html><head><title>FootyBlog - Soccer Quiz</title></head>"
                    "<body><p>Welcome to FootyBlog</p></body></html>",
                    "https://footyblog.com",
                )
            if url == "https://footyblog.com/contact":
                return (
                    f'<html><body><a href="/cdn-cgi/l/email-protection#{cf_hex}">Email us</a></body></html>',
                    "https://footyblog.com",
                )
            return None, ""

        with (
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            result = outreach_prospector.scan_prospect_domain("footyblog.com", language="en")

        self.assertEqual(result["primary_email"], "editorial@footyblog.com")


PLAYMAKER_URL_RE = re.compile(r"https?://playmaker\.best[^\s)\"'<>]*", re.IGNORECASE)
OUTREACH_OPTOUT_EN = (
    "If you prefer not to receive future emails from us, simply reply with "
    '"unsubscribe" and we will remove you immediately.'
)
OUTREACH_OPTOUT_ES = (
    "Si prefieres no recibir más correos nuestros, simplemente responde con "
    '"baja" y te eliminaremos de inmediato.'
)


def _normalize_prospect_slug(raw_name: str) -> str:
    nfd = unicodedata.normalize("NFD", str(raw_name or ""))
    ascii_only = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", "_", ascii_only.lower()).strip("_") or "partner"


class TestOutreachCsvCompliance(unittest.TestCase):
    def _assert_csv_compliance(
        self, csv_filename: str, min_count: int, expected_campaign: str, expected_optout: str
    ):
        csv_path = REPO_ROOT / csv_filename
        with csv_path.open(encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))

        self.assertGreaterEqual(
            len(rows), min_count, f"{csv_filename} must have at least {min_count} rows"
        )
        for row in rows:
            company = row["Target Company"]
            body = row["Email Body"]
            expected_slug = _normalize_prospect_slug(company)
            urls = PLAYMAKER_URL_RE.findall(body)
            self.assertGreaterEqual(
                len(urls), 1, f"{csv_filename} ({company}) must include a playmaker.best URL"
            )
            for raw_url in urls:
                clean_url = raw_url.rstrip(".,;:!?")
                params = urllib.parse.parse_qs(urllib.parse.urlparse(clean_url).query)
                self.assertEqual(
                    params.get("utm_source"),
                    [expected_slug],
                    f"{csv_filename} ({company}) URL {clean_url} has wrong utm_source",
                )
                self.assertEqual(
                    params.get("utm_medium"),
                    ["email"],
                    f"{csv_filename} ({company}) URL {clean_url} has wrong utm_medium",
                )
                self.assertEqual(
                    params.get("utm_campaign"),
                    [expected_campaign],
                    f"{csv_filename} ({company}) URL {clean_url} has wrong utm_campaign",
                )
            self.assertTrue(
                body.rstrip().endswith(expected_optout),
                f"{csv_filename} ({company}) must end with localized opt-out footer",
            )

    def test_english_leads_csv_utm_and_optout_compliance(self):
        self._assert_csv_compliance(
            "outreach_english_leads.csv", 50, "partner_outreach_en", OUTREACH_OPTOUT_EN
        )

    def test_spanish_leads_csv_utm_and_optout_compliance(self):
        self._assert_csv_compliance(
            "outreach_spanish_leads.csv", 50, "partner_outreach_es", OUTREACH_OPTOUT_ES
        )

    def test_portuguese_leads_csv_utm_and_optout_compliance(self):
        from verify_outreach_leads import OUTREACH_OPTOUT_PT

        self._assert_csv_compliance(
            "outreach_portuguese_leads.csv", 5, "partner_outreach_pt", OUTREACH_OPTOUT_PT
        )

    def test_cli_supports_pt_and_all_while_preserving_both_and_payload_language(self):
        parser = outreach_prospector.build_arg_parser()
        for lang_arg in ("en", "es", "pt", "both", "all"):
            parsed = parser.parse_args(["--discover", "--lang", lang_arg])
            self.assertEqual(parsed.lang, lang_arg)

        parsed_pt = parser.parse_args(["--pt", "trivela.com.br"])
        self.assertTrue(parsed_pt.is_portuguese)

        payload = outreach_prospector.build_verified_prospect_payload(
            {
                "domain": "trivela.com.br",
                "company": "Trivela",
                "primary_email": "contato@trivela.com.br",
                "mx_verified": True,
                "parked": False,
                "relevance_score": 8,
                "language": "pt",
                "contact_forms": ["https://trivela.com.br/contato/"],
                "socials": {},
                "source": "curated_directory",
            }
        )
        self.assertEqual(payload["language"], "pt")
        self.assertFalse(payload["isSpanish"])

        wf = (REPO_ROOT / ".github" / "workflows" / "weekly_outreach_discovery.yml").read_text(
            encoding="utf-8"
        )
        summary_script = (
            REPO_ROOT / "scripts" / "format_outreach_discovery_summaries.py"
        ).read_text(encoding="utf-8")
        self.assertIn("all|both|en|es|pt", wf)
        self.assertIn("scripts/format_outreach_discovery_summaries.py live-verify", wf)
        self.assertIn("pt_count", summary_script)


class TestProspectHygieneProspector(unittest.TestCase):
    def test_extract_brand_name_handles_multiline_emdash_tagline_and_og_site_name(self):
        # 1. Multiline title (like fantasy.premierleague.com)
        fpl_html = (
            "<html><head><title>\n"
            "      Fantasy Premier League, Official Fantasy Football Game of the Premier League\n"
            "    </title></head><body><h1>Fantasy Premier League</h1></body></html>"
        )
        fpl_brand = outreach_prospector.extract_brand_name_from_html(
            fpl_html, "fantasy.premierleague.com"
        )
        self.assertEqual(fpl_brand, "Fantasy Premier League")
        self.assertLessEqual(len(fpl_brand), 40)
        self.assertNotIn("\n", fpl_brand)

        # 2. Em-dash tagline title (like oneseventynine.ai)
        osn_html = (
            "<html><head><title>One Seventy Nine — AI Football Analytics &amp; Insights for Modern Clubs"
            "</title></head><body><h1>One Seventy Nine</h1></body></html>"
        )
        osn_brand = outreach_prospector.extract_brand_name_from_html(osn_html, "oneseventynine.ai")
        self.assertEqual(osn_brand, "One Seventy Nine")
        self.assertLessEqual(len(osn_brand), 40)
        self.assertNotIn("—", osn_brand)

        # 3. Tagline title with og:site_name preferred (like talksport.com)
        ts_og_html = (
            '<html><head><meta property="og:site_name" content="talkSPORT">'
            "<title>Home of Live Sport, Breaking Football News, Transfers &amp; Opinion</title>"
            "</head><body></body></html>"
        )
        ts_brand = outreach_prospector.extract_brand_name_from_html(ts_og_html, "talksport.com")
        self.assertEqual(ts_brand, "talkSPORT")
        self.assertLessEqual(len(ts_brand), 40)

        # 4. Tagline title WITHOUT og:site_name falls back to formatted domain label <= 40 chars
        ts_no_og_html = (
            "<html><head>"
            "<title>Home of Live Sport, Breaking Football News, Transfers &amp; Opinion</title>"
            "</head><body></body></html>"
        )
        ts_fallback = outreach_prospector.extract_brand_name_from_html(
            ts_no_og_html, "talksport.com"
        )
        self.assertEqual(ts_fallback, "Talksport")
        self.assertLessEqual(len(ts_fallback), 40)

        # 5. Reversed og:site_name attribute order also works
        rev_og_html = (
            '<html><head><meta content="The Athletic" property="og:site_name">'
            "<title>Breaking Sports News, Live Scores, Schedule and Rumors</title></head></html>"
        )
        self.assertEqual(
            outreach_prospector.extract_brand_name_from_html(rev_og_html, "theathletic.com"),
            "The Athletic",
        )

    def test_run_discovery_pipeline_drops_bare_homepage_no_email_and_caps_contact_form_only(self):
        candidates = [
            {
                "domain": "verified-footy.example",
                "source": "itunes_podcasts",
                "region": "US",
                "category_bucket": "us_na_media",
            },
            {
                "domain": "bare-homepage-footy.example",
                "source": "curated_directory",
                "region": "GB",
                "category_bucket": "football_media",
            },
            {
                "domain": "form-only-1.example",
                "source": "curated_directory",
                "region": "GB",
                "category_bucket": "football_media",
            },
            {
                "domain": "form-only-2.example",
                "source": "curated_directory",
                "region": "GB",
                "category_bucket": "football_media",
            },
        ]

        def fake_scan(domain, **_kwargs):
            base = {
                "domain": domain,
                "company": outreach_prospector.format_domain_as_company_name(domain),
                "verified_emails": [],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": "",
                "mx_verified": False,
                "reachable": True,
                "parked": False,
                "detected_language": "en",
                "language_mismatch": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": "en",
                "source": "curated_directory",
                "category_bucket": "football_media",
                "category_key": "editorial",
                "contact_forms": [],
                "socials": {},
            }
            if domain == "verified-footy.example":
                base["primary_email"] = "partners@verified-footy.example"
                base["verified_emails"] = ["partners@verified-footy.example"]
                base["mx_verified"] = True
            elif domain == "bare-homepage-footy.example":
                # Only bare homepage URL, no email, no social handle
                base["contact_forms"] = ["https://bare-homepage-footy.example/"]
            elif domain.startswith("form-only-"):
                base["contact_forms"] = [f"https://{domain}/contact"]
            return base

        with (
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", return_value=candidates
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en",),
                max_prospects=10,
                dry_run=True,
                max_no_email_prospects=1,
            )

        accepted_domains = [p["domain"] for p in summary["prospects"]]
        self.assertIn("verified-footy.example", accepted_domains)
        self.assertNotIn("bare-homepage-footy.example", accepted_domains)
        self.assertIn("form-only-1.example", accepted_domains)
        self.assertNotIn("form-only-2.example", accepted_domains)
        self.assertEqual(summary["rejected_no_contact"], 2)

    def test_cleanup_dirty_prospects_dry_run_report_protects_sent_history(self):
        import cleanup_dirty_prospects

        sample_rows = [
            {
                "_row_index": "2",
                "Status": "SENT",
                "Company / Entity": "Historical Partner — Keep Untouched",
                "Recipient Email": "editor@historical.com",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://historical.com",
                "Subject": "Old Sent Subject",
            },
            {
                "_row_index": "3",
                "Status": "REPLIED",
                "Company / Entity": "Replied Partner",
                "Recipient Email": "reply@footygrid.com",
                "Fallback Channel": "",
                "Fallback URL / Handle": "https://footygrid.com",
                "Subject": "Replied",
            },
            {
                "_row_index": "71",
                "Status": "READY",
                "Company / Entity": "  \n  Fantasy Premier League, Official Fantasy Football Game of the Premier League\n",
                "Recipient Email": "media@fantasy.premierleague.com",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://fantasy.premierleague.com/contact",
                "Subject": "Idea for \n Fantasy Premier League",
            },
            {
                "_row_index": "72",
                "Status": "READY",
                "Company / Entity": "One Seventy Nine — AI Football Analytics",
                "Recipient Email": "hello@oneseventynine.ai",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://oneseventynine.ai",
                "Subject": "Idea for One Seventy Nine — AI Football Analytics",
            },
            {
                "_row_index": "73",
                "Status": "READY",
                "Company / Entity": "FootyGrid",
                "Recipient Email": "contact@footygrid.com",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://footygrid.com",
                "Subject": "Pitch for FootyGrid",
            },
            {
                "_row_index": "74",
                "Status": "NEEDS_FALLBACK",
                "Company / Entity": "El Orden Mundial",
                "Recipient Email": "",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://elordenmundial.com",
                "Subject": "Pitch",
            },
            {
                "_row_index": "75",
                "Status": "NEEDS_FALLBACK",
                "Company / Entity": "Bare Site",
                "Recipient Email": "",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://baresite.example",
                "Subject": "Pitch",
            },
            {
                "_row_index": "76",
                "Status": "NEEDS_FALLBACK",
                "Company / Entity": "Good Form Site",
                "Recipient Email": "",
                "Fallback Channel": "Web Form / Direct",
                "Fallback URL / Handle": "https://goodform.example/contact",
                "Subject": "Pitch",
            },
        ]

        report = cleanup_dirty_prospects.evaluate_rows_for_cleanup(
            sample_rows, tab_name="Outreach - English"
        )
        self.assertTrue(report["dryRun"])
        self.assertEqual(report["protectedSkipped"], 2)
        self.assertEqual(len(report["repaired"]), 2)
        self.assertEqual(report["repaired"][0]["newCompany"], "Fantasy Premier League")
        self.assertEqual(report["repaired"][1]["newCompany"], "One Seventy Nine")
        self.assertEqual(len(report["removed"]), 3)
        self.assertEqual(
            {r["domain"] for r in report["removed"]},
            {"footygrid.com", "elordenmundial.com", "baresite.example"},
        )
        self.assertEqual(len(report["reclassified"]), 1)
        self.assertEqual(report["reclassified"][0]["domain"], "goodform.example")
        self.assertEqual(report["reclassified"][0]["newStatus"], "PENDING_REVIEW")

    def test_evaluate_rows_for_cleanup_supports_target_company_csv_header(self):
        import cleanup_dirty_prospects

        csv_style_rows = [
            {
                "Status": "READY",
                "Target Company": "FourFourTwo",
                "Recipient Email": "editor@fourfourtwo.com",
                "Fallback Channel": "Web Contact",
                "Fallback URL / Handle": "https://fourfourtwo.com/contact",
                "Subject": "Daily football trivia challenge for FourFourTwo",
            },
            {
                "Status": "READY",
                "Target Company": "The Athletic — Premier League News & Scores | Live",
                "Recipient Email": "tips@theathletic.example",
                "Fallback Channel": "Web Contact",
                "Fallback URL / Handle": "https://theathletic.example/contact",
                "Subject": "Daily football trivia",
            },
        ]

        report = cleanup_dirty_prospects.evaluate_rows_for_cleanup(
            csv_style_rows, tab_name="Outreach - English"
        )
        self.assertEqual(report["scannedRows"], 2)
        self.assertEqual(report["unchanged"], 1)
        self.assertEqual(len(report["repaired"]), 1)
        self.assertEqual(
            report["repaired"][0]["oldCompany"],
            "The Athletic — Premier League News & Scores | Live",
        )
        self.assertEqual(report["repaired"][0]["newCompany"], "The Athletic")

    def test_run_discovery_pipeline_keeps_pt_br_and_pt_domains_and_blocks_de_and_parked(self):
        candidates = [
            {
                "domain": "novofutebol.com.br",
                "source": "curated_directory",
                "region": "BR",
                "category_bucket": "br_media",
            },
            {
                "domain": "abola.pt",
                "source": "curated_directory",
                "region": "PT",
                "category_bucket": "br_media",
            },
            {
                "domain": "kicker.de",
                "source": "curated_directory",
                "region": "GLOBAL",
                "category_bucket": "br_media",
            },
            {
                "domain": "cartolafcdicas.com",
                "source": "curated_directory",
                "region": "BR",
                "category_bucket": "br_media",
            },
        ]
        scanned_domains = []

        def fake_scan(domain, **_kwargs):
            scanned_domains.append(domain)
            return {
                "domain": domain,
                "company": outreach_prospector.format_domain_as_company_name(domain),
                "verified_emails": [f"contato@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"contato@{domain}",
                "mx_verified": True,
                "reachable": True,
                "parked": False,
                "detected_language": "pt",
                "language_mismatch": False,
                "relevance_score": 6,
                "is_relevant": True,
                "language": "pt",
                "source": "curated_directory",
                "category_bucket": "br_media",
                "category_key": "editorial",
                "contact_forms": [f"https://{domain}/contato/"],
                "socials": {},
            }

        with (
            mock.patch.object(
                outreach_prospector, "_load_dedupe_domains_from_csv", return_value=set()
            ),
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", return_value=candidates
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("pt",),
                max_prospects=10,
                dry_run=True,
            )

        accepted_domains = [p["domain"] for p in summary["prospects"]]
        self.assertIn("novofutebol.com.br", accepted_domains)
        self.assertIn("abola.pt", accepted_domains)
        self.assertNotIn("kicker.de", accepted_domains)
        self.assertNotIn("cartolafcdicas.com", accepted_domains)
        self.assertEqual(scanned_domains, ["novofutebol.com.br", "abola.pt"])

    def test_cleanup_dirty_prospects_keeps_br_and_pt_on_portuguese_tab_and_removes_on_english_tab(
        self,
    ):
        import cleanup_dirty_prospects

        sample_rows = [
            {
                "_row_index": "2",
                "Status": "READY",
                "Company / Entity": "Trivela",
                "Recipient Email": "redacao@trivela.com.br",
                "Fallback Channel": "Web Contato",
                "Fallback URL / Handle": "https://trivela.com.br/contato/",
                "Subject": "Desafios diários do Brasileirão",
            },
            {
                "_row_index": "3",
                "Status": "READY",
                "Company / Entity": "A Bola",
                "Recipient Email": "redacao@abola.pt",
                "Fallback Channel": "Web Contato",
                "Fallback URL / Handle": "https://abola.pt/contato/",
                "Subject": "Desafios diários de futebol",
            },
            {
                "_row_index": "4",
                "Status": "READY",
                "Company / Entity": "Kicker",
                "Recipient Email": "info@kicker.de",
                "Fallback Channel": "Web Form",
                "Fallback URL / Handle": "https://kicker.de/contact",
                "Subject": "Daily football puzzles",
            },
            {
                "_row_index": "5",
                "Status": "READY",
                "Company / Entity": "Cartola FC Dicas",
                "Recipient Email": "contato@cartolafcdicas.com",
                "Fallback Channel": "Web Contato",
                "Fallback URL / Handle": "https://www.cartolafcdicas.com/contato",
                "Subject": "Desafio diário",
            },
        ]

        pt_report = cleanup_dirty_prospects.evaluate_rows_for_cleanup(
            sample_rows, tab_name="Outreach - Portuguese"
        )
        self.assertEqual(pt_report["unchanged"], 2)
        self.assertEqual(
            {r["domain"] for r in pt_report["removed"]},
            {"kicker.de", "cartolafcdicas.com"},
        )

        en_report = cleanup_dirty_prospects.evaluate_rows_for_cleanup(
            sample_rows, tab_name="Outreach - English"
        )
        self.assertEqual(en_report["unchanged"], 0)
        self.assertEqual(
            {r["domain"] for r in en_report["removed"]},
            {"trivela.com.br", "abola.pt", "kicker.de", "cartolafcdicas.com"},
        )


if __name__ == "__main__":
    unittest.main()
