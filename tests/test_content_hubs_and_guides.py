import functools
import http.server
import json
import pathlib
import re
import subprocess
import threading
import unittest
import xml.etree.ElementTree as ET
from html.parser import HTMLParser


REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
SITE_ORIGIN = "https://playmaker.best"

LEAGUE_HUB_PAIRS = [
    (
        "leagues/premier-league/index.html",
        "es/ligas/premier-league/index.html",
        "/leagues/premier-league/",
        "/es/ligas/premier-league/",
        "premier-league",
    ),
    (
        "leagues/la-liga/index.html",
        "es/ligas/la-liga/index.html",
        "/leagues/la-liga/",
        "/es/ligas/la-liga/",
        "laliga",
    ),
    (
        "leagues/champions-league/index.html",
        "es/ligas/champions-league/index.html",
        "/leagues/champions-league/",
        "/es/ligas/champions-league/",
        "uefa-champions-league",
    ),
    (
        "leagues/serie-a/index.html",
        "es/ligas/serie-a/index.html",
        "/leagues/serie-a/",
        "/es/ligas/serie-a/",
        "serie-a",
    ),
    (
        "leagues/bundesliga/index.html",
        "es/ligas/bundesliga/index.html",
        "/leagues/bundesliga/",
        "/es/ligas/bundesliga/",
        "bundesliga",
    ),
    (
        "leagues/ligue-1/index.html",
        "es/ligas/ligue-1/index.html",
        "/leagues/ligue-1/",
        "/es/ligas/ligue-1/",
        "ligue-1",
    ),
    (
        "leagues/world-cup/index.html",
        "es/ligas/mundial/index.html",
        "/leagues/world-cup/",
        "/es/ligas/mundial/",
        None,
    ),
]

GUIDE_PAIRS = [
    (
        "guides/football-wordle-games/index.html",
        "es/guias/juegos-wordle-futbol/index.html",
        "/guides/football-wordle-games/",
        "/es/guias/juegos-wordle-futbol/",
    ),
    (
        "guides/how-to-play/index.html",
        "es/guias/como-jugar/index.html",
        "/guides/how-to-play/",
        "/es/guias/como-jugar/",
    ),
    (
        "guides/transfer-trivia-fact-check/index.html",
        "es/guias/verificacion-datos-fichajes/index.html",
        "/guides/transfer-trivia-fact-check/",
        "/es/guias/verificacion-datos-fichajes/",
    ),
    (
        "guides/more-or-less-strategy/index.html",
        "es/guias/estrategia-mas-o-menos/index.html",
        "/guides/more-or-less-strategy/",
        "/es/guias/estrategia-mas-o-menos/",
    ),
    (
        "guides/transfer-destination-strategy/index.html",
        "es/guias/estrategia-destino-de-fichaje/index.html",
        "/guides/transfer-destination-strategy/",
        "/es/guias/estrategia-destino-de-fichaje/",
    ),
    (
        "guides/linem-up-strategy/index.html",
        "es/guias/estrategia-once-inicial/index.html",
        "/guides/linem-up-strategy/",
        "/es/guias/estrategia-once-inicial/",
    ),
    (
        "guides/top-transfers-strategy/index.html",
        "es/guias/estrategia-top-fichajes/index.html",
        "/guides/top-transfers-strategy/",
        "/es/guias/estrategia-top-fichajes/",
    ),
    (
        "guides/club-connect-strategy/index.html",
        "es/guias/estrategia-conexion-de-clubes/index.html",
        "/guides/club-connect-strategy/",
        "/es/guias/estrategia-conexion-de-clubes/",
    ),
    (
        "guides/player-chain-strategy/index.html",
        "es/guias/estrategia-cadena-de-jugadores/index.html",
        "/guides/player-chain-strategy/",
        "/es/guias/estrategia-cadena-de-jugadores/",
    ),
    (
        "guides/teammates-strategy/index.html",
        "es/guias/estrategia-companeros/index.html",
        "/guides/teammates-strategy/",
        "/es/guias/estrategia-companeros/",
    ),
    (
        "guides/top-scorers-strategy/index.html",
        "es/guias/estrategia-maximos-goleadores/index.html",
        "/guides/top-scorers-strategy/",
        "/es/guias/estrategia-maximos-goleadores/",
    ),
    (
        "guides/daily-football-trivia-alternatives/index.html",
        "es/guias/alternativas-trivia-futbol-diaria/index.html",
        "/guides/daily-football-trivia-alternatives/",
        "/es/guias/alternativas-trivia-futbol-diaria/",
    ),
]

MULTI_MODE_GUIDE_PATHS = {
    "/guides/football-wordle-games/",
    "/guides/how-to-play/",
    "/guides/transfer-trivia-fact-check/",
}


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
    for match in re.finditer(r"<details([^>]*)>.*?<summary[^>]*>(.*?)</summary>", html, flags=re.S):
        if "data-quiz-crawlable" in match.group(1):
            continue
        q = re.sub(r"<span[^>]*material-symbols[^>]*>.*?</span>", "", match.group(2), flags=re.S)
        q = re.sub(r"<[^>]+>", "", q)
        q = re.sub(r"\s+", " ", q).strip()
        if q:
            questions.append(q)
    return questions


class TestContentHubsAndGuides(unittest.TestCase):
    def test_league_hubs_exist_and_have_valid_seo_schema_and_copy(self):
        linem_up_data = json.loads(
            (REPO_ROOT / "data/daily_linem_up_games.json").read_text(encoding="utf-8")
        )
        comp_counts = {}
        for item in linem_up_data:
            comp = item.get("competition_name", "")
            comp_counts[comp] = comp_counts.get(comp, 0) + 1

        for en_rel, es_rel, en_path, es_path, comp_key in LEAGUE_HUB_PAIRS:
            en_url = f"{SITE_ORIGIN}{en_path}"
            es_url = f"{SITE_ORIGIN}{es_path}"
            for lang, rel_path, expected_canonical in (
                ("en", en_rel, en_url),
                ("es", es_rel, es_url),
            ):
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

                # 3-level BreadcrumbList and HTML breadcrumb anchor pointing to /leagues/ or /es/ligas/
                expected_leagues_href = "/es/ligas/" if lang == "es" else "/leagues/"
                self.assertIn(
                    f'href="{expected_leagues_href}"',
                    html,
                    f"{rel_path} missing HTML breadcrumb link to {expected_leagues_href}",
                )
                ld_nodes = []
                for raw_ld in re.findall(
                    r'<script type="application/ld\+json">(.*?)</script>', html, flags=re.S
                ):
                    parsed_ld = json.loads(raw_ld)
                    ld_nodes.extend(
                        parsed_ld.get("@graph", [parsed_ld]) if isinstance(parsed_ld, dict) else []
                    )
                bc_node = next(
                    (
                        n
                        for n in ld_nodes
                        if isinstance(n, dict) and n.get("@type") == "BreadcrumbList"
                    ),
                    None,
                )
                self.assertIsNotNone(bc_node, f"{rel_path} missing BreadcrumbList JSON-LD")
                bc_items = bc_node.get("itemListElement", [])
                self.assertEqual(
                    len(bc_items),
                    3,
                    f"{rel_path} league hub BreadcrumbList must have 3 levels, got {len(bc_items)}",
                )
                self.assertEqual(
                    bc_items[1].get("item"),
                    f"{SITE_ORIGIN}{expected_leagues_href}",
                    f"{rel_path} level-2 breadcrumb must point to {SITE_ORIGIN}{expected_leagues_href}",
                )

                # Word count >= 600 in <article>
                article_match = re.search(r"<article[^>]*>(.*?)</article>", html, flags=re.S)
                self.assertIsNotNone(article_match, f"Missing <article> in {rel_path}")
                article_text = re.sub(r"<[^>]+>", " ", article_match.group(1))
                word_count = len(re.findall(r"\b\w+\b", article_text))
                self.assertGreaterEqual(
                    word_count, 600, f"{rel_path} has only {word_count} words in <article>"
                )

                # Freshness grounding
                self.assertIn("June 2026" if lang == "en" else "junio de 2026", html)

                if comp_key is None:
                    # International World Cup hub grounded in nationality transfers & Passport FC
                    expected_nations = (
                        (
                            "Brazil",
                            "France",
                            "England",
                            "Germany",
                            "Argentina",
                            "Uruguay",
                            "Spain",
                            "Italy",
                        )
                        if lang == "en"
                        else (
                            "Brasil",
                            "Francia",
                            "Inglaterra",
                            "Alemania",
                            "Argentina",
                            "Uruguay",
                            "España",
                            "Italia",
                        )
                    )
                    for nation in expected_nations:
                        self.assertIn(
                            nation, html, f"{rel_path} missing World Cup champion nation {nation}"
                        )
                    with open(REPO_ROOT / "games.json", encoding="utf-8") as _fg:
                        _cycle_by_id = {
                            g["id"]: int(g.get("cycleDays", 180)) for g in json.load(_fg)
                        }
                    _nat_rows_fmt = f"{_cycle_by_id['top_transfers'] * 10:,}"
                    _pfc_rows_str = str(_cycle_by_id["passport_fc"] * 4)
                    for marker in (
                        _nat_rows_fmt,
                        "50",
                        _pfc_rows_str,
                        "Neymar",
                        "Kylian Mbappé",
                        "Jude Bellingham",
                        "Florian Wirtz",
                        "Enzo Fernández",
                        "Darwin Núñez",
                        "Kepa Arrizabalaga",
                        "Mateo Retegui",
                    ):
                        self.assertIn(
                            marker,
                            html,
                            f"{rel_path} missing verified World Cup dataset marker {marker}",
                        )
                    wc_top_transfers_href = (
                        "/es/ligas/mundial/top-fichajes/"
                        if lang == "es"
                        else "/leagues/world-cup/top-transfers/"
                    )
                    wc_this_and_that_href = (
                        "/es/ligas/mundial/esto-y-aquello/"
                        if lang == "es"
                        else "/leagues/world-cup/this-and-that/"
                    )
                    wc_player_chain_href = (
                        "/es/ligas/mundial/cadena-de-jugadores/"
                        if lang == "es"
                        else "/leagues/world-cup/player-chain/"
                    )
                    for promoted_href in (
                        wc_top_transfers_href,
                        wc_this_and_that_href,
                        wc_player_chain_href,
                    ):
                        self.assertIn(
                            f'href="{promoted_href}"',
                            html,
                            f"{rel_path} missing promoted canonical link to {promoted_href}",
                        )
                    for promoted_mode_href in (
                        "/es/ligas/mundial/pasaporte-fc/"
                        if lang == "es"
                        else "/leagues/world-cup/passport-fc/",
                        "/es/ligas/mundial/destino-de-fichaje/"
                        if lang == "es"
                        else "/leagues/world-cup/transfer-destination/",
                        "/es/ligas/mundial/companeros/"
                        if lang == "es"
                        else "/leagues/world-cup/teammates/",
                    ):
                        self.assertIn(
                            f'href="{promoted_mode_href}"',
                            html,
                            f"{rel_path} missing promoted link to {promoted_mode_href}",
                        )
                    self.assertNotIn("PARTIDOS HISTÓRICOS EN ONCE INICIAL", html)
                    self.assertNotIn("MATCHES IN LIN'EM UP", html)
                else:
                    # Verified Transfermarkt 2012/13 and 2024/25 seasons present
                    self.assertIn("2012/13", html, f"{rel_path} missing 2012/13 season")
                    self.assertIn("2024/25", html, f"{rel_path} missing 2024/25 season")

                    # Expected Lin'em Up match count appears when > 0, and section omitted when == 0
                    expected_count = comp_counts.get(comp_key, 0)
                    if expected_count > 0:
                        self.assertIn(
                            str(expected_count),
                            html,
                            f"{rel_path} missing verified Lin'em Up count {expected_count}",
                        )
                    else:
                        self.assertNotIn(
                            "PARTIDOS HISTÓRICOS EN ONCE INICIAL",
                            html,
                            f"{rel_path} should omit empty Once Inicial section",
                        )
                        self.assertNotIn(
                            "MATCHES IN LIN'EM UP",
                            html,
                            f"{rel_path} should omit empty Lin'em Up section",
                        )

                # Teammates / Compañeros card, diversity_3 Material Symbol, and Spanish entity purity
                league_slug = en_path.strip("/").split("/")[-1]
                expected_teammates_href = (
                    f"/es/ligas/{'mundial' if league_slug == 'world-cup' else league_slug}/companeros/"
                    if lang == "es"
                    else f"/leagues/{league_slug}/teammates/"
                )
                self.assertIn(
                    expected_teammates_href,
                    html,
                    f"{rel_path} missing Teammates/Compañeros card link",
                )
                self.assertIn(
                    "diversity_3", html, f"{rel_path} missing diversity_3 Material Symbol"
                )
                if lang == "es":
                    self.assertNotIn(
                        "Lin'em Up", html, f"{rel_path} must use Once Inicial instead of Lin'em Up"
                    )

                # JSON-LD schemas
                blocks = extract_json_ld_blocks(html)
                types = {b.get("@type") for b in blocks}
                self.assertTrue(
                    {"CollectionPage", "ItemList", "BreadcrumbList", "FAQPage"}.issubset(types),
                    f"{rel_path} missing required schema types; found {types}",
                )

                # ItemList includes the promoted Teammates/Compañeros league URL and matches mode pill count
                league_slug = en_path.strip("/").split("/")[-1]
                item_list = next(b for b in blocks if b.get("@type") == "ItemList")
                item_urls = [el.get("url", "") for el in item_list.get("itemListElement", [])]
                self.assertIn(
                    f"{SITE_ORIGIN}{expected_teammates_href}",
                    item_urls,
                    f"{rel_path} ItemList JSON-LD missing {expected_teammates_href}",
                )
                expected_pill = (
                    f"{len(item_urls)} MODOS INSTANTÁNEOS"
                    if lang == "es"
                    else f"{len(item_urls)} INSTANT-PLAY MODES"
                )
                self.assertIn(
                    expected_pill, html, f"{rel_path} missing dynamic pill '{expected_pill}'"
                )

                # FAQ parity
                faq_block = next(b for b in blocks if b.get("@type") == "FAQPage")
                schema_questions = [q["name"] for q in faq_block["mainEntity"]]
                visible_questions = extract_visible_faq_questions(html)
                self.assertEqual(
                    len(visible_questions),
                    len(schema_questions),
                    f"FAQ count mismatch in {rel_path}",
                )
                self.assertGreaterEqual(len(schema_questions), 4)

    def test_guides_exist_have_valid_schema_and_cover_all_active_modes(self):
        games_manifest = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        active_games = [g for g in games_manifest if g.get("active", True)]
        self.assertEqual(len(active_games), 14, "Expected 14 active games in games.json")

        for en_rel, es_rel, en_path, es_path in GUIDE_PAIRS:
            en_url = f"{SITE_ORIGIN}{en_path}"
            es_url = f"{SITE_ORIGIN}{es_path}"
            for lang, rel_path, expected_canonical in (
                ("en", en_rel, en_url),
                ("es", es_rel, es_url),
            ):
                page_path = REPO_ROOT / rel_path
                self.assertTrue(page_path.exists(), f"Missing guide: {rel_path}")
                html = page_path.read_text(encoding="utf-8")

                # Canonical & mutual hreflang
                self.assertIn(f'<link rel="canonical" href="{expected_canonical}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}"', html)
                self.assertIn(f'<link rel="alternate" hreflang="x-default" href="{en_url}"', html)

                # Every active game file is linked from multi-mode hub guides
                if en_path in MULTI_MODE_GUIDE_PATHS:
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
                self.assertEqual(
                    len(visible_questions),
                    len(schema_questions),
                    f"FAQ count mismatch in {rel_path}",
                )
                self.assertGreaterEqual(len(schema_questions), 4)

    def test_i18n_counterpart_url_mapping_for_hubs_and_guides(self):
        script = r"""
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-i18n.js', 'utf8');

        function runCase(pathname, targetLang, hreflangMap = null, origin = 'https://playmaker.best', search = '', hash = '') {
          const sandbox = {
            URL,
            window: {
              location: {
                pathname,
                search,
                hash,
                origin,
              },
              addEventListener: () => {},
            },
            document: {
              documentElement: { lang: pathname.startsWith('/es/') ? 'es' : 'en' },
              querySelector: (sel) => {
                if (!hreflangMap) return null;
                const m = sel.match(/hreflang="([^"]+)"/);
                if (m && hreflangMap[m[1]]) {
                  return { getAttribute: () => hreflangMap[m[1]] };
                }
                return null;
              },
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
          ['/guides/', '/es/guias/'],
          ['/guides/index.html', '/es/guias/'],
          ['/guides/football-wordle-games/', '/es/guias/juegos-wordle-futbol/'],
          ['/guides/football-wordle-games/index.html', '/es/guias/juegos-wordle-futbol/'],
          ['/guides/how-to-play/', '/es/guias/como-jugar/'],
          ['/guides/transfer-trivia-fact-check/', '/es/guias/verificacion-datos-fichajes/'],
          ['/guides/transfer-trivia-fact-check/index.html', '/es/guias/verificacion-datos-fichajes/'],
          ['/guides/more-or-less-strategy/', '/es/guias/estrategia-mas-o-menos/'],
          ['/guides/more-or-less-strategy/index.html', '/es/guias/estrategia-mas-o-menos/'],
          ['/guides/transfer-destination-strategy/', '/es/guias/estrategia-destino-de-fichaje/'],
          ['/guides/linem-up-strategy/', '/es/guias/estrategia-once-inicial/'],
          ['/guides/top-transfers-strategy/', '/es/guias/estrategia-top-fichajes/'],
          ['/guides/daily-football-trivia-alternatives/', '/es/guias/alternativas-trivia-futbol-diaria/'],
          ['/guides/2-player-football-trivia/', '/es/guias/trivia-futbol-2-jugadores/'],
          ['/guides/2-player-football-trivia/index.html', '/es/guias/trivia-futbol-2-jugadores/'],
          ['/guides/football-trivia-mistakes/', '/es/guias/errores-trivia-futbol/'],
          ['/guides/football-trivia-mistakes/index.html', '/es/guias/errores-trivia-futbol/'],
          ['/clubs/', '/es/clubes/'],
          ['/clubs/index.html', '/es/clubes/'],
          ['/clubs/ac-milan/', '/es/clubes/ac-milan/'],
          ['/clubs/arsenal/', '/es/clubes/arsenal/'],
          ['/clubs/barcelona/', '/es/clubes/barcelona/'],
          ['/clubs/bayern-munich/', '/es/clubes/bayern-munich/'],
          ['/clubs/juventus/', '/es/clubes/juventus/'],
          ['/clubs/liverpool/', '/es/clubes/liverpool/'],
          ['/clubs/manchester-united/', '/es/clubes/manchester-united/'],
          ['/clubs/real-madrid/', '/es/clubes/real-madrid/'],
          ['/nations/', '/es/selecciones/'],
          ['/nations/index.html', '/es/selecciones/'],
          ['/nations/argentina/', '/es/selecciones/argentina/'],
          ['/nations/brazil/', '/es/selecciones/brasil/'],
          ['/nations/england/', '/es/selecciones/inglaterra/'],
          ['/nations/france/', '/es/selecciones/francia/'],
          ['/nations/germany/', '/es/selecciones/alemania/'],
          ['/nations/italy/', '/es/selecciones/italia/'],
          ['/nations/spain/', '/es/selecciones/espana/'],
          ['/nations/uruguay/', '/es/selecciones/uruguay/'],
          ['/trivia/', '/es/trivia/'],
          ['/trivia/index.html', '/es/trivia/'],
          ['/answers/', '/es/respuestas/'],
          ['/answers/index.html', '/es/respuestas/'],
        ];

        // All 82 promoted League x Mode routes (6 leagues x 6 modes + world-cup x 5 modes = 41 pairs)
        const modePairs = [
          ['club-connect', 'conexion-de-clubes'],
          ['top-transfers', 'top-fichajes'],
          ['top-scorers', 'maximos-goleadores'],
          ['linem-up', 'once-inicial'],
          ['player-chain', 'cadena-de-jugadores'],
          ['this-and-that', 'esto-y-aquello'],
        ];
        const fullLeagues = [
          'premier-league',
          'la-liga',
          'champions-league',
          'serie-a',
          'bundesliga',
          'ligue-1',
        ];
        let leagueModeCount = 0;
        for (const league of fullLeagues) {
          for (const [mEn, mEs] of modePairs) {
            pairs.push([`/leagues/${league}/${mEn}/`, `/es/ligas/${league}/${mEs}/`]);
            leagueModeCount += 2;
          }
        }
        for (const [mEn, mEs] of modePairs) {
          if (mEn === 'club-connect') continue;
          pairs.push([`/leagues/world-cup/${mEn}/`, `/es/ligas/mundial/${mEs}/`]);
          leagueModeCount += 2;
        }
        if (leagueModeCount !== 82) {
          throw new Error(`Expected 82 League x Mode routes, got ${leagueModeCount}`);
        }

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

        // Verify world-cup/club-connect is NOT registered in R_EN/R_ES
        if (runCase('/leagues/world-cup/club-connect/', 'es') === '/es/ligas/world-cup/conexion-de-clubes/') {
          throw new Error('world-cup/club-connect must not be registered');
        }

        // Verify hreflang-first precedence over naive /leagues/ <-> /es/ligas/ prefix swap
        const hreflangEs = runCase('/leagues/mls/linem-up/', 'es', {
          es: 'https://playmaker.best/es/ligas/mls/once-inicial/',
        });
        if (hreflangEs !== '/es/ligas/mls/once-inicial/') {
          throw new Error(`Expected hreflang ES pathname, got ${hreflangEs}`);
        }
        const hreflangEn = runCase('/es/ligas/mls/once-inicial/', 'en', {
          en: 'https://playmaker.best/leagues/mls/linem-up/',
        });
        if (hreflangEn !== '/leagues/mls/linem-up/') {
          throw new Error(`Expected hreflang EN pathname, got ${hreflangEn}`);
        }

        // Verify localhost & preview hosts accept canonical https://playmaker.best hreflang and preserve search/hash
        const localhostHreflang = runCase(
          '/leagues/mls/linem-up/',
          'es',
          { es: 'https://playmaker.best/es/ligas/mls/once-inicial/' },
          'http://127.0.0.1:8000',
          '?ref=preview',
          '#top'
        );
        if (localhostHreflang !== '/es/ligas/mls/once-inicial/?ref=preview#top') {
          throw new Error(`Expected localhost hreflang pathname with suffix, got ${localhostHreflang}`);
        }
        const previewHreflang = runCase(
          '/es/ligas/mls/once-inicial/',
          'en',
          { en: 'https://playmaker.best/leagues/mls/linem-up/' },
          'https://playmaker-preview--pr123.web.app',
          '?utm=1',
          '#sec'
        );
        if (previewHreflang !== '/leagues/mls/linem-up/?utm=1#sec') {
          throw new Error(`Expected preview hreflang pathname with suffix, got ${previewHreflang}`);
        }

        // Verify untrusted external origins in hreflang are rejected
        const untrustedEs = runCase(
          '/unregistered-page/',
          'es',
          { es: 'https://evil.example/es/phish/' },
          'http://127.0.0.1:8000'
        );
        if (untrustedEs !== '/es/') {
          throw new Error(`Expected untrusted hreflang origin to be rejected, got ${untrustedEs}`);
        }
        const untrustedLookalike = runCase(
          '/unregistered-page/',
          'es',
          { es: 'https://playmaker.best.evil.example/es/phish/' },
          'https://playmaker.best'
        );
        if (untrustedLookalike !== '/es/') {
          throw new Error(`Expected lookalike hreflang origin to be rejected, got ${untrustedLookalike}`);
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
        self.assertTrue(root.tag.endswith("sitemapindex"))
        child_files = [
            REPO_ROOT / el.text.strip().replace(SITE_ORIGIN, "", 1).lstrip("/")
            for el in root.findall("sm:sitemap/sm:loc", ns)
        ]
        url_nodes = []
        for child_file in child_files:
            self.assertTrue(child_file.is_file(), f"Missing child sitemap: {child_file}")
            child_root = ET.fromstring(child_file.read_text(encoding="utf-8"))
            url_nodes.extend(child_root.findall("sm:url", ns))
        locs = [el.findtext("sm:loc", default="", namespaces=ns).strip() for el in url_nodes]

        self.assertEqual(len(locs), len(set(locs)), "Duplicate URLs in sitemap.xml")
        dated_dirs = sorted(
            d.name
            for d in (REPO_ROOT / "answers").iterdir()
            if d.is_dir()
            and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.name)
            and (d / "index.html").is_file()
            and (REPO_ROOT / "es" / "respuestas" / d.name / "index.html").is_file()
            and (REPO_ROOT / "pt" / "respostas" / d.name / "index.html").is_file()
        )
        self.assertGreaterEqual(len(dated_dirs), 7)
        self.assertLessEqual(len(dated_dirs), 90)
        expected_total = 647 + 3 * len(dated_dirs)
        self.assertEqual(
            len(locs),
            expected_total,
            f"Expected {expected_total} URLs across sitemap index, found {len(locs)}",
        )
        for loc in locs:
            self.assertNotRegex(loc, r"_d[1-7]\.html$")
        lastmod_by_loc = {
            el.findtext("sm:loc", default="", namespaces=ns).strip(): el.findtext(
                "sm:lastmod", default="", namespaces=ns
            ).strip()
            for el in url_nodes
        }
        for d_str in dated_dirs:
            self.assertEqual(lastmod_by_loc.get(f"{SITE_ORIGIN}/answers/{d_str}/"), d_str)
            self.assertEqual(lastmod_by_loc.get(f"{SITE_ORIGIN}/es/respuestas/{d_str}/"), d_str)
            self.assertEqual(lastmod_by_loc.get(f"{SITE_ORIGIN}/pt/respostas/{d_str}/"), d_str)

        expected_new = [
            f"{SITE_ORIGIN}/games/this_and_that.html",
            f"{SITE_ORIGIN}/es/games/this_and_that.html",
            f"{SITE_ORIGIN}/leagues/",
            f"{SITE_ORIGIN}/es/ligas/",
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
            f"{SITE_ORIGIN}/guides/",
            f"{SITE_ORIGIN}/es/guias/",
            f"{SITE_ORIGIN}/guides/football-wordle-games/",
            f"{SITE_ORIGIN}/es/guias/juegos-wordle-futbol/",
            f"{SITE_ORIGIN}/guides/how-to-play/",
            f"{SITE_ORIGIN}/es/guias/como-jugar/",
            f"{SITE_ORIGIN}/guides/transfer-trivia-fact-check/",
            f"{SITE_ORIGIN}/es/guias/verificacion-datos-fichajes/",
            f"{SITE_ORIGIN}/guides/more-or-less-strategy/",
            f"{SITE_ORIGIN}/es/guias/estrategia-mas-o-menos/",
            f"{SITE_ORIGIN}/guides/transfer-destination-strategy/",
            f"{SITE_ORIGIN}/es/guias/estrategia-destino-de-fichaje/",
            f"{SITE_ORIGIN}/guides/linem-up-strategy/",
            f"{SITE_ORIGIN}/es/guias/estrategia-once-inicial/",
            f"{SITE_ORIGIN}/guides/top-transfers-strategy/",
            f"{SITE_ORIGIN}/es/guias/estrategia-top-fichajes/",
            f"{SITE_ORIGIN}/guides/daily-football-trivia-alternatives/",
            f"{SITE_ORIGIN}/es/guias/alternativas-trivia-futbol-diaria/",
            f"{SITE_ORIGIN}/guides/2-player-football-trivia/",
            f"{SITE_ORIGIN}/es/guias/trivia-futbol-2-jugadores/",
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
            "Allow: /llms-full.txt",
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
        self.assertIn("/guides/transfer-trivia-fact-check/", llms_txt)
        for guide in ("guias/juegos-wordle-futbol/", "guias/como-jugar/"):
            self.assertIn(guide, es_home)
            self.assertIn(f"/es/{guide}", llms_txt)
        self.assertIn("/es/guias/verificacion-datos-fichajes/", llms_txt)
        self.assertIn(f"{SITE_ORIGIN}/leagues/", llms_txt)
        self.assertIn(f"{SITE_ORIGIN}/es/ligas/", llms_txt)
        llms_full_txt = (REPO_ROOT / "llms-full.txt").read_text(encoding="utf-8")
        self.assertIn(f"{SITE_ORIGIN}/leagues/", llms_full_txt)
        self.assertIn(f"{SITE_ORIGIN}/es/ligas/", llms_full_txt)

    def test_leagues_index_pages_exist_with_valid_schema_and_all_7_hubs(self):
        en_url = f"{SITE_ORIGIN}/leagues/"
        es_url = f"{SITE_ORIGIN}/es/ligas/"
        for lang, rel_path, expected_canonical in (
            ("en", "leagues/index.html", en_url),
            ("es", "es/ligas/index.html", es_url),
        ):
            page_path = REPO_ROOT / rel_path
            self.assertTrue(page_path.exists(), f"Missing league index page: {rel_path}")
            html = page_path.read_text(encoding="utf-8")

            self.assertIn(f'<link rel="canonical" href="{expected_canonical}"', html)
            self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}"', html)
            self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}"', html)
            self.assertIn(f'<link rel="alternate" hreflang="x-default" href="{en_url}"', html)

            ld_nodes = []
            for raw_ld in re.findall(
                r'<script type="application/ld\+json">(.*?)</script>', html, flags=re.S
            ):
                parsed_ld = json.loads(raw_ld)
                ld_nodes.extend(
                    parsed_ld.get("@graph", [parsed_ld]) if isinstance(parsed_ld, dict) else []
                )
            types = {n.get("@type") for n in ld_nodes if isinstance(n, dict)}
            self.assertIn("CollectionPage", types, f"{rel_path} missing CollectionPage JSON-LD")
            self.assertIn("ItemList", types, f"{rel_path} missing ItemList JSON-LD")
            self.assertIn("BreadcrumbList", types, f"{rel_path} missing BreadcrumbList JSON-LD")

            item_list = next(n for n in ld_nodes if n.get("@type") == "ItemList")
            self.assertEqual(item_list.get("numberOfItems"), 8)
            for _en_rel, _es_rel, en_p, es_p, _comp in LEAGUE_HUB_PAIRS:
                target_href = es_p if lang == "es" else en_p
                self.assertIn(
                    f'href="{target_href}"',
                    html,
                    f"{rel_path} missing link to competition hub {target_href}",
                )

    def test_hubs_and_guides_have_localized_footer_legal_links(self):
        all_pairs = [(en_rel, es_rel) for en_rel, es_rel, *_ in LEAGUE_HUB_PAIRS] + [
            (en_rel, es_rel) for en_rel, es_rel, *_ in GUIDE_PAIRS
        ]
        self.assertEqual(len(all_pairs), 19)

        for en_rel, es_rel in all_pairs:
            en_html = (REPO_ROOT / en_rel).read_text(encoding="utf-8")
            en_footer_match = re.search(r"<footer[^>]*>(.*?)</footer>", en_html, flags=re.S)
            self.assertIsNotNone(en_footer_match, f"Missing <footer> in {en_rel}")
            en_footer = en_footer_match.group(1)
            for href, label in (
                ("/about.html", "About"),
                ("/report-bug.html", "Report Bug"),
                ("/contact.html", "Contact"),
                ("/privacy.html", "Privacy Policy"),
                ("/terms.html", "Terms &amp; Conditions"),
                ("/guides/", "All Guides"),
            ):
                self.assertIn(f'href="{href}"', en_footer, f"{en_rel} footer missing {href}")
                self.assertIn(label, en_footer, f"{en_rel} footer missing {label}")
                target = href.lstrip("/")
                if target.endswith("/"):
                    target = f"{target}index.html"
                self.assertTrue((REPO_ROOT / target).exists(), f"Missing target file for {href}")
            self.assertIn('data-action="open-cookie-settings"', en_footer)

            es_html = (REPO_ROOT / es_rel).read_text(encoding="utf-8")
            es_footer_match = re.search(r"<footer[^>]*>(.*?)</footer>", es_html, flags=re.S)
            self.assertIsNotNone(es_footer_match, f"Missing <footer> in {es_rel}")
            es_footer = es_footer_match.group(1)
            for href, label in (
                ("/es/about.html", "Acerca de"),
                ("/es/report-bug.html", "Reportar Error"),
                ("/es/contact.html", "Contacto"),
                ("/es/privacy.html", "Política de Privacidad"),
                ("/es/terms.html", "Términos y Condiciones"),
                ("/es/guias/", "Todas las Guías"),
            ):
                self.assertIn(f'href="{href}"', es_footer, f"{es_rel} footer missing {href}")
                self.assertIn(label, es_footer, f"{es_rel} footer missing {label}")
                target = href.lstrip("/")
                if target.endswith("/"):
                    target = f"{target}index.html"
                self.assertTrue((REPO_ROOT / target).exists(), f"Missing target file for {href}")
            self.assertIn('data-action="open-cookie-settings"', es_footer)
            self.assertIn("Preferencias de Cookies", es_footer)
            self.assertNotIn(
                'hreflang="en"',
                es_footer,
                f"{es_rel} footer must not include hreflang='en' on Spanish legal links",
            )
            self.assertNotIn('href="/about.html"', es_footer)
            self.assertNotIn('href="/report-bug.html"', es_footer)
            self.assertNotIn('href="/contact.html"', es_footer)
            self.assertNotIn('href="/privacy.html"', es_footer)
            self.assertNotIn('href="/terms.html"', es_footer)
            self.assertNotIn('href="/guides/"', es_footer)

    def test_league_hub_tables_have_accessible_scroll_region_wrappers(self):
        class _LeagueTableParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.heading_ids = []
                self.overflow_wrappers = []

            def handle_starttag(self, tag, attrs):
                attr_map = dict(attrs)
                if tag == "h2" and attr_map.get("id"):
                    self.heading_ids.append(attr_map["id"])
                if tag == "div":
                    classes = attr_map.get("class", "").split()
                    if "overflow-x-auto" in classes:
                        self.overflow_wrappers.append((classes, attr_map))

        css = (REPO_ROOT / "games/footy-ui.css").read_text(encoding="utf-8")
        self.assertIn(".fa-scroll-region:focus-visible", css)
        self.assertRegex(
            css,
            r"@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{[^}]*\.fa-scroll-region:focus-visible",
        )

        total_wrappers = 0
        for en_rel, es_rel, *_ in LEAGUE_HUB_PAIRS:
            for rel_path in (en_rel, es_rel):
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                parser = _LeagueTableParser()
                parser.feed(html)

                self.assertEqual(
                    len(parser.overflow_wrappers),
                    2,
                    f"Expected 2 table scroll wrappers in {rel_path}, found {len(parser.overflow_wrappers)}",
                )
                self.assertEqual(
                    len(parser.heading_ids),
                    len(set(parser.heading_ids)),
                    f"Duplicate <h2> id attributes in {rel_path}: {parser.heading_ids}",
                )

                for classes, attrs in parser.overflow_wrappers:
                    self.assertIn(
                        "fa-scroll-region",
                        classes,
                        f"{rel_path} wrapper missing fa-scroll-region class",
                    )
                    self.assertEqual(
                        attrs.get("tabindex"), "0", f"{rel_path} wrapper missing tabindex='0'"
                    )
                    self.assertEqual(
                        attrs.get("role"), "region", f"{rel_path} wrapper missing role='region'"
                    )
                    labelled_by = attrs.get("aria-labelledby")
                    self.assertTrue(labelled_by, f"{rel_path} wrapper missing aria-labelledby")
                    self.assertIn(
                        labelled_by,
                        parser.heading_ids,
                        f"{rel_path} aria-labelledby='{labelled_by}' does not match any <h2> id ({parser.heading_ids})",
                    )
                    total_wrappers += 1

        self.assertEqual(
            total_wrappers, 28, f"Expected 28 league hub table wrappers, verified {total_wrappers}"
        )

    def test_conmebol_hub_tables_have_accessible_scroll_region_wrappers(self):
        from scripts import build_content_hubs

        default_wrap = build_content_hubs.render_scrollable_table_wrapper(
            "<table></table>", "conmebol-top-transfers-heading"
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="conmebol-top-transfers-heading">',
            default_wrap,
        )
        whitespace_wrap = build_content_hubs.render_scrollable_table_wrapper(
            "<table></table>", "conmebol-top-transfers-heading", extra_classes="   "
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="conmebol-top-transfers-heading">',
            whitespace_wrap,
        )
        styled_wrap = build_content_hubs.render_scrollable_table_wrapper(
            "<table></table>",
            "conmebol-featured-players-heading",
            extra_classes=" glass-card rounded-2xl border border-white/10 ",
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region glass-card rounded-2xl border border-white/10" tabindex="0" role="region" aria-labelledby="conmebol-featured-players-heading">',
            styled_wrap,
        )

        class _ConmebolTableParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.heading_ids = []
                self.overflow_wrappers = []

            def handle_starttag(self, tag, attrs):
                attr_map = dict(attrs)
                if tag == "h2" and attr_map.get("id"):
                    self.heading_ids.append(attr_map["id"])
                if tag == "div":
                    classes = attr_map.get("class", "").split()
                    if "overflow-x-auto" in classes:
                        self.overflow_wrappers.append((classes, attr_map))

        conmebol_hub_paths = (
            "leagues/brasileirao/index.html",
            "es/ligas/brasileirao/index.html",
            "pt/ligas/brasileirao/index.html",
            "leagues/copa-libertadores/index.html",
            "es/ligas/copa-libertadores/index.html",
            "pt/ligas/copa-libertadores/index.html",
        )
        expected_card_classes = ("glass-card", "rounded-2xl", "border", "border-white/10")
        total_wrappers = 0

        for rel_path in conmebol_hub_paths:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            parser = _ConmebolTableParser()
            parser.feed(html)

            self.assertEqual(
                len(parser.overflow_wrappers),
                2,
                f"Expected 2 table scroll wrappers in {rel_path}, found {len(parser.overflow_wrappers)}",
            )
            self.assertEqual(
                len(parser.heading_ids),
                len(set(parser.heading_ids)),
                f"Duplicate <h2> id attributes in {rel_path}: {parser.heading_ids}",
            )

            seen_labels = set()
            for classes, attrs in parser.overflow_wrappers:
                self.assertIn(
                    "fa-scroll-region",
                    classes,
                    f"{rel_path} wrapper missing fa-scroll-region class",
                )
                for card_cls in expected_card_classes:
                    self.assertIn(
                        card_cls,
                        classes,
                        f"{rel_path} wrapper missing card styling class {card_cls!r}",
                    )
                self.assertEqual(
                    attrs.get("tabindex"), "0", f"{rel_path} wrapper missing tabindex='0'"
                )
                self.assertEqual(
                    attrs.get("role"), "region", f"{rel_path} wrapper missing role='region'"
                )
                labelled_by = attrs.get("aria-labelledby")
                self.assertTrue(labelled_by, f"{rel_path} wrapper missing aria-labelledby")
                self.assertIn(
                    labelled_by,
                    parser.heading_ids,
                    f"{rel_path} aria-labelledby='{labelled_by}' does not match any <h2> id ({parser.heading_ids})",
                )
                seen_labels.add(labelled_by)
                total_wrappers += 1

            self.assertEqual(
                seen_labels,
                {"conmebol-top-transfers-heading", "conmebol-featured-players-heading"},
                f"{rel_path} unexpected aria-labelledby targets: {seen_labels}",
            )

        self.assertEqual(
            total_wrappers,
            12,
            f"Expected 12 CONMEBOL hub table wrappers, verified {total_wrappers}",
        )

    def test_league_mode_tables_have_accessible_scroll_region_wrappers(self):
        from scripts import build_league_mode_pages

        # Unit-test the shared helper directly
        default_wrap = build_league_mode_pages._render_scrollable_table_wrapper(
            "<table></table>", "quick-facts-heading"
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="quick-facts-heading">',
            default_wrap,
        )
        styled_wrap = build_league_mode_pages._render_scrollable_table_wrapper(
            "<table></table>",
            "transfermarkt-records-heading",
            extra_classes="rounded-xl border border-white/10 bg-black/20 px-3 py-2",
        )
        self.assertIn(
            '<div class="overflow-x-auto fa-scroll-region rounded-xl border border-white/10 bg-black/20 px-3 py-2" tabindex="0" role="region" aria-labelledby="transfermarkt-records-heading">',
            styled_wrap,
        )

        class _LeagueModeTableParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.headings = {}
                self._active_heading_id = None
                self._active_heading_chunks = []
                self.overflow_wrappers = []

            def handle_starttag(self, tag, attrs):
                attr_map = dict(attrs)
                if tag in ("h2", "h3") and attr_map.get("id"):
                    self._active_heading_id = attr_map["id"]
                    self._active_heading_chunks = []
                if tag == "div":
                    classes = attr_map.get("class", "").split()
                    if "overflow-x-auto" in classes:
                        self.overflow_wrappers.append((classes, attr_map))

            def handle_data(self, data):
                if self._active_heading_id is not None:
                    self._active_heading_chunks.append(data)

            def handle_endtag(self, tag):
                if tag in ("h2", "h3") and self._active_heading_id is not None:
                    text = " ".join("".join(self._active_heading_chunks).split())
                    self.headings[self._active_heading_id] = text
                    self._active_heading_id = None
                    self._active_heading_chunks = []

        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 109)
        total_wrappers = 0
        required_records_classes = {
            "rounded-xl",
            "border",
            "border-white/10",
            "bg-black/20",
            "px-3",
            "py-2",
        }
        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            for lang, rel_url in (("en", entry["en_path"]), ("es", entry["es_path"])):
                rel_path = f"{rel_url.lstrip('/')}index.html"
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                parser = _LeagueModeTableParser()
                parser.feed(html)

                self.assertEqual(
                    len(parser.overflow_wrappers),
                    2,
                    f"Expected 2 table scroll wrappers in {rel_path}, found {len(parser.overflow_wrappers)}",
                )

                seen_labelled_by = set()
                for classes, attrs in parser.overflow_wrappers:
                    self.assertIn(
                        "fa-scroll-region",
                        classes,
                        f"{rel_path} wrapper missing fa-scroll-region class",
                    )
                    self.assertEqual(
                        attrs.get("tabindex"), "0", f"{rel_path} wrapper missing tabindex='0'"
                    )
                    self.assertEqual(
                        attrs.get("role"), "region", f"{rel_path} wrapper missing role='region'"
                    )
                    labelled_by = attrs.get("aria-labelledby")
                    self.assertIn(
                        labelled_by,
                        {"transfermarkt-records-heading", "quick-facts-heading"},
                        f"{rel_path} unexpected aria-labelledby={labelled_by!r}",
                    )
                    seen_labelled_by.add(labelled_by)
                    heading_text = parser.headings.get(labelled_by, "")
                    self.assertTrue(
                        heading_text,
                        f"{rel_path} aria-labelledby='{labelled_by}' references missing or empty heading",
                    )
                    if labelled_by == "transfermarkt-records-heading":
                        self.assertTrue(
                            required_records_classes.issubset(set(classes)),
                            f"{rel_path} records wrapper missing visual classes: {required_records_classes - set(classes)}",
                        )
                    elif labelled_by == "quick-facts-heading":
                        expected_prefix = "Datos Rápidos" if lang == "es" else "Quick Facts"
                        self.assertIn(
                            expected_prefix,
                            heading_text,
                            f"{rel_path} ({lang}) quick-facts-heading not localized: {heading_text!r}",
                        )
                    total_wrappers += 1

                self.assertEqual(
                    seen_labelled_by,
                    {"transfermarkt-records-heading", "quick-facts-heading"},
                    f"{rel_path} missing expected table wrapper labels: {seen_labelled_by}",
                )

        self.assertEqual(
            total_wrappers,
            436,
            f"Expected 436 league mode table wrappers across 218 pages, verified {total_wrappers}",
        )

    def test_spanish_mundial_grammar_and_laliga_keyword_blending(self):
        mundial_html = (REPO_ROOT / "es/ligas/mundial/index.html").read_text(encoding="utf-8")
        h1_match = re.search(r"<h1[^>]*>(.*?)</h1>", mundial_html, flags=re.S)
        self.assertIsNotNone(h1_match, "es/ligas/mundial/index.html missing <h1>")
        h1_text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h1_match.group(1))).strip()
        self.assertEqual(h1_text, "TRIVIA DEL MUNDIAL")
        self.assertNotIn("TRIVIA DE MUNDIAL", mundial_html)
        self.assertIn("JUEGA LOS RETOS DEL MUNDIAL HOY", mundial_html)
        self.assertIn("GUÍA DE TRIVIA DEL MUNDIAL", mundial_html)

        blocks = extract_json_ld_blocks(mundial_html)
        itemlist = next(b for b in blocks if b.get("@type") == "ItemList")
        self.assertEqual(itemlist.get("name"), "Retos de Trivia del Mundial")

        # LatAm Spanish World Cup context (CONMEBOL, Copa América, Libertadores, México & verified Transfermarkt records)
        for latam_term in (
            "Copa América",
            "CONMEBOL",
            "Copa Libertadores",
            "CONCACAF",
            "México",
            "Colombia",
            "Ecuador",
            "Chile",
            "Paraguay",
            "Hirving Lozano",
            "Moisés Caicedo",
            "Jhon Durán",
            "Alexis Sánchez",
            "Juan Iturbe",
        ):
            self.assertIn(
                latam_term,
                mundial_html,
                f"es/ligas/mundial/index.html missing LatAm marker '{latam_term}'",
            )

        for rel_path in (
            "es/ligas/la-liga/index.html",
            "es/index.html",
            "es/guias/juegos-wordle-futbol/index.html",
            "llms.txt",
        ):
            content = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn("LaLiga", content, f"{rel_path} must include official 'LaLiga' spelling")
            self.assertIn("La Liga", content, f"{rel_path} must include 'La Liga' spelling")

    def test_wordle_guides_have_six_format_comparison_table_and_eleven_mode_faq_parity(self):
        specs = (
            (
                "guides/football-wordle-games/index.html",
                (
                    "Career Path",
                    "Missing XI",
                    "Teammates",
                    "Transfer Fees",
                    "Dual-Criteria Grid",
                    "Inverse Trivia",
                ),
                "Teammates",
            ),
            (
                "es/guias/juegos-wordle-futbol/index.html",
                (
                    "Trayectoria de Carrera",
                    "Once Incompleto (Missing XI)",
                    "Compañeros de Equipo",
                    "Costes de Fichajes",
                    "Cuadrícula de Doble Criterio",
                    "Trivia Inversa",
                ),
                "Compañeros",
            ),
        )
        for rel_path, expected_formats, teammates_label in specs:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                'id="wordle-format-comparison-heading"',
                html,
                f"{rel_path} missing comparison heading id",
            )
            self.assertIn(
                'class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="wordle-format-comparison-heading"',
                html,
                f"{rel_path} comparison table missing accessible .fa-scroll-region wrapper",
            )
            for fmt in expected_formats:
                self.assertIn(
                    fmt, html, f"{rel_path} missing format row '{fmt}' in comparison table"
                )
            self.assertIn(
                teammates_label, html, f"{rel_path} missing 11th mode '{teammates_label}'"
            )
            self.assertIn("11", html, f"{rel_path} must reference 11 active modes")

            blocks = extract_json_ld_blocks(html)
            faq_block = next(b for b in blocks if b.get("@type") == "FAQPage")
            schema_questions = [q["name"] for q in faq_block["mainEntity"]]
            visible_questions = extract_visible_faq_questions(html)
            self.assertEqual(
                visible_questions, schema_questions, f"1:1 FAQ parity mismatch in {rel_path}"
            )
            self.assertGreaterEqual(len(schema_questions), 6)

            # Playable above-the-fold mini-puzzle & 6-format instant-play switcher
            self.assertIn(
                'id="fa-entity-micro-trivia"',
                html,
                f"{rel_path} missing playable mini-puzzle widget",
            )
            self.assertIn(
                'id="fa-entity-micro-trivia-data"',
                html,
                f"{rel_path} missing verified mini-puzzle payload",
            )
            self.assertIn(
                "games/entity-micro-trivia.js",
                html,
                f"{rel_path} missing entity-micro-trivia.js script",
            )
            self.assertIn(
                'data-wordle-format-switcher="true"',
                html,
                f"{rel_path} missing 6-format instant-play switcher",
            )
            mode_prefix = "/es/games/" if rel_path.startswith("es/") else "/games/"
            for gid in (
                "transfer_destination",
                "linem_up",
                "played_with",
                "top_transfers",
                "this_and_that",
                "anyone_but",
            ):
                self.assertIn(
                    f'href="{mode_prefix}{gid}.html" data-wordle-format="{gid}"',
                    html,
                    f"{rel_path} missing switcher link for {gid}",
                )

    def test_no_zero_lives_or_stale_mode_counts_and_guides_index_valid(self):
        games_manifest = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        live_games = [g for g in games_manifest if g.get("status") != "coming_soon"]
        live_count = len(live_games)
        stale_count = live_count - 1

        # 1. Localized guide index pages exist, have valid hreflang/JSON-LD, and link to all 8 guides
        index_specs = (
            (
                "en",
                "guides/index.html",
                f"{SITE_ORIGIN}/guides/",
                (
                    "/guides/football-wordle-games/",
                    "/guides/how-to-play/",
                    "/guides/transfer-trivia-fact-check/",
                    "/guides/more-or-less-strategy/",
                    "/guides/transfer-destination-strategy/",
                    "/guides/linem-up-strategy/",
                    "/guides/top-transfers-strategy/",
                    "/guides/daily-football-trivia-alternatives/",
                ),
                ("/about.html", "/privacy.html", "/terms.html"),
            ),
            (
                "es",
                "es/guias/index.html",
                f"{SITE_ORIGIN}/es/guias/",
                (
                    "/es/guias/juegos-wordle-futbol/",
                    "/es/guias/como-jugar/",
                    "/es/guias/verificacion-datos-fichajes/",
                    "/es/guias/estrategia-mas-o-menos/",
                    "/es/guias/estrategia-destino-de-fichaje/",
                    "/es/guias/estrategia-once-inicial/",
                    "/es/guias/estrategia-top-fichajes/",
                    "/es/guias/alternativas-trivia-futbol-diaria/",
                ),
                ("/es/about.html", "/es/privacy.html", "/es/terms.html"),
            ),
        )
        for lang, rel_path, expected_canonical, guide_links, legal_links in index_specs:
            page_path = REPO_ROOT / rel_path
            self.assertTrue(page_path.exists(), f"Missing guides index page: {rel_path}")
            html = page_path.read_text(encoding="utf-8")
            self.assertIn(f'<link rel="canonical" href="{expected_canonical}"', html)
            self.assertIn(f'<link rel="alternate" hreflang="en" href="{SITE_ORIGIN}/guides/"', html)
            self.assertIn(
                f'<link rel="alternate" hreflang="es" href="{SITE_ORIGIN}/es/guias/"', html
            )
            self.assertIn(
                f'<link rel="alternate" hreflang="x-default" href="{SITE_ORIGIN}/guides/"', html
            )
            for link in guide_links:
                self.assertIn(f'href="{link}"', html, f"{rel_path} missing link to {link}")
            for legal_href in legal_links:
                self.assertIn(
                    f'href="{legal_href}"', html, f"{rel_path} footer missing {legal_href}"
                )
            blocks = extract_json_ld_blocks(html)
            types = {b.get("@type") for b in blocks}
            self.assertTrue(
                {"CollectionPage", "ItemList", "BreadcrumbList"}.issubset(types),
                f"{rel_path} missing required schema types; found {types}",
            )

        # 2. Teammates / Compañeros uses dynamic livesLabel across EN/ES lobbies, guides, and llms.txt
        en_lives_surfaces = (
            "index.html",
            "guides/football-wordle-games/index.html",
            "guides/how-to-play/index.html",
            "guides/index.html",
            "llms.txt",
        )
        es_lives_surfaces = (
            "es/index.html",
            "es/guias/juegos-wordle-futbol/index.html",
            "es/guias/como-jugar/index.html",
            "es/guias/index.html",
            "llms.txt",
        )
        for rel_path in en_lives_surfaces:
            text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                "unlimited (10 rounds)",
                text.lower(),
                f"{rel_path} must display 'Unlimited (10 rounds)' for Teammates",
            )
        for rel_path in es_lives_surfaces:
            text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                "sin límite (10 rondas)",
                text.lower(),
                f"{rel_path} must display 'Sin límite (10 rondas)' for Compañeros",
            )

        # 3. Zero occurrences of '0 Lives' / '0 Vidas' or stale mode-count copy across all generated pages + llms.txt
        pages_to_scan = [
            "index.html",
            "es/index.html",
            "about.html",
            "es/about.html",
            "llms.txt",
            "guides/index.html",
            "es/guias/index.html",
            "trivia/index.html",
            "es/trivia/index.html",
            "answers/index.html",
            "es/respuestas/index.html",
        ]
        for en_rel, es_rel, *_ in LEAGUE_HUB_PAIRS:
            pages_to_scan.extend([en_rel, es_rel])
        for en_rel, es_rel, *_ in GUIDE_PAIRS:
            pages_to_scan.extend([en_rel, es_rel])

        from datetime import UTC, date, datetime, timedelta

        yesterday_utc = datetime.now(UTC).date() - timedelta(days=1)
        yesterday_live_count = sum(
            1
            for g in live_games
            if not g.get("launchDate") or date.fromisoformat(str(g["launchDate"])) <= yesterday_utc
        )
        answers_stale_count = yesterday_live_count - 1

        def _make_stale_count_re(count: int) -> re.Pattern[str]:
            return re.compile(
                rf"\b(?:all\s+{count}\s+modes|los\s+{count}\s+modos|"
                rf"{count}\s+(?:daily\s+(?:game\s+|football\s+|soccer\s+)?(?:modes|challenges|puzzles|games)|"
                rf"browser\s+(?:game\s+)?modes|active\s+modes|modos\s+(?:diarios|de\s+juego|activos)|"
                rf"juegos\s+diarios|retos\s+diarios|datasets))\b",
                re.IGNORECASE,
            )

        zero_lives_re = re.compile(r"\b0\s+(?:lives|vidas)\b", re.IGNORECASE)
        stale_count_re = _make_stale_count_re(stale_count)
        answers_stale_count_re = _make_stale_count_re(answers_stale_count)

        for rel_path in pages_to_scan:
            text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIsNone(
                zero_lives_re.search(text),
                f"{rel_path} contains misleading zero-lives label ('0 Lives' / '0 Vidas')",
            )
            page_stale_re = (
                answers_stale_count_re
                if rel_path in ("answers/index.html", "es/respuestas/index.html")
                else stale_count_re
            )
            stale_match = page_stale_re.search(text)
            self.assertIsNone(
                stale_match,
                f"{rel_path} contains stale mode-count copy: {stale_match.group(0) if stale_match else ''!r}",
            )

    def test_transfer_fact_check_guides_meet_word_count_and_accessibility_bars(self):
        for rel_path, lang in (
            ("guides/transfer-trivia-fact-check/index.html", "en"),
            ("es/guias/verificacion-datos-fichajes/index.html", "es"),
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            main_match = re.search(r"<main[^>]*>(.*?)</main>", html, flags=re.S)
            self.assertIsNotNone(main_match, f"{rel_path} missing <main>")
            main_text = re.sub(r"<[^>]+>", " ", main_match.group(1))
            words = len(re.findall(r"\b\w+\b", main_text))
            self.assertGreaterEqual(
                words, 1200, f"{rel_path} has only {words} words in <main> (< 1200)"
            )
            self.assertIn(
                'class="overflow-x-auto fa-scroll-region" tabindex="0" role="region" aria-labelledby="fact-check-reference-table-heading"',
                html,
                f"{rel_path} reference table missing accessible .fa-scroll-region wrapper",
            )
            if lang == "es":
                self.assertNotIn("Lin'em Up", html)
                self.assertIn("Once Inicial", html)
                for latam_term in (
                    "traspasos",
                    "arquero",
                    "Copa América",
                    "Copa Libertadores",
                    "Liga MX",
                ):
                    self.assertIn(
                        latam_term,
                        html,
                        f"{rel_path} missing LatAm Spanish fact-check marker '{latam_term}'",
                    )
            blocks = extract_json_ld_blocks(html)
            faq_block = next(b for b in blocks if b.get("@type") == "FAQPage")
            schema_questions = [q["name"] for q in faq_block["mainEntity"]]
            visible_questions = extract_visible_faq_questions(html)
            self.assertEqual(
                visible_questions, schema_questions, f"1:1 FAQ parity mismatch in {rel_path}"
            )
            self.assertGreaterEqual(len(schema_questions), 6)

    def test_new_mode_strategy_and_alternatives_guides_word_count_purity_and_game_cross_links(self):
        new_guide_specs = (
            (
                "guides/more-or-less-strategy/index.html",
                "es/guias/estrategia-mas-o-menos/index.html",
                "/games/more_or_less.html",
                "/es/games/more_or_less.html",
            ),
            (
                "guides/transfer-destination-strategy/index.html",
                "es/guias/estrategia-destino-de-fichaje/index.html",
                "/games/transfer_destination.html",
                "/es/games/transfer_destination.html",
            ),
            (
                "guides/linem-up-strategy/index.html",
                "es/guias/estrategia-once-inicial/index.html",
                "/games/linem_up.html",
                "/es/games/linem_up.html",
            ),
            (
                "guides/top-transfers-strategy/index.html",
                "es/guias/estrategia-top-fichajes/index.html",
                "/games/top_transfers.html",
                "/es/games/top_transfers.html",
            ),
            (
                "guides/daily-football-trivia-alternatives/index.html",
                "es/guias/alternativas-trivia-futbol-diaria/index.html",
                "/games/more_or_less.html",
                "/es/games/more_or_less.html",
            ),
        )
        for en_rel, es_rel, en_cta, es_cta in new_guide_specs:
            for lang, rel_path, expected_cta in (
                ("en", en_rel, en_cta),
                ("es", es_rel, es_cta),
            ):
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                main_match = re.search(r"<main[^>]*>(.*?)</main>", html, flags=re.S)
                self.assertIsNotNone(main_match, f"{rel_path} missing <main>")
                main_text = re.sub(r"<[^>]+>", " ", main_match.group(1))
                words = len(re.findall(r"\b\w+\b", main_text))
                self.assertGreaterEqual(
                    words, 1000, f"{rel_path} has only {words} words in <main> (< 1000)"
                )
                self.assertIn(
                    f'href="{expected_cta}"',
                    html,
                    f"{rel_path} missing primary instant-play CTA {expected_cta}",
                )
                self.assertIn(
                    'class="overflow-x-auto fa-scroll-region" tabindex="0" role="region"',
                    html,
                    f"{rel_path} missing accessible .fa-scroll-region table wrapper",
                )
                if lang == "es":
                    self.assertNotIn(
                        "Lin'em Up",
                        html,
                        f"{rel_path} must use Once Inicial instead of Lin'em Up",
                    )

        # Verify below-the-fold contextual cross-links from matching EN/ES game pages
        game_to_guide = (
            ("games/more_or_less.html", "/guides/more-or-less-strategy/"),
            ("es/games/more_or_less.html", "/es/guias/estrategia-mas-o-menos/"),
            ("games/transfer_destination.html", "/guides/transfer-destination-strategy/"),
            ("es/games/transfer_destination.html", "/es/guias/estrategia-destino-de-fichaje/"),
            ("games/linem_up.html", "/guides/linem-up-strategy/"),
            ("es/games/linem_up.html", "/es/guias/estrategia-once-inicial/"),
            ("games/top_transfers.html", "/guides/top-transfers-strategy/"),
            ("es/games/top_transfers.html", "/es/guias/estrategia-top-fichajes/"),
        )
        for game_rel, guide_href in game_to_guide:
            game_html = (REPO_ROOT / game_rel).read_text(encoding="utf-8")
            self.assertIn(
                f'href="{guide_href}"',
                game_html,
                f"{game_rel} missing below-the-fold cross-link to {guide_href}",
            )

    def test_league_hubs_link_to_more_or_less_and_wordle_guides_include_intent_terms(self):
        for en_rel, es_rel, en_path, _es_path, _league_key in LEAGUE_HUB_PAIRS:
            league_slug = en_path.strip("/").split("/")[-1]
            for rel_path, expected_href in (
                (en_rel, "/games/more_or_less.html"),
                (es_rel, "/es/games/more_or_less.html"),
            ):
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                footer_m = re.search(r"<footer\b[^>]*>(.*?)</footer>", html, flags=re.I | re.S)
                self.assertIsNotNone(footer_m, f"{rel_path} missing <footer>")
                self.assertIn(
                    f'href="{expected_href}"',
                    footer_m.group(1),
                    f"{rel_path} footer missing link to {expected_href}",
                )
                is_es_hub = rel_path.startswith("es/")
                expected_card_href = (
                    f"/es/ligas/{'mundial' if league_slug == 'world-cup' else league_slug}/mas-o-menos/"
                    if is_es_hub
                    else f"/leagues/{league_slug}/more-or-less/"
                )
                self.assertIn(
                    f'href="{expected_card_href}"',
                    html,
                    f"{rel_path} missing league-scoped challenge card link to {expected_card_href}",
                )

        en_guide = (REPO_ROOT / "guides/football-wordle-games/index.html").read_text(
            encoding="utf-8"
        )
        es_guide = (REPO_ROOT / "es/guias/juegos-wordle-futbol/index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn("higher or lower", en_guide.lower())
        self.assertIn("mayor o menor", es_guide.lower())

    def test_var_copy_parity_and_no_leaked_tokens_in_guides_and_hubs(self):
        import html as html_lib

        from scripts.build_geo_surfaces import format_localized_list, get_var_mode_lists

        for lang, alt_rel in (
            ("en", "guides/daily-football-trivia-alternatives/index.html"),
            ("es", "es/guias/alternativas-trivia-futbol-diaria/index.html"),
        ):
            var_modes, fixed_modes = get_var_mode_lists(lang=lang)
            var_str = format_localized_list(var_modes, lang=lang)
            fixed_str = format_localized_list(fixed_modes, lang=lang)
            html = (REPO_ROOT / alt_rel).read_text(encoding="utf-8")
            text = html_lib.unescape(re.sub(r"<[^>]+>", " ", html))
            self.assertIn(
                var_str, text, f"{alt_rel} missing exact VAR-enabled mode list: {var_str}"
            )
            self.assertIn(
                fixed_str, text, f"{alt_rel} missing exact fixed-answer mode list: {fixed_str}"
            )

        # Transfer Destination strategy guides (EN & ES) must confirm Check VAR support in body and FAQ
        td_en = html_lib.unescape(
            re.sub(
                r"<[^>]+>",
                " ",
                (REPO_ROOT / "guides/transfer-destination-strategy/index.html").read_text(
                    encoding="utf-8"
                ),
            )
        )
        self.assertIn("Does Transfer Destination support Check VAR appeals?", td_en)
        self.assertNotIn("Why doesn't Transfer Destination have a Check VAR button?", td_en)
        self.assertNotIn("fixed-answer career puzzle", td_en)

        td_es = html_lib.unescape(
            re.sub(
                r"<[^>]+>",
                " ",
                (REPO_ROOT / "es/guias/estrategia-destino-de-fichaje/index.html").read_text(
                    encoding="utf-8"
                ),
            )
        )
        self.assertIn("¿Destino de Fichaje tiene apelación Revisar VAR en vivo?", td_es)
        self.assertNotIn("¿Por qué Destino de Fichaje no utiliza apelación VAR automática?", td_es)
        self.assertNotIn("puzzle de respuesta fija", td_es)

        # Fact-check and How-to-Play guides must distinguish VAR-enabled vs fixed-answer modes
        for rel_path, forbidden, required in (
            (
                "guides/transfer-trivia-fact-check/index.html",
                "Every daily Playmaker board includes a live Check VAR appeal",
                "fixed-answer modes",
            ),
            (
                "es/guias/verificacion-datos-fichajes/index.html",
                "Cada tablero diario de Playmaker incorpora un botón Revisar VAR",
                "modos de respuesta fija",
            ),
            (
                "guides/how-to-play/index.html",
                "Whenever you think a disputed transfer or appearance should count, click Check VAR",
                "fixed-answer modes",
            ),
            (
                "es/guias/como-jugar/index.html",
                "e incluyen archivo de 7 días y botón de apelación al VAR.",
                "modos de respuesta fija",
            ),
        ):
            text = html_lib.unescape(
                re.sub(r"<[^>]+>", " ", (REPO_ROOT / rel_path).read_text(encoding="utf-8"))
            )
            self.assertNotIn(forbidden, text, f"{rel_path} still overclaims universal VAR")
            self.assertIn(required, text, f"{rel_path} must distinguish fixed-answer modes")

        # Ban leaked engineering tokens and raw backticks in visible HTML across all guides & league hubs
        banned_tokens = ("supportsVar", "day_offset=", "_d1.html", "pool_size=", "`")
        for directory in ("guides", "es/guias", "leagues", "es/ligas"):
            for path in sorted((REPO_ROOT / directory).rglob("*.html")):
                raw = path.read_text(encoding="utf-8")
                vis = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", " ", raw, flags=re.IGNORECASE)
                vis = re.sub(r"<style\b[^>]*>[\s\S]*?</style>", " ", vis, flags=re.IGNORECASE)
                vis = re.sub(r"<!--[\s\S]*?-->", " ", vis)
                vis = re.sub(r"<[^>]+>", " ", vis)
                rel = path.relative_to(REPO_ROOT)
                for tok in banned_tokens:
                    self.assertNotIn(
                        tok, vis, f"Visible HTML in {rel} leaked internal token {tok!r}"
                    )

    def test_strategy_and_alternatives_guides_reach_20_static_inlinks(self):
        """Verify all 12 EN & 12 ES guides plus /leagues/ and /es/ligas/ receive >= 20 static internal links across canonical pages."""
        from scripts import build_geo_surfaces

        locs = build_geo_surfaces.read_sitemap_urls(str(REPO_ROOT))

        target_routes = [
            "/leagues/",
            "/es/ligas/",
            "/guides/football-wordle-games/",
            "/guides/how-to-play/",
            "/guides/transfer-trivia-fact-check/",
            "/guides/more-or-less-strategy/",
            "/guides/transfer-destination-strategy/",
            "/guides/linem-up-strategy/",
            "/guides/top-transfers-strategy/",
            "/guides/club-connect-strategy/",
            "/guides/player-chain-strategy/",
            "/guides/teammates-strategy/",
            "/guides/top-scorers-strategy/",
            "/guides/daily-football-trivia-alternatives/",
            "/es/guias/juegos-wordle-futbol/",
            "/es/guias/como-jugar/",
            "/es/guias/verificacion-datos-fichajes/",
            "/es/guias/estrategia-mas-o-menos/",
            "/es/guias/estrategia-destino-de-fichaje/",
            "/es/guias/estrategia-once-inicial/",
            "/es/guias/estrategia-top-fichajes/",
            "/es/guias/estrategia-conexion-de-clubes/",
            "/es/guias/estrategia-cadena-de-jugadores/",
            "/es/guias/estrategia-companeros/",
            "/es/guias/estrategia-maximos-goleadores/",
            "/es/guias/alternativas-trivia-futbol-diaria/",
        ]
        inlinks = {route: 0 for route in target_routes}
        for loc in locs:
            rel = loc.replace(SITE_ORIGIN, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            html = (REPO_ROOT / rel).read_text(encoding="utf-8")
            for route in target_routes:
                if f'href="{route}"' in html:
                    inlinks[route] += 1

        core_footer_routes = {
            "/leagues/",
            "/es/ligas/",
            "/guides/football-wordle-games/",
            "/guides/how-to-play/",
            "/guides/transfer-trivia-fact-check/",
            "/es/guias/juegos-wordle-futbol/",
            "/es/guias/como-jugar/",
            "/es/guias/verificacion-datos-fichajes/",
        }
        for route, count in inlinks.items():
            min_expected = 20 if route in core_footer_routes else 10
            self.assertGreaterEqual(
                count,
                min_expected,
                f"Route {route} has only {count} static internal links across canonical pages (expected >= {min_expected})",
            )

        # Verify homepages link to /leagues/ and /es/ligas/ in their below-the-fold hub sections
        en_home = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        es_home = (REPO_ROOT / "es/index.html").read_text(encoding="utf-8")
        self.assertIn('href="/leagues/"', en_home)
        self.assertIn('href="/es/ligas/"', es_home)

    def test_league_mode_breadcrumbs_howto_parity_and_inlinks(self):
        """Verify all 24 league-mode pages have 4-level breadcrumbs, 1:1 HowTo parity, and targeted same-language static inlinks."""
        import html as html_lib
        from scripts import build_league_mode_pages

        leagues_index_en = (REPO_ROOT / "leagues/index.html").read_text(encoding="utf-8")
        leagues_index_es = (REPO_ROOT / "es/ligas/index.html").read_text(encoding="utf-8")

        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            league_slug = entry["league_slug"]
            game_id = entry["game_id"]
            lmeta = build_league_mode_pages.LEAGUE_META[league_slug]
            mode = build_league_mode_pages.PROMOTED_MODES_BY_ID[game_id]

            for lang, rel_path in (("en", entry["en_path"]), ("es", entry["es_path"])):
                is_es = lang == "es"
                page_html = (REPO_ROOT / rel_path.lstrip("/") / "index.html").read_text(
                    encoding="utf-8"
                )
                nodes = extract_json_ld_blocks(page_html)

                # 1. 4-level BreadcrumbList with /leagues/ or /es/ligas/ at position 2
                bc_nodes = [n for n in nodes if n.get("@type") == "BreadcrumbList"]
                self.assertEqual(len(bc_nodes), 1, f"{rel_path} must have 1 BreadcrumbList")
                bc_items = bc_nodes[0]["itemListElement"]
                self.assertEqual(len(bc_items), 4, f"{rel_path} must have 4-level BreadcrumbList")
                expected_pos2_url = f"{SITE_ORIGIN}{'/es/ligas/' if is_es else '/leagues/'}"
                self.assertEqual(bc_items[1]["position"], 2)
                self.assertEqual(bc_items[1]["item"], expected_pos2_url)
                self.assertEqual(bc_items[1]["name"], "Ligas" if is_es else "Leagues")

                # 2. Matching visible below-the-fold breadcrumb <nav>
                expected_aria = "Ruta de navegación" if is_es else "Breadcrumb"
                nav_match = re.search(
                    rf'<nav\s+aria-label="{re.escape(expected_aria)}"[^>]*>(.*?)</nav>',
                    page_html,
                    flags=re.S,
                )
                self.assertIsNotNone(
                    nav_match, f"{rel_path} missing visible breadcrumb nav ({expected_aria})"
                )
                nav_html = nav_match.group(1)
                self.assertIn(f'href="{"/es/ligas/" if is_es else "/leagues/"}"', nav_html)
                hub_href = lmeta["hub_es"] if is_es else lmeta["hub_en"]
                self.assertIn(f'href="{hub_href}"', nav_html)
                for item in bc_items:
                    self.assertIn(html_lib.escape(item["name"]), nav_html)

                # 3. HowTo JSON-LD matching visible How-To steps 1:1
                howto_nodes = [n for n in nodes if n.get("@type") == "HowTo"]
                self.assertEqual(len(howto_nodes), 1, f"{rel_path} must emit 1 HowTo node")
                howto_steps = howto_nodes[0].get("step", [])
                self.assertEqual(len(howto_steps), 3, f"{rel_path} must have 3 HowToSteps")

                howto_sec_match = re.search(
                    r'<section[^>]*aria-labelledby="howto-heading"[^>]*>(.*?)</section>',
                    page_html,
                    flags=re.S,
                )
                self.assertIsNotNone(howto_sec_match, f"{rel_path} missing visible How-To section")
                howto_sec_html = howto_sec_match.group(1)
                vis_step_names = [
                    html_lib.unescape(re.sub(r"\s+", " ", s).strip())
                    for s in re.findall(r"<h3[^>]*>(.*?)</h3>", howto_sec_html, flags=re.S)
                ]
                vis_step_texts = [
                    html_lib.unescape(re.sub(r"\s+", " ", s).strip())
                    for s in re.findall(r"<p[^>]*>(.*?)</p>", howto_sec_html, flags=re.S)
                ]
                self.assertEqual(
                    vis_step_names,
                    [s["name"] for s in howto_steps],
                    f"{rel_path} visible How-To step names must match JSON-LD 1:1",
                )
                self.assertEqual(
                    vis_step_texts,
                    [s["text"] for s in howto_steps],
                    f"{rel_path} visible How-To step texts must match JSON-LD 1:1",
                )

                # 4. Sibling mode cross-links (other promoted modes in same league & language)
                for other_mode in build_league_mode_pages.PROMOTED_MODES:
                    if other_mode["game_id"] == game_id:
                        continue
                    other_entry = build_league_mode_pages.PROMOTED_ROUTE_MAP.get(
                        (league_slug, other_mode["game_id"])
                    )
                    if not other_entry:
                        # Unpromoted mode (e.g. world-cup club_connect) must not appear as a sibling link
                        forbidden_slug = other_mode["slug_es"] if is_es else other_mode["slug_en"]
                        self.assertNotIn(
                            f"/{league_slug}/{forbidden_slug}/",
                            page_html,
                            f"{rel_path} must not link to unpromoted mode {forbidden_slug}",
                        )
                        continue
                    other_href = other_entry["es_path"] if is_es else other_entry["en_path"]
                    self.assertIn(
                        f'href="{other_href}"',
                        page_html,
                        f"{rel_path} missing sibling link to {other_href}",
                    )

                # 5. Targeted static inlinks from parent league hub, base game page, and /leagues/ index
                hub_html = (REPO_ROOT / hub_href.lstrip("/") / "index.html").read_text(
                    encoding="utf-8"
                )
                self.assertIn(
                    f'href="{rel_path}"', hub_html, f"{hub_href} missing link to {rel_path}"
                )

                base_game_rel = f"es/games/{game_id}.html" if is_es else f"games/{game_id}.html"
                base_game_html = (REPO_ROOT / base_game_rel).read_text(encoding="utf-8")
                self.assertIn(
                    f'href="{rel_path}"',
                    base_game_html,
                    f"{base_game_rel} missing Play by League link to {rel_path}",
                )

                idx_html = leagues_index_es if is_es else leagues_index_en
                self.assertIn(
                    f'href="{rel_path}"',
                    idx_html,
                    f"{'/es/ligas/' if is_es else '/leagues/'} missing link to {rel_path}",
                )

                # Verify mode's strategy guide is linked from footer on the page
                guide_href = mode["guide_es"] if is_es else mode["guide_en"]
                self.assertIn(f'href="{guide_href}"', page_html)

    def test_all_canonical_images_declare_explicit_loading_hints(self):
        """Verify 100% of <img> tags across all canonical EN and ES pages specify loading='eager' or loading='lazy'."""
        from scripts import build_geo_surfaces

        locs = build_geo_surfaces.read_sitemap_urls(str(REPO_ROOT))

        missing = []
        total_imgs = 0

        class _ImgLoadingParser(HTMLParser):
            def __init__(self, rel_path):
                super().__init__()
                self.rel_path = rel_path

            def handle_starttag(self, tag, attrs):
                nonlocal total_imgs
                if tag.lower() != "img":
                    return
                total_imgs += 1
                attr_map = dict(attrs)
                if attr_map.get("loading") not in ("eager", "lazy"):
                    missing.append((self.rel_path, attr_map.get("id") or attr_map.get("src")))

        for loc in locs:
            rel = loc.replace(SITE_ORIGIN, "", 1).lstrip("/")
            if not rel or rel.endswith("/"):
                rel = f"{rel}index.html"
            html = (REPO_ROOT / rel).read_text(encoding="utf-8")
            _ImgLoadingParser(rel).feed(html)

        self.assertGreater(total_imgs, 0, "Expected canonical pages to contain <img> elements")
        self.assertEqual(
            missing,
            [],
            f"Canonical <img> elements missing explicit loading attribute: {missing[:10]}",
        )

    def test_fact_check_guides_emit_dataset_jsonld_and_geo_analysis_cites_120_urls(self):
        """Verify transfer-trivia-fact-check EN/ES guides emit localized Dataset JSON-LD and GEO-ANALYSIS.md cites 120 URLs."""
        for rel_path, expected_lang, expected_cutoff, expected_mol in (
            ("guides/transfer-trivia-fact-check/index.html", "en", "June 2026", "June 2026"),
            (
                "es/guias/verificacion-datos-fichajes/index.html",
                "es",
                "junio de 2026",
                "junio de 2026",
            ),
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            graph = extract_json_ld_blocks(html)
            ds_nodes = [n for n in graph if isinstance(n, dict) and n.get("@type") == "Dataset"]
            self.assertEqual(len(ds_nodes), 1, f"{rel_path} must emit exactly 1 Dataset node")
            ds = ds_nodes[0]
            self.assertEqual(ds.get("inLanguage"), expected_lang)
            self.assertEqual(ds.get("creator"), {"@id": f"{SITE_ORIGIN}/#organization"})
            self.assertEqual(ds.get("publisher"), {"@id": f"{SITE_ORIGIN}/#organization"})
            self.assertIn("transfermarkt", json.dumps(ds.get("isBasedOn", {})).lower())
            self.assertEqual(
                ds.get("license"),
                f"{SITE_ORIGIN}/es/terms.html"
                if expected_lang == "es"
                else f"{SITE_ORIGIN}/terms.html",
            )
            self.assertRegex(ds.get("temporalCoverage", ""), r"^\d{4}/\d{4}-\d{2}$")
            self.assertEqual(ds.get("temporalCoverage"), "1990/2026-06")
            self.assertIn(expected_cutoff, ds.get("description", ""))
            self.assertIn(expected_mol, ds.get("description", ""))
            self.assertIn("2026-06", ds.get("description", ""))
            self.assertRegex(ds.get("dateModified", ""), r"^\d{4}-\d{2}-\d{2}$")
            self.assertGreaterEqual(len(ds.get("variableMeasured", [])), 4)

        geo_md = (REPO_ROOT / "GEO-ANALYSIS.md").read_text(encoding="utf-8")
        self.assertIn("836 canonical URLs", geo_md)
        self.assertIn("836-URL", geo_md)
        self.assertNotIn("612 canonical URLs", geo_md)
        self.assertNotIn("612-URL", geo_md)
        self.assertNotIn("516 canonical URLs", geo_md)
        self.assertNotIn("516-URL", geo_md)
        self.assertNotIn("222 canonical URLs", geo_md)
        self.assertNotIn("222-URL", geo_md)
        self.assertNotIn("160 canonical URLs", geo_md)
        self.assertNotIn("160-URL", geo_md)
        self.assertNotIn("62 canonical URLs", geo_md)
        self.assertNotIn("62-URL", geo_md)

    def test_spanish_league_quiz_jsonld_localized_and_suggestions_inside_main(self) -> None:
        """Verify zero English 'Football Trivia' in /es/ligas/*/ Quiz JSON-LD and #fa-game-suggestions inside <main> on all curated league x mode pages."""
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_ROUTES

        es_league_slugs = (
            "premier-league",
            "la-liga",
            "champions-league",
            "europa-league",
            "serie-a",
            "bundesliga",
            "ligue-1",
            "mundial",
        )
        for slug in es_league_slugs:
            rel_path = f"es/ligas/{slug}/index.html"
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            graph = extract_json_ld_blocks(html)
            quiz_nodes = [n for n in graph if isinstance(n, dict) and n.get("@type") == "Quiz"]
            self.assertEqual(len(quiz_nodes), 1, f"{rel_path} must emit exactly 1 Quiz node")
            target_name = quiz_nodes[0].get("educationalAlignment", {}).get("targetName", "")
            self.assertNotIn(
                "Football Trivia",
                target_name,
                f"{rel_path} Quiz JSON-LD leaks English 'Football Trivia': {target_name}",
            )
            self.assertTrue(
                target_name.startswith("Trivia de Fútbol de "),
                f"{rel_path} Quiz JSON-LD targetName not localized: {target_name}",
            )

        for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
            for route_path in (en_path, es_path):
                rel = route_path.lstrip("/") + "index.html"
                html = (REPO_ROOT / rel).read_text(encoding="utf-8")
                main_close = html.find("</main>")
                sugg_idx = html.find('id="fa-game-suggestions"')
                self.assertNotEqual(main_close, -1, f"{rel} missing </main>")
                self.assertNotEqual(sugg_idx, -1, f"{rel} missing #fa-game-suggestions")
                self.assertLess(
                    sugg_idx,
                    main_close,
                    f"{rel} renders #fa-game-suggestions outside </main>",
                )

    def test_league_mode_54_pages_uniqueness_below_40_percent(self) -> None:
        """All 54 promoted League x Mode pages must have <40% pairwise 5-gram Jaccard overlap within each mode/lang."""
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_ROUTES

        self.assertEqual(len(CURATED_LEAGUE_MODE_ROUTES), 109)
        by_lang_mode: dict[tuple[str, str], list[tuple[str, set[tuple[str, ...]]]]] = {}

        def _extract_main_5grams(rel_path: str) -> set[tuple[str, ...]]:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            m = re.search(r"<main\b[^>]*>(.*?)</main>", html, flags=re.S | re.I)
            self.assertIsNotNone(m, f"{rel_path} missing <main>")
            body = m.group(1)
            body = re.sub(r"<script\b[^>]*>.*?</script>", " ", body, flags=re.S | re.I)
            body = re.sub(r"<style\b[^>]*>.*?</style>", " ", body, flags=re.S | re.I)
            text = re.sub(r"<[^>]+>", " ", body)
            tokens = re.findall(r"[a-z0-9áéíóúüñ]+", text.lower())
            return {tuple(tokens[i : i + 5]) for i in range(max(0, len(tokens) - 4))}

        for _label, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES:
            en_parts = en_path.strip("/").split("/")
            league_slug, mode_slug = en_parts[1], en_parts[2]
            en_rel = en_path.strip("/") + "/index.html"
            es_rel = es_path.strip("/") + "/index.html"
            self.assertTrue((REPO_ROOT / en_rel).is_file(), f"Missing {en_rel}")
            self.assertTrue((REPO_ROOT / es_rel).is_file(), f"Missing {es_rel}")
            by_lang_mode.setdefault(("en", mode_slug), []).append(
                (league_slug, _extract_main_5grams(en_rel))
            )
            by_lang_mode.setdefault(("es", mode_slug), []).append(
                (league_slug, _extract_main_5grams(es_rel))
            )

        for (lang, mode_slug), entries in by_lang_mode.items():
            for i in range(len(entries)):
                for j in range(i + 1, len(entries)):
                    league_a, grams_a = entries[i]
                    league_b, grams_b = entries[j]
                    union = grams_a | grams_b
                    jaccard = (len(grams_a & grams_b) / len(union)) if union else 0.0
                    self.assertLess(
                        jaccard,
                        0.40,
                        f"{lang}/{mode_slug} {league_a} vs {league_b} 5-gram Jaccard {jaccard:.1%} >= 40%",
                    )

    def test_two_player_guide_bilingual_schema_itemlist_and_word_count(self):
        """Verify EN/ES 2-player guides emit Article, 12-mode ItemList, BreadcrumbList, FAQPage, hreflang, and >=600 words."""
        pnp_slugs = [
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
            "teammates",
            "more_or_less",
            "footy_grid",
        ]
        for rel_path, lang, en_url, es_url in (
            (
                "guides/2-player-football-trivia/index.html",
                "en",
                f"{SITE_ORIGIN}/guides/2-player-football-trivia/",
                f"{SITE_ORIGIN}/es/guias/trivia-futbol-2-jugadores/",
            ),
            (
                "es/guias/trivia-futbol-2-jugadores/index.html",
                "es",
                f"{SITE_ORIGIN}/guides/2-player-football-trivia/",
                f"{SITE_ORIGIN}/es/guias/trivia-futbol-2-jugadores/",
            ),
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(f'hreflang="en" href="{en_url}"', html)
            self.assertIn(f'hreflang="es" href="{es_url}"', html)
            self.assertIn(f'hreflang="x-default" href="{en_url}"', html)

            main_match = re.search(r"<main[^>]*>(.*?)</main>", html, re.S)
            self.assertIsNotNone(main_match, f"Missing <main> in {rel_path}")
            plain_words = re.findall(r"\b\w+\b", re.sub(r"<[^>]+>", " ", main_match.group(1)))
            self.assertGreaterEqual(
                len(plain_words),
                600,
                f"{rel_path} must have >= 600 words, got {len(plain_words)}",
            )

            graph = extract_json_ld_blocks(html)
            types = {n.get("@type") for n in graph if isinstance(n, dict)}
            for required_type in ("Article", "ItemList", "BreadcrumbList", "FAQPage"):
                self.assertIn(required_type, types, f"{rel_path} missing {required_type} JSON-LD")

            item_list = next(n for n in graph if n.get("@type") == "ItemList")
            self.assertEqual(item_list.get("numberOfItems"), len(pnp_slugs))
            listed_urls = [el.get("url", "") for el in item_list.get("itemListElement", [])]
            prefix = "/es/games/" if lang == "es" else "/games/"
            for slug in pnp_slugs:
                expected_game_url = f"{SITE_ORIGIN}{prefix}{slug}.html"
                self.assertIn(
                    expected_game_url,
                    listed_urls,
                    f"{rel_path} ItemList missing {expected_game_url}",
                )
                self.assertIn(
                    f"{prefix}{slug}.html",
                    html,
                    f"{rel_path} comparison table missing {prefix}{slug}.html",
                )

            lower_html = html.lower()
            if lang == "es":
                self.assertIn("reloj de turno", lower_html)
                self.assertIn("desempates deterministas", lower_html)
                self.assertIn("serie acumulada", lower_html)
                self.assertIn("otro modo 2j", lower_html)
                self.assertIn("conexión de clubes", lower_html)
                self.assertIn("jugó con", lower_html)
            else:
                self.assertIn("shot clock", lower_html)
                self.assertIn("deterministic tie-breakers", lower_html)
                self.assertIn("series counter", lower_html)
                self.assertIn("cross-game switcher", lower_html)
                self.assertIn("club connect", lower_html)
                self.assertIn("played with", lower_html)

    def test_no_verified_verified_duplicates_and_dynamic_td_csv_row_count(self):
        """Verify zero 'verified verified' copy duplicates and Transfer Destination guides match daily_destination_games.csv."""
        import csv

        with open(REPO_ROOT / "daily_destination_games.csv", encoding="utf-8", newline="") as f:
            reader = csv.reader(f)
            next(reader, None)
            csv_rows = sum(1 for row in reader if any(cell.strip() for cell in row))
        expected_count_str = f"{csv_rows:,}"

        for rel_path in (
            "guides/transfer-destination-strategy/index.html",
            "es/guias/estrategia-destino-de-fichaje/index.html",
            "guides/daily-football-trivia-alternatives/index.html",
            "es/guias/alternativas-trivia-futbol-diaria/index.html",
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                expected_count_str,
                html,
                f"{rel_path} must cite verified daily_destination_games.csv row count {expected_count_str}",
            )
            self.assertNotIn(
                "1,028",
                html,
                f"{rel_path} must not contain stale hardcoded 1,028 row count",
            )

        for html_path in sorted(REPO_ROOT.rglob("*.html")):
            rel = html_path.relative_to(REPO_ROOT).as_posix()
            if rel.startswith(("dist/", "node_modules/")):
                continue
            text = html_path.read_text(encoding="utf-8")
            self.assertNotIn(
                "verified verified",
                text.lower(),
                f"{rel} contains duplicate 'verified verified' wording",
            )

    def test_league_mode_pages_hide_and_strip_day_nav_links(self):
        """Verify all generated League x Mode subpages hide #nav-back-btn/#nav-front-btn and emit no *_d1.html links."""
        from scripts import build_league_mode_pages

        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            for rel_path in (entry["en_path"], entry["es_path"]):
                page_file = REPO_ROOT / rel_path.lstrip("/") / "index.html"
                self.assertTrue(page_file.is_file(), f"Missing League x Mode page: {page_file}")
                html = page_file.read_text(encoding="utf-8")

                for nav_id in ("nav-back-btn", "nav-front-btn"):
                    match = re.search(
                        rf'<a\b[^>]*\bid=["\']{nav_id}["\'][^>]*>',
                        html,
                        flags=re.IGNORECASE,
                    )
                    self.assertIsNotNone(match, f"{rel_path} missing #{nav_id}")
                    tag = match.group(0)
                    self.assertNotRegex(
                        tag,
                        r'\bhref\s*=\s*["\']',
                        f"{rel_path} #{nav_id} must not carry an href attribute: {tag}",
                    )
                    self.assertIn(
                        'aria-disabled="true"',
                        tag,
                        f'{rel_path} #{nav_id} must set aria-disabled="true": {tag}',
                    )
                    self.assertIn(
                        'tabindex="-1"',
                        tag,
                        f'{rel_path} #{nav_id} must set tabindex="-1": {tag}',
                    )
                    cls_match = re.search(r'\bclass=(["\'])(.*?)\1', tag, flags=re.IGNORECASE)
                    self.assertIsNotNone(cls_match, f"{rel_path} #{nav_id} missing class attribute")
                    self.assertIn(
                        "hidden",
                        cls_match.group(2).split(),
                        f"{rel_path} #{nav_id} must include hidden class: {tag}",
                    )

                d1_links = re.findall(
                    r'href=["\'][^"\']*_d1\.html["\']',
                    html,
                    flags=re.IGNORECASE,
                )
                self.assertEqual(
                    d1_links,
                    [],
                    f"{rel_path} must not emit *_d1.html links: {d1_links}",
                )

        # Unit checks for _strip_day_nav_links edge cases (single/double quotes, existing hidden, no class, idempotency)
        sample = (
            '<a id="nav-back-btn" href=\'club_connect_d1.html\' class="btn flex">Prev</a>'
            '<a id="nav-front-btn" href="club_connect.html" class="btn hidden" aria-disabled="false" tabindex="0">Next</a>'
        )
        stripped_once = build_league_mode_pages._strip_day_nav_links(sample)
        stripped_twice = build_league_mode_pages._strip_day_nav_links(stripped_once)
        self.assertEqual(stripped_once, stripped_twice, "_strip_day_nav_links must be idempotent")
        self.assertNotIn("href=", stripped_once)
        self.assertIn(
            '<a id="nav-back-btn" aria-disabled="true" tabindex="-1" class="btn flex hidden">Prev</a>',
            stripped_once,
        )
        self.assertIn(
            '<a id="nav-front-btn" aria-disabled="true" tabindex="-1" class="btn hidden">Next</a>',
            stripped_once,
        )
        no_class_sample = '<a id="nav-back-btn" href="top_scorers_d1.html">Prev</a>'
        self.assertEqual(
            build_league_mode_pages._strip_day_nav_links(no_class_sample),
            '<a id="nav-back-btn" aria-disabled="true" tabindex="-1" class="hidden">Prev</a>',
        )

    @staticmethod
    def _extract_jsonld_nodes(html: str) -> list[dict]:
        nodes: list[dict] = []
        for raw in re.findall(
            r'<script\b[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
            html,
            flags=re.S | re.I,
        ):
            data = json.loads(raw)
            if isinstance(data, dict) and isinstance(data.get("@graph"), list):
                nodes.extend(n for n in data["@graph"] if isinstance(n, dict))
            elif isinstance(data, dict):
                nodes.append(data)
            elif isinstance(data, list):
                nodes.extend(n for n in data if isinstance(n, dict))
        return nodes

    def test_promoted_this_and_that_and_player_chain_28_pages_jaccard_under_25_percent(self):
        """All 28 newly promoted This & That and Player Chain League x Mode pages must have <25% 5-gram Jaccard overlap, tables, and 4 FAQs."""
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_ROUTES

        target_modes = {"this-and-that", "player-chain"}
        selected = [
            (label, en_p, es_p)
            for label, en_p, es_p in CURATED_LEAGUE_MODE_ROUTES
            if en_p.strip("/").split("/")[2] in target_modes
        ]
        self.assertEqual(
            len(selected),
            18,
            "Expected 18 EN/ES pairs (36 pages) for This & That + Player Chain",
        )

        def _extract_main_5grams(html: str) -> set[tuple[str, ...]]:
            m = re.search(r"<main\b[^>]*>(.*?)</main>", html, flags=re.S | re.I)
            self.assertIsNotNone(m)
            body = m.group(1)
            body = re.sub(r"<script\b[^>]*>.*?</script>", " ", body, flags=re.S | re.I)
            body = re.sub(r"<style\b[^>]*>.*?</style>", " ", body, flags=re.S | re.I)
            text = re.sub(r"<[^>]+>", " ", body)
            tokens = re.findall(r"[a-z0-9áéíóúüñ]+", text.lower())
            return {tuple(tokens[i : i + 5]) for i in range(max(0, len(tokens) - 4))}

        by_lang_mode: dict[tuple[str, str], list[tuple[str, set[tuple[str, ...]]]]] = {}
        for _label, en_path, es_path in selected:
            parts = en_path.strip("/").split("/")
            league_slug, mode_slug = parts[1], parts[2]
            for lang, p in (("en", en_path), ("es", es_path)):
                rel = p.strip("/") + "/index.html"
                html = (REPO_ROOT / rel).read_text(encoding="utf-8")
                self.assertIn("<table", html, f"{rel} missing verified Transfermarkt record table")
                nodes = self._extract_jsonld_nodes(html)
                faq_nodes = [n for n in nodes if n.get("@type") == "FAQPage"]
                self.assertEqual(len(faq_nodes), 1, f"{rel} missing FAQPage JSON-LD")
                self.assertEqual(
                    len(faq_nodes[0].get("mainEntity", [])),
                    4,
                    f"{rel} must have exactly 4 FAQ questions",
                )
                by_lang_mode.setdefault((lang, mode_slug), []).append(
                    (league_slug, _extract_main_5grams(html))
                )

        for (lang, mode_slug), entries in by_lang_mode.items():
            expected_leagues = 10 if mode_slug in ("player-chain", "cadena-de-jugadores") else 8
            self.assertEqual(
                len(entries),
                expected_leagues,
                f"{lang}/{mode_slug} must cover all {expected_leagues} flagship leagues",
            )
            for i in range(len(entries)):
                for j in range(i + 1, len(entries)):
                    league_a, grams_a = entries[i]
                    league_b, grams_b = entries[j]
                    jaccard = len(grams_a & grams_b) / len(grams_a | grams_b)
                    self.assertLess(
                        jaccard,
                        0.25,
                        f"{lang}/{mode_slug} {league_a} vs {league_b} Jaccard {jaccard:.1%} >= 25%",
                    )

    def test_var_mistakes_pillar_word_counts_and_schema(self):
        """Both EN and ES VAR pillar pages must have 16 Transfermarkt answer blocks (134-167 words each), 4,500+ words, and Article/Dataset/BreadcrumbList/FAQPage JSON-LD."""
        for _lang, rel in (
            ("en", "guides/football-trivia-mistakes/index.html"),
            ("es", "es/guias/errores-trivia-futbol/index.html"),
        ):
            fpath = REPO_ROOT / rel
            self.assertTrue(fpath.is_file(), f"Missing VAR pillar page: {rel}")
            html = fpath.read_text(encoding="utf-8")
            main_match = re.search(r"<main\b[^>]*>(.*?)</main>", html, flags=re.S | re.I)
            self.assertIsNotNone(main_match, f"{rel} missing <main> landmark")
            main_words = re.findall(r"\S+", re.sub(r"<[^>]+>", " ", main_match.group(1)))
            self.assertGreaterEqual(
                len(main_words),
                4500,
                f"{rel} must contain at least 4,500 visible words in <main>, got {len(main_words)}",
            )
            article_ids = re.findall(
                r'<article\b[^>]*id="([^"]+)"[^>]*data-var-trap-block="true"',
                html,
                flags=re.S | re.I,
            )
            self.assertEqual(len(article_ids), 16, f"{rel} must have 16 chapter anchor IDs")
            toc_pills = re.findall(
                r'<a\b[^>]*href="#([^"]+)"[^>]*data-var-toc-pill="true"[^>]*>(.*?)</a>',
                html,
                flags=re.S | re.I,
            )
            self.assertEqual(len(toc_pills), 16, f"{rel} must have 16 VAR TOC jump pills")
            self.assertEqual(
                [anchor for anchor, _ in toc_pills],
                article_ids,
                f"{rel} TOC jump pills must target all 16 chapter #id anchors",
            )
            for anchor, raw_label in toc_pills:
                label = re.sub(r"<[^>]+>", "", raw_label).strip()
                self.assertNotIn(
                    "…", label, f"{rel} TOC pill #{anchor} must not contain ellipsis: {label!r}"
                )
                self.assertNotIn(
                    "...", label, f"{rel} TOC pill #{anchor} must not contain ellipsis: {label!r}"
                )
                self.assertIn(
                    " · ", label, f"{rel} TOC pill #{anchor} missing badge separator: {label!r}"
                )
                _, short_title = label.split(" · ", 1)
                self.assertTrue(
                    short_title.strip(), f"{rel} TOC pill #{anchor} missing chapter label"
                )

            blocks = re.findall(
                r'<article\b[^>]*data-var-trap-block="true"[^>]*>(.*?)</article>',
                html,
                flags=re.S | re.I,
            )
            self.assertEqual(len(blocks), 16, f"{rel} must have 16 VAR trap answer blocks")
            for idx, block_html in enumerate(blocks, 1):
                p_match = re.search(r"<p\b[^>]*>(.*?)</p>", block_html, flags=re.S | re.I)
                self.assertIsNotNone(p_match, f"{rel} block #{idx} missing answer paragraph")
                plain = re.sub(r"<[^>]+>", " ", p_match.group(1))
                words = re.findall(r"\S+", plain)
                self.assertGreaterEqual(
                    len(words),
                    134,
                    f"{rel} block #{idx} has {len(words)} words (< 134)",
                )
                self.assertLessEqual(
                    len(words),
                    167,
                    f"{rel} block #{idx} has {len(words)} words (> 167)",
                )
            nodes = self._extract_jsonld_nodes(html)
            types = {n.get("@type") for n in nodes}
            for required_type in ("Article", "BreadcrumbList", "FAQPage", "Dataset"):
                self.assertIn(required_type, types, f"{rel} missing {required_type} JSON-LD")
            self.assertIn("overflow-x-auto", html, f"{rel} missing responsive table wrapper")

    def test_var_toc_label_word_boundary_fallback(self):
        """Word-boundary TOC fallback must never split words mid-word and must handle edge cases."""
        from scripts.build_content_hubs import _truncate_toc_label

        self.assertEqual(_truncate_toc_label("Loan vs. Permanent Fees"), "Loan vs. Permanent Fees")
        self.assertEqual(
            _truncate_toc_label(
                "Academy, U19, and reserve spells vs. official senior first-team appearances"
            ),
            "Academy, U19, and reserve spells…",
        )
        self.assertEqual(
            _truncate_toc_label(
                "Free transfers, Bosman moves (€0), and signing-on bonuses vs. transfer fees"
            ),
            "Free transfers, Bosman moves (€0)…",
        )
        self.assertEqual(
            _truncate_toc_label("SupercalifragilisticexpialidociousTokenWithoutSpaces", max_len=12),
            "Supercalifra…",
        )

    def test_curated_32_entity_hub_pages_schema_tables_and_links(self):
        """All 32 curated club & World Cup champion nation entity hubs (16 EN + 16 ES) must exist with verified tables, deep links, clean formatting, localized Spanish cells, and required JSON-LD."""
        from scripts import build_entity_hubs

        raw_slug_td_re = re.compile(
            r"<td\b[^>]*>\s*(?:bundesliga|laliga|premier-league|serie-a|ligue-1|fa-cup|uefa-champions-league|uefa-europa-league|copa-del-rey)\s*</td>"
        )
        en_pos_td_re = re.compile(r"<td\b[^>]*>\s*(?:Attack|Midfield|Defender|Goalkeeper)\s*</td>")
        en_nat_td_re = re.compile(
            r"<td\b[^>]*>\s*(?:Croatia|Spain|England|Germany|France|Italy|Brazil|Netherlands|Sweden|Belgium|Switzerland|Norway|Denmark|Poland|Scotland|Wales|Greece|Turkey|Japan|Morocco|Ivory Coast|United States|Mexico)\s*</td>"
        )

        self.assertEqual(len(build_entity_hubs.ENTITY_HUB_ROUTES), 60)
        for en_path, es_path in build_entity_hubs.ENTITY_HUB_ROUTES:
            for lang, p in (("en", en_path), ("es", es_path)):
                rel = p.strip("/") + "/index.html"
                fpath = REPO_ROOT / rel
                self.assertTrue(fpath.is_file(), f"Missing entity hub page: {rel}")
                html = fpath.read_text(encoding="utf-8")
                self.assertIn("<table", html, f"{rel} missing Transfermarkt data table")
                self.assertIn("overflow-x-auto", html, f"{rel} missing scrollable table wrapper")
                self.assertIn("Transfermarkt", html, f"{rel} missing Transfermarkt attribution")
                self.assertNotIn(
                    "[&quot;",
                    html,
                    f"{rel} must not contain raw JSON array artifact '[&quot;'",
                )
                self.assertIsNone(
                    raw_slug_td_re.search(html),
                    f"{rel} must not contain raw competition slug in <td> cell",
                )
                if lang == "es" and p.startswith("/es/selecciones/"):
                    self.assertIsNone(
                        en_pos_td_re.search(html),
                        f"{rel} must not contain untranslated English positions in <td> cells",
                    )
                if lang == "es" and p.startswith("/es/clubes/"):
                    self.assertIsNone(
                        en_nat_td_re.search(html),
                        f"{rel} must not contain untranslated English nationalities in <td> cells",
                    )
                nodes = self._extract_jsonld_nodes(html)
                types = {n.get("@type") for n in nodes}
                for required_type in ("CollectionPage", "BreadcrumbList", "ItemList", "FAQPage"):
                    self.assertIn(required_type, types, f"{rel} missing {required_type} JSON-LD")
                self.assertTrue(
                    "/games/" in html or "/leagues/" in html or "/es/ligas/" in html,
                    f"{rel} missing playable mode deep links",
                )

    def test_spanish_league_mode_player_chain_and_world_cup_linem_up_localized(self):
        """All 7 ES player_chain pages and ES World Cup linem_up must localize positions, nationalities, rounds, and World Cup fixtures."""
        en_chain_cell_re = re.compile(
            r"<td\b[^>]*>[^<]*(?:·\s*(?:Attack|Midfield|Defender|Goalkeeper)\b|\b(?:England|Germany|France|Spain|Italy|Brazil|Netherlands|Croatia|Belgium|Switzerland|Poland|Denmark|Sweden|Norway|Turkey|Japan|Morocco|Mexico)\s*·)[^<]*</td>"
        )
        for league_slug in (
            "premier-league",
            "la-liga",
            "champions-league",
            "mundial",
            "serie-a",
            "bundesliga",
            "ligue-1",
        ):
            rel = f"es/ligas/{league_slug}/cadena-de-jugadores/index.html"
            fpath = REPO_ROOT / rel
            self.assertTrue(fpath.is_file(), f"Missing ES player_chain page: {rel}")
            html = fpath.read_text(encoding="utf-8")
            match = en_chain_cell_re.search(html)
            self.assertIsNone(
                match,
                f"{rel} contains untranslated English nationality/position cell: {match.group(0) if match else ''}",
            )

        wc_rel = "es/ligas/mundial/once-inicial/index.html"
        wc_html = (REPO_ROOT / wc_rel).read_text(encoding="utf-8")
        for forbidden in (
            ">Quarter-Finals<",
            ">Semi-Finals<",
            ">Round of 16<",
            "Argentina vs France",
            "Netherlands vs Argentina",
            "Brazil vs Germany",
            "Italy vs France",
            "Germany vs Argentina",
            "France vs Croatia",
        ):
            self.assertNotIn(
                forbidden,
                wc_html,
                f"{wc_rel} must not contain untranslated English string {forbidden!r}",
            )
        for expected in (
            "Cuartos de Final",
            "Semifinales",
            "Argentina vs Francia",
            "Países Bajos vs Argentina",
            "Brasil vs Alemania",
        ):
            self.assertIn(
                expected,
                wc_html,
                f"{wc_rel} missing expected localized Spanish string {expected!r}",
            )


class TestLeagueHubPlaywrightKeyboardScroll(unittest.TestCase):
    """Playwright browser tests for league hub table keyboard scrolling (run in playwright-e2e-tests)."""

    def test_playwright_league_hub_table_keyboard_scroll(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        class _QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

        handler = functools.partial(_QuietHandler, directory=str(REPO_ROOT))
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        all_hub_routes = []
        for en_rel, es_rel, *_ in LEAGUE_HUB_PAIRS:
            all_hub_routes.append(f"/{en_rel}")
            all_hub_routes.append(f"/{es_rel}")
        all_hub_routes.extend(
            [
                "/leagues/brasileirao/index.html",
                "/es/ligas/brasileirao/index.html",
                "/pt/ligas/brasileirao/index.html",
                "/leagues/copa-libertadores/index.html",
                "/es/ligas/copa-libertadores/index.html",
                "/pt/ligas/copa-libertadores/index.html",
            ]
        )

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for width, height in ((320, 640), (375, 812)):
                        ctx = browser.new_context(
                            viewport={"width": width, "height": height},
                            service_workers="block",
                        )
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            )
                            page, guard = open_guarded_page(ctx)
                            overflow_scrolled = 0
                            for route in all_hub_routes:
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}",
                                    wait_until="domcontentloaded",
                                )
                                region_count = page.locator(".fa-scroll-region").count()
                                self.assertEqual(
                                    region_count,
                                    2,
                                    f"{route} at {width}x{height} expected 2 .fa-scroll-region elements, found {region_count}",
                                )

                                reached_ids = set()
                                for _ in range(120):
                                    page.keyboard.press("Tab")
                                    active = page.evaluate(
                                        """() => {
                                            const el = document.activeElement;
                                            if (!el || !el.classList.contains('fa-scroll-region')) return null;
                                            const style = window.getComputedStyle(el);
                                            return {
                                                labelledBy: el.getAttribute('aria-labelledby'),
                                                focusVisible: el.matches(':focus-visible'),
                                                outlineStyle: style.outlineStyle,
                                                outlineWidth: parseFloat(style.outlineWidth) || 0,
                                                scrollWidth: el.scrollWidth,
                                                clientWidth: el.clientWidth,
                                                scrollLeft: el.scrollLeft,
                                            };
                                        }"""
                                    )
                                    if not active:
                                        continue
                                    lid = active["labelledBy"]
                                    if lid in reached_ids:
                                        continue
                                    reached_ids.add(lid)

                                    self.assertTrue(
                                        active["focusVisible"],
                                        f"{route} ({lid}) at {width}x{height} did not match :focus-visible on Tab",
                                    )
                                    self.assertNotEqual(
                                        active["outlineStyle"],
                                        "none",
                                        f"{route} ({lid}) at {width}x{height} has outline-style: none",
                                    )
                                    self.assertGreaterEqual(
                                        active["outlineWidth"],
                                        2.0,
                                        f"{route} ({lid}) at {width}x{height} outline-width < 2px ({active['outlineWidth']})",
                                    )

                                    if active["scrollWidth"] > active["clientWidth"]:
                                        before_left = active["scrollLeft"]
                                        page.keyboard.press("ArrowRight")
                                        page.wait_for_function(
                                            "(prev) => document.activeElement && document.activeElement.scrollLeft > prev",
                                            arg=before_left,
                                            timeout=2000,
                                        )
                                        # Wait for smooth-scroll animation to settle before testing ArrowLeft
                                        page.wait_for_timeout(200)
                                        after_right = page.evaluate(
                                            "() => document.activeElement.scrollLeft"
                                        )
                                        self.assertGreater(
                                            after_right,
                                            before_left,
                                            f"{route} ({lid}) at {width}x{height} failed to scroll right on ArrowRight "
                                            f"(scrollWidth={active['scrollWidth']}, clientWidth={active['clientWidth']})",
                                        )
                                        page.keyboard.press("ArrowLeft")
                                        page.wait_for_function(
                                            "(prev) => document.activeElement && document.activeElement.scrollLeft < prev",
                                            arg=after_right,
                                            timeout=2000,
                                        )
                                        after_left = page.evaluate(
                                            "() => document.activeElement.scrollLeft"
                                        )
                                        self.assertLess(
                                            after_left,
                                            after_right,
                                            f"{route} ({lid}) at {width}x{height} failed to scroll left on ArrowLeft",
                                        )
                                        overflow_scrolled += 1

                                    if len(reached_ids) == region_count:
                                        break

                                self.assertEqual(
                                    len(reached_ids),
                                    region_count,
                                    f"{route} at {width}x{height} only reached {len(reached_ids)}/{region_count} table regions via Tab",
                                )
                                guard.assert_no_errors(f"{route} at {width}x{height}")
                                guard.clear()

                            if width == 320:
                                expected_320 = len(all_hub_routes) * 2
                                self.assertEqual(
                                    overflow_scrolled,
                                    expected_320,
                                    f"Expected all {expected_320} table wrappers to overflow and scroll at 320x640, got {overflow_scrolled}",
                                )
                            else:
                                self.assertGreaterEqual(
                                    overflow_scrolled,
                                    20,
                                    f"Expected overflowing table wrappers to scroll at 375x812, got {overflow_scrolled}",
                                )
                        finally:
                            ctx.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_playwright_league_mode_table_keyboard_scroll(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        class _QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

        handler = functools.partial(_QuietHandler, directory=str(REPO_ROOT))
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        audited_routes = (
            "/leagues/premier-league/player-chain/",
            "/es/ligas/premier-league/cadena-de-jugadores/",
            "/es/ligas/la-liga/cualquiera-menos/",
        )

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for theme in ("light", "dark"):
                        ctx = browser.new_context(
                            viewport={"width": 320, "height": 568},
                            service_workers="block",
                        )
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                                f"localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: 'default'}}));"
                                "localStorage.setItem('footy_v2_player_chain_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_anyone_but_htp_seen', '1');"
                            )
                            page, guard = open_guarded_page(ctx)
                            records_scrolled = 0
                            for route in audited_routes:
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}",
                                    wait_until="domcontentloaded",
                                )
                                for sel in ("#close-how-to-play-btn", "#close-how-to-play-btn2"):
                                    btn = page.locator(sel)
                                    if btn.count() > 0 and btn.first.is_visible():
                                        btn.first.click()

                                region_count = page.locator(".fa-scroll-region").count()
                                self.assertEqual(
                                    region_count,
                                    2,
                                    f"{route} ({theme}) at 320x568 expected 2 .fa-scroll-region elements, found {region_count}",
                                )

                                # Focus the breadcrumb link immediately above the article and Tab across both regions
                                last_nav_link = (
                                    page.locator("article")
                                    .locator("xpath=preceding-sibling::nav[1]//a")
                                    .last
                                )
                                last_nav_link.focus()

                                reached_ids = set()
                                for _ in range(60):
                                    page.keyboard.press("Tab")
                                    active = page.evaluate(
                                        """() => {
                                            const el = document.activeElement;
                                            if (!el || !el.classList.contains('fa-scroll-region')) return null;
                                            const style = window.getComputedStyle(el);
                                            return {
                                                labelledBy: el.getAttribute('aria-labelledby'),
                                                role: el.getAttribute('role'),
                                                focusVisible: el.matches(':focus-visible'),
                                                outlineStyle: style.outlineStyle,
                                                outlineWidth: parseFloat(style.outlineWidth) || 0,
                                                boxShadow: style.boxShadow,
                                                scrollWidth: el.scrollWidth,
                                                clientWidth: el.clientWidth,
                                                scrollLeft: el.scrollLeft,
                                            };
                                        }"""
                                    )
                                    if not active:
                                        continue
                                    lid = active["labelledBy"]
                                    if lid in reached_ids:
                                        continue
                                    reached_ids.add(lid)

                                    self.assertEqual(
                                        active["role"],
                                        "region",
                                        f"{route} ({lid}, {theme}) missing role='region'",
                                    )
                                    self.assertTrue(
                                        active["focusVisible"],
                                        f"{route} ({lid}, {theme}) did not match :focus-visible on Tab",
                                    )
                                    self.assertNotEqual(
                                        active["outlineStyle"],
                                        "none",
                                        f"{route} ({lid}, {theme}) has outline-style: none",
                                    )
                                    self.assertGreaterEqual(
                                        active["outlineWidth"],
                                        2.0,
                                        f"{route} ({lid}, {theme}) outline-width < 2px ({active['outlineWidth']})",
                                    )
                                    self.assertNotEqual(
                                        active["boxShadow"],
                                        "none",
                                        f"{route} ({lid}, {theme}) missing two-color inner focus ring box-shadow",
                                    )

                                    if active["scrollWidth"] > active["clientWidth"]:
                                        before_left = active["scrollLeft"]
                                        page.keyboard.press("ArrowRight")
                                        page.wait_for_function(
                                            "(prev) => document.activeElement && document.activeElement.scrollLeft > prev",
                                            arg=before_left,
                                            timeout=2000,
                                        )
                                        page.wait_for_timeout(200)
                                        after_right = page.evaluate(
                                            "() => document.activeElement.scrollLeft"
                                        )
                                        self.assertGreater(
                                            after_right,
                                            before_left,
                                            f"{route} ({lid}, {theme}) failed to scroll right on ArrowRight",
                                        )
                                        page.keyboard.press("ArrowLeft")
                                        page.wait_for_function(
                                            "(prev) => document.activeElement && document.activeElement.scrollLeft < prev",
                                            arg=after_right,
                                            timeout=2000,
                                        )
                                        after_left = page.evaluate(
                                            "() => document.activeElement.scrollLeft"
                                        )
                                        self.assertLess(
                                            after_left,
                                            after_right,
                                            f"{route} ({lid}, {theme}) failed to scroll left on ArrowLeft",
                                        )
                                        if lid == "transfermarkt-records-heading":
                                            records_scrolled += 1

                                    if len(reached_ids) == region_count:
                                        break

                                self.assertEqual(
                                    reached_ids,
                                    {"transfermarkt-records-heading", "quick-facts-heading"},
                                    f"{route} ({theme}) only reached {reached_ids} via Tab",
                                )
                                guard.assert_no_errors(f"{route} ({theme}) at 320x568")
                                guard.clear()

                            self.assertEqual(
                                records_scrolled,
                                len(audited_routes),
                                f"Expected all {len(audited_routes)} records tables to overflow and scroll ({theme}), got {records_scrolled}",
                            )
                        finally:
                            ctx.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_playwright_game_quick_facts_keyboard_scroll(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        class _QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

        handler = functools.partial(_QuietHandler, directory=str(REPO_ROOT))
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        audited_routes = [
            "/games/top_transfers.html",
            "/es/games/top_transfers.html",
            "/pt/games/top_transfers.html",
        ]
        modes = (
            ("light", None),
            ("dark", None),
            ("forced-colors", "active"),
        )

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for mode_name, forced_colors in modes:
                        ctx_kwargs = {
                            "viewport": {"width": 320, "height": 667},
                            "service_workers": "block",
                        }
                        if forced_colors is not None:
                            ctx_kwargs["forced_colors"] = forced_colors
                        ctx = browser.new_context(**ctx_kwargs)
                        try:
                            install_external_route_blocker(ctx)
                            theme_val = "dark" if mode_name == "dark" else "light"
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                                "localStorage.setItem('footy_tutorial_seen_top_transfers', '1');"
                                f"localStorage.setItem('playmaker_theme', '{theme_val}');"
                            )
                            page, guard = open_guarded_page(ctx)
                            overflow_scrolled = 0
                            for route in audited_routes:
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}",
                                    wait_until="domcontentloaded",
                                )
                                if mode_name == "dark":
                                    page.evaluate(
                                        "() => { document.documentElement.setAttribute('data-theme', 'dark'); }"
                                    )
                                page.evaluate(
                                    """() => {
                                        document.querySelectorAll('[role="dialog"], .modal, #tutorial-modal').forEach((el) => {
                                            if (el.style) el.style.display = 'none';
                                        });
                                    }"""
                                )
                                region = page.locator(
                                    '.fa-scroll-region[aria-labelledby="quick-facts-heading"]'
                                )
                                self.assertEqual(
                                    region.count(),
                                    1,
                                    f"{route} ({mode_name}) expected 1 quick-facts .fa-scroll-region",
                                )

                                reached = None
                                for _ in range(140):
                                    page.keyboard.press("Tab")
                                    active = page.evaluate(
                                        """() => {
                                            const el = document.activeElement;
                                            if (!el || !el.classList.contains('fa-scroll-region')) return null;
                                            if (el.getAttribute('aria-labelledby') !== 'quick-facts-heading') return null;
                                            const style = window.getComputedStyle(el);
                                            return {
                                                role: el.getAttribute('role'),
                                                tabIndex: el.getAttribute('tabindex'),
                                                focusVisible: el.matches(':focus-visible'),
                                                outlineStyle: style.outlineStyle,
                                                outlineWidth: parseFloat(style.outlineWidth) || 0,
                                                scrollWidth: el.scrollWidth,
                                                clientWidth: el.clientWidth,
                                                scrollLeft: el.scrollLeft,
                                            };
                                        }"""
                                    )
                                    if active:
                                        reached = active
                                        break

                                self.assertIsNotNone(
                                    reached,
                                    f"{route} ({mode_name}) at 320x667 failed to reach quick-facts .fa-scroll-region via Tab",
                                )
                                self.assertEqual(reached["role"], "region")
                                self.assertEqual(reached["tabIndex"], "0")
                                self.assertTrue(
                                    reached["focusVisible"],
                                    f"{route} ({mode_name}) did not match :focus-visible on Tab",
                                )
                                self.assertNotEqual(
                                    reached["outlineStyle"],
                                    "none",
                                    f"{route} ({mode_name}) has outline-style: none",
                                )
                                self.assertGreaterEqual(
                                    reached["outlineWidth"],
                                    2.0,
                                    f"{route} ({mode_name}) outline-width < 2px ({reached['outlineWidth']})",
                                )

                                if reached["scrollWidth"] > reached["clientWidth"]:
                                    before_left = reached["scrollLeft"]
                                    page.keyboard.press("ArrowRight")
                                    page.wait_for_function(
                                        "(prev) => document.activeElement && document.activeElement.scrollLeft > prev",
                                        arg=before_left,
                                        timeout=2000,
                                    )
                                    page.wait_for_timeout(200)
                                    after_right = page.evaluate(
                                        "() => document.activeElement.scrollLeft"
                                    )
                                    self.assertGreater(
                                        after_right,
                                        before_left,
                                        f"{route} ({mode_name}) failed to scroll right on ArrowRight",
                                    )
                                    page.keyboard.press("ArrowLeft")
                                    page.wait_for_function(
                                        "(prev) => document.activeElement && document.activeElement.scrollLeft < prev",
                                        arg=after_right,
                                        timeout=2000,
                                    )
                                    after_left = page.evaluate(
                                        "() => document.activeElement.scrollLeft"
                                    )
                                    self.assertLess(
                                        after_left,
                                        after_right,
                                        f"{route} ({mode_name}) failed to scroll left on ArrowLeft",
                                    )
                                    overflow_scrolled += 1

                                guard.assert_no_errors(f"{route} ({mode_name}) at 320x667")
                                guard.clear()

                            self.assertGreaterEqual(
                                overflow_scrolled,
                                2,
                                f"Expected ES/PT Quick Facts tables to overflow and scroll ({mode_name}), got {overflow_scrolled}",
                            )
                        finally:
                            ctx.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_curated_24_league_mode_pages_seo_geo_and_static_binding(self):
        import html as html_lib
        from scripts import build_league_mode_pages

        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 109)
        self.assertNotIn(("world-cup", "club_connect"), build_league_mode_pages.PROMOTED_ROUTE_MAP)
        self.assertIn(("europa-league", "linem_up"), build_league_mode_pages.PROMOTED_ROUTE_MAP)
        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            league_slug = entry["league_slug"]
            game_id = entry["game_id"]
            for lang, rel_path, expected_prefix in (
                ("en", entry["en_path"], "../../../"),
                ("es", entry["es_path"], "../../../../"),
            ):
                page_file = REPO_ROOT / rel_path.lstrip("/") / "index.html"
                self.assertTrue(page_file.is_file(), f"Missing League x Mode page: {page_file}")
                html = page_file.read_text(encoding="utf-8")

                # Static league binding on <body>
                self.assertIn(f'data-league-slug="{league_slug}"', html)
                self.assertIn(f'data-league-mode="{game_id}"', html)
                self.assertIn(f'data-asset-prefix="{expected_prefix}"', html)

                # Self-canonical & mutual hreflang
                expected_canon = f"{SITE_ORIGIN}{rel_path}"
                self.assertIn(f'<link rel="canonical" href="{expected_canon}"', html)
                self.assertIn(
                    f'<link rel="alternate" hreflang="en" href="{SITE_ORIGIN}{entry["en_path"]}"',
                    html,
                )
                self.assertIn(
                    f'<link rel="alternate" hreflang="es" href="{SITE_ORIGIN}{entry["es_path"]}"',
                    html,
                )
                self.assertIn(
                    f'<link rel="alternate" hreflang="x-default" href="{SITE_ORIGIN}{entry["en_path"]}"',
                    html,
                )

                # JSON-LD must include VideoGame, BreadcrumbList, HowTo, FAQPage matching visible HTML 1:1
                nodes = extract_json_ld_blocks(html)
                types = {n.get("@type") for n in nodes if isinstance(n, dict)}
                self.assertTrue(
                    {"VideoGame", "BreadcrumbList", "HowTo", "FAQPage"}.issubset(types),
                    f"{rel_path} missing required JSON-LD types: {types}",
                )
                faq_nodes = [n for n in nodes if n.get("@type") == "FAQPage"]
                self.assertEqual(len(faq_nodes), 1)
                faq_questions = [q["name"] for q in faq_nodes[0]["mainEntity"]]
                self.assertGreaterEqual(len(faq_questions), 3)
                visible_summaries = re.findall(
                    r"<summary[^>]*>\s*<span>(.*?)</span>", html, flags=re.S
                )
                self.assertEqual(
                    [html_lib.unescape(re.sub(r"\s+", " ", s).strip()) for s in visible_summaries],
                    faq_questions,
                    f"{rel_path} visible FAQ accordion must match FAQPage JSON-LD 1:1",
                )

                # Freshness & Transfermarkt grounding
                self.assertIn("Transfermarkt", html)
                self.assertIn("junio de 2026" if lang == "es" else "June 2026", html)

                # No broken relative *_d[1-7].html links on nested League x Mode pages
                nav_back_match = re.search(
                    r'<a\b[^>]*\bid=["\']nav-back-btn["\'][^>]*>',
                    html,
                    flags=re.IGNORECASE,
                )
                self.assertIsNotNone(nav_back_match, f"{rel_path} missing #nav-back-btn")
                nav_back_tag = nav_back_match.group(0)
                self.assertNotRegex(
                    nav_back_tag,
                    r'\bhref\s*=\s*["\']',
                    f"{rel_path} #nav-back-btn must not carry a relative archive href: {nav_back_tag}",
                )
                self.assertIn(
                    'aria-disabled="true"',
                    nav_back_tag,
                    f'{rel_path} #nav-back-btn must set aria-disabled="true"',
                )
                self.assertIn(
                    'tabindex="-1"',
                    nav_back_tag,
                    f'{rel_path} #nav-back-btn must set tabindex="-1"',
                )
                relative_archive_hrefs = re.findall(
                    r'href=["\'](?!https?://|/)([^"\']*_d[1-7]\.html)["\']',
                    html,
                    flags=re.IGNORECASE,
                )
                self.assertEqual(
                    relative_archive_hrefs,
                    [],
                    f"{rel_path} contains broken relative archive hrefs: {relative_archive_hrefs}",
                )
                bare_relative_html_hrefs = re.findall(
                    r'href=["\'](?!https?://|/|#|mailto:|tel:|javascript:|\.\./)([^"\']*\.html)(?:[?#][^"\']*)?["\']',
                    html,
                    flags=re.IGNORECASE,
                )
                self.assertEqual(
                    bare_relative_html_hrefs,
                    [],
                    f"{rel_path} contains broken bare relative HTML hrefs: {bare_relative_html_hrefs}",
                )

        # Scan all 327 EN, ES, and PT-BR league-mode subpages for zero bare relative *.html game/archive hrefs
        bare_relative_html_re = re.compile(
            r'href=["\'](?!https?://|/|#|mailto:|tel:|javascript:|\.\./)([^"\']*\.html)(?:[?#][^"\']*)?["\']',
            flags=re.IGNORECASE,
        )
        scanned_league_mode_pages = 0
        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            for path_key in ("en_path", "es_path", "pt_path"):
                rel_path = entry[path_key]
                page_file = REPO_ROOT / rel_path.lstrip("/") / "index.html"
                self.assertTrue(page_file.is_file(), f"Missing League x Mode page: {page_file}")
                html = page_file.read_text(encoding="utf-8")
                scanned_league_mode_pages += 1
                bare_hrefs = bare_relative_html_re.findall(html)
                self.assertEqual(
                    bare_hrefs,
                    [],
                    f"{rel_path} contains broken bare relative HTML hrefs: {bare_hrefs}",
                )
        self.assertEqual(scanned_league_mode_pages, 327)

        # Verify ALL_GAME_IDS is dynamically derived from games.json and _rewrite_relative_paths
        # rewrites both archive and sibling game hrefs (including simulated future game IDs).
        games_data = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        expected_game_ids = tuple(g["id"] for g in games_data)
        self.assertEqual(build_league_mode_pages.ALL_GAME_IDS, expected_game_ids)

        sample_en = (
            '<a id="nav-back-btn" href="club_connect_d1.html">Prev</a>'
            '<a href="club_connect_d3.html">Archive</a>'
            '<a href="footy_grid.html">Footy Grid</a>'
            "<a href='career_flight.html'>Career Flight</a>"
        )
        rewritten_en = build_league_mode_pages._rewrite_relative_paths(sample_en, is_es=False)
        self.assertIn(
            '<a id="nav-back-btn" aria-disabled="true" tabindex="-1">Prev</a>', rewritten_en
        )
        self.assertIn('href="/games/club_connect_d3.html"', rewritten_en)
        self.assertIn('href="/games/footy_grid.html"', rewritten_en)
        self.assertIn("href='/games/career_flight.html'", rewritten_en)

        rewritten_es = build_league_mode_pages._rewrite_relative_paths(sample_en, is_es=True)
        self.assertIn(
            '<a id="nav-back-btn" aria-disabled="true" tabindex="-1">Prev</a>', rewritten_es
        )
        self.assertIn('href="/es/games/club_connect_d3.html"', rewritten_es)
        self.assertIn('href="/es/games/footy_grid.html"', rewritten_es)
        self.assertIn("href='/es/games/career_flight.html'", rewritten_es)

        rewritten_pt = build_league_mode_pages._rewrite_relative_paths(
            sample_en, is_es=False, lang="pt"
        )
        self.assertIn('href="/pt/games/club_connect_d3.html"', rewritten_pt)
        self.assertIn('href="/pt/games/footy_grid.html"', rewritten_pt)
        self.assertIn("href='/pt/games/career_flight.html'", rewritten_pt)

        # Simulated future game ID added to games.json must also rewrite cleanly
        simulated_html = (
            '<a href="future_mode_xv.html">Future</a>'
            "<a href='future_mode_xv_d2.html'>Future Archive</a>"
        )
        rewritten_future = build_league_mode_pages._rewrite_relative_paths(
            simulated_html,
            is_es=False,
            lang="pt",
            game_ids=(*expected_game_ids, "future_mode_xv"),
        )
        self.assertIn('href="/pt/games/future_mode_xv.html"', rewritten_future)
        self.assertIn("href='/pt/games/future_mode_xv_d2.html'", rewritten_future)

    def test_fact_check_common_mistakes_bank_and_south_american_champions(self):
        for lang, rel_path in (
            ("en", "guides/transfer-trivia-fact-check/index.html"),
            ("es", "es/guias/verificacion-datos-fichajes/index.html"),
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn('id="common-mistakes-bank"', html)
            for term in (
                "Enzo Fernández",
                "Neymar",
                "Darwin Núñez",
                "Luis Suárez",
                "Argentina",
                "Uruguay",
            ):
                self.assertIn(term, html, f"{rel_path} missing verified record term: {term}")
            if lang == "es":
                # Balanced Castilian + LatAm Spanish vocabulary
                for vocab in (
                    "fichajes",
                    "traspasos",
                    "portero",
                    "arquero",
                    "dorsal",
                    "camiseta",
                    "plantilla",
                    "plantel",
                ):
                    self.assertIn(vocab, html.lower(), f"{rel_path} missing Spanish term: {vocab}")

    def test_complete_12_of_12_mode_strategy_guides_and_head_terms(self):
        """Verify all 4 new bilingual strategy guides (completing 12/12), head terms, and game cross-links."""
        new_guide_pairs = [
            (
                "this_and_that",
                "guides/this-and-that-strategy/index.html",
                "es/guias/estrategia-esto-y-aquello/index.html",
                ("football grid", "immaculate grid"),
                ("cuadrícula de fútbol",),
            ),
            (
                "played_with",
                "guides/played-with-strategy/index.html",
                "es/guias/estrategia-jugo-con/index.html",
                ("guess the football player",),
                ("adivina el jugador",),
            ),
            (
                "passport_fc",
                "guides/passport-fc-strategy/index.html",
                "es/guias/estrategia-pasaporte-fc/index.html",
                ("passport fc",),
                ("pasaporte fc",),
            ),
            (
                "anyone_but",
                "guides/anyone-but-strategy/index.html",
                "es/guias/estrategia-cualquiera-menos/index.html",
                ("anyone but",),
                ("cualquiera menos",),
            ),
        ]
        en_guides_idx = (REPO_ROOT / "guides" / "index.html").read_text(encoding="utf-8")
        es_guides_idx = (REPO_ROOT / "es" / "guias" / "index.html").read_text(encoding="utf-8")

        for gid, en_rel, es_rel, en_terms, es_terms in new_guide_pairs:
            en_slug = "/" + en_rel.replace("index.html", "")
            es_slug = "/" + es_rel.replace("index.html", "")
            en_html = (REPO_ROOT / en_rel).read_text(encoding="utf-8")
            es_html = (REPO_ROOT / es_rel).read_text(encoding="utf-8")

            for term in en_terms:
                self.assertIn(term, en_html.lower(), f"{en_rel} missing head term: {term}")
            for term in es_terms:
                self.assertIn(term, es_html.lower(), f"{es_rel} missing head term: {term}")

            self.assertIn(en_slug, en_guides_idx, f"/guides/ missing link to {en_slug}")
            self.assertIn(es_slug, es_guides_idx, f"/es/guias/ missing link to {es_slug}")

            # Mode pages must cross-link to their respective strategy guide below the fold
            en_game_html = (REPO_ROOT / "games" / f"{gid}.html").read_text(encoding="utf-8")
            es_game_html = (REPO_ROOT / "es" / "games" / f"{gid}.html").read_text(encoding="utf-8")
            self.assertIn(
                en_slug, en_game_html, f"games/{gid}.html missing strategy link {en_slug}"
            )
            self.assertIn(
                es_slug, es_game_html, f"es/games/{gid}.html missing strategy link {es_slug}"
            )

        # Head-term alignment on this_and_that, played_with, and player_chain game pages
        self.assertIn(
            "football grid",
            (REPO_ROOT / "games" / "this_and_that.html").read_text(encoding="utf-8").lower(),
        )
        self.assertIn(
            "cuadrícula de fútbol",
            (REPO_ROOT / "es" / "games" / "this_and_that.html").read_text(encoding="utf-8").lower(),
        )
        for gid in ("played_with", "player_chain"):
            self.assertIn(
                "guess the football player",
                (REPO_ROOT / "games" / f"{gid}.html").read_text(encoding="utf-8").lower(),
            )
            self.assertIn(
                "adivina el jugador",
                (REPO_ROOT / "es" / "games" / f"{gid}.html").read_text(encoding="utf-8").lower(),
            )

    def test_competitor_matrix_today_answers_policy_and_llms_sitemap_parity(self):
        """Verify 5 named competitors on EN/ES alternatives guides, spoiler-safe today-answers block, and dynamic llms-full.txt count."""
        competitors = (
            "playfootball.games",
            "futbol-11.com",
            "unicornergame.lol",
            "dailyfootballgames.com",
            "topbins.games",
        )
        for rel_path in (
            "guides/daily-football-trivia-alternatives/index.html",
            "es/guias/alternativas-trivia-futbol-diaria/index.html",
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn('id="competitor-comparison-matrix-heading"', html)
            for domain in competitors:
                self.assertIn(domain, html, f"{rel_path} missing competitor {domain}")

        en_ans = (REPO_ROOT / "answers" / "index.html").read_text(encoding="utf-8")
        es_ans = (REPO_ROOT / "es" / "respuestas" / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="today-answers-policy"', en_ans)
        self.assertIn("daily answers today", en_ans.lower())
        self.assertIn('id="today-answers-policy"', es_ans)
        self.assertIn("respuestas de hoy", es_ans.lower())

        from scripts import build_geo_surfaces

        sitemap_count = len(build_geo_surfaces.read_sitemap_urls(str(REPO_ROOT)))
        llms_full = (REPO_ROOT / "llms-full.txt").read_text(encoding="utf-8")
        self.assertIn(
            f"{sitemap_count} canonical EN/ES URLs",
            llms_full,
            "llms-full.txt sitemap URL count must match live sitemap.xml count",
        )

    def test_static_league_pages_head_prefetch_and_stripped_daily_data(self):
        """All 166 static league pages emit a <900 B head prefetcher with c0.json hash and strip daily puzzle payloads."""
        from scripts import build_league_mode_pages

        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 109)
        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            league_slug = entry["league_slug"]
            game_id = entry["game_id"]
            manifest_path = (
                REPO_ROOT / "games" / "league-packs" / league_slug / game_id / "index.json"
            )
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            chunks = manifest.get("chunks") or []
            expected_c0_hash = str((chunks[0] if chunks else "") or manifest.get("version") or "")
            self.assertTrue(expected_c0_hash, f"Missing c0 hash for {league_slug}/{game_id}")

            for lang, rel_path, expected_prefix in (
                ("en", entry["en_path"], "../../../"),
                ("es", entry["es_path"], "../../../../"),
            ):
                page_file = REPO_ROOT / rel_path.lstrip("/") / "index.html"
                html = page_file.read_text(encoding="utf-8")

                prefetch_match = re.search(
                    r"<script\b[^>]*\bdata-footy-route-prefetch\b[^>]*>(.*?)</script>",
                    html,
                    flags=re.IGNORECASE | re.DOTALL,
                )
                self.assertIsNotNone(
                    prefetch_match, f"{rel_path} missing <script data-footy-route-prefetch>"
                )
                prefetch_body = prefetch_match.group(1)
                self.assertLess(
                    len(prefetch_body.encode("utf-8")),
                    900,
                    f"{rel_path} static prefetcher exceeds 900 bytes ({len(prefetch_body.encode('utf-8'))} B)",
                )
                self.assertIn(f"{expected_prefix}games/league-packs", prefetch_body)
                self.assertIn(f"/{league_slug}/{game_id}", prefetch_body)
                self.assertIn(f"/c0.json?v={expected_c0_hash}", prefetch_body)

                css_v_match = re.search(
                    r'footy-ui\.min\.css\?v=([^"\'&\s]+)',
                    html,
                    flags=re.IGNORECASE,
                )
                if css_v_match:
                    self.assertIn(f"/index.json?v={css_v_match.group(1)}", prefetch_body)

                daily_match = re.search(
                    r'<script\s+id=["\']daily-game-data["\'][^>]*>(.*?)</script>',
                    html,
                    flags=re.IGNORECASE | re.DOTALL,
                )
                self.assertIsNotNone(
                    daily_match, f"{rel_path} missing <script id='daily-game-data'>"
                )
                daily_body = daily_match.group(1)
                for forbidden in (
                    "DAILY_CLUBCONNECT_GAME",
                    "DAILY_SCORERS_GAME",
                    "DAILY_LINEMUP_GAME",
                    "DAILY_TRANSFER_GAME",
                    "ANSWER_CLUBS",
                    "PUZZLE_ID",
                ):
                    self.assertNotIn(
                        forbidden,
                        daily_body,
                        f"{rel_path} ({lang}) still embeds {forbidden} in #daily-game-data",
                    )
                for required in (
                    "const GAME_NOTE",
                    "const PUZZLE_NUMBER",
                    "const IS_BACK_IN_TIME",
                    "const MAX_BACK_DAYS",
                    "const DAY_OFFSET",
                ):
                    self.assertIn(
                        required,
                        daily_body,
                        f"{rel_path} ({lang}) missing {required} in #daily-game-data stub",
                    )

    def test_pt_br_core_hubs_latam_depth_and_guides_expansion(self):
        """Verify LatAm hubs (EN/ES/PT), PT-BR international league hubs, PT-BR cornerstone guides, and pt/index.html."""
        import html as html_lib

        def _audit_page(rel_path: str):
            raw = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            articles = re.findall(r"<article\b[^>]*>(.*?)</article>", raw, flags=re.DOTALL)
            article_text = re.sub(r"<[^>]+>", " ", " ".join(articles))
            article_words = len(re.findall(r"\S+", article_text))
            ld_blocks = re.findall(
                r'<script type="application/ld\+json">(.*?)</script>', raw, flags=re.DOTALL
            )
            faq_questions = []
            quiz_count = 0
            itemlist_name = ""
            breadcrumb_items = []
            for block in ld_blocks:
                data = json.loads(block)
                nodes = data.get("@graph", [data]) if isinstance(data, dict) else data
                for node in nodes:
                    if not isinstance(node, dict):
                        continue
                    ntype = node.get("@type")
                    if ntype == "FAQPage":
                        faq_questions = [q.get("name", "") for q in node.get("mainEntity", [])]
                    elif ntype == "Quiz":
                        quiz_count = len(node.get("hasPart", []))
                    elif ntype == "ItemList":
                        itemlist_name = str(node.get("name", ""))
                    elif ntype == "BreadcrumbList":
                        breadcrumb_items = node.get("itemListElement", [])
            summaries = [
                html_lib.unescape(re.sub(r"<[^>]+>", "", s)).strip()
                for s in re.findall(r"<summary[^>]*>(.*?)</summary>", raw, flags=re.DOTALL)
            ]
            matched_faqs = sum(1 for q in faq_questions if any(q in s for s in summaries))
            return {
                "raw": raw,
                "article_words": article_words,
                "faq_count": len(faq_questions),
                "matched_faqs": matched_faqs,
                "quiz_count": quiz_count,
                "itemlist_name": itemlist_name,
                "breadcrumb_items": breadcrumb_items,
            }

        # 1. LatAm hubs across EN/ES/PT: >=600 words, 5 FAQs, 15-Q Quiz, localized ItemList.name, level-2 breadcrumb
        latam_cases = [
            ("leagues/brasileirao/index.html", "en", "/leagues/"),
            ("es/ligas/brasileirao/index.html", "es", "/es/ligas/"),
            ("pt/ligas/brasileirao/index.html", "pt", "/pt/ligas/"),
            ("leagues/copa-libertadores/index.html", "en", "/leagues/"),
            ("es/ligas/copa-libertadores/index.html", "es", "/es/ligas/"),
            ("pt/ligas/copa-libertadores/index.html", "pt", "/pt/ligas/"),
        ]
        for rel_path, lang, expected_crumb in latam_cases:
            info = _audit_page(rel_path)
            self.assertGreaterEqual(
                info["article_words"],
                600,
                f"{rel_path} article word count below 600 ({info['article_words']})",
            )
            self.assertEqual(info["faq_count"], 5, f"{rel_path} must emit 5 FAQPage entries")
            self.assertEqual(
                info["matched_faqs"], 5, f"{rel_path} FAQs must match visible <summary>"
            )
            self.assertEqual(
                info["quiz_count"], 15, f"{rel_path} must emit 15-question Quiz schema"
            )
            self.assertIn(
                "games/league-quiz.js", info["raw"], f"{rel_path} missing games/league-quiz.js"
            )
            self.assertNotIn(
                "league-quiz.min.js",
                info["raw"],
                f"{rel_path} references missing league-quiz.min.js",
            )
            if lang in ("es", "pt"):
                self.assertNotIn(
                    "Trivia Games",
                    info["itemlist_name"],
                    f"{rel_path} ItemList.name leaked English 'Trivia Games': {info['itemlist_name']}",
                )
            crumb_urls = [str(item.get("item", "")) for item in info["breadcrumb_items"]]
            self.assertTrue(
                any(u.endswith(expected_crumb) for u in crumb_urls),
                f"{rel_path} BreadcrumbList missing level-2 {expected_crumb}: {crumb_urls}",
            )

        # 2. PT-BR international league hubs: >=600 words, 5 FAQs, 15-Q Quiz
        for slug in ("copa-do-mundo", "champions-league", "premier-league", "la-liga"):
            rel_path = f"pt/ligas/{slug}/index.html"
            info = _audit_page(rel_path)
            self.assertGreaterEqual(
                info["article_words"],
                600,
                f"{rel_path} article word count below 600 ({info['article_words']})",
            )
            self.assertEqual(info["faq_count"], 5, f"{rel_path} must emit 5 FAQPage entries")
            self.assertEqual(
                info["matched_faqs"], 5, f"{rel_path} FAQs must match visible <summary>"
            )
            self.assertEqual(
                info["quiz_count"], 15, f"{rel_path} must emit 15-question Quiz schema"
            )

        # 3. Cornerstone PT-BR guides: >=600 words, 5 FAQs, links to all 12 /pt/games/*.html modes
        from scripts.i18n_pt import PT_PILOT_GAME_IDS

        for slug in (
            "como-jogar",
            "jogos-wordle-futebol",
            "alternativas-trivia-futebol-diaria",
        ):
            rel_path = f"pt/guias/{slug}/index.html"
            info = _audit_page(rel_path)
            self.assertGreaterEqual(
                info["article_words"],
                600,
                f"{rel_path} article word count below 600 ({info['article_words']})",
            )
            self.assertEqual(info["faq_count"], 5, f"{rel_path} must emit 5 FAQPage entries")
            self.assertEqual(
                info["matched_faqs"], 5, f"{rel_path} FAQs must match visible <summary>"
            )
            for gid in PT_PILOT_GAME_IDS:
                self.assertIn(
                    f"/pt/games/{gid}.html",
                    info["raw"],
                    f"{rel_path} missing direct link to /pt/games/{gid}.html",
                )

        # 4. pt/index.html internal links and natural Portuguese "wordle de futebol" copy
        pt_home = (REPO_ROOT / "pt" / "index.html").read_text(encoding="utf-8")
        for req_href in (
            "/pt/ligas/",
            "/pt/clubes/",
            "/pt/selecoes/",
            "/pt/guias/",
            "/pt/ligas/brasileirao/",
            "/pt/ligas/copa-libertadores/",
            "/pt/ligas/copa-do-mundo/",
            "/pt/ligas/champions-league/",
            "/pt/ligas/premier-league/",
            "/pt/ligas/la-liga/",
            "/pt/ligas/serie-a/",
            "/pt/ligas/bundesliga/",
            "/pt/ligas/ligue-1/",
            "/pt/ligas/europa-league/",
        ):
            self.assertIn(
                f'href="{req_href}"', pt_home, f"pt/index.html missing link to {req_href}"
            )
        self.assertIn(
            "wordle de futebol",
            pt_home.lower(),
            "pt/index.html missing natural Portuguese 'wordle de futebol' copy",
        )

    def test_leagues_index_has_unique_accessible_link_names_and_semantic_lists(self):
        """WCAG 2.2 SC 2.4.4 / 2.5.3 / 1.3.1: /leagues/ and /es/ligas/ must wrap
        league mode grids in semantic <ul role="list"> with <li> items and emit unique
        localized aria-labels starting with the visible mode name."""
        from collections import defaultdict

        class _LinkAuditor(HTMLParser):
            def __init__(self):
                super().__init__()
                self.in_a = False
                self.hidden_depth = 0
                self.href = ""
                self.aria = None
                self.text = []
                self.links = []

            def handle_starttag(self, tag, attrs):
                d = dict(attrs)
                if tag == "a":
                    self.in_a = True
                    self.hidden_depth = 0
                    self.href = d.get("href", "")
                    self.aria = d.get("aria-label")
                    self.text = []
                elif self.in_a and (self.hidden_depth > 0 or d.get("aria-hidden") == "true"):
                    self.hidden_depth += 1

            def handle_data(self, data):
                if self.in_a and self.hidden_depth == 0:
                    self.text.append(data)

            def handle_endtag(self, tag):
                if tag == "a" and self.in_a:
                    vis = " ".join("".join(self.text).split())
                    acc = self.aria if self.aria is not None else vis
                    self.links.append((acc, self.href, vis, self.aria))
                    self.in_a = False
                elif self.in_a and self.hidden_depth > 0:
                    self.hidden_depth -= 1

        for rel_path, expected_sample in (
            ("leagues/index.html", 'aria-label="Top Transfers, Premier League"'),
            ("es/ligas/index.html", 'aria-label="Top Fichajes, Premier League"'),
        ):
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn(
                '<ul role="list" class="grid grid-cols-1 gap-2 list-none p-0 m-0">',
                html,
                f"{rel_path} missing semantic <ul role='list'> for league mode grid",
            )
            self.assertNotIn(
                '<div class="grid grid-cols-1 gap-2">',
                html,
                f"{rel_path} still uses <div class='grid grid-cols-1 gap-2'> for league mode grid",
            )
            self.assertIn(
                expected_sample,
                html,
                f"{rel_path} missing expected localized league mode aria-label {expected_sample}",
            )

            aud = _LinkAuditor()
            aud.feed(html)
            by_name = defaultdict(set)
            disambiguated_count = 0
            for acc, href, vis, aria in aud.links:
                by_name[acc].add(href)
                if aria is not None and vis:
                    self.assertTrue(
                        aria.startswith(vis),
                        f"{rel_path}: aria-label {aria!r} must start with visible text {vis!r}",
                    )
                    if ", " in aria:
                        disambiguated_count += 1

            dups = {k: sorted(v) for k, v in by_name.items() if len(v) > 1}
            self.assertEqual(dups, {}, f"{rel_path} has duplicate accessible link names: {dups}")
            self.assertGreaterEqual(
                disambiguated_count,
                80,
                f"{rel_path} expected >= 80 disambiguated league mode links, got {disambiguated_count}",
            )


if __name__ == "__main__":
    unittest.main()
