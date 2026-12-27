#!/usr/bin/env python3
"""Unit and integration tests for the Brazilian Portuguese (pt-BR) core pilot and LatAm hubs."""

from __future__ import annotations

import json
import os
import re
import tempfile
import unittest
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
    """Verify PT-BR glossary helpers, LatAm data quality gates, 16 pilot URL groups, and hosting rules."""

    def test_i18n_pt_glossary_helpers_and_pilot_game_ids(self):
        self.assertEqual(
            i18n_pt.PT_PILOT_GAME_IDS,
            (
                "top_transfers",
                "transfer_destination",
                "top_scorers",
                "linem_up",
                "passport_fc",
                "more_or_less",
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

    def test_16_trilingual_pilot_groups_have_strict_hreflang_reciprocity_and_non_pilot_isolation(
        self,
    ):
        trilingual_groups: list[tuple[str, str, str]] = [("/", "/es/", "/pt/")]
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            trilingual_groups.append(
                (f"/games/{gid}.html", f"/es/games/{gid}.html", f"/pt/games/{gid}.html")
            )
        for cfg in build_content_hubs.LATAM_LEAGUE_CONFIGS:
            trilingual_groups.append((cfg["en_path"], cfg["es_path"], cfg["pt_path"]))
        for en_path, es_path, pt_path in build_entity_hubs.PT_PILOT_ENTITY_ROUTES:
            trilingual_groups.append((en_path, es_path, pt_path))
        for slug in ("about", "contact", "privacy", "terms", "report-bug"):
            trilingual_groups.append((f"/{slug}.html", f"/es/{slug}.html", f"/pt/{slug}.html"))

        self.assertEqual(len(trilingual_groups), 21)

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

        for lang, expected_canon in (("en", en_url), ("es", es_url)):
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
            self.assertIn(
                f'<link rel="alternate" hreflang="x-default" href="{en_url}" />', rendered
            )
            self.assertNotIn('hreflang="pt-BR"', rendered)

            switcher_m = re.search(
                r'<div\b[^>]*\bid="lang-switcher"[^>]*>(.*?)</div>', rendered, re.DOTALL
            )
            self.assertIsNotNone(switcher_m, f"Missing #lang-switcher in rendered {lang} page")
            assert switcher_m is not None
            switcher_html = switcher_m.group(1)
            self.assertIn(f'href="{entry["en_path"]}"', switcher_html)
            self.assertIn(f'href="{entry["es_path"]}"', switcher_html)
            self.assertNotIn("/pt/", switcher_html)
            dividers = re.findall(r"<span[^>]*>\s*\|\s*</span>", switcher_html)
            self.assertEqual(
                len(dividers),
                1,
                f"Expected exactly 1 divider span between EN and ES in {lang} switcher: {switcher_html}",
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

        headers_by_src = {
            h["source"]: {hdr["key"]: hdr["value"] for hdr in h.get("headers", [])}
            for h in hosting.get("headers", [])
        }
        self.assertIn("/pt/manifest.json", headers_by_src)
        self.assertIn("/pt/**", headers_by_src)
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


if __name__ == "__main__":
    unittest.main()
