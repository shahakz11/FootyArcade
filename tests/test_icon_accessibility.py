"""
test_icon_accessibility.py — Decorative Icon aria-hidden & Icon-Only Button Guard
==================================================================================
Validates that:
1. Every `.material-symbols-outlined` element across all static HTML pages,
   all 11 game templates, `games/footy-ui.js`, `games/footy-lobby.js`, and all
   compiled English/Spanish game pages sets `aria-hidden="true"`.
2. Every inline `<svg>` inside a labeled `<a>` or `<button>` across all static
   HTML pages, all 11 game templates, shared JS, and all compiled English/Spanish
   game pages sets `aria-hidden="true"`.
3. `FootyModal` in `games/footy-ui.js` sets `iconEl.setAttribute('aria-hidden', 'true')`
   when dynamically updating `#modal-icon` across win, partial, and loss states.
4. Every icon-only `<button>` (and icon-only `<a>`) across all source files and
   compiled pages exposes a non-empty `aria-label` (or `aria-labelledby`).
5. Required bilingual `aria-label` keys exist in both English and Spanish in
   `games/footy-i18n.js`.
6. Fixture tests confirm the validators fail when a decorative icon or inline
   `<svg>` inside a labeled control omits `aria-hidden="true"`, or when an
   icon-only `<button>` omits `aria-label` or sets an empty `aria-label=""`.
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
    "about.html",
    "contact.html",
    "privacy.html",
    "terms.html",
    "es/index.html",
    "es/about.html",
    "es/contact.html",
    "es/privacy.html",
    "es/terms.html",
    "404.html",
    "marketing.html",
    "es/marketing.html",
]

JS_SOURCE_FILES = [
    "games/footy-ui.js",
    "games/footy-lobby.js",
    "games/footy-top10-engine.js",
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

SVG_OPEN_TAG_RE = re.compile(r"<svg\b(?P<attrs>[^>]*)>", re.DOTALL | re.IGNORECASE)
SVG_ELEMENT_RE = re.compile(r"<svg\b[^>]*>.*?</svg>", re.DOTALL | re.IGNORECASE)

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
    "starter_hint_aria",
    "starter_hint_aria_no_num",
    "club_connect_hint_aria",
    "club_connect_hint_aria_locked",
    "reveal_matches_btn",
    "reveal_matches_aria",
]

REQUIRED_I18N_PLACEHOLDERS = {
    "card_hint_aria": ["{num}"],
    "card_reveal_aria": ["{num}"],
    "slot_hint_aria": ["{label}", "{num}"],
    "row_hint_aria": ["{num}"],
    "row_reveal_aria": ["{num}"],
    "starter_hint_aria": ["{team}", "{zone}", "{num}"],
    "starter_hint_aria_no_num": ["{team}", "{zone}", "{index}"],
    "club_connect_hint_aria": ["{name}", "{num}"],
    "club_connect_hint_aria_locked": ["{num}"],
    "reveal_matches_aria": ["{name}", "{num}"],
}


def validate_i18n_placeholders(translations: dict) -> list[str]:
    """Return errors for any required parameterized aria-label key missing expected placeholders."""
    errors: list[str] = []
    for lang in ("en", "es"):
        lang_dict = translations.get(lang, {})
        for key, placeholders in REQUIRED_I18N_PLACEHOLDERS.items():
            val = lang_dict.get(key, "")
            if not val:
                errors.append(f"{lang}.{key}: missing translation")
                continue
            for token in placeholders:
                if token not in val:
                    errors.append(f"{lang}.{key}: missing required placeholder {token} in {val!r}")
    return errors


def validate_label_in_name(buttons: list[dict], label: str = "<fixture>") -> list[str]:
    """Return errors for visible-text buttons whose accessible name does not begin with their visible text (SC 2.5.3)."""
    errors: list[str] = []
    for idx, btn in enumerate(buttons):
        visible = " ".join(str(btn.get("visible_text", "")).split()).strip()
        accessible = " ".join(str(btn.get("accessible_name", "")).split()).strip()
        if not visible:
            continue
        if not accessible.lower().startswith(visible.lower()):
            errors.append(
                f"{label}[{idx}]: SC 2.5.3 mismatch — accessible name {accessible!r} "
                f"does not start with visible label {visible!r}"
            )
    return errors


def validate_unique_hint_reveal_names(buttons: list[dict], label: str = "<fixture>") -> list[str]:
    """Return errors when multiple hint or reveal buttons share an identical accessible name (SC 2.4.6)."""
    errors: list[str] = []
    seen: dict[str, int] = {}
    for btn in buttons:
        name = " ".join(str(btn.get("accessible_name", "")).split()).strip()
        if not name:
            continue
        seen[name] = seen.get(name, 0) + 1
    for name, count in seen.items():
        if count > 1:
            errors.append(
                f"{label}: duplicate hint/reveal button accessible name {name!r} ({count}x)"
            )
    return errors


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
                f'{label}:L{line}: Material Symbols element missing aria-hidden="true": {snippet}'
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


def validate_decorative_svgs_in_controls(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors for any inline `<svg>` inside a labeled `<a>` or `<button>` missing `aria-hidden=\"true\"`."""
    errors: list[str] = []
    for match in INTERACTIVE_TAG_RE.finditer(content):
        inner = match.group("inner")
        svg_matches = list(SVG_OPEN_TAG_RE.finditer(inner))
        if not svg_matches:
            continue

        attrs = match.group("attrs")
        aria_match = NON_EMPTY_ARIA_LABEL_RE.search(attrs)
        has_aria_label = bool(aria_match and aria_match.group(1).strip())

        without_icons = MATERIAL_ELEMENT_RE.sub("", SVG_ELEMENT_RE.sub("", inner))
        visible_text = re.sub(r"<[^>]+>", "", without_icons).strip()
        if not has_aria_label and not visible_text:
            continue

        tag = match.group("tag").lower()
        for svg_match in svg_matches:
            svg_attrs = svg_match.group("attrs")
            if not ARIA_HIDDEN_TRUE_RE.search(svg_attrs):
                line = _line_number(content, match.start("inner") + svg_match.start())
                snippet = " ".join(svg_match.group(0).split())
                errors.append(
                    f'{label}:L{line}: Inline <svg> inside labeled <{tag}> missing aria-hidden="true": {snippet}'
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
            with open(fpath, encoding="utf-8") as fh:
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
            with open(fpath, encoding="utf-8") as fh:
                all_errors.extend(validate_decorative_icons(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Unhidden Material Symbols icons found in compiled game pages:\n"
            + "\n".join(all_errors),
        )

    def test_all_source_files_hide_decorative_svgs_in_controls(self):
        """Every inline `<svg>` inside a labeled `<a>` or `<button>` in source files must set aria-hidden=\"true\"."""
        paths = (
            [os.path.join(ROOT_DIR, rel) for rel in STATIC_HTML_FILES]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
            + [os.path.join(ROOT_DIR, rel) for rel in JS_SOURCE_FILES]
        )

        all_errors: list[str] = []
        for fpath in paths:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, encoding="utf-8") as fh:
                all_errors.extend(validate_decorative_svgs_in_controls(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Unhidden decorative <svg> elements inside labeled controls found in source files:\n"
            + "\n".join(all_errors),
        )

    def test_all_compiled_game_pages_hide_decorative_svgs_in_controls(self):
        """Every compiled EN and ES game page must set aria-hidden=\"true\" on inline `<svg>` elements inside labeled controls."""
        en_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
        es_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        self.assertGreaterEqual(len(en_pages), 10, "Expected compiled EN game pages")
        self.assertGreaterEqual(len(es_pages), 10, "Expected compiled ES game pages")

        all_errors: list[str] = []
        for fpath in en_pages + es_pages:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, encoding="utf-8") as fh:
                all_errors.extend(validate_decorative_svgs_in_controls(fh.read(), label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Unhidden decorative <svg> elements inside labeled controls found in compiled game pages:\n"
            + "\n".join(all_errors),
        )

    def test_footy_modal_sets_aria_hidden_on_dynamic_icon(self):
        """FootyModal in games/footy-ui.js must set aria-hidden='true' on iconEl across outcome states."""
        ui_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as fh:
            content = fh.read()

        modal_icon_block = re.search(
            r"if\s*\(\s*iconEl\s*\)\s*\{(?P<body>.*?)\n\s*\}",
            content,
            re.DOTALL,
        )
        self.assertIsNotNone(
            modal_icon_block, "Could not locate `if (iconEl)` block in games/footy-ui.js"
        )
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
            with open(fpath, encoding="utf-8") as fh:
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
            "</button>"
        )
        fixture_empty = (
            '<button id="close-btn" aria-label="   ">'
            '<span class="material-symbols-outlined" aria-hidden="true">close</span>'
            "</button>"
        )
        errors_missing = validate_icon_only_controls(fixture_missing, label="fixture_missing_aria")
        errors_empty = validate_icon_only_controls(fixture_empty, label="fixture_empty_aria")
        self.assertEqual(len(errors_missing), 1, f"Expected 1 error, got: {errors_missing}")
        self.assertEqual(len(errors_empty), 1, f"Expected 1 error, got: {errors_empty}")

    def test_i18n_parameterized_aria_placeholders_and_escape_attr(self):
        """Verify all parameterized aria-label keys define required placeholders in EN/ES and escapeAttr works."""
        node_script = """
        const fs = require('fs');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        console.log(JSON.stringify({
            en: FootyI18n.TRANSLATIONS.en,
            es: FootyI18n.TRANSLATIONS.es,
            escaped: FootyI18n.escapeAttr('O\\'Brien "The King" & <Star>')
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Failed to load footy-i18n.js: {res.stderr}")
        payload = json.loads(res.stdout.strip())
        errors = validate_i18n_placeholders(payload)
        self.assertEqual(errors, [], "Missing placeholders in footy-i18n.js:\n" + "\n".join(errors))
        self.assertEqual(payload["escaped"], "O&#39;Brien &quot;The King&quot; &amp; &lt;Star&gt;")

    def test_i18n_visible_label_in_name_parity(self):
        """Verify visible-text hint/reveal button aria-labels begin with their visible text in EN and ES (SC 2.5.3)."""
        node_script = """
        const fs = require('fs');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        const results = {};
        for (const lang of ['en', 'es']) {
            const hintVisible = lang === 'es' ? 'PISTA' : 'HINT';
            const revealMatchesVisible = FootyI18n.t('reveal_matches_btn', {}, lang);
            results[lang] = [
                {
                    visible_text: hintVisible,
                    accessible_name: FootyI18n.t('starter_hint_aria', { team: 'Real Madrid', zone: 'FWD', num: 9 }, lang),
                },
                {
                    visible_text: hintVisible,
                    accessible_name: FootyI18n.t('starter_hint_aria_no_num', { team: 'Real Madrid', zone: 'FWD', index: 1 }, lang),
                },
                {
                    visible_text: hintVisible,
                    accessible_name: FootyI18n.t('club_connect_hint_aria', { name: 'Kylian Mbappé', num: 1 }, lang),
                },
                {
                    visible_text: hintVisible,
                    accessible_name: FootyI18n.t('club_connect_hint_aria_locked', { num: 2 }, lang),
                },
                {
                    visible_text: revealMatchesVisible,
                    accessible_name: FootyI18n.t('reveal_matches_aria', { name: 'Luka Modrić', num: 1 }, lang),
                },
            ];
        }
        console.log(JSON.stringify(results));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Failed to run SC 2.5.3 node check: {res.stderr}")
        results = json.loads(res.stdout.strip())
        for lang, buttons in results.items():
            errors = validate_label_in_name(buttons, label=f"footy-i18n:{lang}")
            self.assertEqual(errors, [], "\n".join(errors))
            dup_errors = validate_unique_hint_reveal_names(buttons, label=f"footy-i18n:{lang}")
            self.assertEqual(dup_errors, [], "\n".join(dup_errors))

    def test_compiled_pages_disambiguate_hint_and_reveal_buttons(self):
        """Verify all 96 compiled EN/ES pages for the 6 affected games include parameterized aria-labels and fixes."""
        engine_path = os.path.join(ROOT_DIR, "games", "footy-top10-engine.js")
        with open(engine_path, encoding="utf-8") as fh:
            engine_content = fh.read()
        self.assertRegex(
            engine_content,
            r"FootyI18n\.tr\(\s*'row_hint_aria'\s*,[^)]*\{\s*num:\s*i\s*\+\s*1\s*,?\s*\}\s*\)",
            "games/footy-top10-engine.js missing expected FootyI18n.tr('row_hint_aria', ..., { num: i + 1 }) call",
        )
        self.assertRegex(
            engine_content,
            r"FootyI18n\.tr\(\s*'row_reveal_aria'\s*,[^)]*\{\s*num:\s*i\s*\+\s*1\s*,?\s*\}\s*\)",
            "games/footy-top10-engine.js missing expected FootyI18n.tr('row_reveal_aria', ..., { num: i + 1 }) call",
        )
        for snippet in (
            "hintBtn.setAttribute('aria-label', hintAria)",
            "revealBtn.setAttribute('aria-label', revealAria)",
        ):
            self.assertIn(
                snippet,
                engine_content,
                f"games/footy-top10-engine.js missing expected snippet: {snippet}",
            )

        game_checks = {
            "anyone_but": [
                "FootyI18n.t('slot_hint_aria', { label:",
            ],
            "top_transfers": [
                "FootyTop10.init(",
            ],
            "top_scorers": [
                "FootyTop10.init(",
            ],
            "linem_up": [
                "FootyI18n.t('starter_hint_aria'",
                "FootyI18n.t('starter_hint_aria_no_num'",
                'aria-label="${escapedHintAria}"',
            ],
            "club_connect": [
                "FootyI18n.t('club_connect_hint_aria_locked'",
                "'club_connect_hint_aria'",
                "hintBtn.setAttribute('aria-label', hintAria)",
                'id="card-revealed-${i}" inert aria-hidden="true"',
                "revealedFace.removeAttribute('inert')",
            ],
            "played_with": [
                "FootyI18n.t('reveal_matches_btn')",
                "FootyI18n.t('reveal_matches_aria'",
                'aria-label="${escapedRevealAria}"',
            ],
        }
        total_checked = 0
        for game_id, required_snippets in game_checks.items():
            engine_path = os.path.join(ROOT_DIR, "src", "engines", f"{game_id}.js")
            with open(engine_path, encoding="utf-8") as ef:
                engine_src = ef.read()
            for snippet in required_snippets:
                self.assertIn(
                    snippet,
                    engine_src,
                    f"src/engines/{game_id}.js missing expected snippet: {snippet}",
                )

            en_files = sorted(glob.glob(os.path.join(ROOT_DIR, "games", f"{game_id}*.html")))
            es_files = sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", f"{game_id}*.html")))
            self.assertGreaterEqual(len(en_files), 8, f"Expected >= 8 EN pages for {game_id}")
            self.assertGreaterEqual(len(es_files), 8, f"Expected >= 8 ES pages for {game_id}")
            for fpath in en_files + es_files:
                total_checked += 1
                rel = os.path.relpath(fpath, ROOT_DIR)
                with open(fpath, encoding="utf-8") as fh:
                    content = fh.read()
                self.assertIn(
                    f"engines/{game_id}.min.js?v=",
                    content,
                    f"{rel} missing versioned engines/{game_id}.min.js",
                )
                if game_id in ("top_transfers", "top_scorers"):
                    self.assertIn(
                        "footy-top10-engine.min.js",
                        content,
                        f"{rel} missing footy-top10-engine.min.js",
                    )
                if game_id == "played_with" and rel.startswith("es/"):
                    self.assertNotIn(
                        "Reveal Partidos", content, f"{rel} still contains broken 'Reveal Partidos'"
                    )
        self.assertGreaterEqual(
            total_checked, 96, f"Expected >= 96 compiled pages checked, got {total_checked}"
        )

    def test_fixture_fails_when_i18n_placeholder_missing(self):
        """Negative test: missing placeholder in parameterized aria-label key must fail validation."""
        bad_translations = {
            "en": {
                "card_hint_aria": "Reveal hint for card #{num}",
                "card_reveal_aria": "Reveal player #{num}",
                "slot_hint_aria": "Reveal hint for this slot",
                "row_hint_aria": "Reveal all hints for this row",
                "row_reveal_aria": "Reveal player for row #{num}",
                "starter_hint_aria": "Hint for {team} {zone} #{num}",
                "starter_hint_aria_no_num": "Hint for {team} {zone} starter {index}",
                "club_connect_hint_aria": "Hint for {name} (Player #{num})",
                "club_connect_hint_aria_locked": "Hint for Player #{num}",
                "reveal_matches_aria": "Reveal Matches for {name} (Clue #{num})",
            },
            "es": {
                "card_hint_aria": "Revelar pista para la tarjeta #{num}",
                "card_reveal_aria": "Revelar jugador #{num}",
                "slot_hint_aria": "Revelar pista para {label} casilla #{num}",
                "row_hint_aria": "Revelar todas las pistas de la fila #{num}",
                "row_reveal_aria": "Revelar jugador de la fila #{num}",
                "starter_hint_aria": "Pista para {team} {zone} #{num}",
                "starter_hint_aria_no_num": "Pista para {team} {zone} titular {index}",
                "club_connect_hint_aria": "Pista para {name} (Jugador #{num})",
                "club_connect_hint_aria_locked": "Pista para Jugador #{num}",
                "reveal_matches_aria": "Revelar Partidos de {name} (Pista #{num})",
            },
        }
        errors = validate_i18n_placeholders(bad_translations)
        self.assertEqual(len(errors), 3, f"Expected 3 placeholder errors, got: {errors}")

    def test_fixture_fails_when_hint_reveal_labels_duplicate(self):
        """Negative test: duplicate hint/reveal button accessible names must fail validation."""
        duplicate_buttons = [
            {"accessible_name": "Reveal all hints for this row"},
            {"accessible_name": "Reveal all hints for this row"},
            {"accessible_name": "Reveal player for row #1"},
        ]
        errors = validate_unique_hint_reveal_names(duplicate_buttons, label="fixture_dups")
        self.assertEqual(len(errors), 1, f"Expected 1 duplicate error, got: {errors}")
        self.assertIn("2x", errors[0])

    def test_fixture_fails_when_visible_label_not_in_accessible_name(self):
        """Negative test: visible button text not matching start of accessible name must fail SC 2.5.3 validation."""
        mismatch_buttons = [
            {
                "visible_text": "Reveal Matches",
                "accessible_name": "Show appearances for Luka Modrić",
            },
            {"visible_text": "PISTA", "accessible_name": "Pista para Real Madrid DEL #9"},
        ]
        errors = validate_label_in_name(mismatch_buttons, label="fixture_sc253")
        self.assertEqual(len(errors), 1, f"Expected 1 SC 2.5.3 error, got: {errors}")
        self.assertIn("SC 2.5.3", errors[0])

    def test_fixture_fails_when_inline_svg_in_labeled_control_omits_aria_hidden(self):
        """Negative test: an inline <svg> inside a labeled <a> or <button> omitting aria-hidden=\"true\" must fail."""
        fixture_unhidden_link = (
            '<a href="https://www.instagram.com/playmaker.best1" aria-label="Playmaker on Instagram">'
            '<svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'
            "</a>"
        )
        fixture_unhidden_button = (
            '<button aria-label="Share">'
            '<svg class="w-4 h-4" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'
            "</button>"
        )
        fixture_unhidden_text_link = (
            '<a href="https://www.youtube.com/@best.playmaker">'
            '<svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'
            "<span>YouTube</span>"
            "</a>"
        )
        fixture_hidden_link = (
            '<a href="https://www.instagram.com/playmaker.best1" aria-label="Playmaker on Instagram">'
            '<svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M0 0h24v24H0z"/></svg>'
            "</a>"
        )

        errors_link = validate_decorative_svgs_in_controls(
            fixture_unhidden_link, label="fixture_svg_link"
        )
        errors_button = validate_decorative_svgs_in_controls(
            fixture_unhidden_button, label="fixture_svg_button"
        )
        errors_text_link = validate_decorative_svgs_in_controls(
            fixture_unhidden_text_link, label="fixture_svg_text_link"
        )
        errors_hidden = validate_decorative_svgs_in_controls(
            fixture_hidden_link, label="fixture_svg_hidden"
        )

        self.assertEqual(len(errors_link), 1, f"Expected 1 error, got: {errors_link}")
        self.assertIn('aria-hidden="true"', errors_link[0])
        self.assertEqual(len(errors_button), 1, f"Expected 1 error, got: {errors_button}")
        self.assertIn('aria-hidden="true"', errors_button[0])
        self.assertEqual(len(errors_text_link), 1, f"Expected 1 error, got: {errors_text_link}")
        self.assertIn('aria-hidden="true"', errors_text_link[0])
        self.assertEqual(
            errors_hidden, [], f"Expected 0 errors for hidden SVG, got: {errors_hidden}"
        )


if __name__ == "__main__":
    unittest.main()
