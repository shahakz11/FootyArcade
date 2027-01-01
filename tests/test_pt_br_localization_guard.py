#!/usr/bin/env python3
"""Regression guard for PT-BR and ES build-time localization cleanup.

Fails CI if Portuglish strings, hardcoded English UI labels, English-only
This & That clues, English meta keywords, or English JSON-LD cutoff dates
reappear in dictionaries, templates, or generated static HTML pages.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

import fetch_daily
from scripts import jsonld_graph

REPO_ROOT = Path(__file__).resolve().parent.parent

PORTUGLISH_PATTERNS = (
    "Jogadors",
    "CHUTAR THE MYSTERY PLAYER",
    "CHUTAR ANY MISSING STARTER",
    "GAME CONCLUÍDO",
    "Hint: Nacionalidade",
    "Hint: Posição",
    "Hint: Shared Clubes",
    "Shared Clube(s)",
    "Pular this step if stuck",
    "Mystery Jogador of the Day",
    "Guess the Mystery Jogador",
    "Daily Football Clube Quiz",
    "Daily Guess the Football &amp; Soccer Clube Quiz",
    "Daily Guess the Jogador Quiz",
    "The Nacionalidade Ladder",
    "Sequential Clues:",
    "Guessing the Clube:",
    "Instant Win:",
    "Clues &amp; Pular:",
    "Name or Pular:",
    "Per-Round Hints:",
    "Jogador of the Day",
    "Deduce today's Mystery Jogador",
    "cheapest signing first",
)

HARDCODED_EN_UI_PATTERNS = (
    re.compile(r">Which Club Signed All 5 Players\?<"),
    re.compile(r'id="lives-label"[^>]*>Lives:<'),
    re.compile(r'Revealed:\s*<span id="progress-step">'),
    re.compile(r'id="submit-btn"[^>]*>\s*GUESS\s*</button>'),
    re.compile(r'id="submit-btn"[^>]*>\s*SUBMIT\s*</button>'),
    re.compile(r'id="inline-share-btn"[^>]*>[\s\S]*?\bSHARE\b[\s\S]*?</button>'),
    re.compile(r'id="inline-modal-btn"[^>]*>\s*SUMMARY\s*</button>'),
    re.compile(r">Top Scorers per League & Season<"),
    re.compile(r">Top Modern Era Signings \(2012–Present\)<"),
)

AUDITED_TEMPLATES = (
    "anyone_but_template.html",
    "club_connect_template.html",
    "more_or_less_template.html",
    "played_with_template.html",
    "player_chain_template.html",
    "teammates_template.html",
    "this_and_that_template.html",
    "top_scorers_template.html",
    "top_transfers_template.html",
)

JSONLD_SCRIPT_RE = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>',
    re.IGNORECASE,
)

META_KEYWORDS_RE = re.compile(
    r'<meta\s+name=["\']keywords["\']\s+content=["\']([^"\']*)["\']',
    re.IGNORECASE,
)

TAT_PAYLOAD_RE = re.compile(r"DAILY_THISANDTHAT_GAME\s*=\s*(\{.*?\});")


class TestPtBrLocalizationGuard(unittest.TestCase):
    """Fail-closed regression guard against English and Portuglish leaks."""

    def test_pt_dictionary_templates_have_zero_portuglish_strings(self):
        pt_dict = json.loads((REPO_ROOT / "data" / "i18n" / "pt.json").read_text(encoding="utf-8"))
        templates = pt_dict.get("templates", {})
        self.assertGreaterEqual(len(templates), 300)
        violations: list[tuple[str, str]] = []
        for key, value in templates.items():
            for pat in PORTUGLISH_PATTERNS:
                if pat in value:
                    violations.append((key, pat))
        self.assertEqual(
            violations,
            [],
            f"Portuglish leakage detected in data/i18n/pt.json templates: {violations}",
        )

    def test_built_pt_game_pages_have_zero_portuglish_strings(self):
        pt_games = sorted((REPO_ROOT / "pt" / "games").glob("*.html"))
        self.assertEqual(len(pt_games), 14)
        violations: list[tuple[str, str]] = []
        for page in pt_games:
            html = page.read_text(encoding="utf-8")
            for pat in PORTUGLISH_PATTERNS:
                if pat in html:
                    violations.append((page.name, pat))
        self.assertEqual(
            violations,
            [],
            f"Portuglish strings leaked into pt/games/*.html: {violations[:10]}",
        )

    def test_audited_templates_and_localized_pages_have_no_hardcoded_english_ui(self):
        template_violations: list[tuple[str, str]] = []
        for fname in AUDITED_TEMPLATES:
            raw = (REPO_ROOT / "templates" / fname).read_text(encoding="utf-8")
            for rx in HARDCODED_EN_UI_PATTERNS:
                if rx.search(raw):
                    template_violations.append((fname, rx.pattern))
        self.assertEqual(
            template_violations,
            [],
            f"Hardcoded English UI labels found in templates: {template_violations}",
        )

        page_violations: list[tuple[str, str]] = []
        for locale in ("es", "pt"):
            pages = sorted((REPO_ROOT / locale / "games").glob("*.html"))
            self.assertEqual(len(pages), 14)
            for page in pages:
                html = page.read_text(encoding="utf-8")
                for rx in HARDCODED_EN_UI_PATTERNS:
                    if rx.search(html):
                        page_violations.append((f"{locale}/games/{page.name}", rx.pattern))
        self.assertEqual(
            page_violations,
            [],
            f"Hardcoded English UI labels leaked into localized pages: {page_violations[:10]}",
        )

    def test_this_and_that_pt_clue_translator_and_payloads(self):
        self.assertEqual(
            fetch_daily.translate_this_and_that_statement_pt("Played for Leeds United"),
            "Jogou pelo Leeds United",
        )
        self.assertEqual(
            fetch_daily.translate_this_and_that_statement_pt("Represented Brazil internationally"),
            "Representou Brasil pela seleção",
        )
        self.assertEqual(
            fetch_daily.translate_this_and_that_statement_pt("Won the UEFA Champions League"),
            "Venceu a UEFA Champions League",
        )
        self.assertEqual(
            fetch_daily.translate_this_and_that_statement_pt("Won the Ballon d'Or"),
            "Venceu a Bola de Ouro",
        )
        self.assertEqual(
            fetch_daily.translate_this_and_that_statement_pt("Won the FIFA World Cup"),
            "Venceu a Copa do Mundo FIFA",
        )

        tat_pages = sorted((REPO_ROOT / "pt" / "games").glob("this_and_that*.html"))
        self.assertEqual(len(tat_pages), 1)
        for page in tat_pages:
            html = page.read_text(encoding="utf-8")
            match = TAT_PAYLOAD_RE.search(html)
            self.assertIsNotNone(match, f"Missing DAILY_THISANDTHAT_GAME in {page.name}")
            assert match is not None
            payload = json.loads(match.group(1))
            for field, en_field in (
                ("statement_a_pt", "statement_a"),
                ("statement_b_pt", "statement_b"),
            ):
                val = str(payload.get(field, "")).strip()
                self.assertTrue(val, f"{page.name} missing non-empty {field}")
                self.assertNotEqual(
                    val,
                    str(payload.get(en_field, "")).strip(),
                    f"{page.name} {field} was not localized from {en_field}",
                )

        min_js = (REPO_ROOT / "games" / "engines" / "this_and_that.min.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("statement_a_pt", min_js)
        self.assertIn("statement_b_pt", min_js)

    def test_pt_meta_keywords_localized_without_english_leakage(self):
        english_kw_markers = ("football", "soccer", "lineup", "higher or lower", "lin'em up")
        target_modes = ("linem_up", "more_or_less", "passport_fc")
        checked = 0
        for mode in target_modes:
            pages = sorted((REPO_ROOT / "pt" / "games").glob(f"{mode}*.html"))
            self.assertEqual(len(pages), 1, f"Expected 1 PT daily page for {mode}")
            for page in pages:
                checked += 1
                html = page.read_text(encoding="utf-8")
                match = META_KEYWORDS_RE.search(html)
                self.assertIsNotNone(match, f"Missing <meta name='keywords'> in {page.name}")
                assert match is not None
                kw = match.group(1).lower()
                self.assertTrue(kw.strip(), f"Empty keywords in {page.name}")
                for marker in english_kw_markers:
                    self.assertNotIn(
                        marker,
                        kw,
                        f"English keyword marker {marker!r} leaked into pt/games/{page.name}: {kw!r}",
                    )
        self.assertEqual(checked, 3)

    def test_pt_jsonld_freshness_dates_localized(self):
        self.assertEqual(jsonld_graph.get_dataset_cutoff(lang="pt"), "junho de 2026")
        self.assertEqual(
            jsonld_graph.get_dataset_cutoff(lang="pt", game_id="more_or_less"),
            "junho de 2026",
        )
        self.assertEqual(jsonld_graph.get_editorial_review_date(lang="pt"), "dezembro de 2026")
        self.assertEqual(jsonld_graph.get_dataset_cutoff(lang="pt-BR"), "junho de 2026")

        pt_html_pages = sorted((REPO_ROOT / "pt").rglob("*.html"))
        self.assertGreaterEqual(len(pt_html_pages), 112)
        leaks: list[str] = []
        for page in pt_html_pages:
            html = page.read_text(encoding="utf-8")
            for block in JSONLD_SCRIPT_RE.findall(html):
                if "até June 2026" in block or "June 2026" in block:
                    leaks.append(page.relative_to(REPO_ROOT).as_posix())
                    break
        self.assertEqual(
            leaks,
            [],
            f"English June 2026 date leaked in PT JSON-LD blocks: {leaks[:10]}",
        )

    def test_league_packs_anyone_but_and_this_and_that_have_localized_fields(self):
        packs_root = REPO_ROOT / "games" / "league-packs"

        ab_chunks = sorted(packs_root.glob("*/anyone_but/c*.json"))
        self.assertGreater(len(ab_chunks), 0, "Expected Anyone But league pack chunks")
        ab_tables = 0
        for chunk_path in ab_chunks:
            chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
            for puzzle in chunk.get("puzzles", []):
                for tbl in puzzle.get("data", {}).get("tables", []):
                    ab_tables += 1
                    en_label = str(tbl.get("label", "")).strip()
                    self.assertTrue(en_label, f"{chunk_path} missing English table label")
                    for loc_field in ("label_es", "label_pt"):
                        loc_val = str(tbl.get(loc_field, "")).strip()
                        self.assertTrue(
                            loc_val,
                            f"{chunk_path} missing non-empty {loc_field} for {en_label!r}",
                        )
                        self.assertNotEqual(
                            loc_val,
                            en_label,
                            f"{chunk_path} {loc_field} was not localized from {en_label!r}",
                        )
        self.assertGreaterEqual(ab_tables, 1785)

        tt_chunks = sorted(packs_root.glob("*/this_and_that/c*.json"))
        self.assertGreater(len(tt_chunks), 0, "Expected This & That league pack chunks")
        tt_puzzles = 0
        for chunk_path in tt_chunks:
            chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
            for puzzle in chunk.get("puzzles", []):
                tt_puzzles += 1
                data = puzzle.get("data", {})
                for pt_field, en_field in (
                    ("statement_a_pt", "statement_a"),
                    ("statement_b_pt", "statement_b"),
                ):
                    pt_val = str(data.get(pt_field, "")).strip()
                    en_val = str(data.get(en_field, "")).strip()
                    self.assertTrue(pt_val, f"{chunk_path} missing non-empty {pt_field}")
                    self.assertNotEqual(
                        pt_val,
                        en_val,
                        f"{chunk_path} {pt_field} was not localized from {en_field}: {en_val!r}",
                    )
        self.assertGreaterEqual(tt_puzzles, 517)

        ab_min_js = (REPO_ROOT / "games" / "engines" / "anyone_but.min.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("label_es", ab_min_js)
        self.assertIn("label_pt", ab_min_js)

    def test_pt_league_mode_pages_have_localized_tables_pt_og_images_and_4_level_breadcrumbs(self):
        """All 95 /pt/ligas/*/*/index.html pages must have 0 English table leaks, -pt.png schema images, and 4-level breadcrumbs."""
        import html as html_lib
        import xml.etree.ElementTree as ET

        from scripts.league_mode_expansion_data import detect_pt_table_english_leaks
        from scripts.league_mode_pt_content import PT_LEAGUE_META

        # 1. Verify every PT_LEAGUE_META hub_pt resolves on disk and in sitemap-core.xml
        sitemap_tree = ET.parse(REPO_ROOT / "sitemap-core.xml")
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        sitemap_locs = {el.text.strip() for el in sitemap_tree.findall("sm:url/sm:loc", ns)}
        for slug, meta in PT_LEAGUE_META.items():
            hub_pt = meta["hub_pt"]
            self.assertNotEqual(
                hub_pt, "/pt/ligas/", f"PT_LEAGUE_META[{slug!r}]['hub_pt'] must point to league hub"
            )
            hub_file = REPO_ROOT / hub_pt.lstrip("/") / "index.html"
            self.assertTrue(hub_file.is_file(), f"Missing PT hub on disk: {hub_file}")
            self.assertIn(
                f"https://playmaker.best{hub_pt}",
                sitemap_locs,
                f"PT hub {hub_pt} missing from sitemap-core.xml",
            )

        # 2. Audit all 95 generated PT-BR League x Mode HTML pages
        pt_pages = sorted((REPO_ROOT / "pt" / "ligas").glob("*/*/index.html"))
        self.assertEqual(
            len(pt_pages), 109, f"Expected 109 PT League x Mode pages, got {len(pt_pages)}"
        )

        table_leaks: list[tuple[str, list[str]]] = []
        schema_errors: list[str] = []

        for page in pt_pages:
            rel = str(page.relative_to(REPO_ROOT))
            raw = page.read_text(encoding="utf-8")

            m_tbl = re.search(
                r'<table aria-labelledby="transfermarkt-records-heading"[\s\S]*?</table>',
                raw,
            )
            self.assertIsNotNone(m_tbl, f"Missing verified record table in {rel}")
            assert m_tbl is not None
            tbl_html = m_tbl.group(0)
            headers = [
                html_lib.unescape(re.sub(r"<[^>]+>", "", th).strip())
                for th in re.findall(r"<th[^>]*>([\s\S]*?)</th>", tbl_html)
            ]
            tbody_m = re.search(r"<tbody[^>]*>([\s\S]*?)</tbody>", tbl_html)
            self.assertIsNotNone(tbody_m, f"Missing tbody in record table for {rel}")
            assert tbody_m is not None
            rows = [
                [
                    html_lib.unescape(re.sub(r"<[^>]+>", "", td).strip())
                    for td in re.findall(r"<td[^>]*>([\s\S]*?)</td>", tr)
                ]
                for tr in re.findall(r"<tr[^>]*>([\s\S]*?)</tr>", tbody_m.group(1))
            ]
            leaks = detect_pt_table_english_leaks(headers, rows)
            if leaks:
                table_leaks.append((rel, leaks[:5]))

            ld_m = JSONLD_SCRIPT_RE.search(raw)
            self.assertIsNotNone(ld_m, f"Missing JSON-LD in {rel}")
            assert ld_m is not None
            graph = json.loads(ld_m.group(1)).get("@graph", [])
            vg = next((n for n in graph if n.get("@type") == "VideoGame"), None)
            bc = next((n for n in graph if n.get("@type") == "BreadcrumbList"), None)
            if not vg or not str(vg.get("image", "")).endswith("-pt.png"):
                schema_errors.append(
                    f"{rel}: expected VideoGame.image ending in -pt.png, got {vg.get('image') if vg else None!r}"
                )
            items = (bc or {}).get("itemListElement", [])
            if len(items) != 4:
                schema_errors.append(f"{rel}: expected 4-level BreadcrumbList, got {len(items)}")
            else:
                hub_url = str(items[2].get("item", ""))
                hub_disk = REPO_ROOT / hub_url.replace("https://playmaker.best/", "") / "index.html"
                if (
                    items[0].get("name") != "Início"
                    or items[1].get("name") != "Ligas"
                    or hub_url not in sitemap_locs
                    or not hub_disk.is_file()
                ):
                    schema_errors.append(f"{rel}: invalid PT breadcrumb hierarchy {items}")

        self.assertEqual(table_leaks, [], f"English table leaks in PT pages: {table_leaks[:5]}")
        self.assertEqual(schema_errors, [], f"PT JSON-LD schema errors: {schema_errors[:5]}")


if __name__ == "__main__":
    unittest.main()
