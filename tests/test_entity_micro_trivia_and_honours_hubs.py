"""Tests for entity micro-trivia widget payloads, honours hubs, and bilingual honours directory."""

from __future__ import annotations

from html.parser import HTMLParser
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
        self.assertEqual(len(ucl_entries), 526)
        self.assertEqual(len(wc_entries), 249)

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
        self.assertEqual(wc_honour.get("total_resolved"), 249)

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

    def test_honours_hubs_dom_html_budgets_and_progressive_shards(self) -> None:
        """All 4 UCL & World Cup hubs stay <100 KiB HTML, <1,000 DOM elements, <=50 initial rows, and emit valid <100 KiB JSON shards."""

        class _HonoursDomInspector(HTMLParser):
            def __init__(self) -> None:
                super().__init__()
                self.total_elements = 0
                self.tbody_row_counts: list[int] = []
                self.honours_tbody_rows = 0
                self.honours_src: str | None = None
                self._in_tbody = False
                self._in_honours_tbody = False
                self._current_tbody_rows = 0

            def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
                self.total_elements += 1
                attr_map = dict(attrs)
                if tag == "tbody":
                    self._in_tbody = True
                    self._current_tbody_rows = 0
                    if "data-honours-tbody" in attr_map:
                        self._in_honours_tbody = True
                        self.honours_src = attr_map.get("data-honours-src")
                elif tag == "tr" and self._in_tbody:
                    self._current_tbody_rows += 1
                    if self._in_honours_tbody:
                        self.honours_tbody_rows += 1

            def handle_endtag(self, tag: str) -> None:
                if tag == "tbody" and self._in_tbody:
                    self.tbody_row_counts.append(self._current_tbody_rows)
                    self._in_tbody = False
                    self._in_honours_tbody = False

        progressive_hubs = (
            (
                "awards/champions-league-winners/index.html",
                "/awards/data/ucl-winners.json",
                "Show 50 more",
            ),
            (
                "es/premios/ganadores-champions-league/index.html",
                "/awards/data/ucl-winners.json",
                "Mostrar 50 más",
            ),
            (
                "awards/world-cup-winners/index.html",
                "/awards/data/world-cup-winners.json",
                "Show 50 more",
            ),
            (
                "es/premios/ganadores-mundial/index.html",
                "/awards/data/world-cup-winners.json",
                "Mostrar 50 más",
            ),
        )

        for rel_path, expected_src, expected_load_more in progressive_hubs:
            fpath = REPO_ROOT / rel_path
            self.assertTrue(fpath.is_file(), f"Missing honours hub: {rel_path}")
            raw_bytes = fpath.stat().st_size
            self.assertLess(
                raw_bytes,
                100 * 1024,
                f"{rel_path} exceeded 100 KiB HTML budget ({raw_bytes} bytes)",
            )
            html = fpath.read_text(encoding="utf-8")
            inspector = _HonoursDomInspector()
            inspector.feed(html)

            self.assertLess(
                inspector.total_elements,
                1000,
                f"{rel_path} exceeded 1,000 DOM element budget ({inspector.total_elements})",
            )
            self.assertEqual(
                inspector.honours_tbody_rows,
                50,
                f"{rel_path} must render exactly 50 initial honours rows, got {inspector.honours_tbody_rows}",
            )
            for count in inspector.tbody_row_counts:
                self.assertLessEqual(
                    count,
                    60,
                    f"{rel_path} has a <tbody> exceeding 60 direct rows ({count})",
                )
            self.assertEqual(inspector.honours_src, expected_src)
            self.assertIn(expected_load_more, html, f"{rel_path} missing localized Load More CTA")
            self.assertIn('class="fa-honours-table-wrap"', html)
            self.assertIn('data-honours-load-more="', html)

            # No internal filenames or QID jargon in user-facing copy or FAQs
            self.assertNotIn(
                "honours_registry.json", html, f"{rel_path} leaked honours_registry.json"
            )
            self.assertNotIn("Wikidata QIDs", html, f"{rel_path} leaked Wikidata QIDs jargon")
            faq_text = " ".join(
                json.dumps(n, ensure_ascii=False)
                for n in _extract_jsonld_nodes(html)
                if n.get("@type") == "FAQPage"
            )
            self.assertNotIn("awards/data/", faq_text, f"{rel_path} leaked shard path in FAQPage")

        # Validate both compact canonical JSON shards and combined < 100 KiB budget
        shard_specs = (
            ("awards/data/ucl-winners.json", 525),
            ("awards/data/world-cup-winners.json", 249),
        )
        combined_shard_bytes = 0
        for shard_rel, expected_count in shard_specs:
            shard_path = REPO_ROOT / shard_rel
            self.assertTrue(shard_path.is_file(), f"Missing honours JSON shard: {shard_rel}")
            combined_shard_bytes += shard_path.stat().st_size
            payload = json.loads(shard_path.read_text(encoding="utf-8"))
            self.assertEqual(payload.get("v"), 1)
            self.assertEqual(payload.get("count"), expected_count)
            items = payload.get("items", [])
            self.assertEqual(len(items), expected_count)
            sample = items[0]
            self.assertTrue(sample.get("n"))
            self.assertTrue(sample.get("nat"))
            self.assertTrue(sample.get("natEs"))
            self.assertIsInstance(sample.get("c"), list)
            self.assertIsInstance(sample.get("h"), str)

        self.assertLess(
            combined_shard_bytes,
            100 * 1024,
            f"Combined honours JSON shards exceeded 100 KiB ({combined_shard_bytes} bytes)",
        )

        # Verify firebase.json sets Cache-Control for /awards/data/*.json after /awards/**
        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        headers_rules = fb["hosting"]["headers"]
        awards_idx = next(
            (i for i, r in enumerate(headers_rules) if r.get("source") == "/awards/**"), -1
        )
        data_idx = next(
            (i for i, r in enumerate(headers_rules) if r.get("source") == "/awards/data/*.json"),
            -1,
        )
        self.assertGreater(data_idx, awards_idx, "/awards/data/*.json rule must follow /awards/**")
        data_cc = {h["key"]: h["value"] for h in headers_rules[data_idx]["headers"]}.get(
            "Cache-Control"
        )
        self.assertEqual(data_cc, "public, max-age=3600, stale-while-revalidate=86400")

        # Verify Ballon d'Or hubs remain unaltered and healthy
        for bdo_rel in ("awards/ballon-dor/index.html", "es/premios/balon-de-oro/index.html"):
            bdo_html = (REPO_ROOT / bdo_rel).read_text(encoding="utf-8")
            self.assertNotIn("data-honours-src", bdo_html)

    def test_world_cup_hub_official_palmares_order_kpi_and_es_metadata(self) -> None:
        """World Cup hubs render all 8 champions in FIFA title order (with Uruguay), KPI 8, and Spanish palmarés metadata."""
        expected_order = [
            ("Brazil", "Brasil", 5, "1958, 1962, 1970, 1994, 2002"),
            ("Germany", "Alemania", 4, "1954, 1974, 1990, 2014"),
            ("Italy", "Italia", 4, "1934, 1938, 1982, 2006"),
            ("Argentina", "Argentina", 3, "1978, 1986, 2022"),
            ("France", "Francia", 2, "1998, 2018"),
            ("Uruguay", "Uruguay", 2, "1930, 1950"),
            ("England", "Inglaterra", 1, "1966"),
            ("Spain", "España", 1, "2010"),
        ]
        self.assertEqual(
            [(n, t, y) for n, _, t, y in expected_order],
            list(build_entity_hubs.FIFA_WORLD_CUP_PALMARES),
        )

        wc_es = (REPO_ROOT / "es" / "premios" / "ganadores-mundial" / "index.html").read_text(
            encoding="utf-8"
        )
        wc_en = (REPO_ROOT / "awards" / "world-cup-winners" / "index.html").read_text(
            encoding="utf-8"
        )

        # Spanish title & meta description lead with Palmarés and obey SEO length limits
        es_title_m = re.search(r"<title>(.*?)</title>", wc_es, re.S)
        es_desc_m = re.search(r'<meta name="description" content="(.*?)"', wc_es, re.S)
        self.assertIsNotNone(es_title_m)
        self.assertIsNotNone(es_desc_m)
        es_title = es_title_m.group(1).strip()
        es_desc = es_desc_m.group(1).strip()
        self.assertTrue(es_title.startswith("Palmarés y Campeones del Mundial FIFA"))
        self.assertLessEqual(len(es_title), 60, f"ES title too long ({len(es_title)}): {es_title}")
        self.assertTrue(es_desc.startswith("Palmarés oficial del Mundial FIFA"))
        self.assertGreaterEqual(len(es_desc), 100)
        self.assertLessEqual(len(es_desc), 160)

        # KPI cards report 8 champion nations on both EN and ES hubs
        self.assertIn(
            'SELECCIONES CAMPEONAS</div>\n                    <div class="font-headline text-xl italic uppercase text-on-background mt-1">8</div>',
            wc_es,
        )
        self.assertIn(
            'CHAMPION NATIONS</div>\n                    <div class="font-headline text-xl italic uppercase text-on-background mt-1">8</div>',
            wc_en,
        )

        for lang, html in (("es", wc_es), ("en", wc_en)):
            # Palmarés table precedes the 249-player filterable table
            palmares_pos = html.find('id="wc-nations-heading"')
            players_pos = html.find('id="wc-winners-heading"')
            self.assertGreater(palmares_pos, 0, f"{lang} missing #wc-nations-heading")
            self.assertGreater(players_pos, 0, f"{lang} missing #wc-winners-heading")
            self.assertLess(
                palmares_pos,
                players_pos,
                f"{lang} palmarés table must render before the 249-player table",
            )

            # Extract the palmarés section and assert all 8 champions in exact FIFA title order
            palmares_chunk = html[palmares_pos:players_pos]
            last_idx = -1
            for rank, (en_name, es_name, titles, years) in enumerate(expected_order, start=1):
                nation_label = es_name if lang == "es" else en_name
                row_pattern = (
                    rf"#{rank}</td>\s*<td[^>]*>{re.escape(nation_label)}</td>\s*"
                    rf"<td[^>]*>{titles}</td>\s*<td[^>]*>{re.escape(years)}</td>\s*"
                    rf"<td[^>]*>(\d+)</td>"
                )
                m = re.search(row_pattern, palmares_chunk, re.S)
                self.assertIsNotNone(
                    m,
                    f"{lang} palmarés table missing row #{rank} {nation_label} ({titles} titles, {years})",
                )
                self.assertGreater(m.start(), last_idx)
                last_idx = m.start()
                if en_name == "Uruguay":
                    self.assertEqual(
                        m.group(1), "0", f"{lang} Uruguay must show 0 registry players"
                    )

            # Uruguay must not create an empty filter chip in the player table
            self.assertNotIn('data-honours-filter="Uruguay"', html)


if __name__ == "__main__":
    unittest.main()
