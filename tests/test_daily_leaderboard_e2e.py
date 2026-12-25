"""Playwright E2E tests for Global Daily & Weekly Arcade Leaderboard (EN & ES).

Verifies real-browser leaderboard journeys across English (``/``,
``/games/top_transfers.html``) and Spanish (``/es/``,
``/es/games/top_transfers.html``) routes using ``PlaywrightE2ETestCase``,
``PageErrorGuard``, and ``install_external_route_blocker`` with mocked Google
Apps Script leaderboard responses:
- EN & ES lobby ``#fa-daily-leaderboard-section`` hydration, Daily/Weekly tab
  switching, and offline retry UI recovery.
- Full ``#fa-daily-leaderboard-modal`` opening, search filtering via
  ``#fa-lb-search-input``, jump-to-me via ``#fa-lb-jump-me-btn``, and close.
- Post-game ``#result-modal`` opt-in flow (persisting ``fa_daily_lb_nickname``
  and transitioning to ``.is-synced``) and reopen idempotency verifying exactly
  one ``#fa-modal-daily-lb`` container and one ``.fa-modal-lb-card``.
- HTTP 500 submit failures on both the post-game card and full modal verifying
  localized error text, re-enabled submit buttons, and unset
  ``fa_daily_lb_nickname`` in ``localStorage``.
"""

from __future__ import annotations

import json
import unittest
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Page, Route

from tests._playwright_e2e_helpers import (
    PageErrorGuard,
    PlaywrightE2ETestCase,
    install_external_route_blocker,
)

MOCK_LB_API_URL = "https://mock-gas.playmaker.test/exec"
MOCK_LB_ROUTE_PATTERN = "https://mock-gas.playmaker.test/**"

_HTTP_500_CONSOLE_PATTERN = "Failed to load resource: the server responded with a status of 500"

_BASE_INIT_SCRIPT = f"""
window.__FA_DAILY_LEADERBOARD_API_URL = {MOCK_LB_API_URL!r};
localStorage.setItem('playmaker_cookie_consent', 'denied');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({{ essential: true, analytics: false, timestamp: Date.now() }})
);
localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
localStorage.setItem('footy_rules_seen_top_transfers', '1');
localStorage.setItem('footy_onboarding_done', '1');
"""


def _make_daily_entries(include_me: bool = True) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = [
        {
            "rank": 1,
            "nickname": "TikiTaka99",
            "gamesCompleted": 12,
            "totalPoints": 1140,
            "isMe": False,
        },
        {
            "rank": 2,
            "nickname": "ElMaestro",
            "gamesCompleted": 12,
            "totalPoints": 1095,
            "isMe": False,
        },
        {
            "rank": 3,
            "nickname": "FalseNine",
            "gamesCompleted": 11,
            "totalPoints": 1020,
            "isMe": False,
        },
        {
            "rank": 4,
            "nickname": "BoxToBox",
            "gamesCompleted": 10,
            "totalPoints": 940,
            "isMe": False,
        },
        {
            "rank": 5,
            "nickname": "WingBackPro",
            "gamesCompleted": 9,
            "totalPoints": 880,
            "isMe": False,
        },
    ]
    for rank in range(6, 18):
        entries.append(
            {
                "rank": rank,
                "nickname": f"SquadPlayer{rank}",
                "gamesCompleted": 8,
                "totalPoints": 860 - (rank * 10),
                "isMe": False,
            }
        )
    if include_me:
        entries.append(
            {
                "rank": 18,
                "nickname": "GoalPoacher",
                "gamesCompleted": 8,
                "totalPoints": 670,
                "isMe": True,
            }
        )
    return entries


def _make_weekly_entries() -> list[dict[str, Any]]:
    return [
        {
            "rank": 1,
            "nickname": "WeeklyKing",
            "gamesCompleted": 56,
            "totalPoints": 5120,
            "isMe": False,
        },
        {
            "rank": 2,
            "nickname": "MarathonXI",
            "gamesCompleted": 52,
            "totalPoints": 4890,
            "isMe": False,
        },
        {
            "rank": 3,
            "nickname": "TikiTaka99",
            "gamesCompleted": 48,
            "totalPoints": 4410,
            "isMe": False,
        },
    ]


class _MockLeaderboardBackend:
    """In-memory mock for Daily & Weekly Leaderboard GAS endpoints."""

    def __init__(self) -> None:
        self.daily_entries: list[dict[str, Any]] = _make_daily_entries(include_me=True)
        self.weekly_entries: list[dict[str, Any]] = _make_weekly_entries()
        self.me_daily: dict[str, Any] | None = {
            "rank": 18,
            "nickname": "GoalPoacher",
            "gamesCompleted": 8,
            "totalPoints": 670,
        }
        self.me_weekly: dict[str, Any] | None = None
        self.get_failures_remaining: int = 0
        self.post_status: int = 200
        self.include_submit_snapshot: bool = True
        self.requests: list[dict[str, Any]] = []

    def handle_route(self, route: Route) -> None:
        request = route.request
        method = request.method.upper()
        parsed = urlparse(request.url)
        query = parse_qs(parsed.query)

        if method == "GET":
            action = (query.get("action") or [""])[0]
            period = (query.get("period") or ["daily"])[0]
            self.requests.append({"method": "GET", "action": action, "period": period})

            if action == "get_daily_leaderboard":
                if self.get_failures_remaining > 0:
                    self.get_failures_remaining -= 1
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Service temporarily unavailable"},
                        status=200,
                    )
                    return

                if period == "weekly":
                    self._fulfill_json(
                        route,
                        {
                            "status": "success",
                            "period": "weekly",
                            "maxGames": 84,
                            "totalPlayers": len(self.weekly_entries),
                            "entries": self.weekly_entries,
                            "me": self.me_weekly,
                        },
                    )
                    return

                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "period": "daily",
                        "maxGames": 12,
                        "totalPlayers": len(self.daily_entries),
                        "entries": self.daily_entries,
                        "me": self.me_daily,
                    },
                )
                return

        if method == "POST":
            raw_body = request.post_data or "{}"
            try:
                payload = json.loads(raw_body)
            except json.JSONDecodeError:
                payload = {}
            self.requests.append({"method": "POST", "payload": payload})

            if payload.get("type") == "submit_daily_leaderboard_score":
                if self.post_status >= 400:
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Internal Server Error"},
                        status=self.post_status,
                    )
                    return

                nickname = str(payload.get("nickname") or "Player")
                entries = payload.get("entries") or []
                total_pts = sum(int(e.get("score", 0)) * 10 for e in entries)
                self.me_daily = {
                    "rank": 18,
                    "nickname": nickname,
                    "gamesCompleted": len(entries),
                    "totalPoints": total_pts,
                }
                for row in self.daily_entries:
                    if row.get("isMe"):
                        row["nickname"] = nickname
                response_body: dict[str, Any] = {
                    "status": "success",
                    "nickname": nickname,
                    "me": self.me_daily,
                }
                snap_period = payload.get("includeSnapshotPeriod")
                if self.include_submit_snapshot and snap_period in ("daily", "weekly"):
                    if snap_period == "weekly":
                        response_body["snapshot"] = {
                            "status": "success",
                            "period": "weekly",
                            "maxGames": 84,
                            "totalPlayers": len(self.weekly_entries),
                            "entries": self.weekly_entries,
                            "me": self.me_weekly,
                        }
                    else:
                        response_body["snapshot"] = {
                            "status": "success",
                            "period": "daily",
                            "maxGames": 12,
                            "totalPlayers": len(self.daily_entries),
                            "entries": self.daily_entries,
                            "me": self.me_daily,
                        }
                self._fulfill_json(route, response_body)
                return

        self._fulfill_json(route, {"status": "error", "message": "Unsupported mock request"})

    @staticmethod
    def _fulfill_json(route: Route, body: dict[str, Any], *, status: int = 200) -> None:
        route.fulfill(
            status=status,
            content_type="application/json; charset=utf-8",
            headers={"Access-Control-Allow-Origin": "*"},
            body=json.dumps(body),
        )


class TestDailyLeaderboardE2E(PlaywrightE2ETestCase):
    """Hermetic Playwright E2E suite for Daily & Weekly Arcade Leaderboard."""

    def _open_page_with_backend(
        self,
        backend: _MockLeaderboardBackend,
        *,
        viewport: dict[str, int] | None = None,
        allowed_console_errors: list[str] | None = None,
        extra_init_script: str = "",
    ) -> tuple[Page, PageErrorGuard]:
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 860},
            allowed_console_errors=allowed_console_errors,
            reduced_motion="reduce",
        )
        # Re-confirm external blocker is active and overlay only the leaderboard API mock.
        install_external_route_blocker(page, guard.blocked_external_requests)
        page.route(MOCK_LB_ROUTE_PATTERN, backend.handle_route)
        page.add_init_script(_BASE_INIT_SCRIPT + "\n" + extra_init_script)
        return page, guard

    @staticmethod
    def _show_result_modal(page: Page, *, score: int = 8, max_score: int = 10) -> None:
        page.evaluate(
            """({ score, maxScore }) => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const modal = new window.FootyUI.FootyModal({});
                modal.show({
                    gameId: meta.gameId || 'top_transfers',
                    puzzleNum: meta.puzzleNum || 100,
                    won: true,
                    outcome: 'win',
                    score,
                    maxScore,
                    lives: 3,
                    initialLives: 5,
                    solveTimeSec: 42,
                    streak: 1,
                    skipConfetti: true,
                });
            }""",
            {"score": score, "maxScore": max_score},
        )
        page.locator("#result-modal").wait_for(state="visible", timeout=5000)

    @staticmethod
    def _hide_result_modal(page: Page) -> None:
        page.evaluate(
            """() => {
                const modal = new window.FootyUI.FootyModal({});
                modal.hide();
            }"""
        )
        page.locator("#result-modal").wait_for(state="hidden", timeout=5000)

    def test_lobby_hydration_tab_switching_and_offline_retry_en_and_es(self) -> None:
        """EN (/) and ES (/es/) lobbies hydrate top 5, switch Daily/Weekly tabs, and recover via Retry."""
        cases = [
            {
                "route": "/",
                "daily_title": "DAILY LEADERBOARD",
                "weekly_title": "WEEKLY LEADERBOARD",
                "retry_label": "Retry",
                "error_text": "Could not load global standings right now.",
            },
            {
                "route": "/es/",
                "daily_title": "CLASIFICACIÓN DIARIA",
                "weekly_title": "CLASIFICACIÓN SEMANAL",
                "retry_label": "Reintentar",
                "error_text": "No se pudo cargar la clasificación global ahora mismo.",
            },
        ]

        for case in cases:
            with self.subTest(route=case["route"]):
                backend = _MockLeaderboardBackend()
                backend.get_failures_remaining = 1
                page, guard = self._open_page_with_backend(backend)

                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                section = page.locator("#fa-daily-leaderboard-section")
                section.wait_for(state="visible", timeout=10000)
                section.scroll_into_view_if_needed()

                # Initial load fails -> localized offline error + Retry button
                status_el = page.locator("#fa-lb-preview-status")
                retry_btn = section.locator('[data-lb-action="retry"]')
                retry_btn.wait_for(state="visible", timeout=10000)
                self.assertIn(case["error_text"], status_el.inner_text())
                self.assertEqual(retry_btn.inner_text().strip(), case["retry_label"])

                # Click Retry -> hydrates Daily top 5 + personal bar
                retry_btn.click()
                table_wrap = page.locator("#fa-lb-preview-table-wrap")
                table_wrap.wait_for(state="visible", timeout=10000)
                self.assertEqual(
                    page.locator("#fa-lb-title").inner_text().strip(), case["daily_title"]
                )
                self.assertEqual(page.locator("#fa-lb-preview-body tr.fa-lb-row").count(), 5)
                self.assertIn("TikiTaka99", table_wrap.inner_text())
                self.assertIn("GoalPoacher", page.locator("#fa-lb-personal-bar").inner_text())
                self.assertIn("#18", page.locator("#fa-lb-personal-bar").inner_text())

                # Switch to Weekly tab -> loads weekly standings & updates heading
                page.locator("#fa-lb-tab-weekly").click()
                page.wait_for_function(
                    """(expectedTitle) => {
                        const t = document.getElementById('fa-lb-title');
                        const wrap = document.getElementById('fa-lb-preview-table-wrap');
                        return Boolean(
                            t && t.textContent.trim() === expectedTitle &&
                            wrap && wrap.textContent.includes('WeeklyKing')
                        );
                    }""",
                    arg=case["weekly_title"],
                    timeout=10000,
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-weekly").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-daily").get_attribute("aria-selected"), "false"
                )

                # Switch back to Daily tab -> restores cached daily snapshot
                page.locator("#fa-lb-tab-daily").click()
                page.wait_for_function(
                    """(expectedTitle) => {
                        const t = document.getElementById('fa-lb-title');
                        const wrap = document.getElementById('fa-lb-preview-table-wrap');
                        return Boolean(
                            t && t.textContent.trim() === expectedTitle &&
                            wrap && wrap.textContent.includes('TikiTaka99')
                        );
                    }""",
                    arg=case["daily_title"],
                    timeout=10000,
                )

                self.assert_no_page_errors(guard, context=f"lobby {case['route']}")

    def test_full_modal_search_jump_to_me_and_close(self) -> None:
        """Full #fa-daily-leaderboard-modal opens, filters via search, jumps to user row, and closes."""
        backend = _MockLeaderboardBackend()
        page, guard = self._open_page_with_backend(backend)

        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        # Open full modal from lobby CTA
        page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
        modal = page.locator("#fa-daily-leaderboard-modal")
        modal.wait_for(state="visible", timeout=5000)

        rows = modal.locator("#fa-lb-modal-body tbody tr.fa-lb-row")
        self.assertEqual(rows.count(), 18)

        # Search filtering via #fa-lb-search-input
        search_input = page.locator("#fa-lb-search-input")
        search_input.fill("ElMaestro")
        self.assertEqual(rows.count(), 1)
        self.assertIn("ElMaestro", rows.first.inner_text())

        # Search with zero matches
        search_input.fill("NoSuchPlayerXYZ")
        self.assertEqual(rows.count(), 0)
        self.assertIn(
            "No players match your search.", modal.locator("#fa-lb-modal-body").inner_text()
        )

        # Clear search and trigger #fa-lb-jump-me-btn
        search_input.fill("")
        self.assertEqual(rows.count(), 18)
        jump_btn = page.locator("#fa-lb-jump-me-btn")
        jump_btn.wait_for(state="visible", timeout=5000)
        jump_btn.click()

        me_row = modal.locator('tr[data-lb-me="true"]')
        me_row.wait_for(state="visible", timeout=5000)
        self.assertIn("GoalPoacher", me_row.inner_text())
        self.assertTrue(
            page.evaluate(
                "() => document.querySelector('#fa-daily-leaderboard-modal tr[data-lb-me=\"true\"]')?.classList.contains('fa-lb-row--pulse') || false"
            )
        )

        # Close modal via #fa-lb-modal-close
        page.locator("#fa-lb-modal-close").click()
        modal.wait_for(state="hidden", timeout=5000)

        self.assert_no_page_errors(guard, context="full modal interactions")

    def test_post_game_opt_in_and_reopen_idempotency(self) -> None:
        """Reopening #result-modal renders one #fa-modal-daily-lb card and successful opt-in syncs cleanly."""
        backend = _MockLeaderboardBackend()
        page, guard = self._open_page_with_backend(backend)

        page.goto(self.url_for("/games/top_transfers.html"), wait_until="domcontentloaded")
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)", timeout=10000
        )

        # Open -> close -> reopen #result-modal and assert exactly one container & one card
        self._show_result_modal(page, score=9, max_score=10)
        self._hide_result_modal(page)
        self._show_result_modal(page, score=9, max_score=10)

        counts = page.evaluate(
            """() => ({
                idCount: document.querySelectorAll('#fa-modal-daily-lb').length,
                cardCount: document.querySelectorAll('.fa-modal-lb-card').length,
            })"""
        )
        self.assertEqual(counts["idCount"], 1)
        self.assertEqual(counts["cardCount"], 1)

        # Submit valid nickname -> persists fa_daily_lb_nickname & transitions to .is-synced
        card = page.locator("#fa-modal-daily-lb")
        card.locator(".fa-lb-nick-input").fill("PitchGeneral")
        card.locator('button[type="submit"]').click()

        page.locator("#fa-modal-daily-lb.is-synced").wait_for(state="visible", timeout=5000)
        self.assertIn("Synced to Daily Leaderboard as PitchGeneral", card.inner_text())
        saved_nick = page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
        self.assertEqual(saved_nick, "PitchGeneral")

        post_reqs = [r for r in backend.requests if r["method"] == "POST"]
        self.assertEqual(len(post_reqs), 1)
        self.assertEqual(post_reqs[0]["payload"]["type"], "submit_daily_leaderboard_score")
        self.assertEqual(post_reqs[0]["payload"]["nickname"], "PitchGeneral")

        # Reopen again after opt-in -> still exactly one synced card
        self._hide_result_modal(page)
        self._show_result_modal(page, score=9, max_score=10)
        self.assertEqual(page.locator("#fa-modal-daily-lb").count(), 1)
        self.assertEqual(page.locator(".fa-modal-lb-card").count(), 1)
        self.assertIn("Synced to Daily Leaderboard as PitchGeneral", card.inner_text())

        self.assert_no_page_errors(guard, context="post-game opt-in & reopen")

    def test_http_500_submit_failure_post_game_and_full_modal_en_and_es(self) -> None:
        """HTTP 500 submit shows localized error, re-enables button, and leaves fa_daily_lb_nickname unset."""
        cases = [
            {
                "lang": "en",
                "game_route": "/games/top_transfers.html",
                "lobby_route": "/",
                "error_text": "Could not load global standings right now.",
            },
            {
                "lang": "es",
                "game_route": "/es/games/top_transfers.html",
                "lobby_route": "/es/",
                "error_text": "No se pudo cargar la clasificación global ahora mismo.",
            },
        ]

        for case in cases:
            with self.subTest(surface="post-game", lang=case["lang"]):
                backend = _MockLeaderboardBackend()
                backend.post_status = 500
                page, guard = self._open_page_with_backend(
                    backend,
                    allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN],
                )

                page.goto(self.url_for(case["game_route"]), wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)", timeout=10000
                )
                self._show_result_modal(page, score=8, max_score=10)

                card = page.locator("#fa-modal-daily-lb")
                card.locator(".fa-lb-nick-input").fill("TestStriker")
                submit_btn = card.locator('button[type="submit"]')
                submit_btn.click()

                fb = card.locator(".fa-lb-nick-feedback.is-error")
                fb.wait_for(state="visible", timeout=5000)
                self.assertIn(case["error_text"], fb.inner_text())
                self.assertFalse(submit_btn.is_disabled())
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
                )
                self.assert_no_page_errors(guard, context=f"post-game HTTP 500 ({case['lang']})")

            with self.subTest(surface="full-modal", lang=case["lang"]):
                backend = _MockLeaderboardBackend()
                backend.me_daily = None
                backend.daily_entries = _make_daily_entries(include_me=False)
                backend.post_status = 500
                page, guard = self._open_page_with_backend(
                    backend,
                    allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN],
                )

                page.goto(self.url_for(case["lobby_route"]), wait_until="domcontentloaded")
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                page.locator('#fa-lb-personal-bar [data-lb-action="edit-nickname"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)

                page.locator("#fa-lb-nickname-input").fill("TestStriker")
                submit_btn = page.locator("#fa-lb-nickname-submit")
                submit_btn.click()

                fb = page.locator("#fa-lb-nickname-feedback.is-error")
                fb.wait_for(state="visible", timeout=5000)
                self.assertIn(case["error_text"], fb.inner_text())
                self.assertFalse(submit_btn.is_disabled())
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
                )
                self.assert_no_page_errors(guard, context=f"full-modal HTTP 500 ({case['lang']})")

    def test_deferred_boot_above_the_fold_and_hash_hydration_en_and_es(self) -> None:
        """Initial `/` and `/es/` load fires 0 chunk/API requests; scrolling or hash hydrates once."""
        for route in ("/", "/es/"):
            for vp_name, viewport in (
                ("desktop", {"width": 1280, "height": 800}),
                ("mobile", {"width": 390, "height": 844}),
            ):
                with self.subTest(route=route, viewport=vp_name):
                    backend = _MockLeaderboardBackend()
                    page, guard = self._open_page_with_backend(backend, viewport=viewport)
                    chunk_urls: list[str] = []
                    page.on(
                        "request",
                        lambda req, _urls=chunk_urls: (
                            _urls.append(req.url)
                            if "/games/chunks/leaderboard-" in req.url
                            else None
                        ),
                    )

                    page.goto(self.url_for(route), wait_until="networkidle")
                    page.wait_for_timeout(300)

                    # Zero chunk downloads and zero leaderboard API calls before scrolling
                    self.assertEqual(len(chunk_urls), 0)
                    get_reqs = [r for r in backend.requests if r["method"] == "GET"]
                    self.assertEqual(len(get_reqs), 0)

                    # Scroll section into view -> loads chunk once and hydrates Daily top 5
                    page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                    page.locator("#fa-lb-preview-table-wrap").wait_for(
                        state="visible", timeout=10000
                    )
                    self.assertEqual(len(chunk_urls), 1)
                    get_reqs = [r for r in backend.requests if r["method"] == "GET"]
                    self.assertEqual(len(get_reqs), 1)
                    self.assertEqual(page.locator("#fa-lb-preview-body tr.fa-lb-row").count(), 5)
                    self.assert_no_page_errors(guard, context=f"deferred {route} {vp_name}")

        # Direct hash navigation hydrates immediately without scrolling
        for hash_route in ("/#fa-daily-leaderboard-section", "/es/#fa-daily-leaderboard-section"):
            with self.subTest(hash_route=hash_route):
                backend = _MockLeaderboardBackend()
                page, guard = self._open_page_with_backend(
                    backend, viewport={"width": 1280, "height": 800}
                )
                page.goto(self.url_for(hash_route), wait_until="domcontentloaded")
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)
                get_reqs = [r for r in backend.requests if r["method"] == "GET"]
                self.assertEqual(len(get_reqs), 1)
                self.assert_no_page_errors(guard, context=f"hash {hash_route}")

    def test_ttl_cache_and_1rtt_modal_submit_with_fallback(self) -> None:
        """Modal reopen & tab switches reuse 60s TTL cache; modal submit updates in 1 RTT or falls back."""
        backend = _MockLeaderboardBackend()
        page, guard = self._open_page_with_backend(backend)

        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)
        self.assertEqual(len([r for r in backend.requests if r["method"] == "GET"]), 1)

        # Open modal -> reuses cached daily snapshot (0 extra GETs)
        page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
        modal = page.locator("#fa-daily-leaderboard-modal")
        modal.wait_for(state="visible", timeout=5000)
        self.assertEqual(len([r for r in backend.requests if r["method"] == "GET"]), 1)

        # Switch Weekly -> Daily -> Weekly -> 1 Weekly GET total, 0 duplicate GETs
        page.locator("#fa-lb-modal-tab-weekly").click()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-modal-body')?.textContent?.includes('WeeklyKing')",
            timeout=10000,
        )
        page.locator("#fa-lb-modal-tab-daily").click()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-modal-body')?.textContent?.includes('TikiTaka99')",
            timeout=10000,
        )
        page.locator("#fa-lb-modal-tab-weekly").click()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-modal-body')?.textContent?.includes('WeeklyKing')",
            timeout=10000,
        )
        page.locator("#fa-lb-modal-tab-daily").click()
        self.assertEqual(len([r for r in backend.requests if r["method"] == "GET"]), 2)

        # Submit nickname with 1-RTT snapshot -> 1 POST with includeSnapshotPeriod, 0 follow-up GETs
        page.locator("#fa-lb-nickname-input").fill("OneRttAce")
        page.locator("#fa-lb-nickname-submit").click()
        page.locator("#fa-lb-nickname-feedback.is-ok").wait_for(state="visible", timeout=5000)

        post_reqs = [r for r in backend.requests if r["method"] == "POST"]
        get_reqs = [r for r in backend.requests if r["method"] == "GET"]
        self.assertEqual(len(post_reqs), 1)
        self.assertEqual(post_reqs[0]["payload"].get("includeSnapshotPeriod"), "daily")
        self.assertEqual(len(get_reqs), 2)
        self.assertIn("OneRttAce", page.locator("#fa-lb-personal-bar").inner_text())

        # Submit again with backend omitting snapshot -> 1 POST + 1 fallback GET
        backend.include_submit_snapshot = False
        page.locator("#fa-lb-nickname-input").fill("FallbackAce")
        page.locator("#fa-lb-nickname-submit").click()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-personal-bar')?.textContent?.includes('FallbackAce')",
            timeout=10000,
        )
        self.assertEqual(len([r for r in backend.requests if r["method"] == "POST"]), 2)
        self.assertEqual(len([r for r in backend.requests if r["method"] == "GET"]), 3)
        self.assert_no_page_errors(guard, context="TTL cache and 1-RTT submit")


if __name__ == "__main__":
    unittest.main()
