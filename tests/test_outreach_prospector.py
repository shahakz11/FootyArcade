import csv
import json
import os
import pathlib
import re
import subprocess
import sys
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
            args=["dig", "+short", "MX", "fotmob.com"],
            returncode=0,
            stdout="10 aspmx.l.google.com.\n",
            stderr="",
        )
        with mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False):
            with (
                mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
                mock.patch("subprocess.run", return_value=dig_ok) as mock_run,
            ):
                self.assertTrue(outreach_prospector.verify_email_domain("press@fotmob.com"))
                mock_run.assert_called_once()
                self.assertEqual(mock_run.call_args.args[0], ["dig", "+short", "MX", "fotmob.com"])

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
                mock.patch.object(outreach_prospector, "fetch_url", return_value=html),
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
                    ["outreach_email"],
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


if __name__ == "__main__":
    unittest.main()
