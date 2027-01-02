"""
tests/test_custom_studio_accessibility.py

Automated Playwright regression suite verifying WCAG 2.2 keyboard and ARIA
accessibility for Custom Puzzle Studio on both English (/play/create/) and
Spanish (/es/jugar/crear/) routes:
  - SC 2.4.3 Focus Order / SC 2.1.1 Keyboard: renderStudio() restores focus
    across mode tab switches (click + ArrowRight/ArrowLeft), Load Example,
    Reset, Add Club (through the 7-club cap), and Remove Club (through the
    4-club minimum) without dropping document.activeElement to BODY.
  - SC 1.3.1 Info and Relationships / SC 4.1.2 Name, Role, Value: mode tabs
    declare aria-controls="cps-studio-tabpanel" and the studio grid declares
    id="cps-studio-tabpanel" role="tabpanel" aria-labelledby="cps-tab-<mode>".
  - SC 2.1.1 Keyboard: disabled #cps-test-play-btn omits href, sets
    tabindex="-1" and aria-disabled="true", and prevents default activation
    when invalid; restores href and removes tabindex when valid.
  - SC 2.4.7 Focus Visible / Failure F78: keyboard Tab focus on .cps-input
    renders a visible 2px solid :focus-visible outline.
"""

import functools
import os
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STUDIO_ROUTES = ("play/create/", "es/jugar/crear/")


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class TestCustomStudioAccessibility(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(_QuietHandler, directory=ROOT_DIR)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def _open_studio(self, rel_path):
        from tests._playwright_e2e_helpers import (
            install_external_route_blocker,
            open_guarded_page,
        )

        context = self.browser.new_context(
            viewport={"width": 1280, "height": 800},
            service_workers="block",
        )
        install_external_route_blocker(context)
        page, guard = open_guarded_page(context)
        page.goto(f"{self.base_url}/{rel_path}", wait_until="domcontentloaded")
        page.evaluate(
            """() => {
                localStorage.clear();
                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                    essential: true, analytics: false, timestamp: Date.now()
                }));
            }"""
        )
        page.reload(wait_until="networkidle")
        page.wait_for_selector("#cps-studio-tabpanel", state="visible", timeout=10000)
        return context, page, guard

    def _active_info(self, page):
        return page.evaluate(
            """() => {
                const a = document.activeElement;
                if (!a) return { tag: '', id: '' };
                return { tag: a.tagName || '', id: a.id || '' };
            }"""
        )

    def _assert_active_id(self, page, expected_id, msg):
        info = self._active_info(page)
        self.assertNotEqual(info["tag"], "BODY", f"Focus dropped to BODY ({msg}): {info}")
        self.assertEqual(info["id"], expected_id, f"Unexpected focus target ({msg}): {info}")

    def test_tablist_tabpanel_aria_and_keyboard_focus_en_and_es(self):
        for route in STUDIO_ROUTES:
            with self.subTest(route=route):
                ctx, page, guard = self._open_studio(route)
                try:
                    # Verify tablist and tabpanel ARIA semantics
                    tabs = page.locator('[role="tablist"] [role="tab"]')
                    self.assertEqual(tabs.count(), 3)
                    for i in range(3):
                        self.assertEqual(
                            tabs.nth(i).get_attribute("aria-controls"),
                            "cps-studio-tabpanel",
                        )

                    tabpanel = page.locator("#cps-studio-tabpanel")
                    self.assertEqual(tabpanel.get_attribute("role"), "tabpanel")
                    self.assertEqual(
                        tabpanel.get_attribute("aria-labelledby"),
                        "cps-tab-club_connect",
                    )

                    # ArrowRight from Club Connect -> Played With preserves focus
                    page.locator("#cps-tab-club_connect").focus()
                    page.keyboard.press("ArrowRight")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-tab-played_with", f"{route} ArrowRight #1")
                    self.assertEqual(
                        tabpanel.get_attribute("aria-labelledby"),
                        "cps-tab-played_with",
                    )

                    # ArrowRight from Played With -> Transfer Destination preserves focus
                    page.keyboard.press("ArrowRight")
                    page.wait_for_timeout(80)
                    self._assert_active_id(
                        page, "cps-tab-transfer_destination", f"{route} ArrowRight #2"
                    )
                    self.assertEqual(
                        tabpanel.get_attribute("aria-labelledby"),
                        "cps-tab-transfer_destination",
                    )

                    # ArrowLeft back to Played With preserves focus
                    page.keyboard.press("ArrowLeft")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-tab-played_with", f"{route} ArrowLeft")

                    # Click on Club Connect tab preserves focus on that tab
                    page.locator("#cps-tab-club_connect").click()
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-tab-club_connect", f"{route} tab click")

                    # Load Example via keyboard Enter preserves focus on #cps-example-btn
                    page.locator("#cps-example-btn").focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-example-btn", f"{route} example btn")

                    # Reset via keyboard Enter preserves focus on #cps-reset-btn
                    page.locator("#cps-reset-btn").focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-reset-btn", f"{route} reset btn")

                    # Transfer Destination: add clubs up to 7-club cap & remove back to 4-club min
                    page.locator("#cps-tab-transfer_destination").click()
                    page.wait_for_timeout(80)
                    for expected_idx in (4, 5, 6):
                        page.locator("#cps-add-club-btn").focus()
                        page.keyboard.press("Enter")
                        page.wait_for_timeout(80)
                        self._assert_active_id(
                            page,
                            f"cps-td-c-{expected_idx}",
                            f"{route} add club -> index {expected_idx}",
                        )
                    # At 7-club cap, #cps-add-club-btn is gone and focus stayed on last club input
                    self.assertEqual(page.locator("#cps-add-club-btn").count(), 0)

                    # Remove last club (idx 6 -> focuses idx 5)
                    page.locator('[data-remove-club="6"]').focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-td-c-5", f"{route} remove club idx 6")

                    # Remove idx 5 -> focuses idx 4
                    page.locator('[data-remove-club="5"]').focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-td-c-4", f"{route} remove club idx 5")

                    # Remove idx 2 when 5 clubs remain -> 4-club min (remove buttons disappear), focuses idx 2
                    page.locator('[data-remove-club="2"]').focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-td-c-2", f"{route} remove club idx 2 at min")
                    self.assertEqual(page.locator("[data-remove-club]").count(), 0)

                    guard.assert_no_errors(route)
                finally:
                    ctx.close()

    def test_disabled_test_play_link_and_input_focus_visible_en_and_es(self):
        for route in STUDIO_ROUTES:
            with self.subTest(route=route):
                ctx, page, guard = self._open_studio(route)
                try:
                    # 1. Disabled #cps-test-play-btn omits href and sets tabindex="-1"
                    test_btn_state = page.evaluate(
                        """() => {
                            const btn = document.getElementById('cps-test-play-btn');
                            return {
                                ariaDisabled: btn.getAttribute('aria-disabled'),
                                tabindex: btn.getAttribute('tabindex'),
                                hasHref: btn.hasAttribute('href'),
                            };
                        }"""
                    )
                    self.assertEqual(test_btn_state["ariaDisabled"], "true")
                    self.assertEqual(test_btn_state["tabindex"], "-1")
                    self.assertFalse(test_btn_state["hasHref"])

                    # Dispatching click on disabled link calls preventDefault() and opens no popup
                    popups = []
                    page.on("popup", lambda p: popups.append(p))
                    default_prevented = page.evaluate(
                        """() => {
                            const btn = document.getElementById('cps-test-play-btn');
                            const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
                            btn.dispatchEvent(ev);
                            return ev.defaultPrevented;
                        }"""
                    )
                    self.assertTrue(default_prevented)
                    self.assertEqual(len(popups), 0)

                    # Loading example makes #cps-test-play-btn valid with href and no tabindex
                    page.locator("#cps-example-btn").click()
                    page.wait_for_timeout(80)
                    enabled_state = page.evaluate(
                        """() => {
                            const btn = document.getElementById('cps-test-play-btn');
                            return {
                                ariaDisabled: btn.getAttribute('aria-disabled'),
                                hasTabindex: btn.hasAttribute('tabindex'),
                                href: btn.getAttribute('href') || '',
                            };
                        }"""
                    )
                    self.assertEqual(enabled_state["ariaDisabled"], "false")
                    self.assertFalse(enabled_state["hasTabindex"])
                    self.assertIn("#cp=", enabled_state["href"])

                    # Resetting disables #cps-test-play-btn again
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    reset_state = page.evaluate(
                        """() => {
                            const btn = document.getElementById('cps-test-play-btn');
                            return {
                                ariaDisabled: btn.getAttribute('aria-disabled'),
                                tabindex: btn.getAttribute('tabindex'),
                                hasHref: btn.hasAttribute('href'),
                            };
                        }"""
                    )
                    self.assertEqual(reset_state["ariaDisabled"], "true")
                    self.assertEqual(reset_state["tabindex"], "-1")
                    self.assertFalse(reset_state["hasHref"])

                    # 2. Keyboard Tab onto #cps-cc-club shows visible 2px solid focus outline
                    page.locator("#cps-reset-btn").focus()
                    page.keyboard.press("Tab")
                    page.wait_for_timeout(80)
                    outline_info = page.evaluate(
                        """() => {
                            const el = document.activeElement;
                            const cs = getComputedStyle(el);
                            return {
                                id: el.id,
                                outlineStyle: cs.outlineStyle,
                                outlineWidth: cs.outlineWidth,
                                outlineOffset: cs.outlineOffset,
                            };
                        }"""
                    )
                    self.assertEqual(outline_info["id"], "cps-cc-club")
                    self.assertEqual(outline_info["outlineStyle"], "solid")
                    self.assertEqual(outline_info["outlineWidth"], "2px")
                    self.assertEqual(outline_info["outlineOffset"], "2px")

                    guard.assert_no_errors(route)
                finally:
                    ctx.close()

    def test_undo_toast_reset_example_cross_tab_and_keyboard_en_and_es(self):
        expected_copy = {
            "play/create/": {
                "cleared": "Board cleared.",
                "example": "Example loaded.",
                "undo": "Undo",
                "dismiss": "Dismiss",
            },
            "es/jugar/crear/": {
                "cleared": "Tablero limpiado.",
                "example": "Ejemplo cargado.",
                "undo": "Deshacer",
                "dismiss": "Cerrar",
            },
        }
        for route in STUDIO_ROUTES:
            copy = expected_copy[route]
            with self.subTest(route=route):
                ctx, page, guard = self._open_studio(route)
                try:
                    # 1. Empty-board Reset is a no-op for the Undo toast
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(page, "cps-reset-btn", f"{route} empty reset")

                    # 2. Load Example on empty board shows no Undo toast
                    page.locator("#cps-example-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    example_club = page.locator("#cps-cc-club").input_value()
                    example_note = page.locator("#cps-note").input_value()
                    self.assertTrue(example_club)
                    self.assertTrue(example_note)

                    # 3. Reset on populated board shows localized Undo toast on document.body
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    self._assert_active_id(page, "cps-reset-btn", f"{route} populated reset")
                    self.assertEqual(page.locator("#cps-cc-club").input_value(), "")
                    self.assertEqual(page.locator("#cps-note").input_value(), "")
                    self.assertEqual(
                        page.locator("#cps-test-play-btn").get_attribute("aria-disabled"),
                        "true",
                    )

                    toast = page.locator("#cps-undo-toast")
                    self.assertEqual(toast.count(), 1)
                    self.assertTrue(toast.is_visible())
                    self.assertIsNone(toast.get_attribute("role"))
                    self.assertIsNone(toast.get_attribute("aria-live"))
                    live_polite = page.locator("#fa-live-polite")
                    self.assertEqual(live_polite.get_attribute("role"), "status")
                    self.assertEqual(live_polite.get_attribute("aria-live"), "polite")
                    self.assertIn(copy["cleared"], live_polite.inner_text())
                    outside_root = page.evaluate(
                        """() => {
                            const root = document.getElementById('cps-studio-root');
                            const t = document.getElementById('cps-undo-toast');
                            return Boolean(t && document.body.contains(t) && !root.contains(t));
                        }"""
                    )
                    self.assertTrue(outside_root)
                    self.assertIn(copy["cleared"], toast.inner_text())
                    self.assertEqual(
                        page.locator("#cps-undo-btn").inner_text().strip(), copy["undo"]
                    )
                    self.assertEqual(
                        page.locator("#cps-undo-dismiss-btn").get_attribute("aria-label"),
                        copy["dismiss"],
                    )

                    # 4. Keyboard Enter on #cps-undo-btn restores board, note, and focus
                    page.locator("#cps-undo-btn").focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self.assertEqual(page.locator("#cps-cc-club").input_value(), example_club)
                    self.assertEqual(page.locator("#cps-note").input_value(), example_note)
                    self.assertEqual(
                        page.locator("#cps-test-play-btn").get_attribute("aria-disabled"),
                        "false",
                    )
                    self._assert_active_id(page, "cps-reset-btn", f"{route} undo via Enter")

                    # 5. Load Example over a custom draft shows example-loaded toast & restores draft
                    page.locator("#cps-cc-club").fill("Custom Club Draft")
                    page.locator("#cps-note").fill("Custom draft note")
                    page.locator("#cps-example-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-cc-club").input_value(), example_club)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    self.assertIn(copy["example"], page.locator("#cps-undo-toast").inner_text())

                    page.locator("#cps-undo-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self.assertEqual(
                        page.locator("#cps-cc-club").input_value(), "Custom Club Draft"
                    )
                    self.assertEqual(page.locator("#cps-note").input_value(), "Custom draft note")
                    self._assert_active_id(page, "cps-example-btn", f"{route} example undo")

                    # 6. Cross-tab undo restores original mode and board
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    page.locator("#cps-tab-played_with").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(
                        page.locator("#cps-studio-tabpanel").get_attribute("aria-labelledby"),
                        "cps-tab-played_with",
                    )
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)

                    page.locator("#cps-undo-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(
                        page.locator("#cps-studio-tabpanel").get_attribute("aria-labelledby"),
                        "cps-tab-club_connect",
                    )
                    self.assertEqual(
                        page.locator("#cps-cc-club").input_value(), "Custom Club Draft"
                    )
                    self.assertEqual(page.locator("#cps-note").input_value(), "Custom draft note")

                    # 7. Transfer Destination non-default club count triggers Undo toast & dismiss returns focus
                    page.locator("#cps-tab-transfer_destination").click()
                    page.wait_for_timeout(80)
                    page.locator("#cps-add-club-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator('input[id^="cps-td-c-"]').count(), 5)
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator('input[id^="cps-td-c-"]').count(), 4)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)

                    page.locator("#cps-undo-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator('input[id^="cps-td-c-"]').count(), 5)

                    # Dismiss via keyboard returns focus to #cps-reset-btn (not BODY)
                    page.locator("#cps-reset-btn").click()
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    page.locator("#cps-undo-dismiss-btn").focus()
                    page.keyboard.press("Enter")
                    page.wait_for_timeout(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(page, "cps-reset-btn", f"{route} dismiss undo toast")

                    guard.assert_no_errors(route)
                finally:
                    ctx.close()

    def test_undo_toast_persists_past_8s_escape_supersede_and_programmatic_focus_restore(self):
        expected_copy = {
            "play/create/": {
                "cleared": "Board cleared.",
                "example": "Example loaded.",
            },
            "es/jugar/crear/": {
                "cleared": "Tablero limpiado.",
                "example": "Ejemplo cargado.",
            },
        }
        from tests._playwright_e2e_helpers import (
            install_external_route_blocker,
            open_guarded_page,
        )

        for route in STUDIO_ROUTES:
            copy = expected_copy[route]
            with self.subTest(route=route):
                ctx = self.browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    service_workers="block",
                )
                install_external_route_blocker(ctx)
                page, guard = open_guarded_page(ctx)
                try:
                    page.clock.install()
                    page.goto(f"{self.base_url}/{route}", wait_until="domcontentloaded")
                    page.evaluate(
                        """() => {
                            localStorage.clear();
                            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                                essential: true, analytics: false, timestamp: Date.now()
                            }));
                        }"""
                    )
                    page.reload(wait_until="networkidle")
                    page.wait_for_selector("#cps-studio-tabpanel", state="visible", timeout=10000)

                    # 1. Populate board then Reset -> toast persists past 8000ms (WCAG 2.2.1)
                    page.locator("#cps-example-btn").click()
                    page.clock.run_for(80)
                    page.locator("#cps-reset-btn").click()
                    page.clock.run_for(80)

                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    self.assertIn(copy["cleared"], page.locator("#fa-live-polite").inner_text())

                    page.locator("#cps-undo-btn").focus()
                    page.clock.run_for(9500)
                    self.assertEqual(
                        page.locator("#cps-undo-toast").count(),
                        1,
                        f"{route}: undo toast must remain visible past 8000ms",
                    )
                    self.assertTrue(page.locator("#cps-undo-toast").is_visible())
                    self._assert_active_id(page, "cps-undo-btn", f"{route} focus kept past 8000ms")

                    # 2. Escape while focused inside toast dismisses and restores focus to #cps-reset-btn
                    page.keyboard.press("Escape")
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(page, "cps-reset-btn", f"{route} Escape from undo btn")

                    # 3. Load Example over custom draft -> FootyAnnouncer + Escape restores #cps-example-btn
                    page.locator("#cps-cc-club").fill("Custom Club Draft")
                    page.locator("#cps-example-btn").click()
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    self.assertIn(copy["example"], page.locator("#fa-live-polite").inner_text())

                    page.locator("#cps-undo-dismiss-btn").focus()
                    page.keyboard.press("Escape")
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(
                        page, "cps-example-btn", f"{route} Escape from dismiss btn"
                    )

                    # 4. New board edit supersedes stale snapshot without stealing focus from input
                    page.locator("#cps-reset-btn").click()
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    club_input = page.locator("#cps-cc-club")
                    club_input.click()
                    club_input.fill("Arsenal")
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(
                        page, "cps-cc-club", f"{route} board edit supersedes without stealing focus"
                    )

                    # 5. Programmatic dismissal while focus is inside toast restores focus (not BODY)
                    page.locator("#cps-reset-btn").click()
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 1)
                    page.locator("#cps-undo-btn").focus()
                    page.evaluate(
                        """() => {
                            const note = document.getElementById('cps-note');
                            note.value = 'Superseded programmatically';
                            note.dispatchEvent(new Event('input', { bubbles: true }));
                        }"""
                    )
                    page.clock.run_for(80)
                    self.assertEqual(page.locator("#cps-undo-toast").count(), 0)
                    self._assert_active_id(
                        page, "cps-reset-btn", f"{route} programmatic dismissal restores focus"
                    )

                    guard.assert_no_errors(route)
                finally:
                    ctx.close()


if __name__ == "__main__":
    unittest.main()
