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
    def test_render_ugc_short_guards_loop_audio_for_bed_fallback(self):
        ugc_path = os.path.join(BASE_DIR, "render_ugc_short.py")
        with open(ugc_path, "r", encoding="utf-8") as f:
            source = f.read()
        tree = ast.parse(source, filename="render_ugc_short.py")

        pipe_calls = [
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "build_rawvideo_pipe_cmd"
        ]
        self.assertGreaterEqual(
            len(pipe_calls),
            1,
            "render_ugc_short.py must call build_rawvideo_pipe_cmd()",
        )
        for call in pipe_calls:
            loop_kw = next((kw for kw in call.keywords if kw.arg == "loop_audio"), None)
            self.assertIsNotNone(
                loop_kw,
                "render_ugc_short.py must explicitly pass loop_audio to build_rawvideo_pipe_cmd()",
            )
            self.assertFalse(
                isinstance(loop_kw.value, ast.Constant) and loop_kw.value.value is True,
                "render_ugc_short.py must guard loop_audio rather than hardcoding loop_audio=True",
            )
        self.assertIn("resolved_audio == bed_audio", source)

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

    def test_render_caption_overlay_stays_within_safe_zone(self):
        try:
            from PIL import Image  # noqa: F401
        except ImportError:
            self.skipTest("Pillow not installed in this Python environment")

        safe_x = (70, 1010)
        safe_y = (1465, 1650)
        overlay = rh.render_caption_overlay(
            "Number one signed from Borussia Dortmund for 103 million! Who is this superstar?",
            width=1080,
            height=1920,
            safe_x=safe_x,
            safe_y=safe_y,
        )
        self.assertEqual(overlay.size, (1080, 1920))
        self.assertEqual(overlay.mode, "RGBA")
        bbox = overlay.getbbox()
        self.assertIsNotNone(bbox)
        x0, y0, x1, y1 = bbox
        self.assertGreaterEqual(x0, safe_x[0])
        self.assertLessEqual(x1, safe_x[1])
        self.assertGreaterEqual(y0, safe_y[0])
        self.assertLessEqual(y1, safe_y[1])

    def test_draw_caption_overlay_caches_and_composites_on_1080x1920(self):
        try:
            from PIL import Image
            import numpy as np
        except ImportError:
            self.skipTest("Pillow / NumPy not installed in this Python environment")

        base = Image.new("RGBA", (1080, 1920), (15, 20, 30, 255))
        cache = {}
        out1 = rh.draw_caption_overlay(base.copy(), "Guess the teammate!", cache=cache)
        self.assertEqual(out1.size, (1080, 1920))
        self.assertEqual(len(cache), 1)

        with patch.object(
            rh, "render_caption_overlay", side_effect=AssertionError("should use cache")
        ):
            out2 = rh.draw_caption_overlay(base.copy(), "Guess the teammate!", cache=cache)
        self.assertEqual(out2.size, (1080, 1920))

        # Verify BGR compositing modifies pixels only inside the safe zone
        bgr = np.zeros((1920, 1080, 3), dtype=np.uint8)
        overlay = next(iter(cache.values()))
        composited = rh.composite_caption_on_bgr_frame(bgr, overlay)
        self.assertEqual(composited.shape, (1920, 1080, 3))
        self.assertGreater(int(composited[1465:1650, 70:1010].sum()), 0)
        self.assertEqual(int(composited[:1400, :].sum()), 0)

    def test_get_active_caption_text(self):
        schedule = [
            {"start": 0.2, "end": 1.5, "text": "Intro hook"},
            {"start": 2.0, "end": 3.5, "text": "Clue one"},
        ]
        self.assertIsNone(rh.get_active_caption_text(schedule, 0.1))
        self.assertEqual(rh.get_active_caption_text(schedule, 0.2), "Intro hook")
        self.assertEqual(rh.get_active_caption_text(schedule, 1.49), "Intro hook")
        self.assertIsNone(rh.get_active_caption_text(schedule, 1.5))
        self.assertEqual(rh.get_active_caption_text(schedule, 2.5), "Clue one")
        self.assertIsNone(rh.get_active_caption_text([], 0.5))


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
            with open(full_path, "r", encoding="utf-8") as f:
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


class TestSharedNarrationAndAssHelpers(unittest.TestCase):
    def test_prepare_narrated_audio_and_captions_mixes_and_cleans_up_temp_wavs(self):
        with tempfile.TemporaryDirectory() as outer_dir:
            bed_wav = os.path.join(outer_dir, "bed.wav")
            with open(bed_wav, "wb") as fh:
                fh.write(b"RIFFbed")

            async def _fake_gen(cues, duration, out_wav, **kwargs):
                with open(out_wav, "wb") as fh:
                    fh.write(b"RIFFnarr")
                timeline = [
                    {
                        "wav_path": f"/tmp/clip_{i}.wav",
                        "requested_start": ts,
                        "start": ts,
                        "end": ts + 1.4,
                        "duration": 1.4,
                    }
                    for i, (_txt, ts) in enumerate(cues)
                ]
                return out_wav, timeline

            def _fake_run(cmd, **kwargs):
                out_path = cmd[-1]
                with open(out_path, "wb") as fh:
                    fh.write(b"RIFFmixed")
                joined = " ".join(cmd)
                self.assertIn("asplit=2", joined)
                self.assertIn("sidechaincompress", joined)
                self.assertIn("amix=inputs=2", joined)
                self.assertIn("normalize=0", joined)
                self.assertIn("dropout_transition=0", joined)
                self.assertIn("alimiter", joined)
                return SimpleNamespace(returncode=0)

            yielded_audio_path = None
            with (
                patch("narration_tts.generate_narration_audio_track", side_effect=_fake_gen),
                patch.object(rh.subprocess, "run", side_effect=_fake_run),
            ):
                with rh.prepare_narrated_audio_and_captions(
                    [("Who am I?", 0.2), ("Drop your guess!", 3.0)],
                    7.5,
                    bed_audio_path=bed_wav,
                    lang="en",
                ) as (audio_path, schedule):
                    yielded_audio_path = audio_path
                    self.assertIsNotNone(audio_path)
                    self.assertTrue(os.path.exists(audio_path))
                    self.assertNotEqual(audio_path, bed_wav)
                    self.assertEqual(len(schedule), 2)
                    self.assertEqual(schedule[0]["text"], "Who am I?")
                    self.assertEqual(schedule[1]["text"], "Drop your guess!")

            # Temp WAV and directory must be cleaned up on exit
            self.assertFalse(os.path.exists(yielded_audio_path))
            self.assertFalse(os.path.exists(os.path.dirname(yielded_audio_path)))

    def test_prepare_narrated_audio_degrades_gracefully_offline(self):
        with tempfile.TemporaryDirectory() as outer_dir:
            bed_wav = os.path.join(outer_dir, "bed.wav")
            with open(bed_wav, "wb") as fh:
                fh.write(b"RIFFbed")

            async def _boom(*args, **kwargs):
                raise RuntimeError("offline edge-tts timeout")

            with patch("narration_tts.generate_narration_audio_track", side_effect=_boom):
                with rh.prepare_narrated_audio_and_captions(
                    [("Hook", 0.2)],
                    7.0,
                    bed_audio_path=bed_wav,
                    lang="es",
                ) as (audio_path, schedule):
                    self.assertEqual(audio_path, bed_wav)
                    self.assertEqual(schedule, [])

    def test_prepare_narrated_audio_extends_duration_from_timeline_with_ceiling(self):
        self.assertEqual(rh.compute_effective_duration(7.5, []), 7.5)
        self.assertAlmostEqual(
            rh.compute_effective_duration(
                7.5, [{"start": 0.15, "end": 11.71}], tail_pad_sec=0.4, max_duration=14.0
            ),
            12.11,
            places=2,
        )
        self.assertAlmostEqual(
            rh.compute_effective_duration(
                7.5, [{"start": 0.15, "end": 15.0}], tail_pad_sec=0.4, max_duration=14.0
            ),
            14.0,
            places=2,
        )

        with tempfile.TemporaryDirectory() as outer_dir:
            bed_wav = os.path.join(outer_dir, "bed.wav")
            with open(bed_wav, "wb") as fh:
                fh.write(b"RIFFbed")

            async def _fake_gen(cues, duration, out_wav, **kwargs):
                with open(out_wav, "wb") as fh:
                    fh.write(b"RIFFnarr")
                return out_wav, [
                    {
                        "wav_path": "/tmp/clip_0.wav",
                        "requested_start": 0.15,
                        "start": 0.15,
                        "end": 10.6,
                        "duration": 10.45,
                    }
                ]

            captured_mix_durations = []

            def _fake_mix(narration_wav, bed_path, out_wav, duration, **kwargs):
                captured_mix_durations.append(duration)
                with open(out_wav, "wb") as fh:
                    fh.write(b"RIFFmixed")
                return out_wav

            with (
                patch("narration_tts.generate_narration_audio_track", side_effect=_fake_gen),
                patch.object(rh, "mix_narration_over_bed", side_effect=_fake_mix),
            ):
                with rh.prepare_narrated_audio_and_captions(
                    [("Long cue", 0.15)],
                    7.5,
                    bed_audio_path=bed_wav,
                    lang="en",
                    tail_pad_sec=0.4,
                    max_duration=14.0,
                ) as (audio_path, schedule):
                    self.assertNotEqual(audio_path, bed_wav)
                    self.assertEqual(len(schedule), 1)

            self.assertEqual(len(captured_mix_durations), 1)
            self.assertAlmostEqual(captured_mix_durations[0], 11.0, places=2)

    def test_render_ugc_video_loop_audio_guard_and_extended_frames(self):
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
            mixed_file = os.path.join(td, "mixed.wav")
            for p in (bg_file, bed_file, mixed_file):
                with open(p, "wb") as fh:
                    fh.write(b"data")

            fake_cap = MagicMock()
            fake_cap.isOpened.return_value = True
            fake_cap.read.return_value = (True, np.zeros((100, 100, 3), dtype=np.uint8))

            # 1) Mixed narration WAV -> loop_audio=False and extended total_frames
            captured_loop_flags = []
            captured_writes = []

            @contextmanager
            def _fake_prepare_mixed(cues, duration, **kwargs):
                yield mixed_file, [{"start": 0.15, "end": 8.6, "text": cues[0][0]}]

            @contextmanager
            def _fake_pipe(cmd):
                pipe_mock = MagicMock()
                yield pipe_mock
                captured_writes.append(pipe_mock.write.call_count)

            def _capture_build_cmd(*args, **kwargs):
                captured_loop_flags.append(kwargs.get("loop_audio"))
                return ["ffmpeg", "out.mp4"]

            with (
                patch.object(rugc.cv2, "VideoCapture", return_value=fake_cap),
                patch.object(
                    rugc, "prepare_narrated_audio_and_captions", side_effect=_fake_prepare_mixed
                ),
                patch.object(rugc, "build_rawvideo_pipe_cmd", side_effect=_capture_build_cmd),
                patch.object(rugc, "open_rawvideo_ffmpeg_pipe", side_effect=_fake_pipe),
            ):
                rugc.render_ugc_video(
                    ugc_data,
                    os.path.join(td, "ugc_mixed.mp4"),
                    bg_video_path=bg_file,
                    audio_path=bed_file,
                    duration=7.0,
                    fps=10,
                    lang="en",
                )

            self.assertEqual(captured_loop_flags, [False])
            # 8.6 + 0.4 = 9.0s -> 90 frames at 10fps
            self.assertEqual(captured_writes, [90])

            # 2) Fallback to bed_audio -> loop_audio=True and base total_frames
            captured_loop_flags.clear()
            captured_writes.clear()

            @contextmanager
            def _fake_prepare_fallback(cues, duration, **kwargs):
                yield bed_file, []

            with (
                patch.object(rugc.cv2, "VideoCapture", return_value=fake_cap),
                patch.object(
                    rugc, "prepare_narrated_audio_and_captions", side_effect=_fake_prepare_fallback
                ),
                patch.object(rugc, "build_rawvideo_pipe_cmd", side_effect=_capture_build_cmd),
                patch.object(rugc, "open_rawvideo_ffmpeg_pipe", side_effect=_fake_pipe),
            ):
                rugc.render_ugc_video(
                    ugc_data,
                    os.path.join(td, "ugc_fallback.mp4"),
                    bg_video_path=bg_file,
                    audio_path=bed_file,
                    duration=7.0,
                    fps=10,
                    lang="en",
                )

            self.assertEqual(captured_loop_flags, [True])
            self.assertEqual(captured_writes, [70])

    def test_build_ass_subtitles_from_schedule_respects_safe_zone(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ass_path = os.path.join(tmpdir, "captions.ass")
            rh.build_ass_subtitles_from_schedule(
                [{"start": 0.25, "end": 2.1, "text": "Casillas or Courtois? Courtois!"}],
                ass_path,
            )
            content = open(ass_path, "r", encoding="utf-8").read()
            self.assertIn("PlayResX: 1080", content)
            self.assertIn("PlayResY: 1920", content)
            self.assertIn("Space Grotesk", content)
            self.assertIn("Dialogue: 0,0:00:00.25,0:00:02.10,PlaymakerCaption", content)
            self.assertIn("Casillas or Courtois? Courtois!", content)
            # MarginL = 60, MarginR = 1080 - 910 = 170, MarginV = 1920 - 1510 = 410
            self.assertIn(",60,170,410,1", content)

    def test_ugc_narration_cues_bilingual_and_caption_overlay(self):
        import render_ugc_short as rugc

        pc_data = {
            "mode": "player_chain",
            "entity_1": "Real Madrid",
            "entity_2": "Chelsea",
            "is_country": False,
            "seed_player": "Eden Hazard",
        }
        en_cues = rugc.build_ugc_narration_cues(pc_data, duration=7.0, lang="en")
        es_cues = rugc.build_ugc_narration_cues(pc_data, duration=7.0, lang="es")
        self.assertEqual(len(en_cues), 3)
        self.assertEqual(len(es_cues), 3)
        self.assertIn("Real Madrid", en_cues[0][0])
        self.assertIn("Eden Hazard", en_cues[1][0])
        self.assertIn("comments", en_cues[2][0].lower())
        self.assertIn("comentarios", es_cues[2][0].lower())

        pf_data = {
            "mode": "passport_fc",
            "entity_1": "Barcelona",
            "entity_2": "Brazil",
            "seed_player": "Neymar",
        }
        pf_en = rugc.build_ugc_narration_cues(pf_data, duration=7.0, lang="en")
        pf_es = rugc.build_ugc_narration_cues(pf_data, duration=7.0, lang="es")
        self.assertIn("Brazil", pf_en[0][0])
        self.assertIn("Barcelona", pf_en[0][0])
        self.assertIn("Brasil", pf_es[0][0])
        self.assertNotIn("Brazil", pf_es[0][0])
        self.assertIn("Barcelona", pf_es[0][0])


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


class TestSpeechDuckingFilterAndRealFfmpegMix(unittest.TestCase):
    def test_build_speech_ducking_filter_complex_defaults_and_bed_first(self):
        fc = rh.build_speech_ducking_filter_complex(
            voice_input="0:a",
            bed_input="1:a",
            voice_volume=1.0,
            bed_volume=0.22,
            duration_mode="longest",
            post_filter="atrim=0:10.00",
            output_label="a",
        )
        self.assertIn("[0:a]volume=1.00,asplit=2[v_mix][v_sc];", fc)
        self.assertIn("[1:a]volume=0.22[bed_in];", fc)
        self.assertIn(
            "[bed_in][v_sc]sidechaincompress="
            "threshold=0.02:ratio=6:attack=25:release=180:knee=2.82843:detection=rms:makeup=1[bed_ducked];",
            fc,
        )
        self.assertIn(
            "[v_mix][bed_ducked]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,"
            "alimiter=limit=0.95:attack=5:release=50:level=disabled,atrim=0:10.00[a]",
            fc,
        )

        fc_bed_first = rh.build_speech_ducking_filter_complex(
            voice_input="1:a",
            bed_input="0:a",
            duration_mode="first",
            bed_first=True,
            post_filter=rh.DEFAULT_LOUDNORM_FILTER,
            output_label="aout",
        )
        self.assertIn(
            "[bed_ducked][v_mix]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,",
            fc_bed_first,
        )
        self.assertIn(rh.DEFAULT_LOUDNORM_FILTER, fc_bed_first)
        self.assertTrue(fc_bed_first.endswith("[aout]"))

    def test_mix_narration_over_bed_real_ffmpeg_steady_rms_ducking_and_no_clipping(self):
        import math
        import shutil
        import numpy as np
        from scipy.io import wavfile

        ffmpeg_exe = rh.get_ffmpeg_exe()
        if not (os.path.exists(ffmpeg_exe) or shutil.which(ffmpeg_exe)):
            self.skipTest("FFmpeg executable not available")

        sr = 44100
        with tempfile.TemporaryDirectory() as tmpdir:
            # 1) Narration (4.0s continuous 440Hz tone) over shorter bed (2.0s 1000Hz tone, loop_bed=False)
            t_narr = np.linspace(0.0, 4.0, sr * 4, endpoint=False, dtype=np.float32)
            narr_sig = 0.35 * np.sin(2.0 * np.pi * 440.0 * t_narr)
            narr_wav = os.path.join(tmpdir, "narr.wav")
            wavfile.write(narr_wav, sr, (narr_sig * 32767).astype(np.int16))

            t_bed = np.linspace(0.0, 2.0, sr * 2, endpoint=False, dtype=np.float32)
            bed_sig = 0.60 * np.sin(2.0 * np.pi * 1000.0 * t_bed)
            bed_wav = os.path.join(tmpdir, "bed.wav")
            wavfile.write(bed_wav, sr, (bed_sig * 32767).astype(np.int16))

            mixed_wav = os.path.join(tmpdir, "mixed.wav")
            out = rh.mix_narration_over_bed(
                narr_wav,
                bed_wav,
                mixed_wav,
                duration=4.0,
                bed_volume=0.30,
                voice_volume=1.0,
                loop_bed=False,
                ffmpeg_exe=ffmpeg_exe,
            )
            self.assertEqual(out, mixed_wav)
            out_sr, out_pcm = wavfile.read(mixed_wav)
            self.assertEqual(out_sr, sr)
            mono = (
                np.mean(out_pcm.astype(np.float32), axis=1) / 32768.0
                if out_pcm.ndim > 1
                else out_pcm.astype(np.float32) / 32768.0
            )

            # Zero hard clipping above 0 dBFS (alimiter caps <= 0.95)
            peak = float(np.max(np.abs(mono)))
            self.assertLessEqual(peak, 0.98)

            # Compare RMS during bed+speech (0.5s..1.5s) vs narration-only after bed ends (2.5s..3.5s)
            seg_both = mono[int(0.5 * sr) : int(1.5 * sr)]
            seg_after = mono[int(2.5 * sr) : int(3.5 * sr)]
            rms_both = float(np.sqrt(np.mean(seg_both**2)))
            rms_after = float(np.sqrt(np.mean(seg_after**2)))
            db_diff = abs(20.0 * math.log10(max(rms_both, 1e-9) / max(rms_after, 1e-9)))
            self.assertLessEqual(
                db_diff,
                0.5,
                f"Narration RMS jumped by {db_diff:.2f} dB when bed ended (expected <= 0.5 dB)",
            )

            # 2) Loud speech + loud bed peak headroom check (alimiter prevents hard clipping)
            hot_narr_wav = os.path.join(tmpdir, "hot_narr.wav")
            hot_bed_wav = os.path.join(tmpdir, "hot_bed.wav")
            hot_mixed_wav = os.path.join(tmpdir, "hot_mixed.wav")
            t_short = np.linspace(0.0, 1.5, int(sr * 1.5), endpoint=False, dtype=np.float32)
            wavfile.write(
                hot_narr_wav,
                sr,
                (0.85 * np.sin(2.0 * np.pi * 440.0 * t_short) * 32767).astype(np.int16),
            )
            wavfile.write(
                hot_bed_wav,
                sr,
                (0.85 * np.sin(2.0 * np.pi * 440.0 * t_short) * 32767).astype(np.int16),
            )
            rh.mix_narration_over_bed(
                hot_narr_wav,
                hot_bed_wav,
                hot_mixed_wav,
                duration=1.5,
                bed_volume=0.80,
                voice_volume=1.0,
                loop_bed=False,
                ffmpeg_exe=ffmpeg_exe,
            )
            _, hot_pcm = wavfile.read(hot_mixed_wav)
            hot_peak = float(np.max(np.abs(hot_pcm.astype(np.float32) / 32768.0)))
            self.assertLessEqual(hot_peak, 0.98)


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
                np.random.seed(42)
                audio_sfx.build_audio_track([], 1.5, base_out, music_bed_path=None)
                np.random.seed(42)
                audio_sfx.build_audio_track(
                    [], 1.5, missing_out, music_bed_path=os.path.join(tmpdir, "does_not_exist.wav")
                )
                np.random.seed(42)
                audio_sfx.build_audio_track([], 1.5, corrupt_out, music_bed_path=corrupt_bed)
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
                np.random.seed(42)
                rcfs.synthesize_career_audio(timeline, curated_out, music_bed_path=curated_wav)
                self.assertEqual(spy_rhythm.call_count, 0)

                np.random.seed(42)
                rcfs.synthesize_career_audio(timeline, fallback_out, music_bed_path=None)
                np.random.seed(42)
                rcfs.synthesize_career_audio(
                    timeline, missing_out, music_bed_path=os.path.join(tmpdir, "nope.wav")
                )
                self.assertEqual(spy_rhythm.call_count, 2)

            sr_c, d_c = wavfile.read(curated_out)
            _, d_f = wavfile.read(fallback_out)
            _, d_m = wavfile.read(missing_out)
            self.assertEqual(sr_c, rcfs.SAMPLE_RATE)
            self.assertFalse(np.array_equal(d_c, d_f))
            self.assertTrue(np.array_equal(d_f, d_m))


if __name__ == "__main__":
    unittest.main()
