"""
test_semantic_structure.py — WCAG 2.2 SC 1.3.1 Semantic Structure Regression Guard
==================================================================================
Validates that:
1. The cookie consent banner in `games/footy-ui.js` exposes `role="region"`,
   a valid `aria-labelledby`, and an `<h2>` heading matching that ID.
2. The feedback modal (`#fa-feedback-title`) and confirm modal (`#fa-confirm-title`)
   in `games/footy-ui.js` use `<h2>` headings linked via `aria-labelledby`.
3. All core English and Spanish pages (`index.html`, `es/index.html`, and all 10
   compiled EN & ES game pages) expose `<header>`, `<main>`, and `<footer>`
   landmarks and have zero skipped heading levels in visible document flow.
4. `this_and_that`, `top_scorers`, and `top_transfers` (templates + compiled EN/ES
   pages) have zero skipped heading levels across both visible and hidden sections
   and modals.
5. All 4 primary data tables (`index.html`, `es/index.html`,
   `games/top_scorers.html`, `games/top_transfers.html`) and their Spanish/template
   counterparts expose non-empty accessible names via `aria-labelledby` referencing
   existing element IDs, and set `scope="col"` on all 21 `<th>` column headers.
6. Spanish table header and modal title translations remain intact in compiled
   Spanish pages.
"""

from html.parser import HTMLParser
import json
import os
import re
import unittest


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

GAME_IDS = [
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "played_with",
    "passport_fc",
    "this_and_that",
    "anyone_but",
    "linem_up",
]

CORE_EN_PAGES = ["index.html"] + [f"games/{gid}.html" for gid in GAME_IDS]
CORE_ES_PAGES = ["es/index.html"] + [f"es/games/{gid}.html" for gid in GAME_IDS]

PRIMARY_TABLE_PAGES = {
    "index.html": 4,
    "es/index.html": 4,
    "games/top_scorers.html": 7,
    "games/top_transfers.html": 6,
}

ALL_TABLE_PAGES = {
    **PRIMARY_TABLE_PAGES,
    "es/games/top_scorers.html": 7,
    "es/games/top_transfers.html": 6,
    "templates/top_scorers_template.html": 7,
    "templates/top_transfers_template.html": 6,
}


class SemanticHTMLInspector(HTMLParser):
    """Lightweight HTML parser that ignores <script>/<style> content and collects
    landmarks, headings (with visibility), IDs, tables, and <th> elements."""

    VOID_TAGS = {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._stack = []
        self.landmarks = set()
        self.ids = {}
        self.headings = []
        self.tables = []
        self.articles_in_main = 0
        self.articles_outside_main = 0
        self._current_heading = None
        self._current_table = None
        self._active_id_stack = []

    def _is_hidden_in_stack(self):
        for _, attrs in self._stack:
            if "hidden" in attrs:
                return True
            classes = attrs.get("class", "").split()
            if "hidden" in classes:
                return True
        return False

    def handle_starttag(self, tag, attrs_list):
        tag_l = tag.lower()
        attrs = {k.lower(): (v if v is not None else "") for k, v in attrs_list}

        if tag_l in ("script", "style"):
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return

        if tag_l not in self.VOID_TAGS:
            self._stack.append((tag_l, attrs))

        if tag_l in ("header", "main", "footer", "nav"):
            self.landmarks.add(tag_l)
        if tag_l == "article":
            if any(t == "main" for t, _ in self._stack):
                self.articles_in_main += 1
            else:
                self.articles_outside_main += 1
        role = attrs.get("role", "").lower()
        if role:
            self.landmarks.add(f"role={role}")

        el_id = attrs.get("id", "")
        if el_id:
            self.ids.setdefault(el_id, "")
            if tag_l not in self.VOID_TAGS:
                self._active_id_stack.append((len(self._stack), el_id))

        if re.fullmatch(r"h[1-6]", tag_l):
            self._current_heading = {
                "tag": tag_l,
                "level": int(tag_l[1]),
                "id": el_id,
                "hidden": self._is_hidden_in_stack(),
                "text": "",
            }

        if tag_l == "table":
            self._current_table = {
                "aria-label": attrs.get("aria-label", ""),
                "aria-labelledby": attrs.get("aria-labelledby", ""),
                "has_caption": False,
                "ths": [],
            }
            self.tables.append(self._current_table)
        elif tag_l == "caption" and self._current_table is not None:
            self._current_table["has_caption"] = True
        elif tag_l == "th" and self._current_table is not None:
            self._current_table["ths"].append(
                {
                    "scope": attrs.get("scope", ""),
                    "text": "",
                }
            )

    def handle_data(self, data):
        if self._skip_depth > 0:
            return
        if self._current_heading is not None:
            self._current_heading["text"] += data
        if self._current_table is not None and self._current_table["ths"]:
            # Only append to the last th if currently inside a <th>
            if any(t == "th" for t, _ in self._stack):
                self._current_table["ths"][-1]["text"] += data
        for _, el_id in self._active_id_stack:
            self.ids[el_id] += data

    def handle_endtag(self, tag):
        tag_l = tag.lower()
        if tag_l in ("script", "style"):
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth > 0:
            return

        if self._current_heading is not None and tag_l == self._current_heading["tag"]:
            self._current_heading["text"] = " ".join(self._current_heading["text"].split())
            self.headings.append(self._current_heading)
            self._current_heading = None

        if tag_l == "table":
            self._current_table = None

        if self._stack:
            # Pop matching tag (tolerant of minor HTML quirks)
            for idx in range(len(self._stack) - 1, -1, -1):
                if self._stack[idx][0] == tag_l:
                    del self._stack[idx:]
                    break
            self._active_id_stack = [
                (d, eid) for (d, eid) in self._active_id_stack if d <= len(self._stack)
            ]


def inspect_file(rel_path):
    abs_path = os.path.join(ROOT_DIR, rel_path)
    with open(abs_path, encoding="utf-8") as f:
        content = f.read()
    if rel_path.startswith("templates/") and rel_path.endswith("_template.html"):
        import fetch_daily
        from scripts.i18n_locale import render_template_i18n

        game_id = os.path.basename(rel_path).removesuffix("_template.html")
        content = fetch_daily.expand_template_partials(content, {"id": game_id})
        content = render_template_i18n(content, "en")
    parser = SemanticHTMLInspector()
    parser.feed(content)
    return parser


class TestSemanticStructure(unittest.TestCase):
    def test_cookie_banner_landmark_and_heading_in_footy_ui(self):
        ui_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            js = f.read()

        self.assertIn("banner.setAttribute('role', 'region')", js)
        labelledby_match = re.search(r"banner\.setAttribute\('aria-labelledby',\s*'([^']+)'\)", js)
        self.assertIsNotNone(
            labelledby_match,
            "Cookie consent banner must set aria-labelledby",
        )
        title_id = labelledby_match.group(1)
        self.assertRegex(
            js,
            rf'<h2\b[^>]*\bid="{re.escape(title_id)}"',
            f"Cookie consent banner title must be an <h2> with id='{title_id}'",
        )

    def test_feedback_and_confirm_modals_use_h2_headings(self):
        ui_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
        with open(ui_path, encoding="utf-8") as f:
            js = f.read()

        self.assertIn("modal.setAttribute('aria-labelledby', 'fa-feedback-title')", js)
        self.assertRegex(
            js,
            r'<h2\b[^>]*\bid="fa-feedback-title"',
            "Feedback modal title #fa-feedback-title must be an <h2>",
        )
        self.assertIn("labelledBy: 'fa-confirm-title'", js)
        self.assertRegex(
            js,
            r'<h2\b[^>]*\bid="fa-confirm-title"',
            "Confirm modal title #fa-confirm-title must be an <h2>",
        )

    def test_core_pages_have_landmarks_and_no_visible_heading_skips(self):
        for rel_path in CORE_EN_PAGES + CORE_ES_PAGES:
            with self.subTest(page=rel_path):
                info = inspect_file(rel_path)
                self.assertIn("header", info.landmarks, f"{rel_path} missing <header>")
                self.assertIn("main", info.landmarks, f"{rel_path} missing <main>")
                self.assertIn("footer", info.landmarks, f"{rel_path} missing <footer>")

                visible_headings = [h for h in info.headings if not h["hidden"]]
                self.assertTrue(visible_headings, f"{rel_path} has no visible headings")
                self.assertEqual(
                    visible_headings[0]["level"],
                    1,
                    f"{rel_path} first visible heading should be h1, got {visible_headings[0]}",
                )
                for prev, curr in zip(visible_headings, visible_headings[1:]):
                    self.assertLessEqual(
                        curr["level"],
                        prev["level"] + 1,
                        f"{rel_path} skips heading level: {prev['tag']} ({prev['text']}) -> {curr['tag']} ({curr['text']})",
                    )

    def test_core_game_pages_wrap_geo_article_inside_main(self):
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            live_game_ids = [g["id"] for g in json.load(f)]
        targets = []
        for gid in live_game_ids:
            targets.extend(
                [
                    f"templates/{gid}_template.html",
                    f"games/{gid}.html",
                    f"es/games/{gid}.html",
                ]
            )
        for rel_path in targets:
            with self.subTest(page=rel_path):
                info = inspect_file(rel_path)
                self.assertGreaterEqual(
                    info.articles_in_main,
                    1,
                    f"{rel_path} must wrap its static GEO <article> inside <main>",
                )
                self.assertEqual(
                    info.articles_outside_main,
                    0,
                    f"{rel_path} must not place <article> outside <main>",
                )

    def test_this_and_that_all_headings_no_skips(self):
        targets = [
            "templates/this_and_that_template.html",
            "games/this_and_that.html",
            "es/games/this_and_that.html",
        ]
        for rel_path in targets:
            with self.subTest(page=rel_path):
                info = inspect_file(rel_path)
                self.assertTrue(info.headings)
                self.assertEqual(info.headings[0]["level"], 1)
                for prev, curr in zip(info.headings, info.headings[1:]):
                    self.assertLessEqual(
                        curr["level"],
                        prev["level"] + 1,
                        f"{rel_path} skips heading level: {prev['tag']} ({prev['text']}) -> {curr['tag']} ({curr['text']})",
                    )
                by_id = {h["id"]: h for h in info.headings if h["id"]}
                self.assertEqual(by_id["how-to-play-title"]["tag"], "h2")
                self.assertEqual(by_id["modal-title"]["tag"], "h2")

    def test_top_scorers_and_top_transfers_wrong_guesses_heading_is_h2(self):
        targets = [
            "templates/top_scorers_template.html",
            "templates/top_transfers_template.html",
            "games/top_scorers.html",
            "games/top_transfers.html",
            "es/games/top_scorers.html",
            "es/games/top_transfers.html",
        ]
        for rel_path in targets:
            with self.subTest(page=rel_path):
                info = inspect_file(rel_path)
                wrong_headings = [
                    h
                    for h in info.headings
                    if h["text"] in ("INCORRECT GUESSES", "INTENTOS INCORRECTOS")
                ]
                self.assertEqual(
                    len(wrong_headings), 1, f"{rel_path} missing wrong-guesses heading"
                )
                self.assertEqual(wrong_headings[0]["tag"], "h2")

    def test_data_tables_have_accessible_names_and_col_scopes(self):
        total_primary_ths = 0
        for rel_path, expected_ths in ALL_TABLE_PAGES.items():
            with self.subTest(page=rel_path):
                info = inspect_file(rel_path)
                is_game_page_or_template = rel_path.startswith(
                    ("games/", "es/games/", "templates/")
                )
                primary_tables = [
                    t for t in info.tables if t["aria-labelledby"].strip() != "quick-facts-heading"
                ]
                quick_facts_tables = [
                    t for t in info.tables if t["aria-labelledby"].strip() == "quick-facts-heading"
                ]
                self.assertEqual(
                    len(primary_tables),
                    1,
                    f"{rel_path} expected 1 primary data table, found {len(primary_tables)}",
                )
                self.assertEqual(
                    len(quick_facts_tables),
                    1 if is_game_page_or_template else 0,
                    f"{rel_path} unexpected quick-facts table count: {len(quick_facts_tables)}",
                )

                for tbl in info.tables:
                    labelledby = tbl["aria-labelledby"].strip()
                    self.assertTrue(
                        labelledby or tbl["aria-label"].strip() or tbl["has_caption"],
                        f"{rel_path} table must have an accessible name",
                    )
                    if labelledby:
                        ref_ids = labelledby.split()
                        resolved_parts = []
                        for ref_id in ref_ids:
                            self.assertIn(
                                ref_id,
                                info.ids,
                                f"{rel_path} table aria-labelledby references missing id '{ref_id}'",
                            )
                            text = " ".join(info.ids[ref_id].split())
                            if text:
                                resolved_parts.append(text)
                        self.assertTrue(
                            resolved_parts,
                            f"{rel_path} table aria-labelledby '{labelledby}' resolved to empty text",
                        )

                tbl = primary_tables[0]
                self.assertEqual(
                    len(tbl["ths"]),
                    expected_ths,
                    f"{rel_path} expected {expected_ths} <th> elements, found {len(tbl['ths'])}",
                )
                for th in tbl["ths"]:
                    self.assertEqual(
                        th["scope"],
                        "col",
                        f"{rel_path} <th> '{th['text'].strip()}' missing scope='col'",
                    )

                for qf_tbl in quick_facts_tables:
                    self.assertEqual(
                        len(qf_tbl["ths"]),
                        5,
                        f"{rel_path} quick-facts table expected 5 <th> elements, found {len(qf_tbl['ths'])}",
                    )
                    for th in qf_tbl["ths"]:
                        self.assertEqual(
                            th["scope"],
                            "row",
                            f"{rel_path} quick-facts <th> '{th['text'].strip()}' missing scope='row'",
                        )

                if rel_path in PRIMARY_TABLE_PAGES:
                    total_primary_ths += len(tbl["ths"])

        self.assertEqual(
            total_primary_ths,
            21,
            "All 4 primary data tables must total 21 <th> elements with scope='col'",
        )

    def test_spanish_translations_preserved_on_updated_tables_and_modals(self):
        es_scorers = inspect_file("es/games/top_scorers.html")
        scorers_ths = [th["text"].strip() for th in es_scorers.tables[0]["ths"]]
        self.assertIn("Jugador", scorers_ths)
        self.assertIn("Goles", scorers_ths)
        self.assertIn("Partidos", scorers_ths)
        self.assertIn("Nacionalidad", scorers_ths)
        self.assertIn("Acciones", scorers_ths)

        es_transfers = inspect_file("es/games/top_transfers.html")
        transfers_ths = [th["text"].strip() for th in es_transfers.tables[0]["ths"]]
        self.assertIn("Jugador", transfers_ths)
        self.assertIn("Traspaso", transfers_ths)
        self.assertIn("Coste", transfers_ths)
        self.assertIn("Año", transfers_ths)
        self.assertIn("Acciones", transfers_ths)

        es_tat = inspect_file("es/games/this_and_that.html")
        by_id = {h["id"]: h for h in es_tat.headings if h["id"]}
        self.assertEqual(by_id["how-to-play-title"]["text"], "CÓMO JUGAR")
        self.assertEqual(by_id["modal-title"]["text"], "¡COMPLETADO!")

    def test_unified_semantic_footer_structure_and_internal_link_budget(self):
        """Verify unified 3-group semantic <nav> footer (<ul>/<li>, 35-45 links, <=25 children/list) and <100 internal links across key pages."""
        sample_pages = (
            ("index.html", "en", True),
            ("es/index.html", "es", True),
            ("pt/index.html", "pt", True),
            ("games/footy_grid.html", "en", True),
            ("games/top_scorers.html", "en", True),
            ("es/games/footy_grid.html", "es", True),
            ("pt/games/footy_grid.html", "pt", True),
            ("about.html", "en", True),
            ("es/about.html", "es", True),
            ("leagues/premier-league/index.html", "en", True),
            ("es/ligas/premier-league/index.html", "es", True),
            ("pt/ligas/brasileirao/index.html", "pt", True),
        )
        dir_hubs_by_lang = {
            "en": (
                "/leagues/",
                "/clubs/",
                "/nations/",
                "/awards/",
                "/trivia/",
                "/answers/",
                "/guides/",
            ),
            "es": (
                "/es/ligas/",
                "/es/clubes/",
                "/es/selecciones/",
                "/es/premios/",
                "/es/trivia/",
                "/es/respuestas/",
                "/es/guias/",
            ),
            "pt": (
                "/pt/ligas/",
                "/pt/clubes/",
                "/pt/selecoes/",
                "/pt/premios/",
                "/pt/trivia/",
                "/pt/respostas/",
                "/pt/guias/",
            ),
        }
        for rel_path, lang, enforce_lt_100 in sample_pages:
            with self.subTest(page=rel_path):
                with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as fh:
                    html = fh.read()
                static_html = re.sub(
                    r"<script\b[^>]*>[\s\S]*?</script>", "", html, flags=re.IGNORECASE
                )
                footer_m = re.search(
                    r"<footer\b[\s\S]*?</footer>", static_html, flags=re.IGNORECASE
                )
                self.assertIsNotNone(footer_m, f"{rel_path} missing <footer>")
                footer_html = footer_m.group(0)

                # Must use semantic <nav class="fa-footer-links fa-footer-nav ..."> and no flat <div> or dot spans
                self.assertIn('<nav class="fa-footer-links fa-footer-nav', footer_html)
                self.assertNotIn('<div class="fa-footer-links', footer_html)
                self.assertNotIn(">·</span>", footer_html)

                # Exactly 3 <ul> lists, each with <= 25 <li> items
                uls = re.findall(
                    r'<ul\s+class="fa-footer-list"[^>]*>([\s\S]*?)</ul>',
                    footer_html,
                    flags=re.IGNORECASE,
                )
                self.assertEqual(len(uls), 3, f"{rel_path} footer must have 3 semantic <ul> lists")
                total_footer_links = 0
                for ul in uls:
                    lis = re.findall(r"<li\b", ul, flags=re.IGNORECASE)
                    self.assertLessEqual(
                        len(lis),
                        25,
                        f"{rel_path} footer <ul> exceeds 25 direct children: {len(lis)}",
                    )
                    total_footer_links += len(lis)
                self.assertGreaterEqual(total_footer_links, 35, f"{rel_path} footer has <35 links")
                self.assertLessEqual(total_footer_links, 45, f"{rel_path} footer has >45 links")

                # All 7 top-level directory hubs present
                for hub in dir_hubs_by_lang[lang]:
                    self.assertIn(
                        f'href="{hub}"',
                        footer_html,
                        f"{rel_path} footer missing directory hub {hub}",
                    )

                if enforce_lt_100:
                    hrefs = re.findall(
                        r'<a\b[^>]*\bhref="([^"]+)"', static_html, flags=re.IGNORECASE
                    )
                    internal = [
                        h
                        for h in hrefs
                        if not h.startswith(
                            ("http://", "https://", "mailto:", "tel:", "javascript:", "#")
                        )
                        or h.startswith("https://playmaker.best")
                    ]
                    self.assertLess(
                        len(internal),
                        100,
                        f"{rel_path} has {len(internal)} internal links (expected < 100)",
                    )

    def test_content_hub_tables_have_unique_captions_and_source_attribution(self):
        """Verify data tables across EN/ES/PT content hubs and guides include unique descriptive <caption> and adjacent source attribution."""
        sample_hubs = (
            "leagues/premier-league/index.html",
            "es/ligas/premier-league/index.html",
            "pt/ligas/brasileirao/index.html",
            "guides/football-wordle-games/index.html",
            "es/guias/juegos-wordle-futbol/index.html",
            "guides/transfer-trivia-fact-check/index.html",
            "es/guias/verificacion-datos-fichajes/index.html",
            "guides/football-trivia-mistakes/index.html",
            "es/guias/errores-trivia-futbol/index.html",
            "clubs/real-madrid/index.html",
            "es/clubes/real-madrid/index.html",
            "nations/brazil/index.html",
            "es/selecciones/brasil/index.html",
        )
        for rel_path in sample_hubs:
            with self.subTest(page=rel_path):
                with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as fh:
                    html = fh.read()
                tables = re.findall(r"<table\b[\s\S]*?</table>", html, flags=re.IGNORECASE)
                self.assertGreater(len(tables), 0, f"{rel_path} expected at least one <table>")
                captions = []
                for idx, tbl in enumerate(tables):
                    cap_m = re.search(
                        r"<caption\b[^>]*>([\s\S]*?)</caption>", tbl, flags=re.IGNORECASE
                    )
                    self.assertIsNotNone(cap_m, f"{rel_path} table #{idx + 1} missing <caption>")
                    cap_text = " ".join(re.sub(r"<[^>]+>", " ", cap_m.group(1)).split())
                    self.assertGreater(
                        len(cap_text),
                        10,
                        f"{rel_path} table #{idx + 1} caption too short: {cap_text!r}",
                    )
                    captions.append(cap_text)
                self.assertEqual(
                    len(captions),
                    len(set(captions)),
                    f"{rel_path} has duplicate table captions: {captions}",
                )
                source_notes = re.findall(r'data-table-source="true"', html, flags=re.IGNORECASE)
                self.assertGreaterEqual(
                    len(source_notes),
                    len(tables),
                    f"{rel_path} expected >= {len(tables)} data-table-source notes, found {len(source_notes)}",
                )


if __name__ == "__main__":
    unittest.main()
