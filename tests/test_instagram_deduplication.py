#!/usr/bin/env python3
"""
tests/test_instagram_deduplication.py
======================================
Unit tests for Instagram Reel deduplication logic, verifying that:
1. Different games on the same date with identical Matchday Special badges
   (e.g., '⚔️ MADRID DERBY SPECIAL!') are NOT falsely deduplicated.
2. Only matching game patterns or target names trigger deduplication.
3. UGC format captions across morning (Player Chain) and evening (Passport FC)
   do NOT falsely deduplicate due to generic phrases like "player to play for".
"""

import unittest
from unittest.mock import patch, MagicMock
import json

from scripts.instagram_uploader import is_already_posted


class TestInstagramDeduplication(unittest.TestCase):
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_matchday_different_games_no_false_positive(
        self, mock_urlopen, mock_load_config, mock_load_ledger
    ):
        mock_load_ledger.return_value = {}
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        # Simulate Instagram Graph API response having only Top Transfers posted on 2026-09-20
        mock_api_data = {
            "data": [
                {
                    "id": "18485664532111126",
                    "timestamp": "2026-09-20T13:04:18+0000",
                    "permalink": "https://www.instagram.com/reel/DdgpjbUDVfv/",
                    "caption": "⚔️ MADRID DERBY SPECIAL!\nCan you guess COTE D'IVOIRE's record transfers? ⚽\n\nComment your score below! 👇\n\n🎮 Play today's free daily puzzles at: playmaker.best\n#DerbiMadrileno #RealMadrid #Atleti #LaLiga",
                }
            ]
        }

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        # 1. Top transfers on 2026-09-20 should be detected as already posted
        is_top_posted, top_url = is_already_posted(
            "top_transfers", "2026-09-20", target_name="COTE D'IVOIRE"
        )
        self.assertTrue(is_top_posted)
        self.assertEqual(top_url, "https://www.instagram.com/reel/DdgpjbUDVfv/")

        # 2. Transfer destination (evening game) on 2026-09-20 MUST NOT be marked as already posted!
        is_dest_posted, dest_url = is_already_posted(
            "transfer_destination", "2026-09-20", target_name="Julian Alvarez"
        )
        self.assertFalse(is_dest_posted)
        self.assertEqual(dest_url, "")

    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_ugc_shorts_distinct_target_deduplication(
        self, mock_urlopen, mock_load_config, mock_load_ledger
    ):
        """
        Verifies that a morning Player Chain UGC post (e.g. Chelsea & France)
        does NOT prevent an evening Passport FC UGC post (e.g. Borussia Dortmund & France).
        """
        mock_load_ledger.return_value = {}
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        mock_api_data = {
            "data": [
                {
                    "id": "18115980182075523",
                    "timestamp": "2026-09-26T09:28:59+0000",
                    "permalink": "https://www.instagram.com/reel/DdvtrZ-D1-X/",
                    "caption": (
                        "Name ONE France player to play for Chelsea that NO ONE ELSE in the comments will say.\n\n"
                        "I'll start... Malo Gusto\n\nDrop yours below 👇⚽️\n\n"
                        "Play today's full Player Chain puzzle at the link in bio!\n\n#football #soccer"
                    ),
                }
            ]
        }

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        # Morning Player Chain for Chelsea & France should be detected as already posted
        is_pc_posted, pc_url = is_already_posted(
            "player_chain", "2026-09-26", target_name="Chelsea & France"
        )
        self.assertTrue(is_pc_posted)
        self.assertEqual(pc_url, "https://www.instagram.com/reel/DdvtrZ-D1-X/")

        # Evening Passport FC for Borussia Dortmund & France MUST NOT be marked as already posted!
        is_pfc_posted, pfc_url = is_already_posted(
            "passport_fc", "2026-09-26", target_name="Borussia Dortmund & France"
        )
        self.assertFalse(is_pfc_posted)
        self.assertEqual(pfc_url, "")

    @patch("scripts.instagram_uploader.mark_as_posted")
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_instagram_utc_late_evening_stays_on_utc_date(
        self, mock_urlopen, mock_load_config, mock_load_ledger, _mock_mark
    ):
        """
        A post published at 22:15 UTC on 2026-09-20 stays on UTC operational date 2026-09-20.
        Checking operational date 2026-09-20 must match it and 2026-09-21 must not.
        """
        mock_load_ledger.return_value = {}
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        mock_api_data = {
            "data": [
                {
                    "id": "18485664532999999",
                    "timestamp": "2026-09-20T22:15:00+0000",
                    "permalink": "https://www.instagram.com/reel/LateNight/",
                    "caption": "WHO AM I? #20 ⚽️🤔\n\nI played with these 5 teammates during my career:\n• Koke\n#playedwith_20",
                }
            ]
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        posted, url = is_already_posted("played_with", "2026-09-20", target_name="WHO AM I? #20")
        self.assertTrue(posted)
        self.assertEqual(url, "https://www.instagram.com/reel/LateNight/")

        # Should NOT roll over to next UTC date 2026-09-21
        posted_next, _ = is_already_posted("played_with", "2026-09-21", target_name="WHO AM I? #20")
        self.assertFalse(posted_next)

    @patch("scripts.instagram_uploader.mark_as_posted")
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_instagram_game_patterns_fallback_for_new_modes(
        self, mock_urlopen, mock_load_config, mock_load_ledger, _mock_mark
    ):
        """
        Verifies played_with, this_and_that, and linem_up match via game_patterns fallback
        even when target_name does not match verbatim in the caption.
        """
        mock_load_ledger.return_value = {}
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        cases = [
            (
                "played_with",
                "Hidden Answer Not In Caption",
                "WHO AM I? #1 ⚽️🤔\n\nI played with these 5 teammates... #playedwith_1",
            ),
            (
                "this_and_that",
                "Mismatched Target",
                "⚡ THIS & THAT #5: Premier League & Champions League\nCan you name the players who match BOTH?",
            ),
            (
                "linem_up",
                "Mismatched Clash",
                "⚔️ LINE'M UP #2: Juventus FC vs FC Barcelona!\n8 Starter Head-to-Head Battles! #linemup",
            ),
        ]

        for game_id, target_name, caption in cases:
            mock_api_data = {
                "data": [
                    {
                        "id": f"ig_{game_id}",
                        "timestamp": "2026-10-05T10:00:00+0000",
                        "permalink": f"https://www.instagram.com/reel/{game_id}/",
                        "caption": caption,
                    }
                ]
            }
            mock_resp = MagicMock()
            mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            posted, url = is_already_posted(game_id, "2026-10-05", target_name=target_name)
            self.assertTrue(posted, f"Expected {game_id} to match via game_patterns fallback")
            self.assertEqual(url, f"https://www.instagram.com/reel/{game_id}/")

    @patch("scripts.instagram_uploader.mark_as_posted")
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_instagram_reconciled_bilingual_game_patterns_fallback(
        self, mock_urlopen, mock_load_config, mock_load_ledger, _mock_mark
    ):
        """
        Verifies reconciled English and Spanish fallback patterns match for
        top_transfers, transfer_destination, and career_flight without false positives
        across unrelated modes.
        """
        mock_load_ledger.return_value = {}
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        cases = [
            (
                "top_transfers",
                "es",
                "¿Adivinas el fichaje #1 de este club? https://playmaker.best/es/games/top_transfers.html",
                ("passport_fc", "club_connect", "career_flight"),
            ),
            (
                "top_transfers",
                "es",
                "Top 5 fichajes record del verano https://playmaker.best/es/games/top_transfers.html",
                ("passport_fc", "club_connect", "transfer_destination"),
            ),
            (
                "transfer_destination",
                "es",
                "Adivina la carrera de esta leyenda https://playmaker.best/es/games/transfer_destination.html",
                ("top_transfers", "career_flight", "player_chain"),
            ),
            (
                "transfer_destination",
                "es",
                "Carrera del jugador misterioso hoy https://playmaker.best/es/games/transfer_destination.html",
                ("top_transfers", "career_flight", "passport_fc"),
            ),
            (
                "career_flight",
                "en",
                "Tracing this star's flight path across Europe! https://playmaker.best/games/career_flight.html",
                ("top_transfers", "transfer_destination", "player_chain"),
            ),
            (
                "career_flight",
                "en",
                "Where did he play next? Guess the clubs! https://playmaker.best/games/career_flight.html",
                ("top_transfers", "transfer_destination", "club_connect"),
            ),
            (
                "career_flight",
                "es",
                "Siguiendo toda la ruta de vuelos por el mundo https://playmaker.best/es/games/career_flight.html",
                ("top_transfers", "passport_fc", "player_chain"),
            ),
            (
                "career_flight",
                "es",
                "¿Dónde jugó? Adivina todos sus clubes https://playmaker.best/es/games/career_flight.html",
                ("top_transfers", "transfer_destination", "club_connect"),
            ),
        ]

        for idx, (game_id, lang, caption, unrelated_modes) in enumerate(cases):
            permalink = f"https://www.instagram.com/reel/{game_id}_{idx}/"
            mock_api_data = {
                "data": [
                    {
                        "id": f"ig_{game_id}_{idx}",
                        "timestamp": "2026-10-06T10:00:00+0000",
                        "permalink": permalink,
                        "caption": caption,
                    }
                ]
            }
            mock_resp = MagicMock()
            mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            posted, url = is_already_posted(
                game_id, "2026-10-06", target_name="Unmatched Target", lang=lang
            )
            self.assertTrue(posted, f"Expected IG {game_id} ({lang}) to match: {caption!r}")
            self.assertEqual(url, permalink)

            for other_mode in unrelated_modes:
                other_posted, other_url = is_already_posted(
                    other_mode, "2026-10-06", target_name="Unmatched Target", lang=lang
                )
                self.assertFalse(
                    other_posted,
                    f"Unexpected IG false positive for {other_mode} on {game_id} caption: {caption!r}",
                )
                self.assertEqual(other_url, "")

        # Unknown mode safely returns False via empty fallback tuple
        unknown_posted, unknown_url = is_already_posted(
            "unknown_mode", "2026-10-06", target_name="Unmatched Target", lang="en"
        )
        self.assertFalse(unknown_posted)
        self.assertEqual(unknown_url, "")


class TestYouTubeDeduplication(unittest.TestCase):
    @staticmethod
    def _import_youtube_uploader():
        import importlib
        import sys
        import types

        try:
            return importlib.import_module("scripts.youtube_uploader")
        except ModuleNotFoundError:
            stub_names = [
                "google",
                "google.auth",
                "google.auth.transport",
                "google.auth.transport.requests",
                "google_auth_oauthlib",
                "google_auth_oauthlib.flow",
                "googleapiclient",
                "googleapiclient.discovery",
                "googleapiclient.errors",
                "googleapiclient.http",
            ]
            created = {}
            for name in stub_names:
                if name not in sys.modules:
                    mod = types.ModuleType(name)
                    if name == "googleapiclient.http":
                        mod.MediaFileUpload = MagicMock()
                    if name == "googleapiclient.errors":

                        class _StubHttpError(Exception):
                            def __init__(self, resp, content=b"", uri=None):
                                self.resp = resp
                                self.content = content
                                self.uri = uri
                                super().__init__(f"HTTP {getattr(resp, 'status', '')}")

                        mod.HttpError = _StubHttpError
                    if name == "google.auth.transport.requests":
                        mod.Request = MagicMock()
                    sys.modules[name] = mod
                    created[name] = mod
                    if "." in name:
                        parent, child = name.rsplit(".", 1)
                        if parent in sys.modules:
                            setattr(sys.modules[parent], child, mod)
            return importlib.import_module("scripts.youtube_uploader")

    def _mock_youtube(self, playlist_items):
        yt = MagicMock()
        yt.channels.return_value.list.return_value.execute.return_value = {
            "items": [{"contentDetails": {"relatedPlaylists": {"uploads": "UU_TEST"}}}]
        }
        yt.playlistItems.return_value.list.return_value.execute.return_value = {
            "items": playlist_items
        }
        return yt

    def test_youtube_utc_late_evening_stays_on_utc_date(self):
        yt_mod = self._import_youtube_uploader()
        is_youtube_already_uploaded = yt_mod.is_youtube_already_uploaded

        yt = self._mock_youtube(
            [
                {
                    "snippet": {
                        "publishedAt": "2026-09-20T21:30:00Z",
                        "title": "WHO AM I? #20 | I played with Savić & Pasqual... Can you guess me? ⚽️ #Shorts",
                        "description": "WHO AM I? #20",
                        "resourceId": {"videoId": "vid_late_night"},
                    }
                }
            ]
        )

        # 21:30 UTC on 2026-09-20 stays on UTC date 2026-09-20
        uploaded, url = is_youtube_already_uploaded(
            "played_with", target_name="WHO AM I? #20", date_str="2026-09-20", youtube=yt
        )
        self.assertTrue(uploaded)
        self.assertEqual(url, "https://youtube.com/shorts/vid_late_night")

        uploaded_next, _ = is_youtube_already_uploaded(
            "played_with", target_name="WHO AM I? #20", date_str="2026-09-21", youtube=yt
        )
        self.assertFalse(uploaded_next)

    def test_youtube_game_patterns_fallback_for_played_with_this_and_that_linem_up(self):
        yt_mod = self._import_youtube_uploader()
        is_youtube_already_uploaded = yt_mod.is_youtube_already_uploaded

        cases = [
            (
                "played_with",
                "Different Clue",
                "WHO AM I? #1 ⚽️ Guess this footballer from 5 teammates! #Shorts",
                "WHO AM I? #1 #playedwith_1",
                "vid_pw",
            ),
            (
                "this_and_that",
                "Different Statement",
                "Name ONE player for Real Madrid & Brazil ⚽️ #Shorts",
                "⚡ THIS & THAT #4: Real Madrid & Brazil #thisandthat",
                "vid_tat",
            ),
            (
                "linem_up",
                "Different Clash",
                "Real Madrid vs Atlético de Madrid: Who was BETTER in their prime? ⚔️ #Shorts",
                "⚔️ LINE'M UP #1 #linemup",
                "vid_lu",
            ),
        ]

        for game_id, target_name, title, desc, vid_id in cases:
            yt = self._mock_youtube(
                [
                    {
                        "snippet": {
                            "publishedAt": "2026-10-05T11:00:00Z",
                            "title": title,
                            "description": desc,
                            "resourceId": {"videoId": vid_id},
                        }
                    }
                ]
            )
            uploaded, url = is_youtube_already_uploaded(
                game_id, target_name=target_name, date_str="2026-10-05", youtube=yt
            )
            self.assertTrue(uploaded, f"Expected YouTube {game_id} fallback match")
            self.assertEqual(url, f"https://youtube.com/shorts/{vid_id}")

    def test_youtube_reconciled_bilingual_game_patterns_fallback(self):
        from scripts.social_uploader_utils import GAME_DEDUP_PATTERNS

        yt_mod = self._import_youtube_uploader()
        self.assertIs(yt_mod.GAME_DEDUP_PATTERNS, GAME_DEDUP_PATTERNS)
        is_youtube_already_uploaded = yt_mod.is_youtube_already_uploaded

        cases = [
            (
                "top_transfers",
                "es",
                "¿Adivinas el fichaje #1 del club? #Shorts",
                "Juega en https://playmaker.best/es/games/top_transfers.html?utm_content=es",
                "vid_tt_es_1",
                ("passport_fc", "club_connect", "career_flight"),
            ),
            (
                "top_transfers",
                "es",
                "Top 5 fichajes record #Shorts",
                "Juega en https://playmaker.best/es/games/top_transfers.html?utm_content=es",
                "vid_tt_es_2",
                ("passport_fc", "club_connect", "transfer_destination"),
            ),
            (
                "transfer_destination",
                "es",
                "Adivina la carrera de esta estrella #Shorts",
                "Juega en https://playmaker.best/es/games/transfer_destination.html?utm_content=es",
                "vid_td_es_1",
                ("top_transfers", "career_flight", "player_chain"),
            ),
            (
                "transfer_destination",
                "es",
                "Carrera del jugador misterioso #Shorts",
                "Juega en https://playmaker.best/es/games/transfer_destination.html?utm_content=es",
                "vid_td_es_2",
                ("top_transfers", "career_flight", "passport_fc"),
            ),
            (
                "career_flight",
                "en",
                "Tracing his flight path across Europe #Shorts",
                "Play at https://playmaker.best/games/career_flight.html",
                "vid_cf_en_1",
                ("top_transfers", "transfer_destination", "player_chain"),
            ),
            (
                "career_flight",
                "en",
                "Where did he play next? #Shorts",
                "Play at https://playmaker.best/games/career_flight.html",
                "vid_cf_en_2",
                ("top_transfers", "transfer_destination", "club_connect"),
            ),
            (
                "career_flight",
                "es",
                "Ruta de vuelos por el mundo #Shorts",
                "Juega en https://playmaker.best/es/games/career_flight.html?utm_content=es",
                "vid_cf_es_1",
                ("top_transfers", "passport_fc", "player_chain"),
            ),
            (
                "career_flight",
                "es",
                "¿Dónde jugó? Adivina sus clubes #Shorts",
                "Juega en https://playmaker.best/es/games/career_flight.html?utm_content=es",
                "vid_cf_es_2",
                ("top_transfers", "transfer_destination", "club_connect"),
            ),
        ]

        for game_id, lang, title, desc, vid_id, unrelated_modes in cases:
            yt = self._mock_youtube(
                [
                    {
                        "snippet": {
                            "publishedAt": "2026-10-06T11:00:00Z",
                            "title": title,
                            "description": desc,
                            "resourceId": {"videoId": vid_id},
                        }
                    }
                ]
            )
            uploaded, url = is_youtube_already_uploaded(
                game_id,
                target_name="Unmatched Target",
                date_str="2026-10-06",
                youtube=yt,
                lang=lang,
            )
            self.assertTrue(uploaded, f"Expected YT {game_id} ({lang}) to match: {title!r}")
            self.assertEqual(url, f"https://youtube.com/shorts/{vid_id}")

            for other_mode in unrelated_modes:
                other_uploaded, other_url = is_youtube_already_uploaded(
                    other_mode,
                    target_name="Unmatched Target",
                    date_str="2026-10-06",
                    youtube=yt,
                    lang=lang,
                )
                self.assertFalse(
                    other_uploaded,
                    f"Unexpected YT false positive for {other_mode} on {game_id} title: {title!r}",
                )
                self.assertEqual(other_url, "")

    def test_youtube_is_already_uploaded_forwards_date_str(self):
        yt_mod = self._import_youtube_uploader()
        yt = self._mock_youtube([])

        with patch.object(
            yt_mod, "build_default_metadata", return_value=("Expected Title #Shorts", "", [])
        ) as mock_meta:
            yt_mod.is_youtube_already_uploaded(
                "top_transfers", target_name="Arsenal", date_str="2026-10-12", youtube=yt
            )

        mock_meta.assert_called_once_with("top_transfers", "Arsenal", date_str="2026-10-12")

    def test_youtube_upload_short_preserves_shorts_tag_on_long_titles(self):
        import os
        import tempfile

        yt_mod = self._import_youtube_uploader()

        cases = [
            "A" * 105 + " #Shorts",
            "B" * 105 + " #shorts",
            "C" * 95 + " #shorts",
            "D" * 110,
        ]

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"video")
            tmp_video = f.name

        try:
            for raw_title in cases:
                mock_yt = MagicMock()
                mock_req = MagicMock()
                mock_req.next_chunk.return_value = (None, {"id": "vid_123"})
                mock_yt.videos.return_value.insert.return_value = mock_req

                with (
                    patch.object(yt_mod, "get_authenticated_service", return_value=mock_yt),
                    patch.object(yt_mod, "get_channel_info", return_value=("Playmaker", "UC_123")),
                    patch.object(yt_mod, "MediaFileUpload", return_value=MagicMock()),
                ):
                    vid_id, url = yt_mod.upload_short(tmp_video, title=raw_title)

                self.assertEqual(vid_id, "vid_123")
                self.assertEqual(url, "https://youtube.com/shorts/vid_123")
                sent_title = mock_yt.videos.return_value.insert.call_args.kwargs["body"]["snippet"][
                    "title"
                ]
                self.assertLessEqual(
                    len(sent_title), 100, f"Title exceeded 100 chars: {sent_title!r}"
                )
                self.assertIn("#Shorts", sent_title)
        finally:
            if os.path.exists(tmp_video):
                os.remove(tmp_video)

    def test_youtube_upload_short_retries_transient_5xx_and_fails_fast_on_4xx(self):
        import os
        import tempfile

        yt_mod = self._import_youtube_uploader()
        http_err_cls = yt_mod.googleapiclient.errors.HttpError

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"video")
            tmp_video = f.name

        try:
            # 1. Transient 503 followed by success retries and completes
            mock_yt = MagicMock()
            mock_req = MagicMock()
            err_503 = http_err_cls(MagicMock(status=503, reason="Service Unavailable"), b"503")
            err_500 = http_err_cls(MagicMock(status=500, reason="Internal Error"), b"500")
            mock_req.next_chunk.side_effect = [err_503, err_500, (None, {"id": "vid_ok"})]
            mock_yt.videos.return_value.insert.return_value = mock_req

            with (
                patch.object(yt_mod, "get_authenticated_service", return_value=mock_yt),
                patch.object(yt_mod, "get_channel_info", return_value=("Playmaker", "UC_123")),
                patch.object(yt_mod, "MediaFileUpload", return_value=MagicMock()),
                patch.object(yt_mod.time, "sleep") as mock_sleep,
            ):
                vid_id, _ = yt_mod.upload_short(tmp_video, title="Retry Test #Shorts")

            self.assertEqual(vid_id, "vid_ok")
            self.assertEqual(mock_req.next_chunk.call_count, 3)
            self.assertEqual(mock_sleep.call_count, 2)

            # 2. Non-5xx (e.g. 403 quotaExceeded) fails fast without retrying
            mock_yt_403 = MagicMock()
            mock_req_403 = MagicMock()
            err_403 = http_err_cls(MagicMock(status=403, reason="Forbidden"), b"quotaExceeded")
            mock_req_403.next_chunk.side_effect = err_403
            mock_yt_403.videos.return_value.insert.return_value = mock_req_403

            with (
                patch.object(yt_mod, "get_authenticated_service", return_value=mock_yt_403),
                patch.object(yt_mod, "get_channel_info", return_value=("Playmaker", "UC_123")),
                patch.object(yt_mod, "MediaFileUpload", return_value=MagicMock()),
                patch.object(yt_mod.time, "sleep") as mock_sleep_403,
            ):
                with self.assertRaises(http_err_cls):
                    yt_mod.upload_short(tmp_video, title="Quota Fail #Shorts")

            self.assertEqual(mock_req_403.next_chunk.call_count, 1)
            mock_sleep_403.assert_not_called()
        finally:
            if os.path.exists(tmp_video):
                os.remove(tmp_video)


class TestInstagramPollingAndCDNHardening(unittest.TestCase):
    @patch("scripts.instagram_uploader.time.sleep")
    @patch("urllib.request.urlopen")
    def test_wait_for_container_reraises_on_error(self, mock_urlopen, _mock_sleep):
        from scripts.instagram_uploader import wait_for_container

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {"status_code": "ERROR", "status": "Invalid image aspect ratio"}
        ).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        with self.assertRaises(RuntimeError) as ctx:
            wait_for_container("cont_err", "tok", max_attempts=5, delay=0)

        self.assertIn("Invalid image aspect ratio", str(ctx.exception))
        self.assertEqual(mock_urlopen.call_count, 1)

    @patch("scripts.instagram_uploader.time.sleep")
    @patch("urllib.request.urlopen")
    def test_wait_for_container_returns_false_on_timeout(self, mock_urlopen, _mock_sleep):
        from scripts.instagram_uploader import wait_for_container

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps({"status_code": "IN_PROGRESS"}).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        result = wait_for_container("cont_slow", "tok", max_attempts=3, delay=0)
        self.assertFalse(result)
        self.assertEqual(mock_urlopen.call_count, 3)

    @patch("scripts.instagram_uploader.time.sleep")
    @patch("scripts.instagram_uploader.fetch_permalink", return_value="https://instagram.com/p/ok/")
    @patch("scripts.instagram_uploader.wait_for_container", return_value=True)
    @patch("scripts.instagram_uploader.upload_carousel_item_container")
    @patch(
        "scripts.instagram_uploader.load_config",
        return_value={"access_token": "tok", "ig_user_id": "ig_1"},
    )
    @patch("urllib.request.urlopen")
    def test_upload_carousel_now_polls_each_child_and_parent_container(
        self,
        mock_urlopen,
        _mock_cfg,
        mock_child_create,
        mock_wait,
        _mock_permalink,
        _mock_sleep,
    ):
        from scripts.instagram_uploader import upload_carousel_now

        mock_child_create.side_effect = ["child_1", "child_2"]
        parent_resp = MagicMock()
        parent_resp.read.return_value = json.dumps({"id": "parent_carousel"}).encode("utf-8")
        pub_resp = MagicMock()
        pub_resp.read.return_value = json.dumps({"id": "media_999"}).encode("utf-8")
        mock_urlopen.return_value.__enter__.side_effect = [parent_resp, pub_resp]

        media_id, permalink = upload_carousel_now(
            ["https://cdn.example.com/1.png", "https://cdn.example.com/2.png"],
            caption="Test carousel",
        )

        self.assertEqual(media_id, "media_999")
        self.assertEqual(permalink, "https://instagram.com/p/ok/")
        polled_ids = [call.args[0] for call in mock_wait.call_args_list]
        self.assertEqual(polled_ids, ["child_1", "child_2", "parent_carousel"])

    @patch("scripts.instagram_uploader.time.sleep")
    @patch("scripts.instagram_uploader.wait_for_container", side_effect=[True, False])
    @patch(
        "scripts.instagram_uploader.upload_carousel_item_container",
        side_effect=["child_1", "child_2"],
    )
    @patch(
        "scripts.instagram_uploader.load_config",
        return_value={"access_token": "tok", "ig_user_id": "ig_1"},
    )
    def test_upload_carousel_now_raises_timeout_on_child_timeout(
        self, _mock_cfg, _mock_child_create, _mock_wait, _mock_sleep
    ):
        from scripts.instagram_uploader import upload_carousel_now

        with self.assertRaises(TimeoutError):
            upload_carousel_now(["https://cdn.example.com/1.png", "https://cdn.example.com/2.png"])

    @patch("urllib.request.urlopen")
    def test_upload_image_to_cdn_freeimage_env_override(self, mock_urlopen):
        import os
        import tempfile
        import urllib.parse
        from scripts.instagram_uploader import upload_image_to_cdn

        captured_reqs = []

        def fake_urlopen(req, timeout=15):
            captured_reqs.append(req)
            resp = MagicMock()
            resp.read.return_value = json.dumps(
                {"image": {"url": "https://iili.io/test.png"}}
            ).encode("utf-8")
            cm = MagicMock()
            cm.__enter__.return_value = resp
            return cm

        mock_urlopen.side_effect = fake_urlopen

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
            f.write(b"\x89PNG\r\n\x1a\n")
            tmp_img = f.name

        try:
            with patch.dict(os.environ, {"FREEIMAGE_API_KEY": "custom_env_key_999"}):
                url = upload_image_to_cdn(tmp_img)
            self.assertEqual(url, "https://iili.io/test.png")
            parsed_body = urllib.parse.parse_qs(captured_reqs[0].data.decode("utf-8"))
            self.assertEqual(parsed_body["key"], ["custom_env_key_999"])
        finally:
            if os.path.exists(tmp_img):
                os.remove(tmp_img)

    @patch("urllib.request.urlopen")
    def test_upload_image_to_cdn_rewrites_http_tmpfiles_url(self, mock_urlopen):
        import os
        import tempfile
        from scripts.instagram_uploader import upload_image_to_cdn

        def fake_urlopen(req, timeout=15):
            if "freeimage.host" in req.full_url:
                raise RuntimeError("freeimage down")
            resp = MagicMock()
            resp.read.return_value = json.dumps(
                {"data": {"url": "http://tmpfiles.org/12345/slide.png"}}
            ).encode("utf-8")
            cm = MagicMock()
            cm.__enter__.return_value = resp
            return cm

        mock_urlopen.side_effect = fake_urlopen

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
            f.write(b"\x89PNG\r\n\x1a\n")
            tmp_img = f.name

        try:
            url = upload_image_to_cdn(tmp_img)
            self.assertEqual(url, "https://tmpfiles.org/dl/12345/slide.png")
        finally:
            if os.path.exists(tmp_img):
                os.remove(tmp_img)

    @patch("urllib.request.urlopen")
    def test_upload_image_to_cdn_raises_on_litterbox_non_url_body(self, mock_urlopen):
        import os
        import tempfile
        from scripts.instagram_uploader import upload_image_to_cdn

        def fake_urlopen(req, timeout=15):
            if "litterbox.catbox.moe" in req.full_url:
                resp = MagicMock()
                resp.read.return_value = b"<html>Rate limited</html>"
                cm = MagicMock()
                cm.__enter__.return_value = resp
                return cm
            raise RuntimeError("upstream CDN unavailable")

        mock_urlopen.side_effect = fake_urlopen

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
            f.write(b"\x89PNG\r\n\x1a\n")
            tmp_img = f.name

        try:
            with self.assertRaises(RuntimeError) as ctx:
                upload_image_to_cdn(tmp_img)
            self.assertIn("non-URL", str(ctx.exception))
        finally:
            if os.path.exists(tmp_img):
                os.remove(tmp_img)


class TestBilingualDeduplicationAndYouTubeLanguageMetadata(unittest.TestCase):
    @patch("scripts.instagram_uploader._save_ledger")
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_instagram_en_and_es_dedupe_isolation_same_day(
        self, mock_urlopen, mock_load_config, mock_load_ledger, mock_save_ledger
    ):
        from scripts.instagram_uploader import mark_as_posted

        ledger_state = {}
        mock_load_ledger.side_effect = lambda: dict(ledger_state)
        mock_save_ledger.side_effect = lambda d: ledger_state.update(d)
        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        # Graph API has only the English played_with Reel today
        mock_api_data = {
            "data": [
                {
                    "id": "ig_en_1",
                    "timestamp": "2026-10-05T10:00:00+0000",
                    "permalink": "https://www.instagram.com/reel/EnOnly/",
                    "caption": "WHO AM I? #1 ⚽️🤔\nI played with these 5 teammates #playedwith_1",
                }
            ]
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        # English is detected as already posted
        posted_en, _ = is_already_posted(
            "played_with", "2026-10-05", target_name="WHO AM I? #1", lang="en"
        )
        self.assertTrue(posted_en)

        # Spanish on the same day is NOT blocked by the English upload
        posted_es, _ = is_already_posted(
            "played_with", "2026-10-05", target_name="¿QUIÉN SOY? #1", lang="es"
        )
        self.assertFalse(posted_es)

        # Mark Spanish as posted -> ledger key gets _es suffix and blocks duplicate ES upload
        mark_as_posted(
            "played_with",
            "2026-10-05",
            "https://www.instagram.com/reel/EsPost/",
            "ig_es_1",
            lang="es",
            account_handle="playmaker_es",
            account_id="17841400999",
        )
        self.assertIn("2026-10-05_played_with_es", ledger_state)
        es_entry = ledger_state["2026-10-05_played_with_es"]
        self.assertEqual(es_entry["account_handle"], "playmaker_es")
        self.assertEqual(es_entry["account_id"], "17841400999")

        posted_es_again, es_url = is_already_posted(
            "played_with", "2026-10-05", target_name="¿QUIÉN SOY? #1", lang="es"
        )
        self.assertTrue(posted_es_again)
        self.assertEqual(es_url, "https://www.instagram.com/reel/EsPost/")

        # Omitting account metadata remains backwards-compatible
        mark_as_posted(
            "career_flight",
            "2026-10-05",
            "https://www.instagram.com/reel/EnNoAccount/",
            "ig_en_2",
            lang="en",
        )
        en_entry = ledger_state["2026-10-05_career_flight"]
        self.assertNotIn("account_handle", en_entry)
        self.assertNotIn("account_id", en_entry)

    def test_youtube_en_and_es_dedupe_isolation_and_language_payload(self):
        import os
        import tempfile

        yt_mod = TestYouTubeDeduplication._import_youtube_uploader()

        # 1. Channel has English played_with uploaded today -> ES is allowed, EN is blocked
        yt_en_only = MagicMock()
        yt_en_only.channels.return_value.list.return_value.execute.return_value = {
            "items": [{"contentDetails": {"relatedPlaylists": {"uploads": "UU_TEST"}}}]
        }
        yt_en_only.playlistItems.return_value.list.return_value.execute.return_value = {
            "items": [
                {
                    "snippet": {
                        "publishedAt": "2026-10-05T10:00:00Z",
                        "title": "WHO AM I? #1 | I played with Koke & Oblak #Shorts",
                        "description": "WHO AM I? #1 playmaker.best/games/played_with.html #playedwith_1",
                        "resourceId": {"videoId": "vid_en_1"},
                    }
                }
            ]
        }

        en_up, _ = yt_mod.is_youtube_already_uploaded(
            "played_with",
            target_name="WHO AM I? #1",
            date_str="2026-10-05",
            youtube=yt_en_only,
            lang="en",
        )
        self.assertTrue(en_up)

        es_up, _ = yt_mod.is_youtube_already_uploaded(
            "played_with",
            target_name="¿QUIÉN SOY? #1",
            date_str="2026-10-05",
            youtube=yt_en_only,
            lang="es",
        )
        self.assertFalse(es_up)

        # 2. Channel also has Spanish played_with uploaded today -> ES is now blocked
        yt_both = MagicMock()
        yt_both.channels.return_value.list.return_value.execute.return_value = {
            "items": [{"contentDetails": {"relatedPlaylists": {"uploads": "UU_TEST"}}}]
        }
        yt_both.playlistItems.return_value.list.return_value.execute.return_value = {
            "items": [
                {
                    "snippet": {
                        "publishedAt": "2026-10-05T18:30:00Z",
                        "title": "¿QUIÉN SOY? #1 | Jugué con Koke y Oblak #Shorts",
                        "description": "¿QUIÉN SOY? #1 https://playmaker.best/es/games/played_with.html?utm_content=es #playedwith_1",
                        "resourceId": {"videoId": "vid_es_1"},
                    }
                }
            ]
        }
        es_dup, es_url = yt_mod.is_youtube_already_uploaded(
            "played_with",
            target_name="¿QUIÉN SOY? #1",
            date_str="2026-10-05",
            youtube=yt_both,
            lang="es",
        )
        self.assertTrue(es_dup)
        self.assertEqual(es_url, "https://youtube.com/shorts/vid_es_1")

        # 3. upload_short with lang="es" sets defaultLanguage and defaultAudioLanguage to "es"
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"video")
            tmp_video = f.name

        try:
            mock_yt = MagicMock()
            mock_req = MagicMock()
            mock_req.next_chunk.return_value = (None, {"id": "vid_es_new"})
            mock_yt.videos.return_value.insert.return_value = mock_req

            with (
                patch.object(yt_mod, "get_authenticated_service", return_value=mock_yt),
                patch.object(yt_mod, "get_channel_info", return_value=("Playmaker", "UC_123")),
                patch.object(yt_mod, "MediaFileUpload", return_value=MagicMock()),
            ):
                yt_mod.upload_short(
                    tmp_video,
                    title="¿QUIÉN SOY? #1 #Shorts",
                    lang="es",
                )

            sent_snippet = mock_yt.videos.return_value.insert.call_args.kwargs["body"]["snippet"]
            self.assertEqual(sent_snippet["defaultLanguage"], "es")
            self.assertEqual(sent_snippet["defaultAudioLanguage"], "es")
        finally:
            if os.path.exists(tmp_video):
                os.remove(tmp_video)

        # 4. build_default_metadata(..., lang="es") emits Spanish title/description with /es/ and utm_content=es
        es_title, es_desc, es_tags = yt_mod.build_default_metadata(
            "top_transfers", "Real Madrid", date_str="2026-10-05", lang="es"
        )
        self.assertIn("Real Madrid", es_title)
        self.assertIn("/es/games/top_transfers.html", es_desc)
        self.assertIn("utm_content=es", es_desc)
        self.assertIn("fútbol", es_tags)

    def test_detect_instagram_post_lang_url_priority_and_career_flight_captions(self):
        from render_career_flight_short import generate_career_flight_metadata
        from scripts.instagram_uploader import (
            _detect_instagram_post_lang,
            build_instagram_caption,
        )

        puzzle_data = {
            "player_name": "Danilo",
            "origin_club": "Santos",
            "legs": [
                {
                    "from_club": "Santos",
                    "to_club": "Porto",
                    "season": "11/12",
                    "fee": 13000000.0,
                    "distance_km": 7800.0,
                    "travel_method": "flight",
                },
                {
                    "from_club": "Porto",
                    "to_club": "Real Madrid",
                    "season": "15/16",
                    "fee": 31500000.0,
                    "distance_km": 420.0,
                    "travel_method": "flight",
                },
            ],
        }

        en_caption = generate_career_flight_metadata(puzzle_data, lang="en")["instagram_caption"]
        es_caption = generate_career_flight_metadata(puzzle_data, lang="es")["instagram_caption"]

        # Requirement 1: English career_flight caption drops #futbol; Spanish keeps it
        self.assertNotIn("#futbol", en_caption.lower())
        self.assertIn("#futbol", es_caption.lower())

        # Requirement 2 & 3: URL language signals take priority over hashtags
        self.assertEqual(_detect_instagram_post_lang(en_caption), "en")
        self.assertEqual(_detect_instagram_post_lang(es_caption), "es")

        # Backward compatibility: legacy English career_flight Reel with #futbol and English URL
        legacy_en_caption = f"{en_caption} #futbol"
        self.assertEqual(_detect_instagram_post_lang(legacy_en_caption), "en")

        # Standard Spanish Instagram caption builder
        built_es_caption = build_instagram_caption(
            "career_flight", target_name="Danilo", matchday_context={}, lang="es"
        )
        self.assertEqual(_detect_instagram_post_lang(built_es_caption), "es")

        # Legacy Spanish caption without Playmaker URL still classifies as Spanish via copy/hashtags
        self.assertEqual(
            _detect_instagram_post_lang(
                "¿Puedes nombrar cada club? Enlace en la bio #triviafutbol"
            ),
            "es",
        )
        # Bare #futbol without Spanish URL or Spanish copy markers does not force Spanish
        self.assertEqual(
            _detect_instagram_post_lang("Rate his career from 1 to 10! #football #futbol"),
            "en",
        )

    @patch("scripts.instagram_uploader._save_ledger")
    @patch("scripts.instagram_uploader._load_ledger")
    @patch("scripts.instagram_uploader.load_config")
    @patch("urllib.request.urlopen")
    def test_instagram_career_flight_en_and_es_dedupe_isolation_empty_ledger(
        self, mock_urlopen, mock_load_config, mock_load_ledger, mock_save_ledger
    ):
        from render_career_flight_short import generate_career_flight_metadata

        puzzle_data = {
            "player_name": "Danilo",
            "origin_club": "Santos",
            "legs": [
                {
                    "from_club": "Santos",
                    "to_club": "Porto",
                    "season": "11/12",
                    "fee": 13000000.0,
                    "distance_km": 7800.0,
                    "travel_method": "flight",
                },
                {
                    "from_club": "Porto",
                    "to_club": "Real Madrid",
                    "season": "15/16",
                    "fee": 31500000.0,
                    "distance_km": 420.0,
                    "travel_method": "flight",
                },
            ],
        }
        date_str = "2026-10-05"
        player = puzzle_data["player_name"]
        en_caption = generate_career_flight_metadata(puzzle_data, lang="en")["instagram_caption"]
        es_caption = generate_career_flight_metadata(puzzle_data, lang="es")["instagram_caption"]
        en_permalink = "https://www.instagram.com/reel/CareerFlightEn/"
        es_permalink = "https://www.instagram.com/reel/CareerFlightEs/"

        mock_load_config.return_value = {"access_token": "fake_token", "ig_user_id": "12345"}

        # 1. Empty local ledger + live Graph API containing only the English career_flight Reel
        ledger_state = {}
        mock_load_ledger.side_effect = lambda: dict(ledger_state)
        mock_save_ledger.side_effect = lambda d: ledger_state.update(d)

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {
                "data": [
                    {
                        "id": "ig_cf_en_1",
                        "timestamp": "2026-10-05T07:15:00+0000",
                        "permalink": en_permalink,
                        "caption": en_caption,
                    }
                ]
            }
        ).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        posted_en, found_en_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="en"
        )
        self.assertTrue(posted_en)
        self.assertEqual(found_en_url, en_permalink)
        self.assertIn(f"{date_str}_career_flight", ledger_state)

        posted_es, found_es_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="es"
        )
        self.assertFalse(posted_es)
        self.assertEqual(found_es_url, "")

        # 2. Empty local ledger + legacy live English career_flight Reel containing #futbol
        ledger_state.clear()
        mock_resp.read.return_value = json.dumps(
            {
                "data": [
                    {
                        "id": "ig_cf_en_legacy",
                        "timestamp": "2026-10-05T07:15:00+0000",
                        "permalink": en_permalink,
                        "caption": f"{en_caption} #futbol",
                    }
                ]
            }
        ).encode("utf-8")

        posted_en_legacy, found_en_legacy_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="en"
        )
        self.assertTrue(posted_en_legacy)
        self.assertEqual(found_en_legacy_url, en_permalink)

        posted_es_legacy, found_es_legacy_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="es"
        )
        self.assertFalse(posted_es_legacy)
        self.assertEqual(found_es_legacy_url, "")

        # 3. Empty local ledger + live Graph API containing only the Spanish career_flight Reel
        ledger_state.clear()
        mock_resp.read.return_value = json.dumps(
            {
                "data": [
                    {
                        "id": "ig_cf_es_1",
                        "timestamp": "2026-10-05T17:15:00+0000",
                        "permalink": es_permalink,
                        "caption": es_caption,
                    }
                ]
            }
        ).encode("utf-8")

        posted_es_only, found_es_only_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="es"
        )
        self.assertTrue(posted_es_only)
        self.assertEqual(found_es_only_url, es_permalink)
        self.assertIn(f"{date_str}_career_flight_es", ledger_state)

        posted_en_when_es_only, found_en_when_es_only_url = is_already_posted(
            "career_flight", date_str, target_name=player, lang="en"
        )
        self.assertFalse(posted_en_when_es_only)
        self.assertEqual(found_en_when_es_only_url, "")


if __name__ == "__main__":
    unittest.main()
