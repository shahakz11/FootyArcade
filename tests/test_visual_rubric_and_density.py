#!/usr/bin/env python3
"""
tests/test_visual_rubric_and_density.py
=======================================
Playwright visual rubric, mobile fold, touch-target density, below-the-fold
controls, interactive overlays, Editorial design token (light & dark),
high-contrast mode, and default-motion celebration gate across all 26 core
Playmaker routes plus EN/ES representative routes for every non-core template
family.

When ``VISUAL_RUBRIC_ARTIFACT_DIR`` is set in the environment, captures
viewport-clipped mobile (390x844) and desktop (1280x800) PNG screenshots for
every audited route plus ``summary.json`` before running assertions so CI
always uploads diagnostic visual artifacts even on failure.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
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

_DATE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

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
    "footy_grid",
)
INPUT_GAME_MODES: tuple[str, ...] = tuple(m for m in GAME_MODES if m != "more_or_less")


def resolve_latest_dated_answers_route(rel_dir: str, url_prefix: str) -> str:
    """Resolve the newest ``YYYY-MM-DD`` answers route containing ``index.html``."""
    base_dir = REPO_ROOT / rel_dir
    if not base_dir.is_dir():
        raise FileNotFoundError(f"Expected answers directory not found: {base_dir}")
    dated_dirs = sorted(
        entry.name
        for entry in base_dir.iterdir()
        if entry.is_dir() and _DATE_DIR_RE.match(entry.name) and (entry / "index.html").is_file()
    )
    if not dated_dirs:
        raise FileNotFoundError(f"No dated answers pages found under {base_dir}")
    prefix = url_prefix.rstrip("/")
    return f"{prefix}/{dated_dirs[-1]}/"


def baseline_route_key(route: str) -> str:
    """Map dynamic dated answers routes to canonical baseline keys."""
    if re.fullmatch(r"/answers/\d{4}-\d{2}-\d{2}/", route):
        return "/answers/<latest>/"
    if re.fullmatch(r"/es/respuestas/\d{4}-\d{2}-\d{2}/", route):
        return "/es/respuestas/<latest>/"
    if re.fullmatch(r"/pt/respostas/\d{4}-\d{2}-\d{2}/", route):
        return "/pt/respostas/<latest>/"
    return route


LOBBY_ROUTES: tuple[str, ...] = ("/", "/es/", "/pt/")
GAME_ROUTES: tuple[str, ...] = tuple(
    [f"/games/{mode}.html" for mode in GAME_MODES]
    + [f"/es/games/{mode}.html" for mode in GAME_MODES]
)
CORE_ROUTES: tuple[str, ...] = ("/", "/es/") + GAME_ROUTES

PT_LOBBY_ROUTES: tuple[str, ...] = ("/pt/",)
PT_GAME_ROUTES: tuple[str, ...] = tuple(f"/pt/games/{mode}.html" for mode in GAME_MODES)
POST_ROLLOVER_CLUB_CONNECT_ROUTES: tuple[str, ...] = (
    "/games/club_connect.html",
    "/es/games/club_connect.html",
    "/pt/games/club_connect.html",
)

LEAGUE_HUB_ROUTES: tuple[str, ...] = (
    "/leagues/premier-league/",
    "/leagues/europa-league/",
    "/es/ligas/europa-league/",
    "/leagues/brasileirao/",
    "/leagues/copa-libertadores/",
    "/pt/ligas/brasileirao/",
    "/pt/ligas/copa-libertadores/",
)
PLAY_MODIFIER_ROUTES: tuple[str, ...] = (
    "/play/pass-and-play/",
    "/pt/jogar/passa-e-joga/",
    "/play/create/",
    "/es/jugar/crear/",
)
LEAGUE_MODE_ROUTES: tuple[str, ...] = (
    "/leagues/europa-league/top-transfers/",
    "/es/ligas/europa-league/top-fichajes/",
    "/pt/ligas/europa-league/top-transferencias/",
)
ANSWERS_HUB_ROUTES: tuple[str, ...] = (
    "/answers/",
    "/es/respuestas/",
    "/pt/respostas/",
)
LATEST_ANSWERS_ROUTES: tuple[str, ...] = (
    resolve_latest_dated_answers_route("answers", "/answers"),
    resolve_latest_dated_answers_route("es/respuestas", "/es/respuestas"),
    resolve_latest_dated_answers_route("pt/respostas", "/pt/respostas"),
)
TRIVIA_HUB_ROUTES: tuple[str, ...] = (
    "/trivia/",
    "/es/trivia/",
)
GUIDE_ROUTES: tuple[str, ...] = (
    "/guides/how-to-play/",
    "/es/guias/como-jugar/",
    "/pt/guias/como-jogar/",
    "/guides/transfer-trivia-fact-check/",
)
ENTITY_HUB_ROUTES: tuple[str, ...] = (
    "/clubs/barcelona/",
    "/es/clubes/barcelona/",
    "/pt/clubes/flamengo/",
    "/pt/selecoes/brasil/",
    "/awards/ballon-dor/",
    "/nations/brazil/",
)
INDEX_HUB_ROUTES: tuple[str, ...] = (
    "/leagues/",
    "/clubs/",
    "/guides/",
)
LEGAL_ROUTES: tuple[str, ...] = (
    "/privacy.html",
    "/es/privacy.html",
    "/pt/privacy.html",
    "/about.html",
    "/terms.html",
    "/contact.html",
    "/report-bug.html",
)
UTILITY_ROUTES: tuple[str, ...] = (
    "/404.html",
    "/offline.html",
    "/es/offline.html",
    "/pt/offline.html",
)

NON_CORE_REPRESENTATIVE_ROUTES: tuple[str, ...] = (
    PT_LOBBY_ROUTES
    + PT_GAME_ROUTES
    + LEAGUE_HUB_ROUTES
    + PLAY_MODIFIER_ROUTES
    + LEAGUE_MODE_ROUTES
    + ANSWERS_HUB_ROUTES
    + LATEST_ANSWERS_ROUTES
    + TRIVIA_HUB_ROUTES
    + GUIDE_ROUTES
    + ENTITY_HUB_ROUTES
    + INDEX_HUB_ROUTES
    + LEGAL_ROUTES
    + UTILITY_ROUTES
)

ALL_ROUTES: tuple[str, ...] = CORE_ROUTES + NON_CORE_REPRESENTATIVE_ROUTES


def route_fold_kind(route: str) -> str:
    """Return the fold classification for *route*: lobby, game, league_hub, or content."""
    if route in LOBBY_ROUTES:
        return "lobby"
    if route in GAME_ROUTES or route in PT_GAME_ROUTES or route in LEAGUE_MODE_ROUTES:
        return "game"
    if route in LEAGUE_HUB_ROUTES:
        return "league_hub"
    return "content"


EDITORIAL_REPRESENTATIVE_ROUTES: tuple[str, ...] = (
    "/",
    "/es/",
    "/pt/",
    "/games/top_transfers.html",
    "/games/more_or_less.html",
    "/games/passport_fc.html",
    "/pt/games/top_transfers.html",
    "/pt/games/more_or_less.html",
    "/pt/games/passport_fc.html",
    "/leagues/europa-league/",
    "/leagues/brasileirao/",
    "/offline.html",
)

_MEASURE_RETURNING_USER_LOBBY_JS = """() => {
    const clientWidth = document.documentElement.clientWidth || window.innerWidth;
    const measureEl = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return { found: false, visible: false, clipped: false };
        if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) {
            return { found: true, visible: false, clipped: false };
        }
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const visible =
            st.display !== 'none' &&
            st.visibility !== 'hidden' &&
            parseFloat(st.opacity || '1') > 0 &&
            r.width > 0 &&
            r.height > 0;
        const clipped = visible && (r.left < -1 || r.right > clientWidth + 1);
        return {
            found: true,
            visible,
            clipped,
            left: Math.round(r.left * 10) / 10,
            right: Math.round(r.right * 10) / 10,
            top: Math.round(r.top * 10) / 10,
            bottom: Math.round(r.bottom * 10) / 10,
            width: Math.round(r.width * 10) / 10,
            height: Math.round(r.height * 10) / 10,
            viewportWidth: clientWidth,
        };
    };

    const controls = {
        progressStrip: measureEl('#fa-daily-progress-strip'),
        streakPill: measureEl('#fa-hub-arcade-streak-pill'),
        shareScorecardBtn: measureEl('#fa-hub-share-scorecard-btn'),
        shareImageBtn: measureEl('#fa-hub-share-image-btn'),
        nextGameCta: measureEl('#fa-hub-next-game-cta'),
    };

    const badgeSelectors = {
        won: '.fa-status-badge-won',
        partial: '.fa-status-badge-partial',
        loss: '.fa-status-badge-loss',
        in_progress: '.fa-status-badge-in-progress',
    };
    const cardBadges = {};
    for (const [status, selector] of Object.entries(badgeSelectors)) {
        cardBadges[status] = measureEl(selector);
    }

    return {
        controls,
        cardBadges,
    };
}"""

_MEASURE_DAILY_SWEEP_LOBBY_JS = """() => {
    const strip = document.getElementById('fa-daily-progress-strip');
    const confetti = document.getElementById('fa-lobby-sweep-confetti');
    const pieces = confetti
        ? confetti.querySelectorAll('.fa-lobby-confetti-piece').length
        : 0;
    const allDoneBadge = document.getElementById('fa-hub-all-done-badge');
    const shareBtn = document.getElementById('fa-hub-share-scorecard-btn');
    const shareImgBtn = document.getElementById('fa-hub-share-image-btn');
    const isVisible = (el) => {
        if (!el || el.closest('.hidden, [hidden], [aria-hidden="true"]')) return false;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    return {
        hasDailySweepClass: Boolean(strip && strip.classList.contains('is-daily-sweep')),
        confettiPresent: Boolean(confetti),
        confettiPieceCount: pieces,
        allDoneBadgeVisible: isVisible(allDoneBadge),
        shareScorecardVisible: isVisible(shareBtn),
        shareImageVisible: isVisible(shareImgBtn),
    };
}"""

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

_INSTALL_FETCH_TRACKER_JS = """() => {
    window.__faPendingFetches = 0;
    const origFetch = window.fetch;
    if (typeof origFetch !== 'function') return;
    window.fetch = function(...args) {
        window.__faPendingFetches += 1;
        let result;
        try {
            result = origFetch.apply(this, args);
        } catch (err) {
            window.__faPendingFetches = Math.max(0, window.__faPendingFetches - 1);
            throw err;
        }
        return Promise.resolve(result).finally(() => {
            window.__faPendingFetches = Math.max(0, window.__faPendingFetches - 1);
        });
    };
}"""

_WAIT_DEFERRED_STYLES_JS = """() => new Promise((resolve) => {
    const deadline = performance.now() + 3000;
    const step = () => {
        const pendingStyles = Array.from(
            document.querySelectorAll('link[rel="stylesheet"][onload]')
        ).some((link) => link.media === 'print');
        const supportForm =
            document.getElementById('report-bug-form') ||
            document.getElementById('contact-form');
        const pendingSupportCss = Boolean(
            supportForm && supportForm.dataset.supportFormBound !== '1'
        );
        if ((!pendingStyles && !pendingSupportCss) || performance.now() >= deadline) {
            requestAnimationFrame(() => resolve(true));
            return;
        }
        requestAnimationFrame(step);
    };
    step();
})"""

_WAIT_FETCHES_SETTLED_JS = """() => new Promise((resolve) => {
    const deadline = performance.now() + 10000;
    let idleFrames = 0;
    const step = () => {
        if ((window.__faPendingFetches || 0) === 0) {
            idleFrames += 1;
            if (idleFrames >= 2) {
                resolve(true);
                return;
            }
        } else {
            idleFrames = 0;
        }
        if (performance.now() >= deadline) {
            resolve(false);
            return;
        }
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
})"""

_MEASURE_MOBILE_JS = """(params) => {
    const { isLobby, routeKind: rawKind, foldHeight, minTouchPx } = params;
    const routeKind = rawKind || (isLobby ? 'lobby' : 'game');
    const scrollWidth = document.documentElement.scrollWidth;
    const clientWidth = document.documentElement.clientWidth;

    let fold = {};
    if (routeKind === 'lobby') {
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
    } else if (routeKind === 'league_hub') {
        const cardSelectors = [
            'main[data-league-hub="true"] a[data-game-id]',
            'a[data-league-slug][data-game-id]',
            'main a[href*="/games/"]',
        ];
        let firstCard = null;
        for (const selector of cardSelectors) {
            const candidates = Array.from(document.querySelectorAll(selector));
            for (const el of candidates) {
                if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) continue;
                const st = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
                    const gameId = el.getAttribute('data-game-id') || '';
                    firstCard = {
                        selector: gameId ? `a[data-game-id="${gameId}"]` : selector,
                        top: Math.round(r.top * 10) / 10,
                        bottom: Math.round(r.bottom * 10) / 10,
                        width: Math.round(r.width * 10) / 10,
                        height: Math.round(r.height * 10) / 10,
                    };
                    break;
                }
            }
            if (firstCard) break;
        }
        fold = {
            kind: 'league_hub',
            firstCard,
        };
    } else if (routeKind === 'content') {
        const headingEl =
            document.querySelector('h1:not(.sr-only):not(.fa-sr-only)') ||
            document.querySelector('h1');
        let heading = null;
        if (headingEl) {
            const st = getComputedStyle(headingEl);
            const r = headingEl.getBoundingClientRect();
            if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
                heading = {
                    selector: headingEl.id ? '#' + headingEl.id : 'h1',
                    top: Math.round(r.top * 10) / 10,
                    bottom: Math.round(r.bottom * 10) / 10,
                    width: Math.round(r.width * 10) / 10,
                    height: Math.round(r.height * 10) / 10,
                };
            }
        }
        fold = {
            kind: 'content',
            heading,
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
        const livesBarEl = document.getElementById('fa-lives-bar');
        const livesBarRect = livesBarEl ? livesBarEl.getBoundingClientRect() : null;
        const statusHudEl = document.getElementById('status-hud');
        const statusHudRect = statusHudEl ? statusHudEl.getBoundingClientRect() : null;
        const statusHudActionButtonsVisible = statusHudEl
            ? Array.from(
                  statusHudEl.querySelectorAll('#give-up-btn, #pnp-trigger-btn, #fa-oc-lobby-btn')
              ).filter((el) => {
                  if (el.closest('.hidden, [hidden], [aria-hidden="true"]')) return false;
                  const st = getComputedStyle(el);
                  const r = el.getBoundingClientRect();
                  return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
              }).length
            : 0;
        const measureVisibleBtn = (id) => {
            const el = document.getElementById(id);
            if (!el || el.closest('.hidden, [hidden], [aria-hidden="true"]')) return null;
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (st.display === 'none' || st.visibility === 'hidden' || r.width <= 0 || r.height <= 0) {
                return null;
            }
            return {
                top: Math.round(r.top * 10) / 10,
                bottom: Math.round(r.bottom * 10) / 10,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
            };
        };
        const matchdayPillEl = document.querySelector('.fa-game-matchday-pill');
        const matchdayPillRect = matchdayPillEl ? matchdayPillEl.getBoundingClientRect() : null;
        fold = {
            kind: 'game',
            primaryControl,
            livesBarHeight:
                livesBarRect && livesBarRect.height > 0
                    ? Math.round(livesBarRect.height * 10) / 10
                    : null,
            statusHudHeight:
                statusHudRect && statusHudRect.height > 0
                    ? Math.round(statusHudRect.height * 10) / 10
                    : null,
            statusHudActionButtonsVisible,
            btnMore: measureVisibleBtn('btn-more'),
            btnLess: measureVisibleBtn('btn-less'),
            matchdayPillHeight:
                matchdayPillRect && matchdayPillRect.height > 0
                    ? Math.round(matchdayPillRect.height * 10) / 10
                    : null,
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
        document.querySelectorAll('button, a, input, summary, [role="button"]')
    );
    const undersizedTargets = [];
    const clippedControls = [];
    const visibleControls = [];
    const belowFoldUndersizedTargets = [];
    const belowFoldClippedControls = [];
    let aboveFoldInteractiveCount = 0;
    let belowFoldInteractiveCount = 0;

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
        if (r.bottom <= 0) continue;

        const selector = describeEl(el);
        const scrollParent = findHorizontalScrollContainer(el);
        const boundsRect = scrollParent ? scrollParent.getBoundingClientRect() : r;
        const isUndersized = r.width < minTouchPx - 0.5 || r.height < minTouchPx - 0.5;
        const isClipped = boundsRect.left < -1 || boundsRect.right > clientWidth + 1;

        if (r.top >= foldHeight) {
            belowFoldInteractiveCount += 1;
            if (isUndersized) {
                belowFoldUndersizedTargets.push({
                    selector,
                    width: Math.round(r.width * 10) / 10,
                    height: Math.round(r.height * 10) / 10,
                    top: Math.round(r.top * 10) / 10,
                });
            }
            if (isClipped) {
                belowFoldClippedControls.push({
                    selector,
                    left: Math.round(boundsRect.left * 10) / 10,
                    right: Math.round(boundsRect.right * 10) / 10,
                    viewportWidth: clientWidth,
                });
            }
            continue;
        }

        aboveFoldInteractiveCount += 1;
        visibleControls.push({ el, selector, rect: r });

        if (isUndersized) {
            undersizedTargets.push({
                selector,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                top: Math.round(r.top * 10) / 10,
            });
        }

        if (isClipped) {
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
        belowFoldInteractiveCount,
        belowFoldUndersizedCount: belowFoldUndersizedTargets.length,
        belowFoldUndersizedTargets,
        belowFoldClippedControls,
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

        // Intersect control rect with ancestor scroll/clip containers so controls
        // scrolled out of view inside overflow-y: auto/scroll/hidden regions do not
        // produce false-positive overlaps against sibling sticky headers/footers.
        let clipLeft = r.left;
        let clipRight = r.right;
        let clipTop = r.top;
        let clipBottom = r.bottom;
        let anc = targetEl.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
            const ast = getComputedStyle(anc);
            const clipY =
                ast.overflowY === 'auto' ||
                ast.overflowY === 'scroll' ||
                ast.overflowY === 'hidden' ||
                ast.overflowY === 'clip';
            const clipX =
                ast.overflowX === 'auto' ||
                ast.overflowX === 'scroll' ||
                ast.overflowX === 'hidden' ||
                ast.overflowX === 'clip';
            if (clipY || clipX) {
                const ar = anc.getBoundingClientRect();
                if (clipY) {
                    clipTop = Math.max(clipTop, ar.top);
                    clipBottom = Math.min(clipBottom, ar.bottom);
                }
                if (clipX) {
                    clipLeft = Math.max(clipLeft, ar.left);
                    clipRight = Math.min(clipRight, ar.right);
                }
            }
            anc = anc.parentElement;
        }
        const overlapRect =
            clipRight > clipLeft + 0.5 && clipBottom > clipTop + 0.5
                ? { left: clipLeft, right: clipRight, top: clipTop, bottom: clipBottom }
                : null;

        visibleControls.push({ el: targetEl, selector, rect: r, overlapRect });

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
        if (!a.overlapRect) continue;
        for (let j = i + 1; j < visibleControls.length; j++) {
            const b = visibleControls[j];
            if (!b.overlapRect) continue;
            if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
            const overlapX =
                Math.min(a.overlapRect.right, b.overlapRect.right) -
                Math.max(a.overlapRect.left, b.overlapRect.left);
            const overlapY =
                Math.min(a.overlapRect.bottom, b.overlapRect.bottom) -
                Math.max(a.overlapRect.top, b.overlapRect.top);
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

    const neonSubstringsCompact = [
        '#39ff14',
        '#00ff87',
        '#00e676',
        '#00f0ff',
        '57,255,20',
        '0,255,135',
        '0,230,118',
        '0,240,255',
    ];
    const neonComputedTokensCompact = [
        'rgb(57,255,20)',
        'rgba(57,255,20,',
        'rgb(0,255,135)',
        'rgba(0,255,135,',
        'rgb(0,230,118)',
        'rgba(0,230,118,',
        'rgb(0,240,255)',
        'rgba(0,240,255,',
    ];
    const neonRootVars = [];
    const neonElements = [];
    for (const [prop, val] of Object.entries(rootVars)) {
        const compact = val.toLowerCase().replace(/\\s+/g, '');
        if (neonSubstringsCompact.some((tok) => compact.includes(tok))) {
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
            const compactVal = val.replace(/\\s+/g, '');
            if (neonComputedTokensCompact.some((tok) => compactVal.includes(tok))) {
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

    const darkSurfaceOk = Boolean(
        cardStyle &&
            (cardStyle.backgroundColor === 'rgb(30, 41, 59)' ||
                cardStyle.backgroundColor.startsWith('rgba(30, 41, 59,'))
    );
    const checks = isDark
        ? {
              data_theme_dark: root.getAttribute('data-theme') === 'dark',
              background_0f172a: bodyStyle.backgroundColor === 'rgb(15, 23, 42)',
              surface_1e293b: darkSurfaceOk,
              body_ink_f8fafc: bodyStyle.color === 'rgb(248, 250, 252)',
              primary_emerald_dark:
                  hasToken('#10b981', 'rgb(16, 185, 129)') ||
                  allVarValues.some((v) => v.includes('16, 185, 129')),
              accent_amber_dark:
                  hasToken('#f59e0b', 'rgb(245, 158, 11)') ||
                  allVarValues.some((v) => v.includes('245, 158, 11')),
              error_dark:
                  hasToken('#ff4d4d', 'rgb(255, 77, 77)') ||
                  allVarValues.some((v) => v.includes('255, 77, 77')),
              h1_barlow_condensed: h1FontOk,
              body_plus_jakarta_sans: bodyFontOk,
              zero_neon_leaks: neonRootVars.length === 0 && neonElements.length === 0,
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

_MEASURE_HIGH_CONTRAST_JS = """() => {
    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    const bodyStyle = getComputedStyle(document.body);

    const parseRgba = (raw) => {
        if (!raw) return null;
        const s = String(raw).trim();
        const hex6 = s.match(/^#([0-9a-f]{6})$/i);
        if (hex6) {
            const n = parseInt(hex6[1], 16);
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
        }
        const hex3 = s.match(/^#([0-9a-f]{3})$/i);
        if (hex3) {
            const h = hex3[1];
            return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
        }
        const rgb = s.match(
            /rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)(?:\\s*[,/]\\s*(\\d*(?:\\.\\d+)?%?))?\\s*\\)/i
        );
        if (rgb) {
            let a = 1;
            if (rgb[4] !== undefined && rgb[4] !== '') {
                a = rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
            }
            return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Math.max(0, Math.min(1, a))];
        }
        return null;
    };

    const parseColor = (raw) => {
        const rgba = parseRgba(raw);
        return rgba ? [rgba[0], rgba[1], rgba[2]] : null;
    };

    const blendOver = (fg, bg) => {
        const a = fg[3];
        return [
            Math.round(fg[0] * a + bg[0] * (1 - a)),
            Math.round(fg[1] * a + bg[1] * (1 - a)),
            Math.round(fg[2] * a + bg[2] * (1 - a)),
        ];
    };

    const relLum = (rgb) => {
        if (!rgb) return null;
        const chan = rgb.map((c) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
    };

    const contrastRatio = (c1, c2) => {
        const l1 = relLum(c1);
        const l2 = relLum(c2);
        if (l1 === null || l2 === null) return 0;
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
    };

    const dataTheme = root.getAttribute('data-theme');
    const dataContrast = root.getAttribute('data-contrast');
    const accentRgb = rootStyle.getPropertyValue('--fa-accent-rgb').trim();
    const ctaStart = rootStyle.getPropertyValue('--fa-cta-start').trim();
    const ctaText = rootStyle.getPropertyValue('--fa-cta-text').trim();
    const overflowPx = Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    const bodyBgRgb =
        parseColor(bodyStyle.backgroundColor) ||
        (dataTheme === 'dark' ? [15, 23, 42] : [248, 250, 252]);
    const bodyContrastRatio = contrastRatio(bodyBgRgb, parseColor(bodyStyle.color));
    const ctaContrastRatio = contrastRatio(parseColor(ctaStart), parseColor(ctaText));

    const cardBgRaw =
        rootStyle.getPropertyValue('--fa-card-bg').trim() ||
        rootStyle.getPropertyValue('--fa-surface-bg').trim();
    const cardBgParsed = parseRgba(cardBgRaw);
    const cardBgRgb = cardBgParsed
        ? blendOver(cardBgParsed, bodyBgRgb)
        : dataTheme === 'dark'
          ? [30, 41, 59]
          : [255, 255, 255];

    const ACCENT_TOKENS = [
        '--fa-accent-cyan',
        '--fa-accent-green',
        '--fa-accent-amber',
        '--fa-accent-lime',
        '--fa-accent-fuchsia',
        '--fa-accent-sky',
        '--fa-accent-orange',
        '--fa-accent-emerald',
        '--fa-accent-purple',
        '--fa-accent-pink',
        '--fa-accent-teal',
        '--fa-accent-rose',
    ];
    const accentTokenRatios = {};
    for (const tok of ACCENT_TOKENS) {
        const val = rootStyle.getPropertyValue(tok).trim();
        if (!val) continue;
        const fg = parseColor(val);
        if (!fg) continue;
        const vsBody = contrastRatio(fg, bodyBgRgb);
        const vsCard = contrastRatio(fg, cardBgRgb);
        accentTokenRatios[tok] = {
            value: val,
            vsBody,
            vsCard,
            minRatio: Math.min(vsBody, vsCard),
        };
    }

    const resolveEffectiveBg = (el) => {
        const layers = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
            const bg = parseRgba(getComputedStyle(cur).backgroundColor);
            if (bg && bg[3] > 0) {
                layers.push(bg);
                if (bg[3] >= 0.999) break;
            }
            cur = cur.parentElement;
        }
        let rgb = bodyBgRgb;
        for (let i = layers.length - 1; i >= 0; i--) {
            rgb = blendOver(layers[i], rgb);
        }
        return rgb;
    };

    const failingAccentElements = [];
    const accentEls = document.querySelectorAll('[class*="fa-accent-"]');
    for (const el of accentEls) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
            continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        const hasDirectText = Array.from(el.childNodes).some(
            (n) => n.nodeType === 3 && n.textContent.trim().length > 0
        );
        if (!hasDirectText) continue;
        const fg = parseColor(st.color);
        if (!fg) continue;
        const bg = resolveEffectiveBg(el);
        const ratio = contrastRatio(fg, bg);
        if (ratio < 4.5 && failingAccentElements.length < 10) {
            failingAccentElements.push({
                tag: el.tagName.toLowerCase(),
                classes: String(el.className || '').slice(0, 80),
                text: (el.textContent || '').trim().slice(0, 40),
                color: st.color,
                bg: `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`,
                ratio,
            });
        }
    }

    return {
        dataTheme,
        dataContrast,
        accentRgb,
        ctaStart,
        ctaText,
        bodyBg: bodyStyle.backgroundColor,
        bodyColor: bodyStyle.color,
        bodyContrastRatio,
        ctaContrastRatio,
        overflowPx,
        accentTokenRatios,
        failingAccentElements,
    };
}"""

_MEASURE_ROLLOVER_BANNER_JS = """() => {
    const parseColor = (raw) => {
        if (!raw) return null;
        const s = String(raw).trim();
        const rgb = s.match(/rgba?\\((\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i);
        return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
    };
    const relLum = (rgb) => {
        if (!rgb) return null;
        const chan = rgb.map((c) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
    };
    const contrastRatio = (c1, c2) => {
        const l1 = relLum(c1);
        const l2 = relLum(c2);
        if (l1 === null || l2 === null) return 0;
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
    };

    const banner = document.getElementById('fa-daily-rollover-banner');
    const refreshBtn = document.getElementById('fa-rollover-refresh-btn');
    const dismissBtn = document.getElementById('fa-rollover-dismiss-btn');
    const guessInput = document.getElementById('guess-input');
    const overflowPx = Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth
    );

    if (!banner || !refreshBtn || !dismissBtn) {
        return { bannerVisible: false, overflowPx };
    }

    const bannerRect = banner.getBoundingClientRect();
    const bannerStyle = getComputedStyle(banner);
    const marginBottom = parseFloat(bannerStyle.marginBottom) || 0;
    const refreshRect = refreshBtn.getBoundingClientRect();
    const dismissRect = dismissBtn.getBoundingClientRect();
    const guessRect = guessInput ? guessInput.getBoundingClientRect() : null;
    const refreshStyle = getComputedStyle(refreshBtn);

    const overlapX = Math.max(
        0,
        Math.min(refreshRect.right, dismissRect.right) -
            Math.max(refreshRect.left, dismissRect.left)
    );
    const overlapY = Math.max(
        0,
        Math.min(refreshRect.bottom, dismissRect.bottom) -
            Math.max(refreshRect.top, dismissRect.top)
    );
    const vw = window.innerWidth;
    const clipped =
        refreshRect.left < -0.5 ||
        refreshRect.right > vw + 0.5 ||
        dismissRect.left < -0.5 ||
        dismissRect.right > vw + 0.5;

    const modalRefreshBtn = document.querySelector('.fa-modal-rollover-refresh-btn');
    const modalRefreshStyle = modalRefreshBtn ? getComputedStyle(modalRefreshBtn) : null;

    return {
        bannerVisible: bannerRect.width > 0 && bannerRect.height > 0 && bannerStyle.display !== 'none',
        bannerHeightPx: Math.round(bannerRect.height * 10) / 10,
        marginBottomPx: Math.round(marginBottom * 10) / 10,
        totalFootprintPx: Math.round((bannerRect.height + marginBottom) * 10) / 10,
        guessInputBottomPx: guessRect ? Math.round(guessRect.bottom * 10) / 10 : null,
        overflowPx,
        refreshWidthPx: Math.round(refreshRect.width * 10) / 10,
        refreshHeightPx: Math.round(refreshRect.height * 10) / 10,
        dismissWidthPx: Math.round(dismissRect.width * 10) / 10,
        dismissHeightPx: Math.round(dismissRect.height * 10) / 10,
        hitboxOverlap: overlapX > 0.5 && overlapY > 0.5,
        clipped,
        refreshBg: refreshStyle.backgroundColor,
        refreshColor: refreshStyle.color,
        refreshContrastRatio: contrastRatio(
            parseColor(refreshStyle.backgroundColor),
            parseColor(refreshStyle.color)
        ),
        modalRefreshBg: modalRefreshStyle ? modalRefreshStyle.backgroundColor : null,
        modalRefreshColor: modalRefreshStyle ? modalRefreshStyle.color : null,
        modalRefreshContrastRatio: modalRefreshStyle
            ? contrastRatio(
                  parseColor(modalRefreshStyle.backgroundColor),
                  parseColor(modalRefreshStyle.color)
              )
            : null,
    };
}"""


def evaluate_post_rollover_audit(
    post_rollover: dict[str, Any],
    *,
    fold_height: int = 844,
    min_touch_px: int = 44,
    max_banner_footprint_px: float = 68.0,
) -> list[str]:
    """Validate post-00:00 UTC rollover banner geometry, fold compliance, targets, and contrast."""
    failures: list[str] = []
    routes = post_rollover.get("routes", {})
    for route in POST_ROLLOVER_CLUB_CONNECT_ROUTES:
        route_entry = routes.get(route)
        if not route_entry:
            failures.append(f"[post-rollover] Missing audit data for {route}")
            continue
        for vp_label in ("390x844", "320x568"):
            m = route_entry.get(vp_label)
            if not m:
                failures.append(f"[post-rollover] Missing {vp_label} data for {route}")
                continue
            if not m.get("bannerVisible"):
                failures.append(f"[post-rollover] {route} ({vp_label}): banner not visible")
                continue
            if int(m.get("overflowPx", 0)) > 0:
                failures.append(
                    f"[post-rollover] {route} ({vp_label}): horizontal overflow {m['overflowPx']}px"
                )
            if m.get("hitboxOverlap"):
                failures.append(
                    f"[post-rollover] {route} ({vp_label}): rollover button hitbox overlap"
                )
            if m.get("clipped"):
                failures.append(f"[post-rollover] {route} ({vp_label}): rollover button clipped")
            for btn_label, w_key, h_key in (
                ("#fa-rollover-refresh-btn", "refreshWidthPx", "refreshHeightPx"),
                ("#fa-rollover-dismiss-btn", "dismissWidthPx", "dismissHeightPx"),
            ):
                w = float(m.get(w_key, 0.0))
                h = float(m.get(h_key, 0.0))
                if w < min_touch_px or h < min_touch_px:
                    failures.append(
                        f"[post-rollover] {route} ({vp_label}): {btn_label} is {w}x{h}px (< {min_touch_px}px)"
                    )
            if vp_label == "390x844":
                footprint = float(m.get("totalFootprintPx", 999.0))
                if footprint > max_banner_footprint_px:
                    failures.append(
                        f"[post-rollover] {route} (390x844): banner footprint {footprint}px > {max_banner_footprint_px}px"
                    )
                guess_bottom = m.get("guessInputBottomPx")
                if guess_bottom is None or float(guess_bottom) > fold_height:
                    failures.append(
                        f"[post-rollover] {route} (390x844): #guess-input bottom {guess_bottom}px > {fold_height}px"
                    )

    themes = post_rollover.get("themes", {})
    expected_theme_mins = (
        ("light:default", 4.5),
        ("light:high", 7.0),
        ("dark:default", 4.5),
        ("dark:high", 4.5),
    )
    for theme_key, min_ratio in expected_theme_mins:
        t = themes.get(theme_key)
        if not t:
            failures.append(f"[post-rollover] Missing contrast audit for theme {theme_key}")
            continue
        banner_ratio = float(t.get("refreshContrastRatio") or 0.0)
        if banner_ratio < min_ratio:
            failures.append(
                f"[post-rollover] [{theme_key}] #fa-rollover-refresh-btn contrast {banner_ratio}:1 < {min_ratio}:1 "
                f"(bg={t.get('refreshBg')}, color={t.get('refreshColor')})"
            )
        modal_ratio = float(t.get("modalRefreshContrastRatio") or 0.0)
        if modal_ratio < min_ratio:
            failures.append(
                f"[post-rollover] [{theme_key}] .fa-modal-rollover-refresh-btn contrast {modal_ratio}:1 < {min_ratio}:1 "
                f"(bg={t.get('modalRefreshBg')}, color={t.get('modalRefreshColor')})"
            )
    return failures


def route_to_slug(route: str) -> str:
    """Convert a route path such as ``/es/games/top_transfers.html`` to a safe filename slug."""
    if route == "/":
        return "en_lobby"
    if route == "/es/":
        return "es_lobby"
    if route == "/pt/":
        return "pt_lobby"
    cleaned = route.strip("/").removesuffix(".html").replace("/", "_")
    return cleaned if cleaned.startswith(("es_", "pt_")) else f"en_{cleaned}"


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
    cfg = baseline["horizontal_overflow"]
    default_max_clipped = int(cfg.get("max_clipped_controls_320", 0))
    per_route_caps: dict[str, int] = cfg.get("per_route_max_clipped_320", {})
    failures: list[str] = []
    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        max_clipped = int(per_route_caps.get(bkey, default_max_clipped))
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
    cfg = baseline["touch_targets"]
    default_max_overlaps = int(cfg.get("max_hitbox_overlaps", 0))
    per_route_caps: dict[str, Any] = cfg.get("per_route_max_hitbox_overlaps", {})
    failures: list[str] = []
    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        route_cap_entry = per_route_caps.get(bkey, default_max_overlaps)
        for vp_label, key in (
            ("390x844", "hitbox_overlaps_390"),
            ("320x568", "hitbox_overlaps_320"),
        ):
            if isinstance(route_cap_entry, dict):
                max_overlaps = int(route_cap_entry.get(vp_label, default_max_overlaps))
            else:
                max_overlaps = int(route_cap_entry)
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
    default_max_undersized = int(cfg.get("max_undersized", 0))
    default_max_overlaps = int(cfg.get("max_overlaps", 0))
    default_max_clipped = int(cfg.get("max_clipped", 0))
    per_overlay_caps: dict[str, dict[str, dict[str, int]]] = cfg.get("per_overlay_caps", {})
    failures: list[str] = []

    for overlay_name, viewports in overlays_data.items():
        overlay_vp_caps = per_overlay_caps.get(overlay_name, {})
        for vp_label, metrics in viewports.items():
            if not metrics.get("found", False):
                failures.append(f"{overlay_name} [{vp_label}]: overlay container not found")
                continue
            if int(metrics.get("controlCount", 0)) <= 0:
                failures.append(
                    f"{overlay_name} [{vp_label}]: no visible interactive controls measured"
                )
                continue

            vp_caps = overlay_vp_caps.get(vp_label, {})
            max_undersized = int(vp_caps.get("max_undersized", default_max_undersized))
            max_overlaps = int(vp_caps.get("max_overlaps", default_max_overlaps))
            max_clipped = int(vp_caps.get("max_clipped", default_max_clipped))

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
    """Return failure messages for lobby, league-hub, game, or content above-the-fold regressions."""
    cfg = baseline["above_the_fold"]
    fold_height = float(cfg["fold_height_px"])
    lobby_max_grid_top = float(cfg["lobby_max_grid_top_px"])
    allowed_below = cfg.get("allowed_below_fold_routes", {})
    allowed_missing_grid = set(cfg.get("allowed_missing_grid_routes", []))
    max_below_routes = int(cfg["max_below_fold_routes"])

    failures: list[str] = []
    below_fold_routes: list[str] = []

    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        fold = metrics["fold"]
        kind = fold["kind"]
        if kind == "lobby":
            grid_top = fold.get("gridTop")
            full_cards = int(fold.get("fullCardsAbove", 0))
            headers_above = int(fold.get("cardHeadersAbove", 0))
            if grid_top is None:
                if bkey not in allowed_missing_grid:
                    failures.append(f"{route}: missing #games-grid on lobby route")
                continue
            if float(grid_top) > lobby_max_grid_top:
                failures.append(
                    f"{route}: #games-grid starts too low at y={grid_top}px "
                    f"(max allowed {lobby_max_grid_top}px)"
                )
            if full_cards < 1 and headers_above < 2:
                failures.append(
                    f"{route}: lobby #games-grid has insufficient cards above {fold_height}px "
                    f"(fullCardsAbove={full_cards}, cardHeadersAbove={headers_above})"
                )
        elif kind == "league_hub":
            first_card = fold.get("firstCard")
            if first_card is None:
                failures.append(f"{route}: no visible playable mode card found on league hub")
                continue
            bottom = float(first_card["bottom"])
            selector = first_card["selector"]
            if bottom > fold_height:
                below_fold_routes.append(route)
                if bkey not in allowed_below:
                    failures.append(
                        f"{route}: first playable mode card {selector} clips below the fold at "
                        f"bottom={bottom}px (max {fold_height}px)"
                    )
                elif bottom > float(allowed_below[bkey]):
                    failures.append(
                        f"{route}: first playable mode card {selector} regressed further below the fold "
                        f"at bottom={bottom}px (baseline cap {allowed_below[bkey]}px)"
                    )
        elif kind == "content":
            heading = fold.get("heading")
            if heading is None:
                failures.append(f"{route}: no visible primary <h1> heading found")
                continue
            bottom = float(heading["bottom"])
            selector = heading["selector"]
            if bottom > fold_height:
                below_fold_routes.append(route)
                if bkey not in allowed_below:
                    failures.append(
                        f"{route}: primary heading {selector} is below the fold at "
                        f"bottom={bottom}px (max {fold_height}px)"
                    )
                elif bottom > float(allowed_below[bkey]):
                    failures.append(
                        f"{route}: primary heading {selector} regressed further below the fold "
                        f"at bottom={bottom}px (baseline cap {allowed_below[bkey]}px)"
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
                if bkey not in allowed_below:
                    failures.append(
                        f"{route}: primary control {selector} is below the fold at "
                        f"bottom={bottom}px (max {fold_height}px)"
                    )
                elif bottom > float(allowed_below[bkey]):
                    failures.append(
                        f"{route}: primary control {selector} regressed further below the fold "
                        f"at bottom={bottom}px (baseline cap {allowed_below[bkey]}px)"
                    )

    if len(below_fold_routes) > max_below_routes:
        failures.append(
            f"Below-the-fold route count regressed: {len(below_fold_routes)} > "
            f"baseline cap {max_below_routes} ({below_fold_routes})"
        )
    return failures


def evaluate_compact_mobile_input_fold(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Enforce #guess-input fold bounds (320x568 & 390x500) and HUD heights on all 11 input daily games."""
    cfg = baseline["above_the_fold"]
    narrow_cap = float(cfg.get("narrow_input_fold_height_px", 568))
    keyboard_cap = float(cfg.get("keyboard_input_fold_height_px", 500))
    lives_cap = float(cfg.get("max_lives_bar_height_px", 48))
    pill_cap = float(cfg.get("max_matchday_pill_height_px", 32))

    input_routes = {f"/games/{mode}.html" for mode in INPUT_GAME_MODES}
    failures: list[str] = []

    for route in sorted(input_routes):
        metrics = routes_data.get(route)
        if not metrics:
            failures.append(f"{route}: missing audit metrics for compact mobile fold check")
            continue
        fold_390 = metrics.get("fold") or {}
        fold_320 = metrics.get("narrow_fold") or {}
        primary_390 = fold_390.get("primaryControl")
        primary_320 = fold_320.get("primaryControl")

        if not primary_390 or primary_390.get("selector") != "#guess-input":
            failures.append(f"{route}: missing visible #guess-input at 390x844")
        elif float(primary_390["bottom"]) > keyboard_cap:
            failures.append(
                f"{route}: #guess-input bottom={primary_390['bottom']}px exceeds "
                f"{keyboard_cap}px keyboard-open (390x500) cap"
            )

        if not primary_320 or primary_320.get("selector") != "#guess-input":
            failures.append(f"{route}: missing visible #guess-input at 320x568")
        elif float(primary_320["bottom"]) > narrow_cap:
            failures.append(
                f"{route}: #guess-input bottom={primary_320['bottom']}px exceeds "
                f"{narrow_cap}px narrow (320x568) fold cap"
            )

        for label, fdata in (("390x844", fold_390), ("320x568", fold_320)):
            lb_h = fdata.get("livesBarHeight")
            if lb_h is not None and float(lb_h) > lives_cap:
                failures.append(
                    f"{route} ({label}): #fa-lives-bar height={lb_h}px exceeds {lives_cap}px single-row cap"
                )
        pill_h = fold_320.get("matchdayPillHeight")
        if pill_h is not None and float(pill_h) > pill_cap:
            failures.append(
                f"{route} (320x568): .fa-game-matchday-pill height={pill_h}px exceeds {pill_cap}px single-line cap"
            )

    return failures


def evaluate_compact_mobile_more_or_less_fold(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Enforce compact #status-hud height, hidden duplicate inline actions, #btn-more/#btn-less fold placement, CLS, and EN/ES/PT parity."""
    cfg = baseline["above_the_fold"]
    cls_cap = float(baseline.get("cls", {}).get("max_cls", 0.10))
    narrow_fold_px = float(cfg.get("narrow_input_fold_height_px", 568))
    max_status_hud_px = 80.0
    max_mobile_btn_bottom_px = 620.0
    max_narrow_btn_bottom_px = 620.0
    max_locale_hud_delta_px = 4.0

    mol_routes = (
        "/games/more_or_less.html",
        "/es/games/more_or_less.html",
        "/pt/games/more_or_less.html",
    )
    failures: list[str] = []
    hud_heights_by_vp: dict[str, dict[str, float]] = {"390x844": {}, "320x568": {}}

    for route in mol_routes:
        metrics = routes_data.get(route)
        if not metrics:
            failures.append(f"{route}: missing audit metrics for More or Less mobile fold check")
            continue

        fold_390 = metrics.get("fold") or {}
        fold_320 = metrics.get("narrow_fold") or {}

        for vp_label, fdata, btn_bottom_cap, require_top_in_fold in (
            ("390x844", fold_390, max_mobile_btn_bottom_px, False),
            ("320x568", fold_320, max_narrow_btn_bottom_px, True),
        ):
            hud_h = fdata.get("statusHudHeight")
            if hud_h is None:
                failures.append(f"{route} ({vp_label}): missing #status-hud height measurement")
            else:
                hud_val = float(hud_h)
                hud_heights_by_vp[vp_label][route] = hud_val
                if hud_val > max_status_hud_px:
                    failures.append(
                        f"{route} ({vp_label}): #status-hud height={hud_val}px exceeds "
                        f"{max_status_hud_px}px compact mobile cap"
                    )

            visible_dups = int(fdata.get("statusHudActionButtonsVisible", 0))
            if visible_dups > 0:
                failures.append(
                    f"{route} ({vp_label}): {visible_dups} duplicate inline action button(s) "
                    "remain visible inside #status-hud on mobile"
                )

            for btn_key, btn_sel in (("btnMore", "#btn-more"), ("btnLess", "#btn-less")):
                btn = fdata.get(btn_key)
                if not btn:
                    failures.append(f"{route} ({vp_label}): missing visible {btn_sel}")
                    continue
                btn_top = float(btn["top"])
                btn_bottom = float(btn["bottom"])
                if require_top_in_fold and btn_top >= narrow_fold_px:
                    failures.append(
                        f"{route} ({vp_label}): {btn_sel} top={btn_top}px is below "
                        f"{narrow_fold_px}px narrow fold"
                    )
                if btn_bottom > btn_bottom_cap:
                    failures.append(
                        f"{route} ({vp_label}): {btn_sel} bottom={btn_bottom}px exceeds "
                        f"{btn_bottom_cap}px compact mobile cap"
                    )

        for vp_label, cls_key in (("390x844", "cls_mobile"), ("320x568", "cls_narrow")):
            cls_val = float(metrics.get(cls_key, 0.0))
            if cls_val >= cls_cap:
                failures.append(
                    f"{route} ({vp_label}): CLS={cls_val:.4f} exceeds budget {cls_cap:.4f}"
                )

    for vp_label, heights in hud_heights_by_vp.items():
        if len(heights) == len(mol_routes):
            span = max(heights.values()) - min(heights.values())
            if span > max_locale_hud_delta_px:
                failures.append(
                    f"More or Less ({vp_label}): EN/ES/PT #status-hud height parity drift "
                    f"{span:.1f}px > {max_locale_hud_delta_px}px ({heights})"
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
        bkey = baseline_route_key(route)
        count = int(metrics["undersized_count"])
        total_undersized += count
        cap = int(per_route_caps.get(bkey, 0))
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


def evaluate_below_fold_controls(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for below-the-fold touch-target or 320px clipping regressions."""
    cfg = baseline.get("below_fold_controls", {})
    min_px = int(cfg.get("min_size_px", baseline["touch_targets"]["min_size_px"]))
    max_total_undersized = int(cfg.get("max_total_undersized", 0))
    per_route_undersized: dict[str, int] = cfg.get("per_route_max_undersized", {})
    per_route_clipped_320: dict[str, int] = cfg.get("per_route_max_clipped_320", {})
    default_max_clipped = int(cfg.get("max_clipped_controls_320", 0))

    failures: list[str] = []
    total_undersized = 0

    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        count = int(metrics.get("below_fold_undersized_count", 0))
        total_undersized += count
        cap = int(per_route_undersized.get(bkey, 0))
        if count > cap:
            sample = ", ".join(
                f"{item['selector']} ({item['width']}x{item['height']}px @ y={item['top']}px)"
                for item in metrics.get("below_fold_undersized_targets", [])[:5]
            )
            failures.append(
                f"{route}: {count} below-the-fold interactive element(s) below "
                f"{min_px}x{min_px}px (baseline cap {cap}); sample: {sample}"
            )

        clipped = metrics.get("below_fold_clipped_320_controls", [])
        clip_cap = int(per_route_clipped_320.get(bkey, default_max_clipped))
        if len(clipped) > clip_cap:
            sample = ", ".join(
                f"{item['selector']} (left={item['left']}px, right={item['right']}px, vw={item['viewportWidth']}px)"
                for item in clipped[:5]
            )
            failures.append(
                f"{route}: {len(clipped)} below-the-fold control(s) clipped at 320x568 "
                f"(baseline cap {clip_cap}); sample: {sample}"
            )

    if total_undersized > max_total_undersized:
        failures.append(
            f"Total undersized below-the-fold touch targets regressed: "
            f"{total_undersized} > baseline cap {max_total_undersized}"
        )
    return failures


def evaluate_editorial_design(
    editorial_data: dict[str, dict[str, dict[str, Any]]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for Editorial token, font, or neon-leak regressions in light and dark modes."""
    cfg = baseline["editorial_design"]
    min_scores: dict[str, int] = cfg["min_compliance_score"]
    per_route_min_scores: dict[str, dict[str, int]] = cfg.get("per_route_min_compliance_score", {})
    max_neon_vars: dict[str, int] = cfg["max_neon_root_vars"]
    per_route_max_neon_vars: dict[str, dict[str, int]] = cfg.get("per_route_max_neon_root_vars", {})
    max_neon_elements: dict[str, dict[str, int]] = cfg["max_neon_elements_per_route"]

    failures: list[str] = []
    for theme_mode, routes_map in editorial_data.items():
        default_min_score = int(min_scores.get(theme_mode, 10))
        route_min_scores = per_route_min_scores.get(theme_mode, {})
        default_max_vars = int(max_neon_vars.get(theme_mode, 0))
        route_var_caps = per_route_max_neon_vars.get(theme_mode, {})
        route_neon_caps = max_neon_elements.get(theme_mode, {})

        for route, info in routes_map.items():
            score = int(info["score"])
            min_score = int(route_min_scores.get(route, default_min_score))
            if score < min_score:
                failing_checks = [k for k, ok in info["checks"].items() if not ok]
                failures.append(
                    f"[{theme_mode}] {route}: Editorial compliance score regressed to "
                    f"{score}/{info['maxScore']} (min {min_score}); failing: {failing_checks}"
                )

            neon_vars = info.get("neonRootVars", [])
            max_vars = int(route_var_caps.get(route, default_max_vars))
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


def _high_contrast_route_failures(
    theme_mode: str,
    route: str,
    info: dict[str, Any],
    cfg: dict[str, Any],
) -> dict[str, str]:
    """Return a mapping of check_key -> failure message for one high-contrast route measurement."""
    min_body_contrast = float(cfg.get("min_body_contrast_ratio", 7.0))
    min_cta_contrast = float(cfg.get("min_cta_contrast_ratio", 4.5))
    min_accent_contrast = float(cfg.get("min_accent_contrast_ratio", 4.5))
    raw_expected_accent = cfg.get("expected_accent_rgb", "140, 45, 11")
    if isinstance(raw_expected_accent, dict):
        expected_accent_rgb = str(raw_expected_accent.get(theme_mode, ""))
    else:
        expected_accent_rgb = str(raw_expected_accent)

    label = f"[high-contrast:{theme_mode}]"
    check_failures: dict[str, str] = {}
    if theme_mode == "dark" and info.get("dataTheme") != "dark":
        check_failures["data_theme"] = (
            f"{label} {route}: expected data-theme='dark', got {info.get('dataTheme')!r}"
        )
    if info.get("dataContrast") != "high":
        check_failures["data_contrast"] = (
            f"{label} {route}: expected data-contrast='high', got {info.get('dataContrast')!r}"
        )
    ov = int(info.get("overflowPx", 0))
    if ov > 0:
        check_failures["overflow"] = f"{label} {route}: horizontal overflow detected ({ov}px)"
    body_ratio = float(info.get("bodyContrastRatio", 0.0))
    if body_ratio < min_body_contrast:
        check_failures["body_contrast"] = (
            f"{label} {route}: body contrast ratio {body_ratio:.2f}:1 < {min_body_contrast:.2f}:1 "
            f"(bg={info.get('bodyBg')}, fg={info.get('bodyColor')})"
        )
    cta_ratio = float(info.get("ctaContrastRatio", 0.0))
    if cta_ratio < min_cta_contrast:
        check_failures["cta_contrast"] = (
            f"{label} {route}: CTA token contrast ratio {cta_ratio:.2f}:1 < {min_cta_contrast:.2f}:1 "
            f"(ctaStart={info.get('ctaStart')}, ctaText={info.get('ctaText')})"
        )
    if expected_accent_rgb and re.sub(r"\s+", "", str(info.get("accentRgb", ""))) != re.sub(
        r"\s+", "", expected_accent_rgb
    ):
        check_failures["accent_rgb"] = (
            f"{label} {route}: expected --fa-accent-rgb={expected_accent_rgb!r}, "
            f"got {info.get('accentRgb')!r}"
        )
    accent_token_ratios = info.get("accentTokenRatios") or {}
    low_tokens = []
    for tok_name, tok_info in sorted(accent_token_ratios.items()):
        if isinstance(tok_info, dict):
            min_ratio = float(
                tok_info.get(
                    "minRatio",
                    min(float(tok_info.get("vsBody", 0.0)), float(tok_info.get("vsCard", 0.0))),
                )
            )
            if min_ratio < min_accent_contrast:
                low_tokens.append(f"{tok_name}={tok_info.get('value')} ({min_ratio:.2f}:1)")
    if low_tokens:
        check_failures["accent_token_contrast"] = (
            f"{label} {route}: accent token(s) below {min_accent_contrast:.2f}:1: "
            + ", ".join(low_tokens)
        )
    failing_accent_els = [
        item
        for item in (info.get("failingAccentElements") or [])
        if isinstance(item, dict) and float(item.get("ratio", 0.0)) < min_accent_contrast
    ]
    if failing_accent_els:
        samples = ", ".join(
            f"<{item.get('tag')}> {item.get('text')!r} ({float(item.get('ratio', 0.0)):.2f}:1, "
            f"{item.get('color')} on {item.get('bg')})"
            for item in failing_accent_els[:5]
        )
        check_failures["accent_element_contrast"] = (
            f"{label} {route}: rendered accent element(s) below {min_accent_contrast:.2f}:1: "
            f"{samples}"
        )
    return check_failures


def evaluate_high_contrast(
    high_contrast_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for light and dark high-contrast attribute, overflow, or contrast regressions."""
    cfg = baseline.get("high_contrast", {})
    allowed_map: dict[str, dict[str, list[str]]] = cfg.get("per_route_allowed_failures", {})
    failures: list[str] = []

    if not high_contrast_data:
        return ["high_contrast: no representative routes audited"]

    # Normalize either {"light": {route: ...}, "dark": {route: ...}} or legacy flat {route: ...}
    if all(isinstance(v, dict) and "dataContrast" in v for v in high_contrast_data.values()):
        mode_maps: dict[str, dict[str, dict[str, Any]]] = {"light": high_contrast_data}  # type: ignore[dict-item]
    else:
        mode_maps = high_contrast_data  # type: ignore[assignment]

    for theme_mode in ("light", "dark"):
        if theme_mode not in mode_maps or not mode_maps[theme_mode]:
            if len(mode_maps) > 1 or theme_mode == "light":
                failures.append(f"high_contrast[{theme_mode}]: no representative routes audited")
            continue
        mode_allowed = allowed_map.get(theme_mode, {})
        for route, info in mode_maps[theme_mode].items():
            allowed_checks = set(mode_allowed.get(route, []))
            check_failures = _high_contrast_route_failures(theme_mode, route, info, cfg)
            for check_key, msg in check_failures.items():
                if check_key not in allowed_checks:
                    failures.append(msg)
    return failures


def evaluate_baseline_drift(
    audit_report: dict[str, Any],
    baseline: dict[str, Any],
    *,
    cls_margin: float = 0.03,
) -> list[str]:
    """Return failure messages whenever baseline caps contain stale slack above measured values.

    Integer caps must match measured counts exactly (zero dead slack).
    Float CLS caps in ``cls.per_route_max_cls`` must stay within ``cls_margin`` (default 0.03)
    of the measured CLS value.
    """
    failures: list[str] = []
    routes_data: dict[str, dict[str, Any]] = audit_report.get("routes", {})
    routes_by_bkey: dict[str, list[dict[str, Any]]] = {}
    for route, metrics in routes_data.items():
        routes_by_bkey.setdefault(baseline_route_key(route), []).append(metrics)

    # 1. horizontal_overflow
    ov_cfg = baseline.get("horizontal_overflow", {})
    measured_ov_routes = sum(
        1
        for m in routes_data.values()
        if int(m.get("overflow_390_px", 0)) > 0 or int(m.get("overflow_320_px", 0)) > 0
    )
    max_ov_routes = int(ov_cfg.get("max_overflow_routes", 0))
    if max_ov_routes > measured_ov_routes:
        failures.append(
            f"baseline drift [horizontal_overflow.max_overflow_routes]: "
            f"cap={max_ov_routes} > measured={measured_ov_routes}"
        )
    for bkey, cap in ov_cfg.get("per_route_max_clipped_320", {}).items():
        if bkey not in routes_by_bkey:
            continue
        measured = max(len(m.get("clipped_320_controls", [])) for m in routes_by_bkey[bkey])
        if int(cap) > measured:
            failures.append(
                f"baseline drift [horizontal_overflow.per_route_max_clipped_320:{bkey}]: "
                f"cap={int(cap)} > measured={measured}"
            )

    # 2. above_the_fold
    fold_cfg = baseline.get("above_the_fold", {})
    fold_height = float(fold_cfg.get("fold_height_px", 844))
    measured_below_fold = 0
    below_fold_by_bkey: dict[str, float] = {}
    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        fold = metrics.get("fold", {})
        kind = fold.get("kind")
        bottom: float | None = None
        if kind == "league_hub" and fold.get("firstCard"):
            bottom = float(fold["firstCard"]["bottom"])
        elif kind == "content" and fold.get("heading"):
            bottom = float(fold["heading"]["bottom"])
        elif kind == "game" and fold.get("primaryControl"):
            bottom = float(fold["primaryControl"]["bottom"])
        if bottom is not None and bottom > fold_height:
            measured_below_fold += 1
            below_fold_by_bkey[bkey] = max(below_fold_by_bkey.get(bkey, 0.0), bottom)
    max_below = int(fold_cfg.get("max_below_fold_routes", 0))
    if max_below > measured_below_fold:
        failures.append(
            f"baseline drift [above_the_fold.max_below_fold_routes]: "
            f"cap={max_below} > measured={measured_below_fold}"
        )
    for bkey in fold_cfg.get("allowed_below_fold_routes", {}):
        if bkey in routes_by_bkey and bkey not in below_fold_by_bkey:
            failures.append(
                f"baseline drift [above_the_fold.allowed_below_fold_routes:{bkey}]: "
                f"route is no longer below the fold; remove stale exemption"
            )
    for bkey in fold_cfg.get("allowed_missing_grid_routes", []):
        if bkey not in routes_by_bkey:
            continue
        if all(m.get("fold", {}).get("gridTop") is not None for m in routes_by_bkey[bkey]):
            failures.append(
                f"baseline drift [above_the_fold.allowed_missing_grid_routes:{bkey}]: "
                f"#games-grid is now present; remove stale exemption"
            )

    # 3. touch_targets (above the fold)
    tt_cfg = baseline.get("touch_targets", {})
    measured_tt_total = sum(int(m.get("undersized_count", 0)) for m in routes_data.values())
    max_tt_total = int(tt_cfg.get("max_total_undersized", 0))
    if max_tt_total > measured_tt_total:
        failures.append(
            f"baseline drift [touch_targets.max_total_undersized]: "
            f"cap={max_tt_total} > measured={measured_tt_total}"
        )
    measured_max_overlaps = max(
        (
            max(len(m.get("hitbox_overlaps_390", [])), len(m.get("hitbox_overlaps_320", [])))
            for m in routes_data.values()
        ),
        default=0,
    )
    max_hitbox_overlaps = int(tt_cfg.get("max_hitbox_overlaps", 0))
    if max_hitbox_overlaps > measured_max_overlaps:
        failures.append(
            f"baseline drift [touch_targets.max_hitbox_overlaps]: "
            f"cap={max_hitbox_overlaps} > measured={measured_max_overlaps}"
        )
    for bkey, cap in tt_cfg.get("per_route_max_undersized", {}).items():
        if bkey not in routes_by_bkey:
            continue
        measured = max(int(m.get("undersized_count", 0)) for m in routes_by_bkey[bkey])
        if int(cap) > measured:
            failures.append(
                f"baseline drift [touch_targets.per_route_max_undersized:{bkey}]: "
                f"cap={int(cap)} > measured={measured}"
            )

    # 4. below_fold_controls
    bf_cfg = baseline.get("below_fold_controls", {})
    measured_bf_total = sum(
        int(m.get("below_fold_undersized_count", 0)) for m in routes_data.values()
    )
    max_bf_total = int(bf_cfg.get("max_total_undersized", 0))
    if max_bf_total > measured_bf_total:
        failures.append(
            f"baseline drift [below_fold_controls.max_total_undersized]: "
            f"cap={max_bf_total} > measured={measured_bf_total}"
        )
    for bkey, cap in bf_cfg.get("per_route_max_undersized", {}).items():
        if bkey not in routes_by_bkey:
            continue
        measured = max(int(m.get("below_fold_undersized_count", 0)) for m in routes_by_bkey[bkey])
        if int(cap) > measured:
            failures.append(
                f"baseline drift [below_fold_controls.per_route_max_undersized:{bkey}]: "
                f"cap={int(cap)} > measured={measured}"
            )
    for bkey, cap in bf_cfg.get("per_route_max_clipped_320", {}).items():
        if bkey not in routes_by_bkey:
            continue
        measured = max(
            len(m.get("below_fold_clipped_320_controls", [])) for m in routes_by_bkey[bkey]
        )
        if int(cap) > measured:
            failures.append(
                f"baseline drift [below_fold_controls.per_route_max_clipped_320:{bkey}]: "
                f"cap={int(cap)} > measured={measured}"
            )

    # 5. interactive_overlays
    ovl_cfg = baseline.get("interactive_overlays", {})
    overlays_data: dict[str, dict[str, dict[str, Any]]] = audit_report.get("overlays", {})
    for overlay_name, vp_caps_map in ovl_cfg.get("per_overlay_caps", {}).items():
        if overlay_name not in overlays_data:
            continue
        for vp_label, vp_caps in vp_caps_map.items():
            metrics = overlays_data[overlay_name].get(vp_label)
            if not metrics:
                continue
            for cap_key, measured in (
                ("max_undersized", len(metrics.get("undersizedTargets", []))),
                ("max_overlaps", len(metrics.get("hitboxOverlaps", []))),
                ("max_clipped", len(metrics.get("clippedControls", []))),
            ):
                if cap_key in vp_caps and int(vp_caps[cap_key]) > measured:
                    failures.append(
                        f"baseline drift [interactive_overlays.{overlay_name}[{vp_label}].{cap_key}]: "
                        f"cap={int(vp_caps[cap_key])} > measured={measured}"
                    )

    # 6. editorial_design
    ed_cfg = baseline.get("editorial_design", {})
    editorial_data: dict[str, dict[str, dict[str, Any]]] = audit_report.get("editorial", {})
    per_route_var_caps = ed_cfg.get("per_route_max_neon_root_vars", {})
    for theme_mode, cap in ed_cfg.get("max_neon_root_vars", {}).items():
        routes_map = editorial_data.get(theme_mode, {})
        if not routes_map:
            continue
        route_overrides = per_route_var_caps.get(theme_mode, {})
        non_override_counts = [
            len(info.get("neonRootVars", []))
            for r, info in routes_map.items()
            if r not in route_overrides
        ]
        if non_override_counts:
            measured_max = max(non_override_counts)
            if int(cap) > measured_max:
                failures.append(
                    f"baseline drift [editorial_design.max_neon_root_vars.{theme_mode}]: "
                    f"cap={int(cap)} > measured={measured_max}"
                )
    for theme_mode, route_map in per_route_var_caps.items():
        routes_map = editorial_data.get(theme_mode, {})
        for route, cap in route_map.items():
            if route not in routes_map:
                continue
            measured = len(routes_map[route].get("neonRootVars", []))
            if int(cap) > measured:
                failures.append(
                    f"baseline drift [editorial_design.per_route_max_neon_root_vars.{theme_mode}:{route}]: "
                    f"cap={int(cap)} > measured={measured}"
                )
    for theme_mode, route_map in ed_cfg.get("max_neon_elements_per_route", {}).items():
        routes_map = editorial_data.get(theme_mode, {})
        for route, cap in route_map.items():
            if route not in routes_map:
                continue
            measured = int(routes_map[route].get("neonElementCount", 0))
            if int(cap) > measured:
                failures.append(
                    f"baseline drift [editorial_design.max_neon_elements_per_route.{theme_mode}:{route}]: "
                    f"cap={int(cap)} > measured={measured}"
                )
    for theme_mode, route_map in ed_cfg.get("per_route_min_compliance_score", {}).items():
        routes_map = editorial_data.get(theme_mode, {})
        for route, min_score in route_map.items():
            if route not in routes_map:
                continue
            measured = int(routes_map[route].get("score", 0))
            if measured > int(min_score):
                failures.append(
                    f"baseline drift [editorial_design.per_route_min_compliance_score.{theme_mode}:{route}]: "
                    f"min_score={int(min_score)} < measured={measured}"
                )

    # 7. high_contrast exemptions
    hc_cfg = baseline.get("high_contrast", {})
    hc_data = audit_report.get("high_contrast", {})
    for theme_mode, route_map in hc_cfg.get("per_route_allowed_failures", {}).items():
        mode_data = hc_data.get(theme_mode, {}) if isinstance(hc_data, dict) else {}
        for route, allowed_checks in route_map.items():
            if route not in mode_data:
                continue
            observed = _high_contrast_route_failures(theme_mode, route, mode_data[route], hc_cfg)
            for check_key in allowed_checks:
                if check_key not in observed:
                    failures.append(
                        f"baseline drift [high_contrast.per_route_allowed_failures.{theme_mode}:{route}]: "
                        f"check '{check_key}' now passes; remove stale exemption"
                    )

    # 8. cls float caps
    cls_cfg = baseline.get("cls", {})
    effective_margin = float(cls_cfg.get("drift_margin", cls_margin))
    for bkey, vp_caps in cls_cfg.get("per_route_max_cls", {}).items():
        if bkey not in routes_by_bkey or not isinstance(vp_caps, dict):
            continue
        for vp_label, metric_key in (
            ("390x844", "cls_mobile"),
            ("320x568", "cls_narrow"),
            ("1280x800", "cls_desktop"),
        ):
            if vp_label not in vp_caps:
                continue
            cap_val = float(vp_caps[vp_label])
            measured_val = max(float(m.get(metric_key, 0.0)) for m in routes_by_bkey[bkey])
            if cap_val - measured_val > effective_margin + 1e-9:
                failures.append(
                    f"baseline drift [cls.per_route_max_cls:{bkey}[{vp_label}]]: "
                    f"cap={cap_val:.4f} exceeds measured={measured_val:.4f} by "
                    f"{cap_val - measured_val:.4f} (margin {effective_margin:.4f})"
                )

    # 9. returning_user_lobbies integer caps
    ret_cfg = baseline.get("returning_user_lobbies", {})
    ret_data: dict[str, dict[str, dict[str, Any]]] = audit_report.get("returning_user_lobbies", {})
    if ret_data and isinstance(ret_cfg, dict):
        measured_max_ov = 0
        measured_max_clip_320 = 0
        measured_max_undersized = 0
        measured_max_overlaps = 0
        for vp_map in ret_data.values():
            for vp_label, metrics in vp_map.items():
                measured_max_ov = max(measured_max_ov, int(metrics.get("overflow_px", 0)))
                measured_max_undersized = max(
                    measured_max_undersized, int(metrics.get("undersized_count", 0))
                )
                measured_max_overlaps = max(
                    measured_max_overlaps, len(metrics.get("hitbox_overlaps", []))
                )
                if vp_label == "320x568":
                    measured_max_clip_320 = max(
                        measured_max_clip_320, len(metrics.get("clipped_controls", []))
                    )
        for cap_key, measured in (
            ("max_overflow_px", measured_max_ov),
            ("max_clipped_320", measured_max_clip_320),
            ("max_undersized", measured_max_undersized),
            ("max_overlaps", measured_max_overlaps),
        ):
            if cap_key in ret_cfg and int(ret_cfg[cap_key]) > measured:
                failures.append(
                    f"baseline drift [returning_user_lobbies.{cap_key}]: "
                    f"cap={int(ret_cfg[cap_key])} > measured={measured}"
                )

    return failures


def evaluate_returning_user_lobbies(
    returning_data: dict[str, dict[str, dict[str, Any]]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for returning-user lobby layout, controls, badges, or fold regressions."""
    failures: list[str] = []
    if not returning_data:
        return ["returning_user_lobbies: audit did not execute"]
    cfg = baseline.get("returning_user_lobbies", {})
    fold_cfg = baseline.get("above_the_fold", {})
    fold_height = float(fold_cfg.get("fold_height_px", 844))
    max_grid_top = float(
        cfg.get("lobby_max_grid_top_px", fold_cfg.get("lobby_max_grid_top_px", 500))
    )
    max_overflow_px = int(cfg.get("max_overflow_px", 0))
    max_clipped_320 = int(cfg.get("max_clipped_320", 0))
    max_undersized = int(cfg.get("max_undersized", 0))
    max_overlaps = int(cfg.get("max_overlaps", 0))
    min_touch_px = int(baseline.get("touch_targets", {}).get("min_size_px", 44))

    required_controls = (
        ("progressStrip", "#fa-daily-progress-strip"),
        ("streakPill", "#fa-hub-arcade-streak-pill"),
        ("shareScorecardBtn", "#fa-hub-share-scorecard-btn"),
        ("shareImageBtn", "#fa-hub-share-image-btn"),
        ("nextGameCta", "#fa-hub-next-game-cta"),
    )
    required_statuses = ("won", "partial", "loss", "in_progress")

    for route in LOBBY_ROUTES:
        vp_map = returning_data.get(route)
        if not vp_map:
            failures.append(f"returning_user_lobbies:{route}: missing audit data")
            continue
        for vp_label in ("390x844", "320x568"):
            metrics = vp_map.get(vp_label)
            if not metrics:
                failures.append(
                    f"returning_user_lobbies:{route} [{vp_label}]: missing viewport data"
                )
                continue
            ov_px = int(metrics.get("overflow_px", 0))
            if ov_px > max_overflow_px:
                failures.append(
                    f"returning_user_lobbies:{route} [{vp_label}]: horizontal overflow={ov_px}px "
                    f"(cap {max_overflow_px}px)"
                )
            clipped = metrics.get("clipped_controls", [])
            if vp_label == "320x568" and len(clipped) > max_clipped_320:
                sample = ", ".join(
                    f"{item['selector']} (left={item['left']}px, right={item['right']}px, vw={item['viewportWidth']}px)"
                    for item in clipped[:5]
                )
                failures.append(
                    f"returning_user_lobbies:{route} [{vp_label}]: {len(clipped)} clipped control(s) "
                    f"(cap {max_clipped_320}); sample: {sample}"
                )
            undersized_count = int(metrics.get("undersized_count", 0))
            if undersized_count > max_undersized:
                sample = ", ".join(
                    f"{item['selector']} ({item['width']}x{item['height']}px @ y={item['top']}px)"
                    for item in metrics.get("undersized_targets", [])[:5]
                )
                failures.append(
                    f"returning_user_lobbies:{route} [{vp_label}]: {undersized_count} control(s) "
                    f"below {min_touch_px}x{min_touch_px}px (cap {max_undersized}); sample: {sample}"
                )
            overlaps = metrics.get("hitbox_overlaps", [])
            if len(overlaps) > max_overlaps:
                sample = ", ".join(
                    f"{item['first']} <-> {item['second']} "
                    f"(overlap {item['overlapX']}x{item['overlapY']}px)"
                    for item in overlaps[:5]
                )
                failures.append(
                    f"returning_user_lobbies:{route} [{vp_label}]: {len(overlaps)} hitbox overlap(s) "
                    f"(cap {max_overlaps}); sample: {sample}"
                )

            controls = metrics.get("controls", {})
            for key, selector in required_controls:
                info = controls.get(key) or {}
                if not info.get("visible", False):
                    failures.append(
                        f"returning_user_lobbies:{route} [{vp_label}]: required control "
                        f"{selector} is not visible"
                    )
                elif info.get("clipped", False):
                    failures.append(
                        f"returning_user_lobbies:{route} [{vp_label}]: required control "
                        f"{selector} is clipped (left={info.get('left')}px, "
                        f"right={info.get('right')}px, vw={info.get('viewportWidth')}px)"
                    )

            card_badges = metrics.get("card_badges", {})
            for status in required_statuses:
                badge = card_badges.get(status) or {}
                if not badge.get("visible", False):
                    failures.append(
                        f"returning_user_lobbies:{route} [{vp_label}]: card status badge "
                        f"'{status}' is not visible"
                    )
                elif badge.get("clipped", False):
                    failures.append(
                        f"returning_user_lobbies:{route} [{vp_label}]: card status badge "
                        f"'{status}' is clipped (left={badge.get('left')}px, "
                        f"right={badge.get('right')}px, vw={badge.get('viewportWidth')}px)"
                    )

            if vp_label == "390x844":
                fold = metrics.get("fold") or {}
                grid_top = fold.get("gridTop")
                full_cards = int(fold.get("fullCardsAbove", 0))
                headers_above = int(fold.get("cardHeadersAbove", 0))
                if grid_top is None:
                    failures.append(
                        f"returning_user_lobbies:{route} [390x844]: missing #games-grid"
                    )
                else:
                    if float(grid_top) > max_grid_top:
                        failures.append(
                            f"returning_user_lobbies:{route} [390x844]: #games-grid starts too low "
                            f"at y={grid_top}px (max allowed {max_grid_top}px)"
                        )
                    if full_cards < 1 and headers_above < 2:
                        failures.append(
                            f"returning_user_lobbies:{route} [390x844]: insufficient cards above "
                            f"{fold_height}px (fullCardsAbove={full_cards}, "
                            f"cardHeadersAbove={headers_above})"
                        )
    return failures


def evaluate_daily_sweep_lobbies(
    sweep_data: dict[str, dict[str, dict[str, Any]]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages if default-motion daily-sweep lobby celebrations fail or clip."""
    _ = baseline
    failures: list[str] = []
    if not sweep_data:
        return ["daily_sweep_lobbies: audit did not execute"]
    for route in LOBBY_ROUTES:
        vp_map = sweep_data.get(route)
        if not vp_map:
            failures.append(f"daily_sweep_lobbies:{route}: missing audit data")
            continue
        for vp_label in ("390x844", "320x568"):
            metrics = vp_map.get(vp_label)
            if not metrics:
                failures.append(f"daily_sweep_lobbies:{route} [{vp_label}]: missing viewport data")
                continue
            if metrics.get("reduced_motion_matched", True):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: context unexpectedly matched "
                    "prefers-reduced-motion: reduce"
                )
            if not metrics.get("has_daily_sweep_class", False):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: #fa-daily-progress-strip missing "
                    "is-daily-sweep class"
                )
            if (
                not metrics.get("confetti_present", False)
                or int(metrics.get("confetti_piece_count", 0)) <= 0
            ):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: #fa-lobby-sweep-confetti did not "
                    f"render pieces (present={metrics.get('confetti_present')}, "
                    f"pieces={metrics.get('confetti_piece_count', 0)})"
                )
            if not metrics.get("all_done_badge_visible", False):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: #fa-hub-all-done-badge not visible"
                )
            if not metrics.get("share_scorecard_visible", False):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: #fa-hub-share-scorecard-btn not visible"
                )
            if not metrics.get("share_image_visible", False):
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: #fa-hub-share-image-btn not visible"
                )
            ov_px = int(metrics.get("overflow_px", 0))
            if ov_px > 0:
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: horizontal overflow={ov_px}px"
                )
            clipped = metrics.get("clipped_controls", [])
            if vp_label == "320x568" and clipped:
                sample = ", ".join(
                    f"{item['selector']} (left={item['left']}px, right={item['right']}px, vw={item['viewportWidth']}px)"
                    for item in clipped[:5]
                )
                failures.append(
                    f"daily_sweep_lobbies:{route} [{vp_label}]: {len(clipped)} clipped control(s); "
                    f"sample: {sample}"
                )
    return failures


def evaluate_default_motion_celebration(
    celebration_data: dict[str, Any],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages if default-motion win celebrations fail or error."""
    _ = baseline
    failures: list[str] = []
    if not celebration_data:
        return ["default_motion_celebration: check did not execute"]
    if not celebration_data.get("result_modal_visible", False):
        failures.append("default_motion_celebration: #result-modal did not open on win")
    if not celebration_data.get("celebration_observed", False):
        failures.append(
            "default_motion_celebration: win celebration DOM state (#fa-win-confetti / non-static animation) not observed"
        )
    if celebration_data.get("reduced_motion_matched", True):
        failures.append(
            "default_motion_celebration: context unexpectedly matched prefers-reduced-motion: reduce"
        )
    return failures


def evaluate_cls_budget(
    routes_data: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
) -> list[str]:
    """Return failure messages for any route exceeding the CLS budget on mobile or desktop."""
    cls_cfg = baseline.get("cls", {})
    default_max_cls = float(cls_cfg.get("max_cls", 0.10))
    per_route_max_cls: dict[str, Any] = cls_cfg.get("per_route_max_cls", {})
    failures: list[str] = []
    for route, metrics in routes_data.items():
        bkey = baseline_route_key(route)
        route_cap = per_route_max_cls.get(bkey)
        for vp_label, key, src_key in (
            ("390x844", "cls_mobile", "cls_mobile_sources"),
            ("320x568", "cls_narrow", "cls_narrow_sources"),
            ("1280x800", "cls_desktop", "cls_desktop_sources"),
        ):
            if isinstance(route_cap, dict) and vp_label in route_cap:
                cap = float(route_cap[vp_label])
                exceeded = float(metrics.get(key, 0.0)) > cap
            else:
                cap = default_max_cls
                exceeded = float(metrics.get(key, 0.0)) >= cap
            val = float(metrics.get(key, 0.0))
            if exceeded:
                top_sources = metrics.get(src_key, [])
                src_desc = ", ".join(
                    f"{'+'.join(item.get('sources', []))} ({item.get('value')})"
                    for item in top_sources[:3]
                )
                suffix = f"; top shifts: {src_desc}" if src_desc else ""
                failures.append(
                    f"{route} [{vp_label}]: CLS={val:.4f} exceeds budget {cap:.4f}{suffix}"
                )
    return failures


def _flush_layout_after_resize(page: Page) -> None:
    """Wait two animation frames so Chromium flushes @media style recalculations after resize."""
    page.evaluate(
        "() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    )


def _capture_viewport_screenshot(
    page: Page,
    route: str,
    artifact_dir: Path,
    subdir: str,
) -> str:
    """Capture a viewport-clipped PNG screenshot at the page's current viewport size."""
    slug = route_to_slug(route)
    target_dir = artifact_dir / subdir
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = target_dir / f"{slug}.png"
    page.screenshot(path=str(target_path), full_page=False, animations="disabled")
    return str(target_path.relative_to(artifact_dir))


def _capture_route_screenshots(
    page: Page,
    route: str,
    artifact_dir: Path,
) -> dict[str, str]:
    """Capture viewport-clipped mobile (390x844) and desktop (1280x800) PNG screenshots."""
    page.set_viewport_size(MOBILE_VIEWPORT)
    _flush_layout_after_resize(page)
    mobile_rel = _capture_viewport_screenshot(page, route, artifact_dir, "mobile_390x844")

    page.set_viewport_size(DESKTOP_VIEWPORT)
    _flush_layout_after_resize(page)
    desktop_rel = _capture_viewport_screenshot(page, route, artifact_dir, "desktop_1280x800")

    return {
        "mobile": mobile_rel,
        "desktop": desktop_rel,
    }


def _get_embedded_puzzle_utc_date(game_id: str, game_rel_path: str) -> str:
    """Resolve the UTC date (YYYY-MM-DD) for the embedded PUZZLE_NUMBER in ``game_rel_path``."""
    html = (REPO_ROOT / game_rel_path).read_text(encoding="utf-8")
    match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html)
    if not match:
        raise AssertionError(f"Could not find PUZZLE_NUMBER in {game_rel_path}")
    puzzle_num = int(match.group(1))
    games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
    for entry in games:
        if entry.get("id") == game_id and entry.get("launchDate"):
            launch = date.fromisoformat(entry["launchDate"])
            return (launch + timedelta(days=puzzle_num - 1)).isoformat()
    raise AssertionError(f"Could not resolve launchDate for {game_id!r} in games.json")


def _build_returning_user_lobby_storage(today: str) -> dict[str, str]:
    """Build deterministic UTC-anchored localStorage for a returning user with mixed statuses and a 5-day streak."""
    today_date = date.fromisoformat(today)
    streak_dates = [(today_date - timedelta(days=offset)).isoformat() for offset in range(5)]
    games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
    active_ids = [entry["id"] for entry in games if entry.get("id")]

    entries: dict[str, str] = {
        "playmaker_cookie_consent": "granted",
        "footy_consent": "accepted",
        "footy_v2_arcade_streak": json.dumps(
            {
                "version": 1,
                "current": 5,
                "best": 5,
                "freezes": 1,
                "maxFreezes": 2,
                "lastPlayedDate": today,
                "lastEarnedAtStreak": 5,
                "frozenDates": [],
                "repairedDates": [],
            }
        ),
    }

    if len(active_ids) < 4:
        raise AssertionError(
            f"Expected at least 4 active games in games.json, found {len(active_ids)}"
        )

    won_id, partial_id, loss_id, in_progress_id = active_ids[:4]
    won_history = {
        str(100 - idx): {
            "won": True,
            "outcome": "win",
            "score": 10,
            "maxScore": 10,
            "date": d_str,
        }
        for idx, d_str in enumerate(streak_dates)
    }
    entries[f"footy_v2_{won_id}"] = json.dumps(
        {
            "played": 5,
            "won": 5,
            "streak": 5,
            "bestStreak": 5,
            "lastPlayedDate": today,
            "lastPuzzleNum": 100,
            "history": won_history,
        }
    )
    entries[f"footy_v2_{partial_id}"] = json.dumps(
        {
            "played": 3,
            "won": 2,
            "streak": 0,
            "bestStreak": 2,
            "lastPlayedDate": today,
            "lastPuzzleNum": 100,
            "history": {
                "100": {
                    "won": False,
                    "outcome": "partial",
                    "score": 7,
                    "maxScore": 10,
                    "date": today,
                }
            },
        }
    )
    entries[f"footy_v2_{loss_id}"] = json.dumps(
        {
            "played": 2,
            "won": 1,
            "streak": 0,
            "bestStreak": 1,
            "lastPlayedDate": today,
            "lastPuzzleNum": 100,
            "history": {
                "100": {
                    "won": False,
                    "outcome": "loss",
                    "score": 3,
                    "maxScore": 10,
                    "date": today,
                }
            },
        }
    )
    entries[f"footy_v2_{in_progress_id}_inprogress"] = json.dumps(
        {
            "date": today,
            "puzzleNum": 100,
            "state": {
                "guesses": ["Lionel Messi"],
                "lives": 4,
            },
        }
    )
    return entries


def _build_daily_sweep_lobby_storage(today: str) -> dict[str, str]:
    """Build deterministic UTC-anchored localStorage with every active daily game completed today."""
    games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
    active_ids = [entry["id"] for entry in games if entry.get("id")]
    entries: dict[str, str] = {
        "playmaker_cookie_consent": "granted",
        "footy_consent": "accepted",
        "footy_v2_arcade_streak": json.dumps(
            {
                "version": 1,
                "current": 5,
                "best": 5,
                "freezes": 1,
                "maxFreezes": 2,
                "lastPlayedDate": today,
                "lastEarnedAtStreak": 5,
                "frozenDates": [],
                "repairedDates": [],
            }
        ),
    }
    for game_id in active_ids:
        entries[f"footy_v2_{game_id}"] = json.dumps(
            {
                "played": 1,
                "won": 1,
                "streak": 1,
                "bestStreak": 1,
                "lastPlayedDate": today,
                "lastPuzzleNum": 1,
                "history": {
                    "1": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": today,
                    }
                },
            }
        )
    return entries


def _storage_init_script(entries: dict[str, str], *, clear_session_storage: bool = False) -> str:
    """Return an add_init_script payload that seeds localStorage deterministically."""
    payload = json.dumps(entries)
    clear_session_js = (
        "try { sessionStorage.clear(); } catch (_) {}" if clear_session_storage else ""
    )
    return (
        f"(() => {{"
        f"  try {{ localStorage.clear(); }} catch (_) {{}}"
        f"  {clear_session_js}"
        f"  const items = {payload};"
        f"  for (const [k, v] of Object.entries(items)) {{"
        f"    try {{ localStorage.setItem(k, v); }} catch (_) {{}}"
        f"  }}"
        f"}})();"
    )


def _seed_all_done_and_milestone_storage(page: Page, today: str | None = None) -> None:
    """Seed localStorage with all other active daily games won today so winning played_with triggers both milestone and all-done CTA."""
    today = today or datetime.now(UTC).strftime("%Y-%m-%d")
    entries: dict[str, str] = {
        "playmaker_cookie_consent": "granted",
        "footy_consent": "accepted",
        "footy_v2_played_with_htp_seen": "1",
    }
    active_modes = [
        entry["id"]
        for entry in json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
        if entry.get("id")
    ]
    for mode in active_modes:
        if mode == "played_with":
            continue
        entries[f"footy_v2_{mode}"] = json.dumps(
            {
                "played": 1,
                "won": 1,
                "streak": 1,
                "bestStreak": 1,
                "lastPlayedDate": today,
                "lastPuzzleNum": 1,
                "history": {
                    "1": {
                        "won": True,
                        "outcome": "win",
                        "score": 5,
                        "maxScore": 5,
                        "date": today,
                    }
                },
            }
        )
    page.evaluate(
        """(items) => {
            localStorage.clear();
            for (const [k, v] of Object.entries(items)) {
                localStorage.setItem(k, v);
            }
        }""",
        entries,
    )


def _win_played_with_clue_one(page: Page) -> None:
    """Solve daily Played With on clue 1 and wait for #result-modal to become visible."""
    page.wait_for_selector("#guess-input", timeout=10000)
    page.evaluate(_DISMISS_HTP_JS)
    page.wait_for_function(
        "() => typeof DAILY_PLAYEDWITH_GAME !== 'undefined' && Boolean(DAILY_PLAYEDWITH_GAME && DAILY_PLAYEDWITH_GAME.mystery_player)",
        timeout=10000,
    )
    mystery = page.evaluate("DAILY_PLAYEDWITH_GAME.mystery_player")
    assert isinstance(mystery, str) and mystery.strip()

    guess_input = page.locator("#guess-input")
    guess_input.fill(mystery)
    dropdown = page.locator("#autocomplete-list .fa-dropdown-row")
    dropdown.first.wait_for(state="visible", timeout=5000)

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
    page.wait_for_selector("#result-modal:not(.hidden)", timeout=10000)


class TestVisualRubricAndDensity(unittest.TestCase):
    """End-to-end visual rubric, fold, touch-target, overlay, theme, and motion gate."""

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
        high_contrast_data: dict[str, dict[str, dict[str, Any]]] = {"light": {}, "dark": {}}
        default_motion_celebration: dict[str, Any] = {}
        synthetic_dom_checks: dict[str, Any] = {}
        overlays_data: dict[str, dict[str, dict[str, Any]]] = {
            "settings_modal:/": {},
            "club_connect_dropdown:/games/club_connect.html": {},
            "how_to_play_modal:/games/top_transfers.html": {},
            "stats_modal:/": {},
            "result_modal:/games/played_with.html": {},
            "pnp_result_modal:/games/top_transfers.html": {},
            "daily_leaderboard_modal:/": {},
            "pnp_setup_modal:/games/top_transfers.html": {},
            "header_overflow_menu:/games/top_transfers.html": {},
        }
        screenshot_manifest: dict[str, dict[str, str]] = {}

        fold_height = int(cls.baseline["above_the_fold"]["fold_height_px"])
        min_touch_px = int(cls.baseline["touch_targets"]["min_size_px"])

        launch_kwargs: dict[str, Any] = {"headless": True}
        custom_chrome = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        if custom_chrome:
            launch_kwargs["executable_path"] = custom_chrome
            launch_kwargs["args"] = ["--no-sandbox"]

        htp_seen_init_js = "".join(
            f"localStorage.setItem('footy_v2_{mode}_htp_seen', '1');" for mode in GAME_MODES
        )
        embedded_puzzle_date = _get_embedded_puzzle_utc_date(
            "played_with", "games/played_with.html"
        )
        embedded_puzzle_clock_iso = f"{embedded_puzzle_date}T12:00:00Z"

        def _run_mobile_pass(base_url: str) -> dict[str, Any]:
            local_routes: dict[str, dict[str, Any]] = {}
            local_editorial_default: dict[str, dict[str, Any]] = {}
            local_screenshots: dict[str, dict[str, Any]] = {}

            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(**launch_kwargs)
                try:
                    # Pass 1: All routes at mobile (390x844)
                    ctx = browser.new_context(
                        viewport=MOBILE_VIEWPORT,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    try:
                        ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(ctx)
                        ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');" + htp_seen_init_js
                        )
                        ctx.add_init_script(f"({_INSTALL_CLS_OBSERVER_JS})();")
                        ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        page, guard = open_guarded_page(ctx)

                        for route in ALL_ROUTES:
                            guard.clear()
                            rkind = route_fold_kind(route)
                            page.goto(f"{base_url}{route}", wait_until="load")
                            page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                            if rkind != "content":
                                page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            mobile_cls = page.evaluate(_READ_CLS_JS)
                            page.evaluate(_DISMISS_HTP_JS)

                            mobile_metrics = page.evaluate(
                                _MEASURE_MOBILE_JS,
                                {
                                    "routeKind": rkind,
                                    "foldHeight": fold_height,
                                    "minTouchPx": min_touch_px,
                                },
                            )

                            if route in EDITORIAL_REPRESENTATIVE_ROUTES:
                                local_editorial_default[route] = page.evaluate(
                                    _MEASURE_EDITORIAL_JS, "default"
                                )

                            if cls.artifact_dir is not None:
                                local_screenshots[route] = {
                                    "mobile": _capture_viewport_screenshot(
                                        page, route, cls.artifact_dir, "mobile_390x844"
                                    ),
                                }

                            guard.assert_no_errors(route)

                            local_routes[route] = {
                                "baseline_key": baseline_route_key(route),
                                "route_kind": rkind,
                                "overflow_390_px": mobile_metrics["overflowPx"],
                                "overflow_320_px": 0,
                                "fold": mobile_metrics["fold"],
                                "above_fold_interactive_count": mobile_metrics[
                                    "aboveFoldInteractiveCount"
                                ],
                                "undersized_count": mobile_metrics["undersizedCount"],
                                "undersized_targets": mobile_metrics["undersizedTargets"],
                                "hitbox_overlaps_390": mobile_metrics["hitboxOverlaps"],
                                "hitbox_overlaps_320": [],
                                "clipped_320_controls": [],
                                "below_fold_interactive_count": mobile_metrics[
                                    "belowFoldInteractiveCount"
                                ],
                                "below_fold_undersized_count": mobile_metrics[
                                    "belowFoldUndersizedCount"
                                ],
                                "below_fold_undersized_targets": mobile_metrics[
                                    "belowFoldUndersizedTargets"
                                ],
                                "below_fold_clipped_320_controls": [],
                                "cls_mobile": mobile_cls["cls"],
                                "cls_mobile_sources": mobile_cls["sources"],
                                "cls_narrow": 0.0,
                                "cls_narrow_sources": [],
                                "cls_desktop": 0.0,
                                "cls_desktop_sources": [],
                            }

                    finally:
                        ctx.close()
                finally:
                    browser.close()

            return {
                "routes": local_routes,
                "editorial_default": local_editorial_default,
                "screenshots": local_screenshots,
            }

        def _run_overlay_and_theme_passes(base_url: str) -> dict[str, Any]:
            local_celebration: dict[str, Any] = {}
            local_editorial_dark: dict[str, dict[str, Any]] = {}

            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(**launch_kwargs)
                try:
                    ctx = browser.new_context(
                        viewport=MOBILE_VIEWPORT,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    try:
                        ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(ctx)
                        ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');" + htp_seen_init_js
                        )
                        ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        page, guard = open_guarded_page(ctx)

                        # Pass 3: Interactive overlays (core modals/dropdowns at 390x844 & 320x568)
                        overlay_min_px = int(
                            cls.baseline.get("interactive_overlays", {}).get("min_size_px", 44)
                        )
                        for vp_label, vp in (
                            ("390x844", MOBILE_VIEWPORT),
                            ("320x568", NARROW_VIEWPORT),
                        ):
                            # 1, 2, 7. Settings, Stats, and Daily Leaderboard modals on /
                            guard.clear()
                            page.set_viewport_size(vp)
                            page.goto(f"{base_url}/", wait_until="load")
                            page.evaluate(_WAIT_FETCHES_SETTLED_JS)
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
                            page.keyboard.press("Escape")
                            page.wait_for_selector(
                                "#fa-settings-modal.hidden", state="attached", timeout=3000
                            )

                            # 2. Stats modal on /
                            guard.clear()
                            page.locator("#stats-btn").click()
                            page.wait_for_selector("#stats-modal:not(.hidden)", timeout=5000)
                            overlays_data["stats_modal:/"][vp_label] = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#stats-modal",
                                    "extraSelectors": [],
                                    "minTouchPx": overlay_min_px,
                                },
                            )
                            guard.assert_no_errors(f"overlay:stats:{vp_label}")
                            page.keyboard.press("Escape")
                            page.wait_for_selector(
                                "#stats-modal.hidden", state="attached", timeout=3000
                            )

                            # 7. Daily Leaderboard modal (#fa-daily-leaderboard-modal) on /
                            guard.clear()
                            page.wait_for_function(
                                "() => Boolean(window.FootyUI && typeof window.FootyUI.openDailyLeaderboardModal === 'function')",
                                timeout=5000,
                            )
                            page.evaluate("() => window.FootyUI.openDailyLeaderboardModal()")
                            page.wait_for_selector(
                                "#fa-daily-leaderboard-modal:not(.hidden)", timeout=5000
                            )
                            overlays_data["daily_leaderboard_modal:/"][vp_label] = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#fa-daily-leaderboard-modal",
                                    "extraSelectors": [],
                                    "minTouchPx": overlay_min_px,
                                },
                            )
                            guard.assert_no_errors(f"overlay:daily_leaderboard:{vp_label}")

                            # 3. Club Connect autocomplete dropdown on /games/club_connect.html
                            guard.clear()
                            page.goto(
                                f"{base_url}/games/club_connect.html",
                                wait_until="load",
                            )
                            page.evaluate(_WAIT_FETCHES_SETTLED_JS)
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

                            # 4 & 8. How-To-Play modal and Header overflow menu on /games/top_transfers.html
                            guard.clear()
                            page.evaluate(
                                "() => localStorage.removeItem('footy_v2_top_transfers_htp_seen')"
                            )
                            page.goto(
                                f"{base_url}/games/top_transfers.html",
                                wait_until="load",
                            )
                            page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            try:
                                page.wait_for_selector(
                                    "#how-to-play-modal:not(.hidden)", timeout=2000
                                )
                            except Exception:
                                page.locator("#how-to-play-btn").click()
                                page.wait_for_selector(
                                    "#how-to-play-modal:not(.hidden)", timeout=3000
                                )
                            overlays_data["how_to_play_modal:/games/top_transfers.html"][
                                vp_label
                            ] = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#how-to-play-modal",
                                    "extraSelectors": [],
                                    "minTouchPx": overlay_min_px,
                                },
                            )
                            page.evaluate(_DISMISS_HTP_JS)
                            guard.assert_no_errors(f"overlay:how_to_play:{vp_label}")

                            guard.clear()
                            page.locator("#fa-header-more-btn").click()
                            page.wait_for_selector(
                                "#fa-header-overflow-menu:not(.hidden)", timeout=3000
                            )
                            overlays_data["header_overflow_menu:/games/top_transfers.html"][
                                vp_label
                            ] = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#fa-header-overflow-menu",
                                    "extraSelectors": [],
                                    "minTouchPx": overlay_min_px,
                                },
                            )
                            guard.assert_no_errors(f"overlay:header_overflow_menu:{vp_label}")

                        # 5. Result modal (#result-modal) with milestone banner + all-done CTA
                        _seed_all_done_and_milestone_storage(page, today=embedded_puzzle_date)
                        result_page, result_guard = open_guarded_page(ctx)
                        try:
                            result_page.set_viewport_size(MOBILE_VIEWPORT)
                            result_page.goto(
                                f"{base_url}/games/played_with.html",
                                wait_until="load",
                            )
                            result_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            _win_played_with_clue_one(result_page)
                            result_page.wait_for_selector(
                                "#fa-modal-milestone-banner", timeout=5000
                            )
                            result_page.wait_for_selector("#fa-modal-all-done-cta", timeout=5000)
                            result_page.wait_for_function(
                                """() => {
                                    const modal = document.getElementById('result-modal');
                                    if (!modal) return false;
                                    const card = modal.querySelector('.fa-modal-card, .modal-content, :scope > div');
                                    if (!card) return true;
                                    const anims = [
                                        ...(typeof modal.getAnimations === 'function' ? modal.getAnimations() : []),
                                        ...(typeof card.getAnimations === 'function' ? card.getAnimations() : []),
                                    ];
                                    if (anims.some((a) => a.playState !== 'finished' && a.playState !== 'idle')) {
                                        return false;
                                    }
                                    const tf = getComputedStyle(card).transform;
                                    return tf === 'none' || tf === 'matrix(1, 0, 0, 1, 0, 0)';
                                }""",
                                timeout=3000,
                            )
                            for vp_label, vp in (
                                ("390x844", MOBILE_VIEWPORT),
                                ("320x568", NARROW_VIEWPORT),
                            ):
                                result_page.set_viewport_size(vp)
                                result_metrics = result_page.evaluate(
                                    _MEASURE_OVERLAY_JS,
                                    {
                                        "containerSelector": "#result-modal",
                                        "extraSelectors": [],
                                        "minTouchPx": overlay_min_px,
                                    },
                                )
                                result_metrics["hasMilestoneBanner"] = result_page.locator(
                                    "#fa-modal-milestone-banner"
                                ).is_visible()
                                result_metrics["hasAllDoneCta"] = result_page.locator(
                                    "#fa-modal-all-done-cta"
                                ).is_visible()
                                overlays_data["result_modal:/games/played_with.html"][vp_label] = (
                                    result_metrics
                                )
                            result_guard.assert_no_errors("overlay:result_modal")
                        finally:
                            result_page.close()

                        # 6 & 9. Pass & Play setup modal (#fa-pnp-setup-modal) and result modal (#fa-pnp-result-modal)
                        guard.clear()
                        page.set_viewport_size(MOBILE_VIEWPORT)
                        page.goto(
                            f"{base_url}/games/top_transfers.html?mode=pass-and-play",
                            wait_until="load",
                        )
                        page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                        page.wait_for_selector("#fa-pnp-setup-modal", state="visible", timeout=5000)
                        page.wait_for_selector("#fa-pnp-p1-input", timeout=5000)
                        for vp_label, vp in (
                            ("390x844", MOBILE_VIEWPORT),
                            ("320x568", NARROW_VIEWPORT),
                        ):
                            page.set_viewport_size(vp)
                            _flush_layout_after_resize(page)
                            overlays_data["pnp_setup_modal:/games/top_transfers.html"][vp_label] = (
                                page.evaluate(
                                    _MEASURE_OVERLAY_JS,
                                    {
                                        "containerSelector": "#fa-pnp-setup-modal",
                                        "extraSelectors": [],
                                        "minTouchPx": overlay_min_px,
                                    },
                                )
                            )
                        page.set_viewport_size(MOBILE_VIEWPORT)
                        _flush_layout_after_resize(page)
                        page.locator("#fa-pnp-p1-input").fill("Alex")
                        page.locator("#fa-pnp-p2-input").fill("Sam")
                        page.locator("#fa-pnp-pack-select").select_option("champions-league")
                        page.locator("#fa-pnp-start-btn").click()
                        page.wait_for_selector("#fa-pnp-hud", timeout=5000)
                        page.locator("#fa-pnp-end-btn").click()
                        page.wait_for_selector("#fa-confirm-ok", state="visible", timeout=5000)
                        page.locator("#fa-confirm-ok").click()
                        page.wait_for_selector(
                            "#fa-pnp-result-modal", state="visible", timeout=5000
                        )
                        for vp_label, vp in (
                            ("390x844", MOBILE_VIEWPORT),
                            ("320x568", NARROW_VIEWPORT),
                        ):
                            page.set_viewport_size(vp)
                            overlays_data["pnp_result_modal:/games/top_transfers.html"][
                                vp_label
                            ] = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#fa-pnp-result-modal",
                                    "extraSelectors": [],
                                    "minTouchPx": overlay_min_px,
                                },
                            )
                        guard.assert_no_errors("overlay:pnp_modals")

                        # Synthetic DOM verification for _MEASURE_OVERLAY_JS (scroll-clipped vs true overlap)
                        # and _MEASURE_EDITORIAL_JS (compact 57,255,20 neon detection + dark zero_neon_leaks)
                        page.set_viewport_size(MOBILE_VIEWPORT)
                        page.set_content(
                            """<!doctype html>
                            <html><head><style>
                              :root { --fa-accent-rgb: 57,255,20; }
                              body { margin: 0; background: #0f172a; color: #f8fafc; }
                              #ov { position: relative; width: 320px; height: 220px; }
                              #scroll-box { height: 100px; overflow-y: auto; position: relative; }
                              #scroll-spacer { height: 120px; }
                              #clipped-btn { width: 120px; height: 48px; }
                              #footer-btn { position: absolute; top: 120px; left: 0; width: 120px; height: 48px; }
                              #overlap-a { position: absolute; top: 10px; left: 10px; width: 80px; height: 48px; }
                              #overlap-b { position: absolute; top: 20px; left: 30px; width: 80px; height: 48px; }
                            </style></head>
                            <body>
                              <div id="ov">
                                <div id="scroll-box">
                                  <div id="scroll-spacer"></div>
                                  <button id="clipped-btn">Clipped</button>
                                </div>
                                <button id="footer-btn">Footer</button>
                                <button id="overlap-a">A</button>
                                <button id="overlap-b">B</button>
                              </div>
                            </body></html>""",
                            wait_until="domcontentloaded",
                        )
                        synthetic_dom_checks["overlay_scroll_clip"] = page.evaluate(
                            _MEASURE_OVERLAY_JS,
                            {
                                "containerSelector": "#ov",
                                "extraSelectors": [],
                                "minTouchPx": overlay_min_px,
                            },
                        )
                        synthetic_dom_checks["editorial_compact_neon_dark"] = page.evaluate(
                            _MEASURE_EDITORIAL_JS, "dark"
                        )
                    finally:
                        ctx.close()

                    # Pass 6: Default-motion celebration check (NO reduced_motion="reduce")
                    motion_ctx = browser.new_context(
                        viewport=MOBILE_VIEWPORT,
                        service_workers="block",
                    )
                    try:
                        motion_ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(motion_ctx)
                        motion_ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');"
                            "localStorage.setItem('footy_v2_played_with_htp_seen', '1');"
                        )
                        motion_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        motion_page, motion_guard = open_guarded_page(motion_ctx)
                        motion_guard.clear()
                        motion_page.goto(
                            f"{base_url}/games/played_with.html",
                            wait_until="load",
                        )
                        motion_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                        reduced_motion_matched = bool(
                            motion_page.evaluate(
                                "() => window.matchMedia('(prefers-reduced-motion: reduce)').matches"
                            )
                        )
                        _win_played_with_clue_one(motion_page)
                        celebration_state = motion_page.evaluate(
                            """() => {
                                const modal = document.getElementById('result-modal');
                                const confetti = document.getElementById('fa-win-confetti');
                                const pieces = confetti
                                    ? confetti.querySelectorAll('.fa-confetti-piece').length
                                    : 0;
                                const modalVisible = Boolean(
                                    modal && !modal.classList.contains('hidden')
                                );
                                return {
                                    resultModalVisible: modalVisible,
                                    confettiPresent: Boolean(confetti),
                                    confettiPieceCount: pieces,
                                };
                            }"""
                        )
                        motion_guard.assert_no_errors("default_motion_celebration")
                        local_celebration = {
                            "route": "/games/played_with.html",
                            "reduced_motion_matched": reduced_motion_matched,
                            "result_modal_visible": bool(celebration_state["resultModalVisible"]),
                            "confetti_present": bool(celebration_state["confettiPresent"]),
                            "confetti_piece_count": int(celebration_state["confettiPieceCount"]),
                            "celebration_observed": bool(
                                celebration_state["confettiPresent"]
                                and int(celebration_state["confettiPieceCount"]) > 0
                            ),
                        }
                    finally:
                        motion_ctx.close()

                    # Pass 2: Dark-mode editorial & neon-leak parity check on representative routes
                    dark_ctx = browser.new_context(
                        viewport=MOBILE_VIEWPORT,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    try:
                        dark_ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(dark_ctx)
                        dark_ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');"
                            "localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');"
                            "localStorage.setItem('footy_v2_passport_fc_htp_seen', '1');"
                            "localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');"
                            "localStorage.setItem('footy_v2_display_prefs', "
                            "JSON.stringify({ theme: 'dark', contrast: 'default' }));"
                        )
                        dark_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        dark_page, dark_guard = open_guarded_page(dark_ctx)
                        for route in EDITORIAL_REPRESENTATIVE_ROUTES:
                            dark_guard.clear()
                            dark_page.goto(f"{base_url}{route}", wait_until="load")
                            dark_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            dark_page.evaluate(_DISMISS_HTP_JS)
                            local_editorial_dark[route] = dark_page.evaluate(
                                _MEASURE_EDITORIAL_JS, "dark"
                            )
                            dark_guard.assert_no_errors(f"dark:{route}")
                    finally:
                        dark_ctx.close()

                    # Pass 5: High-contrast (data-contrast="high") audit in both light & dark themes
                    for hc_theme in ("light", "dark"):
                        hc_ctx = browser.new_context(
                            viewport=MOBILE_VIEWPORT,
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        try:
                            hc_ctx.clock.install(time=embedded_puzzle_clock_iso)
                            install_external_route_blocker(hc_ctx)
                            hc_ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                                "localStorage.setItem('footy_consent', 'accepted');"
                                "localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_passport_fc_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_display_prefs', "
                                f"JSON.stringify({{ theme: '{hc_theme}', contrast: 'high' }}));"
                            )
                            hc_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                            hc_page, hc_guard = open_guarded_page(hc_ctx)
                            for route in EDITORIAL_REPRESENTATIVE_ROUTES:
                                hc_guard.clear()
                                hc_page.goto(f"{base_url}{route}", wait_until="load")
                                hc_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                                hc_page.evaluate(_DISMISS_HTP_JS)
                                high_contrast_data[hc_theme][route] = hc_page.evaluate(
                                    _MEASURE_HIGH_CONTRAST_JS
                                )
                                hc_guard.assert_no_errors(f"high_contrast:{hc_theme}:{route}")
                        finally:
                            hc_ctx.close()
                finally:
                    browser.close()

            return {
                "celebration": local_celebration,
                "editorial_dark": local_editorial_dark,
            }

        def _run_narrow_pass(base_url: str) -> dict[str, Any]:
            local_narrow: dict[str, dict[str, Any]] = {}
            local_post_rollover: dict[str, Any] = {"routes": {}, "themes": {}}
            club_connect_date = _get_embedded_puzzle_utc_date(
                "club_connect", "games/club_connect.html"
            )
            post_rollover_clock_iso = (
                f"{(date.fromisoformat(club_connect_date) + timedelta(days=1)).isoformat()}"
                "T00:05:00Z"
            )

            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(**launch_kwargs)
                try:
                    # Pass 2: All routes at narrow (320x568) cold load for CLS, overflow, & clipping
                    narrow_ctx = browser.new_context(
                        viewport=NARROW_VIEWPORT,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    try:
                        narrow_ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(narrow_ctx)
                        narrow_ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');" + htp_seen_init_js
                        )
                        narrow_ctx.add_init_script(f"({_INSTALL_CLS_OBSERVER_JS})();")
                        narrow_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        narrow_page, narrow_guard = open_guarded_page(narrow_ctx)

                        for route in ALL_ROUTES:
                            narrow_guard.clear()
                            rkind = route_fold_kind(route)
                            narrow_page.goto(f"{base_url}{route}", wait_until="load")
                            narrow_page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                            if rkind != "content":
                                narrow_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            narrow_cls = narrow_page.evaluate(_READ_CLS_JS)
                            narrow_page.evaluate(_DISMISS_HTP_JS)
                            narrow_metrics = narrow_page.evaluate(
                                _MEASURE_MOBILE_JS,
                                {
                                    "routeKind": rkind,
                                    "foldHeight": NARROW_VIEWPORT["height"],
                                    "minTouchPx": min_touch_px,
                                },
                            )
                            narrow_guard.assert_no_errors(f"narrow:{route}")
                            local_narrow[route] = {
                                "overflow_320_px": narrow_metrics["overflowPx"],
                                "narrow_fold": narrow_metrics["fold"],
                                "hitbox_overlaps_320": narrow_metrics["hitboxOverlaps"],
                                "clipped_320_controls": narrow_metrics["clippedControls"],
                                "below_fold_clipped_320_controls": narrow_metrics[
                                    "belowFoldClippedControls"
                                ],
                                "cls_narrow": narrow_cls["cls"],
                                "cls_narrow_sources": narrow_cls["sources"],
                            }
                    finally:
                        narrow_ctx.close()

                    # Pass 6: Post-rollover (PUZZLE_DATE + 1 day @ 00:05:00Z) Club Connect fold,
                    # compact mobile bar footprint, touch targets, overflow, and 4-theme contrast
                    for vp_label, vp in (
                        ("390x844", MOBILE_VIEWPORT),
                        ("320x568", NARROW_VIEWPORT),
                    ):
                        roll_ctx = browser.new_context(
                            viewport=vp,
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        try:
                            roll_ctx.clock.install(time=post_rollover_clock_iso)
                            install_external_route_blocker(roll_ctx)
                            roll_ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                                "localStorage.setItem('footy_consent', 'accepted');"
                                + htp_seen_init_js
                            )
                            roll_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                            roll_page, roll_guard = open_guarded_page(roll_ctx)
                            for route in POST_ROLLOVER_CLUB_CONNECT_ROUTES:
                                roll_guard.clear()
                                roll_page.goto(f"{base_url}{route}", wait_until="load")
                                roll_page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                                roll_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                                roll_page.evaluate(_DISMISS_HTP_JS)
                                roll_page.wait_for_selector(
                                    "#fa-daily-rollover-banner", timeout=5000
                                )
                                local_post_rollover["routes"].setdefault(route, {})[vp_label] = (
                                    roll_page.evaluate(_MEASURE_ROLLOVER_BANNER_JS)
                                )
                                roll_guard.assert_no_errors(f"post_rollover:{route}:{vp_label}")
                        finally:
                            roll_ctx.close()

                    for theme_name, contrast_mode in (
                        ("light", "default"),
                        ("light", "high"),
                        ("dark", "default"),
                        ("dark", "high"),
                    ):
                        theme_ctx = browser.new_context(
                            viewport=MOBILE_VIEWPORT,
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        try:
                            theme_ctx.clock.install(time=post_rollover_clock_iso)
                            install_external_route_blocker(theme_ctx)
                            theme_ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                                "localStorage.setItem('footy_consent', 'accepted');"
                                + htp_seen_init_js
                                + "localStorage.setItem('footy_v2_display_prefs', "
                                + f"JSON.stringify({{ theme: '{theme_name}', contrast: '{contrast_mode}' }}));"
                            )
                            theme_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                            theme_page, theme_guard = open_guarded_page(theme_ctx)
                            theme_guard.clear()
                            theme_page.goto(
                                f"{base_url}/games/club_connect.html", wait_until="load"
                            )
                            theme_page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                            theme_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            theme_page.evaluate(_DISMISS_HTP_JS)
                            theme_page.wait_for_selector("#fa-daily-rollover-banner", timeout=5000)
                            # Trigger result modal so modal-daily-progress.css & .fa-modal-rollover-refresh-btn mount
                            theme_page.evaluate(
                                "() => new window.FootyUI.FootyModal({"
                                " gameId: 'club_connect', gameName: 'Club Connect',"
                                " emoji: '🔗', puzzleNum: window.PUZZLE_NUMBER"
                                " }).show({"
                                " won: false, gameId: 'club_connect', title: 'GAME OVER',"
                                " message: 'Audit', score: 0, maxScore: 5"
                                " })"
                            )
                            theme_page.wait_for_selector(
                                "#fa-modal-rollover-refresh-btn", timeout=5000
                            )
                            local_post_rollover["themes"][f"{theme_name}:{contrast_mode}"] = (
                                theme_page.evaluate(_MEASURE_ROLLOVER_BANNER_JS)
                            )
                            theme_guard.assert_no_errors(
                                f"post_rollover_theme:{theme_name}:{contrast_mode}"
                            )
                        finally:
                            theme_ctx.close()
                finally:
                    browser.close()

            return {"narrow": local_narrow, "post_rollover": local_post_rollover}

        def _run_desktop_pass(base_url: str) -> dict[str, Any]:
            local_desktop_cls: dict[str, dict[str, Any]] = {}
            local_desktop_screenshots: dict[str, Any] = {}
            local_returning_lobbies: dict[str, dict[str, dict[str, Any]]] = {}
            local_daily_sweep_lobbies: dict[str, dict[str, dict[str, Any]]] = {}

            returning_storage = _build_returning_user_lobby_storage(embedded_puzzle_date)
            daily_sweep_storage = _build_daily_sweep_lobby_storage(embedded_puzzle_date)

            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(**launch_kwargs)
                try:
                    # Pass 4: Desktop (1280x800) CLS budget sweep across all routes
                    desktop_ctx = browser.new_context(
                        viewport=DESKTOP_VIEWPORT,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    try:
                        desktop_ctx.clock.install(time=embedded_puzzle_clock_iso)
                        install_external_route_blocker(desktop_ctx)
                        desktop_ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_consent', 'accepted');" + htp_seen_init_js
                        )
                        desktop_ctx.add_init_script(f"({_INSTALL_CLS_OBSERVER_JS})();")
                        desktop_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                        desktop_page, desktop_guard = open_guarded_page(desktop_ctx)
                        for route in ALL_ROUTES:
                            desktop_guard.clear()
                            rkind = route_fold_kind(route)
                            desktop_page.goto(f"{base_url}{route}", wait_until="load")
                            if rkind != "content":
                                desktop_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                            desktop_cls = desktop_page.evaluate(_READ_CLS_JS)
                            local_desktop_cls[route] = {
                                "cls_desktop": desktop_cls["cls"],
                                "cls_desktop_sources": desktop_cls["sources"],
                            }
                            if cls.artifact_dir is not None:
                                desktop_page.evaluate(_DISMISS_HTP_JS)
                                local_desktop_screenshots[route] = _capture_viewport_screenshot(
                                    desktop_page, route, cls.artifact_dir, "desktop_1280x800"
                                )
                            desktop_guard.assert_no_errors(f"desktop_cls:{route}")
                    finally:
                        desktop_ctx.close()

                    # Pass 7: Seeded returning-user lobby pass at 390x844 and 320x568 across /, /es/, /pt/
                    for vp_label, vp in (
                        ("390x844", MOBILE_VIEWPORT),
                        ("320x568", NARROW_VIEWPORT),
                    ):
                        ret_ctx = browser.new_context(
                            viewport=vp,
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        try:
                            ret_ctx.clock.install(time=embedded_puzzle_clock_iso)
                            install_external_route_blocker(ret_ctx)
                            ret_ctx.add_init_script(_storage_init_script(returning_storage))
                            ret_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                            ret_page, ret_guard = open_guarded_page(ret_ctx)
                            for route in LOBBY_ROUTES:
                                ret_guard.clear()
                                ret_page.goto(f"{base_url}{route}", wait_until="load")
                                ret_page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                                ret_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                                ret_page.wait_for_selector(
                                    "#fa-daily-progress-strip:not(.hidden)", timeout=5000
                                )
                                ret_page.wait_for_selector(
                                    "#fa-hub-arcade-streak-pill", timeout=5000
                                )
                                mob_metrics = ret_page.evaluate(
                                    _MEASURE_MOBILE_JS,
                                    {
                                        "routeKind": "lobby",
                                        "foldHeight": vp["height"],
                                        "minTouchPx": min_touch_px,
                                    },
                                )
                                ret_controls = ret_page.evaluate(_MEASURE_RETURNING_USER_LOBBY_JS)
                                if cls.artifact_dir is not None and vp_label == "390x844":
                                    _capture_viewport_screenshot(
                                        ret_page,
                                        route,
                                        cls.artifact_dir,
                                        "returning_lobby_390x844",
                                    )
                                ret_guard.assert_no_errors(f"returning_lobby:{route}:{vp_label}")
                                local_returning_lobbies.setdefault(route, {})[vp_label] = {
                                    "overflow_px": mob_metrics["overflowPx"],
                                    "fold": mob_metrics["fold"],
                                    "undersized_count": mob_metrics["undersizedCount"],
                                    "undersized_targets": mob_metrics["undersizedTargets"],
                                    "hitbox_overlaps": mob_metrics["hitboxOverlaps"],
                                    "clipped_controls": mob_metrics["clippedControls"],
                                    "controls": ret_controls["controls"],
                                    "card_badges": ret_controls["cardBadges"],
                                }
                        finally:
                            ret_ctx.close()

                    # Pass 8: Default-motion full daily-sweep lobby pass (NO reduced_motion="reduce")
                    for vp_label, vp in (
                        ("390x844", MOBILE_VIEWPORT),
                        ("320x568", NARROW_VIEWPORT),
                    ):
                        sweep_ctx = browser.new_context(
                            viewport=vp,
                            service_workers="block",
                        )
                        try:
                            sweep_ctx.clock.install(time=embedded_puzzle_clock_iso)
                            install_external_route_blocker(sweep_ctx)
                            sweep_ctx.add_init_script(
                                _storage_init_script(
                                    daily_sweep_storage, clear_session_storage=True
                                )
                            )
                            sweep_ctx.add_init_script(f"({_INSTALL_FETCH_TRACKER_JS})();")
                            sweep_page, sweep_guard = open_guarded_page(sweep_ctx)
                            for route in LOBBY_ROUTES:
                                sweep_guard.clear()
                                sweep_page.goto(f"{base_url}{route}", wait_until="load")
                                sweep_page.wait_for_selector(
                                    "#fa-daily-progress-strip.is-daily-sweep", timeout=5000
                                )
                                reduced_motion_matched = bool(
                                    sweep_page.evaluate(
                                        "() => window.matchMedia('(prefers-reduced-motion: reduce)').matches"
                                    )
                                )
                                sweep_state = sweep_page.evaluate(_MEASURE_DAILY_SWEEP_LOBBY_JS)
                                sweep_page.evaluate(_WAIT_DEFERRED_STYLES_JS)
                                sweep_page.evaluate(_WAIT_FETCHES_SETTLED_JS)
                                sweep_mob = sweep_page.evaluate(
                                    _MEASURE_MOBILE_JS,
                                    {
                                        "routeKind": "lobby",
                                        "foldHeight": vp["height"],
                                        "minTouchPx": min_touch_px,
                                    },
                                )
                                if cls.artifact_dir is not None and vp_label == "390x844":
                                    _capture_viewport_screenshot(
                                        sweep_page,
                                        route,
                                        cls.artifact_dir,
                                        "daily_sweep_lobby_390x844",
                                    )
                                sweep_guard.assert_no_errors(
                                    f"daily_sweep_lobby:{route}:{vp_label}"
                                )
                                local_daily_sweep_lobbies.setdefault(route, {})[vp_label] = {
                                    "reduced_motion_matched": reduced_motion_matched,
                                    "has_daily_sweep_class": bool(
                                        sweep_state["hasDailySweepClass"]
                                    ),
                                    "confetti_present": bool(sweep_state["confettiPresent"]),
                                    "confetti_piece_count": int(sweep_state["confettiPieceCount"]),
                                    "all_done_badge_visible": bool(
                                        sweep_state["allDoneBadgeVisible"]
                                    ),
                                    "share_scorecard_visible": bool(
                                        sweep_state["shareScorecardVisible"]
                                    ),
                                    "share_image_visible": bool(sweep_state["shareImageVisible"]),
                                    "overflow_px": sweep_mob["overflowPx"],
                                    "clipped_controls": sweep_mob["clippedControls"],
                                }
                        finally:
                            sweep_ctx.close()
                finally:
                    browser.close()

            return {
                "desktop_cls": local_desktop_cls,
                "desktop_screenshots": local_desktop_screenshots,
                "returning_user_lobbies": local_returning_lobbies,
                "daily_sweep_lobbies": local_daily_sweep_lobbies,
            }

        with (
            LocalStaticServer(REPO_ROOT) as server,
            ThreadPoolExecutor(max_workers=4) as executor,
        ):
            mobile_future = executor.submit(_run_mobile_pass, server.base_url)
            narrow_future = executor.submit(_run_narrow_pass, server.base_url)
            desktop_future = executor.submit(_run_desktop_pass, server.base_url)
            overlay_theme_future = executor.submit(_run_overlay_and_theme_passes, server.base_url)
            mobile_result = mobile_future.result()
            narrow_result = narrow_future.result()
            desktop_result = desktop_future.result()
            overlay_theme_result = overlay_theme_future.result()

        routes_data.update(mobile_result["routes"])
        for route, narrow_fields in narrow_result["narrow"].items():
            routes_data[route].update(narrow_fields)
        post_rollover_data = narrow_result["post_rollover"]
        for route, cls_fields in desktop_result["desktop_cls"].items():
            routes_data[route]["cls_desktop"] = cls_fields["cls_desktop"]
            routes_data[route]["cls_desktop_sources"] = cls_fields["cls_desktop_sources"]
        editorial_data["default"].update(mobile_result["editorial_default"])
        editorial_data["dark"].update(overlay_theme_result["editorial_dark"])
        for route, shot_entry in mobile_result["screenshots"].items():
            screenshot_manifest[route] = dict(shot_entry)
        for route, desktop_shot in desktop_result["desktop_screenshots"].items():
            screenshot_manifest.setdefault(route, {})["desktop"] = desktop_shot
        default_motion_celebration = overlay_theme_result["celebration"]
        returning_user_lobbies = desktop_result["returning_user_lobbies"]
        daily_sweep_lobbies = desktop_result["daily_sweep_lobbies"]

        elapsed_seconds = round(time.monotonic() - started, 2)
        cls.audit_report = {
            "generated_at_utc": datetime.now(UTC).isoformat(),
            "elapsed_seconds": elapsed_seconds,
            "route_count": len(ALL_ROUTES),
            "core_route_count": len(CORE_ROUTES),
            "non_core_route_count": len(NON_CORE_REPRESENTATIVE_ROUTES),
            "routes": routes_data,
            "editorial": editorial_data,
            "high_contrast": high_contrast_data,
            "post_rollover": post_rollover_data,
            "default_motion_celebration": default_motion_celebration,
            "returning_user_lobbies": returning_user_lobbies,
            "daily_sweep_lobbies": daily_sweep_lobbies,
            "overlays": overlays_data,
            "synthetic_dom_checks": synthetic_dom_checks,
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
                "below_fold_league_hub_routes": [
                    r
                    for r, m in routes_data.items()
                    if m["fold"]["kind"] == "league_hub"
                    and m["fold"]["firstCard"] is not None
                    and float(m["fold"]["firstCard"]["bottom"]) > fold_height
                ],
                "total_undersized_touch_targets": sum(
                    int(m["undersized_count"]) for m in routes_data.values()
                ),
                "total_below_fold_undersized_touch_targets": sum(
                    int(m["below_fold_undersized_count"]) for m in routes_data.values()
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

    def test_all_routes_audited_within_runtime_budget(self) -> None:
        self.assertEqual(len(self.audit_report["routes"]), len(ALL_ROUTES))
        self.assertEqual(self.audit_report["core_route_count"], 28)
        self.assertEqual(
            self.audit_report["non_core_route_count"], len(NON_CORE_REPRESENTATIVE_ROUTES)
        )
        # Budget sized for the expanded 86-route + returning-user/daily-sweep lobby
        # matrix when running concurrently under CI=true PY_TEST_JOBS=2.
        runtime_budget_seconds = 150.0
        self.assertLessEqual(
            self.audit_report["elapsed_seconds"],
            runtime_budget_seconds,
            (
                f"Visual rubric audit took {self.audit_report['elapsed_seconds']}s "
                f"(budget <= {runtime_budget_seconds:g}s)"
            ),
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

    def test_compact_mobile_input_fold_and_hud_heights(self) -> None:
        failures = evaluate_compact_mobile_input_fold(self.audit_report["routes"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_compact_mobile_more_or_less_fold_and_hud_height(self) -> None:
        failures = evaluate_compact_mobile_more_or_less_fold(
            self.audit_report["routes"], self.baseline
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_touch_targets_above_the_fold(self) -> None:
        failures = evaluate_touch_targets(self.audit_report["routes"], self.baseline)
        failures.extend(evaluate_hitbox_overlaps(self.audit_report["routes"], self.baseline))
        self.assertEqual(failures, [], "\n".join(failures))

    def test_below_fold_controls_touch_targets_and_clipping(self) -> None:
        failures = evaluate_below_fold_controls(self.audit_report["routes"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_interactive_overlays_touch_targets_and_overlaps(self) -> None:
        self.assertEqual(len(self.audit_report["overlays"]), 9)
        result_modal_390 = self.audit_report["overlays"]["result_modal:/games/played_with.html"][
            "390x844"
        ]
        self.assertTrue(
            result_modal_390.get("hasMilestoneBanner"),
            "Expected #fa-modal-milestone-banner to be visible during #result-modal audit",
        )
        self.assertTrue(
            result_modal_390.get("hasAllDoneCta"),
            "Expected #fa-modal-all-done-cta to be visible during #result-modal audit",
        )
        failures = evaluate_interactive_overlays(self.audit_report["overlays"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_editorial_design_tokens_and_typography(self) -> None:
        failures = evaluate_editorial_design(self.audit_report["editorial"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_high_contrast_mode_audit(self) -> None:
        failures = evaluate_high_contrast(self.audit_report["high_contrast"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_post_rollover_banner_fold_targets_and_contrast(self) -> None:
        fold_height = int(self.baseline["above_the_fold"]["fold_height_px"])
        min_touch_px = int(self.baseline["touch_targets"]["min_size_px"])
        failures = evaluate_post_rollover_audit(
            self.audit_report["post_rollover"],
            fold_height=fold_height,
            min_touch_px=min_touch_px,
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_default_motion_celebration(self) -> None:
        failures = evaluate_default_motion_celebration(
            self.audit_report["default_motion_celebration"], self.baseline
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_returning_user_lobby_layout_and_controls(self) -> None:
        failures = evaluate_returning_user_lobbies(
            self.audit_report["returning_user_lobbies"], self.baseline
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_daily_sweep_lobby_celebration_default_motion(self) -> None:
        failures = evaluate_daily_sweep_lobbies(
            self.audit_report["daily_sweep_lobbies"], self.baseline
        )
        self.assertEqual(failures, [], "\n".join(failures))

    def test_cls_budget_all_routes(self) -> None:
        failures = evaluate_cls_budget(self.audit_report["routes"], self.baseline)
        self.assertEqual(failures, [], "\n".join(failures))

    def test_baseline_drift_guard(self) -> None:
        failures = evaluate_baseline_drift(self.audit_report, self.baseline)
        self.assertEqual(
            failures,
            [],
            "Stale baseline slack detected; tighten tests/visual_rubric_baseline.json:\n"
            + "\n".join(failures),
        )

    def test_visual_rubric_artifacts_and_ratchet_failure_guards(self) -> None:
        # 0. Verify route_to_slug emits collision-free slugs including pt_lobby and pt_*
        self.assertEqual(route_to_slug("/"), "en_lobby")
        self.assertEqual(route_to_slug("/es/"), "es_lobby")
        self.assertEqual(route_to_slug("/pt/"), "pt_lobby")
        self.assertEqual(route_to_slug("/pt/ligas/brasileirao/"), "pt_ligas_brasileirao")
        self.assertEqual(route_to_slug("/pt/offline.html"), "pt_offline")
        self.assertEqual(baseline_route_key("/answers/2026-12-31/"), "/answers/<latest>/")
        self.assertEqual(
            baseline_route_key("/es/respuestas/2026-12-31/"), "/es/respuestas/<latest>/"
        )
        self.assertEqual(baseline_route_key("/pt/respostas/2026-12-31/"), "/pt/respostas/<latest>/")
        self.assertEqual(baseline_route_key("/pt/respostas/"), "/pt/respostas/")
        self.assertEqual(len(PT_GAME_ROUTES), len(GAME_MODES))
        all_slugs = [route_to_slug(r) for r in ALL_ROUTES]
        self.assertEqual(
            len(set(all_slugs)), len(ALL_ROUTES), "Duplicate screenshot slugs detected"
        )

        # 0b. Verify live synthetic DOM checks for scroll-clipped overlays & compact 57,255,20 neon
        syn_dom = self.audit_report.get("synthetic_dom_checks", {})
        scroll_clip_res = syn_dom.get("overlay_scroll_clip", {})
        overlaps = scroll_clip_res.get("hitboxOverlaps", [])
        self.assertEqual(
            len(overlaps),
            1,
            f"Expected exactly 1 true overlap (#overlap-a <-> #overlap-b) and 0 scroll-clipped overlaps, got: {overlaps}",
        )
        self.assertEqual(
            {overlaps[0]["first"], overlaps[0]["second"]}, {"#overlap-a", "#overlap-b"}
        )
        compact_neon_res = syn_dom.get("editorial_compact_neon_dark", {})
        self.assertTrue(
            any(
                "57,255,20" in v.replace(" ", "") for v in compact_neon_res.get("neonRootVars", [])
            ),
            f"Expected compact 57,255,20 neon root var detection, got: {compact_neon_res.get('neonRootVars')}",
        )
        self.assertIn("zero_neon_leaks", compact_neon_res.get("checks", {}))
        self.assertFalse(compact_neon_res["checks"]["zero_neon_leaks"])

        # 1. Verify summary.json and viewport-clipped PNGs when artifact dir is configured,
        #    or verify JSON serialization cleanly when running locally without artifact dir.
        if self.artifact_dir is not None:
            summary_path = self.artifact_dir / "summary.json"
            self.assertTrue(summary_path.is_file(), "Missing summary.json in artifact dir")
            loaded = json.loads(summary_path.read_text(encoding="utf-8"))
            self.assertEqual(loaded["route_count"], len(ALL_ROUTES))
            self.assertEqual(len(loaded["overlays"]), 9)
            for hc_mode in ("light", "dark"):
                self.assertEqual(
                    set(loaded["high_contrast"][hc_mode].keys()),
                    set(EDITORIAL_REPRESENTATIVE_ROUTES),
                )
            self.assertTrue(loaded["default_motion_celebration"]["celebration_observed"])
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
                self.assertEqual(loaded["route_count"], len(ALL_ROUTES))
                self.assertEqual(len(loaded["overlays"]), 9)
                for hc_mode in ("light", "dark"):
                    self.assertEqual(
                        set(loaded["high_contrast"][hc_mode].keys()),
                        set(EDITORIAL_REPRESENTATIVE_ROUTES),
                    )
                self.assertTrue(loaded["default_motion_celebration"]["celebration_observed"])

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
                "below_fold_undersized_count": 99,
                "below_fold_undersized_targets": [
                    {"selector": "footer a.tiny-link", "width": 30.0, "height": 20.0, "top": 1120.0}
                ],
                "below_fold_clipped_320_controls": [
                    {
                        "selector": "summary.wide-faq",
                        "left": 0.0,
                        "right": 356.0,
                        "viewportWidth": 320,
                    }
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
            },
            "/leagues/europa-league/": {
                "overflow_390_px": 0,
                "overflow_320_px": 0,
                "fold": {
                    "kind": "league_hub",
                    "firstCard": {
                        "selector": 'a[data-game-id="top_scorers"]',
                        "top": 860.0,
                        "bottom": 1080.0,
                        "width": 350.0,
                        "height": 220.0,
                    },
                },
                "undersized_count": 99,
                "undersized_targets": [
                    {"selector": "a.tiny-hub-chip", "width": 24.0, "height": 24.0, "top": 140.0}
                ],
                "below_fold_undersized_count": 0,
                "below_fold_undersized_targets": [],
                "below_fold_clipped_320_controls": [],
                "hitbox_overlaps_390": [],
                "hitbox_overlaps_320": [],
                "clipped_320_controls": [],
                "cls_mobile": 0.0,
                "cls_mobile_sources": [],
                "cls_desktop": 0.0,
                "cls_desktop_sources": [],
            },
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
        self.assertTrue(
            any(
                "/leagues/europa-league/" in msg and 'a[data-game-id="top_scorers"]' in msg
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
        self.assertTrue(
            any(
                "/leagues/europa-league/" in msg and "a.tiny-hub-chip" in msg
                for msg in touch_failures
            )
        )
        below_fold_failures = evaluate_below_fold_controls(synthetic_routes, self.baseline)
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "footer a.tiny-link" in msg
                for msg in below_fold_failures
            )
        )
        self.assertTrue(
            any(
                "/games/top_transfers.html" in msg and "summary.wide-faq" in msg
                for msg in below_fold_failures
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
                    "score": 8,
                    "maxScore": 10,
                    "checks": {
                        "data_theme_dark": True,
                        "background_0f172a": False,
                        "surface_1e293b": True,
                        "body_ink_f8fafc": False,
                        "primary_emerald_dark": True,
                        "accent_amber_dark": True,
                        "error_dark": True,
                        "h1_barlow_condensed": True,
                        "body_plus_jakarta_sans": True,
                        "zero_horizontal_overflow": True,
                    },
                    "neonRootVars": [
                        "--fa-accent-cyan: #00f0ff",
                        "--fa-accent-cyan-rgb: 0, 240, 255",
                        "--fa-regressed-neon: #39ff14",
                    ],
                    "neonElementCount": 99,
                    "neonElements": [
                        {
                            "selector": "#dark-neon-cta",
                            "prop": "color",
                            "value": "rgb(0, 240, 255)",
                        }
                    ],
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
        self.assertTrue(
            any(
                "[dark] /games/top_transfers.html" in msg
                and "#dark-neon-cta" in msg
                and "rgb(0, 240, 255)" in msg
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
            },
            "result_modal:/games/played_with.html": {
                "320x568": {
                    "found": True,
                    "controlCount": 12,
                    "undersizedCount": 12,
                    "undersizedTargets": [
                        {
                            "selector": "#fa-modal-milestone-share-btn",
                            "width": 80.0,
                            "height": 28.0,
                            "top": 420.0,
                        },
                        *[
                            {
                                "selector": f"button.synthetic-small-{idx}",
                                "width": 32.0,
                                "height": 32.0,
                                "top": 460.0 + idx * 10,
                            }
                            for idx in range(11)
                        ],
                    ],
                    "hitboxOverlaps": [],
                    "clippedControls": [
                        {
                            "selector": "#fa-modal-all-done-cta",
                            "left": 0.0,
                            "right": 342.0,
                            "viewportWidth": 320,
                        }
                    ],
                }
            },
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
        self.assertTrue(
            any(
                "result_modal:/games/played_with.html" in msg
                and "#fa-modal-milestone-share-btn" in msg
                for msg in overlay_failures
            )
        )
        self.assertTrue(
            any(
                "result_modal:/games/played_with.html" in msg and "#fa-modal-all-done-cta" in msg
                for msg in overlay_failures
            )
        )
        hc_failures = evaluate_high_contrast(
            {
                "light": {
                    "/": {
                        "dataTheme": "light",
                        "dataContrast": "default",
                        "accentRgb": "6, 95, 70",
                        "ctaStart": "#047857",
                        "ctaText": "#ffffff",
                        "bodyBg": "rgb(248, 250, 252)",
                        "bodyColor": "rgb(148, 163, 184)",
                        "bodyContrastRatio": 2.4,
                        "ctaContrastRatio": 3.1,
                        "overflowPx": 12,
                    }
                },
                "dark": {
                    "/": {
                        "dataTheme": "light",
                        "dataContrast": "default",
                        "accentRgb": "140, 45, 11",
                        "ctaStart": "#f5793a",
                        "ctaText": "#ffffff",
                        "bodyBg": "rgb(15, 23, 42)",
                        "bodyColor": "rgb(51, 65, 85)",
                        "bodyContrastRatio": 1.8,
                        "ctaContrastRatio": 2.9,
                        "overflowPx": 8,
                        "accentTokenRatios": {
                            "--fa-accent-purple": {
                                "value": "#6b21a8",
                                "vsBody": 1.98,
                                "vsCard": 1.61,
                                "minRatio": 1.61,
                            }
                        },
                        "failingAccentElements": [
                            {
                                "tag": "span",
                                "classes": "fa-accent-purple-text",
                                "text": "MORE OR LESS",
                                "color": "rgb(107, 33, 168)",
                                "bg": "rgb(30, 41, 59)",
                                "ratio": 1.61,
                            }
                        ],
                    }
                },
            },
            self.baseline,
        )
        self.assertTrue(
            any(
                "[high-contrast:light]" in msg and "data-contrast='high'" in msg
                for msg in hc_failures
            )
        )
        self.assertTrue(
            any("[high-contrast:light]" in msg and "overflow" in msg for msg in hc_failures)
        )
        self.assertTrue(
            any(
                "[high-contrast:light]" in msg and "body contrast ratio" in msg
                for msg in hc_failures
            )
        )
        self.assertTrue(
            any("[high-contrast:dark]" in msg and "data-theme='dark'" in msg for msg in hc_failures)
        )
        self.assertTrue(
            any(
                "[high-contrast:dark]" in msg and "body contrast ratio" in msg
                for msg in hc_failures
            )
        )
        self.assertTrue(
            any(
                "[high-contrast:dark]" in msg and "--fa-accent-purple" in msg for msg in hc_failures
            )
        )
        self.assertTrue(
            any(
                "[high-contrast:dark]" in msg and "rendered accent element(s)" in msg
                for msg in hc_failures
            )
        )

        # 3. Verify baseline drift guard fails on stale integer slack (>0) and CLS slack (>0.03)
        drift_failures = evaluate_baseline_drift(
            {
                "routes": {
                    "/": {
                        "overflow_390_px": 0,
                        "overflow_320_px": 0,
                        "fold": {"kind": "lobby", "gridTop": 220.0},
                        "undersized_count": 0,
                        "hitbox_overlaps_390": [],
                        "hitbox_overlaps_320": [],
                        "clipped_320_controls": [],
                        "below_fold_undersized_count": 0,
                        "below_fold_clipped_320_controls": [],
                        "cls_mobile": 0.10,
                        "cls_desktop": 0.0,
                    }
                },
                "overlays": {
                    "stats_modal:/": {
                        "390x844": {
                            "undersizedTargets": [],
                            "hitboxOverlaps": [],
                            "clippedControls": [],
                        }
                    }
                },
                "editorial": {
                    "dark": {
                        "/": {
                            "score": 11,
                            "neonRootVars": [],
                            "neonElementCount": 0,
                        }
                    }
                },
                "high_contrast": {"light": {}, "dark": {}},
            },
            {
                "horizontal_overflow": {"max_overflow_routes": 1, "per_route_max_clipped_320": {}},
                "above_the_fold": {
                    "fold_height_px": 844,
                    "max_below_fold_routes": 0,
                    "allowed_missing_grid_routes": ["/"],
                },
                "touch_targets": {
                    "max_total_undersized": 2,
                    "max_hitbox_overlaps": 0,
                    "per_route_max_undersized": {"/": 1},
                },
                "below_fold_controls": {"max_total_undersized": 0, "per_route_max_undersized": {}},
                "interactive_overlays": {
                    "per_overlay_caps": {"stats_modal:/": {"390x844": {"max_overlaps": 3}}}
                },
                "editorial_design": {
                    "max_neon_root_vars": {"dark": 1},
                    "max_neon_elements_per_route": {"dark": {"/": 5}},
                },
                "high_contrast": {},
                "cls": {"per_route_max_cls": {"/": {"390x844": 0.25}}},
            },
        )
        self.assertTrue(any("max_overflow_routes" in msg for msg in drift_failures))
        self.assertTrue(any("allowed_missing_grid_routes" in msg for msg in drift_failures))
        self.assertTrue(
            any("touch_targets.per_route_max_undersized" in msg for msg in drift_failures)
        )
        self.assertTrue(
            any("stats_modal:/" in msg and "max_overlaps" in msg for msg in drift_failures)
        )
        self.assertTrue(any("max_neon_elements_per_route" in msg for msg in drift_failures))
        self.assertTrue(any("cls.per_route_max_cls" in msg for msg in drift_failures))

        motion_failures = evaluate_default_motion_celebration(
            {
                "result_modal_visible": False,
                "celebration_observed": False,
                "reduced_motion_matched": True,
            },
            self.baseline,
        )
        self.assertEqual(len(motion_failures), 3)

        returning_failures = evaluate_returning_user_lobbies(
            {
                "/pt/": {
                    "390x844": {
                        "overflow_px": 14,
                        "fold": {
                            "kind": "lobby",
                            "gridTop": 640.0,
                            "fullCardsAbove": 0,
                            "cardHeadersAbove": 1,
                        },
                        "undersized_count": 2,
                        "undersized_targets": [
                            {
                                "selector": "#fa-hub-share-image-btn",
                                "width": 32.0,
                                "height": 32.0,
                                "top": 220.0,
                            }
                        ],
                        "hitbox_overlaps": [
                            {
                                "first": "#fa-hub-share-scorecard-btn",
                                "second": "#fa-hub-share-image-btn",
                                "overlapX": 6.0,
                                "overlapY": 6.0,
                            }
                        ],
                        "clipped_controls": [],
                        "controls": {
                            "progressStrip": {"found": True, "visible": True, "clipped": False},
                            "streakPill": {"found": False, "visible": False, "clipped": False},
                            "shareScorecardBtn": {"found": True, "visible": True, "clipped": False},
                            "shareImageBtn": {"found": True, "visible": True, "clipped": False},
                            "nextGameCta": {"found": True, "visible": True, "clipped": False},
                        },
                        "card_badges": {
                            "won": {"found": True, "visible": True, "clipped": False},
                            "partial": {"found": False, "visible": False, "clipped": False},
                            "loss": {"found": True, "visible": True, "clipped": False},
                            "in_progress": {"found": True, "visible": True, "clipped": False},
                        },
                    },
                    "320x568": {
                        "overflow_px": 0,
                        "fold": {"kind": "lobby", "gridTop": 380.0},
                        "undersized_count": 0,
                        "undersized_targets": [],
                        "hitbox_overlaps": [],
                        "clipped_controls": [
                            {
                                "selector": "#fa-hub-next-game-cta",
                                "left": 0.0,
                                "right": 344.0,
                                "viewportWidth": 320,
                            }
                        ],
                        "controls": {
                            "progressStrip": {"found": True, "visible": True, "clipped": False},
                            "streakPill": {"found": True, "visible": True, "clipped": False},
                            "shareScorecardBtn": {"found": True, "visible": True, "clipped": False},
                            "shareImageBtn": {"found": True, "visible": True, "clipped": False},
                            "nextGameCta": {
                                "found": True,
                                "visible": True,
                                "clipped": True,
                                "left": 0.0,
                                "right": 344.0,
                                "viewportWidth": 320,
                            },
                        },
                        "card_badges": {
                            "won": {"found": True, "visible": True, "clipped": False},
                            "partial": {"found": True, "visible": True, "clipped": False},
                            "loss": {"found": True, "visible": True, "clipped": False},
                            "in_progress": {"found": True, "visible": True, "clipped": False},
                        },
                    },
                }
            },
            self.baseline,
        )
        self.assertTrue(any("horizontal overflow=14px" in msg for msg in returning_failures))
        self.assertTrue(any("#fa-hub-arcade-streak-pill" in msg for msg in returning_failures))
        self.assertTrue(any("card status badge 'partial'" in msg for msg in returning_failures))
        self.assertTrue(any("#games-grid starts too low" in msg for msg in returning_failures))
        self.assertTrue(
            any("320x568" in msg and "#fa-hub-next-game-cta" in msg for msg in returning_failures)
        )

        sweep_failures = evaluate_daily_sweep_lobbies(
            {
                "/pt/": {
                    "390x844": {
                        "reduced_motion_matched": True,
                        "has_daily_sweep_class": False,
                        "confetti_present": False,
                        "confetti_piece_count": 0,
                        "all_done_badge_visible": False,
                        "share_scorecard_visible": False,
                        "share_image_visible": False,
                        "overflow_px": 10,
                        "clipped_controls": [],
                    },
                    "320x568": {
                        "reduced_motion_matched": False,
                        "has_daily_sweep_class": True,
                        "confetti_present": True,
                        "confetti_piece_count": 20,
                        "all_done_badge_visible": True,
                        "share_scorecard_visible": True,
                        "share_image_visible": True,
                        "overflow_px": 0,
                        "clipped_controls": [
                            {
                                "selector": "#fa-hub-share-image-btn",
                                "left": 260.0,
                                "right": 340.0,
                                "viewportWidth": 320,
                            }
                        ],
                    },
                }
            },
            self.baseline,
        )
        self.assertTrue(any("prefers-reduced-motion: reduce" in msg for msg in sweep_failures))
        self.assertTrue(any("is-daily-sweep" in msg for msg in sweep_failures))
        self.assertTrue(any("#fa-lobby-sweep-confetti" in msg for msg in sweep_failures))
        self.assertTrue(any("horizontal overflow=10px" in msg for msg in sweep_failures))
        self.assertTrue(
            any("320x568" in msg and "#fa-hub-share-image-btn" in msg for msg in sweep_failures)
        )

        ret_drift_failures = evaluate_baseline_drift(
            {
                "routes": {},
                "overlays": {},
                "editorial": {},
                "high_contrast": {},
                "returning_user_lobbies": {
                    "/": {
                        "390x844": {
                            "overflow_px": 0,
                            "undersized_count": 0,
                            "hitbox_overlaps": [],
                            "clipped_controls": [],
                        },
                        "320x568": {
                            "overflow_px": 0,
                            "undersized_count": 0,
                            "hitbox_overlaps": [],
                            "clipped_controls": [],
                        },
                    }
                },
            },
            {
                "returning_user_lobbies": {
                    "max_overflow_px": 2,
                    "max_clipped_320": 1,
                    "max_undersized": 1,
                    "max_overlaps": 1,
                }
            },
        )
        self.assertTrue(
            any("returning_user_lobbies.max_overflow_px" in msg for msg in ret_drift_failures)
        )
        self.assertTrue(
            any("returning_user_lobbies.max_clipped_320" in msg for msg in ret_drift_failures)
        )
        self.assertTrue(
            any("returning_user_lobbies.max_undersized" in msg for msg in ret_drift_failures)
        )
        self.assertTrue(
            any("returning_user_lobbies.max_overlaps" in msg for msg in ret_drift_failures)
        )


class TestResultModalShareCardAndDrawer(unittest.TestCase):
    """Playwright visual rubric checks for the promoted Share Card and collapsible secondary drawer."""

    server: LocalStaticServer
    base_url: str
    pw: Any
    browser: Any

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = LocalStaticServer(REPO_ROOT)
        cls.server.__enter__()
        cls.base_url = cls.server.base_url
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls) -> None:
        if getattr(cls, "browser", None):
            cls.browser.close()
        if getattr(cls, "pw", None):
            cls.pw.stop()
        if getattr(cls, "server", None):
            cls.server.__exit__(None, None, None)

    def test_result_modal_share_card_above_fold_and_secondary_drawer(self) -> None:
        """Verify promoted #modal-emoji-preview fold bounds, collapsed scroll height, zero overflow, >=44px touch targets, and secondary drawer expansion."""
        routes = (
            ("/games/top_transfers.html", "top_transfers"),
            ("/es/games/top_transfers.html", "top_transfers"),
            ("/games/top_transfers_d1.html", "top_transfers"),
            ("/games/this_and_that.html", "this_and_that"),
        )
        viewports = (
            ("390x844", MOBILE_VIEWPORT, 794, 780),
            ("320x568", NARROW_VIEWPORT, 550, 840),
        )
        embedded_puzzle_date = _get_embedded_puzzle_utc_date(
            "top_transfers", "games/top_transfers.html"
        )
        embedded_puzzle_clock_iso = f"{embedded_puzzle_date}T12:00:00Z"
        for route, game_id in routes:
            for vp_label, viewport, max_emoji_bottom, max_card_scroll_h in viewports:
                with self.subTest(route=route, viewport=vp_label):
                    ctx = self.browser.new_context(viewport=viewport, service_workers="block")
                    ctx.clock.install(time=embedded_puzzle_clock_iso)
                    ctx.add_init_script(
                        "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        f"localStorage.setItem('footy_v2_{game_id}_htp_seen', '1');"
                        f"localStorage.setItem('footy_rules_seen_{game_id}', '1');"
                    )
                    try:
                        page, guard = open_guarded_page(ctx)
                        install_external_route_blocker(page)
                        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                        page.wait_for_function(
                            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                            timeout=10000,
                        )
                        page.evaluate(
                            """(gid) => {
                                const modal = new window.FootyUI.FootyModal({
                                    modalId: 'result-modal',
                                    scoreId: 'modal-score',
                                    streakId: 'modal-streak',
                                    backInTimeContainerId: 'back-in-time-container',
                                });
                                modal.show({
                                    gameId: gid,
                                    puzzleNum: 157,
                                    won: true,
                                    outcome: 'partial',
                                    score: 3,
                                    maxScore: 5,
                                    streak: 4,
                                    bestStreak: 9,
                                    arcadeStreak: 4,
                                    skipConfetti: true,
                                    guessHistory: gid === 'top_transfers'
                                        ? [{ action: 'guess', outcome: 'correct', label: 'Jude Bellingham' }]
                                        : undefined,
                                    backInTimeLinks: [
                                        { label: 'Yesterday #156', href: '/games/top_transfers_d1.html', status: 'unplayed' },
                                        { label: '2 days ago #155', href: '/games/top_transfers_d2.html', status: 'won' },
                                    ],
                                });
                            }""",
                            game_id,
                        )
                        page.wait_for_selector("#result-modal:not(.hidden)", timeout=5000)
                        page.wait_for_timeout(350)

                        metrics = page.evaluate(
                            """() => {
                                const card = document.querySelector('#result-modal .fa-modal-card');
                                const emoji = document.getElementById('modal-emoji-preview');
                                const actionZone = document.getElementById('fa-modal-action-zone');
                                const drawer = document.getElementById('fa-modal-secondary-drawer');
                                const eRect = emoji ? emoji.getBoundingClientRect() : null;
                                const aRect = actionZone ? actionZone.getBoundingClientRect() : null;
                                const controls = Array.from(
                                    document.querySelectorAll('#result-modal button, #result-modal a, #result-modal input, #result-modal summary')
                                ).filter((el) => {
                                    const r = el.getBoundingClientRect();
                                    return r.width > 0 && r.height > 0;
                                });
                                const smallControls = controls
                                    .map((el) => ({
                                        id: el.id || el.className,
                                        height: Math.round(el.getBoundingClientRect().height * 10) / 10,
                                    }))
                                    .filter((c) => c.height < 44);
                                return {
                                    cardScrollHeight: card ? card.scrollHeight : null,
                                    cardOverflowX: card ? Math.max(0, card.scrollWidth - card.clientWidth) : null,
                                    docOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
                                    emojiBottom: eRect ? Math.round(eRect.bottom) : null,
                                    actionTop: aRect ? Math.round(aRect.top) : null,
                                    drawerTag: drawer ? drawer.tagName : null,
                                    drawerOpen: drawer ? drawer.open : null,
                                    smallControls,
                                };
                            }"""
                        )

                        self.assertIsNotNone(metrics["emojiBottom"])
                        self.assertLessEqual(
                            metrics["emojiBottom"],
                            max_emoji_bottom,
                            f"{route} ({vp_label}): #modal-emoji-preview bottom {metrics['emojiBottom']}px exceeds {max_emoji_bottom}px",
                        )
                        self.assertLessEqual(
                            metrics["emojiBottom"],
                            metrics["actionTop"] + 1,
                            f"{route} ({vp_label}): #modal-emoji-preview must sit above #fa-modal-action-zone",
                        )
                        self.assertLess(
                            metrics["cardScrollHeight"],
                            max_card_scroll_h,
                            f"{route} ({vp_label}): collapsed .fa-modal-card scrollHeight {metrics['cardScrollHeight']}px >= {max_card_scroll_h}px",
                        )
                        self.assertEqual(
                            metrics["cardOverflowX"],
                            0,
                            f"{route} ({vp_label}): horizontal overflow inside .fa-modal-card",
                        )
                        self.assertEqual(
                            metrics["docOverflowPx"],
                            0,
                            f"{route} ({vp_label}): document horizontal overflow",
                        )
                        self.assertEqual(
                            metrics["smallControls"],
                            [],
                            f"{route} ({vp_label}): interactive controls below 44px: {metrics['smallControls']}",
                        )
                        self.assertEqual(metrics["drawerTag"], "DETAILS")
                        self.assertFalse(metrics["drawerOpen"])

                        # Expand drawer via <summary> and verify secondary widgets become visible
                        page.locator("#fa-modal-secondary-summary").click()
                        page.wait_for_function(
                            "() => Boolean(document.getElementById('fa-modal-secondary-drawer')?.open)",
                            timeout=3000,
                        )
                        expanded_state = page.evaluate(
                            """() => {
                                const body = document.getElementById('fa-modal-secondary-body');
                                const ids = [
                                    'modal-arcade-streak-row',
                                    'fa-challenge-name-wrap',
                                    'bit-wrapper',
                                    'fa-modal-open-challenge',
                                ];
                                return ids.every((id) => {
                                    const el = document.getElementById(id);
                                    return Boolean(el && body && body.contains(el));
                                });
                            }"""
                        )
                        self.assertTrue(
                            expanded_state,
                            f"{route} ({vp_label}): secondary widgets must live inside #fa-modal-secondary-body",
                        )
                        guard.assert_no_errors(context=f"{route} ({vp_label})")
                    finally:
                        ctx.close()


class TestArchiveBrowserMobileLayout(unittest.TestCase):
    """Playwright visual rubric checks for the 90-day Archive Browser modal on mobile and desktop."""

    server: LocalStaticServer
    base_url: str
    pw: Any
    browser: Any

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = LocalStaticServer(REPO_ROOT)
        cls.server.__enter__()
        cls.base_url = cls.server.base_url
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls) -> None:
        if getattr(cls, "browser", None):
            cls.browser.close()
        if getattr(cls, "pw", None):
            cls.pw.stop()
        if getattr(cls, "server", None):
            cls.server.__exit__(None, None, None)

    def test_archive_browser_mobile_footer_touch_targets_and_chrome_ratio(self) -> None:
        """Verify 0px footer clipping, >=44x44px touch targets, 0 overlaps/overflow, and <35% fixed chrome across EN/ES/PT in light and dark modes."""
        routes = (
            "/games/club_connect.html",
            "/es/games/club_connect.html",
            "/pt/games/club_connect.html",
        )
        viewports = (
            ("320x568", NARROW_VIEWPORT, True),
            ("390x844", MOBILE_VIEWPORT, True),
            ("430x932", {"width": 430, "height": 932}, False),
        )
        themes = ("light", "dark")
        embedded_puzzle_date = _get_embedded_puzzle_utc_date(
            "club_connect", "games/club_connect.html"
        )
        embedded_puzzle_clock_iso = f"{embedded_puzzle_date}T12:00:00Z"

        measure_archive_js = """() => {
            const dialog = document.getElementById('fa-archive-dialog');
            if (!dialog) return { found: false };
            const dr = dialog.getBoundingClientRect();
            const hdr = dialog.querySelector('.fa-ab-hdr');
            const ftr = dialog.querySelector('.fa-ab-ftr');
            const jbtn = dialog.querySelector('.fa-ab-jbtn');
            const hr = hdr ? hdr.getBoundingClientRect() : null;
            const fr = ftr ? ftr.getBoundingClientRect() : null;
            const jr = jbtn ? jbtn.getBoundingClientRect() : null;
            const ftrClippedPx = fr
                ? Math.max(0, Math.round((fr.bottom - dr.bottom) * 10) / 10)
                : null;
            const jbtnClippedPx = jr
                ? Math.max(0, Math.round((jr.bottom - dr.bottom) * 10) / 10)
                : null;
            const jbtnVisible = Boolean(
                jr &&
                jr.width >= 43.5 &&
                jr.height >= 43.5 &&
                jr.top >= dr.top - 0.5 &&
                jr.bottom <= dr.bottom + 0.5 &&
                jr.left >= dr.left - 0.5 &&
                jr.right <= dr.right + 0.5
            );
            const chromeHeight = (hr ? hr.height : 0) + (fr ? fr.height : 0);
            const chromeRatio = dr.height > 0 ? chromeHeight / dr.height : 1;
            const docOverflowPx = Math.max(
                0,
                document.documentElement.scrollWidth - document.documentElement.clientWidth
            );
            const dialogOverflowPx = Math.max(0, dialog.scrollWidth - dialog.clientWidth);
            return {
                found: true,
                dialogHeight: Math.round(dr.height * 10) / 10,
                hdrHeight: hr ? Math.round(hr.height * 10) / 10 : null,
                ftrHeight: fr ? Math.round(fr.height * 10) / 10 : null,
                chromeRatio: Math.round(chromeRatio * 1000) / 1000,
                ftrClippedPx,
                jbtnClippedPx,
                jbtnVisible,
                docOverflowPx,
                dialogOverflowPx,
            };
        }"""

        for route in routes:
            for vp_label, viewport, enforce_chrome_cap in viewports:
                for theme in themes:
                    with self.subTest(route=route, viewport=vp_label, theme=theme):
                        ctx = self.browser.new_context(
                            viewport=viewport,
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        ctx.clock.install(time=embedded_puzzle_clock_iso)
                        ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            "localStorage.setItem('footy_v2_club_connect_htp_seen', '1');"
                            "localStorage.setItem('footy_rules_seen_club_connect', '1');"
                            f"localStorage.setItem('footy_theme', '{theme}');"
                        )
                        try:
                            page, guard = open_guarded_page(ctx)
                            install_external_route_blocker(page)
                            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                            page.wait_for_function(
                                "() => Boolean(window.FootyUI && window.FootyUI.openArchiveBrowser)",
                                timeout=10000,
                            )
                            page.evaluate(
                                f"() => document.documentElement.setAttribute('data-theme', '{theme}')"
                            )
                            page.evaluate("() => window.FootyUI.openArchiveBrowser('club_connect')")
                            page.locator("#fa-archive-dialog").wait_for(
                                state="visible", timeout=5000
                            )
                            page.wait_for_timeout(150)

                            arch = page.evaluate(measure_archive_js)
                            overlay = page.evaluate(
                                _MEASURE_OVERLAY_JS,
                                {
                                    "containerSelector": "#fa-archive-dialog",
                                    "extraSelectors": [],
                                    "minTouchPx": 44,
                                },
                            )

                            ctx_label = f"{route} ({vp_label}, {theme})"
                            self.assertTrue(
                                arch["found"], f"{ctx_label}: #fa-archive-dialog missing"
                            )
                            self.assertEqual(
                                arch["ftrClippedPx"],
                                0,
                                f"{ctx_label}: .fa-ab-ftr clipped by {arch['ftrClippedPx']}px",
                            )
                            self.assertEqual(
                                arch["jbtnClippedPx"],
                                0,
                                f"{ctx_label}: .fa-ab-jbtn clipped by {arch['jbtnClippedPx']}px",
                            )
                            self.assertTrue(
                                arch["jbtnVisible"],
                                f"{ctx_label}: .fa-ab-jbtn not fully visible inside dialog",
                            )
                            self.assertEqual(
                                arch["docOverflowPx"],
                                0,
                                f"{ctx_label}: page horizontal overflow {arch['docOverflowPx']}px",
                            )
                            self.assertEqual(
                                arch["dialogOverflowPx"],
                                0,
                                f"{ctx_label}: dialog horizontal overflow {arch['dialogOverflowPx']}px",
                            )
                            if enforce_chrome_cap:
                                self.assertLess(
                                    arch["chromeRatio"],
                                    0.35,
                                    f"{ctx_label}: fixed header+footer chrome {arch['chromeRatio']:.1%} >= 35% "
                                    f"(hdr={arch['hdrHeight']}px, ftr={arch['ftrHeight']}px, dialog={arch['dialogHeight']}px)",
                                )
                            self.assertTrue(overlay["found"])
                            self.assertGreaterEqual(
                                overlay["controlCount"],
                                12,
                                f"{ctx_label}: expected >=12 interactive controls, found {overlay['controlCount']}",
                            )
                            self.assertEqual(
                                overlay["undersizedTargets"],
                                [],
                                f"{ctx_label}: interactive controls below 44x44px: {overlay['undersizedTargets']}",
                            )
                            self.assertEqual(
                                overlay["hitboxOverlaps"],
                                [],
                                f"{ctx_label}: hitbox overlaps inside #fa-archive-dialog: {overlay['hitboxOverlaps']}",
                            )
                            guard.assert_no_errors(context=ctx_label)
                        finally:
                            ctx.close()


class TestCustomPuzzleStudioAndBannerMobileLayout(unittest.TestCase):
    """Focused mobile layout and >=44px touch-target guard for Custom Puzzle Studio and #cp= banner."""

    # Valid v1 club_connect #cp= payload (creator: "Alex", note: "Can you spot this club in 2 clues?")
    SAMPLE_CP_HASH = (
        "eyJ2IjoxLCJtIjoiY2MiLCJieSI6IkFsZXgiLCJudCI6IkNhbiB5b3Ugc3BvdCB0aGlzIGNsdWIgaW4gMiBjbHVl"
        "cz8iLCJjIjoiQXJzZW5hbCBGQyIsInAiOltbIlRoaWVycnkgSGVucnkiLCJKdXZlbnR1cyIsIjE5OTkiXSxbIkRl"
        "bm5pcyBCZXJna2FtcCIsIkludGVyIE1pbGFuIiwiMTk5NSJdLFsiUGF0cmljayBWaWVpcmEiLCJBQyBNaWxhbiIs"
        "IjE5OTYiXSxbIkNlc2MgRmFicmVnYXMiLCJGQyBCYXJjZWxvbmEiLCIyMDAzIl0sWyJCdWtheW8gU2FrYSIsIkFy"
        "c2VuYWwgVTE4IiwiMjAxOSJdXX0"
    )

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = LocalStaticServer(REPO_ROOT)
        cls.server.__enter__()
        cls.base_url = cls.server.base_url
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(headless=True, args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls) -> None:
        if getattr(cls, "browser", None):
            cls.browser.close()
        if getattr(cls, "pw", None):
            cls.pw.stop()
        if getattr(cls, "server", None):
            cls.server.__exit__(None, None, None)

    def test_custom_puzzle_banner_mobile_cta_and_compactness(self) -> None:
        """Verify #fa-custom-banner-create-link >=44px, compact banner, and 0px overflow on #cp= URLs."""
        viewports = (
            ("320x568", NARROW_VIEWPORT, 140.0),
            ("390x844", MOBILE_VIEWPORT, 110.0),
        )
        themes = ("light", "dark")
        embedded_puzzle_date = _get_embedded_puzzle_utc_date(
            "club_connect", "games/club_connect.html"
        )
        embedded_puzzle_clock_iso = f"{embedded_puzzle_date}T12:00:00Z"

        measure_banner_js = """() => {
            const banner = document.getElementById('fa-custom-puzzle-banner');
            const cta = document.getElementById('fa-custom-banner-create-link');
            if (!banner || !cta) {
                return { found: false };
            }
            const br = banner.getBoundingClientRect();
            const cr = cta.getBoundingClientRect();
            const clientWidth = document.documentElement.clientWidth || window.innerWidth;
            const docOverflowPx = Math.max(
                0,
                document.documentElement.scrollWidth - clientWidth
            );
            const clipped =
                br.left < -1 ||
                br.right > clientWidth + 1 ||
                cr.left < br.left - 1 ||
                cr.right > br.right + 1 ||
                cr.top < br.top - 1 ||
                cr.bottom > br.bottom + 1;
            return {
                found: true,
                bannerHeight: Math.round(br.height * 10) / 10,
                ctaWidth: Math.round(cr.width * 10) / 10,
                ctaHeight: Math.round(cr.height * 10) / 10,
                clipped,
                docOverflowPx,
            };
        }"""

        cp_url = f"{self.base_url}/games/club_connect.html#cp={self.SAMPLE_CP_HASH}"
        for vp_label, viewport, max_banner_height in viewports:
            for theme in themes:
                with self.subTest(viewport=vp_label, theme=theme):
                    ctx = self.browser.new_context(
                        viewport=viewport,
                        service_workers="block",
                        reduced_motion="reduce",
                    )
                    ctx.clock.install(time=embedded_puzzle_clock_iso)
                    ctx.add_init_script(
                        "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        "localStorage.setItem('footy_v2_club_connect_htp_seen', '1');"
                        "localStorage.setItem('footy_rules_seen_club_connect', '1');"
                        f"localStorage.setItem('footy_theme', '{theme}');"
                    )
                    try:
                        page, guard = open_guarded_page(ctx)
                        install_external_route_blocker(page)
                        page.goto(cp_url, wait_until="networkidle")
                        page.locator("#fa-custom-puzzle-banner").wait_for(
                            state="visible", timeout=10000
                        )
                        if theme == "dark":
                            page.evaluate(
                                "() => { document.documentElement.classList.add('dark'); "
                                "document.documentElement.setAttribute('data-theme', 'dark'); }"
                            )
                        page.wait_for_timeout(80)

                        metrics = page.evaluate(measure_banner_js)
                        ctx_label = f"#cp= banner ({vp_label}, {theme})"
                        self.assertTrue(
                            metrics["found"],
                            f"{ctx_label}: #fa-custom-puzzle-banner or #fa-custom-banner-create-link missing",
                        )
                        self.assertGreaterEqual(
                            metrics["ctaHeight"],
                            44.0,
                            f"{ctx_label}: #fa-custom-banner-create-link height {metrics['ctaHeight']}px < 44px",
                        )
                        self.assertLessEqual(
                            metrics["bannerHeight"],
                            max_banner_height,
                            f"{ctx_label}: #fa-custom-puzzle-banner height {metrics['bannerHeight']}px > {max_banner_height}px",
                        )
                        self.assertFalse(
                            metrics["clipped"],
                            f"{ctx_label}: banner or CTA clipped: {metrics}",
                        )
                        self.assertEqual(
                            metrics["docOverflowPx"],
                            0,
                            f"{ctx_label}: horizontal overflow {metrics['docOverflowPx']}px",
                        )
                        guard.assert_no_errors(context=ctx_label)
                    finally:
                        ctx.close()


if __name__ == "__main__":
    unittest.main()
