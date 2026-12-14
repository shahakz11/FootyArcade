"""
test_seo_robots_sitemap.py — SEO Verification Suite for Task #31
================================================================
Validates:
1. robots.txt rules using RFC 9309 / Googlebot specification (longest-match, wildcard, and end-of-path support).
2. https://playmaker.best/games/transfer_destination.html is 100% crawlable (Allowed).
3. All canonical English and Spanish game URLs are crawlable.
4. Back-in-time day variant archives (_d1.html ... _d180.html) are blocked in robots.txt.
5. Internal build files (.json, .csv, .py, /templates/) are blocked, while manifest.json and games.json are allowed.
6. sitemap.xml validity, existence of referenced paths on disk, and crawlability.
"""

import html as html_lib
import json
import os
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily


class RFC9309RobotsParser:
    """RFC 9309 & Googlebot robots.txt parser supporting *, $, and longest-match precedence."""

    def __init__(self, robots_txt: str):
        self.rules = []
        for line in robots_txt.splitlines():
            line = line.split("#")[0].strip()
            if not line:
                continue
            if line.lower().startswith("allow:"):
                pattern = line[6:].strip()
                if pattern:
                    self.rules.append((pattern, True))
            elif line.lower().startswith("disallow:"):
                pattern = line[9:].strip()
                if pattern:
                    self.rules.append((pattern, False))

    def can_fetch(self, url_or_path: str) -> bool:
        if "://" in url_or_path:
            path = "/" + url_or_path.split("://", 1)[1].split("/", 1)[1] if "/" in url_or_path.split("://", 1)[1] else "/"
        else:
            path = url_or_path if url_or_path.startswith("/") else "/" + url_or_path

        matches = []
        for pattern, allow in self.rules:
            pat = pattern
            has_end = pat.endswith("$")
            if has_end:
                pat = pat[:-1]
            regex_str = "^" + ".*".join(re.escape(part) for part in pat.split("*"))
            if has_end:
                regex_str += "$"
            if re.search(regex_str, path):
                matches.append((len(pattern), allow, pattern))

        if not matches:
            return True

        # Sort by longest pattern match length descending, then Allow (True > False)
        matches.sort(key=lambda m: (m[0], 1 if m[1] else 0), reverse=True)
        return matches[0][1]


class TestSeoRobotsAndSitemap(unittest.TestCase):

    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.robots_txt_path = os.path.join(self.root_dir, "robots.txt")
        self.sitemap_xml_path = os.path.join(self.root_dir, "sitemap.xml")
        self.games_json_path = os.path.join(self.root_dir, "games.json")

        self.assertTrue(os.path.exists(self.robots_txt_path), "robots.txt must exist")
        self.assertTrue(os.path.exists(self.sitemap_xml_path), "sitemap.xml must exist")
        self.assertTrue(os.path.exists(self.games_json_path), "games.json must exist")

        with open(self.robots_txt_path, "r", encoding="utf-8") as f:
            self.robots_content = f.read()

        with open(self.games_json_path, "r", encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_games = [g for g in self.games if g.get("status") != "coming_soon"]
        self.live_slugs = [g["id"] for g in self.live_games]

        self.parser = RFC9309RobotsParser(self.robots_content)

    def test_transfer_destination_is_allowed(self):
        """Verify primary bug: transfer_destination.html must NOT be blocked by robots.txt."""
        target_urls = [
            "https://playmaker.best/games/transfer_destination.html",
            "https://playmaker.best/es/games/transfer_destination.html",
        ]
        for url in target_urls:
            can_fetch = self.parser.can_fetch(url)
            self.assertTrue(can_fetch, f"URL must be allowed by robots.txt: {url}")

    def test_all_canonical_games_allowed(self):
        """Verify all live canonical game modes from games.json are crawlable in English and Spanish."""
        self.assertGreaterEqual(len(self.live_slugs), 10, "Expected at least 10 live modes in games.json")
        for slug in self.live_slugs:
            en_url = f"https://playmaker.best/games/{slug}.html"
            es_url = f"https://playmaker.best/es/games/{slug}.html"

            self.assertTrue(self.parser.can_fetch(en_url), f"EN game must be allowed: {en_url}")
            self.assertTrue(self.parser.can_fetch(es_url), f"ES game must be allowed: {es_url}")

        # Home & landing pages
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/about.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/about.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/privacy.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/privacy.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/terms.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/terms.html"))

    def test_back_in_time_variants_are_blocked(self):
        """Verify day archive pages (_d1.html ... _d180.html) are disallowed for all live modes."""
        test_days = [1, 2, 10, 50, 180]

        for slug in self.live_slugs:
            for day in test_days:
                en_variant = f"https://playmaker.best/games/{slug}_d{day}.html"
                es_variant = f"https://playmaker.best/es/games/{slug}_d{day}.html"

                self.assertFalse(
                    self.parser.can_fetch(en_variant),
                    f"EN archive variant must be disallowed: {en_variant}"
                )
                self.assertFalse(
                    self.parser.can_fetch(es_variant),
                    f"ES archive variant must be disallowed: {es_variant}"
                )

    def test_internal_assets_and_data_files(self):
        """Verify raw data files are blocked, while JSON endpoints needed by PWA/Lobby are allowed."""
        # Allowed JSON / public configs
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/manifest.json"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/games.json"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/games.json?v=123"))

        # Blocked sensitive/build paths
        self.assertFalse(self.parser.can_fetch("https://playmaker.best/templates/top_transfers_template.html"))
        self.assertFalse(self.parser.can_fetch("https://playmaker.best/data/daily_transfers.csv"))
        self.assertFalse(self.parser.can_fetch("https://playmaker.best/fetch_daily.py"))

    def test_sitemap_xml_structure_and_completeness(self):
        """Verify sitemap.xml is valid XML with all live EN/ES URLs, xhtml:link alternates, and fresh lastmod."""
        with open(self.sitemap_xml_path, "r", encoding="utf-8") as f:
            raw_xml = f.read()
        self.assertIn(
            'xmlns:xhtml="http://www.w3.org/1999/xhtml"',
            raw_xml,
            "sitemap.xml must declare the xmlns:xhtml namespace",
        )

        tree = ET.parse(self.sitemap_xml_path)
        root = tree.getroot()

        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "xhtml": "http://www.w3.org/1999/xhtml",
        }
        url_nodes = root.findall("sm:url", ns)
        urls_by_loc = {}
        for node in url_nodes:
            loc = node.findtext("sm:loc", default="", namespaces=ns)
            lastmod = node.findtext("sm:lastmod", default="", namespaces=ns)
            links = {
                link.attrib.get("hreflang"): link.attrib.get("href")
                for link in node.findall("xhtml:link", ns)
                if link.attrib.get("rel") == "alternate"
            }
            urls_by_loc[loc] = {"lastmod": lastmod, "alternates": links}

        en_game_urls = [f"https://playmaker.best/games/{slug}.html" for slug in self.live_slugs]
        es_game_urls = [f"https://playmaker.best/es/games/{slug}.html" for slug in self.live_slugs]
        en_content_hub_urls = [
            "https://playmaker.best/leagues/premier-league/",
            "https://playmaker.best/leagues/la-liga/",
            "https://playmaker.best/leagues/champions-league/",
            "https://playmaker.best/leagues/serie-a/",
            "https://playmaker.best/guides/football-wordle-games/",
            "https://playmaker.best/guides/how-to-play/",
        ]
        es_content_hub_urls = [
            "https://playmaker.best/es/ligas/premier-league/",
            "https://playmaker.best/es/ligas/la-liga/",
            "https://playmaker.best/es/ligas/champions-league/",
            "https://playmaker.best/es/ligas/serie-a/",
            "https://playmaker.best/es/guias/juegos-wordle-futbol/",
            "https://playmaker.best/es/guias/como-jugar/",
        ]
        utility_urls = [
            "https://playmaker.best/marketing.html",
            "https://playmaker.best/about.html",
            "https://playmaker.best/es/about.html",
            "https://playmaker.best/privacy.html",
            "https://playmaker.best/es/privacy.html",
            "https://playmaker.best/terms.html",
            "https://playmaker.best/es/terms.html",
        ]
        expected_pages = (
            ["https://playmaker.best/"]
            + en_game_urls
            + en_content_hub_urls
            + ["https://playmaker.best/es/"]
            + es_game_urls
            + es_content_hub_urls
            + utility_urls
        )

        self.assertEqual(
            len(urls_by_loc),
            len(expected_pages),
            f"Sitemap must contain exactly {len(expected_pages)} canonical URLs (got {len(urls_by_loc)})",
        )

        # Ensure zero back-in-time archive URLs leak into sitemap.xml
        for loc in urls_by_loc:
            self.assertNotRegex(
                loc,
                r"_d\d+\.html$",
                f"Back-in-time archive URL must not appear in sitemap.xml: {loc}",
            )

        # Verify every expected URL exists, is crawlable, has a valid file on disk, and valid lastmod
        daily_dates = set()
        for expected in expected_pages:
            self.assertIn(expected, urls_by_loc, f"Sitemap missing canonical URL: {expected}")
            self.assertTrue(self.parser.can_fetch(expected), f"Sitemap URL must be crawlable: {expected}")

            lastmod = urls_by_loc[expected]["lastmod"]
            self.assertRegex(
                lastmod,
                r"^\d{4}-\d{2}-\d{2}$",
                f"Invalid lastmod format for {expected}: {lastmod}",
            )
            if expected not in utility_urls:
                daily_dates.add(lastmod)

            # Verify local file exists on disk
            rel_path = expected.replace("https://playmaker.best/", "")
            if not rel_path or rel_path.endswith("/"):
                local_file = os.path.join(self.root_dir, rel_path, "index.html")
            else:
                local_file = os.path.join(self.root_dir, rel_path)
            self.assertTrue(os.path.exists(local_file), f"Target file for sitemap URL must exist: {local_file}")

        self.assertEqual(len(daily_dates), 1, f"All daily sitemap entries must share one build date, got {daily_dates}")

        # Verify bidirectional xhtml:link alternates on EN & ES hubs
        expected_hub_alts = {
            "en": "https://playmaker.best/",
            "es": "https://playmaker.best/es/",
            "x-default": "https://playmaker.best/",
        }
        for hub_url in ("https://playmaker.best/", "https://playmaker.best/es/"):
            self.assertEqual(
                urls_by_loc[hub_url]["alternates"],
                expected_hub_alts,
                f"Invalid xhtml:link alternates for hub {hub_url}",
            )

        # Verify bidirectional xhtml:link alternates on all EN & ES game URLs
        for slug in self.live_slugs:
            en_url = f"https://playmaker.best/games/{slug}.html"
            es_url = f"https://playmaker.best/es/games/{slug}.html"
            expected_game_alts = {"en": en_url, "es": es_url, "x-default": en_url}
            self.assertEqual(
                urls_by_loc[en_url]["alternates"],
                expected_game_alts,
                f"Invalid xhtml:link alternates for EN game {en_url}",
            )
            self.assertEqual(
                urls_by_loc[es_url]["alternates"],
                expected_game_alts,
                f"Invalid xhtml:link alternates for ES game {es_url}",
            )

    def test_generate_sitemap_xml_uses_utc_today_and_excludes_coming_soon(self):
        """Verify fetch_daily.generate_sitemap_xml emits today's UTC date on daily entries and skips coming_soon."""
        today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        sample_games = self.games + [
            {"id": "future_unreleased_mode", "name": "Future Mode", "status": "coming_soon"}
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = fetch_daily.generate_sitemap_xml(sample_games, root_dir=tmpdir)
            tree = ET.parse(out_path)
            root = tree.getroot()
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            locs = {n.findtext("sm:loc", namespaces=ns): n.findtext("sm:lastmod", namespaces=ns) for n in root.findall("sm:url", ns)}
            self.assertNotIn("https://playmaker.best/games/future_unreleased_mode.html", locs)
            self.assertEqual(locs["https://playmaker.best/"], today_utc)
            self.assertEqual(locs["https://playmaker.best/es/"], today_utc)
            for slug in self.live_slugs:
                self.assertEqual(locs[f"https://playmaker.best/games/{slug}.html"], today_utc)
                self.assertEqual(locs[f"https://playmaker.best/es/games/{slug}.html"], today_utc)

    def test_static_hub_and_legal_pages_list_all_live_modes(self):
        """Verify index.html, es/index.html, privacy.html, and terms.html statically list all live modes."""
        for rel_path, lang in (("index.html", "en"), ("es/index.html", "es")):
            fpath = os.path.join(self.root_dir, rel_path)
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()

            noscript_match = re.search(r"<noscript>([\s\S]*?)</noscript>", content, flags=re.IGNORECASE)
            self.assertIsNotNone(noscript_match, f"{rel_path} missing <noscript> block")
            noscript_html = noscript_match.group(1)

            table_match = re.search(
                r'<table\s+aria-labelledby="game-modes-overview-heading"[\s\S]*?</table>',
                content,
                flags=re.IGNORECASE,
            )
            self.assertIsNotNone(table_match, f"{rel_path} missing overview table")
            table_html = table_match.group(0)

            footer_match = re.search(r"<footer\b[\s\S]*?</footer>", content, flags=re.IGNORECASE)
            self.assertIsNotNone(footer_match, f"{rel_path} missing <footer>")
            footer_html = footer_match.group(0)

            for g in self.live_games:
                gid = g["id"]
                href = f'href="games/{gid}.html"'
                expected_name = html_lib.escape(g["name_es"] if lang == "es" else g["name"], quote=False)
                self.assertIn(href, noscript_html, f"{rel_path} <noscript> missing {gid}")
                self.assertIn(href, table_html, f"{rel_path} rules table missing {gid}")
                self.assertIn(href, footer_html, f"{rel_path} <footer> missing {gid}")
                self.assertIn(expected_name, footer_html, f"{rel_path} <footer> missing localized name for {gid}")

        for legal_file in ("privacy.html", "terms.html"):
            fpath = os.path.join(self.root_dir, legal_file)
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()
            footer_match = re.search(r"<footer\b[\s\S]*?</footer>", content, flags=re.IGNORECASE)
            self.assertIsNotNone(footer_match, f"{legal_file} missing <footer>")
            footer_html = footer_match.group(0)
            self.assertIn("fa-footer-links", footer_html, f"{legal_file} footer must use .fa-footer-links")
            for g in self.live_games:
                gid = g["id"]
                self.assertIn(
                    f'href="games/{gid}.html"',
                    footer_html,
                    f"{legal_file} footer missing live mode link: {gid}",
                )

    def test_compiled_game_pages_have_static_sibling_links(self):
        """Verify every compiled EN and ES game page has static <a> links to all 9 sibling modes outside <script>."""
        expected_sibling_count = len(self.live_games) - 1
        for current in self.live_games:
            current_id = current["id"]
            siblings = [g for g in self.live_games if g["id"] != current_id]
            self.assertEqual(len(siblings), expected_sibling_count)

            for lang, rel_path in (("en", f"games/{current_id}.html"), ("es", f"es/games/{current_id}.html")):
                fpath = os.path.join(self.root_dir, rel_path)
                self.assertTrue(os.path.exists(fpath), f"Missing compiled page: {rel_path}")
                with open(fpath, "r", encoding="utf-8") as f:
                    content = f.read()

                # Strip <script> tags so we strictly verify static crawler-visible HTML
                static_html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", content, flags=re.IGNORECASE)

                # Verify #fa-game-suggestions static fallback block
                sugg_match = re.search(
                    r"<!-- GEO:SUGGESTIONS_START -->([\s\S]*?)<!-- GEO:SUGGESTIONS_END -->",
                    static_html,
                )
                self.assertIsNotNone(sugg_match, f"{rel_path} missing static suggestions block")
                sugg_html = sugg_match.group(1)

                # Verify footer sibling links block
                footer_match = re.search(
                    r"<!-- GEO:GAME_FOOTER_LINKS_START -->([\s\S]*?)<!-- GEO:GAME_FOOTER_LINKS_END -->",
                    static_html,
                )
                self.assertIsNotNone(footer_match, f"{rel_path} missing static footer sibling links block")
                footer_html = footer_match.group(1)
                self.assertIn('class="fa-footer-links mt-2"', footer_html)

                # Must not self-link inside sibling blocks
                self.assertNotIn(f'href="{current_id}.html"', sugg_html, f"{rel_path} suggestions must not self-link")
                self.assertNotIn(f'href="{current_id}.html"', footer_html, f"{rel_path} footer must not self-link")

                for sib in siblings:
                    sib_id = sib["id"]
                    sib_name = html_lib.escape(sib["name_es"] if lang == "es" else sib["name"], quote=False)
                    self.assertIn(
                        f'href="{sib_id}.html"',
                        sugg_html,
                        f"{rel_path} static suggestions missing sibling link {sib_id}.html",
                    )
                    self.assertIn(
                        sib_name,
                        sugg_html,
                        f"{rel_path} static suggestions missing localized name '{sib_name}'",
                    )
                    self.assertIn(
                        f'href="{sib_id}.html"',
                        footer_html,
                        f"{rel_path} static footer missing sibling link {sib_id}.html",
                    )
                    self.assertIn(
                        sib_name,
                        footer_html,
                        f"{rel_path} static footer missing localized name '{sib_name}'",
                    )

    def test_custom_404_seo_and_navigation(self):
        """Verify 404.html contains noindex, follow directive and back-to-arcade links."""
        four_o_four = os.path.join(self.root_dir, "404.html")
        self.assertTrue(os.path.exists(four_o_four), "404.html must exist")
        with open(four_o_four, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn('content="noindex, follow"', content, "404 page must have noindex, follow")
        self.assertIn("dark", content, "404 page must match site dark theme")
        self.assertIn("games/top_transfers.html", content, "404 page should provide links to top game modes")

    def test_viewports_allow_user_zoom(self):
        """Verify no HTML templates or game modes disable accessibility zoom."""
        import glob
        html_files = glob.glob(os.path.join(self.root_dir, "templates", "*.html")) + [
            os.path.join(self.root_dir, "index.html"),
            os.path.join(self.root_dir, "es", "index.html"),
        ]

        for fpath in html_files:
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "user-scalable=no",
                content,
                f"File {fpath} must not disable user-scalable for mobile SEO accessibility"
            )
            self.assertNotIn(
                "maximum-scale=1.0",
                content,
                f"File {fpath} must not restrict maximum-scale for mobile SEO accessibility"
            )

    def test_google_fonts_preconnect_hints(self):
        """Verify Google fonts preconnect tags are present on primary pages and templates."""
        import glob
        check_files = [
            os.path.join(self.root_dir, "index.html"),
            os.path.join(self.root_dir, "es", "index.html"),
            os.path.join(self.root_dir, "marketing.html"),
            os.path.join(self.root_dir, "about.html"),
            os.path.join(self.root_dir, "es", "about.html"),
            os.path.join(self.root_dir, "privacy.html"),
            os.path.join(self.root_dir, "es", "privacy.html"),
            os.path.join(self.root_dir, "terms.html"),
            os.path.join(self.root_dir, "es", "terms.html"),
        ] + glob.glob(os.path.join(self.root_dir, "templates", "*.html"))

        for fpath in check_files:
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn(
                'rel="preconnect" href="https://fonts.googleapis.com"',
                content,
                f"File {fpath} missing preconnect for fonts.googleapis.com"
            )
            self.assertIn(
                'rel="preconnect" href="https://fonts.gstatic.com"',
                content,
                f"File {fpath} missing preconnect for fonts.gstatic.com"
            )

    def test_spanish_faq_schema_validity(self):
        """Verify es/index.html FAQPage schema has valid @type: Question entries."""
        import json
        es_index = os.path.join(self.root_dir, "es", "index.html")
        with open(es_index, "r", encoding="utf-8") as f:
            content = f.read()

        match = re.search(r'<script type="application/ld\+json">([\s\S]*?)</script>', content)
        self.assertIsNotNone(match, "JSON-LD script must exist in es/index.html")
        data = json.loads(match.group(1))

        faq_nodes = [item for item in data.get("@graph", []) if item.get("@type") == "FAQPage"]
        self.assertEqual(len(faq_nodes), 1, "Must contain exactly one FAQPage node")

        main_entities = faq_nodes[0].get("mainEntity", [])
        self.assertGreater(len(main_entities), 3, "FAQPage must contain question entities")
        for q in main_entities:
            self.assertEqual(q.get("@type"), "Question", f"Every FAQ entry must have @type: Question, got {q.get('@type')}")
            self.assertTrue(bool(q.get("name")), "Question name must not be empty")
            self.assertTrue(bool(q.get("acceptedAnswer", {}).get("text")), "Question acceptedAnswer must have text")


if __name__ == "__main__":
    unittest.main()

