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
    SURNAME_PARTICLES,
    extract_player_surname,
    format_club_display_name,
    format_competition_name,
    format_fifa_code,
    format_linem_up_subtitle,
    format_mystery_player_fifa_badge,
    format_player_fifa_badge,
    format_this_and_that_youtube_title,
    format_ugc_nationality_caption_lead,
    format_ugc_nationality_prompt_lines,
    format_ugc_youtube_title,
    get_career_flight_mystery_header,
    get_career_flight_outro_status_label,
    get_cta_display_url,
    get_this_and_that_footer_btn_text,
    get_ugc_country_flag,
    is_ugc_country_entity,
    localize_country_name,
    normalize_player_chain_entities,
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
                country in NATIONALITIES_ES or canon in NATIONALITIES_ES,
                f"geo_manager country {country!r} missing from data/i18n/es.json",
            )
            es_name = localize_country_name(country, lang="es")
            self.assertTrue(es_name)

        self.assertEqual(localize_country_name("England", lang="es"), "Inglaterra")
        self.assertEqual(localize_country_name("Germany", lang="es"), "Alemania")
        self.assertEqual(localize_country_name("Italy", lang="es"), "Italia")
        self.assertEqual(localize_country_name("Spain", lang="es"), "España")
        self.assertEqual(localize_country_name("England", lang="en"), "England")

    def test_format_club_display_name_and_career_flight_mystery_copy(self):
        expected_club_map = {
            "Zenit S-Pb": "Zenit",
            "zenit s-pb": "Zenit",
            "SH SIPG": "Shanghai Port",
            "SH Shenhua": "Shanghai Shenhua",
            "BJ Guoan": "Beijing Guoan",
            "GZ Evergrande": "Guangzhou",
            "GZ R&F": "Guangzhou City",
            "Porto": "Porto",
            "Real Madrid": "Real Madrid",
            "": "",
        }
        for raw, expected in expected_club_map.items():
            with self.subTest(club=raw):
                self.assertEqual(format_club_display_name(raw), expected)

        self.assertEqual(get_career_flight_mystery_header("en"), "GUESS THE PLAYER")
        self.assertEqual(get_career_flight_mystery_header("es"), "¿ADIVINA EL JUGADOR?")
        self.assertEqual(get_career_flight_outro_status_label("en"), "COMPLETE")
        self.assertEqual(get_career_flight_outro_status_label("es"), "COMPLETA")
        self.assertEqual(format_mystery_player_fifa_badge("Brazil", strict=True), "??? [BRA]")
        self.assertEqual(format_mystery_player_fifa_badge("Nigeria", strict=True), "??? [NGA]")
        self.assertEqual(format_mystery_player_fifa_badge(""), "???")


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

                lead_es = format_ugc_nationality_caption_lead(club, nat, lang="es", strict=True)
                self.assertIn("Nombra UN jugador de ", lead_es)
                self.assertIn(f"que jugó en {club}", lead_es)

                play_url_es = build_utm_url(
                    source="youtube",
                    medium="shorts",
                    campaign="passport_fc_daily",
                    game_id="passport_fc",
                    lang="es",
                    content="es",
                )
                self.assertIn("https://playmaker.best/es/games/passport_fc.html", play_url_es)
                self.assertIn("utm_source=youtube", play_url_es)
                self.assertIn("utm_medium=shorts", play_url_es)
                self.assertIn("utm_campaign=passport_fc_daily", play_url_es)
                self.assertIn("utm_content=es", play_url_es)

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

    def test_linem_up_types_ts_clean_outro_cta_and_mixed_forward_label(self):
        types_src = (ROOT_DIR / "video_engine" / "src" / "types.ts").read_text(encoding="utf-8")
        self.assertIn("'FORWARD FIREPOWER CLASH': 'DUELO DE ATACANTES'", types_src)
        self.assertIn("url: 'https://playmaker.best'", types_src)
        self.assertIn("url: 'https://playmaker.best/es'", types_src)
        self.assertNotIn("url: 'https://playmaker.best/games/linem_up.html'", types_src)
        self.assertNotIn("url: 'https://playmaker.best/es/games/linem_up.html'", types_src)
        self.assertIn("cleanOutroUrl", types_src)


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

    def test_no_raw_split_last_token_surname_extraction_in_video_pipeline(self):
        split_last_re = re.compile(r"\.split\(\)\[-1\]")
        for rel_path in VIDEO_RENDERER_FILES:
            full_path = ROOT_DIR / rel_path
            src = full_path.read_text(encoding="utf-8")
            self.assertIsNone(
                split_last_re.search(src),
                f"Forbidden raw .split()[-1] surname extraction found in {rel_path}",
            )


class TestThisAndThatTitles360Days(unittest.TestCase):
    def test_all_360_days_bilingual_titles_grammar_and_length(self):
        with open(ROOT_DIR / "daily_this_and_that_games.csv", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        self.assertEqual(len(rows), 360, "Expected 360 This & That puzzles")

        forbidden_en = ("for Played", "for Won", "for Represented")
        forbidden_es = ("de Jugó", "de Ganó", "de Representó")
        en_concise_count = 0
        es_concise_count = 0

        for row in rows:
            day = int(row["game_day"])
            sa_en = row["statement_a"].strip()
            sb_en = row["statement_b"].strip()
            sa_es = row["statement_a_es"].strip()
            sb_es = row["statement_b_es"].strip()

            title_en = format_this_and_that_youtube_title(sa_en, sb_en, lang="en")
            title_es = format_this_and_that_youtube_title(sa_es, sb_es, lang="es")

            self.assertLessEqual(
                len(title_en), 100, f"Day {day} EN title > 100 chars ({len(title_en)}): {title_en}"
            )
            self.assertLessEqual(
                len(title_es), 100, f"Day {day} ES title > 100 chars ({len(title_es)}): {title_es}"
            )
            self.assertTrue(
                title_en.startswith(("Name ONE player who ", "Who ")),
                f"Day {day} unexpected EN prefix: {title_en}",
            )
            self.assertTrue(
                title_es.startswith(("Nombra UN jugador que ", "¿Quién ")),
                f"Day {day} unexpected ES prefix: {title_es}",
            )
            if title_en.startswith("Who "):
                en_concise_count += 1
            if title_es.startswith("¿Quién "):
                es_concise_count += 1

            for bad in forbidden_en:
                self.assertNotIn(bad, title_en, f"Day {day} EN collision {bad!r}: {title_en}")
            for bad in forbidden_es:
                self.assertNotIn(bad, title_es, f"Day {day} ES collision {bad!r}: {title_es}")

        self.assertGreaterEqual(en_concise_count, 1)
        self.assertGreaterEqual(es_concise_count, 50)


class TestPlayerChainEntityNormalization360Days(unittest.TestCase):
    def test_all_360_step2_rows_normalize_country_first_pairs(self):
        csv.field_size_limit(max(csv.field_size_limit(), 10 * 1024 * 1024))
        with open(ROOT_DIR / "daily_player_chain_games.csv", encoding="utf-8") as fh:
            step2_rows = [r for r in csv.DictReader(fh) if int(r["step_number"]) == 2]

        self.assertEqual(len(step2_rows), 360, "Expected 360 Player Chain step-2 rows")

        country_first_count = 0
        two_club_count = 0
        day43_norm = None

        for row in step2_rows:
            day = int(row["game_day"])
            clubs = json.loads(row["active_clubs"])
            is_c0 = is_ugc_country_entity(clubs[0])
            is_c1 = len(clubs) > 1 and is_ugc_country_entity(clubs[1])

            norm = normalize_player_chain_entities(clubs)
            if day == 43:
                day43_norm = norm

            if is_c0 and not is_c1:
                country_first_count += 1
                self.assertTrue(norm["is_country"], f"Day {day} country-first missed: {clubs}")
                self.assertEqual(norm["entity_1"], clubs[1])
                self.assertEqual(norm["entity_2"], clubs[0])
                self.assertTrue(norm["flag"])
                self.assertNotEqual(norm["flag"], "🌐")
                self.assertFalse(str(norm["flag"]).isascii())

                l1_en, l2_en = format_ugc_nationality_prompt_lines(
                    str(norm["entity_1"]), str(norm["entity_2"]), lang="en", strict=True
                )
                self.assertTrue(l1_en.startswith("Name ONE "))
                self.assertEqual(l2_en, f"who played for {norm['entity_1']}")

                yt_en = format_ugc_youtube_title(
                    str(norm["entity_1"]),
                    str(norm["entity_2"]),
                    is_nationality=True,
                    lang="en",
                    strict=True,
                )
                yt_es = format_ugc_youtube_title(
                    str(norm["entity_1"]),
                    str(norm["entity_2"]),
                    is_nationality=True,
                    lang="es",
                    strict=True,
                )
                self.assertIn(str(norm["entity_1"]), yt_en)
                self.assertIn(f"en {norm['entity_1']}", yt_es)
            elif not is_c0 and not is_c1:
                two_club_count += 1
                self.assertFalse(norm["is_country"])
                self.assertEqual(norm["flag"], "")

        self.assertEqual(country_first_count, 90)
        self.assertGreater(two_club_count, 0)
        self.assertEqual(
            day43_norm,
            {
                "entity_1": "Manchester City",
                "entity_2": "Brazil",
                "is_country": True,
                "flag": "🇧🇷",
            },
        )


class TestPlayedWithCompoundSurnames365Days(unittest.TestCase):
    def test_extract_player_surname_compound_and_edge_cases(self):
        cases = {
            "David de Gea": "de Gea",
            "Virgil van Dijk": "van Dijk",
            "Kevin De Bruyne": "De Bruyne",
            "Frenkie de Jong": "de Jong",
            "Ángel Di María": "Di María",
            "Wissam Ben Yedder": "Ben Yedder",
            "Donny van de Beek": "van de Beek",
            "Ignace Van der Brempt": "Van der Brempt",
            "Micky van de Ven": "van de Ven",
            "Marc-André ter Stegen": "ter Stegen",
            "Robin Le Normand": "Le Normand",
            "Lucas Da Cunha": "Da Cunha",
            "Ben White": "White",
            "Neymar": "Neymar",
            "": "",
        }
        for full_name, expected in cases.items():
            with self.subTest(full_name=full_name):
                self.assertEqual(extract_player_surname(full_name), expected)

    def test_all_365_played_with_days_preserve_compound_surnames_under_95_chars(self):
        with open(ROOT_DIR / "daily_played_with_games.csv", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        by_day: dict[int, list[dict[str, str]]] = {}
        for row in rows:
            by_day.setdefault(int(row["game_day"]), []).append(row)

        self.assertEqual(len(by_day), 365, "Expected 365 Played With puzzles")

        compound_days = 0
        for day, day_rows in sorted(by_day.items()):
            day_rows.sort(key=lambda r: int(r["step_number"]))
            name4 = day_rows[3]["teammate_name"].strip()
            name5 = day_rows[4]["teammate_name"].strip()
            s4 = extract_player_surname(name4)
            s5 = extract_player_surname(name5)

            has_compound = any(
                len(n.split()) >= 3 and n.split()[-2].lower() in SURNAME_PARTICLES
                for n in (name4, name5)
            )
            if has_compound:
                compound_days += 1
                for n, s in ((name4, s4), (name5, s5)):
                    if len(n.split()) >= 3 and n.split()[-2].lower() in SURNAME_PARTICLES:
                        self.assertIn(
                            " ", s, f"Day {day}: compound surname truncated for {n!r}: {s!r}"
                        )

            title_en = (
                f"WHO AM I? #{day} | I played with {s4} & {s5}... Can you guess me? ⚽️ #Shorts"
            )
            title_es = f"¿QUIÉN SOY? #{day} | Jugué con {s4} y {s5}... ¿Me adivinas? ⚽️ #Shorts"
            self.assertLess(len(title_en), 95, f"Day {day} EN title >= 95 chars: {title_en}")
            self.assertLess(len(title_es), 95, f"Day {day} ES title >= 95 chars: {title_es}")

        self.assertEqual(compound_days, 42)


class TestPortugueseVideoHudCopyI18n(unittest.TestCase):
    def test_portuguese_country_names_and_career_flight_labels(self):
        self.assertEqual(localize_country_name("England", lang="pt"), "Inglaterra")
        self.assertEqual(localize_country_name("Germany", lang="pt"), "Alemanha")
        self.assertEqual(localize_country_name("Spain", lang="pt"), "Espanha")
        self.assertEqual(localize_country_name("Brazil", lang="pt"), "Brasil")
        self.assertEqual(localize_country_name("Netherlands", lang="pt"), "Países Baixos")
        self.assertEqual(localize_country_name("France", lang="pt-BR"), "França")

        self.assertEqual(get_career_flight_mystery_header("pt"), "ADIVINHE O JOGADOR")
        self.assertEqual(get_career_flight_mystery_header("pt-BR"), "ADIVINHE O JOGADOR")
        self.assertEqual(get_career_flight_outro_status_label("pt"), "COMPLETO")

    def test_portuguese_ugc_nationality_prompt_lines(self):
        line1, line2 = format_ugc_nationality_prompt_lines(
            "Barcelona", "Brazil", lang="pt", strict=True
        )
        self.assertIn("jogador", line1.lower())
        self.assertIn("Barcelona", line2)
        self.assertNotIn("Name ONE", line1)

    def test_portuguese_played_with_title_length_under_95_chars(self):
        with open(ROOT_DIR / "daily_played_with_games.csv", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        by_day: dict[int, list[dict[str, str]]] = {}
        for row in rows:
            by_day.setdefault(int(row["game_day"]), []).append(row)

        for day, day_rows in sorted(by_day.items()):
            day_rows.sort(key=lambda r: int(r["step_number"]))
            s4 = extract_player_surname(day_rows[3]["teammate_name"].strip())
            s5 = extract_player_surname(day_rows[4]["teammate_name"].strip())
            title_pt = f"QUEM SOU EU? #{day} | Joguei com {s4} e {s5}... Adivinha? ⚽️ #Shorts"
            self.assertLess(len(title_pt), 95, f"Day {day} PT title >= 95 chars: {title_pt}")


if __name__ == "__main__":
    unittest.main()
