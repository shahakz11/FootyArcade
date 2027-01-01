"""End-to-end Playwright Service Worker offline & recovery test suite.

Verifies real-browser Service Worker registration, precaching, localized EN/ES
offline fallbacks, cached gameplay replay, structured HTTP 503 offline data
responses, runtime /games.json caching, runtime lobby caching, and automatic
reload recovery when the browser comes back online.
"""

from __future__ import annotations

import functools
import os
import re
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urljoin, urlsplit

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SW_PATH = os.path.join(REPO_ROOT, "sw.js")


def _parse_sw_config() -> tuple[str, list[str]]:
    """Parse CACHE_NAME and PRECACHE_ASSETS directly from sw.js."""
    with open(SW_PATH, encoding="utf-8") as f:
        sw_source = f.read()

    cache_match = re.search(r"const\s+CACHE_NAME\s*=\s*'([^']+)'", sw_source)
    if not cache_match:
        raise AssertionError("Could not parse CACHE_NAME from sw.js")

    precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw_source, re.DOTALL)
    if not precache_match:
        raise AssertionError("Could not parse PRECACHE_ASSETS from sw.js")

    precache_entries = re.findall(r"'([^']+)'", precache_match.group(1))
    if not precache_entries:
        raise AssertionError("PRECACHE_ASSETS in sw.js is empty")

    return cache_match.group(1), precache_entries


_ARCHIVE_REWRITE_RE = re.compile(
    r"^/((?:es|pt)/)?games/([a-z0-9_-]+)_(?:d|p)\d+\.html$", re.IGNORECASE
)


class _RecordingQuietHandler(SimpleHTTPRequestHandler):
    """Quiet static file handler that records HTTP response status codes."""

    def __init__(self, *args, recorded_responses=None, lock=None, **kwargs):
        self._recorded_responses = recorded_responses
        self._record_lock = lock
        super().__init__(*args, **kwargs)

    def do_GET(self):
        from tests._playwright_e2e_helpers import try_serve_puzzle_json

        if try_serve_puzzle_json(self, urlsplit(self.path).path):
            return
        super().do_GET()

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

    def send_response(self, code, message=None):
        if self._recorded_responses is not None and self._record_lock is not None:
            with self._record_lock:
                self._recorded_responses.append((self.path, code))
        super().send_response(code, message)

    def log_message(self, format, *args):
        pass

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            pass


class TestServiceWorkerOfflineRecoveryE2E(unittest.TestCase):
    """Real-browser Chromium Playwright suite for sw.js offline and recovery flows."""

    server: ThreadingHTTPServer
    base_url: str
    recorded_responses: list[tuple[str, int]]
    record_lock: threading.Lock
    cache_name: str
    precache_assets: list[str]

    @classmethod
    def setUpClass(cls) -> None:
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            raise unittest.SkipTest("playwright not installed")

        cls.cache_name, cls.precache_assets = _parse_sw_config()
        cls.recorded_responses = []
        cls.record_lock = threading.Lock()

        handler = functools.partial(
            _RecordingQuietHandler,
            directory=REPO_ROOT,
            recorded_responses=cls.recorded_responses,
            lock=cls.record_lock,
        )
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
                    localStorage.setItem('footy_v2_played_with_htp_seen', '1');
                    localStorage.setItem('footy_v2_club_connect_htp_seen', '1');
                } catch (e) {}
            }""",
        )

    def _open_page(self, context, **guard_kwargs):
        from tests._playwright_e2e_helpers import open_guarded_page

        return open_guarded_page(context, **guard_kwargs)

    def _clear_recorded_responses(self) -> None:
        with self.record_lock:
            self.recorded_responses.clear()

    def _get_recorded_responses(self) -> list[tuple[str, int]]:
        with self.record_lock:
            return list(self.recorded_responses)

    def _register_and_activate_sw(self, page, path: str = "/index.html") -> dict:
        """Load the given page and wait until /sw.js is active and controlling the page."""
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
                        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
                            once: true,
                        });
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

    def _wait_for_cached_url(self, page, target_url: str, timeout: int = 10000) -> None:
        """Wait until sw.js finishes persisting target_url into Cache Storage."""
        cached = page.evaluate(
            """async ({ cacheName, url, timeoutMs }) => {
                const deadline = Date.now() + timeoutMs;
                while (Date.now() < deadline) {
                    const cache = await caches.open(cacheName);
                    const match = await cache.match(url);
                    if (match && match.status === 200) {
                        return true;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                return false;
            }""",
            {"cacheName": self.cache_name, "url": target_url, "timeoutMs": timeout},
        )
        self.assertTrue(
            cached,
            f"Timed out waiting for {target_url} to be cached in {self.cache_name}",
        )

    def _wait_for_game_boot_chunks_cached(self, page, timeout: int = 10000) -> None:
        """Wait for boot-time lazy chunks (header overflow) to finish mounting and caching."""
        page.wait_for_function(
            "() => Boolean(document.getElementById('fa-header-more-btn'))",
            timeout=timeout,
        )
        chunks_cached = page.evaluate(
            """async ({ cacheName, timeoutMs }) => {
                const deadline = Date.now() + timeoutMs;
                while (Date.now() < deadline) {
                    const chunkUrls = performance
                        .getEntriesByType('resource')
                        .map((entry) => entry.name)
                        .filter((name) => /\\/games\\/chunks\\/[^/]+\\.js/.test(name));
                    const cache = await caches.open(cacheName);
                    const matches = await Promise.all(chunkUrls.map((u) => cache.match(u)));
                    if (
                        chunkUrls.length > 0 &&
                        matches.every((res) => Boolean(res && res.status === 200))
                    ) {
                        return true;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                return false;
            }""",
            {"cacheName": self.cache_name, "timeoutMs": timeout},
        )
        self.assertTrue(
            chunks_cached,
            f"Timed out waiting for boot-time /games/chunks/*.js assets to be cached in {self.cache_name}",
        )

    def test_sw_registration_activation_and_precache(self) -> None:
        """Loading /index.html registers /sw.js, claims client, and precaches all PRECACHE_ASSETS with zero 4xx/5xx."""
        self._clear_recorded_responses()
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            sw_info = self._register_and_activate_sw(page)

            self.assertEqual(sw_info["activeState"], "activated")
            self.assertTrue(
                (sw_info["activeScriptURL"] or "").endswith("/sw.js"),
                f"Expected active SW scriptURL to end with /sw.js, got {sw_info}",
            )
            self.assertTrue(
                (sw_info["controllerScriptURL"] or "").endswith("/sw.js"),
                f"Expected controller SW scriptURL to end with /sw.js, got {sw_info}",
            )

            cache_inspection = page.evaluate(
                """async (cacheName) => {
                    const cacheNames = await caches.keys();
                    const cache = await caches.open(cacheName);
                    const keys = await cache.keys();
                    const entries = [];
                    for (const req of keys) {
                        const res = await cache.match(req);
                        entries.push({
                            url: req.url,
                            status: res ? res.status : null,
                        });
                    }
                    return { cacheNames, entries };
                }""",
                self.cache_name,
            )

            self.assertIn(self.cache_name, cache_inspection["cacheNames"])
            cached_by_url = {e["url"]: e["status"] for e in cache_inspection["entries"]}

            for asset in self.precache_assets:
                expected_url = urljoin(f"{self.base_url}/", asset)
                self.assertIn(
                    expected_url,
                    cached_by_url,
                    f"Precache entry {asset!r} ({expected_url}) missing from {self.cache_name}",
                )
                self.assertEqual(
                    cached_by_url[expected_url],
                    200,
                    f"Precache entry {asset!r} cached with non-200 status: {cached_by_url[expected_url]}",
                )

            self.assertNotIn(
                "./games.json",
                self.precache_assets,
                "sw.js PRECACHE_ASSETS must not include ./games.json",
            )
            self.assertNotIn(
                f"{self.base_url}/games.json",
                cached_by_url,
                "/games.json must not be precached on cold SW install",
            )
            games_json_requests = [
                (path, status)
                for path, status in self._get_recorded_responses()
                if path.split("?", 1)[0].endswith("/games.json")
            ]
            self.assertEqual(
                games_json_requests,
                [],
                f"Expected zero /games.json HTTP requests on cold homepage boot and SW install, got: {games_json_requests}",
            )

            bad_responses = [
                (path, status) for path, status in self._get_recorded_responses() if status >= 400
            ]
            self.assertEqual(
                bad_responses,
                [],
                f"Expected zero 4xx/5xx local HTTP responses during SW install/load, got: {bad_responses}",
            )
            guard.assert_no_errors("sw registration and precache")
        finally:
            context.close()

    def test_cached_played_with_replays_offline(self) -> None:
        """Visiting /games/played_with.html online caches it so reloading offline renders the active puzzle."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            played_with_url = f"{self.base_url}/games/played_with.html"
            page.goto(played_with_url, wait_until="load")
            page.wait_for_function(
                """() => {
                    const badge = document.getElementById('puzzle-badge');
                    const cards = document.querySelectorAll('.teammate-card');
                    return Boolean(badge && badge.textContent.trim().length > 0 && cards.length > 0);
                }""",
                timeout=15000,
            )
            self._wait_for_cached_url(page, played_with_url)
            self._wait_for_game_boot_chunks_cached(page)

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.reload(wait_until="domcontentloaded")
            page.wait_for_function(
                """() => {
                    const badge = document.getElementById('puzzle-badge');
                    const cards = document.querySelectorAll('.teammate-card');
                    return Boolean(badge && badge.textContent.trim().length > 0 && cards.length > 0);
                }""",
                timeout=15000,
            )

            offline_state = page.evaluate(
                """() => {
                    const h1 = document.querySelector('h1');
                    const badge = document.getElementById('puzzle-badge');
                    const offlineHeading = document.getElementById('offline-heading');
                    const unlockedCards = document.querySelectorAll('.teammate-card.unlocked');
                    const allCards = document.querySelectorAll('.teammate-card');
                    return {
                        pathname: window.location.pathname,
                        hasOfflineHeading: Boolean(offlineHeading),
                        h1Text: h1 ? h1.textContent.trim() : '',
                        badgeText: badge ? badge.textContent.trim() : '',
                        cardCount: allCards.length,
                        unlockedCount: unlockedCards.length,
                    };
                }"""
            )
            self.assertEqual(offline_state["pathname"], "/games/played_with.html")
            self.assertFalse(
                offline_state["hasOfflineHeading"],
                "Cached /games/played_with.html unexpectedly fell back to offline.html",
            )
            self.assertIn("PLAYED WITH", offline_state["h1Text"].upper())
            self.assertIn("PUZZLE #", offline_state["badgeText"].upper())
            self.assertGreaterEqual(offline_state["cardCount"], 1)
            self.assertGreaterEqual(offline_state["unlockedCount"], 1)
            guard.assert_no_errors("cached played_with offline replay")
        finally:
            context.close()

    def test_offline_fallback_en_and_retry_stays_offline(self) -> None:
        """Uncached English route falls back to offline.html and clicking #retry-btn offline keeps it rendered."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            context.set_offline(True)
            page.goto(f"{self.base_url}/games/club_connect_d1.html", wait_until="domcontentloaded")

            def read_en_fallback() -> dict:
                return page.evaluate(
                    """() => {
                        const heading = document.getElementById('offline-heading');
                        const retryBtn = document.getElementById('retry-btn');
                        const lobbyLink = document.getElementById('lobby-btn');
                        return {
                            lang: document.documentElement.lang,
                            headingText: heading ? heading.textContent.trim() : '',
                            hasRetryBtn: Boolean(retryBtn),
                            lobbyHref: lobbyLink ? lobbyLink.getAttribute('href') : null,
                        };
                    }"""
                )

            initial = read_en_fallback()
            self.assertEqual(initial["lang"], "en")
            self.assertEqual(initial["headingText"], "You're Offline")
            self.assertTrue(initial["hasRetryBtn"])
            self.assertEqual(
                initial["lobbyHref"], "/?utm_source=offline_fallback&utm_medium=cached_game"
            )

            page.evaluate("() => { window.__beforeRetryReload = true; }")
            page.click("#retry-btn")
            page.wait_for_function(
                "() => !window.__beforeRetryReload && Boolean(document.getElementById('offline-heading'))",
                timeout=15000,
            )

            after_retry = read_en_fallback()
            self.assertEqual(after_retry["lang"], "en")
            self.assertEqual(after_retry["headingText"], "You're Offline")
            self.assertTrue(after_retry["hasRetryBtn"])
            self.assertEqual(
                after_retry["lobbyHref"], "/?utm_source=offline_fallback&utm_medium=cached_game"
            )
            guard.assert_no_errors("offline fallback EN and retry")
        finally:
            context.close()

    def test_offline_fallback_es(self) -> None:
        """Uncached Spanish route under /es/ falls back to es/offline.html."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            context.set_offline(True)
            page.goto(
                f"{self.base_url}/es/games/club_connect_d1.html", wait_until="domcontentloaded"
            )

            es_fallback = page.evaluate(
                """() => {
                    const heading = document.getElementById('offline-heading');
                    const retryBtn = document.getElementById('retry-btn');
                    const lobbyLink = document.getElementById('lobby-btn');
                    return {
                        lang: document.documentElement.lang,
                        headingText: heading ? heading.textContent.trim() : '',
                        hasRetryBtn: Boolean(retryBtn),
                        lobbyHref: lobbyLink ? lobbyLink.getAttribute('href') : null,
                    };
                }"""
            )
            self.assertEqual(es_fallback["lang"], "es")
            self.assertEqual(es_fallback["headingText"], "Estás Sin Conexión")
            self.assertTrue(es_fallback["hasRetryBtn"])
            self.assertEqual(
                es_fallback["lobbyHref"], "/es/?utm_source=offline_fallback&utm_medium=cached_game"
            )
            guard.assert_no_errors("offline fallback ES")
        finally:
            context.close()

    def test_offline_fallback_pt(self) -> None:
        """Uncached Portuguese route under /pt/ falls back to pt/offline.html."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            context.set_offline(True)
            page.goto(
                f"{self.base_url}/pt/games/club_connect_d1.html", wait_until="domcontentloaded"
            )

            pt_fallback = page.evaluate(
                """() => {
                    const heading = document.getElementById('offline-heading');
                    const retryBtn = document.getElementById('retry-btn');
                    const lobbyLink = document.getElementById('lobby-btn');
                    return {
                        lang: document.documentElement.lang,
                        headingText: heading ? heading.textContent.trim() : '',
                        hasRetryBtn: Boolean(retryBtn),
                        lobbyHref: lobbyLink ? lobbyLink.getAttribute('href') : null,
                    };
                }"""
            )
            self.assertEqual(pt_fallback["lang"], "pt-BR")
            self.assertEqual(pt_fallback["headingText"], "Você Está Sem Conexão")
            self.assertTrue(pt_fallback["hasRetryBtn"])
            self.assertEqual(
                pt_fallback["lobbyHref"], "/pt/?utm_source=offline_fallback&utm_medium=cached_game"
            )
            guard.assert_no_errors("offline fallback PT")
        finally:
            context.close()

    def test_runtime_lobby_navigation_offline(self) -> None:
        """Navigating to / offline without prior visit falls back to offline.html; visiting / online caches it for offline return."""
        root_url = f"{self.base_url}/"

        # 1. Without a prior visit to '/', navigating to '/' offline falls back to offline.html.
        context_uncached = self._new_context()
        try:
            page, guard = self._open_page(context_uncached)
            # Register SW via a non-lobby page (/about.html) so '/' is neither visited
            # nor auto-prefetched into Cache Storage by footy-lobby.js's daily pack.
            self._register_and_activate_sw(page, path="/about.html")

            root_cached_initially = page.evaluate(
                """async ({ cacheName, url }) => {
                    const cache = await caches.open(cacheName);
                    return Boolean(await cache.match(url));
                }""",
                {"cacheName": self.cache_name, "url": root_url},
            )
            self.assertFalse(
                root_cached_initially,
                "Root '/' must not be precached by default under the precache design",
            )

            context_uncached.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.goto(root_url, wait_until="load")
            uncached_root = page.evaluate(
                """() => ({
                    lang: document.documentElement.lang,
                    heading: document.getElementById('offline-heading')?.textContent.trim() || '',
                })"""
            )
            self.assertEqual(uncached_root["lang"], "en")
            self.assertEqual(uncached_root["heading"], "You're Offline")
            guard.assert_no_errors("runtime lobby uncached offline")
        finally:
            context_uncached.close()

        # 2. Visiting '/' online caches '/' for subsequent offline lobby return.
        context_cached = self._new_context()
        try:
            page, guard = self._open_page(context_cached)
            self._register_and_activate_sw(page, path="/about.html")
            page.goto(root_url, wait_until="load")
            self._wait_for_cached_url(page, root_url)
            guard.assert_no_errors("runtime lobby online priming")
            page.close()

            lobby_page, lobby_guard = self._open_page(context_cached)
            context_cached.set_offline(True)
            lobby_page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            lobby_page.goto(root_url, wait_until="domcontentloaded")

            cached_lobby = lobby_page.evaluate(
                """() => ({
                    pathname: window.location.pathname,
                    hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    title: document.title,
                })"""
            )
            self.assertEqual(cached_lobby["pathname"], "/")
            self.assertFalse(
                cached_lobby["hasOfflineHeading"],
                "Cached root lobby '/' should render cleanly offline without falling back to offline.html",
            )
            self.assertIn("Playmaker", cached_lobby["title"])
            lobby_guard.assert_no_errors("runtime lobby cached offline")
        finally:
            context_cached.close()

    def test_offline_data_fetch_503_and_runtime_cached_games_json_200(self) -> None:
        """Offline fetch() returns structured HTTP 503 for uncached JSON/shard/CSV and /games.json, and HTTP 200 for /games.json once cached at runtime."""
        context = self._new_context()
        try:
            page, guard = self._open_page(
                context,
                allowed_http_errors=[
                    (503, "/data/uncached_offline_probe.json"),
                    (503, "/games/catalog/uncached_offline_shard.json"),
                    (503, "/data/uncached_offline_probe.csv"),
                    (503, "/games.json"),
                ],
                allowed_console_errors=[re.compile(r"status of 503\b")],
            )
            self._register_and_activate_sw(page)

            context.set_offline(True)
            results = page.evaluate(
                """async () => {
                    const fetchInfo = async (url) => {
                        const res = await fetch(url);
                        const contentType = res.headers.get('content-type') || '';
                        const text = await res.text();
                        let json = null;
                        try {
                            json = JSON.parse(text);
                        } catch (e) {}
                        return { status: res.status, contentType, text, json };
                    };

                    return {
                        controlled: Boolean(navigator.serviceWorker.controller),
                        dynamicJson: await fetchInfo('/data/uncached_offline_probe.json'),
                        catalogShard: await fetchInfo('/games/catalog/uncached_offline_shard.json?v=19'),
                        csvData: await fetchInfo('/data/uncached_offline_probe.csv'),
                        gamesJson: await fetchInfo('/games.json'),
                    };
                }"""
            )

            self.assertTrue(results["controlled"], "Page must be controlled by /sw.js")

            # Uncached dynamic .json -> HTTP 503 with structured offline JSON payload
            dyn = results["dynamicJson"]
            self.assertEqual(dyn["status"], 503)
            self.assertIn("application/json", dyn["contentType"])
            self.assertEqual(
                dyn["json"],
                {
                    "error": "offline",
                    "message": "Network unavailable and no cached data found.",
                },
            )

            # Uncached /games/catalog/ shard .json -> HTTP 503 with shard offline payload
            shard = results["catalogShard"]
            self.assertEqual(shard["status"], 503)
            self.assertIn("application/json", shard["contentType"])
            self.assertEqual(
                shard["json"],
                {
                    "error": "offline",
                    "message": "Catalog shard unavailable offline.",
                },
            )

            # Uncached .csv -> HTTP 503 plain text message
            csv_res = results["csvData"]
            self.assertEqual(csv_res["status"], 503)
            self.assertIn("text/plain", csv_res["contentType"])
            self.assertEqual(
                csv_res["text"],
                "Service Unavailable: offline and no cached CSV data found.",
            )

            # Uncached /games.json -> HTTP 503 when never fetched online
            games_res = results["gamesJson"]
            self.assertEqual(games_res["status"], 503)
            self.assertEqual(
                games_res["json"],
                {
                    "error": "offline",
                    "message": "Network unavailable and no cached data found.",
                },
            )

            # Going online and explicitly fetching /games.json populates runtime cache for offline fallback
            context.set_offline(False)
            page.wait_for_function("() => navigator.onLine === true", timeout=5000)
            online_status = page.evaluate(
                """async () => {
                    const res = await fetch('/games.json');
                    return res.status;
                }"""
            )
            self.assertEqual(online_status, 200)
            self._wait_for_cached_url(page, f"{self.base_url}/games.json")

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            cached_games_res = page.evaluate(
                """async () => {
                    const res = await fetch('/games.json');
                    const json = await res.json();
                    return { status: res.status, count: Array.isArray(json) ? json.length : 0 };
                }"""
            )
            self.assertEqual(cached_games_res["status"], 200)
            self.assertGreater(cached_games_res["count"], 0)
            guard.assert_no_errors("offline data fetch 503 and runtime cached games.json")
        finally:
            context.close()

    def test_online_event_auto_reloads_to_live_game(self) -> None:
        """Re-enabling network and firing window 'online' reloads offline.html into the live game page."""
        for route, expected_lang, expected_offline_heading, expected_live_h1 in (
            ("/games/club_connect_d1.html", "en", "You're Offline", "CLUB CONNECT"),
            ("/es/games/club_connect_d1.html", "es", "Estás Sin Conexión", "CONEXIÓN DE CLUBES"),
        ):
            with self.subTest(route=route):
                context = self._new_context()
                try:
                    page, guard = self._open_page(context)
                    self._register_and_activate_sw(page)

                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    page.goto(f"{self.base_url}{route}", wait_until="load")
                    self.assertEqual(
                        (page.locator("#offline-heading").text_content() or "").strip(),
                        expected_offline_heading,
                    )

                    page.evaluate("() => { window.__beforeOnlineReload = true; }")
                    context.set_offline(False)
                    # Wait for either Chromium's native 'online' reload or navigator.onLine === true
                    # so the Service Worker network stack is online before any reload fires.
                    page.wait_for_function(
                        "() => navigator.onLine === true || !window.__beforeOnlineReload",
                        timeout=5000,
                    )
                    try:
                        page.evaluate(
                            """() => {
                                if (document.getElementById('offline-heading')) {
                                    window.dispatchEvent(new Event('online'));
                                }
                            }"""
                        )
                    except Exception:
                        # Chromium's native 'online' event from set_offline(False) may
                        # already have triggered window.location.reload().
                        pass

                    page.wait_for_function(
                        "() => !window.__beforeOnlineReload && !document.getElementById('offline-heading') && Boolean(document.querySelector('h1'))",
                        timeout=15000,
                    )
                    recovered = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            lang: document.documentElement.lang,
                            hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                            h1Text: document.querySelector('h1')?.textContent.trim() || '',
                        })"""
                    )
                    self.assertEqual(recovered["pathname"], route)
                    self.assertEqual(recovered["lang"], expected_lang)
                    self.assertFalse(recovered["hasOfflineHeading"])
                    self.assertIn(expected_live_h1, recovered["h1Text"].upper())
                    guard.assert_no_errors(f"online auto-reload {route}")
                finally:
                    context.close()

    def test_offline_telemetry_queue_and_manifest_utm_offline_navigation(self) -> None:
        """Offline fallback queues telemetry when consented, attaches recovery UTM to cached games, and manifest UTM URLs serve cached pages offline."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)
            page.evaluate("() => localStorage.setItem('playmaker_cookie_consent', 'granted')")

            # Cache /games/played_with.html online
            played_with_url = f"{self.base_url}/games/played_with.html"
            page.goto(played_with_url, wait_until="load")
            self._wait_for_cached_url(page, played_with_url)
            self._wait_for_game_boot_chunks_cached(page)

            # Go offline: manifest shortcut UTM URL must resolve to cached played_with.html
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            shortcut_url = (
                f"{self.base_url}/games/played_with.html"
                "?utm_source=pwa&utm_medium=shortcut&utm_content=played_with"
            )
            page.goto(shortcut_url, wait_until="domcontentloaded")
            shortcut_state = page.evaluate(
                """() => ({
                    hasOfflineHeading: Boolean(document.getElementById('offline-heading')),
                    search: window.location.search,
                })"""
            )
            self.assertFalse(shortcut_state["hasOfflineHeading"])
            self.assertIn("utm_source=pwa", shortcut_state["search"])

            # Navigating to an uncached archive game offline shows offline.html, appends recovery UTM, and queues offline_fallback_shown
            page.goto(f"{self.base_url}/games/club_connect_d1.html", wait_until="domcontentloaded")
            page.wait_for_function(
                "() => document.querySelectorAll('#cached-list a.cached-link').length > 0",
                timeout=10000,
            )
            offline_telemetry = page.evaluate(
                """() => {
                    const links = Array.from(document.querySelectorAll('#cached-list a.cached-link')).map(
                        (a) => a.getAttribute('href')
                    );
                    const queue = JSON.parse(localStorage.getItem('playmaker_offline_telemetry_queue') || '[]');
                    return {
                        cachedHrefs: links,
                        queue,
                    };
                }"""
            )
            self.assertIn(
                "/games/played_with.html?utm_source=offline_fallback&utm_medium=cached_game",
                offline_telemetry["cachedHrefs"],
            )
            self.assertGreaterEqual(len(offline_telemetry["queue"]), 1)
            self.assertEqual(offline_telemetry["queue"][-1]["eventName"], "offline_fallback_shown")
            self.assertEqual(offline_telemetry["queue"][-1]["locale"], "en")
            self.assertGreaterEqual(
                offline_telemetry["queue"][-1]["params"]["cached_game_count"], 1
            )
            guard.assert_no_errors("offline telemetry queue and manifest UTM")
        finally:
            context.close()

    def test_offline_lazy_chunk_failure_toast_and_online_retry(self) -> None:
        """Clicking a lazy feature modal while offline shows localized load_err toast without poisoning _once(), and retrying online opens the modal."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "Could not load. Check your connection.",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "No se pudo cargar. Comprueba tu conexión.",
            ),
        ]

        for lang, route, expected_toast in cases:
            with self.subTest(lang=lang, route=route):
                context = self._new_context()
                try:
                    page, guard = self._open_page(
                        context,
                        allowed_http_errors=[
                            (503, "/games/chunks/challenge-"),
                            (503, "/games/chunks/modal-"),
                        ],
                        allowed_console_errors=[
                            re.compile(
                                r"status of 503\b|Failed to fetch dynamically imported module|MIME type"
                            )
                        ],
                    )
                    self._register_and_activate_sw(page)
                    page.evaluate(
                        """() => {
                            localStorage.setItem('footy_v2_played_with_htp_seen', '1');
                        }"""
                    )

                    page.goto(f"{self.base_url}{route}", wait_until="load")
                    oc_btn = page.locator("#fa-open-challenge-btn")
                    oc_btn.wait_for(state="visible", timeout=10000)

                    # Confirm challenge-*.js lazy chunk is not precached before going offline
                    has_cached_challenge = page.evaluate(
                        """async (cacheName) => {
                            const cache = await caches.open(cacheName);
                            const keys = await cache.keys();
                            return keys.some((req) => /\\/games\\/chunks\\/challenge-[^/]+\\.js/.test(req.url));
                        }""",
                        self.cache_name,
                    )
                    self.assertFalse(
                        has_cached_challenge,
                        "challenge-*.js must not be precached prior to clicking #fa-open-challenge-btn",
                    )

                    # Go offline and click Open Challenge -> uncached lazy chunk fails -> localized error toast
                    context.set_offline(True)
                    page.wait_for_function("() => navigator.onLine === false", timeout=5000)
                    oc_btn.click()

                    toast_el = page.locator("#fa-toast-container .fa-toast-error").last
                    toast_el.wait_for(state="visible", timeout=5000)
                    self.assertEqual(toast_el.inner_text().strip(), expected_toast)
                    self.assertEqual(
                        page.locator("#fa-open-challenge-modal:not(.hidden)").count(),
                        0,
                        "Open Challenge modal must remain closed when lazy chunk fails offline",
                    )

                    # Restore connectivity and retry the same control -> _once() retries and opens modal
                    context.set_offline(False)
                    page.wait_for_function("() => navigator.onLine === true", timeout=5000)
                    oc_btn.click()

                    oc_modal = page.locator("#fa-open-challenge-modal")
                    oc_modal.wait_for(state="visible", timeout=10000)
                    self.assertTrue(
                        oc_modal.evaluate("el => !el.classList.contains('hidden')"),
                        "Open Challenge modal must open after retrying online",
                    )
                    guard.assert_no_errors(f"offline lazy chunk retry ({lang})")
                finally:
                    context.close()

    def test_nested_route_offline_head_links_and_precached_es_manifest(self) -> None:
        """Offline fallback on nested EN/ES/PT-BR routes uses root-relative head links with zero 404/503 and localized manifests are precached."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)

            # Cold Spanish & Portuguese PWA users offline: localized manifests must serve HTTP 200 from precache
            for manifest_path, expected_lang, expected_start_prefix in (
                ("/es/manifest.json", "es", "/es/"),
                ("/pt/manifest.json", "pt-BR", "/pt/"),
            ):
                with self.subTest(manifest=manifest_path):
                    localized_manifest = page.evaluate(
                        """async (path) => {
                            const res = await fetch(path);
                            const json = await res.json();
                            return { status: res.status, lang: json.lang, start_url: json.start_url };
                        }""",
                        manifest_path,
                    )
                    self.assertEqual(localized_manifest["status"], 200)
                    self.assertEqual(localized_manifest["lang"], expected_lang)
                    self.assertIn(expected_start_prefix, localized_manifest["start_url"])

            guard.assert_no_errors("precached es and pt manifest")

            for route, expected_lang, expected_manifest in (
                ("/leagues/premier-league/top-transfers/", "en", "/manifest.json"),
                ("/es/games/top_transfers.html", "es", "/es/manifest.json"),
                ("/pt/games/top_transfers.html", "pt-BR", "/pt/manifest.json"),
            ):
                with self.subTest(route=route):
                    route_page, route_guard = self._open_page(context)
                    try:
                        route_page.goto(f"{self.base_url}{route}", wait_until="load")
                        route_page.wait_for_selector("#offline-heading", timeout=10000)
                        head_check = route_page.evaluate(
                            """async () => {
                                const manifestEl = document.querySelector('link[rel="manifest"]');
                                const appleEl = document.querySelector('link[rel="apple-touch-icon"]');
                                const manifestHref = manifestEl ? manifestEl.getAttribute('href') : null;
                                const appleHref = appleEl ? appleEl.getAttribute('href') : null;
                                const manifestRes = manifestHref ? await fetch(manifestHref) : null;
                                return {
                                    lang: document.documentElement.lang,
                                    manifestHref,
                                    appleHref,
                                    manifestStatus: manifestRes ? manifestRes.status : null,
                                };
                            }"""
                        )
                        self.assertEqual(head_check["lang"], expected_lang)
                        self.assertEqual(head_check["manifestHref"], expected_manifest)
                        self.assertEqual(head_check["appleHref"], "/assets/apple-touch-icon.png")
                        self.assertEqual(head_check["manifestStatus"], 200)
                        route_guard.assert_no_errors(f"nested route offline head links ({route})")
                    finally:
                        route_page.close()
        finally:
            context.close()

    def test_offline_league_mode_discovery_and_archive_grouping(self) -> None:
        """Offline fallback discovers cached EN/ES/PT-BR routes and groups _d1-_d7 archives under localized titles."""
        context = self._new_context()
        try:
            # Opt out of lobby idle daily prefetch so only the explicitly visited
            # routes below (and _d1/_d2 archive grouping) populate the EN cache.
            context.add_init_script(
                """
                Object.defineProperty(navigator, 'connection', {
                    configurable: true,
                    get: () => ({ saveData: true, effectiveType: '4g' }),
                });
                """
            )
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            page.evaluate(
                """() => {
                    localStorage.setItem('footy_v2_played_with_htp_seen', '1');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_v2_top_scorers_htp_seen', '1');
                    localStorage.setItem('footy_v2_this_and_that_htp_seen', '1');
                    localStorage.setItem('footy_v2_transfer_destination_htp_seen', '1');
                }"""
            )

            routes_to_cache = (
                "/games/played_with.html",
                "/games/top_transfers_d1.html",
                "/games/top_transfers_d2.html",
                "/leagues/la-liga/top-scorers/",
                "/leagues/premier-league/this-and-that/",
                "/es/games/played_with.html",
                "/es/games/top_transfers_d1.html",
                "/es/ligas/mundial/top-fichajes/",
                "/es/ligas/mundial/destino-de-fichaje/",
                "/es/ligas/la-liga/esto-y-aquello/",
                "/pt/games/played_with.html",
                "/pt/games/top_transfers_d1.html",
                "/pt/games/top_transfers_d2.html",
            )
            for route in routes_to_cache:
                target_url = f"{self.base_url}{route}"
                canonical_route = re.sub(r"_d\d+\.html$", ".html", route)
                canonical_url = f"{self.base_url}{canonical_route}"
                page.goto(target_url, wait_until="load")
                self._wait_for_cached_url(page, canonical_url)

            # Seed invalid ES and PT-BR World Cup Club Connect entries directly into the
            # active SW cache to verify es/offline.html and pt/offline.html exclude them.
            page.evaluate(
                """async (cacheName) => {
                    const cache = await caches.open(cacheName);
                    await cache.put(
                        '/es/ligas/mundial/conexion-de-clubes/',
                        new Response('<html><body>invalid</body></html>', {
                            status: 200,
                            headers: { 'Content-Type': 'text/html' },
                        })
                    );
                    await cache.put(
                        '/pt/ligas/copa-do-mundo/conexao-de-clubes/',
                        new Response('<html><body>invalid</body></html>', {
                            status: 200,
                            headers: { 'Content-Type': 'text/html' },
                        })
                    );
                }""",
                self.cache_name,
            )

            page.goto("about:blank")
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)

            # 1. EN nested fallback: shows Played With, grouped Top Transfers, La Liga · Top Scorers,
            #    and expanded Premier League · This & That
            page.goto(
                f"{self.base_url}/leagues/premier-league/top-transfers/",
                wait_until="load",
            )
            page.wait_for_function(
                "() => document.querySelectorAll('#cached-list a.cached-link').length === 4",
                timeout=10000,
            )
            en_links = page.evaluate(
                """() => Array.from(document.querySelectorAll('#cached-list a.cached-link')).map((a) => ({
                    label: a.querySelector('span')?.textContent.trim() || '',
                    href: a.getAttribute('href') || '',
                }))"""
            )
            en_by_label = {item["label"]: item["href"] for item in en_links}
            self.assertEqual(len(en_links), 4)
            self.assertEqual(
                en_by_label.get("Played With"),
                "/games/played_with.html?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertIn("Top Transfers", en_by_label)
            self.assertFalse(any("D1" in lbl or "D2" in lbl for lbl in en_by_label))
            self.assertEqual(
                en_by_label.get("La Liga · Top Scorers"),
                "/leagues/la-liga/top-scorers/?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertEqual(
                en_by_label.get("Premier League · This & That"),
                "/leagues/premier-league/this-and-that/?utm_source=offline_fallback&utm_medium=cached_game",
            )

            # Clicking the cached expanded EN League Mode card opens it offline
            page.locator(
                "#cached-list a.cached-link", has_text="Premier League · This & That"
            ).click()
            page.wait_for_function(
                "() => window.location.pathname === '/leagues/premier-league/this-and-that/' && !document.getElementById('offline-heading')",
                timeout=15000,
            )
            guard.assert_no_errors("offline EN league mode discovery")

            # 2. ES nested fallback: shows Jugó Con, grouped Top Fichajes, Mundial · Top Fichajes,
            #    Mundial · Destino de Fichaje, and LaLiga · Esto y Aquello (and blocks mundial/conexion-de-clubes)
            page.goto(f"{self.base_url}/es/games/club_connect.html", wait_until="load")
            page.wait_for_function(
                "() => document.querySelectorAll('#cached-list a.cached-link').length === 5",
                timeout=10000,
            )
            es_links = page.evaluate(
                """() => Array.from(document.querySelectorAll('#cached-list a.cached-link')).map((a) => ({
                    label: a.querySelector('span')?.textContent.trim() || '',
                    href: a.getAttribute('href') || '',
                }))"""
            )
            es_by_label = {item["label"]: item["href"] for item in es_links}
            self.assertEqual(len(es_links), 5)
            self.assertEqual(
                es_by_label.get("Jugó Con"),
                "/es/games/played_with.html?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertIn("Top Fichajes", es_by_label)
            self.assertFalse(any("D1" in lbl for lbl in es_by_label))
            self.assertEqual(
                es_by_label.get("Mundial · Top Fichajes"),
                "/es/ligas/mundial/top-fichajes/?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertEqual(
                es_by_label.get("Mundial · Destino de Fichaje"),
                "/es/ligas/mundial/destino-de-fichaje/?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertEqual(
                es_by_label.get("LaLiga · Esto y Aquello"),
                "/es/ligas/la-liga/esto-y-aquello/?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertNotIn("Mundial · Conexión de Clubes", es_by_label)

            # Clicking the cached expanded ES League Mode card opens it offline
            page.locator(
                "#cached-list a.cached-link", has_text="Mundial · Destino de Fichaje"
            ).click()
            page.wait_for_function(
                "() => window.location.pathname === '/es/ligas/mundial/destino-de-fichaje/' && !document.getElementById('offline-heading')",
                timeout=15000,
            )
            guard.assert_no_errors("offline ES league mode discovery")

            # 3. PT-BR fallback: shows Jogou Com and grouped Top Transferências
            #    (and blocks copa-do-mundo/conexao-de-clubes)
            page.goto(f"{self.base_url}/pt/games/club_connect.html", wait_until="load")
            page.wait_for_function(
                "() => document.querySelectorAll('#cached-list a.cached-link').length === 2",
                timeout=10000,
            )
            pt_links = page.evaluate(
                """() => Array.from(document.querySelectorAll('#cached-list a.cached-link')).map((a) => ({
                    label: a.querySelector('span')?.textContent.trim() || '',
                    href: a.getAttribute('href') || '',
                }))"""
            )
            pt_by_label = {item["label"]: item["href"] for item in pt_links}
            self.assertEqual(len(pt_links), 2)
            self.assertEqual(
                pt_by_label.get("Jogou Com"),
                "/pt/games/played_with.html?utm_source=offline_fallback&utm_medium=cached_game",
            )
            self.assertIn("Top Transferências", pt_by_label)
            self.assertFalse(any("D1" in lbl or "D2" in lbl for lbl in pt_by_label))
            self.assertNotIn("Copa do Mundo · Conexão de Clubes", pt_by_label)

            # Clicking the cached PT-BR game card opens it offline
            page.locator("#cached-list a.cached-link", has_text="Jogou Com").click()
            page.wait_for_function(
                "() => window.location.pathname === '/pt/games/played_with.html' && !document.getElementById('offline-heading')",
                timeout=15000,
            )
            guard.assert_no_errors("offline PT-BR cached game discovery")
        finally:
            context.close()

    def test_shell_i18n_precached_and_offline_settings_modal_hydration(self) -> None:
        """SW install precaches footy-i18n-shell.{en,es,pt}.min.js and offline EN/ES/PT-BR content hubs hydrate #fa-settings-modal."""
        context = self._new_context()
        try:
            page, guard = self._open_page(context)
            self._register_and_activate_sw(page)

            # Confirm all shell i18n bundles are present in the active SW precache
            precached_shell_i18n = page.evaluate(
                """async (cacheName) => {
                    const cache = await caches.open(cacheName);
                    const keys = await cache.keys();
                    const urls = keys.map((req) => req.url);
                    return {
                        hasEn: urls.some((u) => /\\/games\\/footy-i18n-shell\\.en\\.min\\.js/.test(u)),
                        hasEs: urls.some((u) => /\\/games\\/footy-i18n-shell\\.es\\.min\\.js/.test(u)),
                        hasPt: urls.some((u) => /\\/games\\/footy-i18n-shell\\.pt\\.min\\.js/.test(u)),
                    };
                }""",
                self.cache_name,
            )
            self.assertTrue(
                precached_shell_i18n["hasEn"],
                "SW precache must include /games/footy-i18n-shell.en.min.js",
            )
            self.assertTrue(
                precached_shell_i18n["hasEs"],
                "SW precache must include /games/footy-i18n-shell.es.min.js",
            )
            self.assertTrue(
                precached_shell_i18n["hasPt"],
                "SW precache must include /games/footy-i18n-shell.pt.min.js",
            )

            # Visit EN, ES, and PT-BR content hubs online (and warm lazy settings chunk once) so all hubs are cached
            cases = (
                ("en", "/leagues/premier-league/", "Settings", "Copy Backup Code"),
                ("es", "/es/ligas/premier-league/", "Ajustes", "Copiar Código"),
                ("pt", "/pt/ligas/brasileirao/", "Configurações", "Copiar Código"),
            )
            for idx, (_lang, route, _title, _copy_lbl) in enumerate(cases):
                target_url = f"{self.base_url}{route}"
                page.goto(target_url, wait_until="load")
                self._wait_for_cached_url(page, target_url)
                if idx == 0:
                    page.locator("#fa-settings-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="visible", timeout=10000)
                    page.locator("#fa-settings-close-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="hidden", timeout=5000)

            # Go offline and open fresh pages to verify SW precache serves footy-i18n-shell.{en,es}.min.js
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)

            for lang, route, expected_title, expected_copy_lbl in cases:
                with self.subTest(lang=lang, route=route):
                    offline_page, offline_guard = self._open_page(context)
                    try:
                        offline_page.goto(f"{self.base_url}{route}", wait_until="load")
                        i18n_lang = offline_page.evaluate(
                            "() => window.FootyI18n && typeof window.FootyI18n.getLang === 'function' ? window.FootyI18n.getLang() : null"
                        )
                        self.assertEqual(
                            i18n_lang,
                            lang,
                            f"{route}: window.FootyI18n must hydrate from SW precache offline",
                        )

                        offline_page.locator("#fa-settings-btn").click()
                        offline_page.locator("#fa-settings-modal").wait_for(
                            state="visible", timeout=10000
                        )
                        modal_state = offline_page.evaluate(
                            """() => ({
                                title: (document.getElementById('fa-settings-modal-title')?.textContent || '').trim(),
                                copyBtn: (document.getElementById('fa-backup-copy-btn')?.textContent || '').trim(),
                            })"""
                        )
                        self.assertEqual(modal_state["title"], expected_title)
                        self.assertEqual(modal_state["copyBtn"], expected_copy_lbl)
                        offline_guard.assert_no_errors(f"offline shell i18n hydration ({lang})")
                    finally:
                        offline_page.close()

            guard.assert_no_errors("shell i18n precache setup")
        finally:
            context.close()

    def test_shell_i18n_503_fallback_and_reload_recovery(self) -> None:
        """Blocking footy-i18n-shell.*.min.js with HTTP 503 renders non-blank labels on all 11 Settings buttons and recovers when unblocked."""
        from tests._playwright_e2e_helpers import install_external_route_blocker

        cases = (
            ("en", "/leagues/premier-league/", "Settings", "Copy Backup Code"),
            ("es", "/es/ligas/premier-league/", "Ajustes", "Copiar Código"),
        )
        for lang, route, expected_title, expected_copy_lbl in cases:
            with self.subTest(lang=lang, route=route):
                context = self.browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    service_workers="block",
                )
                install_external_route_blocker(context)
                context.add_init_script(
                    """(() => {
                        try {
                            window.__FA_VAPID_PUBLIC_KEY__ = 'BEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI';
                            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                                essential: true, analytics: false, timestamp: Date.now()
                            }));
                            localStorage.setItem('playmaker_cookie_consent', 'denied');
                        } catch (e) {}
                    })()"""
                )
                try:
                    page, guard = self._open_page(
                        context,
                        allowed_http_errors=[(503, "/games/footy-i18n-shell.")],
                        allowed_console_errors=[re.compile(r"status of 503\b")],
                    )

                    def _block_shell_i18n(pw_route):
                        pw_route.fulfill(
                            status=503,
                            content_type="application/javascript",
                            body="Service Unavailable",
                        )

                    page.route("**/games/footy-i18n-shell.*.min.js*", _block_shell_i18n)
                    page.goto(f"{self.base_url}{route}", wait_until="load")

                    # Confirm FootyI18n failed to load on initial 503
                    self.assertFalse(page.evaluate("() => Boolean(window.FootyI18n)"))

                    # Open Settings while 503 persists -> retry fails safely and all 11 buttons render non-empty labels
                    page.locator("#fa-settings-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="visible", timeout=10000)

                    fallback_info = page.evaluate(
                        """() => {
                            const buttons = Array.from(document.querySelectorAll('#fa-settings-modal button')).map((btn) => {
                                const text = (btn.innerText || '').trim();
                                const ariaLabel = (btn.getAttribute('aria-label') || '').trim();
                                const labelledById = btn.getAttribute('aria-labelledby') || '';
                                const labelledByText = labelledById
                                    ? (document.getElementById(labelledById)?.innerText || '').trim()
                                    : '';
                                return {
                                    id: btn.id,
                                    text,
                                    ariaLabel,
                                    labelledByText,
                                    effectiveLabel: text || ariaLabel || labelledByText,
                                };
                            });
                            return {
                                hasI18n: Boolean(window.FootyI18n),
                                title: (document.getElementById('fa-settings-modal-title')?.textContent || '').trim(),
                                copyBtn: (document.getElementById('fa-backup-copy-btn')?.textContent || '').trim(),
                                buttons,
                            };
                        }"""
                    )
                    self.assertFalse(fallback_info["hasI18n"])
                    self.assertEqual(len(fallback_info["buttons"]), 11)
                    for btn in fallback_info["buttons"]:
                        self.assertTrue(
                            btn["effectiveLabel"],
                            f"{route}: button #{btn['id']} rendered blank under HTTP 503: {btn}",
                        )
                    self.assertEqual(fallback_info["title"], expected_title)
                    self.assertEqual(fallback_info["copyBtn"], expected_copy_lbl)

                    # Close modal, clear the 503 block, and reopen -> single-flight reload hydrates window.FootyI18n
                    page.locator("#fa-settings-close-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="hidden", timeout=5000)

                    page.unroute("**/games/footy-i18n-shell.*.min.js*", _block_shell_i18n)
                    page.locator("#fa-settings-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="visible", timeout=10000)

                    recovered_info = page.evaluate(
                        """() => ({
                            hasI18n: Boolean(window.FootyI18n),
                            lang: window.FootyI18n && typeof window.FootyI18n.getLang === 'function'
                                ? window.FootyI18n.getLang()
                                : null,
                            title: (document.getElementById('fa-settings-modal-title')?.textContent || '').trim(),
                            copyBtn: (document.getElementById('fa-backup-copy-btn')?.textContent || '').trim(),
                        })"""
                    )
                    self.assertTrue(
                        recovered_info["hasI18n"],
                        f"{route}: reopening #fa-settings-modal must load window.FootyI18n after 503 clears",
                    )
                    self.assertEqual(recovered_info["lang"], lang)
                    self.assertEqual(recovered_info["title"], expected_title)
                    self.assertEqual(recovered_info["copyBtn"], expected_copy_lbl)
                    guard.assert_no_errors(f"shell i18n 503 recovery ({lang})")
                finally:
                    context.close()

    def test_boot_lazy_modules_online_retry(self) -> None:
        """bootLazyModules automatically retries header-overflow and delegated-analytics on the window online event."""
        from tests._playwright_e2e_helpers import install_external_route_blocker

        context = self.browser.new_context(
            viewport={"width": 1280, "height": 800},
            service_workers="block",
        )
        install_external_route_blocker(context)
        context.add_init_script(
            """() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: true, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_v2_played_with_htp_seen', '1');
                } catch (e) {}
            }"""
        )
        try:
            page, guard = self._open_page(
                context,
                allowed_http_errors=[
                    (503, "/games/chunks/header-overflow-"),
                    (503, "/games/chunks/delegated-analytics-"),
                ],
                allowed_console_errors=[
                    re.compile(
                        r"status of 503\b|Failed to fetch dynamically imported module|MIME type"
                    )
                ],
            )

            block_boot_chunks = True
            request_counts = {"header-overflow": 0, "delegated-analytics": 0}

            def _handle_boot_chunk(pw_route):
                url = pw_route.request.url
                key = (
                    "header-overflow"
                    if "/games/chunks/header-overflow-" in url
                    else "delegated-analytics"
                )
                request_counts[key] += 1
                if block_boot_chunks:
                    pw_route.fulfill(
                        status=503,
                        content_type="application/javascript",
                        body="Service Unavailable",
                    )
                else:
                    pw_route.continue_()

            page.route("**/games/chunks/header-overflow-*.js*", _handle_boot_chunk)
            page.route("**/games/chunks/delegated-analytics-*.js*", _handle_boot_chunk)

            page.goto(f"{self.base_url}/games/played_with.html", wait_until="load")
            page.wait_for_timeout(300)

            self.assertGreaterEqual(
                request_counts["header-overflow"],
                1,
                "Initial boot must attempt header-overflow chunk load",
            )
            self.assertGreaterEqual(
                request_counts["delegated-analytics"],
                1,
                "Initial boot must attempt delegated-analytics chunk load",
            )
            self.assertEqual(
                page.locator("#fa-header-more-btn").count(),
                0,
                "#fa-header-more-btn must not be mounted while header-overflow boot chunk is blocked",
            )
            tracked_before_online = page.evaluate(
                """() => {
                    const link = document.querySelector('#lang-switcher a');
                    if (!link) return null;
                    const preventNav = (e) => e.preventDefault();
                    link.addEventListener('click', preventNav, { once: true });
                    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
                    link.dispatchEvent(ev);
                    return Boolean(ev.__faLangSwitchTracked);
                }"""
            )
            self.assertFalse(
                tracked_before_online,
                "delegated-analytics capture listener must not be active while boot chunk is blocked",
            )

            # Unblock boot chunks and dispatch window online event -> bootLazyModules retries automatically
            block_boot_chunks = False
            page.evaluate("() => window.dispatchEvent(new Event('online'))")

            page.locator("#fa-header-more-btn").wait_for(state="attached", timeout=10000)
            page.wait_for_function(
                """() => {
                    const link = document.querySelector('#lang-switcher a');
                    if (!link) return false;
                    const preventNav = (e) => e.preventDefault();
                    link.addEventListener('click', preventNav, { once: true });
                    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
                    link.dispatchEvent(ev);
                    return Boolean(ev.__faLangSwitchTracked);
                }""",
                timeout=10000,
            )

            self.assertGreaterEqual(
                request_counts["header-overflow"],
                2,
                "header-overflow chunk must be retried on window online event",
            )
            self.assertGreaterEqual(
                request_counts["delegated-analytics"],
                2,
                "delegated-analytics chunk must be retried on window online event",
            )
            guard.assert_no_errors("bootLazyModules online retry")
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
