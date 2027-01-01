"""
tests/test_hint_focus_preservation.py

Automated Playwright regression suite verifying WCAG 2.2 SC 2.4.3 (Focus Order)
across all 8 Playmaker game modes (in both English and Spanish compiled pages):
  1. this_and_that.html    (#hint-btn-*, #reveal-btn-*)
  2. top_scorers.html      (#hint-btn-*, #reveal-btn-*)
  3. top_transfers.html    (#hint-btn-*, #reveal-btn-*)
  4. player_chain.html     (#hint-nat-btn, #hint-pos-btn)
  5. played_with.html      (#hint-nat-btn, #hint-pos-btn, .reveal-matches-btn)
  6. linem_up.html         (.slot-hint-btn)
  7. teammates.html        (#hint-btn -> #hint-panel)
  8. anyone_but.html       (#tables-container button)

Asserts:
  - Activating hint and reveal controls via keyboard (Enter / Space) NEVER drops
    document.activeElement to BODY.
  - Focus moves to the expected logical next control or hint panel.
  - In multi-slot/multi-row modes, pressing Tab after activating a mid-list hint
    button advances forward in DOM reading order instead of jumping to the top.
"""

import os
import threading
import functools
import unittest
from http.server import HTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class TestHintFocusPreservation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(_QuietHandler, directory=ROOT_DIR)
        cls.server = HTTPServer(("127.0.0.1", 0), handler)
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

    def _open_page(self, rel_path):
        from tests._playwright_e2e_helpers import (
            install_external_route_blocker,
            open_guarded_page,
        )

        context = self.browser.new_context(viewport={"width": 1280, "height": 800})
        install_external_route_blocker(context)
        page, guard = open_guarded_page(context)
        page.goto(f"{self.base_url}/{rel_path}", wait_until="domcontentloaded")
        page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                essential: true, analytics: false, timestamp: Date.now()
            }));
            const m = window.location.pathname.match(/\\/games\\/([a-zA-Z0-9_-]+?)(?:_d\\d+)?\\.html/);
            if (m && m[1]) {
                localStorage.setItem('footy_v2_' + m[1] + '_htp_seen', '1');
            }
        }""")
        page.reload(wait_until="networkidle")
        return context, page, guard

    def _active_info(self, page):
        return page.evaluate("""() => {
            const a = document.activeElement;
            if (!a) return { tag: '', id: '', cls: '' };
            return {
                tag: a.tagName || '',
                id: a.id || '',
                cls: typeof a.className === 'string' ? a.className : ''
            };
        }""")

    def _activate_key(self, page, locator, key="Enter"):
        locator.wait_for(state="visible", timeout=10000)
        locator.focus()
        page.keyboard.press(key)
        page.wait_for_timeout(120)

    def _assert_not_body(self, info, context_msg):
        self.assertNotEqual(
            info["tag"],
            "BODY",
            f"Focus dropped to BODY ({context_msg}): {info}",
        )
        self.assertNotEqual(
            info["tag"],
            "HTML",
            f"Focus dropped to HTML ({context_msg}): {info}",
        )

    def _assert_forward_tab_does_not_restart(self, page, prev_id_or_desc):
        before_y = page.evaluate("""() => {
            const a = document.activeElement;
            return a ? a.getBoundingClientRect().top + window.scrollY : -1;
        }""")
        page.keyboard.press("Tab")
        page.wait_for_timeout(80)
        after = self._active_info(page)
        self._assert_not_body(after, f"after forward Tab from {prev_id_or_desc}")
        # Must not jump back to header skip-link / brand link at very top of page
        self.assertNotIn("skip", after["cls"].lower(), f"Tab restarted at skip link: {after}")
        after_in_header = page.evaluate("""() => {
            const a = document.activeElement;
            return Boolean(a && a.closest && a.closest('header'));
        }""")
        self.assertFalse(
            after_in_header,
            f"Forward Tab jumped back into <header> from {prev_id_or_desc} (before_y={before_y}): {after}",
        )

    def test_this_and_that_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/this_and_that.html")
            try:
                # Activate #hint-btn-0 with Enter -> focus moves to #hint-btn-1
                self._activate_key(page, page.locator("#hint-btn-0"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/this_and_that #hint-btn-0")
                self.assertEqual(info["id"], "hint-btn-1")

                # Activate #hint-btn-1 with Space -> focus moves to #hint-btn-2
                self._activate_key(page, page.locator("#hint-btn-1"), "Space")
                info2 = self._active_info(page)
                self._assert_not_body(info2, f"{lang_prefix}/this_and_that #hint-btn-1")
                self.assertEqual(info2["id"], "hint-btn-2")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/this_and_that #hint-btn-2"
                )
                guard.assert_no_errors(f"{lang_prefix}/this_and_that.html")
            finally:
                ctx.close()

    def test_top_scorers_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/top_scorers.html")
            try:
                # Activate #hint-btn-0 -> focus moves to #reveal-btn-0
                self._activate_key(page, page.locator("#hint-btn-0"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/top_scorers #hint-btn-0")
                self.assertEqual(info["id"], "reveal-btn-0")

                # Activate #reveal-btn-0 and confirm dialog -> focus moves to #hint-btn-1
                self._activate_key(page, page.locator("#reveal-btn-0"), "Space")
                page.locator("#fa-confirm-ok").wait_for(state="visible", timeout=5000)
                page.locator("#fa-confirm-ok").focus()
                page.keyboard.press("Enter")
                page.wait_for_timeout(150)

                info2 = self._active_info(page)
                self._assert_not_body(info2, f"{lang_prefix}/top_scorers #reveal-btn-0 confirm")
                self.assertEqual(info2["id"], "hint-btn-1")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/top_scorers #hint-btn-1"
                )
                guard.assert_no_errors(f"{lang_prefix}/top_scorers.html")
            finally:
                ctx.close()

    def test_top_transfers_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/top_transfers.html")
            try:
                # Activate #hint-btn-0 -> focus moves to #reveal-btn-0
                self._activate_key(page, page.locator("#hint-btn-0"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/top_transfers #hint-btn-0")
                self.assertEqual(info["id"], "reveal-btn-0")

                # Activate #reveal-btn-0 and confirm dialog -> focus moves to #hint-btn-1
                self._activate_key(page, page.locator("#reveal-btn-0"), "Enter")
                page.locator("#fa-confirm-ok").wait_for(state="visible", timeout=5000)
                page.locator("#fa-confirm-ok").focus()
                page.keyboard.press("Enter")
                page.wait_for_timeout(150)

                info2 = self._active_info(page)
                self._assert_not_body(info2, f"{lang_prefix}/top_transfers #reveal-btn-0 confirm")
                self.assertEqual(info2["id"], "hint-btn-1")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/top_transfers #hint-btn-1"
                )
                guard.assert_no_errors(f"{lang_prefix}/top_transfers.html")
            finally:
                ctx.close()

    def test_player_chain_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/player_chain.html")
            try:
                # #hint-nat-btn -> #hint-pos-btn
                self._activate_key(page, page.locator("#hint-nat-btn"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/player_chain #hint-nat-btn")
                self.assertEqual(info["id"], "hint-pos-btn")

                # #hint-pos-btn -> #guess-input
                self._activate_key(page, page.locator("#hint-pos-btn"), "Space")
                info2 = self._active_info(page)
                self._assert_not_body(info2, f"{lang_prefix}/player_chain #hint-pos-btn")
                self.assertEqual(info2["id"], "guess-input")
                guard.assert_no_errors(f"{lang_prefix}/player_chain.html")
            finally:
                ctx.close()

    def test_played_with_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/played_with.html")
            try:
                # #hint-nat-btn -> #hint-pos-btn
                self._activate_key(page, page.locator("#hint-nat-btn"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/played_with #hint-nat-btn")
                self.assertEqual(info["id"], "hint-pos-btn")

                # #hint-pos-btn -> #guess-input
                self._activate_key(page, page.locator("#hint-pos-btn"), "Enter")
                info2 = self._active_info(page)
                self._assert_not_body(info2, f"{lang_prefix}/played_with #hint-pos-btn")
                self.assertEqual(info2["id"], "guess-input")

                # .reveal-matches-btn -> next .reveal-matches-btn or #guess-input
                reveal_matches = page.locator(".reveal-matches-btn").first
                self._activate_key(page, reveal_matches, "Space")
                info3 = self._active_info(page)
                self._assert_not_body(info3, f"{lang_prefix}/played_with .reveal-matches-btn")
                self.assertTrue(
                    "reveal-matches-btn" in info3["cls"] or info3["id"] == "guess-input",
                    f"Expected next .reveal-matches-btn or #guess-input, got {info3}",
                )
                guard.assert_no_errors(f"{lang_prefix}/played_with.html")
            finally:
                ctx.close()

    def test_linem_up_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/linem_up.html")
            try:
                count_before = page.locator(".slot-hint-btn").count()
                self.assertGreaterEqual(
                    count_before, 2, "Expected at least 2 .slot-hint-btn controls"
                )

                # Activate first slot hint button with Enter -> focuses next .slot-hint-btn
                self._activate_key(page, page.locator(".slot-hint-btn").first, "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/linem_up .slot-hint-btn #1")
                self.assertIn("slot-hint-btn", info["cls"])
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/linem_up .slot-hint-btn"
                )
                guard.assert_no_errors(f"{lang_prefix}/linem_up.html")
            finally:
                ctx.close()

    def test_teammates_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/teammates.html")
            try:
                # Activate #hint-nat-btn -> focuses #teammate-nat-badge (tabindex="-1")
                self._activate_key(page, page.locator("#hint-nat-btn"), "Space")
                nat_info = self._active_info(page)
                self._assert_not_body(nat_info, f"{lang_prefix}/teammates #hint-nat-btn")
                self.assertEqual(nat_info["id"], "teammate-nat-badge")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/teammates #teammate-nat-badge"
                )

                # Activate #hint-btn -> focuses #hint-panel (tabindex="-1")
                self._activate_key(page, page.locator("#hint-btn"), "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/teammates #hint-btn")
                self.assertEqual(info["id"], "hint-panel")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/teammates #hint-panel"
                )
                guard.assert_no_errors(f"{lang_prefix}/teammates.html")
            finally:
                ctx.close()

    def test_anyone_but_en_and_es(self):
        for lang_prefix in ("games", "es/games"):
            ctx, page, guard = self._open_page(f"{lang_prefix}/anyone_but.html")
            try:
                btns = page.locator("#tables-container button")
                count_before = btns.count()
                self.assertGreaterEqual(
                    count_before, 2, "Expected at least 2 slot hint buttons in Anyone But"
                )

                # Activate first slot hint button with Enter -> focuses next button in #tables-container
                self._activate_key(page, btns.first, "Enter")
                info = self._active_info(page)
                self._assert_not_body(info, f"{lang_prefix}/anyone_but slot hint #1")
                self.assertEqual(info["tag"], "BUTTON")
                in_tables = page.evaluate("""() => {
                    const c = document.getElementById('tables-container');
                    return Boolean(c && c.contains(document.activeElement));
                }""")
                self.assertTrue(in_tables, f"Focus should remain in #tables-container: {info}")
                self._assert_forward_tab_does_not_restart(
                    page, f"{lang_prefix}/anyone_but slot hint"
                )
                guard.assert_no_errors(f"{lang_prefix}/anyone_but.html")
            finally:
                ctx.close()

    def test_more_or_less_scoped_shortcuts_en_es_pt(self):
        """WCAG 2.2 SC 2.1.4: More or Less shortcuts are scoped to #fa-guess-panel and blocked behind modals."""
        cases = [
            ("games/more_or_less.html", "When focused on More/Less"),
            ("es/games/more_or_less.html", "Con foco en Más/Menos"),
            ("pt/games/more_or_less.html", "Com foco em Mais/Menos"),
        ]
        for rel_path, expected_hint_prefix in cases:
            ctx, page, guard = self._open_page(rel_path)
            try:
                page.wait_for_selector("#btn-more", state="visible", timeout=10000)
                kbd_hint = (page.locator("#kbd-hint").text_content() or "").strip()
                self.assertIn(
                    expected_hint_prefix,
                    kbd_hint,
                    f"{rel_path}: unexpected #kbd-hint copy: {kbd_hint!r}",
                )

                # 1. Desktop load focuses #fa-guess-panel silently; moving focus to BODY disables shortcuts and lets ArrowDown scroll
                page.evaluate("() => window.scrollTo(0, 0)")
                self.assertEqual(
                    self._active_info(page)["id"],
                    "fa-guess-panel",
                    f"{rel_path}: expected initial desktop focus on #fa-guess-panel",
                )
                page.evaluate("() => document.activeElement?.blur?.()")
                self.assertEqual(
                    self._active_info(page)["tag"],
                    "BODY",
                    f"{rel_path}: expected focus on BODY after blurring #fa-guess-panel",
                )
                page.keyboard.press("ArrowDown")
                page.keyboard.press("ArrowDown")
                page.wait_for_timeout(150)
                scroll_y = page.evaluate("() => window.scrollY")
                self.assertGreater(
                    scroll_y,
                    0,
                    f"{rel_path}: ArrowDown with focus on body must scroll page (scrollY={scroll_y})",
                )
                self.assertEqual(
                    (page.locator("#challenger-stat-value").text_content() or "").strip(),
                    "?",
                    f"{rel_path}: ArrowDown with focus on body must not submit a guess",
                )

                # 2. Pressing 'm' while #fa-settings-modal is open must NOT submit a guess
                page.evaluate("() => window.scrollTo(0, 0)")
                page.locator("#fa-settings-btn").click()
                page.wait_for_selector("#fa-settings-modal", state="visible", timeout=5000)
                page.keyboard.press("m")
                page.wait_for_timeout(120)
                self.assertEqual(
                    (page.locator("#challenger-stat-value").text_content() or "").strip(),
                    "?",
                    f"{rel_path}: pressing 'm' behind #fa-settings-modal must not submit a guess",
                )
                page.keyboard.press("Escape")
                page.wait_for_selector("#fa-settings-modal", state="hidden", timeout=5000)

                # 3. Pressing 'm' with focus on #btn-more submits round 1 and keeps focus on #btn-more
                btn_more = page.locator("#btn-more")
                btn_more.scroll_into_view_if_needed()
                btn_more.focus()
                page.keyboard.press("m")
                page.wait_for_function(
                    "() => (document.getElementById('challenger-stat-value')?.textContent || '').trim() !== '?'",
                    timeout=5000,
                )
                # Wait for reveal transition to round 2 and confirm focus returns to #btn-more
                page.wait_for_function(
                    "() => !document.getElementById('btn-more')?.disabled && (document.getElementById('challenger-stat-value')?.textContent || '').trim() === '?'",
                    timeout=5000,
                )
                active_after = self._active_info(page)
                self.assertEqual(
                    active_after["id"],
                    "btn-more",
                    f"{rel_path}: focus should remain on #btn-more after reveal transition: {active_after}",
                )

                # 4. Pressing ArrowUp while #btn-more is focused submits round 2
                page.keyboard.press("ArrowUp")
                page.wait_for_function(
                    "() => (document.getElementById('challenger-stat-value')?.textContent || '').trim() !== '?'",
                    timeout=5000,
                )
                guard.assert_no_errors(rel_path)
            finally:
                ctx.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
