"""Stdlib-only PNG dimension and byte-budget tests for web image assets.

Parses PNG IHDR chunks via struct.unpack so deploy CI verification stays
zero-dependency while guarding against unoptimized logo, favicon, and club
badge regressions.
"""

from __future__ import annotations

import struct
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ASSETS_DIR = REPO_ROOT / "assets"
BADGES_DIR = ASSETS_DIR / "badges"

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

HEADER_LOGO_MAX_BYTES = 15_360
HEADER_LOGO_MAX_HEIGHT = 80
HEADER_LOGO_MAX_WIDTH = 293

FAVICON_EXPECTED_SIZE = (512, 512)
FAVICON_MAX_BYTES = 35_840

BADGE_MAX_WIDTH = 160
BADGE_MAX_HEIGHT = 160
BADGE_MAX_BYTES = 15_360
BADGES_TOTAL_MAX_BYTES = 3_145_728


def read_png_dimensions(path: Path) -> tuple[int, int]:
    """Read (width, height) from a PNG file's IHDR chunk using stdlib struct."""
    with path.open("rb") as f:
        header = f.read(24)
    if len(header) < 24:
        raise AssertionError(f"{path} is truncated ({len(header)} bytes)")
    if header[:8] != PNG_SIGNATURE:
        raise AssertionError(f"{path} does not have a valid PNG signature")
    _length, chunk_type = struct.unpack(">I4s", header[8:16])
    if chunk_type != b"IHDR":
        raise AssertionError(f"{path} first chunk is {chunk_type!r}, expected b'IHDR'")
    width, height = struct.unpack(">II", header[16:24])
    return width, height


class TestWebImageBudgets(unittest.TestCase):
    def test_header_logo_dimensions_and_byte_budget(self):
        logo_path = ASSETS_DIR / "playmaker_header_logo.png"
        self.assertTrue(logo_path.is_file(), f"Missing {logo_path}")
        width, height = read_png_dimensions(logo_path)
        size_bytes = logo_path.stat().st_size

        self.assertLessEqual(
            height,
            HEADER_LOGO_MAX_HEIGHT,
            f"playmaker_header_logo.png height {height}px exceeds {HEADER_LOGO_MAX_HEIGHT}px",
        )
        self.assertLessEqual(
            width,
            HEADER_LOGO_MAX_WIDTH,
            f"playmaker_header_logo.png width {width}px exceeds {HEADER_LOGO_MAX_WIDTH}px",
        )
        self.assertLessEqual(
            size_bytes,
            HEADER_LOGO_MAX_BYTES,
            f"playmaker_header_logo.png is {size_bytes:,} B (max {HEADER_LOGO_MAX_BYTES:,} B)",
        )

    def test_favicon_dimensions_and_byte_budget(self):
        favicon_path = ASSETS_DIR / "favicon.png"
        self.assertTrue(favicon_path.is_file(), f"Missing {favicon_path}")
        dims = read_png_dimensions(favicon_path)
        size_bytes = favicon_path.stat().st_size

        self.assertEqual(
            dims,
            FAVICON_EXPECTED_SIZE,
            f"favicon.png dimensions {dims} must remain {FAVICON_EXPECTED_SIZE} for PWA manifest",
        )
        self.assertLessEqual(
            size_bytes,
            FAVICON_MAX_BYTES,
            f"favicon.png is {size_bytes:,} B (max {FAVICON_MAX_BYTES:,} B)",
        )

    def test_club_badges_dimensions_and_byte_budgets(self):
        self.assertTrue(BADGES_DIR.is_dir(), f"Missing {BADGES_DIR}")
        badge_paths = sorted(BADGES_DIR.glob("*.png"))
        self.assertGreater(len(badge_paths), 0, "Expected club badge PNGs in assets/badges/")

        mystery_origin = BADGES_DIR / "mystery_origin.png"
        self.assertTrue(
            mystery_origin.is_file(), "Missing fallback badge assets/badges/mystery_origin.png"
        )

        oversized_dims: list[str] = []
        oversized_bytes: list[str] = []
        total_bytes = 0

        for badge_path in badge_paths:
            width, height = read_png_dimensions(badge_path)
            size_bytes = badge_path.stat().st_size
            total_bytes += size_bytes

            if width > BADGE_MAX_WIDTH or height > BADGE_MAX_HEIGHT:
                oversized_dims.append(f"{badge_path.name} ({width}x{height})")
            if size_bytes > BADGE_MAX_BYTES:
                oversized_bytes.append(f"{badge_path.name} ({size_bytes:,} B)")

        self.assertEqual(
            oversized_dims,
            [],
            f"Club badges exceed {BADGE_MAX_WIDTH}x{BADGE_MAX_HEIGHT}px: {oversized_dims[:10]}",
        )
        self.assertEqual(
            oversized_bytes,
            [],
            f"Club badges exceed {BADGE_MAX_BYTES:,} B: {oversized_bytes[:10]}",
        )
        self.assertLessEqual(
            total_bytes,
            BADGES_TOTAL_MAX_BYTES,
            f"Total assets/badges/ size is {total_bytes:,} B (max {BADGES_TOTAL_MAX_BYTES:,} B)",
        )


if __name__ == "__main__":
    unittest.main()
