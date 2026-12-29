"""Dedicated Playwright E2E suite for PWA install banner UX, modal deferral, and fallbacks.

Covers:
1. ``beforeinstallprompt`` buffering and lazy ``pwa.js`` chunk loading via
   ``src/footy-ui/js/pwa-prompt-buffer.js`` on desktop (``1280x800``) and mobile
   (``390x844``) viewports when the player has auto-prompt eligibility in
   ``localStorage``.
2. Modal-deferred ``#fa-pwa-banner-wrap`` mounting across all three blocking
   overlays (``#result-modal``, ``#fa-settings-modal``, and
   ``#fa-cookie-consent-banner``) and post-close reveal after
   ``footy:dialog-change`` settles on both desktop and mobile viewports.
3. Native ``promptEvent.prompt()`` rejection fallback handling from both
   ``#fa-pwa-btn-install`` and ``#fa-settings-install-btn`` across EN, ES, and
   PT routes, asserting banner removal, localized ``pwa_fallback_guidance``
   toast copy, polite ARIA live-region announcement, and zero page/console/HTTP
   errors via ``PageErrorGuard``.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

from playwright.sync_api import Page, expect

from tests._playwright_e2e_helpers import PageErrorGuard, PlaywrightE2ETestCase

REPO_ROOT = Path(__file__).resolve().parent.parent

DESKTOP_VIEWPORT: dict[str, int] = {"width": 1280, "height": 800}
MOBILE_VIEWPORT: dict[str, int] = {"width": 390, "height": 844}
VIEWPORTS: tuple[tuple[str, dict[str, int]], ...] = (
    ("desktop", DESKTOP_VIEWPORT),
    ("mobile", MOBILE_VIEWPORT),
)

LOCALIZED_FALLBACK_GUIDANCE: dict[str, str] = {
    "en": 'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
    "es": (
        'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" '
        'o "Añadir a pantalla de inicio".'
    ),
    "pt": (
        'Toque no menu do navegador (⋮) e selecione "Instalar aplicativo" '
        'ou "Adicionar à tela inicial".'
    ),
}

LOCALE_LOBBY_ROUTES: tuple[tuple[str, str], ...] = (
    ("en", "/index.html"),
    ("es", "/es/index.html"),
    ("pt", "/pt/index.html"),
)

LOCALE_GAME_ROUTES: tuple[tuple[str, str], ...] = (
    ("en", "/games/top_transfers.html"),
    ("es", "/es/games/top_transfers.html"),
    ("pt", "/pt/games/top_transfers.html"),
)

_PUZZLE_NUM_RE = re.compile(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;")
_PUZZLE_DATE_RE = re.compile(r'const\s+PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})"\s*;')


def _read_top_transfers_puzzle_meta() -> tuple[int, str]:
    html = (REPO_ROOT / "games" / "top_transfers.html").read_text(encoding="utf-8")
    num_match = _PUZZLE_NUM_RE.search(html)
    date_match = _PUZZLE_DATE_RE.search(html)
    if not num_match or not date_match:
        raise AssertionError(
            "Could not extract PUZZLE_NUMBER / PUZZLE_DATE from top_transfers.html"
        )
    return int(num_match.group(1)), date_match.group(1)


def _build_storage_init_script(
    *,
    include_consent: bool = True,
    completed_today_top_transfers: bool = False,
) -> str:
    """Build an init script seeding PWA auto-prompt eligibility and optional state."""
    entries: dict[str, str] = {
        "footy_v2_top_transfers_htp_seen": "1",
    }
    if include_consent:
        entries["fa_cookie_consent_v1"] = json.dumps(
            {"essential": True, "analytics": False, "timestamp": 1_750_000_000_000}
        )
        entries["playmaker_cookie_consent"] = "granted"

    if completed_today_top_transfers:
        puzzle_num, puzzle_date = _read_top_transfers_puzzle_meta()
        entries["footy_v2_top_transfers"] = json.dumps(
            {
                "played": 1,
                "won": 1,
                "current": 1,
                "best": 1,
                "lastPlayedDate": puzzle_date,
                "history": {
                    str(puzzle_num): {
                        "won": True,
                        "score": 10,
                        "maxScore": 10,
                        "outcome": "win",
                        "date": puzzle_date,
                    }
                },
            }
        )
    else:
        entries["footy_v2_top_transfers"] = json.dumps(
            {
                "played": 1,
                "current": 1,
                "best": 1,
                "lastPlayedDate": "2026-01-01",
            }
        )

    payload = json.dumps(entries)
    return (
        "(() => {\n"
        f"  const entries = {payload};\n"
        "  try {\n"
        "    for (const [k, v] of Object.entries(entries)) {\n"
        "      localStorage.setItem(k, v);\n"
        "    }\n"
        "  } catch (_) {}\n"
        "})();"
    )


def _dispatch_beforeinstallprompt(page: Page, *, reject_prompt: bool = False) -> bool:
    """Dispatch a synthetic beforeinstallprompt event and return whether preventDefault ran."""
    return bool(
        page.evaluate(
            """(shouldReject) => {
                window.__faTestPromptCalls = 0;
                const ev = new Event('beforeinstallprompt', { cancelable: true });
                ev.prompt = () => {
                    window.__faTestPromptCalls += 1;
                    if (shouldReject) {
                        return Promise.reject(
                            new DOMException('Prompt dismissed by browser policy', 'NotAllowedError')
                        );
                    }
                    return Promise.resolve();
                };
                ev.userChoice = shouldReject
                    ? Promise.resolve({ outcome: 'dismissed', platform: 'web' })
                    : Promise.resolve({ outcome: 'accepted', platform: 'web' });
                window.dispatchEvent(ev);
                return ev.defaultPrevented;
            }""",
            reject_prompt,
        )
    )


def _wait_for_pwa_chunk_ready(page: Page) -> None:
    """Deterministically wait until lazy pwa.js has loaded and captured the install prompt."""
    page.wait_for_function(
        """() => {
            const resources = performance.getEntriesByType('resource');
            return resources.some((r) => /\\/games\\/chunks\\/pwa-[^/]+\\.js/.test(r.name));
        }""",
        timeout=10000,
    )
    can_prompt = page.evaluate(
        """async () => {
            if (!window.FootyUI || typeof window.FootyUI.getPWAInstallState !== 'function') {
                return false;
            }
            const state = await window.FootyUI.getPWAInstallState();
            return Boolean(state && state.canPrompt);
        }"""
    )
    if not can_prompt:
        raise AssertionError("Expected pwa.js to buffer beforeinstallprompt (canPrompt=true)")


class TestPWAInstallUXE2E(PlaywrightE2ETestCase):
    """Real-Chromium Playwright E2E coverage for PWA install banner deferral and fallbacks."""

    def _open_seeded_page(
        self,
        route: str,
        *,
        viewport: dict[str, int],
        include_consent: bool = True,
        completed_today_top_transfers: bool = False,
    ) -> tuple[Page, PageErrorGuard]:
        page, guard = self.open_isolated_page(viewport=viewport)
        page.context.add_init_script(
            _build_storage_init_script(
                include_consent=include_consent,
                completed_today_top_transfers=completed_today_top_transfers,
            )
        )
        page.goto(self.url_for(route), wait_until="domcontentloaded")
        page.wait_for_function("() => Boolean(window.FootyUI)", timeout=10000)
        return page, guard

    def test_beforeinstallprompt_lazy_loads_pwa_banner_desktop_and_mobile(self) -> None:
        """beforeinstallprompt lazily loads pwa.js and mounts #fa-pwa-banner-wrap when eligible."""
        for label, viewport in VIEWPORTS:
            with self.subTest(viewport=label):
                page, guard = self._open_seeded_page("/index.html", viewport=viewport)

                # pwa.js must stay off the initial critical boot path before beforeinstallprompt.
                pwa_loaded_before = page.evaluate(
                    """() => performance
                        .getEntriesByType('resource')
                        .some((r) => /\\/games\\/chunks\\/pwa-[^/]+\\.js/.test(r.name))"""
                )
                self.assertFalse(
                    pwa_loaded_before,
                    f"[{label}] pwa.js chunk should not load eagerly before beforeinstallprompt",
                )
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                with page.expect_response(
                    lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    default_prevented = _dispatch_beforeinstallprompt(page)

                self.assertTrue(
                    default_prevented,
                    f"[{label}] beforeinstallprompt should call event.preventDefault()",
                )
                expect(page.locator("#fa-pwa-banner-wrap")).to_be_visible(timeout=5000)
                expect(page.locator("#fa-pwa-btn-install")).to_be_visible(timeout=5000)
                self.assert_no_page_errors(guard, context=f"lazy-load-banner-{label}")

    def test_result_modal_defers_pwa_banner_until_close_desktop_and_mobile(self) -> None:
        """#result-modal defers #fa-pwa-banner-wrap until closed and footy:dialog-change settles."""
        for label, viewport in VIEWPORTS:
            with self.subTest(viewport=label):
                page, guard = self._open_seeded_page(
                    "/games/top_transfers.html",
                    viewport=viewport,
                    include_consent=True,
                    completed_today_top_transfers=True,
                )

                result_modal = page.locator("#result-modal")
                expect(result_modal).to_be_visible(timeout=10000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                with page.expect_response(
                    lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    default_prevented = _dispatch_beforeinstallprompt(page)

                self.assertTrue(default_prevented)
                _wait_for_pwa_chunk_ready(page)

                # Banner must remain unmounted while #result-modal is open.
                expect(result_modal).to_be_visible(timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                # Closing #result-modal dispatches footy:dialog-change and reveals the banner.
                page.evaluate(
                    """() => {
                        window.__faDialogChangeCount = 0;
                        window.addEventListener('footy:dialog-change', () => {
                            window.__faDialogChangeCount += 1;
                        });
                    }"""
                )
                page.locator("#modal-close-btn").click()
                expect(result_modal).to_be_hidden(timeout=5000)
                page.wait_for_function("() => window.__faDialogChangeCount >= 1", timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_be_visible(timeout=5000)
                self.assert_no_page_errors(guard, context=f"result-modal-defer-{label}")

    def test_settings_modal_defers_pwa_banner_until_close_desktop_and_mobile(self) -> None:
        """#fa-settings-modal defers #fa-pwa-banner-wrap until closed and dialog-change settles."""
        for label, viewport in VIEWPORTS:
            with self.subTest(viewport=label):
                page, guard = self._open_seeded_page("/index.html", viewport=viewport)

                settings_btn = page.locator("#fa-settings-btn")
                expect(settings_btn).to_be_visible(timeout=10000)
                settings_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                expect(settings_modal).to_be_visible(timeout=10000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                with page.expect_response(
                    lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    default_prevented = _dispatch_beforeinstallprompt(page)

                self.assertTrue(default_prevented)
                _wait_for_pwa_chunk_ready(page)

                # Banner must remain unmounted while #fa-settings-modal is open.
                expect(settings_modal).to_be_visible(timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                page.evaluate(
                    """() => {
                        window.__faDialogChangeCount = 0;
                        window.addEventListener('footy:dialog-change', () => {
                            window.__faDialogChangeCount += 1;
                        });
                    }"""
                )
                page.locator("#fa-settings-close-btn").click()
                expect(settings_modal).to_be_hidden(timeout=5000)
                page.wait_for_function("() => window.__faDialogChangeCount >= 1", timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_be_visible(timeout=5000)
                self.assert_no_page_errors(guard, context=f"settings-modal-defer-{label}")

    def test_cookie_consent_banner_defers_pwa_banner_until_dismissed_desktop_and_mobile(
        self,
    ) -> None:
        """#fa-cookie-consent-banner defers #fa-pwa-banner-wrap until dismissed."""
        for label, viewport in VIEWPORTS:
            with self.subTest(viewport=label):
                page, guard = self._open_seeded_page(
                    "/index.html",
                    viewport=viewport,
                    include_consent=False,
                )

                consent_banner = page.locator("#fa-cookie-consent-banner")
                expect(consent_banner).to_be_visible(timeout=10000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                with page.expect_response(
                    lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    default_prevented = _dispatch_beforeinstallprompt(page)

                self.assertTrue(default_prevented)
                _wait_for_pwa_chunk_ready(page)

                # Banner must remain unmounted while #fa-cookie-consent-banner is visible.
                expect(consent_banner).to_be_visible(timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                page.evaluate(
                    """() => {
                        window.__faDialogChangeCount = 0;
                        window.addEventListener('footy:dialog-change', () => {
                            window.__faDialogChangeCount += 1;
                        });
                    }"""
                )
                page.locator("#fa-consent-accept").click()
                expect(consent_banner).to_have_count(0, timeout=5000)
                page.wait_for_function("() => window.__faDialogChangeCount >= 1", timeout=5000)
                expect(page.locator("#fa-pwa-banner-wrap")).to_be_visible(timeout=5000)
                self.assert_no_page_errors(guard, context=f"consent-banner-defer-{label}")

    def test_banner_install_prompt_rejection_shows_fallback_guidance_and_removes_banner(
        self,
    ) -> None:
        """Rejecting prompt() on #fa-pwa-btn-install removes banner and announces localized copy."""
        for locale, route in LOCALE_GAME_ROUTES:
            expected_guidance = LOCALIZED_FALLBACK_GUIDANCE[locale]
            for label, viewport in VIEWPORTS:
                with self.subTest(locale=locale, viewport=label):
                    page, guard = self._open_seeded_page(route, viewport=viewport)

                    with page.expect_response(
                        lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                        timeout=10000,
                    ):
                        default_prevented = _dispatch_beforeinstallprompt(page, reject_prompt=True)

                    self.assertTrue(default_prevented)
                    banner = page.locator("#fa-pwa-banner-wrap")
                    install_btn = page.locator("#fa-pwa-btn-install")
                    expect(banner).to_be_visible(timeout=5000)
                    expect(install_btn).to_be_visible(timeout=5000)

                    install_btn.click()

                    expect(banner).to_have_count(0, timeout=5000)
                    toast_item = page.locator("#fa-toast-container .fa-toast-item").filter(
                        has_text=expected_guidance
                    )
                    expect(toast_item.first).to_be_visible(timeout=5000)
                    expect(toast_item.first).to_have_text(expected_guidance, timeout=5000)

                    live_polite = page.locator("#fa-live-polite")
                    expect(live_polite).to_have_attribute("role", "status")
                    expect(live_polite).to_have_attribute("aria-live", "polite")
                    expect(live_polite).to_have_text(expected_guidance, timeout=5000)

                    prompt_calls = page.evaluate("() => window.__faTestPromptCalls")
                    self.assertEqual(prompt_calls, 1)
                    self.assert_no_page_errors(
                        guard, context=f"banner-prompt-rejection-{locale}-{label}"
                    )

    def test_settings_manual_install_prompt_rejection_localized_en_es_pt(self) -> None:
        """Rejecting prompt() on #fa-settings-install-btn shows localized EN/ES/PT fallback."""
        for locale, route in LOCALE_LOBBY_ROUTES:
            expected_guidance = LOCALIZED_FALLBACK_GUIDANCE[locale]
            for label, viewport in VIEWPORTS:
                with self.subTest(locale=locale, viewport=label):
                    page, guard = self._open_seeded_page(route, viewport=viewport)

                    settings_btn = page.locator("#fa-settings-btn")
                    expect(settings_btn).to_be_visible(timeout=10000)
                    settings_btn.click()

                    settings_modal = page.locator("#fa-settings-modal")
                    install_btn = page.locator("#fa-settings-install-btn")
                    expect(settings_modal).to_be_visible(timeout=10000)
                    expect(install_btn).to_be_visible(timeout=5000)

                    with page.expect_response(
                        lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                        timeout=10000,
                    ):
                        default_prevented = _dispatch_beforeinstallprompt(page, reject_prompt=True)

                    self.assertTrue(default_prevented)
                    _wait_for_pwa_chunk_ready(page)
                    expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)

                    install_btn.click()

                    toast_item = page.locator("#fa-toast-container .fa-toast-item").filter(
                        has_text=expected_guidance
                    )
                    expect(toast_item.first).to_be_visible(timeout=5000)
                    expect(toast_item.first).to_have_text(expected_guidance, timeout=5000)

                    live_polite = page.locator("#fa-live-polite")
                    expect(live_polite).to_have_attribute("role", "status")
                    expect(live_polite).to_have_attribute("aria-live", "polite")
                    expect(live_polite).to_have_text(expected_guidance, timeout=5000)

                    prompt_calls = page.evaluate("() => window.__faTestPromptCalls")
                    self.assertEqual(prompt_calls, 1)
                    self.assert_no_page_errors(
                        guard, context=f"settings-install-rejection-{locale}-{label}"
                    )


if __name__ == "__main__":
    unittest.main()
