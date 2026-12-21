#!/usr/bin/env python3
"""Sync self-hosted subsetted Material Symbols Outlined WOFF2 font & manifest.

Downloads the subsetted variable-FILL (`wght,FILL@400,0..1`) WOFF2 binary from
Google Fonts for the exact set of active icons (referenced icons discovered in
the codebase, plus `DYNAMIC_ICONS` and any `--add-icons`) and writes:
  - games/fonts/material-symbols-outlined.woff2
  - src/footy-ui/material-symbols-manifest.json

Uses only the Python standard library.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
FONT_REL_PATH = "games/fonts/material-symbols-outlined.woff2"
MANIFEST_REL_PATH = "src/footy-ui/material-symbols-manifest.json"
FONT_FAMILY = "Material Symbols Outlined"
FONT_AXES = "wght,FILL@400,0..1"
WOFF2_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

# Explicit allowlist of active dynamic icons referenced outside collect_referenced_icons()
# (guides, answer archives, lobby JS, onboarding JS, and league mode JS).
DYNAMIC_ICONS: tuple[str, ...] = (
    "auto_awesome",
    "history",
    "live_tv",
    "rotate_right",
    "timelapse",
    "warning",
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch_subset_woff2(icons: list[str]) -> bytes:
    icon_names = ",".join(sorted(set(icons)))
    css_url = (
        f"https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:{FONT_AXES}"
        f"&icon_names={icon_names}&display=block"
    )
    req = urllib.request.Request(css_url, headers={"User-Agent": WOFF2_USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        css_text = resp.read().decode("utf-8")

    match = re.search(
        r"url\((https://fonts\.gstatic\.com/[^)]+)\)\s+format\(['\"]woff2['\"]\)", css_text
    )
    if not match:
        raise RuntimeError(f"Could not locate WOFF2 URL in Google Fonts CSS2 response:\n{css_text}")

    woff2_url = match.group(1)
    woff2_req = urllib.request.Request(woff2_url, headers={"User-Agent": WOFF2_USER_AGENT})
    with urllib.request.urlopen(woff2_req, timeout=30) as resp:
        woff2_bytes = resp.read()

    if not woff2_bytes.startswith(b"wOF2"):
        raise RuntimeError("Downloaded font payload does not have valid WOFF2 header (wOF2).")
    return woff2_bytes


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--add-icons",
        default="",
        help="Comma-separated additional icon names to include in the subset.",
    )
    args = parser.parse_args()

    manifest_path = ROOT_DIR / MANIFEST_REL_PATH
    font_path = ROOT_DIR / FONT_REL_PATH

    icons: set[str] = set(DYNAMIC_ICONS)

    if args.add_icons.strip():
        icons.update(name.strip() for name in args.add_icons.split(",") if name.strip())

    # Build exact active icon set from codebase scanner + dynamic allowlist
    sys.path.insert(0, str(ROOT_DIR))
    from tests.test_material_symbols_subset import collect_referenced_icons

    icons.update(collect_referenced_icons(str(ROOT_DIR)))

    sorted_icons = sorted(icons)
    woff2_bytes = fetch_subset_woff2(sorted_icons)

    os.makedirs(font_path.parent, exist_ok=True)
    font_path.write_bytes(woff2_bytes)

    manifest = {
        "family": FONT_FAMILY,
        "axes": FONT_AXES,
        "font_path": FONT_REL_PATH,
        "sha256": sha256_bytes(woff2_bytes),
        "bytes": len(woff2_bytes),
        "icons": sorted_icons,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(
        f"✓ Wrote {FONT_REL_PATH} ({len(woff2_bytes)} bytes, {len(sorted_icons)} icons, sha256={manifest['sha256'][:12]}...)"
    )
    print(f"✓ Wrote {MANIFEST_REL_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
