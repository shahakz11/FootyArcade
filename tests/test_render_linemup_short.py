#!/usr/bin/env python3
"""
tests/test_render_linemup_short.py
==================================
Hermetic unit and integration test suite for Milestone 4:
CLI Video Render Pipeline (scripts/render_linemup_short.py).
"""

from contextlib import contextmanager
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKSPACE_ROOT))

from scripts.render_linemup_short import (
    DEFAULT_DELAY_RENDER_TIMEOUT_MS,
    REQUIRED_AUDIO_ASSETS,
    REQUIRED_AVATAR_ASSETS,
    build_remotion_command,
    create_argument_parser,
    execute_remotion_render,
    get_default_ci_concurrency,
    get_default_gl_renderer,
    get_or_extract_payload,
    render_linemup_short,
    resolve_day_from_match_id,
    resolve_diagnostic_log_path,
    validate_assets,
    verify_payload_schema,
)


class TestArgumentParsing(unittest.TestCase):
    """Verifies that all CLI options and flags parse accurately with proper defaults."""

    def setUp(self):
        self.parser = create_argument_parser()

    def test_default_arguments(self):
        args = self.parser.parse_args([])
        self.assertEqual(args.day, 1)
        self.assertIsNone(args.match_id)
        self.assertIsNone(args.output)
        self.assertFalse(args.dry_run)
        self.assertTrue(args.hardware_accel)
        self.assertFalse(args.overwrite)
        self.assertIsNone(args.props_file)
        self.assertEqual(args.timeout, 600)
        self.assertIsNone(args.frames)
        self.assertIsNone(args.gl)
        self.assertIsNone(args.concurrency)

    def test_custom_arguments(self):
        cli_args = [
            "--day",
            "3",
            "--match-id",
            "2456475",
            "--output",
            "custom_out/match.mp4",
            "--dry-run",
            "--no-hardware-accel",
            "--overwrite",
            "--props-file",
            "data/video_payloads/linemup_day_1.json",
            "--timeout",
            "120",
            "--frames",
            "0-30",
            "--gl",
            "swangle",
            "--concurrency",
            "2",
        ]
        args = self.parser.parse_args(cli_args)
        self.assertEqual(args.day, 3)
        self.assertEqual(args.match_id, 2456475)
        self.assertEqual(args.output, "custom_out/match.mp4")
        self.assertTrue(args.dry_run)
        self.assertFalse(args.hardware_accel)
        self.assertTrue(args.overwrite)
        self.assertEqual(args.props_file, "data/video_payloads/linemup_day_1.json")
        self.assertEqual(args.timeout, 120)
        self.assertEqual(args.frames, "0-30")
        self.assertEqual(args.gl, "swangle")
        self.assertEqual(args.concurrency, 2)

    def test_performance_and_diagnostics_cli_arguments(self):
        defaults = self.parser.parse_args([])
        self.assertIsNone(defaults.image_format)
        self.assertIsNone(defaults.x264_preset)
        self.assertEqual(defaults.delay_render_timeout_ms, DEFAULT_DELAY_RENDER_TIMEOUT_MS)
        self.assertIsNone(defaults.log_file)

        parsed = self.parser.parse_args(
            [
                "--image-format",
                "png",
                "--x264-preset",
                "ultrafast",
                "--delay-render-timeout-ms",
                "90000",
                "--log-file",
                "/tmp/render.log",
            ]
        )
        self.assertEqual(parsed.image_format, "png")
        self.assertEqual(parsed.x264_preset, "ultrafast")
        self.assertEqual(parsed.delay_render_timeout_ms, 90000)
        self.assertEqual(parsed.log_file, "/tmp/render.log")

    def test_hardware_accel_explicit_flag(self):
        args_enabled = self.parser.parse_args(["--hardware-accel"])
        self.assertTrue(args_enabled.hardware_accel)

        args_disabled = self.parser.parse_args(["--no-hardware-accel"])
        self.assertFalse(args_disabled.hardware_accel)


class TestMatchIdResolution(unittest.TestCase):
    """Verifies resolution of match IDs to corresponding game days."""

    def test_resolve_valid_match_id(self):
        day = resolve_day_from_match_id(2456475)
        self.assertEqual(day, 1)

    def test_resolve_invalid_match_id_raises(self):
        with self.assertRaises(ValueError) as ctx:
            resolve_day_from_match_id(999999999)
        self.assertIn("Match ID '999999999' not found", str(ctx.exception))

    def test_missing_games_file_raises(self):
        fake_path = Path("/nonexistent/path/games.json")
        with self.assertRaises(FileNotFoundError):
            resolve_day_from_match_id(12345, games_file=fake_path)


class TestPayloadResolutionAndVerification(unittest.TestCase):
    """Verifies schema validation and payload resolution."""

    def test_verify_payload_schema_valid_11_rounds(self):
        # Build mock valid 11-round payload
        mock_payload = {
            "title": "Test Clash",
            "rounds": [
                {
                    "round_index": i + 1,
                    "player_left": {"name": f"P{i}A", "club_crest": "assets/badges/test.png"},
                    "player_right": {"name": f"P{i}B", "club_crest": "assets/badges/test.png"},
                    "decision": {"selected_side": "left"},
                }
                for i in range(11)
            ],
        }
        # Should execute without exception
        verify_payload_schema(mock_payload)

    def test_verify_payload_schema_invalid_rounds_count(self):
        mock_payload = {
            "title": "Bad Rounds Clash",
            "rounds": [],
        }
        with self.assertRaises(ValueError) as ctx:
            verify_payload_schema(mock_payload)
        self.assertIn("at least 1 round", str(ctx.exception))

    def test_verify_payload_schema_non_dict(self):
        with self.assertRaises(ValueError):
            verify_payload_schema("not-a-dict")  # type: ignore

    def test_load_from_props_file(self):
        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        payload, path = get_or_extract_payload(props_file=real_day_1)
        self.assertEqual(len(payload["rounds"]), 8)
        self.assertEqual(path, real_day_1.resolve())

    def test_props_file_not_found_raises(self):
        with self.assertRaises(FileNotFoundError):
            get_or_extract_payload(props_file="/nonexistent/props.json")


class TestAssetValidation(unittest.TestCase):
    """Verifies pre-render asset integrity validation."""

    def test_validate_assets_day_1_all_present(self):
        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        with open(real_day_1, "r", encoding="utf-8") as f:
            payload = json.load(f)

        is_valid, missing = validate_assets(payload, workspace_root=WORKSPACE_ROOT)
        self.assertTrue(is_valid, f"Expected all assets present, missing: {missing}")
        self.assertEqual(len(missing), 0)

    def test_validate_assets_missing_avatar_clip(self):
        payload = {"home_club": {}, "away_club": {}, "rounds": []}
        with tempfile.TemporaryDirectory() as tmpdir:
            temp_root = Path(tmpdir)
            # Create everything except one avatar clip
            for a in REQUIRED_AVATAR_ASSETS[:-1]:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")
            for a in REQUIRED_AUDIO_ASSETS:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")

            is_valid, missing = validate_assets(payload, workspace_root=temp_root)
            self.assertFalse(is_valid)
            self.assertIn(REQUIRED_AVATAR_ASSETS[-1], missing)

    def test_validate_assets_missing_audio_track(self):
        payload = {"home_club": {}, "away_club": {}, "rounds": []}
        with tempfile.TemporaryDirectory() as tmpdir:
            temp_root = Path(tmpdir)
            for a in REQUIRED_AVATAR_ASSETS:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")
            for a in REQUIRED_AUDIO_ASSETS[:-1]:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")

            is_valid, missing = validate_assets(payload, workspace_root=temp_root)
            self.assertFalse(is_valid)
            self.assertIn(REQUIRED_AUDIO_ASSETS[-1], missing)

    def test_validate_assets_missing_club_badge(self):
        payload = {
            "home_club": {"crest_path": "assets/badges/missing_crest.png"},
            "away_club": {},
            "rounds": [],
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            temp_root = Path(tmpdir)
            for a in REQUIRED_AVATAR_ASSETS + REQUIRED_AUDIO_ASSETS:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")

            is_valid, missing = validate_assets(payload, workspace_root=temp_root)
            self.assertFalse(is_valid)
            self.assertIn("assets/badges/missing_crest.png", missing)

    def test_validate_assets_remote_badges_ignored(self):
        payload = {
            "home_club": {"crest_path": "https://cdn.example.com/crest.png"},
            "away_club": {"crest_path": "http://cdn.example.com/crest2.png"},
            "rounds": [],
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            temp_root = Path(tmpdir)
            for a in REQUIRED_AVATAR_ASSETS + REQUIRED_AUDIO_ASSETS:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")

            is_valid, missing = validate_assets(payload, workspace_root=temp_root)
            self.assertTrue(is_valid)
            self.assertEqual(len(missing), 0)

    def test_validate_assets_missing_local_portrait(self):
        payload = {
            "home_club": {},
            "away_club": {},
            "rounds": [
                {
                    "player_left": {"image_url": "assets/portraits/tm_present.jpg"},
                    "player_right": {"image_url": "assets/portraits/tm_missing.jpg"},
                }
            ],
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            temp_root = Path(tmpdir)
            for a in REQUIRED_AVATAR_ASSETS + REQUIRED_AUDIO_ASSETS:
                p = temp_root / a
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("fake")
            present_portrait = temp_root / "assets/portraits/tm_present.jpg"
            present_portrait.parent.mkdir(parents=True, exist_ok=True)
            present_portrait.write_bytes(b"\xff\xd8\xff\xe0test")

            is_valid, missing = validate_assets(payload, workspace_root=temp_root)
            self.assertFalse(is_valid)
            self.assertIn("assets/portraits/tm_missing.jpg", missing)
            self.assertNotIn("assets/portraits/tm_present.jpg", missing)


class TestRemotionCommandGeneration(unittest.TestCase):
    """Verifies construction of Remotion CLI commands and options."""

    def test_platform_aware_gl_renderer_selection(self):
        self.assertEqual(get_default_gl_renderer("darwin", {}), "angle")
        self.assertEqual(get_default_gl_renderer("darwin", {"CI": "true"}), "angle")
        self.assertEqual(get_default_gl_renderer("linux", {}), "swangle")
        self.assertEqual(
            get_default_gl_renderer("linux", {"CI": "true", "DISPLAY": ":99"}), "swangle"
        )
        self.assertEqual(get_default_gl_renderer("linux", {"DISPLAY": ":0"}), "swangle")
        self.assertEqual(
            get_default_gl_renderer("linux", {"REMOTION_GL": "swiftshader"}), "swiftshader"
        )

    def test_ci_concurrency_and_diagnostic_log_path_resolution(self):
        self.assertEqual(get_default_ci_concurrency(1), 2)
        self.assertEqual(get_default_ci_concurrency(2), 2)
        self.assertEqual(get_default_ci_concurrency(4), 4)
        self.assertEqual(get_default_ci_concurrency(16), 4)

        self.assertEqual(
            resolve_diagnostic_log_path(log_path="/tmp/custom.log", env={}),
            Path("/tmp/custom.log"),
        )
        self.assertEqual(
            resolve_diagnostic_log_path(env={"CI_DIAGNOSTICS_DIR": "/tmp/diag"}),
            Path("/tmp/diag/linemup_render.log"),
        )
        self.assertEqual(
            resolve_diagnostic_log_path(env={"CI": "true", "RUNNER_TEMP": "/tmp/runner"}),
            Path("/tmp/runner/ci_diagnostics/linemup_render.log"),
        )
        self.assertIsNone(resolve_diagnostic_log_path(env={}))

    def test_default_command_generation(self):
        out_path = Path("/tmp/out.mp4")
        props_path = Path("/tmp/props.json")
        cmd = build_remotion_command(
            output_path=out_path,
            payload_path=props_path,
            hardware_accel=True,
            overwrite=False,
        )
        self.assertEqual(cmd[0], "npx")
        self.assertEqual(cmd[1], "remotion")
        self.assertEqual(cmd[2], "render")
        self.assertEqual(cmd[3], "LineMUpMatch")
        self.assertEqual(cmd[4], str(out_path.resolve()))
        self.assertEqual(cmd[5], f"--props={props_path.resolve()}")
        self.assertIn(f"--gl={get_default_gl_renderer()}", cmd)
        self.assertIn("--codec=h264", cmd)
        self.assertNotIn("--overwrite", cmd)

    def test_command_with_gl_override_and_concurrency(self):
        cmd = build_remotion_command(
            output_path="/tmp/out.mp4",
            payload_path="/tmp/props.json",
            hardware_accel=True,
            gl="swangle",
            concurrency=2,
        )
        self.assertIn("--gl=swangle", cmd)
        self.assertIn("--concurrency=2", cmd)
        self.assertIn("--codec=h264", cmd)
        self.assertIn("--image-format=jpeg", cmd)
        self.assertIn("--x264-preset=veryfast", cmd)

    def test_command_with_custom_performance_flags(self):
        cmd = build_remotion_command(
            output_path="/tmp/out.mp4",
            payload_path="/tmp/props.json",
            hardware_accel=True,
            gl="swiftshader",
            image_format="png",
            x264_preset="fast",
            delay_render_timeout_ms=60000,
        )
        self.assertIn("--gl=swiftshader", cmd)
        self.assertIn("--image-format=png", cmd)
        self.assertIn("--x264-preset=fast", cmd)
        self.assertIn("--timeout=60000", cmd)

    def test_command_without_hardware_accel(self):
        cmd = build_remotion_command(
            output_path="/tmp/out.mp4",
            payload_path="/tmp/props.json",
            hardware_accel=False,
            overwrite=False,
        )
        self.assertFalse(any(arg.startswith("--gl=") for arg in cmd))
        self.assertNotIn("--codec=h264", cmd)

    def test_command_with_overwrite(self):
        cmd = build_remotion_command(
            output_path="/tmp/out.mp4",
            payload_path="/tmp/props.json",
            hardware_accel=True,
            overwrite=True,
        )
        self.assertIn("--overwrite", cmd)

    def test_command_with_extra_args(self):
        cmd = build_remotion_command(
            output_path="/tmp/out.mp4",
            payload_path="/tmp/props.json",
            extra_args=["--frames=0-10"],
        )
        self.assertIn("--frames=0-10", cmd)

    def test_command_uses_prebuilt_bundle_when_index_exists(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bundle = Path(tmpdir) / "build"
            bundle.mkdir()
            # Without index.html -> renders from source
            cmd_no_index = build_remotion_command(
                output_path="/tmp/out.mp4",
                payload_path="/tmp/props.json",
                bundle_dir=bundle,
            )
            self.assertEqual(cmd_no_index[3], "LineMUpMatch")

            # With index.html -> targets pre-built bundle directory
            (bundle / "index.html").write_text("<html></html>", encoding="utf-8")
            cmd_with_bundle = build_remotion_command(
                output_path="/tmp/out.mp4",
                payload_path="/tmp/props.json",
                bundle_dir=bundle,
            )
            self.assertEqual(cmd_with_bundle[3], str(bundle.resolve()))
            self.assertEqual(cmd_with_bundle[4], "LineMUpMatch")


class TestDryRunExecution(unittest.TestCase):
    """Verifies that --dry-run validates assets and exits cleanly without rendering."""

    def test_dry_run_day_1_success(self):
        exit_code = render_linemup_short(day=1, dry_run=True)
        self.assertEqual(exit_code, 0)

    def test_dry_run_cli_invocation(self):
        cmd = [
            sys.executable,
            str(WORKSPACE_ROOT / "scripts" / "render_linemup_short.py"),
            "--day",
            "1",
            "--dry-run",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0)
        self.assertIn("Pre-Render Asset & Payload Audit", res.stdout)
        self.assertIn("8 verified 1-on-1 matchups", res.stdout)
        self.assertIn("Dry-run validation SUCCESSFUL", res.stdout)


@contextmanager
def _hermetic_narration_preparer(cues, duration, **kwargs):
    del duration, kwargs
    with tempfile.TemporaryDirectory() as td:
        wav = Path(td) / "vo.wav"
        wav.write_bytes(b"RIFF\x24\x00\x00\x00WAVEfmt ")
        schedule = [
            {"start": round(ts, 2), "end": round(ts + 0.8, 2), "text": text} for text, ts in cues
        ]
        yield str(wav), schedule


def _hermetic_postprocess_runner(cmd):
    Path(cmd[-1]).write_bytes(b"loudnorm_mp4_bytes" * 20)
    return 0


class TestRenderExecutionAndErrorHandling(unittest.TestCase):
    """Verifies render execution, mock runner injection, and robust error recovery."""

    def test_render_success_with_runner(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"
            captured_props = {}

            def mock_runner(cmd, cwd, env, timeout):
                self.assertIn("LineMUpMatch", cmd)
                self.assertEqual(env.get("CI"), "true")
                props_arg = next(a for a in cmd if a.startswith("--props="))
                props_path = Path(props_arg.split("=", 1)[1])
                captured_props.update(json.loads(props_path.read_text(encoding="utf-8")))
                # Verify staged narration WAV exists under video_engine/public/ during render
                staged_wav = Path(cwd) / "public" / captured_props["narrationAudio"]
                self.assertTrue(
                    staged_wav.exists(), "Staged narration WAV must exist during render"
                )
                # Simulate successful MP4 generation
                out_file.write_bytes(b"dummy_mp4_bytes" * 500)
                return 0, "Render completed 100%", "", 4.2

            with patch(
                "scripts.render_linemup_short.select_linemup_music_track",
                return_value="assets/audio/modern_trap_pulse.wav",
            ):
                code = render_linemup_short(
                    day=1,
                    output=str(out_file),
                    overwrite=True,
                    render_runner=mock_runner,
                    narration_preparer=_hermetic_narration_preparer,
                    postprocess_runner=_hermetic_postprocess_runner,
                )
            self.assertEqual(code, 0)
            self.assertTrue(out_file.exists())
            self.assertGreater(out_file.stat().st_size, 0)
            self.assertEqual(captured_props["musicTrack"], "assets/audio/modern_trap_pulse.wav")
            self.assertTrue(captured_props["captions"])
            # Staged WAV must be cleaned up in finally block
            leftover = WORKSPACE_ROOT / "video_engine" / "public" / captured_props["narrationAudio"]
            self.assertFalse(leftover.exists(), "Staged narration WAV must be removed after render")

    def test_render_remotion_failure(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"
            staged_names = []

            def mock_runner(cmd, cwd, env, timeout):
                props_arg = next(a for a in cmd if a.startswith("--props="))
                props = json.loads(Path(props_arg.split("=", 1)[1]).read_text(encoding="utf-8"))
                staged_names.append(props["narrationAudio"])
                return 1, "Failed bundling", "Remotion crash details", 1.0

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=_hermetic_postprocess_runner,
            )
            self.assertEqual(code, 1)
            self.assertEqual(len(staged_names), 1)
            self.assertFalse(
                (WORKSPACE_ROOT / "video_engine" / "public" / staged_names[0]).exists(),
                "Staged narration WAV must be cleaned up even on Remotion failure",
            )

    def test_render_fails_fast_when_tts_fails(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"
            diag = {}

            @contextmanager
            def _failing_tts(cues, duration, **kwargs):
                del cues, duration, kwargs
                yield None, []

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                diagnostics=diag,
                narration_preparer=_failing_tts,
                postprocess_runner=_hermetic_postprocess_runner,
            )
            self.assertNotEqual(code, 0)
            self.assertEqual(diag["status"], "failed")
            self.assertIn("Narration TTS synthesis failed", diag["failure_reason"])

    def test_render_fails_fast_when_ffmpeg_postprocess_fails(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"
            diag = {}

            def mock_runner(cmd, cwd, env, timeout):
                out_file.write_bytes(b"dummy_mp4_bytes" * 100)
                return 0, "Render completed", "", 1.0

            def failing_ffmpeg(cmd):
                del cmd
                return 1

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                diagnostics=diag,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=failing_ffmpeg,
            )
            self.assertNotEqual(code, 0)
            self.assertEqual(diag["status"], "failed")
            self.assertIn("loudness post-processing failed", diag["failure_reason"])

    def test_render_timeout_handling(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"

            def mock_runner(cmd, cwd, env, timeout):
                raise subprocess.TimeoutExpired(cmd=cmd, timeout=timeout)

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=_hermetic_postprocess_runner,
            )
            self.assertEqual(code, 1)

    def test_output_exists_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "already_exists.mp4"
            out_file.write_bytes(b"existing_video")

            runner_called = False

            def mock_runner(cmd, cwd, env, timeout):
                nonlocal runner_called
                runner_called = True
                return 0, "", "", 1.0

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=False,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=_hermetic_postprocess_runner,
            )
            self.assertEqual(code, 1)
            self.assertFalse(
                runner_called, "Runner should not be called if output exists without --overwrite"
            )

    def test_output_exists_allows_overwrite(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "will_be_overwritten.mp4"
            out_file.write_bytes(b"old_data")

            def mock_runner(cmd, cwd, env, timeout):
                out_file.write_bytes(b"new_data_bytes" * 50)
                return 0, "", "", 1.0

            def copy_post_runner(cmd):
                Path(cmd[-1]).write_bytes(Path(cmd[3]).read_bytes())
                return 0

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=copy_post_runner,
            )
            self.assertEqual(code, 0)
            self.assertEqual(out_file.read_bytes(), b"new_data_bytes" * 50)

    def test_empty_output_file_fails(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "empty.mp4"

            def mock_runner(cmd, cwd, env, timeout):
                # Creates an empty 0-byte file
                out_file.touch()
                return 0, "", "", 1.0

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
                narration_preparer=_hermetic_narration_preparer,
                postprocess_runner=_hermetic_postprocess_runner,
            )
            self.assertEqual(code, 1)


class TestTimeoutCleanupAndFailureDiagnostics(unittest.TestCase):
    """Verifies process-group cleanup on timeout, tail capture, and structured diagnostics."""

    def test_render_timeout_surfaces_last_progress_and_tail_in_diagnostics_and_stderr(self):
        import io
        from contextlib import redirect_stderr

        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "timed_out.mp4"
            log_file = Path(tmpdir) / "render.log"
            diag = {}

            def mock_runner(cmd, cwd, env, timeout):
                raise subprocess.TimeoutExpired(
                    cmd=cmd,
                    timeout=timeout,
                    output="Bundling 100%\nRendered 412/1014, time remaining: 4m 10s\n",
                    stderr="Chrome renderer busy\n",
                )

            stderr_buf = io.StringIO()
            with redirect_stderr(stderr_buf):
                code = render_linemup_short(
                    props_file=str(real_day_1),
                    output=str(out_file),
                    overwrite=True,
                    timeout=120,
                    log_path=log_file,
                    diagnostics=diag,
                    render_runner=mock_runner,
                    narration_preparer=_hermetic_narration_preparer,
                    postprocess_runner=_hermetic_postprocess_runner,
                )

            self.assertEqual(code, 1)
            stderr_text = stderr_buf.getvalue()
            self.assertIn("timed out after 120s", stderr_text)
            self.assertIn("Rendered 412/1014", stderr_text)
            self.assertIn("Chrome renderer busy", stderr_text)
            self.assertIn(str(log_file), stderr_text)
            self.assertEqual(diag["status"], "timeout")
            self.assertEqual(diag["timeout_sec"], 120)
            self.assertIn("Rendered 412/1014", diag["last_progress"])
            self.assertIn("Rendered 412/1014", diag["failure_reason"])

    def test_render_failure_populates_diagnostics_and_stderr_tail(self):
        import io
        from contextlib import redirect_stderr

        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "failed.mp4"
            diag = {}

            def mock_runner(cmd, cwd, env, timeout):
                return 2, "Bundling 100%\nRendered 10/1014\n", "Error: delayRender timeout\n", 14.5

            stderr_buf = io.StringIO()
            with redirect_stderr(stderr_buf):
                code = render_linemup_short(
                    props_file=str(real_day_1),
                    output=str(out_file),
                    overwrite=True,
                    diagnostics=diag,
                    render_runner=mock_runner,
                    narration_preparer=_hermetic_narration_preparer,
                    postprocess_runner=_hermetic_postprocess_runner,
                )

            self.assertEqual(code, 2)
            self.assertEqual(diag["status"], "failed")
            self.assertEqual(diag["exit_code"], 2)
            self.assertIn("delayRender timeout", diag["output_tail"])
            self.assertIn("delayRender timeout", stderr_buf.getvalue())

    def test_execute_remotion_render_kills_process_group_and_captures_output_on_timeout(self):
        import os
        import time

        with tempfile.TemporaryDirectory() as tmpdir:
            pid_file = Path(tmpdir) / "grandchild.pid"
            log_file = Path(tmpdir) / "remotion.log"
            child_script = (
                "import subprocess, sys, time\n"
                "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
                f"open({str(pid_file)!r}, 'w').write(str(p.pid))\n"
                "print('Bundling 100%', flush=True)\n"
                "print('Rendered 5/60, time remaining: 1m 0s', flush=True)\n"
                "time.sleep(30)\n"
            )
            cmd = [sys.executable, "-u", "-c", child_script]
            with self.assertRaises(subprocess.TimeoutExpired) as ctx:
                execute_remotion_render(
                    cmd=cmd,
                    cwd=Path(tmpdir),
                    timeout=1,
                    log_path=log_file,
                    stream_progress=False,
                )

            captured = str(ctx.exception.output or "")
            self.assertIn("Bundling 100%", captured)
            self.assertIn("Rendered 5/60", captured)
            self.assertTrue(log_file.exists())
            log_text = log_file.read_text(encoding="utf-8")
            self.assertIn("Rendered 5/60", log_text)
            self.assertIn("TIMED OUT", log_text)

            # Verify grandchild process was also terminated by process-group cleanup
            if pid_file.exists() and os.name != "nt":
                grandchild_pid = int(pid_file.read_text(encoding="utf-8").strip())
                deadline = time.time() + 3.0
                still_alive = True
                while time.time() < deadline:
                    try:
                        os.kill(grandchild_pid, 0)
                        time.sleep(0.1)
                    except ProcessLookupError:
                        still_alive = False
                        break
                    except PermissionError:
                        break
                self.assertFalse(
                    still_alive,
                    f"Grandchild PID {grandchild_pid} should be terminated on render timeout",
                )


class TestLineMUpPostprocessPass(unittest.TestCase):
    """Verifies split reveal-synced cues, audio-only FFmpeg loudnorm, atomic replace, and cleanup."""

    def test_build_linemup_narration_cues_bilingual_and_reveal_synced(self):
        import numpy as np
        from scipy.io import wavfile
        import narration_tts
        from scripts.render_linemup_short import build_linemup_narration_cues

        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        payload = json.loads(real_day_1.read_text(encoding="utf-8"))
        duration_sec = float(payload["duration_sec"])
        rounds = payload["rounds"]

        for lang in ("en", "es"):
            cues = build_linemup_narration_cues(payload, lang=lang)
            # 1 intro + 8 * 2 split round cues + 1 CTA = 18 cues
            self.assertEqual(len(cues), 1 + len(rounds) * 2 + 1)

            if lang == "en":
                self.assertIn("combined xi", cues[0][0].lower())
                self.assertIn("comments", cues[-1][0].lower())
            else:
                self.assertIn("once", cues[0][0].lower())
                self.assertIn("comentarios", cues[-1][0].lower())

            # Verify every round has a matchup prompt before decision_sec and winner cue >= decision_sec
            for idx, rnd in enumerate(rounds):
                prompt_text, prompt_ts = cues[1 + idx * 2]
                winner_text, winner_ts = cues[1 + idx * 2 + 1]
                self.assertIn(rnd["player_left"]["name"], prompt_text)
                self.assertIn(rnd["player_right"]["name"], prompt_text)
                self.assertLess(prompt_ts, rnd["decision_sec"])
                self.assertGreaterEqual(winner_ts, rnd["decision_sec"])
                self.assertIn(rnd["decision"]["winning_player_name"], winner_text)

            # Simulate TTS scheduling via narration_tts with realistic +24% speech durations
            with tempfile.TemporaryDirectory() as tmpdir:
                placements = []
                for i, (text, ts) in enumerate(cues):
                    # Approximate +24% Edge-TTS duration (~19 chars/sec, min 0.45s)
                    est_dur = max(0.45, min(1.8, len(text) / 19.0))
                    samples = int(round(est_dur * narration_tts.SAMPLE_RATE))
                    wav_path = Path(tmpdir) / f"clip_{i}.wav"
                    wavfile.write(
                        str(wav_path),
                        narration_tts.SAMPLE_RATE,
                        np.zeros(samples, dtype=np.int16),
                    )
                    placements.append((str(wav_path), ts))

                out_wav = Path(tmpdir) / f"master_{lang}.wav"
                _, timeline = narration_tts.generate_narration_audio_track_from_cues(
                    placements,
                    duration_sec,
                    str(out_wav),
                    min_gap_sec=narration_tts.DEFAULT_MIN_CUE_GAP_SEC,
                    return_timeline=True,
                )
                self.assertEqual(len(timeline), len(cues))

                # Zero cue overlaps
                for prev, curr in zip(timeline, timeline[1:]):
                    self.assertGreaterEqual(
                        curr["start"],
                        prev["end"],
                        f"[{lang}] Cue overlap detected: {prev} vs {curr}",
                    )

                # Every round's winner cue starts at or after decision_sec
                for idx, rnd in enumerate(rounds):
                    winner_entry = timeline[1 + idx * 2 + 1]
                    self.assertGreaterEqual(
                        winner_entry["start"],
                        rnd["decision_sec"],
                        f"[{lang}] Round {idx + 1} winner cue started before decision_sec",
                    )

                # Final CTA ends before duration_sec
                self.assertLessEqual(
                    timeline[-1]["end"],
                    duration_sec,
                    f"[{lang}] Final CTA clipped past duration_sec ({timeline[-1]['end']} > {duration_sec})",
                )

    def test_build_linemup_postprocess_cmd_audio_only_loudnorm_stream_copy(self):
        from scripts.render_linemup_short import build_linemup_postprocess_cmd

        cmd = build_linemup_postprocess_cmd("/tmp/in.mp4", "/tmp/out.mp4")
        joined = " ".join(cmd)
        self.assertIn("-c:v copy", joined)
        self.assertIn("-af loudnorm=I=-14:TP=-1.5:LRA=11", joined)
        self.assertIn("aac", cmd)
        self.assertNotIn("-vf", cmd)
        self.assertNotIn("libx264", joined)
        self.assertNotIn("ass=", joined)

    def test_build_linemup_postprocess_cmd_with_narration_uses_sidechain_ducking(self):
        from scripts.render_linemup_short import build_linemup_postprocess_cmd

        cmd = build_linemup_postprocess_cmd(
            "/tmp/in.mp4",
            "/tmp/out.mp4",
            narration_wav="/tmp/vo.wav",
            bed_volume=0.25,
            voice_volume=1.0,
        )
        self.assertIn("-filter_complex", cmd)
        fc = cmd[cmd.index("-filter_complex") + 1]
        self.assertIn("asplit=2", fc)
        self.assertIn("sidechaincompress", fc)
        self.assertIn("attack=25", fc)
        self.assertIn("release=180", fc)
        self.assertIn("amix=inputs=2:duration=first:dropout_transition=0:normalize=0", fc)
        self.assertIn("alimiter", fc)
        self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", fc)
        self.assertIn("-c:v", cmd)
        self.assertEqual(cmd[cmd.index("-c:v") + 1], "copy")
        self.assertIn("-shortest", cmd)

    def test_postprocess_linemup_video_replaces_atomically_and_cleans_temp_files(self):
        import scripts.render_linemup_short as rls

        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "linemup.mp4"
            out_file.write_bytes(b"original_remotion_mp4")
            captured_cmds = []

            def _fake_post_runner(cmd):
                captured_cmds.append(cmd)
                Path(cmd[-1]).write_bytes(b"postprocessed_mp4_loudnorm")
                return 0

            ok = rls.postprocess_linemup_video(
                out_file,
                postprocess_runner=_fake_post_runner,
            )

            self.assertTrue(ok)
            self.assertEqual(out_file.read_bytes(), b"postprocessed_mp4_loudnorm")
            self.assertEqual(len(captured_cmds), 1)
            joined = " ".join(captured_cmds[0])
            self.assertIn("-c:v copy", joined)
            self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", joined)
            # Zero leaked temp/staged files in output directory
            self.assertEqual([p.name for p in Path(tmpdir).iterdir()], ["linemup.mp4"])


if __name__ == "__main__":
    unittest.main()
