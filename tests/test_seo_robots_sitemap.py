"""
test_seo_robots_sitemap.py — SEO Verification Suite for Task #31
================================================================
Validates:
1. robots.txt rules using RFC 9309 / Googlebot specification (longest-match, wildcard, and end-of-path support).
2. https://playmaker.best/games/transfer_destination.html is 100% crawlable (Allowed).
3. All canonical English and Spanish game URLs are crawlable.
4. Back-in-time day variant archives (_d1.html ... _d7.html) are crawlable so crawlers can read noindex, follow and canonical tags.
5. Internal build files and directories are blocked across * and all AI search crawlers, while manifest.json, games.json, and llms.txt are allowed.
6. firebase.json excludes internal files/directories, sends X-Robots-Tag: noindex, follow for archives, and defines clean-URL and template redirects.
7. Generated archive HTML files emit noindex, follow while daily game pages keep index, follow.
8. sitemap.xml validity, existence of referenced paths on disk, and crawlability.
"""

import fnmatch
import glob
import html as html_lib
import json
import os
import re
import struct
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta

try:
    from PIL import Image as _PILImage

    HAS_PIL = True
except ImportError:
    _PILImage = None
    HAS_PIL = False

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily


class RFC9309RobotsParser:
    """RFC 9309 & Googlebot robots.txt parser supporting User-agent groups, *, $, and longest-match precedence."""

    def __init__(self, robots_txt: str):
        self.groups = {}
        current_agents = []
        seen_rule_in_group = False

        for line in robots_txt.splitlines():
            line = line.split("#")[0].strip()
            if not line:
                continue

            lower = line.lower()
            if lower.startswith("user-agent:"):
                agent = line[11:].strip().lower()
                if not agent:
                    continue
                if seen_rule_in_group:
                    current_agents = []
                    seen_rule_in_group = False
                current_agents.append(agent)
                self.groups.setdefault(agent, [])
            elif lower.startswith("allow:"):
                pattern = line[6:].strip()
                if current_agents:
                    seen_rule_in_group = True
                    if pattern:
                        for agent in current_agents:
                            self.groups[agent].append((pattern, True))
            elif lower.startswith("disallow:"):
                pattern = line[9:].strip()
                if current_agents:
                    seen_rule_in_group = True
                    if pattern:
                        for agent in current_agents:
                            self.groups[agent].append((pattern, False))

    def _rules_for_agent(self, user_agent: str):
        ua = (user_agent or "*").strip().lower()
        if ua in self.groups:
            return self.groups[ua]
        # RFC 9309: match longest matching product token prefix if not exact, else fallback to "*"
        matching_tokens = [token for token in self.groups if token != "*" and ua.startswith(token)]
        if matching_tokens:
            best = max(matching_tokens, key=len)
            return self.groups[best]
        return self.groups.get("*", [])

    def can_fetch(self, url_or_path: str, user_agent: str = "*") -> bool:
        if "://" in url_or_path:
            path = (
                "/" + url_or_path.split("://", 1)[1].split("/", 1)[1]
                if "/" in url_or_path.split("://", 1)[1]
                else "/"
            )
        else:
            path = url_or_path if url_or_path.startswith("/") else "/" + url_or_path

        rules = self._rules_for_agent(user_agent)
        matches = []
        for pattern, allow in rules:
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

        with open(self.robots_txt_path, encoding="utf-8") as f:
            self.robots_content = f.read()

        with open(self.games_json_path, encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_games = [g for g in self.games if g.get("status") != "coming_soon"]
        self.live_slugs = [g["id"] for g in self.live_games]

        self.parser = RFC9309RobotsParser(self.robots_content)

    def _load_sitemap_url_nodes(self, sitemap_path=None):
        """Parse sitemap.xml as a <sitemapindex> and return all <url> nodes across child sitemaps."""
        path = sitemap_path or self.sitemap_xml_path
        base_dir = os.path.dirname(os.path.abspath(path))
        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "xhtml": "http://www.w3.org/1999/xhtml",
        }
        index_tree = ET.parse(path)
        index_root = index_tree.getroot()
        self.assertTrue(
            index_root.tag.endswith("sitemapindex"),
            f"{path} must be a <sitemapindex>, got {index_root.tag}",
        )
        child_locs = [
            el.text.strip()
            for el in index_root.findall("sm:sitemap/sm:loc", ns)
            if el.text and el.text.strip()
        ]
        self.assertEqual(
            child_locs,
            [
                "https://playmaker.best/sitemap-core.xml",
                "https://playmaker.best/sitemap-archive.xml",
            ],
            f"sitemap.xml index must reference sitemap-core.xml and sitemap-archive.xml, got {child_locs}",
        )
        url_nodes = []
        for child_loc in child_locs:
            child_name = child_loc.replace("https://playmaker.best/", "", 1).lstrip("/")
            child_path = os.path.join(base_dir, child_name)
            self.assertTrue(os.path.exists(child_path), f"Missing child sitemap: {child_path}")
            child_tree = ET.parse(child_path)
            url_nodes.extend(child_tree.getroot().findall("sm:url", ns))
        return url_nodes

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
        self.assertGreaterEqual(
            len(self.live_slugs), 10, "Expected at least 10 live modes in games.json"
        )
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
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/contact.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/contact.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/privacy.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/privacy.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/terms.html"))
        self.assertTrue(self.parser.can_fetch("https://playmaker.best/es/terms.html"))
        self.assertIn("Allow: /pt/ligas/$", self.robots_content)
        self.assertIn("Allow: /pt/ligas/*/$", self.robots_content)

    def test_back_in_time_variants_are_crawlable(self):
        """Verify day archive pages (_d1.html ... _d7.html) are crawlable so engines can read noindex, follow and canonicals."""
        crawlers = [
            "*",
            "GPTBot",
            "OAI-SearchBot",
            "ChatGPT-User",
            "ClaudeBot",
            "Claude-SearchBot",
            "Claude-User",
            "PerplexityBot",
            "Perplexity-User",
            "Applebot-Extended",
            "Google-Extended",
        ]
        test_days = [1, 2, 7]

        for agent in crawlers:
            for slug in self.live_slugs:
                for day in test_days:
                    en_variant = f"https://playmaker.best/games/{slug}_d{day}.html"
                    es_variant = f"https://playmaker.best/es/games/{slug}_d{day}.html"

                    self.assertTrue(
                        self.parser.can_fetch(en_variant, user_agent=agent),
                        f"EN archive variant must be crawlable for {agent}: {en_variant}",
                    )
                    self.assertTrue(
                        self.parser.can_fetch(es_variant, user_agent=agent),
                        f"ES archive variant must be crawlable for {agent}: {es_variant}",
                    )

    def test_internal_assets_and_data_files(self):
        """Verify raw data files and internal directories are blocked across * and all AI search crawlers."""
        crawlers = [
            "*",
            "GPTBot",
            "OAI-SearchBot",
            "ChatGPT-User",
            "ClaudeBot",
            "Claude-SearchBot",
            "Claude-User",
            "PerplexityBot",
            "Perplexity-User",
            "Applebot-Extended",
            "Google-Extended",
        ]
        allowed_urls = [
            "https://playmaker.best/",
            "https://playmaker.best/es/",
            "https://playmaker.best/manifest.json",
            "https://playmaker.best/games.json",
            "https://playmaker.best/games.json?v=123",
            "https://playmaker.best/llms.txt",
            "https://playmaker.best/llms-full.txt",
            "https://playmaker.best/sitemap.xml",
            "https://playmaker.best/sw.js",
            "https://playmaker.best/games/top_transfers.html",
            "https://playmaker.best/es/games/top_transfers.html",
        ]
        blocked_urls = [
            "https://playmaker.best/templates/top_transfers_template.html",
            "https://playmaker.best/data/daily_transfers.csv",
            "https://playmaker.best/reports/audit.html",
            "https://playmaker.best/mockups/concept.html",
            "https://playmaker.best/video_engine/render.js",
            "https://playmaker.best/gas/Code.gs",
            "https://playmaker.best/gas_outreach/Code.gs",
            "https://playmaker.best/docs/README.md",
            "https://playmaker.best/scripts/verify_daily_puzzles.py",
            "https://playmaker.best/fetch_daily.py",
            "https://playmaker.best/daily_transfer_games.csv",
            "https://playmaker.best/notebook.ipynb",
            "https://playmaker.best/cache.pkl",
        ]

        for agent in crawlers:
            for url in allowed_urls:
                self.assertTrue(
                    self.parser.can_fetch(url, user_agent=agent),
                    f"Public URL must be allowed for {agent}: {url}",
                )
            for url in blocked_urls:
                self.assertFalse(
                    self.parser.can_fetch(url, user_agent=agent),
                    f"Internal path must be disallowed for {agent}: {url}",
                )

        # Bulk training crawlers remain fully blocked
        for bulk_agent in ["CCBot", "anthropic-ai", "Bytespider"]:
            self.assertFalse(
                self.parser.can_fetch("https://playmaker.best/", user_agent=bulk_agent),
                f"Bulk training crawler must be disallowed: {bulk_agent}",
            )
            self.assertFalse(
                self.parser.can_fetch(
                    "https://playmaker.best/games/top_transfers.html", user_agent=bulk_agent
                ),
                f"Bulk training crawler must be disallowed on games: {bulk_agent}",
            )

    def test_parameterized_challenge_and_utm_urls_are_disallowed(self):
        """Verify ?c=, ?challenge=, ?league=, ?d=, ?utm_, ?oc=, ?mode=, and ?p= variants are blocked for * and AI crawlers."""
        crawlers = [
            "*",
            "GPTBot",
            "OAI-SearchBot",
            "ChatGPT-User",
            "ClaudeBot",
            "Claude-SearchBot",
            "Claude-User",
            "PerplexityBot",
            "Perplexity-User",
            "Applebot-Extended",
            "Google-Extended",
        ]
        routes = [
            "https://playmaker.best/",
            "https://playmaker.best/es/",
            "https://playmaker.best/games/top_transfers.html",
            "https://playmaker.best/es/games/top_transfers.html",
            "https://playmaker.best/games/transfer_destination.html",
            "https://playmaker.best/es/games/transfer_destination.html",
            "https://playmaker.best/leagues/",
            "https://playmaker.best/leagues/premier-league/",
            "https://playmaker.best/leagues/premier-league/club-connect/",
            "https://playmaker.best/es/ligas/la-liga/",
            "https://playmaker.best/es/ligas/premier-league/conexion-de-clubes/",
            "https://playmaker.best/guides/",
            "https://playmaker.best/trivia/",
            "https://playmaker.best/answers/",
        ]
        query_variants = [
            "?c=eyJ2IjoxLCJzIjo4LCJtIjoxMCwibCI6MywibyI6InAifQ",
            "?foo=1&c=eyJ2IjoxLCJzIjo4LCJtIjoxMCwibCI6MywibyI6InAifQ",
            "?challenge=abc123",
            "?p=4&challenge=abc123",
            "?league=premier-league",
            "?p=1&league=la-liga",
            "?d=2",
            "?p=3&d=2",
            "?utm_source=whatsapp&utm_medium=social_share",
            "?p=4&utm_source=share&utm_medium=social_share",
            "?oc=open123",
            "?foo=1&oc=open123",
            "?mode=pass-and-play",
            "?foo=1&mode=pass-and-play",
            "?p=4",
            "?foo=1&p=4",
        ]

        for agent in crawlers:
            for route in routes:
                self.assertTrue(
                    self.parser.can_fetch(route, user_agent=agent),
                    f"Canonical route must remain allowed for {agent}: {route}",
                )
                for qs in query_variants:
                    blocked_url = f"{route}{qs}"
                    self.assertFalse(
                        self.parser.can_fetch(blocked_url, user_agent=agent),
                        f"Parameterized URL must be disallowed for {agent}: {blocked_url}",
                    )
            # Archive _d1.._d7 routes and /games.json?* must remain crawlable
            for preserved_url in (
                "https://playmaker.best/games/top_transfers_d1.html",
                "https://playmaker.best/es/games/top_transfers_d7.html",
                "https://playmaker.best/games.json?v=1",
            ):
                self.assertTrue(
                    self.parser.can_fetch(preserved_url, user_agent=agent),
                    f"Archive/catalog URL must remain allowed for {agent}: {preserved_url}",
                )

    def test_non_blocking_google_fonts_across_canonical_pages_and_templates(self):
        """Verify zero synchronous fonts.googleapis.com stylesheet tags remain outside <noscript>."""
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        url_nodes = self._load_sitemap_url_nodes()
        locs = [
            el.text.strip() for node in url_nodes for el in node.findall("sm:loc", ns) if el.text
        ]
        self.assertGreaterEqual(len(locs), 62, "Expected at least 62 canonical URLs in sitemap.xml")

        files_to_audit = []
        for loc in locs:
            rel = loc.replace("https://playmaker.best/", "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            files_to_audit.append(os.path.join(self.root_dir, rel))

        template_files = sorted(
            glob.glob(os.path.join(self.root_dir, "templates", "*_template.html"))
        )
        self.assertEqual(len(template_files), 14, "Expected 14 game templates")
        files_to_audit.extend(template_files)

        noscript_re = re.compile(r"<noscript\b[^>]*>.*?</noscript>", re.IGNORECASE | re.DOTALL)
        link_re = re.compile(r"<link\b[^>]*>", re.IGNORECASE | re.DOTALL)

        violations = []
        for fpath in files_to_audit:
            rel_path = os.path.relpath(fpath, self.root_dir)
            with open(fpath, encoding="utf-8") as fh:
                html_text = fh.read()
            without_noscript = noscript_re.sub("", html_text)
            for tag in link_re.findall(without_noscript):
                if "fonts.googleapis.com" not in tag:
                    continue
                if re.search(r'rel=["\']stylesheet["\']', tag, re.IGNORECASE):
                    has_print_media = bool(re.search(r'media=["\']print["\']', tag, re.IGNORECASE))
                    has_onload = bool(
                        re.search(r"onload=[\"'][^\"']*this\.media=", tag, re.IGNORECASE)
                    )
                    if not (has_print_media and has_onload):
                        violations.append(
                            f"{rel_path}: synchronous Google Fonts link: {tag.strip()}"
                        )

        self.assertEqual(
            violations,
            [],
            "Found render-blocking Google Fonts stylesheets:\n" + "\n".join(violations),
        )

    def test_firebase_json_hardening(self):
        """Verify firebase.json deploys from dist/ with minimal safety ignores, sets archive X-Robots-Tag, and defines required redirects."""
        from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS, ALLOWED_ROOT_FILES

        firebase_path = os.path.join(self.root_dir, "firebase.json")
        self.assertTrue(os.path.exists(firebase_path), "firebase.json must exist")
        with open(firebase_path, encoding="utf-8") as f:
            config = json.load(f)

        hosting = config.get("hosting", {})
        self.assertEqual(
            hosting.get("public"),
            "dist",
            "firebase.json hosting.public must be 'dist' (allowlist-staged output)",
        )

        ignore = set(hosting.get("ignore", []))
        expected_ignores = {
            "firebase.json",
            "**/.*",
            "**/node_modules/**",
        }
        missing_ignores = expected_ignores - ignore
        self.assertFalse(
            missing_ignores,
            f"firebase.json hosting.ignore missing entries: {sorted(missing_ignores)}",
        )

        # Internal files and directories must NOT be in the staging allowlist
        allowed_roots = set(ALLOWED_ROOT_FILES)
        allowed_dirs = set(ALLOWED_PUBLIC_DIRS)
        for internal_file in [
            "admin_tiktok.html",
            "puzzle_calendar_ledger.json",
            "tight_header_stadium.html",
            "package.json",
            "requirements.txt",
            "appsscript.json",
            "google-apps-script.js",
        ]:
            self.assertNotIn(
                internal_file,
                allowed_roots,
                f"Internal file must not be in hosting allowlist: {internal_file}",
            )
        for internal_dir in [
            "mockups",
            "video_engine",
            "gas",
            "gas_outreach",
            "docs",
            "scripts",
            "supabase",
            "templates",
            "tests",
            "data",
            "private",
            "reports",
        ]:
            self.assertNotIn(
                internal_dir,
                allowed_dirs,
                f"Internal directory must not be in hosting allowlist: {internal_dir}",
            )

        # Public assets must NOT be ignored
        for public_file in [
            "index.html",
            "manifest.json",
            "games.json",
            "llms.txt",
            "llms-full.txt",
            "sitemap.xml",
            "sw.js",
        ]:
            self.assertNotIn(
                public_file,
                ignore,
                f"Public file must not be ignored in firebase.json: {public_file}",
            )
            self.assertIn(
                public_file,
                allowed_roots,
                f"Public file must be in hosting allowlist: {public_file}",
            )

        # Verify X-Robots-Tag headers on EN and ES archive pages
        headers = hosting.get("headers", [])
        header_map = {
            h["source"]: {kv["key"]: kv["value"] for kv in h.get("headers", [])} for h in headers
        }
        self.assertEqual(
            header_map.get("/games/*_d[1-7].html", {}).get("X-Robots-Tag"),
            "noindex, follow",
            "EN archive pages must send X-Robots-Tag: noindex, follow",
        )
        self.assertEqual(
            header_map.get("/es/games/*_d[1-7].html", {}).get("X-Robots-Tag"),
            "noindex, follow",
            "ES archive pages must send X-Robots-Tag: noindex, follow",
        )
        self.assertEqual(
            header_map.get("/games/*_p*.html", {}).get("X-Robots-Tag"),
            "noindex, follow",
            "EN puzzle-numbered permalink pages must send X-Robots-Tag: noindex, follow",
        )
        self.assertEqual(
            header_map.get("/es/games/*_p*.html", {}).get("X-Robots-Tag"),
            "noindex, follow",
            "ES puzzle-numbered permalink pages must send X-Robots-Tag: noindex, follow",
        )

        # Verify Cache-Control revalidation headers on HTML and clean directory routes
        for html_source in (
            "**/*.html",
            "/",
            "/es/",
            "/leagues/**",
            "/es/ligas/**",
            "/guides/**",
            "/es/guias/**",
            "/answers/**",
            "/es/respuestas/**",
            "/trivia/**",
            "/es/trivia/**",
            "/clubs/**",
            "/nations/**",
            "/es/clubes/**",
            "/es/selecciones/**",
            "/play/**",
            "/es/jugar/**",
            "/awards/**",
            "/es/premios/**",
        ):
            self.assertEqual(
                header_map.get(html_source, {}).get("Cache-Control"),
                "public, max-age=0, must-revalidate",
                f"Clean HTML route {html_source} must send Cache-Control: public, max-age=0, must-revalidate",
            )
        # Verify static asset cache headers remain intact and chunks override the 24h default
        header_sources = [h["source"] for h in headers if "source" in h]
        self.assertEqual(
            header_map.get("/games/catalog/**", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/**/*.@(css|js)", {}).get("Cache-Control"),
            "public, max-age=86400",
        )
        self.assertEqual(
            header_map.get("/games/chunks/**", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
            "/games/chunks/** must send 1-year immutable Cache-Control",
        )
        self.assertGreater(
            header_sources.index("/games/chunks/**"),
            header_sources.index("/games/**/*.@(css|js)"),
            "/games/chunks/** header rule must appear after /games/**/*.@(css|js) to override max-age=86400",
        )
        for discovery_source in (
            "/games.json",
            "/sitemap*.xml",
            "/robots.txt",
            "/llms.txt",
            "/llms-full.txt",
            "/manifest.json",
            "/es/manifest.json",
        ):
            self.assertEqual(
                header_map.get(discovery_source, {}).get("Cache-Control"),
                "public, max-age=300, stale-while-revalidate=86400",
                f"Discovery file {discovery_source} must send Cache-Control: public, max-age=300, stale-while-revalidate=86400",
            )
        for sitemap_path in ("/sitemap.xml", "/sitemap-core.xml", "/sitemap-archive.xml"):
            self.assertTrue(
                fnmatch.fnmatch(sitemap_path, "/sitemap*.xml"),
                f"{sitemap_path} must match /sitemap*.xml cache header glob",
            )
            self.assertTrue(
                os.path.isfile(os.path.join(self.root_dir, sitemap_path.lstrip("/"))),
                f"Expected sitemap file {sitemap_path} to exist on disk",
            )

        # Verify 301 clean-URL, subdirectory index.html regex, and template redirects
        redirects = hosting.get("redirects", [])
        redirect_by_source = {
            r["source"]: (r["destination"], r.get("type"), idx)
            for idx, r in enumerate(redirects)
            if "source" in r
        }
        regex_redirects = [
            (r["regex"], r["destination"], r.get("type"), idx)
            for idx, r in enumerate(redirects)
            if "regex" in r
        ]
        subdir_index_matches = [
            entry for entry in regex_redirects if entry[0] == r"^/(.+)/index\.html$"
        ]
        self.assertEqual(
            len(subdir_index_matches),
            1,
            "firebase.json must define a regex 301 redirect for subdirectory index.html paths",
        )
        subdir_regex, subdir_dest, subdir_type, _ = subdir_index_matches[0]
        self.assertEqual(subdir_dest, "/:1/")
        self.assertEqual(subdir_type, 301)
        compiled_subdir_re = re.compile(subdir_regex)
        for sample_path, expected_group in (
            ("/leagues/premier-league/index.html", "leagues/premier-league"),
            ("/es/ligas/la-liga/index.html", "es/ligas/la-liga"),
            ("/guides/index.html", "guides"),
            ("/es/guias/index.html", "es/guias"),
            ("/answers/index.html", "answers"),
            ("/es/respuestas/index.html", "es/respuestas"),
            ("/trivia/index.html", "trivia"),
            ("/es/trivia/index.html", "es/trivia"),
        ):
            m = compiled_subdir_re.match(sample_path)
            self.assertIsNotNone(m, f"Subdirectory redirect regex must match {sample_path}")
            self.assertEqual(m.group(1), expected_group)
        self.assertIsNone(
            compiled_subdir_re.match("/index.html"),
            "Subdirectory redirect regex must not match root /index.html",
        )

        trust_extless_routes = (
            "/report-bug",
            "/contact",
            "/about",
            "/privacy",
            "/terms",
            "/marketing",
            "/es/report-bug",
            "/es/contact",
            "/es/about",
            "/es/privacy",
            "/es/terms",
            "/es/marketing",
        )
        play_root_routes = (
            "/play",
            "/play/",
            "/es/jugar",
            "/es/jugar/",
        )
        parent_hub_routes = (
            "/es/ligas/world-cup",
            "/es/ligas/world-cup/",
        )
        game_extless_routes = tuple(
            path for slug in self.live_slugs for path in (f"/games/{slug}", f"/es/games/{slug}")
        )
        self.assertEqual(len(game_extless_routes), 28, "Expected 14 EN + 14 ES game routes")

        expected_redirects = {
            "/index.html": "/",
            "/es/index.html": "/es/",
            "/report-bug": "/report-bug.html",
            "/contact": "/contact.html",
            "/about": "/about.html",
            "/privacy": "/privacy.html",
            "/terms": "/terms.html",
            "/marketing": "/marketing.html",
            "/es/report-bug": "/es/report-bug.html",
            "/es/contact": "/es/contact.html",
            "/es/about": "/es/about.html",
            "/es/privacy": "/es/privacy.html",
            "/es/terms": "/es/terms.html",
            "/es/marketing": "/es/marketing.html",
            "/play": "/play/pass-and-play/",
            "/play/": "/play/pass-and-play/",
            "/es/jugar": "/es/jugar/pasa-y-juega/",
            "/es/jugar/": "/es/jugar/pasa-y-juega/",
            "/es/ligas/world-cup": "/es/ligas/mundial/",
            "/es/ligas/world-cup/": "/es/ligas/mundial/",
            "/templates/played_with_template.html": "/games/played_with.html",
            "/templates/this_and_that_template.html": "/games/this_and_that.html",
            "/templates/linem_up_template.html": "/games/linem_up.html",
            "/templates/teammates_template.html": "/games/teammates.html",
        }
        for slug in self.live_slugs:
            expected_redirects[f"/games/{slug}"] = f"/games/{slug}.html"
            expected_redirects[f"/es/games/{slug}"] = f"/es/games/{slug}.html"

        # Zero per-date hardcoded /answers/YYYY-MM-DD or /es/respuestas/YYYY-MM-DD source rules
        hardcoded_dated_sources = [
            src
            for src in redirect_by_source
            if re.fullmatch(r"/(?:answers|es/respuestas)/\d{4}-\d{2}-\d{2}/?", src)
        ]
        self.assertEqual(
            hardcoded_dated_sources,
            [],
            f"firebase.json must not contain per-date hardcoded archive redirects: {hardcoded_dated_sources}",
        )

        # Exactly 2 RE2 regex 301 rules for retired dated archives (EN -> /answers/, ES -> /es/respuestas/)
        retired_regex_rules = [
            r
            for r in redirects
            if "regex" in r and r.get("destination") in ("/answers/", "/es/respuestas/")
        ]
        self.assertEqual(
            len(retired_regex_rules),
            2,
            f"Expected exactly 2 RE2 regex rules for retired dated archives, got {retired_regex_rules}",
        )
        en_retired_rx = next(
            (
                re.compile(r["regex"])
                for r in retired_regex_rules
                if r["destination"] == "/answers/" and r.get("type") == 301
            ),
            None,
        )
        es_retired_rx = next(
            (
                re.compile(r["regex"])
                for r in retired_regex_rules
                if r["destination"] == "/es/respuestas/" and r.get("type") == 301
            ),
            None,
        )
        self.assertIsNotNone(
            en_retired_rx, "Missing EN RE2 301 regex rule for retired /answers/ dates"
        )
        self.assertIsNotNone(
            es_retired_rx, "Missing ES RE2 301 regex rule for retired /es/respuestas/ dates"
        )

        rewrites = hosting.get("rewrites", [])
        rewrite_sources = {r.get("source") for r in rewrites}
        for extless in trust_extless_routes + game_extless_routes:
            self.assertNotIn(
                extless,
                rewrite_sources,
                f"Extensionless route {extless} must use a 301 redirect instead of an HTTP 200 rewrite",
            )

        catch_all = redirect_by_source.get("/templates/**")
        self.assertIsNotNone(catch_all, "firebase.json must keep /templates/** catch-all redirect")
        catch_all_idx = catch_all[2]

        for source, expected_dest in expected_redirects.items():
            self.assertIn(source, redirect_by_source, f"Missing redirect for {source}")
            dest, rtype, idx = redirect_by_source[source]
            self.assertEqual(dest, expected_dest, f"Wrong redirect destination for {source}")
            self.assertEqual(rtype, 301, f"Redirect for {source} must be HTTP 301")
            if (
                source.startswith("/templates/")
                or source in trust_extless_routes
                or source in play_root_routes
                or source in parent_hub_routes
                or source in game_extless_routes
            ):
                self.assertLess(
                    idx,
                    catch_all_idx,
                    f"Redirect {source} must appear before /templates/** catch-all",
                )

        # Ensure /play, /es/jugar, and /es/ligas/world-cup root redirects do not intercept child or live awards hub routes
        for child_route in (
            "/play/pass-and-play/",
            "/es/jugar/pasa-y-juega/",
            "/awards/",
            "/es/premios/",
            "/awards/ballon-dor/",
            "/es/premios/balon-de-oro/",
        ):
            self.assertNotIn(
                child_route,
                redirect_by_source,
                f"Child route {child_route} must not be redirected by parent root rules",
            )
            for root_src in play_root_routes + parent_hub_routes:
                self.assertFalse(
                    fnmatch.fnmatch(child_route, root_src),
                    f"Redirect source {root_src} must not match child route {child_route}",
                )

        # Ensure zero redirects (exact or regex) intercept any retained dated archive directory on disk
        retained_dated_dirs = sorted(
            d
            for d in os.listdir(os.path.join(self.root_dir, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(self.root_dir, "answers", d, "index.html"))
        )
        # Verify pre-cutoff retired dates match the 2 RE2 regex rules
        if retained_dated_dirs:
            earliest_retained = date.fromisoformat(retained_dated_dirs[0])
            expired_sample = (earliest_retained - timedelta(days=1)).isoformat()
            for sample_d in (expired_sample, "2025-12-31", "2024-06-15"):
                self.assertIsNotNone(
                    en_retired_rx.match(f"/answers/{sample_d}"),
                    f"EN RE2 regex must match expired date /answers/{sample_d}",
                )
                self.assertIsNotNone(
                    en_retired_rx.match(f"/answers/{sample_d}/"),
                    f"EN RE2 regex must match expired date /answers/{sample_d}/",
                )
                self.assertIsNotNone(
                    es_retired_rx.match(f"/es/respuestas/{sample_d}"),
                    f"ES RE2 regex must match expired date /es/respuestas/{sample_d}",
                )
                self.assertIsNotNone(
                    es_retired_rx.match(f"/es/respuestas/{sample_d}/"),
                    f"ES RE2 regex must match expired date /es/respuestas/{sample_d}/",
                )

        regex_redirects = [re.compile(r["regex"]) for r in redirects if r.get("regex")]
        for d in retained_dated_dirs:
            for retained_path in (
                f"/answers/{d}",
                f"/answers/{d}/",
                f"/es/respuestas/{d}",
                f"/es/respuestas/{d}/",
            ):
                self.assertNotIn(
                    retained_path,
                    redirect_by_source,
                    f"firebase.json redirect must not intercept retained static archive {retained_path}",
                )
                for rx in regex_redirects:
                    self.assertIsNone(
                        rx.match(retained_path),
                        f"firebase.json regex {rx.pattern!r} must not intercept retained archive {retained_path}",
                    )

    def test_archive_and_daily_meta_robots_tags(self):
        """Verify zero static _d1-_d7 archive HTML files exist, firebase.json rewrites + X-Robots-Tag enforce noindex, follow, and daily pages keep index, follow."""
        archive_files = sorted(
            glob.glob(os.path.join(self.root_dir, "games", "*_d[1-7].html"))
            + glob.glob(os.path.join(self.root_dir, "es", "games", "*_d[1-7].html"))
            + glob.glob(os.path.join(self.root_dir, "pt", "games", "*_d[1-7].html"))
        )
        self.assertEqual(
            archive_files,
            [],
            f"Static _d1-_d7 archive HTML files must be replaced by firebase.json rewrites, found: {archive_files[:10]}",
        )

        with open(os.path.join(self.root_dir, "firebase.json"), encoding="utf-8") as f:
            fb_cfg = json.load(f)
        hosting = fb_cfg.get("hosting", {})
        rewrites = {
            (r.get("source"), r.get("destination"))
            for r in hosting.get("rewrites", [])
            if isinstance(r, dict)
        }
        noindex_header_sources = {
            h.get("source")
            for h in hosting.get("headers", [])
            if any(
                hdr.get("key") == "X-Robots-Tag" and hdr.get("value") == "noindex, follow"
                for hdr in h.get("headers", [])
            )
        }
        for expected_hdr_src in (
            "/games/*_d[1-7].html",
            "/es/games/*_d[1-7].html",
            "/pt/games/*_d[1-7].html",
        ):
            self.assertIn(expected_hdr_src, noindex_header_sources)

        with open(os.path.join(self.root_dir, "games.json"), encoding="utf-8") as f:
            games = json.load(f)

        active_ids = [g["id"] for g in games if g.get("status") != "coming_soon"]
        self.assertGreaterEqual(len(active_ids), 10)
        for gid in active_ids:
            for prefix in ("/games", "/es/games", "/pt/games"):
                self.assertIn(
                    (f"{prefix}/{gid}_d*.html", f"{prefix}/{gid}.html"),
                    rewrites,
                    f"Missing dynamic _d*.html rewrite in firebase.json for {prefix}/{gid}",
                )
            for rel in (
                os.path.join("games", f"{gid}.html"),
                os.path.join("es", "games", f"{gid}.html"),
                os.path.join("pt", "games", f"{gid}.html"),
            ):
                fpath = os.path.join(self.root_dir, rel)
                self.assertTrue(os.path.exists(fpath), f"Daily game file missing: {fpath}")
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()
                self.assertRegex(
                    content,
                    r'<meta\s+name="robots"\s+content="index,\s*follow[^"]*"\s*/?>',
                    f"Daily game file must keep index, follow: {fpath}",
                )

    def test_sitemap_xml_structure_and_completeness(self):
        """Verify sitemap.xml index and child sitemaps are valid XML with all live EN/ES URLs, xhtml:link alternates, and fresh lastmod."""
        for child_name in ("sitemap-core.xml", "sitemap-archive.xml"):
            child_path = os.path.join(self.root_dir, child_name)
            self.assertTrue(os.path.exists(child_path), f"{child_name} must exist")
            with open(child_path, encoding="utf-8") as f:
                child_raw = f.read()
            self.assertIn(
                'xmlns:xhtml="http://www.w3.org/1999/xhtml"',
                child_raw,
                f"{child_name} must declare the xmlns:xhtml namespace",
            )

        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "xhtml": "http://www.w3.org/1999/xhtml",
        }
        url_nodes = self._load_sitemap_url_nodes()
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
            "https://playmaker.best/leagues/",
            "https://playmaker.best/leagues/premier-league/",
            "https://playmaker.best/leagues/la-liga/",
            "https://playmaker.best/leagues/champions-league/",
            "https://playmaker.best/leagues/serie-a/",
            "https://playmaker.best/leagues/bundesliga/",
            "https://playmaker.best/leagues/ligue-1/",
            "https://playmaker.best/leagues/world-cup/",
            "https://playmaker.best/guides/",
            "https://playmaker.best/guides/football-wordle-games/",
            "https://playmaker.best/guides/how-to-play/",
            "https://playmaker.best/guides/transfer-trivia-fact-check/",
            "https://playmaker.best/guides/more-or-less-strategy/",
            "https://playmaker.best/guides/transfer-destination-strategy/",
            "https://playmaker.best/guides/linem-up-strategy/",
            "https://playmaker.best/guides/top-transfers-strategy/",
            "https://playmaker.best/guides/club-connect-strategy/",
            "https://playmaker.best/guides/player-chain-strategy/",
            "https://playmaker.best/guides/teammates-strategy/",
            "https://playmaker.best/guides/top-scorers-strategy/",
            "https://playmaker.best/guides/this-and-that-strategy/",
            "https://playmaker.best/guides/played-with-strategy/",
            "https://playmaker.best/guides/passport-fc-strategy/",
            "https://playmaker.best/guides/anyone-but-strategy/",
            "https://playmaker.best/guides/daily-football-trivia-alternatives/",
            "https://playmaker.best/guides/2-player-football-trivia/",
            "https://playmaker.best/guides/football-trivia-mistakes/",
            *(
                f"https://playmaker.best{en_path}"
                for _, en_path, _ in __import__(
                    "scripts.jsonld_graph", fromlist=["CURATED_LEAGUE_MODE_ROUTES"]
                ).CURATED_LEAGUE_MODE_ROUTES
            ),
            *(
                f"https://playmaker.best{en_path}"
                for en_path, _ in __import__(
                    "scripts.build_entity_hubs", fromlist=["ALL_ENTITY_ROUTES"]
                ).ALL_ENTITY_ROUTES
            ),
            *(
                f"https://playmaker.best{en_path}"
                for en_path, _ in __import__(
                    "scripts.build_play_modifier_hubs", fromlist=["PLAY_MODIFIER_ROUTES"]
                ).PLAY_MODIFIER_ROUTES
            ),
            "https://playmaker.best/trivia/",
            "https://playmaker.best/answers/",
        ]
        es_content_hub_urls = [
            "https://playmaker.best/es/ligas/",
            "https://playmaker.best/es/ligas/premier-league/",
            "https://playmaker.best/es/ligas/la-liga/",
            "https://playmaker.best/es/ligas/champions-league/",
            "https://playmaker.best/es/ligas/serie-a/",
            "https://playmaker.best/es/ligas/bundesliga/",
            "https://playmaker.best/es/ligas/ligue-1/",
            "https://playmaker.best/es/ligas/mundial/",
            "https://playmaker.best/es/guias/",
            "https://playmaker.best/es/guias/juegos-wordle-futbol/",
            "https://playmaker.best/es/guias/como-jugar/",
            "https://playmaker.best/es/guias/verificacion-datos-fichajes/",
            "https://playmaker.best/es/guias/estrategia-mas-o-menos/",
            "https://playmaker.best/es/guias/estrategia-destino-de-fichaje/",
            "https://playmaker.best/es/guias/estrategia-once-inicial/",
            "https://playmaker.best/es/guias/estrategia-top-fichajes/",
            "https://playmaker.best/es/guias/estrategia-conexion-de-clubes/",
            "https://playmaker.best/es/guias/estrategia-cadena-de-jugadores/",
            "https://playmaker.best/es/guias/estrategia-companeros/",
            "https://playmaker.best/es/guias/estrategia-maximos-goleadores/",
            "https://playmaker.best/es/guias/estrategia-esto-y-aquello/",
            "https://playmaker.best/es/guias/estrategia-jugo-con/",
            "https://playmaker.best/es/guias/estrategia-pasaporte-fc/",
            "https://playmaker.best/es/guias/estrategia-cualquiera-menos/",
            "https://playmaker.best/es/guias/alternativas-trivia-futbol-diaria/",
            "https://playmaker.best/es/guias/trivia-futbol-2-jugadores/",
            "https://playmaker.best/es/guias/errores-trivia-futbol/",
            *(
                f"https://playmaker.best{es_path}"
                for _, _, es_path in __import__(
                    "scripts.jsonld_graph", fromlist=["CURATED_LEAGUE_MODE_ROUTES"]
                ).CURATED_LEAGUE_MODE_ROUTES
            ),
            *(
                f"https://playmaker.best{es_path}"
                for _, es_path in __import__(
                    "scripts.build_entity_hubs", fromlist=["ALL_ENTITY_ROUTES"]
                ).ALL_ENTITY_ROUTES
            ),
            *(
                f"https://playmaker.best{es_path}"
                for _, es_path in __import__(
                    "scripts.build_play_modifier_hubs", fromlist=["PLAY_MODIFIER_ROUTES"]
                ).PLAY_MODIFIER_ROUTES
            ),
            "https://playmaker.best/es/trivia/",
            "https://playmaker.best/es/respuestas/",
        ]
        utility_urls = [
            "https://playmaker.best/about.html",
            "https://playmaker.best/es/about.html",
            "https://playmaker.best/contact.html",
            "https://playmaker.best/es/contact.html",
            "https://playmaker.best/marketing.html",
            "https://playmaker.best/es/marketing.html",
            "https://playmaker.best/report-bug.html",
            "https://playmaker.best/es/report-bug.html",
            "https://playmaker.best/privacy.html",
            "https://playmaker.best/es/privacy.html",
            "https://playmaker.best/terms.html",
            "https://playmaker.best/es/terms.html",
        ]
        dated_dirs = sorted(
            d
            for d in os.listdir(os.path.join(self.root_dir, "answers"))
            if re.match(r"^\d{4}-\d{2}-\d{2}$", d)
            and os.path.isfile(os.path.join(self.root_dir, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "es", "respuestas", d, "index.html"))
        )
        self.assertGreaterEqual(
            len(dated_dirs), 7, f"Expected at least 7 dated archive dirs, got {dated_dirs}"
        )
        self.assertLessEqual(
            len(dated_dirs), 90, f"Expected at most 90 dated archive dirs, got {len(dated_dirs)}"
        )
        en_dated_urls = [f"https://playmaker.best/answers/{d}/" for d in dated_dirs]
        es_dated_urls = [f"https://playmaker.best/es/respuestas/{d}/" for d in dated_dirs]
        pt_dated_urls = [f"https://playmaker.best/pt/respostas/{d}/" for d in dated_dirs]
        for d in dated_dirs:
            for dated_url in (
                f"https://playmaker.best/answers/{d}/",
                f"https://playmaker.best/es/respuestas/{d}/",
                f"https://playmaker.best/pt/respostas/{d}/",
            ):
                if dated_url in urls_by_loc:
                    self.assertEqual(
                        urls_by_loc[dated_url]["lastmod"],
                        d,
                        f"Dated archive {dated_url} must keep immutable lastmod {d}",
                    )

        latam_en_es_urls = [
            "https://playmaker.best/leagues/brasileirao/",
            "https://playmaker.best/es/ligas/brasileirao/",
            "https://playmaker.best/leagues/copa-libertadores/",
            "https://playmaker.best/es/ligas/copa-libertadores/",
        ]
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN

        pt_pilot_urls = [
            "https://playmaker.best/pt/",
            "https://playmaker.best/pt/ligas/",
            "https://playmaker.best/pt/clubes/",
            "https://playmaker.best/pt/selecoes/",
            "https://playmaker.best/pt/guias/",
            "https://playmaker.best/pt/guias/jogos-wordle-futebol/",
            "https://playmaker.best/pt/guias/como-jogar/",
            "https://playmaker.best/pt/guias/verificacao-dados-transferencias/",
            "https://playmaker.best/pt/guias/alternativas-trivia-futebol-diaria/",
            "https://playmaker.best/pt/guias/trivia-futebol-2-jogadores/",
            "https://playmaker.best/pt/respostas/",
            "https://playmaker.best/pt/trivia/",
            "https://playmaker.best/pt/premios/",
            "https://playmaker.best/pt/premios/bola-de-ouro/",
            "https://playmaker.best/pt/premios/campeoes-champions-league/",
            "https://playmaker.best/pt/premios/campeoes-copa-do-mundo/",
            "https://playmaker.best/pt/jogar/passa-e-joga/",
            "https://playmaker.best/pt/jogar/desafio-online/",
            "https://playmaker.best/pt/jogar/pratica/",
            "https://playmaker.best/pt/jogar/criar/",
            "https://playmaker.best/pt/games/top_transfers.html",
            "https://playmaker.best/pt/games/transfer_destination.html",
            "https://playmaker.best/pt/games/top_scorers.html",
            "https://playmaker.best/pt/games/club_connect.html",
            "https://playmaker.best/pt/games/player_chain.html",
            "https://playmaker.best/pt/games/played_with.html",
            "https://playmaker.best/pt/games/passport_fc.html",
            "https://playmaker.best/pt/games/this_and_that.html",
            "https://playmaker.best/pt/games/anyone_but.html",
            "https://playmaker.best/pt/games/linem_up.html",
            "https://playmaker.best/pt/games/teammates.html",
            "https://playmaker.best/pt/games/more_or_less.html",
            "https://playmaker.best/pt/games/footy_grid.html",
            "https://playmaker.best/pt/games/career_flight.html",
            "https://playmaker.best/pt/ligas/premier-league/",
            "https://playmaker.best/pt/ligas/la-liga/",
            "https://playmaker.best/pt/ligas/champions-league/",
            "https://playmaker.best/pt/ligas/serie-a/",
            "https://playmaker.best/pt/ligas/bundesliga/",
            "https://playmaker.best/pt/ligas/ligue-1/",
            "https://playmaker.best/pt/ligas/copa-do-mundo/",
            "https://playmaker.best/pt/ligas/europa-league/",
            "https://playmaker.best/pt/ligas/brasileirao/",
            "https://playmaker.best/pt/ligas/copa-libertadores/",
            *(
                f"https://playmaker.best{pt_p}"
                for _, _, pt_p in __import__(
                    "scripts.build_entity_hubs", fromlist=["PT_PILOT_ENTITY_ROUTES"]
                ).PT_PILOT_ENTITY_ROUTES
            ),
            "https://playmaker.best/pt/about.html",
            "https://playmaker.best/pt/contact.html",
            "https://playmaker.best/pt/report-bug.html",
            "https://playmaker.best/pt/privacy.html",
            "https://playmaker.best/pt/terms.html",
            "https://playmaker.best/pt/marketing.html",
            *(f"https://playmaker.best{pt_p}" for pt_p in CURATED_LEAGUE_MODE_PT_BY_EN.values()),
        ]
        expected_pages = (
            ["https://playmaker.best/"]
            + en_game_urls
            + en_content_hub_urls
            + en_dated_urls
            + ["https://playmaker.best/es/"]
            + es_game_urls
            + es_content_hub_urls
            + es_dated_urls
            + latam_en_es_urls
            + pt_pilot_urls
            + pt_dated_urls
            + utility_urls
        )

        self.assertEqual(
            len(urls_by_loc),
            len(expected_pages),
            f"Sitemap must contain exactly {len(expected_pages)} canonical URLs (got {len(urls_by_loc)})",
        )

        # Ensure zero back-in-time or permalink archive URLs leak into sitemap.xml
        for loc in urls_by_loc:
            self.assertNotRegex(
                loc,
                r"_(?:d|p)\d+\.html$",
                f"Archive or permalink URL must not appear in sitemap.xml: {loc}",
            )

        # Verify every expected URL exists, is crawlable, has a valid file on disk, and valid lastmod
        daily_urls = (
            {"https://playmaker.best/", "https://playmaker.best/es/"}
            | set(en_game_urls)
            | set(es_game_urls)
            | {"https://playmaker.best/answers/", "https://playmaker.best/es/respuestas/"}
        )
        daily_dates = set()
        for expected in expected_pages:
            self.assertIn(expected, urls_by_loc, f"Sitemap missing canonical URL: {expected}")
            self.assertTrue(
                self.parser.can_fetch(expected), f"Sitemap URL must be crawlable: {expected}"
            )

            lastmod = urls_by_loc[expected]["lastmod"]
            self.assertRegex(
                lastmod,
                r"^\d{4}-\d{2}-\d{2}$",
                f"Invalid lastmod format for {expected}: {lastmod}",
            )
            if expected in daily_urls:
                daily_dates.add(lastmod)

            # Verify local file exists on disk
            rel_path = expected.replace("https://playmaker.best/", "")
            if not rel_path or rel_path.endswith("/"):
                local_file = os.path.join(self.root_dir, rel_path, "index.html")
            else:
                local_file = os.path.join(self.root_dir, rel_path)
            self.assertTrue(
                os.path.exists(local_file), f"Target file for sitemap URL must exist: {local_file}"
            )

        self.assertEqual(
            len(daily_dates),
            1,
            f"All daily sitemap entries must share one build date, got {daily_dates}",
        )

        # Verify bidirectional xhtml:link alternates on EN, ES & PT-BR hubs
        expected_hub_alts = {
            "en": "https://playmaker.best/",
            "es": "https://playmaker.best/es/",
            "pt-BR": "https://playmaker.best/pt/",
            "x-default": "https://playmaker.best/",
        }
        for hub_url in (
            "https://playmaker.best/",
            "https://playmaker.best/es/",
            "https://playmaker.best/pt/",
        ):
            self.assertEqual(
                urls_by_loc[hub_url]["alternates"],
                expected_hub_alts,
                f"Invalid xhtml:link alternates for hub {hub_url}",
            )

        # Verify bidirectional xhtml:link alternates on all EN, ES & PT-BR pilot game URLs
        pt_pilot_slugs = set(fetch_daily.PT_PILOT_GAME_IDS)
        for slug in self.live_slugs:
            en_url = f"https://playmaker.best/games/{slug}.html"
            es_url = f"https://playmaker.best/es/games/{slug}.html"
            expected_game_alts = {"en": en_url, "es": es_url, "x-default": en_url}
            if slug in pt_pilot_slugs:
                expected_game_alts["pt-BR"] = f"https://playmaker.best/pt/games/{slug}.html"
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
            if slug in pt_pilot_slugs:
                pt_url = f"https://playmaker.best/pt/games/{slug}.html"
                self.assertEqual(
                    urls_by_loc[pt_url]["alternates"],
                    expected_game_alts,
                    f"Invalid xhtml:link alternates for PT game {pt_url}",
                )

    def test_generate_sitemap_xml_uses_utc_today_and_excludes_coming_soon(self):
        """Verify fetch_daily.generate_sitemap_xml emits today's UTC date on daily entries and skips coming_soon."""
        today_utc = datetime.now(UTC).strftime("%Y-%m-%d")
        sample_games = self.games + [
            {"id": "future_unreleased_mode", "name": "Future Mode", "status": "coming_soon"}
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = fetch_daily.generate_sitemap_xml(sample_games, root_dir=tmpdir)
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            url_nodes = self._load_sitemap_url_nodes(out_path)
            locs = {
                n.findtext("sm:loc", namespaces=ns): n.findtext("sm:lastmod", namespaces=ns)
                for n in url_nodes
            }
            self.assertNotIn("https://playmaker.best/games/future_unreleased_mode.html", locs)
            self.assertEqual(locs["https://playmaker.best/"], today_utc)
            self.assertEqual(locs["https://playmaker.best/es/"], today_utc)
            for slug in self.live_slugs:
                self.assertEqual(locs[f"https://playmaker.best/games/{slug}.html"], today_utc)
                self.assertEqual(locs[f"https://playmaker.best/es/games/{slug}.html"], today_utc)

    def test_generate_sitemap_xml_discovers_90_day_retained_archives_with_immutable_lastmod(self):
        """Verify generate_sitemap_xml publishes retained dated archives within 90 days, skips expired ones, and leaks zero _d1-_d7 files."""
        base_dt = date.fromisoformat("2027-03-15")
        retained_offsets = (1, 3, 7, 15, 30, 60, 90)
        expired_offsets = (91, 120)
        retained_dates = [(base_dt - timedelta(days=d)).isoformat() for d in retained_offsets]
        expired_dates = [(base_dt - timedelta(days=d)).isoformat() for d in expired_offsets]

        with tempfile.TemporaryDirectory() as tmpdir:
            for d_str in retained_dates + expired_dates:
                for rel in (
                    os.path.join("answers", d_str),
                    os.path.join("es", "respuestas", d_str),
                    os.path.join("pt", "respostas", d_str),
                ):
                    p = os.path.join(tmpdir, rel)
                    os.makedirs(p, exist_ok=True)
                    with open(os.path.join(p, "index.html"), "w", encoding="utf-8") as f:
                        f.write("<html></html>")
            # Create playable _d1.._d7 archive clones to ensure they never leak into sitemap.xml
            for d in range(1, 8):
                for rel_dir in ("games", os.path.join("es", "games"), os.path.join("pt", "games")):
                    os.makedirs(os.path.join(tmpdir, rel_dir), exist_ok=True)
                    with open(
                        os.path.join(tmpdir, rel_dir, f"top_transfers_d{d}.html"),
                        "w",
                        encoding="utf-8",
                    ) as f:
                        f.write("<html></html>")

            out_path = fetch_daily.generate_sitemap_xml(
                self.games, root_dir=tmpdir, build_date=base_dt.isoformat()
            )
            ns = {
                "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
                "xhtml": "http://www.w3.org/1999/xhtml",
            }
            url_nodes = self._load_sitemap_url_nodes(out_path)
            core_nodes = (
                ET.parse(os.path.join(tmpdir, "sitemap-core.xml")).getroot().findall("sm:url", ns)
            )
            archive_nodes = (
                ET.parse(os.path.join(tmpdir, "sitemap-archive.xml"))
                .getroot()
                .findall("sm:url", ns)
            )
            self.assertEqual(len(core_nodes), 647)
            self.assertEqual(len(archive_nodes), 3 * len(retained_dates))
            self.assertEqual(len(url_nodes), 647 + 3 * len(retained_dates))

            by_loc = {}
            for node in url_nodes:
                loc = node.findtext("sm:loc", default="", namespaces=ns).strip()
                lm = node.findtext("sm:lastmod", default="", namespaces=ns).strip()
                alts = {
                    link.attrib.get("hreflang"): link.attrib.get("href")
                    for link in node.findall("xhtml:link", ns)
                    if link.attrib.get("rel") == "alternate"
                }
                by_loc[loc] = (lm, alts)
                self.assertNotRegex(loc, r"_d[1-7]\.html$")

            for d_str in retained_dates:
                en_url = f"https://playmaker.best/answers/{d_str}/"
                es_url = f"https://playmaker.best/es/respuestas/{d_str}/"
                pt_url = f"https://playmaker.best/pt/respostas/{d_str}/"
                expected_alts = {"en": en_url, "es": es_url, "pt-BR": pt_url, "x-default": en_url}
                self.assertIn(en_url, by_loc)
                self.assertIn(es_url, by_loc)
                self.assertIn(pt_url, by_loc)
                self.assertEqual(by_loc[en_url][0], d_str)
                self.assertEqual(by_loc[es_url][0], d_str)
                self.assertEqual(by_loc[pt_url][0], d_str)
                self.assertEqual(by_loc[en_url][1], expected_alts)
                self.assertEqual(by_loc[es_url][1], expected_alts)
                self.assertEqual(by_loc[pt_url][1], expected_alts)

            for d_str in expired_dates:
                self.assertNotIn(f"https://playmaker.best/answers/{d_str}/", by_loc)
                self.assertNotIn(f"https://playmaker.best/es/respuestas/{d_str}/", by_loc)
                self.assertNotIn(f"https://playmaker.best/pt/respostas/{d_str}/", by_loc)

    def test_static_hub_and_legal_pages_list_all_live_modes(self):
        """Verify index.html, es/index.html, privacy.html, and terms.html statically list all live modes."""
        for rel_path, lang in (("index.html", "en"), ("es/index.html", "es")):
            fpath = os.path.join(self.root_dir, rel_path)
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            noscript_blocks = re.findall(
                r"<noscript>([\s\S]*?)</noscript>", content, flags=re.IGNORECASE
            )
            self.assertTrue(noscript_blocks, f"{rel_path} missing <noscript> block")
            noscript_html = "\n".join(noscript_blocks)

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
                expected_name = html_lib.escape(
                    g["name_es"] if lang == "es" else g["name"], quote=False
                )
                self.assertIn(href, noscript_html, f"{rel_path} <noscript> missing {gid}")
                self.assertIn(href, table_html, f"{rel_path} rules table missing {gid}")
                self.assertIn(href, footer_html, f"{rel_path} <footer> missing {gid}")
                self.assertIn(
                    expected_name,
                    footer_html,
                    f"{rel_path} <footer> missing localized name for {gid}",
                )

        for legal_file in ("privacy.html", "terms.html"):
            fpath = os.path.join(self.root_dir, legal_file)
            with open(fpath, encoding="utf-8") as f:
                content = f.read()
            footer_match = re.search(r"<footer\b[\s\S]*?</footer>", content, flags=re.IGNORECASE)
            self.assertIsNotNone(footer_match, f"{legal_file} missing <footer>")
            footer_html = footer_match.group(0)
            self.assertIn(
                "fa-footer-links", footer_html, f"{legal_file} footer must use .fa-footer-links"
            )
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

            for lang, rel_path in (
                ("en", f"games/{current_id}.html"),
                ("es", f"es/games/{current_id}.html"),
            ):
                fpath = os.path.join(self.root_dir, rel_path)
                self.assertTrue(os.path.exists(fpath), f"Missing compiled page: {rel_path}")
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()

                # Strip <script> tags so we strictly verify static crawler-visible HTML
                static_html = re.sub(
                    r"<script\b[^>]*>[\s\S]*?</script>", "", content, flags=re.IGNORECASE
                )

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
                self.assertIsNotNone(
                    footer_match, f"{rel_path} missing static footer sibling links block"
                )
                footer_html = footer_match.group(1)
                self.assertIn('class="fa-footer-links mt-2"', footer_html)

                # Must not self-link inside sibling blocks
                self.assertNotIn(
                    f'href="{current_id}.html"',
                    sugg_html,
                    f"{rel_path} suggestions must not self-link",
                )
                self.assertNotIn(
                    f'href="{current_id}.html"',
                    footer_html,
                    f"{rel_path} footer must not self-link",
                )

                for sib in siblings:
                    sib_id = sib["id"]
                    sib_name = html_lib.escape(
                        sib["name_es"] if lang == "es" else sib["name"], quote=False
                    )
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
        with open(four_o_four, encoding="utf-8") as f:
            content = f.read()

        self.assertIn('content="noindex, follow"', content, "404 page must have noindex, follow")
        self.assertIn("dark", content, "404 page must match site dark theme")
        self.assertIn(
            "games/top_transfers.html", content, "404 page should provide links to top game modes"
        )

    def test_viewports_allow_user_zoom(self):
        """Verify no HTML templates or game modes disable accessibility zoom."""
        import glob

        html_files = glob.glob(os.path.join(self.root_dir, "templates", "*.html")) + [
            os.path.join(self.root_dir, "index.html"),
            os.path.join(self.root_dir, "es", "index.html"),
        ]

        for fpath in html_files:
            with open(fpath, encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "user-scalable=no",
                content,
                f"File {fpath} must not disable user-scalable for mobile SEO accessibility",
            )
            self.assertNotIn(
                "maximum-scale=1.0",
                content,
                f"File {fpath} must not restrict maximum-scale for mobile SEO accessibility",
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
            os.path.join(self.root_dir, "contact.html"),
            os.path.join(self.root_dir, "es", "contact.html"),
            os.path.join(self.root_dir, "privacy.html"),
            os.path.join(self.root_dir, "es", "privacy.html"),
            os.path.join(self.root_dir, "terms.html"),
            os.path.join(self.root_dir, "es", "terms.html"),
        ] + glob.glob(os.path.join(self.root_dir, "templates", "*.html"))

        for fpath in check_files:
            with open(fpath, encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "https://fonts.googleapis.com",
                content,
                f"File {fpath} must not reference external fonts.googleapis.com",
            )
            self.assertNotIn(
                "https://fonts.gstatic.com",
                content,
                f"File {fpath} must not reference external fonts.gstatic.com",
            )
            self.assertIn(
                'rel="preload" as="font" type="font/woff2"',
                content,
                f"File {fpath} missing self-hosted WOFF2 font preload",
            )

    def test_spanish_faq_schema_validity(self):
        """Verify es/index.html FAQPage schema has valid @type: Question entries."""
        import json

        es_index = os.path.join(self.root_dir, "es", "index.html")
        with open(es_index, encoding="utf-8") as f:
            content = f.read()

        match = re.search(r'<script type="application/ld\+json">([\s\S]*?)</script>', content)
        self.assertIsNotNone(match, "JSON-LD script must exist in es/index.html")
        data = json.loads(match.group(1))

        faq_nodes = [item for item in data.get("@graph", []) if item.get("@type") == "FAQPage"]
        self.assertEqual(len(faq_nodes), 1, "Must contain exactly one FAQPage node")

        main_entities = faq_nodes[0].get("mainEntity", [])
        self.assertGreater(len(main_entities), 3, "FAQPage must contain question entities")
        for q in main_entities:
            self.assertEqual(
                q.get("@type"),
                "Question",
                f"Every FAQ entry must have @type: Question, got {q.get('@type')}",
            )
            self.assertTrue(bool(q.get("name")), "Question name must not be empty")
            self.assertTrue(
                bool(q.get("acceptedAnswer", {}).get("text")),
                "Question acceptedAnswer must have text",
            )

    def test_canonical_metadata_lengths_and_hreflang(self):
        """Verify all canonical sitemap URLs satisfy title/description length bounds and hreflang rules."""
        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "xhtml": "http://www.w3.org/1999/xhtml",
        }
        url_nodes = self._load_sitemap_url_nodes()
        dated_dirs = [
            d
            for d in os.listdir(os.path.join(self.root_dir, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(self.root_dir, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "pt", "respostas", d, "index.html"))
        ]
        expected_canonical_count = 647 + 3 * len(dated_dirs)
        self.assertEqual(
            len(url_nodes),
            expected_canonical_count,
            f"Expected {expected_canonical_count} canonical URLs in sitemap.xml, found {len(url_nodes)}",
        )

        for node in url_nodes:
            loc = node.findtext("sm:loc", default="", namespaces=ns).strip()
            rel_path = loc.replace("https://playmaker.best/", "")
            if not rel_path or rel_path.endswith("/"):
                local_file = os.path.join(self.root_dir, rel_path, "index.html")
            else:
                local_file = os.path.join(self.root_dir, rel_path)

            self.assertTrue(
                os.path.exists(local_file), f"Missing local file for {loc}: {local_file}"
            )
            with open(local_file, encoding="utf-8") as f:
                content = f.read()

            title_match = re.search(
                r"<title\b[^>]*>(.*?)</title>", content, flags=re.IGNORECASE | re.DOTALL
            )
            self.assertIsNotNone(title_match, f"Missing <title> in {local_file}")
            title_text = html_lib.unescape(title_match.group(1)).strip()
            self.assertGreater(len(title_text), 0, f"Empty <title> in {local_file}")
            self.assertLessEqual(
                len(title_text),
                60,
                f"<title> too long ({len(title_text)} > 60 chars) in {local_file}: {title_text!r}",
            )

            desc_value = None
            for meta_tag in re.findall(r"<meta\b[^>]*>", content, flags=re.IGNORECASE):
                name_m = re.search(
                    r'\bname\s*=\s*["\']description["\']', meta_tag, flags=re.IGNORECASE
                )
                if name_m:
                    content_m = re.search(
                        r'\bcontent\s*=\s*"([^"]*)"', meta_tag, flags=re.IGNORECASE
                    )
                    if not content_m:
                        content_m = re.search(
                            r"\bcontent\s*=\s*'([^']*)'", meta_tag, flags=re.IGNORECASE
                        )
                    if content_m:
                        desc_value = html_lib.unescape(content_m.group(1)).strip()
                        break

            self.assertIsNotNone(desc_value, f'Missing <meta name="description"> in {local_file}')
            self.assertGreaterEqual(
                len(desc_value),
                100,
                f'<meta name="description"> too short ({len(desc_value)} < 100 chars) in {local_file}: {desc_value!r}',
            )
            self.assertLessEqual(
                len(desc_value),
                160,
                f'<meta name="description"> too long ({len(desc_value)} > 160 chars) in {local_file}: {desc_value!r}',
            )

            hreflangs = {}
            for link_tag in re.findall(r"<link\b[^>]*>", content, flags=re.IGNORECASE):
                if not re.search(r'\brel\s*=\s*["\']alternate["\']', link_tag, flags=re.IGNORECASE):
                    continue
                hl_m = re.search(
                    r'\bhreflang\s*=\s*["\']([^"\']+)["\']', link_tag, flags=re.IGNORECASE
                )
                href_m = re.search(
                    r'\bhref\s*=\s*["\']([^"\']+)["\']', link_tag, flags=re.IGNORECASE
                )
                if hl_m and href_m:
                    hreflangs[hl_m.group(1).strip()] = href_m.group(1).strip()

            self.assertIn("en", hreflangs, f"Missing hreflang='en' in {local_file}")
            self.assertIn("es", hreflangs, f"Missing hreflang='es' on bilingual page {local_file}")
            self.assertIn("x-default", hreflangs, f"Missing hreflang='x-default' in {local_file}")

    def test_compiled_game_pages_have_static_hub_guide_and_contact_links(self):
        """Verify all compiled EN and ES game pages have static contact, 7 league hub, and 2 guide links outside <script>."""
        en_hub_and_guide_links = [
            ("/leagues/premier-league/", "Premier League Trivia"),
            ("/leagues/la-liga/", "La Liga Trivia"),
            ("/leagues/champions-league/", "Champions League Trivia"),
            ("/leagues/serie-a/", "Serie A Trivia"),
            ("/leagues/bundesliga/", "Bundesliga Trivia"),
            ("/leagues/ligue-1/", "Ligue 1 Trivia"),
            ("/leagues/world-cup/", "World Cup Trivia"),
            ("/guides/", "All Guides"),
            ("/guides/football-wordle-games/", "Football Wordle Guide"),
            ("/guides/how-to-play/", "How to Play"),
        ]
        es_hub_and_guide_links = [
            ("/es/ligas/premier-league/", "Premier League"),
            ("/es/ligas/la-liga/", "LaLiga / La Liga"),
            ("/es/ligas/champions-league/", "Champions League"),
            ("/es/ligas/serie-a/", "Serie A"),
            ("/es/ligas/bundesliga/", "Bundesliga"),
            ("/es/ligas/ligue-1/", "Ligue 1"),
            ("/es/ligas/mundial/", "Mundial"),
            ("/es/guias/", "Todas las Guías"),
            ("/es/guias/juegos-wordle-futbol/", "Juegos Wordle de Fútbol"),
            ("/es/guias/como-jugar/", "Cómo Jugar"),
        ]

        for game in self.live_games:
            gid = game["id"]
            for lang, rel_path, expected_contact_label, expected_links, forbidden_prefix in (
                ("en", f"games/{gid}.html", "Contact", en_hub_and_guide_links, "/es/ligas/"),
                ("es", f"es/games/{gid}.html", "Contacto", es_hub_and_guide_links, "/leagues/"),
            ):
                fpath = os.path.join(self.root_dir, rel_path)
                self.assertTrue(os.path.exists(fpath), f"Missing compiled page: {rel_path}")
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()

                static_html = re.sub(
                    r"<script\b[^>]*>[\s\S]*?</script>", "", content, flags=re.IGNORECASE
                )
                footer_match = re.search(
                    r"<footer\b[\s\S]*?</footer>", static_html, flags=re.IGNORECASE
                )
                self.assertIsNotNone(footer_match, f"{rel_path} missing <footer>")
                footer_html = footer_match.group(0)

                contact_pattern = (
                    rf'<a\s+href="\.\./contact\.html"[^>]*>{re.escape(expected_contact_label)}</a>'
                )
                self.assertRegex(
                    footer_html,
                    contact_pattern,
                    f"{rel_path} footer missing static ../contact.html link labeled '{expected_contact_label}'",
                )

                self.assertNotIn(
                    f'href="{forbidden_prefix}',
                    footer_html,
                    f"{rel_path} footer has cross-locale hub link prefix '{forbidden_prefix}'",
                )

                for href, label in expected_links:
                    self.assertIn(
                        f'href="{href}"',
                        footer_html,
                        f"{rel_path} footer missing static link to {href}",
                    )
                    self.assertIn(
                        f">{html_lib.escape(label, quote=False)}</a>",
                        footer_html,
                        f"{rel_path} footer missing localized label '{label}' for {href}",
                    )

    def test_all_eight_trust_pages_have_static_localized_game_hub_and_guide_links(self):
        """Verify all 8 EN and ES trust pages statically link all live games, 7 league hubs, and 2 guides."""
        en_hub_and_guide_links = [
            ("/leagues/premier-league/", "Premier League Trivia"),
            ("/leagues/la-liga/", "La Liga Trivia"),
            ("/leagues/champions-league/", "Champions League Trivia"),
            ("/leagues/serie-a/", "Serie A Trivia"),
            ("/leagues/bundesliga/", "Bundesliga Trivia"),
            ("/leagues/ligue-1/", "Ligue 1 Trivia"),
            ("/leagues/world-cup/", "World Cup Trivia"),
            ("/guides/", "All Guides"),
            ("/guides/football-wordle-games/", "Football Wordle Guide"),
            ("/guides/how-to-play/", "How to Play"),
        ]
        es_hub_and_guide_links = [
            ("/es/ligas/premier-league/", "Premier League"),
            ("/es/ligas/la-liga/", "LaLiga / La Liga"),
            ("/es/ligas/champions-league/", "Champions League"),
            ("/es/ligas/serie-a/", "Serie A"),
            ("/es/ligas/bundesliga/", "Bundesliga"),
            ("/es/ligas/ligue-1/", "Ligue 1"),
            ("/es/ligas/mundial/", "Mundial"),
            ("/es/guias/", "Todas las Guías"),
            ("/es/guias/juegos-wordle-futbol/", "Juegos Wordle de Fútbol"),
            ("/es/guias/como-jugar/", "Cómo Jugar"),
        ]

        trust_pages = (
            ("about.html", "en"),
            ("es/about.html", "es"),
            ("contact.html", "en"),
            ("es/contact.html", "es"),
            ("privacy.html", "en"),
            ("es/privacy.html", "es"),
            ("terms.html", "en"),
            ("es/terms.html", "es"),
        )

        for rel_path, lang in trust_pages:
            fpath = os.path.join(self.root_dir, *rel_path.split("/"))
            self.assertTrue(os.path.exists(fpath), f"Missing trust page: {rel_path}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            static_html = re.sub(
                r"<script\b[^>]*>[\s\S]*?</script>", "", content, flags=re.IGNORECASE
            )
            footer_match = re.search(
                r"<footer\b[\s\S]*?</footer>", static_html, flags=re.IGNORECASE
            )
            self.assertIsNotNone(footer_match, f"{rel_path} missing <footer>")
            footer_html = footer_match.group(0)

            for g in self.live_games:
                gid = g["id"]
                expected_name = html_lib.escape(
                    g["name_es"] if lang == "es" else g["name"], quote=False
                )
                self.assertIn(
                    f'href="games/{gid}.html"',
                    footer_html,
                    f"{rel_path} footer missing live game link games/{gid}.html",
                )
                self.assertIn(
                    f">{expected_name}</a>",
                    footer_html,
                    f"{rel_path} footer missing localized game label '{expected_name}'",
                )

            expected_links = es_hub_and_guide_links if lang == "es" else en_hub_and_guide_links
            forbidden_prefix = "/leagues/" if lang == "es" else "/es/ligas/"
            self.assertNotIn(
                f'href="{forbidden_prefix}',
                footer_html,
                f"{rel_path} footer has cross-locale hub link prefix '{forbidden_prefix}'",
            )
            for href, label in expected_links:
                self.assertIn(
                    f'href="{href}"',
                    footer_html,
                    f"{rel_path} footer missing static link to {href}",
                )
                self.assertIn(
                    f">{html_lib.escape(label, quote=False)}</a>",
                    footer_html,
                    f"{rel_path} footer missing localized label '{label}' for {href}",
                )

    def test_spanish_homepage_has_no_english_marketing_link(self):
        """Verify index.html links to marketing.html and es/index.html links to localized es/marketing.html (not ../marketing.html)."""
        with open(os.path.join(self.root_dir, "index.html"), encoding="utf-8") as f:
            en_html = f.read()
        self.assertIn(
            'href="marketing.html"',
            en_html,
            "index.html should link to indexable marketing.html in footer",
        )
        with open(os.path.join(self.root_dir, "es", "index.html"), encoding="utf-8") as f:
            es_html = f.read()
        self.assertIn(
            'href="marketing.html"',
            es_html,
            "es/index.html should link to localized es/marketing.html in footer",
        )
        self.assertNotIn(
            'href="../marketing.html"',
            es_html,
            "es/index.html must not link to English ../marketing.html",
        )

    @staticmethod
    def _parse_png_ihdr(raw_bytes: bytes):
        """Validate PNG signature and return (width, height) from the IHDR chunk."""
        png_sig = b"\x89PNG\r\n\x1a\n"
        if len(raw_bytes) < 24 or not raw_bytes.startswith(png_sig):
            return None
        chunk_type = raw_bytes[12:16]
        if chunk_type != b"IHDR":
            return None
        return struct.unpack(">II", raw_bytes[16:24])

    def test_social_share_png_format_and_size(self):
        """Verify assets/social_share.png is a genuine 1200x630 PNG <= 300 KB (no JPEG MIME mismatch)."""
        social_share_path = os.path.join(self.root_dir, "assets", "social_share.png")
        self.assertTrue(os.path.exists(social_share_path), "assets/social_share.png must exist")

        with open(social_share_path, "rb") as f:
            raw = f.read()

        self.assertTrue(
            raw.startswith(b"\x89PNG\r\n\x1a\n"),
            f"assets/social_share.png must start with PNG magic bytes, got {raw[:16].hex()}",
        )
        dims = self._parse_png_ihdr(raw)
        self.assertEqual(
            dims,
            (1200, 630),
            f"assets/social_share.png must have 1200x630 IHDR dimensions, got {dims}",
        )
        max_bytes = 300 * 1024
        self.assertLessEqual(
            len(raw),
            max_bytes,
            f"assets/social_share.png must be <= {max_bytes} bytes, got {len(raw)} bytes",
        )

    def test_all_live_game_pages_have_localized_h1_format_modifiers(self):
        """Verify all 24 live EN/ES game pages include a non-branded sport or format modifier inside <h1>."""
        self.assertEqual(len(self.live_slugs), 14, "Expected 14 live game modes (28 EN/ES pages)")
        checked = 0
        for slug in self.live_slugs:
            for lang, rel_path, keywords in (
                ("en", f"games/{slug}.html", ("football", "quiz", "trivia")),
                ("es", f"es/games/{slug}.html", ("fútbol", "quiz", "trivia")),
            ):
                fpath = os.path.join(self.root_dir, rel_path)
                self.assertTrue(os.path.exists(fpath), f"Missing live game page: {rel_path}")
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()
                h1_match = re.search(r"<h1\b[^>]*>(.*?)</h1>", content, flags=re.S | re.I)
                self.assertIsNotNone(h1_match, f"{rel_path} missing <h1>")
                h1_html = h1_match.group(1)
                self.assertIn(
                    'class="fa-h1-mod"', h1_html, f"{rel_path} <h1> missing .fa-h1-mod span"
                )
                h1_text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h1_html)).strip().lower()
                self.assertTrue(
                    any(kw in h1_text for kw in keywords),
                    f"{rel_path} <h1> missing localized format/sport modifier keyword in '{h1_text}'",
                )
                checked += 1
        self.assertEqual(checked, 28)

    def test_no_internal_links_or_manifest_hit_firebase_redirects(self):
        """Scan all allowlisted public HTML files and manifest.json to ensure zero internal links or start_url hit a firebase.json redirect."""
        import fnmatch
        from pathlib import Path
        from urllib.parse import urljoin, urlparse
        from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS, ALLOWED_ROOT_FILES

        root = Path(self.root_dir)
        with open(root / "firebase.json", encoding="utf-8") as f:
            fb_config = json.load(f)
        redirect_sources = [
            r["source"]
            for r in fb_config.get("hosting", {}).get("redirects", [])
            if r.get("source")
        ]
        self.assertIn("/index.html", redirect_sources)
        self.assertIn("/es/index.html", redirect_sources)

        def matches_redirect(path: str):
            for source in redirect_sources:
                if source.endswith("/**"):
                    prefix = source[:-2]  # e.g. "/templates/"
                    if path.startswith(prefix):
                        return source
                elif "*" in source or "?" in source:
                    if fnmatch.fnmatch(path, source):
                        return source
                elif path == source:
                    return source
            return None

        violations = []

        # 1. Check manifest.json start_url
        manifest_path = root / "manifest.json"
        self.assertTrue(manifest_path.is_file(), "manifest.json must exist")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        start_url = manifest.get("start_url", "")
        self.assertTrue(start_url, "manifest.json must define start_url")
        resolved_start = urlparse(urljoin("https://playmaker.best/manifest.json", start_url))
        if resolved_start.netloc == "playmaker.best":
            matched = matches_redirect(resolved_start.path)
            if matched:
                violations.append(
                    f"manifest.json start_url={start_url!r} resolves to {resolved_start.path!r} (hits redirect {matched!r})"
                )

        # 2. Scan all public HTML files allowlisted by scripts/stage_hosting_dist.py
        html_files = []
        for fname in ALLOWED_ROOT_FILES:
            if fname.endswith(".html"):
                p = root / fname
                if p.is_file():
                    html_files.append(p)
        for dname in ALLOWED_PUBLIC_DIRS:
            dpath = root / dname
            if dpath.is_dir():
                for p in sorted(dpath.rglob("*.html")):
                    if not any(part.startswith(".") for part in p.relative_to(root).parts):
                        html_files.append(p)

        self.assertGreaterEqual(
            len(html_files),
            150,
            f"Expected at least 150 allowlisted public HTML files, found {len(html_files)}",
        )

        href_pattern = re.compile(
            r"""<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE
        )
        for html_path in html_files:
            rel = html_path.relative_to(root).as_posix()
            base_url = f"https://playmaker.best/{rel}"
            content = html_path.read_text(encoding="utf-8", errors="ignore")
            for match in href_pattern.finditer(content):
                href = (match.group(1) if match.group(1) is not None else match.group(2)).strip()
                if not href or href.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
                    continue
                parsed = urlparse(urljoin(base_url, href))
                if parsed.scheme not in ("http", "https") or parsed.netloc != "playmaker.best":
                    continue
                matched = matches_redirect(parsed.path)
                if matched:
                    violations.append(
                        f"{rel}: href={href!r} resolves to {parsed.path!r} (hits redirect {matched!r})"
                    )

        self.assertEqual(
            violations,
            [],
            f"Found {len(violations)} internal link(s) or manifest start_url hitting firebase.json redirects:\n"
            + "\n".join(violations[:30]),
        )

    def _collect_allowlisted_public_html(self):
        from pathlib import Path
        from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS, ALLOWED_ROOT_FILES

        root = Path(self.root_dir)
        html_files = []
        for fname in ALLOWED_ROOT_FILES:
            if fname.endswith(".html"):
                p = root / fname
                if p.is_file():
                    html_files.append(p)
        for dname in ALLOWED_PUBLIC_DIRS:
            dpath = root / dname
            if dpath.is_dir():
                for p in sorted(dpath.rglob("*.html")):
                    if not any(part.startswith(".") for part in p.relative_to(root).parts):
                        html_files.append(p)
        return sorted(set(html_files))

    def test_sitemap_is_100_percent_bilingual_and_includes_press_hub(self):
        """Verify every sitemap URL declares en, es, and x-default alternates, and bilingual press hubs are indexable and included."""
        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "xhtml": "http://www.w3.org/1999/xhtml",
        }
        url_nodes = self._load_sitemap_url_nodes()
        dated_dirs = [
            d
            for d in os.listdir(os.path.join(self.root_dir, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(self.root_dir, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "pt", "respostas", d, "index.html"))
        ]
        self.assertEqual(len(url_nodes), 647 + 3 * len(dated_dirs))

        locs = []
        for node in url_nodes:
            loc = node.findtext("sm:loc", default="", namespaces=ns).strip()
            locs.append(loc)
            alts = {
                link.attrib.get("hreflang"): link.attrib.get("href")
                for link in node.findall("xhtml:link", ns)
                if link.attrib.get("rel") == "alternate"
            }
            self.assertIn(
                set(alts.keys()),
                ({"en", "es", "x-default"}, {"en", "es", "pt-BR", "x-default"}),
                f"Sitemap URL {loc} must have EN/ES or EN/ES/PT-BR alternates, got {sorted(alts.keys())}",
            )

        self.assertIn(
            "https://playmaker.best/marketing.html",
            locs,
            "Indexable English marketing.html must be included in bilingual sitemap-core.xml",
        )
        self.assertIn(
            "https://playmaker.best/es/marketing.html",
            locs,
            "Indexable Spanish es/marketing.html must be included in bilingual sitemap-core.xml",
        )

        for rel_path in ("marketing.html", os.path.join("es", "marketing.html")):
            marketing_path = os.path.join(self.root_dir, rel_path)
            with open(marketing_path, encoding="utf-8") as f:
                marketing_html = f.read()
            self.assertRegex(
                marketing_html,
                r'<meta\s+name="robots"\s+content="index,\s*follow"\s*/?>',
                f'{rel_path} must declare <meta name="robots" content="index, follow"/>',
            )

    def test_all_public_images_declare_integer_dimensions(self):
        """Verify every <img> tag across all allowlisted public HTML files declares integer width and height."""
        from html.parser import HTMLParser
        from pathlib import Path

        class _ImgCollector(HTMLParser):
            def __init__(self):
                super().__init__()
                self.imgs = []

            def handle_starttag(self, tag, attrs):
                if tag.lower() == "img":
                    self.imgs.append(dict(attrs))

        root = Path(self.root_dir)
        html_files = self._collect_allowlisted_public_html()
        self.assertGreaterEqual(len(html_files), 150)

        violations = []
        total_imgs = 0
        for html_path in html_files:
            rel = html_path.relative_to(root).as_posix()
            parser = _ImgCollector()
            parser.feed(html_path.read_text(encoding="utf-8", errors="ignore"))
            for img in parser.imgs:
                total_imgs += 1
                w = (img.get("width") or "").strip()
                h = (img.get("height") or "").strip()
                if not (w.isdigit() and h.isdigit() and int(w) > 0 and int(h) > 0):
                    violations.append(f"{rel}: <img> missing valid integer width/height -> {img}")

        self.assertGreater(total_imgs, 0, "Expected to inspect at least one <img> tag")
        self.assertEqual(
            violations,
            [],
            f"Found {len(violations)} <img> tag(s) without positive integer width/height:\n"
            + "\n".join(violations[:20]),
        )

    def test_all_public_pages_use_unified_css_version(self):
        """Verify all allowlisted public HTML pages load the unified ASSET_VERSION stylesheet query parameter."""
        from pathlib import Path

        root = Path(self.root_dir)
        expected_version = fetch_daily.ASSET_VERSION
        html_files = self._collect_allowlisted_public_html()
        self.assertGreaterEqual(len(html_files), 150)

        css_pattern = re.compile(
            r'href=["\']([^"\']*(?:tailwind\.min\.css|footy-ui(?:\.min)?\.css)(?:\?v=([^"\']*))?)["\']',
            re.IGNORECASE,
        )
        violations = []
        for html_path in html_files:
            rel = html_path.relative_to(root).as_posix()
            content = html_path.read_text(encoding="utf-8", errors="ignore")
            for match in css_pattern.finditer(content):
                href, ver = match.group(1), match.group(2)
                if ver != expected_version:
                    violations.append(
                        f"{rel}: stylesheet {href!r} uses ?v={ver!r} (expected ?v={expected_version!r})"
                    )

        self.assertEqual(
            violations,
            [],
            f"Found {len(violations)} stale stylesheet reference(s):\n"
            + "\n".join(violations[:20]),
        )

    def test_permalink_json_archive_and_firebase_rewrites(self):
        """Verify compile_game no longer emits static _p{N}.html, JSON archive exports published-only puzzles, and firebase.json rewrites _p*.html with noindex."""
        top_transfers_cfg = next(g for g in self.games if g["id"] == "top_transfers")
        orig_out_dir = fetch_daily.OUTPUT_DIR
        orig_es_dir = fetch_daily.ES_OUTPUT_DIR
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                fetch_daily.OUTPUT_DIR = os.path.join(tmpdir, "games")
                fetch_daily.ES_OUTPUT_DIR = os.path.join(tmpdir, "es", "games")

                # compile_game emits daily shell + _d{N} rolling archive, NOT static _p{N}.html
                ok0 = fetch_daily.compile_game(
                    top_transfers_cfg,
                    10,
                    day_offset=0,
                    max_back_days=7,
                    content_puzzle_id=10,
                    all_games=self.games,
                )
                self.assertTrue(ok0)

                daily_en = os.path.join(fetch_daily.OUTPUT_DIR, "top_transfers.html")
                perm10_en = os.path.join(fetch_daily.OUTPUT_DIR, "top_transfers_p10.html")
                perm10_es = os.path.join(fetch_daily.ES_OUTPUT_DIR, "top_transfers_p10.html")
                self.assertTrue(os.path.exists(daily_en))
                self.assertFalse(
                    os.path.exists(perm10_en),
                    "compile_game must not emit static EN _p{N}.html files",
                )
                self.assertFalse(
                    os.path.exists(perm10_es),
                    "compile_game must not emit static ES _p{N}.html files",
                )

                # Seed a stale future puzzle file p11.json and verify export prunes it
                game_archive_dir = os.path.join(fetch_daily.OUTPUT_DIR, "puzzles", "top_transfers")
                os.makedirs(game_archive_dir, exist_ok=True)
                future_path = os.path.join(game_archive_dir, "p11.json")
                with open(future_path, "w", encoding="utf-8") as f:
                    f.write('{"puzzleNum":11,"puzzleId":11,"data":{}}')

                # Export published-only archive up to puzzle #10
                stats = fetch_daily.export_published_puzzle_archive(
                    top_transfers_cfg,
                    today_puzzle_num=10,
                    output_dir=fetch_daily.OUTPUT_DIR,
                )
                self.assertEqual(stats["written"], 10)
                self.assertEqual(stats["removed"], 1)
                self.assertFalse(
                    os.path.exists(future_path),
                    "Stale future puzzle JSON (N > today_puzzle_num) must be pruned",
                )

                p10_path = os.path.join(game_archive_dir, "p10.json")
                self.assertTrue(os.path.exists(p10_path))
                with open(p10_path, encoding="utf-8") as f:
                    p10_payload = json.load(f)
                self.assertEqual(p10_payload["puzzleNum"], 10)
                self.assertIn("data", p10_payload)

                # Non-force re-run skips unchanged JSON files
                stats_unchanged = fetch_daily.export_published_puzzle_archive(
                    top_transfers_cfg,
                    today_puzzle_num=10,
                    output_dir=fetch_daily.OUTPUT_DIR,
                )
                self.assertEqual(stats_unchanged["written"], 0)
                self.assertEqual(stats_unchanged["skipped"], 10)

                # Non-force re-run overwrites changed JSON payloads while skipping unchanged ones
                sentinel_payload = '{"puzzleNum":10,"puzzleId":10,"data":{"sentinel":true}}'
                with open(p10_path, "w", encoding="utf-8") as f:
                    f.write(sentinel_payload)
                stats_refresh = fetch_daily.export_published_puzzle_archive(
                    top_transfers_cfg,
                    today_puzzle_num=10,
                    output_dir=fetch_daily.OUTPUT_DIR,
                )
                self.assertEqual(stats_refresh["written"], 1)
                self.assertEqual(stats_refresh["skipped"], 9)
                with open(p10_path, encoding="utf-8") as f:
                    self.assertNotEqual(f.read(), sentinel_payload)

                # force=True rewrites all existing JSON files even when unchanged
                stats_force = fetch_daily.export_published_puzzle_archive(
                    top_transfers_cfg,
                    today_puzzle_num=10,
                    output_dir=fetch_daily.OUTPUT_DIR,
                    force=True,
                )
                self.assertEqual(stats_force["written"], 10)
                self.assertEqual(stats_force["skipped"], 0)

            # Verify firebase.json rewrites all 11 games' EN/ES _p*.html -> shell and preserves X-Robots-Tag noindex
            with open(os.path.join(ROOT_DIR, "firebase.json"), encoding="utf-8") as f:
                fb = json.load(f)
            rewrites = {(r["source"], r["destination"]) for r in fb["hosting"].get("rewrites", [])}
            for game in self.games:
                gid = game["id"]
                self.assertIn(
                    (f"/games/{gid}_p*.html", f"/games/{gid}.html"),
                    rewrites,
                    f"Missing EN permalink rewrite for {gid}",
                )
                self.assertIn(
                    (f"/es/games/{gid}_p*.html", f"/es/games/{gid}.html"),
                    rewrites,
                    f"Missing ES permalink rewrite for {gid}",
                )
            headers = fb["hosting"].get("headers", [])
            has_puzzles_cache = any(
                h.get("source") == "/games/puzzles/**"
                and any(
                    hdr.get("key") == "Cache-Control"
                    and hdr.get("value") == "public, max-age=300, stale-while-revalidate=86400"
                    for hdr in h.get("headers", [])
                )
                for h in headers
            )
            self.assertTrue(
                has_puzzles_cache,
                "Missing revalidating Cache-Control header for /games/puzzles/**",
            )
            has_permalink_noindex = any(
                "_p*.html" in h.get("source", "")
                and any(
                    hdr.get("key") == "X-Robots-Tag" and "noindex" in hdr.get("value", "")
                    for hdr in h.get("headers", [])
                )
                for h in headers
            )
            self.assertTrue(
                has_permalink_noindex, "Missing X-Robots-Tag: noindex, follow for _p*.html"
            )
        finally:
            fetch_daily.OUTPUT_DIR = orig_out_dir
            fetch_daily.ES_OUTPUT_DIR = orig_es_dir

    def test_hub_guide_trivia_answer_jsonld_date_modified_matches_sitemap_lastmod(self):
        """Verify all hub, guide, trivia, and answer pages match sitemap <lastmod> in JSON-LD dateModified."""
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        url_nodes = self._load_sitemap_url_nodes()

        target_prefixes = (
            "/leagues/",
            "/es/ligas/",
            "/guides/",
            "/es/guias/",
            "/trivia/",
            "/es/trivia/",
            "/answers/",
            "/es/respuestas/",
        )
        checked = 0
        for node in url_nodes:
            loc = node.findtext("sm:loc", default="", namespaces=ns).strip()
            lastmod = node.findtext("sm:lastmod", default="", namespaces=ns).strip()
            path = loc.replace("https://playmaker.best", "", 1)
            if not path.startswith(target_prefixes):
                continue

            local_file = os.path.join(self.root_dir, path.lstrip("/"), "index.html")
            self.assertTrue(
                os.path.exists(local_file), f"Missing compiled hub/guide file: {local_file}"
            )
            with open(local_file, encoding="utf-8") as f:
                html_text = f.read()

            ld_blocks = re.findall(
                r'<script\s+type="application/ld\+json">([\s\S]*?)</script>',
                html_text,
                flags=re.IGNORECASE,
            )
            self.assertGreaterEqual(len(ld_blocks), 1, f"{local_file} missing JSON-LD script")

            date_modified_values = []
            for raw in ld_blocks:
                parsed = json.loads(raw)
                nodes = parsed.get("@graph", [parsed]) if isinstance(parsed, dict) else []
                for item in nodes:
                    if isinstance(item, dict) and "dateModified" in item:
                        date_modified_values.append(item["dateModified"])

            self.assertGreaterEqual(
                len(date_modified_values),
                1,
                f"{local_file} JSON-LD missing dateModified",
            )
            for dm in date_modified_values:
                self.assertEqual(
                    dm,
                    lastmod,
                    f"{local_file} JSON-LD dateModified ({dm}) != sitemap.xml lastmod ({lastmod})",
                )
            checked += 1

        self.assertGreaterEqual(
            checked,
            24,
            f"Expected at least 24 hub/guide/trivia/answer URLs checked, found {checked}",
        )

    def test_more_or_less_intent_metadata_and_about_footer_parity(self):
        """Verify More or Less EN/ES head-term metadata, localized ES keywords, and About footer parity."""
        with open(os.path.join(self.root_dir, "games", "more_or_less.html"), encoding="utf-8") as f:
            en_html = f.read()
        with open(
            os.path.join(self.root_dir, "es", "games", "more_or_less.html"), encoding="utf-8"
        ) as f:
            es_html = f.read()

        for html_text, rel_path, expected_term in (
            (en_html, "games/more_or_less.html", "higher or lower"),
            (es_html, "es/games/more_or_less.html", "mayor o menor"),
        ):
            title_m = re.search(r"<title\b[^>]*>(.*?)</title>", html_text, flags=re.I | re.S)
            self.assertIsNotNone(title_m, f"{rel_path} missing <title>")
            self.assertIn(
                expected_term,
                title_m.group(1).lower(),
                f"{rel_path} <title> missing '{expected_term}'",
            )

            desc_m = re.search(
                r'<meta\b[^>]*name=["\']description["\'][^>]*content=["\']([^"\']*)["\']',
                html_text,
                flags=re.I | re.S,
            )
            self.assertIsNotNone(desc_m, f"{rel_path} missing meta description")
            self.assertIn(
                expected_term,
                desc_m.group(1).lower(),
                f"{rel_path} meta description missing '{expected_term}'",
            )

            h1_m = re.search(r"<h1\b[^>]*>(.*?)</h1>", html_text, flags=re.I | re.S)
            self.assertIsNotNone(h1_m, f"{rel_path} missing <h1>")
            self.assertIn(
                expected_term,
                h1_m.group(1).lower(),
                f"{rel_path} <h1> missing '{expected_term}'",
            )

            ld_m = re.search(
                r'<script\s+type="application/ld\+json">([\s\S]*?)</script>',
                html_text,
                flags=re.I,
            )
            self.assertIsNotNone(ld_m, f"{rel_path} missing JSON-LD")
            ld_data = json.loads(ld_m.group(1))
            vg = next(
                (n for n in ld_data.get("@graph", []) if n.get("@type") == "VideoGame"),
                None,
            )
            self.assertIsNotNone(vg, f"{rel_path} JSON-LD missing VideoGame")
            self.assertIn(
                expected_term,
                vg.get("name", "").lower(),
                f"{rel_path} VideoGame.name missing '{expected_term}'",
            )

        # Spanish keywords must be localized and free of English bleed
        es_kw_m = re.search(
            r'<meta\b[^>]*name=["\']keywords["\'][^>]*content=["\']([^"\']*)["\']',
            es_html,
            flags=re.I | re.S,
        )
        self.assertIsNotNone(es_kw_m, "es/games/more_or_less.html missing meta keywords")
        es_kw = es_kw_m.group(1).lower()
        self.assertIn("más o menos", es_kw)
        self.assertIn("mayor o menor fútbol", es_kw)
        self.assertNotIn("higher or lower football", es_kw)
        self.assertNotIn("soccer trivia", es_kw)

        # All 13 game templates must include ../about.html in .fa-footer-links
        templates_dir = os.path.join(self.root_dir, "templates")
        template_files = sorted(
            f for f in os.listdir(templates_dir) if f.endswith("_template.html")
        )
        self.assertEqual(len(template_files), 14, "Expected 14 game templates")
        for fname in template_files:
            game_id = fname.removesuffix("_template.html")
            with open(os.path.join(templates_dir, fname), encoding="utf-8") as f:
                content = fetch_daily.expand_template_partials(f.read(), {"id": game_id})
            footer_m = re.search(
                r'<div\s+class="fa-footer-links"[^>]*>(.*?)</div>',
                content,
                flags=re.I | re.S,
            )
            self.assertIsNotNone(footer_m, f"templates/{fname} missing .fa-footer-links")
            self.assertIn(
                'href="../about.html"',
                footer_m.group(1),
                f"templates/{fname} missing ../about.html in .fa-footer-links",
            )

        # Verify compiled EN/ES about links on more_or_less and teammates
        for slug in ("more_or_less", "teammates"):
            with open(os.path.join(self.root_dir, "games", f"{slug}.html"), encoding="utf-8") as f:
                en_page = f.read()
            with open(
                os.path.join(self.root_dir, "es", "games", f"{slug}.html"), encoding="utf-8"
            ) as f:
                es_page = f.read()
            self.assertIn('href="../about.html"', en_page)
            self.assertIn(">About</a>", en_page)
            self.assertIn('href="../about.html"', es_page)
            self.assertIn(">Acerca de</a>", es_page)

    def test_non_daily_lastmod_manifest_stability_and_hash_invariance(self):
        """Verify data/lastmod_manifest.json tracks all 78 non-daily routes, ignores volatile metadata, and stays stable on new build dates."""
        from scripts import jsonld_graph

        manifest_path = os.path.join(self.root_dir, "data", "lastmod_manifest.json")
        self.assertTrue(os.path.exists(manifest_path), "data/lastmod_manifest.json must exist")
        manifest = jsonld_graph.load_lastmod_manifest(root_dir=self.root_dir)
        routes = manifest.get("routes", {})
        self.assertEqual(
            len(routes),
            599,
            f"Expected exactly 599 non-daily routes in data/lastmod_manifest.json, got {len(routes)}",
        )
        self.assertEqual(
            set(routes.keys()),
            set(jsonld_graph.NON_DAILY_MANIFEST_ROUTES),
            "NON_DAILY_MANIFEST_ROUTES must match all 395 routes in data/lastmod_manifest.json",
        )
        for rel_route in jsonld_graph.NON_DAILY_MANIFEST_ROUTES:
            self.assertIn(rel_route, routes, f"Manifest missing non-daily route: {rel_route}")
            entry = routes[rel_route]
            self.assertRegex(
                entry.get("sha256", ""),
                r"^[0-9a-f]{64}$",
                f"Invalid sha256 digest for {rel_route}",
            )
            self.assertRegex(
                entry.get("lastmod", ""),
                r"^\d{4}-\d{2}-\d{2}$",
                f"Invalid lastmod date for {rel_route}",
            )

        # Volatile metadata (dateModified, ISO timestamps, ?v=N cache-busters) must NOT change the hash
        sample_a = (
            '<html><head><link rel="stylesheet" href="games/tailwind.min.css?v=19"/>'
            '<script type="application/ld+json">{"dateModified": "2026-12-21"}</script>'
            "</head><body><p>Stable body copy.</p><!-- 2026-12-21T00:00:00Z --></body></html>"
        )
        sample_b = (
            '<html><head><link rel="stylesheet" href="games/tailwind.min.css?v=99"/>'
            '<script type="application/ld+json">{"dateModified": "2027-01-15"}</script>'
            "</head><body><p>Stable body copy.</p><!-- 2027-01-15T12:34:56Z --></body></html>"
        )
        sample_c = (
            '<html><head><link rel="stylesheet" href="games/tailwind.min.css?v=19"/>'
            '<script type="application/ld+json">{"dateModified": "2026-12-21"}</script>'
            "</head><body><p>Updated substantive body copy.</p></body></html>"
        )
        self.assertEqual(
            jsonld_graph.compute_normalized_content_hash(sample_a),
            jsonld_graph.compute_normalized_content_hash(sample_b),
            "Volatile metadata must not alter normalized content hash",
        )
        self.assertNotEqual(
            jsonld_graph.compute_normalized_content_hash(sample_a),
            jsonld_graph.compute_normalized_content_hash(sample_c),
            "Substantive body copy change must alter normalized content hash",
        )

        # Simulate a future daily build in an isolated temp workspace using the committed manifest:
        # 42 daily routes (28 core + 14 rolling dated answer archives) must advance to future_date,
        # while all 76 non-daily routes remain unchanged, and editing substantive body copy on a
        # non-daily route advances its manifest lastmod.
        future_date = "2027-01-15"
        with tempfile.TemporaryDirectory() as tmpdir:
            jsonld_graph.save_lastmod_manifest(manifest, root_dir=tmpdir)
            future_sitemap = fetch_daily.generate_sitemap_xml(
                self.games, root_dir=tmpdir, build_date=future_date
            )
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            future_nodes = self._load_sitemap_url_nodes(future_sitemap)
            future_locs = {
                n.findtext("sm:loc", namespaces=ns): n.findtext("sm:lastmod", namespaces=ns)
                for n in future_nodes
            }
            self.assertEqual(len(future_locs), 668)

            future_base_dt = date.fromisoformat(future_date)
            future_dated_urls = {}
            for d in range(1, 8):
                d_str = (future_base_dt - timedelta(days=d)).isoformat()
                future_dated_urls[f"https://playmaker.best/answers/{d_str}/"] = d_str
                future_dated_urls[f"https://playmaker.best/es/respuestas/{d_str}/"] = d_str
                future_dated_urls[f"https://playmaker.best/pt/respostas/{d_str}/"] = d_str
            daily_urls = (
                {
                    "https://playmaker.best/",
                    "https://playmaker.best/es/",
                    "https://playmaker.best/pt/",
                }
                | {f"https://playmaker.best/games/{slug}.html" for slug in self.live_slugs}
                | {f"https://playmaker.best/es/games/{slug}.html" for slug in self.live_slugs}
                | {
                    f"https://playmaker.best/pt/games/{slug}.html"
                    for slug in fetch_daily.PT_PILOT_GAME_IDS
                }
                | {
                    "https://playmaker.best/answers/",
                    "https://playmaker.best/es/respuestas/",
                    "https://playmaker.best/pt/respostas/",
                }
            )
            self.assertEqual(len(daily_urls), 48)
            self.assertEqual(len(future_dated_urls), 21)
            for loc, lm in future_locs.items():
                if loc in daily_urls:
                    self.assertEqual(
                        lm,
                        future_date,
                        f"Daily route {loc} must advance to {future_date}, got {lm}",
                    )
                elif loc in future_dated_urls:
                    self.assertEqual(
                        lm,
                        future_dated_urls[loc],
                        f"Dated archive route {loc} must pin to archive date {future_dated_urls[loc]}, got {lm}",
                    )
                else:
                    rel_key = jsonld_graph.normalize_manifest_route(
                        loc.replace("https://playmaker.best/", "", 1)
                    )
                    self.assertEqual(
                        lm,
                        routes[rel_key]["lastmod"],
                        f"Non-daily route {loc} inflated lastmod on routine daily build ({lm} != {routes[rel_key]['lastmod']})",
                    )

            # Verify consecutive daily builds keep identical lastmod for overlapping historical archives
            next_future_date = "2027-01-16"
            next_sitemap = fetch_daily.generate_sitemap_xml(
                self.games, root_dir=tmpdir, build_date=next_future_date
            )
            next_nodes = self._load_sitemap_url_nodes(next_sitemap)
            next_locs = {
                n.findtext("sm:loc", namespaces=ns): n.findtext("sm:lastmod", namespaces=ns)
                for n in next_nodes
            }
            overlapping_archives = [loc for loc in future_dated_urls if loc in next_locs]
            self.assertEqual(len(overlapping_archives), 18)
            for loc in overlapping_archives:
                self.assertEqual(
                    future_locs[loc],
                    next_locs[loc],
                    f"Historical dated archive {loc} lastmod churned across daily builds ({future_locs[loc]} -> {next_locs[loc]})",
                )

            # Verify substantive edit updates manifest lastmod for that route only
            updated_lm = jsonld_graph.resolve_manifest_lastmod(
                "about.html",
                html_content=sample_c,
                build_date=future_date,
                root_dir=tmpdir,
            )
            self.assertEqual(updated_lm, future_date)
            self.assertEqual(
                jsonld_graph.get_manifest_lastmod("about.html", root_dir=tmpdir),
                future_date,
            )

    def test_entity_directory_indexes_rich_schema_og_cards_and_core_inlinks(self):
        """Verify all 4 entity directory indexes, 32 entity hubs (SportsTeam/Country/Dataset/sameAs/OG), and below-the-fold <main> inlinks."""
        from scripts import build_entity_hubs, jsonld_graph

        ld_re = re.compile(
            r'<script\s+type="application/ld\+json">\s*(.*?)\s*</script>',
            re.DOTALL,
        )
        og_re = re.compile(r'<meta\s+property="og:image"\s+content="([^"]+)"')
        main_re = re.compile(r"<main\b[^>]*>(.*?)</main>", re.DOTALL)

        def _graph_nodes(html_text):
            nodes = []
            for m in ld_re.finditer(html_text):
                payload = json.loads(m.group(1))
                if isinstance(payload, dict) and "@graph" in payload:
                    nodes.extend(payload["@graph"])
                elif isinstance(payload, dict):
                    nodes.append(payload)
            return nodes

        # 1. Verify all 4 bilingual parent directory index pages
        for en_path, es_path in build_entity_hubs.ENTITY_DIRECTORY_ROUTES:
            en_url = f"{jsonld_graph.SITE_URL}{en_path}"
            es_url = f"{jsonld_graph.SITE_URL}{es_path}"
            for _lang, path, expected_url in (("en", en_path, en_url), ("es", es_path, es_url)):
                rel = path.strip("/") + "/index.html"
                fpath = os.path.join(self.root_dir, rel)
                self.assertTrue(os.path.isfile(fpath), f"Missing directory index: {rel}")
                with open(fpath, encoding="utf-8") as fh:
                    html = fh.read()
                self.assertIn(f'<link rel="canonical" href="{expected_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="x-default" href="{en_url}"', html)
                types = {n.get("@type") for n in _graph_nodes(html)}
                for req_type in (
                    "Organization",
                    "WebSite",
                    "CollectionPage",
                    "BreadcrumbList",
                    "ItemList",
                    "Dataset",
                ):
                    self.assertIn(req_type, types, f"{rel} missing {req_type} JSON-LD")
                og_m = og_re.search(html)
                self.assertIsNotNone(og_m, f"{rel} missing og:image")
                og_rel = og_m.group(1).removeprefix(f"{jsonld_graph.SITE_URL}/")
                og_path = os.path.join(self.root_dir, og_rel)
                self.assertTrue(os.path.isfile(og_path), f"Missing OG image on disk: {og_rel}")
                self.assertLess(os.path.getsize(og_path), 150 * 1024)

        # 2. Verify all 16 club hubs emit SportsTeam + Dataset + CollectionPage.about + Wikidata sameAs + custom OG
        for cfg in build_entity_hubs.CLUB_HUB_CONFIGS:
            for lang, path in (("en", cfg["en_path"]), ("es", cfg["es_path"])):
                rel = path.strip("/") + "/index.html"
                with open(os.path.join(self.root_dir, rel), encoding="utf-8") as fh:
                    html = fh.read()
                nodes = _graph_nodes(html)
                by_type = {n.get("@type"): n for n in nodes}
                self.assertIn("SportsTeam", by_type, f"{rel} missing SportsTeam")
                self.assertIn("Dataset", by_type, f"{rel} missing Dataset")
                self.assertIn("CollectionPage", by_type, f"{rel} missing CollectionPage")
                self.assertIn(
                    "about", by_type["CollectionPage"], f"{rel} missing CollectionPage.about"
                )
                self.assertIn(cfg["wikidata_url"], by_type["SportsTeam"].get("sameAs", []))
                expected_og = f"{jsonld_graph.SITE_URL}/assets/og/club-{cfg['slug']}-{lang}.png"
                self.assertIn(f'property="og:image" content="{expected_og}"', html)
                og_file = os.path.join(
                    self.root_dir, "assets", "og", f"club-{cfg['slug']}-{lang}.png"
                )
                self.assertTrue(os.path.isfile(og_file), f"Missing club OG PNG: {og_file}")
                self.assertLess(os.path.getsize(og_file), 150 * 1024)

        # 3. Verify all 16 nation hubs emit Country + SportsTeam + Dataset + CollectionPage.about + Wikidata sameAs + custom OG
        for cfg in build_entity_hubs.NATION_HUB_CONFIGS:
            for lang, path in (("en", cfg["en_path"]), ("es", cfg["es_path"])):
                rel = path.strip("/") + "/index.html"
                with open(os.path.join(self.root_dir, rel), encoding="utf-8") as fh:
                    html = fh.read()
                nodes = _graph_nodes(html)
                by_type = {n.get("@type"): n for n in nodes}
                self.assertIn("Country", by_type, f"{rel} missing Country")
                self.assertIn("SportsTeam", by_type, f"{rel} missing SportsTeam")
                self.assertIn("Dataset", by_type, f"{rel} missing Dataset")
                self.assertIn(
                    "about", by_type["CollectionPage"], f"{rel} missing CollectionPage.about"
                )
                self.assertIn(cfg["country_wikidata_url"], by_type["Country"].get("sameAs", []))
                self.assertIn(cfg["team_wikidata_url"], by_type["SportsTeam"].get("sameAs", []))
                expected_og = f"{jsonld_graph.SITE_URL}/assets/og/nation-{cfg['slug']}-{lang}.png"
                self.assertIn(f'property="og:image" content="{expected_og}"', html)
                og_file = os.path.join(
                    self.root_dir, "assets", "og", f"nation-{cfg['slug']}-{lang}.png"
                )
                self.assertTrue(os.path.isfile(og_file), f"Missing nation OG PNG: {og_file}")
                self.assertLess(os.path.getsize(og_file), 150 * 1024)

        # 4. Verify index.html, es/index.html, and all 14 league hubs link to entity hubs & directories inside <main>
        for rel, required_hrefs in (
            ("index.html", ("/clubs/", "/nations/", "/clubs/real-madrid/", "/nations/argentina/")),
            (
                "es/index.html",
                (
                    "/es/clubes/",
                    "/es/selecciones/",
                    "/es/clubes/real-madrid/",
                    "/es/selecciones/argentina/",
                ),
            ),
        ):
            with open(os.path.join(self.root_dir, rel), encoding="utf-8") as fh:
                html = fh.read()
            m = main_re.search(html)
            self.assertIsNotNone(m, f"{rel} missing <main>")
            main_html = m.group(1)
            for href in required_hrefs:
                self.assertIn(f'href="{href}"', main_html, f"{rel} <main> missing link to {href}")

        for rel, dir_hrefs in (
            ("leagues/premier-league/index.html", ("/clubs/", "/nations/", "/clubs/arsenal/")),
            ("leagues/la-liga/index.html", ("/clubs/", "/nations/", "/clubs/real-madrid/")),
            (
                "leagues/champions-league/index.html",
                ("/clubs/", "/nations/", "/clubs/real-madrid/"),
            ),
            ("leagues/serie-a/index.html", ("/clubs/", "/nations/", "/clubs/juventus/")),
            ("leagues/bundesliga/index.html", ("/clubs/", "/nations/", "/clubs/bayern-munich/")),
            ("leagues/ligue-1/index.html", ("/clubs/", "/nations/", "/nations/france/")),
            ("leagues/world-cup/index.html", ("/clubs/", "/nations/", "/nations/brazil/")),
            (
                "es/ligas/premier-league/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/clubes/arsenal/"),
            ),
            (
                "es/ligas/la-liga/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/clubes/real-madrid/"),
            ),
            (
                "es/ligas/champions-league/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/clubes/real-madrid/"),
            ),
            (
                "es/ligas/serie-a/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/clubes/juventus/"),
            ),
            (
                "es/ligas/bundesliga/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/clubes/bayern-munich/"),
            ),
            (
                "es/ligas/ligue-1/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/selecciones/francia/"),
            ),
            (
                "es/ligas/mundial/index.html",
                ("/es/clubes/", "/es/selecciones/", "/es/selecciones/brasil/"),
            ),
        ):
            with open(os.path.join(self.root_dir, rel), encoding="utf-8") as fh:
                html = fh.read()
            m = main_re.search(html)
            self.assertIsNotNone(m, f"{rel} missing <main>")
            main_html = m.group(1)
            for href in dir_hrefs:
                self.assertIn(f'href="{href}"', main_html, f"{rel} <main> missing link to {href}")

    def test_all_72_canonical_pages_have_bilingual_og_cards_and_complete_social_tags(self):
        """Verify all canonical pages emit og:site_name, og:image:alt, twitter:image:alt, and valid 1200x630 localized PNGs <= 150 KB."""
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        url_nodes = self._load_sitemap_url_nodes()
        locs = [n.findtext("sm:loc", default="", namespaces=ns).strip() for n in url_nodes]
        dated_dirs = [
            d
            for d in os.listdir(os.path.join(self.root_dir, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(self.root_dir, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(self.root_dir, "pt", "respostas", d, "index.html"))
        ]
        expected_canonical_count = 647 + 3 * len(dated_dirs)
        self.assertEqual(
            len(locs),
            expected_canonical_count,
            f"Expected {expected_canonical_count} canonical sitemap URLs, got {len(locs)}",
        )

        verified_images = {}
        max_bytes = 150 * 1024

        def _get_meta(html_text, attr_name, key):
            m = re.search(
                rf'<meta\b[^>]*{attr_name}=["\']{re.escape(key)}["\'][^>]*content=["\']([^"\']*)["\']',
                html_text,
                flags=re.IGNORECASE,
            )
            if not m:
                m = re.search(
                    rf'<meta\b[^>]*content=["\']([^"\']*)["\'][^>]*{attr_name}=["\']{re.escape(key)}["\']',
                    html_text,
                    flags=re.IGNORECASE,
                )
            return html_lib.unescape(m.group(1)).strip() if m else ""

        for loc in locs:
            rel = loc.replace("https://playmaker.best/", "", 1)
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            fpath = os.path.join(self.root_dir, rel)
            self.assertTrue(os.path.exists(fpath), f"Missing canonical file: {rel}")
            with open(fpath, encoding="utf-8") as f:
                html_text = f.read()

            is_es = rel.startswith("es/")
            is_pt = rel.startswith("pt/")
            expected_suffix = "-pt.png" if is_pt else ("-es.png" if is_es else "-en.png")

            og_site_name = _get_meta(html_text, "property", "og:site_name")
            og_image = _get_meta(html_text, "property", "og:image")
            og_image_alt = _get_meta(html_text, "property", "og:image:alt")
            twitter_image = _get_meta(html_text, "name", "twitter:image")
            twitter_image_alt = _get_meta(html_text, "name", "twitter:image:alt")

            self.assertEqual(og_site_name, "Playmaker", f"{rel} missing og:site_name='Playmaker'")
            self.assertTrue(og_image_alt, f"{rel} missing non-empty og:image:alt")
            self.assertTrue(twitter_image_alt, f"{rel} missing non-empty twitter:image:alt")
            self.assertEqual(
                og_image,
                twitter_image,
                f"{rel} og:image ({og_image}) must match twitter:image ({twitter_image})",
            )
            self.assertTrue(
                og_image.startswith("https://playmaker.best/assets/og/"),
                f"{rel} og:image must point to assets/og/, got {og_image}",
            )
            self.assertTrue(
                og_image.endswith(expected_suffix),
                f"{rel} og:image must be language-matched ({expected_suffix}), got {og_image}",
            )

            if og_image not in verified_images:
                img_rel = og_image.replace("https://playmaker.best/", "", 1)
                img_path = os.path.join(self.root_dir, *img_rel.split("/"))
                self.assertTrue(os.path.exists(img_path), f"Missing OG image on disk: {img_rel}")
                with open(img_path, "rb") as img_f:
                    raw = img_f.read()
                self.assertTrue(
                    raw.startswith(b"\x89PNG\r\n\x1a\n"),
                    f"{img_rel} must be a valid PNG file",
                )
                width, height = struct.unpack(">II", raw[16:24])
                self.assertEqual(
                    (width, height),
                    (1200, 630),
                    f"{img_rel} must be 1200x630, got {width}x{height}",
                )
                self.assertLessEqual(
                    len(raw),
                    max_bytes,
                    f"{img_rel} exceeds 150 KB budget ({len(raw)} bytes)",
                )
                verified_images[og_image] = (width, height, len(raw))

        self.assertGreaterEqual(
            len(verified_images),
            34,
            f"Expected all 34 localized OG cards referenced across 120 pages, found {len(verified_images)}",
        )

    def test_spanish_game_keywords_and_more_or_less_portrait_alt_localization(self):
        """Verify Spanish game pages have localized meta keywords (zero English leaks) and Spanish portrait alt text."""
        english_leak_tokens = (
            "football trivia",
            "soccer trivia",
            "soccer quiz",
            "daily football puzzle",
            "career path quiz",
            "nationality quiz",
            "inverse trivia",
            "portrait quiz",
        )
        for gid in (
            "player_chain",
            "played_with",
            "passport_fc",
            "this_and_that",
            "anyone_but",
            "teammates",
            "more_or_less",
        ):
            es_path = os.path.join(self.root_dir, "es", "games", f"{gid}.html")
            with open(es_path, encoding="utf-8") as f:
                html_text = f.read()
            m = re.search(
                r'<meta\b[^>]*name=["\']keywords["\'][^>]*content=["\']([^"\']*)["\']',
                html_text,
                flags=re.IGNORECASE | re.DOTALL,
            )
            self.assertIsNotNone(m, f"es/games/{gid}.html missing localized <meta name='keywords'>")
            kw = m.group(1).lower()
            for token in english_leak_tokens:
                self.assertNotIn(
                    token,
                    kw,
                    f"es/games/{gid}.html leaked English keyword '{token}' in: {kw}",
                )

        # Verify _remove_meta_tag strips inherited English keywords on ES builds if keywords are omitted
        sample_head = (
            '<head>\n    <meta name="description" content="Desc"/>\n'
            '    <meta name="keywords"\n        content="football trivia, soccer quiz"/>\n</head>'
        )
        stripped = fetch_daily._remove_meta_tag(sample_head, "name", "keywords")
        self.assertNotIn('name="keywords"', stripped)
        self.assertIn('name="description"', stripped)

        # Verify Spanish More or Less portrait alt attributes are localized
        es_mol_path = os.path.join(self.root_dir, "es", "games", "more_or_less.html")
        with open(es_mol_path, encoding="utf-8") as f:
            es_mol_html = f.read()
        self.assertNotIn('alt="Anchor player portrait"', es_mol_html)
        self.assertNotIn('alt="Challenger player portrait"', es_mol_html)
        self.assertIn('alt="Retrato del jugador base"', es_mol_html)
        self.assertIn('alt="Retrato del jugador retador"', es_mol_html)

    def test_league_mode_54_pages_uniqueness_and_record_tables(self):
        """Enforce 54 canonical League x Mode pages, unique metadata, Transfermarkt tables, and <40% 5-gram overlap."""
        from scripts import build_league_mode_pages

        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 109)
        self.assertNotIn(
            ("world-cup", "club_connect"),
            build_league_mode_pages.PROMOTED_ROUTE_MAP,
            "World Cup must not promote club_connect",
        )

        def _visible_main_shingles(html_str):
            m = re.search(r"<main\b[^>]*>(.*?)</main>", html_str, flags=re.S | re.I)
            chunk = m.group(1) if m else html_str
            chunk = re.sub(r"<script\b[^>]*>.*?</script>", " ", chunk, flags=re.S | re.I)
            chunk = re.sub(r"<style\b[^>]*>.*?</style>", " ", chunk, flags=re.S | re.I)
            chunk = re.sub(r"<[^>]+>", " ", chunk)
            tokens = re.findall(r"[a-z0-9áéíóúüñ]+", html_lib.unescape(chunk).lower())
            return {tuple(tokens[i : i + 5]) for i in range(max(0, len(tokens) - 4))}

        seen_titles = {}
        seen_descs = {}
        shingles_by_group = {}

        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            league_slug = entry["league_slug"]
            game_id = entry["game_id"]
            for lang, rel_path in (("en", entry["en_path"]), ("es", entry["es_path"])):
                page_path = os.path.join(self.root_dir, rel_path.lstrip("/"), "index.html")
                self.assertTrue(os.path.isfile(page_path), f"Missing {rel_path}")
                with open(page_path, encoding="utf-8") as f:
                    content = f.read()

                title_m = re.search(r"<title>(.*?)</title>", content, flags=re.S)
                self.assertIsNotNone(title_m, f"Missing <title> in {rel_path}")
                title_val = html_lib.unescape(title_m.group(1)).strip()
                self.assertNotIn(
                    title_val,
                    seen_titles,
                    f"Duplicate <title> on {rel_path} and {seen_titles.get(title_val)}: {title_val}",
                )
                seen_titles[title_val] = rel_path

                desc_m = re.search(r'<meta\s+name="description"\s+content="([^"]*)"', content)
                self.assertIsNotNone(desc_m, f"Missing meta description in {rel_path}")
                desc_val = html_lib.unescape(desc_m.group(1)).strip()
                self.assertNotIn(
                    desc_val,
                    seen_descs,
                    f"Duplicate meta description on {rel_path} and {seen_descs.get(desc_val)}",
                )
                seen_descs[desc_val] = rel_path

                # Verify below-the-fold Transfermarkt record table inside <article>
                art_m = re.search(r"<article\b[^>]*>(.*?)</article>", content, flags=re.S)
                self.assertIsNotNone(art_m, f"Missing <article> in {rel_path}")
                self.assertIn(
                    'id="transfermarkt-records-heading"',
                    art_m.group(1),
                    f"{rel_path} missing Transfermarkt record table heading inside <article>",
                )
                tbody_m = re.search(r"<tbody\b[^>]*>(.*?)</tbody>", art_m.group(1), flags=re.S)
                self.assertIsNotNone(tbody_m, f"{rel_path} missing record table <tbody>")
                row_count = len(re.findall(r"<tr\b", tbody_m.group(1)))
                self.assertGreaterEqual(
                    row_count,
                    7,
                    f"{rel_path} Transfermarkt record table must have >= 7 rows, got {row_count}",
                )

                shingles_by_group.setdefault((lang, game_id), {})[league_slug] = (
                    _visible_main_shingles(content)
                )

        self.assertEqual(len(seen_titles), 218)
        self.assertEqual(len(seen_descs), 218)

        for (lang, game_id), league_map in shingles_by_group.items():
            leagues = sorted(league_map.keys())
            for i in range(len(leagues)):
                for j in range(i + 1, len(leagues)):
                    l1, l2 = leagues[i], leagues[j]
                    s1, s2 = league_map[l1], league_map[l2]
                    jaccard = len(s1 & s2) / len(s1 | s2) if (s1 or s2) else 0.0
                    self.assertLess(
                        jaccard,
                        0.40,
                        f"Pairwise 5-gram overlap >= 40% ({jaccard * 100:.1f}%) for "
                        f"{lang}/{game_id}: {l1} vs {l2}",
                    )

    def test_robots_allows_awards_and_play_hubs(self):
        """Verify robots.txt explicitly allows /awards/*/, /es/premios/*/, /play/*/, and /es/jugar/*/ for * and AI crawlers."""
        expected_allow_patterns = (
            "/awards/*/$",
            "/es/premios/*/$",
            "/play/*/$",
            "/es/jugar/*/$",
        )
        for ua in ("*", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"):
            rules = self.parser._rules_for_agent(ua)
            allowed_patterns = {pat for pat, is_allow in rules if is_allow}
            for expected_pat in expected_allow_patterns:
                self.assertIn(
                    expected_pat,
                    allowed_patterns,
                    f"robots.txt must include Allow: {expected_pat} for User-agent: {ua}",
                )
            for sample_url in (
                "/awards/ballon-dor/",
                "/es/premios/balon-de-oro/",
                "/play/pass-and-play/",
                "/play/online-challenge/",
                "/es/jugar/pasa-y-juega/",
                "/es/jugar/reto-online/",
            ):
                self.assertTrue(
                    self.parser.can_fetch(sample_url, ua),
                    f"robots.txt must allow {sample_url} for User-agent: {ua}",
                )

    def test_no_blocked_query_internal_links_without_nofollow(self):
        """Scan all allowlisted public HTML pages (excluding noindex offline fallbacks) so any internal link matching a robots.txt Disallow query rule without rel='nofollow' fails CI."""
        from pathlib import Path
        from urllib.parse import urljoin, urlparse

        root = Path(self.root_dir)
        html_files = self._collect_allowlisted_public_html()
        self.assertGreaterEqual(
            len(html_files),
            150,
            f"Expected at least 150 allowlisted public HTML files, found {len(html_files)}",
        )

        # Exclude noindex service-worker fallback pages with ?utm_source=offline_fallback links
        excluded_rel_paths = {"offline.html", "es/offline.html", "pt/offline.html"}

        anchor_re = re.compile(r"<a\b[^>]*>", re.IGNORECASE | re.DOTALL)
        href_re = re.compile(r"""\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
        rel_re = re.compile(r"""\brel\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)

        violations = []
        for html_path in html_files:
            rel = html_path.relative_to(root).as_posix()
            if rel in excluded_rel_paths:
                continue
            content = html_path.read_text(encoding="utf-8", errors="ignore")
            base_url = f"https://playmaker.best/{rel}"
            for match in anchor_re.finditer(content):
                tag = match.group(0)
                hm = href_re.search(tag)
                if not hm:
                    continue
                raw_href = (hm.group(1) if hm.group(1) is not None else hm.group(2)).strip()
                href = html_lib.unescape(raw_href)
                if not href or href.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
                    continue
                parsed = urlparse(urljoin(base_url, href))
                if (
                    parsed.scheme not in ("http", "https")
                    or parsed.netloc != "playmaker.best"
                    or not parsed.query
                ):
                    continue
                path_and_query = f"{parsed.path}?{parsed.query}"
                if not self.parser.can_fetch(path_and_query, "*"):
                    rm = rel_re.search(tag)
                    rel_val = (
                        (rm.group(1) if rm.group(1) is not None else rm.group(2)) if rm else ""
                    )
                    rel_tokens = set(rel_val.lower().split())
                    if "nofollow" not in rel_tokens:
                        violations.append(
                            f"{rel}: blocked query link href={href!r} is missing rel='nofollow'"
                        )

        self.assertEqual(
            violations,
            [],
            f"Found {len(violations)} internal link(s) matching robots.txt Disallow query rules without rel='nofollow':\n"
            + "\n".join(violations[:30]),
        )


class TestSocialSharePngHelper(unittest.TestCase):
    """Pillow-dependent tests for scripts/sync_stitch_marketing_assets.py (run in python-pipeline-tests)."""

    def setUp(self):
        self.root_dir = ROOT_DIR

    @unittest.skipUnless(
        HAS_PIL, "Pillow is required to test scripts/sync_stitch_marketing_assets.py"
    )
    def test_sync_social_share_png_helper_outputs_valid_png_under_300kb(self):
        """Verify save_social_share_png outputs a valid 1200x630 PNG <= 300 KB and never falls back to JPEG."""
        from scripts.sync_stitch_marketing_assets import (
            SOCIAL_SHARE_MAX_BYTES,
            save_social_share_png,
        )

        banner_path = os.path.join(self.root_dir, "assets", "marketing", "banner_ad_16_9.webp")
        self.assertTrue(os.path.exists(banner_path), "Source banner_ad_16_9.webp must exist")

        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "social_share.png")
            with _PILImage.open(banner_path) as banner_img:
                written_bytes = save_social_share_png(banner_img, out_path)

            with open(out_path, "rb") as f:
                raw = f.read()

            self.assertEqual(len(raw), written_bytes)
            self.assertTrue(
                raw.startswith(b"\x89PNG\r\n\x1a\n"),
                f"Helper output must start with PNG magic bytes, got {raw[:16].hex()}",
            )
            self.assertEqual(TestSeoRobotsAndSitemap._parse_png_ihdr(raw), (1200, 630))
            self.assertLessEqual(len(raw), SOCIAL_SHARE_MAX_BYTES)

            # Edge case: impossible byte budget must raise ValueError instead of writing JPEG bytes
            impossible_path = os.path.join(tmpdir, "impossible.png")
            with _PILImage.open(banner_path) as banner_img:
                with self.assertRaises(ValueError):
                    save_social_share_png(banner_img, impossible_path, max_bytes=100)
            self.assertFalse(
                os.path.exists(impossible_path),
                "Helper must not write an invalid/oversized file when PNG compression cannot meet max_bytes",
            )

    def test_pt_br_aliases_redirects_and_llms_pointers(self):
        """Verify firebase.json 301 alias redirects for PT-BR routes and llms.txt PT-BR pointers."""
        fb_path = os.path.join(self.root_dir, "firebase.json")
        with open(fb_path, encoding="utf-8") as f:
            fb_cfg = json.load(f)
        redirects = {
            r.get("source"): (r.get("destination"), r.get("type"))
            for r in fb_cfg.get("hosting", {}).get("redirects", [])
        }
        expected_redirects = {
            "/pt/ligas/world-cup": ("/pt/ligas/copa-do-mundo/", 301),
            "/pt/ligas/world-cup/": ("/pt/ligas/copa-do-mundo/", 301),
            "/pt/guias/alternativas-futebol-11": (
                "/pt/guias/alternativas-trivia-futebol-diaria/",
                301,
            ),
            "/pt/guias/alternativas-futebol-11/": (
                "/pt/guias/alternativas-trivia-futebol-diaria/",
                301,
            ),
        }
        for src, expected in expected_redirects.items():
            self.assertEqual(
                redirects.get(src),
                expected,
                f"firebase.json missing or mismatched 301 redirect for {src}",
            )

        llms_text = open(os.path.join(self.root_dir, "llms.txt"), encoding="utf-8").read()
        for ptr in (
            "https://playmaker.best/pt/ligas/",
            "https://playmaker.best/pt/clubes/",
            "https://playmaker.best/pt/selecoes/",
            "https://playmaker.best/pt/guias/",
            "https://playmaker.best/pt/ligas/copa-do-mundo/",
            "https://playmaker.best/pt/ligas/champions-league/",
            "https://playmaker.best/pt/ligas/premier-league/",
            "https://playmaker.best/pt/ligas/la-liga/",
            "https://playmaker.best/pt/guias/jogos-wordle-futebol/",
            "https://playmaker.best/pt/guias/como-jogar/",
            "https://playmaker.best/pt/guias/alternativas-trivia-futebol-diaria/",
        ):
            self.assertIn(ptr, llms_text, f"llms.txt missing PT-BR pointer: {ptr}")

    def test_pt_marketing_301_redirect_in_firebase_json(self):
        """Verify firebase.json defines 301 redirects for /marketing, /es/marketing, and /pt/marketing."""
        firebase_cfg = json.loads(
            open(os.path.join(ROOT_DIR, "firebase.json"), encoding="utf-8").read()
        )
        redirects = firebase_cfg.get("hosting", {}).get("redirects", [])
        redirect_map = {
            r.get("source"): (r.get("destination"), r.get("type"))
            for r in redirects
            if isinstance(r, dict)
        }
        for src, dst in (
            ("/marketing", "/marketing.html"),
            ("/es/marketing", "/es/marketing.html"),
            ("/pt/marketing", "/pt/marketing.html"),
        ):
            self.assertEqual(
                redirect_map.get(src),
                (dst, 301),
                f"firebase.json missing 301 redirect {src} -> {dst}",
            )


if __name__ == "__main__":
    unittest.main()
