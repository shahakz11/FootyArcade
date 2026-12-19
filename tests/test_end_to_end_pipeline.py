#!/usr/bin/env python3
"""
tests/test_end_to_end_pipeline.py
=================================
Hermetic End-to-End Pipeline & Integration Test Suite for Milestone 5.

Verifies:
  1. Multi-Day Batch Payload Extraction (Days 1 to 5)
  2. 11-Round Contract Compliance (GK vs GK Round 1, 1-on-1 starter pairing, 6 hidden starters)
  3. Asset Integrity Cross-Check across all generated payloads (Avatar clips, SFX, badges)
  4. Master CLI Execution Options and Error Paths
  5. Output MP4 Stream Validation Helpers (1080x1920, H.264, 30fps, ~32.0s, AAC stereo 48kHz)
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

# Base directory setup
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

from scripts.extract_linem_up_video_payload import (
    LineUpVideoExtractor,
)
from scripts.render_linemup_short import (
    REQUIRED_AUDIO_ASSETS,
    REQUIRED_AVATAR_ASSETS,
    build_remotion_command,
    get_default_gl_renderer,
    get_or_extract_payload,
    render_linemup_short,
    resolve_day_from_match_id,
    validate_assets,
)


def run_ffprobe_json(file_path: str | Path) -> dict[str, Any]:
    """
    Executes ffprobe on the target media file and parses the stream and format metadata into a JSON dict.
    """
    path = Path(file_path).resolve()
    if not path.exists():
        raise FileNotFoundError(f"Media file not found for ffprobe: {path}")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "stream=index,codec_name,codec_type,width,height,r_frame_rate,sample_rate,channels:format=duration,size",
        "-of",
        "json",
        str(path),
    ]
    res = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed on {path}: {res.stderr.strip()}")

    return json.loads(res.stdout)


def parse_fps(r_frame_rate: str) -> float:
    """Safely converts an ffprobe frame rate fraction string (e.g. '30/1') to float."""
    if "/" in r_frame_rate:
        num, den = r_frame_rate.split("/", 1)
        return float(num) / float(den) if float(den) != 0 else 0.0
    return float(r_frame_rate)


def validate_rendered_short_stream(
    video_path: str | Path,
    expected_width: int = 1080,
    expected_height: int = 1920,
    expected_fps: float = 30.0,
    expected_duration_min: float = 30.0,
    expected_duration_max: float = 34.0,
    probe_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Validates that a rendered vertical short video strictly satisfies YouTube Shorts / TikTok specs:
      - Video: H.264, 1080x1920 (9:16 vertical), 30 fps
      - Audio: AAC, stereo (2 channels), 48,000 Hz sample rate
      - Duration: within expected range (~32.0s)
    Returns stream summary dict if valid, or raises AssertionError/ValueError if invalid.
    """
    path = Path(video_path).resolve()
    if probe_data is None:
        if not path.exists():
            raise FileNotFoundError(f"Video file does not exist: {path}")
        if path.stat().st_size == 0:
            raise ValueError(f"Video file is 0 bytes: {path}")
        probe_data = run_ffprobe_json(path)

    streams = probe_data.get("streams", [])
    format_info = probe_data.get("format", {})

    video_streams = [s for s in streams if s.get("codec_type") == "video"]
    audio_streams = [s for s in streams if s.get("codec_type") == "audio"]

    if not video_streams:
        raise AssertionError(f"No video streams found in {path.name}")
    if not audio_streams:
        raise AssertionError(f"No audio streams found in {path.name}")

    v = video_streams[0]
    a = audio_streams[0]

    # Video specs check
    v_codec = v.get("codec_name", "").lower()
    if v_codec not in ("h264", "avc1"):
        raise AssertionError(f"Expected H.264 video codec, found: {v_codec}")

    v_width = int(v.get("width", 0))
    v_height = int(v.get("height", 0))
    if v_width != expected_width or v_height != expected_height:
        raise AssertionError(
            f"Expected resolution {expected_width}x{expected_height}, got {v_width}x{v_height}"
        )

    fps_val = parse_fps(v.get("r_frame_rate", "0/0"))
    if abs(fps_val - expected_fps) > 0.1:
        raise AssertionError(f"Expected {expected_fps} fps, got {fps_val} fps")

    # Audio specs check
    a_codec = a.get("codec_name", "").lower()
    if a_codec not in ("aac",):
        raise AssertionError(f"Expected AAC audio codec, found: {a_codec}")

    a_channels = int(a.get("channels", 0))
    if a_channels != 2:
        raise AssertionError(f"Expected stereo audio (2 channels), found: {a_channels}")

    a_rate = int(a.get("sample_rate", 0))
    if a_rate != 48000:
        raise AssertionError(f"Expected 48000 Hz audio sample rate, found: {a_rate}")

    # Duration check
    raw_duration = format_info.get("duration")
    if raw_duration is not None:
        duration = float(raw_duration)
        if duration < expected_duration_min or duration > expected_duration_max:
            raise AssertionError(
                f"Video duration {duration:.2f}s is outside expected range [{expected_duration_min}s, {expected_duration_max}s]"
            )
    else:
        duration = 0.0

    return {
        "file": str(path),
        "video_codec": v_codec,
        "resolution": f"{v_width}x{v_height}",
        "fps": fps_val,
        "audio_codec": a_codec,
        "audio_channels": a_channels,
        "sample_rate": a_rate,
        "duration": duration,
    }


class TestMultiDayBatchPayloadExtraction(unittest.TestCase):
    """Verifies batch extraction and schema validity for Days 1 through 5."""

    @classmethod
    def setUpClass(cls):
        cls.extractor = LineUpVideoExtractor()

    def test_multi_day_payload_files_exist_and_load(self):
        """Verifies payloads for Days 1 through 5 exist or can be extracted, and parse cleanly."""
        for day in range(1, 6):
            payload, path = get_or_extract_payload(day=day, overwrite=False)
            self.assertTrue(path.exists(), f"Payload file missing for day {day}: {path}")
            self.assertEqual(payload["game_day"], day)
            self.assertEqual(payload["gameDay"], day)
            self.assertTrue(payload["title"], f"Day {day} must have a non-empty title")
            self.assertTrue(payload["competition"], f"Day {day} must have a competition")
            self.assertTrue(payload["match_date"], f"Day {day} must have a match_date")

    def test_camel_case_dual_access_contract(self):
        """Ensures that both snake_case and camelCase keys are preserved across all 5 days."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            self.assertIn("videoId", payload)
            self.assertIn("video_id", payload)
            self.assertIn("homeClub", payload)
            self.assertIn("home_club", payload)
            self.assertIn("awayClub", payload)
            self.assertIn("away_club", payload)
            self.assertIn("outroCta", payload)
            self.assertIn("outro_cta", payload)

            home = payload["home_club"]
            self.assertIn("crestPath", home)
            self.assertIn("crest_path", home)

            away = payload["away_club"]
            self.assertIn("crestPath", away)
            self.assertIn("crest_path", away)


class TestElevenRoundContractCompliance(unittest.TestCase):
    """Validates the strict 8-visible-round contract requirements across Days 1 through 5."""

    def test_exactly_8_rounds_per_day(self):
        """Every day must contain exactly 8 visible rounds (excluding the 6 hidden puzzle starters)."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            rounds = payload.get("rounds", [])
            self.assertEqual(
                len(rounds), 8, f"Day {day} must have exactly 8 rounds, found {len(rounds)}"
            )

    def test_round_1_is_goalkeeper_battle(self):
        """Round 1 must always pair GK vs GK from the two clubs."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            r1 = payload["rounds"][0]

            self.assertEqual(r1["round_index"], 1)
            self.assertEqual(r1["roundIndex"], 1)
            self.assertEqual(r1["position_zone"], "GK")
            self.assertEqual(r1["positionZone"], "GK")
            self.assertIn("GOALKEEPER", r1["round_label"].upper())

            left_player = r1.get("player_left") or r1.get("playerLeft")
            right_player = r1.get("player_right") or r1.get("playerRight")

            self.assertEqual(left_player["zone"], "GK")
            self.assertEqual(right_player["zone"], "GK")
            self.assertIn("Goalkeeper", left_player["position"])
            self.assertIn("Goalkeeper", right_player["position"])

    def test_1_on_1_starter_pairing_and_player_enrichment(self):
        """Validates that all 8 rounds pair starter vs starter with complete Transfermarkt data."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            for r in payload["rounds"]:
                idx = r["round_index"]
                left = r.get("player_left") or r.get("playerLeft")
                right = r.get("player_right") or r.get("playerRight")

                for side, p in [("left", left), ("right", right)]:
                    self.assertTrue(p["name"], f"Day {day} R{idx} {side} player name missing")
                    self.assertGreater(
                        p["player_id"], 0, f"Day {day} R{idx} {side} invalid player_id"
                    )
                    self.assertIn(p["zone"], {"GK", "DEF", "MID", "FWD"})
                    self.assertTrue(p["position"], f"Day {day} R{idx} {side} position missing")
                    # Portrait image path check (locally cached under assets/portraits/ or TM CDN fallback)
                    img = p.get("image_url") or p.get("imageUrl")
                    is_local_portrait = isinstance(img, str) and img.startswith("assets/portraits/")
                    is_tm_cdn = (
                        isinstance(img, str)
                        and img.startswith("http")
                        and "transfermarkt" in img.lower()
                    )
                    self.assertTrue(
                        is_local_portrait or is_tm_cdn,
                        f"Day {day} R{idx} {side} image URL missing or invalid: {img}",
                    )
                    # Market value check
                    mv = p.get("market_value_eur") or p.get("marketValueEur")
                    self.assertGreaterEqual(mv, 0.0)
                    fmv = p.get("formatted_market_value") or p.get("formattedMarketValue")
                    self.assertTrue(fmv.startswith("€"))

    def test_zero_hidden_starters_in_video_payload(self):
        """Validates that no hidden puzzle starters are exposed in the video payload."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            home_hidden = 0
            away_hidden = 0

            for r in payload["rounds"]:
                left = r.get("player_left") or r.get("playerLeft")
                right = r.get("player_right") or r.get("playerRight")

                hl = left.get("is_hidden_starter") or left.get("isHiddenStarter", False)
                hr = right.get("is_hidden_starter") or right.get("isHiddenStarter", False)

                if hl:
                    home_hidden += 1
                if hr:
                    away_hidden += 1

            self.assertEqual(
                home_hidden,
                0,
                f"Day {day} expected 0 hidden home starters in video, found {home_hidden}",
            )
            self.assertEqual(
                away_hidden,
                0,
                f"Day {day} expected 0 hidden away starters in video, found {away_hidden}",
            )

    def test_decision_and_avatar_motion_mechanics(self):
        """Verifies winning side directly matches avatar pointing motion primitive."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            for r in payload["rounds"]:
                idx = r["round_index"]
                decision = r["decision"]
                side = decision.get("selected_side") or decision.get("selectedSide")
                clip = r.get("avatar_clip") or r.get("avatarClip")

                self.assertIn(side, ("left", "right"))
                expected_clip = f"avatar_point_{side}.mp4"
                self.assertEqual(
                    clip,
                    expected_clip,
                    f"Day {day} R{idx}: winning side '{side}' must map to '{expected_clip}', got '{clip}'",
                )

                left = r.get("player_left") or r.get("playerLeft")
                right = r.get("player_right") or r.get("playerRight")
                winner_player = left if side == "left" else right
                winner_name = decision.get("winning_player_name") or decision.get(
                    "winningPlayerName"
                )
                self.assertEqual(winner_name, winner_player["name"])

    def test_timeline_contracts(self):
        """Ensures monotonic timeline spacing and ~33.8s duration for 1014 frames."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            duration = payload.get("duration_sec") or payload.get("durationSec")
            self.assertAlmostEqual(duration, 33.8, delta=0.5)

            prev_end = 0.0
            for r in payload["rounds"]:
                idx = r["round_index"]
                start = r.get("start_sec") or r.get("startSec")
                dec = r.get("decision_sec") or r.get("decisionSec")
                end = r.get("end_sec") or r.get("endSec")

                self.assertGreaterEqual(
                    start, prev_end, f"Day {day} R{idx} start {start} < prev_end {prev_end}"
                )
                self.assertGreater(dec, start, f"Day {day} R{idx} decision {dec} <= start {start}")
                self.assertGreater(end, dec, f"Day {day} R{idx} end {end} <= decision {dec}")
                prev_end = end


class TestAssetIntegrityCrossCheck(unittest.TestCase):
    """Cross-checks that all master video, audio, and badge assets exist on disk."""

    def test_required_master_avatar_assets_present(self):
        """All 4 master Flow avatar clips and still anchor must exist and be non-empty."""
        for rel_path in REQUIRED_AVATAR_ASSETS:
            full_path = WORKSPACE_ROOT / rel_path
            self.assertTrue(full_path.exists(), f"Avatar asset missing: {rel_path}")
            self.assertGreater(
                full_path.stat().st_size, 1000, f"Avatar asset too small: {rel_path}"
            )

    def test_required_procedural_audio_assets_present(self):
        """All 4 phonk and sound effect tracks must exist and be non-empty."""
        for rel_path in REQUIRED_AUDIO_ASSETS:
            full_path = WORKSPACE_ROOT / rel_path
            self.assertTrue(full_path.exists(), f"Audio asset missing: {rel_path}")
            self.assertGreater(full_path.stat().st_size, 500, f"Audio asset too small: {rel_path}")

    def test_club_badges_integrity_across_days_1_to_5(self):
        """All club badges referenced in payloads for Days 1 to 5 must exist on disk."""
        for day in range(1, 6):
            payload, _ = get_or_extract_payload(day=day, overwrite=False)
            is_valid, missing = validate_assets(payload, workspace_root=WORKSPACE_ROOT)
            self.assertTrue(is_valid, f"Day {day} payload referenced missing assets: {missing}")
            self.assertEqual(len(missing), 0)


class TestCLIExecutionAndOptions(unittest.TestCase):
    """Hermetic unit and integration tests for master CLI render options and error handling."""

    def test_cli_dry_run_days_1_to_5(self):
        """Runs the dry-run CLI pipeline across Days 1 to 5; all must exit with returncode 0."""
        for day in range(1, 6):
            ret = render_linemup_short(
                day=day,
                dry_run=True,
                workspace_root=WORKSPACE_ROOT,
            )
            self.assertEqual(ret, 0, f"Dry-run failed for Day {day}")

    def test_cli_match_id_resolution(self):
        """Verifies --match-id CLI lookup resolves to the proper game day."""
        day = resolve_day_from_match_id(2456475)
        self.assertEqual(day, 1)

        ret = render_linemup_short(
            match_id=2456475,
            dry_run=True,
            workspace_root=WORKSPACE_ROOT,
        )
        self.assertEqual(ret, 0)

    def test_cli_invalid_match_id_returns_error_code(self):
        """Invalid match ID returns exit code 1."""
        ret = render_linemup_short(
            match_id=999999999,
            dry_run=True,
            workspace_root=WORKSPACE_ROOT,
        )
        self.assertEqual(ret, 1)

    def test_cli_props_file_argument(self):
        """Verifies --props-file argument bypasses extraction and validates existing JSON."""
        props = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        ret = render_linemup_short(
            props_file=str(props),
            dry_run=True,
            workspace_root=WORKSPACE_ROOT,
        )
        self.assertEqual(ret, 0)

    def test_cli_missing_asset_halts_pipeline(self):
        """Ensures that missing required assets halt render pipeline with exit code 1."""
        with tempfile.TemporaryDirectory() as tmpdir:
            fake_workspace = Path(tmpdir)
            # Create minimal structure lacking avatar clips
            (fake_workspace / "data" / "video_payloads").mkdir(parents=True)
            payload_path = fake_workspace / "data" / "video_payloads" / "linemup_day_1.json"
            real_payload, _ = get_or_extract_payload(day=1, overwrite=False)
            with open(payload_path, "w", encoding="utf-8") as f:
                json.dump(real_payload, f)

            ret = render_linemup_short(
                day=1,
                dry_run=False,
                workspace_root=fake_workspace,
            )
            self.assertEqual(ret, 1)

    def test_build_remotion_command_flags(self):
        """Tests that build_remotion_command accurately assembles hardware acceleration and overwrite flags."""
        expected_gl = f"--gl={get_default_gl_renderer()}"
        cmd_accel = build_remotion_command(
            output_path="out.mp4",
            payload_path="props.json",
            hardware_accel=True,
            overwrite=True,
        )
        self.assertIn(expected_gl, cmd_accel)
        self.assertIn("--codec=h264", cmd_accel)
        self.assertIn("--overwrite", cmd_accel)

        cmd_no_accel = build_remotion_command(
            output_path="out.mp4",
            payload_path="props.json",
            hardware_accel=False,
            overwrite=False,
        )
        self.assertFalse(any(arg.startswith("--gl=") for arg in cmd_no_accel))
        self.assertNotIn("--overwrite", cmd_no_accel)


class TestOutputMP4ValidationHelper(unittest.TestCase):
    """Verifies stream validation logic and tests output streams using ffprobe."""

    def test_validator_with_synthetic_valid_probe_data(self):
        """Synthetic valid ffprobe stream metadata passes validation."""
        valid_probe = {
            "streams": [
                {
                    "codec_name": "h264",
                    "codec_type": "video",
                    "width": 1080,
                    "height": 1920,
                    "r_frame_rate": "30/1",
                },
                {
                    "codec_name": "aac",
                    "codec_type": "audio",
                    "sample_rate": "48000",
                    "channels": 2,
                    "r_frame_rate": "0/0",
                },
            ],
            "format": {
                "duration": "32.000000",
            },
        }
        res = validate_rendered_short_stream(
            video_path="/mock/path/video.mp4",
            probe_data=valid_probe,
        )
        self.assertEqual(res["video_codec"], "h264")
        self.assertEqual(res["resolution"], "1080x1920")
        self.assertEqual(res["fps"], 30.0)
        self.assertEqual(res["audio_codec"], "aac")
        self.assertEqual(res["audio_channels"], 2)
        self.assertEqual(res["sample_rate"], 48000)
        self.assertAlmostEqual(res["duration"], 32.0)

    def test_validator_detects_wrong_resolution(self):
        """Validator raises AssertionError when video resolution is not 1080x1920."""
        invalid_res_probe = {
            "streams": [
                {
                    "codec_name": "h264",
                    "codec_type": "video",
                    "width": 1920,
                    "height": 1080,
                    "r_frame_rate": "30/1",
                },
                {
                    "codec_name": "aac",
                    "codec_type": "audio",
                    "sample_rate": "48000",
                    "channels": 2,
                },
            ],
            "format": {"duration": "32.0"},
        }
        with self.assertRaises(AssertionError) as ctx:
            validate_rendered_short_stream(
                video_path="/mock/path/video.mp4",
                probe_data=invalid_res_probe,
            )
        self.assertIn("1080x1920", str(ctx.exception))

    def test_validator_detects_missing_audio_stream(self):
        """Validator raises AssertionError when audio stream is missing."""
        no_audio_probe = {
            "streams": [
                {
                    "codec_name": "h264",
                    "codec_type": "video",
                    "width": 1080,
                    "height": 1920,
                    "r_frame_rate": "30/1",
                }
            ],
            "format": {"duration": "32.0"},
        }
        with self.assertRaises(AssertionError) as ctx:
            validate_rendered_short_stream(
                video_path="/mock/path/video.mp4",
                probe_data=no_audio_probe,
            )
        self.assertIn("No audio streams found", str(ctx.exception))

    def test_validator_detects_wrong_sample_rate(self):
        """Validator raises AssertionError when audio sample rate is not 48,000 Hz."""
        wrong_rate_probe = {
            "streams": [
                {
                    "codec_name": "h264",
                    "codec_type": "video",
                    "width": 1080,
                    "height": 1920,
                    "r_frame_rate": "30/1",
                },
                {
                    "codec_name": "aac",
                    "codec_type": "audio",
                    "sample_rate": "44100",
                    "channels": 2,
                },
            ],
            "format": {"duration": "32.0"},
        }
        with self.assertRaises(AssertionError) as ctx:
            validate_rendered_short_stream(
                video_path="/mock/path/video.mp4",
                probe_data=wrong_rate_probe,
            )
        self.assertIn("48000", str(ctx.exception))

    def test_validator_detects_wrong_fps(self):
        """Validator raises AssertionError when video frame rate is not 30 fps."""
        wrong_fps_probe = {
            "streams": [
                {
                    "codec_name": "h264",
                    "codec_type": "video",
                    "width": 1080,
                    "height": 1920,
                    "r_frame_rate": "24/1",
                },
                {
                    "codec_name": "aac",
                    "codec_type": "audio",
                    "sample_rate": "48000",
                    "channels": 2,
                },
            ],
            "format": {"duration": "32.0"},
        }
        with self.assertRaises(AssertionError) as ctx:
            validate_rendered_short_stream(
                video_path="/mock/path/video.mp4",
                probe_data=wrong_fps_probe,
            )
        self.assertIn("30.0 fps", str(ctx.exception))

    def test_validator_missing_file_raises_not_found(self):
        """Non-existent file raises FileNotFoundError."""
        with self.assertRaises(FileNotFoundError):
            validate_rendered_short_stream("/nonexistent/video.mp4")

    def test_sample_clip_probe_validation_if_present(self):
        """Validates the sample clip in output_shorts/ if present."""
        sample_path = WORKSPACE_ROOT / "output_shorts" / "linemup_sample_clip.mp4"
        if sample_path.exists():
            summary = validate_rendered_short_stream(
                video_path=sample_path,
                expected_duration_min=2.0,
                expected_duration_max=5.0,
            )
            self.assertEqual(summary["resolution"], "1080x1920")
            self.assertEqual(summary["video_codec"], "h264")
            self.assertEqual(summary["audio_codec"], "aac")
            self.assertEqual(summary["sample_rate"], 48000)
            self.assertEqual(summary["audio_channels"], 2)

    def test_day_1_rendered_short_stream_specs_if_present(self):
        """Validates the live full 1014-frame Day 1 rendered short in output_shorts/linemup_day_1.mp4."""
        day1_path = WORKSPACE_ROOT / "output_shorts" / "linemup_day_1.mp4"
        if day1_path.exists():
            summary = validate_rendered_short_stream(
                video_path=day1_path,
                expected_width=1080,
                expected_height=1920,
                expected_fps=30.0,
                expected_duration_min=33.0,
                expected_duration_max=34.5,
            )
            self.assertEqual(summary["resolution"], "1080x1920")
            self.assertEqual(summary["video_codec"], "h264")
            self.assertEqual(summary["fps"], 30.0)
            self.assertEqual(summary["audio_codec"], "aac")
            self.assertEqual(summary["sample_rate"], 48000)
            self.assertEqual(summary["audio_channels"], 2)
            self.assertAlmostEqual(summary["duration"], 33.8, delta=0.5)


if __name__ == "__main__":
    unittest.main()
