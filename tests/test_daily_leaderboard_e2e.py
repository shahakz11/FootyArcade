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
import os
import time
import unittest
from pathlib import Path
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
for (const gid of ['top_transfers', 'passport_fc', 'played_with', 'more_or_less', 'club_connect', 'teammates', 'linem_up', 'top_scorers', 'transfer_destination', 'player_chain', 'anyone_but', 'this_and_that']) {{
  localStorage.setItem(`footy_v2_${{gid}}_htp_seen`, '1');
  localStorage.setItem(`footy_rules_seen_${{gid}}`, '1');
}}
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


def _make_all_time_entries() -> list[dict[str, Any]]:
    return [
        {
            "rank": 1,
            "nickname": "LegendXI",
            "gamesCompleted": 164,
            "totalPoints": 14820,
            "isMe": False,
        },
        {
            "rank": 2,
            "nickname": "WeeklyKing",
            "gamesCompleted": 142,
            "totalPoints": 12950,
            "isMe": False,
        },
    ]


class _MockLeaderboardBackend:
    """In-memory mock for Daily, Weekly & All-Time Leaderboard GAS endpoints."""

    def __init__(self) -> None:
        self.daily_entries: list[dict[str, Any]] = _make_daily_entries(include_me=True)
        self.weekly_entries: list[dict[str, Any]] = _make_weekly_entries()
        self.all_time_entries: list[dict[str, Any]] = _make_all_time_entries()
        self.me_daily: dict[str, Any] | None = {
            "rank": 18,
            "nickname": "GoalPoacher",
            "gamesCompleted": 8,
            "totalPoints": 670,
        }
        self.me_weekly: dict[str, Any] | None = None
        self.me_all_time: dict[str, Any] | None = None
        self.get_failures_remaining: int = 0
        self.get_failure_http_status: int = 200
        self.post_status: int = 200
        self.include_submit_snapshot: bool = True
        self.include_league_snapshot: bool = True
        self.override_league_snapshot_period: str | None = None
        self.requests: list[dict[str, Any]] = []
        self.leagues: dict[str, dict[str, Any]] = {}
        self.next_created_code: str = "F9M4X2"
        self.get_delay_ms: int = 0
        self.hold_gets: bool = False
        self.held_gets: list[tuple[Route, dict[str, Any], int]] = []
        self.abort_next_get: bool = False

    def add_league(
        self,
        code: str,
        name: str,
        *,
        member_count: int = 3,
        daily_entries: list[dict[str, Any]] | None = None,
        weekly_entries: list[dict[str, Any]] | None = None,
        me_daily: dict[str, Any] | None = None,
        me_weekly: dict[str, Any] | None = None,
        head_to_head: list[dict[str, Any]] | None = None,
    ) -> None:
        norm = code.strip().upper()
        self.leagues[norm] = {
            "code": norm,
            "name": name,
            "memberCount": member_count,
            "daily_entries": (
                list(daily_entries)
                if daily_entries is not None
                else [
                    {
                        "rank": 1,
                        "nickname": "CaptainClub",
                        "gamesCompleted": 10,
                        "totalPoints": 920,
                        "isMe": False,
                    },
                    {
                        "rank": 2,
                        "nickname": "MidfieldAce",
                        "gamesCompleted": 9,
                        "totalPoints": 840,
                        "isMe": False,
                    },
                ]
            ),
            "weekly_entries": (
                list(weekly_entries)
                if weekly_entries is not None
                else [
                    {
                        "rank": 1,
                        "nickname": "CaptainClub",
                        "gamesCompleted": 42,
                        "totalPoints": 3910,
                        "isMe": False,
                    },
                ]
            ),
            "me_daily": me_daily,
            "me_weekly": me_weekly,
            "head_to_head": list(head_to_head) if head_to_head is not None else [],
        }

    def _build_league_snapshot(self, league: dict[str, Any], period: str) -> dict[str, Any]:
        is_weekly = period == "weekly"
        entries = league["weekly_entries"] if is_weekly else league["daily_entries"]
        me_row = league["me_weekly"] if is_weekly else league["me_daily"]
        snapshot: dict[str, Any] = {
            "status": "success",
            "period": "weekly" if is_weekly else "daily",
            "maxGames": 84 if is_weekly else 12,
            "totalPlayers": len(entries),
            "league": {
                "code": league["code"],
                "name": league["name"],
                "memberCount": league["memberCount"],
            },
            "entries": entries,
            "me": me_row,
        }
        if is_weekly:
            snapshot["headToHead"] = list(league.get("head_to_head") or [])
        return snapshot

    def flush_held_gets(self) -> int:
        flushed = 0
        while self.held_gets:
            route, body, status = self.held_gets.pop(0)
            self._fulfill_json(route, body, status=status)
            flushed += 1
        return flushed

    def _deliver_get(self, route: Route, body: dict[str, Any], *, status: int = 200) -> None:
        if self.hold_gets:
            self.held_gets.append((route, body, status))
            return
        if self.get_delay_ms > 0:
            time.sleep(self.get_delay_ms / 1000.0)
        self._fulfill_json(route, body, status=status)

    def handle_route(self, route: Route) -> None:
        request = route.request
        method = request.method.upper()
        parsed = urlparse(request.url)
        query = parse_qs(parsed.query)

        if method == "GET":
            action = (query.get("action") or [""])[0]
            period = (query.get("period") or ["daily"])[0]
            league_code = (query.get("leagueCode") or [""])[0].strip().upper()
            self.requests.append(
                {
                    "method": "GET",
                    "action": action,
                    "period": period,
                    "leagueCode": league_code,
                }
            )

            if action == "get_daily_leaderboard":
                if self.abort_next_get:
                    self.abort_next_get = False
                    route.abort("failed")
                    return

                if self.get_failures_remaining > 0:
                    self.get_failures_remaining -= 1
                    self._deliver_get(
                        route,
                        {"status": "error", "message": "Service temporarily unavailable"},
                        status=self.get_failure_http_status,
                    )
                    return

                if league_code:
                    league = self.leagues.get(league_code)
                    if not league:
                        self._deliver_get(
                            route,
                            {
                                "status": "error",
                                "code": "league_not_found",
                                "message": "League not found",
                            },
                            status=200,
                        )
                        return

                    self._deliver_get(route, self._build_league_snapshot(league, period))
                    return

                if period == "weekly":
                    self._deliver_get(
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

                if period == "all_time":
                    self._deliver_get(
                        route,
                        {
                            "status": "success",
                            "period": "all_time",
                            "maxGames": None,
                            "maxPoints": None,
                            "totalPlayers": len(self.all_time_entries),
                            "entries": self.all_time_entries,
                            "me": self.me_all_time,
                        },
                    )
                    return

                self._deliver_get(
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
            req_type = payload.get("type")

            if req_type == "submit_daily_leaderboard_score":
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

            if req_type == "create_private_league":
                if self.post_status >= 400:
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Internal Server Error"},
                        status=self.post_status,
                    )
                    return

                code = self.next_created_code.strip().upper()
                league_name = str(payload.get("leagueName") or "Friends League")
                nickname = str(payload.get("nickname") or "Player")
                piggybacked = payload.get("entries") or []
                if piggybacked:
                    games_completed = len(piggybacked)
                    total_pts = sum(
                        int(
                            e.get("normalizedPoints")
                            if e.get("normalizedPoints") is not None
                            else int(e.get("score", 0)) * 10
                        )
                        for e in piggybacked
                    )
                else:
                    games_completed = 6
                    total_pts = 540
                me_row = {
                    "rank": 1,
                    "nickname": nickname,
                    "gamesCompleted": games_completed,
                    "totalPoints": total_pts,
                    "isMe": True,
                }
                self.add_league(
                    code,
                    league_name,
                    member_count=1,
                    daily_entries=[me_row],
                    weekly_entries=[
                        {
                            "rank": 1,
                            "nickname": nickname,
                            "gamesCompleted": max(games_completed, 20),
                            "totalPoints": max(total_pts, 1820),
                            "isMe": True,
                        }
                    ],
                    me_daily={k: v for k, v in me_row.items() if k != "isMe"},
                    me_weekly={
                        "rank": 1,
                        "nickname": nickname,
                        "gamesCompleted": max(games_completed, 20),
                        "totalPoints": max(total_pts, 1820),
                    },
                )
                response_body = {
                    "status": "success",
                    "nickname": nickname,
                    "upserted": len(piggybacked),
                    "league": {
                        "code": code,
                        "name": league_name,
                        "memberCount": 1,
                    },
                }
                snap_period = payload.get("includeSnapshotPeriod")
                if (
                    self.include_league_snapshot
                    and not self.abort_next_get
                    and snap_period in ("daily", "weekly")
                ):
                    effective_period = self.override_league_snapshot_period or snap_period
                    response_body["snapshot"] = self._build_league_snapshot(
                        self.leagues[code], effective_period
                    )
                self._fulfill_json(route, response_body)
                return

            if req_type == "join_private_league":
                if self.post_status >= 400:
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Internal Server Error"},
                        status=self.post_status,
                    )
                    return

                code = str(payload.get("leagueCode") or "").strip().upper()
                nickname = str(payload.get("nickname") or "Player")
                piggybacked = payload.get("entries") or []
                league = self.leagues.get(code)
                if not league:
                    self._fulfill_json(
                        route,
                        {
                            "status": "error",
                            "code": "league_not_found",
                            "message": "League not found",
                        },
                    )
                    return

                if piggybacked:
                    games_completed = len(piggybacked)
                    total_pts = sum(
                        int(
                            e.get("normalizedPoints")
                            if e.get("normalizedPoints") is not None
                            else int(e.get("score", 0)) * 10
                        )
                        for e in piggybacked
                    )
                else:
                    games_completed = 5
                    total_pts = 450

                if not any(r.get("isMe") for r in league["daily_entries"]):
                    league["memberCount"] += 1
                    next_rank = len(league["daily_entries"]) + 1
                    league["daily_entries"].append(
                        {
                            "rank": next_rank,
                            "nickname": nickname,
                            "gamesCompleted": games_completed,
                            "totalPoints": total_pts,
                            "isMe": True,
                        }
                    )
                    league["me_daily"] = {
                        "rank": next_rank,
                        "nickname": nickname,
                        "gamesCompleted": games_completed,
                        "totalPoints": total_pts,
                    }
                if not any(r.get("isMe") for r in league["weekly_entries"]):
                    next_w_rank = len(league["weekly_entries"]) + 1
                    league["weekly_entries"].append(
                        {
                            "rank": next_w_rank,
                            "nickname": nickname,
                            "gamesCompleted": games_completed,
                            "totalPoints": total_pts,
                            "isMe": True,
                        }
                    )
                    league["me_weekly"] = {
                        "rank": next_w_rank,
                        "nickname": nickname,
                        "gamesCompleted": games_completed,
                        "totalPoints": total_pts,
                    }
                response_body = {
                    "status": "success",
                    "nickname": nickname,
                    "upserted": len(piggybacked),
                    "league": {
                        "code": league["code"],
                        "name": league["name"],
                        "memberCount": league["memberCount"],
                    },
                }
                snap_period = payload.get("includeSnapshotPeriod")
                if (
                    self.include_league_snapshot
                    and not self.abort_next_get
                    and snap_period in ("daily", "weekly")
                ):
                    effective_period = self.override_league_snapshot_period or snap_period
                    response_body["snapshot"] = self._build_league_snapshot(
                        league, effective_period
                    )
                self._fulfill_json(route, response_body)
                return

            if req_type == "leave_private_league":
                if self.post_status >= 400:
                    self._fulfill_json(
                        route,
                        {"status": "error", "message": "Internal Server Error"},
                        status=self.post_status,
                    )
                    return

                code = str(payload.get("leagueCode") or "").strip().upper()
                league = self.leagues.get(code)
                if league:
                    league["daily_entries"] = [
                        r for r in league["daily_entries"] if not r.get("isMe")
                    ]
                    league["weekly_entries"] = [
                        r for r in league["weekly_entries"] if not r.get("isMe")
                    ]
                    league["me_daily"] = None
                    league["me_weekly"] = None
                    league["memberCount"] = max(0, league["memberCount"] - 1)
                self._fulfill_json(route, {"status": "success", "leagueCode": code})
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
    def _show_result_modal(
        page: Page, *, score: int = 8, max_score: int = 10, is_restore: bool = False
    ) -> None:
        page.evaluate(
            """({ score, maxScore, isRestore }) => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const modal = new window.FootyUI.FootyModal({});
                return modal.show({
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
                    isRestore,
                });
            }""",
            {"score": score, "maxScore": max_score, "isRestore": is_restore},
        )
        page.locator("#result-modal").wait_for(state="visible", timeout=5000)
        secondary_drawer = page.locator("#fa-modal-secondary-drawer")
        if secondary_drawer.count() > 0 and not secondary_drawer.evaluate("el => el.open"):
            page.locator("#fa-modal-secondary-summary").click()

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
                "error_text": "Could not save your score right now. Check your connection and try again.",
            },
            {
                "lang": "es",
                "game_route": "/es/games/top_transfers.html",
                "lobby_route": "/es/",
                "error_text": "No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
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

    def test_modal_inline_leaderboard_skips_chunk_on_non_opted_in_and_restore(self) -> None:
        """Non-opted-in and restored modal opens render inline with zero leaderboard-*.js requests."""
        # 1. Non-opted-in player: inline form renders immediately with zero leaderboard chunk fetch
        backend = _MockLeaderboardBackend()
        page, guard = self._open_page_with_backend(backend)
        lb_chunk_urls: list[str] = []
        page.on(
            "request",
            lambda req: (
                lb_chunk_urls.append(req.url) if "/games/chunks/leaderboard-" in req.url else None
            ),
        )

        page.goto(self.url_for("/games/passport_fc.html"), wait_until="domcontentloaded")
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)", timeout=10000
        )

        self._show_result_modal(page, score=5, max_score=6, is_restore=False)
        card = page.locator("#fa-modal-daily-lb")
        card.wait_for(state="visible", timeout=5000)
        self.assertTrue(card.locator(".fa-modal-lb-form").is_visible())
        page.wait_for_timeout(200)
        self.assertEqual(
            lb_chunk_urls,
            [],
            f"Expected zero leaderboard-*.js requests on non-opted-in modal open; got {lb_chunk_urls}",
        )

        # Invalid (< 2 chars) nickname validates inline and still loads zero leaderboard chunks
        card.locator(".fa-lb-nick-input").fill("A")
        card.locator('button[type="submit"]').click()
        card.locator(".fa-lb-nick-feedback.is-error").wait_for(state="visible", timeout=3000)
        self.assertEqual(
            lb_chunk_urls,
            [],
            f"Expected zero leaderboard-*.js requests on invalid nickname submit; got {lb_chunk_urls}",
        )

        # Valid nickname submit loads leaderboard-*.js on demand, persists nickname, and transitions to .is-synced
        card.locator(".fa-lb-nick-input").fill("PitchGeneral")
        card.locator('button[type="submit"]').click()
        page.locator("#fa-modal-daily-lb.is-synced").wait_for(state="visible", timeout=5000)
        self.assertGreaterEqual(len(lb_chunk_urls), 1)
        self.assertEqual(
            page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')"),
            "PitchGeneral",
        )
        post_reqs = [r for r in backend.requests if r["method"] == "POST"]
        self.assertEqual(len(post_reqs), 1)
        self.assert_no_page_errors(guard, context="inline modal non-opted-in flow")

        # 2. Opted-in player with isRestore=true: renders .is-synced inline with zero leaderboard chunk requests
        restore_backend = _MockLeaderboardBackend()
        restore_page, restore_guard = self._open_page_with_backend(
            restore_backend,
            extra_init_script="localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');",
        )
        restore_lb_chunks: list[str] = []
        restore_page.on(
            "request",
            lambda req: (
                restore_lb_chunks.append(req.url)
                if "/games/chunks/leaderboard-" in req.url
                else None
            ),
        )

        restore_page.goto(self.url_for("/games/passport_fc.html"), wait_until="domcontentloaded")
        restore_page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)", timeout=10000
        )
        self._show_result_modal(restore_page, score=5, max_score=6, is_restore=True)
        restore_card = restore_page.locator("#fa-modal-daily-lb.is-synced")
        restore_card.wait_for(state="visible", timeout=5000)
        self.assertIn("Synced to Daily Leaderboard as PitchGeneral", restore_card.inner_text())
        restore_page.wait_for_timeout(300)
        self.assertEqual(
            restore_lb_chunks,
            [],
            f"Expected zero leaderboard-*.js requests on isRestore=true modal open; got {restore_lb_chunks}",
        )
        self.assertEqual(
            [r for r in restore_backend.requests if r["method"] == "POST"],
            [],
            "Expected zero duplicate sync POST requests on isRestore=true modal open",
        )
        self.assert_no_page_errors(restore_guard, context="inline modal restore flow")

        # 3. Opted-in player with isRestore=false: renders honest syncing/synced card immediately and transitions to .is-synced after background POST completes
        fresh_backend = _MockLeaderboardBackend()
        fresh_page, fresh_guard = self._open_page_with_backend(
            fresh_backend,
            extra_init_script="localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');",
        )
        fresh_page.goto(self.url_for("/games/passport_fc.html"), wait_until="domcontentloaded")
        fresh_page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal && window.FootyUI.FootyStorage)",
            timeout=10000,
        )

        initial_metrics = fresh_page.evaluate(
            """async () => {
                const today = window.FootyUI.todayStr();
                const puzzleNum = window.FootyUI.getGamePuzzleNum('passport_fc') || 100;
                new window.FootyUI.FootyStorage('passport_fc').recordResult(
                    puzzleNum,
                    true,
                    5,
                    6,
                    false,
                    'win',
                    { puzzleDate: today }
                );
                const modal = new window.FootyUI.FootyModal({});
                await modal.show({
                    gameId: 'passport_fc',
                    puzzleNum,
                    won: true,
                    outcome: 'win',
                    score: 5,
                    maxScore: 6,
                    lives: 3,
                    initialLives: 5,
                    solveTimeSec: 42,
                    streak: 1,
                    skipConfetti: true,
                    isRestore: false,
                });
                const el = document.getElementById('fa-modal-daily-lb');
                return {
                    isSyncedOrSyncing: Boolean(
                        el && (el.classList.contains('is-synced') || el.classList.contains('is-pending'))
                    ),
                    height: el ? el.offsetHeight : 0,
                };
            }"""
        )
        self.assertTrue(initial_metrics["isSyncedOrSyncing"])
        self.assertGreater(initial_metrics["height"], 0)

        # Wait for background sync POST to complete and transition to .is-synced
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            if any(r["method"] == "POST" for r in fresh_backend.requests):
                break
            fresh_page.wait_for_timeout(50)
        self.assertEqual(len([r for r in fresh_backend.requests if r["method"] == "POST"]), 1)

        fresh_page.wait_for_function(
            "() => Boolean(document.getElementById('fa-modal-daily-lb')?.classList.contains('is-synced'))",
            timeout=5000,
        )
        self.assert_no_page_errors(fresh_guard, context="inline modal fresh opted-in sync")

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

    @staticmethod
    def _relative_luminance(rgb: tuple[int, int, int]) -> float:
        def _chan(c: int) -> float:
            s = c / 255.0
            return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

        r, g, b = rgb
        return 0.2126 * _chan(r) + 0.7152 * _chan(g) + 0.0722 * _chan(b)

    @classmethod
    def _contrast_ratio(cls, fg: tuple[int, int, int], bg: tuple[int, int, int]) -> float:
        l1 = cls._relative_luminance(fg)
        l2 = cls._relative_luminance(bg)
        hi, lo = max(l1, l2), min(l1, l2)
        return (hi + 0.05) / (lo + 0.05)

    def test_modal_accessibility_contrast_scroll_region_and_table_semantics(self) -> None:
        """Modal scroll region, Jump to Me light contrast, table scope, Escape close, and optional axe audit."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (
                Path(__file__).resolve().parent.parent / "node_modules" / "axe-core" / "axe.min.js"
            )
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        matrix = [
            ("/", "en", "Leaderboard standings", "light", {"width": 1280, "height": 800}),
            ("/", "en", "Leaderboard standings", "light", {"width": 390, "height": 844}),
            ("/", "en", "Leaderboard standings", "dark", {"width": 1280, "height": 800}),
            ("/", "en", "Leaderboard standings", "dark", {"width": 390, "height": 844}),
            ("/es/", "es", "Tabla de clasificación", "light", {"width": 1280, "height": 800}),
            ("/es/", "es", "Tabla de clasificación", "dark", {"width": 1280, "height": 800}),
        ]

        for route, lang, expected_region_aria, theme, viewport in matrix:
            with self.subTest(route=route, lang=lang, theme=theme, viewport=viewport):
                backend = _MockLeaderboardBackend()
                page, guard = self._open_page_with_backend(
                    backend,
                    viewport=viewport,
                    extra_init_script=f"localStorage.setItem('footy_theme', {theme!r});",
                )
                page.goto(self.url_for(route), wait_until="domcontentloaded")
                page.evaluate(
                    "(t) => document.documentElement.setAttribute('data-theme', t)", theme
                )
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                if axe_src:
                    page.add_script_tag(content=axe_src)
                    section_violations = page.evaluate(
                        """async () => {
                            const res = await axe.run('#fa-daily-leaderboard-section', {
                                runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        section_violations,
                        [],
                        f"axe-core label-content-name-mismatch violations on #fa-daily-leaderboard-section ({lang} {theme} {viewport}): {section_violations}",
                    )

                page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)
                page.locator("#fa-lb-jump-me-btn").wait_for(state="visible", timeout=5000)

                # 1. Scrollable region attributes & keyboard scrolling
                body_info = page.evaluate(
                    """() => {
                        const el = document.getElementById('fa-lb-modal-body');
                        return {
                            hasClass: el?.classList.contains('fa-scroll-region') || false,
                            tabIndex: el?.getAttribute('tabindex'),
                            role: el?.getAttribute('role'),
                            ariaLabel: el?.getAttribute('aria-label'),
                            scrollHeight: el?.scrollHeight || 0,
                            clientHeight: el?.clientHeight || 0,
                        };
                    }"""
                )
                self.assertTrue(body_info["hasClass"])
                self.assertEqual(body_info["tabIndex"], "0")
                self.assertEqual(body_info["role"], "region")
                self.assertEqual(body_info["ariaLabel"], expected_region_aria)
                self.assertGreater(body_info["scrollHeight"], body_info["clientHeight"])

                page.locator("#fa-lb-modal-body").focus()
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-modal-body"
                )
                page.keyboard.press("PageDown")
                page.wait_for_function(
                    "() => document.getElementById('fa-lb-modal-body').scrollTop > 0",
                    timeout=3000,
                )

                # 2. Modal table aria-labelledby & th[scope="col"]
                table_info = page.evaluate(
                    """() => {
                        const table = document.querySelector('#fa-lb-modal-body table');
                        const ths = Array.from(table?.querySelectorAll('thead th') || []);
                        return {
                            labelledBy: table?.getAttribute('aria-labelledby'),
                            thCount: ths.length,
                            scopes: ths.map((th) => th.getAttribute('scope')),
                        };
                    }"""
                )
                self.assertEqual(table_info["labelledBy"], "fa-lb-modal-heading")
                self.assertEqual(table_info["thCount"], 4)
                self.assertEqual(table_info["scopes"], ["col", "col", "col", "col"])

                # 3. Editorial Light Jump to Me contrast >= 4.5:1
                if theme == "light":
                    colors = page.evaluate(
                        """() => {
                            const btn = document.getElementById('fa-lb-jump-me-btn');
                            const panel = document.querySelector('.fa-lb-modal-panel');
                            const parse = (str) => (str.match(/[\\d.]+/g) || []).map(Number);
                            return {
                                fg: parse(getComputedStyle(btn).color),
                                bg: parse(getComputedStyle(btn).backgroundColor),
                                panelBg: parse(getComputedStyle(panel).backgroundColor),
                            };
                        }"""
                    )
                    fg = (int(colors["fg"][0]), int(colors["fg"][1]), int(colors["fg"][2]))
                    bg_r, bg_g, bg_b = colors["bg"][0], colors["bg"][1], colors["bg"][2]
                    alpha = colors["bg"][3] if len(colors["bg"]) > 3 else 1.0
                    p_r, p_g, p_b = colors["panelBg"][0], colors["panelBg"][1], colors["panelBg"][2]
                    eff_bg = (
                        round(bg_r * alpha + p_r * (1 - alpha)),
                        round(bg_g * alpha + p_g * (1 - alpha)),
                        round(bg_b * alpha + p_b * (1 - alpha)),
                    )
                    ratio = self._contrast_ratio(fg, eff_bg)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"Expected Jump to Me light contrast >= 4.5, got {ratio:.2f} (fg={fg}, bg={eff_bg})",
                    )

                # 4. Live axe-core audit when axe-core bundle is available
                if axe_src:
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run('#fa-daily-leaderboard-modal', {
                                runOnly: {
                                    type: 'rule',
                                    values: [
                                        'scrollable-region-focusable',
                                        'color-contrast',
                                        'label-content-name-mismatch',
                                    ]
                                }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        violations,
                        [],
                        f"axe-core violations in {lang} {theme} {viewport}: {violations}",
                    )

                # 5. FootyDialog Escape dismissal preserved
                page.keyboard.press("Escape")
                modal.wait_for(state="hidden", timeout=5000)

                self.assert_no_page_errors(guard, context=f"modal a11y {lang} {theme} {viewport}")

    def test_mobile_homepage_scroll_regions_keyboard_and_axe(self) -> None:
        """Mobile (375x812) homepage scroll regions accept focus, scroll via ArrowRight, and pass axe scrollable-region-focusable."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (
                Path(__file__).resolve().parent.parent / "node_modules" / "axe-core" / "axe.min.js"
            )
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        viewport = {"width": 375, "height": 812}
        routes = [("/", "en"), ("/es/", "es"), ("/pt/", "pt")]
        themes = [
            ("light", None, "light"),
            ("dark", None, "dark"),
            ("dark", "high", "dark-high-contrast"),
        ]

        for route, lang in routes:
            for theme, contrast, theme_label in themes:
                with self.subTest(route=route, lang=lang, theme=theme_label):
                    backend = _MockLeaderboardBackend()
                    contrast_init = (
                        "localStorage.setItem('footy_contrast', 'high');"
                        if contrast == "high"
                        else "localStorage.removeItem('footy_contrast');"
                    )
                    page, guard = self._open_page_with_backend(
                        backend,
                        viewport=viewport,
                        extra_init_script=(
                            f"localStorage.setItem('footy_theme', {theme!r});{contrast_init}"
                        ),
                    )
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    page.evaluate(
                        """([t, c]) => {
                            document.documentElement.setAttribute('data-theme', t);
                            if (c) {
                                document.documentElement.setAttribute('data-contrast', c);
                                document.documentElement.classList.add('high-contrast');
                            } else {
                                document.documentElement.removeAttribute('data-contrast');
                                document.documentElement.classList.remove('high-contrast');
                            }
                        }""",
                        [theme, contrast],
                    )

                    # 1. All-Time leaderboard preview table wrapper
                    page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                    page.locator("#fa-lb-preview-table-wrap").wait_for(
                        state="visible", timeout=10000
                    )
                    page.locator("#fa-lb-tab-all-time").click()
                    page.wait_for_function(
                        """() => {
                            const tab = document.getElementById('fa-lb-tab-all-time');
                            const wrap = document.getElementById('fa-lb-preview-table-wrap');
                            return tab?.getAttribute('aria-selected') === 'true'
                                && wrap && !wrap.classList.contains('hidden')
                                && wrap.querySelectorAll('tbody tr').length > 0;
                        }""",
                        timeout=10000,
                    )

                    lb_info = page.evaluate(
                        """() => {
                            const el = document.getElementById('fa-lb-preview-table-wrap');
                            return {
                                hasClass: el?.classList.contains('fa-scroll-region') || false,
                                tabIndex: el?.getAttribute('tabindex'),
                                role: el?.getAttribute('role'),
                                labelledBy: el?.getAttribute('aria-labelledby'),
                                scrollWidth: el?.scrollWidth || 0,
                                clientWidth: el?.clientWidth || 0,
                            };
                        }"""
                    )
                    self.assertTrue(lb_info["hasClass"])
                    self.assertEqual(lb_info["tabIndex"], "0")
                    self.assertEqual(lb_info["role"], "region")
                    self.assertEqual(lb_info["labelledBy"], "fa-lb-title")
                    self.assertGreater(lb_info["scrollWidth"], lb_info["clientWidth"])

                    page.locator("#fa-lb-preview-table-wrap").focus()
                    self.assertEqual(
                        page.evaluate("() => document.activeElement?.id"),
                        "fa-lb-preview-table-wrap",
                    )
                    page.keyboard.press("ArrowRight")
                    page.wait_for_function(
                        "() => document.getElementById('fa-lb-preview-table-wrap').scrollLeft > 0",
                        timeout=3000,
                    )

                    # 2. Homepage game modes overview table wrapper
                    overview_section = page.locator("#game-modes-overview-heading").locator(
                        "xpath=ancestor::section[1]"
                    )
                    overview_section.scroll_into_view_if_needed()
                    overview_wrap = overview_section.locator("div.overflow-x-auto")

                    ov_info = overview_wrap.evaluate(
                        """(el) => ({
                            hasClass: el.classList.contains('fa-scroll-region'),
                            tabIndex: el.getAttribute('tabindex'),
                            role: el.getAttribute('role'),
                            labelledBy: el.getAttribute('aria-labelledby'),
                            scrollWidth: el.scrollWidth,
                            clientWidth: el.clientWidth,
                        })"""
                    )
                    self.assertTrue(ov_info["hasClass"])
                    self.assertEqual(ov_info["tabIndex"], "0")
                    self.assertEqual(ov_info["role"], "region")
                    self.assertEqual(ov_info["labelledBy"], "game-modes-overview-heading")
                    self.assertGreater(ov_info["scrollWidth"], ov_info["clientWidth"])

                    overview_wrap.focus()
                    self.assertTrue(overview_wrap.evaluate("(el) => document.activeElement === el"))
                    page.keyboard.press("ArrowRight")
                    page.wait_for_function(
                        """() => {
                            const h = document.getElementById('game-modes-overview-heading');
                            const wrap = h?.closest('section')?.querySelector('div.overflow-x-auto');
                            return Boolean(wrap && wrap.scrollLeft > 0);
                        }""",
                        timeout=3000,
                    )

                    # 3. axe-core scrollable-region-focusable audit on both regions
                    if axe_src:
                        page.add_script_tag(content=axe_src)
                        violations = page.evaluate(
                            """async () => {
                                const h = document.getElementById('game-modes-overview-heading');
                                const ovSection = h?.closest('section');
                                const lbRes = await axe.run('#fa-lb-preview-table-wrap', {
                                    runOnly: { type: 'rule', values: ['scrollable-region-focusable'] }
                                });
                                const ovRes = await axe.run(ovSection, {
                                    runOnly: { type: 'rule', values: ['scrollable-region-focusable'] }
                                });
                                return [...lbRes.violations, ...ovRes.violations];
                            }"""
                        )
                        self.assertEqual(
                            violations,
                            [],
                            f"axe-core scrollable-region-focusable violations ({lang} {theme_label}): {violations}",
                        )

                    self.assert_no_page_errors(
                        guard, context=f"mobile scroll regions {lang} {theme_label}"
                    )

    def test_keyboard_tablist_navigation_en_and_es(self) -> None:
        """ArrowRight, ArrowLeft, Home, and End switch tabs, roving tabindex, and tabpanel aria-labelledby."""
        cases = [
            {
                "route": "/",
                "tablist_label": "Leaderboard timeframe",
                "region_label": "Leaderboard standings",
            },
            {
                "route": "/es/",
                "tablist_label": "Periodo de clasificación",
                "region_label": "Tabla de clasificación",
            },
        ]

        for case in cases:
            with self.subTest(route=case["route"]):
                backend = _MockLeaderboardBackend()
                page, guard = self._open_page_with_backend(backend)
                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # Lobby keyboard navigation
                page.locator("#fa-lb-tab-daily").focus()
                page.keyboard.press("ArrowRight")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-weekly"
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-weekly").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(page.locator("#fa-lb-tab-weekly").get_attribute("tabindex"), "0")
                self.assertEqual(page.locator("#fa-lb-tab-daily").get_attribute("tabindex"), "-1")
                self.assertEqual(
                    page.locator("#fa-lb-preview-panel").get_attribute("aria-labelledby"),
                    "fa-lb-tab-weekly",
                )

                page.keyboard.press("ArrowRight")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-all-time"
                )
                self.assertEqual(
                    page.locator("#fa-lb-tab-all-time").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(page.locator("#fa-lb-tab-all-time").get_attribute("tabindex"), "0")
                self.assertEqual(page.locator("#fa-lb-tab-weekly").get_attribute("tabindex"), "-1")
                self.assertEqual(
                    page.locator("#fa-lb-preview-panel").get_attribute("aria-labelledby"),
                    "fa-lb-tab-all-time",
                )

                page.keyboard.press("Home")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-daily"
                )
                self.assertEqual(
                    page.locator("#fa-lb-preview-panel").get_attribute("aria-labelledby"),
                    "fa-lb-tab-daily",
                )

                page.keyboard.press("End")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-all-time"
                )
                self.assertEqual(
                    page.locator("#fa-lb-preview-panel").get_attribute("aria-labelledby"),
                    "fa-lb-tab-all-time",
                )

                page.keyboard.press("ArrowLeft")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-weekly"
                )

                page.keyboard.press("ArrowLeft")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-tab-daily"
                )

                # Modal keyboard navigation + localized aria-labels
                page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)

                self.assertEqual(
                    modal.locator('[role="tablist"]').get_attribute("aria-label"),
                    case["tablist_label"],
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-body").get_attribute("aria-label"),
                    case["region_label"],
                )

                page.locator("#fa-lb-modal-tab-daily").focus()
                page.keyboard.press("ArrowRight")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-modal-tab-weekly"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-weekly").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-weekly").get_attribute("tabindex"), "0"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-daily").get_attribute("tabindex"), "-1"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tabpanel").get_attribute("aria-labelledby"),
                    "fa-lb-modal-tab-weekly",
                )

                page.keyboard.press("End")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-modal-tab-all-time"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-all-time").get_attribute("aria-selected"), "true"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-all-time").get_attribute("tabindex"), "0"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tab-weekly").get_attribute("tabindex"), "-1"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tabpanel").get_attribute("aria-labelledby"),
                    "fa-lb-modal-tab-all-time",
                )

                page.keyboard.press("Home")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-lb-modal-tab-daily"
                )
                self.assertEqual(
                    page.locator("#fa-lb-modal-tabpanel").get_attribute("aria-labelledby"),
                    "fa-lb-modal-tab-daily",
                )

                self.assert_no_page_errors(guard, context=f"tablist keyboard {case['route']}")

    def test_invalid_nickname_aria_attributes_modal_and_post_game(self) -> None:
        """1-character nickname sets aria-invalid & aria-describedby in modal and post-game card and clears on edit."""
        # 1. Full modal nickname validation
        backend = _MockLeaderboardBackend()
        page, guard = self._open_page_with_backend(backend)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        page.locator('#fa-lb-personal-bar [data-lb-action="edit-nickname"]').click()
        modal = page.locator("#fa-daily-leaderboard-modal")
        modal.wait_for(state="visible", timeout=5000)

        nick_input = page.locator("#fa-lb-nickname-input")
        nick_input.fill("a")
        page.locator("#fa-lb-nickname-submit").click()

        fb = page.locator("#fa-lb-nickname-feedback")
        fb.wait_for(state="visible", timeout=5000)
        self.assertEqual(nick_input.get_attribute("aria-invalid"), "true")
        self.assertEqual(nick_input.get_attribute("aria-describedby"), "fa-lb-nickname-feedback")
        self.assertEqual(page.evaluate("() => document.activeElement?.id"), "fa-lb-nickname-input")

        # Editing clears invalid state
        nick_input.fill("ValidNick")
        self.assertIsNone(nick_input.get_attribute("aria-invalid"))
        self.assertIsNone(nick_input.get_attribute("aria-describedby"))

        # Reopening after an invalid submit also clears invalid state
        nick_input.fill("a")
        page.locator("#fa-lb-nickname-submit").click()
        self.assertEqual(nick_input.get_attribute("aria-invalid"), "true")
        page.locator("#fa-lb-modal-close").click()
        modal.wait_for(state="hidden", timeout=5000)
        page.locator('#fa-lb-personal-bar [data-lb-action="edit-nickname"]').click()
        modal.wait_for(state="visible", timeout=5000)
        self.assertIsNone(nick_input.get_attribute("aria-invalid"))
        self.assertIsNone(nick_input.get_attribute("aria-describedby"))
        self.assert_no_page_errors(guard, context="modal nickname aria-invalid")

        # 2. Post-game card nickname validation
        backend2 = _MockLeaderboardBackend()
        page2, guard2 = self._open_page_with_backend(backend2)
        page2.goto(self.url_for("/games/top_transfers.html"), wait_until="domcontentloaded")
        page2.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)", timeout=10000
        )
        self._show_result_modal(page2, score=8, max_score=10)

        card = page2.locator("#fa-modal-daily-lb")
        pg_input = card.locator(".fa-lb-nick-input")
        pg_input.fill("x")
        card.locator('button[type="submit"]').click()

        pg_fb = card.locator(".fa-lb-nick-feedback")
        pg_fb.wait_for(state="visible", timeout=5000)
        fb_id = pg_fb.get_attribute("id")
        self.assertTrue(fb_id)
        self.assertEqual(pg_input.get_attribute("aria-invalid"), "true")
        self.assertEqual(pg_input.get_attribute("aria-describedby"), fb_id)

        pg_input.fill("PitchPro")
        self.assertIsNone(pg_input.get_attribute("aria-invalid"))
        self.assertIsNone(pg_input.get_attribute("aria-describedby"))
        self.assert_no_page_errors(guard2, context="post-game nickname aria-invalid")

    def test_private_league_sharing_invites_clipboard_error_and_png_en_and_es(self) -> None:
        """Private league lobby card, modal invite bar, footer share, clipboard failure, Global revert, and PNG work in EN & ES."""
        cases = [
            {
                "route": "/",
                "expected_url_prefix": "/?league=K7P9M2",
                "copy_error": "Could not copy right now",
                "copied_code": "Invite code copied!",
                "share_invite_label": "Share Invite",
                "png_eyebrow": "PRIVATE LEAGUE · DAILY",
            },
            {
                "route": "/es/",
                "expected_url_prefix": "/es/?league=K7P9M2",
                "copy_error": "No se pudo copiar ahora mismo",
                "copied_code": "¡Código copiado!",
                "share_invite_label": "Compartir Invitación",
                "png_eyebrow": "LIGA PRIVADA · DIARIA",
            },
        ]

        for case in cases:
            with self.subTest(route=case["route"]):
                backend = _MockLeaderboardBackend()
                private_entries = [
                    {
                        "rank": 1,
                        "nickname": "Alice",
                        "gamesCompleted": 4,
                        "totalPoints": 360,
                        "isMe": True,
                    },
                    {
                        "rank": 2,
                        "nickname": "Mateo",
                        "gamesCompleted": 3,
                        "totalPoints": 290,
                        "isMe": False,
                    },
                    {
                        "rank": 3,
                        "nickname": "Priya",
                        "gamesCompleted": 3,
                        "totalPoints": 245,
                        "isMe": False,
                    },
                ]
                private_me = {
                    "rank": 1,
                    "nickname": "Alice",
                    "gamesCompleted": 4,
                    "totalPoints": 360,
                }
                backend.add_league(
                    "K7P9M2",
                    "Sunday 5-a-Side",
                    member_count=6,
                    daily_entries=private_entries,
                    weekly_entries=private_entries,
                    me_daily=private_me,
                    me_weekly=private_me,
                )
                extra_init = """
localStorage.setItem('fa_daily_lb_nickname', 'Alice');
localStorage.setItem(
  'fa_private_leagues_v1',
  JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-12-20T00:00:00Z' }])
);
localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');
window.__TEST_CLIPBOARD_WRITES = [];
window.__TEST_CLIPBOARD_FAIL = false;
window.__TEST_OPENED_URLS = [];
window.open = (u) => { window.__TEST_OPENED_URLS.push(String(u)); return null; };
Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {
    writeText: async (txt) => {
      if (window.__TEST_CLIPBOARD_FAIL) throw new Error('Clipboard denied');
      window.__TEST_CLIPBOARD_WRITES.push(String(txt));
    },
  },
});
"""
                page, guard = self._open_page_with_backend(
                    backend,
                    viewport={"width": 390, "height": 844},
                    extra_init_script=extra_init,
                )
                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # Lobby card in private scope shares private league rank & UTM URL
                page.locator('#fa-lb-personal-bar [data-lb-action="share-text"]').click()
                page.wait_for_function(
                    "() => window.__TEST_CLIPBOARD_WRITES.length >= 1", timeout=5000
                )
                first_share = page.evaluate("() => window.__TEST_CLIPBOARD_WRITES[0]")
                self.assertIn("Sunday 5-a-Side", first_share)
                self.assertIn("K7P9M2", first_share)
                self.assertIn(case["expected_url_prefix"], first_share)
                self.assertIn("utm_campaign=private_league_daily", first_share)

                # Open full modal -> verify expanded invite bar & footer share buttons
                page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)
                invite_bar = page.locator("#fa-lb-invite-bar")
                invite_bar.wait_for(state="visible", timeout=5000)
                self.assertEqual(invite_bar.locator('[data-lb-action="copy-code"]').count(), 1)
                self.assertEqual(invite_bar.locator('[data-lb-action="invite-wa"]').count(), 1)
                self.assertEqual(invite_bar.locator('[data-lb-action="invite-share"]').count(), 1)
                self.assertEqual(
                    invite_bar.locator('[data-lb-action="copy-invite-link"]').count(), 1
                )
                self.assertEqual(
                    invite_bar.locator('[data-lb-action="prompt-leave-league"]').count(), 1
                )
                self.assertIn(case["share_invite_label"], invite_bar.inner_text())

                footer = page.locator("#fa-lb-modal-footer")
                footer.wait_for(state="visible", timeout=5000)
                self.assertEqual(footer.locator('[data-lb-action="share-text"]').count(), 1)
                self.assertEqual(footer.locator('[data-lb-action="share-wa"]').count(), 1)
                self.assertEqual(footer.locator('[data-lb-action="share-png"]').count(), 1)

                # WhatsApp invite emits ?league=K7P9M2 with private_league_invite UTM
                invite_bar.locator('[data-lb-action="invite-wa"]').click()
                wa_url = page.evaluate("() => window.__TEST_OPENED_URLS[0] || ''")
                self.assertTrue(wa_url.startswith("https://wa.me/?text="))
                self.assertIn("K7P9M2", wa_url)
                self.assertIn("private_league_invite", wa_url)

                # Simulate clipboard failure on copy-code -> localized error feedback
                page.evaluate(
                    "() => { window.__TEST_CLIPBOARD_FAIL = true; document.execCommand = () => false; }"
                )
                invite_bar.locator('[data-lb-action="copy-code"]').click()
                fb = invite_bar.locator(".fa-lb-invite-feedback")
                fb.wait_for(state="visible", timeout=5000)
                self.assertIn(case["copy_error"], fb.inner_text())
                self.assertNotIn(case["copied_code"], fb.inner_text())

                # Switch back to Global tab -> share reverts to Global Leaderboard URL
                page.evaluate(
                    "() => { window.__TEST_CLIPBOARD_FAIL = false; window.__TEST_CLIPBOARD_WRITES = []; }"
                )
                modal.locator('[data-lb-scope="global"]').click()
                page.wait_for_function(
                    "() => document.getElementById('fa-lb-invite-bar')?.classList.contains('hidden')",
                    timeout=5000,
                )
                footer.locator('[data-lb-action="share-text"]').click()
                page.wait_for_function(
                    "() => window.__TEST_CLIPBOARD_WRITES.length >= 1", timeout=5000
                )
                global_share = page.evaluate("() => window.__TEST_CLIPBOARD_WRITES[0]")
                self.assertNotIn("league=K7P9M2", global_share)
                self.assertIn("utm_campaign=global_leaderboard_daily", global_share)

                # Verify 1080x1080 Private League PNG canvas renders populated standings
                png_info = page.evaluate(
                    """async (lang) => {
                        const mod = await import('/games/footy-scorecard-image.min.js');
                        const canvas = mod.renderGlobalLeaderboardScorecardCanvas({
                            period: 'daily',
                            utcDate: '2026-12-26',
                            maxGames: 12,
                            totalPlayers: 6,
                            lang,
                            league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 6 },
                            entries: [
                                { rank: 1, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360, isMe: true },
                                { rank: 2, nickname: 'Mateo', gamesCompleted: 3, totalPoints: 290, isMe: false },
                            ],
                            me: { rank: 1, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360 },
                        });
                        return { width: canvas.width, height: canvas.height, dataUrlLen: canvas.toDataURL('image/png').length };
                    }""",
                    "es" if case["route"] == "/es/" else "en",
                )
                self.assertEqual(png_info["width"], 1080)
                self.assertEqual(png_info["height"], 1080)
                self.assertGreater(png_info["dataUrlLen"], 5000)

                self.assert_no_page_errors(guard, context=f"private league sharing {case['route']}")

    def test_private_league_create_and_invite_code_join_flows(self) -> None:
        """Creating a league and joining another via 6-char invite code persist state and render standings."""
        backend = _MockLeaderboardBackend()
        backend.next_created_code = "F9M4X2"
        backend.add_league("K7P9M2", "Sunday 5-a-Side", member_count=3)

        page, guard = self._open_page_with_backend(backend)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        # 1. Create a private league from lobby "+ League" pill
        page.locator('#fa-lb-scope-bar [data-lb-action="open-league-manage"]').click()
        modal = page.locator("#fa-daily-leaderboard-modal")
        modal.wait_for(state="visible", timeout=5000)
        page.locator("#fa-lb-create-name").fill("Pub Quiz XI")
        page.locator("#fa-lb-create-nick").fill("ManagerMax")
        page.locator('#fa-lb-create-league-form button[type="submit"]').click()

        page.locator("#fa-lb-invite-code-val").wait_for(state="visible", timeout=5000)
        self.assertEqual(page.locator("#fa-lb-invite-code-val").inner_text().strip(), "F9M4X2")
        self.assertEqual(page.locator("#fa-lb-modal-heading").inner_text().strip(), "PUB QUIZ XI")
        self.assertIn("ManagerMax", page.locator("#fa-lb-modal-body").inner_text())

        stored_leagues = page.evaluate(
            "() => JSON.parse(localStorage.getItem('fa_private_leagues_v1') || '[]')"
        )
        self.assertEqual([item["code"] for item in stored_leagues], ["F9M4X2"])
        self.assertEqual(page.evaluate("() => localStorage.getItem('fa_daily_lb_scope')"), "F9M4X2")
        self.assertEqual(
            page.evaluate("() => localStorage.getItem('fa_daily_lb_nickname')"), "ManagerMax"
        )

        # 2. Join an existing private league via 6-char invite code
        page.locator('#fa-lb-modal-scope-bar [data-lb-action="open-league-manage"]').click()
        page.locator("#fa-lb-join-code").wait_for(state="visible", timeout=5000)
        page.locator("#fa-lb-join-code").fill("k7p9m2")
        page.locator('#fa-lb-join-league-form button[type="submit"]').click()

        page.wait_for_function(
            "() => document.getElementById('fa-lb-invite-code-val')?.textContent?.trim() === 'K7P9M2'",
            timeout=5000,
        )
        self.assertEqual(
            page.locator("#fa-lb-modal-heading").inner_text().strip(), "SUNDAY 5-A-SIDE"
        )
        modal_text = page.locator("#fa-lb-modal-body").inner_text()
        self.assertIn("CaptainClub", modal_text)
        self.assertIn("ManagerMax", modal_text)

        stored_codes = page.evaluate(
            "() => JSON.parse(localStorage.getItem('fa_private_leagues_v1') || '[]').map((l) => l.code)"
        )
        self.assertIn("F9M4X2", stored_codes)
        self.assertIn("K7P9M2", stored_codes)
        self.assertEqual(page.evaluate("() => localStorage.getItem('fa_daily_lb_scope')"), "K7P9M2")
        self.assert_no_page_errors(guard, context="private league create and join")

    def test_private_league_deeplink_join_and_slow_network_input_preservation(self) -> None:
        """?league=CODE strips param, preserves typed nickname & focus across delayed GETs, and joins."""
        backend = _MockLeaderboardBackend()
        backend.add_league("K7P9M2", "Sunday 5-a-Side", member_count=4)
        backend.hold_gets = True

        page, guard = self._open_page_with_backend(backend)
        page.goto(self.url_for("/?league=K7P9M2"), wait_until="domcontentloaded")

        nick = page.locator("#fa-lb-deeplink-nick")
        nick.wait_for(state="visible", timeout=10000)
        self.assertIn("league=K7P9M2", page.url)

        # Type into #fa-lb-deeplink-nick while metadata + global daily GETs are still in flight
        nick.focus()
        nick.fill("Striker99")
        page.wait_for_function(
            "() => Boolean(document.querySelector('#fa-lb-deeplink-join-form'))", timeout=5000
        )

        # Release delayed GET responses and confirm heading/member count patch in place without wiping input/focus
        backend.hold_gets = False
        flushed = backend.flush_held_gets()
        self.assertGreaterEqual(flushed, 1)

        page.wait_for_function(
            """() => {
                const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                return Boolean(h && h.textContent.includes('Sunday 5-a-Side'));
            }""",
            timeout=5000,
        )
        self.assertNotIn("league=", page.url)
        self.assertEqual(nick.input_value(), "Striker99")
        self.assertEqual(page.evaluate("() => document.activeElement?.id"), "fa-lb-deeplink-nick")
        self.assertIn(
            "4 members",
            page.locator("#fa-lb-deeplink-join-form .fa-lb-manage-desc").inner_text(),
        )

        # Submit deep-link join
        page.locator('#fa-lb-deeplink-join-form button[type="submit"]').click()
        page.locator("#fa-lb-invite-code-val").wait_for(state="visible", timeout=5000)
        self.assertEqual(page.locator("#fa-lb-invite-code-val").inner_text().strip(), "K7P9M2")
        self.assertIn("Striker99", page.locator("#fa-lb-modal-body").inner_text())
        self.assert_no_page_errors(guard, context="deeplink slow-network input preservation")

    def test_private_league_deeplink_invalid_code_renders_error_card(self) -> None:
        """Unknown ?league=CODE settles into an error card once metadata GET returns league_not_found."""
        backend = _MockLeaderboardBackend()
        backend.hold_gets = True

        page, guard = self._open_page_with_backend(backend)
        page.goto(self.url_for("/?league=BAD999"), wait_until="domcontentloaded")
        page.locator("#fa-lb-deeplink-nick").wait_for(state="visible", timeout=10000)

        backend.hold_gets = False
        backend.flush_held_gets()

        err_el = page.locator("#fa-lb-modal-body .fa-lb-status-text--error")
        err_el.wait_for(state="visible", timeout=5000)
        self.assertEqual(page.locator("#fa-lb-deeplink-join-form").count(), 0)
        self.assert_no_page_errors(guard, context="deeplink invalid code error card")

    def test_private_league_deeplink_retry_preserves_modal_focus(self) -> None:
        """Enter-activated deep-link preview retry keeps focus inside modal across loading, 503, 200, and league_not_found."""
        active_focus_js = """() => {
            const el = document.activeElement;
            const modal = document.getElementById('fa-daily-leaderboard-modal');
            return {
                tag: el ? el.tagName : null,
                id: el ? el.id : null,
                action: el ? el.getAttribute('data-lb-action') : null,
                ariaDisabled: el ? el.getAttribute('aria-disabled') : null,
                ariaBusy: el ? el.getAttribute('aria-busy') : null,
                inModal: Boolean(modal && el && modal.contains(el)),
            };
        }"""

        http_503_console = "Failed to load resource: the server responded with a status of 503"

        # Part A: Initial 503 -> Enter retry (loading) -> repeated 503 -> Enter retry -> 200 success
        backend = _MockLeaderboardBackend()
        backend.add_league("RTRY53", "Focus Rovers", member_count=6)
        backend.get_failures_remaining = 99
        backend.get_failure_http_status = 503

        page, guard = self._open_page_with_backend(
            backend, allowed_console_errors=[http_503_console]
        )
        page.goto(self.url_for("/?league=RTRY53"), wait_until="domcontentloaded")

        retry_btn = page.locator('[data-lb-action="retry-deeplink-preview"]')
        retry_btn.wait_for(state="visible", timeout=10000)

        # Hold the retry GET so we can verify in-flight state & duplicate Enter guard
        reqs_before_retry = len([r for r in backend.requests if r["leagueCode"] == "RTRY53"])
        backend.hold_gets = True
        retry_btn.focus()
        page.keyboard.press("Enter")
        page.wait_for_function(
            """() => {
                const btn = document.querySelector('[data-lb-action="retry-deeplink-preview"]');
                return Boolean(
                    btn &&
                    btn.getAttribute('aria-disabled') === 'true' &&
                    btn.getAttribute('aria-busy') === 'true'
                );
            }""",
            timeout=5000,
        )
        # Press Enter again while in-flight — must not fire a duplicate GET
        page.keyboard.press("Enter")
        page.wait_for_timeout(150)
        inflight_focus = page.evaluate(active_focus_js)
        self.assertTrue(inflight_focus["inModal"])
        self.assertEqual(inflight_focus["action"], "retry-deeplink-preview")
        self.assertEqual(inflight_focus["ariaDisabled"], "true")
        self.assertEqual(inflight_focus["ariaBusy"], "true")
        self.assertEqual(
            len([r for r in backend.requests if r["leagueCode"] == "RTRY53"]),
            reqs_before_retry + 1,
            "Duplicate Enter while retry is aria-disabled/in-flight must not trigger another fetch",
        )

        # Release repeated 503 failure — Retry button must re-enable and keep focus
        backend.hold_gets = False
        backend.flush_held_gets()
        page.wait_for_function(
            """() => {
                const btn = document.querySelector('[data-lb-action="retry-deeplink-preview"]');
                return Boolean(btn && !btn.hasAttribute('aria-disabled') && !btn.hasAttribute('aria-busy'));
            }""",
            timeout=10000,
        )
        after_second_503_focus = page.evaluate(active_focus_js)
        self.assertTrue(after_second_503_focus["inModal"])
        self.assertEqual(after_second_503_focus["action"], "retry-deeplink-preview")

        # Activate Retry again with Enter -> resolves 200 success -> focus moves to #fa-lb-deeplink-nick
        backend.get_failures_remaining = 0
        page.keyboard.press("Enter")
        page.wait_for_function(
            """() => {
                const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                const errSlot = document.getElementById('fa-lb-deeplink-preview-error');
                return Boolean(
                    h &&
                    h.textContent.includes('Focus Rovers') &&
                    errSlot &&
                    errSlot.classList.contains('hidden')
                );
            }""",
            timeout=5000,
        )
        after_success_focus = page.evaluate(active_focus_js)
        self.assertTrue(after_success_focus["inModal"])
        self.assertEqual(after_success_focus["id"], "fa-lb-deeplink-nick")
        self.assertNotIn("league=", page.url)
        self.assert_no_page_errors(guard, context="deeplink retry focus recovery")

        # Part B: Initial 503 -> Enter retry -> terminal league_not_found -> focus moves to back-to-standings
        term_backend = _MockLeaderboardBackend()
        term_backend.get_failures_remaining = 99
        term_backend.get_failure_http_status = 503

        term_page, term_guard = self._open_page_with_backend(
            term_backend, allowed_console_errors=[http_503_console]
        )
        term_page.goto(self.url_for("/?league=GONE99"), wait_until="domcontentloaded")
        term_retry = term_page.locator('[data-lb-action="retry-deeplink-preview"]')
        term_retry.wait_for(state="visible", timeout=10000)

        term_backend.get_failures_remaining = 0
        term_retry.focus()
        term_page.keyboard.press("Enter")
        term_page.wait_for_function(
            """() => {
                const form = document.getElementById('fa-lb-deeplink-join-form');
                const backBtn = document.querySelector('#fa-lb-modal-body [data-lb-action="back-to-standings"]');
                return !form && Boolean(backBtn);
            }""",
            timeout=5000,
        )
        terminal_focus = term_page.evaluate(active_focus_js)
        self.assertTrue(terminal_focus["inModal"])
        self.assertEqual(terminal_focus["action"], "back-to-standings")
        self.assert_no_page_errors(
            term_guard, context="deeplink retry terminal league_not_found focus"
        )

    def test_pre_hydration_click_replay_and_create_form_preservation(self) -> None:
        """First pre-hydration click on + League or Weekly tab executes immediately; create form survives slow GET."""
        no_io_script = """
        window.IntersectionObserver = class {
          constructor() {}
          observe() {}
          disconnect() {}
          unobserve() {}
        };
        """

        # 1. Single pre-hydration click on "+ League" opens manage modal & preserves #fa-lb-create-name across delayed GET
        backend = _MockLeaderboardBackend()
        backend.hold_gets = True
        page, guard = self._open_page_with_backend(backend, extra_init_script=no_io_script)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.wait_for_function("() => Boolean(window.FootyLobby)", timeout=10000)

        add_btn = page.locator(
            '#fa-daily-leaderboard-section [data-lb-action="open-league-manage"]'
        )
        add_btn.scroll_into_view_if_needed()
        add_btn.click()

        create_name = page.locator("#fa-lb-create-name")
        create_name.wait_for(state="visible", timeout=5000)
        create_name.focus()
        create_name.fill("Derby Day FC")

        backend.hold_gets = False
        backend.flush_held_gets()
        # Wait for lobby preview table behind modal to finish hydrating
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=5000)

        self.assertEqual(create_name.input_value(), "Derby Day FC")
        self.assertEqual(page.evaluate("() => document.activeElement?.id"), "fa-lb-create-name")
        self.assert_no_page_errors(guard, context="pre-hydration + League click replay")

        # 2. Single pre-hydration click on Weekly tab switches to Weekly immediately
        backend2 = _MockLeaderboardBackend()
        page2, guard2 = self._open_page_with_backend(backend2, extra_init_script=no_io_script)
        page2.goto(self.url_for("/"), wait_until="domcontentloaded")
        page2.wait_for_function("() => Boolean(window.FootyLobby)", timeout=10000)

        weekly_tab = page2.locator("#fa-lb-tab-weekly")
        weekly_tab.scroll_into_view_if_needed()
        weekly_tab.click()

        page2.wait_for_function(
            "() => document.getElementById('fa-lb-tab-weekly')?.getAttribute('aria-selected') === 'true'",
            timeout=5000,
        )
        page2.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=5000)
        self.assertEqual(page2.locator("#fa-lb-title").inner_text().strip(), "WEEKLY LEADERBOARD")
        self.assertIn("WeeklyKing", page2.locator("#fa-lb-preview-body").inner_text())
        self.assert_no_page_errors(guard2, context="pre-hydration Weekly tab click replay")

    def test_private_league_scope_persistence_leave_confirm_and_stale_removal(self) -> None:
        """Scope switching persists across reload; 2-step leave confirmation and stale-league removal work."""
        backend = _MockLeaderboardBackend()
        backend.add_league("K7P9M2", "Sunday 5-a-Side", member_count=3)

        seed_script = """
        localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
        localStorage.setItem(
          'fa_private_leagues_v1',
          JSON.stringify([
            { code: 'K7P9M2', name: 'Sunday 5-a-Side', joinedAt: '2026-01-01T00:00:00Z' },
            { code: 'OLD404', name: 'Deleted Cup', joinedAt: '2026-01-01T00:00:00Z' }
          ])
        );
        """
        page, guard = self._open_page_with_backend(backend, extra_init_script=seed_script)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        # Switch to private scope K7P9M2 and reload to verify persistence
        page.locator('#fa-lb-scope-bar [data-lb-scope="K7P9M2"]').click()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-title')?.textContent?.trim() === 'SUNDAY 5-A-SIDE'",
            timeout=5000,
        )
        self.assertEqual(page.evaluate("() => localStorage.getItem('fa_daily_lb_scope')"), "K7P9M2")

        # Reload (clear seed_script side effect by navigating directly — init script only re-seeds leagues, not scope)
        page.reload(wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.wait_for_function(
            "() => document.getElementById('fa-lb-title')?.textContent?.trim() === 'SUNDAY 5-A-SIDE'",
            timeout=10000,
        )

        # Open modal and test 2-step leave confirmation (Cancel then Confirm Leave)
        page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
        page.locator("#fa-daily-leaderboard-modal").wait_for(state="visible", timeout=5000)
        page.locator('#fa-lb-invite-bar [data-lb-action="prompt-leave-league"]').click()
        confirm_box = page.locator(".fa-lb-leave-confirm")
        confirm_box.wait_for(state="visible", timeout=5000)

        # Cancel leaves membership intact
        page.locator('[data-lb-action="cancel-leave-league"]').click()
        confirm_box.wait_for(state="hidden", timeout=5000)

        # Prompt again and confirm leave
        page.locator('#fa-lb-invite-bar [data-lb-action="prompt-leave-league"]').click()
        confirm_box.wait_for(state="visible", timeout=5000)
        page.locator('[data-lb-action="confirm-leave-league"]').click()

        page.wait_for_function(
            "() => localStorage.getItem('fa_daily_lb_scope') === 'global'", timeout=5000
        )
        self.assertEqual(
            page.locator("#fa-lb-modal-heading").inner_text().strip(), "GLOBAL ARCADE LEADERBOARD"
        )

        # Switch to stale league OLD404 -> league_not_found -> click Remove League
        page.locator('#fa-lb-modal-scope-bar [data-lb-scope="OLD404"]').click()
        remove_btn = page.locator('#fa-lb-modal-body [data-lb-action="remove-stale-league"]')
        remove_btn.wait_for(state="visible", timeout=5000)
        remove_btn.click()

        page.wait_for_function(
            "() => localStorage.getItem('fa_daily_lb_scope') === 'global'", timeout=5000
        )
        remaining = page.evaluate(
            "() => JSON.parse(localStorage.getItem('fa_private_leagues_v1') || '[]')"
        )
        self.assertEqual(remaining, [])
        self.assert_no_page_errors(guard, context="scope persistence, leave confirm, stale removal")

    def test_private_league_es_localization_and_error_recovery(self) -> None:
        """Spanish (/es/) private league copy renders localized UI and recovers from HTTP 500 & offline GET."""
        backend = _MockLeaderboardBackend()
        backend.add_league("ES2026", "Liga Amigos", member_count=5)
        backend.post_status = 500

        page, guard = self._open_page_with_backend(
            backend,
            allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN, "Failed to load resource"],
        )
        page.goto(self.url_for("/es/?league=ES2026"), wait_until="domcontentloaded")

        # Verify Spanish deep-link modal copy
        page.locator("#fa-lb-deeplink-nick").wait_for(state="visible", timeout=10000)
        self.assertEqual(
            page.locator("#fa-lb-modal-heading").inner_text().strip(), "INVITACIÓN A LIGA"
        )
        page.wait_for_function(
            """() => {
                const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                return Boolean(h && h.textContent.includes('Únete a "Liga Amigos"'));
            }""",
            timeout=5000,
        )
        self.assertIn(
            "5 miembros",
            page.locator("#fa-lb-deeplink-join-form .fa-lb-manage-desc").inner_text(),
        )

        # HTTP 500 on join shows error feedback, re-enables submit, and does not save league
        page.locator("#fa-lb-deeplink-nick").fill("ElPichichi")
        submit_btn = page.locator('#fa-lb-deeplink-join-form button[type="submit"]')
        submit_btn.click()

        fb = page.locator("#fa-lb-deeplink-feedback")
        fb.wait_for(state="visible", timeout=5000)
        self.assertFalse(submit_btn.is_disabled())
        self.assertEqual(
            page.evaluate(
                "() => JSON.parse(localStorage.getItem('fa_private_leagues_v1') || '[]')"
            ),
            [],
        )

        # Recover when server returns 200, then test offline GET failure & Retry on private league
        backend.post_status = 200
        backend.abort_next_get = True
        submit_btn.click()

        retry_btn = page.locator('#fa-lb-modal-body [data-lb-action="retry"]')
        retry_btn.wait_for(state="visible", timeout=5000)
        self.assertEqual(retry_btn.inner_text().strip(), "Reintentar")
        retry_btn.click()

        page.wait_for_function(
            "() => document.getElementById('fa-lb-modal-body')?.textContent?.includes('ElPichichi')",
            timeout=5000,
        )
        self.assertEqual(page.locator("#fa-lb-modal-heading").inner_text().strip(), "LIGA AMIGOS")
        self.assert_no_page_errors(guard, context="ES localization and HTTP 500/offline recovery")

    def test_private_league_mobile_hidden_chrome_and_layout_guard_en_and_es(self) -> None:
        """At 390x844 (EN light & ES dark), hidden modal chrome collapses to display:none/0px with native hidden."""
        cases = [
            {
                "route": "/",
                "theme": "light",
                "league_name": "Sunday 5-a-Side",
                "invite_name": "Weekend XI",
                "label": "EN light 390x844",
            },
            {
                "route": "/es/",
                "theme": "dark",
                "league_name": "Liga del Domingo",
                "invite_name": "Peña Fin de Semana",
                "label": "ES dark 390x844",
            },
        ]

        inspect_script = """() => {
            const ids = [
                'fa-lb-modal-toolbar',
                'fa-lb-invite-bar',
                'fa-lb-nickname-form',
                'fa-lb-modal-footer',
            ];
            const containers = {};
            for (const id of ids) {
                const el = document.getElementById(id);
                const rect = el ? el.getBoundingClientRect() : null;
                const focusableVisible = el
                    ? Array.from(el.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
                        .filter((node) => node.getClientRects().length > 0).length
                    : 0;
                containers[id] = el ? {
                    hiddenProp: Boolean(el.hidden),
                    hasHiddenAttr: el.hasAttribute('hidden'),
                    hasHiddenClass: el.classList.contains('hidden'),
                    display: getComputedStyle(el).display,
                    height: rect ? rect.height : -1,
                    focusableVisible,
                } : null;
            }
            const tabpanel = document.getElementById('fa-lb-modal-tabpanel');
            const footer = document.getElementById('fa-lb-modal-footer');
            const createSubmit = document.querySelector('#fa-lb-create-league-form button[type="submit"]');
            const firstRow = document.querySelector('#fa-lb-modal-body tbody tr');
            return {
                theme: document.documentElement.getAttribute('data-theme'),
                containers,
                tabpanelRect: tabpanel ? tabpanel.getBoundingClientRect().toJSON() : null,
                footerRect: footer ? footer.getBoundingClientRect().toJSON() : null,
                createSubmitRect: createSubmit ? createSubmit.getBoundingClientRect().toJSON() : null,
                firstRowRect: firstRow ? firstRow.getBoundingClientRect().toJSON() : null,
            };
        }"""

        def assert_hidden(info: dict[str, Any], elem_id: str, ctx: str) -> None:
            st = info["containers"][elem_id]
            self.assertIsNotNone(st, f"{ctx}: missing #{elem_id}")
            self.assertTrue(st["hiddenProp"], f"{ctx}: #{elem_id}.hidden should be True")
            self.assertTrue(st["hasHiddenAttr"], f"{ctx}: #{elem_id} missing hidden attribute")
            self.assertTrue(st["hasHiddenClass"], f"{ctx}: #{elem_id} missing .hidden class")
            self.assertEqual(st["display"], "none", f"{ctx}: #{elem_id} display must be none")
            self.assertEqual(st["height"], 0, f"{ctx}: #{elem_id} height must be 0px")
            self.assertEqual(
                st["focusableVisible"],
                0,
                f"{ctx}: #{elem_id} must not expose focusable controls when hidden",
            )

        def assert_visible(info: dict[str, Any], elem_id: str, ctx: str) -> None:
            st = info["containers"][elem_id]
            self.assertIsNotNone(st, f"{ctx}: missing #{elem_id}")
            self.assertFalse(st["hiddenProp"], f"{ctx}: #{elem_id}.hidden should be False")
            self.assertFalse(st["hasHiddenAttr"], f"{ctx}: #{elem_id} should not have hidden attr")
            self.assertFalse(st["hasHiddenClass"], f"{ctx}: #{elem_id} should not have .hidden")
            self.assertNotEqual(st["display"], "none", f"{ctx}: #{elem_id} should be visible")
            self.assertGreater(st["height"], 0, f"{ctx}: #{elem_id} height should be > 0")

        for case in cases:
            with self.subTest(case=case["label"]):
                backend = _MockLeaderboardBackend()
                backend.add_league(
                    "K7P9M2",
                    case["league_name"],
                    member_count=4,
                    daily_entries=[
                        {
                            "rank": 1,
                            "nickname": "CaptainClub",
                            "gamesCompleted": 12,
                            "totalPoints": 1120,
                            "isMe": False,
                        },
                        {
                            "rank": 2,
                            "nickname": "MidfieldAce",
                            "gamesCompleted": 11,
                            "totalPoints": 980,
                            "isMe": False,
                        },
                        {
                            "rank": 3,
                            "nickname": "GoalPoacher",
                            "gamesCompleted": 10,
                            "totalPoints": 890,
                            "isMe": True,
                        },
                    ],
                    me_daily={
                        "rank": 3,
                        "nickname": "GoalPoacher",
                        "gamesCompleted": 10,
                        "totalPoints": 890,
                    },
                )
                backend.add_league("INV999", case["invite_name"], member_count=5)

                seed_script = f"""
                localStorage.setItem(
                  'footy_v2_display_prefs',
                  JSON.stringify({{ theme: {case["theme"]!r}, contrast: 'default' }})
                );
                localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
                localStorage.setItem(
                  'fa_private_leagues_v1',
                  JSON.stringify([
                    {{ code: 'K7P9M2', name: {case["league_name"]!r}, joinedAt: '2026-01-01T00:00:00Z' }}
                  ])
                );
                """
                page, guard = self._open_page_with_backend(
                    backend,
                    viewport={"width": 390, "height": 844},
                    extra_init_script=seed_script,
                )
                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # 1. Global standings: toolbar & nickname form visible, invite bar hidden
                page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
                page.locator("#fa-daily-leaderboard-modal").wait_for(state="visible", timeout=5000)
                global_info = page.evaluate(inspect_script)
                self.assertEqual(global_info["theme"], case["theme"])
                assert_visible(global_info, "fa-lb-modal-toolbar", f"{case['label']} global")
                assert_visible(global_info, "fa-lb-nickname-form", f"{case['label']} global")
                assert_hidden(global_info, "fa-lb-invite-bar", f"{case['label']} global")

                # 2. Private League manage view: toolbar, invite bar, nickname form, footer hidden
                page.locator('#fa-lb-modal-scope-bar [data-lb-action="open-league-manage"]').click()
                page.locator("#fa-lb-create-league-form").wait_for(state="visible", timeout=5000)
                manage_info = page.evaluate(inspect_script)
                for hidden_id in (
                    "fa-lb-modal-toolbar",
                    "fa-lb-invite-bar",
                    "fa-lb-nickname-form",
                    "fa-lb-modal-footer",
                ):
                    assert_hidden(manage_info, hidden_id, f"{case['label']} manage")
                self.assertIsNotNone(manage_info["createSubmitRect"])
                self.assertLessEqual(
                    manage_info["createSubmitRect"]["bottom"],
                    844,
                    f"{case['label']} manage: Create League submit button must fit within 844px mobile viewport",
                )

                # 3. Private standings view: nickname form hidden; toolbar & invite bar visible; rows unclipped
                page.locator('#fa-lb-modal-scope-bar [data-lb-scope="K7P9M2"]').click()
                page.locator("#fa-lb-invite-bar").wait_for(state="visible", timeout=5000)
                page.locator("#fa-lb-modal-body .fa-lb-table").wait_for(
                    state="visible", timeout=5000
                )
                private_info = page.evaluate(inspect_script)
                assert_hidden(private_info, "fa-lb-nickname-form", f"{case['label']} private")
                assert_visible(private_info, "fa-lb-modal-toolbar", f"{case['label']} private")
                assert_visible(private_info, "fa-lb-invite-bar", f"{case['label']} private")
                self.assertIsNotNone(private_info["firstRowRect"])
                self.assertGreater(private_info["firstRowRect"]["height"], 0)
                if private_info["containers"]["fa-lb-modal-footer"]["height"] > 0:
                    self.assertLessEqual(
                        private_info["tabpanelRect"]["bottom"],
                        private_info["footerRect"]["top"] + 1,
                        f"{case['label']} private: standings tabpanel must not overlap footer",
                    )

                self.assert_no_page_errors(guard, context=f"{case['label']} manage & standings")

                # 4. Deep-link join view: all 4 chrome containers hidden
                dl_page, dl_guard = self._open_page_with_backend(
                    backend,
                    viewport={"width": 390, "height": 844},
                    extra_init_script=f"""
                    localStorage.setItem(
                      'footy_v2_display_prefs',
                      JSON.stringify({{ theme: {case["theme"]!r}, contrast: 'default' }})
                    );
                    """,
                )
                dl_page.goto(
                    self.url_for(f"{case['route']}?league=INV999"), wait_until="domcontentloaded"
                )
                dl_page.locator("#fa-lb-deeplink-join-form").wait_for(
                    state="visible", timeout=10000
                )
                dl_info = dl_page.evaluate(inspect_script)
                self.assertEqual(dl_info["theme"], case["theme"])
                for hidden_id in (
                    "fa-lb-modal-toolbar",
                    "fa-lb-invite-bar",
                    "fa-lb-nickname-form",
                    "fa-lb-modal-footer",
                ):
                    assert_hidden(dl_info, hidden_id, f"{case['label']} deep-link")
                self.assert_no_page_errors(dl_guard, context=f"{case['label']} deep-link join")

    def test_atomic_1rtt_private_league_create_and_join_zero_extra_requests(self) -> None:
        """Create and join send piggybacked today entries + includeSnapshotPeriod and hydrate in 1 RTT."""
        seed_today_scores = """
        const d = new Date();
        const today = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        localStorage.setItem(
          'footy_v2_played_with',
          JSON.stringify({
            played: 1,
            won: 1,
            streak: 1,
            bestStreak: 1,
            lastPlayedDate: today,
            lastPuzzleNum: 91,
            history: { '91': { date: today, won: true, score: 5, maxScore: 5, lives: 4, outcome: 'win' } },
          })
        );
        localStorage.setItem(
          'footy_v2_top_transfers',
          JSON.stringify({
            played: 1,
            won: 1,
            streak: 1,
            bestStreak: 1,
            lastPlayedDate: today,
            lastPuzzleNum: 153,
            history: { '153': { date: today, won: true, score: 8, maxScore: 10, lives: 3, outcome: 'win' } },
          })
        );
        """
        backend = _MockLeaderboardBackend()
        backend.next_created_code = "ATM101"
        backend.add_league("K7P9M2", "Sunday 5-a-Side", member_count=3)

        page, guard = self._open_page_with_backend(backend, extra_init_script=seed_today_scores)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        # 1. Atomic 1-RTT Create Private League
        req_idx = len(backend.requests)
        page.locator('#fa-lb-scope-bar [data-lb-action="open-league-manage"]').click()
        page.locator("#fa-lb-create-name").wait_for(state="visible", timeout=5000)
        page.locator("#fa-lb-create-name").fill("Atomic FC")
        page.locator("#fa-lb-create-nick").fill("OneRttPro")
        page.locator('#fa-lb-create-league-form button[type="submit"]').click()

        page.locator("#fa-lb-invite-code-val").wait_for(state="visible", timeout=5000)
        self.assertEqual(page.locator("#fa-lb-invite-code-val").inner_text().strip(), "ATM101")
        self.assertIn("OneRttPro", page.locator("#fa-lb-modal-body").inner_text())

        create_reqs = backend.requests[req_idx:]
        self.assertEqual(
            len(create_reqs),
            1,
            f"Expected exactly 1 network call for atomic create, got: {create_reqs}",
        )
        self.assertEqual(create_reqs[0]["method"], "POST")
        create_payload = create_reqs[0]["payload"]
        self.assertEqual(create_payload["type"], "create_private_league")
        self.assertEqual(create_payload["includeSnapshotPeriod"], "daily")
        self.assertTrue(create_payload.get("utcDate"))
        self.assertEqual(len(create_payload.get("entries") or []), 2)

        # 2. Atomic 1-RTT Join Private League
        req_idx = len(backend.requests)
        page.locator('#fa-lb-modal-scope-bar [data-lb-action="open-league-manage"]').click()
        page.locator("#fa-lb-join-code").wait_for(state="visible", timeout=5000)
        page.locator("#fa-lb-join-code").fill("K7P9M2")
        page.locator('#fa-lb-join-league-form button[type="submit"]').click()

        page.wait_for_function(
            "() => document.getElementById('fa-lb-invite-code-val')?.textContent?.trim() === 'K7P9M2'",
            timeout=5000,
        )
        modal_text = page.locator("#fa-lb-modal-body").inner_text()
        self.assertIn("CaptainClub", modal_text)
        self.assertIn("OneRttPro", modal_text)

        join_reqs = backend.requests[req_idx:]
        self.assertEqual(
            len(join_reqs),
            1,
            f"Expected exactly 1 network call for atomic join, got: {join_reqs}",
        )
        self.assertEqual(join_reqs[0]["method"], "POST")
        join_payload = join_reqs[0]["payload"]
        self.assertEqual(join_payload["type"], "join_private_league")
        self.assertEqual(join_payload["includeSnapshotPeriod"], "daily")
        self.assertTrue(join_payload.get("utcDate"))
        self.assertEqual(len(join_payload.get("entries") or []), 2)

        self.assert_no_page_errors(guard, context="atomic 1-RTT private league create and join")

    def test_private_league_cross_period_snapshot_mismatch_triggers_reload(self) -> None:
        """If inline snapshot period mismatches active modal period, client forces a reload for the active period."""
        backend = _MockLeaderboardBackend()
        backend.override_league_snapshot_period = "daily"
        backend.add_league(
            "MIS777",
            "Weekly Mismatch FC",
            member_count=2,
            weekly_entries=[
                {
                    "rank": 1,
                    "nickname": "WeeklyMismatchAce",
                    "gamesCompleted": 40,
                    "totalPoints": 3800,
                    "isMe": False,
                }
            ],
        )

        page, guard = self._open_page_with_backend(backend)
        page.goto(self.url_for("/"), wait_until="domcontentloaded")
        page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
        page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

        # Open modal and switch to Weekly period
        page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
        page.locator("#fa-daily-leaderboard-modal").wait_for(state="visible", timeout=5000)
        page.locator('#fa-lb-modal-toolbar [data-lb-period="weekly"]').click()
        page.wait_for_function(
            "() => document.querySelector('#fa-lb-modal-toolbar [data-lb-period=\"weekly\"]')?.getAttribute('aria-selected') === 'true'",
            timeout=5000,
        )

        # Join MIS777 while on Weekly -> mock returns daily snapshot -> client forces weekly GET reload
        req_idx = len(backend.requests)
        page.locator('#fa-lb-modal-scope-bar [data-lb-action="open-league-manage"]').click()
        page.locator("#fa-lb-join-code").wait_for(state="visible", timeout=5000)
        page.locator("#fa-lb-join-code").fill("MIS777")
        page.locator("#fa-lb-join-nick").fill("WeeklyJoiner")
        page.locator('#fa-lb-join-league-form button[type="submit"]').click()

        page.wait_for_function(
            "() => document.getElementById('fa-lb-modal-body')?.textContent?.includes('WeeklyMismatchAce')",
            timeout=5000,
        )
        after_reqs = backend.requests[req_idx:]
        post_reqs = [
            r
            for r in after_reqs
            if r["method"] == "POST" and r["payload"].get("type") == "join_private_league"
        ]
        weekly_gets = [
            r
            for r in after_reqs
            if r["method"] == "GET"
            and r["action"] == "get_daily_leaderboard"
            and r["period"] == "weekly"
            and r["leagueCode"] == "MIS777"
        ]
        self.assertEqual(len(post_reqs), 1)
        self.assertEqual(post_reqs[0]["payload"]["includeSnapshotPeriod"], "weekly")
        self.assertEqual(
            len(weekly_gets),
            1,
            f"Expected forced weekly GET reload on snapshot period mismatch, got: {after_reqs}",
        )
        self.assert_no_page_errors(guard, context="cross-period snapshot mismatch reload")

    def test_private_league_deeplink_deferred_lobby_load_join_vs_dismiss(self) -> None:
        """?league=CODE defers global lobby GET while modal is open; join cancels it, dismiss flushes it."""
        # Sub-case A: Joining via deep-link clears deferredLobbyLoad (zero global GETs even after closing)
        with self.subTest(action="join_cancels_deferred_load"):
            backend = _MockLeaderboardBackend()
            backend.add_league("K7P9M2", "Sunday 5-a-Side", member_count=4)
            page, guard = self._open_page_with_backend(backend)
            page.goto(self.url_for("/?league=K7P9M2"), wait_until="domcontentloaded")
            page.locator("#fa-lb-deeplink-nick").wait_for(state="visible", timeout=10000)
            page.wait_for_function(
                """() => {
                    const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                    return Boolean(h && h.textContent.includes('Sunday 5-a-Side'));
                }""",
                timeout=5000,
            )

            global_gets_open = [
                r
                for r in backend.requests
                if r["method"] == "GET"
                and r["action"] == "get_daily_leaderboard"
                and not r["leagueCode"]
            ]
            self.assertEqual(
                len(global_gets_open),
                0,
                f"Global lobby GET must be deferred while deep-link modal is open: {backend.requests}",
            )

            req_idx = len(backend.requests)
            page.locator("#fa-lb-deeplink-nick").fill("DeepLinkAce")
            page.locator('#fa-lb-deeplink-join-form button[type="submit"]').click()
            page.locator("#fa-lb-invite-code-val").wait_for(state="visible", timeout=5000)

            # Atomic 1-RTT join: only 1 POST, zero extra GETs
            join_reqs = backend.requests[req_idx:]
            self.assertEqual(len(join_reqs), 1)
            self.assertEqual(join_reqs[0]["payload"]["type"], "join_private_league")

            # Close modal -> deferredLobbyLoad was cleared, so still zero global GETs
            page.locator("#fa-lb-modal-close").click()
            page.locator("#fa-daily-leaderboard-modal").wait_for(state="hidden", timeout=5000)
            global_gets_after = [
                r
                for r in backend.requests
                if r["method"] == "GET"
                and r["action"] == "get_daily_leaderboard"
                and not r["leagueCode"]
            ]
            self.assertEqual(len(global_gets_after), 0)
            self.assert_no_page_errors(guard, context="deeplink deferredLobbyLoad join")

        # Sub-case B: Dismissing deep-link modal without joining flushes deferredLobbyLoad once
        with self.subTest(action="dismiss_flushes_deferred_load"):
            backend2 = _MockLeaderboardBackend()
            backend2.add_league("K7P9M2", "Sunday 5-a-Side", member_count=4)
            page2, guard2 = self._open_page_with_backend(backend2)
            page2.goto(self.url_for("/?league=K7P9M2"), wait_until="domcontentloaded")
            page2.locator("#fa-lb-deeplink-nick").wait_for(state="visible", timeout=10000)
            page2.wait_for_function(
                """() => {
                    const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                    return Boolean(h && h.textContent.includes('Sunday 5-a-Side'));
                }""",
                timeout=5000,
            )

            global_gets_before = [
                r
                for r in backend2.requests
                if r["method"] == "GET"
                and r["action"] == "get_daily_leaderboard"
                and not r["leagueCode"]
            ]
            self.assertEqual(len(global_gets_before), 0)

            # Dismiss without joining -> deferred global lobby load flushes and hydrates preview table
            page2.locator("#fa-lb-modal-close").click()
            page2.locator("#fa-daily-leaderboard-modal").wait_for(state="hidden", timeout=5000)
            page2.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=5000)

            global_gets_after = [
                r
                for r in backend2.requests
                if r["method"] == "GET"
                and r["action"] == "get_daily_leaderboard"
                and not r["leagueCode"]
            ]
            self.assertEqual(
                len(global_gets_after),
                1,
                f"Expected exactly 1 deferred global GET on dismiss, got: {backend2.requests}",
            )
            self.assert_no_page_errors(guard2, context="deeplink deferredLobbyLoad dismiss")

    def test_en_and_es_rank_png_export_zero_404_and_private_league_edit_nickname(self) -> None:
        """EN and ES Rank PNG exports load /games/footy-scorecard-image.min.js with zero 404s,
        and lobby Edit Nickname inside a Private League preserves league scope and focuses input."""
        for route in ("/", "/es/"):
            with self.subTest(route=route):
                backend = _MockLeaderboardBackend()
                tied_entries = [
                    {
                        "rank": 1,
                        "nickname": name,
                        "gamesCompleted": 0,
                        "totalPoints": 0,
                        "isMe": False,
                    }
                    for name in ("Alice", "Bruno", "Carla", "Diego", "Elena")
                ] + [
                    {
                        "rank": 1,
                        "nickname": "ZizouZero",
                        "gamesCompleted": 0,
                        "totalPoints": 0,
                        "isMe": True,
                    }
                ]
                backend.add_league(
                    "K7P9M2",
                    "Sunday 5-a-Side",
                    member_count=6,
                    daily_entries=tied_entries,
                    me_daily=tied_entries[-1],
                )
                init_extra = (
                    "localStorage.setItem('fa_oc_participant_id', 'p_e2e_png_01');"
                    "localStorage.setItem('fa_daily_lb_nickname', 'ZizouZero');"
                    "localStorage.setItem('fa_private_leagues_v1', "
                    "JSON.stringify([{ code: 'K7P9M2', name: 'Sunday 5-a-Side' }]));"
                    "localStorage.setItem('fa_daily_lb_scope', 'K7P9M2');"
                )
                page, guard = self._open_page_with_backend(backend, extra_init_script=init_extra)
                failed_404s: list[str] = []
                scorecard_200s: list[str] = []

                def _on_response(res: Any) -> None:
                    if res.status == 404:
                        failed_404s.append(res.url)
                    if "footy-scorecard-image.min.js" in res.url and res.status == 200:
                        scorecard_200s.append(res.url)

                page.on("response", _on_response)
                page.goto(self.url_for(route), wait_until="domcontentloaded")
                page.locator("#fa-daily-leaderboard-section").scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # 1. Click Rank PNG export on lobby card -> zero 404s, loads /games/footy-scorecard-image.min.js
                page.locator('#fa-lb-personal-bar [data-lb-action="share-png"]').click()
                page.wait_for_function(
                    "() => !document.querySelector('#fa-lb-personal-bar [data-lb-action=\"share-png\"]')?.disabled",
                    timeout=10000,
                )
                self.assertEqual(
                    failed_404s,
                    [],
                    f"Unexpected 404 network errors during Rank PNG export on {route}: {failed_404s}",
                )
                self.assertTrue(
                    len(scorecard_200s) >= 1,
                    f"Expected /games/footy-scorecard-image.min.js HTTP 200 on {route}",
                )

                # 2. Click Edit Nickname on Private League lobby card -> stays in Private League & focuses input
                page.locator('#fa-lb-personal-bar [data-lb-action="edit-nickname"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)
                heading_text = (page.locator("#fa-lb-modal-heading").text_content() or "").upper()
                self.assertIn("SUNDAY 5-A-SIDE", heading_text)
                self.assertTrue(page.locator("#fa-lb-nickname-form").is_visible())
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"),
                    "fa-lb-nickname-input",
                )

                self.assert_no_page_errors(guard, context=f"rank png & edit nickname {route}")

    def test_offline_leaderboard_sync_queue_retry_and_online_replay_en_and_es(self) -> None:
        """Opted-in offline completions persist fa_daily_lb_sync_queue_v1, render the amber
        pending card with 44px Retry button in EN/ES, recover on online replay, and fall back
        to pending + Retry on HTTP 500."""
        for route, expected_offline, expected_retry, expected_synced in (
            (
                "/games/passport_fc.html",
                "Saved offline as PitchGeneral",
                "Retry",
                "Synced to Daily Leaderboard as PitchGeneral",
            ),
            (
                "/es/games/passport_fc.html",
                "Guardado sin conexión como PitchGeneral",
                "Reintentar",
                "Sincronizado en la clasificación como PitchGeneral",
            ),
        ):
            with self.subTest(route=route):
                backend = _MockLeaderboardBackend()
                init_extra = (
                    "localStorage.setItem('fa_oc_participant_id', 'p_e2e_offline_01');"
                    "localStorage.setItem('fa_daily_lb_nickname', 'PitchGeneral');"
                    "localStorage.setItem('footy_v2_passport_fc_htp_seen', '1');"
                    "localStorage.setItem('footy_rules_seen_passport_fc', '1');"
                )
                page, guard = self._open_page_with_backend(
                    backend,
                    extra_init_script=init_extra,
                    allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN],
                )
                page.emulate_media(reduced_motion="reduce")
                page.goto(self.url_for(route), wait_until="domcontentloaded")
                page.wait_for_function("() => Boolean(window.FootyUI?.FootyModal)", timeout=10000)

                # 1. Offline fresh completion -> visible amber pending card, queued in localStorage
                page.evaluate(
                    """async () => {
                        Object.defineProperty(navigator, 'onLine', {
                            configurable: true,
                            get: () => false,
                        });
                        const modal = new window.FootyUI.FootyModal({
                            modalId: 'result-modal',
                            iconId: 'modal-icon',
                            titleId: 'modal-title',
                            messageId: 'modal-message',
                            scoreId: 'modal-score',
                            streakId: 'modal-streak',
                        });
                        await modal.show({
                            gameId: 'passport_fc',
                            puzzleNum: 100,
                            won: true,
                            score: 5,
                            maxScore: 6,
                            streak: 4,
                            isRestore: false,
                        });
                    }"""
                )
                secondary_drawer = page.locator("#fa-modal-secondary-drawer")
                if secondary_drawer.count() > 0 and not secondary_drawer.evaluate("el => el.open"):
                    page.locator("#fa-modal-secondary-summary").click()
                lb_card = page.locator("#fa-modal-daily-lb")
                lb_card.wait_for(state="visible", timeout=5000)
                self.assertIn("is-pending", lb_card.get_attribute("class") or "")
                self.assertIn(expected_offline, lb_card.inner_text())
                retry_btn = lb_card.locator(".fa-modal-lb-retry-btn")
                self.assertTrue(retry_btn.is_visible())
                self.assertEqual(retry_btn.inner_text().strip(), expected_retry)
                page.wait_for_function(
                    """() => {
                        const card = document.querySelector('#result-modal .fa-modal-card');
                        if (!card) return true;
                        if (card.getAnimations && card.getAnimations().some((a) => a.playState === 'running')) {
                            return false;
                        }
                        const t = getComputedStyle(card).transform;
                        return !t || t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)';
                    }""",
                    timeout=5000,
                )
                box = retry_btn.bounding_box()
                self.assertIsNotNone(box)
                assert box is not None
                self.assertGreaterEqual(box["height"], 44)
                queued_raw = page.evaluate(
                    "() => localStorage.getItem('fa_daily_lb_sync_queue_v1')"
                )
                self.assertIsNotNone(queued_raw)

                # 2. Online event triggers automatic replay -> transitions card to .is-synced
                page.evaluate(
                    """() => {
                        Object.defineProperty(navigator, 'onLine', {
                            configurable: true,
                            get: () => true,
                        });
                        window.dispatchEvent(new Event('online'));
                    }"""
                )
                page.wait_for_function(
                    """() => {
                        const el = document.getElementById('fa-modal-daily-lb');
                        return Boolean(el && el.classList.contains('is-synced'));
                    }""",
                    timeout=10000,
                )
                self.assertIn(expected_synced, lb_card.inner_text())
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('fa_daily_lb_sync_queue_v1')")
                )

                # 3. Online HTTP 500 failure -> falls back to pending card with Retry, then succeeds
                backend.post_status = 500
                page.evaluate(
                    """async () => {
                        const modal = new window.FootyUI.FootyModal({
                            modalId: 'result-modal',
                            iconId: 'modal-icon',
                            titleId: 'modal-title',
                            messageId: 'modal-message',
                            scoreId: 'modal-score',
                            streakId: 'modal-streak',
                        });
                        await modal.show({
                            gameId: 'passport_fc',
                            puzzleNum: 100,
                            won: true,
                            score: 5,
                            maxScore: 6,
                            streak: 4,
                            isRestore: false,
                        });
                    }"""
                )
                page.wait_for_function(
                    """() => {
                        const el = document.getElementById('fa-modal-daily-lb');
                        return Boolean(
                            el &&
                            el.classList.contains('is-pending') &&
                            el.getAttribute('data-lb-sync-state') === 'failed'
                        );
                    }""",
                    timeout=10000,
                )
                backend.post_status = 200
                if secondary_drawer.count() > 0 and not secondary_drawer.evaluate("el => el.open"):
                    page.locator("#fa-modal-secondary-summary").click()
                lb_card.locator(".fa-modal-lb-retry-btn").click()
                page.wait_for_function(
                    """() => {
                        const el = document.getElementById('fa-modal-daily-lb');
                        return Boolean(el && el.classList.contains('is-synced'));
                    }""",
                    timeout=10000,
                )
                self.assertIn(expected_synced, lb_card.inner_text())
                self.assert_no_page_errors(guard, context=f"offline sync queue {route}")

    def test_private_league_action_specific_errors_and_deeplink_retry_en_and_es(self) -> None:
        """Create, Join, Leave, Private Standings, and Deep-Link Preview show action-specific EN/ES errors and Retry recovery."""
        cases = [
            {
                "lang": "en",
                "route": "/",
                "global_error": "Could not load global standings right now.",
                "create_error": "Could not create your private league right now. Check your connection and try again.",
                "join_error": "Could not join this league right now. Check your connection and try again.",
                "leave_error": "Could not leave this league right now. Please try again.",
                "private_standings_error": "Could not load league standings right now.",
                "preview_error": "Could not load this league invite right now. Check your connection and try again.",
                "retry_label": "Retry",
            },
            {
                "lang": "es",
                "route": "/es/",
                "global_error": "No se pudo cargar la clasificación global ahora mismo.",
                "create_error": "No se pudo crear tu liga privada ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
                "join_error": "No se pudo unir a esta liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
                "leave_error": "No se pudo salir de esta liga ahora mismo. Inténtalo de nuevo.",
                "private_standings_error": "No se pudo cargar la clasificación de esta liga ahora mismo.",
                "preview_error": "No se pudo cargar esta invitación de liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
                "retry_label": "Reintentar",
            },
        ]

        for case in cases:
            with self.subTest(lang=case["lang"]):
                backend = _MockLeaderboardBackend()
                backend.add_league("ERR500", "Sunday XI", member_count=4)
                backend.post_status = 500
                page, guard = self._open_page_with_backend(
                    backend,
                    allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN],
                )

                # 1. Create League & Join League HTTP 500 errors
                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.openDailyLeaderboardModal)",
                    timeout=10000,
                )
                page.evaluate("() => window.FootyUI.openDailyLeaderboardModal({ view: 'manage' })")
                page.locator("#fa-lb-create-league-form").wait_for(state="visible", timeout=10000)

                page.locator("#fa-lb-create-name").fill("Weekend XI")
                page.locator("#fa-lb-create-nick").fill("Tester")
                page.locator("#fa-lb-create-league-form button[type='submit']").click()
                create_fb = page.locator("#fa-lb-create-feedback.is-error")
                create_fb.wait_for(state="visible", timeout=10000)
                self.assertIn(case["create_error"], create_fb.inner_text())
                self.assertNotIn(case["global_error"], create_fb.inner_text())

                page.locator("#fa-lb-join-code").fill("ERR500")
                page.locator("#fa-lb-join-nick").fill("Tester")
                page.locator("#fa-lb-join-league-form button[type='submit']").click()
                join_fb = page.locator("#fa-lb-join-feedback.is-error")
                join_fb.wait_for(state="visible", timeout=10000)
                self.assertIn(case["join_error"], join_fb.inner_text())
                self.assertNotIn(case["global_error"], join_fb.inner_text())

                # 2. Private Standings load failure & Leave League HTTP 500 error
                page.evaluate(
                    """() => {
                        localStorage.setItem(
                            'fa_private_leagues_v1',
                            JSON.stringify([{ code: 'ERR500', name: 'Sunday XI', joinedAt: Date.now() }])
                        );
                        window.FootyUI.openDailyLeaderboardModal({ view: 'standings' });
                    }"""
                )
                scope_pill = page.locator('#fa-lb-modal-scope-bar [data-lb-scope="ERR500"]')
                scope_pill.wait_for(state="visible", timeout=5000)
                backend.get_failures_remaining = 5
                backend.get_failure_http_status = 500
                scope_pill.click()
                modal_err = page.locator("#fa-lb-modal-body .fa-lb-status-text--error")
                modal_err.wait_for(state="visible", timeout=10000)
                backend.get_failures_remaining = 0
                self.assertIn(case["private_standings_error"], modal_err.inner_text())
                self.assertNotIn(case["global_error"], modal_err.inner_text())

                # Trigger Leave League -> confirm -> HTTP 500
                page.locator('[data-lb-action="prompt-leave-league"]').click()
                confirm_leave_btn = page.locator('[data-lb-action="confirm-leave-league"]')
                confirm_leave_btn.wait_for(state="visible", timeout=5000)
                confirm_leave_btn.click()
                leave_fb = page.locator(".fa-lb-invite-feedback.fa-lb-invite-feedback--error")
                leave_fb.wait_for(state="visible", timeout=10000)
                self.assertIn(case["leave_error"], leave_fb.inner_text())
                self.assertNotIn(case["global_error"], leave_fb.inner_text())

                # 3. Invite Deep-Link preview HTTP 500 -> action-specific copy + Retry recovery
                dl_backend = _MockLeaderboardBackend()
                dl_backend.add_league("ERR500", "Sunday XI", member_count=4)
                dl_backend.get_failures_remaining = 99
                dl_backend.get_failure_http_status = 500
                dl_page, dl_guard = self._open_page_with_backend(
                    dl_backend,
                    allowed_console_errors=[_HTTP_500_CONSOLE_PATTERN],
                )
                dl_page.goto(
                    self.url_for(f"{case['route']}?league=ERR500"),
                    wait_until="domcontentloaded",
                )
                dl_card = dl_page.locator(".fa-lb-deeplink-card")
                dl_card.wait_for(state="visible", timeout=10000)
                dl_err = dl_page.locator("#fa-lb-deeplink-preview-error .fa-lb-status-text--error")
                dl_err.wait_for(state="visible", timeout=10000)
                self.assertIn(case["preview_error"], dl_err.inner_text())
                self.assertNotIn(case["global_error"], dl_err.inner_text())

                retry_btn = dl_page.locator('[data-lb-action="retry-deeplink-preview"]')
                retry_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(retry_btn.inner_text().strip(), case["retry_label"])
                self.assertEqual(dl_card.locator('[data-lb-action="back-to-standings"]').count(), 1)

                # Click Retry -> backend succeeds -> error clears and league name renders
                dl_backend.get_failures_remaining = 0
                retry_btn.click()
                dl_page.wait_for_function(
                    """() => {
                        const h = document.querySelector('#fa-lb-deeplink-join-form .fa-lb-manage-title');
                        const errSlot = document.getElementById('fa-lb-deeplink-preview-error');
                        return Boolean(
                            h &&
                            h.textContent.includes('Sunday XI') &&
                            errSlot &&
                            errSlot.classList.contains('hidden')
                        );
                    }""",
                    timeout=10000,
                )
                self.assert_no_page_errors(guard, context=f"private league errors {case['lang']}")
                self.assert_no_page_errors(dl_guard, context=f"deeplink retry {case['lang']}")

    def test_private_league_h2h_tab_expansion_keyboard_rematch_and_scope_reset_en_and_es(
        self,
    ) -> None:
        """Verify #fa-lb-tab-h2h visibility, click/keyboard rival expansion, rematch navigation, and global scope reset in EN & ES."""
        h2h_rivals = [
            {
                "nickname": "FalseNine",
                "wins": 3,
                "draws": 1,
                "losses": 1,
                "sharedGames": 5,
                "netPoints": 45,
                "games": [
                    {
                        "gameId": "top_transfers",
                        "utcDate": "2026-12-31",
                        "myPoints": 90,
                        "rivalPoints": 70,
                        "outcome": "win",
                    },
                    {
                        "gameId": "played_with",
                        "utcDate": "2026-12-30",
                        "myPoints": 60,
                        "rivalPoints": 80,
                        "outcome": "loss",
                    },
                ],
            },
            {
                "nickname": "Libero08",
                "wins": 2,
                "draws": 0,
                "losses": 1,
                "sharedGames": 3,
                "netPoints": 30,
                "games": [
                    {
                        "gameId": "player_chain",
                        "utcDate": "2026-12-31",
                        "myPoints": 100,
                        "rivalPoints": 70,
                        "outcome": "win",
                    },
                ],
            },
        ]

        cases = [
            {
                "lang": "en",
                "route": "/",
                "h2h_tab_label": "Head-to-Head",
                "summary_fragment": "5W - 1D - 2L",
                "you_vs_fragment": "You 90 vs 70",
                "rematch_label": "Rematch FalseNine",
                "expected_rematch_path": "/games/top_transfers.html?mode=open-challenge",
            },
            {
                "lang": "es",
                "route": "/es/",
                "h2h_tab_label": "Cara a cara",
                "summary_fragment": "5V - 1E - 2D",
                "you_vs_fragment": "Tú 90 vs 70",
                "rematch_label": "Revancha vs FalseNine",
                "expected_rematch_path": "/es/games/top_transfers.html?mode=open-challenge",
            },
        ]

        for case in cases:
            with self.subTest(lang=case["lang"]):
                backend = _MockLeaderboardBackend()
                backend.add_league(
                    "H2H777",
                    "Sunday 5-a-Side",
                    member_count=6,
                    me_weekly={
                        "rank": 1,
                        "nickname": "GoalPoacher",
                        "gamesCompleted": 14,
                        "totalPoints": 1180,
                    },
                    head_to_head=h2h_rivals,
                )
                init_script = """
                localStorage.setItem('fa_daily_lb_nickname', 'GoalPoacher');
                localStorage.setItem(
                  'fa_private_leagues_v1',
                  JSON.stringify([{ code: 'H2H777', name: 'Sunday 5-a-Side', joinedAt: Date.now() }])
                );
                """
                page, guard = self._open_page_with_backend(backend, extra_init_script=init_script)

                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                section = page.locator("#fa-daily-leaderboard-section")
                section.wait_for(state="visible", timeout=10000)
                section.scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # 1. Global scope: #fa-lb-tab-h2h stays hidden
                h2h_tab = page.locator("#fa-lb-tab-h2h")
                self.assertFalse(h2h_tab.is_visible())
                self.assertTrue(
                    h2h_tab.evaluate("el => el.hidden && el.classList.contains('hidden')")
                )

                # 2. Switch to Private League scope -> #fa-lb-tab-h2h appears
                league_pill = page.locator('#fa-lb-scope-bar [data-lb-scope="H2H777"]')
                league_pill.wait_for(state="visible", timeout=5000)
                league_pill.click()
                h2h_tab.wait_for(state="visible", timeout=5000)
                self.assertEqual(h2h_tab.inner_text().strip(), case["h2h_tab_label"])

                # 3. Click #fa-lb-tab-h2h -> loads .fa-lb-h2h-table rows
                h2h_tab.click()
                h2h_table = page.locator("#fa-lb-preview-table-wrap .fa-lb-h2h-table")
                h2h_table.wait_for(state="visible", timeout=10000)
                self.assertIn(
                    case["summary_fragment"],
                    page.locator("#fa-lb-preview-table-wrap .fa-lb-h2h-summary").inner_text(),
                )
                rival_rows = h2h_table.locator("tbody tr.fa-lb-h2h-row")
                self.assertEqual(rival_rows.count(), 2)
                self.assertEqual(h2h_table.locator(".fa-lb-h2h-detail-row").count(), 0)

                # 4. Expand rival row via click on toggle button inside tr.fa-lb-h2h-row
                first_toggle = h2h_table.locator(
                    'tr.fa-lb-h2h-row button[data-lb-h2h-toggle="FalseNine"]'
                )
                first_toggle.click()
                detail_row = h2h_table.locator("tr.fa-lb-h2h-detail-row")
                detail_row.wait_for(state="visible", timeout=5000)
                self.assertEqual(first_toggle.get_attribute("aria-expanded"), "true")
                self.assertEqual(detail_row.locator(".fa-lb-h2h-game-item").count(), 2)
                self.assertIn(case["you_vs_fragment"], detail_row.inner_text())

                # 5. Collapse via keyboard Space, then expand second rival via keyboard Enter
                first_toggle.focus()
                page.keyboard.press("Space")
                self.assertEqual(h2h_table.locator("tr.fa-lb-h2h-detail-row").count(), 0)
                self.assertEqual(first_toggle.get_attribute("aria-expanded"), "false")

                second_toggle = h2h_table.locator(
                    'tr.fa-lb-h2h-row button[data-lb-h2h-toggle="Libero08"]'
                )
                second_toggle.focus()
                page.keyboard.press("Enter")
                detail_row.wait_for(state="visible", timeout=5000)
                self.assertEqual(second_toggle.get_attribute("aria-expanded"), "true")
                self.assertEqual(detail_row.locator(".fa-lb-h2h-game-item").count(), 1)
                self.assertIn("100", detail_row.inner_text())

                # 6. Switching from private H2H back to Global resets period to daily & hides #fa-lb-tab-h2h
                page.locator('#fa-lb-scope-bar [data-lb-scope="global"]').click()
                page.wait_for_function(
                    """() => {
                        const h2h = document.getElementById('fa-lb-tab-h2h');
                        const daily = document.getElementById('fa-lb-tab-daily');
                        return Boolean(
                            h2h && h2h.hidden &&
                            daily && daily.getAttribute('aria-selected') === 'true'
                        );
                    }""",
                    timeout=5000,
                )
                self.assertFalse(h2h_tab.is_visible())

                # 7. Switch back to league H2H, expand FalseNine, and verify rematch navigation URL
                league_pill.click()
                h2h_tab.wait_for(state="visible", timeout=5000)
                h2h_tab.click()
                h2h_table.wait_for(state="visible", timeout=5000)
                h2h_table.locator('tr.fa-lb-h2h-row button[data-lb-h2h-toggle="FalseNine"]').click()
                rematch_btn = h2h_table.locator(".fa-lb-h2h-rematch-btn")
                rematch_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(rematch_btn.inner_text().strip(), case["rematch_label"])

                navigated_urls: list[str] = []

                def _intercept_rematch(route: Route) -> None:
                    navigated_urls.append(route.request.url)
                    route.fulfill(
                        status=200,
                        content_type="text/html; charset=utf-8",
                        body="<!doctype html><html><head><title>Rematch</title></head><body>ok</body></html>",
                    )

                page.route("**/games/*.html?mode=open-challenge", _intercept_rematch)
                rematch_btn.click()
                page.wait_for_url(f"**{case['expected_rematch_path']}", timeout=5000)
                self.assertTrue(navigated_urls, "Expected rematch navigation request")
                parsed = urlparse(navigated_urls[-1])
                self.assertEqual(
                    f"{parsed.path}?{parsed.query}",
                    case["expected_rematch_path"],
                )
                self.assert_no_page_errors(guard, context=f"private_league_h2h_{case['lang']}")

    def test_private_league_h2h_empty_states_and_modal_search_en_and_es(self) -> None:
        """Verify lb_h2h_empty, lb_h2h_no_me, and modal #fa-lb-modal-tab-h2h search filtering in EN & ES."""
        cases = [
            {
                "lang": "en",
                "route": "/",
                "empty_with_me": "Play the same daily puzzles as your league friends this week to build your Head-to-Head rivalry record.",
                "empty_no_me": "Save a nickname and complete a puzzle to track Head-to-Head records against your league.",
                "no_search_results": "No players match your search.",
            },
            {
                "lang": "es",
                "route": "/es/",
                "empty_with_me": "Juega los mismos retos diarios que tus amigos de liga esta semana para ver tu cara a cara.",
                "empty_no_me": "Guarda tu apodo y completa un reto para seguir tu historial cara a cara.",
                "no_search_results": "Ningún jugador coincide con tu búsqueda.",
            },
        ]

        for case in cases:
            with self.subTest(lang=case["lang"]):
                backend = _MockLeaderboardBackend()
                backend.add_league(
                    "EMPTY1",
                    "Quiet XI",
                    member_count=2,
                    me_weekly={
                        "rank": 1,
                        "nickname": "GoalPoacher",
                        "gamesCompleted": 4,
                        "totalPoints": 340,
                    },
                    head_to_head=[],
                )
                backend.add_league(
                    "NOME02",
                    "Guest XI",
                    member_count=2,
                    me_weekly=None,
                    head_to_head=[],
                )
                backend.add_league(
                    "SRCH03",
                    "Rivalry XI",
                    member_count=4,
                    me_weekly={
                        "rank": 1,
                        "nickname": "GoalPoacher",
                        "gamesCompleted": 10,
                        "totalPoints": 920,
                    },
                    head_to_head=[
                        {
                            "nickname": "FalseNine",
                            "wins": 2,
                            "draws": 0,
                            "losses": 1,
                            "sharedGames": 3,
                            "netPoints": 35,
                            "games": [
                                {
                                    "gameId": "top_transfers",
                                    "utcDate": "2026-12-31",
                                    "myPoints": 90,
                                    "rivalPoints": 75,
                                    "outcome": "win",
                                }
                            ],
                        },
                        {
                            "nickname": "WingBackPro",
                            "wins": 1,
                            "draws": 1,
                            "losses": 2,
                            "sharedGames": 4,
                            "netPoints": -15,
                            "games": [
                                {
                                    "gameId": "played_with",
                                    "utcDate": "2026-12-31",
                                    "myPoints": 65,
                                    "rivalPoints": 80,
                                    "outcome": "loss",
                                }
                            ],
                        },
                    ],
                )
                init_script = """
                localStorage.setItem(
                  'fa_private_leagues_v1',
                  JSON.stringify([
                    { code: 'EMPTY1', name: 'Quiet XI', joinedAt: Date.now() },
                    { code: 'NOME02', name: 'Guest XI', joinedAt: Date.now() },
                    { code: 'SRCH03', name: 'Rivalry XI', joinedAt: Date.now() }
                  ])
                );
                """
                page, guard = self._open_page_with_backend(backend, extra_init_script=init_script)
                page.goto(self.url_for(case["route"]), wait_until="domcontentloaded")
                section = page.locator("#fa-daily-leaderboard-section")
                section.wait_for(state="visible", timeout=10000)
                section.scroll_into_view_if_needed()
                page.locator("#fa-lb-preview-table-wrap").wait_for(state="visible", timeout=10000)

                # 1. Empty H2H with `me` -> lb_h2h_empty copy
                page.locator('#fa-lb-scope-bar [data-lb-scope="EMPTY1"]').click()
                page.locator("#fa-lb-tab-h2h").wait_for(state="visible", timeout=5000)
                page.locator("#fa-lb-tab-h2h").click()
                page.wait_for_function(
                    """(expected) => {
                        const el = document.querySelector('#fa-lb-preview-status .fa-lb-status-text');
                        return Boolean(el && el.textContent.trim() === expected);
                    }""",
                    arg=case["empty_with_me"],
                    timeout=5000,
                )

                # 2. Empty H2H without `me` -> lb_h2h_no_me copy
                page.locator('#fa-lb-scope-bar [data-lb-scope="NOME02"]').click()
                page.wait_for_function(
                    """(expected) => {
                        const el = document.querySelector('#fa-lb-preview-status .fa-lb-status-text');
                        return Boolean(el && el.textContent.trim() === expected);
                    }""",
                    arg=case["empty_no_me"],
                    timeout=5000,
                )

                # 3. Modal #fa-lb-modal-tab-h2h search filtering
                page.locator('#fa-lb-scope-bar [data-lb-scope="SRCH03"]').click()
                page.locator("#fa-lb-preview-table-wrap .fa-lb-h2h-table").wait_for(
                    state="visible", timeout=5000
                )
                page.locator('#fa-lb-personal-bar [data-lb-action="open-modal"]').click()
                modal = page.locator("#fa-daily-leaderboard-modal")
                modal.wait_for(state="visible", timeout=5000)

                modal_h2h_tab = page.locator("#fa-lb-modal-tab-h2h")
                modal_h2h_tab.wait_for(state="visible", timeout=5000)
                modal_h2h_tab.click()
                modal_rows = page.locator(
                    "#fa-lb-modal-body .fa-lb-h2h-table tbody tr.fa-lb-h2h-row"
                )
                modal_rows.first.wait_for(state="visible", timeout=5000)
                self.assertEqual(modal_rows.count(), 2)

                search_input = page.locator("#fa-lb-search-input")
                search_input.fill("wingback")
                page.wait_for_function(
                    """() => document.querySelectorAll('#fa-lb-modal-body .fa-lb-h2h-table tbody tr.fa-lb-h2h-row').length === 1""",
                    timeout=5000,
                )
                self.assertIn("WingBackPro", modal_rows.first.inner_text())

                # Non-matching query shows localized no-results message
                search_input.fill("NoSuchRival999")
                empty_search = page.locator(
                    "#fa-lb-modal-body .fa-lb-modal-empty .fa-lb-status-text"
                )
                empty_search.wait_for(state="visible", timeout=5000)
                self.assertEqual(empty_search.inner_text().strip(), case["no_search_results"])

                # Clearing search restores all rivals
                search_input.fill("")
                page.wait_for_function(
                    """() => document.querySelectorAll('#fa-lb-modal-body .fa-lb-h2h-table tbody tr.fa-lb-h2h-row').length === 2""",
                    timeout=5000,
                )

                self.assert_no_page_errors(
                    guard, context=f"private_league_h2h_empty_and_search_{case['lang']}"
                )


if __name__ == "__main__":
    unittest.main()
