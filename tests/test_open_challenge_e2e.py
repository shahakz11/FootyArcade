"""Playwright E2E tests for multi-player Open Challenge flows (EN & ES).

Verifies real-browser Open Challenge UX across English (/games/...) and Spanish
(/es/games/...) routes using ``PlaywrightE2ETestCase`` with strict
``PageErrorGuard`` assertions and mocked GAS route interception:
- Header trigger (#fa-open-challenge-btn), Create modal validation, local fallback
  creation, and mocked GAS POST creation.
- Local league route URL preservation (league & p params alongside oc=<id>).
- ?oc= and #oc= join hydration, #fa-oc-join-form validation/submission, and
  end-game FootyModal.show() auto-submit into #fa-modal-open-challenge.
- Live leaderboard table (.fa-oc-table), deterministic rank ordering,
  #fa-oc-refresh-btn live updates, and bilingual HOST/YOU & ANFITRIÓN/TÚ badges.
- Returning-player reload dashboard with .fa-oc-returning-note and invalid /
  not-found ?oc= links rendering .fa-challenge-banner--invalid.
"""

from __future__ import annotations

import json
import os
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Page, Route

from tests._playwright_e2e_helpers import (
    PageErrorGuard,
    PlaywrightE2ETestCase,
    trigger_and_verify_scorecard_png_download,
)

MOCK_GAS_API_URL = "https://mock-gas.playmaker.test/exec"
MOCK_GAS_ROUTE_PATTERN = "https://mock-gas.playmaker.test/**"
PROD_TELEMETRY_ORIGIN = "https://playmaker.best"

_SUPPRESS_MODALS_INIT_SCRIPT = """
localStorage.setItem('playmaker_cookie_consent', 'denied');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
);
for (const gid of ['played_with', 'top_transfers', 'more_or_less', 'club_connect', 'teammates']) {
  localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
}
"""

_GRANT_ANALYTICS_CONSENT_SCRIPT = """
localStorage.setItem('playmaker_cookie_consent', 'granted');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({ essential: true, analytics: true, timestamp: Date.now() })
);
"""


class _MockOpenChallengeBackend:
    """In-memory Google Apps Script mock for deterministic Playwright route tests."""

    def __init__(self) -> None:
        self.rooms: dict[str, dict[str, Any]] = {}
        self.requests: list[dict[str, Any]] = []
        self._counter = 0
        self.fail_submit: bool = False
        self.submit_failures_remaining: int = 0
        self.fail_submit_message: str = "Server busy, please retry"
        self.rate_limit_create: dict[str, Any] | None = None
        self.rate_limit_get: dict[str, Any] | None = None

    def seed_room(self, room: dict[str, Any]) -> dict[str, Any]:
        self.rooms[room["id"]] = room
        return room

    @staticmethod
    def _sanitize_room(room: dict[str, Any], caller_pid: str) -> dict[str, Any]:
        creator_pid = str(room.get("creatorParticipantId") or "")
        sanitized_entries = []
        for entry in room.get("entries") or []:
            entry_pid = str(entry.get("participantId") or "")
            sanitized_entry = {k: v for k, v in entry.items() if k != "participantId"}
            sanitized_entry["isMe"] = bool(caller_pid and entry_pid and entry_pid == caller_pid)
            sanitized_entry["isHost"] = bool(creator_pid and entry_pid and entry_pid == creator_pid)
            sanitized_entries.append(sanitized_entry)
        sanitized = {
            k: v
            for k, v in room.items()
            if k not in ("creatorParticipantId", "entries", "seriesSummary")
        }
        sanitized["isCreator"] = bool(caller_pid and creator_pid and caller_pid == creator_pid)
        sanitized["entries"] = sanitized_entries
        raw_series = room.get("seriesSummary")
        if isinstance(raw_series, dict):
            sanitized_series = {k: v for k, v in raw_series.items() if k != "participants"}
            raw_participants = raw_series.get("participants")
            if isinstance(raw_participants, list):
                sanitized_participants = []
                for p in raw_participants:
                    p_pid = str(p.get("participantId") or "")
                    sanitized_p = {k: v for k, v in p.items() if k != "participantId"}
                    if p_pid:
                        sanitized_p["isMe"] = bool(caller_pid and p_pid == caller_pid)
                    else:
                        sanitized_p["isMe"] = bool(p.get("isMe", False))
                    sanitized_participants.append(sanitized_p)
                sanitized_series["participants"] = sanitized_participants
            sanitized["seriesSummary"] = sanitized_series
        return sanitized

    def handle_route(self, route: Route) -> None:
        request = route.request
        method = request.method.upper()
        parsed = urlparse(request.url)
        query = parse_qs(parsed.query)

        if method == "GET":
            action = (query.get("action") or [""])[0]
            challenge_id = (query.get("id") or [""])[0].strip().lower()
            caller_pid = (query.get("participantId") or [""])[0].strip()
            self.requests.append(
                {
                    "method": "GET",
                    "action": action,
                    "id": challenge_id,
                    "participantId": caller_pid,
                }
            )
            if action == "get_open_challenge":
                if self.rate_limit_get:
                    self._fulfill_configured_error(route, self.rate_limit_get)
                    return
                room = self.rooms.get(challenge_id)
                if room:
                    self._fulfill_json(
                        route,
                        {
                            "status": "success",
                            "challenge": self._sanitize_room(room, caller_pid),
                        },
                    )
                else:
                    self._fulfill_json(
                        route, {"status": "not_found", "message": "Challenge not found"}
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

            if req_type == "create_open_challenge":
                if self.rate_limit_create:
                    self._fulfill_configured_error(route, self.rate_limit_create)
                    return
                self._counter += 1
                challenge_id = f"oc_mock{self._counter:04d}"
                entries = [payload["initialEntry"]] if payload.get("initialEntry") else []
                creator_pid = str(payload.get("participantId") or "")
                parent_id = str(payload.get("parentChallengeId") or "").strip().lower()
                room = {
                    "id": challenge_id,
                    "createdAt": "2026-12-23T10:00:00Z",
                    "gameId": payload.get("gameId", ""),
                    "puzzleNum": int(payload.get("puzzleNum") or 0),
                    "leagueSlug": payload.get("leagueSlug", ""),
                    "creatorName": payload.get("creatorName", ""),
                    "creatorParticipantId": creator_pid,
                    "puzzleUrl": payload.get("puzzleUrl", ""),
                    "lang": payload.get("lang", "en"),
                    "entries": entries,
                }
                if parent_id:
                    room["parentChallengeId"] = parent_id
                    parent_room = self.rooms.get(parent_id)
                    if parent_room and not parent_room.get("nextChallengeId"):
                        parent_room["nextChallengeId"] = challenge_id
                self.rooms[challenge_id] = room
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "challenge": self._sanitize_room(room, creator_pid),
                    },
                )
                return

            if req_type == "submit_open_challenge_entry":
                if self.fail_submit or self.submit_failures_remaining > 0:
                    if self.submit_failures_remaining > 0:
                        self.submit_failures_remaining -= 1
                    self._fulfill_json(
                        route, {"status": "error", "message": self.fail_submit_message}
                    )
                    return
                challenge_id = str(payload.get("challengeId") or "").strip().lower()
                room = self.rooms.get(challenge_id)
                if not room:
                    self._fulfill_json(
                        route, {"status": "not_found", "message": "Challenge not found"}
                    )
                    return
                participant_id = str(payload.get("participantId") or "")
                entries = room.setdefault("entries", [])
                duplicate = any(e.get("participantId") == participant_id for e in entries)
                if not duplicate:
                    entry = {
                        "participantId": participant_id,
                        "playerName": payload.get("playerName", ""),
                        "score": int(payload.get("score", 0)),
                        "maxScore": int(payload.get("maxScore", 10)),
                        "lives": int(payload.get("lives", 0)),
                        "outcome": payload.get("outcome", "win"),
                        "submittedAt": payload.get("submittedAt", "2026-12-23T10:05:00Z"),
                    }
                    if payload.get("solveTimeSec") is not None:
                        entry["solveTimeSec"] = int(payload["solveTimeSec"])
                    if payload.get("rarityScore") is not None:
                        entry["rarityScore"] = int(payload["rarityScore"])
                    entries.append(entry)
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "duplicate": duplicate,
                        "challenge": self._sanitize_room(room, participant_id),
                    },
                )
                return

        self._fulfill_json(route, {"status": "error", "message": "Unsupported mock request"})

    def _fulfill_configured_error(self, route: Route, cfg: dict[str, Any]) -> None:
        status_code = int(cfg.get("status_code", 200))
        if cfg.get("malformed"):
            route.fulfill(
                status=status_code,
                content_type="text/html; charset=utf-8",
                headers={"Access-Control-Allow-Origin": "*"},
                body="<html><body>Too Many Requests</body></html>",
            )
            return
        if status_code >= 500:
            self._fulfill_json(
                route,
                {"status": "error", "message": "Internal Server Error"},
                status=status_code,
            )
            return
        self._fulfill_json(
            route,
            {
                "status": "rate_limited",
                "retryAfterSec": int(cfg.get("retry_after_sec", 37)),
                "message": "Too many requests",
            },
            status=status_code,
        )

    @staticmethod
    def _fulfill_json(route: Route, body: dict[str, Any], *, status: int = 200) -> None:
        route.fulfill(
            status=status,
            content_type="application/json; charset=utf-8",
            headers={"Access-Control-Allow-Origin": "*"},
            body=json.dumps(body),
        )


class TestOpenChallengeE2E(PlaywrightE2ETestCase):
    """Real-browser Chromium E2E suite for Open Challenge flows."""

    def _open_oc_page(
        self,
        *,
        backend: _MockOpenChallengeBackend | None = None,
        extra_init_script: str = "",
        accept_downloads: bool = False,
        allowed_console_errors: list[str] | None = None,
    ) -> tuple[Page, PageErrorGuard]:
        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800},
            accept_downloads=accept_downloads,
            allowed_console_errors=allowed_console_errors,
        )
        init_parts = [_SUPPRESS_MODALS_INIT_SCRIPT]
        if backend is not None:
            init_parts.append(
                f"window.__FA_OPEN_CHALLENGE_API_URL = {json.dumps(MOCK_GAS_API_URL)};"
            )
            page.route(MOCK_GAS_ROUTE_PATTERN, backend.handle_route)
        if extra_init_script:
            init_parts.append(extra_init_script)
        page.add_init_script("\n".join(init_parts))
        return page, guard

    def _open_telemetry_oc_page(
        self,
        *,
        backend: _MockOpenChallengeBackend,
        extra_init_script: str = "",
    ) -> tuple[Page, PageErrorGuard]:
        """Open an offline page served on playmaker.best with analytics consent granted."""
        init_parts = [
            "window.__FA_DISABLE_WEBHOOK_DISPATCH__ = true;",
            _GRANT_ANALYTICS_CONSENT_SCRIPT,
        ]
        if extra_init_script:
            init_parts.append(extra_init_script)
        page, guard = self._open_oc_page(
            backend=backend,
            extra_init_script="\n".join(init_parts),
        )

        def _proxy_prod_origin(route: Route) -> None:
            parsed = urlparse(route.request.url)
            local_path = parsed.path or "/"
            local_url = f"{self.base_url}{local_path}"
            try:
                with urllib.request.urlopen(local_url, timeout=5) as resp:
                    content_type = resp.headers.get("Content-Type", "application/octet-stream")
                    body = resp.read()
                    route.fulfill(status=resp.status, content_type=content_type, body=body)
            except urllib.error.HTTPError as exc:
                route.fulfill(
                    status=exc.code,
                    content_type="text/plain; charset=utf-8",
                    body=str(exc).encode("utf-8"),
                )

        page.route(f"{PROD_TELEMETRY_ORIGIN}/**", _proxy_prod_origin)
        return page, guard

    @staticmethod
    def _read_datalayer_events(page: Page) -> list[dict[str, Any]]:
        """Return gtag('event', name, params) records pushed to window.dataLayer."""
        return page.evaluate(
            """
            () => Array.from(window.dataLayer || [])
              .map((entry) => Array.from(entry || []))
              .filter((entry) => entry[0] === 'event' && typeof entry[1] === 'string')
              .map((entry) => ({ name: entry[1], params: entry[2] || {} }))
            """
        )

    def _assert_no_live_gas_telemetry(
        self, page: Page, guard: PageErrorGuard, context: str
    ) -> None:
        """Assert zero analytics requests or sendBeacon calls targeted script.google.com."""
        gas_telemetry_requests = [
            url
            for url in guard.blocked_external_requests
            if "script.google.com" in url
            and "action=get_daily_benchmarks" not in url
            and "action=giphy_search" not in url
        ]
        blocked_beacons = page.evaluate(
            "() => Array.isArray(window.__FA_E2E_BLOCKED_BEACONS__) ? window.__FA_E2E_BLOCKED_BEACONS__.slice() : []"
        )
        gas_beacons = [url for url in blocked_beacons if "script.google.com" in str(url)]
        benchmark_errors = [
            e
            for e in self._read_datalayer_events(page)
            if e["name"] == "community_benchmark_fetch_error"
        ]
        self.assertEqual(
            gas_telemetry_requests,
            [],
            f"[{context}] Unexpected outbound analytics requests to script.google.com: {gas_telemetry_requests}",
        )
        self.assertEqual(
            gas_beacons,
            [],
            f"[{context}] Unexpected navigator.sendBeacon calls to script.google.com: {gas_beacons}",
        )
        self.assertEqual(
            benchmark_errors,
            [],
            f"[{context}] Unexpected community_benchmark_fetch_error events: {benchmark_errors}",
        )

    def _show_endgame_modal(
        self,
        page: Page,
        *,
        score: int,
        max_score: int,
        lives: int,
        won: bool,
        outcome: str,
        solve_time_sec: int = 42,
    ) -> None:
        page.evaluate(
            """
            ({ score, maxScore, lives, won, outcome, solveTimeSec }) => {
              const meta = window.FootyUI.getActiveGameMetadata();
              const modal = new window.FootyUI.FootyModal({});
              modal.show({
                gameId: meta.gameId,
                puzzleNum: meta.puzzleNum,
                won,
                outcome,
                score,
                maxScore,
                lives,
                initialLives: 5,
                solveTimeSec,
                streak: won ? 1 : 0,
                skipConfetti: true,
              });
            }
            """,
            {
                "score": score,
                "maxScore": max_score,
                "lives": lives,
                "won": won,
                "outcome": outcome,
                "solveTimeSec": solve_time_sec,
            },
        )

    def test_create_modal_validation_and_sync_error_retry_en_and_es(self) -> None:
        """Verify EN/ES Create modal validation, explicit sync error with no localOnly fallback, and retry."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "Alex",
                "Please enter your name",
                "Couldn't create your Open Challenge right now",
                "Try Again",
                "Open Challenge",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "Sofía",
                "Escribe tu nombre",
                "No pudimos crear tu Reto Abierto ahora mismo",
                "Reintentar",
                "Reto Abierto",
            ),
        ]

        for (
            lang,
            route_path,
            player_name,
            expected_name_err,
            expected_sync_err,
            expected_retry_cta,
            expected_banner,
        ) in cases:
            with self.subTest(lang=lang, route=route_path):
                backend = _MockOpenChallengeBackend()
                fail_state = {"fail": True}

                def _flaky_route(route: Route) -> None:
                    if fail_state["fail"]:
                        backend._fulfill_json(
                            route, {"status": "error", "message": "Service unavailable"}
                        )
                        return
                    backend.handle_route(route)

                page, guard = self._open_oc_page(
                    extra_init_script=f"window.__FA_OPEN_CHALLENGE_API_URL = {json.dumps(MOCK_GAS_API_URL)};"
                )
                page.route(MOCK_GAS_ROUTE_PATTERN, _flaky_route)
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")

                trigger = page.locator("#fa-open-challenge-btn")
                trigger.wait_for(state="visible", timeout=5000)
                trigger.click()

                modal = page.locator("#fa-open-challenge-modal")
                modal.wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)

                # Empty-name validation
                name_input = page.locator("#fa-oc-name-input")
                name_input.fill("   ")
                page.locator("#fa-oc-submit-create-btn").click()

                err_el = page.locator("#fa-oc-form-error")
                err_el.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_name_err, err_el.inner_text())

                # Backend 500 -> inline alert, no localOnly storage, name intact, retry button enabled
                name_input.fill(player_name)
                submit_btn = page.locator("#fa-oc-submit-create-btn")
                submit_btn.click()

                page.wait_for_function(
                    """
                    (expected) => {
                      const el = document.getElementById('fa-oc-form-error');
                      return Boolean(el && !el.classList.contains('hidden') && el.textContent.includes(expected));
                    }
                    """,
                    arg=expected_sync_err,
                    timeout=5000,
                )
                self.assertEqual(name_input.input_value(), player_name)
                self.assertFalse(submit_btn.is_disabled())
                self.assertIn(expected_retry_cta.lower(), submit_btn.inner_text().lower())
                self.assertEqual(page.locator("#fa-oc-share-url-input").count(), 0)

                cached_after_fail = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('fa_open_challenges_v1') || '{}')"
                )
                self.assertEqual(cached_after_fail, {})

                # Recover backend -> one-tap retry succeeds and renders dashboard + banner
                fail_state["fail"] = False
                submit_btn.click()

                share_input = page.locator("#fa-oc-share-url-input")
                share_input.wait_for(state="visible", timeout=5000)
                share_url = share_input.input_value()
                parsed = urlparse(share_url)
                params = parse_qs(parsed.query)
                self.assertIn("oc", params)
                self.assertEqual(params["oc"][0], "oc_mock0001")

                banner = page.locator("#fa-challenge-banner.fa-challenge-banner--open")
                banner.wait_for(state="visible", timeout=5000)
                banner_text = banner.inner_text()
                self.assertIn(expected_banner, banner_text)
                self.assertIn(player_name, banner_text)

                cached = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('fa_open_challenges_v1') || '{}')"
                )
                created_id = params["oc"][0]
                self.assertIn(created_id, cached)
                self.assertFalse(bool(cached[created_id].get("localOnly")))

                self.assert_no_page_errors(guard, context=f"create_retry_{lang}")

    def test_create_modal_mocked_gas_post_and_local_league_url_preservation(self) -> None:
        """Verify mocked GAS POST creation and local league/p URL preservation in EN & ES."""
        cases = [
            (
                "en",
                "/games/club_connect.html?league=premier-league&p=3",
                "premier-league",
                3,
                "Jordan",
            ),
            (
                "es",
                "/es/games/club_connect.html?league=la-liga&p=2",
                "la-liga",
                2,
                "Mateo",
            ),
        ]

        for lang, route_path, expected_league, expected_p, creator_name in cases:
            with self.subTest(lang=lang, route=route_path):
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_oc_page(backend=backend)
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")

                # Wait until league mode has hydrated active slug & puzzle number
                page.wait_for_function(
                    """
                    (slug) => Boolean(
                      window.FootyLeagueMode &&
                      window.FootyLeagueMode.active &&
                      window.FootyLeagueMode.active.slug === slug
                    )
                    """,
                    arg=expected_league,
                    timeout=10000,
                )

                trigger = page.locator("#fa-open-challenge-btn")
                trigger.wait_for(state="visible", timeout=5000)
                trigger.click()

                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-name-input").fill(creator_name)
                page.locator("#fa-oc-submit-create-btn").click()

                share_input = page.locator("#fa-oc-share-url-input")
                share_input.wait_for(state="visible", timeout=5000)
                share_url = share_input.input_value()

                post_reqs = [r for r in backend.requests if r["method"] == "POST"]
                self.assertEqual(len(post_reqs), 1)
                payload = post_reqs[0]["payload"]
                self.assertEqual(payload["type"], "create_open_challenge")
                self.assertEqual(payload["creatorName"], creator_name)
                self.assertEqual(payload["gameId"], "club_connect")
                self.assertEqual(payload["leagueSlug"], expected_league)
                self.assertEqual(payload["puzzleNum"], expected_p)

                parsed = urlparse(share_url)
                params = parse_qs(parsed.query)
                self.assertEqual(parsed.hostname, "127.0.0.1")
                self.assertEqual(params.get("league"), [expected_league])
                self.assertEqual(params.get("p"), [str(expected_p)])
                self.assertEqual(params.get("oc"), ["oc_mock0001"])
                self.assertNotIn("c", params)

                self.assert_no_page_errors(guard, context=f"create_gas_league_{lang}")

    def test_join_via_query_and_hash_and_endgame_auto_submit_en_and_es(self) -> None:
        """Verify ?oc= and #oc= join hydration, join form, and end-game auto-submit card."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "query",
                "oc_joinen01",
                "HostAlex",
                "Jamie",
                "Please enter your name",
                "Rank #1 of 2",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "hash",
                "oc_joines01",
                "HostCarlos",
                "Lucía",
                "Escribe tu nombre",
                "Puesto #1 de 2",
            ),
        ]

        for (
            lang,
            route_path,
            param_style,
            challenge_id,
            host_name,
            joiner_name,
            expected_err,
            expected_rank_copy,
        ) in cases:
            with self.subTest(lang=lang, param_style=param_style):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": host_name,
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": host_name,
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "win",
                                "solveTimeSec": 65,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            }
                        ],
                    }
                )

                page, guard = self._open_oc_page(backend=backend)
                sep = "?oc=" if param_style == "query" else "#oc="
                page.goto(
                    f"{self.url_for(route_path)}{sep}{challenge_id}", wait_until="domcontentloaded"
                )

                # Join modal hydrates automatically
                modal = page.locator("#fa-open-challenge-modal")
                modal.wait_for(state="visible", timeout=5000)
                join_form = page.locator("#fa-oc-join-form")
                join_form.wait_for(state="visible", timeout=5000)

                # Empty-name validation on join form
                join_input = page.locator("#fa-oc-join-name-input")
                join_input.fill("")
                page.locator("#fa-oc-join-submit-btn").click()
                err_el = page.locator("#fa-oc-form-error")
                err_el.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_err, err_el.inner_text())

                # Submit valid join name -> modal closes and banner stays visible
                join_input.fill(joiner_name)
                page.locator("#fa-oc-join-submit-btn").click()
                modal.wait_for(state="hidden", timeout=5000)
                page.locator("#fa-challenge-banner.fa-challenge-banner--open").wait_for(
                    state="visible", timeout=5000
                )

                # Trigger end-game modal -> auto-submits score & renders live rank
                self._show_endgame_modal(
                    page,
                    score=5,
                    max_score=5,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=38,
                )

                oc_card = page.locator("#fa-modal-open-challenge.is-active")
                oc_card.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    """
                    (expectedText) => {
                      const el = document.getElementById('fa-modal-open-challenge');
                      return Boolean(el && el.textContent && el.textContent.includes(expectedText));
                    }
                    """,
                    arg=expected_rank_copy,
                    timeout=5000,
                )

                submit_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST"
                    and r["payload"].get("type") == "submit_open_challenge_entry"
                ]
                self.assertEqual(len(submit_posts), 1)
                self.assertEqual(submit_posts[0]["payload"]["playerName"], joiner_name)
                self.assertEqual(submit_posts[0]["payload"]["score"], 5)

                self.assert_no_page_errors(guard, context=f"join_and_submit_{lang}")

    def test_live_leaderboard_rank_order_refresh_and_bilingual_badges(self) -> None:
        """Verify .fa-oc-table rank order, #fa-oc-refresh-btn, and HOST/YOU + ANFITRIÓN/TÚ badges."""
        cases = [
            ("en", "/games/played_with.html", "oc_boarden1", "HOST", "YOU"),
            ("es", "/es/games/played_with.html", "oc_boardes1", "ANFITRIÓN", "TÚ"),
        ]

        for lang, route_path, challenge_id, expected_host_badge, expected_you_badge in cases:
            with self.subTest(lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_me_1",
                                "playerName": "PlayerMe",
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "win",
                                "solveTimeSec": 70,
                                "submittedAt": "2026-12-23T09:10:00Z",
                            },
                            {
                                "participantId": "p_host_1",
                                "playerName": "HostPro",
                                "score": 5,
                                "maxScore": 5,
                                "lives": 4,
                                "outcome": "win",
                                "solveTimeSec": 55,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            },
                        ],
                    }
                )

                init_script = f"""
                localStorage.setItem('fa_oc_participant_id', 'p_me_1');
                localStorage.setItem(
                  'fa_oc_joined_{challenge_id}',
                  JSON.stringify({{
                    participantId: 'p_me_1',
                    playerName: 'PlayerMe',
                    isCreator: false,
                    submitted: true,
                    joinedAt: '2026-12-23T09:08:00Z'
                  }})
                );
                """
                page, guard = self._open_oc_page(backend=backend, extra_init_script=init_script)
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                table = page.locator(".fa-oc-table")
                table.wait_for(state="visible", timeout=5000)

                rows = page.locator(".fa-oc-table tbody tr")
                self.assertEqual(rows.count(), 2)
                self.assertEqual(
                    page.locator(".fa-oc-table tbody tr[data-participant-id]").count(),
                    0,
                    "Leaderboard rows must not expose data-participant-id",
                )
                get_reqs = [
                    r
                    for r in backend.requests
                    if r["method"] == "GET" and r["action"] == "get_open_challenge"
                ]
                self.assertTrue(get_reqs, "Expected get_open_challenge GET request")
                self.assertEqual(get_reqs[-1]["participantId"], "p_me_1")

                # Rank 1: HostPro with HOST / ANFITRIÓN badge
                self.assertIn("HostPro", rows.nth(0).inner_text())
                self.assertIn("🥇", rows.nth(0).locator(".fa-oc-cell-rank").inner_text())
                self.assertEqual(
                    rows.nth(0).locator(".fa-oc-pill--host").inner_text().strip(),
                    expected_host_badge,
                )

                # Rank 2: PlayerMe with is-current-player and YOU / TÚ badge
                self.assertIn("PlayerMe", rows.nth(1).inner_text())
                self.assertIn("🥈", rows.nth(1).locator(".fa-oc-cell-rank").inner_text())
                self.assertIn("is-current-player", rows.nth(1).get_attribute("class") or "")
                self.assertEqual(
                    rows.nth(1).locator(".fa-oc-pill--you").inner_text().strip(),
                    expected_you_badge,
                )

                # Add a faster/higher-lives rival to backend and click #fa-oc-refresh-btn
                backend.rooms[challenge_id]["entries"].append(
                    {
                        "participantId": "p_rival_1",
                        "playerName": "RivalAce",
                        "score": 5,
                        "maxScore": 5,
                        "lives": 5,
                        "outcome": "win",
                        "solveTimeSec": 30,
                        "submittedAt": "2026-12-23T09:12:00Z",
                    }
                )
                page.locator("#fa-oc-refresh-btn").click()
                page.wait_for_function(
                    "() => document.querySelectorAll('.fa-oc-table tbody tr').length === 3",
                    timeout=5000,
                )

                self.assertIn("RivalAce", rows.nth(0).inner_text())
                self.assertIn("🥇", rows.nth(0).locator(".fa-oc-cell-rank").inner_text())
                self.assertIn("HostPro", rows.nth(1).inner_text())
                self.assertEqual(
                    rows.nth(1).locator(".fa-oc-pill--host").inner_text().strip(),
                    expected_host_badge,
                )
                self.assertIn("PlayerMe", rows.nth(2).inner_text())
                self.assertEqual(
                    rows.nth(2).locator(".fa-oc-pill--you").inner_text().strip(),
                    expected_you_badge,
                )

                self.assert_no_page_errors(guard, context=f"leaderboard_refresh_{lang}")

    def test_returning_player_reload_and_invalid_not_found_banners_en_and_es(self) -> None:
        """Verify returning-player reload note and invalid/not-found banners in EN & ES."""
        # Part A: Returning player reload opens dashboard with .fa-oc-returning-note
        returning_cases = [
            ("en", "/games/played_with.html", "oc_reten001", "Sam", "Welcome back"),
            ("es", "/es/games/played_with.html", "oc_retes001", "Elena", "Bienvenido de nuevo"),
        ]

        for lang, route_path, challenge_id, player_name, expected_note in returning_cases:
            with self.subTest(part="returning_reload", lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": "HostOne",
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": "HostOne",
                                "score": 3,
                                "maxScore": 5,
                                "lives": 2,
                                "outcome": "partial",
                                "solveTimeSec": 80,
                                "submittedAt": "2026-12-23T09:02:00Z",
                            }
                        ],
                    }
                )

                page, guard = self._open_oc_page(backend=backend)
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                # Join & submit score
                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-join-name-input").fill(player_name)
                page.locator("#fa-oc-join-submit-btn").click()
                page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)

                self._show_endgame_modal(
                    page,
                    score=5,
                    max_score=5,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=45,
                )
                page.wait_for_function(
                    """
                    () => {
                      const el = document.getElementById('fa-modal-open-challenge');
                      return Boolean(el && el.classList.contains('is-active') && el.textContent.includes('#1'));
                    }
                    """,
                    timeout=5000,
                )

                # Reload same ?oc= URL -> returning player sees dashboard + .fa-oc-returning-note
                page.reload(wait_until="domcontentloaded")
                returning_note = page.locator(".fa-oc-returning-note")
                returning_note.wait_for(state="visible", timeout=5000)
                note_text = returning_note.inner_text()
                self.assertIn(expected_note, note_text)
                self.assertIn(player_name, note_text)
                self.assertTrue(page.locator(".fa-oc-table").is_visible())

                self.assert_no_page_errors(guard, context=f"returning_reload_{lang}")

        # Part B: Malformed and not-found ?oc= links render .fa-challenge-banner--invalid
        invalid_cases = [
            ("en", "/games/played_with.html?oc=bad!", "malformed", "invalid"),
            ("es", "/es/games/played_with.html?oc=bad!", "malformed", "válido"),
            ("en", "/games/played_with.html?oc=oc_missing9", "not_found", "not found"),
            ("es", "/es/games/played_with.html?oc=oc_missing9", "not_found", "no existe"),
        ]

        for lang, route_with_query, kind, expected_fragment in invalid_cases:
            with self.subTest(part="invalid_banner", lang=lang, kind=kind):
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_oc_page(backend=backend)
                page.goto(self.url_for(route_with_query), wait_until="domcontentloaded")

                banner = page.locator("#fa-challenge-banner.fa-challenge-banner--invalid")
                banner.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_fragment.lower(), banner.inner_text().lower())
                self.assertEqual(page.locator("#fa-open-challenge-modal:not(.hidden)").count(), 0)

                self.assert_no_page_errors(guard, context=f"invalid_{kind}_{lang}")

    def test_puzzle_lobby_button_and_mode_deeplink_en_and_es(self) -> None:
        """Verify #fa-oc-lobby-btn on PnP and non-PnP games + ?mode=open-challenge auto-open."""
        cases = [
            ("en", "/games/top_transfers.html", "Open Challenge", "Leaderboard"),
            ("en", "/games/club_connect.html", "Open Challenge", "Leaderboard"),
            ("es", "/es/games/club_connect.html", "Reto Abierto", "Clasificación"),
        ]

        for lang, route_path, expected_label, expected_active_label in cases:
            with self.subTest(lang=lang, route=route_path):
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_oc_page(backend=backend)
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")

                lobby_btn = page.locator("#fa-oc-lobby-btn")
                lobby_btn.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_label.lower(), lobby_btn.inner_text().lower())

                # Clicking puzzle-lobby button opens Create Open Challenge modal
                lobby_btn.click()
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-name-input").fill("LobbyHost")
                page.locator("#fa-oc-submit-create-btn").click()
                page.locator("#fa-oc-share-url-input").wait_for(state="visible", timeout=5000)

                # Active challenge updates puzzle-lobby button to Leaderboard / Clasificación
                self.assertTrue(
                    lobby_btn.evaluate("el => el.classList.contains('is-active')"),
                    "#fa-oc-lobby-btn should be marked is-active when challenge is active",
                )
                self.assertIn(expected_active_label.lower(), lobby_btn.inner_text().lower())
                self.assert_no_page_errors(guard, context=f"puzzle_lobby_{lang}_{route_path}")

        # Verify ?mode=open-challenge auto-opens Create modal directly
        page, guard = self._open_oc_page()
        page.goto(
            self.url_for("/games/club_connect.html?mode=open-challenge"),
            wait_until="domcontentloaded",
        )
        page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
        self.assert_no_page_errors(guard, context="mode_deeplink_en")

    def test_site_lobby_open_challenge_discovery_en_and_es(self) -> None:
        """Verify EN & ES site lobby Open Challenge filter chip, absent promo callout, and deep-link."""
        cases = [
            ("en", "/index.html", "Open Challenge", "CREATE OPEN CHALLENGE"),
            ("es", "/es/index.html", "Reto Abierto", "CREAR RETO ABIERTO"),
        ]

        for lang, route_path, chip_text, card_cta in cases:
            with self.subTest(lang=lang, route=route_path):
                page, guard = self._open_oc_page()
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")

                oc_chip = page.locator('button.fa-filter-chip-oc[data-category="open_challenge"]')
                oc_chip.wait_for(state="visible", timeout=5000)
                self.assertIn(chip_text, oc_chip.inner_text())

                self.assertEqual(
                    page.locator("#fa-lobby-oc-callout").count(),
                    0,
                    f"#fa-lobby-oc-callout must be absent in {lang} lobby",
                )

                # Click Open Challenge filter chip -> activates mode and rewrites card hrefs & CTAs
                oc_chip.click()
                self.assertTrue(oc_chip.evaluate("el => el.classList.contains('is-active')"))

                card = page.locator('#games-grid a[data-game-id="club_connect"]')
                card.wait_for(state="visible", timeout=5000)
                href = card.get_attribute("href") or ""
                self.assertIn("mode=open-challenge", href)
                self.assertIn(card_cta, card.inner_text())

                # Navigating via card opens puzzle and auto-opens Create Open Challenge modal
                card.click()
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=8000)
                self.assert_no_page_errors(guard, context=f"site_lobby_oc_{lang}")

    def test_mobile_banner_dismiss_target_and_refresh_error_notice_en_and_es(self) -> None:
        """Verify 44x44px mobile dismiss button with zero overflow and refresh-error toast in EN & ES."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "oc_moben01",
                "Couldn't refresh live rankings. Showing last saved standings.",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "oc_mobes01",
                "No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.",
            ),
        ]

        for lang, route_path, challenge_id, expected_refresh_err in cases:
            with self.subTest(lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": "HostPro",
                                "score": 5,
                                "maxScore": 5,
                                "lives": 4,
                                "outcome": "win",
                                "solveTimeSec": 55,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            },
                            {
                                "participantId": "p_me_1",
                                "playerName": "Alex",
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "win",
                                "solveTimeSec": 70,
                                "submittedAt": "2026-12-23T09:10:00Z",
                            },
                        ],
                    }
                )
                fail_state = {"fail": False}

                def _route_handler(route: Route) -> None:
                    if fail_state["fail"]:
                        backend._fulfill_json(
                            route, {"status": "error", "message": "Temporarily unavailable"}
                        )
                        return
                    backend.handle_route(route)

                page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
                page.add_init_script(
                    "\n".join(
                        [
                            _SUPPRESS_MODALS_INIT_SCRIPT,
                            f"window.__FA_OPEN_CHALLENGE_API_URL = {json.dumps(MOCK_GAS_API_URL)};",
                            "localStorage.setItem('fa_oc_participant_id', 'p_me_1');",
                            f"localStorage.setItem('fa_oc_joined_{challenge_id}', "
                            "JSON.stringify({participantId:'p_me_1',playerName:'Alex',isCreator:false,submitted:true}));",
                        ]
                    )
                )
                page.route(MOCK_GAS_ROUTE_PATTERN, _route_handler)
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                # Dashboard opens; fail backend and click Refresh -> error toast, rows kept, button reset
                refresh_btn = page.locator("#fa-oc-refresh-btn")
                refresh_btn.wait_for(state="visible", timeout=5000)
                fail_state["fail"] = True
                refresh_btn.click()

                toast_el = page.locator("#fa-toast-container .fa-toast-error").last
                toast_el.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_refresh_err, toast_el.inner_text())
                self.assertFalse(refresh_btn.is_disabled())
                self.assertEqual(page.locator(".fa-oc-table tbody tr").count(), 2)

                # Close modal and inspect mobile banner dismiss button touch target & overflow
                page.locator("#fa-oc-close-btn").click()
                banner = page.locator("#fa-challenge-banner.fa-challenge-banner--open")
                banner.wait_for(state="visible", timeout=5000)
                dismiss_box = page.locator("#fa-challenge-dismiss-btn").bounding_box()
                self.assertIsNotNone(dismiss_box)
                assert dismiss_box is not None
                self.assertGreaterEqual(dismiss_box["width"], 44)
                self.assertGreaterEqual(dismiss_box["height"], 44)

                overflow = page.evaluate(
                    """
                    () => {
                      const banner = document.getElementById('fa-challenge-banner');
                      return {
                        bannerOverflow: banner ? banner.scrollWidth - banner.clientWidth : 0,
                        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                      };
                    }
                    """
                )
                self.assertLessEqual(overflow["bannerOverflow"], 1)
                self.assertLessEqual(overflow["docOverflow"], 1)
                self.assert_no_page_errors(guard, context=f"mobile_banner_refresh_{lang}")

    def test_pending_sync_retry_and_reload_auto_flush_en_and_es(self) -> None:
        """Verify transient submit failure queues pending_sync, supports modal/dashboard retry, and auto-flushes on reload."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "HostAlex",
                "Jamie",
                "Pending sync",
                "Rank #1 of 2",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "HostCarlos",
                "Lucía",
                "Sincronización pendiente",
                "Puesto #1 de 2",
            ),
        ]

        def _seed_host_room(
            backend: _MockOpenChallengeBackend, challenge_id: str, host_name: str, lang: str
        ) -> None:
            backend.seed_room(
                {
                    "id": challenge_id,
                    "createdAt": "2026-12-23T09:00:00Z",
                    "gameId": "played_with",
                    "puzzleNum": 0,
                    "leagueSlug": "",
                    "creatorName": host_name,
                    "creatorParticipantId": "p_host_1",
                    "lang": lang,
                    "entries": [
                        {
                            "participantId": "p_host_1",
                            "playerName": host_name,
                            "score": 4,
                            "maxScore": 5,
                            "lives": 3,
                            "outcome": "win",
                            "solveTimeSec": 65,
                            "submittedAt": "2026-12-23T09:05:00Z",
                        }
                    ],
                }
            )

        def _join_and_trigger_pending_sync(
            page: Page, route_path: str, challenge_id: str, player_name: str
        ) -> dict[str, Any]:
            page.goto(
                f"{self.url_for(route_path)}?oc={challenge_id}",
                wait_until="domcontentloaded",
            )
            page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
            page.locator("#fa-oc-join-name-input").fill(player_name)
            page.locator("#fa-oc-join-submit-btn").click()
            page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)

            self._show_endgame_modal(
                page,
                score=5,
                max_score=5,
                lives=4,
                won=True,
                outcome="win",
                solve_time_sec=36,
            )
            page.locator("#fa-open-challenge-retry-btn").wait_for(state="visible", timeout=5000)
            return page.evaluate(
                "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                challenge_id,
            )

        for lang, route_path, host_name, player_name, expected_pending, expected_rank in cases:
            # Path A: Manual retry from endgame modal (#fa-open-challenge-retry-btn)
            with self.subTest(path="endgame_retry", lang=lang):
                challenge_id = f"oc_pend1{lang}"
                backend = _MockOpenChallengeBackend()
                backend.fail_submit = True
                _seed_host_room(backend, challenge_id, host_name, lang)

                page, guard = self._open_oc_page(backend=backend)
                joined_before = _join_and_trigger_pending_sync(
                    page, route_path, challenge_id, player_name
                )
                self.assertIsNotNone(joined_before)
                self.assertEqual(joined_before["syncStatus"], "pending_sync")
                self.assertFalse(joined_before["submitted"])
                self.assertEqual(joined_before["pendingEntry"]["score"], 5)
                self.assertIn(
                    expected_pending.lower(),
                    page.locator("#fa-modal-open-challenge.is-pending-sync").inner_text().lower(),
                )

                backend.fail_submit = False
                page.locator("#fa-open-challenge-retry-btn").click()
                page.wait_for_function(
                    """
                    (expectedText) => {
                      const el = document.getElementById('fa-modal-open-challenge');
                      return Boolean(
                        el &&
                        !el.classList.contains('is-pending-sync') &&
                        el.textContent &&
                        el.textContent.includes(expectedText)
                      );
                    }
                    """,
                    arg=expected_rank,
                    timeout=5000,
                )
                self.assertEqual(page.locator("#fa-open-challenge-retry-btn").count(), 0)
                joined_after = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertEqual(joined_after["syncStatus"], "synced")
                self.assertTrue(joined_after["submitted"])
                self.assertIsNone(joined_after["pendingEntry"])
                self.assert_no_page_errors(guard, context=f"pending_endgame_retry_{lang}")

            # Path B: Manual retry from Open Challenge dashboard (#fa-oc-retry-sync-btn)
            with self.subTest(path="dashboard_retry", lang=lang):
                challenge_id = f"oc_pend2{lang}"
                backend = _MockOpenChallengeBackend()
                backend.fail_submit = True
                _seed_host_room(backend, challenge_id, host_name, lang)

                page, guard = self._open_oc_page(backend=backend)
                joined_before = _join_and_trigger_pending_sync(
                    page, route_path, challenge_id, player_name
                )
                self.assertEqual(joined_before["syncStatus"], "pending_sync")

                # Keep backend failing while opening dashboard so #fa-oc-retry-sync-btn renders
                page.locator("#fa-open-challenge-view-board-btn").click()
                dash_retry_btn = page.locator("#fa-oc-retry-sync-btn")
                dash_retry_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(page.locator(".fa-oc-table tbody tr").count(), 1)

                backend.fail_submit = False
                dash_retry_btn.click()
                page.wait_for_function(
                    """
                    () => (
                      document.querySelectorAll('.fa-oc-table tbody tr').length === 2 &&
                      !document.getElementById('fa-oc-retry-sync-btn')
                    )
                    """,
                    timeout=5000,
                )
                self.assertIn(
                    player_name, page.locator(".fa-oc-table tbody tr").nth(0).inner_text()
                )
                joined_after = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertEqual(joined_after["syncStatus"], "synced")
                self.assertTrue(joined_after["submitted"])
                self.assert_no_page_errors(guard, context=f"pending_dashboard_retry_{lang}")

            # Path C: Reload ?oc= auto-flushes queued pending_sync entry
            with self.subTest(path="reload_auto_flush", lang=lang):
                challenge_id = f"oc_pend3{lang}"
                backend = _MockOpenChallengeBackend()
                backend.fail_submit = True
                _seed_host_room(backend, challenge_id, host_name, lang)

                page, guard = self._open_oc_page(backend=backend)
                joined_before = _join_and_trigger_pending_sync(
                    page, route_path, challenge_id, player_name
                )
                self.assertEqual(joined_before["syncStatus"], "pending_sync")

                backend.fail_submit = False
                page.evaluate(
                    """
                    (cid) => {
                      const k = `fa_oc_joined_${cid}`;
                      const rec = JSON.parse(localStorage.getItem(k) || 'null');
                      if (rec) { rec.nextRetryAt = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(rec)); }
                    }
                    """,
                    challenge_id,
                )
                reload_req_start = len(backend.requests)
                page.reload(wait_until="domcontentloaded")
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    """
                    () => (
                      document.querySelectorAll('.fa-oc-table tbody tr').length === 2 &&
                      !document.getElementById('fa-oc-retry-sync-btn')
                    )
                    """,
                    timeout=5000,
                )
                reload_reqs = backend.requests[reload_req_start:]
                self.assertEqual(
                    len(reload_reqs), 1, f"Expected single POST on reload: {reload_reqs}"
                )
                self.assertEqual(reload_reqs[0]["method"], "POST")
                self.assertEqual(
                    reload_reqs[0]["payload"].get("type"), "submit_open_challenge_entry"
                )
                reload_get_oc = [
                    r
                    for r in reload_reqs
                    if r["method"] == "GET" and r.get("action") == "get_open_challenge"
                ]
                self.assertEqual(
                    reload_get_oc,
                    [],
                    f"Successful POST submit on reload must skip GET get_open_challenge: {reload_reqs}",
                )
                self.assertIn(
                    player_name, page.locator(".fa-oc-table tbody tr").nth(0).inner_text()
                )
                joined_after = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertEqual(joined_after["syncStatus"], "synced")
                self.assertTrue(joined_after["submitted"])
                self.assert_no_page_errors(guard, context=f"pending_reload_flush_{lang}")

    def test_dashboard_scorecard_png_export_en_and_es(self) -> None:
        """Clicking #fa-oc-image-btn downloads a 1080x1080 PNG on daily & league routes across themes."""
        cases = [
            ("en", "/games/played_with.html", "played_with", "", "oc_imgen01", "default", None),
            ("es", "/es/games/played_with.html", "played_with", "", "oc_imges01", "default", None),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglgen01",
                "default",
                None,
            ),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglgen02",
                "light",
                {"theme": "light", "contrast": "default", "sound": "on"},
            ),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglgen03",
                "high_contrast",
                {"theme": "dark", "contrast": "high", "sound": "on"},
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglges01",
                "default",
                None,
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglges02",
                "light",
                {"theme": "light", "contrast": "default", "sound": "on"},
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "top_transfers",
                "premier-league",
                "oc_imglges03",
                "light_high_contrast",
                {"theme": "light", "contrast": "high", "sound": "on"},
            ),
        ]
        for (
            lang,
            route_path,
            game_id,
            league_slug,
            challenge_id,
            theme_label,
            display_prefs,
        ) in cases:
            with self.subTest(lang=lang, route=route_path, theme=theme_label):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": game_id,
                        "puzzleNum": 1 if league_slug else 0,
                        "leagueSlug": league_slug,
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": "HostPro",
                                "score": 5,
                                "maxScore": 5,
                                "lives": 4,
                                "outcome": "win",
                                "solveTimeSec": 55,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            },
                            {
                                "participantId": "p_me_1",
                                "playerName": "PlayerMe",
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "win",
                                "solveTimeSec": 70,
                                "submittedAt": "2026-12-23T09:10:00Z",
                            },
                        ],
                    }
                )
                init_lines = [
                    "localStorage.setItem('fa_oc_participant_id', 'p_me_1');",
                    f"""localStorage.setItem(
                      'fa_oc_joined_{challenge_id}',
                      JSON.stringify({{
                        participantId: 'p_me_1',
                        playerName: 'PlayerMe',
                        isCreator: false,
                        submitted: true,
                        joinedAt: '2026-12-23T09:08:00Z'
                      }})
                    );""",
                ]
                if display_prefs is not None:
                    init_lines.append(
                        f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(json.dumps(display_prefs))});"
                    )
                page, guard = self._open_oc_page(
                    backend=backend,
                    extra_init_script="\n".join(init_lines),
                    accept_downloads=True,
                )
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )
                if league_slug:
                    page.wait_for_function(
                        """
                        (slug) => Boolean(
                          window.FootyUI &&
                          typeof window.FootyUI.getActiveGameMetadata === 'function' &&
                          window.FootyUI.getActiveGameMetadata().leagueSlug === slug
                        )
                        """,
                        arg=league_slug,
                        timeout=10000,
                    )
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)

                if display_prefs is not None:
                    applied = page.evaluate(
                        """
                        () => ({
                          theme: document.documentElement.getAttribute('data-theme'),
                          contrast: document.documentElement.getAttribute('data-contrast'),
                        })
                        """
                    )
                    self.assertEqual(applied["theme"], display_prefs["theme"])
                    self.assertEqual(applied["contrast"], display_prefs["contrast"])

                ctx = f"oc_dashboard_png_{lang}_{league_slug or 'daily'}_{theme_label}"
                trigger_and_verify_scorecard_png_download(
                    page,
                    "#fa-oc-image-btn",
                    context=ctx,
                )
                self.assert_no_page_errors(guard, context=ctx)

    def test_endgame_pending_sync_queue_and_automatic_recovery_en_and_es(self) -> None:
        """Verify end-game transient failure queues pending_sync + unsynced toast and auto-retries on recovery."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "oc_penden01",
                "HostAlex",
                "Riley",
                "Score saved on this device, but couldn't sync to the live leaderboard right now.",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "oc_pendes01",
                "HostCarlos",
                "Valeria",
                "Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.",
            ),
        ]

        for (
            lang,
            route_path,
            challenge_id,
            host_name,
            joiner_name,
            expected_unsynced_toast,
        ) in cases:
            with self.subTest(lang=lang, route=route_path):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": host_name,
                        "creatorParticipantId": "p_host_1",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": host_name,
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "win",
                                "solveTimeSec": 65,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            }
                        ],
                    }
                )
                fail_submit = {"fail": False}

                def _flaky_submit_route(route: Route) -> None:
                    if fail_submit["fail"] and route.request.method.upper() == "POST":
                        backend._fulfill_json(
                            route,
                            {"status": "error", "message": "Service temporarily unavailable"},
                        )
                        return
                    backend.handle_route(route)

                page, guard = self._open_oc_page(
                    extra_init_script=f"window.__FA_OPEN_CHALLENGE_API_URL = {json.dumps(MOCK_GAS_API_URL)};"
                )
                page.route(MOCK_GAS_ROUTE_PATTERN, _flaky_submit_route)
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                # Join active Open Challenge
                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-join-name-input").fill(joiner_name)
                page.locator("#fa-oc-join-submit-btn").click()
                page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)
                page.locator("#fa-challenge-banner.fa-challenge-banner--open").wait_for(
                    state="visible", timeout=5000
                )

                # Simulate Apps Script outage during end-game score submission
                fail_submit["fail"] = True
                self._show_endgame_modal(
                    page,
                    score=5,
                    max_score=5,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=35,
                )

                # Assert pending_sync card, unsynced toast, and persisted localStorage queue
                pending_card = page.locator("#fa-modal-open-challenge.is-pending-sync")
                pending_card.wait_for(state="visible", timeout=5000)
                page.locator("#fa-open-challenge-retry-btn").wait_for(state="visible", timeout=5000)

                toast_el = page.locator("#fa-toast-container .fa-toast-error").last
                toast_el.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_unsynced_toast, toast_el.inner_text())

                joined_pending = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertIsNotNone(joined_pending)
                self.assertEqual(joined_pending["syncStatus"], "pending_sync")
                self.assertFalse(joined_pending["submitted"])
                self.assertIsNotNone(joined_pending.get("pendingEntry"))
                self.assertEqual(joined_pending["pendingEntry"]["score"], 5)
                self.assertEqual(joined_pending["pendingEntry"]["playerName"], joiner_name)
                self.assertEqual(len(backend.rooms[challenge_id]["entries"]), 1)

                # Restore mock backend, advance past initial backoff, and reload -> initOpenChallenge() automatically retries and syncs
                fail_submit["fail"] = False
                page.evaluate(
                    """
                    (cid) => {
                      const k = `fa_oc_joined_${cid}`;
                      const rec = JSON.parse(localStorage.getItem(k) || 'null');
                      if (rec) { rec.nextRetryAt = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(rec)); }
                    }
                    """,
                    challenge_id,
                )
                reload_req_start = len(backend.requests)
                page.reload(wait_until="domcontentloaded")

                table = page.locator(".fa-oc-table")
                table.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => document.querySelectorAll('.fa-oc-table tbody tr').length === 2",
                    timeout=5000,
                )

                reload_reqs = backend.requests[reload_req_start:]
                self.assertEqual(len(reload_reqs), 1, f"Expected POST-only reload: {reload_reqs}")
                self.assertEqual(reload_reqs[0]["method"], "POST")
                self.assertEqual(
                    reload_reqs[0]["payload"].get("type"), "submit_open_challenge_entry"
                )
                reload_get_oc = [
                    r
                    for r in reload_reqs
                    if r["method"] == "GET" and r.get("action") == "get_open_challenge"
                ]
                self.assertEqual(
                    reload_get_oc,
                    [],
                    f"Successful POST submit on reload must skip GET get_open_challenge: {reload_reqs}",
                )

                rows = page.locator(".fa-oc-table tbody tr")
                self.assertIn(joiner_name, rows.nth(0).inner_text())
                self.assertIn("🥇", rows.nth(0).locator(".fa-oc-cell-rank").inner_text())
                self.assertIn(host_name, rows.nth(1).inner_text())

                joined_synced = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertTrue(joined_synced["submitted"])
                self.assertEqual(joined_synced["syncStatus"], "synced")
                self.assertIsNone(joined_synced["pendingEntry"])

                submit_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST"
                    and r["payload"].get("type") == "submit_open_challenge_entry"
                ]
                self.assertEqual(len(submit_posts), 1)
                self.assertEqual(submit_posts[0]["payload"]["playerName"], joiner_name)
                self.assertEqual(submit_posts[0]["payload"]["score"], 5)
                self.assert_no_page_errors(guard, context=f"pending_sync_recovery_{lang}")

    def test_form_validation_aria_and_keyboard_focusable_leaderboard_en_and_es(self) -> None:
        """Verify WCAG 2.2 form validation attributes/cleanup and focusable scroll region at 320x640."""
        cases = [
            ("en", "/games/played_with.html", "Open Challenge leaderboard"),
            ("es", "/es/games/played_with.html", "Clasificación del Reto Abierto"),
        ]
        for lang, route_path, expected_region_label in cases:
            with self.subTest(lang=lang):
                backend = _MockOpenChallengeBackend()
                challenge_id = f"oc_a11y{lang}"
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T10:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": "AlexHost",
                        "creatorParticipantId": "p_host_1",
                        "puzzleUrl": "",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_host_1",
                                "playerName": "AlexHost",
                                "score": 10,
                                "maxScore": 10,
                                "lives": 5,
                                "outcome": "win",
                                "solveTimeSec": 42,
                                "rarityScore": 18,
                            },
                            {
                                "participantId": "p_guest_2",
                                "playerName": "ValentinaRM",
                                "score": 9,
                                "maxScore": 10,
                                "lives": 3,
                                "outcome": "partial",
                                "solveTimeSec": 67,
                                "rarityScore": 25,
                            },
                        ],
                    }
                )
                page, guard = self._open_oc_page(backend=backend)
                page.set_viewport_size({"width": 320, "height": 640})

                # 1. Create form: invalid submit sets aria-invalid/aria-describedby, typing clears them
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")
                page.locator("#fa-lives-actions-btn").click()
                page.locator('#fa-lives-actions-menu [data-source-id="fa-oc-lobby-btn"]').click()
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                create_input = page.locator("#fa-oc-name-input")
                create_input.fill("   ")
                page.locator("#fa-oc-submit-create-btn").click()
                page.locator("#fa-oc-form-error").wait_for(state="visible", timeout=5000)
                self.assertEqual(create_input.get_attribute("aria-invalid"), "true")
                self.assertEqual(create_input.get_attribute("aria-describedby"), "fa-oc-form-error")
                self.assertTrue(
                    page.evaluate("() => document.activeElement?.id === 'fa-oc-name-input'")
                )
                create_input.fill("Alex")
                self.assertIsNone(create_input.get_attribute("aria-invalid"))
                self.assertIsNone(create_input.get_attribute("aria-describedby"))
                self.assertTrue(page.locator("#fa-oc-form-error").is_hidden())

                # 2. Join form: invalid submit sets aria-invalid/aria-describedby, typing clears them
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )
                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                join_input = page.locator("#fa-oc-join-name-input")
                join_input.fill("")
                page.locator("#fa-oc-join-submit-btn").click()
                page.locator("#fa-oc-form-error").wait_for(state="visible", timeout=5000)
                self.assertEqual(join_input.get_attribute("aria-invalid"), "true")
                self.assertEqual(join_input.get_attribute("aria-describedby"), "fa-oc-form-error")
                self.assertTrue(
                    page.evaluate("() => document.activeElement?.id === 'fa-oc-join-name-input'")
                )
                join_input.fill("Diego")
                self.assertIsNone(join_input.get_attribute("aria-invalid"))
                self.assertIsNone(join_input.get_attribute("aria-describedby"))
                self.assertTrue(page.locator("#fa-oc-form-error").is_hidden())

                # 3. Dashboard leaderboard scroll region: focusable via Tab, localized role=region, scrolls via ArrowRight
                page.locator("#fa-oc-peek-board-btn").click()
                wrap = page.locator(".fa-oc-table-wrap")
                wrap.wait_for(state="visible", timeout=5000)
                self.assertEqual(wrap.get_attribute("tabindex"), "0")
                self.assertEqual(wrap.get_attribute("role"), "region")
                self.assertEqual(wrap.get_attribute("aria-label"), expected_region_label)
                self.assertIn("fa-scroll-region", wrap.get_attribute("class") or "")

                focused_wrap = False
                for _ in range(15):
                    page.keyboard.press("Tab")
                    if page.evaluate(
                        "() => document.activeElement?.classList?.contains('fa-oc-table-wrap')"
                    ):
                        focused_wrap = True
                        break
                self.assertTrue(focused_wrap, f"{lang}: Tab must reach .fa-oc-table-wrap")

                outline_style = page.evaluate(
                    "() => getComputedStyle(document.querySelector('.fa-oc-table-wrap')).outlineStyle"
                )
                self.assertEqual(outline_style, "solid")
                page.keyboard.press("ArrowRight")
                page.wait_for_function(
                    "() => document.querySelector('.fa-oc-table-wrap').scrollLeft > 0",
                    timeout=2000,
                )
                self.assert_no_page_errors(guard, context=f"oc_a11y_{lang}")

    def test_reload_pending_sync_error_branches_and_telemetry_en_and_es(self) -> None:
        """Verify reload POST error branches (transient GET fallback, terminal_error GET fallback, not_found zero-GET) and sync telemetry."""
        cases = [
            ("en", "/games/played_with.html", "HostAlex", "Taylor"),
            ("es", "/es/games/played_with.html", "HostCarlos", "Camila"),
        ]

        def _seed_and_queue_pending(
            backend: _MockOpenChallengeBackend,
            page: Page,
            route_path: str,
            challenge_id: str,
            host_name: str,
            player_name: str,
            lang: str,
        ) -> None:
            backend.seed_room(
                {
                    "id": challenge_id,
                    "createdAt": "2026-12-23T09:00:00Z",
                    "gameId": "played_with",
                    "puzzleNum": 0,
                    "leagueSlug": "",
                    "creatorName": host_name,
                    "creatorParticipantId": "p_host_1",
                    "lang": lang,
                    "entries": [
                        {
                            "participantId": "p_host_1",
                            "playerName": host_name,
                            "score": 4,
                            "maxScore": 5,
                            "lives": 3,
                            "outcome": "win",
                            "solveTimeSec": 65,
                            "submittedAt": "2026-12-23T09:05:00Z",
                        }
                    ],
                }
            )
            backend.fail_submit = True
            page.goto(
                f"{PROD_TELEMETRY_ORIGIN}{route_path}?oc={challenge_id}",
                wait_until="domcontentloaded",
            )
            page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
            page.locator("#fa-oc-join-name-input").fill(player_name)
            page.locator("#fa-oc-join-submit-btn").click()
            page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)
            self._show_endgame_modal(
                page,
                score=5,
                max_score=5,
                lives=4,
                won=True,
                outcome="win",
                solve_time_sec=36,
            )
            page.locator("#fa-open-challenge-retry-btn").wait_for(state="visible", timeout=5000)

        for lang, route_path, host_name, player_name in cases:
            # Branch 1: Transient POST error + cleared fa_open_challenges_v1 cache -> GET fallback
            with self.subTest(branch="transient_cleared_cache_get_fallback", lang=lang):
                challenge_id = f"oc_err1{lang}"
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_telemetry_oc_page(backend=backend)
                _seed_and_queue_pending(
                    backend, page, route_path, challenge_id, host_name, player_name, lang
                )

                pre_events = self._read_datalayer_events(page)
                initial_fail_events = [
                    e for e in pre_events if e["name"] == "open_challenge_sync_failed"
                ]
                self.assertTrue(
                    initial_fail_events,
                    f"Expected open_challenge_sync_failed before reload, got {pre_events}",
                )
                self.assertEqual(initial_fail_events[-1]["params"].get("reason"), "transient")
                self.assertEqual(
                    initial_fail_events[-1]["params"].get("outcome_reason"), "pending_sync"
                )

                page.evaluate(
                    """
                    (cid) => {
                      localStorage.removeItem('fa_open_challenges_v1');
                      const k = `fa_oc_joined_${cid}`;
                      const rec = JSON.parse(localStorage.getItem(k) || 'null');
                      if (rec) { rec.nextRetryAt = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(rec)); }
                    }
                    """,
                    challenge_id,
                )
                reload_req_start = len(backend.requests)
                page.reload(wait_until="domcontentloaded")
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-retry-sync-btn").wait_for(state="visible", timeout=5000)

                reload_reqs = backend.requests[reload_req_start:]
                self.assertEqual(len(reload_reqs), 2, f"Expected POST then GET: {reload_reqs}")
                self.assertEqual(reload_reqs[0]["method"], "POST")
                self.assertEqual(
                    reload_reqs[0]["payload"].get("type"), "submit_open_challenge_entry"
                )
                self.assertEqual(reload_reqs[1]["method"], "GET")
                self.assertEqual(reload_reqs[1].get("action"), "get_open_challenge")
                self.assertEqual(reload_reqs[1].get("id"), challenge_id)

                events = self._read_datalayer_events(page)
                sync_failed = [e for e in events if e["name"] == "open_challenge_sync_failed"]
                sync_retry = [e for e in events if e["name"] == "open_challenge_sync_retry"]
                self.assertEqual(
                    sync_failed,
                    [],
                    f"Failed auto_retry must NOT emit duplicate open_challenge_sync_failed: {events}",
                )
                self.assertTrue(sync_retry, f"Missing open_challenge_sync_retry: {events}")
                self.assertEqual(sync_retry[-1]["params"].get("method"), "auto_retry")
                self.assertEqual(sync_retry[-1]["params"].get("share_surface"), "oc_returning_link")
                self.assertEqual(sync_retry[-1]["params"].get("outcome_reason"), "pending_sync")
                self.assertEqual(sync_retry[-1]["params"].get("retry_count"), 1)
                self._assert_no_live_gas_telemetry(page, guard, f"reload_transient_fallback_{lang}")
                self.assert_no_page_errors(guard, context=f"reload_transient_fallback_{lang}")

            # Branch 2: terminal_error response -> GET fallback + error notice (no retry button)
            with self.subTest(branch="terminal_error_get_fallback", lang=lang):
                challenge_id = f"oc_err2{lang}"
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_telemetry_oc_page(backend=backend)
                _seed_and_queue_pending(
                    backend, page, route_path, challenge_id, host_name, player_name, lang
                )

                backend.fail_submit = True
                backend.fail_submit_message = "Participant limit reached"
                page.evaluate(
                    """
                    (cid) => {
                      const k = `fa_oc_joined_${cid}`;
                      const rec = JSON.parse(localStorage.getItem(k) || 'null');
                      if (rec) { rec.nextRetryAt = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(rec)); }
                    }
                    """,
                    challenge_id,
                )
                reload_req_start = len(backend.requests)
                page.reload(wait_until="domcontentloaded")
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                error_notice = page.locator('.fa-oc-sync-banner.is-error[role="alert"]')
                error_notice.wait_for(state="visible", timeout=5000)
                self.assertEqual(page.locator("#fa-oc-retry-sync-btn").count(), 0)

                joined_after = page.evaluate(
                    "(cid) => JSON.parse(localStorage.getItem(`fa_oc_joined_${cid}`) || 'null')",
                    challenge_id,
                )
                self.assertEqual(joined_after["syncStatus"], "terminal_error")
                self.assertEqual(joined_after["syncErrorCode"], "participant_limit")
                self.assertIsNone(joined_after["pendingEntry"])

                reload_reqs = backend.requests[reload_req_start:]
                self.assertEqual(len(reload_reqs), 2, f"Expected POST then GET: {reload_reqs}")
                self.assertEqual(reload_reqs[0]["method"], "POST")
                self.assertEqual(
                    reload_reqs[0]["payload"].get("type"), "submit_open_challenge_entry"
                )
                self.assertEqual(reload_reqs[1]["method"], "GET")
                self.assertEqual(reload_reqs[1].get("action"), "get_open_challenge")
                self.assertEqual(reload_reqs[1].get("id"), challenge_id)

                events = self._read_datalayer_events(page)
                sync_failed = [e for e in events if e["name"] == "open_challenge_sync_failed"]
                sync_retry = [e for e in events if e["name"] == "open_challenge_sync_retry"]
                self.assertEqual(
                    sync_failed,
                    [],
                    f"Terminal auto_retry must NOT emit duplicate open_challenge_sync_failed: {events}",
                )
                self.assertTrue(sync_retry, f"Missing open_challenge_sync_retry: {events}")
                self.assertEqual(sync_retry[-1]["params"].get("outcome_reason"), "terminal_error")
                self.assertEqual(sync_retry[-1]["params"].get("reason"), "participant_limit")
                self.assertEqual(sync_retry[-1]["params"].get("retry_count"), 1)
                self._assert_no_live_gas_telemetry(page, guard, f"reload_terminal_error_{lang}")
                self.assert_no_page_errors(guard, context=f"reload_terminal_error_{lang}")

            # Branch 3: not_found response -> invalid link banner with zero fallback GET calls
            with self.subTest(branch="not_found_zero_get_short_circuit", lang=lang):
                challenge_id = f"oc_err3{lang}"
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_telemetry_oc_page(backend=backend)
                _seed_and_queue_pending(
                    backend, page, route_path, challenge_id, host_name, player_name, lang
                )

                backend.fail_submit = False
                backend.rooms.pop(challenge_id, None)
                page.evaluate(
                    """
                    (cid) => {
                      const k = `fa_oc_joined_${cid}`;
                      const rec = JSON.parse(localStorage.getItem(k) || 'null');
                      if (rec) { rec.nextRetryAt = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(rec)); }
                    }
                    """,
                    challenge_id,
                )
                reload_req_start = len(backend.requests)
                page.reload(wait_until="domcontentloaded")
                page.locator("#fa-challenge-banner.fa-challenge-banner--invalid").wait_for(
                    state="visible", timeout=5000
                )

                reload_reqs = backend.requests[reload_req_start:]
                self.assertEqual(
                    len(reload_reqs),
                    1,
                    f"not_found POST must short-circuit with zero GET fallback: {reload_reqs}",
                )
                self.assertEqual(reload_reqs[0]["method"], "POST")
                self.assertEqual(
                    reload_reqs[0]["payload"].get("type"), "submit_open_challenge_entry"
                )
                reload_get_oc = [
                    r
                    for r in reload_reqs
                    if r["method"] == "GET" and r.get("action") == "get_open_challenge"
                ]
                self.assertEqual(reload_get_oc, [])

                events = self._read_datalayer_events(page)
                sync_failed = [e for e in events if e["name"] == "open_challenge_sync_failed"]
                sync_retry = [e for e in events if e["name"] == "open_challenge_sync_retry"]
                self.assertEqual(
                    sync_failed,
                    [],
                    f"not_found auto_retry must NOT emit duplicate open_challenge_sync_failed: {events}",
                )
                self.assertTrue(sync_retry, f"Missing open_challenge_sync_retry: {events}")
                self.assertEqual(sync_retry[-1]["params"].get("outcome_reason"), "terminal_error")
                self.assertEqual(sync_retry[-1]["params"].get("reason"), "not_found")
                self.assertEqual(sync_retry[-1]["params"].get("retry_count"), 1)
                self._assert_no_live_gas_telemetry(page, guard, f"reload_not_found_{lang}")
                self.assert_no_page_errors(guard, context=f"reload_not_found_{lang}")

    def test_end_modal_create_open_challenge_and_telemetry_en_and_es(self) -> None:
        """Creating an Open Challenge from the post-game result modal submits initialEntry and emits end_modal telemetry."""
        cases = [
            ("en", "/games/played_with.html", "Morgan"),
            ("es", "/es/games/played_with.html", "Elena"),
        ]

        for lang, route_path, creator_name in cases:
            with self.subTest(lang=lang, route=route_path):
                backend = _MockOpenChallengeBackend()
                page, guard = self._open_telemetry_oc_page(backend=backend)
                page.goto(
                    f"{PROD_TELEMETRY_ORIGIN}{route_path}",
                    wait_until="domcontentloaded",
                )
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                    timeout=5000,
                )

                self._show_endgame_modal(
                    page,
                    score=4,
                    max_score=5,
                    lives=3,
                    won=True,
                    outcome="win",
                    solve_time_sec=48,
                )
                secondary_summary = page.locator("#fa-modal-secondary-summary")
                secondary_summary.wait_for(state="visible", timeout=5000)
                if not page.locator("#fa-modal-secondary-drawer").evaluate("el => el.open"):
                    secondary_summary.click()
                create_btn = page.locator("#fa-open-challenge-create-btn")
                create_btn.wait_for(state="visible", timeout=5000)
                create_btn.click()

                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                opened_events = [
                    e
                    for e in self._read_datalayer_events(page)
                    if e["name"] == "open_challenge_create_opened"
                ]
                self.assertTrue(opened_events, "Expected open_challenge_create_opened telemetry")
                self.assertEqual(opened_events[-1]["params"].get("entry_source"), "end_modal")

                page.locator("#fa-oc-name-input").fill(creator_name)
                page.locator("#fa-oc-submit-create-btn").click()
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                self.assertEqual(page.locator(".fa-oc-table tbody tr").count(), 1)
                self.assertIn(
                    creator_name, page.locator(".fa-oc-table tbody tr").nth(0).inner_text()
                )

                create_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST" and r["payload"].get("type") == "create_open_challenge"
                ]
                self.assertEqual(len(create_posts), 1)
                payload = create_posts[0]["payload"]
                self.assertEqual(payload["creatorName"], creator_name)
                self.assertIn("initialEntry", payload)
                initial_entry = payload["initialEntry"]
                self.assertIsInstance(initial_entry, dict)
                self.assertEqual(initial_entry["playerName"], creator_name)
                self.assertEqual(initial_entry["score"], 4)
                self.assertEqual(initial_entry["maxScore"], 5)
                self.assertEqual(initial_entry["lives"], 3)
                self.assertEqual(initial_entry["outcome"], "win")
                self.assertEqual(initial_entry["solveTimeSec"], 48)

                created_events = [
                    e
                    for e in self._read_datalayer_events(page)
                    if e["name"] == "open_challenge_created"
                ]
                self.assertTrue(created_events, "Expected open_challenge_created telemetry")
                self.assertEqual(created_events[-1]["params"].get("entry_source"), "end_modal")
                self.assertEqual(created_events[-1]["params"].get("challenge_id"), "oc_mock0001")
                self._assert_no_live_gas_telemetry(page, guard, f"end_modal_create_{lang}")
                self.assert_no_page_errors(guard, context=f"end_modal_create_{lang}")

    def test_scope_mismatch_banner_en_and_es_blocks_binding_and_redirects(self) -> None:
        """Stale ?oc= for a different puzzleNum renders EN/ES mismatch banner and does not bind."""
        import re
        from pathlib import Path

        html_src = Path("games/played_with.html").read_text(encoding="utf-8")
        m = re.search(r"PUZZLE_NUMBER\s*=\s*(\d+)", html_src)
        current_num = int(m.group(1)) if m else 89
        stale_num = max(1, current_num - 1)
        cases = [
            ("en", "/games/played_with.html", "open puzzle", "not this puzzle"),
            ("es", "/es/games/played_with.html", "ir al reto", "no para este reto"),
        ]
        for lang, route_path, expected_cta, expected_copy in cases:
            with self.subTest(lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": "oc_stale88",
                        "createdAt": "2026-12-23T10:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": stale_num,
                        "leagueSlug": "",
                        "matchId": "",
                        "creatorName": "Alex",
                        "creatorParticipantId": "p_alex88",
                        "puzzleUrl": f"https://playmaker.best/games/played_with_p{stale_num}.html",
                        "lang": lang,
                        "entries": [],
                    }
                )
                page, guard = self._open_oc_page(backend=backend)
                page.goto(
                    f"{self.url_for(route_path)}?oc=oc_stale88", wait_until="domcontentloaded"
                )

                banner = page.locator("#fa-challenge-banner.fa-challenge-banner--mismatch")
                banner.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_copy, banner.inner_text().lower())

                go_btn = page.locator("#fa-oc-mismatch-go-btn")
                go_btn.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_cta, go_btn.inner_text().lower())
                target_url = go_btn.get_attribute("data-target-url") or ""
                self.assertIn(f"played_with_p{stale_num}.html?oc=oc_stale88", target_url)

                # Join modal must NOT open and activeOpenChallenge must remain null
                self.assertEqual(page.locator("#fa-oc-join-form").count(), 0)
                active_oc = page.evaluate(
                    "(n) => window.FootyUI?.getActiveOpenChallenge?.('played_with', n, '')",
                    current_num,
                )
                self.assertIsNone(active_oc)
                self.assert_no_page_errors(guard, context=f"scope_mismatch_{lang}")

    def test_restored_modal_syncs_h2h_and_open_challenge_cards_after_lazy_load(self) -> None:
        """Restored result modals sync #fa-modal-h2h and #fa-modal-open-challenge once challenge.js loads."""
        import base64
        import re
        from pathlib import Path

        html_src = Path("games/played_with.html").read_text(encoding="utf-8")
        m = re.search(r"PUZZLE_NUMBER\s*=\s*(\d+)", html_src)
        current_num = int(m.group(1)) if m else 89

        seed_played_today = f"""
            const d = new Date();
            const todayKey = `${{d.getUTCFullYear()}}-${{String(d.getUTCMonth()+1).padStart(2,'0')}}-${{String(d.getUTCDate()).padStart(2,'0')}}`;
            localStorage.setItem('footy_v2_played_with', JSON.stringify({{
                played: 1,
                won: 1,
                streak: 1,
                bestStreak: 1,
                lastPlayedDate: todayKey,
                lastPuzzleNum: {current_num},
                history: {{
                    '{current_num}': {{ date: todayKey, won: true, score: 5, maxScore: 5, lives: 5, outcome: 'win' }}
                }}
            }}));
        """

        # Case A: Friend H2H (#c=...) renders #fa-modal-h2h automatically in restored result modal
        payload_json = json.dumps(
            {
                "v": 2,
                "s": 4,
                "m": 5,
                "l": 3,
                "o": "p",
                "n": "Alex",
                "g": "played_with",
                "p": current_num,
            },
            separators=(",", ":"),
        )
        encoded_c = base64.urlsafe_b64encode(payload_json.encode()).decode().rstrip("=")
        page, guard = self._open_oc_page(extra_init_script=seed_played_today)
        page.goto(
            f"{self.url_for('/games/played_with.html')}#c={encoded_c}",
            wait_until="domcontentloaded",
        )
        h2h_card = page.locator("#fa-modal-h2h")
        h2h_card.wait_for(state="visible", timeout=5000)
        self.assertIn("alex", h2h_card.inner_text().lower())
        self.assert_no_page_errors(guard, context="restored_modal_h2h_sync")

        # Case B: Open Challenge (?oc=...) renders active rank card in restored result modal
        backend = _MockOpenChallengeBackend()
        backend.seed_room(
            {
                "id": "oc_sync89",
                "createdAt": "2026-12-24T10:00:00Z",
                "gameId": "played_with",
                "puzzleNum": current_num,
                "leagueSlug": "",
                "matchId": "",
                "creatorName": "Maya",
                "creatorParticipantId": "p_maya89",
                "puzzleUrl": f"https://playmaker.best/games/played_with_p{current_num}.html",
                "lang": "en",
                "entries": [
                    {
                        "participantId": "p_maya89",
                        "playerName": "Maya",
                        "score": 4,
                        "maxScore": 5,
                        "lives": 3,
                        "outcome": "partial",
                        "submittedAt": "2026-12-24T10:01:00Z",
                    },
                    {
                        "participantId": "p_returner89",
                        "playerName": "Sam",
                        "score": 5,
                        "maxScore": 5,
                        "lives": 5,
                        "outcome": "win",
                        "submittedAt": "2026-12-24T10:02:00Z",
                    },
                ],
            }
        )
        extra_oc_seed = (
            seed_played_today
            + """
            localStorage.setItem('fa_oc_participant_id', 'p_returner89');
            localStorage.setItem('fa_oc_joined_oc_sync89', JSON.stringify({
                participantId: 'p_returner89',
                playerName: 'Sam',
                submitted: true,
                syncStatus: 'synced'
            }));
        """
        )
        page2, guard2 = self._open_oc_page(backend=backend, extra_init_script=extra_oc_seed)
        page2.goto(
            f"{self.url_for('/games/played_with.html')}?oc=oc_sync89",
            wait_until="domcontentloaded",
        )
        # Close auto-opened OC dashboard so restored #result-modal underneath is inspected
        page2.locator("#fa-oc-close-btn").wait_for(state="visible", timeout=5000)
        page2.locator("#fa-oc-close-btn").click()
        oc_card = page2.locator("#fa-modal-open-challenge.is-active")
        oc_card.wait_for(state="visible", timeout=5000)
        self.assertIn("rank #1 of 2", oc_card.inner_text().lower())
        self.assertEqual(page2.locator("#fa-open-challenge-create-btn").count(), 0)
        self.assert_no_page_errors(guard2, context="restored_modal_oc_sync")

    def test_linked_rematch_chain_and_next_round_navigation_en_and_es(self) -> None:
        """Verify oc_rematch=1 + oc_parent creation links Round 1 -> Round 2 and #fa-oc-next-round-btn chains."""
        cases = [
            ("en", "/games/played_with.html", "oc_chain_en1", "HostAlex"),
            ("es", "/es/games/played_with.html", "oc_chain_es1", "HostSofía"),
        ]

        for lang, route_path, parent_id, creator_name in cases:
            with self.subTest(lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": parent_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": creator_name,
                        "creatorParticipantId": "p_chain_host",
                        "lang": lang,
                        "entries": [
                            {
                                "participantId": "p_chain_host",
                                "playerName": creator_name,
                                "score": 5,
                                "maxScore": 5,
                                "lives": 4,
                                "outcome": "win",
                                "solveTimeSec": 41,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            }
                        ],
                    }
                )

                init_script = f"""
                localStorage.setItem('fa_oc_participant_id', 'p_chain_host');
                localStorage.setItem('fa_challenge_name', {json.dumps(creator_name)});
                localStorage.setItem(
                  'fa_oc_joined_{parent_id}',
                  JSON.stringify({{
                    participantId: 'p_chain_host',
                    playerName: {json.dumps(creator_name)},
                    isCreator: true,
                    submitted: true,
                    syncStatus: 'synced',
                    joinedAt: '2026-12-23T09:00:00Z'
                  }})
                );
                """
                page, guard = self._open_oc_page(backend=backend, extra_init_script=init_script)

                def _rewrite_local_permalink(route: Route) -> None:
                    import re

                    parsed_req = urlparse(route.request.url)
                    rewritten_path = re.sub(r"_p\d+\.html$", ".html", parsed_req.path)
                    if rewritten_path != parsed_req.path:
                        location = (
                            f"{rewritten_path}?{parsed_req.query}"
                            if parsed_req.query
                            else rewritten_path
                        )
                        route.fulfill(status=302, headers={"Location": location}, body="")
                        return
                    route.continue_()

                page.route(f"{self.base_url}/**/*_p*.html*", _rewrite_local_permalink)
                page.goto(
                    f"{self.url_for(route_path)}?oc={parent_id}",
                    wait_until="domcontentloaded",
                )

                rematch_btn = page.locator("#fa-oc-rematch-btn")
                rematch_btn.wait_for(state="visible", timeout=5000)
                rematch_url = rematch_btn.get_attribute("data-rematch-url") or ""
                self.assertIn("oc_rematch=1", rematch_url)
                self.assertIn(f"oc_parent={parent_id}", rematch_url)

                # Click rematch CTA -> browser navigates to next puzzle with oc_rematch=1 & oc_parent
                rematch_btn.click()
                page.wait_for_function(
                    "(pid) => window.location.search.includes('oc_rematch=1') && window.location.search.includes('oc_parent=' + pid)",
                    arg=parent_id,
                    timeout=5000,
                )
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-name-input").fill(creator_name)
                page.locator("#fa-oc-submit-create-btn").click()

                share_input = page.locator("#fa-oc-share-url-input")
                share_input.wait_for(state="visible", timeout=5000)
                created_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST" and r["payload"].get("type") == "create_open_challenge"
                ]
                self.assertEqual(len(created_posts), 1)
                self.assertEqual(created_posts[0]["payload"].get("parentChallengeId"), parent_id)
                self.assertEqual(backend.rooms[parent_id].get("nextChallengeId"), "oc_mock0001")

                # Revisit Round 1 -> #fa-oc-next-round-btn replaces generic rematch CTA and chains to Round 2
                page.goto(
                    f"{self.url_for(route_path)}?oc={parent_id}",
                    wait_until="domcontentloaded",
                )
                next_round_btn = page.locator("#fa-oc-next-round-btn")
                next_round_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(page.locator("#fa-oc-rematch-btn").count(), 0)
                self.assertEqual(
                    next_round_btn.get_attribute("data-next-challenge-id"), "oc_mock0001"
                )

                next_round_btn.click()
                page.wait_for_function(
                    "() => window.location.search.includes('oc=oc_mock0001')",
                    timeout=5000,
                )
                page.locator("#fa-challenge-banner.fa-challenge-banner--open").wait_for(
                    state="visible", timeout=5000
                )
                self.assert_no_page_errors(guard, context=f"linked_rematch_chain_{lang}")

    def test_rate_limited_ux_http_200_and_429_and_fallbacks_en_and_es(self) -> None:
        """Verify localized retryAfterSec copy for HTTP 200 and HTTP 429 across create, load, refresh, and next-round."""
        cases = [
            ("en", "/games/played_with.html", "busy", "connection"),
            ("es", "/es/games/played_with.html", "ocupad", "conexión"),
        ]

        for lang, route_path, expected_busy_word, generic_conn_word in cases:
            for status_code in (200, 429):
                with self.subTest(lang=lang, status_code=status_code):
                    backend = _MockOpenChallengeBackend()
                    backend.rate_limit_create = {
                        "status_code": status_code,
                        "retry_after_sec": 37,
                    }
                    allowed_errors = (
                        ["429", "Failed to load resource"] if status_code == 429 else None
                    )
                    page, guard = self._open_oc_page(
                        backend=backend,
                        allowed_console_errors=allowed_errors,
                    )

                    # 1. Create modal #fa-oc-form-error shows localized 37s busy message
                    page.goto(
                        f"{self.url_for(route_path)}?mode=open-challenge",
                        wait_until="domcontentloaded",
                    )
                    page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                    page.locator("#fa-oc-name-input").fill("Alex")
                    submit_btn = page.locator("#fa-oc-submit-create-btn")
                    submit_btn.click()

                    err_el = page.locator("#fa-oc-form-error")
                    err_el.wait_for(state="visible", timeout=5000)
                    err_text = err_el.inner_text()
                    self.assertIn("37s", err_text)
                    self.assertIn(expected_busy_word, err_text.lower())
                    self.assertNotIn(generic_conn_word, err_text.lower())
                    self.assertFalse(submit_btn.is_disabled())

                    # 2. ?oc= link load renders busy banner with 37s
                    backend.rate_limit_get = {
                        "status_code": status_code,
                        "retry_after_sec": 37,
                    }
                    page.goto(
                        f"{self.url_for(route_path)}?oc=oc_rlload1",
                        wait_until="domcontentloaded",
                    )
                    banner = page.locator("#fa-challenge-banner.fa-challenge-banner--invalid")
                    banner.wait_for(state="visible", timeout=5000)
                    banner_text = banner.locator(".fa-challenge-banner-text").inner_text()
                    self.assertIn("37s", banner_text)
                    self.assertIn(expected_busy_word, banner_text.lower())
                    self.assertNotIn(generic_conn_word, banner_text.lower())

                    # 3. Dashboard refresh & #fa-oc-next-round-btn surface localized 37s busy toast
                    backend.rate_limit_get = None
                    backend.seed_room(
                        {
                            "id": "oc_rlboard1",
                            "createdAt": "2026-12-23T09:00:00Z",
                            "gameId": "played_with",
                            "puzzleNum": 0,
                            "leagueSlug": "",
                            "creatorName": "Alex",
                            "creatorParticipantId": "p_rl_me",
                            "nextChallengeId": "oc_rlnext1",
                            "lang": lang,
                            "entries": [
                                {
                                    "participantId": "p_rl_me",
                                    "playerName": "Alex",
                                    "score": 5,
                                    "maxScore": 5,
                                    "lives": 4,
                                    "outcome": "win",
                                    "submittedAt": "2026-12-23T09:05:00Z",
                                }
                            ],
                        }
                    )
                    page2, guard2 = self._open_oc_page(
                        backend=backend,
                        allowed_console_errors=allowed_errors,
                        extra_init_script="""
                        localStorage.setItem('fa_oc_participant_id', 'p_rl_me');
                        localStorage.setItem(
                          'fa_oc_joined_oc_rlboard1',
                          JSON.stringify({
                            participantId: 'p_rl_me',
                            playerName: 'Alex',
                            isCreator: true,
                            submitted: true,
                            syncStatus: 'synced'
                          })
                        );
                        """,
                    )
                    page2.goto(
                        f"{self.url_for(route_path)}?oc=oc_rlboard1",
                        wait_until="domcontentloaded",
                    )
                    refresh_btn = page2.locator("#fa-oc-refresh-btn")
                    refresh_btn.wait_for(state="visible", timeout=5000)

                    backend.rate_limit_get = {
                        "status_code": status_code,
                        "retry_after_sec": 37,
                    }
                    refresh_btn.click()
                    page2.wait_for_function(
                        """() => {
                            const c = document.getElementById('fa-toast-container');
                            return Boolean(c && c.textContent && c.textContent.includes('37s'));
                        }""",
                        timeout=5000,
                    )
                    self.assertIn(
                        expected_busy_word,
                        page2.locator("#fa-toast-container").inner_text().lower(),
                    )
                    self.assertFalse(refresh_btn.is_disabled())

                    # Click #fa-oc-next-round-btn under rate-limit -> toast + button re-enabled
                    next_btn = page2.locator("#fa-oc-next-round-btn")
                    next_btn.wait_for(state="visible", timeout=5000)
                    next_btn.click()
                    page2.wait_for_function(
                        "() => !document.getElementById('fa-oc-next-round-btn')?.disabled",
                        timeout=5000,
                    )
                    self.assertIn("oc=oc_rlboard1", page2.url)

                    self.assert_no_page_errors(guard, context=f"rate_limit_{lang}_{status_code}")
                    self.assert_no_page_errors(
                        guard2, context=f"rate_limit_dash_{lang}_{status_code}"
                    )

        # Fallback preservation: malformed HTTP 429 body & HTTP 500 still show generic errors
        for label, cfg in [
            ("malformed_429", {"status_code": 429, "malformed": True}),
            ("http_500", {"status_code": 500}),
        ]:
            with self.subTest(fallback=label):
                backend = _MockOpenChallengeBackend()
                backend.rate_limit_create = cfg
                backend.rate_limit_get = cfg
                page, guard = self._open_oc_page(
                    backend=backend,
                    allowed_console_errors=["429", "500", "Failed to load resource"],
                )
                page.goto(
                    f"{self.url_for('/games/played_with.html')}?mode=open-challenge",
                    wait_until="domcontentloaded",
                )
                page.locator("#fa-oc-create-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-name-input").fill("Alex")
                page.locator("#fa-oc-submit-create-btn").click()
                err_el = page.locator("#fa-oc-form-error")
                err_el.wait_for(state="visible", timeout=5000)
                self.assertIn("couldn't create", err_el.inner_text().lower())
                self.assertNotIn("37s", err_el.inner_text())

                page.goto(
                    f"{self.url_for('/games/played_with.html')}?oc=oc_badfb1",
                    wait_until="domcontentloaded",
                )
                banner = page.locator("#fa-challenge-banner.fa-challenge-banner--invalid")
                banner.wait_for(state="visible", timeout=5000)
                self.assertIn("connection", banner.inner_text().lower())
                self.assert_no_page_errors(guard, context=f"fallback_{label}")

    def test_post_game_join_recovery_claim_form_and_join_dialog_en_es_league(self) -> None:
        """Verify .is-needs-name recovery via #fa-modal-oc-claim-form and Join dialog on EN, ES, and League routes."""
        cases = [
            (
                "en",
                "/games/played_with.html",
                "played_with",
                "",
                0,
                "Please enter your name",
                "Rank #1 of 2",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "played_with",
                "",
                0,
                "Escribe tu nombre",
                "Puesto #1 de 2",
            ),
            (
                "league",
                "/games/club_connect.html?league=premier-league&p=3",
                "club_connect",
                "premier-league",
                3,
                "Please enter your name",
                "Rank #1 of 2",
            ),
        ]

        for (
            label,
            route_path,
            game_id,
            league_slug,
            puzzle_num,
            expected_name_err,
            expected_rank_copy,
        ) in cases:
            sep = "&oc=" if "?" in route_path else "?oc="
            # Path A: Inline #fa-modal-oc-claim-form recovery
            with self.subTest(route=label, recovery="claim_form"):
                backend = _MockOpenChallengeBackend()
                cid = f"oc_claim_{label}"
                backend.seed_room(
                    {
                        "id": cid,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": game_id,
                        "puzzleNum": puzzle_num,
                        "leagueSlug": league_slug,
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_claim",
                        "lang": "es" if label == "es" else "en",
                        "entries": [
                            {
                                "participantId": "p_host_claim",
                                "playerName": "HostPro",
                                "score": 3,
                                "maxScore": 5,
                                "lives": 2,
                                "outcome": "win",
                                "solveTimeSec": 80,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            }
                        ],
                    }
                )
                page, guard = self._open_oc_page(backend=backend)
                page.goto(f"{self.url_for(route_path)}{sep}{cid}", wait_until="domcontentloaded")
                if league_slug:
                    page.wait_for_function(
                        "(slug) => window.FootyLeagueMode?.active?.slug === slug",
                        arg=league_slug,
                        timeout=10000,
                    )

                # Dismiss auto-opened Join modal without entering a name
                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-close-btn").click()
                page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)

                # Finish game -> card enters .is-needs-name with #fa-modal-oc-claim-form
                # (club_connect is lowerIsBetter so fewer clues = higher rank)
                win_score = 2 if game_id == "club_connect" else 5
                self._show_endgame_modal(
                    page,
                    score=win_score,
                    max_score=5,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=35,
                )
                claim_card = page.locator("#fa-modal-open-challenge.is-active.is-needs-name")
                claim_card.wait_for(state="visible", timeout=5000)
                page.locator("#fa-modal-oc-claim-form").wait_for(state="visible", timeout=5000)

                # Empty-name validation inside inline claim form
                page.locator("#fa-modal-oc-name-input").fill("   ")
                page.locator("#fa-modal-oc-claim-submit-btn").click()
                claim_err = page.locator("#fa-modal-oc-name-error")
                claim_err.wait_for(state="visible", timeout=5000)
                self.assertIn(expected_name_err, claim_err.inner_text())

                # Submit valid name -> submits score, clears .is-needs-name, updates live rank
                page.locator("#fa-modal-oc-name-input").fill("LateJoiner")
                page.locator("#fa-modal-oc-claim-submit-btn").click()
                page.wait_for_function(
                    """(expected) => {
                        const el = document.getElementById('fa-modal-open-challenge');
                        return Boolean(
                            el && !el.classList.contains('is-needs-name') &&
                            el.textContent && el.textContent.includes(expected)
                        );
                    }""",
                    arg=expected_rank_copy,
                    timeout=5000,
                )
                submit_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST"
                    and r["payload"].get("type") == "submit_open_challenge_entry"
                ]
                self.assertEqual(len(submit_posts), 1)
                self.assertEqual(submit_posts[0]["payload"]["playerName"], "LateJoiner")
                self.assertEqual(submit_posts[0]["payload"]["leagueSlug"], league_slug)
                self.assert_no_page_errors(guard, context=f"claim_form_{label}")

            # Path B: Recovery via #fa-modal-oc-open-join-btn (Join dialog)
            with self.subTest(route=label, recovery="join_dialog"):
                backend = _MockOpenChallengeBackend()
                cid = f"oc_joindlg_{label}"
                backend.seed_room(
                    {
                        "id": cid,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": game_id,
                        "puzzleNum": puzzle_num,
                        "leagueSlug": league_slug,
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_dlg",
                        "lang": "es" if label == "es" else "en",
                        "entries": [
                            {
                                "participantId": "p_host_dlg",
                                "playerName": "HostPro",
                                "score": 3,
                                "maxScore": 5,
                                "lives": 2,
                                "outcome": "win",
                                "solveTimeSec": 80,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            }
                        ],
                    }
                )
                page, guard = self._open_oc_page(backend=backend)
                page.goto(f"{self.url_for(route_path)}{sep}{cid}", wait_until="domcontentloaded")
                if league_slug:
                    page.wait_for_function(
                        "(slug) => window.FootyLeagueMode?.active?.slug === slug",
                        arg=league_slug,
                        timeout=10000,
                    )

                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-close-btn").click()
                page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)

                win_score = 2 if game_id == "club_connect" else 5
                self._show_endgame_modal(
                    page,
                    score=win_score,
                    max_score=5,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=32,
                )
                page.locator("#fa-modal-open-challenge.is-active.is-needs-name").wait_for(
                    state="visible", timeout=5000
                )

                # Click "Or open the Join dialog" -> opens #fa-oc-join-form -> submit name
                page.locator("#fa-modal-oc-open-join-btn").click()
                page.locator("#fa-oc-join-form").wait_for(state="visible", timeout=5000)
                page.locator("#fa-oc-join-name-input").fill("DialogJoiner")
                page.locator("#fa-oc-join-submit-btn").click()

                # Dashboard renders with 2 entries, and closing OC modal reveals updated end-game card
                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                self.assertEqual(page.locator(".fa-oc-table tbody tr").count(), 2)
                page.locator("#fa-oc-close-btn").click()
                page.locator("#fa-open-challenge-modal").wait_for(state="hidden", timeout=5000)

                page.wait_for_function(
                    """(expected) => {
                        const el = document.getElementById('fa-modal-open-challenge');
                        return Boolean(
                            el && !el.classList.contains('is-needs-name') &&
                            el.textContent && el.textContent.includes(expected)
                        );
                    }""",
                    arg=expected_rank_copy,
                    timeout=5000,
                )
                submit_posts = [
                    r
                    for r in backend.requests
                    if r["method"] == "POST"
                    and r["payload"].get("type") == "submit_open_challenge_entry"
                ]
                self.assertEqual(len(submit_posts), 1)
                self.assertEqual(submit_posts[0]["payload"]["playerName"], "DialogJoiner")
                self.assert_no_page_errors(guard, context=f"join_dialog_{label}")

    def test_telemetry_isolation_blocks_external_beacons_and_stubs_benchmarks(self) -> None:
        """Context-level guards block external sendBeacon, allow loopback, stub benchmarks, and suppress webhook dispatch."""
        backend = _MockOpenChallengeBackend()
        page, guard = self._open_telemetry_oc_page(backend=backend)
        page.goto(
            f"{PROD_TELEMETRY_ORIGIN}/games/played_with.html?oc=oc_err1en",
            wait_until="domcontentloaded",
        )
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.trackEvent)",
            timeout=5000,
        )

        # Verify client sentinel suppresses webhook dispatch while keeping dataLayer recording active
        page.evaluate(
            """() => {
                window.FootyUI.trackEvent('open_challenge_sync_failed', {
                    challenge_id: 'oc_err1en',
                    reason: 'transient',
                    outcome_reason: 'pending_sync',
                });
                window.dispatchEvent(new Event('pagehide'));
            }"""
        )
        events = self._read_datalayer_events(page)
        self.assertTrue(
            any(e["name"] == "open_challenge_sync_failed" for e in events),
            f"Expected open_challenge_sync_failed in window.dataLayer, got {events}",
        )
        self.assertFalse(
            any(e["name"] == "community_benchmark_fetch_error" for e in events),
            f"Blocked get_daily_benchmarks must not emit community_benchmark_fetch_error: {events}",
        )
        self._assert_no_live_gas_telemetry(page, guard, "telemetry_isolation_before_beacon_probe")

        # Verify get_daily_benchmarks returns the valid JSON stub instead of HTTP 204
        bench_result = page.evaluate(
            """async () => {
                const res = await fetch('https://script.google.com/macros/s/fake/exec?action=get_daily_benchmarks&gameId=played_with&puzzleNum=1');
                return { status: res.status, body: await res.json() };
            }"""
        )
        self.assertEqual(bench_result["status"], 200)
        self.assertEqual(bench_result["body"], {"status": "success", "ready": False})

        # Verify context-level navigator.sendBeacon blocks external URLs and allows local loopback
        beacon_probe = page.evaluate(
            """(localBaseUrl) => {
                const externalUrl = 'https://script.google.com/macros/s/probe/exec';
                const localUrl = `${localBaseUrl}/games.json`;
                const extOk = navigator.sendBeacon(externalUrl, JSON.stringify({ probe: 1 }));
                const localOk = navigator.sendBeacon(localUrl, 'ping');
                return {
                    extOk,
                    localOk,
                    blocked: window.__FA_E2E_BLOCKED_BEACONS__.slice(),
                };
            }""",
            self.base_url,
        )
        self.assertTrue(beacon_probe["extOk"])
        self.assertIn("https://script.google.com/macros/s/probe/exec", beacon_probe["blocked"])
        self.assertFalse(
            any("127.0.0.1" in url for url in beacon_probe["blocked"]),
            f"Local loopback sendBeacon must not be blocked: {beacon_probe['blocked']}",
        )
        self.assert_no_page_errors(guard, context="telemetry_isolation")

    def test_dashboard_accessible_names_label_in_name_en_and_es(self) -> None:
        """EN and ES Open Challenge dashboards align #fa-oc-rematch-btn (game + all-done) and #fa-oc-next-round-btn accessible names and pass axe-core label-content-name-mismatch in Light and Dark themes."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (
                Path(__file__).resolve().parent.parent / "node_modules" / "axe-core" / "axe.min.js"
            )
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        games_json_path = Path(__file__).resolve().parent.parent / "games.json"
        all_game_ids = [
            g["id"]
            for g in json.loads(games_json_path.read_text(encoding="utf-8"))
            if isinstance(g, dict) and g.get("id")
        ]

        cases = [
            (
                "en",
                "/games/played_with.html",
                "light",
                {"width": 1280, "height": 800},
                "Join Next Round",
                "Next Puzzle Rematch:",
                "All Done! Browse Open Challenges",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "dark",
                {"width": 390, "height": 844},
                "Unirme a la Siguiente Ronda",
                "Revancha Siguiente Reto:",
                "¡Todo Completado! Ver Retos Abiertos",
            ),
        ]

        for (
            lang,
            route,
            theme,
            viewport,
            expected_next_round,
            expected_rematch_prefix,
            expected_all_done,
        ) in cases:
            for cta_state in ("next_round", "rematch_game", "rematch_all_done"):
                with self.subTest(lang=lang, theme=theme, cta_state=cta_state):
                    backend = _MockOpenChallengeBackend()
                    extra_script = f"localStorage.setItem('footy_theme', {theme!r});"
                    if cta_state == "rematch_all_done":
                        extra_script += (
                            "\nconst _today = new Date().toISOString().slice(0, 10);\n"
                            + "\n".join(
                                f"localStorage.setItem('footy_v2_{gid}', JSON.stringify({{ played: 1, won: 1, streak: 1, bestStreak: 1, lastPlayedDate: _today, lastPuzzleNum: 100, history: {{ 100: {{ won: true, outcome: 'win', score: 10, maxScore: 10, date: _today }} }} }}));"
                                for gid in all_game_ids
                            )
                        )
                    page, guard = self._open_oc_page(
                        backend=backend,
                        extra_init_script=extra_script,
                    )
                    page.set_viewport_size(viewport)
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    page.wait_for_function(
                        "() => Boolean(window.FootyUI && window.FootyUI.openOpenChallengeModal)",
                        timeout=10000,
                    )
                    page.evaluate(
                        """([t, l, state]) => {
                            document.documentElement.setAttribute('data-theme', t);
                            const htp = document.getElementById('how-to-play-modal');
                            if (htp) htp.classList.add('hidden');
                            window.FootyUI.openOpenChallengeModal({
                                mode: 'dashboard',
                                challenge: {
                                    id: 'oc_a11y_e2e_1',
                                    gameId: 'played_with',
                                    puzzleNum: 100,
                                    leagueSlug: '',
                                    creatorName: 'Alex',
                                    lang: l,
                                    nextChallengeId: state === 'next_round' ? 'oc_a11y_e2e_2' : '',
                                    entries: [
                                        { playerName: 'Alex', score: 9, maxScore: 10, lives: 4, outcome: 'win', isMe: true, isHost: true },
                                    ],
                                },
                            });
                        }""",
                        [theme, lang, cta_state],
                    )
                    selector = (
                        "#fa-oc-next-round-btn"
                        if cta_state == "next_round"
                        else "#fa-oc-rematch-btn"
                    )
                    page.locator(selector).wait_for(state="visible", timeout=5000)

                    btn_info = page.evaluate(
                        """(sel) => {
                            const btn = document.querySelector(sel);
                            const svg = btn?.querySelector('svg');
                            return {
                                hasAriaLabel: btn ? btn.hasAttribute('aria-label') : null,
                                text: btn ? btn.textContent.replace(/\\s+/g, ' ').trim() : '',
                                svgAriaHidden: svg ? svg.getAttribute('aria-hidden') : null,
                                nextChallengeId: btn ? btn.getAttribute('data-next-challenge-id') : null,
                                rematchType: btn ? btn.getAttribute('data-rematch-type') : null,
                                rematchUrl: btn ? btn.getAttribute('data-rematch-url') : null,
                            };
                        }""",
                        selector,
                    )
                    self.assertFalse(
                        btn_info["hasAriaLabel"],
                        f"{lang}/{cta_state}: {selector} must not set conflicting aria-label",
                    )
                    self.assertEqual(btn_info["svgAriaHidden"], "true")
                    if cta_state == "next_round":
                        self.assertEqual(btn_info["text"], expected_next_round)
                        self.assertEqual(btn_info["nextChallengeId"], "oc_a11y_e2e_2")
                    elif cta_state == "rematch_game":
                        self.assertTrue(
                            btn_info["text"].startswith(expected_rematch_prefix),
                            f"{lang}/{cta_state}: expected prefix {expected_rematch_prefix!r}, got {btn_info['text']!r}",
                        )
                        self.assertEqual(btn_info["rematchType"], "game")
                        self.assertTrue(btn_info["rematchUrl"])
                    else:
                        self.assertEqual(btn_info["text"], expected_all_done)
                        self.assertEqual(btn_info["rematchType"], "lobby")
                        self.assertTrue(btn_info["rematchUrl"])

                    if axe_src:
                        page.add_script_tag(content=axe_src)
                        violations = page.evaluate(
                            """async () => {
                                const res = await axe.run('#fa-oc-card', {
                                    runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }
                                });
                                return res.violations;
                            }"""
                        )
                        self.assertEqual(
                            violations,
                            [],
                            f"axe-core label-content-name-mismatch violations on #fa-oc-card ({lang} {theme} {cta_state}): {violations}",
                        )

                    self.assert_no_page_errors(
                        guard, context=f"oc_label_in_name_{lang}_{cta_state}"
                    )

    def test_series_strip_renders_for_multi_round_and_hidden_on_single_round_en_and_es(
        self,
    ) -> None:
        """Verify #fa-oc-series-strip renders round label, tallies, and .is-me in EN/ES and stays absent on single-round rooms."""
        multi_round_cases = [
            (
                "en",
                "/games/played_with.html",
                "oc_sersen03",
                "SERIES (ROUND 3)",
                "Open Challenge series tally",
                "2W-0D-1L",
                "1W-0D-2L",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "oc_serses03",
                "SERIE (RONDA 3)",
                "Marcador de la serie del Reto Abierto",
                "2V-0E-1D",
                "1V-0E-2D",
            ),
        ]

        for (
            lang,
            route_path,
            challenge_id,
            expected_label,
            expected_aria,
            expected_my_wdl,
            expected_rival_wdl,
        ) in multi_round_cases:
            with self.subTest(part="multi_round", lang=lang):
                backend = _MockOpenChallengeBackend()
                backend.seed_room(
                    {
                        "id": challenge_id,
                        "createdAt": "2026-12-23T09:00:00Z",
                        "gameId": "played_with",
                        "puzzleNum": 0,
                        "leagueSlug": "",
                        "creatorName": "HostPro",
                        "creatorParticipantId": "p_host_series",
                        "lang": lang,
                        "seriesSummary": {
                            "seriesId": "ocs_e2e_01",
                            "roundNumber": 3,
                            "totalRounds": 3,
                            "completedRounds": 2,
                            "participants": [
                                {
                                    "participantId": "p_me_series",
                                    "playerName": "Alex",
                                    "wins": 2,
                                    "draws": 0,
                                    "losses": 1,
                                    "roundsPlayed": 3,
                                },
                                {
                                    "participantId": "p_host_series",
                                    "playerName": "HostPro",
                                    "wins": 1,
                                    "draws": 0,
                                    "losses": 2,
                                    "roundsPlayed": 3,
                                },
                            ],
                        },
                        "entries": [
                            {
                                "participantId": "p_me_series",
                                "playerName": "Alex",
                                "score": 5,
                                "maxScore": 5,
                                "lives": 4,
                                "outcome": "win",
                                "solveTimeSec": 48,
                                "submittedAt": "2026-12-23T09:10:00Z",
                            },
                            {
                                "participantId": "p_host_series",
                                "playerName": "HostPro",
                                "score": 4,
                                "maxScore": 5,
                                "lives": 3,
                                "outcome": "partial",
                                "solveTimeSec": 62,
                                "submittedAt": "2026-12-23T09:05:00Z",
                            },
                        ],
                    }
                )

                init_script = f"""
                localStorage.setItem('fa_oc_participant_id', 'p_me_series');
                localStorage.setItem(
                  'fa_oc_joined_{challenge_id}',
                  JSON.stringify({{
                    participantId: 'p_me_series',
                    playerName: 'Alex',
                    isCreator: false,
                    submitted: true,
                    joinedAt: '2026-12-23T09:08:00Z'
                  }})
                );
                """
                page, guard = self._open_oc_page(backend=backend, extra_init_script=init_script)
                page.goto(
                    f"{self.url_for(route_path)}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                strip = page.locator("#fa-oc-series-strip")
                strip.wait_for(state="visible", timeout=5000)
                self.assertEqual(strip.get_attribute("role"), "region")
                self.assertEqual(strip.get_attribute("aria-label"), expected_aria)

                label = strip.locator(".fa-oc-series-label")
                self.assertEqual((label.text_content() or "").strip(), expected_label)

                pills = strip.locator(".fa-oc-series-pill")
                self.assertEqual(pills.count(), 2)

                my_pills = strip.locator(".fa-oc-series-pill.is-me")
                self.assertEqual(my_pills.count(), 1)
                self.assertEqual(
                    my_pills.first.locator(".fa-oc-series-name").inner_text().strip(),
                    "Alex",
                )
                self.assertEqual(
                    my_pills.first.locator(".fa-oc-series-wdl").inner_text().strip(),
                    expected_my_wdl,
                )

                rival_pill = pills.nth(1)
                self.assertFalse(rival_pill.evaluate("el => el.classList.contains('is-me')"))
                self.assertEqual(
                    rival_pill.locator(".fa-oc-series-name").inner_text().strip(),
                    "HostPro",
                )
                self.assertEqual(
                    rival_pill.locator(".fa-oc-series-wdl").inner_text().strip(),
                    expected_rival_wdl,
                )

                self.assert_no_page_errors(guard, context=f"series_strip_multi_{lang}")

        # Single-round rooms: strip must stay absent when seriesSummary is omitted or totalRounds=1 & completedRounds=0
        single_round_cases = [
            ("omitted", "oc_single01", None),
            (
                "single_round_zero_completed",
                "oc_single02",
                {
                    "seriesId": "ocs_single_01",
                    "roundNumber": 1,
                    "totalRounds": 1,
                    "completedRounds": 0,
                    "participants": [
                        {
                            "participantId": "p_me_single",
                            "playerName": "Alex",
                            "wins": 0,
                            "draws": 0,
                            "losses": 0,
                            "roundsPlayed": 1,
                        }
                    ],
                },
            ),
        ]

        for case_name, challenge_id, series_summary in single_round_cases:
            with self.subTest(part="single_round", case=case_name):
                backend = _MockOpenChallengeBackend()
                room: dict[str, Any] = {
                    "id": challenge_id,
                    "createdAt": "2026-12-23T09:00:00Z",
                    "gameId": "played_with",
                    "puzzleNum": 0,
                    "leagueSlug": "",
                    "creatorName": "Alex",
                    "creatorParticipantId": "p_me_single",
                    "lang": "en",
                    "entries": [
                        {
                            "participantId": "p_me_single",
                            "playerName": "Alex",
                            "score": 5,
                            "maxScore": 5,
                            "lives": 4,
                            "outcome": "win",
                            "solveTimeSec": 40,
                            "submittedAt": "2026-12-23T09:10:00Z",
                        }
                    ],
                }
                if series_summary is not None:
                    room["seriesSummary"] = series_summary
                backend.seed_room(room)

                init_script = f"""
                localStorage.setItem('fa_oc_participant_id', 'p_me_single');
                localStorage.setItem(
                  'fa_oc_joined_{challenge_id}',
                  JSON.stringify({{
                    participantId: 'p_me_single',
                    playerName: 'Alex',
                    isCreator: true,
                    submitted: true,
                    joinedAt: '2026-12-23T09:08:00Z'
                  }})
                );
                """
                page, guard = self._open_oc_page(backend=backend, extra_init_script=init_script)
                page.goto(
                    f"{self.url_for('/games/played_with.html')}?oc={challenge_id}",
                    wait_until="domcontentloaded",
                )

                page.locator(".fa-oc-table").wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    page.locator("#fa-oc-series-strip").count(),
                    0,
                    f"#fa-oc-series-strip must not render for single-round case {case_name}",
                )
                self.assert_no_page_errors(guard, context=f"series_strip_single_{case_name}")


if __name__ == "__main__":
    unittest.main()
