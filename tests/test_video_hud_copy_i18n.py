#!/usr/bin/env python3
"""
tests/test_video_hud_copy_i18n.py

360-day regression test suite for centralized short-video HUD copy and
localization helpers (``scripts/nationality_utils.py`` + ``scripts/video_copy_i18n.py``):
- Zero offensive or mismatched FIFA alpha-3 codes across all 360 Career Flight days
- Spanish country localization across all geo_manager / club_locations entries
- Zero ungrammatical English prompts or ASCII/missing flag emojis across all 360 Passport FC days
- Complete Spanish YouTube descriptions with UTM links for Passport FC and Player Chain
- Zero raw competition slugs or untranslated Spanish rounds across all 360 Line'm Up days
- 100% Spanish /ES CTA coverage (including This & That footer CTA)
- Static guard banning raw nationality[:3] string slicing across video renderers
"""

from __future__ import annotations

import csv
import json
import os
import re
import sys
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.i18n_es import NATIONALITIES_ES, translate_match_round
from scripts.nationality_utils import (
    get_demonym,
    get_fifa_code,
    get_flag_emoji,
    is_known_nationality,
    load_nationality_taxonomy,
    normalize_nationality,
)
from scripts.social_config import build_utm_url
from scripts.video_copy_i18n import (
    GEO_COUNTRY_NAMES_ES,
    format_competition_name,
    format_fifa_code,
    format_linem_up_subtitle,
    format_player_fifa_badge,
    format_ugc_nationality_caption_lead,
    format_ugc_nationality_prompt_lines,
    format_ugc_youtube_description,
    format_ugc_youtube_title,
    get_cta_display_url,
    get_this_and_that_footer_btn_text,
    get_ugc_country_flag,
    is_ugc_country_entity,
    localize_country_name,
)

FORBIDDEN_OFFENSIVE_FIFA_CODES = frozenset({"NIG", "JAP", "DR ", "THE", "SPA", "NET", "IVO"})

VIDEO_RENDERER_FILES = (
    "render_career_flight_short.py",
    "render_ugc_short.py",
    "render_this_and_that_final_video.py",
    "render_arcade_short.py",
    "render_played_with_short.py",
    "render_teammates_short.py",
    "record_real_ui_short.py",
    os.path.join("scripts", "extract_linem_up_video_payload.py"),
    os.path.join("scripts", "upload_daily_shorts.py"),
)


class TestFifaCodeAndCareerFlight360Days(unittest.TestCase):
    def test_get_fifa_code_known_nations_and_edge_cases(self):
        expected = {
            "Nigeria": "NGA",
            "Japan": "JPN",
            "DR Congo": "COD",
            "Democratic Republic of the Congo": "COD",
            "Austria": "AUT",
            "China": "CHN",
            "The Gambia": "GAM",
            "Spain": "ESP",
            "Netherlands": "NED",
            "Ivory Coast": "CIV",
            "Côte d'Ivoire": "CIV",
            "England": "ENG",
            "Scotland": "SCO",
            "Wales": "WAL",
            "Northern Ireland": "NIR",
            "Switzerland": "SUI",
            "Türkiye": "TUR",
            "Korea, South": "KOR",
        }
        for raw, fifa in expected.items():
            with self.subTest(raw=raw):
                self.assertEqual(get_fifa_code(raw), fifa)
                self.assertEqual(format_fifa_code(raw, strict=True), fifa)
                self.assertNotIn(fifa, FORBIDDEN_OFFENSIVE_FIFA_CODES)

        self.assertEqual(get_fifa_code(""), "")
        self.assertEqual(get_fifa_code(None), "")
        self.assertEqual(get_fifa_code("Atlantis"), "")
        with self.assertRaises(ValueError):
            format_fifa_code("Atlantis", strict=True)

    def test_career_flight_all_360_days_fifa_badges(self):
        tax = load_nationality_taxonomy(str(ROOT_DIR))
        canon_to_fifa = {
            n["canonical_name"]: str(n["fifa_code"]).strip().upper() for n in tax["nations"]
        }

        with open(ROOT_DIR / "daily_destination_games.csv", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        by_day: dict[int, dict[str, str]] = {}
        for row in rows:
            day = int(row["game_day"])
            by_day.setdefault(day, row)

        self.assertEqual(len(by_day), 360, "Expected 360 Career Flight days")

        for day, row in sorted(by_day.items()):
            nat = row["country_of_citizenship"].strip()
            player = row["player_name"].strip()
            canon = normalize_nationality(nat)
            self.assertIn(canon, canon_to_fifa, f"Day {day}: unmapped nationality {nat!r}")
            expected_code = canon_to_fifa[canon]
            actual_code = format_fifa_code(nat, strict=True)
            self.assertEqual(actual_code, expected_code, f"Day {day} ({player}): FIFA mismatch")
            self.assertEqual(len(actual_code), 3, f"Day {day}: FIFA code must be 3 chars")
            self.assertNotIn(actual_code, FORBIDDEN_OFFENSIVE_FIFA_CODES)

            badge = format_player_fifa_badge(player, nat, strict=True)
            self.assertTrue(
                badge.endswith(f"[{expected_code}]"),
                f"Day {day}: unexpected badge {badge!r}",
            )

        # Explicit acceptance-criteria day checks
        for nigeria_day in (7, 140, 207, 267):
            badge = format_player_fifa_badge(
                by_day[nigeria_day]["player_name"],
                by_day[nigeria_day]["country_of_citizenship"],
                strict=True,
            )
            self.assertIn("[NGA]", badge, f"Day {nigeria_day} Nigeria badge failed: {badge}")
            self.assertNotIn("[NIG]", badge)

        japan_badge = format_player_fifa_badge(
            by_day[162]["player_name"],
            by_day[162]["country_of_citizenship"],
            strict=True,
        )
        self.assertIn("[JPN]", japan_badge)
        self.assertNotIn("[JAP]", japan_badge)

        dr_congo_days = [
            d
            for d, r in by_day.items()
            if normalize_nationality(r["country_of_citizenship"]) == "DR Congo"
        ]
        self.assertGreater(len(dr_congo_days), 0)
        for d in dr_congo_days:
            self.assertIn(
                "[COD]",
                format_player_fifa_badge(
                    by_day[d]["player_name"], by_day[d]["country_of_citizenship"], strict=True
                ),
            )

    def test_geo_manager_and_club_locations_countries_localize_in_spanish(self):
        geo_countries: set[str] = set()
        geo_src = (ROOT_DIR / "scripts" / "geo_manager.py").read_text(encoding="utf-8")
        for match in re.finditer(r'"country":\s*"([^"]+)"', geo_src):
            geo_countries.add(match.group(1))

        club_locs_path = ROOT_DIR / "data" / "club_locations.json"
        if club_locs_path.exists():
            with open(club_locs_path, encoding="utf-8") as fh:
                for entry in json.load(fh).values():
                    if entry.get("country"):
                        geo_countries.add(entry["country"])

        self.assertGreater(len(geo_countries), 40)
        for country in sorted(geo_countries):
            canon = normalize_nationality(country)
            self.assertTrue(
                country in NATIONALITIES_ES
                or canon in NATIONALITIES_ES
                or country in GEO_COUNTRY_NAMES_ES
                or canon in GEO_COUNTRY_NAMES_ES,
                f"geo_manager country {country!r} missing from Spanish country lookup tables",
            )
            es_name = localize_country_name(country, lang="es")
            self.assertTrue(es_name)

        self.assertEqual(localize_country_name("England", lang="es"), "Inglaterra")
        self.assertEqual(localize_country_name("Germany", lang="es"), "Alemania")
        self.assertEqual(localize_country_name("Italy", lang="es"), "Italia")
        self.assertEqual(localize_country_name("Spain", lang="es"), "España")
        self.assertEqual(localize_country_name("Monaco", lang="es"), "Mónaco")
        self.assertEqual(localize_country_name("Europe", lang="es"), "Europa")
        self.assertEqual(localize_country_name("United Kingdom", lang="es"), "Reino Unido")
        self.assertEqual(localize_country_name("China", lang="es"), "China")
        self.assertEqual(localize_country_name("England", lang="en"), "England")


class TestPassportFcAndUgc360Days(unittest.TestCase):
    def test_passport_fc_all_360_days_flags_demonyms_and_es_metadata(self):
        with open(ROOT_DIR / "daily_passport_fc_games.csv", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        step2_days: set[int] = set()
        for row in rows:
            day = int(row["game_day"])
            step = int(row["step_number"])
            club = row["club"].strip()
            nat = row["nationality"].strip()

            self.assertTrue(is_known_nationality(nat), f"Day {day} step {step}: unknown {nat!r}")
            self.assertTrue(is_ugc_country_entity(nat))

            flag = get_ugc_country_flag(nat, strict=True)
            self.assertNotEqual(flag, "🌐")
            self.assertFalse(flag.isascii(), f"Day {day}: ASCII code {flag!r} for {nat!r}")

            demonym = get_demonym(nat)
            self.assertTrue(demonym, f"Day {day}: missing demonym for {nat!r}")

            if step == 2:
                step2_days.add(day)
                line1_en, line2_en = format_ugc_nationality_prompt_lines(
                    club, nat, lang="en", strict=True
                )
                self.assertEqual(line1_en, f"Name ONE {demonym} player")
                self.assertEqual(line2_en, f"who played for {club}")

                lead_en = format_ugc_nationality_caption_lead(club, nat, lang="en", strict=True)
                self.assertEqual(lead_en, f"Name ONE {demonym} player to play for {club}")

                title_en = format_ugc_youtube_title(
                    club, nat, is_nationality=True, lang="en", strict=True
                )
                self.assertIn(f"Name ONE {demonym} player for {club}", title_en)

                line1_es, line2_es = format_ugc_nationality_prompt_lines(
                    club, nat, lang="es", strict=True
                )
                self.assertIn("Nombra UN jugador de ", line1_es)
                self.assertEqual(line2_es, f"que jugó en {club}")

                play_url_es = build_utm_url(
                    source="youtube",
                    medium="shorts",
                    campaign="passport_fc_daily",
                    game_id="passport_fc",
                    lang="es",
                    content="es",
                )
                desc_es = format_ugc_youtube_description(
                    club, nat, is_nationality=True, play_url=play_url_es, lang="es", strict=True
                )
                self.assertIn("Nombra UN jugador de ", desc_es)
                self.assertIn("https://playmaker.best/es/games/passport_fc.html", desc_es)
                self.assertIn("utm_source=youtube", desc_es)

        self.assertEqual(len(step2_days), 360, "Expected 360 Passport FC step-2 puzzles")

        # Explicit acceptance-criteria demonym & flag checks
        self.assertEqual(
            format_ugc_nationality_prompt_lines("Barcelona", "Netherlands", lang="en"),
            ("Name ONE Dutch player", "who played for Barcelona"),
        )
        self.assertEqual(
            format_ugc_nationality_prompt_lines("Milan", "Switzerland", lang="en"),
            ("Name ONE Swiss player", "who played for Milan"),
        )
        self.assertEqual(get_flag_emoji("Switzerland"), "🇨🇭")
        self.assertEqual(get_flag_emoji("Romania"), "🇷🇴")
        self.assertEqual(get_flag_emoji("Turkey"), "🇹🇷")
        self.assertEqual(get_flag_emoji("Scotland"), "🏴󠁧󠁢󠁳󠁣󠁴󠁿")


class TestLinemUp360Days(unittest.TestCase):
    def test_linem_up_all_360_days_formatted_competitions_and_spanish_rounds(self):
        with open(ROOT_DIR / "data" / "daily_linem_up_games.json", encoding="utf-8") as fh:
            games = json.load(fh)

        self.assertEqual(len(games), 360, "Expected 360 Line'm Up games")

        raw_slug_re = re.compile(r"\b[a-z0-9]+-[a-z0-9-]+\b")
        english_round_leak_re = re.compile(
            r"\b(matchday|last 16|quarter-finals|semi-finals|group [a-h]|1st leg|2nd leg|intermediate stage)\b",
            re.IGNORECASE,
        )

        for game in games:
            day = game["game_day"]
            comp_slug = game.get("competition_name", "")
            season = str(game.get("season", ""))
            match_round = game.get("round", "")

            sub_en = format_linem_up_subtitle(
                comp_slug, season=season, match_round=match_round, lang="en", strict=True
            )
            sub_es = format_linem_up_subtitle(
                comp_slug, season=season, match_round=match_round, lang="es", strict=True
            )

            self.assertFalse(
                raw_slug_re.search(sub_en),
                f"Day {day} EN subtitle leaked raw slug: {sub_en!r}",
            )
            self.assertFalse(
                raw_slug_re.search(sub_es),
                f"Day {day} ES subtitle leaked raw slug: {sub_es!r}",
            )
            self.assertFalse(
                english_round_leak_re.search(sub_es),
                f"Day {day} ES subtitle leaked English round: {sub_es!r}",
            )

        # Explicit acceptance-criteria formatting checks
        self.assertEqual(
            format_competition_name("uefa-champions-league", lang="en", strict=True),
            "UEFA Champions League",
        )
        self.assertEqual(
            format_linem_up_subtitle(
                "uefa-champions-league",
                season="2016",
                match_round="Last 16 2nd Leg",
                lang="es",
                strict=True,
            ),
            f"UEFA Champions League 2016 {translate_match_round('Last 16 2nd Leg', 'es')}",
        )
        self.assertEqual(
            format_competition_name("laliga", lang="es", strict=True),
            "LaLiga",
        )
        with self.assertRaises(ValueError):
            format_competition_name("unknown-super-cup-slug", lang="en", strict=True)


class TestCtaAndStaticGuardrails(unittest.TestCase):
    def test_bilingual_cta_urls_and_this_and_that_footer_btn(self):
        self.assertEqual(get_cta_display_url("en"), "playmaker.best")
        self.assertEqual(get_cta_display_url("es"), "playmaker.best/es")
        self.assertEqual(get_cta_display_url("en", uppercase=True), "PLAYMAKER.BEST")
        self.assertEqual(get_cta_display_url("es", uppercase=True), "PLAYMAKER.BEST/ES")

        self.assertEqual(
            get_this_and_that_footer_btn_text("en"),
            "PLAY FULL PUZZLE AT PLAYMAKER.BEST ⚽",
        )
        self.assertEqual(
            get_this_and_that_footer_btn_text("es"),
            "JUEGA EL RETO EN PLAYMAKER.BEST/ES ⚽",
        )

    def test_no_raw_nationality_slice_or_static_country_flags_in_video_pipeline(self):
        nat_slice_re = re.compile(r"nationality[^)\n]*\[:3\]")
        for rel_path in VIDEO_RENDERER_FILES:
            full_path = ROOT_DIR / rel_path
            src = full_path.read_text(encoding="utf-8")
            self.assertIsNone(
                nat_slice_re.search(src),
                f"Forbidden raw nationality[:3] slice found in {rel_path}",
            )

        ugc_src = (ROOT_DIR / "render_ugc_short.py").read_text(encoding="utf-8")
        self.assertNotIn("COUNTRY_FLAGS", ugc_src)


if __name__ == "__main__":
    unittest.main()
