"""Shared Playwright E2E test harness for Playmaker / FootyArcade.

Provides:
- ``LocalStaticServer``: Threading static HTTP server bound to ``127.0.0.1:0``
  and rooted at the repository directory (independent of ``os.getcwd()``), with
  guaranteed ``shutdown()`` and ``server_close()`` cleanup.
- External-origin request isolation via ``page.route`` that fulfills non-local
  requests with empty 200/204 responses (or a 1x1 transparent GIF for images)
  instead of calling ``route.abort()``, avoiding Chromium ``net::ERR_FAILED``
  console noise.
- ``PageErrorGuard``: Attaches ``pageerror``, ``console`` (``error`` level),
  and local HTTP ``>= 400`` ``response`` listeners with ``assert_no_errors()``.
- ``create_isolated_page`` and ``PlaywrightE2ETestCase``: Browser context/page
  factories with ``service_workers="block"`` and guaranteed cleanup in
  ``tearDown`` and ``tearDownClass``.
"""

from __future__ import annotations

import functools
import re
import struct
import tempfile
import threading
import unittest
from collections.abc import Sequence
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from playwright.sync_api import Browser, BrowserContext, Page, Route, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent

LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_SCORECARD_CHUNK_FRAGMENT = "/games/chunks/scorecard-image-"

# Minimal valid 1x1 transparent GIF so blocked external <img> requests load
# cleanly without triggering broken-image or net::ERR_FAILED console noise.
_TRANSPARENT_GIF_1X1 = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!"
    b"\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00"
    b"\x00\x02\x02D\x01\x00;"
)

# Valid JSON stub for blocked get_daily_benchmarks requests so E2E pages do not
# emit synthetic community_benchmark_fetch_error events on HTTP 204 responses.
_DAILY_BENCHMARKS_STUB_BODY = '{"status":"success","ready":false}'

# Context-level init script overriding navigator.sendBeacon for non-local URLs.
# Local loopback URLs (127.0.0.1, localhost, ::1) continue to dispatch normally,
# while external URLs are recorded on window.__FA_E2E_BLOCKED_BEACONS__ and
# return true without network dispatch (preventing pagehide/unload leaks).
_BLOCK_EXTERNAL_SEND_BEACON_INIT_SCRIPT = """
(() => {
  if (window.__FA_E2E_BEACON_GUARD_INSTALLED__) return;
  window.__FA_E2E_BEACON_GUARD_INSTALLED__ = true;
  const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  const blocked = (window.__FA_E2E_BLOCKED_BEACONS__ = Array.isArray(
    window.__FA_E2E_BLOCKED_BEACONS__
  )
    ? window.__FA_E2E_BLOCKED_BEACONS__
    : []);
  const isLocalBeaconUrl = (rawUrl) => {
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
      return LOCAL_HOSTS.has((parsed.hostname || '').toLowerCase());
    } catch (_) {
      return false;
    }
  };
  const origSendBeacon =
    typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon.bind(navigator)
      : null;
  const guardedSendBeacon = function (url, data) {
    const urlStr = String(url ?? '');
    if (!isLocalBeaconUrl(urlStr)) {
      blocked.push(urlStr);
      return true;
    }
    return origSendBeacon ? origSendBeacon(url, data) : false;
  };
  try {
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: guardedSendBeacon,
    });
  } catch (_) {
    try {
      navigator.sendBeacon = guardedSendBeacon;
    } catch (_) {}
  }
})();
"""


_ARCHIVE_REWRITE_RE = re.compile(
    r"^/((?:es|pt)/)?games/([a-z0-9_-]+)_(?:d|p)\d+\.html$", re.IGNORECASE
)
_PUZZLE_JSON_REQ_RE = re.compile(r"^/games/puzzles/([a-z0-9_-]+)/p(\d+)\.json$")


_GAMES_CONFIG_CACHE: dict[Path, dict[str, dict[str, Any]]] = {}
_SCHEDULE_LEDGER_CACHE: dict[str, Any] | None = None


def _get_game_config(game_id: str, root_dir: Path) -> dict[str, Any]:
    import json as _json

    resolved_root = root_dir.resolve()
    cfg_map = _GAMES_CONFIG_CACHE.get(resolved_root)
    if cfg_map is None:
        games_json = resolved_root / "games.json"
        if not games_json.is_file():
            games_json = REPO_ROOT / "games.json"
        entries = _json.loads(games_json.read_text(encoding="utf-8"))
        cfg_map = {
            entry["id"]: entry for entry in entries if isinstance(entry, dict) and entry.get("id")
        }
        _GAMES_CONFIG_CACHE[resolved_root] = cfg_map
    return cfg_map.get(game_id, {})


def load_puzzle_archive_payload(
    game_id: str,
    puzzle_num: int,
    root_dir: Path | str = REPO_ROOT,
) -> dict[str, Any] | None:
    """Load a puzzle archive JSON payload from disk, or synthesize it via fetch_daily.GAME_LOADERS."""
    global _SCHEDULE_LEDGER_CACHE
    import json as _json
    from datetime import date, timedelta

    root_path = Path(root_dir)
    disk_path = root_path / "games" / "puzzles" / game_id / f"p{puzzle_num}.json"
    if disk_path.is_file():
        return _json.loads(disk_path.read_text(encoding="utf-8"))

    import fetch_daily as _fd

    loader = _fd.GAME_LOADERS.get(game_id)
    if loader and 1 <= puzzle_num <= 500:
        resolved_content_id = puzzle_num
        game_cfg = _get_game_config(game_id, root_path)
        launch_date_str = game_cfg.get("launchDate", "")
        if launch_date_str:
            launch_dt = date.fromisoformat(launch_date_str)
            cycle_days = game_cfg.get("cycleDays", _fd.TOTAL_DAYS)
            if _SCHEDULE_LEDGER_CACHE is None:
                _SCHEDULE_LEDGER_CACHE = _fd.load_schedule_ledger()
            puzzle_date = launch_dt + timedelta(days=puzzle_num - 1)
            _, content_id = _fd.resolve_puzzle_ids(
                puzzle_date,
                launch_date_str,
                game_id,
                cycle_days,
                _SCHEDULE_LEDGER_CACHE,
                cutover_date=_fd.LEDGER_CUTOVER_DATE,
                default_cycle_days=_fd.TOTAL_DAYS,
            )
            if content_id is not None:
                resolved_content_id = content_id

        game_data, _ = loader(resolved_content_id)
        if game_data is not None:
            if game_id == "player_chain" and isinstance(game_data, dict):
                game_data = _fd.compact_player_chain_game_data(game_data)
            return {"puzzleNum": puzzle_num, "puzzleId": resolved_content_id, "data": game_data}
    return None


def try_serve_puzzle_json(handler: SimpleHTTPRequestHandler, req_path: str) -> bool:
    """Synthesize /games/puzzles/{gameId}/p{N}.json on-demand when absent from disk."""
    m_json = _PUZZLE_JSON_REQ_RE.match(req_path)
    if not m_json:
        return False
    directory = Path(getattr(handler, "directory", str(REPO_ROOT)))
    disk_path = directory / req_path.lstrip("/")
    if disk_path.is_file():
        return False
    try:
        import json as _json

        payload_obj = load_puzzle_archive_payload(
            m_json.group(1), int(m_json.group(2)), root_dir=directory
        )
        if payload_obj is not None:
            payload = _json.dumps(
                payload_obj,
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")
            handler.send_response(200)
            handler.send_header("Content-Type", "application/json; charset=utf-8")
            handler.send_header("Content-Length", str(len(payload)))
            handler.end_headers()
            handler.wfile.write(payload)
            return True
    except Exception:
        pass
    return False


class _QuietStaticHandler(SimpleHTTPRequestHandler):
    """Static file handler that emulates Firebase Hosting archive rewrites and suppresses request logs."""

    def do_GET(self) -> None:
        req_path = urlparse(self.path).path
        if try_serve_puzzle_json(self, req_path):
            return
        super().do_GET()

    def translate_path(self, path: str) -> str:
        req_path = urlparse(path).path
        m_arch = _ARCHIVE_REWRITE_RE.match(req_path)
        if m_arch:
            disk_path = Path(self.directory) / req_path.lstrip("/")
            if not disk_path.is_file():
                prefix = m_arch.group(1) or ""
                gid = m_arch.group(2)
                req_path = f"/{prefix}games/{gid}.html"
                return super().translate_path(req_path)
        return super().translate_path(path)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass

    def handle_one_request(self) -> None:
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            pass


class LocalStaticServer:
    """Ephemeral ``127.0.0.1`` static HTTP server rooted at the repository directory."""

    def __init__(self, root_dir: Path | str = REPO_ROOT) -> None:
        self.root_dir = Path(root_dir).resolve()
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.port: int = 0
        self.base_url: str = ""

    def start(self) -> LocalStaticServer:
        if self._server is not None:
            return self
        handler = functools.partial(_QuietStaticHandler, directory=str(self.root_dir))
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = int(self._server.server_address[1])
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def close(self) -> None:
        server = self._server
        self._server = None
        thread = self._thread
        self._thread = None
        if server is not None:
            try:
                server.shutdown()
            finally:
                server.server_close()
        if thread is not None and thread.is_alive():
            thread.join(timeout=5)

    def __enter__(self) -> LocalStaticServer:
        return self.start()

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        self.close()


def is_local_url(url: str) -> bool:
    """Return True if *url* is a local loopback HTTP(S) URL or non-network scheme."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return True
    hostname = (parsed.hostname or "").lower()
    return hostname in LOCAL_HOSTS


def _is_local_http_url(url: str) -> bool:
    """Return True strictly for ``http://`` or ``https://`` URLs targeting loopback."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False
    hostname = (parsed.hostname or "").lower()
    return hostname in LOCAL_HOSTS


PatternLike = str | re.Pattern[str]
HttpErrorAllowRule = tuple[int | None, PatternLike]


def _matches_pattern(text: str, pattern: PatternLike) -> bool:
    if isinstance(pattern, re.Pattern):
        return bool(pattern.search(text))
    return pattern in text


class PageErrorGuard:
    """Captures runtime JS errors, console errors, and local HTTP 4xx/5xx responses."""

    def __init__(
        self,
        page: Page,
        *,
        allowed_http_errors: Sequence[HttpErrorAllowRule] | None = None,
        allowed_console_errors: Sequence[PatternLike] | None = None,
        allowed_page_errors: Sequence[PatternLike] | None = None,
    ) -> None:
        self.page = page
        self.page_errors: list[str] = []
        self.console_errors: list[str] = []
        self.http_errors: list[str] = []
        self.blocked_external_requests: list[str] = []
        self._allowed_http_errors: list[HttpErrorAllowRule] = list(allowed_http_errors or ())
        self._allowed_console_errors: list[PatternLike] = list(allowed_console_errors or ())
        self._allowed_page_errors: list[PatternLike] = list(allowed_page_errors or ())

        page.on("pageerror", self._on_pageerror)
        page.on("console", self._on_console)
        page.on("response", self._on_response)

    def allow_http_error(self, status: int | None, url_pattern: PatternLike) -> None:
        """Allow an expected local HTTP >=400 response matching *status* and *url_pattern*."""
        self._allowed_http_errors.append((status, url_pattern))

    def allow_console_error(self, pattern: PatternLike) -> None:
        """Allow an expected ``console.error`` message matching *pattern*."""
        self._allowed_console_errors.append(pattern)

    def allow_page_error(self, pattern: PatternLike) -> None:
        """Allow an expected uncaught ``pageerror`` matching *pattern*."""
        self._allowed_page_errors.append(pattern)

    def clear(self) -> None:
        """Reset recorded errors (useful when reusing a page across subTests)."""
        self.page_errors.clear()
        self.console_errors.clear()
        self.http_errors.clear()

    def _is_allowed_http_error(self, status: int, url: str) -> bool:
        for expected_status, url_pattern in self._allowed_http_errors:
            if (expected_status is None or status == expected_status) and _matches_pattern(
                url, url_pattern
            ):
                return True
        return False

    def _on_pageerror(self, exc: Any) -> None:
        text = str(exc)
        if any(_matches_pattern(text, pat) for pat in self._allowed_page_errors):
            return
        self.page_errors.append(text)

    def _on_console(self, msg: Any) -> None:
        if msg.type != "error":
            return
        text = msg.text
        if any(_matches_pattern(text, pat) for pat in self._allowed_console_errors):
            return
        self.console_errors.append(text)

    def _on_response(self, response: Any) -> None:
        if response.status >= 400 and _is_local_http_url(response.url):
            if self._is_allowed_http_error(response.status, response.url):
                return
            self.http_errors.append(f"HTTP {response.status} {response.url}")

    def has_errors(self) -> bool:
        return bool(self.page_errors or self.console_errors or self.http_errors)

    def format_errors(self) -> str:
        sections: list[str] = []
        if self.page_errors:
            sections.append(
                "Uncaught page errors:\n" + "\n".join(f"  - {e}" for e in self.page_errors)
            )
        if self.console_errors:
            sections.append(
                "Console errors:\n" + "\n".join(f"  - {e}" for e in self.console_errors)
            )
        if self.http_errors:
            sections.append(
                "Local HTTP >=400 responses:\n" + "\n".join(f"  - {e}" for e in self.http_errors)
            )
        return "\n".join(sections)

    def assert_no_errors(self, context: str = "") -> None:
        if self.has_errors():
            prefix = f"[{context}] " if context else ""
            raise AssertionError(
                f"{prefix}Browser runtime errors detected:\n{self.format_errors()}"
            )


_EXTERNAL_HTTP_URL_RE = re.compile(
    r"^https?://(?!(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$))",
    re.IGNORECASE,
)


def install_external_route_blocker(
    target: Page | BrowserContext,
    blocked_requests: list[str] | None = None,
) -> None:
    """Intercept all non-local HTTP(S) requests and fulfill them cleanly offline.

    Accepts either a ``Page`` or a ``BrowserContext``. Using a compiled regex
    evaluated natively by the Playwright driver ensures local loopback
    (``127.0.0.1`` / ``localhost`` / ``[::1]``) and non-network schemes bypass
    Playwright route interception and Python RPC round-trips completely,
    preserving Service Worker and ``context.set_offline(True)`` behavior.

    Never calls ``route.abort()`` so Chromium does not emit ``net::ERR_FAILED``
    console errors that would conflict with strict console error assertions.
    """

    def _handle_route(route: Route) -> None:
        request = route.request
        url = request.url
        if is_local_url(url):
            route.continue_()
            return

        if blocked_requests is not None:
            blocked_requests.append(url)

        if "action=get_daily_benchmarks" in url:
            route.fulfill(
                status=200,
                content_type="application/json; charset=utf-8",
                headers={"Access-Control-Allow-Origin": "*"},
                body=_DAILY_BENCHMARKS_STUB_BODY,
            )
            return

        resource_type = request.resource_type
        if resource_type == "image":
            route.fulfill(
                status=200,
                content_type="image/gif",
                body=_TRANSPARENT_GIF_1X1,
            )
        elif resource_type == "stylesheet":
            route.fulfill(
                status=200,
                content_type="text/css; charset=utf-8",
                body="",
            )
        elif resource_type == "script":
            route.fulfill(
                status=200,
                content_type="application/javascript; charset=utf-8",
                body="",
            )
        else:
            route.fulfill(status=204, body="")

    target.route(_EXTERNAL_HTTP_URL_RE, _handle_route)
    target.add_init_script(_BLOCK_EXTERNAL_SEND_BEACON_INIT_SCRIPT)


def open_guarded_page(
    context: BrowserContext,
    *,
    allowed_http_errors: Sequence[HttpErrorAllowRule] | None = None,
    allowed_console_errors: Sequence[PatternLike] | None = None,
    allowed_page_errors: Sequence[PatternLike] | None = None,
) -> tuple[Page, PageErrorGuard]:
    """Open a new page on *context* with ``PageErrorGuard`` attached."""
    page = context.new_page()
    guard = PageErrorGuard(
        page,
        allowed_http_errors=allowed_http_errors,
        allowed_console_errors=allowed_console_errors,
        allowed_page_errors=allowed_page_errors,
    )
    return page, guard


def create_service_worker_context(
    browser: Browser,
    *,
    viewport: dict[str, int] | None = None,
    init_script: str | None = None,
    blocked_requests: list[str] | None = None,
    **context_kwargs: Any,
) -> BrowserContext:
    """Create a browser context with Service Workers allowed and external routes blocked.

    Installs ``install_external_route_blocker`` at the context level so local
    loopback traffic bypasses route interception, keeping Service Worker caching
    and ``context.set_offline(True)`` behavior intact. Pair with
    ``open_guarded_page(context)`` to attach ``PageErrorGuard`` to every page.
    """
    kwargs: dict[str, Any] = {"service_workers": "allow"}
    if viewport is not None:
        kwargs["viewport"] = viewport
    kwargs.update(context_kwargs)

    context = browser.new_context(**kwargs)
    try:
        install_external_route_blocker(context, blocked_requests)
        if init_script is not None:
            context.add_init_script(init_script)
    except Exception:
        context.close()
        raise
    return context


def create_isolated_page(
    browser: Browser,
    *,
    viewport: dict[str, int] | None = None,
    allowed_http_errors: Sequence[HttpErrorAllowRule] | None = None,
    allowed_console_errors: Sequence[PatternLike] | None = None,
    allowed_page_errors: Sequence[PatternLike] | None = None,
    **context_kwargs: Any,
) -> tuple[BrowserContext, Page, PageErrorGuard]:
    """Create a browser context with blocked service workers and a guarded page.

    Returns ``(context, page, guard)``. Callers are responsible for closing
    ``context`` in a ``finally`` block or ``tearDown``.
    """
    kwargs: dict[str, Any] = {"service_workers": "block"}
    if viewport is not None:
        kwargs["viewport"] = viewport
    kwargs.update(context_kwargs)

    context = browser.new_context(**kwargs)
    try:
        blocked_external_requests: list[str] = []
        install_external_route_blocker(context, blocked_external_requests)
        page, guard = open_guarded_page(
            context,
            allowed_http_errors=allowed_http_errors,
            allowed_console_errors=allowed_console_errors,
            allowed_page_errors=allowed_page_errors,
        )
        guard.blocked_external_requests = blocked_external_requests
    except Exception:
        context.close()
        raise
    return context, page, guard


class PlaywrightE2ETestCase(unittest.TestCase):
    """Base ``unittest.TestCase`` with shared local server, Chromium, and cleanup."""

    server: LocalStaticServer
    base_url: str
    _playwright: Any
    browser: Browser

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = LocalStaticServer(REPO_ROOT)
        cls.server.start()
        cls.base_url = cls.server.base_url
        cls._playwright = None
        cls.browser = None  # type: ignore[assignment]
        try:
            cls._playwright = sync_playwright().start()
            cls.browser = cls._playwright.chromium.launch(headless=True)
        except Exception:
            cls._cleanup_class_resources()
            raise

    @classmethod
    def _cleanup_class_resources(cls) -> None:
        try:
            if getattr(cls, "browser", None) is not None:
                cls.browser.close()
                cls.browser = None  # type: ignore[assignment]
        finally:
            try:
                if getattr(cls, "_playwright", None) is not None:
                    cls._playwright.stop()
                    cls._playwright = None
            finally:
                if getattr(cls, "server", None) is not None:
                    cls.server.close()

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cleanup_class_resources()

    def setUp(self) -> None:
        self._tracked_sessions: list[tuple[BrowserContext, PageErrorGuard]] = []

    def tearDown(self) -> None:
        errors: list[Exception] = []
        while self._tracked_sessions:
            context, _guard = self._tracked_sessions.pop()
            try:
                context.close()
            except Exception as exc:  # pragma: no cover - defensive cleanup
                errors.append(exc)
        if errors:
            raise errors[0]

    def open_isolated_page(
        self,
        *,
        viewport: dict[str, int] | None = None,
        allowed_http_errors: Sequence[HttpErrorAllowRule] | None = None,
        allowed_console_errors: Sequence[PatternLike] | None = None,
        allowed_page_errors: Sequence[PatternLike] | None = None,
        **context_kwargs: Any,
    ) -> tuple[Page, PageErrorGuard]:
        """Open a tracked isolated page that is guaranteed to close in ``tearDown``."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport=viewport,
            allowed_http_errors=allowed_http_errors,
            allowed_console_errors=allowed_console_errors,
            allowed_page_errors=allowed_page_errors,
            **context_kwargs,
        )
        self._tracked_sessions.append((context, guard))
        return page, guard

    def url_for(self, rel_path: str) -> str:
        return f"{self.base_url}/{rel_path.lstrip('/')}"

    def assert_no_page_errors(self, guard: PageErrorGuard | None = None, context: str = "") -> None:
        if guard is not None:
            guard.assert_no_errors(context=context)
            return
        for idx, (_ctx, session_guard) in enumerate(self._tracked_sessions):
            label = context or f"session #{idx + 1}"
            session_guard.assert_no_errors(context=label)


def assert_valid_png_bytes(
    data: bytes,
    *,
    expected_width: int = 1080,
    expected_height: int = 1080,
    context: str = "",
) -> tuple[int, int]:
    """Verify the 8-byte PNG signature and unpack IHDR width/height dimensions."""
    prefix = f"[{context}] " if context else ""
    if len(data) < 24:
        raise AssertionError(
            f"{prefix}PNG payload too short ({len(data)} bytes); expected >= 24 bytes"
        )
    if data[:8] != PNG_SIGNATURE:
        raise AssertionError(
            f"{prefix}Downloaded file does not start with 8-byte PNG signature: {data[:8]!r}"
        )
    if data[12:16] != b"IHDR":
        raise AssertionError(f"{prefix}PNG missing IHDR chunk at offset 12: {data[12:16]!r}")
    width, height = struct.unpack(">II", data[16:24])
    if width != expected_width or height != expected_height:
        raise AssertionError(
            f"{prefix}Unexpected PNG dimensions: got {width}x{height}, "
            f"expected {expected_width}x{expected_height}"
        )
    return width, height


def trigger_and_verify_scorecard_png_download(
    page: Page,
    trigger_selector: str,
    *,
    confirm_selector: str | None = None,
    expected_width: int = 1080,
    expected_height: int = 1080,
    expect_chunk_load: bool = True,
    chunk_timeout_ms: int = 10000,
    download_timeout_ms: int = 15000,
    context: str = "",
) -> bytes:
    """Click a scorecard export button, verify lazy chunk HTTP 200, and validate the 1080x1080 PNG."""
    prefix = f"[{context}] " if context else ""
    trigger = page.locator(trigger_selector)
    trigger.wait_for(state="visible", timeout=5000)

    if confirm_selector:
        if expect_chunk_load:
            with page.expect_response(
                lambda resp: _SCORECARD_CHUNK_FRAGMENT in resp.url and resp.url.endswith(".js"),
                timeout=chunk_timeout_ms,
            ) as resp_info:
                trigger.click()
            if resp_info.value.status != 200:
                raise AssertionError(
                    f"{prefix}Lazy scorecard-image chunk returned HTTP {resp_info.value.status}, "
                    f"expected 200 ({resp_info.value.url})"
                )
        else:
            trigger.click()

        confirm = page.locator(confirm_selector)
        confirm.wait_for(state="visible", timeout=chunk_timeout_ms)
        page.wait_for_function(
            "sel => { const el = document.querySelector(sel); return Boolean(el && !el.disabled); }",
            arg=confirm_selector,
            timeout=chunk_timeout_ms,
        )
        with page.expect_download(timeout=download_timeout_ms) as download_info:
            confirm.click()
    elif expect_chunk_load:
        with (
            page.expect_response(
                lambda resp: _SCORECARD_CHUNK_FRAGMENT in resp.url and resp.url.endswith(".js"),
                timeout=chunk_timeout_ms,
            ) as resp_info,
            page.expect_download(timeout=download_timeout_ms) as download_info,
        ):
            trigger.click()
        if resp_info.value.status != 200:
            raise AssertionError(
                f"{prefix}Lazy scorecard-image chunk returned HTTP {resp_info.value.status}, "
                f"expected 200 ({resp_info.value.url})"
            )
    else:
        with page.expect_download(timeout=download_timeout_ms) as download_info:
            trigger.click()

    download = download_info.value
    with tempfile.TemporaryDirectory() as tmpdir:
        target = Path(tmpdir) / (download.suggested_filename or "scorecard.png")
        download.save_as(str(target))
        data = target.read_bytes()

    assert_valid_png_bytes(
        data,
        expected_width=expected_width,
        expected_height=expected_height,
        context=context or trigger_selector,
    )
    return data
