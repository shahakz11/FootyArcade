/*
 * Playmaker / FootyArcade — Standalone League Hub Progress Hydration Runtime
 * Loaded with defer after footy-shell.min.js on English and Spanish league hub
 * pages (/leagues/<slug>/ and /es/ligas/<slug>/).
 */
(function () {
  'use strict';

  const HEX_HUE = {
    '#00f0ff': 'cyan',
    '#059669': 'emerald',
    '#39ff14': 'green',
    '#f59e0b': 'amber',
    '#a3e635': 'lime',
    '#e879f9': 'fuchsia',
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

  function injectStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('fa-league-hub-styles')) return;
    const style = document.createElement('style');
    style.id = 'fa-league-hub-styles';
    style.textContent =
      '.fa-lm-hub-label,.fa-lm-hub-count,.fa-lm-hub-cta,.fa-lm-card-count,.fa-lm-completed-badge{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}' +
      '.fa-lm-hub-icon,.fa-lm-hub-cta{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
      '.fa-lm-hub-left,.fa-lm-hub-title-row,.fa-lm-hub-bar-wrap,.fa-lm-card-progress,#fa-league-hub-progress{display:flex;align-items:center}' +
      '.fa-lm-hub-bar-wrap,.fa-lm-card-progress{gap:.75rem}' +
      '.fa-lm-hub-label,.fa-lm-hub-cta,.fa-lm-completed-badge{text-transform:uppercase}' +
      '.fa-lm-hub-count,.fa-lm-card-count{white-space:nowrap}' +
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
      '.fa-lm-card-progress{margin-bottom:.75rem}' +
      '.fa-lm-card-track{flex:1 1 auto;height:4px}' +
      '.fa-lm-card-fill{background:var(--fa-lm-fill,var(--fa-correct-hex))}' +
      '.fa-lm-card-count{font-size:.6875rem;font-weight:600}' +
      '.fa-lm-card-count:not([class*="fa-accent-"]){color:var(--fa-text-muted)}' +
      '.fa-lm-badge-group{display:inline-flex;align-items:center;gap:.45rem;flex-wrap:wrap;justify-content:flex-end}' +
      '.fa-lm-completed-badge{padding:.125rem .625rem;border-radius:9999px;border:1px solid currentColor;font-size:.625rem;font-weight:800;letter-spacing:.06em}' +
      '.fa-lm-completed-badge[class*="fa-accent-badge-"]{border-color:currentColor}' +
      '@media(max-width:639px){#fa-league-hub-progress{padding:.65rem .875rem;gap:.5rem .75rem}.fa-lm-hub-left{gap:.4rem .75rem}.fa-lm-hub-cta,.fa-lm-hub-bar-wrap{width:100%}.fa-lm-hub-track{flex:1 1 auto;width:auto}}';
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
      const qs = p.toString();
      return `${str.slice(0, q)}${qs ? `?${qs}` : ''}${h === -1 ? '' : str.slice(h)}`;
    } catch (_) {
      return str.replace(/[?&](?:p=\d+|replay=[^&#]*)/gi, '');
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

  function hydrateLeagueHub() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      return null;
    }
    const cards = Array.from(
      document.querySelectorAll('a[data-league-slug][data-game-id][data-pack-total]')
    );
    if (!cards.length) return null;

    injectStyles();
    const es = typeof FootyI18n !== 'undefined' && FootyI18n.isSpanish();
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
      if (ctaSpan) {
        ctaSpan.textContent = isCompleted
          ? es
            ? 'REPETIR PACK'
            : 'REPLAY PACK'
          : solved > 0
            ? es
              ? `CONTINUAR #${nextNum}`
              : `CONTINUE #${nextNum}`
            : es
              ? 'EMPEZAR PACK'
              : 'START PACK';
      }

      let progRow = qs(card, '.fa-lm-card-progress');
      const fillWidth = solved > 0 ? Math.max(4, Math.round((solved / packTotal) * 100)) : 0;
      const solvedText = `${solved} / ${packTotal} ${es ? 'RESUELTOS' : 'SOLVED'}`;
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
          badge.textContent = es ? 'COMPLETADO' : 'COMPLETED';
          topRow.insertBefore(wrap, tagSpan);
          wrap.appendChild(badge);
          wrap.appendChild(tagSpan);
        }
      }
    });

    const stripEl = document.getElementById('fa-league-hub-progress');
    if (stripEl && totalPuzzles > 0) {
      const leagueName = (
        ga(stripEl, 'data-league-name') || leagueSlug.replace(/-/g, ' ')
      ).toUpperCase();
      const fillPct =
        totalSolved > 0 ? Math.max(4, Math.round((totalSolved / totalPuzzles) * 100)) : 0;
      const stripLabel = es ? `PROGRESO ${leagueName}` : `${leagueName} PROGRESS`;
      const stripCount = `${totalSolved} / ${totalPuzzles} PUZZLES ${es ? 'RESUELTOS' : 'SOLVED'}`;
      const cta = firstResume || firstUnfinished || firstCardInfo;
      const ctaText = cta
        ? firstResume
          ? `${es ? 'CONTINUAR' : 'CONTINUE'}: ${cta.modeTitle} #${cta.nextNum}`
          : firstUnfinished
            ? `${es ? 'EMPEZAR' : 'START'}: ${cta.modeTitle} #${cta.nextNum}`
            : `${es ? 'REPETIR' : 'REPLAY'}: ${cta.modeTitle}`
        : '';

      stripEl.innerHTML =
        `<div class="fa-lm-hub-left">` +
        `<div class="fa-lm-hub-title-row"><span class="fa-lm-hub-icon">${icon(leagueSlug === 'world-cup' ? 'public' : 'emoji_events', 17)}</span><span class="fa-lm-hub-label">${escapeHtml(stripLabel)}</span></div>` +
        `<div class="fa-lm-hub-bar-wrap"><div class="fa-lm-hub-track"><div class="fa-lm-hub-fill" role="progressbar" aria-label="${escapeHtml(stripLabel)}" aria-valuemin="0" aria-valuemax="${totalPuzzles}" aria-valuenow="${totalSolved}" style="width:${fillPct}%"></div></div><span class="fa-lm-hub-count">${escapeHtml(stripCount)}</span></div>` +
        `</div>` +
        (cta
          ? `<a id="fa-lm-hub-continue-cta" class="fa-lm-hub-cta" href="${escapeHtml(cta.targetHref)}"><span>${escapeHtml(ctaText)}</span>${icon('arrow_forward', 16)}</a>`
          : '');
      if (stripEl.classList) stripEl.classList.remove('hidden');
    }

    return { leagueSlug, totalSolved, totalPuzzles, resumeTarget: firstResume || firstUnfinished };
  }

  if (typeof window !== 'undefined') {
    window.FootyLeagueHub = { hydrateLeagueHub };
    if (typeof document !== 'undefined') {
      if (document.readyState !== 'loading') {
        hydrateLeagueHub();
      } else if (typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', hydrateLeagueHub, { once: true });
      }
    }
  }
})();
