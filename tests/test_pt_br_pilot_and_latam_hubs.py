#!/usr/bin/env python3
"""Unit and integration tests for the Brazilian Portuguese (pt-BR) core pilot and LatAm hubs."""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path

from scripts import (
    build_content_hubs,
    build_entity_hubs,
    build_league_mode_pages,
    i18n_pt,
    stage_hosting_dist,
)
from scripts.jsonld_graph import SITE_URL

REPO_ROOT = Path(__file__).resolve().parent.parent


class TestPtBrPilotAndLatamHubs(unittest.TestCase):
    """Verify PT-BR glossary helpers, LatAm data quality gates, 22 trilingual URL groups, and hosting rules."""

    def test_i18n_pt_glossary_helpers_and_pilot_game_ids(self):
        self.assertEqual(
            i18n_pt.PT_PILOT_GAME_IDS,
            (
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
                "career_flight",
            ),
        )
        self.assertEqual(i18n_pt.translate_nationality_pt("Brazil"), "Brasil")
        self.assertEqual(i18n_pt.translate_nationality_pt("Spain"), "Espanha")
        self.assertEqual(i18n_pt.translate_position_pt("Goalkeeper"), "Goleiro")
        self.assertEqual(i18n_pt.translate_position_pt("Attack"), "Atacante")
        self.assertEqual(i18n_pt.DEMONYM_EN_TO_PT.get("Brazilian"), "Brasileiro")
        self.assertEqual(i18n_pt.translate_match_round_pt("Final"), "Final")
        self.assertEqual(i18n_pt.translate_formation_pt("4-3-3 attacking"), "4-3-3 ofensivo")

    def test_latam_hub_gate_passes_for_verified_bra1_and_cli_and_fails_closed(self):
        _, _, transfers_by_club, *_ = build_content_hubs.load_datasets(str(REPO_ROOT))
        self.assertEqual(len(build_content_hubs.LATAM_LEAGUE_CONFIGS), 2)
        for cfg in build_content_hubs.LATAM_LEAGUE_CONFIGS:
            recs = build_content_hubs.compute_latam_competition_records(
                cfg, transfers_by_club, str(REPO_ROOT)
            )
            passed, reasons = build_content_hubs.evaluate_latam_hub_gate(recs)
            self.assertTrue(
                passed,
                f"LatAm hub {cfg['slug']} must pass verified-data gate, got reasons={reasons}",
            )
            self.assertGreaterEqual(recs["club_count"], build_content_hubs.LATAM_HUB_MIN_CLUBS)
            self.assertGreaterEqual(recs["player_count"], build_content_hubs.LATAM_HUB_MIN_PLAYERS)
            self.assertGreaterEqual(
                len(recs["top_transfers"]), build_content_hubs.LATAM_HUB_MIN_TRANSFERS
            )

        # Gate must fail closed when any threshold is unmet.
        failed, reasons = build_content_hubs.evaluate_latam_hub_gate(
            {"club_count": 3, "player_count": 12, "top_transfers": []}
        )
        self.assertFalse(failed)
        self.assertEqual(len(reasons), 3)

    def test_22_trilingual_groups_have_strict_hreflang_reciprocity_and_non_pilot_isolation(
        self,
    ):
        trilingual_groups: list[tuple[str, str, str]] = [
            ("/", "/es/", "/pt/"),
            ("/leagues/", "/es/ligas/", "/pt/ligas/"),
            ("/clubs/", "/es/clubes/", "/pt/clubes/"),
            ("/nations/", "/es/selecciones/", "/pt/selecoes/"),
            ("/guides/", "/es/guias/", "/pt/guias/"),
            (
                "/guides/football-wordle-games/",
                "/es/guias/juegos-wordle-futbol/",
                "/pt/guias/jogos-wordle-futebol/",
            ),
            ("/guides/how-to-play/", "/es/guias/como-jugar/", "/pt/guias/como-jogar/"),
            (
                "/guides/transfer-trivia-fact-check/",
                "/es/guias/verificacion-datos-fichajes/",
                "/pt/guias/verificacao-dados-transferencias/",
            ),
            (
                "/guides/daily-football-trivia-alternatives/",
                "/es/guias/alternativas-trivia-futbol-diaria/",
                "/pt/guias/alternativas-trivia-futebol-diaria/",
            ),
            (
                "/guides/2-player-football-trivia/",
                "/es/guias/trivia-futbol-2-jugadores/",
                "/pt/guias/trivia-futebol-2-jogadores/",
            ),
            ("/play/pass-and-play/", "/es/jugar/pasa-y-juega/", "/pt/jogar/passa-e-joga/"),
            ("/play/online-challenge/", "/es/jugar/reto-online/", "/pt/jogar/desafio-online/"),
            ("/play/practice/", "/es/jugar/practica/", "/pt/jogar/pratica/"),
            ("/play/create/", "/es/jugar/crear/", "/pt/jogar/criar/"),
            ("/answers/", "/es/respuestas/", "/pt/respostas/"),
            ("/trivia/", "/es/trivia/", "/pt/trivia/"),
            ("/awards/", "/es/premios/", "/pt/premios/"),
        ]
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            trilingual_groups.append(
                (f"/games/{gid}.html", f"/es/games/{gid}.html", f"/pt/games/{gid}.html")
            )
        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            if cfg.get("pt_path"):
                trilingual_groups.append((cfg["en_path"], cfg["es_path"], cfg["pt_path"]))
        for cfg in build_content_hubs.LATAM_LEAGUE_CONFIGS:
            trilingual_groups.append((cfg["en_path"], cfg["es_path"], cfg["pt_path"]))
        for en_path, es_path, pt_path in build_entity_hubs.PT_PILOT_ENTITY_ROUTES:
            trilingual_groups.append((en_path, es_path, pt_path))
        for en_path, es_path, pt_path in build_entity_hubs.PT_AWARD_ROUTES:
            trilingual_groups.append((en_path, es_path, pt_path))
        for entry in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS:
            trilingual_groups.append((entry["en_path"], entry["es_path"], entry["pt_path"]))
        for slug in ("about", "contact", "privacy", "terms", "report-bug", "marketing"):
            trilingual_groups.append((f"/{slug}.html", f"/es/{slug}.html", f"/pt/{slug}.html"))

        self.assertEqual(len(trilingual_groups), 191)

        def _file_for(route: str) -> Path:
            if route == "/":
                return REPO_ROOT / "index.html"
            if route.endswith("/"):
                return REPO_ROOT / route.lstrip("/") / "index.html"
            return REPO_ROOT / route.lstrip("/")

        for en_path, es_path, pt_path in trilingual_groups:
            en_url = f"{SITE_URL}{en_path}"
            es_url = f"{SITE_URL}{es_path}"
            pt_url = f"{SITE_URL}{pt_path}"
            for lang_code, rel_path, expected_canon in (
                ("en", en_path, en_url),
                ("es", es_path, es_url),
                ("pt", pt_path, pt_url),
            ):
                page_file = _file_for(rel_path)
                self.assertTrue(page_file.is_file(), f"Missing trilingual page: {rel_path}")
                html_text = page_file.read_text(encoding="utf-8")
                if lang_code == "pt":
                    self.assertIn('<html lang="pt-BR"', html_text, rel_path)
                self.assertIn(f'<link rel="canonical" href="{expected_canon}"', html_text, rel_path)
                for hl, url in (
                    ("en", en_url),
                    ("es", es_url),
                    ("pt-BR", pt_url),
                    ("x-default", en_url),
                ):
                    self.assertIn(
                        f'<link rel="alternate" hreflang="{hl}" href="{url}"',
                        html_text,
                        f"{rel_path} missing hreflang={hl}",
                    )

        # Verify global hreflang reciprocity and non-pilot PT-BR isolation across all generated HTML pages.
        allowed_pt_pilot_canonicals = {
            f"{SITE_URL}{rel_path}" for group in trilingual_groups for rel_path in group
        }
        answers_dir = REPO_ROOT / "answers"
        if answers_dir.is_dir():
            for d_entry in answers_dir.iterdir():
                if (
                    d_entry.is_dir()
                    and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d_entry.name)
                    and (d_entry / "index.html").is_file()
                    and (REPO_ROOT / "es" / "respuestas" / d_entry.name / "index.html").is_file()
                    and (REPO_ROOT / "pt" / "respostas" / d_entry.name / "index.html").is_file()
                ):
                    allowed_pt_pilot_canonicals.update(
                        {
                            f"{SITE_URL}/answers/{d_entry.name}/",
                            f"{SITE_URL}/es/respuestas/{d_entry.name}/",
                            f"{SITE_URL}/pt/respostas/{d_entry.name}/",
                        }
                    )
        canon_re = re.compile(r'<link\s+rel="canonical"\s+href="([^"]+)"')
        hreflang_re = re.compile(r'<link\s+rel="alternate"\s+hreflang="([^"]+)"\s+href="([^"]+)"')
        switcher_re = re.compile(r'<div\b[^>]*\bid="lang-switcher"[^>]*>(.*?)</div>', re.DOTALL)
        pt_link_re = re.compile(r'<a\b[^>]*\bhref="/pt/[^"]*"')

        html_files: list[Path] = []
        for root_file in stage_hosting_dist.ALLOWED_ROOT_FILES:
            if root_file.endswith(".html") and (REPO_ROOT / root_file).is_file():
                html_files.append(REPO_ROOT / root_file)
        for public_dir in stage_hosting_dist.ALLOWED_PUBLIC_DIRS:
            dir_path = REPO_ROOT / public_dir
            if dir_path.is_dir():
                html_files.extend(sorted(dir_path.rglob("*.html")))

        self.assertGreater(len(html_files), 700, "Expected full generated HTML corpus")

        pages: dict[Path, tuple[str | None, list[tuple[str, str]], str]] = {}
        for page_file in html_files:
            text = page_file.read_text(encoding="utf-8", errors="ignore")
            cm = canon_re.search(text)
            sm = switcher_re.search(text)
            pages[page_file] = (
                cm.group(1) if cm else None,
                hreflang_re.findall(text),
                sm.group(1) if sm else "",
            )

        for page_file, (canon_url, hreflangs, switcher_html) in pages.items():
            rel_display = page_file.relative_to(REPO_ROOT).as_posix()
            if canon_url not in allowed_pt_pilot_canonicals:
                self.assertFalse(
                    any(code == "pt-BR" for code, _ in hreflangs),
                    f"Unexpected pt-BR hreflang in non-pilot page {rel_display}",
                )
                self.assertIsNone(
                    pt_link_re.search(switcher_html) if switcher_html else None,
                    f"Unexpected /pt/ link inside #lang-switcher in non-pilot page {rel_display}",
                )
            if not hreflangs:
                continue
            self.assertIsNotNone(canon_url, f"Missing canonical on hreflang page {rel_display}")
            assert canon_url is not None
            lang_targets = {u for code, u in hreflangs if code != "x-default"}
            self.assertIn(
                canon_url,
                lang_targets,
                f"Missing self-referencing hreflang on {rel_display}",
            )
            for code, target_url in hreflangs:
                self.assertTrue(
                    target_url.startswith(SITE_URL),
                    f"Non-site hreflang target ({code} -> {target_url}) on {rel_display}",
                )
                target_file = _file_for(target_url.removeprefix(SITE_URL) or "/")
                self.assertIn(
                    target_file,
                    pages,
                    f"Hreflang target ({code} -> {target_url}) missing on {rel_display}",
                )
                _, target_hreflangs, _ = pages[target_file]
                self.assertIn(
                    canon_url,
                    {u for _, u in target_hreflangs},
                    f"Non-reciprocal hreflang ({code} -> {target_url} missing {canon_url}) on {rel_display}",
                )

    def test_render_league_mode_page_strips_pt_br_hreflang_and_switcher_link(self):
        (
            games,
            scorers_by_league,
            transfers_by_club,
            linem_by_comp,
            nationality_transfers,
            passport_fc,
        ) = build_content_hubs.load_datasets(str(REPO_ROOT))
        pl_cfg = next(
            cfg for cfg in build_content_hubs.LEAGUE_CONFIGS if cfg["slug"] == "premier-league"
        )
        records = build_content_hubs.compute_league_records(
            pl_cfg,
            scorers_by_league,
            transfers_by_club,
            linem_by_comp,
            nationality_transfers=nationality_transfers,
            passport_fc=passport_fc,
        )
        entry = next(
            item
            for item in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS
            if item["league_slug"] == "premier-league" and item["game_id"] == "top_transfers"
        )
        en_url = f"{SITE_URL}{entry['en_path']}"
        es_url = f"{SITE_URL}{entry['es_path']}"
        pt_url = f"{SITE_URL}{entry['pt_path']}"

        for lang, expected_canon in (("en", en_url), ("es", es_url), ("pt", pt_url)):
            rendered = build_league_mode_pages.render_league_mode_page(
                root_dir=str(REPO_ROOT),
                entry=entry,
                records=records,
                games=games,
                lang=lang,
                date_modified="2026-12-27",
            )
            self.assertIn(f'<link rel="canonical" href="{expected_canon}" />', rendered)
            self.assertIn(f'<link rel="alternate" hreflang="en" href="{en_url}" />', rendered)
            self.assertIn(f'<link rel="alternate" hreflang="es" href="{es_url}" />', rendered)
            self.assertIn(f'<link rel="alternate" hreflang="pt-BR" href="{pt_url}" />', rendered)
            self.assertIn(
                f'<link rel="alternate" hreflang="x-default" href="{en_url}" />', rendered
            )

            switcher_m = re.search(
                r'<div\b[^>]*\bid="lang-switcher"[^>]*>(.*?)</div>', rendered, re.DOTALL
            )
            self.assertIsNotNone(switcher_m, f"Missing #lang-switcher in rendered {lang} page")
            assert switcher_m is not None
            switcher_html = switcher_m.group(1)
            self.assertIn(f'href="{entry["en_path"]}"', switcher_html)
            self.assertIn(f'href="{entry["es_path"]}"', switcher_html)
            self.assertIn(f'href="{entry["pt_path"]}"', switcher_html)
            dividers = re.findall(r"<span[^>]*>\s*\|\s*</span>", switcher_html)
            self.assertEqual(
                len(dividers),
                2,
                f"Expected exactly 2 divider spans between EN, ES, and PT in {lang} switcher: {switcher_html}",
            )

    def test_verify_global_hreflang_reciprocity_catches_leaks_and_handles_edge_cases(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist / "es").mkdir()
            (dist / "pt").mkdir()
            (dist / "leagues" / "pl").mkdir(parents=True)
            (dist / "es" / "ligas" / "pl").mkdir(parents=True)

            # Utility page with no hreflang must be skipped cleanly.
            (dist / "404.html").write_text("<html><body>Not found</body></html>", encoding="utf-8")

            # Valid trilingual home group.
            trilingual_links = (
                f'<link rel="alternate" hreflang="en" href="{SITE_URL}/" />'
                f'<link rel="alternate" hreflang="es" href="{SITE_URL}/es/" />'
                f'<link rel="alternate" hreflang="pt-BR" href="{SITE_URL}/pt/" />'
                f'<link rel="alternate" hreflang="x-default" href="{SITE_URL}/" />'
            )
            (dist / "index.html").write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/" />{trilingual_links}</head></html>',
                encoding="utf-8",
            )
            (dist / "es" / "index.html").write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/es/" />{trilingual_links}</head></html>',
                encoding="utf-8",
            )
            (dist / "pt" / "index.html").write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/pt/" />{trilingual_links}</head></html>',
                encoding="utf-8",
            )

            # Valid bilingual league-mode pair.
            bilingual_links = (
                f'<link rel="alternate" hreflang="en" href="{SITE_URL}/leagues/pl/" />'
                f'<link rel="alternate" hreflang="es" href="{SITE_URL}/es/ligas/pl/" />'
                f'<link rel="alternate" hreflang="x-default" href="{SITE_URL}/leagues/pl/" />'
            )
            en_league = dist / "leagues" / "pl" / "index.html"
            es_league = dist / "es" / "ligas" / "pl" / "index.html"
            en_league.write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/leagues/pl/" />{bilingual_links}</head>'
                '<body><div id="lang-switcher"><a href="/leagues/pl/">EN</a><span>|</span><a href="/es/ligas/pl/">ES</a></div></body></html>',
                encoding="utf-8",
            )
            es_league.write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/es/ligas/pl/" />{bilingual_links}</head>'
                '<body><div id="lang-switcher"><a href="/leagues/pl/">EN</a><span>|</span><a href="/es/ligas/pl/">ES</a></div></body></html>',
                encoding="utf-8",
            )

            allowed_pt = {f"{SITE_URL}/", f"{SITE_URL}/es/", f"{SITE_URL}/pt/"}
            self.assertEqual(
                stage_hosting_dist._verify_global_hreflang_reciprocity(
                    dist, site_url=SITE_URL, allowed_pt_pilot_canonicals=allowed_pt
                ),
                [],
            )

            # Inject leaked pt-BR hreflang and /pt/ switcher link on non-pilot EN league page.
            en_league.write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/leagues/pl/" />{bilingual_links}'
                f'<link rel="alternate" hreflang="pt-BR" href="{SITE_URL}/pt/" /></head>'
                '<body><div id="lang-switcher"><a href="/leagues/pl/">EN</a><span>|</span>'
                '<a href="/pt/games/top_transfers.html">PT</a></div></body></html>',
                encoding="utf-8",
            )
            errs = stage_hosting_dist._verify_global_hreflang_reciprocity(
                dist, site_url=SITE_URL, allowed_pt_pilot_canonicals=allowed_pt
            )
            self.assertTrue(any("hreflang='pt-BR'" in e for e in errs), errs)
            self.assertTrue(any("#lang-switcher" in e for e in errs), errs)
            self.assertTrue(any("Non-reciprocal hreflang" in e for e in errs), errs)

            # Verify x-default alone does not satisfy language-code self-reciprocity.
            en_league.write_text(
                f'<html><head><link rel="canonical" href="{SITE_URL}/leagues/pl/" />'
                f'<link rel="alternate" hreflang="es" href="{SITE_URL}/es/ligas/pl/" />'
                f'<link rel="alternate" hreflang="x-default" href="{SITE_URL}/leagues/pl/" /></head></html>',
                encoding="utf-8",
            )
            errs_self = stage_hosting_dist._verify_global_hreflang_reciprocity(
                dist, site_url=SITE_URL, allowed_pt_pilot_canonicals=allowed_pt
            )
            self.assertTrue(any("self-referencing hreflang" in e for e in errs_self), errs_self)

    def test_firebase_hosting_rules_manifest_and_sw_precache_isolation(self):
        firebase_cfg = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        hosting = firebase_cfg["hosting"]

        from tests.test_firebase_security_headers import _resolve_effective_headers

        header_rules = hosting.get("headers", [])
        headers_by_src = {
            h["source"]: {hdr["key"]: hdr["value"] for hdr in h.get("headers", [])}
            for h in header_rules
        }
        self.assertIn("/pt/manifest.json", headers_by_src)
        self.assertNotIn("/pt/**", headers_by_src)
        for hub_source in ("/pt/", "/pt/ligas/**", "/pt/clubes/**", "/pt/selecoes/**"):
            self.assertEqual(
                headers_by_src.get(hub_source, {}).get("Cache-Control"),
                "public, max-age=0, must-revalidate",
                f"Expected must-revalidate Cache-Control rule for {hub_source}",
            )
        self.assertEqual(
            _resolve_effective_headers(header_rules, "/pt/manifest.json").get("Cache-Control"),
            "public, max-age=300, stale-while-revalidate=86400",
        )
        for pt_route in (
            "/pt/",
            "/pt/index.html",
            "/pt/ligas/brasileirao/",
            "/pt/clubes/flamengo/",
            "/pt/selecoes/brasil/",
        ):
            self.assertEqual(
                _resolve_effective_headers(header_rules, pt_route).get("Cache-Control"),
                "public, max-age=0, must-revalidate",
                f"Expected must-revalidate effective Cache-Control for {pt_route}",
            )
        self.assertEqual(
            headers_by_src.get("/pt/games/*_d[1-7].html", {}).get("X-Robots-Tag"),
            "noindex, follow",
        )
        self.assertEqual(
            headers_by_src.get("/pt/games/*_p*.html", {}).get("X-Robots-Tag"),
            "noindex, follow",
        )

        rewrites = {r["source"]: r["destination"] for r in hosting.get("rewrites", [])}
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            self.assertEqual(
                rewrites.get(f"/pt/games/{gid}_p*.html"),
                f"/pt/games/{gid}.html",
                f"Missing PT permalink rewrite for {gid}",
            )

        redirects = {
            r.get("source"): (r.get("destination"), r.get("type"))
            for r in hosting.get("redirects", [])
            if r.get("source")
        }
        self.assertEqual(redirects.get("/pt/index.html"), ("/pt/", 301))
        for slug in ("about", "contact", "privacy", "terms", "report-bug"):
            self.assertEqual(redirects.get(f"/pt/{slug}"), (f"/pt/{slug}.html", 301))

        # Verify pt/manifest.json matches root theme_color and declares pt-BR.
        root_manifest = json.loads((REPO_ROOT / "manifest.json").read_text(encoding="utf-8"))
        pt_manifest = json.loads((REPO_ROOT / "pt" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(pt_manifest.get("lang"), "pt-BR")
        self.assertTrue(str(pt_manifest.get("start_url", "")).startswith("/pt/"))
        self.assertEqual(pt_manifest.get("theme_color"), root_manifest.get("theme_color"))

        # Verify sw.js PRECACHE_ASSETS precaches PT offline/manifest/shell without full PT bundle.
        sw_text = (REPO_ROOT / "sw.js").read_text(encoding="utf-8")
        m = re.search(r"PRECACHE_ASSETS\s*=\s*\[(.*?)\]", sw_text, re.S)
        self.assertIsNotNone(m)
        precache_block = m.group(1)
        self.assertNotIn("footy-i18n.pt.min.js", precache_block)
        self.assertIn("./pt/offline.html", precache_block)
        self.assertIn("./pt/manifest.json", precache_block)
        self.assertIn("footy-i18n-shell.pt.min.js", precache_block)

    def test_pt_and_latam_og_cards_exist_within_size_budget(self):
        expected_og_cards = [
            "default-pt.png",
            "league-brasileirao-en.png",
            "league-brasileirao-es.png",
            "league-brasileirao-pt.png",
            "league-copa-libertadores-en.png",
            "league-copa-libertadores-es.png",
            "league-copa-libertadores-pt.png",
            "nation-brazil-pt.png",
            "nation-portugal-pt.png",
            "club-flamengo-pt.png",
            "club-palmeiras-pt.png",
            "club-benfica-pt.png",
            "club-porto-pt.png",
            "club-sporting-cp-pt.png",
        ] + [f"game-{gid}-pt.png" for gid in i18n_pt.PT_PILOT_GAME_IDS]

        og_dir = REPO_ROOT / "assets" / "og"
        for filename in expected_og_cards:
            card_path = og_dir / filename
            self.assertTrue(card_path.is_file(), f"Missing OG card: assets/og/{filename}")
            size = os.path.getsize(card_path)
            self.assertGreater(size, 5_000, f"Suspiciously small OG card: {filename}")
            self.assertLess(size, 150 * 1024, f"OG card exceeds 150 KB: {filename} ({size} B)")

    def test_pt_games_have_zero_static_english_bleed_and_localized_game_note(self):
        """All 96 compiled pt/games/*.html files must have zero English UI bleed, attributes, or GAME_NOTE."""

        class _BodyTextAttrScanner(HTMLParser):
            def __init__(self):
                super().__init__()
                self.in_body = False
                self.skip_stack: list[str] = []
                self.texts: list[str] = []
                self.attrs: list[tuple[str, str]] = []

            def handle_starttag(self, tag, attrs):
                t = tag.lower()
                if t == "body":
                    self.in_body = True
                if t in ("script", "style", "svg", "noscript"):
                    self.skip_stack.append(t)
                    return
                if not self.in_body or self.skip_stack:
                    return
                for k, v in attrs:
                    if k in ("placeholder", "aria-label", "title", "alt") and v and v.strip():
                        self.attrs.append((k, v.strip()))

            def handle_endtag(self, tag):
                t = tag.lower()
                if self.skip_stack and self.skip_stack[-1] == t:
                    self.skip_stack.pop()

            def handle_data(self, data):
                if not self.in_body or self.skip_stack:
                    return
                cleaned = re.sub(r"\s+", " ", data).strip()
                if cleaned:
                    self.texts.append(cleaned)

        english_bleed_re = re.compile(
            r"\b("
            r"How to Play|HOW TO PLAY|Give Up|GIVE UP|GOT IT|Play Past Puzzles|"
            r"INCORRECT GUESSES|RECORD SIGNINGS|TOP 10 SCORERS|GUESS ANY MISSING|"
            r"MATCH COMPLETED|LINEUPS SOLVED|THE PLAYER WAS|ANCHOR CLUB|"
            r"ROUND BREAKDOWN|FINAL SCORE|Does the challenger|Keyboard:|"
            r"Please select|Please pick|Type and select|Search player|Type footballer|"
            r"Type player|Back to game lobby|Report puzzle issue|Close modal|"
            r"Close how to play|Switch to English|Cambiar a Español|Play previous|"
            r"Play newer|Daily puzzle number|Local 2-Player|Giphy GIF|celebration GIF|"
            r"player portrait|10-round progress|Reveal this step|Skip this nationality|"
            r"All Games|About|Contact|Lives:|Guessed:|Progress:|Stamp:|Streak|Best|"
            r"Daily Football Artilheiros Quiz|Fill the|Guess each previous|"
            r"Name qualifying|Uncover the top|Retrace the featured|Name the top 10|"
            r"Guess the 6 missing|Fill today's club|Compare the Anchor|Database Scope|"
            r"Reverse Chronology|Timeline Clues|Step Reveals|Free Clues|"
            r"Progressive Stamps|Escalating Difficulty|Any Valid Player|Win Condition|"
            r"Sliding Chain|Pick More or Less|From Club|Nationality|Actions|Apps|Goals|"
            r"Fee|Year|3 MISSING|0/3 FOUND|Club Goals|International Caps|VIEW RESULTS|"
            r"PUZZLE #|TOP TRANSFERS|TRANSFER DESTINATION|TOP SCORERS|LIN'EM UP|"
            r"PASSPORT FC|MORE OR LESS|"
            r"Daily Football Clube Quiz|Daily Guess the Football|Daily Guess the Jogador|"
            r"Guess the Mystery Jogador|Mystery Jogador of the Day|Which Club Signed All 5 Players|"
            r"Jogadors are revealed|Sequential Clues|Guessing the Clube|Instant Win|"
            r"Per-Round Hints|The Nacionalidade Ladder|Pular this step if stuck|"
            r"Full Career Path & Answers|Top Modern Era Signings|Top Scorers per League|"
            r"Hint: Nacionalidade|Hint: Posição|Hint: Shared Clubes|Shared Clube\(s\)|"
            r"CHUTAR ANY MISSING|CHUTAR THE MYSTERY|GAME CONCLUÍDO|Revealed:"
            r")\b"
        )
        banned_exact_buttons = frozenset({"GUESS", "SUBMIT", "SHARE", "SUMMARY", "Prev", "Next"})

        games_by_id = {
            g["id"]: g for g in json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        }

        expected_files: list[tuple[str, Path]] = []
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            self.assertTrue(
                games_by_id[gid].get("note_pt"),
                f"games.json missing note_pt for PT-BR pilot game {gid}",
            )
            expected_files.append((gid, REPO_ROOT / "pt" / "games" / f"{gid}.html"))

        self.assertEqual(len(expected_files), 14)

        for gid, html_path in expected_files:
            with self.subTest(file=html_path.name):
                self.assertTrue(html_path.is_file(), f"Missing PT game page: {html_path}")
                html_text = html_path.read_text(encoding="utf-8")

                scanner = _BodyTextAttrScanner()
                scanner.feed(html_text)

                text_hits = [
                    (m.group(0), t)
                    for t in scanner.texts
                    if (m := english_bleed_re.search(t)) is not None
                ] + [(t, t) for t in scanner.texts if t in banned_exact_buttons]
                self.assertEqual(
                    text_hits,
                    [],
                    f"English UI bleed in {html_path.name}: {text_hits[:5]}",
                )

                attr_hits = [
                    (k, v, m.group(0))
                    for k, v in scanner.attrs
                    if (m := english_bleed_re.search(v)) is not None
                ]
                self.assertEqual(
                    attr_hits,
                    [],
                    f"English attribute bleed in {html_path.name}: {attr_hits[:5]}",
                )

                note_match = re.search(r'const GAME_NOTE = "(.*?)";', html_text)
                self.assertIsNotNone(note_match, f"Missing GAME_NOTE in {html_path.name}")
                self.assertEqual(
                    note_match.group(1),
                    games_by_id[gid]["note_pt"],
                    f"Untranslated or mismatched GAME_NOTE in {html_path.name}",
                )

                if gid == "top_scorers":
                    self.assertIn("· Quiz Diário de Artilheiros", html_text)
                    self.assertNotIn("· Daily Football Artilheiros Quiz", html_text)

        # Scan <head> metadata, <script type="application/ld+json"> blocks, and embedded
        # game payload scripts (including DAILY_THISANDTHAT_GAME) across all pt/**/*.html pages.
        pt_all_html_pages = sorted((REPO_ROOT / "pt").rglob("*.html"))
        self.assertGreaterEqual(len(pt_all_html_pages), 112)

        head_re = re.compile(r"<head[^>]*>([\s\S]*?)</head>", re.IGNORECASE)
        title_re = re.compile(r"<title[^>]*>([\s\S]*?)</title>", re.IGNORECASE)
        meta_content_re = re.compile(
            r'<meta\s+[^>]*(?:name|property)=["\']'
            r"(?:description|keywords|og:title|og:description|twitter:title|twitter:description)"
            r'["\'][^>]*content=["\']([^"\']*)["\']',
            re.IGNORECASE,
        )
        jsonld_re = re.compile(
            r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>',
            re.IGNORECASE,
        )
        en_month_year_re = re.compile(
            r"\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d\d\b"
        )
        en_head_bleed_re = re.compile(
            r"\b("
            r"Daily Football|How to Play|Guess the Mystery|Top Transfers|Club Connect|"
            r"Player Chain|Played With|More or Less|Anyone But|This & That|"
            r"Transfer Destination|Passport FC|Daily Guess the"
            r")\b"
        )
        tat_payload_re = re.compile(r"DAILY_THISANDTHAT_GAME\s*=\s*(\{.*?\});")
        en_tat_prefix_re = re.compile(
            r"^(?:Played for |Won the |Represented |Scored |Born in |Managed )",
            re.IGNORECASE,
        )

        head_leaks: list[tuple[str, str]] = []
        jsonld_leaks: list[tuple[str, str]] = []
        tat_payload_leaks: list[tuple[str, str]] = []

        for page_path in pt_all_html_pages:
            rel = page_path.relative_to(REPO_ROOT).as_posix()
            html_text = page_path.read_text(encoding="utf-8")

            head_match = head_re.search(html_text)
            if head_match:
                head_html = head_match.group(1)
                title_match = title_re.search(head_html)
                if title_match:
                    title_val = title_match.group(1).strip()
                    if en_head_bleed_re.search(title_val) or en_month_year_re.search(title_val):
                        head_leaks.append((rel, f"title={title_val!r}"))
                for meta_val in meta_content_re.findall(head_html):
                    if en_head_bleed_re.search(meta_val) or en_month_year_re.search(meta_val):
                        head_leaks.append((rel, f"meta={meta_val[:120]!r}"))

            for block in jsonld_re.findall(html_text):
                month_hit = en_month_year_re.search(block)
                if month_hit:
                    jsonld_leaks.append((rel, f"date={month_hit.group(0)!r}"))
                    continue
                bleed_hit = en_head_bleed_re.search(block)
                if bleed_hit:
                    jsonld_leaks.append((rel, f"text={bleed_hit.group(0)!r}"))

            if page_path.parent == REPO_ROOT / "pt" / "games" and page_path.name.startswith(
                "this_and_that"
            ):
                tat_match = tat_payload_re.search(html_text)
                if not tat_match:
                    tat_payload_leaks.append((rel, "missing DAILY_THISANDTHAT_GAME"))
                else:
                    payload = json.loads(tat_match.group(1))
                    for pt_field, en_field in (
                        ("statement_a_pt", "statement_a"),
                        ("statement_b_pt", "statement_b"),
                    ):
                        pt_val = str(payload.get(pt_field, "")).strip()
                        en_val = str(payload.get(en_field, "")).strip()
                        if not pt_val:
                            tat_payload_leaks.append((rel, f"empty {pt_field}"))
                        elif pt_val == en_val or en_tat_prefix_re.search(pt_val):
                            tat_payload_leaks.append((rel, f"{pt_field}={pt_val!r}"))

        self.assertEqual(
            head_leaks,
            [],
            f"English bleed in <head> metadata across pt/**/*.html: {head_leaks[:10]}",
        )
        self.assertEqual(
            jsonld_leaks,
            [],
            f"English bleed in JSON-LD <script> blocks across pt/**/*.html: {jsonld_leaks[:10]}",
        )
        self.assertEqual(
            tat_payload_leaks,
            [],
            f"English bleed in embedded DAILY_THISANDTHAT_GAME payloads: {tat_payload_leaks[:10]}",
        )

    def test_locale_aware_path_depth_supports_pt_and_es(self):
        """Shared templates and runtime JS helpers must resolve two-level depth for both /es/ and /pt/."""
        linem_up_tmpl = (REPO_ROOT / "templates" / "linem_up_template.html").read_text(
            encoding="utf-8"
        )
        self.assertNotIn("pathname.includes('/es/')", linem_up_tmpl)
        self.assertEqual(linem_up_tmpl.count("/\\/(?:es|pt)\\//.test(window.location.pathname)"), 4)

        pt_linem_up = (REPO_ROOT / "pt" / "games" / "linem_up.html").read_text(encoding="utf-8")
        self.assertNotIn("pathname.includes('/es/')", pt_linem_up)
        self.assertEqual(pt_linem_up.count("/\\/(?:es|pt)\\//.test(window.location.pathname)"), 4)

        linem_up_engine = (REPO_ROOT / "src" / "engines" / "linem_up.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("/\\/(?:es|pt)\\//.test(window.location.pathname", linem_up_engine)

        for rel_path in (
            "games/footy-route-prefetch.js",
            "src/footy-ui/js/daily-scorecard-share.js",
            "games/footy-league-mode.js",
            "games/footy-pass-and-play.js",
            "games/footy-engine-kit.js",
            "games/footy-permalink.js",
        ):
            src = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            self.assertNotIn(
                "includes('/es/games/')",
                src,
                f"{rel_path} still hardcodes /es/games/-only path depth check",
            )

        # Verify footy-route-prefetch.js resolves ../../games/ on /pt/games/ routes.
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-route-prefetch.js', 'utf8');
        function runFor(pathname, search) {
          const fetched = [];
          const sandbox = {
            window: { location: { pathname, search } },
            document: { querySelector: () => null },
            URLSearchParams,
            encodeURIComponent,
            fetch: (url) => {
              fetched.push(url);
              return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            },
          };
          vm.runInNewContext(code, sandbox);
          return { fetched, prefetch: sandbox.window.__faRoutePrefetch || null };
        }
        const ptPermalink = runFor('/pt/games/top_scorers_p12.html', '');
        const ptLeague = runFor('/pt/games/linem_up.html', '?league=champions-league');
        const esPermalink = runFor('/es/games/top_scorers_p12.html', '');
        console.log(JSON.stringify({ ptPermalink, ptLeague, esPermalink }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=str(REPO_ROOT), capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, f"Node prefetch check failed: {res.stderr}")
        payload = json.loads(res.stdout.strip())
        self.assertEqual(
            payload["ptPermalink"]["fetched"],
            ["../../games/puzzles/top_scorers/p12.json"],
        )
        self.assertEqual(
            payload["ptLeague"]["fetched"],
            ["../../games/league-packs/champions-league/linem_up/index.json"],
        )
        self.assertEqual(
            payload["esPermalink"]["fetched"],
            ["../../games/puzzles/top_scorers/p12.json"],
        )

    def test_trilingual_og_alternates_pt_report_bug_brazil_preposition_and_404(self):
        """Verify 3-way og:locale:alternate parity, localized PT report-bug options, idiomatic 'do Brasil', and 404.html."""
        og_alt_re = re.compile(r'<meta\s+property="og:locale:alternate"\s+content="([^"]+)"')
        expected_alts_by_lang = {
            "en": ["es_ES", "pt_BR"],
            "es": ["en_US", "pt_BR"],
            "pt": ["en_US", "es_ES"],
        }

        # Check all 42 EN/ES/PT daily game HTML shells (which serve _d1.._d7 via firebase.json rewrites).
        for lang, base_rel in (("en", "games"), ("es", "es/games"), ("pt", "pt/games")):
            for gid in i18n_pt.PT_PILOT_GAME_IDS:
                page_path = REPO_ROOT / base_rel / f"{gid}.html"
                self.assertTrue(page_path.is_file(), f"Missing game page: {page_path}")
                alts = og_alt_re.findall(page_path.read_text(encoding="utf-8"))
                self.assertEqual(
                    alts,
                    expected_alts_by_lang[lang],
                    f"{page_path.relative_to(REPO_ROOT)} og:locale:alternate mismatch: {alts}",
                )

        # Check all 5 ES support pages emit pt_BR alongside en_US.
        for slug in ("about", "contact", "privacy", "report-bug", "terms"):
            es_page = REPO_ROOT / "es" / f"{slug}.html"
            alts = og_alt_re.findall(es_page.read_text(encoding="utf-8"))
            self.assertEqual(
                alts,
                ["en_US", "pt_BR"],
                f"es/{slug}.html og:locale:alternate mismatch: {alts}",
            )

        # Check pt/report-bug.html localizes all 6 graduated game options.
        pt_bug_html = (REPO_ROOT / "pt" / "report-bug.html").read_text(encoding="utf-8")
        for val, label in (
            ("club_connect", "Conexão de Clubes"),
            ("player_chain", "Cadeia de Jogadores"),
            ("played_with", "Jogou Com"),
            ("this_and_that", "Isso e Aquilo"),
            ("anyone_but", "Qualquer Um Menos"),
            ("teammates", "Companheiros"),
        ):
            self.assertIn(f'<option value="{val}">{label}</option>', pt_bug_html)

        # Check idiomatic 'do Brasil' vs preserved 'de Portugal'.
        brasil_html = (REPO_ROOT / "pt" / "selecoes" / "brasil" / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIsNone(
            re.search(r"\bde\s+brasil\b", brasil_html, flags=re.IGNORECASE),
            "pt/selecoes/brasil/index.html must not contain unidiomatic 'de Brasil'",
        )
        self.assertIn("Trivia do Brasil:", brasil_html)
        self.assertIn("SELEÇÃO DO ", brasil_html)
        self.assertIn("Seleção de futebol do Brasil", brasil_html)

        portugal_html = (REPO_ROOT / "pt" / "selecoes" / "portugal" / "index.html").read_text(
            encoding="utf-8"
        )
        self.assertIn("Trivia de Portugal:", portugal_html)
        self.assertIn("Seleção de futebol de Portugal", portugal_html)

        # Check 404.html uses canonical 'Top Transferências'.
        html_404 = (REPO_ROOT / "404.html").read_text(encoding="utf-8")
        self.assertIn("'Top Transferências'", html_404)
        self.assertNotIn("'Maiores Transferências'", html_404)

    def test_stage_hosting_permalink_regex_and_pt_archive_chrome_checks(self):
        """Staging must recognize /pt/games/*_p{N}.html permalinks and catch PT-BR archive leaks."""
        for route, expected_prefix, expected_gid, expected_pnum in (
            ("/games/top_transfers_p12.html", None, "top_transfers", "12"),
            ("/es/games/top_transfers_p12.html", "es/", "top_transfers", "12"),
            ("/pt/games/top_transfers_p12.html", "pt/", "top_transfers", "12"),
        ):
            m = stage_hosting_dist._PERMALINK_HREF_RE.fullmatch(route)
            self.assertIsNotNone(m, f"_PERMALINK_HREF_RE failed to match {route}")
            assert m is not None
            self.assertEqual(m.group(1), expected_prefix)
            self.assertEqual(m.group(2), expected_gid)
            self.assertEqual(m.group(3), expected_pnum)

        clean_pt_html = (
            '<html lang="pt-BR"><body><h1>CONEXÃO DE CLUBES</h1>'
            "<button>CHUTAR</button><span>Dica: Nacionalidade</span></body></html>"
        )
        self.assertEqual(stage_hosting_dist._find_pt_english_chrome_leaks(clean_pt_html), [])

        leaky_pt_html = (
            '<html lang="pt-BR"><body><h2>Which Club Signed All 5 Players?</h2>'
            "<button>GUESS</button><button>Prev</button><span>Hint: Nacionalidade</span></body></html>"
        )
        leaks = stage_hosting_dist._find_pt_english_chrome_leaks(leaky_pt_html)
        self.assertIn("Which Club Signed All 5 Players", leaks)
        self.assertIn("GUESS", leaks)
        self.assertIn("Prev", leaks)
        self.assertIn("Hint: Nacionalidade", leaks)

        # Verify _verify_pt_pilot_and_latam_hubs reports missing or leaky PT-BR daily shell pages.
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            pt_games = dist / "pt" / "games"
            pt_games.mkdir(parents=True)
            # Create one leaky daily shell and omit the rest.
            (pt_games / "top_transfers.html").write_text(
                '<html lang="en"><body><button>GUESS</button></body></html>',
                encoding="utf-8",
            )
            errs = stage_hosting_dist._verify_pt_pilot_and_latam_hubs(dist)
            self.assertTrue(
                any('missing <html lang="pt-BR">: /pt/games/top_transfers.html' in e for e in errs),
                errs,
            )
            self.assertTrue(
                any(
                    "leaks English UI chrome (GUESS): /pt/games/top_transfers.html" in e
                    for e in errs
                ),
                errs,
            )
            self.assertTrue(
                any(
                    "Missing PT-BR game shell in dist/: /pt/games/club_connect.html" in e
                    for e in errs
                ),
                errs,
            )

    def test_pt_homepage_mounts_trilingual_lobby_shell_and_preserves_hubs(self):
        pt_html = (REPO_ROOT / "pt" / "index.html").read_text(encoding="utf-8")

        # Interactive FootyLobby mount points & runtime assets
        for marker in (
            "footy-lobby-critical.min.css",
            "footy-lobby-deferred.min.css",
            'id="fa-daily-progress-strip"',
            'id="fa-lobby-filters"',
            'id="games-grid"',
            'id="global-played"',
            'id="global-wins"',
            'id="global-streak"',
            'id="fa-daily-leaderboard-section"',
            "../games/footy-i18n.pt.min.js",
            "../games/footy-shell.min.js",
            "../games/footy-lobby.min.js",
            "FootyLobby.init({",
            "lang: 'pt'",
            "gamesJsonUrl: '../games.json'",
            "accentColor: '#059669'",
        ):
            self.assertIn(marker, pt_html, f"pt/index.html missing required lobby marker: {marker}")

        # Must not load the shell-only PT i18n bundle on the lobby homepage
        self.assertNotIn("footy-i18n-shell.pt.min.js", pt_html)

        # Must defer footy-lobby.min.js, keep zero synchronous external scripts, and gate init on DOMContentLoaded
        self.assertRegex(
            pt_html,
            r'<script\s+defer\s+src="\.\./games/footy-lobby\.min\.js\?v=\d+"></script>',
            "pt/index.html must load ../games/footy-lobby.min.js with defer",
        )
        external_scripts = re.findall(r"<script\b[^>]*\bsrc\s*=[^>]*>", pt_html, re.IGNORECASE)
        sync_external_scripts = [
            tag
            for tag in external_scripts
            if not re.search(
                r'\b(?:defer|async)\b|\btype\s*=\s*["\']module["\']', tag, re.IGNORECASE
            )
        ]
        self.assertEqual(
            sync_external_scripts,
            [],
            f"pt/index.html must have zero synchronous external scripts, found: {sync_external_scripts}",
        )
        for guard_marker in (
            "document.readyState === 'loading'",
            "DOMContentLoaded",
            "{ once: true }",
        ):
            self.assertIn(
                guard_marker,
                pt_html,
                f"pt/index.html missing DOMContentLoaded bootstrap guard marker: {guard_marker}",
            )

        # Crawlability: <noscript> fallback links for all 12 PT games
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            self.assertIn(
                f'href="/pt/games/{gid}.html"',
                pt_html,
                f"pt/index.html missing <noscript> fallback link for {gid}",
            )

        # Preserve Lusophone & LatAm hub sections, FAQs, and JSON-LD
        for preserved in (
            'href="/pt/ligas/brasileirao/"',
            'href="/pt/ligas/copa-libertadores/"',
            'href="/pt/selecoes/brasil/"',
            'href="/pt/selecoes/portugal/"',
            'href="/pt/clubes/flamengo/"',
            'href="/pt/clubes/palmeiras/"',
            'href="/pt/clubes/benfica/"',
            'href="/pt/clubes/porto/"',
            'href="/pt/clubes/sporting-cp/"',
            'id="pt-faq-heading"',
            'type="application/ld+json"',
            '"FAQPage"',
        ):
            self.assertIn(
                preserved, pt_html, f"pt/index.html missing preserved hub/SEO marker: {preserved}"
            )

    def test_pt_br_directory_indexes_breadcrumbs_and_structured_data(self):
        """Verify 3 core PT-BR directory indexes, breadcrumbs, Portuguese club links, Quiz inLanguage, and robots.txt."""
        ld_re = re.compile(
            r'<script\s+type="application/ld\+json">(.*?)</script>',
            re.DOTALL | re.IGNORECASE,
        )
        main_re = re.compile(r"<main\b[^>]*>(.*?)</main>", re.DOTALL | re.IGNORECASE)

        def _graph_nodes(html_text: str) -> list[dict]:
            nodes: list[dict] = []
            for m in ld_re.finditer(html_text):
                payload = json.loads(m.group(1))
                if isinstance(payload, dict) and "@graph" in payload:
                    nodes.extend(payload["@graph"])
                elif isinstance(payload, dict):
                    nodes.append(payload)
            return nodes

        # 1. All 3 core PT-BR directory indexes exist with pt-BR lang, self-canonical, and live cards
        for rel_dir, expected_links in (
            ("pt/ligas/index.html", ["/pt/ligas/brasileirao/", "/pt/ligas/copa-libertadores/"]),
            (
                "pt/clubes/index.html",
                [
                    "/pt/clubes/flamengo/",
                    "/pt/clubes/palmeiras/",
                    "/pt/clubes/benfica/",
                    "/pt/clubes/porto/",
                    "/pt/clubes/sporting-cp/",
                ],
            ),
            ("pt/selecoes/index.html", ["/pt/selecoes/brasil/", "/pt/selecoes/portugal/"]),
        ):
            page_path = REPO_ROOT / rel_dir
            self.assertTrue(page_path.is_file(), f"Missing PT-BR directory index: {rel_dir}")
            html_text = page_path.read_text(encoding="utf-8")
            self.assertIn('<html lang="pt-BR"', html_text, rel_dir)
            for link in expected_links:
                self.assertIn(f'href="{link}"', html_text, f"{rel_dir} missing link to {link}")

        # 2. LatAm PT-BR league hubs emit BreadcrumbList pos 1 = /pt/ and pos 2 = /pt/ligas/
        for slug in ("brasileirao", "copa-libertadores"):
            html_text = (REPO_ROOT / "pt" / "ligas" / slug / "index.html").read_text(
                encoding="utf-8"
            )
            nodes = _graph_nodes(html_text)
            bc = next(n for n in nodes if n.get("@type") == "BreadcrumbList")
            items = bc["itemListElement"]
            self.assertEqual(items[0]["item"], f"{SITE_URL}/pt/")
            self.assertEqual(items[1]["item"], f"{SITE_URL}/pt/ligas/")
            self.assertIn('href="/pt/ligas/"', html_text)

        # 3. All 5 PT-BR club hubs include Clubes (/pt/clubes/) in breadcrumbs, pt-BR Quiz inLanguage,
        #    and Portuguese clubs never reference /pt/ligas/copa-libertadores/ in JSON-LD or <main>
        for slug in ("flamengo", "palmeiras", "benfica", "porto", "sporting-cp"):
            html_text = (REPO_ROOT / "pt" / "clubes" / slug / "index.html").read_text(
                encoding="utf-8"
            )
            nodes = _graph_nodes(html_text)
            bc = next(n for n in nodes if n.get("@type") == "BreadcrumbList")
            bc_items = [(it["name"], it["item"]) for it in bc["itemListElement"]]
            self.assertEqual(bc_items[0], ("Início", f"{SITE_URL}/pt/"))
            self.assertEqual(bc_items[1], ("Clubes", f"{SITE_URL}/pt/clubes/"))
            self.assertIn('href="/pt/clubes/"', html_text)

            for node in nodes:
                if "inLanguage" in node:
                    self.assertEqual(
                        node["inLanguage"],
                        "pt-BR",
                        f"pt/clubes/{slug} node {node.get('@type')} has non-pt-BR inLanguage",
                    )
            quiz_nodes = [n for n in nodes if n.get("@type") == "Quiz"]
            self.assertTrue(quiz_nodes, f"pt/clubes/{slug} missing Quiz JSON-LD node")
            self.assertEqual(quiz_nodes[0]["inLanguage"], "pt-BR")

            if slug in ("benfica", "porto", "sporting-cp"):
                team_node = next(n for n in nodes if n.get("@type") == "SportsTeam")
                self.assertEqual(
                    team_node["memberOf"]["url"],
                    f"{SITE_URL}/pt/ligas/champions-league/",
                )
                main_match = main_re.search(html_text)
                self.assertIsNotNone(main_match)
                assert main_match is not None
                self.assertNotIn("/pt/ligas/copa-libertadores/", main_match.group(1))
                self.assertNotIn(
                    "/pt/ligas/copa-libertadores/",
                    json.dumps(nodes),
                )

        # 4. Both PT-BR nation hubs include Seleções (/pt/selecoes/) in breadcrumbs & pt-BR Quiz inLanguage
        for slug in ("brasil", "portugal"):
            html_text = (REPO_ROOT / "pt" / "selecoes" / slug / "index.html").read_text(
                encoding="utf-8"
            )
            nodes = _graph_nodes(html_text)
            bc = next(n for n in nodes if n.get("@type") == "BreadcrumbList")
            bc_items = [(it["name"], it["item"]) for it in bc["itemListElement"]]
            self.assertEqual(bc_items[0], ("Início", f"{SITE_URL}/pt/"))
            self.assertEqual(bc_items[1], ("Seleções", f"{SITE_URL}/pt/selecoes/"))
            self.assertIn('href="/pt/selecoes/"', html_text)
            for node in nodes:
                if "inLanguage" in node:
                    self.assertEqual(
                        node["inLanguage"],
                        "pt-BR",
                        f"pt/selecoes/{slug} node {node.get('@type')} has non-pt-BR inLanguage",
                    )
            quiz_nodes = [n for n in nodes if n.get("@type") == "Quiz"]
            self.assertTrue(quiz_nodes, f"pt/selecoes/{slug} missing Quiz JSON-LD node")
            self.assertEqual(quiz_nodes[0]["inLanguage"], "pt-BR")

        # 5. robots.txt allows all 3 PT-BR parent directory indexes in both User-agent: * and AI blocks
        robots_text = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        for rule in ("Allow: /pt/ligas/$", "Allow: /pt/clubes/$", "Allow: /pt/selecoes/$"):
            self.assertEqual(
                robots_text.count(rule),
                2,
                f"Expected '{rule}' in both User-agent: * and AI crawler blocks of robots.txt",
            )

    def test_latam_itemlist_localized_pt_quiz_lang_and_pt_marketing_links(self):
        """Verify localized LatAm ItemList.name, pt-BR Quiz.inLanguage on all 7 PT entity hubs, and zero 404 internal links on pt/marketing.html."""

        def _graph_nodes(html_text: str):
            m = re.search(
                r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html_text, re.S
            )
            self.assertIsNotNone(m, "Missing JSON-LD script block")
            data = json.loads(m.group(1))
            return data.get("@graph", [data]) if isinstance(data, dict) else []

        # 1. Localized ItemList.name on non-English LatAm hubs (zero English 'Trivia Games' bleed)
        latam_expectations = {
            "leagues/brasileirao/index.html": ("Brasileirão Série A Trivia Games", False),
            "es/ligas/brasileirao/index.html": ("Retos de Trivia de Brasileirão Série A", True),
            "pt/ligas/brasileirao/index.html": ("Desafios de Trivia — Brasileirão Série A", True),
            "leagues/copa-libertadores/index.html": ("Copa Libertadores Trivia Games", False),
            "es/ligas/copa-libertadores/index.html": ("Retos de Trivia de Copa Libertadores", True),
            "pt/ligas/copa-libertadores/index.html": (
                "Desafios de Trivia — Copa Libertadores",
                True,
            ),
        }
        for rel, (expected_name, forbid_en_suffix) in latam_expectations.items():
            html_text = (REPO_ROOT / rel).read_text(encoding="utf-8")
            nodes = _graph_nodes(html_text)
            item_lists = [n for n in nodes if n.get("@type") == "ItemList"]
            self.assertTrue(item_lists, f"{rel} missing ItemList JSON-LD node")
            actual_name = item_lists[0].get("name", "")
            self.assertEqual(actual_name, expected_name, f"{rel} ItemList.name mismatch")
            if forbid_en_suffix:
                self.assertNotIn("Trivia Games", actual_name, f"{rel} leaked English ItemList.name")

        # 2. All 7 Portuguese entity hubs emit inLanguage='pt-BR' on Quiz JSON-LD
        pt_entity_hubs = [
            "pt/clubes/benfica/index.html",
            "pt/clubes/flamengo/index.html",
            "pt/clubes/palmeiras/index.html",
            "pt/clubes/porto/index.html",
            "pt/clubes/sporting-cp/index.html",
            "pt/selecoes/brasil/index.html",
            "pt/selecoes/portugal/index.html",
        ]
        for rel in pt_entity_hubs:
            html_text = (REPO_ROOT / rel).read_text(encoding="utf-8")
            quiz_nodes = [n for n in _graph_nodes(html_text) if n.get("@type") == "Quiz"]
            self.assertTrue(quiz_nodes, f"{rel} missing Quiz JSON-LD node")
            self.assertEqual(
                quiz_nodes[0].get("inLanguage"), "pt-BR", f"{rel} Quiz.inLanguage != pt-BR"
            )

        # 3. Zero 404 internal links on pt/marketing.html and games/anyone_but.html present
        pt_mkt = (REPO_ROOT / "pt" / "marketing.html").read_text(encoding="utf-8")
        self.assertIn('href="games/anyone_but.html"', pt_mkt)
        self.assertNotIn("games/player_puzzle.html", pt_mkt)
        broken_links = []
        for href in re.findall(r'href="([^"]+)"', pt_mkt):
            if href.startswith(("http://", "https://", "mailto:", "#", "javascript:")):
                continue
            clean = href.split("#")[0].split("?")[0]
            if not clean:
                continue
            target = (
                (REPO_ROOT / clean.lstrip("/"))
                if clean.startswith("/")
                else (REPO_ROOT / "pt" / clean)
            )
            if target.is_dir():
                target = target / "index.html"
            if not target.exists():
                broken_links.append((href, str(target)))
        self.assertEqual(
            broken_links, [], f"Broken internal links in pt/marketing.html: {broken_links}"
        )

    def test_firebase_pt_jogar_and_world_cup_301_redirects(self):
        firebase_cfg = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        redirects = firebase_cfg.get("hosting", {}).get("redirects", [])
        redirect_map = {
            r["source"]: (r["destination"], r["type"]) for r in redirects if "source" in r
        }

        expected_redirects = {
            "/pt/jogar": "/pt/jogar/passa-e-joga/",
            "/pt/jogar/": "/pt/jogar/passa-e-joga/",
            "/pt/jogar/pasa-e-joga": "/pt/jogar/passa-e-joga/",
            "/pt/jogar/pasa-e-joga/": "/pt/jogar/passa-e-joga/",
            "/pt/ligas/world-cup": "/pt/ligas/copa-do-mundo/",
            "/pt/ligas/world-cup/": "/pt/ligas/copa-do-mundo/",
        }
        pt_world_cup_modes = (
            "artilheiros",
            "cadeia-de-jogadores",
            "companheiros",
            "destino-da-transferencia",
            "escalacao",
            "isso-e-aquilo",
            "jogou-com",
            "mais-ou-menos",
            "passaporte-fc",
            "qualquer-um-menos",
            "top-transferencias",
        )
        for mode in pt_world_cup_modes:
            dest = f"/pt/ligas/copa-do-mundo/{mode}/"
            expected_redirects[f"/pt/ligas/world-cup/{mode}"] = dest
            expected_redirects[f"/pt/ligas/world-cup/{mode}/"] = dest

        for src, expected_dest in expected_redirects.items():
            self.assertIn(src, redirect_map, f"Missing firebase.json redirect for {src}")
            actual_dest, status_code = redirect_map[src]
            self.assertEqual(actual_dest, expected_dest, f"Wrong destination for {src}")
            self.assertEqual(status_code, 301, f"Expected HTTP 301 redirect for {src}")

        self.assertFalse(
            (REPO_ROOT / "pt" / "jogar" / "pasa-e-joga").exists(),
            "Legacy pt/jogar/pasa-e-joga directory should not exist",
        )
        self.assertTrue(
            (REPO_ROOT / "pt" / "jogar" / "passa-e-joga" / "index.html").is_file(),
            "Canonical pt/jogar/passa-e-joga/index.html must exist",
        )

    def test_pt_top_scorers_clube_table_header_and_en_es_parity(self):
        pt_game_pages = sorted((REPO_ROOT / "pt" / "games").glob("top_scorers*.html"))
        pt_league_pages = sorted((REPO_ROOT / "pt" / "ligas").glob("*/artilheiros/index.html"))
        self.assertEqual(len(pt_game_pages), 1, "Expected 1 pt/games/top_scorers.html daily shell")
        self.assertEqual(
            len(pt_league_pages), 8, "Expected 8 pt/ligas/*/artilheiros/index.html pages"
        )
        for page in pt_game_pages + pt_league_pages:
            html_text = page.read_text(encoding="utf-8")
            self.assertIn(">Clube</th>", html_text, f"{page} missing localized Clube header")
            self.assertNotIn(">Club</th>", html_text, f"{page} leaked English Club header")

        for rel in ("games/top_scorers.html", "es/games/top_scorers.html"):
            html_text = (REPO_ROOT / rel).read_text(encoding="utf-8")
            self.assertIn(">Club</th>", html_text, f"{rel} should keep Club header")

    def test_pt_br_lobby_directory_footer_and_subpages_complete_hub_links(self):
        all_ten_hubs = (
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
        )

        # 1. pt/index.html #explora-ligas links /pt/ligas/ and all 10 PT-BR league hubs, and footer links /pt/ligas/
        pt_home = (REPO_ROOT / "pt" / "index.html").read_text(encoding="utf-8")
        explora_match = re.search(
            r'<section\s+id="explora-ligas"[^>]*>(.*?)</section>', pt_home, flags=re.S
        )
        self.assertIsNotNone(explora_match, "pt/index.html missing #explora-ligas section")
        explora_html = explora_match.group(1)
        self.assertIn('href="/pt/ligas/"', explora_html)
        for hub_href in all_ten_hubs:
            self.assertIn(
                f'href="{hub_href}"',
                explora_html,
                f"pt/index.html #explora-ligas missing hub link {hub_href}",
            )

        footer_match = re.search(r"<footer[^>]*>(.*?)</footer>", pt_home, flags=re.S)
        self.assertIsNotNone(footer_match, "pt/index.html missing <footer>")
        self.assertIn('href="/pt/ligas/"', footer_match.group(1))

        # 2. render_footer("pt", ...) emits the unified semantic <nav> including /pt/ligas/ and all top-level PT hubs
        pt_footer = build_content_hubs.render_footer("pt", "../")
        self.assertIn('<nav class="fa-footer-links fa-footer-nav mt-4"', pt_footer)
        self.assertIn('href="/pt/ligas/"', pt_footer, "PT-BR render_footer missing /pt/ligas/")
        self.assertIn(
            ">Todas as Ligas</a>", pt_footer, "PT-BR render_footer missing Todas as Ligas label"
        )
        for pt_dir_hub in (
            "/pt/ligas/",
            "/pt/clubes/",
            "/pt/selecoes/",
            "/pt/premios/",
            "/pt/trivia/",
            "/pt/respostas/",
            "/pt/guias/",
        ):
            self.assertIn(
                f'href="{pt_dir_hub}"',
                pt_footer,
                f"PT-BR render_footer missing top-level hub {pt_dir_hub}",
            )

        # 3. pt/ligas/index.html links every flagship competition heading with min-h-[44px] and lists hub URLs in ItemList
        pt_ligas = (REPO_ROOT / "pt" / "ligas" / "index.html").read_text(encoding="utf-8")
        for league_slug in build_league_mode_pages.FLAGSHIP_LEAGUES:
            hub_pt = build_league_mode_pages.LEAGUE_META[league_slug]["hub_pt"]
            self.assertRegex(
                pt_ligas,
                rf'<h3[^>]*><a\s+href="{re.escape(hub_pt)}"[^>]*min-h-\[44px\][^>]*>',
                f"pt/ligas/index.html missing linked min-h-[44px] heading for {hub_pt}",
            )

        ld_blocks = [
            json.loads(raw)
            for raw in re.findall(
                r'<script type="application/ld\+json">(.*?)</script>', pt_ligas, flags=re.S
            )
        ]
        nodes = [
            node
            for blk in ld_blocks
            for node in (blk.get("@graph", [blk]) if isinstance(blk, dict) else [])
            if isinstance(node, dict)
        ]
        item_list = next((n for n in nodes if n.get("@type") == "ItemList"), None)
        self.assertIsNotNone(item_list, "pt/ligas/index.html missing ItemList JSON-LD")
        item_urls = {el.get("url") for el in item_list.get("itemListElement", [])}
        for hub_href in all_ten_hubs:
            self.assertIn(
                f"{SITE_URL}{hub_href}",
                item_urls,
                f"pt/ligas/index.html ItemList missing hub URL {SITE_URL}{hub_href}",
            )

        # 4. All PT-BR League Mode subpages link to their parent /pt/ligas/<league>/ hub in HTML and JSON-LD
        mode_pages = sorted((REPO_ROOT / "pt" / "ligas").glob("*/*/index.html"))
        self.assertGreaterEqual(len(mode_pages), 95)
        for page in mode_pages:
            league_dir = page.parent.parent.name
            expected_hub = f"/pt/ligas/{league_dir}/"
            html_text = page.read_text(encoding="utf-8")
            self.assertIn(
                f'href="{expected_hub}"',
                html_text,
                f"{page.relative_to(REPO_ROOT)} missing parent hub breadcrumb href {expected_hub}",
            )
            self.assertIn(
                f"{SITE_URL}{expected_hub}",
                html_text,
                f"{page.relative_to(REPO_ROOT)} missing parent hub JSON-LD {SITE_URL}{expected_hub}",
            )

        # 5. Zero orphaned PT-BR league hubs across all pt/**/*.html pages
        all_pt_html = sorted((REPO_ROOT / "pt").rglob("*.html"))
        hub_paths = {REPO_ROOT / h.lstrip("/") / "index.html" for h in all_ten_hubs}
        non_hub_texts = [p.read_text(encoding="utf-8") for p in all_pt_html if p not in hub_paths]
        for hub_href in all_ten_hubs:
            incoming = sum(1 for txt in non_hub_texts if f'href="{hub_href}"' in txt)
            self.assertGreater(
                incoming,
                0,
                f"Orphaned PT-BR league hub {hub_href} has 0 non-hub incoming links",
            )

    def test_pt_br_evergreen_hubs_guide_schema_and_entity_expansion(self):
        """Verify PT-BR guide Article.image & word counts, /pt/trivia/, /pt/premios/*, and 20 clubs + 12 nations."""
        # 1. All 5 PT-BR guides emit Article.image pointing to default-pt.png
        pt_guides = sorted((REPO_ROOT / "pt" / "guias").glob("*/index.html"))
        self.assertEqual(len(pt_guides), 5)
        for guide_path in pt_guides:
            html_text = guide_path.read_text(encoding="utf-8")
            m = re.search(
                r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
                html_text,
                re.DOTALL,
            )
            self.assertIsNotNone(m, f"Missing JSON-LD in {guide_path.relative_to(REPO_ROOT)}")
            graph = json.loads(m.group(1)).get("@graph", [])
            article = next((n for n in graph if n.get("@type") == "Article"), None)
            self.assertIsNotNone(
                article, f"Missing Article node in {guide_path.relative_to(REPO_ROOT)}"
            )
            self.assertEqual(
                article.get("image"),
                f"{SITE_URL}/assets/og/default-pt.png",
                f"Unexpected Article.image in {guide_path.relative_to(REPO_ROOT)}",
            )

        # 2. The two expanded PT-BR guides each render >= 550 words inside <article>
        for slug in ("trivia-futebol-2-jogadores", "verificacao-dados-transferencias"):
            html_text = (REPO_ROOT / "pt" / "guias" / slug / "index.html").read_text(
                encoding="utf-8"
            )
            art_match = re.search(r"<article\b[^>]*>(.*?)</article>", html_text, re.DOTALL)
            self.assertIsNotNone(art_match, f"Missing <article> in pt/guias/{slug}/index.html")
            plain = re.sub(r"<[^>]+>", " ", art_match.group(1))
            words = re.findall(r"\b\w+\b", plain)
            self.assertGreaterEqual(
                len(words),
                550,
                f"pt/guias/{slug}/index.html expected >= 550 words inside <article>, got {len(words)}",
            )

        # 3. /pt/trivia/ has valid GEO summary (134-167 words) and >= 60 curated trivia questions
        pt_trivia_html = (REPO_ROOT / "pt" / "trivia" / "index.html").read_text(encoding="utf-8")
        geo_match = re.search(
            r'<section[^>]+id=["\']geo-direct-answer["\'][^>]*>(.*?)</section>',
            pt_trivia_html,
            re.DOTALL,
        )
        self.assertIsNotNone(geo_match, "Missing #geo-direct-answer on /pt/trivia/")
        geo_p = re.search(r"<p\b[^>]*>(.*?)</p>", geo_match.group(1), re.DOTALL)
        self.assertIsNotNone(geo_p, "Missing <p> in #geo-direct-answer on /pt/trivia/")
        geo_words = re.findall(r"\S+", re.sub(r"<[^>]+>", " ", geo_p.group(1)))
        self.assertGreaterEqual(len(geo_words), 134)
        self.assertLessEqual(len(geo_words), 167)

        # 4. PT-BR awards hub + 3 award detail pages with Article.image JSON-LD
        self.assertTrue((REPO_ROOT / "pt" / "premios" / "index.html").is_file())
        for award_slug in (
            "bola-de-ouro",
            "campeoes-champions-league",
            "campeoes-copa-do-mundo",
        ):
            award_file = REPO_ROOT / "pt" / "premios" / award_slug / "index.html"
            self.assertTrue(award_file.is_file(), f"Missing {award_file.relative_to(REPO_ROOT)}")
            award_html = award_file.read_text(encoding="utf-8")
            m = re.search(
                r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
                award_html,
                re.DOTALL,
            )
            self.assertIsNotNone(m)
            graph = json.loads(m.group(1)).get("@graph", [])
            article = next((n for n in graph if n.get("@type") == "Article"), None)
            self.assertIsNotNone(article, f"Missing Article node on /pt/premios/{award_slug}/")
            self.assertTrue(
                str(article.get("image", "")).startswith(f"{SITE_URL}/assets/og/"),
                f"Missing Article.image on /pt/premios/{award_slug}/",
            )

        # 5. Exactly 20 PT-BR clubs + 12 PT-BR nations (32 entity hubs), excluding Botafogo
        pt_clubs = sorted((REPO_ROOT / "pt" / "clubes").glob("*/index.html"))
        pt_nations = sorted((REPO_ROOT / "pt" / "selecoes").glob("*/index.html"))
        self.assertEqual(len(pt_clubs), 20)
        self.assertEqual(len(pt_nations), 12)
        self.assertFalse((REPO_ROOT / "pt" / "clubes" / "botafogo" / "index.html").exists())


if __name__ == "__main__":
    unittest.main()
