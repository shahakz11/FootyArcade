"""Unit tests for bilingual PWA manifests, dedicated icons, screenshots, and Spanish HTML links.

Uses only the Python 3.10+ standard library so it runs inside scripts/verify_ci.py
(compile_and_stage) without optional Pillow/Playwright dependencies.
"""

from __future__ import annotations

import fnmatch
import gzip
import json
import re
import struct
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
MAX_PRECACHE_GZIP_BYTES = 160 * 1024  # 163,840 bytes


def _read_png_dimensions(path: Path) -> tuple[int, int]:
    """Read (width, height) from a PNG file's IHDR chunk using stdlib only."""
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        raise AssertionError(f"{path} is not a valid PNG file")
    width, height = struct.unpack(">II", data[16:24])
    return width, height


def _resolve_manifest_asset(manifest_url: str, src: str) -> Path:
    """Resolve a manifest-relative or root-relative asset URL to a repo file path."""
    resolved = urlparse(urljoin(manifest_url, src))
    rel = resolved.path.lstrip("/")
    return REPO_ROOT / rel


def _load_firebase_redirect_sources() -> list[str]:
    fb_config = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
    return [
        r["source"] for r in fb_config.get("hosting", {}).get("redirects", []) if r.get("source")
    ]


def _matches_firebase_redirect(path: str, redirect_sources: list[str]) -> str | None:
    for source in redirect_sources:
        if source.endswith("/**"):
            if path.startswith(source[:-2]):
                return source
        elif "*" in source or "?" in source:
            if fnmatch.fnmatch(path, source):
                return source
        elif path == source:
            return source
    return None


class TestPwaManifests(unittest.TestCase):
    """Verify English and Spanish PWA manifests, assets, redirects, and precache budget."""

    MANIFEST_SPECS = (
        {
            "rel_path": "manifest.json",
            "url": "https://playmaker.best/manifest.json",
            "expected_id": "/",
            "expected_start_url": "/?utm_source=pwa&utm_medium=homescreen",
            "expected_scope": "/",
            "expected_lang": "en",
            "shortcut_prefix": "/games/",
        },
        {
            "rel_path": "es/manifest.json",
            "url": "https://playmaker.best/es/manifest.json",
            "expected_id": "/es/",
            "expected_start_url": "/es/?utm_source=pwa&utm_medium=homescreen",
            "expected_scope": "/es/",
            "expected_lang": "es",
            "shortcut_prefix": "/es/games/",
        },
    )

    def test_manifests_core_fields_and_localization(self) -> None:
        """Both manifests define explicit id, start_url, scope, lang, and #0e0e0e colors."""
        names = set()
        descriptions = set()
        for spec in self.MANIFEST_SPECS:
            path = REPO_ROOT / spec["rel_path"]
            self.assertTrue(path.is_file(), f"Missing manifest: {spec['rel_path']}")
            manifest = json.loads(path.read_text(encoding="utf-8"))

            self.assertEqual(manifest.get("id"), spec["expected_id"], spec["rel_path"])
            self.assertEqual(
                manifest.get("start_url"), spec["expected_start_url"], spec["rel_path"]
            )
            self.assertEqual(manifest.get("scope"), spec["expected_scope"], spec["rel_path"])
            self.assertEqual(manifest.get("lang"), spec["expected_lang"], spec["rel_path"])
            self.assertEqual(manifest.get("theme_color"), "#0e0e0e", spec["rel_path"])
            self.assertEqual(manifest.get("background_color"), "#0e0e0e", spec["rel_path"])
            self.assertEqual(manifest.get("display"), "standalone", spec["rel_path"])
            self.assertTrue(manifest.get("name"), f"Missing name in {spec['rel_path']}")
            self.assertTrue(manifest.get("short_name"), f"Missing short_name in {spec['rel_path']}")
            self.assertTrue(
                manifest.get("description"), f"Missing description in {spec['rel_path']}"
            )

            names.add(manifest["name"])
            descriptions.add(manifest["description"])

        self.assertEqual(len(names), 2, "English and Spanish manifests must have localized names")
        self.assertEqual(
            len(descriptions), 2, "English and Spanish manifests must have localized descriptions"
        )

    def test_separate_any_and_maskable_icons_with_valid_png_dimensions(self) -> None:
        """Icons separate 'any' and 'maskable' purposes, use dedicated maskable files, and match PNG IHDR dimensions."""
        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            icons = manifest.get("icons", [])
            self.assertGreaterEqual(len(icons), 4, f"Expected >=4 icons in {spec['rel_path']}")

            any_sizes: set[str] = set()
            maskable_sizes: set[str] = set()
            any_srcs: set[Path] = set()
            maskable_srcs: set[Path] = set()

            for icon in icons:
                purpose = icon.get("purpose", "")
                self.assertIn(
                    purpose,
                    ("any", "maskable"),
                    f"Combined or invalid icon purpose {purpose!r} in {spec['rel_path']}",
                )
                self.assertEqual(
                    icon.get("type"), "image/png", f"Non-PNG icon in {spec['rel_path']}"
                )

                asset_path = _resolve_manifest_asset(spec["url"], icon["src"])
                self.assertTrue(
                    asset_path.is_file(),
                    f"Missing icon file {icon['src']} ({asset_path}) referenced by {spec['rel_path']}",
                )
                width, height = _read_png_dimensions(asset_path)
                self.assertEqual(
                    f"{width}x{height}",
                    icon.get("sizes"),
                    f"Icon {icon['src']} in {spec['rel_path']} declares {icon.get('sizes')} but PNG is {width}x{height}",
                )

                if purpose == "any":
                    any_sizes.add(icon["sizes"])
                    any_srcs.add(asset_path.resolve())
                else:
                    maskable_sizes.add(icon["sizes"])
                    maskable_srcs.add(asset_path.resolve())
                    self.assertIn(
                        "maskable",
                        asset_path.name,
                        f"Maskable icon {icon['src']} should use a dedicated maskable file",
                    )

            for required_size in ("192x192", "512x512"):
                self.assertIn(
                    required_size,
                    any_sizes,
                    f"Missing {required_size} 'any' icon in {spec['rel_path']}",
                )
                self.assertIn(
                    required_size,
                    maskable_sizes,
                    f"Missing {required_size} 'maskable' icon in {spec['rel_path']}",
                )
            self.assertTrue(
                any_srcs.isdisjoint(maskable_srcs),
                f"'any' and 'maskable' icons must reference distinct files in {spec['rel_path']}",
            )

    def test_shortcuts_targets_localized_and_redirect_free(self) -> None:
        """Both manifests define localized shortcuts whose targets exist and avoid firebase.json redirects."""
        redirect_sources = _load_firebase_redirect_sources()

        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            start_resolved = urlparse(urljoin(spec["url"], manifest["start_url"]))
            self.assertIsNone(
                _matches_firebase_redirect(start_resolved.path, redirect_sources),
                f"{spec['rel_path']} start_url hits a firebase.json redirect",
            )

            shortcuts = manifest.get("shortcuts", [])
            self.assertGreaterEqual(
                len(shortcuts), 3, f"Expected >=3 shortcuts in {spec['rel_path']}"
            )
            self.assertLessEqual(len(shortcuts), 4, f"Expected <=4 shortcuts in {spec['rel_path']}")

            for sc in shortcuts:
                self.assertTrue(sc.get("name"), f"Shortcut missing name in {spec['rel_path']}")
                self.assertTrue(
                    sc.get("short_name"), f"Shortcut missing short_name in {spec['rel_path']}"
                )
                url = sc.get("url", "")
                self.assertTrue(
                    url.startswith(spec["shortcut_prefix"]),
                    f"Shortcut URL {url!r} in {spec['rel_path']} must start with {spec['shortcut_prefix']!r}",
                )
                resolved = urlparse(urljoin(spec["url"], url))
                query = parse_qs(resolved.query)
                game_id = Path(resolved.path).stem
                self.assertEqual(
                    query.get("utm_source"),
                    ["pwa"],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_source=pwa",
                )
                self.assertEqual(
                    query.get("utm_medium"),
                    ["shortcut"],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_medium=shortcut",
                )
                self.assertEqual(
                    query.get("utm_content"),
                    [game_id],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_content={game_id}",
                )
                matched = _matches_firebase_redirect(resolved.path, redirect_sources)
                self.assertIsNone(
                    matched,
                    f"Shortcut {url!r} in {spec['rel_path']} hits firebase.json redirect {matched!r}",
                )
                target_file = REPO_ROOT / resolved.path.lstrip("/")
                self.assertTrue(
                    target_file.is_file(),
                    f"Shortcut target {url!r} ({target_file}) does not exist on disk",
                )
                sc_icons = sc.get("icons", [])
                self.assertGreaterEqual(len(sc_icons), 1, f"Shortcut {url!r} missing icons")
                for sc_icon in sc_icons:
                    sc_icon_path = _resolve_manifest_asset(spec["url"], sc_icon["src"])
                    self.assertTrue(
                        sc_icon_path.is_file(), f"Missing shortcut icon {sc_icon['src']}"
                    )
                    w, h = _read_png_dimensions(sc_icon_path)
                    self.assertEqual(f"{w}x{h}", sc_icon.get("sizes"))

    def test_screenshots_narrow_and_wide_under_assets_pwa(self) -> None:
        """Both manifests provide valid narrow and wide PNG screenshots stored under assets/pwa/."""
        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            screenshots = manifest.get("screenshots", [])
            self.assertGreaterEqual(
                len(screenshots), 2, f"Expected >=2 screenshots in {spec['rel_path']}"
            )

            form_factors: set[str] = set()
            for shot in screenshots:
                ff = shot.get("form_factor")
                self.assertIn(
                    ff, ("narrow", "wide"), f"Invalid form_factor {ff!r} in {spec['rel_path']}"
                )
                form_factors.add(ff)
                self.assertEqual(shot.get("type"), "image/png")

                asset_path = _resolve_manifest_asset(spec["url"], shot["src"])
                self.assertTrue(asset_path.is_file(), f"Missing screenshot {shot['src']}")
                rel = asset_path.relative_to(REPO_ROOT).as_posix()
                self.assertTrue(
                    rel.startswith("assets/pwa/"),
                    f"Screenshot {rel} must live under assets/pwa/",
                )
                width, height = _read_png_dimensions(asset_path)
                self.assertEqual(f"{width}x{height}", shot.get("sizes"))
                if ff == "narrow":
                    self.assertGreaterEqual(
                        height, width, f"Narrow screenshot {rel} should be portrait"
                    )
                else:
                    self.assertGreater(width, height, f"Wide screenshot {rel} should be landscape")

            self.assertEqual(
                form_factors,
                {"narrow", "wide"},
                f"Missing narrow/wide screenshot in {spec['rel_path']}",
            )

    def test_all_spanish_html_pages_link_to_spanish_manifest(self) -> None:
        """Every Spanish HTML file with a manifest link must resolve to /es/manifest.json."""
        es_dir = REPO_ROOT / "es"
        checked = 0
        violations: list[str] = []

        for html_path in sorted(es_dir.rglob("*.html")):
            text = html_path.read_text(encoding="utf-8", errors="ignore")
            for match in re.finditer(
                r'<link\b[^>]*rel=["\']manifest["\'][^>]*>', text, re.IGNORECASE
            ):
                href_match = re.search(r'href=["\']([^"\']+)["\']', match.group(0), re.IGNORECASE)
                self.assertIsNotNone(href_match, f"Manifest link without href in {html_path}")
                href = href_match.group(1)
                page_url = "https://playmaker.best/" + html_path.relative_to(REPO_ROOT).as_posix()
                resolved_path = urlparse(urljoin(page_url, href)).path
                checked += 1
                if resolved_path != "/es/manifest.json":
                    violations.append(
                        f"{html_path.relative_to(REPO_ROOT)} has href={href!r} -> {resolved_path!r}"
                    )

        self.assertGreaterEqual(
            checked, 100, f"Expected >=100 Spanish pages with manifest links, got {checked}"
        )
        self.assertEqual(
            violations,
            [],
            "Spanish HTML pages pointing to non-Spanish manifest:\n" + "\n".join(violations[:20]),
        )

    def test_robots_allows_spanish_manifest_and_sw_precache_budget(self) -> None:
        """robots.txt allows /es/manifest.json and sw.js precaches ./es/manifest.json within 160 KiB gz9 without new PWA assets."""
        robots_text = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        self.assertIn("Allow: /manifest.json", robots_text)
        self.assertIn("Allow: /es/manifest.json", robots_text)

        sw_text = (REPO_ROOT / "sw.js").read_text(encoding="utf-8")
        precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw_text, re.DOTALL)
        self.assertIsNotNone(precache_match, "PRECACHE_ASSETS not found in sw.js")
        entries = re.findall(r"'([^']+)'", precache_match.group(1))
        self.assertIn(
            "./es/manifest.json",
            entries,
            "sw.js PRECACHE_ASSETS must precache ./es/manifest.json for offline Spanish PWA metadata",
        )

        total_gz9 = 0
        for entry in entries:
            self.assertNotIn("icon-maskable", entry)
            self.assertNotIn("assets/pwa/", entry)
            rel_path = entry.split("?", 1)[0].lstrip("./")
            full_path = REPO_ROOT / rel_path
            self.assertTrue(full_path.is_file(), f"Missing precache asset: {rel_path}")
            total_gz9 += len(gzip.compress(full_path.read_bytes(), compresslevel=9))

        self.assertLessEqual(
            total_gz9,
            MAX_PRECACHE_GZIP_BYTES,
            f"sw.js PRECACHE_ASSETS gz9 payload ({total_gz9} B) exceeds 160 KiB ({MAX_PRECACHE_GZIP_BYTES} B)",
        )


if __name__ == "__main__":
    unittest.main()
