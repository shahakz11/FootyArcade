"""Regression tests for CONMEBOL league-mode pages, CONMEBOL hubs, and PT homepage GEO parity."""

from __future__ import annotations

import html as html_lib
import json
import os
import re
import shutil
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from scripts import build_geo_surfaces, build_league_mode_pages

REPO_ROOT = Path(__file__).resolve().parent.parent
SITE_URL = "https://playmaker.best"

CONMEBOL_LEAGUES = ("brasileirao", "copa-libertadores")
CONMEBOL_MODES = (
    "anyone_but",
    "club_connect",
    "more_or_less",
    "player_chain",
    "teammates",
    "top_transfers",
    "transfer_destination",
)


def _strip_html(fragment: str) -> str:
    text = re.sub(r"<script\b[^>]*>.*?</script>", " ", fragment, flags=re.S | re.I)
    text = re.sub(r"<style\b[^>]*>.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html_lib.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def _extract_jsonld_nodes(html_text: str) -> list[dict]:
    nodes: list[dict] = []
    for raw in re.findall(
        r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>',
        html_text,
        flags=re.S | re.I,
    ):
        payload = json.loads(raw)
        if isinstance(payload, dict) and isinstance(payload.get("@graph"), list):
            nodes.extend(n for n in payload["@graph"] if isinstance(n, dict))
        elif isinstance(payload, dict):
            nodes.append(payload)
        elif isinstance(payload, list):
            nodes.extend(n for n in payload if isinstance(n, dict))
    return nodes


class TestConmebolLeaguePagesAndPtGeoParity(unittest.TestCase):
    """End-to-end checks for the 42 CONMEBOL league-mode pages, 6 hubs, and pt/index.html GEO parity."""

    def test_42_conmebol_league_mode_pages_exist_canonical_hreflang_and_sitemap(self):
        conmebol_entries = [
            entry
            for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS
            if entry["league_slug"] in CONMEBOL_LEAGUES
        ]
        self.assertEqual(
            len(conmebol_entries),
            14,
            f"Expected 14 CONMEBOL league x mode pairs (42 pages), got {len(conmebol_entries)}",
        )
        for lg in CONMEBOL_LEAGUES:
            modes = tuple(sorted(e["game_id"] for e in conmebol_entries if e["league_slug"] == lg))
            self.assertEqual(modes, CONMEBOL_MODES, f"Unexpected modes for {lg}: {modes}")

        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        core_tree = ET.parse(REPO_ROOT / "sitemap-core.xml")
        core_locs = {
            node.findtext("sm:loc", namespaces=ns)
            for node in core_tree.getroot().findall("sm:url", ns)
        }

        for entry in conmebol_entries:
            en_rel = f"{entry['en_path'].strip('/')}/index.html"
            es_rel = f"{entry['es_path'].strip('/')}/index.html"
            pt_rel = f"{entry['pt_path'].strip('/')}/index.html"
            en_url = f"{SITE_URL}{entry['en_path']}"
            es_url = f"{SITE_URL}{entry['es_path']}"
            pt_url = f"{SITE_URL}{entry['pt_path']}"
            expected_alts = {
                "en": en_url,
                "es": es_url,
                "pt-BR": pt_url,
                "x-default": en_url,
            }

            for lang_code, rel_path, expected_canonical in (
                ("en", en_rel, en_url),
                ("es", es_rel, es_url),
                ("pt", pt_rel, pt_url),
            ):
                page_path = REPO_ROOT / rel_path
                self.assertTrue(page_path.is_file(), f"Missing generated page: {rel_path}")
                self.assertIn(
                    expected_canonical,
                    core_locs,
                    f"CONMEBOL page missing from sitemap-core.xml: {expected_canonical}",
                )
                content = page_path.read_text(encoding="utf-8")

                canon_m = re.search(
                    r'<link\s+rel="canonical"\s+href="([^"]+)"', content, flags=re.I
                )
                self.assertIsNotNone(canon_m, f"Missing canonical in {rel_path}")
                self.assertEqual(canon_m.group(1), expected_canonical)

                alt_map = dict(
                    re.findall(
                        r'<link\s+rel="alternate"\s+hreflang="([^"]+)"\s+href="([^"]+)"',
                        content,
                        flags=re.I,
                    )
                )
                for hreflang, target_url in expected_alts.items():
                    self.assertEqual(
                        alt_map.get(hreflang),
                        target_url,
                        f"Missing or mismatched hreflang={hreflang} in {rel_path}",
                    )

                self.assertIn("<table", content, f"Missing record table in {rel_path}")
                nodes = _extract_jsonld_nodes(content)
                faq_nodes = [n for n in nodes if n.get("@type") == "FAQPage"]
                self.assertTrue(faq_nodes, f"Missing FAQPage JSON-LD in {rel_path}")
                self.assertGreaterEqual(
                    len(faq_nodes[0].get("mainEntity", [])),
                    3,
                    f"Too few FAQPage items in {rel_path}",
                )

    def test_6_conmebol_hubs_article_word_counts_and_zero_query_links(self):
        hub_paths = [
            "leagues/brasileirao/index.html",
            "leagues/copa-libertadores/index.html",
            "es/ligas/brasileirao/index.html",
            "es/ligas/copa-libertadores/index.html",
            "pt/ligas/brasileirao/index.html",
            "pt/ligas/copa-libertadores/index.html",
        ]
        for rel in hub_paths:
            path = REPO_ROOT / rel
            self.assertTrue(path.is_file(), f"Missing CONMEBOL hub: {rel}")
            content = path.read_text(encoding="utf-8")

            # All promoted CONMEBOL modes must link to canonical league-mode URLs, never ?league=
            for promoted_mode in CONMEBOL_MODES:
                self.assertNotIn(
                    f"{promoted_mode}.html?league=",
                    content,
                    f"CONMEBOL hub {rel} must link promoted mode {promoted_mode} to its canonical URL, not ?league=",
                )
            allowed_unpromoted_modes = {"passport_fc", "this_and_that", "played_with"}
            for query_match in re.findall(r"([a-z0-9_]+)\.html\?league=", content):
                self.assertIn(
                    query_match,
                    allowed_unpromoted_modes,
                    f"CONMEBOL hub {rel} has unexpected ?league= link for {query_match}",
                )

            articles = re.findall(r"<article\b[^>]*>.*?</article>", content, flags=re.S | re.I)
            self.assertGreaterEqual(len(articles), 5, f"Expected >=5 articles in {rel}")
            for idx, art in enumerate(articles, 1):
                wc = len(_strip_html(art).split())
                self.assertGreaterEqual(
                    wc,
                    150,
                    f"{rel} article #{idx} has {wc} words (expected 150-220)",
                )
                self.assertLessEqual(
                    wc,
                    220,
                    f"{rel} article #{idx} has {wc} words (expected 150-220)",
                )

            main_m = re.search(r"<main\b[^>]*>(.*?)</main>", content, flags=re.S | re.I)
            self.assertIsNotNone(main_m, f"Missing <main> in {rel}")
            total_wc = len(_strip_html(main_m.group(1)).split())
            self.assertGreaterEqual(total_wc, 600, f"{rel} total main word count {total_wc} < 600")

    def test_pt_homepage_geo_markers_faqs_table_and_idempotency(self):
        pt_home = REPO_ROOT / "pt" / "index.html"
        content = pt_home.read_text(encoding="utf-8")

        for marker in (
            "GEO:HOME_JSONLD_START",
            "GEO:HOME_JSONLD_END",
            "GEO:HOME_NOSCRIPT_START",
            "GEO:HOME_NOSCRIPT_END",
            "GEO:HOME_TABLE_START",
            "GEO:HOME_TABLE_END",
            "GEO:HOME_FAQ_START",
            "GEO:HOME_FAQ_END",
            "GEO:HOME_FOOTER_LINKS_START",
            "GEO:HOME_FOOTER_LINKS_END",
        ):
            self.assertIn(
                f"<!-- {marker} -->", content, f"Missing marker {marker} in pt/index.html"
            )

        # 13-mode comparison table inside GEO:HOME_TABLE
        table_m = re.search(
            r"<!-- GEO:HOME_TABLE_START -->(.*?)<!-- GEO:HOME_TABLE_END -->",
            content,
            flags=re.S,
        )
        self.assertIsNotNone(table_m)
        tbody_m = re.search(r"<tbody\b[^>]*>(.*?)</tbody>", table_m.group(1), flags=re.S | re.I)
        self.assertIsNotNone(tbody_m, "Missing comparison table <tbody> in pt/index.html")
        rows = re.findall(r"<tr\b[^>]*>", tbody_m.group(1), flags=re.I)
        self.assertEqual(
            len(rows), 14, f"Expected 14 game mode rows in PT comparison table, got {len(rows)}"
        )

        # 10+ PT-BR FAQ items with 1:1 HTML <-> JSON-LD parity
        faq_m = re.search(
            r"<!-- GEO:HOME_FAQ_START -->(.*?)<!-- GEO:HOME_FAQ_END -->",
            content,
            flags=re.S,
        )
        self.assertIsNotNone(faq_m)
        html_questions = [
            _strip_html(q)
            for q in re.findall(
                r"<summary\b[^>]*>(.*?)</summary>", faq_m.group(1), flags=re.S | re.I
            )
        ]
        # Strip trailing expand_more material icon token if present
        html_questions = [re.sub(r"\s*expand_more$", "", q).strip() for q in html_questions]

        nodes = _extract_jsonld_nodes(content)
        faq_nodes = [n for n in nodes if n.get("@type") == "FAQPage"]
        self.assertEqual(
            len(faq_nodes), 1, "Expected exactly 1 FAQPage JSON-LD node in pt/index.html"
        )
        jsonld_questions = [item["name"] for item in faq_nodes[0].get("mainEntity", [])]

        self.assertGreaterEqual(len(html_questions), 10, "Expected 10+ PT-BR FAQ items")
        self.assertEqual(
            html_questions,
            jsonld_questions,
            "pt/index.html HTML FAQ questions must match FAQPage JSON-LD 1:1",
        )

        # Deterministic idempotency: syncing pt/index.html in an isolated temp copy with its
        # committed dateModified produces zero diff, and repeated syncs with a fixed build_date
        # are byte-identical (without mutating tracked repo files or failing on UTC day rollover).
        date_modified_values = [
            n["dateModified"] for n in nodes if isinstance(n.get("dateModified"), str)
        ]
        self.assertTrue(date_modified_values, "pt/index.html JSON-LD missing dateModified")
        committed_date = date_modified_values[0]
        games = build_geo_surfaces.load_games_registry(os.path.join(str(REPO_ROOT), "games.json"))
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_pt_home = Path(tmpdir) / "index.html"
            shutil.copy2(pt_home, tmp_pt_home)
            build_geo_surfaces.sync_homepage(
                games, str(tmp_pt_home), lang="pt", build_date=committed_date
            )
            after_same_date = tmp_pt_home.read_text(encoding="utf-8")
            self.assertEqual(
                content,
                after_same_date,
                "pt/index.html must have zero diff when synced with its committed dateModified",
            )
            build_geo_surfaces.sync_homepage(
                games, str(tmp_pt_home), lang="pt", build_date="2027-01-15"
            )
            first_fixed = tmp_pt_home.read_text(encoding="utf-8")
            build_geo_surfaces.sync_homepage(
                games, str(tmp_pt_home), lang="pt", build_date="2027-01-15"
            )
            second_fixed = tmp_pt_home.read_text(encoding="utf-8")
            self.assertEqual(
                first_fixed,
                second_fixed,
                "pt/index.html must have zero diff on a second GEO build",
            )


if __name__ == "__main__":
    unittest.main()
