"""
test_geo_parity.py — Single-Source-of-Truth GEO Parity Verification Suite
=========================================================================
Validates:
1. games.json canonical GEO registry completeness, unified June 2026 freshness,
   Transfermarkt attribution, and reverse chronological wording on transfer_destination.
2. llms.txt completeness (EN & ES hubs + all 20 live EN/ES game URLs), initialLives
   parity, Transfermarkt attribution, and June 2026 freshness.
3. index.html and es/index.html JSON-LD @graph (Organization, WebSite without
   SearchAction, WebApplication, ItemList of all 10 modes, FAQPage), zero duplicate
   HTML FAQ microdata, 1:1 HTML<->JSON-LD FAQ parity, and 10-mode overview tables.
4. All 20 compiled EN and ES game pages have valid JSON-LD @graph (VideoGame,
   BreadcrumbList, HowTo, FAQPage) in the matching language with zero English bleed
   on ES pages.
5. All 20 compiled EN and ES <article> blocks contain 134-167 words, cite
   Transfermarkt, state 5 lives on top_transfers, state reverse chronological on
   transfer_destination, and contain zero forbidden contradictory phrases or
   conflicting freshness dates.
"""

import csv
import glob
import html as html_lib
from html.parser import HTMLParser
import json
import os
import re
import tempfile
import unittest
from unittest import mock

import fetch_daily
from scripts import build_geo_surfaces, jsonld_graph
from scripts.build_geo_surfaces import format_lives_label

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_URL = "https://playmaker.best"

FORBIDDEN_GLOBAL_PHRASES = [
    "three strikes",
    "tres fallos",
    "predict their clubs chronologically",
    "predict their destination clubs chronologically",
    "september 2026",
    "septiembre de 2026",
    "july 2026",
    "julio de 2026",
    "all-time top scorers",
    "club, league, or national team",
    "club, liga o selección",
    "goleadores históricos",
    "€1m+",
    "€1m or more",
    "€1m o más",
    "worth €1m",
]


def _extract_jsonld(html_text):
    matches = re.findall(
        r'<script\s+type="application/ld\+json">([\s\S]*?)</script>',
        html_text,
        flags=re.IGNORECASE,
    )
    return matches


def _strip_tags(fragment):
    text = re.sub(r"<[^>]+>", " ", fragment)
    text = html_lib.unescape(text)
    return " ".join(text.split())


class TestGeoParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            cls.games = json.load(f)
        cls.live_games = [g for g in cls.games if g.get("status") != "coming_soon"]

    def test_games_json_geo_registry_completeness(self):
        self.assertEqual(len(self.live_games), 14, "Expected 14 live modes in games.json")
        required_keys = [
            "freshnessDate",
            "freshnessDate_es",
            "dataSource",
            "dataSource_es",
            "geoSummary",
            "geoSummary_es",
            "difficultyFormat",
            "difficultyFormat_es",
            "howToSteps",
            "howToSteps_es",
            "faqs",
            "faqs_es",
            "articleBody",
            "articleBody_es",
            "databaseCoverage",
            "databaseCoverage_es",
        ]
        for g in self.live_games:
            gid = g["id"]
            for key in required_keys:
                self.assertIn(key, g, f"games.json '{gid}' missing required GEO field '{key}'")
            expected_en_fresh = "June 2026"
            expected_es_fresh = "junio de 2026"
            self.assertEqual(
                g["freshnessDate"],
                expected_en_fresh,
                f"{gid} must use verified EN freshnessDate",
            )
            self.assertEqual(
                g["freshnessDate_es"],
                expected_es_fresh,
                f"{gid} must use verified ES freshnessDate_es",
            )
            self.assertIn(
                "Transfermarkt", g["dataSource"], f"{gid} dataSource must cite Transfermarkt"
            )
            self.assertIn(
                "Transfermarkt", g["dataSource_es"], f"{gid} dataSource_es must cite Transfermarkt"
            )
            if gid == "linem_up":
                self.assertIn("UEFA", g["dataSource"])
                self.assertIn("FIFA", g["dataSource"])
            if gid == "transfer_destination":
                self.assertIn("reverse chronological", g["description"].lower())
                self.assertNotIn("destination clubs chronologically", g["description"].lower())

    def test_llms_txt_completeness_and_parity(self):
        llms_path = os.path.join(ROOT_DIR, "llms.txt")
        self.assertTrue(os.path.exists(llms_path), "llms.txt must exist")
        with open(llms_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn(f"{SITE_URL}/", content)
        self.assertIn(f"{SITE_URL}/es/", content)
        self.assertIn(f"{SITE_URL}/pt/", content)
        intro_line = content.splitlines()[1]
        self.assertIn(f"Portuguese ({SITE_URL}/pt/)", intro_line)
        self.assertLess(
            len(content.encode("utf-8")),
            10240,
            f"llms.txt must stay strictly under 10,240 bytes (got {len(content.encode('utf-8'))})",
        )
        self.assertNotIn("{", content, "llms.txt must not contain bash brace globs ('{')")
        self.assertNotIn("}", content, "llms.txt must not contain bash brace globs ('}')")
        for pt_support in (
            f"{SITE_URL}/pt/about.html",
            f"{SITE_URL}/pt/contact.html",
            f"{SITE_URL}/pt/report-bug.html",
            f"{SITE_URL}/pt/privacy.html",
            f"{SITE_URL}/pt/terms.html",
        ):
            self.assertIn(pt_support, content, f"llms.txt missing PT support URL: {pt_support}")
        self.assertIn(f"{SITE_URL}/contact.html", content)
        self.assertIn(f"{SITE_URL}/es/contact.html", content)
        self.assertIn("June 2026", content)
        self.assertIn("junio de 2026", content)
        self.assertIn("junho de 2026", content)
        self.assertIn("December 2026", content)
        self.assertIn("diciembre de 2026", content)
        self.assertIn("dezembro de 2026", content)
        self.assertIn("Transfermarkt", content)
        self.assertIn("00:00 UTC", content)
        self.assertIn("90-day", content)
        self.assertNotIn("7-day", content)
        self.assertIn("All-Time", content)
        self.assertIn("Custom Puzzle Studio", content)
        self.assertIn("VAR", content)
        self.assertNotIn("Pasar y Jugar", content, "llms.txt must use canonical 'Pasa y Juega'")

        from scripts.build_entity_hubs import PT_PILOT_ENTITY_ROUTES
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN, CURATED_LEAGUE_MODE_ROUTES

        expected_league_mode_pages = len(CURATED_LEAGUE_MODE_ROUTES) * 2 + len(
            CURATED_LEAGUE_MODE_PT_BY_EN
        )
        expected_entity_hubs = len(build_geo_surfaces.LLMS_FULL_ENTITY_HUBS) * 2 + len(
            PT_PILOT_ENTITY_ROUTES
        )
        self.assertEqual(expected_league_mode_pages, 327)
        self.assertEqual(expected_entity_hubs, 150)
        self.assertIn(
            f"Leagues ({expected_league_mode_pages} League x Mode Pages, EN/ES/PT",
            content,
        )
        self.assertIn(f"Directories ({expected_entity_hubs} Hubs, EN/ES/PT)", content)

        for required_hub in (
            f"{SITE_URL}/pt/ligas/bundesliga/",
            f"{SITE_URL}/pt/ligas/europa-league/",
            f"{SITE_URL}/pt/ligas/ligue-1/",
            f"{SITE_URL}/pt/ligas/serie-a/",
            f"{SITE_URL}/pt/jogar/passa-e-joga/",
            f"{SITE_URL}/pt/jogar/desafio-online/",
            f"{SITE_URL}/pt/jogar/pratica/",
            f"{SITE_URL}/pt/jogar/criar/",
            f"{SITE_URL}/play/create/",
            f"{SITE_URL}/es/jugar/crear/",
        ):
            self.assertIn(required_hub, content, f"llms.txt missing hub URL: {required_hub}")

        bare_rel_re = re.compile(r"`/[a-z0-9/_-]+/`")
        for line in content.splitlines():
            if line.startswith("|"):
                continue
            self.assertIsNone(
                bare_rel_re.search(line),
                f"llms.txt must not contain bare relative paths: {line}",
            )
        for forbidden in FORBIDDEN_GLOBAL_PHRASES:
            self.assertNotIn(
                forbidden, content.lower(), f"llms.txt contains forbidden phrase: {forbidden}"
            )

        with open(os.path.join(ROOT_DIR, "data", "locales.json"), encoding="utf-8") as f:
            locales_reg = json.load(f)
        pt_game_names = {}
        for loc in locales_reg.get("locales", ()):
            code = loc["code"]
            url_prefix = loc.get("urlPrefix", "")
            prefix_token = "`/`" if not url_prefix else f"`{url_prefix}`"
            self.assertIn(f"| `{code}` | {prefix_token} |", content)
            self.assertIn(f"`{url_prefix}/games/<id>.html`", content)
            if code == "pt":
                pt_game_names = loc.get("llms", {}).get("gameNames", {})

        for g in self.live_games:
            gid = g["id"]
            en_url = f"{SITE_URL}/games/{gid}.html"
            es_url = f"{SITE_URL}/es/games/{gid}.html"
            pt_url = f"{SITE_URL}/pt/games/{gid}.html"
            for canonical_url in (en_url, es_url, pt_url):
                self.assertIn(
                    canonical_url,
                    content,
                    f"llms.txt missing canonical game URL: {canonical_url}",
                )

            # Verify single consolidated row carries EN/ES/PT-BR titles, canonical URLs, and lives label
            game_rows = [line for line in content.splitlines() if en_url in line]
            self.assertEqual(
                len(game_rows), 1, f"Expected 1 consolidated row for {gid} in llms.txt"
            )
            row = game_rows[0]
            self.assertIn(es_url, row, f"llms.txt row for {gid} missing ES canonical URL")
            self.assertIn(pt_url, row, f"llms.txt row for {gid} missing PT-BR canonical URL")
            self.assertIn(g["name"], row, f"llms.txt missing EN title for {gid}")
            self.assertIn(g["name_es"], row, f"llms.txt missing ES title for {gid}")
            if gid in pt_game_names:
                self.assertIn(pt_game_names[gid], row, f"llms.txt missing PT-BR title for {gid}")
            self.assertIn(
                format_lives_label(g, lang="en"), row, f"llms.txt EN lives mismatch for {gid}"
            )
            if g.get("initialLives", 5) == 0:
                self.assertIn(
                    format_lives_label(g, lang="es"), row, f"llms.txt ES lives mismatch for {gid}"
                )

    def test_llms_full_txt_completeness_and_parity(self):
        llms_full_path = os.path.join(ROOT_DIR, "llms-full.txt")
        self.assertTrue(os.path.exists(llms_full_path), "llms-full.txt must exist")
        with open(llms_full_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn(f"{SITE_URL}/llms-full.txt", content)
        self.assertIn("Transfermarkt", content)
        self.assertIn("June 2026", content)
        self.assertIn("00:00 UTC", content)
        self.assertIn("90-day Archive Browser modal", content)
        self.assertIn("All-Time", content)
        self.assertIn("Custom Puzzle Studio", content)
        self.assertIn(f"{SITE_URL}/play/create/", content)
        self.assertIn(f"{SITE_URL}/es/jugar/crear/", content)
        self.assertIn(f"{SITE_URL}/pt/jogar/criar/", content)
        self.assertNotIn(
            "Pasar y Jugar", content, "llms-full.txt must use canonical 'Pasa y Juega'"
        )
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN

        self.assertIn(
            f"**{len(CURATED_LEAGUE_MODE_PT_BY_EN)} Pacotes Jogáveis Liga × Modo PT-BR:**",
            content,
        )
        self.assertNotIn("**95 Pacotes Jogáveis Liga × Modo PT-BR:**", content)
        self.assertNotIn("Piloto em Português", content)
        self.assertIn("Registros verificados do Transfermarkt até junho de 2026", content)
        for forbidden in FORBIDDEN_GLOBAL_PHRASES:
            self.assertNotIn(
                forbidden,
                content.lower(),
                f"llms-full.txt contains forbidden phrase: {forbidden}",
            )

        for g in self.live_games:
            gid = g["id"]
            self.assertIn(f"{SITE_URL}/games/{gid}.html", content)
            self.assertIn(f"{SITE_URL}/es/games/{gid}.html", content)
            self.assertIn(format_lives_label(g, lang="en"), content)
            self.assertIn(format_lives_label(g, lang="es"), content)

        for expected_route in (
            "/guides/football-wordle-games/",
            "/es/guias/juegos-wordle-futbol/",
            "/guides/how-to-play/",
            "/es/guias/como-jugar/",
            "/guides/transfer-trivia-fact-check/",
            "/es/guias/verificacion-datos-fichajes/",
            "/guides/more-or-less-strategy/",
            "/es/guias/estrategia-mas-o-menos/",
            "/guides/transfer-destination-strategy/",
            "/es/guias/estrategia-destino-de-fichaje/",
            "/guides/linem-up-strategy/",
            "/es/guias/estrategia-once-inicial/",
            "/guides/top-transfers-strategy/",
            "/es/guias/estrategia-top-fichajes/",
            "/guides/daily-football-trivia-alternatives/",
            "/es/guias/alternativas-trivia-futbol-diaria/",
            "/leagues/premier-league/",
            "/es/ligas/premier-league/",
            "/leagues/world-cup/",
            "/es/ligas/mundial/",
        ):
            self.assertIn(
                f"{SITE_URL}{expected_route}",
                content,
                f"llms-full.txt missing route {expected_route}",
            )

    def test_homepages_jsonld_itemlist_and_faq_parity(self):
        pages = [
            (os.path.join(ROOT_DIR, "index.html"), "en"),
            (os.path.join(ROOT_DIR, "es", "index.html"), "es"),
        ]
        for path, lang in pages:
            with open(path, encoding="utf-8") as f:
                content = f.read()
            rel = os.path.relpath(path, ROOT_DIR)

            # 1. Valid JSON-LD @graph
            ld_blocks = _extract_jsonld(content)
            self.assertEqual(len(ld_blocks), 1, f"{rel} must contain exactly 1 JSON-LD block")
            data = json.loads(ld_blocks[0])
            graph = data.get("@graph", [])
            types = {node.get("@type") for node in graph}
            expected_types = {"Organization", "WebSite", "WebApplication", "ItemList", "FAQPage"}
            self.assertEqual(
                expected_types - types,
                set(),
                f"{rel} JSON-LD missing required @types: {expected_types - types}",
            )

            # 2. Zero SearchAction / ?q= dead target
            website = next(n for n in graph if n.get("@type") == "WebSite")
            self.assertNotIn(
                "potentialAction", website, f"{rel} WebSite must not declare SearchAction"
            )
            self.assertNotIn(
                "SearchAction", ld_blocks[0], f"{rel} JSON-LD must not contain SearchAction"
            )
            self.assertNotIn(
                "?q=", ld_blocks[0], f"{rel} JSON-LD must not contain unhandled ?q= target"
            )

            # 3. ItemList lists all 13 live modes with canonical URLs and localized names
            item_list = next(n for n in graph if n.get("@type") == "ItemList")
            items = item_list.get("itemListElement", [])
            self.assertEqual(len(items), 14, f"{rel} ItemList must list all 14 live game modes")
            for idx, g in enumerate(self.live_games):
                expected_name = g["name_es"] if lang == "es" else g["name"]
                expected_url = (
                    f"{SITE_URL}/es/games/{g['id']}.html"
                    if lang == "es"
                    else f"{SITE_URL}/games/{g['id']}.html"
                )
                self.assertEqual(
                    items[idx]["name"], expected_name, f"{rel} ItemList name mismatch at {idx}"
                )
                self.assertEqual(
                    items[idx]["url"], expected_url, f"{rel} ItemList URL mismatch at {idx}"
                )

            # 4. Zero duplicate HTML FAQ microdata
            self.assertNotIn(
                "itemscope", content, f"{rel} must not duplicate FAQ microdata with itemscope"
            )
            self.assertNotIn(
                "itemprop=", content, f"{rel} must not duplicate FAQ microdata with itemprop"
            )

            # 5. 1:1 visible HTML FAQ <-> JSON-LD FAQPage parity
            faq_node = next(n for n in graph if n.get("@type") == "FAQPage")
            ld_faqs = [
                (q["name"].strip(), q["acceptedAnswer"]["text"].strip())
                for q in faq_node.get("mainEntity", [])
            ]
            html_details = re.findall(
                r"<details\b[^>]*>\s*<summary[^>]*>([\s\S]*?)</summary>\s*<div[^>]*>\s*<p>([\s\S]*?)</p>",
                content,
                flags=re.IGNORECASE,
            )
            html_faqs = [(_strip_tags(q), _strip_tags(a)) for q, a in html_details]
            self.assertGreaterEqual(len(html_faqs), 5, f"{rel} must render visible HTML FAQs")
            self.assertEqual(
                html_faqs,
                ld_faqs,
                f"{rel} visible HTML FAQs must match JSON-LD FAQPage 1:1",
            )

            # 6. Overview table covers all live modes with matching lives labels
            table_match = re.search(
                r'<table\s+aria-labelledby="game-modes-overview-heading"[\s\S]*?<tbody>([\s\S]*?)</tbody>|<table\s+aria-labelledby="game-modes-overview-heading"[\s\S]*?<tbody[^>]*>([\s\S]*?)</tbody>',
                content,
                flags=re.IGNORECASE,
            )
            self.assertIsNotNone(table_match, f"{rel} missing overview table")
            tbody = table_match.group(1) or table_match.group(2)
            rows = re.findall(r"<tr>[\s\S]*?</tr>", tbody, flags=re.IGNORECASE)
            self.assertEqual(
                len(rows), 14, f"{rel} overview table must cover all 14 live game modes"
            )
            for idx, g in enumerate(self.live_games):
                expected_name = g["name_es"] if lang == "es" else g["name"]
                expected_lives = format_lives_label(g, lang=lang)
                self.assertIn(f'href="games/{g["id"]}.html"', rows[idx])
                self.assertIn(html_lib.escape(expected_name, quote=False), rows[idx])
                self.assertIn(html_lib.escape(expected_lives, quote=False), rows[idx])

    def test_all_20_game_pages_jsonld_completeness_and_locale_purity(self):
        es_bleed_tokens = [
            '"name": "Home"',
            '"How to Play ',
            '"What is ',
            "Players receive ",
            '"Sports"',
        ]
        for g in self.live_games:
            gid = g["id"]
            for lang, rel in [("en", f"games/{gid}.html"), ("es", f"es/games/{gid}.html")]:
                fpath = os.path.join(ROOT_DIR, rel)
                self.assertTrue(os.path.exists(fpath), f"Missing compiled page: {rel}")
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()

                ld_blocks = _extract_jsonld(content)
                self.assertEqual(len(ld_blocks), 1, f"{rel} must contain 1 JSON-LD script")
                raw_ld = ld_blocks[0]
                data = json.loads(raw_ld)
                graph = data.get("@graph", [])
                types = {node.get("@type") for node in graph}
                required = {
                    "Organization",
                    "WebSite",
                    "VideoGame",
                    "BreadcrumbList",
                    "HowTo",
                    "FAQPage",
                }
                self.assertEqual(
                    required - types,
                    set(),
                    f"{rel} JSON-LD missing required @types: {required - types}",
                )

                vg = next(n for n in graph if n.get("@type") == "VideoGame")
                expected_url = (
                    f"{SITE_URL}/es/games/{gid}.html"
                    if lang == "es"
                    else f"{SITE_URL}/games/{gid}.html"
                )
                self.assertEqual(vg.get("inLanguage"), lang, f"{rel} VideoGame.inLanguage mismatch")
                self.assertEqual(vg.get("url"), expected_url, f"{rel} VideoGame.url mismatch")
                self.assertEqual(
                    vg.get("applicationCategory"),
                    "GameApplication",
                    f"{rel} VideoGame.applicationCategory must be GameApplication",
                )
                self.assertEqual(
                    vg.get("operatingSystem"),
                    "Web",
                    f"{rel} VideoGame.operatingSystem must be Web",
                )
                expected_play_mode = (
                    ["SinglePlayer", "MultiPlayer"]
                    if g.get("supportsPassAndPlay")
                    else "SinglePlayer"
                )
                expected_max_players = 2 if g.get("supportsPassAndPlay") else 1
                self.assertEqual(
                    vg.get("playMode"),
                    expected_play_mode,
                    f"{rel} VideoGame.playMode must be {expected_play_mode}",
                )
                self.assertEqual(
                    vg.get("numberOfPlayers"),
                    {
                        "@type": "QuantitativeValue",
                        "minValue": 1,
                        "maxValue": expected_max_players,
                    },
                    f"{rel} VideoGame.numberOfPlayers mismatch",
                )
                expected_og_image = f"{SITE_URL}/assets/og/game-{gid}-{lang}.png"
                self.assertEqual(
                    vg.get("image"),
                    expected_og_image,
                    f"{rel} VideoGame.image must use localized {expected_og_image}",
                )
                self.assertEqual(
                    vg.get("author"),
                    {"@id": f"{SITE_URL}/#organization"},
                    f"{rel} VideoGame.author must link to {SITE_URL}/#organization",
                )
                self.assertEqual(
                    vg.get("publisher"),
                    {"@id": f"{SITE_URL}/#organization"},
                    f"{rel} VideoGame.publisher must link to {SITE_URL}/#organization",
                )

                # Verify full @graph equality between build_game_jsonld, build_game_jsonld_from_registry, and compiled HTML
                compiled_dm = vg.get("dateModified")
                geo_jsonld = build_geo_surfaces.build_game_jsonld(
                    g, lang=lang, date_modified=compiled_dm
                )
                registry_jsonld = fetch_daily.build_game_jsonld_from_registry(
                    gid, lang, date_modified=compiled_dm
                )
                self.assertEqual(
                    geo_jsonld,
                    registry_jsonld,
                    f"build_game_jsonld({gid}, {lang}) drifted from build_game_jsonld_from_registry",
                )
                self.assertEqual(
                    geo_jsonld,
                    data,
                    f"build_game_jsonld({gid}, {lang}) drifted from compiled HTML JSON-LD in {rel}",
                )

                howto = next(n for n in graph if n.get("@type") == "HowTo")
                self.assertGreaterEqual(
                    len(howto.get("step", [])), 3, f"{rel} HowTo needs >= 3 steps"
                )

                faq = next(n for n in graph if n.get("@type") == "FAQPage")
                self.assertGreaterEqual(
                    len(faq.get("mainEntity", [])), 3, f"{rel} FAQPage needs >= 3 FAQs"
                )

                if lang == "es":
                    for bleed in es_bleed_tokens:
                        self.assertNotIn(bleed, raw_ld, f"{rel} JSON-LD has English bleed: {bleed}")

                for forbidden in FORBIDDEN_GLOBAL_PHRASES:
                    self.assertNotIn(
                        forbidden,
                        raw_ld.lower(),
                        f"{rel} JSON-LD has forbidden phrase: {forbidden}",
                    )

                if gid == "transfer_destination":
                    if lang == "en":
                        self.assertIn("reverse chronological", raw_ld.lower())
                    else:
                        self.assertIn("orden cronológico inverso", raw_ld.lower())

                # Zero duplicate HTML microdata
                self.assertNotIn(
                    "itemscope", content, f"{rel} must not duplicate microdata with itemscope"
                )
                self.assertNotIn(
                    "itemprop=", content, f"{rel} must not duplicate microdata with itemprop"
                )

                # 1:1 visible HTML HowTo steps <-> JSON-LD HowTo.step parity
                howto_faq_match = re.search(
                    r"<!-- GEO:HOWTO_FAQ_START -->([\s\S]*?)<!-- GEO:HOWTO_FAQ_END -->",
                    content,
                )
                self.assertIsNotNone(
                    howto_faq_match, f"{rel} missing GEO:HOWTO_FAQ_START/END block"
                )
                howto_faq_html = howto_faq_match.group(1)

                # Static below-the-fold quick-facts <table> with 5 localized rows
                table_match = re.search(
                    r"<table\b[^>]*>([\s\S]*?)</table>",
                    howto_faq_html,
                    flags=re.IGNORECASE,
                )
                self.assertIsNotNone(
                    table_match, f"{rel} missing static quick-facts <table> in GEO:HOWTO_FAQ block"
                )
                table_html = table_match.group(1)
                row_matches = re.findall(
                    r"<tr\b[^>]*>\s*<th\s+scope=\"row\"[^>]*>([\s\S]*?)</th>\s*<td[^>]*>([\s\S]*?)</td>\s*</tr>",
                    table_html,
                    flags=re.IGNORECASE,
                )
                expected_headers = (
                    ["Formato", "Vidas", "Fuente de Datos", "Reinicio Diario", "Archivo de 7 Días"]
                    if lang == "es"
                    else ["Format", "Lives", "Data Source", "Daily Reset", "7-Day Archive"]
                )
                actual_rows = [(_strip_tags(k), _strip_tags(v)) for k, v in row_matches]
                self.assertEqual(
                    [k for k, _ in actual_rows],
                    expected_headers,
                    f"{rel} quick-facts table headers mismatch",
                )
                row_map = dict(actual_rows)
                lives_key = "Vidas" if lang == "es" else "Lives"
                source_key = "Fuente de Datos" if lang == "es" else "Data Source"
                reset_key = "Reinicio Diario" if lang == "es" else "Daily Reset"
                self.assertEqual(
                    row_map[lives_key],
                    format_lives_label(g, lang=lang),
                    f"{rel} quick-facts Lives cell mismatch",
                )
                self.assertNotIn("0 Lives", row_map[lives_key])
                self.assertNotIn("0 Vidas", row_map[lives_key])
                self.assertEqual(row_map[reset_key], "00:00 UTC")
                self.assertIn("Transfermarkt", row_map[source_key])
                expected_fresh = g["freshnessDate_es"] if lang == "es" else g["freshnessDate"]
                self.assertIn(expected_fresh, row_map[source_key])
                if gid == "linem_up":
                    self.assertIn("UEFA", row_map[source_key])
                    self.assertIn("FIFA", row_map[source_key])

                ld_steps = [
                    (step["name"].strip(), step["text"].strip()) for step in howto.get("step", [])
                ]
                html_step_matches = re.findall(
                    r"<li\b[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)</h3>\s*<p[^>]*>([\s\S]*?)</p>[\s\S]*?</li>",
                    howto_faq_html,
                    flags=re.IGNORECASE,
                )
                html_steps = [(_strip_tags(n), _strip_tags(t)) for n, t in html_step_matches]
                self.assertGreaterEqual(
                    len(html_steps), 3, f"{rel} must render >= 3 visible HowTo steps"
                )
                self.assertEqual(
                    html_steps,
                    ld_steps,
                    f"{rel} visible HTML HowTo steps must match JSON-LD HowTo 1:1",
                )

                # 1:1 visible HTML FAQ <details> <-> JSON-LD FAQPage parity
                ld_faqs = [
                    (q["name"].strip(), q["acceptedAnswer"]["text"].strip())
                    for q in faq.get("mainEntity", [])
                ]
                html_faq_matches = re.findall(
                    r"<details\b[^>]*>\s*<summary[^>]*>([\s\S]*?)</summary>\s*<div[^>]*>\s*<p>([\s\S]*?)</p>",
                    howto_faq_html,
                    flags=re.IGNORECASE,
                )
                html_faqs = [(_strip_tags(q), _strip_tags(a)) for q, a in html_faq_matches]
                self.assertGreaterEqual(
                    len(html_faqs), 3, f"{rel} must render >= 3 visible HTML FAQs"
                )
                self.assertEqual(
                    html_faqs,
                    ld_faqs,
                    f"{rel} visible HTML FAQs must match JSON-LD FAQPage 1:1",
                )

                if lang == "es":
                    for bleed in ("How to Play ", "FREQUENTLY ASKED QUESTIONS", "Players receive "):
                        self.assertNotIn(
                            bleed,
                            howto_faq_html,
                            f"{rel} visible HowTo/FAQ HTML has English bleed: {bleed}",
                        )

    def test_all_10_templates_have_howto_faq_markers_outside_article(self):
        for g in self.live_games:
            gid = g["id"]
            rel = f"templates/{gid}_template.html"
            fpath = os.path.join(ROOT_DIR, rel)
            self.assertTrue(os.path.exists(fpath), f"Missing template: {rel}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            art_end = content.find("<!-- GEO:ARTICLE_END -->")
            hf_start = content.find("<!-- GEO:HOWTO_FAQ_START -->")
            hf_end = content.find("<!-- GEO:HOWTO_FAQ_END -->")
            sugg_pos = content.find('id="fa-game-suggestions"')

            self.assertNotEqual(art_end, -1, f"{rel} missing GEO:ARTICLE_END")
            self.assertNotEqual(hf_start, -1, f"{rel} missing GEO:HOWTO_FAQ_START")
            self.assertNotEqual(hf_end, -1, f"{rel} missing GEO:HOWTO_FAQ_END")
            self.assertNotEqual(sugg_pos, -1, f"{rel} missing #fa-game-suggestions")
            self.assertLess(art_end, hf_start, f"{rel} HOWTO_FAQ_START must come after ARTICLE_END")
            self.assertLess(hf_start, hf_end, f"{rel} HOWTO_FAQ_START must precede HOWTO_FAQ_END")
            self.assertLess(
                hf_end, sugg_pos, f"{rel} HOWTO_FAQ_END must come above #fa-game-suggestions"
            )

    def test_games_json_and_seo_metadata_howto_faq_zero_drift(self):
        seo_path = os.path.join(ROOT_DIR, "data", "seo_metadata.json")
        with open(seo_path, encoding="utf-8") as f:
            seo_meta = json.load(f)

        for g in self.live_games:
            gid = g["id"]
            self.assertIn(gid, seo_meta, f"data/seo_metadata.json missing game '{gid}'")
            for lang, steps_key, faqs_key in [
                ("en", "howToSteps", "faqs"),
                ("es", "howToSteps_es", "faqs_es"),
            ]:
                ld = seo_meta[gid][lang]["jsonld"]
                self.assertEqual(
                    g.get(steps_key),
                    ld.get("howto_steps"),
                    f"{gid} ({lang}) howToSteps drifted between games.json and data/seo_metadata.json",
                )
                self.assertEqual(
                    g.get(faqs_key),
                    ld.get("faqs"),
                    f"{gid} ({lang}) faqs drifted between games.json and data/seo_metadata.json",
                )

    def test_all_20_game_pages_article_word_count_and_grounding(self):
        for g in self.live_games:
            gid = g["id"]
            for lang, rel in [
                ("en", f"games/{gid}.html"),
                ("es", f"es/games/{gid}.html"),
                ("pt", f"pt/games/{gid}.html"),
            ]:
                fpath = os.path.join(ROOT_DIR, rel)
                with open(fpath, encoding="utf-8") as f:
                    content = f.read()

                art_match = re.search(r"<article\b[\s\S]*?</article>", content, flags=re.IGNORECASE)
                self.assertIsNotNone(art_match, f"{rel} missing <article> block")
                article_text = _strip_tags(art_match.group(0))
                word_count = len(article_text.split())

                self.assertGreaterEqual(
                    word_count,
                    134,
                    f"{rel} <article> too short: {word_count} words (min 134)",
                )
                self.assertLessEqual(
                    word_count,
                    167,
                    f"{rel} <article> too long: {word_count} words (max 167)",
                )

                self.assertIn(
                    "Transfermarkt", article_text, f"{rel} <article> must cite Transfermarkt"
                )
                if lang == "en":
                    expected_freshness = g["freshnessDate"]
                elif lang == "es":
                    expected_freshness = g["freshnessDate_es"]
                else:
                    expected_freshness = "junho de 2026"
                self.assertIn(
                    expected_freshness,
                    article_text,
                    f"{rel} <article> must state {expected_freshness}",
                )

                lower_art = article_text.lower()
                for forbidden in FORBIDDEN_GLOBAL_PHRASES:
                    self.assertNotIn(
                        forbidden,
                        lower_art,
                        f"{rel} <article> contains forbidden phrase: {forbidden}",
                    )

                if gid == "top_transfers":
                    expected_lives = "5 lives" if lang == "en" else "5 vidas"
                    self.assertIn(
                        expected_lives, lower_art, f"{rel} <article> must state {expected_lives}"
                    )
                if gid == "top_scorers":
                    expected_lives = "6 lives" if lang == "en" else "6 vidas"
                    self.assertIn(
                        expected_lives, lower_art, f"{rel} <article> must state {expected_lives}"
                    )
                if gid == "transfer_destination":
                    if lang == "en":
                        expected_dir = "reverse chronological"
                    elif lang == "es":
                        expected_dir = "orden cronológico inverso"
                    else:
                        expected_dir = "ordem cronológica inversa"
                    self.assertIn(
                        expected_dir, lower_art, f"{rel} <article> must state {expected_dir}"
                    )
                if gid == "linem_up":
                    self.assertIn("UEFA", article_text)
                    self.assertIn("FIFA", article_text)

    def _get_content_hub_files(self):
        patterns = [
            os.path.join(ROOT_DIR, "leagues", "*", "index.html"),
            os.path.join(ROOT_DIR, "es", "ligas", "*", "index.html"),
            os.path.join(ROOT_DIR, "guides", "*", "index.html"),
            os.path.join(ROOT_DIR, "es", "guias", "*", "index.html"),
        ]
        paths = []
        for pattern in patterns:
            paths.extend(sorted(glob.glob(pattern)))
        return paths

    def test_csv_vs_copy_transfer_destination_parity(self):
        """Fail if any EN or ES surface claims €1M+ only, mystery player, or chronological order when daily_destination_games.csv includes <€1M fees or loans."""
        csv_path = os.path.join(ROOT_DIR, "daily_destination_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_destination_games.csv must exist")

        has_under_1m = False
        has_loan = False
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                fee_raw = (row.get("transfer_fee") or "").strip()
                try:
                    fee_val = float(fee_raw) if fee_raw else 0.0
                except ValueError:
                    fee_val = 0.0
                if fee_val < 1_000_000:
                    has_under_1m = True
                if "loan" in (row.get("transfer_type") or "").lower():
                    has_loan = True

        self.assertFalse(
            has_under_1m,
            "Expected daily_destination_games.csv to exclude sub-€1M transfers",
        )
        self.assertFalse(
            has_loan,
            "Expected daily_destination_games.csv to exclude loan rows",
        )

        with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
            seo_meta = json.load(f)

        td_game = next(g for g in self.live_games if g["id"] == "transfer_destination")
        td_surfaces = [
            ("games.json[transfer_destination]", json.dumps(td_game, ensure_ascii=False)),
            (
                "data/seo_metadata.json[transfer_destination]",
                json.dumps(seo_meta["transfer_destination"], ensure_ascii=False),
            ),
        ]
        for rel in [
            "games/footy-lobby.js",
            "templates/transfer_destination_template.html",
            "games/transfer_destination.html",
            "es/games/transfer_destination.html",
        ]:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                td_surfaces.append((rel, f.read()))

        shared_surfaces = []
        for rel in ["index.html", "es/index.html", "llms.txt"]:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                shared_surfaces.append((rel, f.read()))
        for path in self._get_content_hub_files():
            with open(path, encoding="utf-8") as f:
                shared_surfaces.append((os.path.relpath(path, ROOT_DIR), f.read()))

        forbidden_fee_phrases = [
            "€1m+",
            "€1m or more",
            "€1m o más",
            "worth €1m",
        ]
        for label, text in td_surfaces + shared_surfaces:
            lower = text.lower()
            for phrase in forbidden_fee_phrases:
                self.assertNotIn(
                    phrase,
                    lower,
                    f"{label} contradicts daily_destination_games.csv with forbidden phrase: {phrase}",
                )

        td_only_forbidden_regexes = [
            (r"mystery football player", "mystery football player"),
            (r"\bchronologically\b", "chronologically"),
        ]
        for label, text in td_surfaces:
            lower = text.lower()
            for pattern, desc in td_only_forbidden_regexes:
                self.assertIsNone(
                    re.search(pattern, lower),
                    f"{label} contradicts Transfer Destination gameplay with forbidden phrase: {desc}",
                )

        # Positive checks: compiled EN and ES pages must mention free transfers and loans
        with open(
            os.path.join(ROOT_DIR, "games", "transfer_destination.html"), encoding="utf-8"
        ) as f:
            en_td = f.read().lower()
        self.assertIn("free transfers", en_td)
        self.assertIn("loans", en_td)

        with open(
            os.path.join(ROOT_DIR, "es", "games", "transfer_destination.html"),
            encoding="utf-8",
        ) as f:
            es_td = f.read().lower()
        self.assertIn("agentes libres", es_td)
        self.assertIn("cesiones", es_td)

    def test_csv_vs_copy_top_scorers_parity(self):
        """Fail if any EN or ES surface claims all-time or national team tables when daily_scorers_games.csv contains only 2012/13-2025/26 seasonal league/UEFA and post-2012 club-era targets."""
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_scorers_games.csv must exist")

        seasonal_pattern = re.compile(
            r"^(Premier League|La Liga|Serie A|Bundesliga|Ligue 1|UEFA Champions League|UEFA Europa League)\s+\d{4}/\d{2}$"
        )
        conmebol_seasonal_pattern = re.compile(
            r"^(Copa Libertadores|Copa Sudamericana|Brasileirão|Argentine Primera División)\s+20\d{2}$"
        )
        club_era_pattern = re.compile(r"^.+\s+\(2012[–-]2026\)$")
        targets = set()
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                target = (row.get("selected_target") or "").strip()
                if target:
                    targets.add(target)

        self.assertGreater(len(targets), 0, "daily_scorers_games.csv must contain targets")
        all_valid_targets = all(
            seasonal_pattern.match(t)
            or conmebol_seasonal_pattern.match(t)
            or club_era_pattern.match(t)
            for t in targets
        )
        self.assertTrue(
            all_valid_targets,
            "Expected daily_scorers_games.csv to contain exclusively seasonal league/UEFA or post-2012 club-era targets",
        )

        with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
            seo_meta = json.load(f)

        ts_game = next(g for g in self.live_games if g["id"] == "top_scorers")
        ts_surfaces = [
            ("games.json[top_scorers]", json.dumps(ts_game, ensure_ascii=False)),
            (
                "data/seo_metadata.json[top_scorers]",
                json.dumps(seo_meta["top_scorers"], ensure_ascii=False),
            ),
        ]
        for rel in [
            "templates/top_scorers_template.html",
            "games/top_scorers.html",
            "es/games/top_scorers.html",
        ]:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                ts_surfaces.append((rel, f.read()))

        shared_surfaces = []
        for rel in ["games/footy-lobby.js", "index.html", "es/index.html", "llms.txt"]:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                shared_surfaces.append((rel, f.read()))
        for path in self._get_content_hub_files():
            with open(path, encoding="utf-8") as f:
                shared_surfaces.append((os.path.relpath(path, ROOT_DIR), f.read()))

        forbidden_global_scorer_phrases = [
            "all-time top scorers",
            "all-time or seasonal",
            "all-time club goalscorers",
            "all-time goalscoring records",
            "club, league, or national team",
            "club, liga o selección",
            "goleadores históricos",
            "national team leaderboard",
            "selección nacional destacada",
        ]
        for label, text in ts_surfaces + shared_surfaces:
            lower = text.lower()
            for phrase in forbidden_global_scorer_phrases:
                self.assertNotIn(
                    phrase,
                    lower,
                    f"{label} contradicts daily_scorers_games.csv with forbidden phrase: {phrase}",
                )

        ts_only_forbidden = [
            "all-time",
            "national team",
            "selección nacional",
        ]
        for label, text in ts_surfaces:
            # Strip inline JS bodies (keeping JSON-LD and GAME_NOTE) so developer comments do not false-positive
            if label.endswith(".html"):
                cleaned = re.sub(
                    r"<!-- GEO:SUGGESTIONS_START -->[\s\S]*?<!-- GEO:SUGGESTIONS_END -->",
                    "",
                    text,
                    flags=re.IGNORECASE,
                )
                cleaned = re.sub(
                    r"<script(?![^>]*application/ld\+json)[^>]*>[\s\S]*?</script>",
                    lambda m: "\n".join(
                        line for line in m.group(0).splitlines() if "GAME_NOTE" in line
                    ),
                    cleaned,
                    flags=re.IGNORECASE,
                )
            else:
                cleaned = text
            lower = cleaned.lower()
            for phrase in ts_only_forbidden:
                self.assertNotIn(
                    phrase,
                    lower,
                    f"{label} contradicts daily_scorers_games.csv with forbidden phrase: {phrase}",
                )

    def test_non_branded_intent_titles_and_soccer_coverage(self):
        """Verify all canonical EN/ES pages lead <title> and VideoGame.name with search intent and all EN pages include football and soccer."""
        en_intent_terms = ("football", "soccer", "footballer", "wordle", "missing 11")
        es_intent_terms = ("quiz", "adivina", "wordle", "trivia")
        # High-intent Spanish queries where the game name itself is the primary search query
        es_query_frontloaded_ids = {"played_with"}

        for g in self.live_games:
            gid = g["id"]
            en_name = g["name"].lower()
            es_name = g["name_es"].lower()

            # English canonical page
            en_path = os.path.join(ROOT_DIR, "games", f"{gid}.html")
            with open(en_path, encoding="utf-8") as f:
                en_html = f.read()

            en_title_m = re.search(
                r"<title\b[^>]*>(.*?)</title>", en_html, flags=re.IGNORECASE | re.DOTALL
            )
            self.assertIsNotNone(en_title_m, f"games/{gid}.html missing <title>")
            en_title = html_lib.unescape(en_title_m.group(1)).strip()
            en_prefix = en_title.split(" - ", 1)[0].lower()
            self.assertFalse(
                en_title.lower().startswith(en_name),
                f"games/{gid}.html <title> should lead with non-branded intent, got: {en_title}",
            )
            self.assertTrue(
                any(term in en_prefix for term in en_intent_terms),
                f"games/{gid}.html <title> prefix missing non-branded intent term: {en_title}",
            )
            self.assertTrue(
                en_title.endswith("| Playmaker"),
                f"games/{gid}.html <title> must end with '| Playmaker': {en_title}",
            )

            en_ld = json.loads(_extract_jsonld(en_html)[0])
            en_vg = next(n for n in en_ld["@graph"] if n.get("@type") == "VideoGame")
            self.assertFalse(
                en_vg["name"].lower().startswith(en_name),
                f"games/{gid}.html VideoGame.name should lead with non-branded intent: {en_vg['name']}",
            )

            # Verify natural whole-word football and soccer coverage in visible <article>
            art_m = re.search(r"<article\b[\s\S]*?</article>", en_html, flags=re.IGNORECASE)
            self.assertIsNotNone(art_m, f"games/{gid}.html missing <article>")
            art_text = _strip_tags(art_m.group(0))
            self.assertRegex(
                art_text, r"\bfootball\b", f"games/{gid}.html <article> must include 'football'"
            )
            self.assertRegex(
                art_text, r"\bsoccer\b", f"games/{gid}.html <article> must include 'soccer'"
            )

            # Spanish canonical page
            es_path = os.path.join(ROOT_DIR, "es", "games", f"{gid}.html")
            with open(es_path, encoding="utf-8") as f:
                es_html = f.read()

            es_title_m = re.search(
                r"<title\b[^>]*>(.*?)</title>", es_html, flags=re.IGNORECASE | re.DOTALL
            )
            self.assertIsNotNone(es_title_m, f"es/games/{gid}.html missing <title>")
            es_title = html_lib.unescape(es_title_m.group(1)).strip()
            es_prefix = es_title.split(" - ", 1)[0].lower()
            if gid in es_query_frontloaded_ids:
                self.assertTrue(
                    es_title.lower().startswith(es_name),
                    f"es/games/{gid}.html <title> should front-load high-intent query '{es_name}', got: {es_title}",
                )
            else:
                self.assertFalse(
                    es_title.lower().startswith(es_name),
                    f"es/games/{gid}.html <title> should lead with non-branded Spanish intent, got: {es_title}",
                )
            self.assertTrue(
                any(term in es_prefix for term in es_intent_terms),
                f"es/games/{gid}.html <title> prefix missing Spanish intent term: {es_title}",
            )
            self.assertTrue(
                es_title.endswith("| Playmaker"),
                f"es/games/{gid}.html <title> must end with '| Playmaker': {es_title}",
            )

            es_ld = json.loads(_extract_jsonld(es_html)[0])
            es_vg = next(n for n in es_ld["@graph"] if n.get("@type") == "VideoGame")
            if gid in es_query_frontloaded_ids:
                self.assertTrue(
                    es_vg["name"].lower().startswith(es_name),
                    f"es/games/{gid}.html VideoGame.name should front-load '{es_name}': {es_vg['name']}",
                )
            else:
                self.assertFalse(
                    es_vg["name"].lower().startswith(es_name),
                    f"es/games/{gid}.html VideoGame.name should lead with non-branded intent: {es_vg['name']}",
                )

    def test_homepage_and_played_with_es_ctr_metadata_parity(self):
        """Verify <=60-char titles, 135-155-char descriptions, non-brand-first EN/ES homepage titles, and head/OG/Twitter/JSON-LD parity across all 26 core pages."""

        def _get_title(html_text, label):
            m = re.search(
                r"<title\b[^>]*>(.*?)</title>", html_text, flags=re.IGNORECASE | re.DOTALL
            )
            self.assertIsNotNone(m, f"{label} missing <title>")
            return html_lib.unescape(m.group(1)).strip()

        def _get_meta(html_text, attr_name, attr_val, label):
            pat = (
                rf'<meta\b[^>]*\b{attr_name}\s*=\s*["\']{re.escape(attr_val)}["\'][^>]*'
                rf'\bcontent\s*=\s*(?:"([^"]*)"|\'([^\']*)\')'
            )
            m = re.search(pat, html_text, flags=re.IGNORECASE)
            if not m:
                pat_rev = (
                    rf'<meta\b[^>]*\bcontent\s*=\s*(?:"([^"]*)"|\'([^\']*)\')[^>]*'
                    rf'\b{attr_name}\s*=\s*["\']{re.escape(attr_val)}["\']'
                )
                m = re.search(pat_rev, html_text, flags=re.IGNORECASE)
            self.assertIsNotNone(m, f"{label} missing meta {attr_name}={attr_val}")
            val = m.group(1) if m.group(1) is not None else m.group(2)
            return html_lib.unescape(val).strip()

        with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
            seo_metadata = json.load(f)

        checked_pages = 0

        # 1. Both EN and ES homepages: <=60 chars, 135-155 desc, full social parity.
        # EN keeps non-brand-first title; ES uses brand-first disambiguation ("Playmaker: Juego de Fútbol...").
        homepage_expectations = [
            (
                "index.html",
                "en",
                "Play Free Daily Football Games | Playmaker",
                None,
                False,
            ),
            (
                "es/index.html",
                "es",
                "Playmaker: Juego de Fútbol y Trivia Diaria Gratis",
                "Playmaker es un juego de fútbol y trivia diaria gratis en navegador sin registro: 14 modos de fichajes, alineaciones y goleadores. Juega ya.",
                True,
            ),
        ]
        for (
            rel_path,
            lang,
            expected_title,
            expected_desc,
            brand_first,
        ) in homepage_expectations:
            with open(os.path.join(ROOT_DIR, *rel_path.split("/")), encoding="utf-8") as f:
                home_html = f.read()

            home_title = _get_title(home_html, rel_path)
            self.assertEqual(home_title, expected_title, f"{rel_path} unexpected <title>")
            if brand_first:
                self.assertTrue(
                    home_title.startswith("Playmaker"),
                    f"{rel_path} <title> must front-load Playmaker: {home_title}",
                )
                self.assertIn(
                    "Juego de Fútbol",
                    home_title,
                    f"{rel_path} <title> must include 'Juego de Fútbol': {home_title}",
                )
            else:
                self.assertFalse(
                    home_title.lower().startswith("playmaker"),
                    f"{rel_path} <title> must not be brand-first: {home_title}",
                )
                self.assertTrue(
                    home_title.endswith("| Playmaker"),
                    f"{rel_path} <title> must end with '| Playmaker': {home_title}",
                )
            self.assertLessEqual(
                len(home_title), 60, f"{rel_path} <title> exceeds 60 chars ({len(home_title)})"
            )

            home_desc = _get_meta(home_html, "name", "description", rel_path)
            if expected_desc is not None:
                self.assertEqual(home_desc, expected_desc, f"{rel_path} unexpected description")
            self.assertGreaterEqual(
                len(home_desc), 135, f"{rel_path} description shorter than 135 chars"
            )
            self.assertLessEqual(len(home_desc), 155, f"{rel_path} description exceeds 155 chars")
            self.assertEqual(_get_meta(home_html, "property", "og:title", rel_path), home_title)
            self.assertEqual(_get_meta(home_html, "name", "twitter:title", rel_path), home_title)
            self.assertEqual(
                _get_meta(home_html, "property", "og:description", rel_path), home_desc
            )
            self.assertEqual(
                _get_meta(home_html, "name", "twitter:description", rel_path), home_desc
            )

            home_ld = json.loads(_extract_jsonld(home_html)[0])
            org_node = next(n for n in home_ld["@graph"] if n.get("@type") == "Organization")
            ws_node = next(n for n in home_ld["@graph"] if n.get("@type") == "WebSite")
            wa_node = next(n for n in home_ld["@graph"] if n.get("@type") == "WebApplication")
            self.assertEqual(ws_node.get("name"), "Playmaker", f"{rel_path} WebSite.name mismatch")
            self.assertEqual(ws_node.get("description"), home_desc)
            self.assertEqual(wa_node.get("description"), home_desc)
            if lang == "es":
                self.assertIn("Playmaker Juego de Fútbol", org_node.get("alternateName", []))
                self.assertIn("Playmaker Trivia", org_node.get("alternateName", []))
                self.assertIn("Playmaker Juego de Fútbol", ws_node.get("alternateName", []))
                self.assertIn("Playmaker Trivia", ws_node.get("alternateName", []))
                faq_node = next(n for n in home_ld["@graph"] if n.get("@type") == "FAQPage")
                faq_questions = [q.get("name", "") for q in faq_node.get("mainEntity", [])]
                disambig_q = "¿Playmaker es un juego de fútbol o la posición táctica de mediapunta?"
                self.assertIn(disambig_q, faq_questions)
                self.assertIn(disambig_q, home_html)

            # Verify build_homepage_jsonld() matches the rendered homepage JSON-LD
            built_ld = build_geo_surfaces.build_homepage_jsonld(self.games, lang=lang)
            built_org = next(n for n in built_ld["@graph"] if n.get("@type") == "Organization")
            built_ws = next(n for n in built_ld["@graph"] if n.get("@type") == "WebSite")
            built_wa = next(n for n in built_ld["@graph"] if n.get("@type") == "WebApplication")
            self.assertEqual(built_org.get("alternateName"), org_node.get("alternateName"))
            self.assertEqual(built_ws.get("alternateName"), ws_node.get("alternateName"))
            self.assertEqual(built_ws.get("name"), "Playmaker")
            self.assertEqual(built_ws.get("description"), home_desc)
            self.assertEqual(built_wa.get("description"), home_desc)
            checked_pages += 1

        # 2. All 24 canonical EN and ES game pages: <=60 title, 135-155 desc, head/OG/Twitter/JSON-LD parity
        for g in self.live_games:
            gid = g["id"]
            for lang, rel_path in (
                ("en", f"games/{gid}.html"),
                ("es", f"es/games/{gid}.html"),
            ):
                with open(os.path.join(ROOT_DIR, *rel_path.split("/")), encoding="utf-8") as f:
                    page_html = f.read()

                title = _get_title(page_html, rel_path)
                desc = _get_meta(page_html, "name", "description", rel_path)

                self.assertLessEqual(
                    len(title),
                    60,
                    f"{rel_path} <title> exceeds 60 chars ({len(title)}): {title}",
                )
                self.assertGreaterEqual(
                    len(desc),
                    135,
                    f"{rel_path} description below 135 chars ({len(desc)}): {desc}",
                )
                self.assertLessEqual(
                    len(desc),
                    155,
                    f"{rel_path} description exceeds 155 chars ({len(desc)}): {desc}",
                )
                self.assertEqual(_get_meta(page_html, "property", "og:title", rel_path), title)
                self.assertEqual(_get_meta(page_html, "name", "twitter:title", rel_path), title)
                self.assertEqual(_get_meta(page_html, "property", "og:description", rel_path), desc)
                self.assertEqual(
                    _get_meta(page_html, "name", "twitter:description", rel_path), desc
                )

                page_ld = json.loads(_extract_jsonld(page_html)[0])
                vg = next(n for n in page_ld["@graph"] if n.get("@type") == "VideoGame")
                meta_entry = seo_metadata[gid][lang]
                expected_vg_name = title.replace(" | Playmaker", "").strip()
                if rel_path == "es/games/player_chain.html":
                    self.assertTrue(
                        vg.get("name", "").startswith(expected_vg_name),
                        f"{rel_path} VideoGame.name should extend title prefix: {vg.get('name')}",
                    )
                else:
                    self.assertEqual(vg.get("name"), expected_vg_name, f"{rel_path} VideoGame.name")
                self.assertEqual(vg.get("description"), desc, f"{rel_path} VideoGame.description")

                # Verify parity with data/seo_metadata.json
                self.assertEqual(title, meta_entry["title"], f"{rel_path} vs seo_metadata title")
                self.assertEqual(
                    desc, meta_entry["description"], f"{rel_path} vs seo_metadata description"
                )
                self.assertEqual(vg.get("name"), meta_entry["jsonld"]["video_game_name"])
                self.assertEqual(
                    vg.get("description"), meta_entry["jsonld"]["video_game_description"]
                )

                # High-priority CTR phrasing invariants
                if rel_path == "es/games/played_with.html":
                    self.assertTrue(title.startswith("Jugó Con"))
                elif rel_path == "games/played_with.html":
                    self.assertIn("Played With", title)
                    self.assertIn("Football", title)
                elif rel_path in ("games/club_connect.html", "games/top_scorers.html"):
                    self.assertIn("Football", title)
                    self.assertNotIn("Soccer", title)

                checked_pages += 1

        self.assertEqual(checked_pages, 30, "Expected to verify all 30 core EN and ES pages")

    def test_supports_var_copy_accuracy_and_support_routes(self):
        """Verify supportsVar metadata matches VAR vs issue-reporting copy across templates, EN/ES game pages, and clean rewrites."""
        var_ids = {
            "top_scorers",
            "top_transfers",
            "player_chain",
            "passport_fc",
            "anyone_but",
            "this_and_that",
            "club_connect",
            "transfer_destination",
            "footy_grid",
        }
        non_var_ids = {
            "played_with",
            "linem_up",
            "teammates",
            "more_or_less",
            "career_flight",
        }
        self.assertEqual(
            var_ids | non_var_ids,
            {g["id"] for g in self.live_games},
            "All live games in games.json must be explicitly classified in var_ids or non_var_ids",
        )

        for g in self.live_games:
            gid = g["id"]
            self.assertIn("supportsVar", g, f"games.json entry '{gid}' missing supportsVar boolean")
            self.assertIsInstance(
                g["supportsVar"], bool, f"games.json '{gid}' supportsVar must be boolean"
            )
            expected_var = gid in var_ids
            self.assertEqual(
                g["supportsVar"], expected_var, f"Unexpected supportsVar value for {gid}"
            )

            targets = [
                ("en", f"templates/{gid}_template.html"),
                ("en", f"games/{gid}.html"),
                ("es", f"es/games/{gid}.html"),
            ]
            for lang, rel in targets:
                with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                    html = f.read()
                if rel.startswith("templates/"):
                    import fetch_daily

                    html = fetch_daily.expand_template_partials(html, g)
                art_m = re.search(
                    r"<article\b[^>]*>([\s\S]*?)</article>", html, flags=re.IGNORECASE
                )
                self.assertIsNotNone(art_m, f"{rel} missing <article>")
                art_text = _strip_tags(art_m.group(0))
                if g["supportsVar"]:
                    if lang == "en":
                        self.assertIn(
                            "VAR Verification", art_text, f"{rel} should describe VAR Verification"
                        )
                        self.assertNotIn(
                            "Fixed-answer puzzles do not use automated VAR appeals",
                            art_text,
                            f"{rel} must not claim fixed-answer / no VAR",
                        )
                    else:
                        self.assertIn(
                            "Verificación VAR", art_text, f"{rel} should describe Verificación VAR"
                        )
                        self.assertNotIn(
                            "Los retos de respuesta fija no usan VAR automático",
                            art_text,
                            f"{rel} must not claim fixed-answer / no VAR",
                        )
                else:
                    if lang == "en":
                        self.assertIn(
                            "Issue Reporting",
                            art_text,
                            f"{rel} non-VAR mode should describe Issue Reporting",
                        )
                        self.assertNotIn(
                            "automated VAR engine", art_text, f"{rel} must not claim automated VAR"
                        )
                    else:
                        self.assertIn(
                            "Reporte de Errores",
                            art_text,
                            f"{rel} non-VAR mode should describe Reporte de Errores",
                        )
                        self.assertNotIn(
                            "motor automatizado del VAR",
                            art_text,
                            f"{rel} must not claim automated VAR",
                        )

                # Every game page must include header report button and Report Bug footer link
                self.assertIn(
                    'data-action="open-feedback"', html, f"{rel} missing header report button"
                )
                self.assertIn(
                    "../report-bug.html", html, f"{rel} missing ../report-bug.html footer link"
                )

    def test_anyone_but_excluded_star_faq_and_no_leaked_tokens_in_game_html(self):
        """Verify Anyone But excluded-star FAQ parity, VAR list helper accuracy, and zero leaked internal tokens in game templates/pages."""
        from scripts.build_geo_surfaces import get_var_mode_lists

        var_en, fixed_en = get_var_mode_lists(self.live_games, lang="en")
        var_es, fixed_es = get_var_mode_lists(self.live_games, lang="es")
        self.assertEqual(len(var_en), 9)
        self.assertEqual(len(fixed_en), 5)
        self.assertEqual(len(var_es), 9)
        self.assertEqual(len(fixed_es), 5)
        self.assertIn("Transfer Destination", var_en)
        self.assertIn("Club Connect", var_en)
        self.assertIn("Played With", fixed_en)
        self.assertIn("More or Less", fixed_en)

        # Anyone But excluded-star FAQ parity across template, EN/ES compiled pages, and llms-full.txt
        for rel, required_phrase, forbidden_phrase in (
            (
                "templates/anyone_but_template.html",
                "without costing a life",
                "or the excluded star costs a life",
            ),
            (
                "games/anyone_but.html",
                "without costing a life",
                "or the excluded star costs a life",
            ),
            (
                "es/games/anyone_but.html",
                "sin restar vidas",
                "o la estrella excluida resta una vida",
            ),
            (
                "llms-full.txt",
                "without costing a life",
                "or the excluded star costs a life",
            ),
            (
                "llms-full.txt",
                "sin restar vidas",
                "o la estrella excluida resta una vida",
            ),
        ):
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                content = f.read()
            self.assertIn(required_phrase, content, f"{rel} missing '{required_phrase}'")
            self.assertNotIn(
                forbidden_phrase,
                content,
                f"{rel} still contains contradictory '{forbidden_phrase}'",
            )

        # Ban leaked engineering tokens and raw backticks in visible HTML of templates and EN/ES game pages
        banned_tokens = ("supportsVar", "day_offset=", "_d1.html", "`")
        for g in self.live_games:
            gid = g["id"]
            for rel in (
                f"templates/{gid}_template.html",
                f"games/{gid}.html",
                f"es/games/{gid}.html",
            ):
                with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                    raw = f.read()
                vis = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", " ", raw, flags=re.IGNORECASE)
                vis = re.sub(r"<style\b[^>]*>[\s\S]*?</style>", " ", vis, flags=re.IGNORECASE)
                vis = re.sub(r"<!--[\s\S]*?-->", " ", vis)
                vis = _strip_tags(vis)
                for tok in banned_tokens:
                    self.assertNotIn(
                        tok,
                        vis,
                        f"Visible HTML in {rel} leaked internal token {tok!r}",
                    )

        # Verify firebase.json clean support route 301 redirects (not HTTP 200 rewrites)
        with open(os.path.join(ROOT_DIR, "firebase.json"), encoding="utf-8") as f:
            fb = json.load(f)
        rewrites = fb.get("hosting", {}).get("rewrites", [])
        rewrite_sources = {r.get("source") for r in rewrites}
        redirects = fb.get("hosting", {}).get("redirects", [])
        redirect_map = {r.get("source"): (r.get("destination"), r.get("type")) for r in redirects}
        for src, dest in (
            ("/report-bug", "/report-bug.html"),
            ("/contact", "/contact.html"),
            ("/es/report-bug", "/es/report-bug.html"),
            ("/es/contact", "/es/contact.html"),
        ):
            self.assertNotIn(src, rewrite_sources, f"{src} must not be a rewrite")
            self.assertEqual(redirect_map.get(src), (dest, 301))

    def test_dynamic_mode_count_and_spanish_entity_parity(self):
        """Verify zero stale 10-mode claims, localized Spanish Organization.description, zero Lin'em Up on ES pages, and answers schema parity."""

        live_count = len(self.live_games)
        locs = build_geo_surfaces.read_sitemap_urls(ROOT_DIR)
        self.assertGreaterEqual(len(locs), 55)

        stale_mode_re = re.compile(
            r"(?:\b(?:all\s+)?(?:10|ten)\s+(?:daily|free|live|playmaker|game|browser|verified\s+transfermarkt|puzzles?|modes?|games?)|"
            r"\b(?:los\s+)?(?:10|diez)\s+(?:modos|juegos|retos|puzzles|bases|archivos|tablas)|"
            r"\b10-mode\b|\b10\s+daily\b|\b10\s+modes\b|\b10\s+modos\b|\b10\s+juegos\b)",
            re.IGNORECASE,
        )
        # League hub challenge cards render per-pack puzzle count pill badges (e.g. "10 PUZZLES"
        # for a league pack containing 10 puzzles), and Spanish league mode pages describe a
        # 10-puzzle Club Connect pack as "10 retos de clubes"; exclude only those pack-count
        # tokens on league pages from the site-wide stale 10-mode prose check.
        pack_badge_re = re.compile(
            r'<span[^>]*class="[^"]*rounded-full[^"]*"[^>]*>\s*\d+\s+PUZZLES?\s*</span>',
            re.IGNORECASE,
        )
        es_league_pack_count_re = re.compile(
            r"\b(?:los\s+)?10\s+retos\s+de\s+clubes\b|\b10\s+modos\s+instant[áâ]neos\b",
            re.IGNORECASE,
        )
        # Pass & Play surfaces accurately list the 10 Pass & Play modes (subset of 12 total
        # daily modes); exclude only explicit Pass & Play / Pasar y Jugar count phrases from the
        # site-wide stale 10-mode check so regressions to "10 daily modes" still fail CI.
        pnp_count_re = re.compile(
            r"\b(?:los\s+)?10\s+modos\s+(?:de\s+pasar\s+y\s+jugar|de\s+pasa\s+y\s+juega|2p|por\s+turnos)\b"
            r"|\b(?:all\s+)?10\s+(?:supported\s+)?(?:2-player\s+)?(?:pass\s+(?:&amp;|&)\s+play\s+(?:turn-based\s+)?(?:modes|football\s+trivia\s+boards)|2p\s+modes|turn-based\s+modes)\b"
            r"|\bpass\s+(?:&amp;|&)\s+play\b[^.<>]{0,90}?\b10\s+modes\b"
            r"|\b(?:10|ten)\s+modes\b[^.<>]{0,220}?\bpass\s+(?:&amp;|&)\s+play\b"
            r"|\b(?:pasar|pasa)\s+y\s+(?:jugar|juega)\b[^.<>]{0,110}?\b10\s+modos\b"
            r"|\b(?:10|diez)\s+modos\b[^.<>]{0,240}?\b(?:pasar|pasa)\s+y\s+(?:jugar|juega)\b",
            re.IGNORECASE,
        )
        pnp_allowed_surfaces = {
            "index.html",
            "es/index.html",
            "about.html",
            "es/about.html",
            "guides/index.html",
            "es/guias/index.html",
            "guides/daily-football-trivia-alternatives/index.html",
            "es/guias/alternativas-trivia-futbol-diaria/index.html",
            "guides/2-player-football-trivia/index.html",
            "es/guias/trivia-futbol-2-jugadores/index.html",
            "play/pass-and-play/index.html",
            "es/jugar/pasa-y-juega/index.html",
        }

        for loc in locs:
            rel = loc.replace(SITE_URL, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            fpath = os.path.join(ROOT_DIR, rel)
            with open(fpath, encoding="utf-8") as f:
                html = f.read()

            if live_count != 10:
                check_html = (
                    pack_badge_re.sub("", html)
                    if (rel.startswith("leagues/") or rel.startswith("es/ligas/"))
                    and "data-pack-total=" in html
                    else html
                )
                if rel.startswith(("es/ligas/", "pt/ligas/")):
                    check_html = es_league_pack_count_re.sub("", check_html)
                if rel in pnp_allowed_surfaces:
                    check_html = pnp_count_re.sub("", check_html)
                m = stale_mode_re.search(check_html)
                self.assertIsNone(
                    m,
                    f"{rel} contains stale 10-mode claim: '{m.group(0) if m else ''}' (live_count={live_count})",
                )
            if rel.startswith("es/"):
                self.assertNotIn(
                    "lin'em up",
                    html.lower(),
                    f"Spanish page {rel} must use 'Once Inicial' instead of 'Lin'em Up'",
                )

        with open(os.path.join(ROOT_DIR, "llms.txt"), encoding="utf-8") as f:
            llms_txt = f.read()
        if live_count != 10:
            check_llms = pnp_count_re.sub("", llms_txt)
            m = stale_mode_re.search(check_llms)
            self.assertIsNone(
                m,
                f"llms.txt contains stale 10-mode claim: '{m.group(0) if m else ''}'",
            )

        # Spanish Organization.description localization across all 5 Spanish trust/home pages
        for rel in (
            "es/index.html",
            "es/about.html",
            "es/contact.html",
            "es/privacy.html",
            "es/terms.html",
        ):
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                html = f.read()
            org_descs = []
            for raw in _extract_jsonld(html):
                block = json.loads(raw)
                nodes = block.get("@graph", [block]) if isinstance(block, dict) else block
                for node in nodes:
                    if isinstance(node, dict) and node.get("@type") == "Organization":
                        org_descs.append(node.get("description", ""))
            self.assertTrue(org_descs, f"{rel} missing Organization JSON-LD node")
            for desc in org_descs:
                self.assertIn(
                    str(live_count),
                    desc,
                    f"{rel} Organization.description missing live count {live_count}: {desc}",
                )
                self.assertNotIn(
                    "Independent free daily football trivia arcade",
                    desc,
                    f"{rel} Organization.description has English bleed: {desc}",
                )
                self.assertIn(
                    "modos de juego",
                    desc.lower(),
                    f"{rel} Organization.description must be in Spanish: {desc}",
                )

        # answers/index.html and es/respuestas/index.html CollectionPage.description vs ItemList.numberOfItems alignment
        from datetime import UTC, date, datetime, timedelta

        yesterday_utc = datetime.now(UTC).date() - timedelta(days=1)
        expected_answers_count = sum(
            1
            for g in self.live_games
            if not g.get("launchDate") or date.fromisoformat(str(g["launchDate"])) <= yesterday_utc
        )
        for rel in ("answers/index.html", "es/respuestas/index.html"):
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                html = f.read()
            blocks = [json.loads(raw) for raw in _extract_jsonld(html)]
            nodes = []
            for b in blocks:
                nodes.extend(b.get("@graph", [b]) if isinstance(b, dict) else b)
            cp = next(
                n for n in nodes if isinstance(n, dict) and n.get("@type") == "CollectionPage"
            )
            il = next(n for n in nodes if isinstance(n, dict) and n.get("@type") == "ItemList")
            num_items = il.get("numberOfItems")
            self.assertEqual(
                num_items,
                expected_answers_count,
                f"{rel} ItemList.numberOfItems={num_items} != {expected_answers_count}",
            )
            self.assertIn(
                str(num_items),
                cp.get("description", ""),
                f"{rel} CollectionPage.description must match ItemList.numberOfItems={num_items}: {cp.get('description')}",
            )

    def test_more_or_less_intent_copy_and_terms_12_mode_parity(self):
        """Verify More or Less Higher or Lower / Mayor o Menor copy and 12-mode Terms pages."""
        mol = next(g for g in self.live_games if g["id"] == "more_or_less")
        with open(os.path.join(ROOT_DIR, "data", "seo_metadata.json"), encoding="utf-8") as f:
            seo_meta = json.load(f)

        self.assertEqual(
            mol["title_es"],
            seo_meta["more_or_less"]["es"]["title"],
            "games.json more_or_less.title_es must match data/seo_metadata.json",
        )
        self.assertIn("higher or lower", mol["description"].lower())
        self.assertIn("higher or lower", mol["geoSummary"].lower())
        self.assertIn("mayor o menor", mol["title_es"].lower())
        self.assertIn("mayor o menor", mol["description_es"].lower())
        self.assertIn("mayor o menor", mol["geoSummary_es"].lower())

        with open(os.path.join(ROOT_DIR, "index.html"), encoding="utf-8") as f:
            en_home = f.read()
        with open(os.path.join(ROOT_DIR, "es", "index.html"), encoding="utf-8") as f:
            es_home = f.read()
        self.assertIn("higher or lower", en_home.lower())
        self.assertIn("mayor o menor", es_home.lower())

        with open(os.path.join(ROOT_DIR, "terms.html"), encoding="utf-8") as f:
            en_terms = f.read()
        with open(os.path.join(ROOT_DIR, "es", "terms.html"), encoding="utf-8") as f:
            es_terms = f.read()
        self.assertIn("all 12 live game modes", en_terms)
        self.assertNotIn("all 11 live game modes", en_terms)
        self.assertIn("More or Less", en_terms)
        self.assertIn("nuestros 12 modos de juego", es_terms)
        self.assertNotIn("nuestros 11 modos de juego", es_terms)
        self.assertIn("Más o Menos", es_terms)

    def test_all_72_canonical_pages_unified_jsonld_graph_dates_breadcrumbs_and_footer_parity(self):
        """Verify all 72 sitemap pages have canonical #organization/#website nodes, 0 unresolved @ids, synchronized dates, 3-level guide breadcrumbs, and fact-check footer parity."""
        import xml.etree.ElementTree as ET

        org_id = f"{SITE_URL}/#organization"
        date_re = re.compile(r"^\d{4}-\d{2}-\d{2}$")

        # 1. Verify FOOTER_HUB_LINKS includes localized fact-check guide in EN and ES
        self.assertIn(
            ("/guides/transfer-trivia-fact-check/", "Transfer Fact-Check"),
            build_geo_surfaces.FOOTER_HUB_LINKS["en"],
        )
        self.assertIn(
            ("/es/guias/verificacion-datos-fichajes/", "Verificación de Fichajes"),
            build_geo_surfaces.FOOTER_HUB_LINKS["es"],
        )

        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        url_entries = []
        for child_name in ("sitemap-core.xml", "sitemap-archive.xml"):
            tree = ET.parse(os.path.join(ROOT_DIR, child_name))
            url_entries.extend(
                (
                    u.findtext("sm:loc", default="", namespaces=ns).strip(),
                    u.findtext("sm:lastmod", default="", namespaces=ns).strip(),
                )
                for u in tree.getroot().findall("sm:url", ns)
            )
        dated_dirs = [
            d
            for d in os.listdir(os.path.join(ROOT_DIR, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(ROOT_DIR, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "pt", "respostas", d, "index.html"))
        ]
        expected_total_urls = 647 + 3 * len(dated_dirs)
        self.assertEqual(
            len(url_entries),
            expected_total_urls,
            f"Expected {expected_total_urls} canonical sitemap URLs, found {len(url_entries)}",
        )

        def _collect_ids(obj, defined, referenced):
            if isinstance(obj, list):
                for item in obj:
                    _collect_ids(item, defined, referenced)
            elif isinstance(obj, dict):
                if "@id" in obj and len(obj) == 1:
                    referenced.add(obj["@id"])
                else:
                    if "@id" in obj:
                        defined.add(obj["@id"])
                    for key, val in obj.items():
                        if key != "@id":
                            _collect_ids(val, defined, referenced)

        guide_articles = {
            "guides/football-wordle-games/index.html": f"{SITE_URL}/guides/",
            "es/guias/juegos-wordle-futbol/index.html": f"{SITE_URL}/es/guias/",
            "guides/how-to-play/index.html": f"{SITE_URL}/guides/",
            "es/guias/como-jugar/index.html": f"{SITE_URL}/es/guias/",
            "guides/transfer-trivia-fact-check/index.html": f"{SITE_URL}/guides/",
            "es/guias/verificacion-datos-fichajes/index.html": f"{SITE_URL}/es/guias/",
            "guides/more-or-less-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-mas-o-menos/index.html": f"{SITE_URL}/es/guias/",
            "guides/transfer-destination-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-destino-de-fichaje/index.html": f"{SITE_URL}/es/guias/",
            "guides/linem-up-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-once-inicial/index.html": f"{SITE_URL}/es/guias/",
            "guides/top-transfers-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-top-fichajes/index.html": f"{SITE_URL}/es/guias/",
            "guides/club-connect-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-conexion-de-clubes/index.html": f"{SITE_URL}/es/guias/",
            "guides/player-chain-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-cadena-de-jugadores/index.html": f"{SITE_URL}/es/guias/",
            "guides/teammates-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-companeros/index.html": f"{SITE_URL}/es/guias/",
            "guides/top-scorers-strategy/index.html": f"{SITE_URL}/guides/",
            "es/guias/estrategia-maximos-goleadores/index.html": f"{SITE_URL}/es/guias/",
            "guides/daily-football-trivia-alternatives/index.html": f"{SITE_URL}/guides/",
            "es/guias/alternativas-trivia-futbol-diaria/index.html": f"{SITE_URL}/es/guias/",
        }

        collection_page_count = 0
        footer_bar_count = 0

        for loc, lastmod in url_entries:
            rel = loc.replace(SITE_URL, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            fpath = os.path.join(ROOT_DIR, rel)
            self.assertTrue(os.path.exists(fpath), f"Missing sitemap page: {rel}")
            with open(fpath, encoding="utf-8") as f:
                html = f.read()

            ld_blocks = _extract_jsonld(html)
            self.assertGreaterEqual(len(ld_blocks), 1, f"{rel} missing JSON-LD script block")

            defined_ids = set()
            referenced_ids = set()
            all_nodes = []
            date_published_vals = []
            date_modified_vals = []

            for raw in ld_blocks:
                parsed = json.loads(raw)
                _collect_ids(parsed, defined_ids, referenced_ids)
                nodes = parsed.get("@graph", [parsed]) if isinstance(parsed, dict) else []
                for node in nodes:
                    if isinstance(node, dict):
                        all_nodes.append(node)
                        if "datePublished" in node:
                            date_published_vals.append(node["datePublished"])
                        if "dateModified" in node:
                            date_modified_vals.append(node["dateModified"])

            # Canonical #organization & locale-scoped #website nodes defined and 0 unresolved @id refs
            expected_website_id = (
                jsonld_graph.get_website_id("es")
                if rel.startswith("es/")
                else (
                    jsonld_graph.get_website_id("pt")
                    if rel.startswith("pt/")
                    else jsonld_graph.get_website_id("en")
                )
            )
            self.assertIn(org_id, defined_ids, f"{rel} missing canonical {org_id} node")
            self.assertIn(
                expected_website_id,
                defined_ids,
                f"{rel} missing canonical {expected_website_id} node",
            )
            dangling = referenced_ids - defined_ids
            self.assertEqual(dangling, set(), f"{rel} has unresolved @id references: {dangling}")

            # Synchronized datePublished & dateModified matching sitemap.xml <lastmod>
            self.assertTrue(date_published_vals, f"{rel} missing JSON-LD datePublished")
            self.assertTrue(date_modified_vals, f"{rel} missing JSON-LD dateModified")
            for dp in date_published_vals:
                self.assertRegex(str(dp), date_re, f"{rel} invalid datePublished: {dp}")
            for dm in date_modified_vals:
                self.assertRegex(str(dm), date_re, f"{rel} invalid dateModified: {dm}")
                self.assertEqual(
                    dm,
                    lastmod,
                    f"{rel} JSON-LD dateModified ({dm}) != sitemap.xml lastmod ({lastmod})",
                )

            # CollectionPage hubs declare @id, mainEntity, publisher, and breadcrumb
            for node in all_nodes:
                if node.get("@type") == "CollectionPage":
                    collection_page_count += 1
                    for req_key in ("@id", "mainEntity", "publisher", "breadcrumb"):
                        self.assertIn(
                            req_key,
                            node,
                            f"{rel} CollectionPage missing required field '{req_key}'",
                        )
                    self.assertEqual(
                        node.get("publisher"),
                        {"@id": org_id},
                        f"{rel} CollectionPage.publisher must reference {org_id}",
                    )

            # All 6 guide articles emit 3-level BreadcrumbList through /guides/ or /es/guias/
            if rel in guide_articles:
                bc = next((n for n in all_nodes if n.get("@type") == "BreadcrumbList"), None)
                self.assertIsNotNone(bc, f"{rel} missing BreadcrumbList")
                items = bc.get("itemListElement", [])
                self.assertEqual(
                    len(items),
                    3,
                    f"{rel} guide BreadcrumbList must have 3 levels, got {len(items)}",
                )
                self.assertEqual(
                    items[1].get("item"),
                    guide_articles[rel],
                    f"{rel} level-2 breadcrumb must point to {guide_articles[rel]}",
                )

            # All 36 footer-bar pages include localized Transfer Fact-Check link
            if any(
                marker in html
                for marker in (
                    "GEO:HOME_FOOTER_LINKS_START",
                    "GEO:GAME_FOOTER_LINKS_START",
                    "GEO:LEGAL_FOOTER_LINKS_START",
                )
            ):
                footer_bar_count += 1
                expected_fc_href = (
                    "/pt/about.html"
                    if rel.startswith("pt/")
                    else "/es/guias/verificacion-datos-fichajes/"
                    if rel.startswith("es/")
                    else "/guides/transfer-trivia-fact-check/"
                )
                self.assertIn(
                    f'href="{expected_fc_href}"',
                    html,
                    f"{rel} footer bar missing link to {expected_fc_href}",
                )

        expected_collection_pages = 213 + 3 * len(dated_dirs)
        self.assertEqual(
            collection_page_count,
            expected_collection_pages,
            f"Expected {expected_collection_pages} CollectionPage hubs across sitemap, found {collection_page_count}",
        )
        self.assertEqual(
            footer_bar_count,
            387,
            f"Expected 387 footer-bar pages across sitemap, found {footer_bar_count}",
        )

    def test_load_seo_metadata_shared_cache_and_strict_missing_behavior(self):
        self.assertFalse(
            hasattr(fetch_daily, "_CACHED_SEO_METADATA"),
            "fetch_daily must not define a duplicate _CACHED_SEO_METADATA cache",
        )

        # Shared default cache between build_geo_surfaces and fetch_daily
        with mock.patch.object(build_geo_surfaces, "_CACHED_SEO_METADATA", None):
            geo_meta = build_geo_surfaces.load_seo_metadata()
            daily_meta = fetch_daily.load_seo_metadata()
            self.assertIs(
                geo_meta,
                daily_meta,
                "build_geo_surfaces and fetch_daily must share one cached SEO metadata object",
            )
            self.assertIs(build_geo_surfaces._CACHED_SEO_METADATA, geo_meta)

        # Missing default file: strict=False returns {} without populating cache,
        # so a subsequent strict=True call still raises FileNotFoundError
        with tempfile.TemporaryDirectory() as empty_dir:
            with (
                mock.patch.object(build_geo_surfaces, "_CACHED_SEO_METADATA", None),
                mock.patch.object(build_geo_surfaces, "_ROOT_DIR", empty_dir),
            ):
                self.assertEqual(build_geo_surfaces.load_seo_metadata(), {})
                self.assertIsNone(
                    build_geo_surfaces._CACHED_SEO_METADATA,
                    "strict=False missing-file fallback must not populate _CACHED_SEO_METADATA",
                )
                with self.assertRaises(FileNotFoundError):
                    build_geo_surfaces.load_seo_metadata(strict=True)
                with self.assertRaises(FileNotFoundError):
                    fetch_daily.load_seo_metadata()

            # Explicit root_dir / path missing behavior
            missing_path = os.path.join(empty_dir, "missing_seo.json")
            self.assertEqual(build_geo_surfaces.load_seo_metadata(root_dir=empty_dir), {})
            self.assertEqual(build_geo_surfaces.load_seo_metadata(path=missing_path), {})
            with self.assertRaises(FileNotFoundError):
                build_geo_surfaces.load_seo_metadata(root_dir=empty_dir, strict=True)
            with self.assertRaises(FileNotFoundError):
                fetch_daily.load_seo_metadata(path=missing_path)

    def test_build_game_jsonld_fallback_for_unregistered_game_cfg(self):
        synthetic_cfg = {
            "id": "synthetic_unregistered_mode",
            "name": "Synthetic Mode",
            "name_es": "Modo Sintético",
            "title_es": "Modo Sintético — Trivia Diaria | Playmaker",
            "geoSummary": "Guess synthetic football trivia puzzles daily.",
            "geoSummary_es": "Adivina retos sintéticos de trivia de fútbol cada día.",
            "launchDate": "2026-07-01",
            "howToSteps": [
                {"name": "Step 1", "text": "Read the clue."},
                {"name": "Step 2", "text": "Type a player name."},
                {"name": "Step 3", "text": "Submit your guess."},
            ],
            "howToSteps_es": [
                {"name": "Paso 1", "text": "Lee la pista."},
                {"name": "Paso 2", "text": "Escribe un futbolista."},
                {"name": "Paso 3", "text": "Envía tu respuesta."},
            ],
            "faqs": [
                {"question": "What is Synthetic Mode?", "answer": "A synthetic test mode."},
            ],
            "faqs_es": [
                {"question": "¿Qué es Modo Sintético?", "answer": "Un modo de prueba sintético."},
            ],
        }

        with self.assertRaises(ValueError):
            build_geo_surfaces.build_game_jsonld_from_registry("synthetic_unregistered_mode", "en")

        expected_types = {
            "Organization",
            "WebSite",
            "VideoGame",
            "BreadcrumbList",
            "HowTo",
            "FAQPage",
        }
        for lang, expected_url, expected_vg_name in [
            (
                "en",
                f"{SITE_URL}/games/synthetic_unregistered_mode.html",
                "Synthetic Mode — Daily Football Trivia Game",
            ),
            (
                "es",
                f"{SITE_URL}/es/games/synthetic_unregistered_mode.html",
                "Modo Sintético — Trivia Diaria",
            ),
        ]:
            payload = build_geo_surfaces.build_game_jsonld(
                synthetic_cfg, lang=lang, date_modified="2026-07-15"
            )
            graph = payload.get("@graph", [])
            self.assertEqual({n.get("@type") for n in graph}, expected_types)
            vg = next(n for n in graph if n.get("@type") == "VideoGame")
            self.assertEqual(vg["name"], expected_vg_name)
            self.assertEqual(vg["url"], expected_url)
            self.assertEqual(vg["inLanguage"], lang)
            self.assertEqual(vg["datePublished"], "2026-07-01")
            self.assertEqual(vg["dateModified"], "2026-07-15")
            self.assertEqual(vg["publisher"], {"@id": f"{SITE_URL}/#organization"})

    def test_freshness_config_consistency_across_about_llms_and_org_schema(self):
        """Verify data/freshness_config.json is consistent across about.html, es/about.html, llms.txt, llms-full.txt, and Organization.description."""

        from scripts import jsonld_graph

        cfg_path = os.path.join(ROOT_DIR, "data", "freshness_config.json")
        self.assertTrue(os.path.exists(cfg_path), "data/freshness_config.json must exist")
        cfg = jsonld_graph.load_freshness_config(root_dir=ROOT_DIR)

        self.assertEqual(cfg["daily_puzzle_cadence"]["reset_time_utc"], "00:00 UTC")
        self.assertEqual(cfg["editorial_review"]["en"], "December 2026")
        self.assertEqual(cfg["editorial_review"]["es"], "diciembre de 2026")
        self.assertEqual(cfg["dataset_cutoff"]["default"]["en"], "June 2026")
        self.assertEqual(cfg["dataset_cutoff"]["default"]["es"], "junio de 2026")
        self.assertEqual(cfg["dataset_cutoff"]["mode_overrides"]["more_or_less"]["en"], "June 2026")
        self.assertEqual(
            cfg["dataset_cutoff"]["mode_overrides"]["more_or_less"]["es"], "junio de 2026"
        )

        # about.html and es/about.html must separate daily cadence, editorial review, and Transfermarkt cutoff
        with open(os.path.join(ROOT_DIR, "about.html"), encoding="utf-8") as f:
            about_en = f.read()
        with open(os.path.join(ROOT_DIR, "es", "about.html"), encoding="utf-8") as f:
            about_es = f.read()

        self.assertNotIn("Updated December 2026", about_en)
        self.assertIn("Editorial Review: December 2026", about_en)
        self.assertIn("00:00 UTC", about_en)
        self.assertIn("June 2026", about_en)
        self.assertNotIn("September 2025", about_en)

        self.assertNotIn("Actualizado diciembre de 2026", about_es)
        self.assertIn("Revisión editorial: diciembre de 2026", about_es)
        self.assertIn("00:00 UTC", about_es)
        self.assertIn("junio de 2026", about_es)
        self.assertNotIn("septiembre de 2025", about_es)

        # llms.txt and llms-full.txt must reflect both daily 00:00 UTC cadence and verified cutoffs
        for fname in ("llms.txt", "llms-full.txt"):
            with open(os.path.join(ROOT_DIR, fname), encoding="utf-8") as f:
                txt = f.read()
            self.assertIn("00:00 UTC", txt, f"{fname} missing 00:00 UTC daily cadence")
            self.assertIn("June 2026", txt, f"{fname} missing June 2026 cutoff")
            self.assertNotIn(
                "September 2025", txt, f"{fname} should not reference stale September 2025 cutoff"
            )
            self.assertIn("December 2026", txt, f"{fname} missing December 2026 editorial review")

        # Organization.description across all canonical pages must match build_org_description()
        expected_org_en = jsonld_graph.build_org_description(self.games, lang="en")
        expected_org_es = jsonld_graph.build_org_description(self.games, lang="es")
        expected_org_pt = jsonld_graph.build_org_description(self.games, lang="pt")
        for loc in build_geo_surfaces.read_sitemap_urls(ROOT_DIR):
            rel = loc.replace(SITE_URL, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                html_text = f.read()
            ld_blocks = _extract_jsonld(html_text)
            org_node = None
            for raw in ld_blocks:
                parsed = json.loads(raw)
                for node in parsed.get("@graph", [parsed]):
                    if isinstance(node, dict) and node.get("@type") == "Organization":
                        org_node = node
                        break
            self.assertIsNotNone(org_node, f"{rel} missing Organization JSON-LD node")
            if rel.startswith("pt/"):
                expected_desc = expected_org_pt
            elif rel.startswith("es/"):
                expected_desc = expected_org_es
            else:
                expected_desc = expected_org_en
            self.assertEqual(
                org_node.get("description"),
                expected_desc,
                f"{rel} Organization.description out of sync with freshness_config.json",
            )

    def test_all_templates_have_empty_jsonld_markers(self):
        """Verify all 14 templates/*_template.html contain empty GEO:JSONLD markers with zero static JSON-LD scripts."""
        self.assertEqual(len(self.live_games), 14, "Expected 14 live games")
        for g in self.live_games:
            gid = g["id"]
            rel = f"templates/{gid}_template.html"
            fpath = os.path.join(ROOT_DIR, rel)
            self.assertTrue(os.path.exists(fpath), f"Missing template: {rel}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            start_marker = "<!-- GEO:JSONLD_START -->"
            end_marker = "<!-- GEO:JSONLD_END -->"
            start_idx = content.find(start_marker)
            end_idx = content.find(end_marker)
            self.assertNotEqual(start_idx, -1, f"{rel} missing {start_marker}")
            self.assertNotEqual(end_idx, -1, f"{rel} missing {end_marker}")
            self.assertLess(start_idx, end_idx, f"{rel} {start_marker} must precede {end_marker}")

            between = content[start_idx + len(start_marker) : end_idx]
            self.assertNotIn(
                'type="application/ld+json"',
                between,
                f"{rel} must not contain static JSON-LD between GEO:JSONLD markers",
            )
            self.assertEqual(
                between.strip(),
                "",
                f"{rel} GEO:JSONLD marker pair must be empty, found: {between!r}",
            )
            self.assertEqual(
                len(_extract_jsonld(content)),
                0,
                f'{rel} must contain zero <script type="application/ld+json"> blocks',
            )

    def test_sync_game_template_clears_jsonld_and_requires_markers(self):
        """Verify sync_game_template clears content between GEO:JSONLD markers and raises ValueError when markers are missing."""
        import tempfile

        game_cfg = self.live_games[0]
        with tempfile.TemporaryDirectory() as tmpdir:
            valid_tpl = os.path.join(tmpdir, "valid_template.html")
            with open(valid_tpl, "w", encoding="utf-8") as f:
                f.write(
                    "<head>\n"
                    "    <!-- GEO:JSONLD_START -->\n"
                    '    <script type="application/ld+json">{"@type": "VideoGame"}</script>\n'
                    "<!-- GEO:JSONLD_END -->\n"
                    "</head>\n"
                    "<body>\n"
                    "<!-- GEO:ARTICLE_START -->\nold\n<!-- GEO:ARTICLE_END -->\n"
                    "<!-- GEO:HOWTO_FAQ_START -->\nold\n<!-- GEO:HOWTO_FAQ_END -->\n"
                    "</body>\n"
                )

            build_geo_surfaces.sync_game_template(
                game_cfg, valid_tpl, games=self.games, root_dir=ROOT_DIR
            )
            with open(valid_tpl, encoding="utf-8") as f:
                synced = f.read()
            self.assertIn("<!-- GEO:JSONLD_START -->\n<!-- GEO:JSONLD_END -->", synced)
            self.assertEqual(len(_extract_jsonld(synced)), 0)

            missing_markers_tpl = os.path.join(tmpdir, "missing_markers_template.html")
            with open(missing_markers_tpl, "w", encoding="utf-8") as f:
                f.write(
                    "<head></head>\n"
                    "<body>\n"
                    "<!-- GEO:ARTICLE_START -->\nold\n<!-- GEO:ARTICLE_END -->\n"
                    "<!-- GEO:HOWTO_FAQ_START -->\nold\n<!-- GEO:HOWTO_FAQ_END -->\n"
                    "</body>\n"
                )

            with self.assertRaises(ValueError):
                build_geo_surfaces.sync_game_template(
                    game_cfg, missing_markers_tpl, games=self.games, root_dir=ROOT_DIR
                )

    def test_llms_txt_128_sitemap_url_parity_and_dynamic_llms_full_counts(self):
        """Verify llms-full.txt covers all canonical sitemap URLs while llms.txt stays under 10,240 bytes with core URLs and directory pointers."""
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_ROUTES

        sitemap_urls = build_geo_surfaces.read_sitemap_urls(ROOT_DIR)
        dated_dirs_now = [
            d
            for d in os.listdir(os.path.join(ROOT_DIR, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(ROOT_DIR, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "pt", "respostas", d, "index.html"))
        ]
        self.assertEqual(len(sitemap_urls), 647 + 3 * len(dated_dirs_now))

        llms_path = os.path.join(ROOT_DIR, "llms.txt")
        with open(llms_path, encoding="utf-8") as f:
            llms_txt = f.read()
        with open(os.path.join(ROOT_DIR, "llms-full.txt"), encoding="utf-8") as f:
            llms_full_txt = f.read()

        # llms.txt must remain a concise directory manifest under 10,240 bytes
        llms_bytes = len(llms_txt.encode("utf-8"))
        self.assertLess(
            llms_bytes,
            10240,
            f"llms.txt must stay under 10,240 bytes (got {llms_bytes} bytes)",
        )

        url_re = re.compile(r"https://playmaker\.best[^\s|)>]*")
        llms_urls = set(url_re.findall(llms_txt))
        llms_full_urls = set(url_re.findall(llms_full_txt))

        missing_from_llms_full = [u for u in sitemap_urls if u not in llms_full_urls]
        self.assertEqual(
            missing_from_llms_full,
            [],
            f"llms-full.txt missing canonical sitemap URLs: {missing_from_llms_full}",
        )

        # llms.txt must retain primary hubs, play modifier hubs, directory pointers, locale prefix matrix, and all 12 consolidated game paths
        required_llms_urls = [
            f"{SITE_URL}/",
            f"{SITE_URL}/es/",
            f"{SITE_URL}/pt/",
            f"{SITE_URL}/about.html",
            f"{SITE_URL}/es/about.html",
            f"{SITE_URL}/marketing.html",
            f"{SITE_URL}/es/marketing.html",
            f"{SITE_URL}/leagues/",
            f"{SITE_URL}/es/ligas/",
            f"{SITE_URL}/clubs/",
            f"{SITE_URL}/es/clubes/",
            f"{SITE_URL}/nations/",
            f"{SITE_URL}/es/selecciones/",
            f"{SITE_URL}/answers/",
            f"{SITE_URL}/es/respuestas/",
            f"{SITE_URL}/llms-full.txt",
            f"{SITE_URL}/sitemap.xml",
            f"{SITE_URL}/sitemap-core.xml",
            f"{SITE_URL}/sitemap-archive.xml",
            f"{SITE_URL}/play/pass-and-play/",
            f"{SITE_URL}/es/jugar/pasa-y-juega/",
            f"{SITE_URL}/play/online-challenge/",
            f"{SITE_URL}/es/jugar/reto-online/",
            f"{SITE_URL}/play/practice/",
            f"{SITE_URL}/es/jugar/practica/",
        ]
        missing_from_llms = [u for u in required_llms_urls if u not in llms_urls]
        self.assertEqual(
            missing_from_llms,
            [],
            f"llms.txt missing required core or directory URLs: {missing_from_llms}",
        )
        for prefix_pattern in (
            "`/games/<id>.html`",
            "`/es/games/<id>.html`",
            "`/pt/games/<id>.html`",
        ):
            self.assertIn(
                prefix_pattern,
                llms_txt,
                f"llms.txt missing locale game URL pattern: {prefix_pattern}",
            )
        self.assertNotIn("{", llms_txt, "llms.txt must not contain bash brace globs ('{')")
        self.assertNotIn("}", llms_txt, "llms.txt must not contain bash brace globs ('}')")
        for g in self.live_games:
            gid = g["id"]
            for canonical_url in (
                f"{SITE_URL}/games/{gid}.html",
                f"{SITE_URL}/es/games/{gid}.html",
                f"{SITE_URL}/pt/games/{gid}.html",
            ):
                self.assertIn(
                    canonical_url,
                    llms_urls,
                    f"llms.txt missing canonical game URL for {gid}: {canonical_url}",
                )

        # Explicitly confirm all curated league-mode URLs are present in llms-full.txt
        for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
            self.assertIn(f"{SITE_URL}{en_path}", llms_full_txt)
            self.assertIn(f"{SITE_URL}{es_path}", llms_full_txt)

        # Confirm dynamic count computation matches sitemap.xml and rejects stale hardcoded numbers
        dated_dirs = sorted(
            d
            for d in os.listdir(os.path.join(ROOT_DIR, "answers"))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)
            and os.path.isfile(os.path.join(ROOT_DIR, "answers", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "es", "respuestas", d, "index.html"))
            and os.path.isfile(os.path.join(ROOT_DIR, "pt", "respostas", d, "index.html"))
        )
        expected_dated_urls = len(dated_dirs) * 3
        expected_core_urls = 647
        expected_total_urls = expected_core_urls + expected_dated_urls
        total_urls, core_urls, dated_urls = build_geo_surfaces.compute_canonical_sitemap_counts(
            self.games, root_dir=ROOT_DIR
        )
        self.assertEqual(
            (total_urls, core_urls, dated_urls),
            (expected_total_urls, expected_core_urls, expected_dated_urls),
        )
        self.assertIn(
            f"{expected_total_urls} canonical EN/ES URLs: {expected_core_urls} core pages + {expected_dated_urls} rolling dated answer archives",
            llms_full_txt,
        )
        self.assertNotIn("118 canonical EN/ES URLs", llms_full_txt)

        # Confirm _resolve_dated_archive_dates does not cap at 7 when >7 retained dates exist on disk
        with tempfile.TemporaryDirectory() as tmpdir:
            sample_dates = [f"2026-12-{day:02d}" for day in range(1, 13)]
            for d_str in sample_dates:
                for rel in (
                    os.path.join("answers", d_str),
                    os.path.join("es", "respuestas", d_str),
                ):
                    p = os.path.join(tmpdir, rel)
                    os.makedirs(p, exist_ok=True)
                    with open(os.path.join(p, "index.html"), "w", encoding="utf-8") as f:
                        f.write("<html></html>")
            resolved = build_geo_surfaces._resolve_dated_archive_dates(root_dir=tmpdir)
            self.assertEqual(resolved, sorted(sample_dates, reverse=True))
            tot_tmp, core_tmp, dated_tmp = build_geo_surfaces.compute_canonical_sitemap_counts(
                self.games, root_dir=tmpdir
            )
            self.assertEqual((tot_tmp, core_tmp, dated_tmp), (647 + 36, 647, 36))

        # Confirm multiplayer, Open Challenge, calendar reminders, PNG scorecards, and 2-player guide are surfaced
        for surface_name, surface_txt in (("llms.txt", llms_txt), ("llms-full.txt", llms_full_txt)):
            for token in (
                "2-Player Pass & Play",
                "Open Challenge",
                "200",
                ".ics",
                "PNG",
                f"{SITE_URL}/guides/2-player-football-trivia/",
                f"{SITE_URL}/es/guias/trivia-futbol-2-jugadores/",
            ):
                self.assertIn(
                    token,
                    surface_txt,
                    f"{surface_name} must document {token!r}",
                )

        # Removing one live game must dynamically decrement total and core counts by 3 (EN, ES, PT)
        fewer_games = self.live_games[:-1]
        rendered_fewer = build_geo_surfaces.render_llms_full_txt(fewer_games, root_dir=ROOT_DIR)
        self.assertIn(
            f"{expected_total_urls - 3} canonical EN/ES URLs: {expected_core_urls - 3} core pages + {expected_dated_urls} rolling dated answer archives",
            rendered_fewer,
        )

    def test_league_mode_pages_emit_accurate_playmode_and_number_of_players(self):
        """Verify all 24 EN/ES curated league-mode pages emit accurate VideoGame playMode and numberOfPlayers."""
        from scripts.build_league_mode_pages import PROMOTED_LEAGUE_MODE_PAIRS

        games_by_id = {g["id"]: g for g in self.games}
        for spec in PROMOTED_LEAGUE_MODE_PAIRS:
            supports_pnp = bool(games_by_id[spec["game_id"]].get("supportsPassAndPlay"))
            expected_play_mode = ["SinglePlayer", "MultiPlayer"] if supports_pnp else "SinglePlayer"
            expected_num_players = {
                "@type": "QuantitativeValue",
                "minValue": 1,
                "maxValue": 2 if supports_pnp else 1,
            }
            for rel_path in (spec["en_path"], spec["es_path"]):
                full_path = os.path.join(ROOT_DIR, rel_path.lstrip("/"), "index.html")
                with open(full_path, encoding="utf-8") as f:
                    html_text = f.read()
                m = re.search(
                    r'<script\s+type="application/ld\+json">(.*?)</script>',
                    html_text,
                    re.S,
                )
                self.assertIsNotNone(m, f"Missing JSON-LD in {rel_path}")
                graph = json.loads(m.group(1)).get("@graph", [])
                vg = next((n for n in graph if n.get("@type") == "VideoGame"), None)
                self.assertIsNotNone(vg, f"Missing VideoGame node in {rel_path}")
                self.assertEqual(
                    vg.get("playMode"),
                    expected_play_mode,
                    f"{rel_path} VideoGame.playMode mismatch",
                )
                self.assertEqual(
                    vg.get("numberOfPlayers"),
                    expected_num_players,
                    f"{rel_path} VideoGame.numberOfPlayers mismatch",
                )

    def test_about_pages_emit_localized_dataset_jsonld(self):
        """Verify about.html and es/about.html emit localized schema.org/Dataset JSON-LD linked to #organization."""
        for rel_path, expected_lang, expected_cutoff, expected_mol in (
            ("about.html", "en", "June 2026", "June 2026"),
            ("es/about.html", "es", "junio de 2026", "junio de 2026"),
        ):
            with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
                html_text = f.read()
            blocks = _extract_jsonld(html_text)
            self.assertGreaterEqual(len(blocks), 1, f"{rel_path} missing JSON-LD")
            graph = json.loads(blocks[0]).get("@graph", [])
            dataset_nodes = [
                n for n in graph if isinstance(n, dict) and n.get("@type") == "Dataset"
            ]
            self.assertEqual(
                len(dataset_nodes),
                1,
                f"{rel_path} must contain exactly 1 Dataset JSON-LD node",
            )
            ds = dataset_nodes[0]
            self.assertEqual(ds.get("@id"), f"{SITE_URL}/#dataset")
            self.assertEqual(ds.get("inLanguage"), expected_lang)
            self.assertEqual(ds.get("creator"), {"@id": f"{SITE_URL}/#organization"})
            self.assertEqual(ds.get("publisher"), {"@id": f"{SITE_URL}/#organization"})
            self.assertIn("transfermarkt", json.dumps(ds.get("isBasedOn", {})).lower())
            self.assertEqual(
                ds.get("license"),
                f"{SITE_URL}/es/terms.html" if expected_lang == "es" else f"{SITE_URL}/terms.html",
            )
            self.assertRegex(ds.get("temporalCoverage", ""), r"^\d{4}/\d{4}-\d{2}$")
            self.assertEqual(ds.get("temporalCoverage"), "1990/2026-06")
            self.assertIn(expected_cutoff, ds.get("description", ""))
            self.assertIn(expected_mol, ds.get("description", ""))
            self.assertIn("2026-06", ds.get("description", ""))
            self.assertRegex(ds.get("dateModified", ""), r"^\d{4}-\d{2}-\d{2}$")
            self.assertGreaterEqual(len(ds.get("variableMeasured", [])), 4)

    def test_homepage_webapplication_nodes_include_localized_description(self):
        """Verify both index.html and es/index.html emit non-empty localized description on WebApplication."""
        for rel_path, expected_lang, expected_token in (
            ("index.html", "en", "trivia"),
            ("es/index.html", "es", "fútbol"),
        ):
            with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
                html_text = f.read()
            blocks = _extract_jsonld(html_text)
            self.assertGreaterEqual(len(blocks), 1, f"{rel_path} missing JSON-LD")
            graph = json.loads(blocks[0]).get("@graph", [])
            web_apps = [
                n for n in graph if isinstance(n, dict) and n.get("@type") == "WebApplication"
            ]
            self.assertEqual(len(web_apps), 1, f"{rel_path} must emit 1 WebApplication node")
            desc = (web_apps[0].get("description") or "").strip()
            self.assertTrue(desc, f"{rel_path} WebApplication missing non-empty description")
            self.assertEqual(web_apps[0].get("inLanguage"), expected_lang)
            self.assertIn(expected_token, desc.lower())

    def test_all_games_json_modes_linked_in_sitewide_footers_and_registry(self):
        """Verify every live mode in games.json has a registered strategy guide linked from the guides hub, and sitewide footers link the guides directory hub."""
        live_ids = {g["id"] for g in self.live_games}
        self.assertEqual(
            set(build_geo_surfaces.MODE_STRATEGY_GUIDES.keys()),
            live_ids,
            "MODE_STRATEGY_GUIDES must cover every live mode in games.json",
        )

        en_footer_hrefs = {href for href, _ in build_geo_surfaces.FOOTER_HUB_LINKS["en"]}
        es_footer_hrefs = {href for href, _ in build_geo_surfaces.FOOTER_HUB_LINKS["es"]}
        self.assertIn("/guides/", en_footer_hrefs, "FOOTER_HUB_LINKS['en'] missing /guides/")
        self.assertIn("/es/guias/", es_footer_hrefs, "FOOTER_HUB_LINKS['es'] missing /es/guias/")

        for guides_rel, lang in (("guides/index.html", "en"), ("es/guias/index.html", "es")):
            with open(os.path.join(ROOT_DIR, guides_rel), encoding="utf-8") as f:
                guides_html = f.read()
            for gid in sorted(live_ids):
                expected_href = build_geo_surfaces.MODE_STRATEGY_GUIDES[gid][lang][0]
                self.assertIn(
                    f'href="{expected_href}"',
                    guides_html,
                    f"{guides_rel} missing strategy guide link {expected_href}",
                )

        for rel_path, lang, guides_dir_href in (
            ("index.html", "en", "/guides/"),
            ("about.html", "en", "/guides/"),
            ("leagues/premier-league/index.html", "en", "/guides/"),
            ("es/index.html", "es", "/es/guias/"),
            ("es/about.html", "es", "/es/guias/"),
            ("es/ligas/premier-league/index.html", "es", "/es/guias/"),
        ):
            with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
                html_text = f.read()
            footer_match = re.search(r"<footer[\s\S]*?</footer>", html_text, flags=re.IGNORECASE)
            self.assertIsNotNone(footer_match, f"{rel_path} missing <footer>")
            footer_html = footer_match.group(0)
            self.assertIn(
                f'href="{guides_dir_href}"',
                footer_html,
                f"{rel_path} footer missing guides hub link {guides_dir_href}",
            )


class TestJsonldGraphNodeBuilders(unittest.TestCase):
    """Unit tests for typed JSON-LD node builders in scripts/jsonld_graph.py."""

    def test_build_collection_page_node_en_and_es_key_order_and_custom_date(self):
        expected_keys = [
            "@type",
            "@id",
            "name",
            "description",
            "url",
            "inLanguage",
            "datePublished",
            "dateModified",
            "isPartOf",
            "publisher",
            "mainEntity",
            "breadcrumb",
        ]

        en_node = jsonld_graph.build_collection_page_node(
            canonical_url="https://playmaker.best/leagues/",
            name="Football League Trivia Hubs",
            description="Directory of major football competitions.",
            lang="en",
            date_modified="2026-12-20",
            itemlist_id="https://playmaker.best/leagues/#itemlist",
            breadcrumb_id="https://playmaker.best/leagues/#breadcrumb",
        )
        self.assertEqual(list(en_node.keys()), expected_keys)
        self.assertEqual(en_node["@type"], "CollectionPage")
        self.assertEqual(en_node["@id"], "https://playmaker.best/leagues/")
        self.assertEqual(en_node["url"], "https://playmaker.best/leagues/")
        self.assertEqual(en_node["inLanguage"], "en")
        self.assertEqual(en_node["datePublished"], jsonld_graph.DATE_PUBLISHED)
        self.assertEqual(en_node["dateModified"], "2026-12-20")
        self.assertEqual(en_node["isPartOf"], {"@id": jsonld_graph.WEBSITE_ID})
        self.assertEqual(en_node["publisher"], {"@id": jsonld_graph.ORG_ID})
        self.assertEqual(en_node["mainEntity"], {"@id": "https://playmaker.best/leagues/#itemlist"})
        self.assertEqual(
            en_node["breadcrumb"], {"@id": "https://playmaker.best/leagues/#breadcrumb"}
        )

        es_node = jsonld_graph.build_collection_page_node(
            canonical_url="https://playmaker.best/es/respuestas/2026-12-19/",
            name="Respuestas de Playmaker (2026-12-19)",
            description="Soluciones archivadas del reto diario.",
            lang="es",
            date_modified="2026-12-19",
            itemlist_id="https://playmaker.best/es/respuestas/2026-12-19/#itemlist",
            breadcrumb_id="https://playmaker.best/es/respuestas/2026-12-19/#breadcrumb",
            date_published="2026-12-19",
        )
        self.assertEqual(list(es_node.keys()), expected_keys)
        self.assertEqual(es_node["inLanguage"], "es")
        self.assertEqual(es_node["isPartOf"], {"@id": jsonld_graph.get_website_id("es")})
        self.assertEqual(es_node["datePublished"], "2026-12-19")
        self.assertEqual(es_node["dateModified"], "2026-12-19")

    def test_build_item_list_node_optional_id_key_order_and_positions(self):
        items = (
            (name, f"https://playmaker.best/games/{slug}.html")
            for name, slug in (("Club Connect", "club_connect"), ("Top Transfers", "top_transfers"))
        )
        with_id = jsonld_graph.build_item_list_node(
            name="Playmaker Modes",
            items=items,
            node_id="https://playmaker.best/leagues/#itemlist",
        )
        self.assertEqual(
            list(with_id.keys()),
            ["@type", "@id", "name", "numberOfItems", "itemListElement"],
        )
        self.assertEqual(with_id["@type"], "ItemList")
        self.assertEqual(with_id["@id"], "https://playmaker.best/leagues/#itemlist")
        self.assertEqual(with_id["numberOfItems"], 2)
        self.assertEqual(
            with_id["itemListElement"],
            [
                {
                    "@type": "ListItem",
                    "position": 1,
                    "name": "Club Connect",
                    "url": "https://playmaker.best/games/club_connect.html",
                },
                {
                    "@type": "ListItem",
                    "position": 2,
                    "name": "Top Transfers",
                    "url": "https://playmaker.best/games/top_transfers.html",
                },
            ],
        )
        for entry in with_id["itemListElement"]:
            self.assertEqual(list(entry.keys()), ["@type", "position", "name", "url"])

        without_id = jsonld_graph.build_item_list_node(
            name="Modos de Juego Diarios de Playmaker",
            items=[("Conexión de Clubes", "https://playmaker.best/es/games/club_connect.html")],
            node_id=None,
        )
        self.assertEqual(
            list(without_id.keys()),
            ["@type", "name", "numberOfItems", "itemListElement"],
        )
        self.assertNotIn("@id", without_id)
        self.assertEqual(without_id["numberOfItems"], 1)

    def test_build_article_node_en_and_es_key_order_and_overrides(self):
        expected_keys = [
            "@type",
            "headline",
            "description",
            "url",
            "inLanguage",
            "datePublished",
            "dateModified",
            "image",
            "isPartOf",
            "author",
            "publisher",
        ]

        en_node = jsonld_graph.build_article_node(
            canonical_url="https://playmaker.best/guides/how-to-play/",
            headline="How to Play Playmaker",
            description="Complete guide to all daily football trivia modes.",
            lang="en",
            date_modified="2026-12-20",
        )
        self.assertEqual(list(en_node.keys()), expected_keys)
        self.assertEqual(en_node["@type"], "Article")
        self.assertEqual(en_node["inLanguage"], "en")
        self.assertEqual(en_node["datePublished"], jsonld_graph.DATE_PUBLISHED)
        self.assertEqual(en_node["dateModified"], "2026-12-20")
        self.assertEqual(en_node["image"], jsonld_graph.SOCIAL_SHARE_URL)
        self.assertEqual(en_node["isPartOf"], {"@id": jsonld_graph.WEBSITE_ID})
        self.assertEqual(en_node["author"], {"@id": jsonld_graph.ORG_ID})
        self.assertEqual(en_node["publisher"], {"@id": jsonld_graph.ORG_ID})

        custom_img = "https://playmaker.best/assets/custom_guide.png"
        es_node = jsonld_graph.build_article_node(
            canonical_url="https://playmaker.best/es/guias/como-jugar/",
            headline="Cómo Jugar a Playmaker",
            description="Guía completa de todos los modos diarios.",
            lang="es",
            date_modified="2026-12-21",
            date_published="2026-07-15",
            image=custom_img,
        )
        self.assertEqual(list(es_node.keys()), expected_keys)
        self.assertEqual(es_node["inLanguage"], "es")
        self.assertEqual(es_node["isPartOf"], {"@id": jsonld_graph.get_website_id("es")})
        self.assertEqual(es_node["datePublished"], "2026-07-15")
        self.assertEqual(es_node["image"], custom_img)

    def test_build_faq_node_tuples_and_dicts_key_order(self):
        tuple_node = jsonld_graph.build_faq_node(
            [
                ("When do puzzles reset?", "Daily at 00:00 UTC."),
                ("Is Playmaker free?", "Yes, completely free."),
            ]
        )
        dict_node = jsonld_graph.build_faq_node(
            [
                {
                    "question": "¿Cuándo se reinician los retos?",
                    "answer": "Diariamente a las 00:00 UTC.",
                },
                {"question": "¿Es gratis Playmaker?", "answer": "Sí, totalmente gratis."},
            ]
        )

        for node in (tuple_node, dict_node):
            self.assertEqual(list(node.keys()), ["@type", "mainEntity"])
            self.assertEqual(node["@type"], "FAQPage")
            self.assertEqual(len(node["mainEntity"]), 2)
            for q_node in node["mainEntity"]:
                self.assertEqual(list(q_node.keys()), ["@type", "name", "acceptedAnswer"])
                self.assertEqual(q_node["@type"], "Question")
                self.assertEqual(list(q_node["acceptedAnswer"].keys()), ["@type", "text"])
                self.assertEqual(q_node["acceptedAnswer"]["@type"], "Answer")

        self.assertEqual(tuple_node["mainEntity"][0]["name"], "When do puzzles reset?")
        self.assertEqual(
            tuple_node["mainEntity"][0]["acceptedAnswer"]["text"], "Daily at 00:00 UTC."
        )
        self.assertEqual(dict_node["mainEntity"][0]["name"], "¿Cuándo se reinician los retos?")
        self.assertEqual(
            dict_node["mainEntity"][0]["acceptedAnswer"]["text"], "Diariamente a las 00:00 UTC."
        )

    def test_pass_and_play_count_and_faq_parity_across_all_surfaces(self):
        """Verify every supportsPassAndPlay mode emits a Pass & Play FAQ and all 13 GEO surfaces match the registry count."""
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        live_games = [g for g in games if g.get("status") != "coming_soon"]
        pnp_games = [g for g in live_games if g.get("supportsPassAndPlay")]
        pnp_count = len(pnp_games)
        self.assertGreaterEqual(pnp_count, 12)

        # 1. Every supportsPassAndPlay mode emits a Pass & Play / Pasa y Juega Q&A in FAQPage JSON-LD
        for g in pnp_games:
            gid = g["id"]
            for rel, needle in (
                (f"games/{gid}.html", "pass & play"),
                (f"es/games/{gid}.html", "pasa y juega"),
            ):
                html = open(os.path.join(ROOT_DIR, rel), encoding="utf-8").read()
                faq_nodes = []
                for raw in _extract_jsonld(html):
                    block = json.loads(raw)
                    nodes = block.get("@graph", [block]) if isinstance(block, dict) else block
                    for node in nodes:
                        if isinstance(node, dict) and node.get("@type") == "FAQPage":
                            faq_nodes.extend(node.get("mainEntity", []))
                has_pnp_faq = any(
                    needle in str(q.get("name", "")).lower()
                    and needle in str(q.get("acceptedAnswer", {}).get("text", "")).lower()
                    for q in faq_nodes
                    if isinstance(q, dict)
                )
                self.assertTrue(
                    has_pnp_faq,
                    f"{rel} FAQPage JSON-LD must include a '{needle}' Q&A entry",
                )

        # 2. All 19 GEO + Play Modifier Hub surfaces reflect pnp_count with zero stale 6/10-mode Pass & Play claims
        stale_pnp_count_re = re.compile(
            r"\b(?:(?:6|10)\s+(?:supported\s+)?(?:2-player\s+)?(?:turn-based\s+)?(?:2p\s+)?(?:pass\s+(?:&amp;|&)\s+play\s+)?modes"
            r"|(?:6|10)\s+modos(?:\s+(?:2p|por\s+turnos|de\s+pasar\s+y\s+jugar|compatibles|verificados))?"
            r"|six\s+modes|seis\s+modos)\b",
            re.IGNORECASE,
        )
        all_surfaces = [
            "index.html",
            "es/index.html",
            "about.html",
            "es/about.html",
            "guides/index.html",
            "es/guias/index.html",
            "guides/daily-football-trivia-alternatives/index.html",
            "es/guias/alternativas-trivia-futbol-diaria/index.html",
            "guides/2-player-football-trivia/index.html",
            "es/guias/trivia-futbol-2-jugadores/index.html",
            "play/pass-and-play/index.html",
            "es/jugar/pasa-y-juega/index.html",
            "play/online-challenge/index.html",
            "es/jugar/reto-online/index.html",
            "play/practice/index.html",
            "es/jugar/practica/index.html",
            "llms.txt",
            "llms-full.txt",
            "GEO-ANALYSIS.md",
        ]
        for rel in all_surfaces:
            text = open(os.path.join(ROOT_DIR, rel), encoding="utf-8").read()
            self.assertIn(
                str(pnp_count),
                text,
                f"{rel} must reference the {pnp_count}-mode Pass & Play count",
            )
            # Check around every Pass & Play / Pasar y Jugar / Pasa y Juega mention for stale 6/10-mode counts
            for m in re.finditer(
                r"pass\s+(?:&amp;|&)\s+play|pasar\s+y\s+jugar|pasa\s+y\s+juega", text, re.I
            ):
                window = text[max(0, m.start() - 120) : min(len(text), m.end() + 260)]
                stale = stale_pnp_count_re.search(window)
                self.assertIsNone(
                    stale,
                    f"{rel} has stale Pass & Play count claim '{stale.group(0) if stale else ''}' near: {window!r}",
                )

        # 3. All 5 flagship GEO surfaces document PR #601 features
        flagship_checks = {
            "guides/2-player-football-trivia/index.html": [
                "shot clock",
                "tie-breaker",
                "series",
                "cross-game switcher",
            ],
            "es/guias/trivia-futbol-2-jugadores/index.html": [
                "reloj de turno",
                "desempate",
                "serie",
                "otro modo 2j",
            ],
            "llms.txt": ["shot clock", "tie-breaker", "series", "cross-game switcher"],
            "llms-full.txt": ["shot clock", "tie-breaker", "series", "cross-game switcher"],
            "GEO-ANALYSIS.md": ["shot clock", "tie-breaker", "series", "cross-game switcher"],
        }
        for rel, required_terms in flagship_checks.items():
            lower = open(os.path.join(ROOT_DIR, rel), encoding="utf-8").read().lower()
            for term in required_terms:
                self.assertIn(
                    term,
                    lower,
                    f"Flagship GEO surface {rel} missing PR #601 feature term '{term}'",
                )

    def test_homepage_webapplication_and_dataset_schema_enrichment(self):
        """Verify homepage WebApplication featureList/screenshot and all 8 Dataset nodes include distribution, keywords, and canonical url."""
        for rel_path, expected_og in (
            ("index.html", f"{SITE_URL}/assets/og/default-en.png"),
            ("es/index.html", f"{SITE_URL}/assets/og/default-es.png"),
        ):
            with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
                html_text = f.read()
            graph = json.loads(_extract_jsonld(html_text)[0]).get("@graph", [])
            web_app = next(n for n in graph if n.get("@type") == "WebApplication")
            self.assertGreaterEqual(len(web_app.get("featureList", [])), 6)
            self.assertEqual(
                web_app.get("screenshot"),
                [f"{SITE_URL}/assets/social_share.png", expected_og],
            )

        dataset_pages = (
            ("about.html", f"{SITE_URL}/about.html", "en"),
            ("es/about.html", f"{SITE_URL}/es/about.html", "es"),
            ("trivia/index.html", f"{SITE_URL}/trivia/", "en"),
            ("es/trivia/index.html", f"{SITE_URL}/es/trivia/", "es"),
            ("answers/index.html", f"{SITE_URL}/answers/", "en"),
            ("es/respuestas/index.html", f"{SITE_URL}/es/respuestas/", "es"),
            (
                "guides/transfer-trivia-fact-check/index.html",
                f"{SITE_URL}/guides/transfer-trivia-fact-check/",
                "en",
            ),
            (
                "es/guias/verificacion-datos-fichajes/index.html",
                f"{SITE_URL}/es/guias/verificacion-datos-fichajes/",
                "es",
            ),
            (
                "guides/football-trivia-mistakes/index.html",
                f"{SITE_URL}/guides/football-trivia-mistakes/",
                "en",
            ),
            (
                "es/guias/errores-trivia-futbol/index.html",
                f"{SITE_URL}/es/guias/errores-trivia-futbol/",
                "es",
            ),
        )
        for rel_path, expected_url, expected_lang in dataset_pages:
            with open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8") as f:
                html_text = f.read()
            graph = json.loads(_extract_jsonld(html_text)[0]).get("@graph", [])
            ds = next(n for n in graph if n.get("@type") == "Dataset")
            self.assertEqual(ds.get("url"), expected_url, f"{rel_path} Dataset.url mismatch")
            self.assertEqual(ds.get("inLanguage"), expected_lang)
            self.assertGreaterEqual(len(ds.get("keywords", [])), 4)
            dist = ds.get("distribution", [])
            self.assertEqual(len(dist), 2, f"{rel_path} Dataset.distribution must have 2 entries")
            self.assertEqual(
                {(d.get("encodingFormat"), d.get("contentUrl")) for d in dist},
                {
                    ("application/json", f"{SITE_URL}/games.json"),
                    ("text/plain", f"{SITE_URL}/llms-full.txt"),
                },
            )

    def test_league_mode_crosslinks_zero_self_links_and_dedup_overlap(self):
        """Verify core games and strategy guides link to promoted league packs, zero self-links exist, and same-mode 5-gram Jaccard averages < 0.25."""
        import html as html_lib
        from itertools import combinations
        from scripts.build_league_mode_pages import PROMOTED_LEAGUE_MODE_PAIRS

        for gid, locales in build_geo_surfaces.PROMOTED_MODE_LEAGUE_LINKS.items():
            for lang, core_rel, guide_rel in (
                (
                    "en",
                    f"games/{gid}.html",
                    build_geo_surfaces.MODE_STRATEGY_GUIDES[gid]["en"][0].lstrip("/")
                    + "index.html",
                ),
                (
                    "es",
                    f"es/games/{gid}.html",
                    build_geo_surfaces.MODE_STRATEGY_GUIDES[gid]["es"][0].lstrip("/")
                    + "index.html",
                ),
            ):
                with open(os.path.join(ROOT_DIR, core_rel), encoding="utf-8") as f:
                    core_html = f.read()
                with open(os.path.join(ROOT_DIR, guide_rel), encoding="utf-8") as f:
                    guide_html = f.read()
                self.assertIn('id="league-editions-heading"', core_html, core_rel)
                self.assertIn('id="league-editions-heading"', guide_html, guide_rel)
                for href, _ in locales[lang]:
                    self.assertIn(f'href="{href}"', core_html, f"{core_rel} missing {href}")
                    self.assertIn(f'href="{href}"', guide_html, f"{guide_rel} missing {href}")
                if gid == "club_connect":
                    self.assertNotIn("world-cup/club-connect", core_html)
                    self.assertNotIn("world-cup/conexion-de-clubes", core_html)
                    self.assertNotIn("world-cup/club-connect", guide_html)
                    self.assertNotIn("world-cup/conexion-de-clubes", guide_html)

        by_lang_mode = {}
        for entry in PROMOTED_LEAGUE_MODE_PAIRS:
            for lang, key in (("en", "en_path"), ("es", "es_path")):
                rel = entry[key].lstrip("/") + "index.html"
                with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                    raw = f.read()
                strip_m = re.search(
                    r'<div\b[^>]*class="[^"]*\bfa-suggestions-leagues\b[^"]*"[^>]*>(.*?)</div>',
                    raw,
                    flags=re.S,
                )
                self.assertIsNotNone(strip_m, f"{rel} missing .fa-suggestions-leagues")
                self.assertNotIn(
                    f'href="{entry[key]}"',
                    strip_m.group(1),
                    f"{rel} contains self-link in .fa-suggestions-leagues",
                )
                main_m = re.search(r"<main\b[^>]*>(.*?)</main>", raw, flags=re.S | re.I)
                self.assertIsNotNone(main_m)
                body = re.sub(
                    r"<(script|style)\b[^>]*>.*?</\1>", " ", main_m.group(1), flags=re.S | re.I
                )
                words = re.findall(
                    r"[a-z0-9áéíóúüñ]+", html_lib.unescape(re.sub(r"<[^>]+>", " ", body)).lower()
                )
                self.assertGreaterEqual(len(words), 790, f"{rel} dropped below 790 words")
                grams = {tuple(words[i : i + 5]) for i in range(max(0, len(words) - 4))}
                by_lang_mode.setdefault((lang, entry["game_id"]), []).append(grams)

        for lang in ("en", "es"):
            scores = []
            for (l_key, _gid), gram_sets in by_lang_mode.items():
                if l_key != lang:
                    continue
                for a, b in combinations(gram_sets, 2):
                    scores.append(len(a & b) / len(a | b))
            avg_score = sum(scores) / len(scores)
            self.assertLess(
                avg_score,
                0.25,
                f"{lang} same-mode 5-gram Jaccard average {avg_score:.4f} must be < 0.25",
            )

    def test_zero_sep_2025_leaks_and_zero_repeated_june_2026_and_localized_contact_point(self):
        """Enforce zero Sep 2025 leaks, zero repeated June 2026 strings, and localized contactPoint.url across all canonical pages."""
        import tempfile

        from scripts import build_geo_surfaces, jsonld_graph

        urls = build_geo_surfaces.read_sitemap_urls(ROOT_DIR)
        self.assertGreaterEqual(
            len(urls), 226, "Expected at least 226 canonical URLs across sitemap index"
        )

        sep_re = re.compile(r"\b(?:sep\.?\s*2025|september\s+2025|septiembre\s+de\s+2025)\b", re.I)

        for loc in urls:
            rel = loc.replace(SITE_URL, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                html_text = f.read()

            self.assertIsNone(
                sep_re.search(html_text),
                f"{rel} contains stale Sep 2025 reference",
            )

            is_es = rel.startswith("es/")
            is_pt = rel.startswith("pt/")
            expected_contact_url = (
                f"{SITE_URL}/pt/contact.html"
                if is_pt
                else f"{SITE_URL}/es/contact.html"
                if is_es
                else f"{SITE_URL}/contact.html"
            )
            ld_blocks = _extract_jsonld(html_text)
            org_found = False
            for raw in ld_blocks:
                parsed = json.loads(raw)
                for node in parsed.get("@graph", [parsed]):
                    if not isinstance(node, dict):
                        continue
                    ntype = node.get("@type")
                    if ntype == "Organization":
                        org_found = True
                        cp = node.get("contactPoint") or {}
                        self.assertEqual(
                            cp.get("url"),
                            expected_contact_url,
                            f"{rel} Organization.contactPoint.url must be {expected_contact_url}",
                        )
                        desc = node.get("description", "")
                        self.assertLessEqual(
                            desc.lower().count("june 2026"),
                            1,
                            f"{rel} Organization.description repeats June 2026: {desc}",
                        )
                        self.assertLessEqual(
                            desc.lower().count("junio de 2026"),
                            1,
                            f"{rel} Organization.description repeats junio de 2026: {desc}",
                        )
                    elif ntype == "Dataset":
                        desc = node.get("description", "")
                        self.assertLessEqual(
                            desc.lower().count("june 2026"),
                            1,
                            f"{rel} Dataset.description repeats June 2026: {desc}",
                        )
                        self.assertLessEqual(
                            desc.lower().count("junio de 2026"),
                            1,
                            f"{rel} Dataset.description repeats junio de 2026: {desc}",
                        )
            self.assertTrue(org_found, f"{rel} missing Organization JSON-LD node")

        # Check llms.txt, llms-full.txt, and GEO-ANALYSIS.md for zero Sep 2025 leaks and zero repeated June 2026 per line
        for fname in ("llms.txt", "llms-full.txt", "GEO-ANALYSIS.md"):
            with open(os.path.join(ROOT_DIR, fname), encoding="utf-8") as f:
                txt = f.read()
            self.assertIsNone(sep_re.search(txt), f"{fname} contains stale Sep 2025 reference")
            if fname in ("llms.txt", "llms-full.txt"):
                for line in txt.splitlines():
                    self.assertLessEqual(
                        line.lower().count("june 2026"),
                        1,
                        f"{fname} repeats June 2026 on a single line: {line}",
                    )
                    self.assertLessEqual(
                        line.lower().count("junio de 2026"),
                        1,
                        f"{fname} repeats junio de 2026 on a single line: {line}",
                    )

        # Verify conditional override logic still renders distinct more_or_less cutoff when configured
        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            override_cfg = {
                "version": 1,
                "daily_puzzle_cadence": {"reset_time_utc": "00:00 UTC"},
                "editorial_review": {
                    "iso_date": "2026-12",
                    "en": "December 2026",
                    "es": "diciembre de 2026",
                },
                "dataset_cutoff": {
                    "default": {"iso_date": "2026-06", "en": "June 2026", "es": "junio de 2026"},
                    "mode_overrides": {
                        "more_or_less": {
                            "iso_date": "2026-01",
                            "en": "January 2026",
                            "es": "enero de 2026",
                        }
                    },
                },
            }
            with open(
                os.path.join(tmpdir, "data", "freshness_config.json"), "w", encoding="utf-8"
            ) as f:
                json.dump(override_cfg, f)

            games = build_geo_surfaces.load_games_registry(os.path.join(ROOT_DIR, "games.json"))
            org_en = jsonld_graph.build_org_description(games, lang="en", root_dir=tmpdir)
            org_es = jsonld_graph.build_org_description(games, lang="es", root_dir=tmpdir)
            self.assertIn("January 2026 for More or Less", org_en)
            self.assertIn("enero de 2026 para Más o Menos", org_es)

            ds_en = jsonld_graph.build_dataset_node(lang="en", root_dir=tmpdir)
            ds_es = jsonld_graph.build_dataset_node(lang="es", root_dir=tmpdir)
            self.assertIn("January 2026, for More or Less", ds_en["description"])
            self.assertIn("enero de 2026, para Más o Menos", ds_es["description"])

            faqs_en = build_geo_surfaces.build_homepage_faqs(games, lang="en", root_dir=tmpdir)
            faqs_es = build_geo_surfaces.build_homepage_faqs(games, lang="es", root_dir=tmpdir)
            self.assertTrue(any("January 2026 for More or Less" in f["answer"] for f in faqs_en))
            self.assertTrue(any("enero de 2026 para Más o Menos" in f["answer"] for f in faqs_es))

    def test_static_global_leaderboard_and_community_benchmarks_copy(self):
        """Verify static crawler-readable copy for Global Leaderboard and Daily Community Benchmarks across EN/ES surfaces."""
        en_surfaces = ("index.html", "about.html", "llms.txt", "llms-full.txt", "GEO-ANALYSIS.md")
        for rel in en_surfaces:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                txt = f.read()
            lower = txt.lower()
            self.assertIn(
                "1,400", txt, f"{rel} missing 1,400 max daily points for Global Leaderboard"
            )
            self.assertIn("leaderboard", lower, f"{rel} missing Global Leaderboard copy")
            self.assertIn(
                "community benchmarks", lower, f"{rel} missing Daily Community Benchmarks copy"
            )
            self.assertIn("top x%", lower, f"{rel} missing Top X% percentile benchmark copy")

        es_surfaces = ("es/index.html", "es/about.html")
        for rel in es_surfaces:
            with open(os.path.join(ROOT_DIR, rel), encoding="utf-8") as f:
                txt = f.read()
            lower = txt.lower()
            self.assertIn(
                "1.400", txt, f"{rel} missing 1.400 max daily points for Clasificación Global"
            )
            self.assertIn("clasificación global", lower, f"{rel} missing Clasificación Global copy")
            self.assertIn(
                "referencias diarias de la comunidad",
                lower,
                f"{rel} missing Referencias Diarias de la Comunidad copy",
            )
            self.assertIn("top x%", lower, f"{rel} missing Top X% percentile benchmark copy")

    def test_social_features_geo_copy_and_llms_txt_hygiene(self):
        """Verify llms.txt byte budget, clean archive headings, valid sitemap-archive.xml URL, GEO-ANALYSIS.md 516-URL inventory, and social feature copy across all 11 EN/ES surfaces."""
        for fname in ("llms.txt", "llms-full.txt"):
            txt = open(os.path.join(ROOT_DIR, fname), encoding="utf-8").read()
            self.assertNotIn(
                "sitemap-archive.xml;",
                txt,
                f"{fname} contains malformed trailing semicolon on sitemap-archive.xml;",
            )
            self.assertIsNone(
                re.search(r"Rolling 7-Day[^\n]*\b90\b", txt, re.IGNORECASE),
                f"{fname} contains contradictory Rolling 7-Day heading paired with 90",
            )

        llms_bytes = os.path.getsize(os.path.join(ROOT_DIR, "llms.txt"))
        self.assertLess(
            llms_bytes,
            10240,
            f"llms.txt must stay under 10,240 bytes (got {llms_bytes} bytes)",
        )

        # All 7 EN / bilingual surfaces
        en_surfaces = (
            "llms.txt",
            "llms-full.txt",
            "index.html",
            "play/online-challenge/index.html",
            "about.html",
            "marketing.html",
            "GEO-ANALYSIS.md",
        )
        for rel in en_surfaces:
            txt = open(os.path.join(ROOT_DIR, rel), encoding="utf-8").read()
            lower = txt.lower()
            self.assertIn("private friend leagues", lower, f"{rel} missing Private Friend Leagues")
            self.assertIn("?league=code", lower, f"{rel} missing ?league=CODE invite link copy")
            self.assertIn("pick rarity", lower, f"{rel} missing Live Per-Slot Pick Rarity copy")
            self.assertIn("18 milestone badges", lower, f"{rel} missing 18 Milestone Badges copy")
            self.assertIn("trophy shelf", lower, f"{rel} missing Trophy Shelf copy")

        # All 4 ES surfaces
        es_surfaces = (
            "es/index.html",
            "es/jugar/reto-online/index.html",
            "es/about.html",
            "es/marketing.html",
        )
        for rel in es_surfaces:
            txt = open(os.path.join(ROOT_DIR, rel), encoding="utf-8").read()
            lower = txt.lower()
            self.assertIn(
                "ligas privadas de amigos", lower, f"{rel} missing Ligas Privadas de Amigos"
            )
            self.assertIn("?league=code", lower, f"{rel} missing ?league=CODE invite link copy")
            self.assertIn("rareza de elección", lower, f"{rel} missing Rareza de Elección copy")
            self.assertIn("18 insignias", lower, f"{rel} missing 18 insignias copy")
            self.assertIn("vitrina de trofeos", lower, f"{rel} missing Vitrina de Trofeos copy")

        # GEO-ANALYSIS.md live 836-URL canonical inventory parity
        geo_analysis = open(os.path.join(ROOT_DIR, "GEO-ANALYSIS.md"), encoding="utf-8").read()
        self.assertIn("836", geo_analysis)
        self.assertIn("566", geo_analysis)
        self.assertIn("270", geo_analysis)
        self.assertNotIn("612 canonical URLs", geo_analysis)
        self.assertNotIn("612-URL", geo_analysis)
        self.assertNotIn("516 canonical URLs", geo_analysis)
        self.assertNotIn("516-URL", geo_analysis)
        self.assertNotIn("222 canonical URLs", geo_analysis)
        self.assertNotIn("222-URL", geo_analysis)

    def test_geo_manifests_ballon_dor_europa_league_footer_dedupe_and_website_ids(self):
        """Verify Ballon d'Or/Turn-by-Turn/World Cup notes in llms.txt, 8 leagues & 18 guides in llms-full.txt, unique footer hrefs, and distinct EN/ES/PT #website @ids."""
        llms_txt = open(os.path.join(ROOT_DIR, "llms.txt"), encoding="utf-8").read()
        self.assertIn(f"{SITE_URL}/awards/ballon-dor/", llms_txt)
        self.assertIn(f"{SITE_URL}/es/premios/balon-de-oro/", llms_txt)
        self.assertIn("Turn-by-Turn", llms_txt)
        self.assertIn("World Cup Packs", llms_txt)
        self.assertLess(len(llms_txt.encode("utf-8")), 10240)

        llms_full = open(os.path.join(ROOT_DIR, "llms-full.txt"), encoding="utf-8").read()
        self.assertIn("## League & Competition Hubs (8 Bilingual Pairs)", llms_full)
        self.assertIn("Directory of all 8 Transfermarkt-grounded", llms_full)
        self.assertIn("Directory of all 18 bilingual editorial", llms_full)
        league_section = llms_full.split("## League & Competition Hubs (8 Bilingual Pairs)", 1)[
            1
        ].split("## Editorial Guides", 1)[0]
        self.assertIn(f"{SITE_URL}/leagues/europa-league/", league_section)
        self.assertIn(f"{SITE_URL}/es/ligas/europa-league/", league_section)

        # Zero duplicate hrefs in FOOTER_HUB_LINKS
        for lang_key in ("en", "es"):
            hrefs = [href for href, _ in build_geo_surfaces.FOOTER_HUB_LINKS[lang_key]]
            self.assertEqual(
                len(hrefs),
                len(set(hrefs)),
                f"Duplicate hrefs found in FOOTER_HUB_LINKS['{lang_key}']",
            )

        # Distinct locale-scoped #website @id across EN, ES, PT
        self.assertEqual(jsonld_graph.get_website_id("en"), f"{SITE_URL}/#website")
        self.assertEqual(jsonld_graph.get_website_id("es"), f"{SITE_URL}/es/#website")
        self.assertEqual(jsonld_graph.get_website_id("pt"), f"{SITE_URL}/pt/#website")

        en_home_blocks = _extract_jsonld(
            open(os.path.join(ROOT_DIR, "index.html"), encoding="utf-8").read()
        )
        es_home_blocks = _extract_jsonld(
            open(os.path.join(ROOT_DIR, "es", "index.html"), encoding="utf-8").read()
        )
        en_ws = next(
            n
            for b in en_home_blocks
            for n in json.loads(b).get("@graph", [])
            if isinstance(n, dict) and n.get("@type") == "WebSite"
        )
        es_ws = next(
            n
            for b in es_home_blocks
            for n in json.loads(b).get("@graph", [])
            if isinstance(n, dict) and n.get("@type") == "WebSite"
        )
        self.assertEqual(en_ws.get("@id"), f"{SITE_URL}/#website")
        self.assertEqual(es_ws.get("@id"), f"{SITE_URL}/es/#website")
        self.assertNotEqual(en_ws.get("@id"), es_ws.get("@id"))

    def test_pt_mode_count_sync_and_support_page_parity(self):
        """Verify _sync_mode_count_copy(lang='pt') updates PT about/marketing copy and both pages list all 12 canonical PT games."""
        live_games = build_geo_surfaces.get_live_games(
            build_geo_surfaces.load_games_registry(os.path.join(ROOT_DIR, "games.json"))
        )
        live_count = len(live_games)
        sample_about = (
            "<p>Com 6 modos diários em português e dados nos 6 modos. "
            "Os 6 modos diários disponíveis em português são:</p>"
            "<p>Todos os 6 modos diários reiniciam às 00:00 UTC.</p>"
        )
        synced_about = build_geo_surfaces._sync_mode_count_copy(sample_about, live_count, lang="pt")
        self.assertIn(f"Com {live_count} modos diários em português", synced_about)
        self.assertIn(f"nos {live_count} modos.", synced_about)
        self.assertIn(f"Os {live_count} modos diários disponíveis em português são:", synced_about)
        self.assertIn(f"Todos os {live_count} modos diários reiniciam", synced_about)

        sample_marketing = (
            '<meta name="description" content="Central de Imprensa do Playmaker: 6 jogos diários grátis"/>'
            "<p>O Playmaker reúne 6 modos diários gratuitos com 6 modos no navegador "
            "e oferece 6 desafios diários em todos os 6 modos.</p>"
            "<h2>6 MODOS DIÁRIOS EM PORTUGUÊS (BR)</h2>"
            "<p>Todos os 6 desafios renovam às 00:00 UTC.</p>"
            "<dd>6 Jogos Diários Grátis</dd>"
            "<h3>12 de 6 Modos Passa e Joga</h3>"
        )
        synced_marketing = build_geo_surfaces._sync_mode_count_copy(
            sample_marketing, live_count, lang="pt"
        )
        self.assertIn(
            f"Central de Imprensa do Playmaker: {live_count} jogos diários", synced_marketing
        )
        self.assertIn(f"reúne {live_count} modos diários", synced_marketing)
        self.assertIn(f"com {live_count} modos no navegador", synced_marketing)
        self.assertIn(f"oferece {live_count} desafios diários", synced_marketing)
        self.assertIn(f"em todos os {live_count} modos.", synced_marketing)
        self.assertIn(f">{live_count} MODOS DIÁRIOS EM PORTUGUÊS (BR)</h2>", synced_marketing)
        self.assertIn(f"Todos os {live_count} desafios renovam", synced_marketing)
        self.assertIn(f">{live_count} Jogos Diários Grátis</dd>", synced_marketing)
        self.assertIn(f"12 de {live_count} Modos Passa e Joga", synced_marketing)

        pt_about_html = open(os.path.join(ROOT_DIR, "pt", "about.html"), encoding="utf-8").read()
        pt_marketing_html = open(
            os.path.join(ROOT_DIR, "pt", "marketing.html"), encoding="utf-8"
        ).read()

        self.assertIn(f"Com {live_count} modos diários em português", pt_about_html)
        self.assertIn(f"Os {live_count} modos diários disponíveis em português são:", pt_about_html)
        self.assertNotIn("6 modos já localizados", pt_about_html)
        self.assertNotIn("Os 6 modos diários", pt_about_html)

        section1_html = pt_about_html.split("1. Fontes de Dados e Cobertura", 1)[1].split(
            "2. Reinício Diário", 1
        )[0]
        for game in live_games:
            gid = game["id"]
            pt_name = build_geo_surfaces.PT_PILOT_GAME_META[gid]["name"]
            self.assertIn(f'href="games/{gid}.html"', section1_html)
            self.assertIn(pt_name, section1_html)
            self.assertIn(f'href="games/{gid}.html"', pt_marketing_html)
            self.assertIn(pt_name, pt_marketing_html)

        self.assertNotIn("passar e jugar", pt_marketing_html.lower())
        self.assertNotIn("corrente de jogadores", pt_marketing_html.lower())
        self.assertNotIn("player_puzzle.html", pt_marketing_html.lower())

    def test_all_12_pt_game_pages_faq_howto_quick_facts_and_about_parity(self):
        """Enforce PT-BR 4-FAQ HTML<->JSON-LD 1:1 parity, Reinício Diário spelling, top_scorers 6 vidas, and 12-mode pt/about.html."""
        live_games = build_geo_surfaces.get_live_games(
            build_geo_surfaces.load_games_registry(os.path.join(ROOT_DIR, "games.json"))
        )
        seo_path = os.path.join(ROOT_DIR, "data", "seo_metadata.json")
        with open(seo_path, encoding="utf-8") as f:
            seo_meta = json.load(f)

        ts_pt_step2 = seo_meta["top_scorers"]["pt"]["jsonld"]["howto_steps"][1]["text"]
        self.assertIn("6 vidas", ts_pt_step2)
        self.assertNotIn("5 vidas", ts_pt_step2)

        for g in live_games:
            gid = g["id"]
            rel = f"pt/games/{gid}.html"
            fpath = os.path.join(ROOT_DIR, rel)
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            # 1. Quick Facts table spelling
            self.assertIn(
                "Reinício Diário",
                content,
                f"{rel} Quick Facts table must spell 'Reinício Diário' with acute accent",
            )
            self.assertNotIn(
                "Reinicio Diário",
                content,
                f"{rel} must not contain misspelled 'Reinicio Diário'",
            )

            # 2. Visible <details> FAQ items (4 for Pass & Play modes, 3 otherwise) matching JSON-LD FAQPage 1:1
            expected_faq_count = 4 if g.get("supportsPassAndPlay") else 3
            details_matches = re.findall(
                r'<details\b[^>]*class="[^"]*fa-faq-item[^"]*"[^>]*>[\s\S]*?<summary[^>]*>([\s\S]*?)</summary>[\s\S]*?<p>([\s\S]*?)</p>[\s\S]*?</details>',
                content,
                flags=re.IGNORECASE,
            )
            visible_faqs = [(_strip_tags(q), _strip_tags(a)) for q, a in details_matches]
            self.assertEqual(
                len(visible_faqs),
                expected_faq_count,
                f"{rel} must render {expected_faq_count} visible <details> FAQ items (got {len(visible_faqs)})",
            )

            jsonld_scripts = _extract_jsonld(content)
            self.assertTrue(jsonld_scripts, f"{rel} missing JSON-LD script")
            faq_node = None
            howto_node = None
            for raw_ld in jsonld_scripts:
                data = json.loads(raw_ld)
                nodes = data.get("@graph", [data]) if isinstance(data, dict) else []
                for node in nodes:
                    if isinstance(node, dict) and node.get("@type") == "FAQPage":
                        faq_node = node
                    if isinstance(node, dict) and node.get("@type") == "HowTo":
                        howto_node = node

            self.assertIsNotNone(faq_node, f"{rel} missing JSON-LD FAQPage node")
            ld_faqs = [
                (
                    item.get("name", "").strip(),
                    (item.get("acceptedAnswer") or {}).get("text", "").strip(),
                )
                for item in faq_node.get("mainEntity", [])
            ]
            self.assertEqual(
                len(ld_faqs),
                expected_faq_count,
                f"{rel} JSON-LD FAQPage must contain {expected_faq_count} entries (got {len(ld_faqs)})",
            )
            self.assertEqual(
                visible_faqs,
                ld_faqs,
                f"{rel} visible <details> FAQs drifted from JSON-LD FAQPage",
            )

            # 3. top_scorers HowTo Step 2 must state 6 vidas in both HTML and JSON-LD
            if gid == "top_scorers":
                self.assertIsNotNone(howto_node, f"{rel} missing JSON-LD HowTo node")
                step2_text = howto_node["step"][1]["text"]
                self.assertIn("6 vidas", step2_text)
                self.assertNotIn("5 vidas", step2_text)
                self.assertIn("antes de perder suas 6 vidas", content)
                self.assertNotIn("antes de perder suas 5 vidas", content)

        # 4. pt/about.html 13-mode count and all 13 /pt/games/*.html links
        pt_about_html = open(os.path.join(ROOT_DIR, "pt", "about.html"), encoding="utf-8").read()
        self.assertIn("14 modos diários em português", pt_about_html)
        self.assertIn("Os 14 modos diários disponíveis em português são:", pt_about_html)
        self.assertNotIn("6 modos já localizados", pt_about_html)
        self.assertNotIn("Os 6 modos diários", pt_about_html)
        for g in live_games:
            self.assertIn(f'href="games/{g["id"]}.html"', pt_about_html)

    def test_trilingual_org_description_pt_llms_full_and_llms_txt_headroom(self):
        """Verify trilingual Organization.description, clean PT llms-full.txt metadata, and >=300B headroom under 10,240B in llms.txt."""
        org_en = jsonld_graph.build_org_description(lang="en")
        org_es = jsonld_graph.build_org_description(lang="es")
        org_pt = jsonld_graph.build_org_description(lang="pt")
        self.assertIn("English, Spanish, and Portuguese", org_en)
        self.assertIn("español, inglés y portugués", org_es)
        self.assertIn("português, inglês e espanhol", org_pt)

        llms_full = open(os.path.join(ROOT_DIR, "llms-full.txt"), encoding="utf-8").read()
        self.assertNotIn("## Piloto em Português", llms_full)
        self.assertIn("## Português (PT-BR) & Hubs da América Latina", llms_full)
        pt_section = llms_full.split("## Português (PT-BR) & Hubs da América Latina", 1)[1]
        self.assertIn(f"{SITE_URL}/pt/marketing.html", pt_section)
        self.assertIn(jsonld_graph.get_dataset_cutoff(lang="pt", root_dir=ROOT_DIR), pt_section)
        self.assertNotIn("June 2026", pt_section)

        llms_bytes = len(open(os.path.join(ROOT_DIR, "llms.txt"), "rb").read())
        self.assertLessEqual(
            llms_bytes,
            9940,
            f"llms.txt should retain >=300B headroom below 10,240B cap (got {llms_bytes}B)",
        )

    def test_core_pages_jsonld_image_matches_og_image_and_disk_asset(self):
        """Verify all 36 EN/ES/PT game pages, 36 EN/ES guides, and 6 EN/ES award pages emit their localized og:image in JSON-LD."""
        og_image_re = re.compile(
            r'<meta\s+property=["\']og:image["\']\s+content=["\']([^"\']+)["\']',
            re.IGNORECASE,
        )

        def _assert_page_image_parity(rel_path, expected_node_type):
            fpath = os.path.join(ROOT_DIR, rel_path)
            self.assertTrue(os.path.isfile(fpath), f"Missing compiled page: {rel_path}")
            with open(fpath, encoding="utf-8") as f:
                content = f.read()

            og_match = og_image_re.search(content)
            self.assertIsNotNone(og_match, f"{rel_path} missing <meta property='og:image'>")
            og_image_url = og_match.group(1)
            self.assertTrue(
                og_image_url.startswith(f"{SITE_URL}/assets/og/") and og_image_url.endswith(".png"),
                f"{rel_path} og:image must point to a localized PNG under /assets/og/ (got {og_image_url})",
            )

            ld_blocks = _extract_jsonld(content)
            self.assertEqual(len(ld_blocks), 1, f"{rel_path} must contain 1 JSON-LD script")
            data = json.loads(ld_blocks[0])
            graph = data.get("@graph", [data]) if isinstance(data, dict) else []
            target_nodes = [
                n for n in graph if isinstance(n, dict) and n.get("@type") == expected_node_type
            ]
            self.assertEqual(
                len(target_nodes),
                1,
                f"{rel_path} must contain exactly 1 {expected_node_type} JSON-LD node",
            )
            ld_image = target_nodes[0].get("image")
            self.assertEqual(
                ld_image,
                og_image_url,
                f"{rel_path} {expected_node_type}.image ({ld_image}) drifted from og:image ({og_image_url})",
            )
            self.assertNotEqual(
                ld_image,
                f"{SITE_URL}/assets/social_share.png",
                f"{rel_path} {expected_node_type}.image must not fall back to social_share.png",
            )

            asset_rel = og_image_url.removeprefix(f"{SITE_URL}/")
            asset_abs = os.path.join(ROOT_DIR, asset_rel)
            self.assertTrue(
                os.path.isfile(asset_abs),
                f"{rel_path} references missing on-disk OG PNG: {asset_rel}",
            )

        # 1. All 36 EN, ES, and PT daily game pages
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            live_games = [g for g in json.load(f) if not g.get("comingSoon")]
        game_pages = []
        for g in live_games:
            gid = g["id"]
            for rel in (f"games/{gid}.html", f"es/games/{gid}.html", f"pt/games/{gid}.html"):
                game_pages.append(rel)
                _assert_page_image_parity(rel, "VideoGame")
        self.assertEqual(
            len(game_pages), 42, f"Expected 42 daily game pages, checked {len(game_pages)}"
        )

        # 2. All 36 EN and ES editorial guide pages
        en_guides = sorted(
            os.path.relpath(os.path.join(ROOT_DIR, "guides", name, "index.html"), ROOT_DIR)
            for name in os.listdir(os.path.join(ROOT_DIR, "guides"))
            if os.path.isfile(os.path.join(ROOT_DIR, "guides", name, "index.html"))
        )
        es_guides = sorted(
            os.path.relpath(os.path.join(ROOT_DIR, "es", "guias", name, "index.html"), ROOT_DIR)
            for name in os.listdir(os.path.join(ROOT_DIR, "es", "guias"))
            if os.path.isfile(os.path.join(ROOT_DIR, "es", "guias", name, "index.html"))
        )
        guide_pages = en_guides + es_guides
        for rel in guide_pages:
            _assert_page_image_parity(rel, "Article")
        self.assertEqual(
            len(guide_pages), 36, f"Expected 36 guide pages, checked {len(guide_pages)}"
        )

        # 3. All 6 EN and ES award pages
        en_awards = sorted(
            os.path.relpath(os.path.join(ROOT_DIR, "awards", name, "index.html"), ROOT_DIR)
            for name in os.listdir(os.path.join(ROOT_DIR, "awards"))
            if os.path.isfile(os.path.join(ROOT_DIR, "awards", name, "index.html"))
        )
        es_awards = sorted(
            os.path.relpath(os.path.join(ROOT_DIR, "es", "premios", name, "index.html"), ROOT_DIR)
            for name in os.listdir(os.path.join(ROOT_DIR, "es", "premios"))
            if os.path.isfile(os.path.join(ROOT_DIR, "es", "premios", name, "index.html"))
        )
        award_pages = en_awards + es_awards
        for rel in award_pages:
            _assert_page_image_parity(rel, "Article")
        self.assertEqual(len(award_pages), 6, f"Expected 6 award pages, checked {len(award_pages)}")

        # 4. Verify safe fallback to SOCIAL_SHARE_URL when a game has no registry entry or on-disk OG PNG
        sample_game = dict(live_games[0])
        sample_game["id"] = "nonexistent_demo_game"
        fallback_graph = build_geo_surfaces.build_game_jsonld(
            sample_game, lang="en", seo_metadata={}
        )
        fallback_vg = next(n for n in fallback_graph["@graph"] if n.get("@type") == "VideoGame")
        self.assertEqual(fallback_vg["image"], jsonld_graph.SOCIAL_SHARE_URL)

        # And when seo_metadata is empty for an existing game with an on-disk PNG, fallback resolves it
        existing_fallback_graph = build_geo_surfaces.build_game_jsonld(
            live_games[0], lang="en", seo_metadata={}
        )
        existing_fallback_vg = next(
            n for n in existing_fallback_graph["@graph"] if n.get("@type") == "VideoGame"
        )
        self.assertEqual(
            existing_fallback_vg["image"],
            f"{SITE_URL}/assets/og/game-{live_games[0]['id']}-en.png",
        )

    def test_quick_facts_tables_use_shared_fa_scroll_region_wrapper(self):
        """All Quick Facts tables (generator, 12 templates, 288 EN/ES/PT pages) use the shared .fa-scroll-region wrapper."""
        expected_wrapper = (
            '<div class="overflow-x-auto fa-scroll-region" '
            'tabindex="0" role="region" aria-labelledby="quick-facts-heading">'
        )
        bare_quick_facts_re = re.compile(
            r'<div\s+class="overflow-x-auto"\s*>\s*<table\b[^>]*aria-labelledby="quick-facts-heading"',
            flags=re.IGNORECASE,
        )
        accessible_quick_facts_re = re.compile(
            r'<div\s+class="overflow-x-auto fa-scroll-region"\s+tabindex="0"\s+role="region"\s+aria-labelledby="quick-facts-heading"\s*>\s*'
            r'<table\b[^>]*aria-labelledby="quick-facts-heading"',
            flags=re.IGNORECASE,
        )

        # 1. Generator output for EN, ES, PT
        games = build_geo_surfaces.load_games_registry(os.path.join(ROOT_DIR, "games.json"))
        live_games = [g for g in games if g.get("status", "live") == "live"]
        self.assertEqual(len(live_games), 14)
        for lang in ("en", "es", "pt"):
            rendered = build_geo_surfaces.render_game_quick_facts_table(live_games[0], lang=lang)
            self.assertIn(
                expected_wrapper,
                rendered,
                f"render_game_quick_facts_table(lang={lang}) missing shared .fa-scroll-region wrapper",
            )
            self.assertIsNone(
                bare_quick_facts_re.search(rendered),
                f"render_game_quick_facts_table(lang={lang}) emitted bare overflow-x-auto wrapper",
            )

        # 2. All 12 templates/*_template.html files
        template_files = sorted(
            os.path.join(ROOT_DIR, "templates", name)
            for name in os.listdir(os.path.join(ROOT_DIR, "templates"))
            if name.endswith("_template.html")
        )
        self.assertEqual(
            len(template_files),
            14,
            f"Expected 14 game templates, found {len(template_files)}",
        )
        for tpl_path in template_files:
            html = open(tpl_path, encoding="utf-8").read()
            rel = os.path.relpath(tpl_path, ROOT_DIR)
            self.assertIsNotNone(
                accessible_quick_facts_re.search(html),
                f"{rel} missing accessible .fa-scroll-region Quick Facts wrapper",
            )
            self.assertIsNone(
                bare_quick_facts_re.search(html),
                f"{rel} still contains bare overflow-x-auto Quick Facts wrapper",
            )

        # 3. All 42 generated EN/ES/PT canonical daily game shells
        game_page_count = 0
        for rel_dir in ("games", os.path.join("es", "games"), os.path.join("pt", "games")):
            abs_dir = os.path.join(ROOT_DIR, rel_dir)
            html_files = sorted(
                os.path.join(abs_dir, name)
                for name in os.listdir(abs_dir)
                if name.endswith(".html")
            )
            self.assertEqual(
                len(html_files),
                14,
                f"Expected 14 daily game shells in {rel_dir}, found {len(html_files)}",
            )
            for page_path in html_files:
                html = open(page_path, encoding="utf-8").read()
                rel = os.path.relpath(page_path, ROOT_DIR)
                self.assertIsNotNone(
                    accessible_quick_facts_re.search(html),
                    f"{rel} missing accessible .fa-scroll-region Quick Facts wrapper",
                )
                self.assertIsNone(
                    bare_quick_facts_re.search(html),
                    f"{rel} still contains bare overflow-x-auto Quick Facts wrapper",
                )
                game_page_count += 1
        self.assertEqual(
            game_page_count,
            42,
            f"Expected 42 EN/ES/PT daily game shells, checked {game_page_count}",
        )

    def test_homepage_scroll_regions_and_static_ci_guardrail(self):
        """EN/ES/PT homepages, fetch_daily.py, and render_homepage_overview_table enforce accessible .fa-scroll-region wrappers."""

        class _HomepageScrollParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.heading_ids = []
                self.overflow_wrappers = []
                self.lb_preview_wraps = []

            def handle_starttag(self, tag, attrs):
                attr_map = dict(attrs)
                if tag in ("h1", "h2", "h3") and attr_map.get("id"):
                    self.heading_ids.append(attr_map["id"])
                if tag == "div":
                    classes = attr_map.get("class", "").split()
                    if "overflow-x-auto" in classes:
                        self.overflow_wrappers.append((classes, attr_map))
                    if attr_map.get("id") == "fa-lb-preview-table-wrap":
                        self.lb_preview_wraps.append((classes, attr_map))

        # 1. Shared helper contract in scripts/build_geo_surfaces.py
        default_wrap = build_geo_surfaces.render_scrollable_table_wrapper(
            "        <table></table>", "quick-facts-heading"
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="quick-facts-heading">',
            default_wrap,
        )
        extra_wrap = build_geo_surfaces.render_scrollable_table_wrapper(
            "        <table></table>",
            "game-modes-overview-heading",
            extra_classes="glass-card rounded-2xl",
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region glass-card rounded-2xl" tabindex="0" role="region" aria-labelledby="game-modes-overview-heading">',
            extra_wrap,
        )

        # 2. Shared CSS focus-visible & forced-colors styles
        css = open(os.path.join(ROOT_DIR, "games", "footy-ui.css"), encoding="utf-8").read()
        self.assertIn(".fa-scroll-region:focus-visible", css)
        self.assertRegex(
            css,
            r"@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{[^}]*\.fa-scroll-region:focus-visible",
        )

        # 3. render_homepage_overview_table generator output for EN, ES, PT
        games = build_geo_surfaces.load_games_registry(os.path.join(ROOT_DIR, "games.json"))
        for lang in ("en", "es", "pt"):
            rendered = build_geo_surfaces.render_homepage_overview_table(games, lang=lang)
            parser = _HomepageScrollParser()
            parser.feed(rendered)
            self.assertEqual(
                len(parser.overflow_wrappers),
                1,
                f"render_homepage_overview_table(lang={lang}) expected 1 overflow-x-auto wrapper",
            )
            classes, attrs = parser.overflow_wrappers[0]
            self.assertIn("fa-scroll-region", classes)
            self.assertEqual(attrs.get("tabindex"), "0")
            self.assertEqual(attrs.get("role"), "region")
            self.assertEqual(attrs.get("aria-labelledby"), "game-modes-overview-heading")
            self.assertIn("game-modes-overview-heading", parser.heading_ids)

        # 4. EN, ES, and PT homepages contain zero bare overflow-x-auto or unlabeled leaderboard wrappers
        for rel_path in (
            "index.html",
            os.path.join("es", "index.html"),
            os.path.join("pt", "index.html"),
        ):
            html = open(os.path.join(ROOT_DIR, rel_path), encoding="utf-8").read()
            parser = _HomepageScrollParser()
            parser.feed(html)

            self.assertGreaterEqual(
                len(parser.overflow_wrappers),
                1,
                f"{rel_path} expected at least 1 overflow-x-auto table wrapper",
            )
            for classes, attrs in parser.overflow_wrappers:
                self.assertIn(
                    "fa-scroll-region",
                    classes,
                    f"{rel_path} overflow-x-auto wrapper missing fa-scroll-region class",
                )
                self.assertEqual(
                    attrs.get("tabindex"),
                    "0",
                    f"{rel_path} overflow-x-auto wrapper missing tabindex='0'",
                )
                self.assertEqual(
                    attrs.get("role"),
                    "region",
                    f"{rel_path} overflow-x-auto wrapper missing role='region'",
                )
                labelled_by = attrs.get("aria-labelledby")
                self.assertTrue(
                    labelled_by,
                    f"{rel_path} overflow-x-auto wrapper missing aria-labelledby",
                )
                self.assertIn(
                    labelled_by,
                    parser.heading_ids,
                    f"{rel_path} aria-labelledby='{labelled_by}' does not match any heading id ({parser.heading_ids})",
                )

            self.assertEqual(
                len(parser.lb_preview_wraps),
                1,
                f"{rel_path} expected 1 #fa-lb-preview-table-wrap container",
            )
            lb_classes, lb_attrs = parser.lb_preview_wraps[0]
            self.assertIn("fa-lb-table-wrap", lb_classes)
            self.assertIn("fa-scroll-region", lb_classes)
            self.assertEqual(lb_attrs.get("tabindex"), "0")
            self.assertEqual(lb_attrs.get("role"), "region")
            self.assertEqual(lb_attrs.get("aria-labelledby"), "fa-lb-title")
            self.assertIn("fa-lb-title", parser.heading_ids)

        # 5. fetch_daily.py PT homepage generator template parity
        fetch_src = open(os.path.join(ROOT_DIR, "fetch_daily.py"), encoding="utf-8").read()
        lb_match = re.search(r'<div\b[^>]*id="fa-lb-preview-table-wrap"[^>]*>', fetch_src)
        self.assertIsNotNone(lb_match, "fetch_daily.py missing #fa-lb-preview-table-wrap template")
        lb_tag = lb_match.group(0)
        self.assertIn("fa-scroll-region", lb_tag)
        self.assertIn('tabindex="0"', lb_tag)
        self.assertIn('role="region"', lb_tag)
        self.assertIn('aria-labelledby="fa-lb-title"', lb_tag)
        bare_overflow_table_re = re.compile(
            r"<div\b(?![^>]*fa-scroll-region)[^>]*\boverflow-x-auto\b[^>]*>\s*<table\b",
            flags=re.IGNORECASE,
        )
        self.assertIsNone(
            bare_overflow_table_re.search(fetch_src),
            "fetch_daily.py contains bare overflow-x-auto table wrapper without fa-scroll-region",
        )


if __name__ == "__main__":
    unittest.main()
