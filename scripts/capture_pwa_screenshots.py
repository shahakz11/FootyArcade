#!/usr/bin/env python3
"""Deterministically capture light-theme PWA install screenshots for EN, ES, and PT lobbies.

Serves the repository locally via ``LocalStaticServer`` and blocks all external
requests via ``install_external_route_blocker`` so captures run offline and
reproducibly without network flakiness. Pre-seeds ``playmaker_cookie_consent``
to suppress the GDPR banner while leaving ``footy_v2_display_prefs`` unset so
``index.html``, ``es/index.html``, and ``pt/index.html`` render the default
``#f8fafc`` light theme at exact manifest dimensions (``390x844`` narrow and
``1280x800`` wide).

Usage:
    python3 scripts/capture_pwa_screenshots.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import sys
from html.parser import HTMLParser
from pathlib import Path
from typing import NamedTuple

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "assets" / "pwa"
DEFAULT_METADATA_PATH = REPO_ROOT / "scripts" / "pwa_screenshots.meta.json"
LOBBY_FINGERPRINT_ELEMENT_IDS: tuple[str, ...] = (
    "lang-switcher",
    "fa-lobby-hero",
    "fa-daily-progress-strip",
    "fa-lobby-filters",
    "games-grid",
)
LOBBY_FINGERPRINT_ASSET_PATHS: tuple[str, ...] = (
    "games/footy-lobby-critical.min.css",
    "games/footy-lobby-deferred.min.css",
    "games/footy-ui.min.css",
    "games/footy-lobby.min.js",
)
_HTML_VOID_ELEMENTS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)


class CaptureSpec(NamedTuple):
    """Viewport and route specification for one PWA manifest screenshot."""

    filename: str
    route: str
    width: int
    height: int


CAPTURE_SPECS: tuple[CaptureSpec, ...] = (
    CaptureSpec("home-en-narrow.png", "index.html", 390, 844),
    CaptureSpec("home-en-wide.png", "index.html", 1280, 800),
    CaptureSpec("home-es-narrow.png", "es/index.html", 390, 844),
    CaptureSpec("home-es-wide.png", "es/index.html", 1280, 800),
    CaptureSpec("home-pt-narrow.png", "pt/index.html", 390, 844),
    CaptureSpec("home-pt-wide.png", "pt/index.html", 1280, 800),
)

# Pre-seed cookie consent to suppress the consent banner while leaving
# ``footy_v2_display_prefs`` unset so pages render the default light theme.
_CONSENT_INIT_SCRIPT = """
(() => {
  try {
    localStorage.setItem('playmaker_cookie_consent', 'denied');
    localStorage.removeItem('footy_v2_display_prefs');
  } catch (_err) {}
})();
"""


class _LobbyRegionExtractor(HTMLParser):
    """Extract canonicalized markup tokens for specific element IDs."""

    def __init__(self, target_ids: tuple[str, ...]) -> None:
        super().__init__(convert_charrefs=True)
        self._targets = frozenset(target_ids)
        self._active_id: str | None = None
        self._depth = 0
        self._noscript_depth = 0
        self.regions: dict[str, list[object]] = {}

    @staticmethod
    def _canonical_attrs(attrs: list[tuple[str, str | None]]) -> list[list[str]]:
        return sorted([k.lower(), "" if v is None else " ".join(v.split())] for k, v in attrs)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        if self._noscript_depth > 0:
            if tag_lower == "noscript":
                self._noscript_depth += 1
            return
        if tag_lower == "noscript":
            self._noscript_depth = 1
            return
        attr_map = {k.lower(): v for k, v in attrs}
        elem_id = attr_map.get("id")
        if self._active_id is None and elem_id in self._targets:
            self._active_id = elem_id
            self._depth = 0
            self.regions[elem_id] = []
        if self._active_id is not None:
            self.regions[self._active_id].append(["start", tag_lower, self._canonical_attrs(attrs)])
            if tag_lower not in _HTML_VOID_ELEMENTS:
                self._depth += 1
            elif self._depth == 0:
                self._active_id = None

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        if self._noscript_depth > 0 or tag_lower == "noscript":
            return
        attr_map = {k.lower(): v for k, v in attrs}
        elem_id = attr_map.get("id")
        started_here = False
        if self._active_id is None and elem_id in self._targets:
            self._active_id = elem_id
            self._depth = 0
            self.regions[elem_id] = []
            started_here = True
        if self._active_id is not None:
            self.regions[self._active_id].append(
                ["startend", tag_lower, self._canonical_attrs(attrs)]
            )
            if started_here:
                self._active_id = None

    def handle_endtag(self, tag: str) -> None:
        tag_lower = tag.lower()
        if self._noscript_depth > 0:
            if tag_lower == "noscript":
                self._noscript_depth -= 1
            return
        if self._active_id is None or tag_lower in _HTML_VOID_ELEMENTS:
            return
        self.regions[self._active_id].append(["end", tag_lower])
        self._depth -= 1
        if self._depth <= 0:
            self._active_id = None
            self._depth = 0

    def handle_data(self, data: str) -> None:
        if self._active_id is None or self._noscript_depth > 0:
            return
        normalized = " ".join(data.split())
        if normalized:
            self.regions[self._active_id].append(["text", normalized])


def compute_file_sha256(path: Path) -> str:
    """Return the lowercase hex SHA-256 digest of *path*."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def compute_lobby_structural_fingerprint(
    html_path: Path,
    element_ids: tuple[str, ...] = LOBBY_FINGERPRINT_ELEMENT_IDS,
) -> str:
    """Compute a SHA-256 structural fingerprint for the tracked lobby regions in *html_path*."""
    html_text = html_path.read_text(encoding="utf-8")
    parser = _LobbyRegionExtractor(element_ids)
    parser.feed(html_text)
    parser.close()

    missing = [elem_id for elem_id in element_ids if elem_id not in parser.regions]
    if missing:
        missing_str = ", ".join(f"#{elem_id}" for elem_id in missing)
        raise ValueError(f"Missing expected lobby element(s) {missing_str} in {html_path}")

    canonical_payload = {elem_id: parser.regions[elem_id] for elem_id in element_ids}
    serialized = json.dumps(canonical_payload, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def _read_png_dimensions(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        raise RuntimeError(f"{path} is not a valid PNG file")
    return struct.unpack(">II", data[16:24])


def build_screenshot_metadata(
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    repo_root: Path = REPO_ROOT,
) -> dict[str, object]:
    """Build the freshness metadata payload for all ``CAPTURE_SPECS`` screenshots."""
    routes: dict[str, str] = {}
    screenshots: dict[str, dict[str, object]] = {}

    for spec in CAPTURE_SPECS:
        if spec.route not in routes:
            routes[spec.route] = compute_lobby_structural_fingerprint(repo_root / spec.route)
        png_path = output_dir / spec.filename
        actual_w, actual_h = _read_png_dimensions(png_path)
        screenshots[spec.filename] = {
            "route": spec.route,
            "width": actual_w,
            "height": actual_h,
            "sha256": compute_file_sha256(png_path),
        }

    assets = {
        asset_rel: compute_file_sha256(repo_root / asset_rel)
        for asset_rel in LOBBY_FINGERPRINT_ASSET_PATHS
    }

    return {
        "version": 1,
        "fingerprint_elements": list(LOBBY_FINGERPRINT_ELEMENT_IDS),
        "assets": assets,
        "routes": routes,
        "screenshots": screenshots,
    }


def _format_metadata_json(payload: dict[str, object]) -> str:
    """Format metadata JSON to match Prettier's ``printWidth: 100, tabWidth: 2`` layout."""
    rendered = json.dumps(payload, indent=2, ensure_ascii=False)
    elements = payload.get("fingerprint_elements")
    if isinstance(elements, list):
        inline_line = f'  "fingerprint_elements": {json.dumps(elements, ensure_ascii=False)},'
        if len(inline_line) <= 100:
            multiline_block = (
                '  "fingerprint_elements": [\n'
                + ",\n".join(f"    {json.dumps(item, ensure_ascii=False)}" for item in elements)
                + "\n  ],"
            )
            rendered = rendered.replace(multiline_block, inline_line, 1)
    return rendered + "\n"


def write_screenshot_metadata(
    metadata_path: Path = DEFAULT_METADATA_PATH,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    repo_root: Path = REPO_ROOT,
) -> Path:
    """Write ``scripts/pwa_screenshots.meta.json`` in Prettier-compatible JSON format."""
    payload = build_screenshot_metadata(output_dir=output_dir, repo_root=repo_root)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.write_text(_format_metadata_json(payload), encoding="utf-8")
    return metadata_path


def capture_pwa_screenshots(
    output_dir: Path | None = None,
    metadata_path: Path | None = None,
) -> list[Path]:
    """Capture all 6 EN/ES/PT narrow and wide PWA screenshots into *output_dir*."""
    from playwright.sync_api import sync_playwright

    from tests._playwright_e2e_helpers import (
        LocalStaticServer,
        install_external_route_blocker,
    )

    target_dir = (output_dir or DEFAULT_OUTPUT_DIR).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    meta_target = (
        metadata_path.resolve()
        if metadata_path is not None
        else (DEFAULT_METADATA_PATH if output_dir is None else None)
    )

    launch_kwargs: dict[str, object] = {
        "headless": True,
        "args": ["--no-sandbox"],
    }
    executable_path = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
    if executable_path:
        launch_kwargs["executable_path"] = executable_path

    written: list[Path] = []
    with LocalStaticServer(REPO_ROOT) as server, sync_playwright() as playwright:
        browser = playwright.chromium.launch(**launch_kwargs)
        try:
            for spec in CAPTURE_SPECS:
                context = browser.new_context(
                    viewport={"width": spec.width, "height": spec.height},
                    device_scale_factor=1,
                    service_workers="block",
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(_CONSENT_INIT_SCRIPT)
                    install_external_route_blocker(context)
                    page = context.new_page()

                    url = f"{server.base_url}/{spec.route.lstrip('/')}"
                    page.goto(url, wait_until="load", timeout=30_000)

                    # Wait until FootyLobby has hydrated the game cards and daily progress strip.
                    page.wait_for_function(
                        """() => {
                            const loading = document.querySelector('#games-loading');
                            const strip = document.querySelector('#fa-daily-progress-strip');
                            return !loading && Boolean(strip) && !strip.querySelector('.fa-skeleton');
                        }""",
                        timeout=15_000,
                    )

                    # Ensure deferred stylesheets have switched from media="print" to "all",
                    # fonts have settled, and initial lobby layout has painted.
                    page.evaluate(
                        """async () => {
                            for (const link of document.querySelectorAll('link[rel="stylesheet"][media="print"]')) {
                                link.media = 'all';
                            }
                            if (document.fonts && document.fonts.ready) {
                                await document.fonts.ready;
                            }
                            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        }"""
                    )
                    page.wait_for_timeout(250)

                    theme = page.evaluate(
                        "() => document.documentElement.getAttribute('data-theme')"
                    )
                    if theme != "light":
                        raise RuntimeError(
                            f"Expected default light theme on {spec.route}, got data-theme={theme!r}"
                        )

                    out_path = target_dir / spec.filename
                    page.screenshot(path=str(out_path), full_page=False)
                    actual_w, actual_h = _read_png_dimensions(out_path)
                    if (actual_w, actual_h) != (spec.width, spec.height):
                        raise RuntimeError(
                            f"{out_path.name} captured at {actual_w}x{actual_h}, "
                            f"expected {spec.width}x{spec.height}"
                        )
                    written.append(out_path)
                    try:
                        display_path = out_path.relative_to(REPO_ROOT)
                    except ValueError:
                        display_path = out_path
                    print(f"Captured {display_path} ({actual_w}x{actual_h})")
                finally:
                    context.close()
        finally:
            browser.close()

    if meta_target is not None:
        write_screenshot_metadata(metadata_path=meta_target, output_dir=target_dir)
        try:
            display_meta = meta_target.relative_to(REPO_ROOT)
        except ValueError:
            display_meta = meta_target
        print(f"Updated {display_meta}")

    return written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Capture light-theme PWA install screenshots under assets/pwa/."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help="Destination directory for PNG screenshots (default: assets/pwa).",
    )
    parser.add_argument(
        "--metadata-path",
        type=Path,
        default=DEFAULT_METADATA_PATH,
        help="Destination path for freshness metadata JSON (default: scripts/pwa_screenshots.meta.json).",
    )
    args = parser.parse_args(argv)
    capture_pwa_screenshots(output_dir=args.output_dir, metadata_path=args.metadata_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
