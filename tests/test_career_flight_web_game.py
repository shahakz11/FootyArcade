"""Unit tests for the Career Flight (career_flight) daily web game."""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestCareerFlightWebGame(unittest.TestCase):
    def test_games_json_registration(self):
        games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
        cf = next((g for g in games if g["id"] == "career_flight"), None)
        self.assertIsNotNone(cf, "career_flight must be registered in games.json")
        self.assertEqual(cf["initialLives"], 5)
        self.assertEqual(cf["maxBackDays"], 7)
        self.assertEqual(cf["accentHex"], "#0284c7")
        self.assertEqual(cf["dataVariable"], "DAILY_CAREER_FLIGHT_GAME")
        self.assertEqual(cf["storageKey"], "footy_v2_career_flight")
        for field in (
            "name",
            "name_es",
            "name_pt",
            "description",
            "description_es",
            "description_pt",
        ):
            self.assertTrue(cf.get(field), f"Missing {field} on career_flight entry")

    def test_load_career_flight_chronological_and_geo_metrics(self):
        import fetch_daily
        from scripts.geo_manager import is_central_europe_fallback

        payload, _extra = fetch_daily.load_career_flight(10)
        self.assertIsInstance(payload, dict)
        self.assertEqual(payload["game_day"], 10)
        self.assertTrue(payload["player_name"])
        self.assertTrue(payload["verified_geo"])
        self.assertEqual(payload["geo_fallback_clubs"], [])
        self.assertGreaterEqual(len(payload["legs"]), 2)
        self.assertGreater(payload["total_distance_km"], 0)

        # Verify chronological ordering and geo coordinates
        for idx, leg in enumerate(payload["legs"], start=1):
            self.assertIn(leg["travel_method"], ("flight", "car"))
            self.assertGreaterEqual(leg["distance_km"], 0)
            for side in ("from_loc", "to_loc"):
                loc = leg[side]
                self.assertFalse(
                    is_central_europe_fallback(loc),
                    f"Leg {idx} {side} fell back to Central Europe default: {loc}",
                )
                self.assertTrue(loc.get("city"))
                self.assertTrue(loc.get("country"))
                self.assertTrue(loc.get("flag"))
                self.assertIsInstance(loc.get("lat"), (int, float))
                self.assertIsInstance(loc.get("lon"), (int, float))

    def test_central_europe_fallback_detection_and_filtering(self):
        import fetch_daily
        from scripts.geo_manager import is_central_europe_fallback

        self.assertTrue(
            is_central_europe_fallback(
                {"lat": 48.8566, "lon": 2.3522, "city": "Central Europe", "country": "Europe"}
            )
        )
        self.assertFalse(
            is_central_europe_fallback(
                {"lat": 48.8566, "lon": 2.3522, "city": "Paris", "country": "France"}
            )
        )

        # Synthetic row with an unknown club that triggers Central Europe fallback must be flagged
        bad_rows = [
            {
                "player_name": "Mystery Fallback FC",
                "from_club_name": "Completely Unknown Fictional Club XYZ",
                "to_club_name": "Real Madrid",
                "transfer_season": "2020/21",
                "transfer_fee": "10000000",
                "transfer_date": "2020-08-01",
                "country_of_citizenship": "Spain",
                "position": "Midfield",
                "player_id": "999999",
            }
        ]
        result, fallback_clubs = fetch_daily._build_career_flight_payload_from_rows(
            bad_rows, game_day=999
        )
        self.assertIsNotNone(result)
        self.assertFalse(result["verified_geo"])
        self.assertIn("Completely Unknown Fictional Club XYZ", fallback_clubs)
        self.assertIn("Completely Unknown Fictional Club XYZ", result["geo_fallback_clubs"])

    def test_compiled_trilingual_pages_have_no_missing_i18n_and_hide_player_name(self):
        import fetch_daily

        expected_pages = [
            ("en", ROOT / "games" / "career_flight.html", "Career Flight"),
            ("es", ROOT / "es" / "games" / "career_flight.html", "Vuelo de Carrera"),
            ("pt", ROOT / "pt" / "games" / "career_flight.html", "Voo de Carreira"),
        ]
        for lang, path, expected_title in expected_pages:
            self.assertTrue(path.exists(), f"Missing compiled page: {path}")
            html = path.read_text(encoding="utf-8")
            self.assertNotIn("{{t.", html, f"Unresolved i18n placeholder in {path}")
            self.assertIn("DAILY_CAREER_FLIGHT_GAME", html)
            self.assertIn(expected_title, html)
            self.assertIn('id="flight-map-svg"', html)
            self.assertIn("???????", html)
            self.assertIn("career_flight.min.js", html)

            # Verify dynamic _d*.html rewrite exists and no stale static _d1.._d7 files remain
            fb = json.loads((ROOT / "firebase.json").read_text(encoding="utf-8"))
            rewrites = {
                (r.get("source"), r.get("destination"))
                for r in fb.get("hosting", {}).get("rewrites", [])
                if isinstance(r, dict)
            }
            rel_url = "/" + path.relative_to(ROOT).as_posix()
            self.assertIn(
                (rel_url.replace(".html", "_d*.html"), rel_url),
                rewrites,
                f"Missing dynamic _d*.html rewrite for {rel_url}",
            )
            for d in range(1, 8):
                arch = path.with_name(f"career_flight_d{d}.html")
                self.assertFalse(arch.exists(), f"Stale static archive page: {arch}")

        # Verify puzzle payload does not render player name visibly in static HTML outside JS data
        en_html = (ROOT / "games" / "career_flight.html").read_text(encoding="utf-8")
        m = re.search(r"DAILY_CAREER_FLIGHT_GAME\s*=\s*(\{.*?\});", en_html)
        self.assertIsNotNone(m)
        payload = json.loads(m.group(1))
        visible_html = re.sub(r"<script\b[^>]*>.*?</script>", "", en_html, flags=re.S)
        self.assertNotIn(payload["player_name"], visible_html)
        loaded, _note = fetch_daily.load_career_flight(payload["game_day"])
        self.assertEqual(loaded["player_name"], payload["player_name"])

    def test_career_flight_short_utm_urls_target_career_flight_trilingually(self):
        from scripts.social_config import build_utm_url

        expected_paths = {
            "en": "https://playmaker.best/games/career_flight.html",
            "es": "https://playmaker.best/es/games/career_flight.html",
            "pt": "https://playmaker.best/pt/games/career_flight.html",
        }
        for lang, expected_prefix in expected_paths.items():
            for source, medium in (("youtube", "shorts"), ("instagram", "reels")):
                url = build_utm_url(
                    source=source,
                    medium=medium,
                    campaign="career_flight_daily",
                    game_id="career_flight",
                    lang=lang,
                )
                self.assertTrue(url.startswith(expected_prefix), f"{lang}/{source}: {url}")
                self.assertIn("utm_campaign=career_flight_daily", url)
                self.assertNotIn("transfer_destination.html", url)

        # Verify render_career_flight_short.py targets career_flight (not transfer_destination)
        short_src = (ROOT / "render_career_flight_short.py").read_text(encoding="utf-8")
        self.assertIn('game_id="career_flight"', short_src)
        self.assertIn('campaign="career_flight_daily"', short_src)
        self.assertNotIn('game_id="transfer_destination"', short_src)

    def test_trilingual_i18n_keys_parity(self):
        locales = {
            lang: json.loads((ROOT / "data" / "i18n" / f"{lang}.json").read_text(encoding="utf-8"))
            for lang in ("en", "es", "pt")
        }
        en_cf_runtime = sorted(k for k in locales["en"]["runtime"] if k.startswith("cf_"))
        en_cf_tpl = sorted(k for k in locales["en"]["templates"] if k.startswith("tpl_cf_"))
        self.assertGreaterEqual(len(en_cf_runtime), 18)
        self.assertGreaterEqual(len(en_cf_tpl), 15)
        for lang in ("es", "pt"):
            self.assertEqual(
                sorted(k for k in locales[lang]["runtime"] if k.startswith("cf_")),
                en_cf_runtime,
                f"Runtime cf_* key mismatch for {lang}",
            )
            self.assertEqual(
                sorted(k for k in locales[lang]["templates"] if k.startswith("tpl_cf_")),
                en_cf_tpl,
                f"Template tpl_cf_* key mismatch for {lang}",
            )
            self.assertIn("game_career_flight", locales[lang]["runtime"])
            self.assertIn("tagline_career_flight", locales[lang]["runtime"])

    def test_svg_map_arc_contrast_meets_wcag_aa_across_all_themes_and_contrast_modes(self):
        def extract_css_vars(css_text: str, selector_pattern: str) -> dict[str, str]:
            m = re.search(selector_pattern + r"\s*\{([^}]*)\}", css_text, flags=re.S)
            self.assertIsNotNone(m, f"Missing CSS block matching {selector_pattern}")
            return dict(re.findall(r"(--[a-z0-9-]+)\s*:\s*([^;]+?)\s*;", m.group(1)))

        def resolve_hex(val: str, shared_vars: dict[str, str]) -> str:
            val = val.strip()
            var_match = re.fullmatch(r"var\(\s*(--[a-z0-9-]+)\s*(?:,\s*([^)]+?)\s*)?\)", val)
            if var_match:
                ref_name, fallback = var_match.group(1), var_match.group(2)
                resolved = shared_vars.get(ref_name) or fallback
                self.assertIsNotNone(
                    resolved, f"Unresolved CSS variable {ref_name} with no fallback"
                )
                # Also verify the fallback itself is a valid hex if provided
                if fallback:
                    self.assertRegex(
                        fallback.strip(),
                        r"^#[0-9a-fA-F]{6}$",
                        f"Fallback for {ref_name} must be a 6-digit hex color",
                    )
                val = resolved.strip()
            self.assertRegex(val, r"^#[0-9a-fA-F]{6}$", f"Expected hex color, got {val!r}")
            return val

        def rel_luminance(hex_color: str) -> float:
            h = hex_color.lstrip("#")
            r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))

            def channel(c: float) -> float:
                return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

            return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

        def contrast_ratio(fg: str, bg: str) -> float:
            l1, l2 = sorted((rel_luminance(fg), rel_luminance(bg)), reverse=True)
            return (l1 + 0.05) / (l2 + 0.05)

        template_html = (ROOT / "templates" / "career_flight_template.html").read_text(
            encoding="utf-8"
        )
        shared_css = (ROOT / "src" / "footy-ui" / "css" / "tokens-and-base.css").read_text(
            encoding="utf-8"
        )

        base_vars = extract_css_vars(template_html, r":root")
        dark_vars = extract_css_vars(template_html, r':root\[data-theme="dark"\]')
        hc_light_vars = extract_css_vars(template_html, r':root\[data-contrast="high"\]')
        hc_dark_vars = extract_css_vars(
            template_html, r':root\[data-theme="dark"\]\[data-contrast="high"\]'
        )

        shared_hc_light = extract_css_vars(shared_css, r":root\[data-contrast='high'\]")
        shared_hc_dark = extract_css_vars(
            shared_css, r":root\[data-theme='dark'\]\[data-contrast='high'\]"
        )

        scenarios = [
            ("light", base_vars, {}),
            ("light-high-contrast", {**base_vars, **hc_light_vars}, shared_hc_light),
            ("dark", {**base_vars, **dark_vars}, {}),
            (
                "dark-high-contrast",
                {**base_vars, **dark_vars, **hc_light_vars, **hc_dark_vars},
                {**shared_hc_light, **shared_hc_dark},
            ),
        ]

        for mode, tokens, shared in scenarios:
            ocean = resolve_hex(tokens["--cf-ocean-bg"], shared)
            land = resolve_hex(tokens["--cf-land-fill"], shared)
            drive = resolve_hex(tokens["--cf-arc-drive"], shared)
            flight = resolve_hex(tokens["--cf-arc-flight"], shared)

            for arc_name, arc_hex in (("--cf-arc-drive", drive), ("--cf-arc-flight", flight)):
                for bg_name, bg_hex in (("--cf-ocean-bg", ocean), ("--cf-land-fill", land)):
                    ratio = contrast_ratio(arc_hex, bg_hex)
                    self.assertGreaterEqual(
                        ratio,
                        3.0,
                        f"{mode}: {arc_name} ({arc_hex}) vs {bg_name} ({bg_hex}) "
                        f"contrast {ratio:.2f}:1 is below WCAG 2.2 SC 1.4.11 3.0:1 minimum",
                    )

        # Ensure compiled trilingual HTML files include the updated tokens and high-contrast rules
        for rel_path in (
            "games/career_flight.html",
            "es/games/career_flight.html",
            "pt/games/career_flight.html",
        ):
            compiled = (ROOT / rel_path).read_text(encoding="utf-8")
            self.assertIn("#b45309", compiled, f"{rel_path} missing updated --cf-arc-drive")
            self.assertNotIn(
                "--cf-arc-drive:#d97706",
                re.sub(r"\s+", "", compiled),
                f"{rel_path} still contains low-contrast #d97706 --cf-arc-drive",
            )
            self.assertIn(':root[data-contrast="high"]', compiled)
            self.assertIn(':root[data-theme="dark"][data-contrast="high"]', compiled)

    def test_compiled_trilingual_map_aria_labels_are_localized(self):
        pages = [
            ("en", ROOT / "games" / "career_flight.html"),
            ("es", ROOT / "es" / "games" / "career_flight.html"),
            ("pt", ROOT / "pt" / "games" / "career_flight.html"),
        ]
        for lang, path in pages:
            locale = json.loads(
                (ROOT / "data" / "i18n" / f"{lang}.json").read_text(encoding="utf-8")
            )
            expected_title = locale["templates"]["tpl_cf_map_title"]
            expected_desc = locale["templates"]["tpl_cf_map_desc_default"]
            self.assertTrue(expected_title, f"Missing tpl_cf_map_title in {lang}.json")
            self.assertTrue(expected_desc, f"Missing tpl_cf_map_desc_default in {lang}.json")

            html = path.read_text(encoding="utf-8")
            self.assertIn(
                f'aria-label="{expected_title}"',
                html,
                f"{path} missing localized map section aria-label",
            )
            self.assertIn(
                f'<title id="flight-map-title">{expected_title}</title>',
                html,
                f"{path} missing localized #flight-map-title",
            )
            self.assertIn(
                f'<desc id="flight-map-desc">{expected_desc}</desc>',
                html,
                f"{path} missing localized #flight-map-desc",
            )
            if lang in ("es", "pt"):
                self.assertNotIn(
                    'aria-label="Career Flight Map"',
                    html,
                    f"{path} must not hardcode English map section aria-label",
                )
                self.assertNotIn(
                    '<title id="flight-map-title">Career Flight Map</title>',
                    html,
                    f"{path} must not hardcode English #flight-map-title",
                )


if __name__ == "__main__":
    unittest.main()
