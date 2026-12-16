import json
import pathlib
import re
import subprocess
import unittest
import xml.etree.ElementTree as ET


REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
SITE_ORIGIN = "https://playmaker.best"

LEAGUE_HUB_PAIRS = [
    ("leagues/premier-league/index.html", "es/ligas/premier-league/index.html", "/leagues/premier-league/", "/es/ligas/premier-league/", "premier-league"),
    ("leagues/la-liga/index.html", "es/ligas/la-liga/index.html", "/leagues/la-liga/", "/es/ligas/la-liga/", "laliga"),
    ("leagues/champions-league/index.html", "es/ligas/champions-league/index.html", "/leagues/champions-league/", "/es/ligas/champions-league/", "uefa-champions-league"),
    ("leagues/serie-a/index.html", "es/ligas/serie-a/index.html", "/leagues/serie-a/", "/es/ligas/serie-a/", "serie-a"),
    ("leagues/bundesliga/index.html", "es/ligas/bundesliga/index.html", "/leagues/bundesliga/", "/es/ligas/bundesliga/", "bundesliga"),
    ("leagues/ligue-1/index.html", "es/ligas/ligue-1/index.html", "/leagues/ligue-1/", "/es/ligas/ligue-1/", "ligue-1"),
    ("leagues/world-cup/index.html", "es/ligas/mundial/index.html", "/leagues/world-cup/", "/es/ligas/mundial/", None),
]

GUIDE_PAIRS = [
    ("guides/football-wordle-games/index.html", "es/guias/juegos-wordle-futbol/index.html", "/guides/football-wordle-games/", "/es/guias/juegos-wordle-futbol/"),
    ("guides/how-to-play/index.html", "es/guias/como-jugar/index.html", "/guides/how-to-play/", "/es/guias/como-jugar/"),
]


def extract_json_ld_blocks(html: str):
    blocks = []
    for raw in re.findall(
        r'<script\s+type="application/ld\+json">(.*?)</script>',
        html,
        flags=re.S,
    ):
        parsed = json.loads(raw.strip())
        if isinstance(parsed, dict) and "@graph" in parsed and isinstance(parsed["@graph"], list):
            blocks.extend(parsed["@graph"])
        else:
            blocks.append(parsed)
    return blocks


def extract_visible_faq_questions(html: str):
    questions = []
    for match in re.finditer(r"<details[^>]*>.*?<summary[^>]*>(.*?)</summary>", html, flags=re.S):
        q = re.sub(r"<span[^>]*material-symbols[^>]*>.*?</span>", "", match.group(1), flags=re.S)
        q = re.sub(r"<[^>]+>", "", q)
        q = re.sub(r"\s+", " ", q).strip()
        if q:
            questions.append(q)
    return questions


class TestContentHubsAndGuides(unittest.TestCase):
    def test_league_hubs_exist_and_have_valid_seo_schema_and_copy(self):
        linem_up_data = json.loads((REPO_ROOT / "data/daily_linem_up_games.json").read_text(encoding="utf-8"))
        comp_counts = {}
        for item in linem_up_data:
            comp = item.get("competition_name", "")
            comp_counts[comp] = comp_counts.get(comp, 0) + 1

        for en_rel, es_rel, en_path, es_path, comp_key in LEAGUE_HUB_PAIRS:
            en_url = f"{SITE_ORIGIN}{en_path}"
            es_url = f"{SITE_ORIGIN}{es_path}"
            for lang, rel_path, expected_canonical in (("en", en_rel, en_url), ("es", es_rel, es_url)):
                page_path = REPO_ROOT / rel_path
                self.assertTrue(page_path.exists(), f"Missing league hub: {rel_path}")
                html = page_path.read_text(encoding="utf-8")

                # No unresolved template placeholders
                self.assertNotIn("{peak_scorer}", html)
                self.assertNotIn("{top_transfer_player}", html)
                self.assertNotIn("{linem_count}", html)

                # Canonical & mutual hreflang
                self.assertIn(f'<link rel="canonical" href="{expected_canonical}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="x-default" href="{en_url}"', html)

                # Word count >= 600 in <article>
                article_match = re.search(r"<article[^>]*>(.*?)</article>", html, flags=re.S)
                self.assertIsNotNone(article_match, f"Missing <article> in {rel_path}")
                article_text = re.sub(r"<[^>]+>", " ", article_match.group(1))
                word_count = len(re.findall(r"\b\w+\b", article_text))
                self.assertGreaterEqual(word_count, 600, f"{rel_path} has only {word_count} words in <article>")

                # Freshness grounding
                self.assertIn("June 2026" if lang == "en" else "junio de 2026", html)

                if comp_key is None:
                    # International World Cup hub grounded in nationality transfers & Passport FC
                    expected_nations = (
                        ("Brazil", "France", "England", "Germany", "Argentina", "Uruguay", "Spain", "Italy")
                        if lang == "en"
                        else ("Brasil", "Francia", "Inglaterra", "Alemania", "Argentina", "Uruguay", "España", "Italia")
                    )
                    for nation in expected_nations:
                        self.assertIn(nation, html, f"{rel_path} missing World Cup champion nation {nation}")
                    with open(REPO_ROOT / "games.json", "r", encoding="utf-8") as _fg:
                        _cycle_by_id = {g["id"]: int(g.get("cycleDays", 180)) for g in json.load(_fg)}
                    _nat_rows_fmt = f"{_cycle_by_id['top_transfers'] * 10:,}"
                    _pfc_rows_str = str(_cycle_by_id["passport_fc"] * 4)
                    for marker in (_nat_rows_fmt, "50", _pfc_rows_str, "Neymar", "Kylian Mbappé", "Jude Bellingham", "Florian Wirtz", "Enzo Fernández", "Darwin Núñez", "Kepa Arrizabalaga", "Mateo Retegui"):
                        self.assertIn(marker, html, f"{rel_path} missing verified World Cup dataset marker {marker}")
                    game_prefix = "/es/games/" if lang == "es" else "/games/"
                    for mode in ("top_transfers.html", "passport_fc.html", "transfer_destination.html", "this_and_that.html"):
                        self.assertIn(f"{game_prefix}{mode}", html, f"{rel_path} missing link to {game_prefix}{mode}")
                    self.assertNotIn("PARTIDOS HISTÓRICOS EN LIN'EM UP", html)
                    self.assertNotIn("MATCHES IN LIN'EM UP", html)
                else:
                    # Verified Transfermarkt 2012/13 and 2024/25 seasons present
                    self.assertIn("2012/13", html, f"{rel_path} missing 2012/13 season")
                    self.assertIn("2024/25", html, f"{rel_path} missing 2024/25 season")

                    # Expected Lin'em Up match count appears when > 0, and section omitted when == 0
                    expected_count = comp_counts.get(comp_key, 0)
                    if expected_count > 0:
                        self.assertIn(str(expected_count), html, f"{rel_path} missing verified Lin'em Up count {expected_count}")
                    else:
                        self.assertNotIn("PARTIDOS HISTÓRICOS EN LIN'EM UP", html, f"{rel_path} should omit empty Lin'em Up section")
                        self.assertNotIn("MATCHES IN LIN'EM UP", html, f"{rel_path} should omit empty Lin'em Up section")

                # JSON-LD schemas
                blocks = extract_json_ld_blocks(html)
                types = {b.get("@type") for b in blocks}
                self.assertTrue(
                    {"CollectionPage", "ItemList", "BreadcrumbList", "FAQPage"}.issubset(types),
                    f"{rel_path} missing required schema types; found {types}",
                )

                # FAQ parity
                faq_block = next(b for b in blocks if b.get("@type") == "FAQPage")
                schema_questions = [q["name"] for q in faq_block["mainEntity"]]
                visible_questions = extract_visible_faq_questions(html)
                self.assertEqual(len(visible_questions), len(schema_questions), f"FAQ count mismatch in {rel_path}")
                self.assertGreaterEqual(len(schema_questions), 4)

    def test_guides_exist_have_valid_schema_and_cover_all_active_modes(self):
        games_manifest = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        active_games = [g for g in games_manifest if g.get("active", True)]
        self.assertEqual(len(active_games), 11, "Expected 11 active games in games.json")

        for en_rel, es_rel, en_path, es_path in GUIDE_PAIRS:
            en_url = f"{SITE_ORIGIN}{en_path}"
            es_url = f"{SITE_ORIGIN}{es_path}"
            for lang, rel_path, expected_canonical in (("en", en_rel, en_url), ("es", es_rel, es_url)):
                page_path = REPO_ROOT / rel_path
                self.assertTrue(page_path.exists(), f"Missing guide: {rel_path}")
                html = page_path.read_text(encoding="utf-8")

                # Canonical & mutual hreflang
                self.assertIn(f'<link rel="canonical" href="{expected_canonical}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="x-default" href="{en_url}"', html)

                # Every active game file is linked from the guide
                for g in active_games:
                    link = g["link"] if lang == "en" else g["link_es"]
                    self.assertIn(
                        f"/{link}",
                        html,
                        f"{rel_path} missing link to active game /{link}",
                    )

                # JSON-LD schemas
                blocks = extract_json_ld_blocks(html)
                types = {b.get("@type") for b in blocks}
                self.assertTrue(
                    {"Article", "BreadcrumbList", "FAQPage"}.issubset(types),
                    f"{rel_path} missing required schema types; found {types}",
                )

                # FAQ parity
                faq_block = next(b for b in blocks if b.get("@type") == "FAQPage")
                schema_questions = [q["name"] for q in faq_block["mainEntity"]]
                visible_questions = extract_visible_faq_questions(html)
                self.assertEqual(len(visible_questions), len(schema_questions), f"FAQ count mismatch in {rel_path}")
                self.assertGreaterEqual(len(schema_questions), 4)

    def test_i18n_counterpart_url_mapping_for_hubs_and_guides(self):
        script = r"""
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');

        function runCase(pathname, targetLang) {
          const sandbox = {
            window: {
              location: { pathname, search: '', hash: '' },
              addEventListener: () => {},
            },
            document: {
              documentElement: { lang: pathname.startsWith('/es/') ? 'es' : 'en' },
              querySelector: () => null,
              querySelectorAll: () => [],
              addEventListener: () => {},
              readyState: 'complete',
            },
            localStorage: { getItem: () => null, setItem: () => {} },
            navigator: { language: 'en-US' },
          };
          vm.runInNewContext(code, sandbox);
          return sandbox.window.FootyI18n.getCounterpartUrl(targetLang);
        }

        const pairs = [
          ['/leagues/premier-league/', '/es/ligas/premier-league/'],
          ['/leagues/premier-league/index.html', '/es/ligas/premier-league/'],
          ['/leagues/la-liga/', '/es/ligas/la-liga/'],
          ['/leagues/champions-league/', '/es/ligas/champions-league/'],
          ['/leagues/serie-a/', '/es/ligas/serie-a/'],
          ['/leagues/bundesliga/', '/es/ligas/bundesliga/'],
          ['/leagues/ligue-1/', '/es/ligas/ligue-1/'],
          ['/leagues/world-cup/', '/es/ligas/mundial/'],
          ['/leagues/world-cup/index.html', '/es/ligas/mundial/'],
          ['/guides/football-wordle-games/', '/es/guias/juegos-wordle-futbol/'],
          ['/guides/football-wordle-games/index.html', '/es/guias/juegos-wordle-futbol/'],
          ['/guides/how-to-play/', '/es/guias/como-jugar/'],
          ['/trivia/', '/es/trivia/'],
          ['/trivia/index.html', '/es/trivia/'],
          ['/answers/', '/es/respuestas/'],
          ['/answers/index.html', '/es/respuestas/'],
        ];

        for (const [enPath, esPath] of pairs) {
          const gotEs = runCase(enPath, 'es');
          if (gotEs !== esPath) {
            throw new Error(`EN->ES mismatch for ${enPath}: expected ${esPath}, got ${gotEs}`);
          }
          const expectedEn = enPath.replace(/index\.html$/, '');
          const gotEn = runCase(esPath, 'en');
          if (gotEn !== expectedEn) {
            throw new Error(`ES->EN mismatch for ${esPath}: expected ${expectedEn}, got ${gotEn}`);
          }
        }
        console.log('OK');
        """
        result = subprocess.run(
            ["node", "-e", script],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, f"footy-i18n.js test failed: {result.stderr}")
        self.assertIn("OK", result.stdout)

    def test_sitemap_robots_and_homepage_discovery(self):
        sitemap_xml = (REPO_ROOT / "sitemap.xml").read_text(encoding="utf-8")
        root = ET.fromstring(sitemap_xml)
        ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        locs = [el.text.strip() for el in root.findall("sm:url/sm:loc", ns)]

        self.assertEqual(len(locs), len(set(locs)), "Duplicate URLs in sitemap.xml")
        self.assertEqual(len(locs), 55, f"Expected 55 URLs in sitemap.xml, found {len(locs)}")

        expected_new = [
            f"{SITE_ORIGIN}/games/this_and_that.html",
            f"{SITE_ORIGIN}/es/games/this_and_that.html",
            f"{SITE_ORIGIN}/leagues/premier-league/",
            f"{SITE_ORIGIN}/es/ligas/premier-league/",
            f"{SITE_ORIGIN}/leagues/la-liga/",
            f"{SITE_ORIGIN}/es/ligas/la-liga/",
            f"{SITE_ORIGIN}/leagues/champions-league/",
            f"{SITE_ORIGIN}/es/ligas/champions-league/",
            f"{SITE_ORIGIN}/leagues/serie-a/",
            f"{SITE_ORIGIN}/es/ligas/serie-a/",
            f"{SITE_ORIGIN}/leagues/bundesliga/",
            f"{SITE_ORIGIN}/es/ligas/bundesliga/",
            f"{SITE_ORIGIN}/leagues/ligue-1/",
            f"{SITE_ORIGIN}/es/ligas/ligue-1/",
            f"{SITE_ORIGIN}/leagues/world-cup/",
            f"{SITE_ORIGIN}/es/ligas/mundial/",
            f"{SITE_ORIGIN}/guides/football-wordle-games/",
            f"{SITE_ORIGIN}/es/guias/juegos-wordle-futbol/",
            f"{SITE_ORIGIN}/guides/how-to-play/",
            f"{SITE_ORIGIN}/es/guias/como-jugar/",
            f"{SITE_ORIGIN}/trivia/",
            f"{SITE_ORIGIN}/es/trivia/",
            f"{SITE_ORIGIN}/answers/",
            f"{SITE_ORIGIN}/es/respuestas/",
        ]
        for url in expected_new:
            self.assertIn(url, locs, f"Missing {url} in sitemap.xml")

        # Every sitemap URL resolves to an existing static file
        for loc in locs:
            rel = loc.replace(SITE_ORIGIN, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            self.assertTrue((REPO_ROOT / rel).exists(), f"Sitemap URL {loc} missing file {rel}")

        # robots.txt allows all new hubs and guides
        robots = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        for path in (
            "Allow: /leagues/",
            "Allow: /es/ligas/",
            "Allow: /guides/",
            "Allow: /es/guias/",
            "Allow: /trivia/",
            "Allow: /es/trivia/",
            "Allow: /answers/",
            "Allow: /es/respuestas/",
        ):
            self.assertIn(path, robots)

        # Homepage US soccer terminology & below-the-fold discovery links
        en_home = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        es_home = (REPO_ROOT / "es/index.html").read_text(encoding="utf-8")
        llms_txt = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")

        self.assertIn("soccer", en_home.lower())
        self.assertIn("soccer", llms_txt.lower())
        for en_slug, es_slug in (
            ("premier-league", "premier-league"),
            ("la-liga", "la-liga"),
            ("champions-league", "champions-league"),
            ("serie-a", "serie-a"),
            ("bundesliga", "bundesliga"),
            ("ligue-1", "ligue-1"),
            ("world-cup", "mundial"),
        ):
            self.assertIn(f"leagues/{en_slug}/", en_home)
            self.assertIn(f"ligas/{es_slug}/", es_home)
            self.assertIn(f"/leagues/{en_slug}/", llms_txt)
            self.assertIn(f"/es/ligas/{es_slug}/", llms_txt)
        for guide in ("guides/football-wordle-games/", "guides/how-to-play/"):
            self.assertIn(guide, en_home)
            self.assertIn(f"/{guide}", llms_txt)
        for guide in ("guias/juegos-wordle-futbol/", "guias/como-jugar/"):
            self.assertIn(guide, es_home)
            self.assertIn(f"/es/{guide}", llms_txt)

    def test_hubs_and_guides_have_localized_footer_legal_links(self):
        all_pairs = [
            (en_rel, es_rel) for en_rel, es_rel, *_ in LEAGUE_HUB_PAIRS
        ] + [
            (en_rel, es_rel) for en_rel, es_rel, *_ in GUIDE_PAIRS
        ]
        self.assertEqual(len(all_pairs), 9)

        for en_rel, es_rel in all_pairs:
            en_html = (REPO_ROOT / en_rel).read_text(encoding="utf-8")
            en_footer_match = re.search(r"<footer[^>]*>(.*?)</footer>", en_html, flags=re.S)
            self.assertIsNotNone(en_footer_match, f"Missing <footer> in {en_rel}")
            en_footer = en_footer_match.group(1)
            for href, label in (
                ("/about.html", "About"),
                ("/privacy.html", "Privacy Policy"),
                ("/terms.html", "Terms &amp; Conditions"),
            ):
                self.assertIn(f'href="{href}"', en_footer, f"{en_rel} footer missing {href}")
                self.assertIn(label, en_footer, f"{en_rel} footer missing {label}")
                self.assertTrue((REPO_ROOT / href.lstrip("/")).exists(), f"Missing target file for {href}")
            self.assertIn('data-action="open-cookie-settings"', en_footer)

            es_html = (REPO_ROOT / es_rel).read_text(encoding="utf-8")
            es_footer_match = re.search(r"<footer[^>]*>(.*?)</footer>", es_html, flags=re.S)
            self.assertIsNotNone(es_footer_match, f"Missing <footer> in {es_rel}")
            es_footer = es_footer_match.group(1)
            for href, label in (
                ("/es/about.html", "Acerca de"),
                ("/es/privacy.html", "Política de Privacidad"),
                ("/es/terms.html", "Términos y Condiciones"),
            ):
                self.assertIn(f'href="{href}"', es_footer, f"{es_rel} footer missing {href}")
                self.assertIn(label, es_footer, f"{es_rel} footer missing {label}")
                self.assertTrue((REPO_ROOT / href.lstrip("/")).exists(), f"Missing target file for {href}")
            self.assertIn('data-action="open-cookie-settings"', es_footer)
            self.assertIn("Preferencias de Cookies", es_footer)
            self.assertNotIn('hreflang="en"', es_footer, f"{es_rel} footer must not include hreflang='en' on Spanish legal links")
            self.assertNotIn('href="/about.html"', es_footer)
            self.assertNotIn('href="/privacy.html"', es_footer)
            self.assertNotIn('href="/terms.html"', es_footer)


if __name__ == "__main__":
    unittest.main()
