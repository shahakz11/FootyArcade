"""Unit tests for shared outreach DNS MX and domain-parking helpers."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import unittest
import urllib.error
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import outreach_discovery  # noqa: E402
import outreach_domain_checks as odc  # noqa: E402
import outreach_prospector  # noqa: E402
import verify_outreach_leads as verifier  # noqa: E402


class FakeResponse:
    def __init__(self, payload: bytes | str):
        self._raw = payload.encode("utf-8") if isinstance(payload, str) else payload

    def read(self, _amt: int = -1) -> bytes:
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class TestQueryDohMxRecords(unittest.TestCase):
    def test_ok_parses_exchanges_normalizes_case_and_ignores_non_mx(self):
        payload = {
            "Status": 0,
            "Answer": [
                {"type": 1, "data": "93.184.216.34"},
                {"type": 15, "data": "10 ASPMX.L.GOOGLE.COM."},
                {"type": 15, "data": "20 alt1.aspmx.l.google.com."},
                {"type": 15, "data": "malformed"},
                "not-a-dict",
            ],
        }
        with mock.patch(
            "urllib.request.urlopen", return_value=FakeResponse(json.dumps(payload))
        ) as m:
            status, exchanges = odc.query_doh_mx_records("fotmob.com", timeout=6)

        self.assertEqual(status, "ok")
        self.assertEqual(exchanges, ["aspmx.l.google.com", "alt1.aspmx.l.google.com"])
        self.assertEqual(m.call_args.kwargs["timeout"], 6)
        req = m.call_args.args[0]
        self.assertIn(odc.DOH_RESOLVE_URL, req.full_url)
        self.assertIn("name=fotmob.com", req.full_url)
        self.assertIn("type=MX", req.full_url)

    def test_nxdomain_status_3(self):
        with mock.patch(
            "urllib.request.urlopen", return_value=FakeResponse(json.dumps({"Status": 3}))
        ):
            self.assertEqual(odc.query_doh_mx_records("missing.invalid"), ("nxdomain", []))

    def test_null_mx_status(self):
        payload = {"Status": 0, "Answer": [{"type": 15, "data": "0 ."}]}
        with mock.patch("urllib.request.urlopen", return_value=FakeResponse(json.dumps(payload))):
            self.assertEqual(odc.query_doh_mx_records("nullmx.example"), ("null_mx", []))

    def test_no_mx_when_empty_or_non_list_answer(self):
        for payload in (
            {"Status": 0},
            {"Status": 0, "Answer": []},
            {"Status": 0, "Answer": [{"type": 1, "data": "1.2.3.4"}]},
            {"Status": 0, "Answer": "unexpected-string"},
            {"Status": 0, "Answer": {"type": 15, "data": "10 mail.example.com."}},
        ):
            with self.subTest(payload=payload):
                with mock.patch(
                    "urllib.request.urlopen", return_value=FakeResponse(json.dumps(payload))
                ):
                    self.assertEqual(odc.query_doh_mx_records("nomx.example"), ("no_mx", []))

    def test_error_on_servfail_non_dict_json_or_network_failure(self):
        with mock.patch(
            "urllib.request.urlopen", return_value=FakeResponse(json.dumps({"Status": 2}))
        ):
            self.assertEqual(odc.query_doh_mx_records("servfail.example"), ("error", []))

        with mock.patch("urllib.request.urlopen", return_value=FakeResponse(json.dumps(["bad"]))):
            self.assertEqual(odc.query_doh_mx_records("badjson.example"), ("error", []))

        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            self.assertEqual(odc.query_doh_mx_records("offline.example"), ("error", []))


class TestQueryDigMxRecordsAndFallback(unittest.TestCase):
    def test_dig_ok_null_mx_no_mx_and_nxdomain(self):
        dig_ok = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "example.com"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 12345\n"
                ";; flags: qr rd ra; QUERY: 1, ANSWER: 3, AUTHORITY: 0, ADDITIONAL: 1\n"
                "example.com.\t300\tIN\tCNAME\talias.example.com.\n"
                "example.com.\t300\tIN\tMX\t10 Mail.Example.COM.\n"
                "example.com.\t300\tIN\tMX\t20 backup.example.com.\n"
            ),
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_ok) as m:
            self.assertEqual(
                odc.query_dig_mx_records("example.com", timeout=5),
                ("ok", ["mail.example.com", "backup.example.com"]),
            )
            self.assertEqual(
                m.call_args.args[0],
                ["dig", "+noall", "+comments", "+answer", "MX", "example.com"],
            )
            self.assertEqual(m.call_args.kwargs["timeout"], 5)

        dig_nxdomain = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "missing.invalid"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 23456\n"
                ";; flags: qr rd ra; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 1\n"
            ),
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_nxdomain):
            self.assertEqual(odc.query_dig_mx_records("missing.invalid"), ("nxdomain", []))

        dig_null = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "nullmx.example"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 34567\n"
                "nullmx.example.\t300\tIN\tMX\t0 .\n"
            ),
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_null):
            self.assertEqual(odc.query_dig_mx_records("nullmx.example"), ("null_mx", []))

        dig_no_mx = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "nomx.example"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 45678\n"
                ";; flags: qr rd ra; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 1\n"
            ),
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_no_mx):
            self.assertEqual(odc.query_dig_mx_records("nomx.example"), ("no_mx", []))

    def test_dig_error_on_nonzero_servfail_timeout_or_missing_binary(self):
        dig_nonzero = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "err.example"],
            returncode=9,
            stdout="",
            stderr="timeout",
        )
        with mock.patch("subprocess.run", return_value=dig_nonzero):
            self.assertEqual(odc.query_dig_mx_records("err.example"), ("error", []))

        dig_servfail = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "servfail.example"],
            returncode=0,
            stdout=";; ->>HEADER<<- opcode: QUERY, status: SERVFAIL, id: 56789\n",
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_servfail):
            self.assertEqual(odc.query_dig_mx_records("servfail.example"), ("error", []))

        dig_comment = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "err.example"],
            returncode=0,
            stdout=";; connection timed out; no servers could be reached\n",
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_comment):
            self.assertEqual(odc.query_dig_mx_records("err.example"), ("error", []))

        dig_empty = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "err.example"],
            returncode=0,
            stdout="",
            stderr="",
        )
        with mock.patch("subprocess.run", return_value=dig_empty):
            self.assertEqual(odc.query_dig_mx_records("err.example"), ("error", []))

        with mock.patch("subprocess.run", side_effect=FileNotFoundError("dig not found")):
            self.assertEqual(odc.query_dig_mx_records("err.example"), ("error", []))

    def test_resolve_mx_records_falls_back_only_on_error_and_forwards_timeout(self):
        with (
            mock.patch.object(odc, "query_doh_mx_records", return_value=("nxdomain", [])) as m_doh,
            mock.patch.object(odc, "query_dig_mx_records") as m_dig,
        ):
            self.assertEqual(odc.resolve_mx_records("dead.invalid", timeout=5), ("nxdomain", []))
            m_doh.assert_called_once_with("dead.invalid", timeout=5)
            m_dig.assert_not_called()

        with (
            mock.patch.object(odc, "query_doh_mx_records", return_value=("error", [])) as m_doh,
            mock.patch.object(
                odc, "query_dig_mx_records", return_value=("ok", ["mx.fallback.example"])
            ) as m_dig,
        ):
            self.assertEqual(
                odc.resolve_mx_records("fallback.example", timeout=5),
                ("ok", ["mx.fallback.example"]),
            )
            m_doh.assert_called_once_with("fallback.example", timeout=5)
            m_dig.assert_called_once_with("fallback.example", timeout=5)


class TestSuspectMxAndParkedHtml(unittest.TestCase):
    def test_is_suspect_mx_host_and_has_suspect_mx(self):
        self.assertTrue(odc.is_suspect_mx_host(""))
        self.assertTrue(odc.is_suspect_mx_host("."))
        self.assertTrue(odc.is_suspect_mx_host("EFORWARD1.REGISTRAR-SERVERS.COM."))
        self.assertTrue(odc.is_suspect_mx_host("mail.sedoparking.com"))
        self.assertTrue(odc.is_suspect_mx_host("fwd0.hosts.co.uk"))
        self.assertTrue(odc.is_suspect_mx_host("FWD1.HOSTS.CO.UK."))
        self.assertFalse(odc.is_suspect_mx_host("aspmx.l.google.com."))

        self.assertEqual(
            odc.has_suspect_mx(["aspmx.l.google.com", "mail.SedoParking.com"]),
            "mail.SedoParking.com",
        )
        self.assertEqual(
            odc.has_suspect_mx(["fwd0.hosts.co.uk", "fwd1.hosts.co.uk"]),
            "fwd0.hosts.co.uk",
        )
        self.assertIsNone(odc.has_suspect_mx(["aspmx.l.google.com", "alt1.aspmx.l.google.com"]))

    def test_find_parked_html_signature(self):
        self.assertEqual(
            odc.find_parked_html_signature('<link rel="stylesheet" href="/PARKING2.CSS">'),
            "parking2.css",
        )
        self.assertEqual(
            odc.find_parked_html_signature("<html><body>Buy This Domain today!</body></html>"),
            "buy this domain",
        )
        self.assertIsNone(odc.find_parked_html_signature("<html><body>Football Quiz</body></html>"))
        self.assertIsNone(odc.find_parked_html_signature(""))


class TestSharedModuleIntegrationContracts(unittest.TestCase):
    def test_reexports_and_return_type_contracts(self):
        self.assertIs(verifier.resolve_mx_records, odc.resolve_mx_records)
        self.assertIs(verifier.has_suspect_mx, odc.has_suspect_mx)
        self.assertIs(verifier.is_parked_html, odc.find_parked_html_signature)
        self.assertIs(verifier.extract_emails_from_html, odc.extract_emails_from_html)
        self.assertIs(verifier.is_blocked_email_domain, odc.is_blocked_email_domain)
        self.assertIs(verifier._is_blocked_email_domain, odc.is_blocked_email_domain)
        self.assertIs(verifier.BLOCKED_EMAIL_DOMAIN_SUFFIXES, odc.BLOCKED_EMAIL_DOMAIN_SUFFIXES)
        self.assertIs(verifier.NON_EMAIL_ASSET_EXTENSIONS, odc.NON_EMAIL_ASSET_EXTENSIONS)
        self.assertIs(verifier._decode_cfemail, odc._decode_cfemail)
        self.assertIs(verifier._collect_emails_from_text, odc._collect_emails_from_text)
        self.assertIs(
            verifier._extract_structured_script_emails, odc._extract_structured_script_emails
        )
        self.assertEqual(verifier.is_parked_html("This domain is parked"), "this domain is parked")
        self.assertIsNone(verifier.is_parked_html("<html>Clean</html>"))

        self.assertIs(outreach_prospector.extract_emails_from_html, odc.extract_emails_from_html)
        self.assertIs(outreach_prospector.is_blocked_email_domain, odc.is_blocked_email_domain)
        self.assertIs(
            outreach_prospector.BLOCKED_EMAIL_DOMAIN_SUFFIXES, odc.BLOCKED_EMAIL_DOMAIN_SUFFIXES
        )
        self.assertIs(
            outreach_prospector.NON_EMAIL_ASSET_EXTENSIONS, odc.NON_EMAIL_ASSET_EXTENSIONS
        )

        self.assertIs(outreach_discovery.is_suspect_mx_host, odc.is_suspect_mx_host)
        self.assertIs(outreach_discovery.is_parked_html("This domain is parked"), True)
        self.assertIs(outreach_discovery.is_parked_html("<html>Clean</html>"), False)

    def test_prospector_maps_resolve_mx_records_statuses_with_5s_timeout(self):
        cases = [
            (("error", []), None),
            (("nxdomain", []), False),
            (("null_mx", []), False),
            (("no_mx", []), False),
            (("ok", ["mail.sedoparking.com"]), False),
            (("ok", ["mail.sedoparking.com", "aspmx.l.google.com"]), True),
        ]
        for resolve_result, expected in cases:
            with self.subTest(resolve_result=resolve_result):
                with (
                    mock.patch.object(outreach_prospector, "DNS_AVAILABLE", False),
                    mock.patch.object(
                        outreach_prospector, "resolve_mx_records", return_value=resolve_result
                    ) as m_resolve,
                ):
                    self.assertIs(
                        outreach_prospector._check_email_domain_mx("press@fotmob.com"), expected
                    )
                    m_resolve.assert_called_once_with("fotmob.com", timeout=5)


class TestSharedHtmlEmailExtractor(unittest.TestCase):
    @staticmethod
    def _encode_cfemail(email: str, key: int = 0x3C) -> str:
        return f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in email)

    def test_is_blocked_email_domain_filters_email_com_and_subdomains(self):
        for blocked in (
            "email.com",
            "sub.email.com",
            "EXAMPLE.COM.",
            "o123.ingest.sentry.io",
            "wixpress.com",
            "test.invalid",
        ):
            with self.subTest(blocked=blocked):
                self.assertTrue(odc.is_blocked_email_domain(blocked))

        for allowed in ("fotmob.com", "myemail.com", "clubfutbol.es"):
            with self.subTest(allowed=allowed):
                self.assertFalse(odc.is_blocked_email_domain(allowed))

    def test_decode_cfemail_and_extract_emails_from_html(self):
        cf_hex = self._encode_cfemail("editor@cfclub.football")
        self.assertEqual(odc._decode_cfemail(cf_hex), "editor@cfclub.football")
        self.assertIsNone(odc._decode_cfemail(""))
        self.assertIsNone(odc._decode_cfemail("2a"))
        self.assertIsNone(odc._decode_cfemail("abc"))
        self.assertIsNone(odc._decode_cfemail("zzzz"))

        html = (
            f'<a data-cfemail="{cf_hex}">[email protected]</a>'
            '<script type="application/ld+json">'
            '{"@type":"Organization","email":"mailto:press@ldclub.football"}'
            "</script>"
            '<script id="__NEXT_DATA__" type="application/json">'
            '{"props":{"pageProps":{"contact":"hello@nextclub.football"}}}'
            "</script>"
            r"<p>Unicode: desk\u0040unicodeclub.football</p>"
            "<p>Blocked: test@email.com and brochure@2026.pdf and manifest@1.json</p>"
        )
        self.assertEqual(
            odc.extract_emails_from_html(html),
            {
                "editor@cfclub.football",
                "press@ldclub.football",
                "hello@nextclub.football",
                "desk@unicodeclub.football",
            },
        )

    def test_extract_emails_from_application_json_preloads_and_json_ld_contact_point(self):
        html = (
            '<script type="application/json" id="preloads-json">'
            '{"pub":{"description":"Email: graceonfootball@gmail.com.","owner":"Grace"}}'
            "</script>"
            '<script type="application/ld+json">'
            '{"@context":"https://schema.org","contactPoint":[{"@type":"ContactPoint",'
            '"contactType":"Contacto","email":"infolibero@glr.pe"}]}'
            "</script>"
        )
        self.assertEqual(
            odc.extract_emails_from_html(html),
            {"graceonfootball@gmail.com", "infolibero@glr.pe"},
        )

    def test_extract_emails_decodes_cloudflare_href_links(self):
        editorial_hex = self._encode_cfemail("editorial@footyblog.com", key=0x2A)
        partners_hex = self._encode_cfemail("partners@footyblog.com", key=0x51)
        html = (
            f'<a href="/cdn-cgi/l/email-protection#{editorial_hex}">Email Editorial</a>'
            f"<a href='https://footyblog.com/cdn-cgi/l/email-protection#{partners_hex}'>Partners</a>"
            f'<a href="/cdn-cgi/l/email-protection#{editorial_hex}" data-cfemail="{editorial_hex}">Dup</a>'
            '<a href="/cdn-cgi/l/email-protection#abc">Malformed odd</a>'
            '<a href="/cdn-cgi/l/email-protection#2a">Too short</a>'
        )
        self.assertEqual(
            odc.extract_emails_from_html(html),
            {"editorial@footyblog.com", "partners@footyblog.com"},
        )


class TestDefaultPortStrippingAndDnsClassification(unittest.TestCase):
    def test_parse_public_http_url_strips_matching_scheme_default_ports(self):
        cases = [
            (
                "https://depor.pe:443/futbol/?ref=1#top",
                None,
                ("https://depor.pe/futbol/?ref=1", "https://depor.pe", "depor.pe"),
            ),
            (
                "https://www.sporcle.com:443/",
                "sporcle.com",
                ("https://www.sporcle.com/", "https://www.sporcle.com", "www.sporcle.com"),
            ),
            (
                "http://levelup.com:80/contacto",
                "levelup.com",
                ("http://levelup.com/contacto", "http://levelup.com", "levelup.com"),
            ),
            (
                "HTTP://WWW.LEVELUP.COM:80",
                "levelup.com",
                ("http://www.levelup.com", "http://www.levelup.com", "www.levelup.com"),
            ),
        ]
        for raw_url, expected_apex, expected in cases:
            with self.subTest(url=raw_url):
                self.assertEqual(odc.parse_public_http_url(raw_url, expected_apex), expected)

    def test_parse_public_http_url_rejects_non_standard_mismatched_and_malformed_ports(self):
        rejected = (
            "https://example.com:8443/contact",
            "http://example.com:8080/contact",
            "http://example.com:443/contact",
            "https://example.com:80/contact",
            "https://example.com:/contact",
            "http://example.com:/contact",
            "https://example.com:0443/contact",
            "https://example.com:443:443/contact",
            "http://[::1]:80/secret",
            "https://[::1]:443/secret",
            "https://user:pass@example.com:443/contact",
            "https://user@example.com:443/contact",
            "http://127.0.0.1:80/secret",
            "https://127.0.0.1:443/secret",
            "http://localhost:80/admin",
        )
        for bad_url in rejected:
            with self.subTest(url=bad_url):
                self.assertIsNone(odc.parse_public_http_url(bad_url))

    def test_validate_and_normalize_domain_default_ports_require_matching_scheme(self):
        self.assertEqual(
            odc.validate_and_normalize_domain("https://www.depor.pe:443/"),
            "depor.pe",
        )
        self.assertEqual(
            odc.validate_and_normalize_domain("http://levelup.com:80"),
            "levelup.com",
        )
        for bad_domain in (
            "depor.pe:443",
            "levelup.com:80",
            "http://depor.pe:443",
            "https://levelup.com:80",
            "https://depor.pe:",
            "https://depor.pe:8443",
            "http://levelup.com:8080",
            "http://[::1]:80",
            "https://user@depor.pe:443",
            "http://127.0.0.1:80",
        ):
            with self.subTest(domain=bad_domain):
                with self.assertRaises(ValueError):
                    odc.validate_and_normalize_domain(bad_domain)

    def test_classify_host_dns_separates_dns_errors_from_non_public_ips(self):
        import socket

        with mock.patch(
            "socket.getaddrinfo",
            return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))],
        ):
            self.assertEqual(odc.classify_host_dns("public.example"), "public")
            self.assertTrue(odc._resolves_to_public_ips("public.example"))

        with mock.patch("socket.getaddrinfo", side_effect=socket.gaierror("No address")):
            self.assertEqual(odc.classify_host_dns("glr.pe"), "dns_error")
            self.assertFalse(odc._resolves_to_public_ips("glr.pe"))

        with mock.patch("socket.getaddrinfo", return_value=[]):
            self.assertEqual(odc.classify_host_dns("empty.example"), "dns_error")
            self.assertFalse(odc._resolves_to_public_ips("empty.example"))

        for ip in ("127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1"):
            family = socket.AF_INET6 if ":" in ip else socket.AF_INET
            with self.subTest(ip=ip):
                with mock.patch(
                    "socket.getaddrinfo",
                    return_value=[(family, socket.SOCK_STREAM, 6, "", (ip, 0))],
                ):
                    self.assertEqual(odc.classify_host_dns("private.example"), "non_public")
                    self.assertFalse(odc._resolves_to_public_ips("private.example"))


if __name__ == "__main__":
    unittest.main()
