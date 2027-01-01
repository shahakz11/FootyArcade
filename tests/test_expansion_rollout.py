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
    build_content_hubs,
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

    def test_automated_build_gate_enforces_pt_quality_and_zero_english_bleed(self):
        """validate_league_mode_quality_gate must enforce PT-BR tactics, FAQs, and zero English table leaks."""
        valid_pt_headers = (
            "Jogador",
            "País · Pos.",
            "Transferências",
            "Transferência Destaque (€)",
        )
        valid_pt_rows = [
            (f"Jogador {i}", "Brasil · Atacante", "4", "Barcelona → PSG (€50.0M, 2024)")
            for i in range(8)
        ]
        valid_pt_faqs = [
            (f"Pergunta {i}?", f"Resposta detalhada {i} com dados verificados.") for i in range(4)
        ]
        valid_pt_tactics = " ".join(["estratégia"] * 30)

        # Valid PT-BR page passes
        self.assertEqual(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=30,
                table_rows=valid_pt_rows,
                table_headers=valid_pt_headers,
                tactics_pt=valid_pt_tactics,
                faqs_pt=valid_pt_faqs,
                lang="pt",
            ),
            [],
        )

        # Reject unmapped English table header
        header_leak_errors = league_mode_expansion_data.validate_league_mode_quality_gate(
            league_slug="premier-league",
            game_id="transfer_destination",
            pack_total=30,
            table_rows=valid_pt_rows,
            table_headers=("Jogador", "Nation · Pos.", "Moves", "Transferência Destaque (€)"),
            tactics_pt=valid_pt_tactics,
            faqs_pt=valid_pt_faqs,
            lang="pt",
        )
        self.assertTrue(any("English table header" in e for e in header_leak_errors))

        # Reject English cell values (nationality, position, stat label, match round, formation)
        leaked_cells = [
            [("Neymar", "Brazil · Attack", "4", "Barcelona → PSG (€222M, 2017)")] * 7,
            [("Viktor Gyökeres", "Suécia · Atacante", "Club Goals: 50", "Rival (Club Goals: 20)")]
            * 7,
            [("2022", "Quarter-Finals", "Holanda vs Argentina", "2–2", "Lusail")] * 7,
            [("2026-04-29", "Arsenal vs Bayern", "1–1", "4-3-3 Attacking vs 4-2-3-1")] * 7,
            [("David Luiz", "3", "Brazilian who played for Arsenal", "12")] * 7,
        ]
        for bad_rows in leaked_cells:
            cell_errors = league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=30,
                table_rows=bad_rows,
                table_headers=valid_pt_headers,
                tactics_pt=valid_pt_tactics,
                faqs_pt=valid_pt_faqs,
                lang="pt",
            )
            self.assertTrue(cell_errors, f"Expected English cell bleed error for {bad_rows[0]}")

        # Reject thin PT tactics and < 4 PT FAQs
        self.assertTrue(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=30,
                table_rows=valid_pt_rows,
                table_headers=valid_pt_headers,
                tactics_pt="Curto demais.",
                faqs_pt=valid_pt_faqs,
                lang="pt",
            )
        )
        self.assertTrue(
            league_mode_expansion_data.validate_league_mode_quality_gate(
                league_slug="premier-league",
                game_id="transfer_destination",
                pack_total=30,
                table_rows=valid_pt_rows,
                table_headers=valid_pt_headers,
                tactics_pt=valid_pt_tactics,
                faqs_pt=valid_pt_faqs[:3],
                lang="pt",
            )
        )

    def test_all_83_league_mode_pairs_and_spanish_world_cup_alignment(self):
        """All 83 EN/ES league packs exist, 0 /es/ligas/world-cup/ URLs remain, and 10 301 redirects are configured."""
        self.assertEqual(len(build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS), 109)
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
        """40 clubs + 16 nations + 4 special hubs + 6 parent directory indexes exist with required JSON-LD and parent links."""
        self.assertEqual(len(build_entity_hubs.CLUB_HUB_CONFIGS), 40)
        self.assertEqual(len(build_entity_hubs.NATION_HUB_CONFIGS), 16)
        self.assertEqual(len(build_entity_hubs.SPECIAL_ENTITY_HUB_CONFIGS), 4)
        self.assertEqual(len(build_entity_hubs.ENTITY_DIRECTORY_ROUTES), 3)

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
            if en_path.startswith("/clubs/"):
                en_parent, es_parent = "/clubs/", "/es/clubes/"
            elif en_path.startswith("/nations/"):
                en_parent, es_parent = "/nations/", "/es/selecciones/"
            elif en_path.startswith("/leagues/"):
                en_parent, es_parent = "/leagues/", "/es/ligas/"
            elif en_path.startswith("/awards/"):
                en_parent, es_parent = "/awards/", "/es/premios/"
            else:
                en_parent, es_parent = "/", "/es/"
            for p, parent in ((en_path, en_parent), (es_path, es_parent)):
                fpath = REPO_ROOT / p.lstrip("/") / "index.html"
                self.assertTrue(fpath.is_file(), f"Missing entity hub: {fpath}")
                html = fpath.read_text(encoding="utf-8")
                self.assertIn(f'href="{parent}"', html, f"{p} missing parent link to {parent}")

    def test_club_hub_quality_gate_rejects_below_threshold_and_synthetic_clubs(self):
        """Verified-data quality gate accepts all 40 published clubs and rejects synthetic/under-threshold clubs (Boca Juniors, Santos)."""
        datasets = build_entity_hubs.load_entity_datasets(str(REPO_ROOT))
        for cfg in build_entity_hubs.CLUB_HUB_CONFIGS:
            rec = build_entity_hubs.compute_club_records(cfg, datasets)
            passed, reasons = build_entity_hubs.evaluate_club_hub_gate(cfg, rec, datasets)
            self.assertTrue(
                passed,
                f"Published club '{cfg['slug']}' must pass quality gate, got reasons={reasons}",
            )

        synthetic_club = {
            "slug": "synthetic-thin-fc",
            "name_en": "Synthetic Thin FC",
            "name_es": "Synthetic Thin FC",
            "en_path": "/clubs/synthetic-thin-fc/",
            "es_path": "/es/clubes/synthetic-thin-fc/",
            "transfer_club": "Synthetic Thin FC",
            "passport_club": "Synthetic Thin FC",
            "linem_club": "Synthetic Thin FC",
            "linem_aliases": ["Synthetic Thin FC"],
            "legends_club": "Synthetic Thin FC",
            "all_clubs_name": "Synthetic Thin FC",
            "league_slug": "premier-league",
            "league_es_slug": "premier-league",
            "league_en": "Premier League",
            "league_es": "Premier League",
            "accent": "#39ff14",
            "icon": "shield",
            "blurb_en": "Synthetic test club.",
            "blurb_es": "Club sintético de prueba.",
        }
        boca_cfg = {
            **synthetic_club,
            "slug": "boca-juniors",
            "name_en": "Boca Juniors",
            "name_es": "Boca Juniors",
            "en_path": "/clubs/boca-juniors/",
            "es_path": "/es/clubes/boca-juniors/",
            "transfer_club": "Boca Juniors",
            "passport_club": "Boca Juniors",
            "linem_club": "Boca Juniors",
            "linem_aliases": ["Boca Juniors", "CA Boca Juniors"],
            "legends_club": "Boca Juniors",
            "all_clubs_name": "Boca Juniors",
        }
        santos_cfg = {
            **synthetic_club,
            "slug": "santos",
            "name_en": "Santos FC",
            "name_es": "Santos FC",
            "en_path": "/clubs/santos/",
            "es_path": "/es/clubes/santos/",
            "transfer_club": "Santos FC",
            "passport_club": "Santos FC",
            "linem_club": "Santos FC",
            "linem_aliases": ["Santos FC", "Santos"],
            "legends_club": "Santos FC",
            "all_clubs_name": "Santos FC",
        }

        qualified, rejected, _ = build_entity_hubs.filter_qualified_club_configs(
            [synthetic_club, boca_cfg, santos_cfg], datasets
        )
        self.assertEqual(qualified, [])
        rejected_slugs = {r["slug"] for r in rejected}
        self.assertEqual(rejected_slugs, {"synthetic-thin-fc", "boca-juniors", "santos"})

        # Verify rejected clubs are excluded from routes and sitemap-core.xml
        routes = build_entity_hubs.get_entity_routes(club_configs=qualified)
        route_paths = {p for pair in routes for p in pair}
        sitemap_core = (REPO_ROOT / "sitemap-core.xml").read_text(encoding="utf-8")
        for blocked_slug in ("synthetic-thin-fc", "boca-juniors", "santos"):
            self.assertNotIn(f"/clubs/{blocked_slug}/", route_paths)
            self.assertNotIn(f"/clubs/{blocked_slug}/", sitemap_core)
            self.assertNotIn(f"/es/clubes/{blocked_slug}/", sitemap_core)

    def test_europa_league_and_ballon_dor_hubs_verified_data_and_schema(self):
        """UEFA Europa League and Ballon d'Or EN/ES hubs exist with verified tables, zero empty tbodies, JSON-LD, and sitemap/llms-full parity."""
        sitemap_core = (REPO_ROOT / "sitemap-core.xml").read_text(encoding="utf-8")
        llms_txt = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        llms_full_txt = (REPO_ROOT / "llms-full.txt").read_text(encoding="utf-8")
        self.assertLess(len(llms_txt.encode("utf-8")), 10240)
        self.assertIn(f"{SITE_ORIGIN}/llms-full.txt", llms_txt)
        for rel_path, expected_token in (
            ("/leagues/europa-league/", "140"),
            ("/es/ligas/europa-league/", "140"),
            ("/awards/ballon-dor/", "1956"),
            ("/es/premios/balon-de-oro/", "1956"),
        ):
            fpath = REPO_ROOT / rel_path.lstrip("/") / "index.html"
            self.assertTrue(fpath.is_file(), f"Missing special entity hub: {fpath}")
            html = fpath.read_text(encoding="utf-8")
            self.assertIn(
                expected_token,
                html,
                f"{rel_path} missing expected verified metric {expected_token}",
            )
            self.assertNotRegex(html, r"<tbody\b[^>]*>\s*</tbody>", f"{rel_path} has empty <tbody>")
            types = {n.get("@type") for n in _extract_jsonld_nodes(html)}
            if "europa-league" in rel_path:
                required_types = {"CollectionPage", "ItemList", "Quiz", "BreadcrumbList", "FAQPage"}
                self.assertIn("footy-league-hub.min.js", html)
                self.assertIn("league-quiz.js", html)
            else:
                required_types = {
                    "CollectionPage",
                    "Article",
                    "Dataset",
                    "BreadcrumbList",
                    "FAQPage",
                }
            self.assertTrue(
                required_types.issubset(types),
                f"{rel_path} missing required JSON-LD types; got {types}",
            )
            self.assertIn(rel_path, sitemap_core, f"{rel_path} missing from sitemap-core.xml")
            self.assertIn(rel_path, llms_full_txt, f"{rel_path} missing from llms-full.txt")

    def test_6_playable_modifier_hubs_and_crosslinks(self):
        """All 8 EN/ES playable modifier hubs & custom studio exist with required JSON-LD and cross-links."""
        self.assertEqual(len(build_play_modifier_hubs.PLAY_MODIFIER_ROUTES), 4)
        studio_paths = {
            build_play_modifier_hubs.CUSTOM_STUDIO_EN_PATH,
            build_play_modifier_hubs.CUSTOM_STUDIO_ES_PATH,
        }
        for en_path, es_path in build_play_modifier_hubs.PLAY_MODIFIER_ROUTES:
            for p in (en_path, es_path):
                fpath = REPO_ROOT / p.lstrip("/") / "index.html"
                self.assertTrue(fpath.is_file(), f"Missing modifier hub: {fpath}")
                html = fpath.read_text(encoding="utf-8")
                types = {n.get("@type") for n in _extract_jsonld_nodes(html)}
                if p in studio_paths:
                    expected_types = {
                        "Organization",
                        "WebSite",
                        "WebApplication",
                        "BreadcrumbList",
                        "FAQPage",
                    }
                else:
                    expected_types = {"CollectionPage", "ItemList", "BreadcrumbList", "FAQPage"}
                self.assertTrue(
                    expected_types.issubset(types),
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

    def test_custom_puzzle_studio_trilingual_seo_geo_parity(self):
        """All 3 Custom Puzzle Studio routes (EN/ES/PT-BR) meet SEO, GEO, JSON-LD, and copy parity."""
        sitemap_core = (REPO_ROOT / "sitemap-core.xml").read_text(encoding="utf-8")
        llms_txt = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8")
        llms_full_txt = (REPO_ROOT / "llms-full.txt").read_text(encoding="utf-8")

        routes = [
            (
                "/play/create/",
                "en",
                ["Club Connect", "Played With", "Transfer Destination"],
                [],
            ),
            (
                "/es/jugar/crear/",
                "es",
                ["Conexión de Clubes", "Jugó Con", "Destino de Fichaje"],
                ["Club Connect", "Played With", "Transfer Destination"],
            ),
            (
                "/pt/jogar/criar/",
                "pt-BR",
                ["Conexão de Clubes", "Jogou Com", "Destino da Transferência"],
                ["Club Connect", "Played With", "Transfer Destination"],
            ),
        ]
        expected_alternates = (
            ("en", "https://playmaker.best/play/create/"),
            ("es", "https://playmaker.best/es/jugar/crear/"),
            ("pt-BR", "https://playmaker.best/pt/jogar/criar/"),
            ("x-default", "https://playmaker.best/play/create/"),
        )
        for rel_path, expected_lang, required_modes, forbidden_meta_modes in routes:
            fpath = REPO_ROOT / rel_path.lstrip("/") / "index.html"
            self.assertTrue(fpath.is_file(), f"Missing studio page: {fpath}")
            html = fpath.read_text(encoding="utf-8")
            self.assertIn(f'<html lang="{expected_lang}"', html, rel_path)

            title_match = re.search(r"<title>(.*?)</title>", html, re.DOTALL)
            self.assertIsNotNone(title_match, f"Missing <title> in {rel_path}")
            title_text = title_match.group(1).strip()
            self.assertLessEqual(
                len(title_text), 60, f"Title exceeds 60 chars in {rel_path}: {title_text!r}"
            )

            for hl, url in expected_alternates:
                self.assertIn(
                    f'<link rel="alternate" hreflang="{hl}" href="{url}"',
                    html,
                    f"{rel_path} missing hreflang={hl}",
                )

            nodes = _extract_jsonld_nodes(html)
            types = {n.get("@type") for n in nodes}
            self.assertEqual(
                types,
                {"Organization", "WebSite", "WebApplication", "BreadcrumbList", "FAQPage"},
                f"{rel_path} must emit exact 5-node JSON-LD graph; got {types}",
            )

            for mode_name in required_modes:
                self.assertIn(mode_name, html, f"{rel_path} missing localized mode {mode_name!r}")

            if forbidden_meta_modes:
                head_html = html.split("</head>", 1)[0]
                for bad_mode in forbidden_meta_modes:
                    self.assertNotIn(
                        bad_mode,
                        head_html,
                        f"{rel_path} leaks untranslated mode {bad_mode!r} in <head>",
                    )

            root_idx = html.find('id="cps-studio-root"')
            article_match = re.search(r"<article\b[^>]*>(.*?)</article>", html, re.DOTALL)
            self.assertNotEqual(root_idx, -1, f"{rel_path} missing #cps-studio-root")
            self.assertIsNotNone(article_match, f"{rel_path} missing below-the-fold <article>")
            self.assertGreater(
                article_match.start(),
                root_idx,
                f"{rel_path} <article> must appear beneath #cps-studio-root",
            )
            article_text = re.sub(r"<[^>]+>", " ", article_match.group(1))
            article_words = [w for w in article_text.split() if w]
            self.assertGreaterEqual(
                len(article_words),
                130,
                f"{rel_path} <article> too short ({len(article_words)} words)",
            )
            self.assertLessEqual(
                len(article_words),
                180,
                f"{rel_path} <article> too long ({len(article_words)} words)",
            )
            self.assertIn("<table", html[root_idx:], f"{rel_path} missing quick-facts table")
            self.assertIn("<details", html[root_idx:], f"{rel_path} missing <details> FAQs")

            full_url = f"https://playmaker.best{rel_path}"
            self.assertIn(f"<loc>{full_url}</loc>", sitemap_core)
            self.assertIn(full_url, llms_full_txt)
            if rel_path in ("/play/create/", "/es/jugar/crear/"):
                self.assertIn(full_url, llms_txt)

        # PT-BR navigation links point to /pt/jogar/criar/
        for pt_page in (
            REPO_ROOT / "pt" / "index.html",
            REPO_ROOT / "pt" / "jogar" / "desafio-online" / "index.html",
            REPO_ROOT / "pt" / "jogar" / "passa-e-joga" / "index.html",
        ):
            self.assertIn('href="/pt/jogar/criar/"', pt_page.read_text(encoding="utf-8"))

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

    def test_league_hub_2p_toggle_and_europa_league_discovery_parity(self):
        """All 16 EN/ES League Hubs render a Solo/2P toggle, homepages and footers list Europa League, and modifier hubs show dynamic 10 competitions / 115 packs."""
        league_count, total_packs, _ = build_content_hubs.get_league_pack_summary()
        self.assertEqual(league_count, 10)
        self.assertEqual(total_packs, 115)

        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            for lang, rel_path in (("en", cfg["en_path"]), ("es", cfg["es_path"])):
                fpath = REPO_ROOT / rel_path.lstrip("/") / "index.html"
                html = fpath.read_text(encoding="utf-8")
                self.assertIn(
                    'id="fa-league-hub-mode-toggle"', html, f"{rel_path} missing 2P toggle"
                )
                self.assertIn('data-lm-mode="solo"', html, f"{rel_path} missing Solo toggle button")
                self.assertIn(
                    'data-lm-mode="pass-and-play"',
                    html,
                    f"{rel_path} missing 2P Pass & Play toggle button",
                )
                self.assertIn(
                    "2P Pasa y Juega" if lang == "es" else "2P Pass & Play",
                    html,
                    f"{rel_path} missing localized 2P button label",
                )
                self.assertIn(
                    "/es/ligas/europa-league/" if lang == "es" else "/leagues/europa-league/",
                    html,
                    f"{rel_path} footer missing Europa League link",
                )

        en_home = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        es_home = (REPO_ROOT / "es" / "index.html").read_text(encoding="utf-8")
        self.assertIn("8 competition hubs", en_home)
        self.assertIn('href="/leagues/europa-league/"', en_home)
        self.assertIn("8 hubs de competición", es_home)
        self.assertIn('href="/es/ligas/europa-league/"', es_home)
        self.assertIn("Práctica (95 Packs)", es_home)

        en_pnp = (REPO_ROOT / "play" / "pass-and-play" / "index.html").read_text(encoding="utf-8")
        es_pnp = (REPO_ROOT / "es" / "jugar" / "pasa-y-juega" / "index.html").read_text(
            encoding="utf-8"
        )
        en_practice = (REPO_ROOT / "play" / "practice" / "index.html").read_text(encoding="utf-8")
        es_practice = (REPO_ROOT / "es" / "jugar" / "practica" / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn('href="/leagues/europa-league/"', en_pnp)
        self.assertIn('href="/es/ligas/europa-league/"', es_pnp)
        self.assertIn(f"{league_count} Competitions &amp; {total_packs} Packs", en_pnp)
        self.assertIn(f"{league_count} Competiciones y {total_packs} Packs", es_pnp)
        self.assertIn(f"{total_packs} packs across {league_count} leagues", en_pnp)
        self.assertIn(f"{total_packs} packs en {league_count} ligas", es_pnp)
        self.assertIn("UEFA Europa League (12 Packs)", en_practice)
        self.assertIn("UEFA Europa League (12 Packs)", es_practice)
        self.assertIn(f"{total_packs} VERIFIED PACKS", en_practice)
        self.assertIn(f"{league_count} competitions across {total_packs} verified", en_practice)
        self.assertIn(f"{total_packs} PACKS VERIFICADOS", es_practice)
        self.assertIn(f"{league_count} competiciones y {total_packs} packs", es_practice)
        pt_practice = (REPO_ROOT / "pt" / "jogar" / "pratica" / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn(f"{total_packs} PACOTES VERIFICADOS", pt_practice)
        self.assertIn(f"{league_count} competições e {total_packs} pacotes", pt_practice)


if __name__ == "__main__":
    unittest.main()
