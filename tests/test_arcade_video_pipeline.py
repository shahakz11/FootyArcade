#!/usr/bin/env python3
import os
import sys
import unittest

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts.badge_manager import get_club_badge, normalize_club_name, generate_procedural_crest
from render_arcade_short import (
    BASE_TOTAL_DURATION,
    build_arcade_timeline,
    load_game_payload,
    render_top_header,
    render_bottom_cta,
    WIDTH,
)


class TestArcadeVideoPipeline(unittest.TestCase):
    def test_badge_resolution_and_normalization(self):
        # 1. Alias normalization
        self.assertEqual(normalize_club_name("FC Bayern Munich"), "Bayern Munich")
        self.assertEqual(normalize_club_name("Madrid"), "Real Madrid")

        # 2. Badge generation & sizing
        b1 = get_club_badge("Chelsea", size=(120, 120))
        self.assertEqual(b1.size, (120, 120))
        self.assertEqual(b1.mode, "RGBA")

        # 3. Procedural fallback for unknown club
        b_fallback = generate_procedural_crest("Unknown Rovers", size=(100, 100))
        self.assertEqual(b_fallback.size, (100, 100))
        self.assertEqual(b_fallback.mode, "RGBA")

    def test_game_payload_loading(self):
        # top_transfers
        payload_tt = load_game_payload("top_transfers")
        self.assertIn("target_name", payload_tt)
        self.assertIn("transfers", payload_tt)
        self.assertGreater(len(payload_tt["transfers"]), 0)

        # transfer_destination
        payload_td = load_game_payload("transfer_destination")
        self.assertIn("target_name", payload_td)
        self.assertIn("transfers", payload_td)
        self.assertGreater(len(payload_td["transfers"]), 0)

    def test_game_payload_loading_ledger_date_and_day_override(self):
        payload_tt = load_game_payload("top_transfers", target_date="2026-12-24")
        self.assertEqual(payload_tt["chrono_pnum"], 151)
        self.assertEqual(payload_tt["content_id"], 157)
        self.assertGreater(len(payload_tt["transfers"]), 0)

        payload_td = load_game_payload("transfer_destination", target_date="2026-12-24")
        self.assertEqual(payload_td["chrono_pnum"], 151)
        self.assertEqual(payload_td["content_id"], 161)
        self.assertGreater(len(payload_td["transfers"]), 0)

        payload_override = load_game_payload("top_transfers", day=5, target_date="2026-12-24")
        self.assertEqual(payload_override["chrono_pnum"], 5)
        self.assertEqual(payload_override["content_id"], 5)

    def test_arcade_timeline_without_narration(self):
        for game_id in ("top_transfers", "transfer_destination"):
            sfx_timeline, total_duration = build_arcade_timeline(game_id)
            self.assertEqual(total_duration, BASE_TOTAL_DURATION)
            self.assertGreater(len(sfx_timeline), 0)
            self.assertTrue(all(0.0 <= ts <= total_duration for _, ts in sfx_timeline))

    def test_header_and_cta_elements(self):
        h = render_top_header("CAN YOU GUESS THIS CLUB?")
        self.assertEqual(h.size, (WIDTH, 200))
        self.assertEqual(h.mode, "RGBA")

        cta = render_bottom_cta()
        self.assertEqual(cta.size, (WIDTH, 220))
        self.assertEqual(cta.mode, "RGBA")


if __name__ == "__main__":
    unittest.main()
