import os
import re
import unittest

import scripts.build_geo_surfaces as build_geo_surfaces
import scripts.i18n_es as i18n_es
import scripts.i18n_locale as i18n_locale
import scripts.i18n_pt as i18n_pt

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestLocaleRegistryAndTemplates(unittest.TestCase):
    def test_locales_registry_schema_and_catalogs(self):
        reg = i18n_locale.load_locales_registry()
        self.assertEqual(reg.get("defaultLocale"), "en")
        codes = i18n_locale.get_supported_locales()
        self.assertEqual(list(codes), ["en", "es", "pt"])

        for code in codes:
            cfg = i18n_locale.get_locale_config(code)
            self.assertIn("hreflang", cfg)
            self.assertIn("htmlLang", cfg)
            self.assertIn("ogLocale", cfg)
            self.assertIn("activeGames", cfg)
            self.assertIn(cfg.get("dir"), ("ltr", "rtl"), f"Locale {code} must declare dir ltr|rtl")
            if code in ("en", "es", "pt"):
                self.assertEqual(cfg.get("dir"), "ltr")
            cat = i18n_locale.load_locale_catalog(code)
            self.assertIn("runtime", cat)
            self.assertIn("templates", cat)
            self.assertGreaterEqual(len(cat["runtime"]), 600)
            self.assertGreaterEqual(len(cat["templates"]), 250)

    def test_render_template_i18n_fail_fast_on_missing_or_unrendered_keys(self):
        html = "<button>{{t.tpl_share_btn}}</button>"
        rendered_en = i18n_locale.render_template_i18n(html, "en")
        self.assertEqual(rendered_en, "<button>SHARE</button>")
        rendered_es = i18n_locale.render_template_i18n(html, "es")
        self.assertEqual(rendered_es, "<button>COMPARTIR</button>")
        rendered_pt = i18n_locale.render_template_i18n(html, "pt")
        self.assertEqual(rendered_pt, "<button>COMPARTILHAR</button>")

        with self.assertRaises(KeyError):
            i18n_locale.render_template_i18n("<p>{{t.nonexistent_placeholder_xyz}}</p>", "en")

        with self.assertRaises(ValueError):
            i18n_locale.render_template_i18n("<p>{{t.bad key}}</p>", "en")

    def test_all_templates_render_cleanly_for_all_locales(self):
        templates_dir = os.path.join(ROOT_DIR, "templates")
        template_files = []
        for fname in sorted(os.listdir(templates_dir)):
            if fname.endswith("_template.html"):
                template_files.append(os.path.join(templates_dir, fname))
        partials_dir = os.path.join(templates_dir, "partials")
        for fname in sorted(os.listdir(partials_dir)):
            if fname.endswith(".html"):
                template_files.append(os.path.join(partials_dir, fname))

        self.assertEqual(len(template_files), 16)
        placeholder_re = re.compile(r"\{\{t\.[^}]+\}\}")

        for tpath in template_files:
            with open(tpath, encoding="utf-8") as f:
                raw = f.read()
            for loc in i18n_locale.get_supported_locales():
                rendered = i18n_locale.render_template_i18n(raw, loc)
                self.assertIsNone(
                    placeholder_re.search(rendered),
                    f"Unrendered placeholder in {tpath} for locale {loc}",
                )

    def test_i18n_es_and_pt_shims_delegate_to_i18n_locale(self):
        self.assertEqual(
            i18n_es.translate_nationality("Germany"),
            i18n_locale.translate_nationality("Germany", "es"),
        )
        self.assertEqual(
            i18n_pt.translate_nationality_pt("Germany"),
            i18n_locale.translate_nationality("Germany", "pt"),
        )
        self.assertEqual(
            i18n_es.translate_position("Goalkeeper"),
            i18n_locale.translate_position("Goalkeeper", "es"),
        )
        self.assertEqual(
            i18n_pt.translate_position_pt("Goalkeeper"),
            i18n_locale.translate_position("Goalkeeper", "pt"),
        )
        self.assertEqual(
            i18n_es.translate_match_round("Quarter-Finals 1st leg"),
            i18n_locale.translate_match_round("Quarter-Finals 1st leg", "es"),
        )
        self.assertEqual(
            i18n_pt.translate_match_round_pt("Quarter-Finals 1st leg"),
            i18n_locale.translate_match_round("Quarter-Finals 1st leg", "pt"),
        )

    def test_robots_and_llms_registry_parity(self):
        robots_path = os.path.join(ROOT_DIR, "robots.txt")
        with open(robots_path, encoding="utf-8") as f:
            robots_txt = f.read()
        self.assertEqual(robots_txt, build_geo_surfaces.render_robots_txt(ROOT_DIR))
        for expected in (
            "Allow: /pt/manifest.json",
            "Allow: /pt/games/*.html$",
            "Allow: /pt/ligas/*/$",
            "Allow: /pt/clubes/*/$",
            "Allow: /pt/selecoes/*/$",
        ):
            self.assertIn(expected, robots_txt)

        llms_path = os.path.join(ROOT_DIR, "llms.txt")
        with open(llms_path, encoding="utf-8") as f:
            llms_txt = f.read()
        self.assertLessEqual(len(llms_txt.encode("utf-8")), 10240)
        self.assertIn("| **Artilheiros** | 6 Vidas |", llms_txt)
        self.assertIn("| **Mais ou Menos** | 5 Vidas |", llms_txt)

    def test_unified_glossaries_retire_legacy_files_and_cover_all_230_nations(self):
        import json

        for legacy in ("i18n_es_glossary.json", "i18n_pt_glossary.json"):
            self.assertFalse(
                os.path.exists(os.path.join(ROOT_DIR, "data", legacy)),
                f"Legacy glossary data/{legacy} must be retired",
            )

        with open(
            os.path.join(ROOT_DIR, "data", "nationality_taxonomy.json"), encoding="utf-8"
        ) as f:
            taxonomy = json.load(f)
        nations = taxonomy["nations"]
        self.assertEqual(len(nations), 230)

        for loc in ("es", "pt"):
            glossary = i18n_locale.load_locale_glossary(loc)
            for required_section in (
                "anyone_but_patterns",
                "demonyms_en_to_locale",
                "match_round_patterns",
                "demonyms_by_country",
            ):
                self.assertTrue(
                    glossary.get(required_section),
                    f"data/i18n/{loc}.json missing glossary.{required_section}",
                )
            maps = i18n_locale.get_glossary_maps(loc)
            nats = maps["nationalities"]
            dems = maps["demonyms_by_country"]
            missing_nats = [n["canonical_name"] for n in nations if n["canonical_name"] not in nats]
            missing_dems = [n["canonical_name"] for n in nations if n["canonical_name"] not in dems]
            self.assertEqual(
                missing_nats,
                [],
                f"Missing {len(missing_nats)} country names in data/i18n/{loc}.json: {missing_nats[:10]}",
            )
            self.assertEqual(
                missing_dems,
                [],
                f"Missing {len(missing_dems)} demonyms in data/i18n/{loc}.json: {missing_dems[:10]}",
            )


if __name__ == "__main__":
    unittest.main()
