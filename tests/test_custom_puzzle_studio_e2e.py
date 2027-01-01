"""Playwright E2E coverage for Custom Puzzle Studio authoring and #cp= playback.

Verifies:
- /play/create/ and /es/jugar/crear/ boot cleanly with zero page/console/HTTP errors,
  render #cps-preview-board, and never trigger a lazy challenge chunk fetch on boot
  or when typing in #cps-creator-name.
- Clicking #cps-example-btn populates the preview and enables #cps-copy-btn,
  #cps-wa-btn, and #cps-test-play-btn with a valid #cp= link.
- Creator name persists across reload via fa_challenge_name and sanitizes HTML/control
  characters before rendering.
- Studio-generated #cp= links boot cleanly on /games/club_connect.html,
  /games/played_with.html, and /games/transfer_destination.html with
  #fa-custom-puzzle-banner rendered.
- Malformed and cross-mode #cp= payloads render the recovery card in
  games/footy-permalink.js (#fa-permalink-recovery[data-recovery-reason="invalid_custom"]).
"""

from __future__ import annotations

import unittest

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

STUDIO_ROUTES = ("play/create/", "es/jugar/crear/")
STUDIO_MODES = ("club_connect", "played_with", "transfer_destination")


class TestCustomPuzzleStudioE2E(PlaywrightE2ETestCase):
    def _open_studio(self, rel_path: str, *, seed_name: str | None = None):
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        challenge_requests: list[str] = []
        page.on(
            "request",
            lambda req: challenge_requests.append(req.url) if "challenge" in req.url else None,
        )
        page.goto(self.url_for(rel_path), wait_until="domcontentloaded")
        page.evaluate(
            """(seedName) => {
                localStorage.clear();
                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                    essential: true, analytics: false, timestamp: Date.now()
                }));
                if (typeof seedName === 'string') {
                    localStorage.setItem('fa_challenge_name', seedName);
                }
            }""",
            seed_name,
        )
        challenge_requests.clear()
        page.reload(wait_until="networkidle")
        page.wait_for_selector("#cps-studio-tabpanel", state="visible", timeout=10000)
        return page, guard, challenge_requests

    def test_studio_boot_example_and_sync_creator_name_en_and_es(self) -> None:
        for route in STUDIO_ROUTES:
            with self.subTest(route=route):
                page, guard, challenge_requests = self._open_studio(route)

                # Preview board renders on boot; share actions start disabled
                preview = page.locator("#cps-preview-board")
                self.assertTrue(preview.is_visible())
                self.assertGreater(len(preview.inner_text().strip()), 0)
                self.assertTrue(page.locator("#cps-copy-btn").is_disabled())
                self.assertTrue(page.locator("#cps-wa-btn").is_disabled())
                self.assertEqual(
                    page.locator("#cps-test-play-btn").get_attribute("aria-disabled"),
                    "true",
                )
                self.assertIsNone(page.locator("#cps-test-play-btn").get_attribute("href"))

                # Typing creator name updates preview synchronously without fetching challenge chunk
                page.locator("#cps-creator-name").fill("Alex")
                page.wait_for_timeout(100)
                self.assertIn("Alex", preview.inner_text())
                self.assertEqual(
                    challenge_requests,
                    [],
                    f"Unexpected lazy challenge chunk request(s) on {route}: {challenge_requests}",
                )

                # Load Example populates preview and enables copy, WhatsApp, and Test Play controls
                page.locator("#cps-example-btn").click()
                page.wait_for_timeout(100)
                self.assertIn("Thierry Henry", preview.inner_text())
                self.assertFalse(page.locator("#cps-copy-btn").is_disabled())
                self.assertFalse(page.locator("#cps-wa-btn").is_disabled())
                self.assertEqual(
                    page.locator("#cps-test-play-btn").get_attribute("aria-disabled"),
                    "false",
                )
                href = page.locator("#cps-test-play-btn").get_attribute("href") or ""
                self.assertIn("#cp=", href)

                guard.assert_no_errors(route)

    def test_creator_name_persistence_and_sanitization_across_reload(self) -> None:
        for route in STUDIO_ROUTES:
            with self.subTest(route=route):
                page, guard, _ = self._open_studio(route)

                page.locator("#cps-creator-name").fill("Mikel")
                page.wait_for_timeout(80)
                stored = page.evaluate("() => localStorage.getItem('fa_challenge_name')")
                self.assertEqual(stored, "Mikel")

                page.reload(wait_until="networkidle")
                page.wait_for_selector("#cps-creator-name", state="visible", timeout=10000)
                self.assertEqual(page.locator("#cps-creator-name").input_value(), "Mikel")
                self.assertIn("Mikel", page.locator("#cps-preview-board").inner_text())

                # Stored HTML tags / control characters must be stripped and clamped to 16 chars
                page.evaluate(
                    """() => {
                        localStorage.setItem(
                            'fa_challenge_name',
                            '<script>alert(1)</script><b>Sam\\x00</b>  ExtraLongName12345'
                        );
                    }"""
                )
                page.reload(wait_until="networkidle")
                page.wait_for_selector("#cps-creator-name", state="visible", timeout=10000)
                sanitized_val = page.locator("#cps-creator-name").input_value()
                self.assertEqual(sanitized_val, "Sam ExtraLongNam")
                self.assertNotIn("<", sanitized_val)
                self.assertNotIn("script", sanitized_val.lower())
                self.assertIn("Sam ExtraLongNam", page.locator("#cps-preview-board").inner_text())

                guard.assert_no_errors(f"{route}:reload-sanitize")

    def test_generated_cp_links_playback_across_all_modes(self) -> None:
        studio_page, studio_guard, _ = self._open_studio("play/create/")
        studio_page.locator("#cps-creator-name").fill("CoachSam")
        studio_page.wait_for_timeout(80)

        generated_urls: dict[str, str] = {}
        for mode in STUDIO_MODES:
            studio_page.locator(f"#cps-tab-{mode}").click()
            studio_page.wait_for_timeout(80)
            studio_page.locator("#cps-example-btn").click()
            studio_page.wait_for_timeout(100)
            href = studio_page.locator("#cps-test-play-btn").get_attribute("href") or ""
            self.assertIn(f"/games/{mode}.html#cp=", href)
            generated_urls[mode] = href

        studio_guard.assert_no_errors("studio-generate-all-modes")

        for mode, share_url in generated_urls.items():
            with self.subTest(mode=mode):
                game_page, game_guard = self.open_isolated_page(
                    viewport={"width": 1280, "height": 800}
                )
                game_page.goto(self.url_for("index.html"), wait_until="domcontentloaded")
                game_page.evaluate(
                    """() => {
                        localStorage.clear();
                        localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                            essential: true, analytics: false, timestamp: Date.now()
                        }));
                    }"""
                )
                game_page.goto(share_url, wait_until="networkidle")
                banner = game_page.locator("#fa-custom-puzzle-banner")
                banner.wait_for(state="visible", timeout=10000)

                creator_text = game_page.locator("#fa-custom-puzzle-creator").inner_text()
                self.assertIn("CoachSam", creator_text)
                note_locator = game_page.locator("#fa-custom-puzzle-note")
                self.assertTrue(note_locator.is_visible())
                self.assertGreater(len(note_locator.inner_text().strip()), 0)

                meta = game_page.evaluate("() => window.__FA_CUSTOM_PUZZLE__")
                self.assertIsInstance(meta, dict)
                self.assertTrue(meta.get("active"))
                self.assertEqual(meta.get("gameId"), mode)

                game_guard.assert_no_errors(f"playback:{mode}")

    def test_malformed_and_mismatched_cp_payloads_trigger_recovery_ui(self) -> None:
        # 1. Corrupted base64 #cp= payload
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.goto(self.url_for("index.html"), wait_until="domcontentloaded")
        page.evaluate(
            """() => {
                localStorage.clear();
                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                    essential: true, analytics: false, timestamp: Date.now()
                }));
            }"""
        )
        page.goto(
            self.url_for("games/club_connect.html#cp=!!!not-valid-base64!!!"),
            wait_until="networkidle",
        )
        recovery = page.locator("#fa-permalink-recovery")
        recovery.wait_for(state="visible", timeout=10000)
        self.assertEqual(recovery.get_attribute("data-recovery-reason"), "invalid_custom")
        self.assertTrue(page.locator("#fa-permalink-today").is_visible())
        self.assertTrue(page.locator("#fa-permalink-create").is_visible())
        guard.assert_no_errors("malformed-cp-recovery")

        # 2. Valid club_connect #cp= payload opened on played_with.html triggers recovery
        studio_page, studio_guard, _ = self._open_studio("play/create/")
        studio_page.locator("#cps-example-btn").click()
        studio_page.wait_for_timeout(100)
        cc_href = studio_page.locator("#cps-test-play-btn").get_attribute("href") or ""
        cp_hash = cc_href.split("#cp=", 1)[1]
        studio_guard.assert_no_errors("studio-for-mismatch")

        mismatch_page, mismatch_guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800}
        )
        mismatch_page.goto(self.url_for("index.html"), wait_until="domcontentloaded")
        mismatch_page.evaluate(
            """() => {
                localStorage.clear();
                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                    essential: true, analytics: false, timestamp: Date.now()
                }));
            }"""
        )
        mismatch_page.goto(
            self.url_for(f"games/played_with.html#cp={cp_hash}"),
            wait_until="networkidle",
        )
        mismatch_recovery = mismatch_page.locator("#fa-permalink-recovery")
        mismatch_recovery.wait_for(state="visible", timeout=10000)
        self.assertEqual(
            mismatch_recovery.get_attribute("data-recovery-reason"),
            "invalid_custom",
        )
        mismatch_guard.assert_no_errors("mismatched-cp-recovery")


if __name__ == "__main__":
    unittest.main()
