"""Deterministic Playwright E2E suite for Live 1v1 Rooms (EN, ES, and PT).

Covers real-browser Live 1v1 Room flows using ``PlaywrightE2ETestCase``,
``create_isolated_page``, ``PageErrorGuard``, and an in-memory Google Apps
Script mock (``_MockLiveRoomBackend``) intercepting
``https://script.google.com/macros/s/**``:
- Trilingual online-challenge hubs (``/play/online-challenge/``,
  ``/es/jugar/reto-online/``, ``/pt/jogar/desafio-online/``) on mobile
  (``390x844``) and desktop (``1280x800``): ``#fa-hub-tab-live`` switcher,
  card ``href`` updates, and zero horizontal overflow.
- Hub room-code lookup redirect (``#fa-hub-live-join-form`` ->
  ``games/<gameId>.html?room=<code>``) and ``?room=`` deep-link setup modal
  pre-fill (``#fa-pnp-setup-modal`` on Live tab with formatted ``K7M-4PX``).
- Room creation (``#fa-pnp-live-lobby-modal``, ``#fa-pnp-live-code-display``,
  ``?room=`` URL sync), polling opponent join, ``#fa-pnp-live-hud-strip`` and
  ``#fa-pnp-live-turn-banner`` rendering, opponent-turn input locking
  (``#guess-input`` and ``#submit-btn``), remote turn snapshot sync, rematch,
  and solo ``localStorage`` isolation.
- Code join from ``#fa-pnp-join-code-form`` (seat 1) and localized error
  handling (invalid 6-character code, ``room_not_found``, and ``room_full``)
  across hubs and setup modals with submit button recovery.
"""

from __future__ import annotations

import json
import re
import unittest
from typing import Any
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Page, Route, expect

from tests._playwright_e2e_helpers import (
    PageErrorGuard,
    PlaywrightE2ETestCase,
    create_isolated_page,
)

LIVE_ROOM_GAS_ROUTE_PATTERN = "https://script.google.com/macros/s/**"
LIVE_ROOM_POST_ACTIONS = frozenset(
    {
        "create_live_room",
        "join_live_room",
        "submit_live_turn",
        "rematch_live_room",
    }
)

COOKIE_CONSENT_INIT_SCRIPT = """(() => {
    try {
        localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
            essential: true,
            analytics: false,
            timestamp: Date.now()
        }));
        localStorage.setItem('playmaker_cookie_consent', 'denied');
        for (const gid of ['top_transfers', 'top_scorers', 'played_with', 'more_or_less']) {
            localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
        }
    } catch (_) {}
})();"""

_MOCK_ROOM_CODES = (
    "K7M4PX",
    "R8N5QY",
    "W3H9TZ",
    "B6C2DF",
    "G4J7KM",
    "N2P8RS",
)


def _normalize_code(raw: str) -> str:
    return re.sub(r"[\s-]+", "", str(raw or "").upper()).strip()


class _MockLiveRoomBackend:
    """In-memory Google Apps Script mock for deterministic Live 1v1 Room E2E tests."""

    def __init__(self) -> None:
        self.rooms: dict[str, dict[str, Any]] = {}
        self.requests: list[dict[str, Any]] = []
        self._code_index = 0

    def _next_code(self) -> str:
        while self._code_index < len(_MOCK_ROOM_CODES):
            candidate = _MOCK_ROOM_CODES[self._code_index]
            self._code_index += 1
            if candidate not in self.rooms:
                return candidate
        idx = len(self.rooms) + 2
        return f"X{idx % 8 + 2}M4PX"

    def seed_room(
        self,
        *,
        code: str,
        game_id: str = "top_transfers",
        host_name: str = "Host",
        host_pid: str = "oc_seed_host_001",
        guest_name: str | None = None,
        guest_pid: str | None = None,
        lives_per_player: int = 5,
        shot_clock_seconds: int = 0,
        puzzle_num: int = 1,
        puzzle_label: str = "Daily Puzzle #1",
    ) -> dict[str, Any]:
        norm = _normalize_code(code)
        players: list[dict[str, Any]] = [
            {
                "index": 0,
                "participantId": host_pid,
                "name": host_name,
                "score": 0,
                "lives": lives_per_player,
                "maxLives": lives_per_player,
                "hintsUsed": 0,
                "maxHints": 1,
            }
        ]
        status = "waiting"
        turn_version = 0
        if guest_name is not None:
            players.append(
                {
                    "index": 1,
                    "participantId": guest_pid or "oc_seed_guest_002",
                    "name": guest_name,
                    "score": 0,
                    "lives": lives_per_player,
                    "maxLives": lives_per_player,
                    "hintsUsed": 0,
                    "maxHints": 1,
                }
            )
            status = "active"
            turn_version = 1

        room: dict[str, Any] = {
            "code": norm,
            "gameId": game_id,
            "status": status,
            "livesPerPlayer": lives_per_player,
            "shotClockSeconds": shot_clock_seconds,
            "packSlug": "",
            "packIndex": 0,
            "packCount": 0,
            "puzzleNum": puzzle_num,
            "puzzleId": str(puzzle_num),
            "puzzleLabel": puzzle_label,
            "turnVersion": turn_version,
            "activeIndex": 0,
            "startingIndex": 0,
            "roundNumber": 1,
            "endReason": "",
            "players": players,
            "slotOwners": {},
            "moves": [],
            "series": {"p1Wins": 0, "p2Wins": 0, "draws": 0},
        }
        self.rooms[norm] = room
        return room

    def simulate_opponent_join(
        self,
        code: str,
        *,
        player_name: str = "Sam",
        participant_id: str = "oc_remote_guest_002",
    ) -> dict[str, Any]:
        norm = _normalize_code(code)
        room = self.rooms[norm]
        if len(room["players"]) < 2:
            room["players"].append(
                {
                    "index": 1,
                    "participantId": participant_id,
                    "name": player_name,
                    "score": 0,
                    "lives": room["livesPerPlayer"],
                    "maxLives": room["livesPerPlayer"],
                    "hintsUsed": 0,
                    "maxHints": 1,
                }
            )
            room["status"] = "active"
            room["turnVersion"] += 1
        return room

    def simulate_turn(
        self,
        code: str,
        *,
        player_index: int,
        kind: str = "guess",
        is_correct: bool = False,
        points: int = 0,
        slot_ids: list[str] | None = None,
        guess_text: str = "Remote Guess",
        board_exhausted: bool = False,
    ) -> dict[str, Any]:
        norm = _normalize_code(code)
        room = self.rooms[norm]
        player = room["players"][player_index]
        room["turnVersion"] += 1
        version = room["turnVersion"]

        if kind == "guess":
            if is_correct:
                player["score"] += int(points)
                for sid in slot_ids or []:
                    room["slotOwners"][str(sid)] = {
                        "index": player_index,
                        "name": player["name"],
                    }
            else:
                player["lives"] = max(0, int(player["lives"]) - 1)
        elif kind == "timeout":
            player["lives"] = max(0, int(player["lives"]) - 1)

        room["moves"].append(
            {
                "version": version,
                "playerIndex": player_index,
                "playerName": player["name"],
                "kind": kind,
                "isCorrect": bool(is_correct),
                "points": int(points),
                "slotIds": [str(s) for s in (slot_ids or [])],
                "guessText": guess_text,
            }
        )

        self._finalize_turn_or_end(room, board_exhausted=board_exhausted)
        return room

    @staticmethod
    def _finalize_turn_or_end(room: dict[str, Any], *, board_exhausted: bool) -> None:
        players = room["players"]
        out_of_lives = any(int(p["lives"]) <= 0 for p in players)
        if board_exhausted or out_of_lives:
            room["status"] = "ended"
            room["endReason"] = "completed" if board_exhausted else "lives"
            p1_score = int(players[0]["score"])
            p2_score = int(players[1]["score"]) if len(players) > 1 else 0
            if p1_score > p2_score:
                room["series"]["p1Wins"] += 1
            elif p2_score > p1_score:
                room["series"]["p2Wins"] += 1
            else:
                room["series"]["draws"] += 1
        else:
            room["activeIndex"] = 1 - int(room["activeIndex"])

    @staticmethod
    def _sanitize_room(room: dict[str, Any], caller_pid: str) -> dict[str, Any]:
        seat_index = -1
        sanitized_players = []
        for idx, player in enumerate(room.get("players") or []):
            pid = str(player.get("participantId") or "")
            if caller_pid and pid and pid == caller_pid:
                seat_index = idx
            sanitized_players.append({k: v for k, v in player.items() if k != "participantId"})
        sanitized = {k: v for k, v in room.items() if k != "players"}
        sanitized["seatIndex"] = seat_index
        sanitized["players"] = sanitized_players
        return sanitized

    @staticmethod
    def _fulfill_json(route: Route, body: dict[str, Any], *, status: int = 200) -> None:
        route.fulfill(
            status=status,
            content_type="application/json; charset=utf-8",
            headers={"Access-Control-Allow-Origin": "*"},
            body=json.dumps(body),
        )

    def handle_route(self, route: Route) -> None:
        request = route.request
        method = request.method.upper()
        parsed = urlparse(request.url)
        query = parse_qs(parsed.query)

        if method == "GET":
            action = (query.get("action") or [""])[0]
            if action != "get_live_room":
                route.fallback()
                return
            code = _normalize_code((query.get("code") or [""])[0])
            caller_pid = (query.get("participantId") or [""])[0].strip()
            self.requests.append(
                {
                    "method": "GET",
                    "action": action,
                    "code": code,
                    "participantId": caller_pid,
                }
            )
            room = self.rooms.get(code)
            if not room:
                self._fulfill_json(
                    route,
                    {
                        "status": "not_found",
                        "code": "room_not_found",
                        "message": "Room not found",
                    },
                )
                return
            self._fulfill_json(
                route,
                {
                    "status": "success",
                    "room": self._sanitize_room(room, caller_pid),
                },
            )
            return

        if method == "POST":
            raw_body = request.post_data or "{}"
            try:
                payload = json.loads(raw_body)
            except json.JSONDecodeError:
                payload = {}
            req_type = str(payload.get("type") or "")
            if req_type not in LIVE_ROOM_POST_ACTIONS:
                route.fallback()
                return

            self.requests.append({"method": "POST", "type": req_type, "payload": payload})
            caller_pid = str(payload.get("participantId") or "").strip()

            if req_type == "create_live_room":
                code = self._next_code()
                lives = max(1, int(payload.get("livesPerPlayer") or 5))
                shot_clock = int(payload.get("shotClockSeconds") or 0)
                room = {
                    "code": code,
                    "gameId": str(payload.get("gameId") or "top_transfers"),
                    "status": "waiting",
                    "livesPerPlayer": lives,
                    "shotClockSeconds": shot_clock,
                    "packSlug": str(payload.get("packSlug") or ""),
                    "packIndex": int(payload.get("packIndex") or 0),
                    "packCount": int(payload.get("packCount") or 0),
                    "puzzleNum": int(payload.get("puzzleNum") or 1),
                    "puzzleId": str(payload.get("puzzleId") or "1"),
                    "puzzleLabel": str(payload.get("puzzleLabel") or "Daily Puzzle #1"),
                    "turnVersion": 0,
                    "activeIndex": 0,
                    "startingIndex": 0,
                    "roundNumber": 1,
                    "endReason": "",
                    "players": [
                        {
                            "index": 0,
                            "participantId": caller_pid,
                            "name": str(payload.get("playerName") or "Player 1"),
                            "score": 0,
                            "lives": lives,
                            "maxLives": lives,
                            "hintsUsed": 0,
                            "maxHints": 1,
                        }
                    ],
                    "slotOwners": {},
                    "moves": [],
                    "series": {"p1Wins": 0, "p2Wins": 0, "draws": 0},
                }
                self.rooms[code] = room
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "room": self._sanitize_room(room, caller_pid),
                    },
                )
                return

            if req_type == "join_live_room":
                code = _normalize_code(str(payload.get("code") or ""))
                room = self.rooms.get(code)
                if not room:
                    self._fulfill_json(
                        route,
                        {
                            "status": "not_found",
                            "code": "room_not_found",
                            "message": "Room not found",
                        },
                    )
                    return

                existing_idx = next(
                    (
                        idx
                        for idx, p in enumerate(room["players"])
                        if p.get("participantId") == caller_pid
                    ),
                    -1,
                )
                if existing_idx >= 0:
                    self._fulfill_json(
                        route,
                        {
                            "status": "success",
                            "seatIndex": existing_idx,
                            "room": self._sanitize_room(room, caller_pid),
                        },
                    )
                    return

                if len(room["players"]) >= 2:
                    self._fulfill_json(
                        route,
                        {
                            "status": "error",
                            "code": "room_full",
                            "message": "Room is already full",
                        },
                    )
                    return

                room["players"].append(
                    {
                        "index": 1,
                        "participantId": caller_pid,
                        "name": str(payload.get("playerName") or "Player 2"),
                        "score": 0,
                        "lives": room["livesPerPlayer"],
                        "maxLives": room["livesPerPlayer"],
                        "hintsUsed": 0,
                        "maxHints": 1,
                    }
                )
                room["status"] = "active"
                room["turnVersion"] += 1
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "seatIndex": 1,
                        "room": self._sanitize_room(room, caller_pid),
                    },
                )
                return

            if req_type == "submit_live_turn":
                code = _normalize_code(str(payload.get("code") or ""))
                room = self.rooms.get(code)
                if not room:
                    self._fulfill_json(
                        route,
                        {
                            "status": "not_found",
                            "code": "room_not_found",
                            "message": "Room not found",
                        },
                    )
                    return

                seat_idx = next(
                    (
                        idx
                        for idx, p in enumerate(room["players"])
                        if p.get("participantId") == caller_pid
                    ),
                    -1,
                )
                expected_version = int(payload.get("expectedTurnVersion", -1))
                if (
                    room["status"] != "active"
                    or seat_idx != int(room["activeIndex"])
                    or expected_version != int(room["turnVersion"])
                ):
                    self._fulfill_json(
                        route,
                        {
                            "status": "conflict",
                            "code": "turn_conflict",
                            "room": self._sanitize_room(room, caller_pid),
                        },
                    )
                    return

                self.simulate_turn(
                    code,
                    player_index=seat_idx,
                    kind=str(payload.get("kind") or "guess"),
                    is_correct=bool(payload.get("isCorrect")),
                    points=int(payload.get("points") or 0),
                    slot_ids=[str(s) for s in (payload.get("slotIds") or [])],
                    guess_text=str(payload.get("guessText") or ""),
                    board_exhausted=bool(payload.get("boardExhausted")),
                )
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "room": self._sanitize_room(room, caller_pid),
                    },
                )
                return

            if req_type == "rematch_live_room":
                code = _normalize_code(str(payload.get("code") or ""))
                room = self.rooms.get(code)
                if not room:
                    self._fulfill_json(
                        route,
                        {
                            "status": "not_found",
                            "code": "room_not_found",
                            "message": "Room not found",
                        },
                    )
                    return
                if room.get("status") != "ended":
                    self._fulfill_json(
                        route,
                        {
                            "status": "conflict",
                            "code": "match_not_ended",
                            "message": "Cannot rematch while match is still in progress",
                            "room": self._sanitize_room(room, caller_pid),
                        },
                    )
                    return
                room["roundNumber"] = int(room.get("roundNumber") or 1) + 1
                room["startingIndex"] = 1 - int(room.get("startingIndex") or 0)
                room["activeIndex"] = room["startingIndex"]
                room["status"] = "active"
                room["endReason"] = ""
                room["slotOwners"] = {}
                room["moves"] = []
                room["turnVersion"] += 1
                if payload.get("puzzleNum"):
                    room["puzzleNum"] = int(payload["puzzleNum"])
                if payload.get("puzzleId"):
                    room["puzzleId"] = str(payload["puzzleId"])
                if payload.get("puzzleLabel"):
                    room["puzzleLabel"] = str(payload["puzzleLabel"])
                for p in room["players"]:
                    p["score"] = 0
                    p["lives"] = room["livesPerPlayer"]
                    p["hintsUsed"] = 0
                self._fulfill_json(
                    route,
                    {
                        "status": "success",
                        "room": self._sanitize_room(room, caller_pid),
                    },
                )
                return

        route.fallback()


def _stop_live_polling_safely(page: Page) -> None:
    """Stop any active 2s Live Room poll timers before tearing down the browser context."""
    try:
        page.evaluate("() => { window.FootyPassAndPlay?.stopLivePolling?.(); }")
    except Exception:
        pass


class TestLive1v1RoomsE2E(PlaywrightE2ETestCase):
    """Deterministic Chromium Playwright E2E suite for Live 1v1 Rooms."""

    def _open_live_page(
        self,
        *,
        backend: _MockLiveRoomBackend,
        viewport: dict[str, int] | None = None,
        extra_init_script: str = "",
    ) -> tuple[Any, Page, PageErrorGuard]:
        context, page, guard = create_isolated_page(
            self.browser,
            viewport=viewport or {"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
        if extra_init_script:
            context.add_init_script(extra_init_script)
        # Register after create_isolated_page so Playwright LIFO route priority
        # intercepts Apps Script requests before install_external_route_blocker.
        page.route(LIVE_ROOM_GAS_ROUTE_PATTERN, backend.handle_route)
        return context, page, guard

    def test_trilingual_online_challenge_hubs_live_tab_and_overflow(self) -> None:
        """EN, ES, and PT online-challenge hubs toggle Live 1v1 tab with zero overflow."""
        hub_cases = (
            ("en", "play/online-challenge/", "/games/", "LIVE 1V1"),
            ("es", "es/jugar/reto-online/", "/es/games/", "1V1 EN VIVO"),
            ("pt", "pt/jogar/desafio-online/", "/pt/games/", "1V1 AO VIVO"),
        )
        viewports = (
            ("mobile", {"width": 390, "height": 844}),
            ("desktop", {"width": 1280, "height": 800}),
        )

        for lang, path, expected_prefix, expected_tag in hub_cases:
            for vp_name, vp in viewports:
                with self.subTest(lang=lang, viewport=vp_name):
                    backend = _MockLiveRoomBackend()
                    context, page, guard = self._open_live_page(backend=backend, viewport=vp)
                    try:
                        page.goto(self.url_for(path), wait_until="domcontentloaded")
                        live_tab = page.locator("#fa-hub-tab-live")
                        async_tab = page.locator("#fa-hub-tab-async")
                        expect(live_tab).to_be_visible(timeout=5000)
                        expect(live_tab).to_have_attribute("aria-pressed", "false")
                        expect(async_tab).to_have_attribute("aria-pressed", "true")

                        career_card = page.locator(
                            'a[data-play-card="1"][data-default-href*="career_flight.html?mode=open-challenge"]'
                        )
                        expect(career_card).to_be_visible(timeout=5000)

                        live_tab.click()
                        expect(live_tab).to_have_attribute("aria-pressed", "true", timeout=5000)
                        expect(async_tab).to_have_attribute("aria-pressed", "false", timeout=5000)
                        expect(career_card).to_be_hidden(timeout=5000)

                        card_state = page.evaluate(
                            """() => {
                                const cards = Array.from(document.querySelectorAll('a[data-play-card="1"]'));
                                const visibleCards = cards.filter(
                                    (c) => !c.hidden && !c.classList.contains('hidden') && c.getAttribute('aria-hidden') !== 'true'
                                );
                                const career = cards.find((c) =>
                                    (c.getAttribute('data-default-href') || '').includes('career_flight.html')
                                );
                                return {
                                    totalCount: cards.length,
                                    visibleCount: visibleCards.length,
                                    allVisibleMatchedLiveHref: visibleCards.every((c) => {
                                        const liveHref = c.getAttribute('data-live-href');
                                        return Boolean(liveHref) && c.getAttribute('href') === liveHref;
                                    }),
                                    careerHidden: Boolean(
                                        career &&
                                        career.hidden &&
                                        career.classList.contains('hidden') &&
                                        career.getAttribute('aria-hidden') === 'true' &&
                                        !career.hasAttribute('data-live-href')
                                    ),
                                    headingText: document.getElementById('play-launcher-heading')?.textContent?.trim() || '',
                                    sampleHref: visibleCards[0]?.getAttribute('href') || '',
                                    sampleTag: visibleCards[0]?.querySelector('[data-play-card-tag]')?.textContent?.trim() || '',
                                    scrollWidth: document.documentElement.scrollWidth,
                                    innerWidth: window.innerWidth,
                                };
                            }"""
                        )
                        self.assertGreaterEqual(card_state["visibleCount"], 10)
                        self.assertLess(
                            card_state["visibleCount"],
                            card_state["totalCount"],
                            f"Expected unsupported Live 1v1 cards to be hidden on {path}",
                        )
                        self.assertTrue(
                            card_state["allVisibleMatchedLiveHref"],
                            f"Expected all visible cards to switch to data-live-href on {path}",
                        )
                        self.assertTrue(
                            card_state["careerHidden"],
                            f"Expected career_flight card to be hidden in Live 1v1 mode on {path}",
                        )
                        self.assertIn(
                            str(card_state["visibleCount"]),
                            card_state["headingText"],
                            f"Expected Live 1v1 heading to match visible card count on {path}: {card_state['headingText']}",
                        )
                        self.assertIn(expected_prefix, card_state["sampleHref"])
                        self.assertEqual(card_state["sampleTag"], expected_tag)
                        self.assertLessEqual(
                            card_state["scrollWidth"],
                            card_state["innerWidth"],
                            f"Horizontal overflow on {path} ({vp_name}): "
                            f"scrollWidth={card_state['scrollWidth']} > innerWidth={card_state['innerWidth']}",
                        )

                        # Switch back to Async Challenge and confirm career_flight reappears
                        async_tab.click()
                        expect(async_tab).to_have_attribute("aria-pressed", "true", timeout=5000)
                        expect(live_tab).to_have_attribute("aria-pressed", "false", timeout=5000)
                        expect(career_card).to_be_visible(timeout=5000)
                        self.assertIsNone(career_card.get_attribute("aria-hidden"))
                        self.assertIn(
                            "career_flight.html?mode=open-challenge",
                            career_card.get_attribute("href") or "",
                        )

                        # Deep-linking with ?tab=live hides unsupported cards on initial load
                        if vp_name == "desktop":
                            page.goto(
                                self.url_for(f"{path}?tab=live"), wait_until="domcontentloaded"
                            )
                            expect(live_tab).to_have_attribute("aria-pressed", "true", timeout=5000)
                            expect(career_card).to_be_hidden(timeout=5000)

                        guard.assert_no_errors(context=f"{lang} hub {vp_name}")
                    finally:
                        context.close()

    def test_hub_live_code_join_redirects_and_deep_link_prefills_setup(self) -> None:
        """Valid hub room code redirects to ?room= and pre-fills Live tab setup across EN/ES/PT."""
        backend = _MockLiveRoomBackend()
        backend.seed_room(code="K7M4PX", game_id="top_transfers", host_name="HostEN")

        context, page, guard = self._open_live_page(
            backend=backend,
            viewport={"width": 1280, "height": 800},
        )
        try:
            # 1. Submit valid code on EN hub -> redirect to /games/top_transfers.html?room=K7M4PX
            page.goto(self.url_for("play/online-challenge/"), wait_until="domcontentloaded")
            page.locator("#fa-hub-live-code-input").fill("k7m-4px")
            page.locator("#fa-hub-live-join-btn").click()

            page.wait_for_url(
                re.compile(r"/games/top_transfers\.html\?room=K7M4PX$"), timeout=10000
            )
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
            expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)
            expect(page.locator("#fa-pnp-tab-live")).to_have_attribute(
                "aria-selected", "true", timeout=5000
            )
            expect(page.locator("#fa-pnp-join-code-input")).to_have_value("K7M-4PX", timeout=5000)

            # 2. Verify ES and PT ?room=K7M4PX deep links also pre-fill K7M-4PX on Live tab
            for locale_path in (
                "es/games/top_transfers.html?room=K7M4PX",
                "pt/games/top_transfers.html?room=K7M4PX",
            ):
                page.goto(self.url_for(locale_path), wait_until="domcontentloaded")
                expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
                expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)
                expect(page.locator("#fa-pnp-tab-live")).to_have_attribute(
                    "aria-selected", "true", timeout=5000
                )
                expect(page.locator("#fa-pnp-join-code-input")).to_have_value(
                    "K7M-4PX", timeout=5000
                )

            guard.assert_no_errors(context="hub redirect and ?room= deep-link pre-fill")
        finally:
            _stop_live_polling_safely(page)
            context.close()

    def test_create_room_lobby_polling_turn_sync_and_rematch(self) -> None:
        """Create room -> lobby -> opponent joins via poll -> turn lock -> remote sync -> rematch."""
        backend = _MockLiveRoomBackend()
        seed_solo_storage = (
            "localStorage.setItem('footy_daily_top_transfers_streak', '17');"
            "localStorage.setItem('fa_oc_participant_id', 'oc_host_e2e_001');"
        )
        context, page, guard = self._open_live_page(
            backend=backend,
            viewport={"width": 1280, "height": 800},
            extra_init_script=seed_solo_storage,
        )
        try:
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
            page.locator("#fa-pnp-tab-live").click()
            expect(page.locator("#fa-pnp-tab-live")).to_have_attribute("aria-selected", "true")

            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-start-btn").click()

            # Waiting lobby modal, formatted code, and ?room= URL sync
            expect(page.locator("#fa-pnp-live-lobby-modal")).to_be_visible(timeout=10000)
            expect(page.locator("#fa-pnp-live-code-display")).to_have_text("K7M-4PX", timeout=5000)
            self.assertIn("room=K7M4PX", page.url)

            # Opponent joins on backend -> 2s polling closes lobby & starts active match
            backend.simulate_opponent_join("K7M4PX", player_name="Sam")
            expect(page.locator("#fa-pnp-live-lobby-modal")).to_be_hidden(timeout=8000)
            expect(page.locator("#fa-pnp-live-hud-strip")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).to_have_class(
                re.compile(r"\bis-your-turn\b"), timeout=5000
            )
            expect(page.locator("#guess-input")).to_be_enabled(timeout=5000)
            expect(page.locator("#submit-btn")).to_be_enabled(timeout=5000)

            # Host submits a turn -> POST submit_live_turn -> opponent's turn -> controls lock
            page.evaluate(
                """() => {
                    window.FootyPassAndPlay.onGuessResult({
                        isCorrect: true,
                        points: 1,
                        slotId: 0,
                        guess: 'Neymar',
                    });
                }"""
            )
            expect(page.locator("#guess-input")).to_be_disabled(timeout=5000)
            expect(page.locator("#submit-btn")).to_be_disabled(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).not_to_have_class(
                re.compile(r"\bis-your-turn\b"), timeout=5000
            )
            expect(page.locator("#fa-pnp-score-0")).to_have_text("1", timeout=5000)

            # Opponent submits a remote wrong guess -> polling syncs snapshot & unlocks host
            backend.simulate_turn(
                "K7M4PX",
                player_index=1,
                kind="guess",
                is_correct=False,
                points=0,
                slot_ids=[],
                guess_text="Wrong Guess",
            )
            expect(page.locator("#guess-input")).to_be_enabled(timeout=8000)
            expect(page.locator("#submit-btn")).to_be_enabled(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).to_have_class(
                re.compile(r"\bis-your-turn\b"), timeout=5000
            )

            # Host ends board -> result modal -> rematch_live_room resets scores & flips starter
            page.evaluate(
                """() => {
                    window.FootyPassAndPlay.onGuessResult({
                        isCorrect: true,
                        points: 2,
                        slotId: 1,
                        guess: 'Final Answer',
                        boardExhausted: true,
                    });
                }"""
            )
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=8000)
            expect(page.locator("#fa-guess-panel")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-score-0")).to_have_text("0", timeout=8000)
            # Round 2 flips startingIndex to seat 1 (Sam), so host inputs lock again
            expect(page.locator("#guess-input")).to_be_disabled(timeout=5000)
            expect(page.locator("#submit-btn")).to_be_disabled(timeout=5000)
            self.assertEqual(backend.rooms["K7M4PX"]["roundNumber"], 2)
            self.assertEqual(backend.rooms["K7M4PX"]["startingIndex"], 1)

            post_types = [r["type"] for r in backend.requests if r["method"] == "POST"]
            self.assertIn("create_live_room", post_types)
            self.assertIn("submit_live_turn", post_types)
            self.assertIn("rematch_live_room", post_types)

            # Solo localStorage streak key remains untouched
            solo_streak = page.evaluate(
                "() => localStorage.getItem('footy_daily_top_transfers_streak')"
            )
            self.assertEqual(solo_streak, "17")

            _stop_live_polling_safely(page)
            guard.assert_no_errors(context="create room, poll join, turn sync, and rematch")
        finally:
            _stop_live_polling_safely(page)
            context.close()

    def test_join_room_by_code_from_setup_modal_and_turn_locking(self) -> None:
        """Joining a waiting room by code seats Player 2, locks inputs on host turn, and unlocks on poll."""
        backend = _MockLiveRoomBackend()
        backend.seed_room(
            code="R8N5QY",
            game_id="top_transfers",
            host_name="HostOne",
            host_pid="oc_host_seat0_001",
        )
        context, page, guard = self._open_live_page(
            backend=backend,
            viewport={"width": 1280, "height": 800},
            extra_init_script="localStorage.setItem('fa_oc_participant_id', 'oc_guest_seat1_002');",
        )
        try:
            page.goto(
                self.url_for("games/top_transfers.html?room=R8N5QY"),
                wait_until="domcontentloaded",
            )
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
            expect(page.locator("#fa-pnp-join-code-input")).to_have_value("R8N-5QY", timeout=5000)

            page.locator("#fa-pnp-p1-input").fill("Challenger")
            page.locator("#fa-pnp-join-code-btn").click()

            expect(page.locator("#fa-pnp-setup-modal")).to_be_hidden(timeout=8000)
            expect(page.locator("#fa-pnp-live-hud-strip")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).to_be_visible(timeout=5000)
            # Seat 0 (HostOne) goes first -> Seat 1 (Challenger) inputs are locked
            expect(page.locator("#guess-input")).to_be_disabled(timeout=5000)
            expect(page.locator("#submit-btn")).to_be_disabled(timeout=5000)

            # Host plays a remote turn -> polling unlocks Challenger's controls
            backend.simulate_turn(
                "R8N5QY",
                player_index=0,
                kind="guess",
                is_correct=False,
                points=0,
                slot_ids=[],
                guess_text="Host Miss",
            )
            expect(page.locator("#guess-input")).to_be_enabled(timeout=8000)
            expect(page.locator("#submit-btn")).to_be_enabled(timeout=5000)
            expect(page.locator("#fa-pnp-live-turn-banner")).to_have_class(
                re.compile(r"\bis-your-turn\b"), timeout=5000
            )

            _stop_live_polling_safely(page)
            guard.assert_no_errors(context="join room by code and turn locking")
        finally:
            _stop_live_polling_safely(page)
            context.close()

    def test_live_room_error_states_hub_and_setup_modal(self) -> None:
        """Invalid codes, room_not_found, and room_full show localized alerts and re-enable buttons."""
        backend = _MockLiveRoomBackend()
        backend.seed_room(
            code="F4L2RM",
            game_id="top_transfers",
            host_name="Host",
            host_pid="oc_full_host_001",
            guest_name="Guest",
            guest_pid="oc_full_guest_002",
        )

        # 1. Trilingual hub error states (#fa-hub-live-join-err)
        hub_error_cases = (
            ("en", "play/online-challenge/", "6-character", "not found"),
            ("es", "es/jugar/reto-online/", "6 caracteres", "no encontrada"),
            ("pt", "pt/jogar/desafio-online/", "6 caracteres", "não encontrada"),
        )
        for lang, hub_path, invalid_sub, not_found_sub in hub_error_cases:
            with self.subTest(surface="hub", lang=lang):
                context, page, guard = self._open_live_page(
                    backend=backend,
                    viewport={"width": 390, "height": 844},
                )
                try:
                    page.goto(self.url_for(hub_path), wait_until="domcontentloaded")
                    err_el = page.locator("#fa-hub-live-join-err")
                    join_btn = page.locator("#fa-hub-live-join-btn")

                    # Invalid short code -> client-side validation alert
                    page.locator("#fa-hub-live-code-input").fill("AB12")
                    join_btn.click()
                    expect(err_el).to_be_visible(timeout=5000)
                    expect(err_el).to_contain_text(invalid_sub, ignore_case=True)
                    expect(join_btn).to_be_enabled(timeout=5000)

                    # Nonexistent 6-char code -> room_not_found alert + button re-enabled
                    page.locator("#fa-hub-live-code-input").fill("M4P-9QR")
                    join_btn.click()
                    expect(err_el).to_be_visible(timeout=5000)
                    expect(err_el).to_contain_text(not_found_sub, ignore_case=True)
                    expect(join_btn).to_be_enabled(timeout=5000)

                    guard.assert_no_errors(context=f"{lang} hub live join errors")
                finally:
                    context.close()

        # 2. Setup modal error states (#fa-pnp-live-setup-err) across EN, ES, PT
        setup_error_cases = (
            (
                "en",
                "games/top_transfers.html?mode=pass-and-play",
                "6-character",
                "not found",
                "2 players",
            ),
            (
                "es",
                "es/games/top_transfers.html?mode=pass-and-play",
                "6 caracteres",
                "no encontrada",
                "2 jugadores",
            ),
            (
                "pt",
                "pt/games/top_transfers.html?mode=pass-and-play",
                "6 caracteres",
                "não encontrada",
                "cheia",
            ),
        )
        for lang, game_path, invalid_sub, not_found_sub, full_sub in setup_error_cases:
            with self.subTest(surface="setup_modal", lang=lang):
                context, page, guard = self._open_live_page(
                    backend=backend,
                    viewport={"width": 1280, "height": 800},
                    extra_init_script="localStorage.setItem('fa_oc_participant_id', 'oc_third_player_999');",
                )
                try:
                    page.goto(self.url_for(game_path), wait_until="domcontentloaded")
                    expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
                    page.locator("#fa-pnp-tab-live").click()

                    err_el = page.locator("#fa-pnp-live-setup-err")
                    join_input = page.locator("#fa-pnp-join-code-input")
                    join_btn = page.locator("#fa-pnp-join-code-btn")

                    # Invalid code
                    join_input.fill("123")
                    join_btn.click()
                    expect(err_el).to_be_visible(timeout=5000)
                    expect(err_el).to_contain_text(invalid_sub, ignore_case=True)
                    expect(join_btn).to_be_enabled(timeout=5000)

                    # room_not_found
                    join_input.fill("M4P-9QR")
                    join_btn.click()
                    expect(err_el).to_be_visible(timeout=5000)
                    expect(err_el).to_contain_text(not_found_sub, ignore_case=True)
                    expect(join_btn).to_be_enabled(timeout=5000)

                    # room_full
                    join_input.fill("F4L-2RM")
                    join_btn.click()
                    expect(err_el).to_be_visible(timeout=5000)
                    expect(err_el).to_contain_text(full_sub, ignore_case=True)
                    expect(join_btn).to_be_enabled(timeout=5000)

                    guard.assert_no_errors(context=f"{lang} setup modal live join errors")
                finally:
                    _stop_live_polling_safely(page)
                    context.close()


if __name__ == "__main__":
    unittest.main()
