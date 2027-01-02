import io
import json
import pathlib
import subprocess
import sys
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import verify_outreach_leads as verifier  # noqa: E402


class FakeResponse:
    def __init__(self, payload: bytes | str, status: int = 200, url: str = "https://example.com"):
        self._raw = payload.encode("utf-8") if isinstance(payload, str) else payload
        self.status = status
        self._url = url

    def read(self, _amt: int = -1) -> bytes:
        return self._raw

    def getcode(self) -> int:
        return self.status

    def geturl(self) -> str:
        return self._url

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _make_valid_row(
    company: str = "Goal Hub",
    email: str = "partners@goalhub.example",
    fallback_url: str = "https://goalhub.example/contact",
    is_spanish: bool = False,
) -> dict[str, str]:
    slug = verifier.normalize_prospect_slug(company)
    if is_spanish:
        url = f"https://playmaker.best/es/?utm_source={slug}&utm_medium=email&utm_campaign=partner_outreach_es"
        body = f"Hola equipo,\n\nPrueba Playmaker en {url}\n\n{verifier.OUTREACH_OPTOUT_ES}"
    else:
        url = f"https://playmaker.best/?utm_source={slug}&utm_medium=email&utm_campaign=partner_outreach_en"
        body = f"Hi team,\n\nTry Playmaker at {url}\n\n{verifier.OUTREACH_OPTOUT_EN}"
    return {
        "Status": "READY",
        "Target Company": company,
        "Category": "Football Media",
        "Recipient Email": email,
        "Fallback Channel": "Web Contact",
        "Fallback URL / Handle": fallback_url,
        "Subject": f"Daily Football Trivia for {company}",
        "Email Body": body,
    }


class TestVerifyOutreachLeadsOffline(unittest.TestCase):
    def test_committed_csv_files_pass_offline_verification(self):
        report = verifier.verify_files(live=False)
        self.assertTrue(report.ok, f"Committed CSVs failed offline checks: {report.errors}")
        self.assertGreaterEqual(report.en_count, 50)
        self.assertGreaterEqual(report.es_count, 50)
        self.assertFalse(report.live_checked)

    def test_rejects_below_minimum_lead_counts(self):
        en = [_make_valid_row("Alpha FC", "team@alphafc.example")]
        es = [_make_valid_row("Beta FC", "equipo@betafc.example", is_spanish=True)]
        report = verifier.validate_offline_rows(en, es, min_en=50, min_es=50)
        self.assertFalse(report.ok)
        self.assertTrue(any("expected at least 50 leads" in e for e in report.errors))

    def test_rejects_blocked_prefixes_parked_domains_and_missing_fallback_url(self):
        en = [
            _make_valid_row("Support Co", "support@supportco.example"),
            _make_valid_row("API Co", "api@apico.example"),
            _make_valid_row("NoReply Co", "noreply@noreplyco.example"),
            _make_valid_row(
                "No HTTP Co", "hello@nohttp.example", fallback_url="sales@nohttp.example"
            ),
        ]
        es = [
            _make_valid_row("Parked ES", "contacto@mundomaldini.com", is_spanish=True),
            _make_valid_row("Wrong Person ES", "contacto@rubenmartin.es", is_spanish=True),
            _make_valid_row("Soporte ES", "soporte@soporteco.example", is_spanish=True),
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("blocked primary inbox prefix 'support@'", joined)
        self.assertIn("blocked primary inbox prefix 'api@'", joined)
        self.assertIn("blocked primary inbox prefix 'noreply@'", joined)
        self.assertIn("blocked primary inbox prefix 'soporte@'", joined)
        self.assertIn("known parked or mismatched domain 'mundomaldini.com'", joined)
        self.assertIn("known parked or mismatched domain 'rubenmartin.es'", joined)
        self.assertIn("at least one http:// or https:// URL", joined)

    def test_rejects_duplicate_emails_and_companies_across_files(self):
        en = [_make_valid_row("Shared Brand", "hello@shared.example")]
        es = [_make_valid_row("Shared Brand", "HELLO@SHARED.EXAMPLE", is_spanish=True)]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("duplicate Target Company", joined)
        self.assertIn("duplicate Recipient Email", joined)

    def test_rejects_invalid_email_syntax_non_ready_status_and_missing_optout(self):
        bad = _make_valid_row("Broken Lead", "not-an-email")
        bad["Status"] = "DRAFT"
        bad["Email Body"] = (
            "Check https://playmaker.best/?utm_source=broken_lead&utm_medium=email&utm_campaign=partner_outreach_en"
        )
        es = [_make_valid_row("Valid ES", "hola@valides.example", is_spanish=True)]
        report = verifier.validate_offline_rows([bad], es, min_en=1, min_es=1)
        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("Status must be READY", joined)
        self.assertIn("invalid Recipient Email syntax", joined)
        self.assertIn("localized opt-out footer", joined)

    def test_cli_offline_json_output_exits_zero(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = verifier.main(["--json"])
        self.assertEqual(code, 0)
        data = json.loads(buf.getvalue())
        self.assertTrue(data["ok"])
        self.assertGreaterEqual(data["en_count"], 50)
        self.assertGreaterEqual(data["es_count"], 50)
        self.assertFalse(data["live_checked"])
        self.assertIn("coverage", data)
        cov = data["coverage"]
        self.assertGreaterEqual(
            cov["football_trivia_directories"], verifier.MIN_FOOTBALL_TRIVIA_DIRECTORIES
        )
        self.assertGreaterEqual(cov["en_us_na_leads"], verifier.MIN_EN_US_NA_LEADS)
        self.assertGreaterEqual(cov["es_latam_leads"], verifier.MIN_ES_LATAM_LEADS)
        self.assertGreaterEqual(cov["es_latam_podcasts"], verifier.MIN_ES_LATAM_PODCASTS)
        for country in verifier.REQUIRED_ES_LATAM_COUNTRIES:
            self.assertGreaterEqual(
                cov["es_latam_countries"][country], verifier.MIN_ES_LEADS_PER_LATAM_COUNTRY
            )

    def test_offline_coverage_quotas_fail_when_unmet_and_pass_when_met(self):
        # Unbalanced cohort: 1 UK EN lead + 1 Spain ES lead -> fails all coverage quotas
        uk_en = _make_valid_row("UK Footy Blog", "hello@ukfooty.co.uk")
        uk_en["Category"] = "Digital Football Media (UK)"
        spain_es = _make_valid_row("Medio España", "hola@medioespana.es", is_spanish=True)
        spain_es["Category"] = "Medio Deportivo (España)"

        fail_report = verifier.validate_offline_rows(
            [uk_en],
            [spain_es],
            min_en=1,
            min_es=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=1,
            min_en_us_na=1,
            min_es_latam=5,
            min_es_latam_podcasts=1,
            min_per_latam_country=1,
        )
        self.assertFalse(fail_report.ok)
        joined = "\n".join(fail_report.errors)
        self.assertIn("dedicated football trivia or daily football game directories", joined)
        self.assertIn("US or North America English leads", joined)
        self.assertIn("non-Spain LatAm Spanish leads", joined)
        self.assertIn("LatAm Spanish football podcasts", joined)
        for country in ("Argentina", "Mexico", "Colombia", "Peru", "Chile"):
            self.assertIn(f"Spanish lead(s) in {country}", joined)

        # Balanced cohort meeting every quota passes offline without network calls
        trivia_en = _make_valid_row("Daily Footy Trivia Hub", "hello@dailyfootytrivia.example")
        trivia_en["Category"] = "Football Trivia & Daily Football Game Directory"
        us_en = _make_valid_row("US Soccer Daily", "editor@ussoccerdaily.example")
        us_en["Category"] = "US Soccer & MLS Newsletter (US / North America)"

        latam_specs = [
            ("Pod Argentina", "Podcast de Fútbol (Argentina / LatAm)", "hola@podarg.com.ar"),
            ("Medio México", "Medio Deportivo (México / LatAm)", "hola@mediomx.com.mx"),
            ("Medio Colombia", "Medio Deportivo (Colombia / LatAm)", "hola@medioco.com.co"),
            ("Medio Perú", "Medio Deportivo (Perú / LatAm)", "hola@mediope.pe"),
            ("Medio Chile", "Medio Deportivo (Chile / LatAm)", "hola@mediocl.cl"),
        ]
        es_balanced = []
        for comp, cat, em in latam_specs:
            row = _make_valid_row(comp, em, is_spanish=True)
            row["Category"] = cat
            es_balanced.append(row)

        pass_report = verifier.validate_offline_rows(
            [trivia_en, us_en],
            es_balanced,
            min_en=1,
            min_es=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=1,
            min_en_us_na=1,
            min_es_latam=5,
            min_es_latam_podcasts=1,
            min_per_latam_country=1,
        )
        self.assertTrue(
            pass_report.ok, f"Expected balanced cohort to pass, got: {pass_report.errors}"
        )
        self.assertEqual(pass_report.coverage["football_trivia_directories"], 1)
        self.assertEqual(pass_report.coverage["en_us_na_leads"], 1)
        self.assertEqual(pass_report.coverage["es_latam_leads"], 5)
        self.assertEqual(pass_report.coverage["es_latam_podcasts"], 1)
        self.assertEqual(
            pass_report.coverage["es_latam_countries"],
            {"argentina": 1, "mexico": 1, "colombia": 1, "peru": 1, "chile": 1},
        )

    def test_rejects_stale_pre_world_cup_2026_phrasing_in_ready_leads(self):
        stale_en = _make_valid_row("US Soccer Show", "editor@ussoccershow.example")
        stale_en["Email Body"] = stale_en["Email Body"].replace(
            "Try Playmaker", "Ahead of World Cup 2026, try Playmaker"
        )
        stale_es = _make_valid_row(
            "Diario Futbolero", "redaccion@diariofutbolero.example", is_spanish=True
        )
        stale_es["Email Body"] = stale_es["Email Body"].replace(
            "Prueba Playmaker", "Rumbo al Mundial 2026, prueba Playmaker"
        )

        fail_report = verifier.validate_offline_rows([stale_en], [stale_es], min_en=1, min_es=1)
        self.assertFalse(fail_report.ok)
        joined = "\n".join(fail_report.errors)
        self.assertIn("stale pre-World Cup 2026 phrasing detected", joined)
        self.assertIn("ahead of World Cup 2026", joined)
        self.assertIn("rumbo al Mundial 2026", joined)

        # Evergreen June 2026 data freshness and World Cup mentions without future-tense 2026 framing must pass
        fresh_en = _make_valid_row("Global Footy", "editor@globalfooty.example")
        fresh_en["Email Body"] = fresh_en["Email Body"].replace(
            "Try Playmaker",
            "Backed by verified June 2026 Transfermarkt data and our World Cup hub, try Playmaker",
        )
        fresh_es = _make_valid_row("Fútbol Global", "hola@futbolglobal.example", is_spanish=True)
        fresh_es["Email Body"] = fresh_es["Email Body"].replace(
            "Prueba Playmaker",
            "Con datos actualizados a junio de 2026 y nuestro Hub del Mundial, prueba Playmaker",
        )
        ok_report = verifier.validate_offline_rows([fresh_en], [fresh_es], min_en=1, min_es=1)
        self.assertTrue(ok_report.ok, f"Expected evergreen copy to pass, got: {ok_report.errors}")

    def test_offline_hub_coverage_quotas_enforced_across_bilingual_queues(self):
        plain_en = _make_valid_row("Plain EN", "editor@plainen.example")
        plain_es = _make_valid_row("Plain ES", "hola@plaines.example", is_spanish=True)

        fail_report = verifier.validate_offline_rows(
            [plain_en],
            [plain_es],
            min_en=1,
            min_es=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=0,
            min_en_us_na=0,
            min_es_latam=0,
            min_es_latam_podcasts=0,
            min_per_latam_country=0,
            min_en_club_hubs=1,
            min_es_club_hubs=1,
            min_en_nation_hubs=1,
            min_es_nation_hubs=1,
            min_en_europa_league_hubs=1,
            min_es_europa_league_hubs=1,
        )
        self.assertFalse(fail_report.ok)
        joined = "\n".join(fail_report.errors)
        self.assertIn("English Club Hub links (/clubs/)", joined)
        self.assertIn("Spanish Club Hub links (/es/clubes/)", joined)
        self.assertIn("English Nation Hub links (/nations/)", joined)
        self.assertIn("Spanish Nation Hub links (/es/selecciones/)", joined)
        self.assertIn("English UEFA Europa League hub links (/leagues/europa-league/)", joined)
        self.assertIn("Spanish UEFA Europa League hub links (/es/ligas/europa-league/)", joined)

        # Committed CSVs must satisfy all bilingual hub coverage metrics
        committed = verifier.verify_files(live=False)
        self.assertTrue(committed.ok, f"Committed CSVs failed: {committed.errors}")
        for key in (
            "en_club_hub_links",
            "es_club_hub_links",
            "en_nation_hub_links",
            "es_nation_hub_links",
            "en_europa_league_hub_links",
            "es_europa_league_hub_links",
        ):
            self.assertGreaterEqual(
                committed.coverage.get(key, 0), 1, f"Expected non-zero {key} in committed CSVs"
            )

    def test_needs_fallback_allows_empty_recipient_email_with_valid_fallback_url(self):
        fallback_only = _make_valid_row(
            "Culture Football Weekly",
            "",
            fallback_url="https://culturefootball.example/contact/",
        )
        fallback_only["Status"] = "NEEDS_FALLBACK"
        valid_es = _make_valid_row("Medio Valido", "hola@mediovalido.example", is_spanish=True)

        ok_report = verifier.validate_offline_rows([fallback_only], [valid_es], min_en=1, min_es=1)
        self.assertTrue(
            ok_report.ok,
            f"Expected NEEDS_FALLBACK row with empty email and valid fallback URL to pass, got: {ok_report.errors}",
        )

        # Missing fallback URL on NEEDS_FALLBACK must still fail
        missing_fb = _make_valid_row("No Fallback Co", "", fallback_url="contact form only")
        missing_fb["Status"] = "NEEDS_FALLBACK"
        bad_fb_report = verifier.validate_offline_rows([missing_fb], [valid_es], min_en=1, min_es=1)
        self.assertFalse(bad_fb_report.ok)
        self.assertIn("at least one http:// or https:// URL", "\n".join(bad_fb_report.errors))

        # READY with empty Recipient Email must still fail
        ready_empty = _make_valid_row(
            "Ready Empty Co", "", fallback_url="https://readyempty.example/contact/"
        )
        bad_ready_report = verifier.validate_offline_rows(
            [ready_empty], [valid_es], min_en=1, min_es=1
        )
        self.assertFalse(bad_ready_report.ok)
        self.assertIn("empty required field 'Recipient Email'", "\n".join(bad_ready_report.errors))

        # Live checks skip MX and contact-email mismatch for NEEDS_FALLBACK with empty email
        def fake_resolve_mx(_domain: str, timeout: int = 8):
            return "ok", ["aspmx.l.google.com"]

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://culturefootball.example/contact/":
                return 200, url, "<form><input type='email'></form>", None, {}
            if url == "https://goalhub.example/contact":
                return 200, url, "<p>hola@mediovalido.example</p>", None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks([fallback_only], [valid_es], ok_report, max_workers=2)

        self.assertTrue(ok_report.ok, f"Live checks failed for NEEDS_FALLBACK: {ok_report.errors}")
        self.assertNotIn("Culture Football Weekly", "\n".join(ok_report.warnings))

    def test_warns_on_personal_staff_emails_on_non_webmail_domains_without_failing(self):
        personal_dot = _make_valid_row("Staff Dot Media", "santiago.villi@staffdot.example")
        personal_underscore = _make_valid_row(
            "Staff Underscore Media", "maria_gomez@staffunder.example"
        )
        webmail_personal = _make_valid_row("Creator Gmail", "alex.smith@gmail.com")
        role_underscore = _make_valid_row("Relevo Desk", "redaccion_rel@relevo.example")
        role_dot = _make_valid_row("Editorial Desk", "editorial.desk@editorialdesk.example")
        role_plain = _make_valid_row("LevelUp Clone", "contacto@levelupclone.example")
        fallback_personal = _make_valid_row("Fallback Staff", "jane.doe@fallbackstaff.example")
        fallback_personal["Status"] = "NEEDS_FALLBACK"

        es = [_make_valid_row("Medio Valido", "redaccion@mediovalido.example", is_spanish=True)]

        report = verifier.validate_offline_rows(
            [
                personal_dot,
                personal_underscore,
                webmail_personal,
                role_underscore,
                role_dot,
                role_plain,
                fallback_personal,
            ],
            es,
            min_en=1,
            min_es=1,
        )
        self.assertTrue(
            report.ok, f"Personal staff emails must be non-fatal warnings, got: {report.errors}"
        )
        joined_warnings = "\n".join(report.warnings)
        self.assertIn("santiago.villi@staffdot.example", joined_warnings)
        self.assertIn("maria_gomez@staffunder.example", joined_warnings)
        self.assertNotIn("alex.smith@gmail.com", joined_warnings)
        self.assertNotIn("redaccion_rel@relevo.example", joined_warnings)
        self.assertNotIn("editorial.desk@editorialdesk.example", joined_warnings)
        self.assertNotIn("contacto@levelupclone.example", joined_warnings)
        self.assertNotIn("jane.doe@fallbackstaff.example", joined_warnings)


class TestVerifyOutreachLeadsLiveMocked(unittest.TestCase):
    def test_doh_mx_handles_ok_nxdomain_null_mx_and_dig_fallback(self):
        with mock.patch(
            "urllib.request.urlopen",
            return_value=FakeResponse(
                json.dumps(
                    {"Status": 0, "Answer": [{"type": 15, "data": "10 aspmx.l.google.com."}]}
                )
            ),
        ):
            status, exch = verifier.resolve_mx_records("fotmob.com")
            self.assertEqual(status, "ok")
            self.assertEqual(exch, ["aspmx.l.google.com"])

        with mock.patch(
            "urllib.request.urlopen",
            return_value=FakeResponse(json.dumps({"Status": 3})),
        ):
            status, exch = verifier.resolve_mx_records("nonexistent.invalid")
            self.assertEqual(status, "nxdomain")
            self.assertEqual(exch, [])

        with mock.patch(
            "urllib.request.urlopen",
            return_value=FakeResponse(
                json.dumps({"Status": 0, "Answer": [{"type": 15, "data": "0 ."}]})
            ),
        ):
            status, exch = verifier.resolve_mx_records("nullmx.example")
            self.assertEqual(status, "null_mx")
            self.assertEqual(exch, [])

        dig_ok = subprocess.CompletedProcess(
            args=["dig", "+noall", "+comments", "+answer", "MX", "fallback.example"],
            returncode=0,
            stdout=(
                ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 12345\n"
                "fallback.example.\t300\tIN\tMX\t10 mail.fallback.example.\n"
            ),
            stderr="",
        )
        with (
            mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
            mock.patch("subprocess.run", return_value=dig_ok),
        ):
            status, exch = verifier.resolve_mx_records("fallback.example")
            self.assertEqual(status, "ok")
            self.assertEqual(exch, ["mail.fallback.example"])

    def test_live_checks_flag_suspect_mx_parked_html_contact_redirect_and_404(self):
        en = [
            _make_valid_row(
                "Redirect Co",
                "hello@forwarding.example",
                fallback_url="https://redirectco.example/contact",
            ),
            _make_valid_row(
                "Broken Fallback Co",
                "hello@parkedsite.example",
                fallback_url="https://brokenfallback.example/page",
            ),
        ]
        es = [_make_valid_row("Dead MX ES", "hola@deadmx.example", is_spanish=True)]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_resolve_mx(domain: str, timeout: int = 8):
            if domain == "forwarding.example":
                return "ok", ["eforward1.registrar-servers.com"]
            if domain == "parkedsite.example":
                return "ok", ["mx.parkedsite.example"]
            return "nxdomain", []

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://parkedsite.example":
                return 200, url, '<link href="parking2.css">This domain is parked', None, {}
            if url == "https://redirectco.example/contact":
                return 200, "https://redirectco.example/", "<html>Home</html>", None, {}
            if url == "https://brokenfallback.example/page":
                return 404, url, "", "HTTP 404", {}
            if url.startswith("https://playmaker.best/es/"):
                return 500, url, "", "HTTP 500", {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("Suspect registrar/parking/forwarding MX", joined)
        self.assertIn("Parked page signature 'parking2.css'", joined)
        self.assertIn("MX NXDOMAIN for deadmx.example", joined)
        self.assertIn("redirects to bare homepage", joined)
        self.assertIn("Fallback URL returned HTTP 404", joined)
        self.assertIn("playmaker.best URL did not return HTTP 200", joined)

    def test_expanded_blocked_primary_prefixes_and_marcadorint_domain(self):
        expected_prefixes = {
            "support",
            "soporte",
            "api",
            "noreply",
            "no-reply",
            "donotreply",
            "do-not-reply",
            "abuse",
            "privacy",
            "legal",
            "billing",
            "dpo",
            "gdpr",
            "help",
            "webmaster",
            "admin",
            "careers",
        }
        self.assertEqual(verifier.BLOCKED_PRIMARY_PREFIXES, expected_prefixes)

        new_prefixes = (
            "abuse",
            "privacy",
            "legal",
            "billing",
            "dpo",
            "gdpr",
            "help",
            "webmaster",
            "admin",
            "careers",
        )
        en = [
            _make_valid_row(f"Prefix {p.title()} Co", f"{p}@prefix-{p}.example")
            for p in new_prefixes
        ]
        es = [
            _make_valid_row(
                "Betting Portal ES",
                "redaccion@marcadorint.com",
                fallback_url="https://www.marcadorint.com/contacto/",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        for p in new_prefixes:
            self.assertIn(f"blocked primary inbox prefix '{p}@'", joined)
        self.assertIn("known parked or mismatched domain 'marcadorint.com'", joined)

    def test_known_hard_bounced_emails_blocked_when_ready_allowed_when_needs_fallback(self):
        self.assertEqual(len(verifier.KNOWN_HARD_BOUNCED_EMAILS), 15)
        bounced_en = "show@stak.london"
        bounced_es = "playfutbol@prisa.com"
        self.assertIn(bounced_en, verifier.KNOWN_HARD_BOUNCED_EMAILS)
        self.assertIn(bounced_es, verifier.KNOWN_HARD_BOUNCED_EMAILS)

        ready_bounced_en = _make_valid_row(
            "Bounced Podcast EN",
            bounced_en,
            fallback_url="https://x.com/BouncedPodcastEN",
        )
        ready_bounced_es = _make_valid_row(
            "Podcast Rebotado ES",
            bounced_es,
            fallback_url="https://x.com/PodcastRebotadoES",
            is_spanish=True,
        )
        bad_report = verifier.validate_offline_rows(
            [ready_bounced_en], [ready_bounced_es], min_en=1, min_es=1
        )
        self.assertFalse(bad_report.ok)
        joined = "\n".join(bad_report.errors)
        self.assertIn(f"known hard-bounced email '{bounced_en}' cannot be READY", joined)
        self.assertIn(f"known hard-bounced email '{bounced_es}' cannot be READY", joined)

        fallback_bounced_en = dict(ready_bounced_en, Status="NEEDS_FALLBACK")
        fallback_bounced_es = dict(ready_bounced_es, Status="NEEDS_FALLBACK")
        ok_report = verifier.validate_offline_rows(
            [fallback_bounced_en], [fallback_bounced_es], min_en=1, min_es=1
        )
        self.assertTrue(
            ok_report.ok,
            f"Expected NEEDS_FALLBACK rows retaining historical bounced emails to pass, got: {ok_report.errors}",
        )

    def test_bare_homepage_fallback_detection_offline_and_live(self):
        self.assertTrue(verifier.is_bare_homepage_url("https://example.com"))
        self.assertTrue(verifier.is_bare_homepage_url("https://example.com/"))
        self.assertFalse(verifier.is_bare_homepage_url("https://example.com/contact"))
        self.assertFalse(verifier.is_bare_homepage_url("https://example.com/about-us/"))

        en = [
            _make_valid_row(
                "Bare Empty Path Co",
                "editor@bareempty.example",
                fallback_url="https://bareempty.example",
            ),
            _make_valid_row(
                "Bare Slash Co",
                "editor@bareslash.example",
                fallback_url="https://bareslash.example/",
            ),
        ]
        es = [
            _make_valid_row(
                "Proper Contact ES",
                "hola@properes.example",
                fallback_url="https://properes.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)
        offline_warnings = "\n".join(report.warnings)
        self.assertIn("https://bareempty.example", offline_warnings)
        self.assertIn("https://bareslash.example/", offline_warnings)
        self.assertNotIn("https://properes.example/contacto", offline_warnings)

        def fake_resolve_mx(_domain: str, timeout: int = 8):
            return "ok", ["aspmx.l.google.com"]

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://properes.example/contacto":
                return 200, url, '<a href="mailto:hola@properes.example">Contacto</a>', None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok)
        live_warnings = "\n".join(report.warnings)
        self.assertNotIn("[LIVE FALLBACK HOMEPAGE]", live_warnings)
        self.assertEqual(
            sum("https://bareempty.example" in w for w in report.warnings),
            1,
            "Bare homepage warning must be emitted exactly once across offline + live passes",
        )
        self.assertEqual(
            sum("https://bareslash.example/" in w for w in report.warnings),
            1,
            "Bare homepage warning must be emitted exactly once across offline + live passes",
        )

    def test_domain_http_failures_waf_and_cross_domain_redirects(self):
        self.assertTrue(
            verifier.is_cross_domain_redirect("oldbrand.example", "https://newowner.example/home")
        )
        self.assertFalse(
            verifier.is_cross_domain_redirect("samebrand.example", "https://www.samebrand.example/")
        )

        en = [
            _make_valid_row(
                "TLS Failure Co",
                "editor@tlsfail.example",
                fallback_url="https://tlsfail.example/contact",
            ),
            _make_valid_row(
                "WAF Protected Co",
                "editor@wafsite.example",
                fallback_url="https://wafsite.example/contact",
            ),
            _make_valid_row(
                "Cross Redirect Co",
                "editor@acquired.example",
                fallback_url="https://acquired.example/contact",
            ),
            _make_valid_row(
                "Server Error Co",
                "editor@servererr.example",
                fallback_url="https://servererr.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "Clean Domain ES",
                "hola@cleanes.example",
                fallback_url="https://cleanes.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_resolve_mx(_domain: str, timeout: int = 8):
            return "ok", ["aspmx.l.google.com"]

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url in ("https://tlsfail.example", "http://tlsfail.example"):
                return None, url, "", "URLError: certificate verify failed", {}
            if url == "https://wafsite.example":
                return 403, url, "Attention Required! Cloudflare", "HTTP 403", {}
            if url == "https://wafsite.example/contact":
                return 403, url, "Cloudflare challenge", "HTTP 403", {}
            if url == "https://acquired.example":
                return 200, "https://parentcorp.example/", "<html>Parent</html>", None, {}
            if url == "https://servererr.example":
                return 502, url, "", "HTTP 502", {}
            if url == "https://cleanes.example":
                return 200, "https://www.cleanes.example/", "<html>Clean</html>", None, {}
            if url == "https://cleanes.example/contacto":
                return 200, url, "<p>Email: hola@cleanes.example</p>", None, {}
            if url == "https://tlsfail.example/contact":
                return 200, url, "<p>editor@tlsfail.example</p>", None, {}
            if url == "https://acquired.example/contact":
                return 200, url, "<p>editor@acquired.example</p>", None, {}
            if url == "https://servererr.example/contact":
                return 200, url, "<p>editor@servererr.example</p>", None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok, f"Expected warnings only, got errors: {report.errors}")
        joined_warnings = "\n".join(report.warnings)
        self.assertIn(
            "[LIVE DOMAIN HTTP] Email domain web fetch failed for tlsfail.example", joined_warnings
        )
        self.assertIn(
            "[LIVE DOMAIN WAF] Email domain wafsite.example returned WAF/bot-protection HTTP 403",
            joined_warnings,
        )
        self.assertIn(
            "[LIVE FALLBACK WAF] Fallback URL returned WAF/bot-protection HTTP 403", joined_warnings
        )
        self.assertIn(
            "[LIVE DOMAIN REDIRECT] Email domain acquired.example redirected cross-domain to https://parentcorp.example/",
            joined_warnings,
        )
        self.assertIn(
            "[LIVE DOMAIN HTTP] Email domain servererr.example returned HTTP 502", joined_warnings
        )
        self.assertNotIn("cleanes.example", joined_warnings)

    def test_contact_page_email_extraction_and_mismatch_warnings(self):
        html = (
            '<img src="banner@2x.png">'
            '<a href="mailto:Editors@ExampleNews.com?subject=Hi">Email</a>'
            "<p>Or reach tips@examplenews.com.</p>"
        )
        extracted = verifier.extract_emails_from_html(html)
        self.assertEqual(extracted, {"editors@examplenews.com", "tips@examplenews.com"})

        en = [
            _make_valid_row(
                "Matched Contact Co",
                "editors@matched.example",
                fallback_url="https://matched.example/contact",
            ),
            _make_valid_row(
                "Stale Contact Co",
                "old@stale.example",
                fallback_url="https://stale.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "JS Form ES",
                "hola@jsform.example",
                fallback_url="https://jsform.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_resolve_mx(_domain: str, timeout: int = 8):
            return "ok", ["aspmx.l.google.com"]

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://matched.example/contact":
                return 200, url, '<a href="mailto:editors@matched.example">Contact</a>', None, {}
            if url == "https://stale.example/contact":
                return 200, url, "<p>Contact us at newdesk@stale.example</p>", None, {}
            if url == "https://jsform.example/contacto":
                return 200, url, "<form><input type='text'></form>", None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok, f"Mismatches must be warnings, got errors: {report.errors}")
        joined_warnings = "\n".join(report.warnings)
        self.assertNotIn("editors@matched.example", joined_warnings)
        self.assertIn(
            "Recipient Email 'old@stale.example' not found on contact page", joined_warnings
        )
        self.assertIn("newdesk@stale.example", joined_warnings)
        self.assertIn(
            "Recipient Email 'hola@jsform.example' not found on contact page", joined_warnings
        )
        self.assertIn("may be JS-rendered", joined_warnings)

    def test_extract_emails_strips_script_style_unescapes_json_and_filters_noisy_domains(self):
        html = (
            "<script>"
            'window.__SENTRY__ = "https://18d2f96d279149989b95faf0a4b41882@sentry-next.wixpress.com/1";'
            'const dsn = "abc123@o123.ingest.sentry.io";'
            'const fake = "scriptonly@club.com";'
            "</script>"
            "<style>.foo::after { content: 'styleonly@club.com'; }</style>"
            "<p>Contact \\u003eadvertising@sofascore.com or \\u00a0team@getfootballnewsgermany.com</p>"
            "<p>Ignore demo@example.com, test@example.org, foo@sentry.io, bar@wixpress.com</p>"
            "<p>HTML entity: &lt;press@realclub.com&gt;</p>"
        )
        extracted = verifier.extract_emails_from_html(html)
        self.assertEqual(
            extracted,
            {
                "advertising@sofascore.com",
                "team@getfootballnewsgermany.com",
                "press@realclub.com",
            },
        )

    def test_fetch_http_status_retries_transient_5xx_and_timeouts_but_not_404(self):
        err_502 = urllib.error.HTTPError(
            "https://planetsport.example/contact", 502, "Bad Gateway", hdrs={}, fp=None
        )
        ok_resp = FakeResponse(
            "<html>OK</html>", status=200, url="https://planetsport.example/contact"
        )

        opener_502 = mock.MagicMock()
        opener_502.open.side_effect = [err_502, ok_resp]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=opener_502),
            mock.patch("time.sleep") as m_sleep,
        ):
            status, final_url, body, err, headers = verifier.fetch_http_status(
                "https://planetsport.example/contact", retries=2, backoff_seconds=0.1
            )
            self.assertEqual(status, 200)
            self.assertEqual(final_url, "https://planetsport.example/contact")
            self.assertEqual(body, "<html>OK</html>")
            self.assertIsNone(err)
            self.assertEqual(headers, {})
            self.assertEqual(opener_502.open.call_count, 2)
            m_sleep.assert_called_once_with(0.1)

        opener_timeout = mock.MagicMock()
        opener_timeout.open.side_effect = [
            urllib.error.URLError(TimeoutError("timed out")),
            ok_resp,
        ]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=opener_timeout),
            mock.patch("time.sleep") as m_sleep,
        ):
            status, _final, _body, err, _headers = verifier.fetch_http_status(
                "https://planetsport.example/contact", retries=2, backoff_seconds=0.2
            )
            self.assertEqual(status, 200)
            self.assertIsNone(err)
            self.assertEqual(opener_timeout.open.call_count, 2)
            m_sleep.assert_called_once_with(0.2)

        err_404 = urllib.error.HTTPError(
            "https://planetsport.example/missing", 404, "Not Found", hdrs={}, fp=None
        )
        opener_404 = mock.MagicMock()
        opener_404.open.side_effect = [err_404]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=opener_404),
            mock.patch("time.sleep") as m_sleep,
        ):
            status, _final, _body, err, _headers = verifier.fetch_http_status(
                "https://planetsport.example/missing", retries=2, backoff_seconds=0.1
            )
            self.assertEqual(status, 404)
            self.assertEqual(err, "HTTP 404")
            self.assertEqual(opener_404.open.call_count, 1)
            m_sleep.assert_not_called()

    def test_is_football_trivia_directory_excludes_podcast_rows(self):
        real_en = _make_valid_row("Daily Football Quiz Hub", "hello@footyquizhub.example")
        real_en["Category"] = "Football Trivia & Daily Football Game Directory"
        real_es = _make_valid_row(
            "Juegos de Fútbol Hub", "hola@juegosfutbol.example", is_spanish=True
        )
        real_es["Category"] = "Directorio de Juegos de Fútbol y Trivia"
        pod_en = _make_valid_row("Away Day Football Trivia", "host@awayday.example")
        pod_en["Category"] = "Football Trivia & Quiz Podcast"
        pod_es = _make_valid_row("Historias de Fútbol", "host@historias.example", is_spanish=True)
        pod_es["Category"] = "Podcast de Historia y Trivia de Fútbol (México / LatAm)"

        self.assertTrue(verifier.is_football_trivia_directory(real_en))
        self.assertTrue(verifier.is_football_trivia_directory(real_es))
        self.assertFalse(verifier.is_football_trivia_directory(pod_en))
        self.assertFalse(verifier.is_football_trivia_directory(pod_es))

    def test_live_checks_flag_spotify_creators_soft_404_pages(self):
        soft_404_html = (
            "<html><head><title>Spotify for Creators - The easiest way to make a podcast</title>"
            "</head><body>Start your podcast</body></html>"
        )
        live_show_html = "<html><head><title>Active Show | Listen to the Podcast on Spotify</title></head></html>"
        self.assertTrue(
            verifier.is_spotify_creators_soft_404(
                "https://creators.spotify.com/pod/show/dead-show",
                "https://creators.spotify.com/pod/show/dead-show",
                soft_404_html,
            )
        )
        self.assertFalse(
            verifier.is_spotify_creators_soft_404(
                "https://podcasters.spotify.com/pod/show/live-show",
                "https://open.spotify.com/show/12345",
                live_show_html,
            )
        )

        en = [
            _make_valid_row(
                "Broken Pod Co",
                "host@brokenpod.example",
                fallback_url="https://creators.spotify.com/pod/show/dead-show",
            )
        ]
        es = [
            _make_valid_row(
                "Live Pod ES",
                "hola@livepod.example",
                fallback_url="https://podcasters.spotify.com/pod/show/live-show",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_resolve_mx(_domain: str, timeout: int = 8):
            return "ok", ["aspmx.l.google.com"]

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://creators.spotify.com/pod/show/dead-show":
                return 200, url, soft_404_html, None, {}
            if url == "https://podcasters.spotify.com/pod/show/live-show":
                return 200, "https://open.spotify.com/show/12345", live_show_html, None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(verifier, "resolve_mx_records", side_effect=fake_resolve_mx),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("Spotify for Creators soft-404 marketing page", joined)
        self.assertNotIn("live-show", joined)

    def test_scheduled_workflow_runs_live_checks_while_pr_ci_stays_offline(self):
        weekly_wf = (
            REPO_ROOT / ".github" / "workflows" / "weekly_outreach_discovery.yml"
        ).read_text(encoding="utf-8")
        self.assertIn("cron:", weekly_wf)
        self.assertIn("workflow_dispatch:", weekly_wf)
        self.assertIn("verify_outreach_leads.py --live --timeout 10 --json", weekly_wf)
        self.assertIn("/tmp/outreach_leads_live_report.json", weekly_wf)

        ci_wf = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        self.assertNotIn("verify_outreach_leads.py --live", ci_wf)

    def test_fetch_http_status_reads_and_closes_http_error_bodies(self):
        class TrackedBytesIO(io.BytesIO):
            def __init__(self, data: bytes):
                super().__init__(data)
                self.was_closed = False

            def close(self) -> None:
                self.was_closed = True
                super().close()

        fp_429 = TrackedBytesIO(b"<html>Cloudflare Ray ID: cf-ray-12345</html>")
        err_429 = urllib.error.HTTPError(
            "https://waf-target.example/contact",
            429,
            "Too Many Requests",
            hdrs={},
            fp=fp_429,
        )
        opener_429 = mock.MagicMock()
        opener_429.open.side_effect = [err_429]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=opener_429),
        ):
            status, final_url, body, err, headers = verifier.fetch_http_status(
                "https://waf-target.example/contact", max_bytes=24, retries=2
            )
        self.assertEqual(status, 429)
        self.assertEqual(final_url, "https://waf-target.example/contact")
        self.assertEqual(body, "<html>Cloudflare Ray ID:")
        self.assertEqual(err, "HTTP 429")
        self.assertEqual(headers, {})
        self.assertTrue(fp_429.was_closed)

        fp_503_retry = TrackedBytesIO(b"<html>Akamai temporary block</html>")
        fp_503_final = TrackedBytesIO(b"<html>Attention Required! Cloudflare</html>")
        err_503_retry = urllib.error.HTTPError(
            "https://waf-503.example/contact",
            503,
            "Service Unavailable",
            hdrs={},
            fp=fp_503_retry,
        )
        err_503_final = urllib.error.HTTPError(
            "https://waf-503.example/contact",
            503,
            "Service Unavailable",
            hdrs={},
            fp=fp_503_final,
        )
        opener_503 = mock.MagicMock()
        opener_503.open.side_effect = [err_503_retry, err_503_final]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=opener_503),
            mock.patch("time.sleep") as m_sleep,
        ):
            status, _final, body, err, _headers = verifier.fetch_http_status(
                "https://waf-503.example/contact", retries=1, backoff_seconds=0.05
            )
        self.assertEqual(status, 503)
        self.assertIn("Cloudflare", body)
        self.assertEqual(err, "HTTP 503")
        self.assertTrue(fp_503_retry.was_closed)
        self.assertTrue(fp_503_final.was_closed)
        m_sleep.assert_called_once_with(0.05)

    def test_is_waf_challenge_and_live_checks_classify_429_503_406_challenges(self):
        self.assertFalse(verifier.is_waf_challenge(403, ""))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"CF-Ray": "8a1b2c-LHR"}))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"CF-Mitigated": "challenge"}))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"Server": "cloudflare"}))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"X-Sucuri-ID": "12345"}))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"X-Akamai-Transformed": "9 - 0"}))
        self.assertTrue(verifier.is_waf_challenge(406, "", {"X-Varnish": "998877"}))
        self.assertTrue(verifier.is_waf_challenge(429, "Attention Required! Cloudflare"))
        self.assertTrue(verifier.is_waf_challenge(503, "Error cf-ray 8a1b2c"))
        self.assertTrue(verifier.is_waf_challenge(503, "Access Denied - Akamai"))
        self.assertTrue(verifier.is_waf_challenge(406, "<title>Client Challenge</title>"))
        self.assertTrue(verifier.is_waf_challenge(406, "Blocked by Cloudflare"))
        self.assertFalse(verifier.is_waf_challenge(406, "Not Acceptable"))
        self.assertFalse(verifier.is_waf_challenge(429, "Rate limit exceeded"))
        self.assertFalse(verifier.is_waf_challenge(503, "Scheduled maintenance"))
        self.assertFalse(verifier.is_waf_challenge(404, "Cloudflare 404", {"cf-ray": "abc"}))

        en = [
            _make_valid_row(
                "WAF 429 Co",
                "press@waf429.example",
                fallback_url="https://waf429.example/contact",
            ),
            _make_valid_row(
                "WAF 503 Co",
                "press@waf503.example",
                fallback_url="https://waf503.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "WAF 406 ES",
                "hola@waf406.example",
                fallback_url="https://waf406.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_urlopen(req, timeout=10):
            url = req.full_url
            if url == "https://waf429.example/contact":
                raise urllib.error.HTTPError(
                    url, 429, "Too Many Requests", {}, io.BytesIO(b"Cloudflare cf-ray challenge")
                )
            if url == "https://waf503.example/contact":
                raise urllib.error.HTTPError(
                    url, 503, "Service Unavailable", {}, io.BytesIO(b"Akamai bot challenge")
                )
            if url == "https://waf406.example/contacto":
                raise urllib.error.HTTPError(
                    url, 406, "Not Acceptable", {}, io.BytesIO(b"<html>Client Challenge</html>")
                )
            return FakeResponse("<html>OK</html>", status=200, url=url)

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_urlopen
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
            mock.patch("time.sleep"),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok, f"WAF 429/503/406 should warn, not fail: {report.errors}")
        joined_warnings = "\n".join(report.warnings)
        self.assertIn("HTTP 429: https://waf429.example/contact", joined_warnings)
        self.assertIn("HTTP 503: https://waf503.example/contact", joined_warnings)
        self.assertIn("HTTP 406: https://waf406.example/contacto", joined_warnings)

    def test_is_waf_challenge_and_live_checks_classify_aws_waf_405_vs_plain_405(self):
        self.assertTrue(verifier.is_waf_challenge(405, "", {"X-Amzn-Waf-Action": "captcha"}))
        self.assertTrue(verifier.is_waf_challenge(405, "", {"x-amzn-waf-action": "challenge"}))
        self.assertTrue(verifier.is_waf_challenge(403, "", {"X-Amzn-Waf-Action": "captcha"}))
        self.assertFalse(verifier.is_waf_challenge(405, ""))
        self.assertFalse(verifier.is_waf_challenge(405, "", {"X-Amzn-Waf-Action": "   "}))
        self.assertFalse(verifier.is_waf_challenge(405, "Cloudflare", {"CF-Ray": "8a1b2c-LHR"}))
        self.assertFalse(verifier.is_waf_challenge(404, "", {"X-Amzn-Waf-Action": "captcha"}))

        en = [
            _make_valid_row(
                "AWS WAF Challenge Co",
                "press@awswaf405.example",
                fallback_url="https://awswaf405.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "Xataka ES",
                "hola@xataka405.example",
                fallback_url="https://xataka405.example/contacto",
                is_spanish=True,
            ),
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_urlopen_waf(req, timeout=10):
            url = req.full_url
            if url == "https://awswaf405.example/contact":
                raise urllib.error.HTTPError(
                    url,
                    405,
                    "Method Not Allowed",
                    {"X-Amzn-Waf-Action": "challenge"},
                    io.BytesIO(b""),
                )
            if url == "https://xataka405.example/contacto":
                raise urllib.error.HTTPError(
                    url,
                    405,
                    "Method Not Allowed",
                    {"X-Amzn-Waf-Action": "captcha"},
                    io.BytesIO(b""),
                )
            return FakeResponse("<html>OK</html>", status=200, url=url)

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_urlopen_waf
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
            mock.patch("time.sleep"),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok, f"AWS WAF 405 should warn, not fail: {report.errors}")
        joined_warnings = "\n".join(report.warnings)
        self.assertIn(
            "[LIVE FALLBACK WAF] Fallback URL returned WAF/bot-protection HTTP 405: "
            "https://awswaf405.example/contact",
            joined_warnings,
        )
        self.assertIn(
            "[LIVE FALLBACK WAF] Fallback URL returned WAF/bot-protection HTTP 405: "
            "https://xataka405.example/contacto",
            joined_warnings,
        )

        # Plain HTTP 405 and HTTP 405 with only CF-Ray must still fail report.ok.
        en_fail = [
            _make_valid_row(
                "Plain 405 Co",
                "press@plain405.example",
                fallback_url="https://plain405.example/contact",
            ),
        ]
        es_fail = [
            _make_valid_row(
                "CF 405 ES",
                "hola@cf405.example",
                fallback_url="https://cf405.example/contacto",
                is_spanish=True,
            ),
        ]
        fail_report = verifier.validate_offline_rows(en_fail, es_fail, min_en=1, min_es=1)
        self.assertTrue(fail_report.ok)

        def fake_urlopen_plain_405(req, timeout=10):
            url = req.full_url
            if url == "https://plain405.example/contact":
                raise urllib.error.HTTPError(
                    url, 405, "Method Not Allowed", {}, io.BytesIO(b"Method Not Allowed")
                )
            if url == "https://cf405.example/contacto":
                raise urllib.error.HTTPError(
                    url,
                    405,
                    "Method Not Allowed",
                    {"CF-Ray": "8a1b2c-LHR"},
                    io.BytesIO(b"Method Not Allowed"),
                )
            return FakeResponse("<html>OK</html>", status=200, url=url)

        fake_opener_fail = mock.MagicMock()
        fake_opener_fail.open.side_effect = fake_urlopen_plain_405
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=fake_opener_fail),
            mock.patch("time.sleep"),
        ):
            verifier.run_live_checks(en_fail, es_fail, fail_report, max_workers=2)

        self.assertFalse(fail_report.ok)
        joined_errors = "\n".join(fail_report.errors)
        self.assertIn(
            "Fallback URL returned HTTP 405: https://plain405.example/contact", joined_errors
        )
        self.assertIn(
            "Fallback URL returned HTTP 405: https://cf405.example/contacto", joined_errors
        )
        self.assertNotIn("[LIVE FALLBACK WAF]", "\n".join(fail_report.warnings))

    def test_extract_emails_decodes_obfuscated_forms_and_blocks_email_com(self):
        self.assertEqual(
            verifier.extract_emails_from_html("<p>press&#64;realclub.com</p>"),
            {"press@realclub.com"},
        )
        self.assertEqual(
            verifier.extract_emails_from_html("<p>media&#x40;realclub.com</p>"),
            {"media@realclub.com"},
        )
        self.assertEqual(
            verifier.extract_emails_from_html("<p>desk\\u0040realclub.com</p>"),
            {"desk@realclub.com"},
        )
        self.assertEqual(
            verifier.extract_emails_from_html(
                '<a href="mailto:tips%40realclub.com?subject=Hello">Email us</a>'
            ),
            {"tips@realclub.com"},
        )
        self.assertEqual(
            verifier.extract_emails_from_html(
                "<p>Placeholder your@email.com and foo@sub.email.com; real: editor@realclub.com</p>"
            ),
            {"editor@realclub.com"},
        )

    def test_social_hosts_skip_email_scraping_and_detect_spotify_and_x_soft_404s(self):
        for url in (
            "https://x.com/thisisanfield",
            "https://twitter.com/footy",
            "https://mobile.twitter.com/footy",
            "https://www.youtube.com/@Tifo",
            "https://open.spotify.com/show/123",
            "https://creators.spotify.com/pod/show/abc",
            "https://podcasters.spotify.com/pod/show/abc",
            "https://soundcloud.com/armchair-football-quiz",
            "https://thefootballwriter.substack.com/about",
        ):
            with self.subTest(url=url):
                self.assertTrue(verifier.is_social_or_platform_url(url))

        for url in (
            "https://playfootball.games/contact",
            "https://notx.com/contact",
            "https://example.com/about",
        ):
            with self.subTest(url=url):
                self.assertFalse(verifier.is_social_or_platform_url(url))

        self.assertIsNotNone(
            verifier.detect_soft_404(
                "https://creators.spotify.com/pod/show/missing",
                "<html><title>Page not found</title><h1>We couldn\u2019t find that page</h1></html>",
            )
        )
        self.assertIsNotNone(
            verifier.detect_soft_404(
                "https://x.com/ghostaccount",
                "<html><span>This account doesn\u2019t exist</span></html>",
            )
        )
        self.assertIsNone(
            verifier.detect_soft_404(
                "https://open.spotify.com/show/valid",
                "<html><title>Valid Football Podcast</title></html>",
            )
        )

        en = [
            _make_valid_row(
                "Healthy X Co",
                "team@healthyx.example",
                fallback_url="https://x.com/healthyx",
            ),
            _make_valid_row(
                "Dead X Co",
                "team@deadx.example",
                fallback_url="https://x.com/deadx",
            ),
            _make_valid_row(
                "Broken YouTube Co",
                "team@brokenyt.example",
                fallback_url="https://www.youtube.com/@brokenyt",
            ),
        ]
        es = [
            _make_valid_row(
                "Healthy Spotify ES",
                "hola@healthyspotify.example",
                fallback_url="https://open.spotify.com/show/healthy",
                is_spanish=True,
            ),
            _make_valid_row(
                "Soft 404 Spotify ES",
                "hola@deadspotify.example",
                fallback_url="https://creators.spotify.com/pod/show/missing",
                is_spanish=True,
            ),
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://x.com/healthyx":
                return 200, url, "<html><body>Healthy X profile (no email)</body></html>", None, {}
            if url == "https://x.com/deadx":
                return 200, url, "<html><body>This account doesn't exist</body></html>", None, {}
            if url == "https://www.youtube.com/@brokenyt":
                return 404, url, "<html>Not Found</html>", "HTTP 404", {}
            if url == "https://open.spotify.com/show/healthy":
                return 200, url, "<html><body>Great podcast show</body></html>", None, {}
            if url == "https://creators.spotify.com/pod/show/missing":
                return 200, url, "<html><title>Page not found</title></html>", None, {}
            return 200, url, "<html>OK</html>", None, {}

        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertFalse(report.ok)
        joined_errors = "\n".join(report.errors)
        joined_warnings = "\n".join(report.warnings)
        self.assertIn("HTTP 200 soft-404", joined_errors)
        self.assertIn("https://x.com/deadx", joined_errors)
        self.assertIn("https://creators.spotify.com/pod/show/missing", joined_errors)
        self.assertIn(
            "Fallback URL returned HTTP 404: https://www.youtube.com/@brokenyt", joined_errors
        )
        self.assertNotIn("[LIVE FALLBACK EMAIL]", joined_warnings)

    def test_is_football_trivia_directory_excludes_podcasts(self):
        trivia_dir = {
            "Target Company": "PlayFootball.Games",
            "Category": "Football Trivia & Daily Football Game Directory",
        }
        en_podcast = {
            "Target Company": "Away Day Football Trivia",
            "Category": "Football Trivia & Quiz Podcast",
        }
        es_podcast = {
            "Target Company": "Historias de Fútbol (México)",
            "Category": "Podcast de Historia y Trivia de Fútbol (México / LatAm)",
        }
        company_podcast = {
            "Target Company": "Daily Football Quiz Podcast",
            "Category": "Football Trivia",
        }
        self.assertTrue(verifier.is_football_trivia_directory(trivia_dir))
        self.assertFalse(verifier.is_football_trivia_directory(en_podcast))
        self.assertFalse(verifier.is_football_trivia_directory(es_podcast))
        self.assertFalse(verifier.is_football_trivia_directory(company_podcast))

    def test_detect_soft_404_checks_generic_title_and_h1_without_body_false_positives(self):
        self.assertEqual(
            verifier.detect_soft_404(
                "https://onesoccer.ca/contact",
                "<html><head><title>ERROR 404 | OneSoccer</title></head><body>Oops</body></html>",
            ),
            "error 404",
        )
        self.assertEqual(
            verifier.detect_soft_404(
                "https://club.example/contacto",
                "<html><body><h1>Página no encontrada</h1></body></html>",
            ),
            "pagina no encontrada",
        )
        self.assertEqual(
            verifier.detect_soft_404(
                "https://club.example/about",
                "<html><body><h1><span>404</span> - Missing</h1></body></html>",
            ),
            "404",
        )
        self.assertEqual(
            verifier.detect_soft_404(
                "https://club.example/about",
                "<html><head><title>Page Not Found</title></head></html>",
            ),
            "page not found",
        )
        # Body text mentioning 404 outside <title>/<h1> must not trigger false soft-404s.
        self.assertIsNone(
            verifier.detect_soft_404(
                "https://club.example/article",
                "<html><head><title>Striker scores 404th career goal</title></head>"
                "<body><p>Error 404 is an HTTP status code, and page not found is common.</p></body></html>",
            )
        )

    def test_fetch_http_status_headers_header_waf_and_non_waf_403_error(self):
        class HeaderResponse(FakeResponse):
            def __init__(self, payload: str, status: int, url: str, headers: dict[str, str]):
                super().__init__(payload, status=status, url=url)
                self.headers = headers

        ok_resp = HeaderResponse(
            "<html>OK</html>", 200, "https://headers.example/contact", {"Server": "Nginx"}
        )
        ok_opener = mock.MagicMock()
        ok_opener.open.return_value = ok_resp
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=ok_opener),
        ):
            status, _final, _body, err, headers = verifier.fetch_http_status(
                "https://headers.example/contact"
            )
        self.assertEqual(status, 200)
        self.assertIsNone(err)
        self.assertEqual(headers, {"server": "Nginx"})

        en = [
            _make_valid_row(
                "Varnish 406 Co",
                "press@besoccer.example",
                fallback_url="https://besoccer.example/contact",
            ),
            _make_valid_row(
                "Non WAF 403 Co",
                "press@forbidden.example",
                fallback_url="https://forbidden.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "CF Header 403 ES",
                "hola@cfheader.example",
                fallback_url="https://cfheader.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_urlopen(req, timeout=10):
            url = req.full_url
            if url == "https://besoccer.example/contact":
                raise urllib.error.HTTPError(
                    url, 406, "Not Acceptable", {"X-Varnish": "123456"}, io.BytesIO(b"")
                )
            if url == "https://cfheader.example/contacto":
                raise urllib.error.HTTPError(
                    url, 403, "Forbidden", {"CF-Ray": "89abcdef-MAD"}, io.BytesIO(b"")
                )
            if url == "https://forbidden.example/contact":
                raise urllib.error.HTTPError(
                    url, 403, "Forbidden", {"Server": "Apache"}, io.BytesIO(b"Forbidden")
                )
            return FakeResponse("<html>OK</html>", status=200, url=url)

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_urlopen
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertFalse(report.ok)
        joined_errors = "\n".join(report.errors)
        joined_warnings = "\n".join(report.warnings)
        self.assertIn(
            "Fallback URL returned HTTP 403: https://forbidden.example/contact", joined_errors
        )
        self.assertNotIn("besoccer.example", joined_errors)
        self.assertNotIn("cfheader.example", joined_errors)
        self.assertIn("HTTP 406: https://besoccer.example/contact", joined_warnings)
        self.assertIn("HTTP 403: https://cfheader.example/contacto", joined_warnings)

    def test_apple_podcasts_tiktok_exclusions_and_parked_fallback_error(self):
        self.assertTrue(
            verifier.is_social_or_platform_url("https://podcasts.apple.com/us/podcast/foo/id123")
        )
        self.assertTrue(verifier.is_social_or_platform_url("https://www.tiktok.com/@footyclub"))
        self.assertTrue(verifier.is_social_or_platform_url("https://tiktok.com/@footyclub"))

        en = [
            _make_valid_row(
                "Apple Pod Co",
                "host@applepod.example",
                fallback_url="https://podcasts.apple.com/us/podcast/footy/id12345",
            ),
            _make_valid_row(
                "Parked Fallback Co",
                "team@parkedfb.example",
                fallback_url="https://parkedfb.example/contact",
            ),
        ]
        es = [
            _make_valid_row(
                "TikTok ES",
                "hola@tiktokes.example",
                fallback_url="https://www.tiktok.com/@futboles",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://parkedfb.example/contact":
                return 200, url, "<html><body>This domain is parked</body></html>", None, {}
            return 200, url, "<html><body>No email here</body></html>", None, {}

        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertFalse(report.ok)
        joined_errors = "\n".join(report.errors)
        joined_warnings = "\n".join(report.warnings)
        self.assertIn(
            "Fallback URL shows parked page signature 'this domain is parked'", joined_errors
        )
        self.assertNotIn("[LIVE FALLBACK EMAIL]", joined_warnings)

    def test_extract_emails_decodes_cfemail_and_structured_json_scripts_safely(self):
        def _encode_cfemail(email: str, key: int = 0x2A) -> str:
            return f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in email)

        cf_hex = _encode_cfemail("editor@cfclub.example")
        html = (
            f'<a href="/cdn-cgi/l/email-protection" data-cfemail="{cf_hex}">[email]</a>'
            '<span data-cfemail="abc">bad odd length</span>'
            '<span data-cfemail="2a">too short</span>'
            '<script type="application/ld+json">'
            '{"@context":"https://schema.org","@type":"Organization","email":"mailto:press@ldclub.example"}'
            "</script>"
            '<script type="application/ld+json">{invalid json</script>'
            '<script id="__NEXT_DATA__" type="application/json">'
            '{"props":{"pageProps":{"contact":{"email":"hello@nextclub.example"}}}}'
            "</script>"
            '<script id="__NEXT_DATA__">not-json</script>'
            '<script>window.__SENTRY__ = "abc@o123.ingest.sentry.io"; const x = "hidden@club.example";</script>'
        )
        extracted = verifier.extract_emails_from_html(html)
        self.assertEqual(
            extracted,
            {
                "editor@cfclub.example",
                "press@ldclub.example",
                "hello@nextclub.example",
            },
        )

    def test_live_fallback_confirms_cloudflare_href_email_without_warning(self):
        key = 0x2A
        cf_hex = f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in "editorial@footyblog.com")
        en = [
            _make_valid_row(
                "FootyBlog",
                "editorial@footyblog.com",
                fallback_url="https://footyblog.com/contact",
            )
        ]
        es = [
            _make_valid_row(
                "Futbol ES",
                "hola@futboles.example",
                fallback_url="https://futboles.example/contacto",
                is_spanish=True,
            )
        ]
        report = verifier.validate_offline_rows(en, es, min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if url == "https://footyblog.com/contact":
                return (
                    200,
                    url,
                    f'<html><body><a href="/cdn-cgi/l/email-protection#{cf_hex}">[email protected]</a></body></html>',
                    None,
                    {},
                )
            return (
                200,
                url,
                '<html><body><a href="mailto:hola@futboles.example">Contacto</a></body></html>',
                None,
                {},
            )

        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(en, es, report, max_workers=2)

        self.assertTrue(report.ok)
        joined_warnings = "\n".join(report.warnings)
        self.assertNotIn("[LIVE FALLBACK EMAIL]", joined_warnings)

    def test_extract_emails_reexports_and_parity_with_outreach_prospector(self):
        import outreach_domain_checks as odc
        import outreach_prospector

        self.assertIs(verifier.extract_emails_from_html, odc.extract_emails_from_html)
        self.assertIs(verifier.is_blocked_email_domain, odc.is_blocked_email_domain)
        self.assertIs(verifier.BLOCKED_EMAIL_DOMAIN_SUFFIXES, odc.BLOCKED_EMAIL_DOMAIN_SUFFIXES)

        key = 0x2A
        cf_hex = f"{key:02x}" + "".join(f"{ord(ch) ^ key:02x}" for ch in "cf@parityclub.football")
        html = (
            f'<span data-cfemail="{cf_hex}"></span>'
            '<script type="application/ld+json">{"email":"ld@parityclub.football"}</script>'
            '<script id="__NEXT_DATA__">{"email":"next@parityclub.football"}</script>'
            r"<p>uni\u0040parityclub.football and test@email.com</p>"
        )
        verifier_emails = verifier.extract_emails_from_html(html)
        prospector_emails = set(
            outreach_prospector.extract_contacts_from_html(html, "https://parityclub.football")[
                "emails"
            ]
        )
        self.assertEqual(verifier_emails, prospector_emails)
        self.assertEqual(
            verifier_emails,
            {
                "cf@parityclub.football",
                "ld@parityclub.football",
                "next@parityclub.football",
                "uni@parityclub.football",
            },
        )

    def test_expanded_contact_redirect_detection_nested_and_locale_roots(self):
        for orig, final in (
            ("https://example.com/contact", "https://example.com/"),
            ("https://example.com/en/about-us", "https://example.com/en/"),
            ("https://example.com/es/contacto/", "https://example.com/es"),
            ("https://example.com/info/redacci%C3%B3n", "https://example.com/es-es/"),
            ("https://example.com/quienes-somos", "https://example.com/"),
            ("https://example.com/editorial", "https://example.com/en-us"),
        ):
            with self.subTest(orig=orig, final=final):
                self.assertTrue(verifier.is_contact_redirect_to_homepage(orig, final))

        for orig, final in (
            ("https://example.com/es/contacto", "https://example.com/es/contacto/"),
            ("https://example.com/articles/match-report", "https://example.com/"),
            ("https://example.com/en/about-us", "https://example.com/en/company"),
        ):
            with self.subTest(orig=orig, final=final):
                self.assertFalse(verifier.is_contact_redirect_to_homepage(orig, final))

    def test_trivia_directory_offline_domain_filter_and_live_relevance_warning(self):
        unrelated_news = _make_valid_row(
            "Football Trivia Section",
            "editor@generalnews.example",
            fallback_url="https://generalnews.example/contact",
        )
        unrelated_news["Category"] = "Football Trivia Directory"
        social_only = _make_valid_row(
            "Football Trivia Hub",
            "owner@gmail.com",
            fallback_url="https://x.com/footballtrivia",
        )
        social_only["Category"] = "Football Trivia Directory"
        self.assertFalse(verifier.is_football_trivia_directory(unrelated_news))
        self.assertFalse(verifier.is_football_trivia_directory(social_only))

        relevant_row = _make_valid_row(
            "Daily Football Quiz Hub",
            "hello@footyquizhub.example",
            fallback_url="https://footyquizhub.example/contact",
        )
        relevant_row["Category"] = "Football Trivia & Daily Football Game Directory"
        off_topic_live = _make_valid_row(
            "Football Game Directory",
            "hello@footygamehub.example",
            fallback_url="https://footygamehub.example/contact",
        )
        off_topic_live["Category"] = "Football Trivia & Daily Football Game Directory"
        es_row = _make_valid_row(
            "Medio ES",
            "hola@medioes.example",
            fallback_url="https://medioes.example/contacto",
            is_spanish=True,
        )
        self.assertTrue(verifier.is_football_trivia_directory(relevant_row))
        self.assertTrue(verifier.is_football_trivia_directory(off_topic_live))

        report = verifier.validate_offline_rows(
            [relevant_row, off_topic_live], [es_row], min_en=1, min_es=1
        )
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768):
            if "footyquizhub.example" in url:
                return (
                    200,
                    url,
                    "<html><body>Play daily football trivia and quiz games! hello@footyquizhub.example</body></html>",
                    None,
                    {},
                )
            if "footygamehub.example" in url:
                return (
                    200,
                    url,
                    "<html><body>Welcome to our cooking recipes blog. hello@footygamehub.example</body></html>",
                    None,
                    {},
                )
            return 200, url, "<html><body>hola@medioes.example</body></html>", None, {}

        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(
                [relevant_row, off_topic_live], [es_row], report, max_workers=2
            )

        self.assertTrue(report.ok)
        joined_warnings = "\n".join(report.warnings)
        self.assertIn("[LIVE TRIVIA RELEVANCE]", joined_warnings)
        self.assertIn("Football Game Directory", joined_warnings)
        self.assertNotIn("Daily Football Quiz Hub", joined_warnings)

    def test_per_language_trivia_latam_fantasy_and_en_gaming_cap_quotas(self):
        # 2 EN generic gaming blogs + 0 ES trivia + 0 LatAm fantasy -> fails all new quotas
        gaming_1 = _make_valid_row("Wordle Blog One", "hello@wordleone.example")
        gaming_1["Category"] = "Daily Trivia & Wordle Blog"
        gaming_2 = _make_valid_row("Indie Puzzle Hub", "hello@indiepuzzle.example")
        gaming_2["Category"] = "Daily Games & Puzzle Media"
        es_spain = _make_valid_row("Medio España", "hola@medioespana.es", is_spanish=True)
        es_spain["Category"] = "Medio Deportivo (España)"

        fail_report = verifier.validate_offline_rows(
            [gaming_1, gaming_2],
            [es_spain],
            min_en=1,
            min_es=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=1,
            min_en_trivia_directories=1,
            min_es_trivia_directories=2,
            min_en_us_na=0,
            min_es_latam=0,
            min_es_latam_podcasts=0,
            min_es_latam_fantasy=2,
            max_en_generic_gaming_blogs=1,
            min_per_latam_country=0,
        )
        self.assertFalse(fail_report.ok)
        joined = "\n".join(fail_report.errors)
        self.assertIn("English football trivia or daily football game directories", joined)
        self.assertIn("Spanish football trivia or daily football game directories", joined)
        self.assertIn("English generic Wordle or gaming blogs", joined)
        self.assertIn("LatAm Spanish fantasy football targets", joined)

        # Balanced cohort meeting per-language trivia, LatAm fantasy, and EN gaming cap passes
        en_trivia = _make_valid_row("Footy Quiz Hub", "hello@footyquizhub.example")
        en_trivia["Category"] = "Football Trivia & Daily Football Game Directory"
        es_trivia_1 = _make_valid_row(
            "Juegos de Fútbol Uno",
            "hola@juegosfutboluno.example",
            fallback_url="https://juegosfutboluno.example/juegos/futbol",
            is_spanish=True,
        )
        es_trivia_1["Category"] = "Directorio de Juegos de Fútbol y Trivia"
        es_trivia_2 = _make_valid_row(
            "Trivia Fútbol Dos",
            "hola@triviafutboldos.example",
            fallback_url="https://triviafutboldos.example/futbol",
            is_spanish=True,
        )
        es_trivia_2["Category"] = "Directorio de Juegos de Fútbol y Trivia"
        latam_fantasy_1 = _make_valid_row(
            "Prode Argentina",
            "hola@prodearg.com.ar",
            fallback_url="https://prodearg.com.ar/contacto",
            is_spanish=True,
        )
        latam_fantasy_1["Category"] = "Comunidad Fantasy y Prode (Argentina / LatAm)"
        latam_fantasy_2 = _make_valid_row(
            "Fantasy Liga MX",
            "hola@fantasymx.com.mx",
            fallback_url="https://fantasymx.com.mx/contacto",
            is_spanish=True,
        )
        latam_fantasy_2["Category"] = "Plataforma Fantasy (México / LatAm)"

        pass_report = verifier.validate_offline_rows(
            [en_trivia, gaming_1],
            [es_trivia_1, es_trivia_2, latam_fantasy_1, latam_fantasy_2],
            min_en=1,
            min_es=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=2,
            min_en_trivia_directories=1,
            min_es_trivia_directories=2,
            min_en_us_na=0,
            min_es_latam=2,
            min_es_latam_podcasts=0,
            min_es_latam_fantasy=2,
            max_en_generic_gaming_blogs=1,
            min_per_latam_country=0,
        )
        self.assertTrue(pass_report.ok, f"Expected pass, got: {pass_report.errors}")
        self.assertEqual(pass_report.coverage["en_football_trivia_directories"], 1)
        self.assertEqual(pass_report.coverage["es_football_trivia_directories"], 2)
        self.assertEqual(pass_report.coverage["es_latam_fantasy_leads"], 2)
        self.assertEqual(pass_report.coverage["en_generic_gaming_blogs"], 1)

    def test_live_suppresses_bare_domain_http_when_mx_valid_and_podcast_or_contact_confirms(self):
        import datetime

        pod_row = _make_valid_row(
            "Futvox Pod",
            "trafico@futvox.example",
            fallback_url="https://podcasts.apple.com/mx/podcast/futvox/id1580441432",
            is_spanish=True,
        )
        media_row = _make_valid_row(
            "Diario Libero",
            "infolibero@glr.example",
            fallback_url="https://libero.example/contacto",
            is_spanish=True,
        )
        unconfirmed_row = _make_valid_row(
            "Broken Web Media",
            "desk@brokenweb.example",
            fallback_url="https://x.com/brokenweb",
        )
        report = verifier.validate_offline_rows(
            [unconfirmed_row], [pod_row, media_row], min_en=1, min_es=1
        )
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768, **kwargs):
            if url in (
                "https://futvox.example",
                "http://futvox.example",
                "https://glr.example",
                "http://glr.example",
                "https://brokenweb.example",
                "http://brokenweb.example",
            ):
                return None, url, "", "URLError: connection refused", {}
            if "itunes.apple.com/lookup" in url:
                return (
                    200,
                    url,
                    json.dumps({"results": [{"feedUrl": "https://feeds.example/futvox.xml"}]}),
                    None,
                    {},
                )
            if url == "https://feeds.example/futvox.xml":
                rss = (
                    "<rss xmlns:itunes='http://www.itunes.com/dtds/podcast-1.0.dtd'><channel>"
                    "<itunes:owner><itunes:email>trafico@futvox.example</itunes:email></itunes:owner>"
                    "<item><pubDate>Tue, 22 Dec 2026 12:00:00 GMT</pubDate></item>"
                    "</channel></rss>"
                )
                return 200, url, rss, None, {}
            if url == "https://libero.example/contacto":
                html = (
                    '<script type="application/ld+json">'
                    '{"contactPoint":[{"email":"infolibero@glr.example"}]}'
                    "</script>"
                )
                return 200, url, html, None, {}
            return 200, url, "<html><body>OK</body></html>", None, {}

        ref_now = datetime.datetime(2026, 12, 26, tzinfo=datetime.UTC)
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(
                [unconfirmed_row],
                [pod_row, media_row],
                report,
                max_workers=2,
                max_stale_days=180,
                now=ref_now,
            )

        self.assertTrue(report.ok, f"Unexpected errors: {report.errors}")
        joined_warnings = "\n".join(report.warnings)
        self.assertNotIn("futvox.example", joined_warnings)
        self.assertNotIn("glr.example", joined_warnings)
        self.assertIn(
            "[LIVE DOMAIN HTTP] Email domain web fetch failed for brokenweb.example",
            joined_warnings,
        )

    def test_live_rss_freshness_warns_on_stale_feeds_and_ignores_fresh_feeds(self):
        import datetime

        stale_row = _make_valid_row(
            "Dormant Blog",
            "info@dormantblog.example",
            fallback_url="https://dormantblog.example/contact",
        )
        fresh_row = _make_valid_row(
            "Active Blog",
            "info@activeblog.example",
            fallback_url="https://activeblog.example/contact",
            is_spanish=True,
        )
        report = verifier.validate_offline_rows([stale_row], [fresh_row], min_en=1, min_es=1)
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768, **kwargs):
            if url == "https://dormantblog.example":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>info@dormantblog.example</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://dormantblog.example/contact":
                return 200, url, "<html><body>info@dormantblog.example</body></html>", None, {}
            if url == "https://dormantblog.example/feed/":
                rss = "<rss><channel><item><pubDate>Mon, 23 May 2022 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://activeblog.example":
                html = (
                    '<html><head><link rel="alternate" type="application/atom+xml" '
                    'href="/atom.xml"></head><body>info@activeblog.example</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://activeblog.example/contact":
                return 200, url, "<html><body>info@activeblog.example</body></html>", None, {}
            if url == "https://activeblog.example/atom.xml":
                atom = (
                    '<feed xmlns="http://www.w3.org/2005/Atom">'
                    "<entry><updated>2026-12-20T10:00:00Z</updated></entry></feed>"
                )
                return 200, url, atom, None, {}
            return 200, url, "<html><body>OK</body></html>", None, {}

        ref_now = datetime.datetime(2026, 12, 26, tzinfo=datetime.UTC)
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(
                [stale_row],
                [fresh_row],
                report,
                max_workers=2,
                max_stale_days=180,
                now=ref_now,
            )

        self.assertTrue(
            report.ok, f"Stale feed must stay non-blocking warning, got: {report.errors}"
        )
        joined_warnings = "\n".join(report.warnings)
        self.assertIn("[LIVE FEED STALE]", joined_warnings)
        self.assertIn("Dormant Blog", joined_warnings)
        self.assertIn("2022-05-23", joined_warnings)
        self.assertNotIn("Active Blog", joined_warnings)

    def test_live_rss_freshness_prioritizes_publication_fallback_over_stale_email_domain(self):
        import datetime

        # Active publication hosted on its own domain, with parent network email domain having a stale feed
        active_partner = _make_valid_row(
            "Football Whispers Clone",
            "websites@parent-network.example",
            fallback_url="https://footballwhispers.example/about-us/",
        )
        # Dormant publication where both publication fallback feed and email domain feed are stale
        dormant_partner = _make_valid_row(
            "Dormant Partner",
            "hello@dormant-parent.example",
            fallback_url="https://dormantpub.example/contact-us/",
        )
        # Valid Spanish row with stale fallback feed but fresh email-domain feed (multi-feed freshness)
        multi_feed_es = _make_valid_row(
            "Multi Feed ES",
            "hola@multifeed.example",
            fallback_url="https://multifeed-old.example/contacto",
            is_spanish=True,
        )
        report = verifier.validate_offline_rows(
            [active_partner, dormant_partner], [multi_feed_es], min_en=1, min_es=1
        )
        self.assertTrue(report.ok)

        def fake_fetch_http(url: str, timeout: int = 10, max_bytes: int = 32768, **kwargs):
            if url == "https://parent-network.example":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>Parent Network</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://footballwhispers.example/about-us/":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>websites@parent-network.example</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://parent-network.example/feed/":
                rss = "<rss><channel><item><pubDate>Thu, 26 Jun 2025 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://footballwhispers.example/feed/":
                rss = "<rss><channel><item><pubDate>Sat, 26 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://dormant-parent.example":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>Dormant Parent</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://dormantpub.example/contact-us/":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>hello@dormant-parent.example</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://dormant-parent.example/feed/":
                rss = "<rss><channel><item><pubDate>Thu, 26 Jun 2025 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://dormantpub.example/feed/":
                rss = "<rss><channel><item><pubDate>Fri, 05 Jun 2026 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://multifeed-old.example/contacto":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>hola@multifeed.example</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://multifeed.example":
                html = (
                    '<html><head><link rel="alternate" type="application/rss+xml" '
                    'href="/feed/"></head><body>Multi Feed ES</body></html>'
                )
                return 200, url, html, None, {}
            if url == "https://multifeed-old.example/feed/":
                rss = "<rss><channel><item><pubDate>Mon, 01 Jan 2024 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            if url == "https://multifeed.example/feed/":
                rss = "<rss><channel><item><pubDate>Fri, 25 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>"
                return 200, url, rss, None, {}
            return 200, url, "<html><body>OK</body></html>", None, {}

        ref_now = datetime.datetime(2026, 12, 26, tzinfo=datetime.UTC)
        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch.object(verifier, "fetch_http_status", side_effect=fake_fetch_http),
        ):
            verifier.run_live_checks(
                [active_partner, dormant_partner],
                [multi_feed_es],
                report,
                max_workers=2,
                max_stale_days=180,
                now=ref_now,
            )

        self.assertTrue(report.ok, f"Unexpected errors: {report.errors}")
        stale_warnings = [w for w in report.warnings if w.startswith("[LIVE FEED STALE]")]
        self.assertEqual(
            len(stale_warnings),
            1,
            f"Expected exactly 1 stale feed warning (Dormant Partner only), got: {stale_warnings}",
        )
        self.assertIn("Dormant Partner", stale_warnings[0])
        self.assertIn("https://dormantpub.example/feed/", stale_warnings[0])
        self.assertIn("2026-06-05", stale_warnings[0])
        self.assertNotIn("Football Whispers Clone", "\n".join(stale_warnings))
        self.assertNotIn("Multi Feed ES", "\n".join(stale_warnings))


class TestVerifyOutreachLeadsSSRFProtection(unittest.TestCase):
    def test_fetch_http_status_rejects_unsafe_schemes_ip_literals_ports_and_credentials(self):
        unsafe_urls = (
            "file:///etc/passwd",
            "ftp://public.example/feed.xml",
            "http://127.0.0.1/secret",
            "http://127.0.0.1:8080/secret",
            "http://[::1]/secret",
            "http://169.254.169.254/latest/meta-data/",
            "https://user:pass@public.example/contact",
            "https://public.example:8443/contact",
            "http://localhost/admin",
            "http://metadata.internal/computeMetadata/v1/",
            "http://printer.local/status",
            "https://public.example/path\r\nX-Injected: 1",
        )
        for bad_url in unsafe_urls:
            with self.subTest(url=bad_url):
                with (
                    mock.patch("urllib.request.build_opener") as m_opener,
                    mock.patch("socket.getaddrinfo") as m_dns,
                    mock.patch("time.sleep") as m_sleep,
                ):
                    status, final_url, body, err, headers = verifier.fetch_http_status(
                        bad_url, retries=2, backoff_seconds=0.1
                    )
                self.assertIsNone(status)
                self.assertEqual(final_url, bad_url)
                self.assertEqual(body, "")
                self.assertIsNotNone(err)
                self.assertIn("Blocked", err)
                self.assertEqual(headers, {})
                m_opener.assert_not_called()
                m_dns.assert_not_called()
                m_sleep.assert_not_called()

    def test_fetch_http_status_rejects_private_loopback_mapped_ipv6_and_dns_failures(self):
        import socket

        blocked_ip_sets = (
            [("127.0.0.1",)],
            [("::1",)],
            [("10.0.0.5",)],
            [("192.168.1.10",)],
            [("169.254.169.254",)],
            [("::ffff:127.0.0.1",)],
            [("::ffff:169.254.169.254",)],
            [("93.184.216.34",), ("127.0.0.1",)],
        )
        for ip_tuples in blocked_ip_sets:
            addrinfo_rows = [
                (
                    socket.AF_INET6 if ":" in ip else socket.AF_INET,
                    socket.SOCK_STREAM,
                    6,
                    "",
                    (ip, 0),
                )
                for (ip,) in ip_tuples
            ]
            with self.subTest(ips=ip_tuples):
                with (
                    mock.patch("socket.getaddrinfo", return_value=addrinfo_rows),
                    mock.patch("urllib.request.build_opener") as m_build,
                    mock.patch("time.sleep") as m_sleep,
                ):
                    fake_opener = mock.MagicMock()
                    m_build.return_value = fake_opener
                    status, final_url, body, err, headers = verifier.fetch_http_status(
                        "https://evil-dns.example/contact", retries=2, backoff_seconds=0.1
                    )
                self.assertIsNone(status)
                self.assertEqual(final_url, "https://evil-dns.example/contact")
                self.assertEqual(body, "")
                self.assertIn("Blocked non-public or unresolvable host", err or "")
                self.assertEqual(headers, {})
                fake_opener.open.assert_not_called()
                m_sleep.assert_not_called()

        # DNS lookup failure must fail closed without retrying or opening connections,
        # returning a DNS lookup message rather than a private-IP SSRF block
        with (
            mock.patch("socket.getaddrinfo", side_effect=socket.gaierror("NXDOMAIN")),
            mock.patch("urllib.request.build_opener") as m_build,
            mock.patch("time.sleep") as m_sleep,
        ):
            fake_opener = mock.MagicMock()
            m_build.return_value = fake_opener
            status, _final, _body, err, _headers = verifier.fetch_http_status(
                "https://unresolvable.example/contact", retries=2, backoff_seconds=0.1
            )
        self.assertIsNone(status)
        self.assertIn("DNS lookup failed", err or "")
        self.assertNotIn("Blocked non-public", err or "")
        fake_opener.open.assert_not_called()
        m_sleep.assert_not_called()

    def test_fetch_http_status_blocks_unsafe_redirects_and_allows_public_cross_domain_redirects(
        self,
    ):
        import socket

        # 1. Redirects to loopback, metadata, file://, non-standard port, or private-DNS host must be blocked
        blocked_targets = (
            "http://127.0.0.1/redirect-canary",
            "http://[::1]/redirect-canary",
            "http://169.254.169.254/latest/meta-data/",
            "file:///etc/passwd",
            "https://public-next.example:8080/internal",
            "//127.0.0.1/protocol-relative",
        )
        for loc in blocked_targets:
            with self.subTest(location=loc):
                redir_err = urllib.error.HTTPError(
                    "https://lead.example/contact",
                    302,
                    "Found",
                    hdrs={"Location": loc},
                    fp=None,
                )
                fake_opener = mock.MagicMock()
                fake_opener.open.side_effect = [redir_err]
                with (
                    mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
                    mock.patch("urllib.request.build_opener", return_value=fake_opener),
                ):
                    status, final_url, body, err, headers = verifier.fetch_http_status(
                        "https://lead.example/contact"
                    )
                self.assertIsNone(status)
                self.assertEqual(final_url, "https://lead.example/contact")
                self.assertEqual(body, "")
                self.assertIn("Blocked unsafe redirect target", err or "")
                self.assertEqual(headers, {})
                self.assertEqual(fake_opener.open.call_count, 1)

        # 2. Redirect to a public FQDN whose DNS resolves to a private IP must be blocked before hop 2 opens
        redir_private_dns = urllib.error.HTTPError(
            "https://lead.example/contact",
            302,
            "Found",
            hdrs={"Location": "https://rebind.example/secret"},
            fp=None,
        )
        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = [redir_private_dns]

        def fake_getaddrinfo(host, port, type=0):
            ip = "93.184.216.34" if host == "lead.example" else "::ffff:127.0.0.1"
            family = socket.AF_INET6 if ":" in ip else socket.AF_INET
            return [(family, socket.SOCK_STREAM, 6, "", (ip, 0))]

        with (
            mock.patch("socket.getaddrinfo", side_effect=fake_getaddrinfo),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            status, final_url, _body, err, _headers = verifier.fetch_http_status(
                "https://lead.example/contact"
            )
        self.assertIsNone(status)
        self.assertEqual(final_url, "https://rebind.example/secret")
        self.assertIn("Blocked non-public or unresolvable host", err or "")
        self.assertEqual(fake_opener.open.call_count, 1)

        # 3. Redirect loop exceeding max_hops must be blocked
        loop_opener = mock.MagicMock()
        loop_opener.open.side_effect = lambda req, timeout=10: (_ for _ in ()).throw(
            urllib.error.HTTPError(
                req.full_url,
                302,
                "Found",
                hdrs={"Location": "/loop"},
                fp=None,
            )
        )
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=loop_opener),
        ):
            status, _final, _body, err, _headers = verifier.fetch_http_status(
                "https://loop.example/start", max_hops=3
            )
        self.assertIsNone(status)
        self.assertIn("exceeded max hops (3)", err or "")
        self.assertEqual(loop_opener.open.call_count, 4)

        # 4. Relative redirect followed by public cross-domain redirect must succeed
        hop1 = urllib.error.HTTPError(
            "https://oldbrand.example/",
            301,
            "Moved Permanently",
            hdrs={"Location": "/moved"},
            fp=None,
        )
        hop2 = urllib.error.HTTPError(
            "https://oldbrand.example/moved",
            302,
            "Found",
            hdrs={"Location": "https://newowner.example/home"},
            fp=None,
        )
        hop3 = FakeResponse(
            "<html>Welcome to NewOwner</html>",
            status=200,
            url="https://newowner.example/home",
        )
        ok_opener = mock.MagicMock()
        ok_opener.open.side_effect = [hop1, hop2, hop3]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=ok_opener),
        ):
            status, final_url, body, err, _headers = verifier.fetch_http_status(
                "https://oldbrand.example/"
            )
        self.assertEqual(status, 200)
        self.assertEqual(final_url, "https://newowner.example/home")
        self.assertIn("NewOwner", body)
        self.assertIsNone(err)
        self.assertTrue(verifier.is_cross_domain_redirect("oldbrand.example", final_url))
        self.assertEqual(ok_opener.open.call_count, 3)

    def test_extract_feed_urls_and_apple_podcast_feed_filter_untrusted_urls(self):
        html = (
            "<html><head>"
            '<link rel="alternate" type="application/rss+xml" href="http://127.0.0.1:9999/feed-canary.xml">'
            '<link rel="alternate" type="application/rss+xml" href="http://[::1]/feed.xml">'
            '<link rel="alternate" type="application/rss+xml" href="http://169.254.169.254/latest/meta-data/">'
            '<link rel="alternate" type="application/rss+xml" href="file:///etc/passwd">'
            '<link rel="alternate" type="application/rss+xml" href="https://user:pass@blog.example/feed.xml">'
            '<link rel="alternate" type="application/rss+xml" href="https://blog.example:8443/feed.xml">'
            '<link rel="alternate" type="application/rss+xml" href="http://localhost/feed.xml">'
            '<link rel="alternate" type="application/rss+xml" href="/feed/">'
            '<link rel="alternate" type="application/atom+xml" href="https://feeds.megaphone.fm/footy">'
            "</head></html>"
        )
        extracted = verifier.extract_feed_urls_from_html("https://blog.example/contact", html)
        self.assertEqual(
            extracted,
            [
                "https://blog.example/feed/",
                "https://feeds.megaphone.fm/footy",
            ],
        )

        # Unsafe iTunes feedUrl must be rejected before calling fetch_http_status for the RSS feed
        for bad_feed in (
            "file:///etc/passwd",
            "http://127.0.0.1/feed.xml",
            "http://169.254.169.254/latest/meta-data/",
            "https://feeds.example:8443/rss.xml",
        ):
            with self.subTest(feed_url=bad_feed):
                with mock.patch.object(
                    verifier,
                    "fetch_http_status",
                    return_value=(
                        200,
                        "https://itunes.apple.com/lookup?id=12345",
                        json.dumps({"results": [{"feedUrl": bad_feed}]}),
                        None,
                        {},
                    ),
                ) as m_fetch:
                    emails, latest_dt, feed_url = verifier.fetch_apple_podcast_feed_info("12345")
                self.assertEqual(emails, set())
                self.assertIsNone(latest_dt)
                self.assertIsNone(feed_url)
                self.assertEqual(m_fetch.call_count, 1)

    def test_local_loopback_canary_receives_zero_hits_during_live_checks(self):
        import http.server
        import threading

        canary_hits: list[str] = []

        class CanaryHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                canary_hits.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"CANARY HIT")

            def log_message(self, format, *args):
                return

        canary_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), CanaryHandler)
        canary_port = canary_server.server_address[1]
        canary_thread = threading.Thread(target=canary_server.serve_forever, daemon=True)
        canary_thread.start()

        try:
            # 1. Direct loopback fetch is blocked
            st, _fin, _body, err, _hdrs = verifier.fetch_http_status(
                f"http://127.0.0.1:{canary_port}/direct-canary", timeout=2, retries=0
            )
            self.assertIsNone(st)
            self.assertIn("Blocked", err or "")

            # 2. Lead HTML containing loopback RSS link + 302 redirect to loopback canary
            #    during run_live_checks triggers zero canary hits
            lead_row_en = _make_valid_row(
                "Canary Redirect Co",
                "editor@canarylead.example",
                fallback_url=f"http://127.0.0.1:{canary_port}/fallback-canary",
            )
            lead_row_es = _make_valid_row(
                "Canary Feed ES",
                "hola@canaryfeed.example",
                fallback_url="https://canaryfeed.example/contacto",
                is_spanish=True,
            )
            report = verifier.validate_offline_rows(
                [lead_row_en], [lead_row_es], min_en=1, min_es=1
            )

            def fake_opener_open(req, timeout=10):
                url = req.full_url
                if url == "https://canarylead.example":
                    raise urllib.error.HTTPError(
                        url,
                        302,
                        "Found",
                        hdrs={"Location": f"http://127.0.0.1:{canary_port}/redirect-canary"},
                        fp=None,
                    )
                if url == "https://canaryfeed.example/contacto":
                    html = (
                        '<html><head><link rel="alternate" type="application/rss+xml" '
                        f'href="http://127.0.0.1:{canary_port}/feed-canary.xml">'
                        "</head><body>hola@canaryfeed.example</body></html>"
                    )
                    return FakeResponse(html, status=200, url=url)
                return FakeResponse("<html>OK</html>", status=200, url=url)

            fake_opener = mock.MagicMock()
            fake_opener.open.side_effect = fake_opener_open

            with (
                mock.patch.object(
                    verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
                ),
                mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
                mock.patch("urllib.request.build_opener", return_value=fake_opener),
            ):
                verifier.run_live_checks(
                    [lead_row_en], [lead_row_es], report, timeout=2, max_workers=2
                )

            self.assertTrue(report.live_checked)
            self.assertEqual(canary_hits, [])
        finally:
            canary_server.shutdown()
            canary_server.server_close()

    def test_fetch_http_status_follows_default_port_redirects_and_rejects_bad_ports(self):
        # 1. Explicit :443 on https and :80 on http redirects succeed with default port stripped
        hop1 = urllib.error.HTTPError(
            "http://depor.pe/",
            301,
            "Moved Permanently",
            hdrs={"Location": "http://www.depor.pe:80/futbol"},
            fp=None,
        )
        hop2 = urllib.error.HTTPError(
            "http://www.depor.pe/futbol",
            301,
            "Moved Permanently",
            hdrs={"Location": "https://www.depor.pe:443/futbol/"},
            fp=None,
        )
        hop3 = FakeResponse(
            "<html>Depor OK</html>",
            status=200,
            url="https://www.depor.pe/futbol/",
        )
        ok_opener = mock.MagicMock()
        ok_opener.open.side_effect = [hop1, hop2, hop3]
        with (
            mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
            mock.patch("urllib.request.build_opener", return_value=ok_opener),
        ):
            status, final_url, body, err, _headers = verifier.fetch_http_status("http://depor.pe/")
        self.assertEqual(status, 200)
        self.assertEqual(final_url, "https://www.depor.pe/futbol/")
        self.assertIn("Depor OK", body)
        self.assertIsNone(err)
        requested_urls = [call.args[0].full_url for call in ok_opener.open.call_args_list]
        self.assertEqual(
            requested_urls,
            [
                "http://depor.pe/",
                "http://www.depor.pe/futbol",
                "https://www.depor.pe/futbol/",
            ],
        )

        # 2. Cross-scheme default ports, non-standard ports, empty ports, and IPv6 brackets remain blocked
        for bad_target in (
            "http://www.depor.pe:443/futbol",
            "https://www.depor.pe:80/futbol",
            "https://www.depor.pe:8443/futbol",
            "http://www.depor.pe:8080/futbol",
            "https://www.depor.pe:/futbol",
            "http://[::1]:80/secret",
        ):
            with self.subTest(location=bad_target):
                redir_err = urllib.error.HTTPError(
                    "https://depor.pe/",
                    302,
                    "Found",
                    hdrs={"Location": bad_target},
                    fp=None,
                )
                bad_opener = mock.MagicMock()
                bad_opener.open.side_effect = [redir_err]
                with (
                    mock.patch.object(verifier, "_resolves_to_public_ips", return_value=True),
                    mock.patch("urllib.request.build_opener", return_value=bad_opener),
                ):
                    st, _fin, _body, err_msg, _hdrs = verifier.fetch_http_status(
                        "https://depor.pe/"
                    )
                self.assertIsNone(st)
                self.assertIn("Blocked unsafe redirect target", err_msg or "")
                self.assertEqual(bad_opener.open.call_count, 1)

    def test_run_live_checks_suppresses_warnings_for_mail_only_mx_domain_with_live_fallback(self):
        import socket

        # 1. Mail-only domain (glr.pe: valid MX, no A/AAAA) + live fallback URL -> no [LIVE DOMAIN HTTP] warning
        mail_only_row = _make_valid_row(
            "Libero Peru",
            "infolibero@glr.pe",
            fallback_url="https://libero.pe/contacto",
            is_spanish=True,
        )
        # 2. Mail-only domain with valid MX but NO live fallback URL -> keeps warning
        no_fallback_row = _make_valid_row(
            "No Fallback Mail",
            "editor@mailonly-nofb.example",
            fallback_url="@mailonly_handle",
        )
        # 3. Private-IP DNS domain with valid MX + live fallback URL -> MUST still warn (SSRF not suppressed)
        private_ip_row = _make_valid_row(
            "Private DNS Co",
            "editor@private-ssrf.example",
            fallback_url="https://public-site.example/contact",
        )
        report = verifier.validate_offline_rows(
            [no_fallback_row, private_ip_row], [mail_only_row], min_en=1, min_es=1
        )

        def fake_getaddrinfo(host, port, type=0):
            if host in ("glr.pe", "mailonly-nofb.example"):
                raise socket.gaierror("No address associated with hostname")
            if host == "private-ssrf.example":
                return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

        def fake_open(req, timeout=10):
            return FakeResponse(
                "<html><body>JS-rendered contact page</body></html>", 200, req.full_url
            )

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_open

        with (
            mock.patch.object(
                verifier, "resolve_mx_records", return_value=("ok", ["aspmx.l.google.com"])
            ),
            mock.patch("socket.getaddrinfo", side_effect=fake_getaddrinfo),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            verifier.run_live_checks(
                [no_fallback_row, private_ip_row], [mail_only_row], report, timeout=2, max_workers=2
            )

        domain_http_warnings = [w for w in report.warnings if "[LIVE DOMAIN HTTP]" in w]
        self.assertFalse(
            any("glr.pe" in w for w in domain_http_warnings),
            f"Expected mail-only glr.pe with live fallback to suppress warning, got: {domain_http_warnings}",
        )
        self.assertTrue(
            any(
                "mailonly-nofb.example" in w and "DNS lookup failed" in w
                for w in domain_http_warnings
            ),
            f"Expected DNS lookup warning for mail-only domain without fallback, got: {domain_http_warnings}",
        )
        self.assertTrue(
            any(
                "private-ssrf.example" in w and "Blocked non-public" in w
                for w in domain_http_warnings
            ),
            f"Expected SSRF warning to remain for private-IP domain, got: {domain_http_warnings}",
        )

    def test_committed_csvs_include_pt_br_and_latam_awards_hub_coverage(self):
        report = verifier.verify_files()
        self.assertTrue(report.ok, f"Unexpected errors: {report.errors}")
        self.assertGreaterEqual(report.pt_count, verifier.MIN_PT_LEADS)
        self.assertGreaterEqual(report.coverage.get("es_copa_libertadores_hub_links", 0), 1)
        self.assertGreaterEqual(report.coverage.get("en_awards_hub_links", 0), 1)
        self.assertGreaterEqual(report.coverage.get("es_awards_hub_links", 0), 1)
        self.assertGreaterEqual(report.coverage.get("pt_hub_links", 0), 1)

    def test_pt_row_rejects_non_pt_playmaker_route(self):
        en = [_make_valid_row("Valid EN", "editor@validen.example")]
        es = [_make_valid_row("Valid ES", "hola@valides.example", is_spanish=True)]
        bad_pt = {
            "Status": "READY",
            "Target Company": "Portal BR",
            "Category": "Mídia Esportiva (Brasil)",
            "Recipient Email": "contato@portalbr.com.br",
            "Fallback Channel": "Site",
            "Fallback URL / Handle": "https://portalbr.com.br/contato",
            "Subject": "Parceria Playmaker",
            "Email Body": (
                "Confira: https://playmaker.best/leagues/brasileirao/"
                "?utm_source=portal_br&utm_medium=email&utm_campaign=partner_outreach_pt\n\n"
                f"{verifier.OUTREACH_OPTOUT_PT}"
            ),
        }
        report = verifier.validate_offline_rows(
            en, es, pt_rows=[bad_pt], min_en=1, min_es=1, min_pt=1
        )
        self.assertFalse(report.ok)
        self.assertTrue(any("must target a /pt/ route" in err for err in report.errors))

    def test_rejects_non_standard_utm_medium_on_new_leads(self):
        legacy = _make_valid_row("Legacy Media", "editor@legacymedia.example")
        legacy["Email Body"] = legacy["Email Body"].replace(
            "utm_medium=email", "utm_medium=outreach_email"
        )
        es = [_make_valid_row("Valid ES", "hola@valides.example", is_spanish=True)]
        report = verifier.validate_offline_rows([legacy], es, min_en=1, min_es=1)
        self.assertFalse(report.ok)
        self.assertTrue(
            any("utm_medium='outreach_email', expected 'email'" in err for err in report.errors),
            f"Expected utm_medium='email' validation error, got: {report.errors}",
        )

    def test_pt_contact_path_segments_and_soft_404_heading_detection(self):
        for seg in ("contato", "fale-conosco", "sobre", "redacao"):
            self.assertIn(seg, verifier.CONTACT_PATH_SEGMENTS)
            self.assertTrue(
                verifier.is_contact_redirect_to_homepage(
                    f"https://portalbr.com.br/{seg}/",
                    "https://portalbr.com.br/",
                ),
                f"Expected /{seg}/ -> homepage redirect to be detected",
            )

        soft_404_html = "<html><head><title>Página não encontrada | Portal BR</title></head><body></body></html>"
        self.assertEqual(
            verifier.detect_soft_404("https://portalbr.com.br/inexistente", soft_404_html),
            "pagina nao encontrada",
        )

    def test_pt_trivia_directory_and_live_page_signals(self):
        pt_trivia_row = {
            "Status": "READY",
            "Target Company": "Jogos 360 Futebol",
            "Category": "Diretório de Jogos Diários de Futebol (Brasil)",
            "Recipient Email": "contato@jogos360.com.br",
            "Fallback Channel": "Web Diretório",
            "Fallback URL / Handle": "https://www.jogos360.com.br/futebol/",
            "Subject": "Jogos diários de futebol",
            "Email Body": "",
        }
        self.assertTrue(verifier.is_football_trivia_directory(pt_trivia_row))
        self.assertTrue(
            verifier.has_football_trivia_page_signals(
                "<html><body><h1>Jogos de Futebol Online</h1><p>Desafios diários no navegador.</p></body></html>"
            )
        )

    def test_rejects_stale_pt_world_cup_2026_phrasing(self):
        en = [_make_valid_row("Valid EN", "editor@validen.example")]
        es = [_make_valid_row("Valid ES", "hola@valides.example", is_spanish=True)]
        for phrase in (
            "Rumo à Copa do Mundo 2026",
            "Antes da Copa do Mundo 2026",
            "Caminho para a Copa do Mundo 2026",
            "Especial Copa do Mundo 2026",
        ):
            with self.subTest(phrase=phrase):
                stale_pt = {
                    "Status": "READY",
                    "Target Company": "Portal BR",
                    "Category": "Mídia Esportiva (Brasil)",
                    "Recipient Email": "contato@portalbr.com.br",
                    "Fallback Channel": "Site",
                    "Fallback URL / Handle": "https://portalbr.com.br/contato",
                    "Subject": f"{phrase} no Portal BR",
                    "Email Body": (
                        "Confira: https://playmaker.best/pt/ligas/brasileirao/"
                        "?utm_source=portal_br&utm_medium=email&utm_campaign=partner_outreach_pt\n\n"
                        f"{verifier.OUTREACH_OPTOUT_PT}"
                    ),
                }
                report = verifier.validate_offline_rows(
                    en, es, pt_rows=[stale_pt], min_en=1, min_es=1, min_pt=1
                )
                self.assertFalse(report.ok)
                self.assertTrue(
                    any("stale pre-World Cup 2026 phrasing detected" in e for e in report.errors),
                    f"Expected stale PT WC2026 error for {phrase!r}, got: {report.errors}",
                )

    def test_pt_min_leads_hub_links_and_segment_quotas(self):
        self.assertEqual(verifier.MIN_PT_LEADS, 25)

        def _make_pt_row(
            company: str, category: str, email: str, fb: str, route: str
        ) -> dict[str, str]:
            slug = verifier.normalize_prospect_slug(company)
            url = (
                f"https://playmaker.best{route}"
                f"?utm_source={slug}&utm_medium=email&utm_campaign=partner_outreach_pt"
            )
            return {
                "Status": "READY",
                "Target Company": company,
                "Category": category,
                "Recipient Email": email,
                "Fallback Channel": "Web Contato",
                "Fallback URL / Handle": fb,
                "Subject": f"Desafios diários para {company}",
                "Email Body": f"Olá equipe,\n\nConfira {url}\n\n{verifier.OUTREACH_OPTOUT_PT}",
            }

        en = [_make_valid_row("Valid EN", "editor@validen.example")]
        es = [_make_valid_row("Valid ES", "hola@valides.example", is_spanish=True)]

        # Unbalanced PT cohort (BR news only, game URL only) fails all PT hub & segment quotas
        br_only = _make_pt_row(
            "Jornal BR",
            "Mídia Esportiva (Brasil)",
            "redacao@jornalbr.com.br",
            "https://jornalbr.com.br/contato/",
            "/pt/games/top_scorers.html",
        )
        fail_report = verifier.validate_offline_rows(
            en,
            es,
            pt_rows=[br_only],
            min_en=1,
            min_es=1,
            min_pt=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=0,
            min_en_us_na=0,
            min_es_latam=0,
            min_es_latam_podcasts=0,
            min_per_latam_country=0,
            min_pt_hubs=1,
            min_pt_portugal=1,
            min_pt_podcasts_or_creators=1,
            min_pt_fantasy=1,
            min_pt_trivia_directories=1,
        )
        self.assertFalse(fail_report.ok)
        joined = "\n".join(fail_report.errors)
        self.assertIn("Portuguese hub links", joined)
        self.assertIn("Portugal Portuguese leads", joined)
        self.assertIn("Portuguese football podcasts or creators", joined)
        self.assertIn("Portuguese Cartola or fantasy football leads", joined)
        self.assertIn("Portuguese football trivia or daily football game directories/hubs", joined)

        # Balanced PT cohort satisfies every PT hub & segment quota
        pt_balanced = [
            _make_pt_row(
                "Diário PT",
                "Mídia Esportiva (Portugal)",
                "redacao@diariopt.pt",
                "https://diariopt.pt/contactos",
                "/pt/selecoes/portugal/",
            ),
            _make_pt_row(
                "Cartola Dicas BR",
                "Fantasy & Cartola FC (Brasil)",
                "contato@cartoladicasbr.com.br",
                "https://cartoladicasbr.com.br/contato/",
                "/pt/ligas/brasileirao/",
            ),
            _make_pt_row(
                "Resenha FC Podcast",
                "Podcast & YouTube de Futebol (Brasil)",
                "contato@resenhafc.com.br",
                "https://www.youtube.com/@resenhafc",
                "/pt/games/player_chain.html",
            ),
            _make_pt_row(
                "Jogos Futebol Quiz",
                "Diretório de Jogos de Futebol (Brasil)",
                "contato@jogosfutebolquiz.com.br",
                "https://jogosfutebolquiz.com.br/futebol/",
                "/pt/games/passport_fc.html",
            ),
        ]
        pass_report = verifier.validate_offline_rows(
            en,
            es,
            pt_rows=pt_balanced,
            min_en=1,
            min_es=1,
            min_pt=1,
            enforce_coverage_quotas=True,
            min_trivia_directories=0,
            min_en_us_na=0,
            min_es_latam=0,
            min_es_latam_podcasts=0,
            min_per_latam_country=0,
            min_pt_hubs=1,
            min_pt_portugal=1,
            min_pt_podcasts_or_creators=1,
            min_pt_fantasy=1,
            min_pt_trivia_directories=1,
        )
        self.assertTrue(
            pass_report.ok, f"Expected balanced PT cohort to pass, got: {pass_report.errors}"
        )
        self.assertEqual(pass_report.coverage["pt_hub_links"], 2)
        self.assertEqual(pass_report.coverage["pt_portugal_leads"], 1)
        self.assertEqual(pass_report.coverage["pt_podcast_or_creator_leads"], 1)
        self.assertEqual(pass_report.coverage["pt_fantasy_leads"], 1)
        self.assertEqual(pass_report.coverage["pt_football_trivia_directories"], 1)


if __name__ == "__main__":
    unittest.main()
