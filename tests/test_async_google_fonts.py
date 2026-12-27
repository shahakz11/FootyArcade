"""
test_async_google_fonts.py — Async Google Fonts & CLS Fallback Regression Suite
===============================================================================
Validates that:
1. All public HTML pages (derived from scripts/stage_hosting_dist.py allowlists)
   and all 12 game templates in templates/*_template.html load the text Google
   Fonts stylesheet asynchronously (no synchronous render-blocking stylesheet
   links outside <noscript>), keep rel="preconnect" hints, provide a <noscript>
   fallback <link rel="stylesheet"> tag, and do NOT load Material Symbols from
   external Google Fonts (icons are self-hosted via games/footy-ui.min.css).
2. offline.html, es/offline.html, and pt/offline.html remain self-contained with
   zero external fonts.googleapis.com references.
3. Metric-adjusted fallback @font-face rules (size-adjust, ascent-override,
   descent-override, line-gap-override) and 1em box containment for
   .material-symbols-outlined exist in src/footy-ui/css/tokens-and-base.css and
   the built games/footy-ui.min.css bundle.
4. Fixture checks confirm the scanner catches synchronous render-blocking
   fonts.googleapis.com stylesheet links outside <noscript>.
"""

from __future__ import annotations

import glob
import os
import re
import unittest
from pathlib import Path

from scripts.stage_hosting_dist import ALLOWED_PUBLIC_DIRS, ALLOWED_ROOT_FILES

ROOT_DIR = Path(__file__).resolve().parent.parent

NOSCRIPT_RE = re.compile(r"<noscript\b[^>]*>.*?</noscript>", re.IGNORECASE | re.DOTALL)
LINK_TAG_RE = re.compile(r"<link\b[^>]*>", re.IGNORECASE | re.DOTALL)
REL_STYLESHEET_RE = re.compile(r'rel=["\']stylesheet["\']', re.IGNORECASE)
REL_PRECONNECT_RE = re.compile(r'rel=["\']preconnect["\']', re.IGNORECASE)
MEDIA_PRINT_RE = re.compile(r'media=["\']print["\']', re.IGNORECASE)
ONLOAD_MEDIA_RE = re.compile(r"onload=[\"'][^\"']*this\.media=", re.IGNORECASE)
PRELOAD_STYLE_RE = re.compile(
    r'(?=.*rel=["\']preload["\'])(?=.*as=["\']style["\'])',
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
    """Audit a single HTML document for non-blocking Google Fonts loading."""
    errors: list[str] = []
    without_noscript = NOSCRIPT_RE.sub("", html_text)
    noscript_html = "\n".join(NOSCRIPT_RE.findall(html_text))

    head_links = LINK_TAG_RE.findall(without_noscript)
    gfonts_css_links = [tag for tag in head_links if "fonts.googleapis.com/css2" in tag]

    if not expect_fonts:
        if gfonts_css_links or "fonts.googleapis.com" in html_text:
            errors.append(f"{label}: offline page must not reference fonts.googleapis.com")
        return errors

    has_preconnect_api = any(
        REL_PRECONNECT_RE.search(tag) and "https://fonts.googleapis.com" in tag
        for tag in head_links
    )
    has_preconnect_static = any(
        REL_PRECONNECT_RE.search(tag) and "https://fonts.gstatic.com" in tag for tag in head_links
    )
    if not has_preconnect_api:
        errors.append(f"{label}: missing rel='preconnect' for https://fonts.googleapis.com")
    if not has_preconnect_static:
        errors.append(f"{label}: missing rel='preconnect' for https://fonts.gstatic.com")

    async_stylesheets = 0
    for tag in gfonts_css_links:
        if "Material+Symbols" in tag or "Material Symbols" in tag:
            errors.append(
                f"{label}: Material Symbols must be self-hosted, not loaded from Google Fonts: {tag.strip()}"
            )
        if REL_STYLESHEET_RE.search(tag):
            if MEDIA_PRINT_RE.search(tag) and ONLOAD_MEDIA_RE.search(tag):
                async_stylesheets += 1
            else:
                errors.append(
                    f"{label}: synchronous render-blocking Google Fonts stylesheet outside <noscript>: {tag.strip()}"
                )
        elif PRELOAD_STYLE_RE.search(tag) and ONLOAD_MEDIA_RE.search(tag):
            async_stylesheets += 1

    if async_stylesheets < 1:
        errors.append(
            f"{label}: expected at least 1 async Google Fonts stylesheet link, found {async_stylesheets}"
        )

    noscript_gfonts = [
        tag
        for tag in LINK_TAG_RE.findall(noscript_html)
        if "fonts.googleapis.com/css2" in tag and REL_STYLESHEET_RE.search(tag)
    ]
    for tag in noscript_gfonts:
        if "Material+Symbols" in tag or "Material Symbols" in tag:
            errors.append(
                f"{label}: <noscript> must not reference external Google Fonts Material Symbols: {tag.strip()}"
            )
    if len(noscript_gfonts) < 1:
        errors.append(
            f"{label}: expected at least 1 <noscript> fallback Google Fonts stylesheet, found {len(noscript_gfonts)}"
        )

    return errors


class TestAsyncGoogleFonts(unittest.TestCase):
    def test_all_public_html_pages_load_google_fonts_asynchronously(self):
        """Scan all public HTML pages: 221+ async, 0 sync outside <noscript>, 3 offline pages omit fonts."""
        public_html_files = collect_public_html_files(ROOT_DIR)
        self.assertGreaterEqual(
            len(public_html_files),
            223,
            f"Expected at least 223 public HTML files, found {len(public_html_files)}",
        )

        violations: list[str] = []
        async_page_count = 0
        offline_page_count = 0

        for rel_path in public_html_files:
            html_text = (ROOT_DIR / rel_path).read_text(encoding="utf-8")
            is_offline = rel_path in OFFLINE_PAGES
            if is_offline:
                offline_page_count += 1
            else:
                async_page_count += 1
            violations.extend(
                audit_html_google_fonts(html_text, rel_path, expect_fonts=not is_offline)
            )

        self.assertEqual(
            offline_page_count, 3, "Expected offline.html, es/offline.html, and pt/offline.html"
        )
        self.assertGreaterEqual(async_page_count, 221)
        self.assertEqual(
            violations,
            [],
            "Google Fonts async loading violations found:\n" + "\n".join(violations),
        )

    def test_all_game_templates_load_google_fonts_asynchronously(self):
        """Verify all 12 game templates emit non-blocking Google Fonts links with <noscript> fallback."""
        template_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        self.assertEqual(len(template_paths), 12, "Expected 12 game templates")

        violations: list[str] = []
        for tpath in template_paths:
            rel_path = os.path.relpath(tpath, ROOT_DIR)
            with open(tpath, encoding="utf-8") as fh:
                html_text = fh.read()
            violations.extend(audit_html_google_fonts(html_text, rel_path, expect_fonts=True))

        self.assertEqual(
            violations,
            [],
            "Template Google Fonts async loading violations:\n" + "\n".join(violations),
        )

    def test_metric_adjusted_fallback_fonts_and_icon_box_containment(self):
        """Verify fallback @font-face metrics and 1em Material Symbols containment exist in source and built CSS."""
        source_css = (ROOT_DIR / "src" / "footy-ui" / "css" / "tokens-and-base.css").read_text(
            encoding="utf-8"
        )
        min_css = (ROOT_DIR / "games" / "footy-ui.min.css").read_text(encoding="utf-8")
        tailwind_min_css = (ROOT_DIR / "games" / "tailwind.min.css").read_text(encoding="utf-8")

        for family in ("Barlow Condensed Fallback", "Plus Jakarta Sans Fallback"):
            self.assertIn(family, source_css, f"Missing @font-face '{family}' in source CSS")
            self.assertIn(family, min_css, f"Missing @font-face '{family}' in footy-ui.min.css")
            self.assertIn(
                family, tailwind_min_css, f"Missing fallback '{family}' in tailwind.min.css"
            )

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

    def test_fixture_rejects_synchronous_google_fonts_stylesheet(self):
        """Verify the audit helper flags a synchronous fonts.googleapis.com stylesheet outside <noscript>."""
        bad_html = """
        <html><head>
          <link rel="preconnect" href="https://fonts.googleapis.com"/>
          <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&display=swap"/>
          <noscript>
            <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&display=swap"/>
          </noscript>
        </head></html>
        """
        errors = audit_html_google_fonts(bad_html, "<fixture-sync>", expect_fonts=True)
        self.assertTrue(
            any("synchronous render-blocking Google Fonts stylesheet" in err for err in errors),
            f"Expected synchronous stylesheet error, got: {errors}",
        )


if __name__ == "__main__":
    unittest.main()
