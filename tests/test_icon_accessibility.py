"""
test_icon_accessibility.py — Decorative Icon aria-hidden & Icon-Only Button Guard
==================================================================================
Validates that:
1. Every `.material-symbols-outlined` element across all static HTML pages,
   all 10 game templates, `games/footy-ui.js`, `games/footy-lobby.js`, and all
   compiled English/Spanish game pages sets `aria-hidden="true"`.
2. `FootyModal` in `games/footy-ui.js` sets `iconEl.setAttribute('aria-hidden', 'true')`
   when dynamically updating `#modal-icon` across win, partial, and loss states.
3. Every icon-only `<button>` (and icon-only `<a>`) across all source files and
   compiled pages exposes a non-empty `aria-label` (or `aria-labelledby`).
4. Required bilingual `aria-label` keys exist in both English and Spanish in
   `games/footy-i18n.js`.
5. Fixture tests confirm the validator fails when an icon omits `aria-hidden="true"`
   or when an icon-only `<button>` omits `aria-label` or sets an empty `aria-label=""`.
"""

import glob
import json
import os
import re
import subprocess
import unittest


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

STATIC_HTML_FILES = [
    "index.html",
    "es/index.html",
    "privacy.html",
    "terms.html",
    "404.html",
    "marketing.html",
]

JS_SOURCE_FILES = [
    "games/footy-ui.js",
    "games/footy-lobby.js",
]

# Matches any opening HTML tag whose class attribute includes material-symbols-outlined
MATERIAL_OPEN_TAG_RE = re.compile(
    r"<(?P<tag>[a-zA-Z0-9]+)\b(?P<attrs>[^>]*\bclass=[\"'`][^\"'`]*material-symbols-outlined[^\"'`]*[\"'`][^>]*)>",
    re.DOTALL,
)

ARIA_HIDDEN_TRUE_RE = re.compile(r"\baria-hidden\s*=\s*[\"']true[\"']", re.IGNORECASE)

# Matches <button ...>...</button> and <a ...>...</a> blocks (including inside JS template literals)
INTERACTIVE_TAG_RE = re.compile(
    r"<(?P<tag>button|a)\b(?P<attrs>[^>]*)>(?P<inner>.*?)</(?P=tag)>",
    re.DOTALL | re.IGNORECASE,
)

MATERIAL_ELEMENT_RE = re.compile(
    r"<(?P<tag>[a-zA-Z0-9]+)\b[^>]*material-symbols-outlined[^>]*>.*?</(?P=tag)>",
    re.DOTALL,
)

NON_EMPTY_ARIA_LABEL_RE = re.compile(
    r"\baria-(?:label|labelledby)\s*=\s*[\"']([^\"']+)[\"']",
    re.IGNORECASE,
)

REQUIRED_I18N_ARIA_KEYS = [
    "feedback_close_aria",
    "modal_close_aria",
    "row_hint_aria",
    "row_reveal_aria",
    "step_reveal_aria",
    "pwa_close_label",
    "pwa_dismiss_label",
    "pwa_install_label",
    "slot_hint_aria",
    "card_hint_aria",
    "card_reveal_aria",
]


def _line_number(content: str, offset: int) -> int:
    return content.count("\n", 0, offset) + 1


def validate_decorative_icons(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors for any `.material-symbols-outlined` element missing `aria-hidden=\"true\"`."""
    errors: list[str] = []
    for match in MATERIAL_OPEN_TAG_RE.finditer(content):
        attrs = match.group("attrs")
        if not ARIA_HIDDEN_TRUE_RE.search(attrs):
            line = _line_number(content, match.start())
            snippet = " ".join(match.group(0).split())
            errors.append(
                f"{label}:L{line}: Material Symbols element missing aria-hidden=\"true\": {snippet}"
            )
    return errors


def validate_icon_only_controls(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors for any icon-only `<button>` or `<a>` missing a non-empty `aria-label`."""
    errors: list[str] = []
    for match in INTERACTIVE_TAG_RE.finditer(content):
        inner = match.group("inner")
        if "material-symbols-outlined" not in inner:
            continue

        # Strip Material Symbols icon elements and remaining HTML tags to check for visible text
        without_icons = MATERIAL_ELEMENT_RE.sub("", inner)
        visible_text = re.sub(r"<[^>]+>", "", without_icons).strip()
        if visible_text:
            continue

        attrs = match.group("attrs")
        aria_match = NON_EMPTY_ARIA_LABEL_RE.search(attrs)
        if not aria_match or not aria_match.group(1).strip():
            line = _line_number(content, match.start())
            tag = match.group("tag").lower()
            open_tag = " ".join(f"<{tag}{attrs}>".split())
            errors.append(
                f"{label}:L{line}: Icon-only <{tag}> missing non-empty aria-label: {open_tag}"
            )
    return errors


class TestIconAccessibility(unittest.TestCase):

    def test_all_source_files_hide_decorative_icons(self):
        """Every `.material-symbols-outlined` in static pages, templates, and shared JS must set aria-hidden=\"true\"."""
        paths = (
            [os.path.join(ROOT_DIR, rel) for rel in STATIC_HTML_FILES]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
            + [os.path.join(ROOT_DIR, rel) for rel in JS_SOURCE_FILES]
        )

        all_errors: list[str] = []
        for fpath in paths:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, "r", encoding="utf-8") as fh:
                all_errors.extend(validate_decorative_icons(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Unhidden Material Symbols icons found in source files:\n" + "\n".join(all_errors),
        )

    def test_all_compiled_game_pages_hide_decorative_icons(self):
        """Every compiled EN and ES game HTML page must set aria-hidden=\"true\" on all Material Symbols icons."""
        en_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
        es_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        self.assertGreaterEqual(len(en_pages), 10, "Expected compiled EN game pages")
        self.assertGreaterEqual(len(es_pages), 10, "Expected compiled ES game pages")

        all_errors: list[str] = []
        for fpath in en_pages + es_pages:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, "r", encoding="utf-8") as fh:
                all_errors.extend(validate_decorative_icons(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Unhidden Material Symbols icons found in compiled game pages:\n" + "\n".join(all_errors),
        )

    def test_footy_modal_sets_aria_hidden_on_dynamic_icon(self):
        """FootyModal in games/footy-ui.js must set aria-hidden='true' on iconEl across outcome states."""
        ui_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
        with open(ui_path, "r", encoding="utf-8") as fh:
            content = fh.read()

        modal_icon_block = re.search(
            r"if\s*\(\s*iconEl\s*\)\s*\{(?P<body>.*?)\n\s*\}",
            content,
            re.DOTALL,
        )
        self.assertIsNotNone(modal_icon_block, "Could not locate `if (iconEl)` block in games/footy-ui.js")
        body = modal_icon_block.group("body")
        self.assertRegex(
            body,
            r"iconEl\.setAttribute\(\s*['\"]aria-hidden['\"]\s*,\s*['\"]true['\"]\s*\)",
            "FootyModal must call iconEl.setAttribute('aria-hidden', 'true') when updating #modal-icon",
        )

    def test_all_icon_only_controls_have_aria_label(self):
        """Every icon-only <button> and <a> across source and compiled files must have a non-empty aria-label."""
        paths = (
            [os.path.join(ROOT_DIR, rel) for rel in STATIC_HTML_FILES]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
            + [os.path.join(ROOT_DIR, rel) for rel in JS_SOURCE_FILES]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        )

        all_errors: list[str] = []
        for fpath in paths:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, "r", encoding="utf-8") as fh:
                all_errors.extend(validate_icon_only_controls(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Icon-only controls missing aria-label:\n" + "\n".join(all_errors),
        )

    def test_i18n_defines_bilingual_aria_label_keys(self):
        """Verify all icon-only button aria-label keys exist in both EN and ES in games/footy-i18n.js."""
        node_script = """
        const fs = require('fs');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        console.log(JSON.stringify({
            en: FootyI18n.TRANSLATIONS.en,
            es: FootyI18n.TRANSLATIONS.es
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Failed to load footy-i18n.js: {res.stderr}")
        translations = json.loads(res.stdout.strip())
        for key in REQUIRED_I18N_ARIA_KEYS:
            en_val = translations["en"].get(key, "").strip()
            es_val = translations["es"].get(key, "").strip()
            self.assertTrue(en_val, f"Missing or empty EN translation for '{key}'")
            self.assertTrue(es_val, f"Missing or empty ES translation for '{key}'")

    def test_fixture_fails_when_icon_omits_aria_hidden(self):
        """Negative test: a decorative icon missing aria-hidden=\"true\" must fail validation."""
        fixture = '<button aria-label="Give Up"><span class="material-symbols-outlined">flag</span></button>'
        errors = validate_decorative_icons(fixture, label="fixture_unhidden_icon")
        self.assertEqual(len(errors), 1, f"Expected 1 error, got: {errors}")
        self.assertIn('aria-hidden="true"', errors[0])

    def test_fixture_fails_when_icon_only_button_omits_aria_label(self):
        """Negative test: an icon-only button without aria-label or with empty aria-label must fail."""
        fixture_missing = (
            '<button id="reveal-btn" title="Reveal">'
            '<span class="material-symbols-outlined" aria-hidden="true">visibility</span>'
            '</button>'
        )
        fixture_empty = (
            '<button id="close-btn" aria-label="   ">'
            '<span class="material-symbols-outlined" aria-hidden="true">close</span>'
            '</button>'
        )
        errors_missing = validate_icon_only_controls(fixture_missing, label="fixture_missing_aria")
        errors_empty = validate_icon_only_controls(fixture_empty, label="fixture_empty_aria")
        self.assertEqual(len(errors_missing), 1, f"Expected 1 error, got: {errors_missing}")
        self.assertEqual(len(errors_empty), 1, f"Expected 1 error, got: {errors_empty}")


if __name__ == "__main__":
    unittest.main()
