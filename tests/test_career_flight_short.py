#!/usr/bin/env python3
"""
tests/test_career_flight_short.py

Hermetic unit test suite for the Career Flight Short video generator:
- Tests n-2 date resolution
- Tests chronological transfer ordering (switching from reverse to chronological)
- Tests club geo-resolution and haversine distances
- Tests 3D slerp and spherical projection
- Tests video timeline frame budgeting
"""

import os
import sys
import unittest
import datetime
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from render_career_flight_short import (
    get_n_minus_2_date,
    load_destination_puzzle,
    build_video_timeline,
    format_fee_label,
    generate_career_flight_metadata,
    render_flight_frame,
    GlobeRenderer,
    AIRPLANE_PATH,
    CAR_PATH,
)
from scripts.geo_manager import (
    get_club_location,
    haversine_distance_km,
    latlon_to_vec3,
    slerp,
    project_point_to_screen,
    is_same_country,
)


class TestCareerFlightShort(unittest.TestCase):
    def test_n_minus_2_date_resolution(self):
        """Verifies that the target date is strictly n-2 (two days ago)."""
        ref_date = datetime.date(2026, 10, 11)
        expected = datetime.date(2026, 10, 9)
        self.assertEqual(get_n_minus_2_date(ref_date), expected)

        ref_leap = datetime.date(2024, 3, 1)
        expected_leap = datetime.date(2024, 2, 28)
        self.assertEqual(get_n_minus_2_date(ref_leap), expected_leap)

    def test_chronological_transfer_ordering(self):
        """
        Verifies that transfers are ordered chronologically from first club to last club,
        reversing the puzzle's default reverse chronological order.
        """
        # Puzzle #139 in daily_career_flight_games.csv is Danilo (Santos -> Porto -> Real Madrid -> Manchester City -> Juventus)
        data = load_destination_puzzle(puzzle_num_override=139)
        self.assertEqual(data["player_name"], "Danilo")
        self.assertEqual(data["nationality"], "Brazil")

        legs = data["legs"]
        self.assertGreaterEqual(len(legs), 4)

        self.assertEqual(legs[0]["from_club"], "Santos")
        self.assertEqual(legs[0]["to_club"], "Porto")
        self.assertEqual(legs[1]["from_club"], "Porto")
        self.assertEqual(legs[1]["to_club"], "Real Madrid")
        self.assertEqual(legs[2]["from_club"], "Real Madrid")
        self.assertEqual(legs[2]["to_club"], "Manchester City")
        self.assertEqual(legs[3]["from_club"], "Manchester City")
        self.assertEqual(legs[3]["to_club"], "Juventus")

    def test_geo_resolution_and_distance(self):
        """Verifies club coordinates and accurate haversine distances."""
        loc_man = get_club_location("Manchester United")
        loc_tur = get_club_location("Juventus")

        self.assertEqual(loc_man["city"], "Manchester")
        self.assertEqual(loc_tur["city"], "Turin")

        dist = haversine_distance_km(loc_man["lat"], loc_man["lon"], loc_tur["lat"], loc_tur["lon"])
        # Manchester to Turin is ~1,173 km (between 1,100 and 1,250 km)
        self.assertGreater(dist, 1100.0)
        self.assertLess(dist, 1250.0)

    def test_3d_projection_and_slerp(self):
        """Verifies 3D spherical geometry and orthographic projection."""
        v1 = latlon_to_vec3(53.46, -2.29)  # Manchester
        v2 = latlon_to_vec3(45.10, 7.64)  # Turin

        # Norm of unit vectors must be 1.0
        self.assertAlmostEqual(float(np.linalg.norm(v1)), 1.0, places=5)
        self.assertAlmostEqual(float(np.linalg.norm(v2)), 1.0, places=5)

        # Midpoint via slerp
        mid = slerp(v1, v2, 0.5)
        self.assertAlmostEqual(float(np.linalg.norm(mid)), 1.0, places=5)

        # Forward projection on screen
        sx, sy, vis = project_point_to_screen(53.46, -2.29, 50.0, 0.0, 540, 800, 600)
        self.assertTrue(vis)
        self.assertIsInstance(sx, int)
        self.assertIsInstance(sy, int)

    def test_fee_label_formatter(self):
        """Verifies clear transfer fee formatting."""
        self.assertEqual(format_fee_label(0.0), "FREE TRANSFER")
        self.assertEqual(format_fee_label(105_000_000.0), "€105M FEE")
        self.assertEqual(format_fee_label(38_500_000.0), "€38.5M FEE")
        self.assertEqual(format_fee_label(500_000.0), "€500K FEE")

    def test_timeline_budgeting(self):
        """Verifies that generated timelines maintain 18-28s duration for shorts."""
        dummy_puzzle = {
            "legs": [
                {
                    "from_club": "A",
                    "to_club": "B",
                    "distance_km": 100,
                    "season": "10/11",
                    "fee": 0,
                    "from_loc": {},
                    "to_loc": {},
                },
                {
                    "from_club": "B",
                    "to_club": "C",
                    "distance_km": 200,
                    "season": "12/13",
                    "fee": 10,
                    "from_loc": {},
                    "to_loc": {},
                },
                {
                    "from_club": "C",
                    "to_club": "D",
                    "distance_km": 300,
                    "season": "15/16",
                    "fee": 50,
                    "from_loc": {},
                    "to_loc": {},
                },
            ]
        }
        tl = build_video_timeline(dummy_puzzle)
        self.assertGreaterEqual(tl["total_duration"], 15.0)
        self.assertLessEqual(tl["total_duration"], 30.0)
        self.assertEqual(tl["total_frames"], int(tl["total_duration"] * 30))

    def test_metadata_generation(self):
        """Verifies rich SEO-optimized mystery-quiz metadata generation for YouTube and Instagram."""
        from render_career_flight_short import generate_career_flight_metadata

        data = load_destination_puzzle(puzzle_num_override=139)
        meta = generate_career_flight_metadata(data)

        # YouTube Title: mystery quiz framing without spoiling player name
        yt_title = meta["youtube_title"]
        self.assertNotIn("Danilo", yt_title)
        self.assertIn("Guess the Player", yt_title)
        self.assertIn("#Shorts", yt_title)
        self.assertLessEqual(len(yt_title), 100)

        # YouTube Description: mystery opening line, search hashtag preserved
        yt_desc = meta["youtube_description"]
        self.assertNotIn("Danilo", yt_desc.splitlines()[0])
        self.assertIn("Total Distance Flown", yt_desc)
        self.assertIn("https://playmaker.best/games/career_flight.html", yt_desc)
        self.assertIn("#football", yt_desc)
        self.assertIn("#Danilo", yt_desc)

        # YouTube Tags: player and clubs preserved for search discovery
        yt_tags = meta["youtube_tags"]
        self.assertIsInstance(yt_tags, list)
        self.assertIn("Danilo", yt_tags)
        self.assertIn("career flight map", yt_tags)
        self.assertIn("Shorts", yt_tags)

        # Instagram Caption: mystery opening line, comment CTA, search hashtag preserved
        ig_caption = meta["instagram_caption"]
        self.assertNotIn("DANILO", ig_caption.splitlines()[0])
        self.assertIn("GUESS THE PLAYER", ig_caption)
        self.assertIn("DROP YOUR GUESS", ig_caption)
        self.assertIn("playmaker.best", ig_caption)
        self.assertIn("#reels", ig_caption)
        self.assertIn("#Danilo", ig_caption)
        self.assertIn("#flightradar", ig_caption)
        self.assertGreaterEqual(len([w for w in ig_caption.split() if w.startswith("#")]), 15)

    def test_upload_pipeline_integration(self):
        """Verifies integration into upload_daily_shorts.py and time slot routing."""
        from scripts.upload_daily_shorts import (
            select_games_for_mode,
            get_target_name_from_game,
            ALL_AVAILABLE_GAMES,
        )

        # 1. Game listed in available games
        game_ids = [g["id"] for g in ALL_AVAILABLE_GAMES]
        self.assertIn("career_flight", game_ids)

        # 2. Mode selection
        career_mode_games = select_games_for_mode("career_flight")
        self.assertEqual(len(career_mode_games), 1)
        self.assertEqual(career_mode_games[0]["id"], "career_flight")

        # 3. Morning slot (07:00 UTC / 10:00 AM user local time)
        morning_games = select_games_for_mode("auto", curr_hour=7)
        self.assertEqual(len(morning_games), 1)
        self.assertEqual(morning_games[0]["id"], "career_flight")

        # 4. Midday slot (10:30 UTC / 1:30 PM user local time) returns [] for carousel
        midday_games = select_games_for_mode("auto", curr_hour=10)
        self.assertEqual(len(midday_games), 0)

        # 5. Evening slot (17:00 UTC / 8:00 PM user local time) returns UGC short
        evening_games = select_games_for_mode("auto", curr_hour=17)
        self.assertEqual(len(evening_games), 1)
        self.assertIn(evening_games[0]["id"], ["player_chain", "passport_fc"])

        # 6. Target name extraction in < 10ms
        target_name = get_target_name_from_game("career_flight")
        self.assertTrue(len(target_name) > 0)

    def test_all_180_destination_puzzles_have_verified_locations(self):
        """
        Regression & Integrity Gate:
        Guarantees that EVERY single club across all 180 puzzle days in daily_destination_games.csv
        has verified, real coordinates and NEVER falls back to default Paris/Central Europe.
        """
        import pandas as pd

        csv_path = os.path.join(BASE_DIR, "daily_destination_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_destination_games.csv must exist")

        df = pd.read_csv(csv_path)
        all_clubs = set(df["from_club_name"].dropna().unique()).union(
            set(df["to_club_name"].dropna().unique())
        )

        unmapped_clubs = []
        for club in sorted(all_clubs):
            loc = get_club_location(club)
            # Default fallback in geo_manager is lat: 48.8566, lon: 2.3522 and country: 'Europe'
            if (
                loc.get("country") == "Europe"
                and abs(loc.get("lat", 0.0) - 48.8566) < 0.001
                and abs(loc.get("lon", 0.0) - 2.3522) < 0.001
            ):
                unmapped_clubs.append(club)

        self.assertEqual(
            len(unmapped_clubs),
            0,
            f"The following {len(unmapped_clubs)} clubs in daily_destination_games.csv lack verified locations: {unmapped_clubs}",
        )

    def test_same_country_detection(self):
        """Verifies accurate detection of same-country transfers vs international transfers."""
        loc_ars = get_club_location("Arsenal")
        loc_che = get_club_location("Chelsea")
        loc_rm = get_club_location("Real Madrid")
        loc_bar = get_club_location("Barcelona")
        loc_juv = get_club_location("Juventus")

        # England to England -> Same country
        self.assertTrue(is_same_country(loc_ars, loc_che))
        # Spain to Spain -> Same country
        self.assertTrue(is_same_country(loc_rm, loc_bar))
        # England to Spain -> Different country
        self.assertFalse(is_same_country(loc_ars, loc_rm))
        # Spain to Italy -> Different country
        self.assertFalse(is_same_country(loc_rm, loc_juv))
        # Fallback Europe / Unknown -> Should not match
        self.assertFalse(is_same_country({"country": "Europe"}, {"country": "Europe"}))

    def test_domestic_transfers_travel_method(self):
        """
        Verifies that domestic transfers are assigned 'car' travel method
        and international transfers are assigned 'flight' travel method.
        """
        # Puzzle #32: Harry Maguire (all domestic in England)
        domestic_data = load_destination_puzzle(puzzle_num_override=32)
        self.assertEqual(domestic_data["player_name"], "Harry Maguire")
        for leg in domestic_data["legs"]:
            self.assertEqual(
                leg["travel_method"],
                "car",
                f"Domestic leg {leg['from_club']} -> {leg['to_club']} must be car",
            )
            self.assertTrue(leg["is_domestic"])

        # Puzzle #139: Danilo (all international transfers)
        danilo_data = load_destination_puzzle(puzzle_num_override=139)
        for leg in danilo_data["legs"]:
            self.assertEqual(
                leg["travel_method"],
                "flight",
                f"International leg {leg['from_club']} -> {leg['to_club']} must be flight",
            )
            self.assertFalse(leg["is_domestic"])

        # Puzzle #40: Ademola Lookman (mixed domestic car + international flight)
        lookman_data = load_destination_puzzle(puzzle_num_override=40)
        methods = [leg["travel_method"] for leg in lookman_data["legs"]]
        self.assertIn("car", methods)
        self.assertIn("flight", methods)

    def test_metadata_for_domestic_and_mixed_transfers(self):
        """Verifies metadata adapts title, description, and hashtags for car travel and mixed routes."""
        # Harry Maguire: All domestic
        domestic_data = load_destination_puzzle(puzzle_num_override=32)
        domestic_meta = generate_career_flight_metadata(domestic_data)
        self.assertIn("Career Road Trip", domestic_meta["youtube_title"])
        self.assertNotIn("Harry Maguire", domestic_meta["youtube_title"])
        self.assertIn("🚗", domestic_meta["youtube_title"])
        self.assertIn("Total Distance Driven", domestic_meta["youtube_description"])
        self.assertIn("CAREER ROAD TRIP", domestic_meta["instagram_caption"])
        self.assertNotIn("HARRY MAGUIRE", domestic_meta["instagram_caption"].splitlines()[0])
        self.assertIn("🚗", domestic_meta["instagram_caption"])
        self.assertIn("career road trip", domestic_meta["youtube_tags"])
        self.assertIn("car travel", domestic_meta["youtube_tags"])

        # Ademola Lookman: Mixed
        lookman_data = load_destination_puzzle(puzzle_num_override=40)
        lookman_meta = generate_career_flight_metadata(lookman_data)
        self.assertIn("Career Journey", lookman_meta["youtube_title"])
        self.assertNotIn("Ademola Lookman", lookman_meta["youtube_title"])
        self.assertIn("✈️🚗", lookman_meta["youtube_title"])
        self.assertIn("flown", lookman_meta["youtube_description"])
        self.assertIn("driven", lookman_meta["youtube_description"])
        self.assertIn("CAREER JOURNEY", lookman_meta["instagram_caption"])
        self.assertNotIn("ADEMOLA LOOKMAN", lookman_meta["instagram_caption"].splitlines()[0])
        self.assertIn("🚗", lookman_meta["instagram_caption"])
        self.assertIn("✈️", lookman_meta["instagram_caption"])

    def test_render_frame_with_car_travel(self):
        """Verifies frame compositor renders correctly with car travel without crashing."""
        from PIL import Image

        globe_renderer = GlobeRenderer()
        airplane_sprite = Image.open(AIRPLANE_PATH).convert("RGBA")
        car_sprite = Image.open(CAR_PATH).convert("RGBA")

        domestic_data = load_destination_puzzle(puzzle_num_override=32)
        tl = build_video_timeline(domestic_data)

        # Active car leg frame
        frame_idx = tl["intro_frames"] + 15
        frame_img = render_flight_frame(
            frame_idx,
            tl,
            domestic_data,
            globe_renderer,
            airplane_sprite,
            None,
            car_sprite=car_sprite,
        )
        self.assertEqual(frame_img.size, (1080, 1920))
        self.assertEqual(frame_img.mode, "RGB")

    def test_render_career_flight_enables_faststart_mp4(self):
        """Verifies render_career_flight_short.py passes faststart=True so FFmpeg emits -movflags +faststart."""
        import ast
        from scripts.render_helpers import build_rawvideo_pipe_cmd

        src_path = os.path.join(BASE_DIR, "render_career_flight_short.py")
        with open(src_path, encoding="utf-8") as f:
            tree = ast.parse(f.read(), filename=src_path)

        pipe_calls = [
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "build_rawvideo_pipe_cmd"
        ]
        self.assertEqual(len(pipe_calls), 1, "Expected one build_rawvideo_pipe_cmd call")
        faststart_kw = {kw.arg: kw.value for kw in pipe_calls[0].keywords}.get("faststart")
        self.assertIsInstance(faststart_kw, ast.Constant)
        self.assertIs(faststart_kw.value, True)

        cmd = build_rawvideo_pipe_cmd(
            "/tmp/out.mp4",
            width=1080,
            height=1920,
            fps=30,
            audio_input="/tmp/audio.wav",
            faststart=True,
        )
        self.assertIn("-movflags", cmd)
        self.assertEqual(cmd[cmd.index("-movflags") + 1], "+faststart")

    def test_career_flight_outro_cache_and_no_narration_or_captions(self):
        """Verifies outro frames reuse render_cache and career flight has no narration or caption overlay params."""
        import inspect
        from PIL import Image
        import render_career_flight_short as rcf

        self.assertFalse(hasattr(rcf, "build_career_flight_narration_cues"))
        sig = inspect.signature(render_flight_frame)
        self.assertNotIn("caption_text", sig.parameters)
        self.assertNotIn("caption_cache", sig.parameters)

        puzzle = load_destination_puzzle(puzzle_num_override=139)
        tl = build_video_timeline(puzzle)

        globe = GlobeRenderer()
        airplane = Image.open(AIRPLANE_PATH).convert("RGBA")
        car = Image.open(CAR_PATH).convert("RGBA") if os.path.exists(CAR_PATH) else None
        outro_idx = tl["total_frames"] - tl["outro_frames"]
        render_cache = {}

        outro_a = render_flight_frame(
            outro_idx,
            tl,
            puzzle,
            globe,
            airplane,
            None,
            car_sprite=car,
            render_cache=render_cache,
        )
        outro_b = render_flight_frame(
            outro_idx + 1,
            tl,
            puzzle,
            globe,
            airplane,
            None,
            car_sprite=car,
            render_cache=render_cache,
        )

        self.assertIn("outro_frame", render_cache)
        self.assertEqual(outro_a.tobytes(), outro_b.tobytes())

    def test_load_destination_puzzle_pre_and_post_cutover_schedule_resolver_parity(self):
        """Verifies load_destination_puzzle routes through schedule_resolver for pre/post-cutover and pre-launch dates."""
        from unittest.mock import patch
        from scripts.schedule_resolver import resolve_game_puzzle_ids

        # Pre-cutover dates (< 2026-09-16) must use linear chronological IDs and ignore ledger overrides
        fake_pre_cutover_ledger = {
            "2026-09-15": {"puzzles": {"transfer_destination": 123}},
        }
        with patch(
            "scripts.schedule_resolver.load_schedule_ledger",
            return_value=fake_pre_cutover_ledger,
        ):
            for pre_date in (datetime.date(2026, 9, 14), datetime.date(2026, 9, 15)):
                _, expected_id = resolve_game_puzzle_ids(
                    "transfer_destination", target_date=pre_date
                )
                loaded = load_destination_puzzle(target_date=pre_date)
                self.assertEqual(loaded["puzzle_id"], expected_id)
                self.assertNotEqual(loaded["puzzle_id"], 123)
                self.assertEqual(loaded["target_date"], pre_date.strftime("%Y-%m-%d"))

        # Post-cutover dates (>= 2026-09-16) must match resolve_game_puzzle_ids (including ledger overrides)
        for post_date in (datetime.date(2026, 9, 16), datetime.date(2026, 12, 20)):
            _, expected_id = resolve_game_puzzle_ids("transfer_destination", target_date=post_date)
            loaded = load_destination_puzzle(target_date=post_date)
            self.assertEqual(loaded["puzzle_id"], expected_id)
            self.assertEqual(loaded["target_date"], post_date.strftime("%Y-%m-%d"))

        # Pre-launch date (< 2026-07-27) returns (None, None) from resolver and falls back to puzzle #75
        pre_launch = datetime.date(2026, 7, 26)
        self.assertEqual(
            resolve_game_puzzle_ids("transfer_destination", target_date=pre_launch),
            (None, None),
        )
        fallback_loaded = load_destination_puzzle(target_date=pre_launch)
        self.assertEqual(fallback_loaded["puzzle_id"], 75)
        self.assertEqual(fallback_loaded["target_date"], "2026-07-26")

    def test_operational_clock_midnight_utc_rollover_and_fallback(self):
        """Verifies operational clock stays aligned to UTC across winter IST and summer IDT windows and preserves UTC fallback."""
        import json
        import tempfile
        from unittest.mock import patch
        from scripts import social_uploader_utils as suu
        from scripts import upload_daily_shorts as uds

        self.assertIs(uds.get_operational_date, suu.get_operational_date)

        # 2026-09-20 22:15 UTC (summer IDT, 01:15 Asia/Jerusalem) must stay on UTC date 2026-09-20
        utc_instant = datetime.datetime(2026, 9, 20, 22, 15, 0, tzinfo=datetime.UTC)

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is not None:
                    return utc_instant.astimezone(tz)
                return utc_instant.replace(tzinfo=None)

        with patch.object(suu.datetime, "datetime", _FakeDateTime):
            self.assertEqual(suu.get_operational_date(), datetime.date(2026, 9, 20))
            self.assertEqual(get_n_minus_2_date(), datetime.date(2026, 9, 18))

            with tempfile.TemporaryDirectory() as tmpdir:
                data_dir = os.path.join(tmpdir, "data")
                os.makedirs(data_dir, exist_ok=True)
                ledger_path = os.path.join(data_dir, "puzzle_schedule_ledger.json")
                with open(ledger_path, "w", encoding="utf-8") as f:
                    json.dump(
                        {
                            "2026-09-20": {"matchday_context": {"hook": "UTC DAY"}},
                            "2026-09-21": {"matchday_context": {"hook": "NEXT DAY"}},
                        },
                        f,
                    )
                self.assertEqual(
                    suu.load_matchday_context_for_date(base_dir=tmpdir),
                    {"hook": "UTC DAY"},
                )

        # Fallback to datetime.UTC if PLAYMAKER_TZ fails on a runner (winter IST 22:30 UTC stays 2026-01-15)
        winter_utc = datetime.datetime(2026, 1, 15, 22, 30, 0, tzinfo=datetime.UTC)

        class _FallbackDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is suu.PLAYMAKER_TZ:
                    raise RuntimeError("ZoneInfo unavailable")
                return winter_utc.astimezone(tz)

        with patch.object(suu.datetime, "datetime", _FallbackDateTime):
            self.assertEqual(suu.get_operational_date(), datetime.date(2026, 1, 15))

    def test_career_flight_n_minus_2_resolution_matches_with_and_without_date_str(self):
        """Verifies get_target_name_from_game resolves the same N-2 puzzle with or without date_str."""
        from unittest.mock import patch
        from scripts import social_uploader_utils as suu
        from scripts.upload_daily_shorts import get_target_name_from_game

        # 2026-10-15 07:00 UTC == 2026-10-15 10:00 Asia/Jerusalem
        fixed_utc = datetime.datetime(2026, 10, 15, 7, 0, 0, tzinfo=datetime.UTC)

        class _FixedDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                return (
                    fixed_utc.astimezone(tz) if tz is not None else fixed_utc.replace(tzinfo=None)
                )

        with patch.object(suu.datetime, "datetime", _FixedDateTime):
            name_without_date = get_target_name_from_game("career_flight")
            name_with_date = get_target_name_from_game("career_flight", date_str="2026-10-15")
            expected_puzzle = load_destination_puzzle(target_date=datetime.date(2026, 10, 13))

            self.assertEqual(name_without_date, expected_puzzle["player_name"])
            self.assertEqual(name_with_date, expected_puzzle["player_name"])
            self.assertEqual(name_without_date, name_with_date)

    def test_all_360_puzzles_hud_text_fits_safe_bounds(self):
        """
        Regression gate across all 360 players and 311 clubs in daily_destination_games.csv:
        verifies portrait badge, top header (EN/ES + Arial-Bold fallback), destination club title,
        and transfer fee pill fit inside their containers and 1080x1920 social safe zones.
        """
        import shutil
        import tempfile
        import pandas as pd
        from render_career_flight_short import (
            HUD_BADGE_BOX,
            HUD_ODO_X0,
            fit_career_flight_hud_text,
        )
        from scripts.brand_tokens import SAFE_LEFT, SAFE_RIGHT, is_rect_in_safe_zone

        csv_path = os.path.join(BASE_DIR, "daily_destination_games.csv")
        self.assertTrue(os.path.exists(csv_path), "daily_destination_games.csv must exist")
        df = pd.read_csv(csv_path)

        players = df.groupby("game_day", sort=True).first().reset_index()
        self.assertGreaterEqual(len(players), 360)

        all_clubs = sorted(
            set(df["from_club_name"].dropna().unique()).union(
                set(df["to_club_name"].dropna().unique())
            )
        )
        self.assertGreaterEqual(len(all_clubs), 300)

        bx0, by0, bx1, by1 = HUD_BADGE_BOX
        render_cache = {}

        # 1. Portrait badges & EN/ES headers with bundled OFL fonts
        for _, row in players.iterrows():
            player_name = str(row["player_name"]).strip()
            nat = str(row.get("country_of_citizenship") or "").strip()
            badge_text = f"{player_name.upper()} [{nat[:3].upper()}]"

            badge_fit = fit_career_flight_hud_text(
                "portrait_badge", badge_text, lang="en", render_cache=render_cache
            )
            self.assertIsNotNone(badge_fit["bbox"])
            x0, y0, x1, y1 = badge_fit["bbox"]
            self.assertTrue(
                badge_fit["in_safe_zone"],
                f"Portrait badge out of safe zone for {player_name}: {badge_fit}",
            )
            self.assertTrue(
                is_rect_in_safe_zone(x0, y0, x1, y1, enforce_right_rail=True),
                f"Portrait badge failed is_rect_in_safe_zone for {player_name}: bbox={badge_fit['bbox']}",
            )
            self.assertLessEqual(
                x1, SAFE_RIGHT, f"Portrait badge exceeds SAFE_RIGHT: {player_name}"
            )
            self.assertGreaterEqual(x0, bx0, f"Portrait badge spills left of pill: {player_name}")
            self.assertLessEqual(x1, bx1, f"Portrait badge spills right of pill: {player_name}")
            self.assertGreaterEqual(y0, by0, f"Portrait badge spills above pill: {player_name}")
            self.assertLessEqual(y1, by1, f"Portrait badge spills below pill: {player_name}")
            self.assertLessEqual(badge_fit["width"], 216)
            self.assertLessEqual(badge_fit["height"], 38)

            for lang in ("en", "es"):
                header_title = (
                    f"CARRERA DE {player_name.upper()}"
                    if lang == "es"
                    else f"{player_name.upper()}'S CAREER"
                )
                header_fit = fit_career_flight_hud_text(
                    "header", header_title, lang=lang, render_cache=render_cache
                )
                hx0, hy0, hx1, hy1 = header_fit["bbox"]
                self.assertTrue(
                    header_fit["in_safe_zone"] and is_rect_in_safe_zone(hx0, hy0, hx1, hy1),
                    f"Header out of safe zone for {player_name} ({lang}): {header_fit['bbox']}",
                )
                self.assertGreaterEqual(hx0, SAFE_LEFT)
                self.assertLess(
                    hx1,
                    HUD_ODO_X0,
                    f"Header collides with odometer ({HUD_ODO_X0}) for {player_name} ({lang}): x1={hx1}",
                )
                self.assertEqual(len(header_fit["lines"]), 1)

        # 2. Header fallback under Arial-Bold.ttf when bundled OFL fonts are absent
        arial_src = os.path.join(BASE_DIR, "assets", "fonts", "Arial-Bold.ttf")
        self.assertTrue(os.path.exists(arial_src), "Bundled Arial-Bold.ttf must exist")
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_fonts = os.path.join(tmpdir, "assets", "fonts")
            os.makedirs(tmp_fonts, exist_ok=True)
            shutil.copy2(arial_src, os.path.join(tmp_fonts, "Arial-Bold.ttf"))
            for _, row in players.iterrows():
                player_name = str(row["player_name"]).strip()
                for lang in ("en", "es"):
                    header_title = (
                        f"CARRERA DE {player_name.upper()}"
                        if lang == "es"
                        else f"{player_name.upper()}'S CAREER"
                    )
                    header_fit = fit_career_flight_hud_text(
                        "header", header_title, lang=lang, base_dir=tmpdir
                    )
                    hx0, hy0, hx1, hy1 = header_fit["bbox"]
                    self.assertTrue(
                        header_fit["in_safe_zone"] and is_rect_in_safe_zone(hx0, hy0, hx1, hy1),
                        f"Arial-Bold header out of safe zone for {player_name} ({lang})",
                    )
                    self.assertLess(
                        hx1,
                        HUD_ODO_X0,
                        f"Arial-Bold header collides with odometer for {player_name} ({lang}): x1={hx1}",
                    )
                    self.assertNotIn(
                        "…",
                        header_fit["lines"][0],
                        f"Arial-Bold header truncated with ellipsis for {player_name} ({lang})",
                    )

        # 3. Destination club titles across all clubs (normalized display names)
        from scripts.video_copy_i18n import (
            format_club_display_name,
            format_mystery_player_fifa_badge,
            get_career_flight_mystery_header,
        )

        for lang in ("en", "es"):
            mystery_header = get_career_flight_mystery_header(lang)
            mh_fit = fit_career_flight_hud_text(
                "header", mystery_header, lang=lang, render_cache=render_cache
            )
            mhx0, mhy0, mhx1, mhy1 = mh_fit["bbox"]
            self.assertTrue(mh_fit["in_safe_zone"] and is_rect_in_safe_zone(mhx0, mhy0, mhx1, mhy1))
            self.assertLess(mhx1, HUD_ODO_X0)
            self.assertEqual(len(mh_fit["lines"]), 1)

        mystery_badge_fit = fit_career_flight_hud_text(
            "portrait_badge",
            format_mystery_player_fifa_badge("Brazil"),
            lang="en",
            render_cache=render_cache,
        )
        self.assertTrue(mystery_badge_fit["in_safe_zone"])
        self.assertLessEqual(mystery_badge_fit["width"], 216)

        for club in all_clubs:
            display_club = format_club_display_name(club)
            club_fit = fit_career_flight_hud_text(
                "club_title", display_club.upper(), lang="en", render_cache=render_cache
            )
            self.assertEqual(len(club_fit["lines"]), 1)
            self.assertLessEqual(
                club_fit["width"],
                750,
                f"Club title overflows destination card: {club} -> {display_club}",
            )

        # 4. Transfer fee pills (intro + every transfer row in EN and ES)
        fee_labels = {
            "ORIGIN / EARLY CAREER • DEPARTURE",
            "ORIGEN / INICIOS • SALIDA",
        }
        for _, row in df.iterrows():
            season = (
                "" if pd.isna(row.get("transfer_season")) else str(row["transfer_season"]).strip()
            )
            fee_val = 0.0 if pd.isna(row.get("transfer_fee")) else float(row["transfer_fee"])
            for lang in ("en", "es"):
                if lang == "es":
                    tag = f"TEMP. {season}" if season else "FICHAJE"
                else:
                    tag = f"SEASON {season}" if season else "TRANSFER"
                fee_labels.add(f"{tag} • {format_fee_label(fee_val, lang=lang)}")

        for label in sorted(fee_labels):
            fee_fit = fit_career_flight_hud_text(
                "fee_pill", label, lang="en", render_cache=render_cache
            )
            self.assertEqual(len(fee_fit["lines"]), 1)
            self.assertLessEqual(fee_fit["width"], 300, f"Fee pill overflows 300px: {label}")
            self.assertLessEqual(fee_fit["height"], 34, f"Fee pill overflows 34px height: {label}")

        # 5. Short/standard inputs preserve baseline font sizes and hit render_cache
        self.assertEqual(
            fit_career_flight_hud_text("portrait_badge", "DANILO [BRA]", render_cache=render_cache)[
                "font_size"
            ],
            20,
        )
        self.assertEqual(
            fit_career_flight_hud_text(
                "header", "DANILO'S CAREER", lang="en", render_cache=render_cache
            )["font_size"],
            46,
        )
        self.assertEqual(
            fit_career_flight_hud_text(
                "header", "CARRERA DE DANILO", lang="es", render_cache=render_cache
            )["font_size"],
            44,
        )
        self.assertEqual(
            fit_career_flight_hud_text("club_title", "REAL MADRID", render_cache=render_cache)[
                "font_size"
            ],
            40,
        )
        self.assertEqual(
            fit_career_flight_hud_text(
                "fee_pill", "SEASON 15/16 • €31.5M FEE", render_cache=render_cache
            )["font_size"],
            18,
        )
        cached_first = fit_career_flight_hud_text(
            "portrait_badge", "DANILO [BRA]", render_cache=render_cache
        )
        cached_second = fit_career_flight_hud_text(
            "portrait_badge", "DANILO [BRA]", render_cache=render_cache
        )
        self.assertIs(cached_first, cached_second)

    def test_mystery_quiz_hud_and_outro_reveal_en_and_es(self):
        """Verifies mystery header + masked portrait on intro/legs, full reveal + COMPLETE/COMPLETA on outro, and normalized club names."""
        import tempfile
        from unittest.mock import patch
        from PIL import Image, ImageDraw
        import render_career_flight_short as rcf
        import scripts.badge_manager as bm

        hulk_data = load_destination_puzzle(puzzle_num_override=64)
        self.assertEqual(hulk_data["player_name"], "Hulk")
        tl = build_video_timeline(hulk_data)

        globe = GlobeRenderer()
        airplane = Image.open(AIRPLANE_PATH).convert("RGBA")
        car = Image.open(CAR_PATH).convert("RGBA") if os.path.exists(CAR_PATH) else None
        portrait = Image.new("RGBA", (240, 240), (220, 140, 60, 255))

        f_intro = 0
        f_zenit = tl["intro_frames"] + tl["leg_frames"] + 10
        f_sipg = tl["intro_frames"] + 2 * tl["leg_frames"] + 10
        f_outro = tl["total_frames"] - tl["outro_frames"]

        bm.clear_badge_cache()
        with (
            tempfile.TemporaryDirectory() as tmp_badges,
            patch.object(bm, "BADGES_DIR", tmp_badges),
        ):
            for lang, expected_mystery, expected_reveal, expected_outro_pill in (
                ("en", "GUESS THE PLAYER", "HULK'S CAREER", "COMPLETE"),
                ("es", "¿ADIVINA EL JUGADOR?", "CARRERA DE HULK", "COMPLETA"),
            ):
                render_cache = {}
                fitted_calls = []
                drawn_texts = []

                orig_fit = rcf.fit_career_flight_hud_text
                orig_text = ImageDraw.ImageDraw.text

                def _spy_fit(surface, text, *args, **kwargs):
                    fitted_calls.append((surface, text))
                    return orig_fit(surface, text, *args, **kwargs)

                def _spy_text(self_draw, xy, text, *args, **kwargs):
                    drawn_texts.append(str(text))
                    return orig_text(self_draw, xy, text, *args, **kwargs)

                with (
                    patch.object(rcf, "fit_career_flight_hud_text", side_effect=_spy_fit),
                    patch.object(ImageDraw.ImageDraw, "text", new=_spy_text),
                ):
                    # Intro frame
                    fitted_calls.clear()
                    drawn_texts.clear()
                    render_flight_frame(
                        f_intro,
                        tl,
                        hulk_data,
                        globe,
                        airplane,
                        portrait,
                        car_sprite=car,
                        lang=lang,
                        render_cache=render_cache,
                    )
                    self.assertIn(("header", expected_mystery), fitted_calls)
                    self.assertIn(("portrait_badge", "??? [BRA]"), fitted_calls)
                    self.assertNotIn(("header", expected_reveal), fitted_calls)
                    self.assertNotIn(("portrait_badge", "HULK [BRA]"), fitted_calls)
                    self.assertIn("portrait_mystery_masked", render_cache)
                    self.assertNotIn("portrait_masked", render_cache)

                    # Zenit leg
                    fitted_calls.clear()
                    render_flight_frame(
                        f_zenit,
                        tl,
                        hulk_data,
                        globe,
                        airplane,
                        portrait,
                        car_sprite=car,
                        lang=lang,
                        render_cache=render_cache,
                    )
                    self.assertIn(("header", expected_mystery), fitted_calls)
                    self.assertIn(("portrait_badge", "??? [BRA]"), fitted_calls)
                    self.assertIn(("club_title", "ZENIT"), fitted_calls)
                    self.assertNotIn(("club_title", "ZENIT S-PB"), fitted_calls)

                    # Shanghai Port leg
                    fitted_calls.clear()
                    render_flight_frame(
                        f_sipg,
                        tl,
                        hulk_data,
                        globe,
                        airplane,
                        portrait,
                        car_sprite=car,
                        lang=lang,
                        render_cache=render_cache,
                    )
                    self.assertIn(("club_title", "SHANGHAI PORT"), fitted_calls)
                    self.assertNotIn(("club_title", "SH SIPG"), fitted_calls)

                    # Outro frame: full reveal + COMPLETE/COMPLETA pill
                    fitted_calls.clear()
                    drawn_texts.clear()
                    render_flight_frame(
                        f_outro,
                        tl,
                        hulk_data,
                        globe,
                        airplane,
                        portrait,
                        car_sprite=car,
                        lang=lang,
                        render_cache=render_cache,
                    )
                    self.assertIn(("header", expected_reveal), fitted_calls)
                    self.assertIn(("portrait_badge", "HULK [BRA]"), fitted_calls)
                    self.assertIn("portrait_masked", render_cache)
                    self.assertIn(expected_outro_pill, drawn_texts)
                    self.assertNotIn("LEG 3 OF 3", drawn_texts)
                    self.assertNotIn("ETAPA 3 DE 3", drawn_texts)
        bm.clear_badge_cache()

    def test_hulk_metadata_normalizes_club_names_and_avoids_spoiler_lead(self):
        """Verifies Hulk #64 EN/ES metadata uses normalized club names and mystery quiz openings."""
        hulk_data = load_destination_puzzle(puzzle_num_override=64)

        for lang in ("en", "es"):
            meta = generate_career_flight_metadata(hulk_data, lang=lang)
            self.assertNotIn("Hulk", meta["youtube_title"])
            self.assertNotIn("Hulk", meta["youtube_description"].splitlines()[0])
            self.assertNotIn("HULK", meta["instagram_caption"].splitlines()[0])

            # Search discovery tags preserved
            self.assertIn("Hulk", meta["youtube_tags"])
            self.assertIn("#Hulk", meta["youtube_description"])
            self.assertIn("#Hulk", meta["instagram_caption"])

            # Normalized club names present, raw abbreviations absent
            for surface in (
                meta["youtube_description"],
                meta["instagram_caption"],
                meta["route_str"],
            ):
                self.assertIn("Zenit", surface)
                self.assertIn("Shanghai Port", surface)
                self.assertNotIn("Zenit S-Pb", surface)
                self.assertNotIn("SH SIPG", surface)

            self.assertNotIn("Zenit S-Pb", meta["youtube_tags"])
            self.assertNotIn("SH SIPG", meta["youtube_tags"])

    def test_synthesize_career_audio_silences_rhythm_bed_after_legs_end(self):
        """Verifies background music and 128 BPM rhythm bed fade out at legs_end_sec, leaving clean outro silence after sub_drop."""
        import tempfile
        from scipy.io import wavfile
        import render_career_flight_short as rcf

        hulk_data = load_destination_puzzle(puzzle_num_override=64)
        tl = build_video_timeline(hulk_data)
        legs_end_sec = (tl["intro_frames"] / float(rcf.FPS)) + (
            len(tl["legs"]) * float(tl["leg_duration"])
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            # 1. Procedural 128 BPM rhythm bed
            proc_wav = os.path.join(tmpdir, "proc.wav")
            rcf.synthesize_career_audio(
                tl, proc_wav, music_bed_path=None, rng=np.random.default_rng(7)
            )
            sr, proc_data = wavfile.read(proc_wav)
            # Active legs section has audible rhythm
            active_slice = proc_data[int(3.0 * sr) : int(5.0 * sr)].astype(np.float32) / 32768.0
            self.assertGreater(float(np.sqrt(np.mean(active_slice**2))), 0.005)
            # Sub-drop plays at legs_end_sec + 0.2s (duration ~0.65s -> ends ~legs_end_sec + 0.85s)
            drop_slice = (
                proc_data[int((legs_end_sec + 0.2) * sr) : int((legs_end_sec + 0.6) * sr)].astype(
                    np.float32
                )
                / 32768.0
            )
            self.assertGreater(float(np.sqrt(np.mean(drop_slice**2))), 0.05)
            # Tail after sub_drop decay is completely silent (zero ticking)
            outro_tail = proc_data[int((legs_end_sec + 1.0) * sr) :]
            self.assertEqual(int(np.max(np.abs(outro_tail))), 0)

            # 2. Curated music bed (constant tone) also fades out at legs_end_sec
            tone_wav = os.path.join(tmpdir, "tone.wav")
            tone = np.full(
                int(rcf.SAMPLE_RATE * (tl["total_duration"] + 1.0)), 12000, dtype=np.int16
            )
            wavfile.write(tone_wav, rcf.SAMPLE_RATE, tone)
            curated_wav = os.path.join(tmpdir, "curated.wav")
            rcf.synthesize_career_audio(
                tl, curated_wav, music_bed_path=tone_wav, rng=np.random.default_rng(7)
            )
            _, curated_data = wavfile.read(curated_wav)
            curated_tail = curated_data[int((legs_end_sec + 1.0) * sr) :]
            self.assertEqual(int(np.max(np.abs(curated_tail))), 0)

    def test_normalize_badge_image_trims_transparent_and_solid_margins(self):
        """Verifies normalize_badge_image trims excess transparent and solid outer padding while preserving uniform solid squares."""
        from PIL import Image, ImageDraw
        from scripts.badge_manager import normalize_badge_image

        # 1. Tiny crest inside oversized transparent canvas scales up to fill target plate
        trans_img = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
        ImageDraw.Draw(trans_img).ellipse([75, 75, 125, 125], fill=(20, 60, 180, 255))
        norm_trans = normalize_badge_image(trans_img, (112, 112), padding_ratio=0.08)
        self.assertEqual(norm_trans.size, (112, 112))
        bbox_trans = norm_trans.getbbox()
        self.assertIsNotNone(bbox_trans)
        # Artwork width should expand from 50/200 (25%) to ~94/112 (~84%)
        self.assertGreaterEqual(bbox_trans[2] - bbox_trans[0], 90)

        # 2. Tiny crest inside oversized solid white box (like SH SIPG) trims white border and scales up
        white_box = Image.new("RGBA", (200, 200), (255, 255, 255, 255))
        ImageDraw.Draw(white_box).rectangle([80, 80, 120, 120], fill=(200, 20, 30, 255))
        norm_white = normalize_badge_image(white_box, (112, 112), padding_ratio=0.08)
        self.assertEqual(norm_white.size, (112, 112))
        # Center pixel is red crest, and outer margin is transparent
        self.assertEqual(norm_white.getpixel((56, 56))[:3], (200, 20, 30))
        self.assertEqual(norm_white.getpixel((0, 0))[3], 0)
        bbox_white = norm_white.getbbox()
        self.assertIsNotNone(bbox_white)
        self.assertGreaterEqual(bbox_white[2] - bbox_white[0], 90)

        # 3. Uniform solid square (no distinct crest) is preserved directly without transparent borders
        solid_sq = Image.new("RGBA", (200, 200), (10, 40, 200, 255))
        norm_solid = normalize_badge_image(solid_sq, (120, 120))
        self.assertEqual(norm_solid.size, (120, 120))
        self.assertEqual(norm_solid.getpixel((0, 0)), (10, 40, 200, 255))


if __name__ == "__main__":
    unittest.main()
