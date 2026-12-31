"""Offline unit tests for SSRF-hardened RSS fetching and outreach discovery quality."""

from __future__ import annotations

import email.message
import io
import json
import pathlib
import socket
import sys
import unittest
import urllib.error
import urllib.parse
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import outreach_discovery  # noqa: E402
import outreach_prospector  # noqa: E402


def _make_fake_response(body: bytes, content_type: str):
    headers = email.message.Message()
    headers["Content-Type"] = content_type
    stream = io.BytesIO(body)

    class _Resp:
        status = 200

        def __init__(self):
            self.headers = headers

        def read(self, amt=-1):
            return stream.read(amt)

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

    return _Resp()


def _make_redirect_error(url: str, code: int, location: str) -> urllib.error.HTTPError:
    headers = email.message.Message()
    headers["Location"] = location
    return urllib.error.HTTPError(url, code, "Redirect", headers, io.BytesIO(b""))


class TestOutreachDiscoveryHardening(unittest.TestCase):
    def test_fetch_url_allowed_content_types_default_and_rss_xml(self):
        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        rss_bytes = (
            b'<?xml version="1.0"?><rss><channel><link>https://footy.example</link></channel></rss>'
        )

        # Default allowed_content_types rejects application/rss+xml
        fake_opener = mock.MagicMock()
        fake_opener.open.return_value = _make_fake_response(
            rss_bytes, "application/rss+xml; charset=utf-8"
        )
        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            body, base_url = outreach_prospector.fetch_url("https://feeds.example.com/show.xml")
            self.assertIsNone(body)
            self.assertEqual(base_url, "https://feeds.example.com")

        # RSS_ALLOWED_CONTENT_TYPES accepts RSS/Atom/XML MIME types
        for mime in (
            "application/rss+xml; charset=utf-8",
            "application/atom+xml",
            "application/xml",
            "text/xml; charset=UTF-8",
            "text/plain",
        ):
            with self.subTest(mime=mime):
                opener = mock.MagicMock()
                opener.open.return_value = _make_fake_response(rss_bytes, mime)
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=opener),
                ):
                    body, base_url = outreach_prospector.fetch_url(
                        "https://feeds.example.com/show.xml",
                        allowed_content_types=outreach_discovery.RSS_ALLOWED_CONTENT_TYPES,
                    )
                    self.assertEqual(body, rss_bytes.decode("utf-8"))
                    self.assertEqual(base_url, "https://feeds.example.com")

        # RSS_ALLOWED_CONTENT_TYPES rejects binary/HTML content types
        for rejected_mime in ("text/html; charset=utf-8", "application/octet-stream", "image/png"):
            with self.subTest(rejected_mime=rejected_mime):
                opener = mock.MagicMock()
                opener.open.return_value = _make_fake_response(b"<html></html>", rejected_mime)
                with (
                    mock.patch("socket.getaddrinfo", return_value=public_addr),
                    mock.patch("urllib.request.build_opener", return_value=opener),
                ):
                    body, _ = outreach_prospector.fetch_url(
                        "https://feeds.example.com/show.xml",
                        allowed_content_types=outreach_discovery.RSS_ALLOWED_CONTENT_TYPES,
                    )
                    self.assertIsNone(body)

    def test_http_get_text_rejects_non_allowlisted_third_party_urls(self):
        disallowed_urls = [
            "file:///etc/passwd",
            "http://169.254.169.254/latest/meta-data/",
            "https://evil.example/rss.xml",
            "http://itunes.apple.com/search?term=football",
            "https://user:pass@itunes.apple.com/search?term=football",
            "https://itunes.apple.com/other-path",
        ]
        with mock.patch("urllib.request.urlopen") as mock_urlopen:
            for url in disallowed_urls:
                with self.subTest(url=url):
                    self.assertIsNone(outreach_discovery._http_get_text(url))
            mock_urlopen.assert_not_called()

    def test_discover_itunes_routes_feed_urls_through_fetch_url_and_blocks_ssrf(self):
        itunes_payload = {
            "results": [
                {
                    "collectionName": "File Scheme Attack",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id1",
                    "feedUrl": "file:///etc/passwd",
                },
                {
                    "collectionName": "Private IP Feed",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id2",
                    "feedUrl": "https://private-feed.example/rss.xml",
                },
                {
                    "collectionName": "Cross Host Redirect Feed",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id3",
                    "feedUrl": "https://redirect-feed.example/rss.xml",
                },
                {
                    "collectionName": "Legit Football Podcast",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id4",
                    "feedUrl": "https://feeds.buzzsprout.com/99999.rss",
                },
            ]
        }

        http_get_calls: list[str] = []

        def fake_http_get(url, **_kwargs):
            http_get_calls.append(url)
            if url.startswith(outreach_discovery.ITUNES_SEARCH_URL):
                return json.dumps(itunes_payload)
            raise AssertionError(f"http_get must never be called for untrusted feedUrl: {url}")

        def fake_getaddrinfo(host, *_args, **_kwargs):
            if host == "private-feed.example":
                return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 0))]
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

        opened_urls: list[str] = []
        valid_rss = (
            b'<?xml version="1.0"?><rss><channel>'
            b"<title>Legit Football Podcast</title>"
            b"<link>https://www.legitfootypod.com/</link>"
            b"</channel></rss>"
        )

        def fake_open(req, timeout=8):
            opened_urls.append(req.full_url)
            if req.full_url == "https://redirect-feed.example/rss.xml":
                raise _make_redirect_error(
                    req.full_url, 302, "http://169.254.169.254/latest/meta-data/"
                )
            if req.full_url == "https://feeds.buzzsprout.com/99999.rss":
                return _make_fake_response(valid_rss, "application/rss+xml; charset=utf-8")
            raise AssertionError(f"Unexpected URL opened: {req.full_url}")

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_open

        with (
            mock.patch("socket.getaddrinfo", side_effect=fake_getaddrinfo),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            results = outreach_discovery.discover_itunes_podcast_domains(
                "en",
                outreach_prospector.validate_and_normalize_domain,
                fetch_url_fn=outreach_prospector.fetch_url,
                limit=5,
                http_get=fake_http_get,
            )

        self.assertEqual([r["domain"] for r in results], ["legitfootypod.com"])
        self.assertTrue(
            all(u.startswith(outreach_discovery.ITUNES_SEARCH_URL) for u in http_get_calls)
        )
        # file:// and private-feed.example were never opened; redirect target was never opened
        self.assertNotIn("file:///etc/passwd", opened_urls)
        self.assertNotIn("https://private-feed.example/rss.xml", opened_urls)
        self.assertNotIn("http://169.254.169.254/latest/meta-data/", opened_urls)
        self.assertIn("https://feeds.buzzsprout.com/99999.rss", opened_urls)

    def test_discover_itunes_skips_rss_fetch_when_fetch_url_fn_is_none(self):
        itunes_payload = {
            "results": [
                {
                    "collectionName": "RSS Only Show",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id1",
                    "feedUrl": "https://feeds.buzzsprout.com/11111.rss",
                }
            ]
        }
        http_get_calls: list[str] = []

        def fake_http_get(url, **_kwargs):
            http_get_calls.append(url)
            return json.dumps(itunes_payload)

        results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            outreach_prospector.validate_and_normalize_domain,
            fetch_url_fn=None,
            limit=5,
            http_get=fake_http_get,
        )
        self.assertEqual(results, [])
        self.assertTrue(
            all(u.startswith(outreach_discovery.ITUNES_SEARCH_URL) for u in http_get_calls)
        )

    def test_parse_itunes_never_emits_feed_url_host_directly_and_uses_rss_link(self):
        payload = {
            "results": [
                {
                    "collectionName": "Unknown CDN Feed Without RSS Fetcher",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id10",
                    "feedUrl": "https://feeds.unlisted-podcast-cdn.example/show.xml",
                },
                {
                    "collectionName": "Podcast With Publisher Link In RSS",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id11",
                    "feedUrl": "https://api.podcache.net/shows/abc/rss",
                },
                {
                    "collectionName": "Podcast Whose RSS Link Is Excluded CDN",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id12",
                    "feedUrl": "https://rss.art19.com/football-weekly",
                },
            ]
        }

        def fake_rss_fetcher(feed_url: str) -> str | None:
            if feed_url == "https://feeds.unlisted-podcast-cdn.example/show.xml":
                return None
            if feed_url == "https://api.podcache.net/shows/abc/rss":
                return (
                    '<?xml version="1.0"?><rss><channel>'
                    "<link>https://www.spanishfutbolclub.es/</link>"
                    "</channel></rss>"
                )
            if feed_url == "https://rss.art19.com/football-weekly":
                return (
                    '<?xml version="1.0"?><rss><channel>'
                    "<link>https://www.omnycontent.com/shows/football</link>"
                    "</channel></rss>"
                )
            return None

        candidates = outreach_discovery.parse_itunes_podcast_payload(
            payload,
            outreach_prospector.validate_and_normalize_domain,
            rss_fetcher=fake_rss_fetcher,
        )
        self.assertEqual([c["domain"] for c in candidates], ["spanishfutbolclub.es"])

    def test_excluded_discovery_domains_blocks_podcast_rss_api_and_cdn_hosts(self):
        blocked_hosts = [
            "feeds.acast.com",
            "rss.art19.com",
            "api.podcache.net",
            "www.omnycontent.com",
            "feeds.megaphone.fm",
            "feeds.simplecast.com",
            "media.rss.com",
            "cdn.fastly.net",
            "d3ctxlq1ktw2nl.cloudfront.net",
            "storage.googleapis.com",
            "feeds.captivate.fm",
            "feeds.transistor.fm",
            "chrt.fm.podtrac.com",
            "feeds.podigee.io",
            "feeds.fireside.fm",
        ]
        for host in blocked_hosts:
            with self.subTest(host=host):
                self.assertTrue(outreach_discovery.is_excluded_discovery_domain(host))

        # Legitimate football publishers remain allowed
        for allowed in ("thesefootballtimes.co", "panenka.org", "breakingthelines.com"):
            with self.subTest(allowed=allowed):
                self.assertFalse(outreach_discovery.is_excluded_discovery_domain(allowed))

    def test_discover_wikidata_requires_language_triple_without_optional(self):
        captured_queries: dict[str, str] = {}

        def fake_http_get(url, **_kwargs):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            sparql = qs["query"][0]
            if "wd:Q1860" in sparql:
                captured_queries["en"] = sparql
                return json.dumps(
                    {
                        "results": {
                            "bindings": [
                                {
                                    "itemLabel": {"value": "English Football Mag"},
                                    "website": {"value": "https://englishfootballmag.co.uk"},
                                }
                            ]
                        }
                    }
                )
            if "wd:Q1321" in sparql:
                captured_queries["es"] = sparql
                return json.dumps(
                    {
                        "results": {
                            "bindings": [
                                {
                                    "itemLabel": {"value": "Revista Futbol"},
                                    "website": {"value": "https://revistafutbol.es"},
                                }
                            ]
                        }
                    }
                )
            return json.dumps({"results": {"bindings": []}})

        en_results = outreach_discovery.discover_wikidata_football_domains(
            "en",
            outreach_prospector.validate_and_normalize_domain,
            limit=10,
            http_get=fake_http_get,
        )
        es_results = outreach_discovery.discover_wikidata_football_domains(
            "es",
            outreach_prospector.validate_and_normalize_domain,
            limit=10,
            http_get=fake_http_get,
        )

        self.assertIn("?item wdt:P407 wd:Q1860 .", captured_queries["en"])
        self.assertNotIn("OPTIONAL", captured_queries["en"])
        self.assertIn("?item wdt:P407 wd:Q1321 .", captured_queries["es"])
        self.assertNotIn("OPTIONAL", captured_queries["es"])
        self.assertEqual([r["domain"] for r in en_results], ["englishfootballmag.co.uk"])
        self.assertEqual([r["domain"] for r in es_results], ["revistafutbol.es"])

    def test_empty_html_rejected_in_relevance_scoring_scan_and_pipeline(self):
        # 1. score_football_relevance rejects empty/None HTML despite football keywords in hostname
        for empty_html in ("", "   \n\t ", None):
            with self.subTest(empty_html=empty_html):
                res = outreach_discovery.score_football_relevance(
                    "premier-league-football-trivia.example",
                    "Premier League Football Quiz",
                    empty_html,  # type: ignore[arg-type]
                    language="en",
                )
                self.assertEqual(res["score"], 0)
                self.assertEqual(res["matched_terms"], [])
                self.assertFalse(res["is_relevant"])

        # 2. scan_prospect_domain marks unreachable domains and skips subpath crawling
        with mock.patch.object(
            outreach_prospector,
            "fetch_url",
            return_value=(None, "https://dead-football-site.example"),
        ) as mock_fetch:
            scan_res = outreach_prospector.scan_prospect_domain(
                "dead-football-site.example", language="en", source="itunes_podcasts"
            )

        self.assertFalse(scan_res["reachable"])
        self.assertFalse(scan_res["is_relevant"])
        self.assertEqual(scan_res["relevance_score"], 0)
        self.assertFalse(scan_res["mx_verified"])
        # Only root URL fetched; no wasted subpath requests
        mock_fetch.assert_called_once_with("https://dead-football-site.example")

        # 3. run_discovery_pipeline rejects unreachable candidates and tracks rejected_unreachable
        def fake_discover(_lang, _norm, _fetch, **_kwargs):
            return [
                {
                    "domain": "dead-football-site.example",
                    "language": "en",
                    "source": "itunes_podcasts",
                },
                {
                    "domain": "live-football-site.example",
                    "language": "en",
                    "source": "wikidata_sparql",
                },
            ]

        def fake_fetch_url(url, **_kwargs):
            if url == "https://dead-football-site.example":
                return None, url
            if url == "https://live-football-site.example":
                return (
                    "<html><head><title>Live Football Trivia</title></head>"
                    "<body>Premier League soccer quiz: partners@live-football-site.example</body></html>",
                    url,
                )
            return None, url

        with (
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "fetch_url", side_effect=fake_fetch_url),
            mock.patch.object(outreach_prospector, "_check_email_domain_mx", return_value=True),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en",),
                max_prospects=5,
                dry_run=True,
            )

        self.assertEqual(summary["rejected_unreachable"], 1)
        self.assertEqual(summary["accepted"], 1)
        self.assertEqual(
            [p["domain"] for p in summary["prospects"]], ["live-football-site.example"]
        )

    def test_discover_candidate_domains_dedupes_before_budget_and_prioritizes_dynamic_sources(self):
        call_order: list[str] = []
        captured_dedupe: dict[str, set[str]] = {}
        captured_weeks: dict[str, int | None] = {}

        def fake_itunes(
            lang,
            _norm,
            *,
            fetch_url_fn=None,
            limit=20,
            http_get=None,
            dedupe_domains=None,
            rotation_week=None,
        ):
            call_order.append("itunes")
            captured_dedupe["itunes"] = set(dedupe_domains or ())
            captured_weeks["itunes"] = rotation_week
            self.assertIsNotNone(fetch_url_fn)
            return [
                {"domain": "known-itunes.example", "language": lang, "source": "itunes_podcasts"},
                {"domain": "fresh-itunes-1.example", "language": lang, "source": "itunes_podcasts"},
                {"domain": "fresh-itunes-2.example", "language": lang, "source": "itunes_podcasts"},
            ]

        def fake_wikidata(
            lang, _norm, *, limit=20, http_get=None, dedupe_domains=None, rotation_week=None
        ):
            call_order.append("wikidata")
            captured_dedupe["wikidata"] = set(dedupe_domains or ())
            captured_weeks["wikidata"] = rotation_week
            return [
                {"domain": "known-wiki.example", "language": lang, "source": "wikidata_sparql"},
                {"domain": "fresh-wiki-1.example", "language": lang, "source": "wikidata_sparql"},
            ]

        def fake_outbound(
            _seeds, lang, _norm, _fetch, *, limit=15, dedupe_domains=None, rotation_week=None
        ):
            call_order.append("outbound")
            captured_dedupe["outbound"] = set(dedupe_domains or ())
            captured_weeks["outbound"] = rotation_week
            return [
                {"domain": "fresh-outbound-1.example", "language": lang, "source": "outbound:seed"},
            ]

        def fake_curated(lang, _norm):
            call_order.append("curated")
            return [
                {
                    "domain": "known-curated.example",
                    "language": lang,
                    "source": "curated_directory",
                },
                {
                    "domain": "curated-backfill-1.example",
                    "language": lang,
                    "source": "curated_directory",
                },
                {
                    "domain": "curated-backfill-2.example",
                    "language": lang,
                    "source": "curated_directory",
                },
            ]

        known_set = {
            "known-itunes.example",
            "known-wiki.example",
            "known-curated.example",
        }
        with (
            mock.patch.object(
                outreach_discovery, "discover_itunes_podcast_domains", side_effect=fake_itunes
            ),
            mock.patch.object(
                outreach_discovery, "discover_wikidata_football_domains", side_effect=fake_wikidata
            ),
            mock.patch.object(
                outreach_discovery, "discover_outbound_links", side_effect=fake_outbound
            ),
            mock.patch.object(
                outreach_discovery, "get_curated_directory_seeds", side_effect=fake_curated
            ),
        ):
            candidates = outreach_discovery.discover_candidate_domains(
                "en",
                outreach_prospector.validate_and_normalize_domain,
                outreach_prospector.fetch_url,
                max_candidates=5,
                verified_seed_domains=["seed.example"],
                dedupe_domains=known_set,
                rotation_week=7,
            )

        # Dynamic sources ran first, then curated backfilled the 5th slot
        self.assertEqual(call_order, ["itunes", "wikidata", "outbound", "curated"])
        self.assertEqual(
            captured_dedupe, {"itunes": known_set, "wikidata": known_set, "outbound": known_set}
        )
        self.assertEqual(captured_weeks, {"itunes": 7, "wikidata": 7, "outbound": 7})
        self.assertEqual(
            [c["domain"] for c in candidates],
            [
                "fresh-itunes-1.example",
                "fresh-itunes-2.example",
                "fresh-wiki-1.example",
                "fresh-outbound-1.example",
                "curated-backfill-1.example",
            ],
        )

    def test_discover_itunes_queries_multi_country_storefronts_and_caps_per_country(self):
        requested_countries: dict[str, set[str]] = {"en": set(), "es": set()}

        def fake_http_get(url, **_kwargs):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            country = qs["country"][0]
            term = qs["term"][0]
            lang = "es" if country in ("AR", "MX", "CO", "PE", "CL", "ES") else "en"
            requested_countries[lang].add(country)
            slug = f"{country.lower()}-{abs(hash((country, term))) % 10000}"
            return json.dumps(
                {
                    "results": [
                        {
                            "collectionName": f"{country} {term} Show",
                            "collectionViewUrl": f"https://{slug}.example/show",
                        }
                    ]
                }
            )

        en_results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            outreach_prospector.validate_and_normalize_domain,
            limit=6,
            http_get=fake_http_get,
        )
        es_results = outreach_discovery.discover_itunes_podcast_domains(
            "es",
            outreach_prospector.validate_and_normalize_domain,
            limit=12,
            http_get=fake_http_get,
        )

        self.assertEqual(requested_countries["en"], {"US", "CA", "GB"})
        self.assertEqual(requested_countries["es"], {"AR", "MX", "CO", "PE", "CL", "ES"})
        self.assertEqual({r["region"] for r in en_results}, {"US", "CA", "GB"})
        self.assertEqual({r["region"] for r in es_results}, {"AR", "MX", "CO", "PE", "CL", "ES"})
        self.assertTrue(all(r.get("category_bucket") for r in en_results + es_results))

    def test_curated_directory_seeds_cover_trivia_us_na_and_latam_markets(self):
        en_seeds = outreach_discovery.get_curated_directory_seeds(
            "en", outreach_prospector.validate_and_normalize_domain
        )
        es_seeds = outreach_discovery.get_curated_directory_seeds(
            "es", outreach_prospector.validate_and_normalize_domain
        )

        en_buckets = {s["category_bucket"] for s in en_seeds}
        en_regions = {s["region"] for s in en_seeds}
        self.assertIn("football_trivia", en_buckets)
        self.assertIn("us_na_media", en_buckets)
        self.assertTrue({"US", "CA", "GB"}.issubset(en_regions))

        es_buckets = {s["category_bucket"] for s in es_seeds}
        es_regions = {s["region"] for s in es_seeds}
        self.assertIn("football_trivia", es_buckets)
        self.assertIn("latam_media", es_buckets)
        self.assertIn("latam_podcast", es_buckets)
        self.assertTrue({"AR", "MX", "CO", "PE", "CL", "ES"}.issubset(es_regions))

    def test_discover_candidate_domains_enforces_regional_and_category_quotas(self):
        # Simulate an iTunes/Wikidata pool heavily skewed toward Spain (8 ES domains)
        # while curated/other sources supply LatAm & trivia candidates.
        skewed_es_pool = [
            {
                "domain": f"spain-outlet-{i}.es",
                "language": "es",
                "source": "itunes_podcasts",
                "region": "ES",
                "category_bucket": "football_media",
            }
            for i in range(8)
        ]
        latam_and_trivia_pool = [
            {
                "domain": "futbol-trivia-hub.com",
                "language": "es",
                "source": "curated_directory",
                "region": "LATAM",
                "category_bucket": "football_trivia",
            },
            {
                "domain": "arg-pod.com.ar",
                "language": "es",
                "source": "itunes_podcasts",
                "region": "AR",
                "category_bucket": "latam_podcast",
            },
            {
                "domain": "mx-pod.com.mx",
                "language": "es",
                "source": "itunes_podcasts",
                "region": "MX",
                "category_bucket": "latam_podcast",
            },
            {
                "domain": "co-media.com.co",
                "language": "es",
                "source": "curated_directory",
                "region": "CO",
                "category_bucket": "latam_media",
            },
            {
                "domain": "pe-media.pe",
                "language": "es",
                "source": "curated_directory",
                "region": "PE",
                "category_bucket": "latam_media",
            },
            {
                "domain": "cl-media.cl",
                "language": "es",
                "source": "curated_directory",
                "region": "CL",
                "category_bucket": "latam_media",
            },
        ]

        quota_summary: dict[str, object] = {}
        with (
            mock.patch.object(
                outreach_discovery, "discover_itunes_podcast_domains", return_value=skewed_es_pool
            ),
            mock.patch.object(
                outreach_discovery,
                "get_curated_directory_seeds",
                return_value=latam_and_trivia_pool,
            ),
        ):
            selected = outreach_discovery.discover_candidate_domains(
                "es",
                outreach_prospector.validate_and_normalize_domain,
                outreach_prospector.fetch_url,
                max_candidates=8,
                sources=("itunes", "curated"),
                quota_summary_out=quota_summary,
            )

        selected_domains = {c["domain"] for c in selected}
        # All 6 LatAm & trivia domains must be selected despite 8 Spain domains appearing first
        for expected in (
            "futbol-trivia-hub.com",
            "arg-pod.com.ar",
            "mx-pod.com.mx",
            "co-media.com.co",
            "pe-media.pe",
            "cl-media.cl",
        ):
            self.assertIn(expected, selected_domains)

        # Spain is capped below full budget (max_region_share=0.35 -> max 3 of 8)
        es_count = sum(1 for c in selected if c["region"] == "ES")
        self.assertLessEqual(es_count, 3)
        self.assertEqual(quota_summary["selected_count"], 8)
        self.assertGreaterEqual(quota_summary["by_category_bucket"]["football_trivia"], 1)
        self.assertGreaterEqual(quota_summary["by_category_bucket"]["latam_podcast"], 2)

    def test_run_discovery_pipeline_surfaces_quota_allocations(self):
        def fake_discover(lang, _norm, _fetch, **kwargs):
            out = kwargs.get("quota_summary_out")
            if out is not None:
                out.update(
                    {
                        "category_targets": {"football_trivia": 1, "us_na_media": 1},
                        "region_targets": {"US": 1},
                        "by_region": {"US": 1, "GLOBAL": 1},
                        "by_category_bucket": {"football_trivia": 1, "us_na_media": 1},
                    }
                )
            return [
                {
                    "domain": "us-soccer-daily.example",
                    "language": lang,
                    "source": "itunes_podcasts",
                    "region": "US",
                    "category_bucket": "us_na_media",
                },
                {
                    "domain": "footy-quiz-hub.example",
                    "language": lang,
                    "source": "curated_directory",
                    "region": "GLOBAL",
                    "category_bucket": "football_trivia",
                },
            ]

        def fake_scan(domain, *, language="en", source="discovery", category_bucket=""):
            return {
                "domain": domain,
                "company": domain.split(".")[0].title(),
                "verified_emails": [f"partners@{domain}"],
                "unverified_emails": [],
                "rejected_emails": [],
                "primary_email": f"partners@{domain}",
                "mx_verified": True,
                "parked": False,
                "reachable": True,
                "relevance_score": 6,
                "is_relevant": True,
                "language": language,
                "source": source,
                "contact_forms": [f"https://{domain}/contact"],
                "socials": {},
            }

        with (
            mock.patch.object(
                outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
            ),
            mock.patch.object(outreach_prospector, "scan_prospect_domain", side_effect=fake_scan),
        ):
            summary = outreach_prospector.run_discovery_pipeline(
                languages=("en",),
                max_prospects=5,
                dry_run=True,
            )

        self.assertIn("quota_allocations", summary)
        en_alloc = summary["quota_allocations"]["en"]
        self.assertEqual(en_alloc["discovered_by_region"], {"GLOBAL": 1, "US": 1})
        self.assertEqual(
            en_alloc["accepted_by_category_bucket"],
            {"football_trivia": 1, "us_na_media": 1},
        )
        self.assertEqual(en_alloc["accepted_by_region"], {"GLOBAL": 1, "US": 1})

    def test_extract_website_domain_from_rss_complete_truncated_item_and_mid_tag(self):
        norm = outreach_prospector.validate_and_normalize_domain

        # 1. Complete RSS feed
        complete_rss = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">'
            "<channel>"
            '<atom:link href="https://feeds.buzzsprout.com/123.rss" rel="self" />'
            "<title>Complete Footy Pod</title>"
            "<image><url>https://cdn.example/logo.png</url><link>https://image-host.example/</link></image>"
            "<link>https://www.completefootypod.com/</link>"
            "<item><title>Ep 1</title><link>https://episode-only.example/ep1</link></item>"
            "</channel></rss>"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(complete_rss, norm),
            "completefootypod.com",
        )

        # 2. Feed truncated after <item> (> 64 KiB without closing tags)
        large_item_payload = "x" * 70000
        truncated_after_item = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            "<rss version='2.0'><channel>"
            "<title>Big Active Podcast</title>"
            "<link>https://www.activepodcast.co.uk/show</link>"
            f"<item><title>Ep 1</title><description>{large_item_payload}"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(truncated_after_item, norm),
            "activepodcast.co.uk",
        )

        # 3. Feed truncated mid-tag inside <channel> after <link>
        truncated_mid_tag_after_link = (
            '<?xml version="1.0"?><rss><channel>'
            "<title>Mid Tag Truncated</title>"
            "<link>https://midtagpod.es/</link>"
            "<description>Football tactics and <unclosed_tag attr="
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(truncated_mid_tag_after_link, norm),
            "midtagpod.es",
        )

        # 4. Feed with malformed XML before <link> and mid-tag truncation (exercises regex fallback + CDATA)
        malformed_mid_tag_rss = (
            '<?xml version="1.0"?><rss><channel>'
            "<title>Footy & Trivia Show</title>"
            "<image><link>https://image-only.example/</link></image>"
            "<link><![CDATA[https://www.regexfallbackpod.com.ar/]]></link>"
            "<description>Truncated mid <tag"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(malformed_mid_tag_rss, norm),
            "regexfallbackpod.com.ar",
        )

        # 5. Excluded domain in <channel><link> returns None and never falls back to <item><link>
        excluded_only_rss = (
            '<?xml version="1.0"?><rss><channel>'
            "<link>https://open.spotify.com/show/123</link>"
            "<item><link>https://item-only-domain.example/ep1</link></item>"
        )
        self.assertIsNone(
            outreach_discovery.extract_website_domain_from_rss(excluded_only_rss, norm)
        )

    def test_discover_itunes_caps_rss_download_at_64kib(self):
        captured_kwargs: list[dict[str, object]] = []
        itunes_payload = {
            "results": [
                {
                    "collectionName": "Bounded RSS Show",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id42",
                    "feedUrl": "https://feeds.buzzsprout.com/42.rss",
                }
            ]
        }

        def fake_fetch_url(url, **kwargs):
            captured_kwargs.append({"url": url, **kwargs})
            return (
                "<rss><channel><link>https://boundedrss.example/</link><item><description>trunc",
                "https://feeds.buzzsprout.com",
            )

        results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            outreach_prospector.validate_and_normalize_domain,
            fetch_url_fn=fake_fetch_url,
            limit=2,
            http_get=lambda _u, **_kw: json.dumps(itunes_payload),
            rotation_week=0,
        )
        self.assertEqual([r["domain"] for r in results], ["boundedrss.example"])
        self.assertTrue(captured_kwargs)
        self.assertEqual(captured_kwargs[0]["max_bytes"], outreach_discovery.RSS_HEADER_MAX_BYTES)
        self.assertLessEqual(captured_kwargs[0]["max_bytes"], 65536)
        self.assertEqual(
            captured_kwargs[0]["allowed_content_types"],
            outreach_discovery.RSS_ALLOWED_CONTENT_TYPES,
        )

    def test_discover_itunes_respects_time_budget_and_rotates_storefronts_and_terms(self):
        # 1. Wall-clock time budget stops cleanly before exhausting all 66 ES queries
        clock = {"now": 100.0}
        http_calls: list[tuple[str, str]] = []

        def fake_monotonic():
            return clock["now"]

        def fake_http_get(url, **_kwargs):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            http_calls.append((qs["country"][0], qs["term"][0]))
            # Advance simulated clock by 12s per request so a 30s budget stops after ~3 calls
            clock["now"] += 12.0
            return json.dumps({"results": []})

        with mock.patch.object(outreach_discovery.time, "monotonic", side_effect=fake_monotonic):
            outreach_discovery.discover_itunes_podcast_domains(
                "es",
                outreach_prospector.validate_and_normalize_domain,
                limit=20,
                http_get=fake_http_get,
                time_budget_seconds=30.0,
                rotation_week=0,
            )

        self.assertGreaterEqual(len(http_calls), 1)
        self.assertLessEqual(len(http_calls), 3)

        # 2. Different rotation weeks start with different storefronts and search terms
        first_queries: list[tuple[str, str]] = []
        for week in range(6):
            week_calls: list[tuple[str, str]] = []

            def record_first(url, _calls=week_calls, **_kwargs):
                qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
                _calls.append((qs["country"][0], qs["term"][0]))
                return json.dumps(
                    {
                        "results": [
                            {
                                "collectionName": "Pod",
                                "collectionViewUrl": f"https://pod-{len(_calls)}.example/show",
                            }
                        ]
                    }
                )

            outreach_discovery.discover_itunes_podcast_domains(
                "es",
                outreach_prospector.validate_and_normalize_domain,
                limit=1,
                http_get=record_first,
                time_budget_seconds=45.0,
                rotation_week=week,
            )
            first_queries.append(week_calls[0])

        # Across 6 weeks, all 6 Spanish storefronts get first-slot priority and terms rotate too
        self.assertEqual(
            {country for country, _term in first_queries},
            {"AR", "MX", "CO", "PE", "CL", "ES"},
        )
        self.assertEqual(len({term for _country, term in first_queries}), 6)

    def test_marcadorint_removed_from_spanish_curated_seeds(self):
        self.assertNotIn("marcadorint.com", outreach_discovery.CURATED_DIRECTORY_SEEDS["es"])
        self.assertNotIn("marcadorint.com", outreach_discovery.CURATED_DIRECTORY_SEED_META)

    def test_discover_outbound_links_filters_excluded_seeds_and_rotates_by_week(self):
        seeds = [
            "twitter.com",
            "playmaker.best",
            "mundomaldini.com",
            "alpha-footy.example",
            "beta-footy.example",
            "gamma-footy.example",
            "delta-footy.example",
            "epsilon-footy.example",
            "zeta-footy.example",
            "eta-footy.example",
            "theta-footy.example",
        ]

        fetched_week_0: list[str] = []
        fetched_week_1: list[str] = []

        def make_fetcher(bucket: list[str]):
            def _fetch(url: str):
                bucket.append(url)
                return f'<a href="https://out-{len(bucket)}.example">Link</a>', url

            return _fetch

        outreach_discovery.discover_outbound_links(
            seeds,
            "en",
            outreach_prospector.validate_and_normalize_domain,
            make_fetcher(fetched_week_0),
            max_seeds=4,
            rotation_week=0,
        )
        outreach_discovery.discover_outbound_links(
            seeds,
            "en",
            outreach_prospector.validate_and_normalize_domain,
            make_fetcher(fetched_week_1),
            max_seeds=4,
            rotation_week=1,
        )

        # Excluded/parked seeds are never fetched
        for url in fetched_week_0 + fetched_week_1:
            self.assertNotIn("twitter.com", url)
            self.assertNotIn("playmaker.best", url)
            self.assertNotIn("mundomaldini.com", url)

        self.assertEqual(len(fetched_week_0), 4)
        self.assertEqual(len(fetched_week_1), 4)
        # Consecutive weeks crawl completely different non-excluded seeds
        self.assertEqual(set(fetched_week_0) & set(fetched_week_1), set())

    def test_run_discovery_pipeline_splits_en_es_seeds_filters_excluded_and_rotates(self):
        captured_by_week: dict[int, dict[str, list[str]]] = {}
        selected_by_week: dict[int, dict[str, list[str]]] = {}

        for week in (1, 2):
            captured_seeds: dict[str, list[str]] = {}
            selected_seeds: dict[str, list[str]] = {}

            def fake_discover(
                lang,
                norm,
                _fetch,
                _cap=captured_seeds,
                _sel=selected_seeds,
                **kwargs,
            ):
                seeds = list(kwargs.get("verified_seed_domains") or [])
                _cap[lang] = seeds
                _sel[lang] = outreach_discovery.select_rotated_seeds(
                    seeds,
                    norm,
                    max_seeds=4,
                    step=4,
                    rotation_week=kwargs.get("rotation_week"),
                )
                return []

            with (
                mock.patch.object(outreach_discovery, "_current_rotation_week", return_value=week),
                mock.patch.object(
                    outreach_prospector, "discover_candidate_domains", side_effect=fake_discover
                ),
            ):
                outreach_prospector.run_discovery_pipeline(
                    languages=("en", "es"),
                    max_prospects=5,
                    dry_run=True,
                )
            captured_by_week[week] = captured_seeds
            selected_by_week[week] = selected_seeds

        en_w1 = captured_by_week[1]["en"]
        es_w1 = captured_by_week[1]["es"]
        en_w2 = captured_by_week[2]["en"]
        es_w2 = captured_by_week[2]["es"]

        self.assertTrue(en_w1)
        self.assertTrue(es_w1)
        # EN and ES receive separate full sorted language-specific seed lists (single-point rotation)
        self.assertNotEqual(en_w1, es_w1)
        self.assertEqual(en_w1, en_w2)
        self.assertEqual(es_w1, es_w2)
        self.assertGreater(len(en_w1), 8)
        self.assertGreater(len(es_w1), 8)
        # Excluded and public webmail domains are filtered out
        for dom in en_w1 + es_w1:
            self.assertFalse(outreach_discovery.is_excluded_discovery_domain(dom))
            self.assertNotIn(dom, outreach_discovery.PUBLIC_WEBMAIL_DOMAINS)
        # Outbound seed rotation selects disjoint 4-seed slices across consecutive weeks
        self.assertEqual(set(selected_by_week[1]["en"]) & set(selected_by_week[2]["en"]), set())
        self.assertEqual(set(selected_by_week[1]["es"]) & set(selected_by_week[2]["es"]), set())

    def test_select_candidates_with_quotas_interleaves_categories_and_regions_within_max_prospects(
        self,
    ):
        # Build a realistic Spanish pool with abundant category items (30+) and regional items
        # across AR, MX, CO, PE, CL so non-interleaved Pass 1a would starve regions past index 15.
        pool: list[dict[str, str]] = []
        for i in range(10):
            pool.append(
                {
                    "domain": f"trivia-{i}.example",
                    "language": "es",
                    "source": "curated_directory",
                    "region": "LATAM",
                    "category_bucket": "football_trivia",
                }
            )
        for i in range(12):
            pool.append(
                {
                    "domain": f"latam-pod-{i}.example",
                    "language": "es",
                    "source": "itunes_podcasts",
                    "region": "LATAM",
                    "category_bucket": "latam_podcast",
                }
            )
        for i in range(15):
            pool.append(
                {
                    "domain": f"spain-media-{i}.es",
                    "language": "es",
                    "source": "curated_directory",
                    "region": "ES",
                    "category_bucket": "football_media",
                }
            )
        for region in ("AR", "MX", "CO", "PE", "CL"):
            for i in range(5):
                pool.append(
                    {
                        "domain": f"{region.lower()}-outlet-{i}.example",
                        "language": "es",
                        "source": "curated_directory",
                        "region": region,
                        "category_bucket": "latam_media",
                    }
                )

        max_prospects = 15
        selected, summary = outreach_discovery._select_candidates_with_quotas(
            pool,
            "es",
            max_candidates=max_prospects * 3,
        )

        top_15 = selected[:max_prospects]
        top_15_categories = {c["category_bucket"] for c in top_15}
        top_15_regions = {c["region"] for c in top_15}

        # Both category targets and all 5 regional targets appear within the first max_prospects slots
        self.assertTrue(
            {"football_trivia", "latam_podcast", "latam_media"}.issubset(top_15_categories)
        )
        self.assertTrue({"AR", "MX", "CO", "PE", "CL"}.issubset(top_15_regions))

        # Per-region cap remains enforced across the full selection
        max_per_region = summary["max_per_region"]
        for reg, count in summary["by_region"].items():
            if reg != "GLOBAL":
                self.assertLessEqual(count, max_per_region)

    def test_public_webmail_domains_excluded_from_discovery_and_live_csv_seeds(self):
        import verify_outreach_leads

        for webmail in verify_outreach_leads.PUBLIC_WEBMAIL_DOMAINS:
            with self.subTest(webmail=webmail):
                self.assertTrue(outreach_discovery.is_excluded_discovery_domain(webmail))
                self.assertTrue(outreach_discovery.is_excluded_discovery_domain(f"mail.{webmail}"))

        for csv_path in (
            REPO_ROOT / "outreach_english_leads.csv",
            REPO_ROOT / "outreach_spanish_leads.csv",
        ):
            raw_domains = outreach_prospector._load_dedupe_domains_from_csv([str(csv_path)])
            selected = outreach_discovery.select_rotated_seeds(
                sorted(raw_domains),
                outreach_prospector.validate_and_normalize_domain,
                rotation_week=0,
            )
            self.assertTrue(selected)
            self.assertNotIn("gmail.com", selected)
            for webmail in verify_outreach_leads.PUBLIC_WEBMAIL_DOMAINS:
                self.assertNotIn(webmail, selected)

    def test_dedupe_aware_itunes_wikidata_and_outbound_preserve_caps(self):
        norm = outreach_prospector.validate_and_normalize_domain

        # 1. iTunes: known direct URLs do not consume RSS fetch budget or per_country_cap
        rss_fetched: list[str] = []
        itunes_payload = {
            "results": [
                {
                    "collectionName": "Known Direct 1",
                    "collectionViewUrl": "https://known-pod-1.example/show",
                    "feedUrl": "https://feeds.buzzsprout.com/known1.rss",
                },
                {
                    "collectionName": "Known Direct 2",
                    "collectionViewUrl": "https://known-pod-2.example/show",
                    "feedUrl": "https://feeds.buzzsprout.com/known2.rss",
                },
                {
                    "collectionName": "Fresh RSS 1",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id1",
                    "feedUrl": "https://feeds.buzzsprout.com/fresh1.rss",
                },
                {
                    "collectionName": "Fresh Direct 2",
                    "collectionViewUrl": "https://fresh-pod-2.example/show",
                },
            ]
        }

        def fake_rss_fetch(url, **_kwargs):
            rss_fetched.append(url)
            return (
                "<rss><channel><link>https://fresh-rss-1.example/</link></channel></rss>",
                url,
            )

        itunes_results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            norm,
            fetch_url_fn=fake_rss_fetch,
            limit=2,
            countries=("US",),
            http_get=lambda _u, **_kw: json.dumps(itunes_payload),
            dedupe_domains={"known-pod-1.example", "known-pod-2.example"},
            request_delay_seconds=0.0,
            rotation_week=0,
        )
        self.assertEqual(
            [r["domain"] for r in itunes_results],
            ["fresh-rss-1.example", "fresh-pod-2.example"],
        )
        self.assertEqual(rss_fetched, ["https://feeds.buzzsprout.com/fresh1.rss"])

        # 2. Wikidata: known domains are filtered before slicing to limit
        wiki_payload = {
            "results": {
                "bindings": [
                    {
                        "itemLabel": {"value": "Known Wiki 1"},
                        "website": {"value": "https://known-wiki-1.example/"},
                    },
                    {
                        "itemLabel": {"value": "Known Wiki 2"},
                        "website": {"value": "https://known-wiki-2.example/"},
                    },
                    {
                        "itemLabel": {"value": "Fresh Wiki 1"},
                        "website": {"value": "https://fresh-wiki-1.example/"},
                    },
                    {
                        "itemLabel": {"value": "Fresh Wiki 2"},
                        "website": {"value": "https://fresh-wiki-2.example/"},
                    },
                ]
            }
        }
        wiki_results = outreach_discovery.discover_wikidata_football_domains(
            "en",
            norm,
            limit=2,
            http_get=lambda _u, **_kw: json.dumps(wiki_payload),
            dedupe_domains={"known-wiki-1.example", "known-wiki-2.example"},
            rotation_week=0,
        )
        self.assertEqual(
            [r["domain"] for r in wiki_results],
            ["fresh-wiki-1.example", "fresh-wiki-2.example"],
        )

        # 3. Outbound: known domains do not consume max_per_seed or limit
        seed_html = (
            '<a href="https://known-out-1.example">K1</a>'
            '<a href="https://known-out-2.example">K2</a>'
            '<a href="https://fresh-out-1.example">F1</a>'
            '<a href="https://fresh-out-2.example">F2</a>'
        )
        outbound_results = outreach_discovery.discover_outbound_links(
            ["seed-one.example"],
            "en",
            norm,
            lambda url: (seed_html, url),
            limit=2,
            max_seeds=1,
            max_per_seed=2,
            rotation_week=0,
            dedupe_domains={"known-out-1.example", "known-out-2.example"},
        )
        self.assertEqual(
            [r["domain"] for r in outbound_results],
            ["fresh-out-1.example", "fresh-out-2.example"],
        )

    def test_discover_wikidata_paginates_with_order_by_offset_and_empty_page_fallback(self):
        norm = outreach_prospector.validate_and_normalize_domain
        queries_by_week: dict[int, list[str]] = {}

        for week in (0, 1, 2):
            seen_queries: list[str] = []

            def fake_http_get(url, _bucket=seen_queries, **_kwargs):
                qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
                sparql = qs["query"][0]
                _bucket.append(sparql)
                # Simulate empty rotated page on week 2 (OFFSET > 0), populated on OFFSET 0
                if "OFFSET 0" not in sparql and week == 2:
                    return json.dumps({"results": {"bindings": []}})
                return json.dumps(
                    {
                        "results": {
                            "bindings": [
                                {
                                    "itemLabel": {"value": f"Footy Site W{week}"},
                                    "website": {"value": f"https://footy-w{week}.example/"},
                                }
                            ]
                        }
                    }
                )

            results = outreach_discovery.discover_wikidata_football_domains(
                "en",
                norm,
                limit=5,
                http_get=fake_http_get,
                rotation_week=week,
            )
            queries_by_week[week] = seen_queries
            self.assertEqual([r["domain"] for r in results], [f"footy-w{week}.example"])

        # Deterministic ORDER BY ?item and rotating OFFSET across consecutive weeks
        self.assertIn("ORDER BY ?item", queries_by_week[0][0])
        self.assertIn("LIMIT 10 OFFSET 0", queries_by_week[0][0])
        self.assertIn("ORDER BY ?item", queries_by_week[1][0])
        self.assertIn("LIMIT 10 OFFSET 10", queries_by_week[1][0])
        # Week 2 rotated to OFFSET 20, got empty bindings, and fell back once to OFFSET 0
        self.assertEqual(len(queries_by_week[2]), 2)
        self.assertIn("LIMIT 10 OFFSET 20", queries_by_week[2][0])
        self.assertIn("LIMIT 10 OFFSET 0", queries_by_week[2][1])

    def test_discover_itunes_paces_requests_and_backs_off_on_429_and_403(self):
        norm = outreach_prospector.validate_and_normalize_domain

        # 1. Sequential requests are paced by request_delay_seconds
        sleeps: list[float] = []
        call_count = 0

        def fake_http_ok(url, **_kwargs):
            nonlocal call_count
            call_count += 1
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            country = qs["country"][0].lower()
            return json.dumps(
                {
                    "results": [
                        {
                            "collectionName": f"Pod {call_count}",
                            "collectionViewUrl": f"https://{country}-pod-{call_count}.example/show",
                        }
                    ]
                }
            )

        with mock.patch.object(outreach_discovery.time, "sleep", side_effect=sleeps.append):
            results = outreach_discovery.discover_itunes_podcast_domains(
                "en",
                norm,
                limit=4,
                countries=("US", "GB"),
                http_get=fake_http_ok,
                request_delay_seconds=0.3,
                rotation_week=0,
            )

        self.assertEqual(len(results), 4)
        self.assertEqual(sleeps, [0.3, 0.3, 0.3])

        # 2. HTTP 429 with Retry-After backs off within time_budget_seconds and retries
        clock = {"now": 100.0}
        backoff_sleeps: list[float] = []
        attempts = {"count": 0}

        def fake_sleep(secs: float):
            backoff_sleeps.append(secs)
            clock["now"] += secs

        def fake_urlopen(req, timeout=10):
            attempts["count"] += 1
            if attempts["count"] == 1:
                hdrs = email.message.Message()
                hdrs["Retry-After"] = "2"
                raise urllib.error.HTTPError(
                    req.full_url, 429, "Too Many Requests", hdrs, io.BytesIO(b"")
                )
            payload = json.dumps(
                {
                    "results": [
                        {
                            "collectionName": "Recovered Pod",
                            "collectionViewUrl": "https://recovered-pod.example/show",
                        }
                    ]
                }
            ).encode("utf-8")
            return _make_fake_response(payload, "application/json")

        with (
            mock.patch.object(
                outreach_discovery.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(outreach_discovery.time, "sleep", side_effect=fake_sleep),
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            recovered = outreach_discovery.discover_itunes_podcast_domains(
                "en",
                norm,
                limit=1,
                countries=("US",),
                time_budget_seconds=10.0,
                request_delay_seconds=0.0,
                max_rate_limit_retries=2,
                backoff_base_seconds=1.0,
                max_backoff_seconds=5.0,
                rotation_week=0,
            )

        self.assertEqual([r["domain"] for r in recovered], ["recovered-pod.example"])
        self.assertEqual(backoff_sleeps, [2.0])
        self.assertEqual(attempts["count"], 2)

        # 3. Repeated HTTP 403/429 stops cleanly after max_consecutive_rate_limits
        rate_limit_calls = 0
        rate_limit_sleeps: list[float] = []

        def always_403(req, timeout=10):
            nonlocal rate_limit_calls
            rate_limit_calls += 1
            raise urllib.error.HTTPError(
                req.full_url, 403, "Forbidden", email.message.Message(), io.BytesIO(b"")
            )

        with (
            mock.patch.object(
                outreach_discovery.time, "sleep", side_effect=rate_limit_sleeps.append
            ),
            mock.patch("urllib.request.urlopen", side_effect=always_403),
        ):
            empty = outreach_discovery.discover_itunes_podcast_domains(
                "es",
                norm,
                limit=10,
                request_delay_seconds=0.0,
                max_rate_limit_retries=1,
                max_consecutive_rate_limits=2,
                backoff_base_seconds=0.5,
                max_backoff_seconds=2.0,
                rotation_week=0,
            )

        self.assertEqual(empty, [])
        # 2 consecutive rate-limited requests * (1 initial + 1 retry) = 4 total calls (not 66)
        self.assertEqual(rate_limit_calls, 4)
        self.assertEqual(rate_limit_sleeps, [0.5, 0.5])

        # 4. _http_get_text_with_status preserves SSRF allowlist protections
        with mock.patch("urllib.request.urlopen") as mock_open:
            self.assertEqual(
                outreach_discovery._http_get_text_with_status("https://evil.example/api"),
                (None, None, None),
            )
            mock_open.assert_not_called()

    def test_extract_website_domain_from_atom_feeds_valid_and_truncated(self):
        norm = outreach_prospector.validate_and_normalize_domain

        # 1. Valid Atom feed ignores rel="self" and extracts rel="alternate"
        valid_atom = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            "<title>Tactical Footy Atom</title>"
            '<link rel="self" type="application/atom+xml" href="https://feeds.example.org/atom.xml"/>'
            '<link rel="alternate" type="text/html" href="https://www.tacticalatom.co.uk/"/>'
            '<entry><title>Ep 1</title><link href="https://entry-only.example/1"/></entry>'
            "</feed>"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(valid_atom, norm),
            "tacticalatom.co.uk",
        )

        # 2. Atom feed prefers rel="alternate" over omitted rel regardless of order
        atom_pref = (
            '<?xml version="1.0"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            '<link href="https://fallback-omitted.example/"/>'
            '<link rel="alternate" href="https://preferred-alt.example/"/>'
            "</feed>"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(atom_pref, norm),
            "preferred-alt.example",
        )

        # 3. Atom feed with omitted rel still resolves publisher domain
        atom_omitted_rel = (
            '<?xml version="1.0"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            '<link rel="self" href="https://self-feed.example/atom.xml"/>'
            '<link href="https://omitted-rel-footy.es/"/>'
            "</feed>"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(atom_omitted_rel, norm),
            "omitted-rel-footy.es",
        )

        # 4. Truncated Atom feed cut inside <entry> (> 64 KiB)
        truncated_atom_entry = (
            '<?xml version="1.0"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            "<title>Big Atom Show</title>"
            '<link rel="alternate" href="https://truncated-atom.com/"/>'
            f"<entry><title>Ep 1</title><content>{'x' * 70000}"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(truncated_atom_entry, norm),
            "truncated-atom.com",
        )

        # 5. Malformed XML + mid-tag truncation exercises Atom regex fallback
        malformed_atom = (
            '<?xml version="1.0"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            "<title>Footy & Quiz Atom</title>"
            '<link rel="self" href="https://self.example/atom.xml" />'
            '<link rel="alternate" href="https://regex-atom.com.ar/show" />'
            "<subtitle>Cut mid <tag"
        )
        self.assertEqual(
            outreach_discovery.extract_website_domain_from_rss(malformed_atom, norm),
            "regex-atom.com.ar",
        )

        # 6. Atom feed with only rel="self" never leaks <entry><link>
        self_only_atom = (
            '<?xml version="1.0"?>'
            '<feed xmlns="http://www.w3.org/2005/Atom">'
            '<link rel="self" href="https://self-only.example/atom.xml"/>'
            '<entry><link rel="alternate" href="https://entry-leak.example/ep1"/></entry>'
            "</feed>"
        )
        self.assertIsNone(outreach_discovery.extract_website_domain_from_rss(self_only_atom, norm))

    def test_score_football_relevance_rejects_short_substrings_and_requires_core_term(self):
        off_topic_cases = [
            (
                "kfc.com",
                "KFC | Fried Chicken & Buckets",
                "<html><body>Order crispy chicken and family buckets online.</body></html>",
                "en",
            ),
            (
                "ufc.com",
                "UFC - Ultimate Fighting Championship",
                "<html><body>MMA fight night schedule, rankings, and fan club.</body></html>",
                "en",
            ),
            (
                "selfcare.com",
                "SelfCare Daily Wellness Quiz",
                "<html><body>Mindfulness tips, daily habits, and a wellness quiz.</body></html>",
                "en",
            ),
            (
                "bookclub.com",
                "Book Club & Literature Trivia",
                "<html><body>Join our fantasy book club and monthly trivia night.</body></html>",
                "en",
            ),
            (
                "quizclub.es",
                "Quiz Club de Cultura General y Fantasy",
                "<html><body>Preguntas de historia, cine y trivia general.</body></html>",
                "es",
            ),
        ]
        for domain, title, html, lang in off_topic_cases:
            res = outreach_discovery.score_football_relevance(domain, title, html, language=lang)
            self.assertFalse(
                res["is_relevant"],
                f"Expected off-topic domain {domain} to be irrelevant, got {res}",
            )

        legitimate_cases = [
            (
                "arsenal-fc.example",
                "Arsenal FC Fan Blog",
                "<html><body><h1>Premier League fixtures, transfers, and matchday reports.</h1></body></html>",
                "en",
            ),
            (
                "dailyfootyquiz.com",
                "Daily Football Quiz",
                "<html><body>Test your Champions League and World Cup knowledge.</body></html>",
                "en",
            ),
            (
                "clubfutbolretro.es",
                "Club de Fútbol Retro",
                "<html><body>Historia de LaLiga, goleadores y alineaciones clásicas.</body></html>",
                "es",
            ),
        ]
        for domain, title, html, lang in legitimate_cases:
            res = outreach_discovery.score_football_relevance(domain, title, html, language=lang)
            self.assertTrue(
                res["is_relevant"],
                f"Expected football domain {domain} to remain relevant, got {res}",
            )

    def test_discover_itunes_dedupes_rss_feed_urls_across_storefronts_and_terms(self):
        norm = outreach_prospector.validate_and_normalize_domain
        shared_feeds = [
            {
                "collectionName": f"Top Footy Pod {i}",
                "collectionViewUrl": f"https://podcasts.apple.com/podcast/id{i}",
                "feedUrl": f"https://feeds.example.org/shared-{i}.rss",
            }
            for i in range(1, 6)
        ]
        gb_extra_feed = {
            "collectionName": "UK Exclusive Footy Pod",
            "collectionViewUrl": "https://podcasts.apple.com/gb/podcast/id6",
            "feedUrl": "https://feeds.example.org/uk-exclusive-6.rss",
        }

        def fake_http_get(url, **_kwargs):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            country = qs["country"][0]
            if country == "GB":
                return json.dumps({"results": shared_feeds + [gb_extra_feed]})
            return json.dumps({"results": shared_feeds})

        rss_fetch_log: list[str] = []

        def fake_fetch_url(url, **_kwargs):
            rss_fetch_log.append(url)
            slug = url.rsplit("/", 1)[-1].replace(".rss", "")
            return (
                f"<rss><channel><link>https://{slug}.example/</link></channel></rss>",
                url,
            )

        results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            norm,
            fetch_url_fn=fake_fetch_url,
            limit=12,
            countries=("US", "GB"),
            http_get=fake_http_get,
            request_delay_seconds=0.0,
            rotation_week=0,
        )

        # Each unique feedUrl is fetched at most once across all storefronts and search terms
        self.assertEqual(len(rss_fetch_log), len(set(rss_fetch_log)))
        self.assertIn("https://feeds.example.org/uk-exclusive-6.rss", rss_fetch_log)
        self.assertEqual(len(rss_fetch_log), 6)
        self.assertIn("uk-exclusive-6.example", {r["domain"] for r in results})

    def test_score_football_relevance_collapses_leading_whitespace_and_large_head(self):
        whitespace_html = (
            "<html><body>"
            + (" \n\t  " * 2500)
            + "<h1>Premier League football fixtures, Champions League tactics, and soccer quiz.</h1>"
            + "</body></html>"
        )
        ws_res = outreach_discovery.score_football_relevance(
            "dailyhub.example",
            "Daily Hub",
            whitespace_html,
            language="en",
        )
        self.assertGreater(ws_res["score"], 0)
        self.assertTrue(ws_res["is_relevant"])

        large_head_html = (
            "<html><head>"
            + ('<meta name="custom" content="value">\n' * 300)
            + "<style>"
            + ("body { color: #000; }\n" * 400)
            + "</style>"
            + "</head><body>"
            + "<h1>Alineaciones de LaLiga, fútbol, fichajes y goleadores de Champions.</h1>"
            + "</body></html>"
        )
        head_res = outreach_discovery.score_football_relevance(
            "portaldiario.example",
            "Portal Diario",
            large_head_html,
            language="es",
        )
        self.assertGreater(head_res["score"], 0)
        self.assertTrue(head_res["is_relevant"])

    def test_discover_candidate_domains_enforces_deadline_and_forwards_remaining_budget(self):
        norm = outreach_prospector.validate_and_normalize_domain
        clock = {"now": 100.0}
        forwarded_budgets: dict[str, float | None] = {}

        def fake_itunes(lang, _norm, **kwargs):
            forwarded_budgets["itunes"] = kwargs.get("time_budget_seconds")
            clock["now"] += 4.0
            return [
                {"domain": "itunes-budget.example", "language": lang, "source": "itunes_podcasts"}
            ]

        def fake_wikidata(lang, _norm, **kwargs):
            forwarded_budgets["wikidata"] = kwargs.get("time_budget_seconds")
            clock["now"] += 7.0
            return [
                {"domain": "wiki-budget.example", "language": lang, "source": "wikidata_sparql"}
            ]

        def fake_outbound(_seeds, lang, _norm, _fetch, **kwargs):
            forwarded_budgets["outbound"] = kwargs.get("time_budget_seconds")
            return [
                {"domain": "outbound-budget.example", "language": lang, "source": "outbound:seed"}
            ]

        with (
            mock.patch.object(
                outreach_discovery.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(
                outreach_discovery, "discover_itunes_podcast_domains", side_effect=fake_itunes
            ),
            mock.patch.object(
                outreach_discovery, "discover_wikidata_football_domains", side_effect=fake_wikidata
            ),
            mock.patch.object(
                outreach_discovery, "discover_outbound_links", side_effect=fake_outbound
            ),
        ):
            selected = outreach_discovery.discover_candidate_domains(
                "en",
                norm,
                outreach_prospector.fetch_url,
                max_candidates=10,
                verified_seed_domains=["seed.example"],
                sources=("itunes", "wikidata", "outbound"),
                deadline=110.0,
            )

        self.assertAlmostEqual(forwarded_budgets["itunes"], 10.0)
        self.assertAlmostEqual(forwarded_budgets["wikidata"], 6.0)
        # Deadline (110.0) was exceeded during wikidata (now=111.0), so outbound was skipped
        self.assertNotIn("outbound", forwarded_budgets)
        self.assertEqual(
            {c["domain"] for c in selected},
            {"itunes-budget.example", "wiki-budget.example"},
        )

    def test_discover_candidate_domains_caps_wikidata_and_outbound_and_keeps_curated(self):
        norm = outreach_prospector.validate_and_normalize_domain
        clock = {"now": 100.0}
        forwarded_budgets: dict[str, float | None] = {}

        def fake_itunes(lang, _norm, **kwargs):
            forwarded_budgets["itunes"] = kwargs.get("time_budget_seconds")
            clock["now"] += 45.0
            return [{"domain": "itunes-cap.example", "language": lang, "source": "itunes_podcasts"}]

        def fake_wikidata(lang, _norm, **kwargs):
            forwarded_budgets["wikidata"] = kwargs.get("time_budget_seconds")
            clock["now"] += float(kwargs.get("time_budget_seconds") or 0.0)
            return [{"domain": "wiki-cap.example", "language": lang, "source": "wikidata_sparql"}]

        def fake_outbound(_seeds, lang, _norm, _fetch, **kwargs):
            forwarded_budgets["outbound"] = kwargs.get("time_budget_seconds")
            clock["now"] += 100.0  # Exceeds deadline before curated
            return [{"domain": "outbound-cap.example", "language": lang, "source": "outbound:seed"}]

        def fake_curated(lang, _norm):
            return [{"domain": "curated-seed.example", "language": lang, "source": "curated"}]

        with (
            mock.patch.object(
                outreach_discovery.time, "monotonic", side_effect=lambda: clock["now"]
            ),
            mock.patch.object(
                outreach_discovery, "discover_itunes_podcast_domains", side_effect=fake_itunes
            ),
            mock.patch.object(
                outreach_discovery, "discover_wikidata_football_domains", side_effect=fake_wikidata
            ),
            mock.patch.object(
                outreach_discovery, "discover_outbound_links", side_effect=fake_outbound
            ),
            mock.patch.object(
                outreach_discovery, "get_curated_directory_seeds", side_effect=fake_curated
            ),
        ):
            selected = outreach_discovery.discover_candidate_domains(
                "en",
                norm,
                outreach_prospector.fetch_url,
                max_candidates=10,
                verified_seed_domains=["seed.example"],
                sources=("itunes", "wikidata", "outbound", "curated"),
                deadline=250.0,  # 150s remaining
            )

        self.assertAlmostEqual(
            forwarded_budgets["itunes"], outreach_discovery.DEFAULT_ITUNES_TIME_BUDGET_SECONDS
        )
        self.assertAlmostEqual(
            forwarded_budgets["wikidata"], outreach_discovery.DEFAULT_WIKIDATA_TIME_BUDGET_SECONDS
        )
        self.assertAlmostEqual(
            forwarded_budgets["outbound"], outreach_discovery.DEFAULT_OUTBOUND_TIME_BUDGET_SECONDS
        )
        self.assertEqual(
            {c["domain"] for c in selected},
            {
                "itunes-cap.example",
                "wiki-cap.example",
                "outbound-cap.example",
                "curated-seed.example",
            },
        )

    def test_score_football_relevance_rejects_generic_multi_sport_terms_and_bare_champions(self):
        off_topic_cases = [
            (
                "backseattriviarumble.com",
                "Backseat Trivia Rumble | Daily Lineup Quiz",
                "<html><body>Test your trivia lineup and daily quiz skills with friends.</body></html>",
                "en",
            ),
            (
                "dailysportstrivia.com",
                "Daily Sports Standings & Fixtures",
                "<html><body>Check tonight's NBA and MLB standings, fixtures, lineup, and transfers.</body></html>",
                "en",
            ),
            (
                "championsoftrivia.com",
                "Champions of Trivia Quiz",
                "<html><body>Become the champions of movie and history trivia.</body></html>",
                "en",
            ),
            (
                "campeonesquiz.es",
                "Quiz de Champions y Trivia",
                "<html><body>Demuestra que eres de los champions en cultura general y trivia.</body></html>",
                "es",
            ),
        ]
        for domain, title, html, lang in off_topic_cases:
            with self.subTest(domain=domain, lang=lang):
                res = outreach_discovery.score_football_relevance(
                    domain, title, html, language=lang
                )
                self.assertFalse(
                    res["is_relevant"],
                    f"Expected {domain} to be rejected as non-football, got {res}",
                )

        valid_cases = [
            (
                "premierfootynews.com",
                "Premier Footy News",
                "<html><body>Premier League football news, fixtures, and transfer rumours.</body></html>",
                "en",
            ),
            (
                "futbolpuro.es",
                "Fútbol Puro",
                "<html><body>Actualidad de LaLiga, fútbol español y Champions League.</body></html>",
                "es",
            ),
        ]
        for domain, title, html, lang in valid_cases:
            with self.subTest(domain=domain, lang=lang):
                res = outreach_discovery.score_football_relevance(
                    domain, title, html, language=lang
                )
                self.assertTrue(
                    res["is_relevant"],
                    f"Expected valid football site {domain} to pass, got {res}",
                )

    def test_is_excluded_discovery_domain_rejects_non_target_cctlds(self):
        rejected_domains = [
            "meinsportpodcast.de",
            "footmercato.fr",
            "calcioquiz.it",
            "voetbalnieuws.nl",
            "futebolbr.br",
            "futebolbr.com.br",
            "abola.pt",
            "pilkanozna.pl",
            "sportbox.ru",
            "soccerking.jp",
            "soccerking.co.jp",
            "kfootball.kr",
            "fotbollskanalen.se",
            "fotball.no",
            "bold.dk",
            "futis.fi",
            "mackolik.tr",
            "mackolik.com.tr",
        ]
        for dom in rejected_domains:
            with self.subTest(rejected=dom):
                self.assertTrue(outreach_discovery.is_excluded_discovery_domain(dom))

        allowed_domains = [
            "careerwego.com",
            "footballtrivia.co.uk",
            "panenka.org",
            "elgrafico.com.ar",
            "record.com.mx",
            "onesoccer.ca",
            "diariofutbol.es",
        ]
        for dom in allowed_domains:
            with self.subTest(allowed=dom):
                self.assertFalse(outreach_discovery.is_excluded_discovery_domain(dom))

    def test_classify_candidate_region_and_bucket_prefers_cctld_over_country_hint(self):
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket(
                "meinsportpodcast.de", "en", source="itunes_podcasts", country_hint="US"
            ),
            ("DE", "football_media"),
        )
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket(
                "footynews.co.uk", "en", source="itunes_podcasts", country_hint="US"
            ),
            ("GB", "football_media"),
        )
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket(
                "diariofutbol.es", "es", source="itunes_podcasts", country_hint="MX"
            ),
            ("ES", "football_podcast"),
        )
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket(
                "usfootyblog.com", "en", source="itunes_podcasts", country_hint="US"
            ),
            ("US", "us_na_media"),
        )
        # Curated seed metadata still takes precedence
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket(
                "worldsoccertalk.com", "en", country_hint="GB"
            ),
            ("US", "us_na_media"),
        )

    def test_extract_outbound_domains_ignores_head_script_style_and_recovers_body_anchors(self):
        html = """
        <!doctype html>
        <html>
          <head>
            <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
            <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
            <link rel="dns-prefetch" href="https://s.w.org">
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap/dist/css/bootstrap.min.css">
            <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css">
            <link rel="stylesheet" href="https://use.typekit.net/abc123.css">
            <link rel="icon" href="https://custom-asset-cdn.example/favicon.ico">
            <a href="https://stray-head-anchor.example/ignored">Head Anchor</a>
            <style>
              /* <a href="https://style-fake-anchor.example/nope">Style</a> */
              @import url("https://unpkg.com/reset.css");
            </style>
            <script>
              const fakeLink = '<a href="https://script-fake-anchor.example/nope">Script</a>';
            </script>
          </head>
          <body>
            <a href="https://seedblog.example/internal">Self</a>
            <a href="https://partner-one.example/premier-league">Partner 1</a>
            <a href="https://partner-two.example/la-liga?ref=1&amp;lang=es">Partner 2</a>
            <script>const more = '<a href="https://body-script-link.example/">No</a>';</script>
            <style>.x { background: url("https://body-style-link.example/bg.png"); }</style>
            <a href="https://partner-three.example/trivia">Partner 3</a>
          </body>
        </html>
        """
        outbound = outreach_discovery.extract_outbound_domains_from_html(
            html,
            "seedblog.example",
            outreach_prospector.validate_and_normalize_domain,
            max_links=5,
        )
        self.assertEqual(
            outbound,
            ["partner-one.example", "partner-two.example", "partner-three.example"],
        )

    def test_extract_outbound_domains_recovers_body_anchors_when_head_unclosed(self):
        html = """
        <html>
          <head>
            <link rel="stylesheet" href="https://custom-cdn.example/a.css">
          <body>
            <a href="https://recovered-partner.example/news">News</a>
          </body>
        </html>
        """
        outbound = outreach_discovery.extract_outbound_domains_from_html(
            html,
            "seedblog.example",
            outreach_prospector.validate_and_normalize_domain,
            max_links=5,
        )
        self.assertEqual(outbound, ["recovered-partner.example"])

    def test_excluded_discovery_domains_blocks_common_head_asset_and_cdn_hosts(self):
        asset_hosts = [
            "fonts.gstatic.com",
            "fonts.googleapis.com",
            "s.w.org",
            "cdn.jsdelivr.net",
            "cdnjs.cloudflare.com",
            "unpkg.com",
            "use.typekit.net",
            "i0.wp.com",
        ]
        for host in asset_hosts:
            with self.subTest(host=host):
                self.assertIn(host, outreach_discovery.EXCLUDED_DISCOVERY_DOMAINS)
                self.assertTrue(outreach_discovery.is_excluded_discovery_domain(host))

    def test_discover_itunes_resolves_publisher_across_cross_subdomain_and_cross_host_rss_redirects(
        self,
    ):
        itunes_payload = {
            "results": [
                {
                    "collectionName": "Megaphone Subdomain Redirect Show",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id101",
                    "feedUrl": "https://feeds.megaphone.fm/footballshow",
                },
                {
                    "collectionName": "Feedburner To Acast Show",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id102",
                    "feedUrl": "https://feeds.feedburner.com/futbolsemanal",
                },
                {
                    "collectionName": "SSRF Redirect To Private IP",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id103",
                    "feedUrl": "https://feeds.feedburner.com/malicious",
                },
            ]
        }

        public_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
        megaphone_rss = (
            b'<?xml version="1.0"?><rss><channel>'
            b"<title>Megaphone Football Show</title>"
            b"<link>https://www.megaphonefooty.example/</link>"
            b"</channel></rss>"
        )
        acast_rss = (
            b'<?xml version="1.0"?><rss><channel>'
            b"<title>Futbol Semanal</title>"
            b"<link>https://futbolsemanal.example/podcast</link>"
            b"</channel></rss>"
        )

        opened_urls: list[str] = []

        def fake_open(req, timeout=8):
            opened_urls.append(req.full_url)
            if req.full_url == "https://feeds.megaphone.fm/footballshow":
                raise _make_redirect_error(
                    req.full_url, 301, "https://rss.megaphone.fm/footballshow.xml"
                )
            if req.full_url == "https://rss.megaphone.fm/footballshow.xml":
                return _make_fake_response(megaphone_rss, "application/rss+xml; charset=utf-8")
            if req.full_url == "https://feeds.feedburner.com/futbolsemanal":
                raise _make_redirect_error(
                    req.full_url, 302, "https://feeds.acast.com/public/shows/futbolsemanal"
                )
            if req.full_url == "https://feeds.acast.com/public/shows/futbolsemanal":
                return _make_fake_response(acast_rss, "application/xml; charset=utf-8")
            if req.full_url == "https://feeds.feedburner.com/malicious":
                raise _make_redirect_error(req.full_url, 302, "http://127.0.0.1/secret.xml")
            raise AssertionError(f"Unexpected URL opened: {req.full_url}")

        fake_opener = mock.MagicMock()
        fake_opener.open.side_effect = fake_open

        with (
            mock.patch("socket.getaddrinfo", return_value=public_addr),
            mock.patch("urllib.request.build_opener", return_value=fake_opener),
        ):
            results = outreach_discovery.discover_itunes_podcast_domains(
                "en",
                outreach_prospector.validate_and_normalize_domain,
                fetch_url_fn=outreach_prospector.fetch_url,
                limit=5,
                countries=("US",),
                http_get=lambda _u, **_kw: json.dumps(itunes_payload),
                request_delay_seconds=0.0,
                rotation_week=0,
            )

        self.assertEqual(
            [r["domain"] for r in results],
            ["megaphonefooty.example", "futbolsemanal.example"],
        )
        self.assertIn("https://rss.megaphone.fm/footballshow.xml", opened_urls)
        self.assertIn("https://feeds.acast.com/public/shows/futbolsemanal", opened_urls)
        self.assertNotIn("http://127.0.0.1/secret.xml", opened_urls)

    def test_discover_itunes_rss_fetch_backward_compatible_with_legacy_stub_signature(self):
        itunes_payload = {
            "results": [
                {
                    "collectionName": "Legacy Stub Podcast",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id201",
                    "feedUrl": "https://feeds.buzzsprout.com/201.rss",
                }
            ]
        }
        called_urls: list[str] = []

        # Intentionally does NOT accept allow_cross_host_redirects or **kwargs
        def legacy_stub_fetch(url, timeout=6, max_bytes=65536, allowed_content_types=None):
            called_urls.append(url)
            return (
                "<rss><channel><link>https://legacystubpod.example/</link></channel></rss>",
                "https://feeds.buzzsprout.com",
            )

        results = outreach_discovery.discover_itunes_podcast_domains(
            "en",
            outreach_prospector.validate_and_normalize_domain,
            fetch_url_fn=legacy_stub_fetch,
            limit=2,
            countries=("US",),
            http_get=lambda _u, **_kw: json.dumps(itunes_payload),
            request_delay_seconds=0.0,
            rotation_week=0,
        )
        self.assertEqual([r["domain"] for r in results], ["legacystubpod.example"])
        self.assertEqual(called_urls, ["https://feeds.buzzsprout.com/201.rss"])


class TestSelectPrimaryEmailDomainAffinity(unittest.TestCase):
    def test_same_domain_outranks_third_party_regardless_of_prefix_or_alphabetical_order(self):
        primary, rejected = outreach_discovery.select_primary_email(
            ["contact@webdesign-agency.com", "team@footyblog.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "team@footyblog.com")
        self.assertEqual(rejected, [])

        primary, rejected = outreach_discovery.select_primary_email(
            ["a-sponsor@otherbrand.com", "zoe@footyblog.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "zoe@footyblog.com")
        self.assertEqual(rejected, [])

    def test_subdomain_matches_prospect_domain_but_lookalike_suffix_does_not(self):
        primary, _ = outreach_discovery.select_primary_email(
            ["partners@webdesign-agency.com", "editor@news.footyblog.com"],
            prospect_domain="WWW.FootyBlog.com.",
        )
        self.assertEqual(primary, "editor@news.footyblog.com")

        primary, _ = outreach_discovery.select_primary_email(
            ["partners@notfootyblog.com", "creator@gmail.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "creator@gmail.com")

    def test_webmail_outranks_third_party_when_no_same_domain_exists(self):
        primary, _ = outreach_discovery.select_primary_email(
            ["partners@webdesign-agency.com", "footycreator@gmail.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "footycreator@gmail.com")

    def test_preserves_prefix_preference_and_alphabetical_tiebreak_within_tier(self):
        primary, _ = outreach_discovery.select_primary_email(
            ["team@footyblog.com", "partners@footyblog.com", "editorial@footyblog.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "partners@footyblog.com")

        primary, _ = outreach_discovery.select_primary_email(
            ["zoe@footyblog.com", "alex@footyblog.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "alex@footyblog.com")

        # Third-party fallback still works when neither same-domain nor webmail exists
        primary, _ = outreach_discovery.select_primary_email(
            ["info@parentmedia.com", "partners@parentmedia.com"],
            prospect_domain="footyblog.com",
        )
        self.assertEqual(primary, "partners@parentmedia.com")

    def test_default_prospect_domain_none_preserves_backward_compatibility(self):
        primary, rejected = outreach_discovery.select_primary_email(
            ["noreply@footyblog.com", "contact@webdesign-agency.com", "team@footyblog.com"]
        )
        self.assertEqual(primary, "contact@webdesign-agency.com")
        self.assertEqual(rejected, ["noreply@footyblog.com"])


class TestPortugueseOutreachDiscovery(unittest.TestCase):
    def test_pt_allows_br_and_pt_domains_while_default_en_es_still_exclude_them(self):
        self.assertTrue(outreach_discovery.is_excluded_discovery_domain("trivela.com.br"))
        self.assertTrue(outreach_discovery.is_excluded_discovery_domain("trivela.com.br", "en"))
        self.assertTrue(outreach_discovery.is_excluded_discovery_domain("trivela.com.br", "es"))
        self.assertFalse(outreach_discovery.is_excluded_discovery_domain("trivela.com.br", "pt"))
        self.assertFalse(outreach_discovery.is_excluded_discovery_domain("abola.pt", "pt-BR"))
        # Non-PT ccTLDs remain excluded even for PT
        self.assertTrue(outreach_discovery.is_excluded_discovery_domain("kicker.de", "pt"))

    def test_pt_relevance_and_curated_seeds_and_storefronts(self):
        self.assertEqual(outreach_discovery.ITUNES_COUNTRY_STOREFRONTS["pt"], ("BR", "PT"))
        self.assertNotIn("world cup 2026 soccer", outreach_discovery.ITUNES_SEARCH_TERMS["en"])
        self.assertTrue(
            any("portug" in term for term in outreach_discovery.ITUNES_SEARCH_TERMS["pt"]),
            "Expected Portugal-specific search terms in ITUNES_SEARCH_TERMS['pt']",
        )
        pt_seeds = outreach_discovery.get_curated_directory_seeds(
            "pt", outreach_prospector.validate_and_normalize_domain
        )
        self.assertGreaterEqual(len(pt_seeds), 20)
        self.assertTrue(any(d["domain"].endswith(".com.br") for d in pt_seeds))
        self.assertTrue(any(d["domain"].endswith(".pt") for d in pt_seeds))
        self.assertTrue(any(d["region"] == "PT" for d in pt_seeds))
        self.assertTrue(any(d["category_bucket"] == "football_trivia" for d in pt_seeds))
        self.assertTrue(any(d["category_bucket"] == "br_podcast" for d in pt_seeds))
        # Every PT curated seed (except multi-region overrides) has metadata
        for dom in outreach_discovery.CURATED_DIRECTORY_SEEDS["pt"]:
            self.assertIn(dom, outreach_discovery.CURATED_DIRECTORY_SEED_META)

        # PT discovery quotas reserve explicit Portugal budget alongside Brazil
        pt_quotas = outreach_discovery.DEFAULT_DISCOVERY_QUOTAS["pt"]
        self.assertGreater(pt_quotas["region_shares"].get("PT", 0), 0)
        self.assertGreater(pt_quotas["region_shares"].get("BR", 0), 0)
        self.assertLess(pt_quotas["max_region_share"], 1.0)

        rel = outreach_discovery.score_football_relevance(
            "futebolbr.com.br",
            "Brasileirão e Copa Libertadores — Futebol ao Vivo",
            "<html><body>Cobertura diária do Brasileirão, Cartola FC e escalação dos clubes.</body></html>",
            language="pt",
        )
        self.assertTrue(rel["is_relevant"])
        self.assertGreaterEqual(rel["score"], outreach_discovery.MIN_FOOTBALL_RELEVANCE_SCORE)

    def test_shared_domain_bolavip_classifies_by_language_pt_vs_es(self):
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket("bolavip.com", "pt"),
            ("BR", "br_media"),
        )
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket("bolavip.com", "pt-BR"),
            ("BR", "br_media"),
        )
        self.assertEqual(
            outreach_discovery.classify_candidate_region_and_bucket("bolavip.com", "es"),
            ("LATAM", "latam_media"),
        )

    def test_discover_itunes_queries_both_br_and_pt_storefronts(self):
        queried_countries: set[str] = set()

        def fake_http_get(url, **_kwargs):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            for country in qs.get("country", []):
                queried_countries.add(country)
            return json.dumps({"results": []})

        outreach_discovery.discover_itunes_podcast_domains(
            "pt",
            outreach_prospector.validate_and_normalize_domain,
            fetch_url_fn=None,
            limit=5,
            http_get=fake_http_get,
        )
        self.assertIn("BR", queried_countries)
        self.assertIn("PT", queried_countries)


class TestProspectHygieneDiscovery(unittest.TestCase):
    def test_competitor_and_institutional_domains_excluded_and_absent_from_curated_seeds(self):
        blocked_domains = (
            "footygrid.com",
            "www.footygrid.com",
            "whoareya.com",
            "play.whoareya.com",
            "missing11.com",
            "futgrid.com",
            "futbol-11.com",
            "fifpro.org",
            "fifa.com",
            "uefa.com",
        )
        for dom in blocked_domains:
            with self.subTest(domain=dom):
                self.assertTrue(
                    outreach_discovery.is_excluded_discovery_domain(dom),
                    f"Expected competitor/institutional domain {dom} to be excluded",
                )

        all_curated = (
            set(outreach_discovery.CURATED_DIRECTORY_SEEDS["en"])
            | set(outreach_discovery.CURATED_DIRECTORY_SEEDS["es"])
            | set(outreach_discovery.CURATED_DIRECTORY_SEEDS["pt"])
        )
        for comp in (
            "footygrid.com",
            "whoareya.com",
            "missing11.com",
            "futgrid.com",
            "futbol-11.com",
        ):
            self.assertNotIn(comp, all_curated)
            self.assertNotIn(comp, outreach_discovery.CURATED_DIRECTORY_SEED_META)

    def test_score_football_relevance_rejects_body_only_and_negative_topics(self):
        # 1. Geopolitics site with incidental football mention and 'mundial' in domain
        elorden = outreach_discovery.score_football_relevance(
            "elordenmundial.com",
            "El Orden Mundial - Geopolítica y relaciones internacionales",
            (
                "<html><head><meta name='description' content='Análisis de geopolítica y política exterior.'></head>"
                "<body><h1>Geopolítica global</h1>"
                "<p>Un artículo ocasional menciona el fútbol y la Champions League en Europa.</p></body></html>"
            ),
            language="es",
        )
        self.assertFalse(elorden["is_relevant"], f"Expected elordenmundial.com to fail: {elorden}")

        # 2. General podcast network with incidental body-only mention of football
        lantern = outreach_discovery.score_football_relevance(
            "lanternpodcasts.com",
            "Lantern Podcasts | Independent Podcast Network",
            (
                "<html><head><meta name='description' content='Award-winning audio network covering culture, comedy, and history.'></head>"
                "<body><h1>Discover Our Shows</h1>"
                "<p>Episodes span politics, music, Premier League football, and World Cup stories.</p></body></html>"
            ),
            language="en",
        )
        self.assertFalse(lantern["is_relevant"], f"Expected lanternpodcasts.com to fail: {lantern}")

        # 3. Players union / institutional site even when football appears in title/h1
        fifpro = outreach_discovery.score_football_relevance(
            "fifpro.org",
            "FIFPRO World Players' Union",
            (
                "<html><head><meta name='description' content='FIFPRO represents professional football players worldwide.'></head>"
                "<body><h1>FIFPRO World Players' Union</h1>"
                "<p>Collective bargaining and player welfare across world football.</p></body></html>"
            ),
            language="en",
        )
        self.assertFalse(fifpro["is_relevant"], f"Expected fifpro.org to fail: {fifpro}")

        # 4. Generic news/blog with body-only incidental football mention (no domain/title/meta/h1 core signal)
        body_only = outreach_discovery.score_football_relevance(
            "dailyroundup.example",
            "Daily Culture & Tech Roundup",
            (
                "<html><head><meta name='description' content='Daily essays on technology, design, and culture.'></head>"
                "<body><h1>Today's Top Stories</h1>"
                "<p>Last night's Premier League football match and Champions League fixtures trended online.</p></body></html>"
            ),
            language="en",
        )
        self.assertFalse(
            body_only["is_relevant"], f"Expected body-only mention to fail: {body_only}"
        )

        # 5. Legitimate football site with core signal in meta description or H1 passes
        meta_signal = outreach_discovery.score_football_relevance(
            "sundaymorning.example",
            "Sunday Morning Show",
            (
                "<html><head><meta name='description' content='Weekly Premier League football podcast and tactics.'></head>"
                "<body><p>New episodes every Monday covering matchday analysis.</p></body></html>"
            ),
            language="en",
        )
        self.assertTrue(
            meta_signal["is_relevant"], f"Expected meta football signal to pass: {meta_signal}"
        )

        h1_signal = outreach_discovery.score_football_relevance(
            "tacticasdiarias.example",
            "Tácticas Diarias",
            (
                "<html><body><h1>Análisis táctico de fútbol y LaLiga</h1>"
                "<p>Resúmenes semanales de cada jornada.</p></body></html>"
            ),
            language="es",
        )
        self.assertTrue(
            h1_signal["is_relevant"], f"Expected H1 football signal to pass: {h1_signal}"
        )


if __name__ == "__main__":
    unittest.main()
