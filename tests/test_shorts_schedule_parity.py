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

import datetime
import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

import pandas as pd

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import fetch_daily
import render_played_with_short as rps
import render_teammates_short as rts
import render_ugc_short as rugc
from scripts import schedule_resolver as sr
from scripts import upload_daily_shorts as uds


def _load_games_by_id() -> dict[str, dict]:
    with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
        games = json.load(f)
    return {g["id"]: g for g in games if isinstance(g, dict) and g.get("id")}


def _expected_from_fetch_daily(game_id: str, target_date: datetime.date, games_by_id: dict) -> int:
    game = games_by_id[game_id]
    _, content_id = fetch_daily.puzzle_for_offset(
        0,
        launch_date_str=game["launchDate"],
        game_id=game_id,
        cycle_days=game.get("cycleDays"),
        base_date=target_date,
    )
    return content_id if content_id is not None else 1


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
            expected["this_and_that"],
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", date_override="2026-12-20"),
            expected["linem_up"],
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
                _expected_from_fetch_daily("this_and_that", d, self.games_by_id),
                f"this_and_that mismatch on {d_str}",
            )
            self.assertEqual(
                uds._resolve_short_game_day("linem_up", date_override=d_str),
                _expected_from_fetch_daily("linem_up", d, self.games_by_id),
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
            ),
            (
                "linem_up",
                datetime.date(2026, 11, 22),
                lambda d: uds._resolve_short_game_day("linem_up", date_override=d),
            ),
        ]
        for game_id, d, resolver_fn in pre_launch_cases:
            self.assertEqual(
                sr.resolve_game_puzzle_ids(game_id, target_date=d),
                (None, None),
                f"Expected (None, None) for pre-launch {game_id} on {d}",
            )
            self.assertEqual(
                resolver_fn(d),
                1,
                f"Expected pre-launch fallback 1 for {game_id} on {d}",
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
            _expected_from_fetch_daily("this_and_that", future_date, self.games_by_id),
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", date_override=future_date),
            _expected_from_fetch_daily("linem_up", future_date, self.games_by_id),
        )

        # Missing ledger path falls back cleanly to linear modulo from games.json
        chrono, content = sr.resolve_game_puzzle_ids(
            "teammates",
            target_date=datetime.date(2026, 12, 20),
            ledger_path="/nonexistent/puzzle_schedule_ledger.json",
        )
        self.assertEqual((chrono, content), (5, 5))

    def test_ugc_short_uses_operational_date_asia_jerusalem_across_midnight_utc(self):
        """render_ugc_short.get_today_puzzle_day uses Asia/Jerusalem operational date (e.g., 23:30 UTC -> next local day)."""
        import scripts.social_uploader_utils as suu

        # 2026-12-19 23:30 UTC is 2026-12-20 01:30 in Asia/Jerusalem (UTC+2)
        utc_2330 = datetime.datetime(2026, 12, 19, 23, 30, 0, tzinfo=datetime.UTC)

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is not None:
                    return utc_2330.astimezone(tz)
                return utc_2330.replace(tzinfo=None)

        with patch.object(suu.datetime, "datetime", _FakeDateTime):
            self.assertEqual(suu.get_operational_date(), datetime.date(2026, 12, 20))
            self.assertEqual(
                rugc.get_today_puzzle_day("passport_fc"),
                _expected_from_fetch_daily(
                    "passport_fc", datetime.date(2026, 12, 20), self.games_by_id
                ),
            )
            self.assertEqual(
                rugc.get_today_puzzle_day("player_chain"),
                _expected_from_fetch_daily(
                    "player_chain", datetime.date(2026, 12, 20), self.games_by_id
                ),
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
            uds._resolve_short_game_day("this_and_that", day=12, date_override="2026-12-20"), 12
        )
        self.assertEqual(
            uds._resolve_short_game_day("linem_up", day=19, date_override="2026-12-20"), 19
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


if __name__ == "__main__":
    unittest.main()
