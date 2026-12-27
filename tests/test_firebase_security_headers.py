"""Tests for baseline HTTP security headers in firebase.json."""

import json
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
FIREBASE_JSON = REPO_ROOT / "firebase.json"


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

        # Verified image origins (Giphy, Transfermarkt portraits, Tailwind SVG data URIs)
        img_src = set(csp.get("img-src", []))
        self.assertTrue(
            {
                "'self'",
                "data:",
                "https://media.giphy.com",
                "https://*.giphy.com",
                "https://img.a.transfermarkt.technology",
            }.issubset(img_src)
        )

        # Verified connect origins (Push Reminders API, Google Apps Script + redirects, Giphy API, GA4)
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
            }.issubset(connect_src)
        )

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
            "/games/*_d[1-7].html",
            "/es/games/*_d[1-7].html",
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

        expected_sources: set[str] = {"/", "/es/"}
        non_hub_top_dirs = {"games", "assets", "es"}
        for dirname in ALLOWED_PUBLIC_DIRS:
            if dirname in non_hub_top_dirs:
                continue
            expected_sources.add(f"/{dirname}/**")

        es_dir = REPO_ROOT / "es"
        for subdir in sorted(p for p in es_dir.iterdir() if p.is_dir()):
            if subdir.name.startswith(".") or subdir.name == "games":
                continue
            expected_sources.add(f"/es/{subdir.name}/**")

        rules_by_source = {
            r.get("source"): {h["key"]: h["value"] for h in r.get("headers", [])}
            for r in self.header_rules
        }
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


if __name__ == "__main__":
    unittest.main()
