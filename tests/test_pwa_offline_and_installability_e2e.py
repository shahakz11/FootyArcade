"""Playwright Chromium E2E suite for PWA Service Worker, offline fallback, and installability.

Serves the repository from a local http.server on 127.0.0.1, deterministically waits for
navigator.serviceWorker.ready and controller takeover (zero fixed sleeps), verifies cached
page replay and EN/ES offline fallbacks with context.set_offline(True), and verifies live
manifest fetch and HTTP 200 PNG icon responses.
"""

from __future__ import annotations

import functools
import os
import re
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urljoin

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SW_PATH = os.path.join(REPO_ROOT, "sw.js")


def _parse_sw_constants() -> tuple[str, list[str]]:
    """Read CACHE_NAME and PRECACHE_ASSETS from sw.js."""
    with open(SW_PATH, encoding="utf-8") as fh:
        source = fh.read()
    cache_match = re.search(r"const\s+CACHE_NAME\s*=\s*'([^']+)'", source)
    if not cache_match:
        raise AssertionError("Could not parse CACHE_NAME from sw.js")
    precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", source, re.DOTALL)
    if not precache_match:
        raise AssertionError("Could not parse PRECACHE_ASSETS from sw.js")
    assets = re.findall(r"'([^']+)'", precache_match.group(1))
    if not assets:
        raise AssertionError("PRECACHE_ASSETS in sw.js is empty")
    return cache_match.group(1), assets


class _QuietStaticHandler(SimpleHTTPRequestHandler):
    """Silent static HTTP handler for local E2E testing."""

    def log_message(self, format, *args):
        pass

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            pass


class TestPwaOfflineAndInstallabilityE2E(unittest.TestCase):
    """Real-browser Chromium E2E tests for SW activation, offline replay, fallbacks, and manifest."""

    server: ThreadingHTTPServer
    base_url: str
    cache_name: str
    precache_assets: list[str]

    @classmethod
    def setUpClass(cls) -> None:
        from playwright.sync_api import sync_playwright

        cls.cache_name, cls.precache_assets = _parse_sw_constants()
        handler = functools.partial(_QuietStaticHandler, directory=REPO_ROOT)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = cls.server.server_address[1]
        cls._server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls._server_thread.start()
        cls.base_url = f"http://127.0.0.1:{port}"

        cls._playwright_cm = sync_playwright()
        cls._playwright = cls._playwright_cm.start()
        cls.browser = cls._playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            if hasattr(cls, "browser") and cls.browser is not None:
                cls.browser.close()
        finally:
            try:
                if hasattr(cls, "_playwright") and cls._playwright is not None:
                    cls._playwright.stop()
            finally:
                if hasattr(cls, "server") and cls.server is not None:
                    cls.server.shutdown()
                    cls.server.server_close()

    def _new_context(self):
        """Create an isolated browser context with Service Workers enabled."""
        from tests._playwright_e2e_helpers import install_external_route_blocker

        context = self.browser.new_context(
            viewport={"width": 1280, "height": 800},
            service_workers="allow",
        )
        install_external_route_blocker(context)
        context.add_init_script(
            """() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_v2_club_connect_htp_seen', '1');
                } catch (e) {}
            }"""
        )
        return context

    def _wait_for_sw_controller(self, page) -> dict:
        """Navigate to /index.html and deterministically wait for SW ready + controller takeover."""
        page.goto(f"{self.base_url}/index.html", wait_until="load")
        return page.evaluate(
            """async () => {
                if (!('serviceWorker' in navigator)) {
                    throw new Error('navigator.serviceWorker is unavailable');
                }
                const reg = await navigator.serviceWorker.ready;
                if (reg.active && reg.active.state !== 'activated') {
                    await new Promise((resolve) => {
                        const sw = reg.active;
                        if (sw.state === 'activated') {
                            resolve();
                            return;
                        }
                        sw.addEventListener('statechange', () => {
                            if (sw.state === 'activated') resolve();
                        });
                    });
                }
                if (!navigator.serviceWorker.controller) {
                    await new Promise((resolve) => {
                        if (navigator.serviceWorker.controller) {
                            resolve();
                            return;
                        }
                        navigator.serviceWorker.addEventListener(
                            'controllerchange',
                            () => resolve(),
                            { once: true }
                        );
                    });
                }
                return {
                    activeScriptURL: reg.active ? reg.active.scriptURL : null,
                    activeState: reg.active ? reg.active.state : null,
                    controllerScriptURL: navigator.serviceWorker.controller
                        ? navigator.serviceWorker.controller.scriptURL
                        : null,
                    scope: reg.scope,
                };
            }"""
        )

    def _wait_for_cached_url(self, page, target_url: str, timeout_ms: int = 10000) -> None:
        """Poll Cache Storage until target_url is committed with HTTP 200."""
        page.wait_for_function(
            """async ({ cacheName, url }) => {
                const cache = await caches.open(cacheName);
                const match = await cache.match(url);
                return Boolean(match && match.status === 200);
            }""",
            arg={"cacheName": self.cache_name, "url": target_url},
            timeout=timeout_ms,
        )

    def test_sw_registers_activates_and_takes_control(self) -> None:
        """Loading /index.html activates /sw.js, claims control, and populates PRECACHE_ASSETS."""
        context = self._new_context()
        try:
            page = context.new_page()
            sw_info = self._wait_for_sw_controller(page)

            self.assertEqual(sw_info["activeState"], "activated")
            self.assertTrue((sw_info["activeScriptURL"] or "").endswith("/sw.js"))
            self.assertTrue((sw_info["controllerScriptURL"] or "").endswith("/sw.js"))

            cached_urls = page.evaluate(
                """async (cacheName) => {
                    const cache = await caches.open(cacheName);
                    const keys = await cache.keys();
                    return keys.map((req) => req.url);
                }""",
                self.cache_name,
            )
            cached_set = set(cached_urls)
            for asset in self.precache_assets:
                expected_url = urljoin(f"{self.base_url}/", asset)
                self.assertIn(
                    expected_url,
                    cached_set,
                    f"Precache asset {asset!r} missing from {self.cache_name}",
                )
        finally:
            context.close()

    def test_cached_page_replays_offline(self) -> None:
        """Visiting /games/top_transfers.html online caches it for clean offline replay."""
        context = self._new_context()
        try:
            page = context.new_page()
            self._wait_for_sw_controller(page)

            game_url = f"{self.base_url}/games/top_transfers.html"
            page.goto(game_url, wait_until="load")
            self._wait_for_cached_url(page, game_url)

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.reload(wait_until="domcontentloaded")

            state = page.evaluate(
                """() => ({
                    pathname: window.location.pathname,
                    hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    h1Text: document.querySelector('h1')?.textContent.trim() || '',
                })"""
            )
            self.assertEqual(state["pathname"], "/games/top_transfers.html")
            self.assertFalse(
                state["hasOfflineHeading"],
                "Cached /games/top_transfers.html must replay offline instead of offline.html",
            )
            self.assertIn("TOP TRANSFERS", state["h1Text"].upper())
        finally:
            context.close()

    def test_en_and_es_offline_fallback_pages(self) -> None:
        """Uncached EN and ES navigations offline serve localized offline.html / es/offline.html."""
        cases = (
            ("/games/club_connect.html", "en", "You're Offline"),
            ("/es/games/club_connect.html", "es", "Estás Sin Conexión"),
        )
        for route, expected_lang, expected_heading in cases:
            with self.subTest(route=route):
                context = self._new_context()
                try:
                    page = context.new_page()
                    self._wait_for_sw_controller(page)

                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")

                    fallback = page.evaluate(
                        """() => ({
                            lang: document.documentElement.lang,
                            heading: document.getElementById('offline-heading')?.textContent.trim() || '',
                            hasRetryBtn: Boolean(document.getElementById('retry-btn')),
                        })"""
                    )
                    self.assertEqual(fallback["lang"], expected_lang)
                    self.assertEqual(fallback["heading"], expected_heading)
                    self.assertTrue(fallback["hasRetryBtn"])
                finally:
                    context.close()

    def test_manifest_fetch_and_icon_http_200_responses(self) -> None:
        """EN and ES pages link valid manifests whose declared PNG icons all return HTTP 200."""
        pages_to_check = [
            ("/index.html", "/manifest.json"),
        ]
        if os.path.isfile(os.path.join(REPO_ROOT, "es", "manifest.json")):
            pages_to_check.append(("/es/index.html", "/es/manifest.json"))

        context = self._new_context()
        try:
            page = context.new_page()
            for page_path, expected_manifest_path in pages_to_check:
                with self.subTest(page=page_path):
                    page.goto(f"{self.base_url}{page_path}", wait_until="load")
                    result = page.evaluate(
                        """async () => {
                            const link = document.querySelector('link[rel="manifest"]');
                            if (!link) {
                                return { error: 'Missing <link rel="manifest">' };
                            }
                            const manifestUrl = new URL(link.getAttribute('href'), window.location.href).href;
                            const manifestRes = await fetch(manifestUrl);
                            const manifest = await manifestRes.json();

                            const iconChecks = [];
                            for (const icon of manifest.icons || []) {
                                const iconUrl = new URL(icon.src, manifestUrl).href;
                                const res = await fetch(iconUrl);
                                iconChecks.push({
                                    src: icon.src,
                                    sizes: icon.sizes,
                                    status: res.status,
                                    contentType: res.headers.get('content-type') || '',
                                });
                            }
                            return {
                                manifestPath: new URL(manifestUrl).pathname,
                                manifestStatus: manifestRes.status,
                                manifest,
                                iconChecks,
                            };
                        }"""
                    )
                    self.assertNotIn("error", result, result.get("error"))
                    self.assertEqual(result["manifestStatus"], 200)
                    self.assertEqual(result["manifestPath"], expected_manifest_path)

                    manifest = result["manifest"]
                    self.assertTrue(manifest.get("name"))
                    self.assertTrue(manifest.get("short_name"))
                    self.assertTrue(manifest.get("start_url"))
                    self.assertEqual(manifest.get("display"), "standalone")
                    self.assertGreaterEqual(len(result["iconChecks"]), 2)

                    for icon_check in result["iconChecks"]:
                        self.assertEqual(
                            icon_check["status"],
                            200,
                            f"Manifest icon {icon_check['src']!r} returned HTTP {icon_check['status']}",
                        )
                        self.assertIn(
                            "image/png",
                            icon_check["contentType"].lower(),
                            f"Manifest icon {icon_check['src']!r} had unexpected content-type {icon_check['contentType']!r}",
                        )
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
