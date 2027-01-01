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

    def test_expansion_pool_supports_player_career_stats_summary(self):
        import fetch_daily

        pool = fetch_daily.get_career_flight_expansion_pool(min_clubs=3)
        self.assertGreater(len(pool), 1000)
        sample = pool[0]
        self.assertTrue(sample["player_name"])
        self.assertGreaterEqual(len(sample["clubs"]), 3)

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


if __name__ == "__main__":
    unittest.main()
