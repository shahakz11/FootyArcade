"""Playwright E2E tests for the Global Daily & Weekly Arcade Leaderboard (EN & ES).

Verifies real-browser leaderboard journeys across English and Spanish routes using
``PlaywrightE2ETestCase``, ``PageErrorGuard``, and ``install_external_route_blocker``
with deterministic ``page.route`` mocking of Google Apps Script leaderboard endpoints:
- EN (``/``) and ES (``/es/``) lobby ``#fa-daily-leaderboard-section`` hydration,
  Daily/Weekly tab switching, and offline retry UI recovery.
- Full ``#fa-daily-leaderboard-modal`` opening, search filtering via
  ``#fa-lb-search-input``, jump-to-me via ``#fa-lb-jump-me-btn``, and modal close.
- Post-game ``#result-modal`` opt-in flow (persists ``fa_daily_lb_nickname`` and
  transitions to ``.is-synced``) and reopen idempotency (exactly one
  ``#fa-modal-daily-lb`` and one ``.fa-modal-lb-card``).
- HTTP 500 submit failure on both the post-game card and full modal verifying
  localized error feedback, re-enabled submit controls, and empty
  ``fa_daily_lb_nickname`` in ``localStorage``.
"""

from __future__ import annotations

import json
import re
import unittest
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Page, Route

from tests._playwright_e2e_helpers import (
    PageErrorGuard,
    PlaywrightE2ETestCase,
    install_external_route_blocker,
    open_guarded_page,
)

GAS_LEADERBOARD_ROUTE_PATTERN = "https://script.google.com/macros/s/**"
EXPECTED_HTTP_500_CONSOLE_RE = re.compile(
    r"Failed to load resource: the server responded with a status of 500"
)

_SUPPRESS_MODALS_INIT_SCRIPT = """
localStorage.setItem('playmaker_cookie_consent', 'denied');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
);
for (const gid of ['top_transfers', 'played_with', 'more_or_less', 'club_connect', 'teammates']) {
  localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
}
"""


class _MockDailyLeaderboardBackend:
    """In-memory Google Apps Script mock for deterministic leaderboard E2E tests."""

    def __init__(self) -> None:
        self.daily_entries: list[dict[str, Any]] = [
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
                "nickname": "Catenaccio",
                "gamesCompleted": 10,
                "totalPoints": 950,
                "isMe": False,
            },
            {
                "rank": 5,
                "nickname": "Gegenpress",
                "gamesCompleted": 10,
                "totalPoints": 910,
                "isMe": False,
            },
        ]
        self.weekly_entries: list[dict[str, Any]] = [
            {
                "rank": 1,
                "nickname": "WeeklyKing",
                "gamesCompleted": 48,
                "totalPoints": 4320,
                "isMe": False,
            },
            {
                "rank": 2,
                "nickname": "TikiTaka99",
                "gamesCompleted": 45,
                "totalPoints": 4100,
                "isMe": False,
            },
        ]
        self.daily_me: dict[str, Any] | None = {
            "rank": 18,
            "nickname": "GoalPoacher",
            "gamesCompleted": 8,
            "totalPoints": 740,
        }
        self.weekly_me: dict[str, Any] | None = {
            "rank": 12,
            "nickname": "GoalPoacher",
            "gamesCompleted": 30,
            "totalPoints": 2650,
        }
        self.fail_get_remaining: int = 0
        self.fail_post_http_500: bool = False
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
                if self.fail_get_remaining > 0:
                    self.fail_get_remaining -= 1
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Service temporarily unavailable"},
                    )
                    return

                if period == "weekly":
                    self._fulfill_json(
                        route,
                        {
                            "status": "success",
                            "period": "weekly",
                            "maxGames": 84,
                            "totalPlayers": len(self.weekly_entries) + 10,
                            "entries": self.weekly_entries,
                            "me": self.weekly_me,
                        },
                    )
                    return

                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "period": "daily",
                        "maxGames": 12,
                        "totalPlayers": len(self.daily_entries) + 20,
                        "entries": self.daily_entries,
                        "me": self.daily_me,
                    },
                )
                return

            self._fulfill_json(route, {"status": "ok"})
            return

        if method == "POST":
            raw_body = request.post_data or "{}"
            try:
                payload = json.loads(raw_body)
            except json.JSONDecodeError:
                payload = {}
            self.requests.append({"method": "POST", "payload": payload})

            if payload.get("type") == "submit_daily_leaderboard_score":
                if self.fail_post_http_500:
                    route.fulfill(
                        status=500,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"status": "error", "message": "Internal Server Error"}),
                    )
                    return

                nickname = str(payload.get("nickname") or "Player")
                self.daily_me = {
                    "rank": 6,
                    "nickname": nickname,
                    "gamesCompleted": max(1, len(payload.get("entries") or [])),
                    "totalPoints": 800,
                }
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "nickname": nickname,
                        "me": self.daily_me,
                    },
                )
                return

            self._fulfill_json(route, {"status": "ok"})
            return

        self._fulfill_json(route, {"status": "ok"})

    @staticmethod
    def _fulfill_json(route: Route, body: dict[str, Any], status: int = 200) -> None:
        route.fulfill(
            status=status,
            content_type="application/json; charset=utf-8",
            body=json.dumps(body),
        )


class TestDailyLeaderboardE2E(PlaywrightE2ETestCase):
    """Real-browser E2E coverage for Global Daily & Weekly Leaderboard flows."""

    def _open_leaderboard_page(
        self,
        backend: _MockDailyLeaderboardBackend,
        *,
        viewport: dict[str, int] | None = None,
        allowed_console_errors: list[re.Pattern[str]] | None = None,
        extra_init_script: str = "",
    ) -> tuple[Page, PageErrorGuard]:
        context = self.browser.new_context(
            service_workers="block",
            viewport=viewport or {"width": 1280, "height": 860},
        )
        try:
            page, guard = open_guarded_page(
                context,
                allowed_console_errors=allowed_console_errors,
            )
            install_external_route_blocker(page, guard.blocked_external_requests)
            page.route(GAS_LEADERBOARD_ROUTE_PATTERN, backend.handle_route)
            page.add_init_script(_SUPPRESS_MODALS_INIT_SCRIPT + extra_init_script)
        except Exception:
            context.close()
            raise
        self._tracked_sessions.append((context, guard))
        return page, guard

    def test_lobby_hydration_tab_switching_and_offline_retry_en_and_es(self) -> None:
        """EN and ES lobbies hydrate standings, switch Daily/Weekly tabs, and recover via Retry."""
        cases = [
            ("/", "DAILY LEADERBOARD", "WEEKLY LEADERBOARD", "Retry"),
            ("/es/", "CLASIFICACIÓN DIARIA", "CLASIFICACIÓN SEMANAL", "Reintentar"),
        ]
        for route_path, daily_title, weekly_title, retry_label in cases:
            with self.subTest(route=route_path):
                backend = _MockDailyLeaderboardBackend()
                page, guard = self._open_leaderboard_page(backend)
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")

                section = page.locator("#fa-daily-leaderboard-section")
                section.wait_for(state="visible", timeout=15000)

                # Daily standings hydrate
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=15000)
                self.assertIn("TikiTaka99", page.locator("#fa-lb-preview-table-wrap").inner_text())
                self.assertEqual(page.locator("#fa-lb-title").inner_text().strip(), daily_title)
                self.assertIn("GoalPoacher", page.locator("#fa-lb-personal-bar").inner_text())

                # Switch to Weekly tab
                page.locator("#fa-lb-tab-weekly").click()
                page.wait_for_function(
                    "(expected) => document.getElementById('fa-lb-title')?.textContent?.trim() === expected",
                    arg=weekly_title,
                    timeout=10000,
                )
                page.locator("#fa-lb-preview-table-wrap").get_by_text("WeeklyKing").wait_for(
                    state="visible", timeout=10000
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-weekly").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-daily").get_attribute("aria-selected"), "false"
                )

                # Switch back to Daily tab
                page.locator("#fa-lb-tab-daily").click()
                page.wait_for_function(
                    "(expected) => document.getElementById('fa-lb-title')?.textContent?.trim() === expected",
                    arg=daily_title,
                    timeout=10000,
                )
                page.locator("#fa-lb-preview-table-wrap").get_by_text("TikiTaka99").wait_for(
                    state="visible", timeout=10000
                )
                guard.assert_no_errors(context=f"lobby hydration {route_path}")

            with self.subTest(route=route_path, scenario="offline_retry"):
                backend_retry = _MockDailyLeaderboardBackend()
                backend_retry.fail_get_remaining = 1
                page2, guard2 = self._open_leaderboard_page(backend_retry)
                page2.goto(self.url_for(route_path), wait_until="domcontentloaded")

                retry_btn = page2.locator("#fa-lb-preview-status .fa-lb-retry-btn")
                retry_btn.wait_for(state="visible", timeout=15000)
                self.assertEqual(retry_btn.inner_text().strip(), retry_label)

                retry_btn.click()
                page2.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=15000)
                self.assertIn("TikiTaka99", page2.locator("#fa-lb-preview-table-wrap").inner_text())
                guard2.assert_no_errors(context=f"lobby retry {route_path}")

    def test_full_modal_search_jump_to_me_and_close(self) -> None:
        """Full leaderboard modal supports search filtering, jump-to-me, and clean close."""
        backend = _MockDailyLeaderboardBackend()
        entries: list[dict[str, Any]] = []
        for idx in range(1, 21):
            is_me = idx == 15
            entries.append(
                {
                    "rank": idx,
                    "nickname": "GoalPoacher" if is_me else f"Baller{idx:02d}",
                    "gamesCompleted": max(1, 12 - (idx // 3)),
                    "totalPoints": 1200 - idx * 25,
                    "isMe": is_me,
                }
            )
        backend.daily_entries = entries
        backend.daily_me = {
            "rank": 15,
            "nickname": "GoalPoacher",
            "gamesCompleted": 7,
            "totalPoints": 825,
        }

        page, guard = self._open_leaderboard_page(backend)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=15000)

        # Open full modal
        page.locator('#fa-daily-leaderboard-section [data-lb-action="open-modal"]').click()
        modal = page.locator("#fa-daily-leaderboard-modal")
        modal.wait_for(state="visible", timeout=10000)
        self.assertEqual(modal.locator("tbody tr.fa-lb-row").count(), 20)

        # Search filtering via #fa-lb-search-input
        search_input = page.locator("#fa-lb-search-input")
        search_input.fill("Baller03")
        self.assertEqual(modal.locator("tbody tr.fa-lb-row").count(), 1)
        self.assertIn("Baller03", modal.locator("tbody").inner_text())

        # Empty search state
        search_input.fill("NoSuchPlayerXYZ")
        self.assertEqual(modal.locator("tbody tr.fa-lb-row").count(), 0)
        self.assertIn(
            "No players match your search.", modal.locator("#fa-lb-modal-body").inner_text()
        )

        # Clear search and test jump-to-me via #fa-lb-jump-me-btn
        search_input.fill("")
        self.assertEqual(modal.locator("tbody tr.fa-lb-row").count(), 20)
        jump_btn = page.locator("#fa-lb-jump-me-btn")
        jump_btn.wait_for(state="visible", timeout=5000)
        jump_btn.click()

        me_row = modal.locator('tr[data-lb-me="true"]')
        self.assertEqual(me_row.count(), 1)
        page.wait_for_function(
            "() => Boolean(document.querySelector('#fa-daily-leaderboard-modal tr[data-lb-me=\"true\"]')?.classList.contains('fa-lb-row--pulse'))",
            timeout=5000,
        )

        # Close modal
        page.locator("#fa-lb-modal-close").click()
        page.wait_for_function(
            "() => Boolean(document.getElementById('fa-daily-leaderboard-modal')?.classList.contains('hidden'))",
            timeout=5000,
        )
        guard.assert_no_errors(context="full modal search/jump/close")

    def test_post_game_modal_opt_in_and_reopen_idempotency(self) -> None:
        """Reopening #result-modal keeps one leaderboard card; opt-in persists and marks .is-synced."""
        backend = _MockDailyLeaderboardBackend()
        page, guard = self._open_leaderboard_page(backend)
        page.goto(self.url_for("/games/top_transfers.html"), wait_until="domcontentloaded")
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
            timeout=15000,
        )

        # Open, close, and reopen #result-modal repeatedly
        page.evaluate(
            """() => {
                const modal = new window.FootyUI.FootyModal({});
                const opts = {
                    won: true,
                    score: 9,
                    maxScore: 10,
                    gameId: 'top_transfers',
                    title: 'FULL TIME',
                    sub: 'Daily Top Transfers',
                    shareText: 'Playmaker Top Transfers 9/10'
                };
                window.__lbTestModal = modal;
                window.__lbTestOpts = opts;
                modal.show(opts);
            }"""
        )
        page.locator("#fa-modal-daily-lb.fa-modal-lb-card").wait_for(state="visible", timeout=10000)

        for _ in range(2):
            page.evaluate(
                """() => {
                    window.__lbTestModal.hide();
                    window.__lbTestModal.show(window.__lbTestOpts);
                }"""
            )
            page.locator("#fa-modal-daily-lb.fa-modal-lb-card").wait_for(
                state="visible", timeout=10000
            )
            self.assertEqual(page.locator("#fa-modal-daily-lb").count(), 1)
            self.assertEqual(page.locator(".fa-modal-lb-card").count(), 1)

        # Submit nickname on post-game opt-in card
        page.locator("#fa-modal-daily-lb .fa-lb-nick-input").fill("Striker9")
        page.locator('#fa-modal-daily-lb .fa-modal-lb-form button[type="submit"]').click()

        page.locator("#fa-modal-daily-lb.fa-modal-lb-card.is-synced").wait_for(
            state="visible", timeout=10000
        )
        self.assertIn(
            "Synced to Daily Leaderboard as Striker9",
            page.locator("#fa-modal-daily-lb").inner_text(),
        )
        stored_nick = page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
        self.assertEqual(stored_nick, "Striker9")

        post_reqs = [
            req
            for req in backend.requests
            if req.get("method") == "POST"
            and req.get("payload", {}).get("type") == "submit_daily_leaderboard_score"
        ]
        self.assertGreaterEqual(len(post_reqs), 1)
        self.assertEqual(post_reqs[0]["payload"].get("nickname"), "Striker9")

        # Reopen after opt-in and verify still exactly one synced card
        page.evaluate(
            """() => {
                window.__lbTestModal.hide();
                window.__lbTestModal.show(window.__lbTestOpts);
            }"""
        )
        page.locator("#fa-modal-daily-lb.fa-modal-lb-card.is-synced").wait_for(
            state="visible", timeout=10000
        )
        self.assertEqual(page.locator("#fa-modal-daily-lb").count(), 1)
        self.assertEqual(page.locator(".fa-modal-lb-card").count(), 1)

        guard.assert_no_errors(context="post-game modal opt-in and reopen idempotency")

    def test_http_500_submit_failure_post_game_card_and_full_modal(self) -> None:
        """HTTP 500 submit failures show localized errors, re-enable buttons, and do not save nickname."""
        # 1. Post-game card (EN and ES)
        post_game_cases = [
            (
                "/games/top_transfers.html",
                "Could not load global standings right now.",
            ),
            (
                "/es/games/top_transfers.html",
                "No se pudo cargar la clasificación global ahora mismo.",
            ),
        ]
        for route_path, expected_error in post_game_cases:
            with self.subTest(surface="post_game", route=route_path):
                backend = _MockDailyLeaderboardBackend()
                backend.fail_post_http_500 = True
                page, guard = self._open_leaderboard_page(
                    backend,
                    allowed_console_errors=[EXPECTED_HTTP_500_CONSOLE_RE],
                )
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                    timeout=15000,
                )
                page.evaluate(
                    """() => {
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            won: true,
                            score: 8,
                            maxScore: 10,
                            gameId: 'top_transfers',
                            title: 'FULL TIME',
                            sub: 'Daily Top Transfers',
                            shareText: 'Playmaker Top Transfers 8/10'
                        });
                    }"""
                )
                input_el = page.locator("#fa-modal-daily-lb .fa-lb-nick-input")
                submit_btn = page.locator(
                    '#fa-modal-daily-lb .fa-modal-lb-form button[type="submit"]'
                )
                input_el.wait_for(state="visible", timeout=10000)
                input_el.fill("TestStriker")
                submit_btn.click()

                feedback = page.locator("#fa-modal-daily-lb .fa-lb-nick-feedback.is-error")
                feedback.wait_for(state="visible", timeout=10000)
                self.assertIn(expected_error, feedback.inner_text())
                self.assertFalse(submit_btn.is_disabled())
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
                )
                guard.assert_no_errors(context=f"HTTP 500 post-game {route_path}")

        # 2. Full leaderboard modal (EN and ES)
        modal_cases = [
            ("/", "Could not load global standings right now."),
            ("/es/", "No se pudo cargar la clasificación global ahora mismo."),
        ]
        for route_path, expected_error in modal_cases:
            with self.subTest(surface="full_modal", route=route_path):
                backend = _MockDailyLeaderboardBackend()
                backend.fail_post_http_500 = True
                page, guard = self._open_leaderboard_page(
                    backend,
                    allowed_console_errors=[EXPECTED_HTTP_500_CONSOLE_RE],
                )
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=15000)

                page.locator('#fa-daily-leaderboard-section [data-lb-action="open-modal"]').click()
                page.locator("#fa-daily-leaderboard-modal").wait_for(state="visible", timeout=10000)

                nick_input = page.locator("#fa-lb-nickname-input")
                nick_submit = page.locator("#fa-lb-nickname-submit")
                nick_input.fill("TestStriker")
                nick_submit.click()

                feedback = page.locator("#fa-lb-nickname-feedback.is-error")
                feedback.wait_for(state="visible", timeout=10000)
                self.assertIn(expected_error, feedback.inner_text())
                self.assertFalse(nick_submit.is_disabled())
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')")
                )
                guard.assert_no_errors(context=f"HTTP 500 full modal {route_path}")


if __name__ == "__main__":
    unittest.main()
