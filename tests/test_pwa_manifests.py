"""Unit tests for bilingual PWA manifests, dedicated icons, screenshots, and Spanish HTML links.

Uses only the Python 3.10+ standard library so it runs inside scripts/verify_ci.py
(compile_and_stage) without optional Pillow/Playwright dependencies.
"""

from __future__ import annotations

import fnmatch
import gzip
import json
import re
import struct
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urljoin, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
# Aligned with tests/test_sharded_catalogs_and_assets.py (EN + ES + PT offline/manifest/shell).
MAX_PRECACHE_GZIP_BYTES = 175 * 1024  # 179,200 bytes
LIGHT_LUMINANCE_THRESHOLD = 128.0
MIN_LIGHT_MEAN_LUMINANCE = 150.0
MIN_LIGHT_CORNER_LUMINANCE = 180.0
MAX_DARK_MEAN_LUMINANCE = 100.0
MAX_DARK_CORNER_LUMINANCE = 80.0


def _read_png_dimensions(path: Path) -> tuple[int, int]:
    """Read (width, height) from a PNG file's IHDR chunk using stdlib only."""
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        raise AssertionError(f"{path} is not a valid PNG file")
    width, height = struct.unpack(">II", data[16:24])
    return width, height


def _hex_color_luminance(hex_color: str) -> float:
    """Compute Rec. 709 perceived luminance (0..255) for a #RRGGBB hex string."""
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        raise AssertionError(f"Expected 6-digit hex color, got {hex_color!r}")
    r = int(cleaned[0:2], 16)
    g = int(cleaned[2:4], 16)
    b = int(cleaned[4:6], 16)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _paeth_predictor(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _decode_png_rgb_scanlines(data: bytes, source: str = "<bytes>") -> tuple[int, int, list[bytes]]:
    """Decode an 8-bit non-interlaced RGB, RGBA, or PLTE PNG into RGB scanlines using stdlib only."""
    if len(data) < 33 or data[:8] != PNG_SIGNATURE:
        raise AssertionError(f"{source} is not a valid PNG file")

    pos = 8
    width = height = bit_depth = color_type = interlace = -1
    palette: bytes | None = None
    idat_parts: list[bytes] = []

    while pos + 12 <= len(data):
        length, chunk_type = struct.unpack(">I4s", data[pos : pos + 8])
        chunk_start = pos + 8
        chunk_end = chunk_start + length
        if chunk_end + 4 > len(data):
            raise AssertionError(f"{source} has truncated {chunk_type!r} chunk")
        chunk_data = data[chunk_start:chunk_end]
        pos = chunk_end + 4

        if chunk_type == b"IHDR":
            if length != 13:
                raise AssertionError(f"{source} has invalid IHDR length {length}")
            width, height, bit_depth, color_type, compression, filter_method, interlace = (
                struct.unpack(">IIBBBBB", chunk_data)
            )
            if compression != 0 or filter_method != 0:
                raise AssertionError(
                    f"{source} uses unsupported PNG compression/filter ({compression}, {filter_method})"
                )
        elif chunk_type == b"PLTE":
            palette = chunk_data
        elif chunk_type == b"IDAT":
            idat_parts.append(chunk_data)
        elif chunk_type == b"IEND":
            break

    if width <= 0 or height <= 0:
        raise AssertionError(f"{source} missing valid IHDR dimensions")
    if bit_depth != 8:
        raise AssertionError(f"{source} has unsupported bit depth {bit_depth} (expected 8)")
    if interlace != 0:
        raise AssertionError(f"{source} uses interlaced PNG encoding (unsupported)")
    if color_type not in (2, 3, 6):
        raise AssertionError(
            f"{source} has unsupported color_type={color_type} (expected 2=RGB, 3=PLTE, or 6=RGBA)"
        )
    if color_type == 3 and (palette is None or len(palette) % 3 != 0 or len(palette) == 0):
        raise AssertionError(f"{source} is indexed (PLTE) but missing a valid PLTE chunk")

    bpp = {2: 3, 3: 1, 6: 4}[color_type]
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_parts))
    expected_len = height * (1 + stride)
    if len(raw) != expected_len:
        raise AssertionError(
            f"{source} decompressed IDAT length {len(raw)} != expected {expected_len}"
        )

    prev_row = bytearray(stride)
    rgb_rows: list[bytes] = []
    offset = 0

    for _y in range(height):
        filter_type = raw[offset]
        offset += 1
        scanline = raw[offset : offset + stride]
        offset += stride

        if filter_type == 0:
            recon = bytearray(scanline)
        elif filter_type == 1:
            recon = bytearray(scanline)
            for i in range(bpp, stride):
                recon[i] = (recon[i] + recon[i - bpp]) & 0xFF
        elif filter_type == 2:
            recon = bytearray(stride)
            for i in range(stride):
                recon[i] = (scanline[i] + prev_row[i]) & 0xFF
        elif filter_type == 3:
            recon = bytearray(stride)
            for i in range(bpp):
                recon[i] = (scanline[i] + (prev_row[i] >> 1)) & 0xFF
            for i in range(bpp, stride):
                recon[i] = (scanline[i] + ((recon[i - bpp] + prev_row[i]) >> 1)) & 0xFF
        elif filter_type == 4:
            recon = bytearray(stride)
            for i in range(bpp):
                recon[i] = (scanline[i] + _paeth_predictor(0, prev_row[i], 0)) & 0xFF
            for i in range(bpp, stride):
                recon[i] = (
                    scanline[i] + _paeth_predictor(recon[i - bpp], prev_row[i], prev_row[i - bpp])
                ) & 0xFF
        else:
            raise AssertionError(f"{source} has invalid PNG filter type {filter_type}")

        prev_row = recon

        if color_type == 2:
            rgb_rows.append(bytes(recon))
        elif color_type == 6:
            rgb_row = bytearray(width * 3)
            rgb_row[0::3] = recon[0::4]
            rgb_row[1::3] = recon[1::4]
            rgb_row[2::3] = recon[2::4]
            rgb_rows.append(bytes(rgb_row))
        else:
            assert palette is not None
            rgb_row = bytearray(width * 3)
            out_idx = 0
            for idx in recon:
                p_off = idx * 3
                rgb_row[out_idx : out_idx + 3] = palette[p_off : p_off + 3]
                out_idx += 3
            rgb_rows.append(bytes(rgb_row))

    return width, height, rgb_rows


def _compute_png_luminance_stats(path: Path) -> tuple[float, float]:
    """Return ``(mean_luminance, corner_luminance)`` on a 0..255 Rec. 709 scale."""
    width, height, rgb_rows = _decode_png_rgb_scanlines(path.read_bytes(), source=str(path))

    # Sample up to ~20,000 evenly distributed pixels across the image for fast, exact polarity checks.
    step_y = max(1, height // 140)
    step_x = max(1, width // 140)
    lum_sum = 0.0
    sample_count = 0

    for y in range(0, height, step_y):
        row = rgb_rows[y]
        for x in range(0, width, step_x):
            off = x * 3
            lum_sum += 0.2126 * row[off] + 0.7152 * row[off + 1] + 0.0722 * row[off + 2]
            sample_count += 1

    mean_luminance = lum_sum / sample_count

    # Average a 4x4 patch in each of the four corners to verify canvas background polarity.
    patch_w = min(4, width)
    patch_h = min(4, height)
    corner_origins = (
        (0, 0),
        (width - patch_w, 0),
        (0, height - patch_h),
        (width - patch_w, height - patch_h),
    )
    corner_sum = 0.0
    corner_count = 0
    for cx, cy in corner_origins:
        for dy in range(patch_h):
            row = rgb_rows[cy + dy]
            for dx in range(patch_w):
                off = (cx + dx) * 3
                corner_sum += 0.2126 * row[off] + 0.7152 * row[off + 1] + 0.0722 * row[off + 2]
                corner_count += 1

    corner_luminance = corner_sum / corner_count
    return mean_luminance, corner_luminance


def _resolve_manifest_asset(manifest_url: str, src: str) -> Path:
    """Resolve a manifest-relative or root-relative asset URL to a repo file path."""
    resolved = urlparse(urljoin(manifest_url, src))
    rel = resolved.path.lstrip("/")
    return REPO_ROOT / rel


def _load_firebase_redirect_sources() -> list[str]:
    fb_config = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
    return [
        r["source"] for r in fb_config.get("hosting", {}).get("redirects", []) if r.get("source")
    ]


def _matches_firebase_redirect(path: str, redirect_sources: list[str]) -> str | None:
    for source in redirect_sources:
        if source.endswith("/**"):
            if path.startswith(source[:-2]):
                return source
        elif "*" in source or "?" in source:
            if fnmatch.fnmatch(path, source):
                return source
        elif path == source:
            return source
    return None


class TestPwaManifests(unittest.TestCase):
    """Verify English, Spanish, and Portuguese PWA manifests, assets, redirects, and precache budget."""

    MANIFEST_SPECS = (
        {
            "rel_path": "manifest.json",
            "url": "https://playmaker.best/manifest.json",
            "expected_id": "/",
            "expected_start_url": "/?utm_source=pwa&utm_medium=homescreen",
            "expected_scope": "/",
            "expected_lang": "en",
            "shortcut_prefix": "/games/",
        },
        {
            "rel_path": "es/manifest.json",
            "url": "https://playmaker.best/es/manifest.json",
            "expected_id": "/es/",
            "expected_start_url": "/es/?utm_source=pwa&utm_medium=homescreen",
            "expected_scope": "/es/",
            "expected_lang": "es",
            "shortcut_prefix": "/es/games/",
        },
        {
            "rel_path": "pt/manifest.json",
            "url": "https://playmaker.best/pt/manifest.json",
            "expected_id": "/pt/",
            "expected_start_url": "/pt/?utm_source=pwa&utm_medium=homescreen",
            "expected_scope": "/pt/",
            "expected_lang": "pt-BR",
            "shortcut_prefix": "/pt/games/",
        },
    )

    def test_manifests_core_fields_and_localization(self) -> None:
        """Both manifests define explicit id, start_url, scope, lang, and #f8fafc colors."""
        names = set()
        descriptions = set()
        for spec in self.MANIFEST_SPECS:
            path = REPO_ROOT / spec["rel_path"]
            self.assertTrue(path.is_file(), f"Missing manifest: {spec['rel_path']}")
            manifest = json.loads(path.read_text(encoding="utf-8"))

            self.assertEqual(manifest.get("id"), spec["expected_id"], spec["rel_path"])
            self.assertEqual(
                manifest.get("start_url"), spec["expected_start_url"], spec["rel_path"]
            )
            self.assertEqual(manifest.get("scope"), spec["expected_scope"], spec["rel_path"])
            self.assertEqual(manifest.get("lang"), spec["expected_lang"], spec["rel_path"])
            self.assertEqual(manifest.get("theme_color"), "#f8fafc", spec["rel_path"])
            self.assertEqual(manifest.get("background_color"), "#f8fafc", spec["rel_path"])
            self.assertEqual(manifest.get("display"), "standalone", spec["rel_path"])
            self.assertTrue(manifest.get("name"), f"Missing name in {spec['rel_path']}")
            self.assertTrue(manifest.get("short_name"), f"Missing short_name in {spec['rel_path']}")
            self.assertTrue(
                manifest.get("description"), f"Missing description in {spec['rel_path']}"
            )

            names.add(manifest["name"])
            descriptions.add(manifest["description"])

        self.assertEqual(
            len(names),
            len(self.MANIFEST_SPECS),
            "English, Spanish, and Portuguese manifests must have localized names",
        )
        self.assertEqual(
            len(descriptions),
            len(self.MANIFEST_SPECS),
            "English, Spanish, and Portuguese manifests must have localized descriptions",
        )

    def test_separate_any_and_maskable_icons_with_valid_png_dimensions(self) -> None:
        """Icons separate 'any' and 'maskable' purposes, use dedicated maskable files, and match PNG IHDR dimensions."""
        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            icons = manifest.get("icons", [])
            self.assertGreaterEqual(len(icons), 4, f"Expected >=4 icons in {spec['rel_path']}")

            any_sizes: set[str] = set()
            maskable_sizes: set[str] = set()
            any_srcs: set[Path] = set()
            maskable_srcs: set[Path] = set()

            for icon in icons:
                purpose = icon.get("purpose", "")
                self.assertIn(
                    purpose,
                    ("any", "maskable"),
                    f"Combined or invalid icon purpose {purpose!r} in {spec['rel_path']}",
                )
                self.assertEqual(
                    icon.get("type"), "image/png", f"Non-PNG icon in {spec['rel_path']}"
                )

                asset_path = _resolve_manifest_asset(spec["url"], icon["src"])
                self.assertTrue(
                    asset_path.is_file(),
                    f"Missing icon file {icon['src']} ({asset_path}) referenced by {spec['rel_path']}",
                )
                width, height = _read_png_dimensions(asset_path)
                self.assertEqual(
                    f"{width}x{height}",
                    icon.get("sizes"),
                    f"Icon {icon['src']} in {spec['rel_path']} declares {icon.get('sizes')} but PNG is {width}x{height}",
                )

                if purpose == "any":
                    any_sizes.add(icon["sizes"])
                    any_srcs.add(asset_path.resolve())
                else:
                    maskable_sizes.add(icon["sizes"])
                    maskable_srcs.add(asset_path.resolve())
                    self.assertIn(
                        "maskable",
                        asset_path.name,
                        f"Maskable icon {icon['src']} should use a dedicated maskable file",
                    )

            for required_size in ("192x192", "512x512", "1024x1024"):
                self.assertIn(
                    required_size,
                    any_sizes,
                    f"Missing {required_size} 'any' icon in {spec['rel_path']}",
                )
            for required_size in ("192x192", "512x512"):
                self.assertIn(
                    required_size,
                    maskable_sizes,
                    f"Missing {required_size} 'maskable' icon in {spec['rel_path']}",
                )
            self.assertTrue(
                any_srcs.isdisjoint(maskable_srcs),
                f"'any' and 'maskable' icons must reference distinct files in {spec['rel_path']}",
            )

    def test_shortcuts_targets_localized_and_redirect_free(self) -> None:
        """All manifests define 4 localized shortcuts in canonical order whose targets exist and avoid firebase.json redirects."""
        redirect_sources = _load_firebase_redirect_sources()
        expected_shortcut_ids = ["top_transfers", "player_chain", "linem_up", "club_connect"]

        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            start_resolved = urlparse(urljoin(spec["url"], manifest["start_url"]))
            self.assertIsNone(
                _matches_firebase_redirect(start_resolved.path, redirect_sources),
                f"{spec['rel_path']} start_url hits a firebase.json redirect",
            )

            shortcuts = manifest.get("shortcuts", [])
            self.assertEqual(
                len(shortcuts),
                len(expected_shortcut_ids),
                f"Expected {len(expected_shortcut_ids)} shortcuts in {spec['rel_path']}",
            )
            if spec["rel_path"] == "pt/manifest.json":
                self.assertEqual(
                    [sc.get("name") for sc in shortcuts],
                    [
                        "Top Transferências",
                        "Cadeia de Jogadores",
                        "Escalação",
                        "Conexão de Clubes",
                    ],
                )

            shortcut_game_ids = []
            for sc in shortcuts:
                self.assertTrue(sc.get("name"), f"Shortcut missing name in {spec['rel_path']}")
                self.assertTrue(
                    sc.get("short_name"), f"Shortcut missing short_name in {spec['rel_path']}"
                )
                url = sc.get("url", "")
                self.assertTrue(
                    url.startswith(spec["shortcut_prefix"]),
                    f"Shortcut URL {url!r} in {spec['rel_path']} must start with {spec['shortcut_prefix']!r}",
                )
                resolved = urlparse(urljoin(spec["url"], url))
                query = parse_qs(resolved.query)
                game_id = Path(resolved.path).stem
                shortcut_game_ids.append(game_id)
                self.assertEqual(
                    query.get("utm_source"),
                    ["pwa"],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_source=pwa",
                )
                self.assertEqual(
                    query.get("utm_medium"),
                    ["shortcut"],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_medium=shortcut",
                )
                self.assertEqual(
                    query.get("utm_content"),
                    [game_id],
                    f"Shortcut {url!r} in {spec['rel_path']} missing utm_content={game_id}",
                )
                matched = _matches_firebase_redirect(resolved.path, redirect_sources)
                self.assertIsNone(
                    matched,
                    f"Shortcut {url!r} in {spec['rel_path']} hits firebase.json redirect {matched!r}",
                )
                target_file = REPO_ROOT / resolved.path.lstrip("/")
                self.assertTrue(
                    target_file.is_file(),
                    f"Shortcut target {url!r} ({target_file}) does not exist on disk",
                )
                sc_icons = sc.get("icons", [])
                self.assertGreaterEqual(len(sc_icons), 1, f"Shortcut {url!r} missing icons")
                for sc_icon in sc_icons:
                    sc_icon_path = _resolve_manifest_asset(spec["url"], sc_icon["src"])
                    self.assertTrue(
                        sc_icon_path.is_file(), f"Missing shortcut icon {sc_icon['src']}"
                    )
                    w, h = _read_png_dimensions(sc_icon_path)
                    self.assertEqual(f"{w}x{h}", sc_icon.get("sizes"))

            self.assertEqual(
                shortcut_game_ids,
                expected_shortcut_ids,
                f"Shortcut order/IDs mismatch in {spec['rel_path']}",
            )

    def test_screenshots_narrow_and_wide_under_assets_pwa(self) -> None:
        """Both manifests provide valid narrow and wide PNG screenshots matching manifest theme polarity."""
        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            bg_color = manifest["background_color"]
            bg_luminance = _hex_color_luminance(bg_color)
            expect_light = bg_luminance >= LIGHT_LUMINANCE_THRESHOLD

            screenshots = manifest.get("screenshots", [])
            self.assertGreaterEqual(
                len(screenshots), 2, f"Expected >=2 screenshots in {spec['rel_path']}"
            )

            form_factors: set[str] = set()
            for shot in screenshots:
                ff = shot.get("form_factor")
                self.assertIn(
                    ff, ("narrow", "wide"), f"Invalid form_factor {ff!r} in {spec['rel_path']}"
                )
                form_factors.add(ff)
                self.assertEqual(shot.get("type"), "image/png")

                asset_path = _resolve_manifest_asset(spec["url"], shot["src"])
                self.assertTrue(asset_path.is_file(), f"Missing screenshot {shot['src']}")
                rel = asset_path.relative_to(REPO_ROOT).as_posix()
                self.assertTrue(
                    rel.startswith("assets/pwa/"),
                    f"Screenshot {rel} must live under assets/pwa/",
                )
                width, height = _read_png_dimensions(asset_path)
                self.assertEqual(f"{width}x{height}", shot.get("sizes"))
                if ff == "narrow":
                    self.assertGreaterEqual(
                        height, width, f"Narrow screenshot {rel} should be portrait"
                    )
                else:
                    self.assertGreater(width, height, f"Wide screenshot {rel} should be landscape")

                mean_lum, corner_lum = _compute_png_luminance_stats(asset_path)
                if expect_light:
                    self.assertGreaterEqual(
                        mean_lum,
                        MIN_LIGHT_MEAN_LUMINANCE,
                        f"Screenshot {rel} mean luminance ({mean_lum:.1f}) is too dark for "
                        f"light manifest background_color {bg_color} (expected >= {MIN_LIGHT_MEAN_LUMINANCE})",
                    )
                    self.assertGreaterEqual(
                        corner_lum,
                        MIN_LIGHT_CORNER_LUMINANCE,
                        f"Screenshot {rel} corner luminance ({corner_lum:.1f}) is too dark for "
                        f"light manifest background_color {bg_color} (expected >= {MIN_LIGHT_CORNER_LUMINANCE})",
                    )
                else:
                    self.assertLessEqual(
                        mean_lum,
                        MAX_DARK_MEAN_LUMINANCE,
                        f"Screenshot {rel} mean luminance ({mean_lum:.1f}) is too light for "
                        f"dark manifest background_color {bg_color} (expected <= {MAX_DARK_MEAN_LUMINANCE})",
                    )
                    self.assertLessEqual(
                        corner_lum,
                        MAX_DARK_CORNER_LUMINANCE,
                        f"Screenshot {rel} corner luminance ({corner_lum:.1f}) is too light for "
                        f"dark manifest background_color {bg_color} (expected <= {MAX_DARK_CORNER_LUMINANCE})",
                    )

            self.assertEqual(
                form_factors,
                {"narrow", "wide"},
                f"Missing narrow/wide screenshot in {spec['rel_path']}",
            )

    def test_capture_script_specs_cover_all_manifest_screenshots(self) -> None:
        """scripts/capture_pwa_screenshots.py CAPTURE_SPECS covers every manifest screenshot filename and dimension."""
        from scripts.capture_pwa_screenshots import CAPTURE_SPECS

        manifest_shots: set[tuple[str, int, int]] = set()
        for spec in self.MANIFEST_SPECS:
            manifest = json.loads((REPO_ROOT / spec["rel_path"]).read_text(encoding="utf-8"))
            for shot in manifest.get("screenshots", []):
                asset_path = _resolve_manifest_asset(spec["url"], shot["src"])
                w_str, h_str = str(shot["sizes"]).split("x", 1)
                manifest_shots.add((asset_path.name, int(w_str), int(h_str)))

        script_shots = {(spec.filename, spec.width, spec.height) for spec in CAPTURE_SPECS}
        self.assertEqual(
            script_shots,
            manifest_shots,
            "CAPTURE_SPECS in scripts/capture_pwa_screenshots.py must match all manifest "
            "screenshot filenames and dimensions across EN, ES, and PT manifests",
        )

    def test_pwa_screenshots_metadata_freshness_guard(self) -> None:
        """scripts/pwa_screenshots.meta.json matches committed PNG SHA-256s, lobby assets, and structural fingerprints."""
        from scripts.capture_pwa_screenshots import (
            CAPTURE_SPECS,
            DEFAULT_METADATA_PATH,
            LOBBY_FINGERPRINT_ASSET_PATHS,
            LOBBY_FINGERPRINT_ELEMENT_IDS,
            compute_file_sha256,
            compute_lobby_structural_fingerprint,
        )

        recapture_hint = "Run `python3 scripts/capture_pwa_screenshots.py` to refresh PWA install screenshots and metadata."
        self.assertTrue(
            DEFAULT_METADATA_PATH.is_file(),
            f"Missing screenshot metadata file {DEFAULT_METADATA_PATH.relative_to(REPO_ROOT)}. {recapture_hint}",
        )
        self.assertFalse(
            DEFAULT_METADATA_PATH.relative_to(REPO_ROOT).as_posix().startswith("assets/pwa/"),
            "Screenshot freshness metadata must live outside assets/pwa/ so Hosting does not publish it",
        )

        meta = json.loads(DEFAULT_METADATA_PATH.read_text(encoding="utf-8"))
        self.assertEqual(
            meta.get("fingerprint_elements"),
            list(LOBBY_FINGERPRINT_ELEMENT_IDS),
            f"Metadata fingerprint_elements drift detected. {recapture_hint}",
        )

        meta_assets = meta.get("assets", {})
        self.assertIsInstance(
            meta_assets,
            dict,
            f"Metadata assets map is missing or invalid. {recapture_hint}",
        )
        self.assertEqual(
            set(meta_assets.keys()),
            set(LOBBY_FINGERPRINT_ASSET_PATHS),
            f"Metadata assets keys do not match LOBBY_FINGERPRINT_ASSET_PATHS. {recapture_hint}",
        )
        for asset_rel in LOBBY_FINGERPRINT_ASSET_PATHS:
            asset_path = REPO_ROOT / asset_rel
            self.assertTrue(
                asset_path.is_file(),
                f"Tracked lobby asset {asset_rel} is missing from repository.",
            )
            self.assertEqual(
                meta_assets.get(asset_rel),
                compute_file_sha256(asset_path),
                f"Tracked lobby asset {asset_rel} changed since last screenshot capture. {recapture_hint}",
            )

        meta_screenshots = meta.get("screenshots", {})
        meta_routes = meta.get("routes", {})
        self.assertEqual(
            set(meta_screenshots.keys()),
            {spec.filename for spec in CAPTURE_SPECS},
            f"Metadata screenshots keys do not match CAPTURE_SPECS. {recapture_hint}",
        )

        seen_routes: set[str] = set()
        for spec in CAPTURE_SPECS:
            entry = meta_screenshots[spec.filename]
            png_path = REPO_ROOT / "assets" / "pwa" / spec.filename
            self.assertEqual(
                entry.get("route"),
                spec.route,
                f"Metadata route mismatch for {spec.filename}. {recapture_hint}",
            )
            self.assertEqual(
                (entry.get("width"), entry.get("height")),
                (spec.width, spec.height),
                f"Metadata dimensions mismatch for {spec.filename}. {recapture_hint}",
            )
            actual_sha = compute_file_sha256(png_path)
            self.assertEqual(
                entry.get("sha256"),
                actual_sha,
                f"Committed PNG {spec.filename} hash does not match {DEFAULT_METADATA_PATH.name}. {recapture_hint}",
            )

            if spec.route not in seen_routes:
                seen_routes.add(spec.route)
                actual_fp = compute_lobby_structural_fingerprint(REPO_ROOT / spec.route)
                self.assertEqual(
                    meta_routes.get(spec.route),
                    actual_fp,
                    f"Lobby structural markup changed in {spec.route} "
                    f"({', '.join('#' + i for i in LOBBY_FINGERPRINT_ELEMENT_IDS)}). {recapture_hint}",
                )

    def test_lobby_structural_fingerprint_detects_drift_and_ignores_unrelated_edits(self) -> None:
        """Structural lobby fingerprinting detects changes in tracked regions and ignores noscript/matchday/SEO edits."""
        from scripts.capture_pwa_screenshots import compute_lobby_structural_fingerprint

        base_html = """<!DOCTYPE html>
<html>
<head><title>Original SEO Title</title><meta name="description" content="Copy A"></head>
<body>
  <header>
    <div id="lang-switcher"><a href="/">EN</a><span>|</span><a href="/es/">ES</a><span>|</span><a href="/pt/">PT</a></div>
  </header>
  <main>
    <section id="fa-lobby-hero">
      <h2>DAILY FOOTBALL TRIVIA GAMES</h2>
      <p>Fresh puzzle data every day.</p>
    </section>
    <div id="fa-matchday-banner"><p>Matchday banner v1</p></div>
    <p>Unrelated footer copy v1.</p>
    <section id="fa-daily-progress-strip"><span class="fa-skeleton"></span></section>
    <div id="fa-lobby-filters"><h3>SELECT CHALLENGE</h3></div>
    <div id="games-grid" class="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div id="games-loading">Loading challenges...</div>
      <noscript>
        <div class="col-span-2">
          <a href="games/top_transfers.html"><h4>TOP TRANSFERS</h4><p>GEO copy v1.</p></a>
        </div>
      </noscript>
    </div>
  </main>
</body>
</html>"""

        unrelated_edit_html = base_html.replace("Original SEO Title", "Updated SEO Title").replace(
            "Unrelated footer copy v1.", "Updated marketing copy v2."
        )
        matchday_edit_html = base_html.replace("Matchday banner v1", "Matchday banner v2")
        noscript_edit_html = base_html.replace(
            '<a href="games/top_transfers.html"><h4>TOP TRANSFERS</h4><p>GEO copy v1.</p></a>',
            '<a href="games/top_transfers.html"><h4>TOP TRANSFERS</h4><p>Updated GEO copy v2.</p></a>'
            '<a href="games/top_scorers.html"><h4>TOP SCORERS</h4></a>',
        )
        switcher_edit_html = base_html.replace(
            '<span>|</span><a href="/pt/">PT</a>',
            '<span>|</span><a href="/pt/">PT</a><span>|</span><a href="/fr/">FR</a>',
        )
        hero_edit_html = base_html.replace("Fresh puzzle data every day.", "Updated hero subtitle.")
        grid_edit_html = base_html.replace(
            'class="grid grid-cols-1 md:grid-cols-2 gap-6"',
            'class="grid grid-cols-1 md:grid-cols-3 gap-4"',
        )
        missing_region_html = base_html.replace(
            '<div id="fa-lobby-filters"><h3>SELECT CHALLENGE</h3></div>', ""
        )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            files = {
                "base": base_html,
                "unrelated": unrelated_edit_html,
                "matchday": matchday_edit_html,
                "noscript": noscript_edit_html,
                "switcher": switcher_edit_html,
                "hero": hero_edit_html,
                "grid": grid_edit_html,
                "missing": missing_region_html,
            }
            paths: dict[str, Path] = {}
            for name, content in files.items():
                path = tmp_dir / f"{name}.html"
                path.write_text(content, encoding="utf-8")
                paths[name] = path

            fp_base = compute_lobby_structural_fingerprint(paths["base"])
            self.assertEqual(fp_base, compute_lobby_structural_fingerprint(paths["unrelated"]))
            self.assertEqual(fp_base, compute_lobby_structural_fingerprint(paths["matchday"]))
            self.assertEqual(fp_base, compute_lobby_structural_fingerprint(paths["noscript"]))
            self.assertNotEqual(fp_base, compute_lobby_structural_fingerprint(paths["switcher"]))
            self.assertNotEqual(fp_base, compute_lobby_structural_fingerprint(paths["hero"]))
            self.assertNotEqual(fp_base, compute_lobby_structural_fingerprint(paths["grid"]))
            with self.assertRaises(ValueError):
                compute_lobby_structural_fingerprint(paths["missing"])

    def test_stdlib_png_decoder_handles_rgb_rgba_plte_and_all_filters(self) -> None:
        """Stdlib PNG decoder accurately unfilters 8-bit RGB, RGBA, and PLTE PNGs across filter types 0-4."""

        def _make_chunk(chunk_type: bytes, payload: bytes) -> bytes:
            crc = zlib.crc32(chunk_type + payload) & 0xFFFFFFFF
            return struct.pack(">I4s", len(payload), chunk_type) + payload + struct.pack(">I", crc)

        def _encode_png(
            width: int,
            height: int,
            color_type: int,
            rows: list[bytes],
            filter_types: list[int],
            palette: bytes | None = None,
        ) -> bytes:
            bpp = {2: 3, 3: 1, 6: 4}[color_type]
            stride = width * bpp
            prev = bytes(stride)
            raw = bytearray()
            for row, ftype in zip(rows, filter_types, strict=True):
                raw.append(ftype)
                for i in range(stride):
                    left = row[i - bpp] if i >= bpp else 0
                    up = prev[i]
                    up_left = prev[i - bpp] if i >= bpp else 0
                    if ftype == 0:
                        val = row[i]
                    elif ftype == 1:
                        val = (row[i] - left) & 0xFF
                    elif ftype == 2:
                        val = (row[i] - up) & 0xFF
                    elif ftype == 3:
                        val = (row[i] - ((left + up) >> 1)) & 0xFF
                    elif ftype == 4:
                        val = (row[i] - _paeth_predictor(left, up, up_left)) & 0xFF
                    else:
                        raise ValueError(ftype)
                    raw.append(val)
                prev = row

            ihdr = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)
            parts = [PNG_SIGNATURE, _make_chunk(b"IHDR", ihdr)]
            if palette is not None:
                parts.append(_make_chunk(b"PLTE", palette))
            parts.append(_make_chunk(b"IDAT", zlib.compress(bytes(raw))))
            parts.append(_make_chunk(b"IEND", b""))
            return b"".join(parts)

        # 5 rows covering filter types 0, 1, 2, 3, and 4 on 3x5 images.
        rgb_expected = [
            bytes([248, 250, 252, 240, 244, 248, 15, 23, 42]),
            bytes([255, 255, 255, 5, 150, 105, 248, 250, 252]),
            bytes([241, 245, 249, 226, 232, 240, 203, 213, 225]),
            bytes([100, 116, 139, 51, 65, 85, 248, 250, 252]),
            bytes([248, 250, 252, 255, 255, 255, 248, 250, 252]),
        ]
        filters = [0, 1, 2, 3, 4]

        # Color type 2 (RGB)
        rgb_png = _encode_png(3, 5, 2, rgb_expected, filters)
        self.assertEqual(_decode_png_rgb_scanlines(rgb_png, "synthetic-rgb"), (3, 5, rgb_expected))

        # Color type 6 (RGBA)
        rgba_rows = []
        for row in rgb_expected:
            out = bytearray()
            for i in range(0, len(row), 3):
                out.extend(row[i : i + 3])
                out.append(255)
            rgba_rows.append(bytes(out))
        rgba_png = _encode_png(3, 5, 6, rgba_rows, filters)
        self.assertEqual(
            _decode_png_rgb_scanlines(rgba_png, "synthetic-rgba"), (3, 5, rgb_expected)
        )

        # Color type 3 (PLTE indexed)
        palette_colors = [
            bytes([248, 250, 252]),
            bytes([15, 23, 42]),
            bytes([5, 150, 105]),
        ]
        palette_bytes = b"".join(palette_colors)
        idx_rows = [
            bytes([0, 1, 2]),
            bytes([2, 0, 1]),
            bytes([1, 2, 0]),
            bytes([0, 0, 1]),
            bytes([0, 2, 0]),
        ]
        plte_expected = [b"".join(palette_colors[i] for i in row) for row in idx_rows]
        plte_png = _encode_png(3, 5, 3, idx_rows, filters, palette=palette_bytes)
        self.assertEqual(
            _decode_png_rgb_scanlines(plte_png, "synthetic-plte"), (3, 5, plte_expected)
        )

    def test_all_spanish_html_pages_link_to_spanish_manifest(self) -> None:
        """Every Spanish HTML file must contain at least one <link rel="manifest"> resolving to /es/manifest.json."""
        es_dir = REPO_ROOT / "es"
        checked = 0
        violations: list[str] = []

        for html_path in sorted(es_dir.rglob("*.html")):
            rel_path = html_path.relative_to(REPO_ROOT).as_posix()
            text = html_path.read_text(encoding="utf-8", errors="ignore")
            matches = list(
                re.finditer(r'<link\b[^>]*rel=["\']manifest["\'][^>]*>', text, re.IGNORECASE)
            )
            if not matches:
                violations.append(f"{rel_path} is missing <link rel='manifest'>")
                continue
            for match in matches:
                href_match = re.search(r'href=["\']([^"\']+)["\']', match.group(0), re.IGNORECASE)
                self.assertIsNotNone(href_match, f"Manifest link without href in {html_path}")
                href = href_match.group(1)
                page_url = "https://playmaker.best/" + rel_path
                resolved_path = urlparse(urljoin(page_url, href)).path
                checked += 1
                if resolved_path != "/es/manifest.json":
                    violations.append(f"{rel_path} has href={href!r} -> {resolved_path!r}")

        self.assertGreaterEqual(
            checked, 100, f"Expected >=100 Spanish pages with manifest links, got {checked}"
        )
        self.assertEqual(
            violations,
            [],
            "Spanish HTML pages missing or pointing to non-Spanish manifest:\n"
            + "\n".join(violations[:20]),
        )

    def test_spanish_manifest_check_fails_when_page_omits_manifest_link(self) -> None:
        """test_all_spanish_html_pages_link_to_spanish_manifest fails if any es/**/*.html omits <link rel="manifest">."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp)
            es_dir = fake_root / "es"
            es_dir.mkdir(parents=True)
            for idx in range(100):
                (es_dir / f"page_{idx:03d}.html").write_text(
                    '<!DOCTYPE html><html><head><link rel="manifest" href="/es/manifest.json"></head></html>',
                    encoding="utf-8",
                )
            (es_dir / "missing_manifest.html").write_text(
                "<!DOCTYPE html><html><head><title>No manifest</title></head><body>ok</body></html>",
                encoding="utf-8",
            )
            with mock.patch(f"{__name__}.REPO_ROOT", fake_root):
                with self.assertRaises(AssertionError) as ctx:
                    self.test_all_spanish_html_pages_link_to_spanish_manifest()
            self.assertIn("es/missing_manifest.html", str(ctx.exception))

    def test_all_portuguese_html_pages_link_to_portuguese_manifest(self) -> None:
        """Every Portuguese HTML file must contain at least one <link rel="manifest"> resolving to /pt/manifest.json."""
        pt_dir = REPO_ROOT / "pt"
        checked = 0
        violations: list[str] = []

        for html_path in sorted(pt_dir.rglob("*.html")):
            rel_path = html_path.relative_to(REPO_ROOT).as_posix()
            text = html_path.read_text(encoding="utf-8", errors="ignore")
            matches = list(
                re.finditer(r'<link\b[^>]*rel=["\']manifest["\'][^>]*>', text, re.IGNORECASE)
            )
            if not matches:
                violations.append(f"{rel_path} is missing <link rel='manifest'>")
                continue
            for match in matches:
                href_match = re.search(r'href=["\']([^"\']+)["\']', match.group(0), re.IGNORECASE)
                self.assertIsNotNone(href_match, f"Manifest link without href in {html_path}")
                href = href_match.group(1)
                page_url = "https://playmaker.best/" + rel_path
                resolved_path = urlparse(urljoin(page_url, href)).path
                checked += 1
                if resolved_path != "/pt/manifest.json":
                    violations.append(f"{rel_path} has href={href!r} -> {resolved_path!r}")

        self.assertGreaterEqual(
            checked, 64, f"Expected >=64 Portuguese pages with manifest links, got {checked}"
        )
        self.assertEqual(
            violations,
            [],
            "Portuguese HTML pages missing or pointing to non-Portuguese manifest:\n"
            + "\n".join(violations[:20]),
        )

    def test_portuguese_manifest_check_fails_when_page_omits_manifest_link(self) -> None:
        """test_all_portuguese_html_pages_link_to_portuguese_manifest fails if any pt/**/*.html omits <link rel="manifest">."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp)
            pt_dir = fake_root / "pt"
            pt_dir.mkdir(parents=True)
            for idx in range(64):
                (pt_dir / f"page_{idx:03d}.html").write_text(
                    '<!DOCTYPE html><html><head><link rel="manifest" href="/pt/manifest.json"></head></html>',
                    encoding="utf-8",
                )
            (pt_dir / "missing_manifest.html").write_text(
                "<!DOCTYPE html><html><head><title>No manifest</title></head><body>ok</body></html>",
                encoding="utf-8",
            )
            with mock.patch(f"{__name__}.REPO_ROOT", fake_root):
                with self.assertRaises(AssertionError) as ctx:
                    self.test_all_portuguese_html_pages_link_to_portuguese_manifest()
            self.assertIn("pt/missing_manifest.html", str(ctx.exception))

    def test_robots_allows_spanish_manifest_and_sw_precache_budget(self) -> None:
        """robots.txt allows EN/ES/PT manifests and sw.js precaches ./es/manifest.json and ./pt/manifest.json within 175 KiB gz9 without new PWA assets."""
        robots_text = (REPO_ROOT / "robots.txt").read_text(encoding="utf-8")
        self.assertIn("Allow: /manifest.json", robots_text)
        self.assertIn("Allow: /es/manifest.json", robots_text)
        self.assertIn("Allow: /pt/manifest.json", robots_text)

        sw_text = (REPO_ROOT / "sw.js").read_text(encoding="utf-8")
        precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw_text, re.DOTALL)
        self.assertIsNotNone(precache_match, "PRECACHE_ASSETS not found in sw.js")
        entries = re.findall(r"'([^']+)'", precache_match.group(1))
        self.assertIn(
            "./es/manifest.json",
            entries,
            "sw.js PRECACHE_ASSETS must precache ./es/manifest.json for offline Spanish PWA metadata",
        )
        self.assertIn(
            "./pt/manifest.json",
            entries,
            "sw.js PRECACHE_ASSETS must precache ./pt/manifest.json for offline Portuguese PWA metadata",
        )

        total_gz9 = 0
        for entry in entries:
            self.assertNotIn("icon-maskable", entry)
            self.assertNotIn("assets/pwa/", entry)
            rel_path = entry.split("?", 1)[0].lstrip("./")
            full_path = REPO_ROOT / rel_path
            self.assertTrue(full_path.is_file(), f"Missing precache asset: {rel_path}")
            total_gz9 += len(gzip.compress(full_path.read_bytes(), compresslevel=9))

        self.assertLessEqual(
            total_gz9,
            MAX_PRECACHE_GZIP_BYTES,
            f"sw.js PRECACHE_ASSETS gz9 payload ({total_gz9} B) exceeds 175 KiB ({MAX_PRECACHE_GZIP_BYTES} B)",
        )

    def test_daily_pack_lazy_chunks_are_not_hollow_reexports_of_precached_chunks(self) -> None:
        """No DAILY_PACK_LAZY_CHUNKS entry may be a hollow re-export whose body was hoisted into sw.js PRECACHE_ASSETS."""
        sw_text = (REPO_ROOT / "sw.js").read_text(encoding="utf-8")
        precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw_text, re.DOTALL)
        self.assertIsNotNone(precache_match, "PRECACHE_ASSETS not found in sw.js")
        precache_chunks = set(re.findall(r"'\./games/chunks/([^']+\.js)'", precache_match.group(1)))

        lobby_text = (REPO_ROOT / "games" / "footy-lobby.js").read_text(encoding="utf-8")
        lazy_match = re.search(
            r"const\s+DAILY_PACK_LAZY_CHUNKS\s*=\s*\[(.*?)\];", lobby_text, re.DOTALL
        )
        self.assertIsNotNone(lazy_match, "DAILY_PACK_LAZY_CHUNKS not found in games/footy-lobby.js")
        lazy_chunks = re.findall(r"'([^']+\.js)'", lazy_match.group(1))
        self.assertTrue(lazy_chunks, "DAILY_PACK_LAZY_CHUNKS must not be empty")

        shortcuts_chunks = [c for c in lazy_chunks if c.startswith("shortcuts-")]
        self.assertTrue(
            shortcuts_chunks,
            "DAILY_PACK_LAZY_CHUNKS must include a shortcuts-*.js lazy chunk",
        )

        import_export_stmt_re = re.compile(
            r"""(?:import(?:\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*from)?\s*["'][^"']+["']|export\s*(?:\{[^}]*\}|\*)(?:\s*from\s*["'][^"']+["'])?)\s*;?"""
        )
        named_from_re = re.compile(
            r"""(?:import\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*from|export\s*(?:\{[^}]*\}|\*)\s*from)\s*["']\./([^/"']+\.js)["']"""
        )

        hollow_hoisted: list[str] = []
        for chunk_name in lazy_chunks:
            chunk_path = REPO_ROOT / "games" / "chunks" / chunk_name
            self.assertTrue(chunk_path.is_file(), f"Missing lazy chunk on disk: {chunk_name}")
            src = chunk_path.read_text(encoding="utf-8")
            own_body = import_export_stmt_re.sub("", src).strip()
            if chunk_name.startswith("shortcuts-"):
                self.assertTrue(
                    own_body,
                    f"Lazy chunk {chunk_name} must contain the shortcuts module body, not a hollow re-export",
                )
            if own_body:
                continue
            reexport_targets = [
                target for target in named_from_re.findall(src) if target in precache_chunks
            ]
            if reexport_targets:
                hollow_hoisted.append(f"{chunk_name} -> {', '.join(sorted(set(reexport_targets)))}")

        self.assertEqual(
            hollow_hoisted,
            [],
            "DAILY_PACK_LAZY_CHUNKS contains hollow re-export(s) hoisted into sw.js PRECACHE_ASSETS: "
            + "; ".join(hollow_hoisted),
        )

    def test_hollow_lazy_chunk_guard_catches_hoisted_precache_reexport(self) -> None:
        """Hollow-chunk guard fails when a DAILY_PACK_LAZY_CHUNKS entry re-exports a precached chunk."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp)
            chunks_dir = fake_root / "games" / "chunks"
            chunks_dir.mkdir(parents=True)
            (fake_root / "sw.js").write_text(
                "const PRECACHE_ASSETS = [\n  './games/chunks/chunk-HOISTED.js',\n];\n",
                encoding="utf-8",
            )
            (fake_root / "games" / "footy-lobby.js").write_text(
                "const DAILY_PACK_LAZY_CHUNKS = [\n  'shortcuts-FAKE1234.js',\n];\n",
                encoding="utf-8",
            )
            (chunks_dir / "shortcuts-FAKE1234.js").write_text(
                'import{a}from"./chunk-HOISTED.js";export{a as FootyShortcuts};',
                encoding="utf-8",
            )
            with mock.patch(f"{__name__}.REPO_ROOT", fake_root):
                with self.assertRaises(AssertionError) as ctx:
                    self.test_daily_pack_lazy_chunks_are_not_hollow_reexports_of_precached_chunks()
            self.assertIn("shortcuts-FAKE1234.js", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
