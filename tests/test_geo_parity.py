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

import html as html_lib
import json
import os
import re
import unittest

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
        with open(os.path.join(ROOT_DIR, "games.json"), "r", encoding="utf-8") as f:
            cls.games = json.load(f)
        cls.live_games = [g for g in cls.games if g.get("status") != "coming_soon"]

    def test_games_json_geo_registry_completeness(self):
        self.assertEqual(len(self.live_games), 10, "Expected 10 live modes in games.json")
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
            self.assertEqual(g["freshnessDate"], "June 2026", f"{gid} must use unified EN freshnessDate")
            self.assertEqual(g["freshnessDate_es"], "junio de 2026", f"{gid} must use unified ES freshnessDate_es")
            self.assertIn("Transfermarkt", g["dataSource"], f"{gid} dataSource must cite Transfermarkt")
            self.assertIn("Transfermarkt", g["dataSource_es"], f"{gid} dataSource_es must cite Transfermarkt")
            if gid == "linem_up":
                self.assertIn("UEFA", g["dataSource"])
                self.assertIn("FIFA", g["dataSource"])
            if gid == "transfer_destination":
                self.assertIn("reverse chronological", g["description"].lower())
                self.assertNotIn("destination clubs chronologically", g["description"].lower())

    def test_llms_txt_completeness_and_parity(self):
        llms_path = os.path.join(ROOT_DIR, "llms.txt")
        self.assertTrue(os.path.exists(llms_path), "llms.txt must exist")
        with open(llms_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn(f"{SITE_URL}/", content)
        self.assertIn(f"{SITE_URL}/es/", content)
        self.assertIn("June 2026", content)
        self.assertIn("Transfermarkt", content)
        self.assertIn("00:00 UTC", content)
        self.assertIn("7-day", content)
        self.assertIn("VAR", content)
        for forbidden in FORBIDDEN_GLOBAL_PHRASES:
            self.assertNotIn(forbidden, content.lower(), f"llms.txt contains forbidden phrase: {forbidden}")

        for g in self.live_games:
            gid = g["id"]
            lives = g["initialLives"]
            en_url = f"{SITE_URL}/games/{gid}.html"
            es_url = f"{SITE_URL}/es/games/{gid}.html"
            self.assertIn(en_url, content, f"llms.txt missing EN URL: {en_url}")
            self.assertIn(es_url, content, f"llms.txt missing ES URL: {es_url}")

            # Verify row matches canonical initialLives
            en_row = [line for line in content.splitlines() if en_url in line]
            es_row = [line for line in content.splitlines() if es_url in line]
            self.assertEqual(len(en_row), 1, f"Expected 1 EN row for {gid} in llms.txt")
            self.assertEqual(len(es_row), 1, f"Expected 1 ES row for {gid} in llms.txt")
            self.assertIn(f"{lives} Lives", en_row[0], f"llms.txt EN lives mismatch for {gid}")
            self.assertIn(f"{lives} Vidas", es_row[0], f"llms.txt ES lives mismatch for {gid}")

    def test_homepages_jsonld_itemlist_and_faq_parity(self):
        pages = [
            (os.path.join(ROOT_DIR, "index.html"), "en"),
            (os.path.join(ROOT_DIR, "es", "index.html"), "es"),
        ]
        for path, lang in pages:
            with open(path, "r", encoding="utf-8") as f:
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
            self.assertNotIn("potentialAction", website, f"{rel} WebSite must not declare SearchAction")
            self.assertNotIn("SearchAction", ld_blocks[0], f"{rel} JSON-LD must not contain SearchAction")
            self.assertNotIn("?q=", ld_blocks[0], f"{rel} JSON-LD must not contain unhandled ?q= target")

            # 3. ItemList lists all 10 live modes with canonical URLs and localized names
            item_list = next(n for n in graph if n.get("@type") == "ItemList")
            items = item_list.get("itemListElement", [])
            self.assertEqual(len(items), 10, f"{rel} ItemList must list all 10 live game modes")
            for idx, g in enumerate(self.live_games):
                expected_name = g["name_es"] if lang == "es" else g["name"]
                expected_url = (
                    f"{SITE_URL}/es/games/{g['id']}.html"
                    if lang == "es"
                    else f"{SITE_URL}/games/{g['id']}.html"
                )
                self.assertEqual(items[idx]["name"], expected_name, f"{rel} ItemList name mismatch at {idx}")
                self.assertEqual(items[idx]["url"], expected_url, f"{rel} ItemList URL mismatch at {idx}")

            # 4. Zero duplicate HTML FAQ microdata
            self.assertNotIn("itemscope", content, f"{rel} must not duplicate FAQ microdata with itemscope")
            self.assertNotIn("itemprop=", content, f"{rel} must not duplicate FAQ microdata with itemprop")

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

            # 6. Overview table covers all 10 live modes with matching initialLives
            table_match = re.search(
                r'<table\s+aria-labelledby="game-modes-overview-heading"[\s\S]*?<tbody>([\s\S]*?)</tbody>|<table\s+aria-labelledby="game-modes-overview-heading"[\s\S]*?<tbody[^>]*>([\s\S]*?)</tbody>',
                content,
                flags=re.IGNORECASE,
            )
            self.assertIsNotNone(table_match, f"{rel} missing overview table")
            tbody = table_match.group(1) or table_match.group(2)
            rows = re.findall(r"<tr>[\s\S]*?</tr>", tbody, flags=re.IGNORECASE)
            self.assertEqual(len(rows), 10, f"{rel} overview table must cover all 10 live game modes")
            lives_unit = "Vidas" if lang == "es" else "Lives"
            for idx, g in enumerate(self.live_games):
                expected_name = g["name_es"] if lang == "es" else g["name"]
                self.assertIn(f'href="games/{g["id"]}.html"', rows[idx])
                self.assertIn(html_lib.escape(expected_name, quote=False), rows[idx])
                self.assertIn(f'{g["initialLives"]} {lives_unit}', rows[idx])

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
                with open(fpath, "r", encoding="utf-8") as f:
                    content = f.read()

                ld_blocks = _extract_jsonld(content)
                self.assertEqual(len(ld_blocks), 1, f"{rel} must contain 1 JSON-LD script")
                raw_ld = ld_blocks[0]
                data = json.loads(raw_ld)
                graph = data.get("@graph", [])
                types = {node.get("@type") for node in graph}
                required = {"VideoGame", "BreadcrumbList", "HowTo", "FAQPage"}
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

                howto = next(n for n in graph if n.get("@type") == "HowTo")
                self.assertGreaterEqual(len(howto.get("step", [])), 3, f"{rel} HowTo needs >= 3 steps")

                faq = next(n for n in graph if n.get("@type") == "FAQPage")
                self.assertGreaterEqual(len(faq.get("mainEntity", [])), 3, f"{rel} FAQPage needs >= 3 FAQs")

                if lang == "es":
                    for bleed in es_bleed_tokens:
                        self.assertNotIn(bleed, raw_ld, f"{rel} JSON-LD has English bleed: {bleed}")

                for forbidden in FORBIDDEN_GLOBAL_PHRASES:
                    self.assertNotIn(forbidden, raw_ld.lower(), f"{rel} JSON-LD has forbidden phrase: {forbidden}")

                if gid == "transfer_destination":
                    if lang == "en":
                        self.assertIn("reverse chronological", raw_ld.lower())
                    else:
                        self.assertIn("orden cronológico inverso", raw_ld.lower())

    def test_all_20_game_pages_article_word_count_and_grounding(self):
        for g in self.live_games:
            gid = g["id"]
            for lang, rel in [("en", f"games/{gid}.html"), ("es", f"es/games/{gid}.html")]:
                fpath = os.path.join(ROOT_DIR, rel)
                with open(fpath, "r", encoding="utf-8") as f:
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

                self.assertIn("Transfermarkt", article_text, f"{rel} <article> must cite Transfermarkt")
                expected_freshness = "June 2026" if lang == "en" else "junio de 2026"
                self.assertIn(expected_freshness, article_text, f"{rel} <article> must state {expected_freshness}")

                lower_art = article_text.lower()
                for forbidden in FORBIDDEN_GLOBAL_PHRASES:
                    self.assertNotIn(forbidden, lower_art, f"{rel} <article> contains forbidden phrase: {forbidden}")

                if gid == "top_transfers":
                    expected_lives = "5 lives" if lang == "en" else "5 vidas"
                    self.assertIn(expected_lives, lower_art, f"{rel} <article> must state {expected_lives}")
                if gid == "transfer_destination":
                    expected_dir = "reverse chronological" if lang == "en" else "orden cronológico inverso"
                    self.assertIn(expected_dir, lower_art, f"{rel} <article> must state {expected_dir}")
                if gid == "linem_up":
                    self.assertIn("UEFA", article_text)
                    self.assertIn("FIFA", article_text)


if __name__ == "__main__":
    unittest.main()
