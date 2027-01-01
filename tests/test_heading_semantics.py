"""
test_heading_semantics.py — Clean Heading Text & Sequential Heading Hierarchy Guard
===================================================================================
Validates that:
1. No `<h1>` through `<h6>` element across all static HTML pages, all 10 game
   templates, shared UI scripts (`games/footy-ui.js`, `games/footy-lobby.js`),
   and all compiled English and Spanish game pages contains a Material Symbols
   icon (`material-symbols-outlined`), preventing ligature text leakage into
   search engine heading parsers.
2. Sequential headings across all static HTML pages, all 10 game templates, and
   all compiled English and Spanish game pages never skip more than one level
   (`level > prev_level + 1`).
3. Compiled English and Spanish pages preserve exact translated heading text
   without ligature text nodes.
4. Negative fixture tests confirm both validators fail on invalid markup.
"""

import glob
import html
import os
import re
import unittest


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

STATIC_HTML_FILES = [
    "index.html",
    "es/index.html",
    "privacy.html",
    "terms.html",
    "404.html",
    "marketing.html",
    "es/marketing.html",
]

JS_SOURCE_FILES = [
    "games/footy-ui.js",
    "games/footy-lobby.js",
]

HEADING_RE = re.compile(
    r"<h(?P<level>[1-6])\b(?P<attrs>[^>]*)>(?P<inner>.*?)</h(?P=level)>",
    re.DOTALL | re.IGNORECASE,
)

PLACEHOLDER_QUESTION_MARKS_RE = re.compile(r"\?{2,}")
PLACEHOLDER_ELLIPSIS_RE = re.compile(r"^(?:\.{3,}|…+)$")
PLACEHOLDER_LOADING_RE = re.compile(
    r"^(?:loading|cargando|carregando)(?:\s*(?:\.{2,}|…))?$",
    re.IGNORECASE,
)
PLACEHOLDER_LOADING_TOKEN_RE = re.compile(r"\{\{\s*t\.tpl_loading_ellipsis\s*\}\}")
HARDCODED_SAMPLE_CLUB_HEADINGS = frozenset(
    {
        "real madrid",
        "atlético de madrid",
        "atletico de madrid",
        "atlético madrid",
        "atletico madrid",
        "fc barcelona",
        "barcelona",
        "manchester united",
        "manchester city",
        "liverpool",
        "arsenal",
        "chelsea",
        "bayern munich",
        "bayern münchen",
        "juventus",
        "ac milan",
        "inter milan",
        "paris saint-germain",
    }
)


def _line_number(content: str, offset: int) -> int:
    return content.count("\n", 0, offset) + 1


def _strip_tags(fragment: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", fragment)).split())


def validate_no_icons_in_headings(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors for any `<h1>`–`<h6>` element containing `material-symbols-outlined`."""
    errors: list[str] = []
    for match in HEADING_RE.finditer(content):
        inner = match.group("inner")
        if "material-symbols-outlined" in inner:
            line = _line_number(content, match.start())
            level = match.group("level")
            snippet = " ".join(inner.split())[:120]
            errors.append(
                f"{label}:L{line}: <h{level}> contains material-symbols-outlined icon: {snippet}"
            )
    return errors


def validate_no_heading_skips(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors when sequential headings jump by more than one level (`level > prev_level + 1`)."""
    errors: list[str] = []
    prev_level = None
    prev_text = ""
    for match in HEADING_RE.finditer(content):
        level = int(match.group("level"))
        text = _strip_tags(match.group("inner"))
        if prev_level is not None and level > prev_level + 1:
            line = _line_number(content, match.start())
            errors.append(
                f"{label}:L{line}: Heading level skip <h{prev_level}> ({prev_text!r}) -> <h{level}> ({text!r})"
            )
        prev_level = level
        prev_text = text
    return errors


def validate_no_placeholder_headings(content: str, label: str = "<fixture>") -> list[str]:
    """Return errors for any `<h1>`–`<h6>` containing placeholder text or hardcoded sample club names."""
    errors: list[str] = []
    for match in HEADING_RE.finditer(content):
        level = match.group("level")
        text = _strip_tags(match.group("inner"))
        lower = text.casefold()
        reason = None
        if PLACEHOLDER_QUESTION_MARKS_RE.search(text):
            reason = "repeated '?' placeholder"
        elif PLACEHOLDER_ELLIPSIS_RE.match(text):
            reason = "ellipsis placeholder"
        elif PLACEHOLDER_LOADING_RE.match(text) or PLACEHOLDER_LOADING_TOKEN_RE.search(text):
            reason = "loading placeholder"
        elif lower in HARDCODED_SAMPLE_CLUB_HEADINGS:
            reason = "hardcoded sample club name"
        if reason is not None:
            line = _line_number(content, match.start())
            errors.append(f"{label}:L{line}: <h{level}> contains {reason}: {text!r}")
    return errors


class TestHeadingSemantics(unittest.TestCase):
    def _all_html_paths(self) -> list[str]:
        static_paths = [os.path.join(ROOT_DIR, rel) for rel in STATIC_HTML_FILES]
        template_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        en_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
        es_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        self.assertEqual(len(template_paths), 14, "Expected 14 game templates")
        self.assertGreaterEqual(len(en_pages), 12, "Expected compiled EN game pages")
        self.assertGreaterEqual(len(es_pages), 12, "Expected compiled ES game pages")
        return static_paths + template_paths + en_pages + es_pages

    def test_no_material_symbols_icons_inside_headings(self):
        """No h1-h6 across static HTML, templates, shared JS, or compiled EN/ES pages may contain Material Symbols icons."""
        paths = self._all_html_paths() + [os.path.join(ROOT_DIR, rel) for rel in JS_SOURCE_FILES]
        all_errors: list[str] = []
        for fpath in paths:
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, encoding="utf-8") as fh:
                content = fh.read()
            if rel_path.startswith("templates/") and rel_path.endswith("_template.html"):
                import fetch_daily

                game_id = os.path.basename(rel_path).removesuffix("_template.html")
                content = fetch_daily.expand_template_partials(content, {"id": game_id})
            all_errors.extend(validate_no_icons_in_headings(content, label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Material Symbols icons found inside heading elements:\n" + "\n".join(all_errors),
        )

    def test_no_heading_level_skips_across_all_html_files(self):
        """Sequential headings across static HTML, templates, and compiled EN/ES pages must never skip a level."""
        all_errors: list[str] = []
        for fpath in self._all_html_paths():
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, encoding="utf-8") as fh:
                content = fh.read()
            if rel_path.startswith("templates/") and rel_path.endswith("_template.html"):
                import fetch_daily

                game_id = os.path.basename(rel_path).removesuffix("_template.html")
                content = fetch_daily.expand_template_partials(content, {"id": game_id})
            all_errors.extend(validate_no_heading_skips(content, label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Heading level skips found:\n" + "\n".join(all_errors),
        )

    def test_no_placeholder_text_inside_headings(self):
        """No h1-h6 across static HTML, templates, or compiled EN/ES pages may contain placeholder strings or hardcoded sample club names."""
        all_errors: list[str] = []
        for fpath in self._all_html_paths():
            rel_path = os.path.relpath(fpath, ROOT_DIR)
            with open(fpath, encoding="utf-8") as fh:
                content = fh.read()
            if rel_path.startswith("templates/") and rel_path.endswith("_template.html"):
                import fetch_daily

                game_id = os.path.basename(rel_path).removesuffix("_template.html")
                content = fetch_daily.expand_template_partials(content, {"id": game_id})
            all_errors.extend(validate_no_placeholder_headings(content, label=rel_path))

        self.assertEqual(
            all_errors,
            [],
            "Placeholder or sample club text found inside heading elements:\n"
            + "\n".join(all_errors),
        )

    def test_compiled_headings_preserve_clean_en_and_es_text(self):
        """Compiled EN and ES pages must render clean heading text without icon ligatures and keep Spanish translations."""
        checks = [
            ("games/this_and_that.html", 1, "THIS & THAT · Daily Football Trivia Grid"),
            ("games/this_and_that.html", 2, "The Solution Board"),
            ("es/games/this_and_that.html", 1, "ESTO Y AQUELLO · Trivia Cruzada de Fútbol"),
            ("es/games/this_and_that.html", 2, "El Panel de Respuestas"),
            ("es/games/passport_fc.html", 3, "La Escalera de Nacionalidades"),
            ("es/games/player_chain.html", 3, "Progresión de la Cadena de Clubes"),
            ("es/games/player_chain.html", 4, "Desglose Paso a Paso"),
            ("es/games/club_connect.html", 3, "INTENTOS INCORRECTOS"),
            ("es/games/club_connect.html", 3, "MÁS RETOS DIARIOS"),
        ]
        for rel_path, expected_level, expected_text in checks:
            with self.subTest(page=rel_path, heading=expected_text):
                with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as fh:
                    content = fh.read()
                headings = [
                    (int(m.group("level")), _strip_tags(m.group("inner")))
                    for m in HEADING_RE.finditer(content)
                ]
                self.assertIn(
                    (expected_level, expected_text),
                    headings,
                    f"{rel_path}: expected <h{expected_level}>{expected_text}</h{expected_level}>, got {headings}",
                )

        # Ensure player_chain dynamic summary uses <p> with intact Spanish translation
        with open(os.path.join(ROOT_DIR, "es/games/player_chain.html"), encoding="utf-8") as fh:
            es_chain = fh.read()
        self.assertIn("engines/player_chain.min.js?v=", es_chain)
        with open(os.path.join(ROOT_DIR, "src/engines/player_chain.js"), encoding="utf-8") as fh:
            pc_engine = fh.read()
        self.assertIn("const playedForP = document.createElement('p');", pc_engine)
        self.assertIn(
            "playedForP.appendChild(document.createTextNode(tr('pc_played_for', 'Played for: ')));",
            pc_engine,
        )

    def test_fixture_fails_when_heading_contains_material_icon(self):
        """Negative test: a heading containing a Material Symbols span must fail validation."""
        fixture = (
            "<h1><span>THIS &amp; THAT</span>"
            '<span class="material-symbols-outlined" aria-hidden="true">join_inner</span></h1>'
        )
        errors = validate_no_icons_in_headings(fixture, label="fixture_icon_in_heading")
        self.assertEqual(len(errors), 1, f"Expected 1 error, got: {errors}")
        self.assertIn("material-symbols-outlined", errors[0])

    def test_fixture_fails_when_heading_levels_skip(self):
        """Negative test: jumping from h2 directly to h4 must fail validation."""
        fixture = "<h1>Title</h1><h2>Section</h2><h4>Skipped Subheading</h4>"
        errors = validate_no_heading_skips(fixture, label="fixture_heading_skip")
        self.assertEqual(len(errors), 1, f"Expected 1 error, got: {errors}")
        self.assertIn("<h2", errors[0])
        self.assertIn("<h4", errors[0])

    def test_fixture_fails_when_heading_contains_placeholder_or_sample_club(self):
        """Negative test: placeholder text or hardcoded sample club names inside h1-h6 must fail validation."""
        fixture = (
            "<h1>Player Chain</h1>"
            '<h2 id="player-name-display">??? ??????</h2>'
            '<h2 id="home-club-name">REAL MADRID</h2>'
            '<h2 id="away-club-name">ATLÉTICO DE MADRID</h2>'
            '<h3 id="target-name">...</h3>'
            '<h3 id="loading-name">Loading...</h3>'
        )
        errors = validate_no_placeholder_headings(fixture, label="fixture_placeholder_headings")
        self.assertEqual(len(errors), 5, f"Expected 5 errors, got: {errors}")
        self.assertTrue(any("??? ??????" in err for err in errors), errors)
        self.assertTrue(any("REAL MADRID" in err for err in errors), errors)
        self.assertTrue(any("ATLÉTICO DE MADRID" in err for err in errors), errors)
        self.assertTrue(any("'...'" in err for err in errors), errors)
        self.assertTrue(any("Loading..." in err for err in errors), errors)


if __name__ == "__main__":
    unittest.main()
