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
import os
import struct
import sys
from pathlib import Path
from typing import NamedTuple

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from playwright.sync_api import sync_playwright

from tests._playwright_e2e_helpers import (
    PNG_SIGNATURE,
    LocalStaticServer,
    install_external_route_blocker,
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


def _read_png_dimensions(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        raise RuntimeError(f"{path} is not a valid PNG file")
    return struct.unpack(">II", data[16:24])


def capture_pwa_screenshots(output_dir: Path | None = None) -> list[Path]:
    """Capture all 6 EN/ES/PT narrow and wide PWA screenshots into *output_dir*."""
    target_dir = (output_dir or (REPO_ROOT / "assets" / "pwa")).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)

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
                    print(f"Captured {out_path.relative_to(REPO_ROOT)} ({actual_w}x{actual_h})")
                finally:
                    context.close()
        finally:
            browser.close()

    return written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Capture light-theme PWA install screenshots under assets/pwa/."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=REPO_ROOT / "assets" / "pwa",
        help="Destination directory for PNG screenshots (default: assets/pwa).",
    )
    args = parser.parse_args(argv)
    capture_pwa_screenshots(output_dir=args.output_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
