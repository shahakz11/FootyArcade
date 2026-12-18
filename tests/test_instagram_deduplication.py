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
    def test_instagram_utc_late_evening_converts_to_asia_jerusalem_date(
        self, mock_urlopen, mock_load_config, mock_load_ledger, _mock_mark
    ):
        """
        A post published at 22:15 UTC on 2026-09-20 is 01:15 Asia/Jerusalem on 2026-09-21.
        Checking operational date 2026-09-21 must match it.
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

        posted, url = is_already_posted("played_with", "2026-09-21", target_name="WHO AM I? #20")
        self.assertTrue(posted)
        self.assertEqual(url, "https://www.instagram.com/reel/LateNight/")

        # Should NOT match UTC date 2026-09-20
        posted_prev, _ = is_already_posted("played_with", "2026-09-20", target_name="WHO AM I? #20")
        self.assertFalse(posted_prev)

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
                    if name == "google.auth.transport.requests":
                        mod.Request = MagicMock()
                    sys.modules[name] = mod
                    created[name] = mod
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

    def test_youtube_utc_late_evening_converts_to_asia_jerusalem_date(self):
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

        # 21:30 UTC on 2026-09-20 is 00:30 IDT on 2026-09-21
        uploaded, url = is_youtube_already_uploaded(
            "played_with", target_name="WHO AM I? #20", date_str="2026-09-21", youtube=yt
        )
        self.assertTrue(uploaded)
        self.assertEqual(url, "https://youtube.com/shorts/vid_late_night")

        uploaded_prev, _ = is_youtube_already_uploaded(
            "played_with", target_name="WHO AM I? #20", date_str="2026-09-20", youtube=yt
        )
        self.assertFalse(uploaded_prev)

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


if __name__ == "__main__":
    unittest.main()
