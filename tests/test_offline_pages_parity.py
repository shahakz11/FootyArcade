"""Parity tests for generated bilingual offline fallback pages.

Verifies that:
1. ``offline.html`` and ``es/offline.html`` match rendered output from
   ``templates/offline/offline.html`` via ``scripts/build_offline_pages.py``.
2. Rendered pages contain zero unreplaced ``{{...}}`` placeholders.
3. Both offline pages remain completely self-contained with zero external
   network dependencies (fonts, scripts, stylesheets, or remote URLs).
4. Spanish offline recovery paths and metadata (``manifest.json``,
   ``../assets/apple-touch-icon.png``, ``name_es``, ``/es``, ``/es/games/``)
   are preserved verbatim.
5. ``generate_offline_pages`` deterministically writes both files into a
   temporary output directory.
"""

from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from scripts import build_offline_pages
from scripts.build_league_mode_pages import (
    LEAGUE_META,
    PROMOTED_LEAGUE_MODE_PAIRS,
    PROMOTED_MODES,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
EXTERNAL_URL_RE = re.compile(r"https?://", re.IGNORECASE)
EXTERNAL_SCRIPT_RE = re.compile(r"<script\b[^>]*\bsrc=", re.IGNORECASE)
EXTERNAL_STYLESHEET_RE = re.compile(r'<link\b[^>]*\brel=["\']stylesheet["\']', re.IGNORECASE)
LEAGUE_SCANNER_RE = re.compile(r"const lm=p\.match\((/\^.*?\$/)\);")


def _extract_league_scanner_regex(html: str) -> re.Pattern[str]:
    """Extract the JS league scanner regex literal from rendered offline HTML."""
    match = LEAGUE_SCANNER_RE.search(html)
    if not match:
        raise AssertionError("Could not find league scanner regex in offline HTML")
    js_literal = match.group(1)
    assert js_literal.startswith("/") and js_literal.endswith("/")
    pattern = js_literal[1:-1].replace(r"\/", "/")
    return re.compile(pattern)


class TestOfflinePagesParity(unittest.TestCase):
    def test_template_lives_outside_game_template_globs(self):
        template_path = ROOT_DIR / build_offline_pages.TEMPLATE_REL_PATH
        self.assertTrue(template_path.is_file(), f"Missing template: {template_path}")
        self.assertEqual(template_path.parent.name, "offline")
        self.assertFalse(
            template_path.name.endswith("_template.html"),
            "Offline template must not match templates/*_template.html",
        )

    def test_committed_offline_pages_match_rendered_template(self):
        template_text = build_offline_pages.load_offline_template(ROOT_DIR)
        for locale, rel_path in build_offline_pages.LOCALE_OUTPUT_PATHS.items():
            expected = build_offline_pages.render_offline_page(locale, template_text=template_text)
            actual = (ROOT_DIR / rel_path).read_text(encoding="utf-8")
            self.assertEqual(
                actual,
                expected,
                f"{rel_path} is out of sync with {build_offline_pages.TEMPLATE_REL_PATH}. "
                "Run `python3 scripts/build_offline_pages.py` to regenerate.",
            )

    def test_rendered_pages_have_no_unreplaced_placeholders(self):
        template_text = build_offline_pages.load_offline_template(ROOT_DIR)
        for locale in build_offline_pages.LOCALE_CONFIGS:
            rendered = build_offline_pages.render_offline_page(locale, template_text=template_text)
            self.assertEqual(
                build_offline_pages.PLACEHOLDER_RE.findall(rendered),
                [],
                f"Unreplaced placeholders found in {locale} offline page",
            )
            self.assertNotIn("{{", rendered)
            self.assertNotIn("}}", rendered)

    def test_offline_pages_have_zero_external_dependencies(self):
        for locale, rel_path in build_offline_pages.LOCALE_OUTPUT_PATHS.items():
            html = (ROOT_DIR / rel_path).read_text(encoding="utf-8")
            self.assertNotIn(
                "fonts.googleapis.com",
                html,
                f"{rel_path} ({locale}) must not reference Google Fonts",
            )
            self.assertNotIn(
                "fonts.gstatic.com",
                html,
                f"{rel_path} ({locale}) must not reference fonts.gstatic.com",
            )
            self.assertIsNone(
                EXTERNAL_SCRIPT_RE.search(html),
                f"{rel_path} ({locale}) must not load external scripts",
            )
            self.assertIsNone(
                EXTERNAL_STYLESHEET_RE.search(html),
                f"{rel_path} ({locale}) must not load external stylesheets",
            )
            self.assertEqual(
                EXTERNAL_URL_RE.findall(html),
                [],
                f"{rel_path} ({locale}) must not contain external http(s) URLs",
            )

    def test_spanish_offline_recovery_and_metadata_preserved(self):
        en_html = (ROOT_DIR / "offline.html").read_text(encoding="utf-8")
        self.assertIn('<html lang="en">', en_html)
        self.assertIn('<link rel="manifest" href="/manifest.json"/>', en_html)
        self.assertIn(
            '<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"/>',
            en_html,
        )
        self.assertIn(
            r"const m=p.match(/^\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/);",
            en_html,
        )
        self.assertIn(
            f"const lm=p.match({build_offline_pages.LOCALE_CONFIGS['en']['LEAGUE_PATH_REGEX']});",
            en_html,
        )
        self.assertIn(
            "if(mid&&((lg!=='world-cup'&&lg!=='mundial')||mid!=='club_connect')){",
            en_html,
        )

        self.assertNotIn("ca.match('/games.json')", en_html)
        self.assertIn('"top_transfers":"Top Transfers"', en_html)
        self.assertIn('"club_connect":"Club Connect"', en_html)

        es_html = (ROOT_DIR / "es" / "offline.html").read_text(encoding="utf-8")
        self.assertIn('<html lang="es">', es_html)
        self.assertIn('<link rel="manifest" href="/es/manifest.json"/>', es_html)
        self.assertIn(
            '<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"/>',
            es_html,
        )
        self.assertIn("'es')", es_html)
        self.assertNotIn("ca.match('/games.json')", es_html)
        self.assertIn('"top_transfers":"Top Fichajes"', es_html)
        self.assertIn('"club_connect":"Conexión de Clubes"', es_html)
        self.assertIn("if(p==='/es/'||p==='/es'||p==='/es/index.html')hl=1;", es_html)
        self.assertIn(
            r"const m=p.match(/^\/es\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/);",
            es_html,
        )
        self.assertIn(
            r"if(!d||!G[id])G[id]='/es/games/'+id+d+'.html';",
            es_html,
        )
        self.assertIn(
            f"const lm=p.match({build_offline_pages.LOCALE_CONFIGS['es']['LEAGUE_PATH_REGEX']});",
            es_html,
        )
        self.assertIn(
            "if(mid&&((lg!=='world-cup'&&lg!=='mundial')||mid!=='club_connect')){",
            es_html,
        )
        self.assertIn('"mundial":"Mundial"', es_html)
        self.assertIn('"world-cup":"Mundial"', es_html)
        self.assertIn('"la-liga":"LaLiga"', es_html)

        pt_html = (ROOT_DIR / "pt" / "offline.html").read_text(encoding="utf-8")
        self.assertIn('<html lang="pt-BR">', pt_html)
        self.assertIn('<link rel="manifest" href="/pt/manifest.json"/>', pt_html)
        self.assertIn(
            '<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"/>',
            pt_html,
        )
        self.assertIn("'pt-BR')", pt_html)
        self.assertIn("Você Está Sem Conexão", pt_html)
        self.assertIn('"top_transfers":"Top Transferências"', pt_html)
        self.assertIn('"top_scorers":"Artilheiros"', pt_html)
        self.assertIn('"linem_up":"Escalação"', pt_html)
        for drifted in ("Maiores Transferências", "Maiores Artilheiros", "Escalação Histórica"):
            self.assertNotIn(drifted, pt_html)

        # 3-way sibling links in language switcher row and footer across all 3 locales.
        self.assertIn('href="/es/offline.html"', en_html)
        self.assertIn('href="/pt/offline.html"', en_html)
        self.assertIn('href="/es/"', en_html)
        self.assertIn('href="/pt/"', en_html)

        self.assertIn('href="/offline.html"', es_html)
        self.assertIn('href="/pt/offline.html"', es_html)
        self.assertIn('href="/"', es_html)
        self.assertIn('href="/pt/"', es_html)

        self.assertIn('href="/offline.html"', pt_html)
        self.assertIn('href="/es/offline.html"', pt_html)
        self.assertIn('href="/"', pt_html)
        self.assertIn('href="/es/"', pt_html)
        self.assertIn("if(p==='/pt/'||p==='/pt'||p==='/pt/index.html')hl=1;", pt_html)
        self.assertIn(
            r"const m=p.match(/^\/pt\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/);",
            pt_html,
        )
        self.assertIn(
            r"if(!d||!G[id])G[id]='/pt/games/'+id+d+'.html';",
            pt_html,
        )
        self.assertIn(
            f"const lm=p.match({build_offline_pages.LOCALE_CONFIGS['pt']['LEAGUE_PATH_REGEX']});",
            pt_html,
        )
        self.assertIn("lg==='copa-do-mundo'&&lm[2]==='conexao-de-clubes'?'':", pt_html)
        self.assertIn('"brasileirao":"Brasileirão Série A"', pt_html)
        self.assertIn('"copa-libertadores":"Copa Libertadores"', pt_html)
        self.assertIn('"copa-do-mundo":"Copa do Mundo"', pt_html)
        self.assertIn('"world-cup":"Copa do Mundo"', pt_html)
        self.assertIn('"champions-league":"Liga dos Campeões"', pt_html)
        self.assertIn('"europa-league":"Liga Europa"', pt_html)
        for pt_slug in build_offline_pages._PT_MODE_SLUGS.values():
            self.assertIn(f'"{pt_slug}":', pt_html)
        for mode in PROMOTED_MODES:
            self.assertNotIn(
                f'"{mode["slug_es"]}":',
                pt_html,
                f"pt/offline.html must not embed Spanish mode slug {mode['slug_es']!r}",
            )

    def test_rendered_league_scanners_match_all_promoted_routes_and_exclude_hubs(self):
        en_html = (ROOT_DIR / "offline.html").read_text(encoding="utf-8")
        es_html = (ROOT_DIR / "es" / "offline.html").read_text(encoding="utf-8")
        pt_html = (ROOT_DIR / "pt" / "offline.html").read_text(encoding="utf-8")
        en_regex = _extract_league_scanner_regex(en_html)
        es_regex = _extract_league_scanner_regex(es_html)
        pt_regex = _extract_league_scanner_regex(pt_html)

        self.assertEqual(len(PROMOTED_MODES), 12)
        self.assertEqual(len(PROMOTED_LEAGUE_MODE_PAIRS), 95)

        matched_en = 0
        matched_es = 0
        for pair in PROMOTED_LEAGUE_MODE_PAIRS:
            en_path = pair["en_path"]
            es_path = pair["es_path"]

            for variant in (en_path, f"{en_path}index.html", en_path.rstrip("/")):
                m_en = en_regex.match(variant)
                self.assertIsNotNone(m_en, f"EN scanner failed to match {variant}")
                self.assertEqual(m_en.group(1), pair["league_slug"])
                self.assertEqual(m_en.group(2), pair["slug_en"])
            self.assertIsNone(es_regex.match(en_path), f"ES scanner should not match {en_path}")
            matched_en += 1

            expected_es_league = (
                "mundial" if pair["league_slug"] == "world-cup" else pair["league_slug"]
            )
            for variant in (es_path, f"{es_path}index.html", es_path.rstrip("/")):
                m_es = es_regex.match(variant)
                self.assertIsNotNone(m_es, f"ES scanner failed to match {variant}")
                self.assertEqual(m_es.group(1), expected_es_league)
                self.assertEqual(m_es.group(2), pair["slug_es"])
            self.assertIsNone(en_regex.match(es_path), f"EN scanner should not match {es_path}")
            matched_es += 1

        self.assertEqual(matched_en + matched_es, 190)

        # Hub pages must never match the League Mode route scanners.
        hub_paths_en = ["/leagues/", "/leagues/index.html"] + [
            path
            for meta in LEAGUE_META.values()
            for path in (meta["hub_en"], f"{meta['hub_en']}index.html")
        ]
        for hub in hub_paths_en:
            self.assertIsNone(en_regex.match(hub), f"EN scanner must exclude hub {hub}")

        hub_paths_es = ["/es/ligas/", "/es/ligas/index.html"] + [
            path
            for meta in LEAGUE_META.values()
            for path in (meta["hub_es"], f"{meta['hub_es']}index.html")
        ]
        for hub in hub_paths_es:
            self.assertIsNone(es_regex.match(hub), f"ES scanner must exclude hub {hub}")

        matched_pt = 0
        pt_league_slugs_for_promoted = [
            "copa-do-mundo" if pair["league_slug"] == "world-cup" else pair["league_slug"]
            for pair in PROMOTED_LEAGUE_MODE_PAIRS
        ]
        pt_promoted_routes: list[tuple[str, str, str]] = [
            (
                f"/pt/ligas/{pt_league}/{build_offline_pages._PT_MODE_SLUGS[pair['game_id']]}/",
                pt_league,
                build_offline_pages._PT_MODE_SLUGS[pair["game_id"]],
            )
            for pair, pt_league in zip(PROMOTED_LEAGUE_MODE_PAIRS, pt_league_slugs_for_promoted)
        ]
        for latam_league in ("brasileirao", "copa-libertadores"):
            for mode in PROMOTED_MODES:
                pt_mode_slug = build_offline_pages._PT_MODE_SLUGS[mode["game_id"]]
                pt_promoted_routes.append(
                    (f"/pt/ligas/{latam_league}/{pt_mode_slug}/", latam_league, pt_mode_slug)
                )

        self.assertEqual(len(pt_promoted_routes), 95 + 24)
        for pt_path, expected_league, expected_mode in pt_promoted_routes:
            for variant in (pt_path, f"{pt_path}index.html", pt_path.rstrip("/")):
                m_pt = pt_regex.match(variant)
                self.assertIsNotNone(m_pt, f"PT scanner failed to match {variant}")
                self.assertEqual(m_pt.group(1), expected_league)
                self.assertEqual(m_pt.group(2), expected_mode)
            self.assertIsNone(en_regex.match(pt_path), f"EN scanner should not match {pt_path}")
            self.assertIsNone(es_regex.match(pt_path), f"ES scanner should not match {pt_path}")
            matched_pt += 1

        self.assertEqual(matched_pt, len(pt_promoted_routes))
        for pair in PROMOTED_LEAGUE_MODE_PAIRS:
            self.assertIsNone(
                pt_regex.match(pair["en_path"]),
                f"PT scanner should not match EN path {pair['en_path']}",
            )
            self.assertIsNone(
                pt_regex.match(pair["es_path"]),
                f"PT scanner should not match ES path {pair['es_path']}",
            )

        pt_hub_leagues = sorted(
            {
                "copa-do-mundo" if slug == "world-cup" else slug
                for slug in LEAGUE_META
            }
            | {"world-cup", "brasileirao", "copa-libertadores"}
        )
        hub_paths_pt = ["/pt/ligas/", "/pt/ligas/index.html"] + [
            path
            for league_slug in pt_hub_leagues
            for path in (
                f"/pt/ligas/{league_slug}/",
                f"/pt/ligas/{league_slug}/index.html",
            )
        ]
        for hub in hub_paths_pt:
            self.assertIsNone(pt_regex.match(hub), f"PT scanner must exclude hub {hub}")

    def test_generate_offline_pages_writes_both_locales_to_temp_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            outputs = build_offline_pages.generate_offline_pages(
                root_dir=tmp_root,
                template_root_dir=ROOT_DIR,
            )
            self.assertEqual(set(outputs.keys()), {"en", "es", "pt"})
            for locale, rel_path in build_offline_pages.LOCALE_OUTPUT_PATHS.items():
                written_path = Path(outputs[locale])
                self.assertEqual(written_path, tmp_root / rel_path)
                self.assertTrue(written_path.is_file())
                self.assertEqual(
                    written_path.read_text(encoding="utf-8"),
                    (ROOT_DIR / rel_path).read_text(encoding="utf-8"),
                )


if __name__ == "__main__":
    unittest.main()
