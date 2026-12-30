#!/usr/bin/env python3
"""
tests/test_broll_manager.py
===========================
Stdlib unit tests for scripts/broll_manager.py full-cycle even-usage rotation:
- Every available B-roll clip is used exactly once per full cycle before any repeats.
- No back-to-back repeats occur across cycle boundaries when multiple clips exist.
- Newly added B-roll clips are introduced once per cycle instead of repeating back-to-back.
- Removed/deleted B-roll clips in history do not stall or distort cycling.
- Legacy broll_history.json files (without `_cycle` metadata) migrate cleanly.
- Corrupted, empty, and non-dict JSON state files recover gracefully.
- `exclude_paths` (including None/basenames/full paths) and `record_usage=False` work reliably.
- Preferred 720x1280+ HD tie-breaking respects full-cycle even usage.
"""

import json
import os
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import scripts.broll_manager as broll_manager


def _make_mp4_box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _make_synthetic_mp4(width: int = 608, height: int = 1080, min_size: int = 120_000) -> bytes:
    matrix = (1 << 16, 0, 0, 0, 1 << 16, 0, 0, 0, 1 << 30)
    matrix_bytes = struct.pack(">9i", *matrix)
    dims_bytes = struct.pack(">II", width << 16, height << 16)
    tkhd = _make_mp4_box(b"tkhd", bytes([0]) + (b"\x00" * 39) + matrix_bytes + dims_bytes)
    hdlr = _make_mp4_box(b"hdlr", (b"\x00" * 8) + b"vide" + (b"\x00" * 12))
    mdia = _make_mp4_box(b"mdia", hdlr)
    trak = _make_mp4_box(b"trak", tkhd + mdia)
    moov = _make_mp4_box(b"moov", trak)
    ftyp = _make_mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isom")
    pad_len = max(0, min_size - len(ftyp) - len(moov) - 8)
    mdat = _make_mp4_box(b"mdat", b"\x00" * pad_len)
    return ftyp + moov + mdat


def _create_clips(broll_dir: str, specs: dict[str, tuple[int, int]]) -> None:
    os.makedirs(broll_dir, exist_ok=True)
    for name, (w, h) in specs.items():
        with open(os.path.join(broll_dir, name), "wb") as f:
            f.write(_make_synthetic_mp4(w, h))


class TestBrollFullCycleEvenUsage(unittest.TestCase):
    def _patch_env(self, broll_dir: str, priv_dir: str):
        history_file = os.path.join(priv_dir, "broll_history.json")
        return (
            patch.object(broll_manager, "BROLL_DIR", broll_dir),
            patch.object(broll_manager, "PRIVATE_DIR", priv_dir),
            patch.object(broll_manager, "HISTORY_FILE", history_file),
            patch.dict(sys.modules, {"cv2": None}),
        )

    def test_full_cycle_even_usage_and_zero_back_to_back_repeats_across_cycles(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            clip_names = [f"clip_{i}.mp4" for i in range(5)]
            _create_clips(broll_dir, {name: (608, 1080) for name in clip_names})

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                all_picks: list[str] = []
                for cycle_idx in range(4):
                    cycle_picks = [
                        os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                        for _ in range(len(clip_names))
                    ]
                    # Every clip must appear exactly once per cycle
                    self.assertEqual(
                        sorted(cycle_picks),
                        sorted(clip_names),
                        f"Cycle {cycle_idx + 1} repeated or skipped clips: {cycle_picks}",
                    )
                    all_picks.extend(cycle_picks)

                # Zero consecutive back-to-back repeats across cycle boundaries
                for idx in range(1, len(all_picks)):
                    self.assertNotEqual(
                        all_picks[idx],
                        all_picks[idx - 1],
                        f"Back-to-back repeat at step {idx}: {all_picks}",
                    )

                history = broll_manager.load_broll_history()
                for name in clip_names:
                    self.assertEqual(history[name]["use_count"], 4)
                self.assertEqual(history["_cycle"]["cycle_number"], 4)
                self.assertEqual(set(history["_cycle"]["used"]), set(clip_names))

    def test_two_clip_pool_strictly_alternates_without_boundary_repeat(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(broll_dir, {"clip_a.mp4": (608, 1080), "clip_b.mp4": (608, 1080)})

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                picks = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="passport_fc"))
                    for _ in range(10)
                ]
            for idx in range(1, len(picks)):
                self.assertNotEqual(picks[idx], picks[idx - 1], f"Repeated back-to-back: {picks}")
            self.assertEqual(picks.count("clip_a.mp4"), 5)
            self.assertEqual(picks.count("clip_b.mp4"), 5)

    def test_newly_added_clip_after_several_cycles_does_not_repeat_consecutively(self):
        """
        Regression test for the core bug: when a new clip (use_count=0) is added after
        existing clips have use_count=4, it must NOT be selected 4 times in a row.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            initial = ["clip_1.mp4", "clip_2.mp4", "clip_3.mp4"]
            _create_clips(broll_dir, {name: (608, 1080) for name in initial})

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                # Complete 4 full cycles with the initial 3 clips
                for _ in range(4 * len(initial)):
                    broll_manager.select_broll_clip(game_id="played_with")

                # Add a brand-new clip
                with open(os.path.join(broll_dir, "clip_new.mp4"), "wb") as f:
                    f.write(_make_synthetic_mp4(608, 1080))

                # First pick introduces clip_new.mp4 to finish the current cycle
                first_after_add = os.path.basename(
                    broll_manager.select_broll_clip(game_id="played_with")
                )
                self.assertEqual(first_after_add, "clip_new.mp4")

                # Next full cycle of 4 picks must include every clip ONCE (no consecutive repeat)
                next_cycle = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(4)
                ]
                self.assertEqual(
                    sorted(next_cycle),
                    sorted(initial + ["clip_new.mp4"]),
                    f"New clip caused premature repeat in next cycle: {next_cycle}",
                )
                # And the very first pick of the new cycle cannot immediately repeat clip_new.mp4
                self.assertNotEqual(next_cycle[0], "clip_new.mp4")

    def test_legacy_history_without_cycle_metadata_and_deleted_clips_migrates_cleanly(self):
        """
        Mirrors the live automation-state broll_history.json: no `_cycle` key,
        some clips at use_count=1, one deleted clip in history, remaining clips unused.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(priv_dir, exist_ok=True)

            available = ["clip_a.mp4", "clip_b.mp4", "clip_c.mp4", "clip_d.mp4"]
            _create_clips(broll_dir, {name: (608, 1080) for name in available})

            legacy_history = {
                "clip_a.mp4": {
                    "use_count": 1,
                    "last_used": "2026-12-19T16:03:33.289377",
                    "last_game": "played_with",
                    "history": [{"date": "2026-12-19T16:03:33.289377", "game": "played_with"}],
                },
                "clip_deleted.mp4": {
                    "use_count": 1,
                    "last_used": "2026-12-19T19:03:32.311741",
                    "last_game": "passport_fc",
                    "history": [{"date": "2026-12-19T19:03:32.311741", "game": "passport_fc"}],
                },
                "clip_b.mp4": {
                    "use_count": 1,
                    "last_used": "2026-12-20T16:03:26.349031",
                    "last_game": "played_with",
                    "history": [{"date": "2026-12-20T16:03:26.349031", "game": "played_with"}],
                },
            }
            with open(os.path.join(priv_dir, "broll_history.json"), "w", encoding="utf-8") as f:
                json.dump(legacy_history, f)

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                # Next 2 picks must finish cycle 1 with clip_c and clip_d (never repeating a/b)
                remaining_cycle1 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(2)
                ]
                self.assertEqual(set(remaining_cycle1), {"clip_c.mp4", "clip_d.mp4"})

                # Deleted clip must not be in _cycle.used
                hist = broll_manager.load_broll_history()
                self.assertNotIn("clip_deleted.mp4", hist["_cycle"]["used"])

                # Next 4 picks must be a complete cycle 2 over all 4 available clips
                cycle2 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="passport_fc"))
                    for _ in range(4)
                ]
                self.assertEqual(sorted(cycle2), sorted(available))
                self.assertNotEqual(cycle2[0], remaining_cycle1[-1])

    def test_corrupted_and_malformed_history_files_recover_gracefully(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(priv_dir, exist_ok=True)
            _create_clips(broll_dir, {"clip_a.mp4": (608, 1080), "clip_b.mp4": (608, 1080)})
            history_file = os.path.join(priv_dir, "broll_history.json")

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            for payload in (
                "{not valid json",
                "null",
                '["not", "a", "dict"]',
                json.dumps(
                    {
                        "_cycle": "corrupt",
                        "clip_a.mp4": {"use_count": "bad", "last_used": 123, "history": "bad"},
                        "clip_b.mp4": "not-a-dict",
                    }
                ),
            ):
                with open(history_file, "w", encoding="utf-8") as f:
                    f.write(payload)

                with p1, p2, p3, p4:
                    first = os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    second = os.path.basename(
                        broll_manager.select_broll_clip(game_id="played_with")
                    )
                self.assertEqual({first, second}, {"clip_a.mp4", "clip_b.mp4"})

    def test_record_usage_false_does_not_mutate_history_or_cycle(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(broll_dir, {"clip_a.mp4": (608, 1080), "clip_b.mp4": (608, 1080)})
            history_file = os.path.join(priv_dir, "broll_history.json")

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                preview_clip = broll_manager.select_broll_clip(
                    game_id="played_with", record_usage=False
                )
                self.assertIsNotNone(preview_clip)
                self.assertFalse(os.path.exists(history_file))

                # Record one real selection, then run dry-run/preview again
                real1 = os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                before = broll_manager.load_broll_history()
                dry = broll_manager.select_broll_clip(game_id="played_with", record_usage=False)
                after = broll_manager.load_broll_history()
                self.assertIsNotNone(dry)
                self.assertNotEqual(os.path.basename(dry), real1)
                self.assertEqual(before, after)

    def test_exclude_paths_normalization_and_cycle_preservation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(
                broll_dir,
                {"clip_a.mp4": (608, 1080), "clip_b.mp4": (608, 1080), "clip_c.mp4": (608, 1080)},
            )

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                # None entries and basenames in exclude_paths must be handled safely
                first = os.path.basename(
                    broll_manager.select_broll_clip(
                        exclude_paths=[None, "clip_a.mp4", os.path.join(broll_dir, "clip_b.mp4")],
                        game_id="played_with",
                    )
                )
                self.assertEqual(first, "clip_c.mp4")

                # Excluding the remaining unused clips falls back to clip_c WITHOUT wiping cycle
                forced = os.path.basename(
                    broll_manager.select_broll_clip(
                        exclude_paths=["clip_a.mp4", "clip_b.mp4"],
                        game_id="played_with",
                    )
                )
                self.assertEqual(forced, "clip_c.mp4")

                # Next normal calls still prioritize unused clip_a and clip_b
                rest = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(2)
                ]
                self.assertEqual(set(rest), {"clip_a.mp4", "clip_b.mp4"})

    def test_preferred_hd_clips_prioritized_within_cycle_without_starving_standard_hd(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(
                broll_dir,
                {
                    "clip_hd720.mp4": (720, 1280),
                    "clip_std1.mp4": (608, 1080),
                    "clip_std2.mp4": (576, 1024),
                },
            )

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                cycle1 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(3)
                ]
                self.assertEqual(cycle1[0], "clip_hd720.mp4")
                self.assertEqual(
                    sorted(cycle1), ["clip_hd720.mp4", "clip_std1.mp4", "clip_std2.mp4"]
                )

                cycle2 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(3)
                ]
                self.assertEqual(
                    sorted(cycle2), ["clip_hd720.mp4", "clip_std1.mp4", "clip_std2.mp4"]
                )
                self.assertNotEqual(cycle2[0], cycle1[-1])

    def test_single_clip_and_empty_directory_edge_cases(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(broll_dir, exist_ok=True)

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                self.assertIsNone(broll_manager.select_broll_clip(game_id="played_with"))

                _create_clips(broll_dir, {"only_clip.mp4": (608, 1080)})
                picks = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(3)
                ]
                self.assertEqual(picks, ["only_clip.mp4", "only_clip.mp4", "only_clip.mp4"])
                hist = broll_manager.load_broll_history()
                self.assertEqual(hist["only_clip.mp4"]["use_count"], 3)
                self.assertEqual(hist["_cycle"]["cycle_number"], 3)

    def test_off_brand_filenames_filtered_out_while_preserving_player_names(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(
                broll_dir,
                {
                    "clip_hd_beach_dribble.mp4": (1080, 1920),
                    "clip_hd_foosball.mp4": (1080, 1920),
                    "clip_sand_volley.mp4": (1080, 1920),
                    "clip_table_football.mp4": (1080, 1920),
                    "clip_sandro_tonali.mp4": (1080, 1920),
                    "clip_hd_pitch_aerial.mp4": (1080, 1920),
                },
            )

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                available = [
                    os.path.basename(p)
                    for p in broll_manager.get_all_available_broll(broll_dir=broll_dir)
                ]
                self.assertEqual(
                    sorted(available),
                    ["clip_hd_pitch_aerial.mp4", "clip_sandro_tonali.mp4"],
                )

                picks = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(4)
                ]
                for picked in picks:
                    self.assertIn(picked, {"clip_sandro_tonali.mp4", "clip_hd_pitch_aerial.mp4"})

    def test_hd_footballer_clips_prioritized_ahead_of_generic_pitch_clips_with_full_cycle_rotation(
        self,
    ):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            _create_clips(
                broll_dir,
                {
                    "clip_kylian_mbappe.mp4": (1080, 1920),
                    "clip_lamine_yamal.mp4": (720, 1280),
                    "clip_hd_pitch_aerial.mp4": (1080, 1920),
                    "clip_hd_goalkeeper.mp4": (1080, 1920),
                    "clip_totti.mp4": (608, 1080),
                },
            )

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                self.assertEqual(
                    broll_manager.classify_broll_clip("clip_kylian_mbappe.mp4"),
                    broll_manager.BROLL_CATEGORY_FOOTBALLER,
                )
                self.assertEqual(
                    broll_manager.classify_broll_clip("clip_hd_pitch_aerial.mp4"),
                    broll_manager.BROLL_CATEGORY_GENERIC_PITCH,
                )

                # Cycle 1: 2 HD footballer clips first, then 2 HD generic pitch clips, then legacy clip
                cycle1 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="played_with"))
                    for _ in range(5)
                ]
                self.assertEqual(
                    set(cycle1[:2]),
                    {"clip_kylian_mbappe.mp4", "clip_lamine_yamal.mp4"},
                )
                self.assertEqual(
                    set(cycle1[2:4]),
                    {"clip_hd_pitch_aerial.mp4", "clip_hd_goalkeeper.mp4"},
                )
                self.assertEqual(cycle1[4], "clip_totti.mp4")

                # Cycle 2: again HD footballer clips first, no repeat across cycle boundary
                cycle2 = [
                    os.path.basename(broll_manager.select_broll_clip(game_id="passport_fc"))
                    for _ in range(5)
                ]
                self.assertEqual(
                    set(cycle2[:2]),
                    {"clip_kylian_mbappe.mp4", "clip_lamine_yamal.mp4"},
                )
                self.assertEqual(
                    set(cycle2[2:4]),
                    {"clip_hd_pitch_aerial.mp4", "clip_hd_goalkeeper.mp4"},
                )
                self.assertEqual(cycle2[4], "clip_totti.mp4")
                self.assertNotEqual(cycle2[0], cycle1[-1])

    def test_real_hd_cycle_decoupled_from_procedural_with_zero_synthetic_streaks_over_30_picks(
        self,
    ):
        """
        Acceptance test: 11 real HD clips + 9 procedural clips over 30 consecutive picks
        never selects more than 1 procedural clip in a row, respects max_procedural_quota
        across cycle boundaries, and resets the real HD cycle independently of unused
        procedural clips.
        """
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            priv_dir = os.path.join(tmpdir, "private")
            real_names = [f"clip_hd_match_{i}.mp4" for i in range(8)] + [
                f"clip_wikimedia_player_{i}.mp4" for i in range(3)
            ]
            proc_names = [f"clip_procedural_preset_{i}.mp4" for i in range(9)]
            specs = {name: (720, 1280) for name in real_names + proc_names}
            _create_clips(broll_dir, specs)

            p1, p2, p3, p4 = self._patch_env(broll_dir, priv_dir)
            with p1, p2, p3, p4:
                picks = [
                    os.path.basename(broll_manager.select_broll_clip(game_id=f"slot_{i}"))
                    for i in range(30)
                ]

                proc_flags = [broll_manager.is_procedural_broll(name) for name in picks]
                # Zero consecutive procedural streaks
                for idx in range(1, len(proc_flags)):
                    self.assertFalse(
                        proc_flags[idx] and proc_flags[idx - 1],
                        f"Consecutive procedural clips at step {idx}: {picks}",
                    )

                # Quota respected across all 30 picks (spanning multiple real cycles)
                proc_count = sum(1 for flag in proc_flags if flag)
                self.assertLessEqual(
                    proc_count / len(picks),
                    broll_manager.DEFAULT_PROCEDURAL_SOURCE_QUOTA,
                    f"Procedural share {proc_count}/{len(picks)} exceeded quota "
                    f"{broll_manager.DEFAULT_PROCEDURAL_SOURCE_QUOTA}: {picks}",
                )

                # Real HD clips cycled independently across cycle boundaries
                real_picks = [name for name in picks if not broll_manager.is_procedural_broll(name)]
                self.assertGreaterEqual(len(real_picks), 22)
                self.assertEqual(
                    set(real_picks[:11]),
                    set(real_names),
                    f"First 11 real picks should cover all 11 real HD clips: {real_picks[:11]}",
                )
                self.assertEqual(
                    set(real_picks[11:22]),
                    set(real_names),
                    f"Next 11 real picks should complete real Cycle 2: {real_picks[11:22]}",
                )

                history = broll_manager.load_broll_history()
                self.assertGreaterEqual(history["_cycle"]["cycle_number"], 2)

    def test_broll_pool_health_separates_real_and_procedural_counts(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            real_specs = {f"clip_hd_match_{i}.mp4": (720, 1280) for i in range(11)}
            proc_specs = {f"clip_procedural_preset_{i}.mp4": (720, 1280) for i in range(9)}
            _create_clips(broll_dir, {**real_specs, **proc_specs})

            with patch.dict(sys.modules, {"cv2": None}):
                health = broll_manager.get_broll_pool_health(broll_dir=broll_dir)

            self.assertFalse(health["healthy"])
            self.assertEqual(health["total_valid"], 20)
            self.assertEqual(health["preferred_hd_count"], 20)
            self.assertEqual(health["real_total_count"], 11)
            self.assertEqual(health["procedural_total_count"], 9)
            self.assertEqual(health["real_preferred_hd_count"], 11)
            self.assertEqual(health["procedural_preferred_hd_count"], 9)
            self.assertEqual(health["by_source"]["procedural"], 9)

            # Adding 9 more real HD clips brings real preferred HD to 20 -> healthy
            extra_real = {f"clip_wikimedia_extra_{i}.mp4": (720, 1280) for i in range(9)}
            _create_clips(broll_dir, extra_real)
            with patch.dict(sys.modules, {"cv2": None}):
                healthy_after = broll_manager.get_broll_pool_health(broll_dir=broll_dir)

            self.assertTrue(healthy_after["healthy"])
            self.assertEqual(healthy_after["real_preferred_hd_count"], 20)
            self.assertEqual(healthy_after["procedural_preferred_hd_count"], 9)

    def test_non_action_subjects_excluded_from_discovery_classification_and_health(self):
        non_action_names = (
            "clip_wikimedia_fifa_world_cup_trophy_ank_kumar_infosys_limited.mp4",
            "clip_player_statue_bronze.mp4",
            "clip_messi_portrait.mp4",
            "clip_player_headshot_2026.mp4",
            "clip_club_logo_reveal.mp4",
            "clip_matchday_poster.mp4",
            "clip_career_slideshow.mp4",
            "clip_stats_infographic.mp4",
            "clip_press_conference_clip.mp4",
        )
        for name in non_action_names:
            is_non_action, _ = broll_manager.is_non_action_broll_clip(name)
            self.assertTrue(is_non_action, f"Expected non-action match for {name}")
            self.assertNotEqual(
                broll_manager.classify_broll_clip(name),
                broll_manager.BROLL_CATEGORY_FOOTBALLER,
                f"Non-action clip must never be classified as footballer: {name}",
            )
            self.assertEqual(
                broll_manager.classify_broll_clip(name),
                broll_manager.BROLL_CATEGORY_NON_ACTION,
            )

        valid_action_names = (
            "clip_kylian_mbappe.mp4",
            "clip_lamine_yamal_dribble.mp4",
            "clip_hd_goal_scored.mp4",
        )
        for name in valid_action_names:
            self.assertFalse(
                broll_manager.is_non_action_broll_clip(name)[0],
                f"Valid clip unexpectedly flagged as non-action: {name}",
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            specs = {name: (720, 1280) for name in (*non_action_names, *valid_action_names)}
            _create_clips(broll_dir, specs)

            with patch.dict(sys.modules, {"cv2": None}):
                available = [
                    os.path.basename(p)
                    for p in broll_manager.get_all_available_broll(broll_dir=broll_dir)
                ]
                health = broll_manager.get_broll_pool_health(broll_dir=broll_dir)

            self.assertEqual(sorted(available), sorted(valid_action_names))
            self.assertEqual(health["total_valid"], len(valid_action_names))
            self.assertEqual(health["real_preferred_hd_count"], len(valid_action_names))
            self.assertFalse(health["healthy"])

    def test_resolve_replenishment_limit_scales_up_on_real_hd_deficit(self):
        from scripts.fetch_footballer_broll import resolve_replenishment_limit

        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            specs = {
                **{f"clip_hd_stock_{i}.mp4": (720, 1280) for i in range(8)},
                **{f"clip_procedural_preset_{i}.mp4": (720, 1280) for i in range(9)},
                "clip_world_cup_trophy.mp4": (720, 1280),
                "clip_player_portrait.mp4": (720, 1280),
                "clip_legend_statue.mp4": (720, 1280),
            }
            _create_clips(broll_dir, specs)

            with patch.dict(sys.modules, {"cv2": None}):
                health = broll_manager.get_broll_pool_health(broll_dir=broll_dir)
                limit = resolve_replenishment_limit(3, broll_dir=broll_dir)

            self.assertEqual(health["real_preferred_hd_count"], 8)
            self.assertFalse(health["healthy"])
            self.assertEqual(limit, 12)

            # Adding 12 valid real HD clips brings pool to 20 -> healthy and default limit 3
            extra_real = {f"clip_player_action_{i}.mp4": (720, 1280) for i in range(12)}
            _create_clips(broll_dir, extra_real)

            with patch.dict(sys.modules, {"cv2": None}):
                health_after = broll_manager.get_broll_pool_health(broll_dir=broll_dir)
                limit_after = resolve_replenishment_limit(3, broll_dir=broll_dir)

            self.assertEqual(health_after["real_preferred_hd_count"], 20)
            self.assertTrue(health_after["healthy"])
            self.assertEqual(limit_after, 3)

    def test_real_repo_broll_pool_excludes_quarantined_clip_totti_and_is_healthy(self):
        archived_legacy_clips = (
            "clip_totti.mp4",
            "clip_wikimedia_2019_05_18_fussball_frauen_uefa_women_s_champion.mp4",
            "clip_wikimedia_alexander_isak_france_v_sweden_6_30_26_043.mp4",
            "clip_wikimedia_fc_salzburg_gegen_liverpool_fc_uefa_champions_le.mp4",
            "clip_wikimedia_fc_salzburg_vs_borussia_dortmund_el_achtelfinale.mp4",
            "clip_wikimedia_fifa_world_cup_trophy_ank_kumar_infosys_limited.mp4",
            "clip_wikimedia_goncalo_inacio_usmnt_v_portugal_mar_31_2026_195.mp4",
            "clip_wikimedia_goncalo_inacio_usmnt_v_portugal_mar_31_2026_51.mp4",
            "clip_wikimedia_jorgen_strand_larsen_france_v_norway_26_june_26.mp4",
            "clip_wikimedia_jorgen_strand_larsen_morocco_v_norway_7_june_202.mp4",
            "clip_wikimedia_jorn_strand_larsen_morocco_v_norway_7_june_2026.mp4",
            "clip_wikimedia_norway_italy_june_2025_a_15_cropped.mp4",
            "clip_wikimedia_uefa_euro_qualifiers_sweden_vs_spain_20191015_al.mp4",
        )
        archive_dir = os.path.join(broll_manager.BROLL_DIR, "archive")

        with patch.dict(sys.modules, {"cv2": None}):
            clips = broll_manager.get_all_available_broll()
            basenames = {os.path.basename(c) for c in clips}
            health = broll_manager.get_broll_pool_health()

        for archived in archived_legacy_clips:
            self.assertNotIn(archived, basenames)
            self.assertTrue(
                os.path.isfile(os.path.join(archive_dir, archived)),
                f"Expected archived clip in assets/broll/archive/: {archived}",
            )

        for name in basenames:
            self.assertFalse(broll_manager.is_off_brand_broll_clip(name)[0])
            self.assertFalse(broll_manager.is_non_action_broll_clip(name)[0])

        self.assertGreaterEqual(health["real_preferred_hd_count"], 8)
        self.assertGreaterEqual(health["procedural_preferred_hd_count"], 9)
        self.assertEqual(health["min_hd_clips"], broll_manager.MIN_HEALTHY_HD_BROLL_POOL)
        self.assertEqual(
            health["healthy"],
            health["real_preferred_hd_count"] >= broll_manager.MIN_HEALTHY_HD_BROLL_POOL,
        )


if __name__ == "__main__":
    unittest.main()
