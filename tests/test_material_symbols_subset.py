"""
test_material_symbols_subset.py — Material Symbols Icon Subset Verification
===========================================================================
Validates that:
1. All static root pages, game templates, and compiled English/Spanish game pages
   load Material+Symbols+Outlined in a dedicated Google Fonts CSS2 stylesheet
   (separate from text font families) with `wght,FILL@400,0..1`, `&display=swap`,
   and an alphabetically sorted, lowercase, space-free `icon_names` parameter.
2. Every static and dynamic Material Symbols icon referenced across all 6 static
   pages, all 10 templates, `games/footy-ui.js`, `games/footy-i18n.js`, and
   `games.json` is included in `icon_names`.
3. When any icon is missing, the error message prints the exact sorted
   `icon_names` string to update before deployment.
4. Fixture tests confirm the validator catches unlisted icons, unsubsetted URLs,
   unsorted `icon_names`, and combined text+icon font URLs.
"""

import glob
import json
import os
import re
import unittest
from urllib.parse import parse_qs, urlparse


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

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


def validate_html_material_symbols_links(
    html: str, required_icons: set[str], label: str = "<html-fixture>"
) -> list[str]:
    """
    Validate Google Fonts <link> tags in an HTML document against `required_icons`.
    Returns a list of error strings (empty list means valid).
    """
    errors: list[str] = []
    urls = GFONTS_LINK_RE.findall(html)
    material_urls = []

    for url in urls:
        parsed = urlparse(url)
        qs = parse_qs(parsed.query, keep_blank_values=True)
        families = qs.get("family", [])
        has_material = any(f.startswith("Material Symbols Outlined") for f in families)
        if not has_material:
            continue

        material_urls.append(url)

        if len(families) > 1:
            errors.append(
                f"{label}: Material+Symbols+Outlined must be in its own <link> tag, "
                f"not combined with text fonts ({families})."
            )

        mat_family = next(f for f in families if f.startswith("Material Symbols Outlined"))
        if mat_family != "Material Symbols Outlined:wght,FILL@400,0..1":
            errors.append(
                f"{label}: Expected 'Material Symbols Outlined:wght,FILL@400,0..1', got '{mat_family}'."
            )

        if qs.get("display") != ["swap"]:
            errors.append(f"{label}: Material Symbols <link> must include display=swap.")

        icon_names_params = qs.get("icon_names")
        if not icon_names_params or not icon_names_params[0].strip():
            suggested = ",".join(sorted(required_icons))
            errors.append(
                f"{label}: Unsubsetted Material Symbols URL (missing icon_names). "
                f"Expected icon_names={suggested}"
            )
            continue

        raw_icon_names = icon_names_params[0]
        if " " in raw_icon_names or raw_icon_names != raw_icon_names.lower():
            errors.append(f"{label}: icon_names must be lowercase with no spaces.")

        listed_icons = [name for name in raw_icon_names.split(",") if name]
        sorted_unique = sorted(set(listed_icons))
        if listed_icons != sorted_unique:
            errors.append(
                f"{label}: icon_names must be alphabetically sorted with no duplicates. "
                f"Expected icon_names={','.join(sorted_unique)}"
            )

        missing = sorted(required_icons - set(listed_icons))
        if missing:
            updated_sorted = ",".join(sorted(required_icons | set(listed_icons)))
            errors.append(
                f"{label}: Missing icon(s) from icon_names: {missing}. "
                f"Update icon_names to:\nicon_names={updated_sorted}"
            )

    if not material_urls:
        errors.append(f"{label}: No Material+Symbols+Outlined Google Fonts <link> found.")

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

    def test_all_static_pages_templates_and_compiled_games_are_subsetted(self):
        """Verify all 7 static pages, 12 templates, and all compiled EN/ES game pages."""
        required_icons = collect_referenced_icons(ROOT_DIR)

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
            all_errors.extend(
                validate_html_material_symbols_links(html, required_icons, label=rel_path)
            )

        self.assertEqual(
            all_errors,
            [],
            "Material Symbols subset validation failed:\n" + "\n".join(all_errors),
        )

    def test_fixture_fails_when_unlisted_icon_added(self):
        """Negative test: adding an unlisted icon must fail and print sorted icon_names."""
        fixture_html = (
            '<link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:'
            'wght,FILL@400,0..1&icon_names=arrow_back,home&display=swap" rel="stylesheet"/>\n'
            '<span class="material-symbols-outlined">arrow_back</span>\n'
            '<span class="material-symbols-outlined">home</span>\n'
            '<span class="material-symbols-outlined">trophy</span>\n'
        )
        extracted = extract_icons_from_text(fixture_html)
        self.assertIn("trophy", extracted)
        errors = validate_html_material_symbols_links(
            fixture_html, extracted, label="fixture_missing_icon"
        )
        self.assertEqual(len(errors), 1)
        self.assertIn("trophy", errors[0])
        self.assertIn("icon_names=arrow_back,home,trophy", errors[0])

    def test_fixture_fails_when_icon_names_removed(self):
        """Negative test: an unsubsetted Material Symbols URL must fail validation."""
        fixture_html = (
            '<link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:'
            'wght,FILL@400,0..1&display=swap" rel="stylesheet"/>\n'
            '<span class="material-symbols-outlined">home</span>\n'
        )
        extracted = extract_icons_from_text(fixture_html)
        errors = validate_html_material_symbols_links(
            fixture_html, extracted, label="fixture_unsubsetted"
        )
        self.assertTrue(any("missing icon_names" in err for err in errors), errors)

    def test_fixture_fails_when_combined_with_text_fonts_or_unsorted(self):
        """Negative test: combined text+icon URL or unsorted icon_names must fail."""
        fixture_html = (
            '<link href="https://fonts.googleapis.com/css2?family=Anton&family=Material+Symbols+Outlined:'
            'wght,FILL@400,0..1&icon_names=home,arrow_back&display=swap" rel="stylesheet"/>\n'
            '<span class="material-symbols-outlined">home</span>\n'
            '<span class="material-symbols-outlined">arrow_back</span>\n'
        )
        extracted = extract_icons_from_text(fixture_html)
        errors = validate_html_material_symbols_links(
            fixture_html, extracted, label="fixture_combined_unsorted"
        )
        self.assertTrue(any("not combined with text fonts" in err for err in errors), errors)
        self.assertTrue(any("alphabetically sorted" in err for err in errors), errors)


if __name__ == "__main__":
    unittest.main()
