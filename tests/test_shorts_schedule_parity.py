#!/usr/bin/env python3
"""
tests/test_shorts_schedule_parity.py

Parity regression tests verifying that all daily Shorts puzzle-resolution codepaths
match `fetch_daily.puzzle_for_offset` via `scripts.schedule_resolver`:
1. `render_played_with_short.get_puzzle_day_for_date` / `load_played_with_puzzle`
2. `render_teammates_short.get_puzzle_day_for_date` / `load_teammates_puzzle`
3. `render_ugc_short.get_today_puzzle_day` / `extract_puzzle_data` (`player_chain`, `passport_fc`)
4. `scripts.upload_daily_shorts` (`this_and_that` & `linem_up` target name + render branches)
"""

from __future__ import annotations

import contextlib
import datetime
import json
import os
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

import pandas as pd

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import fetch_daily
import record_real_ui_short as rru
import render_played_with_short as rps
import render_teammates_short as rts
import render_ugc_short as rugc
from scripts import generate_h2h_carousel as h2h
from scripts import schedule_resolver as sr
from scripts import social_uploader_utils as suu
from scripts import tiktok_uploader as ttu
from scripts import upload_daily_shorts as uds


def _load_games_by_id() -> dict[str, dict]:
    with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
        games = json.load(f)
    return {g["id"]: g for g in games if isinstance(g, dict) and g.get("id")}


def _expected_pair_from_fetch_daily(
    game_id: str, target_date: datetime.date, games_by_id: dict
) -> tuple[int, int]:
    game = games_by_id[game_id]
    chrono_pnum, content_id = fetch_daily.puzzle_for_offset(
        0,
        launch_date_str=game["launchDate"],
        game_id=game_id,
        cycle_days=game.get("cycleDays"),
        base_date=target_date,
    )
    if content_id is None:
        return (1, 1)
    return (chrono_pnum if chrono_pnum is not None else content_id, content_id)


def _expected_from_fetch_daily(game_id: str, target_date: datetime.date, games_by_id: dict) -> int:
    return _expected_pair_from_fetch_daily(game_id, target_date, games_by_id)[1]


class TestShortsScheduleParity(unittest.TestCase):
    """Asserts all Shorts pipelines match fetch_daily.puzzle_for_offset."""

    @classmethod
    def setUpClass(cls):
        cls.games_by_id = _load_games_by_id()

    def test_matchday_2026_12_20_all_six_games_match_fetch_daily(self):
        """All six Shorts games match fetch_daily on matchday 2026-12-20."""
        target = datetime.date(2026, 12, 20)

        expected = {
            gid: _expected_from_fetch_daily(gid, target, self.games_by_id)
            for gid in (
                "played_with",
                "teammates",
                "passport_fc",
                "player_chain",
                "this_and_that",
                "linem_up",
            )
        }

        # Known ledger matchday content IDs on 2026-12-20
        self.assertEqual(expected["played_with"], 269)
        self.assertEqual(expected["teammates"], 146)
        self.assertEqual(expected["passport_fc"], 125)
        self.assertEqual(expected["player_chain"], 101)
        self.assertEqual(expected["this_and_that"], 49)
        self.assertEqual(expected["linem_up"], 219)

        self.assertEqual(rps.get_puzzle_day_for_date(target), expected["played_with"])
        self.assertEqual(rts.get_puzzle_day_for_date(target), expected["teammates"])
        self.assertEqual(rugc.get_today_puzzle_day("passport_fc", target), expected["passport_fc"])
        self.assertEqual(
            rugc.get_today_puzzle_day("player_chain", target), expected["player_chain"]
        )
        self.assertEqual(
            uds._resolve_short_game_day("this_and_that", date_override="2026-12-20"),
            _expected_pair_from_fetch_daily("this_and_that", target, self.games_by_id),
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", date_override="2026-12-20"),
            _expected_pair_from_fetch_daily("linem_up", target, self.games_by_id),
        )

    def test_post_cutover_multi_day_parity_with_fetch_daily(self):
        """All six games match fetch_daily across 30 consecutive post-cutover dates."""
        start = datetime.date(2026, 12, 16)
        for offset in range(30):
            d = start + datetime.timedelta(days=offset)
            d_str = d.strftime("%Y-%m-%d")
            self.assertEqual(
                rps.get_puzzle_day_for_date(d),
                _expected_from_fetch_daily("played_with", d, self.games_by_id),
                f"played_with mismatch on {d_str}",
            )
            self.assertEqual(
                rts.get_puzzle_day_for_date(d),
                _expected_from_fetch_daily("teammates", d, self.games_by_id),
                f"teammates mismatch on {d_str}",
            )
            self.assertEqual(
                rugc.get_today_puzzle_day("player_chain", d),
                _expected_from_fetch_daily("player_chain", d, self.games_by_id),
                f"player_chain mismatch on {d_str}",
            )
            self.assertEqual(
                rugc.get_today_puzzle_day("passport_fc", d),
                _expected_from_fetch_daily("passport_fc", d, self.games_by_id),
                f"passport_fc mismatch on {d_str}",
            )
            self.assertEqual(
                uds._resolve_short_game_day("this_and_that", date_override=d_str),
                _expected_pair_from_fetch_daily("this_and_that", d, self.games_by_id),
                f"this_and_that mismatch on {d_str}",
            )
            self.assertEqual(
                uds._resolve_short_game_day("linem_up", date_override=d_str),
                _expected_pair_from_fetch_daily("linem_up", d, self.games_by_id),
                f"linem_up mismatch on {d_str}",
            )

    def test_pre_cutover_dates_match_fetch_daily(self):
        """Dates before LEDGER_CUTOVER_DATE (2026-09-16) use linear chronological IDs."""
        for d in (datetime.date(2026, 9, 14), datetime.date(2026, 9, 15)):
            self.assertEqual(
                rugc.get_today_puzzle_day("player_chain", d),
                _expected_from_fetch_daily("player_chain", d, self.games_by_id),
            )
            self.assertEqual(
                rugc.get_today_puzzle_day("passport_fc", d),
                _expected_from_fetch_daily("passport_fc", d, self.games_by_id),
            )

    def test_pre_launch_dates_return_none_from_resolver_and_fallback_to_1_in_shorts(self):
        """Pre-launch dates return (None, None) from resolve_game_puzzle_ids and 1 in Shorts."""
        pre_launch_cases = [
            ("played_with", datetime.date(2026, 9, 26), lambda d: rps.get_puzzle_day_for_date(d)),
            ("teammates", datetime.date(2026, 12, 15), lambda d: rts.get_puzzle_day_for_date(d)),
            (
                "player_chain",
                datetime.date(2026, 9, 10),
                lambda d: rugc.get_today_puzzle_day("player_chain", d),
            ),
            (
                "passport_fc",
                datetime.date(2026, 9, 13),
                lambda d: rugc.get_today_puzzle_day("passport_fc", d),
            ),
            (
                "this_and_that",
                datetime.date(2026, 11, 1),
                lambda d: uds._resolve_short_game_day("this_and_that", date_override=d),
                (1, 1),
            ),
            (
                "linem_up",
                datetime.date(2026, 11, 22),
                lambda d: uds._resolve_short_game_day("linem_up", date_override=d),
                (1, 1),
            ),
        ]
        for case in pre_launch_cases:
            game_id, d, resolver_fn = case[0], case[1], case[2]
            expected_fallback = case[3] if len(case) > 3 else 1
            self.assertEqual(
                sr.resolve_game_puzzle_ids(game_id, target_date=d),
                (None, None),
                f"Expected (None, None) for pre-launch {game_id} on {d}",
            )
            self.assertEqual(
                resolver_fn(d),
                expected_fallback,
                f"Expected pre-launch fallback {expected_fallback} for {game_id} on {d}",
            )

    def test_non_ledger_fallback_dates_match_fetch_daily(self):
        """Dates absent from the ledger (or when ledger is missing) fall back cleanly to linear modulo."""
        future_date = datetime.date(2027, 8, 1)
        self.assertEqual(
            rps.get_puzzle_day_for_date(future_date),
            _expected_from_fetch_daily("played_with", future_date, self.games_by_id),
        )
        self.assertEqual(
            rts.get_puzzle_day_for_date(future_date),
            _expected_from_fetch_daily("teammates", future_date, self.games_by_id),
        )
        self.assertEqual(
            rugc.get_today_puzzle_day("player_chain", future_date),
            _expected_from_fetch_daily("player_chain", future_date, self.games_by_id),
        )
        self.assertEqual(
            rugc.get_today_puzzle_day("passport_fc", future_date),
            _expected_from_fetch_daily("passport_fc", future_date, self.games_by_id),
        )
        self.assertEqual(
            uds._resolve_short_game_day("this_and_that", date_override=future_date),
            _expected_pair_from_fetch_daily("this_and_that", future_date, self.games_by_id),
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", date_override=future_date),
            _expected_pair_from_fetch_daily("linem_up", future_date, self.games_by_id),
        )

        # Missing ledger path falls back cleanly to linear modulo from games.json
        chrono, content = sr.resolve_game_puzzle_ids(
            "teammates",
            target_date=datetime.date(2026, 12, 20),
            ledger_path="/nonexistent/puzzle_schedule_ledger.json",
        )
        self.assertEqual((chrono, content), (5, 5))

    def test_ugc_short_uses_operational_date_across_timezone_boundary(self):
        """render_ugc_short.get_today_puzzle_day stays on UTC date during the 21:00-23:59 UTC window."""
        # 2026-12-19 23:30 UTC stays on 2026-12-19 (aligned with 00:02 UTC deploy rollover)
        utc_2330 = datetime.datetime(2026, 12, 19, 23, 30, 0, tzinfo=datetime.UTC)

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is not None:
                    return utc_2330.astimezone(tz)
                return utc_2330.replace(tzinfo=None)

        with patch.object(suu.datetime, "datetime", _FakeDateTime):
            self.assertEqual(suu.get_operational_date(), datetime.date(2026, 12, 19))
            self.assertEqual(
                rugc.get_today_puzzle_day("passport_fc"),
                _expected_from_fetch_daily(
                    "passport_fc", datetime.date(2026, 12, 19), self.games_by_id
                ),
            )
            self.assertEqual(
                rugc.get_today_puzzle_day("player_chain"),
                _expected_from_fetch_daily(
                    "player_chain", datetime.date(2026, 12, 19), self.games_by_id
                ),
            )

    def test_upload_daily_shorts_played_with_dated_target_name_uses_n_minus_2(self):
        """Dated played_with target name applies N-2 offset and emits chrono_pnum."""
        # 2026-12-22 minus 2 days = 2026-12-20, whose played_with (chrono_pnum, content_id) is (85, 269)
        expected_chrono, expected_content = _expected_pair_from_fetch_daily(
            "played_with", datetime.date(2026, 12, 20), self.games_by_id
        )
        self.assertEqual((expected_chrono, expected_content), (85, 269))
        self.assertEqual(
            uds.get_target_name_from_game("played_with", date_str="2026-12-22"),
            f"WHO AM I? #{expected_chrono}",
        )
        # Explicit day override still takes precedence over date_str
        self.assertEqual(
            uds.get_target_name_from_game("played_with", day=7, date_str="2026-12-22"),
            "WHO AM I? #7",
        )

    def test_h2h_matchup_default_uses_operational_date_in_utc_boundary_window(self):
        """get_daily_h2h_matchup() stays on UTC operational date during 21:00-23:59 UTC."""

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                utc_dt = cls(2026, 12, 19, 22, 30, 0, tzinfo=datetime.UTC)
                if tz is not None:
                    return utc_dt.astimezone(tz)
                return cls(2026, 12, 19, 22, 30, 0)

        with patch.object(suu.datetime, "datetime", _FakeDateTime):
            self.assertEqual(
                h2h.get_daily_h2h_matchup(),
                h2h.get_daily_h2h_matchup("2026-12-19"),
            )
            self.assertNotEqual(
                h2h.get_daily_h2h_matchup(),
                h2h.get_daily_h2h_matchup("2026-12-20"),
            )

    def test_tiktok_uploader_cli_marks_posted_using_operational_date(self):
        """tiktok_uploader.main() records UTC ledger date via get_operational_date() in 21:00-23:59 UTC."""
        import tempfile

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                utc_dt = cls(2026, 12, 19, 22, 30, 0, tzinfo=datetime.UTC)
                if tz is not None:
                    return utc_dt.astimezone(tz)
                return cls(2026, 12, 19, 22, 30, 0)

        with tempfile.NamedTemporaryFile(suffix=".mp4") as tmp_vid:
            with (
                patch.object(suu.datetime, "datetime", _FakeDateTime),
                patch.object(
                    sys,
                    "argv",
                    [
                        "tiktok_uploader.py",
                        "--upload",
                        tmp_vid.name,
                        "--game",
                        "player_chain",
                        "--target",
                        "Arsenal & Chelsea",
                    ],
                ),
                patch.object(
                    ttu,
                    "upload_tiktok_now",
                    return_value=("pub_123", {"status": "PUBLISH_COMPLETE"}),
                ),
                patch.object(ttu, "mark_as_posted") as mock_mark,
            ):
                ttu.main()

        mock_mark.assert_called_once_with(
            "player_chain",
            "2026-12-19",
            "pub_123",
            target_name="Arsenal & Chelsea",
            post_data={"status": "PUBLISH_COMPLETE"},
            lang="en",
        )

    def test_upload_daily_shorts_target_name_uses_ledger_content_id(self):
        """get_target_name_from_game selects the ledger-resolved row for this_and_that and linem_up."""
        tat_df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
        expected_tat_row = tat_df[tat_df["game_day"] == 49].iloc[0]
        expected_tat_name = f"{expected_tat_row['statement_a']} & {expected_tat_row['statement_b']}"
        self.assertEqual(
            uds.get_target_name_from_game("this_and_that", date_str="2026-12-20"),
            expected_tat_name,
        )

        with open(
            os.path.join(BASE_DIR, "data", "daily_linem_up_games.json"), encoding="utf-8"
        ) as f:
            linem_up_games = json.load(f)
        expected_lu_row = next(g for g in linem_up_games if g.get("game_day") == 219)
        self.assertEqual(
            uds.get_target_name_from_game("linem_up", date_str="2026-12-20"),
            expected_lu_row["clash_name"],
        )

    def test_explicit_day_and_puzzle_num_overrides_preserved(self):
        """Explicit day / puzzle_num arguments bypass date resolution directly."""
        self.assertEqual(rps.load_played_with_puzzle(day=7)["game_day"], 7)
        self.assertEqual(
            uds._resolve_short_game_day("this_and_that", day=12, date_override="2026-12-20"),
            (12, 12),
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", day=19, date_override="2026-12-20"),
            (19, 19),
        )

        tat_df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
        row_12 = tat_df[tat_df["game_day"] == 12].iloc[0]
        self.assertEqual(
            uds.get_target_name_from_game("this_and_that", day=12, date_str="2026-12-20"),
            f"{row_12['statement_a']} & {row_12['statement_b']}",
        )


class TestUploadDailyShortsRenderBranchParity(unittest.IsolatedAsyncioTestCase):
    """Verifies process_all_games passes ledger content_id to renderers for this_and_that and linem_up."""

    async def test_this_and_that_render_branch_passes_ledger_content_id(self):
        captured = {}

        async def _fake_render_video(game_day, output_mp4, lang="en"):
            captured["game_day"] = game_day
            captured["output_mp4"] = output_mp4
            captured["lang"] = lang
            with open(output_mp4, "wb") as f:
                f.write(b"mock")
            return output_mp4

        with (
            patch(
                "render_this_and_that_final_video.render_video",
                new=AsyncMock(side_effect=_fake_render_video),
            ),
            patch.object(uds, "ensure_server_running", return_value=None),
            patch.object(uds, "is_youtube_already_uploaded", return_value=False),
            patch.object(uds, "is_ig_already_posted", return_value=False),
        ):
            await uds.process_all_games(
                mode="this_and_that",
                selected_game="this_and_that",
                date="2026-12-20",
                dry_run=True,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        self.assertEqual(captured.get("game_day"), 49)
        if captured.get("output_mp4") and os.path.exists(captured["output_mp4"]):
            os.remove(captured["output_mp4"])

    async def test_linem_up_render_branch_passes_ledger_content_id(self):
        captured = {}

        def _fake_render_linemup(day, output, **kwargs):
            captured["day"] = day
            captured["output"] = output
            with open(output, "wb") as f:
                f.write(b"mock")
            return 0

        with (
            patch(
                "scripts.render_linemup_short.render_linemup_short",
                side_effect=_fake_render_linemup,
            ),
            patch.object(uds, "ensure_server_running", return_value=None),
            patch.object(uds, "is_youtube_already_uploaded", return_value=False),
            patch.object(uds, "is_ig_already_posted", return_value=False),
        ):
            await uds.process_all_games(
                mode="linem_up",
                selected_game="linem_up",
                date="2026-12-20",
                dry_run=True,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        self.assertEqual(captured.get("day"), 219)
        if captured.get("output") and os.path.exists(captured["output"]):
            os.remove(captured["output"])

    async def test_record_real_ui_short_this_and_that_ledger_override_cycle_wrap_and_pre_launch(
        self,
    ):
        """record_real_ui_short routes this_and_that through resolve_game_puzzle_ids."""
        cases = [
            # Ledger override on 2026-12-20 -> Day 49
            (datetime.date(2026, 12, 20), 49, False),
            # Cycle wrap after 2027-10-28 (launch 2026-11-02, cycleDays 360): 2027-10-29 -> Day 2
            # Isolated from the rolling schedule ledger to verify modulo-360 fallback.
            (datetime.date(2027, 10, 29), 2, True),
            # Pre-launch date -> resolve_game_puzzle_ids returns (None, None) -> fallback Day 1
            (datetime.date(2026, 11, 1), 1, False),
        ]
        tat_df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))

        for op_date, expected_day, isolate_ledger in cases:
            captured = {}

            async def _fake_render_video(game_day, output_mp4, lang="en"):
                captured["game_day"] = game_day
                captured["output_mp4"] = output_mp4
                return output_mp4

            ledger_ctx = (
                patch("scripts.schedule_resolver.load_schedule_ledger", return_value={})
                if isolate_ledger
                else contextlib.nullcontext()
            )
            with (
                ledger_ctx,
                patch.object(rru, "acquire_recording_lock", return_value=None),
                patch.object(rru, "release_recording_lock", return_value=None),
                patch.object(rru, "get_operational_date", return_value=op_date),
                patch(
                    "render_this_and_that_final_video.render_video",
                    new=AsyncMock(side_effect=_fake_render_video),
                ),
            ):
                out_mp4, target_name = await rru.record_short_video(game_id="this_and_that")

            expected_row = tat_df[tat_df["game_day"] == expected_day].iloc[0]
            expected_target = f"{expected_row['statement_a']} & {expected_row['statement_b']}"
            self.assertEqual(
                captured["game_day"],
                expected_day,
                f"Expected game_day={expected_day} on {op_date}",
            )
            self.assertEqual(target_name, expected_target)
            self.assertIn(
                f"this_and_that_day_{expected_day}_{op_date.strftime('%Y-%m-%d')}", out_mp4
            )

    async def test_played_with_render_branch_applies_n_minus_2_for_dated_runs(self):
        """process_all_games passes N-2 date_str to load_played_with_puzzle on dated runs."""
        captured = {}
        real_load = rps.load_played_with_puzzle

        def _spy_load(day=None, date_str=None):
            captured["day"] = day
            captured["date_str"] = date_str
            return real_load(day=day, date_str=date_str)

        with (
            patch("render_played_with_short.load_played_with_puzzle", side_effect=_spy_load),
            patch(
                "render_played_with_short.render_played_with_video",
                return_value="/tmp/mock_pw.mp4",
            ),
            patch.object(uds, "ensure_server_running", return_value=None),
            patch.object(uds, "is_youtube_already_uploaded", return_value=False),
            patch.object(uds, "is_ig_already_posted", return_value=False),
        ):
            await uds.process_all_games(
                mode="played_with",
                selected_game="played_with",
                date="2026-12-22",
                dry_run=True,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        self.assertIsNone(captured.get("day"))
        self.assertEqual(captured.get("date_str"), "2026-12-20")

    async def test_publish_daily_h2h_carousel_forwards_date_str_to_renderer(self):
        """publish_daily_h2h_carousel forwards date_str=today_str to render_carousel_slides_async."""
        with (
            patch(
                "scripts.generate_h2h_carousel.get_daily_h2h_matchup",
                return_value=("Eden Hazard", "Neymar"),
            ) as mock_matchup,
            patch(
                "scripts.generate_h2h_carousel.render_carousel_slides_async",
                new_callable=AsyncMock,
                return_value=(["/tmp/slide_1.png"], "caption"),
            ) as mock_render,
        ):
            res = await uds.publish_daily_h2h_carousel(
                dry_run=True, force=True, no_instagram=True, date="2026-12-20"
            )

        self.assertEqual(res["ig_status"], "Dry Run")
        mock_matchup.assert_called_once_with(date_str="2026-12-20")
        mock_render.assert_awaited_once_with(
            "Eden Hazard", "Neymar", date_str="2026-12-20", lang="en"
        )

    async def test_render_carousel_slides_async_defaults_to_operational_date(self):
        """render_carousel_slides_async uses get_operational_date() when date_str is omitted."""
        import tempfile

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                utc_dt = cls(2026, 12, 19, 22, 30, 0, tzinfo=datetime.UTC)
                if tz is not None:
                    return utc_dt.astimezone(tz)
                return cls(2026, 12, 19, 22, 30, 0)

        fake_stats = {
            "name": "Eden Hazard",
            "nationality": "Belgium",
            "position": "Attack",
            "sub_position": "Left Winger",
            "image_url": "",
            "peak_market_value": 150000000,
            "overall": {
                "total_appearances": 600,
                "total_goals": 160,
                "total_assists": 150,
                "total_ga": 310,
                "goals_per_game": 0.27,
                "mins_per_ga": 140.0,
            },
            "club": {"goals": 127, "appearances": 474},
            "international": {
                "caps": 126,
                "goals": 33,
                "world_cup_goals": 3,
                "euro_goals": 1,
                "copa_america_goals": 0,
                "qualifier_goals": 15,
            },
        }
        fake_stats_b = {**fake_stats, "name": "Neymar"}

        class _FakePage:
            async def goto(self, *args, **kwargs):
                pass

            async def evaluate(self, *args, **kwargs):
                pass

            async def wait_for_timeout(self, *args, **kwargs):
                pass

            async def screenshot(self, path, **kwargs):
                with open(path, "wb") as f:
                    f.write(b"png")

        class _FakeBrowser:
            async def new_page(self, **kwargs):
                return _FakePage()

            async def close(self):
                pass

        class _FakePlaywrightCtx:
            class _Chromium:
                async def launch(self, **kwargs):
                    return _FakeBrowser()

            chromium = _Chromium()

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

        class _FakeAgg:
            def __init__(self, lazy_load=False):
                pass

            def get_player_career_stats(self, name):
                return fake_stats if name == "Eden Hazard" else fake_stats_b

        fake_playwright_mod = types.ModuleType("playwright")
        fake_playwright_async_api = types.ModuleType("playwright.async_api")
        fake_playwright_async_api.async_playwright = lambda: _FakePlaywrightCtx()
        fake_playwright_mod.async_api = fake_playwright_async_api

        with tempfile.TemporaryDirectory() as tmp_dir:
            with (
                patch.object(suu.datetime, "datetime", _FakeDateTime),
                patch.object(h2h, "OUTPUT_CAROUSEL_DIR", tmp_dir),
                patch.object(h2h, "PlayerStatsAggregator", _FakeAgg),
                patch.object(h2h, "resolve_player_image_path", return_value="/tmp/img.png"),
                patch.dict(
                    sys.modules,
                    {
                        "playwright": fake_playwright_mod,
                        "playwright.async_api": fake_playwright_async_api,
                    },
                ),
            ):
                slides, _ = await h2h.render_carousel_slides_async("Eden Hazard", "Neymar")

            self.assertEqual(len(slides), 6)
            self.assertTrue(
                all("h2h_eden_hazard_vs_neymar_2026-12-19" in s for s in slides),
                f"Expected UTC operational date 2026-12-19 in slide paths, got {slides}",
            )

    def test_night_this_and_that_cron_runs_after_utc_deploy(self):
        """Playmaker 6 (This & That) is scheduled at 09:00 UTC in peak 06-11_utc, after the 00:00 UTC deploy."""
        from scripts.setup_cronjob_org import JOB_SPECS

        tat_en_jobs = [
            spec
            for spec in JOB_SPECS
            if spec["workflow"] == "daily_shorts_reels.yml"
            and spec["body"].get("inputs", {}).get("mode") == "this_and_that"
            and spec["body"].get("inputs", {}).get("lang", "en") == "en"
        ]
        self.assertEqual(len(tat_en_jobs), 1)
        job = tat_en_jobs[0]
        self.assertEqual(job["utc_hour"], 9)
        self.assertEqual(job["utc_minute"], 0)
        self.assertEqual(job["schedule"]["hours"], [9])
        self.assertEqual(job["schedule"]["minutes"], [0])
        self.assertIn("09:00 UTC", job["cron_display"])

    async def test_this_and_that_captions_use_chrono_pnum_while_loader_and_renderer_use_content_id(
        self,
    ):
        """On 2026-12-25 (chrono=54, ledger content_id!=54), captions show #54 while renderer/CSV use content_id."""
        ledger = sr.load_schedule_ledger()
        expected_content_id = int(ledger["2026-12-25"]["puzzles"]["this_and_that"])
        self.assertNotEqual(expected_content_id, 54)
        self.assertEqual(
            uds._resolve_short_game_day("this_and_that", date_override="2026-12-25"),
            (54, expected_content_id),
        )
        tat_df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
        expected_row = tat_df[tat_df["game_day"] == expected_content_id].iloc[0]

        captured = {}

        async def _fake_render_video(game_day, output_mp4, lang="en"):
            captured["game_day"] = game_day
            captured["output_mp4"] = output_mp4
            with open(output_mp4, "wb") as f:
                f.write(b"mock")
            return output_mp4

        with (
            patch(
                "render_this_and_that_final_video.render_video",
                new=AsyncMock(side_effect=_fake_render_video),
            ),
            patch.object(uds, "ensure_server_running", return_value=None),
            patch.object(uds, "get_channel_info", return_value=("Playmaker", "UC_TEST")),
            patch.object(uds, "is_youtube_already_uploaded", return_value=(False, "")),
            patch.object(uds, "load_matchday_context_for_date", return_value=None),
            patch.object(uds, "is_ig_already_posted", return_value=(False, "")),
            patch.object(uds, "check_ig_connection", return_value=("playmaker", "IG_TEST")),
            patch.object(uds, "mark_ig_as_posted", return_value=None),
            patch.object(
                uds,
                "upload_short",
                return_value=("tat54", "https://youtube.com/shorts/tat54"),
            ) as mock_yt,
            patch.object(
                uds,
                "upload_reel_now",
                return_value=("ig_tat54", "https://instagram.com/reel/ig_tat54/"),
            ) as mock_ig,
        ):
            await uds.process_all_games(
                mode="this_and_that",
                selected_game="this_and_that",
                date="2026-12-25",
                dry_run=False,
                no_youtube=False,
                no_instagram=False,
                no_tiktok=True,
            )

        try:
            self.assertEqual(captured.get("game_day"), expected_content_id)
            self.assertIn(
                f"this_and_that_day_{expected_content_id}_2026-12-25",
                captured.get("output_mp4", ""),
            )
            yt_desc = mock_yt.call_args.kwargs.get("description") or mock_yt.call_args.args[2]
            ig_caption = mock_ig.call_args.kwargs.get("caption") or mock_ig.call_args.args[1]
            self.assertIn("⚡ THIS & THAT #54:", yt_desc)
            self.assertIn("⚡ THIS & THAT #54:", ig_caption)
            self.assertNotIn(f"#{expected_content_id}:", yt_desc)
            self.assertNotIn(f"#{expected_content_id}:", ig_caption)
            self.assertIn(str(expected_row["statement_a"]), yt_desc)
            self.assertIn(str(expected_row["statement_b"]), ig_caption)
        finally:
            if captured.get("output_mp4") and os.path.exists(captured["output_mp4"]):
                os.remove(captured["output_mp4"])

    async def test_linem_up_captions_use_chrono_pnum_while_loader_and_renderer_use_content_id(self):
        """On 2026-12-20 (chrono=28, content_id=219), captions show #28 while renderer/JSON use 219."""
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", date_override="2026-12-20"),
            (28, 219),
        )
        with open(
            os.path.join(BASE_DIR, "data", "daily_linem_up_games.json"), encoding="utf-8"
        ) as f:
            games_list = json.load(f)
        row_219 = next(g for g in games_list if g.get("game_day") == 219)

        captured = {}

        def _fake_render_linemup(day, output, **kwargs):
            captured["day"] = day
            captured["output"] = output
            with open(output, "wb") as f:
                f.write(b"mock")
            return 0

        with (
            patch(
                "scripts.render_linemup_short.render_linemup_short",
                side_effect=_fake_render_linemup,
            ),
            patch.object(uds, "ensure_server_running", return_value=None),
            patch.object(uds, "get_channel_info", return_value=("Playmaker", "UC_TEST")),
            patch.object(uds, "is_youtube_already_uploaded", return_value=(False, "")),
            patch.object(uds, "load_matchday_context_for_date", return_value=None),
            patch.object(uds, "is_ig_already_posted", return_value=(False, "")),
            patch.object(uds, "check_ig_connection", return_value=("playmaker", "IG_TEST")),
            patch.object(uds, "mark_ig_as_posted", return_value=None),
            patch.object(
                uds,
                "upload_short",
                return_value=("lu28", "https://youtube.com/shorts/lu28"),
            ) as mock_yt,
            patch.object(
                uds,
                "upload_reel_now",
                return_value=("ig_lu28", "https://instagram.com/reel/ig_lu28/"),
            ) as mock_ig,
        ):
            await uds.process_all_games(
                mode="linem_up",
                selected_game="linem_up",
                date="2026-12-20",
                dry_run=False,
                no_youtube=False,
                no_instagram=False,
                no_tiktok=True,
            )

        try:
            self.assertEqual(captured.get("day"), 219)
            self.assertIn("linemup_day_219_2026-12-20", captured.get("output", ""))
            yt_desc = mock_yt.call_args.kwargs.get("description") or mock_yt.call_args.args[2]
            ig_caption = mock_ig.call_args.kwargs.get("caption") or mock_ig.call_args.args[1]
            self.assertIn("⚔️ LINE'M UP #28:", yt_desc)
            self.assertIn("⚔️ LINE'M UP #28:", ig_caption)
            self.assertNotIn("#219:", yt_desc)
            self.assertNotIn("#219:", ig_caption)
            self.assertIn(row_219["clash_name"], yt_desc)
            self.assertIn(row_219["clash_name"], ig_caption)
        finally:
            if captured.get("output") and os.path.exists(captured["output"]):
                os.remove(captured["output"])

    def test_played_with_and_teammates_2026_12_24_numbering_parity(self):
        """On 2026-12-24, Played With loads row 88 / emits #89 and Teammates loads row 8 / emits #9."""
        pw_puzzle = rps.load_played_with_puzzle(date_str="2026-12-24")
        self.assertEqual(pw_puzzle["content_id"], 88)
        self.assertEqual(pw_puzzle["game_day"], 88)
        self.assertEqual(pw_puzzle["chrono_pnum"], 89)

        pw_live, _ = fetch_daily.load_played_with(88)
        self.assertEqual(pw_puzzle["mystery_player"], pw_live["mystery_player"])

        pw_copy_en = rps.generate_social_copy(pw_puzzle, lang="en")
        self.assertIn("WHO AM I? #89", pw_copy_en["youtube_title"])
        self.assertIn("WHO AM I? #89", pw_copy_en["caption"])
        self.assertIn("#playedwith_89", pw_copy_en["hashtags"])
        self.assertNotIn("#88", pw_copy_en["youtube_title"])

        pw_copy_es = rps.generate_social_copy(pw_puzzle, lang="es")
        self.assertIn("¿QUIÉN SOY? #89", pw_copy_es["youtube_title"])
        self.assertIn("¿QUIÉN SOY? #89", pw_copy_es["caption"])
        self.assertIn("#jugocon_89", pw_copy_es["hashtags"])

        # 2026-12-26 minus 2 days = 2026-12-24 -> WHO AM I? #89
        self.assertEqual(
            uds.get_target_name_from_game("played_with", date_str="2026-12-26"),
            "WHO AM I? #89",
        )

        tm_puzzle = rts.load_teammates_puzzle(date_str="2026-12-24")
        self.assertEqual(tm_puzzle["content_id"], 8)
        self.assertEqual(tm_puzzle["chrono_pnum"], 9)
        self.assertEqual(tm_puzzle["puzzle_num"], 9)

        tm_live, _ = fetch_daily.load_teammates(8)
        self.assertEqual(tm_puzzle["main_player"]["name"], tm_live["main_player"]["name"])

        tm_copy_en = rts.generate_social_copy(tm_puzzle, lang="en")
        self.assertIn("#9", tm_copy_en["youtube_title"])
        self.assertIn("GUESS THE TEAMMATE #9", tm_copy_en["caption"])
        self.assertIn("#teammates_9", tm_copy_en["hashtags"])
        self.assertNotIn("#8", tm_copy_en["youtube_title"])

        tm_copy_es = rts.generate_social_copy(tm_puzzle, lang="es")
        self.assertIn("#9", tm_copy_es["youtube_title"])
        self.assertIn("ADIVINA AL COMPAÑERO #9", tm_copy_es["caption"])
        self.assertIn("#companeros_9", tm_copy_es["hashtags"])

    def test_arcade_upload_and_real_ui_resolve_arbitrary_date_without_static_html(self):
        """Arcade, upload_daily_shorts, and record_real_ui_short resolve 2026-12-24 without reading games/*.html."""
        import tempfile
        import render_arcade_short as ras

        real_open = open

        def _forbid_static_game_html_open(file, *args, **kwargs):
            path_str = os.fspath(file)
            norm = os.path.normpath(os.path.abspath(path_str))
            static_games_dir = os.path.normpath(os.path.join(BASE_DIR, "games"))
            if norm.startswith(static_games_dir + os.sep) and norm.endswith(".html"):
                raise AssertionError(f"Unexpected read of static checked-in HTML: {norm}")
            return real_open(file, *args, **kwargs)

        expected_tt, _ = fetch_daily.load_top_transfers(157)
        expected_td, _ = fetch_daily.load_transfer_destination(161)
        expected_ts, _ = fetch_daily.load_top_scorers(48)
        expected_cc, _ = fetch_daily.load_club_connect(8)

        with patch("builtins.open", side_effect=_forbid_static_game_html_open):
            tt_payload = ras.load_game_payload("top_transfers", target_date="2026-12-24")
            self.assertEqual(tt_payload["chrono_pnum"], 151)
            self.assertEqual(tt_payload["content_id"], 157)
            self.assertEqual(tt_payload["target_name"], expected_tt["name"])

            td_payload = ras.load_game_payload("transfer_destination", target_date="2026-12-24")
            self.assertEqual(td_payload["chrono_pnum"], 151)
            self.assertEqual(td_payload["content_id"], 161)
            self.assertEqual(td_payload["target_name"], expected_td["player_name"])

            self.assertEqual(
                uds.get_target_name_from_game("top_transfers", date_str="2026-12-24"),
                expected_tt["name"],
            )
            self.assertEqual(
                uds.get_target_name_from_game("transfer_destination", date_str="2026-12-24"),
                expected_td["player_name"],
            )
            self.assertEqual(
                uds.get_target_name_from_game("top_scorers", date_str="2026-12-24"),
                expected_ts["name"],
            )
            self.assertEqual(
                uds.get_target_name_from_game("club_connect", date_str="2026-12-24"),
                expected_cc["club"],
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                compiled = rru.compile_game_html_to_temp_dir(
                    "top_scorers", tmpdir, target_date="2026-12-24"
                )
                self.assertEqual(compiled["chrono_pnum"], 151)
                self.assertEqual(compiled["content_id"], 48)
                self.assertTrue(os.path.exists(compiled["en_html"]))
                with real_open(compiled["en_html"], encoding="utf-8") as f:
                    html = f.read()
                self.assertIn("const PUZZLE_NUMBER    = 151;", html)
                self.assertIn("const PUZZLE_ID        = 48;", html)
                self.assertIn(expected_ts["name"], html)


class TestDailyShortsNativeScheduleParity(unittest.TestCase):
    """Verifies 1-to-1 parity between daily_shorts_reels.yml native schedule and setup_cronjob_org.JOB_SPECS."""

    @classmethod
    def setUpClass(cls):
        cls.wf_path = os.path.join(BASE_DIR, ".github", "workflows", "daily_shorts_reels.yml")
        with open(cls.wf_path, encoding="utf-8") as f:
            cls.workflow_text = f.read()

    @staticmethod
    def _extract_workflow_crons(workflow_text: str) -> list[str]:
        import re

        on_block = workflow_text.split("\npermissions:\n", 1)[0]
        return re.findall(r"^\s*-\s*cron:\s*'([^']+)'", on_block, flags=re.MULTILINE)

    @staticmethod
    def _extract_step_run_script(workflow_text: str, step_name: str) -> str:
        lines = workflow_text.splitlines()
        marker = f"- name: {step_name}"
        step_idx = None
        for idx, line in enumerate(lines):
            if line.strip() == marker:
                step_idx = idx
                break
        if step_idx is None:
            raise AssertionError(f"Step {step_name!r} not found in workflow")

        start_idx = None
        run_indent = None
        for idx in range(step_idx + 1, len(lines)):
            stripped = lines[idx].lstrip(" ")
            if stripped == "run: |":
                start_idx = idx + 1
                run_indent = len(lines[idx]) - len(stripped)
                break
            if stripped.startswith("- name:"):
                break
        if start_idx is None or run_indent is None:
            raise AssertionError(f"Could not locate `run: |` block for step {step_name!r}")

        script_lines: list[str] = []
        block_indent: int | None = None
        for line in lines[start_idx:]:
            if not line.strip():
                script_lines.append("")
                continue
            indent = len(line) - len(line.lstrip(" "))
            if indent <= run_indent:
                break
            if block_indent is None:
                block_indent = indent
            script_lines.append(line[block_indent:])
        return "\n".join(script_lines) + "\n"

    def test_native_workflow_schedule_matches_job_specs_one_to_one(self):
        """Every daily_shorts_reels.yml schedule cron expression matches JOB_SPECS 1-to-1."""
        from scripts.setup_cronjob_org import (
            JOB_SPECS,
            get_daily_shorts_schedule_map,
            resolve_daily_shorts_schedule,
        )

        expected_map: dict[str, tuple[str, str]] = {}
        for spec in JOB_SPECS:
            if spec["workflow"] != "daily_shorts_reels.yml":
                continue
            hour = spec["schedule"]["hours"][0]
            minute = spec["schedule"]["minutes"][0]
            cron_expr = f"{minute} {hour} * * *"
            inputs = spec["body"]["inputs"]
            expected_map[cron_expr] = (inputs["mode"], inputs.get("lang", "en"))

        self.assertEqual(len(expected_map), 5)
        self.assertEqual(get_daily_shorts_schedule_map(), expected_map)

        # Explicitly verify all 5 English slots and zero Spanish slots
        self.assertEqual(
            expected_map,
            {
                "0 7 * * *": ("career_flight", "en"),
                "0 9 * * *": ("this_and_that", "en"),
                "0 11 * * *": ("linem_up", "en"),
                "0 14 * * *": ("played_with", "en"),
                "0 17 * * *": ("short", "en"),
            },
        )
        self.assertFalse(any(lang == "es" for _, lang in expected_map.values()))

        # Zero slots in 00-05_utc and >= 45 minutes between every adjacent pair
        slot_minutes = sorted(
            int(cron_expr.split()[1]) * 60 + int(cron_expr.split()[0]) for cron_expr in expected_map
        )
        self.assertTrue(
            all(m >= 6 * 60 for m in slot_minutes), f"Found 00-05_utc slot: {expected_map}"
        )
        for idx in range(len(slot_minutes)):
            curr_min = slot_minutes[idx]
            next_min = (
                slot_minutes[idx + 1] if idx + 1 < len(slot_minutes) else slot_minutes[0] + 1440
            )
            self.assertGreaterEqual(next_min - curr_min, 45)

        workflow_crons = self._extract_workflow_crons(self.workflow_text)
        self.assertEqual(len(workflow_crons), len(set(workflow_crons)), "Duplicate cron entries")
        self.assertEqual(set(workflow_crons), set(expected_map.keys()))

        for cron_expr in workflow_crons:
            self.assertEqual(resolve_daily_shorts_schedule(cron_expr), expected_map[cron_expr])

        with self.assertRaises(ValueError):
            resolve_daily_shorts_schedule("59 23 * * *")

    def test_resolve_slot_step_executes_for_all_schedules_and_workflow_dispatch(self):
        """Resolve Publishing Slot step maps all 5 schedule crons and preserves workflow_dispatch inputs."""
        import subprocess
        import tempfile

        from scripts.setup_cronjob_org import get_daily_shorts_schedule_map

        run_script = self._extract_step_run_script(self.workflow_text, "Resolve Publishing Slot")
        schedule_map = get_daily_shorts_schedule_map()

        with tempfile.TemporaryDirectory() as tmpdir:
            for cron_expr, (expected_mode, _expected_lang) in schedule_map.items():
                gh_out = os.path.join(tmpdir, f"out_{expected_mode}.txt")
                env = {
                    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                    "EVENT_NAME": "schedule",
                    "EVENT_SCHEDULE": cron_expr,
                    "GITHUB_OUTPUT": gh_out,
                }
                proc = subprocess.run(
                    ["bash", "-c", run_script],
                    cwd=BASE_DIR,
                    env=env,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)
                with open(gh_out, encoding="utf-8") as f:
                    outputs = dict(
                        line.split("=", 1) for line in f.read().splitlines() if "=" in line
                    )
                self.assertEqual(outputs["mode"], expected_mode)
                self.assertEqual(outputs["lang"], "en")
                self.assertEqual(outputs["dry_run"], "false")
                self.assertEqual(outputs["game"], "")
                self.assertEqual(outputs["trigger_source"], "schedule")

            # Manual workflow_dispatch with dry_run=true defaults trigger_source to manual
            gh_out_dispatch = os.path.join(tmpdir, "out_dispatch.txt")
            proc_dispatch = subprocess.run(
                ["bash", "-c", run_script],
                cwd=BASE_DIR,
                env={
                    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                    "EVENT_NAME": "workflow_dispatch",
                    "INPUT_MODE": "this_and_that",
                    "INPUT_DRY_RUN": "true",
                    "INPUT_FAST": "true",
                    "INPUT_FORCE": "false",
                    "GITHUB_OUTPUT": gh_out_dispatch,
                },
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc_dispatch.returncode, 0, proc_dispatch.stderr)
            with open(gh_out_dispatch, encoding="utf-8") as f:
                dispatch_outputs = dict(
                    line.split("=", 1) for line in f.read().splitlines() if "=" in line
                )
            self.assertEqual(dispatch_outputs["mode"], "this_and_that")
            self.assertEqual(dispatch_outputs["lang"], "en")
            self.assertEqual(dispatch_outputs["dry_run"], "true")
            self.assertEqual(dispatch_outputs["fast"], "true")
            self.assertEqual(dispatch_outputs["trigger_source"], "manual")

            # Automated cron-job.org workflow_dispatch preserves trigger_source=cronjob_org
            gh_out_cron = os.path.join(tmpdir, "out_cron.txt")
            proc_cron = subprocess.run(
                ["bash", "-c", run_script],
                cwd=BASE_DIR,
                env={
                    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                    "EVENT_NAME": "workflow_dispatch",
                    "INPUT_MODE": "short",
                    "INPUT_TRIGGER_SOURCE": "cronjob_org",
                    "GITHUB_OUTPUT": gh_out_cron,
                },
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc_cron.returncode, 0, proc_cron.stderr)
            with open(gh_out_cron, encoding="utf-8") as f:
                cron_outputs = dict(
                    line.split("=", 1) for line in f.read().splitlines() if "=" in line
                )
            self.assertEqual(cron_outputs["mode"], "short")
            self.assertEqual(cron_outputs["trigger_source"], "cronjob_org")

            # Unknown schedule fails fast
            gh_out_bad = os.path.join(tmpdir, "out_bad.txt")
            proc_bad = subprocess.run(
                ["bash", "-c", run_script],
                cwd=BASE_DIR,
                env={
                    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                    "EVENT_NAME": "schedule",
                    "EVENT_SCHEDULE": "59 23 * * *",
                    "GITHUB_OUTPUT": gh_out_bad,
                },
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(proc_bad.returncode, 0)

    def test_native_schedule_disable_gate_and_concurrency_preserved(self):
        """build-and-publish gates native schedule with DISABLE_NATIVE_SHORTS_SCHEDULE and keeps concurrency."""
        self.assertIn("vars.DISABLE_NATIVE_SHORTS_SCHEDULE != 'true'", self.workflow_text)
        self.assertIn("github.event_name != 'schedule'", self.workflow_text)
        self.assertIn("group: daily-shorts-reels", self.workflow_text)
        self.assertIn("cancel-in-progress: false", self.workflow_text)

    def test_publish_window_guard_helper_and_workflow_step(self):
        """Check Publish Window blocks out-of-window dispatches and allows in-window/force/dry_run/schedule."""
        import subprocess
        import tempfile

        from scripts.setup_cronjob_org import (
            check_publish_window,
            get_daily_shorts_mode_schedule_map,
        )

        self.assertEqual(
            get_daily_shorts_mode_schedule_map(),
            {
                "career_flight": (7, 0),
                "this_and_that": (9, 0),
                "linem_up": (11, 0),
                "played_with": (14, 0),
                "short": (17, 0),
            },
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            # 1. Out-of-window legacy trough dispatches (this_and_that at 23:01 UTC, linem_up at 03:00 UTC)
            for mode, utc_ts, expected_window in (
                ("this_and_that", "2026-12-26T23:01:00Z", "08:45-10:30 UTC"),
                ("linem_up", "2026-12-26T03:00:00Z", "10:45-12:30 UTC"),
            ):
                gh_out = os.path.join(tmpdir, f"out_{mode}_skip.txt")
                summary = os.path.join(tmpdir, f"summary_{mode}_skip.md")
                res = check_publish_window(
                    mode,
                    now_utc=utc_ts,
                    event_name="workflow_dispatch",
                    trigger_source="manual",
                    force=False,
                    dry_run=False,
                    github_output=gh_out,
                    step_summary=summary,
                )
                self.assertTrue(res["skip"])
                self.assertFalse(res["in_window"])
                self.assertEqual(res["reason"], "out_of_window")
                self.assertEqual(res["window"], expected_window)
                with open(gh_out, encoding="utf-8") as f:
                    out_text = f.read()
                self.assertIn("skip=true\n", out_text)
                self.assertIn("reason=out_of_window\n", out_text)
                with open(summary, encoding="utf-8") as f:
                    summary_text = f.read()
                self.assertIn(mode, summary_text)
                self.assertIn("manual", summary_text)
                self.assertIn(utc_ts, summary_text)
                self.assertIn(expected_window, summary_text)
                self.assertIn("force=true", summary_text)

            # 2. In-window dispatch for this_and_that at 09:05 UTC (and boundaries -15m / +90m)
            for utc_ts in (
                "2026-12-26T08:45:00Z",
                "2026-12-26T09:05:00Z",
                "2026-12-26T10:30:00Z",
            ):
                res_in = check_publish_window(
                    "this_and_that",
                    now_utc=utc_ts,
                    event_name="workflow_dispatch",
                    trigger_source="cronjob_org",
                    force=False,
                    dry_run=False,
                )
                self.assertFalse(res_in["skip"], f"Expected in-window at {utc_ts}")
                self.assertTrue(res_in["in_window"])
                self.assertEqual(res_in["reason"], "in_window")

            # Just outside -15m / +90m boundaries skips
            for utc_ts in ("2026-12-26T08:44:59Z", "2026-12-26T10:30:01Z"):
                res_edge = check_publish_window(
                    "this_and_that",
                    now_utc=utc_ts,
                    event_name="workflow_dispatch",
                    trigger_source="cronjob_org",
                    force=False,
                    dry_run=False,
                )
                self.assertTrue(res_edge["skip"], f"Expected out-of-window at {utc_ts}")

            # 3. force=true and dry_run=true bypass the window guard outside peak hours
            res_force = check_publish_window(
                "this_and_that",
                now_utc="2026-12-26T23:01:00Z",
                event_name="workflow_dispatch",
                trigger_source="manual",
                force=True,
                dry_run=False,
            )
            self.assertFalse(res_force["skip"])
            self.assertEqual(res_force["reason"], "force")

            res_dry = check_publish_window(
                "linem_up",
                now_utc="2026-12-26T03:00:00Z",
                event_name="workflow_dispatch",
                trigger_source="manual",
                force=False,
                dry_run=True,
            )
            self.assertFalse(res_dry["skip"])
            self.assertEqual(res_dry["reason"], "dry_run")

            # 4. Native schedule runs are always exempt even if delayed outside window
            res_sched = check_publish_window(
                "this_and_that",
                now_utc="2026-12-26T23:01:00Z",
                event_name="schedule",
                trigger_source="schedule",
                force=False,
                dry_run=False,
            )
            self.assertFalse(res_sched["skip"])
            self.assertEqual(res_sched["reason"], "native_schedule")

            # 5. Unscheduled modes (auto, carousel, all) remain usable
            for unscheduled_mode in ("auto", "carousel", "all"):
                res_unsched = check_publish_window(
                    unscheduled_mode,
                    now_utc="2026-12-26T03:00:00Z",
                    event_name="workflow_dispatch",
                    trigger_source="manual",
                    force=False,
                    dry_run=False,
                )
                self.assertFalse(res_unsched["skip"])
                self.assertEqual(res_unsched["reason"], "unscheduled_mode")

            # 6. Extracted Check Publish Window workflow step runs cleanly and exits 0
            window_script = self._extract_step_run_script(
                self.workflow_text, "Check Publish Window"
            )
            step_cases = [
                (
                    "this_and_that",
                    "workflow_dispatch",
                    "manual",
                    "false",
                    "false",
                    "2026-12-26T23:01:00Z",
                    "true",
                ),
                (
                    "linem_up",
                    "workflow_dispatch",
                    "manual",
                    "false",
                    "false",
                    "2026-12-26T03:00:00Z",
                    "true",
                ),
                (
                    "this_and_that",
                    "workflow_dispatch",
                    "cronjob_org",
                    "false",
                    "false",
                    "2026-12-26T09:05:00Z",
                    "false",
                ),
                (
                    "this_and_that",
                    "workflow_dispatch",
                    "manual",
                    "true",
                    "false",
                    "2026-12-26T23:01:00Z",
                    "false",
                ),
                (
                    "linem_up",
                    "workflow_dispatch",
                    "manual",
                    "false",
                    "true",
                    "2026-12-26T03:00:00Z",
                    "false",
                ),
                (
                    "this_and_that",
                    "schedule",
                    "schedule",
                    "false",
                    "false",
                    "2026-12-26T23:01:00Z",
                    "false",
                ),
            ]
            for idx, (mode, ev, src, force_val, dry_val, now_ts, expected_skip) in enumerate(
                step_cases
            ):
                gh_out = os.path.join(tmpdir, f"wf_out_{idx}.txt")
                summary = os.path.join(tmpdir, f"wf_summary_{idx}.md")
                proc = subprocess.run(
                    ["bash", "-c", window_script],
                    cwd=BASE_DIR,
                    env={
                        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                        "EVENT_NAME": ev,
                        "INPUT_MODE": mode,
                        "INPUT_TRIGGER_SOURCE": src,
                        "INPUT_FORCE": force_val,
                        "INPUT_DRY_RUN": dry_val,
                        "PUBLISH_WINDOW_NOW_UTC": now_ts,
                        "GITHUB_OUTPUT": gh_out,
                        "GITHUB_STEP_SUMMARY": summary,
                    },
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)
                with open(gh_out, encoding="utf-8") as f:
                    outputs = dict(
                        line.split("=", 1) for line in f.read().splitlines() if "=" in line
                    )
                self.assertEqual(outputs["skip"], expected_skip, f"Case {idx}: {outputs}")
                if expected_skip == "true":
                    with open(summary, encoding="utf-8") as f:
                        summary_text = f.read()
                    self.assertIn(mode, summary_text)
                    self.assertIn("force=true", summary_text)


if __name__ == "__main__":
    unittest.main()
