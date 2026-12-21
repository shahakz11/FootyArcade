"""
test_material_symbols_subset.py — Self-Hosted Material Symbols Font Verification
================================================================================
Validates that:
1. The self-hosted subsetted Material Symbols Outlined WOFF2 binary exists at
   `games/fonts/material-symbols-outlined.woff2` with a valid WOFF2 header
   (`wOF2`) and matches the SHA-256 digest in
   `src/footy-ui/material-symbols-manifest.json`.
2. Every static and dynamic Material Symbols icon referenced across all static
   pages, all 12 templates, `src/engines/*.js`, `games/footy-ui.js`,
   `games/footy-i18n.js`, `games/footy-lobby.js`, and `games.json` is present
   in the self-hosted manifest's alphabetically sorted, lowercase `icons` list.
3. `src/footy-ui/css/tokens-and-base.css` and the built `games/footy-ui.min.css`
   declare a local `@font-face` for `'Material Symbols Outlined'` pointing to
   `./fonts/material-symbols-outlined.woff2?v=<ASSET_VERSION>` (never
   `fonts.gstatic.com`), plus `.material-symbols-outlined` ligature styling.
4. All static root pages, 12 game templates, and compiled English/Spanish game
   pages contain ZERO external `Material+Symbols+Outlined` Google Fonts `<link>`
   tags so icons render reliably even when Google Fonts is blocked or offline.
5. Fixture tests confirm the validators catch unlisted icons, external Google
   Fonts Material Symbols `<link>` tags, and invalid/mismatched font binaries.
"""

import glob
import hashlib
import json
import os
import re
import unittest
from urllib.parse import parse_qs, urlparse

import fetch_daily
from scripts.sync_material_symbols_font import DYNAMIC_ICONS


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_REL_PATH = os.path.join("games", "fonts", "material-symbols-outlined.woff2")
MANIFEST_REL_PATH = os.path.join("src", "footy-ui", "material-symbols-manifest.json")

STATIC_HTML_FILES = [
    "index.html",
    "es/index.html",
    "404.html",
    "marketing.html",
    "es/marketing.html",
    "privacy.html",
    "terms.html",
]

JS_SOURCE_FILES = [
    "games/footy-ui.js",
    "games/footy-i18n.js",
    "games/footy-lobby.js",
]

ICON_NAME_RE = re.compile(r"^[a-z0-9_]+$")

# Matches tags with class containing material-symbols-outlined (including inside JS template literals)
MATERIAL_SPAN_RE = re.compile(
    r"<(?P<tag>[a-zA-Z0-9]+)\b[^>]*class=[\"'`][^\"'`]*material-symbols-outlined[^\"'`]*[\"'`][^>]*>"
    r"(?P<body>.*?)"
    r"</(?P=tag)>",
    re.DOTALL,
)

# Matches quoted string literals like 'check_circle' or "shield"
QUOTED_LITERAL_RE = re.compile(r"['\"]([a-z][a-z0-9_]*)['\"]")

# Matches template literal interpolation ${...}
INTERPOLATION_RE = re.compile(r"\$\{([^}]+)\}")

# Matches JS variable assignments like: const iconName = isCountryConstraint(c) ? 'flag' : 'shield';
VAR_ASSIGN_TEMPLATE = r"\b(?:const|let|var)\s+{var}\s*=\s*([^;\n]+)"

# Matches imperative DOM updates like:
#   iconEl.textContent = 'emoji_events';
#   iconEl.className = 'material-symbols-outlined ...';
CLASSNAME_MATERIAL_RE = re.compile(
    r"\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.className\s*=\s*['\"`][^'\"`]*material-symbols-outlined"
)

# Matches <link ... href="https://fonts.googleapis.com/css2?..." ...>
GFONTS_LINK_RE = re.compile(
    r"<link\b[^>]*href=[\"'](https://fonts\.googleapis\.com/css2\?[^\"']+)[\"'][^>]*>",
    re.DOTALL,
)


def extract_icons_from_text(content: str) -> set[str]:
    """Extract all static and dynamic Material Symbols icon names from HTML/JS source."""
    icons: set[str] = set()

    for match in MATERIAL_SPAN_RE.finditer(content):
        body = match.group("body").strip()
        if not body:
            continue

        # Static icon name (e.g. `sports_soccer`, `favorite`)
        if ICON_NAME_RE.fullmatch(body):
            icons.add(body)
            continue

        # Dynamic template expression(s) inside the tag body
        for expr in INTERPOLATION_RE.findall(body):
            expr_stripped = expr.strip()

            # Direct quoted literals inside ternaries/expressions, e.g.
            # `${isComingSoon ? 'lock' : 'arrow_forward'}`
            # `${opts.isCorrect ? 'check_circle' : 'cancel'}`
            # `${hasHints ? 'check_circle' : 'lightbulb'}`
            quoted = QUOTED_LITERAL_RE.findall(expr_stripped)
            if quoted:
                icons.update(quoted)
                continue

            # Simple local variable identifier, e.g. `${iconName}`
            if re.fullmatch(r"[a-zA-Z_$][a-zA-Z0-9_$]*", expr_stripped):
                var_re = re.compile(VAR_ASSIGN_TEMPLATE.format(var=re.escape(expr_stripped)))
                for assign_rhs in var_re.findall(content):
                    icons.update(QUOTED_LITERAL_RE.findall(assign_rhs))

    # Imperative DOM pattern: `<var>.className = 'material-symbols-outlined ...'`
    # paired with `<var>.textContent = 'icon_name'`
    for var_name in set(CLASSNAME_MATERIAL_RE.findall(content)):
        tc_re = re.compile(
            rf"\b{re.escape(var_name)}\.textContent\s*=\s*['\"]([a-z][a-z0-9_]*)['\"]"
        )
        icons.update(tc_re.findall(content))

    return icons


def extract_icons_from_games_json(games_json_path: str) -> set[str]:
    """Extract all `icon` fields from games.json."""
    with open(games_json_path, "r", encoding="utf-8") as fh:
        games = json.load(fh)
    return {
        g["icon"].strip()
        for g in games
        if isinstance(g, dict) and isinstance(g.get("icon"), str) and g["icon"].strip()
    }


def collect_referenced_icons(root_dir: str = ROOT_DIR) -> set[str]:
    """Collect every Material Symbols icon referenced across static pages, templates, JS, and games.json."""
    icons: set[str] = set()

    source_files = (
        [os.path.join(root_dir, rel) for rel in STATIC_HTML_FILES]
        + sorted(glob.glob(os.path.join(root_dir, "templates", "*_template.html")))
        + sorted(glob.glob(os.path.join(root_dir, "templates", "partials", "*.html")))
        + sorted(glob.glob(os.path.join(root_dir, "src", "engines", "*.js")))
        + [os.path.join(root_dir, rel) for rel in JS_SOURCE_FILES]
    )

    for fpath in source_files:
        with open(fpath, "r", encoding="utf-8") as fh:
            icons.update(extract_icons_from_text(fh.read()))

    games_json_path = os.path.join(root_dir, "games.json")
    if os.path.exists(games_json_path):
        icons.update(extract_icons_from_games_json(games_json_path))

    return icons


def validate_no_external_material_symbols_links(
    html: str, label: str = "<html-fixture>"
) -> list[str]:
    """Ensure HTML does not load Material Symbols Outlined from external Google Fonts."""
    errors: list[str] = []
    for url in GFONTS_LINK_RE.findall(html):
        parsed = urlparse(url)
        qs = parse_qs(parsed.query, keep_blank_values=True)
        families = qs.get("family", [])
        if any(f.startswith("Material Symbols Outlined") for f in families):
            errors.append(
                f"{label}: External Google Fonts Material Symbols link found ({url}). "
                "Icons must use the self-hosted WOFF2 via games/footy-ui.min.css."
            )
    return errors


def validate_self_hosted_manifest(
    manifest: dict, font_bytes: bytes, required_icons: set[str], label: str = MANIFEST_REL_PATH
) -> list[str]:
    """Validate self-hosted WOFF2 binary integrity and icon manifest coverage."""
    errors: list[str] = []

    if not font_bytes.startswith(b"wOF2"):
        errors.append(f"{label}: Font binary does not start with valid WOFF2 header (wOF2).")

    actual_sha = hashlib.sha256(font_bytes).hexdigest()
    expected_sha = manifest.get("sha256")
    if actual_sha != expected_sha:
        errors.append(
            f"{label}: Font SHA-256 mismatch (manifest={expected_sha}, disk={actual_sha}). "
            "Run `python3 scripts/sync_material_symbols_font.py`."
        )

    listed_icons = manifest.get("icons")
    if not isinstance(listed_icons, list) or not listed_icons:
        errors.append(f"{label}: Manifest must contain a non-empty 'icons' list.")
        return errors

    if any(not isinstance(name, str) or not ICON_NAME_RE.fullmatch(name) for name in listed_icons):
        errors.append(
            f"{label}: All manifest icons must be lowercase alphanumeric/underscore names."
        )

    sorted_unique = sorted(set(listed_icons))
    if listed_icons != sorted_unique:
        errors.append(f"{label}: Manifest icons must be alphabetically sorted with no duplicates.")

    missing = sorted(required_icons - set(listed_icons))
    if missing:
        errors.append(
            f"{label}: Missing icon(s) from self-hosted Material Symbols WOFF2 manifest: {missing}. "
            "Run `python3 scripts/sync_material_symbols_font.py` to regenerate the local font."
        )

    unused = sorted(set(listed_icons) - required_icons)
    if unused:
        errors.append(
            f"{label}: Unused icon(s) in self-hosted Material Symbols WOFF2 manifest: {unused}. "
            "Run `python3 scripts/sync_material_symbols_font.py` to prune unused glyphs."
        )

    return errors


class TestMaterialSymbolsSubset(unittest.TestCase):
    def test_scanner_extracts_dynamic_and_static_icons(self):
        """Verify scanner covers static icons plus known dynamic icons across the codebase."""
        icons = collect_referenced_icons(ROOT_DIR)
        expected_dynamic_samples = {
            # From games.json
            "payments",
            "alt_route",
            "sports_soccer",
            "hub",
            "link",
            "group",
            "public",
            "join_inner",
            "person_off",
            "scoreboard",
            # From index.html / es/index.html ternary
            "lock",
            "arrow_forward",
            # From games/footy-ui.js ternary & iconEl.textContent
            "check_circle",
            "cancel",
            "emoji_events",
            "military_tech",
            "dangerous",
            # From templates/player_chain_template.html iconName variable
            "flag",
            "shield",
            # From templates/top_scorers_template.html & top_transfers_template.html ternary
            "lightbulb",
            # From FILL 1 icons
            "person",
            "favorite",
        }
        missing = expected_dynamic_samples - icons
        self.assertEqual(missing, set(), f"Scanner missed expected icons: {missing}")

    def test_self_hosted_woff2_and_manifest_cover_all_referenced_icons(self):
        """Verify local WOFF2 binary, SHA-256 manifest, and CSS @font-face cover all icons."""
        font_path = os.path.join(ROOT_DIR, FONT_REL_PATH)
        manifest_path = os.path.join(ROOT_DIR, MANIFEST_REL_PATH)
        self.assertTrue(os.path.isfile(font_path), f"Missing self-hosted font: {FONT_REL_PATH}")
        self.assertTrue(
            os.path.isfile(manifest_path), f"Missing icon manifest: {MANIFEST_REL_PATH}"
        )

        with open(font_path, "rb") as fh:
            font_bytes = fh.read()
        with open(manifest_path, "r", encoding="utf-8") as fh:
            manifest = json.load(fh)

        # Keep subsetted WOFF2 compact (< 20 KB)
        self.assertLess(
            len(font_bytes),
            20 * 1024,
            f"Self-hosted Material Symbols WOFF2 unexpectedly large: {len(font_bytes)} bytes",
        )

        required_icons = collect_referenced_icons(ROOT_DIR) | set(DYNAMIC_ICONS)
        errors = validate_self_hosted_manifest(manifest, font_bytes, required_icons)
        self.assertEqual(
            errors, [], "Self-hosted Material Symbols validation failed:\n" + "\n".join(errors)
        )

        # Verify source and built CSS declare local @font-face with matching ASSET_VERSION
        expected_v = fetch_daily.ASSET_VERSION
        expected_url = f"./fonts/material-symbols-outlined.woff2?v={expected_v}"
        for rel_css in (
            os.path.join("src", "footy-ui", "css", "tokens-and-base.css"),
            os.path.join("games", "footy-ui.min.css"),
        ):
            css_text = open(os.path.join(ROOT_DIR, rel_css), "r", encoding="utf-8").read()
            self.assertIn(
                "Material Symbols Outlined", css_text, f"Missing font-family in {rel_css}"
            )
            self.assertIn(
                expected_url, css_text, f"Missing self-hosted font URL {expected_url} in {rel_css}"
            )
            self.assertNotIn(
                "fonts.gstatic.com", css_text, f"External fonts.gstatic.com URL found in {rel_css}"
            )

    def test_all_static_pages_templates_and_compiled_games_have_no_external_material_symbols(self):
        """Verify all 7 static pages, 12 templates, and all compiled EN/ES game pages omit external Material Symbols."""
        static_paths = [os.path.join(ROOT_DIR, rel) for rel in STATIC_HTML_FILES]
        template_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        en_game_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
        es_game_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))

        self.assertEqual(len(static_paths), 7, "Expected 7 static HTML files")
        self.assertEqual(len(template_paths), 12, "Expected 12 game templates")
        self.assertGreaterEqual(len(en_game_paths), 61, "Expected compiled EN game HTML files")
        self.assertGreaterEqual(len(es_game_paths), 61, "Expected compiled ES game HTML files")

        all_errors: list[str] = []
        for fpath in static_paths + template_paths + en_game_paths + es_game_paths:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, "r", encoding="utf-8") as fh:
                html = fh.read()
            all_errors.extend(validate_no_external_material_symbols_links(html, label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "External Material Symbols links must not be present:\n" + "\n".join(all_errors),
        )

    def test_fixture_fails_when_unlisted_icon_added(self):
        """Negative test: adding an unlisted icon must fail manifest validation."""
        font_bytes = b"wOF2fakefontpayload"
        manifest = {
            "sha256": hashlib.sha256(font_bytes).hexdigest(),
            "icons": ["arrow_back", "home"],
        }
        fixture_html = (
            '<span class="material-symbols-outlined">arrow_back</span>\n'
            '<span class="material-symbols-outlined">home</span>\n'
            '<span class="material-symbols-outlined">trophy</span>\n'
        )
        extracted = extract_icons_from_text(fixture_html)
        self.assertIn("trophy", extracted)
        errors = validate_self_hosted_manifest(
            manifest, font_bytes, extracted, label="fixture_missing_icon"
        )
        self.assertEqual(len(errors), 1)
        self.assertIn("trophy", errors[0])

    def test_fixture_fails_when_unused_icon_in_manifest(self):
        """Negative test: keeping an unused icon in the manifest must fail validation."""
        font_bytes = b"wOF2fakefontpayload"
        manifest = {
            "sha256": hashlib.sha256(font_bytes).hexdigest(),
            "icons": ["arrow_back", "cookie", "home"],
        }
        required_icons = {"arrow_back", "home"}
        errors = validate_self_hosted_manifest(
            manifest, font_bytes, required_icons, label="fixture_unused_icon"
        )
        self.assertEqual(len(errors), 1)
        self.assertIn("Unused icon(s)", errors[0])
        self.assertIn("cookie", errors[0])

    def test_fixture_fails_when_external_material_symbols_link_added(self):
        """Negative test: an external Material Symbols Google Fonts URL must fail validation."""
        fixture_html = (
            '<link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:'
            'wght,FILL@400,0..1&icon_names=home&display=swap" rel="stylesheet"/>\n'
            '<span class="material-symbols-outlined">home</span>\n'
        )
        errors = validate_no_external_material_symbols_links(
            fixture_html, label="fixture_external_link"
        )
        self.assertEqual(len(errors), 1)
        self.assertIn("External Google Fonts Material Symbols link found", errors[0])

    def test_fixture_fails_when_font_hash_or_header_invalid(self):
        """Negative test: corrupted WOFF2 header or SHA-256 mismatch must fail validation."""
        bad_bytes = b"NOTWOFF2"
        manifest = {"sha256": "0" * 64, "icons": ["home"]}
        errors = validate_self_hosted_manifest(
            manifest, bad_bytes, {"home"}, label="fixture_bad_font"
        )
        self.assertTrue(any("valid WOFF2 header" in err for err in errors), errors)
        self.assertTrue(any("SHA-256 mismatch" in err for err in errors), errors)


if __name__ == "__main__":
    unittest.main()
