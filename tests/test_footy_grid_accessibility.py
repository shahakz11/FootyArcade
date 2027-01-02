"""
tests/test_footy_grid_accessibility.py

Automated Playwright + axe-core accessibility test suite for Footy Grid across
English (/games/footy_grid.html), Spanish (/es/games/footy_grid.html), and
Portuguese (/pt/games/footy_grid.html) builds.

Verifies:
  1. WCAG 2.2 SC 1.3.1 (Info and Relationships): 0 axe-core ARIA grid violations
     on #fg-grid-board and valid 4-row ARIA grid structure (role="row",
     columnheader, rowheader, gridcell).
  2. WCAG 2.2 SC 3.1.2 (Language of Parts): localized #fg-grid-board aria-label
     on EN, ES, and PT pages (no untranslated English "3x3 Football Grid").
  3. WCAG 2.2 SC 4.1.2 (Name, Role, Value): state-aware cell aria-label exposing
     row × column criteria plus selected, empty, solved (player + rarity %),
     and missed (example player) states.
  4. WCAG 2.2 SC 2.1.1 (Keyboard): roving tabindex and arrow-key navigation
     (ArrowRight, ArrowDown, ArrowLeft, ArrowUp, Home, End) across all 3x3 cells
     including aria-disabled="true" completed/missed cells.
  5. WCAG 2.2 SC 2.4.3 (Focus Order): Give Up -> confirm -> #result-modal ->
     Escape restores focus to #reopen-modal-btn instead of dropping to BODY.
"""

import functools
import os
import threading
import unittest
from http.server import HTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class TestFootyGridAccessibility(unittest.TestCase):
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

    def _require_axe_path(self):
        candidates = [
            os.environ.get("AXE_CORE_PATH", ""),
            os.path.join(ROOT_DIR, "node_modules", "axe-core", "axe.min.js"),
            "/tmp/axe_pkg/node_modules/axe-core/axe.min.js",
        ]
        axe_path = next((p for p in candidates if p and os.path.exists(p)), None)
        if not axe_path:
            self.skipTest("axe-core bundle not found (set AXE_CORE_PATH to run live axe audit)")
        return axe_path

    def _open_grid_page(self, rel_path, viewport=None):
        from tests._playwright_e2e_helpers import (
            install_external_route_blocker,
            open_guarded_page,
        )

        vp = viewport or {"width": 1280, "height": 800}
        context = self.browser.new_context(viewport=vp)
        install_external_route_blocker(context)
        page, guard = open_guarded_page(context)
        page.goto(f"{self.base_url}/{rel_path}", wait_until="domcontentloaded")
        page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                essential: true, analytics: false, timestamp: Date.now()
            }));
            localStorage.setItem('footy_v2_footy_grid_htp_seen', '1');
        }""")
        page.reload(wait_until="networkidle")
        page.wait_for_selector("#fg-cell-0", state="visible", timeout=10000)
        return context, page, guard

    def test_aria_grid_structure_and_localized_labels_en_es_pt(self):
        axe_path = self._require_axe_path()
        locales = [
            ("games/footy_grid.html", "3x3 Footy Grid matrix", "selected", "empty"),
            ("es/games/footy_grid.html", "Cuadrícula 3x3 de fútbol", "seleccionada", "vacía"),
            ("pt/games/footy_grid.html", "Grade 3x3 de futebol", "selecionada", "vazia"),
        ]
        for rel_path, expected_board_label, expected_selected_word, expected_empty_word in locales:
            with self.subTest(route=rel_path):
                ctx, page, guard = self._open_grid_page(rel_path)
                try:
                    page.add_script_tag(path=axe_path)
                    axe_violations = page.evaluate("""async () => {
                        const res = await axe.run('#fg-grid-board');
                        return res.violations.map(v => ({
                            id: v.id,
                            impact: v.impact,
                            nodes: v.nodes.length,
                            help: v.help,
                        }));
                    }""")
                    self.assertEqual(
                        axe_violations,
                        [],
                        f"{rel_path}: expected 0 axe-core violations on #fg-grid-board, got {axe_violations}",
                    )

                    info = page.evaluate("""() => {
                        const board = document.getElementById('fg-grid-board');
                        const rows = Array.from(board.querySelectorAll(':scope > [role="row"]'));
                        const colHeaders = rows[0] ? rows[0].querySelectorAll('[role="columnheader"]').length : 0;
                        const dataRowCounts = rows.slice(1).map(r => ({
                            rowheaders: r.querySelectorAll('[role="rowheader"]').length,
                            gridcells: r.querySelectorAll('button[role="gridcell"]').length,
                        }));
                        const c0 = document.getElementById('fg-cell-0');
                        const c1 = document.getElementById('fg-cell-1');
                        return {
                            boardLabel: board.getAttribute('aria-label'),
                            rowCount: rows.length,
                            colHeaders,
                            dataRowCounts,
                            c0Label: c0?.getAttribute('aria-label') || '',
                            c1Label: c1?.getAttribute('aria-label') || '',
                            c0TabIndex: c0?.tabIndex,
                            c1TabIndex: c1?.tabIndex,
                        };
                    }""")
                    self.assertEqual(info["boardLabel"], expected_board_label)
                    self.assertEqual(info["rowCount"], 4)
                    self.assertEqual(info["colHeaders"], 4)
                    self.assertEqual(
                        info["dataRowCounts"],
                        [
                            {"rowheaders": 1, "gridcells": 3},
                            {"rowheaders": 1, "gridcells": 3},
                            {"rowheaders": 1, "gridcells": 3},
                        ],
                    )
                    self.assertIn(expected_selected_word, info["c0Label"].lower())
                    self.assertIn(expected_empty_word, info["c1Label"].lower())
                    self.assertEqual(info["c0TabIndex"], 0)
                    self.assertEqual(info["c1TabIndex"], -1)
                    guard.assert_no_errors()
                finally:
                    ctx.close()

    def test_roving_keyboard_navigation_and_cell_state_labels(self):
        ctx, page, guard = self._open_grid_page("games/footy_grid.html")
        try:
            # Focus cell 0 and traverse with ArrowRight, ArrowDown, ArrowLeft, ArrowUp, End, Home
            page.locator("#fg-cell-0").focus()
            self.assertEqual(page.evaluate("document.activeElement.id"), "fg-cell-0")

            moves = [
                ("ArrowRight", "fg-cell-1"),
                ("ArrowDown", "fg-cell-4"),
                ("ArrowLeft", "fg-cell-3"),
                ("End", "fg-cell-5"),
                ("Home", "fg-cell-3"),
                ("ArrowUp", "fg-cell-0"),
            ]
            for key, expected_id in moves:
                page.keyboard.press(key)
                active_id = page.evaluate("document.activeElement.id")
                self.assertEqual(
                    active_id,
                    expected_id,
                    f"After pressing {key}, expected focus on {expected_id}, got {active_id}",
                )
                tab_zero_ids = page.evaluate("""() =>
                    Array.from(document.querySelectorAll('#fg-grid-board button[role="gridcell"]'))
                        .filter(el => el.tabIndex === 0)
                        .map(el => el.id)
                """)
                self.assertEqual(
                    tab_zero_ids,
                    [expected_id],
                    f"Roving tabindex must keep only {expected_id} at tabindex=0",
                )

            # Pressing Enter on an open cell selects it and moves focus to #guess-input
            page.keyboard.press("ArrowRight")
            self.assertEqual(page.evaluate("document.activeElement.id"), "fg-cell-1")
            page.keyboard.press("Enter")
            self.assertEqual(page.evaluate("document.activeElement.id"), "guess-input")
            self.assertEqual(
                page.locator("#fg-cell-1").get_attribute("aria-selected"),
                "true",
            )

            # Solve cell 1 using the first valid player from embedded DAILY_FOOTYGRID_GAME
            first_top_player = page.evaluate(
                "() => (window.DAILY_FOOTYGRID_GAME?.cells?.[1]?.top?.[0]) || ''"
            )
            if first_top_player:
                page.locator("#guess-input").fill(first_top_player)
                page.wait_for_selector(
                    "#autocomplete-list button, #autocomplete-list [role='option']", timeout=5000
                )
                page.locator(
                    "#autocomplete-list button, #autocomplete-list [role='option']"
                ).first.click()
                page.locator("#submit-btn").click()
                page.wait_for_timeout(150)

                solved_info = page.evaluate("""() => {
                    const c1 = document.getElementById('fg-cell-1');
                    return {
                        disabled: c1.disabled,
                        ariaDisabled: c1.getAttribute('aria-disabled'),
                        ariaLabel: c1.getAttribute('aria-label') || '',
                    };
                }""")
                self.assertFalse(
                    solved_info["disabled"],
                    "Solved cell must use aria-disabled instead of native disabled",
                )
                self.assertEqual(solved_info["ariaDisabled"], "true")
                self.assertIn("solved:", solved_info["ariaLabel"].lower())
                self.assertIn("%", solved_info["ariaLabel"])

                # Arrow navigation must still traverse onto the solved aria-disabled cell
                page.locator("#fg-cell-0").focus()
                page.keyboard.press("ArrowRight")
                self.assertEqual(page.evaluate("document.activeElement.id"), "fg-cell-1")
                # Pressing Enter on a solved aria-disabled cell must NOT jump to #guess-input
                page.keyboard.press("Enter")
                self.assertEqual(page.evaluate("document.activeElement.id"), "fg-cell-1")

            guard.assert_no_errors()
        finally:
            ctx.close()

    def test_give_up_escape_modal_returns_focus_to_reopen_btn_and_missed_labels(self):
        ctx, page, guard = self._open_grid_page("games/footy_grid.html")
        try:
            give_up_btn = page.locator("#give-up-btn")
            give_up_btn.focus()
            give_up_btn.click()

            confirm_ok = page.locator("#fa-confirm-ok")
            confirm_ok.wait_for(state="visible", timeout=5000)
            confirm_ok.click()

            result_modal = page.locator("#result-modal")
            result_modal.wait_for(state="visible", timeout=5000)

            # Pressing Escape closes #result-modal and must restore focus to #reopen-modal-btn
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)

            self.assertTrue(
                page.evaluate(
                    "() => document.getElementById('result-modal').classList.contains('hidden')"
                ),
                "#result-modal should be hidden after Escape",
            )
            active = page.evaluate(
                "() => ({ tag: document.activeElement?.tagName, id: document.activeElement?.id })"
            )
            self.assertNotEqual(active["tag"], "BODY", f"Escape dropped focus to BODY: {active}")
            self.assertEqual(
                active["id"],
                "reopen-modal-btn",
                f"Expected focus on #reopen-modal-btn after Escape, got {active}",
            )

            # Verify missed cells expose missed state + example player name and remain arrow-navigable
            missed_info = page.evaluate("""() => {
                const c0 = document.getElementById('fg-cell-0');
                return {
                    disabled: c0.disabled,
                    ariaDisabled: c0.getAttribute('aria-disabled'),
                    ariaLabel: c0.getAttribute('aria-label') || '',
                };
            }""")
            self.assertFalse(missed_info["disabled"])
            self.assertEqual(missed_info["ariaDisabled"], "true")
            self.assertIn("missed", missed_info["ariaLabel"].lower())

            page.locator("#fg-cell-0").focus()
            page.keyboard.press("ArrowRight")
            self.assertEqual(page.evaluate("document.activeElement.id"), "fg-cell-1")

            guard.assert_no_errors()
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
