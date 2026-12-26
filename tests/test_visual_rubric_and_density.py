#!/usr/bin/env python3
"""
tests/test_visual_rubric_and_density.py
=======================================
Playwright visual rubric, mobile fold, touch-target density, and Editorial
design token gate across all 26 English and Spanish Playmaker routes.

When ``VISUAL_RUBRIC_ARTIFACT_DIR`` is set in the environment, captures
viewport-clipped mobile (390x844) and desktop (1280x800) PNG screenshots for
every audited route plus ``summary.json`` before running assertions so CI
always uploads diagnostic visual artifacts even on failure.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
import unittest
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

from tests._playwright_e2e_helpers import (
    LocalStaticServer,
    assert_valid_png_bytes,
    install_external_route_blocker,
    open_guarded_page,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
BASELINE_PATH = REPO_ROOT / "tests" / "visual_rubric_baseline.json"

MOBILE_VIEWPORT = {"width": 390, "height": 844}
NARROW_VIEWPORT = {"width": 320, "height": 568}
DESKTOP_VIEWPORT = {"width": 1280, "height": 800}

GAME_MODES: tuple[str, ...] = (
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "passport_fc",
    "played_with",
    "linem_up",
    "teammates",
    "this_and_that",
    "anyone_but",
    "more_or_less",
)

LOBBY_ROUTES: tuple[str, ...] = ("/", "/es/")
GAME_ROUTES: tuple[str, ...] = tuple(
    [f"/games/{mode}.html" for mode in GAME_MODES]
    + [f"/es/games/{mode}.html" for mode in GAME_MODES]
)
ALL_ROUTES: tuple[str, ...] = LOBBY_ROUTES + GAME_ROUTES

EDITORIAL_REPRESENTATIVE_ROUTES: tuple[str, ...] = (
    "/",
    "/es/",
    "/games/top_transfers.html",
    "/games/more_or_less.html",
    "/games/passport_fc.html",
)

_DISMISS_HTP_JS = """() => {
    const modal = document.getElementById('how-to-play-modal');
    if (modal && !modal.classList.contains('hidden')) {
        const closeBtn =
            document.getElementById('close-how-to-play-btn') ||
            document.getElementById('close-how-to-play-btn2') ||
            modal.querySelector('button');
        if (closeBtn) {
            closeBtn.click();
        }
    }
}"""

_INSTALL_CLS_OBSERVER_JS = """() => {
    window.__faClsTotal = 0;
    window.__faClsSources = [];
    if (typeof PerformanceObserver === 'undefined') return;
    try {
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                if (entry.hadRecentInput) continue;
                window.__faClsTotal += entry.value;
                const srcs = (entry.sources || [])
                    .map((s) => {
                        const n = s && s.node;
                        if (!n || !n.tagName) return '';
                        const tag = n.tagName.toLowerCase();
                        return n.id ? `${tag}#${n.id}` : tag;
                    })
                    .filter(Boolean);
                if (srcs.length) {
                    window.__faClsSources.push({
                        value: Math.round(entry.value * 10000) / 10000,
                        sources: srcs.slice(0, 3),
                    });
                }
            }
        }).observe({ type: 'layout-shift', buffered: true });
    } catch (_) {}
}"""

_READ_CLS_JS = """() => new Promise((resolve) => {
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            const total = Number(window.__faClsTotal || 0);
            const entries = Array.isArray(window.__faClsSources) ? window.__faClsSources : [];
            const topSources = entries
                .slice()
                .sort((a, b) => b.value - a.value)
                .slice(0, 3);
            resolve({
                cls: Math.round(total * 10000) / 10000,
                sources: topSources,
            });
        });
    });
})"""

_MEASURE_MOBILE_JS = """(params) => {
    const { isLobby, foldHeight, minTouchPx } = params;
    const scrollWidth = document.documentElement.scrollWidth;
    const clientWidth = document.documentElement.clientWidth;

    let fold = {};
    if (isLobby) {
        const grid = document.getElementById('games-grid');
        const gridRect = grid ? grid.getBoundingClientRect() : null;
        const cards = grid
            ? Array.from(grid.children).map((el) => el.getBoundingClientRect())
            : [];
        const visibleCards = cards.filter((r) => r.width > 0 && r.height > 0);
        const fullCardsAbove = visibleCards.filter((r) => r.bottom <= foldHeight).length;
        const cardHeadersAbove = visibleCards.filter(
            (r) => r.top < foldHeight && r.top + Math.min(r.height, 80) <= foldHeight
        ).length;
        fold = {
            kind: 'lobby',
            gridTop: gridRect ? Math.round(gridRect.top * 10) / 10 : null,
            stackedChromeHeight: gridRect ? Math.max(0, Math.round(gridRect.top * 10) / 10) : null,
            fullCardsAbove,
            cardHeadersAbove,
        };
    } else {
        const primarySelectors = [
            '#guess-input',
            '#btn-more',
            '#btn-less',
            '#fa-guess-panel input',
            '#fa-guess-panel button',
            '#fa-guess-panel [role="button"]',
        ];
        let primaryControl = null;
        for (const selector of primarySelectors) {
            const el = document.querySelector(selector);
            if (!el) continue;
            if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
                primaryControl = {
                    selector,
                    top: Math.round(r.top * 10) / 10,
                    bottom: Math.round(r.bottom * 10) / 10,
                    width: Math.round(r.width * 10) / 10,
                    height: Math.round(r.height * 10) / 10,
                };
                break;
            }
        }
        fold = {
            kind: 'game',
            primaryControl,
        };
    }

    const describeEl = (el) => {
        if (el.id) return '#' + el.id;
        const tag = el.tagName.toLowerCase();
        const cls =
            typeof el.className === 'string'
                ? el.className
                      .trim()
                      .split(/\\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .join('.')
                : '';
        const text = (el.getAttribute('aria-label') || el.textContent || '')
            .trim()
            .replace(/\\s+/g, ' ')
            .slice(0, 24);
        const base = cls ? `${tag}.${cls}` : tag;
        return text ? `${base}("${text}")` : base;
    };

    const findHorizontalScrollContainer = (el) => {
        let cur = el.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
            const st = getComputedStyle(cur);
            if (
                (st.overflowX === 'auto' || st.overflowX === 'scroll') &&
                cur.scrollWidth > cur.clientWidth + 1
            ) {
                return cur;
            }
            cur = cur.parentElement;
        }
        return null;
    };

    const interactiveNodes = Array.from(
        document.querySelectorAll('button, a, input, [role="button"]')
    );
    const undersizedTargets = [];
    const clippedControls = [];
    const visibleControls = [];
    let aboveFoldInteractiveCount = 0;

    for (const el of interactiveNodes) {
        if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
        if (el.matches('a.fa-skip-link') && document.activeElement !== el) continue;
        if (el.classList.contains('fa-sr-only') || el.classList.contains('sr-only')) continue;
        const st = getComputedStyle(el);
        if (
            st.display === 'none' ||
            st.visibility === 'hidden' ||
            parseFloat(st.opacity || '1') === 0
        ) {
            continue;
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.top >= foldHeight || r.bottom <= 0) continue;
        aboveFoldInteractiveCount += 1;
        const selector = describeEl(el);
        visibleControls.push({ el, selector, rect: r });

        if (r.width < minTouchPx - 0.5 || r.height < minTouchPx - 0.5) {
            undersizedTargets.push({
                selector,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                top: Math.round(r.top * 10) / 10,
            });
        }

        const scrollParent = findHorizontalScrollContainer(el);
        const boundsRect = scrollParent ? scrollParent.getBoundingClientRect() : r;
        if (boundsRect.left < -1 || boundsRect.right > clientWidth + 1) {
            clippedControls.push({
                selector,
                left: Math.round(boundsRect.left * 10) / 10,
                right: Math.round(boundsRect.right * 10) / 10,
                viewportWidth: clientWidth,
            });
        }
    }

    const hitboxOverlaps = [];
    for (let i = 0; i < visibleControls.length; i++) {
        const a = visibleControls[i];
        for (let j = i + 1; j < visibleControls.length; j++) {
            const b = visibleControls[j];
            if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
            const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
            const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
            if (overlapX > 1 && overlapY > 1) {
                hitboxOverlaps.push({
                    first: a.selector,
                    second: b.selector,
                    overlapX: Math.round(overlapX * 10) / 10,
                    overlapY: Math.round(overlapY * 10) / 10,
                });
            }
        }
    }

    return {
        scrollWidth,
        clientWidth,
        overflowPx: Math.max(0, scrollWidth - clientWidth),
        fold,
        aboveFoldInteractiveCount,
        undersizedCount: undersizedTargets.length,
        undersizedTargets,
        hitboxOverlaps,
        clippedControls,
    };
}"""

_MEASURE_OVERLAY_JS = """(params) => {
    const { containerSelector, extraSelectors, minTouchPx } = params;
    const container = document.querySelector(containerSelector);
    if (!container) {
        return {
            found: false,
            controlCount: 0,
            undersizedCount: 0,
            undersizedTargets: [],
            hitboxOverlaps: [],
            clippedControls: [],
        };
    }

    const clientWidth = document.documentElement.clientWidth;
    const describeEl = (el) => {
        if (el.id) return '#' + el.id;
        const tag = el.tagName.toLowerCase();
        const cls =
            typeof el.className === 'string'
                ? el.className
                      .trim()
                      .split(/\\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .join('.')
                : '';
        const text = (el.getAttribute('aria-label') || el.textContent || '')
            .trim()
            .replace(/\\s+/g, ' ')
            .slice(0, 24);
        const base = cls ? `${tag}.${cls}` : tag;
        return text ? `${base}("${text}")` : base;
    };

    const rawNodes = Array.from(
        container.querySelectorAll(
            'button, a, input, textarea, select, [role="button"], [role="switch"], [role="option"], .fa-dropdown-row'
        )
    );
    for (const sel of extraSelectors || []) {
        for (const extra of Array.from(document.querySelectorAll(sel))) {
            rawNodes.push(extra);
        }
    }

    const seenTargets = new Set();
    const visibleControls = [];
    const undersizedTargets = [];
    const clippedControls = [];

    for (const rawEl of rawNodes) {
        if (rawEl.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
        if (rawEl.classList.contains('fa-sr-only') || rawEl.classList.contains('sr-only')) continue;

        let targetEl = rawEl;
        if (
            rawEl.tagName === 'INPUT' &&
            (rawEl.type === 'radio' || rawEl.type === 'checkbox') &&
            rawEl.closest('label')
        ) {
            targetEl = rawEl.closest('label');
        }
        if (seenTargets.has(targetEl)) continue;
        seenTargets.add(targetEl);

        const st = getComputedStyle(targetEl);
        if (
            st.display === 'none' ||
            st.visibility === 'hidden' ||
            parseFloat(st.opacity || '1') === 0
        ) {
            continue;
        }
        const r = targetEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;

        const selector = describeEl(targetEl);
        visibleControls.push({ el: targetEl, selector, rect: r });

        if (r.width < minTouchPx - 0.5 || r.height < minTouchPx - 0.5) {
            undersizedTargets.push({
                selector,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                top: Math.round(r.top * 10) / 10,
            });
        }
        if (r.left < -1 || r.right > clientWidth + 1) {
            clippedControls.push({
                selector,
                left: Math.round(r.left * 10) / 10,
                right: Math.round(r.right * 10) / 10,
                viewportWidth: clientWidth,
            });
        }
    }

    const hitboxOverlaps = [];
    for (let i = 0; i < visibleControls.length; i++) {
        const a = visibleControls[i];
        for (let j = i + 1; j < visibleControls.length; j++) {
            const b = visibleControls[j];
            if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
            const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
            const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
            if (overlapX > 1 && overlapY > 1) {
                hitboxOverlaps.push({
                    first: a.selector,
                    second: b.selector,
                    overlapX: Math.round(overlapX * 10) / 10,
                    overlapY: Math.round(overlapY * 10) / 10,
                });
            }
        }
    }

    return {
        found: true,
        controlCount: visibleControls.length,
        undersizedCount: undersizedTargets.length,
        undersizedTargets,
        hitboxOverlaps,
        clippedControls,
    };
}"""

_MEASURE_EDITORIAL_JS = """async (themeMode) => {
    await document.fonts.ready;
    const isDark = themeMode === 'dark';
    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    const bodyStyle = getComputedStyle(document.body);
    const h1 =
        document.querySelector('h1:not(.sr-only):not(.fa-sr-only)') ||
        document.querySelector('.font-headline') ||
        document.querySelector('h1');
    const h1Style = h1 ? getComputedStyle(h1) : null;

    const cardSelectors = [
        '.glass-card',
        '.bg-surface',
        '.fa-card',
        '.game-card',
        '.fa-suggestion-card',
        '#games-grid > *',
        '#fa-guess-panel',
        'main section',
        'main > div',
    ];
    let card = null;
    let cardStyle = null;
    for (const sel of cardSelectors) {
        const candidates = Array.from(document.querySelectorAll(sel));
        for (const el of candidates) {
            if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') continue;
            if (!card) {
                card = el;
                cardStyle = st;
            }
            if (st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)' && st.backgroundColor !== 'transparent') {
                card = el;
                cardStyle = st;
                break;
            }
        }
        if (cardStyle && cardStyle.backgroundColor && cardStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' && cardStyle.backgroundColor !== 'transparent') {
            break;
        }
    }

    const rootVars = {};
    const stylesheetFontFaces = new Set();
    for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try {
            rules = sheet.cssRules;
        } catch (_err) {
            continue;
        }
        for (const rule of Array.from(rules || [])) {
            if (rule.type === 5 && rule.style) {
                const fam = String(rule.style.getPropertyValue('font-family') || '')
                    .trim()
                    .replace(/^["']|["']$/g, '')
                    .toLowerCase();
                if (fam) stylesheetFontFaces.add(fam);
            }
            if (rule.selectorText && rule.selectorText.includes(':root') && rule.style) {
                for (let i = 0; i < rule.style.length; i++) {
                    const prop = rule.style[i];
                    if (prop.startsWith('--')) {
                        const val = rootStyle.getPropertyValue(prop).trim();
                        if (val) rootVars[prop] = val;
                    }
                }
            }
        }
    }

    const neonSubstrings = ['#39ff14', '#00ff87', 'rgb(57, 255, 20)', 'rgb(0, 255, 135)'];
    const neonRootVars = [];
    const neonElements = [];
    if (!isDark) {
        for (const [prop, val] of Object.entries(rootVars)) {
            const lowered = val.toLowerCase();
            if (neonSubstrings.some((tok) => lowered.includes(tok))) {
                neonRootVars.push(`${prop}: ${val}`);
            }
        }
        neonRootVars.sort();

        const styleProps = [
            'color',
            'backgroundColor',
            'borderTopColor',
            'borderBottomColor',
            'borderLeftColor',
            'borderRightColor',
            'outlineColor',
            'boxShadow',
        ];
        for (const el of Array.from(document.querySelectorAll('body, body *'))) {
            if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') continue;
            for (const prop of styleProps) {
                const val = String(st[prop] || '').toLowerCase();
                if (val.includes('rgb(57, 255, 20)') || val.includes('rgb(0, 255, 135)')) {
                    const selector = el.id
                        ? '#' + el.id
                        : el.tagName.toLowerCase() +
                          (typeof el.className === 'string' && el.className.trim()
                              ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
                              : '');
                    neonElements.push({ selector, prop, value: val });
                    break;
                }
            }
        }
    }

    const fontFaces = Array.from(document.fonts).map((face) => ({
        family: String(face.family || '').replace(/^["']|["']$/g, ''),
        status: String(face.status || ''),
    }));
    const loadedFonts = Array.from(
        new Set(fontFaces.filter((f) => f.status === 'loaded').map((f) => f.family))
    ).sort();
    const declaredFonts = Array.from(new Set(fontFaces.map((f) => f.family))).sort();

    const hasFontFace = (primary, fallback) =>
        loadedFonts.some((f) => f.toLowerCase() === primary) ||
        declaredFonts.some((f) => f.toLowerCase() === primary || f.toLowerCase() === fallback) ||
        stylesheetFontFaces.has(primary) ||
        stylesheetFontFaces.has(fallback);

    const allVarValues = Object.values(rootVars).map((v) => v.toLowerCase());
    const hasToken = (hexVal, rgbVal) =>
        allVarValues.some((v) => v.includes(hexVal) || v.includes(rgbVal));

    const h1Font = h1Style ? h1Style.fontFamily : '';
    const bodyFont = bodyStyle.fontFamily || '';
    const h1FontOk =
        h1Font.toLowerCase().includes('barlow condensed') &&
        hasFontFace('barlow condensed', 'barlow condensed fallback');
    const bodyFontOk =
        bodyFont.toLowerCase().includes('plus jakarta sans') &&
        hasFontFace('plus jakarta sans', 'plus jakarta sans fallback');
    const overflowPx = Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
    );

    const checks = isDark
        ? {
              data_theme_dark: root.getAttribute('data-theme') === 'dark',
              background_0f172a: bodyStyle.backgroundColor === 'rgb(15, 23, 42)',
              body_ink_f8fafc: bodyStyle.color === 'rgb(248, 250, 252)',
              h1_barlow_condensed: h1FontOk,
              body_plus_jakarta_sans: bodyFontOk,
              zero_horizontal_overflow: overflowPx === 0,
          }
        : {
              background_f8fafc: bodyStyle.backgroundColor === 'rgb(248, 250, 252)',
              surface_ffffff: Boolean(cardStyle && cardStyle.backgroundColor === 'rgb(255, 255, 255)'),
              body_ink_0f172a: bodyStyle.color === 'rgb(15, 23, 42)',
              primary_emerald_059669: hasToken('#059669', 'rgb(5, 150, 105)'),
              accent_amber_editorial:
                  hasToken('#92400e', 'rgb(180, 83, 9)') ||
                  allVarValues.some((v) => v.includes('180, 83, 9')),
              error_ef4444: hasToken('#ef4444', 'rgb(239, 68, 68)'),
              h1_barlow_condensed: h1FontOk,
              body_plus_jakarta_sans: bodyFontOk,
              zero_neon_leaks: neonRootVars.length === 0 && neonElements.length === 0,
              no_forced_dark_theme:
                  root.getAttribute('data-theme') !== 'dark' && !root.classList.contains('dark'),
          };
    const score = Object.values(checks).filter(Boolean).length;

    return {
        dataTheme: root.getAttribute('data-theme'),
        hasDarkClass: root.classList.contains('dark'),
        bodyBg: bodyStyle.backgroundColor,
        bodyColor: bodyStyle.color,
        cardBg: cardStyle ? cardStyle.backgroundColor : null,
        h1Font,
        bodyFont,
        loadedFonts,
        overflowPx,
        checks,
        score,
        maxScore: Object.keys(checks).length,
        neonRootVars,
        neonElementCount: neonElements.length,
        neonElements: neonElements.slice(0, 15),
    };
}"""


def route_to_slug(route: str) -> str:
    """Convert a route path such as ``/es/games/top_transfers.html`` to a safe filename slug."""
    if route == "/":
        return "en_lobby"
    if route == "/es/":
        return "es_lobby"
    cleaned = route.strip("/").removesuffix(".html").replace("/", "_")
    return cleaned if cleaned.startswith("es_") else f"en_{cleaned}"


def load_baseline(path: Path = BASELINE_PATH) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def evaluate_horizontal_overflow(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for any route overflowing 390x844 or 320x568."""
    failures: list[str] = []
    overflow_routes: list[str] = []
    for route, metrics in routes_data.items():
        score_failures = []
        ov390 = int(metrics["overflow_390_px"])
        ov320 = int(metrics["overflow_320_px"])
        if ov390 > 0 or ov320 > 0:
            overflow_routes.append(route)
            score_failures.append(
                f"{route}: horizontal overflow detected "
                f"(390x844 overflow={ov390}px, 320x568 overflow={ov320}px)"
            )
        failures.extend(score_failures)
    max_allowed = int(baseline["horizontal_overflow"]["max_overflow_routes"])
    if len(overflow_routes) <= max_allowed:
        return []
    return failures


def evaluate_narrow_viewport_clipping(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for visible controls clipped past 320x568 viewport edges."""
    max_clipped = int(baseline["horizontal_overflow"].get("max_clipped_controls_320", 0))
    failures: list[str] = []
    for route, metrics in routes_data.items():
        clipped = metrics.get("clipped_320_controls", [])
        if len(clipped) > max_clipped:
            sample = ", ".join(
                f"{item['selector']} (left={item['left']}px, right={item['right']}px, vw={item['viewportWidth']}px)"
                for item in clipped[:5]
            )
            failures.append(
                f"{route}: {len(clipped)} control(s) clipped at 320x568 "
                f"(baseline cap {max_clipped}); sample: {sample}"
            )
    return failures


def evaluate_hitbox_overlaps(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for pairwise hitbox overlaps among visible interactive controls."""
    max_overlaps = int(baseline["touch_targets"].get("max_hitbox_overlaps", 0))
    failures: list[str] = []
    for route, metrics in routes_data.items():
        for vp_label, key in (
            ("390x844", "hitbox_overlaps_390"),
            ("320x568", "hitbox_overlaps_320"),
        ):
            overlaps = metrics.get(key, [])
            if len(overlaps) > max_overlaps:
                sample = ", ".join(
                    f"{item['first']} <-> {item['second']} "
                    f"(overlap {item['overlapX']}x{item['overlapY']}px)"
                    for item in overlaps[:5]
                )
                failures.append(
                    f"{route} [{vp_label}]: {len(overlaps)} interactive hitbox overlap(s) "
                    f"(baseline cap {max_overlaps}); sample: {sample}"
                )
    return failures


def evaluate_interactive_overlays(
    overlays_data: dict[str, dict[str, dict[str, Any]]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for undersized controls, overlaps, or clipping inside open overlays."""
    cfg = baseline.get("interactive_overlays", {})
    min_px = int(cfg.get("min_size_px", 44))
    max_undersized = int(cfg.get("max_undersized", 0))
    max_overlaps = int(cfg.get("max_overlaps", 0))
    max_clipped = int(cfg.get("max_clipped", 0))
    failures: list[str] = []

    for overlay_name, viewports in overlays_data.items():
        for vp_label, metrics in viewports.items():
            if not metrics.get("found", False):
                failures.append(f"{overlay_name} [{vp_label}]: overlay container not found")
                continue
            if int(metrics.get("controlCount", 0)) <= 0:
                failures.append(
                    f"{overlay_name} [{vp_label}]: no visible interactive controls measured"
                )
                continue

            undersized = metrics.get("undersizedTargets", [])
            if len(undersized) > max_undersized:
                sample = ", ".join(
                    f"{item['selector']} ({item['width']}x{item['height']}px @ y={item['top']}px)"
                    for item in undersized[:5]
                )
                failures.append(
                    f"{overlay_name} [{vp_label}]: {len(undersized)} overlay control(s) below "
                    f"{min_px}x{min_px}px (cap {max_undersized}); sample: {sample}"
                )

            overlaps = metrics.get("hitboxOverlaps", [])
            if len(overlaps) > max_overlaps:
                sample = ", ".join(
                    f"{item['first']} <-> {item['second']} "
                    f"(overlap {item['overlapX']}x{item['overlapY']}px)"
                    for item in overlaps[:5]
                )
                failures.append(
                    f"{overlay_name} [{vp_label}]: {len(overlaps)} overlay hitbox overlap(s) "
                    f"(cap {max_overlaps}); sample: {sample}"
                )

            clipped = metrics.get("clippedControls", [])
            if len(clipped) > max_clipped:
                sample = ", ".join(
                    f"{item['selector']} (left={item['left']}px, right={item['right']}px, vw={item['viewportWidth']}px)"
                    for item in clipped[:5]
                )
                failures.append(
                    f"{overlay_name} [{vp_label}]: {len(clipped)} clipped overlay control(s) "
                    f"(cap {max_clipped}); sample: {sample}"
                )
    return failures


def evaluate_above_the_fold(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for lobby or game above-the-fold regressions."""
    cfg = baseline["above_the_fold"]
    fold_height = float(cfg["fold_height_px"])
    lobby_max_grid_top = float(cfg["lobby_max_grid_top_px"])
    allowed_below = cfg.get("allowed_below_fold_routes", {})
    max_below_routes = int(cfg["max_below_fold_routes"])

    failures: list[str] = []
    below_fold_routes: list[str] = []

    for route, metrics in routes_data.items():
        fold = metrics["fold"]
        if fold["kind"] == "lobby":
            grid_top = fold.get("gridTop")
            full_cards = int(fold.get("fullCardsAbove", 0))
            headers_above = int(fold.get("cardHeadersAbove", 0))
            if grid_top is None:
                failures.append(f"{route}: missing #games-grid on lobby route")
            elif float(grid_top) > lobby_max_grid_top:
                failures.append(
                    f"{route}: #games-grid starts too low at y={grid_top}px "
                    f"(max allowed {lobby_max_grid_top}px)"
                )
            if full_cards < 1 and headers_above < 2:
                failures.append(
                    f"{route}: lobby #games-grid has insufficient cards above {fold_height}px "
                    f"(fullCardsAbove={full_cards}, cardHeadersAbove={headers_above})"
                )
        else:
            primary = fold.get("primaryControl")
            if primary is None:
                failures.append(f"{route}: no visible primary gameplay control found")
                continue
            bottom = float(primary["bottom"])
            selector = primary["selector"]
            if bottom > fold_height:
                below_fold_routes.append(route)
                if route not in allowed_below:
                    failures.append(
                        f"{route}: primary control {selector} is below the fold at "
                        f"bottom={bottom}px (max {fold_height}px)"
                    )
                elif bottom > float(allowed_below[route]):
                    failures.append(
                        f"{route}: primary control {selector} regressed further below the fold "
                        f"at bottom={bottom}px (baseline cap {allowed_below[route]}px)"
                    )

    if len(below_fold_routes) > max_below_routes:
        failures.append(
            f"Below-the-fold route count regressed: {len(below_fold_routes)} > "
            f"baseline cap {max_below_routes} ({below_fold_routes})"
        )
    return failures


def evaluate_touch_targets(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for above-the-fold touch target regressions."""
    cfg = baseline["touch_targets"]
    min_px = int(cfg["min_size_px"])
    max_total = int(cfg["max_total_undersized"])
    per_route_caps: dict[str, int] = cfg.get("per_route_max_undersized", {})

    failures: list[str] = []
    total_undersized = 0

    for route, metrics in routes_data.items():
        count = int(metrics["undersized_count"])
        total_undersized += count
        cap = int(per_route_caps.get(route, 0))
        if count > cap:
            sample = ", ".join(
                f"{item['selector']} ({item['width']}x{item['height']}px @ y={item['top']}px)"
                for item in metrics.get("undersized_targets", [])[:5]
            )
            failures.append(
                f"{route}: {count} above-the-fold interactive element(s) below "
                f"{min_px}x{min_px}px (baseline cap {cap}); sample: {sample}"
            )

    if total_undersized > max_total:
        failures.append(
            f"Total undersized above-the-fold touch targets regressed: "
            f"{total_undersized} > baseline cap {max_total}"
        )
    return failures


def evaluate_editorial_design(
    editorial_data: dict[str, dict[str, dict[str, Any]]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for Editorial token, font, or neon-leak regressions."""
    cfg = baseline["editorial_design"]
    min_scores: dict[str, int] = cfg["min_compliance_score"]
    max_neon_vars: dict[str, int] = cfg["max_neon_root_vars"]
    max_neon_elements: dict[str, dict[str, int]] = cfg["max_neon_elements_per_route"]

    failures: list[str] = []
    for theme_mode, routes_map in editorial_data.items():
        min_score = int(min_scores.get(theme_mode, 10))
        max_vars = int(max_neon_vars.get(theme_mode, 0))
        route_neon_caps = max_neon_elements.get(theme_mode, {})

        for route, info in routes_map.items():
            score = int(info["score"])
            if score < min_score:
                failing_checks = [k for k, ok in info["checks"].items() if not ok]
                failures.append(
                    f"[{theme_mode}] {route}: Editorial compliance score regressed to "
                    f"{score}/{info['maxScore']} (min {min_score}); failing: {failing_checks}"
                )

            if theme_mode != "dark":
                neon_vars = info.get("neonRootVars", [])
                if len(neon_vars) > max_vars:
                    failures.append(
                        f"[{theme_mode}] {route}: legacy neon :root custom properties regressed to "
                        f"{len(neon_vars)} (baseline cap {max_vars}): {neon_vars}"
                    )

                neon_el_count = int(info.get("neonElementCount", 0))
                neon_el_cap = int(route_neon_caps.get(route, 0))
                if neon_el_count > neon_el_cap:
                    sample = ", ".join(
                        f"{item['selector']}[{item['prop']}={item['value']}]"
                        for item in info.get("neonElements", [])[:5]
                    )
                    failures.append(
                        f"[{theme_mode}] {route}: legacy neon computed-style elements regressed to "
                        f"{neon_el_count} (baseline cap {neon_el_cap}); sample: {sample}"
                    )
    return failures


def evaluate_cls_budget(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for any route exceeding the CLS budget on mobile or desktop."""
    max_cls = float(baseline.get("cls", {}).get("max_cls", 0.10))
    failures: list[str] = []
    for route, metrics in routes_data.items():
        for vp_label, key, src_key in (
            ("390x844", "cls_mobile", "cls_mobile_sources"),
            ("1280x800", "cls_desktop", "cls_desktop_sources"),
        ):
            val = float(metrics.get(key, 0.0))
            if val >= max_cls:
                top_sources = metrics.get(src_key, [])
                src_desc = ", ".join(
                    f"{'+'.join(item.get('sources', []))} ({item.get('value')})"
                    for item in top_sources[:3]
                )
                suffix = f"; top shifts: {src_desc}" if src_desc else ""
                failures.append(
                    f"{route} [{vp_label}]: CLS={val:.4f} >= budget {max_cls:.2f}{suffix}"
                )
    return failures


def _capture_route_screenshots(
    page: Page,
    route: str,
    artifact_dir: Path,
) -> dict[str, str]:
    """Capture viewport-clipped mobile (390x844) and desktop (1280x800) PNG screenshots."""
    slug = route_to_slug(route)
    mobile_dir = artifact_dir / "mobile_390x844"
    desktop_dir = artifact_dir / "desktop_1280x800"
    mobile_dir.mkdir(parents=True, exist_ok=True)
    desktop_dir.mkdir(parents=True, exist_ok=True)

    mobile_path = mobile_dir / f"{slug}.png"
    page.set_viewport_size(MOBILE_VIEWPORT)
    page.screenshot(path=str(mobile_path), full_page=False)

    desktop_path = desktop_dir / f"{slug}.png"
    page.set_viewport_size(DESKTOP_VIEWPORT)
    page.screenshot(path=str(desktop_path), full_page=False)

    return {
        "mobile": str(mobile_path.relative_to(artifact_dir)),
        "desktop": str(desktop_path.relative_to(artifact_dir)),
    }


class TestVisualRubricAndDensity(unittest.TestCase):
    """End-to-end visual rubric, fold, touch-target, and Editorial design gate."""

    baseline: dict[str, Any]
    audit_report: dict[str, Any]
    artifact_dir: Path | None

    @classmethod
    def setUpClass(cls) -> None:
        cls.baseline = load_baseline()
        raw_artifact_dir = os.environ.get("VISUAL_RUBRIC_ARTIFACT_DIR", "").strip()
        cls.artifact_dir = Path(raw_artifact_dir) if raw_artifact_dir else None
        if cls.artifact_dir is not None:
            cls.artifact_dir.mkdir(parents=True, exist_ok=True)

        started = time.monotonic()
        routes_data: dict[str, dict[str, Any]] = {}
        editorial_data: dict[str, dict[str, dict[str, Any]]] = {"default": {}, "dark": {}}
        overlays_data: dict[str, dict[str, dict[str, Any]]] = {
            "settings_modal:/": {},
            "club_connect_dropdown:/games/club_connect.html": {},
        }
        screenshot_manifest: dict[str, dict[str, str]] = {}

        fold_height = int(cls.baseline["above_the_fold"]["fold_height_px"])
        min_touch_px = int(cls.baseline["touch_targets"]["min_size_px"])

        launch_kwargs: dict[str, Any] = {"headless": True}
        custom_chrome = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        if custom_chrome:
            launch_kwargs["executable_path"] = custom_chrome
            launch_kwargs["args"] = ["--no-sandbox"]

        with LocalStaticServer(REPO_ROOT) as server, sync_playwright() as playwright:
            browser = playwright.chromium.launch(**launch_kwargs)
            try:
                # Pass 1: All 26 routes (mobile 390x844, narrow 320x568, optional desktop 1280x800)
                ctx = browser.new_context(
                    viewport=MOBILE_VIEWPORT,
                    service_workers="block",
                    reduced_motion="reduce",
                )
                try:
                    install_external_route_blocker(ctx)
                    ctx.add_init_script(
                        "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        "localStorage.setItem('footy_consent', 'accepted');"
                    )
                    ctx.add_init_script(f"({_INSTALL_CLS_OBSERVER_JS})();")
                    page, guard = open_guarded_page(ctx)

                    for route in ALL_ROUTES:
                        guard.clear()
                        page.set_viewport_size(MOBILE_VIEWPORT)
                        page.goto(f"{server.base_url}{route}", wait_until="domcontentloaded")
                        page.wait_for_load_state("networkidle")
                        mobile_cls = page.evaluate(_READ_CLS_JS)
                        page.evaluate(_DISMISS_HTP_JS)

                        mobile_metrics = page.evaluate(
                            _MEASURE_MOBILE_JS,
                            {
                                "isLobby": route in LOBBY_ROUTES,
                                "foldHeight": fold_height,
                                "minTouchPx": min_touch_px,
                            },
                        )

                        if route in EDITORIAL_REPRESENTATIVE_ROUTES:
                            editorial_data["default"][route] = page.evaluate(
                                _MEASURE_EDITORIAL_JS, "default"
                            )

                        if cls.artifact_dir is not None:
                            screenshot_manifest[route] = _capture_route_screenshots(
                                page, route, cls.artifact_dir
                            )

                        page.set_viewport_size(NARROW_VIEWPORT)
                        narrow_metrics = page.evaluate(
                            _MEASURE_MOBILE_JS,
                            {
                                "isLobby": route in LOBBY_ROUTES,
                                "foldHeight": NARROW_VIEWPORT["height"],
                                "minTouchPx": min_touch_px,
                            },
                        )
                        guard.assert_no_errors(route)

                        routes_data[route] = {
                            "overflow_390_px": mobile_metrics["overflowPx"],
                            "overflow_320_px": narrow_metrics["overflowPx"],
                            "fold": mobile_metrics["fold"],
                            "above_fold_interactive_count": mobile_metrics[
                                "aboveFoldInteractiveCount"
                            ],
                            "undersized_count": mobile_metrics["undersizedCount"],
                            "undersized_targets": mobile_metrics["undersizedTargets"],
                            "hitbox_overlaps_390": mobile_metrics["hitboxOverlaps"],
                            "hitbox_overlaps_320": narrow_metrics["hitboxOverlaps"],
                            "clipped_320_controls": narrow_metrics["clippedControls"],
                            "cls_mobile": mobile_cls["cls"],
                            "cls_mobile_sources": mobile_cls["sources"],
                            "cls_desktop": 0.0,
                            "cls_desktop_sources": [],
                        }

                    # Pass 3: Interactive overlays (#fa-settings-modal & Club Connect dropdown)
                    overlay_min_px = int(
                        cls.baseline.get("interactive_overlays", {}).get("min_size_px", 44)
                    )
                    for vp_label, vp in (
                        ("390x844", MOBILE_VIEWPORT),
                        ("320x568", NARROW_VIEWPORT),
                    ):
                        # Settings modal on /
                        guard.clear()
                        page.set_viewport_size(vp)
                        page.goto(f"{server.base_url}/", wait_until="domcontentloaded")
                        page.wait_for_load_state("networkidle")
                        page.locator("#fa-settings-btn").click()
                        page.wait_for_selector("#fa-settings-modal:not(.hidden)", timeout=3000)
                        overlays_data["settings_modal:/"][vp_label] = page.evaluate(
                            _MEASURE_OVERLAY_JS,
                            {
                                "containerSelector": "#fa-settings-modal",
                                "extraSelectors": [],
                                "minTouchPx": overlay_min_px,
                            },
                        )
                        guard.assert_no_errors(f"overlay:settings:{vp_label}")

                        # Club Connect autocomplete dropdown on /games/club_connect.html
                        guard.clear()
                        page.goto(
                            f"{server.base_url}/games/club_connect.html",
                            wait_until="domcontentloaded",
                        )
                        page.wait_for_load_state("networkidle")
                        page.evaluate(_DISMISS_HTP_JS)
                        guess_input = page.locator("#guess-input")
                        guess_input.click()
                        guess_input.fill("Real")
                        page.wait_for_selector(".fa-dropdown-row", timeout=5000)
                        overlays_data["club_connect_dropdown:/games/club_connect.html"][
                            vp_label
                        ] = page.evaluate(
                            _MEASURE_OVERLAY_JS,
                            {
                                "containerSelector": "#autocomplete-list",
                                "extraSelectors": [".fa-dropdown-clear-btn:not(.hidden)"],
                                "minTouchPx": overlay_min_px,
                            },
                        )
                        guard.assert_no_errors(f"overlay:club_connect_dropdown:{vp_label}")
                finally:
                    ctx.close()

                # Pass 4: Desktop (1280x800) CLS budget sweep across all 26 routes
                desktop_ctx = browser.new_context(
                    viewport=DESKTOP_VIEWPORT,
                    service_workers="block",
                    reduced_motion="reduce",
                )
                try:
                    install_external_route_blocker(desktop_ctx)
                    desktop_ctx.add_init_script(
                        "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        "localStorage.setItem('footy_consent', 'accepted');"
                    )
                    desktop_ctx.add_init_script(f"({_INSTALL_CLS_OBSERVER_JS})();")
                    desktop_page, desktop_guard = open_guarded_page(desktop_ctx)
                    for route in ALL_ROUTES:
                        desktop_guard.clear()
                        desktop_page.goto(
                            f"{server.base_url}{route}", wait_until="domcontentloaded"
                        )
                        desktop_page.wait_for_load_state("networkidle")
                        desktop_cls = desktop_page.evaluate(_READ_CLS_JS)
                        routes_data[route]["cls_desktop"] = desktop_cls["cls"]
                        routes_data[route]["cls_desktop_sources"] = desktop_cls["sources"]
                        desktop_guard.assert_no_errors(f"desktop_cls:{route}")
                finally:
                    desktop_ctx.close()

                # Pass 2: Dark-mode parity check on 5 representative routes
                dark_ctx = browser.new_context(
                    viewport=MOBILE_VIEWPORT,
                    service_workers="block",
                    reduced_motion="reduce",
                )
                try:
                    install_external_route_blocker(dark_ctx)
                    dark_ctx.add_init_script(
                        "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        "localStorage.setItem('footy_consent', 'accepted');"
                        "localStorage.setItem('footy_v2_display_prefs', "
                        "JSON.stringify({ theme: 'dark', contrast: 'default' }));"
                    )
                    dark_page, dark_guard = open_guarded_page(dark_ctx)
                    for route in EDITORIAL_REPRESENTATIVE_ROUTES:
                        dark_guard.clear()
                        dark_page.goto(f"{server.base_url}{route}", wait_until="domcontentloaded")
                        dark_page.wait_for_load_state("networkidle")
                        dark_page.evaluate(_DISMISS_HTP_JS)
                        editorial_data["dark"][route] = dark_page.evaluate(
                            _MEASURE_EDITORIAL_JS, "dark"
                        )
                        dark_guard.assert_no_errors(f"dark:{route}")
                finally:
                    dark_ctx.close()
            finally:
                browser.close()

        elapsed_seconds = round(time.monotonic() - started, 2)
        cls.audit_report = {
            "generated_at_utc": datetime.now(UTC).isoformat(),
            "elapsed_seconds": elapsed_seconds,
            "route_count": len(ALL_ROUTES),
            "routes": routes_data,
            "editorial": editorial_data,
            "overlays": overlays_data,
            "screenshots": screenshot_manifest,
            "totals": {
                "overflow_routes": sum(
                    1
                    for m in routes_data.values()
                    if m["overflow_390_px"] > 0 or m["overflow_320_px"] > 0
                ),
                "below_fold_game_routes": [
                    r
                    for r, m in routes_data.items()
                    if m["fold"]["kind"] == "game"
                    and m["fold"]["primaryControl"] is not None
                    and float(m["fold"]["primaryControl"]["bottom"]) > fold_height
                ],
                "total_undersized_touch_targets": sum(
                    int(m["undersized_count"]) for m in routes_data.values()
                ),
                "max_cls_mobile": max(
                    (float(m["cls_mobile"]) for m in routes_data.values()),
                    default=0.0,
                ),
                "max_cls_desktop": max(
                    (float(m["cls_desktop"]) for m in routes_data.values()),
                    default=0.0,
                ),
            },
        }

        if cls.artifact_dir is not None:
            summary_path = cls.artifact_dir / "summary.json"
            summary_path.write_text(
                json.dumps(cls.audit_report, indent=2) + "\n",
                encoding="utf-8",
            )

    def test_all_26_routes_audited_within_runtime_budget(self) -> None:
        self.assertEqual(len(self.audit_report["routes"]), 26)
        self.assertLessEqual(
            self.audit_report["elapsed_seconds"],
            120.0,
            f"Visual rubric audit took {self.audit_report['elapsed_seconds']}s (budget <= 120s)",
        )

    def test_zero_horizontal_overflow_mobile_viewports(self) -> None:
        failures = evaluate_horizontal_overflow(self.audit_report["routes"], self.baseline)
        failures.extend(
            evaluate_narrow_viewport_clipping(self.audit_report["routes"], self.baseline)
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_above_the_fold_readiness_all_routes(self) -> None:
        failures = evaluate_above_the_fold(self.audit_report["routes"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_touch_targets_above_the_fold(self) -> None:
        failures = evaluate_touch_targets(self.audit_report["routes"], self.baseline)
        failures.extend(evaluate_hitbox_overlaps(self.audit_report["routes"], self.baseline))
        self.assertEqual(failures, [], "\n".join(failures))

    def test_interactive_overlays_touch_targets_and_overlaps(self) -> None:
        failures = evaluate_interactive_overlays(self.audit_report["overlays"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_editorial_design_tokens_and_typography(self) -> None:
        failures = evaluate_editorial_design(self.audit_report["editorial"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_cls_budget_all_26_routes(self) -> None:
        failures = evaluate_cls_budget(self.audit_report["routes"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_visual_rubric_artifacts_and_ratchet_failure_guards(self) -> None:
        # 1. Verify summary.json and viewport-clipped PNGs when artifact dir is configured,
        #    or verify JSON serialization cleanly when running locally without artifact dir.
        if self.artifact_dir is not None:
            summary_path = self.artifact_dir / "summary.json"
            self.assertTrue(summary_path.is_file(), "Missing summary.json in artifact dir")
            loaded = json.loads(summary_path.read_text(encoding="utf-8"))
            self.assertEqual(loaded["route_count"], 26)
            for route in ALL_ROUTES:
                entry = loaded["screenshots"][route]
                mobile_png = (self.artifact_dir / entry["mobile"]).read_bytes()
                desktop_png = (self.artifact_dir / entry["desktop"]).read_bytes()
                assert_valid_png_bytes(
                    mobile_png,
                    expected_width=MOBILE_VIEWPORT["width"],
                    expected_height=MOBILE_VIEWPORT["height"],
                    context=f"{route} mobile",
                )
                assert_valid_png_bytes(
                    desktop_png,
                    expected_width=DESKTOP_VIEWPORT["width"],
                    expected_height=DESKTOP_VIEWPORT["height"],
                    context=f"{route} desktop",
                )
        else:
            with tempfile.TemporaryDirectory() as tmpdir:
                summary_path = Path(tmpdir) / "summary.json"
                summary_path.write_text(
                    json.dumps(self.audit_report, indent=2) + "\n",
                    encoding="utf-8",
                )
                loaded = json.loads(summary_path.read_text(encoding="utf-8"))
                self.assertEqual(loaded["route_count"], 26)

        # 2. Verify regression evaluators fail loudly with route + selector on synthetic regressions
        synthetic_routes = {
            "/games/top_transfers.html": {
                "overflow_390_px": 18,
                "overflow_320_px": 0,
                "fold": {
                    "kind": "game",
                    "primaryControl": {
                        "selector": "#guess-input",
                        "top": 860.0,
                        "bottom": 908.0,
                        "width": 240.0,
                        "height": 48.0,
                    },
                },
                "undersized_count": 99,
                "undersized_targets": [
                    {"selector": "#tiny-pill-btn", "width": 28.0, "height": 28.0, "top": 120.0}
                ],
                "hitbox_overlaps_390": [
                    {
                        "first": "#btn-a",
                        "second": "#btn-b",
                        "overlapX": 12.0,
                        "overlapY": 8.0,
                    }
                ],
                "hitbox_overlaps_320": [],
                "clipped_320_controls": [
                    {
                        "selector": "#wide-cta-btn",
                        "left": 240.0,
                        "right": 344.0,
                        "viewportWidth": 320,
                    }
                ],
                "cls_mobile": 0.2412,
                "cls_mobile_sources": [{"value": 0.2412, "sources": ["section#fa-lives-bar"]}],
                "cls_desktop": 0.1534,
                "cls_desktop_sources": [
                    {"value": 0.1534, "sources": ["div#fa-daily-progress-strip"]}
                ],
            }
        }
        cls_failures = evaluate_cls_budget(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg
                and "390x844" in msg
                and "0.2412" in msg
                and "section#fa-lives-bar" in msg
                for msg in cls_failures
            )
        )
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg
                and "1280x800" in msg
                and "0.1534" in msg
                and "div#fa-daily-progress-strip" in msg
                for msg in cls_failures
            )
        )
        ov_failures = evaluate_horizontal_overflow(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "overflow=18px" in msg for msg in ov_failures
            )
        )
        clip_failures = evaluate_narrow_viewport_clipping(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "#wide-cta-btn" in msg
                for msg in clip_failures
            )
        )
        fold_failures = evaluate_above_the_fold(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "#guess-input" in msg
                for msg in fold_failures
            )
        )
        touch_failures = evaluate_touch_targets(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "#tiny-pill-btn" in msg
                for msg in touch_failures
            )
        )
        overlap_failures = evaluate_hitbox_overlaps(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "#btn-a" in msg and "#btn-b" in msg
                for msg in overlap_failures
            )
        )
        synthetic_editorial = {
            "default": {
                "/": {
                    "score": 9,
                    "maxScore": 10,
                    "checks": {"zero_neon_leaks": False},
                    "neonRootVars": [],
                    "neonElementCount": 1,
                    "neonElements": [
                        {
                            "selector": "#neon-badge",
                            "prop": "color",
                            "value": "rgb(57, 255, 20)",
                        }
                    ],
                }
            },
            "dark": {
                "/games/top_transfers.html": {
                    "score": 4,
                    "maxScore": 6,
                    "checks": {
                        "data_theme_dark": True,
                        "background_0f172a": False,
                        "body_ink_f8fafc": False,
                        "h1_barlow_condensed": True,
                        "body_plus_jakarta_sans": True,
                        "zero_horizontal_overflow": True,
                    },
                    "neonRootVars": [],
                    "neonElementCount": 0,
                    "neonElements": [],
                }
            },
        }
        editorial_failures = evaluate_editorial_design(synthetic_editorial, self.baseline)
        self.assertTrue(
            any("#neon-badge" in msg and "rgb(57, 255, 20)" in msg for msg in editorial_failures)
        )
        self.assertTrue(
            any(
                "[dark] /games/top_transfers.html" in msg
                and "background_0f172a" in msg
                and "body_ink_f8fafc" in msg
                for msg in editorial_failures
            )
        )
        synthetic_overlays = {
            "settings_modal:/": {
                "390x844": {
                    "found": True,
                    "controlCount": 3,
                    "undersizedCount": 1,
                    "undersizedTargets": [
                        {
                            "selector": "#fa-settings-close-btn",
                            "width": 36.0,
                            "height": 36.0,
                            "top": 33.0,
                        }
                    ],
                    "hitboxOverlaps": [
                        {
                            "first": "#fa-toggle-dark-theme",
                            "second": "#fa-toggle-high-contrast",
                            "overlapX": 10.0,
                            "overlapY": 6.0,
                        }
                    ],
                    "clippedControls": [],
                }
            }
        }
        overlay_failures = evaluate_interactive_overlays(synthetic_overlays, self.baseline)
        self.assertTrue(
            any(
                "settings_modal:/" in msg and "#fa-settings-close-btn" in msg
                for msg in overlay_failures
            )
        )
        self.assertTrue(
            any(
                "settings_modal:/" in msg
                and "#fa-toggle-dark-theme" in msg
                and "#fa-toggle-high-contrast" in msg
                for msg in overlay_failures
            )
        )


if __name__ == "__main__":
    unittest.main()
