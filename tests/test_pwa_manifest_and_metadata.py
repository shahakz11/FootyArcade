"""Python stdlib tests for PWA manifests, PNG icon dimensions, and staged HTML metadata.

Uses only the Python 3.10+ standard library (unittest, json, re, struct, tempfile)
so it runs in both CI `python-stdlib-tests` and `scripts/verify_ci.py` with zero
extra dependencies and zero skipped tests.
"""

from __future__ import annotations

import json
import re
import struct
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urljoin, urlparse

from scripts.stage_hosting_dist import stage_hosting_dist

REPO_ROOT = Path(__file__).resolve().parent.parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
VALID_DISPLAY_MODES = frozenset({"fullscreen", "standalone", "minimal-ui", "browser"})


def read_png_dimensions(png_path: Path) -> tuple[int, int]:
    """Read (width, height) from a PNG file's IHDR chunk using stdlib struct."""
    header = png_path.read_bytes()[:24]
    if len(header) < 24 or header[:8] != PNG_SIGNATURE or header[12:16] != b"IHDR":
        raise AssertionError(f"{png_path} is not a valid PNG file")
    return struct.unpack(">II", header[16:24])


def resolve_manifest_asset(root: Path, manifest_url: str, src: str) -> Path:
    """Resolve a manifest-relative or root-relative asset src against root."""
    resolved_path = urlparse(urljoin(manifest_url, src)).path.lstrip("/")
    return root / resolved_path


def iter_present_manifests(root: Path) -> list[tuple[str, str, Path]]:
    """Return (rel_path, canonical_url, full_path) for manifest.json and optional es/manifest.json."""
    manifests = [
        ("manifest.json", "https://playmaker.best/manifest.json", root / "manifest.json"),
    ]
    es_manifest = root / "es" / "manifest.json"
    if es_manifest.is_file():
        manifests.append(
            ("es/manifest.json", "https://playmaker.best/es/manifest.json", es_manifest)
        )
    return manifests


class TestPwaManifestAndMetadata(unittest.TestCase):
    """Validate PWA manifest contracts, PNG icon dimensions, and staged HTML metadata."""

    def test_manifest_schema_fields(self) -> None:
        """manifest.json (and es/manifest.json when present) define valid core PWA fields."""
        manifests = iter_present_manifests(REPO_ROOT)
        self.assertGreaterEqual(len(manifests), 1)

        for rel_path, _url, full_path in manifests:
            with self.subTest(manifest=rel_path):
                self.assertTrue(full_path.is_file(), f"Missing manifest file: {rel_path}")
                data = json.loads(full_path.read_text(encoding="utf-8"))
                self.assertIsInstance(data, dict)

                for required_str in (
                    "name",
                    "short_name",
                    "description",
                    "start_url",
                    "scope",
                    "display",
                    "background_color",
                    "theme_color",
                ):
                    value = data.get(required_str)
                    self.assertIsInstance(
                        value, str, f"{rel_path} field {required_str!r} must be a string"
                    )
                    self.assertTrue(
                        value.strip(), f"{rel_path} field {required_str!r} must be non-empty"
                    )

                self.assertIn(
                    data["display"],
                    VALID_DISPLAY_MODES,
                    f"{rel_path} has invalid display mode {data['display']!r}",
                )
                self.assertRegex(
                    data["background_color"],
                    HEX_COLOR_RE,
                    f"{rel_path} background_color must be a 6-digit hex color",
                )
                self.assertRegex(
                    data["theme_color"],
                    HEX_COLOR_RE,
                    f"{rel_path} theme_color must be a 6-digit hex color",
                )

                icons = data.get("icons")
                self.assertIsInstance(icons, list, f"{rel_path} icons must be a list")
                self.assertGreaterEqual(len(icons), 2, f"{rel_path} must declare at least 2 icons")

                if rel_path == "manifest.json":
                    self.assertEqual(
                        data.get("start_url"), "/?utm_source=pwa&utm_medium=homescreen"
                    )
                    self.assertEqual(data.get("scope"), "/")
                elif rel_path == "es/manifest.json":
                    self.assertEqual(data.get("lang"), "es")
                    self.assertEqual(
                        data.get("start_url"), "/es/?utm_source=pwa&utm_medium=homescreen"
                    )
                    self.assertEqual(data.get("scope"), "/es/")

    def test_manifest_icons_exist_and_match_png_dimensions(self) -> None:
        """Every PNG icon in manifest.json (and es/manifest.json) exists and matches its IHDR dimensions."""
        for rel_path, manifest_url, full_path in iter_present_manifests(REPO_ROOT):
            with self.subTest(manifest=rel_path):
                data = json.loads(full_path.read_text(encoding="utf-8"))
                declared_sizes: set[str] = set()

                for icon in data.get("icons", []):
                    src = icon.get("src", "")
                    sizes = icon.get("sizes", "")
                    mime = icon.get("type", "")

                    self.assertTrue(src, f"{rel_path} icon missing src")
                    self.assertEqual(
                        mime, "image/png", f"{rel_path} icon {src!r} must be image/png"
                    )

                    icon_path = resolve_manifest_asset(REPO_ROOT, manifest_url, src)
                    self.assertTrue(
                        icon_path.is_file(),
                        f"{rel_path} references missing icon {src!r} ({icon_path})",
                    )
                    width, height = read_png_dimensions(icon_path)
                    self.assertEqual(
                        f"{width}x{height}",
                        sizes,
                        f"{rel_path} icon {src!r} declares sizes={sizes!r} but PNG is {width}x{height}",
                    )
                    declared_sizes.add(sizes)

                for required_size in ("192x192", "512x512"):
                    self.assertIn(
                        required_size,
                        declared_sizes,
                        f"{rel_path} must include a {required_size} PNG icon",
                    )

    def test_staged_html_pwa_metadata_and_assets(self) -> None:
        """Staged dist/ contains manifests, icons, sw.js, offline pages, and aligned HTML PWA <head> tags."""
        root_manifest = json.loads((REPO_ROOT / "manifest.json").read_text(encoding="utf-8"))
        expected_theme_color = root_manifest["theme_color"].lower()
        games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        has_es_manifest = (REPO_ROOT / "es" / "manifest.json").is_file()

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)

            # Core PWA runtime files must be present in staged dist/
            for required_file in (
                "manifest.json",
                "sw.js",
                "offline.html",
                "es/offline.html",
            ):
                self.assertTrue(
                    (dist_dir / required_file).is_file(),
                    f"Missing required PWA file in staged dist/: {required_file}",
                )
            if has_es_manifest:
                self.assertTrue(
                    (dist_dir / "es" / "manifest.json").is_file(),
                    "Missing es/manifest.json in staged dist/",
                )

            # Every icon referenced by staged manifests must exist in dist/ with valid PNG header
            for rel_path, manifest_url, full_path in iter_present_manifests(dist_dir):
                manifest_data = json.loads(full_path.read_text(encoding="utf-8"))
                for icon in manifest_data.get("icons", []):
                    staged_icon = resolve_manifest_asset(dist_dir, manifest_url, icon["src"])
                    self.assertTrue(
                        staged_icon.is_file(),
                        f"Staged {rel_path} icon missing in dist/: {icon['src']}",
                    )
                    w, h = read_png_dimensions(staged_icon)
                    self.assertEqual(f"{w}x{h}", icon["sizes"])

            # Verify core staged HTML pages (EN + ES lobbies and active games)
            staged_pages: list[tuple[str, str]] = [
                ("index.html", "/manifest.json"),
                ("es/index.html", "/es/manifest.json" if has_es_manifest else "/manifest.json"),
            ]
            for game in games:
                en_rel = game["link"].lstrip("/")
                es_rel = game["link_es"].lstrip("/")
                staged_pages.append((en_rel, "/manifest.json"))
                staged_pages.append(
                    (es_rel, "/es/manifest.json" if has_es_manifest else "/manifest.json")
                )

            theme_color_checked = 0
            for rel_html, expected_manifest_path in staged_pages:
                html_path = dist_dir / rel_html
                self.assertTrue(html_path.is_file(), f"Missing staged HTML page: {rel_html}")
                html_text = html_path.read_text(encoding="utf-8", errors="ignore")
                page_url = f"https://playmaker.best/{rel_html}"

                # <link rel="manifest" href="...">
                manifest_link = re.search(
                    r'<link\b[^>]*rel=["\']manifest["\'][^>]*>', html_text, re.IGNORECASE
                )
                self.assertIsNotNone(
                    manifest_link, f"Staged page {rel_html} is missing <link rel='manifest'>"
                )
                href_match = re.search(
                    r'href=["\']([^"\']+)["\']', manifest_link.group(0), re.IGNORECASE
                )
                self.assertIsNotNone(href_match, f"Manifest link without href in {rel_html}")
                resolved_manifest = urlparse(urljoin(page_url, href_match.group(1))).path
                self.assertEqual(
                    resolved_manifest,
                    expected_manifest_path,
                    f"Staged {rel_html} manifest link resolves to {resolved_manifest!r}, expected {expected_manifest_path!r}",
                )

                # <link rel="apple-touch-icon" href="...">
                ati_link = re.search(
                    r'<link\b[^>]*rel=["\']apple-touch-icon["\'][^>]*>', html_text, re.IGNORECASE
                )
                self.assertIsNotNone(
                    ati_link, f"Staged page {rel_html} is missing <link rel='apple-touch-icon'>"
                )
                ati_href = re.search(r'href=["\']([^"\']+)["\']', ati_link.group(0), re.IGNORECASE)
                self.assertIsNotNone(ati_href, f"apple-touch-icon link without href in {rel_html}")
                resolved_ati = resolve_manifest_asset(dist_dir, page_url, ati_href.group(1))
                self.assertTrue(
                    resolved_ati.is_file(),
                    f"Staged {rel_html} apple-touch-icon target missing: {ati_href.group(1)}",
                )

                # <meta name="theme-color" content="...">
                tc_tag = re.search(
                    r'<meta\b[^>]*name=["\']theme-color["\'][^>]*>', html_text, re.IGNORECASE
                )
                self.assertIsNotNone(
                    tc_tag, f"Staged page {rel_html} is missing <meta name='theme-color'>"
                )
                tc_content = re.search(
                    r'content=["\']([^"\']+)["\']', tc_tag.group(0), re.IGNORECASE
                )
                self.assertIsNotNone(
                    tc_content, f"Staged {rel_html} theme-color tag missing content attribute"
                )
                self.assertEqual(
                    tc_content.group(1).strip().lower(),
                    expected_theme_color,
                    f"Staged {rel_html} theme-color {tc_content.group(1)!r} != manifest {expected_theme_color!r}",
                )
                theme_color_checked += 1

            self.assertEqual(theme_color_checked, len(staged_pages))

    def test_dark_theme_color_token_parity(self) -> None:
        """Dark theme-color values match --fa-bg-rgb from :root[data-theme='dark'] across runtime, offline, and staged HTML."""
        tokens_css = (REPO_ROOT / "src" / "footy-ui" / "css" / "tokens-and-base.css").read_text(
            encoding="utf-8"
        )
        dark_block_match = re.search(
            r":root\[data-theme=['\"]dark['\"]\]\s*\{([^}]*)\}",
            tokens_css,
            re.DOTALL,
        )
        self.assertIsNotNone(
            dark_block_match,
            "Could not locate :root[data-theme='dark'] block in src/footy-ui/css/tokens-and-base.css",
        )
        rgb_match = re.search(
            r"--fa-bg-rgb\s*:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*;",
            dark_block_match.group(1),
        )
        self.assertIsNotNone(
            rgb_match,
            "Could not locate --fa-bg-rgb inside :root[data-theme='dark'] in src/footy-ui/css/tokens-and-base.css",
        )
        channels = tuple(int(v) for v in rgb_match.groups())
        for ch in channels:
            self.assertTrue(0 <= ch <= 255, f"Invalid RGB channel in --fa-bg-rgb: {ch}")
        expected_dark_hex = f"#{channels[0]:02x}{channels[1]:02x}{channels[2]:02x}"

        dark_ternary_re = re.compile(
            r"""===?\s*['"]dark['"]\s*\?\s*['"](#[0-9a-fA-F]{6})['"]\s*:\s*['"]#f8fafc['"]"""
        )

        source_targets = [
            "games/footy-consent-init.js",
            "src/footy-ui/js/core.js",
            "templates/offline/offline.html",
            "offline.html",
            "es/offline.html",
        ]
        for rel_path in source_targets:
            with self.subTest(target=rel_path):
                content = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                self.assertNotIn(
                    "#0e0e0e",
                    content.lower(),
                    f"Legacy #0e0e0e dark theme-color found in {rel_path}",
                )
                match = dark_ternary_re.search(content)
                self.assertIsNotNone(
                    match,
                    f"Could not locate dark theme-color ternary expression in {rel_path}",
                )
                self.assertEqual(
                    match.group(1).lower(),
                    expected_dark_hex,
                    f"{rel_path} dark theme-color {match.group(1)!r} != --fa-bg-rgb {expected_dark_hex!r}",
                )

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)
            staged_html_files = sorted(dist_dir.rglob("*.html"))
            self.assertGreater(len(staged_html_files), 0, "No staged HTML files found in dist/")

            for html_path in staged_html_files:
                rel_html = html_path.relative_to(dist_dir).as_posix()
                html_text = html_path.read_text(encoding="utf-8", errors="ignore")
                self.assertNotIn(
                    "#0e0e0e",
                    html_text.lower(),
                    f"Legacy #0e0e0e found in staged HTML page {rel_html}",
                )
                match = dark_ternary_re.search(html_text)
                self.assertIsNotNone(
                    match,
                    f"Staged HTML page {rel_html} is missing inline dark theme-color script",
                )
                self.assertEqual(
                    match.group(1).lower(),
                    expected_dark_hex,
                    f"Staged {rel_html} dark theme-color {match.group(1)!r} != --fa-bg-rgb {expected_dark_hex!r}",
                )


if __name__ == "__main__":
    unittest.main()
