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
        from tests._playwright_e2e_helpers import create_service_worker_context

        return create_service_worker_context(
            self.browser,
            viewport={"width": 1280, "height": 800},
            init_script="""() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_v2_club_connect_htp_seen', '1');
                } catch (e) {}
            }""",
        )

    def _open_page(self, context, **guard_kwargs):
        from tests._playwright_e2e_helpers import open_guarded_page

        return open_guarded_page(context, **guard_kwargs)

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
            page, guard = self._open_page(context)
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
            guard.assert_no_errors("sw registers activates and takes control")
        finally:
            context.close()

    def test_cached_page_replays_offline(self) -> None:
        """Visiting /games/top_transfers.html online caches it for clean offline replay."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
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
            guard.assert_no_errors("cached page replays offline")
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
                    page, guard = self._open_page(context)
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
                    guard.assert_no_errors(f"offline fallback {route}")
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
            page, guard = self._open_page(context)
            for page_path, expected_manifest_path in pages_to_check:
                with self.subTest(page=page_path):
                    guard.clear()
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
                    guard.assert_no_errors(f"manifest fetch {page_path}")
        finally:
            context.close()

    def test_offline_result_modal_and_local_menus_render_without_503(self) -> None:
        """Lazy menus, Pass & Play, and result/share chunks cache on demand online and replay offline with zero HTTP 503 responses."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._wait_for_sw_controller(page)
            page.evaluate(
                """() => {
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    localStorage.setItem('footy_consent', 'declined');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                }"""
            )

            game_url = f"{self.base_url}/games/top_transfers.html"
            page.goto(game_url, wait_until="load")
            self._wait_for_cached_url(page, game_url)
            page.wait_for_function(
                "() => Boolean(window.__footyTop10Instance && window.FootyUI)",
                timeout=10000,
            )

            # Warm optional lazy UI modules and Pass & Play online so sw.js caches them on demand
            page.locator("#how-to-play-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('how-to-play-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.locator("#close-how-to-play-btn").click()

            page.locator("#fa-settings-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('fa-settings-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.locator("#fa-settings-close-btn").click()

            page.locator("#stats-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('stats-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.keyboard.press("Escape")

            page.locator("#pnp-trigger-btn").click()
            page.wait_for_function(
                "() => Boolean(document.getElementById('fa-pnp-setup-modal'))",
                timeout=5000,
            )
            page.keyboard.press("Escape")

            page.evaluate(
                """async () => {
                    if (typeof window.FootyUI?.buildShareText === 'function') {
                        await window.FootyUI.buildShareText({
                            gameId: 'top_transfers',
                            score: 0,
                            maxScore: 10,
                            puzzleNum: 1,
                        });
                    }
                    window.__footyTop10Instance.endGame(false);
                }"""
            )
            page.wait_for_function(
                "() => { const m = document.getElementById('result-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )

            # Wait until deferred CSS, Pass & Play, and lazy chunks are stored in CACHE_NAME
            page.wait_for_function(
                """async (cacheName) => {
                    const cache = await caches.open(cacheName);
                    const urls = (await cache.keys()).map((req) => req.url);
                    return (
                        urls.some((u) => u.includes('footy-ui-deferred.min.css')) &&
                        urls.some((u) => u.includes('footy-pass-and-play.min.js')) &&
                        urls.some((u) => u.includes('/games/chunks/modal-')) &&
                        urls.some((u) => u.includes('/games/chunks/onboarding-')) &&
                        urls.some((u) => u.includes('/games/chunks/settings-')) &&
                        urls.some((u) => u.includes('/games/chunks/share-')) &&
                        urls.some((u) => u.includes('/games/chunks/stats-'))
                    );
                }""",
                arg=self.cache_name,
                timeout=10000,
            )

            # Reset saved game progress from the online warmup so the offline reload starts fresh
            page.evaluate(
                """() => {
                    localStorage.clear();
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    localStorage.setItem('footy_consent', 'declined');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                }"""
            )

            status_503_urls: list[str] = []
            page.on(
                "response",
                lambda res: status_503_urls.append(res.url) if res.status == 503 else None,
            )

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.reload(wait_until="load")
            page.wait_for_function(
                "() => Boolean(window.__footyTop10Instance && window.FootyUI)",
                timeout=10000,
            )

            # 1. Open local onboarding (How To Play) modal offline
            page.locator("#how-to-play-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('how-to-play-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.locator("#close-how-to-play-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('how-to-play-modal'); return Boolean(m && m.classList.contains('hidden')); }",
                timeout=5000,
            )

            # 2. Open local Settings modal offline
            page.locator("#fa-settings-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('fa-settings-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.locator("#fa-settings-close-btn").click()

            # 3. Open local Stats modal offline
            page.locator("#stats-btn").click()
            page.wait_for_function(
                "() => { const m = document.getElementById('stats-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                timeout=5000,
            )
            page.keyboard.press("Escape")

            # 4. Open local Pass & Play setup modal offline
            page.locator("#pnp-trigger-btn").click()
            page.wait_for_function(
                "() => Boolean(document.getElementById('fa-pnp-setup-modal'))",
                timeout=5000,
            )
            page.keyboard.press("Escape")

            # 5. Finish the game offline and verify #result-modal is visible with computed deferred CSS styles
            page.evaluate("() => window.__footyTop10Instance.endGame(false)")
            page.wait_for_function(
                """() => {
                    const modal = document.getElementById('result-modal');
                    return Boolean(modal && !modal.classList.contains('hidden') && modal.getBoundingClientRect().height > 100);
                }""",
                timeout=5000,
            )

            modal_state = page.evaluate(
                """() => {
                    const modal = document.getElementById('result-modal');
                    const cs = window.getComputedStyle(modal);
                    const rect = modal.getBoundingClientRect();
                    const titleText = document.getElementById('modal-title')?.textContent?.trim() || '';
                    const shareBtn = modal.querySelector('#share-btn, [data-share], button[id*="share"]');
                    return {
                        hidden: modal.classList.contains('hidden'),
                        display: cs.display,
                        position: cs.position,
                        zIndex: cs.zIndex,
                        width: rect.width,
                        height: rect.height,
                        titleText,
                        hasShareBtn: Boolean(shareBtn),
                    };
                }"""
            )
            self.assertFalse(modal_state["hidden"], "#result-modal must not be hidden offline")
            self.assertNotEqual(modal_state["display"], "none")
            self.assertEqual(modal_state["position"], "fixed")
            self.assertGreater(modal_state["width"], 200)
            self.assertGreater(modal_state["height"], 200)
            self.assertTrue(modal_state["titleText"])

            # 6. Trigger local share chunk offline (loads share-*.js + transitive static chunk)
            share_text = page.evaluate(
                """async () => {
                    if (typeof window.FootyUI?.buildShareText !== 'function') return '';
                    return String(
                        (await window.FootyUI.buildShareText({
                            gameId: 'top_transfers',
                            score: 0,
                            maxScore: 10,
                            puzzleNum: 1,
                        })) || ''
                    );
                }"""
            )
            self.assertTrue(
                bool(share_text.strip()),
                "FootyUI.buildShareText should load share chunk and return share text offline",
            )

            self.assertEqual(
                status_503_urls,
                [],
                f"Expected zero HTTP 503 responses offline, got: {status_503_urls}",
            )
            guard.assert_no_errors("offline result modal and local menus")
        finally:
            context.close()

    def test_cached_league_mode_page_replays_offline_without_error_toasts(self) -> None:
        """Canonical League Mode page fetches zero challenge chunks online and shows zero error toasts offline."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._wait_for_sw_controller(page)
            page.evaluate(
                """() => {
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                }"""
            )

            challenge_requests: list[str] = []
            page.on(
                "request",
                lambda req: (
                    challenge_requests.append(req.url)
                    if "/games/chunks/challenge-" in req.url
                    else None
                ),
            )

            league_url = f"{self.base_url}/leagues/premier-league/top-transfers/"
            page.goto(league_url, wait_until="networkidle")
            self._wait_for_cached_url(page, league_url)

            self.assertEqual(
                challenge_requests,
                [],
                f"Ordinary League Mode visit must not fetch challenge chunk, got: {challenge_requests}",
            )

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)

            offline_503_urls: list[str] = []
            page.on(
                "response",
                lambda resp: (
                    offline_503_urls.append(resp.url)
                    if resp.status == 503 and resp.url.startswith(self.base_url)
                    else None
                ),
            )

            page.reload(wait_until="load")
            page.wait_for_selector("#fa-league-mode-bar", timeout=10000)
            page.wait_for_timeout(400)

            offline_state = page.evaluate(
                """() => ({
                    pathname: window.location.pathname,
                    hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    errorToasts: Array.from(document.querySelectorAll('.fa-toast-error')).map(
                        (el) => el.textContent?.trim() || ''
                    ),
                    hasOpenChallengeBtn: Boolean(document.getElementById('fa-open-challenge-btn')),
                })"""
            )
            self.assertEqual(offline_state["pathname"], "/leagues/premier-league/top-transfers/")
            self.assertFalse(
                offline_state["hasOfflineHeading"],
                "Cached League Mode page must replay offline instead of offline.html",
            )
            self.assertEqual(
                offline_state["errorToasts"],
                [],
                f"Cached League Mode page must show zero .fa-toast-error toasts offline, got: {offline_state['errorToasts']}",
            )
            self.assertEqual(
                offline_503_urls,
                [],
                f"Cached League Mode page must trigger zero HTTP 503 responses offline, got: {offline_503_urls}",
            )
            self.assertTrue(
                offline_state["hasOpenChallengeBtn"],
                "Open Challenge header trigger should remain mounted offline",
            )
            guard.assert_no_errors("cached league mode page replays offline without error toasts")

            # Explicit click on uncached Open Challenge while offline must still show a single error toast
            page.locator("#fa-open-challenge-btn").click()
            page.wait_for_function(
                "() => document.querySelectorAll('.fa-toast-error').length === 1",
                timeout=5000,
            )
            click_toasts = page.evaluate(
                "() => Array.from(document.querySelectorAll('.fa-toast-error')).map((e) => e.textContent?.trim() || '')"
            )
            self.assertEqual(
                len(click_toasts),
                1,
                f"Explicit offline click on Open Challenge must show a single error toast, got: {click_toasts}",
            )
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
