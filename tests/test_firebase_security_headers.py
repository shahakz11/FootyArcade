"""Tests for baseline HTTP security headers in firebase.json."""

import fnmatch
import json
import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
FIREBASE_JSON = REPO_ROOT / "firebase.json"


def _firebase_glob_matches(pattern: str, path: str) -> bool:
    """Match a Firebase Hosting header glob pattern against a request path."""
    if pattern == "**":
        return True
    if pattern == path:
        return True
    if pattern.startswith("**/"):
        sub = pattern[3:]
        return fnmatch.fnmatch(path, f"*/{sub}") or fnmatch.fnmatch(path.lstrip("/"), sub)
    if pattern.endswith("/**"):
        prefix = pattern[:-2]  # includes trailing '/'
        return path.startswith(prefix)
    # Convert single-segment glob pattern to regex where '*' does not cross '/'
    regex_parts: list[str] = ["^"]
    i = 0
    while i < len(pattern):
        ch = pattern[i]
        if ch == "*" and i + 1 < len(pattern) and pattern[i + 1] == "*":
            regex_parts.append(".*")
            i += 2
            continue
        if ch == "*":
            regex_parts.append("[^/]*")
        elif ch == "?":
            regex_parts.append("[^/]")
        elif ch == "[":
            end = pattern.find("]", i + 1)
            if end != -1:
                regex_parts.append(pattern[i : end + 1])
                i = end + 1
                continue
            regex_parts.append(re.escape(ch))
        else:
            regex_parts.append(re.escape(ch))
        i += 1
    regex_parts.append("$")
    return re.match("".join(regex_parts), path) is not None


def _resolve_effective_headers(header_rules: list[dict], path: str) -> dict[str, str]:
    """Evaluate Firebase Hosting header rules sequentially; later matching rules override earlier values."""
    effective: dict[str, str] = {}
    for rule in header_rules:
        source = rule.get("source", "")
        if source and _firebase_glob_matches(source, path):
            for hdr in rule.get("headers", []):
                effective[hdr["key"]] = hdr["value"]
    return effective


def _parse_csp(csp_value: str) -> dict[str, list[str]]:
    directives: dict[str, list[str]] = {}
    for raw_part in csp_value.split(";"):
        part = raw_part.strip()
        if not part:
            continue
        tokens = part.split()
        directives[tokens[0]] = tokens[1:]
    return directives


class TestFirebaseSecurityHeaders(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(FIREBASE_JSON.read_text(encoding="utf-8"))
        self.hosting = self.config["hosting"]
        self.header_rules = self.hosting.get("headers", [])

    def _get_global_headers(self) -> dict[str, str]:
        global_rules = [r for r in self.header_rules if r.get("source") == "**"]
        self.assertEqual(
            len(global_rules),
            1,
            "Expected exactly one global header rule with source '**'",
        )
        return {h["key"]: h["value"] for h in global_rules[0].get("headers", [])}

    def test_baseline_security_headers_present(self):
        headers = self._get_global_headers()
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(
            headers.get("Referrer-Policy"),
            "strict-origin-when-cross-origin",
        )
        self.assertEqual(
            headers.get("Permissions-Policy"),
            "camera=(), microphone=(), geolocation=()",
        )
        self.assertIn("Content-Security-Policy", headers)

    def test_csp_core_directives_and_verified_origins(self):
        headers = self._get_global_headers()
        csp = _parse_csp(headers["Content-Security-Policy"])

        # Core security directives
        self.assertEqual(csp.get("default-src"), ["'self'"])
        self.assertEqual(csp.get("frame-ancestors"), ["'none'"])
        self.assertEqual(csp.get("object-src"), ["'none'"])
        self.assertEqual(csp.get("base-uri"), ["'self'"])
        self.assertEqual(csp.get("form-action"), ["'self'"])

        # Verified external script origins (+ 'unsafe-inline' for gtag/inline game scripts)
        script_src = set(csp.get("script-src", []))
        self.assertTrue(
            {
                "'self'",
                "'unsafe-inline'",
                "https://www.googletagmanager.com",
                "https://cdn.mxpnl.com",
            }.issubset(script_src)
        )
        self.assertNotIn("https://cdn.tailwindcss.com", script_src)

        # Verified external style & font origins
        style_src = set(csp.get("style-src", []))
        self.assertTrue(
            {"'self'", "'unsafe-inline'", "https://fonts.googleapis.com"}.issubset(style_src)
        )
        font_src = set(csp.get("font-src", []))
        self.assertTrue({"'self'", "https://fonts.gstatic.com"}.issubset(font_src))

        # Verified image origins (Giphy, Transfermarkt portraits, Tailwind SVG data URIs, Mixpanel EU)
        img_src = set(csp.get("img-src", []))
        self.assertTrue(
            {
                "'self'",
                "data:",
                "https://media.giphy.com",
                "https://*.giphy.com",
                "https://img.a.transfermarkt.technology",
                "https://api-eu.mixpanel.com",
            }.issubset(img_src)
        )

        # Verified connect origins (Push Reminders API, Google Apps Script + redirects, Giphy API, GA4, Mixpanel EU)
        connect_src = set(csp.get("connect-src", []))
        self.assertTrue(
            {
                "'self'",
                "https://push.playmaker.best",
                "https://script.google.com",
                "https://script.googleusercontent.com",
                "https://api.giphy.com",
                "https://www.googletagmanager.com",
                "https://www.google-analytics.com",
                "https://*.google-analytics.com",
                "https://analytics.google.com",
                "https://*.analytics.google.com",
                "https://api-eu.mixpanel.com",
                "https://cdn.mxpnl.com",
            }.issubset(connect_src)
        )
        self.assertFalse(
            any("*.workers.dev" in origin.lower() for origin in connect_src),
            "connect-src must never allowlist wildcard *.workers.dev; allowlist only the exact Worker origin",
        )

        # Verified worker origins (same-origin service worker + blob: for Mixpanel Session Replay worker)
        worker_src = set(csp.get("worker-src", []))
        self.assertTrue({"'self'", "blob:"}.issubset(worker_src))

    def test_existing_hosting_rules_preserved(self):
        self.assertEqual(self.hosting.get("public"), "dist")
        self.assertEqual(
            self.hosting.get("ignore"),
            ["firebase.json", "**/.*", "**/node_modules/**"],
        )
        self.assertGreaterEqual(len(self.hosting.get("redirects", [])), 10)

        sources = {r.get("source") for r in self.header_rules}
        for expected_source in (
            "/assets/**",
            "/games/catalog/**",
            "/sw.js",
            "**/*.html",
            "/",
            "/es/",
            "/pt/",
            "/games/*_d[1-7].html",
            "/es/games/*_d[1-7].html",
            "/pt/games/*_d[1-7].html",
        ):
            self.assertIn(expected_source, sources)

        assets_rules = [r for r in self.header_rules if r.get("source") == "/assets/**"]
        self.assertEqual(len(assets_rules), 1)
        assets_headers = {h["key"]: h["value"] for h in assets_rules[0].get("headers", [])}
        self.assertEqual(assets_headers.get("Cache-Control"), "public, max-age=2592000")

    def test_puzzle_archive_cache_control_revalidates(self):
        puzzles_rules = [r for r in self.header_rules if r.get("source") == "/games/puzzles/**"]
        self.assertEqual(
            len(puzzles_rules),
            1,
            "Expected exactly one header rule with source '/games/puzzles/**'",
        )
        puzzles_headers = {h["key"]: h["value"] for h in puzzles_rules[0].get("headers", [])}
        self.assertEqual(
            puzzles_headers.get("Cache-Control"),
            "public, max-age=300, stale-while-revalidate=86400",
        )
        self.assertNotIn("immutable", puzzles_headers.get("Cache-Control", ""))

    def test_directory_index_hubs_have_must_revalidate_cache_headers(self):
        from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS

        expected_sources: set[str] = {"/", "/es/", "/pt/"}
        non_hub_top_dirs = {"games", "assets", "es", "pt"}
        for dirname in ALLOWED_PUBLIC_DIRS:
            if dirname in non_hub_top_dirs:
                continue
            expected_sources.add(f"/{dirname}/**")

        for locale in ("es", "pt"):
            locale_dir = REPO_ROOT / locale
            for subdir in sorted(p for p in locale_dir.iterdir() if p.is_dir()):
                if subdir.name.startswith(".") or subdir.name == "games":
                    continue
                expected_sources.add(f"/{locale}/{subdir.name}/**")

        rules_by_source = {
            r.get("source"): {h["key"]: h["value"] for h in r.get("headers", [])}
            for r in self.header_rules
        }
        self.assertNotIn(
            "/pt/**",
            rules_by_source,
            "Broad '/pt/**' rule overrides '/pt/manifest.json' Cache-Control; use explicit '/pt/<hub>/**' rules instead",
        )
        for source in sorted(expected_sources):
            self.assertIn(
                source,
                rules_by_source,
                f"Missing Cache-Control header rule in firebase.json for staged hub route: {source}",
            )
            self.assertEqual(
                rules_by_source[source].get("Cache-Control"),
                "public, max-age=0, must-revalidate",
                f"Expected must-revalidate Cache-Control for staged hub route: {source}",
            )

    def test_effective_sequential_cache_headers_for_manifests_and_pt_routes(self):
        for manifest_path in ("/manifest.json", "/es/manifest.json", "/pt/manifest.json"):
            headers = _resolve_effective_headers(self.header_rules, manifest_path)
            self.assertEqual(
                headers.get("Cache-Control"),
                "public, max-age=300, stale-while-revalidate=86400",
                f"Unexpected effective Cache-Control for {manifest_path}: {headers.get('Cache-Control')!r}",
            )
            self.assertEqual(
                headers.get("Content-Type"),
                "application/manifest+json; charset=utf-8",
                f"Unexpected effective Content-Type for {manifest_path}: {headers.get('Content-Type')!r}",
            )

        for html_or_hub_path in (
            "/pt/",
            "/pt/index.html",
            "/pt/ligas/brasileirao/",
            "/pt/clubes/flamengo/",
            "/pt/selecoes/brasil/",
        ):
            headers = _resolve_effective_headers(self.header_rules, html_or_hub_path)
            self.assertEqual(
                headers.get("Cache-Control"),
                "public, max-age=0, must-revalidate",
                f"Unexpected effective Cache-Control for {html_or_hub_path}: {headers.get('Cache-Control')!r}",
            )

    def test_pwa_assets_cache_control_override(self):
        for pwa_asset_path in ("/assets/pwa/home-en-narrow.png", "/assets/pwa/home-pt-wide.png"):
            headers = _resolve_effective_headers(self.header_rules, pwa_asset_path)
            self.assertEqual(
                headers.get("Cache-Control"),
                "public, max-age=86400, stale-while-revalidate=604800",
                f"Unexpected effective Cache-Control for {pwa_asset_path}: {headers.get('Cache-Control')!r}",
            )

        non_pwa_headers = _resolve_effective_headers(self.header_rules, "/assets/logo.png")
        self.assertEqual(
            non_pwa_headers.get("Cache-Control"),
            "public, max-age=2592000",
            f"Unexpected effective Cache-Control for /assets/logo.png: {non_pwa_headers.get('Cache-Control')!r}",
        )

    def test_day_archive_rewrites_and_noindex_headers_for_all_active_games(self):
        games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        active_ids = [g["id"] for g in games if g.get("status") != "coming_soon" and g.get("id")]
        self.assertGreaterEqual(len(active_ids), 14)

        rewrites = {
            (r.get("source"), r.get("destination"))
            for r in self.hosting.get("rewrites", [])
            if isinstance(r, dict)
        }
        for gid in active_ids:
            for prefix in ("/games", "/es/games", "/pt/games"):
                expected = (f"{prefix}/{gid}_d*.html", f"{prefix}/{gid}.html")
                self.assertIn(
                    expected,
                    rewrites,
                    f"Missing dynamic day-archive rewrite in firebase.json: {expected}",
                )
                for day in (1, 7):
                    headers = _resolve_effective_headers(
                        self.header_rules, f"{prefix}/{gid}_d{day}.html"
                    )
                    self.assertEqual(
                        headers.get("X-Robots-Tag"),
                        "noindex, follow",
                        f"Expected X-Robots-Tag: noindex, follow for {prefix}/{gid}_d{day}.html",
                    )


if __name__ == "__main__":
    unittest.main()
