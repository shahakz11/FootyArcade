#!/usr/bin/env python3
"""
tests/test_render_linemup_short.py
==================================
Hermetic unit and integration test suite for Milestone 4:
CLI Video Render Pipeline (scripts/render_linemup_short.py).
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKSPACE_ROOT))

from scripts.render_linemup_short import (
    REQUIRED_AUDIO_ASSETS,
    REQUIRED_AVATAR_ASSETS,
    build_remotion_command,
    create_argument_parser,
    get_default_gl_renderer,
    get_or_extract_payload,
    render_linemup_short,
    resolve_day_from_match_id,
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


class TestRenderExecutionAndErrorHandling(unittest.TestCase):
    """Verifies render execution, mock runner injection, and robust error recovery."""

    def test_render_success_with_runner(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"

            def mock_runner(cmd, cwd, env, timeout):
                self.assertIn("LineMUpMatch", cmd)
                self.assertEqual(env.get("CI"), "true")
                # Simulate successful MP4 generation
                out_file.write_bytes(b"dummy_mp4_bytes" * 500)
                return 0, "Render completed 100%", "", 4.2

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
            )
            self.assertEqual(code, 0)
            self.assertTrue(out_file.exists())
            self.assertGreater(out_file.stat().st_size, 0)

    def test_render_remotion_failure(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "output.mp4"

            def mock_runner(cmd, cwd, env, timeout):
                return 1, "Failed bundling", "Remotion crash details", 1.0

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
            )
            self.assertEqual(code, 1)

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

            code = render_linemup_short(
                day=1,
                output=str(out_file),
                overwrite=True,
                render_runner=mock_runner,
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
            )
            self.assertEqual(code, 1)


class TestLineMUpPostprocessPass(unittest.TestCase):
    """Verifies bilingual narration cues, FFmpeg post-pass args, atomic replace, and cleanup."""

    def test_build_linemup_narration_cues_bilingual(self):
        from scripts.render_linemup_short import build_linemup_narration_cues

        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        payload = json.loads(real_day_1.read_text(encoding="utf-8"))

        en_cues = build_linemup_narration_cues(payload, lang="en")
        es_cues = build_linemup_narration_cues(payload, lang="es")

        # 1 intro + 8 rounds + 1 CTA = 10 cues
        self.assertEqual(len(en_cues), 10)
        self.assertEqual(len(es_cues), 10)
        self.assertIn("combined XI", en_cues[0][0])
        self.assertIn("once", es_cues[0][0].lower())
        self.assertIn("Iker Casillas", en_cues[1][0])
        self.assertIn("Thibaut Courtois", en_cues[1][0])
        self.assertIn("comments", en_cues[-1][0].lower())
        self.assertIn("comentarios", es_cues[-1][0].lower())

    def test_build_linemup_postprocess_cmd_includes_amix_ass_and_loudnorm(self):
        from scripts.render_linemup_short import build_linemup_postprocess_cmd

        cmd_with_vo = build_linemup_postprocess_cmd(
            "/tmp/in.mp4",
            "/tmp/out.mp4",
            narration_wav="/tmp/vo.wav",
            ass_path="/tmp/caps.ass",
            fonts_dir="/tmp/fonts",
        )
        joined = " ".join(cmd_with_vo)
        self.assertIn("amix=inputs=2", joined)
        self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", joined)
        self.assertIn("ass='/tmp/caps.ass':fontsdir='/tmp/fonts'", joined)
        self.assertIn("aac", cmd_with_vo)

        cmd_offline = build_linemup_postprocess_cmd(
            "/tmp/in.mp4",
            "/tmp/out.mp4",
            narration_wav=None,
            ass_path=None,
        )
        self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", cmd_offline)
        self.assertIn("-af", cmd_offline)
        self.assertIn("copy", cmd_offline)

    def test_postprocess_linemup_video_replaces_atomically_and_cleans_temp_files(self):
        from contextlib import contextmanager
        from unittest.mock import patch
        import scripts.render_linemup_short as rls

        real_day_1 = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        payload = json.loads(real_day_1.read_text(encoding="utf-8"))

        with tempfile.TemporaryDirectory() as tmpdir:
            out_file = Path(tmpdir) / "linemup.mp4"
            out_file.write_bytes(b"original_remotion_mp4")
            captured_cmds = []

            @contextmanager
            def _fake_prepare(cues, duration, **kwargs):
                with tempfile.TemporaryDirectory() as td:
                    wav = Path(td) / "vo.wav"
                    wav.write_bytes(b"RIFFvo")
                    yield str(wav), [{"start": 0.2, "end": 2.0, "text": cues[0][0]}]

            def _fake_post_runner(cmd):
                captured_cmds.append(cmd)
                Path(cmd[-1]).write_bytes(b"postprocessed_mp4_with_vo_and_captions")
                return 0

            with patch.object(
                rls, "prepare_narrated_audio_and_captions", side_effect=_fake_prepare
            ):
                ok = rls.postprocess_linemup_video(
                    out_file,
                    payload,
                    lang="en",
                    postprocess_runner=_fake_post_runner,
                )

            self.assertTrue(ok)
            self.assertEqual(out_file.read_bytes(), b"postprocessed_mp4_with_vo_and_captions")
            self.assertEqual(len(captured_cmds), 1)
            self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", " ".join(captured_cmds[0]))
            # Zero leaked temp/staged files in output directory
            self.assertEqual([p.name for p in Path(tmpdir).iterdir()], ["linemup.mp4"])


if __name__ == "__main__":
    unittest.main()
