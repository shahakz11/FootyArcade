#!/usr/bin/env python3
"""Unit and integration tests for the Brazilian Portuguese (pt-BR) core pilot and LatAm hubs."""

from __future__ import annotations

import json
import os
import re
import unittest
from pathlib import Path

from scripts import build_content_hubs, build_entity_hubs, i18n_pt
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

        self.assertEqual(len(trilingual_groups), 16)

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

        # Non-pilot pages must remain strictly bilingual (no hreflang="pt-BR").
        for non_pilot in (
            "games/anyone_but.html",
            "es/games/anyone_but.html",
            "clubs/real-madrid/index.html",
            "es/clubes/real-madrid/index.html",
        ):
            text = (REPO_ROOT / non_pilot).read_text(encoding="utf-8")
            self.assertNotIn('hreflang="pt-BR"', text, f"Unexpected pt-BR hreflang in {non_pilot}")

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

        # Verify pt/manifest.json matches root theme_color and declares pt-BR.
        root_manifest = json.loads((REPO_ROOT / "manifest.json").read_text(encoding="utf-8"))
        pt_manifest = json.loads((REPO_ROOT / "pt" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(pt_manifest.get("lang"), "pt-BR")
        self.assertTrue(str(pt_manifest.get("start_url", "")).startswith("/pt/"))
        self.assertEqual(pt_manifest.get("theme_color"), root_manifest.get("theme_color"))

        # Verify sw.js PRECACHE_ASSETS does not bloat precache with PT bundles.
        sw_text = (REPO_ROOT / "sw.js").read_text(encoding="utf-8")
        m = re.search(r"PRECACHE_ASSETS\s*=\s*\[(.*?)\]", sw_text, re.S)
        self.assertIsNotNone(m)
        precache_block = m.group(1)
        self.assertNotIn("footy-i18n.pt.min.js", precache_block)
        self.assertNotIn("footy-i18n-shell.pt.min.js", precache_block)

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
