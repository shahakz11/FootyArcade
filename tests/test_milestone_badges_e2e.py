"""Dedicated Playwright E2E test suite for Milestone Badges, Trophy Shelf, and PNG Exports."""

from __future__ import annotations

import json
import struct
import unittest
import zlib
from typing import Any

from playwright.sync_api import Page, expect

from tests._playwright_e2e_helpers import (
    PNG_SIGNATURE,
    REPO_ROOT,
    PlaywrightE2ETestCase,
    assert_valid_png_bytes,
    load_puzzle_archive_payload,
    trigger_and_verify_scorecard_png_download,
)


def _decode_png_corner_rgb(
    data: bytes, sample_x: int = 12, sample_y: int = 12
) -> tuple[int, int, int]:
    """Decode a single RGB pixel from an 8-bit PNG using only the Python standard library."""
    assert_valid_png_bytes(data, expected_width=1080, expected_height=1080, context="png_pixel")
    pos = len(PNG_SIGNATURE)
    width = height = bit_depth = color_type = 0
    idat_chunks: list[bytes] = []

    while pos + 8 <= len(data):
        chunk_len, chunk_type = struct.unpack(">I4s", data[pos : pos + 8])
        chunk_data = data[pos + 8 : pos + 8 + chunk_len]
        pos += 12 + chunk_len
        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, _interlace = struct.unpack(
                ">IIBBBBB", chunk_data
            )
        elif chunk_type == b"IDAT":
            idat_chunks.append(chunk_data)
        elif chunk_type == b"IEND":
            break

    if bit_depth != 8 or color_type not in (2, 6):
        raise AssertionError(
            f"Unsupported PNG format bit_depth={bit_depth} color_type={color_type}"
        )
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_chunks))

    def _paeth(a: int, b: int, c: int) -> int:
        p = a + b - c
        pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        return b if pb <= pc else c

    prev_row = bytearray(stride)
    offset = 0
    target_row: bytearray | None = None
    for y in range(sample_y + 1):
        filt = raw[offset]
        offset += 1
        row = bytearray(raw[offset : offset + stride])
        offset += stride
        if filt == 1:
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif filt == 2:
            for i in range(stride):
                row[i] = (row[i] + prev_row[i]) & 0xFF
        elif filt == 3:
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((left + prev_row[i]) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                up = prev_row[i]
                up_left = prev_row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + _paeth(left, up, up_left)) & 0xFF
        elif filt != 0:
            raise AssertionError(f"Unsupported PNG filter type: {filt}")
        prev_row = row
        if y == sample_y:
            target_row = row

    assert target_row is not None
    idx = sample_x * bpp
    return (target_row[idx], target_row[idx + 1], target_row[idx + 2])


def _seed_records_payload(
    *,
    theme: str | None = None,
    include_milestones: dict[str, Any] | None = None,
    include_9_wins: bool = True,
) -> dict[str, str]:
    payload: dict[str, str] = {
        "footy_consent_v1": json.dumps({"analytics": False, "ads": False, "ts": 1700000000000}),
        "footy_v2_played_with_htp_seen": "1",
    }
    if theme:
        payload["footy_v2_display_prefs"] = json.dumps({"theme": theme, "contrast": "default"})
    if include_9_wins:
        payload["footy_v2_top_transfers"] = json.dumps(
            {
                "played": 4,
                "won": 4,
                "streak": 4,
                "bestStreak": 4,
                "lastPlayedDate": "2026-04-09",
                "lastPuzzleNum": 4,
                "history": {
                    "1": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": "2026-04-06",
                    },
                    "2": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": "2026-04-07",
                    },
                    "3": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": "2026-04-08",
                    },
                    "4": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": "2026-04-09",
                    },
                },
            }
        )
        payload["footy_v2_top_scorers"] = json.dumps(
            {
                "played": 5,
                "won": 5,
                "streak": 5,
                "bestStreak": 5,
                "lastPlayedDate": "2026-04-09",
                "lastPuzzleNum": 5,
                "history": {
                    "1": {
                        "won": True,
                        "outcome": "win",
                        "score": 3,
                        "maxScore": 5,
                        "date": "2026-04-05",
                    },
                    "2": {
                        "won": True,
                        "outcome": "win",
                        "score": 3,
                        "maxScore": 5,
                        "date": "2026-04-06",
                    },
                    "3": {
                        "won": True,
                        "outcome": "win",
                        "score": 3,
                        "maxScore": 5,
                        "date": "2026-04-07",
                    },
                    "4": {
                        "won": True,
                        "outcome": "win",
                        "score": 3,
                        "maxScore": 5,
                        "date": "2026-04-08",
                    },
                    "5": {
                        "won": True,
                        "outcome": "win",
                        "score": 3,
                        "maxScore": 5,
                        "date": "2026-04-09",
                    },
                },
            }
        )
    if include_milestones is not None:
        payload["footy_v2_milestones"] = json.dumps(include_milestones)
    return payload


def _apply_local_storage(page: Page, base_url: str, items: dict[str, str]) -> None:
    """Seed localStorage once on the target origin without using a repeating init script."""
    page.goto(f"{base_url}/404.html", wait_until="domcontentloaded")
    page.evaluate(
        """(entries) => {
            localStorage.clear();
            for (const [k, v] of Object.entries(entries)) {
                localStorage.setItem(k, v);
            }
        }""",
        items,
    )


def _wait_for_modal_card_settled(
    page: Page, selector: str = ".fa-stats-card--lobby", modal_id: str = "stats-modal"
) -> None:
    """Wait for a modal and its card CSS entrance animations to finish."""
    # Flush two animation frames so any newly injected modal stylesheet/animation starts before polling.
    page.evaluate(
        "() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    )
    page.wait_for_function(
        """({ sel, mid }) => {
            const m = document.getElementById(mid);
            const c = document.querySelector(sel);
            if (!m || !c) return false;
            const modalAnims = typeof m.getAnimations === 'function' ? m.getAnimations({ subtree: true }) : [];
            const cardAnims = typeof c.getAnimations === 'function' ? c.getAnimations() : [];
            const active = [...modalAnims, ...cardAnims].some(
                (a) => a.playState === 'running' || a.playState === 'pending'
            );
            if (active) return false;
            const settled = (el) => {
                const tf = getComputedStyle(el).transform;
                return tf === 'none' || tf === 'matrix(1, 0, 0, 1, 0, 0)';
            };
            return settled(m) && settled(c);
        }""",
        arg={"sel": selector, "mid": modal_id},
        timeout=5000,
    )


def _dismiss_htp_if_visible(page: Page) -> None:
    htp = page.locator("#how-to-play-modal")
    if htp.count() > 0 and htp.is_visible():
        close_btn = page.locator("#close-how-to-play-btn2, #close-how-to-play-btn").first
        if close_btn.count() > 0 and close_btn.is_visible():
            close_btn.click()
            expect(htp).to_be_hidden(timeout=5000)


def _win_played_with_clue_one(page: Page, *, mystery_override: str | None = None) -> None:
    page.wait_for_selector("#guess-input", timeout=10000)
    _dismiss_htp_if_visible(page)
    if mystery_override is not None:
        mystery = mystery_override
    else:
        page.wait_for_function(
            "() => typeof DAILY_PLAYEDWITH_GAME !== 'undefined' && Boolean(DAILY_PLAYEDWITH_GAME && DAILY_PLAYEDWITH_GAME.mystery_player)",
            timeout=10000,
        )
        mystery = page.evaluate("DAILY_PLAYEDWITH_GAME.mystery_player")
    assert isinstance(mystery, str) and mystery.strip()

    guess_input = page.locator("#guess-input")
    guess_input.fill(mystery)
    dropdown = page.locator("#autocomplete-list .fa-dropdown-row")
    expect(dropdown.first).to_be_visible(timeout=5000)

    mystery_lower = mystery.strip().lower()
    clicked = False
    for idx in range(dropdown.count()):
        if mystery_lower in dropdown.nth(idx).inner_text().strip().lower():
            dropdown.nth(idx).click()
            clicked = True
            break
    if not clicked:
        dropdown.first.click()

    page.locator("#submit-btn").click()
    expect(page.locator("#result-modal")).to_be_visible(timeout=10000)


class TestMilestoneBadgesE2E(PlaywrightE2ETestCase):
    """End-to-end coverage for pre-save milestone backfill, Trophy Shelf, PNG export, and exclusions."""

    def test_unbackfilled_first_unlock_en_and_es_with_restore_and_lobby_chip(self) -> None:
        scenarios = [
            ("en", "games/played_with.html", "/", "3 Badges"),
            ("es", "es/games/played_with.html", "/es/", "3 Logros"),
        ]
        for lang, game_route, lobby_route, expected_chip_text in scenarios:
            with self.subTest(lang=lang):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 900})
                guard.allow_http_error(404, "/404.html")
                _apply_local_storage(
                    page, self.base_url, _seed_records_payload(include_9_wins=True)
                )

                page.goto(self.url_for(game_route), wait_until="domcontentloaded")
                _win_played_with_clue_one(page)

                banner = page.locator("#fa-modal-milestone-banner")
                expect(banner).to_be_visible(timeout=5000)
                more_pill = banner.locator(".fa-milestone-more-pill")
                expect(more_pill).to_be_visible(timeout=3000)
                expect(more_pill).to_have_text("+1")

                share_btn = page.locator("#fa-modal-milestone-share-btn")
                expect(share_btn).to_be_visible(timeout=3000)

                ms_state = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('footy_v2_milestones') || 'null')"
                )
                self.assertIsNotNone(ms_state, f"[{lang}] footy_v2_milestones must be persisted")
                self.assertTrue(ms_state.get("backfilledAt"), f"[{lang}] backfilledAt must be set")
                unlocked = ms_state.get("unlocked", {})
                self.assertTrue(
                    unlocked.get("streak_3", {}).get("backfilled"),
                    f"[{lang}] historical streak_3 must be marked backfilled: true",
                )
                self.assertIn("wins_10", unlocked, f"[{lang}] wins_10 must be unlocked")
                self.assertNotIn(
                    "backfilled",
                    unlocked["wins_10"],
                    f"[{lang}] freshly earned wins_10 must not be marked backfilled",
                )
                self.assertIn("precision_5", unlocked, f"[{lang}] precision_5 must be unlocked")
                self.assertNotIn(
                    "backfilled",
                    unlocked["precision_5"],
                    f"[{lang}] freshly earned precision_5 must not be marked backfilled",
                )

                # Reloading the completed puzzle restores #result-modal without replaying the banner
                page.reload(wait_until="domcontentloaded")
                expect(page.locator("#result-modal")).to_be_visible(timeout=10000)
                self.assertEqual(
                    page.locator("#fa-modal-milestone-banner").count(),
                    0,
                    f"[{lang}] #fa-modal-milestone-banner must not replay on modal restore",
                )

                # Navigating to the lobby updates #fa-hub-badges-chip with the 3 unlocked badges
                page.goto(self.url_for(lobby_route), wait_until="domcontentloaded")
                chip = page.locator("#fa-hub-badges-chip")
                expect(chip).to_be_visible(timeout=10000)
                expect(chip.locator(".fa-badges-chip-count")).to_have_text(
                    expected_chip_text, timeout=5000
                )

                guard.assert_no_errors(context=f"unbackfilled-unlock-{lang}")

    def test_trophy_shelf_fresh_and_returning_mobile_ui_and_keyboard_tabs(self) -> None:
        routes = [
            ("en", "/", "0 Badges", "3 Badges"),
            ("es", "/es/", "0 Logros", "3 Logros"),
        ]
        for lang, lobby_route, fresh_chip_text, returning_chip_text in routes:
            with self.subTest(lang=lang, state="fresh"):
                page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
                guard.allow_http_error(404, "/404.html")
                _apply_local_storage(
                    page, self.base_url, _seed_records_payload(include_9_wins=False)
                )
                page.goto(self.url_for(lobby_route), wait_until="load")

                chip = page.locator("#fa-hub-badges-chip")
                expect(chip).to_be_visible(timeout=10000)
                expect(chip.locator(".fa-badges-chip-count")).to_have_text(fresh_chip_text)
                chip_box = chip.bounding_box()
                self.assertIsNotNone(chip_box)
                assert chip_box is not None
                self.assertGreaterEqual(
                    chip_box["height"], 44.0, f"[{lang}] #fa-hub-badges-chip must be >= 44px tall"
                )

                chip.click()
                modal = page.locator("#stats-modal")
                expect(modal).to_be_visible(timeout=5000)
                shelf = page.locator("#stats-trophy-shelf")
                expect(shelf).to_be_visible(timeout=5000)
                _wait_for_modal_card_settled(page, ".fa-stats-card--lobby")

                z_index = modal.evaluate("el => getComputedStyle(el).zIndex")
                self.assertEqual(z_index, "100", f"[{lang}] #stats-modal z-index must be 100")

                card = page.locator(".fa-stats-card--lobby")
                self.assertTrue(
                    card.evaluate("el => el.classList.contains('is-trophy-view')"),
                    f"[{lang}] lobby stats card must have .is-trophy-view when opened via badges chip",
                )
                metrics_hidden = page.evaluate(
                    """() => {
                        const metrics = Array.from(document.querySelectorAll('.fa-lobby-stats-strip--5 .fa-stats-metric'));
                        return metrics.length === 5 && metrics.every(m => getComputedStyle(m).display === 'none');
                    }"""
                )
                self.assertTrue(
                    metrics_hidden,
                    f"[{lang}] .is-trophy-view must collapse the 5-metric overview strip",
                )

                # Touch target heights >= 44px for tab controls and close button
                for sel in (
                    "#stats-tab-overview",
                    "#stats-tab-calendar",
                    "#stats-tab-trophies",
                    "#stats-close-btn",
                ):
                    box = page.locator(sel).bounding_box()
                    self.assertIsNotNone(box, f"[{lang}] missing bounding box for {sel}")
                    assert box is not None
                    self.assertGreaterEqual(
                        box["height"], 44.0, f"[{lang}] {sel} height must be >= 44px"
                    )

                # Fresh player sees locked progress bars
                progress_bars = shelf.locator('[role="progressbar"]')
                self.assertGreaterEqual(
                    progress_bars.count(),
                    5,
                    f"[{lang}] Fresh Trophy Shelf should render locked progress bars across categories",
                )

                # Keyboard ArrowLeft / ArrowRight 3-tab switching (Overview <-> Calendar <-> Trophy Shelf)
                trophies_tab = page.locator("#stats-tab-trophies")
                calendar_tab = page.locator("#stats-tab-calendar")
                overview_tab = page.locator("#stats-tab-overview")
                calendar_panel = page.locator("#stats-streak-calendar")
                trophies_tab.focus()
                page.keyboard.press("ArrowLeft")
                expect(calendar_tab).to_have_attribute("aria-selected", "true")
                expect(trophies_tab).to_have_attribute("aria-selected", "false")
                expect(calendar_panel).to_be_visible()
                expect(shelf).to_be_hidden()

                page.keyboard.press("ArrowLeft")
                expect(overview_tab).to_have_attribute("aria-selected", "true")
                expect(calendar_tab).to_have_attribute("aria-selected", "false")
                expect(page.locator("#stats-lobby-body")).to_be_visible()
                expect(calendar_panel).to_be_hidden()

                page.keyboard.press("ArrowRight")
                expect(calendar_tab).to_have_attribute("aria-selected", "true")
                expect(calendar_panel).to_be_visible()

                page.keyboard.press("ArrowRight")
                expect(trophies_tab).to_have_attribute("aria-selected", "true")
                expect(overview_tab).to_have_attribute("aria-selected", "false")
                expect(shelf).to_be_visible()
                expect(page.locator("#stats-lobby-body")).to_be_hidden()

                guard.assert_no_errors(context=f"trophy-shelf-fresh-{lang}")

            with self.subTest(lang=lang, state="returning"):
                page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
                guard.allow_http_error(404, "/404.html")
                seeded_ms = {
                    "version": 1,
                    "backfilledAt": "2026-04-09T12:00:00.000Z",
                    "unlocked": {
                        "streak_3": {"unlockedAt": "2026-04-09", "backfilled": True},
                        "wins_10": {"unlockedAt": "2026-04-10"},
                        "precision_5": {"unlockedAt": "2026-04-10"},
                    },
                    "cleanSweepDates": [],
                }
                _apply_local_storage(
                    page,
                    self.base_url,
                    _seed_records_payload(include_9_wins=True, include_milestones=seeded_ms),
                )
                page.goto(self.url_for(lobby_route), wait_until="load")

                chip = page.locator("#fa-hub-badges-chip")
                expect(chip.locator(".fa-badges-chip-count")).to_have_text(returning_chip_text)
                chip.click()
                shelf = page.locator("#stats-trophy-shelf")
                expect(shelf).to_be_visible(timeout=5000)
                _wait_for_modal_card_settled(page, ".fa-stats-card--lobby")

                unlocked_cards = shelf.locator(".fa-trophy-card.is-unlocked")
                self.assertEqual(unlocked_cards.count(), 3)
                share_btn = shelf.locator(".fa-trophy-share-btn").first
                expect(share_btn).to_be_visible()
                share_box = share_btn.bounding_box()
                self.assertIsNotNone(share_box)
                assert share_box is not None
                self.assertGreaterEqual(
                    share_box["height"],
                    44.0,
                    f"[{lang}] .fa-trophy-share-btn height must be >= 44px",
                )

                guard.assert_no_errors(context=f"trophy-shelf-returning-{lang}")

    def test_milestone_png_export_modal_and_trophy_shelf_dark_vs_light_en_and_es(self) -> None:
        # 1. Modal Share Badge export from #fa-modal-milestone-share-btn (EN Dark)
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 900})
        guard.allow_http_error(404, "/404.html")
        _apply_local_storage(
            page, self.base_url, _seed_records_payload(theme="dark", include_9_wins=True)
        )
        page.goto(self.url_for("games/played_with.html"), wait_until="domcontentloaded")
        _win_played_with_clue_one(page)
        expect(page.locator("#fa-modal-milestone-banner")).to_be_visible(timeout=5000)

        modal_png = trigger_and_verify_scorecard_png_download(
            page,
            "#fa-modal-milestone-share-btn",
            expected_width=1080,
            expected_height=1080,
            expect_chunk_load=True,
            context="modal-share-badge-en-dark",
        )
        self.assertGreater(len(modal_png), 5000, "Modal badge PNG must be non-empty")
        guard.assert_no_errors(context="modal-share-badge-en-dark")

        # 2. Trophy Shelf Share export across EN and ES in Dark and Light themes
        seeded_ms = {
            "version": 1,
            "backfilledAt": "2026-04-09T12:00:00.000Z",
            "unlocked": {
                "wins_10": {"unlockedAt": "2026-04-10"},
                "precision_5": {"unlockedAt": "2026-04-10"},
            },
            "cleanSweepDates": [],
        }
        corner_pixels: dict[tuple[str, str], tuple[int, int, int]] = {}
        for lang, lobby_route in (("en", "/"), ("es", "/es/")):
            for theme in ("dark", "light"):
                with self.subTest(lang=lang, theme=theme):
                    tp, tguard = self.open_isolated_page(viewport={"width": 1280, "height": 900})
                    tguard.allow_http_error(404, "/404.html")
                    _apply_local_storage(
                        tp,
                        self.base_url,
                        _seed_records_payload(
                            theme=theme, include_9_wins=True, include_milestones=seeded_ms
                        ),
                    )
                    tp.goto(self.url_for(lobby_route), wait_until="domcontentloaded")
                    tp.locator("#fa-hub-badges-chip").click()
                    expect(tp.locator("#stats-trophy-shelf")).to_be_visible(timeout=5000)

                    png_bytes = trigger_and_verify_scorecard_png_download(
                        tp,
                        "#stats-trophy-shelf .fa-trophy-share-btn >> nth=0",
                        expected_width=1080,
                        expected_height=1080,
                        expect_chunk_load=True,
                        context=f"trophy-share-{lang}-{theme}",
                    )
                    self.assertGreater(len(png_bytes), 5000)
                    corner_pixels[(lang, theme)] = _decode_png_corner_rgb(png_bytes)
                    tguard.assert_no_errors(context=f"trophy-share-{lang}-{theme}")

        for lang in ("en", "es"):
            dark_rgb = corner_pixels[(lang, "dark")]
            light_rgb = corner_pixels[(lang, "light")]
            self.assertNotEqual(
                dark_rgb,
                light_rgb,
                f"[{lang}] Dark ({dark_rgb}) and Light ({light_rgb}) badge PNG backgrounds must differ",
            )
            self.assertLess(
                sum(dark_rgb),
                sum(light_rgb),
                f"[{lang}] Dark background ({dark_rgb}) should be darker than Light ({light_rgb})",
            )

    def test_excluded_modes_back_in_time_and_league_pack_do_not_mutate_milestones(self) -> None:
        pack_chunk = json.loads(
            (REPO_ROOT / "games/league-packs/premier-league/played_with/c0.json").read_text(
                encoding="utf-8"
            )
        )
        pack_items = pack_chunk if isinstance(pack_chunk, list) else pack_chunk.get("puzzles", [])
        league_mystery = str(pack_items[0]["data"]["mystery_player"]).strip()

        excluded_routes: list[tuple[str, str, str | None]] = [
            ("back_in_time", "games/played_with_d1.html", None),
            ("league_pack", "games/played_with.html?league=premier-league", league_mystery),
        ]
        for mode_name, route, mystery_override in excluded_routes:
            with self.subTest(mode=mode_name):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 900})
                guard.allow_http_error(404, "/404.html")
                _apply_local_storage(
                    page, self.base_url, _seed_records_payload(include_9_wins=True)
                )

                page.goto(self.url_for(route), wait_until="domcontentloaded")
                if mode_name == "league_pack":
                    page.wait_for_function(
                        "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                        timeout=10000,
                    )
                elif mode_name == "back_in_time":
                    page.wait_for_function(
                        "() => window.IS_BACK_IN_TIME === true && window.DAY_OFFSET === 1 && Number(window.PUZZLE_NUMBER) > 0",
                        timeout=10000,
                    )
                    d1_pnum = int(page.evaluate("() => Number(window.PUZZLE_NUMBER)"))
                    d1_payload = load_puzzle_archive_payload("played_with", d1_pnum)
                    self.assertIsNotNone(
                        d1_payload,
                        f"Expected puzzle archive payload for played_with #{d1_pnum}",
                    )
                    mystery_override = str(d1_payload["data"]["mystery_player"]).strip()
                _win_played_with_clue_one(page, mystery_override=mystery_override)

                self.assertEqual(
                    page.locator("#fa-modal-milestone-banner").count(),
                    0,
                    f"[{mode_name}] Excluded mode must never show #fa-modal-milestone-banner",
                )
                ms_raw = page.evaluate("() => localStorage.getItem('footy_v2_milestones')")
                self.assertIsNone(
                    ms_raw,
                    f"[{mode_name}] Excluded mode must leave footy_v2_milestones untouched (got {ms_raw!r})",
                )
                guard.assert_no_errors(context=f"excluded-mode-{mode_name}")

    def test_live_wins_10_unlock_plays_milestone_sfx_once(self) -> None:
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 900})
        guard.allow_http_error(404, "/404.html")
        page.add_init_script(
            """(() => {
                window.__playedSfxCues = [];
                let _footySfx = undefined;
                const wrapSfx = (sfx) => {
                    if (sfx && typeof sfx.play === 'function' && !sfx.__playSpied) {
                        const origPlay = sfx.play.bind(sfx);
                        sfx.play = (cue) => {
                            window.__playedSfxCues.push(cue);
                            return origPlay(cue);
                        };
                        sfx.__playSpied = true;
                    }
                    return sfx;
                };
                Object.defineProperty(window, 'FootySfx', {
                    configurable: true,
                    get() {
                        return _footySfx;
                    },
                    set(val) {
                        _footySfx = wrapSfx(val);
                    },
                });
            })();"""
        )
        _apply_local_storage(page, self.base_url, _seed_records_payload(include_9_wins=True))

        page.goto(self.url_for("games/played_with.html"), wait_until="domcontentloaded")
        _win_played_with_clue_one(page)

        banner = page.locator("#fa-modal-milestone-banner")
        expect(banner).to_be_visible(timeout=5000)
        page.wait_for_function(
            "() => (window.__playedSfxCues || []).includes('milestone')",
            timeout=5000,
        )

        played_cues = page.evaluate("() => window.__playedSfxCues || []")
        self.assertEqual(
            played_cues.count("milestone"),
            1,
            f"Expected exactly one 'milestone' SFX cue on live wins_10 unlock, got {played_cues!r}",
        )
        self.assertNotIn(
            "win",
            played_cues,
            f"Must not double-fire 'win' cue alongside 'milestone', got {played_cues!r}",
        )
        self.assertNotIn(
            "streak",
            played_cues,
            f"Must not double-fire 'streak' cue alongside 'milestone', got {played_cues!r}",
        )
        guard.assert_no_errors(context="live-wins-10-milestone-sfx")


if __name__ == "__main__":
    unittest.main()
