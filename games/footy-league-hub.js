/*
 * Generated from src/footy-league-hub.js and shared modules via `npm run build:runtime` — edit modular sources, not this file.
 */
(function () {
  'use strict';

  // ── Module: src/league-shared/league-storage.js ──
  /*
   * Playmaker / FootyArcade — Shared League Progress Storage Helpers
   * Zero-dependency ES module bundled into footy-league-mode and footy-league-hub.
   */

  function readLeagueStorage(gameId, slug) {
    try {
      const raw =
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(`footy_v2_${gameId}_league_${slug}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function getSolvedPuzzleNums(data) {
    const solved = new Set();
    const hist = data && data.history && typeof data.history === 'object' ? data.history : {};
    for (const k of Object.keys(hist)) {
      if (!k.startsWith('bit_')) {
        const n = parseInt(k, 10);
        if (Number.isFinite(n) && n >= 1) solved.add(n);
      }
    }
    return solved;
  }

  // ── Module: src/footy-league-hub.js ──
  /*
   * Playmaker / FootyArcade — Standalone League Hub Progress Hydration Runtime
   * Loaded with defer after footy-shell.min.js on English and Spanish league hub
   * pages (/leagues/<slug>/ and /es/ligas/<slug>/).
   */

  const HEX_HUE = {
    '#00f0ff': 'cyan',
    '#059669': 'emerald',
    '#39ff14': 'green',
    '#f59e0b': 'amber',
    '#a3e635': 'lime',
    '#e879f9': 'fuchsia',
    '#0ea5e9': 'sky',
    '#38bdf8': 'sky',
    '#f97316': 'orange',
    '#10b981': 'emerald',
    '#c084fc': 'purple',
    '#ff6699': 'pink',
    '#06b6d4': 'teal',
    '#fb7185': 'rose',
  };
  const HUE_RE = new RegExp(
    `\\bfa-accent-(?:(?:badge|border|hover)-)?(${Object.values(HEX_HUE).join('|')})\\b`
  );
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

  const escapeHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ESC[c]);
  const icon = (name, size) =>
    `<span class="material-symbols-outlined" style="font-size:${size}px" aria-hidden="true">${name}</span>`;

  let userSelectedMode = null;

  function withPassAndPlayMode(href, enabled) {
    const raw = String(href || '');
    if (!raw) return raw;
    const hashIdx = raw.indexOf('#');
    const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
    const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    const queryIdx = withoutHash.indexOf('?');
    const basePath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
    try {
      const params = new URLSearchParams(queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '');
      if (enabled) {
        params.set('mode', 'pass-and-play');
      } else if (params.get('mode') === 'pass-and-play') {
        params.delete('mode');
      }
      const qs = params.toString();
      return `${basePath}${qs ? `?${qs}` : ''}${hash}`;
    } catch (_) {
      if (enabled) {
        const sep = withoutHash.includes('?') ? '&' : '?';
        return `${withoutHash}${sep}mode=pass-and-play${hash}`;
      }
      return raw.replace(/[?&]mode=pass-and-play/gi, '');
    }
  }

  function isPassAndPlayUrl() {
    try {
      if (
        typeof window === 'undefined' ||
        !window.location ||
        typeof window.location.search !== 'string'
      ) {
        return false;
      }
      const params = new URLSearchParams(window.location.search);
      return params.get('mode') === 'pass-and-play';
    } catch (_) {
      return false;
    }
  }

  function normalizeMode(mode) {
    return mode === 'pass-and-play' || mode === '2p' ? 'pass-and-play' : 'solo';
  }

  function getEffectiveMode() {
    return userSelectedMode || (isPassAndPlayUrl() ? 'pass-and-play' : 'solo');
  }

  function injectStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('fa-league-hub-styles')) return;
    const style = document.createElement('style');
    style.id = 'fa-league-hub-styles';
    style.textContent =
      '.fa-lm-hub-label,.fa-lm-hub-count,.fa-lm-hub-cta,.fa-lm-card-count,.fa-lm-completed-badge,.fa-lm-mode-btn{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}' +
      '.fa-lm-hub-icon,.fa-lm-hub-cta,.fa-lm-mode-btn{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
      '.fa-lm-hub-left,.fa-lm-hub-title-row,.fa-lm-hub-bar-wrap,.fa-lm-card-progress,#fa-league-hub-progress{display:flex;align-items:center}' +
      '.fa-lm-hub-bar-wrap,.fa-lm-card-progress{gap:.75rem}' +
      '.fa-lm-hub-label,.fa-lm-hub-cta,.fa-lm-completed-badge,.fa-lm-mode-btn{text-transform:uppercase}' +
      '.fa-lm-hub-count,.fa-lm-card-count,.fa-lm-mode-btn{white-space:nowrap}' +
      '.fa-lm-hub-track,.fa-lm-card-track{box-sizing:content-box;border-radius:9999px;background:var(--fa-stats-bar-bg,var(--fa-border-default));border:1px solid var(--fa-input-border-resting);overflow:hidden}' +
      '.fa-lm-hub-fill,.fa-lm-card-fill{height:100%;border-radius:9999px;transition:width .3s ease}' +
      '#fa-league-hub-progress{background:var(--fa-strip-bg);backdrop-filter:blur(12px);border:1px solid var(--fa-input-border-resting);border-radius:.875rem;padding:.875rem 1.25rem;flex-wrap:wrap;justify-content:space-between;gap:.875rem 1.25rem;box-shadow:var(--fa-strip-shadow)}' +
      '#fa-league-hub-progress.hidden{display:none!important}' +
      '.fa-lm-hub-left{flex-wrap:wrap;gap:.65rem 1rem;min-width:0}' +
      '.fa-lm-hub-title-row{gap:.6rem}' +
      '.fa-lm-hub-icon{width:28px;height:28px;border-radius:.375rem;border:1px solid var(--fa-correct-hex);background:rgba(var(--fa-correct-rgb,16,185,129),.12);color:var(--fa-correct-hex)}' +
      '.fa-lm-hub-label{font-size:.75rem;font-weight:700;letter-spacing:.08em;color:var(--fa-text-strong)}' +
      '.fa-lm-hub-track{width:9rem;height:6px;flex-shrink:0}' +
      '.fa-lm-hub-fill{background:var(--fa-correct-hex)}' +
      '.fa-lm-hub-count{font-size:.75rem;font-weight:500;color:var(--fa-text-muted)}' +
      '.fa-lm-hub-cta{gap:.45rem;min-height:44px;border-radius:9999px;background:var(--fa-cta-start);color:var(--fa-cta-text);padding:.45rem 1rem;font-size:.75rem;font-weight:800;letter-spacing:.04em;text-decoration:none;box-shadow:var(--fa-cta-shadow);transition:filter .15s ease}' +
      '.fa-lm-hub-cta:hover{filter:brightness(1.1)}' +
      '.fa-lm-mode-toggle{display:inline-flex;align-items:center;gap:.25rem;padding:.25rem;border-radius:9999px;background:var(--fa-strip-bg);border:1px solid var(--fa-input-border-resting);box-shadow:var(--fa-strip-shadow);max-width:100%}' +
      '.fa-lm-mode-btn{gap:.35rem;min-height:44px;padding:.45rem .85rem;border-radius:9999px;border:1px solid transparent;background:transparent;color:var(--fa-text-muted);font-size:.75rem;font-weight:700;letter-spacing:.04em;cursor:pointer;transition:background .15s ease,color .15s ease,box-shadow .15s ease}' +
      '.fa-lm-mode-btn:hover{color:var(--fa-text-strong)}' +
      '.fa-lm-mode-btn[aria-pressed="true"]{background:var(--fa-cta-start);color:var(--fa-cta-text);box-shadow:var(--fa-cta-shadow)}' +
      '.fa-lm-mode-btn:focus-visible{outline:2px solid var(--fa-focus-ring-inner,var(--fa-cta-start));outline-offset:2px}' +
      '.fa-lm-card-progress{margin-bottom:.75rem}' +
      '.fa-lm-card-track{flex:1 1 auto;height:4px}' +
      '.fa-lm-card-fill{background:var(--fa-lm-fill,var(--fa-correct-hex))}' +
      '.fa-lm-card-count{font-size:.6875rem;font-weight:600}' +
      '.fa-lm-card-count:not([class*="fa-accent-"]){color:var(--fa-text-muted)}' +
      '.fa-lm-badge-group{display:inline-flex;align-items:center;gap:.45rem;flex-wrap:wrap;justify-content:flex-end}' +
      '.fa-lm-completed-badge{padding:.125rem .625rem;border-radius:9999px;border:1px solid currentColor;font-size:.625rem;font-weight:800;letter-spacing:.06em}' +
      '.fa-lm-completed-badge[class*="fa-accent-badge-"]{border-color:currentColor}' +
      '@media(max-width:639px){#fa-league-hub-progress{padding:.65rem .875rem;gap:.5rem .75rem}.fa-lm-hub-left{gap:.4rem .75rem}.fa-lm-hub-cta,.fa-lm-hub-bar-wrap,.fa-lm-mode-toggle{width:100%}.fa-lm-hub-track{flex:1 1 auto;width:auto}.fa-lm-mode-btn{flex:1 1 0;padding:.45rem .6rem;font-size:.6875rem}}';
    document.head.appendChild(style);
  }

  function stripCardQueryParams(href) {
    const str = String(href || '');
    const q = str.indexOf('?');
    if (q === -1) return str;
    const h = str.indexOf('#', q);
    const query = h === -1 ? str.slice(q + 1) : str.slice(q + 1, h);
    try {
      const p = new URLSearchParams(query);
      p.delete('p');
      p.delete('replay');
      p.delete('mode');
      const qs = p.toString();
      return `${str.slice(0, q)}${qs ? `?${qs}` : ''}${h === -1 ? '' : str.slice(h)}`;
    } catch (_) {
      return str.replace(/[?&](?:p=\d+|replay=[^&#]*|mode=[^&#]*)/gi, '');
    }
  }

  function resolveCardAccentHue(card) {
    if (card) {
      const m1 = typeof card.className === 'string' && HUE_RE.exec(card.className);
      if (m1) return m1[1];
      const accented =
        typeof card.querySelector === 'function' && card.querySelector('[class*="fa-accent-"]');
      const m2 =
        accented && typeof accented.className === 'string' && HUE_RE.exec(accented.className);
      if (m2) return m2[1];
      const hex = String(
        (typeof card.getAttribute === 'function' && card.getAttribute('data-accent-color')) || ''
      )
        .trim()
        .toLowerCase();
      if (hex && Object.prototype.hasOwnProperty.call(HEX_HUE, hex)) return HEX_HUE[hex];
    }
    return 'green';
  }

  const HUB_LOCALE_COPY = {
    en: {
      pnpCta: 'PLAY 2P PASS & PLAY',
      replayPack: 'REPLAY PACK',
      continuePack: (n) => `CONTINUE #${n}`,
      startPack: 'START PACK',
      solved: 'SOLVED',
      completed: 'COMPLETED',
      stripLabel: (league) => `${league} PROGRESS`,
      stripCount: (s, t) => `${s} / ${t} PUZZLES SOLVED`,
      ctaContinue: 'CONTINUE',
      ctaStart: 'START',
      ctaReplay: 'REPLAY',
    },
    es: {
      pnpCta: 'JUGAR 2P PASA Y JUEGA',
      replayPack: 'REPETIR PACK',
      continuePack: (n) => `CONTINUAR #${n}`,
      startPack: 'EMPEZAR PACK',
      solved: 'RESUELTOS',
      completed: 'COMPLETADO',
      stripLabel: (league) => `PROGRESO ${league}`,
      stripCount: (s, t) => `${s} / ${t} PUZZLES RESUELTOS`,
      ctaContinue: 'CONTINUAR',
      ctaStart: 'EMPEZAR',
      ctaReplay: 'REPETIR',
    },
    pt: {
      pnpCta: 'JOGAR 2P PASSAR E JOGAR',
      replayPack: 'REJOGAR PACK',
      continuePack: (n) => `CONTINUAR #${n}`,
      startPack: 'INICIAR PACK',
      solved: 'RESOLVIDOS',
      completed: 'CONCLUÍDO',
      stripLabel: (league) => `PROGRESSO ${league}`,
      stripCount: (s, t) => `${s} / ${t} DESAFIOS RESOLVIDOS`,
      ctaContinue: 'CONTINUAR',
      ctaStart: 'INICIAR',
      ctaReplay: 'REJOGAR',
    },
  };

  function resolveHubLocale(langOrEs) {
    if (typeof langOrEs === 'boolean') return langOrEs ? 'es' : 'en';
    if (typeof langOrEs === 'string' && langOrEs) {
      const code = langOrEs.trim().toLowerCase().slice(0, 2);
      if (HUB_LOCALE_COPY[code]) return code;
    }
    if (typeof FootyI18n !== 'undefined') {
      if (typeof FootyI18n.getLang === 'function') {
        const g = String(FootyI18n.getLang() || '')
          .trim()
          .toLowerCase()
          .slice(0, 2);
        if (HUB_LOCALE_COPY[g]) return g;
      }
      if (typeof FootyI18n.isPortuguese === 'function' && FootyI18n.isPortuguese()) return 'pt';
      if (typeof FootyI18n.isSpanish === 'function' && FootyI18n.isSpanish()) return 'es';
    }
    if (typeof document !== 'undefined') {
      const docLang = String(document.documentElement?.lang || '')
        .trim()
        .toLowerCase()
        .slice(0, 2);
      if (HUB_LOCALE_COPY[docLang]) return docLang;
    }
    if (typeof window !== 'undefined' && window.location?.pathname) {
      const p = window.location.pathname;
      if (/^\/pt(?:\/|$)/i.test(p)) return 'pt';
      if (/^\/es(?:\/|$)/i.test(p)) return 'es';
    }
    return 'en';
  }

  function applyModeToDom(mode, langOrEs, cardsArg) {
    if (typeof document === 'undefined') return normalizeMode(mode);
    const normalized = normalizeMode(mode);
    const is2p = normalized === 'pass-and-play';
    const copy = HUB_LOCALE_COPY[resolveHubLocale(langOrEs)] || HUB_LOCALE_COPY.en;
    const cards =
      Array.isArray(cardsArg) && cardsArg.length
        ? cardsArg
        : typeof document.querySelectorAll === 'function'
          ? Array.from(
              document.querySelectorAll('a[data-league-slug][data-game-id][data-pack-total]')
            )
          : [];
    const ga = (el, k) =>
      el && typeof el.getAttribute === 'function' ? el.getAttribute(k) || '' : '';
    const qs = (el, sel) =>
      el && typeof el.querySelector === 'function' ? el.querySelector(sel) : null;
    const pnpCtaLabel = copy.pnpCta;

    cards.forEach((card) => {
      const soloHref = ga(card, 'data-solo-href') || withPassAndPlayMode(ga(card, 'href'), false);
      if (soloHref) {
        card.setAttribute('data-solo-href', soloHref);
        card.setAttribute('href', withPassAndPlayMode(soloHref, is2p));
      }
      const ctaSpan = qs(card, '[data-lm-cta-label]');
      if (ctaSpan) {
        const soloCta = ga(card, 'data-solo-cta') || ctaSpan.textContent || '';
        if (soloCta && !ga(card, 'data-solo-cta')) {
          card.setAttribute('data-solo-cta', soloCta);
        }
        ctaSpan.textContent = is2p ? pnpCtaLabel : soloCta;
      }
    });

    const continueCta =
      typeof document.getElementById === 'function'
        ? document.getElementById('fa-lm-hub-continue-cta')
        : null;
    if (continueCta) {
      const soloContinueHref =
        ga(continueCta, 'data-solo-href') || withPassAndPlayMode(ga(continueCta, 'href'), false);
      if (soloContinueHref) {
        continueCta.setAttribute('data-solo-href', soloContinueHref);
        continueCta.setAttribute('href', withPassAndPlayMode(soloContinueHref, is2p));
      }
    }

    const toggleWrap =
      typeof document.getElementById === 'function'
        ? document.getElementById('fa-league-hub-mode-toggle')
        : null;
    const toggleButtons =
      toggleWrap && typeof toggleWrap.querySelectorAll === 'function'
        ? Array.from(toggleWrap.querySelectorAll('button[data-lm-mode]'))
        : typeof document.querySelectorAll === 'function'
          ? Array.from(document.querySelectorAll('#fa-league-hub-mode-toggle button[data-lm-mode]'))
          : [];
    toggleButtons.forEach((btn) => {
      const btnMode = normalizeMode(ga(btn, 'data-lm-mode'));
      btn.setAttribute('aria-pressed', btnMode === normalized ? 'true' : 'false');
    });

    return normalized;
  }

  function setLeagueHubMode(mode) {
    userSelectedMode = normalizeMode(mode);
    return applyModeToDom(userSelectedMode);
  }

  function bindModeToggle() {
    if (typeof document === 'undefined') return;
    const toggleWrap =
      typeof document.getElementById === 'function'
        ? document.getElementById('fa-league-hub-mode-toggle')
        : null;
    const toggleButtons =
      toggleWrap && typeof toggleWrap.querySelectorAll === 'function'
        ? Array.from(toggleWrap.querySelectorAll('button[data-lm-mode]'))
        : typeof document.querySelectorAll === 'function'
          ? Array.from(document.querySelectorAll('#fa-league-hub-mode-toggle button[data-lm-mode]'))
          : [];
    toggleButtons.forEach((btn) => {
      if (btn._faLmModeBound || typeof btn.addEventListener !== 'function') return;
      btn._faLmModeBound = true;
      btn.addEventListener('click', () => {
        const nextMode =
          typeof btn.getAttribute === 'function' ? btn.getAttribute('data-lm-mode') : 'solo';
        setLeagueHubMode(nextMode);
      });
    });
  }

  function hydrateLeagueHub() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      return null;
    }
    const cards = Array.from(
      document.querySelectorAll('a[data-league-slug][data-game-id][data-pack-total]')
    );
    if (!cards.length) return null;

    injectStyles();
    const locale = resolveHubLocale();
    const copy = HUB_LOCALE_COPY[locale] || HUB_LOCALE_COPY.en;
    const ga = (el, k) => el.getAttribute(k) || '';
    const qs = (el, sel) => (el.querySelector ? el.querySelector(sel) : null);
    let totalSolved = 0;
    let totalPuzzles = 0;
    let leagueSlug = '';
    let firstResume = null;
    let firstUnfinished = null;
    let firstCardInfo = null;

    cards.forEach((card) => {
      const slug = ga(card, 'data-league-slug');
      const gameId = ga(card, 'data-game-id');
      const packTotal = Math.max(0, parseInt(ga(card, 'data-pack-total') || '0', 10) || 0);
      if (!slug || !gameId || packTotal <= 0) return;
      if (!leagueSlug) leagueSlug = slug;

      const hue = resolveCardAccentHue(card);
      const solvedSet = getSolvedPuzzleNums(readLeagueStorage(gameId, slug));
      const solved = Math.min(packTotal, solvedSet.size);
      const isCompleted = solved >= packTotal;
      let nextNum = 1;
      if (!isCompleted) {
        while (nextNum <= packTotal && solvedSet.has(nextNum)) nextNum++;
      }

      totalSolved += solved;
      totalPuzzles += packTotal;

      const baseHref = stripCardQueryParams(ga(card, 'data-base-href') || ga(card, 'href'));
      card.setAttribute('data-base-href', baseHref);
      const sep = baseHref.includes('?') ? '&' : '?';
      const targetHref = isCompleted
        ? `${baseHref}${sep}p=1&replay=1`
        : solved > 0
          ? `${baseHref}${sep}p=${nextNum}`
          : baseHref;
      card.setAttribute('data-solo-href', targetHref);
      card.setAttribute('href', targetHref);
      card.setAttribute('data-solved-count', String(solved));

      const titleEl = qs(card, 'h3');
      const modeTitle = (titleEl && titleEl.textContent ? titleEl.textContent : gameId)
        .trim()
        .toUpperCase();
      const info = { gameId, modeTitle, solved, packTotal, nextNum, targetHref, isCompleted };
      if (!firstCardInfo) firstCardInfo = info;
      if (!isCompleted && solved > 0 && !firstResume) firstResume = info;
      if (!isCompleted && !firstUnfinished) firstUnfinished = info;

      const ctaSpan = qs(card, '[data-lm-cta-label]');
      const soloCtaText = isCompleted
        ? copy.replayPack
        : solved > 0
          ? copy.continuePack(nextNum)
          : copy.startPack;
      card.setAttribute('data-solo-cta', soloCtaText);
      if (ctaSpan) {
        ctaSpan.textContent = soloCtaText;
      }

      let progRow = qs(card, '.fa-lm-card-progress');
      const fillWidth = solved > 0 ? Math.max(4, Math.round((solved / packTotal) * 100)) : 0;
      const solvedText = `${solved} / ${packTotal} ${copy.solved}`;
      if (!progRow) {
        progRow = document.createElement('div');
        progRow.className = 'fa-lm-card-progress';
        const ctaRow = ctaSpan && ctaSpan.parentNode;
        if (ctaRow && ctaRow.parentNode === card && typeof card.insertBefore === 'function') {
          card.insertBefore(progRow, ctaRow);
        } else if (typeof card.appendChild === 'function') {
          card.appendChild(progRow);
        }
      }
      progRow.innerHTML =
        `<div class="fa-lm-card-track"><div class="fa-lm-card-fill" style="width:${fillWidth}%;--fa-lm-fill:var(--fa-accent-${hue})"></div></div>` +
        `<span class="${solved > 0 ? `fa-lm-card-count fa-accent-${hue}` : 'fa-lm-card-count'}">${escapeHtml(solvedText)}</span>`;

      if (isCompleted && !qs(card, '.fa-lm-completed-badge')) {
        const topRow =
          card.children &&
          card.children[0] &&
          card.children[0].children &&
          card.children[0].children[0];
        const tagSpan = topRow && topRow.children && topRow.children[1];
        if (topRow && tagSpan && typeof topRow.insertBefore === 'function') {
          const wrap = document.createElement('div');
          wrap.className = 'fa-lm-badge-group';
          const badge = document.createElement('span');
          badge.className = `fa-lm-completed-badge fa-accent-badge-${hue}`;
          badge.textContent = copy.completed;
          topRow.insertBefore(wrap, tagSpan);
          wrap.appendChild(badge);
          wrap.appendChild(tagSpan);
        }
      }
    });

    const effectiveMode = getEffectiveMode();
    const is2p = effectiveMode === 'pass-and-play';
    const stripEl = document.getElementById('fa-league-hub-progress');
    if (stripEl && totalPuzzles > 0) {
      const leagueName = (
        ga(stripEl, 'data-league-name') || leagueSlug.replace(/-/g, ' ')
      ).toUpperCase();
      const fillPct =
        totalSolved > 0 ? Math.max(4, Math.round((totalSolved / totalPuzzles) * 100)) : 0;
      const stripLabel = copy.stripLabel(leagueName);
      const stripCount = copy.stripCount(totalSolved, totalPuzzles);
      const cta = firstResume || firstUnfinished || firstCardInfo;
      const ctaText = cta
        ? firstResume
          ? `${copy.ctaContinue}: ${cta.modeTitle} #${cta.nextNum}`
          : firstUnfinished
            ? `${copy.ctaStart}: ${cta.modeTitle} #${cta.nextNum}`
            : `${copy.ctaReplay}: ${cta.modeTitle}`
        : '';
      const ctaHref = cta ? withPassAndPlayMode(cta.targetHref, is2p) : '';

      stripEl.innerHTML =
        `<div class="fa-lm-hub-left">` +
        `<div class="fa-lm-hub-title-row"><span class="fa-lm-hub-icon">${icon(leagueSlug === 'world-cup' ? 'public' : 'emoji_events', 17)}</span><span class="fa-lm-hub-label">${escapeHtml(stripLabel)}</span></div>` +
        `<div class="fa-lm-hub-bar-wrap"><div class="fa-lm-hub-track"><div class="fa-lm-hub-fill" role="progressbar" aria-label="${escapeHtml(stripLabel)}" aria-valuemin="0" aria-valuemax="${totalPuzzles}" aria-valuenow="${totalSolved}" style="width:${fillPct}%"></div></div><span class="fa-lm-hub-count">${escapeHtml(stripCount)}</span></div>` +
        `</div>` +
        (cta
          ? `<a id="fa-lm-hub-continue-cta" class="fa-lm-hub-cta" data-solo-href="${escapeHtml(cta.targetHref)}" href="${escapeHtml(ctaHref)}"><span>${escapeHtml(ctaText)}</span>${icon('arrow_forward', 16)}</a>`
          : '');
      if (stripEl.classList) stripEl.classList.remove('hidden');
    }

    bindModeToggle();
    applyModeToDom(effectiveMode, locale, cards);

    return {
      leagueSlug,
      totalSolved,
      totalPuzzles,
      mode: effectiveMode,
      resumeTarget: firstResume || firstUnfinished,
    };
  }

  if (typeof window !== 'undefined') {
    window.FootyLeagueHub = { hydrateLeagueHub, setLeagueHubMode, withPassAndPlayMode };
    if (typeof document !== 'undefined') {
      if (document.readyState !== 'loading') {
        hydrateLeagueHub();
      } else if (typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', hydrateLeagueHub, { once: true });
      }
    }
  }
})();
