#!/usr/bin/env python3
"""Comprehensive PT-BR localization parity suite.

Mirrors the coverage depth of tests/test_spanish_localization.py for Portuguese
(pt-BR) across runtime dictionaries, games.json metadata, all 96 compiled game
and archive pages, hubs, support pages, canonical/hreflang reciprocity, asset
path depth, language switcher state, JSON-LD inLanguage, and Node.js runtime
behavior.
"""

from __future__ import annotations

import json
import re
import subprocess
import unittest
from pathlib import Path
from urllib.parse import urljoin

from scripts import i18n_pt

REPO_ROOT = Path(__file__).resolve().parent.parent
CANONICAL_ORIGIN = "https://playmaker.best"

CANONICAL_RE = re.compile(r'<link\s+rel=["\']canonical["\']\s+href=["\']([^"\']+)["\']', re.I)
HREFLANG_RE = re.compile(
    r'<link\s+rel=["\']alternate["\']\s+hreflang=["\']([^"\']+)["\']\s+href=["\']([^"\']+)["\']',
    re.I,
)
TITLE_RE = re.compile(r"<title[^>]*>([\s\S]*?)</title>", re.I)
MANIFEST_HREF_RE = re.compile(r'<link\s+rel=["\']manifest["\']\s+href=["\']([^"\']+)["\']', re.I)
HTML_PT_BR_RE = re.compile(r'<html\b[^>]*\blang=["\']pt-BR["\']', re.I)
OG_LOCALE_PT_BR_RE = re.compile(
    r'<meta\s+property=["\']og:locale["\']\s+content=["\']pt_BR["\']\s*/?>',
    re.I,
)
JSONLD_RE = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>',
    re.I,
)

PT_SUPPORT_PAGES = (
    "pt/about.html",
    "pt/contact.html",
    "pt/privacy.html",
    "pt/report-bug.html",
    "pt/terms.html",
)

PT_HUB_PAGES = (
    "pt/ligas/premier-league/index.html",
    "pt/ligas/la-liga/index.html",
    "pt/ligas/champions-league/index.html",
    "pt/ligas/serie-a/index.html",
    "pt/ligas/bundesliga/index.html",
    "pt/ligas/ligue-1/index.html",
    "pt/ligas/copa-do-mundo/index.html",
    "pt/ligas/europa-league/index.html",
    "pt/ligas/brasileirao/index.html",
    "pt/ligas/copa-libertadores/index.html",
    "pt/selecoes/brasil/index.html",
    "pt/selecoes/portugal/index.html",
    "pt/clubes/flamengo/index.html",
    "pt/clubes/palmeiras/index.html",
    "pt/clubes/benfica/index.html",
    "pt/clubes/porto/index.html",
    "pt/clubes/sporting-cp/index.html",
)


def _load_json(rel_path: str):
    return json.loads((REPO_ROOT / rel_path).read_text(encoding="utf-8"))


class TestPtBrLocalization(unittest.TestCase):
    """PT-BR localization parity checks matching Spanish suite depth."""

    def test_pt_i18n_dictionary_completeness_and_node_runtime(self) -> None:
        """data/i18n/pt.json must match en.json/es.json runtime keys and evaluate cleanly in Node.js."""
        en_dict = _load_json("data/i18n/en.json")
        es_dict = _load_json("data/i18n/es.json")
        pt_dict = _load_json("data/i18n/pt.json")

        self.assertEqual(pt_dict.get("locale"), "pt")

        en_runtime = en_dict["runtime"]
        es_runtime = es_dict["runtime"]
        pt_runtime = pt_dict["runtime"]

        missing_from_pt = sorted(set(en_runtime) - set(pt_runtime))
        extra_in_pt = sorted(set(pt_runtime) - set(en_runtime))
        self.assertEqual(
            missing_from_pt, [], f"Keys missing from pt.json runtime: {missing_from_pt[:20]}"
        )
        self.assertEqual(extra_in_pt, [], f"Orphan keys in pt.json runtime: {extra_in_pt[:20]}")
        self.assertEqual(set(pt_runtime), set(es_runtime))

        empty_vals = [k for k, v in pt_runtime.items() if not isinstance(v, str) or not v.strip()]
        self.assertEqual(empty_vals, [], f"Empty values in pt.json runtime: {empty_vals[:20]}")

        html_tag_vals = [k for k, v in pt_runtime.items() if "<" in v or ">" in v]
        self.assertEqual(
            html_tag_vals,
            [],
            f"Raw HTML angle brackets forbidden in pt.json runtime: {html_tag_vals[:20]}",
        )

        # Verify compiled minified PT-BR runtime and shell bundles load and translate in Node.js.
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        function evalBundle(relPath, pathname) {
          const code = fs.readFileSync(relPath, 'utf8');
          const storage = new Map();
          const sandbox = {
            window: {
              location: { pathname, search: '', hash: '', href: 'https://playmaker.best' + pathname },
            },
            document: {
              documentElement: { lang: 'pt-BR' },
              querySelector: () => null,
              querySelectorAll: () => [],
              addEventListener: () => {},
            },
            localStorage: {
              getItem: (k) => (storage.has(k) ? storage.get(k) : null),
              setItem: (k, v) => storage.set(k, String(v)),
              removeItem: (k) => storage.delete(k),
            },
            console,
          };
          sandbox.globalThis = sandbox;
          sandbox.self = sandbox;
          vm.runInNewContext(code, sandbox);
          const api = sandbox.window.FootyI18n || sandbox.FootyI18n;
          return {
            lang: api.getLang(),
            gaveUp: api.t('passport_modal_surrender_title'),
            outOfLives: api.t('passport_modal_loss_title'),
            settings: api.t('settings_title'),
          };
        }
        const full = evalBundle('games/footy-i18n.pt.min.js', '/pt/games/passport_fc.html');
        const shell = evalBundle('games/footy-i18n-shell.pt.min.js', '/pt/');
        console.log(JSON.stringify({ full, shell }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Node PT-BR bundle check failed: {res.stderr}")
        payload = json.loads(res.stdout.strip())
        self.assertEqual(payload["full"]["lang"], "pt")
        self.assertEqual(payload["full"]["gaveUp"], "DESISTIU")
        self.assertEqual(payload["full"]["outOfLives"], "SEM VIDAS!")
        self.assertTrue(payload["full"]["settings"])
        self.assertEqual(payload["shell"]["lang"], "pt")
        self.assertTrue(payload["shell"]["settings"])

    def test_pt_detect_lang_is_url_authoritative_and_ignores_localstorage(self) -> None:
        """URLs under /pt/ must always resolve to 'pt' even if localStorage stores 'en' or 'es'."""
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-i18n.pt.min.js', 'utf8');
        function detect(pathname, storedLang) {
          const sandbox = {
            window: {
              location: { pathname, search: '', hash: '', href: 'https://playmaker.best' + pathname },
            },
            document: {
              documentElement: { lang: 'pt-BR' },
              querySelector: () => null,
              querySelectorAll: () => [],
              addEventListener: () => {},
            },
            localStorage: {
              getItem: () => storedLang,
              setItem: () => {},
              removeItem: () => {},
            },
            console,
          };
          sandbox.globalThis = sandbox;
          sandbox.self = sandbox;
          vm.runInNewContext(code, sandbox);
          const api = sandbox.window.FootyI18n || sandbox.FootyI18n;
          return api.detectLang ? api.detectLang() : api.getLang();
        }
        console.log(JSON.stringify({
          ptRootEnStorage: detect('/pt/', 'en'),
          ptGameEsStorage: detect('/pt/games/top_transfers.html', 'es'),
          ptHubEnStorage: detect('/pt/ligas/brasileirao/', 'en'),
          ptArchiveEsStorage: detect('/pt/games/player_chain_d1.html', 'es'),
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Node detectLang check failed: {res.stderr}")
        payload = json.loads(res.stdout.strip())
        for key, val in payload.items():
            self.assertEqual(val, "pt", f"Expected URL-authoritative 'pt' for {key}, got {val!r}")

    def test_games_json_requires_complete_pt_metadata_for_all_12_modes(self) -> None:
        """Every live game in games.json must define complete, localized PT-BR metadata."""
        games = _load_json("games.json")
        self.assertEqual(len(games), 14)
        by_id = {g["id"]: g for g in games}
        self.assertEqual(set(by_id), set(i18n_pt.PT_PILOT_GAME_IDS))

        for gid, entry in by_id.items():
            for field in ("name_pt", "description_pt", "note_pt", "link_pt"):
                val = entry.get(field)
                self.assertTrue(
                    isinstance(val, str) and val.strip(),
                    f"games.json entry {gid!r} missing non-empty {field}",
                )
            self.assertEqual(entry["link_pt"], f"pt/games/{gid}.html")
            self.assertNotEqual(
                entry["description_pt"].strip(),
                entry["description"].strip(),
                f"games.json entry {gid!r} description_pt must be localized",
            )
            self.assertNotEqual(
                entry["note_pt"].strip(),
                entry["note"].strip(),
                f"games.json entry {gid!r} note_pt must be localized",
            )

    def test_all_12_live_games_and_7_day_archives_exist_with_pt_br_lang_and_titles(self) -> None:
        """All 96 PT-BR game and archive pages must exist with lang='pt-BR', localized titles, and og:locale."""
        checked = 0
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            for suffix in ("", *(f"_d{d}" for d in range(1, 8))):
                en_path = REPO_ROOT / "games" / f"{gid}{suffix}.html"
                pt_path = REPO_ROOT / "pt" / "games" / f"{gid}{suffix}.html"
                self.assertTrue(pt_path.is_file(), f"Missing PT-BR page: {pt_path}")

                en_html = en_path.read_text(encoding="utf-8")
                pt_html = pt_path.read_text(encoding="utf-8")

                self.assertRegex(pt_html, HTML_PT_BR_RE, f"{pt_path.name} missing lang='pt-BR'")
                self.assertRegex(
                    pt_html,
                    OG_LOCALE_PT_BR_RE,
                    f"{pt_path.name} missing og:locale pt_BR",
                )

                en_title = TITLE_RE.search(en_html)
                pt_title = TITLE_RE.search(pt_html)
                self.assertIsNotNone(pt_title, f"{pt_path.name} missing <title>")
                assert en_title is not None and pt_title is not None
                self.assertNotEqual(
                    pt_title.group(1).strip(),
                    en_title.group(1).strip(),
                    f"{pt_path.name} <title> was not localized from English",
                )
                checked += 1
        self.assertEqual(checked, 112)

    def test_all_pt_game_pages_and_archives_canonical_and_trilingual_hreflang(self) -> None:
        """All 96 PT-BR game pages must emit self-referential canonicals and 3-way hreflang links."""
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            for suffix in ("", *(f"_d{d}" for d in range(1, 8))):
                filename = f"{gid}{suffix}.html"
                pt_path = REPO_ROOT / "pt" / "games" / filename
                html = pt_path.read_text(encoding="utf-8")

                canonical_match = CANONICAL_RE.search(html)
                self.assertIsNotNone(canonical_match, f"{filename} missing canonical link")
                assert canonical_match is not None
                expected_canonical = f"{CANONICAL_ORIGIN}/pt/games/{gid}.html"
                self.assertEqual(
                    canonical_match.group(1),
                    expected_canonical,
                    f"{filename} canonical mismatch",
                )

                hreflangs = dict(HREFLANG_RE.findall(html))
                if suffix == "":
                    self.assertEqual(
                        hreflangs.get("en"),
                        f"{CANONICAL_ORIGIN}/games/{filename}",
                        f"{filename} missing/wrong en hreflang",
                    )
                    self.assertEqual(
                        hreflangs.get("es"),
                        f"{CANONICAL_ORIGIN}/es/games/{filename}",
                        f"{filename} missing/wrong es hreflang",
                    )
                    self.assertEqual(
                        hreflangs.get("pt-BR"),
                        expected_canonical,
                        f"{filename} missing/wrong pt-BR hreflang",
                    )
                    self.assertEqual(
                        hreflangs.get("x-default"),
                        f"{CANONICAL_ORIGIN}/games/{filename}",
                        f"{filename} missing/wrong x-default hreflang",
                    )

    def test_all_pt_game_pages_asset_depth_and_pt_i18n_bundle_exclusivity(self) -> None:
        """All 96 pt/games/*.html pages must resolve two-level asset depth and load only footy-i18n.pt.min.js."""
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            for suffix in ("", *(f"_d{d}" for d in range(1, 8))):
                pt_path = REPO_ROOT / "pt" / "games" / f"{gid}{suffix}.html"
                html = pt_path.read_text(encoding="utf-8")

                self.assertIn(
                    "../../games/footy-i18n.pt.min.js",
                    html,
                    f"{pt_path.name} missing ../../games/footy-i18n.pt.min.js",
                )
                self.assertNotIn(
                    "footy-i18n.en.min.js",
                    html,
                    f"{pt_path.name} must not load EN i18n bundle",
                )
                self.assertNotIn(
                    "footy-i18n.es.min.js",
                    html,
                    f"{pt_path.name} must not load ES i18n bundle",
                )
                manifest_match = MANIFEST_HREF_RE.search(html)
                self.assertIsNotNone(manifest_match, f"{pt_path.name} missing manifest link")
                assert manifest_match is not None
                resolved_manifest = urljoin(
                    f"{CANONICAL_ORIGIN}/pt/games/{pt_path.name}", manifest_match.group(1)
                )
                self.assertEqual(
                    resolved_manifest,
                    f"{CANONICAL_ORIGIN}/pt/manifest.json",
                    f"{pt_path.name} manifest must resolve to /pt/manifest.json",
                )
                self.assertIn(
                    "/assets/apple-touch-icon.png",
                    html,
                    f"{pt_path.name} missing root-relative apple-touch-icon.png",
                )

    def test_pt_language_switcher_state_across_games_hubs_and_support_pages(self) -> None:
        """PT-BR pages must expose EN and ES switcher links with setLang() hooks and lang attributes."""
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            html = (REPO_ROOT / "pt" / "games" / f"{gid}.html").read_text(encoding="utf-8")
            self.assertIn(
                f'href="/games/{gid}.html"',
                html,
                f"pt/games/{gid}.html missing EN switcher href",
            )
            self.assertIn(
                f'href="/es/games/{gid}.html"',
                html,
                f"pt/games/{gid}.html missing ES switcher href",
            )
            self.assertIn(
                "FootyI18n.setLang('en')", html, f"pt/games/{gid}.html missing setLang('en')"
            )
            self.assertIn(
                "FootyI18n.setLang('es')", html, f"pt/games/{gid}.html missing setLang('es')"
            )
            self.assertIn(
                'lang="es"', html, f"pt/games/{gid}.html missing lang='es' on ES switcher"
            )

        pt_index = (REPO_ROOT / "pt" / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="/"', pt_index)
        self.assertIn('href="/es/"', pt_index)
        self.assertIn("FootyI18n.setLang('en')", pt_index)
        self.assertIn("FootyI18n.setLang('es')", pt_index)

        for rel_path in PT_SUPPORT_PAGES:
            html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
            slug = Path(rel_path).name
            self.assertIn(f'href="/{slug}"', html, f"{rel_path} missing EN switcher link")
            self.assertIn(f'href="/es/{slug}"', html, f"{rel_path} missing ES switcher link")

    def test_pt_hub_and_support_pages_canonical_hreflang_and_legal_links(self) -> None:
        """PT-BR lobby, support pages, and hubs must declare pt-BR metadata, canonicals, and localized legal links."""
        pages_to_check = ("pt/index.html",) + PT_SUPPORT_PAGES + PT_HUB_PAGES
        for rel_path in pages_to_check:
            with self.subTest(page=rel_path):
                page_path = REPO_ROOT / rel_path
                self.assertTrue(page_path.is_file(), f"Missing PT-BR page: {rel_path}")
                html = page_path.read_text(encoding="utf-8")

                self.assertRegex(html, HTML_PT_BR_RE)
                self.assertRegex(html, OG_LOCALE_PT_BR_RE)
                manifest_match = MANIFEST_HREF_RE.search(html)
                self.assertIsNotNone(manifest_match, f"{rel_path} missing manifest link")
                assert manifest_match is not None
                resolved_manifest = urljoin(
                    f"{CANONICAL_ORIGIN}/{rel_path}", manifest_match.group(1)
                )
                self.assertEqual(
                    resolved_manifest,
                    f"{CANONICAL_ORIGIN}/pt/manifest.json",
                    f"{rel_path} manifest must resolve to /pt/manifest.json",
                )

                canonical_match = CANONICAL_RE.search(html)
                self.assertIsNotNone(canonical_match, f"{rel_path} missing canonical")
                assert canonical_match is not None
                self.assertTrue(
                    canonical_match.group(1).startswith(f"{CANONICAL_ORIGIN}/pt/"),
                    f"{rel_path} canonical must be under /pt/: {canonical_match.group(1)!r}",
                )

                hreflangs = dict(HREFLANG_RE.findall(html))
                self.assertIn("en", hreflangs, f"{rel_path} missing en hreflang")
                self.assertIn("es", hreflangs, f"{rel_path} missing es hreflang")
                self.assertIn("pt-BR", hreflangs, f"{rel_path} missing pt-BR hreflang")
                self.assertIn("x-default", hreflangs, f"{rel_path} missing x-default hreflang")

                # Legal links must point to PT-BR pages (root-absolute /pt/ or same-dir under pt/).
                if rel_path in PT_SUPPORT_PAGES:
                    self.assertRegex(
                        html,
                        r'href=["\'](?:/pt/)?privacy\.html["\']',
                        f"{rel_path} missing PT-BR privacy link",
                    )
                    self.assertRegex(
                        html,
                        r'href=["\'](?:/pt/)?terms\.html["\']',
                        f"{rel_path} missing PT-BR terms link",
                    )
                else:
                    self.assertIn(
                        'href="/pt/privacy.html"', html, f"{rel_path} missing /pt/privacy.html"
                    )
                    self.assertIn(
                        'href="/pt/terms.html"', html, f"{rel_path} missing /pt/terms.html"
                    )

    def test_pt_all_12_live_modes_have_static_day_nav_anchors(self) -> None:
        """All 12 PT-BR daily pages must ship static #nav-back-btn (_d1.html) and disabled #nav-front-btn."""
        for gid in i18n_pt.PT_PILOT_GAME_IDS:
            html = (REPO_ROOT / "pt" / "games" / f"{gid}.html").read_text(encoding="utf-8")
            self.assertRegex(
                html,
                rf'id="nav-back-btn"[^>]*href="{re.escape(gid)}_d1\.html"|href="{re.escape(gid)}_d1\.html"[^>]*id="nav-back-btn"',
                f"pt/games/{gid}.html missing static #nav-back-btn href='{gid}_d1.html'",
            )
            self.assertRegex(
                html,
                r'id="nav-front-btn"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*id="nav-front-btn"',
                f"pt/games/{gid}.html missing disabled #nav-front-btn",
            )

    def test_pt_jsonld_in_language_is_pt_br_across_all_pt_pages(self) -> None:
        """Every JSON-LD node declaring inLanguage across pt/**/*.html must specify 'pt-BR'."""
        pt_html_pages = sorted((REPO_ROOT / "pt").rglob("*.html"))
        self.assertGreaterEqual(len(pt_html_pages), 112)

        def _collect_in_languages(obj, out: list[str]) -> None:
            if isinstance(obj, dict):
                if "inLanguage" in obj:
                    val = obj["inLanguage"]
                    if isinstance(val, list):
                        out.extend(str(item) for item in val)
                    else:
                        out.append(str(val))
                for v in obj.values():
                    _collect_in_languages(v, out)
            elif isinstance(obj, list):
                for item in obj:
                    _collect_in_languages(item, out)

        bad_langs: list[tuple[str, list[str]]] = []
        for page in pt_html_pages:
            html = page.read_text(encoding="utf-8")
            langs: list[str] = []
            for raw in JSONLD_RE.findall(html):
                parsed = json.loads(raw)
                _collect_in_languages(parsed, langs)
            wrong = [lang for lang in langs if lang not in {"pt", "pt-BR"}]
            if wrong:
                bad_langs.append((page.relative_to(REPO_ROOT).as_posix(), wrong))

        self.assertEqual(
            bad_langs,
            [],
            f"Non-pt-BR inLanguage found in PT JSON-LD blocks: {bad_langs[:10]}",
        )

    def test_pt_ssr_placeholders_localized_on_more_or_less_and_player_chain(self) -> None:
        """SSR placeholders on PT-BR more_or_less and player_chain must be localized in Portuguese."""
        mol_html = (REPO_ROOT / "pt" / "games" / "more_or_less.html").read_text(encoding="utf-8")
        self.assertNotIn("Loading...", mol_html)
        self.assertIn("MAIS", mol_html)
        self.assertIn("MENOS", mol_html)

        pc_html = (REPO_ROOT / "pt" / "games" / "player_chain.html").read_text(encoding="utf-8")
        self.assertNotIn("Type player name", pc_html)
        self.assertNotIn("Search player", pc_html)

    def test_inline_route_prefetch_synced_across_templates_and_game_pages(self) -> None:
        """All 12 templates must carry empty route-prefetch markers and all EN/ES/PT game HTML pages must embed the current footy-route-prefetch.min.js without stale regex drift."""
        expected_min = (
            (REPO_ROOT / "games" / "footy-route-prefetch.min.js")
            .read_text(encoding="utf-8")
            .strip()
        )
        self.assertIn("copa-do-mundo", expected_min)
        self.assertNotIn("(?:es\\/)?games", expected_min)

        prefetch_tag_re = re.compile(
            r"<script\s+data-footy-route-prefetch>([\s\S]*?)</script>", re.I
        )
        templates = sorted((REPO_ROOT / "templates").glob("*_template.html"))
        self.assertEqual(len(templates), 14)
        for template_file in templates:
            content = template_file.read_text(encoding="utf-8")
            m = prefetch_tag_re.search(content)
            rel = template_file.relative_to(REPO_ROOT).as_posix()
            self.assertIsNotNone(m, f"Missing data-footy-route-prefetch marker in: {rel}")
            assert m is not None
            self.assertEqual(
                m.group(1),
                "",
                f"Template {rel} must keep an empty <script data-footy-route-prefetch></script> marker",
            )

        target_files = []
        for game_dir in (
            REPO_ROOT / "games",
            REPO_ROOT / "es" / "games",
            REPO_ROOT / "pt" / "games",
        ):
            target_files.extend(sorted(game_dir.glob("*.html")))

        self.assertGreater(len(target_files), 100)
        drifted: list[str] = []
        missing: list[str] = []
        for html_file in target_files:
            content = html_file.read_text(encoding="utf-8")
            m = prefetch_tag_re.search(content)
            rel = html_file.relative_to(REPO_ROOT).as_posix()
            if not m:
                missing.append(rel)
                continue
            embedded = m.group(1).strip()
            if embedded != expected_min or "(?:es\\/)?games" in embedded:
                drifted.append(rel)

        self.assertEqual(missing, [], f"Missing data-footy-route-prefetch in: {missing[:10]}")
        self.assertEqual(
            drifted,
            [],
            f"Stale data-footy-route-prefetch inline script detected in {len(drifted)} files: {drifted[:10]}",
        )


if __name__ == "__main__":
    unittest.main()
