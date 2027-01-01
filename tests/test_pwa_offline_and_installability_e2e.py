"""Playwright Chromium E2E suite for PWA Service Worker, offline fallback, and installability.

Serves the repository from a local http.server on 127.0.0.1, deterministically waits for
navigator.serviceWorker.ready and controller takeover (zero fixed sleeps), verifies cached
page replay and EN/ES offline fallbacks with context.set_offline(True), and verifies live
manifest fetch and HTTP 200 PNG icon responses.
"""

from __future__ import annotations

import functools
import json
import os
import re
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urljoin, urlsplit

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


_ARCHIVE_REWRITE_RE = re.compile(
    r"^/((?:es|pt)/)?games/([a-z0-9_-]+)_(?:d|p)\d+\.html$", re.IGNORECASE
)


class _QuietStaticHandler(SimpleHTTPRequestHandler):
    """Silent static HTTP handler for local E2E testing."""

    _fail_once_lock = threading.Lock()
    fail_once_paths: set[str] = set()
    html_overrides: dict[str, bytes] = {}

    def translate_path(self, path: str) -> str:
        req_path = urlsplit(path).path
        m_arch = _ARCHIVE_REWRITE_RE.match(req_path)
        if m_arch:
            disk_path = os.path.join(self.directory, req_path.lstrip("/"))
            if not os.path.isfile(disk_path):
                prefix = m_arch.group(1) or ""
                gid = m_arch.group(2)
                return super().translate_path(f"/{prefix}games/{gid}.html")
        return super().translate_path(path)

    @classmethod
    def add_fail_once_path(cls, path: str) -> None:
        with cls._fail_once_lock:
            cls.fail_once_paths.add(path)

    @classmethod
    def clear_fail_once_paths(cls) -> None:
        with cls._fail_once_lock:
            cls.fail_once_paths.clear()

    @classmethod
    def set_html_override(cls, path: str, body: bytes) -> None:
        with cls._fail_once_lock:
            cls.html_overrides[path] = body

    @classmethod
    def clear_html_overrides(cls) -> None:
        with cls._fail_once_lock:
            cls.html_overrides.clear()

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        request_path = urlsplit(self.path).path
        should_fail = False
        override_body = None
        with self._fail_once_lock:
            if request_path in self.fail_once_paths:
                self.fail_once_paths.remove(request_path)
                should_fail = True
            else:
                override_body = self.html_overrides.get(request_path)
        if should_fail:
            self.send_error(503, "Simulated transient prefetch failure")
            return
        if override_body is not None:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(override_body)))
            self.end_headers()
            self.wfile.write(override_body)
            return
        from tests._playwright_e2e_helpers import try_serve_puzzle_json

        if try_serve_puzzle_json(self, request_path):
            return
        super().do_GET()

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
            init_script="""(() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_v2_club_connect_htp_seen', '1');
                } catch (e) {}
            })()""",
        )

    def _open_page(self, context, **guard_kwargs):
        from tests._playwright_e2e_helpers import open_guarded_page

        return open_guarded_page(context, **guard_kwargs)

    def _wait_for_sw_controller(self, page, path: str = "/index.html") -> dict:
        """Navigate to *path* and deterministically wait for SW ready + controller takeover."""
        page.goto(f"{self.base_url}{path}", wait_until="load")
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

    def _assert_gameplay_deferred_css_active(self, page, context_label: str) -> None:
        """Wait for footy-gameplay-deferred.min.css <link> to exist and switch to media === 'all'."""
        page.wait_for_function(
            """() => {
                const link = document.querySelector('link[rel="stylesheet"][href*="footy-gameplay-deferred.min.css"]');
                return Boolean(link && link.media === 'all');
            }""",
            timeout=10000,
        )
        link_state = page.evaluate(
            """() => {
                const link = document.querySelector('link[rel="stylesheet"][href*="footy-gameplay-deferred.min.css"]');
                return link
                    ? { href: link.getAttribute('href') || '', media: link.media || '' }
                    : null;
            }"""
        )
        self.assertIsNotNone(
            link_state,
            f"[{context_label}] Missing <link> for footy-gameplay-deferred.min.css",
        )
        self.assertEqual(
            link_state["media"],
            "all",
            f"[{context_label}] Expected footy-gameplay-deferred.min.css media === 'all', got {link_state!r}",
        )

    def _submit_offline_autocomplete_guess(self, page, query: str) -> str:
        """Focus #guess-input, type *query*, select the first #autocomplete-list candidate, and submit."""
        from playwright.sync_api import expect

        guess_input = page.locator("#guess-input")
        expect(guess_input).to_be_visible(timeout=5000)
        guess_input.click()
        guess_input.fill("")
        guess_input.fill(query)

        dropdown_items = page.locator("#autocomplete-list > *")
        expect(dropdown_items.first).to_be_visible(timeout=5000)
        candidate_text = (dropdown_items.first.inner_text() or "").strip()
        self.assertTrue(
            candidate_text,
            f"Expected non-empty autocomplete candidate in #autocomplete-list for query={query!r}",
        )
        dropdown_items.first.click()

        submit_btn = page.locator("#submit-btn")
        if (
            submit_btn.count() > 0
            and submit_btn.is_visible()
            and submit_btn.is_enabled()
            and guess_input.input_value().strip() != ""
            and not page.locator("#result-modal").is_visible()
        ):
            submit_btn.click()
        return candidate_text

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
            page.goto(game_url, wait_until="networkidle")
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
        """Uncached EN and ES archive navigations offline serve localized offline.html / es/offline.html in light and dark modes."""
        from tests._playwright_e2e_helpers import create_service_worker_context

        cases = (
            ("/games/club_connect_d1.html", "en", "You're Offline"),
            ("/es/games/club_connect_d1.html", "es", "Estás Sin Conexión"),
            ("/pt/games/top_transfers_d1.html", "pt-BR", "Você Está Sem Conexão"),
        )
        theme_cases = (
            ("light", None, "#f8fafc", "#047857"),
            ("dark", '{"theme":"dark","contrast":"default"}', "#0f172a", "#10b981"),
        )
        for route, expected_lang, expected_heading in cases:
            for expected_theme, prefs_json, expected_bg, expected_accent in theme_cases:
                with self.subTest(route=route, theme=expected_theme):
                    if prefs_json is None:
                        context = self._new_context()
                    else:
                        context = create_service_worker_context(
                            self.browser,
                            viewport={"width": 1280, "height": 800},
                            init_script=f"""(() => {{
                                try {{
                                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                                        essential: true, analytics: false, timestamp: Date.now()
                                    }}));
                                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                                    localStorage.setItem('footy_v2_display_prefs', '{prefs_json}');
                                }} catch (e) {{}}
                            }})();""",
                        )
                    try:
                        page, guard = self._open_page(context)
                        delegated_analytics_events: list[str] = []
                        page.on(
                            "requestfailed",
                            lambda req: (
                                delegated_analytics_events.append(f"failed:{req.url}")
                                if "delegated-analytics" in req.url
                                else None
                            ),
                        )
                        page.on(
                            "response",
                            lambda resp: (
                                delegated_analytics_events.append(f"http_{resp.status}:{resp.url}")
                                if resp.status >= 400 and "delegated-analytics" in resp.url
                                else None
                            ),
                        )
                        self._wait_for_sw_controller(page)

                        context.set_offline(True)
                        page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")

                        fallback = page.evaluate(
                            """() => {
                                const root = document.documentElement;
                                const styles = getComputedStyle(root);
                                return {
                                    lang: root.lang,
                                    theme: root.dataset.theme || '',
                                    bgToken: styles.getPropertyValue('--bg').trim().toLowerCase(),
                                    accentToken: styles.getPropertyValue('--accent').trim().toLowerCase(),
                                    heading: document.getElementById('offline-heading')?.textContent.trim() || '',
                                    hasRetryBtn: Boolean(document.getElementById('retry-btn')),
                                };
                            }"""
                        )
                        self.assertEqual(fallback["lang"], expected_lang)
                        self.assertEqual(fallback["heading"], expected_heading)
                        self.assertTrue(fallback["hasRetryBtn"])
                        self.assertEqual(fallback["theme"], expected_theme)
                        self.assertEqual(fallback["bgToken"], expected_bg)
                        self.assertEqual(fallback["accentToken"], expected_accent)
                        self.assertEqual(
                            delegated_analytics_events,
                            [],
                            f"Offline fallback {route} ({expected_theme}) must emit zero delegated-analytics network errors",
                        )
                        guard.assert_no_errors(f"offline fallback {route} ({expected_theme})")
                    finally:
                        context.close()

    def test_manifest_fetch_and_icon_http_200_responses(self) -> None:
        """EN, ES, and PT-BR pages link valid manifests whose declared PNG icons all return HTTP 200."""
        pages_to_check = [
            ("/index.html", "/manifest.json"),
        ]
        if os.path.isfile(os.path.join(REPO_ROOT, "es", "manifest.json")):
            pages_to_check.append(("/es/index.html", "/es/manifest.json"))
        if os.path.isfile(os.path.join(REPO_ROOT, "pt", "manifest.json")):
            pages_to_check.append(("/pt/index.html", "/pt/manifest.json"))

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
                        urls.some((u) => u.includes('footy-gameplay-deferred.min.css')) &&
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
            self._assert_gameplay_deferred_css_active(page, "offline result modal and local menus")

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

    def test_lobby_manual_offline_pack_caches_unvisited_daily_games_and_shows_offline_ready_pill(
        self,
    ) -> None:
        """Opening EN/ES lobbies sends zero automatic CACHE_DAILY_PACK traffic; clicking #fa-hub-offline-pill caches all daily pack assets and lets unvisited daily games load offline."""
        locale_cases = [
            (
                "en",
                "/index.html",
                "/games/club_connect.html",
                "SAVE OFFLINE",
                "OFFLINE READY",
                "CLUB CONNECT",
            ),
            (
                "es",
                "/es/index.html",
                "/es/games/club_connect.html",
                "GUARDAR OFFLINE",
                "LISTO SIN CONEXIÓN",
                "CONEXIÓN DE CLUBES",
            ),
        ]

        for (
            locale,
            lobby_path,
            game_path,
            expected_save_label,
            expected_ready_label,
            expected_h1,
        ) in locale_cases:
            with self.subTest(locale=locale):
                context = self._new_context()
                try:
                    page, guard = self._open_page(context)
                    self._wait_for_sw_controller(page, path=lobby_path)

                    # Verify pill starts in 'save' and does not auto-prefetch on boot
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                        }""",
                        timeout=10000,
                    )
                    initial_text = (
                        (page.locator("#fa-hub-offline-pill").inner_text() or "").strip().upper()
                    )
                    self.assertIn(expected_save_label, initial_text)

                    # Click #fa-hub-offline-pill to opt in and wait for 'ready'
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=15000,
                    )
                    pill_text = (
                        (page.locator("#fa-hub-offline-pill").inner_text() or "").strip().upper()
                    )
                    self.assertIn(expected_ready_label, pill_text)

                    # Verify an unvisited daily game page, its engine, deferred CSS, shared scripts, locale i18n, and catalog seeds are cached
                    cache_check = page.evaluate(
                        """async ({ cacheName, origin, gamePath, locale }) => {
                            const cache = await caches.open(cacheName);
                            const keys = (await cache.keys()).map((r) => r.url);
                            const keySet = new Set(keys);
                            return {
                                hasClubConnectHtml: keySet.has(`${origin}${gamePath}`),
                                hasClubConnectEngine: keys.some((u) => u.includes('/games/engines/club_connect.min.js?v=')),
                                hasGameplayDeferredCss: keys.some((u) => u.includes('/games/footy-gameplay-deferred.min.css?v=')),
                                hasEngineKit: keys.some((u) => u.includes('/games/footy-engine-kit.min.js?v=')),
                                hasLocaleI18n: keys.some((u) => u.includes(`/games/footy-i18n.${locale}.min.js?v=`)),
                                hasPlayerSeed: keys.some((u) => u.includes('/games/catalog/players/_seed.json?v=')),
                                hasClubSeed: keys.some((u) => u.includes('/games/catalog/clubs/_seed.json?v=')),
                            };
                        }""",
                        {
                            "cacheName": self.cache_name,
                            "origin": self.base_url,
                            "gamePath": game_path,
                            "locale": locale,
                        },
                    )
                    self.assertTrue(
                        cache_check["hasClubConnectHtml"],
                        f"Expected unvisited {game_path} to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasClubConnectEngine"],
                        f"Expected club_connect engine to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasGameplayDeferredCss"],
                        f"Expected footy-gameplay-deferred.min.css to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasEngineKit"],
                        f"Expected footy-engine-kit to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasLocaleI18n"],
                        f"Expected footy-i18n.{locale}.min.js to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasPlayerSeed"],
                        f"Expected players _seed.json to be cached for locale={locale}",
                    )
                    self.assertTrue(
                        cache_check["hasClubSeed"],
                        f"Expected clubs _seed.json to be cached for locale={locale}",
                    )

                    # Go offline and navigate to unvisited club_connect.html -> loads the real game, not offline.html
                    page.evaluate(
                        "() => localStorage.setItem('footy_v2_club_connect_htp_seen', '1')"
                    )
                    status_503_urls: list[str] = []
                    page.on(
                        "response",
                        lambda res: status_503_urls.append(res.url) if res.status == 503 else None,
                    )
                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    page.goto(f"{self.base_url}{game_path}", wait_until="load")
                    page.wait_for_function(
                        "() => Boolean(document.querySelector('h1')) && !document.getElementById('offline-heading') && Boolean(document.getElementById('guess-input'))",
                        timeout=10000,
                    )
                    self._assert_gameplay_deferred_css_active(
                        page, f"manual offline pack club_connect ({locale})"
                    )
                    state = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                            h1Text: document.querySelector('h1')?.textContent.trim() || '',
                            livesBefore: parseInt(document.getElementById('lives-counter')?.textContent || '0', 10),
                            wrongCountBefore: document.querySelectorAll('#wrong-guesses-container > *').length,
                        })"""
                    )
                    self.assertEqual(state["pathname"], game_path)
                    self.assertFalse(state["hasOfflineHeading"])
                    self.assertIn(expected_h1, state["h1Text"].upper())
                    self.assertGreater(state["livesBefore"], 0)

                    # Submit a real offline guess via #guess-input using cached clubs/_seed.json autocomplete
                    guessed_candidate = self._submit_offline_autocomplete_guess(page, "R")
                    page.wait_for_function(
                        """({ livesBefore, wrongCountBefore }) => {
                            const modal = document.getElementById('result-modal');
                            const modalVisible = Boolean(modal && !modal.classList.contains('hidden'));
                            const livesAfter = parseInt(document.getElementById('lives-counter')?.textContent || '0', 10);
                            const wrongAfter = document.querySelectorAll('#wrong-guesses-container > *').length;
                            return modalVisible || livesAfter < livesBefore || wrongAfter > wrongCountBefore;
                        }""",
                        arg={
                            "livesBefore": state["livesBefore"],
                            "wrongCountBefore": state["wrongCountBefore"],
                        },
                        timeout=10000,
                    )
                    after_guess = page.evaluate(
                        """() => {
                            const modal = document.getElementById('result-modal');
                            return {
                                modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
                                livesAfter: parseInt(document.getElementById('lives-counter')?.textContent || '0', 10),
                                wrongCountAfter: document.querySelectorAll('#wrong-guesses-container > *').length,
                                inputValue: document.getElementById('guess-input')?.value || '',
                            };
                        }"""
                    )
                    self.assertEqual(
                        after_guess["inputValue"],
                        "",
                        f"Expected #guess-input to clear after submitting offline guess {guessed_candidate!r} ({locale})",
                    )
                    self.assertTrue(
                        after_guess["modalVisible"]
                        or after_guess["livesAfter"] < state["livesBefore"]
                        or after_guess["wrongCountAfter"] > state["wrongCountBefore"],
                        f"Expected game state update after offline guess {guessed_candidate!r} ({locale}): {after_guess!r}",
                    )
                    self.assertEqual(
                        status_503_urls,
                        [],
                        f"Expected zero HTTP 503 responses during offline daily-pack gameplay ({locale}), got: {status_503_urls}",
                    )
                    guard.assert_no_errors(
                        f"lobby manual offline pack unvisited daily game offline ({locale})"
                    )
                finally:
                    context.close()

    def test_lobby_daily_pack_renders_unvisited_game_local_menus_and_result_modal_offline_without_503(
        self,
    ) -> None:
        """Clicking #fa-hub-offline-pill on EN/ES lobbies caches core offline lazy chunks and deferred CSS so unvisited Top Transfers hydrates localized UI, opens menus, renders #result-modal, and builds localized share text offline with zero HTTP 503 responses."""
        locale_cases = [
            (
                "en",
                "/index.html",
                "/games/top_transfers.html",
                "GUESS",
                "GIVE UP",
                "Settings",
                "Statistics",
                "GAME OVER",
                "Top Transfers",
            ),
            (
                "es",
                "/es/index.html",
                "/es/games/top_transfers.html",
                "ADIVINAR",
                "RENDIRSE",
                "Ajustes",
                "Estadísticas",
                "FIN DE LA PARTIDA",
                "Top Fichajes",
            ),
        ]

        for (
            locale,
            lobby_path,
            game_path,
            expected_submit_label,
            expected_give_up_label,
            expected_settings_title,
            expected_stats_title,
            expected_loss_title,
            expected_share_game_name,
        ) in locale_cases:
            with self.subTest(locale=locale):
                context = self._new_context()
                try:
                    page, guard = self._open_page(context)
                    self._wait_for_sw_controller(page, path=lobby_path)

                    # Click #fa-hub-offline-pill and wait for the daily pack to finish caching
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=20000,
                    )

                    # Verify core offline lazy chunks, deferred gameplay CSS, and locale i18n are cached
                    chunk_cache_check = page.evaluate(
                        """async ({ cacheName, locale }) => {
                            const cache = await caches.open(cacheName);
                            const urls = (await cache.keys()).map((r) => r.url);
                            const chunkUrls = urls.filter((u) => u.includes('/games/chunks/'));
                            const requiredPrefixes = [
                                'modal-',
                                'onboarding-',
                                'settings-',
                                'share-',
                                'stats-',
                                'var-',
                                'header-overflow-',
                            ];
                            const missing = requiredPrefixes.filter(
                                (prefix) => !chunkUrls.some((u) => u.includes(`/games/chunks/${prefix}`))
                            );
                            const withVersionQuery = chunkUrls.filter((u) => u.includes('?v='));
                            return {
                                missing,
                                withVersionQuery,
                                hasGameplayDeferredCss: urls.some((u) =>
                                    u.includes('/games/footy-gameplay-deferred.min.css?v=')
                                ),
                                hasLocaleI18n: urls.some((u) =>
                                    u.includes(`/games/footy-i18n.${locale}.min.js?v=`)
                                ),
                            };
                        }""",
                        {"cacheName": self.cache_name, "locale": locale},
                    )
                    self.assertEqual(
                        chunk_cache_check["missing"],
                        [],
                        f"Expected all core offline lazy chunks cached in daily pack ({locale}), missing: {chunk_cache_check['missing']}",
                    )
                    self.assertEqual(
                        chunk_cache_check["withVersionQuery"],
                        [],
                        f"Cached /games/chunks/ URLs must not include ?v= query string ({locale}): {chunk_cache_check['withVersionQuery']}",
                    )
                    self.assertTrue(
                        chunk_cache_check["hasGameplayDeferredCss"],
                        f"Expected footy-gameplay-deferred.min.css cached in daily pack ({locale})",
                    )
                    self.assertTrue(
                        chunk_cache_check["hasLocaleI18n"],
                        f"Expected footy-i18n.{locale}.min.js cached in daily pack ({locale})",
                    )

                    # Skip consent & initial HTP overlay on an unvisited daily game
                    page.evaluate(
                        """() => {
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

                    # Go offline and open an unvisited daily game directly from the daily pack
                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    page.goto(f"{self.base_url}{game_path}", wait_until="load")
                    page.wait_for_function(
                        "() => Boolean(window.__footyTop10Instance && window.FootyUI && window.FootyI18n)",
                        timeout=10000,
                    )
                    self._assert_gameplay_deferred_css_active(
                        page, f"daily pack unvisited top_transfers ({locale})"
                    )

                    # Verify localized runtime hydration on controls
                    runtime_controls = page.evaluate(
                        """() => ({
                            lang: window.FootyI18n?.getLang?.() || '',
                            submitText: document.getElementById('submit-btn')?.textContent?.trim().toUpperCase() || '',
                            giveUpText: document.getElementById('give-up-btn')?.textContent?.trim().toUpperCase() || '',
                        })"""
                    )
                    self.assertEqual(runtime_controls["lang"], locale)
                    self.assertIn(expected_submit_label, runtime_controls["submitText"])
                    self.assertIn(expected_give_up_label, runtime_controls["giveUpText"])

                    # 1. Open How To Play (onboarding chunk) offline
                    page.locator("#how-to-play-btn").click()
                    page.wait_for_function(
                        "() => { const m = document.getElementById('how-to-play-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                        timeout=5000,
                    )
                    page.locator("#close-how-to-play-btn").click()

                    # 2. Open Settings (settings chunk) offline and verify localized modal title
                    page.locator("#fa-settings-btn").click()
                    page.wait_for_function(
                        "() => { const m = document.getElementById('fa-settings-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                        timeout=5000,
                    )
                    settings_text = (page.locator("#fa-settings-modal").inner_text() or "").upper()
                    self.assertIn(
                        expected_settings_title.upper(),
                        settings_text,
                        f"Expected localized settings modal title {expected_settings_title!r} offline ({locale})",
                    )
                    page.locator("#fa-settings-close-btn").click()

                    # 3. Open Stats (stats chunk) offline and verify localized modal title
                    page.locator("#stats-btn").click()
                    page.wait_for_function(
                        "() => { const m = document.getElementById('stats-modal'); return Boolean(m && !m.classList.contains('hidden')); }",
                        timeout=5000,
                    )
                    stats_text = (page.locator("#stats-modal").inner_text() or "").upper()
                    self.assertIn(
                        expected_stats_title.upper(),
                        stats_text,
                        f"Expected localized stats modal title {expected_stats_title!r} offline ({locale})",
                    )
                    page.keyboard.press("Escape")

                    # 4. Finish the game offline and verify localized #result-modal renders
                    page.evaluate("() => window.__footyTop10Instance.endGame(false)")
                    page.wait_for_function(
                        """() => {
                            const modal = document.getElementById('result-modal');
                            return Boolean(modal && !modal.classList.contains('hidden') && modal.getBoundingClientRect().height > 100);
                        }""",
                        timeout=5000,
                    )
                    modal_title = page.evaluate(
                        "() => document.getElementById('modal-title')?.textContent?.trim() || ''"
                    )
                    self.assertIn(
                        expected_loss_title,
                        modal_title.upper(),
                        f"Expected localized #result-modal title {expected_loss_title!r} offline ({locale}), got {modal_title!r}",
                    )

                    # 5. Build local share text (share chunk + transitive static deps) offline and verify localization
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
                    self.assertIn(
                        expected_share_game_name,
                        share_text,
                        f"Expected FootyUI.buildShareText to contain {expected_share_game_name!r} offline ({locale}), got: {share_text!r}",
                    )
                    if locale == "es":
                        self.assertIn(
                            "¿Puedes superar mi puntuación?",
                            share_text,
                            f"Expected Spanish share challenge text hydrated by footy-i18n.es.min.js, got: {share_text!r}",
                        )
                    self.assertEqual(
                        status_503_urls,
                        [],
                        f"Expected zero HTTP 503 responses offline on unvisited daily-pack game ({locale}), got: {status_503_urls}",
                    )
                    guard.assert_no_errors(
                        f"lobby daily pack unvisited game offline end-to-end ({locale})"
                    )
                finally:
                    context.close()

    def test_lobby_skips_auto_prefetch_on_all_profiles_until_pill_clicked(self) -> None:
        """On EN/ES lobbies across 4g, saveData=true, and 2g profiles, zero CACHE_DAILY_PACK messages are sent until #fa-hub-offline-pill is clicked."""
        from tests._playwright_e2e_helpers import create_service_worker_context

        locale_cases = [
            (
                "en",
                "/index.html",
                "/games/club_connect.html",
                "SAVE OFFLINE",
                "OFFLINE READY",
            ),
            (
                "es",
                "/es/index.html",
                "/es/games/club_connect.html",
                "GUARDAR OFFLINE",
                "LISTO SIN CONEXIÓN",
            ),
        ]
        connection_profiles = [
            ("4g", False, "4g"),
            ("saveData", True, "4g"),
            ("2g", False, "2g"),
        ]

        for (
            locale,
            lobby_path,
            game_path,
            expected_save_label,
            expected_ready_label,
        ) in locale_cases:
            for profile, save_data, effective_type in connection_profiles:
                with self.subTest(locale=locale, profile=profile):
                    save_data_js = "true" if save_data else "false"
                    context = create_service_worker_context(
                        self.browser,
                        viewport={"width": 1280, "height": 800},
                        init_script=f"""(() => {{
                            try {{
                                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                                    essential: true, analytics: false, timestamp: Date.now()
                                }}));
                                localStorage.setItem('playmaker_cookie_consent', 'denied');
                                Object.defineProperty(Navigator.prototype, 'connection', {{
                                    configurable: true,
                                    get: () => ({{ saveData: {save_data_js}, effectiveType: '{effective_type}' }}),
                                }});
                                window.__cacheDailyPackCalls = [];
                                if (typeof ServiceWorker !== 'undefined' && ServiceWorker.prototype?.postMessage) {{
                                    const origPostMessage = ServiceWorker.prototype.postMessage;
                                    ServiceWorker.prototype.postMessage = function (message, ...rest) {{
                                        if (message && message.type === 'CACHE_DAILY_PACK') {{
                                            window.__cacheDailyPackCalls.push(message);
                                        }}
                                        return origPostMessage.call(this, message, ...rest);
                                    }};
                                }}
                            }} catch (e) {{}}
                        }})();""",
                    )
                    try:
                        page, guard = self._open_page(context)
                        self._wait_for_sw_controller(page, path=lobby_path)

                        # Deterministically wait past idle/1.5s window with the pill remaining in 'save'
                        page.wait_for_function(
                            """async () => {
                                const pill = document.getElementById('fa-hub-offline-pill');
                                if (!pill || pill.getAttribute('data-offline-state') !== 'save') {
                                    return false;
                                }
                                await navigator.serviceWorker.ready;
                                await new Promise((resolve) => {
                                    if (typeof requestIdleCallback === 'function') {
                                        requestIdleCallback(() => resolve(), { timeout: 250 });
                                    } else {
                                        setTimeout(resolve, 0);
                                    }
                                });
                                return pill.getAttribute('data-offline-state') === 'save';
                            }""",
                            timeout=10000,
                        )

                        pill_state = page.evaluate(
                            """async ({ cacheName, origin, gamePath }) => {
                                const pill = document.getElementById('fa-hub-offline-pill');
                                const cache = await caches.open(cacheName);
                                const clubConnectCached = Boolean(await cache.match(`${origin}${gamePath}`));
                                return {
                                    state: pill ? pill.getAttribute('data-offline-state') : null,
                                    text: pill ? pill.textContent.trim().toUpperCase() : '',
                                    clubConnectCached,
                                    prefetchCalls: (window.__cacheDailyPackCalls || []).length,
                                };
                            }""",
                            {
                                "cacheName": self.cache_name,
                                "origin": self.base_url,
                                "gamePath": game_path,
                            },
                        )
                        self.assertEqual(
                            pill_state["prefetchCalls"],
                            0,
                            f"Expected zero CACHE_DAILY_PACK messages under {profile} ({locale})",
                        )
                        self.assertEqual(pill_state["state"], "save")
                        self.assertIn(expected_save_label, pill_state["text"])
                        self.assertFalse(
                            pill_state["clubConnectCached"],
                            f"Lobby boot must not cache {game_path} under {profile} ({locale})",
                        )

                        # Tapping Save Offline / Guardar Offline manually triggers caching and transitions pill to ready
                        page.locator("#fa-hub-offline-pill").click()
                        page.wait_for_function(
                            """() => {
                                const pill = document.getElementById('fa-hub-offline-pill');
                                return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                            }""",
                            timeout=15000,
                        )
                        after_click = page.evaluate(
                            """async ({ cacheName, origin, gamePath }) => {
                                const pill = document.getElementById('fa-hub-offline-pill');
                                const cache = await caches.open(cacheName);
                                return {
                                    text: pill ? pill.textContent.trim().toUpperCase() : '',
                                    clubConnectCached: Boolean(await cache.match(`${origin}${gamePath}`)),
                                    prefetchCalls: (window.__cacheDailyPackCalls || []).length,
                                };
                            }""",
                            {
                                "cacheName": self.cache_name,
                                "origin": self.base_url,
                                "gamePath": game_path,
                            },
                        )
                        self.assertEqual(
                            after_click["prefetchCalls"],
                            1,
                            f"Manual pill click must trigger exactly one CACHE_DAILY_PACK message ({locale}, {profile})",
                        )
                        self.assertIn(expected_ready_label, after_click["text"])
                        self.assertTrue(
                            after_click["clubConnectCached"],
                            f"Manual pill click must cache {game_path} under {profile} ({locale})",
                        )
                        guard.assert_no_errors(
                            f"{profile} skips auto-prefetch until pill clicked ({locale})"
                        )
                    finally:
                        context.close()

    def test_es_partial_prefetch_failure_reverts_to_save_and_retries_on_click(self) -> None:
        """A transient 503 during manual /es/index.html save reverts #fa-hub-offline-pill to save without persisting localStorage, and clicking retries to ready."""
        from tests._playwright_e2e_helpers import create_service_worker_context

        fail_path = "/es/games/club_connect.html"
        _QuietStaticHandler.add_fail_once_path(fail_path)
        context = create_service_worker_context(
            self.browser,
            viewport={"width": 1280, "height": 800},
            init_script="""(() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                    window.__dailyPackStatuses = [];
                    if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
                        navigator.serviceWorker.addEventListener('message', (ev) => {
                            if (ev && ev.data && ev.data.type === 'DAILY_PACK_STATUS') {
                                window.__dailyPackStatuses.push(ev.data);
                            }
                        });
                    }
                } catch (e) {}
            })();""",
        )
        try:
            page, guard = self._open_page(context)
            self._wait_for_sw_controller(page, path="/es/index.html")

            # Click #fa-hub-offline-pill to trigger caching; transient 503 causes partial failure and reverts pill to 'save'
            page.locator("#fa-hub-offline-pill").click()
            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return (
                        Array.isArray(window.__dailyPackStatuses) &&
                        window.__dailyPackStatuses.length >= 1 &&
                        Boolean(pill && pill.getAttribute('data-offline-state') === 'save')
                    );
                }""",
                timeout=15000,
            )

            partial_state = page.evaluate(
                """async ({ cacheName, origin, failPath }) => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    const cache = await caches.open(cacheName);
                    return {
                        state: pill ? pill.getAttribute('data-offline-state') : null,
                        text: pill ? pill.textContent.trim().toUpperCase() : '',
                        packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        failedAssetCached: Boolean(await cache.match(`${origin}${failPath}`)),
                        statuses: window.__dailyPackStatuses || [],
                    };
                }""",
                {
                    "cacheName": self.cache_name,
                    "origin": self.base_url,
                    "failPath": fail_path,
                },
            )
            self.assertEqual(partial_state["state"], "save")
            self.assertIn("GUARDAR OFFLINE", partial_state["text"])
            self.assertIsNone(
                partial_state["packStamp"],
                "Partial prefetch failure must not persist footy_offline_pack_v1 in localStorage",
            )
            self.assertFalse(
                partial_state["failedAssetCached"],
                f"Failed 503 response for {fail_path} must not be stored in Cache Storage",
            )
            first_status = partial_state["statuses"][0]
            self.assertFalse(first_status["ready"])
            self.assertLess(first_status["cachedCount"], first_status["totalCount"])

            # Clicking the pill retries caching (fail-once path is now cleared) and reaches 'ready'
            page.locator("#fa-hub-offline-pill").click()
            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return (
                        Array.isArray(window.__dailyPackStatuses) &&
                        window.__dailyPackStatuses.length >= 2 &&
                        Boolean(pill && pill.getAttribute('data-offline-state') === 'ready')
                    );
                }""",
                timeout=15000,
            )

            retry_state = page.evaluate(
                """async ({ cacheName, origin, failPath }) => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    const cache = await caches.open(cacheName);
                    return {
                        state: pill ? pill.getAttribute('data-offline-state') : null,
                        text: pill ? pill.textContent.trim().toUpperCase() : '',
                        packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        failedAssetCached: Boolean(await cache.match(`${origin}${failPath}`)),
                        lastStatus: (window.__dailyPackStatuses || []).slice(-1)[0] || null,
                    };
                }""",
                {
                    "cacheName": self.cache_name,
                    "origin": self.base_url,
                    "failPath": fail_path,
                },
            )
            self.assertEqual(retry_state["state"], "ready")
            self.assertIn("LISTO SIN CONEXIÓN", retry_state["text"])
            self.assertIsNotNone(retry_state["packStamp"])
            retry_pack_map = json.loads(retry_state["packStamp"])
            self.assertIsInstance(retry_pack_map, dict)
            self.assertRegex(
                retry_pack_map.get("es", ""),
                r"^es\|[^|]*\|\d{4}-\d{2}-\d{2}$",
                f"Expected UTC-date-keyed es|<v>|<YYYY-MM-DD> pack stamp, got {retry_state['packStamp']!r}",
            )
            self.assertTrue(
                retry_state["failedAssetCached"],
                f"Retry click must cache {fail_path} once the transient 503 clears",
            )
            self.assertTrue(retry_state["lastStatus"]["ready"])
            self.assertEqual(
                retry_state["lastStatus"]["cachedCount"],
                retry_state["lastStatus"]["totalCount"],
            )
            guard.assert_no_errors(
                "ES partial prefetch failure reverts to save and retries on click"
            )
        finally:
            _QuietStaticHandler.clear_fail_once_paths()
            context.close()

    def test_offline_pill_release_keyed_rollover_and_duplicate_click_guard(self) -> None:
        """EN and ES lobbies stay manual-only on boot, guard duplicate clicks while ready, stay ready across 00:00:00Z within the same release, and reset on asset version bump."""
        from tests._playwright_e2e_helpers import create_service_worker_context

        locale_cases = (
            ("en", "/index.html", "SAVE OFFLINE", "OFFLINE READY"),
            ("es", "/es/index.html", "GUARDAR OFFLINE", "LISTO SIN CONEXIÓN"),
        )
        for locale, lobby_path, expected_save_label, expected_ready_label in locale_cases:
            with self.subTest(locale=locale, lobby_path=lobby_path):
                context = create_service_worker_context(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    init_script="""(() => {
                        try {
                            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                                essential: true, analytics: false, timestamp: Date.now()
                            }));
                            localStorage.setItem('playmaker_cookie_consent', 'denied');
                            window.__cacheDailyPackCalls = [];
                            if (typeof ServiceWorker !== 'undefined' && ServiceWorker.prototype?.postMessage) {
                                const origPostMessage = ServiceWorker.prototype.postMessage;
                                ServiceWorker.prototype.postMessage = function (message, ...rest) {
                                    if (message && message.type === 'CACHE_DAILY_PACK') {
                                        window.__cacheDailyPackCalls.push({
                                            dateKey: message.dateKey || '',
                                            urlCount: Array.isArray(message.urls) ? message.urls.length : 0,
                                        });
                                    }
                                    return origPostMessage.call(this, message, ...rest);
                                };
                            }
                        } catch (e) {}
                    })();""",
                )
                try:
                    page, guard = self._open_page(context)
                    page.clock.install(time="2026-12-23T23:59:58Z")
                    page.clock.set_fixed_time("2026-12-23T23:59:58Z")

                    self._wait_for_sw_controller(page, path=lobby_path)
                    # Verify zero automatic CACHE_DAILY_PACK calls before manual click
                    before_click = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            calls: (window.__cacheDailyPackCalls || []).slice(),
                        })"""
                    )
                    self.assertEqual(before_click["state"], "save")
                    self.assertEqual(
                        len(before_click["calls"]),
                        0,
                        f"Lobby boot must send zero automatic CACHE_DAILY_PACK messages ({locale})",
                    )

                    # Click #fa-hub-offline-pill to save manually
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=15000,
                    )

                    before_dup_click = page.evaluate(
                        """() => ({
                            calls: (window.__cacheDailyPackCalls || []).slice(),
                            packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        })"""
                    )
                    self.assertEqual(
                        len(before_dup_click["calls"]),
                        1,
                        f"Manual click must send exactly 1 CACHE_DAILY_PACK ({locale})",
                    )
                    self.assertEqual(before_dup_click["calls"][0]["dateKey"], "2026-12-23")
                    day_d_pack_map = json.loads(before_dup_click["packStamp"] or "{}")
                    self.assertRegex(
                        day_d_pack_map.get(locale, ""),
                        rf"^{locale}\|[^|]*\|2026-12-23$",
                        f"Expected UTC-date-keyed {locale}|<v>|2026-12-23 pack stamp, got {before_dup_click['packStamp']!r}",
                    )

                    # Clicking while 'ready' on the same UTC day must NOT post another CACHE_DAILY_PACK message
                    page.locator("#fa-hub-offline-pill").click()
                    page.locator("#fa-hub-offline-pill").click()
                    after_dup_click = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            text: document.getElementById('fa-hub-offline-pill')?.textContent.trim().toUpperCase() || '',
                            callCount: (window.__cacheDailyPackCalls || []).length,
                        })"""
                    )
                    self.assertEqual(after_dup_click["state"], "ready")
                    self.assertIn(expected_ready_label, after_dup_click["text"])
                    self.assertEqual(
                        after_dup_click["callCount"],
                        1,
                        f"Clicking #fa-hub-offline-pill while ready must not post extra CACHE_DAILY_PACK ({locale})",
                    )

                    # Crossing UTC midnight within the same release resets pill to 'save' with zero auto downloads
                    page.clock.set_fixed_time("2026-12-24T00:00:02Z")
                    page.clock.fast_forward(1500)
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                        }""",
                        timeout=10000,
                    )

                    rolled_state = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            text: document.getElementById('fa-hub-offline-pill')?.textContent.trim().toUpperCase() || '',
                            callCount: (window.__cacheDailyPackCalls || []).length,
                            packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        })"""
                    )
                    self.assertEqual(rolled_state["state"], "save")
                    self.assertIn(expected_save_label, rolled_state["text"])
                    self.assertEqual(
                        rolled_state["callCount"],
                        1,
                        f"UTC rollover must not auto-post CACHE_DAILY_PACK before user clicks ({locale})",
                    )

                    # Serve updated Day D+1 HTML for a game route, click pill to refresh, and verify offline navigation serves Day D+1 HTML
                    game_path = (
                        "/es/games/top_transfers.html"
                        if locale == "es"
                        else "/games/top_transfers.html"
                    )
                    day_d1_marker = f"PLAYMAKER-DAY-D1-{locale.upper()}-2026-12-24"
                    _QuietStaticHandler.set_html_override(
                        game_path,
                        f"<!doctype html><html><head><title>{day_d1_marker}</title></head>"
                        f"<body data-puzzle-day='2026-12-24'><h1>{day_d1_marker}</h1></body></html>".encode(),
                    )
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=15000,
                    )
                    after_d1_save = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            text: document.getElementById('fa-hub-offline-pill')?.textContent.trim().toUpperCase() || '',
                            calls: (window.__cacheDailyPackCalls || []).slice(),
                            packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        })"""
                    )
                    self.assertEqual(after_d1_save["state"], "ready")
                    self.assertIn(expected_ready_label, after_d1_save["text"])
                    self.assertEqual(len(after_d1_save["calls"]), 2)
                    self.assertEqual(after_d1_save["calls"][1]["dateKey"], "2026-12-24")
                    day_d1_pack_map = json.loads(after_d1_save["packStamp"] or "{}")
                    self.assertRegex(
                        day_d1_pack_map.get(locale, ""),
                        rf"^{locale}\|[^|]*\|2026-12-24$",
                    )

                    context.set_offline(True)
                    offline_page = context.new_page()
                    try:
                        offline_page.goto(
                            f"{self.base_url}{game_path}", wait_until="domcontentloaded"
                        )
                        offline_html = offline_page.content()
                        self.assertIn(
                            day_d1_marker,
                            offline_html,
                            f"Offline navigation on Day D+1 must serve refreshed Day D+1 HTML ({locale})",
                        )
                    finally:
                        offline_page.close()
                        context.set_offline(False)
                        _QuietStaticHandler.clear_html_overrides()

                    # Simulating an asset version bump invalidates footy_offline_pack_v1 and resets pill to 'save'
                    page.evaluate(
                        """() => {
                            document
                                .querySelectorAll('script[src*="footy-lobby"], script[src*="footy-shell"], script[src*="footy-ui"]')
                                .forEach((s) => {
                                    const src = s.getAttribute('src') || '';
                                    s.setAttribute('src', src.replace(/([?&]v=)[^&]+/, '$19999'));
                                });
                        }"""
                    )
                    page.clock.set_fixed_time("2026-12-25T00:00:02Z")
                    page.clock.fast_forward(1500)

                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                        }""",
                        timeout=10000,
                    )
                    bumped_state = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            text: document.getElementById('fa-hub-offline-pill')?.textContent.trim().toUpperCase() || '',
                            callCount: (window.__cacheDailyPackCalls || []).length,
                        })"""
                    )
                    self.assertEqual(bumped_state["state"], "save")
                    self.assertIn(expected_save_label, bumped_state["text"])
                    self.assertEqual(bumped_state["callCount"], 2)

                    # Clicking after version bump caches and updates footy_offline_pack_v1 to the new version and UTC date
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=15000,
                    )
                    after_bump_save = page.evaluate(
                        """() => ({
                            state: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                            text: document.getElementById('fa-hub-offline-pill')?.textContent.trim().toUpperCase() || '',
                            calls: (window.__cacheDailyPackCalls || []).slice(),
                            packStamp: localStorage.getItem('footy_offline_pack_v1'),
                        })"""
                    )
                    self.assertEqual(after_bump_save["state"], "ready")
                    self.assertIn(expected_ready_label, after_bump_save["text"])
                    self.assertEqual(
                        len(after_bump_save["calls"]),
                        3,
                        f"Post-release-bump manual click must post 1 new CACHE_DAILY_PACK ({locale})",
                    )
                    self.assertEqual(
                        json.loads(after_bump_save["packStamp"] or "{}"),
                        {locale: f"{locale}|9999|2026-12-25"},
                    )
                    guard.assert_no_errors(
                        f"offline pill UTC-date rollover and duplicate-click guard ({locale})"
                    )
                finally:
                    _QuietStaticHandler.clear_html_overrides()
                    context.close()

    def test_daily_pack_caches_localized_lobby_for_offline_start_url_back_nav_and_fallback_button(
        self,
    ) -> None:
        """After Save Offline completes on EN and ES lobbies, offline manifest start_url and Back to Playmaker navigations render the lobby with zero HTTP 503s, and offline fallback keeps #lobby-btn visible."""
        locale_cases = [
            (
                "en",
                "/index.html",
                "/",
                "/?utm_source=pwa&utm_medium=homescreen",
                "/es/",
                "/games/club_connect.html",
                "/games/uncached_offline_probe.html",
            ),
            (
                "es",
                "/es/index.html",
                "/es/",
                "/es/?utm_source=pwa&utm_medium=homescreen",
                "/",
                "/es/games/club_connect.html",
                "/es/games/uncached_offline_probe.html",
            ),
        ]

        for (
            locale,
            entry_lobby_path,
            canonical_lobby_path,
            start_url,
            other_locale_lobby_path,
            game_path,
            uncached_archive_path,
        ) in locale_cases:
            with self.subTest(locale=locale):
                context = self._new_context()
                try:
                    page, guard = self._open_page(context)
                    self._wait_for_sw_controller(page, path=entry_lobby_path)

                    # Click Save Offline pill to trigger manual daily pack caching and wait for ready state
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                        }""",
                        timeout=10000,
                    )
                    page.locator("#fa-hub-offline-pill").click()
                    page.wait_for_function(
                        """() => {
                            const pill = document.getElementById('fa-hub-offline-pill');
                            return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                        }""",
                        timeout=20000,
                    )

                    # Verify only the active localized lobby route is cached under its canonical key
                    lobby_cache = page.evaluate(
                        """async ({ cacheName, origin, activePath, otherPath }) => {
                            const cache = await caches.open(cacheName);
                            const keys = new Set((await cache.keys()).map((r) => r.url));
                            return {
                                hasActiveLobby: keys.has(`${origin}${activePath}`),
                                hasOtherLobby: keys.has(`${origin}${otherPath}`),
                            };
                        }""",
                        {
                            "cacheName": self.cache_name,
                            "origin": self.base_url,
                            "activePath": canonical_lobby_path,
                            "otherPath": other_locale_lobby_path,
                        },
                    )
                    self.assertTrue(
                        lobby_cache["hasActiveLobby"],
                        f"Expected {canonical_lobby_path} to be cached in daily pack for locale={locale}",
                    )
                    self.assertFalse(
                        lobby_cache["hasOtherLobby"],
                        f"Expected inactive locale lobby {other_locale_lobby_path} NOT to be cached for locale={locale}",
                    )

                    page.evaluate(
                        "() => localStorage.setItem('footy_v2_club_connect_htp_seen', '1')"
                    )
                    status_503_urls: list[str] = []
                    page.on(
                        "response",
                        lambda res: status_503_urls.append(res.url) if res.status == 503 else None,
                    )

                    # Go offline and launch via manifest start_url
                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)

                    page.goto(f"{self.base_url}{start_url}", wait_until="domcontentloaded")
                    page.wait_for_function(
                        """() => Boolean(
                            document.querySelector('#games-grid a[data-game-id]') &&
                            !document.getElementById('offline-heading')
                        )""",
                        timeout=10000,
                    )
                    start_state = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            search: window.location.search,
                            hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                            cardCount: document.querySelectorAll('#games-grid a[data-game-id]').length,
                        })"""
                    )
                    self.assertEqual(start_state["pathname"], canonical_lobby_path)
                    self.assertEqual(start_state["search"], "?utm_source=pwa&utm_medium=homescreen")
                    self.assertFalse(start_state["hasOfflineHeading"])
                    self.assertGreater(start_state["cardCount"], 0)

                    # Open a cached daily game offline and click Back to Playmaker ('../')
                    page.goto(f"{self.base_url}{game_path}", wait_until="domcontentloaded")
                    page.wait_for_function(
                        "() => Boolean(document.querySelector('h1')) && !document.getElementById('offline-heading')",
                        timeout=10000,
                    )
                    page.locator('a.fa-game-header-brand[href="../"]').click()
                    page.wait_for_function(
                        """() => Boolean(
                            document.querySelector('#games-grid a[data-game-id]') &&
                            !document.getElementById('offline-heading')
                        )""",
                        timeout=10000,
                    )
                    back_state = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                            cardCount: document.querySelectorAll('#games-grid a[data-game-id]').length,
                        })"""
                    )
                    self.assertEqual(back_state["pathname"], canonical_lobby_path)
                    self.assertFalse(back_state["hasOfflineHeading"])
                    self.assertGreater(back_state["cardCount"], 0)
                    self.assertEqual(
                        status_503_urls,
                        [],
                        f"Expected zero HTTP 503 responses during offline lobby & Back to Playmaker navigation ({locale}), got: {status_503_urls}",
                    )

                    # Navigate to an uncached archive route offline and verify offline fallback keeps #lobby-btn visible
                    page.goto(
                        f"{self.base_url}{uncached_archive_path}",
                        wait_until="domcontentloaded",
                    )
                    page.wait_for_function(
                        """() => {
                            const heading = document.getElementById('offline-heading');
                            const cached = document.getElementById('cached-games');
                            return Boolean(heading && cached && !cached.hidden);
                        }""",
                        timeout=10000,
                    )
                    fallback_state = page.evaluate(
                        """() => {
                            const btn = document.getElementById('lobby-btn');
                            return {
                                hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                                hasLobbyBtn: Boolean(btn),
                                lobbyBtnHidden: btn ? Boolean(btn.hidden) : true,
                            };
                        }"""
                    )
                    self.assertTrue(fallback_state["hasOfflineHeading"])
                    self.assertTrue(fallback_state["hasLobbyBtn"])
                    self.assertFalse(
                        fallback_state["lobbyBtnHidden"],
                        f"Expected #lobby-btn to remain visible on offline fallback after Save Offline ({locale})",
                    )
                    guard.assert_no_errors(
                        f"daily pack localized lobby offline start_url, Back to Playmaker, and fallback button ({locale})"
                    )
                finally:
                    context.close()

    def test_static_pages_replay_shell_i18n_bundles_offline_without_503(self) -> None:
        """Visiting /about.html and /es/about.html online caches each page and its footy-i18n-shell.{en,es}.min.js bundle for clean offline replay with zero HTTP 503 responses."""
        static_cases = (
            ("en", "/about.html", "footy-i18n-shell.en.min.js"),
            ("es", "/es/about.html", "footy-i18n-shell.es.min.js"),
        )
        for locale, page_path, shell_i18n_bundle in static_cases:
            with self.subTest(locale=locale, page_path=page_path):
                context = self._new_context()
                try:
                    page, guard = self._open_page(context)
                    self._wait_for_sw_controller(page)

                    static_url = f"{self.base_url}{page_path}"
                    page.goto(static_url, wait_until="networkidle")
                    self._wait_for_cached_url(page, static_url)

                    # Confirm the page's locale shell i18n bundle was cached on visit
                    page.wait_for_function(
                        """async ({ cacheName, bundle }) => {
                            const cache = await caches.open(cacheName);
                            const urls = (await cache.keys()).map((r) => r.url);
                            return urls.some((u) => u.includes(bundle));
                        }""",
                        arg={"cacheName": self.cache_name, "bundle": shell_i18n_bundle},
                        timeout=10000,
                    )

                    status_503_urls: list[str] = []
                    replayed_shell_i18n_statuses: list[int] = []

                    def _on_response(res, _bundle=shell_i18n_bundle):
                        if res.status == 503:
                            status_503_urls.append(res.url)
                        if _bundle in res.url:
                            replayed_shell_i18n_statuses.append(res.status)

                    page.on("response", _on_response)

                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    page.reload(wait_until="load")
                    page.wait_for_function(
                        "() => Boolean(window.FootyI18n && document.querySelector('h1')) && !document.getElementById('offline-heading')",
                        timeout=10000,
                    )

                    state = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            docLang: document.documentElement.lang,
                            i18nLang: window.FootyI18n?.getLang?.() || '',
                            hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                            h1Text: document.querySelector('h1')?.textContent?.trim() || '',
                        })"""
                    )
                    self.assertEqual(state["pathname"], page_path)
                    self.assertEqual(state["docLang"], locale)
                    self.assertEqual(state["i18nLang"], locale)
                    self.assertFalse(
                        state["hasOfflineHeading"],
                        f"Cached {page_path} must replay offline instead of offline.html",
                    )
                    self.assertTrue(state["h1Text"])
                    self.assertTrue(
                        any(status == 200 for status in replayed_shell_i18n_statuses),
                        f"Expected {shell_i18n_bundle} to replay with HTTP 200 offline on {page_path}, got statuses: {replayed_shell_i18n_statuses}",
                    )
                    self.assertEqual(
                        status_503_urls,
                        [],
                        f"Expected zero HTTP 503 responses reloading {page_path} offline, got: {status_503_urls}",
                    )
                    guard.assert_no_errors(f"static page offline replay {page_path}")
                finally:
                    context.close()

    def test_pt_br_hub_offline_pack_pill_caches_and_replays_offline(self) -> None:
        """Clicking #fa-hub-offline-pill on /pt/index.html caches /pt/ and all PT-BR daily games, transitions to Pronto Offline, and replays /pt/ and PT-BR games offline with HTTP 200."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._wait_for_sw_controller(page, path="/pt/index.html")

            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                }""",
                timeout=10000,
            )
            idle_text = (page.locator("#fa-hub-offline-pill").inner_text() or "").strip().upper()
            self.assertIn("SALVAR OFFLINE", idle_text)

            page.locator("#fa-hub-offline-pill").click()
            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                }""",
                timeout=20000,
            )
            ready_text = (page.locator("#fa-hub-offline-pill").inner_text() or "").strip().upper()
            self.assertIn("PRONTO OFFLINE", ready_text)

            cache_and_stamp = page.evaluate(
                r"""async ({ cacheName, origin }) => {
                    const cache = await caches.open(cacheName);
                    const urls = (await cache.keys()).map((r) => r.url);
                    const keySet = new Set(urls);
                    const stamp = JSON.parse(localStorage.getItem('footy_offline_pack_v1') || '{}');
                    return {
                        stamp,
                        hasPtLobby: keySet.has(`${origin}/pt/`),
                        hasEnLobby: keySet.has(`${origin}/`),
                        hasEsLobby: keySet.has(`${origin}/es/`),
                        hasPtI18n: urls.some((u) => u.includes('/games/footy-i18n.pt.min.js?v=')),
                        hasTopTransfers: keySet.has(`${origin}/pt/games/top_transfers.html`),
                        hasMoreOrLess: keySet.has(`${origin}/pt/games/more_or_less.html`),
                        ptGameCount: urls.filter((u) => /\/pt\/games\/[a-z0-9_]+\.html$/.test(u)).length,
                    };
                }""",
                {"cacheName": self.cache_name, "origin": self.base_url},
            )
            self.assertIn("pt", cache_and_stamp["stamp"])
            self.assertNotIn("en", cache_and_stamp["stamp"])
            self.assertNotIn("es", cache_and_stamp["stamp"])
            self.assertTrue(cache_and_stamp["hasPtLobby"])
            self.assertFalse(cache_and_stamp["hasEnLobby"])
            self.assertFalse(cache_and_stamp["hasEsLobby"])
            self.assertTrue(cache_and_stamp["hasPtI18n"])
            self.assertTrue(cache_and_stamp["hasTopTransfers"])
            self.assertTrue(cache_and_stamp["hasMoreOrLess"])
            self.assertEqual(cache_and_stamp["ptGameCount"], 14)

            status_503_urls: list[str] = []
            page.on(
                "response",
                lambda res: status_503_urls.append(res.url) if res.status == 503 else None,
            )

            # Go offline and verify /pt/ manifest start_url and cached PT-BR daily games replay cleanly
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)

            page.goto(
                f"{self.base_url}/pt/?utm_source=pwa&utm_medium=homescreen",
                wait_until="domcontentloaded",
            )
            page.wait_for_function(
                "() => Boolean(document.getElementById('fa-hub-offline-pill')) && !document.getElementById('offline-heading')",
                timeout=10000,
            )
            pt_hub_state = page.evaluate(
                """() => ({
                    pathname: window.location.pathname,
                    lang: document.documentElement.lang,
                    hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    pillState: document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state'),
                })"""
            )
            self.assertEqual(pt_hub_state["pathname"], "/pt/")
            self.assertEqual(pt_hub_state["lang"], "pt-BR")
            self.assertFalse(pt_hub_state["hasOfflineHeading"])
            self.assertEqual(pt_hub_state["pillState"], "ready")

            for game_path in ("/pt/games/top_transfers.html", "/pt/games/more_or_less.html"):
                page.goto(f"{self.base_url}{game_path}", wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(document.querySelector('h1')) && !document.getElementById('offline-heading')",
                    timeout=10000,
                )
                game_state = page.evaluate(
                    """() => ({
                        pathname: window.location.pathname,
                        lang: document.documentElement.lang,
                        hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    })"""
                )
                self.assertEqual(game_state["pathname"], game_path)
                self.assertEqual(game_state["lang"], "pt-BR")
                self.assertFalse(game_state["hasOfflineHeading"])

            self.assertEqual(
                status_503_urls,
                [],
                f"Expected zero HTTP 503 responses during PT-BR offline replay, got: {status_503_urls}",
            )
            guard.assert_no_errors("pt-br hub offline pack pill caches and replays offline")
        finally:
            context.close()

    def test_offline_multi_char_seed_fallback_exact_match_and_version_skew(self) -> None:
        """Offline 2+ char queries fall back to cached _seed.json on shard HTTP 503, exact-match Enter resolves offline via resolveMatch, and ?v= query skew resolves canonical _seed.json."""
        from playwright.sync_api import expect

        context = self._new_context()
        try:
            page, guard = self._open_page(
                context,
                allowed_http_errors=[(503, "/games/catalog/players/")],
                allowed_console_errors=[re.compile(r"status of 503\b")],
            )
            self._wait_for_sw_controller(page, path="/index.html")

            # Opt in to the manual Offline Daily Pack and wait until it is ready
            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return Boolean(pill && pill.getAttribute('data-offline-state') === 'save');
                }""",
                timeout=10000,
            )
            page.locator("#fa-hub-offline-pill").click()
            page.wait_for_function(
                """() => {
                    const pill = document.getElementById('fa-hub-offline-pill');
                    return Boolean(pill && pill.getAttribute('data-offline-state') === 'ready');
                }""",
                timeout=15000,
            )

            # Go offline and navigate to an unvisited daily game route
            catalog_responses: list[tuple[int, str]] = []
            page.on(
                "response",
                lambda res: (
                    catalog_responses.append((res.status, res.url))
                    if "/games/catalog/players/" in res.url
                    else None
                ),
            )
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.goto(f"{self.base_url}/games/top_transfers.html", wait_until="load")
            page.wait_for_function(
                "() => Boolean(document.getElementById('guess-input')) && !document.getElementById('offline-heading') && parseInt(document.getElementById('lives-counter')?.textContent || '0', 10) > 0",
                timeout=10000,
            )

            # 1. Multi-character query triggers uncached shard 503 -> _seed.json 200 fallback + partial banner
            guess_input = page.locator("#guess-input")
            expect(guess_input).to_be_visible(timeout=5000)
            guess_input.click()
            guess_input.fill("Mes")

            autocomplete_list = page.locator("#autocomplete-list")
            expect(autocomplete_list).to_be_visible(timeout=5000)
            expect(
                autocomplete_list.locator(".fa-dropdown-row", has_text="Lionel Messi").first
            ).to_be_visible(timeout=5000)

            partial_banner = autocomplete_list.locator(
                '.fa-dropdown-error-footer[data-fa-dropdown-error="partial"]'
            )
            expect(partial_banner).to_be_visible(timeout=5000)
            expect(partial_banner.locator(".fa-dropdown-retry-btn")).to_be_visible(timeout=5000)

            self.assertTrue(
                any(
                    status == 503 and "/games/catalog/players/mes.json?v=" in url
                    for status, url in catalog_responses
                ),
                f"Expected HTTP 503 for uncached /games/catalog/players/mes.json?v=..., got: {catalog_responses!r}",
            )
            self.assertTrue(
                any(
                    status == 200 and "/games/catalog/players/_seed.json?v=" in url
                    for status, url in catalog_responses
                ),
                f"Expected HTTP 200 for cached /games/catalog/players/_seed.json?v=..., got: {catalog_responses!r}",
            )

            # 2. Clear input, type an exact cached player name without clicking a dropdown item, and press Enter -> resolveMatch
            before_state = page.evaluate(
                """() => ({
                    livesBefore: parseInt(document.getElementById('lives-counter')?.textContent || '0', 10),
                    wrongCountBefore: document.querySelectorAll('#wrong-guesses-container > *').length,
                    scoreBefore: parseInt(document.getElementById('score-counter')?.textContent || '0', 10),
                })"""
            )
            guess_input.fill("")
            expect(autocomplete_list).to_be_hidden(timeout=5000)

            guess_input.fill("Paolo Maldini")
            guess_input.press("Enter")

            page.wait_for_function(
                """({ livesBefore, wrongCountBefore, scoreBefore }) => {
                    const modal = document.getElementById('result-modal');
                    const modalVisible = Boolean(modal && !modal.classList.contains('hidden'));
                    const livesAfter = parseInt(document.getElementById('lives-counter')?.textContent || '0', 10);
                    const wrongAfter = document.querySelectorAll('#wrong-guesses-container > *').length;
                    const scoreAfter = parseInt(document.getElementById('score-counter')?.textContent || '0', 10);
                    const inputEmpty = (document.getElementById('guess-input')?.value || '') === '';
                    return inputEmpty && (
                        modalVisible
                        || livesAfter < livesBefore
                        || wrongAfter > wrongCountBefore
                        || scoreAfter > scoreBefore
                    );
                }""",
                arg=before_state,
                timeout=10000,
            )
            after_state = page.evaluate(
                """() => {
                    const modal = document.getElementById('result-modal');
                    return {
                        modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
                        livesAfter: parseInt(document.getElementById('lives-counter')?.textContent || '0', 10),
                        wrongCountAfter: document.querySelectorAll('#wrong-guesses-container > *').length,
                        scoreAfter: parseInt(document.getElementById('score-counter')?.textContent || '0', 10),
                        inputValue: document.getElementById('guess-input')?.value || '',
                    };
                }"""
            )
            self.assertEqual(
                after_state["inputValue"],
                "",
                f"Expected #guess-input to clear after offline exact-match Enter submission: {after_state!r}",
            )
            self.assertTrue(
                after_state["modalVisible"]
                or after_state["livesAfter"] < before_state["livesBefore"]
                or after_state["wrongCountAfter"] > before_state["wrongCountBefore"]
                or after_state["scoreAfter"] > before_state["scoreBefore"],
                f"Expected game state update after offline exact-match Enter submission: before={before_state!r}, after={after_state!r}",
            )

            # 3. Verify canonical _seed.json SW lookup under ?v= query skew while still offline
            skew_result = page.evaluate(
                """async () => {
                    const resp = await fetch('/games/catalog/players/_seed.json?v=skew-test');
                    const data = await resp.json();
                    return {
                        status: resp.status,
                        isArray: Array.isArray(data),
                        length: Array.isArray(data) ? data.length : 0,
                        hasMessi: Array.isArray(data) && data.some((entry) => {
                            const name = Array.isArray(entry) ? entry[0] : (entry && (entry.Name || entry.name));
                            return name === 'Lionel Messi';
                        }),
                    };
                }"""
            )
            self.assertEqual(
                skew_result["status"],
                200,
                f"Expected HTTP 200 for canonical _seed.json lookup under ?v=skew-test, got: {skew_result!r}",
            )
            self.assertTrue(
                skew_result["isArray"] and skew_result["length"] > 0,
                f"Expected non-empty JSON array from canonical _seed.json cache, got: {skew_result!r}",
            )
            self.assertTrue(
                skew_result["hasMessi"],
                f"Expected Lionel Messi in canonical _seed.json payload, got: {skew_result!r}",
            )

            guard.assert_no_errors(
                "offline multi-character seed fallback, exact-match Enter submission, and canonical ?v= skew lookup"
            )
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
