#!/usr/bin/env python3
"""
tests/test_render_helpers.py

Comprehensive unit test suite for scripts/render_helpers.py:
- get_ffmpeg_exe() and FFMPEG_EXE fallback behavior
- get_font() search order, bold/regular selection, base_dir override, and fallbacks
- draw_text_with_outline_and_shadow() default & custom stroke/shadow parameters
- center_crop_and_fill() aspect-ratio cropping, exact output dimensions, and lazy cv2 import
- get_n_minus_2_date() boundary cases and default reference date
- build_rawvideo_pipe_cmd() flag combinations
- Guardrails verifying zero duplicate local helper definitions in root render scripts
"""

import ast
import builtins
import datetime
import importlib
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts import render_helpers as rh


class TestFfmpegDiscovery(unittest.TestCase):
    def test_get_ffmpeg_exe_uses_imageio_ffmpeg_when_available(self):
        fake_mod = SimpleNamespace(get_ffmpeg_exe=lambda: "/custom/path/ffmpeg-bin")
        with patch.dict(sys.modules, {"imageio_ffmpeg": fake_mod}):
            self.assertEqual(rh.get_ffmpeg_exe(), "/custom/path/ffmpeg-bin")

    def test_get_ffmpeg_exe_falls_back_when_imageio_raises(self):
        def _boom():
            raise RuntimeError("missing binary")

        fake_mod = SimpleNamespace(get_ffmpeg_exe=_boom)
        with patch.dict(sys.modules, {"imageio_ffmpeg": fake_mod}):
            self.assertEqual(rh.get_ffmpeg_exe(), "ffmpeg")

    def test_get_ffmpeg_exe_falls_back_when_imageio_returns_empty(self):
        fake_mod = SimpleNamespace(get_ffmpeg_exe=lambda: "")
        with patch.dict(sys.modules, {"imageio_ffmpeg": fake_mod}):
            self.assertEqual(rh.get_ffmpeg_exe(), "ffmpeg")

    def test_get_ffmpeg_exe_falls_back_when_import_fails(self):
        real_import = builtins.__import__

        def _fake_import(name, *args, **kwargs):
            if name == "imageio_ffmpeg":
                raise ImportError("No module named 'imageio_ffmpeg'")
            return real_import(name, *args, **kwargs)

        with patch.dict(sys.modules, {"imageio_ffmpeg": None}):
            with patch("builtins.__import__", side_effect=_fake_import):
                self.assertEqual(rh.get_ffmpeg_exe(), "ffmpeg")

    def test_module_level_ffmpeg_exe_is_non_empty_string(self):
        self.assertIsInstance(rh.FFMPEG_EXE, str)
        self.assertTrue(len(rh.FFMPEG_EXE) > 0)


class TestGetFont(unittest.TestCase):
    def setUp(self):
        rh.get_font.cache_clear()

    def tearDown(self):
        rh.get_font.cache_clear()

    def test_get_font_prefers_base_dir_assets_fonts(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        with tempfile.TemporaryDirectory() as tmpdir:
            fonts_dir = os.path.join(tmpdir, "assets", "fonts")
            os.makedirs(fonts_dir)
            regular_path = os.path.join(fonts_dir, "Arial.ttf")
            bold_path = os.path.join(fonts_dir, "Arial-Bold.ttf")
            open(regular_path, "wb").close()
            open(bold_path, "wb").close()

            sentinel_regular = object()
            sentinel_bold = object()

            def _fake_truetype(path, size):
                if path == regular_path:
                    return sentinel_regular
                if path == bold_path:
                    return sentinel_bold
                raise OSError("unexpected path")

            with patch("PIL.ImageFont.truetype", side_effect=_fake_truetype) as mock_tt:
                self.assertIs(rh.get_font(24, bold=False, base_dir=tmpdir), sentinel_regular)
                mock_tt.assert_called_with(regular_path, 24)

                self.assertIs(rh.get_font(36, bold=True, base_dir=tmpdir), sentinel_bold)
                mock_tt.assert_called_with(bold_path, 36)

    def test_get_font_skips_unreadable_font_and_falls_back_to_dejavu_name(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        sentinel = object()

        def _fake_truetype(path, size):
            if path == "DejaVuSans-Bold.ttf":
                return sentinel
            raise OSError("corrupt font")

        with (
            patch("os.path.exists", return_value=True),
            patch("PIL.ImageFont.truetype", side_effect=_fake_truetype),
        ):
            self.assertIs(rh.get_font(32, bold=True), sentinel)

    def test_get_font_falls_back_to_load_default_when_all_fail(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        sentinel_default = object()
        with (
            patch("os.path.exists", return_value=False),
            patch("PIL.ImageFont.truetype", side_effect=OSError("missing")),
            patch("PIL.ImageFont.load_default", return_value=sentinel_default) as mock_default,
        ):
            result = rh.get_font(28, bold=False)
            self.assertIs(result, sentinel_default)
            mock_default.assert_called_once()

    def test_get_font_loads_real_font_from_repo(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        font_reg = rh.get_font(28, bold=False)
        font_bold = rh.get_font(28, bold=True)
        self.assertIsNotNone(font_reg)
        self.assertIsNotNone(font_bold)

    def test_get_font_lru_cache_hits(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        rh.get_font.cache_clear()
        f1 = rh.get_font(40, bold=True)
        info_after_first = rh.get_font.cache_info()
        f2 = rh.get_font(40, bold=True)
        info_after_second = rh.get_font.cache_info()

        self.assertIs(f1, f2)
        self.assertEqual(info_after_first.misses, 1)
        self.assertEqual(info_after_second.hits, 1)
        self.assertEqual(info_after_second.misses, 1)


class TestDrawTextWithOutlineAndShadow(unittest.TestCase):
    def test_default_shadow_offset_and_call_order(self):
        mock_draw = MagicMock()
        fake_font = object()

        rh.draw_text_with_outline_and_shadow(
            mock_draw,
            (540, 960),
            "WHO AM I?",
            fake_font,
        )

        self.assertEqual(mock_draw.text.call_count, 2)
        shadow_call, fg_call = mock_draw.text.call_args_list

        # Default stroke_width=5 -> shadow_offset = 5 + 4 = 9
        self.assertEqual(shadow_call.args, ((549, 969), "WHO AM I?"))
        self.assertEqual(
            shadow_call.kwargs,
            {"font": fake_font, "fill": (0, 0, 0, 160), "anchor": "mm"},
        )

        self.assertEqual(fg_call.args, ((540, 960), "WHO AM I?"))
        self.assertEqual(
            fg_call.kwargs,
            {
                "font": fake_font,
                "fill": (255, 255, 255, 255),
                "stroke_width": 5,
                "stroke_fill": (0, 0, 0, 240),
                "anchor": "mm",
            },
        )

    def test_explicit_shadow_offset_and_shadow_color(self):
        mock_draw = MagicMock()
        fake_font = object()

        rh.draw_text_with_outline_and_shadow(
            mock_draw,
            (100, 200),
            "TEST",
            fake_font,
            fill_color=(0, 240, 120),
            stroke_color=(0, 0, 0, 255),
            stroke_width=7,
            anchor="la",
            shadow_offset=10,
            shadow_color=(0, 0, 0, 150),
        )

        shadow_call, fg_call = mock_draw.text.call_args_list
        self.assertEqual(shadow_call.args, ((110, 210), "TEST"))
        self.assertEqual(
            shadow_call.kwargs,
            {"font": fake_font, "fill": (0, 0, 0, 150), "anchor": "la"},
        )
        self.assertEqual(fg_call.args, ((100, 200), "TEST"))
        self.assertEqual(
            fg_call.kwargs,
            {
                "font": fake_font,
                "fill": (0, 240, 120),
                "stroke_width": 7,
                "stroke_fill": (0, 0, 0, 255),
                "anchor": "la",
            },
        )


class TestCenterCropAndFill(unittest.TestCase):
    def test_module_import_does_not_require_cv2(self):
        real_import = builtins.__import__

        def _block_cv2(name, *args, **kwargs):
            if name == "cv2":
                raise ImportError("cv2 intentionally blocked")
            return real_import(name, *args, **kwargs)

        with patch.dict(sys.modules, {"cv2": None}):
            with patch("builtins.__import__", side_effect=_block_cv2):
                reloaded = importlib.reload(rh)
                self.assertEqual(
                    reloaded.get_n_minus_2_date(datetime.date(2026, 10, 10)),
                    datetime.date(2026, 10, 8),
                )

    def test_landscape_portrait_square_and_exact_frames(self):
        try:
            import cv2  # noqa: F401
            import numpy as np
        except ImportError:
            self.skipTest("OpenCV / NumPy not installed in this Python environment")

        # Landscape 1920x1080 -> 1080x1920
        landscape = np.zeros((1080, 1920, 3), dtype=np.uint8)
        landscape[:, 900:1020] = (0, 255, 0)  # centered vertical stripe
        out_land = rh.center_crop_and_fill(landscape, 1080, 1920)
        self.assertEqual(out_land.shape, (1920, 1080, 3))
        # Center pixel should preserve the centered green stripe
        self.assertGreater(int(out_land[960, 540, 1]), 200)

        # Portrait 720x1280 -> 1080x1920
        portrait = np.full((1280, 720, 3), 42, dtype=np.uint8)
        out_port = rh.center_crop_and_fill(portrait, 1080, 1920)
        self.assertEqual(out_port.shape, (1920, 1080, 3))

        # Square 500x500 -> 200x400
        square = np.full((500, 500, 3), 128, dtype=np.uint8)
        out_sq = rh.center_crop_and_fill(square, 200, 400)
        self.assertEqual(out_sq.shape, (400, 200, 3))

        # Exact size 320x240 -> 320x240
        exact = np.full((240, 320, 3), 77, dtype=np.uint8)
        out_exact = rh.center_crop_and_fill(exact, 320, 240)
        self.assertEqual(out_exact.shape, (240, 320, 3))

    def test_center_crop_occurs_before_resize(self):
        try:
            import cv2
            import numpy as np
        except ImportError:
            self.skipTest("OpenCV / NumPy not installed in this Python environment")

        # 1920x1080 landscape -> 1080x1920 portrait should crop to ~608x1080 BEFORE cv2.resize
        landscape = np.zeros((1080, 1920, 3), dtype=np.uint8)
        seen_inputs = []
        real_resize = cv2.resize

        def _spy_resize(src, dsize, *args, **kwargs):
            seen_inputs.append((src.shape[1], src.shape[0], dsize))
            return real_resize(src, dsize, *args, **kwargs)

        with patch("cv2.resize", side_effect=_spy_resize):
            out = rh.center_crop_and_fill(landscape, 1080, 1920)

        self.assertEqual(out.shape, (1920, 1080, 3))
        self.assertEqual(len(seen_inputs), 1)
        src_w, src_h, dsize = seen_inputs[0]
        self.assertEqual(src_h, 1080)
        self.assertEqual(src_w, 608)
        self.assertEqual(dsize, (1080, 1920))

    def test_center_crop_and_fill_pil_preserves_aspect_ratio(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        # 16:9 image with red left/right margins and green center strip
        img = Image.new("RGB", (1600, 900), (255, 0, 0))
        for x in range(700, 900):
            for y in range(900):
                img.putpixel((x, y), (0, 255, 0))
        fitted = rh.center_crop_and_fill_pil(img, 1080, 1920)
        self.assertEqual(fitted.size, (1080, 1920))
        # Center pixel must remain green; far edges of the 16:9 source must be cropped away
        center_px = fitted.getpixel((540, 960))
        self.assertGreater(center_px[1], 200)
        self.assertLess(center_px[0], 50)


class TestGetNMinus2Date(unittest.TestCase):
    def test_standard_date(self):
        self.assertEqual(
            rh.get_n_minus_2_date(datetime.date(2026, 10, 18)),
            datetime.date(2026, 10, 16),
        )

    def test_month_and_year_boundaries(self):
        self.assertEqual(
            rh.get_n_minus_2_date(datetime.date(2026, 10, 1)),
            datetime.date(2026, 9, 29),
        )
        self.assertEqual(
            rh.get_n_minus_2_date(datetime.date(2026, 1, 1)),
            datetime.date(2025, 12, 30),
        )

    def test_leap_year_boundary(self):
        self.assertEqual(
            rh.get_n_minus_2_date(datetime.date(2024, 3, 1)),
            datetime.date(2024, 2, 28),
        )

    def test_default_uses_today_minus_two(self):
        from scripts.social_uploader_utils import get_operational_date

        expected = get_operational_date() - datetime.timedelta(days=2)
        self.assertEqual(rh.get_n_minus_2_date(), expected)


class TestFfmpegCommandBuilders(unittest.TestCase):
    def test_render_ugc_short_uses_build_audio_track_with_loop_audio_false(self):
        ugc_path = os.path.join(BASE_DIR, "render_ugc_short.py")
        with open(ugc_path, encoding="utf-8") as f:
            source = f.read()
        tree = ast.parse(source, filename="render_ugc_short.py")

        pipeline_calls = [
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "run_rawvideo_audio_render_pipeline"
        ]
        self.assertGreaterEqual(
            len(pipeline_calls),
            1,
            "render_ugc_short.py must call run_rawvideo_audio_render_pipeline()",
        )
        for call in pipeline_calls:
            audio_kw = next((kw for kw in call.keywords if kw.arg == "audio_builder"), None)
            self.assertIsNotNone(
                audio_kw,
                "render_ugc_short.py must pass audio_builder=build_audio_track to preserve monkeypatch seams",
            )
            self.assertTrue(
                isinstance(audio_kw.value, ast.Name) and audio_kw.value.id == "build_audio_track",
                "render_ugc_short.py must bind audio_builder=build_audio_track",
            )
            pipe_kw = next((kw for kw in call.keywords if kw.arg == "pipe_cmd_builder"), None)
            self.assertIsNotNone(
                pipe_kw,
                "render_ugc_short.py must pass pipe_cmd_builder=build_rawvideo_pipe_cmd",
            )
            self.assertTrue(
                isinstance(pipe_kw.value, ast.Name)
                and pipe_kw.value.id == "build_rawvideo_pipe_cmd",
                "render_ugc_short.py must bind pipe_cmd_builder=build_rawvideo_pipe_cmd",
            )

        helpers_path = os.path.join(BASE_DIR, "scripts", "render_helpers.py")
        with open(helpers_path, encoding="utf-8") as f:
            helpers_source = f.read()
        helpers_tree = ast.parse(helpers_source, filename="scripts/render_helpers.py")
        pipeline_fn = next(
            (
                node
                for node in ast.walk(helpers_tree)
                if isinstance(node, ast.FunctionDef)
                and node.name == "run_rawvideo_audio_render_pipeline"
            ),
            None,
        )
        self.assertIsNotNone(
            pipeline_fn,
            "scripts/render_helpers.py must define run_rawvideo_audio_render_pipeline()",
        )
        pipe_cmd_calls = [
            node
            for node in ast.walk(pipeline_fn)
            if isinstance(node, ast.Call) and any(kw.arg == "audio_input" for kw in node.keywords)
        ]
        self.assertGreaterEqual(
            len(pipe_cmd_calls),
            1,
            "run_rawvideo_audio_render_pipeline() must invoke the pipe command builder",
        )
        for call in pipe_cmd_calls:
            loop_kw = next((kw for kw in call.keywords if kw.arg == "loop_audio"), None)
            self.assertIsNotNone(
                loop_kw,
                "run_rawvideo_audio_render_pipeline() must explicitly pass loop_audio=False",
            )
            self.assertTrue(
                isinstance(loop_kw.value, ast.Constant) and loop_kw.value.value is False,
                "run_rawvideo_audio_render_pipeline() must pass loop_audio=False",
            )
            fs_kw = next((kw for kw in call.keywords if kw.arg == "faststart"), None)
            self.assertIsNotNone(
                fs_kw,
                "run_rawvideo_audio_render_pipeline() must explicitly pass faststart=True",
            )
            self.assertTrue(
                isinstance(fs_kw.value, ast.Constant) and fs_kw.value.value is True,
                "run_rawvideo_audio_render_pipeline() must pass faststart=True",
            )

    def test_build_rawvideo_pipe_cmd_with_audio(self):
        cmd = rh.build_rawvideo_pipe_cmd(
            "flight.mp4",
            width=1080,
            height=1920,
            fps=30,
            audio_input="career_audio.wav",
            faststart=False,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(
            cmd,
            [
                "/usr/bin/ffmpeg",
                "-y",
                "-f",
                "rawvideo",
                "-vcodec",
                "rawvideo",
                "-s",
                "1080x1920",
                "-pix_fmt",
                "rgb24",
                "-r",
                "30",
                "-i",
                "-",
                "-i",
                "career_audio.wav",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-af",
                "loudnorm=I=-14:TP=-1.5:LRA=11",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "flight.mp4",
            ],
        )

    def test_build_rawvideo_pipe_cmd_loudnorm_opt_out(self):
        cmd = rh.build_rawvideo_pipe_cmd(
            "flight.mp4",
            audio_input="career_audio.wav",
            loudnorm=False,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertNotIn("-af", cmd)
        self.assertNotIn(rh.DEFAULT_LOUDNORM_FILTER, cmd)
        self.assertIn("-c:a", cmd)

    def test_build_rawvideo_pipe_cmd_afade_only_when_requested(self):
        # Default omits afade
        cmd_default = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input="audio.wav",
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(cmd_default[cmd_default.index("-af") + 1], rh.DEFAULT_LOUDNORM_FILTER)

        # Both fade_out_sec and audio_duration_sec positive -> prepend afade before loudnorm
        cmd_fade = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input="audio.wav",
            fade_out_sec=1.5,
            audio_duration_sec=10.0,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(
            cmd_fade[cmd_fade.index("-af") + 1],
            f"afade=t=out:st=8.500:d=1.500,{rh.DEFAULT_LOUDNORM_FILTER}",
        )

        # Short clip clamps fade_out_sec to audio_duration_sec
        cmd_clamped = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input="audio.wav",
            fade_out_sec=1.5,
            audio_duration_sec=1.0,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(
            cmd_clamped[cmd_clamped.index("-af") + 1],
            f"afade=t=out:st=0.000:d=1.000,{rh.DEFAULT_LOUDNORM_FILTER}",
        )

        # loudnorm=False with positive fade emits only afade
        cmd_fade_only = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input="audio.wav",
            loudnorm=False,
            fade_out_sec=1.5,
            audio_duration_sec=10.0,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(
            cmd_fade_only[cmd_fade_only.index("-af") + 1], "afade=t=out:st=8.500:d=1.500"
        )

        # fade_out_sec <= 0 skips afade
        cmd_zero = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input="audio.wav",
            fade_out_sec=0.0,
            audio_duration_sec=10.0,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(cmd_zero[cmd_zero.index("-af") + 1], rh.DEFAULT_LOUDNORM_FILTER)

        # No audio_input skips -af completely even when fade params are given
        cmd_no_audio = rh.build_rawvideo_pipe_cmd(
            "out.mp4",
            audio_input=None,
            fade_out_sec=1.5,
            audio_duration_sec=10.0,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertNotIn("-af", cmd_no_audio)

    def test_build_rawvideo_pipe_cmd_defaults_to_faststart_true(self):
        cmd = rh.build_rawvideo_pipe_cmd(
            "default_faststart.mp4",
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertIn("-movflags", cmd)
        self.assertEqual(cmd[cmd.index("-movflags") + 1], "+faststart")

    def test_build_rawvideo_pipe_cmd_without_audio_with_faststart(self):
        cmd = rh.build_rawvideo_pipe_cmd(
            "silent.mp4",
            width=720,
            height=1280,
            fps=24,
            audio_input=None,
            faststart=True,
            ffmpeg_exe="ffmpeg",
        )
        self.assertIn("-movflags", cmd)
        self.assertNotIn("-af", cmd)
        self.assertNotIn("-c:a", cmd)
        self.assertNotIn("-shortest", cmd)
        self.assertEqual(cmd[cmd.index("-s") + 1], "720x1280")
        self.assertEqual(cmd[cmd.index("-r") + 1], "24")


class TestPillowCaptionHelpers(unittest.TestCase):
    def test_wrap_caption_text_respects_max_width(self):
        try:
            from PIL import ImageFont  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        font = rh.get_font(40, bold=True)
        text = "Can you guess Real Madrid's all-time record transfer before the clock runs out?"
        lines = rh.wrap_caption_text(text, font, max_width=860, max_lines=3, stroke_width=4)
        self.assertGreaterEqual(len(lines), 2)
        self.assertLessEqual(len(lines), 3)
        for line in lines:
            w, _ = rh._measure_text_bbox(font, line, stroke_width=4)
            self.assertLessEqual(w, 860)

    def test_burned_in_subtitle_and_caption_overlay_helpers_removed(self):
        for removed_name in (
            "DEFAULT_CAPTION_SAFE_X",
            "DEFAULT_CAPTION_SAFE_Y",
            "get_active_caption_text",
            "render_caption_overlay",
            "draw_caption_overlay",
            "composite_caption_on_bgr_frame",
            "_format_ass_timestamp",
            "_escape_ass_text",
            "build_ass_subtitles_from_schedule",
        ):
            self.assertFalse(
                hasattr(rh, removed_name),
                f"scripts.render_helpers must not expose removed subtitle helper {removed_name}",
            )


class TestOpenRawvideoFfmpegPipe(unittest.TestCase):
    def _make_mock_proc(
        self,
        *,
        returncode: int = 0,
        stderr_bytes: bytes = b"",
        stdin_closed: bool = False,
        has_stdin: bool = True,
        has_stderr: bool = True,
    ):
        mock_proc = MagicMock()
        mock_proc.returncode = returncode
        if has_stdin:
            mock_proc.stdin = MagicMock()
            mock_proc.stdin.closed = stdin_closed
        else:
            mock_proc.stdin = None
        if has_stderr:
            mock_proc.stderr = MagicMock()
            mock_proc.stderr.read.return_value = stderr_bytes
        else:
            mock_proc.stderr = None
        return mock_proc

    def test_normal_encoding_teardown_and_popen_args(self):
        mock_proc = self._make_mock_proc(returncode=0, stderr_bytes=b"ok")
        cmd = ["ffmpeg", "-f", "rawvideo", "-i", "-", "out.mp4"]

        with patch("subprocess.Popen", return_value=mock_proc) as mock_popen:
            with rh.open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
                self.assertIs(pipe_stdin, mock_proc.stdin)
                pipe_stdin.write(b"frame0")
                pipe_stdin.write(b"frame1")

        import subprocess

        mock_popen.assert_called_once_with(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        self.assertEqual(mock_proc.stdin.write.call_count, 2)
        mock_proc.stdin.close.assert_called_once()
        mock_proc.stderr.read.assert_called_once()
        mock_proc.stderr.close.assert_called_once()
        mock_proc.wait.assert_called_once()

    def test_nonzero_exit_raises_runtime_error_with_decoded_stderr(self):
        mock_proc = self._make_mock_proc(
            returncode=1,
            stderr_bytes=b"encoder error: \xff\xfe invalid codec",
        )
        with patch("subprocess.Popen", return_value=mock_proc):
            with self.assertRaises(RuntimeError) as ctx:
                with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]) as pipe_stdin:
                    pipe_stdin.write(b"frame")

        self.assertEqual(
            str(ctx.exception),
            "FFmpeg encoding failed: encoder error:  invalid codec",
        )
        mock_proc.stdin.close.assert_called_once()
        mock_proc.stderr.read.assert_called_once()
        mock_proc.stderr.close.assert_called_once()
        mock_proc.wait.assert_called_once()

    def test_broken_pipe_with_nonzero_exit_runs_teardown_and_raises_runtime_error(self):
        mock_proc = self._make_mock_proc(
            returncode=2,
            stderr_bytes=b"pipe broken by ffmpeg",
        )
        mock_proc.stdin.write.side_effect = [None, BrokenPipeError("broken pipe")]
        frames_attempted = 0

        with patch("subprocess.Popen", return_value=mock_proc):
            with self.assertRaises(RuntimeError) as ctx:
                with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]) as pipe_stdin:
                    for _ in range(5):
                        frames_attempted += 1
                        pipe_stdin.write(b"frame")

        self.assertEqual(frames_attempted, 2)
        self.assertIn("FFmpeg encoding failed: pipe broken by ffmpeg", str(ctx.exception))
        mock_proc.stdin.close.assert_called_once()
        mock_proc.stderr.read.assert_called_once()
        mock_proc.stderr.close.assert_called_once()
        mock_proc.wait.assert_called_once()

    def test_broken_pipe_with_zero_exit_succeeds_after_teardown(self):
        mock_proc = self._make_mock_proc(returncode=0, stderr_bytes=b"")
        mock_proc.stdin.write.side_effect = BrokenPipeError("shortest ended early")

        with patch("subprocess.Popen", return_value=mock_proc):
            with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]) as pipe_stdin:
                pipe_stdin.write(b"frame")

        mock_proc.stdin.close.assert_called_once()
        mock_proc.stderr.read.assert_called_once()
        mock_proc.stderr.close.assert_called_once()
        mock_proc.wait.assert_called_once()

    def test_mid_render_exception_propagates_unmasked_after_full_teardown(self):
        mock_proc = self._make_mock_proc(
            returncode=1,
            stderr_bytes=b"ffmpeg also exited nonzero",
        )

        with patch("subprocess.Popen", return_value=mock_proc):
            with self.assertRaises(OSError) as ctx:
                with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]):
                    raise OSError("Failed to read frame 3")

        self.assertEqual(str(ctx.exception), "Failed to read frame 3")
        mock_proc.stdin.close.assert_called_once()
        mock_proc.stderr.read.assert_called_once()
        mock_proc.stderr.close.assert_called_once()
        mock_proc.wait.assert_called_once()

    def test_stdin_already_closed_and_missing_stderr_guards(self):
        mock_proc = self._make_mock_proc(
            returncode=0,
            stdin_closed=True,
            has_stderr=False,
        )

        with patch("subprocess.Popen", return_value=mock_proc):
            with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]):
                pass

        mock_proc.stdin.close.assert_not_called()
        mock_proc.wait.assert_called_once()

    def test_missing_stdin_and_missing_stderr_with_nonzero_exit(self):
        mock_proc = self._make_mock_proc(
            returncode=1,
            has_stdin=False,
            has_stderr=False,
        )

        with patch("subprocess.Popen", return_value=mock_proc):
            with self.assertRaises(RuntimeError) as ctx:
                with rh.open_rawvideo_ffmpeg_pipe(["ffmpeg", "out.mp4"]) as pipe_stdin:
                    self.assertIsNone(pipe_stdin)

        self.assertEqual(str(ctx.exception), "FFmpeg encoding failed: ")
        mock_proc.wait.assert_called_once()


class TestNoDuplicateDefinitionsInRenderScripts(unittest.TestCase):
    FORBIDDEN_LOCAL_DEFS = {
        "get_font",
        "draw_text_with_outline_and_shadow",
        "center_crop_and_fill",
        "get_n_minus_2_date",
        "get_ffmpeg_exe",
    }

    ROOT_RENDER_SCRIPTS = [
        "render_arcade_short.py",
        "render_career_flight_short.py",
        "render_played_with_short.py",
        "render_teammates_short.py",
        "render_ugc_short.py",
    ]

    def test_zero_local_helper_definitions_remain(self):
        for rel_path in self.ROOT_RENDER_SCRIPTS:
            full_path = os.path.join(BASE_DIR, rel_path)
            with open(full_path, encoding="utf-8") as f:
                tree = ast.parse(f.read(), filename=rel_path)

            defined_funcs = {
                node.name
                for node in tree.body
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            }
            overlap = defined_funcs & self.FORBIDDEN_LOCAL_DEFS
            self.assertEqual(
                overlap,
                set(),
                f"{rel_path} still defines duplicated helper(s): {sorted(overlap)}",
            )

            # Verify no local imageio_ffmpeg discovery assignment remains
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    imported = {alias.name for alias in node.names}
                    self.assertNotIn(
                        "imageio_ffmpeg",
                        imported,
                        f"{rel_path} should import FFMPEG_EXE from scripts.render_helpers",
                    )


class TestSharedCaptionAndUgcBedAudioHelpers(unittest.TestCase):
    def test_render_ugc_video_loop_audio_guard(self):
        from contextlib import contextmanager
        from unittest.mock import MagicMock
        import numpy as np
        import render_ugc_short as rugc

        ugc_data = {
            "mode": "player_chain",
            "entity_1": "Real Madrid",
            "entity_2": "Chelsea",
            "is_country": False,
            "seed_player": "Eden Hazard",
        }

        with tempfile.TemporaryDirectory() as td:
            bg_file = os.path.join(td, "bg.mp4")
            bed_file = os.path.join(td, "bed.wav")
            for p in (bg_file, bed_file):
                with open(p, "wb") as fh:
                    fh.write(b"data")

            fake_cap = MagicMock()
            fake_cap.isOpened.return_value = True
            fake_cap.read.return_value = (True, np.zeros((100, 100, 3), dtype=np.uint8))

            captured_loop_flags = []
            captured_audio_inputs = []
            captured_writes = []
            captured_build_audio_calls = []

            @contextmanager
            def _fake_pipe(cmd):
                pipe_mock = MagicMock()
                yield pipe_mock
                captured_writes.append(pipe_mock.write.call_count)

            def _capture_build_cmd(*args, **kwargs):
                captured_loop_flags.append(kwargs.get("loop_audio"))
                captured_audio_inputs.append(kwargs.get("audio_input"))
                return ["ffmpeg", "out.mp4"]

            def _capture_build_audio(events, total_dur, out_wav, **kwargs):
                captured_build_audio_calls.append((events, total_dur, out_wav, kwargs))
                with open(out_wav, "wb") as fh:
                    fh.write(b"RIFFmaster")
                return out_wav

            # 1) With bed audio -> calls build_audio_track with bed_file and loop_audio=False
            with (
                patch.object(rugc.cv2, "VideoCapture", return_value=fake_cap),
                patch.object(rugc, "build_audio_track", side_effect=_capture_build_audio),
                patch.object(rugc, "build_rawvideo_pipe_cmd", side_effect=_capture_build_cmd),
                patch.object(rugc, "open_rawvideo_ffmpeg_pipe", side_effect=_fake_pipe),
            ):
                rugc.render_ugc_video(
                    ugc_data,
                    os.path.join(td, "ugc_bed.mp4"),
                    bg_video_path=bg_file,
                    audio_path=bed_file,
                    duration=7.0,
                    fps=10,
                    lang="en",
                )

            self.assertEqual(captured_loop_flags, [False])
            self.assertEqual(captured_writes, [70])
            self.assertEqual(len(captured_build_audio_calls), 1)
            events_1, dur_1, master_1, kw_1 = captured_build_audio_calls[0]
            self.assertEqual(dur_1, 7.0)
            self.assertEqual(kw_1.get("music_bed_path"), bed_file)
            self.assertEqual(captured_audio_inputs, [master_1])
            cue_names = [ev[0] for ev in events_1]
            self.assertIn("whoosh", cue_names)
            self.assertIn("sub_drop", cue_names)
            self.assertIn("tick_3", cue_names)
            self.assertIn("tick_2", cue_names)
            self.assertIn("tick_1", cue_names)

            # 2) Without bed audio -> calls build_audio_track with music_bed_path=None and loop_audio=False
            captured_loop_flags.clear()
            captured_audio_inputs.clear()
            captured_writes.clear()
            captured_build_audio_calls.clear()

            with (
                patch.object(rugc.cv2, "VideoCapture", return_value=fake_cap),
                patch.object(rugc, "select_audio_track", return_value=None),
                patch.object(rugc, "build_audio_track", side_effect=_capture_build_audio),
                patch.object(rugc, "build_rawvideo_pipe_cmd", side_effect=_capture_build_cmd),
                patch.object(rugc, "open_rawvideo_ffmpeg_pipe", side_effect=_fake_pipe),
            ):
                rugc.render_ugc_video(
                    ugc_data,
                    os.path.join(td, "ugc_no_audio.mp4"),
                    bg_video_path=bg_file,
                    audio_path=None,
                    duration=7.0,
                    fps=10,
                    lang="en",
                )

            self.assertEqual(captured_loop_flags, [False])
            self.assertEqual(captured_writes, [70])
            self.assertEqual(len(captured_build_audio_calls), 1)
            _, _, master_2, kw_2 = captured_build_audio_calls[0]
            self.assertIsNone(kw_2.get("music_bed_path"))
            self.assertEqual(captured_audio_inputs, [master_2])


class TestFitTextToBox(unittest.TestCase):
    def test_short_text_stays_at_max_size_single_line(self):
        from scripts.brand_tokens import SAFE_LEFT, SAFE_RIGHT

        cx = (SAFE_LEFT + SAFE_RIGHT) // 2
        res = rh.fit_text_to_box(
            "Real Madrid & Chelsea",
            848,
            max_size=62,
            min_size=26,
            max_lines=2,
            role="headline",
            stroke_width=6,
            shadow_offset=10,
            center_x=cx,
            center_y=835,
        )
        self.assertEqual(res["font_size"], 62)
        self.assertEqual(len(res["lines"]), 1)
        self.assertTrue(res["in_safe_zone"])
        self.assertNotIn("…", "".join(res["lines"]))

    def test_long_club_pair_wraps_and_scales_without_ellipsis(self):
        from scripts.brand_tokens import SAFE_LEFT, SAFE_RIGHT

        cx = (SAFE_LEFT + SAFE_RIGHT) // 2
        res = rh.fit_text_to_box(
            "Manchester United & Wolverhampton Wanderers",
            848,
            max_size=62,
            min_size=26,
            max_lines=2,
            role="headline",
            stroke_width=6,
            shadow_offset=10,
            center_x=cx,
            center_y=835,
        )
        self.assertLessEqual(len(res["lines"]), 2)
        self.assertTrue(res["in_safe_zone"])
        self.assertIsNotNone(res["bbox"])
        x0, _y0, x1, _y1 = res["bbox"]
        self.assertGreaterEqual(x0, SAFE_LEFT)
        self.assertLessEqual(x1, SAFE_RIGHT)
        self.assertNotIn("…", " ".join(res["lines"]))
        self.assertIn("Wolverhampton", " ".join(res["lines"]))

    def test_fallback_truncates_only_when_exceeding_max_lines_at_min_size(self):
        very_long = " ".join(["BorussiaMönchengladbachSuperLongClubName"] * 8)
        res = rh.fit_text_to_box(
            very_long,
            400,
            max_size=48,
            min_size=32,
            max_lines=2,
            role="headline",
        )
        self.assertEqual(res["font_size"], 32)
        self.assertEqual(len(res["lines"]), 2)
        self.assertTrue(res["lines"][-1].endswith("…"))

    def test_draw_fitted_text_renders_inside_safe_zone(self):
        import numpy as np
        from PIL import Image, ImageDraw
        from scripts.brand_tokens import SAFE_LEFT, SAFE_RIGHT

        img = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        cx = (SAFE_LEFT + SAFE_RIGHT) // 2
        fitted = rh.fit_text_to_box(
            "Manchester United & Wolverhampton Wanderers",
            (SAFE_RIGHT - SAFE_LEFT) - 24,
            max_size=62,
            min_size=26,
            max_lines=2,
            role="headline",
            stroke_width=6,
            shadow_offset=10,
            center_x=cx,
            center_y=835,
        )
        rh.draw_fitted_text(draw, fitted, (cx, 835), stroke_width=6)
        alpha = np.asarray(img)[:, :, 3]
        _ys, xs = np.where(alpha > 20)
        self.assertGreater(len(xs), 0)
        self.assertGreaterEqual(int(xs.min()), SAFE_LEFT)
        self.assertLessEqual(int(xs.max()), SAFE_RIGHT)


class TestCuratedMusicBedIntegration(unittest.TestCase):
    def test_build_audio_track_loads_curated_wav_loops_trims_and_preserves_44k(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        curated_wav = os.path.join(BASE_DIR, "assets", "audio", "track_pulse_phonk.wav")
        self.assertTrue(os.path.exists(curated_wav))

        with tempfile.TemporaryDirectory() as tmpdir:
            # 1) Longer duration (10.0s) requires looping the 7.5s curated bed
            looped_out = os.path.join(tmpdir, "looped.wav")
            audio_sfx.build_audio_track(
                [("whoosh", 0.5)],
                10.0,
                looped_out,
                music_bed_path=curated_wav,
            )
            sr_loop, data_loop = wavfile.read(looped_out)
            self.assertEqual(sr_loop, audio_sfx.SAMPLE_RATE)
            self.assertEqual(data_loop.ndim, 1)
            self.assertEqual(len(data_loop), int(audio_sfx.SAMPLE_RATE * 10.5))
            # Tail beyond 7.5s must still contain looped audio energy
            tail_rms = float(
                np.sqrt(
                    np.mean((data_loop[int(8.0 * sr_loop) :].astype(np.float32) / 32768.0) ** 2)
                )
            )
            self.assertGreater(tail_rms, 0.005)

            # 2) Shorter duration (2.0s) trims cleanly and differs from procedural fallback
            trimmed_out = os.path.join(tmpdir, "trimmed.wav")
            proc_out = os.path.join(tmpdir, "proc.wav")
            audio_sfx.build_audio_track([], 2.0, trimmed_out, music_bed_path=curated_wav)
            audio_sfx.build_audio_track([], 2.0, proc_out, music_bed_path=None)
            sr_trim, data_trim = wavfile.read(trimmed_out)
            _, data_proc = wavfile.read(proc_out)
            self.assertEqual(sr_trim, audio_sfx.SAMPLE_RATE)
            self.assertEqual(len(data_trim), len(data_proc))
            self.assertFalse(np.array_equal(data_trim, data_proc))

    def test_build_audio_track_resamples_and_downmixes_stereo_bed(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            stereo_22k = os.path.join(tmpdir, "stereo_22k.wav")
            sr_in = 22050
            t = np.linspace(0.0, 1.0, sr_in, endpoint=False, dtype=np.float32)
            left = 0.5 * np.sin(2.0 * np.pi * 440.0 * t)
            right = 0.5 * np.sin(2.0 * np.pi * 660.0 * t)
            stereo = np.stack([left, right], axis=1)
            wavfile.write(stereo_22k, sr_in, (stereo * 32767).astype(np.int16))

            out_wav = os.path.join(tmpdir, "out.wav")
            audio_sfx.build_audio_track([], 2.0, out_wav, music_bed_path=stereo_22k)
            sr_out, data_out = wavfile.read(out_wav)
            self.assertEqual(sr_out, audio_sfx.SAMPLE_RATE)
            self.assertEqual(data_out.ndim, 1)
            self.assertEqual(len(data_out), int(audio_sfx.SAMPLE_RATE * 2.5))
            rms = float(np.sqrt(np.mean((data_out.astype(np.float32) / 32768.0) ** 2)))
            self.assertGreater(rms, 0.02)

    def test_build_audio_track_falls_back_when_bed_missing_or_corrupt(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            base_out = os.path.join(tmpdir, "base.wav")
            missing_out = os.path.join(tmpdir, "missing.wav")
            corrupt_bed = os.path.join(tmpdir, "corrupt.wav")
            corrupt_out = os.path.join(tmpdir, "corrupt_out.wav")

            with open(corrupt_bed, "wb") as fh:
                fh.write(b"NOT_A_WAV_FILE" * 100)

            with patch.object(
                audio_sfx,
                "generate_background_rhythm_bed",
                wraps=audio_sfx.generate_background_rhythm_bed,
            ) as spy_rhythm:
                audio_sfx.build_audio_track(
                    [], 1.5, base_out, music_bed_path=None, rng=np.random.default_rng(42)
                )
                audio_sfx.build_audio_track(
                    [],
                    1.5,
                    missing_out,
                    music_bed_path=os.path.join(tmpdir, "does_not_exist.wav"),
                    rng=np.random.default_rng(42),
                )
                audio_sfx.build_audio_track(
                    [],
                    1.5,
                    corrupt_out,
                    music_bed_path=corrupt_bed,
                    rng=np.random.default_rng(42),
                )
                self.assertEqual(spy_rhythm.call_count, 3)

            _, d_base = wavfile.read(base_out)
            _, d_missing = wavfile.read(missing_out)
            _, d_corrupt = wavfile.read(corrupt_out)
            self.assertTrue(np.array_equal(d_base, d_missing))
            self.assertTrue(np.array_equal(d_base, d_corrupt))

    def test_synthesize_career_audio_uses_curated_bed_and_falls_back(self):
        import numpy as np
        from scipy.io import wavfile
        import render_career_flight_short as rcfs

        curated_wav = os.path.join(BASE_DIR, "assets", "audio", "stadium_hype_anthem.wav")
        timeline = {
            "total_duration": 3.0,
            "intro_frames": 30,
            "leg_duration": 1.0,
            "legs": [{"travel_method": "flight"}],
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            curated_out = os.path.join(tmpdir, "curated.wav")
            fallback_out = os.path.join(tmpdir, "fallback.wav")
            missing_out = os.path.join(tmpdir, "missing.wav")

            with patch.object(
                rcfs,
                "generate_background_rhythm_bed",
                wraps=rcfs.generate_background_rhythm_bed,
            ) as spy_rhythm:
                rcfs.synthesize_career_audio(
                    timeline,
                    curated_out,
                    music_bed_path=curated_wav,
                    rng=np.random.default_rng(42),
                )
                self.assertEqual(spy_rhythm.call_count, 0)

                rcfs.synthesize_career_audio(
                    timeline,
                    fallback_out,
                    music_bed_path=None,
                    rng=np.random.default_rng(42),
                )
                rcfs.synthesize_career_audio(
                    timeline,
                    missing_out,
                    music_bed_path=os.path.join(tmpdir, "nope.wav"),
                    rng=np.random.default_rng(42),
                )
                self.assertEqual(spy_rhythm.call_count, 2)

            sr_c, d_c = wavfile.read(curated_out)
            _, d_f = wavfile.read(fallback_out)
            _, d_m = wavfile.read(missing_out)
            self.assertEqual(sr_c, rcfs.SAMPLE_RATE)
            self.assertFalse(np.array_equal(d_c, d_f))
            self.assertTrue(np.array_equal(d_f, d_m))

    def test_build_audio_track_applies_linear_fade_out_and_zeros_padding(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            # Constant 1.0 tone WAV so fade ramp shape is exact
            tone_wav = os.path.join(tmpdir, "tone.wav")
            tone = np.full(audio_sfx.SAMPLE_RATE * 5, 16000, dtype=np.int16)
            wavfile.write(tone_wav, audio_sfx.SAMPLE_RATE, tone)

            # 1) Default 1.5s fade-out on 4.0s clip
            out_wav = os.path.join(tmpdir, "faded.wav")
            audio_sfx.build_audio_track([], 4.0, out_wav, music_bed_path=tone_wav)
            sr, data = wavfile.read(out_wav)
            content_end = int(round(4.0 * sr))
            self.assertEqual(data[content_end - 1], 0)
            self.assertTrue(np.all(data[content_end:] == 0))
            # Pre-fade (2.0s) > mid-fade (3.25s) > near-end (3.95s)
            pre_val = abs(int(data[int(2.0 * sr)]))
            mid_val = abs(int(data[int(3.25 * sr)]))
            end_val = abs(int(data[int(3.95 * sr)]))
            self.assertGreater(pre_val, mid_val)
            self.assertGreater(mid_val, end_val)
            self.assertAlmostEqual(mid_val / pre_val, 0.5, delta=0.02)

            # 2) Short clip (< 1.5s) clamps fade_out_sec to total_duration
            short_wav = os.path.join(tmpdir, "short.wav")
            audio_sfx.build_audio_track(
                [], 0.8, short_wav, music_bed_path=tone_wav, fade_out_sec=1.5
            )
            sr_s, data_s = wavfile.read(short_wav)
            short_end = int(round(0.8 * sr_s))
            self.assertEqual(data_s[short_end - 1], 0)
            self.assertTrue(np.all(data_s[short_end:] == 0))
            self.assertGreater(abs(int(data_s[0])), abs(int(data_s[short_end // 2])))

            # 3) fade_out_sec=0 disables fade-out
            nofade_wav = os.path.join(tmpdir, "nofade.wav")
            audio_sfx.build_audio_track(
                [], 2.0, nofade_wav, music_bed_path=tone_wav, fade_out_sec=0.0
            )
            sr_n, data_n = wavfile.read(nofade_wav)
            self.assertGreater(abs(int(data_n[int(2.0 * sr_n) - 1])), 1000)

    def test_mux_audio_to_video_chains_afade_before_loudnorm(self):
        import audio_sfx

        captured = []

        def _fake_run(cmd, **kwargs):
            captured.append(cmd)
            with open(cmd[-1], "wb") as fh:
                fh.write(b"mp4")
            return MagicMock(returncode=0, stderr=b"")

        with tempfile.TemporaryDirectory() as tmpdir:
            vid = os.path.join(tmpdir, "in.mp4")
            wav = os.path.join(tmpdir, "in.wav")
            out = os.path.join(tmpdir, "out.mp4")
            open(vid, "wb").close()
            open(wav, "wb").close()

            with patch("audio_sfx.subprocess.run", side_effect=_fake_run):
                audio_sfx.mux_audio_to_video(
                    vid, wav, out, loudnorm=True, fade_out_sec=1.5, duration_sec=8.0
                )
            cmd = captured[-1]
            self.assertEqual(
                cmd[cmd.index("-af") + 1],
                f"afade=t=out:st=6.500:d=1.500,{rh.DEFAULT_LOUDNORM_FILTER}",
            )

            # Without fade params -> unchanged default
            open(vid, "wb").close()
            with patch("audio_sfx.subprocess.run", side_effect=_fake_run):
                audio_sfx.mux_audio_to_video(vid, wav, out, loudnorm=True)
            cmd_default = captured[-1]
            self.assertEqual(cmd_default[cmd_default.index("-af") + 1], rh.DEFAULT_LOUDNORM_FILTER)

    def test_synthesize_career_audio_applies_end_fade_out(self):
        import numpy as np
        from scipy.io import wavfile
        import render_career_flight_short as rcfs

        with tempfile.TemporaryDirectory() as tmpdir:
            tone_wav = os.path.join(tmpdir, "tone.wav")
            tone = np.full(rcfs.SAMPLE_RATE * 4, 16000, dtype=np.int16)
            wavfile.write(tone_wav, rcfs.SAMPLE_RATE, tone)

            timeline = {
                "total_duration": 3.0,
                "intro_frames": 30,
                "leg_duration": 1.0,
                "legs": [{"travel_method": "flight"}],
            }
            out_wav = os.path.join(tmpdir, "career_faded.wav")
            rcfs.synthesize_career_audio(timeline, out_wav, music_bed_path=tone_wav)
            sr, data = wavfile.read(out_wav)
            self.assertEqual(data[-1], 0)
            tail_rms = float(
                np.sqrt(np.mean((data[-int(0.05 * sr) :].astype(np.float32) / 32768.0) ** 2))
            )
            mid_rms = float(
                np.sqrt(
                    np.mean((data[int(1.0 * sr) : int(1.2 * sr)].astype(np.float32) / 32768.0) ** 2)
                )
            )
            self.assertLess(tail_rms, mid_rms * 0.1)

    def test_render_played_with_video_builds_sfx_track_aligned_to_ladder_and_hook(self):
        from contextlib import contextmanager
        import numpy as np
        from PIL import Image
        import render_played_with_short as rps

        puzzle = rps.load_played_with_puzzle(day=1)
        captured_audio_calls = []
        captured_pipe_kwargs = []

        @contextmanager
        def _fake_pipe(cmd):
            with open(cmd[-1], "wb") as fh:
                fh.write(b"MP4")
            yield MagicMock()

        def _capture_build_audio(events, total_dur, out_wav, **kwargs):
            captured_audio_calls.append((events, total_dur, out_wav, kwargs))
            with open(out_wav, "wb") as fh:
                fh.write(b"RIFFmaster")
            return out_wav

        def _capture_pipe_cmd(*args, **kwargs):
            captured_pipe_kwargs.append(kwargs)
            return ["ffmpeg", args[0]]

        fake_cap = MagicMock()
        fake_cap.isOpened.return_value = True
        fake_cap.read.return_value = (True, np.zeros((100, 100, 3), dtype=np.uint8))

        with tempfile.TemporaryDirectory() as td:
            bg_file = os.path.join(td, "bg.mp4")
            bed_file = os.path.join(td, "bed.wav")
            out_mp4 = os.path.join(td, "pw.mp4")
            open(bg_file, "wb").close()
            open(bed_file, "wb").close()

            with (
                patch.object(rps.cv2, "VideoCapture", return_value=fake_cap),
                patch.object(rps, "build_audio_track", side_effect=_capture_build_audio),
                patch.object(rps, "build_rawvideo_pipe_cmd", side_effect=_capture_pipe_cmd),
                patch.object(rps, "open_rawvideo_ffmpeg_pipe", side_effect=_fake_pipe),
                patch.object(
                    rps,
                    "render_played_with_frame",
                    return_value=Image.new("RGB", (10, 10)),
                ),
            ):
                rps.render_played_with_video(
                    puzzle,
                    out_mp4,
                    bg_clip=bg_file,
                    audio_track=bed_file,
                    duration=7.5,
                    fps=30,
                    lang="en",
                )

        self.assertEqual(len(captured_audio_calls), 1)
        events, dur, master_wav, kw = captured_audio_calls[0]
        self.assertEqual(dur, 7.5)
        self.assertEqual(kw.get("music_bed_path"), bed_file)
        # 5 ladder step cues + 1 hook sub_drop cue
        self.assertEqual(len(events), 6)
        hook_start_sec = int(round(225 * 0.77)) / 30.0
        self.assertEqual(events[-1][0], "sub_drop")
        self.assertAlmostEqual(events[-1][1], hook_start_sec, places=3)
        self.assertEqual(captured_pipe_kwargs[0].get("loop_audio"), False)
        self.assertEqual(captured_pipe_kwargs[0].get("audio_input"), master_wav)

    def test_load_music_bed_loads_all_available_audio_pool_tracks(self):
        import numpy as np
        import audio_sfx
        from scripts import audio_manager

        tracks = audio_manager.get_all_available_audio()
        self.assertGreater(len(tracks), 0)
        extensions = {os.path.splitext(p)[1].lower() for p in tracks}
        self.assertIn(".wav", extensions)
        self.assertIn(".mp3", extensions)

        target_samples = audio_sfx.SAMPLE_RATE * 5
        for track_path in tracks:
            with self.subTest(track=os.path.basename(track_path)):
                bed = audio_sfx.load_music_bed(
                    track_path, target_samples, sample_rate=audio_sfx.SAMPLE_RATE
                )
                self.assertIsNotNone(bed, f"Failed to load track: {track_path}")
                self.assertEqual(bed.dtype, np.float32)
                self.assertEqual(bed.shape, (target_samples,))
                self.assertTrue(bed.flags.c_contiguous)
                self.assertTrue(bed.flags.writeable)
                self.assertTrue(np.all(np.isfinite(bed)))
                rms = float(np.sqrt(np.mean(bed.astype(np.float64) ** 2)))
                self.assertGreater(rms, 1e-3, f"Zero/near-zero RMS for {track_path}")

    def test_build_audio_track_loads_mp3_loops_trims_and_resamples_without_fallback(self):
        import subprocess
        import imageio_ffmpeg
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        mp3_tracks = [
            p
            for p in os.listdir(os.path.join(BASE_DIR, "assets", "audio"))
            if p.lower().endswith(".mp3")
        ]
        self.assertGreater(len(mp3_tracks), 0)
        real_mp3 = os.path.join(BASE_DIR, "assets", "audio", sorted(mp3_tracks)[0])

        with tempfile.TemporaryDirectory() as tmpdir:
            # Synthesize a 1.0s stereo 22.05 kHz WAV and encode it to MP3 via FFmpeg
            src_wav = os.path.join(tmpdir, "stereo_22k.wav")
            src_mp3 = os.path.join(tmpdir, "stereo_22k.mp3")
            sr_in = 22050
            t = np.linspace(0.0, 1.0, sr_in, endpoint=False, dtype=np.float32)
            left = 0.5 * np.sin(2.0 * np.pi * 440.0 * t)
            right = 0.5 * np.sin(2.0 * np.pi * 660.0 * t)
            stereo = np.stack([left, right], axis=1)
            wavfile.write(src_wav, sr_in, (stereo * 32767).astype(np.int16))

            enc = subprocess.run(
                [
                    imageio_ffmpeg.get_ffmpeg_exe(),
                    "-nostdin",
                    "-v",
                    "error",
                    "-y",
                    "-i",
                    src_wav,
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    "128k",
                    src_mp3,
                ],
                capture_output=True,
                check=False,
            )
            self.assertEqual(enc.returncode, 0, enc.stderr.decode("utf-8", errors="replace"))

            with patch.object(
                audio_sfx,
                "generate_background_rhythm_bed",
                wraps=audio_sfx.generate_background_rhythm_bed,
            ) as spy_rhythm:
                # 1) Looping + resampling: 2.5s output > 1.0s 22.05kHz stereo MP3
                looped_out = os.path.join(tmpdir, "looped_mp3.wav")
                audio_sfx.build_audio_track(
                    [("whoosh", 0.2)],
                    2.5,
                    looped_out,
                    music_bed_path=src_mp3,
                    fade_out_sec=0.0,
                )
                sr_loop, data_loop = wavfile.read(looped_out)
                self.assertEqual(sr_loop, audio_sfx.SAMPLE_RATE)
                self.assertEqual(data_loop.ndim, 1)
                self.assertEqual(len(data_loop), int(audio_sfx.SAMPLE_RATE * 3.0))
                tail_rms = float(
                    np.sqrt(
                        np.mean((data_loop[int(1.8 * sr_loop) :].astype(np.float32) / 32768.0) ** 2)
                    )
                )
                self.assertGreater(tail_rms, 0.01)

                # 2) Trimming: 0.4s output < 1.0s MP3
                trimmed_out = os.path.join(tmpdir, "trimmed_mp3.wav")
                audio_sfx.build_audio_track(
                    [],
                    0.4,
                    trimmed_out,
                    music_bed_path=src_mp3,
                    fade_out_sec=0.0,
                )
                sr_trim, data_trim = wavfile.read(trimmed_out)
                self.assertEqual(sr_trim, audio_sfx.SAMPLE_RATE)
                self.assertEqual(len(data_trim), int(audio_sfx.SAMPLE_RATE * 0.9))

                # 3) Real asset-pool MP3 track builds without fallback
                real_out = os.path.join(tmpdir, "real_mp3.wav")
                audio_sfx.build_audio_track(
                    [],
                    1.5,
                    real_out,
                    music_bed_path=real_mp3,
                    rng=np.random.default_rng(7),
                )
                self.assertEqual(spy_rhythm.call_count, 0)

            proc_out = os.path.join(tmpdir, "proc.wav")
            audio_sfx.build_audio_track(
                [],
                1.5,
                proc_out,
                music_bed_path=None,
                rng=np.random.default_rng(7),
            )
            _, data_real = wavfile.read(real_out)
            _, data_proc = wavfile.read(proc_out)
            self.assertEqual(len(data_real), len(data_proc))
            self.assertFalse(np.array_equal(data_real, data_proc))

    def test_load_music_bed_wav_fast_path_and_ffmpeg_fallback(self):
        import numpy as np
        import audio_sfx

        curated_wav = os.path.join(BASE_DIR, "assets", "audio", "track_pulse_phonk.wav")
        self.assertTrue(os.path.exists(curated_wav))
        target_samples = 4096

        # Fast path: valid .wav should NOT spawn FFmpeg subprocess
        with patch.object(audio_sfx, "_decode_audio_with_ffmpeg") as mock_ffmpeg:
            bed = audio_sfx.load_music_bed(
                curated_wav, target_samples, sample_rate=audio_sfx.SAMPLE_RATE
            )
            self.assertIsNotNone(bed)
            self.assertEqual(bed.shape, (target_samples,))
            mock_ffmpeg.assert_not_called()

        # Fallback path: unsupported WAV encoding falls back to FFmpeg and succeeds
        with patch.object(audio_sfx.wavfile, "read", side_effect=ValueError("unsupported codec")):
            bed_fallback = audio_sfx.load_music_bed(
                curated_wav, target_samples, sample_rate=audio_sfx.SAMPLE_RATE
            )
            self.assertIsNotNone(bed_fallback)
            self.assertEqual(bed_fallback.dtype, np.float32)
            self.assertEqual(bed_fallback.shape, (target_samples,))
            self.assertTrue(bed_fallback.flags.c_contiguous)
            self.assertTrue(bed_fallback.flags.writeable)
            self.assertGreater(float(np.sqrt(np.mean(bed_fallback**2))), 1e-4)

    def test_load_music_bed_handles_trailing_bytes_corrupt_mp3_and_ffmpeg_failures(self):
        import subprocess
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            corrupt_mp3 = os.path.join(tmpdir, "corrupt.mp3")
            with open(corrupt_mp3, "wb") as fh:
                fh.write(b"NOT_AN_MP3_STREAM" * 100)

            # 1) Corrupt MP3 returns None and build_audio_track falls back to procedural rhythm
            self.assertIsNone(
                audio_sfx.load_music_bed(corrupt_mp3, 1024, sample_rate=audio_sfx.SAMPLE_RATE)
            )
            base_out = os.path.join(tmpdir, "base.wav")
            corrupt_out = os.path.join(tmpdir, "corrupt_out.wav")
            with patch.object(
                audio_sfx,
                "generate_background_rhythm_bed",
                wraps=audio_sfx.generate_background_rhythm_bed,
            ) as spy_rhythm:
                audio_sfx.build_audio_track(
                    [], 1.0, base_out, music_bed_path=None, rng=np.random.default_rng(99)
                )
                audio_sfx.build_audio_track(
                    [],
                    1.0,
                    corrupt_out,
                    music_bed_path=corrupt_mp3,
                    rng=np.random.default_rng(99),
                )
                self.assertEqual(spy_rhythm.call_count, 2)
            _, d_base = wavfile.read(base_out)
            _, d_corrupt = wavfile.read(corrupt_out)
            self.assertTrue(np.array_equal(d_base, d_corrupt))

            # 2) Trailing incomplete bytes (< 4-byte boundary) are trimmed cleanly
            valid_pcm = np.array([0.25, -0.5, 0.75, -0.25], dtype="<f4").tobytes() + b"\xaa\xbb"
            with patch.object(
                audio_sfx.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(["ffmpeg"], 0, valid_pcm, b""),
            ):
                bed = audio_sfx.load_music_bed(corrupt_mp3, 4, sample_rate=audio_sfx.SAMPLE_RATE)
                self.assertIsNotNone(bed)
                self.assertTrue(bed.flags.writeable)
                self.assertTrue(bed.flags.c_contiguous)
                np.testing.assert_allclose(bed, [0.25, -0.5, 0.75, -0.25], atol=1e-6)

            # 3) FFmpeg non-zero exit code returns None
            with patch.object(
                audio_sfx.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(["ffmpeg"], 1, b"", b"decode error"),
            ):
                self.assertIsNone(
                    audio_sfx.load_music_bed(corrupt_mp3, 1024, sample_rate=audio_sfx.SAMPLE_RATE)
                )

            # 4) FFmpeg timeout returns None
            with patch.object(
                audio_sfx.subprocess,
                "run",
                side_effect=subprocess.TimeoutExpired(["ffmpeg"], 30),
            ):
                self.assertIsNone(
                    audio_sfx.load_music_bed(corrupt_mp3, 1024, sample_rate=audio_sfx.SAMPLE_RATE)
                )

            # 5) Empty or <4 byte PCM stdout returns None
            for short_stdout in (b"", b"\x00\x01\x02"):
                with patch.object(
                    audio_sfx.subprocess,
                    "run",
                    return_value=subprocess.CompletedProcess(["ffmpeg"], 0, short_stdout, b""),
                ):
                    self.assertIsNone(
                        audio_sfx.load_music_bed(
                            corrupt_mp3, 1024, sample_rate=audio_sfx.SAMPLE_RATE
                        )
                    )

            # 6) Non-finite decoded samples (NaN / Inf) return None
            bad_pcm = np.array([0.1, np.nan, np.inf, 0.2], dtype="<f4").tobytes()
            with patch.object(
                audio_sfx.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(["ffmpeg"], 0, bad_pcm, b""),
            ):
                self.assertIsNone(
                    audio_sfx.load_music_bed(corrupt_mp3, 4, sample_rate=audio_sfx.SAMPLE_RATE)
                )


class TestSharedShortPipelineHelpers(unittest.TestCase):
    def test_get_dim_overlay_caches_rgba_image(self):
        rh.get_dim_overlay.cache_clear()
        img1 = rh.get_dim_overlay(120, 240, (0, 0, 0, 65))
        img2 = rh.get_dim_overlay(120, 240, (0, 0, 0, 65))
        img3 = rh.get_dim_overlay(120, 240, (15, 23, 42, 145))

        self.assertIs(img1, img2)
        self.assertIsNot(img1, img3)
        self.assertEqual(img1.mode, "RGBA")
        self.assertEqual(img1.size, (120, 240))
        self.assertEqual(img1.getpixel((0, 0)), (0, 0, 0, 65))
        self.assertEqual(img3.getpixel((0, 0)), (15, 23, 42, 145))
        self.assertEqual(rh.get_dim_overlay.cache_info().hits, 1)

    def test_resolve_short_puzzle_ids_returns_resolved_and_fallbacks(self):
        target = datetime.date(2026, 12, 20)
        with patch("scripts.schedule_resolver.resolve_game_puzzle_ids", return_value=(15, 42)) as m:
            self.assertEqual(
                rh.resolve_short_puzzle_ids(
                    "played_with", target_date=target, default_cycle_days=365
                ),
                (15, 42),
            )
            m.assert_called_once_with("played_with", target_date=target, default_cycle_days=365)

        with patch("scripts.schedule_resolver.resolve_game_puzzle_ids", return_value=(None, None)):
            self.assertEqual(
                rh.resolve_short_puzzle_ids("played_with", target_date=target),
                (1, 1),
            )

        with patch("scripts.schedule_resolver.resolve_game_puzzle_ids", return_value=(None, 9)):
            self.assertEqual(
                rh.resolve_short_puzzle_ids("teammates", target_date=target),
                (9, 9),
            )

    def test_run_rawvideo_audio_render_pipeline_loops_capture_and_streams_frames(self):
        from contextlib import contextmanager
        from PIL import Image

        cap = MagicMock()
        # Frame 0 succeeds, Frame 1 hits EOF -> rewind -> succeeds, Frame 2 succeeds
        cap.read.side_effect = [
            (True, "f0"),
            (False, None),
            (True, "f0_looped"),
            (True, "f1_looped"),
        ]

        seen_frames = []
        progress_calls = []
        audio_calls = []
        pipe_cmd_kwargs = []
        written_chunks = []

        @contextmanager
        def _fake_pipe(cmd):
            pipe = MagicMock()
            pipe.write.side_effect = written_chunks.append
            yield pipe

        def _fake_audio(events, dur, out_wav, **kwargs):
            audio_calls.append((events, dur, out_wav, kwargs))

        def _fake_cmd(*args, **kwargs):
            pipe_cmd_kwargs.append(kwargs)
            return ["ffmpeg", args[0]]

        def _render_frame(bg_frame, idx):
            seen_frames.append((bg_frame, idx))
            return Image.new("RGBA", (4, 4), (idx, 10, 20, 255))

        rh.run_rawvideo_audio_render_pipeline(
            "out.mp4",
            width=4,
            height=4,
            fps=30,
            total_frames=3,
            duration=0.1,
            sfx_events=[("whoosh", 0.05)],
            render_frame=_render_frame,
            cap=cap,
            require_capture=True,
            music_bed_path="bed.wav",
            progress_callback=lambda i, n: progress_calls.append((i, n)),
            ffmpeg_exe="/usr/bin/ffmpeg",
            audio_builder=_fake_audio,
            pipe_cmd_builder=_fake_cmd,
            pipe_opener=_fake_pipe,
        )

        self.assertEqual(seen_frames, [("f0", 0), ("f0_looped", 1), ("f1_looped", 2)])
        self.assertEqual(progress_calls, [(0, 3), (1, 3), (2, 3)])
        self.assertEqual(len(written_chunks), 3)
        self.assertEqual(len(written_chunks[0]), 4 * 4 * 3)
        cap.set.assert_called_once()
        cap.release.assert_called_once()
        self.assertEqual(len(audio_calls), 1)
        self.assertEqual(audio_calls[0][3].get("music_bed_path"), "bed.wav")
        self.assertTrue(audio_calls[0][2].endswith("master_audio.wav"))
        self.assertEqual(pipe_cmd_kwargs[0].get("loop_audio"), False)
        self.assertEqual(pipe_cmd_kwargs[0].get("faststart"), True)
        self.assertEqual(pipe_cmd_kwargs[0].get("audio_input"), audio_calls[0][2])

    def test_run_rawvideo_audio_render_pipeline_releases_capture_on_exception(self):
        from contextlib import contextmanager

        @contextmanager
        def _fake_pipe(cmd):
            yield MagicMock()

        # Case 1: required capture fails both reads -> raises OSError and releases cap
        cap_eof = MagicMock()
        cap_eof.read.return_value = (False, None)
        with self.assertRaisesRegex(OSError, "custom error at 0"):
            rh.run_rawvideo_audio_render_pipeline(
                "out.mp4",
                width=4,
                height=4,
                fps=30,
                total_frames=2,
                duration=0.1,
                sfx_events=[],
                render_frame=lambda bg, idx: MagicMock(),
                cap=cap_eof,
                require_capture=True,
                capture_error_message=lambda idx: f"custom error at {idx}",
                audio_builder=lambda *a, **kw: None,
                pipe_cmd_builder=lambda *a, **kw: ["ffmpeg"],
                pipe_opener=_fake_pipe,
            )
        cap_eof.release.assert_called_once()

        # Case 2: render_frame raises -> cap.release() still runs
        cap_err = MagicMock()
        cap_err.read.return_value = (True, "frame")

        def _boom(bg, idx):
            raise RuntimeError("render boom")

        with self.assertRaisesRegex(RuntimeError, "render boom"):
            rh.run_rawvideo_audio_render_pipeline(
                "out.mp4",
                width=4,
                height=4,
                fps=30,
                total_frames=2,
                duration=0.1,
                sfx_events=[],
                render_frame=_boom,
                cap=cap_err,
                require_capture=True,
                audio_builder=lambda *a, **kw: None,
                pipe_cmd_builder=lambda *a, **kw: ["ffmpeg"],
                pipe_opener=_fake_pipe,
            )
        cap_err.release.assert_called_once()

    def test_run_rawvideo_audio_render_pipeline_optional_capture_uses_fallback_frame(self):
        from contextlib import contextmanager
        from PIL import Image

        @contextmanager
        def _fake_pipe(cmd):
            yield MagicMock()

        seen_bg = []
        fallback = Image.new("RGB", (4, 4), (1, 2, 3))

        # 1) cap is None -> always uses fallback_frame
        rh.run_rawvideo_audio_render_pipeline(
            "out.mp4",
            width=4,
            height=4,
            fps=30,
            total_frames=2,
            duration=0.1,
            sfx_events=[],
            render_frame=lambda bg, idx: (seen_bg.append(bg), fallback)[1],
            cap=None,
            fallback_frame=fallback,
            require_capture=False,
            audio_builder=lambda *a, **kw: None,
            pipe_cmd_builder=lambda *a, **kw: ["ffmpeg"],
            pipe_opener=_fake_pipe,
        )
        self.assertEqual(seen_bg, [fallback, fallback])

        # 2) cap read returns False -> falls back to fallback_frame without raising
        seen_bg.clear()
        cap = MagicMock()
        cap.read.return_value = (False, None)
        rh.run_rawvideo_audio_render_pipeline(
            "out.mp4",
            width=4,
            height=4,
            fps=30,
            total_frames=1,
            duration=0.1,
            sfx_events=[],
            render_frame=lambda bg, idx: (seen_bg.append(bg), fallback)[1],
            cap=cap,
            fallback_frame=fallback,
            require_capture=False,
            audio_builder=lambda *a, **kw: None,
            pipe_cmd_builder=lambda *a, **kw: ["ffmpeg"],
            pipe_opener=_fake_pipe,
        )
        self.assertEqual(seen_bg, [fallback])
        cap.release.assert_called_once()

    def test_dispatch_short_uploads_invokes_both_and_isolates_errors(self):
        # 1) Both succeed with exact CLI arguments
        with patch.object(rh.subprocess, "run") as mock_run:
            result = rh.dispatch_short_uploads(
                "/tmp/video.mp4",
                youtube_title="My Short #Shorts",
                caption="Play today!",
                lang="es",
                base_dir="/repo",
                python_exe="/usr/bin/python3",
            )
        self.assertEqual(result, (True, True))
        self.assertEqual(mock_run.call_count, 2)
        self.assertEqual(
            mock_run.call_args_list[0].args[0],
            [
                "/usr/bin/python3",
                os.path.join("/repo", "scripts", "youtube_uploader.py"),
                "--file",
                "/tmp/video.mp4",
                "--title",
                "My Short #Shorts",
                "--privacy",
                "public",
                "--lang",
                "es",
            ],
        )
        self.assertEqual(mock_run.call_args_list[0].kwargs, {"check": True})
        self.assertEqual(
            mock_run.call_args_list[1].args[0],
            [
                "/usr/bin/python3",
                os.path.join("/repo", "scripts", "instagram_uploader.py"),
                "--file",
                "/tmp/video.mp4",
                "--caption",
                "Play today!",
            ],
        )
        self.assertEqual(mock_run.call_args_list[1].kwargs, {"check": True})

        # 2) YouTube fails -> Instagram still runs
        with patch.object(
            rh.subprocess, "run", side_effect=[RuntimeError("yt down"), None]
        ) as mock_run:
            result = rh.dispatch_short_uploads(
                "/tmp/video.mp4",
                youtube_title="Title",
                caption="Cap",
            )
        self.assertEqual(result, (False, True))
        self.assertEqual(mock_run.call_count, 2)

        # 3) Instagram fails -> YouTube result preserved
        with patch.object(
            rh.subprocess, "run", side_effect=[None, RuntimeError("ig down")]
        ) as mock_run:
            result = rh.dispatch_short_uploads(
                "/tmp/video.mp4",
                youtube_title="Title",
                caption="Cap",
            )
        self.assertEqual(result, (True, False))
        self.assertEqual(mock_run.call_count, 2)


if __name__ == "__main__":
    unittest.main()
