#!/usr/bin/env python3
"""Resize and optimize static web PNG assets in place using Pillow.

Optimizes:
- assets/playmaker_header_logo.png -> 293x80 px (2x+ DPR for 24-36px CSS height)
- assets/favicon.png -> preserved at 512x512 px for PWA manifest compliance
- assets/badges/*.png -> fit within 160x160 px preserving aspect ratio & alpha
"""

from __future__ import annotations

import argparse
import io
from collections.abc import Sequence
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent

HEADER_LOGO_REL = Path("assets/playmaker_header_logo.png")
HEADER_LOGO_TARGET_SIZE: tuple[int, int] = (293, 80)

FAVICON_REL = Path("assets/favicon.png")

BADGES_DIR_REL = Path("assets/badges")
BADGE_MAX_SIZE: tuple[int, int] = (160, 160)


def _has_meaningful_alpha(img: Image.Image) -> bool:
    """Return True if the image has an alpha channel with any non-opaque pixel."""
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img if img.mode == "RGBA" else img.convert("RGBA")
        alpha_min, _ = rgba.getchannel("A").getextrema()
        return alpha_min < 255
    return False


def encode_optimized_png(img: Image.Image, *, quantize: bool = True, colors: int = 256) -> bytes:
    """Encode a PIL Image as an optimized PNG, preserving full 8-bit alpha transparency.

    When `quantize=True`, encodes both a palette-quantized variant (using FASTOCTREE for
    RGBA images so semi-transparent edges retain full 8-bit alpha without dark halos) and
    a non-quantized optimized PNG, returning whichever byte representation is smaller.
    """
    has_alpha = _has_meaningful_alpha(img)
    working = img.convert("RGBA") if has_alpha else img.convert("RGB")

    # Baseline lossless optimized PNG
    raw_buf = io.BytesIO()
    working.save(raw_buf, format="PNG", optimize=True, compress_level=9)
    best_bytes = raw_buf.getvalue()

    if not quantize:
        return best_bytes

    quantized = working.quantize(
        colors=colors,
        method=Image.Quantize.FASTOCTREE,
        dither=Image.Dither.NONE,
    )
    quant_buf = io.BytesIO()
    quantized.save(quant_buf, format="PNG", optimize=True, compress_level=9)
    quant_bytes = quant_buf.getvalue()

    if len(quant_bytes) < len(best_bytes):
        return quant_bytes
    return best_bytes


def save_optimized_badge(
    img: Image.Image,
    output_path: Path | str,
    max_size: tuple[int, int] = BADGE_MAX_SIZE,
) -> tuple[int, int]:
    """Resize a badge image to fit within `max_size` and save an optimized PNG with alpha."""
    working = img.convert("RGBA").copy()
    if working.width > max_size[0] or working.height > max_size[1]:
        working.thumbnail(max_size, Image.Resampling.LANCZOS)

    encoded = encode_optimized_png(working, quantize=True)
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(encoded)
    return working.size


def optimize_png_file(
    path: Path,
    *,
    target_size: tuple[int, int] | None = None,
    max_size: tuple[int, int] | None = None,
    quantize: bool = True,
    dry_run: bool = False,
) -> dict[str, object]:
    """Resize (if needed) and optimize a single PNG file in place.

    Skips overwriting the file if its dimensions did not change and the re-encoded PNG
    is not smaller than the original file on disk.
    """
    orig_bytes = path.stat().st_size

    with Image.open(path) as raw_im:
        orig_size = raw_im.size
        has_alpha = _has_meaningful_alpha(raw_im)
        working = raw_im.convert("RGBA") if has_alpha else raw_im.convert("RGB")

    resized = False
    if target_size is not None and working.size != target_size:
        working = working.resize(target_size, Image.Resampling.LANCZOS)
        resized = True
    elif max_size is not None and (working.width > max_size[0] or working.height > max_size[1]):
        working.thumbnail(max_size, Image.Resampling.LANCZOS)
        resized = True

    new_bytes_data = encode_optimized_png(working, quantize=quantize)
    new_bytes = len(new_bytes_data)

    # Skip replacing when dimensions are unchanged and re-encoding does not save bytes
    skipped = (not resized) and (new_bytes >= orig_bytes)
    if not skipped and not dry_run:
        path.write_bytes(new_bytes_data)

    return {
        "path": path,
        "orig_size": orig_size,
        "new_size": orig_size if skipped else working.size,
        "orig_bytes": orig_bytes,
        "new_bytes": orig_bytes if skipped else new_bytes,
        "resized": resized,
        "skipped": skipped,
    }


def optimize_web_assets(repo_root: Path = REPO_ROOT, *, dry_run: bool = False) -> list[dict]:
    """Optimize header logo, favicon, and all club badges under `repo_root/assets/`."""
    results: list[dict] = []

    header_logo = repo_root / HEADER_LOGO_REL
    if header_logo.is_file():
        results.append(
            optimize_png_file(
                header_logo,
                target_size=HEADER_LOGO_TARGET_SIZE,
                quantize=True,
                dry_run=dry_run,
            )
        )

    favicon = repo_root / FAVICON_REL
    if favicon.is_file():
        results.append(
            optimize_png_file(
                favicon,
                target_size=None,
                max_size=None,
                quantize=True,
                dry_run=dry_run,
            )
        )

    badges_dir = repo_root / BADGES_DIR_REL
    if badges_dir.is_dir():
        for badge_path in sorted(badges_dir.glob("*.png")):
            results.append(
                optimize_png_file(
                    badge_path,
                    max_size=BADGE_MAX_SIZE,
                    quantize=True,
                    dry_run=dry_run,
                )
            )

    return results


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Resize and optimize Playmaker header logo, favicon, and club badge PNGs."
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Path to repository root (defaults to parent of scripts/).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Compute savings without overwriting PNG files on disk.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    results = optimize_web_assets(repo_root=args.repo_root, dry_run=args.dry_run)

    total_before = sum(int(r["orig_bytes"]) for r in results)
    total_after = sum(int(r["new_bytes"]) for r in results)
    updated = sum(1 for r in results if not r["skipped"])
    skipped = sum(1 for r in results if r["skipped"])
    saved = total_before - total_after
    pct = (saved / total_before * 100.0) if total_before else 0.0

    mode = "DRY-RUN" if args.dry_run else "OPTIMIZED"
    print(
        f"[optimize_web_images] {mode}: {len(results)} files "
        f"({updated} updated, {skipped} skipped) | "
        f"{total_before:,} B -> {total_after:,} B (saved {saved:,} B / {pct:.1f}%)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
