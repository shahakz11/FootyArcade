"""Playwright E2E tests for League Mode across all 12 modes in English and Spanish."""

from __future__ import annotations

from collections import Counter
from functools import lru_cache
import json
import os
import re
import unicodedata
import unittest
from pathlib import Path
from urllib.parse import urlparse

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

REPO_ROOT = Path(__file__).resolve().parent.parent

LEAGUE_SLUG = "premier-league"

ALL_12_MODES = (
    "anyone_but",
    "club_connect",
    "linem_up",
    "more_or_less",
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
    "this_and_that",
    "top_scorers",
    "top_transfers",
    "transfer_destination",
)


PROGRESSION_CASES: tuple[tuple[str, str, str], ...] = (
    ("premier-league", "played_with", "en"),
    ("la-liga", "club_connect", "es"),
    ("champions-league", "top_transfers", "en"),
    ("world-cup", "more_or_less", "es"),
    ("bundesliga", "played_with", "en"),
    ("serie-a", "club_connect", "es"),
    ("ligue-1", "club_connect", "en"),
)

# Representative canonical League & Mode pages covering all 7 league packs,
# all 6 canonical modes (club_connect, linem_up, player_chain, this_and_that,
# top_scorers, top_transfers), and both EN and ES locales.
CANONICAL_MATRIX: tuple[tuple[str, str, str, str], ...] = (
    ("en", "premier-league", "club_connect", "/leagues/premier-league/club-connect/index.html"),
    ("en", "premier-league", "player_chain", "/leagues/premier-league/player-chain/index.html"),
    ("en", "la-liga", "linem_up", "/leagues/la-liga/linem-up/index.html"),
    ("en", "champions-league", "top_scorers", "/leagues/champions-league/top-scorers/index.html"),
    ("en", "world-cup", "top_transfers", "/leagues/world-cup/top-transfers/index.html"),
    ("en", "world-cup", "this_and_that", "/leagues/world-cup/this-and-that/index.html"),
    ("en", "bundesliga", "club_connect", "/leagues/bundesliga/club-connect/index.html"),
    ("en", "serie-a", "linem_up", "/leagues/serie-a/linem-up/index.html"),
    ("en", "ligue-1", "top_scorers", "/leagues/ligue-1/top-scorers/index.html"),
    ("es", "premier-league", "top_transfers", "/es/ligas/premier-league/top-fichajes/index.html"),
    ("es", "la-liga", "club_connect", "/es/ligas/la-liga/conexion-de-clubes/index.html"),
    ("es", "la-liga", "player_chain", "/es/ligas/la-liga/cadena-de-jugadores/index.html"),
    ("es", "champions-league", "linem_up", "/es/ligas/champions-league/once-inicial/index.html"),
    (
        "es",
        "champions-league",
        "this_and_that",
        "/es/ligas/champions-league/esto-y-aquello/index.html",
    ),
    ("es", "world-cup", "top_scorers", "/es/ligas/mundial/maximos-goleadores/index.html"),
    ("es", "bundesliga", "club_connect", "/es/ligas/bundesliga/conexion-de-clubes/index.html"),
    ("es", "serie-a", "top_transfers", "/es/ligas/serie-a/top-fichajes/index.html"),
    ("es", "ligue-1", "linem_up", "/es/ligas/ligue-1/once-inicial/index.html"),
    (
        "es",
        "premier-league",
        "player_chain",
        "/es/ligas/premier-league/cadena-de-jugadores/index.html",
    ),
    ("es", "world-cup", "this_and_that", "/es/ligas/mundial/esto-y-aquello/index.html"),
)

PLAYER_CHAIN_POOL_CASES: tuple[tuple[str, str, bool], ...] = (
    ("premier-league", "en", False),
    ("premier-league", "es", False),
    ("bundesliga", "en", True),
)


def _resolve_league_hub_path(slug: str, locale: str) -> str:
    if locale == "es":
        es_slug = "mundial" if slug == "world-cup" else slug
        return f"/es/ligas/{es_slug}/"
    return f"/leagues/{slug}/"


def _load_league_puzzle(slug: str, mode: str, index: int = 0) -> dict:
    chunk_path = REPO_ROOT / "games" / "league-packs" / slug / mode / "c0.json"
    chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
    return chunk["puzzles"][index]["data"]


def _norm_player_name(name: str) -> str:
    return (
        "".join(ch for ch in unicodedata.normalize("NFD", name) if unicodedata.category(ch) != "Mn")
        .lower()
        .strip()
    )


@lru_cache(maxsize=1)
def _load_all_players_index() -> tuple[dict[int, str], Counter[str]]:
    players = json.loads((REPO_ROOT / "all_players.json").read_text(encoding="utf-8"))
    by_id: dict[int, str] = {}
    counts: Counter[str] = Counter()
    for entry in players:
        name = str(entry.get("Name") or "").strip()
        if not name:
            continue
        counts[_norm_player_name(name)] += 1
        pid = entry.get("player_id")
        if isinstance(pid, int):
            by_id[pid] = name
    return by_id, counts


def _resolve_player_chain_step0_fixture(slug: str) -> tuple[str, str]:
    """Dynamically resolve (pool_id, valid_player_name) for Step 1 of a player_chain pack."""
    puzzle_data = _load_league_puzzle(slug, "player_chain", index=0)
    steps = puzzle_data.get("steps") or []
    assert steps, f"player_chain pack {slug} puzzle 0 must have steps"
    pool_ref = steps[0].get("valid_players_pool")
    pool_id = pool_ref if isinstance(pool_ref, str) else (pool_ref or {}).get("id")
    assert pool_id, f"player_chain pack {slug} step 0 must reference valid_players_pool"

    pool_path = REPO_ROOT / "games" / "league-packs" / "_pools" / f"{pool_id}.json"
    pool_payload = json.loads(pool_path.read_text(encoding="utf-8"))
    names_pool_ref = pool_payload.get("valid_names_pool")
    names_pool_id = (
        names_pool_ref if isinstance(names_pool_ref, str) else (names_pool_ref or {}).get("id")
    )
    assert names_pool_id, f"Pool {pool_id} must reference valid_names_pool"

    names_path = REPO_ROOT / "games" / "pools" / f"{names_pool_id}.json"
    names = json.loads(names_path.read_text(encoding="utf-8"))
    assert isinstance(names, list) and names, f"Names pool {names_pool_id} must be a non-empty list"

    target_norm = _norm_player_name(
        str(puzzle_data.get("target_player") or puzzle_data.get("mystery_player") or "")
    )
    names_set = {str(n).strip() for n in names if str(n).strip()}
    by_id, name_counts = _load_all_players_index()

    # Prefer a player from valid_id_deltas whose normalized name is unique in all_players.json
    # so direct text submission never collides with a homonym carrying a different player_id.
    chosen_name = ""
    current_pid = 0
    for delta in pool_payload.get("valid_id_deltas") or ():
        current_pid += int(delta)
        candidate = by_id.get(current_pid, "")
        if (
            candidate
            and candidate in names_set
            and _norm_player_name(candidate) != target_norm
            and name_counts[_norm_player_name(candidate)] == 1
        ):
            chosen_name = candidate
            break

    if not chosen_name:
        for candidate in names:
            text = str(candidate).strip()
            if text and _norm_player_name(text) != target_norm:
                chosen_name = text
                break
    if not chosen_name:
        chosen_name = str(names[0]).strip()
    assert chosen_name, f"Could not resolve a valid player name for {slug}"
    return str(pool_id), chosen_name


def _dismiss_htp_if_visible(page) -> None:
    close_htp = page.locator("#close-how-to-play-btn2")
    try:
        close_htp.wait_for(state="visible", timeout=1500)
    except Exception:
        return
    if close_htp.is_visible():
        close_htp.click()
        page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)


def _submit_league_guess(page, answer: str) -> None:
    guess_input = page.locator("#guess-input")
    guess_input.wait_for(state="visible", timeout=5000)
    guess_input.fill(answer)
    page.locator("#submit-btn").click()
    page.wait_for_function(
        """() => {
            const modal = document.getElementById('result-modal');
            if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                return true;
            }
            const input = document.getElementById('guess-input');
            return !input || input.value.trim() === '';
        }""",
        timeout=5000,
    )


def _solve_league_puzzle(page, mode: str, puzzle_data: dict) -> None:
    if mode == "played_with":
        mystery_player = puzzle_data["mystery_player"]
        assert mystery_player, "played_with puzzle must have a mystery_player"
        _submit_league_guess(page, mystery_player)
    elif mode == "club_connect":
        club_name = puzzle_data["club"]
        assert club_name, "club_connect puzzle must have a club"
        _submit_league_guess(page, club_name)
    elif mode == "top_transfers":
        transfers = puzzle_data.get("transfers") or []
        assert transfers, "top_transfers puzzle must have transfers"
        seen: set[str] = set()
        for entry in transfers:
            if page.locator("#result-modal").is_visible():
                break
            player_name = str(entry["player_name"]).strip()
            norm = player_name.lower()
            if norm in seen:
                continue
            seen.add(norm)
            _submit_league_guess(page, player_name)
    elif mode == "more_or_less":
        chain = puzzle_data.get("chain") or []
        total_rounds = int(puzzle_data.get("total_rounds") or max(0, len(chain) - 1))
        assert len(chain) >= total_rounds + 1 and total_rounds > 0, (
            "more_or_less puzzle must have a valid chain"
        )
        for round_idx in range(total_rounds):
            anchor_val = chain[round_idx]["stat_value"]
            challenger_val = chain[round_idx + 1]["stat_value"]
            btn_selector = "#btn-more" if challenger_val > anchor_val else "#btn-less"
            page.locator(btn_selector).wait_for(state="visible", timeout=5000)
            page.locator(btn_selector).click()
            if round_idx + 1 < total_rounds:
                expected_next_round = round_idx + 2
                page.wait_for_function(
                    r"""(targetRound) => {
                        const el = document.getElementById('round-counter-label');
                        const txt = el ? el.textContent.trim() : '';
                        const m = txt.match(/(\d+)\s*\//);
                        return Boolean(m && parseInt(m[1], 10) >= targetRound);
                    }""",
                    arg=expected_next_round,
                    timeout=5000,
                )
    else:
        raise ValueError(f"Unsupported league solver mode: {mode}")


class TestLeagueModeE2E(PlaywrightE2ETestCase):
    def test_all_12_modes_boot_cleanly_en_and_es(self):
        """All 12 modes must boot cleanly in EN, ES, and PT-BR under ?league=premier-league."""
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        for locale, prefix in (("en", "/games"), ("es", "/es/games"), ("pt", "/pt/games")):
            for mode in ALL_12_MODES:
                route = f"{prefix}/{mode}.html?league={LEAGUE_SLUG}"
                guard.clear()
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                    timeout=10000,
                )
                active = page.evaluate(
                    """() => {
                        const a = window.FootyLeagueMode && window.FootyLeagueMode.active;
                        return a ? { slug: a.slug, gameId: a.gameId, total: a.total, index: a.index } : null;
                    }"""
                )
                error_banner_count = page.locator("#fa-league-error-banner").count()

                with self.subTest(locale=locale, mode=mode):
                    guard.assert_no_errors(route)
                    self.assertIsNotNone(
                        active,
                        f"window.FootyLeagueMode.active was null on {route}",
                    )
                    self.assertEqual(active["slug"], LEAGUE_SLUG)
                    self.assertEqual(active["gameId"], mode)
                    self.assertGreaterEqual(active["total"], 1)
                    self.assertEqual(
                        error_banner_count,
                        0,
                        f"#fa-league-error-banner unexpectedly rendered on {route}",
                    )

    def test_canonical_league_mode_pages_boot_and_strip_day_nav_en_and_es(self):
        """Representative EN/ES canonical pages across all 7 packs and 6 modes boot cleanly and strip daily nav."""
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        for locale, slug, mode, route in CANONICAL_MATRIX:
            expected_hub = _resolve_league_hub_path(slug, locale)
            guard.clear()
            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )

            snapshot = page.evaluate(
                """() => {
                    const active = window.FootyLeagueMode && window.FootyLeagueMode.active;
                    const hubEl = document.getElementById('fa-lm-hub');
                    const inspectNav = (id) => {
                        const el = document.getElementById(id);
                        if (!el) return null;
                        const style = window.getComputedStyle(el);
                        return {
                            hasHref: el.hasAttribute('href'),
                            ariaDisabled: el.getAttribute('aria-disabled'),
                            hasHiddenClass: el.classList.contains('hidden'),
                            display: style.display,
                            visibility: style.visibility,
                        };
                    };
                    return {
                        active: active
                            ? {
                                  slug: active.slug,
                                  gameId: active.gameId,
                                  total: active.total,
                                  index: active.index,
                              }
                            : null,
                        hubHref: hubEl ? hubEl.getAttribute('href') : null,
                        errorBannerCount: document.querySelectorAll('#fa-league-error-banner').length,
                        navBack: inspectNav('nav-back-btn'),
                        navFront: inspectNav('nav-front-btn'),
                    };
                }"""
            )

            with self.subTest(locale=locale, slug=slug, mode=mode, route=route):
                guard.assert_no_errors(route)
                active = snapshot["active"]
                self.assertIsNotNone(active, f"window.FootyLeagueMode.active was null on {route}")
                self.assertEqual(active["slug"], slug)
                self.assertEqual(active["gameId"], mode)
                self.assertGreaterEqual(active["total"], 1)
                self.assertEqual(
                    snapshot["hubHref"],
                    expected_hub,
                    f"Expected #fa-lm-hub href '{expected_hub}' on {route}, got '{snapshot['hubHref']}'",
                )
                self.assertEqual(
                    snapshot["errorBannerCount"],
                    0,
                    f"#fa-league-error-banner unexpectedly rendered on {route}",
                )

                for nav_id, nav_info in (
                    ("#nav-back-btn", snapshot["navBack"]),
                    ("#nav-front-btn", snapshot["navFront"]),
                ):
                    self.assertIsNotNone(nav_info, f"{nav_id} missing from DOM on {route}")
                    self.assertFalse(
                        nav_info["hasHref"],
                        f"{nav_id} must not have an href attribute on canonical page {route}",
                    )
                    self.assertEqual(
                        nav_info["ariaDisabled"],
                        "true",
                        f"{nav_id} must have aria-disabled='true' on canonical page {route}",
                    )
                    is_hidden = (
                        nav_info["hasHiddenClass"]
                        or nav_info["display"] == "none"
                        or nav_info["visibility"] == "hidden"
                    )
                    self.assertTrue(
                        is_hidden,
                        f"{nav_id} must be hidden on canonical page {route}: {nav_info}",
                    )

    def test_player_chain_lazy_pool_hydration_and_step1_guess_en_and_es(self):
        """player_chain lazy-loads /games/league-packs/_pools/pc_*.json (HTTP 200) and accepts a Step 1 guess."""
        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        # Disable HTTP cache on the reused context so every case records a fresh HTTP 200 pool response.
        cdp = page.context.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})

        captured_pools: list[tuple[str, int, dict]] = []

        def _on_response(response) -> None:
            if "/games/league-packs/_pools/pc_" in response.url and ".json" in response.url:
                try:
                    body = response.json()
                except Exception:
                    body = {}
                captured_pools.append((response.url, response.status, body))

        page.on("response", _on_response)

        for idx, (slug, locale, expect_custom_ids) in enumerate(PLAYER_CHAIN_POOL_CASES):
            pool_id, valid_player_name = _resolve_player_chain_step0_fixture(slug)
            game_prefix = "/es/games" if locale == "es" else "/games"
            route = f"{game_prefix}/player_chain.html?league={slug}"
            expected_pool_fragment = f"/games/league-packs/_pools/{pool_id}.json"

            if idx > 0:
                page.evaluate("() => localStorage.clear()")
            guard.clear()
            captured_pools.clear()

            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )
            _dismiss_htp_if_visible(page)

            matching_pools = [
                (url, status, payload)
                for url, status, payload in captured_pools
                if expected_pool_fragment in url
            ]

            with self.subTest(slug=slug, locale=locale, pool_id=pool_id):
                self.assertTrue(
                    matching_pools,
                    f"Expected network fetch for {expected_pool_fragment} on {route}; saw {[u for u, _, _ in captured_pools]}",
                )
                pool_url, pool_status, pool_payload = matching_pools[-1]
                self.assertEqual(
                    pool_status,
                    200,
                    f"Expected HTTP 200 for {pool_url} on {route}, got {pool_status}",
                )
                self.assertIsInstance(
                    pool_payload.get("valid_id_deltas"),
                    list,
                    f"Pool {pool_url} missing valid_id_deltas list",
                )
                self.assertTrue(
                    pool_payload.get("valid_names_pool"),
                    f"Pool {pool_url} missing valid_names_pool",
                )
                self.assertIsInstance(
                    pool_payload.get("valid_players_count"),
                    int,
                    f"Pool {pool_url} missing integer valid_players_count",
                )
                self.assertGreaterEqual(pool_payload["valid_players_count"], 1)
                if expect_custom_ids:
                    self.assertIsInstance(
                        pool_payload.get("valid_custom_ids"),
                        list,
                        f"Pool {pool_url} expected valid_custom_ids list for {slug}",
                    )
                    self.assertGreaterEqual(len(pool_payload["valid_custom_ids"]), 1)

                # Submit dynamically resolved Step 1 player via #guess-input and #submit-btn
                guess_input = page.locator("#guess-input")
                guess_input.wait_for(state="visible", timeout=5000)
                guess_input.fill(valid_player_name)
                page.locator("#submit-btn").click()

                page.wait_for_function(
                    """(expectedName) => {
                        const node = document.getElementById('chain-node-0');
                        if (!node) return false;
                        return node.textContent.toLowerCase().includes(expectedName.toLowerCase());
                    }""",
                    arg=valid_player_name,
                    timeout=10000,
                )

                step0_text = page.locator("#chain-node-0").inner_text()
                self.assertIn(
                    valid_player_name.lower(),
                    step0_text.lower(),
                    f"Solved player '{valid_player_name}' did not appear in #chain-node-0 on {route}",
                )
                self.assertTrue(
                    page.locator("#error-message").is_hidden(),
                    f"#error-message unexpectedly visible after valid guess '{valid_player_name}' on {route}",
                )
                self.assertEqual(
                    page.locator("#fa-league-error-banner").count(),
                    0,
                    f"#fa-league-error-banner unexpectedly rendered on {route}",
                )
                guard.assert_no_errors(f"{route} player_chain step 1")

    def _assert_league_progression_flow(self, *, slug: str, mode: str, locale: str) -> None:
        puzzle_data = _load_league_puzzle(slug, mode, index=0)
        game_prefix = "/es/games" if locale == "es" else "/games"
        route = f"{game_prefix}/{mode}.html?league={slug}"
        hub_path = _resolve_league_hub_path(slug, locale)
        league_storage_key = f"footy_v2_{mode}_league_{slug}"
        daily_storage_key = f"footy_v2_{mode}"

        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_function(
            "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
            timeout=10000,
        )
        _dismiss_htp_if_visible(page)

        counter_text = page.locator("#fa-lm-counter").inner_text().strip()
        self.assertTrue(
            counter_text.startswith("1 / "),
            f"[{slug}/{mode}/{locale}] Expected initial league counter '1 / N', got '{counter_text}'",
        )
        self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

        # Solve puzzle 1 deterministically from c0.json
        _solve_league_puzzle(page, mode, puzzle_data)

        page.wait_for_selector("#result-modal", state="visible", timeout=5000)
        next_cta = page.locator("#fa-modal-next-league-cta")
        next_cta.wait_for(state="visible", timeout=5000)

        # Verify localStorage isolation: league key populated with won=true, daily key untouched
        storage_snapshot = page.evaluate(
            """([leagueKey, dailyKey]) => ({
                league: localStorage.getItem(leagueKey),
                daily: localStorage.getItem(dailyKey),
            })""",
            [league_storage_key, daily_storage_key],
        )
        self.assertIsNotNone(
            storage_snapshot["league"],
            f"League Mode completion must be saved under {league_storage_key}",
        )
        self.assertIsNone(
            storage_snapshot["daily"],
            f"League Mode completion must NOT pollute daily key {daily_storage_key}",
        )
        league_data = json.loads(storage_snapshot["league"])
        self.assertIn("1", league_data.get("history", {}))
        self.assertTrue(
            league_data["history"]["1"].get("won"),
            f"[{slug}/{mode}/{locale}] Expected history['1'].won to be True",
        )

        # Verify post-reload restoration of completed League Mode state
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_function(
            "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
            timeout=10000,
        )
        if mode == "more_or_less":
            inline_modal_btn = page.locator("#inline-modal-btn")
            inline_modal_btn.wait_for(state="visible", timeout=5000)
            inline_modal_btn.click()
        page.wait_for_selector("#result-modal", state="visible", timeout=5000)
        next_cta = page.locator("#fa-modal-next-league-cta")
        next_cta.wait_for(state="visible", timeout=5000)
        reloaded_counter = page.locator("#fa-lm-counter").inner_text().strip()
        self.assertTrue(
            reloaded_counter.startswith("1 / "),
            f"[{slug}/{mode}/{locale}] Expected reloaded counter '1 / N', got '{reloaded_counter}'",
        )
        storage_after_reload = page.evaluate(
            """([leagueKey, dailyKey]) => ({
                league: localStorage.getItem(leagueKey),
                daily: localStorage.getItem(dailyKey),
            })""",
            [league_storage_key, daily_storage_key],
        )
        self.assertIsNotNone(storage_after_reload["league"])
        self.assertIsNone(storage_after_reload["daily"])
        self.assertTrue(
            json.loads(storage_after_reload["league"])["history"]["1"].get("won"),
            f"[{slug}/{mode}/{locale}] Reload lost won=True in {league_storage_key}",
        )

        # Advance to puzzle 2 via #fa-modal-next-league-cta
        next_cta.click()
        page.wait_for_url(
            f"**{game_prefix}/{mode}.html?league={slug}&p=2*",
            timeout=10000,
        )
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_function(
            "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 1",
            timeout=10000,
        )
        counter_p2 = page.locator("#fa-lm-counter").inner_text().strip()
        self.assertTrue(
            counter_p2.startswith("2 / "),
            f"[{slug}/{mode}/{locale}] Expected puzzle 2 counter '2 / N', got '{counter_p2}'",
        )
        self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

        # Navigate to localized competition hub and verify progress hydration
        page.goto(f"{self.base_url}{hub_path}", wait_until="domcontentloaded")
        page.wait_for_selector("#fa-league-hub-progress", state="visible", timeout=10000)
        mode_card = page.locator(f'a[data-league-slug="{slug}"][data-game-id="{mode}"]')
        self.assertEqual(
            mode_card.get_attribute("data-solved-count"),
            "1",
            f"[{slug}/{mode}/{locale}] Expected data-solved-count='1' on {hub_path}",
        )
        self.assertIn(
            "p=2",
            mode_card.get_attribute("href") or "",
            f"[{slug}/{mode}/{locale}] Expected next-puzzle href with p=2 on {hub_path}",
        )
        hub_progress_text = page.locator("#fa-league-hub-progress").inner_text()
        self.assertIn(
            "1 /",
            hub_progress_text,
            f"[{slug}/{mode}/{locale}] Expected '1 /' in #fa-league-hub-progress on {hub_path}",
        )

        guard.assert_no_errors(f"{slug}/{mode}/{locale} league progression")

    def test_multi_pack_engine_progression_reload_isolation_and_hub_hydration_en_and_es(self):
        """Progression, storage isolation, reload restoration, and EN/ES hub hydration hold across packs and engines."""
        for slug, mode, locale in PROGRESSION_CASES:
            with self.subTest(slug=slug, mode=mode, locale=locale):
                self._assert_league_progression_flow(slug=slug, mode=mode, locale=locale)

    def test_league_mode_bar_prev_next_navigation_and_bounds_en_and_es(self):
        """#fa-lm-next and #fa-lm-prev update URL (p=2 -> p=1), counter, and disabled boundary state."""
        nav_cases = (
            (
                "en",
                "/games/played_with.html?league=premier-league",
                "premier-league",
                "played_with",
            ),
            ("es", "/es/games/club_connect.html?league=la-liga", "la-liga", "club_connect"),
        )
        for locale, route, slug, mode in nav_cases:
            with self.subTest(locale=locale, slug=slug, mode=mode):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 0",
                    timeout=10000,
                )
                _dismiss_htp_if_visible(page)

                # Puzzle 1 boundary: #fa-lm-prev is disabled, #fa-lm-next is enabled
                prev_btn = page.locator("#fa-lm-prev")
                next_btn = page.locator("#fa-lm-next")
                self.assertEqual(
                    prev_btn.get_attribute("aria-disabled"),
                    "true",
                    f"[{locale}/{slug}/{mode}] #fa-lm-prev must be aria-disabled='true' on puzzle 1",
                )
                self.assertIsNone(
                    next_btn.get_attribute("aria-disabled"),
                    f"[{locale}/{slug}/{mode}] #fa-lm-next must be enabled on puzzle 1",
                )
                self.assertTrue(
                    page.locator("#fa-lm-counter").inner_text().strip().startswith("1 / ")
                )

                # Click #fa-lm-next -> p=2, counter '2 / N', #fa-lm-prev enabled
                next_btn.click()
                page.wait_for_url(f"**/{mode}.html?league={slug}&p=2*", timeout=10000)
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 1",
                    timeout=10000,
                )
                self.assertTrue(
                    page.locator("#fa-lm-counter").inner_text().strip().startswith("2 / "),
                    f"[{locale}/{slug}/{mode}] Expected counter '2 / N' after clicking #fa-lm-next",
                )
                self.assertIsNone(
                    page.locator("#fa-lm-prev").get_attribute("aria-disabled"),
                    f"[{locale}/{slug}/{mode}] #fa-lm-prev must be enabled on puzzle 2",
                )

                # Click #fa-lm-prev -> p=1, counter '1 / N', #fa-lm-prev disabled again
                page.locator("#fa-lm-prev").click()
                page.wait_for_url(f"**/{mode}.html?league={slug}&p=1*", timeout=10000)
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 0",
                    timeout=10000,
                )
                self.assertTrue(
                    page.locator("#fa-lm-counter").inner_text().strip().startswith("1 / "),
                    f"[{locale}/{slug}/{mode}] Expected counter '1 / N' after clicking #fa-lm-prev",
                )
                self.assertEqual(
                    page.locator("#fa-lm-prev").get_attribute("aria-disabled"),
                    "true",
                    f"[{locale}/{slug}/{mode}] #fa-lm-prev must return to aria-disabled='true' on puzzle 1",
                )
                guard.assert_no_errors(f"{locale}/{slug}/{mode} nav")

    def test_http_503_pack_fetch_shows_error_banner_without_orphaned_bar(self):
        """Simulated HTTP 503 pack-fetch failure renders #fa-league-error-banner with no #fa-league-mode-bar."""
        pack_index_path = f"/games/league-packs/{LEAGUE_SLUG}/played_with/index.json"
        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800},
            allowed_http_errors=[(503, pack_index_path)],
            allowed_console_errors=[re.compile(r"status of 503\b")],
        )

        page.route(
            f"**{pack_index_path}*",
            lambda route: route.fulfill(status=503, content_type="application/json", body="{}"),
        )
        page.goto(
            f"{self.base_url}/games/played_with.html?league={LEAGUE_SLUG}",
            wait_until="domcontentloaded",
        )
        page.wait_for_selector("#fa-league-error-banner", state="visible", timeout=10000)

        self.assertEqual(
            page.locator("#fa-league-mode-bar").count(),
            0,
            "HTTP 503 pack-fetch failure must not leave an orphaned #fa-league-mode-bar",
        )
        active = page.evaluate(
            "() => (window.FootyLeagueMode ? window.FootyLeagueMode.active : null)"
        )
        self.assertIsNone(active)
        guard.assert_no_errors("http 503 pack fetch")

    def test_mobile_league_mode_bar_compact_two_rows_en_and_es(self):
        """On 390x844 mobile, #fa-league-mode-bar stays compact (<95px, single action row) with #guess-input above the fold."""
        page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
        for locale, route in (
            ("en", f"/games/top_transfers.html?league={LEAGUE_SLUG}"),
            ("es", f"/es/games/top_transfers.html?league={LEAGUE_SLUG}"),
        ):
            guard.clear()
            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )
            _dismiss_htp_if_visible(page)

            metrics = page.evaluate(
                """() => {
                    const rect = (sel) => {
                        const el = document.querySelector(sel);
                        if (!el) return null;
                        const r = el.getBoundingClientRect();
                        return {
                            top: r.top,
                            bottom: r.bottom,
                            left: r.left,
                            right: r.right,
                            width: r.width,
                            height: r.height,
                        };
                    };
                    return {
                        bar: rect('#fa-league-mode-bar'),
                        prev: rect('#fa-lm-prev'),
                        next: rect('#fa-lm-next'),
                        hub: rect('#fa-lm-hub'),
                        daily: rect('#fa-lm-daily'),
                        guessInput: rect('#guess-input'),
                        scrollWidth: document.documentElement.scrollWidth,
                        clientWidth: document.documentElement.clientWidth,
                    };
                }"""
            )

            with self.subTest(locale=locale, route=route):
                guard.assert_no_errors(route)
                self.assertIsNotNone(metrics["bar"], f"#fa-league-mode-bar missing on {route}")
                self.assertLess(
                    metrics["bar"]["height"],
                    95,
                    f"#fa-league-mode-bar too tall on {locale} 390x844: {metrics['bar']['height']:.1f}px",
                )

                controls = [
                    ("prev", metrics["prev"]),
                    ("next", metrics["next"]),
                    ("hub", metrics["hub"]),
                    ("daily", metrics["daily"]),
                ]
                for name, box in controls:
                    self.assertIsNotNone(box, f"Control {name} missing on {route}")
                    self.assertGreaterEqual(
                        box["height"],
                        36,
                        f"Control {name} height < 36px on {locale}: {box['height']:.1f}px",
                    )
                tops = [box["top"] for _, box in controls]
                self.assertLessEqual(
                    max(tops) - min(tops),
                    2.0,
                    f"League mode controls wrapped onto multiple rows on {locale}: tops={tops}",
                )
                self.assertLessEqual(
                    metrics["scrollWidth"],
                    metrics["clientWidth"],
                    f"Horizontal overflow on {locale} 390x844: scrollWidth={metrics['scrollWidth']} > clientWidth={metrics['clientWidth']}",
                )
                self.assertIsNotNone(metrics["guessInput"], f"#guess-input missing on {route}")
                self.assertLessEqual(
                    metrics["guessInput"]["bottom"],
                    844,
                    f"#guess-input pushed below 844px fold on {locale}: bottom={metrics['guessInput']['bottom']:.1f}px",
                )

    def test_lazy_boot_gating_skips_league_mode_script_on_non_league_routes(self):
        """Plain daily, _d1, _p1, invalid-slug, and excluded club_connect+world-cup routes must not request footy-league-mode.min.js."""
        non_league_routes: tuple[tuple[str, str], ...] = (
            ("en_daily", "/games/top_transfers.html"),
            ("es_daily", "/es/games/top_transfers.html"),
            ("en_d1", "/games/top_transfers_d1.html"),
            ("en_d1_with_league_param", "/games/top_transfers_d1.html?league=premier-league"),
            ("invalid_slug", "/games/top_transfers.html?league=not-a-league"),
            ("excluded_world_cup_club_connect", "/games/club_connect.html?league=world-cup"),
        )

        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        league_script_requests: list[str] = []
        page.on(
            "request",
            lambda req: (
                league_script_requests.append(req.url)
                if "footy-league-mode.min.js" in req.url
                else None
            ),
        )

        for label, route in non_league_routes:
            with self.subTest(case=label, route=route):
                guard.clear()
                league_script_requests.clear()
                page.goto(f"{self.base_url}{route}", wait_until="load")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && document.getElementById('guess-input'))",
                    timeout=10000,
                )
                self.assertEqual(
                    league_script_requests,
                    [],
                    f"[{label}] Expected zero footy-league-mode.min.js requests on {route}, got: {league_script_requests}",
                )
                self.assertFalse(
                    page.evaluate("() => Boolean(window.FootyLeagueMode)"),
                    f"[{label}] window.FootyLeagueMode must not load on {route}",
                )
                self.assertEqual(
                    page.locator("#fa-league-mode-bar").count(),
                    0,
                    f"[{label}] #fa-league-mode-bar must not mount on {route}",
                )
                guard.assert_no_errors(f"lazy-boot gating {label}")

        # Retained _p{N} permalink route (intercepted locally because LocalStaticServer does not run firebase.json rewrites)
        base_html = (REPO_ROOT / "games" / "top_transfers.html").read_text(encoding="utf-8")
        puzzle_num_match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", base_html)
        self.assertIsNotNone(
            puzzle_num_match, "Could not find PUZZLE_NUMBER in games/top_transfers.html"
        )
        retained_puzzle_num = max(1, int(puzzle_num_match.group(1)) - 10)
        permalink_route = f"/games/top_transfers_p{retained_puzzle_num}.html?league={LEAGUE_SLUG}"
        with self.subTest(
            case="en_permalink_with_league_param",
            route=permalink_route,
        ):
            p1_page, p1_guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
            p1_league_requests: list[str] = []
            p1_page.on(
                "request",
                lambda req: (
                    p1_league_requests.append(req.url)
                    if "footy-league-mode.min.js" in req.url
                    else None
                ),
            )
            p1_payload = json.dumps(
                {
                    "puzzleId": retained_puzzle_num,
                    "data": _load_league_puzzle(LEAGUE_SLUG, "top_transfers", index=0),
                }
            )
            p1_page.route(
                f"**/games/top_transfers_p{retained_puzzle_num}.html*",
                lambda route: route.fulfill(
                    status=200,
                    content_type="text/html; charset=utf-8",
                    body=base_html,
                ),
            )
            p1_page.route(
                f"**/games/puzzles/top_transfers/p{retained_puzzle_num}.json*",
                lambda route: route.fulfill(
                    status=200,
                    content_type="application/json; charset=utf-8",
                    body=p1_payload,
                ),
            )
            p1_page.goto(
                f"{self.base_url}{permalink_route}",
                wait_until="load",
            )
            p1_page.wait_for_function(
                f"() => Boolean(window.FootyUI && window.PUZZLE_NUMBER === {retained_puzzle_num} && document.getElementById('guess-input'))",
                timeout=10000,
            )
            self.assertEqual(
                p1_league_requests,
                [],
                f"Expected zero footy-league-mode.min.js requests on _p{retained_puzzle_num} route, got: {p1_league_requests}",
            )
            self.assertFalse(
                p1_page.evaluate("() => Boolean(window.FootyLeagueMode)"),
                f"window.FootyLeagueMode must not load on _p{retained_puzzle_num} route",
            )
            p1_guard.assert_no_errors(f"lazy-boot gating en_p{retained_puzzle_num}")

    def test_challenge_boot_signals_load_chunk_and_suppress_htp_modal(self):
        """Positive challenge URL/sessionStorage signals on League Mode routes load /games/chunks/challenge- (HTTP 200) and suppress #how-to-play-modal."""
        signal_cases: tuple[tuple[str, str, str | None, bool], ...] = (
            (
                "oc_query_param",
                "/leagues/premier-league/top-transfers/?oc=OC1234",
                None,
                True,
            ),
            (
                "mode_open_challenge",
                "/leagues/premier-league/top-transfers/?mode=open-challenge",
                None,
                True,
            ),
            (
                "session_storage_fa_oc_scope",
                "/leagues/premier-league/top-transfers/",
                "sessionStorage.setItem('fa_oc_scope_top_transfers_1', 'OC1234');",
                True,
            ),
            (
                "c_query_param",
                f"/games/top_transfers.html?league={LEAGUE_SLUG}&c=test",
                None,
                False,
            ),
        )

        for label, route, init_script, suppresses_htp in signal_cases:
            with self.subTest(signal=label, route=route):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
                if init_script:
                    page.add_init_script(init_script)

                with page.expect_response(
                    lambda resp: "/games/chunks/challenge-" in resp.url and resp.status == 200,
                    timeout=10000,
                ) as resp_info:
                    page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")

                self.assertEqual(
                    resp_info.value.status,
                    200,
                    f"[{label}] Expected HTTP 200 for /games/chunks/challenge- on {route}",
                )
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyUI && window.FootyUI._challengeApi)",
                    timeout=10000,
                )
                # Flush two animation frames so any scheduled HTP auto-open would have fired.
                page.evaluate(
                    "() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
                )

                if suppresses_htp:
                    htp_state = page.evaluate(
                        """() => {
                            const modal = document.getElementById('how-to-play-modal');
                            return {
                                exists: Boolean(modal),
                                hidden: Boolean(modal && modal.classList.contains('hidden')),
                                htpInit: Boolean(modal && modal.dataset && modal.dataset.htp),
                            };
                        }"""
                    )
                    self.assertTrue(htp_state["exists"], f"[{label}] #how-to-play-modal missing")
                    self.assertTrue(
                        htp_state["hidden"],
                        f"[{label}] #how-to-play-modal must stay hidden when {label} is present",
                    )
                    self.assertFalse(
                        htp_state["htpInit"],
                        f"[{label}] autoInitHowToPlay must skip onboarding init when {label} is present",
                    )
                guard.assert_no_errors(f"challenge boot signal {label}")

    def test_http_503_error_banner_recovery_actions_en_and_es(self):
        """Under HTTP 503 on EN/ES query-param and static canonical pages, retry, hub, and daily recovery actions all work cleanly."""
        recovery_routes: tuple[tuple[str, str, str, str, str, bool], ...] = (
            (
                "en_query_param",
                f"/games/played_with.html?league={LEAGUE_SLUG}",
                f"/games/league-packs/{LEAGUE_SLUG}/played_with/index.json",
                f"/leagues/{LEAGUE_SLUG}/",
                "/games/played_with.html",
                False,
            ),
            (
                "es_query_param",
                f"/es/games/played_with.html?league={LEAGUE_SLUG}",
                f"/games/league-packs/{LEAGUE_SLUG}/played_with/index.json",
                f"/es/ligas/{LEAGUE_SLUG}/",
                "/es/games/played_with.html",
                False,
            ),
            (
                "en_static_canonical",
                f"/leagues/{LEAGUE_SLUG}/top-transfers/",
                f"/games/league-packs/{LEAGUE_SLUG}/top_transfers/index.json",
                f"/leagues/{LEAGUE_SLUG}/",
                "/games/top_transfers.html",
                True,
            ),
            (
                "es_static_canonical",
                f"/es/ligas/{LEAGUE_SLUG}/top-fichajes/",
                f"/games/league-packs/{LEAGUE_SLUG}/top_transfers/index.json",
                f"/es/ligas/{LEAGUE_SLUG}/",
                "/es/games/top_transfers.html",
                True,
            ),
        )

        def _open_with_503(route: str, pack_index_path: str):
            page, guard = self.open_isolated_page(
                viewport={"width": 1280, "height": 800},
                allowed_http_errors=[(503, pack_index_path)],
                allowed_console_errors=[re.compile(r"status of 503\b")],
            )
            page.route(
                f"**{pack_index_path}*",
                lambda r: r.fulfill(status=503, content_type="application/json", body="{}"),
            )
            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-error-banner", state="visible", timeout=10000)
            self.assertEqual(
                page.locator("#fa-league-mode-bar").count(),
                0,
                f"Expected no #fa-league-mode-bar while 503 error banner is shown on {route}",
            )
            return page, guard

        for (
            label,
            route,
            pack_index_path,
            expected_hub,
            expected_daily,
            is_static,
        ) in recovery_routes:
            # 1. Retry button clears banner, re-fetches pack, mounts bar, and activates League Mode
            with self.subTest(case=label, action="retry"):
                page, guard = _open_with_503(route, pack_index_path)
                page.unroute(f"**{pack_index_path}*")
                with page.expect_response(
                    lambda resp, path=pack_index_path: path in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    page.locator("#fa-lm-retry-btn").click()
                page.wait_for_selector("#fa-league-error-banner", state="detached", timeout=10000)
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                    timeout=10000,
                )
                active_league = page.evaluate("() => window.FootyLeagueMode.active.slug")
                self.assertEqual(
                    active_league,
                    LEAGUE_SLUG,
                    f"[{label}/retry] Expected active league {LEAGUE_SLUG}, got {active_league!r}",
                )
                guard.assert_no_errors(f"503 recovery {label} retry")

            # 2. Hub link navigates to localized league hub
            with self.subTest(case=label, action="hub"):
                page, guard = _open_with_503(route, pack_index_path)
                page.locator("#fa-lm-error-hub").click()
                page.wait_for_url(f"**{expected_hub}", timeout=10000)
                self.assertEqual(
                    urlparse(page.url).path,
                    expected_hub,
                    f"[{label}/hub] Expected navigation to {expected_hub}, got {page.url}",
                )
                guard.assert_no_errors(f"503 recovery {label} hub")

            # 3. Daily button falls back in place on query-param routes or redirects static canonical pages
            with self.subTest(case=label, action="daily"):
                page, guard = _open_with_503(route, pack_index_path)
                page.locator("#fa-lm-error-daily").click()
                if is_static:
                    page.wait_for_url(f"**{expected_daily}", timeout=10000)
                    parsed_url = urlparse(page.url)
                    self.assertEqual(
                        parsed_url.path,
                        expected_daily,
                        f"[{label}/daily] Expected static redirect to {expected_daily}, got {page.url}",
                    )
                    self.assertEqual(
                        parsed_url.query,
                        "",
                        f"[{label}/daily] Expected clean daily query string, got {parsed_url.query!r}",
                    )
                    page.wait_for_function(
                        "() => Boolean(window.FootyUI && document.getElementById('guess-input'))",
                        timeout=10000,
                    )
                else:
                    page.wait_for_selector(
                        "#fa-league-error-banner", state="detached", timeout=10000
                    )
                    page.wait_for_function(
                        "() => !window.location.search.includes('league=') && Boolean(document.getElementById('guess-input'))",
                        timeout=10000,
                    )
                    parsed_url = urlparse(page.url)
                    self.assertEqual(
                        parsed_url.path,
                        expected_daily,
                        f"[{label}/daily] Expected in-place daily path {expected_daily}, got {page.url}",
                    )
                    self.assertNotIn(
                        "league=",
                        parsed_url.query,
                        f"[{label}/daily] Expected ?league= stripped from URL, got {page.url}",
                    )
                    self.assertIsNone(
                        page.evaluate(
                            "() => (window.FootyLeagueMode ? window.FootyLeagueMode.active : null)"
                        ),
                        f"[{label}/daily] window.FootyLeagueMode.active must be null after daily fallback",
                    )
                self.assertEqual(
                    page.locator("#fa-league-mode-bar").count(),
                    0,
                    f"[{label}/daily] #fa-league-mode-bar must not be present in daily mode",
                )
                guard.assert_no_errors(f"503 recovery {label} daily")

    def test_league_hub_lazy_css_injection_and_computed_styles(self):
        """League hubs load static footy-league-hub.min.css and apply expected computed styles to #fa-league-hub-progress."""
        for locale, hub_route in (
            ("en", "/leagues/premier-league/"),
            ("es", "/es/ligas/premier-league/"),
        ):
            with self.subTest(locale=locale, route=hub_route):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 860})
                page.goto(self.url_for(hub_route), wait_until="networkidle")
                progress = page.locator("#fa-league-hub-progress")
                progress.wait_for(state="visible", timeout=5000)

                metrics = page.evaluate(
                    """() => {
                        const strip = document.getElementById('fa-league-hub-progress');
                        const cs = getComputedStyle(strip);
                        const hasStaticSheet = Boolean(
                            document.querySelector('link[rel="stylesheet"][href*="footy-league-hub.min.css"]')
                        );
                        return {
                            hasStaticSheet,
                            display: cs.display,
                            borderRadius: cs.borderRadius,
                            borderTopWidth: cs.borderTopWidth,
                            backgroundColor: cs.backgroundColor,
                        };
                    }"""
                )
                self.assertTrue(
                    metrics["hasStaticSheet"],
                    f"{hub_route}: missing static footy-league-hub.min.css link",
                )
                self.assertEqual(metrics["display"], "flex", f"{hub_route}: {metrics}")
                self.assertEqual(metrics["borderRadius"], "14px", f"{hub_route}: {metrics}")
                self.assertEqual(metrics["borderTopWidth"], "1px", f"{hub_route}: {metrics}")
                self.assertNotIn(
                    metrics["backgroundColor"],
                    ("", "transparent", "rgba(0, 0, 0, 0)"),
                    f"{hub_route}: #fa-league-hub-progress backgroundColor must be non-transparent",
                )
                guard.assert_no_errors(f"league hub static CSS ({locale})")

    def test_spanish_mundial_normalization_replay_badge_and_club_connect_exclusion(self):
        """?league=mundial normalizes to world-cup, renders accented REPETICIÓN replay badge, and excludes club_connect."""
        supported_wc_modes = tuple(m for m in ALL_12_MODES if m != "club_connect")
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})

        # 1. All 11 supported Spanish Mundial routes normalize to world-cup and point to /es/ligas/mundial/
        for mode in supported_wc_modes:
            route = f"/es/games/{mode}.html?league=mundial"
            guard.clear()
            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )
            snapshot = page.evaluate(
                """() => {
                    const active = window.FootyLeagueMode && window.FootyLeagueMode.active;
                    const bar = document.getElementById('fa-league-mode-bar');
                    const hub = document.getElementById('fa-lm-hub');
                    return {
                        slug: active ? active.slug : null,
                        gameId: active ? active.gameId : null,
                        total: active ? active.total : 0,
                        barLeague: bar ? bar.getAttribute('data-league') : null,
                        hubHref: hub ? hub.getAttribute('href') : null,
                        errorBannerCount: document.querySelectorAll('#fa-league-error-banner').length,
                    };
                }"""
            )
            with self.subTest(phase="mundial_normalize", mode=mode):
                guard.assert_no_errors(route)
                self.assertEqual(snapshot["slug"], "world-cup")
                self.assertEqual(snapshot["gameId"], mode)
                self.assertGreaterEqual(snapshot["total"], 1)
                self.assertEqual(snapshot["barLeague"], "world-cup")
                self.assertEqual(snapshot["hubHref"], "/es/ligas/mundial/")
                self.assertEqual(snapshot["errorBannerCount"], 0)

        # 2. Replay routes render accented REPETICIÓN in ES (?league=mundial&p=1&replay=1) and REPLAY in EN
        replay_cases = (
            ("es", "/es/games/played_with.html?league=mundial&p=1&replay=1", "REPETICIÓN"),
            ("es", "/es/games/more_or_less.html?league=mundial&p=1&replay=1", "REPETICIÓN"),
            ("en", "/games/played_with.html?league=world-cup&p=1&replay=1", "REPLAY"),
        )
        for locale, route, expected_badge in replay_cases:
            with self.subTest(phase="replay_badge", locale=locale, route=route):
                guard.clear()
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                page.wait_for_function(
                    "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.isReplay)",
                    timeout=10000,
                )
                badge = page.locator("#fa-lm-replay-badge")
                badge.wait_for(state="visible", timeout=5000)
                self.assertEqual(badge.inner_text().strip(), expected_badge)
                self.assertEqual(
                    page.evaluate("() => window.FootyLeagueMode.active.slug"),
                    "world-cup",
                )
                guard.assert_no_errors(route)

        # 3. Excluded club_connect?league=mundial falls back cleanly to daily mode without league bar
        for locale, route in (
            ("es", "/es/games/club_connect.html?league=mundial"),
            ("en", "/games/club_connect.html?league=mundial"),
        ):
            with self.subTest(phase="club_connect_excluded", locale=locale, route=route):
                guard.clear()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                page.wait_for_selector("#cards-grid > *", timeout=10000)
                _dismiss_htp_if_visible(page)

                self.assertIsNone(
                    page.evaluate(
                        "() => (window.FootyLeagueMode ? window.FootyLeagueMode.active : null)"
                    ),
                    f"{route}: club_connect must not activate World Cup league mode",
                )
                self.assertEqual(
                    page.locator("#fa-league-mode-bar").count(),
                    0,
                    f"{route}: #fa-league-mode-bar must not render for excluded club_connect",
                )
                self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)
                self.assertIn("#", page.locator("#puzzle-badge").inner_text())
                self.assertGreaterEqual(page.locator("#cards-grid > *").count(), 5)
                guard.assert_no_errors(route)

    def test_pass_and_play_preserved_across_bar_and_result_modal_navigation(self):
        """mode=pass-and-play persists across League Mode bar Next/Prev and result modal Next Puzzle CTA."""
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        route = "/games/played_with.html?league=premier-league&mode=pass-and-play"
        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_selector("#fa-pnp-setup-modal", state="visible", timeout=10000)
        page.wait_for_function(
            "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
            timeout=10000,
        )

        # Verify #fa-lm-next and getPackProgress().nextHref both include mode=pass-and-play
        p1_links = page.evaluate(
            """() => ({
                nextHref: document.getElementById('fa-lm-next')?.getAttribute('href') || '',
                packNextHref: window.FootyLeagueMode?.getPackProgress?.()?.nextHref || '',
            })"""
        )
        self.assertIn("mode=pass-and-play", p1_links["nextHref"])
        self.assertIn("p=2", p1_links["nextHref"])
        self.assertEqual(p1_links["nextHref"].count("mode=pass-and-play"), 1)
        self.assertIn("mode=pass-and-play", p1_links["packNextHref"])
        self.assertEqual(p1_links["packNextHref"].count("mode=pass-and-play"), 1)

        # 1. Navigate to puzzle 2 via the League Mode bar (#fa-lm-next)
        page.locator("#fa-pnp-cancel-btn").click()
        page.wait_for_selector("#fa-pnp-setup-modal", state="detached", timeout=5000)
        page.locator("#fa-lm-next").click()
        page.wait_for_url(
            "**/games/played_with.html?league=premier-league&p=2&mode=pass-and-play*", timeout=10000
        )
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_selector("#fa-pnp-setup-modal", state="visible", timeout=10000)
        p2_bar = page.evaluate(
            """() => ({
                prevHref: document.getElementById('fa-lm-prev')?.getAttribute('href') || '',
                nextHref: document.getElementById('fa-lm-next')?.getAttribute('href') || '',
                counter: document.getElementById('fa-lm-counter')?.textContent?.trim() || '',
            })"""
        )
        self.assertTrue(p2_bar["counter"].startswith("2 / "), f"Unexpected counter: {p2_bar}")
        self.assertIn("mode=pass-and-play", p2_bar["prevHref"])
        self.assertIn("mode=pass-and-play", p2_bar["nextHref"])

        # 2. Return to puzzle 1, solve it, and advance to puzzle 2 via the result modal CTA
        page.locator("#fa-pnp-cancel-btn").click()
        page.wait_for_selector("#fa-pnp-setup-modal", state="detached", timeout=5000)
        page.locator("#fa-lm-prev").click()
        page.wait_for_url(
            "**/games/played_with.html?league=premier-league&p=1&mode=pass-and-play*", timeout=10000
        )
        page.wait_for_selector("#fa-pnp-setup-modal", state="visible", timeout=10000)
        page.locator("#fa-pnp-cancel-btn").click()
        page.wait_for_selector("#fa-pnp-setup-modal", state="detached", timeout=5000)

        puzzle1 = _load_league_puzzle("premier-league", "played_with", index=0)
        _solve_league_puzzle(page, "played_with", puzzle1)
        page.wait_for_selector("#result-modal", state="visible", timeout=10000)
        next_cta = page.locator("#fa-modal-next-league-cta")
        next_cta.wait_for(state="visible", timeout=5000)
        modal_href = next_cta.get_attribute("href") or ""
        self.assertIn("mode=pass-and-play", modal_href)
        self.assertIn("p=2", modal_href)
        self.assertEqual(modal_href.count("mode=pass-and-play"), 1)

        next_cta.click()
        page.wait_for_url(
            "**/games/played_with.html?league=premier-league&p=2&mode=pass-and-play*", timeout=10000
        )
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_selector("#fa-pnp-setup-modal", state="visible", timeout=10000)
        guard.assert_no_errors("pass-and-play league navigation")


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    unittest.main()
