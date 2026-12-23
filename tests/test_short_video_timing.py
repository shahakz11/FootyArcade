import ast
import os
import tempfile
import unittest

import numpy as np
import scipy.io.wavfile as wavfile

from audio_sfx import build_audio_track
from render_arcade_short import BASE_TOTAL_DURATION, build_arcade_timeline

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestShortVideoTiming(unittest.TestCase):
    def test_no_narration_or_tts_in_social_video_pipelines(self):
        """Regression guard: social media video pipelines must not import or invoke narration/TTS."""
        self.assertFalse(
            os.path.exists(os.path.join(REPO_ROOT, "narration_tts.py")),
            "narration_tts.py must be removed",
        )

        for req_file in ("requirements.in", "requirements.txt"):
            content = open(os.path.join(REPO_ROOT, req_file), "r", encoding="utf-8").read().lower()
            self.assertNotIn("edge-tts", content, f"{req_file} must not depend on edge-tts")

        video_py_files = [
            "audio_sfx.py",
            "record_real_ui_short.py",
            "render_arcade_short.py",
            "render_career_flight_short.py",
            "render_played_with_short.py",
            "render_teammates_short.py",
            "render_this_and_that_final_video.py",
            "render_ugc_short.py",
            "scripts/render_helpers.py",
            "scripts/render_linemup_short.py",
        ]
        for rel_path in video_py_files:
            full_path = os.path.join(REPO_ROOT, rel_path)
            source = open(full_path, "r", encoding="utf-8").read()
            tree = ast.parse(source, filename=rel_path)
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        self.assertNotIn(
                            alias.name,
                            {"narration_tts", "edge_tts"},
                            f"{rel_path} must not import {alias.name}",
                        )
                elif isinstance(node, ast.ImportFrom):
                    self.assertNotIn(
                        node.module,
                        {"narration_tts", "edge_tts"},
                        f"{rel_path} must not import from {node.module}",
                    )
            self.assertNotIn("prepare_narrated_audio_and_captions", source, rel_path)
            self.assertNotIn("apply_dynamic_ducking", source, rel_path)
            self.assertNotIn("mix_narration_over_bed", source, rel_path)
            for forbidden_caption_symbol in (
                "DEFAULT_CAPTION_SAFE_X",
                "DEFAULT_CAPTION_SAFE_Y",
                "draw_caption_overlay",
                "render_caption_overlay",
                "composite_caption_on_bgr_frame",
                "get_active_caption_text",
                "_format_ass_timestamp",
                "build_ass_subtitles_from_schedule",
            ):
                self.assertNotIn(forbidden_caption_symbol, source, rel_path)

        remotion_files = [
            "video_engine/src/types.ts",
            "video_engine/src/components/AudioMixer.tsx",
            "video_engine/src/LineMUpComposition.tsx",
        ]
        for rel_path in remotion_files:
            source = open(os.path.join(REPO_ROOT, rel_path), "r", encoding="utf-8").read()
            self.assertNotIn("narrationAudio", source, rel_path)
            self.assertNotIn("narration_audio", source, rel_path)
            self.assertNotIn("CaptionCue", source, rel_path)
            self.assertNotIn("getCaptions", source, rel_path)
            self.assertNotIn("activeCaption", source, rel_path)

    def test_arcade_short_timeline_uses_base_duration_without_narration(self):
        for game_id in ("top_transfers", "transfer_destination"):
            sfx_timeline, total_duration = build_arcade_timeline(game_id)
            self.assertEqual(total_duration, BASE_TOTAL_DURATION)
            self.assertGreater(len(sfx_timeline), 0)
            for _sfx_name, ts in sfx_timeline:
                self.assertGreaterEqual(ts, 0.0)
                self.assertLessEqual(ts, total_duration)

    def test_sfx_and_audio_track_builder(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_wav = os.path.join(tmp_dir, "test_audio.wav")
            events = [
                ("tick_3", 0.5),
                ("tick_2", 1.0),
                ("tick_1", 1.5),
                ("tick_go", 2.0),
                ("correct", 2.5),
                ("wrong", 5.0),
            ]
            total_duration = 14.0
            res = build_audio_track(events, total_duration, out_wav)
            self.assertEqual(res, out_wav)
            self.assertTrue(os.path.exists(out_wav))

            sr, data = wavfile.read(out_wav)
            self.assertEqual(sr, 44100)
            self.assertGreater(len(data), 0)
            self.assertFalse(np.isnan(data).any())

    def test_short_timing_budget(self):
        fps = 30
        intro_frames = 6 + int(1.5 * fps)
        stage1_frames = int(1.2 * fps) + (15 * 3 + 6) + 12 + 18 + 6
        stage2_frames = int(1.2 * fps) + (15 * 3 + 6) + 12 + 18 + 6
        cliffhanger_frames = int(1.8 * fps) + 66

        total_frames = intro_frames + stage1_frames + stage2_frames + cliffhanger_frames
        total_sec = total_frames / fps

        self.assertGreaterEqual(total_sec, 12.0)
        self.assertLessEqual(total_sec, 16.0)


if __name__ == "__main__":
    unittest.main()
