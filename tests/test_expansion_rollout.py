"""Regression tests for the phased EN/ES pack, entity, modifier, and quiz expansion."""

import json
import re
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import (
    build_entity_hubs,
    build_league_mode_pages,
    build_league_quizzes,
    build_play_modifier_hubs,
    league_mode_expansion_data,
)

SITE_ORIGIN = "https://playmaker.best"


def _extract_jsonld_nodes(html_text: str) -> list[dict]:
    nodes = []
    for m in re.finditer(
        r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', html_text, flags=re.S
    ):
        data = json.loads(m.group(1))
        if isinstance(data, dict) and "@graph" in data:
            nodes.extend(n for n in data["@graph"] if isinstance(n, dict))
        elif isinstance(data, dict):
            nodes.append(data)
    return nodes


class TestExpansionRollout(unittest.TestCase):
    def test_automated_build_gate_enforces_wave1_wave2_quality_rules(self):
        """validate_league_mode_quality_gate must pass valid Wave 1/2 pages and reject thin ones."""
        valid_rows = [(f"Player {i}", "Club", "2024", "€50M") for i in range(10)]
        valid_faqs = [(f"Question {i}?", f"Detailed answer {i} with stats.") for i in range(4)]
        valid_tactics = " ".join(["tactical"] * 40)

        # Valid Wave 1 pack passes (returns empty error list)
        self.assertEqual(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=30,
                table_rows=valid_rows,
                tactics_en=valid_tactics,
                tactics_es=valid_tactics,
                faqs_en=valid_faqs,
                faqs_es=valid_faqs,
            ),
            [],
        )

        # Reject < 30 puzzles for Wave 1/2
        self.assertTrue(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=29,
                table_rows=valid_rows,
                tactics_en=valid_tactics,
                tactics_es=valid_tactics,
                faqs_en=valid_faqs,
                faqs_es=valid_faqs,
            )
        )

        # Reject < 7 table rows
        self.assertTrue(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="passport_fc",
                pack_total=40,
                table_rows=valid_rows[:6],
                tactics_en=valid_tactics,
                tactics_es=valid_tactics,
                faqs_en=valid_faqs,
                faqs_es=valid_faqs,
            )
        )

        # Reject < 4 FAQs
        self.assertTrue(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="la-liga",
                game_id="anyone_but",
                pack_total=40,
                table_rows=valid_rows,
                tactics_en=valid_tactics,
                tactics_es=valid_tactics,
                faqs_en=valid_faqs,
                faqs_es=valid_faqs[:3],
            )
        )

    def test_all_83_league_mode_pairs_and_spanish_world_cup_alignment(self):
        """All 83 EN/ES league packs exist, 0 /es/ligas/world-cup/ URLs remain, and 10 301 redirects are configured."""
        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 83)
        self.assertFalse(
            (REPO_ROOT / "es" / "ligas" / "world-cup").exists(),
            "Legacy es/ligas/world-cup directory must be removed",
        )

        sitemap_core_text = (REPO_ROOT / "sitemap-core.xml").read_text(encoding="utf-8")
        sitemap_archive_text = (REPO_ROOT / "sitemap-archive.xml").read_text(encoding="utf-8")
        llms_text = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        self.assertNotIn("/es/ligas/world-cup/", sitemap_core_text)
        self.assertNotIn("/es/ligas/world-cup/", sitemap_archive_text)
        self.assertNotIn("/es/ligas/world-cup/", llms_text)

        tree = ET.fromstring(sitemap_core_text)
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        locs = {el.text.strip() for el in tree.findall("sm:url/sm:loc", ns)}
        wc_es_urls = [u for u in locs if "/es/ligas/mundial/" in u]
        # 1 World Cup hub + 11 Spanish World Cup mode pages = 12 URLs
        self.assertEqual(
            len(wc_es_urls), 12, f"Expected 12 /es/ligas/mundial/ URLs, got {wc_es_urls}"
        )

        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        redirects = {
            r["source"]: (r["destination"], r["type"])
            for r in fb.get("hosting", {}).get("redirects", [])
            if "source" in r
        }
        for mode_es in (
            "top-fichajes",
            "maximos-goleadores",
            "once-inicial",
            "esto-y-aquello",
            "cadena-de-jugadores",
        ):
            for suffix in ("", "/"):
                src = f"/es/ligas/world-cup/{mode_es}{suffix}"
                self.assertIn(src, redirects, f"Missing 301 redirect for {src}")
                self.assertEqual(
                    redirects[src],
                    (f"/es/ligas/mundial/{mode_es}/", 301),
                )

    def test_32_entity_hubs_and_4_parent_directory_indexes(self):
        """16 clubs + 16 nations + 4 parent indexes exist with required JSON-LD and parent links."""
        self.assertEqual(len(build_entity_hubs.CLUB_HUB_CONFIGS), 16)
        self.assertEqual(len(build_entity_hubs.NATION_HUB_CONFIGS), 16)
        self.assertEqual(len(build_entity_hubs.ENTITY_DIRECTORY_ROUTES), 2)

        for en_path, es_path in build_entity_hubs.ENTITY_DIRECTORY_ROUTES:
            for p in (en_path, es_path):
                fpath = REPO_ROOT / p.lstrip("/") / "index.html"
                self.assertTrue(fpath.is_file(), f"Missing directory index: {fpath}")
                html = fpath.read_text(encoding="utf-8")
                types = {n.get("@type") for n in _extract_jsonld_nodes(html)}
                self.assertTrue(
                    {"CollectionPage", "ItemList", "BreadcrumbList"}.issubset(types),
                    f"{p} missing JSON-LD types; got {types}",
                )

        # Every entity hub must link back to its parent directory
        for en_path, es_path in build_entity_hubs.ENTITY_HUB_ROUTES:
            en_parent = "/clubs/" if en_path.startswith("/clubs/") else "/nations/"
            es_parent = "/es/clubes/" if es_path.startswith("/es/clubes/") else "/es/selecciones/"
            for p, parent in ((en_path, en_parent), (es_path, es_parent)):
                fpath = REPO_ROOT / p.lstrip("/") / "index.html"
                self.assertTrue(fpath.is_file(), f"Missing entity hub: {fpath}")
                html = fpath.read_text(encoding="utf-8")
                self.assertIn(f'href="{parent}"', html, f"{p} missing parent link to {parent}")

    def test_6_playable_modifier_hubs_and_crosslinks(self):
        """All 6 EN/ES playable modifier hubs exist with instant launchers and cross-links."""
        self.assertEqual(len(build_play_modifier_hubs.PLAY_MODIFIER_ROUTES), 3)
        for en_path, es_path in build_play_modifier_hubs.PLAY_MODIFIER_ROUTES:
            for p in (en_path, es_path):
                fpath = REPO_ROOT / p.lstrip("/") / "index.html"
                self.assertTrue(fpath.is_file(), f"Missing modifier hub: {fpath}")
                html = fpath.read_text(encoding="utf-8")
                types = {n.get("@type") for n in _extract_jsonld_nodes(html)}
                self.assertTrue(
                    {"CollectionPage", "ItemList", "BreadcrumbList", "FAQPage"}.issubset(types),
                    f"{p} missing JSON-LD types; got {types}",
                )

        # 2-player guides and homepages cross-link to modifier hubs
        en_2p = (REPO_ROOT / "guides" / "2-player-football-trivia" / "index.html").read_text(
            encoding="utf-8"
        )
        es_2p = (REPO_ROOT / "es" / "guias" / "trivia-futbol-2-jugadores" / "index.html").read_text(
            encoding="utf-8"
        )
        en_home = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        es_home = (REPO_ROOT / "es" / "index.html").read_text(encoding="utf-8")
        for href in ("/play/pass-and-play/", "/play/online-challenge/", "/play/practice/"):
            self.assertIn(f'href="{href}"', en_2p)
            self.assertIn(f'href="{href}"', en_home)
        for href in ("/es/jugar/pasa-y-juega/", "/es/jugar/reto-online/", "/es/jugar/practica/"):
            self.assertIn(f'href="{href}"', es_2p)
            self.assertIn(f'href="{href}"', es_home)

    def test_15_question_interactive_league_quizzes_and_schema(self):
        """All 7 EN + 7 ES league hubs embed a 15-question interactive quiz, crawlable <details>, and Quiz JSON-LD."""
        self.assertTrue(
            (REPO_ROOT / "games" / "league-quiz.js").is_file(),
            "External CSP-clean games/league-quiz.js must exist",
        )
        for slug, es_slug in (
            ("premier-league", "premier-league"),
            ("la-liga", "la-liga"),
            ("champions-league", "champions-league"),
            ("world-cup", "mundial"),
            ("serie-a", "serie-a"),
            ("bundesliga", "bundesliga"),
            ("ligue-1", "ligue-1"),
        ):
            for lang, rel in (
                ("en", f"leagues/{slug}/index.html"),
                ("es", f"es/ligas/{es_slug}/index.html"),
            ):
                html = (REPO_ROOT / rel).read_text(encoding="utf-8")
                self.assertIn('id="fa-league-quiz-data"', html, f"{rel} missing quiz JSON payload")
                self.assertIn("games/league-quiz.js", html, f"{rel} missing league-quiz.js script")
                m = re.search(
                    r'<script[^>]+id="fa-league-quiz-data"[^>]*>(.*?)</script>', html, flags=re.S
                )
                self.assertIsNotNone(m, f"{rel} missing quiz data script")
                payload = json.loads(m.group(1))
                self.assertEqual(
                    len(payload.get("questions", [])),
                    15,
                    f"{rel} quiz must have exactly 15 questions",
                )
                nodes = _extract_jsonld_nodes(html)
                quiz_nodes = [n for n in nodes if n.get("@type") == "Quiz"]
                self.assertEqual(len(quiz_nodes), 1, f"{rel} must emit 1 Quiz JSON-LD node")
                self.assertEqual(
                    len(quiz_nodes[0].get("hasPart", [])),
                    15,
                    f"{rel} Quiz JSON-LD must list 15 Question parts",
                )
                # Static crawlable <details> fallback present
                self.assertIn('id="fa-league-quiz-heading"', html)
                self.assertIn('data-quiz-crawlable="true"', html)
                # Accessible live status region (mounted without display:none) & programmatic focus targets
                fb_match = re.search(r"<div\b[^>]*\bdata-quiz-feedback\b[^>]*>", html)
                self.assertIsNotNone(fb_match, f"{rel} missing [data-quiz-feedback]")
                fb_tag = fb_match.group(0)
                self.assertIn('role="status"', fb_tag, f"{rel} feedback missing role=status")
                self.assertIn(
                    'aria-live="polite"', fb_tag, f"{rel} feedback missing aria-live=polite"
                )
                self.assertIn(
                    'aria-atomic="true"', fb_tag, f"{rel} feedback missing aria-atomic=true"
                )
                self.assertNotIn(
                    "hidden", fb_tag, f"{rel} feedback live region must not use hidden"
                )
                prompt_match = re.search(r"<h3\b[^>]*\bdata-quiz-prompt\b[^>]*>", html)
                self.assertIsNotNone(prompt_match, f"{rel} missing [data-quiz-prompt]")
                self.assertIn(
                    'tabindex="-1"', prompt_match.group(0), f"{rel} prompt missing tabindex=-1"
                )
                sum_match = re.search(r"<h3\b[^>]*\bdata-quiz-summary-heading\b[^>]*>", html)
                self.assertIsNotNone(sum_match, f"{rel} missing [data-quiz-summary-heading]")
                self.assertIn(
                    'tabindex="-1"',
                    sum_match.group(0),
                    f"{rel} summary heading missing tabindex=-1",
                )
                self.assertTrue(callable(build_league_quizzes.build_competition_quiz_questions))


if __name__ == "__main__":
    unittest.main()
