"""Dedicated Playwright E2E suite for PWA install banner UX, modal deferral, iOS sheets, and lifecycle.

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
4. Mobile iOS install sheet (``#fa-pwa-ios-modal``) for emulated iOS Safari and
   Chrome-on-iOS (``CriOS``) user agents across EN, ES, and PT routes, lazy
   ``games/footy-i18n-modals.<lang>.min.js`` loading via ``ensurePwaI18n()``,
   localized browser-specific step copy, and focus restoration on Escape and
   ``#fa-pwa-ios-close``.
5. ``appinstalled`` teardown of ``#fa-pwa-banner-wrap`` and Settings CTA swap
   (``#fa-settings-install-btn`` -> ``#fa-settings-install-status``) both live
   while Settings is open and when opened after installation.
6. Standalone display mode (``(display-mode: standalone)``) suppression of
   ``#fa-pwa-banner-wrap`` and lazy ``pwa-*.js`` auto-loading, with Settings
   rendering ``#fa-settings-install-status``.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from typing import Any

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

LOCALE_SHELL_ROUTES: tuple[tuple[str, str], ...] = (
    ("en", "/about.html"),
    ("es", "/es/about.html"),
    ("pt", "/pt/about.html"),
)

IOS_SAFARI_USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
)
IOS_CHROME_USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1"
)
IOS_BROWSER_AGENTS: tuple[tuple[str, str], ...] = (
    ("safari", IOS_SAFARI_USER_AGENT),
    ("chrome", IOS_CHROME_USER_AGENT),
)

LOCALIZED_IOS_SHEET_COPY: dict[str, dict[str, str]] = {
    "en": {
        "title": "Install Playmaker",
        "desc": (
            "Install this app on your iPhone or iPad for the best fullscreen arcade experience:"
        ),
        "share": "Share",
        "safari_step1": "Safari's toolbar",
        "chrome_step1": "Chrome's address bar",
        "step2_add": "Add to Home Screen",
        "done": "Got It!",
    },
    "es": {
        "title": "Instalar Playmaker",
        "desc": (
            "Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:"
        ),
        "share": "Compartir",
        "safari_step1": "en la barra de Safari",
        "chrome_step1": "en la barra de Chrome",
        "step2_add": "Añadir a pantalla de inicio",
        "done": "¡Entendido!",
    },
    "pt": {
        "title": "Instalar Playmaker",
        "desc": "Instale este app no seu iPhone ou iPad para jogar em tela cheia:",
        "share": "Compartilhar",
        "safari_step1": "na barra do Safari",
        "chrome_step1": "na barra do Chrome",
        "step2_add": "Adicionar à Tela de Início",
        "done": "Entendi!",
    },
}

LOCALIZED_SETTINGS_INSTALLED_COPY: dict[str, dict[str, str]] = {
    "en": {
        "badge": "Installed",
        "desc": "Installed on your home screen.",
        "announce": "Playmaker installed.",
    },
    "es": {
        "badge": "Instalada",
        "desc": "Instalada en tu pantalla de inicio.",
        "announce": "Playmaker instalada.",
    },
    "pt": {
        "badge": "Instalado",
        "desc": "Instalado na sua tela inicial.",
        "announce": "Playmaker instalado.",
    },
}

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
    seed_auto_eligibility: bool = True,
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
    elif seed_auto_eligibility:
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


def _build_standalone_match_media_init_script() -> str:
    """Build an init script stubbing (display-mode: standalone) as active."""
    return """(() => {
  const nativeMatchMedia =
    typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;
  window.matchMedia = (query) => {
    if (typeof query === 'string' && query.replace(/\\s+/g, '') === '(display-mode:standalone)') {
      return {
        matches: true,
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
          return false;
        },
      };
    }
    return nativeMatchMedia
      ? nativeMatchMedia(query)
      : {
          matches: false,
          media: String(query || ''),
          onchange: null,
          addListener() {},
          removeListener() {},
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {
            return false;
          },
        };
  };
})();"""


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
        seed_auto_eligibility: bool = True,
        user_agent: str | None = None,
        standalone: bool = False,
        **context_kwargs: Any,
    ) -> tuple[Page, PageErrorGuard]:
        if user_agent is not None:
            context_kwargs["user_agent"] = user_agent
        page, guard = self.open_isolated_page(viewport=viewport, **context_kwargs)
        page.context.add_init_script(
            _build_storage_init_script(
                include_consent=include_consent,
                completed_today_top_transfers=completed_today_top_transfers,
                seed_auto_eligibility=seed_auto_eligibility,
            )
        )
        if standalone:
            page.context.add_init_script(_build_standalone_match_media_init_script())
        page.goto(self.url_for(route), wait_until="domcontentloaded")
        page.wait_for_function("() => Boolean(window.FootyUI)", timeout=10000)
        return page, guard

    def _assert_focus_restored_to_visible_control(self, page: Page, *, context: str) -> None:
        focus_info = page.evaluate(
            """() => {
                const el = document.activeElement;
                if (!el) return { exists: false };
                const rect = el.getBoundingClientRect();
                const style = window.getComputedStyle(el);
                return {
                    exists: true,
                    tag: el.tagName,
                    id: el.id || '',
                    isBody: el === document.body || el === document.documentElement,
                    isConnected: Boolean(el.isConnected),
                    visible:
                        style.display !== 'none' &&
                        style.visibility !== 'hidden' &&
                        rect.width > 0 &&
                        rect.height > 0,
                };
            }"""
        )
        self.assertTrue(
            focus_info.get("exists")
            and not focus_info.get("isBody")
            and focus_info.get("isConnected")
            and focus_info.get("visible"),
            f"[{context}] Expected focus to land on a connected visible control, got {focus_info}",
        )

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

    def test_ios_install_sheet_safari_and_chrome_localized_en_es_pt(self) -> None:
        """Settings install CTA opens localized #fa-pwa-ios-modal for iOS Safari & Chrome."""
        for locale, route in LOCALE_LOBBY_ROUTES:
            copy = LOCALIZED_IOS_SHEET_COPY[locale]
            for browser_name, ua in IOS_BROWSER_AGENTS:
                with self.subTest(locale=locale, ios_browser=browser_name):
                    page, guard = self._open_seeded_page(
                        route,
                        viewport=MOBILE_VIEWPORT,
                        seed_auto_eligibility=False,
                        user_agent=ua,
                    )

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
                        install_btn.click()

                    ios_modal = page.locator("#fa-pwa-ios-modal")
                    expect(settings_modal).to_be_hidden(timeout=5000)
                    expect(ios_modal).to_be_visible(timeout=5000)
                    expect(ios_modal).to_have_attribute("data-ios-browser", browser_name)
                    expect(ios_modal.locator("#fa-pwa-ios-title")).to_have_text(copy["title"])
                    expect(ios_modal.locator(".fa-pwa-ios-desc")).to_have_text(copy["desc"])

                    steps = ios_modal.locator(".fa-pwa-ios-step")
                    expect(steps).to_have_count(2)
                    expected_step1_post = (
                        copy["chrome_step1"] if browser_name == "chrome" else copy["safari_step1"]
                    )
                    expect(steps.nth(0)).to_contain_text(copy["share"])
                    expect(steps.nth(0)).to_contain_text(expected_step1_post)
                    expect(steps.nth(1)).to_contain_text(copy["step2_add"])
                    expect(ios_modal.locator("#fa-pwa-ios-done")).to_have_text(copy["done"])

                    # Closing with Escape removes the modal and restores focus to a visible control.
                    page.keyboard.press("Escape")
                    expect(ios_modal).to_have_count(0, timeout=5000)
                    self._assert_focus_restored_to_visible_control(
                        page, context=f"ios-sheet-escape-{locale}-{browser_name}"
                    )

                    # Reopen via Settings and verify #fa-pwa-ios-close also removes & restores focus.
                    settings_btn.click()
                    expect(settings_modal).to_be_visible(timeout=5000)
                    install_btn.click()
                    expect(ios_modal).to_be_visible(timeout=5000)

                    ios_modal.locator("#fa-pwa-ios-close").click()
                    expect(ios_modal).to_have_count(0, timeout=5000)
                    self._assert_focus_restored_to_visible_control(
                        page, context=f"ios-sheet-close-btn-{locale}-{browser_name}"
                    )
                    self.assert_no_page_errors(
                        guard, context=f"ios-install-sheet-{locale}-{browser_name}"
                    )

    def test_ios_install_sheet_lazy_loads_modal_translations_en_es_pt(self) -> None:
        """ensurePwaI18n() lazy-loads footy-i18n-modals.<lang>.min.js (HTTP 200) on shell routes."""
        for locale, route in LOCALE_SHELL_ROUTES:
            copy = LOCALIZED_IOS_SHEET_COPY[locale]
            expected_modals_chunk = f"footy-i18n-modals.{locale}.min.js"
            with self.subTest(locale=locale):
                page, guard = self._open_seeded_page(
                    route,
                    viewport=MOBILE_VIEWPORT,
                    seed_auto_eligibility=False,
                    user_agent=IOS_SAFARI_USER_AGENT,
                )

                has_modal_keys_before = page.evaluate(
                    """(lang) => Boolean(
                        window.FootyI18n &&
                        window.FootyI18n.TRANSLATIONS &&
                        window.FootyI18n.TRANSLATIONS[lang] &&
                        window.FootyI18n.TRANSLATIONS[lang].pwa_ios_desc
                    )""",
                    locale,
                )
                self.assertFalse(
                    has_modal_keys_before,
                    f"[{locale}] Shell route should not eagerly load pwa_ios_desc before modal open",
                )

                with (
                    page.expect_response(
                        lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                        timeout=10000,
                    ),
                    page.expect_response(
                        lambda resp, chunk=expected_modals_chunk: (
                            chunk in resp.url and resp.status == 200
                        ),
                        timeout=10000,
                    ),
                ):
                    result = page.evaluate(
                        "() => window.FootyUI.triggerManualPWAInstall({ entrySource: 'settings_install_row' })"
                    )

                self.assertEqual(result.get("status"), "ios_sheet")

                ios_modal = page.locator("#fa-pwa-ios-modal")
                expect(ios_modal).to_be_visible(timeout=5000)
                expect(ios_modal).to_have_attribute("data-ios-browser", "safari")
                expect(ios_modal.locator("#fa-pwa-ios-title")).to_have_text(copy["title"])
                expect(ios_modal.locator(".fa-pwa-ios-desc")).to_have_text(copy["desc"])
                steps = ios_modal.locator(".fa-pwa-ios-step")
                expect(steps.nth(0)).to_contain_text(copy["share"])
                expect(steps.nth(0)).to_contain_text(copy["safari_step1"])
                expect(steps.nth(1)).to_contain_text(copy["step2_add"])

                ios_modal.locator("#fa-pwa-ios-close").click()
                expect(ios_modal).to_have_count(0, timeout=5000)
                self._assert_focus_restored_to_visible_control(
                    page, context=f"ios-lazy-i18n-close-{locale}"
                )
                self.assert_no_page_errors(guard, context=f"ios-lazy-i18n-{locale}")

    def test_appinstalled_removes_banner_and_updates_settings_cta_desktop_and_mobile(
        self,
    ) -> None:
        """appinstalled removes #fa-pwa-banner-wrap and swaps Settings CTA both live and post-install."""
        en_copy = LOCALIZED_SETTINGS_INSTALLED_COPY["en"]
        for label, viewport in VIEWPORTS:
            with self.subTest(scenario="banner-teardown-and-post-install-settings", viewport=label):
                page, guard = self._open_seeded_page("/index.html", viewport=viewport)

                with page.expect_response(
                    lambda resp: "/games/chunks/pwa-" in resp.url and resp.status == 200,
                    timeout=10000,
                ):
                    default_prevented = _dispatch_beforeinstallprompt(page)

                self.assertTrue(default_prevented)
                banner = page.locator("#fa-pwa-banner-wrap")
                expect(banner).to_be_visible(timeout=5000)

                page.evaluate("() => window.dispatchEvent(new Event('appinstalled'))")
                expect(banner).to_have_count(0, timeout=5000)

                install_state = page.evaluate("() => window.FootyUI.getPWAInstallState()")
                self.assertTrue(install_state.get("installed"))
                self.assertFalse(install_state.get("canPrompt"))

                settings_btn = page.locator("#fa-settings-btn")
                expect(settings_btn).to_be_visible(timeout=10000)
                settings_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                expect(settings_modal).to_be_visible(timeout=10000)
                expect(page.locator("#fa-settings-install-row")).to_have_attribute(
                    "data-install-state", "installed"
                )
                expect(page.locator("#fa-settings-install-btn")).to_have_count(0)
                install_status = page.locator("#fa-settings-install-status")
                expect(install_status).to_be_visible(timeout=5000)
                expect(install_status).to_have_attribute("role", "status")
                expect(install_status).to_contain_text(en_copy["badge"])
                expect(page.locator("#fa-setting-install-desc")).to_have_text(en_copy["desc"])
                self.assert_no_page_errors(guard, context=f"appinstalled-teardown-{label}")

            with self.subTest(scenario="live-settings-swap-on-appinstalled", viewport=label):
                page, guard = self._open_seeded_page("/index.html", viewport=viewport)

                settings_btn = page.locator("#fa-settings-btn")
                expect(settings_btn).to_be_visible(timeout=10000)
                settings_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                expect(settings_modal).to_be_visible(timeout=10000)
                expect(page.locator("#fa-settings-install-row")).to_have_attribute(
                    "data-install-state", "installable"
                )
                expect(page.locator("#fa-settings-install-btn")).to_be_visible(timeout=5000)
                expect(page.locator("#fa-settings-install-status")).to_have_count(0)

                page.evaluate("() => window.dispatchEvent(new Event('appinstalled'))")

                expect(page.locator("#fa-settings-install-row")).to_have_attribute(
                    "data-install-state", "installed", timeout=5000
                )
                expect(page.locator("#fa-settings-install-btn")).to_have_count(0, timeout=5000)
                install_status = page.locator("#fa-settings-install-status")
                expect(install_status).to_be_visible(timeout=5000)
                expect(install_status).to_have_attribute("role", "status")
                expect(install_status).to_contain_text(en_copy["badge"])
                expect(page.locator("#fa-setting-install-desc")).to_have_text(en_copy["desc"])
                expect(page.locator("#fa-live-polite")).to_have_text(
                    en_copy["announce"], timeout=5000
                )
                self.assert_no_page_errors(guard, context=f"appinstalled-live-settings-{label}")

    def test_standalone_mode_suppresses_pwa_banner_and_shows_installed_settings_status(
        self,
    ) -> None:
        """(display-mode: standalone) suppresses #fa-pwa-banner-wrap, pwa-*.js auto-load, and Settings CTA."""
        en_copy = LOCALIZED_SETTINGS_INSTALLED_COPY["en"]
        for label, viewport in VIEWPORTS:
            with self.subTest(viewport=label):
                page, guard = self._open_seeded_page(
                    "/index.html",
                    viewport=viewport,
                    standalone=True,
                )

                standalone_active = page.evaluate(
                    "() => Boolean(window.matchMedia('(display-mode: standalone)').matches)"
                )
                self.assertTrue(standalone_active)

                default_prevented = _dispatch_beforeinstallprompt(page)
                self.assertTrue(default_prevented)

                # Wait briefly to confirm _canPwaAuto() suppresses both chunk load and banner mount.
                page.wait_for_timeout(400)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)
                pwa_loaded = page.evaluate(
                    """() => performance
                        .getEntriesByType('resource')
                        .some((r) => /\\/games\\/chunks\\/pwa-[^/]+\\.js/.test(r.name))"""
                )
                self.assertFalse(
                    pwa_loaded,
                    f"[{label}] pwa-*.js should not auto-load in standalone display mode",
                )

                settings_btn = page.locator("#fa-settings-btn")
                expect(settings_btn).to_be_visible(timeout=10000)
                settings_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                expect(settings_modal).to_be_visible(timeout=10000)
                expect(page.locator("#fa-settings-install-row")).to_have_attribute(
                    "data-install-state", "installed"
                )
                expect(page.locator("#fa-settings-install-btn")).to_have_count(0)
                install_status = page.locator("#fa-settings-install-status")
                expect(install_status).to_be_visible(timeout=5000)
                expect(install_status).to_have_attribute("role", "status")
                expect(install_status).to_contain_text(en_copy["badge"])
                expect(page.locator("#fa-setting-install-desc")).to_have_text(en_copy["desc"])

                # Confirm banner remains absent after closing Settings in standalone mode.
                page.locator("#fa-settings-close-btn").click()
                expect(settings_modal).to_be_hidden(timeout=5000)
                page.wait_for_timeout(350)
                expect(page.locator("#fa-pwa-banner-wrap")).to_have_count(0)
                self.assert_no_page_errors(guard, context=f"standalone-suppression-{label}")


if __name__ == "__main__":
    unittest.main()
