#!/usr/bin/env python3
"""
Unit and Asset Conformance Tests for Master Avatar Video Suite.

Verifies:
1. All required avatar files exist and are non-empty.
2. The anchor still is a valid image with non-zero resolution.
3. All video clips are 1080x1920 vertical format (9:16 aspect ratio).
4. All video clips have a duration >= 3.0 seconds.
5. All video clips use valid H.264 (avc1) video codec.
6. Helper verification functions in scripts/generate_flow_avatar_assets.py pass.
"""

from __future__ import annotations

import json
import subprocess
import unittest
from pathlib import Path

from scripts.generate_flow_avatar_assets import (
    DEFAULT_ASSETS_DIR,
    probe_media_file,
    verify_avatar_suite,
)


class TestAvatarAssets(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets_dir = DEFAULT_ASSETS_DIR
        cls.required_clips = [
            "avatar_point_up_idle.mp4",
            "avatar_point_left.mp4",
            "avatar_point_right.mp4",
            "avatar_neutral_idle.mp4",
        ]
        cls.anchor_file = cls.assets_dir / "marco_casual_still_anchor.png"

    def test_anchor_still_exists_and_non_empty(self) -> None:
        """Verify marco_casual_still_anchor.png exists, is non-empty, and has valid resolution."""
        self.assertTrue(
            self.anchor_file.exists(),
            f"Anchor still missing at {self.anchor_file}",
        )
        self.assertGreater(
            self.anchor_file.stat().st_size,
            10000,
            "Anchor still is suspiciously small (< 10KB)",
        )

        probe = probe_media_file(self.anchor_file)
        v_stream = next(
            (s for s in probe.get("streams", []) if s.get("codec_type") == "video"),
            None,
        )
        self.assertIsNotNone(v_stream, "Could not find video/image stream in anchor still")
        width = v_stream.get("width", 0)
        height = v_stream.get("height", 0)
        self.assertGreater(width, 500, f"Anchor width ({width}) is too small")
        self.assertGreater(height, 500, f"Anchor height ({height}) is too small")

    def test_video_clips_exist_and_non_empty(self) -> None:
        """Verify all three modular video clips exist and are non-empty."""
        for clip_name in self.required_clips:
            clip_path = self.assets_dir / clip_name
            self.assertTrue(
                clip_path.exists(),
                f"Missing expected avatar clip: {clip_path}",
            )
            self.assertGreater(
                clip_path.stat().st_size,
                50000,
                f"Clip {clip_name} is suspiciously small (< 50KB)",
            )

    def test_video_clips_stream_properties(self) -> None:
        """Verify dimensions (1080x1920), duration (>= 3.0s), and H.264 codec for all clips."""
        for clip_name in self.required_clips:
            clip_path = self.assets_dir / clip_name
            probe = probe_media_file(clip_path)

            v_stream = next(
                (s for s in probe.get("streams", []) if s.get("codec_type") == "video"),
                None,
            )
            self.assertIsNotNone(
                v_stream,
                f"No video stream found in {clip_name}",
            )

            width = v_stream.get("width")
            height = v_stream.get("height")
            codec = v_stream.get("codec_name")
            duration = float(probe.get("format", {}).get("duration", 0.0))

            # Conformance checks
            self.assertEqual(
                width,
                1080,
                f"{clip_name} width is {width}, expected 1080",
            )
            self.assertEqual(
                height,
                1920,
                f"{clip_name} height is {height}, expected 1920",
            )
            self.assertIn(
                codec,
                ("h264", "avc1"),
                f"{clip_name} codec is {codec}, expected h264",
            )
            self.assertGreaterEqual(
                duration,
                3.0,
                f"{clip_name} duration {duration}s is less than 3.0s",
            )

    def test_verify_avatar_suite_helper(self) -> None:
        """Verify scripts.generate_flow_avatar_assets.verify_avatar_suite returns PASS."""
        report = verify_avatar_suite(self.assets_dir)
        self.assertEqual(
            report.get("status"),
            "PASS",
            f"Suite verification failed: {report}",
        )
        for item_name in ["marco_casual_still_anchor.png"] + self.required_clips:
            self.assertIn(item_name, report.get("items", {}))
            self.assertEqual(
                report["items"][item_name]["status"],
                "PASS",
                f"Item {item_name} did not pass: {report['items'][item_name]}",
            )

    def test_walk_off_clips_exit_to_clean_green_screen(self) -> None:
        """Verify that walk-off clips completely exit the frame and leave clean green screen at t=3.5s."""
        import tempfile
        import numpy as np
        from PIL import Image

        for clip_name in ["avatar_walk_off_left.mp4", "avatar_walk_off_right.mp4"]:
            clip_path = self.assets_dir / clip_name
            with tempfile.NamedTemporaryFile(suffix=".png") as tmp:
                cmd = [
                    "ffmpeg",
                    "-y",
                    "-ss",
                    "3.5",
                    "-i",
                    str(clip_path),
                    "-vframes",
                    "1",
                    tmp.name,
                ]
                subprocess.run(cmd, capture_output=True, check=True)
                img = Image.open(tmp.name).convert("RGB")
                arr = np.array(img)
                g, r, b = arr[..., 1], arr[..., 0], arr[..., 2]
                # Non-green pixels (potential artifacts/props like tripods)
                non_green = np.sum(~((g > 100) & (g > r * 1.25) & (g > b * 1.25)))
                self.assertLess(
                    non_green,
                    1000,
                    f"Unexpected prop or artifact remaining in {clip_name} at t=3.5s: {non_green} non-green pixels",
                )


if __name__ == "__main__":
    unittest.main()
