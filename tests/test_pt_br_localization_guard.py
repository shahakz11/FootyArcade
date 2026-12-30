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
        self.assertEqual(len(pt_games), 96)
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
            self.assertEqual(len(pages), 96)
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
        self.assertEqual(len(tat_pages), 8)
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
            self.assertEqual(len(pages), 8, f"Expected 8 PT pages for {mode}")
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
        self.assertEqual(checked, 24)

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


if __name__ == "__main__":
    unittest.main()
