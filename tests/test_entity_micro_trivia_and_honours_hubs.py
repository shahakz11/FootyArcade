"""Tests for entity micro-trivia widget payloads, honours hubs, and bilingual honours directory."""

from __future__ import annotations

import json
import re
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts import build_entity_hubs

NEW_HONOURS_ROUTES = (
    "/awards/",
    "/es/premios/",
    "/awards/champions-league-winners/",
    "/es/premios/ganadores-champions-league/",
    "/awards/world-cup-winners/",
    "/es/premios/ganadores-mundial/",
)

NEW_HONOURS_OG_CARDS = (
    "assets/og/hub-awards-en.png",
    "assets/og/hub-awards-es.png",
    "assets/og/award-champions-league-winners-en.png",
    "assets/og/award-champions-league-winners-es.png",
    "assets/og/award-world-cup-winners-en.png",
    "assets/og/award-world-cup-winners-es.png",
)


def _extract_jsonld_nodes(html_text: str) -> list[dict]:
    nodes: list[dict] = []
    for match in re.finditer(
        r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', html_text, flags=re.S
    ):
        data = json.loads(match.group(1))
        if isinstance(data, dict) and "@graph" in data:
            nodes.extend(n for n in data["@graph"] if isinstance(n, dict))
        elif isinstance(data, dict):
            nodes.append(data)
    return nodes


def _extract_micro_trivia_payload(html_text: str) -> tuple[dict, int]:
    match = re.search(
        r'<script[^>]+id="fa-entity-micro-trivia-data"[^>]*>(.*?)</script>',
        html_text,
        flags=re.S,
    )
    if not match:
        raise AssertionError("Missing #fa-entity-micro-trivia-data script payload")
    raw = match.group(1).strip()
    return json.loads(raw), len(raw.encode("utf-8"))


class TestEntityMicroTriviaAndHonoursHubs(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.datasets = build_entity_hubs.load_entity_datasets(str(REPO_ROOT))

    def test_deterministic_micro_trivia_payload_and_size_budget(self) -> None:
        """build_entity_micro_trivia_payload is deterministic and stays strictly under 15 KB."""
        cfg = build_entity_hubs.CLUB_HUB_CONFIGS[0]
        rec = build_entity_hubs.compute_club_records(cfg, self.datasets)
        candidates = [
            {"name": row["name"], "hint": row.get("position", ""), "aliases": []}
            for row in rec["legends"][:20]
        ]
        p1 = build_entity_hubs.build_entity_micro_trivia_payload(
            entity_type="club",
            entity_slug=cfg["slug"],
            entity_name=cfg["name_en"],
            lang="en",
            candidates=candidates,
            cta_href="/top_transfers.html",
            cta_label="Play Top Transfers",
            secondary_cta_href="/clubs/",
            secondary_cta_label="All Clubs",
        )
        p2 = build_entity_hubs.build_entity_micro_trivia_payload(
            entity_type="club",
            entity_slug=cfg["slug"],
            entity_name=cfg["name_en"],
            lang="en",
            candidates=candidates,
            cta_href="/top_transfers.html",
            cta_label="Play Top Transfers",
            secondary_cta_href="/clubs/",
            secondary_cta_label="All Clubs",
        )
        self.assertEqual(p1, p2)
        self.assertEqual(p1["targetCount"], 5)
        self.assertGreaterEqual(len(p1["answers"]), 5)
        raw_bytes = len(json.dumps(p1, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        self.assertLess(raw_bytes, build_entity_hubs.MICRO_TRIVIA_MAX_PAYLOAD_BYTES)

    def test_all_entity_detail_hubs_have_above_fold_micro_trivia_and_quiz_jsonld(self) -> None:
        """Every club, nation, and award detail hub embeds <15KB micro-trivia JSON, script, and Quiz JSON-LD."""
        detail_routes: list[str] = []
        for en_path, es_path in build_entity_hubs.ENTITY_HUB_ROUTES:
            if en_path.startswith(("/clubs/", "/nations/", "/awards/")):
                detail_routes.extend([en_path, es_path])

        # 40 clubs * 2 + 16 nations * 2 + 3 awards * 2 = 118 bilingual detail hubs
        self.assertEqual(len(detail_routes), 118)

        for route in detail_routes:
            fpath = REPO_ROOT / route.lstrip("/") / "index.html"
            self.assertTrue(fpath.is_file(), f"Missing detail hub HTML: {fpath}")
            html = fpath.read_text(encoding="utf-8")

            payload, byte_size = _extract_micro_trivia_payload(html)
            self.assertLess(
                byte_size,
                build_entity_hubs.MICRO_TRIVIA_MAX_PAYLOAD_BYTES,
                f"{route} micro-trivia payload exceeded 15 KB ({byte_size} bytes)",
            )
            self.assertEqual(payload.get("targetCount"), 5, f"{route} targetCount must be 5")
            self.assertGreaterEqual(
                len(payload.get("answers", [])),
                5,
                f"{route} must have at least 5 verified players in payload",
            )
            self.assertIn("games/entity-micro-trivia.js", html, f"{route} missing widget script")

            # Micro-trivia section must appear before the KPI stats section (above the fold)
            widget_pos = html.find('id="fa-entity-micro-trivia"')
            kpi_pos = html.find('class="grid grid-cols-2 sm:grid-cols-4')
            self.assertGreater(widget_pos, 0, f"{route} missing #fa-entity-micro-trivia section")
            if kpi_pos != -1:
                self.assertLess(
                    widget_pos,
                    kpi_pos,
                    f"{route} micro-trivia must appear above KPI cards",
                )

            types = {n.get("@type") for n in _extract_jsonld_nodes(html)}
            self.assertTrue(
                {"CollectionPage", "Dataset", "BreadcrumbList", "FAQPage", "Quiz"}.issubset(types),
                f"{route} missing required JSON-LD types; got {types}",
            )

    def test_honours_registry_counts_and_quality_gates(self) -> None:
        """UCL Winners (>=400) and World Cup Winners (>=180) meet verified data gates."""
        ucl_entries = self.datasets.get("ucl_winner_honour", {}).get("entries", [])
        wc_entries = self.datasets.get("world_cup_winner_honour", {}).get("entries", [])
        self.assertGreaterEqual(len(ucl_entries), build_entity_hubs.UCL_WINNERS_MIN_LEGENDS)
        self.assertGreaterEqual(len(wc_entries), build_entity_hubs.WORLD_CUP_WINNERS_MIN_LEGENDS)
        self.assertEqual(len(ucl_entries), 521)
        self.assertEqual(len(wc_entries), 206)

    def test_six_new_honours_routes_indexed_across_sitemap_llms_and_og(self) -> None:
        """All 6 new honours routes are registered in entity routes, sitemap-core, llms, and OG cards."""
        all_entity_routes = {
            route for pair in build_entity_hubs.get_entity_routes() for route in pair
        }
        for route in NEW_HONOURS_ROUTES:
            self.assertIn(route, all_entity_routes, f"{route} missing from get_entity_routes()")
            fpath = REPO_ROOT / route.lstrip("/") / "index.html"
            self.assertTrue(fpath.is_file(), f"Missing generated HTML: {fpath}")
            html = fpath.read_text(encoding="utf-8")
            self.assertIn(f'<link rel="canonical" href="https://playmaker.best{route}"', html)
            self.assertIn('hreflang="en"', html)
            self.assertIn('hreflang="es"', html)
            self.assertIn('hreflang="x-default"', html)

        # Ballon d'Or breadcrumbs now point to /awards/ and /es/premios/
        bdo_en = (REPO_ROOT / "awards" / "ballon-dor" / "index.html").read_text(encoding="utf-8")
        bdo_es = (REPO_ROOT / "es" / "premios" / "balon-de-oro" / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn('href="/awards/"', bdo_en)
        self.assertIn('href="/es/premios/"', bdo_es)

        # Sitemap-core contains all 6 new honours routes
        tree = ET.parse(REPO_ROOT / "sitemap-core.xml")
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        locs = {el.text.strip() for el in tree.findall("sm:url/sm:loc", ns)}
        for route in NEW_HONOURS_ROUTES:
            self.assertIn(
                f"https://playmaker.best{route}",
                locs,
                f"{route} missing from sitemap-core.xml",
            )

        # llms.txt & llms-full.txt mention all 6 new honours routes and llms.txt <= 10 KB
        llms_txt = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        llms_full = (REPO_ROOT / "llms-full.txt").read_text(encoding="utf-8")
        self.assertLessEqual(len(llms_txt.encode("utf-8")), 10240)
        for route in NEW_HONOURS_ROUTES:
            self.assertIn(f"https://playmaker.best{route}", llms_txt)
            self.assertIn(f"https://playmaker.best{route}", llms_full)

        # OG cards exist and are < 150 KB
        for rel_og in NEW_HONOURS_OG_CARDS:
            og_path = REPO_ROOT / rel_og
            self.assertTrue(og_path.is_file(), f"Missing OG image: {rel_og}")
            self.assertLess(og_path.stat().st_size, 150 * 1024, f"OG image too large: {rel_og}")

    def test_ballon_dor_hub_accuracy_clubs_and_copy(self) -> None:
        """Ballon d'Or EN/ES hubs keep Rodri as a 2026 World Cup & Triple Crown winner, populate active clubs, and omit jargon."""
        wc_honour = self.datasets.get("world_cup_winner_honour", {})
        wc_pids = {str(e.get("player_id")) for e in wc_honour.get("entries", [])}
        self.assertIn("357565", wc_pids, "Rodri must be listed as a verified World Cup winner")
        self.assertIn("Rodri", wc_honour.get("players", []))
        self.assertEqual(wc_honour.get("total_resolved"), len(wc_honour.get("entries", [])))
        self.assertEqual(wc_honour.get("total_resolved"), 206)

        bdo_en = (REPO_ROOT / "awards" / "ballon-dor" / "index.html").read_text(encoding="utf-8")
        bdo_es = (REPO_ROOT / "es" / "premios" / "balon-de-oro" / "index.html").read_text(
            encoding="utf-8"
        )

        # No internal filenames or Wikidata QID jargon in either hub
        for label, html in (("EN", bdo_en), ("ES", bdo_es)):
            self.assertNotIn("honours_registry.json", html, f"{label} Ballon d'Or leaked filename")
            self.assertNotIn("Wikidata QIDs", html, f"{label} Ballon d'Or leaked QID jargon")
            # Active winners Rodri & Ousmane Dembélé must show verified clubs
            self.assertIn("Manchester City, Villarreal, Atletico Madrid", html)
            self.assertIn("Barcelona, Paris Saint-Germain, Borussia Dortmund, Rennes", html)
            # Zero blank club cells in the winners table
            self.assertNotIn(">—</td>", html, f"{label} Ballon d'Or has a blank club cell")

        # Spanish table header badge is localized
        self.assertNotIn("HONOURS REGISTRY", bdo_es)
        self.assertIn("WIKIDATA + TRANSFERMARKT · REGISTRO DE HONORES", bdo_es)

        # Triple Crown KPI & FAQ #4 report 11 verified legends and strategy prose omits Ronaldo while listing Rodri & Dembélé
        self.assertIn(
            'TRIPLE CROWN (BDO+UCL+WC)</div>\n                    <div class="font-headline text-xl italic uppercase text-on-background mt-1">11</div>',
            bdo_en,
        )
        self.assertIn(
            'TRIPLE CORONA (BDO+UCL+WC)</div>\n                    <div class="font-headline text-xl italic uppercase text-on-background mt-1">11</div>',
            bdo_es,
        )
        self.assertIn(
            "11 also hold verified UEFA Champions League and FIFA World Cup titles.", bdo_en
        )
        self.assertIn(
            "11 también cuentan con títulos verificados de Champions League y Copa del Mundo.",
            bdo_es,
        )
        self.assertNotIn("World Cup—Lionel Messi, Zinédine Zidane, Ronaldo", bdo_en)
        self.assertNotIn("Mundial) como Lionel Messi, Zinédine Zidane, Ronaldo", bdo_es)
        self.assertIn(
            "FIFA World Cup—Bobby Charlton, Franz Beckenbauer, Gerd Müller, Kaká, Lionel Messi, "
            "Ousmane Dembélé, Paolo Rossi, Rivaldo, Rodri, Ronaldinho, and Zinedine Zidane—unlocks",
            bdo_en,
        )
        self.assertIn(
            "Mundial) como Bobby Charlton, Franz Beckenbauer, Gerd Müller, Kaká, Lionel Messi, "
            "Ousmane Dembélé, Paolo Rossi, Rivaldo, Rodri, Ronaldinho y Zinedine Zidane resuelve",
            bdo_es,
        )

        # Rodri's row shows the full Triple Crown badge in EN and ES
        rodri_en = re.search(
            r"<tr[^>]*>\s*<td[^>]*>#\d+</td>\s*<td[^>]*>Rodri</td>.*?</tr>", bdo_en, re.S
        )
        rodri_es = re.search(
            r"<tr[^>]*>\s*<td[^>]*>#\d+</td>\s*<td[^>]*>Rodri</td>.*?</tr>", bdo_es, re.S
        )
        self.assertIsNotNone(rodri_en)
        self.assertIsNotNone(rodri_es)
        self.assertIn("Ballon d&#x27;Or · World Cup · UCL", rodri_en.group(0))
        self.assertIn("Balón de Oro · Mundial · UCL", rodri_es.group(0))


if __name__ == "__main__":
    unittest.main()
