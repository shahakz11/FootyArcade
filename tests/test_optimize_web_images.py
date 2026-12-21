"""Unit tests for scripts/optimize_web_images.py and optimized caching in scripts/badge_manager.py."""

from __future__ import annotations

import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover - local minimal environment without Pillow
    Image = None
    ImageDraw = None


@unittest.skipUnless(Image is not None, "Pillow is required for image optimization tests")
class TestOptimizeWebImages(unittest.TestCase):
    def test_encode_optimized_png_preserves_semi_transparent_alpha(self):
        from scripts.optimize_web_images import encode_optimized_png

        im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        draw = ImageDraw.Draw(im)
        draw.ellipse((8, 8, 56, 56), fill=(30, 180, 90, 255))
        # Semi-transparent halo ring
        draw.ellipse((4, 4, 60, 60), outline=(255, 255, 255, 128), width=2)

        encoded = encode_optimized_png(im, quantize=True)
        with Image.open(io.BytesIO(encoded)) as decoded:
            rgba = decoded.convert("RGBA")
            self.assertEqual(rgba.size, (64, 64))
            # Corner remains fully transparent
            self.assertEqual(rgba.getpixel((0, 0))[3], 0)
            # Center remains opaque
            self.assertEqual(rgba.getpixel((32, 32))[3], 255)
            # Semi-transparent pixels preserved (alpha strictly between 0 and 255)
            alpha_values = set(rgba.getchannel("A").getdata())
            self.assertTrue(
                any(0 < a < 255 for a in alpha_values),
                f"Expected semi-transparent alpha values, got {sorted(alpha_values)}",
            )

    def test_optimize_png_file_skips_when_unchanged_size_and_not_smaller(self):
        from scripts.optimize_web_images import encode_optimized_png, optimize_png_file

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "tiny.png"
            im = Image.new("RGBA", (32, 32), (10, 20, 30, 255))
            initial = encode_optimized_png(im, quantize=True)
            path.write_bytes(initial)

            result = optimize_png_file(path, max_size=(160, 160), quantize=True)
            self.assertTrue(result["skipped"])
            self.assertEqual(path.read_bytes(), initial)

    def test_badge_manager_caches_downloaded_and_procedural_badges_within_160px(self):
        import scripts.badge_manager as bm

        with tempfile.TemporaryDirectory() as tmp:
            # Prepare an oversized 400x300 RGBA crest payload with gradients for mocked download
            big_im = Image.new("RGBA", (400, 300), (0, 0, 0, 0))
            draw = ImageDraw.Draw(big_im)
            for idx in range(0, 120, 2):
                color = ((200 + idx) % 256, (30 + idx * 2) % 256, (40 + idx * 3) % 256, 255)
                draw.ellipse((20 + idx, 20 + idx // 2, 380 - idx, 280 - idx // 2), fill=color)
            raw_buf = io.BytesIO()
            big_im.save(raw_buf, format="PNG")
            raw_payload = raw_buf.getvalue()

            class _FakeResponse:
                def __enter__(self):
                    return self

                def __exit__(self, exc_type, exc, tb):
                    return False

                def read(self):
                    return raw_payload

            bm.clear_badge_cache()
            with (
                mock.patch.object(bm, "BADGES_DIR", tmp),
                mock.patch.object(
                    bm,
                    "load_crest_url_database",
                    return_value={"oversized fc": "https://example.test/crest.png"},
                ),
                mock.patch.object(bm.urllib.request, "urlopen", return_value=_FakeResponse()),
            ):
                returned = bm.get_club_badge("Oversized FC", size=(115, 115))
                self.assertEqual(returned.size, (115, 115))

                cached_file = Path(tmp) / "oversized_fc.png"
                self.assertTrue(cached_file.is_file())
                with Image.open(cached_file) as saved:
                    self.assertLessEqual(saved.width, 160)
                    self.assertLessEqual(saved.height, 160)
                    # Preserves 4:3 aspect ratio (160x120)
                    self.assertEqual(saved.size, (160, 120))
                self.assertLess(cached_file.stat().st_size, len(raw_payload))

            # Procedural fallback requested at 240x240 is cached <= 160x160
            bm.clear_badge_cache()
            with (
                mock.patch.object(bm, "BADGES_DIR", tmp),
                mock.patch.object(bm, "load_crest_url_database", return_value={}),
            ):
                returned_proc = bm.get_club_badge("Unlisted Club", size=(240, 240))
                self.assertEqual(returned_proc.size, (240, 240))

                proc_file = Path(tmp) / "unlisted_club.png"
                self.assertTrue(proc_file.is_file())
                with Image.open(proc_file) as saved_proc:
                    self.assertLessEqual(saved_proc.width, 160)
                    self.assertLessEqual(saved_proc.height, 160)


if __name__ == "__main__":
    unittest.main()
