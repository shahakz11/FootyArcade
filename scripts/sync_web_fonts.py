#!/usr/bin/env python3
"""Sync self-hosted subsetted Barlow Condensed & Plus Jakarta Sans WOFF2 fonts & manifest.

Subsets the OFL TTF source fonts in ``assets/fonts/`` into Latin + Latin-Extended
WOFF2 binaries in ``games/fonts/`` and writes ``src/footy-ui/web-fonts-manifest.json``
following the ``scripts/sync_material_symbols_font.py`` manifest pattern.

Requires ``fonttools`` and ``brotli`` (``pip install fonttools brotli``).
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
MANIFEST_REL_PATH = "src/footy-ui/web-fonts-manifest.json"

# Latin + Latin-1 Supplement + Latin Extended-A + Romanian comma-below + common punctuation.
# Preserves all English, Spanish, Portuguese, and European footballer diacritics.
UNICODE_RANGE = (
    "U+0020-007E,U+00A0-00FF,U+0100-017F,U+0218-021B,U+2010-2026,U+20AC,U+2122,U+2190-2193"
)

# Max combined byte budget for critical above-the-fold preloaded WOFF2 faces (120 KB).
MAX_CRITICAL_PRELOAD_BYTES = 120 * 1024

FONT_SPECS: tuple[dict[str, object], ...] = (
    {
        "id": "barlow-condensed-700",
        "family": "Barlow Condensed",
        "weight": "400 700",
        "style": "normal",
        "source_ttf": "assets/fonts/BarlowCondensed-Bold.ttf",
        "font_path": "games/fonts/barlow-condensed-700.woff2",
        "preload": True,
    },
    {
        "id": "barlow-condensed-700-italic",
        "family": "Barlow Condensed",
        "weight": "400 700",
        "style": "italic",
        "source_ttf": "assets/fonts/BarlowCondensed-BoldItalic.ttf",
        "font_path": "games/fonts/barlow-condensed-700-italic.woff2",
        "preload": True,
    },
    {
        "id": "barlow-condensed-800",
        "family": "Barlow Condensed",
        "weight": "800",
        "style": "normal",
        "source_ttf": "assets/fonts/BarlowCondensed-ExtraBold.ttf",
        "font_path": "games/fonts/barlow-condensed-800.woff2",
        "preload": False,
    },
    {
        "id": "barlow-condensed-800-italic",
        "family": "Barlow Condensed",
        "weight": "800",
        "style": "italic",
        "source_ttf": "assets/fonts/BarlowCondensed-ExtraBoldItalic.ttf",
        "font_path": "games/fonts/barlow-condensed-800-italic.woff2",
        "preload": False,
    },
    {
        "id": "plus-jakarta-sans-400",
        "family": "Plus Jakarta Sans",
        "weight": "400",
        "style": "normal",
        "source_ttf": "assets/fonts/PlusJakartaSans-Regular.ttf",
        "font_path": "games/fonts/plus-jakarta-sans-400.woff2",
        "preload": True,
    },
    {
        "id": "plus-jakarta-sans-600",
        "family": "Plus Jakarta Sans",
        "weight": "600",
        "style": "normal",
        "source_ttf": "assets/fonts/PlusJakartaSans-SemiBold.ttf",
        "font_path": "games/fonts/plus-jakarta-sans-600.woff2",
        "preload": False,
    },
    {
        "id": "plus-jakarta-sans-700",
        "family": "Plus Jakarta Sans",
        "weight": "700",
        "style": "normal",
        "source_ttf": "assets/fonts/PlusJakartaSans-Bold.ttf",
        "font_path": "games/fonts/plus-jakarta-sans-700.woff2",
        "preload": True,
    },
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def subset_ttf_to_woff2(src_path: Path, out_path: Path) -> bytes:
    from fontTools.subset import main as subset_main

    os.makedirs(out_path.parent, exist_ok=True)
    subset_main(
        [
            str(src_path),
            f"--output-file={out_path}",
            "--flavor=woff2",
            f"--unicodes={UNICODE_RANGE}",
            "--layout-features=kern,liga,calt",
            "--no-hinting",
            "--desubroutinize",
        ]
    )
    woff2_bytes = out_path.read_bytes()
    if not woff2_bytes.startswith(b"wOF2"):
        raise RuntimeError(f"Generated font {out_path} does not have valid WOFF2 header (wOF2).")
    return woff2_bytes


def main() -> int:
    manifest_fonts: list[dict[str, object]] = []
    total_bytes = 0
    critical_bytes = 0

    for spec in FONT_SPECS:
        src_path = ROOT_DIR / str(spec["source_ttf"])
        out_path = ROOT_DIR / str(spec["font_path"])
        if not src_path.is_file():
            raise FileNotFoundError(f"Missing source TTF font: {src_path}")

        woff2_bytes = subset_ttf_to_woff2(src_path, out_path)
        size = len(woff2_bytes)
        total_bytes += size
        if spec["preload"]:
            critical_bytes += size

        entry = {
            "id": spec["id"],
            "family": spec["family"],
            "weight": spec["weight"],
            "style": spec["style"],
            "source_ttf": spec["source_ttf"],
            "font_path": spec["font_path"],
            "preload": spec["preload"],
            "bytes": size,
            "sha256": sha256_bytes(woff2_bytes),
        }
        manifest_fonts.append(entry)
        print(f"✓ Wrote {spec['font_path']} ({size} bytes, sha256={entry['sha256'][:12]}...)")

    if critical_bytes > MAX_CRITICAL_PRELOAD_BYTES:
        raise RuntimeError(
            f"Critical preloaded WOFF2 payload ({critical_bytes} bytes) exceeds "
            f"MAX_CRITICAL_PRELOAD_BYTES ({MAX_CRITICAL_PRELOAD_BYTES} bytes)."
        )

    manifest = {
        "unicode_range": UNICODE_RANGE,
        "total_bytes": total_bytes,
        "critical_preload_bytes": critical_bytes,
        "max_critical_preload_bytes": MAX_CRITICAL_PRELOAD_BYTES,
        "fonts": manifest_fonts,
    }
    manifest_path = ROOT_DIR / MANIFEST_REL_PATH
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(
        f"✓ Wrote {MANIFEST_REL_PATH} (total={total_bytes} B, critical_preload={critical_bytes} B)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
