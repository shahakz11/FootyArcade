"""
test_async_google_fonts.py — Self-Hosted WOFF2 Fonts & CLS Fallback Regression Suite
====================================================================================
Validates that:
1. All public HTML pages (derived from scripts/stage_hosting_dist.py allowlists)
   and all 12 game templates in templates/*_template.html contain ZERO external
   fonts.googleapis.com or fonts.gstatic.com references, and non-offline pages
   preload the critical above-the-fold self-hosted WOFF2 font binaries.
2. offline.html, es/offline.html, and pt/offline.html remain self-contained with
   zero external fonts.googleapis.com / fonts.gstatic.com references.
3. Self-hosted WOFF2 binaries in games/fonts/ match src/footy-ui/web-fonts-manifest.json
   (valid wOF2 headers, SHA-256 digests, and < 120 KB critical preload budget).
4. Same-origin @font-face rules with font-display: optional, complete normal & italic
   metric-adjusted fallback @font-face rules (weights 400-800), and 1em box containment
   for .material-symbols-outlined exist in src/footy-ui/css/tokens-and-base.css and
   the built games/footy-ui.min.css bundle.
"""

from __future__ import annotations

import glob
import hashlib
import json
import os
import re
import unittest
from pathlib import Path

from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS, ALLOWED_ROOT_FILES
from scripts.sync_web_fonts import MANIFEST_REL_PATH, MAX_CRITICAL_PRELOAD_BYTES

ROOT_DIR = Path(__file__).resolve().parent.parent

LINK_TAG_RE = re.compile(r"<link\b[^>]*>", re.IGNORECASE | re.DOTALL)
PRELOAD_WOFF2_RE = re.compile(
    r'(?=.*rel=["\']preload["\'])(?=.*as=["\']font["\'])(?=.*type=["\']font/woff2["\'])',
    re.IGNORECASE | re.DOTALL,
)

OFFLINE_PAGES = frozenset({"offline.html", "es/offline.html", "pt/offline.html"})


def collect_public_html_files(root_dir: Path = ROOT_DIR) -> list[str]:
    """Return sorted relative paths for all allowlisted public HTML files."""
    public_html: list[str] = []
    for fname in ALLOWED_ROOT_FILES:
        if fname.endswith(".html") and (root_dir / fname).is_file():
            public_html.append(fname)
    for dirname in ALLOWED_PUBLIC_DIRS:
        dir_path = root_dir / dirname
        if dir_path.is_dir():
            for html_path in sorted(dir_path.rglob("*.html")):
                public_html.append(html_path.relative_to(root_dir).as_posix())
    return sorted(set(public_html))


def audit_html_google_fonts(html_text: str, label: str, expect_fonts: bool = True) -> list[str]:
    """Audit a single HTML document for zero external Google Fonts and local WOFF2 preloads."""
    errors: list[str] = []

    if "fonts.googleapis.com" in html_text:
        errors.append(f"{label}: must not reference external fonts.googleapis.com")
    if "fonts.gstatic.com" in html_text:
        errors.append(f"{label}: must not reference external fonts.gstatic.com")

    if not expect_fonts:
        return errors

    head_links = LINK_TAG_RE.findall(html_text)
    woff2_preloads = [
        tag for tag in head_links if PRELOAD_WOFF2_RE.search(tag) and "games/fonts/" in tag
    ]
    if len(woff2_preloads) < 2:
        errors.append(
            f"{label}: expected at least 2 self-hosted WOFF2 font preloads under games/fonts/, "
            f"found {len(woff2_preloads)}"
        )

    return errors


class TestAsyncGoogleFonts(unittest.TestCase):
    def test_all_public_html_pages_use_self_hosted_fonts(self):
        """Scan all public HTML pages: zero external Google Fonts, local WOFF2 preloads present."""
        public_html_files = collect_public_html_files(ROOT_DIR)
        self.assertGreaterEqual(
            len(public_html_files),
            223,
            f"Expected at least 223 public HTML files, found {len(public_html_files)}",
        )

        violations: list[str] = []
        self_hosted_page_count = 0
        offline_page_count = 0

        for rel_path in public_html_files:
            html_text = (ROOT_DIR / rel_path).read_text(encoding="utf-8")
            is_offline = rel_path in OFFLINE_PAGES
            if is_offline:
                offline_page_count += 1
            else:
                self_hosted_page_count += 1
            violations.extend(
                audit_html_google_fonts(html_text, rel_path, expect_fonts=not is_offline)
            )

        self.assertEqual(
            offline_page_count, 3, "Expected offline.html, es/offline.html, and pt/offline.html"
        )
        self.assertGreaterEqual(self_hosted_page_count, 221)
        self.assertEqual(
            violations,
            [],
            "Self-hosted web font violations found:\n" + "\n".join(violations),
        )

    def test_all_game_templates_use_self_hosted_fonts(self):
        """Verify all 12 game templates omit external Google Fonts and preload local WOFF2 fonts."""
        template_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        self.assertEqual(len(template_paths), 13, "Expected 13 game templates")

        violations: list[str] = []
        for tpath in template_paths:
            rel_path = os.path.relpath(tpath, ROOT_DIR)
            with open(tpath, encoding="utf-8") as fh:
                html_text = fh.read()
            violations.extend(audit_html_google_fonts(html_text, rel_path, expect_fonts=True))

        self.assertEqual(
            violations,
            [],
            "Template self-hosted font violations:\n" + "\n".join(violations),
        )

    def test_web_fonts_manifest_and_woff2_payload_budget(self):
        """Verify self-hosted WOFF2 binaries match manifest digests and stay under 120 KB critical preload budget."""
        manifest_path = ROOT_DIR / MANIFEST_REL_PATH
        self.assertTrue(manifest_path.is_file(), f"Missing manifest: {MANIFEST_REL_PATH}")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        fonts = manifest.get("fonts", [])
        self.assertEqual(len(fonts), 7, f"Expected 7 self-hosted font faces, found {len(fonts)}")

        critical_bytes = 0
        for entry in fonts:
            font_file = ROOT_DIR / entry["font_path"]
            self.assertTrue(font_file.is_file(), f"Missing WOFF2 binary: {entry['font_path']}")
            raw = font_file.read_bytes()
            self.assertTrue(raw.startswith(b"wOF2"), f"Invalid WOFF2 header: {entry['font_path']}")
            self.assertEqual(len(raw), entry["bytes"], f"Byte mismatch for {entry['font_path']}")
            self.assertEqual(
                hashlib.sha256(raw).hexdigest(),
                entry["sha256"],
                f"SHA-256 mismatch for {entry['font_path']}",
            )
            if entry.get("preload"):
                critical_bytes += len(raw)

        self.assertLessEqual(
            critical_bytes,
            MAX_CRITICAL_PRELOAD_BYTES,
            f"Critical preloaded WOFF2 payload ({critical_bytes} B) exceeds {MAX_CRITICAL_PRELOAD_BYTES} B",
        )

    def test_metric_adjusted_fallback_fonts_and_icon_box_containment(self):
        """Verify same-origin @font-face, normal/italic fallback metrics, and 1em Material Symbols containment."""
        source_css = (ROOT_DIR / "src" / "footy-ui" / "css" / "tokens-and-base.css").read_text(
            encoding="utf-8"
        )
        min_css = (ROOT_DIR / "games" / "footy-ui.min.css").read_text(encoding="utf-8")
        tailwind_min_css = (ROOT_DIR / "games" / "tailwind.min.css").read_text(encoding="utf-8")

        for family in (
            "Barlow Condensed",
            "Plus Jakarta Sans",
            "Barlow Condensed Fallback",
            "Plus Jakarta Sans Fallback",
        ):
            self.assertIn(family, source_css, f"Missing @font-face '{family}' in source CSS")
            self.assertIn(family, min_css, f"Missing @font-face '{family}' in footy-ui.min.css")
            self.assertIn(
                family, tailwind_min_css, f"Missing font family '{family}' in tailwind.min.css"
            )

        self.assertIn("font-display: optional", source_css)
        self.assertIn("font-style: italic", source_css)
        self.assertIn("font-weight: 400 800", source_css)
        self.assertIn("barlow-condensed-700-italic.woff2", min_css)
        self.assertIn("plus-jakarta-sans-400.woff2", min_css)

        for descriptor in (
            "size-adjust",
            "ascent-override",
            "descent-override",
            "line-gap-override",
        ):
            self.assertIn(descriptor, source_css, f"Missing {descriptor} in tokens-and-base.css")
            self.assertIn(descriptor, min_css, f"Missing {descriptor} in footy-ui.min.css")

        self.assertIn(".material-symbols-outlined", source_css)
        self.assertIn("width: 1em", source_css)
        self.assertIn("height: 1em", source_css)
        self.assertIn("overflow: hidden", source_css)
        self.assertIn(".material-symbols-outlined", min_css)
        self.assertIn("width:1em", min_css)
        self.assertIn("height:1em", min_css)
        self.assertIn("overflow:hidden", min_css)

    def test_fixture_rejects_external_google_fonts_reference(self):
        """Verify the audit helper flags any external fonts.googleapis.com or fonts.gstatic.com link."""
        bad_html = """
        <html><head>
          <link rel="preconnect" href="https://fonts.googleapis.com"/>
          <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&display=swap"/>
        </head></html>
        """
        errors = audit_html_google_fonts(bad_html, "<fixture-ext>", expect_fonts=True)
        self.assertTrue(
            any("fonts.googleapis.com" in err for err in errors),
            f"Expected external Google Fonts error, got: {errors}",
        )


if __name__ == "__main__":
    unittest.main()
