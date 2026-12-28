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

from scripts.stage_hosting_dist import _verify_staged_html_pwa_metadata, stage_hosting_dist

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
    """Return (rel_path, canonical_url, full_path) for manifest.json and optional es/ and pt/ manifests."""
    manifests = [
        ("manifest.json", "https://playmaker.best/manifest.json", root / "manifest.json"),
    ]
    for locale in ("es", "pt"):
        locale_manifest = root / locale / "manifest.json"
        if locale_manifest.is_file():
            manifests.append(
                (
                    f"{locale}/manifest.json",
                    f"https://playmaker.best/{locale}/manifest.json",
                    locale_manifest,
                )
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
                elif rel_path == "pt/manifest.json":
                    self.assertEqual(data.get("lang"), "pt-BR")
                    self.assertEqual(
                        data.get("start_url"), "/pt/?utm_source=pwa&utm_medium=homescreen"
                    )
                    self.assertEqual(data.get("scope"), "/pt/")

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
        """Staged dist/ contains manifests, icons, sw.js, offline pages, and aligned HTML PWA <head> tags across all staged pages."""
        games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        has_es_manifest = (REPO_ROOT / "es" / "manifest.json").is_file()
        has_pt_manifest = (REPO_ROOT / "pt" / "manifest.json").is_file()

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)

            # Core PWA runtime files must be present in staged dist/
            for required_file in (
                "manifest.json",
                "sw.js",
                "offline.html",
                "es/offline.html",
                "pt/offline.html",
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
            if has_pt_manifest:
                self.assertTrue(
                    (dist_dir / "pt" / "manifest.json").is_file(),
                    "Missing pt/manifest.json in staged dist/",
                )

            # Every icon and screenshot referenced by staged manifests must exist in dist/ with valid PNG header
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
                for shot in manifest_data.get("screenshots", []):
                    staged_shot = resolve_manifest_asset(dist_dir, manifest_url, shot["src"])
                    self.assertTrue(
                        staged_shot.is_file(),
                        f"Staged {rel_path} screenshot missing in dist/: {shot['src']}",
                    )
                    w, h = read_png_dimensions(staged_shot)
                    self.assertEqual(f"{w}x{h}", shot["sizes"])

            # Core lobby and active game pages must exist in staged dist/
            core_pages = ["index.html", "es/index.html", "pt/index.html"]
            for game in games:
                core_pages.append(game["link"].lstrip("/"))
                core_pages.append(game["link_es"].lstrip("/"))
            for rel_html in core_pages:
                self.assertTrue(
                    (dist_dir / rel_html).is_file(), f"Missing staged HTML page: {rel_html}"
                )

            # Verify every staged HTML file via the shared staging verifier
            total_staged_html = len(list(dist_dir.rglob("*.html")))
            pwa_errors, html_checked = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertEqual(
                pwa_errors,
                [],
                "Staged HTML PWA metadata verification failed:\n" + "\n".join(pwa_errors[:20]),
            )
            self.assertEqual(html_checked, total_staged_html)
            self.assertGreaterEqual(
                html_checked,
                700,
                f"Expected >=700 staged HTML files to be verified, got {html_checked}",
            )

    def test_verify_staged_html_pwa_metadata_rejects_regressions(self) -> None:
        """_verify_staged_html_pwa_metadata rejects cross-locale manifests, broken icons, wrong theme-color, and missing __faPwaBuffer."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            (dist_dir / "assets").mkdir(parents=True)
            (dist_dir / "es").mkdir(parents=True)
            (dist_dir / "pt").mkdir(parents=True)
            (dist_dir / "manifest.json").write_text(
                json.dumps({"name": "Playmaker", "theme_color": "#f8fafc"}), encoding="utf-8"
            )
            (dist_dir / "es" / "manifest.json").write_text(
                json.dumps({"name": "Playmaker ES", "theme_color": "#f8fafc"}), encoding="utf-8"
            )
            (dist_dir / "pt" / "manifest.json").write_text(
                json.dumps({"name": "Playmaker PT", "theme_color": "#f8fafc"}), encoding="utf-8"
            )
            (dist_dir / "assets" / "apple-touch-icon.png").write_bytes(b"png")

            def _page(
                manifest_href: str,
                icon_href: str = "/assets/apple-touch-icon.png",
                theme_color: str = "#f8fafc",
                include_buffer: bool = True,
            ) -> str:
                buf = "<script>window.__faPwaBuffer=[];</script>" if include_buffer else ""
                return (
                    "<!DOCTYPE html><html><head>"
                    f'<link rel="manifest" href="{manifest_href}">'
                    f'<meta name="theme-color" content="{theme_color}">'
                    f'<link rel="apple-touch-icon" href="{icon_href}">'
                    f"{buf}</head><body>ok</body></html>"
                )

            # Clean baseline including offline pages exempt from __faPwaBuffer
            (dist_dir / "index.html").write_text(_page("/manifest.json"), encoding="utf-8")
            (dist_dir / "es" / "index.html").write_text(
                _page("/es/manifest.json"), encoding="utf-8"
            )
            (dist_dir / "pt" / "index.html").write_text(
                _page("/pt/manifest.json"), encoding="utf-8"
            )
            (dist_dir / "offline.html").write_text(
                _page("/manifest.json", include_buffer=False), encoding="utf-8"
            )
            (dist_dir / "es" / "offline.html").write_text(
                _page("/es/manifest.json", include_buffer=False), encoding="utf-8"
            )
            (dist_dir / "pt" / "offline.html").write_text(
                _page("/pt/manifest.json", include_buffer=False), encoding="utf-8"
            )
            errors, checked = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertEqual(errors, [], f"Expected clean baseline, got: {errors}")
            self.assertEqual(checked, 6)

            # 0. Locale manifest theme_color drift
            (dist_dir / "pt" / "manifest.json").write_text(
                json.dumps({"name": "Playmaker PT", "theme_color": "#0e0e0e"}), encoding="utf-8"
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("pt/manifest.json" in err and "theme_color" in err for err in errors),
                f"Expected PT manifest theme_color drift error, got: {errors}",
            )
            (dist_dir / "pt" / "manifest.json").write_text(
                json.dumps({"name": "Playmaker PT", "theme_color": "#f8fafc"}), encoding="utf-8"
            )

            # 1. Spanish page pointing to English /manifest.json
            (dist_dir / "es" / "index.html").write_text(_page("/manifest.json"), encoding="utf-8")
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("es/index.html" in err and "/es/manifest.json" in err for err in errors),
                f"Expected ES locale manifest error, got: {errors}",
            )
            (dist_dir / "es" / "index.html").write_text(
                _page("/es/manifest.json"), encoding="utf-8"
            )

            # 2. English page pointing to Spanish /es/manifest.json
            (dist_dir / "index.html").write_text(_page("/es/manifest.json"), encoding="utf-8")
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("index.html" in err and "/manifest.json" in err for err in errors),
                f"Expected EN locale manifest error, got: {errors}",
            )
            (dist_dir / "index.html").write_text(_page("/manifest.json"), encoding="utf-8")

            # 3. Broken apple-touch-icon target
            (dist_dir / "index.html").write_text(
                _page("/manifest.json", icon_href="/assets/missing-icon.png"), encoding="utf-8"
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("apple-touch-icon" in err and "index.html" in err for err in errors),
                f"Expected broken apple-touch-icon error, got: {errors}",
            )

            # 4. Wrong theme-color
            (dist_dir / "index.html").write_text(
                _page("/manifest.json", theme_color="#0e0e0e"), encoding="utf-8"
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("theme-color" in err and "#f8fafc" in err for err in errors),
                f"Expected theme-color mismatch error, got: {errors}",
            )

            # 5. Missing __faPwaBuffer on non-offline page
            (dist_dir / "index.html").write_text(
                _page("/manifest.json", include_buffer=False), encoding="utf-8"
            )
            errors, _ = _verify_staged_html_pwa_metadata(dist_dir)
            self.assertTrue(
                any("__faPwaBuffer" in err and "index.html" in err for err in errors),
                f"Expected missing __faPwaBuffer error, got: {errors}",
            )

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
            "pt/offline.html",
            "pt/index.html",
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

    def test_pt_manifest_generator_and_staging_verifier_reject_drift(self) -> None:
        """generate_pt_manifest matches committed pt/manifest.json and _verify_pt_pilot_and_latam_hubs catches drift."""
        import fetch_daily
        from scripts.stage_hosting_dist import _verify_pt_pilot_and_latam_hubs

        committed_pt = (REPO_ROOT / "pt" / "manifest.json").read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            generated_path = Path(fetch_daily.generate_pt_manifest(root_dir=str(tmp_path)))
            self.assertEqual(
                generated_path.read_text(encoding="utf-8"),
                committed_pt,
                "Committed pt/manifest.json has drifted from fetch_daily.generate_pt_manifest()",
            )

            dist_dir = tmp_path / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)
            self.assertEqual(_verify_pt_pilot_and_latam_hubs(dist_dir), [])

            pt_manifest_path = dist_dir / "pt" / "manifest.json"
            base_manifest = json.loads(pt_manifest_path.read_text(encoding="utf-8"))

            # 1. Missing 1024x1024 icon
            mutated = json.loads(json.dumps(base_manifest))
            mutated["icons"] = [i for i in mutated["icons"] if i.get("sizes") != "1024x1024"]
            pt_manifest_path.write_text(json.dumps(mutated), encoding="utf-8")
            errs = _verify_pt_pilot_and_latam_hubs(dist_dir)
            self.assertTrue(any("1024x1024" in e or "5 icons" in e for e in errs), errs)

            # 2. Missing screenshots
            mutated = json.loads(json.dumps(base_manifest))
            mutated["screenshots"] = []
            pt_manifest_path.write_text(json.dumps(mutated), encoding="utf-8")
            errs = _verify_pt_pilot_and_latam_hubs(dist_dir)
            self.assertTrue(any("screenshots" in e for e in errs), errs)

            # 3. Invalid shortcut URL
            mutated = json.loads(json.dumps(base_manifest))
            mutated["shortcuts"][0]["url"] = "/games/top_transfers.html"
            pt_manifest_path.write_text(json.dumps(mutated), encoding="utf-8")
            errs = _verify_pt_pilot_and_latam_hubs(dist_dir)
            self.assertTrue(any("shortcut url" in e for e in errs), errs)

            # 4. Wrong scope
            mutated = json.loads(json.dumps(base_manifest))
            mutated["scope"] = "/"
            pt_manifest_path.write_text(json.dumps(mutated), encoding="utf-8")
            errs = _verify_pt_pilot_and_latam_hubs(dist_dir)
            self.assertTrue(any("scope='/pt/'" in e for e in errs), errs)

            # 5. Drifted theme_color
            mutated = json.loads(json.dumps(base_manifest))
            mutated["theme_color"] = "#0e0e0e"
            pt_manifest_path.write_text(json.dumps(mutated), encoding="utf-8")
            errs = _verify_pt_pilot_and_latam_hubs(dist_dir)
            self.assertTrue(any("theme_color" in e for e in errs), errs)


if __name__ == "__main__":
    unittest.main()
