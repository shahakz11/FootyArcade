#!/usr/bin/env python3
"""Unit and integration tests for the Brazilian Portuguese (pt-BR) core pilot and LatAm hubs."""

from __future__ import annotations

import json
import os
import re
import subprocess
import unittest
from html.parser import HTMLParser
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

    def test_pt_games_have_zero_static_english_bleed_and_localized_game_note(self):
        """All 48 compiled pt/games/*.html files must have zero English UI bleed, attributes, or GAME_NOTE."""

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
            r"PASSPORT FC|MORE OR LESS"
            r")\b"
        )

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
            for d in range(1, 8):
                expected_files.append((gid, REPO_ROOT / "pt" / "games" / f"{gid}_d{d}.html"))

        self.assertEqual(len(expected_files), 48)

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
                ]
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


if __name__ == "__main__":
    unittest.main()
